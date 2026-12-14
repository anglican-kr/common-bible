// @ts-check
"use strict";

// ── Account data: the merge question and the notice after a reload (ADR-080 §2, §3) ──
// askMerge: the first sign-in on a device whose data may be another account's asks whether to merge it into the signed-in
// account (state-machine.js _decideAccount, through drive-sync.js). 「합치지 않기」 deletes this device's data, so only its
// own button answers "discard": every other close (나중에, Escape, the scrim, a route change) answers null and the
// session waits (구현 계획 해석 4). noticeAfterReload: after a switch or a discard the machine reloads the page and leaves
// the notice in sessionStorage; app.js calls this once sync has started.
// The dialog follows #drive-disconnect-modal (index.html, bookmark.js): the overlay controller traps focus inside while it
// is open and gives it back to what had it on close.

window.appAccountUi = (() => {
  const { createOverlay } = window.appOverlay;

  // sessionStorage, written by state-machine.js (_reload) and drive-sync.js (initDriveSync) right before a reload.
  const NOTICE_KEY = "bible-account-notice";
  // 화면 글은 pending-decisions 3-22의 권고안이다.
  /** @type {Record<string, string>} */
  const NOTICES = {
    switched: "계정을 바꿨습니다. 앞 계정의 데이터는 그 계정으로 로그인하면 다시 보입니다.",
    discarded: "계정의 데이터로 바꿨습니다.",
  };

  const $ = (/** @type {string} */ id) => /** @type {HTMLElement} */ (document.getElementById(id));
  const $scrim = $("account-merge-scrim");
  const $modal = $("account-merge-modal");
  const $body = $("account-merge-body");
  const $merge = $("account-merge-yes");
  const $discard = $("account-merge-no");
  const $later = $("account-merge-later");

  /** @typedef {"merge" | "discard" | null} MergeAnswer */
  /** @type {((answer: MergeAnswer) => void) | null} */
  let _settle = null;
  /** @type {Promise<MergeAnswer> | null} */
  let _pending = null;

  /** @returns {((answer: MergeAnswer) => void) | null} the open question's resolver, taken so it answers once */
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
    // The least destructive choice: both answers change the data.
    initialFocus: () => $later,
    // A close no answer button made (Escape, the scrim, 나중에, closeAllOverlays on a route change): null, never "discard".
    onClose: () => { takeSettle()?.(null); },
  });

  /** @param {MergeAnswer} value */
  function answer(value) {
    const settle = takeSettle();   // first, so the onClose below finds nothing left to answer
    overlay.close();
    settle?.(value);
  }

  $merge.addEventListener("click", () => answer("merge"));
  $discard.addEventListener("click", () => answer("discard"));
  $later.addEventListener("click", () => answer(null));
  $scrim.addEventListener("click", () => answer(null));

  /** @param {string | null | undefined} email */
  function bodyText(email) {
    const account = email ? `${email} 계정에` : "로그인한 계정에";
    return `이 기기의 북마크, 설정, 읽기 기록을 ${account} 합칩니다. 합치지 않으면 이 기기의 데이터를 지우고 계정의 데이터를 받습니다. ` +
      "마지막 동기화 뒤 이 기기에서만 바꾼 것은 사라집니다.";
  }

  /**
   * Asks whether to merge this device's data into the signed-in account. A second call while it is open gets the same answer.
   * @param {{ email?: string | null }} [opts] the account's email, from its token's userinfo
   * @returns {Promise<MergeAnswer>}
   */
  function askMerge({ email = null } = {}) {
    if (_pending) return _pending;
    $body.textContent = bodyText(email);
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
    if (Object.hasOwn(NOTICES, value)) window._showSyncSnackbar?.(NOTICES[value]);
  }

  return { askMerge, noticeAfterReload };
})();

// ESM module marker (ADR-019). No runtime effect; signals TypeScript that
// this file is module-scoped, isolating function/typedef names.
export {};
