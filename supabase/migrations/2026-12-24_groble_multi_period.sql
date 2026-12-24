-- ============================================================================
-- 2026-12-24: 그로블 웹훅 다중 기간(3개월/6개월/1년) 자동 연장·환불 지원
--   · payment_events.granted_days: 그 이벤트가 실제로 지급(payment.completed) 하거나
--     차감(payment.refunded) 한 일수. 환불은 원 결제의 granted_days 만큼 정확히 차감한다.
--   · pending_license_grants.days(기본 365)는 이미 존재하며, handle_new_user() 가
--     sum(days) 를 읽어 가입 시 지급한다(변경 없음).
--   · 여러 번 실행해도 안전(idempotent).
-- ============================================================================

alter table public.payment_events add column if not exists granted_days integer;

comment on column public.payment_events.granted_days is '그 이벤트가 실제로 지급(payment.completed: 90/180/365) 하거나 차감(payment.refunded: 같은 일수) 한 일수. 과거 기록은 null 이며 환불 시 365일 폴백.';
comment on table  public.pending_license_grants is '그로블 사전 결제 예약. 결제 후 아직 가입하지 않은 이메일도 가입 시 예약 일수(days: 90/180/365) 이용권을 자동 지급받는다(service_role 전용).';

-- 확인(읽기 전용)
select 'payment_events_has_granted_days' as item,
       (select count(*) from information_schema.columns
         where table_schema = 'public' and table_name = 'payment_events' and column_name = 'granted_days')::text as value
union all
select 'handle_new_user_uses_days',
       (select (position('sum(g.days)' in prosrc) > 0)::text from pg_proc where proname = 'handle_new_user')
union all
select 'pending_license_grants_days_default',
       (select coalesce(column_default, '(none)') from information_schema.columns
         where table_schema = 'public' and table_name = 'pending_license_grants' and column_name = 'days');
