-- ============================================================================
-- 도배통(도배 현장 정산) — 2단계(로그인·클라우드·자동 30일 무료 체험 이용권·관리자) Supabase 스키마
--
-- 사용 방법
--   1) Supabase 프로젝트 → SQL Editor → New query
--   2) 이 파일 전체를 붙여넣고 Run
--   3) 여러 번 실행해도 안전하도록 만들었습니다(idempotent).
--
-- 구성
--   - public.profiles         : 회원 정보·역할·이용 상태·이용 만료일·관리자 메모·친구 초대 코드(referral_code·referred_by·referral_count)
--   - public.user_app_state   : 회원 1인당 앱 데이터(현장·직원·정산) JSON 한 덩어리
--   - 헬퍼 함수               : is_admin(), is_active_user()  (SECURITY DEFINER)
--   - 트리거                  : 가입 시 프로필 자동 생성(30일 무료 체험 즉시 시작·초대 코드 자동 발급), 보호 필드 변경 차단, updated_at 갱신
--   - RLS 정책                : 본인/관리자 접근 제어
--   - public.payment_events   : 그로블(groble.im) 웹훅 결제 이벤트 기록(멱등·감사 로그, service_role·관리자 SELECT 전용)
--   - public.pending_license_grants : 가입 전 결제한 이메일의 사전 지급 예약(가입 시 예약 일수 90/180/365일 자동 지급, service_role 전용)
--   - public.user_activity    : 회원별 최근 접속 시각·접속 횟수(관리자 SELECT 전용, 갱신은 RPC record_my_activity() 로만)
--   - public.landing_events   : 익명 랜딩 방문·온보딩 이탈 카운터(관리자 SELECT 전용, 기록은 RPC record_landing_event(), 통계는 RPC get_landing_stats())
--   - public.referrals        : 친구 초대 보상 기록(한 친구당 평생 1회, 관리자·당사자 SELECT 전용, 쓰기는 RPC claim_referral() 로만)
--   - 친구 초대 RPC            : claim_referral(p_code) — 양쪽 +30일 원자적 지급, get_my_referral_info() — 내 코드·초대 수·보너스 일수
--   - public.feedback         : 앱 내 💬 불편·건의함(관리자 SELECT·UPDATE 전용, 쓰기는 RPC submit_feedback() 로만 — 1분 내 도배 방지)
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 1) 테이블
-- ----------------------------------------------------------------------------

create table if not exists public.profiles (
  id            uuid primary key references auth.users(id) on delete cascade,
  email         text not null default '',
  payment_email text,                          -- 이메일 없는 카카오 가입자가 연결한 결제 이메일(소문자 정규화, 2027-01-02)
  display_name  text not null default '',
  phone         text not null default '',
  role          text not null default 'user'    check (role in ('user', 'admin')),
  status        text not null default 'pending' check (status in ('pending', 'active', 'suspended')),
  expires_at    timestamptz,                    -- null 이면 무기한(평생). 신규 가입은 가입 시각 + 30일
  admin_note    text not null default '',
  referral_code  text,                         -- 내 친구 초대 코드(대문자 영숫자 8자, 0/O/1/I 제외). UNIQUE
  referred_by    uuid references public.profiles(id) on delete set null,  -- 나를 초대한 사람(평생 1회 기록)
  referral_count integer not null default 0,   -- 내가 초대 성공시킨 친구 수(claim_referral 성공 시 +1)
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

-- 이미 만들어진 DB에도 친구 초대 컬럼을 추가한다(기존 데이터 보존).
alter table public.profiles
  add column if not exists payment_email text,
  add column if not exists referral_code  text,
  add column if not exists referred_by    uuid references public.profiles(id) on delete set null,
  add column if not exists referral_count integer not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'profiles_payment_email_norm'
       and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_payment_email_norm
      check (
        payment_email is null
        or (
          char_length(payment_email) between 3 and 254
          and payment_email = lower(btrim(payment_email))
          and payment_email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'
        )
      );
  end if;
end $$;

comment on column public.profiles.payment_email is '이메일이 없는 카카오 가입자가 결제 모달에서 연결한 결제 이메일(소문자·trim 정규화). RPC set_my_payment_email() 로만 저장되며, 그로블 웹훅은 profiles.email 이 일치하지 않을 때 이 값으로 회원을 찾아 자동 연장한다.';

create unique index if not exists profiles_payment_email_uidx
  on public.profiles (payment_email)
  where payment_email is not null;

comment on column public.profiles.referral_code is '내 친구 초대 코드(대문자 영숫자 8자, 0/O/1/I 제외). 기존 회원·신규 가입 모두 자동 발급되며 UNIQUE 다.';
comment on column public.profiles.referred_by is '나를 초대한 사람의 profiles.id. 한 번만 기록되며(중복 보상 차단), 초대한 사람이 탈퇴하면 NULL 이 된다.';
comment on column public.profiles.referral_count is '내가 초대 성공시킨 친구 수. claim_referral() 이 성공할 때마다 1씩 증가한다.';

create unique index if not exists profiles_referral_code_uidx on public.profiles (referral_code);

do $$
begin
  if not exists (
    select 1
      from pg_constraint
     where conname = 'profiles_referral_code_format'
       and conrelid = 'public.profiles'::regclass
  ) then
    alter table public.profiles
      add constraint profiles_referral_code_format
      check (referral_code is null or referral_code ~ '^[A-HJ-NP-Z2-9]{6,8}$');
  end if;
end $$;

comment on table  public.profiles is '도배통 회원 프로필. 가입 즉시 자동 30일 무료 체험(role=user, status=active, expires_at=가입 시각+30일)이 시작되고, 만료 뒤에는 관리자가 연장한다. status 컬럼 default pending 은 관리자 수동 생성·백필용 안전값이다.';
comment on column public.profiles.expires_at is '이용권 만료 시각. 신규 가입은 now()+interval 30 days 로 설정된다. null 이면 평생 이용. status=active 여도 이 시각이 지나면 만료로 취급한다.';

create index if not exists profiles_role_idx       on public.profiles (role);
create index if not exists profiles_status_idx     on public.profiles (status);
create index if not exists profiles_created_at_idx on public.profiles (created_at desc);

create table if not exists public.user_app_state (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  data       jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

comment on table  public.user_app_state is '회원별 앱 데이터(현장·직원·일당·중간정산·설정) 스냅샷 JSON. 사용자 현장 데이터 프라이버시를 위해 본인만 읽고 쓴다(관리자도 열람 불가).';
comment on column public.user_app_state.data is '{"schema":1,"app":"dobae-log","savedAt":"...","keys":{"dobae:site:<id>":"{...}", ...}} 형태의 localStorage 스냅샷.';

-- ----------------------------------------------------------------------------
-- 1-3) 그로블 웹훅 결제 이벤트 (payment_events)
--   · Edge Function groble-webhook 이 기록한다.
--   · X-Groble-Idempotency-Key 를 idempotency_key unique 로 저장해 중복 배달을 차단한다.
--   · status: processing(처리 중) | applied(기존 회원 +90/180/365일) | queued_signup(가입 전 결제 예약)
--             | refunded(환불 차감/예약 취소) | ignored(대상 아님·관리자/평생무료 건너뜀) | error | test
--   · granted_days: 그 이벤트가 실제로 지급(payment.completed) 하거나 차감(payment.refunded) 한 일수.
--     환불은 원 payment.completed 의 granted_days 를 읽어 같은 일수만 차감한다(과거 기록에 없으면 365일 폴백).
-- ----------------------------------------------------------------------------

create table if not exists public.payment_events (
  id               uuid primary key default gen_random_uuid(),
  idempotency_key  text unique not null,
  event_id         text,
  event_type       text not null,
  merchant_uid     text,
  target_email     text,
  amount           integer,
  granted_days     integer,
  status           text not null default 'processing'
                     check (status in ('processing', 'applied', 'queued_signup', 'refunded', 'ignored', 'error', 'test')),
  note             text,
  payload          jsonb,
  occurred_at      timestamptz,
  created_at       timestamptz not null default now()
);

-- 이미 만들어진 payment_events 테이블에도 granted_days 컬럼을 추가한다(idempotent).
alter table public.payment_events add column if not exists granted_days integer;

comment on table  public.payment_events is '그로블(groble.im) Pro 기본형 웹훅 결제 이벤트 기록. idempotency_key(X-Groble-Idempotency-Key)로 멱등 처리하며, service_role(Edge Function)만 쓰고 관리자는 SELECT 만 할 수 있다.';
comment on column public.payment_events.target_email is '결제자가 입력한 앱 가입 이메일(소문자·trim 정규화). questionAnswers 의 이메일 질문 답 → buyer.email 순으로 채택.';
comment on column public.payment_events.merchant_uid is '그로블 결제 주문 식별자(merchantUid). payment.refunded 와의 매칭 키.';
comment on column public.payment_events.granted_days is '그 이벤트가 실제로 지급(payment.completed: 90/180/365) 하거나 차감(payment.refunded: 같은 일수) 한 일수. 과거 기록은 null 이며 환불 시 365일 폴백.';
comment on column public.payment_events.payload is '웹훅 원문에서 전화번호·카드번호 등 민감정보를 마스킹/제외한 감사용 스냅샷.';

create index if not exists payment_events_merchant_uid_idx  on public.payment_events (merchant_uid);
create index if not exists payment_events_target_email_idx  on public.payment_events (target_email);
create index if not exists payment_events_event_type_idx    on public.payment_events (event_type);
create index if not exists payment_events_created_at_idx    on public.payment_events (created_at desc);

-- ----------------------------------------------------------------------------
-- 1-4) 가입 전 결제 사전 지급 예약 (pending_license_grants)
--   · 결제 시점에 아직 앱 회원이 아닌 이메일도 결제 내역을 잃지 않도록 저장한다.
--   · 회원가입(handle_new_user) 시 이메일이 일치하는 미적용 예약이 있으면
--     30일 무료 체험 대신 예약 일수(3개월 90 / 6개월 180 / 1년 365, 기존 행은 기본 365)를 즉시 지급하고 applied_at = now() 로 표시한다.
--   · 환불로 예약이 취소되면 revoked_at = now() 로 표시해 가입 시 지급하지 않는다.
-- ----------------------------------------------------------------------------

create table if not exists public.pending_license_grants (
  id           uuid primary key default gen_random_uuid(),
  merchant_uid text unique not null,
  email        text not null,
  days         integer not null default 365,
  applied_at   timestamptz,
  applied_user_id uuid references auth.users(id) on delete set null,
  revoked_at   timestamptz,
  note         text,
  created_at   timestamptz not null default now()
);

alter table public.pending_license_grants
  add column if not exists applied_user_id uuid references auth.users(id) on delete set null;

comment on column public.pending_license_grants.applied_user_id is '이 예약을 지급받은 회원(auth.users.id). 가입 트리거 지급은 null, set_my_payment_email() 자동 지급은 해당 회원 id.';

comment on table  public.pending_license_grants is '그로블 사전 결제 예약. 결제 후 아직 가입하지 않은 이메일도 가입 시 예약 일수(days: 90/180/365) 이용권을 자동 지급받는다(service_role 전용).';
comment on column public.pending_license_grants.applied_at is '회원가입 트리거(handle_new_user)가 지급을 완료한 시각. null 이면 미지급.';
comment on column public.pending_license_grants.revoked_at is '환불(payment.refunded)로 예약이 취소된 시각.';

create index if not exists pending_license_grants_email_idx on public.pending_license_grants (lower(btrim(email)));

-- ----------------------------------------------------------------------------
-- 1-5) 회원 접속 기록 (user_activity)
--   · 관리자 [회원 관리] 화면에서만 보는 '최근 접속 시각'과 '접속 횟수'다.
--   · 일반 회원은 본인 행도 SELECT 할 수 없다(정책은 is_admin() 만 허용).
--   · INSERT/UPDATE/DELETE 정책 없음 — 쓰기는 SECURITY DEFINER RPC record_my_activity() 가 본인 행만 한다.
-- ----------------------------------------------------------------------------

create table if not exists public.user_activity (
  user_id      uuid primary key references auth.users(id) on delete cascade,
  last_seen_at timestamptz,
  visit_count  integer not null default 0,
  updated_at   timestamptz not null default now()
);

comment on table  public.user_activity is '회원별 최근 접속 시각·접속 횟수(관리자 전용). SELECT 는 is_admin() 만 허용하고, 쓰기는 SECURITY DEFINER RPC record_my_activity() 가 본인 행만 갱신한다. 일반 회원 화면에는 표시하지 않는다.';
comment on column public.user_activity.last_seen_at is '마지막으로 앱에 접속한 시각. record_my_activity() 를 부를 때마다 갱신된다.';
comment on column public.user_activity.visit_count is '접속 횟수. 마지막 접속 뒤 10분 이상 지나 다시 기록했을 때만 1씩 증가한다(첫 기록은 1).';

create index if not exists user_activity_last_seen_at_idx on public.user_activity (last_seen_at desc);

-- ----------------------------------------------------------------------------
-- 1-6) 익명 랜딩 방문·온보딩 이탈 카운터 (landing_events)
--   · 개인정보(IP·이메일·기기 식별자) 없음 — 클라이언트 localStorage(dobae_vid)에 만든 랜덤 UUID,
--     이벤트 이름, document.referrer 의 호스트명만 저장한다.
--   · 관리자 [회원 관리] 화면의 '방문자·이탈 통계' 카드에서만 본다.
--   · SELECT 는 is_admin() 만. INSERT/UPDATE/DELETE 정책 없음 — 쓰기는 SECURITY DEFINER RPC
--     record_landing_event() 로만, 조회는 SECURITY DEFINER RPC get_landing_stats() 로만 한다.
-- ----------------------------------------------------------------------------

create table if not exists public.landing_events (
  id            bigserial primary key,
  visitor_id    text not null,
  event         text not null constraint landing_events_event_check check (event in (
                  'landing_view','slide_2','slide_3','slide_4','slide_5','slide_6','slide_7',
                  'cta_signup','cta_login','cta_guide','demo_start')),
  referrer_host text constraint landing_events_referrer_host_len check (referrer_host is null or char_length(referrer_host) <= 100),
  created_at    timestamptz not null default now()
);

-- 2026-12-22: 'demo_start'(1장·7장 '가입 없이 먼저 써보기' 클릭) 이벤트 추가 —
-- 이미 만들어진 테이블에도 같은 제약이 적용되도록 제약을 교체한다(멱등).
alter table public.landing_events drop constraint if exists landing_events_event_check;
alter table public.landing_events add constraint landing_events_event_check check (event in (
  'landing_view','slide_2','slide_3','slide_4','slide_5','slide_6','slide_7',
  'cta_signup','cta_login','cta_guide','demo_start'));

comment on table  public.landing_events is '익명 랜딩 방문·온보딩 이탈 카운터(관리자 전용 통계). 개인정보 없음 — 랜덤 visitor_id·이벤트·유입 호스트명만 저장. SELECT 는 is_admin() 만, 쓰기는 SECURITY DEFINER RPC record_landing_event() 로만 한다.';
comment on column public.landing_events.visitor_id is '클라이언트 localStorage(dobae_vid)에 만든 랜덤 UUID. IP·이메일·기기 식별자 등 개인정보는 저장하지 않는다.';
comment on column public.landing_events.event is 'landing_view(랜딩 열림) / slide_2~slide_7(온보딩 2~7장 도달) / cta_signup·cta_login·cta_guide(버튼 클릭) / demo_start(가입 없이 먼저 써보기 클릭)';
comment on column public.landing_events.referrer_host is 'document.referrer 의 호스트명만 추출(예: band.us, cafe.naver.com). 직접 접속이면 null.';

create index if not exists landing_events_created_at_idx on public.landing_events (created_at desc);
create index if not exists landing_events_visitor_event_idx on public.landing_events (visitor_id, event);

-- ----------------------------------------------------------------------------
-- 1-7) 친구 초대 보상 기록 (referrals)
--   · 초대 1건 = 1행. invitee_id UNIQUE 로 한 친구(invitee_id)당 평생 1회만 보상한다.
--   · 쓰기는 SECURITY DEFINER RPC claim_referral() 로만, 조회는 관리자 또는 당사자만(RLS).
-- ----------------------------------------------------------------------------
create table if not exists public.referrals (
  id                 bigserial primary key,
  inviter_id         uuid not null references public.profiles(id) on delete cascade,
  invitee_id         uuid not null unique references public.profiles(id) on delete cascade,
  code_used          text not null,
  inviter_days_added integer not null default 30,
  invitee_days_added integer not null default 30,
  created_at         timestamptz not null default now()
);

comment on table  public.referrals is '친구 초대 보상 기록. 한 친구(invitee_id)당 평생 1회만 보상한다(UNIQUE). 쓰기는 SECURITY DEFINER RPC claim_referral() 로만, 조회는 관리자 또는 당사자만.';
comment on column public.referrals.code_used is 'claim_referral() 호출 당시 입력한 초대 코드(정규화: 대문자·trim).';
comment on column public.referrals.inviter_days_added is '초대한 사람에게 지급한 일수. 이미 평생 무료(expires_at IS NULL)였다면 0.';
comment on column public.referrals.invitee_days_added is '초대받은 친구에게 지급한 일수. 이미 평생 무료였다면 0.';

create index if not exists referrals_inviter_created_idx
  on public.referrals (inviter_id, created_at desc);

-- ----------------------------------------------------------------------------
-- 1-8) 앱 내 불편·건의함 (feedback)
--   · [내 계정] → 💬 불편한 점 · 기능 요청 에서 보낸 건의 1건 = 1행.
--   · 쓰기는 SECURITY DEFINER RPC submit_feedback() 로만(프로필 이메일·이름 자동 채움, 1분 내 도배 방지).
--   · SELECT·UPDATE 는 is_admin() 만(관리자 [회원 관리] 의 '받은 건의').
-- ----------------------------------------------------------------------------
create table if not exists public.feedback (
  id          bigserial primary key,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  user_email  text not null default '',
  user_name   text not null default '',
  category    text not null default '불편'
              constraint feedback_category_check check (category in ('불편','기능요청','기타')),
  message     text not null
              constraint feedback_message_len_check check (char_length(btrim(message)) between 1 and 1000),
  status      text not null default 'new'
              constraint feedback_status_check check (status in ('new','done')),
  created_at  timestamptz not null default now()
);

comment on table  public.feedback is '앱 내 [내 계정] → 💬 불편한 점 · 기능 요청 건의함. 쓰기는 SECURITY DEFINER RPC submit_feedback() 로만 하고, SELECT·UPDATE 는 관리자(is_admin())만 할 수 있다.';
comment on column public.feedback.user_email is '건의를 보낸 회원 이메일(보낸 시점의 profiles.email 스냅샷).';
comment on column public.feedback.user_name is '건의를 보낸 회원 표시 이름(보낸 시점의 profiles.display_name 스냅샷).';
comment on column public.feedback.category is '분류: 불편 | 기능요청 | 기타';
comment on column public.feedback.message is '건의 본문(앞뒤 공백 제거 후 1~1000자).';
comment on column public.feedback.status is '처리 상태: new(새 건의) | done(관리자가 확인 완료)';

create index if not exists feedback_status_created_idx on public.feedback (status, created_at desc);
create index if not exists feedback_user_created_idx   on public.feedback (user_id, created_at desc);

-- ----------------------------------------------------------------------------
-- 2) 헬퍼 함수 (SECURITY DEFINER + 고정 search_path)
--    RLS 정책 안에서 profiles 를 다시 조회해야 하므로 SECURITY DEFINER 로 두어
--    RLS 재귀를 피한다. search_path 를 public 으로 고정해 함수 하이재킹을 막는다.
-- ----------------------------------------------------------------------------

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.profiles p
     where p.id = auth.uid()
       and p.role = 'admin'
       and p.status = 'active'
  );
$$;

create or replace function public.is_active_user()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.profiles p
     where p.id = auth.uid()
       and p.status = 'active'
       and (p.expires_at is null or p.expires_at > now())
  );
$$;

revoke all on function public.is_admin()       from public;
revoke all on function public.is_active_user() from public;
grant execute on function public.is_admin()       to authenticated, service_role;
grant execute on function public.is_active_user() to authenticated, service_role;

-- 2-1) 접속 기록 RPC — 로그인한 회원이 자기 접속 기록만 갱신한다.
--      · auth.uid() 가 null(anon 등)이면 아무것도 하지 않고 종료한다.
--      · SECURITY DEFINER + search_path = '' 로 고정해 search_path 하이재킹을 막는다.
--      · 최초 행이면 last_seen_at = now(), visit_count = 1, updated_at = now().
--      · 기존 행이면 last_seen_at·updated_at 은 매 호출 갱신하고, visit_count 는
--        마지막 접속이 10분 이상 지났을 때만 1 올린다.
--      · public.profiles 등 다른 테이블은 건드리지 않는다.
create or replace function public.record_my_activity()
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
begin
  if v_uid is null then
    return;
  end if;

  insert into public.user_activity as ua (user_id, last_seen_at, visit_count, updated_at)
  values (v_uid, now(), 1, now())
  on conflict (user_id) do update
     set visit_count = case
           when ua.last_seen_at is null or ua.last_seen_at < now() - interval '10 minutes'
             then ua.visit_count + 1
           else ua.visit_count
         end,
         last_seen_at = now(),
         updated_at   = now();
end;
$$;

revoke all on function public.record_my_activity() from public;
revoke all on function public.record_my_activity() from anon;
grant execute on function public.record_my_activity() to authenticated, service_role;

-- 2-2) 랜딩 이벤트 기록 RPC — 비로그인(anon)도 부를 수 있다.
--      · p_visitor_id 길이 8~64, p_event 화이트리스트 검증.
--      · p_referrer_host 는 영숫자·'.'·'-'만 남기고 100자 이내로 정리(빈 값이면 null).
--      · 같은 (visitor_id, event) 가 최근 24시간 안에 이미 있으면 INSERT 를 생략하고 조용히 ok:true 를 돌려준다.
create or replace function public.record_landing_event(
  p_visitor_id text,
  p_event text,
  p_referrer_host text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_vid  text := btrim(coalesce(p_visitor_id, ''));
  v_ev   text := btrim(coalesce(p_event, ''));
  v_host text;
  v_dup  boolean;
begin
  if char_length(v_vid) < 8 or char_length(v_vid) > 64 or v_vid ~ '[[:cntrl:]]' then
    raise exception 'invalid_visitor_id' using errcode = '22023';
  end if;

  if v_ev not in ('landing_view','slide_2','slide_3','slide_4','slide_5','slide_6','slide_7',
                  'cta_signup','cta_login','cta_guide','demo_start') then
    raise exception 'invalid_event' using errcode = '22023';
  end if;

  v_host := lower(regexp_replace(coalesce(p_referrer_host, ''), '[^A-Za-z0-9.-]', '', 'g'));
  if v_host = '' then
    v_host := null;
  else
    v_host := left(v_host, 100);
  end if;

  -- 같은 방문자의 같은 이벤트가 동시에 들어와도 중복되지 않게 잠근다.
  perform pg_advisory_xact_lock(hashtext(v_vid || '|' || v_ev));

  select exists (
    select 1
      from public.landing_events le
     where le.visitor_id = v_vid
       and le.event = v_ev
       and le.created_at > now() - interval '24 hours'
  ) into v_dup;

  if v_dup then
    return jsonb_build_object('ok', true, 'recorded', false);
  end if;

  insert into public.landing_events (visitor_id, event, referrer_host)
  values (v_vid, v_ev, v_host);

  return jsonb_build_object('ok', true, 'recorded', true);
end;
$$;

revoke all on function public.record_landing_event(text, text, text) from public;
grant execute on function public.record_landing_event(text, text, text) to anon, authenticated, service_role;

-- 2-3) 랜딩 통계 RPC — 관리자(is_admin()) 전용.
--      · 맨 처음 관리자 가드(아니면 42501 admin_only).
--      · p_days: 1 = 오늘(Asia/Seoul 자정 00:00 이후), 2~90 = 최근 N일(롤링 N×24시간), 0 이하 또는 NULL 이면 전체 기간.
--        90 초과는 90으로 제한.
--      · 반환: visitors, landing_view~cta_guide 단계별 고유 방문자 수, demo_start(체험해보기 클릭 고유 방문자 수),
--              today_visitors(Asia/Seoul 오늘),
--              referrers(유입 호스트 상위 5개 [{host, count}], 직접 접속이면 host=null).
create or replace function public.get_landing_stats(p_days int default 7)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_days        int := p_days;
  v_since       timestamptz;
  v_today_start timestamptz;
  v_res         jsonb;
begin
  if not public.is_admin() then
    raise exception 'admin_only' using errcode = '42501';
  end if;

  v_today_start := (date_trunc('day', now() at time zone 'Asia/Seoul')) at time zone 'Asia/Seoul';

  if v_days is null or v_days <= 0 then
    v_since := null;               -- 전체 기간
  elsif v_days = 1 then
    v_since := v_today_start;      -- 오늘(Asia/Seoul 자정 00:00 이후)
  else
    if v_days > 90 then v_days := 90; end if;
    v_since := now() - make_interval(days => v_days);
  end if;

  with ev as (
    select le.visitor_id, le.event, le.referrer_host
      from public.landing_events le
     where v_since is null or le.created_at >= v_since
  )
  select jsonb_build_object(
    'days', case when v_since is null then null else v_days end,
    'visitors', (select count(distinct visitor_id) from ev),
    'landing_view', (select count(distinct visitor_id) from ev where event = 'landing_view'),
    'slide_2', (select count(distinct visitor_id) from ev where event = 'slide_2'),
    'slide_3', (select count(distinct visitor_id) from ev where event = 'slide_3'),
    'slide_4', (select count(distinct visitor_id) from ev where event = 'slide_4'),
    'slide_5', (select count(distinct visitor_id) from ev where event = 'slide_5'),
    'slide_6', (select count(distinct visitor_id) from ev where event = 'slide_6'),
    'slide_7', (select count(distinct visitor_id) from ev where event = 'slide_7'),
    'cta_signup', (select count(distinct visitor_id) from ev where event = 'cta_signup'),
    'cta_login', (select count(distinct visitor_id) from ev where event = 'cta_login'),
    'cta_guide', (select count(distinct visitor_id) from ev where event = 'cta_guide'),
    'demo_start', (select count(distinct visitor_id) from ev where event = 'demo_start'),
    'today_visitors', (
      select count(distinct le.visitor_id)
        from public.landing_events le
       where le.event = 'landing_view'
         and le.created_at >= v_today_start
    ),
    'referrers', coalesce((
      select jsonb_agg(jsonb_build_object('host', x.host, 'count', x.cnt) order by x.cnt desc, x.host asc nulls last)
        from (
          select ev.referrer_host as host, count(distinct ev.visitor_id)::int as cnt
            from ev
           where ev.event = 'landing_view'
           group by ev.referrer_host
           order by cnt desc, host asc nulls last
           limit 5
        ) x
    ), '[]'::jsonb)
  ) into v_res;

  return v_res;
end;
$$;

revoke all on function public.get_landing_stats(int) from public;
revoke all on function public.get_landing_stats(int) from anon;
grant execute on function public.get_landing_stats(int) to authenticated, service_role;

-- 2-4) 초대 코드 생성 함수 — 내부 전용(트리거·RPC 만 사용)
--      후보 문자: A-Z(단, I·O 제외) + 2-9 → 0/O/1/I 를 제외한 32글자, 8자리
create or replace function public.generate_unique_referral_code()
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  v_code     text;
  v_bytes    bytea;
  v_try      integer := 0;
  i          integer;
begin
  loop
    v_try   := v_try + 1;
    v_bytes := pg_catalog.uuid_send(pg_catalog.gen_random_uuid());
    v_code  := '';
    for i in 0..7 loop
      v_code := v_code || substr(v_alphabet, (pg_catalog.get_byte(v_bytes, i) % length(v_alphabet)) + 1, 1);
    end loop;

    exit when not exists (
      select 1 from public.profiles p where p.referral_code = v_code
    );

    if v_try >= 20 then
      raise exception 'referral_code_generation_failed' using errcode = 'P0001';
    end if;
  end loop;

  return v_code;
end;
$$;

revoke all on function public.generate_unique_referral_code() from public;
revoke all on function public.generate_unique_referral_code() from anon;
revoke all on function public.generate_unique_referral_code() from authenticated;
grant execute on function public.generate_unique_referral_code() to service_role;

-- 2-5) RPC claim_referral(p_code text) — 원자적 친구 초대 보상 지급
--    - 로그인 회원(auth.uid())만 호출 가능. 미로그인 → not_authenticated 오류.
--    - 같은 피추천인의 동시 호출은 advisory lock 으로 직렬화한다.
--    - 반환: {ok:false, reason:'invalid_code'|'self_referral'|'already_claimed'|'not_new_user'|'profile_not_found'}
--            {ok:true, invitee_expires_at, inviter_days_added, invitee_days_added, already_lifetime, invitee_lifetime}
--    - 지급 규칙
--        · 초대한 사람: expires_at 이 NULL 이 아니면 GREATEST(expires_at, now()) + 30일, NULL(평생)이면 그대로 NULL
--        · 초대받은 친구: expires_at 이 NULL 이 아니면 GREATEST(expires_at, now()) + 30일(기본 30일 체험 + 30일 = 60일)
--        · 두 경우 모두 referral_count + 1, referred_by = inviter.id, referrals 1행 기록
create or replace function public.claim_referral(p_code text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid           uuid := auth.uid();
  v_code          text := upper(btrim(coalesce(p_code, '')));
  v_now           timestamptz := now();
  v_inviter       public.profiles%rowtype;
  v_invitee       public.profiles%rowtype;
  v_inviter_exp   timestamptz;
  v_invitee_exp   timestamptz;
  v_inviter_days  integer := 0;
  v_invitee_days  integer := 0;
  v_inserted      integer := 0;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  if v_code = '' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_code');
  end if;

  select * into v_inviter
    from public.profiles p
   where p.referral_code = v_code
   limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'invalid_code');
  end if;

  if v_inviter.id = v_uid then
    return jsonb_build_object('ok', false, 'reason', 'self_referral');
  end if;

  -- 같은 피추천인이 동시에 여러 번 호출해도 한 번만 보상되도록 직렬화한다.
  perform pg_advisory_xact_lock(hashtext('referral_invitee:' || v_uid::text));

  select * into v_invitee
    from public.profiles p
   where p.id = v_uid
   for update;

  if not found then
    return jsonb_build_object('ok', false, 'reason', 'profile_not_found');
  end if;

  if v_invitee.referred_by is not null
     or exists (select 1 from public.referrals r where r.invitee_id = v_uid) then
    return jsonb_build_object('ok', false, 'reason', 'already_claimed');
  end if;

  if v_invitee.created_at < v_now - interval '7 days' then
    return jsonb_build_object('ok', false, 'reason', 'not_new_user');
  end if;

  -- 초대한 사람 행을 잠그고 최신 상태를 다시 읽는다.
  select * into v_inviter
    from public.profiles p
   where p.id = v_inviter.id
   for update;

  if v_inviter.expires_at is not null then
    v_inviter_exp  := greatest(v_inviter.expires_at, v_now) + interval '30 days';
    v_inviter_days := 30;
  else
    v_inviter_exp  := null;      -- 평생 무료 계정은 그대로 유지
    v_inviter_days := 0;
  end if;

  if v_invitee.expires_at is not null then
    v_invitee_exp  := greatest(v_invitee.expires_at, v_now) + interval '30 days';
    v_invitee_days := 30;
  else
    v_invitee_exp  := null;      -- 이미 평생 무료인 친구는 그대로 유지
    v_invitee_days := 0;
  end if;

  insert into public.referrals (inviter_id, invitee_id, code_used, inviter_days_added, invitee_days_added)
  values (v_inviter.id, v_uid, v_code, v_inviter_days, v_invitee_days)
  on conflict (invitee_id) do nothing;
  get diagnostics v_inserted = row_count;

  if v_inserted = 0 then
    return jsonb_build_object('ok', false, 'reason', 'already_claimed');
  end if;

  update public.profiles p
     set expires_at     = v_inviter_exp,
         referral_count = p.referral_count + 1
   where p.id = v_inviter.id;

  update public.profiles p
     set expires_at  = v_invitee_exp,
         referred_by = v_inviter.id
   where p.id = v_uid;

  return jsonb_build_object(
    'ok', true,
    'invitee_expires_at', v_invitee_exp,
    'inviter_days_added', v_inviter_days,
    'invitee_days_added', v_invitee_days,
    'already_lifetime', (v_inviter.expires_at is null),
    'invitee_lifetime', (v_invitee.expires_at is null)
  );
end;
$$;

revoke all on function public.claim_referral(text) from public;
revoke all on function public.claim_referral(text) from anon;
grant execute on function public.claim_referral(text) to authenticated, service_role;

-- 2-6) RPC get_my_referral_info() — auth.uid() 기준 내 초대 코드·초대 성공 수·초대 사용 여부·받은 보너스 일수
create or replace function public.get_my_referral_info()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_uid           uuid := auth.uid();
  v_p             public.profiles%rowtype;
  v_invitee_days  integer := 0;
  v_inviter_days  integer := 0;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  select * into v_p
    from public.profiles p
   where p.id = v_uid;

  if not found then
    raise exception 'profile_not_found' using errcode = 'P0002';
  end if;

  select coalesce(sum(r.invitee_days_added), 0)::integer
    into v_invitee_days
    from public.referrals r
   where r.invitee_id = v_uid;

  select coalesce(sum(r.inviter_days_added), 0)::integer
    into v_inviter_days
    from public.referrals r
   where r.inviter_id = v_uid;

  return jsonb_build_object(
    'referral_code', v_p.referral_code,
    'referral_count', v_p.referral_count,
    'referred_by', v_p.referred_by,
    'has_used_invite', (v_p.referred_by is not null),
    'invitee_bonus_days', v_invitee_days,
    'inviter_bonus_days', v_inviter_days,
    'total_bonus_days', v_invitee_days + v_inviter_days,
    'expires_at', v_p.expires_at,
    'is_lifetime', (v_p.expires_at is null)
  );
end;
$$;

revoke all on function public.get_my_referral_info() from public;
revoke all on function public.get_my_referral_info() from anon;
grant execute on function public.get_my_referral_info() to authenticated, service_role;

-- 2-7) RPC submit_feedback(p_category text, p_message text) — 앱 내 불편·건의함
--      · auth.uid() 없으면 28000 not_authenticated 예외
--      · category 는 '불편' | '기능요청' | '기타' 만 허용(아니면 22023 invalid_category)
--      · message 는 btrim 후 1~1000자(비면 invalid_message, 1000자 초과면 message_too_long)
--      · 같은 회원이 1분 안에 다시 보내면 INSERT 하지 않고 {ok:false, reason:'rate_limited', retry_after_seconds:N}
--      · user_email · user_name 은 profiles 에서 자동으로 채운다(클라이언트 위조 불가)
create or replace function public.submit_feedback(
  p_category text,
  p_message  text
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid   uuid := auth.uid();
  v_cat   text := btrim(coalesce(p_category, ''));
  v_msg   text := btrim(coalesce(p_message, ''));
  v_email text := '';
  v_name  text := '';
  v_now   timestamptz := now();
  v_last  timestamptz;
  v_wait  int;
  v_id    bigint;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  if v_cat not in ('불편','기능요청','기타') then
    raise exception 'invalid_category' using errcode = '22023';
  end if;

  if char_length(v_msg) < 1 then
    raise exception 'invalid_message' using errcode = '22023';
  end if;

  if char_length(v_msg) > 1000 then
    raise exception 'message_too_long' using errcode = '22023';
  end if;

  select coalesce(p.email, ''), coalesce(p.display_name, '')
    into v_email, v_name
    from public.profiles p
   where p.id = v_uid;

  if not found then
    raise exception 'profile_not_found' using errcode = 'P0002';
  end if;

  -- 같은 회원의 건의가 동시에 들어와도 1분 제한이 뚫리지 않게 잠근다.
  perform pg_advisory_xact_lock(hashtext('feedback_submit:' || v_uid::text));

  select max(f.created_at)
    into v_last
    from public.feedback f
   where f.user_id = v_uid;

  if v_last is not null and v_last > v_now - interval '1 minute' then
    v_wait := greatest(1, ceil(extract(epoch from (v_last + interval '1 minute' - v_now)))::int);
    return jsonb_build_object('ok', false, 'reason', 'rate_limited', 'retry_after_seconds', v_wait);
  end if;

  insert into public.feedback (user_id, user_email, user_name, category, message)
  values (v_uid, v_email, v_name, v_cat, v_msg)
  returning id into v_id;

  return jsonb_build_object('ok', true, 'id', v_id, 'status', 'new', 'category', v_cat, 'created_at', v_now);
end;
$$;

revoke all on function public.submit_feedback(text, text) from public;
revoke all on function public.submit_feedback(text, text) from anon;
grant execute on function public.submit_feedback(text, text) to authenticated, service_role;

-- 2-8) RPC set_my_payment_email(p_email text) — 이메일 없는 카카오 가입자 결제 이메일 연결 + 즉시 자동 연장
--      · auth.uid() 본인만, profiles.email 이 이미 있으면 already_has_email
--      · lower(trim) 정규화 + 형식 검증, 다른 회원의 email·payment_email 과 겹치면 already_taken
--      · 저장 후 같은 이메일의 미적용 pending_license_grants 를 즉시 가산하고 applied_user_id 기록
--      · 반환 { ok:true, payment_email, applied_count, expires_at } / { ok:false, reason }
create or replace function public.set_my_payment_email(p_email text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid       uuid := auth.uid();
  v_email     text := lower(btrim(coalesce(p_email, '')));
  v_me        record;
  v_conflict  boolean := false;
  v_days      integer := 0;
  v_merchants text := '';
  v_count     integer := 0;
  v_now       timestamptz := now();
  v_base      timestamptz;
  v_new_exp   timestamptz;
begin
  if v_uid is null then
    raise exception 'not_authenticated' using errcode = '28000';
  end if;

  if v_email = ''
     or char_length(v_email) > 254
     or v_email !~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' then
    return jsonb_build_object('ok', false, 'reason', 'invalid_email');
  end if;

  select p.id, p.email, p.payment_email, p.role, p.status, p.expires_at
    into v_me
    from public.profiles p
   where p.id = v_uid
   for update;

  if not found then
    raise exception 'profile_not_found' using errcode = 'P0002';
  end if;

  if btrim(coalesce(v_me.email, '')) <> '' then
    return jsonb_build_object('ok', false, 'reason', 'already_has_email');
  end if;

  select exists (
    select 1
      from public.profiles p
     where p.id <> v_uid
       and (
         lower(btrim(coalesce(p.email, ''))) = v_email
         or lower(btrim(coalesce(p.payment_email, ''))) = v_email
       )
  ) into v_conflict;

  if v_conflict then
    return jsonb_build_object('ok', false, 'reason', 'already_taken');
  end if;

  begin
    update public.profiles
       set payment_email = v_email
     where id = v_uid;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'reason', 'already_taken');
  end;

  if v_me.role = 'admin' or v_me.expires_at is null then
    return jsonb_build_object(
      'ok', true,
      'payment_email', v_email,
      'applied_count', 0,
      'expires_at', v_me.expires_at
    );
  end if;

  perform pg_advisory_xact_lock(hashtext('set_payment_email:' || v_uid::text));

  perform 1
    from public.pending_license_grants g
   where lower(btrim(g.email)) = v_email
     and g.applied_at is null
     and g.revoked_at is null
   for update;

  select coalesce(sum(g.days), 0),
         coalesce(string_agg(g.merchant_uid, ', ' order by g.created_at), ''),
         count(*)
    into v_days, v_merchants, v_count
    from public.pending_license_grants g
   where lower(btrim(g.email)) = v_email
     and g.applied_at is null
     and g.revoked_at is null;

  if v_count > 0 and v_days > 0 then
    v_base := greatest(v_now, v_me.expires_at);
    v_new_exp := v_base + make_interval(days => v_days);

    update public.profiles
       set expires_at = v_new_exp,
           status = 'active',
           admin_note = '카카오 결제 이메일 연결 자동 연장 (' || v_merchants || ', ' || v_days || '일)'
     where id = v_uid;

    update public.pending_license_grants g
       set applied_at = v_now,
           applied_user_id = v_uid,
           note = case
                    when coalesce(g.note, '') = '' then '카카오 결제 이메일 연결 시 자동 지급'
                    else g.note || ' / 카카오 결제 이메일 연결 시 자동 지급'
                  end
     where lower(btrim(g.email)) = v_email
       and g.applied_at is null
       and g.revoked_at is null;

    update public.payment_events e
       set status = 'applied',
           note = coalesce(e.note, '') || ' / 카카오 결제 이메일 연결(set_my_payment_email) 즉시 적용'
     where e.event_type = 'payment.completed'
       and e.status = 'queued_signup'
       and lower(btrim(coalesce(e.target_email, ''))) = v_email;

    return jsonb_build_object(
      'ok', true,
      'payment_email', v_email,
      'applied_count', v_count,
      'applied_days', v_days,
      'expires_at', v_new_exp
    );
  end if;

  return jsonb_build_object(
    'ok', true,
    'payment_email', v_email,
    'applied_count', 0,
    'expires_at', v_me.expires_at
  );
end;
$$;

revoke all on function public.set_my_payment_email(text) from public;
revoke all on function public.set_my_payment_email(text) from anon;
grant execute on function public.set_my_payment_email(text) to authenticated, service_role;

-- ----------------------------------------------------------------------------
-- 3) 트리거 함수
-- ----------------------------------------------------------------------------

-- 3-1) auth.users 에 새 행이 생기면 profiles 행을 자동 생성한다.
--      - 표시 이름·휴대폰은 회원가입 시 넘긴 raw_user_meta_data 에서 가져온다.
--        표시 이름은 display_name → full_name → name → nickname 순서로, 빈 값이 아닌 첫 값을 쓴다.
--        (카카오 OAuth 는 display_name 키 없이 name·full_name 만 주므로 그대로면 ''가 저장된다.)
--      - 그로블 사전 결제(pending_license_grants) 예약이 이 이메일에 있으면
--        30일 무료 체험 대신 예약 일수(90/180/365일)를 즉시 지급하고 applied_at = now() 로 표시한다.
--      - 그 외 신규 가입자는 자동 30일 무료 체험으로 즉시 시작한다:
--        role='user', status='active', expires_at = now() + interval '30 days'.
--        30일이 지나면 is_active_user() 가 false 가 되어 자동으로 잠긴다(자동 결제 없음).
--      - 권한은 항상 role='user' 이며, 관리자 지정은 SQL Editor 에서만 한다(자가 승인 불가).
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_email     text := lower(btrim(coalesce(new.email, '')));
  v_days      integer := 0;
  v_merchants text := '';
  v_expires   timestamptz;
  v_note      text;
  v_code      text := public.generate_unique_referral_code();
begin
  -- 그로블 사전 결제(가입 전 결제) 예약이 있으면 합산 일수를 즉시 지급한다.
  if v_email <> '' then
    select coalesce(sum(g.days), 0), coalesce(string_agg(g.merchant_uid, ', ' order by g.created_at), '')
      into v_days, v_merchants
      from public.pending_license_grants g
     where lower(btrim(g.email)) = v_email
       and g.applied_at is null
       and g.revoked_at is null;
  end if;

  if v_days > 0 then
    v_expires := now() + make_interval(days => v_days);
    v_note    := '그로블 자동 연장 (' || v_merchants || ')';
  else
    v_expires := now() + interval '30 days';
    v_note    := '자동 30일 무료 체험';
  end if;

  insert into public.profiles (id, email, display_name, phone, role, status, expires_at, admin_note, referral_code)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(
      left(
        coalesce(
          nullif(btrim(coalesce(new.raw_user_meta_data ->> 'display_name', '')), ''),
          nullif(btrim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), ''),
          nullif(btrim(coalesce(new.raw_user_meta_data ->> 'name', '')), ''),
          nullif(btrim(coalesce(new.raw_user_meta_data ->> 'nickname', '')), ''),
          ''
        ),
        60
      ),
      ''
    ),
    coalesce(left(btrim(coalesce(new.raw_user_meta_data ->> 'phone', '')), 30), ''),
    'user',
    'active',
    v_expires,
    v_note,
    v_code
  )
  on conflict (id) do nothing;

  -- 이메일이 일치하는 미적용 예약을 지급 완료로 표시한다.
  if v_days > 0 then
    update public.pending_license_grants g
       set applied_at = now(),
           note = case when coalesce(g.note, '') = '' then '가입 시 자동 지급' else g.note || ' / 가입 시 자동 지급' end
     where lower(btrim(g.email)) = v_email
       and g.applied_at is null
       and g.revoked_at is null;
  end if;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 3-2) 관리자가 아닌 사용자가 보호된 프로필 항목(role, status, expires_at, admin_note, email, referral_code, referred_by, referral_count)을
--      바꾸지 못하게 막는다. 본인이 바꿀 수 있는 것은 display_name, phone 뿐이다.
--      - 관리자(is_admin())는 허용.
--      - 서버 측 작업(SECURITY DEFINER RPC claim_referral()·service_role·SQL Editor 의 postgres)은 허용.
--        (anon/authenticated 직접 요청은 current_user 가 각각 anon/authenticated 라서 통과하지 못한다.)
create or replace function public.protect_profile_fields()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if public.is_admin() then
    return new;
  end if;

  -- 서버 측 작업(SECURITY DEFINER RPC·service_role·SQL Editor 의 postgres)은 허용.
  -- anon/authenticated 직접 요청은 current_user 가 각각 anon/authenticated 라서 통과하지 못한다.
  if current_user in ('postgres', 'service_role', 'supabase_admin') then
    return new;
  end if;

  if new.role           is distinct from old.role
     or new.status         is distinct from old.status
     or new.expires_at     is distinct from old.expires_at
     or new.admin_note     is distinct from old.admin_note
     or new.email          is distinct from old.email
     or new.payment_email  is distinct from old.payment_email
     or new.id             is distinct from old.id
     or new.created_at     is distinct from old.created_at
     or new.referral_code  is distinct from old.referral_code
     or new.referred_by    is distinct from old.referred_by
     or new.referral_count is distinct from old.referral_count then
    raise exception '보호된 프로필 항목(role, status, expires_at, admin_note, email, payment_email, referral_code, referred_by, referral_count)은 관리자만 변경할 수 있습니다.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists profiles_protect_fields on public.profiles;
create trigger profiles_protect_fields
  before update on public.profiles
  for each row execute function public.protect_profile_fields();

-- 3-3) updated_at 자동 갱신
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists profiles_touch_updated_at on public.profiles;
create trigger profiles_touch_updated_at
  before update on public.profiles
  for each row execute function public.touch_updated_at();

drop trigger if exists user_app_state_touch_updated_at on public.user_app_state;
create trigger user_app_state_touch_updated_at
  before update on public.user_app_state
  for each row execute function public.touch_updated_at();

drop trigger if exists user_activity_touch_updated_at on public.user_activity;
create trigger user_activity_touch_updated_at
  before update on public.user_activity
  for each row execute function public.touch_updated_at();

-- 3-4) profiles 에 INSERT 될 때 referral_code 가 비어 있으면 자동으로 발급한다(방어용 이중 장치).
create or replace function public.profiles_assign_referral_code()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.referral_code is null or btrim(new.referral_code) = '' then
    new.referral_code := public.generate_unique_referral_code();
  else
    new.referral_code := upper(btrim(new.referral_code));
  end if;
  return new;
end;
$$;

revoke all on function public.profiles_assign_referral_code() from public;
revoke all on function public.profiles_assign_referral_code() from anon;
revoke all on function public.profiles_assign_referral_code() from authenticated;

drop trigger if exists profiles_assign_referral_code on public.profiles;
create trigger profiles_assign_referral_code
  before insert on public.profiles
  for each row execute function public.profiles_assign_referral_code();

-- ----------------------------------------------------------------------------
-- 4) RLS (Row Level Security)
-- ----------------------------------------------------------------------------

alter table public.profiles              enable row level security;
alter table public.user_app_state        enable row level security;
alter table public.payment_events        enable row level security;
alter table public.pending_license_grants enable row level security;
alter table public.user_activity         enable row level security;

-- 4-1) profiles -------------------------------------------------------------
--  · SELECT : 본인 행 / 관리자는 전체
--  · UPDATE : 본인 행(이름·연락처만 — 보호 필드는 위 트리거가 차단) / 관리자는 전체
--  · INSERT : 정책 없음 — 행 생성은 SECURITY DEFINER 트리거 handle_new_user() 만 수행
--  · DELETE : 정책 없음 — 계정 삭제는 auth.users 삭제 시 on delete cascade 로 정리

drop policy if exists profiles_select_own on public.profiles;
create policy profiles_select_own
  on public.profiles for select
  to authenticated
  using (auth.uid() = id);

drop policy if exists profiles_select_admin on public.profiles;
create policy profiles_select_admin
  on public.profiles for select
  to authenticated
  using (public.is_admin());

drop policy if exists profiles_update_own on public.profiles;
create policy profiles_update_own
  on public.profiles for update
  to authenticated
  using (auth.uid() = id)
  with check (auth.uid() = id);

drop policy if exists profiles_update_admin on public.profiles;
create policy profiles_update_admin
  on public.profiles for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- 4-2) user_app_state ---------------------------------------------------------
--  · 본인 행 SELECT / INSERT / UPDATE 만, 그것도 is_active_user()
--    (status='active' 이고 만료되지 않음)일 때만 허용한다.
--  · 사용자 현장 데이터(직원 일당·정산·매출)는 프라이버시상 "본인만" 접근하도록 설계했다.
--    관리자(role='admin')도 남의 현장 데이터는 조회할 수 없다(관리자는 profiles 만 본다).
--  · 승인 대기(pending)·중지(suspended)·만료(expired, expires_at 경과 포함) 계정은 데이터를 읽지도 쓰지도 못한다.

drop policy if exists user_app_state_select_own on public.user_app_state;
create policy user_app_state_select_own
  on public.user_app_state for select
  to authenticated
  using (auth.uid() = user_id and public.is_active_user());

drop policy if exists user_app_state_insert_own on public.user_app_state;
create policy user_app_state_insert_own
  on public.user_app_state for insert
  to authenticated
  with check (auth.uid() = user_id and public.is_active_user());

drop policy if exists user_app_state_update_own on public.user_app_state;
create policy user_app_state_update_own
  on public.user_app_state for update
  to authenticated
  using (auth.uid() = user_id and public.is_active_user())
  with check (auth.uid() = user_id and public.is_active_user());

-- 4-3) payment_events ---------------------------------------------------------
--  · SELECT : 관리자(is_admin())만. 쓰기는 service_role(Edge Function groble-webhook) 전용이다.
--  · INSERT/UPDATE/DELETE 정책 없음 — authenticated 는 어떤 행도 쓸 수 없다.

drop policy if exists payment_events_select_admin on public.payment_events;
create policy payment_events_select_admin
  on public.payment_events for select
  to authenticated
  using (public.is_admin());

-- 4-4) pending_license_grants --------------------------------------------------
--  · 정책 없음 — service_role 전용. handle_new_user()(SECURITY DEFINER)가 가입 시 조회·갱신한다.

-- 4-5) user_activity ----------------------------------------------------------
--  · SELECT : 관리자(is_admin())만. 일반 회원은 본인 행도 조회할 수 없다.
--  · INSERT/UPDATE/DELETE 정책 없음 — authenticated 는 직접 쓸 수 없고,
--    접속 기록 갱신은 SECURITY DEFINER RPC record_my_activity() 로만 한다.

drop policy if exists user_activity_select_admin on public.user_activity;
create policy user_activity_select_admin
  on public.user_activity for select
  to authenticated
  using (public.is_admin());

-- 4-6) landing_events --------------------------------------------------------
--  · SELECT : 관리자(is_admin())만. 일반 회원은 어떤 행도 못 보고, anon 은 테이블 권한 자체가 없다.
--  · INSERT/UPDATE/DELETE 정책 없음 — 쓰기는 SECURITY DEFINER RPC record_landing_event() 로만.

alter table public.landing_events enable row level security;

drop policy if exists landing_events_select_admin on public.landing_events;
create policy landing_events_select_admin
  on public.landing_events for select
  to authenticated
  using (public.is_admin());

-- 4-7) referrals -----------------------------------------------------------
--  · SELECT : 관리자(is_admin()) 또는 당사자(초대한 사람·초대받은 사람)만.
--  · INSERT/UPDATE/DELETE 정책 없음 — 쓰기는 SECURITY DEFINER RPC claim_referral() 로만.

alter table public.referrals enable row level security;

drop policy if exists referrals_select_participants on public.referrals;
create policy referrals_select_participants
  on public.referrals for select
  to authenticated
  using (
    public.is_admin()
    or inviter_id = auth.uid()
    or invitee_id = auth.uid()
  );

-- 4-8) feedback -----------------------------------------------------------
--  · SELECT·UPDATE : 관리자(is_admin())만. 일반 회원은 어떤 행도 조회·변경할 수 없다.
--  · INSERT/DELETE 정책 없음 — 쓰기는 SECURITY DEFINER RPC submit_feedback() 로만.

alter table public.feedback enable row level security;

drop policy if exists feedback_select_admin on public.feedback;
create policy feedback_select_admin
  on public.feedback for select
  to authenticated
  using (public.is_admin());

drop policy if exists feedback_update_admin on public.feedback;
create policy feedback_update_admin
  on public.feedback for update
  to authenticated
  using (public.is_admin())
  with check (public.is_admin());

-- ----------------------------------------------------------------------------
-- 5) 권한 정리 (anon 은 아무것도 못 하게, authenticated 는 RLS 범위 안에서만)
-- ----------------------------------------------------------------------------

revoke all on public.profiles              from anon;
revoke all on public.user_app_state        from anon;
revoke all on public.payment_events        from anon;
revoke all on public.pending_license_grants from anon;
revoke all on public.user_activity         from anon;
revoke all on public.landing_events        from public;
revoke all on public.landing_events        from anon;
revoke all on public.landing_events        from authenticated;
revoke all on public.payment_events        from authenticated;
revoke all on public.pending_license_grants from authenticated;
revoke all on public.user_activity         from authenticated;
revoke all on public.referrals             from public;
revoke all on public.referrals             from anon;
revoke all on public.referrals             from authenticated;
revoke all on public.feedback              from public;
revoke all on public.feedback              from anon;
revoke all on public.feedback              from authenticated;

grant select, update                 on public.profiles       to authenticated;
grant select, insert, update         on public.user_app_state to authenticated;
grant select                         on public.payment_events to authenticated;  -- RLS 정책(is_admin)으로 관리자만 통과
grant select                         on public.user_activity  to authenticated;  -- RLS 정책(is_admin)으로 관리자만 통과(쓰기는 RPC 전용)
grant select                         on public.landing_events to authenticated;  -- RLS 정책(is_admin)으로 관리자만 통과(쓰기는 RPC 전용)
grant select                         on public.referrals      to authenticated;  -- RLS 정책(관리자·당사자)으로만 통과(쓰기는 RPC 전용)
grant select, update                 on public.feedback       to authenticated;  -- RLS 정책(is_admin)으로 관리자만 통과(쓰기는 RPC 전용)
grant all on public.profiles, public.user_app_state, public.payment_events, public.pending_license_grants, public.user_activity, public.landing_events, public.referrals, public.feedback to service_role;
grant usage, select on sequence public.landing_events_id_seq to service_role;
grant usage, select on sequence public.referrals_id_seq to service_role;
grant usage, select on sequence public.feedback_id_seq to service_role;

-- ----------------------------------------------------------------------------
-- 6) 기존 auth.users 백필
--    스키마를 나중에 실행했거나 SQL Editor 에서 회원을 먼저 만든 경우를 위해
--    프로필이 없는 auth.users 에는 pending 프로필을 만들어 준다(이미 있으면 건드리지 않음).
--    (신규 가입은 위 handle_new_user() 트리거가 active·30일 무료 체험으로 만든다.)
-- ----------------------------------------------------------------------------

insert into public.profiles (id, email, display_name, phone)
select u.id,
       coalesce(u.email, ''),
       coalesce(left(btrim(coalesce(u.raw_user_meta_data ->> 'display_name', '')), 60), ''),
       coalesce(left(btrim(coalesce(u.raw_user_meta_data ->> 'phone', '')), 30), '')
  from auth.users u
on conflict (id) do nothing;

-- 6-1) 기존 회원 1회 접속 기록 백필
--      · auth.users.last_sign_in_at 이 있는 회원만, 이미 기록(row)이 있으면 건드리지 않는다.
--      · 기존 profiles·user_app_state 데이터는 바꾸지 않는다.
insert into public.user_activity (user_id, last_seen_at, visit_count, updated_at)
select u.id, u.last_sign_in_at, 1, now()
  from auth.users u
 where u.last_sign_in_at is not null
on conflict (user_id) do nothing;

-- 6-2) 기존 회원 친구 초대 코드 백필
--      · referral_code 가 비어 있는 기존 회원 전원에게 고유 코드를 1회 발급한다(이미 있으면 건드리지 않음).
--      · 기존 role/status/expires_at 등 다른 값은 바꾸지 않는다.
do $$
declare
  r record;
  v_code text;
begin
  for r in select p.id from public.profiles p where p.referral_code is null loop
    v_code := public.generate_unique_referral_code();
    update public.profiles set referral_code = v_code where id = r.id;
  end loop;
end $$;

-- ============================================================================
-- 초기 관리자 지정 (가입 후 1회, SQL Editor 에서 실행)
--
--  1) 앱에서 관리자로 쓸 이메일로 회원가입한다(이메일 인증이 켜져 있으면 메일 링크까지 확인).
--  2) 아래 주석을 풀고 '관리자이메일' 을 실제 이메일로 바꿔 실행한다.
--     (SQL Editor 는 postgres 로 실행되므로 보호 필드 트리거를 통과한다.)
--
-- UPDATE public.profiles
--    SET role = 'admin', status = 'active', expires_at = null
--  WHERE email = '관리자이메일';
--
-- 관리자 계정은 expires_at = null(평생)로 두는 것을 권장한다.
-- 관리자 화면에서는 role='admin' AND status='active' 인 계정에 [회원 관리] 버튼이 보인다.
-- ============================================================================
