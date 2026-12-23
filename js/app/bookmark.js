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

const { _$, el, headerIcon, HEADER_ICON_PATHS } = window.appHelpers;
const { createOverlay, attachSheetDrag, attachSheetResize } = window.appOverlay;
const { loadBookmarks, generateId } = window.appStorage;
const { readingContext } = window;

// Verse-spec utilities split out to verse-spec.js (ADR-034 후속). Imported for
// the save/copy paths; parseVerseSpec stays facade-only (routing/views call it).
import {
  selectedVersesToSpec, serializeVerseRange,
} from "./verse-spec.js";

// Bookmark logic split out to bookmark-core.js (ADR-034 후속 PR2~4). After the tree
// rendering round most core helpers are consumed by bookmark-tree.js / -menu / -select
// directly; the orchestrator only needs findExistingChapterBookmarks (header button
// "is this chapter bookmarked?" check).
import { findExistingChapterBookmarks, migrateStoredBookmarks, migrateLegacyBookmarkDoc, commitBookmarks } from "./bookmark-core.js";

// Modal dialogs split out to bookmark-modals.js (ADR-034 후속 PR5). They own
// their overlays + DOM refs + Escape stack (closeTopmostModal); bookmark.js
// injects its render callbacks once via initBookmarkModals() so the modal→render
// path needs no circular import back here.
import {
  initBookmarkModals, closeTopmostModal,
  openConfirmModal,
  openNoticeModal,
  openNewFolderModal, openSaveModal,
  openImportFilePicker, openMoveModal,
} from "./bookmark-modals.js";
// The folder-name limit is the import's too, so it lives with the import's checks (bookmark-import.js).
import { FOLDER_NAME_MAX } from "./bookmark-import.js";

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

// Tab-view ⋯ menu + JSON export helper split out to bookmark-menu.js (ADR-034 후속).
// bookmark-tree.js's renderBookmarksView mounts buildBmViewActions; the orchestrator
// only needs exportBookmarks (drawer #bm-export-btn) + initBookmarkMenu (inject re-render).
import { initBookmarkMenu, exportBookmarks } from "./bookmark-menu.js";

// Tree rendering (per-row builders + renderBookmarkTree + the _rerenderActiveBookmarkTree
// hub + renderBookmarksView + drawer-body keyboard nav) split out to bookmark-tree.js
// (ADR-034 후속, 마지막 라운드). This module imports the renderers (openBookmarkDrawer +
// the facade use them; the hub feeds the gesture/select/menu rerender hooks) and injects
// the three drawer/header callbacks the tree reaches back for via initBookmarkTree.
import {
  initBookmarkTree,
  renderBookmarkTree, _rerenderActiveBookmarkTree, renderBookmarksView, collapseReadingFolder,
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
// moved to bookmark-gestures.js (ADR-034 후속).
const BOOKMARK_INERT_SELECTORS = "#sticky-group, main#app, #audio-bar, #launch-screen, #install-scrim, #install-modal, #verse-select-bar, #bm-select-bar";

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
  closeDrawer: () => closeBookmarkDrawer(),
  refreshHeaderBtn: () => refreshBookmarkHeaderBtn(),
  bookmarkBtnIcon: _setBookmarkBtnIcon,
});

// ── Bookmark UI ──
const $headerBookmarks = document.getElementById("header-bookmarks");   // 데스크톱 상단 바의 「북마크」 탭(ADR-043 §4)

const $bookmarkScrim = _$("bookmark-scrim");
const $bookmarkDrawer = _$("bookmark-drawer");
const $bookmarkDrawerClose = _$("bookmark-drawer-close");
const $bmSaveChapterBtn = /** @type {HTMLButtonElement} */ (_$("bm-save-chapter-btn"));
const $bmSelectVersesBtn = /** @type {HTMLButtonElement} */ (_$("bm-select-verses-btn"));
const $bmAddFolderBtn = /** @type {HTMLButtonElement} */ (_$("bm-add-folder-btn"));
const $bmOverflowBtn = _$("bm-overflow-btn");
const $bmOverflowPanel = _$("bm-overflow-panel");
const $bmExportBtn = _$("bm-export-btn");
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

// Build the title row's "up" button. It always navigates to a fixed destination, never history.back().
// Only the bookmark reading view uses it now (back to the bookmark list); the way up to the book list is the
// desktop top bar's 성서 tab and the mobile tab bar's home tab (ADR-043 §3), which also carry the book focus.
// The glyph comes from helpers.js headerIcon — the header icon spec lives there.
/** @param {string} target @param {string} ariaLabel @returns {HTMLButtonElement} */
function buildHomeBtn(target, ariaLabel) {
  const svg = headerIcon(HEADER_ICON_PATHS.home);
  const btn = el("button", { className: "title-back-btn title-home-btn", "aria-label": ariaLabel }, svg);
  btn.addEventListener("click", () => navigate(target));
  return btn;
}

// Material Symbols "bookmarks" — outlined for the empty state, filled for the
// has-bookmark state. The icon now uses var(--accent) in both states (matches
// the other header icons); the outline ↔ fill swap is the only "this chapter
// is bookmarked" visual cue.
const BOOKMARK_ICON_OUTLINE = "M160-80v-560q0-33 23.5-56.5T240-720h320q33 0 56.5 23.5T640-640v560L400-200 160-80Zm80-121 160-86 160 86v-439H240v439Zm480-39v-560H280v-80h440q33 0 56.5 23.5T800-800v560h-80ZM240-640h320-320Z";
const BOOKMARK_ICON_FILLED = "M160-80v-560q0-33 23.5-56.5T240-720h320q33 0 56.5 23.5T640-640v560L400-200 160-80Zm560-160v-560H280v-80h440q33 0 56.5 23.5T800-800v560h-80Z";
// "+" glyph centred in the front bookmark's hollow — composited as a second
// <path> for the not-yet-bookmarked ("add this chapter") state. Same
// 0 -960 960 960 coordinate system as the bookmark paths above.
const BOOKMARK_ICON_ADD_PLUS = "M372-555h56v57h57v56h-57v57h-56v-57h-57v-56h57v-57Z";

// Paint the header bookmark button's glyph for the current state. Bookmarked =
// filled (unchanged cue). Not bookmarked = outline + "+" badge so the affordance
// reads as "add this chapter". Rebuilds children because the add state needs two
// paths; both buildBookmarkHeaderBtn and refreshBookmarkHeaderBtn route through
// here so the build and the live toggle stay in sync.
/** @param {SVGElement} svg @param {boolean} hasBookmark */
function _setBookmarkBtnIcon(svg, hasBookmark) {
  while (svg.firstChild) svg.removeChild(svg.firstChild);
  const mk = /** @param {string} d */ (d) => {
    const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
    p.setAttribute("d", d);
    return p;
  };
  if (hasBookmark) {
    svg.appendChild(mk(BOOKMARK_ICON_FILLED));
  } else {
    svg.appendChild(mk(BOOKMARK_ICON_OUTLINE));
    svg.appendChild(mk(BOOKMARK_ICON_ADD_PLUS));
  }
}

// Build the bookmark icon SVG button for the chapter header
/** @param {string | null} bookId @param {number | null} chapter  null on the chapter-list header @returns {HTMLButtonElement} */
function buildBookmarkHeaderBtn(bookId, chapter) {
  const btn = el("button", {
    className: "title-bookmark-btn",
    "aria-label": "북마크",
    type: "button",
  });
  // No chapter, no chapter bookmark — the lookup would compare against a null chapter.
  const hasBookmark = bookId != null && chapter != null && findExistingChapterBookmarks(bookId, chapter).length > 0;
  if (hasBookmark) {
    btn.classList.add("has-bookmark");
  }
  // No single-chapter context (book's chapter-list header): nothing to "add", so
  // the mobile CSS hides it there (the tab bar's 북마크 탭 covers management).
  if (chapter == null) {
    btn.classList.add("is-list");
  }
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  // Size comes from CSS (.title-bookmark-btn svg) in rem — see style.css header-icon rule.
  svg.setAttribute("viewBox", "0 -960 960 960");
  svg.setAttribute("fill", "currentColor");
  svg.setAttribute("aria-hidden", "true");
  _setBookmarkBtnIcon(svg, hasBookmark);
  btn.appendChild(svg);
  // 작은 화면(탭 바가 있다, ADR-050 §2)에서는 헤더 북마크가 '이 장 추가' 단추로만 쓰인다.
  // 이미 북마크된 장(.has-bookmark)과 장 목록(.is-list)에서는 CSS가 숨기므로 보이는 것은
  // 저장하지 않은 장뿐이고, 누르면 폴더 위치를 고르는 저장 모달(openSaveModal)을 연다.
  // 큰 화면(탭 바가 없다)이나 장 맥락이 없을 때는 북마크 시트(드로어)를 연다. 거기서는 헤더가
  // 유일한 북마크 진입점이라 상태를 보이고 북마크를 관리하는 창구다.
  // 보임과 숨김은 CSS 미디어 쿼리가 맡아, 창 크기가 바뀌어도 함께 따라온다.
  btn.addEventListener("click", () => {
    if (window.appHelpers.isSmallLayout() && bookId && chapter != null) {
      openSaveModal("chapter");
    } else {
      openBookmarkDrawer(bookId, chapter);
    }
  });
  return btn;
}

function refreshBookmarkHeaderBtn() {
  const btn = document.querySelector(".title-bookmark-btn");
  if (!btn || !readingContext.bookId || !readingContext.chapter) return;
  const hasBookmark = findExistingChapterBookmarks(readingContext.bookId, readingContext.chapter).length > 0;
  btn.classList.toggle("has-bookmark", hasBookmark);
  const svg = btn.querySelector("svg");
  if (svg) _setBookmarkBtnIcon(svg, hasBookmark);
}

// The drawer's overlay lifecycle now runs through the shared controller
// (ADR-032). Its one bespoke trait — an animated slide-out dismiss — is carried
// by closeTransition: the logical close (scrim, inert, trap, focus restore)
// happens immediately while `drawer-closing` plays, then finalizeHide hides the
// panel on animationend (350ms fallback). The controller's seq guard cancels a
// pending hide if the drawer is reopened mid-animation; we still clear the
// fallback timer + the drawer-closing class on (re)open so the in-animation
// can take over and a stale timer never resets a freshly dragged height.
// closeOnEsc stays off — bookmark.js's stacked Escape router closes the drawer
// (lowest priority). Background scroll-lock (iOS position:fixed) is drawer-
// specific, handled via onOpen/onClose like the install modal.
const drawerOverlay = createOverlay({
  panel: $bookmarkDrawer,
  scrim: $bookmarkScrim,
  inertSelectors: BOOKMARK_INERT_SELECTORS,
  initialFocus: () => $bookmarkDrawerClose,
  ariaExpanded: "#header-bookmarks",   // 데스크톱 상단 바의 「북마크」 탭(ADR-043 §4)
  onOpen: () => {
    if (_bookmarkDrawerCloseTimer) { clearTimeout(_bookmarkDrawerCloseTimer); _bookmarkDrawerCloseTimer = null; }
    $bookmarkDrawer.classList.remove("drawer-closing"); // cancel any in-flight close anim
    // Before the body is fixed: a scroll-stop still waiting would read the locked page's scroll of 0 (routing.js).
    window.flushReadingScroll?.();
    const scrollY = window.scrollY;
    document.body.style.overflow = "hidden";
    document.body.style.position = "fixed";
    document.body.style.top = `-${scrollY}px`;
    document.body.style.width = "100%";
    document.body.dataset.scrollY = String(scrollY);
  },
  onClose: () => {
    closeSwipedRow(null);
    $bmOverflowPanel.hidden = true;
    $bmOverflowBtn.setAttribute("aria-expanded", "false");
    const scrollY = parseInt(document.body.dataset.scrollY || "0", 10);
    document.body.style.overflow = "";
    document.body.style.position = "";
    document.body.style.top = "";
    document.body.style.width = "";
    window.scrollTo({ top: scrollY, behavior: "instant" });   // 루트의 `smooth`를 따르면 페이지가 맨 위에서부터 움직인다(install.js와 같다, pitfalls §42)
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
    _bookmarkDrawerCloseTimer = setTimeout(done, 350); // fallback
  },
});

/**
 * @param {string | null} bookId @param {number | null} chapter  both null outside a chapter (the 「이 장 저장」 · 「절 선택」 buttons disable)
 * @param {HTMLElement | null} [returnFocusEl]  where focus goes on close; by default the element focused just before opening
 */
function openBookmarkDrawer(bookId, chapter, returnFocusEl) {
  // Update toolbar visibility based on whether we're in a chapter, and render
  // the tree before the controller reveals the drawer.
  const inChapter = bookId && chapter;
  $bmSaveChapterBtn.disabled = !inChapter;
  $bmSelectVersesBtn.disabled = !inChapter;
  collapseReadingFolder();   // 목록을 열 때마다 「읽던 위치」 폴더를 접는다(ADR-069 §5)
  _rerenderActiveBookmarkTree();
  drawerOverlay.open(returnFocusEl);
}

function closeBookmarkDrawer() { drawerOverlay.close(); }

// 데스크톱 상단 바의 「북마크」 탭(ADR-043 §4) — 어느 화면에서나 패널을 연다. 「이 장 저장」과 「절 선택」은 지금 주소가 장일 때만
// 켠다: readingContext 는 장을 떠나도 마지막 장을 그대로 두므로, 그것만 보면 캘린더에서 연 패널이 읽던 장을 저장한다.
// 패널이 열려 있는 동안 상단 바는 눌리지 않으므로(inert) 이 처리기는 여는 일만 한다. 탭을 다시 눌러 닫는 것은 패널이 뒤 화면을
// 덮지 않게 되는 2단계의 일이다. 닫은 뒤 포커스가 돌아올 곳으로 탭을 넘긴다 — 마우스로 누른 단추에 포커스를 주지 않는 브라우저
// (macOS Safari)에서는 열기 직전의 포커스가 body 라, 넘기지 않으면 닫은 뒤 Tab 이 페이지 맨 처음부터 시작한다.
$headerBookmarks?.addEventListener("click", () => {
  const p = window.parsePath?.();
  // 주소가 장이어도 그리지 못한 장(없는 장, 받지 못한 장)은 저장할 것이 없다 — 그린 장은 readingContext 와 주소가 같다.
  const inChapter = !!p && p.view === "chapter"
    && p.bookId === readingContext.bookId && p.chapter === readingContext.chapter;
  openBookmarkDrawer(inChapter ? readingContext.bookId : null, inChapter ? readingContext.chapter : null, $headerBookmarks);
});


// Save/edit + merge modals moved to bookmark-modals.js (PR5c); openSaveModal
// imported above (openMergeDialog is reached only via openSaveModal, internal to
// that module).

// ── Destructive confirm modal ──
// openConfirmModal moved to bookmark-modals.js (PR5a).

// ── Export / Import bookmarks (Phase 2a) ──
// exportBookmarks (plain JSON download) moved to bookmark-menu.js (ADR-034 후속) —
// imported above for the #bm-export-btn listener below. The import's screen lives in bookmark-modals.js (PR5d), its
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

$bmSaveChapterBtn.addEventListener("click", () => {
  openSaveModal("chapter");
});

$bmSelectVersesBtn.addEventListener("click", () => {
  const { bookId, chapter } = readingContext;
  if (!bookId || chapter == null) return;  // the button is disabled outside a chapter (openBookmarkDrawer)
  closeBookmarkDrawer();
  enterVerseSelectMode(bookId, chapter);
});

$bmAddFolderBtn.addEventListener("click", () => {
  const toolbar = _$("bookmark-drawer-toolbar");
  if (toolbar.querySelector(".bm-new-folder-form")) return; // already open
  $bmAddFolderBtn.disabled = true;

  const form = el("div", { className: "bm-new-folder-form" });
  const input = el("input", {
    type: "text",
    className: "bm-new-folder-input",
    placeholder: "예: 대림1주일",
    maxlength: String(FOLDER_NAME_MAX),
  });
  const confirmBtn = el("button", { type: "button", className: "bm-toolbar-btn" }, "추가");
  const cancelBtn = el("button", { type: "button", className: "bm-toolbar-btn" }, "취소");

  function cleanup() {
    form.remove();
    $bmAddFolderBtn.disabled = false;
  }
  function commit() {
    const name = input.value.trim();
    if (!name) { cleanup(); return; }
    const store = loadBookmarks();
    store.push({ type: "folder", id: generateId(), name, children: [], expanded: false, createdAt: Date.now() });
    if (!commitBookmarks(store)) return;   // refused: the form stays with the typed name
    _rerenderActiveBookmarkTree();
    cleanup();
  }

  confirmBtn.addEventListener("click", commit);
  cancelBtn.addEventListener("click", cleanup);
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") { e.preventDefault(); commit(); }
    // Consume Escape here so it cancels only this inline form — without
    // stopPropagation it bubbles to the document Escape router, whose drawer
    // fallback would also close the drawer underneath (ADR-032).
    if (e.key === "Escape") { e.stopPropagation(); cleanup(); }
  });

  form.appendChild(input);
  form.appendChild(confirmBtn);
  form.appendChild(cancelBtn);
  toolbar.appendChild(form);
  requestAnimationFrame(() => input.focus());
});

$bmOverflowBtn.addEventListener("click", () => {
  const isOpen = !$bmOverflowPanel.hidden;
  $bmOverflowPanel.hidden = isOpen;
  $bmOverflowBtn.setAttribute("aria-expanded", String(!isOpen));
});

$bmExportBtn.addEventListener("click", exportBookmarks);
// import file-input + change listener moved to bookmark-modals.js (PR5d).

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    if (closeTopmostModal(e)) return;  // all bookmark modals incl. move (bookmark-modals.js)
    if (!$bookmarkDrawer.hidden) { closeBookmarkDrawer(); return; }
    if (readingContext.verseSelectMode) { exitVerseSelectMode(); return; }
    if (_bmSelectMode) { exitBookmarkSelectMode(); return; }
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
// access) and per-name globals (so existing bare `buildHomeBtn(...)` /
// `openBookmarkDrawer(...)` calls in other modules resolve via globalThis
// until those callers move to ESM imports). Also exposes
// `renderBookmarkTree` for sync/state-machine.js's post-sync re-render.

/** @type {AppBookmark} */
const appBookmark = {
  // Phase 6a helpers (verse-spec → verse-spec.js, query/href/sort → bookmark-core.js, ADR-034 후속)
  moveBookmarkItem, closeSwipedRow, _setupDragHandle,
  resetSwipedRow, closeSwipedRowIfOutside,
  // Phase 6b UI
  buildBookmarkHeaderBtn,
  openBookmarkDrawer, closeBookmarkDrawer,
  renderBookmarkTree, renderBookmarksView, refreshBookmarkHeaderBtn,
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
window.buildHomeBtn = buildHomeBtn;
window.buildBookmarkHeaderBtn = buildBookmarkHeaderBtn;
window.openBookmarkDrawer = openBookmarkDrawer;
window.closeBookmarkDrawer = closeBookmarkDrawer;
// (window.closeMoveModal moved to bookmark-modals.js with the move picker, PR5e.)
window.renderBookmarkTree = renderBookmarkTree;
// Re-render whichever bookmark surface is mounted (drawer OR /bookmarks full
// view). Sync layer + mutation flows use this so the visible tree refreshes.
window.rerenderActiveBookmarkTree = _rerenderActiveBookmarkTree;
window.renderBookmarksView = renderBookmarksView;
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
  buildBookmarkHeaderBtn,
  openBookmarkDrawer, closeBookmarkDrawer,
  renderBookmarkTree, renderBookmarksView, refreshBookmarkHeaderBtn,
  enterVerseSelectMode, exitVerseSelectMode,
  updateVerseSelectionBoundaries, updateVerseSelectBar,
  openDriveDisconnectModal,
  initBookmarkSheetDrag, initBookmarkDrawerResize,
};
