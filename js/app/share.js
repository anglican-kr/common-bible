// @ts-check
"use strict";

// ── 공유 단추(ADR-116) ──
// 전례독서의 머리(lectionary-share.js)와 장 화면의 제목 줄(views.js)이 함께 쓴다. 휴대폰과 PC 모두 기기의 공유 창(Web Share API)을 열고, 공유 창이
// 없거나 거절하는 브라우저에서는 링크를 복사한다. 무엇을 공유하는지는 화면이 함수로 넘기고, 누를 때 부른다.

const { el, icon, ICON_PATHS, chapterLabel, verseRefLabel } = window.appHelpers;

// ── BEGIN SHARE ──
// 순수 함수. tests/unit/share.test.js가 잘라 읽는다. 밖에서 받는 것은 helpers.js의 `chapterLabel`, `verseRefLabel`이다.

/** 북마크 공유의 `SITE_BASE`(bookmark-core.js), 대표 주소와 같다(ADR-114 §6). dev에서 공유해도 운영의 주소다. */
const SHARE_BASE = "https://viamedia.anglican.kr";

/** 공유 창에 넘기는 것. @typedef {{ title: string, url: string }} SharedLink */

/**
 * 장 화면에서 공유할 것(ADR-116 §5). 주소가 절을 가리키면(`/john/3/16-18`) 그 절까지 담는다. 목록이 가리킨 절(`?at=`), 검색어(`?hl=`)처럼 보던 자리를
 * 적은 쿼리는 담지 않는다. 받은 사람에게는 뜻이 없다(ADR-096 §5). 제목은 링크 미리보기의 제목과 같다(ADR-115 §3).
 * @param {import("../types.js").BookEntry} book @param {number | "prologue"} chapter
 * @param {import("../types.js").Route} route  지금 주소의 해석(`parsePath`)
 * @returns {SharedLink}
 */
function chapterShareOf(book, chapter, route) {
  const url = `${SHARE_BASE}/${book.id}/${chapter}`;
  if (chapter === "prologue") return { title: `${book.name_ko} 머리말`, url };
  if (route.view !== "chapter" || route.bookId !== book.id || route.chapter !== chapter || !route.highlightVerse) {
    return { title: chapterLabel(book, chapter), url };
  }
  const { highlightVerse: from, highlightVerseEnd: to } = route;
  const spec = route.highlightVerseSpec ?? (to && to !== from ? `${from}-${to}` : String(from));
  return { title: verseRefLabel(book, chapter, spec, book.name_ko), url: `${url}/${spec}` };
}
// ── END SHARE ──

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
 * @param {string} className @param {() => SharedLink} linkOf  누를 때 부른다
 * @returns {HTMLButtonElement}
 */
function buildShareButton(className, linkOf) {
  const button = /** @type {HTMLButtonElement} */ (el("button", { className, type: "button", "aria-label": "공유" }, icon(ICON_PATHS.share)));
  button.addEventListener("click", async () => {
    const link = linkOf();
    if (typeof navigator.share !== "function") { await copyLink(link.url); return; }
    try {
      await navigator.share(link);
    } catch (err) {
      // 공유 창을 닫은 것(AbortError)은 알릴 일이 아니다. 이미 열린 공유 창이 있을 때(InvalidStateError)도 할 일이 없다
      const name = err instanceof DOMException ? err.name : "";
      if (name !== "AbortError" && name !== "InvalidStateError") await copyLink(link.url);
    }
  });
  return button;
}

export { SHARE_BASE, buildShareButton, chapterShareOf };
