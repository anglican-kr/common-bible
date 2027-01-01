// @ts-check
"use strict";

// 전례독서 알림의 아이폰 시험(이슈 #1215, 설계 docs/design/prayer-reminders.md §14의 1단계). 설정 「디버그 모드」의 dev 전용 줄이 동적
// `import()`로만 불러온다(settings-ui.js `makePushTestRow`). 이 기기를 구독하고, 그 구독을 사용자가 복사해 시험 알림을 손으로 보내는 쪽에
// 건넨다. 서버와 저장소는 없다. 아이폰에서 알림을 눌렀을 때 그 기도의 화면이 열리는지만 보려는 것이고, 확인이 끝나면 이 파일과 줄을 지운다.
// 선언형 웹 푸시라 서비스 워커의 `push` 처리가 필요 없다. iOS 18.4보다 앞선 아이폰과 다른 브라우저에서는 시험하지 않는다.

// ── BEGIN PUSH_TEST ──
// dev 호스트(helpers.js `DEV_HOSTS`, sw.js `IS_DEV`와 같다. push-test.test.js가 비교한다).
const PUSH_TEST_HOSTS = ["dev.anglican.kr", "localhost", "127.0.0.1"];
// 시험에만 쓰는 VAPID 공개 키. 운영의 키는 서버를 만들 때 seoul에서 따로 만든다.
const PUSH_TEST_KEY = "BKXn2_g7_8eXf-kFwE4nljBEaweTi3yF39C41Ajgu3vuTrdDBX_SYCJEXlv3C-10udUBoymf7NTg81D6XwuuTUo";

/** @param {string} text  Base64url, no padding @returns {Uint8Array<ArrayBuffer>} */
function keyBytes(text) {
  const bin = atob(text.replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/**
 * 시험할 수 없는 까닭. 시험할 수 있으면 null이다.
 * @param {{ hostname: string, standalone: boolean, supported: boolean, permission: string }} s @returns {string | null}
 */
function pushTestRefusal(s) {
  if (!PUSH_TEST_HOSTS.includes(s.hostname)) return "운영 주소에서는 알림을 시험할 수 없습니다.";
  if (!s.standalone) return "홈 화면에 추가한 앱에서 눌러 주세요.";
  if (!s.supported) return "이 기기에서는 웹 알림을 받을 수 없습니다.";
  if (s.permission !== "granted") return "알림이 허용되지 않았습니다. 기기의 설정에서 이 앱의 알림을 허용한 뒤 다시 눌러 주세요.";
  return null;
}
// ── END PUSH_TEST ──

/** @returns {Promise<PushSubscription | null>} */
async function currentSubscription() {
  const reg = await navigator.serviceWorker.ready;
  return reg.pushManager.getSubscription();
}

/**
 * 이 기기를 구독하고 구독의 글(JSON)을 돌려준다. 권한은 단추를 누른 처리 안에서 먼저 물어야 해서(WebKit) 부르는 쪽이 묻는다.
 * @param {string} permission @returns {Promise<{ refusal: string } | { text: string }>}
 */
async function subscribeForTest(permission) {
  const refusal = pushTestRefusal({
    hostname: location.hostname, standalone: matchMedia("(display-mode: standalone)").matches,
    supported: "serviceWorker" in navigator && "PushManager" in window, permission,
  });
  if (refusal) return { refusal };
  // 앞선 시험의 구독이 다른 키로 만든 것이면 새 키로 구독할 수 없어 먼저 해지한다
  await (await currentSubscription())?.unsubscribe();
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(PUSH_TEST_KEY) });
  return { text: JSON.stringify(sub) };
}

/** @returns {Promise<boolean>} 구독이 있어 해지했으면 참 */
async function endPushTest() {
  return (await (await currentSubscription())?.unsubscribe()) ?? false;
}

export { subscribeForTest, endPushTest };
