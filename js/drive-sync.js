// @ts-check
// ── Drive Sync Facade ─────────────────────────────────────────────────────────
// Thin coordinator: creates the state machine, manages the upload debounce
// timer, absorbs PKCE redirect callbacks, exposes window.driveSync.
//
// Phase 2h 단계 4 이후 — GIS Token Client / Implicit Flow / FedCM 폴백은 모두
// 제거됐다. 인증은 데스크탑·Android·iOS 동일하게 PKCE Authorization Code +
// refresh token 단일 경로.
//
// Dependency load order (all defer, in order in index.html):
//   1. js/sync/debug-log.js     → window.syncDebugLog
//   2. js/sync/refresh-store.js → window.refreshStore
//   3. js/sync/transport.js     → window.syncTransport
//   4. js/sync/store-v2.js      → window.syncStoreV2
//   5. js/sync/accounts.js      → window.syncAccounts
//   6. js/sync/state-machine.js → window.createSyncMachine
//   7. js/drive-sync.js (this file)

// The production hosts: the app's address and the one it moves to (#1245). Both are registered on the prod Client ID,
// so an account finds the same Drive files on either. Any other host (dev domain, forks, locally served bundles)
// routes to the dev Client ID, which Google's Cloud Console restricts to its registered dev origins — requests from
// unrecognized hosts fail at Google's origin check, not here.
// js/sync/debug-log.js holds the same list (drive-sync.test.js compares them).
const _PROD_HOSTS = ["bible.anglican.kr", "viamedia.anglican.kr"];
const _IS_PROD_HOST = _PROD_HOSTS.includes(location.hostname);
const _CLIENT_ID = _IS_PROD_HOST
  ? "359209354241-do8kgvtcbnfvrge01f5hj29fee9cg195.apps.googleusercontent.com"
  : "359209354241-esbmeba2ku58depo9fgg08v52crfthot.apps.googleusercontent.com";

// Make CLIENT_ID available to state-machine.js via window so we don't need an
// import system. The machine reads window._syncClientId on every redirect.
//
// client_secret is NOT in the SPA — Google's "Web application" OAuth client
// type requires it on /token requests (RFC 7636 deviation), so transport.js
// posts to a same-origin nginx proxy (/oauth/token) that injects the secret
// server-side before forwarding to oauth2.googleapis.com/token. See
// docs/decisions/011-bookmark-sync.md.
window._syncClientId = _CLIENT_ID;

// The Drive files (js/sync/drive-files.js, 2단계 계획) carry no prefix on production and "dev-" elsewhere ("dev-sync.json"
// among them): dev and production share one Google Cloud project, so an account signed in on both would otherwise read
// and write the same appDataFolder files.
window._syncFilePrefix = _IS_PROD_HOST ? "" : "dev-";

// One-shot cleanup of Phase 2g's `bible-drive-silent-blocked` key (Phase 2h
// 단계 5). The key is dead — no code reads or writes it after step 4 — but
// existing user devices may still carry it. removeItem on a missing key is a
// no-op, so this is safe to run unconditionally on every load. Can be deleted
// after a few release cycles.
localStorage.removeItem("bible-drive-silent-blocked");

// ── PKCE redirect callback absorption ─────────────────────────────────────────
// Must run before app.js routes. Handles the `?code=…&state=…` query string
// that Google appends when redirecting back from accounts.google.com.
//
// The callback is single-use and arrives in the URL — we strip it via
// history.replaceState before any router or downstream logger sees it,
// then stash {code, verifier} on window for initDriveSync() to hand off to
// the state machine.
(function _consumeRedirectIfPresent() {
  const T = window.syncTransport;
  const log = window.syncDebugLog;
  if (!T?.consumeRedirectCallback) return;

  const result = T.consumeRedirectCallback();
  if (!result) return;

  // returnTo is set on success and on validated error responses (state nonce
  // matched). When the result is no_state / bad_state / state_mismatch we
  // can't trust the URL contents — drop the query entirely so the auth code
  // (or attacker-crafted noise) does not linger in URL bar / history / logs.
  if (result.ok || result.returnTo) {
    history.replaceState(null, "", result.ok ? result.returnTo : (result.returnTo ?? location.pathname));
  } else {
    history.replaceState(null, "", location.pathname);
  }

  if (result.ok) {
    window.__pendingRedirectCode = { code: result.code, verifier: result.verifier };
    localStorage.setItem("bible-drive-sync", "1");
    log?.log({ kind: "ACTION", event: "PKCE_CALLBACK_OK" });
  } else {
    window.__pendingRedirectError = result.reason;
    log?.log({ kind: "ERROR", event: "PKCE_CALLBACK_FAIL", reason: result.reason });
  }
})();

// ── Snackbar (UI notification, called by state machine and other modules) ─────
// Lives in #notice-stack with the other notices (app.js's update notice), so they stack instead of overlapping, and the
// stack sits above the tab bar, audio bar and selection bars (tabbar.js placeNotices). The look is `.snackbar` in style.css.
// The snackbar is visual only, so the same text also goes to the live region (announce →
// #a11y-announce, WCAG 4.1.3) — callers don't announce it separately.
// Set up before the machine: without the sync store (store-v2.js failed to load) createSyncMachine throws and the
// rest of this file never runs, and the bookmark screens still say here what they refused (PR #460 5회차 리뷰).
// After its 3.5 s the notice fades out (`.snackbar.leaving` in style.css, ADR-096 §3) and is removed when the fade ends.
// A fade that sends no transitionend (a hidden page, a style that drops the transition) is removed by a timer;
// with reduced motion there is no fade and it goes at once. The live region got its text when it came, so the fade
// says nothing more.
const SNACKBAR_SHOWN_MS = 3500;
// With a button (ADR-109 §7) it stays long enough to find and press it, and does not leave while it has the focus or the pointer.
const SNACKBAR_ACTION_MS = 10_000;
/** @param {HTMLElement} el */
function _leaveSnackbar(el) {
  if (!el.isConnected || el.classList.contains("leaving")) return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { el.remove(); return; }
  el.classList.add("leaving");
  const ms = Math.max(0, ...getComputedStyle(el).transitionDuration.split(",").map((d) => parseFloat(d) * (d.trim().endsWith("ms") ? 1 : 1000) || 0));
  const done = () => el.remove();
  el.addEventListener("transitionend", (e) => { if (e.target === el && e.propertyName === "opacity") done(); });
  setTimeout(done, ms + 100);
}
window._showSyncSnackbar = function (msg, action) {
  window.announce?.(msg);
  const stack = document.getElementById("notice-stack") ?? document.body;
  // The same message again (a repeated tap) restarts its 3.5 s rather than stacking a copy.
  for (const old of stack.querySelectorAll(":scope > .snackbar")) {
    // One with a button gives way to the next one: on and off in turn would stack two.
    if (old.textContent === msg || (action && old.classList.contains("snackbar--action"))) old.remove();
  }
  const el = document.createElement("div");
  el.className = "snackbar";
  el.textContent = msg;
  stack.appendChild(el);
  if (!action) { setTimeout(() => _leaveSnackbar(el), SNACKBAR_SHOWN_MS); return; }
  el.classList.add("snackbar--action");
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "snackbar-btn";
  btn.textContent = action.label;
  btn.addEventListener("click", () => { el.remove(); action.run(); });
  el.appendChild(btn);
  const leave = () => {
    if (el.matches(":hover, :focus-within")) setTimeout(leave, 1000);
    else _leaveSnackbar(el);
  };
  setTimeout(leave, SNACKBAR_ACTION_MS);
};

// The one way this page reloads after another tab signed in with another account (ADR-082 §2): the machine's (found
// in a cycle) and the storage and pageshow listeners'.
const _reloadApp = () => location.reload();

const _machine = window.createSyncMachine({
  onStateChange: (state) => {
    window.syncDebugLog?.log({ kind: "TRANSITION", event: "STATE_CHANGE", state });
  },
  reloadApp: _reloadApp,
});

// ── Network recovery ──────────────────────────────────────────────────────────
window.addEventListener("online", () => {
  window.syncDebugLog?.log({ kind: "ACTION", event: "NET_RECOVERED" });
  if (_machine.isEnabled()) _machine.dispatch({ type: "NET_RECOVERED" });
});

// ── Receive-only sync while the app shows (ADR-079 §1) ──────────────────────────
// 앱이 보이는 동안 다른 기기의 변경을 받아 온다. PC는 10초쯤마다, 그 밖의 기기는 30초쯤마다다(사용자 결정 2026-12-14에 30초,
// 2026-12-16에 PC만 10초). 받기만 하고 이 기기의 변경은 올리지 않는다: 이 기기의 변경은 ADR-079 §1의 정한 때에 올라간다.
// Every check period, while the page is visible and signed in, it asks for a receive-only cycle, which requestSync drops
// when any cycle ended within the interval — so a pull comes 10-15 s (PC) or 30-40 s (others) after the last sync. "PC"
// is the class settings-ui.js puts on <html> (os-desktop: not iOS, and a fine pointer), read at every check because
// settings-ui.js sets it after this file runs. A hidden page (another tab, a locked screen) asks nothing; iOS stops the
// timer there anyway. A chained setTimeout rather than setInterval, as the period depends on the class.
const PULL_INTERVAL_MS = 30_000;
const PULL_CHECK_MS = 10_000;
const DESKTOP_PULL_INTERVAL_MS = 10_000;
const DESKTOP_PULL_CHECK_MS = 5_000;

const _isDesktop = () => document.documentElement.classList.contains("os-desktop");
const _canAsk = () => document.visibilityState === "visible" && _machine.isAuthenticated();

function _pullTick() {
  const desktop = _isDesktop();
  if (_canAsk()) _machine.requestSync({ pull: true, throttleMs: desktop ? DESKTOP_PULL_INTERVAL_MS : PULL_INTERVAL_MS });
  setTimeout(_pullTick, desktop ? DESKTOP_PULL_CHECK_MS : PULL_CHECK_MS);
}
setTimeout(_pullTick, _isDesktop() ? DESKTOP_PULL_CHECK_MS : PULL_CHECK_MS);

// ── Receive when the user turns to this device (ADR-079 §1) ─────────────────────
// 입력이 없던 기기를 다시 만지거나 앱으로 돌아오면 다른 기기의 변경을 바로 받고, 4초와 10초 뒤에 한 번씩 더 받는다(사용자 결정
// 2026-12-16). 다른 기기가 올린 변경은 드라이브의 변경 목록에 1.0-3.7초 늦게 보이므로(2026-12-16 아이폰에서 잼), 바로 받은
// 것에 없던 변경을 뒤의 두 번이 받는다. 쉰 시간의 기준은 PC 20초, 그 밖의 기기 60초다: 휴대폰으로 읽는 사람은 한 화면에
// 20-40초를 쓰므로, 20초면 화면을 넘길 때마다 받아 모바일 데이터가 3-4배가 된다(리뷰 2026-12-16).
// Each pull is dropped by requestSync when any cycle ended within ATTENTION_THROTTLE_MS. A new start clears the follow-ups
// still waiting, so they never pile up in a page; each tab has its own, and the sync lock lets one cycle run at a time.
// The input listeners are passive and only compare a timestamp; pointermove is heard only with a fine pointer (on a
// touch screen it comes with touchstart, which is heard anyway).
const ATTENTION_IDLE_MS = 20_000;
const ATTENTION_IDLE_OTHER_MS = 60_000;
const ATTENTION_THROTTLE_MS = 3_000;
const FOLLOW_UP_MS = [4_000, 10_000];

let _lastInputAt = Date.now();
/** @type {Array<ReturnType<typeof setTimeout>>} */
let _followUps = [];

function _pullNow() {
  if (_canAsk()) _machine.requestSync({ pull: true, throttleMs: ATTENTION_THROTTLE_MS });
}

function _scheduleFollowUps() {
  for (const id of _followUps) clearTimeout(id);
  _followUps = FOLLOW_UP_MS.map((ms) => setTimeout(_pullNow, ms));
}

function _onInput() {
  const now = Date.now();
  const idle = now - _lastInputAt;
  _lastInputAt = now;
  // The shorter (PC) threshold first, so an input after a short pause costs only the compare.
  if (idle < ATTENTION_IDLE_MS || (idle < ATTENTION_IDLE_OTHER_MS && !_isDesktop()) || !_canAsk()) return;
  _pullNow();
  _scheduleFollowUps();
}

for (const type of ["pointerdown", "keydown", "wheel", "touchstart"]) {
  window.addEventListener(type, _onInput, { capture: true, passive: true });
}
if (window.matchMedia?.("(pointer: fine)").matches) {
  window.addEventListener("pointermove", _onInput, { capture: true, passive: true });
}

// Returning to the app (app.js visibilitychange → pollSync). First a sync that uploads what this device saved meanwhile,
// dropped when a cycle that could upload ended within POLL_THROTTLE_MS (it lists every file, so rapid tab switches do
// not fan out into back-to-back listings). Then a pull and the two follow-ups: when the sync started, the machine is
// SYNCING and drops the pull (the running cycle receives too); when the sync was dropped, the pull (one change-list
// request) runs unless a cycle ended within ATTENTION_THROTTLE_MS. The return counts as input, so the first touch after
// it does not start another pull. User actions (scheduleUpload after a local edit) bypass the throttle.
const POLL_THROTTLE_MS = 15_000;

function _onReturn() {
  _lastInputAt = Date.now();
  _machine.requestSync({ throttleMs: POLL_THROTTLE_MS });
  if (!_canAsk()) return;
  // A position whose timer ended while hidden (and did nothing) is still due when the sync above was throttled: no cycle
  // that could upload went through after its save. Re-arm it, so _positionDue and the minimum gap decide when it goes up.
  if (_positionTimer === null && _positionSavedAt > _machine.lastFullSync().okStartedAt) _armPosition(0);
  _pullNow();
  _scheduleFollowUps();
}

// ── Reading position after reading stops (ADR-079 §1) ────────────────────────────
// 읽던 위치는 읽기를 멈추고 10초 뒤에 동기화하되 1분에 한 번까지다(사용자 결정 2026-12-16). 다른 기기에서 이어 읽을 때 위치가
// 1분쯤 안에 보이게 한다. ADR-081 뒤로 기기마다 자기 파일에 쓰므로 자주 올려도 다른 기기의 위치를 덮지 않는다.
// storage.js calls positionSaved when the position changes. One timer per page, restarted by each save. When it fires:
// nothing when the page is hidden or signed out (the return to the app re-arms it; iOS stops timers there anyway),
// nothing when a cycle that could upload started after the save and ended done (it read the saved position and put it
// up), later when such a cycle still runs or one ended less than POSITION_MIN_GAP_MS ago, else a sync through
// scheduleUpload (logged `position-idle`).
const POSITION_IDLE_MS = 10_000;
const POSITION_MIN_GAP_MS = 60_000;

/** @type {ReturnType<typeof setTimeout> | null} */
let _positionTimer = null;
let _positionSavedAt = 0;

/** @param {number} ms */
function _armPosition(ms) {
  if (_positionTimer !== null) clearTimeout(_positionTimer);
  _positionTimer = setTimeout(_positionDue, ms);
}

function _positionDue() {
  _positionTimer = null;
  if (!_canAsk()) return;
  const { startedAt, endedAt, okStartedAt } = _machine.lastFullSync();
  // A cycle that started after the save and ended done read the saved position and put it up.
  if (okStartedAt > _positionSavedAt) return;
  // One that started after the save and still runs: look again after it. One that failed leaves the upload to this timer.
  if (startedAt > _positionSavedAt && endedAt < startedAt) { _armPosition(POSITION_IDLE_MS); return; }
  const wait = endedAt + POSITION_MIN_GAP_MS - Date.now();
  if (wait > 0) { _armPosition(wait); return; }
  scheduleUpload("position-idle");
}

function positionSaved() {
  if (!_machine.isAuthenticated()) return;
  _positionSavedAt = Date.now();
  _armPosition(POSITION_IDLE_MS);
}

// ── Another tab signed out ────────────────────────────────────────────────────
// The sign-in flag is shared by every tab, the machine is per tab. When another tab signs out (or starts
// 「파일도 삭제」) the flag turns "0" — stop here too, or this tab's next cycle would upload this device's files again
// right after the delete removed them (2단계 계획 해석 11).
window.addEventListener("storage", (e) => {
  // Another tab signed in with another account and merged this device's data into it (ADR-082 §2): this page's memory
  // (the bookmark tree) is from before, its token the previous account's. Reload before it writes or syncs any of it.
  if (window.syncAccounts?.reloadsOnStorage(e)) {
    window.syncDebugLog?.log({ kind: "ACTION", event: "ACCOUNT_CHANGED_ELSEWHERE" });
    _clearUploadTimer();
    _reloadApp();
    return;
  }
  if (e.key !== "bible-drive-sync" || e.newValue !== "0" || !_machine.isEnabled()) return;
  window.syncDebugLog?.log({ kind: "ACTION", event: "SIGNED_OUT_ELSEWHERE" });
  _clearUploadTimer();
  _machine.disable();
});

// A page restored from the back/forward cache (back past Google's sign-in page) missed the storage events above, and
// its memory may be from before another account's sign-in: reload when it may no longer write (ADR-082 §2).
window.addEventListener("pageshow", (e) => {
  if (!e.persisted || !window.syncAccounts || window.syncAccounts.writable()) return;
  window.syncDebugLog?.log({ kind: "ACTION", event: "ACCOUNT_CHANGED_ELSEWHERE", at: "bfcache" });
  _clearUploadTimer();
  _reloadApp();
});

// ── Upload debounce ────────────────────────────────────────────────────────────
/** @type {ReturnType<typeof setTimeout> | null} */
let _uploadTimer = null;

function _clearUploadTimer() {
  if (_uploadTimer !== null) clearTimeout(_uploadTimer);
  _uploadTimer = null;
}

// ── Public API ─────────────────────────────────────────────────────────────────

/**
 * @param {string} reason
 * @returns {string}
 */
function _redirectErrorMessage(reason) {
  switch (reason) {
    case "access_denied":
      return "Google 인증이 취소되었습니다. 다시 시도하려면 ‘연결’을 눌러 주세요.";
    case "state_expired":
      return "인증 시간이 초과됐습니다. 다시 ‘연결’을 눌러 주세요.";
    case "state_mismatch":
    case "no_state":
    case "bad_state":
      return "보안 검증에 실패했습니다. 다시 ‘연결’을 눌러 주세요.";
    default:
      return "Google 인증에 실패했습니다. 잠시 후 다시 시도해 주세요.";
  }
}

// Called by app.js after DOMContentLoaded idle.
function initDriveSync() {
  const enabled = localStorage.getItem("bible-drive-sync") === "1";
  window.syncDebugLog?.log({ kind: "ACTION", event: "INIT", enabled });

  // PKCE callback: code+verifier just landed. Hand off to the state machine
  // which exchanges them for access+refresh tokens and persists the refresh
  // token to IndexedDB. Async — the machine handles its own state transitions,
  // no further work needed here. Run BEFORE the early-return so a fresh signIn
  // (which sets bible-drive-sync=1 in the IIFE) lands cleanly even if the
  // user previously toggled sync off.
  if (window.__pendingRedirectCode) {
    const { code, verifier } = window.__pendingRedirectCode;
    delete window.__pendingRedirectCode;
    void _machine.acceptRedirectCode(code, verifier);
    return;
  }

  if (!enabled) return;

  // PKCE redirect failed (denied, expired, etc). Surface the failure to
  // the user; machine will park in NEEDS_CONSENT via enable() → silent
  // refresh false → fallback transition.
  if (window.__pendingRedirectError) {
    const reason = window.__pendingRedirectError;
    delete window.__pendingRedirectError;
    // Back from 「이름과 사진 가져오기」's consent screen (ADR-094 §4): the profile says what came of it once the account is
    // settled again. 「다시 시도하려면 ‘연결’을…」 would ask an account still connected to connect.
    let importing = false;
    try { importing = !!sessionStorage.getItem("bible-profile-import"); } catch { /* none */ }
    if (!importing) window._showSyncSnackbar?.(_redirectErrorMessage(reason));
  }

  _machine.enable();
}

// Called by settings popover "연결" button.
function signIn() {
  // dev 주소의 시험 기록을 심은 동안에는 연결하지 않는다(ADR-110 §3, js/app/dev-seed.js `DEV_SEED_KEY`). 연결하면 심은 기록이 드라이브로
  // 올라가 다른 기기의 실제 기록을 바꾼다. 표시는 dev 주소에서만 생긴다.
  if (localStorage.getItem("bible-dev-seed") !== null) {
    window._showSyncSnackbar?.("시험 기록을 먼저 되돌려 주세요. 설정의 ‘디버그 모드’에 있습니다.");
    window.syncDebugLog?.log({ kind: "ACTION", event: "SIGN_IN_HELD_DEV_SEED" });
    return;
  }
  const T = window.syncTransport;
  clearDeletePending();   // reconnecting puts the file back in use — the note no longer applies
  localStorage.setItem("bible-drive-sync", "1");
  // Reset attempt counter — this is an explicit user-initiated reconnect, so
  // any prior loop-cap should not block it. The cap exists to defend against
  // automatic re-redirect loops, not against user retries.
  // _syncRedirectAttemptsKey and _syncScope are set by state-machine.js at
  // load time (top-level assignment), so they're defined whenever signIn()
  // runs in response to a user click.
  localStorage.setItem(/** @type {string} */ (window._syncRedirectAttemptsKey), "0");
  window._showSyncSnackbar?.("Google 인증 페이지로 이동합니다. 인증 후 자동으로 돌아옵니다.");
  window.syncDebugLog?.log({ kind: "ACTION", event: "SIGN_IN_REDIRECT" });
  // Direct redirect (full-page navigation). Do NOT route through the machine:
  // when called from DISABLED with no refresh token, dispatching ENABLE would
  // race with the silent-refresh path that ends in NEEDS_CONSENT, leaving
  // a window where USER_CONSENT_REQUEST is dropped.
  void T.beginRedirectAuth(_CLIENT_ID, /** @type {string} */ (window._syncScope), { prompt: "consent" });
}

// Called by the sign-out modal's "파일 유지" path (「로그아웃」, ADR-094 §5). The machine drops the token, clears the refresh token from IDB (so the
// next cold start lands in NEEDS_CONSENT rather than silently re-authenticating as the user that just signed out) and
// stops sync. Nothing is revoked at Google, which would end the other devices' sign-ins too (ADR-081 §6). The data and
// the remembered account stay (ADR-082 §1).
function signOut() {
  _clearUploadTimer();
  _machine.signOut();
  // The account's name and photo leave with its email (ADR-094 §2, §5).
  void window.appProfile?.forgetAccount();
}

// A 「파일도 삭제」 of this device's files that has not been confirmed — set before it starts, cleared when the delete
// succeeds (the request written or the files deleted), the user reconnects (signIn) or keeps the files. Survives a
// reload, so settings can keep saying the files may still be on Drive (a snackbar alone is gone in seconds).
const DELETE_PENDING_KEY = "bible-drive-delete-pending";
function isDeletePending()    { return localStorage.getItem(DELETE_PENDING_KEY) === "1"; }
function clearDeletePending() { localStorage.removeItem(DELETE_PENDING_KEY); }

// Called by disconnect modal "파일도 삭제" path — signOut() follows. What would outlive a page closed
// mid-delete goes first: the IDB refresh token (kept in memory for one quiet refresh), the sign-in flag
// and the account keys. The delete itself only needs the in-memory tokens (state-machine.js
// deleteRemoteFile — sync stops first, then one cycle under the sync lock uploads what is left and deletes this device's
// files or writes the delete request, 2단계 계획 해석 11). Resolves true when that was confirmed, false when it could not
// be, null when not connected.
/** @returns {Promise<boolean | null>} */
async function deleteRemoteFile() {
  window.syncDebugLog?.log({ kind: "ACTION", event: "DELETE_REMOTE_FILE" });
  _clearUploadTimer();
  if (!_machine.isAuthenticated()) return null;
  localStorage.setItem(DELETE_PENDING_KEY, "1");
  /** @type {string | null} */
  let refreshToken = null;
  try { refreshToken = (await window.refreshStore?.loadRefreshToken()) ?? null; } catch { /* none to use */ }
  await window.refreshStore?.clearRefreshToken().catch(() => {});
  localStorage.removeItem("bible-drive-sync-email");
  void window.appProfile?.forgetAccount();
  localStorage.setItem("bible-drive-sync", "0");
  const deleted = await _machine.deleteRemoteFile({ refreshToken });
  if (deleted) clearDeletePending();
  return deleted;
}

/**
 * Sync 300 ms after the last request. Called with no reason by the bookmark and settings saves (storage.js), by
 * routing.js with `"leave-reading"` on leaving a reading view and `"reading-bottom"` at a chapter's bottom, and by
 * reading-progress.js with `"screen-count"` or `"audio-count"` when a chapter read or heard to the end is counted,
 * `"leave-lectionary"` when leaving or redrawing the lectionary screen saved units read there (ADR-078 §5), and
 * office-log.js with `"office"` when a lectionary tab read to the end on its day was written (ADR-103), and
 * `"cheer"` when the read-through count it congratulated rises, `"round-done"` when it wrote a round's finish time apart from
 * the cheer (ADR-102 §4), and here with `"position-idle"` 10 s after the reading
 * position was last saved (positionSaved, ADR-079 §1).
 * The reason goes into the sync log, so a sent log tells which moment asked for the sync.
 * @param {string} [reason]
 */
function scheduleUpload(reason) {
  const state = _machine.getState();
  window.syncDebugLog?.log({ kind: "ACTION", event: "LOCAL_CHANGE", reason: reason ?? "edit", syncState: state, willUpload: _machine.isAuthenticated() });
  if (!_machine.isAuthenticated()) return;
  _clearUploadTimer();
  _uploadTimer = setTimeout(() => {
    _uploadTimer = null;
    _machine.requestSync();
  }, 300);
}

function isEnabled()       { return _machine.isEnabled(); }
function isAuthenticated() { return _machine.isAuthenticated(); }
function getUserEmail()    { return _machine.getEmail(); }
function getStatus()       { return _machine.getState(); }
function isHeld()          { return _machine.isHeld(); }

window.driveSync = {
  initDriveSync,
  signIn,
  signOut,
  deleteRemoteFile,
  isDeletePending,
  clearDeletePending,
  scheduleUpload,
  requestSync: () => _machine.requestSync(),
  syncOnce: (timeoutMs) => _machine.syncOnce(timeoutMs),
  pollSync: _onReturn,
  positionSaved,
  isEnabled,
  isAuthenticated,
  getUserEmail,
  getStatus,
  isHeld,
};

// The access token, off production only: the dev host's 「드라이브 확인」 (settings 「디버그 모드」, js/app/drive-check.js) makes its own
// requests with it. Production pages never hand the token out of the state machine.
if (!_IS_PROD_HOST) window.driveSync.getAccessToken = () => _machine.getToken();

// ESM module marker (ADR-019). No runtime effect; signals TypeScript that
// this file is module-scoped, isolating function/typedef names.
export {};
