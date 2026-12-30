// @ts-check
"use strict";

// ── 전례독서에서 공유하는 주소(ADR-116 §2, §3) ──
// 무엇을 공유하는지는 lectionary.js가 정해 함수로 넘기고, 누를 때 부른다. 화면을 그린 뒤 주소를 고쳐 쓰기 때문이다(`drawnSearch`). 단추와 공유 창은
// share.js가 맡는다.

import { PICK_KEYS } from "./masked-address.js";
import { SHARE_BASE, buildShareButton } from "./share.js";

// ── BEGIN LECTIONARY_SHARE ──
// 순수 함수. tests/unit/lectionary-share.test.js가 잘라 읽는다. 밖에서 받는 것은 `PICK_KEYS`와 `SHARE_BASE`다.

/**
 * 전례독서 주소의 쿼리에서 공유하는 것(routing.js `parsePath`가 읽는 이름). 다른 이름은 뺀다. 다른 앱에서 받은 링크로 열면 그 앱이 붙인 추적용
 * 값(`fbclid` 등)이 주소에 남아 있다.
 */
const SHARE_KEYS = new Set([...PICK_KEYS, "office", "rite", "canticles", "invitatory", "psalm", "first", "second", "gospel", "lesson", "prayer"]);

/**
 * 공유할 것. `drop`은 주소에서 뺄 것이다. 소속교회나 세례명 줄을 고른 화면은 고른 값 전부(`picks`), 누구에게나 먼저 열리는 전례일이거나 성무일과
 * 탭이면 전례일(`obs`).
 * @typedef {{ date: string, title: string, drop: "picks" | "obs" | null }} LectionaryShare
 */

/**
 * 공유하는 주소. 날짜 없는 주소(`/lectionary`)로 연 화면도 날짜를 적는다. 받은 사람이 다른 날에 열어도 같은 날이다.
 * @param {LectionaryShare} share @param {string} search  지금 주소의 쿼리(`location.search`)
 */
function shareUrl(share, search) {
  const kept = [...new URLSearchParams(search)].filter(([k]) => SHARE_KEYS.has(k)
    && !(share.drop === "picks" && PICK_KEYS.includes(k)) && !(share.drop === "obs" && k === "obs"));
  const query = new URLSearchParams(kept).toString();
  return `${SHARE_BASE}/lectionary/${share.date}${query ? `?${query}` : ""}`;
}
// ── END LECTIONARY_SHARE ──

/**
 * 지금 그리는 화면의 쿼리를 읽는 함수. 다른 날이나 탭을 누르면 주소는 바로 바뀌고, 제목 표시줄과 공유 단추는 새 화면을 그릴 때까지 앞 화면의 것이다.
 * 그동안에는 앞 화면의 쿼리를 낸다. 새 주소를 읽으면 앞 날짜에 새 화면의 탭이나 고른 전례일(소속교회의 축성일)이 붙는다. 주소는 화면을 그린 바로
 * 뒤에 고쳐 쓰므로 그 일이 끝난 다음(마이크로태스크)에 적어 둔다.
 * @returns {() => string}
 */
function drawnSearch() {
  const seq = window.routeSeq?.();
  let search = location.search;
  queueMicrotask(() => { search = location.search; });
  return () => (window.routeSeq?.() === seq ? location.search : search);
}

/**
 * 제목 표시줄의 글자 단추 바로 오른쪽에 놓는 공유 단추(ADR-116 §1). 장 화면의 것과 같은 단추다.
 * @param {() => LectionaryShare} shareOf  누를 때 부른다 @param {() => string} searchOf  그 화면의 쿼리(`drawnSearch`)
 */
function buildLectionaryShareButton(shareOf, searchOf) {
  const button = buildShareButton("title-share-btn", () => {
    const share = shareOf();
    return { title: share.title, url: shareUrl(share, searchOf()) };
  });
  button.dataset.focusKey = "share";   // 창의 크기가 바뀌어 줄을 다시 그려도 포커스가 새 단추로 간다
  return button;
}

export { buildLectionaryShareButton, drawnSearch };
