"use strict";

// Bookmark modals — extracted from bookmark.js (ADR-034 후속 PR5). DOM-bound
// dialog UI: confirm (PR5a), folder combobox + new-folder
// modal (PR5b), save/edit + merge dialog (PR5c), import flow (PR5d), move
// destination picker (PR5e — a parameterized folder picker; select-mode keeps the
// selection logic and passes excludeFolder/onPick). export stays in bookmark.js
// (plain download, no dialog). bookmark.js (drawer/tree UI) opens these and injects its
// render callbacks once via initBookmarkModals(), so the modal→render cycle
// needs no circular import (의존성 주입). The modal Escape stack lives here as
// closeTopmostModal(), which bookmark.js's document keydown handler delegates to
// before its own drawer/select handling. The import's checks and sums — reading the file, the item check, the size
// check, what 병합 and 덮어쓰기 save — are bookmark-import.js's (2026-12-05); this file keeps the import's screen.
// Deps: appHelpers, appOverlay, appStorage, bookmark-core, bookmark-import, window.{announce, getBooksCache}.

/** @typedef {import("../types.js").BookmarkTreeBookmark} BookmarkTreeBookmark */
/** @typedef {import("../types.js").BookmarkTreeFolder} BookmarkTreeFolder */
/** @typedef {import("../types.js").BookmarkTreeNode} BookmarkTreeNode */
/** @typedef {"chapter" | "verses" | "edit"} SaveMode  이 장 저장 · 절 선택 저장 · 북마크 수정 */

import {
  _selectAllState, _forgetViewed, removeItemById,
  collectFolderOptions, insertItem, _findItemInStore,
  findExistingChapterBookmarks, _findParentFolderId,
  commitBookmarks, defaultBookmarkLabel, changeBookmarkRange,
} from "./bookmark-core.js";
import { verseNumberSpec, selectedSpanVrefs, mergeVerseSpecs } from "./verse-spec.js";
import {
  BOOKMARK_NOTE_MAX, FOLDER_NAME_MAX, IMPORT_NO_SYNC_STORE,
  _countBookmarks, _importShortenedNotice, _importShortenedFolderNotice,
  _readImportFile, _prepareImport, _pressImport,
} from "./bookmark-import.js";

const { _$, el, clearNode } = window.appHelpers;
const { createOverlay } = window.appOverlay;
const { loadBookmarks, generateId, projectedStorageChars } = window.appStorage;
const { readingContext } = window;

// ── Dependency injection ──
// bookmark.js injects its render callbacks at startup so a modal can refresh the
// tree/header after a mutation without importing bookmark.js back (which would be
// a circular import — the very class of break that hid behind tsc in PR1).
/**
 * @typedef {{
 *   rerenderActiveBookmarkTree: () => void,
 *   refreshBookmarkHeaderBtn: () => void,
 *   exitVerseSelectMode: () => void,
 * }} BookmarkModalDeps
 */
/** @type {BookmarkModalDeps} */
let _deps;
/** @param {BookmarkModalDeps} deps */
function initBookmarkModals(deps) { _deps = deps; }

// ── DOM refs (moved from bookmark.js) ──
const $bmConfirmScrim = _$("bm-confirm-scrim");
const $bmConfirmModal = _$("bm-confirm-modal");
const $bmConfirmTitle = _$("bm-confirm-title");
const $bmConfirmBody = _$("bm-confirm-body");
const $bmConfirmOk = _$("bm-confirm-ok");
const $bmConfirmCancel = _$("bm-confirm-cancel");
const $bmNewFolderScrim = _$("bm-new-folder-scrim");
const $bmNewFolderModal = _$("bm-new-folder-modal");
const $bmNewFolderClose = _$("bm-new-folder-close");
const $bmNewFolderInput = /** @type {HTMLInputElement} */ (_$("bm-new-folder-input"));
const $bmNewFolderParent = _$("bm-new-folder-parent");
const $bmNewFolderParentField = _$("bm-new-folder-parent-field");
const $bmNewFolderTitle = _$("bm-new-folder-title");
const $bmNewFolderConfirm = _$("bm-new-folder-confirm");
const $bmNewFolderCancel = _$("bm-new-folder-cancel");
const $bmSaveScrim = _$("bm-save-scrim");
const $bmSaveModal = _$("bm-save-modal");
const $bmSaveClose = _$("bm-save-close");
const $bmSaveTitle = _$("bm-save-title");
const $bmSaveBody = _$("bm-save-body");
const $bmMergeScrim = _$("bm-merge-scrim");
const $bmMergeModal = _$("bm-merge-modal");
const $bmMergeBody = _$("bm-merge-body");
const $bmMergeYes = _$("bm-merge-yes");
const $bmMergeNo = _$("bm-merge-no");
const $bmMergeCancel = _$("bm-merge-cancel");
const $bmImportInput = /** @type {HTMLInputElement} */ (_$("bm-import-input"));
const $bmImportScrim = _$("bm-import-scrim");
const $bmImportModal = _$("bm-import-modal");
const $bmImportBody = _$("bm-import-body");
const $bmImportMerge = _$("bm-import-merge");
const $bmImportOverwrite = _$("bm-import-overwrite");
const $bmImportCancel = _$("bm-import-cancel");
const $bmMoveScrim = _$("bm-move-scrim");
const $bmMoveModal = _$("bm-move-modal");
const $bmMoveList = _$("bm-move-list");
const $bmMoveNewFolder = _$("bm-move-new-folder");
const $bmMoveCancel = _$("bm-move-cancel");

// ── BEGIN BOOKMARK_CONFIRM ──
// Generic destructive-confirm dialog. The caller passes the onConfirm action, so
// this stays a pure primitive with no render dependency.
// Overlay lifecycle (scrim/hidden/focus-trap/focus-restore) is owned by the
// shared controller (ADR-032). closeOnEsc stays off: this modal participates in
// bookmark.js's stacked Escape router (confirm > … > drawer),
// which calls closeConfirmModal() for the topmost overlay. A controller-level
// Escape listener here would double-handle and also close whatever sits beneath.
// Default initial focus = cancel (safe action); destructive button is opt-in.
// Where a notice sends focus on close when the element it was opened for is gone (openNoticeModal's `returnTo`).
/** @type {(() => HTMLElement | null) | null} */
let _confirmReturn = null;
const confirmOverlay = createOverlay({
  panel: $bmConfirmModal,
  scrim: $bmConfirmScrim,
  initialFocus: () => ($bmConfirmCancel.hidden ? $bmConfirmOk : $bmConfirmCancel),
  returnFocusFallback: () => _confirmReturn?.() ?? null,
  onClose: () => {
    $bmConfirmOk.onclick = null;
    // A notice hides the cancel button and drops the danger look; the next confirm starts from the normal state
    $bmConfirmCancel.hidden = false;
    $bmConfirmModal.classList.remove("bm-notice");
  },
});

/** @param {{ title: string, message: string, confirmLabel?: string, onConfirm: () => void }} opts */
function openConfirmModal({ title, message, confirmLabel = "삭제", onConfirm }) {
  _confirmReturn = null;
  $bmConfirmTitle.textContent = title;
  $bmConfirmBody.textContent = message;
  $bmConfirmOk.textContent = confirmLabel;
  $bmConfirmOk.onclick = () => {
    closeConfirmModal();
    onConfirm();
  };
  confirmOverlay.open();
}

/**
 * One-button notice built on the confirm dialog: no cancel button, neutral OK button, focus on OK.
 * OK and Escape (the router calls closeConfirmModal) both close it. 통독 축하와 「해 질 때 저녁기도」의 위치 알림이 쓴다(설계
 * reading-progress §6, ADR-074 §3). `returnTo`: where focus goes on close, for a notice that opens later than the press that
 * caused it (else the element focused just before open). Asked again on close if its element left the page meanwhile.
 * @param {{ title: string, message: string, label?: string, returnTo?: () => (HTMLElement | null) }} opts
 */
function openNoticeModal({ title, message, label = "확인", returnTo }) {
  _confirmReturn = returnTo ?? null;
  $bmConfirmTitle.textContent = title;
  $bmConfirmBody.textContent = message;
  $bmConfirmOk.textContent = label;
  $bmConfirmOk.onclick = closeConfirmModal;
  $bmConfirmCancel.hidden = true;
  $bmConfirmModal.classList.add("bm-notice");
  confirmOverlay.open(returnTo?.() ?? undefined);
}

function closeConfirmModal() {
  confirmOverlay.close();
}
// ── END BOOKMARK_CONFIRM ──

// ── BEGIN BOOKMARK_FOLDER_ICON ──
// Material "folder" glyph (currentColor-filled SVG). Used only by the folder
// combobox below — the button icon and each option's leading icon.
function _buildMaterialFolderIcon({ size = 18 } = {}) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("viewBox", "0 -960 960 960");
  svg.setAttribute("fill", "currentColor");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(ns, "path");
  path.setAttribute("d", "M160-160q-33 0-56.5-23.5T80-240v-480q0-33 23.5-56.5T160-800h240l80 80h320q33 0 56.5 23.5T880-640v400q0 33-23.5 56.5T800-160H160Zm0-80h640v-400H447l-80-80H160v480Zm0 0v-480 480Z");
  svg.appendChild(path);
  return svg;
}
// ── END BOOKMARK_FOLDER_ICON ──

// ── BEGIN BOOKMARK_FOLDER_COMBOBOX ──
// Custom listbox folder picker shared by the save modal (저장 위치) and the
// new-folder modal's own parent picker. Self-contained widget returning
// { el, getValue, close }; the "+ 새 폴더" affordance re-enters openNewFolderModal.
/**
 * @param {Array<{ id: string, name: string, depth: number }>} folderOptions
 * @param {string|null|undefined} selectedFolderId
 * @param {{ idPrefix?: string, allowNewFolder?: boolean }} [opts] idPrefix scopes the
 *   element ids so two comboboxes can coexist (save modal + new-folder parent picker);
 *   allowNewFolder=false drops the inline "+ 새 폴더" action (the new-folder modal's own
 *   parent picker must not spawn another new-folder modal).
 * @returns {{ el: HTMLElement, getValue: () => string|null, close: () => void }}
 */
function _buildFolderCombobox(folderOptions, selectedFolderId, opts = {}) {
  const idPrefix = opts.idPrefix || "bm-folder-combobox";
  const allowNewFolder = opts.allowNewFolder !== false;
  const initial = selectedFolderId != null && String(selectedFolderId) !== "" ? String(selectedFolderId) : "";
  const wrap = el("div", { className: "bm-folder-combobox", id: idPrefix });
  const hidden = el("input", { type: "hidden", className: "bm-folder-combobox-input", value: initial });
  const listId = `${idPrefix}-listbox`;
  const iconSlot = el("span", { className: "bm-folder-combobox-btn-icon" });
  iconSlot.appendChild(_buildMaterialFolderIcon({ size: 16 }));
  const textSlot = el("span", { className: "bm-folder-combobox-btn-label" });
  const chevron = el("span", { className: "bm-folder-combobox-chevron", "aria-hidden": "true" }, "▾");
  const btn = el("button", {
    type: "button",
    id: `${idPrefix}-btn`,
    className: "bm-folder-combobox-btn",
    "aria-haspopup": "listbox",
    "aria-expanded": "false",
    "aria-controls": listId,
  });
  btn.appendChild(iconSlot);
  btn.appendChild(textSlot);
  btn.appendChild(chevron);

  const list = el("ul", { id: listId, className: "bm-folder-combobox-list", role: "listbox" });
  list.hidden = true;

  let currentOptions = folderOptions;

  /** @param {string} id */
  function labelForId(id) {
    if (id === "" || id == null) return "최상위";
    const o = currentOptions.find(f => f.id === id);
    return o ? o.name : "최상위";
  }

  function updateButton() {
    const id = hidden.value;
    textSlot.textContent = labelForId(id);
    btn.setAttribute("aria-label", `저장 위치: ${labelForId(id)}`);
  }

  function updateOptionSelected() {
    const v = hidden.value;
    for (const opt of list.querySelectorAll("[role=option]")) {
      const oid = opt.getAttribute("data-id") || "";
      opt.setAttribute("aria-selected", oid === v ? "true" : "false");
    }
  }

  /** @type {((e: MouseEvent) => void) | null} */
  let docHandler = null;
  /** @type {((e: KeyboardEvent) => void) | null} */
  let keyHandler = null;

  function closeList() {
    list.hidden = true;
    btn.setAttribute("aria-expanded", "false");
    if (docHandler) {
      document.removeEventListener("click", docHandler, true);
      if (keyHandler) document.removeEventListener("keydown", keyHandler, true);
      docHandler = null;
      keyHandler = null;
    }
  }

  function openList() {
    list.hidden = false;
    btn.setAttribute("aria-expanded", "true");
    updateOptionSelected();
    // The list opens in the dialog's flow; on a short screen the dialog scrolls, so bring the list into view there
    // (known-issues §94). `nearest` leaves a list already in view where it is.
    list.scrollIntoView({ block: "nearest" });
    keyHandler = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeList();
        btn.focus();
      }
    };
    docHandler = (e) => {
      if (!(e.target instanceof Node && wrap.contains(e.target))) closeList();
    };
    // Escape closes the list from the moment it opens: added a tick later, an Escape in between reached the modal's
    // Escape router and closed the whole dialog (2026-12-04, a test passed or failed by that timing).
    document.addEventListener("keydown", keyHandler, true);
    // The click that opened the list is still on its way to the document, so the outside-click handler waits a tick.
    // Closed again before the timer ran → the handler is null and there is nothing to add.
    setTimeout(() => {
      if (docHandler) document.addEventListener("click", docHandler, true);
    }, 0);
  }

  /** @param {string} dataId @param {string} displayName @param {number} depth */
  function addOption(dataId, displayName, depth) {
    const li = el("li", { role: "option", className: "bm-folder-combobox-option", "data-id": dataId });
    if (depth > 0) li.style.paddingLeft = `calc(0.55rem + ${depth} * 0.9rem)`;
    const oIcon = el("span", { className: "bm-folder-combobox-option-icon" });
    oIcon.appendChild(_buildMaterialFolderIcon({ size: 16 }));
    li.appendChild(oIcon);
    li.appendChild(el("span", { className: "bm-folder-combobox-option-label" }, displayName));
    li.addEventListener("click", (e) => {
      e.stopPropagation();
      hidden.value = dataId;
      updateButton();
      updateOptionSelected();
      closeList();
      btn.focus();
    });
    list.appendChild(li);
  }

  // Persistent "+ 새 폴더" action at the bottom of the listbox (omitted when
  // allowNewFolder=false — e.g. the new-folder modal's own parent picker).
  // role="presentation" so screen readers don't read it as a folder option.
  /** @type {HTMLLIElement | null} */
  let newFolderItem = null;
  if (allowNewFolder) {
    newFolderItem = el("li", { role: "presentation", className: "bm-folder-combobox-new" });
    const newFolderBtn = el("button", {
      type: "button",
      className: "bm-folder-combobox-new-btn",
    }, "+ 새 폴더");
    newFolderBtn.addEventListener("click", (e) => {
      e.stopPropagation();
      closeList();
      openNewFolderModal((newId) => {
        const updated = collectFolderOptions(loadBookmarks());
        rebuildOptions(updated);
        hidden.value = String(newId);
        updateButton();
        updateOptionSelected();
      });
    });
    newFolderItem.appendChild(newFolderBtn);
  }

  /** @param {Array<{ id: string, name: string, depth: number }>} options */
  function rebuildOptions(options) {
    currentOptions = options;
    list.replaceChildren();
    addOption("", "최상위", 0);
    for (const o of options) addOption(String(o.id), o.name, o.depth);
    if (newFolderItem) list.appendChild(newFolderItem);
  }

  rebuildOptions(folderOptions);
  updateButton();
  updateOptionSelected();

  btn.addEventListener("click", (e) => {
    e.stopPropagation();
    if (list.hidden) openList();
    else closeList();
  });

  /** @type {HTMLElement & { _bmClose?: () => void }} */ (wrap)._bmClose = closeList;
  wrap.appendChild(hidden);
  wrap.appendChild(btn);
  wrap.appendChild(list);

  return {
    el: wrap,
    getValue: () => (hidden.value ? hidden.value : null),
    close: closeList,
  };
}
// ── END BOOKMARK_FOLDER_COMBOBOX ──

// ── BEGIN BOOKMARK_NEWFOLDER ──
// Create-folder modal. _bmNewFolderCallback is the create-folder continuation
// (invoked with the new id, e.g. the combobox re-selects it); _bmNewFolderParentCombo
// holds the open parent-picker so onClose can dismiss its dropdown.
/** @type {((id: string) => void) | null} */
let _bmNewFolderCallback = null;
/** @type {{ getValue: () => string|null, close: () => void } | null} */
let _bmNewFolderParentCombo = null;
// The folder 폴더 수정 renames in this dialog; null when it makes a new folder. The rename used the browser's prompt
// until 2026-12-03, which takes any length — a field is what holds a name to FOLDER_NAME_MAX (known-issues §95).
/** @type {string | null} */
let _bmRenameFolderId = null;

// Overlay lifecycle (scrim/hidden/focus-trap/focus-restore) is owned by the
// shared controller (ADR-032). closeOnEsc stays off: Escape participates in the
// stacked bookmark router, so every focused control closes only this modal.
const newFolderOverlay = createOverlay({
  panel: $bmNewFolderModal,
  scrim: $bmNewFolderScrim,
  initialFocus: () => $bmNewFolderInput,
  onClose: () => {
    _bmNewFolderCallback = null;
    _bmRenameFolderId = null;
    if (_bmNewFolderParentCombo) _bmNewFolderParentCombo.close();
    _bmNewFolderParentCombo = null;
  },
});

/**
 * @param {((id: string) => void) | null} [onConfirm]
 * @param {string|null} [presetParentId] preselect a parent folder (null/undefined = 최상위).
 * @param {{ folderFilter?: (f: { id: string, name: string, depth: number }) => boolean }} [opts]
 *   folderFilter narrows the parent options — used by the move flow to drop the folders
 *   that are being moved (and their subtrees), so the new folder can't be created inside
 *   the very selection it will receive (which would no-op the move and leave it empty).
 */
function openNewFolderModal(onConfirm, presetParentId, opts = {}) {
  _showFolderNameForm("새 폴더", "만들기", "", FOLDER_NAME_MAX);
  $bmNewFolderParentField.hidden = false;
  _bmRenameFolderId = null;
  _bmNewFolderCallback = onConfirm || null;
  // Parent-folder picker: same combobox as the save modal, but scoped ids and no
  // nested "+ 새 폴더" (it would re-open this very modal). 최상위 = create at root
  // (always offered by the combobox, even when every folder is filtered out).
  clearNode($bmNewFolderParent);
  let folderOptions = collectFolderOptions(loadBookmarks());
  if (opts.folderFilter) folderOptions = folderOptions.filter(opts.folderFilter);
  const combo = _buildFolderCombobox(
    folderOptions,
    presetParentId,
    { idPrefix: "bm-newfolder-parent", allowNewFolder: false },
  );
  _bmNewFolderParentCombo = combo;
  $bmNewFolderParent.appendChild(combo.el);
  newFolderOverlay.open();
}

/**
 * 폴더 수정: the same dialog with the folder's name and no 상위 폴더. A name saved before the limit, or synced from a
 * device without it, can be longer than FOLDER_NAME_MAX: it opens in full and saves as it is, and its own length is the
 * field's `maxlength` — at the limit the browser took nothing in while the value stood over it, as with notes (PR #765).
 * @param {string} folderId
 */
function openRenameFolderModal(folderId) {
  const found = _findItemInStore(loadBookmarks(), folderId);
  if (!found || found.item.type !== "folder") return;
  const name = found.item.name;
  _showFolderNameForm("폴더 수정", "수정", name, Math.max(FOLDER_NAME_MAX, name.length));
  $bmNewFolderParentField.hidden = true;
  clearNode($bmNewFolderParent);
  _bmNewFolderParentCombo = null;
  _bmNewFolderCallback = null;
  _bmRenameFolderId = folderId;
  newFolderOverlay.open();
}

/** @param {string} title @param {string} confirmLabel @param {string} value @param {number} maxLength */
function _showFolderNameForm(title, confirmLabel, value, maxLength) {
  $bmNewFolderTitle.textContent = title;
  $bmNewFolderConfirm.textContent = confirmLabel;
  $bmNewFolderInput.maxLength = maxLength;
  $bmNewFolderInput.value = value;
  $bmNewFolderInput.removeAttribute("aria-invalid");
}

function closeNewFolderModal() {
  newFolderOverlay.close();
}

function _commitNewFolder() {
  const name = $bmNewFolderInput.value.trim();
  if (!name) {
    $bmNewFolderInput.setAttribute("aria-invalid", "true");
    $bmNewFolderInput.focus();
    return;
  }
  $bmNewFolderInput.removeAttribute("aria-invalid");
  const store = loadBookmarks();
  if (_bmRenameFolderId) {
    const found = _findItemInStore(store, _bmRenameFolderId);
    if (found && found.item.type === "folder") { found.item.name = name; found.item.updatedAt = Date.now(); }
    if (!commitBookmarks(store)) return;   // refused: the dialog stays open with the typed name; the list keeps the stored one
    _deps.rerenderActiveBookmarkTree();
    closeNewFolderModal();
    return;
  }
  const id = generateId();
  const parentId = _bmNewFolderParentCombo ? _bmNewFolderParentCombo.getValue() : null;
  insertItem(store, parentId, { type: "folder", id, name, children: [], expanded: false, createdAt: Date.now() });
  // Reveal the destination so the new folder is visible after re-render.
  if (parentId) {
    const dest = _findItemInStore(store, parentId);
    if (dest && dest.item.type === "folder") dest.item.expanded = true;
  }
  if (!commitBookmarks(store)) return;   // refused: the dialog stays open with the typed name, and no folder to pick
  _deps.rerenderActiveBookmarkTree();
  const cb = _bmNewFolderCallback;
  closeNewFolderModal();
  if (cb) cb(id);
}
// ── END BOOKMARK_NEWFOLDER ──

// ── BEGIN BOOKMARK_SAVE ──
// Save/edit bookmark modal. openSaveModal resolves the verse spec from the
// reading context, short-circuits to the merge dialog when the chapter already
// has bookmarks, then _showSaveModal builds the form (label/note/folder picker).
/** @param {SaveMode} mode @param {{ existingId?: string }} [opts]  existingId — the bookmark being edited */
function openSaveModal(mode, opts = {}) {
  const bookId = readingContext.bookId;
  const chapter = readingContext.chapter;
  let verseSpec = "all";
  let existingId = opts.existingId || null;
  let existing = null;

  if (existingId) {
    const found = _findItemInStore(loadBookmarks(), existingId);
    if (found && found.item.type === "bookmark") existing = found.item;
  }

  if (mode === "verses") {
    const article = document.querySelector("article.chapter-text");
    // The selection holds span keys (`data-vkey`); the stored spec is by verse number (ADR-010), so it goes through
    // the spans' `data-vref` — a line or a half verse stores its number, a merged verse its range ("7-8").
    verseSpec = verseNumberSpec(selectedSpanVrefs(readingContext.selectedVerses, article));
  } else if (existing) {
    verseSpec = existing.verseSpec ?? "all";
  }

  // Merge check (skip for edit mode)
  if (mode !== "edit" && bookId && chapter) {
    const sameChapterBms = findExistingChapterBookmarks(bookId, chapter)
      .filter(bm => !existingId || bm.id !== existingId);
    if (sameChapterBms.length > 0) {
      openMergeDialog(sameChapterBms, verseSpec, mode, { bookId, chapter });
      return;
    }
  }

  _showSaveModal(mode, bookId, chapter, verseSpec, existing);
}

/**
 * `bookId` · `chapter` are the reading context — null only when editing from outside a chapter
 * (the 북마크 tab), where the label is the existing one and they go unused.
 * @param {SaveMode} mode @param {string | null} bookId @param {number | null} chapter
 * @param {string} verseSpec @param {BookmarkTreeBookmark | null} existing
 */
function _showSaveModal(mode, bookId, chapter, verseSpec, existing) {
  const prevCombo = /** @type {HTMLElement & { _bmClose?: () => void } | null} */ (document.getElementById("bm-folder-combobox"));
  if (prevCombo && prevCombo._bmClose) prevCombo._bmClose();

  const store = loadBookmarks();
  const folderOptions = collectFolderOptions(store);

  // A new bookmark starts with its default name (「이사 7:14」, 「이사 7장」); an edit shows the name it has.
  const defaultLabel = existing ? existing.label : defaultBookmarkLabel({ bookId, chapter, verseSpec }, window.getBooksCache());

  clearNode($bmSaveBody);
  $bmSaveTitle.textContent = existing ? "북마크 수정" : "북마크 저장";

  const labelField = el("div", { className: "bm-form-field" });
  labelField.appendChild(el("label", { className: "bm-form-label", for: "bm-label-input" }, "제목"));
  const labelInput = el("input", {
    id: "bm-label-input",
    className: "bm-form-input",
    type: "text",
    value: defaultLabel,
  });
  labelField.appendChild(labelInput);

  const noteField = el("div", { className: "bm-form-field" });
  // 64자까지(BOOKMARK_NOTE_MAX, known-issues §40). A note saved before the limit, or synced from a device without it,
  // can be longer: it opens in full and saves as it is. Its own length is the field's `maxlength` then — at 64 the
  // browser took nothing in while the value stood over the limit, so replacing a character deleted it and typed
  // nothing (PR #765 review). The note can be corrected but not grow past what it was. The counter shows the real length ("120/64"), tied to the field as its description, not a live region: a count
  // read out on every keystroke is noise. It sits on the label's row, not under the field: the dialog is already taller
  // than a phone held sideways, and a line under the field pushed its title further off the screen.
  const noteInput = /** @type {HTMLTextAreaElement} */ (el("textarea", {
    id: "bm-note-input",
    className: "bm-form-textarea",
    placeholder: "메모를 입력하세요",
    maxlength: String(Math.max(BOOKMARK_NOTE_MAX, existing?.note?.length ?? 0)),
    "aria-describedby": "bm-note-count",
  }, existing ? existing.note || "" : ""));
  const noteCountShown = el("span", { "aria-hidden": "true" });
  const noteCountSpoken = el("span", { className: "sr-only" });
  const noteCount = el("p", { id: "bm-note-count", className: "bm-form-count" }, noteCountShown, noteCountSpoken);
  const showNoteCount = () => {
    const n = noteInput.value.length;
    noteCountShown.textContent = `${n}/${BOOKMARK_NOTE_MAX}`;
    noteCountSpoken.textContent = `${BOOKMARK_NOTE_MAX}자 중 ${n}자`;
  };
  showNoteCount();
  noteInput.addEventListener("input", showNoteCount);
  const noteHead = el("div", { className: "bm-form-label-row" },
    el("label", { className: "bm-form-label", for: "bm-note-input" }, "메모 (선택)"), noteCount);
  noteField.appendChild(noteHead);
  noteField.appendChild(noteInput);

  const folderField = el("div", { className: "bm-form-field" });
  folderField.appendChild(el("label", { className: "bm-form-label", for: "bm-folder-combobox-btn" }, "저장 위치"));
  const currentParentFolderId = existing ? _findParentFolderId(store, existing.id) : undefined;
  const folderCombo = _buildFolderCombobox(folderOptions, currentParentFolderId);
  folderField.appendChild(folderCombo.el);

  // 단추는 확인 창의 것이다(ADR-095 §3): 「저장」(「수정」)이 위, 「취소」가 아래. overlay.js puts them in the order the
  // layout shows when the dialog opens (the row on a large screen: 「취소」 left, 「저장」 right).
  const actions = el("div", { id: "bm-save-actions", className: "confirm-actions" });
  const saveBtn = el("button", { id: "bm-save-confirm", "data-confirm-rank": "1", className: "confirm-btn confirm-btn--fill", type: "button" }, existing ? "수정" : "저장");
  const cancelBtn = el("button", { id: "bm-save-cancel", "data-confirm-rank": "3", className: "confirm-btn confirm-btn--text", type: "button" }, "취소");
  saveBtn.addEventListener("click", () => {
    const label = labelInput.value.trim();
    if (!label) {
      labelInput.setAttribute("aria-invalid", "true");
      labelInput.focus();
      return;
    }
    labelInput.removeAttribute("aria-invalid");
    const note = noteInput.value.trim();
    const folderId = folderCombo.getValue();
    if (!commitSaveBookmark(existing ? existing.id : null, label, note, folderId, bookId, chapter, verseSpec)) return;
    closeSaveModal();
    if (mode === "verses") _deps.exitVerseSelectMode();
  });
  cancelBtn.addEventListener("click", closeSaveModal);
  actions.appendChild(saveBtn);
  actions.appendChild(cancelBtn);

  $bmSaveBody.appendChild(labelField);
  $bmSaveBody.appendChild(noteField);
  $bmSaveBody.appendChild(folderField);
  $bmSaveBody.appendChild(actions);

  saveOverlay.open();
}

// closeOnEsc stays off: the save modal participates in the stacked Escape
// router below. Initial focus = the first input (label). onClose also dismisses
// the folder combobox dropdown (ADR-032).
const saveOverlay = createOverlay({
  panel: $bmSaveModal,
  scrim: $bmSaveScrim,
  initialFocus: () => $bmSaveModal.querySelector("input"),
  onClose: () => {
    const c = /** @type {HTMLElement & { _bmClose?: () => void } | null} */ (document.getElementById("bm-folder-combobox"));
    if (c && c._bmClose) c._bmClose();
  },
});

function closeSaveModal() { saveOverlay.close(); }

/**
 * @param {string | null} existingId  set when editing — the item keeps its own book and chapter
 * @param {string} label @param {string} note @param {string | null} folderId  null = 최상위
 * @param {string | null} bookId @param {number | null} chapter @param {string} verseSpec
 * @returns {boolean} false when the device refused the save — the dialog stays open with what was typed (사용자 결정
 *   2026-10-26), so the note can still be copied
 */
function commitSaveBookmark(existingId, label, note, folderId, bookId, chapter, verseSpec) {
  const store = loadBookmarks();
  if (existingId) {
    const found = _findItemInStore(store, existingId);
    if (found && found.item.type === "bookmark") {
      found.item.label = label;
      found.item.note = note;
      found.item.verseSpec = verseSpec;
      found.item.updatedAt = Date.now();
      const updatedItem = found.item;
      removeItemById(store, existingId);
      insertItem(store, folderId, updatedItem);
    }
  } else {
    // A new bookmark needs its chapter. Every create path (이 장 저장 · 절 선택 저장) runs in a chapter
    // view, so this does not trip — it keeps an item with a null book or chapter out of the store if one ever did.
    if (!bookId || chapter == null) return true;   // nothing to save; the dialog closes as before
    /** @type {BookmarkTreeBookmark} */
    const bm = {
      type: "bookmark",
      id: generateId(),
      bookId,
      chapter,
      verseSpec,
      label,
      note,
      createdAt: Date.now(),
    };
    insertItem(store, folderId, bm);
  }
  if (!commitBookmarks(store)) return false;
  _deps.rerenderActiveBookmarkTree();
  _deps.refreshBookmarkHeaderBtn();
  announce(existingId ? "북마크를 수정했습니다." : "북마크를 저장했습니다.");
  return true;
}
// ── END BOOKMARK_SAVE ──

// ── BEGIN BOOKMARK_MERGE ──
// Shown when saving into a chapter that already has bookmark(s): offers to merge
// the incoming verse spec into an existing bookmark (single → yes/no, multiple →
// pick a target), or "아니오" falls through to a fresh save via _showSaveModal.
// closeOnEsc off: in the stacked Escape router. onClose clears the per-open
// onclick handlers (ADR-032).
const mergeOverlay = createOverlay({
  panel: $bmMergeModal,
  scrim: $bmMergeScrim,
  initialFocus: () => $bmMergeYes,
  onClose: () => {
    $bmMergeYes.onclick = null;
    $bmMergeNo.onclick = null;
    $bmMergeCancel.onclick = null;
  },
});

function closeMergeModal() { mergeOverlay.close(); }

// The JSDoc sat above `mergeOverlay` (the overlay was declared between it and this function), so these
// types never reached the parameters — the same detached-JSDoc shape as pitfalls §27's citations.js case.
/**
 * @param {BookmarkTreeBookmark[]} candidates
 * @param {string} incomingSpec
 * @param {SaveMode} mode
 * @param {{ bookId?: string | null, chapter?: number | null } | null} [fallbackContext]
 */
function openMergeDialog(candidates, incomingSpec, mode, fallbackContext = null) {
  clearNode($bmMergeBody);
  const resolvedBookId =
    (fallbackContext && fallbackContext.bookId) || readingContext.bookId;
  const resolvedChapter =
    (fallbackContext && fallbackContext.chapter) || readingContext.chapter;

  let target = candidates[0];

  if (candidates.length === 1) {
    const desc = el("p", { className: "bm-merge-desc" },
      `이 장에 이미 북마크("${candidates[0].label}")가 있습니다. 절을 합칠까요?`);
    $bmMergeBody.appendChild(desc);
  } else {
    $bmMergeBody.appendChild(
      el("p", { className: "bm-merge-desc" }, "이 장에 여러 북마크가 있습니다. 어느 북마크에 합칠까요?")
    );
    const radioGroup = el("div", { className: "bm-merge-radio-group" });
    candidates.forEach((bm, i) => {
      const id = `bm-merge-r${i}`;
      const labelEl = el("label", { className: "bm-merge-radio", for: id });
      const input = el("input", { type: "radio", id, name: "bm-merge-target" });
      if (i === 0) input.checked = true;
      input.addEventListener("change", () => { target = bm; });
      const specNote = bm.verseSpec !== "all" ? ` (${bm.verseSpec}절)` : "";
      labelEl.appendChild(input);
      labelEl.appendChild(el("span", {}, bm.label + specNote));
      radioGroup.appendChild(labelEl);
    });
    $bmMergeBody.appendChild(radioGroup);
  }

  mergeOverlay.open();
  const cleanup = closeMergeModal;

  $bmMergeYes.onclick = () => {
    const merged = mergeVerseSpecs(target.verseSpec ?? "all", incomingSpec);
    const store = loadBookmarks();
    const found = _findItemInStore(store, target.id);
    // The title follows the merged range only while it is the default name — a title the user wrote stays (known-issues
    // §19.1; it used to be made again every time).
    if (found && found.item.type === "bookmark") changeBookmarkRange(found.item, merged, window.getBooksCache());
    if (!commitBookmarks(store)) { cleanup(); return; }   // nothing typed to keep; the verse selection stays
    _deps.rerenderActiveBookmarkTree();
    _deps.refreshBookmarkHeaderBtn();

    if (mode === "verses") _deps.exitVerseSelectMode();
    announce("북마크를 합쳤습니다.");
    cleanup();
  };

  $bmMergeNo.onclick = () => {
    cleanup();
    _showSaveModal(mode, resolvedBookId, resolvedChapter, incomingSpec, null);
  };

  $bmMergeCancel.onclick = cleanup;
}
// ── END BOOKMARK_MERGE ──

// ── BEGIN BOOKMARK_IMPORT ──
// Full import flow: a hidden file input + its trigger (openImportFilePicker, used
// by the ⋯ menu's 가져오기), the read/parse/validate step, then the
// merge-vs-overwrite confirmation modal. Export is a plain download and stays in
// bookmark.js (no dialog).
// closeOnEsc off: in the stacked Escape router. onClose clears per-open
// handlers and resets the file input (so re-picking the same file re-fires
// change) (ADR-032).
const importOverlay = createOverlay({
  panel: $bmImportModal,
  scrim: $bmImportScrim,
  initialFocus: () => $bmImportMerge,
  onClose: () => {
    $bmImportMerge.onclick = null;
    $bmImportOverwrite.onclick = null;
    $bmImportCancel.onclick = null;
    $bmImportInput.value = "";
  },
});

function closeImportModal() { importOverlay.close(); }

// Said in the dialog, which stays open, and to the live region — a snackbar sat over the dialog's buttons on a phone
// held sideways (PR #359 review). One paragraph holds the latest refusal: 병합 refused after 덮어쓰기 (or the other way)
// replaces the words rather than adding a second paragraph.
/** @param {string} msg */
function _refuseImport(msg) {
  const shown = $bmImportBody.querySelector(".bm-import-refusal");
  if (shown) shown.textContent = msg;
  else $bmImportBody.appendChild(el("p", { className: "bm-import-refusal" }, msg));
  announce(msg);
}

// Open the OS file picker (called from bookmark.js's ⋯ menu). Resetting value
// first lets the same file be picked twice in a row and still fire change.
function openImportFilePicker() {
  $bmImportInput.value = "";
  $bmImportInput.click();
}

// While the OS file picker is open the page must not reload: the picker (another screen on Android, so the app is
// hidden) would come back to a page that no longer listens for the file (ADR-067 §2; app.js reads this class). The
// picker ends with `change` or `cancel`; where `cancel` does not exist, the next touch or key on the page ends it.
const FILE_PICKER_OPEN_CLASS = "file-picker-open";
const filePickerClosed = () => {
  document.body.classList.remove(FILE_PICKER_OPEN_CLASS);
  window.removeEventListener("pointerdown", filePickerClosed, true);
  window.removeEventListener("keydown", filePickerClosed, true);
};
$bmImportInput.addEventListener("click", () => {
  document.body.classList.add(FILE_PICKER_OPEN_CLASS);
  window.addEventListener("pointerdown", filePickerClosed, true);
  window.addEventListener("keydown", filePickerClosed, true);
});
$bmImportInput.addEventListener("change", filePickerClosed);
$bmImportInput.addEventListener("cancel", filePickerClosed);

/**
 * @param {BookmarkTreeNode[]} items  the well-formed items (bookmark-import.js _prepareImport)
 * @param {number} skipped  items left out — said before 병합 · 덮어쓰기 so nobody takes a partial import for a whole one
 * @param {number} [shortened]  notes cut to BOOKMARK_NOTE_MAX — said the same way, so a shortened note is no surprise
 * @param {number} [shortenedFolders]  folder names cut to FOLDER_NAME_MAX — said the same way, on the next line
 */
function openImportModal(items, skipped, shortened = 0, shortenedFolders = 0) {
  const bmCount = _countBookmarks(items);
  clearNode($bmImportBody);
  // 단추는 「더하기」(병합)와 「모두 바꾸기」(덮어쓰기)다. 모두 바꾸면 동기화하는 다른 기기에서도 지워진다는 것을 고르기 전에 알린다
  // (ADR-040 「대화상자의 단추와 글」, 사용자 결정 2026-12-11, known-issues §44)
  $bmImportBody.appendChild(
    el("p", {}, `파일의 북마크 ${bmCount}개를 가져옵니다. ‘모두 바꾸기’를 누르면 지금 북마크가 지워지고, 동기화하는 다른 기기에서도 지워집니다.`)
  );
  if (skipped > 0) {
    $bmImportBody.appendChild(el("p", {}, `올바르지 않은 항목 ${skipped}개는 빼고 가져옵니다.`));
  }
  if (shortened > 0) {
    $bmImportBody.appendChild(el("p", {}, _importShortenedNotice(shortened)));
  }
  if (shortenedFolders > 0) {
    $bmImportBody.appendChild(el("p", {}, _importShortenedFolderNotice(shortenedFolders)));
  }

  importOverlay.open();
  const cleanup = closeImportModal;

  // Both ways are measured again on the press, and a refused press leaves the dialog open with what it says
  // (bookmark-import.js _pressImport).
  /** @param {"merge" | "overwrite"} pressed */
  const press = (pressed) => {
    const pressedWay = _pressImport(pressed, items, loadBookmarks, projectedStorageChars);
    if ("refusal" in pressedWay) {
      _refuseImport(pressedWay.refusal);
      return;
    }
    if (commitBookmarks(pressedWay.store)) {
      _deps.rerenderActiveBookmarkTree();
      announce(pressed === "merge" ? "북마크를 더했습니다." : "북마크를 모두 바꿨습니다.");
    }
    cleanup();
  };
  $bmImportMerge.onclick = () => press("merge");
  $bmImportOverwrite.onclick = () => press("overwrite");

  $bmImportCancel.onclick = cleanup;
}

// An import that stops early says why on screen — the snackbar also reads it to the live region. These lines
// were live-region-only before, so a sighted user saw nothing happen.
/** @param {string} msg */
function _importStopped(msg) {
  if (window._showSyncSnackbar) window._showSyncSnackbar(msg);
  else announce(msg);
  $bmImportInput.value = "";
}

$bmImportInput.addEventListener("change", () => {
  const file = $bmImportInput.files?.[0];
  if (!file) return;
  if (!window.syncStoreV2) {
    _importStopped(IMPORT_NO_SYNC_STORE);
    return;
  }
  const reader = new FileReader();
  reader.onload = async (e) => {
    const read = _readImportFile(/** @type {FileReader} */ (e.target).result);
    if ("stop" in read) {
      _importStopped(read.stop);
      return;
    }
    // The item check needs each book's chapter count (an unknown book or a chapter past the end is left out), and
    // the move of the pre-#205 verse ranges each book's name (an old default name follows its range).
    /** @type {import("../types.js").BooksData} */
    let books;
    try {
      books = await window.loadBooks();
    } catch (_) {
      _importStopped("성서 목록을 불러오지 못해 가져오지 않았습니다. 연결을 확인한 뒤 ‘가져오기’를 다시 눌러 주세요.");
      return;
    }
    const ready = _prepareImport(read.items, books, loadBookmarks, projectedStorageChars);
    if ("stop" in ready) {
      _importStopped(ready.stop);
      return;
    }
    openImportModal(ready.nodes, ready.skipped, ready.shortened, ready.shortenedFolders);
  };
  reader.readAsText(file);
});
$bmImportScrim.addEventListener("click", closeImportModal);
// ── END BOOKMARK_IMPORT ──

// ── BEGIN BOOKMARK_MOVE ──
// Generic "pick a destination folder" dialog. Caller (bookmark.js select mode)
// passes excludeFolder(id)→boolean to drop ineligible destinations and
// onPick(targetFolderId|null) to perform the move; the modal self-closes before
// invoking onPick. New-folder runs the create flow (filtered by the same
// predicate) and forwards the new id to onPick. No select-mode state lives here.
const moveOverlay = createOverlay({
  panel: $bmMoveModal,
  scrim: $bmMoveScrim,
  initialFocus: () => $bmMoveCancel,
  onClose: () => { $bmMoveCancel.onclick = null; $bmMoveNewFolder.onclick = null; },
});

// Stroke-style SVG from path data (same recipe as bookmark.js's menu icons),
// kept local so the move rows don't pull a cross-module icon helper.
/** @param {string[]} paths  SVG path data @returns {SVGSVGElement} */
function _moveRowIcon(paths) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("fill", "none");
  svg.setAttribute("aria-hidden", "true");
  for (const d of paths) {
    const p = document.createElementNS("http://www.w3.org/2000/svg", "path");
    p.setAttribute("d", d);
    p.setAttribute("stroke", "currentColor");
    p.setAttribute("stroke-width", "1.7");
    p.setAttribute("stroke-linecap", "round");
    p.setAttribute("stroke-linejoin", "round");
    svg.appendChild(p);
  }
  return svg;
}

// One destination row: leading glyph + label, indented by depth. 최상위(root)
// gets a home glyph; folders get a folder glyph. (새 폴더 is a dedicated button
// below the list, not a row.)
/** @param {string} label @param {"root" | "folder"} kind @param {number} [depth] */
function _buildMoveRow(label, kind, depth = 0) {
  const btn = el("button", { className: "bm-move-item", type: "button" });
  if (depth > 0) btn.style.setProperty("--bm-move-indent", `calc(var(--space-5) * ${depth})`);
  const icon = el("span", { className: "bm-move-icon", "aria-hidden": "true" });
  const paths = kind === "root"
    ? ["M4 10.5 12 4l8 6.5", "M6 9.5V19a1 1 0 0 0 1 1h10a1 1 0 0 0 1-1V9.5"]
    : ["M3 7.5a2 2 0 0 1 2-2h3.6l1.8 2H19a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7.5Z"];
  icon.appendChild(_moveRowIcon(paths));
  btn.appendChild(icon);
  btn.appendChild(el("span", { className: "bm-move-label" }, label));
  return btn;
}

function closeMoveModal() { moveOverlay.close(); }

/**
 * @param {{ excludeFolder: (folderId: string) => boolean, onPick: (targetFolderId: string | null) => void }} opts
 */
function openMoveModal({ excludeFolder, onPick }) {
  clearNode($bmMoveList);

  // 최상위 (root) first, then the eligible folders (indented by depth).
  const rootRow = _buildMoveRow("최상위", "root");
  rootRow.addEventListener("click", () => { closeMoveModal(); onPick(null); });
  $bmMoveList.appendChild(rootRow);

  for (const f of collectFolderOptions(loadBookmarks())) {
    if (excludeFolder(f.id)) continue;
    const row = _buildMoveRow(f.name, "folder", f.depth);
    row.addEventListener("click", () => { closeMoveModal(); onPick(f.id); });
    $bmMoveList.appendChild(row);
  }

  // 새 폴더 (below the list) — opens the new-folder modal (parent picker filtered
  // by the same predicate so the new folder can't land inside the selection),
  // then forwards the created id to onPick.
  $bmMoveNewFolder.onclick = () => {
    closeMoveModal();
    openNewFolderModal(
      (newId) => { if (newId) onPick(newId); },
      null,
      { folderFilter: (f) => !excludeFolder(f.id) },
    );
  };

  moveOverlay.open();
  $bmMoveCancel.onclick = closeMoveModal;
}

$bmMoveScrim.addEventListener("click", closeMoveModal);
// ── END BOOKMARK_MOVE ──

// ── Static listeners (moved from bookmark.js) ──
$bmConfirmCancel.addEventListener("click", closeConfirmModal);
$bmConfirmScrim.addEventListener("click", closeConfirmModal);
$bmNewFolderClose.addEventListener("click", closeNewFolderModal);
$bmNewFolderScrim.addEventListener("click", closeNewFolderModal);
$bmNewFolderCancel.addEventListener("click", closeNewFolderModal);
$bmNewFolderConfirm.addEventListener("click", _commitNewFolder);
$bmNewFolderInput.addEventListener("keydown", (e) => {
  // Enter that confirms a Korean IME composition is not a submit — committing then would drop the last syllable.
  // Safari can report it with isComposing false but keyCode 229 (same guard as search.js).
  if (e.isComposing || e.keyCode === 229) return;
  if (e.key === "Enter") { e.preventDefault(); _commitNewFolder(); }
});
$bmSaveClose.addEventListener("click", closeSaveModal);
$bmSaveScrim.addEventListener("click", closeSaveModal);

// ── Modal Escape stack ──
// Topmost-first dismissal for every bookmark modal. Returns true when it closed
// one so bookmark.js's document keydown handler can stop before its drawer/select
// handling. Order follows z-index so the visually topmost layer is dismissed
// first: new-folder (stacks above save/move, and consumes the event), then move
// (z 78-79), then import (z 76-77), then the mutually-exclusive rest.
/** @param {KeyboardEvent} e @returns {boolean} */
function closeTopmostModal(e) {
  if (!$bmNewFolderModal.hidden) { e.preventDefault(); e.stopPropagation(); closeNewFolderModal(); return true; }
  if (!$bmMoveModal.hidden) { closeMoveModal(); return true; }
  if (!$bmImportModal.hidden) { closeImportModal(); return true; }
  // The confirm dialog can open over the large layout's settings panel (the 「해 질 때 저녁기도」 notice, ADR-074 §3): this
  // Escape closes only the dialog, not the panel under it too (app.js closes the settings on the same key otherwise).
  if (!$bmConfirmModal.hidden) { e.stopImmediatePropagation(); closeConfirmModal(); return true; }
  if (!$bmMergeModal.hidden) { closeMergeModal(); return true; }
  if (!$bmSaveModal.hidden) { closeSaveModal(); return true; }
  return false;
}

// Each modal's close fn stays module-internal (reached via closeTopmostModal +
// the scrim/cancel listeners above). route() dismisses any open overlay through
// appOverlay.closeAllOverlays() (ADR-034), so no per-modal window facade is
// needed. Only the entry points bookmark.js calls are exported.
export {
  initBookmarkModals, closeTopmostModal,
  openConfirmModal,
  openNoticeModal,
  openNewFolderModal, openRenameFolderModal, openSaveModal,
  openImportFilePicker, openMoveModal,
};
