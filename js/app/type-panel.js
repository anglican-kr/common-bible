// @ts-check
"use strict";

import { fontList, offlineNoteFor, chooseFont } from "./fonts.js";

// 글자 단추와 글자 패널(ADR-101 §6). 장 화면과 전례독서의 제목 줄에 글자 단추(작은 「가」와 큰 「가」)를 두고, 누르면 글자 크기, 본문
// 글꼴, 테마를 고르는 패널을 연다. 화면 글꼴은 설정의 「모양」에서만 고른다. 휴대폰은 아래의 시트, 큰 화면은 떠 있는 오른쪽 패널이고
// (ADR-097 §3), 둘 다 뒤의 글을 어둡게 덮지 않아 고르는 동안 바뀐 글을 본다. 글자 크기와 테마의 줄은 설정과 같은 줄이다
// (settings-ui.js `makeFontSizeRow`, `makeThemeRow`). 본문 글꼴은 열두 가지를 모두 시스템 글꼴, 명조, 고딕의 묶음으로 보인다(사용자 결정
// 2026-12-23).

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

/**
 * The 본문 글꼴 choices: 시스템 글꼴, then the 명조 and the 고딕 groups, as radio buttons of one group (the arrow keys go
 * through all of them). The offline note stands under the list while the chosen font has one.
 * @returns {HTMLElement}
 */
function buildBodyFontChoices() {
  const { el } = window.appHelpers;
  const chosen = window.appStorage.loadFontChoice("body");
  const list = fontList("body");
  const box = el("fieldset", { className: "type-fonts" });
  box.appendChild(el("legend", { className: "type-section-h" }, "본문 글꼴"));
  const note = el("p", { className: "type-font-note", id: "type-font-note", "aria-live": "polite" });
  const showNote = () => {
    const text = offlineNoteFor("body", window.appStorage.loadFontChoice("body"));
    note.textContent = text ?? "";
    note.hidden = !text;
  };
  /** @param {import("../types.js").FontChoice} f */
  const option = (f) => {
    const input = /** @type {HTMLInputElement} */ (el("input", { type: "radio", name: "type-body-font", value: f.id, className: "type-font-input" }));
    input.checked = f.id === chosen.id;
    input.addEventListener("change", () => {
      if (!input.checked) return;
      chooseFont("body", f.id).then(showNote);
      showNote();
      window.announce?.(`본문 글꼴 ${f.name}`);
    });
    return el("label", { className: "type-font" }, input, el("span", { className: "type-font-name" }, f.name));
  };
  const system = list.find((f) => f.group === "system");
  if (system) box.appendChild(el("div", { className: "type-font-grid" }, option(system)));
  for (const [group, label] of /** @type {const} */ ([["serif", "명조"], ["sans", "고딕"]])) {
    const set = el("fieldset", { className: "type-font-set" });
    set.appendChild(el("legend", { className: "type-font-group" }, label));
    set.appendChild(el("div", { className: "type-font-grid" }, ...list.filter((f) => f.group === group).map(option)));
    box.appendChild(set);
  }
  box.appendChild(note);
  showNote();
  return box;
}

/** Fill the panel's body. A press on the size or theme row draws it again, focus staying on the same button. */
function fillTypeBody() {
  const body = document.getElementById("type-sheet-body");
  if (!body) return;
  const { el, clearNode } = window.appHelpers;
  const rerender = () => {
    const active = document.activeElement;
    const key = active instanceof HTMLElement && body.contains(active) ? (active.getAttribute("aria-label") ?? active.textContent) : null;
    fillTypeBody();
    if (key === null) return;
    const again = [...body.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === key);
    const target = again && !again.disabled ? again : again?.parentElement?.querySelector("button:not(:disabled)");
    if (target instanceof HTMLElement) target.focus();
  };
  clearNode(body);
  const card = el("div", { className: "settings-card type-card" });
  card.appendChild(window.appSettings.makeFontSizeRow(rerender));
  card.appendChild(window.appSettings.makeThemeRow(rerender));
  body.appendChild(card);
  body.appendChild(buildBodyFontChoices());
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

// A font that changed while the panel is open (another device's, through sync) shows as the checked one, and its note.
window.addEventListener("font-size:change", () => {
  if (!typeOverlay?.isOpen) return;
  const id = window.appStorage.loadFontChoice("body").id;
  for (const input of document.querySelectorAll("#type-sheet input[name=type-body-font]")) {
    if (input instanceof HTMLInputElement) input.checked = input.value === id;
  }
  const note = document.getElementById("type-font-note");
  if (note) {
    const text = offlineNoteFor("body", window.appStorage.loadFontChoice("body"));
    note.textContent = text ?? "";
    note.hidden = !text;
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
