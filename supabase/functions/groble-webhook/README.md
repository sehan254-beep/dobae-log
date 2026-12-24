# groble-webhook — 그로블 결제 → 도배통(도배 현장 정산장) 자동 이용권 연장

- **Edge Function URL**: `https://nvuebnabckukxrjgkyrl.supabase.co/functions/v1/groble-webhook`
- **배포 설정**: 코드 `index.ts` (Supabase 대시보드 Edge Functions 웹 에디터로 배포), **`Verify JWT with legacy secret` = OFF**
  - 외부(그로블)가 Authorization 헤더 없이 POST 해도 되지만, `X-Groble-Signature` HMAC-SHA256 서명 검증을 반드시 통과해야 한다.
- **필요 Secrets** (Edge Functions → Secrets, 프로젝트 공통):
  - `GROBLE_WEBHOOK_SECRET` (필수) — 그로블 웹훅 연동 설정을 저장할 때 한 번 표시되는 시크릿 키
  - `GROBLE_WEBHOOK_SECRET_PREVIOUS` (선택) — 키 재발급 후 24시간 동안 이전 시크릿 서명도 허용
  - `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`(또는 새 `SUPABASE_SECRET_KEYS`)는 Supabase가 자동 제공
- **미설정 시 동작**: `GROBLE_WEBHOOK_SECRET` 이 비어 있으면 모든 POST 에 `503 {"ok":false,"error":"webhook_secret_not_configured"}` (검증 우회 없음)
- **서명 실패**: `401 {"ok":false,"error":"invalid_signature", ...}` (누락·timestamp ±300초 밖·서명 불일치)

## 확정 가격표 (2026-12-24)
| 기간 | 일수 | 가격 | 월 환산 |
|---|---|---|---|
| 3개월 | 90일 | 9,900원 | 3,300원 |
| 6개월 | 180일 | 18,000원 | 3,000원 (약 9% 할인) |
| 1년 | 365일 | 30,000원 | 2,500원 (약 24% 할인) |

- 최소 결제 금액 `MIN_AMOUNT = 9,900`원. 그 미만·금액 확인 불가는 `ignored` (`amount_below_minimum`)로 기록하고 이용권을 바꾸지 않는다.

## 기간(`days`) 자동 판별 (`payment.completed`)
1. `pricing.finalAmount`(없으면 `amount`)로 금액 구간을 정한다 — `>= 30,000` → **365일**, `>= 18,000` → **180일**, `>= 9,900` → **90일**, 그 미만 → `ignored`.
2. 옵션명(`object.options[].name`·`optionName`·`title`) → 상품명/제목(`content.title`·`content.name`·`content.productName`·`object.productName`·`object.title`·`object.name`) 순으로 기간 표기(`1년`·`12개월`·`365일` / `6개월`·`180일` / `3개월`·`90일`)를 참고한다.
   - 금액 구간과 옵션명 기간이 같으면 그 기간.
   - 옵션명 기간이 금액 구간보다 **짧으면** 오지급하지 않도록 옵션명 기간을 쓴다 (예: 18,000원인데 옵션명이 `3개월` → 90일).
   - 옵션명 기간이 금액 구간보다 **길면**(쿠폰·할인으로 금액만 낮아진 경우) 그 기간 정가의 **70% 이상** 결제했을 때만 옵션명 기간을 인정한다. (예: `1년` 옵션을 쿠폰가 27,000원 결제 → 365일 / 9,900원 결제에 `1년` 표기 → 금액 구간대로 90일)

## 동작
| 이벤트 | 처리 |
|---|---|
| `payment.completed` (`finalAmount >= 9900` && `paymentType === 'ONE_TIME'`) | 대상 이메일(질문에 "이메일"이 포함된 `questionAnswers` 답 → `buyer.email`, 소문자·trim)로 `public.profiles` 조회 → 기존 회원 `expires_at = max(now, expires_at) + N일`, `status='active'`, `admin_note='그로블 자동 연장 (merchantUid, N일)'`, `payment_events.granted_days = N`. 미가입 이메일이면 `public.pending_license_grants` 에 `days = N` 으로 예약(가입 시 `handle_new_user()` 가 30일 체험 대신 예약 일수 즉시 지급). **`role='admin'` 또는 `expires_at IS NULL`(평생 무료) 계정은 건드리지 않고 `ignored` 로 기록** |
| 금액 미달·`ONE_TIME` 아님 | `ignored` 기록 후 200 (`amount_below_minimum` / `not_one_time_payment`) |
| `payment.refunded` | `merchant_uid` 로 이전 `payment.completed` 매칭 → 그 이벤트의 **`granted_days`(실제 지급 일수)만큼 정확히 차감**(없는 과거 기록은 `pending_license_grants.days` → 그래도 없으면 365일 폴백). 가입 전 예약이면 `pending_license_grants.revoked_at = now()`(예약 취소), 이미 지급됐으면 `expires_at` 에서 차감(`suspended` 로 바꾸지 않음, 과거가 되면 `is_active_user()` 가 false → 자동 잠금). 관리자/평생 무료는 건너뜀. 중복 환불은 `already_refunded` 로 무시 |
| 테스트 이벤트 (`type` 에 test 포함) | `payment_events` 에 `status='test'` 기록 후 `200 { ok:true, test:true }` |
| 그 밖의 타입 (`payment.cancel_requested` 등) | `ignored` 기록 후 200 |

- `X-Groble-Idempotency-Key` → `public.payment_events.idempotency_key UNIQUE`. 중복 배달은 `200 {"ok":true,"duplicate":true}`.
- `payment_events.payload` 는 전화번호·카드번호 등 민감 필드를 `***` 로 마스킹해 저장한다.
- 상태값: `processing | applied | queued_signup | refunded | ignored | error | test`
- `payment_events.granted_days` — 그 이벤트가 실제로 지급(`payment.completed`: 90/180/365) 하거나 차감(`payment.refunded`) 한 일수. 과거 행은 `null`.

## DB (supabase_schema.sql 에 포함)
- `public.payment_events` — RLS 활성, `anon`·`authenticated` 쓰기 불가, 관리자(`is_admin()`)만 SELECT, `service_role` 전체. `granted_days integer` 컬럼(`add column if not exists`).
- `public.pending_license_grants` — RLS 활성, `service_role` 전용 (정책 없음). `days integer not null default 365`.
- `handle_new_user()` — 가입 이메일과 일치하는 미적용(`applied_at IS NULL AND revoked_at IS NULL`) 예약이 있으면 합산 일수(`sum(days)`)를 즉시 부여하고 `applied_at = now()`; 없으면 기존대로 30일 무료 체험. 표시 이름은 `display_name → full_name → name → nickname → ''` 순서 유지.

## 검증 도구
- `../verify_groble_webhook.sql` — 테이블·RLS·정책·권한·트리거·profiles 스냅샷 (읽기 전용)
- `../test_groble_webhook_trigger.sql` + `../cleanup_groble_test_events.sql` — `handle_new_user` 지급 테스트(실행 후 정리)
- 로컬 테스트: Deno + 가짜 PostgREST 로 3·6·12개월 연장, 할인 옵션명 보정, 정확한 환불 차감(90/180/365·폴백 365), 이전 시크릿 등 검증 (`/workspace/work/groble-webhook-v2/`)
