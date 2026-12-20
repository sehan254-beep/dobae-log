-- ============================================================================
-- 그로블 웹훅(서버) 구축 검증 — 읽기 전용 쿼리 (Supabase SQL Editor 에서 실행)
-- ============================================================================
with checks as (
  -- 1) public 테이블 목록
  select '1_tables' as item,
         string_agg(table_name, ', ' order by table_name) as value
    from information_schema.tables
   where table_schema = 'public'

  union all

  -- 2) RLS 활성화 여부
  select '2_rls_enabled',
         string_agg(c.relname || '=' || c.relrowsecurity::text, ', ' order by c.relname)
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
   where n.nspname = 'public'
     and c.relname in ('profiles', 'user_app_state', 'payment_events', 'pending_license_grants')

  union all

  -- 3) RLS 정책 목록
  select '3_policies',
         string_agg(tablename || ':' || policyname || '(' || cmd || ',' || array_to_string(roles, '/') || ')', ', ' order by tablename, policyname)
    from pg_policies
   where schemaname = 'public'

  union all

  -- 4) payment_events · pending_license_grants 권한 (anon/authenticated/service_role)
  select '4_grants_new_tables',
         string_agg(table_name || ':' || grantee || ':' || privilege_type, ', ' order by table_name, grantee, privilege_type)
    from information_schema.role_table_grants
   where table_schema = 'public'
     and table_name in ('payment_events', 'pending_license_grants')
     and grantee in ('anon', 'authenticated', 'service_role')

  union all

  -- 5) 트리거 목록 (public 테이블 + auth.users)
  select '5_triggers',
         string_agg(t.tgname || '→' || p.proname, ', ' order by t.tgname)
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid
   where not t.tgisinternal
     and ((n.nspname = 'public' and c.relname in ('profiles', 'user_app_state'))
          or (n.nspname = 'auth' and c.relname = 'users'))

  union all

  -- 6) payment_events 컬럼
  select '6_payment_events_columns',
         string_agg(column_name || ' ' || data_type, ', ' order by ordinal_position)
    from information_schema.columns
   where table_schema = 'public' and table_name = 'payment_events'

  union all

  -- 7) pending_license_grants 컬럼
  select '7_pending_license_grants_columns',
         string_agg(column_name || ' ' || data_type, ', ' order by ordinal_position)
    from information_schema.columns
   where table_schema = 'public' and table_name = 'pending_license_grants'

  union all

  -- 8) handle_new_user() 본문에 pending_license_grants 처리 포함 여부
  select '8_handle_new_user_has_pending_logic',
         (position('pending_license_grants' in p.prosrc) > 0)::text
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
   where n.nspname = 'public' and p.proname = 'handle_new_user'

  union all

  -- 9) 기존 profiles 스냅샷 (이메일·역할·상태·만료일·메모)
  select '9_profiles',
         coalesce(string_agg(
           coalesce(email, '') || ' | role=' || role || ' | status=' || status ||
           ' | expires_at=' || coalesce(expires_at::text, 'NULL(평생)') ||
           ' | admin_note=' || coalesce(admin_note, '') ||
           ' | updated_at=' || updated_at::text,
           ' ;; ' order by created_at), '(없음)')
    from public.profiles

  union all

  -- 10) payment_events 행 수 / 최근 5건 상태
  select '10_payment_events',
         (select count(*)::text from public.payment_events) || ' rows | ' ||
         coalesce((select string_agg(status || ':' || event_type || ':' || coalesce(merchant_uid, '-'), ', ' order by created_at desc)
                     from (select * from public.payment_events order by created_at desc limit 5) x), '(없음)')

  union all

  -- 11) pending_license_grants 행 수 / 목록
  select '11_pending_license_grants',
         (select count(*)::text from public.pending_license_grants) || ' rows | ' ||
         coalesce((select string_agg(email || ':' || merchant_uid || ':applied=' || coalesce(applied_at::text, '-') || ':revoked=' || coalesce(revoked_at::text, '-'), ', ' order by created_at desc)
                     from public.pending_license_grants), '(없음)')
)
select item, value from checks order by item;
