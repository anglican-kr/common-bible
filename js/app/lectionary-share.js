// @ts-check
"use strict";

// ── 전례독서의 공유 단추(ADR-116) ──
// 머리의 전례색 줄 오른쪽 끝에 놓인다. 휴대폰과 PC 모두 기기의 공유 창(Web Share API)을 열고, 공유 창이 없거나 거절하는 브라우저에서는 링크를 복사한다.
// 무엇을 공유하는지는 lectionary.js가 정해 함수로 넘기고, 누를 때 부른다. 화면을 그린 뒤 주소를 고쳐 쓰기 때문이다.

import { PICK_KEYS } from "./masked-address.js";

const { el, icon, ICON_PATHS } = window.appHelpers;

// ── BEGIN LECTIONARY_SHARE ──
// 순수 함수. tests/unit/lectionary-share.test.js가 잘라 읽는다. 밖에서 받는 것은 `PICK_KEYS`뿐이다.

/** 북마크 공유의 `SITE_BASE`(bookmark-core.js), 대표 주소와 같다(ADR-114 §6). dev에서 공유해도 운영의 주소다. */
const SHARE_BASE = "https://viamedia.anglican.kr";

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

/** 화면 아래의 알림. 스크린 리더에도 읽힌다. @param {string} msg */
function tell(msg) {
  if (window._showSyncSnackbar) window._showSyncSnackbar(msg);
  else window.announce(msg);
}

/** @param {string} url */
async function copyLink(url) {
  try {
    await navigator.clipboard.writeText(url);
    tell("링크를 복사했습니다.");
  } catch {
    tell("링크를 공유하지 못했습니다.");
  }
}

/**
 * 공유 단추.
 * @param {() => LectionaryShare} shareOf  누를 때 부른다
 * @returns {HTMLButtonElement}
 */
function buildShareButton(shareOf) {
  const button = /** @type {HTMLButtonElement} */ (el("button", { className: "lect-share-btn", type: "button", "aria-label": "공유" }, icon(ICON_PATHS.share)));
  button.addEventListener("click", async () => {
    const share = shareOf();
    const url = shareUrl(share, location.search);
    if (typeof navigator.share !== "function") { await copyLink(url); return; }
    try {
      await navigator.share({ title: share.title, url });
    } catch (err) {
      // 공유 창을 닫은 것(AbortError)은 알릴 일이 아니다. 이미 열린 공유 창이 있을 때(InvalidStateError)도 할 일이 없다
      const name = err instanceof DOMException ? err.name : "";
      if (name !== "AbortError" && name !== "InvalidStateError") await copyLink(url);
    }
  });
  return button;
}

export { buildShareButton };
