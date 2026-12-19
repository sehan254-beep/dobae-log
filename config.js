/* 도배 현장 정산장 — 2단계(로그인·클라우드·관리자) 설정 파일
 *
 * 사용 방법
 *  1) Supabase(무료 플랜) 프로젝트를 만듭니다.
 *  2) Supabase SQL Editor 에서 supabase_schema.sql 을 실행합니다.
 *  3) 아래 supabaseUrl / supabaseAnonKey 를 Project Settings → API 값으로 채웁니다.
 *     (anon public key 는 브라우저에 노출해도 되는 공개 키입니다. service_role 키는 절대 넣지 마세요.)
 *  4) supabaseUrl 과 supabaseAnonKey 가 "둘 다 비어 있으면" 앱은 기존 1단계(이 기기 로컬 저장) 모드로
 *     그대로 동작합니다. 배포 전·오프라인·미설정 상태에서도 화면이 깨지지 않습니다.
 *  5) 로컬에서 로그인·승인대기·관리자 화면만 미리 보고 싶으면 주소 뒤에 ?previewAuth=1 을 붙이세요.
 *     (미리보기는 config 가 비어 있을 때만 동작하는 모의(mock) 데이터입니다. 실제 서버에 저장되지 않습니다.)
 */
window.DOBAE_CONFIG = {
  supabaseUrl: "",       // 나중에 연결 시 채움 (예: "https://xxxxx.supabase.co")
  supabaseAnonKey: "",   // 나중에 연결 시 채움 (예: "eyJhbGciOi...")
  appName: "도배 현장 정산장",
  contactText: "가입 승인·이용권 문의는 관리자에게 연락해 주세요.",
  priceGuide: "이용권 승인 후 모든 기기에서 자동 저장·동기화됩니다."
};
