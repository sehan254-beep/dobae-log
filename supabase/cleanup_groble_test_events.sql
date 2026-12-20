-- ============================================================================
-- 그로블 웹훅 테스트 데이터 정리 (테스트 접두사 test-webhook- / TEST-WEBHOOK- · 테스트 이메일 전용)
--   · 실서버 서명 테스트(T1~T16)와 트리거 테스트가 남긴 행만 지운다.
--   · 실제 결제 기록(merchantUid 가 TEST-WEBHOOK- 로 시작하지 않는 행)·실제 회원은 절대 건드리지 않는다.
-- ============================================================================

-- 1) 테스트 이벤트 기록
delete from public.payment_events
 where idempotency_key like 'test-webhook-%'
    or idempotency_key like 'forged-%'
    or merchant_uid like 'TEST-WEBHOOK-%';

-- 2) 테스트 사전 지급 예약
delete from public.pending_license_grants
 where merchant_uid like 'TEST-WEBHOOK-%'
    or email in ('triggertest@example.com', 'normaltest@example.com');

-- 3) 트리거 테스트용 auth.users (profiles 는 on delete cascade 로 함께 삭제)
delete from auth.users
 where email in ('triggertest@example.com', 'normaltest@example.com');

select 'payment_events_remaining' as item, count(*)::text as value from public.payment_events
union all
select 'pending_license_grants_remaining', count(*)::text from public.pending_license_grants
union all
select 'profiles_count_and_rows',
       count(*)::text || ' rows | ' || coalesce(string_agg(coalesce(email, '') || '=' || role || '/' || status || '/' || coalesce(expires_at::text, '평생') || ' | updated_at=' || updated_at::text, ' ;; ' order by created_at), '')
  from public.profiles;
