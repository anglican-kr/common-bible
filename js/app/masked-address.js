// @ts-check
"use strict";

// The address a visit record carries (ADR-041 §8). Shared by the tag setup (js/gtag-init.js, before the tag's config)
// and the router (routing.js trackPageView). It lives apart from gtag-init.js so the router does not import the
// analytics file: when a content blocker drops that file, or it throws, only the analytics stop and the app still
// runs. Leaf module: no imports, nothing runs on load.

// 전례독서 주소에서 고른 전례일, 트랙, 독서 세트, 본기도를 정하는 값(routing.js `parsePath`). 방문 기록에는 싣지 않는다(ADR-041 §8).
// 감사성찬례 예식문에서 고른 형식, 양식, 특정문의 번호(ADR-086 §1)도 뺀다. 그날의 방문이 고른 칩마다 다른 주소로 나뉘지 않는다. 예식문인지(`rite`)는
// 성무일과 탭처럼 남긴다. 전례독서의 공유 링크(lectionary-share.js, ADR-116 §3)도 소속교회의 축성일과 세례명 줄에서 이 값들을 뺀다. 방문 기록만 보고
// 값을 더하거나 빼지 않는다
const PICK_KEYS = ["obs", "track", "set", "collect",
  "form", "creed", "intercession", "ep", "acclamation", "decalogue", "veneration", "litany", "vigil",
  "alleluia", "preface"];

/**
 * 방문 기록에 싣는 주소(ADR-041 §8). 전례독서 주소에서 고른 전례일, 트랙, 독서 세트, 본기도(`PICK_KEYS`)를 뺀다. 세례명 줄(`?obs=my-saint`)과
 * 축성일(`?obs=my-dedication`)의 주소는 날짜와 함께 남아 세례명과 소속교회를 짐작하게 하고, 축성일이 먼저 열리는 날의 평일 줄(`?obs=grid:…`)과
 * 트랙이 없는 세례명 줄과 축성일의 주소도 같은 날 다른 사람의 주소와 다르다. 누구의 방문이든 같은 값을 빼므로 그날의 방문은 모두 같은 주소다.
 * 가까운 성당 찾기의 성당 화면(`/churches/<식별자>`)은 `/churches`로 싣는다(ADR-111 §9). 다른 화면의 주소는 그대로다.
 * @param {string} href  주소 전체(`location.href`)
 * @returns {string}
 */
function pageViewAddress(href) {
  const url = new URL(href);
  // 성당 화면(`/churches/<식별자>`)은 찾기 화면의 주소로 싣는다(ADR-111 §9). 가까운 교회의 화면을 연 기록이 그 사람이 어디쯤 있는지를 드러낸다
  if (url.pathname.startsWith("/churches/")) {
    url.pathname = "/churches";
    url.search = "";
    url.hash = "";
    return url.href;
  }
  if (url.pathname !== "/lectionary" && !url.pathname.startsWith("/lectionary/")) return href;
  const kept = [...url.searchParams].filter(([k]) => !PICK_KEYS.includes(k));
  if (kept.length === [...url.searchParams].length) return href;
  // Assigning "" drops the "?" too; URLSearchParams.delete leaves a bare "?" on older engines.
  url.search = kept.length ? new URLSearchParams(kept).toString() : "";
  return url.href;
}

export { pageViewAddress, PICK_KEYS };
