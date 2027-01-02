-- ============================================================================
-- 2027-01-02: 이메일 없는 카카오 가입자 결제 → 완전 자동 연장
--   · profiles.payment_email : 카카오 가입자(이메일 미제공)가 결제 모달에서 연결한
--     '결제 이메일'(소문자·trim 정규화, 다른 회원의 email·payment_email 과 겹칠 수 없음)
--   · RPC public.set_my_payment_email(p_email text) : 로그인 본인이 결제 이메일을 저장하고,
--     같은 이메일로 대기 중인 미적용 결제(pending_license_grants)가 있으면 즉시 원자적으로 연장한다.
--   · Edge Function groble-webhook 은 profiles.email → 없으면 profiles.payment_email 순으로 찾아
--     자동 연장하고 payment_events.note 에 matched_by_payment_email 를 남긴다.
--   · 여러 번 실행해도 안전(idempotent). 기존 회원 데이터는 변경하지 않는다.
-- ============================================================================

-- 1) profiles.payment_email 컬럼 -------------------------------------------------
alter table public.profiles add column if not exists payment_email text;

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

-- 2) pending_license_grants.applied_user_id --------------------------------------
--    어떤 회원이 결제 이메일을 연결해 이 예약을 지급했는지 기록한다(감사·중복 방지).
alter table public.pending_license_grants
  add column if not exists applied_user_id uuid references auth.users(id) on delete set null;

comment on column public.pending_license_grants.applied_user_id is '이 예약을 지급받은 회원(auth.users.id). 가입 트리거 지급은 null, set_my_payment_email() 자동 지급은 해당 회원 id.';

-- 3) 보호 필드 트리거에 payment_email 추가 ---------------------------------------
--    일반 회원은 REST 로 payment_email 을 직접 바꿀 수 없고, RPC set_my_payment_email() 로만 바꾼다.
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

-- 4) RPC public.set_my_payment_email(p_email text) --------------------------------
--    · 로그인 본인(auth.uid())만. anon/public EXECUTE 없음.
--    · profiles.email 이 이미 있는 가입자(이메일 가입·구글 등)는 변경 불허(already_has_email)
--      — 이메일이 없는 카카오 가입자 전용.
--    · 형식 검증(^[^@\\s]+@[^@\\s]+\\.[^@\\s]+$), lower(trim) 정규화.
--    · 다른 회원의 profiles.email 또는 profiles.payment_email 과 겹치면 거부(already_taken).
--    · 저장 후 같은 lower(email) 로 대기 중인 미적용 결제(pending_license_grants)가 있으면
--      즉시 원자적으로 본인 계정에 가산(90/180/365일)하고 applied_at = now(), applied_user_id = auth.uid().
--    · 반환: { ok:true, payment_email, applied_count, expires_at } 또는 { ok:false, reason }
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

  -- 이메일이 이미 있는 가입자(카카오 외)는 결제 이메일을 새로 연결할 수 없다.
  if btrim(coalesce(v_me.email, '')) <> '' then
    return jsonb_build_object('ok', false, 'reason', 'already_has_email');
  end if;

  -- 충돌 방지: 다른 회원의 가입 이메일 또는 결제 이메일과 겹치면 거부 → 남의 결제 이메일 가로채기 차단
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

  -- 관리자·평생 무료(expires_at null) 계정은 이용기간을 바꾸지 않는다.
  if v_me.role = 'admin' or v_me.expires_at is null then
    return jsonb_build_object(
      'ok', true,
      'payment_email', v_email,
      'applied_count', 0,
      'expires_at', v_me.expires_at
    );
  end if;

  -- 같은 이메일로 대기 중인 미적용 결제 예약을 잠그고 합산한다.
  perform pg_advisory_xact_lock(hashtext('set_payment_email:' || v_uid::text));

  -- 집계 전에 대상 행을 잠근다(FOR UPDATE 는 집계 함수와 함께 쓸 수 없어 먼저 잠근다).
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

    -- 감사 기록(payment_events)도 대기(queued_signup) → 적용(applied)으로 맞춰 준다.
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

-- 5) 확인(읽기 전용) -------------------------------------------------------------
select 'profiles_has_payment_email' as item,
       (select count(*) from information_schema.columns
         where table_schema = 'public' and table_name = 'profiles' and column_name = 'payment_email')::text as value
union all
select 'payment_email_unique_index',
       (select count(*) from pg_indexes
         where schemaname = 'public' and tablename = 'profiles' and indexname = 'profiles_payment_email_uidx')::text
union all
select 'pending_grants_has_applied_user_id',
       (select count(*) from information_schema.columns
         where table_schema = 'public' and table_name = 'pending_license_grants' and column_name = 'applied_user_id')::text
union all
select 'rpc_set_my_payment_email_exec_authenticated',
       (select has_function_privilege('authenticated', 'public.set_my_payment_email(text)', 'execute'))::text
union all
select 'rpc_set_my_payment_email_exec_anon',
       (select has_function_privilege('anon', 'public.set_my_payment_email(text)', 'execute'))::text
union all
select 'profiles_total_rows',
       (select count(*) from public.profiles)::text;
