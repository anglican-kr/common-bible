// @ts-check
"use strict";

// Verse selection mode — extracted from bookmark.js (ADR-034 후속). The in-reading
// affordance: tapping verses highlights them, the #verse-select-bar shows the
// running spec + 북마크·복사 actions, and copy serializes the run with a citation.
// The bar floats by the last verse chosen and its handle moves it (ADR-096 §7; VERSE_BAR_PLACE below).
// Entered from the list's 「더 보기」 → 「절 선택」 (bookmark.js) and from
// the reading view's verse-tap handler (which drives updateVerseSelectBar /
// updateVerseSelectionBoundaries via the window facade bookmark.js re-exports).
//
// A near-leaf: it never calls back into the bookmark tree/orchestrator, so no
// dependency injection is needed (unlike the gesture/select rounds). Deps:
// verse-spec (spec build/serialize), bookmark-modals (openSaveModal for 북마크),
// window.{readingContext, getBooksCache, _showSyncSnackbar, announce}, appHelpers. The snackbar also
// announces its text, so the copy result is not announced separately.

const { _$, verseRefLabel } = window.appHelpers;
const { readingContext } = window;

import {
  selectionCitation, formatVerseRanges, serializeVerseRange, citationSource,
} from "./verse-spec.js";
import { openSaveModal } from "./bookmark-modals.js";

// ── Verse-select bar (dock) DOM refs ──
const $verseSelectBar = _$("verse-select-bar");
const $verseSelectCount = _$("verse-select-count");
const $verseSelectBookmarkBtn = /** @type {HTMLButtonElement} */ (_$("verse-select-bookmark-btn"));
const $verseSelectCopyBtn = /** @type {HTMLButtonElement} */ (_$("verse-select-copy-btn"));
// Note action is a placeholder slot (ADR-030) — not yet built. It uses
// aria-disabled (not `disabled`) so a tap still announces "coming soon".
const $verseSelectNoteBtn = _$("verse-select-note-btn");
const $verseSelectCancelBtn = _$("verse-select-cancel-btn");
const $verseSelectHandle = _$("verse-select-handle");

// ── BEGIN VERSE_BAR_PLACE ──
// Exercised by tests/unit/bookmark.test.js. Where the floating verse-select bar goes (ADR-096 §7), in viewport px. It
// sits just below the verse it follows, or just above it when there is no room below (`side` "above" asks for above
// first — the handle's tap flips it). A verse off screen leaves the bar at the nearest end of the room between the
// title bar and the bottom bars. With no verse it sits at the room's bottom.
/**
 * @param {{ anchor: { top: number, bottom: number } | null, barHeight: number, roomTop: number, roomBottom: number,
 *   side: "below" | "above", gap: number }} p
 * @returns {number} the bar's top
 */
function verseBarTop({ anchor, barHeight, roomTop, roomBottom, side, gap }) {
  const lo = roomTop;
  const hi = Math.max(roomTop, roomBottom - barHeight);
  /** @param {number} v */
  const clamp = (v) => Math.min(hi, Math.max(lo, v));
  if (!anchor) return hi;
  const below = anchor.bottom + gap;
  const above = anchor.top - gap - barHeight;
  const fitsBelow = below >= lo && below <= hi;
  const fitsAbove = above >= lo && above <= hi;
  if (side === "above") return fitsAbove ? above : fitsBelow ? below : clamp(above);
  return fitsBelow ? below : fitsAbove ? above : clamp(below);
}
// ── END VERSE_BAR_PLACE ──

/** @type {"below" | "above"} */
let _barSide = "below";
/** The bar's top while the reader has dragged it there (it then stays put), else null — it follows the verse. */
/** @type {number | null} */
let _barDraggedTop = null;
let _barFrame = 0;
const BAR_GAP = 8;

/** The room between the title bar and the bottom bars (tab bar, audio bar), in viewport px. */
function _barRoom() {
  const header = document.getElementById("sticky-group")?.getBoundingClientRect();
  // The ribbon hangs below the title bar (ADR-096 §1): the bar does not cover it.
  const ribbon = document.querySelector("#chapter-ribbon:not([hidden]) svg")?.getBoundingClientRect();
  const roomTop = Math.max(header ? header.bottom : 0, ribbon && ribbon.height > 0 ? ribbon.bottom : 0) + BAR_GAP;
  let roomBottom = window.innerHeight - BAR_GAP;
  for (const sel of ["#tab-dock", "#audio-bar"]) {
    const r = document.querySelector(sel)?.getBoundingClientRect();
    // A hidden bar has no box; one in the upper half is not at the bottom (bars.js bottomBarsTop).
    if (r && r.height > 0 && r.top > window.innerHeight / 2 && r.top < window.innerHeight) {
      roomBottom = Math.min(roomBottom, r.top - BAR_GAP);
    }
  }
  return { roomTop, roomBottom };
}

/** The verse the bar follows: the last one chosen (the anchor), else the last chosen in the chapter. */
function _barAnchor() {
  const article = document.querySelector("article.chapter-text");
  if (!article) return null;
  const key = readingContext.selectAnchor;
  /** @type {Element | null} */
  let el = key ? article.querySelector(`[data-vkey="${CSS.escape(key)}"]`) : null;
  if (!el) {
    const chosen = article.querySelectorAll(".verse-selected");
    el = chosen.length ? chosen[chosen.length - 1] : null;
  }
  if (!el) return null;
  // A verse that wraps lines: its first and last line boxes, so "below" is under its last line.
  const rects = el.getClientRects();
  if (!rects.length) return null;
  return { top: rects[0].top, bottom: rects[rects.length - 1].bottom };
}

function placeVerseSelectBar() {
  if ($verseSelectBar.hidden) return;
  const { roomTop, roomBottom } = _barRoom();
  const barHeight = $verseSelectBar.offsetHeight;
  const top = _barDraggedTop != null
    ? Math.min(Math.max(roomTop, roomBottom - barHeight), Math.max(roomTop, _barDraggedTop))
    : verseBarTop({ anchor: _barAnchor(), barHeight, roomTop, roomBottom, side: _barSide, gap: BAR_GAP });
  $verseSelectBar.style.top = `${Math.round(top)}px`;
}

function _schedulePlace() {
  if (_barFrame) return;
  _barFrame = requestAnimationFrame(() => { _barFrame = 0; placeVerseSelectBar(); });
}

// Flatten the inner corners between adjacent selected verses so a run of
// consecutive selections renders as a single highlighted block.
/** @param {Element | null} [scope] */
function updateVerseSelectionBoundaries(scope) {
  const root = scope || document;
  const verses = [...root.querySelectorAll(".verse[data-vref]")];
  for (let i = 0; i < verses.length; i++) {
    const v = verses[i];
    const sel = v.classList.contains("verse-selected");
    const prevSel = sel && i > 0 && verses[i - 1].classList.contains("verse-selected");
    const nextSel = sel && i < verses.length - 1 && verses[i + 1].classList.contains("verse-selected");
    v.classList.toggle("verse-selected-join-prev", prevSel);
    v.classList.toggle("verse-selected-join-next", nextSel);
  }
}

/** @param {string} bookId @param {number} chapter */
function enterVerseSelectMode(bookId, chapter) {
  readingContext.verseSelectMode = true;
  readingContext.selectedVerses.clear();
  readingContext.selectAnchor = null;
  readingContext.bookId = bookId;
  readingContext.chapter = chapter;
  document.body.classList.add("verse-select-active");
  _barSide = "below";
  _barDraggedTop = null;
  $verseSelectBar.hidden = false;
  window.addEventListener("scroll", _schedulePlace, { passive: true });
  window.addEventListener("resize", _schedulePlace);
  updateVerseSelectBar();
  announce("절 선택 모드. 절을 눌러서 선택하세요.");
}

function exitVerseSelectMode() {
  readingContext.verseSelectMode = false;
  readingContext.selectedVerses.clear();
  readingContext.selectAnchor = null;
  document.body.classList.remove("verse-select-active");
  $verseSelectBar.hidden = true;
  window.removeEventListener("scroll", _schedulePlace);
  window.removeEventListener("resize", _schedulePlace);
  // A drag the exit cut short (Escape, a route) leaves nothing behind for the next entry.
  _drag = null;
  $verseSelectBar.classList.remove("dragging");
  if (_barFrame) { cancelAnimationFrame(_barFrame); _barFrame = 0; }
  document.querySelectorAll(".verse-selected, .verse-selected-join-prev, .verse-selected-join-next")
    .forEach(v => v.classList.remove("verse-selected", "verse-selected-join-prev", "verse-selected-join-next"));
}

function updateVerseSelectBar() {
  const count = readingContext.selectedVerses.size;
  const { chapter, runs } = selectionCitation(readingContext.selectedVerses, document.querySelector("article.chapter-text"));
  if (runs.length === 0) {
    $verseSelectCount.textContent = "구절을 눌러서 선택";
  } else {
    // 옮겨 실린 절만이면 그 장을 붙인다(「41:6절 선택됨」). 「6절」만 적으면 이 장의 6절로 읽힌다. 구간 표기는 복사
    // 출처와 같다(「7-8, 9ㄱ」, 사용자 결정 2026-11-07).
    $verseSelectCount.textContent = `${chapter != null ? `${chapter}:` : ""}${formatVerseRanges(runs)}절 선택됨`;
  }
  $verseSelectBookmarkBtn.disabled = count === 0;
  $verseSelectCopyBtn.disabled = count === 0;
  // A new verse chosen: the bar goes to it again, even if it was dragged.
  _barDraggedTop = null;
  _schedulePlace();
}

// Serialize the currently selected verses to a clipboard-friendly text block
// with a trailing citation. Mirrors the article-level copy handler: groups of
// consecutive selected line-spans share their inter-verse breaks (stanza /
// paragraph / hemistich), non-consecutive groups separate with a blank line.
async function copySelectedVerses() {
  const article = document.querySelector("article.chapter-text");
  if (!article || readingContext.selectedVerses.size === 0) return;

  const children = [...article.children];
  /** @type {Array<[Element, Element]>} */
  const groups = [];
  /** @type {[Element, Element] | null} */
  let current = null;
  for (const child of children) {
    if (!child.classList.contains("verse")) continue;
    if (child.classList.contains("verse-selected")) {
      if (!current) {
        current = [child, child];
        groups.push(current);
      } else {
        current[1] = child;
      }
    } else {
      current = null;
    }
  }
  if (!groups.length) return;

  const textParts = groups.map(([first, last]) => serializeVerseRange(first, last));

  // 장 본문 복사와 같은 함수로 적는다(views.js bindCopyAttribution — 사용자 결정 2026-11-07, known-issues §16.1)
  const cite = selectionCitation(readingContext.selectedVerses, article);
  if (!cite.runs.length) return;
  const spec = formatVerseRanges(cite.runs);
  const book = (window.getBooksCache() ?? []).find((b) => b.id === readingContext.bookId);
  const bookName = book ? book.name_ko : readingContext.bookId;
  // 전례시편 · 송가는 기도서 번역 — 「(대한성공회 기도서)」(사용자 결정 2026-10-13; 종전엔 언제나 「(공동번역성서)」였다).
  // 송가는 송가 이름과 절이다(「이사야 셋째 송가 1-3」, ADR-047 §2).
  const where = verseRefLabel(book, cite.chapter ?? readingContext.chapter ?? "", spec, bookName ?? "");
  const citation = `— ${where} ${citationSource(book?.division === "liturgical")}`;
  const fullText = `${textParts.join("\n\n")}\n\n${citation}`;

  try {
    await navigator.clipboard.writeText(fullText);
    window._showSyncSnackbar?.("복사했습니다.");   // also announces it (live region)
    exitVerseSelectMode();
  } catch {
    window._showSyncSnackbar?.("복사하지 못했습니다.");
  }
}

// ── Verse-select bar listeners ──
$verseSelectCancelBtn.addEventListener("click", exitVerseSelectMode);

// The handle (ADR-096 §7): a drag moves the bar up and down and leaves it there; a tap — or Enter and Space, the
// button's click — flips it between below and above the verse (WCAG 2.5.7: moving it needs no drag). The arrow keys
// move it a step.
/** @type {{ id: number, startY: number, startTop: number, moved: boolean } | null} */
let _drag = null;
let _suppressClick = false;
const DRAG_SLOP = 6;
const KEY_STEP = 48;
$verseSelectHandle.addEventListener("pointerdown", (e) => {
  if (e.button !== 0) return;
  _drag = { id: e.pointerId, startY: e.clientY, startTop: $verseSelectBar.getBoundingClientRect().top, moved: false };
  $verseSelectHandle.setPointerCapture(e.pointerId);
});
$verseSelectHandle.addEventListener("pointermove", (e) => {
  if (!_drag || e.pointerId !== _drag.id) return;
  const dy = e.clientY - _drag.startY;
  if (!_drag.moved && Math.abs(dy) < DRAG_SLOP) return;
  _drag.moved = true;
  $verseSelectBar.classList.add("dragging");
  _barDraggedTop = _drag.startTop + dy;
  placeVerseSelectBar();
});
/** @param {PointerEvent} e */
const _endDrag = (e) => {
  if (!_drag || e.pointerId !== _drag.id) return;
  // The click a mouse sends after a drag is no tap. A finger that moved sends none, so the flag goes after this task.
  if (_drag.moved) { _suppressClick = true; setTimeout(() => { _suppressClick = false; }, 0); }
  _drag = null;
  $verseSelectBar.classList.remove("dragging");
};
$verseSelectHandle.addEventListener("pointerup", _endDrag);
$verseSelectHandle.addEventListener("pointercancel", _endDrag);
$verseSelectHandle.addEventListener("click", () => {
  if (_suppressClick) { _suppressClick = false; return; }
  _barSide = _barSide === "below" ? "above" : "below";
  _barDraggedTop = null;
  placeVerseSelectBar();
});
$verseSelectHandle.addEventListener("keydown", (e) => {
  if (e.key !== "ArrowUp" && e.key !== "ArrowDown") return;
  e.preventDefault();
  _barDraggedTop = $verseSelectBar.getBoundingClientRect().top + (e.key === "ArrowUp" ? -KEY_STEP : KEY_STEP);
  placeVerseSelectBar();
});
$verseSelectBookmarkBtn.addEventListener("click", () => openSaveModal("verses"));
$verseSelectCopyBtn.addEventListener("click", copySelectedVerses);
$verseSelectNoteBtn.addEventListener("click", () => announce("노트 기능은 준비 중입니다."));

export {
  placeVerseSelectBar, verseBarTop,
  enterVerseSelectMode, exitVerseSelectMode,
  updateVerseSelectionBoundaries, updateVerseSelectBar,
};
