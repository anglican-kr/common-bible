// @ts-check
"use strict";

import { offlineNoteFor } from "./fonts.js";

// 글자 단추와 글자 패널(ADR-101 §6). 장 화면과 전례독서의 제목 줄에 글자 단추(작은 「가」와 큰 「가」)를 두고, 누르면 글자 패널을 연다.
// 패널은 설정 「모양」 카드의 앞 네 줄(글자 크기, 화면 글꼴, 본문 글꼴, 테마)을 같은 함수(settings-ui.js `makeAppearanceRows`)로
// 그대로 보인다(사용자 결정 2026-12-24, #1080). 「절기에 맞춰 바탕색 적용」과 「화면 꺼짐 방지」는 설정에만 둔다. 휴대폰은 아래의 시트(내용만큼의
// 높이), 큰 화면은 떠 있는 오른쪽 패널이고(ADR-097 §3), 둘 다 뒤의 글을 어둡게 덮지 않아 고르는 동안 바뀐 글을 본다.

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
    sidePanel: { cover: false },
    ariaExpanded: ".title-type-btn",
    initialFocus: () => document.getElementById("type-sheet-close"),
    // The title row was drawn again while the panel stayed open (the lectionary's row on a layout change): the new button
    returnFocusFallback: () => /** @type {HTMLElement | null} */ (Array.from(document.querySelectorAll(".title-type-btn")).find((b) => b.getClientRects().length > 0) ?? null),
    onOpen: () => {
      if (typeCloseTimer) { clearTimeout(typeCloseTimer); typeCloseTimer = null; }
      sheet.classList.remove("type-sheet-closing");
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
      typeCloseTimer = setTimeout(done, 500);   // fallback, past the large layout's 0.4s slide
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
  body.appendChild(el("div", { className: "settings-card type-card" }, ...window.appSettings.makeAppearanceRows(redrawTypeBody)));
}

/**
 * Draw the rows again (a press on the size or theme row, a size from another device). Focus goes back to the control at
 * the same place: the same button, or its neighbour when it became disabled (「가+」 at the largest size).
 */
function redrawTypeBody() {
  const body = document.getElementById("type-sheet-body");
  if (!body) return;
  const controls = () => [...body.querySelectorAll("button, select")];
  const active = document.activeElement;
  const at = active instanceof HTMLElement ? controls().indexOf(active) : -1;
  fillTypeBody();
  if (at < 0) return;
  const again = /** @type {HTMLButtonElement | HTMLSelectElement | undefined} */ (controls()[at]);
  const target = again && !again.disabled ? again : again?.parentElement?.querySelector("button:not(:disabled)");
  if (target instanceof HTMLElement) target.focus();
}

/** @param {HTMLButtonElement} opener */
function openTypePanel(opener) {
  const overlay = typeSheetOverlay();
  if (!overlay) return;
  if (overlay.isOpen) { overlay.close(); return; }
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

// A size or a font that changed while the panel is open (another device's, through sync, or a font that finished loading)
// shows in its rows. A font only sets the select and its note, so a select the user is in keeps focus; a size draws the
// rows again (its buttons' disabled states follow it).
window.addEventListener("font-size:change", () => {
  if (!typeOverlay?.isOpen) return;
  const sheet = document.getElementById("type-sheet");
  if (!sheet) return;
  const size = sheet.querySelector(".settings-size-value");
  if (size && size.textContent !== `${window.appStorage.loadFontSize()}pt`) { redrawTypeBody(); return; }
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
