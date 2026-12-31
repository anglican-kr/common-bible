// @ts-check
"use strict";

// 앱의 새 주소를 알리는 대화상자(ADR-113). 데이터의 `moved_to`가 켜고 끈다(data-fetch.js가 `window.appMovedTo`에 적는다).
// 데이터의 `closes_on`에 적은 날부터는 닫을 수 없다(§7, `window.appClosesAt`).
// 2.4.x에만 둔다. dev를 release/3.0에 합칠 때 이 파일과 부르는 곳(app.js, settings-ui.js, install.js, reading-progress.js, drive-sync.js),
// 이 안내만 쓰는 동기화의 판단(drive-sync.js의 `hasSynced`, `uploadFailing`, `_changedAt`, sync/state-machine.js의 `uploadedAll`과 `refusedInARow`),
// install.js의 `getIOSMajor` 내보내기, overlay.js의 `stays`와 `exceptStaying`, data-fetch.js의 `moved_to`와 `closes_on`, sw.js와 types.d.ts의 줄, index.html의 `#move-modal`과 `<script>`, CSS, 시험을 뺀다(ADR-113 §6).

/** @typedef {import("../types.js").SyncState} SyncState */

import { exportBookmarks } from "./bookmark-menu.js";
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
const MOVE_NOTICE_ANSWER_MS = 5000;   // the server's answer before the notice locks; later than this the user is reading
const KOREA_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** @returns {boolean} the notice is on: the app has a new address and this is not it */
function active() {
  return !!window.appMovedTo;
}

/** @param {number} now @returns {boolean} the old address is closed: the notice can no longer be closed (ADR-113 §7) */
function closed(now) {
  return active() && typeof window.appClosesAt === "number" && now >= window.appClosesAt;
}

/**
 * The line that says beforehand when the old address closes, by the date in Korea; "" once it has, or with no date set.
 * @param {number} now
 * @param {number | null | undefined} closesAt
 * @returns {string}
 */
function closingLine(now, closesAt) {
  if (typeof closesAt !== "number" || now >= closesAt) return "";
  const day = new Date(closesAt + KOREA_MS);
  return `${day.getUTCMonth() + 1}월 ${day.getUTCDate()}일부터는 새 주소에서만 쓸 수 있습니다.`;
}

/** @param {number} now @param {number | null | undefined} closesAt @returns {boolean} the old address closes within a week, or has closed */
function lastWeek(now, closesAt) {
  return typeof closesAt === "number" && now >= closesAt - 7 * DAY_MS;
}

/**
 * Whether the notice may open by itself: never closed here, closed at least 7 days ago, or closed at a time still to
 * come (the device's clock went back). In the last week before the old address closes, once a day by the date in Korea
 * (ADR-113 §7).
 * @param {number} now
 * @param {string | null} stored  the saved time of the last close
 * @param {number | null | undefined} closesAt
 * @returns {boolean}
 */
function moveNoticeDue(now, stored, closesAt) {
  const at = Number(stored);
  if (stored === null || !Number.isFinite(at) || now < at) return true;
  /** @param {number} ms */
  const day = (ms) => Math.floor((ms + KOREA_MS) / DAY_MS);
  return lastWeek(now, closesAt) ? day(now) !== day(at) : now - at >= MOVE_NOTICE_AGAIN_MS;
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

/**
 * Whether the server answers right now. The browser may say it is online on a network that lets nothing through, and the
 * service worker then hands out its stored copies; it leaves a HEAD request alone (sw.js), so this one cannot be answered
 * from a cache.
 * @returns {Promise<boolean>}
 */
async function serverAnswers() {
  if (navigator.onLine === false) return false;
  try {
    return (await fetch("/version.json", { method: "HEAD", cache: "no-store" })).ok;
  } catch {
    return false;
  }
}

/** Whether the server answers, asked twice: a network just waking up may fail once. @returns {Promise<boolean>} */
async function serverAnswersSoon() {
  if (await serverAnswers()) return true;
  await new Promise((resolve) => { setTimeout(() => resolve(undefined), MOVE_NOTICE_DELAY_MS); });
  return serverAnswers();
}

/**
 * The old address is closed: open the notice so that it cannot be closed (ADR-113 §7). Not without a connection, when
 * there is nowhere to go and the stored chapters still open, and not over something being heard or another window. The day
 * is read again first: it may have been put off since this page loaded.
 */
async function lock() {
  const away = () => document.visibilityState !== "visible" || window.getCurrentAudio?.()?.paused === false;
  if (away()) return;
  const asked = Date.now();
  if (!(await serverAnswersSoon()) || !(await window.rereadMove?.())) return;
  if (!closed(Date.now()) || Date.now() - asked > MOVE_NOTICE_ANSWER_MS || away()) return;
  // The start and a return may both have asked: queued behind the other's notice, this one would lock again right after
  // `unlockOnReturn` gave the chapters back.
  if (window.moveNotice?.locked()) return;
  // The update dialog among them: its 「업데이트」 brings the page back anew, and the notice with it.
  if (window.appOverlay.anyOverlayOpen()) {
    window.appOverlay.whenNoOverlayOpen(maybeShow);
    return;
  }
  open(true);
}

/**
 * The app is shown again. A Home Screen app can stay loaded for days, so the closing day may have come meanwhile, or the
 * connection back. A notice left open since before that day can still be closed; lock() then asks again once it is.
 */
async function lockOnReturn() {
  if (document.visibilityState === "visible" && closed(Date.now())) await lock();
}

// Bumped each time the app is shown or hidden: an answer asked for before that no longer counts.
let returnSeq = 0;

/**
 * The app is shown again with the notice that cannot be closed still open. Without a connection there is nowhere to go, so
 * the stored chapters are given back (ADR-113 §7); the next return with a connection locks again. The same when the day was
 * put off meanwhile. A network just waking up may fail once, so ask twice; no answer in time is no connection.
 */
async function unlockOnReturn() {
  const seq = ++returnSeq;
  if (document.visibilityState !== "visible") return;
  /** @param {number} ms @returns {Promise<boolean>} */
  const wait = (ms) => new Promise((resolve) => { setTimeout(() => resolve(false), ms); });
  const answers = () => Promise.race([serverAnswers(), wait(MOVE_NOTICE_ANSWER_MS)]);
  if (navigator.onLine !== false && (await answers() || (await wait(MOVE_NOTICE_DELAY_MS), await answers()))) {
    await window.rereadMove?.();
    if (closed(Date.now())) return;
  }
  if (seq === returnSeq && document.visibilityState === "visible") unlock();
}

/** A sync usually ends within seconds: wait for it, so the text does not change right after the notice opens. */
async function waitForSync() {
  const until = Date.now() + MOVE_NOTICE_SYNC_WAIT_MS;
  while (active() && currentKind() === "pending" && Date.now() < until) {
    await new Promise((resolve) => { setTimeout(() => resolve(undefined), MOVE_NOTICE_SYNC_LOOK_MS); });
  }
}

/** Open the notice that can be closed, if it is due and nothing is in its way (ADR-113 §3). */
function showIfDue() {
  if (!active() || !moveNoticeDue(Date.now(), lastClosed(), window.appClosesAt)) return;
  if (navigator.onLine === false || document.visibilityState !== "visible") return;
  if (window.install?.detectPlatform() === "in-app") return;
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
}

// When the app was last shown again (ms); 0: not since this page loaded. maybeShow() reads it.
let shownAgainAt = 0;

/**
 * The app is shown again in the last week before the old address closes. A Home Screen app can stay loaded for days, so
 * once a day would not hold with the start alone (ADR-113 §7). The day is read again first, as it may have been put off,
 * or set only after this page loaded: with no day known, ask as if this were the last week.
 * @param {boolean} isOpen  the notice is open already
 */
async function remindOnReturn(isOpen) {
  if (document.visibilityState !== "visible") return;
  const asked = Date.now();
  shownAgainAt = asked;
  /** @param {number | null | undefined} closesAt */
  const wanted = (closesAt) => {
    const now = Date.now();
    return document.visibilityState === "visible" && active() && !closed(now) && lastWeek(now, closesAt)
      && moveNoticeDue(now, lastClosed(), closesAt) && window.getCurrentAudio?.()?.paused !== false;
  };
  try {
    // Still being read since the start: maybeShow() judges it, unless that read fails (iOS stopped the page in the middle)
    // or brings no day, which may be a stored copy's.
    if (window.appVersion == null && await window.loadVersion?.() && typeof window.appClosesAt === "number") return;
    // The read at the start failed, or only the data's part of it did or came from an old stored copy (the version is there
    // and the notice looks off): ask again, or this page would neither remind nor lock for as long as it stays loaded.
    const unknown = window.appVersion === "" || !active();
    // Left open since before the day was set in the data: put the day in it below.
    if (!unknown && (isOpen ? typeof window.appClosesAt === "number" : !wanted(window.appClosesAt ?? asked))) return;
    // The server first, then the day. The other way round, the service worker's stored copy could stand in for the day: one
    // without a day would end the reminder here, and one with it would open the notice on a network that lets nothing
    // through, where closing it, with nowhere to go, uses up the day's reminder.
    if (!(await serverAnswersSoon())) return;
    if (window.appVersion === "") await window.loadVersion?.();
    else if (!(await window.rereadMove?.())) return;
  } catch { return; }
  if (isOpen) {
    if (active()) refresh();
  } else {
    if (Date.now() - asked > MOVE_NOTICE_ANSWER_MS) return;
    if (wanted(window.appClosesAt)) await waitForSync();   // the return itself starts a sync (app.js `pollSync`)
  }
  // The day just read may have come already. Over a notice left open, lock() waits until that one is closed.
  if (closed(Date.now())) await lock();
  else if (!isOpen && wanted(window.appClosesAt)) showIfDue();
}

/** Open the notice by itself, once per page load (ADR-113 §3). Called by the app.js bootstrap. */
function maybeShow() {
  const began = Date.now();
  setTimeout(async () => {
    try { await window.loadVersion?.(); } catch { return; }
    // Counted from the return, if any: iOS may stop a hidden page for hours in the middle of this.
    if (Date.now() - Math.max(began, shownAgainAt) > MOVE_NOTICE_LATE_MS) return;
    await waitForSync();
    if (closed(Date.now())) {
      await lock();
      return;
    }
    // An update's reload is not the user opening the app, but in the last week it does not hold the notice back (ADR-113 §7):
    // iOS reloads after the user is back, so the page is shown from the start and remindOnReturn() is never asked.
    if (!window.tabHistory?.reopenedForUpdate() || lastWeek(Date.now(), window.appClosesAt)) showIfDue();
  }, MOVE_NOTICE_DELAY_MS);
}
// ── END MOVE_NOTICE ──

const $modal = _$("move-modal");
const $data = _$("move-modal-data");

const DATA_TEXT = {
  connected: "같은 Google 계정으로 로그인하면 북마크와 기록이 이어집니다.",
  pending: "북마크와 기록을 옮기려면 동기화가 필요합니다.",
  connect: "북마크와 기록을 옮기려면 Google 계정을 연결해 주세요.",
  // Google does not sign in inside another app's browser, and what is stored there is not what the user's own browser has.
  "in-app": "",
};
const TITLE = { open: "새 버전은 새 주소에서", locked: "앱의 주소가 바뀌었습니다" };
const EXPORTED_TEXT = "저장한 파일은 새 앱의 북마크 목록에서 ‘가져오기’로 불러올 수 있습니다.";

// The open notice cannot be closed (ADR-113 §7). The settings row opens it closable all the same: without a connection the
// app is not locked.
let isLocked = false;

// The connect button closes the notice without counting it as closed, and forgets an earlier close: back from Google, it
// opens again and leads on to the new address (ADR-113 §3).
let connecting = false;

const overlay = window.appOverlay.createOverlay({
  panel: $modal,
  scrim: _$("move-scrim"),
  inertSelectors: `${SHEET_INERT_SELECTORS}, #bm-select-bar, #notice-stack`,
  // The title, like the update dialog. Escape goes through the coordinator in app.js.
  initialFocus: () => _$("move-modal-title"),
  stays: () => isLocked,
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

/** @returns {boolean} this device has bookmarks to save to a file */
function hasBookmarks() {
  try { return window.appStorage.loadBookmarks().length > 0; } catch { return false; }
}

/** Set the text and the buttons for the sync as it is now. drive-sync.js calls it when the sync state changes, too. */
function refresh() {
  const kind = isLocked && install.detectPlatform() === "in-app" ? "in-app" : currentKind();
  const focused = document.activeElement;
  $modal.dataset.kind = kind;
  // A status region: written only when it changes, or every sync would have a screen reader read it again.
  if ($data.textContent !== DATA_TEXT[kind]) $data.textContent = DATA_TEXT[kind];
  $data.hidden = !DATA_TEXT[kind];
  // The same for the title, which has the focus and names the dialog.
  const title = isLocked ? TITLE.locked : TITLE.open;
  if (_$("move-modal-title").textContent !== title) _$("move-modal-title").textContent = title;
  const line = isLocked ? "" : closingLine(Date.now(), window.appClosesAt);
  _$("move-modal-date").textContent = line;
  _$("move-modal-date").hidden = !line;
  _$("move-modal-close").hidden = isLocked;
  _$("move-modal-later").hidden = isLocked || kind === "connect";
  // Locked, the settings cannot be reached: whoever is connected with uploads that keep failing can connect again only here.
  // Not while an upload is just slow or has failed once or twice: right after connecting, the button would read as if it had not worked.
  const again = isLocked && kind === "pending" && window.driveSync?.uploadFailing();
  _$("move-modal-connect").hidden = kind !== "connect" && !again;
  // The way out for whoever does not use a Google account: the app behind the notice, and its 내보내기, cannot be reached.
  _$("move-modal-export").hidden = !isLocked || kind === "connected" || kind === "in-app" || !hasBookmarks();
  if (_$("move-modal-export").hidden) _$("move-modal-exported").hidden = true;
  // The focused button may be the one just hidden: keep the focus in the open window.
  if (overlay.isOpen && focused instanceof HTMLElement && focused.hidden && $modal.contains(focused)) _$("move-modal-title").focus();
}

/** @param {boolean} [lock]  it cannot be closed (ADR-113 §7) */
function open(lock = false) {
  if (overlay.isOpen) return;
  isLocked = lock === true;
  refresh();
  connecting = false;
  overlay.open();
}

/** Close the notice that could not be closed, without counting it as closed by the user. */
function unlock() {
  if (!overlay.isOpen || !isLocked) return;
  isLocked = false;
  connecting = true;   // onClose then writes no time; the next open resets it
  overlay.close();
}

/** Close the notice, unless it cannot be closed. @returns {boolean} whether the notice was open */
function close() {
  if (!overlay.isOpen) return false;
  if (!isLocked) overlay.close();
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

_$("move-modal-export").addEventListener("click", () => {
  exportBookmarks();
  // Shown first and written on the next frame: a status region is read only when it changes while it is shown.
  _$("move-modal-exported").hidden = false;
  requestAnimationFrame(() => { _$("move-modal-exported").textContent = EXPORTED_TEXT; });
});
document.addEventListener("visibilitychange", () => {
  // The reminder last: the day may turn out to have been put off to one within the week, which the user has yet to be told.
  void (overlay.isOpen && isLocked ? unlockOnReturn() : lockOnReturn()).then(() => remindOnReturn(overlay.isOpen));
});

window.moveNotice = { active, closed: () => closed(Date.now()), locked: () => overlay.isOpen && isLocked, open, close, refresh, maybeShow };

export { active, open, close, refresh, maybeShow };
