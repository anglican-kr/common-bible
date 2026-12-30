// @ts-check
"use strict";

import { offlineNoteFor } from "./fonts.js";

// 글자 단추와 글자 패널(ADR-101 §6). 장 화면과 전례독서의 제목 줄에 글자 단추(작은 「가」와 큰 「가」)를 두고, 누르면 글자 패널을 연다.
// 패널은 설정 「모양」 카드의 앞 네 줄(글자 크기, 화면 글꼴, 본문 글꼴, 테마)을 같은 함수(settings-ui.js `makeAppearanceRows`)로
// 그대로 보인다(사용자 결정 2026-12-24, #1080). 「절기에 맞춰 바탕색 적용」과 「화면 꺼짐 방지」는 설정에만 둔다. 휴대폰은 아래의 시트(내용만큼의
// 높이), 큰 화면은 창의 폭과 상관없이 글자 단추 아래의 팝오버다(사용자 결정 2026-12-24, #1110: 네 줄이 오른쪽 열을 통째로 차지할 까닭이 없다).
// 팝오버는 북마크 팝오버(ADR-097 §7)와 같은 배치(overlay.js `placePopover`)와 움직임을 쓰고, 본문을 밀지 않는다.
// 열린 다른 오른쪽 패널은 그대로 두고 그 위에 뜬다(`overOthers`). 시트도 팝오버도 뒤의 글을 어둡게 덮지 않아 고르는 동안 바뀐 글을 본다.

/** The 글자 button the open popover was opened from: it hangs under it. @type {HTMLElement | null} */
let typeAnchor = null;

/** Where the popover hangs: the button it was opened from while it is on screen, else the 글자 button shown now (a title row drawn again). */
function typePopoverAnchor() {
  if (typeAnchor && typeAnchor.isConnected && typeAnchor.getClientRects().length > 0) return typeAnchor;
  return /** @type {HTMLElement | null} */ (Array.from(document.querySelectorAll(".title-type-btn")).find((b) => b.getClientRects().length > 0) ?? null);
}

/** @type {ReturnType<import("../types.js").AppOverlay["createOverlay"]> | null} */
let typeOverlay = null;
/** @type {ReturnType<typeof setTimeout> | null} */
let typeCloseTimer = null;

/** 시트의 틀을 처음 열 때 한 번 잇는다. 시트(`index.html`의 `#type-sheet`)가 없으면 null. */
function typeSheetOverlay() {
  if (typeOverlay) return typeOverlay;
  const sheet = document.getElementById("type-sheet");
  const handle = document.getElementById("type-sheet-handle");
  if (!sheet || !window.appOverlay) return null;
  const { createOverlay, attachSheetDrag } = window.appOverlay;
  const overlay = createOverlay({
    panel: sheet,
    closeOnEsc: false,   // app.js의 Esc 차례가 닫는다(`closeTypePanel`)
    // 뒤를 덮지 않는다. 고른 글자 크기와 글꼴로 바뀐 글을 보며 고른다
    modal: false,
    // The large layout opens it as a popover under the 글자 button at every width, over any open right panel (ADR-101 §6)
    sidePanel: { popover: () => true, anchor: typePopoverAnchor, overOthers: true },
    // The 글자 button toggles the popover itself (openTypePanel): its press is not a press outside it
    outsideIgnore: ".title-type-btn",
    ariaExpanded: ".title-type-btn",
    initialFocus: () => document.getElementById("type-sheet-close"),
    // The title row was drawn again while the panel stayed open (the lectionary's row on a layout change): the new button.
    // On a phone the drop-down calendar hides the 글자 button (css, ADR-116 §1), and the keyboard can open it beside the sheet: the month button
    returnFocusFallback: () => typePopoverAnchor() ?? /** @type {HTMLElement | null} */ (document.querySelector("#page-title .cal-picker-trigger")),
    onOpen: () => {
      if (typeCloseTimer) { clearTimeout(typeCloseTimer); typeCloseTimer = null; }
      sheet.classList.remove("type-sheet-closing");
      watchTitleRow(true);
    },
    onClose: () => {
      watchTitleRow(false);
      typeAnchor = null;
    },
    closeTransition: (panel, finalizeHide) => {
      panel.classList.add("type-sheet-closing");
      const done = () => {
        if (typeCloseTimer) { clearTimeout(typeCloseTimer); typeCloseTimer = null; }
        finalizeHide();
        panel.classList.remove("type-sheet-closing");
        panel.style.height = "";
      };
      panel.addEventListener("animationend", done, { once: true });
      typeCloseTimer = setTimeout(done, 500);   // fallback, past the popover's 0.4s fade-out
    },
  });
  typeOverlay = overlay;
  document.getElementById("type-sheet-close")?.addEventListener("click", () => overlay.close());
  if (handle) attachSheetDrag(handle, sheet, { onClose: () => overlay.close(), fitContent: true });
  return overlay;
}

/** Fill the panel's body with the settings card's first four rows (`makeAppearanceRows`). */
function fillTypeBody() {
  const body = document.getElementById("type-sheet-body");
  if (!body) return;
  const { el, clearNode } = window.appHelpers;
  clearNode(body);
  body.appendChild(el("div", { className: "settings-card" }, ...window.appSettings.makeAppearanceRows()));
}

// ── The popover follows its button (ADR-101 §6) ──
// A size or a font chosen in the popover measures the title row again (views.js shortens the chapter name, the lectionary
// its date and hides 「오늘」 with a move, ADR-084 §1), and a layout change draws the lectionary's row again: the 글자 button
// moves or is a new one. The popover stays open and hangs under it again, each frame until the row has settled.
/** How long the popover follows after a change: past the title row's 0.3s move. */
const FOLLOW_MS = 450;
/** @type {number} */
let followUntil = 0;
/** @type {number | null} */
let followFrame = null;
/** @type {MutationObserver | null} */
let titleObserver = null;

function followAnchor() {
  followUntil = performance.now() + FOLLOW_MS;
  if (followFrame !== null) return;
  const step = () => {
    followFrame = null;
    if (!typeOverlay?.isOpen) return;
    typeOverlay.relayout();   // the same mode: hangs it under its anchor again (overlay.js `placePopover`)
    if (performance.now() < followUntil) followFrame = requestAnimationFrame(step);
  };
  followFrame = requestAnimationFrame(step);
}

/** Watch the title row while the popover is open: a row drawn again moves the button. @param {boolean} on */
function watchTitleRow(on) {
  if (!on) {
    titleObserver?.disconnect();
    if (followFrame !== null) { cancelAnimationFrame(followFrame); followFrame = null; }
    return;
  }
  const row = document.getElementById("page-title");
  if (!row || typeof MutationObserver !== "function") return;
  titleObserver ??= new MutationObserver(followAnchor);
  titleObserver.observe(row, { childList: true, subtree: true });
}

window.addEventListener("font-size:change", () => { if (typeOverlay?.isOpen) followAnchor(); });
window.addEventListener("resize", () => { if (typeOverlay?.isOpen) followAnchor(); });

/** @param {HTMLButtonElement} opener */
function openTypePanel(opener) {
  const overlay = typeSheetOverlay();
  if (!overlay) return;
  if (overlay.isOpen) { overlay.close(); return; }
  // On the large layout it does not open with the chapter picker: both hang from the title row, and the picker would cover
  // it. The picker takes no press outside it as a close (views.js), so this one closes it (ADR-101 §6).
  if (window.appHelpers.isLargeLayout()) window.closeChapterPopover?.();
  typeAnchor = opener;
  fillTypeBody();
  overlay.open(opener);
}

/**
 * Close the open panel through its controller (focus goes back to the 글자 button). False when it is not open. app.js's
 * Escape order calls it.
 * @returns {boolean}
 */
function closeTypePanel() {
  if (!typeOverlay?.isOpen) return false;
  typeOverlay.close();
  return true;
}
window.closeTypePanel = closeTypePanel;
window.typePopoverOpen = () => !!typeOverlay?.isOpen && typeOverlay.sideMode === "popover";

// Focus moving into the top bar (the search field from 「/」 or 「?」, the tabs, the profile button) closes the popover and
// leaves focus there: the search helper and the profile menu drop below the bar where the popover hangs, and it would
// cover them (it stands over the right panels, level with the bar). The title row (#page-title, inside #app-header too) is
// not the top bar: the 글자 button itself takes focus there when pressed.
for (const id of ["header-nav", "header-actions"]) {
  document.getElementById(id)?.addEventListener("focusin", () => {
    if (window.typePopoverOpen?.()) typeOverlay?.close({ fromOutside: true });
  });
}

// A size that changed while the panel is open (another device's, through sync) or a font that finished loading shows in
// its rows, in place: the size row's cell and buttons, a font's select and its note. Nothing is drawn again, so
// focus and an open list stay where they are.
window.addEventListener("font-size:change", () => {
  if (!typeOverlay?.isOpen) return;
  const sheet = document.getElementById("type-sheet");
  if (!sheet) return;
  const size = sheet.querySelector(".settings-size-group")?.closest(".settings-row");
  if (size) window.appSettings.updateFontSizeRow(size);
  for (const select of sheet.querySelectorAll("select[data-font-role]")) {
    if (!(select instanceof HTMLSelectElement)) continue;
    const role = /** @type {import("../types.js").FontRole} */ (select.dataset.fontRole);
    const chosen = window.appStorage.loadFontChoice(role);
    if (select.value !== chosen.id) select.value = chosen.id;
    const note = document.getElementById(select.getAttribute("aria-describedby") ?? "");
    if (note) {
      const text = offlineNoteFor(role, chosen);
      note.textContent = text ?? "";
      note.hidden = !text;
    }
  }
});

// A theme from another device while the panel is open: its row marks it, in place.
window.addEventListener("theme:change", () => {
  if (!typeOverlay?.isOpen) return;
  const row = document.querySelector("#type-sheet .settings-theme-group")?.closest(".settings-row");
  if (row) window.appSettings.updateThemeRow(row);
});

/**
 * The 글자 button at the title row's end, before the bookmark list button (ADR-101 §6): a small and a large 「가」.
 * @returns {HTMLButtonElement}
 */
function buildTypeButton() {
  const { el } = window.appHelpers;
  const btn = /** @type {HTMLButtonElement} */ (el("button", {
    type: "button",
    className: "title-type-btn",
    "aria-label": "글자",
    "aria-haspopup": "dialog",
    "aria-controls": "type-sheet",
    "aria-expanded": typeOverlay?.isOpen ? "true" : "false",
  }, el("span", { className: "title-type-glyph", "aria-hidden": "true" },
    el("span", { className: "title-type-small" }, "가"), el("span", { className: "title-type-large" }, "가"))));
  btn.addEventListener("click", () => openTypePanel(btn));
  return btn;
}

export { buildTypeButton, closeTypePanel };
