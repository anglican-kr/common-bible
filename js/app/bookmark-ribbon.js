// @ts-check
"use strict";

// The chapter screen's ribbon (ADR-096 §1-§3). It hangs from the title bar's lower edge (#chapter-ribbon in index.html,
// placed by style.css) and shows whether the chapter has a whole-chapter bookmark. An empty ribbon saves the chapter
// at once — no dialog, the top level's end, with the verse being read (`at`, §2). A filled one clears every
// whole-chapter bookmark of the chapter and offers 되돌리기 for 8 seconds (§3), which puts them back where they were.
// Bookmarks of chosen verses are neither shown nor cleared by it.
//
// Deps: bookmark-core (the ribbon block, the default name, the one save), appStorage, window.{loadReadingPosition via
// appStorage, flushReadingScroll, getBooksCache, announce}. The list redraw and the title-row refresh are injected by
// bookmark.js (initBookmarkRibbon) so this module never imports the orchestrator back.

/** @typedef {import("../types.js").BookmarkTreeBookmark} BookmarkTreeBookmark */

import {
  chapterWholeBookmarks, removeBookmarksWithPlaces, restoreBookmarkPlaces,
  defaultBookmarkLabel, commitBookmarks, _forgetViewed,
} from "./bookmark-core.js";

const { el } = window.appHelpers;
const { loadBookmarks, generateId, loadReadingPosition } = window.appStorage;

const $ribbon = /** @type {HTMLButtonElement} */ (document.getElementById("chapter-ribbon"));

/** How long the undo notice stays (ADR-096 §3): time to read it and reach its button. A text-only notice is 3.5 s. */
const UNDO_NOTICE_MS = 5000;
const RIBBON_SAVED_TEXT = "북마크에 저장했습니다";
const RIBBON_CLEARED_TEXT = "북마크를 해제했습니다";
const RIBBON_RESTORED_TEXT = "북마크를 되살렸습니다";

/** @type {{ rerenderTree: () => void }} */
let _deps = { rerenderTree: () => {} };
/** @param {{ rerenderTree: () => void }} deps */
function initBookmarkRibbon(deps) { _deps = deps; }

/** The chapter the ribbon stands for, or null when it is hidden (not a chapter screen). */
/** @type {{ bookId: string, chapter: number } | null} */
let _chapter = null;

/**
 * Show the ribbon for a chapter (views.js, when it draws one) or hide it (null — every other screen, route start).
 * @param {{ bookId: string, chapter: number } | null} chapter
 */
function setRibbonChapter(chapter) {
  _chapter = chapter;
  $ribbon.hidden = !chapter;
  refreshRibbon();
}

/** Paint the ribbon from the stored list: filled when the chapter has a whole-chapter bookmark. */
function refreshRibbon() {
  if (!_chapter) return;
  let filled = false;
  try {
    filled = chapterWholeBookmarks(loadBookmarks(), _chapter.bookId, _chapter.chapter).length > 0;
  } catch (_) { /* a list the store cannot read — shown as empty */ }
  $ribbon.setAttribute("aria-pressed", String(filled));
}

/**
 * The verse being read in this chapter, the one 이어 읽기 keeps (ADR-096 §2): the scroll waiting to be saved is
 * saved first. None at the chapter's top or when the reading place is another chapter's.
 * @param {string} bookId @param {number} chapter @returns {number | null}
 */
function _readingVerse(bookId, chapter) {
  window.flushReadingScroll?.();
  const pos = loadReadingPosition();
  if (!pos || pos.bookId !== bookId || pos.chapter !== chapter) return null;
  const v = pos.verse;
  return typeof v === "number" && Number.isSafeInteger(v) && v >= 1 ? v : null;
}

function _saveChapter() {
  if (!_chapter) return;
  const { bookId, chapter } = _chapter;
  // A clear of this chapter still waiting for 되돌리기 is given up: undone now, it would put the old bookmark next to this
  // new one. A clear of another chapter keeps its 되돌리기.
  if (_undoChapter && _undoChapter.bookId === bookId && _undoChapter.chapter === chapter) _dismissUndo?.();
  const store = loadBookmarks();
  const at = _readingVerse(bookId, chapter);
  /** @type {BookmarkTreeBookmark} */
  const bm = {
    type: "bookmark",
    id: generateId(),
    bookId,
    chapter,
    verseSpec: "all",
    label: defaultBookmarkLabel({ bookId, chapter, verseSpec: "all" }, window.getBooksCache()),
    note: "",
    ...(at != null ? { at } : {}),
    createdAt: Date.now(),
  };
  store.push(bm);
  if (!commitBookmarks(store)) return;   // refused: the notice says why, the ribbon stays empty
  window.announce?.(RIBBON_SAVED_TEXT);
}

function _clearChapter() {
  if (!_chapter) return;
  const store = loadBookmarks();
  const ids = chapterWholeBookmarks(store, _chapter.bookId, _chapter.chapter).map((b) => b.id);
  if (!ids.length) return;
  const places = removeBookmarksWithPlaces(store, ids);
  if (!commitBookmarks(store)) return;
  const cleared = { ..._chapter };
  showUndoNotice(RIBBON_CLEARED_TEXT, () => {
    const now = loadBookmarks();
    if (!restoreBookmarkPlaces(now, places)) return;
    if (!commitBookmarks(now)) return;
    window.announce?.(RIBBON_RESTORED_TEXT);
    _afterChange();
  }, () => {
    // Not undone: the per-device 「최근에 본」 times of the cleared bookmarks go, as a delete in the list does.
    for (const { node } of places) _forgetViewed(node.id);
  });
  _undoChapter = cleared;
}

function _afterChange() {
  refreshRibbon();
  _deps.rerenderTree();
}

$ribbon.addEventListener("click", () => {
  if ($ribbon.getAttribute("aria-pressed") === "true") _clearChapter();
  else _saveChapter();
  _afterChange();
});

// ── Undo notice ──
// A notice with one button, in #notice-stack with the others (so it stacks above the tab bar and bars, tabbar.js
// placeNotices). Its text also goes to the live region. It stays while it holds focus or the pointer, so a reader on
// the button is not cut off; it goes UNDO_NOTICE_MS after the last of those. A newer undo notice replaces it: only the
// latest clear can be undone.
/** @type {(() => void) | null} */
let _dismissUndo = null;
/** The chapter the waiting 되돌리기 would put back, or null. */
/** @type {{ bookId: string, chapter: number } | null} */
let _undoChapter = null;

/**
 * @param {string} message
 * @param {() => void} onUndo
 * @param {() => void} [onExpire]  when it goes without 되돌리기 (time out, or replaced by a newer one)
 */
function showUndoNotice(message, onUndo, onExpire) {
  _dismissUndo?.();
  window.announce?.(`${message}. 되돌리기 단추가 있습니다.`);
  const stack = document.getElementById("notice-stack") ?? document.body;
  const btn = el("button", { type: "button", className: "snackbar-action-btn" }, "되돌리기");
  const note = el("div", { className: "snackbar snackbar-action", role: "group", "aria-label": message },
    el("span", { className: "snackbar-text" }, message), btn);
  stack.appendChild(note);
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null;
  let held = 0;   // focus and pointer each hold it once
  let done = false;
  /** @param {boolean} undone */
  const finish = (undone) => {
    if (done) return;
    done = true;
    if (timer) clearTimeout(timer);
    // The button goes with the notice: focus on it would fall to the page's start, so it moves to the ribbon.
    const hadFocus = note.contains(document.activeElement);
    note.remove();
    if (hadFocus) {
      // On another screen the ribbon is hidden: the page's content takes focus, as after a route (routing.js).
      const target = !$ribbon.hidden ? $ribbon : document.getElementById("app");
      if (target && target !== $ribbon && !target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
      target?.focus();
    }
    if (_dismissUndo === dismiss) { _dismissUndo = null; _undoChapter = null; }
    if (!undone) onExpire?.();
  };
  const dismiss = () => finish(false);
  const arm = () => { if (timer) clearTimeout(timer); timer = held > 0 ? null : setTimeout(dismiss, UNDO_NOTICE_MS); };
  const hold = () => { held++; arm(); };
  const release = () => { held = Math.max(0, held - 1); arm(); };
  note.addEventListener("focusin", hold);
  note.addEventListener("focusout", release);
  note.addEventListener("pointerenter", hold);
  note.addEventListener("pointerleave", release);
  btn.addEventListener("click", () => {
    finish(true);
    onUndo();
  });
  _dismissUndo = dismiss;
  arm();
}

export { initBookmarkRibbon, setRibbonChapter, refreshRibbon, showUndoNotice, UNDO_NOTICE_MS };
