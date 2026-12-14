// @ts-check
"use strict";

// ── Another account: the question and the notice after a reload (ADR-082 §3) ──
// askSwitch: a sign-in with an account other than the one this device remembers asks once whether to replace this
// device's data with that account's (state-machine.js _decideAccount, through drive-sync.js). 「바꾸기」 deletes this
// device's data, so only its own button answers "switch": every other close (취소, Escape, the scrim, a route change)
// answers null and the machine discards that sign-in. noticeAfterReload: after the replacement the machine reloads the
// page and leaves the notice in sessionStorage; app.js calls this once sync has started.
// The dialog follows #drive-disconnect-modal (index.html, bookmark.js): the overlay controller traps focus inside while it
// is open and gives it back to what had it on close.
// 화면 글은 pending-decisions 3-29의 권고안(①)이다. 사용자가 고르기 전이다.

window.appAccountUi = (() => {
  const { createOverlay } = window.appOverlay;

  // sessionStorage, written by state-machine.js (_reload) right before a reload.
  const NOTICE_KEY = "bible-account-notice";

  const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
  const $scrim = $("account-switch-scrim");
  const $modal = $("account-switch-modal");
  const $body = $("account-switch-body");
  const $switch = $("account-switch-yes");
  const $cancel = $("account-switch-cancel");

  /** @typedef {"switch" | null} SwitchAnswer */
  /** @type {((answer: SwitchAnswer) => void) | null} */
  let _settle = null;
  /** @type {Promise<SwitchAnswer> | null} */
  let _pending = null;

  /** @returns {((answer: SwitchAnswer) => void) | null} the open question's resolver, taken so it answers once */
  function takeSettle() {
    const settle = _settle;
    _settle = null;
    _pending = null;
    return settle;
  }

  const overlay = createOverlay({
    panel: $modal,
    scrim: $scrim,
    closeOnEsc: true,
    // The choice that keeps the data.
    initialFocus: () => $cancel,
    // A close no answer button made (Escape, closeAllOverlays on a route change): null, never "switch".
    onClose: () => { takeSettle()?.(null); },
  });

  /** @param {SwitchAnswer} value */
  function answer(value) {
    const settle = takeSettle();   // first, so the onClose below finds nothing left to answer
    overlay.close();
    settle?.(value);
  }

  $switch.addEventListener("click", () => answer("switch"));
  $cancel.addEventListener("click", () => answer(null));
  $scrim.addEventListener("click", () => answer(null));

  /** @param {string | null | undefined} email @param {string} unknown */
  const accountName = (email, unknown) => (email ? `${email} 계정` : unknown);

  /** @param {string | null | undefined} fromEmail @param {string | null | undefined} toEmail */
  function bodyText(fromEmail, toEmail) {
    const from = accountName(fromEmail, "이 기기의 계정");
    const to = accountName(toEmail, "로그인한 계정");
    return `이 기기의 북마크, 설정, 읽기 기록은 ${from}의 것입니다. 바꾸면 이 기기의 데이터를 지우고 ${to}의 데이터를 받습니다. ` +
      `${from}에 동기화한 것은 그 계정에 남지만, 마지막 동기화 뒤 이 기기에서만 바꾼 것은 사라집니다.`;
  }

  /**
   * Asks whether to replace this device's data with the signed-in account's. A second call while it is open gets the
   * same answer.
   * @param {{ fromEmail?: string | null, toEmail?: string | null }} [args] the remembered account's email and the
   *   signed-in one's (its token's userinfo); null when unknown
   * @returns {Promise<SwitchAnswer>}
   */
  function askSwitch({ fromEmail = null, toEmail = null } = {}) {
    if (_pending) return _pending;
    $body.textContent = bodyText(fromEmail, toEmail);
    _pending = new Promise((resolve) => { _settle = resolve; });
    const pending = _pending;
    overlay.open();
    return pending;
  }

  function noticeAfterReload() {
    /** @type {string | null} */
    let value;
    try {
      value = sessionStorage.getItem(NOTICE_KEY);
      if (value === null) return;
      sessionStorage.removeItem(NOTICE_KEY);
    } catch { return; }
    if (value !== "switched") return;
    // The account the data was replaced with is the one remembered now.
    const email = window.syncAccounts?.read().email || null;
    window._showSyncSnackbar?.(`${accountName(email, "로그인한 계정")}의 데이터로 바꿨습니다.`);
  }

  return { askSwitch, noticeAfterReload };
})();

// ESM module marker (ADR-019). No runtime effect; signals TypeScript that
// this file is module-scoped, isolating function/typedef names.
export {};
