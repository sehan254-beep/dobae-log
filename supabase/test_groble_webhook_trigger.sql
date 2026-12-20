-- ============================================================================
-- handle_new_user() 트리거 테스트 — 트랜잭션 끝에 ROLLBACK 하므로 실제 데이터는 남지 않는다.
--   1) 그로블 사전 결제(pending_license_grants)가 있는 이메일로 가입 → 30일 체험 대신 365일 + applied_at 설정
--   2) 예약이 없는 일반 이메일로 가입 → 기존대로 자동 30일 무료 체험
-- ============================================================================
begin;

-- 1) 사전 결제 예약(이메일 대소문자 섞어 저장) + 가입
insert into public.pending_license_grants (merchant_uid, email, days, note)
values ('TEST-WEBHOOK-TRIGGER-1', 'TriggerTest@Example.com', 365, '트리거 테스트');

insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values (
  '00000000-0000-4000-8000-000000000001',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'triggertest@example.com', now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{"display_name":"트리거테스트","phone":"010-0000-0000"}'::jsonb,
  now(), now()
);

-- 2) 예약 없는 일반 가입
insert into auth.users (id, instance_id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
values (
  '00000000-0000-4000-8000-000000000002',
  '00000000-0000-0000-0000-000000000000',
  'authenticated', 'authenticated', 'normaltest@example.com', now(),
  '{"provider":"email","providers":["email"]}'::jsonb,
  '{"display_name":"일반테스트"}'::jsonb,
  now(), now()
);

select 'trigger_test_paid_profile' as item,
       coalesce(string_agg(email || ' | role=' || role || ' | status=' || status ||
         ' | expires_in_days=' || round(extract(epoch from (expires_at - now())) / 86400)::text ||
         ' | admin_note=' || admin_note, ' ;; '), '(없음)') as value
  from public.profiles where email = 'triggertest@example.com'
union all
select 'trigger_test_paid_grant',
       coalesce(string_agg(email || ' | days=' || days || ' | applied_at=' || coalesce(applied_at::text, 'NULL'), ' ;; '), '(없음)')
  from public.pending_license_grants where merchant_uid = 'TEST-WEBHOOK-TRIGGER-1'
union all
select 'trigger_test_normal_profile',
       coalesce(string_agg(email || ' | role=' || role || ' | status=' || status ||
         ' | expires_in_days=' || round(extract(epoch from (expires_at - now())) / 86400)::text ||
         ' | admin_note=' || admin_note, ' ;; '), '(없음)')
  from public.profiles where email = 'normaltest@example.com';

rollback;

-- 롤백 확인: 테스트 행이 남아 있지 않아야 한다 (각각 0)
select 'after_rollback_profiles' as item, count(*)::text as value from public.profiles where email in ('triggertest@example.com', 'normaltest@example.com')
union all
select 'after_rollback_pending', count(*)::text from public.pending_license_grants where merchant_uid = 'TEST-WEBHOOK-TRIGGER-1';
