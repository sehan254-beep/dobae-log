// ============================================================================
// groble-webhook — 그로블(groble.im) Pro 기본형 결제 웹훅 → 도배통 자동 연장
// ============================================================================
// URL      : https://nvuebnabckukxrjgkyrl.supabase.co/functions/v1/groble-webhook
// 배포     : JWT 검증 OFF (--no-verify-jwt). 외부(그로블) POST 를 받되, 아래 HMAC 서명 검증을 반드시 통과해야 한다.
// Secrets  : GROBLE_WEBHOOK_SECRET (필수), GROBLE_WEBHOOK_SECRET_PREVIOUS (선택 — 키 재발급 후 24시간 병행용)
//            SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY 는 Supabase 가 자동 제공한다.
//
// 동작 요약
//   1) 원문 body 를 JSON 파싱 전에 그대로 읽어 X-Groble-Signature = HEX(HMAC-SHA256(secret, "{timestamp}.{rawBody}")) 검증
//      · timestamp 는 현재 ±300초 이내
//      · constant-time 비교, 현재 시크릿 불일치 시 이전 시크릿(PREVIOUS)도 1회 비교
//      · 시크릿 미설정 → 503 (서명 검증 우회 금지), 서명 불일치 → 401
//   2) X-Groble-Idempotency-Key 를 public.payment_events.idempotency_key (unique) 로 저장해 중복 배달을 200 duplicate 로 종료
//   3) payment.completed — 결제 완료 → 이용권 기간 자동 판별 후 연장
//      · 확정 가격표(2026-12-24): 3개월(90일) 9,900원 · 6개월(180일) 18,000원 · 1년(365일) 30,000원
//      · pricing.finalAmount 로 기간 구간을 정하고(>=30000 → 365일 / >=18000 → 180일 / >=9900 → 90일),
//        옵션명(object.options[].name)·상품명(content.title)의 기간 표기(3개월·90일 / 6개월·180일 / 1년·12개월·365일)를 참고한다.
//        · 옵션명 기간이 금액 구간보다 짧으면 오지급하지 않도록 옵션명 기간을 쓴다.
//        · 옵션명 기간이 금액 구간보다 길면(쿠폰·할인으로 금액이 낮아진 경우) 정가의 70% 이상 결제했을 때만 옵션명 기간을 인정한다.
//          (예: 1년 30,000원 → 쿠폰 27,000원 결제는 365일, 9,900원 결제에 '1년' 표기는 90일로 처리)
//        · 9,900원 미만 또는 금액 확인 불가 → ignored (최소 금액 미만, 오지급 방지)
//      · content.paymentType === 'ONE_TIME' 인 경우에만 처리(아니면 ignored)
//      · 대상 이메일: questionAnswers 중 질문에 "이메일"이 포함된 답 → 형식 검증 → 없으면 buyer.email
//      · 소문자·trim 정규화 후 public.profiles 조회
//          - ① lower(profiles.email) = email → ② 없으면 lower(profiles.payment_email) = email
//            (이메일 없는 카카오 가입자가 결제 모달에서 연결한 결제 이메일 — payment_events.note 에 matched_by_payment_email 기록)
//          - 기존 회원(role='user', expires_at 유한) : expires_at = max(now, expires_at) + N일, status='active', payment_events.granted_days=N
//          - 관리자(role='admin')/평생 무료(expires_at IS NULL) : 절대 건드리지 않고 ignored 로 기록 후 200
//          - 미가입 이메일 : public.pending_license_grants 에 days=N 으로 적재
//            (나중에 사용자가 결제 모달에서 payment_email 을 연결하면 set_my_payment_email() 이 즉시 자동 연장)
//   4) payment.refunded
//      · merchantUid 로 이전 payment.completed 이벤트를 찾아 그 이벤트의 granted_days(실제 지급 일수)를 읽어 정확히 같은 일수만 차감
//        (granted_days 가 없는 과거 기록·예약은 pending_license_grants.days → 그래도 없으면 365일 폴백)
//          - 가입 전 예약(queued_signup) → pending_license_grants.revoked_at = now() (예약 취소)
//          - 이미 지급(applied) → expires_at 에서 N일 차감 (과거가 되면 is_active_user() 가 false → 자동 잠금)
//          - 관리자/평생 무료 → 절대 건드리지 않고 ignored 로 기록
//   5) 테스트 이벤트(type 에 test 포함) → payment_events 에 status='test' 로 기록 후 200 { ok:true, test:true }
//
// 응답 규칙(그로블 문서)
//   · 2xx 를 10초 안에 반환하면 재전송 없음. 408·429·5xx 만 재시도. 400·401·403·404 는 최종 실패.
//   · 도착 순서 보장 없음 → 상태 변경은 모두 "현재 DB 상태" 기준으로 계산한다.
// ============================================================================

// 확정 가격표 (2026-12-24) — 금액 구간은 내림차순이어야 한다.
type LicenseTier = {
  days: number;
  minAmount: number;
  price: number;
  nameRe: RegExp;
};

const LICENSE_TIERS: readonly LicenseTier[] = [
  { days: 365, minAmount: 30000, price: 30000, nameRe: /(?:^|[^0-9])(?:1\s*년|12\s*개월|365\s*일)/ },
  { days: 180, minAmount: 18000, price: 18000, nameRe: /(?:^|[^0-9])(?:6\s*개월|180\s*일)/ },
  { days: 90, minAmount: 9900, price: 9900, nameRe: /(?:^|[^0-9])(?:3\s*개월|90\s*일)/ },
];

const MIN_AMOUNT = 9900; // 최소 결제 금액 = 3개월 9,900원 (원)
const LICENSE_DAYS = 365; // 폴백: 과거 payment.completed 기록에 granted_days 가 없을 때의 환불 차감 일수
const NAME_OVER_AMOUNT_MIN_RATIO = 0.7; // 옵션명 기간이 금액 구간보다 길 때(쿠폰·할인) 인정하는 최소 결제 비율
const TIMESTAMP_TOLERANCE_SECONDS = 300; // ±5분
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PAYLOAD_MAX_CHARS = 20000;

type JsonObject = Record<string, unknown>;

function env(name: string): string {
  return (Deno.env.get(name) ?? "").trim();
}

const SUPABASE_URL = env("SUPABASE_URL").replace(/\/+$/, "");

// Supabase 는 프로젝트당 기본으로 SUPABASE_SERVICE_ROLE_KEY(기존)와 SUPABASE_SECRET_KEYS(새 secret key JSON)를
// 제공한다. 기존 키가 비어 있는 새 프로젝트를 위해 SUPABASE_SECRET_KEYS 에서 첫 키를 꺼내는 폴백을 둔다.
function resolveServiceKey(): string {
  const legacy = env("SUPABASE_SERVICE_ROLE_KEY");
  if (legacy !== "") return legacy;
  const secretKeysJson = env("SUPABASE_SECRET_KEYS");
  if (secretKeysJson !== "") {
    try {
      const parsed = JSON.parse(secretKeysJson);
      if (typeof parsed === "string" && parsed.trim() !== "") return parsed.trim();
      if (parsed && typeof parsed === "object") {
        for (const value of Object.values(parsed as Record<string, unknown>)) {
          if (typeof value === "string" && value.trim() !== "") return value.trim();
        }
      }
    } catch {
      // JSON 이 아니면 무시하고 아래에서 미설정으로 처리한다.
    }
  }
  return "";
}

const SERVICE_ROLE_KEY = resolveServiceKey();

// ---------------------------------------------------------------------------
// 응답·유틸
// ---------------------------------------------------------------------------

function jsonResponse(status: number, body: JsonObject): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

function asObject(value: unknown): JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? (value as JsonObject) : {};
}

function asString(value: unknown): string | null {
  if (typeof value === "string") {
    const s = value.trim();
    return s === "" ? null : s;
  }
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return null;
}

function asNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim() !== "") {
    const n = Number(value.trim());
    if (Number.isFinite(n)) return n;
  }
  return null;
}

function normalizeEmail(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const s = value.trim().toLowerCase();
  if (s.length === 0 || s.length > 254) return null;
  if (!EMAIL_RE.test(s)) return null;
  return s;
}

function toIsoOrNull(value: unknown): string | null {
  if (typeof value !== "string" || value.trim() === "") return null;
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

const DAY_MS = 24 * 60 * 60 * 1000;

function addDays(date: Date, days: number): Date {
  return new Date(date.getTime() + days * DAY_MS);
}

// ---------------------------------------------------------------------------
// 이용권 기간(일수) 자동 판별 — 3개월(90일) / 6개월(180일) / 1년(365일)
// ---------------------------------------------------------------------------

function detectDaysFromName(text: string): number | null {
  if (text.trim() === "") return null;
  for (const tier of LICENSE_TIERS) {
    if (tier.nameRe.test(text)) return tier.days;
  }
  return null;
}

// 옵션명(가장 구체적) → 상품명/제목 순으로 기간 표기를 찾는다.
function pickNameDays(object: JsonObject): number | null {
  const options = Array.isArray(object.options) ? (object.options as unknown[]).map(asObject) : [];
  for (const opt of options) {
    for (const value of [opt.name, opt.optionName, opt.title]) {
      const s = asString(value);
      if (s) {
        const days = detectDaysFromName(s);
        if (days !== null) return days;
      }
    }
  }

  const content = asObject(object.content);
  for (const value of [content.optionName, content.title, content.name, content.productName, object.productName, object.optionName, object.title, object.name]) {
    const s = asString(value);
    if (s) {
      const days = detectDaysFromName(s);
      if (days !== null) return days;
    }
  }
  return null;
}

type ResolvedLicense = { days: number; source: "amount" | "amount+name" | "name" | "name_discount" };

// 금액 우선으로 기간을 정하고, 옵션/상품명은 오지급 방향으로만 보정한다.
function resolveLicenseDays(amount: number | null, nameDays: number | null): ResolvedLicense | null {
  if (amount === null) return null;

  let amountDays: number | null = null;
  for (const tier of LICENSE_TIERS) {
    if (amount >= tier.minAmount) {
      amountDays = tier.days;
      break;
    }
  }
  if (amountDays === null) return null; // 최소 금액(9,900원) 미만 → 오지급 방지

  if (nameDays === null) return { days: amountDays, source: "amount" };
  if (nameDays === amountDays) return { days: amountDays, source: "amount+name" };
  if (nameDays < amountDays) return { days: nameDays, source: "name" };

  // 옵션명 기간이 금액 구간보다 긴 경우: 쿠폰·할인으로 금액만 낮아졌다면 정가의 70% 이상일 때만 옵션명 기간을 인정한다.
  const tier = LICENSE_TIERS.find((t) => t.days === nameDays);
  if (tier && amount >= Math.ceil(tier.price * NAME_OVER_AMOUNT_MIN_RATIO)) {
    return { days: nameDays, source: "name_discount" };
  }
  return { days: amountDays, source: "amount" };
}

// ---------------------------------------------------------------------------
// HMAC-SHA256 서명 검증 (constant-time)
// ---------------------------------------------------------------------------

async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(message));
  return Array.from(new Uint8Array(signature))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function timingSafeEqualHex(a: string, b: string): boolean {
  const x = a.trim().toLowerCase();
  const y = b.trim().toLowerCase();
  if (x.length === 0 || x.length !== y.length) return false;
  if (!/^[0-9a-f]+$/.test(x) || !/^[0-9a-f]+$/.test(y)) return false;
  let diff = 0;
  for (let i = 0; i < x.length; i++) {
    diff |= x.charCodeAt(i) ^ y.charCodeAt(i);
  }
  return diff === 0;
}

type SignatureCheck = { ok: true; matched: "current" | "previous" } | { ok: false; reason: string };

async function verifySignature(
  req: Request,
  rawBody: string,
  currentSecret: string,
  previousSecret: string,
): Promise<SignatureCheck> {
  const signature = req.headers.get("X-Groble-Signature") ?? "";
  const signaturePrevious = req.headers.get("X-Groble-Signature-Previous") ?? "";
  const timestampRaw = (req.headers.get("X-Groble-Timestamp") ?? "").trim();

  if (signature.trim() === "") return { ok: false, reason: "missing_signature" };
  if (!/^\d{1,12}$/.test(timestampRaw)) return { ok: false, reason: "missing_or_invalid_timestamp" };

  const timestamp = Number(timestampRaw);
  const nowSeconds = Math.floor(Date.now() / 1000);
  if (!Number.isFinite(timestamp) || Math.abs(nowSeconds - timestamp) > TIMESTAMP_TOLERANCE_SECONDS) {
    return { ok: false, reason: "timestamp_out_of_range" };
  }

  const message = `${timestampRaw}.${rawBody}`;

  const expectedCurrent = await hmacSha256Hex(currentSecret, message);
  if (timingSafeEqualHex(expectedCurrent, signature)) return { ok: true, matched: "current" };

  if (previousSecret !== "") {
    const expectedPrevious = await hmacSha256Hex(previousSecret, message);
    if (timingSafeEqualHex(expectedPrevious, signature)) return { ok: true, matched: "previous" };
    if (signaturePrevious.trim() !== "" && timingSafeEqualHex(expectedPrevious, signaturePrevious)) {
      return { ok: true, matched: "previous" };
    }
  }

  return { ok: false, reason: "signature_mismatch" };
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

// ---------------------------------------------------------------------------
// PostgREST (service_role) 얇은 클라이언트 — 외부 import 없이 fetch 로만 동작
// ---------------------------------------------------------------------------

function restHeaders(extra: Record<string, string> = {}): Record<string, string> {
  return {
    apikey: SERVICE_ROLE_KEY,
    Authorization: `Bearer ${SERVICE_ROLE_KEY}`,
    "Content-Type": "application/json",
    Accept: "application/json",
    ...extra,
  };
}

function restUrl(table: string, query: string): string {
  return `${SUPABASE_URL}/rest/v1/${table}?${query}`;
}

async function restSelect(table: string, query: string): Promise<JsonObject[]> {
  const res = await fetch(restUrl(table, query), { method: "GET", headers: restHeaders() });
  if (!res.ok) throw new Error(`select ${table} 실패: HTTP ${res.status} ${await res.text()}`);
  const data = await res.json();
  return Array.isArray(data) ? (data as JsonObject[]) : [];
}

async function restInsert(
  table: string,
  row: JsonObject,
  options: { ignoreDuplicates?: boolean; conflictColumn?: string; preferReturn?: boolean } = {},
): Promise<{ inserted: boolean; duplicate: boolean; row: JsonObject | null }> {
  const query = options.conflictColumn ? `on_conflict=${encodeURIComponent(options.conflictColumn)}` : "";
  const prefer = [
    options.preferReturn === false ? "" : "return=representation",
    options.ignoreDuplicates ? "resolution=ignore-duplicates" : "",
  ].filter(Boolean).join(",");

  const res = await fetch(restUrl(table, query), {
    method: "POST",
    headers: restHeaders(prefer ? { Prefer: prefer } : {}),
    body: JSON.stringify(row),
  });

  // unique 제약 위반(23505) → 중복
  if (res.status === 409) return { inserted: false, duplicate: true, row: null };
  if (!res.ok) throw new Error(`insert ${table} 실패: HTTP ${res.status} ${await res.text()}`);

  const rows = res.status === 204 ? [] : await res.json().catch(() => []);
  const first = Array.isArray(rows) && rows.length > 0 ? (rows[0] as JsonObject) : null;
  // ignore-duplicates + return=representation 에서 무시된 경우 PostgREST 는 빈 배열을 돌려준다.
  if (options.ignoreDuplicates && options.preferReturn !== false && !first) {
    return { inserted: false, duplicate: true, row: null };
  }
  return { inserted: true, duplicate: false, row: first };
}

async function restUpdate(table: string, query: string, patch: JsonObject): Promise<JsonObject[]> {
  const res = await fetch(restUrl(table, query), {
    method: "PATCH",
    headers: restHeaders({ Prefer: "return=representation" }),
    body: JSON.stringify(patch),
  });
  if (!res.ok) throw new Error(`update ${table} 실패: HTTP ${res.status} ${await res.text()}`);
  const rows = await res.json().catch(() => []);
  return Array.isArray(rows) ? (rows as JsonObject[]) : [];
}

async function restDelete(table: string, query: string): Promise<void> {
  const res = await fetch(restUrl(table, query), {
    method: "DELETE",
    headers: restHeaders({ Prefer: "return=minimal" }),
  });
  if (!res.ok && res.status !== 404) throw new Error(`delete ${table} 실패: HTTP ${res.status} ${await res.text()}`);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// ---------------------------------------------------------------------------
// 민감정보 최소화 payload
// ---------------------------------------------------------------------------

const SENSITIVE_KEY_RE = /(phone|card.?number|account.?number|resident|rrn|virtual.?account)/i;

function sanitizeValue(value: unknown, depth = 0): unknown {
  if (depth > 8) return "[depth-limit]";
  if (Array.isArray(value)) return value.map((v) => sanitizeValue(v, depth + 1));
  if (value !== null && typeof value === "object") {
    const out: JsonObject = {};
    for (const [key, val] of Object.entries(value as JsonObject)) {
      if (key === "maskedCardNumber") {
        out[key] = val; // 이미 마스킹된 값
      } else if (SENSITIVE_KEY_RE.test(key)) {
        out[key] = "***";
      } else {
        out[key] = sanitizeValue(val, depth + 1);
      }
    }
    return out;
  }
  return value;
}

function buildAuditPayload(envelope: JsonObject, object: JsonObject): JsonObject {
  const sanitized = sanitizeValue({
    id: envelope.id ?? null,
    type: envelope.type ?? null,
    version: envelope.version ?? null,
    occurredAt: envelope.occurredAt ?? null,
    object,
  }) as JsonObject;

  const text = JSON.stringify(sanitized);
  if (text.length <= PAYLOAD_MAX_CHARS) return sanitized;

  // 너무 크면 핵심 필드만 남긴다.
  return {
    id: envelope.id ?? null,
    type: envelope.type ?? null,
    occurredAt: envelope.occurredAt ?? null,
    merchantUid: object?.merchantUid ?? null,
    truncated: true,
    originalLength: text.length,
  };
}

// ---------------------------------------------------------------------------
// 이벤트 처리
// ---------------------------------------------------------------------------

function pickTargetEmail(object: JsonObject): string | null {
  const answers = Array.isArray(object.questionAnswers)
    ? (object.questionAnswers as unknown[]).map(asObject)
    : [];

  // 질문에 "이메일"이 포함된 주관식 답을 우선 사용한다(displayOrder 순).
  const emailAnswers = answers
    .filter((item) => typeof item.question === "string" && item.question.includes("이메일"))
    .sort((a, b) => (asNumber(a.displayOrder) ?? 0) - (asNumber(b.displayOrder) ?? 0));

  for (const item of emailAnswers) {
    const ans = item.answer;
    const candidate = normalizeEmail(
      typeof ans === "string" ? ans : asString(asObject(ans).email) ?? asString(asObject(ans).value),
    );
    if (candidate) return candidate;
  }

  // 폴백: buyer.email
  const buyer = asObject(object.buyer);
  return normalizeEmail(buyer.email);
}

type ProfileMatch = { profile: JsonObject; matchedBy: "email" | "payment_email" };

async function findProfileByEmail(email: string): Promise<ProfileMatch | null> {
  // 대소문자 차이를 흡수하기 위해 ilike 로 넓게 조회한 뒤 JS 에서 정확히 비교한다.
  // (이메일의 '_' 가 ilike 와일드카드로 동작할 수 있어 정확 일치 행을 우선 선택)
  const rows = await restSelect(
    "profiles",
    `select=id,email,payment_email,role,status,expires_at,admin_note&email=ilike.${encodeURIComponent(email)}&limit=20`,
  );
  const exact = rows.filter((r) => normalizeEmail(r.email) === email);
  const pool = exact.length > 0 ? exact : rows;
  if (pool.length > 0) return { profile: pool[0], matchedBy: "email" };

  // ② 이메일이 없는 카카오 가입자가 결제 모달에서 연결한 결제 이메일(payment_email)로 찾는다.
  const payRows = await restSelect(
    "profiles",
    `select=id,email,payment_email,role,status,expires_at,admin_note&payment_email=eq.${encodeURIComponent(email)}&limit=20`,
  );
  const payExact = payRows.filter((r) => normalizeEmail(r.payment_email) === email);
  if (payExact.length > 0) return { profile: payExact[0], matchedBy: "payment_email" };
  return null;
}

function isAdminOrLifetime(profile: JsonObject): boolean {
  if (profile.role === "admin") return true;
  // expires_at NULL = 평생 무료(지인·관리자) 계정 → 자동 연장/차감 대상이 아니다.
  return profile.expires_at === null || profile.expires_at === undefined;
}

type FinalPatch = {
  event_type?: string;
  merchant_uid?: string | null;
  target_email?: string | null;
  amount?: number | null;
  granted_days?: number | null; // payment.completed 가 지급한 일수 / payment.refunded 가 차감한 일수
  status: string;
  note: string;
  payload?: JsonObject;
  occurred_at?: string | null;
};

async function finalizeEvent(rowId: string, patch: FinalPatch): Promise<void> {
  let lastError: unknown = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      await restUpdate("payment_events", `id=eq.${encodeURIComponent(rowId)}`, patch as JsonObject);
      return;
    } catch (err) {
      lastError = err;
      if (attempt < 3) await sleep(250 * attempt);
    }
  }
  // 최종 기록 실패 — 행은 processing 으로 남고, 운영자가 payment_events 에서 확인할 수 있다.
  console.error("payment_events 최종 기록 실패", rowId, lastError);
}

// ---------------------------------------------------------------------------
// 메인 핸들러
// ---------------------------------------------------------------------------

Deno.serve(async (req: Request): Promise<Response> => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204 });
  if (req.method !== "POST") return jsonResponse(405, { ok: false, error: "method_not_allowed" });

  const currentSecret = env("GROBLE_WEBHOOK_SECRET");
  const previousSecret = env("GROBLE_WEBHOOK_SECRET_PREVIOUS");

  // 시크릿이 아직 설정되지 않았으면 절대 서명 검증을 건너뛰지 않고 503 으로 막는다.
  if (currentSecret === "") {
    console.error("GROBLE_WEBHOOK_SECRET 이 설정되지 않았습니다.");
    return jsonResponse(503, { ok: false, error: "webhook_secret_not_configured" });
  }
  if (SUPABASE_URL === "" || SERVICE_ROLE_KEY === "") {
    console.error("SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY 가 없습니다.");
    return jsonResponse(503, { ok: false, error: "supabase_env_not_configured" });
  }

  // JSON 파싱 전에 원문 body 를 그대로 읽는다 (서명 계산용).
  const rawBody = await req.text();

  const check = await verifySignature(req, rawBody, currentSecret, previousSecret);
  if (!check.ok) {
    console.warn("그로블 웹훅 서명 검증 실패:", check.reason);
    return jsonResponse(401, { ok: false, error: "invalid_signature", reason: check.reason });
  }

  let envelope: JsonObject;
  try {
    const parsed = JSON.parse(rawBody);
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("not_object");
    envelope = parsed as JsonObject;
  } catch {
    return jsonResponse(400, { ok: false, error: "invalid_json" });
  }

  const data = asObject(envelope.data);
  const object = Object.keys(asObject(data.object)).length > 0 ? asObject(data.object) : data;

  const eventId = asString(envelope.id);
  const eventTypeRaw = asString(envelope.type) ?? (req.headers.get("X-Groble-Event") ?? "").trim();
  const eventType = eventTypeRaw === "" ? "unknown" : eventTypeRaw;
  const eventTypeLower = eventType.toLowerCase();
  const occurredAt = toIsoOrNull(envelope.occurredAt) ?? toIsoOrNull(object.occurredAt);

  // 멱등 키: 헤더 X-Groble-Idempotency-Key 우선, 없으면 envelope.id, 그것도 없으면 body 해시.
  let idempotencyKey = (req.headers.get("X-Groble-Idempotency-Key") ?? "").trim();
  if (idempotencyKey === "") {
    idempotencyKey = eventId ? `evt:${eventId}` : `sha256:${await sha256Hex(rawBody)}`;
  }
  if (idempotencyKey.length > 200) {
    idempotencyKey = `sha256:${await sha256Hex(idempotencyKey)}`;
  }

  try {
    // 1) 기존 기록 확인 — 중복이면 즉시 200 duplicate
    const existing = await restSelect(
      "payment_events",
      `select=id,status,event_type&idempotency_key=eq.${encodeURIComponent(idempotencyKey)}&limit=1`,
    );
    if (existing.length > 0) {
      const prevStatus = asString(existing[0].status) ?? "";
      if (prevStatus === "error" || prevStatus === "processing") {
        if (prevStatus === "error") {
          // 이전 시도가 처리 도중 실패한 건 → 기록을 지우고 다시 처리한다.
          await restDelete("payment_events", `id=eq.${encodeURIComponent(String(existing[0].id))}`);
        } else {
          // 다른 요청이 처리 중이거나 최종 기록만 실패한 건 → 중복으로 종료(이중 연장 방지)
          return jsonResponse(200, { ok: true, duplicate: true, status: "processing" });
        }
      } else {
        return jsonResponse(200, { ok: true, duplicate: true, status: prevStatus });
      }
    }

    // 2) 선점 행 삽입 (idempotency_key unique) — 동시 중복 배달도 여기서 차단된다.
    const claim = await restInsert("payment_events", {
      idempotency_key: idempotencyKey,
      event_id: eventId,
      event_type: eventType,
      status: "processing",
      note: "처리 중",
      occurred_at: occurredAt,
    });
    if (claim.duplicate || !claim.row) {
      return jsonResponse(200, { ok: true, duplicate: true });
    }
    const rowId = String(claim.row.id);

    const baseFields = {
      event_type: eventType,
      occurred_at: occurredAt,
      payload: buildAuditPayload(envelope, object),
    };

    // ------------------------------------------------------------------
    // 3) 테스트 이벤트 (type 에 test 포함 또는 test 플래그)
    // ------------------------------------------------------------------
    if (eventTypeLower.includes("test") || envelope.test === true || object.test === true) {
      await finalizeEvent(rowId, {
        ...baseFields,
        status: "test",
        note: "그로블 테스트 이벤트 수신 — 이용권 변경 없음",
      });
      return jsonResponse(200, { ok: true, test: true });
    }

    // ------------------------------------------------------------------
    // 4) payment.completed — 결제 완료 → 이용권 +90/180/365일
    // ------------------------------------------------------------------
    if (eventTypeLower === "payment.completed") {
      const merchantUid = asString(object.merchantUid);
      const amountRaw = asNumber(asObject(object.pricing).finalAmount) ?? asNumber(object.amount);
      const amount = amountRaw === null ? null : Math.round(amountRaw);
      const paymentType = asString(asObject(object.content).paymentType);
      const targetEmail = pickTargetEmail(object);
      const nameDays = pickNameDays(object);
      const resolved = resolveLicenseDays(amount, nameDays);

      const finish = async (status: string, note: string, extra: JsonObject = {}, responseExtra: JsonObject = {}) => {
        await finalizeEvent(rowId, {
          ...baseFields,
          merchant_uid: merchantUid,
          target_email: targetEmail,
          amount,
          ...extra,
          status,
          note,
        });
        return jsonResponse(200, { ok: true, ...responseExtra });
      };

      if (amount === null || amount < MIN_AMOUNT || resolved === null) {
        return await finish(
          "ignored",
          `결제 금액 미달/확인 불가 (finalAmount=${amountRaw ?? "없음"}, 최소 ${MIN_AMOUNT}원 · 3개월 9,900원 / 6개월 18,000원 / 1년 30,000원) — 이용권 변경 없음`,
          { granted_days: null },
          { ignored: true, reason: "amount_below_minimum" },
        );
      }
      const licenseDays = resolved.days; // 90 | 180 | 365
      if (paymentType !== "ONE_TIME") {
        return await finish(
          "ignored",
          `일반결제(ONE_TIME)가 아님 (paymentType=${paymentType ?? "없음"}) — 이용권 변경 없음`,
          { granted_days: null },
          { ignored: true, reason: "not_one_time_payment" },
        );
      }
      if (!merchantUid) {
        return await finish(
          "error",
          "merchantUid 없음 — 수동 확인 필요",
          { granted_days: null },
          { error: "missing_merchant_uid" },
        );
      }
      if (!targetEmail) {
        return await finish(
          "error",
          "대상 이메일 없음/형식 오류(questionAnswers·buyer.email 모두 확인 불가) — 수동 확인 필요",
          { granted_days: null },
          { error: "missing_target_email" },
        );
      }

      const match = await findProfileByEmail(targetEmail);

      if (match) {
        const profile = match.profile;
        const matchedBy = match.matchedBy;
        const matchTag = matchedBy === "payment_email" ? "matched_by_payment_email" : "matched_by_email";
        if (isAdminOrLifetime(profile)) {
          // 관리자·평생 무료 계정은 절대 건드리지 않는다.
          return await finish(
            "ignored",
            `관리자/평생 무료 계정(${String(profile.email || profile.payment_email || targetEmail)}) — 자동 연장 건너뜀 (수동 확인, ${matchTag})`,
            { granted_days: null },
            { ignored: true, reason: "admin_or_lifetime_account", email: targetEmail, matchedBy },
          );
        }

        const now = new Date();
        const currentExpires = profile.expires_at ? new Date(String(profile.expires_at)) : null;
        const base = currentExpires && !Number.isNaN(currentExpires.getTime()) && currentExpires.getTime() > now.getTime()
          ? currentExpires
          : now;
        const newExpires = addDays(base, licenseDays);
        const adminNote = matchedBy === "payment_email"
          ? `그로블 자동 연장 (${merchantUid}, ${licenseDays}일 · 결제 이메일 연결)`
          : `그로블 자동 연장 (${merchantUid}, ${licenseDays}일)`;

        await restUpdate("profiles", `id=eq.${encodeURIComponent(String(profile.id))}`, {
          expires_at: newExpires.toISOString(),
          status: "active",
          admin_note: adminNote,
        });

        await finalizeEvent(rowId, {
          ...baseFields,
          merchant_uid: merchantUid,
          target_email: targetEmail,
          amount,
          granted_days: licenseDays,
          status: "applied",
          note: `+${licenseDays}일 연장 [${resolved.source}${nameDays !== null && nameDays !== licenseDays ? `, 옵션명 ${nameDays}일` : ""}]: ${profile.expires_at ?? "(만료)"} → ${newExpires.toISOString()} (${targetEmail} · ${matchTag})`,
        });
        return jsonResponse(200, {
          ok: true,
          applied: true,
          email: targetEmail,
          matchedBy,
          days: licenseDays,
          previousExpiresAt: profile.expires_at ?? null,
          expiresAt: newExpires.toISOString(),
        });
      }

      // 아직 가입 전 이메일 → 사전 지급 예약
      await restInsert(
        "pending_license_grants",
        {
          merchant_uid: merchantUid,
          email: targetEmail,
          days: licenseDays,
          note: `그로블 결제 완료 (${merchantUid}) — 가입 시 ${licenseDays}일 지급 예약`,
        },
        { ignoreDuplicates: true, conflictColumn: "merchant_uid", preferReturn: false },
      );

      await finalizeEvent(rowId, {
        ...baseFields,
        merchant_uid: merchantUid,
        target_email: targetEmail,
        amount,
        granted_days: licenseDays,
        status: "queued_signup",
        note: `가입 전 결제 — ${targetEmail} 가입 시 ${licenseDays}일 자동 지급 예약`,
      });
      return jsonResponse(200, { ok: true, queued: true, email: targetEmail, days: licenseDays });
    }

    // ------------------------------------------------------------------
    // 5) payment.refunded — 환불 완료 → 원 결제에서 지급한 일수만큼 정확히 회수
    // ------------------------------------------------------------------
    if (eventTypeLower === "payment.refunded") {
      const merchantUid = asString(object.merchantUid);
      const refundAmountRaw = asNumber(asObject(object.refund).amount) ?? asNumber(asObject(object.pricing).finalAmount);
      const refundAmount = refundAmountRaw === null ? null : Math.round(refundAmountRaw);
      const buyerEmail = normalizeEmail(asObject(object.buyer).email);

      const finishRefund = async (
        status: string,
        note: string,
        targetEmail: string | null,
        responseExtra: JsonObject = {},
      ) => {
        await finalizeEvent(rowId, {
          ...baseFields,
          merchant_uid: merchantUid,
          target_email: targetEmail,
          amount: refundAmount,
          status,
          note,
        });
        return jsonResponse(200, { ok: true, ...responseExtra });
      };

      if (!merchantUid) {
        return await finishRefund("ignored", "merchantUid 없음 — 환불 매칭 불가, 수동 확인 필요", buyerEmail, {
          ignored: true,
          reason: "missing_merchant_uid",
        });
      }

      // 원 결제 완료 이벤트 매칭 (가입 전 예약이었을 수도 있으니 queued_signup 포함)
      const priorRows = await restSelect(
        "payment_events",
        `select=id,status,target_email,merchant_uid,granted_days&merchant_uid=eq.${encodeURIComponent(merchantUid)}&event_type=eq.payment.completed&status=in.(applied,queued_signup)&order=created_at.desc&limit=1`,
      );

      // 이미 환불 처리된 주문인지 확인
      const priorRefunds = await restSelect(
        "payment_events",
        `select=id&merchant_uid=eq.${encodeURIComponent(merchantUid)}&event_type=eq.payment.refunded&status=eq.refunded&limit=1`,
      );
      if (priorRefunds.length > 0) {
        return await finishRefund("ignored", "이미 환불 처리된 주문 — 중복 차감 방지", buyerEmail, {
          duplicate: true,
          reason: "already_refunded",
        });
      }

      if (priorRows.length === 0) {
        return await finishRefund(
          "ignored",
          "원 결제 완료 이벤트(payment.completed) 없음 — 매칭 불가, 수동 확인 필요",
          buyerEmail,
          { ignored: true, reason: "no_matching_payment" },
        );
      }

      const prior = priorRows[0];
      const targetEmail = normalizeEmail(prior.target_email) ?? buyerEmail;

      if (!targetEmail) {
        return await finishRefund("error", "환불 대상 이메일 없음 — 수동 확인 필요", null, {
          error: "missing_target_email",
        });
      }

      // 5-1) 가입 전 예약(queued_signup)이면 → 예약 취소 (아직 지급 전이면 프로필 없음)
      const grants = await restSelect(
        "pending_license_grants",
        `select=id,email,applied_at,revoked_at,days&merchant_uid=eq.${encodeURIComponent(merchantUid)}&limit=1`,
      );
      const grant = grants.length > 0 ? grants[0] : null;

      // 원 결제 이벤트에 기록된 실제 지급 일수(granted_days)를 우선 사용, 없으면 예약 일수(days), 그래도 없으면 365일 폴백.
      const priorGrantedDays = asNumber(prior.granted_days);
      const grantDays = grant ? asNumber(grant.days) : null;
      const validDays = (value: number | null): number | null => {
        if (value === null) return null;
        const rounded = Math.round(value);
        return rounded >= 1 && rounded <= 3660 ? rounded : null;
      };
      const deductDays = validDays(priorGrantedDays) ?? validDays(grantDays) ?? LICENSE_DAYS;

      if (String(prior.status) === "queued_signup" && grant && grant.applied_at === null) {
        await restUpdate("pending_license_grants", `id=eq.${encodeURIComponent(String(grant.id))}`, {
          revoked_at: new Date().toISOString(),
          note: `환불로 예약 취소 (${merchantUid}, ${deductDays}일)`,
        });
        await finalizeEvent(rowId, {
          ...baseFields,
          merchant_uid: merchantUid,
          target_email: targetEmail,
          amount: refundAmount,
          granted_days: deductDays,
          status: "refunded",
          note: `가입 전 결제 취소 — 사전 지급 예약 취소 (${deductDays}일, ${targetEmail})`,
        });
        return jsonResponse(200, { ok: true, refunded: true, revokedPending: true, email: targetEmail, days: deductDays });
      }

      // 5-2) 이미 지급된 회원 → expires_at 에서 원 결제 지급 일수만큼 차감 (status='suspended' 로 바꾸지 않는다)
      const refundMatch = await findProfileByEmail(targetEmail);
      if (!refundMatch) {
        return await finishRefund(
          "ignored",
          `환불 대상 계정(${targetEmail}) 없음 — 차감할 프로필 없음, 수동 확인 필요`,
          targetEmail,
          { ignored: true, reason: "profile_not_found" },
        );
      }
      const profile = refundMatch.profile;
      if (isAdminOrLifetime(profile)) {
        return await finishRefund(
          "ignored",
          `관리자/평생 무료 계정(${String(profile.email || profile.payment_email || targetEmail)}) — 환불 차감 건너뜀 (수동 확인)`,
          targetEmail,
          { ignored: true, reason: "admin_or_lifetime_account" },
        );
      }

      const currentExpires = new Date(String(profile.expires_at));
      if (Number.isNaN(currentExpires.getTime())) {
        return await finishRefund(
          "error",
          `expires_at 형식 오류(${String(profile.expires_at)}) — 수동 확인 필요`,
          targetEmail,
          { error: "invalid_expires_at" },
        );
      }

      const newExpires = addDays(currentExpires, -deductDays); // 과거가 되면 is_active_user() 가 false → 자동 잠금
      await restUpdate("profiles", `id=eq.${encodeURIComponent(String(profile.id))}`, {
        expires_at: newExpires.toISOString(),
        admin_note: `그로블 환불 차감 (${merchantUid}, ${deductDays}일)`,
      });

      await finalizeEvent(rowId, {
        ...baseFields,
        merchant_uid: merchantUid,
        target_email: targetEmail,
        amount: refundAmount,
        granted_days: deductDays,
        status: "refunded",
        note: `-${deductDays}일 차감: ${currentExpires.toISOString()} → ${newExpires.toISOString()} (${targetEmail})`,
      });
      return jsonResponse(200, {
        ok: true,
        refunded: true,
        email: targetEmail,
        days: deductDays,
        previousExpiresAt: currentExpires.toISOString(),
        expiresAt: newExpires.toISOString(),
      });
    }

    // ------------------------------------------------------------------
    // 6) 그 밖의 이벤트(취소 요청 등) → 기록만 남기고 200
    // ------------------------------------------------------------------
    await finalizeEvent(rowId, {
      ...baseFields,
      merchant_uid: asString(object.merchantUid),
      target_email: pickTargetEmail(object),
      amount: asNumber(asObject(object.pricing).finalAmount) !== null
        ? Math.round(asNumber(asObject(object.pricing).finalAmount) as number)
        : null,
      status: "ignored",
      note: `지원하지 않는 이벤트(${eventType}) — 기록만 남김`,
    });
    return jsonResponse(200, { ok: true, ignored: true, eventType });
  } catch (err) {
    console.error("그로블 웹훅 처리 오류:", err);
    // 처리 중 오류 → 500 반환(그로블이 같은 idempotency key 로 재시도). 기록이 남아 있으면 error 로 표시한다.
    try {
      const rows = await restSelect(
        "payment_events",
        `select=id&idempotency_key=eq.${encodeURIComponent(idempotencyKey)}&limit=1`,
      );
      if (rows.length > 0) {
        await restUpdate("payment_events", `id=eq.${encodeURIComponent(String(rows[0].id))}`, {
          status: "error",
          note: `처리 오류: ${String((err as Error)?.message ?? err).slice(0, 400)}`,
        });
      }
    } catch (inner) {
      console.error("오류 상태 기록 실패:", inner);
    }
    return jsonResponse(500, { ok: false, error: "internal_error" });
  }
});
