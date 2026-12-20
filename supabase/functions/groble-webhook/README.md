# groble-webhook — 그로블 결제 → 도배 현장 정산장 자동 +365일 연장

- **Edge Function URL**: `https://nvuebnabckukxrjgkyrl.supabase.co/functions/v1/groble-webhook`
- **배포 설정**: 코드 `index.ts` (Supabase 대시보드 Edge Functions 웹 에디터로 배포), **`Verify JWT with legacy secret` = OFF**
  - 외부(그로블)가 Authorization 헤더 없이 POST 해도 되지만, `X-Groble-Signature` HMAC-SHA256 서명 검증을 반드시 통과해야 한다.
- **필요 Secrets** (Edge Functions → Secrets, 프로젝트 공통):
  - `GROBLE_WEBHOOK_SECRET` (필수) — 그로블 웹훅 연동 설정을 저장할 때 한 번 표시되는 시크릿 키
  - `GROBLE_WEBHOOK_SECRET_PREVIOUS` (선택) — 키 재발급 후 24시간 동안 이전 시크릿 서명도 허용
  - `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`(또는 새 `SUPABASE_SECRET_KEYS`)는 Supabase가 자동 제공
- **미설정 시 동작**: `GROBLE_WEBHOOK_SECRET` 이 비어 있으면 모든 POST 에 `503 {"ok":false,"error":"webhook_secret_not_configured"}` (검증 우회 없음)
- **서명 실패**: `401 {"ok":false,"error":"invalid_signature", ...}` (누락·timestamp ±300초 밖·서명 불일치)

## 그로블 연동 설정 (`https://www.groble.im/manage/store/settings`)
1. 웹훅 URL 에 위 Edge Function URL 을 넣고 저장
2. 수신 이벤트: **일반결제 — 결제 완료 (`payment.completed`)**, **일반결제 — 취소 완료 (`payment.refunded`)** 체크
3. 저장 시 표시되는 시크릿 키를 Supabase `GROBLE_WEBHOOK_SECRET` 에 저장 → 몇 초 뒤 호출부터 적용(재배포 불필요, 실서버에서 확인함)
   - 참고: Supabase 대시보드의 Secret **Value 칸은 `<textarea>`** 라서 `browser_fill_secret` 이 직접 채우지 못한다.
     페이지의 일반 `<input>`(예: `Search for a secret` 칸)에 `browser_fill_secret` 으로 채운 뒤 → Ctrl+A → Ctrl+C →
     Value 칸 클릭 → Ctrl+V → 검색 칸을 비우고 Save 하면 값이 화면/기록을 거치지 않는다.

## 동작
| 이벤트 | 처리 |
|---|---|
| `payment.completed` (`finalAmount >= 20000` && `paymentType === 'ONE_TIME'`) | 대상 이메일(질문에 "이메일"이 포함된 `questionAnswers` 답 → `buyer.email`, 소문자·trim)로 `public.profiles` 조회 → 기존 회원 `expires_at = max(now, expires_at) + 365일`, `status='active'`, `admin_note='그로블 자동 연장 (merchantUid)'`. 미가입 이메일이면 `public.pending_license_grants` 예약(가입 시 `handle_new_user()` 가 30일 체험 대신 365일 즉시 지급). **`role='admin'` 또는 `expires_at IS NULL`(평생 무료) 계정은 건드리지 않고 `ignored` 로 기록** |
| 금액 미달·`ONE_TIME` 아님 | `ignored` 기록 후 200 |
| `payment.refunded` | `merchant_uid` 로 이전 `payment.completed` 매칭 → 가입 전 예약이면 `pending_license_grants.revoked_at = now()`(예약 취소), 이미 지급됐으면 `expires_at` 에서 365일 차감(`suspended` 로 바꾸지 않음, 과거가 되면 `is_active_user()` 가 false → 자동 잠금). 관리자/평생 무료는 건너뜀. 중복 환불은 `already_refunded` 로 무시 |
| 테스트 이벤트 (`type` 에 test 포함) | `payment_events` 에 `status='test'` 기록 후 `200 { ok:true, test:true }` |
| 그 밖의 타입 (`payment.cancel_requested` 등) | `ignored` 기록 후 200 |

- `X-Groble-Idempotency-Key` → `public.payment_events.idempotency_key UNIQUE`. 중복 배달은 `200 {"ok":true,"duplicate":true}`.
- `payment_events.payload` 는 전화번호·카드번호 등 민감 필드를 `***` 로 마스킹해 저장한다.
- 상태값: `processing | applied | queued_signup | refunded | ignored | error | test`

## DB (supabase_schema.sql 에 포함)
- `public.payment_events` — RLS 활성, `anon`·`authenticated` 쓰기 불가, 관리자(`is_admin()`)만 SELECT, `service_role` 전체
- `public.pending_license_grants` — RLS 활성, `service_role` 전용 (정책 없음)
- `handle_new_user()` — 가입 이메일과 일치하는 미적용(`applied_at IS NULL AND revoked_at IS NULL`) 예약이 있으면 합산 일수를 즉시 부여하고 `applied_at = now()`; 없으면 기존대로 30일 무료 체험

## 검증 도구
- `../verify_groble_webhook.sql` — 테이블·RLS·정책·권한·트리거·profiles 스냅샷 (읽기 전용)
- `../test_groble_webhook_trigger.sql` + `../cleanup_groble_test_events.sql` — `handle_new_user` 365일 지급 테스트(실행 후 정리)
- 로컬 테스트: Deno + 가짜 PostgREST 로 `+365일`·환불 차감·이전 시크릿 등 26개 케이스 통과 (`/workspace/work/groble-webhook-test/`)
