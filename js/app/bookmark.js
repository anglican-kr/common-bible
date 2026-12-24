"use strict";

// Bookmark module: utility helpers (verse spec, query, drag&drop) +
// UI rendering (drawer, tree, save/merge/import modals, verse selection
// mode, drawer toolbar handlers).
//
// Phase 6a (ADR-018) introduced the helpers + drag&drop core. Phase 6b
// added the UI surface — drawer open/close, tree render, modal flows, verse
// selection mode. Cross-module callers in app.js (Views/Routing/audio bar
// in Phase 7 territory) reach into bookmark.js via window facade
// assignments at the bottom of this file.

/** @typedef {import("../types.js").BookmarkTreeNode} BookmarkTreeNode */
/** @typedef {import("../types.js").BookmarkTreeBookmark} BookmarkTreeBookmark */
/** @typedef {import("../types.js").BookmarkTreeFolder} BookmarkTreeFolder */
/** @typedef {import("../types.js").DragState} DragState */
/** @typedef {import("../types.js").BooksData} BooksData */
/** @typedef {import("../types.js").AppBookmark} AppBookmark */

const { _$, el, SHEET_INERT_SELECTORS, isTouchInput, isTwoColumn, TWO_COLUMN_QUERY, TOUCH_INPUT_QUERY } = window.appHelpers;
const { createOverlay, attachSheetDrag, attachSheetResize } = window.appOverlay;
const { readingContext } = window;

// Verse-spec utilities split out to verse-spec.js (ADR-034 후속). Imported for
// the save/copy paths; parseVerseSpec stays facade-only (routing/views call it).
import {
  selectedVersesToSpec, serializeVerseRange,
} from "./verse-spec.js";

// Bookmark logic split out to bookmark-core.js (ADR-034 후속 PR2~4). After the tree
// rendering round most core helpers are consumed by bookmark-tree.js / -menu / -select / -ribbon
// directly; the orchestrator only needs the startup and sync moves of old verse ranges.
import { migrateStoredBookmarks, migrateLegacyBookmarkDoc } from "./bookmark-core.js";

// Modal dialogs split out to bookmark-modals.js (ADR-034 후속 PR5). They own
// their overlays + DOM refs + Escape stack (closeTopmostModal); bookmark.js
// injects its render callbacks once via initBookmarkModals() so the modal→render
// path needs no circular import back here.
import {
  initBookmarkModals, closeTopmostModal,
  openConfirmModal,
  openNoticeModal,
  openNewFolderModal,
} from "./bookmark-modals.js";

// Gesture engine (drag-to-reorder + swipe-to-reveal) split out to
// bookmark-gestures.js (ADR-034 후속). It owns the pointer handler + swipe
// state; this module imports the public surface and injects the two runtime
// hooks it needs (tree re-render + select-mode flag) via initBookmarkGestures
// — see the call right after _bmSelectMode is declared below.
import {
  initBookmarkGestures,
  moveBookmarkItem, _setupDragHandle,
  closeSwipedRow, resetSwipedRow, closeSwipedRowIfOutside,
} from "./bookmark-gestures.js";

// Select-delete mode (state + cascade math + 삭제·공유·이동 actions) split out to
// bookmark-select.js (ADR-034 후속). It owns the #bm-select-bar dock + its
// listeners; this module imports the live `_bmSelectMode` flag (read by tree
// builders / keydown / header refresh) + the handlers the tree wires, and injects
// the re-render + header-refresh hooks via initBookmarkSelect below.
import {
  initBookmarkSelect, _bmSelectMode,
  enterBookmarkSelectMode, exitBookmarkSelectMode,
} from "./bookmark-select.js";

// Verse selection mode (in-reading 절 선택 → 북마크/복사) split out to
// bookmark-verse-select.js (ADR-034 후속). A near-leaf (no orchestrator callback),
// so this module only imports the entry/exit + bar/boundary updaters it drives from
// the drawer toolbar, keydown, modal injection, and the window facade.
import {
  enterVerseSelectMode, exitVerseSelectMode,
  updateVerseSelectionBoundaries, updateVerseSelectBar,
} from "./bookmark-verse-select.js";

// The list's 「더 보기」 menu + JSON export helper split out to bookmark-menu.js (ADR-034 후속). The sheet's header
// mounts the menu once (ADR-096 §5).
import { initBookmarkMenu, buildBmViewActions } from "./bookmark-menu.js";

// The chapter screen's ribbon and its undo notice (ADR-096 §1-§3).
import { initBookmarkRibbon, setRibbonChapter, refreshRibbon } from "./bookmark-ribbon.js";

// Tree rendering (per-row builders + renderBookmarkTree + the _rerenderActiveBookmarkTree
// hub + drawer-body keyboard nav) split out to bookmark-tree.js
// (ADR-034 후속, 마지막 라운드). This module imports the renderers (openBookmarkDrawer +
// the facade use them; the hub feeds the gesture/select/menu rerender hooks) and injects
// the three drawer/header callbacks the tree reaches back for via initBookmarkTree.
import {
  initBookmarkTree,
  renderBookmarkTree, _rerenderActiveBookmarkTree, collapseReadingFolder,
} from "./bookmark-tree.js";


// ── BEGIN PHASE 6B (UI) ──
// Bookmark UI: drawer + tree rendering + save/merge/import modals + verse
// selection mode + drawer toolbar handlers. Phase 6b of ADR-018; the state
// vars below were previously in app.js's "// ── Bookmark state ──" section.

// ── Bookmark state ──
// Verse-selection state + current book/chapter were extracted to
// js/app/reading-context.js (ADR-018 Phase 6a) — see destructured
// `readingContext` at the top of this file. Only bookmark-UI-specific
// state remains here pending Phase 6b extraction to bookmark.js.
// All overlay lifecycle (focus-trap, last-focus, background inert, scrim) now
// lives inside the overlay controllers (ADR-032) — modals, drawer, etc. The
// drawer's only remaining per-flow state is the animated-dismiss fallback timer
// (its closeTransition; cleared on reopen). The new-folder modal's continuation
// state (_bmNewFolderCallback / _bmNewFolderParentCombo) moved with it to
// bookmark-modals.js (PR5b).
/** @type {ReturnType<typeof setTimeout> | null} */
let _bookmarkDrawerCloseTimer = null;
// Drag/swipe state (_dragState, _swipedRow) + the pointer handler that owns it
// moved to bookmark-gestures.js (ADR-034 후속). The select bar (#bm-select-bar) is inside the sheet (ADR-096 §5).
// The phone's tab dock is in SHEET_INERT_SELECTORS: behind the list it must take neither a tap nor focus (ADR-096 §5).
const BOOKMARK_INERT_SELECTORS = `${SHEET_INERT_SELECTORS}, #install-scrim, #install-modal`;

// Wire the split bookmark modules back to the orchestrator (ADR-034 후속).
// gesture/select/menu reach back for the post-mutation re-render (select also for
// the header refresh; gesture also reads the live select-mode flag); _rerenderActiveBookmarkTree
// is the re-render hub, now imported from bookmark-tree.js. refreshBookmarkHeaderBtn /
// closeBookmarkDrawer / _setBookmarkBtnIcon are hoisted declarations below, injected into
// the tree so its renderers can dismiss the drawer / refresh the header / draw the
// empty-state glyph. _bmSelectMode is the live import binding from bookmark-select.js.
initBookmarkGestures({
  rerenderTree: () => _rerenderActiveBookmarkTree(),
  isSelectMode: () => _bmSelectMode,
});
initBookmarkSelect({
  rerenderTree: () => _rerenderActiveBookmarkTree(),
  refreshHeaderBtn: () => refreshBookmarkHeaderBtn(),
});
initBookmarkMenu({
  rerenderTree: () => _rerenderActiveBookmarkTree(),
});
initBookmarkTree({
  // A bookmark picked from the list: the list closes, unless the PC's panel stays beside the new screen (ADR-097 §7). The
  // address has not changed yet, so the question is asked with the bookmark's.
  closeDrawer: (/** @type {string} */ href) => { if (!drawerStaysFor(href)) closeBookmarkDrawer(); },
  refreshHeaderBtn: () => refreshBookmarkHeaderBtn(),
  bookmarkBtnIcon: _setBookmarkBtnIcon,
});
initBookmarkRibbon({
  rerenderTree: () => _rerenderActiveBookmarkTree(),
});

// ── Bookmark UI ──
const $bookmarkScrim = _$("bookmark-scrim");
const $bookmarkDrawer = _$("bookmark-drawer");
const $bookmarkDrawerClose = _$("bookmark-drawer-close");
const $bookmarkDrawerActions = _$("bookmark-drawer-actions");
const $bmAddFolderBtn = /** @type {HTMLButtonElement} */ (_$("bm-add-folder-btn"));
const $bmPinBtn = /** @type {HTMLButtonElement} */ (_$("bm-pin-btn"));   // 목록 고정(ADR-097 §7)
// $bmImportBtn / $bmImportInput + the import modal refs moved to bookmark-modals.js (PR5d).
const $driveDisconnectScrim = _$("drive-disconnect-scrim");
const $driveDisconnectModal = _$("drive-disconnect-modal");
const $driveDisconnectDelete = _$("drive-disconnect-delete");
const $driveDisconnectKeep = _$("drive-disconnect-keep");
const $driveDisconnectCancel = _$("drive-disconnect-cancel");

// Standalone modal (settings flow), not part of the stacked bookmark Escape
// group — so it owns Escape directly via closeOnEsc (ADR-032).
const driveDisconnectOverlay = createOverlay({
  panel: $driveDisconnectModal,
  scrim: $driveDisconnectScrim,
  closeOnEsc: true,
  initialFocus: () => $driveDisconnectKeep,
});

function openDriveDisconnectModal() { driveDisconnectOverlay.open(); }
function closeDriveDisconnectModal() { driveDisconnectOverlay.close(); }

$driveDisconnectCancel.addEventListener("click", closeDriveDisconnectModal);
$driveDisconnectScrim.addEventListener("click", closeDriveDisconnectModal);

$driveDisconnectKeep.addEventListener("click", () => {
  closeDriveDisconnectModal();
  window.driveSync?.clearDeletePending();   // the user keeps the file — an earlier unfinished delete no longer applies
  window.driveSync?.signOut();
});

$driveDisconnectDelete.addEventListener("click", async () => {
  closeDriveDisconnectModal();
  const deleted = await window.driveSync?.deleteRemoteFile();
  window.driveSync?.signOut();
  // The disconnect goes ahead either way — say so when the file stayed on Drive (false; null = there was
  // nothing to delete, e.g. already disconnected). Settings keeps a note until it is deleted.
  if (deleted === false) {
    window._showSyncSnackbar?.("로그아웃했지만 Drive의 동기화 파일은 삭제하지 못했습니다. 다시 연결한 뒤 ‘파일도 삭제’를 눌러 주세요.");
  }
});
// $bmImport* modal refs moved to bookmark-modals.js (PR5d).
// $bmSave* / $bmNewFolder* / $bmMerge* refs moved to bookmark-modals.js (PR5b~5c).
// $bmConfirm* refs moved to bookmark-modals.js (PR5a).
// Verse selection mode (#verse-select-bar) + its refs/listeners moved to
// bookmark-verse-select.js (ADR-034 후속).
// Bookmark select dock (#bm-select-bar) + its refs/listeners moved to
// bookmark-select.js (ADR-034 후속).
// Move-to-folder modal (선택 모드 → 이동).
// $bmMove* refs moved to bookmark-modals.js with the move picker (PR5e).

// Material Symbols "bookmarks" (two stacked bookmarks) — the list button's glyph. The empty list's icon adds a "+"
// in the front bookmark (bookmark-tree.js _buildEmptyState, through _setBookmarkBtnIcon).
const BOOKMARK_ICON_OUTLINE = "M160-80v-560q0-33 23.5-56.5T240-720h320q33 0 56.5 23.5T640-640v560L400-200 160-80Zm80-121 160-86 160 86v-439H240v439Zm480-39v-560H280v-80h440q33 0 56.5 23.5T800-800v560h-80ZM240-640h320-320Z";
// "+" glyph centred in the front bookmark's hollow, composited as a second <path>. Same 0 -960 960 960 coordinates.
const BOOKMARK_ICON_ADD_PLUS = "M372-555h56v57h57v56h-57v57h-56v-57h-57v-56h57v-57Z";

/** @param {SVGElement} svg @param {boolean} withPlus */
function _setBookmarkBtnIcon(svg, withPlus) {
  while (svg.firstChild) svg.removeChild(svg.firstChild);
  /** @param {string} d */
  const mk = (d) => {
    const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
    p.setAttribute("d", d);
    return p;
  };
  svg.appendChild(mk(BOOKMARK_ICON_OUTLINE));
  if (withPlus) svg.appendChild(mk(BOOKMARK_ICON_ADD_PLUS));
}

/**
 * The bookmark list button at the title row's end, on every screen of the 성서 tab (ADR-096 §5). It opens the list;
 * 「절 선택」 in its menu needs the chapter, so a chapter screen passes it.
 * @param {string | null} [bookId] @param {number | null} [chapter]  null outside a chapter screen
 * @returns {HTMLButtonElement}
 */
function buildBookmarkListBtn(bookId = null, chapter = null) {
  // The list stayed open while the screen changed (ADR-097 §7): its 「절 선택」 is for the chapter drawn now.
  if (drawerOverlay.isOpen) _drawerChapter = bookId && chapter != null ? { bookId, chapter } : null;
  const btn = /** @type {HTMLButtonElement} */ (el("button", {
    className: "title-bookmark-btn",
    "aria-label": "북마크 목록",
    "aria-haspopup": "dialog",
    "aria-controls": "bookmark-drawer",
    // A list that stayed open over this new screen (the PC's panel, ADR-097 §7) is open for its button too.
    "aria-expanded": drawerOverlay.isOpen ? "true" : "false",
    type: "button",
  }));
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  // Size comes from CSS (.title-bookmark-btn svg) in rem — see style.css header-icon rule.
  svg.setAttribute("viewBox", "0 -960 960 960");
  svg.setAttribute("fill", "currentColor");
  svg.setAttribute("aria-hidden", "true");
  _setBookmarkBtnIcon(svg, false);
  btn.appendChild(svg);
  btn.addEventListener("click", () => openBookmarkDrawer(bookId, chapter, btn));
  return btn;
}

// Kept under its old name for the callers that build a title row (views.js, bookmark-read.js).
const buildBookmarkHeaderBtn = buildBookmarkListBtn;

/** The stored list changed (a save, a delete, a sync): the ribbon follows it. */
function refreshBookmarkHeaderBtn() {
  refreshRibbon();
}

// The drawer's overlay lifecycle now runs through the shared controller
// (ADR-032). Its one bespoke trait — an animated slide-out dismiss — is carried
// by closeTransition: the logical close (scrim, inert, trap, focus restore)
// happens immediately while `drawer-closing` plays, then finalizeHide hides the
// panel on animationend (500ms fallback: the large layout's panel slides out in 0.4s). The controller's seq guard cancels a
// pending hide if the drawer is reopened mid-animation; we still clear the
// fallback timer + the drawer-closing class on (re)open so the in-animation
// can take over and a stale timer never resets a freshly dragged height.
// closeOnEsc stays off — bookmark.js's stacked Escape router closes the drawer
// (lowest priority). Background scroll-lock (iOS position:fixed) is drawer-
// specific, handled via onOpen/onClose like the install modal.
// The page behind the phone's sheet stays put while the sheet is open (iOS scrolls a page under a fixed sheet). The large
// layout's floating panel leaves the page to read and scroll beside it (ADR-097 §3), so it does not lock it.
let _pageLocked = false;
function lockPage() {
  if (_pageLocked) return;
  _pageLocked = true;
  // Before the body is fixed: a scroll-stop still waiting would read the locked page's scroll of 0 (routing.js).
  window.flushReadingScroll?.();
  const scrollY = window.scrollY;
  document.body.style.overflow = "hidden";
  document.body.style.position = "fixed";
  document.body.style.top = `-${scrollY}px`;
  document.body.style.width = "100%";
  document.body.dataset.scrollY = String(scrollY);
}
function unlockPage() {
  if (!_pageLocked) return;
  _pageLocked = false;
  const scrollY = parseInt(document.body.dataset.scrollY || "0", 10);
  document.body.style.overflow = "";
  document.body.style.position = "";
  document.body.style.top = "";
  document.body.style.width = "";
  window.scrollTo({ top: scrollY, behavior: "instant" });   // 루트의 `smooth`를 따르면 페이지가 맨 위에서부터 움직인다(install.js와 같다, pitfalls §42)
}

/**
 * Whether the open list stays open while the reader moves on (ADR-097 §7): a right panel that does not cover the screen —
 * the PC's, or the tablet's pinned one — while the new screen is still in the Bible tab. A bookmark picked from it opens
 * beside it, and turning chapters keeps it; the home and the calendar close it. The tablet's popover closes.
 */
function drawerStays() {
  return drawerStaysFor(location.pathname);
}
/** The list button the layout shows now: the title row's, or the large book list's in the top bar. @returns {HTMLElement | null} */
function visibleListBtn() {
  const btn = Array.from(document.querySelectorAll(".title-bookmark-btn")).find((b) => b.getClientRects().length > 0);
  return btn instanceof HTMLElement ? btn : null;
}
window.visibleBookmarkListBtn = visibleListBtn;

/** @param {string} path */
function drawerStaysFor(path) {
  const mode = drawerOverlay.sideMode;
  return (mode === "dock" || mode === "float") && window.tabHistory?.tabOf(new URL(path, location.href).pathname) === "bible";
}

// ── The tablet's popover and pin (ADR-097 §7) ──
// A touch device opens the list as a popover under the element that opened it; the pin in its head makes it the right
// panel the PC has. The pin shows on a touch device whose window is two columns wide (1180px, ADR-097 §4), so a pinned
// list always stands beside the screen and never covers it. Being pinned is kept on the device (`bible-bookmark-pinned`,
// not synced): below that width the pinned list opens as the popover again.
let _pinned = window.appStorage.loadBookmarkPinned();
/** The element the open list was opened from: the popover hangs under it. @type {HTMLElement | null} */
let _anchor = null;

/** Whether the pin shows: a touch device whose window is two columns wide (the large layout, 1180px or wider). */
function pinShown() {
  return isTwoColumn() && isTouchInput();
}
/** Whether the large layout opens the list as the popover now (asked by the overlay at each open and relayout). */
function showsPopover() {
  return isTouchInput() && !(_pinned && pinShown());
}
/** Where the popover hangs: the element it was opened from while it is on screen, else the list button shown now. */
function popoverAnchor() {
  if (_anchor && _anchor.isConnected && _anchor.getClientRects().length > 0) return _anchor;
  return visibleListBtn();
}

const drawerOverlay = createOverlay({
  panel: $bookmarkDrawer,
  scrim: $bookmarkScrim,
  inertSelectors: BOOKMARK_INERT_SELECTORS,
  initialFocus: () => $bookmarkDrawerClose,
  ariaExpanded: ".title-bookmark-btn",   // 제목 줄의 북마크 목록 단추(ADR-096 §5)
  // The list buttons toggle the popover themselves (openBookmarkDrawer): their press is not a press outside it.
  outsideIgnore: ".title-bookmark-btn, .home-all",
  // The large layout's floating right panel, which never covers the screen (ADR-097 §5), or on a touch device the popover
  // under the button until the list is pinned (§7).
  sidePanel: {
    cover: false,
    popover: showsPopover,
    anchor: popoverAnchor,
    // On a window two columns wide the list can stand on the left too, and its list buttons go with it (ADR-104 §1, §5).
    dock: { id: "bookmarks", name: "북마크", buttons: ".title-bookmark-btn", head: () => document.getElementById("bookmark-drawer-header"), escInside: true },
    // Crossing into or out of the small layout: the sheet locks the page, the panel frees it.
    onLayoutChange: () => {
      syncListClasses();
      syncPinBtn();
      if (drawerOverlay.sideMode) unlockPage();
      else lockPage();
    },
  },
  staysOnNavigate: () => drawerStays(),
  // Kept open over a redrawn screen, the button it was opened from is gone: the new screen's visible list button.
  returnFocusFallback: () => visibleListBtn(),
  onOpen: () => {
    syncListClasses();
    syncPinBtn();
    // The list is open, in any of its forms (bookmark-select.js gives focus back into it when the select mode ends).
    document.body.classList.add("bm-list-shown");
    if (_bookmarkDrawerCloseTimer) { clearTimeout(_bookmarkDrawerCloseTimer); _bookmarkDrawerCloseTimer = null; }
    $bookmarkDrawer.classList.remove("drawer-closing"); // cancel any in-flight close anim
    if (!drawerOverlay.sideMode) lockPage();
  },
  onClose: () => {
    document.body.classList.remove("bm-list-open", "bm-list-shown");
    closeSwipedRow(null);
    // The select mode lives in the list: closing the list ends it (ADR-096 §5).
    exitBookmarkSelectMode();
    unlockPage();
  },
  closeTransition: (panel, finalizeHide) => {
    panel.classList.add("drawer-closing");
    const done = () => {
      if (_bookmarkDrawerCloseTimer) { clearTimeout(_bookmarkDrawerCloseTimer); _bookmarkDrawerCloseTimer = null; }
      finalizeHide(); // no-op if reopened in the meantime (seq guard)
      panel.classList.remove("drawer-closing");
      panel.style.height = "";
      panel.style.width = "";
    };
    panel.addEventListener("animationend", done, { once: true });
    _bookmarkDrawerCloseTimer = setTimeout(done, 500); // fallback, past the large layout's 0.4s slide
  },
});

/**
 * 목록이 열린 동안 리본을 숨긴다(ADR-096 §1). 두 열의 패널은 본문 옆에 있으므로 그대로 둔다(ADR-097 §7). 두 열이 아닌 큰 화면의 패널과
 * 태블릿의 팝오버는 읽기 칸의 오른쪽 위를 덮어 리본과 겹친다.
 */
function syncListClasses() {
  document.body.classList.toggle("bm-list-open", drawerOverlay.sideMode !== "dock");
}

/** The pin shows where it can be used, and says whether the list is pinned (`aria-pressed`). */
function syncPinBtn() {
  $bmPinBtn.hidden = !pinShown();
  $bmPinBtn.setAttribute("aria-pressed", _pinned ? "true" : "false");
}

// Pinning makes the popover the right panel where it stands, and unpinning the popover under the button again: what is
// in the list stays (the scroll, the open folders, the select mode), and focus stays on the pin. The reader asked for it,
// so the panel comes in and the screen moves as on an open (ADR-097 §11).
$bmPinBtn.addEventListener("click", () => {
  _pinned = !_pinned;
  window.appStorage.saveBookmarkPinned(_pinned);
  syncPinBtn();
  drawerOverlay.relayout({ animate: true });
  syncListClasses();
});

syncPinBtn();

// Turning a tablet across 1180px, or a pointer that becomes or stops being touch (a Windows laptop folded into a tablet),
// sets the open list's form again at once, and the pin shows or hides.
for (const q of [TWO_COLUMN_QUERY, TOUCH_INPUT_QUERY]) {
  window.matchMedia(q).addEventListener?.("change", () => {
    syncPinBtn();
    if (!drawerOverlay.isOpen) return;
    drawerOverlay.relayout();
    syncListClasses();
  });
}

/** The chapter the open list was opened on (its menu's 「절 선택」 needs it), or null. */
/** @type {{ bookId: string, chapter: number } | null} */
let _drawerChapter = null;

/**
 * @param {string | null} bookId @param {number | null} chapter  both null outside a chapter screen (「절 선택」 is off)
 * @param {HTMLElement | null} [returnFocusEl]  where focus goes on close; by default the element focused just before opening
 */
function openBookmarkDrawer(bookId, chapter, returnFocusEl) {
  // Its button pressed again closes the popover (a popover toggles; the panel stays as the PC's does).
  if (drawerOverlay.isOpen && drawerOverlay.sideMode === "popover") { closeBookmarkDrawer(); return; }
  _anchor = returnFocusEl ?? null;
  _drawerChapter = bookId && chapter != null ? { bookId, chapter } : null;
  collapseReadingFolder();   // 목록을 열 때마다 「읽던 위치」 폴더를 접는다(ADR-069 §5)
  _rerenderActiveBookmarkTree();
  drawerOverlay.open(returnFocusEl);
}

function closeBookmarkDrawer() { drawerOverlay.close(); }

// The list's header: 「새 폴더」 and 「더 보기」 (ADR-096 §5). The menu holds 선택, 절 선택, 내보내기, 가져오기 and the sort; it
// is built once, as the sheet is. 「전체 선택」 takes the buttons' place in the select mode (CSS, body.bm-select-active).
$bookmarkDrawerActions.appendChild(buildBmViewActions({
  canSelectVerses: () => _drawerChapter != null,
  selectVerses: () => {
    const target = _drawerChapter;
    if (!target) return;
    closeBookmarkDrawer();
    enterVerseSelectMode(target.bookId, target.chapter);
  },
}));
// 「전체 선택」 sits first, before 「새 폴더」; the menu cluster after it.
const _selectAllBtn = $bookmarkDrawerActions.querySelector(".bm-select-allbtn");
if (_selectAllBtn) $bookmarkDrawerActions.insertBefore(_selectAllBtn, $bmAddFolderBtn);

// Save/edit + merge modals moved to bookmark-modals.js (PR5c); openSaveModal
// imported above (openMergeDialog is reached only via openSaveModal, internal to
// that module).

// ── Destructive confirm modal ──
// openConfirmModal moved to bookmark-modals.js (PR5a).

// ── Export / Import bookmarks (Phase 2a) ──
// exportBookmarks (plain JSON download) moved to bookmark-menu.js (ADR-034 후속); the list's 「더 보기」 menu calls it.
// The import's screen lives in bookmark-modals.js (PR5d), its
// checks and sums in bookmark-import.js (2026-12-05); 가져오기 calls openImportFilePicker.

// ── Drawer toolbar event handlers ──

$bookmarkDrawerClose.addEventListener("click", closeBookmarkDrawer);
$bookmarkScrim.addEventListener("click", closeBookmarkDrawer);

// save modal listeners moved to bookmark-modals.js (PR5c).

// bookmark-modals.js owns its own scrim/cancel listeners; bookmark.js only
// injects the render callbacks a modal needs to refresh the tree/header after a
// mutation (의존성 주입 — breaks the modal→render cycle without a circular import).
initBookmarkModals({
  rerenderActiveBookmarkTree: _rerenderActiveBookmarkTree,
  refreshBookmarkHeaderBtn,
  exitVerseSelectMode,
});

// new-folder modal listeners moved to bookmark-modals.js (PR5b).

$bmAddFolderBtn.addEventListener("click", () => {
  openNewFolderModal(() => { _rerenderActiveBookmarkTree(); });
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (closeTopmostModal(e)) return;  // all bookmark modals incl. move (bookmark-modals.js)
    // The 글자, settings and profile-editor popovers hang over the list's panel: app.js closes them first (ADR-105 §3)
    if (window.typePopoverOpen?.() || window.settingsPopoverOpen?.() || window.profileEditOpen?.()) return;
    // A panel beside or over a usable screen (ADR-097 §9) is not the top layer when focus is elsewhere: a chapter picker,
    // the profile menu or a field above it takes this key (app.js), and one Escape must not close both.
    // While the list slides or fades out it is closed already: this key goes to the layer under it (ADR-097 §11).
    const aside = drawerOverlay.isOpen && !!drawerOverlay.sideMode && drawerOverlay.sideMode !== "cover";
    const active = document.activeElement;
    if (aside && active && active !== document.body && !$bookmarkDrawer.contains(active)) return;
    // With a panel on each side open, one Escape closes one: the one focus is in, else the one opened last (ADR-104 §10).
    if (drawerOverlay.isOpen && !window.appOverlay.escClaims($bookmarkDrawer)) return;
    // The select mode is a layer inside the list: one Escape ends it, the next closes the list (ADR-096 §5).
    if (_bmSelectMode) { exitBookmarkSelectMode(); return; }
    if (drawerOverlay.isOpen) { closeBookmarkDrawer(); return; }
    if (readingContext.verseSelectMode) { exitVerseSelectMode(); return; }
  }
});

// ── Drawer drag/resize handle init (called from app.js bootstrap) ──
// Operate on the bookmark drawer handle/resize affordances. They were
// historically in app.js's Audio Player section as hand-crafted geometry
// utilities; Phase 7b moved them next to the bookmark module they actually
// belong to. App.js's DOMContentLoaded bootstrap calls them via the
// `window.initBookmarkSheetDrag` / `window.initBookmarkDrawerResize`
// facade entries below.

// Drag (mobile) + width-resize (desktop) plumbing is shared with the cite sheet
// via the overlay factory (ADR-032 §2). The drawer's animated dismiss stays in
// closeBookmarkDrawer; onClose also clears the dragged inline height so the
// close animation starts from the CSS default. maxRatio 0.92 is the drawer's
// (slightly taller than the cite sheet's default 0.9).
function initBookmarkSheetDrag() {
  // onClose just dismisses; the drawer's closeTransition resets the inline
  // height after the slide-out, so the exit animates from the dragged height
  // (no jump to the rest size first).
  attachSheetDrag(_$("bookmark-drawer-handle"), _$("bookmark-drawer"), {
    onClose: closeBookmarkDrawer,
    maxRatio: 0.92,
  });
}

function initBookmarkDrawerResize() {
  attachSheetResize(_$("bookmark-drawer-resize"), _$("bookmark-drawer"));
}

// ── Window facade ──
// Both an `appBookmark` aggregate (for new ESM-style import-or-window
// access) and per-name globals (so existing bare
// `openBookmarkDrawer(...)` calls in other modules resolve via globalThis
// until those callers move to ESM imports). Also exposes
// `renderBookmarkTree` for sync/state-machine.js's post-sync re-render.

/** @type {AppBookmark} */
const appBookmark = {
  // Phase 6a helpers (verse-spec → verse-spec.js, query/href/sort → bookmark-core.js, ADR-034 후속)
  moveBookmarkItem, closeSwipedRow, _setupDragHandle,
  resetSwipedRow, closeSwipedRowIfOutside,
  // Phase 6b UI
  buildBookmarkHeaderBtn, buildBookmarkListBtn, setRibbonChapter,
  openBookmarkDrawer, closeBookmarkDrawer,
  renderBookmarkTree, refreshBookmarkHeaderBtn,
  enterVerseSelectMode, exitVerseSelectMode,
  updateVerseSelectionBoundaries, updateVerseSelectBar,
  enterBookmarkSelectMode, exitBookmarkSelectMode,
  openDriveDisconnectModal,
  // The destructive-action confirm dialog, also used by settings' 「오프라인 저장 끄기」(ADR-045 §6) and 「캐시 초기화」, and the
  // one-button notice (ADR-095 §1).
  openConfirmModal, openNoticeModal,
  // Phase 8 drawer geometry init
  initBookmarkSheetDrag, initBookmarkDrawerResize,
};
window.appBookmark = appBookmark;

// Phase 6a per-name globals (existing). Verse-spec facade (parseVerseSpec /
// selectedVersesToSpec / mergeVerseSpecs /
// serializeVerseRange) moved to verse-spec.js (ADR-034 후속).
// QUERY tree helpers' facade (findExistingChapterBookmarks / _walkBookmarks /
// _findItemInStore / _findParentFolderId / removeItemById / insertItem /
// collectFolderOptions) moved to bookmark-core.js (ADR-034 후속 PR3).
window.moveBookmarkItem = moveBookmarkItem;
window.closeSwipedRow = closeSwipedRow;
window._setupDragHandle = _setupDragHandle;
window.resetSwipedRow = resetSwipedRow;
window.closeSwipedRowIfOutside = closeSwipedRowIfOutside;

// Phase 6b per-name globals
window.buildBookmarkHeaderBtn = buildBookmarkHeaderBtn;
window.setRibbonChapter = setRibbonChapter;
window.openBookmarkDrawer = openBookmarkDrawer;
window.closeBookmarkDrawer = closeBookmarkDrawer;
// (window.closeMoveModal moved to bookmark-modals.js with the move picker, PR5e.)
window.renderBookmarkTree = renderBookmarkTree;
// Re-render whichever bookmark surface is mounted (drawer OR /bookmarks full
// view). Sync layer + mutation flows use this so the visible tree refreshes.
window.rerenderActiveBookmarkTree = _rerenderActiveBookmarkTree;
window.enterVerseSelectMode = enterVerseSelectMode;
window.exitVerseSelectMode = exitVerseSelectMode;
// Exposed so route() can drop select mode on any nav (its bottom bar would
// otherwise linger over the rebuilt view), and for e2e to drive the mode.
window.enterBookmarkSelectMode = enterBookmarkSelectMode;
window.exitBookmarkSelectMode = exitBookmarkSelectMode;
window.updateVerseSelectionBoundaries = updateVerseSelectionBoundaries;
window.updateVerseSelectBar = updateVerseSelectBar;
window.openDriveDisconnectModal = openDriveDisconnectModal;
window.closeDriveDisconnectModal = closeDriveDisconnectModal;
// Phase 8: drawer drag/resize handle init — called from app.js bootstrap.
window.initBookmarkSheetDrag = initBookmarkSheetDrag;
window.initBookmarkDrawerResize = initBookmarkDrawerResize;
// The move of pre-#205 verse ranges (bookmark-core.js, coding-pitfalls §38) — app.js runs it before the first view,
// the sync layer on a merged document before saving it.
window.migrateStoredBookmarks = migrateStoredBookmarks;
window.migrateLegacyBookmarkDoc = migrateLegacyBookmarkDoc;

export {
  moveBookmarkItem, closeSwipedRow, _setupDragHandle,
  resetSwipedRow, closeSwipedRowIfOutside,
  buildBookmarkHeaderBtn, buildBookmarkListBtn, setRibbonChapter,
  openBookmarkDrawer, closeBookmarkDrawer,
  renderBookmarkTree, refreshBookmarkHeaderBtn,
  enterVerseSelectMode, exitVerseSelectMode,
  updateVerseSelectionBoundaries, updateVerseSelectBar,
  openDriveDisconnectModal,
  initBookmarkSheetDrag, initBookmarkDrawerResize,
};
