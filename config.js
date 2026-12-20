/* 도배 현장 정산장 — 2단계(로그인·클라우드·관리자) 설정 파일
 *
 * 연결된 Supabase 프로젝트: dobae-log (서울 / ap-northeast-2, 무료 플랜)
 *  - supabaseUrl / supabaseAnonKey 는 브라우저에 노출해도 되는 공개(publishable) 키입니다.
 *    service_role / secret 키는 절대 여기에 넣지 마세요.
 *  - supabaseUrl 과 supabaseAnonKey 가 "둘 다 비어 있으면" 앱은 기존 1단계(이 기기 로컬 저장) 모드로
 *    그대로 동작합니다. 배포 전·오프라인·미설정 상태에서도 화면이 깨지지 않습니다.
 *  - 로컬에서 로그인·승인대기·관리자 화면만 미리 보고 싶으면 주소 뒤에 ?previewAuth=1 을 붙이세요.
 *    (미리보기는 config 가 비어 있을 때만 동작하는 모의(mock) 데이터입니다. 실제 서버에 저장되지 않습니다.)
 */
window.DOBAE_CONFIG = {
  supabaseUrl: "https://nvuebnabckukxrjgkyrl.supabase.co",
  supabaseAnonKey: "sb_publishable_gw3p5zCIM00v8VKpCewhtw_jYDl0IYh",
  appName: "도배 현장 정산장",
  contactText: "1개월 무료 체험 후 연 20,000원으로 계속 이용하실 수 있습니다. 결제·승인 안내는 운영자에게 문의해 주세요.",
  priceGuide: "1개월 무료 체험 · 연 20,000원 (월 약 1,660원)"
};
