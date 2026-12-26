// @ts-check
"use strict";

// 앱의 새 주소를 알리는 대화상자(ADR-113). 데이터의 `moved_to`가 켜고 끈다(data-fetch.js가 `window.appMovedTo`에 적는다).
// 2.4.x에만 둔다. dev를 release/3.0에 합칠 때 이 파일과 부르는 곳(app.js, settings-ui.js, install.js, routing.js, drive-sync.js),
// 이 안내만 쓰는 동기화의 판단(drive-sync.js의 `hasSynced`와 `_changedAt`, sync/state-machine.js의 `uploadedAll`),
// install.js의 `getIOSMajor` 내보내기, data-fetch.js의 `moved_to`, sw.js와 types.d.ts의 줄, index.html의 `#move-modal`과 `<script>`, CSS, 시험을 뺀다(ADR-113 §6).

/** @typedef {import("../types.js").SyncState} SyncState */

import { getIOSMajor, install } from "./install.js";

const { _$, SHEET_INERT_SELECTORS } = window.appHelpers;

// ── BEGIN MOVE_NOTICE ──
// Exercised by tests/unit/move-notice.test.js.
const MOVE_NOTICE_KEY = "bible-move-notice-at";   // when the notice was last closed (ms). This device only.
const MOVE_NOTICE_AGAIN_MS = 7 * 24 * 60 * 60 * 1000;
const MOVE_NOTICE_DELAY_MS = 1500;
const MOVE_NOTICE_LATE_MS = 10_000;   // an answer later than this finds the user reading: leave it to the next start
const MOVE_NOTICE_SYNC_WAIT_MS = 4000;
const MOVE_NOTICE_SYNC_LOOK_MS = 250;

/** @returns {boolean} the notice is on: the app has a new address and this is not it */
function active() {
  return !!window.appMovedTo;
}

/**
 * Whether the notice may open by itself: never closed here, closed at least 7 days ago, or closed at a time still to
 * come (the device's clock went back).
 * @param {number} now
 * @param {string | null} stored  the saved time of the last close
 * @returns {boolean}
 */
function moveNoticeDue(now, stored) {
  const at = Number(stored);
  return stored === null || !Number.isFinite(at) || now < at || now - at >= MOVE_NOTICE_AGAIN_MS;
}

/**
 * Which text and buttons to show. "connect": sync is off, or its sign-in has ended. Judged by the switch and not by the
 * token, which is still on its way when the page has just come back from Google. "connected": what is on this device is
 * on Drive too, as an upload finished on this page. "pending": connected, with nothing known to be uploaded yet (the
 * first sync still runs, or keeps failing), so the notice does not promise that it carries over.
 * @param {boolean} syncOn
 * @param {SyncState | undefined} status
 * @param {boolean} synced  a sync that uploads finished since this page loaded
 * @returns {"connected" | "pending" | "connect"}
 */
function moveNoticeKind(syncOn, status, synced) {
  if (!syncOn || status === "NEEDS_CONSENT" || status === "ERROR") return "connect";
  return synced ? "connected" : "pending";
}

/**
 * Where the notice's links lead. iOS opens a link to another site from a Home Screen app in a browser view inside the
 * app, whose share menu cannot add to the Home Screen; `x-safari-https:` opens Safari from iOS 17 (undocumented, the
 * same as install.js `externalBrowserUrl`).
 * @param {string} web  the link in index.html
 * @param {boolean} standalone  this is the Home Screen app
 * @param {number} iosMajor  0: not iOS
 * @returns {string}
 */
function newAddressUrl(web, standalone, iosMajor) {
  if (!standalone || !iosMajor) return web;
  if (iosMajor >= 17) return web.replace(/^https:/, "x-safari-https:");
  // Stuck in that view, which cannot install: leave out the mark that opens 3.0's install guide on the first visit.
  return web.replace(/\?from=bible$/, "");
}

/** @returns {string | null} */
function lastClosed() {
  try { return localStorage.getItem(MOVE_NOTICE_KEY); } catch { return null; }
}

/** @returns {boolean} this device can remember that the notice was closed; if not, it would open at every start */
function canRemember() {
  try {
    const before = localStorage.getItem(MOVE_NOTICE_KEY);
    localStorage.setItem(MOVE_NOTICE_KEY, before ?? String(Date.now()));   // as long as the value a close writes
    if (before === null) localStorage.removeItem(MOVE_NOTICE_KEY);
    return true;
  } catch {
    return false;
  }
}

/** Open the notice by itself, once per page load (ADR-113 §3). Called by the app.js bootstrap. */
function maybeShow() {
  const began = Date.now();
  setTimeout(async () => {
    try { await window.loadVersion?.(); } catch { return; }
    if (Date.now() - began > MOVE_NOTICE_LATE_MS) return;
    // The first sync usually ends within seconds: wait, so the text does not change right after the notice opens.
    const until = Date.now() + MOVE_NOTICE_SYNC_WAIT_MS;
    while (active() && currentKind() === "pending" && Date.now() < until) {
      await new Promise((resolve) => { setTimeout(() => resolve(undefined), MOVE_NOTICE_SYNC_LOOK_MS); });
    }
    if (!active() || !moveNoticeDue(Date.now(), lastClosed())) return;
    if (navigator.onLine === false || document.visibilityState !== "visible") return;
    if (window.tabHistory?.reopenedForUpdate() || window.install?.detectPlatform() === "in-app") return;
    // The update dialog comes first. Judge again a moment after it closes: its 「업데이트」 reloads the page.
    if (document.getElementById("update-modal")?.hidden === false) {
      window.appOverlay.whenNoOverlayOpen(maybeShow);
      return;
    }
    // `userBusy` leaves out the player sheet, which opening a window that blocks the app would close.
    if (window.userBusy?.() || window.appOverlay.anyOverlayShown() || !canRemember()) return;
    // A search still running may jump to a chapter by itself (a verse reference), which would close the notice unread.
    if (document.querySelector(".search-view-results > .loading")) return;
    open();
  }, MOVE_NOTICE_DELAY_MS);
}
// ── END MOVE_NOTICE ──

const $modal = _$("move-modal");
const $data = _$("move-modal-data");

const DATA_TEXT = {
  connected: "같은 Google 계정으로 로그인하면 북마크와 기록이 이어집니다.",
  pending: "북마크와 기록을 옮기려면 동기화가 필요합니다.",
  connect: "북마크와 기록을 옮기려면 동기화가 필요합니다.",
};

// The connect button closes the notice without counting it as closed, and forgets an earlier close: back from Google, it
// opens again and leads on to the new address (ADR-113 §3).
let connecting = false;

const overlay = window.appOverlay.createOverlay({
  panel: $modal,
  scrim: _$("move-scrim"),
  inertSelectors: `${SHEET_INERT_SELECTORS}, #bm-select-bar, #notice-stack`,
  // The title, like the update dialog. Escape goes through the coordinator in app.js.
  initialFocus: () => _$("move-modal-title"),
  // Here and not in each button's handler: a route change (Android's back) closes the window too.
  onClose: () => {
    if (connecting) return;
    try { localStorage.setItem(MOVE_NOTICE_KEY, String(Date.now())); } catch { /* it opens again at the next start */ }
  },
});

/** @returns {boolean} the sync switch */
function syncSwitchOn() {
  try { return localStorage.getItem("bible-drive-sync") === "1"; } catch { return false; /* no storage: nothing is synced */ }
}

// The switch has been on since this page loaded. signIn() turns it on before it leaves for Google, so a page the user
// comes back to without signing in (the back button) has it on with a sync that never started ("DISABLED"). Only a page
// that loaded with the switch on is still getting its token in that state.
let onSinceLoad = syncSwitchOn();

/** @returns {"connected" | "pending" | "connect"} for the sync as it is now */
function currentKind() {
  const syncOn = syncSwitchOn();
  if (!syncOn) onSinceLoad = false;
  const status = window.driveSync?.getStatus();
  // Held: the account could not be settled, so this page syncs nothing more while its state stays "IDLE".
  const held = window.driveSync?.isHeld() ?? false;
  return moveNoticeKind(syncOn && !held && (onSinceLoad || status !== "DISABLED"), status, window.driveSync?.hasSynced() ?? false);
}

/** Set the text and the buttons for the sync as it is now. drive-sync.js calls it when the sync state changes, too. */
function refresh() {
  const kind = currentKind();
  const focused = document.activeElement;
  $modal.dataset.kind = kind;
  // A status region: written only when it changes, or every sync would have a screen reader read it again.
  if ($data.textContent !== DATA_TEXT[kind]) $data.textContent = DATA_TEXT[kind];
  _$("move-modal-later").hidden = kind === "connect";
  _$("move-modal-connect").hidden = kind !== "connect";
  // The focused button may be the one just hidden: keep the focus in the open window.
  if (overlay.isOpen && focused instanceof HTMLElement && focused.hidden && $modal.contains(focused)) _$("move-modal-title").focus();
}

function open() {
  refresh();
  connecting = false;
  overlay.open();
}

/** @returns {boolean} */
function isOpen() {
  return overlay.isOpen;
}

/** @returns {boolean} whether the notice was open */
function close() {
  if (!overlay.isOpen) return false;
  overlay.close();
  return true;
}

for (const id of ["move-modal-link", "move-modal-open"]) {
  const link = /** @type {HTMLAnchorElement} */ (_$(id));
  const web = link.getAttribute("href") ?? "";
  const url = newAddressUrl(web, install.isStandalone(), getIOSMajor());
  if (url.startsWith("https:")) { link.href = url; continue; }
  // At the tap, not in `href`: a long press copies the link, and the Safari form opens nowhere else.
  link.addEventListener("click", (e) => { e.preventDefault(); location.href = url; });
}
for (const id of ["move-modal-close", "move-scrim", "move-modal-later", "move-modal-link", "move-modal-open"]) {
  _$(id).addEventListener("click", close);
}
_$("move-modal-connect").addEventListener("click", () => {
  connecting = true;
  close();
  try { localStorage.removeItem(MOVE_NOTICE_KEY); } catch { /* no storage: signing in needs it as well */ }
  window.driveSync?.signIn();
});

window.moveNotice = { active, open, close, isOpen, refresh, maybeShow };

export { active, open, close, isOpen, refresh, maybeShow };
