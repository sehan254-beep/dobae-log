/* 도배통 (도배 현장 정산) — 2단계: 로그인 · 승인제 이용권 잠금 · 클라우드 동기화 · 관리자 화면
 *
 *  · config.js(window.DOBAE_CONFIG)의 supabaseUrl / supabaseAnonKey 가 둘 다 비어 있으면
 *    이 파일은 아무것도 하지 않고 기존 1단계(이 기기 로컬 저장) 모드로 둔다.
 *  · 주소에 ?previewAuth=1 이 붙어 있으면(config 가 비어 있을 때만) 실제 서버 없이
 *    로컬 모의(mock) 데이터로 로그인·승인대기·관리자 화면을 미리 볼 수 있다.
 *  · 기존 앱(index.html 인라인 스크립트)과의 연결점은 두 가지뿐이다.
 *      1) window.DobaeAuthCloud.onLocalChange(key)  ← 앱이 localStorage 에 쓸 때 호출
 *      2) window.DobaeApp.reloadFromStorage()       ← 서버 데이터를 로컬에 반영한 뒤 화면 재렌더
 *    앱 데이터는 localStorage 의 'dobae:' 접두사 키들을 그대로 스냅샷으로 주고받는다.
 */
(function () {
  'use strict';

  var win = window;
  var doc = document;

  // ---------------------------------------------------------------- 0. 설정
  var CFG = win.DOBAE_CONFIG || {};
  var SUPA_URL = String(CFG.supabaseUrl || '').trim();
  var SUPA_KEY = String(CFG.supabaseAnonKey || '').trim();
  var CONFIG_PRESENT = !!(SUPA_URL && SUPA_KEY);
  var PREVIEW = !CONFIG_PRESENT && getQueryParam('previewAuth') === '1';

  // 1단계(로컬 저장) 모드: 아무것도 하지 않는다.
  if (!CONFIG_PRESENT && !PREVIEW) return;

  var APP_NAME = String(CFG.appName || '도배통');
  var CONTACT_TEXT = String(CFG.contactText || '결제하시면 입력하신 이메일 계정으로 결제한 기간(90일·180일·365일)만큼 자동으로 연장됩니다. 앱 가입 이메일과 똑같은 이메일을 입력해 주세요.');
  var PRICE_GUIDE = String(CFG.priceGuide || '3개월 9,900원 · 6개월 18,000원 · 1년 30,000원(9,600원 절약 · 24% 할인) · 자동결제 없음');
  var CONTACT_EMAIL = String(CFG.contactEmail || 'sehan254@naver.com');
  // 그로블 결제 페이지(config.paymentUrl)가 있을 때만 연장 버튼을 보여 준다.
  var PAYMENT_URL = String(CFG.paymentUrl || '').trim();
  var PAY_BUTTON_TEXT = '💳 카드·카카오·네이버페이로 이용권 결제하기';
  var PAY_HINT_TEXT = '앱 가입 이메일과 결제 이메일이 같아야 자동 연장돼요!';
  // 결제 안내 모달(시트) — 40~60대 현장 반장님용 큰 글씨. 실제 외부 결제 링크는 모달 안 메인 CTA(<a href target="_blank">).
  var PAY_MODAL_TITLE = '💳 이용권 결제·연장하기';
  var PAY_MODAL_SUB = '1회 결제 · 자동 결제 없음 · 카드·카카오·네이버페이';
  var PAY_MODAL_NOTE = '실제 기간 선택은 그로블에서 해요 · 같은 기간을 골라 주세요';
  var PAY_CTA_TEXT = '그로블에서 결제하기 (이메일 자동 복사)';
  var PAY_CTA_TEXT_NO_EMAIL = '그로블에서 결제하기';
  var PAY_COPY_TOAST = '복사됐어요! 결제창에 붙여넣어 주세요';
  var PAY_CTA_COPY_TOAST = '가입 이메일이 복사됐어요! 결제창에 붙여넣어 주세요';
  var PAY_COPY_FAIL_TOAST = '복사가 안 됐어요. 이메일을 길게 눌러 직접 복사해 주세요';
  // 이메일이 없는 카카오 가입자 — 결제 이메일 입력 → set_my_payment_email RPC 로 즉시 자동 연결(2.2.39)
  var PAY_EMAIL_INPUT_LABEL = '결제하실 이메일 주소';
  var PAY_EMAIL_INPUT_PLACEHOLDER = '예: hong@naver.com';
  var PAY_EMAIL_INPUT_HELP = '결제창에 적으실 이메일을 넣으면 자동 복사되고, 같은 이메일로 결제하시면 바로 자동 연장돼요.';
  var PAY_EMAIL_INPUT_ERR = '이메일 주소를 정확히 입력해 주세요';
  var PAY_EMAIL_SENT_TOAST = '결제 이메일 연결 완료! 그로블에서 같은 이메일로 결제하시면 자동 연장돼요.';
  var PAY_EMAIL_FEEDBACK_TOAST = '이메일 복사 + 연결 요청 완료! 그로블 결제창에서 같은 이메일을 붙여넣어 주세요.';
  var PAY_EMAIL_FEEDBACK_COPY_FAIL_TOAST = '연결 요청 완료! 이메일은 직접 복사해서 결제창에 붙여넣어 주세요.';
  var PAY_EMAIL_RATE_TOAST = '이미 연결 요청됐어요! 그로블 결제창에서 같은 이메일을 붙여넣어 주세요.';
  var PAY_EMAIL_FAIL_TOAST = '이메일은 복사됐어요! 연결 요청은 전달되지 않았어요. 결제 후 메일로 직접 문의해 주세요.';
  var PAY_EMAIL_SENT_COPY_FAIL_TOAST = '결제 이메일 연결 완료! 이메일은 직접 복사해서 결제창에 붙여넣어 주세요.';
  var PAY_EMAIL_RATE_COPY_FAIL_TOAST = '이미 연결 요청됐어요! 같은 이메일을 결제창에 적어 주세요.';
  var PAY_EMAIL_FAIL_COPY_FAIL_TOAST = '연결 요청을 보내지 못했어요. 결제 후 메일로 직접 문의해 주세요.';
  var PAY_EMAIL_TAKEN_ERR = '이 이메일은 다른 회원이 이미 사용 중이에요. 다른 이메일로 결제하시거나 ' + String(CFG.contactEmail || 'sehan254@naver.com') + '으로 문의해 주세요.';
  var PAY_EMAIL_PICK_DEFAULT = '그로블 결제창에서도 원하는 기간(3·6·12개월)을 골라 주세요';
  var PAY_EMAIL_PICK_PREFIX = '그로블 결제창에서도 ';
  var PAY_EMAIL_PICK_SUFFIX = '을 골라 주세요';
  var PAY_RETURN_HINT = '결제 완료 후 이 화면으로 돌아오시면 자동 확인돼요 (안 바뀌면 [결제 확인] 누르기)';
  var TRIAL_CHECK_LABEL = '결제 확인';
  var TRIAL_CHECK_TOAST_OK = '결제가 확인됐어요! 이용권이 연장됐어요.';
  var TRIAL_CHECK_TOAST_WAIT = '아직 연장 내역이 확인되지 않았어요. 결제 직후라면 잠시 뒤 다시 [결제 확인]을 눌러 주세요.';
  var PAY_EMAIL_REQUEST_TAG = '[결제 이메일 연결] ';
  var PAY_EMAIL_MAIL_LINK = '메일로 직접 문의';
  var PAY_MISSING_MAIL_SUBJECT = '도배통 이용권 연장 요청 (가입 이름·결제 이메일)';
  var PAY_TRANSFER_EMAIL = 'sehan254@naver.com';
  var PAY_TRANSFER_SUBJECT = '도배통 이용권 계좌이체 문의';
  // 3단 요금 요약(읽기 전용 비교). 확정 가격표 — 3개월 9,900원 · 6개월 18,000원 · 1년 30,000원(3개월권 기준 9,600원 절약 · 24% 할인)
  var PAY_TIERS_INFO = [
    { key: '3', term: '3개월', price: '9,900원', sub: '월 3,300원꼴', badge: '', best: false },
    { key: '6', term: '6개월', price: '18,000원', sub: '월 3,000원꼴', badge: '', best: false },
    { key: '12', term: '1년', price: '30,000원', sub: '월 2,500원꼴 · 24% 할인', badge: '9,600원 절약 · 추천', best: true }
  ];
  // 확정 가격표 — 3개월(90일) / 6개월(180일) / 1년(365일). 30일 무료 체험 뒤 1회 결제 · 자동 결제 없음.
  // 1년 30,000원은 '할인 금액'이 아니라 3개월권(9,900원) 기준 1년(39,600원)보다 9,600원(24%) 절약한 최종 결제 금액.
  var PRICE_TIERS = [
    { term: '3개월', price: '9,900원', monthly: '월 3,300원', badge: '' },
    { term: '6개월', price: '18,000원', monthly: '월 3,000원', badge: '' },
    { term: '1년', price: '30,000원', monthly: '월 2,500원', badge: '24% 할인', save: '9,600원 절약' }
  ];
  // 체험·이용 만료 예고 배너 (앱 메인 화면 상단, D-10 ~ D-0)
  //  · 닫기는 sessionStorage 에 오늘 날짜만 저장한다 — localStorage 'dobae:*' 데이터는 절대 건드리지 않는다.
  var TRIAL_WARN_DAYS = 10;      // D-10 ~ D-0 노출
  var TRIAL_URGENT_DAYS = 3;     // D-3 ~ D-0 앰버(임박) 톤
  var TRIAL_DISMISS_KEY = 'dobae_trial_banner_dismissed';

  var CLIENT_MISSING = CONFIG_PRESENT && !(win.supabase && typeof win.supabase.createClient === 'function');

  var DAY = 24 * 60 * 60 * 1000;
  var SAVE_DEBOUNCE = 1000;     // 로컬 변경 → 클라우드 업서트 디바운스(ms)
  var RETRY_DELAY = 15000;      // 오프라인/실패 후 재시도 간격(ms)
  var PROFILE_POLL = 5 * 60 * 1000;
  var ACTIVITY_GAP = 10 * 60 * 1000;   // 접속 기록 재전송 최소 간격(ms) — 서버 visit_count 증가 기준(10분)과 같다

  var LOCAL_PREFIX = 'dobae:';        // 앱 데이터 (동기화 대상)
  var META_PREFIX = 'dobae-cloud:';   // 클라우드 메타 (동기화 대상 아님)
  var WEEKDAYS = ['일', '월', '화', '수', '목', '금', '토'];

  var PREVIEW_ACCOUNTS = [
    { email: 'admin@demo.local', password: '123456', label: '관리자' },
    { email: 'active@demo.local', password: '123456', label: '사용중' },
    { email: 'pending@demo.local', password: '123456', label: '승인대기' },
    { email: 'expired@demo.local', password: '123456', label: '만료' },
    { email: 'suspended@demo.local', password: '123456', label: '중지' }
  ];

  // ------------------------------------------------------------ 1. 유틸리티
  function hasOwn(o, k) { return Object.prototype.hasOwnProperty.call(o, k); }
  function trim(s) { return String(s === undefined || s === null ? '' : s).trim(); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function isObject(o) { return !!o && typeof o === 'object' && !Array.isArray(o); }
  function cloneJson(o) { return o === undefined ? undefined : JSON.parse(JSON.stringify(o)); }

  function getQueryParam(name) {
    try {
      var qs = (win.location && win.location.search) ? String(win.location.search) : '';
      if (!qs) return '';
      var s = qs.charAt(0) === '?' ? qs.slice(1) : qs;
      var parts = s.split('&');
      for (var i = 0; i < parts.length; i++) {
        var kv = parts[i].split('=');
        if (decodeURIComponent(kv[0] || '') === name) {
          return decodeURIComponent((kv[1] || '').replace(/\+/g, ' '));
        }
      }
    } catch (e) {}
    return '';
  }

  function lsGet(key) {
    try { return win.localStorage.getItem(key); } catch (e) { return null; }
  }
  function lsSet(key, value) {
    try { win.localStorage.setItem(key, value); return true; } catch (e) { return false; }
  }
  function lsRemove(key) {
    try { win.localStorage.removeItem(key); } catch (e) {}
  }

  // 친구 초대(?ref=CODE) — 카카오·구글 OAuth 리다이렉트를 건너뛰어도 남도록 localStorage 에 보관한다.
  var REF_KEY = 'dobae_pending_ref';
  var REF_BONUS_TEXT = '🎉 친구 초대 보너스! 나도 친구도 +30일 무료 연장됐어요!';
  var REF_BADGE_TEXT = '🎁 친구 초대 적용됨! 가입하면 60일 무료로 시작해요';

  // 앱 내 불편·건의함(내 계정 → 💬 불편한 점 · 기능 요청 / 관리자 회원 관리 → 받은 건의)
  var FEEDBACK_CATEGORIES = [
    { key: '불편', label: '불편해요' },
    { key: '기능요청', label: '기능 요청' },
    { key: '기타', label: '기타' }
  ];
  var FEEDBACK_MAX = 1000;
  var FEEDBACK_PLACEHOLDER = '불편한 점이나 있었으면 하는 기능을 한 줄로 편하게 적어 주세요!';
  var FEEDBACK_THANKS_TEXT = '보내 주셔서 감사해요! 확인 후 반영할게요.';
  function normalizeRefCode(raw) {
    var s = String(raw === undefined || raw === null ? '' : raw).toUpperCase().replace(/[^A-Z0-9]/g, '');
    return /^[A-Z0-9]{6,8}$/.test(s) ? s : '';
  }
  function pendingRefCode() {
    return normalizeRefCode(lsGet(REF_KEY));
  }
  function setPendingRefCode(code) {
    lsSet(REF_KEY, code);
  }
  function clearPendingRefCode() {
    lsRemove(REF_KEY);
  }
  // 주소에 ?ref=CODE 가 있으면 정규화해 보관하고, 주소창에서는 ref 만 깔끔하게 지운다.
  function captureRefFromUrl() {
    var search = (win.location && win.location.search) ? String(win.location.search) : '';
    if (!search || !/(?:^|[?&])ref=/.test(search)) return;
    var code = normalizeRefCode(getQueryParam('ref'));
    if (code) setPendingRefCode(code);
    try {
      if (!win.history || typeof win.history.replaceState !== 'function') return;
      var u = new win.URL(win.location.href);
      if (u.searchParams.has('ref')) {
        u.searchParams.delete('ref');
        win.history.replaceState(null, '', u.pathname + (u.search || '') + (u.hash || ''));
      }
    } catch (e) {}
  }

  // 통계 제외 플래그 (localStorage 'dobae_exclude_stats' === '1')
  //  · 관리자(여준모님) 기기 자동 설정 · ?notrack=1 즉시 제외 · ?notrack=0 해제.
  //  · '1'이면 lpTrack(sendLandingEvent) 이 record_landing_event RPC 를 전혀 부르지 않는다.
  var EXCLUDE_STATS_KEY = 'dobae_exclude_stats';
  var excludeStatsMem = null;   // localStorage 를 못 쓰는 환경(차단·시크릿)에서만 쓰는 임시 값
  function statsExcluded() {
    var v = lsGet(EXCLUDE_STATS_KEY);
    if (v !== null) return v === '1';
    return excludeStatsMem === '1';
  }
  function setExcludeStats(on) {
    if (on) {
      excludeStatsMem = '1';
      lsSet(EXCLUDE_STATS_KEY, '1');
    } else {
      excludeStatsMem = null;
      lsRemove(EXCLUDE_STATS_KEY);
    }
  }
  // 주소에 ?notrack=1 / ?notrack=0 이 있으면 플래그를 바꾸고, 주소창에서는 notrack 파라미터만 지운다.
  // 다른 파라미터(ref·utm 등)는 원형 그대로 남겨 둔다.
  function captureNotrackFromUrl() {
    var search = (win.location && win.location.search) ? String(win.location.search) : '';
    if (!search) return;
    var s = search.charAt(0) === '?' ? search.slice(1) : search;
    var parts = s.split('&');
    var found = false;
    var value = '';
    var keep = [];
    for (var i = 0; i < parts.length; i++) {
      var part = parts[i];
      if (!part) continue;
      var eq = part.indexOf('=');
      var rawKey = eq === -1 ? part : part.slice(0, eq);
      var key = rawKey;
      try { key = decodeURIComponent(rawKey.replace(/\+/g, ' ')); } catch (e) {}
      if (key === 'notrack') {
        found = true;
        var rawVal = eq === -1 ? '' : part.slice(eq + 1);
        try { value = decodeURIComponent(rawVal.replace(/\+/g, ' ')); } catch (e) { value = rawVal; }
        continue;
      }
      keep.push(part);
    }
    if (!found) return;
    var v = trim(value).toLowerCase();
    if (v === '1') setExcludeStats(true);
    else if (v === '0') setExcludeStats(false);
    try {
      if (win.history && typeof win.history.replaceState === 'function') {
        var u = new win.URL(win.location.href);
        var qs = keep.length ? ('?' + keep.join('&')) : '';
        win.history.replaceState(null, '', (u.pathname || '') + qs + (u.hash || ''));
      }
    } catch (e) {}
  }
  function isInDoc(n) {
    if (!n) return false;
    if (typeof n.isConnected === 'boolean') return n.isConnected;
    return !!(doc.body && doc.body.contains && doc.body.contains(n));
  }
  // 클립보드 복사 (최신 브라우저 API → 안 되면 예전 방식으로 대체)
  function copyTextToClipboard(text) {
    var fallback = function () {
      try {
        var ta = doc.createElement('textarea');
        ta.value = String(text || '');
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.top = '-1000px';
        ta.style.left = '-1000px';
        ta.style.opacity = '0';
        doc.body.appendChild(ta);
        try { ta.focus(); ta.select(); } catch (e) {}
        var ok = false;
        try { ok = doc.execCommand('copy'); } catch (e) { ok = false; }
        if (ta.parentNode) ta.parentNode.removeChild(ta);
        return !!ok;
      } catch (e) { return false; }
    };
    try {
      var nav = win.navigator || {};
      if (nav.clipboard && typeof nav.clipboard.writeText === 'function') {
        return Promise.resolve(nav.clipboard.writeText(String(text || ''))).then(function () { return true; }, function () { return fallback(); });
      }
    } catch (e) {}
    return Promise.resolve(fallback());
  }

  function isOnline() {
    try { return !(typeof navigator !== 'undefined' && navigator && navigator.onLine === false); }
    catch (e) { return true; }
  }

  function isNetworkError(err) {
    if (!isOnline()) return true;
    if (!err) return false;
    if (err.status === 0) return true;
    var m = String(err.message || err.error_description || err || '');
    return /failed to fetch|networkerror|network request failed|load failed|fetch failed|timeout|offline|enotfound/i.test(m);
  }

  function isAuthError(err) {
    if (!err) return false;
    var code = String(err.code || '');
    var status = Number(err.status || 0);
    var msg = String(err.message || '');
    return code === '42501' || code === 'PGRST301' || status === 401 || status === 403 ||
      /jwt|row-level security|permission denied|not authenticated/i.test(msg);
  }

  // OAuth 공급자(카카오·구글) 구분 · 안내 문구 도우미
  function oauthProviderId(p) { return p === 'google' ? 'google' : 'kakao'; }
  function oauthProviderKo(p) { return p === 'google' ? '구글' : '카카오'; }
  function oauthLastKey() { return META_PREFIX + 'lastOAuthProvider'; }
  function rememberOAuthProvider(p) {
    try { lsSet(oauthLastKey(), oauthProviderId(p)); } catch (e) {}
  }
  function lastOAuthProvider() {
    try {
      var v = lsGet(oauthLastKey());
      return v === 'google' ? 'google' : 'kakao';
    } catch (e) { return 'kakao'; }
  }

  function translateAuthError(err, provider) {
    var ko = oauthProviderKo(provider);
    var msg = String((err && (err.message || err.error_description || err.msg)) || '');
    var code = String((err && (err.code || err.error_code)) || '');
    if (/invalid login credentials/i.test(msg)) return '이메일 또는 비밀번호가 올바르지 않아요.';
    if (/email not confirmed/i.test(msg)) return '이메일 인증이 아직 완료되지 않았어요. 메일함의 확인 링크를 눌러 주세요.';
    if (/user already registered|already been registered|already registered/i.test(msg)) return '이미 가입된 이메일이에요. 로그인해 주세요.';
    if (/password should be at least|password.*at least.*6/i.test(msg)) return '비밀번호는 6자 이상이어야 해요.';
    if (/unable to validate email|invalid email|email address.*invalid/i.test(msg)) return '이메일 형식을 확인해 주세요.';
    if (/rate limit|too many/i.test(msg) || code === 'over_email_send_rate_limit') return '요청이 너무 많아요. 잠시 후 다시 시도해 주세요.';
    if (/signups? not allowed|signup is disabled/i.test(msg)) return '현재 회원가입이 잠시 닫혀 있어요. 관리자에게 문의해 주세요.';
    if (/provider.*not.*enabled|unsupported provider|validation failed/i.test(msg)) return '지금은 ' + ko + ' 로그인을 쓸 수 없어요. 잠시 후 다시 시도해 주세요.';
    if (/row-level security|permission denied/i.test(msg) || code === '42501') return '권한이 없어요. 이용 상태를 다시 확인해 주세요.';
    if (/not authenticated|jwt/i.test(msg)) return '로그인이 필요해요. 다시 로그인해 주세요.';
    if (isNetworkError(err)) return '인터넷 연결을 확인해 주세요.';
    return msg || '문제가 생겼어요. 잠시 후 다시 시도해 주세요.';
  }

  // OAuth 복귀 URL(?code=... / #error=...)에서 필요한 값만 읽는다.
  function readUrlOAuthParams() {
    var out = { error: '', error_code: '', error_description: '', code: '', provider: '' };
    try {
      var u = new win.URL(win.location.href);
      var sp = new win.URLSearchParams(u.search || '');
      var hp = new win.URLSearchParams((u.hash || '').replace(/^#/, ''));
      out.error = sp.get('error') || hp.get('error') || '';
      out.error_code = sp.get('error_code') || hp.get('error_code') || '';
      out.error_description = sp.get('error_description') || hp.get('error_description') || '';
      out.code = sp.get('code') || hp.get('code') || '';
      out.provider = sp.get('provider') || hp.get('provider') || '';
    } catch (e) {}
    return out;
  }
  // 복귀 오류 배너 문구 — 마지막으로 시도한 공급자(카카오/구글)에 맞춰 분기한다.
  function oauthErrorNotice(info, provider) {
    var all = ((info && info.error) || '') + ' ' + ((info && info.error_code) || '') + ' ' + ((info && info.error_description) || '');
    all = all.toLowerCase();
    var pid = (info && (info.provider === 'google' || info.provider === 'kakao')) ? info.provider : oauthProviderId(provider);
    var ko = oauthProviderKo(pid);
    if (/access_denied|user.denied|denied|cancel/.test(all)) return ko + ' 로그인을 취소했어요. 다시 시도해 주세요.';
    if (/account_exists|email.*exist|already.*registered/.test(all)) return '같은 이메일로 가입된 계정이 있어요. 이메일로 로그인해 주세요.';
    if (/flow_state|invalid flow|otp_expired|expired|state.*not found/.test(all)) return '로그인 시간이 지났어요. 처음부터 다시 시도해 주세요.';
    if (/provider.*not.*enabled|unsupported provider/.test(all)) return '지금은 ' + ko + ' 로그인을 쓸 수 없어요. 잠시 후 다시 시도해 주세요.';
    return ko + ' 로그인에 실패했어요. 잠시 후 다시 시도해 주세요.';
  }
  // OAuth 복귀 후 주소창에 남은 code·error 파라미터를 깨끗하게 정리한다.
  function stripAuthQueryFromUrl() {
    try {
      if (!win.history || typeof win.history.replaceState !== 'function') return;
      var u = new win.URL(win.location.href);
      var changed = false;
      var qsKeys = ['code', 'error', 'error_code', 'error_description', 'state', 'provider_token', 'provider_refresh_token'];
      for (var i = 0; i < qsKeys.length; i++) {
        if (u.searchParams.has(qsKeys[i])) { u.searchParams.delete(qsKeys[i]); changed = true; }
      }
      if (u.hash && u.hash.length > 1) {
        var parts = u.hash.slice(1).split('&');
        var keep = [];
        var hashKeys = /^(error|error_code|error_description|access_token|refresh_token|expires_in|expires_at|token_type|provider_token|provider_refresh_token|code|state)=/;
        for (var k = 0; k < parts.length; k++) {
          if (!hashKeys.test(parts[k])) keep.push(parts[k]);
          else changed = true;
        }
        if (changed) u.hash = keep.length ? '#' + keep.join('&') : '';
      }
      if (changed) win.history.replaceState(null, '', u.pathname + (u.search || '') + (u.hash || ''));
    } catch (e) {}
  }

  function isValidEmail(s) {
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s || ''));
  }
  function fmtDate(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (!isFinite(d.getTime())) return '';
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function fmtDateKo(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (!isFinite(d.getTime())) return '';
    return d.getFullYear() + '년 ' + (d.getMonth() + 1) + '월 ' + d.getDate() + '일 (' + WEEKDAYS[d.getDay()] + ')';
  }
  // 'YYYY-MM-DD' → 그날 하루 끝(23:59:59.999, 로컬 시간) Date. 잘못된 값이면 null.
  function parseYmdEndOfDay(s) {
    if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
    var p = s.split('-');
    var y = Number(p[0]), m = Number(p[1]), d = Number(p[2]);
    var dt = new Date(y, m - 1, d, 23, 59, 59, 999);
    if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
    return dt;
  }

  // ------------------------------------------------------------ 2. 상태
  var app = {
    mode: PREVIEW ? 'preview' : 'cloud',
    client: null,
    session: null,
    user: null,
    profile: null,
    view: 'loading',          // loading | landing | login | signup | confirm | pending | expired | suspended | app | noprofile | error | loaderror
    busy: false,
    refreshBusy: false,
    gateNotice: '',
    gateNoticeKind: '',
    pendingConfirmEmail: '',
    accountOpen: false
  };

  var sync = {
    started: false,
    uid: null,
    initialized: false,
    timer: null,
    retryTimer: null,
    savingNow: false,
    dirty: false,
    queued: false,
    lastUploadedJson: null,
    status: 'idle',           // idle | saving | saved | offline
    migration: null           // { siteCount, totalCount, fromArchive }
  };

  var admin = {
    open: false,
    loading: false,
    loaded: false,
    members: [],
    activity: {},             // user_id → { last_seen_at, visit_count } — 관리자 [회원 관리] 에서만 쓴다
    sort: 'joined',           // joined(가입순) | recent(최근 접속순)
    filter: 'all',
    query: '',
    error: '',
    busyId: null,
    msg: null,                // { uid, kind, text }
    stats: null,              // get_landing_stats() 결과 (관리자 [회원 관리] '방문자·이탈 통계' 카드)
    statsLoading: false,
    statsError: '',
    statsDays: 7,             // 1(오늘) | 7 | 30 | 0(전체)
    feedback: [],             // public.feedback 행 (관리자만 SELECT 가능)
    feedbackLoaded: false,
    feedbackLoading: false,
    feedbackError: '',
    feedbackFilter: 'new',    // new(새 건의) | all(전체)
    feedbackBusyId: null,
    feedbackMsg: null         // { id, kind, text }
  };

  // 접속 기록 전송 상태 (관리자 표시용 기록은 일반 회원 화면·상태에 절대 쓰지 않는다)
  var activity = { lastSentAt: 0 };

  // 친구 초대 상태 (가입 직후 자동 적용 1회 · 내 계정 초대 카드)
  var referral = { claiming: false, applying: false, accSeq: 0 };

  // 앱 내 불편·건의함 상태 (분류는 '불편' | '기능요청' | '기타')
  var feedback = { category: '불편', sending: false };

  // 익명 방문·온보딩 이탈 카운터 (관리자 [회원 관리] '방문자·이탈 통계' 카드에서만 본다)
  //  · 개인정보 없음: localStorage 'dobae_vid' 에 만든 랜덤 ID, 이벤트 이름, 유입 호스트명만 서버로 보낸다.
  var VISITOR_KEY = 'dobae_vid';
  var LP_EVENT_NAMES = ['landing_view', 'slide_2', 'slide_3', 'slide_4', 'slide_5', 'slide_6', 'slide_7', 'cta_signup', 'cta_login', 'cta_guide', 'demo_start'];
  var LP_STAT_PERIODS = [
    { key: 1, label: '오늘' },
    { key: 7, label: '7일' },
    { key: 30, label: '30일' },
    { key: 0, label: '전체' }
  ];
  // 온보딩 4장: 1장(landing_view) → 2장(slide_2) → 3장(slide_3) → 4장 시작(slide_7)
  //  · 4장(시작)은 예전 7장 시작 화면과 같은 이벤트(slide_7)를 써서 도달 이력이 이어진다.
  var LP_FUNNEL_STEPS = [
    { key: 'landing_view', label: '1장' },
    { key: 'slide_2', label: '2장(계산)' },
    { key: 'slide_3', label: '3장(정리)' },
    { key: 'slide_7', label: '4장(시작)' }
  ];
  // 슬라이드 인덱스(0=1장)별 도달 이벤트 — 1장은 landing_view, 4장(시작)은 slide_7
  var LP_SLIDE_EVENTS = ['landing_view', 'slide_2', 'slide_3', 'slide_7'];
  var visitorMemId = null;      // localStorage 를 못 쓰는 환경(시크릿·차단)에서 쓰는 메모리 임시 ID
  var landingSent = {};         // 페이지 로드당 같은 이벤트를 한 번만 보내기 위한 메모리 Set
  var lpStatsSeq = 0;           // 늦게 도착한 통계 응답을 버리기 위한 요청 번호

  // 체험 모드(가입 없이 가상 현장 '한빛 아파트' 둘러보기)
  //  · 실제 회원 데이터(localStorage 'dobae:*') · Supabase DB · 로그인 세션과 100% 격리한다.
  //  · 체험 중 index.html 의 dobae:* 읽기/쓰기는 demo.data(메모리 맵)로만 오가고, 나가면 바로 원래 데이터로 복원된다.
  var demo = {
    active: false,
    data: null,               // key → string (체험 중에만 쓰는 메모리 저장소)
    bannerEl: null,
    resizeHandler: null,
    toastTimer: null
  };
  var pendingLandingSlide = -1;   // 체험 종료 후 랜딩을 특정 장(0=1장, 3=4장 시작)에서 열기 위한 값

  // 가입 직후 1회 앱 설치 안내 팝업
  //  · 이메일 가입 직후(trigger 'signup') · 카카오/구글 OAuth 신규 가입 복귀(trigger 'init')
  //  · 가입 버튼을 누르는 순간 localStorage 에 표시(pending)를 남겨 OAuth 리다이렉트·이메일 인증을 건너뛰어도 살아남는다.
  //  · 사용자 ID 기준 완료 플래그(dobae_post_signup_install_seen_<uid>)로 딱 1번만 뜬다.
  var POST_SIGNUP_SEEN_PREFIX = 'dobae_post_signup_install_seen_';
  var POST_SIGNUP_PENDING_KEY = META_PREFIX + 'pendingSignup';
  var SIGNUP_FRESH_MS = 10 * 60 * 1000;               // profiles.created_at 이 이 시간 이내면 '신규 가입 직후'
  var PENDING_SIGNUP_TTL_MS = 24 * 60 * 60 * 1000;    // 이메일 인증 링크처럼 늦게 돌아와도 같은 가입 건이면 인식
  var SIGNUP_EVENT_TOLERANCE_MS = 5 * 60 * 1000;      // pending 시각과 profiles.created_at 이 같은 가입 건인지 허용 차이
  var postSignup = { checkedUid: null, trigger: '' };

  function postSignupSeen(uid) {
    return uid ? lsGet(POST_SIGNUP_SEEN_PREFIX + uid) === '1' : true;
  }
  function markPostSignupSeen(uid) {
    if (uid) lsSet(POST_SIGNUP_SEEN_PREFIX + uid, '1');
  }
  function markPendingSignup(via, provider) {
    try {
      lsSet(POST_SIGNUP_PENDING_KEY, JSON.stringify({ via: via || 'email', provider: provider || '', ts: Date.now() }));
    } catch (e) {}
  }
  function readPendingSignup() {
    var raw = lsGet(POST_SIGNUP_PENDING_KEY);
    if (!raw) return null;
    try {
      var o = JSON.parse(raw);
      if (!o || typeof o.ts !== 'number') { lsRemove(POST_SIGNUP_PENDING_KEY); return null; }
      if (Date.now() - o.ts > PENDING_SIGNUP_TTL_MS || o.ts - Date.now() > 60000) { lsRemove(POST_SIGNUP_PENDING_KEY); return null; }
      return o;
    } catch (e) { lsRemove(POST_SIGNUP_PENDING_KEY); return null; }
  }
  function clearPendingSignup() { lsRemove(POST_SIGNUP_PENDING_KEY); }
  function accountCreatedMs(profile) {
    var iso = (profile && profile.created_at) || (app.user && app.user.created_at) || '';
    var t = iso ? new Date(iso).getTime() : NaN;
    return isFinite(t) ? t : NaN;
  }
  // 신규 가입 직후에만 1회 설치 안내 팝업을 띄운다(체험 모드·standalone·이미 띄운 회원 제외).
  function maybeOfferPostSignupInstall(profile) {
    if (!profile || !app.user) return;
    var uid = profile.id || app.user.id;
    if (!uid) return;
    if (postSignup.checkedUid === uid) return;
    postSignup.checkedUid = uid;
    var trigger = postSignup.trigger || '';
    postSignup.trigger = '';
    if (demo.active) return;
    if (postSignupSeen(uid)) {
      clearPendingSignup();
      // 설치 팝업은 이미 본 신규 가입자(예: 튜토리얼 도중 새로고침) → 팝업 없이 튜토리얼부터 이어서(미완료일 때만)
      if (win.DobaeApp && typeof win.DobaeApp.startPostSignupTour === 'function') {
        try { win.DobaeApp.startPostSignupTour(uid); } catch (e) {}
      }
      return;
    }
    var pending = readPendingSignup();
    var createdMs = accountCreatedMs(profile);
    var age = isFinite(createdMs) ? (Date.now() - createdMs) : NaN;
    var fresh = isFinite(age) && age >= -SIGNUP_EVENT_TOLERANCE_MS && age <= SIGNUP_FRESH_MS;
    var sameSignupEvent = !!(pending && isFinite(createdMs) && Math.abs(createdMs - pending.ts) <= SIGNUP_EVENT_TOLERANCE_MS);
    clearPendingSignup();
    var isNewSignup = trigger === 'signup' || sameSignupEvent || (fresh && trigger === 'init');
    if (!isNewSignup) return;
    if (!win.DobaeApp || typeof win.DobaeApp.showPostSignupInstall !== 'function') return;
    var shown = false;
    try { shown = win.DobaeApp.showPostSignupInstall(uid); } catch (e) { shown = false; }
    if (shown) markPostSignupSeen(uid);
    // 설치 팝업이 뜨지 않는 신규 가입자(standalone 등)는 앱 진입 직후 바로 튜토리얼 1단계를 시작한다.
    // (설치 팝업이 뜬 경우에는 index.html 이 팝업이 닫히거나 설치 안내가 끝난 뒤 같은 함수를 부른다.)
    if (!shown && typeof win.DobaeApp.startPostSignupTour === 'function') {
      try { win.DobaeApp.startPostSignupTour(uid); } catch (e) {}
    }
  }

  // DOM 참조
  var gateEl = null, gateBody = null, gateBackBtn = null, bannerEl = null, refBonusEl = null, trialBannerEl = null, accountEl = null, adminEls = {};
  var lpCarCleanup = null;   // 랜딩 캐러셀(리사이즈 리스너·타이머) 정리 함수
  var headerEls = { syncBadge: null, adminBtn: null, accountBtn: null };
  var toastTimer = null;
  var payModalEl = null;        // 결제 안내 모달(시트) 루트
  var payReturnFocus = null;    // 모달을 닫은 뒤 초점을 돌려줄 버튼
  var payKeyHandler = null;     // Escape 닫기 핸들러
  var payToastTimer = null;
  var payCopyTimer = null;
  var paySelectedTier = '';   // 2.2.39: 요금 줄 시각적 선택 표시(기본 없음 — 실제 기간 선택은 그로블에서)
  var payEmailDraft = '';       // 이메일 없는 가입자가 결제 모달에서 입력한 이메일(세션 중 재오픈 시 마지막 값 유지)
  var payEmailSentFor = '';     // sentEmail 체크 — 같은 이메일로 연결 요청을 이미 전달한 경우 중복 전송 방지
  var payEmailSendingFor = '';  // 요청이 아직 끝나지 않은 이메일(연타 방지)

  // ------------------------------------------------------------ 3. DOM 헬퍼
  function $(id) { return doc.getElementById(id); }

  function mk(tag, className, text) {
    var n = doc.createElement(tag);
    if (className) n.className = className;
    if (text !== undefined && text !== null) n.textContent = String(text);
    return n;
  }
  function mkBtn(text, className, onClick, attrs) {
    var b = mk('button', className || 'btn-sub', text);
    b.type = 'button';
    if (attrs) {
      for (var k in attrs) {
        if (hasOwn(attrs, k)) b.setAttribute(k, attrs[k]);
      }
    }
    if (onClick) b.addEventListener('click', onClick);
    return b;
  }
  function mkField(labelText, inputEl, hintText) {
    var f = mk('div', 'field');
    var lab = mk('label', 'label', labelText);
    if (inputEl.id) lab.setAttribute('for', inputEl.id);
    f.appendChild(lab);
    f.appendChild(inputEl);
    if (hintText) f.appendChild(mk('p', 'hint', hintText));
    return f;
  }
  // 카카오톡 말풍선 심볼 (공식 가이드: 노란 배경 #FEE500 위 #191919 심볼)
  // 점 3개는 evenodd 구멍이라 버튼 배경색이 그대로 비쳐 보인다.
  function kakaoIcon(size) {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = doc.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'kakao-ic');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('width', String(size || 22));
    svg.setAttribute('height', String(size || 22));
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    var d = 'M12 3C6.9 3 2.8 6.35 2.8 10.5c0 2.6 1.65 4.9 4.25 6.3l-1.05 3.4c-.1.35.15.55.45.4 1.3-.65 2.55-1.55 3.35-2.1.7.12 1.43.2 2.2.2 5.1 0 9.2-3.35 9.2-7.5S17.1 3 12 3z';
    var dots = [[7.6, 10.6], [12, 10.6], [16.4, 10.6]];
    for (var i = 0; i < dots.length; i++) {
      var cx = dots[i][0], cy = dots[i][1], r = 1.15;
      d += 'M' + (cx - r) + ' ' + cy + 'a' + r + ' ' + r + ' 0 1 1 ' + (2 * r) + ' 0a' + r + ' ' + r + ' 0 1 1 ' + (-2 * r) + ' 0Z';
    }
    var path = doc.createElementNS(ns, 'path');
    path.setAttribute('fill', '#191919');
    path.setAttribute('fill-rule', 'evenodd');
    path.setAttribute('d', d);
    svg.appendChild(path);
    return svg;
  }
  // Google 공식 4색 'G' 로고 (48x48 뷰박스)
  function googleIcon(size) {
    var ns = 'http://www.w3.org/2000/svg';
    var svg = doc.createElementNS(ns, 'svg');
    svg.setAttribute('class', 'google-ic');
    svg.setAttribute('viewBox', '0 0 48 48');
    svg.setAttribute('width', String(size || 20));
    svg.setAttribute('height', String(size || 20));
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('focusable', 'false');
    var paths = [
      ['#EA4335', 'M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z'],
      ['#4285F4', 'M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z'],
      ['#FBBC05', 'M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z'],
      ['#34A853', 'M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z']
    ];
    for (var i = 0; i < paths.length; i++) {
      var p = doc.createElementNS(ns, 'path');
      p.setAttribute('fill', paths[i][0]);
      p.setAttribute('d', paths[i][1]);
      svg.appendChild(p);
    }
    return svg;
  }
  function readVal(id) {
    var el = $(id);
    return el ? String(el.value === undefined || el.value === null ? '' : el.value) : '';
  }
  function setBusy(btn, busy, busyText) {
    if (!btn) return;
    if (!btn.getAttribute('data-idle-text')) {
      btn.setAttribute('data-idle-text', btn.textContent || '');
    }
    btn.disabled = !!busy;
    btn.textContent = busy ? busyText : btn.getAttribute('data-idle-text');
  }
  function clearNode(n) { if (n) n.textContent = ''; }

  function showToast(text) {
    var t = $('appToast');
    if (!t) return;
    t.textContent = text;
    t.hidden = false;
    if (t.classList) t.classList.add('show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastTimer = null;
      if (t.classList) t.classList.remove('show');
      t.hidden = true;
    }, 2600);
  }

  // ------------------------------------------------------------ 4. 로컬 스냅샷 / 메타
  function normalizeKeys(raw) {
    var out = {};
    if (!isObject(raw)) return out;
    for (var k in raw) {
      if (!hasOwn(raw, k)) continue;
      if (typeof k !== 'string' || k.indexOf(LOCAL_PREFIX) !== 0) continue;
      if (typeof raw[k] !== 'string') continue;
      out[k] = raw[k];
    }
    return out;
  }
  function countKeys(keys) {
    var n = 0;
    for (var k in keys) if (hasOwn(keys, k)) n++;
    return n;
  }
  function countSiteKeys(keys) {
    var n = 0;
    for (var k in keys) {
      if (hasOwn(keys, k) && k.indexOf('dobae:site:') === 0 && keys[k]) n++;
    }
    return n;
  }
  // jsonb 는 키 순서를 보장하지 않으므로 정렬된 키 순서로 비교한다.
  function canonicalKeysJson(keys) {
    var sorted = Object.keys(normalizeKeys(keys)).sort();
    var ordered = {};
    for (var i = 0; i < sorted.length; i++) ordered[sorted[i]] = keys[sorted[i]];
    return JSON.stringify(ordered);
  }

  function listLocalAppKeys() {
    var out = [];
    try {
      var ls = win.localStorage;
      for (var i = 0; i < ls.length; i++) {
        var k = ls.key(i);
        if (k && k.indexOf(LOCAL_PREFIX) === 0) out.push(k);
      }
    } catch (e) {}
    return out;
  }
  function clearLocalAppKeys() {
    var keys = listLocalAppKeys();
    for (var i = 0; i < keys.length; i++) lsRemove(keys[i]);
  }
  function collectLocalSnapshot() {
    var keys = {};
    var list = listLocalAppKeys();
    for (var i = 0; i < list.length; i++) {
      var k = list[i];
      var v = lsGet(k);
      if (typeof v === 'string') keys[k] = v;
    }
    return {
      schema: 1,
      app: 'dobae-log',
      savedAt: new Date().toISOString(),
      keys: keys
    };
  }
  function reloadAppUi() {
    try {
      if (win.DobaeApp && typeof win.DobaeApp.reloadFromStorage === 'function') {
        win.DobaeApp.reloadFromStorage();
      }
    } catch (e) {}
  }
  // 서버 키를 로컬에 반영한다. 바뀐 게 있으면 앱 화면을 다시 그린다.
  function applySnapshotToLocal(serverKeys) {
    var clean = normalizeKeys(serverKeys);
    var cur = collectLocalSnapshot().keys;
    if (canonicalKeysJson(clean) === canonicalKeysJson(cur)) return false;
    clearLocalAppKeys();
    for (var k in clean) {
      if (hasOwn(clean, k)) lsSet(k, clean[k]);
    }
    reloadAppUi();
    return true;
  }

  function cachedProfileKey(uid) { return META_PREFIX + 'profile:' + uid; }
  function readCachedProfile(uid) {
    var raw = lsGet(cachedProfileKey(uid));
    if (!raw) return null;
    try {
      var p = JSON.parse(raw);
      return (p && typeof p === 'object' && p.id === uid) ? p : null;
    } catch (e) { return null; }
  }
  function writeCachedProfile(p) {
    if (p && p.id) lsSet(cachedProfileKey(p.id), JSON.stringify(p));
  }
  function removeCachedProfile(uid) { lsRemove(cachedProfileKey(uid)); }

  function skipKey(uid) { return META_PREFIX + 'skipMigrate:' + uid; }
  function wasMigrationSkipped(uid) { return lsGet(skipKey(uid)) === '1'; }
  function setMigrationSkipped(uid) { lsSet(skipKey(uid), '1'); }
  function clearMigrationSkipped(uid) { lsRemove(skipKey(uid)); }

  // 아직 클라우드에 올리지 못한 로컬 변경이 있다는 표시(오프라인 편집 보호용)
  function pendingKey(uid) { return META_PREFIX + 'pendingUpload:' + uid; }
  function hasPendingUpload(uid) { return lsGet(pendingKey(uid)) === '1'; }
  function markPendingUpload(uid) { if (uid) lsSet(pendingKey(uid), '1'); }
  function clearPendingUpload(uid) { if (uid) lsRemove(pendingKey(uid)); }

  function archiveKey(uid) { return META_PREFIX + 'archive:' + uid; }
  function readArchive(uid) {
    var raw = lsGet(archiveKey(uid));
    if (!raw) return null;
    try { return normalizeKeys(JSON.parse(raw)); } catch (e) { return null; }
  }
  function writeArchive(uid, keys) { lsSet(archiveKey(uid), JSON.stringify(keys)); }
  function clearArchive(uid) { lsRemove(archiveKey(uid)); }

  // ------------------------------------------------------------ 5. 스타일 주입
  function injectStyle() {
    if ($('dobaeCloudStyle')) return;
    var css = [
      'body.dobae-locked > .wrap, body.dobae-locked > .scrim { display: none !important; }',
      'body.dobae-modal-open { overflow: hidden; }',

      /* 게이트(로그인·승인대기·만료·중지) */
      '.auth-gate { position: fixed; inset: 0; z-index: 120; overflow-y: auto; background: var(--ground); padding: calc(28px + env(safe-area-inset-top)) calc(16px + env(safe-area-inset-right)) calc(28px + env(safe-area-inset-bottom)) calc(16px + env(safe-area-inset-left)); }',
      '.auth-gate-inner { min-height: 100%; display: flex; align-items: flex-start; justify-content: center; }',
      '.auth-card { width: 100%; max-width: 420px; margin: auto 0; background: var(--card); border-radius: 24px; padding: 22px 18px 20px; box-shadow: 0 12px 40px rgb(0 0 0 / .08); }',
      '.gate-topbar { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: -4px 0 6px; }',
      '.gate-back-top { display: inline-flex; align-items: center; min-height: 40px; padding: 0 12px 0 8px; border: 0; border-radius: 999px; background: var(--fill); color: var(--text); font-size: 13.5px; font-weight: 800; letter-spacing: -0.01em; white-space: nowrap; }',
      '.gate-back-top:active { transform: scale(.97); }',
      '.gate-guide-top { margin-left: auto; display: inline-flex; align-items: center; gap: 6px; min-height: 40px; padding: 0 14px; border-radius: 999px; background: var(--key); color: var(--on-key); font-size: 13px; font-weight: 700; text-decoration: none; white-space: nowrap; box-shadow: 0 2px 8px rgb(49 130 246 / .25); }',
      '.gate-guide-top::before { content: "?"; display: inline-flex; align-items: center; justify-content: center; width: 18px; height: 18px; border-radius: 50%; background: rgb(255 255 255 / .24); font-size: 12px; font-weight: 800; line-height: 1; }',
      '.gate-guide-top:active { transform: scale(.97); }',
      '.gate-brand { display: flex; align-items: center; gap: 11px; margin-bottom: 14px; }',
      '.gate-logo { width: 44px; height: 44px; flex: none; border-radius: 13px; background: #14181F; color: #FFFFFF; display: flex; align-items: center; justify-content: center; font-size: 19px; font-weight: 800; letter-spacing: -0.02em; }',
      '.gate-brand-text { min-width: 0; }',
      '.gate-appname { font-size: 17px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.25; }',
      '.gate-sub { margin-top: 2px; font-size: 12.5px; color: var(--quiet); }',
      '.gate-title { margin: 4px 0 6px; font-size: 22px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.3; }',
      '.gate-desc { margin: 0 0 6px; font-size: 14px; color: var(--quiet); line-height: 1.55; }',
      '.gate-tabs { display: grid; grid-template-columns: 1fr 1fr; gap: 5px; padding: 4px; margin: 6px 0 16px; border-radius: 13px; background: var(--fill); }',
      '.gate-tab { min-height: 42px; border: 0; border-radius: 10px; background: transparent; color: var(--quiet); font-size: 14px; font-weight: 600; }',
      '.gate-tab[aria-pressed="true"] { background: var(--card); color: var(--text); box-shadow: 0 1px 4px rgb(0 0 0 / .10); }',
      '.gate-info { margin: 12px 0 0; padding: 13px 14px; border-radius: 14px; background: var(--fill); font-size: 13.5px; line-height: 1.55; }',
      '.gate-info + .gate-info { margin-top: 8px; }',
      '.gate-info-k { display: block; font-size: 11.5px; font-weight: 600; color: var(--quiet); margin-bottom: 2px; }',
      '.gate-info-v { display: block; font-size: 14.5px; font-weight: 700; word-break: break-all; }',
      '.gate-info-p { margin: 0; color: var(--quiet); }',
      '.gate-actions { display: grid; gap: 8px; margin-top: 16px; }',
      '.gate-actions .btn-sub { box-shadow: inset 0 0 0 1px rgb(127 127 127 / .18); }',
      /* 만료·잠금 화면 고대비 연장(결제) 버튼 */
      '.gate-pay-box { margin-top: 16px; }',
      '.gate-pay { display: flex; align-items: center; justify-content: center; width: 100%; box-sizing: border-box; min-height: 58px; padding: 12px 14px; border-radius: 14px; background: #1B64DA; color: #FFFFFF; font-size: 15.5px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.35; text-align: center; text-decoration: none; box-shadow: 0 4px 14px rgb(27 100 218 / .35); }',
      '.gate-pay:hover { background: #1552B8; }',
      '.gate-pay:active { transform: scale(.98); }',
      '.gate-pay:focus-visible { outline: 3px solid var(--key); outline-offset: 2px; }',
      '.gate-pay-hint { margin: 8px 2px 0; font-size: 13px; font-weight: 700; line-height: 1.45; text-align: center; color: var(--amber); }',
      '.gate-msg { margin-top: 12px; }',
      /* 만료 화면 — 보관 안심 문구 + 3단 가격 한눈 요약 */
      '.gate-exp-safe { display: flex; align-items: flex-start; gap: 8px; margin: 12px 0 0; padding: 11px 13px; border-radius: 14px; background: rgb(14 138 95 / .10); color: #0B4F35; box-shadow: inset 0 0 0 1px rgb(14 138 95 / .22); font-size: 13.5px; font-weight: 700; line-height: 1.45; word-break: keep-all; }',
      '@media (prefers-color-scheme: dark) { .gate-exp-safe { background: rgb(16 185 129 / .14); color: #A7F3D0; box-shadow: inset 0 0 0 1px rgb(110 231 183 / .24); } }',
      '.gate-exp-safe-ic { flex: none; font-size: 14px; line-height: 1.4; }',
      '.gate-exp-safe-t { flex: 1 1 auto; min-width: 0; }',
      '.gate-exp-price { margin: 12px 0 0; padding: 11px 12px 10px; border-radius: 14px; background: var(--fill); box-shadow: inset 0 0 0 1px var(--line); }',
      '.gate-exp-price-k { margin: 0 0 7px; font-size: 11.5px; font-weight: 700; color: var(--quiet); line-height: 1.3; }',
      '.gate-exp-tiers { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }',
      '.gate-exp-tier { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; min-width: 0; min-height: 50px; padding: 6px 3px; border-radius: 11px; background: var(--card); box-shadow: inset 0 0 0 1px var(--line); text-align: center; }',
      '.gate-exp-tier.is-best { background: #EAF2FF; box-shadow: inset 0 0 0 1.5px #1B64DA; }',
      '@media (prefers-color-scheme: dark) { .gate-exp-tier.is-best { background: rgb(49 130 246 / .18); box-shadow: inset 0 0 0 1.5px #3182F6; } }',
      '.gate-exp-tier-t { display: block; font-size: 11.5px; font-weight: 700; color: var(--quiet); line-height: 1.25; white-space: nowrap; }',
      '.gate-exp-tier.is-best .gate-exp-tier-t { color: #174EA6; }',
      '@media (prefers-color-scheme: dark) { .gate-exp-tier.is-best .gate-exp-tier-t { color: #A9CBFF; } }',
      '.gate-exp-tier-p { display: block; font-size: 13.5px; font-weight: 800; letter-spacing: -0.03em; color: var(--text); line-height: 1.25; white-space: nowrap; font-variant-numeric: tabular-nums; }',
      '.gate-exp-save { margin: 7px 0 0; text-align: center; font-size: 12px; font-weight: 800; letter-spacing: -0.01em; color: #0B6B47; line-height: 1.35; }',
      '@media (prefers-color-scheme: dark) { .gate-exp-save { color: #6EE7B7; } }',
      /* 카카오 1초 로그인 버튼 + 구글 계속하기 버튼 + '또는 이메일로 계속하기' 구분선 */
      '.gate-social-block { margin: 2px 0 14px; }',
      '.gate-kakao-btn { width: 100%; min-height: 54px; padding: 10px 14px; display: flex; align-items: center; justify-content: center; gap: 8px; border: 0; border-radius: 14px; background: #FEE500; color: #191919; font-size: 16px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.3; text-align: center; box-shadow: 0 4px 12px rgb(180 140 0 / .20); }',
      '.gate-kakao-btn:hover { background: #F6DC00; }',
      '.gate-kakao-btn:active { transform: scale(.98); }',
      '.gate-kakao-btn[disabled] { opacity: .6; }',
      '.gate-kakao-btn:focus-visible { outline: 3px solid var(--key); outline-offset: 2px; }',
      '.kakao-ic { flex: none; display: block; }',
      '.gate-kakao-btn .kakao-ic { width: 22px; height: 22px; }',
      /* Google로 계속하기 — 흰 배경 #fff · 연한 회색 테두리 #dadce0 · 진한 회색 글자 #1f1f1f */
      '.gate-google-btn { width: 100%; min-height: 52px; margin-top: 8px; padding: 10px 14px; display: flex; align-items: center; justify-content: center; gap: 8px; border: 0; border-radius: 14px; background: #FFFFFF; color: #1F1F1F; font-size: 15.5px; font-weight: 700; letter-spacing: -0.02em; line-height: 1.3; text-align: center; box-shadow: inset 0 0 0 1px #DADCE0, 0 2px 6px rgb(15 23 42 / .06); }',
      '.gate-google-btn:hover { background: #F8F9FA; }',
      '.gate-google-btn:active { transform: scale(.98); }',
      '.gate-google-btn[disabled] { opacity: .6; }',
      '.gate-google-btn:focus-visible { outline: 3px solid var(--key); outline-offset: 2px; }',
      '.google-ic { flex: none; display: block; }',
      '.gate-google-btn .google-ic { width: 20px; height: 20px; }',
      '.gate-or { display: flex; align-items: center; gap: 10px; margin: 12px 0 0; color: var(--quiet); font-size: 12.5px; font-weight: 700; line-height: 1.3; white-space: nowrap; }',
      '.gate-or::before, .gate-or::after { content: ""; flex: 1 1 0; height: 1px; background: var(--line); }',
      '.gate-preview { margin-top: 16px; padding: 12px 13px; border-radius: 14px; background: var(--fill); }',
      '.gate-preview-title { font-size: 12px; font-weight: 700; color: var(--amber); }',
      '.gate-preview-text { margin: 4px 0 0; font-size: 12px; color: var(--quiet); line-height: 1.5; }',
      '.gate-preview-chips { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }',
      '.gate-preview-chips .chip { min-height: 36px; padding: 0 11px; font-size: 12.5px; }',
      '.gate-center { text-align: center; padding: 14px 0 4px; }',
      /* 로그인·회원가입 카드 하단 약관 링크 */
      '.gate-legal { margin-top: 16px; padding-top: 12px; border-top: 1px solid var(--line); text-align: center; }',
      '.gate-legal-links { display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 0 6px; margin: 0; font-size: 12.5px; font-weight: 600; line-height: 1.5; }',
      '.gate-legal-links a { display: inline-flex; align-items: center; min-height: 36px; padding: 0 3px; color: var(--quiet); text-decoration: none; }',
      '.gate-legal-links a:hover { color: var(--text); text-decoration: underline; text-underline-offset: 3px; }',
      '.gate-legal-links a.gate-guide-link { color: var(--key); font-weight: 800; }',
      '.gate-legal-sep { color: var(--faint); }',
      '.gate-legal-op { margin: 2px 0 0; font-size: 11.5px; color: var(--faint); line-height: 1.5; }',

      /* 동기화 배지 */
      '.sync-badge { min-height: 28px; display: inline-flex; align-items: center; gap: 5px; padding: 0 10px; border-radius: 999px; font-size: 11.5px; font-weight: 700; white-space: nowrap; }',
      '.sync-badge::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }',
      '.sync-badge.saved { background: rgb(22 163 74 / .13); color: var(--green); }',
      '.sync-badge.saving { background: rgb(180 83 9 / .13); color: var(--amber); }',
      '.sync-badge.offline { background: rgb(200 40 29 / .13); color: var(--red); }',
      '.cloud-banner { margin-bottom: 12px; }',

      /* 체험·이용 만료 예고 배너 (D-10 ~ D-0) — 차분한 블루(일반) / 따뜻한 앰버(임박) */
      '.trial-banner { display: flex; align-items: center; flex-wrap: wrap; gap: 6px; box-sizing: border-box; margin: 0 0 12px; padding: 7px 7px 7px 12px; border-radius: 16px; font-size: 13px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.35; word-break: keep-all; }',
      '.trial-banner[hidden] { display: none; }',
      '.trial-banner.is-calm { background: linear-gradient(120deg, #EEF3FA 0%, #E8F1FE 100%); color: #1E3A5F; box-shadow: inset 0 0 0 1.5px rgb(49 130 246 / .22), 0 2px 10px rgb(16 24 40 / .05); }',
      '.trial-banner.is-urgent { background: linear-gradient(120deg, #FFF4E0 0%, #FFE8C7 100%); color: #7A3E06; box-shadow: inset 0 0 0 1.5px rgb(240 150 60 / .42), 0 2px 10px rgb(16 24 40 / .06); }',
      '@media (prefers-color-scheme: dark) { .trial-banner.is-calm { background: linear-gradient(120deg, #1E2B45 0%, #16233A 100%); color: #C7DCFA; box-shadow: inset 0 0 0 1.5px rgb(73 144 255 / .32); } .trial-banner.is-urgent { background: linear-gradient(120deg, #3A2A12 0%, #2C2114 100%); color: #FFD9A8; box-shadow: inset 0 0 0 1.5px rgb(240 150 60 / .40); } }',
      '.trial-banner-text { flex: 1 1 auto; min-width: 70px; }',
      '.trial-banner-btn { flex: none; min-height: 44px; padding: 0 10px; border: 0; border-radius: 11px; background: #1B64DA; color: #FFFFFF; font-size: 12.5px; font-weight: 800; letter-spacing: -0.02em; white-space: nowrap; font-family: inherit; cursor: pointer; box-shadow: 0 2px 8px rgb(27 100 218 / .24); }',
      '.trial-banner-check { flex: none; min-height: 44px; padding: 0 9px; border: 0; border-radius: 11px; background: var(--card); color: #1E3A5F; font-size: 12px; font-weight: 800; letter-spacing: -0.02em; white-space: nowrap; font-family: inherit; cursor: pointer; box-shadow: inset 0 0 0 1.5px rgb(27 100 218 / .40); }',
      '@media (prefers-color-scheme: dark) { .trial-banner-check { background: rgb(255 255 255 / .08); color: #C7DCFA; box-shadow: inset 0 0 0 1.5px rgb(138 180 255 / .50); } }',
      '.trial-banner-check:active { transform: scale(.97); }',
      '.trial-banner-check:focus-visible { outline: 3px solid var(--key); outline-offset: 2px; }',
      '.trial-banner.is-urgent .trial-banner-btn { background: #9A4A0B; box-shadow: 0 2px 8px rgb(154 74 11 / .26); }',
      '@media (prefers-color-scheme: dark) { .trial-banner.is-urgent .trial-banner-btn { background: #FBBF24; color: #1F1300; } }',
      '.trial-banner-btn:active { transform: scale(.97); }',
      '.trial-banner-btn:focus-visible { outline: 3px solid var(--key); outline-offset: 2px; }',
      '.trial-banner-close { flex: none; width: 44px; height: 44px; padding: 0; border: 0; border-radius: 50%; background: transparent; color: inherit; font-size: 20px; font-weight: 700; line-height: 1; opacity: .75; font-family: inherit; cursor: pointer; }',
      '.trial-banner-close:active { opacity: 1; transform: scale(.94); }',
      '.trial-banner-close:focus-visible { outline: 3px solid var(--key); outline-offset: 2px; }',

      /* 모달(내 계정) */
      '.dobae-modal { position: fixed; inset: 0; z-index: 110; display: flex; align-items: flex-end; justify-content: center; background: rgb(0 0 0 / .45); }',
      '.dobae-modal-card { width: 100%; max-width: 480px; max-height: 88vh; overflow-y: auto; background: var(--card); border-radius: 22px 22px 0 0; padding: 18px 16px calc(18px + env(safe-area-inset-bottom)); }',
      '.dobae-modal-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-bottom: 10px; }',
      '.dobae-modal-head h3 { margin: 0; font-size: 17px; font-weight: 800; letter-spacing: -0.02em; }',
      '.acc-line { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 12px; font-size: 13.5px; color: var(--quiet); }',
      '.acc-email { color: var(--text); font-weight: 600; word-break: break-all; }',
      '.acc-actions { display: grid; gap: 8px; margin-top: 14px; }',
      '.acc-actions .btn-sub { box-shadow: inset 0 0 0 1px rgb(127 127 127 / .18); }',
      '.acc-renew-box { margin: 4px 0 6px; }',
      '.acc-renew { display: inline-flex; align-items: center; justify-content: center; min-height: 44px; padding: 0 14px; border-radius: 12px; background: #1B64DA; color: #FFFFFF; font-size: 13.5px; font-weight: 700; text-decoration: none; }',
      '.acc-renew:hover { background: #1552B8; }',
      '.acc-renew:active { transform: scale(.98); }',
      '.acc-renew-hint { margin: 6px 0 0; font-size: 12px; color: var(--quiet); line-height: 1.45; }',
      '.acc-renew-price { margin: 4px 0 0; font-size: 12px; font-weight: 700; color: var(--text); line-height: 1.45; }',
      /* 내 계정 — 이용 만료일 옆 남은 일수 배지 (D-N / 평생 이용) */
      '.acc-exp-line { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }',
      '.acc-exp-badge { display: inline-flex; align-items: center; min-height: 22px; padding: 1px 8px; border-radius: 999px; background: var(--fill-2); color: var(--quiet); font-size: 11.5px; font-weight: 800; letter-spacing: -0.01em; line-height: 1.3; white-space: nowrap; font-variant-numeric: tabular-nums; }',
      '.acc-exp-badge.is-soon { background: rgb(49 130 246 / .14); color: #174EA6; }',
      '@media (prefers-color-scheme: dark) { .acc-exp-badge.is-soon { background: rgb(73 144 255 / .20); color: #A9CBFF; } }',
      '.acc-exp-badge.is-urgent { background: rgb(240 150 60 / .20); color: #9A4A0B; }',
      '@media (prefers-color-scheme: dark) { .acc-exp-badge.is-urgent { background: rgb(255 176 102 / .18); color: #FFD3A3; } }',
      '.acc-exp-badge.is-lifetime { background: rgb(14 138 95 / .13); color: #0B6B47; }',
      '@media (prefers-color-scheme: dark) { .acc-exp-badge.is-lifetime { background: rgb(110 231 183 / .16); color: #6EE7B7; } }',
      /* 결제 안내 모달(시트) — 큰 글씨 · 작은 화면에서도 CTA 고정 */
      '.pay-modal { position: fixed; inset: 0; z-index: 130; display: flex; align-items: flex-end; justify-content: center; background: rgb(0 0 0 / .52); }',
      '.pay-sheet { width: 100%; max-width: 480px; max-height: 94vh; max-height: 94dvh; display: flex; flex-direction: column; background: var(--card); border-radius: 22px 22px 0 0; overflow: hidden; box-shadow: 0 -10px 40px rgb(0 0 0 / .25); }',
      '.pay-sheet:focus { outline: none; }',
      '.pay-scroll { flex: 1 1 auto; min-height: 0; overflow-y: auto; -webkit-overflow-scrolling: touch; padding: 16px 16px 8px; }',
      '.pay-head { margin-bottom: 10px; }',
      '.pay-title { margin: 0; font-size: 20px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.3; color: var(--text); }',
      '.pay-sub { margin: 4px 0 0; font-size: 13px; font-weight: 700; color: var(--quiet); line-height: 1.4; }',
      '.pay-tiers { display: grid; gap: 7px; }',
      '.pay-tier { display: flex; align-items: center; justify-content: space-between; gap: 10px; width: 100%; box-sizing: border-box; min-height: 54px; padding: 8px 12px; border: 0; border-radius: 14px; background: var(--fill); color: var(--text); text-align: left; font-family: inherit; cursor: pointer; box-shadow: inset 0 0 0 1.5px transparent; }',
      '.pay-tier:active { transform: scale(.99); }',
      '.pay-tier[aria-pressed="true"] { background: #EAF2FF; box-shadow: inset 0 0 0 2px #1B64DA; }',
      '@media (prefers-color-scheme: dark) { .pay-tier[aria-pressed="true"] { background: rgb(49 130 246 / .18); box-shadow: inset 0 0 0 2px #3182F6; } }',
      '.pay-tier:focus-visible { outline: 3px solid var(--key); outline-offset: 2px; }',
      '.pay-tier-l { display: flex; flex-direction: column; align-items: flex-start; gap: 2px; min-width: 0; }',
      '.pay-tier-term { font-size: 16px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.25; }',
      '.pay-tier-sub { font-size: 12.5px; font-weight: 600; color: var(--quiet); line-height: 1.3; }',
      '.pay-tier-price { flex: none; font-size: 19px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.2; font-variant-numeric: tabular-nums; color: var(--text); }',
      '.pay-tier-badge { display: inline-block; margin: 1px 0; padding: 2px 8px; border-radius: 999px; background: #E3F6EC; color: #0B6B47; font-size: 11.5px; font-weight: 800; line-height: 1.35; white-space: nowrap; }',
      '@media (prefers-color-scheme: dark) { .pay-tier-badge { background: rgb(16 185 129 / .22); color: #6EE7B7; } }',
      '.pay-tier-note { margin: 7px 2px 0; font-size: 12.5px; font-weight: 600; color: var(--quiet); line-height: 1.4; }',
      '.pay-email-box { margin-top: 10px; padding: 11px 12px; border-radius: 14px; background: var(--fill); box-shadow: inset 0 0 0 1.5px rgb(27 100 218 / .28); }',
      '.pay-email-box.is-missing { box-shadow: inset 0 0 0 1.5px rgb(180 83 9 / .40); }',
      '.pay-email-k { font-size: 12px; font-weight: 700; color: var(--quiet); line-height: 1.3; }',
      '.pay-email-row { display: flex; align-items: center; gap: 8px; margin-top: 4px; }',
      '.pay-email-addr { flex: 1 1 auto; min-width: 0; font-size: 18px; font-weight: 800; letter-spacing: -0.01em; color: var(--text); line-height: 1.3; word-break: break-all; }',
      '.pay-copy { flex: none; min-height: 44px; padding: 0 12px; border: 0; border-radius: 12px; background: #1B64DA; color: #FFFFFF; font-size: 14px; font-weight: 800; white-space: nowrap; font-family: inherit; cursor: pointer; }',
      '.pay-copy:active { transform: scale(.97); }',
      '.pay-copy.is-done { background: #0E8A5F; }',
      '.pay-copy:focus-visible { outline: 3px solid var(--key); outline-offset: 2px; }',
      '.pay-email-label { display: block; font-size: 14px; font-weight: 800; color: var(--text); line-height: 1.35; }',
      '.pay-email-input { display: block; width: 100%; box-sizing: border-box; min-height: 48px; margin-top: 6px; padding: 10px 12px; border: 0; border-radius: 12px; background: var(--card); color: var(--text); font-family: inherit; font-size: 17px; font-weight: 700; line-height: 1.3; box-shadow: inset 0 0 0 1.5px rgb(180 83 9 / .45); }',
      '.pay-email-input::placeholder { color: #64748B; font-weight: 600; opacity: 1; }',
      '.pay-email-input:focus { outline: 3px solid var(--key); outline-offset: 1px; }',
      '.pay-email-box.is-invalid .pay-email-input { box-shadow: inset 0 0 0 2px #B42318; }',
      '@media (prefers-color-scheme: dark) { .pay-email-input { box-shadow: inset 0 0 0 1.5px rgb(251 191 36 / .50); } .pay-email-input::placeholder { color: #A2ACBC; } .pay-email-box.is-invalid .pay-email-input { box-shadow: inset 0 0 0 2px #FF7B7B; } }',
      '.pay-email-help { margin: 6px 0 0; font-size: 13px; font-weight: 600; color: #475569; line-height: 1.45; word-break: keep-all; }',
      '@media (prefers-color-scheme: dark) { .pay-email-help { color: #A2ACBC; } }',
      '.pay-email-err { margin: 6px 0 0; font-size: 13.5px; font-weight: 800; color: #B42318; line-height: 1.4; word-break: keep-all; }',
      '@media (prefers-color-scheme: dark) { .pay-email-err { color: #FF7B7B; } }',
      '.pay-email-status { margin: 6px 0 0; font-size: 13.5px; font-weight: 800; color: #0B6B47; line-height: 1.4; word-break: keep-all; }',
      '@media (prefers-color-scheme: dark) { .pay-email-status { color: #6EE7B7; } }',
      '.pay-email-mail { margin: 8px 0 0; font-size: 12.5px; font-weight: 700; color: #475569; line-height: 1.45; word-break: keep-all; }',
      '@media (prefers-color-scheme: dark) { .pay-email-mail { color: #A2ACBC; } }',
      '.pay-email-mail a { color: var(--key-strong); font-weight: 800; text-decoration: underline; text-underline-offset: 2px; word-break: break-all; }',
      '@media (prefers-color-scheme: dark) { .pay-email-mail a { color: #8AB4FF; } }',
      '.pay-steps { list-style: none; margin: 10px 0 0; padding: 0; display: grid; gap: 5px; }',
      '.pay-step { display: flex; align-items: flex-start; gap: 8px; font-size: 14px; font-weight: 600; color: var(--text); line-height: 1.4; word-break: keep-all; }',
      '.pay-step-n { flex: none; display: inline-flex; align-items: center; justify-content: center; width: 22px; height: 22px; border-radius: 50%; background: #1B64DA; color: #FFFFFF; font-size: 11.5px; font-weight: 800; line-height: 1; }',
      '.pay-step-t { flex: 1 1 auto; min-width: 0; }',
      '.pay-step-t b { font-weight: 800; }',
      '.pay-step-em { color: #1B64DA; }',
      '@media (prefers-color-scheme: dark) { .pay-step-em { color: #8AB4FF; } }',
      '.pay-foot { position: relative; flex: none; padding: 10px 16px calc(12px + env(safe-area-inset-bottom)); background: var(--card); border-top: 1px solid var(--line); }',
      '.pay-cta { display: flex; align-items: center; justify-content: center; width: 100%; box-sizing: border-box; min-height: 56px; padding: 10px 12px; border-radius: 14px; background: #1B64DA; color: #FFFFFF; font-size: 16px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.3; text-align: center; text-decoration: none; box-shadow: 0 4px 14px rgb(27 100 218 / .35); word-break: keep-all; }',
      '.pay-pick-hint { margin: 0 0 7px; padding: 8px 10px; border-radius: 12px; background: #FFF4E0; color: #7A3E06; font-size: 13px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.35; text-align: center; word-break: keep-all; box-shadow: inset 0 0 0 1.5px rgb(240 150 60 / .42); }',
      '@media (prefers-color-scheme: dark) { .pay-pick-hint { background: #3A2A12; color: #FFD9A8; box-shadow: inset 0 0 0 1.5px rgb(240 150 60 / .40); } }',
      '.pay-pick-hint.is-strong { background: #EAF2FF; color: #0B3A78; box-shadow: inset 0 0 0 1.5px rgb(27 100 218 / .40); }',
      '@media (prefers-color-scheme: dark) { .pay-pick-hint.is-strong { background: #16253F; color: #C7DCFA; box-shadow: inset 0 0 0 1.5px rgb(73 144 255 / .45); } }',
      '.pay-cta:hover { background: #1552B8; }',
      '.pay-cta:active { transform: scale(.98); }',
      '.pay-cta:focus-visible { outline: 3px solid var(--key); outline-offset: 2px; }',
      '.pay-transfer { margin: 8px 2px 0; font-size: 12.5px; font-weight: 600; color: var(--quiet); line-height: 1.45; text-align: center; word-break: keep-all; }',
      '.pay-transfer a { color: var(--key-strong); font-weight: 800; text-decoration: underline; text-underline-offset: 2px; word-break: break-all; }',
      '@media (prefers-color-scheme: dark) { .pay-transfer a { color: #8AB4FF; } }',
      '.pay-close { display: flex; align-items: center; justify-content: center; width: 100%; min-height: 46px; margin-top: 7px; padding: 0 12px; border: 0; border-radius: 14px; background: var(--fill); color: var(--text); font-size: 15px; font-weight: 800; font-family: inherit; cursor: pointer; }',
      '.pay-close:active { transform: scale(.98); }',
      '.pay-close:focus-visible { outline: 3px solid var(--key); outline-offset: 2px; }',
      '.pay-toast { position: absolute; left: 16px; right: 16px; bottom: calc(100% + 6px); margin: 0 auto; max-width: 400px; padding: 11px 14px; border-radius: 13px; background: #0F172A; color: #FFFFFF; font-size: 14px; font-weight: 800; line-height: 1.4; text-align: center; box-shadow: 0 8px 24px rgb(0 0 0 / .28); opacity: 0; transform: translateY(6px); transition: opacity .16s ease, transform .16s ease; pointer-events: none; }',
      '.pay-toast.show { opacity: 1; transform: translateY(0); }',
      /* 내 계정 — 🎁 친구 초대 카드 */
      '.acc-ref { margin: 12px 0 4px; padding: 14px 13px 12px; border-radius: 18px; background: linear-gradient(150deg, #E3F6EC 0%, #E8F1FE 100%); box-shadow: inset 0 0 0 1px rgb(14 138 95 / .22), 0 2px 10px rgb(16 24 40 / .05); text-align: left; word-break: keep-all; }',
      '@media (prefers-color-scheme: dark) { .acc-ref { background: linear-gradient(150deg, #123326 0%, #1E2B45 100%); box-shadow: inset 0 0 0 1px rgb(110 231 183 / .22); } }',
      '.acc-ref-head { display: flex; align-items: center; gap: 7px; margin-bottom: 10px; }',
      '.acc-ref-ic { flex: none; font-size: 18px; line-height: 1; }',
      '.acc-ref-title { margin: 0; font-size: 15px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.3; color: #0B4F35; }',
      '@media (prefers-color-scheme: dark) { .acc-ref-title { color: #A7F3D0; } }',
      '.acc-ref-loading, .acc-ref-err { margin: 4px 0 0; font-size: 12.5px; color: var(--quiet); line-height: 1.45; }',
      '.acc-ref-err { color: var(--red); }',
      '.acc-ref-code-box { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 10px 13px; border-radius: 14px; background: var(--card); box-shadow: inset 0 0 0 1.5px rgb(14 138 95 / .30), 0 2px 8px rgb(16 24 40 / .05); }',
      '.acc-ref-code-label { flex: none; font-size: 12px; font-weight: 700; color: var(--quiet); }',
      '.acc-ref-code { font-size: 24px; font-weight: 800; letter-spacing: .12em; line-height: 1.15; color: #0B4F35; font-variant-numeric: tabular-nums; word-break: break-all; }',
      '@media (prefers-color-scheme: dark) { .acc-ref-code { color: #A7F3D0; } }',
      '.acc-ref-stat { margin: 8px 2px 0; font-size: 13px; font-weight: 700; color: var(--text); line-height: 1.4; }',
      '.acc-ref-btns { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; margin-top: 10px; }',
      '.acc-ref-btn { min-height: 46px; padding: 8px 10px; border: 0; border-radius: 13px; background: var(--card); color: #0B4F35; font-size: 13.5px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.25; box-shadow: inset 0 0 0 1.5px rgb(14 138 95 / .35); }',
      '@media (prefers-color-scheme: dark) { .acc-ref-btn { color: #A7F3D0; box-shadow: inset 0 0 0 1.5px rgb(110 231 183 / .35); } }',
      '.acc-ref-btn.primary { background: #0E8A5F; color: #FFFFFF; box-shadow: 0 3px 10px rgb(14 138 95 / .28); }',
      '.acc-ref-btn:active { transform: scale(.98); }',
      '.acc-ref-btn[disabled] { opacity: .55; }',
      '.acc-ref-msg { margin: 8px 2px 0; font-size: 12.5px; font-weight: 700; line-height: 1.45; }',
      '.acc-ref-msg:empty { display: none; }',
      '.acc-ref-msg.ok { color: #0B6B47; }',
      '.acc-ref-msg.err { color: var(--red); }',
      '@media (prefers-color-scheme: dark) { .acc-ref-msg.ok { color: #6EE7B7; } }',
      '.acc-ref-manual { display: flex; align-items: center; gap: 6px; margin-top: 10px; padding-top: 10px; border-top: 1px dashed rgb(14 138 95 / .28); }',
      '.acc-ref-manual .input { min-height: 44px; padding: 8px 11px; font-size: 14px; flex: 1 1 auto; min-width: 0; letter-spacing: .04em; text-transform: uppercase; }',
      '.acc-ref-manual .input::placeholder { letter-spacing: -0.01em; text-transform: none; }',
      '.acc-ref-apply { flex: none; min-height: 44px; padding: 0 16px; border: 0; border-radius: 12px; background: #0E8A5F; color: #FFFFFF; font-size: 13.5px; font-weight: 800; white-space: nowrap; }',
      '.acc-ref-apply[disabled] { opacity: .55; }',
      '.acc-ref-hint { margin: 6px 2px 0; font-size: 11.5px; color: var(--quiet); line-height: 1.4; }',
      /* 내 계정 — 💬 불편한 점 · 기능 요청 (앱 내 건의함) */
      '.acc-fb { margin: 12px 0 4px; padding: 14px 13px 12px; border-radius: 18px; background: var(--fill); box-shadow: inset 0 0 0 1px var(--line); text-align: left; word-break: keep-all; }',
      '.acc-fb-head { display: flex; align-items: center; gap: 7px; margin-bottom: 9px; }',
      '.acc-fb-ic { flex: none; font-size: 18px; line-height: 1; }',
      '.acc-fb-title { margin: 0; font-size: 15px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.3; color: var(--text); }',
      '.acc-fb-chips { display: flex; gap: 6px; flex-wrap: wrap; margin-bottom: 8px; }',
      '.acc-fb-chip { min-height: 38px; padding: 0 13px; border: 0; border-radius: 999px; background: var(--card); color: var(--quiet); font-size: 13px; font-weight: 700; letter-spacing: -0.01em; box-shadow: inset 0 0 0 1px var(--line); }',
      '.acc-fb-chip[aria-pressed="true"] { background: #1B64DA; color: #FFFFFF; box-shadow: 0 2px 8px rgb(27 100 218 / .24); }',
      '.acc-fb-chip:active { transform: scale(.98); }',
      '.acc-fb-input { display: block; width: 100%; box-sizing: border-box; min-height: 88px; padding: 10px 12px; border: 0; border-radius: 13px; background: var(--card); color: var(--text); font-size: 14px; line-height: 1.45; font-family: inherit; resize: vertical; box-shadow: inset 0 0 0 1.5px var(--line); }',
      '.acc-fb-input:focus { outline: none; box-shadow: inset 0 0 0 2px #1B64DA; }',
      '.acc-fb-input::placeholder { color: var(--faint); }',
      '.acc-fb-foot { display: flex; align-items: center; justify-content: space-between; gap: 8px; margin-top: 8px; }',
      '.acc-fb-count { font-size: 11.5px; font-weight: 600; color: var(--faint); font-variant-numeric: tabular-nums; }',
      '.acc-fb-send { flex: none; min-height: 44px; padding: 0 20px; border: 0; border-radius: 12px; background: #1B64DA; color: #FFFFFF; font-size: 14px; font-weight: 800; letter-spacing: -0.01em; white-space: nowrap; box-shadow: 0 3px 10px rgb(27 100 218 / .24); }',
      '.acc-fb-send:active { transform: scale(.98); }',
      '.acc-fb-send[disabled] { opacity: .55; }',
      '.acc-fb-msg { margin: 8px 2px 0; font-size: 12.5px; font-weight: 700; line-height: 1.45; }',
      '.acc-fb-msg:empty { display: none; }',
      '.acc-fb-msg.ok { color: #0B6B47; }',
      '.acc-fb-msg.err { color: var(--red); }',
      '@media (prefers-color-scheme: dark) { .acc-fb-msg.ok { color: #6EE7B7; } }',

      /* 관리자 화면 */
      '.admin-screen { position: fixed; inset: 0; z-index: 115; overflow-y: auto; background: var(--ground); padding: calc(14px + env(safe-area-inset-top)) calc(14px + env(safe-area-inset-right)) calc(30px + env(safe-area-inset-bottom)) calc(14px + env(safe-area-inset-left)); }',
      '.admin-wrap { max-width: 860px; margin: 0 auto; }',
      '.admin-head { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 10px; }',
      '.admin-head h2 { margin: 0 auto 0 0; font-size: 19px; font-weight: 800; letter-spacing: -0.02em; }',
      '.adm-count { font-size: 12.5px; color: var(--quiet); margin-right: 4px; }',
      '.adm-search { margin-bottom: 8px; }',
      '.adm-filters { margin-bottom: 4px; }',
      '.adm-filters .chip { min-height: 40px; font-size: 13.5px; padding: 0 13px; }',
      '.adm-sorts { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin: 6px 0 2px; }',
      '.adm-sorts-label { font-size: 12px; font-weight: 600; color: var(--faint); }',
      '.adm-sorts .chip { min-height: 34px; padding: 0 12px; font-size: 12.5px; }',
      '.adm-msg { margin: 8px 0 0; }',
      '.adm-card { margin-top: 10px; padding: 14px; border-radius: 18px; background: var(--card); }',
      '.adm-card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px; }',
      '.adm-name { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; font-size: 15.5px; font-weight: 700; min-width: 0; }',
      '.adm-role { font-size: 11px; font-weight: 700; padding: 2px 7px; border-radius: 999px; background: var(--key); color: var(--on-key); }',
      '.adm-me { background: var(--fill); color: var(--text); }',
      '.adm-badge { flex: none; font-size: 11.5px; font-weight: 700; padding: 4px 9px; border-radius: 999px; white-space: nowrap; }',
      '.adm-badge.active { background: rgb(22 163 74 / .14); color: var(--green); }',
      '.adm-badge.pending { background: rgb(180 83 9 / .14); color: var(--amber); }',
      '.adm-badge.ended { background: rgb(200 40 29 / .14); color: var(--red); }',
      /* 2.2.36: 신규 유입 전환율 요약 + 회원 배지 (profiles + user_activity 만 사용 — user_app_state 는 열람하지 않는다) */
      '.adm-conv { margin: 2px 2px 8px; padding: 9px 12px; border-radius: 12px; background: var(--fill); font-size: 12.5px; font-weight: 700; line-height: 1.5; color: var(--text); word-break: keep-all; }',
      '.adm-badges { flex: none; display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 4px; max-width: 64%; }',
      '.adm-tag { flex: none; font-size: 11px; font-weight: 800; padding: 3px 8px; border-radius: 999px; white-space: nowrap; }',
      '.adm-tag.is-noemail { background: rgb(180 83 9 / .14); color: var(--amber); }',
      '.adm-tag.is-life { background: rgb(14 138 95 / .14); color: #0B6B47; }',
      '@media (prefers-color-scheme: dark) { .adm-tag.is-life { color: #6EE7B7; } }',
      '.adm-tag.dday.is-day { background: var(--fill); color: #475569; }',
      '@media (prefers-color-scheme: dark) { .adm-tag.dday.is-day { color: #CBD5E1; } }',
      '.adm-tag.dday.is-soon { background: rgb(49 130 246 / .14); color: #174EA6; }',
      '@media (prefers-color-scheme: dark) { .adm-tag.dday.is-soon { color: #8AB4FF; } }',
      '.adm-tag.dday.is-urgent { background: rgb(200 40 29 / .13); color: var(--red); }',
      '.adm-ref-chip { flex: none; font-size: 11px; font-weight: 800; padding: 2px 8px; border-radius: 999px; background: rgb(14 138 95 / .13); color: #0B6B47; white-space: nowrap; }',
      '@media (prefers-color-scheme: dark) { .adm-ref-chip { color: #6EE7B7; } }',
      '.adm-line { margin-top: 4px; font-size: 13px; line-height: 1.45; }',
      '.adm-k { display: inline-block; min-width: 48px; margin-right: 6px; color: var(--faint); }',
      '.adm-v { color: var(--text); word-break: break-all; }',
      '.adm-k-act { min-width: 58px; }',
      '.adm-none { color: var(--faint); }',
      '.adm-quick { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 11px; }',
      '.adm-qbtn { min-height: 40px; padding: 0 12px; border: 0; border-radius: 11px; background: var(--fill); color: var(--text); font-size: 13px; font-weight: 600; white-space: nowrap; }',
      '.adm-qbtn.danger { color: var(--red); }',
      '.adm-qbtn[disabled] { opacity: .45; }',
      '.adm-row { display: flex; align-items: center; gap: 6px; margin-top: 8px; }',
      '.adm-row .input { min-height: 42px; padding: 8px 11px; font-size: 14px; flex: 1 1 auto; min-width: 0; }',
      '.adm-mini { flex: none; min-height: 42px; padding: 0 12px; border: 0; border-radius: 11px; background: var(--key); color: var(--on-key); font-size: 13px; font-weight: 600; white-space: nowrap; }',
      '.adm-mini[disabled] { opacity: .45; }',
      '.adm-card-msg { margin-top: 8px; }',
      '.adm-empty { margin: 18px 0 0; padding: 26px 8px; text-align: center; font-size: 14px; color: var(--quiet); }',

      /* 관리자 — 방문자·이탈 통계 카드 (관리자 화면 전용) */
      '.adm-stats { margin: 2px 0 12px; padding: 14px; border-radius: 18px; background: var(--card); box-shadow: inset 0 0 0 1px var(--line); }',
      '.adm-stats-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-bottom: 10px; }',
      '.adm-stats-title { margin: 0; font-size: 15px; font-weight: 800; letter-spacing: -0.02em; }',
      '.adm-stats-today { margin-left: 6px; font-size: 12px; font-weight: 700; color: var(--key); }',
      '.adm-stats-periods { display: flex; gap: 3px; padding: 3px; border-radius: 11px; background: var(--fill); }',
      '.adm-pchip { min-height: 34px; padding: 0 11px; border: 0; border-radius: 8px; background: transparent; color: var(--quiet); font-size: 12.5px; font-weight: 700; }',
      '.adm-pchip[aria-pressed="true"] { background: var(--card); color: var(--text); box-shadow: 0 1px 4px rgb(0 0 0 / .10); }',
      '.adm-stats-summary { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 0; font-size: 13px; color: var(--quiet); }',
      '.adm-sstat { white-space: nowrap; }',
      '.adm-sstat:not(:last-child)::after { content: "·"; color: var(--faint); font-weight: 700; margin: 0 6px; }',
      '.adm-stats-summary b { color: var(--text); font-size: 15px; font-weight: 800; margin: 0 1px; }',
      '.adm-stats-msg { margin: 6px 0 0; font-size: 12.5px; color: var(--quiet); }',
      '.adm-stats-msg.err { color: var(--red); }',
      '.adm-funnel { display: grid; gap: 6px; margin-top: 12px; }',
      '.adm-frow { display: grid; grid-template-columns: 72px 1fr 78px; align-items: center; gap: 8px; font-size: 12px; }',
      '.adm-flabel { color: var(--quiet); font-weight: 700; white-space: nowrap; }',
      '.adm-frow.is-first .adm-flabel { color: var(--text); }',
      '.adm-ftrack { height: 10px; border-radius: 999px; background: var(--fill); overflow: hidden; }',
      '.adm-fbar { display: block; height: 100%; border-radius: 999px; background: var(--key); }',
      '.adm-frow.is-first .adm-fbar { background: var(--text); }',
      '.adm-fval { text-align: right; color: var(--text); font-weight: 700; white-space: nowrap; font-variant-numeric: tabular-nums; }',
      '.adm-fval small { color: var(--quiet); font-weight: 600; margin-left: 4px; }',
      '.adm-refs { margin: 12px 0 0; padding-top: 10px; border-top: 1px solid var(--line); font-size: 12.5px; color: var(--quiet); line-height: 1.55; }',
      '.adm-refs b { color: var(--text); font-weight: 700; }',
      '.adm-refs-label { font-weight: 700; color: var(--faint); margin-right: 6px; }',
      '.adm-stats-note { margin: 6px 0 0; font-size: 11.5px; color: var(--faint); }',
      '.adm-notrack { display: flex; align-items: center; gap: 8px; margin: 10px 0 0; padding-top: 10px; border-top: 1px solid var(--line); font-size: 12px; color: var(--quiet); }',
      '.adm-notrack-label { font-weight: 700; }',
      '.adm-notrack-btn { min-height: 32px; min-width: 54px; padding: 0 12px; border: 0; border-radius: 999px; background: var(--fill); color: var(--quiet); font-size: 12px; font-weight: 800; letter-spacing: .02em; }',
      '.adm-notrack-btn.on { background: var(--key); color: var(--on-key); }',

      /* 관리자 — 받은 건의 카드 (관리자 화면 전용) */
      '.adm-fb { margin: 2px 0 12px; padding: 14px; border-radius: 18px; background: var(--card); box-shadow: inset 0 0 0 1px var(--line); }',
      '.adm-fb-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; margin-bottom: 4px; }',
      '.adm-fb-titlewrap { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }',
      '.adm-fb-title { margin: 0; font-size: 15px; font-weight: 800; letter-spacing: -0.02em; }',
      '.adm-fb-badge { display: inline-flex; align-items: center; min-height: 24px; padding: 2px 9px; border-radius: 999px; background: rgb(200 40 29 / .13); color: var(--red); font-size: 12px; font-weight: 800; white-space: nowrap; }',
      '.adm-fb-badge.zero { background: var(--fill); color: var(--quiet); }',
      '.adm-fb-filters { display: flex; gap: 3px; padding: 3px; border-radius: 11px; background: var(--fill); }',
      '.adm-fb-msg { margin: 6px 0 0; font-size: 12.5px; font-weight: 600; color: var(--quiet); }',
      '.adm-fb-msg.ok { color: #0B6B47; }',
      '.adm-fb-msg.err { color: var(--red); }',
      '@media (prefers-color-scheme: dark) { .adm-fb-msg.ok { color: #6EE7B7; } }',
      '.adm-fb-empty { margin: 10px 0 2px; padding: 18px 8px; text-align: center; font-size: 13px; color: var(--quiet); }',
      '.adm-fb-card { margin-top: 9px; padding: 12px 12px 11px; border-radius: 14px; background: var(--fill); }',
      '.adm-fb-card.done { opacity: .8; }',
      '.adm-fb-top { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin-bottom: 5px; }',
      '.adm-fb-cat { flex: none; font-size: 11.5px; font-weight: 800; padding: 3px 9px; border-radius: 999px; white-space: nowrap; background: rgb(27 100 218 / .13); color: #174EA6; }',
      '@media (prefers-color-scheme: dark) { .adm-fb-cat { color: #A9CBFF; } }',
      '.adm-fb-cat.cat-incon { background: rgb(240 150 60 / .18); color: #9A4A0B; }',
      '@media (prefers-color-scheme: dark) { .adm-fb-cat.cat-incon { color: #FFD3A3; } }',
      '.adm-fb-cat.cat-feature { background: rgb(14 138 95 / .14); color: #0B6B47; }',
      '@media (prefers-color-scheme: dark) { .adm-fb-cat.cat-feature { color: #6EE7B7; } }',
      '.adm-fb-cat.cat-etc { background: var(--card); color: var(--quiet); }',
      '.adm-fb-state { flex: none; font-size: 11px; font-weight: 800; padding: 3px 8px; border-radius: 999px; white-space: nowrap; background: rgb(200 40 29 / .13); color: var(--red); }',
      '.adm-fb-state.done { background: rgb(22 163 74 / .14); color: var(--green); }',
      '.adm-fb-who { font-size: 12.5px; font-weight: 700; color: var(--text); word-break: break-all; }',
      '.adm-fb-time { margin-top: 2px; font-size: 11.5px; color: var(--faint); }',
      '.adm-fb-body { margin: 7px 0 0; font-size: 13.5px; line-height: 1.5; color: var(--text); white-space: pre-wrap; word-break: break-word; overflow-wrap: anywhere; }',
      '.adm-fb-foot { display: flex; align-items: center; justify-content: flex-end; gap: 8px; margin-top: 9px; }',
      '.adm-fb-act { min-height: 40px; padding: 0 14px; border: 0; border-radius: 11px; background: #1B64DA; color: #FFFFFF; font-size: 13px; font-weight: 800; white-space: nowrap; }',
      '.adm-fb-act.reopen { background: var(--card); color: var(--text); box-shadow: inset 0 0 0 1px var(--line); }',
      '.adm-fb-act[disabled] { opacity: .45; }',

      /* 비로그인 첫 화면 — 풀스크린(100dvh) 가로 스와이프 온보딩 4장 */
      '.auth-gate.is-landing { padding: 0; overflow: hidden; }',
      '.auth-gate.is-landing .auth-gate-inner { align-items: stretch; justify-content: center; height: 100%; min-height: 0; }',
      '.auth-gate.is-landing .auth-card { width: 100%; max-width: 480px; height: 100%; margin: 0 auto; padding: 0; background: var(--ground); border-radius: 0; box-shadow: none; display: flex; flex-direction: column; overflow: hidden; }',
      '.auth-gate.is-landing .gate-topbar, .auth-gate.is-landing .gate-legal { display: none; }',
      '.auth-gate.is-landing .auth-body { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; }',
      '.auth-gate { --lp-cta: #1B64DA; --lp-cta-hover: #1552B8; --lp-on-cta: #FFFFFF; --lp-soft: #E8F1FE; --lp-soft-ink: #174EA6; --lp-free-bg: #E3F6EC; --lp-free-ink: #0B6B47; --lp-warm-bg: #FFF1DC; --lp-warm-ink: #9A4A0B; --lp-warm-border: rgb(240 150 60 / .30); --lp-ink-2: #3B4A5F; --lp-border: rgb(15 23 42 / .12); --lp-dot: rgb(15 23 42 / .20); --lp-hero-bg: linear-gradient(150deg, #FFF0D9 0%, #FFF8EE 40%, #EAF2FF 100%); --lp-hero-border: rgb(240 150 60 / .22); --lp-chip-bg: rgb(255 255 255 / .80); --lp-phone-a: #2A313E; --lp-phone-b: #0F131A; --lp-shadow: 0 1px 2px rgb(16 24 40 / .04), 0 10px 28px rgb(16 24 40 / .06); }',
      '@media (prefers-color-scheme: dark) {',
      '  .auth-gate { --lp-cta: #2F7DF6; --lp-cta-hover: #4B90FF; --lp-on-cta: #FFFFFF; --lp-soft: #1E2B45; --lp-soft-ink: #A9CBFF; --lp-free-bg: #123326; --lp-free-ink: #6EE7B7; --lp-warm-bg: rgb(255 176 102 / .14); --lp-warm-ink: #FFD3A3; --lp-warm-border: rgb(255 176 102 / .28); --lp-ink-2: #C3CDDC; --lp-border: rgb(255 255 255 / .14); --lp-dot: rgb(255 255 255 / .26); --lp-hero-bg: linear-gradient(150deg, #2B2117 0%, #1C2230 55%, #16253D 100%); --lp-hero-border: rgb(255 255 255 / .10); --lp-chip-bg: rgb(255 255 255 / .08); --lp-phone-a: #323B4B; --lp-phone-b: #0B0E14; --lp-shadow: 0 1px 0 rgb(255 255 255 / .03) inset, 0 10px 28px rgb(0 0 0 / .28); }',
      '}',
      '.lp { position: relative; flex: 1 1 auto; min-height: 0; height: 100%; display: flex; flex-direction: column; background: var(--ground); color: var(--text); font-size: 16px; line-height: 1.45; word-break: keep-all; overflow-wrap: break-word; overflow: hidden; }',
      /* 상단 고정 헤더 (얇게 56px) */
      '.lp-head { flex: none; height: calc(56px + env(safe-area-inset-top)); padding: env(safe-area-inset-top) calc(14px + env(safe-area-inset-right)) 0 calc(14px + env(safe-area-inset-left)); box-sizing: border-box; display: flex; align-items: center; justify-content: space-between; gap: 8px; background: var(--ground); }',
      '.lp-brand { display: flex; align-items: center; gap: 8px; min-width: 0; }',
      '.lp-logo { width: 30px; height: 30px; flex: none; border-radius: 9px; display: block; box-shadow: 0 2px 6px rgb(0 0 0 / .16); }',
      '.lp-appname { font-size: 15.5px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.2; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }',
      '.lp-head-actions { flex: none; display: flex; align-items: center; gap: 2px; }',
      '.lp-head-start { min-height: 40px; padding: 0 11px; border: 0; border-radius: 999px; background: #0E8A5F; color: #FFFFFF; font-size: 13px; font-weight: 800; letter-spacing: -0.01em; white-space: nowrap; box-shadow: 0 4px 12px rgb(14 138 95 / .24); }',
      '.lp-head-start:active { transform: scale(.97); }',
      '.lp-head-login { min-height: 40px; padding: 0 12px; border: 0; border-radius: 999px; background: var(--lp-soft); color: var(--lp-soft-ink); font-size: 13.5px; font-weight: 800; letter-spacing: -0.01em; white-space: nowrap; }',
      '.lp-head-login:active { transform: scale(.97); }',
      '.lp-head-guide { display: inline-flex; align-items: center; gap: 4px; min-height: 40px; padding: 0 6px; border-radius: 10px; color: var(--lp-ink-2); font-size: 13px; font-weight: 700; text-decoration: none; white-space: nowrap; }',
      '.lp-head-guide::before { content: "?"; display: inline-flex; align-items: center; justify-content: center; width: 17px; height: 17px; border-radius: 50%; background: var(--fill); font-size: 11px; font-weight: 800; line-height: 1; }',
      /* 알림 토스트 */
      '.lp-notice { position: absolute; left: 16px; right: 16px; top: calc(62px + env(safe-area-inset-top)); z-index: 6; margin: 0; padding: 10px 13px; border-radius: 14px; background: var(--card); box-shadow: 0 8px 24px rgb(15 23 42 / .14), inset 0 0 0 1px var(--lp-border); font-size: 13px; font-weight: 700; line-height: 1.4; text-align: center; pointer-events: none; }',
      '.lp-notice.err { color: var(--red); }',
      '.lp-notice.ok { color: var(--green); }',
      /* 가로 스와이프 온보딩 뷰포트 */
      '.lp-view { flex: 1 1 auto; min-height: 0; display: flex; align-items: stretch; overflow-x: auto; overflow-y: hidden; scroll-snap-type: x mandatory; -webkit-overflow-scrolling: touch; overscroll-behavior-x: contain; scrollbar-width: none; -ms-overflow-style: none; }',
      '.lp-view::-webkit-scrollbar { display: none; }',
      '.lp-slide { flex: 0 0 100%; width: 100%; min-width: 0; height: 100%; box-sizing: border-box; padding: 4px calc(14px + env(safe-area-inset-right)) 10px calc(14px + env(safe-area-inset-left)); scroll-snap-align: start; scroll-snap-stop: always; overflow: hidden; display: flex; flex-direction: column; }',
      '.lp-card { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; border-radius: 26px; overflow: hidden; box-shadow: var(--lp-shadow), inset 0 0 0 1px var(--lp-border); }',
      /* 1장 히어로 */
      '.lp-hero { position: relative; justify-content: center; background: var(--lp-hero-bg); padding: 18px 17px 16px; box-shadow: var(--lp-shadow), inset 0 0 0 1px var(--lp-hero-border); }',
      '.lp-hero::before { content: ""; position: absolute; right: -46px; top: -58px; width: 176px; height: 176px; border-radius: 50%; background: radial-gradient(circle, rgb(255 164 76 / .30) 0%, rgb(255 164 76 / 0) 70%); pointer-events: none; }',
      '.lp-hero::after { content: ""; position: absolute; left: -50px; bottom: -70px; width: 190px; height: 190px; border-radius: 50%; background: radial-gradient(circle, rgb(49 130 246 / .16) 0%, rgb(49 130 246 / 0) 70%); pointer-events: none; }',
      '.lp-hero > * { position: relative; z-index: 1; }',
      '.lp-label { display: inline-flex; align-self: flex-start; align-items: center; gap: 5px; min-height: 28px; padding: 3px 11px 3px 8px; border-radius: 999px; background: var(--lp-warm-bg); color: var(--lp-warm-ink); box-shadow: inset 0 0 0 1px var(--lp-warm-border); font-size: 12.5px; font-weight: 800; letter-spacing: -0.01em; line-height: 1.25; }',
      '.lp-label-ic { font-size: 14px; line-height: 1; }',
      '.lp-title { margin: 10px 0 7px; font-size: clamp(25px, 7.4vw, 31px); font-weight: 800; letter-spacing: -0.035em; line-height: 1.24; }',
      '.lp-sub { margin: 0 0 12px; font-size: 14.5px; font-weight: 600; line-height: 1.5; color: var(--lp-ink-2); }',
      '.lp-chips { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 12px; }',
      '.lp-chip { display: inline-flex; align-items: center; gap: 4px; min-height: 30px; padding: 3px 10px; border-radius: 999px; background: var(--lp-chip-bg); color: var(--text); box-shadow: inset 0 0 0 1px var(--lp-border); font-size: 12.5px; font-weight: 800; letter-spacing: -0.01em; line-height: 1.3; white-space: nowrap; }',
      '.lp-compare { padding: 12px 13px 11px; border-radius: 18px; background: var(--card); box-shadow: var(--lp-shadow), inset 0 0 0 1px var(--lp-border); }',
      '.lp-compare-title { margin: 0 0 7px; font-size: 14.5px; font-weight: 800; letter-spacing: -0.02em; color: var(--lp-ink-2); }',
      '.lp-compare-list { list-style: none; margin: 0; padding: 0; display: grid; gap: 6px; }',
      '.lp-compare-list li { display: flex; align-items: flex-start; gap: 8px; font-size: 13.5px; font-weight: 600; line-height: 1.42; }',
      '.lp-cmp-ic { flex: none; width: 26px; height: 26px; margin-top: -1px; border-radius: 9px; background: var(--fill); display: inline-flex; align-items: center; justify-content: center; font-size: 14px; line-height: 1; }',
      '.lp-cmp-txt { min-width: 0; }',
      '.lp-cmp-old { color: var(--quiet); }',
      '.lp-cmp-arrow { color: var(--faint); font-weight: 800; padding: 0 2px; }',
      '.lp-cmp-new { color: var(--lp-soft-ink); font-weight: 800; }',
      '.lp-hint { margin: 13px 0 0; text-align: center; font-size: 13.5px; font-weight: 800; letter-spacing: -0.01em; color: var(--lp-soft-ink); }',
      /* 2장(현장 계산)·3장(돈·사람 정리) 기능 카드 */
      '.lp-slide[data-i="1"] { --lp-acc: #EE7B1A; }',
      '.lp-slide[data-i="2"] { --lp-acc: #2E7CF0; }',
      '.lp-slide[data-i="3"] { --lp-acc: #0E9F6E; }',
      '.lp-feat { background: var(--card); padding: 15px 15px 8px; }',
      '.lp-f-head { flex: none; display: flex; align-items: center; gap: 9px; }',
      '.lp-num { flex: none; min-width: 42px; height: 32px; padding: 0 7px; border-radius: 12px; background: var(--lp-acc, var(--lp-cta)); color: #FFFFFF; display: inline-flex; align-items: center; justify-content: center; font-size: 14.5px; font-weight: 800; letter-spacing: .02em; line-height: 1; box-shadow: 0 4px 10px rgb(15 23 42 / .14); }',
      '.lp-f-title { margin: 0; font-size: 19.5px; font-weight: 800; letter-spacing: -0.025em; line-height: 1.28; }',
      '.lp-desc { flex: none; margin: 9px 0 0; font-size: 14.5px; font-weight: 600; line-height: 1.48; color: var(--lp-ink-2); }',
      '.lp-desc b { color: var(--text); font-weight: 800; }',
      '.lp-points { flex: none; list-style: none; margin: 8px 0 0; padding: 0; display: grid; gap: 4px; }',
      '.lp-points li { position: relative; padding-left: 16px; font-size: 13px; font-weight: 600; line-height: 1.42; color: var(--text); }',
      '.lp-points li::before { content: ""; position: absolute; left: 3px; top: .55em; width: 6px; height: 6px; border-radius: 50%; background: var(--lp-acc, var(--lp-cta)); }',
      '.lp-points b { font-weight: 800; }',
      '.lp-shot { flex: 1 1 auto; min-height: 0; margin: 8px 0 0; padding: 0; display: flex; align-items: flex-end; justify-content: center; overflow: hidden; }',
      '.lp-phone { flex: none; padding: 6px; border-radius: 24px; background: linear-gradient(180deg, var(--lp-phone-a), var(--lp-phone-b)); box-shadow: 0 10px 22px rgb(15 23 42 / .18), inset 0 0 0 1px rgb(255 255 255 / .07); display: flex; align-items: center; justify-content: center; }',
      '.lp-phone img { display: block; width: auto; height: auto; max-width: 100%; border-radius: 18px; background: var(--fill); }',
      '.lp-disclaimer { flex: none; margin: 6px 0 0; text-align: center; font-size: 11.5px; font-weight: 600; color: var(--quiet); line-height: 1.4; }',
      /* 2장·3장 — 두 기능을 화면 사진 + 설명 한 줄씩으로 묶은 콤보 카드 */
      '.lp-combo { padding: 15px 15px 8px; }',
      '.lp-rows { flex: 1 1 auto; min-height: 0; display: flex; flex-direction: column; gap: 8px; margin-top: 8px; }',
      '.lp-row { flex: 1 1 0; min-height: 0; display: flex; align-items: center; gap: 11px; }',
      '.lp-row .lp-shot { flex: 0 0 54%; width: 54%; height: 100%; min-height: 0; margin: 0; padding: 0; border: 0; background: transparent; box-sizing: border-box; display: flex; align-items: center; justify-content: center; overflow: hidden; cursor: zoom-in; -webkit-tap-highlight-color: transparent; }',
      '.lp-row .lp-shot:active .lp-phone { transform: scale(.98); }',
      '.lp-item-txt { flex: 1 1 auto; min-width: 0; }',
      '.lp-item-title { margin: 0; font-size: 16px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.3; color: var(--text); }',
      '.lp-item-desc { margin: 5px 0 0; font-size: 14px; font-weight: 600; line-height: 1.45; color: var(--lp-ink-2); }',
      '.lp-item-desc b { color: var(--text); font-weight: 800; }',
      '.lp-item-extra { display: inline-block; margin: 7px 0 0; padding: 4px 8px; border-radius: 9px; background: var(--fill); color: var(--lp-acc, var(--lp-cta)); font-size: 12.5px; font-weight: 800; line-height: 1.35; }',
      '.lp-expense { flex: none; display: flex; align-items: flex-start; gap: 8px; margin-top: 8px; padding: 9px 11px; border-radius: 14px; background: var(--lp-free-bg); color: var(--lp-free-ink); box-shadow: inset 0 0 0 1px rgb(14 138 95 / .20); font-size: 13.5px; font-weight: 700; line-height: 1.42; word-break: keep-all; }',
      '.lp-expense b { font-weight: 800; }',
      '.lp-exp-ic { flex: none; font-size: 15px; line-height: 1.3; }',
      '.lp-exp-txt { min-width: 0; }',
      /* 기능 화면 크게 보기 모달 */
      '.lp-zoom-modal { position: fixed; inset: 0; z-index: 120; display: flex; align-items: center; justify-content: center; padding: calc(14px + env(safe-area-inset-top)) calc(12px + env(safe-area-inset-right)) calc(14px + env(safe-area-inset-bottom)) calc(12px + env(safe-area-inset-left)); box-sizing: border-box; background: rgb(6 10 18 / .96); }',
      '.lp-zoom-inner { width: 100%; max-width: 560px; height: 100%; max-height: 100%; display: flex; flex-direction: column; gap: 8px; }',
      '.lp-zoom-bar { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 8px; color: #FFFFFF; }',
      '.lp-zoom-title { margin: 0; min-width: 0; font-size: 15px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.3; }',
      '.lp-zoom-close { flex: none; min-height: 44px; padding: 0 16px; border: 0; border-radius: 999px; background: #FFFFFF; color: #111827; font-size: 14px; font-weight: 800; white-space: nowrap; }',
      '.lp-zoom-close:active { transform: scale(.97); }',
      '.lp-zoom-body { flex: 1 1 auto; min-height: 0; display: flex; align-items: center; justify-content: center; overflow: hidden; }',
      '.lp-zoom-body img { display: block; width: auto; height: auto; max-width: 100%; max-height: 100%; object-fit: contain; border-radius: 16px; background: #FFFFFF; box-shadow: 0 16px 40px rgb(0 0 0 / .35); }',
      '.lp-shot:focus-visible { outline: 3px solid var(--key); outline-offset: 2px; border-radius: 24px; }',
      '.lp-zoom-close:focus-visible { outline: 3px solid #2F7DF6; outline-offset: 2px; }',
      '@media (max-height: 800px) {',
      '  .lp-combo { padding: 12px 13px 6px; }',
      '  .lp-combo .lp-desc { margin-top: 7px; font-size: 14px; }',
      '  .lp-rows { gap: 6px; margin-top: 6px; }',
      '  .lp-row { gap: 10px; }',
      '  .lp-row .lp-shot { flex-basis: 52%; width: 52%; }',
      '  .lp-item-title { font-size: 15px; }',
      '  .lp-item-desc { margin-top: 4px; font-size: 13.5px; }',
      '  .lp-item-extra { margin-top: 5px; padding: 3px 7px; font-size: 12px; }',
      '  .lp-expense { margin-top: 6px; padding: 7px 10px; font-size: 13px; }',
      '  .lp-combo .lp-disclaimer { margin-top: 4px; font-size: 11px; }',
      '}',
      /* 4장 시작 화면 */
      '.lp-start { background: var(--card); padding: 20px 18px 10px; justify-content: center; text-align: center; }',
      '.lp-final-title { margin: 0 0 6px; font-size: 22px; font-weight: 800; letter-spacing: -0.025em; line-height: 1.3; }',
      '.lp-start-lead { flex: none; margin: 0 0 11px; font-size: 13px; font-weight: 800; letter-spacing: -0.01em; color: var(--lp-free-ink); line-height: 1.4; }',
      '.lp-plan { display: grid; gap: 7px; margin: 0 0 10px; text-align: left; }',
      '.lp-plan-row { display: flex; align-items: center; gap: 10px; padding: 10px 11px; border-radius: 14px; background: var(--fill); }',
      '.lp-plan-row.free { background: var(--lp-free-bg); }',
      '.lp-plan-row.paid { background: var(--lp-soft); }',
      '.lp-plan-tag { flex: none; min-width: 42px; min-height: 26px; padding: 2px 9px; border-radius: 999px; background: #0E8A5F; color: #FFFFFF; display: inline-flex; align-items: center; justify-content: center; font-size: 12px; font-weight: 800; letter-spacing: -0.01em; line-height: 1.2; }',
      '.lp-plan-row.paid .lp-plan-tag { background: #1B64DA; }',
      '.lp-plan-main { display: flex; flex-wrap: wrap; align-items: baseline; gap: 1px 7px; min-width: 0; }',
      '.lp-plan-main b { font-size: 15.5px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.35; }',
      '.lp-plan-main span { font-size: 12.5px; font-weight: 700; color: var(--lp-ink-2); }',
      '.lp-tiers { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 6px; }',
      '.lp-tier { min-width: 0; padding: 6px 4px 5px; border-radius: 13px; background: var(--lp-soft); text-align: center; line-height: 1.2; }',
      '.lp-tier.best { background: var(--lp-soft); box-shadow: inset 0 0 0 1.6px var(--lp-cta); }',
      '.lp-tier-top { display: flex; align-items: center; justify-content: center; gap: 3px; min-height: 17px; }',
      '.lp-tier-term { font-size: 12px; font-weight: 800; letter-spacing: -0.02em; color: var(--lp-soft-ink); }',
      '.lp-tier-badge { flex: none; padding: 1px 4px; border-radius: 999px; background: #1B64DA; color: #FFFFFF; font-size: 9.5px; font-weight: 800; letter-spacing: -0.02em; white-space: nowrap; }',
      '.lp-tier-price { margin-top: 1px; font-size: 14px; font-weight: 800; letter-spacing: -0.03em; color: var(--text); white-space: nowrap; font-variant-numeric: tabular-nums; }',
      '.lp-tier-month { margin-top: 1px; font-size: 10px; font-weight: 700; letter-spacing: -0.01em; color: var(--lp-ink-2); white-space: nowrap; }',
      '.lp-tier-save { display: block; width: fit-content; margin: 3px auto 0; padding: 1px 5px; border-radius: 999px; background: #DCFCE7; color: #0B6B47; font-size: 10px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.3; white-space: nowrap; font-variant-numeric: tabular-nums; }',
      '@media (prefers-color-scheme: dark) { .lp-tier-save { background: rgb(16 185 129 / .22); color: #6EE7B7; } }',
      '.lp-tier-note { margin: -4px 0 7px; font-size: 11.5px; font-weight: 700; color: var(--lp-ink-2); line-height: 1.35; }',
      '.lp-price-line { margin: 2px 0 8px; font-size: 12.5px; font-weight: 800; color: #1B3A66; letter-spacing: -0.01em; line-height: 1.4; text-align: center; word-break: keep-all; }',
      '@media (prefers-color-scheme: dark) { .lp-price-line { color: #C7DCFA; } }',
      '.lp-assure { margin: 0 0 12px; padding: 9px 10px; border-radius: 12px; background: var(--fill); font-size: 12.5px; font-weight: 600; color: var(--lp-ink-2); line-height: 1.45; }',
      '.lp-cta { flex: none; width: 100%; min-height: 58px; padding: 11px 14px; display: flex; align-items: center; justify-content: center; gap: 6px; border: 0; border-radius: 17px; background: var(--lp-cta); color: var(--lp-on-cta); font-size: 18px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.3; text-align: center; box-shadow: 0 8px 20px rgb(27 100 218 / .28); }',
      '.lp-cta:hover { background: var(--lp-cta-hover); }',
      '.lp-cta:active { transform: scale(.98); }',
      '.lp-secondary { flex: none; width: 100%; min-height: 48px; margin-top: 8px; padding: 9px 12px; display: flex; align-items: center; justify-content: center; gap: 6px; border: 0; border-radius: 14px; background: var(--card); color: var(--text); font-size: 14.5px; font-weight: 800; letter-spacing: -0.01em; line-height: 1.3; text-align: center; box-shadow: inset 0 0 0 1.5px var(--lp-border); }',
      '.lp-secondary:active { transform: scale(.98); }',
      /* 카카오로 1초 시작하기 — 카카오 공식 노란색(#FEE500) 1순위 버튼 */
      '.lp-kakao { flex: none; width: 100%; min-height: 58px; padding: 11px 14px; display: flex; align-items: center; justify-content: center; gap: 8px; border: 0; border-radius: 17px; background: #FEE500; color: #191919; font-size: 18px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.3; text-align: center; box-shadow: 0 8px 20px rgb(180 140 0 / .24); }',
      '.lp-kakao:hover { background: #F6DC00; }',
      '.lp-kakao:active { transform: scale(.98); }',
      '.lp-kakao[disabled] { opacity: .6; }',
      '.lp-kakao .kakao-ic { width: 24px; height: 24px; }',
      /* Google로 계속하기 — 흰 배경 #fff · 테두리 #dadce0 · 글자 #1f1f1f (터치 52px) */
      '.lp-google { flex: none; width: 100%; min-height: 52px; margin-top: 8px; padding: 10px 14px; display: flex; align-items: center; justify-content: center; gap: 8px; border: 0; border-radius: 17px; background: #FFFFFF; color: #1F1F1F; font-size: 16.5px; font-weight: 700; letter-spacing: -0.02em; line-height: 1.3; text-align: center; box-shadow: inset 0 0 0 1.5px #DADCE0, 0 4px 12px rgb(15 23 42 / .08); }',
      '.lp-google:hover { background: #F8F9FA; }',
      '.lp-google:active { transform: scale(.98); }',
      '.lp-google[disabled] { opacity: .6; }',
      '.lp-google .google-ic { width: 22px; height: 22px; }',
      '.lp-login-link { flex: none; align-self: center; min-height: 40px; margin-top: 2px; padding: 0 10px; border: 0; background: transparent; color: var(--lp-soft-ink); font-size: 13px; font-weight: 800; letter-spacing: -0.01em; line-height: 1.3; text-align: center; text-decoration: underline; text-underline-offset: 3px; }',
      '.lp-login-link:active { transform: scale(.98); }',
      '.lp-guide-bottom { display: inline-flex; align-self: center; align-items: center; justify-content: center; gap: 4px; min-height: 42px; margin-top: 4px; padding: 0 10px; color: var(--lp-soft-ink); font-size: 13.5px; font-weight: 800; text-decoration: underline; text-underline-offset: 3px; }',
      '.lp-legal-mini { margin: 2px 0 0; display: flex; flex-wrap: wrap; align-items: center; justify-content: center; gap: 0 8px; font-size: 11.5px; font-weight: 600; color: var(--faint); line-height: 1.4; }',
      '.lp-legal-mini a { display: inline-flex; align-items: center; min-height: 30px; color: var(--quiet); text-decoration: none; }',
      '.lp-legal-mini a:hover { color: var(--text); text-decoration: underline; text-underline-offset: 3px; }',
      /* 1장 하단 — 1순위 카카오 1초 시작(노란색) + 카드 등록 없이 30일 무료 안내 + 보조 체험 버튼 */
      '.lp-intro-kakao { flex: none; align-self: stretch; min-height: 56px; margin-top: 12px; padding: 10px 14px; display: flex; align-items: center; justify-content: center; gap: 8px; border: 0; border-radius: 17px; background: #FEE500; color: #191919; font-size: 18px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.3; text-align: center; box-shadow: 0 8px 20px rgb(180 140 0 / .24); word-break: keep-all; }',
      '.lp-intro-kakao:hover { background: #F6DC00; }',
      '.lp-intro-kakao:active { transform: scale(.98); }',
      '.lp-intro-kakao .kakao-ic { width: 24px; height: 24px; }',
      '.lp-offer-line { flex: none; margin: 7px 0 0; text-align: center; font-size: 12px; font-weight: 800; letter-spacing: -0.01em; color: var(--lp-free-ink); line-height: 1.4; }',
      '.lp-demo-btn { flex: none; align-self: stretch; min-height: 50px; margin-top: 9px; padding: 9px 14px; display: flex; align-items: center; justify-content: center; gap: 8px; border: 0; border-radius: 15px; background: var(--lp-soft); color: var(--lp-soft-ink); font-size: 16.5px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.3; text-align: center; box-shadow: inset 0 0 0 1.5px var(--lp-cta); word-break: keep-all; }',
      '.lp-demo-btn:active { transform: scale(.98); }',
      '.lp-demo-btn .lp-demo-ic { font-size: 18px; line-height: 1; }',
      '.lp-demo-sub { flex: none; margin: 6px 0 0; text-align: center; font-size: 12px; font-weight: 700; letter-spacing: -0.01em; color: var(--lp-ink-2); line-height: 1.4; }',
      '.lp-demo-start .lp-demo-ic { font-size: 16px; line-height: 1; }',
      '.lp-hero .lp-hint { margin-top: 6px; }',
      '@media (max-height: 800px) {',
      '  .lp-hero { padding: 12px 15px 12px; }',
      '  .lp-title { margin: 8px 0 5px; }',
      '  .lp-sub { margin-bottom: 9px; }',
      '  .lp-chips { margin-bottom: 9px; }',
      '  .lp-compare { padding: 10px 12px 9px; }',
      '  .lp-intro-kakao { min-height: 50px; margin-top: 9px; font-size: 16.5px; }',
      '  .lp-offer-line { margin-top: 5px; font-size: 11.5px; }',
      '  .lp-demo-btn { min-height: 44px; margin-top: 7px; font-size: 15.5px; }',
      '  .lp-demo-sub { margin-top: 4px; font-size: 11.5px; }',
      '  .lp-hero .lp-hint { margin-top: 3px; }',
      '}',
      /* 4장 시작 화면 — 가입 없이 체험해 보기 */
      '.lp-demo-start { flex: none; width: 100%; min-height: 46px; margin-top: 8px; padding: 8px 12px; display: flex; align-items: center; justify-content: center; gap: 6px; border: 0; border-radius: 14px; background: var(--lp-soft); color: var(--lp-soft-ink); font-size: 15px; font-weight: 800; letter-spacing: -0.015em; line-height: 1.3; text-align: center; box-shadow: inset 0 0 0 1.5px var(--lp-cta); }',
      '.lp-demo-start:active { transform: scale(.98); }',
      /* 1장·4장(시작) — 친구 초대가 적용된 방문자용 미니 배지 (초록→파랑) */
      '.lp-ref-badge { flex: none; display: inline-flex; align-self: center; align-items: center; justify-content: center; max-width: 100%; margin: 0 0 10px; padding: 5px 12px; border-radius: 999px; background: linear-gradient(120deg, #E3F6EC 0%, #E8F1FE 100%); color: #0B4F35; box-shadow: inset 0 0 0 1px rgb(14 138 95 / .30), 0 2px 8px rgb(16 24 40 / .06); font-size: 12px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.3; text-align: center; word-break: keep-all; }',
      '@media (prefers-color-scheme: dark) { .lp-ref-badge { background: linear-gradient(120deg, #123326 0%, #1E2B45 100%); color: #A7F3D0; box-shadow: inset 0 0 0 1px rgb(110 231 183 / .28); } }',
      '.lp-hero .lp-ref-badge { margin-top: -3px; }',
      '.lp-start .lp-ref-badge { margin-bottom: 8px; }',
      '@media (max-height: 800px) { .lp-start .lp-ref-badge { margin-bottom: 4px; padding: 3px 9px; font-size: 11.5px; } }',
      '@media (max-height: 800px) {',
      '  .lp-start { padding: 8px 16px 4px; }',
      '  .lp-final-title { margin-bottom: 3px; font-size: 20px; }',
      '  .lp-start-lead { margin-bottom: 7px; font-size: 12px; }',
      '  .lp-plan { gap: 5px; margin-bottom: 6px; }',
      '  .lp-tiers { gap: 5px; }',
      '  .lp-tier { padding: 4px 3px 4px; }',
      '  .lp-tier-save { margin-top: 1px; padding: 0 4px; font-size: 9px; line-height: 1.25; }',
      '  .lp-tier-note { margin: -2px 0 4px; font-size: 11px; }',
      '  .lp-assure { margin-bottom: 6px; padding: 6px 10px; }',
      '  .lp-login-link { min-height: 34px; }',
      '  .lp-guide-bottom { min-height: 36px; }',
      '}',
      /* 체험 모드 상단 고정 배너 + 앱 헤더 가림 방지 보정 */
      '.demo-banner { position: fixed; top: 0; left: 0; right: 0; z-index: 100; box-sizing: border-box; padding: calc(6px + env(safe-area-inset-top)) calc(10px + env(safe-area-inset-right)) 6px calc(10px + env(safe-area-inset-left)); display: flex; align-items: center; justify-content: space-between; gap: 8px; min-height: calc(44px + env(safe-area-inset-top)); background: linear-gradient(90deg, #FFF7E0 0%, #EAF3FF 100%); color: #1F2A44; border-bottom: 1px solid rgb(15 23 42 / .12); box-shadow: 0 2px 10px rgb(15 23 42 / .10); font-size: 12.5px; line-height: 1.3; word-break: keep-all; }',
      '@media (prefers-color-scheme: dark) { .demo-banner { background: linear-gradient(90deg, #2A2415 0%, #16253D 100%); color: #F3F6FB; border-bottom-color: rgb(255 255 255 / .14); } }',
      '.demo-banner-label { display: flex; align-items: center; gap: 5px; min-width: 0; font-size: 12.5px; font-weight: 800; letter-spacing: -0.01em; white-space: nowrap; }',
      '.demo-banner-ic { flex: none; font-size: 14px; line-height: 1; }',
      '.demo-banner-acts { flex: none; display: flex; align-items: center; gap: 4px; }',
      '.demo-banner-go { min-height: 44px; padding: 0 10px; border: 0; border-radius: 999px; background: #1B64DA; color: #FFFFFF; font-size: 12px; font-weight: 800; letter-spacing: -0.01em; white-space: nowrap; box-shadow: 0 2px 8px rgb(27 100 218 / .28); }',
      '.demo-banner-go:active { transform: scale(.96); }',
      '.demo-banner-exit { min-height: 44px; min-width: 44px; display: inline-flex; align-items: center; justify-content: center; padding: 0 7px; border: 0; border-radius: 999px; background: transparent; color: #174EA6; font-size: 12px; font-weight: 800; text-decoration: underline; text-underline-offset: 2px; white-space: nowrap; }',
      '@media (prefers-color-scheme: dark) { .demo-banner-exit { color: #A9CBFF; } }',
      '.demo-short { display: none; }',
      '.demo-label-short { display: none; }',
      '@media (max-width: 560px) { .demo-banner .demo-label-long { display: none; } .demo-banner .demo-label-short { display: inline; } }',
      '@media (max-width: 380px) { .demo-banner .demo-long { display: none; } .demo-banner .demo-short { display: inline; } }',
      '@media (max-width: 380px) { .lp-head-guide { width: 34px; padding: 0; justify-content: center; font-size: 0; } }',
      /* 친구 초대 보너스 축하 배너 (앱 헤더 아래, 확인 누를 때까지 유지) */
      '.ref-bonus-banner { display: flex; align-items: center; gap: 8px; box-sizing: border-box; margin: 0 0 12px; padding: 11px 12px 11px 14px; border-radius: 16px; background: linear-gradient(120deg, #E3F6EC 0%, #E8F1FE 100%); color: #0B4F35; box-shadow: inset 0 0 0 1.5px rgb(14 138 95 / .28), 0 4px 14px rgb(16 24 40 / .07); font-size: 13.5px; font-weight: 800; letter-spacing: -0.02em; line-height: 1.4; word-break: keep-all; }',
      '@media (prefers-color-scheme: dark) { .ref-bonus-banner { background: linear-gradient(120deg, #123326 0%, #1E2B45 100%); color: #A7F3D0; box-shadow: inset 0 0 0 1.5px rgb(110 231 183 / .28); } }',
      '.ref-bonus-text { flex: 1 1 auto; min-width: 0; }',
      '.ref-bonus-close { flex: none; min-height: 38px; padding: 0 12px; border: 0; border-radius: 11px; background: #0E8A5F; color: #FFFFFF; font-size: 13px; font-weight: 800; white-space: nowrap; }',
      '.ref-bonus-close:active { transform: scale(.97); }',
      'body.dobae-demo-active #appWrap { padding-top: calc(var(--dobae-demo-banner-h, 44px) + 14px) !important; }',
      '@media (min-width: 880px) { body.dobae-demo-active #appWrap { padding-top: calc(var(--dobae-demo-banner-h, 44px) + 20px) !important; } }',
      '.lp-head-start:focus-visible, .lp-head-login:focus-visible, .lp-head-guide:focus-visible, .lp-cta:focus-visible, .lp-kakao:focus-visible, .lp-google:focus-visible, .lp-secondary:focus-visible, .lp-login-link:focus-visible, .lp-guide-bottom:focus-visible, .lp-legal-mini a:focus-visible, .lp-nav-prev:focus-visible, .lp-nav-next:focus-visible, .lp-dot:focus-visible, .lp-view:focus-visible, .lp-demo-btn:focus-visible, .lp-demo-start:focus-visible, .lp-intro-kakao:focus-visible, .demo-banner-go:focus-visible, .demo-banner-exit:focus-visible { outline: 3px solid var(--key); outline-offset: 2px; }',
      /* 하단 고정 네비게이션 (72px) */
      '.lp-nav { flex: none; height: calc(72px + env(safe-area-inset-bottom)); padding: 0 calc(14px + env(safe-area-inset-right)) env(safe-area-inset-bottom) calc(14px + env(safe-area-inset-left)); box-sizing: border-box; display: flex; align-items: center; justify-content: space-between; gap: 8px; background: var(--ground); border-top: 1px solid var(--lp-border); }',
      '.lp-nav-prev { flex: none; width: 46px; height: 46px; padding: 0 0 3px; border: 0; border-radius: 50%; background: var(--card); color: var(--text); font-size: 26px; font-weight: 700; line-height: 1; display: inline-flex; align-items: center; justify-content: center; box-shadow: inset 0 0 0 1.5px var(--lp-border), 0 2px 8px rgb(16 24 40 / .07); }',
      '.lp-nav-prev:active { transform: scale(.94); }',
      '.lp-nav-prev:disabled { opacity: .3; box-shadow: inset 0 0 0 1.5px var(--lp-border); }',
      '.lp-nav-mid { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 2px; }',
      '.lp-dots { display: flex; align-items: center; justify-content: center; }',
      '.lp-dot { width: 22px; height: 28px; padding: 0; border: 0; background: transparent; display: inline-flex; align-items: center; justify-content: center; }',
      '.lp-dot span { display: block; width: 7px; height: 7px; border-radius: 999px; background: var(--lp-dot); transition: width .18s ease, background .18s ease; }',
      '.lp-dot[aria-current="true"] span { width: 18px; background: var(--lp-cta); }',
      '.lp-count { font-size: 12px; font-weight: 800; color: var(--lp-ink-2); line-height: 1.2; font-variant-numeric: tabular-nums; }',
      '.lp-nav-next { flex: none; min-width: 92px; height: 46px; padding: 0 16px; border: 0; border-radius: 15px; background: var(--lp-cta); color: var(--lp-on-cta); font-size: 15.5px; font-weight: 800; letter-spacing: -0.01em; white-space: nowrap; box-shadow: 0 6px 16px rgb(27 100 218 / .26); }',
      '.lp-nav-next:active { transform: scale(.97); }',
      '.lp-nav-next.is-start { background: #0E8A5F; box-shadow: 0 6px 16px rgb(14 138 95 / .28); }',
      '@media (min-width: 600px) and (min-height: 560px) {',
      '  .auth-gate.is-landing { display: flex; align-items: center; justify-content: center; padding: 18px 0; }',
      '  .auth-gate.is-landing .auth-gate-inner { width: 100%; height: 100%; max-height: 900px; }',
      '  .auth-gate.is-landing .auth-card { max-width: 460px; height: 100%; border-radius: 32px; box-shadow: 0 0 0 1px var(--lp-border), 0 24px 60px rgb(15 23 42 / .16); }',
      '}',

      '@media (min-width: 560px) {',
      '  .auth-card { padding: 28px 24px 24px; }',
      '  .dobae-modal { align-items: center; padding: 16px; }',
      '  .dobae-modal-card { border-radius: 22px; padding: 20px 18px; }',
      '  .pay-modal { align-items: center; padding: 16px; }',
      '  .pay-sheet { border-radius: 22px; max-height: 92vh; max-height: 92dvh; }',
      '}'
    ].join('\n');

    var style = doc.createElement('style');
    style.id = 'dobaeCloudStyle';
    style.textContent = css;
    if (doc.head && doc.head.appendChild) doc.head.appendChild(style);
  }

  // ------------------------------------------------------------ 6. 게이트(셸 + 렌더)
  // 2.2.39: index.html 의 뒤로가기 스택(window.DobaeNav)에 결제·계정·관리자 모달도 연결한다.
  function cloudNavPush(id, closeFn) {
    try { if (win.DobaeNav && typeof win.DobaeNav.push === 'function') win.DobaeNav.push(id, closeFn); } catch (e) {}
  }
  function cloudNavRemove(id) {
    try { if (win.DobaeNav && typeof win.DobaeNav.remove === 'function') win.DobaeNav.remove(id); } catch (e) {}
  }
  function buildShell() {
    gateEl = mk('div', 'auth-gate');
    gateEl.id = 'authGate';
    gateEl.hidden = true;
    var inner = mk('div', 'auth-gate-inner');
    var card = mk('div', 'auth-card');
    var guideBar = mk('div', 'gate-topbar');
    gateBackBtn = mkBtn('← 소개 화면으로', 'gate-back-top', function () {
      if (app.busy) return;
      app.gateNotice = '';
      showGate('landing');
    }, { 'data-action': 'back-landing' });
    gateBackBtn.id = 'gateBackLanding';
    gateBackBtn.hidden = true;
    guideBar.appendChild(gateBackBtn);
    var guideLink = mk('a', 'gate-guide-top', '사용법 보기');
    guideLink.id = 'gateGuideTop';
    guideLink.href = './guide.html';
    guideLink.setAttribute('data-action', 'guide-top');
    guideLink.setAttribute('aria-label', '큰 글씨 쉬운 사용법 보기');
    guideBar.appendChild(guideLink);
    card.appendChild(guideBar);
    gateBody = mk('div', 'auth-body');
    card.appendChild(gateBody);
    card.appendChild(gateLegal());
    inner.appendChild(card);
    gateEl.appendChild(inner);
    doc.body.appendChild(gateEl);

    bannerEl = mk('div', 'restore-box cloud-banner');
    bannerEl.id = 'cloudBanner';
    bannerEl.hidden = true;
    attachBanner();

    refBonusEl = mk('div', 'ref-bonus-banner');
    refBonusEl.id = 'refBonusBanner';
    refBonusEl.hidden = true;
    refBonusEl.setAttribute('role', 'status');
    refBonusEl.appendChild(mk('span', 'ref-bonus-text', REF_BONUS_TEXT));
    var refBonusClose = mkBtn('확인', 'ref-bonus-close', hideRefBonusBanner, { 'data-action': 'ref-bonus-close' });
    refBonusClose.id = 'btnRefBonusClose';
    refBonusEl.appendChild(refBonusClose);
    attachRefBonusBanner();

    trialBannerEl = mk('div', 'trial-banner is-calm');
    trialBannerEl.id = 'trialBanner';
    trialBannerEl.hidden = true;
    trialBannerEl.setAttribute('role', 'status');
    trialBannerEl.setAttribute('aria-label', '이용 기간 만료 안내');
    attachTrialBanner();

    accountEl = mk('div', 'dobae-modal');
    accountEl.id = 'accountModal';
    accountEl.hidden = true;
    accountEl.addEventListener('click', function (ev) {
      if (ev && ev.target === accountEl) closeAccount();
    });
    doc.body.appendChild(accountEl);

    buildAdminShell();
    doc.body.appendChild(adminEls.root);
  }

  function gateBrand() {
    var brand = mk('div', 'gate-brand');
    brand.appendChild(mk('div', 'gate-logo', '도'));
    var t = mk('div', 'gate-brand-text');
    t.appendChild(mk('div', 'gate-appname', APP_NAME));
    t.appendChild(mk('div', 'gate-sub', '도배 현장 정산을 한눈에'));
    brand.appendChild(t);
    return brand;
  }

  function gateLegalLink(label, href, cls) {
    var a = mk('a', cls || null, label);
    a.href = href;
    a.setAttribute('data-action', 'legal-link');
    return a;
  }

  function gateLegal() {
    var box = mk('div', 'gate-legal');
    var line = mk('p', 'gate-legal-links');
    line.appendChild(gateLegalLink('쉬운 사용법', './guide.html', 'gate-guide-link'));
    line.appendChild(mk('span', 'gate-legal-sep', '·'));
    line.appendChild(gateLegalLink('이용약관', './legal.html#terms'));
    line.appendChild(mk('span', 'gate-legal-sep', '·'));
    line.appendChild(gateLegalLink('개인정보처리방침', './legal.html#privacy'));
    line.appendChild(mk('span', 'gate-legal-sep', '·'));
    line.appendChild(gateLegalLink('환불 안내', './legal.html#refund'));
    box.appendChild(line);
    box.appendChild(mk('p', 'gate-legal-op', '도배통 운영자 · 문의 ' + CONTACT_EMAIL));
    return box;
  }

  function gateTabs(activeView) {
    var tabs = mk('div', 'gate-tabs');
    tabs.setAttribute('role', 'tablist');
    var loginTab = mkBtn('로그인', 'gate-tab', function () {
      if (app.busy) return;
      app.gateNotice = '';
      showGate('login');
    }, { 'data-action': 'tab-login' });
    loginTab.id = 'gateTabLogin';
    loginTab.setAttribute('aria-pressed', activeView === 'login' ? 'true' : 'false');
    var signupTab = mkBtn('회원가입', 'gate-tab', function () {
      if (app.busy) return;
      app.gateNotice = '';
      showGate('signup');
    }, { 'data-action': 'tab-signup' });
    signupTab.id = 'gateTabSignup';
    signupTab.setAttribute('aria-pressed', activeView === 'signup' ? 'true' : 'false');
    tabs.appendChild(loginTab);
    tabs.appendChild(signupTab);
    return tabs;
  }

  // 로그인/회원가입 카드 상단: 노란 카카오 1초 로그인 + 흰색 Google 계속하기 + '또는 이메일로 계속하기' 구분선
  function gateSocialBlock(mode) {
    var m = mode === 'login' ? 'login' : 'signup';
    var box = mk('div', 'gate-social-block');
    var btn = kakaoBtn(mkBtn('', 'gate-kakao-btn', function () { startOAuth('kakao', m); }, { 'data-action': 'kakao-oauth', 'data-mode': m }), '카카오로 1초 로그인');
    btn.id = 'gateKakaoBtn';
    box.appendChild(btn);
    var gbtn = googleBtn(mkBtn('', 'gate-google-btn', function () { startOAuth('google', m); }, { 'data-action': 'google-oauth', 'data-mode': m }), 'Google로 계속하기');
    gbtn.id = 'gateGoogleBtn';
    box.appendChild(gbtn);
    var or = mk('div', 'gate-or');
    or.appendChild(mk('span', null, '또는 이메일로 계속하기'));
    box.appendChild(or);
    return box;
  }

  function gatePreviewBox() {
    if (!PREVIEW) return null;
    var box = mk('div', 'gate-preview');
    box.appendChild(mk('div', 'gate-preview-title', '미리보기 모드 (실제 서버 아님)'));
    box.appendChild(mk('p', 'gate-preview-text', 'config.js 가 비어 있어 모의 데이터로 화면만 미리 보는 중이에요. 아래 계정을 누르면 로그인 칸이 채워집니다.'));
    var chips = mk('div', 'gate-preview-chips');
    for (var i = 0; i < PREVIEW_ACCOUNTS.length; i++) {
      (function (acc) {
        var c = mkBtn(acc.label, 'chip', function () {
          var e = $('gateEmail'); var p = $('gatePassword');
          if (e) e.value = acc.email;
          if (p) p.value = acc.password;
          setGateMsg(acc.label + ' 데모 계정을 채웠어요. [로그인]을 눌러 주세요.', '');
        }, { 'data-action': 'fill-demo', 'data-email': acc.email });
        chips.appendChild(c);
      })(PREVIEW_ACCOUNTS[i]);
    }
    box.appendChild(chips);
    return box;
  }

  function mkInput(id, type, placeholder, opts) {
    var inp = mk('input', 'input');
    inp.id = id;
    inp.type = type;
    if (placeholder) inp.placeholder = placeholder;
    if (opts) {
      for (var k in opts) if (hasOwn(opts, k)) inp.setAttribute(k, opts[k]);
    }
    return inp;
  }

  // ---- 비로그인 첫 화면(풀스크린 온보딩 4장) ----
  // 문자열은 단순 텍스트, {t:'...', b:true} 는 굵은 글씨로 그린다.
  function lpRichLine(tag, cls, parts) {
    var n = mk(tag, cls);
    if (typeof parts === 'string') { n.textContent = parts; return n; }
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (typeof p === 'string') n.appendChild(doc.createTextNode(p));
      else if (p && p.t !== undefined) n.appendChild(mk(p.b ? 'b' : 'span', p.cls || null, p.t));
    }
    return n;
  }

  function lpOpenAuth(nextView) {
    if (app.busy) return;
    app.gateNotice = '';
    showGate(nextView);
  }

  function lpAuthBtn(primary, action, text) {
    return mkBtn(
      text || (primary ? '30일 무료 체험 시작하기' : '이미 계정이 있어요 (로그인)'),
      primary ? 'lp-cta' : 'lp-secondary',
      function () { lpTrack(primary ? 'cta_signup' : 'cta_login'); lpOpenAuth(primary ? 'signup' : 'login'); },
      { 'data-action': action }
    );
  }

  // 카카오로 1초 시작하기/로그인 버튼 (아이콘 + 글자)
  function kakaoBtn(btn, label) {
    btn.appendChild(kakaoIcon(24));
    btn.appendChild(mk('span', 'kakao-btn-label', label));
    return btn;
  }
  // Google로 계속하기 버튼 (4색 G 로고 + 글자)
  function googleBtn(btn, label) {
    btn.appendChild(googleIcon(22));
    btn.appendChild(mk('span', 'google-btn-label', label));
    return btn;
  }

  // 2장·3장 소개 카드 — 현장 계산 / 돈·사람 정리 (100% 가상 샘플 '한빛 아파트')
  var LP_PAGES = [
    {
      no: '02',
      title: '퍼센트·진행도 자동 계산',
      desc: ['현장마다 다른 비율과 매일 작업량·지출을 넣으면 ', { t: '오늘 순수익까지 저절로', b: true }, ' 계산돼요.'],
      rows: [
        {
          title: '① 퍼센트(%) 현장별 조절',
          desc: ['천장·벽·텍스 비율을 숫자만 바꾸면 ', { t: '100%에 맞춰 저절로', b: true }, ' 바뀌어요.'],
          extra: '천장 37% · 벽 63% · 텍스 10%',
          shot: {
            src: './landing/feature-rates.webp', w: 708, h: 1136,
            alt: '현장 탭의 비율·텍스 상세 설정 화면: 천장 37%, 벽 63%, 방천장 60%, 거실천장 40%, 텍스 10%(전체 원 총공사비), 방정배 0%, 거실정배 100%'
          }
        },
        {
          title: '② 매일 작업진행도·오늘 순수익',
          desc: ['오늘 몇 세대 했는지 세대 수만 누르면 ', { t: '진행률(%)과 오늘 순수익', b: true }, '이 바로 나와요.'],
          extra: '오늘 순수익 = 오늘 작업금액 − 오늘 지출',
          shot: {
            src: './landing/feature-daily.webp', w: 756, h: 1052,
            alt: '매일 탭 화면: 오늘 기성 1,469,600원, 오늘 지출 642,000원, 오늘 순수익 827,600원과 현장 누적 진행도 62.4%'
          }
        }
      ]
    },
    {
      no: '03',
      title: '돈·사람 정리, 저절로 끝',
      desc: ['직원 공수·중간정산부터 밥값·경비, 전체 수익까지 ', { t: '한 화면에서 정리', b: true }, '돼요.'],
      rows: [
        {
          title: '③ 직원 공수·중간정산',
          desc: ['기사님마다 출근 공수만 누르면 ', { t: '일당·지급액·남은 잔금', b: true }, '까지 저절로 정리돼요.'],
          extra: '1공 · 반공(0.5공) · 미출근 한 번에',
          shot: {
            src: './landing/feature-staff.webp', w: 756, h: 944,
            alt: '정산 탭 화면: 김기사 14공 3,920,000원, 박기사 13.5공 3,375,000원, 이기사 11.5공 1,725,000원, 전체 인건비 9,020,000원, 중간정산 내역'
          }
        },
        {
          title: '④ 전체기간 내 수익 한눈에',
          desc: ['모든 현장의 공사비·급여·경비를 합산해 ', { t: '내가 진짜 가져간 순수익', b: true }, '을 기간별로 바로 확인해요.'],
          extra: '전체 기간 · 이번 달 · 지난 달 전환',
          shot: {
            src: './landing/feature-summary.webp', w: 756, h: 756,
            alt: '전체 기간 내 순수익 화면: 전체 기간 내 순수익 10,343,000원, 총공사비 19,910,000원, 총지출 9,567,000원, 미수금·입금완료, 인건비·식대·기타 내역과 전체 기간 선택 버튼'
          }
        }
      ],
      expense: {
        ic: '🍚',
        parts: [{ t: '밥값(식대)·기타경비', b: true }, '도 날짜별로 적으면 순수익에서 저절로 빠져요']
      }
    }
  ];

  var LP_TOTAL = 4;

  function lpSlideShell(i) {
    var sl = mk('section', 'lp-slide');
    sl.setAttribute('data-i', String(i));
    sl.setAttribute('role', 'group');
    sl.setAttribute('aria-roledescription', 'slide');
    sl.setAttribute('aria-label', (i + 1) + ' / ' + LP_TOTAL);
    return sl;
  }

  // ?ref=CODE 로 들어온 방문자에게만 1장·4장(시작)에 보여 주는 친구 초대 적용 배지
  function lpRefBadge() {
    if (!pendingRefCode()) return null;
    var b = mk('div', 'lp-ref-badge', REF_BADGE_TEXT);
    b.id = 'lpRefBadge';
    b.setAttribute('role', 'status');
    return b;
  }

  // 1장 — 히어로·소개
  function lpIntroSlide() {
    var slide = lpSlideShell(0);
    var hero = mk('div', 'lp-card lp-hero');
    hero.setAttribute('aria-label', '도배통 소개');
    var label = mk('span', 'lp-label');
    var lic = mk('span', 'lp-label-ic', '🧱');
    lic.setAttribute('aria-hidden', 'true');
    label.appendChild(lic);
    label.appendChild(mk('span', null, '신축현장 도배 반장님 전용'));
    hero.appendChild(label);
    hero.appendChild(mk('h1', 'lp-title', '신축현장 도배 정산, 하루 10초면 끝!'));
    hero.appendChild(mk('p', 'lp-sub', '평형별 퍼센트, 직원 공수, 밥값·경비까지 넣으면 오늘 순수익이 저절로 계산돼요.'));
    var chips = mk('div', 'lp-chips');
    chips.appendChild(mk('span', 'lp-chip', '📱 폰으로 바로'));
    chips.appendChild(mk('span', 'lp-chip', '☁️ 자동 저장'));
    chips.appendChild(mk('span', 'lp-chip', '🆓 30일 무료'));
    hero.appendChild(chips);
    var refBadge = lpRefBadge();
    if (refBadge) hero.appendChild(refBadge);

    var cmp = mk('div', 'lp-compare');
    cmp.appendChild(mk('p', 'lp-compare-title', '이런 게 편해져요'));
    var cmpList = mk('ul', 'lp-compare-list');
    var CMP = [
      ['📒', '수첩·카톡 흩어진 공수·밥값', '현장별 자동 합산'],
      ['🧮', '천장·벽·텍스 % 계산기', '비율 한 번 설정 끝'],
      ['💰', '헷갈리는 중간정산·잔금', '남은 잔금·순수익 즉시 표시']
    ];
    for (var c = 0; c < CMP.length; c++) {
      var li = mk('li');
      var ic = mk('span', 'lp-cmp-ic', CMP[c][0]);
      ic.setAttribute('aria-hidden', 'true');
      li.appendChild(ic);
      var tx = mk('span', 'lp-cmp-txt');
      tx.appendChild(mk('span', 'lp-cmp-old', CMP[c][1]));
      tx.appendChild(mk('span', 'lp-cmp-arrow', ' → '));
      tx.appendChild(mk('b', 'lp-cmp-new', CMP[c][2]));
      li.appendChild(tx);
      cmpList.appendChild(li);
    }
    cmp.appendChild(cmpList);
    hero.appendChild(cmp);
    // 1순위 CTA: 카카오로 1초 시작하기 (카드 등록 없이 30일 무료)
    var quickKakao = kakaoBtn(mkBtn('', 'lp-intro-kakao', function () { startOAuth('kakao', 'signup'); }, { 'data-action': 'intro-kakao-start', 'aria-label': '카카오로 1초 시작하기 — 카드 등록 없이 30일 무료' }), '카카오로 1초 시작하기');
    quickKakao.id = 'lpIntroKakao';
    hero.appendChild(quickKakao);
    hero.appendChild(mk('p', 'lp-offer-line', '카드 등록 없이 30일 무료 · 30일 뒤 자동 결제 없음'));
    // 2.2.39: 랜딩 1장 CTA 근처에 유료 이용권 한 줄(가격이 무료 체험만 보인다는 지적 반영)
    hero.appendChild(mk('p', 'lp-price-line', '1년 30,000원 (월 2,500원)'));
    // 가입 없이 바로 체험 — 1장의 보조 버튼
    var demoBtn = mkBtn('', 'lp-demo-btn', function () { enterDemo(); }, { 'data-action': 'demo-start', 'aria-label': '가입 없이 먼저 써보기 — 가상 현장으로 체험 모드 열기' });
    demoBtn.id = 'lpDemoBtn';
    var demoIc = mk('span', 'lp-demo-ic', '🧪');
    demoIc.setAttribute('aria-hidden', 'true');
    demoBtn.appendChild(demoIc);
    demoBtn.appendChild(mk('span', null, '가입 없이 먼저 써보기'));
    hero.appendChild(demoBtn);
    hero.appendChild(mk('p', 'lp-demo-sub', '가입·로그인 없이 가상 현장으로 바로 체험해 보세요'));
    hero.appendChild(mk('p', 'lp-hint', '→ 옆으로 넘겨 보세요'));
    slide.appendChild(hero);
    return slide;
  }

  // 2장·3장 — 두 기능을 화면 사진 + 설명으로 묶은 콤보 카드 (shots 에 화면 맞춤 계산용 정보를 담는다)
  function lpComboSlide(idx, page, shots) {
    var slide = lpSlideShell(idx);
    var art = mk('article', 'lp-card lp-feat lp-combo');
    var head = mk('div', 'lp-f-head');
    head.appendChild(mk('span', 'lp-num', page.no));
    head.appendChild(mk('h2', 'lp-f-title', page.title));
    art.appendChild(head);
    art.appendChild(lpRichLine('p', 'lp-desc', page.desc));
    var rows = mk('div', 'lp-rows');
    for (var i = 0; i < page.rows.length; i++) {
      (function (row) {
        var rowEl = mk('div', 'lp-row');
        var zoom = mkBtn('', 'lp-shot lp-zoom', function () { openLpZoom(row); }, {
          'data-action': 'onboard-zoom',
          'aria-label': row.title.replace(/^[①②③④]\s*/, '') + ' 화면 크게 보기'
        });
        var phone = mk('div', 'lp-phone');
        var img = doc.createElement('img');
        img.src = row.shot.src;
        img.alt = row.shot.alt;
        img.width = row.shot.w;
        img.height = row.shot.h;
        img.decoding = 'async';
        phone.appendChild(img);
        zoom.appendChild(phone);
        rowEl.appendChild(zoom);
        var txt = mk('div', 'lp-item-txt');
        txt.appendChild(mk('h3', 'lp-item-title', row.title));
        txt.appendChild(lpRichLine('p', 'lp-item-desc', row.desc));
        if (row.extra) txt.appendChild(mk('p', 'lp-item-extra', row.extra));
        rowEl.appendChild(txt);
        rows.appendChild(rowEl);
        shots.push({ box: zoom, img: img, w: row.shot.w, h: row.shot.h });
      })(page.rows[i]);
    }
    art.appendChild(rows);
    if (page.expense) {
      var ex = mk('div', 'lp-expense');
      var exIc = mk('span', 'lp-exp-ic', page.expense.ic);
      exIc.setAttribute('aria-hidden', 'true');
      ex.appendChild(exIc);
      ex.appendChild(lpRichLine('span', 'lp-exp-txt', page.expense.parts));
      art.appendChild(ex);
    }
    art.appendChild(mk('p', 'lp-disclaimer', "※ '한빛 아파트' 가상 예시 · 사진을 누르면 크게 보여요"));
    slide.appendChild(art);
    return slide;
  }

  // 기능 화면 크게 보기 모달 — 온보딩 2·3장의 화면 사진을 누르면 열린다
  var lpZoomReturnFocus = null;
  var lpZoomKeyHandler = null;
  function closeLpZoom() {
    cloudNavRemove('lpZoom');
    var m = doc.getElementById('lpZoomModal');
    if (m && m.parentNode) m.parentNode.removeChild(m);
    if (doc.body && doc.body.classList) doc.body.classList.remove('dobae-modal-open');
    if (lpZoomKeyHandler) {
      try { doc.removeEventListener('keydown', lpZoomKeyHandler); } catch (e) {}
      lpZoomKeyHandler = null;
    }
    var back = lpZoomReturnFocus;
    lpZoomReturnFocus = null;
    try { if (back && back.focus && back.isConnected) back.focus(); } catch (e) {}
  }
  function openLpZoom(row) {
    if (!row || !row.shot) return;
    closeLpZoom();
    lpZoomReturnFocus = doc.activeElement;
    var modal = mk('div', 'lp-zoom-modal');
    modal.id = 'lpZoomModal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', (row.title || '기능 화면') + ' 크게 보기');
    var inner = mk('div', 'lp-zoom-inner');
    var bar = mk('div', 'lp-zoom-bar');
    bar.appendChild(mk('h3', 'lp-zoom-title', row.title || '기능 화면'));
    var closeBtn = mkBtn('닫기 ✕', 'lp-zoom-close', closeLpZoom, { 'data-action': 'onboard-zoom-close', 'aria-label': '크게 보기 닫기' });
    closeBtn.id = 'lpZoomClose';
    bar.appendChild(closeBtn);
    inner.appendChild(bar);
    var body = mk('div', 'lp-zoom-body');
    var img = doc.createElement('img');
    img.src = row.shot.src;
    img.alt = row.shot.alt || '';
    body.appendChild(img);
    inner.appendChild(body);
    modal.appendChild(inner);
    modal.addEventListener('click', function (ev) { if (ev && ev.target === modal) closeLpZoom(); });
    doc.body.appendChild(modal);
    if (doc.body && doc.body.classList) doc.body.classList.add('dobae-modal-open');
    lpZoomKeyHandler = function (ev) {
      if (ev && ev.key === 'Escape') { ev.preventDefault(); closeLpZoom(); }
    };
    doc.addEventListener('keydown', lpZoomKeyHandler);
    try { closeBtn.focus(); } catch (e) {}
    cloudNavPush('lpZoom', closeLpZoom);
  }

  // 4장 — 요금·신뢰 + 시작하기
  function lpStartSlide() {
    var slide = lpSlideShell(LP_TOTAL - 1);
    var fin = mk('div', 'lp-card lp-start');
    var finTitle = mk('h2', 'lp-final-title', '카드 등록 없이 30일 무료');
    finTitle.id = 'lpFinalTitle';
    fin.setAttribute('aria-labelledby', 'lpFinalTitle');
    fin.appendChild(finTitle);
    fin.appendChild(mk('p', 'lp-start-lead', '카카오로 1초 시작 · 30일 뒤 자동 결제 없음'));
    var refBadge7 = lpRefBadge();
    if (refBadge7) fin.appendChild(refBadge7);
    var plan = mk('div', 'lp-plan');
    var row1 = mk('div', 'lp-plan-row free');
    var tag1 = mk('span', 'lp-plan-tag', '✓');
    tag1.setAttribute('aria-hidden', 'true');
    row1.appendChild(tag1);
    var row1Main = mk('span', 'lp-plan-main');
    row1Main.appendChild(mk('b', null, '30일 무료 체험'));
    row1Main.appendChild(mk('span', null, '(카드 등록 없음)'));
    row1.appendChild(row1Main);
    plan.appendChild(row1);
    var tierWrap = mk('div', 'lp-tiers');
    tierWrap.setAttribute('role', 'list');
    tierWrap.setAttribute('aria-label', '유료 이용권 가격: 3개월 9,900원, 6개월 18,000원, 1년 30,000원(3개월권 기준 9,600원 절약, 24% 할인)');
    for (var ti = 0; ti < PRICE_TIERS.length; ti++) {
      (function (t) {
        var cell = mk('div', 'lp-tier' + (t.badge ? ' best' : ''));
        cell.setAttribute('role', 'listitem');
        var topLine = mk('div', 'lp-tier-top');
        topLine.appendChild(mk('b', 'lp-tier-term', t.term));
        if (t.badge) topLine.appendChild(mk('span', 'lp-tier-badge', t.badge));
        cell.appendChild(topLine);
        cell.appendChild(mk('div', 'lp-tier-price', t.price));
        cell.appendChild(mk('div', 'lp-tier-month', t.monthly));
        if (t.save) cell.appendChild(mk('div', 'lp-tier-save', t.save));
        tierWrap.appendChild(cell);
      })(PRICE_TIERS[ti]);
    }
    plan.appendChild(tierWrap);
    fin.appendChild(plan);
    fin.appendChild(mk('p', 'lp-tier-note', '1년은 3개월권 기준 9,600원 절약 · 30일 체험 뒤 1회 결제'));
    fin.appendChild(mk('p', 'lp-assure', '가입 이메일로 기기 바꿔도 이어 쓰기 · 클라우드 자동 저장'));
    // 1순위: 노란 카카오 1초 시작하기 → 2순위: 흰색 Google로 계속하기 → 그 아래 이메일 시작·로그인
    var kakaoStart = kakaoBtn(mkBtn('', 'lp-kakao', function () { startOAuth('kakao', 'signup'); }, { 'data-action': 'kakao-start' }), '카카오로 1초 시작하기');
    kakaoStart.id = 'lpKakaoStart';
    fin.appendChild(kakaoStart);
    var googleStart = googleBtn(mkBtn('', 'lp-google', function () { startOAuth('google', 'signup'); }, { 'data-action': 'google-start' }), 'Google로 계속하기');
    googleStart.id = 'lpGoogleStart';
    fin.appendChild(googleStart);
    var emailStart = mkBtn('이메일로 시작하기', 'lp-secondary', function () { lpTrack('cta_signup'); lpOpenAuth('signup'); }, { 'data-action': 'start-email-signup' });
    emailStart.id = 'lpEmailStart';
    fin.appendChild(emailStart);
    // 가입 없이 체험해 보기 (가상 현장 '한빛 아파트'로 실제 앱을 바로 눌러 보기)
    var demoStart = mkBtn('', 'lp-demo-start', function () { enterDemo(); }, { 'data-action': 'demo-start', 'aria-label': '가입 없이 체험해 보기 — 가상 현장으로 체험 모드 열기' });
    demoStart.id = 'lpDemoStart';
    var demoStartIc = mk('span', 'lp-demo-ic', '🧪');
    demoStartIc.setAttribute('aria-hidden', 'true');
    demoStart.appendChild(demoStartIc);
    demoStart.appendChild(mk('span', null, '가입 없이 체험해 보기'));
    fin.appendChild(demoStart);
    var startLogin = mkBtn('이미 이메일 계정이 있어요 (로그인)', 'lp-login-link', function () { lpTrack('cta_login'); lpOpenAuth('login'); }, { 'data-action': 'start-login' });
    startLogin.id = 'lpStartLogin';
    fin.appendChild(startLogin);
    var guideBottom = mk('a', 'lp-guide-bottom', '? 큰 글씨 쉬운 사용법 보기');
    guideBottom.href = './guide.html';
    guideBottom.setAttribute('data-action', 'guide-top');
    guideBottom.addEventListener('click', function () { lpTrack('cta_guide'); });
    fin.appendChild(guideBottom);
    var legalMini = mk('p', 'lp-legal-mini');
    legalMini.appendChild(gateLegalLink('이용약관', './legal.html#terms'));
    legalMini.appendChild(mk('span', 'gate-legal-sep', '·'));
    legalMini.appendChild(gateLegalLink('개인정보처리방침', './legal.html#privacy'));
    legalMini.appendChild(mk('span', 'gate-legal-sep', '·'));
    legalMini.appendChild(gateLegalLink('환불 안내', './legal.html#refund'));
    fin.appendChild(legalMini);
    slide.appendChild(fin);
    return slide;
  }

  function renderLanding() {
    lpTrack('landing_view');   // 비로그인 랜딩을 열면 1회 (referrer 호스트명과 함께)
    var lp = mk('div', 'lp');

    // 상단 고정 헤더 (얇게 56px): 앱 아이콘 + 이름 · 로그인 · ? 사용법
    var head = mk('header', 'lp-head');
    var brand = mk('div', 'lp-brand');
    var logo = doc.createElement('img');
    logo.className = 'lp-logo';
    logo.src = './icon-192.png';
    logo.width = 30;
    logo.height = 30;
    logo.alt = '정배솔 로고';
    brand.appendChild(logo);
    brand.appendChild(mk('div', 'lp-appname', APP_NAME));
    head.appendChild(brand);
    var hact = mk('div', 'lp-head-actions');
    // 상단 고정 가입 CTA — 카드 등록 없이 30일 무료
    var headStart = mkBtn('30일 무료 시작', 'lp-head-start', function () { lpTrack('cta_signup'); lpOpenAuth('signup'); }, { 'data-action': 'head-start', 'aria-label': '카드 등록 없이 30일 무료로 시작하기' });
    headStart.id = 'lpHeadStart';
    hact.appendChild(headStart);
    var loginBtn = mkBtn('로그인', 'lp-head-login', function () { lpTrack('cta_login'); lpOpenAuth('login'); }, { 'data-action': 'head-login' });
    loginBtn.id = 'lpHeadLogin';
    hact.appendChild(loginBtn);
    var guideTop = mk('a', 'lp-head-guide', '사용법');
    guideTop.href = './guide.html';
    guideTop.setAttribute('data-action', 'guide-top');
    guideTop.setAttribute('aria-label', '큰 글씨 쉬운 사용법 보기');
    guideTop.addEventListener('click', function () { lpTrack('cta_guide'); });
    hact.appendChild(guideTop);
    head.appendChild(hact);
    lp.appendChild(head);

    if (app.gateNotice) {
      lp.appendChild(mk('p', 'lp-notice' + (app.gateNoticeKind ? ' ' + app.gateNoticeKind : ''), app.gateNotice));
    }

    // 가로 스와이프 온보딩 4장 (한 화면에 한 장, 세로 스크롤 없음)
    var N = LP_TOTAL;
    var view = mk('div', 'lp-view');
    view.id = 'lpView';
    view.setAttribute('tabindex', '0');
    view.setAttribute('role', 'group');
    view.setAttribute('aria-roledescription', 'carousel');
    view.setAttribute('aria-label', '도배통 소개 ' + N + '장. 좌우로 넘겨서 볼 수 있어요.');

    var slides = [];
    var shots = [];
    slides.push(lpIntroSlide());
    for (var i = 0; i < LP_PAGES.length; i++) slides.push(lpComboSlide(i + 1, LP_PAGES[i], shots));
    slides.push(lpStartSlide());
    for (var s = 0; s < slides.length; s++) view.appendChild(slides[s]);
    lp.appendChild(view);

    // 하단 고정 네비게이션: ‹ · 점 4개 + 1 / 4 · 다음 › (마지막 장은 시작하기)
    var nav = mk('footer', 'lp-nav');
    var prevBtn = mkBtn('‹', 'lp-nav-prev', function () { goTo(active - 1); }, { 'data-action': 'onboard-prev', 'aria-label': '이전 장' });
    prevBtn.id = 'lpNavPrev';
    var mid = mk('div', 'lp-nav-mid');
    var dotsWrap = mk('div', 'lp-dots');
    dotsWrap.setAttribute('role', 'group');
    dotsWrap.setAttribute('aria-label', '장 번호 선택');
    var dots = [];
    for (var d = 0; d < N; d++) {
      (function (di) {
        var b = mkBtn('', 'lp-dot', function () { goTo(di); }, { 'data-action': 'onboard-dot', 'data-index': String(di), 'aria-label': (di + 1) + '장 보기' });
        b.appendChild(mk('span', null, ''));
        dots.push(b);
        dotsWrap.appendChild(b);
      })(d);
    }
    mid.appendChild(dotsWrap);
    var count = mk('span', 'lp-count', '1 / ' + N);
    count.id = 'lpCount';
    count.setAttribute('aria-live', 'polite');
    mid.appendChild(count);
    var nextBtn = mkBtn('다음 ›', 'lp-nav-next', function () {
      if (active >= N - 1) { lpTrack('cta_signup'); lpOpenAuth('signup'); }
      else goTo(active + 1);
    }, { 'data-action': 'onboard-next' });
    nextBtn.id = 'lpNavNext';
    nav.appendChild(prevBtn);
    nav.appendChild(mid);
    nav.appendChild(nextBtn);
    lp.appendChild(nav);

    gateBody.appendChild(lp);

    var active = 0;
    var lockUntil = 0;
    var rafTimer = null;
    var settleTimer = null;

    function centerOf(i) {
      var vr = view.getBoundingClientRect();
      var r = slides[i].getBoundingClientRect();
      return view.scrollLeft + (r.left - vr.left) + r.width / 2;
    }
    function targetFor(i) {
      var vr = view.getBoundingClientRect();
      var r = slides[i].getBoundingClientRect();
      var left = view.scrollLeft + (r.left - vr.left);
      var max = Math.max(0, view.scrollWidth - view.clientWidth);
      return Math.max(0, Math.min(max, Math.round(left)));
    }
    function prefersReduced() {
      try { return !!(win.matchMedia && win.matchMedia('(prefers-reduced-motion: reduce)').matches); } catch (e) { return false; }
    }
    function setActive(i) {
      active = Math.max(0, Math.min(N - 1, i));
      // 온보딩 2~4장: 2장=slide_2, 3장=slide_3, 4장(시작)=slide_7 (예전 7장과 같은 이벤트로 연속성 유지)
      if (active >= 1) lpTrack(LP_SLIDE_EVENTS[active] || ('slide_' + (active + 1)));
      for (var k = 0; k < N; k++) {
        if (dots[k]) {
          if (k === active) dots[k].setAttribute('aria-current', 'true');
          else dots[k].removeAttribute('aria-current');
        }
      }
      count.textContent = (active + 1) + ' / ' + N;
      prevBtn.disabled = active <= 0;
      var isStart = active >= N - 1;
      nextBtn.textContent = isStart ? '30일 무료로 시작' : '다음 ›';
      nextBtn.setAttribute('aria-label', isStart ? '30일 무료 체험으로 시작하기' : '다음 장');
      if (nextBtn.classList) nextBtn.classList.toggle('is-start', isStart);
    }
    function syncFromScroll() {
      if (!view.isConnected) return;
      var midX = view.scrollLeft + view.clientWidth / 2;
      var best = 0;
      var bestD = Infinity;
      for (var k = 0; k < N; k++) {
        var dd = Math.abs(centerOf(k) - midX);
        if (dd < bestD) { bestD = dd; best = k; }
      }
      if (best !== active) setActive(best);
      else if (prevBtn.disabled !== (active <= 0) || nextBtn.disabled !== (active >= N - 1)) setActive(active);
    }
    function goTo(i, instant) {
      if (!view.isConnected) return;
      var idx = Math.max(0, Math.min(N - 1, i));
      setActive(idx);
      var t = targetFor(idx);
      var smooth = !instant && !prefersReduced();
      lockUntil = Date.now() + 600;
      try {
        if (typeof view.scrollTo === 'function') view.scrollTo({ left: t, top: 0, behavior: smooth ? 'smooth' : 'auto' });
        else view.scrollLeft = t;
      } catch (e) {
        view.scrollLeft = t;
      }
      if (settleTimer) clearTimeout(settleTimer);
      settleTimer = setTimeout(function () {
        settleTimer = null;
        if (!view.isConnected) return;
        lockUntil = 0;
        syncFromScroll();
      }, smooth ? 620 : 40);
    }
    function onScroll() {
      if (Date.now() < lockUntil) return;
      if (rafTimer) return;
      rafTimer = setTimeout(function () {
        rafTimer = null;
        syncFromScroll();
      }, 50);
    }
    function unlock() { lockUntil = 0; }

    // 각 기능 카드의 스크린샷을 남은 공간에 최대한 크게 맞춘다 (폰 프레임 안쪽 12px 여백 제외)
    function fitShots() {
      if (!view.isConnected) return;
      for (var k = 0; k < shots.length; k++) {
        var sh = shots[k];
        if (!sh.box.isConnected) continue;
        var bw = sh.box.clientWidth;
        var bh = sh.box.clientHeight;
        if (bw < 24 || bh < 24) continue;
        var aw = bw - 12;
        var ah = bh - 12;
        if (aw < 10 || ah < 10) continue;
        var sc = Math.min(aw / sh.w, ah / sh.h);
        sh.img.style.width = Math.max(1, Math.floor(sh.w * sc)) + 'px';
        sh.img.style.height = Math.max(1, Math.floor(sh.h * sc)) + 'px';
      }
    }

    view.addEventListener('scroll', onScroll, { passive: true });
    view.addEventListener('touchstart', unlock, { passive: true });
    view.addEventListener('wheel', unlock, { passive: true });
    view.addEventListener('scrollend', function () {
      if (!view.isConnected) return;
      lockUntil = 0;
      syncFromScroll();
    });
    view.addEventListener('keydown', function (ev) {
      if (!ev) return;
      if (ev.key === 'ArrowRight') { ev.preventDefault(); goTo(active + 1); }
      else if (ev.key === 'ArrowLeft') { ev.preventDefault(); goTo(active - 1); }
    });

    var ro = null;
    if (typeof win.ResizeObserver === 'function') {
      ro = new win.ResizeObserver(function () { fitShots(); });
      for (var q = 0; q < shots.length; q++) ro.observe(shots[q].box);
    }

    var resizeHandler = function () {
      if (!view.isConnected) return;
      view.scrollLeft = targetFor(active);
      fitShots();
    };
    if (win.addEventListener) win.addEventListener('resize', resizeHandler);

    if (lpCarCleanup) { try { lpCarCleanup(); } catch (e) {} lpCarCleanup = null; }
    lpCarCleanup = function () {
      try { if (win.removeEventListener) win.removeEventListener('resize', resizeHandler); } catch (e) {}
      if (ro) { try { ro.disconnect(); } catch (e) {} ro = null; }
      if (settleTimer) { clearTimeout(settleTimer); settleTimer = null; }
      if (rafTimer) { clearTimeout(rafTimer); rafTimer = null; }
      try {
        if (view.removeEventListener) {
          view.removeEventListener('scroll', onScroll);
          view.removeEventListener('touchstart', unlock);
          view.removeEventListener('wheel', unlock);
        }
      } catch (e) {}
    };

    setActive(0);
    view.scrollLeft = targetFor(0);
    fitShots();
    if (pendingLandingSlide >= 0) {
      var jumpSlide = pendingLandingSlide;
      pendingLandingSlide = -1;
      goTo(jumpSlide, true);
    }
    if (typeof win.requestAnimationFrame === 'function') win.requestAnimationFrame(fitShots);
  }

  function renderGate() {
    if (!gateBody) return;
    if (doc.getElementById('lpZoomModal')) closeLpZoom();
    if (lpCarCleanup) { try { lpCarCleanup(); } catch (e) {} lpCarCleanup = null; }
    clearNode(gateBody);
    var v = app.view;
    if (gateBackBtn) gateBackBtn.hidden = !(v === 'login' || v === 'signup');

    if (v === 'landing') {
      renderLanding();
      return;
    }

    if (v === 'loaderror') {
      gateBody.appendChild(gateBrand());
      gateBody.appendChild(mk('h1', 'gate-title', '서비스를 불러오지 못했어요'));
      gateBody.appendChild(mk('p', 'gate-desc', '인터넷 연결을 확인한 뒤 다시 열어 주세요. 잠시 후에도 안 되면 관리자에게 문의해 주세요.'));
      var lerr = mk('div', 'gate-actions');
      lerr.appendChild(mkBtn('다시 시도', 'btn-primary', function () { try { win.location.reload(); } catch (e) {} }, { 'data-action': 'reload' }));
      gateBody.appendChild(lerr);
      return;
    }

    if (v === 'loading') {
      gateBody.appendChild(gateBrand());
      gateBody.appendChild(mk('p', 'gate-desc gate-center', '계정 정보를 확인하는 중이에요...'));
      return;
    }

    if (v === 'login') {
      gateBody.appendChild(gateBrand());
      gateBody.appendChild(gateSocialBlock('login'));
      gateBody.appendChild(gateTabs('login'));
      gateBody.appendChild(mkField('이메일', mkInput('gateEmail', 'email', 'example@email.com', { autocomplete: 'username', inputmode: 'email' })));
      var pwField = mkField('비밀번호', mkInput('gatePassword', 'password', '비밀번호', { autocomplete: 'current-password' }));
      gateBody.appendChild(pwField);
      var loginMsg = mk('p', 'msg gate-msg' + (app.gateNoticeKind ? ' ' + app.gateNoticeKind : ''), app.gateNotice || '');
      loginMsg.id = 'gateMsg';
      loginMsg.setAttribute('role', 'status');
      gateBody.appendChild(loginMsg);
      var loginBtn = mkBtn('로그인', 'btn-primary', doLogin, { 'data-action': 'login' });
      loginBtn.id = 'gateSubmit';
      var loginActions = mk('div', 'gate-actions');
      loginActions.appendChild(loginBtn);
      gateBody.appendChild(loginActions);
      var pv = gatePreviewBox();
      if (pv) gateBody.appendChild(pv);
      return;
    }

    if (v === 'signup') {
      gateBody.appendChild(gateBrand());
      gateBody.appendChild(gateSocialBlock('signup'));
      gateBody.appendChild(gateTabs('signup'));
      gateBody.appendChild(mkField('이메일', mkInput('gateEmail', 'email', 'example@email.com', { autocomplete: 'email', inputmode: 'email' })));
      gateBody.appendChild(mkField('비밀번호', mkInput('gatePassword', 'password', '6자 이상', { autocomplete: 'new-password' }), '비밀번호는 6자 이상으로 만들어 주세요.'));
      gateBody.appendChild(mkField('이름 (또는 현장 닉네임)', mkInput('gateName', 'text', '예: 준모', { maxlength: '30', autocomplete: 'name' })));
      gateBody.appendChild(mkField('휴대폰 번호 (선택)', mkInput('gatePhone', 'tel', '010-0000-0000', { maxlength: '30', inputmode: 'tel', autocomplete: 'tel' })));
      var suMsg = mk('p', 'msg gate-msg', '');
      suMsg.id = 'gateMsg';
      suMsg.setAttribute('role', 'status');
      gateBody.appendChild(suMsg);
      var suBtn = mkBtn('30일 무료 체험 시작하기', 'btn-primary', doSignup, { 'data-action': 'signup' });
      suBtn.id = 'gateSubmit';
      var suActions = mk('div', 'gate-actions');
      suActions.appendChild(suBtn);
      gateBody.appendChild(suActions);
      gateBody.appendChild(mk('p', 'hint', '가입 즉시 30일 무료 체험이 시작됩니다. 30일 뒤 자동으로 종료되며, 자동 결제는 없습니다.'));
      gateBody.appendChild(mk('p', 'hint', PRICE_GUIDE));
      var pv2 = gatePreviewBox();
      if (pv2) gateBody.appendChild(pv2);
      return;
    }

    if (v === 'confirm') {
      gateBody.appendChild(gateBrand());
      gateBody.appendChild(mk('h1', 'gate-title', '가입 확인 이메일을 보냈어요'));
      gateBody.appendChild(mk('p', 'gate-desc', (app.pendingConfirmEmail || '') + ' 로 확인 링크를 보냈어요. 메일함에서 이메일 인증을 마친 뒤 로그인해 주세요. 가입 즉시 30일 무료 체험이 시작되며, 30일 뒤 자동으로 종료됩니다.'));
      var cActions = mk('div', 'gate-actions');
      cActions.appendChild(mkBtn('로그인 화면으로', 'btn-primary', function () { app.gateNotice = ''; showGate('login'); }, { 'data-action': 'to-login' }));
      gateBody.appendChild(cActions);
      return;
    }

    if (v === 'pending') {
      gateBody.appendChild(gateBrand());
      gateBody.appendChild(mk('h1', 'gate-title', '가입 신청이 접수됐어요'));
      var myEmail = emailLabelOf();
      var myName = displayNameOf();
      gateBody.appendChild(mk('p', 'gate-desc', (myName ? myName + '님, ' : '') + '관리자가 승인하면 바로 사용할 수 있어요.'));
      var pi1 = mk('div', 'gate-info');
      pi1.appendChild(mk('span', 'gate-info-k', '내 이메일'));
      pi1.appendChild(mk('span', 'gate-info-v gate-email', myEmail));
      gateBody.appendChild(pi1);
      var pi2 = mk('div', 'gate-info');
      pi2.appendChild(mk('p', 'gate-info-p', CONTACT_TEXT));
      pi2.appendChild(mk('p', 'gate-info-p', PRICE_GUIDE));
      gateBody.appendChild(pi2);
      gateBody.appendChild(gateMsgEl());
      var pa = mk('div', 'gate-actions');
      var pr = mkBtn('승인 상태 새로고침', 'btn-primary', onGateRefresh, { 'data-action': 'refresh-status' });
      pr.id = 'gateRefresh';
      pa.appendChild(pr);
      pa.appendChild(gateLogoutBtn());
      gateBody.appendChild(pa);
      return;
    }

    if (v === 'expired') {
      gateBody.appendChild(gateBrand());
      gateBody.appendChild(mk('h1', 'gate-title', '이용 기간이 만료됐어요'));
      var expNoEmail = !userEmailOf();
      gateBody.appendChild(mk('p', 'gate-desc', PAYMENT_URL
        ? (expNoEmail
          ? '이용권 기간이 끝나 계정이 잠겼어요. 아래 버튼으로 결제하시면 결제한 기간(3개월·6개월·1년)만큼 자동으로 연장돼요.'
          : '이용권 기간이 끝나 계정이 잠겼어요. 아래 버튼으로 결제하시면 가입 이메일로 결제한 기간(3개월·6개월·1년)만큼 자동으로 연장돼요.')
        : '이용권 기간이 끝나 계정이 잠겼어요. 갱신은 관리자에게 문의해 주세요.'));
      // 보관 안심 문구 — 저장한 기록은 그대로 남아 있다는 안내
      var expSafe = mk('p', 'gate-exp-safe');
      expSafe.id = 'gateExpSafe';
      var expSafeIc = mk('span', 'gate-exp-safe-ic', '🔒');
      expSafeIc.setAttribute('aria-hidden', 'true');
      expSafe.appendChild(expSafeIc);
      expSafe.appendChild(mk('span', 'gate-exp-safe-t', '저장하신 현장·직원 기록은 삭제되지 않고 안전하게 보관돼요.'));
      gateBody.appendChild(expSafe);
      var ei1 = mk('div', 'gate-info');
      ei1.appendChild(mk('span', 'gate-info-k', '내 이메일'));
      ei1.appendChild(mk('span', 'gate-info-v gate-email', emailLabelOf()));
      gateBody.appendChild(ei1);
      var ei2 = mk('div', 'gate-info');
      ei2.appendChild(mk('span', 'gate-info-k', '만료일'));
      ei2.appendChild(mk('span', 'gate-info-v', fmtDateKo(app.profile && app.profile.expires_at)));
      gateBody.appendChild(ei2);
      // 3단 가격 한눈 요약 — 클릭 없이 한눈에 보고 바로 아래 결제 버튼으로 이어지게
      var expPrice = mk('div', 'gate-exp-price');
      expPrice.id = 'gateExpPrice';
      expPrice.setAttribute('role', 'group');
      expPrice.setAttribute('aria-label', '이용권 가격 한눈 요약: 3개월 9,900원 · 6개월 18,000원 · 1년 30,000원 · 9,600원 절약 · 24% 할인');
      expPrice.appendChild(mk('p', 'gate-exp-price-k', '이용권 가격 한눈에 보기'));
      var expTiers = mk('div', 'gate-exp-tiers');
      var expTierDefs = [
        { term: '3개월', price: '9,900원', best: false },
        { term: '6개월', price: '18,000원', best: false },
        { term: '1년', price: '30,000원', best: true }
      ];
      for (var eti = 0; eti < expTierDefs.length; eti++) {
        var et = expTierDefs[eti];
        var expChip = mk('div', 'gate-exp-tier' + (et.best ? ' is-best' : ''));
        expChip.appendChild(mk('span', 'gate-exp-tier-t', et.term));
        expChip.appendChild(doc.createTextNode(' '));
        expChip.appendChild(mk('span', 'gate-exp-tier-p', et.price));
        expTiers.appendChild(expChip);
      }
      expPrice.appendChild(expTiers);
      expPrice.appendChild(mk('p', 'gate-exp-save', '9,600원 절약 · 24% 할인'));
      gateBody.appendChild(expPrice);
      var payBox = paymentBlock();
      if (payBox) gateBody.appendChild(payBox);
      // 2.2.39: 만료 화면의 중복 가격·이메일 안내를 1회로 간결하게 — 가격은 위 요약에, 이메일 안내는 결제 버튼 아래 힌트에 한 번만 적는다.
      if (expNoEmail) {
        var ei3 = mk('div', 'gate-info');
        ei3.appendChild(mk('p', 'gate-info-p', '결제하시면 입력하신 이메일 계정으로 결제한 기간(90일·180일·365일)만큼 자동으로 연장됩니다.'));
        gateBody.appendChild(ei3);
      }
      gateBody.appendChild(gateMsgEl());
      var ea = mk('div', 'gate-actions');
      var er = mkBtn('새로고침', 'btn-primary', onGateRefresh, { 'data-action': 'refresh-status' });
      er.id = 'gateRefresh';
      ea.appendChild(er);
      ea.appendChild(gateLogoutBtn());
      gateBody.appendChild(ea);
      return;
    }

    if (v === 'suspended') {
      gateBody.appendChild(gateBrand());
      gateBody.appendChild(mk('h1', 'gate-title', '이용이 일시 중지된 계정이에요'));
      gateBody.appendChild(mk('p', 'gate-desc', '관리자가 이용을 잠시 중지했어요. 문의 후 다시 확인해 주세요.'));
      var si1 = mk('div', 'gate-info');
      si1.appendChild(mk('span', 'gate-info-k', '내 이메일'));
      si1.appendChild(mk('span', 'gate-info-v gate-email', emailLabelOf()));
      gateBody.appendChild(si1);
      var si2 = mk('div', 'gate-info');
      si2.appendChild(mk('p', 'gate-info-p', CONTACT_TEXT));
      gateBody.appendChild(si2);
      gateBody.appendChild(gateMsgEl());
      var sa = mk('div', 'gate-actions');
      var sr = mkBtn('새로고침', 'btn-primary', onGateRefresh, { 'data-action': 'refresh-status' });
      sr.id = 'gateRefresh';
      sa.appendChild(sr);
      sa.appendChild(gateLogoutBtn());
      gateBody.appendChild(sa);
      return;
    }

    if (v === 'noprofile') {
      gateBody.appendChild(gateBrand());
      gateBody.appendChild(mk('h1', 'gate-title', '회원 정보를 찾지 못했어요'));
      gateBody.appendChild(mk('p', 'gate-desc', '가입 직후라면 잠시 후 다시 시도해 주세요. 계속 안 되면 관리자에게 문의해 주세요.'));
      var ni = mk('div', 'gate-info');
      ni.appendChild(mk('p', 'gate-info-p', CONTACT_TEXT));
      gateBody.appendChild(ni);
      gateBody.appendChild(gateMsgEl());
      var na = mk('div', 'gate-actions');
      var nr = mkBtn('다시 시도', 'btn-primary', onGateRefresh, { 'data-action': 'refresh-status' });
      nr.id = 'gateRefresh';
      na.appendChild(nr);
      na.appendChild(gateLogoutBtn());
      gateBody.appendChild(na);
      return;
    }

    // error / 그 밖의 상태
    gateBody.appendChild(gateBrand());
    gateBody.appendChild(mk('h1', 'gate-title', '문제가 생겼어요'));
    gateBody.appendChild(mk('p', 'gate-desc', app.gateNotice || '잠시 후 다시 시도해 주세요. 계속 안 되면 관리자에게 문의해 주세요.'));
    var xi = mk('div', 'gate-info');
    xi.appendChild(mk('p', 'gate-info-p', CONTACT_TEXT));
    gateBody.appendChild(xi);
    gateBody.appendChild(gateMsgEl());
    var xa = mk('div', 'gate-actions');
    var xr = mkBtn('다시 시도', 'btn-primary', onGateRefresh, { 'data-action': 'refresh-status' });
    xr.id = 'gateRefresh';
    xa.appendChild(xr);
    xa.appendChild(gateLogoutBtn());
    gateBody.appendChild(xa);
  }

  function gateMsgEl() {
    var m = mk('p', 'msg gate-msg', app.gateNotice || '');
    if (app.gateNoticeKind) m.className = 'msg gate-msg ' + app.gateNoticeKind;
    m.id = 'gateMsg';
    m.setAttribute('role', 'status');
    return m;
  }

  function gateLogoutBtn() {
    var b = mkBtn('로그아웃', 'btn-sub', function () { doLogout('로그아웃됐어요.'); }, { 'data-action': 'logout' });
    b.id = 'gateLogout';
    return b;
  }

  // 그로블 결제 페이지로 보내는 연장 버튼 (config.paymentUrl 이 있을 때만)
  //  · 링크(href · target=_blank · rel=noopener noreferrer · aria-label)는 그대로 두고,
  //    누르면 바로 새 창을 열지 않고 결제 안내 모달을 먼저 연다.
  //    Ctrl/⌘/Shift/Alt 또는 휠클릭(새 탭으로 바로 열기)은 기존처럼 바로 그로블 결제 페이지를 연다.
  function payLinkEl(className, text, action) {
    var a = mk('a', className, text);
    a.href = PAYMENT_URL;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.setAttribute('data-action', action);
    a.addEventListener('click', onPayTriggerClick);
    return a;
  }

  function onPayTriggerClick(ev) {
    if (!PAYMENT_URL) return;
    if (ev && (ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.altKey || (typeof ev.button === 'number' && ev.button !== 0))) return;
    if (ev && ev.preventDefault) ev.preventDefault();
    var opener = (ev && ev.currentTarget) ? ev.currentTarget : null;
    openPayGuideModal(opener);
  }

  function closePayGuideModal(silent) {
    cloudNavRemove('pay');
    if (payModalEl && payModalEl.parentNode) payModalEl.parentNode.removeChild(payModalEl);
    payModalEl = null;
    if (doc.body && doc.body.classList) {
      var otherOpen = (accountEl && !accountEl.hidden) || !!(admin && admin.open);
      if (!otherOpen) doc.body.classList.remove('dobae-modal-open');
    }
    if (payKeyHandler) {
      try { doc.removeEventListener('keydown', payKeyHandler); } catch (e) {}
      payKeyHandler = null;
    }
    if (payToastTimer) { clearTimeout(payToastTimer); payToastTimer = null; }
    if (payCopyTimer) { clearTimeout(payCopyTimer); payCopyTimer = null; }
    var back = payReturnFocus;
    payReturnFocus = null;
    if (!silent) {
      try { if (back && back.focus && back.isConnected) back.focus(); } catch (e) {}
    }
  }

  function showPayToast(text) {
    if (!payModalEl || !payModalEl.querySelector) return;
    var t = payModalEl.querySelector('#payToast');
    if (!t) return;
    t.textContent = text || '';
    t.hidden = false;
    if (t.classList) t.classList.add('show');
    if (payToastTimer) clearTimeout(payToastTimer);
    payToastTimer = setTimeout(function () {
      payToastTimer = null;
      if (t.classList) t.classList.remove('show');
      t.hidden = true;
    }, 3200);
  }

  function payTierPickText() {
    var term = '';
    for (var i = 0; i < PAY_TIERS_INFO.length; i++) {
      if (PAY_TIERS_INFO[i].key === paySelectedTier) {
        term = String(PAY_TIERS_INFO[i].term || '').replace(/\s*\(추천\)\s*$/, '');
      }
    }
    if (!term) return PAY_EMAIL_PICK_DEFAULT;
    return PAY_EMAIL_PICK_PREFIX + term + PAY_EMAIL_PICK_SUFFIX;
  }
  function updatePayPickHint() {
    if (!payModalEl || !payModalEl.querySelector) return;
    var el = payModalEl.querySelector('#payPickHint');
    if (!el) return;
    var sel = !!paySelectedTier;
    el.textContent = payTierPickText();
    el.setAttribute('data-selected', sel ? 'true' : 'false');
    if (el.classList) el.classList[sel ? 'add' : 'remove']('is-strong');
  }

  function selectPayTier(key) {
    if (!payModalEl || !payModalEl.querySelectorAll) return;
    paySelectedTier = String(key || '');
    var rows = payModalEl.querySelectorAll('.pay-tier');
    for (var i = 0; i < rows.length; i++) {
      rows[i].setAttribute('aria-pressed', rows[i].getAttribute('data-tier') === paySelectedTier ? 'true' : 'false');
    }
    updatePayPickHint();
  }

  // 클립보드 복사 — Clipboard API 우선, 실패/미지원이면 textarea + execCommand('copy') 폴백. 절대 예외로 링크를 막지 않는다.
  function legacyCopyText(text) {
    var ta = null;
    try {
      ta = doc.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.top = '-1000px';
      ta.style.left = '-1000px';
      ta.style.opacity = '0';
      doc.body.appendChild(ta);
      try { ta.focus(); ta.select(); } catch (e) {}
      var ok = false;
      try { ok = !!(doc.execCommand && doc.execCommand('copy')); } catch (e2) { ok = false; }
      return !!ok;
    } catch (e) {
      return false;
    } finally {
      try { if (ta && ta.parentNode) ta.parentNode.removeChild(ta); } catch (e3) {}
    }
  }

  function copyPayEmail(text, onDone) {
    var done = function (ok) { try { if (onDone) onDone(!!ok); } catch (e) {} };
    if (!text) { done(false); return; }
    try {
      if (win.navigator && win.navigator.clipboard && typeof win.navigator.clipboard.writeText === 'function') {
        var p = win.navigator.clipboard.writeText(text);
        if (p && typeof p.then === 'function') {
          p.then(function () { done(true); }, function () { done(legacyCopyText(text)); });
          return;
        }
        done(true);
        return;
      }
    } catch (e) {}
    done(legacyCopyText(text));
  }

  // ------------------------------------------------------------ 이메일 없는 카카오 가입자: 결제 이메일 입력 → 자동 복사 + 관리자 확인함 연결 요청
  function isValidPayEmail(v) {
    var s = trim(v);
    // 로컬@도메인 — 점으로 이어진 도메인 라벨, 마지막 라벨(TLD) 2자 이상, 공백·연속 점 불가
    return /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)*\.[^\s@.]{2,}$/.test(s);
  }

  function setPayEmailError(show) {
    var err = $('payEmailErr');
    if (err) err.hidden = !show;
    var box = $('payEmailBox');
    if (box && box.classList) box.classList[show ? 'add' : 'remove']('is-invalid');
    var inp = $('payEmailInput');
    if (inp && inp.setAttribute) inp.setAttribute('aria-invalid', show ? 'true' : 'false');
  }

  function setPayEmailStatus(text) {
    var st = $('payEmailStatus');
    if (!st) return;
    st.textContent = text || '';
    st.hidden = !text;
  }

  function paySelectedPeriodText() {
    for (var i = 0; i < PAY_TIERS_INFO.length; i++) {
      if (PAY_TIERS_INFO[i].key === paySelectedTier) {
        return String(PAY_TIERS_INFO[i].term || '').replace(/\s*\(추천\)\s*$/, '');
      }
    }
    return '';
  }

  function isMissingRpcFunction(err) {
    if (!err) return false;
    var code = String(err.code || '');
    var msg = String(err.message || '') + ' ' + String(err.details || '') + ' ' + String(err.hint || '');
    if (code === 'PGRST202' || code === '404' || code === '42P01' || code === '42883') return true;
    return /could not find the function|does not exist|schema cache/i.test(msg);
  }

  function payEmailAlreadyConnected(entered) {
    if (payEmailSentFor === entered) return true;
    var pe = trim((app.profile && app.profile.payment_email) || '').toLowerCase();
    return !!pe && pe === String(entered).trim().toLowerCase();
  }

  // 2.2.39 fallback: set_my_payment_email RPC 가 아직 없는 서버이면 기존 submit_feedback 연결 요청을 그대로 쓴다.
  function legacySubmitPayEmailLink(entered) {
    payEmailSendingFor = entered;
    var name = displayNameOf();
    var periodText = paySelectedPeriodText() || '기간 미선택';
    var message = PAY_EMAIL_REQUEST_TAG + name + ' / ' + entered + ' / ' + periodText;
    return Promise.resolve().then(function () {
      return app.client.rpc('submit_feedback', { p_category: '기타', p_message: message });
    }).then(function (res) {
      if (payEmailSendingFor === entered) payEmailSendingFor = '';
      var data = res && res.data;
      if (typeof data === 'string') { try { data = JSON.parse(data); } catch (e) { data = null; } }
      if (Array.isArray(data) && data.length === 1) data = data[0];
      if (res && !res.error && data && data.ok) payEmailSentFor = entered;
      return { data: data, error: res ? res.error : null, via: 'feedback' };
    }, function (err) {
      if (payEmailSendingFor === entered) payEmailSendingFor = '';
      return { data: null, error: err || { message: 'network_error' }, via: 'feedback' };
    });
  }

  function submitPayEmailLink(entered) {
    if (payEmailSendingFor === entered) return Promise.resolve({ data: { ok: true, deduped: true }, error: null, via: 'pending' });
    if (payEmailAlreadyConnected(entered)) return Promise.resolve({ data: { ok: true, deduped: true }, error: null, via: 'cache' });
    if (!app.client || typeof app.client.rpc !== 'function') {
      return Promise.resolve({ data: null, error: { message: 'no_client' }, via: 'none' });
    }
    payEmailSendingFor = entered;
    // 1순위: set_my_payment_email RPC — DB 에 payment_email 을 저장하고, 대기 중인 결제가 있으면 즉시 자동 연장한다.
    return Promise.resolve().then(function () {
      return app.client.rpc('set_my_payment_email', { p_email: entered });
    }).then(function (res) {
      if (payEmailSendingFor === entered) payEmailSendingFor = '';
      var data = res && res.data;
      if (typeof data === 'string') { try { data = JSON.parse(data); } catch (e2) { data = null; } }
      if (Array.isArray(data) && data.length === 1) data = data[0];
      if (res && res.error) {
        if (isMissingRpcFunction(res.error)) return legacySubmitPayEmailLink(entered);
        return { data: data, error: res.error, via: 'payment_email' };
      }
      if (data && data.ok) {
        payEmailSentFor = entered;
        if (app.profile) app.profile.payment_email = data.payment_email || entered;
      }
      return { data: data || { ok: false, reason: 'unknown' }, error: null, via: 'payment_email' };
    }, function (err) {
      if (payEmailSendingFor === entered) payEmailSendingFor = '';
      return { data: null, error: err || { message: 'network_error' }, via: 'payment_email' };
    });
  }

  var payAllowDefaultNav = false;

  function handleMissingEmailPayClick(ev) {
    var inp = $('payEmailInput');
    var entered = trim(inp ? inp.value : '');
    if (!isValidPayEmail(entered)) {
      // 외부 결제창으로 잘못 이동하지 않도록 막고 인라인 오류 + 입력칸 포커스
      if (ev && ev.preventDefault) ev.preventDefault();
      setPayEmailError(true);
      setPayEmailStatus('');
      if (inp) { try { inp.focus(); } catch (e) {} }
      return;
    }
    // 이미 연결된 이메일 — 기본 <a target="_blank"> 이동을 그대로 두고 복사·안내만 한다.
    if (payEmailAlreadyConnected(entered)) {
      payEmailDraft = entered;
      setPayEmailError(false);
      copyPayEmail(entered, function (ok) {
        var msg = ok ? PAY_EMAIL_SENT_TOAST : PAY_EMAIL_SENT_COPY_FAIL_TOAST;
        setPayEmailStatus(msg);
        showPayToast(msg);
      });
      return;
    }
    if (ev && ev.preventDefault) ev.preventDefault();
    payEmailDraft = entered;
    setPayEmailError(false);
    setPayEmailStatus('');
    // 팝업 차단을 피하려고 클릭 순간 빈 창을 먼저 열고, 결과에 따라 그로블 주소로 이동하거나 닫는다.
    var payWin = null;
    try { payWin = win.open('about:blank', '_blank'); } catch (e) { payWin = null; }
    var closeBlank = function () { try { if (payWin && !payWin.closed) payWin.close(); } catch (e) {} };
    var openPay = function () {
      if (payWin && !payWin.closed) {
        try { payWin.location.href = PAYMENT_URL; return; } catch (e) {}
      }
      var w2 = null;
      try { w2 = win.open(PAYMENT_URL, '_blank'); } catch (e2) { w2 = null; }
      if (!w2) {
        payAllowDefaultNav = true;
        setPayEmailStatus('팝업이 차단됐어요. [그로블에서 결제하기]를 한 번 더 눌러 주세요.');
      }
    };
    submitPayEmailLink(entered).then(function (res) {
      var data = res && res.data;
      if (typeof data === 'string') { try { data = JSON.parse(data); } catch (e3) { data = null; } }
      if (Array.isArray(data) && data.length === 1) data = data[0];
      if (data && data.ok === false && data.reason === 'already_taken') {
        // 다른 회원의 이메일 — 외부 결제창으로 이동하지 않고 명확한 인라인 오류를 보여 준다.
        closeBlank();
        var errEl = $('payEmailErr');
        if (errEl) errEl.textContent = PAY_EMAIL_TAKEN_ERR;
        setPayEmailError(true);
        setPayEmailStatus('');
        if (inp) { try { inp.focus(); } catch (e4) {} }
        return;
      }
      var applied = !!(data && data.ok && Number(data.applied_count) > 0);
      var connected = !!(res && !res.error && data && data.ok);
      copyPayEmail(entered, function (ok) {
        var msg;
        if (connected) {
          if (res.via === 'feedback') msg = ok ? PAY_EMAIL_FEEDBACK_TOAST : PAY_EMAIL_FEEDBACK_COPY_FAIL_TOAST;
          else if (!ok) msg = PAY_EMAIL_SENT_COPY_FAIL_TOAST;
          else if (applied) msg = '결제 이메일 연결 완료! 대기 중이던 결제가 바로 적용돼 이용권이 연장됐어요.';
          else msg = PAY_EMAIL_SENT_TOAST;
        } else {
          var rate = data && data.reason === 'rate_limited';
          if (rate) msg = ok ? PAY_EMAIL_RATE_TOAST : PAY_EMAIL_RATE_COPY_FAIL_TOAST;
          else msg = ok ? PAY_EMAIL_FAIL_TOAST : PAY_EMAIL_FAIL_COPY_FAIL_TOAST;
        }
        setPayEmailStatus(msg);
        showPayToast(msg);
      });
      if (applied) silentProfileCheck();
      openPay();
    }).catch(function () {
      copyPayEmail(entered, function (ok) {
        var msg = ok ? PAY_EMAIL_FAIL_TOAST : PAY_EMAIL_FAIL_COPY_FAIL_TOAST;
        setPayEmailStatus(msg);
        showPayToast(msg);
      });
      openPay();
    });
  }

  function setPayCopyBtnDone(ok) {
    var b = $('payCopyBtn');
    if (!b || !ok) return;
    if (payCopyTimer) { clearTimeout(payCopyTimer); payCopyTimer = null; }
    b.textContent = '✅ 복사됐어요!';
    if (b.classList) b.classList.add('is-done');
    payCopyTimer = setTimeout(function () {
      payCopyTimer = null;
      var bb = $('payCopyBtn');
      if (bb) {
        bb.textContent = '📋 복사';
        if (bb.classList) bb.classList.remove('is-done');
      }
    }, 2000);
  }

  function onPayCopyClick() {
    var email = userEmailOf();
    if (!email) return;
    copyPayEmail(email, function (ok) {
      showPayToast(ok ? PAY_COPY_TOAST : PAY_COPY_FAIL_TOAST);
      setPayCopyBtnDone(!!ok);
    });
  }

  function onPayCtaClick(ev) {
    // 이메일이 있는 가입자는 기존 그대로 — preventDefault 없이 <a target="_blank"> 기본 이동으로 그로블 결제 페이지가 열리고 가입 이메일을 복사한다.
    var email = userEmailOf();
    if (email) {
      copyPayEmail(email, function (ok) {
        showPayToast(ok ? PAY_CTA_COPY_TOAST : PAY_COPY_FAIL_TOAST);
      });
      return;
    }
    // 팝업 차단으로 한 번 더 눌러야 하는 경우 — 이번 클릭은 기본 링크 이동을 그대로 둔다.
    if (payAllowDefaultNav) {
      payAllowDefaultNav = false;
      showPayToast(PAY_EMAIL_SENT_TOAST);
      return;
    }
    // 이메일이 없는 카카오 가입자 — 입력한 결제 이메일 검증·자동 복사·set_my_payment_email 즉시 연결
    handleMissingEmailPayClick(ev);
  }

  function payStep(num, parts) {
    var li = mk('li', 'pay-step');
    li.appendChild(mk('span', 'pay-step-n', num));
    li.appendChild(doc.createTextNode(' '));
    var tx = mk('span', 'pay-step-t');
    for (var j = 0; j < parts.length; j++) {
      var p = parts[j];
      if (typeof p === 'string') tx.appendChild(doc.createTextNode(p));
      else tx.appendChild(mk(p.tag, p.cls || null, p.text));
    }
    li.appendChild(tx);
    return li;
  }

  // 이메일이 없는 카카오 가입자용 연장 요청 mailto — 가입 이름은 자동으로 채워 두고 결제 이메일만 적게 한다.
  function missingPayMailto() {
    var name = displayNameOf();
    var body = '가입 이름(닉네임): ' + (name || '') + '\n결제 이메일: ';
    return 'mailto:' + PAY_TRANSFER_EMAIL + '?subject=' + encodeURIComponent(PAY_MISSING_MAIL_SUBJECT) + '&body=' + encodeURIComponent(body);
  }

  // 결제 안내 모달(시트) — 내 계정의 '이용권 결제·연장하기', 만료 화면의 '카드·카카오·네이버페이로 이용권 결제하기' 를 누르면 먼저 열린다.
  function openPayGuideModal(opener) {
    if (!PAYMENT_URL) return;
    if (payModalEl) closePayGuideModal(true);
    payReturnFocus = opener || doc.activeElement;
    paySelectedTier = '';
    var email = userEmailOf();

    var modal = mk('div', 'pay-modal');
    modal.id = 'payGuideModal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'payModalTitle');
    modal.setAttribute('aria-describedby', 'payModalSub');

    var sheet = mk('div', 'pay-sheet');
    var scroll = mk('div', 'pay-scroll');

    var head = mk('div', 'pay-head');
    var title = mk('h2', 'pay-title', PAY_MODAL_TITLE);
    title.id = 'payModalTitle';
    head.appendChild(title);
    var sub = mk('p', 'pay-sub', PAY_MODAL_SUB);
    sub.id = 'payModalSub';
    head.appendChild(sub);
    scroll.appendChild(head);

    // 3단 요금 요약 카드 — 읽기 전용 비교. 줄을 누르면 시각적 선택 표시만 바뀐다(실제 옵션 선택은 그로블 결제 페이지에서).
    var tiers = mk('div', 'pay-tiers');
    tiers.setAttribute('role', 'group');
    tiers.setAttribute('aria-label', '이용권 요금 비교: 3개월 9,900원, 6개월 18,000원, 1년 30,000원');
    for (var i = 0; i < PAY_TIERS_INFO.length; i++) {
      (function (t) {
        var row = mkBtn('', 'pay-tier' + (t.best ? ' is-best' : ''), function () { selectPayTier(t.key); },
          { 'data-tier': t.key, 'data-action': 'pay-tier', 'aria-pressed': t.key === paySelectedTier ? 'true' : 'false' });
        row.id = 'payTier' + t.key;
        var left = mk('span', 'pay-tier-l');
        left.appendChild(mk('span', 'pay-tier-term', t.term));
        if (t.badge) left.appendChild(mk('span', 'pay-tier-badge', t.badge));
        left.appendChild(mk('span', 'pay-tier-sub', t.sub));
        row.appendChild(left);
        row.appendChild(mk('span', 'pay-tier-price', t.price));
        tiers.appendChild(row);
      })(PAY_TIERS_INFO[i]);
    }
    scroll.appendChild(tiers);
    scroll.appendChild(mk('p', 'pay-tier-note', PAY_MODAL_NOTE));

    // 내 가입 이메일 확인 & 원탭 복사 박스 (이메일 없는 카카오 가입자는 결제 이메일 입력칸)
    var emailBox = mk('div', 'pay-email-box' + (email ? '' : ' is-missing'));
    emailBox.id = 'payEmailBox';
    if (email) {
      emailBox.appendChild(mk('div', 'pay-email-k', '내 가입 이메일 — 결제창에 그대로 붙여넣기'));
      var eRow = mk('div', 'pay-email-row');
      var addr = mk('span', 'pay-email-addr', email);
      addr.id = 'payEmailAddr';
      eRow.appendChild(addr);
      var copyBtn = mkBtn('📋 복사', 'pay-copy', onPayCopyClick, { 'data-action': 'pay-copy-email', 'aria-label': '가입 이메일 복사: ' + email });
      copyBtn.id = 'payCopyBtn';
      eRow.appendChild(copyBtn);
      emailBox.appendChild(eRow);
    } else {
      var emailLabel = mk('label', 'pay-email-k pay-email-label', PAY_EMAIL_INPUT_LABEL);
      emailLabel.id = 'payEmailLabel';
      emailLabel.setAttribute('for', 'payEmailInput');
      emailBox.appendChild(emailLabel);
      var emailInput = mk('input', 'pay-email-input');
      emailInput.id = 'payEmailInput';
      emailInput.type = 'email';
      emailInput.setAttribute('inputmode', 'email');
      emailInput.setAttribute('autocomplete', 'email');
      emailInput.setAttribute('placeholder', PAY_EMAIL_INPUT_PLACEHOLDER);
      emailInput.setAttribute('aria-describedby', 'payEmailHelp payEmailErr');
      emailInput.maxLength = 254;
      // 2.2.39: 저장된 결제 이메일(profiles.payment_email)이 있으면 그걸 먼저 보여 준다.
      emailInput.value = (app.profile && app.profile.payment_email) || payEmailDraft || '';
      emailInput.addEventListener('input', function () {
        payEmailDraft = emailInput.value || '';
        var errEl = $('payEmailErr');
        if (errEl) errEl.textContent = PAY_EMAIL_INPUT_ERR;
        setPayEmailError(false);
        setPayEmailStatus('');
      });
      emailBox.appendChild(emailInput);
      var emailHelp = mk('p', 'pay-email-help', PAY_EMAIL_INPUT_HELP);
      emailHelp.id = 'payEmailHelp';
      emailBox.appendChild(emailHelp);
      var emailErr = mk('p', 'pay-email-err', PAY_EMAIL_INPUT_ERR);
      emailErr.id = 'payEmailErr';
      emailErr.setAttribute('role', 'alert');
      emailErr.hidden = true;
      emailBox.appendChild(emailErr);
      var emailStatus = mk('p', 'pay-email-status', '');
      emailStatus.id = 'payEmailStatus';
      emailStatus.setAttribute('role', 'status');
      emailStatus.setAttribute('aria-live', 'polite');
      emailStatus.hidden = true;
      emailBox.appendChild(emailStatus);
      var mailLine = mk('p', 'pay-email-mail');
      mailLine.id = 'payEmailContact';
      mailLine.appendChild(doc.createTextNode('또는 '));
      var missMail = mk('a', null, PAY_EMAIL_MAIL_LINK);
      missMail.id = 'payEmailMissingMail';
      missMail.href = missingPayMailto();
      missMail.setAttribute('data-action', 'pay-missing-mail');
      missMail.setAttribute('aria-label', PAY_TRANSFER_EMAIL + '으로 연장 요청 메일 보내기 (가입 이름·결제 이메일 자동 입력)');
      mailLine.appendChild(missMail);
      mailLine.appendChild(doc.createTextNode('해 주세요.'));
      emailBox.appendChild(mailLine);
    }
    scroll.appendChild(emailBox);

    // 초간단 3단계 안내
    var steps = mk('ol', 'pay-steps');
    steps.appendChild(payStep('1.', ['아래 버튼 눌러 그로블 결제창 열기']));
    steps.appendChild(payStep('2.', ['원하는 기간(3·6·12개월) 선택']));
    if (email) {
      steps.appendChild(payStep('3.', ['복사된 가입 이메일 ', { tag: 'b', text: '붙여넣고' }, ' 결제 완료 → ', { tag: 'b', cls: 'pay-step-em', text: '자동 연장!' }, ' ' + PAY_RETURN_HINT]));
    } else {
      steps.appendChild(payStep('3.', ['결제창에 ', { tag: 'b', text: '같은 이메일' }, '을 붙여넣고 결제 → ', { tag: 'b', cls: 'pay-step-em', text: '자동 연장!' }, ' ' + PAY_RETURN_HINT]));
    }
    scroll.appendChild(steps);
    sheet.appendChild(scroll);

    // 하단 고정: 메인 CTA(외부 결제 링크) · 계좌이체 문의 보조 줄 · 닫기
    var foot = mk('div', 'pay-foot');
    var toast = mk('div', 'pay-toast', '');
    toast.id = 'payToast';
    toast.setAttribute('role', 'status');
    toast.setAttribute('aria-live', 'polite');
    toast.hidden = true;
    foot.appendChild(toast);

    // 2.2.39: CTA 바로 위 강조 배지 — 요금 줄을 누르면 어떤 기간을 골라야 하는지 업데이트
    var pickHint = mk('p', 'pay-pick-hint', PAY_EMAIL_PICK_DEFAULT);
    pickHint.id = 'payPickHint';
    pickHint.setAttribute('role', 'status');
    pickHint.setAttribute('aria-live', 'polite');
    pickHint.setAttribute('data-selected', 'false');
    foot.appendChild(pickHint);

    var ctaText = email ? PAY_CTA_TEXT : PAY_CTA_TEXT_NO_EMAIL;
    var cta = mk('a', 'pay-cta', ctaText);
    cta.id = 'payGoBtn';
    cta.href = PAYMENT_URL;
    cta.target = '_blank';
    cta.rel = 'noopener noreferrer';
    cta.setAttribute('data-action', 'pay-go');
    cta.setAttribute('aria-label', ctaText + ' — 새 창에서 그로블 결제 페이지 열기');
    cta.addEventListener('click', onPayCtaClick);
    foot.appendChild(cta);

    var tr = mk('p', 'pay-transfer');
    tr.id = 'payTransferLine';
    tr.appendChild(doc.createTextNode('계좌이체가 편하시면 '));
    var trA = mk('a', null, PAY_TRANSFER_EMAIL);
    trA.href = 'mailto:' + PAY_TRANSFER_EMAIL + '?subject=' + encodeURIComponent(PAY_TRANSFER_SUBJECT);
    trA.setAttribute('data-action', 'pay-transfer-mail');
    tr.appendChild(trA);
    tr.appendChild(doc.createTextNode('으로 문의해 주세요 (확인 후 수동 연장)'));
    foot.appendChild(tr);

    var closeBtn = mkBtn('닫기', 'pay-close', function () { closePayGuideModal(); }, { 'data-action': 'pay-close' });
    closeBtn.id = 'payCloseBtn';
    foot.appendChild(closeBtn);
    sheet.appendChild(foot);

    modal.appendChild(sheet);
    modal.addEventListener('click', function (ev) { if (ev && ev.target === modal) closePayGuideModal(); });
    doc.body.appendChild(modal);
    payModalEl = modal;
    if (doc.body && doc.body.classList) doc.body.classList.add('dobae-modal-open');
    payKeyHandler = function (ev) {
      if (ev && ev.key === 'Escape') { ev.preventDefault(); closePayGuideModal(); }
    };
    doc.addEventListener('keydown', payKeyHandler);
    try { sheet.setAttribute('tabindex', '-1'); sheet.focus(); } catch (e) {}
    cloudNavPush('pay', function () { closePayGuideModal(); });
  }

  function paymentBlock() {
    if (!PAYMENT_URL) return null;
    var box = mk('div', 'gate-pay-box');
    var a = payLinkEl('gate-pay', PAY_BUTTON_TEXT, 'pay');
    a.setAttribute('aria-label', PAY_BUTTON_TEXT + ' — 새 창에서 그로블 결제 페이지 열기');
    box.appendChild(a);
    box.appendChild(mk('p', 'gate-pay-hint', userEmailOf() ? PAY_HINT_TEXT : EMAIL_MISSING_PAY_HINT));
    return box;
  }

  function accountRenewBlock(p) {
    if (!PAYMENT_URL || !p || p.role === 'admin' || !p.expires_at) return null;
    var box = mk('div', 'acc-renew-box');
    box.appendChild(payLinkEl('acc-renew', '💳 이용권 결제·연장하기', 'renew'));
    box.appendChild(mk('p', 'acc-renew-hint', userEmailOf() ? PAY_HINT_TEXT : EMAIL_MISSING_PAY_HINT));
    box.appendChild(mk('p', 'acc-renew-price', '30일 무료 체험 · ' + PRICE_GUIDE));
    return box;
  }

  function setGateMsg(text, kind) {
    var m = $('gateMsg');
    if (!m) return;
    m.textContent = text || '';
    m.className = 'msg gate-msg' + (kind ? ' ' + kind : '');
  }

  function showGate(view, notice, noticeKind) {
    if (app.view === 'app' || sync.started) pauseSync();
    if (win.DobaeApp && typeof win.DobaeApp.stopTour === 'function') { try { win.DobaeApp.stopTour(); } catch (e) {} }
    if (payModalEl && app.view !== view) closePayGuideModal(true);
    hideBanner();
    hideRefBonusBanner();
    hideHeaderExtras();
    hideTrialBanner();
    app.view = view;
    app.gateNotice = notice || '';
    app.gateNoticeKind = noticeKind || '';
    if (doc.body && doc.body.classList) doc.body.classList.add('dobae-locked');
    if (gateEl) {
      gateEl.hidden = false;
      if (gateEl.classList) gateEl.classList.toggle('is-landing', view === 'landing');
      gateEl.scrollTop = 0;
    }
    renderGate();
    if (typeof win.scrollTo === 'function') { try { win.scrollTo(0, 0); } catch (e) {} }
  }

  function enterApp() {
    var was = app.view;
    if (payModalEl) closePayGuideModal(true);
    app.view = 'app';
    if (doc.body && doc.body.classList) doc.body.classList.remove('dobae-locked');
    if (gateEl) gateEl.hidden = true;
    ensureHeaderExtras();
    updateHeaderExtras();
    if (was !== 'app') startSync();
    else if (!sync.started) startSync();
    recordMyActivity();
  }

  // ------------------------------------------------------------ 7. 인증 흐름
  var EMAIL_MISSING_LABEL = '카카오 로그인 (이메일 미제공)';
  var EMAIL_MISSING_PAY_HINT = '결제 버튼 누르시고 결제하실 이메일만 적으면 바로 연결해 드려요';

  function userEmailOf() {
    return trim((app.profile && app.profile.email) || (app.user && app.user.email) || '');
  }
  function isKakaoUser() {
    var u = app.user;
    if (!u) return false;
    var am = u.app_metadata || {};
    if (am.provider === 'kakao') return true;
    if (Object.prototype.toString.call(am.providers) === '[object Array]' && am.providers.indexOf('kakao') !== -1) return true;
    var ids = u.identities;
    if (Object.prototype.toString.call(ids) === '[object Array]') {
      for (var i = 0; i < ids.length; i++) {
        if (ids[i] && ids[i].provider === 'kakao') return true;
      }
    }
    return false;
  }
  // 이메일이 없는 카카오 가입자도 화면이 깨지지 않게 안내 문구로 보여 준다.
  function emailLabelOf() {
    var e = userEmailOf();
    if (e) return e;
    return isKakaoUser() ? EMAIL_MISSING_LABEL : '이메일 없음';
  }
  function metaDisplayName() {
    var um = (app.user && app.user.user_metadata) || {};
    var n = um.display_name || um.name || um.full_name || um.preferred_username || um.user_name || '';
    if (typeof n !== 'string') return '';
    return trim(n).slice(0, 30);
  }
  function displayNameOf() {
    return trim((app.profile && app.profile.display_name) || '') || metaDisplayName();
  }

  // 랜딩 화면을 다시 그리지 않고 알림 배너만 띄운다(캐러셀 위치 유지).
  function showLpNotice(text, kind) {
    var lp = doc.querySelector('#authGate .lp');
    if (!lp) return;
    var n = lp.querySelector('.lp-notice');
    if (!n) {
      n = mk('p', 'lp-notice');
      lp.appendChild(n);
    }
    n.textContent = text || '';
    n.className = 'lp-notice' + (kind ? ' ' + kind : '');
    n.hidden = !text;
  }

  function setOAuthBusy(busy) {
    var btns = doc.querySelectorAll('.lp-kakao, .gate-kakao-btn, .lp-google, .gate-google-btn');
    for (var i = 0; i < btns.length; i++) {
      btns[i].disabled = !!busy;
      if (busy) btns[i].setAttribute('aria-busy', 'true');
      else btns[i].removeAttribute('aria-busy');
    }
  }

  function showOAuthFailure(text) {
    if (app.view === 'landing') {
      showLpNotice(text, 'err');
    } else if (app.view === 'login' || app.view === 'signup') {
      setGateMsg(text, 'err');
    } else {
      app.gateNotice = text;
      app.gateNoticeKind = 'err';
    }
  }

  // 카카오·구글 OAuth 시작 — 성공하면 브라우저가 해당 공급자 로그인 화면으로 이동한다.
  // 복귀하면 supabase-js 가 세션을 잡고 boot → afterSignedIn → 앱 열림.
  function startOAuth(provider, mode) {
    if (app.busy) return;
    var p = oauthProviderId(provider);
    var ko = oauthProviderKo(p);
    lpTrack(mode === 'login' ? 'cta_login' : 'cta_signup');
    if (app.mode === 'preview') {
      showOAuthFailure('미리보기 모드에서는 ' + ko + ' 로그인을 쓸 수 없어요. 실제 사이트에서 동작합니다.');
      return;
    }
    var auth = app.client && app.client.auth;
    if (!auth || typeof auth.signInWithOAuth !== 'function') {
      showOAuthFailure('지금은 ' + ko + ' 로그인을 쓸 수 없어요. 잠시 후 다시 시도해 주세요.');
      return;
    }
    // 쿼리(?intro=1 등) 없이 깔끔한 주소로 돌아오게 한다.
    var redirectTo = win.location.origin + win.location.pathname;
    app.busy = true;
    setOAuthBusy(true);
    rememberOAuthProvider(p);
    if (mode === 'signup') markPendingSignup('oauth', p);
    Promise.resolve().then(function () {
      return auth.signInWithOAuth({ provider: p, options: { redirectTo: redirectTo } });
    }).then(function (res) {
      if (res && res.error) {
        if (mode === 'signup') clearPendingSignup();
        app.busy = false;
        setOAuthBusy(false);
        showOAuthFailure(ko + ' 로그인에 실패했어요. ' + translateAuthError(res.error, p));
        return;
      }
      // 정상이면 곧 해당 공급자로 이동한다. 페이지가 그대로면(스텁·차단 등) 잠금만 풀어 준다.
      if (typeof setTimeout === 'function') {
        setTimeout(function () {
          if (app.busy) { app.busy = false; setOAuthBusy(false); }
        }, 4000);
      }
    }).catch(function (err) {
      if (mode === 'signup') clearPendingSignup();
      app.busy = false;
      setOAuthBusy(false);
      showOAuthFailure(ko + ' 로그인에 실패했어요. ' + translateAuthError(err, p));
    });
  }

  function computeView(profile) {
    if (!profile) return 'noprofile';
    var status = profile.status || 'pending';
    if (status === 'pending') return 'pending';
    if (status === 'suspended') return 'suspended';
    if (status === 'active') {
      if (profile.expires_at) {
        var t = new Date(profile.expires_at).getTime();
        if (isFinite(t) && t <= Date.now()) return 'expired';
      }
      return 'app';
    }
    return 'pending';
  }

  function applyProfile(profile) {
    app.profile = profile;
    writeCachedProfile(profile);
    // 관리자(여준모님) 계정으로 로그인하면 이 기기는 방문 통계에서 자동 제외한다(로그아웃 후 온보딩 화면도 포함).
    if (profile && profile.role === 'admin' && profile.status === 'active') setExcludeStats(true);
    var next = computeView(profile);
    if (next === 'app') {
      enterApp();
      maybeOfferPostSignupInstall(profile);
    } else {
      showGate(next);
    }
  }

  function fetchProfile(uid) {
    return Promise.resolve().then(function () {
      return app.client.from('profiles').select('*').eq('id', uid).maybeSingle();
    }).then(function (res) {
      if (res && res.error) throw res.error;
      return res && res.data ? res.data : null;
    });
  }

  function afterSignedIn(trigger) {
    if (!app.user) return;
    postSignup.trigger = trigger || '';
    var uid = app.user.id;
    app.profile = null;
    var cached = readCachedProfile(uid);
    if (cached) {
      applyProfile(cached);
    } else {
      showGate('loading');
    }
    fetchProfile(uid).then(function (profile) {
      if (!app.user || app.user.id !== uid) return;
      if (!profile) {
        if (!cached) showGate('noprofile');
        return;
      }
      applyProfile(profile);
      maybeApplyPendingReferral(uid);
    }).catch(function (err) {
      if (!app.user || app.user.id !== uid) return;
      if (cached) {
        if (computeView(cached) === 'app') setSyncStatus(isOnline() ? 'saved' : 'offline');
        return;
      }
      if (isNetworkError(err)) showGate('error', '인터넷 연결을 확인해 주세요.');
      else showGate('error', '회원 정보를 확인하지 못했어요. 잠시 후 다시 시도해 주세요.');
    });
  }

  // ---- 친구 초대: 가입·로그인 직후 대기 중인 초대 코드를 1회 자동 적용 ----
  function maybeApplyPendingReferral(uid) {
    if (referral.claiming) return;
    if (app.mode === 'preview') return;
    if (!app.user || !app.client || typeof app.client.rpc !== 'function') return;
    var code = pendingRefCode();
    if (!code) return;
    referral.claiming = true;
    Promise.resolve().then(function () {
      return app.client.rpc('claim_referral', { p_code: code });
    }).then(function (res) {
      referral.claiming = false;
      if (!app.user || (uid && app.user.id !== uid)) return;
      if (res && res.error) {
        // 네트워크·인증 일시 오류는 남겨 두고 다음 로그인 때 다시 시도, 그 외 오류는 무한 재시도 방지로 삭제
        if (!isNetworkError(res.error) && !isAuthError(res.error)) clearPendingRefCode();
        return;
      }
      var data = res && res.data;
      if (data && data.ok) {
        clearPendingRefCode();
        finishReferralBonus();
        return;
      }
      var reason = data && data.reason ? String(data.reason) : '';
      clearPendingRefCode();
      if (reason === 'invalid_code') {
        notifyReferralResult('초대 코드를 찾을 수 없어요. 코드를 다시 확인해 주세요.', 'err');
      }
    }).catch(function (err) {
      referral.claiming = false;
      if (isNetworkError(err)) return;
      clearPendingRefCode();
    });
  }

  // 초대 보상 지급 성공 → 프로필 만료일을 즉시 재조회해 반영하고 축하 배너·토스트를 띄운다.
  function finishReferralBonus() {
    var msg = REF_BONUS_TEXT;
    var uid = app.user ? app.user.id : null;
    var done = function () {
      if (app.view === 'app') {
        showRefBonusBanner(msg);
        showToast(msg);
      } else if (app.view === 'landing' || app.view === 'login' || app.view === 'signup' || app.view === 'loading') {
        app.gateNotice = msg;
        app.gateNoticeKind = 'ok';
      } else {
        showGate(app.view, msg, 'ok');
      }
    };
    if (!uid) { done(); return; }
    Promise.resolve().then(function () {
      return fetchProfile(uid);
    }).then(function (profile) {
      if (profile && app.user && app.user.id === uid) applyProfile(profile);
    }).catch(function () {}).then(done);
  }

  function notifyReferralResult(text, kind) {
    if (app.view === 'app') {
      showToast(text || '');
      return;
    }
    if (app.view === 'login' || app.view === 'signup') setGateMsg(text, kind);
    else if (app.view === 'landing') showLpNotice(text, kind);
    else {
      app.gateNotice = text || '';
      app.gateNoticeKind = kind || '';
      renderGate();
    }
  }

  function doLogin() {
    if (app.busy) return;
    var email = trim(readVal('gateEmail')).toLowerCase();
    var pw = readVal('gatePassword');
    if (!isValidEmail(email)) { setGateMsg('이메일을 올바르게 입력해 주세요.', 'err'); return; }
    if (!pw) { setGateMsg('비밀번호를 입력해 주세요.', 'err'); return; }
    app.busy = true;
    var btn = $('gateSubmit');
    setBusy(btn, true, '로그인 중...');
    setGateMsg('');
    Promise.resolve().then(function () {
      return app.client.auth.signInWithPassword({ email: email, password: pw });
    }).then(function (res) {
      app.busy = false;
      if (res && res.error) {
        setBusy(btn, false);
        setGateMsg(translateAuthError(res.error), 'err');
        return;
      }
      var data = (res && res.data) || {};
      var session = data.session || null;
      var user = (session && session.user) || data.user || null;
      if (!session || !user) {
        setBusy(btn, false);
        setGateMsg('로그인하지 못했어요. 이메일 인증을 확인해 주세요.', 'err');
        return;
      }
      app.session = session;
      app.user = user;
      afterSignedIn('login');
    }).catch(function (err) {
      app.busy = false;
      setBusy(btn, false);
      setGateMsg(translateAuthError(err), 'err');
    });
  }

  function doSignup() {
    if (app.busy) return;
    var email = trim(readVal('gateEmail')).toLowerCase();
    var pw = readVal('gatePassword');
    var name = trim(readVal('gateName')).slice(0, 30);
    var phone = trim(readVal('gatePhone')).slice(0, 30);
    if (!isValidEmail(email)) { setGateMsg('이메일 형식을 확인해 주세요.', 'err'); return; }
    if (pw.length < 6) { setGateMsg('비밀번호는 6자 이상으로 만들어 주세요.', 'err'); return; }
    if (!name) { setGateMsg('이름(또는 현장 닉네임)을 입력해 주세요.', 'err'); return; }
    app.busy = true;
    var btn = $('gateSubmit');
    setBusy(btn, true, '무료 체험 시작 중...');
    setGateMsg('');
    markPendingSignup('email', '');
    Promise.resolve().then(function () {
      return app.client.auth.signUp({
        email: email,
        password: pw,
        options: { data: { display_name: name, phone: phone } }
      });
    }).then(function (res) {
      app.busy = false;
      if (res && res.error) {
        clearPendingSignup();
        setBusy(btn, false);
        setGateMsg(translateAuthError(res.error), 'err');
        return;
      }
      var data = (res && res.data) || {};
      var session = data.session || null;
      var user = data.user || (session && session.user) || null;
      if (session && user) {
        app.session = session;
        app.user = user;
        afterSignedIn('signup');
      } else {
        // 이메일 인증이 켜져 있는 경우: 세션이 아직 없다 → 안내 화면
        app.pendingConfirmEmail = email;
        showGate('confirm');
      }
    }).catch(function (err) {
      app.busy = false;
      clearPendingSignup();
      setBusy(btn, false);
      setGateMsg(translateAuthError(err), 'err');
    });
  }

  function onGateRefresh() {
    if (app.refreshBusy) return;
    if (!app.user) { showGate('login'); return; }
    if (app.view === 'noprofile') {
      // 프로필이 아직 없을 수 있으니 다시 조회
      app.refreshBusy = true;
      var nb = $('gateRefresh'); setBusy(nb, true, '확인 중...');
      fetchProfile(app.user.id).then(function (profile) {
        app.refreshBusy = false;
        if (!profile) { setBusy(nb, false); setGateMsg('아직 회원 정보가 없어요. 잠시 후 다시 시도해 주세요.', ''); return; }
        applyProfile(profile);
      }).catch(function (err) {
        app.refreshBusy = false; setBusy(nb, false);
        setGateMsg(translateAuthError(err), 'err');
      });
      return;
    }
    app.refreshBusy = true;
    var btn = $('gateRefresh');
    setBusy(btn, true, '확인 중...');
    var uid = app.user.id;
    fetchProfile(uid).then(function (profile) {
      app.refreshBusy = false;
      if (!app.user || app.user.id !== uid) return;
      if (!profile) { setBusy(btn, false); setGateMsg('회원 정보를 찾지 못했어요. 잠시 후 다시 시도해 주세요.', 'err'); return; }
      var next = computeView(profile);
      if (next === 'app') { applyProfile(profile); return; }
      app.profile = profile;
      writeCachedProfile(profile);
      if (next !== app.view) { showGate(next); return; }
      setBusy(btn, false);
      if (next === 'pending') setGateMsg('아직 승인 대기 중이에요. 승인되면 바로 들어갈 수 있어요.', '');
      else if (next === 'expired') setGateMsg('아직 이용 기간이 만료된 상태예요.', '');
      else if (next === 'suspended') setGateMsg('아직 이용이 중지된 상태예요.', '');
      else setGateMsg('상태가 아직 바뀌지 않았어요.', '');
    }).catch(function (err) {
      app.refreshBusy = false;
      setBusy(btn, false);
      setGateMsg(translateAuthError(err), 'err');
    });
  }

  function doLogout(notice) {
    var uid = app.user ? app.user.id : null;
    closeAdmin();
    closeAccount();
    pauseSync();
    activity.lastSentAt = 0;
    app.session = null;
    app.user = null;
    app.profile = null;
    postSignup.checkedUid = null;
    postSignup.trigger = '';
    if (uid) removeCachedProfile(uid);
    hideHeaderExtras();
    var p = null;
    try { p = app.client.auth.signOut(); } catch (e) { p = null; }
    var done = function () {
      showGate('login', notice || '', notice ? 'ok' : '');
    };
    if (p && typeof p.then === 'function') p.then(done, done);
    else done();
  }

  function resumeSession() {
    Promise.resolve().then(function () {
      return app.client.auth.getSession();
    }).then(function (res) {
      var session = res && res.data ? res.data.session : null;
      if (session && session.user) {
        app.session = session;
        app.user = session.user;
        afterSignedIn('resume');
        if (sync.started && sync.dirty) syncNow();
        else if (sync.started && !sync.initialized) initialSync();
      } else {
        pauseSync();
        hideHeaderExtras();
        app.session = null; app.user = null; app.profile = null;
        showGate('login', '세션이 끝났어요. 다시 로그인해 주세요.', '');
      }
    }).catch(function () {});
  }

  // ------------------------------------------------------------ 8. 헤더 확장(배지·내 계정·회원 관리)
  function ensureHeaderExtras() {
    var top = $('topActions');
    if (!top) return;
    if (!headerEls.syncBadge) {
      var badge = mk('span', 'sync-badge idle', '');
      badge.id = 'syncBadge';
      badge.hidden = true;
      if (typeof top.insertBefore === 'function' && top.children && top.children.length) {
        top.insertBefore(badge, top.children[0]);
      } else {
        top.appendChild(badge);
      }
      headerEls.syncBadge = badge;

      var acc = mkBtn('내 계정', 'top-btn', openAccount, { 'data-action': 'open-account' });
      acc.id = 'btnAccount';
      top.appendChild(acc);
      headerEls.accountBtn = acc;

      var adm = mkBtn('회원 관리', 'top-btn', openAdmin, { 'data-action': 'open-admin' });
      adm.id = 'btnAdmin';
      adm.hidden = true;
      top.appendChild(adm);
      headerEls.adminBtn = adm;
    }
    updateHeaderExtras();
  }

  function isAdminProfile() {
    return !!(app.profile && app.profile.role === 'admin' && app.profile.status === 'active');
  }

  function updateHeaderExtras() {
    if (headerEls.syncBadge) headerEls.syncBadge.hidden = (app.view !== 'app') || sync.status === 'idle';
    if (headerEls.adminBtn) headerEls.adminBtn.hidden = !(app.view === 'app' && isAdminProfile());
    if (headerEls.accountBtn) {
      headerEls.accountBtn.hidden = app.view !== 'app';
      var label = displayNameOf() || userEmailOf() || '내 계정';
      headerEls.accountBtn.textContent = label;
    }
    renderTrialBanner();
  }

  function hideHeaderExtras() {
    if (headerEls.syncBadge) headerEls.syncBadge.hidden = true;
    if (headerEls.adminBtn) headerEls.adminBtn.hidden = true;
    if (headerEls.accountBtn) headerEls.accountBtn.hidden = true;
    hideTrialBanner();
  }

  function setSyncStatus(status) {
    sync.status = status;
    var b = headerEls.syncBadge;
    if (!b) return;
    if (status === 'idle') { b.hidden = true; return; }
    b.hidden = app.view !== 'app';
    b.className = 'sync-badge ' + status;
    b.textContent = status === 'saved' ? '동기화됨' : (status === 'saving' ? '저장 중...' : '오프라인');
    b.title = status === 'saved'
      ? '클라우드와 동기화됐어요.'
      : (status === 'saving'
        ? '클라우드에 저장하는 중이에요...'
        : '인터넷 연결을 기다리는 중이에요. 다시 연결되면 자동으로 저장됩니다.');
  }

  // ------------------------------------------------------------ 9. 클라우드 동기화
  function prepareLocalForUid(uid) {
    var lastUid = lsGet(META_PREFIX + 'lastUid');
    if (lastUid && lastUid !== uid) {
      // 이 기기에 남아 있는 다른 계정의 캐시 데이터 — 새 계정으로 새어나가지 않게 비우고 보관만 해 둔다.
      var prevKeys = collectLocalSnapshot().keys;
      if (countKeys(prevKeys) > 0) {
        writeArchive(lastUid, prevKeys);
        clearLocalAppKeys();
        reloadAppUi();
      }
      clearPendingUpload(lastUid);
    }
    lsSet(META_PREFIX + 'lastUid', uid);
  }

  function fetchStateRow(uid) {
    return Promise.resolve().then(function () {
      return app.client.from('user_app_state').select('data, updated_at').eq('user_id', uid).maybeSingle();
    }).then(function (res) {
      if (res && res.error) throw res.error;
      return res && res.data ? res.data : null;
    });
  }

  function pauseSync() {
    sync.started = false;
    sync.uid = null;
    sync.initialized = false;
    sync.savingNow = false;
    sync.dirty = false;
    sync.queued = false;
    sync.lastUploadedJson = null;
    sync.migration = null;
    if (sync.timer) { clearTimeout(sync.timer); sync.timer = null; }
    if (sync.retryTimer) { clearTimeout(sync.retryTimer); sync.retryTimer = null; }
    sync.status = 'idle';
    hideBanner();
    if (headerEls.syncBadge) headerEls.syncBadge.hidden = true;
  }

  function startSync() {
    if (!app.user) return;
    if (sync.started && sync.uid === app.user.id) return;
    pauseSync();
    sync.started = true;
    sync.uid = app.user.id;
    prepareLocalForUid(sync.uid);
    setSyncStatus(isOnline() ? 'saving' : 'offline');
    initialSync();
  }

  function initialSync() {
    if (!sync.started || !app.user) return;
    var uid = sync.uid;
    fetchStateRow(uid).then(function (row) {
      if (!sync.started || sync.uid !== uid) return;
      sync.initialized = true;
      // 이 기기에 아직 못 올린 오프라인 변경이 있으면 서버 데이터로 덮지 않고, 이 기기 데이터를 올린다.
      if (hasPendingUpload(uid)) {
        sync.dirty = true;
        setSyncStatus(isOnline() ? 'saving' : 'offline');
        syncNow();
        return;
      }
      var serverKeys = row && row.data && isObject(row.data.keys) ? normalizeKeys(row.data.keys) : null;
      if (serverKeys && countKeys(serverKeys) > 0) {
        // 서버 데이터가 있으면 서버가 기준: 로컬에 반영하고 화면을 다시 그린다.
        applySnapshotToLocal(serverKeys);
        sync.lastUploadedJson = canonicalKeysJson(serverKeys);
        sync.dirty = false;
        setSyncStatus('saved');
        return;
      }
      // 서버 데이터가 비어 있음
      var localSnap = collectLocalSnapshot();
      var localSiteCount = countSiteKeys(localSnap.keys);
      var localTotal = countKeys(localSnap.keys);
      if (localTotal === 0) {
        var archive = readArchive(uid);
        if (archive && countKeys(archive) > 0) {
          showBanner(countSiteKeys(archive), countKeys(archive), true);
          return;
        }
        setSyncStatus('saved');
        return;
      }
      if (wasMigrationSkipped(uid)) {
        sync.lastUploadedJson = canonicalKeysJson(localSnap.keys);
        setSyncStatus(isOnline() ? 'saved' : 'offline');
        return;
      }
      if (localSiteCount > 0) {
        showBanner(localSiteCount, localTotal, false);
        return;
      }
      // 현장은 없고 설정 값만 있는 경우: 조용히 올린다.
      sync.dirty = true;
      syncNow();
    }).catch(function () {
      if (!sync.started || sync.uid !== uid) return;
      sync.initialized = false;
      setSyncStatus('offline');
      scheduleRetry();
    });
  }

  function showBanner(siteCount, totalCount, fromArchive) {
    sync.migration = { siteCount: siteCount, totalCount: totalCount, fromArchive: !!fromArchive };
    clearNode(bannerEl);
    var title = mk('p', 'restore-title', (fromArchive ? '이 기기에 보관된 기존 현장 기록 ' : '이 기기에 저장된 기존 현장 기록 ') +
      siteCount + '건을 내 계정으로 옮길까요?');
    var text = mk('p', 'restore-text', '옮기면 다른 기기에서 로그인해도 그대로 이어서 볼 수 있어요. (현장 ' + siteCount + '건 · 저장 항목 ' + totalCount + '개)');
    var actions = mk('div', 'restore-actions');
    var yes = mkBtn('내 계정으로 옮기기', 'btn-primary', onMigrateYes, { 'data-action': 'migrate-yes' });
    if (yes.style) yes.style.minHeight = '44px';
    var skip = mkBtn('건너뛰기', 'btn-sub', onMigrateSkip, { 'data-action': 'migrate-skip' });
    actions.appendChild(yes);
    actions.appendChild(skip);
    bannerEl.appendChild(title);
    bannerEl.appendChild(text);
    bannerEl.appendChild(actions);

    attachBanner();
    bannerEl.hidden = false;
    setSyncStatus('idle');   // 결정 전에는 배지를 숨긴다
  }

  // 배너는 앱 헤더 바로 아래에 둔다(헤더는 #appWrap 의 첫 번째 자식).
  function attachBanner() {
    if (!bannerEl) return;
    var wrap = $('appWrap');
    if (!wrap) {
      if (doc.body && bannerEl.parentNode !== doc.body) doc.body.appendChild(bannerEl);
      return;
    }
    if (bannerEl.parentNode === wrap) return;
    if (typeof wrap.insertBefore === 'function' && wrap.children && wrap.children.length > 1) {
      wrap.insertBefore(bannerEl, wrap.children[1]);
    } else if (wrap.appendChild) {
      wrap.appendChild(bannerEl);
    }
  }

  function hideBanner() {
    sync.migration = null;
    if (bannerEl) bannerEl.hidden = true;
  }

  // 친구 초대 보너스 축하 배너 — 앱 헤더 바로 아래(#appWrap 두 번째 자리)에 둔다.
  function attachRefBonusBanner() {
    if (!refBonusEl) return;
    var wrap = $('appWrap');
    if (!wrap) {
      if (doc.body && refBonusEl.parentNode !== doc.body) doc.body.appendChild(refBonusEl);
      return;
    }
    if (refBonusEl.parentNode === wrap) return;
    if (typeof wrap.insertBefore === 'function' && wrap.children && wrap.children.length > 1) {
      wrap.insertBefore(refBonusEl, wrap.children[1]);
    } else if (wrap.appendChild) {
      wrap.appendChild(refBonusEl);
    }
  }

  function showRefBonusBanner(text) {
    if (!refBonusEl) return;
    var t = refBonusEl.querySelector ? refBonusEl.querySelector('.ref-bonus-text') : null;
    if (t) t.textContent = text || REF_BONUS_TEXT;
    attachRefBonusBanner();
    refBonusEl.hidden = false;
  }

  function hideRefBonusBanner() {
    if (refBonusEl) refBonusEl.hidden = true;
  }

  // ---- 체험·이용 만료 예고 배너 (앱 메인 화면 상단, D-10 ~ D-0) ----
  //  · 노출: 로그인 + app.view === 'app' + 관리자 아님 + expires_at 유효(평생 무료 NULL 제외) + 체험 모드 아님 + 남은 일수 <= 10
  //  · 닫기: sessionStorage 에 오늘 날짜(YYYY-MM-DD)만 저장 — 같은 세션(같은 날)에는 다시 뜨지 않는다.
  function todayYmd() {
    var d = new Date();
    return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate());
  }
  function expiresDaysLeft(p) {
    if (!p || !p.expires_at) return null;
    var t = new Date(p.expires_at).getTime();
    if (!isFinite(t)) return null;
    // 만료일이 오늘인데 아직 안 끝났으면(예: 오늘 23:59 만료) 남은 시간과 상관없이 D-0 '오늘 만료돼요'.
    if (fmtDate(p.expires_at) === todayYmd()) return 0;
    return Math.max(0, Math.ceil((t - Date.now()) / DAY));
  }
  function trialBannerDismissedToday() {
    try { return win.sessionStorage.getItem(TRIAL_DISMISS_KEY) === todayYmd(); } catch (e) { return false; }
  }
  function trialBannerInfo() {
    if (app.view !== 'app' || !app.user) return null;
    if (demo.active) return null;
    var p = app.profile;
    if (!p || p.status !== 'active' || p.role === 'admin') return null;
    if (!p.expires_at) return null;
    var days = expiresDaysLeft(p);
    if (days === null || days > TRIAL_WARN_DAYS) return null;
    return { days: days, urgent: days <= TRIAL_URGENT_DAYS };
  }
  function hideTrialBanner() {
    if (trialBannerEl) trialBannerEl.hidden = true;
  }
  function dismissTrialBanner() {
    try { win.sessionStorage.setItem(TRIAL_DISMISS_KEY, todayYmd()); } catch (e) {}
    hideTrialBanner();
  }
  function attachTrialBanner() {
    if (!trialBannerEl) return;
    var wrap = $('appWrap');
    if (!wrap) {
      if (doc.body && trialBannerEl.parentNode !== doc.body) doc.body.appendChild(trialBannerEl);
      return;
    }
    if (trialBannerEl.parentNode === wrap) return;
    if (typeof wrap.insertBefore === 'function' && wrap.children && wrap.children.length > 1) {
      wrap.insertBefore(trialBannerEl, wrap.children[1]);
    } else if (wrap.appendChild) {
      wrap.appendChild(trialBannerEl);
    }
  }
  function renderTrialBanner() {
    if (!trialBannerEl) return;
    var info = trialBannerInfo();
    if (!info || trialBannerDismissedToday()) { hideTrialBanner(); return; }
    clearNode(trialBannerEl);
    trialBannerEl.className = 'trial-banner ' + (info.urgent ? 'is-urgent' : 'is-calm');
    var text;
    if (info.urgent) {
      text = info.days === 0
        ? '오늘 만료돼요 · 저장한 현장은 안전해요'
        : '곧 만료돼요 (D-' + info.days + ') · 저장한 현장은 안전해요';
    } else {
      text = '이용 기간 D-' + info.days + ' · 끊김 없이 이어 쓰기';
    }
    trialBannerEl.appendChild(mk('span', 'trial-banner-text', text));
    var actionLabel = info.urgent ? '연장하기' : '이용권 보기';
    var payBtn = mkBtn(actionLabel, 'trial-banner-btn', function () { openPayGuideModal(payBtn); }, { 'data-action': 'trial-banner-pay' });
    payBtn.id = 'trialBannerBtn';
    trialBannerEl.appendChild(payBtn);
    // 2.2.39: 결제 후 이 화면으로 돌아왔을 때 바로 재확인하는 버튼
    var checkBtn = mkBtn(TRIAL_CHECK_LABEL, 'trial-banner-check', function () { checkPaymentNow(true); }, { 'data-action': 'trial-banner-check', 'aria-label': '결제 확인 — 이용권 상태를 지금 새로 확인' });
    checkBtn.id = 'trialBannerCheck';
    trialBannerEl.appendChild(checkBtn);
    var closeBtn = mkBtn('×', 'trial-banner-close', dismissTrialBanner, { 'data-action': 'trial-banner-close', 'aria-label': '만료 안내 닫기' });
    closeBtn.id = 'trialBannerClose';
    trialBannerEl.appendChild(closeBtn);
    attachTrialBanner();
    trialBannerEl.hidden = false;
  }

  function onMigrateYes() {
    var m = sync.migration;
    if (!m) return;
    var uid = sync.uid;
    hideBanner();
    if (m.fromArchive) {
      var archived = readArchive(uid);
      if (archived && countKeys(archived) > 0) {
        clearLocalAppKeys();
        for (var k in archived) if (hasOwn(archived, k)) lsSet(k, archived[k]);
        reloadAppUi();
      }
      clearArchive(uid);
    }
    clearMigrationSkipped(uid);
    sync.dirty = true;
    sync.queued = false;
    setSyncStatus('saving');
    syncNow();
  }

  function onMigrateSkip() {
    if (!sync.migration) return;
    hideBanner();
    setMigrationSkipped(sync.uid);
    var snap = collectLocalSnapshot();
    sync.lastUploadedJson = canonicalKeysJson(snap.keys);
    setSyncStatus(isOnline() ? 'saved' : 'offline');
  }

  function scheduleRetry() {
    if (sync.retryTimer) return;
    sync.retryTimer = setTimeout(function () {
      sync.retryTimer = null;
      if (app.view !== 'app' || !sync.started) return;
      if (!sync.initialized) initialSync();
      else if (sync.dirty) syncNow();
    }, RETRY_DELAY);
  }

  function handleSyncAuthError(err) {
    var uid = app.user ? app.user.id : null;
    if (!uid) return;
    var isRls = err && String(err.code || '') === '42501';
    fetchProfile(uid).then(function (profile) {
      if (!profile || !app.user || app.user.id !== uid) return;
      var next = computeView(profile);
      if (next !== 'app') { applyProfile(profile); return; }
      app.profile = profile;
      writeCachedProfile(profile);
      updateHeaderExtras();
      if (!isRls) {
        doLogout('세션이 만료됐어요. 다시 로그인해 주세요.');
      } else {
        // 아직 사용중인데 RLS 가 막혔다면 일시 문제로 보고 오프라인 배지 + 재시도
        sync.dirty = true;
        setSyncStatus('offline');
        scheduleRetry();
      }
    }).catch(function () {
      sync.dirty = true;
      setSyncStatus('offline');
      scheduleRetry();
    });
  }

  function syncNow() {
    if (app.view !== 'app' || !sync.started || !app.user) return;
    if (sync.savingNow) { sync.queued = true; return; }
    var uid = sync.uid;
    var snap = collectLocalSnapshot();
    var json = canonicalKeysJson(snap.keys);
    if (sync.lastUploadedJson !== null && json === sync.lastUploadedJson) {
      sync.dirty = false;
      setSyncStatus(isOnline() ? 'saved' : 'offline');
      return;
    }
    if (!isOnline()) {
      sync.dirty = true;
      setSyncStatus('offline');
      scheduleRetry();
      return;
    }
    sync.savingNow = true;
    sync.dirty = false;
    setSyncStatus('saving');
    var payload = {
      user_id: uid,
      data: snap,
      updated_at: new Date().toISOString()
    };
    var p;
    try {
      p = app.client.from('user_app_state').upsert(payload, { onConflict: 'user_id' });
    } catch (e) {
      sync.savingNow = false;
      sync.dirty = true;
      setSyncStatus('offline');
      scheduleRetry();
      return;
    }
    Promise.resolve(p).then(function (res) {
      sync.savingNow = false;
      if (!sync.started || sync.uid !== uid) return;
      if (res && res.error) {
        if (isNetworkError(res.error)) {
          sync.dirty = true;
          setSyncStatus('offline');
          scheduleRetry();
        } else if (isAuthError(res.error)) {
          handleSyncAuthError(res.error);
        } else {
          sync.dirty = true;
          setSyncStatus('offline');
          scheduleRetry();
        }
        if (sync.queued) { sync.queued = false; if (sync.dirty) syncNow(); }
        return;
      }
      sync.lastUploadedJson = json;
      if (sync.dirty || sync.queued) {
        sync.queued = false;
        syncNow();
      } else {
        clearPendingUpload(uid);
        setSyncStatus(isOnline() ? 'saved' : 'offline');
      }
    }, function (err) {
      sync.savingNow = false;
      if (!sync.started || sync.uid !== uid) return;
      if (isAuthError(err) && !isNetworkError(err)) {
        handleSyncAuthError(err);
      } else {
        sync.dirty = true;
        setSyncStatus('offline');
        scheduleRetry();
      }
      if (sync.queued) { sync.queued = false; if (sync.dirty) syncNow(); }
    });
  }

  // 앱(index.html)이 localStorage 에 쓸 때마다 호출하는 훅
  function onLocalChange(key) {
    if (app.view !== 'app' || !sync.started) return;
    if (typeof key === 'string' && key.indexOf(LOCAL_PREFIX) !== 0) return;
    if (sync.migration) hideBanner();
    sync.dirty = true;
    markPendingUpload(sync.uid);
    if (sync.timer) clearTimeout(sync.timer);
    setSyncStatus(isOnline() ? 'saving' : 'offline');
    sync.timer = setTimeout(function () {
      sync.timer = null;
      syncNow();
    }, SAVE_DEBOUNCE);
  }

  function onOnline() {
    if (app.view !== 'app' || !sync.started) return;
    if (!app.session) { resumeSession(); return; }
    if (!sync.initialized) { setSyncStatus('saving'); initialSync(); }
    else if (sync.dirty) syncNow();
    else setSyncStatus('saved');
    silentProfileCheck();
  }

  function onOffline() {
    if (app.view !== 'app' || !sync.started) return;
    setSyncStatus('offline');
  }

  // 2.2.39: 결제 후 복귀(탭이 다시 보임·창 포커스) 시 3초 디바운스로 프로필을 바로 다시 확인한다.
  var returnCheckTimer = null;
  function scheduleReturnProfileCheck() {
    if (!app.user) return;
    if (!(app.view === 'app' || app.view === 'expired' || app.view === 'pending' || app.view === 'suspended' || app.view === 'noprofile')) return;
    if (returnCheckTimer) clearTimeout(returnCheckTimer);
    returnCheckTimer = setTimeout(function () {
      returnCheckTimer = null;
      silentProfileCheck();
    }, 3000);
  }

  function expiryMsOf(profile) {
    if (!profile || !profile.expires_at) return null;
    var t = new Date(profile.expires_at).getTime();
    return isFinite(t) ? t : null;
  }

  // manual=true(배너 [결제 확인] 버튼) — 바뀌었든 아니든 결과를 토스트로 알려 준다.
  function checkPaymentNow(manual) {
    if (!app.user) return Promise.resolve(false);
    var inApp = app.view === 'app';
    var onGate = app.view === 'expired' || app.view === 'pending' || app.view === 'suspended' || app.view === 'noprofile';
    if (!inApp && !onGate) return Promise.resolve(false);
    var uid = app.user.id;
    var prevExp = expiryMsOf(app.profile);
    return fetchProfile(uid).then(function (profile) {
      if (!profile || !app.user || app.user.id !== uid) return false;
      var next = computeView(profile);
      var newExp = expiryMsOf(profile);
      var changed = prevExp !== null && newExp !== null && newExp > prevExp + 60000;
      if (!inApp) {
        if (next !== app.view) {
          applyProfile(profile);
          if (manual) showToast(next === 'app' ? TRIAL_CHECK_TOAST_OK : TRIAL_CHECK_TOAST_WAIT);
          return next === 'app';
        }
        if (manual) showToast(TRIAL_CHECK_TOAST_WAIT);
        return false;
      }
      if (next !== 'app') { applyProfile(profile); return false; }
      app.profile = profile;
      writeCachedProfile(profile);
      updateHeaderExtras();
      if (changed || manual) {
        if (changed) {
          var left = expiresDaysLeft(profile);
          showToast(TRIAL_CHECK_TOAST_OK + (left !== null ? ' (D-' + left + ')' : ''));
        } else {
          showToast(TRIAL_CHECK_TOAST_WAIT);
        }
      }
      return changed;
    }).catch(function () {
      if (manual) showToast('결제 확인에 실패했어요. 인터넷 연결을 확인해 주세요.');
      return false;
    });
  }

  function silentProfileCheck() {
    checkPaymentNow(false);
  }

  // ------------------------------------------------------------ 9-1. 익명 방문·온보딩 이탈 카운터
  //  · 비로그인 랜딩 화면에서만, 화면을 막지 않는 fire-and-forget 으로 record_landing_event() 를 부른다.
  //  · 개인정보 없음: localStorage 'dobae_vid' 의 랜덤 UUID(실패 시 메모리 임시 ID)와
  //    document.referrer 의 호스트명만 보낸다. 실패(오프라인·권한·미리보기)는 조용히 무시한다.
  function makeVisitorId() {
    try {
      if (win.crypto && typeof win.crypto.randomUUID === 'function') return String(win.crypto.randomUUID());
    } catch (e) {}
    var s = 'vid-';
    for (var i = 0; i < 4; i++) s += Math.floor((1 + Math.random()) * 0x10000).toString(16).slice(1);
    return s;
  }

  function lpVisitorId() {
    var v = lsGet(VISITOR_KEY);
    if (v && v.length >= 8 && v.length <= 64) return v;
    if (!visitorMemId) {
      visitorMemId = makeVisitorId();
      lsSet(VISITOR_KEY, visitorMemId);
    }
    return visitorMemId;
  }

  // document.referrer 에서 호스트명만 추출한다(예: band.us, cafe.naver.com). 직접 접속이면 null.
  function lpReferrerHost() {
    try {
      var r = String(doc.referrer || '');
      if (!r) return null;
      var h = '';
      if (typeof win.URL === 'function') {
        h = new win.URL(r).hostname || '';
      } else {
        var m = /^[a-z][a-z0-9+.-]*:\/\/([^\/:?#]+)/i.exec(r);
        h = m ? m[1] : '';
      }
      h = h.toLowerCase().replace(/[^a-z0-9.-]/g, '').slice(0, 100);
      return h || null;
    } catch (e) { return null; }
  }

  // sendLandingEvent — record_landing_event RPC 호출부
  function lpTrack(event) {
    try {
      if (LP_EVENT_NAMES.indexOf(event) === -1) return;
      if (statsExcluded()) return;                   // 관리자 기기·?notrack=1 이면 RPC 를 전혀 부르지 않는다
      if (app.mode !== 'cloud') return;              // 미리보기(모의) 모드에서는 서버로 보내지 않는다
      if (app.session || app.user) return;           // 로그인·관리자 세션에서는 보내지 않는다
      if (!app.client || typeof app.client.rpc !== 'function') return;
      if (landingSent[event]) return;                // 페이지 로드당 이벤트당 1회
      landingSent[event] = true;
      var payload = { p_visitor_id: lpVisitorId(), p_event: event };
      if (event === 'landing_view') payload.p_referrer_host = lpReferrerHost();
      var p = app.client.rpc('record_landing_event', payload);
      if (p && typeof p.then === 'function') p.then(function () {}, function () {});
      else if (p && typeof p.catch === 'function') p.catch(function () {});
    } catch (e) {}
  }

  // 접속 기록 전송 — 관리자 [회원 관리] 에서만 보이는 최근 접속·접속 횟수를 위해
  // 로그인 세션이 살아 있는 클라우드 모드에서만, 소리 없이 record_my_activity() 를 부른다.
  // 실패해도(오프라인·권한·일시 오류) 아무 표시도 하지 않고 앱 사용을 막지 않는다.
  // 미리보기(데모) 모드에서는 호출하지 않는다.
  function recordMyActivity() {
    if (app.mode !== 'cloud') return;
    if (app.view !== 'app' || !app.session || !app.user || !app.client) return;
    if ((Date.now() - activity.lastSentAt) < ACTIVITY_GAP) return;
    activity.lastSentAt = Date.now();
    try {
      var p = app.client.rpc('record_my_activity');
      if (p && typeof p.then === 'function') p.then(function () {}, function () {});
      else if (p && typeof p.catch === 'function') p.catch(function () {});
    } catch (e) {}
  }

  // ------------------------------------------------------------ 9-2. 체험 모드 (가입 없이 가상 현장 '한빛 아파트')
  //  · 아래 샘플은 100% 가상 데이터다(실제 현장·직원·계정과 무관).
  //  · 체험 중에는 index.html 의 dobae:* 저장이 demo.data(메모리 맵)로만 오가고,
  //    localStorage 의 실제 dobae:* 키 · Supabase(DB/RPC) · 로그인 세션은 전혀 건드리지 않는다.
  var DEMO_SITE_ID = 'sample_hanbit';
  var DEMO_RATES = { ceiling: 37, roomCeil: 60, livingCeil: 40, wall: 63, wallBase: 90, tex: 10, roomJeongbae: 0, livingJeongbae: 100 };
  var DEMO_STAFF = [
    { id: 'st_kim', name: '김기사', wage: 280000, wageHistory: [] },
    { id: 'st_park', name: '박기사', wage: 250000, wageHistory: [] },
    { id: 'st_lee', name: '이기사', wage: 150000, wageHistory: [] }
  ];
  var DEMO_TYPES = [
    { id: 'ty34', name: '34평', pyeongs: 34, unitPrice: 11000, units: 40, scope: 'all', texOutsourced: false },
    { id: 'ty25', name: '25평', pyeongs: 25, unitPrice: 11000, units: 20, scope: 'all', texOutsourced: true }
  ];
  // 체험 모드는 일일 진행도·직원 공수·식대·기타경비·중간정산 기록을 모두 비워 둔다.
  //  → 오늘 0원 · 누적 0%에서 시작해 반장님이 직접 + 버튼을 눌러 보며 숫자가 올라가는 걸 체험한다.
  // 오늘 날짜(KST 기준 YYYY-MM-DD) — 체험 진입 시 오늘 날짜로 연다.
  function demoTodayYmd() {
    try {
      var now = new Date();
      var kst = new Date(now.getTime() + (now.getTimezoneOffset() * 60000) + 9 * 3600000);
      return kst.getFullYear() + '-' + pad2(kst.getMonth() + 1) + '-' + pad2(kst.getDate());
    } catch (e) {
      return fmtDate(new Date().toISOString()) || '';
    }
  }

  function demoCopyRates() {
    return {
      ceiling: DEMO_RATES.ceiling, roomCeil: DEMO_RATES.roomCeil, livingCeil: DEMO_RATES.livingCeil,
      wall: DEMO_RATES.wall, wallBase: DEMO_RATES.wallBase, tex: DEMO_RATES.tex,
      roomJeongbae: DEMO_RATES.roomJeongbae, livingJeongbae: DEMO_RATES.livingJeongbae
    };
  }

  // 체험 진입·초기화 때마다 깨끗한 가상 데이터로 새로 만든다(이전 체험 수정 내용은 남지 않음).
  function buildDemoData() {
    var daily = {};   // 일일 진행도·출근 공수·식대·기타경비 기록 없음(모두 0에서 시작)
    var types = [];
    for (var t = 0; t < DEMO_TYPES.length; t++) {
      var dt = DEMO_TYPES[t];
      types.push({ id: dt.id, name: dt.name, pyeongs: dt.pyeongs, unitPrice: dt.unitPrice, units: dt.units, scope: dt.scope, texOutsourced: dt.texOutsourced, rates: demoCopyRates() });
    }
    var staff = [];
    for (var s = 0; s < DEMO_STAFF.length; s++) {
      staff.push({ id: DEMO_STAFF[s].id, name: DEMO_STAFF[s].name, wage: DEMO_STAFF[s].wage, wageHistory: [] });
    }
    var site = {
      name: '한빛 아파트',
      date: demoTodayYmd(),
      types: types,
      pyeongs: 34,
      unitPrice: 11000,
      units: 40,
      contract: 0,
      contractManual: false,
      scope: 'all',
      rates: demoCopyRates(),
      paid: false,
      done: false,
      memo: '신축 전체 도배 · 34평 40세대 / 25평 20세대',
      settlements: [],   // 중간정산(입금) 기록 없음
      staff: staff,
      daily: daily
    };
    var presets = [];
    for (var p = 0; p < DEMO_STAFF.length; p++) presets.push({ name: DEMO_STAFF[p].name, dailyWage: DEMO_STAFF[p].wage });
    var data = {};
    data['dobae:site:' + DEMO_SITE_ID] = JSON.stringify(site);
    data['dobae:setting:staffPresets'] = JSON.stringify(presets);
    data['dobae:setting:lastRates'] = JSON.stringify(demoCopyRates());
    return data;
  }

  // index.html 이 체험 중에만 쓰는 메모리 저장소 어댑터 (평소에는 null → 실제 localStorage 그대로 사용)
  function demoStoreApi() {
    if (!demo.active || !demo.data) return null;
    return {
      getItem: function (key) { return hasOwn(demo.data, key) ? demo.data[key] : null; },
      setItem: function (key, value) { demo.data[key] = String(value); return true; },
      removeItem: function (key) { if (hasOwn(demo.data, key)) delete demo.data[key]; },
      keys: function () {
        var out = [];
        for (var k in demo.data) if (hasOwn(demo.data, k)) out.push(k);
        return out;
      }
    };
  }

  function syncDemoBannerPad() {
    if (!demo.bannerEl || demo.bannerEl.hidden) return;
    var h = 44;
    try {
      var r = demo.bannerEl.getBoundingClientRect();
      if (r && r.height) h = Math.max(1, Math.round(r.height));
    } catch (e) {}
    try { doc.documentElement.style.setProperty('--dobae-demo-banner-h', h + 'px'); } catch (e) {}
  }

  function ensureDemoBanner() {
    if (!demo.bannerEl) {
      var b = mk('div', 'demo-banner');
      b.id = 'demoBanner';
      b.setAttribute('role', 'region');
      b.setAttribute('aria-label', '체험 모드 안내');
      var lab = mk('div', 'demo-banner-label');
      var ic = mk('span', 'demo-banner-ic', '🧪');
      ic.setAttribute('aria-hidden', 'true');
      lab.appendChild(ic);
      lab.appendChild(mk('span', 'demo-label-long', '체험 중 · 세대 수나 공수를 눌러 보세요!'));
      lab.appendChild(mk('span', 'demo-label-short', '체험 중'));
      b.appendChild(lab);
      var acts = mk('div', 'demo-banner-acts');
      var go = mkBtn('', 'demo-banner-go', function () { exitDemoToAuth(); }, { 'data-action': 'demo-signup', 'aria-label': '내 현장으로 30일 무료 시작하기 — 가입/로그인 열기' });
      go.id = 'demoBannerSignup';
      go.appendChild(mk('span', 'demo-long', '내 현장으로 30일 무료 시작하기'));
      go.appendChild(mk('span', 'demo-short', '30일 무료 시작'));
      acts.appendChild(go);
      var out = mkBtn('나가기', 'demo-banner-exit', function () { exitDemo(0); }, { 'data-action': 'demo-exit' });
      out.id = 'demoBannerExit';
      acts.appendChild(out);
      b.appendChild(acts);
      doc.body.appendChild(b);
      demo.bannerEl = b;
      demo.resizeHandler = function () { syncDemoBannerPad(); };
      if (win.addEventListener) win.addEventListener('resize', demo.resizeHandler);
    }
    demo.bannerEl.hidden = false;
    syncDemoBannerPad();
    if (typeof win.requestAnimationFrame === 'function') win.requestAnimationFrame(syncDemoBannerPad);
  }

  function hideDemoBanner() {
    if (demo.bannerEl) demo.bannerEl.hidden = true;
  }

  function showDemoToast(text) {
    var el = doc.getElementById('appToast');
    if (!el) return;
    el.textContent = text || '';
    el.hidden = false;
    if (el.classList) el.classList.add('show');
    if (demo.toastTimer) clearTimeout(demo.toastTimer);
    demo.toastTimer = setTimeout(function () {
      demo.toastTimer = null;
      if (el.classList) el.classList.remove('show');
      el.hidden = true;
    }, 2400);
  }

  // 체험 중에는 백업·불러오기·정산서 내보내기·계정/관리자 버튼을 짧은 안내로 가볍게 막는다.
  function onDemoClickCapture(ev) {
    if (!demo.active || !ev || !ev.target || !ev.target.closest) return;
    var hit = null;
    try { hit = ev.target.closest('#btnBackup, #btnRestore, #btnCsv, #btnCsvSettle, #btnAccount, #btnAdmin'); } catch (e) {}
    if (!hit) return;
    ev.preventDefault();
    ev.stopPropagation();
    if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
    showDemoToast('가입 후 사용할 수 있어요.');
  }

  // 체험 진입 직후: 가상 현장 카드를 열고 오늘 날짜(KST)로 맞춰 바로 눌러 볼 수 있게 한다.
  function focusDemoSite() {
    if (!demo.active) return;
    var card = doc.querySelector('#siteList .site-main');
    if (!card) {
      var allBtn = doc.getElementById('btnAll');
      if (allBtn) { try { allBtn.click(); } catch (e) {} }
      card = doc.querySelector('#siteList .site-main');
    }
    if (!card) {
      var fchip = doc.querySelector('#filterChips .chip[data-filter="all"]');
      if (fchip) { try { fchip.click(); } catch (e) {} }
      card = doc.querySelector('#siteList .site-main');
    }
    if (card) { try { card.click(); } catch (e) {} }
    var d = doc.getElementById('dayDate');
    if (d) {
      d.value = demoTodayYmd();
      try { d.dispatchEvent(new Event('input', { bubbles: true })); } catch (e) {}
      try { d.dispatchEvent(new Event('change', { bubbles: true })); } catch (e) {}
    }
    try { win.scrollTo(0, 0); } catch (e) {}
  }

  function enterDemo() {
    if (app.busy) return;
    if (app.user || app.session) return;   // 이미 로그인된 세션이 있으면 체험 모드로 덮지 않는다
    lpTrack('demo_start');                 // '가입 없이 먼저 써보기' 클릭 익명 집계(관리자 기기·?notrack=1 은 제외)
    if (lpCarCleanup) { try { lpCarCleanup(); } catch (e) {} lpCarCleanup = null; }
    demo.active = true;
    demo.data = buildDemoData();           // 매번 깔끔한 가상 데이터로 리셋
    app.view = 'demo';
    app.gateNotice = '';
    app.gateNoticeKind = '';
    if (doc.body && doc.body.classList) {
      doc.body.classList.remove('dobae-locked');
      doc.body.classList.add('dobae-demo-active');
    }
    if (gateEl) gateEl.hidden = true;
    ensureDemoBanner();
    updateHeaderExtras();
    try { if (win.DobaeApp && typeof win.DobaeApp.reloadFromStorage === 'function') win.DobaeApp.reloadFromStorage(); } catch (e) {}
    if (typeof setTimeout === 'function') {
      setTimeout(function () {
        focusDemoSite();
        // 가상 현장이 열려 화면이 자리 잡은 뒤 🎮 체험 튜토리얼 1단계 시작 (체험 진입마다 1회)
        setTimeout(function () {
          try {
            if (demo.active && !demoDataPending() && win.DobaeApp && typeof win.DobaeApp.startDemoTour === 'function') win.DobaeApp.startDemoTour();
          } catch (e) {}
        }, 480);
      }, 0);
    }
  }

  // 체험 데이터가 아직 비워진 직후(체험이 끝난 뒤)인지 — setTimeout 콜백이 늦게 돌 때의 안전장치
  function demoDataPending() {
    if (!demo.active || !demo.data || !demo.data['dobae:site:' + DEMO_SITE_ID]) return true;
    return false;
  }

  // 체험 종료 공통 정리: 메모리 저장소를 비우고 원래 localStorage 데이터로 화면을 되돌린다.
  function teardownDemo() {
    var wasActive = demo.active;
    if (win.DobaeApp && typeof win.DobaeApp.stopTour === 'function') { try { win.DobaeApp.stopTour(); } catch (e) {} }
    demo.active = false;
    demo.data = null;
    if (doc.body && doc.body.classList) doc.body.classList.remove('dobae-demo-active');
    hideDemoBanner();
    try {
      if (doc.documentElement && doc.documentElement.style && doc.documentElement.style.removeProperty) {
        doc.documentElement.style.removeProperty('--dobae-demo-banner-h');
      }
    } catch (e) {}
    if (wasActive) {
      try { if (win.DobaeApp && typeof win.DobaeApp.reloadFromStorage === 'function') win.DobaeApp.reloadFromStorage(); } catch (e) {}
    }
  }

  // 체험 종료: landingSlide(0=1장, 3=4장 시작 화면) 위치의 랜딩으로 돌아간다.
  function exitDemo(landingSlide) {
    teardownDemo();
    pendingLandingSlide = (typeof landingSlide === 'number' && landingSlide >= 0) ? landingSlide : 0;
    showGate('landing');
  }

  // 체험 배너 [내 현장으로 30일 무료 시작하기]: 체험을 닫고 가입/로그인 시트를 바로 연다.
  //  · 서버(Supabase) 호출 0건 — 화면만 바꾸며, 실제 로그인은 사용자가 버튼을 눌러야 시작된다.
  function exitDemoToAuth() {
    teardownDemo();
    pendingLandingSlide = -1;
    showGate('signup');
  }

  // ------------------------------------------------------------ 10. 내 계정 모달
  function openAccount() {
    if (app.view !== 'app' || !app.user) return;
    renderAccount();
    app.accountOpen = true;
    accountEl.hidden = false;
    if (doc.body.classList) doc.body.classList.add('dobae-modal-open');
    cloudNavPush('account', closeAccount);
  }

  function closeAccount() {
    cloudNavRemove('account');
    app.accountOpen = false;
    if (accountEl) accountEl.hidden = true;
    if (!admin.open && !payModalEl && doc.body.classList) doc.body.classList.remove('dobae-modal-open');
  }

  function setAccMsg(text, kind) {
    var m = $('accMsg');
    if (!m) return;
    m.textContent = text || '';
    m.className = 'msg' + (kind ? ' ' + kind : '');
  }

  // 내 계정 — 이용 만료일 옆 남은 일수 배지 ('D-N' 또는 '평생 이용')
  function accountExpiryBadge(p) {
    if (!p || !p.expires_at) return { text: '평생 이용', cls: ' is-lifetime' };
    var days = expiresDaysLeft(p);
    if (days === null) return { text: '평생 이용', cls: ' is-lifetime' };
    var cls = days <= TRIAL_URGENT_DAYS ? ' is-urgent' : (days <= TRIAL_WARN_DAYS ? ' is-soon' : '');
    return { text: 'D-' + days, cls: cls };
  }

  function renderAccount() {
    clearNode(accountEl);
    var card = mk('div', 'dobae-modal-card');
    var head = mk('div', 'dobae-modal-head');
    head.appendChild(mk('h3', null, '내 계정'));
    var closeBtn = mkBtn('닫기', 'top-btn', closeAccount, { 'data-action': 'close-account' });
    closeBtn.id = 'btnAccountClose';
    head.appendChild(closeBtn);
    card.appendChild(head);

    var p = app.profile || {};
    var exp = p.expires_at ? fmtDateKo(p.expires_at) : '평생 이용';
    var info = mk('div', 'acc-line');
    info.appendChild(mk('span', 'adm-badge active', '사용중'));
    info.appendChild(mk('span', 'acc-email', emailLabelOf()));
    card.appendChild(info);
    if (!userEmailOf()) {
      card.appendChild(mk('p', 'hint', '카카오에서 이메일 제공에 동의하지 않아 이메일이 저장되지 않았어요. 이름·휴대폰은 아래에서 수정할 수 있어요.'));
    }
    var expLine = mk('p', 'hint acc-exp-line');
    expLine.id = 'accExpLine';
    expLine.appendChild(doc.createTextNode('이용 만료일: ' + exp));
    var expBadge = accountExpiryBadge(p);
    var expBadgeEl = mk('span', 'acc-exp-badge' + expBadge.cls, expBadge.text);
    expBadgeEl.id = 'accExpBadge';
    expLine.appendChild(expBadgeEl);
    card.appendChild(expLine);
    var renewBox = accountRenewBlock(p);
    if (renewBox) card.appendChild(renewBox);
    var refCard = buildAccountReferralCard();
    if (refCard) card.appendChild(refCard);
    feedback.category = '불편';
    feedback.sending = false;
    var fbCard = buildAccountFeedbackCard();
    if (fbCard) card.appendChild(fbCard);

    var nameInp = mkInput('accName', 'text', '이름', { maxlength: '30', autocomplete: 'name' });
    nameInp.value = p.display_name || metaDisplayName();
    card.appendChild(mkField('이름 (또는 현장 닉네임)', nameInp));
    var phoneInp = mkInput('accPhone', 'tel', '010-0000-0000 (선택)', { maxlength: '30', inputmode: 'tel', autocomplete: 'tel' });
    phoneInp.value = p.phone || '';
    card.appendChild(mkField('휴대폰 번호', phoneInp));

    var msgEl = mk('p', 'msg', '');
    msgEl.id = 'accMsg';
    msgEl.setAttribute('role', 'status');
    card.appendChild(msgEl);

    var actions = mk('div', 'acc-actions');
    var saveBtn = mkBtn('변경 저장', 'btn-primary', saveAccountProfile, { 'data-action': 'save-account' });
    saveBtn.id = 'btnAccSave';
    actions.appendChild(saveBtn);

    var localKeys = collectLocalSnapshot().keys;
    var localSites = countSiteKeys(localKeys);
    if (localSites > 0) {
      var upBtn = mkBtn('이 기기 기록(' + localSites + '건)을 계정으로 올리기', 'btn-sub', uploadLocalNow, { 'data-action': 'upload-local' });
      upBtn.id = 'btnAccUpload';
      actions.appendChild(upBtn);
    }
    var outBtn = mkBtn('로그아웃', 'btn-sub', function () { doLogout('로그아웃됐어요.'); }, { 'data-action': 'logout-account' });
    outBtn.id = 'btnAccLogout';
    actions.appendChild(outBtn);
    // 🎮 튜토리얼 다시 보기 — 계정 모달 맨 아래 작은 보조 버튼(선택 기능)
    if (win.DobaeApp && typeof win.DobaeApp.startPostSignupTour === 'function' && app.user && app.user.id) {
      var replayBtn = mkBtn('🎮 튜토리얼 다시 보기', 'btn-sub', function () {
        var replayUid = app.user ? app.user.id : '';
        closeAccount();
        if (replayUid) { try { win.DobaeApp.startPostSignupTour(replayUid, true); } catch (e) {} }
      }, { 'data-action': 'replay-tour', 'aria-label': '사용법 튜토리얼 다시 보기' });
      replayBtn.id = 'btnReplayTour';
      actions.appendChild(replayBtn);
    }
    card.appendChild(actions);

    accountEl.appendChild(card);
  }

  // ---- 내 계정: 🎁 친구 초대 카드 ----
  function referralReasonMessage(reason) {
    if (reason === 'invalid_code') return '초대 코드를 찾을 수 없어요. 코드를 다시 확인해 주세요.';
    if (reason === 'self_referral') return '내 초대 코드는 입력할 수 없어요. 친구에게 받은 코드를 넣어 주세요.';
    if (reason === 'already_claimed') return '이미 초대 코드를 사용했어요.';
    if (reason === 'not_new_user') return '가입 7일이 지나 초대 코드를 사용할 수 없어요.';
    if (reason === 'profile_not_found') return '회원 정보를 찾지 못했어요. 잠시 후 다시 시도해 주세요.';
    return '초대 코드를 적용하지 못했어요. 잠시 후 다시 시도해 주세요.';
  }

  function referralErrorText(err) {
    if (isNetworkError(err)) return '인터넷 연결을 확인해 주세요.';
    if (isAuthError(err)) return '로그인이 필요해요. 다시 로그인해 주세요.';
    return '초대 코드를 적용하지 못했어요. 잠시 후 다시 시도해 주세요.';
  }

  function inviteLinkFor(code) {
    var base = win.location.origin + win.location.pathname;
    return base + '?ref=' + encodeURIComponent(code);
  }
  function inviteShareTextFor(code) {
    return '신축현장 도배 정산 앱 "도배통"인데 이거 편해요! 아래 링크로 가입하면 서로 30일 무료로 쓸 수 있어요 🙌\n' + inviteLinkFor(code);
  }

  function accountRefSetMsg(text, kind) {
    var m = $('accRefMsg');
    if (!m) return;
    m.textContent = text || '';
    m.className = 'acc-ref-msg' + (kind ? ' ' + kind : '');
  }

  function signupWithinDays(days) {
    var created = (app.profile && app.profile.created_at) || (app.user && app.user.created_at) || '';
    if (!created) return true;
    var t = new Date(created).getTime();
    if (!isFinite(t)) return true;
    return (Date.now() - t) <= days * DAY;
  }

  function onCopyInviteLink(code) {
    var url = inviteLinkFor(code);
    copyTextToClipboard(url).then(function (ok) {
      if (ok) {
        var msg = '초대 링크를 복사했어요! 카톡에 붙여 넣으세요';
        accountRefSetMsg(msg, 'ok');
        showToast(msg);
      } else {
        accountRefSetMsg('복사하지 못했어요. 링크를 길게 눌러 복사해 주세요: ' + url, 'err');
      }
    });
  }

  function onShareInviteLink(code) {
    var text = inviteShareTextFor(code);
    var nav = win.navigator || {};
    var fallbackCopy = function () {
      copyTextToClipboard(text).then(function (ok) {
        if (ok) {
          var msg = '공유 문구를 복사했어요! 카톡에 붙여 넣으세요';
          accountRefSetMsg(msg, 'ok');
          showToast(msg);
        } else {
          accountRefSetMsg('공유하지 못했어요. 잠시 후 다시 시도해 주세요.', 'err');
        }
      });
    };
    if (typeof nav.share === 'function') {
      try {
        Promise.resolve(nav.share({ title: '도배통', text: text })).then(function () {}, function (err) {
          if (err && err.name === 'AbortError') return;   // 사용자가 공유 창을 닫음
          fallbackCopy();
        });
        return;
      } catch (e) {}
    }
    fallbackCopy();
  }

  function onApplyInviteCode(card, body) {
    if (referral.applying) return;
    var inp = $('accRefCodeInput');
    var code = normalizeRefCode(inp ? inp.value : '');
    if (!code) {
      accountRefSetMsg('초대 코드를 6~8자로 입력해 주세요.', 'err');
      return;
    }
    var btn = $('btnAccRefApply');
    referral.applying = true;
    if (btn) { btn.disabled = true; btn.textContent = '적용 중...'; }
    Promise.resolve().then(function () {
      return app.client.rpc('claim_referral', { p_code: code });
    }).then(function (res) {
      referral.applying = false;
      if (btn && isInDoc(btn)) { btn.disabled = false; btn.textContent = '적용'; }
      if (res && res.error) {
        accountRefSetMsg(referralErrorText(res.error), 'err');
        return;
      }
      var data = res && res.data;
      if (data && data.ok) {
        accountRefSetMsg(REF_BONUS_TEXT, 'ok');
        showToast(REF_BONUS_TEXT);
        loadAccountReferralInfo(card, body, REF_BONUS_TEXT, 'ok');
        var uid = app.user ? app.user.id : null;
        if (uid) {
          Promise.resolve().then(function () { return fetchProfile(uid); }).then(function (profile) {
            if (profile && app.user && app.user.id === uid) applyProfile(profile);
            if (app.view === 'app') showRefBonusBanner(REF_BONUS_TEXT);
          }).catch(function () {});
        }
        return;
      }
      accountRefSetMsg(referralReasonMessage(data && data.reason), 'err');
    }).catch(function (err) {
      referral.applying = false;
      if (btn && isInDoc(btn)) { btn.disabled = false; btn.textContent = '적용'; }
      accountRefSetMsg(referralErrorText(err), 'err');
    });
  }

  function renderAccountReferralBody(card, body, info) {
    clearNode(body);
    var code = normalizeRefCode(info.referral_code) || String(info.referral_code || '');
    var codeBox = mk('div', 'acc-ref-code-box');
    codeBox.appendChild(mk('span', 'acc-ref-code-label', '내 초대 코드'));
    var codeEl = mk('strong', 'acc-ref-code', code);
    codeEl.id = 'accRefCode';
    codeBox.appendChild(codeEl);
    body.appendChild(codeBox);

    var n = Number(info.referral_count || 0);
    var totalDays = Number(info.total_bonus_days || 0);
    var statText = info.is_lifetime
      ? ('초대 성공 ' + n + '명')
      : ('초대 성공 ' + n + '명 · 총 ' + totalDays + '일 받음');
    var stat = mk('p', 'acc-ref-stat', statText);
    stat.id = 'accRefStat';
    body.appendChild(stat);

    var btns = mk('div', 'acc-ref-btns');
    var copyBtn = mkBtn('링크 복사', 'acc-ref-btn primary', function () { onCopyInviteLink(code); }, { 'data-action': 'ref-copy' });
    copyBtn.id = 'btnRefCopy';
    var shareBtn = mkBtn('카톡·문자로 공유', 'acc-ref-btn', function () { onShareInviteLink(code); }, { 'data-action': 'ref-share' });
    shareBtn.id = 'btnRefShare';
    btns.appendChild(copyBtn);
    btns.appendChild(shareBtn);
    body.appendChild(btns);

    var msg = mk('p', 'acc-ref-msg', '');
    msg.id = 'accRefMsg';
    msg.setAttribute('role', 'status');
    body.appendChild(msg);

    // 아직 초대 코드를 쓴 적 없는 신규 회원(가입 7일 이내)에게만 작은 직접 입력 칸을 보여 준다.
    if (!info.has_used_invite && signupWithinDays(7)) {
      var row = mk('div', 'acc-ref-manual');
      row.id = 'accRefManual';
      var input = mkInput('accRefCodeInput', 'text', '친구에게 받은 초대 코드', {
        maxlength: '16', autocomplete: 'off', autocapitalize: 'characters', spellcheck: 'false', 'aria-label': '친구 초대 코드'
      });
      row.appendChild(input);
      var applyBtn = mkBtn('적용', 'acc-ref-apply', function () { onApplyInviteCode(card, body); }, { 'data-action': 'ref-apply' });
      applyBtn.id = 'btnAccRefApply';
      row.appendChild(applyBtn);
      body.appendChild(row);
      body.appendChild(mk('p', 'acc-ref-hint', '친구에게 받은 코드를 넣으면 나도 +30일 무료!'));
    }
  }

  function loadAccountReferralInfo(card, body, keepMsg, keepKind) {
    var seq = ++referral.accSeq;
    Promise.resolve().then(function () {
      return app.client.rpc('get_my_referral_info');
    }).then(function (res) {
      if (seq !== referral.accSeq || !isInDoc(card)) return;
      if (res && res.error) {
        clearNode(body);
        body.appendChild(mk('p', 'acc-ref-err', '초대 정보를 불러오지 못했어요. 잠시 후 다시 열어 주세요.'));
        return;
      }
      var info = res && res.data;
      if (!info || !info.referral_code) {
        clearNode(body);
        body.appendChild(mk('p', 'acc-ref-err', '초대 코드를 준비 중이에요. 잠시 후 다시 열어 주세요.'));
        return;
      }
      renderAccountReferralBody(card, body, info);
      if (keepMsg) accountRefSetMsg(keepMsg, keepKind);
    }).catch(function () {
      if (seq !== referral.accSeq || !isInDoc(card)) return;
      clearNode(body);
      body.appendChild(mk('p', 'acc-ref-err', '초대 정보를 불러오지 못했어요. 잠시 후 다시 열어 주세요.'));
    });
  }

  function buildAccountReferralCard() {
    if (app.mode === 'preview' || !app.client || typeof app.client.rpc !== 'function') return null;
    var card = mk('section', 'acc-ref');
    card.id = 'accRefCard';
    card.setAttribute('aria-label', '친구 초대');
    var head = mk('div', 'acc-ref-head');
    var ic = mk('span', 'acc-ref-ic', '🎁');
    ic.setAttribute('aria-hidden', 'true');
    head.appendChild(ic);
    head.appendChild(mk('h4', 'acc-ref-title', '친구 초대하고 둘 다 30일 무료!'));
    card.appendChild(head);
    var body = mk('div', 'acc-ref-body');
    body.id = 'accRefBody';
    body.appendChild(mk('p', 'acc-ref-loading', '초대 정보를 불러오는 중...'));
    card.appendChild(body);
    loadAccountReferralInfo(card, body);
    return card;
  }

  // ---- 내 계정: 💬 불편한 점 · 기능 요청 (앱 내 건의함) ----
  function feedbackErrorText(err) {
    if (isNetworkError(err)) return '인터넷 연결을 확인해 주세요.';
    if (isAuthError(err)) return '로그인이 필요해요. 다시 로그인해 주세요.';
    var msg = String((err && err.message) || '');
    if (/invalid_message/i.test(msg)) return '내용을 한 글자 이상 적어 주세요.';
    if (/message_too_long/i.test(msg)) return '1000자 이내로 적어 주세요.';
    if (/invalid_category/i.test(msg)) return '분류를 다시 선택해 주세요.';
    return '보내지 못했어요. 잠시 후 다시 시도해 주세요.';
  }

  function setFeedbackMsg(text, kind) {
    var m = $('accFeedbackMsg');
    if (!m) return;
    m.textContent = text || '';
    m.className = 'acc-fb-msg' + (kind ? ' ' + kind : '');
  }

  function updateFeedbackCount() {
    var inp = $('accFeedbackInput');
    var c = $('accFeedbackCount');
    if (!inp || !c) return;
    c.textContent = String(inp.value.length) + ' / ' + FEEDBACK_MAX;
  }

  function selectFeedbackCategory(key) {
    feedback.category = key || '불편';
    var box = $('accFeedbackCard');
    if (!box) return;
    var chips = box.querySelectorAll('.acc-fb-chip');
    for (var i = 0; i < chips.length; i++) {
      chips[i].setAttribute('aria-pressed', chips[i].getAttribute('data-fb-cat') === feedback.category ? 'true' : 'false');
    }
  }

  function onSendFeedback() {
    if (feedback.sending) return;
    var inp = $('accFeedbackInput');
    var text = trim(inp ? inp.value : '');
    if (!text) {
      setFeedbackMsg('내용을 적어 주세요.', 'err');
      if (inp) { try { inp.focus(); } catch (e) {} }
      return;
    }
    if (text.length > FEEDBACK_MAX) {
      setFeedbackMsg('1000자 이내로 적어 주세요.', 'err');
      return;
    }
    var cat = feedback.category || '불편';
    feedback.sending = true;
    var btn = $('btnFeedbackSend');
    setBusy(btn, true, '보내는 중...');
    setFeedbackMsg('', '');
    Promise.resolve().then(function () {
      return app.client.rpc('submit_feedback', { p_category: cat, p_message: text });
    }).then(function (res) {
      feedback.sending = false;
      if (btn && isInDoc(btn)) setBusy(btn, false);
      if (res && res.error) {
        setFeedbackMsg(feedbackErrorText(res.error), 'err');
        return;
      }
      var data = res && res.data;
      if (typeof data === 'string') { try { data = JSON.parse(data); } catch (e) { data = null; } }
      if (Array.isArray(data) && data.length === 1) data = data[0];
      if (data && data.ok) {
        if (inp) inp.value = '';
        updateFeedbackCount();
        selectFeedbackCategory('불편');
        setFeedbackMsg(FEEDBACK_THANKS_TEXT, 'ok');
        showToast(FEEDBACK_THANKS_TEXT);
        return;
      }
      if (data && data.reason === 'rate_limited') {
        var sec = Number(data.retry_after_seconds);
        if (!isFinite(sec) || sec < 1) sec = 30;
        setFeedbackMsg('방금 보냈어요. ' + Math.ceil(sec) + '초 뒤에 다시 보내 주세요.', 'err');
        return;
      }
      setFeedbackMsg('보내지 못했어요. 잠시 후 다시 시도해 주세요.', 'err');
    }).catch(function (err) {
      feedback.sending = false;
      if (btn && isInDoc(btn)) setBusy(btn, false);
      setFeedbackMsg(feedbackErrorText(err), 'err');
    });
  }

  function buildAccountFeedbackCard() {
    if (!app.client || typeof app.client.rpc !== 'function') return null;
    var card = mk('section', 'acc-fb');
    card.id = 'accFeedbackCard';
    card.setAttribute('aria-label', '불편한 점 · 기능 요청');

    var head = mk('div', 'acc-fb-head');
    var ic = mk('span', 'acc-fb-ic', '💬');
    ic.setAttribute('aria-hidden', 'true');
    head.appendChild(ic);
    head.appendChild(doc.createTextNode(' '));
    head.appendChild(mk('h4', 'acc-fb-title', '불편한 점 · 기능 요청'));
    card.appendChild(head);

    var chips = mk('div', 'acc-fb-chips');
    chips.setAttribute('role', 'group');
    chips.setAttribute('aria-label', '건의 분류');
    for (var i = 0; i < FEEDBACK_CATEGORIES.length; i++) {
      (function (c) {
        var b = mkBtn(c.label, 'acc-fb-chip', function () { selectFeedbackCategory(c.key); }, { 'data-fb-cat': c.key });
        b.setAttribute('aria-pressed', feedback.category === c.key ? 'true' : 'false');
        chips.appendChild(b);
      })(FEEDBACK_CATEGORIES[i]);
    }
    card.appendChild(chips);

    var input = doc.createElement('textarea');
    input.id = 'accFeedbackInput';
    input.className = 'input acc-fb-input';
    input.rows = 3;
    input.maxLength = FEEDBACK_MAX;
    input.placeholder = FEEDBACK_PLACEHOLDER;
    input.setAttribute('aria-label', '불편한 점 · 기능 요청 내용');
    input.addEventListener('input', updateFeedbackCount);
    card.appendChild(input);

    var foot = mk('div', 'acc-fb-foot');
    var count = mk('span', 'acc-fb-count', '0 / ' + FEEDBACK_MAX);
    count.id = 'accFeedbackCount';
    foot.appendChild(count);
    var btn = mkBtn('보내기', 'acc-fb-send', onSendFeedback, { 'data-action': 'feedback-send' });
    btn.id = 'btnFeedbackSend';
    foot.appendChild(btn);
    card.appendChild(foot);

    var msg = mk('p', 'acc-fb-msg', '');
    msg.id = 'accFeedbackMsg';
    msg.setAttribute('role', 'status');
    card.appendChild(msg);
    return card;
  }

  function saveAccountProfile() {
    if (!app.user || app.busy) return;
    var name = trim(readVal('accName')).slice(0, 30);
    var phone = trim(readVal('accPhone')).slice(0, 30);
    if (!name) { setAccMsg('이름을 입력해 주세요.', 'err'); return; }
    app.busy = true;
    var btn = $('btnAccSave');
    setBusy(btn, true, '저장 중...');
    var uid = app.user.id;
    Promise.resolve().then(function () {
      return app.client.from('profiles').update({ display_name: name, phone: phone }).eq('id', uid).select('*').maybeSingle();
    }).then(function (res) {
      app.busy = false;
      setBusy(btn, false);
      if (res && res.error) { setAccMsg(translateAuthError(res.error), 'err'); return; }
      if (app.profile) {
        app.profile.display_name = name;
        app.profile.phone = phone;
        if (res && res.data) app.profile = res.data;
        writeCachedProfile(app.profile);
      }
      updateHeaderExtras();
      setAccMsg('저장했어요.', 'ok');
    }).catch(function (err) {
      app.busy = false;
      setBusy(btn, false);
      setAccMsg(translateAuthError(err), 'err');
    });
  }

  function uploadLocalNow() {
    if (app.view !== 'app' || !sync.started) return;
    clearMigrationSkipped(sync.uid);
    sync.dirty = true;
    sync.queued = false;
    setSyncStatus('saving');
    syncNow();
    setAccMsg('이 기기 기록을 계정으로 올리는 중이에요...', '');
  }

  // ------------------------------------------------------------ 11. 관리자 화면
  function buildAdminShell() {
    var root = mk('div', 'admin-screen');
    root.id = 'adminScreen';
    root.hidden = true;

    var wrap = mk('div', 'admin-wrap');
    var head = mk('div', 'admin-head');
    head.appendChild(mk('h2', null, '회원 관리'));
    var count = mk('span', 'adm-count', '');
    count.id = 'admCount';
    head.appendChild(count);
    var refresh = mkBtn('새로고침', 'top-btn', function () { loadMembers(false); loadLandingStats(); loadFeedback(false); }, { 'data-action': 'admin-refresh' });
    refresh.id = 'btnAdminRefresh';
    head.appendChild(refresh);
    var close = mkBtn('닫기', 'top-btn', closeAdmin, { 'data-action': 'admin-close' });
    close.id = 'btnAdminClose';
    head.appendChild(close);
    wrap.appendChild(head);

    // 방문자·이탈 통계 카드 (관리자 전용 — 일반 회원 화면에는 이 화면 자체가 없다)
    var stats = mk('section', 'adm-stats');
    stats.id = 'admStats';
    stats.setAttribute('aria-label', '방문자·이탈 통계');
    wrap.appendChild(stats);

    // 받은 건의 카드 (관리자 전용 — 일반 회원 화면에는 이 화면 자체가 없다)
    var fbox = mk('section', 'adm-fb');
    fbox.id = 'admFeedback';
    fbox.setAttribute('aria-label', '받은 건의');
    wrap.appendChild(fbox);

    var search = mk('input', 'input adm-search');
    search.id = 'admSearch';
    search.type = 'search';
    search.placeholder = '이름·이메일·연락처 검색';
    search.setAttribute('autocomplete', 'off');
    search.setAttribute('aria-label', '회원 검색');
    search.addEventListener('input', function () {
      admin.query = String(search.value || '');
      renderAdminList();
    });
    wrap.appendChild(search);

    var conv = mk('p', 'adm-conv', '');
    conv.id = 'admConv';
    wrap.appendChild(conv);

    var filters = mk('div', 'chips adm-filters');
    filters.id = 'admFilters';
    filters.setAttribute('role', 'group');
    filters.setAttribute('aria-label', '회원 상태 필터');
    wrap.appendChild(filters);

    var sorts = mk('div', 'adm-sorts');
    sorts.id = 'admSorts';
    sorts.setAttribute('role', 'group');
    sorts.setAttribute('aria-label', '회원 정렬');
    wrap.appendChild(sorts);

    var msg = mk('p', 'msg adm-msg', '');
    msg.id = 'admMsg';
    wrap.appendChild(msg);

    var list = mk('div', 'adm-list');
    list.id = 'admList';
    wrap.appendChild(list);

    root.appendChild(wrap);

    adminEls = { root: root, count: count, conv: conv, search: search, filters: filters, sorts: sorts, msg: msg, list: list, stats: stats, feedback: fbox };
    renderAdminStats();
    renderAdminFeedback();
    return root;
  }

  function openAdmin() {
    if (!(app.view === 'app' && isAdminProfile())) return;
    admin.open = true;
    adminEls.root.hidden = false;
    if (doc.body.classList) doc.body.classList.add('dobae-modal-open');
    loadMembers(admin.loaded);
    loadLandingStats();
    loadFeedback(admin.feedbackLoaded);
    cloudNavPush('admin', closeAdmin);
  }

  function closeAdmin() {
    cloudNavRemove('admin');
    admin.open = false;
    if (adminEls.root) adminEls.root.hidden = true;
    if (!app.accountOpen && !payModalEl && doc.body.classList) doc.body.classList.remove('dobae-modal-open');
  }

  // user_activity 는 관리자만 SELECT 할 수 있다(RLS is_admin()).
  // 조회가 안 되거나 실패해도(미리보기·일시 오류) 회원 목록은 그대로 보여 준다.
  function fetchActivityMap() {
    return Promise.resolve().then(function () {
      return app.client.from('user_activity').select('user_id, last_seen_at, visit_count');
    }).then(function (res) {
      if (res && res.error) return {};
      var map = {};
      var rows = Array.isArray(res && res.data) ? res.data : [];
      for (var i = 0; i < rows.length; i++) {
        var r = rows[i];
        if (r && r.user_id) map[r.user_id] = r;
      }
      return map;
    }).catch(function () { return {}; });
  }

  function loadMembers(silent) {
    admin.loading = true;
    if (!silent) { admin.error = ''; renderAdmin(); }
    var profilesP = Promise.resolve().then(function () {
      return app.client.from('profiles').select('*').order('created_at', { ascending: false });
    });
    var activityP = fetchActivityMap();
    Promise.all([profilesP, activityP]).then(function (results) {
      var res = results[0];
      var activityMap = results[1];
      admin.loading = false;
      if (res && res.error) {
        admin.error = '회원 목록을 불러오지 못했어요. ' + translateAuthError(res.error);
        renderAdmin();
        return;
      }
      admin.members = Array.isArray(res && res.data) ? res.data : [];
      admin.activity = activityMap || {};
      admin.loaded = true;
      admin.error = '';
      renderAdmin();
    }).catch(function (err) {
      admin.loading = false;
      admin.error = '회원 목록을 불러오지 못했어요. ' + translateAuthError(err);
      renderAdmin();
    });
  }

  function memberStatusInfo(m) {
    var now = Date.now();
    if (!m) return { cls: 'pending', label: '대기' };
    if (m.status === 'suspended') return { cls: 'ended', label: '중지' };
    if (m.status === 'pending') return { cls: 'pending', label: '승인대기' };
    if (m.status === 'active') {
      if (m.expires_at) {
        var t = new Date(m.expires_at).getTime();
        if (isFinite(t) && t <= now) return { cls: 'ended', label: '만료' };
      }
      return { cls: 'active', label: '사용중' };
    }
    return { cls: 'pending', label: String(m.status || '대기') };
  }

  // 2.2.36: 신규 유입 전환 필터 — profiles + user_activity(visit_count)만으로 계산한다.
  //  · user_app_state(현장 데이터)는 RLS 로 본인만 읽을 수 있어 관리자도 열람하지 않는다(저장 여부·용량 표시 없음).
  function memberHasNoEmail(m) {
    return !(m && typeof m.email === 'string' && m.email.trim());
  }
  function memberIsTrialActive(m) {
    if (!m || m.status !== 'active' || !m.expires_at) return false;
    var t = new Date(m.expires_at).getTime();
    return isFinite(t) && t > Date.now();
  }
  function memberExpiringSoon(m) {
    if (!memberIsTrialActive(m)) return false;
    var days = expiresDaysLeft(m);
    return days !== null && days <= 10;
  }
  function memberIsRevisit(m) {
    var a = admin.activity ? admin.activity[m.id] : null;
    return !!(a && Number(a.visit_count) >= 2);
  }
  function adminCounts() {
    var c = { all: admin.members.length, pending: 0, active: 0, ended: 0, noemail: 0, trial: 0, soon: 0, revisit: 0 };
    for (var i = 0; i < admin.members.length; i++) {
      var m = admin.members[i];
      var cls = memberStatusInfo(m).cls;
      if (cls === 'pending') c.pending++;
      else if (cls === 'active') c.active++;
      else c.ended++;
      if (memberHasNoEmail(m)) c.noemail++;
      if (memberIsTrialActive(m)) c.trial++;
      if (memberExpiringSoon(m)) c.soon++;
      if (memberIsRevisit(m)) c.revisit++;
    }
    return c;
  }
  function adminConvText() {
    var c = adminCounts();
    return '가입 ' + c.all + '명 · 이메일 없음 ' + c.noemail + '명 · 체험 중 ' + c.trial + '명 · 만료 임박 ' + c.soon + '명 · 재방문 ' + c.revisit + '명';
  }

  function memberMatchesFilter(m, f) {
    if (!f || f === 'all') return true;
    var cls = memberStatusInfo(m).cls;
    if (f === 'pending') return cls === 'pending';
    if (f === 'active') return cls === 'active';
    if (f === 'ended') return cls === 'ended';
    if (f === 'noemail') return memberHasNoEmail(m);
    if (f === 'trial') return memberIsTrialActive(m);
    if (f === 'soon') return memberExpiringSoon(m);
    return true;
  }

  // ---- 최근 접속 표시 (관리자 화면 전용) ----
  function activityTime(uid) {
    var a = admin.activity && admin.activity[uid];
    if (!a || !a.last_seen_at) return 0;
    var t = new Date(a.last_seen_at).getTime();
    return isFinite(t) ? t : 0;
  }

  // UTC 시각을 한국 시간(KST, UTC+9) 'YYYY-MM-DD HH:MM' 으로 보여 준다(기기 시간대와 무관).
  function fmtKstStamp(iso) {
    var t = new Date(iso).getTime();
    if (!isFinite(t)) return '';
    var d = new Date(t + 9 * 60 * 60 * 1000);
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()) +
      ' ' + pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes());
  }

  function fmtRelativeKo(iso) {
    var t = new Date(iso).getTime();
    if (!isFinite(t)) return '';
    var diff = Date.now() - t;
    if (diff < 60 * 1000) return '방금 전';
    var min = Math.floor(diff / (60 * 1000));
    if (min < 60) return min + '분 전';
    var hr = Math.floor(min / 60);
    if (hr < 24) return hr + '시간 전';
    var day = Math.floor(hr / 24);
    if (day < 30) return day + '일 전';
    var mon = Math.floor(day / 30);
    if (mon < 12) return mon + '개월 전';
    return Math.floor(day / 365) + '년 전';
  }

  function activityText(a) {
    if (!a || !a.last_seen_at) return '';
    var kst = fmtKstStamp(a.last_seen_at);
    if (!kst) return '';
    var n = Number(a.visit_count);
    if (!isFinite(n) || n < 0) n = 0;
    return fmtRelativeKo(a.last_seen_at) + ' · ' + kst + ' (접속 ' + n + '회)';
  }

  // ---- 방문자·이탈 통계 (관리자 화면 전용, get_landing_stats RPC) ----
  function lpStatsError(err) {
    if (err && (String(err.code || '') === '42501' || /admin_only|permission denied/i.test(String(err.message || '')))) return '관리자만 볼 수 있어요.';
    return translateAuthError(err);
  }

  function lpStatNum(n) {
    var v = Number(n);
    return isFinite(v) && v > 0 ? Math.round(v) : 0;
  }

  function loadLandingStats() {
    if (!adminEls.stats) return;
    if (app.mode !== 'cloud' || !app.client || typeof app.client.rpc !== 'function') {
      admin.statsLoading = false;
      admin.stats = null;
      admin.statsError = '미리보기 모드에서는 실제 방문 통계를 불러오지 않아요.';
      renderAdminStats();
      return;
    }
    var days = admin.statsDays;
    var seq = ++lpStatsSeq;
    admin.statsLoading = true;
    admin.statsError = '';
    renderAdminStats();
    Promise.resolve().then(function () {
      return app.client.rpc('get_landing_stats', { p_days: days });
    }).then(function (res) {
      if (seq !== lpStatsSeq) return;   // 기간을 바꿔 다시 불렀으면 늦게 온 응답은 버린다
      admin.statsLoading = false;
      if (res && res.error) {
        admin.stats = null;
        admin.statsError = '방문 통계를 불러오지 못했어요. ' + lpStatsError(res.error);
        renderAdminStats();
        return;
      }
      var data = res ? res.data : null;
      if (typeof data === 'string') { try { data = JSON.parse(data); } catch (e) { data = null; } }
      if (Array.isArray(data) && data.length === 1) data = data[0];   // RPC 가 1행 배열로 올 때
      admin.stats = data && typeof data === 'object' ? data : null;
      admin.statsError = admin.stats ? '' : '방문 통계를 불러오지 못했어요.';
      renderAdminStats();
    }).catch(function (err) {
      if (seq !== lpStatsSeq) return;
      admin.statsLoading = false;
      admin.stats = null;
      admin.statsError = '방문 통계를 불러오지 못했어요. ' + lpStatsError(err);
      renderAdminStats();
    });
  }

  function renderAdminStats() {
    var box = adminEls.stats;
    if (!box) return;
    clearNode(box);

    var head = mk('div', 'adm-stats-head');
    var titleWrap = mk('div', 'adm-stats-titlewrap');
    titleWrap.appendChild(mk('h3', 'adm-stats-title', '방문자·이탈 통계'));
    if (admin.stats && admin.stats.today_visitors !== undefined) {
      titleWrap.appendChild(mk('span', 'adm-stats-today', '오늘 ' + lpStatNum(admin.stats.today_visitors) + '명'));
    }
    head.appendChild(titleWrap);

    var periods = mk('div', 'adm-stats-periods');
    periods.setAttribute('role', 'group');
    periods.setAttribute('aria-label', '통계 기간');
    for (var i = 0; i < LP_STAT_PERIODS.length; i++) {
      (function (d) {
        var b = mkBtn(d.label, 'adm-pchip', function () {
          if (admin.statsDays === d.key) return;
          admin.statsDays = d.key;
          loadLandingStats();
        }, { 'data-period': String(d.key) });
        b.setAttribute('aria-pressed', admin.statsDays === d.key ? 'true' : 'false');
        periods.appendChild(b);
      })(LP_STAT_PERIODS[i]);
    }
    head.appendChild(periods);
    box.appendChild(head);

    if (admin.statsLoading && !admin.stats) {
      box.appendChild(mk('p', 'adm-stats-msg', '방문 통계를 불러오는 중...'));
      appendNotrackRow(box);
      return;
    }
    if (admin.statsError && !admin.stats) {
      box.appendChild(mk('p', 'adm-stats-msg err', admin.statsError));
      appendNotrackRow(box);
      return;
    }

    var s = admin.stats || {};
    var views = lpStatNum(s.landing_view);

    // 숫자 요약: 방문 N명 · 시작하기 N명 · 로그인 N명 · 체험해보기 N명 · 사용법 N명
    var sum = mk('div', 'adm-stats-summary');
    var defs = [
      ['방문', views],
      ['시작하기', lpStatNum(s.cta_signup)],
      ['로그인', lpStatNum(s.cta_login)],
      ['체험해보기', lpStatNum(s.demo_start)],
      ['사용법', lpStatNum(s.cta_guide)]
    ];
    for (var j = 0; j < defs.length; j++) {
      var item = mk('span', 'adm-sstat');
      item.appendChild(doc.createTextNode(defs[j][0] + ' '));
      item.appendChild(mk('b', null, String(defs[j][1])));
      item.appendChild(doc.createTextNode('명'));
      sum.appendChild(item);
    }
    box.appendChild(sum);
    if (admin.statsError) box.appendChild(mk('p', 'adm-stats-msg err', admin.statsError));

    // 온보딩 막대 그래프: 1장 → 4장(시작) 고유 인원과 비율(%)
    var funnel = mk('div', 'adm-funnel');
    funnel.setAttribute('aria-label', '온보딩 장별 도달 인원');
    for (var k = 0; k < LP_FUNNEL_STEPS.length; k++) {
      var st = LP_FUNNEL_STEPS[k];
      var cnt = lpStatNum(s[st.key]);
      var pct = views > 0 ? Math.max(0, Math.min(100, Math.round(cnt / views * 100))) : 0;
      var row = mk('div', 'adm-frow' + (k === 0 ? ' is-first' : ''));
      row.setAttribute('data-step', st.key);
      row.appendChild(mk('span', 'adm-flabel', st.label));
      var track = mk('span', 'adm-ftrack');
      var bar = mk('span', 'adm-fbar');
      bar.style.width = pct + '%';
      track.appendChild(bar);
      row.appendChild(track);
      var val = mk('span', 'adm-fval', cnt + '명');
      val.appendChild(mk('small', null, pct + '%'));
      row.appendChild(val);
      funnel.appendChild(row);
    }
    box.appendChild(funnel);

    // 유입처 상위 5개 (host 가 null 이면 직접/앱)
    var refs = mk('p', 'adm-refs');
    refs.appendChild(mk('span', 'adm-refs-label', '유입처'));
    var list = Array.isArray(s.referrers) ? s.referrers : [];
    if (!list.length) {
      refs.appendChild(mk('span', null, '아직 유입 기록이 없어요.'));
    } else {
      for (var r = 0; r < list.length && r < 5; r++) {
        if (r > 0) refs.appendChild(doc.createTextNode(' · '));
        var it = list[r] || {};
        var host = it.host ? String(it.host) : '직접/앱';
        refs.appendChild(mk('b', null, host + ' ' + lpStatNum(it.count) + '명'));
      }
    }
    box.appendChild(refs);
    box.appendChild(mk('p', 'adm-stats-note', '개인정보 없이 익명 방문 숫자만 모은 통계예요. 같은 사람이 새로고침해도 24시간 안에는 한 번만 세요.'));
    appendNotrackRow(box);
  }

  // 관리자 통계 카드 하단 — '이 기기 통계 제외: ON/OFF' 토글 (관리자 화면 전용)
  function appendNotrackRow(box) {
    if (!isAdminProfile()) return;   // 일반 회원 화면에는 토글 자체를 만들지 않는다
    var on = statsExcluded();
    var row = mk('div', 'adm-notrack');
    row.appendChild(mk('span', 'adm-notrack-label', '이 기기 통계 제외:'));
    var btn = mkBtn(on ? 'ON' : 'OFF', 'adm-notrack-btn' + (on ? ' on' : ''), function () {
      var next = !statsExcluded();
      setExcludeStats(next);
      renderAdminStats();
      showToast(next ? '이 기기 방문은 통계에서 제외돼요.' : '이 기기 방문도 통계에 포함돼요.');
    }, { 'data-action': 'toggle-notrack', 'aria-pressed': on ? 'true' : 'false', 'aria-label': '이 기기 통계 제외 ' + (on ? '켜짐' : '꺼짐') });
    btn.id = 'btnNotrackToggle';
    row.appendChild(btn);
    box.appendChild(row);
  }

  // ---- 받은 건의 (관리자 화면 전용, public.feedback — RLS is_admin) ----
  function feedbackCatClass(cat) {
    if (cat === '기능요청') return 'cat-feature';
    if (cat === '기타') return 'cat-etc';
    return 'cat-incon';
  }

  function adminFeedbackNewCount() {
    var n = 0;
    for (var i = 0; i < admin.feedback.length; i++) {
      if (admin.feedback[i] && admin.feedback[i].status === 'new') n++;
    }
    return n;
  }

  function feedbackWhoText(f) {
    var name = String((f && f.user_name) || '').trim();
    var email = String((f && f.user_email) || '').trim();
    if (name && email) return name + ' · ' + email;
    if (email) return email;
    if (name) return name;
    return '(작성자 정보 없음)';
  }

  function loadFeedback(silent) {
    if (!adminEls.feedback) return;
    if (!app.client || typeof app.client.from !== 'function') {
      admin.feedbackLoading = false;
      admin.feedbackError = '받은 건의를 불러오지 못했어요.';
      renderAdminFeedback();
      return;
    }
    admin.feedbackLoading = true;
    if (!silent && !admin.feedbackLoaded) admin.feedbackError = '';
    renderAdminFeedback();
    Promise.resolve().then(function () {
      return app.client.from('feedback').select('*').order('created_at', { ascending: false });
    }).then(function (res) {
      admin.feedbackLoading = false;
      if (res && res.error) {
        admin.feedbackError = '받은 건의를 불러오지 못했어요. ' + translateAuthError(res.error);
        renderAdminFeedback();
        return;
      }
      admin.feedback = Array.isArray(res && res.data) ? res.data : [];
      admin.feedbackLoaded = true;
      admin.feedbackError = '';
      renderAdminFeedback();
    }).catch(function (err) {
      admin.feedbackLoading = false;
      admin.feedbackError = '받은 건의를 불러오지 못했어요. ' + translateAuthError(err);
      renderAdminFeedback();
    });
  }

  function buildFeedbackCard(f) {
    var done = f.status === 'done';
    var busy = admin.feedbackBusyId === f.id;
    var card = mk('div', 'adm-fb-card' + (done ? ' done' : ''));
    card.setAttribute('data-fb-id', String(f.id));
    card.setAttribute('data-status', String(f.status || 'new'));

    var top = mk('div', 'adm-fb-top');
    var cat = String(f.category || '기타');
    var chip = mk('span', 'adm-fb-cat ' + feedbackCatClass(cat), cat);
    chip.setAttribute('data-fb-cat', cat);
    top.appendChild(chip);
    top.appendChild(mk('span', 'adm-fb-state' + (done ? ' done' : ''), done ? '확인 완료' : '새 건의'));
    card.appendChild(top);

    card.appendChild(mk('div', 'adm-fb-who', feedbackWhoText(f)));
    var kst = fmtKstStamp(f.created_at);
    var rel = fmtRelativeKo(f.created_at);
    var timeText = kst ? ((rel ? rel + ' · ' : '') + kst) : '';
    if (timeText) card.appendChild(mk('div', 'adm-fb-time', timeText));

    card.appendChild(mk('p', 'adm-fb-body', String(f.message || '')));

    var foot = mk('div', 'adm-fb-foot');
    var btn = mkBtn(done ? '다시 열기' : '확인 완료', 'adm-fb-act' + (done ? ' reopen' : ''), function () {
      setFeedbackStatus(f, done ? 'new' : 'done');
    }, { 'data-action': done ? 'fb-reopen' : 'fb-done', 'data-fb-id': String(f.id) });
    if (busy) btn.disabled = true;
    foot.appendChild(btn);
    card.appendChild(foot);
    return card;
  }

  function setFeedbackStatus(item, nextStatus) {
    if (!item || admin.feedbackBusyId) return;
    admin.feedbackBusyId = item.id;
    admin.feedbackMsg = null;
    renderAdminFeedback();
    var id = item.id;
    Promise.resolve().then(function () {
      return app.client.from('feedback').update({ status: nextStatus }).eq('id', id).select('*').maybeSingle();
    }).then(function (res) {
      admin.feedbackBusyId = null;
      if (res && res.error) {
        admin.feedbackMsg = { id: id, kind: 'err', text: translateAuthError(res.error) };
        renderAdminFeedback();
        return;
      }
      for (var i = 0; i < admin.feedback.length; i++) {
        if (admin.feedback[i] && admin.feedback[i].id === id) {
          if (res && res.data) admin.feedback[i] = res.data;
          else admin.feedback[i].status = nextStatus;
        }
      }
      admin.feedbackMsg = { id: id, kind: 'ok', text: nextStatus === 'done' ? '확인 완료로 표시했어요.' : '새 건의로 다시 열었어요.' };
      renderAdminFeedback();
    }).catch(function (err) {
      admin.feedbackBusyId = null;
      admin.feedbackMsg = { id: id, kind: 'err', text: translateAuthError(err) };
      renderAdminFeedback();
    });
  }

  function renderAdminFeedback() {
    var box = adminEls.feedback;
    if (!box) return;
    clearNode(box);

    var newN = adminFeedbackNewCount();
    var head = mk('div', 'adm-fb-head');
    var titleWrap = mk('div', 'adm-fb-titlewrap');
    titleWrap.appendChild(mk('h3', 'adm-fb-title', '받은 건의'));
    var badge = mk('span', 'adm-fb-badge' + (newN > 0 ? '' : ' zero'), '새 건의 ' + newN + '건');
    badge.id = 'admFbBadge';
    titleWrap.appendChild(badge);
    head.appendChild(titleWrap);

    var filters = mk('div', 'adm-fb-filters');
    filters.setAttribute('role', 'group');
    filters.setAttribute('aria-label', '건의 필터');
    var fdefs = [
      { key: 'new', label: '새 건의' },
      { key: 'all', label: '전체' }
    ];
    for (var i = 0; i < fdefs.length; i++) {
      (function (d) {
        var b = mkBtn(d.label, 'adm-pchip', function () {
          if (admin.feedbackFilter === d.key) return;
          admin.feedbackFilter = d.key;
          renderAdminFeedback();
        }, { 'data-fb-filter': d.key });
        b.setAttribute('aria-pressed', admin.feedbackFilter === d.key ? 'true' : 'false');
        filters.appendChild(b);
      })(fdefs[i]);
    }
    head.appendChild(filters);
    box.appendChild(head);

    if (admin.feedbackMsg && admin.feedbackMsg.text) {
      var gm = mk('p', 'adm-fb-msg' + (admin.feedbackMsg.kind ? ' ' + admin.feedbackMsg.kind : ''), admin.feedbackMsg.text);
      gm.id = 'admFbMsg';
      box.appendChild(gm);
    }

    if (admin.feedbackLoading && !admin.feedbackLoaded) {
      box.appendChild(mk('p', 'adm-fb-msg', '받은 건의를 불러오는 중...'));
      return;
    }
    if (admin.feedbackError && !admin.feedbackLoaded) {
      box.appendChild(mk('p', 'adm-fb-msg err', admin.feedbackError));
      return;
    }
    if (admin.feedbackError) box.appendChild(mk('p', 'adm-fb-msg err', admin.feedbackError));

    var list = [];
    for (var j = 0; j < admin.feedback.length; j++) {
      var f = admin.feedback[j];
      if (!f) continue;
      if (admin.feedbackFilter === 'new' && f.status !== 'new') continue;
      list.push(f);
    }
    if (!list.length) {
      box.appendChild(mk('p', 'adm-fb-empty', admin.feedbackFilter === 'new' ? '새 건의가 없어요.' : '아직 받은 건의가 없어요.'));
      return;
    }
    var listEl = mk('div', 'adm-fb-list');
    listEl.id = 'admFbList';
    for (var k = 0; k < list.length; k++) listEl.appendChild(buildFeedbackCard(list[k]));
    box.appendChild(listEl);
  }

  function renderAdmin() {
    if (!adminEls.root) return;
    var counts = adminCounts();
    if (admin.loaded) {
      var since7 = Date.now() - 7 * DAY;
      var recent7 = 0;
      for (var ak in admin.activity) {
        if (hasOwn(admin.activity, ak) && activityTime(ak) >= since7) recent7++;
      }
      adminEls.count.textContent = '회원 ' + admin.members.length + '명 · 최근 7일 접속 ' + recent7 + '명';
    } else {
      adminEls.count.textContent = '';
    }
    if (adminEls.conv) adminEls.conv.textContent = admin.loaded ? adminConvText() : '';

    var chips = adminEls.filters;
    clearNode(chips);
    var defs = [
      { key: 'all', label: '전체', n: counts.all },
      { key: 'noemail', label: '이메일 없음(카카오)', n: counts.noemail },
      { key: 'trial', label: '체험 중', n: counts.trial },
      { key: 'soon', label: '만료 임박(D-10)', n: counts.soon },
      { key: 'pending', label: '승인대기', n: counts.pending },
      { key: 'active', label: '사용중', n: counts.active },
      { key: 'ended', label: '만료·중지', n: counts.ended }
    ];
    for (var i = 0; i < defs.length; i++) {
      (function (d) {
        var b = mkBtn(d.label + ' ' + d.n, 'chip adm-filter', function () {
          admin.filter = d.key;
          renderAdmin();
        }, { 'data-filter': d.key });
        b.setAttribute('aria-pressed', admin.filter === d.key ? 'true' : 'false');
        chips.appendChild(b);
      })(defs[i]);
    }

    var sorts = adminEls.sorts;
    if (sorts) {
      clearNode(sorts);
      sorts.appendChild(mk('span', 'adm-sorts-label', '정렬'));
      var sdefs = [
        { key: 'joined', label: '가입순' },
        { key: 'recent', label: '최근 접속순' }
      ];
      for (var si = 0; si < sdefs.length; si++) {
        (function (d) {
          var sb = mkBtn(d.label, 'chip adm-sort', function () {
            admin.sort = d.key;
            renderAdmin();
          }, { 'data-sort': d.key });
          sb.setAttribute('aria-pressed', admin.sort === d.key ? 'true' : 'false');
          sorts.appendChild(sb);
        })(sdefs[si]);
      }
    }

    adminEls.msg.textContent = admin.error || '';
    adminEls.msg.className = 'msg adm-msg' + (admin.error ? ' err' : '');

    renderAdminStats();
    renderAdminFeedback();
    renderAdminList();
  }

  function renderAdminList() {
    var list = adminEls.list;
    if (!list) return;
    clearNode(list);
    if (admin.loading && !admin.loaded) {
      list.appendChild(mk('p', 'adm-empty', '회원 목록을 불러오는 중...'));
      return;
    }
    if (!admin.loaded && admin.error) {
      list.appendChild(mk('p', 'adm-empty', admin.error));
      return;
    }
    var q = trim(admin.query).toLowerCase();
    var filtered = [];
    for (var i = 0; i < admin.members.length; i++) {
      var m = admin.members[i];
      if (!memberMatchesFilter(m, admin.filter)) continue;
      if (q) {
        var hay = ((m.display_name || '') + ' ' + (m.email || '') + ' ' + (m.phone || '')).toLowerCase();
        if (hay.indexOf(q) === -1) continue;
      }
      filtered.push(m);
    }
    if (!filtered.length) {
      list.appendChild(mk('p', 'adm-empty', '조건에 맞는 회원이 없어요.'));
      return;
    }
    if (admin.sort === 'recent') {
      filtered.sort(function (a, b) {
        var ta = activityTime(a.id), tb = activityTime(b.id);
        if (ta === tb) return String(b.created_at || '').localeCompare(String(a.created_at || ''));
        if (ta === 0) return 1;    // 접속 기록이 없는 회원은 뒤로
        if (tb === 0) return -1;
        return tb - ta;
      });
    }
    for (var j = 0; j < filtered.length; j++) list.appendChild(buildMemberCard(filtered[j]));
  }

  function mkLine(k, v) {
    var line = mk('div', 'adm-line');
    line.appendChild(mk('span', 'adm-k', k));
    line.appendChild(mk('span', 'adm-v', v));
    return line;
  }

  function buildMemberCard(m) {
    var info = memberStatusInfo(m);
    var busy = admin.busyId === m.id;
    var card = mk('div', 'adm-card');
    card.setAttribute('data-uid', m.id);

    var head = mk('div', 'adm-card-head');
    var nameWrap = mk('div', 'adm-name');
    nameWrap.appendChild(mk('span', null, m.display_name || '(이름 없음)'));
    if (m.role === 'admin') nameWrap.appendChild(mk('span', 'adm-role', '관리자'));
    if (app.user && m.id === app.user.id) nameWrap.appendChild(mk('span', 'adm-role adm-me', '나'));
    var refN = Number(m.referral_count || 0);
    if (refN > 0) nameWrap.appendChild(mk('span', 'adm-ref-chip', '초대 ' + refN + '명'));
    head.appendChild(nameWrap);
    var badges = mk('div', 'adm-badges');
    badges.appendChild(mk('span', 'adm-badge ' + info.cls, info.label));
    if (memberHasNoEmail(m)) badges.appendChild(mk('span', 'adm-tag is-noemail', '이메일 없음'));
    if (!m.expires_at) {
      if (m.status !== 'suspended') badges.appendChild(mk('span', 'adm-tag is-life', '평생'));
    } else if (info.cls !== 'ended' && m.status !== 'suspended') {
      var dday = expiresDaysLeft(m);
      if (dday !== null) {
        var dcls = dday <= 3 ? ' is-urgent' : (dday <= 10 ? ' is-soon' : ' is-day');
        badges.appendChild(mk('span', 'adm-tag dday' + dcls, 'D-' + dday));
      }
    }
    head.appendChild(badges);
    card.appendChild(head);

    card.appendChild(mkLine('이메일', m.email || '—'));
    card.appendChild(mkLine('연락처', m.phone || '—'));
    card.appendChild(mkLine('가입일', fmtDate(m.created_at) || '—'));
    // 최근 접속 — 관리자 전용(user_activity 는 관리자만 SELECT 가능). 일반 회원 화면에는 두지 않는다.
    var act = admin.activity ? admin.activity[m.id] : null;
    var actText = activityText(act);
    var actLine = mk('div', 'adm-line');
    actLine.appendChild(mk('span', 'adm-k adm-k-act', '최근 접속'));
    actLine.appendChild(actText ? mk('span', 'adm-v', actText) : mk('span', 'adm-v adm-none', '접속 기록 없음'));
    card.appendChild(actLine);
    var expText = m.expires_at ? (fmtDate(m.expires_at) + (info.label === '만료' ? ' (만료됨)' : '')) : '평생';
    card.appendChild(mkLine('만료일', expText));

    var quick = mk('div', 'adm-quick');
    var mkQ = function (label, cls, fn, action, days) {
      var b = mkBtn(label, 'adm-qbtn' + (cls ? ' ' + cls : ''), fn, { 'data-action': action, 'data-uid': m.id });
      if (days !== undefined) b.setAttribute('data-days', String(days));
      if (busy) b.disabled = true;
      return b;
    };
    quick.appendChild(mkQ('+7일', '', function () { adminExtend(m, 7); }, 'extend', 7));
    quick.appendChild(mkQ('+30일', '', function () { adminExtend(m, 30); }, 'extend', 30));
    quick.appendChild(mkQ('+90일', '', function () { adminExtend(m, 90); }, 'extend', 90));
    quick.appendChild(mkQ('+365일', '', function () { adminExtend(m, 365); }, 'extend', 365));
    quick.appendChild(mkQ('평생', '', function () { adminLife(m); }, 'life'));
    quick.appendChild(mkQ('중지', 'danger', function () { adminSuspend(m); }, 'suspend'));
    card.appendChild(quick);

    var dateRow = mk('div', 'adm-row');
    var dateInput = mk('input', 'input');
    dateInput.type = 'date';
    dateInput.value = m.expires_at ? fmtDate(m.expires_at) : '';
    dateInput.setAttribute('data-field', 'expiry');
    dateInput.setAttribute('data-uid', m.id);
    dateInput.setAttribute('aria-label', (m.display_name || '회원') + ' 만료일');
    var applyBtn = mkBtn('만료일 적용', 'adm-mini', function () { adminSetExpiry(m, dateInput.value); }, { 'data-action': 'set-expiry', 'data-uid': m.id });
    if (busy) applyBtn.disabled = true;
    dateRow.appendChild(dateInput);
    dateRow.appendChild(applyBtn);
    card.appendChild(dateRow);

    var memoRow = mk('div', 'adm-row');
    var memoInput = mk('input', 'input');
    memoInput.type = 'text';
    memoInput.maxLength = 300;
    memoInput.value = m.admin_note || '';
    memoInput.placeholder = '관리자 메모';
    memoInput.setAttribute('data-field', 'memo');
    memoInput.setAttribute('data-uid', m.id);
    memoInput.setAttribute('aria-label', (m.display_name || '회원') + ' 관리자 메모');
    var memoBtn = mkBtn('메모 저장', 'adm-mini', function () { adminSaveMemo(m, memoInput.value); }, { 'data-action': 'save-memo', 'data-uid': m.id });
    if (busy) memoBtn.disabled = true;
    memoRow.appendChild(memoInput);
    memoRow.appendChild(memoBtn);
    card.appendChild(memoRow);

    if (admin.msg && admin.msg.uid === m.id && admin.msg.text) {
      card.appendChild(mk('p', 'msg adm-card-msg' + (admin.msg.kind ? ' ' + admin.msg.kind : ''), admin.msg.text));
    }
    return card;
  }

  function indexOfMember(id) {
    for (var i = 0; i < admin.members.length; i++) {
      if (admin.members[i] && admin.members[i].id === id) return i;
    }
    return -1;
  }

  function setAdminMsg(uid, kind, text) {
    admin.msg = { uid: uid, kind: kind || '', text: text || '' };
  }

  function adminUpdate(member, patch, okText) {
    if (!member || admin.busyId) return;
    if (patch && patch.status === 'suspended' && app.user && member.id === app.user.id) {
      setAdminMsg(member.id, 'err', '내 계정은 중지할 수 없어요.');
      renderAdminList();
      return;
    }
    admin.busyId = member.id;
    admin.msg = null;
    var uid = member.id;
    Promise.resolve().then(function () {
      return app.client.from('profiles').update(patch).eq('id', uid).select('*').maybeSingle();
    }).then(function (res) {
      admin.busyId = null;
      if (res && res.error) {
        setAdminMsg(uid, 'err', translateAuthError(res.error));
        renderAdminList();
        return;
      }
      var idx = indexOfMember(uid);
      if (idx !== -1) {
        if (res && res.data) {
          admin.members[idx] = res.data;
        } else {
          for (var k in patch) if (hasOwn(patch, k)) admin.members[idx][k] = patch[k];
        }
      }
      if (app.user && uid === app.user.id && idx !== -1) {
        app.profile = admin.members[idx];
        writeCachedProfile(app.profile);
        updateHeaderExtras();
      }
      setAdminMsg(uid, 'ok', okText || '저장했어요.');
      renderAdmin();
    }).catch(function (err) {
      admin.busyId = null;
      setAdminMsg(uid, 'err', translateAuthError(err));
      renderAdminList();
    });
  }

  function adminExtend(member, days) {
    var base = Date.now();
    if (member.status === 'active' && member.expires_at) {
      var cur = new Date(member.expires_at).getTime();
      if (isFinite(cur) && cur > base) base = cur;
    }
    var next = new Date(base + days * DAY);
    adminUpdate(member, { status: 'active', expires_at: next.toISOString() },
      (member.status === 'pending' ? '승인하고 ' : '') + '+' + days + '일 적용 (' + fmtDate(next.toISOString()) + '까지)');
  }

  function adminLife(member) {
    adminUpdate(member, { status: 'active', expires_at: null }, '평생 이용으로 바꿨어요.');
  }

  function adminSuspend(member) {
    if (app.user && member.id === app.user.id) {
      setAdminMsg(member.id, 'err', '내 계정은 중지할 수 없어요.');
      renderAdminList();
      return;
    }
    adminUpdate(member, { status: 'suspended' }, '이용을 중지했어요.');
  }

  function adminSetExpiry(member, value) {
    var dt = parseYmdEndOfDay(value);
    if (!dt) {
      setAdminMsg(member.id, 'err', '만료일 날짜를 선택해 주세요.');
      renderAdminList();
      return;
    }
    var patch = { expires_at: dt.toISOString() };
    if (dt.getTime() > Date.now()) patch.status = 'active';
    adminUpdate(member, patch, '만료일을 ' + fmtDate(dt.toISOString()) + '로 바꿨어요.');
  }

  function adminSaveMemo(member, value) {
    var note = String(value === undefined || value === null ? '' : value).slice(0, 300);
    adminUpdate(member, { admin_note: note }, '메모를 저장했어요.');
  }

  // ------------------------------------------------------------ 12. 미리보기(mock) 백엔드
  //  supabase-js v2 의 쓰이는 부분만 같은 모양으로 흉내 낸다.
  //  (auth.getSession / signInWithPassword / signUp / signOut,
  //   from(table).select().eq().order().maybeSingle(), .update().eq().select().maybeSingle(), .upsert(row, {onConflict}))
  function createMockBackend(userOpts) {
    userOpts = userOpts || {};
    var DB_KEY = 'dobae-preview-db';
    var SESSION_KEY = 'dobae-preview-session';
    var confirmOn = userOpts.confirmEmail !== undefined
      ? !!userOpts.confirmEmail
      : getQueryParam('confirmEmail') === '1';

    function nowIso() { return new Date().toISOString(); }
    function uuid() {
      return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) {
        var r = Math.floor(Math.random() * 16);
        var v = c === 'x' ? r : ((r & 0x3) | 0x8);
        return v.toString(16);
      });
    }

    function seedAccount(db, id, email, name, role, status, expOffsetMs, createdOffsetMs) {
      var now = Date.now();
      var created = new Date(now - (createdOffsetMs || 0)).toISOString();
      db.users[email] = { id: id, email: email, password: '123456', display_name: name, phone: '' };
      db.profiles[id] = {
        id: id, email: email, display_name: name, phone: '',
        role: role, status: status,
        expires_at: expOffsetMs === null || expOffsetMs === undefined ? null : new Date(now + expOffsetMs).toISOString(),
        admin_note: '',
        created_at: created, updated_at: created
      };
    }

    function freshDb() {
      var db = { users: {}, profiles: {}, states: {}, activity: {}, feedback: [] };
      seedAccount(db, '11111111-1111-4111-8111-111111111111', 'admin@demo.local', '관리자', 'admin', 'active', null, 50 * DAY);
      seedAccount(db, '22222222-2222-4222-8222-222222222222', 'active@demo.local', '도배공', 'user', 'active', 30 * DAY, 40 * DAY);
      seedAccount(db, '33333333-3333-4333-8333-333333333333', 'pending@demo.local', '승인대기', 'user', 'pending', null, 3 * DAY);
      seedAccount(db, '44444444-4444-4444-8444-444444444444', 'expired@demo.local', '만료회원', 'user', 'active', -5 * DAY, 20 * DAY);
      seedAccount(db, '55555555-5555-4555-8555-555555555555', 'suspended@demo.local', '중지회원', 'user', 'suspended', null, 10 * DAY);
      return db;
    }

    function loadDb() {
      var raw = lsGet(DB_KEY);
      if (raw) {
        try {
          var d = JSON.parse(raw);
          if (d && d.users && d.profiles && d.states) {
            if (!d.activity) d.activity = {};
            if (!d.feedback) d.feedback = [];
            return d;
          }
        } catch (e) {}
      }
      return freshDb();
    }
    var db = loadDb();
    function persist() { lsSet(DB_KEY, JSON.stringify(db)); }
    persist();   // 첫 실행이면 데모 계정 시드를 즉시 저장해 둔다(freshDb 의 now 기준이 흔들리지 않게)

    function findUserById(id) {
      for (var e in db.users) {
        if (hasOwn(db.users, e) && db.users[e].id === id) return db.users[e];
      }
      return null;
    }
    function currentUser() {
      var uid = lsGet(SESSION_KEY);
      return uid ? findUserById(uid) : null;
    }
    function publicUser(u) {
      return {
        id: u.id,
        email: u.email,
        user_metadata: { display_name: u.display_name || '', phone: u.phone || '' }
      };
    }
    function sessionFor(u) {
      return {
        access_token: 'mock-access-' + u.id,
        token_type: 'bearer',
        expires_in: 3600,
        expires_at: Math.floor(Date.now() / 1000) + 3600,
        refresh_token: 'mock-refresh-' + u.id,
        user: publicUser(u)
      };
    }

    function matchesFilters(row, filters) {
      for (var i = 0; i < filters.length; i++) {
        if (row[filters[i].col] !== filters[i].val) return false;
      }
      return true;
    }

    function run(q) {
      var me = currentUser();
      var myProfile = me ? db.profiles[me.id] : null;
      var isAdminNow = !!(myProfile && myProfile.role === 'admin' && myProfile.status === 'active');
      var isActiveNow = !!(myProfile && myProfile.status === 'active' &&
        (!myProfile.expires_at || new Date(myProfile.expires_at).getTime() > Date.now()));

      if (q.table === 'profiles') {
        if (q.action === 'select') {
          if (!me) return { data: null, error: { message: 'not authenticated', code: 'PGRST301', status: 401 } };
          var rows = [];
          for (var id in db.profiles) if (hasOwn(db.profiles, id)) rows.push(db.profiles[id]);
          if (!isAdminNow) rows = rows.filter(function (r) { return r.id === me.id; });
          rows = rows.filter(function (r) { return matchesFilters(r, q.filters); });
          rows.sort(function (a, b) { return String(b.created_at || '').localeCompare(String(a.created_at || '')); });
          if (q.single) {
            if (rows.length > 1) return { data: null, error: { message: 'multiple rows returned', code: 'PGRST116', status: 406 } };
            return { data: rows.length ? cloneJson(rows[0]) : null, error: null };
          }
          return { data: cloneJson(rows), error: null };
        }
        if (q.action === 'update') {
          if (!me) return { data: null, error: { message: 'not authenticated', code: 'PGRST301', status: 401 } };
          var target = null;
          for (var pid in db.profiles) {
            if (hasOwn(db.profiles, pid) && matchesFilters(db.profiles[pid], q.filters)) target = db.profiles[pid];
          }
          if (!target) return { data: null, error: null };
          if (!isAdminNow && target.id !== me.id) return { data: null, error: null };
          var patch = q.payload || {};
          var PROTECTED = ['role', 'status', 'expires_at', 'admin_note', 'email'];
          if (!isAdminNow) {
            for (var pi = 0; pi < PROTECTED.length; pi++) {
              var pk = PROTECTED[pi];
              if (hasOwn(patch, pk) && patch[pk] !== target[pk]) {
                return { data: null, error: { message: '보호된 프로필 항목(role, status, expires_at, admin_note, email)은 관리자만 변경할 수 있습니다.', code: '42501', status: 403 } };
              }
            }
          }
          for (var k in patch) {
            if (!hasOwn(patch, k)) continue;
            if (k === 'id' || k === 'created_at' || k === 'updated_at') continue;
            if (!isAdminNow && k !== 'display_name' && k !== 'phone') continue;
            target[k] = patch[k];
          }
          target.updated_at = nowIso();
          persist();
          if (q.returning) {
            return { data: q.single ? cloneJson(target) : [cloneJson(target)], error: null };
          }
          return { data: null, error: null };
        }
      }

      if (q.table === 'user_app_state') {
        if (q.action === 'select') {
          if (!me) return { data: null, error: { message: 'not authenticated', code: 'PGRST301', status: 401 } };
          if (!isActiveNow) return { data: null, error: null };
          var st = db.states[me.id];
          if (!st) return { data: null, error: null };
          if (!matchesFilters(st, q.filters)) return { data: null, error: null };
          return { data: cloneJson(st), error: null };
        }
        if (q.action === 'upsert') {
          if (!me) return { data: null, error: { message: 'not authenticated', code: 'PGRST301', status: 401 } };
          if (!isActiveNow) {
            return { data: null, error: { message: 'new row violates row-level security policy for table "user_app_state"', code: '42501', status: 403 } };
          }
          var row = q.payload || {};
          if (row.user_id !== me.id) {
            return { data: null, error: { message: 'new row violates row-level security policy for table "user_app_state"', code: '42501', status: 403 } };
          }
          db.states[me.id] = { user_id: me.id, data: cloneJson(row.data || {}), updated_at: nowIso() };
          persist();
          return { data: q.returning ? cloneJson(db.states[me.id]) : null, error: null };
        }
      }

      if (q.table === 'user_activity') {
        // 실서버와 같은 규칙: SELECT 는 관리자만, 그 외에는 아무것도 할 수 없다(RPC 전용).
        if (q.action === 'select') {
          if (!me) return { data: null, error: { message: 'not authenticated', code: 'PGRST301', status: 401 } };
          if (!isAdminNow) return { data: [], error: null };
          var arows = [];
          for (var auid in db.activity) if (hasOwn(db.activity, auid)) arows.push(db.activity[auid]);
          arows = arows.filter(function (r) { return matchesFilters(r, q.filters); });
          return { data: cloneJson(arows), error: null };
        }
      }

      if (q.table === 'feedback') {
        // 실서버와 같은 규칙: SELECT·UPDATE 는 관리자만, 쓰기는 RPC submit_feedback() 전용.
        if (q.action === 'select') {
          if (!me) return { data: null, error: { message: 'not authenticated', code: 'PGRST301', status: 401 } };
          if (!isAdminNow) return { data: [], error: null };
          var frows = (db.feedback || []).filter(function (r) { return matchesFilters(r, q.filters); });
          frows.sort(function (a, b) { return String(b.created_at || '').localeCompare(String(a.created_at || '')); });
          return { data: cloneJson(frows), error: null };
        }
        if (q.action === 'update') {
          if (!me) return { data: null, error: { message: 'not authenticated', code: 'PGRST301', status: 401 } };
          if (!isAdminNow) return { data: null, error: null };
          var ftarget = null;
          for (var fi = 0; fi < (db.feedback || []).length; fi++) {
            if (matchesFilters(db.feedback[fi], q.filters)) ftarget = db.feedback[fi];
          }
          if (!ftarget) return { data: null, error: null };
          var fpatch = q.payload || {};
          if (fpatch.status === 'new' || fpatch.status === 'done') ftarget.status = fpatch.status;
          persist();
          if (q.returning) return { data: q.single ? cloneJson(ftarget) : [cloneJson(ftarget)], error: null };
          return { data: null, error: null };
        }
      }

      return { data: null, error: { message: 'mock: 지원하지 않는 요청 ' + q.table + '/' + q.action, status: 400 } };
    }

    function from(table) {
      var q = { table: table, action: 'select', payload: null, filters: [], orderBy: null, returning: false, single: null };
      var builder = {
        select: function () { if (q.action === 'select') q.returning = true; else q.returning = true; return builder; },
        eq: function (col, val) { q.filters.push({ col: col, val: val }); return builder; },
        order: function (col, opt) { q.orderBy = { col: col, ascending: !(opt && opt.ascending === false) }; return builder; },
        maybeSingle: function () { q.single = 'maybe'; return builder; },
        single: function () { q.single = 'one'; return builder; },
        update: function (patch) { q.action = 'update'; q.payload = patch; return builder; },
        insert: function (row) { q.action = 'insert'; q.payload = row; return builder; },
        upsert: function (row, opt) { q.action = 'upsert'; q.payload = row; q.onConflict = opt && opt.onConflict; return builder; },
        then: function (onFulfilled, onRejected) {
          return Promise.resolve().then(function () { return run(q); }).then(onFulfilled, onRejected);
        }
      };
      return builder;
    }

    return {
      auth: {
        getSession: function () {
          return Promise.resolve().then(function () {
            var u = currentUser();
            if (!u) return { data: { session: null }, error: null };
            return { data: { session: sessionFor(u) }, error: null };
          });
        },
        signInWithPassword: function (creds) {
          return Promise.resolve().then(function () {
            var email = trim(creds && creds.email).toLowerCase();
            var pw = String((creds && creds.password) || '');
            var u = db.users[email];
            if (!u || u.password !== pw) {
              return { data: { user: null, session: null }, error: { message: 'Invalid login credentials', status: 400 } };
            }
            lsSet(SESSION_KEY, u.id);
            var s = sessionFor(u);
            return { data: { user: s.user, session: s }, error: null };
          });
        },
        signUp: function (params) {
          return Promise.resolve().then(function () {
            var email = trim(params && params.email).toLowerCase();
            var pw = String((params && params.password) || '');
            if (!email || pw.length < 6) {
              return { data: { user: null, session: null }, error: { message: 'Password should be at least 6 characters', status: 400 } };
            }
            if (db.users[email]) {
              return { data: { user: null, session: null }, error: { message: 'User already registered', status: 422 } };
            }
            var meta = (params && params.options && params.options.data) || {};
            var id = uuid();
            var t = nowIso();
            var u = {
              id: id, email: email, password: pw,
              display_name: String(meta.display_name || ''), phone: String(meta.phone || '')
            };
            db.users[email] = u;
            db.profiles[id] = {
              id: id, email: email,
              display_name: u.display_name, phone: u.phone,
              role: 'user', status: 'pending', expires_at: null, admin_note: '',
              created_at: t, updated_at: t
            };
            persist();
            if (confirmOn) {
              return { data: { user: publicUser(u), session: null }, error: null };
            }
            lsSet(SESSION_KEY, id);
            var s = sessionFor(u);
            return { data: { user: s.user, session: s }, error: null };
          });
        },
        signOut: function () {
          return Promise.resolve().then(function () {
            lsRemove(SESSION_KEY);
            return { error: null };
          });
        }
      },
      rpc: function (name, args) {
        return Promise.resolve().then(function () {
          if (name === 'submit_feedback') {
            var me = currentUser();
            if (!me) return { data: null, error: { message: 'not_authenticated', code: '28000', status: 401 } };
            var cat = trim(args && args.p_category);
            var msg = trim(args && args.p_message);
            if (cat !== '불편' && cat !== '기능요청' && cat !== '기타') {
              return { data: null, error: { message: 'invalid_category', code: '22023', status: 400 } };
            }
            if (!msg) return { data: null, error: { message: 'invalid_message', code: '22023', status: 400 } };
            if (msg.length > 1000) return { data: null, error: { message: 'message_too_long', code: '22023', status: 400 } };
            if (!db.feedback) db.feedback = [];
            var now = Date.now();
            var last = 0;
            for (var fi = 0; fi < db.feedback.length; fi++) {
              if (db.feedback[fi].user_id === me.id) {
                var ft = new Date(db.feedback[fi].created_at).getTime();
                if (isFinite(ft) && ft > last) last = ft;
              }
            }
            if (last && now - last < 60000) {
              return { data: { ok: false, reason: 'rate_limited', retry_after_seconds: Math.max(1, Math.ceil((60000 - (now - last)) / 1000)) }, error: null };
            }
            var pro = db.profiles[me.id] || {};
            var nextId = 1;
            for (var fj = 0; fj < db.feedback.length; fj++) {
              if (Number(db.feedback[fj].id) >= nextId) nextId = Number(db.feedback[fj].id) + 1;
            }
            var row = {
              id: nextId, user_id: me.id, user_email: pro.email || me.email || '', user_name: pro.display_name || '',
              category: cat, message: msg, status: 'new', created_at: new Date(now).toISOString()
            };
            db.feedback.push(row);
            persist();
            return { data: { ok: true, id: row.id, status: 'new', category: cat, created_at: row.created_at }, error: null };
          }
          return { data: null, error: { message: 'mock: 지원하지 않는 RPC ' + name, code: 'P0001', status: 400 } };
        });
      },
      from: from
    };
  }

  // ------------------------------------------------------------ 13. 부트
  function bindWindowEvents() {
    if (typeof win.addEventListener === 'function') {
      win.addEventListener('online', onOnline);
      win.addEventListener('offline', onOffline);
    }
    if (doc && typeof doc.addEventListener === 'function') {
      // 체험 중 백업·불러오기·CSV·계정 버튼은 앱 자체 동작 전에 가로채 안내만 띄운다.
      doc.addEventListener('click', onDemoClickCapture, true);
      // 탭이 다시 보이게 되면 마지막 전송에서 10분 이상 지났을 때만 다시 기록하고,
      // 2.2.39: 결제 후 복귀했을 수 있으니 프로필을 3초 뒤 바로 다시 확인한다.
      doc.addEventListener('visibilitychange', function () {
        if (doc.visibilityState === 'visible') {
          recordMyActivity();
          scheduleReturnProfileCheck();
        }
      });
      // 창이 다시 포커스를 받을 때도(다른 탭에서 결제하고 돌아온 순간) 바로 확인
      if (typeof win.addEventListener === 'function') win.addEventListener('focus', scheduleReturnProfileCheck);
    }
    if (typeof setInterval === 'function') {
      setInterval(function () {
        if (app.view === 'app' && sync.started) silentProfileCheck();
      }, PROFILE_POLL);
    }
  }

  function boot() {
    captureNotrackFromUrl();
    captureRefFromUrl();
    injectStyle();
    buildShell();
    bindWindowEvents();

    if (CLIENT_MISSING) {
      showGate('loaderror');
      return;
    }
    if (PREVIEW) {
      app.client = createMockBackend({});
    } else {
      try {
        app.client = win.supabase.createClient(SUPA_URL, SUPA_KEY);
      } catch (e) {
        showGate('loaderror');
        return;
      }
    }

    // 세션·승인 상태를 확인하기 전에는 잠금 화면을 먼저 띄워 앱 내용이 잠깐 보이지 않게 한다.
    app.view = 'loading';
    if (doc.body && doc.body.classList) doc.body.classList.add('dobae-locked');
    if (gateEl) gateEl.hidden = false;
    renderGate();

    // 카카오·구글 OAuth 복귀 주소(?code=... / ?error=...)는 세션 확인 전에 읽어 둔다.
    var oauthParams = (CONFIG_PRESENT && !PREVIEW) ? readUrlOAuthParams() : { error: '', error_code: '', error_description: '', code: '', provider: '' };
    var oauthProvider = lastOAuthProvider();   // 마지막으로 누른 로그인 버튼(카카오/구글) — 복귀 오류 문구 분기용
    function finishOAuthLanding(notice, kind) {
      stripAuthQueryFromUrl();
      showGate('landing', notice || '', kind || '');
    }

    Promise.resolve().then(function () {
      return app.client.auth.getSession();
    }).then(function (res) {
      var session = res && res.data ? res.data.session : null;
      if (session && session.user) {
        stripAuthQueryFromUrl();   // 로그인 성공 후 주소창의 ?code=... 정리
        app.session = session;
        app.user = session.user;
        afterSignedIn('init');
        return;
      }
      if (!isOnline() && tryOfflineCachedApp()) return;
      if (oauthParams.error || oauthParams.error_code) {
        finishOAuthLanding(oauthErrorNotice(oauthParams, oauthProvider), 'err');
        return;
      }
      if (oauthParams.code) {
        finishOAuthLanding(oauthProviderKo(oauthParams.provider || oauthProvider) + ' 로그인 연결에 실패했어요. 처음부터 다시 시도해 주세요.', 'err');
        return;
      }
      showGate('landing');
    }).catch(function (err) {
      if (!isOnline() && tryOfflineCachedApp()) return;
      if (oauthParams.error || oauthParams.error_code) {
        finishOAuthLanding(oauthErrorNotice(oauthParams, oauthProvider), 'err');
        return;
      }
      if (isNetworkError(err)) showGate('landing', '인터넷 연결을 확인해 주세요.', 'err');
      else showGate('landing');
    });
  }

  // 오프라인인데 이 기기에 캐시된 사용중 계정이 있으면 로컬 데이터로 계속 쓰게 해 준다.
  // (온라인이 되면 다시 세션·승인 상태를 확인한다.)
  function tryOfflineCachedApp() {
    var cachedUid = lsGet(META_PREFIX + 'lastUid');
    var cached = cachedUid ? readCachedProfile(cachedUid) : null;
    if (cached && computeView(cached) === 'app') {
      app.user = { id: cached.id, email: cached.email || '' };
      app.session = null;
      applyProfile(cached);
      setSyncStatus('offline');
      return true;
    }
    return false;
  }

  // 테스트·디버그용 상태 열람 훅 (읽기 전용 스냅샷)
  win.DobaeAuthCloud = {
    onLocalChange: onLocalChange,
    // 체험 튜토리얼 마지막 단계 '카카오/구글로 시작하기' → 체험 종료 후 가입/로그인 시트(signup) 직행
    exitDemoToSignup: function () { exitDemoToAuth(); },
    // 체험 모드 중에만 index.html 이 dobae:* 저장을 메모리 맵으로 돌리게 하는 어댑터(평소 null)
    demoStore: demoStoreApi,
    _mockBackendFactory: createMockBackend,
    _state: function () {
      return {
        mode: app.mode,
        view: app.view,
        busy: app.busy,
        pendingRef: lsGet(REF_KEY) || '',
        demo: {
          active: demo.active,
          keyCount: (demo.active && demo.data) ? (function () { var n = 0; for (var k in demo.data) if (hasOwn(demo.data, k)) n++; return n; })() : 0,
          siteJson: (demo.active && demo.data && demo.data['dobae:site:' + DEMO_SITE_ID]) ? cloneJson(JSON.parse(demo.data['dobae:site:' + DEMO_SITE_ID])) : null
        },
        user: app.user ? { id: app.user.id, email: app.user.email } : null,
        profile: app.profile ? cloneJson(app.profile) : null,
        sync: {
          status: sync.status,
          started: sync.started,
          uid: sync.uid,
          initialized: sync.initialized,
          dirty: sync.dirty,
          savingNow: sync.savingNow,
          lastUploadedJson: sync.lastUploadedJson,
          migration: sync.migration ? cloneJson(sync.migration) : null
        },
        admin: {
          open: admin.open,
          loading: admin.loading,
          loaded: admin.loaded,
          filter: admin.filter,
          sort: admin.sort,
          query: admin.query,
          count: admin.members.length,
          activityCount: (function () { var n = 0; for (var k in admin.activity) if (hasOwn(admin.activity, k)) n++; return n; })(),
          busyId: admin.busyId,
          error: admin.error,
          feedbackCount: admin.feedback.length,
          feedbackNewCount: adminFeedbackNewCount(),
          feedbackFilter: admin.feedbackFilter
        }
      };
    }
  };

  if (doc.readyState === 'loading' && typeof doc.addEventListener === 'function') {
    doc.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
