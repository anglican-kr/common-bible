// @ts-check

import { pageViewAddress } from "./app/masked-address.js";

window.dataLayer = window.dataLayer || [];
// The body pushes the `arguments` object exactly as Google's snippet does, so
// what gtag.js receives is unchanged. The unused rest parameter only declares
// the arity: TypeScript 7 no longer infers parameters from `arguments`.
/** @param {...unknown} _args */
function gtag(..._args) { (window.dataLayer ??= []).push(arguments); }
gtag("js", new Date());
// 태그가 스스로 보내는 기록(스크롤, 머문 시간 등)은 정해 둔 주소를 싣는다. 정해 두지 않으면 태그는 지금 주소 전체를 실으므로, 앱을 세례명 줄이나 축성일 주소로 열었을
// 때 첫 방문 기록 전에 나가는 기록이 그 주소를 싣는다(ADR-041 §8). 화면을 그릴 때마다 앱이 그 화면의 주소와 제목으로 다시 정한다(routing.js `trackPageView`)
gtag("set", { page_location: pageViewAddress(location.href) });
// The app sends each screen's page_view itself once the screen is drawn (routing.js trackPageView), with the title and
// address of what is on screen. Left to its default, the tag would also send the first screen on its own, often before
// the screen is drawn (the page's first title, the address it was opened with), and the first screen would count twice.
// 주소가 바뀌면 저절로 나가는 기록(Page changes based on browser history events)은 이 측정 ID의 스트림에서 애널리틱스 관리 화면으로
// 껐다(사용자 결정 2026-11-23, known-issues §46). 캘린더 목록의 주소 교체가 이에 기댄다. 측정 ID를 바꾸면 새 스트림에서도 꺼 둔다(pitfalls §43).
// 태그가 만드는 쿠키(`_ga`, `_ga_<ID>`)는 브라우저가 이 호스트에만(`cookie_domain: "none"`), HTTPS로만(`Secure`) 보내게 한다(ADR-015
// 「보조 결정: 쿠키 미사용」, 2026-12-07). 기본값은 쿠키를 상위 도메인 `anglican.kr`에 저장해, 그 아래 다른 사이트로 가는 요청에도 이 쿠키를
// 보낸다. `Secure`가 없어 `http://` 요청에도 암호화 없이 보낸다. `SameSite`는 `Strict`로 하지 않는다. 아이폰 Safari(WebKit)는 다른 사이트의
// 링크로 열린 화면에서 `Strict` 쿠키를 스크립트에 주지 않을 수 있고, 그러면 태그가 재방문자를 새 방문자로 센다(PR #864 리뷰).
// `display_mode`는 홈 화면에 설치한 앱으로 열었는지(`standalone`) 브라우저로 열었는지(`browser`)다. 구글 태그는 이것을 구별하지 않아 앱이 정한다(사용자
// 결정 2026-12-31). 설정에 두면 태그가 이 측정 ID로 보내는 모든 기록에 실린다. 애널리틱스의 맞춤 측정기준 「여는 방식」이 이 이름을 읽으므로 이름을 바꾸면
// 그쪽도 바꾼다.
gtag("config", "G-2Q4SRGVNQN", {
  send_page_view: false, cookie_domain: "none", cookie_flags: "SameSite=Lax;Secure", display_mode: displayMode(),
});

// How the page was opened, read once: a tab that turns into the app window when the app is installed stays `browser`
// until the page loads again. Unlike install.js `isStandalone()`, `(display-mode: fullscreen)` does not count: the
// installed app opens as `standalone` (manifest.webmanifest), and an ordinary tab put in full screen matches it too.
// install.js cannot be imported here: this file runs before the app modules, and importing it would run it early.
// A browser without `matchMedia` counts as `browser`: a throw would leave `window.gtag` unset and lose the visit.
function displayMode() {
  const home = window.matchMedia?.("(display-mode: standalone)")?.matches === true
    || /** @type {{ standalone?: unknown }} */ (navigator).standalone === true;
  return home ? "standalone" : "browser";
}

// Expose on window so other ESM modules (routing.js's trackPageView
// in particular) can call it as a bare global. After ADR-019's ESM
// transition, `function gtag()` is module-scoped to this file by default;
// the assignment below restores the cross-module reach.
window.gtag = gtag;

// ESM module marker (ADR-019). No runtime effect; signals TypeScript that
// this file is module-scoped, isolating function/typedef names.
export {};
