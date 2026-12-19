-- ============================================================================
-- 도배 현장 정산장 — 2단계(로그인·클라우드·승인제 이용권·관리자) Supabase 스키마
--
-- 사용 방법
--   1) Supabase 프로젝트 → SQL Editor → New query
--   2) 이 파일 전체를 붙여넣고 Run
--   3) 여러 번 실행해도 안전하도록 만들었습니다(idempotent).
--
-- 구성
--   - public.profiles         : 회원 정보·역할·승인 상태·이용 만료일·관리자 메모
--   - public.user_app_state   : 회원 1인당 앱 데이터(현장·직원·정산) JSON 한 덩어리
--   - 헬퍼 함수               : is_admin(), is_active_user()  (SECURITY DEFINER)
--   - 트리거                  : 가입 시 프로필 자동 생성, 보호 필드 변경 차단, updated_at 갱신
--   - RLS 정책                : 본인/관리자 접근 제어
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 1) 테이블
-- ----------------------------------------------------------------------------

create table if not exists public.profiles (
  id            uuid primary key references auth.users(id) on delete cascade,
  email         text not null default '',
  display_name  text not null default '',
  phone         text not null default '',
  role          text not null default 'user'    check (role in ('user', 'admin')),
  status        text not null default 'pending' check (status in ('pending', 'active', 'suspended')),
  expires_at    timestamptz,                    -- null 이면 무기한(평생)
  admin_note    text not null default '',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now()
);

comment on table  public.profiles is '도배 현장 정산장 회원 프로필. 가입 시 status=pending, 관리자가 승인(active)해야 사용 가능.';
comment on column public.profiles.expires_at is '이용권 만료 시각. null 이면 평생 이용. status=active 여도 이 시각이 지나면 만료로 취급한다.';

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

-- ----------------------------------------------------------------------------
-- 3) 트리거 함수
-- ----------------------------------------------------------------------------

-- 3-1) auth.users 에 새 행이 생기면 profiles 행을 자동 생성한다.
--      - 표시 이름·휴대폰은 회원가입 시 넘긴 raw_user_meta_data 에서 가져온다.
--      - 권한은 항상 role='user', status='pending' 으로 시작한다(자가 승인 불가).
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, display_name, phone, role, status)
  values (
    new.id,
    coalesce(new.email, ''),
    coalesce(left(btrim(coalesce(new.raw_user_meta_data ->> 'display_name', '')), 60), ''),
    coalesce(left(btrim(coalesce(new.raw_user_meta_data ->> 'phone', '')), 30), ''),
    'user',
    'pending'
  )
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();

-- 3-2) 관리자가 아닌 사용자가 보호된 프로필 항목(role, status, expires_at, admin_note, email)을
--      바꾸지 못하게 막는다. 본인이 바꿀 수 있는 것은 display_name, phone 뿐이다.
--      - 관리자(is_admin())는 허용.
--      - 로그인 세션이 없는 관리 작업(service_role 키, SQL Editor 의 postgres)도 허용.
--        (anon 요청은 auth.uid() 가 null 이지만 current_user 가 anon 이라 허용되지 않는다.)
create or replace function public.protect_profile_fields()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if public.is_admin() then
    return new;
  end if;

  if auth.uid() is null and current_user in ('postgres', 'service_role', 'supabase_admin') then
    return new;
  end if;

  if new.role       is distinct from old.role
     or new.status     is distinct from old.status
     or new.expires_at is distinct from old.expires_at
     or new.admin_note is distinct from old.admin_note
     or new.email      is distinct from old.email
     or new.id         is distinct from old.id
     or new.created_at is distinct from old.created_at then
    raise exception '보호된 프로필 항목(role, status, expires_at, admin_note, email)은 관리자만 변경할 수 있습니다.'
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

-- ----------------------------------------------------------------------------
-- 4) RLS (Row Level Security)
-- ----------------------------------------------------------------------------

alter table public.profiles       enable row level security;
alter table public.user_app_state enable row level security;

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
--  · 승인 대기(pending)·중지(suspended)·만료(expired) 계정은 데이터를 읽지도 쓰지도 못한다.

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

-- ----------------------------------------------------------------------------
-- 5) 권한 정리 (anon 은 아무것도 못 하게, authenticated 는 RLS 범위 안에서만)
-- ----------------------------------------------------------------------------

revoke all on public.profiles       from anon;
revoke all on public.user_app_state from anon;

grant select, update                 on public.profiles       to authenticated;
grant select, insert, update         on public.user_app_state to authenticated;
grant all on public.profiles, public.user_app_state to service_role;

-- ----------------------------------------------------------------------------
-- 6) 기존 auth.users 백필
--    스키마를 나중에 실행했거나 SQL Editor 에서 회원을 먼저 만든 경우를 위해
--    프로필이 없는 auth.users 에는 pending 프로필을 만들어 준다(이미 있으면 건드리지 않음).
-- ----------------------------------------------------------------------------

insert into public.profiles (id, email, display_name, phone)
select u.id,
       coalesce(u.email, ''),
       coalesce(left(btrim(coalesce(u.raw_user_meta_data ->> 'display_name', '')), 60), ''),
       coalesce(left(btrim(coalesce(u.raw_user_meta_data ->> 'phone', '')), 30), '')
  from auth.users u
on conflict (id) do nothing;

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
