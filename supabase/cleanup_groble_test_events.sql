-- ============================================================================
-- 그로블 웹훅 테스트 데이터 정리 (테스트 접두사 test-webhook- / TEST-WEBHOOK- 전용)
--   · 실서버 서명 테스트(T1~T16)가 남긴 payment_events · pending_license_grants 행만 지운다.
--   · 실제 결제 기록(merchantUid 가 TEST-WEBHOOK- 로 시작하지 않는 행)은 절대 건드리지 않는다.
-- ============================================================================
delete from public.payment_events
 where idempotency_key like 'test-webhook-%'
    or merchant_uid like 'TEST-WEBHOOK-%'
    or idempotency_key like 'forged-%';

delete from public.pending_license_grants
 where merchant_uid like 'TEST-WEBHOOK-%';

select 'payment_events_remaining' as item, count(*)::text as value from public.payment_events
union all
select 'pending_license_grants_remaining', count(*)::text from public.pending_license_grants
union all
select 'profiles_unchanged_rows', count(*)::text from public.profiles
union all
select 'profiles_emails', string_agg(coalesce(email, '') || '=' || role || '/' || status || '/' || coalesce(expires_at::text, '평생'), ', ' order by created_at) from public.profiles;
