// @ts-check
"use strict";

// The chapter screen's ribbon (ADR-096 §1-§3). It hangs from the title bar's lower edge (#chapter-ribbon in index.html,
// placed by style.css) and shows whether the chapter has a whole-chapter bookmark. An empty ribbon saves the chapter
// at once — no dialog, the top level's end, with the verse being read (`at`, §2). A filled one clears every
// whole-chapter bookmark of the chapter at once and says so in a text notice (§3); there is no 되돌리기.
// Bookmarks of chosen verses are neither shown nor cleared by it.
//
// Deps: bookmark-core (the ribbon block, the default name, the one save), appStorage, window.{flushReadingScroll,
// getBooksCache, announce, _showSyncSnackbar}. The list redraw is injected by bookmark.js (initBookmarkRibbon) so this
// module never imports the orchestrator back.

/** @typedef {import("../types.js").BookmarkTreeBookmark} BookmarkTreeBookmark */

import {
  chapterWholeBookmarks, removeItemById,
  defaultBookmarkLabel, commitBookmarks, _forgetViewed,
} from "./bookmark-core.js";

const { loadBookmarks, generateId, loadReadingPosition } = window.appStorage;

const $ribbon = /** @type {HTMLButtonElement} */ (document.getElementById("chapter-ribbon"));

const RIBBON_SAVED_TEXT = "북마크에 저장했습니다";
// The notice after a clear, on screen and in the live region (사용자 결정 2026-12-23, ADR-096 §3)
const RIBBON_CLEARED_TEXT = "북마크를 삭제했습니다";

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
  for (const id of ids) removeItemById(store, id);
  if (!commitBookmarks(store)) return;   // refused: the notice says why, the ribbon stays filled
  // The per-device 「최근에 본」 times go, as a delete in the list does.
  for (const id of ids) _forgetViewed(id);
  // A text notice like the others (3.5 s); it also goes to the live region (drive-sync.js _showSyncSnackbar).
  if (window._showSyncSnackbar) window._showSyncSnackbar(RIBBON_CLEARED_TEXT);
  else window.announce?.(RIBBON_CLEARED_TEXT);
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

export { initBookmarkRibbon, setRibbonChapter, refreshRibbon };
