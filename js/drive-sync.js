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
//   5. js/sync/state-machine.js → window.createSyncMachine
//   6. js/drive-sync.js (this file)

// Prod hostname is the only allowlisted production origin. Any other host
// (dev domain, forks, locally served bundles) routes to the dev Client ID,
// which Google's Cloud Console restricts to its registered dev origins —
// requests from unrecognized hosts fail at Google's origin check, not here.
const _IS_PROD_HOST = location.hostname === "bible.anglican.kr";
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

// Non-production hosts sync with "dev-sync.json" (transport.js `_driveFileName`): dev and production share one Google
// Cloud project, so an account signed in on both would otherwise read and write the same appDataFolder file.
window._syncFileName = _IS_PROD_HOST ? "sync.json" : "dev-sync.json";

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
window._showSyncSnackbar = function (msg) {
  window.announce?.(msg);
  const stack = document.getElementById("notice-stack") ?? document.body;
  // The same message again (a repeated tap) restarts its 3.5 s rather than stacking a copy.
  for (const old of stack.querySelectorAll(":scope > .snackbar")) {
    if (old.textContent === msg) old.remove();
  }
  const el = document.createElement("div");
  el.className = "snackbar";
  el.textContent = msg;
  stack.appendChild(el);
  setTimeout(() => el.remove(), 3500);
};

// The one way this page reloads after an account change: the machine's (a switch, 「합치지 않기」), the start's resume and
// another tab's switch (구현 계획 해석 5, 6, 10).
const _reloadApp = () => location.reload();

const _machine = window.createSyncMachine({
  onStateChange: (state) => {
    window.syncDebugLog?.log({ kind: "TRANSITION", event: "STATE_CHANGE", state });
  },
  // Read when the question is asked: account-ui.js may load after this file. Without it the question counts as closed
  // (the session waits, ADR-080 §2).
  askAccountMerge: (opts) => window.appAccountUi?.askMerge(opts) ?? Promise.resolve(null),
  reloadApp: _reloadApp,
});

// ── Network recovery ──────────────────────────────────────────────────────────
window.addEventListener("online", () => {
  window.syncDebugLog?.log({ kind: "ACTION", event: "NET_RECOVERED" });
  if (_machine.isEnabled()) _machine.dispatch({ type: "NET_RECOVERED" });
});

// ── Receive-only sync while the app shows (ADR-079 §1) ──────────────────────────
// 앱이 보이는 동안 다른 기기의 변경을 30초쯤마다 받아 온다(사용자 결정 2026-12-14). 받기만 하고 이 기기의 변경은 올리지 않는다:
// 이 기기의 변경은 ADR-079 §1의 정한 때에 올라가므로, 두 기기가 같은 파일을 덮어쓸 기회는 늘지 않는다(known-issues §42).
// Every PULL_CHECK_MS, while the page is visible and signed in, it asks for a receive-only cycle, which requestSync drops
// when any cycle ended within PULL_INTERVAL_MS — so a pull comes 30-40 s after the last sync. A hidden page (another
// tab, a locked screen) asks nothing; iOS stops the timer there anyway.
const PULL_INTERVAL_MS = 30_000;
const PULL_CHECK_MS = 10_000;
setInterval(() => {
  if (document.visibilityState !== "visible" || !_machine.isAuthenticated()) return;
  _machine.requestSync({ pull: true, throttleMs: PULL_INTERVAL_MS });
}, PULL_CHECK_MS);

// ── Another tab signed out ────────────────────────────────────────────────────
// The sign-in flag is shared by every tab, the machine is per tab. When another tab signs out (or starts
// 「파일도 삭제」) the flag turns "0" — stop here too, or this tab's next cycle would find no cached file
// and re-create sync.json with every bookmark.
window.addEventListener("storage", (e) => {
  // Another tab began switching accounts or changed the account in use (구현 계획 해석 10): this page's memory (the
  // bookmark tree, the token) is the other account's. Reload before it writes or syncs any of it.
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
// its memory may be another account's: reload when it may no longer write (해석 10).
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

// Throttle window for non-user-initiated polls (visibilitychange). A poll
// within this window of the last finished cycle is dropped — there's no
// remote change worth a fresh 1+s round-trip. User actions (pull-to-refresh,
// scheduleUpload after a local edit) bypass this and call requestSync()
// directly.
const POLL_THROTTLE_MS = 15_000;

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

// Called by app.js after DOMContentLoaded idle. Waits for the start's resume of a stopped account switch (app.js,
// syncAccounts.ready): sync starts only after it. Resolves false when the page reloads instead.
/** @returns {Promise<boolean>} */
async function initDriveSync() {
  /** @type {"none" | "resumed" | "failed"} */
  let resumed;
  try { resumed = await (window.syncAccounts?.ready ?? "none"); } catch { resumed = "failed"; }
  if (resumed === "resumed") {
    // The keys are another account's now: read everything again (해석 6). Told after the reload like a switch.
    window.syncDebugLog?.log({ kind: "ACTION", event: "ACCOUNT_RESUMED" });
    try { sessionStorage.setItem("bible-account-notice", "switched"); } catch {}
    _reloadApp();
    return false;
  }
  if (resumed === "failed") {
    // The keys may be half one account's: no sync this session. The next start tries again (해석 6, 12).
    window.syncDebugLog?.log({ kind: "ERROR", event: "ACCOUNT_FAIL", reason: "resume" });
    if (window._syncSwitchFailedText) window._showSyncSnackbar?.(window._syncSwitchFailedText);
    return true;
  }
  _startSync();
  return true;
}

function _startSync() {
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
    window._showSyncSnackbar?.(_redirectErrorMessage(reason));
  }

  _machine.enable();
}

// Called by settings popover "연결" button.
function signIn() {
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

// Called by disconnect modal "파일 유지" path.
function signOut() {
  window.syncDebugLog?.log({ kind: "ACTION", event: "SIGN_OUT" });
  _clearUploadTimer();
  const token = _machine.getToken();
  if (token) window.syncTransport.revokeToken(token);
  // Clear refresh token from IDB so the next cold start lands in NEEDS_CONSENT
  // rather than silently re-authenticating as the user that just signed out.
  void window.refreshStore?.clearRefreshToken().catch(() => {});
  localStorage.removeItem("bible-drive-sync-email");
  localStorage.removeItem("bible-drive-sync-updated");
  localStorage.setItem("bible-drive-sync", "0");
  _machine.disable();
}

// A 「파일도 삭제」 that has not been confirmed — set before it starts, cleared when the delete succeeds,
// the user reconnects (signIn) or keeps the file. Survives a reload, so settings can keep saying the file
// may still be on Drive (a snackbar alone is gone in seconds).
const DELETE_PENDING_KEY = "bible-drive-delete-pending";
function isDeletePending()    { return localStorage.getItem(DELETE_PENDING_KEY) === "1"; }
function clearDeletePending() { localStorage.removeItem(DELETE_PENDING_KEY); }

// Called by disconnect modal "파일도 삭제" path — signOut() follows. What would outlive a page closed
// mid-delete goes first: the IDB refresh token (kept in memory for one quiet refresh), the sign-in flag
// and the account keys. The delete itself only needs the in-memory tokens (state-machine.js
// deleteRemoteFile — sync stops first so no cycle puts the file back). Resolves true when Drive holds no
// sync file (sync.json, or dev-sync.json off production) any more, false when that could not be confirmed, null when not connected.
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
  localStorage.removeItem("bible-drive-sync-updated");
  localStorage.setItem("bible-drive-sync", "0");
  const deleted = await _machine.deleteRemoteFile({ refreshToken });
  if (deleted) clearDeletePending();
  return deleted;
}

/**
 * Sync 300 ms after the last request. Called with no reason by the bookmark and settings saves (storage.js), by
 * routing.js with `"leave-reading"` on leaving a reading view and `"reading-bottom"` at a chapter's bottom, and by
 * reading-progress.js with `"screen-count"` or `"audio-count"` when a chapter read or heard to the end is counted and
 * `"cheer"` when the read-through count it congratulated rises (ADR-079 §1).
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

window.driveSync = {
  initDriveSync,
  signIn,
  signOut,
  deleteRemoteFile,
  isDeletePending,
  clearDeletePending,
  scheduleUpload,
  requestSync: () => _machine.requestSync(),
  pollSync: () => _machine.requestSync({ throttleMs: POLL_THROTTLE_MS }),
  isEnabled,
  isAuthenticated,
  getUserEmail,
  getStatus,
  // The settings row (ADR-080 §2): the merge question was closed and sync waits; its button asks again.
  isAccountWaiting: () => _machine.isAccountWaiting(),
  askAccountAgain: () => _machine.askAccountAgain(),
};

// The access token, off production only: the dev host's 「드라이브 확인」 (settings 「디버깅」, js/app/drive-check.js) makes its own
// requests with it. Production pages never hand the token out of the state machine.
if (!_IS_PROD_HOST) window.driveSync.getAccessToken = () => _machine.getToken();

// ESM module marker (ADR-019). No runtime effect; signals TypeScript that
// this file is module-scoped, isolating function/typedef names.
export {};
