/* 도배통 (도배 현장 정산) — 2단계(로그인·클라우드·관리자) 설정 파일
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
  appName: "도배통",
  contactText: "결제하시면 입력하신 이메일 계정으로 결제한 기간(90일·180일·365일)만큼 자동으로 연장됩니다. 앱 가입 이메일과 똑같은 이메일을 입력해 주세요.",
  priceGuide: "3개월 9,900원 · 6개월 18,000원 · 1년 30,000원(9,600원 절약 · 24% 할인) · 자동결제 없음",
  // 카카오 JavaScript 키 — 브라우저에 노출해도 되는 공개 클라이언트 키(REST API 키·Admin 키·Client Secret 아님)
  // 카카오톡 공유 SDK(Kakao.Share.sendDefault) 초기화에만 사용. JS SDK 도메인: https://sehan254-beep.github.io
  kakaoJsKey: "fa134d9201ac24e83c62e99be79c7d0e",
  // 그로블(groble.im) 공개 판매 페이지 — 카드·카카오·네이버페이 결제 후 결제한 기간(90일·180일·365일)만큼 이메일로 자동 연장(웹훅)
  paymentUrl: "https://www.groble.im/products/qgJuSP"
};
