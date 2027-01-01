// @ts-check
// ── Sync State Machine (statechart) ───────────────────────────────────────────
// Phase 2h 단계 4 이후 — PKCE Authorization Code + refresh token 단일 경로.
// Implicit Flow / GIS Token Client / FedCM 의존은 모두 제거됐다.
//
// Explicit context object eliminates "hidden state" bugs:
//   _ctx = { netFails, reAuthFails, backoffTimer }
//
// All state changes go through _transition(nextState, ctxPatch).
// By default every transition resets all counts and clears the backoff timer.
// To carry a value forward, pass it explicitly in ctxPatch:
//   _transition(S.IDLE, { netFails: _ctx.netFails + 1, backoffTimer: timer })
//
// States:  DISABLED | IDLE | SYNCING | OFFLINE | NEEDS_CONSENT | ERROR
// Events:  ENABLE | DISABLE | USER_CONSENT_REQUEST | SYNC_REQUEST |
//          SYNC_DONE | SYNC_FAIL { reason } | PULL_FAIL { reason } | SYNC_SKIPPED | NET_RECOVERED
//
// SYNC_FAIL reasons:
//   "401"       — token expired  → silent refresh from IDB; if no refresh
//                                  token, NEEDS_CONSENT
//   "no_token"  — guard tripped  → ERROR (deterministic)
//   "exception" — JS error       → ERROR (deterministic)
//   other       — any other failed request (network · 403 · 429 · 5xx …, as
//                  `http_<status>`), or the Drive file record not saved before
//                  an upload (`book_save`; `book_full` when refused for lack of
//                  room, also said once with the storage-full notice) →
//                  backoff (max 5); out of retries, a
//                  network failure (`http_0`) parks in OFFLINE, any other one
//                  goes back to IDLE (the next request retries)
//
// Authentication flow (uniform across desktop/Android/iOS):
//   • Cold start with refresh token in IDB → silent refresh (background fetch
//     to /token) → IDLE. No UI, no popup, no redirect.
//   • Cold start without refresh token → NEEDS_CONSENT. Settings UI surfaces
//     the "연결" button.
//   • User clicks "연결" → USER_CONSENT_REQUEST → full-page redirect to
//     accounts.google.com → callback ?code=…&state=… → acceptRedirectCode
//     exchanges for access + refresh tokens, persists refresh to IDB → IDLE.
//   • 401 mid-sync → silent refresh; if no refresh token, NEEDS_CONSENT.
//
// One cycle (2단계 계획 해석 4): the whole cycle runs under the Web Lock `bible-drive-sync`, so two tabs of one device never
// sync at once. Inside it the page checks once that it may still write (syncAccounts.writable()), settles the token's
// account (ADR-082 §3: userinfo, then syncAccounts.settle) before any Drive request, and runs cycle.js (syncCycle.run),
// whose outcome becomes this machine's event. A receive-only cycle does not wait for the lock: when another tab holds it,
// it does nothing (SYNC_SKIPPED). Without Web Locks (iOS before 15.4) the cycle runs unlocked. The device's data then
// merges into that account's files as on any first sign-in (ADR-082 §1).

/** @typedef {import("../types.js").SyncState}      SyncState */
/** @typedef {import("../types.js").SyncEvent}      SyncEvent */
/** @typedef {import("../types.js").SyncMachineCtx} SyncMachineCtx */
/** @typedef {import("../types.js").SyncMachine}    SyncMachine */

/** @type {Readonly<Record<SyncState, SyncState>>} */
const S = Object.freeze({
  DISABLED:      "DISABLED",
  IDLE:          "IDLE",
  SYNCING:       "SYNCING",
  OFFLINE:       "OFFLINE",
  NEEDS_CONSENT: "NEEDS_CONSENT",
  ERROR:         "ERROR",
});

const MAX_REAUTH    = 3;
const MAX_NET_RETRIES = 5; // 5 retries → delays 1s/2s/4s/8s/16s; on the 6th failure a network one parks in OFFLINE, an HTTP one goes back to IDLE
const MAX_REDIRECT_ATTEMPTS = 3;
// A receive-only request reconnects from OFFLINE (a token refresh) at most this often, however soon pulls follow.
const PULL_RECOVER_MS = 30_000;
const REDIRECT_ATTEMPTS_KEY = "bible-drive-redirect-attempts";
// The Web Lock one sync cycle holds from the account check to its last Drive request (2단계 계획 해석 4).
const SYNC_LOCK_NAME = "bible-drive-sync";
// `profile` gives userinfo the account's name (ADR-094 §1). A refresh token granted before it was added still works: the
// token response's scope only tells the profile whether `profile` was granted (_noteAccountProfile), never whether to sync.
const SCOPE = "https://www.googleapis.com/auth/drive.appdata email profile";

// ── Factory ───────────────────────────────────────────────────────────────────

/**
 * @param {import("../types.js").SyncMachineOptions} [opts]
 *   reloadApp: reloads the page when another tab changed the remembered account (tests count it instead).
 * @returns {SyncMachine}
 */
function createSyncMachine({ onStateChange, reloadApp = () => location.reload() } = {}) {
  const SYNC_ENABLED_KEY = "bible-drive-sync";
  const SYNC_EMAIL_KEY   = "bible-drive-sync-email";
  const T  = window.syncTransport;
  // 「파일도 삭제」 waits at most this long for the sync lock (without Web Locks, for this page's running cycle): one Drive
  // request's limit and 5 s more, so a holder's request still within its time ends before the delete gives up.
  const CYCLE_WAIT_MS = T.DRIVE_TIMEOUT_MS + 5_000;
  const L  = window.syncDebugLog;
  const V2 = window.syncStoreV2;
  const A  = window.syncAccounts;

  /** @type {SyncState} */
  let _state = S.DISABLED;
  /** @type {string | null} */
  let _token = null;
  let _syncPending = false;
  // A user-driven SYNC_REQUEST that arrives while a cycle runs (requestSync) is not dropped — that cycle
  // may already have read or uploaded local state without the edit it carries. One more cycle runs once
  // this one settles with SYNC_DONE (a failure retries through its own backoff anyway).
  let _resyncRequested = false;
  // The running _syncCycle (resolved when none). Without Web Locks deleteRemoteFile waits on it, so that its own cycle
  // does not run alongside this page's.
  /** @type {Promise<void>} */
  let _cycleDone = Promise.resolve();
  // Timestamp (ms) when the last _syncCycle finished. Read by requestSync()
  // to throttle "poll" callers (visibilitychange) that would otherwise pay a
  // full 1+s round-trip even when nothing has changed. 0 means no cycle has
  // completed yet, so the first request always proceeds.
  let _lastSyncEndAt = 0;
  // The same for the last cycle that could upload (not a receive-only `pull`). A non-pull poll (returning to the app,
  // ADR-079 §1) throttles on this one: a pull just before it uploaded nothing, so it must not stand in for that sync.
  let _lastFullSyncEndAt = 0;
  // When the last cycle that could upload started (0: none yet). The reading position's sync (drive-sync.js, ADR-079 §1)
  // waits while such a cycle that started after the save still runs.
  let _lastFullSyncStartAt = 0;
  // The start of the last such cycle that ended done (0: none). A failed cycle read the position but may not have put it
  // on Drive, so the reading position's sync goes by this one.
  let _okFullSyncStartAt = 0;
  // Whether the running cycle is receive-only. A non-pull poll arriving during it is not served by it (it uploads
  // nothing), so it is kept for one more cycle like a user-driven request.
  let _cyclePull = false;
  // When a receive-only request last tried to reconnect from OFFLINE (NET_RECOVERED). Pulls ask every few seconds (3 s
  // apart when the user turns to the device, ADR-079 §1), and each reconnect is a token refresh — so from OFFLINE a pull
  // reconnects at most once per PULL_RECOVER_MS, or per its throttle window when that is longer.
  let _lastPullRecoverAt = 0;
  // Set when a merged doc was refused for lack of room and the notice was shown. While storage stays full every cycle
  // is refused again — and cycles run on each scroll stop and chapter change — so the notice is shown once until a
  // merged doc saves (사용자 결정 2026-10-31).
  let _storageFullNoticed = false;
  // The same notice when the record of the Drive files was refused for lack of room before an upload (cycle `book_full`):
  // this device's edits go up no more. Re-armed when a full cycle ends done, not by a merged doc saved: a cycle that
  // reads the files again (their record was refused too) saves the same merged doc, and the notice would come back with
  // every cycle. While either is set the notice is not shown again.
  let _bookFullNoticed = false;
  // Set when a receive-only cycle logged a refused merge save. A refused save notes nothing, so every pull (each
  // 10-40 s) downloads and is refused again — its ERROR line would push every other error out of the 20 kept. A pull
  // logs it once until a merged doc saves; a full cycle always logs it.
  let _pullMergeFailLogged = false;
  // ── Waiting for one full cycle (syncOnce, 설계 reading-grid §6 「동기화를 기다리는 함수」) ──
  // How many full cycles (not receive-only pulls) this page has started; each waiter waits for the first one numbered
  // above the count when it asked. A cycle running when it asks has read local state already, so it does not count.
  let _fullCycleSeq = 0;
  // The running cycle's merged doc could not be saved (_applyMergedDoc): the cycle ends done, but what it brought is not
  // on this device, so a waiter counts it as failed.
  let _cycleSaveFailed = false;
  /** @type {Array<{ after: number, settle: (ok: boolean) => void }>} */
  let _onceWaiters = [];
  // The marker of a pick not uploaded is checked once, before this page's first cycle (store-v2.js dropStalePick).
  let _staleCheckDone = false;

  // ── Account of the token (ADR-082 §3, 2단계 계획 해석 12) ────────────────────
  // What this page knows of its token's account, in one object; the functions that settle the account read and write
  // only it. The account this page may write (knownHash) stays in accounts.js: store-v2.js and storage.js read it too.
  //   gate          — _storeToken starts userinfo for every token (sign-in, silent refresh at start, NET_RECOVERED, a
  //                   401's re-auth) and keeps the request. A cycle waits for it before any Drive request
  //                   (_settleAccount). A failed request other than 401 is dropped, so the next cycle asks again.
  //   settledToken, settledHash — the token whose account is settled and that account's hash: later cycles with that
  //                   token do not decide again, they only check that the account in use is still that one
  //                   (_accountMoved).
  //   held          — sync held for the rest of this page: "stopped" — the account could not be settled (no sub, or
  //                   remembering it failed); "reloading" — the page reloads. Requests start no cycle meanwhile and
  //                   settle nothing (no SYNC_DONE).
  //   email         — the settled account's email, once remembered (_rememberAccount).
  //   changes       — the change list's page token for the next receive-only cycle (ADR-081 §2), handed to pulls only;
  //                   cycle.js asks the change list with it and leaves the next one, `relist` when the next pull
  //                   lists once more after a listing, the record's generation (`gen`) and when a pull last listed
  //                   (`listedAt`). Page memory: dropped with every new
  //                   access token (sign-in, refresh, a 401's re-auth: the account may change), when the account is
  //                   adopted, when sync is held and when it stops (_dropChangesToken).
  /** @type {import("../types.js").SyncSession} */
  const _session = { gate: null, settledToken: null, settledHash: null, held: null, email: null, changes: _emptyChanges() };

  /** @returns {import("../types.js").ChangesHolder} */
  function _emptyChanges() { return { token: null, relist: false, gen: null, listedAt: null }; }

  // Empties the holder a running pull may still hold and gives the next pull a new one, so a pull that ends after this
  // leaves its token where no later pull reads it.
  function _dropChangesToken() {
    Object.assign(_session.changes, _emptyChanges());
    _session.changes = _emptyChanges();
  }

  // ── Context (all "hidden state" in one place) ─────────────────────────────
  // Mutated only by _transition().

  /** @type {SyncMachineCtx} */
  let _ctx = _emptyCtx();

  /** @returns {SyncMachineCtx} */
  function _emptyCtx() {
    return { netFails: 0, reAuthFails: 0, backoffTimer: null };
  }

  // ── _transition: the ONLY place that changes state + context ─────────────
  // 1. Clear pending backoff timer (always safe).
  // 2. Reset all counts to zero.
  // 3. Apply ctxPatch to selectively carry values forward.
  // 4. Persist enabled flag; fire onStateChange.

  /**
   * @param {SyncState} next
   * @param {Partial<SyncMachineCtx>} [ctxPatch]
   * @param {SyncEvent | { type: string }} [event]
   */
  function _transition(next, ctxPatch = {}, event) {
    if (_ctx.backoffTimer !== null) clearTimeout(_ctx.backoffTimer);
    _ctx = { ..._emptyCtx(), ...ctxPatch };

    if (next === _state) return;
    L.log({ kind: "TRANSITION", event: event?.type ?? "—", from: _state, to: next });
    _state = next;
    const enabled = next !== S.DISABLED && next !== S.ERROR;
    localStorage.setItem(SYNC_ENABLED_KEY, enabled ? "1" : "0");
    // No full cycle comes from these without the network or the user: a waiter fails now, not at its time limit.
    if (next === S.OFFLINE || next === S.NEEDS_CONSENT || next === S.ERROR || next === S.DISABLED) _settleWaiters(() => true, false);
    if (onStateChange) onStateChange(next);
  }

  // ── Side-effect helpers ───────────────────────────────────────────────────

  function _refreshUI() {
    if (typeof window.rebuildDriveSyncSection === "function") window.rebuildDriveSyncSection();
  }

  /** @param {string} msg */
  function _snackbar(msg) {
    if (typeof window._showSyncSnackbar === "function") window._showSyncSnackbar(msg);
  }

  // Backoff timer that fires a SYNC_REQUEST if still IDLE.
  // Stored in ctxPatch so _transition will clear it on next transition.
  /**
   * @param {number} failCount
   * @returns {ReturnType<typeof setTimeout>}
   */
  function _makeBackoffTimer(failCount) {
    const delays = [1000, 2000, 4000, 8000, 16000];
    const base   = delays[Math.min(failCount - 1, delays.length - 1)];
    const delay  = base + Math.random() * 500 - 250;
    L.log({ kind: "ACTION", event: "RETRY_SCHEDULED", attempt: failCount, delayMs: Math.round(delay) });
    return setTimeout(() => {
      if (_state === S.IDLE) dispatch({ type: "SYNC_REQUEST" });
    }, delay);
  }

  // ── PKCE redirect helpers ─────────────────────────────────────────────────

  /** @returns {number} */
  function _redirectAttempts() {
    return parseInt(localStorage.getItem(REDIRECT_ATTEMPTS_KEY) ?? "0", 10) || 0;
  }

  // Trigger full-page redirect to OAuth endpoint. Returns true if the redirect
  // was initiated (caller should `return` immediately — the page is leaving),
  // false if blocked by the attempt cap.
  /**
   * @param {string | undefined} prompt
   * @returns {boolean}
   */
  function _beginRedirect(prompt) {
    const attempts = _redirectAttempts();
    if (attempts >= MAX_REDIRECT_ATTEMPTS) {
      L.log({ kind: "ERROR", event: "REDIRECT_CAP_EXCEEDED", attempts });
      _snackbar("재연결을 여러 번 시도했지만 실패했습니다. 잠시 후 다시 시도해 주세요.");
      _transition(S.ERROR, {}, { type: "REDIRECT_CAP" });
      _refreshUI();
      return false;
    }
    localStorage.setItem(REDIRECT_ATTEMPTS_KEY, String(attempts + 1));
    L.log({ kind: "ACTION", event: "REDIRECT_AUTH_BEGIN", attempt: attempts + 1, prompt: prompt ?? "" });
    // _syncClientId is set by drive-sync.js IIFE before this module ever
    // starts a redirect, so the bang assertion is safe in practice.
    void T.beginRedirectAuth(/** @type {string} */ (window._syncClientId), SCOPE, { prompt });
    return true;
  }

  // ── Phase 2h: PKCE refresh-token helpers ──────────────────────────────────
  // _attemptSilentRefresh tries to mint a fresh access token from the
  // IndexedDB-stored refresh token. Four outcomes:
  //   - refresh success → store access token, optionally rotate refresh,
  //     transition to IDLE, dispatch SYNC_REQUEST. Returns true.
  //   - refresh 4xx (invalid_grant, etc.) → drop unrecoverable refresh token
  //     from IDB, transition to NEEDS_CONSENT silently. Returns true.
  //   - refresh 5xx / network → keep refresh token, transition to OFFLINE.
  //     NET_RECOVERED will retry. Returns true.
  //   - no refresh token in IDB → no transition; return false so caller
  //     can fall back to NEEDS_CONSENT (cold start with no prior consent).
  // The "true means I took action" contract lets enable() and 401 handler
  // skip their fallback paths cleanly.

  /**
   * @param {Partial<SyncMachineCtx>} [ctxPatch]
   *   401 reauth 경로에서 호출 시 reAuthFails 카운터를 carry forward해야 함.
   *   IDLE 전이 시에만 적용 (실패 경로는 reset이 자연스러움).
   * @param {boolean} [fromReauth]
   *   true면 401 reauth 경로 — SYNCING 상태에서 호출됐고 그 상태를 빠져나오는
   *   것이 우리 책임이므로 SYNCING 경쟁 상태 검사를 우회.
   * @returns {Promise<boolean>}
   */
  async function _attemptSilentRefresh(ctxPatch = {}, fromReauth = false) {
    if (!window.refreshStore) return false;
    /** @type {string | null} */
    let rt;
    try {
      rt = await window.refreshStore.loadRefreshToken();
    } catch (err) {
      L.log({ kind: "ERROR", event: "REFRESH_LOAD_FAIL", reason: err instanceof Error ? err.message : String(err) });
      return false;
    }
    if (!rt) return false;

    L.log({ kind: "ACTION", event: "SILENT_REFRESH_BEGIN" });
    const resp = await T.refreshAccessToken(rt, /** @type {string} */ (window._syncClientId));

    // Race guards (§6.2 + Bugbot 1차·2차):
    //   1. _state === IDLE → another path already authenticated us. Don't
    //      override (the existing access token is just as good).
    //   2. _state === SYNCING && !fromReauth → cold start race: an in-flight
    //      cycle is already running with a valid token. Don't disrupt it. The
    //      401 reauth path explicitly sets fromReauth=true because *we* need
    //      to push out of SYNCING (the failed cycle is what triggered us).
    //   3. _state === ERROR → cap exhaustion. Honoring our success would
    //      silently resurrect a flow the user has been told is broken.
    //   4. SYNC_ENABLED_KEY === "0" → user called signOut()/disable() during
    //      the async window. _transition flips this flag to "0" whenever the
    //      next state is DISABLED or ERROR.
    if (_state === S.IDLE) {
      L.log({ kind: "ACTION", event: "SILENT_REFRESH_RACE_LOST", finalState: _state });
      return true;
    }
    if (_state === S.SYNCING && !fromReauth) {
      L.log({ kind: "ACTION", event: "SILENT_REFRESH_RACE_LOST", finalState: _state, reason: "in_flight_sync" });
      return true;
    }
    if (_state === S.ERROR) {
      L.log({ kind: "ACTION", event: "SILENT_REFRESH_RACE_LOST", finalState: _state, reason: "cap_exhausted" });
      return true;
    }
    if (localStorage.getItem(SYNC_ENABLED_KEY) === "0") {
      L.log({ kind: "ACTION", event: "SILENT_REFRESH_RACE_LOST", reason: "sync_disabled" });
      return true;
    }

    if (resp.ok) {
      _storeToken(resp.access_token, resp.scope);
      // Rotation: Google may issue a new refresh token. Persist if present;
      // null means "keep existing" — caller of save would overwrite, so guard.
      if (resp.refresh_token) {
        try {
          // Keeps the mark of `rt`: a sign-out after `rt` was read voids the rotated token too.
          const saved = await window.refreshStore.saveRefreshToken(resp.refresh_token, { replacing: rt });
          L.log({ kind: "ACTION", event: saved === false ? "ROTATION_SAVE_SKIPPED" : "REFRESH_TOKEN_ROTATED" });
        } catch (err) {
          L.log({ kind: "ERROR", event: "ROTATION_SAVE_FAIL", reason: err instanceof Error ? err.message : String(err) });
          // Continue: new access token is still good, old refresh is still
          // valid in Google's grace period. Worst case: invalid_grant on next
          // refresh → user re-consents.
        }
      }
      // Re-check sync flag after the IDB rotation save — disable() may have
      // arrived during that await window, and _transition(IDLE) would
      // otherwise flip SYNC_ENABLED_KEY back to "1" and override user intent.
      if (localStorage.getItem(SYNC_ENABLED_KEY) === "0") {
        L.log({ kind: "ACTION", event: "SILENT_REFRESH_RACE_LOST", reason: "sync_disabled_post_save" });
        return true;
      }
      L.log({ kind: "ACTION", event: "SILENT_REFRESH_OK" });
      // ctxPatch carries reAuthFails forward when this is called from the
      // 401 reauth path. Without it, a chronic 401 (Drive rejecting even
      // fresh tokens) would loop forever — counter resets to 0 each cycle.
      _transition(S.IDLE, ctxPatch, { type: "SILENT_REFRESH_OK" });
      _refreshUI();
      dispatch({ type: "SYNC_REQUEST" });
      return true;
    }

    if (resp.status >= 400 && resp.status < 500) {
      // invalid_grant or similar — refresh token is unusable. Drop it so
      // we don't loop on subsequent app opens.
      L.log({ kind: "ERROR", event: "SILENT_REFRESH_INVALID", status: resp.status, error: resp.error });
      // Only `rt`'s record: a token another tab stored since stays.
      try { await window.refreshStore.clearRefreshToken({ failed: rt }); } catch {}
      // Re-check after the IDB clear — same rationale as the resp.ok branch.
      // _transition(NEEDS_CONSENT) would flip SYNC_ENABLED_KEY back to "1".
      if (localStorage.getItem(SYNC_ENABLED_KEY) === "0") {
        L.log({ kind: "ACTION", event: "SILENT_REFRESH_RACE_LOST", reason: "sync_disabled_post_clear" });
        return true;
      }
      _transition(S.NEEDS_CONSENT, {}, { type: "SILENT_REFRESH_INVALID" });
      _refreshUI();
      return true;
    }

    // Network / 5xx — keep refresh token, OFFLINE will be retried by NET_RECOVERED.
    L.log({ kind: "ERROR", event: "SILENT_REFRESH_NET_FAIL", status: resp.status });
    _transition(S.OFFLINE, {}, { type: "SILENT_REFRESH_NET_FAIL" });
    _refreshUI();
    return true;
  }

  // PKCE redirect-flow entry: drive-sync.js IIFE stashes {code, verifier}
  // and initDriveSync calls this. Exchanges for access+refresh tokens, persists
  // refresh to IDB, transitions to IDLE.
  //
  // After the token exchange succeeds we install a popstate-based back guard
  // (see _installOAuthBackGuard below) so a back-press from the app doesn't
  // land the user on Google's sign-in screen. We tried history.go(-delta)
  // earlier — fragile in practice because history.length is capped on Safari
  // and varies when the click had a non-empty forward stack. The guard sits
  // above whatever Google added to history and absorbs back-presses for 60s.
  /**
   * @param {string} code
   * @param {string} verifier
   */
  async function acceptRedirectCode(code, verifier) {
    if (!code || !verifier) return;
    L.log({ kind: "ACTION", event: "REDIRECT_CODE_RECEIVED" });
    const resp = await T.exchangeCodeForToken(
      code, verifier, /** @type {string} */ (window._syncClientId),
    );
    // Race guard (Bugbot #54): user may have called signOut() during the
    // exchange round-trip. State-based check doesn't help here — we ENTER
    // this function with _state === DISABLED (initDriveSync calls before
    // any enable()), so an unchanged DISABLED is normal. Use the localStorage
    // SYNC_ENABLED_KEY flag instead, which signOut() flips to "0".
    if (localStorage.getItem(SYNC_ENABLED_KEY) === "0") {
      L.log({ kind: "ACTION", event: "REDIRECT_CODE_RACE_LOST", reason: "sync_disabled" });
      return;
    }
    if (!resp.ok) {
      L.log({ kind: "ERROR", event: "CODE_EXCHANGE_FAIL", status: resp.status, error: resp.error });
      _snackbar("인증 처리 중 오류가 발생했습니다. 설정에서 다시 연결해 주세요.");
      _transition(S.NEEDS_CONSENT, {}, { type: "CODE_EXCHANGE_FAIL" });
      _refreshUI();
      return;
    }
    // The account is settled by the first cycle, which starts only below, after the refresh token is saved (ADR-082 §3).
    _storeToken(resp.access_token, resp.scope);
    if (resp.refresh_token && window.refreshStore) {
      try {
        await window.refreshStore.saveRefreshToken(resp.refresh_token);
      } catch (err) {
        L.log({ kind: "ERROR", event: "REFRESH_TOKEN_SAVE_FAIL", reason: err instanceof Error ? err.message : String(err) });
        // Don't abort: access token is still usable for the current session.
        // Next cold start will re-prompt consent. Surface to user.
        _snackbar("새 인증 정보 저장에 실패했습니다. 다음 앱 열기 시 재연결이 필요할 수 있습니다.");
      }
    }
    // Re-check after the IDB save — disable() may have arrived during that
    // await window. _transition(IDLE) would otherwise flip SYNC_ENABLED_KEY
    // back to "1" and resurrect a session the user just terminated.
    if (localStorage.getItem(SYNC_ENABLED_KEY) === "0") {
      L.log({ kind: "ACTION", event: "REDIRECT_CODE_RACE_LOST", reason: "sync_disabled_post_save" });
      return;
    }
    L.log({ kind: "ACTION", event: "REDIRECT_CODE_ACCEPTED" });
    _transition(S.IDLE, {}, { type: "REDIRECT_CODE_ACCEPTED" });
    _refreshUI();
    dispatch({ type: "SYNC_REQUEST" });

    // Install a back-navigation guard so a back-press from the app doesn't
    // surface Google's sign-in screen. See _installOAuthBackGuard for the
    // popstate-based mechanism + 60s auto-disable.
    _installOAuthBackGuard();
  }

  // Back-navigation guard installed after a successful OAuth callback.
  //
  // Goal: a single back-press from the post-OAuth page should land the user
  // on the page they were viewing BEFORE they clicked "연결" — not on Google's
  // sign-in screen, and not on a "stuck at current page" no-op.
  //
  // Mechanism:
  //   1. Push a same-origin guard entry on top of the post-OAuth page. The
  //      guard's URL equals the current URL so there is no visible flicker.
  //   2. On the first popstate that leaves the guard (user pressed back), read
  //      the history.length snapshot transport.js captured at click time. The
  //      difference (now − snapshot) is the number of entries Google's flow
  //      added; history.go(-delta) from the post-guard position lands exactly
  //      on the entry the user was viewing before the connect button click.
  //   3. If the snapshot is missing, unreliable, or out of a sane range
  //      (Safari history.length cap, non-empty forward stack at click time),
  //      fall back to re-pushing the guard so back-press is at worst absorbed
  //      — never escalates to a Google screen.
  //   4. Auto-disable after 60s so a forgotten guard cannot hijack normal
  //      back-navigation forever.
  function _installOAuthBackGuard() {
    if (typeof window === "undefined" || !window.history) return;
    const guardUrl = window.location.href;

    let active = true;
    const release = () => {
      if (!active) return;
      active = false;
      window.removeEventListener("popstate", onPop);
      L.log({ kind: "ACTION", event: "OAUTH_BACK_GUARD_RELEASED" });
    };

    /** @param {PopStateEvent} e */
    const onPop = (e) => {
      if (!active) return;
      // Popstate that lands us back ON the guard (e.g., forward navigation
      // returning to it). No action needed; let the user proceed.
      const state = /** @type {{ __oauthGuard?: boolean } | null} */ (e.state);
      if (state?.__oauthGuard) return;

      // User pressed back, leaving the guard. Try the precise jump first.
      const ctx = _readBackNavContext();
      if (ctx && ctx.historyLengthAtRedirect >= 2) {
        const delta = window.history.length - ctx.historyLengthAtRedirect;
        // Sanity range: at least 2 (the bare redirect + callback), no more
        // than 10 (defensive cap against pathological Google flows or stale
        // payloads). Within this band we trust the snapshot enough to jump.
        if (delta >= 2 && delta <= 10) {
          _clearBackNavContext();
          L.log({ kind: "ACTION", event: "OAUTH_BACK_GUARD_JUMP", delta });
          release();
          window.history.go(-delta);
          return;
        }
      }

      // Snapshot missing or out of range — re-push the guard so the user is
      // not delivered to Google's sign-in screen by the next back-press.
      try {
        window.history.pushState({ __oauthGuard: true }, "", guardUrl);
        L.log({ kind: "ACTION", event: "OAUTH_BACK_GUARD_RE_PUSH" });
      } catch (_) { /* best effort */ }
    };

    try {
      window.history.pushState({ __oauthGuard: true }, "", guardUrl);
    } catch (_) { return; }
    window.addEventListener("popstate", onPop);
    L.log({ kind: "ACTION", event: "OAUTH_BACK_GUARD_INSTALLED" });
    setTimeout(release, 60_000);
  }

  // Read back-nav snapshot stashed by transport.beginRedirectAuth. Defensive
  // parsing — a malformed payload (manual tampering, version skew) yields null
  // and the caller falls back to the trap-absorb behavior.
  /** @returns {{ historyLengthAtRedirect: number; ts: number } | null} */
  function _readBackNavContext() {
    try {
      const raw = sessionStorage.getItem("bible-drive-back-nav-context");
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (typeof parsed?.historyLengthAtRedirect !== "number") return null;
      if (typeof parsed?.ts !== "number") return null;
      // Stale snapshots (>10min) likely belong to an orphaned attempt — ignore.
      if (Date.now() - parsed.ts > 10 * 60 * 1000) return null;
      return parsed;
    } catch (_) { return null; }
  }

  function _clearBackNavContext() {
    try { sessionStorage.removeItem("bible-drive-back-nav-context"); } catch (_) {}
  }

  /** @param {string} token @param {string | null | undefined} [scope] the token response's scope ("" or missing: none) */
  function _storeToken(token, scope) {
    _token = token;
    L.log({ kind: "ACTION", event: "TOKEN_STORED", token: L.mask("token", token) });
    _session.gate = { token, info: null, scope: typeof scope === "string" && scope ? scope : null };
    _dropChangesToken();
    _fetchAccount(_session.gate);
  }

  // userinfo for the gate's token. The email is stored only once the token's account is remembered (_rememberAccount).
  /**
   * @param {{ token: string, info: Promise<import("../types.js").UserInfoResult> | null }} gate
   * @returns {Promise<import("../types.js").UserInfoResult>}
   */
  function _fetchAccount(gate) {
    const info = T.fetchUserInfo(gate.token)
      .catch(() => ({ ok: false, status: 0, email: null, sub: null }))
      .then((r) => {
        // Only that it came: the address stays out of the log (ADR-077 §5).
        L.log({ kind: "ACTION", event: "EMAIL_FETCHED", ok: !!r.email });
        return r;
      });
    gate.info = info;
    return info;
  }

  // Holds sync for the rest of this page (see _session.held). A cycle that holds it ends in IDLE without SYNC_DONE: that
  // would clear the redirect attempts and read as synced.
  /**
   * @param {"stopped" | "reloading"} why
   * @param {string} [failReason] logged as ACCOUNT_FAIL
   */
  function _hold(why, failReason) {
    _session.held = why;
    _dropChangesToken();
    if (failReason) L.log({ kind: "ERROR", event: "ACCOUNT_FAIL", reason: failReason });
    _resyncRequested = false;
    if (_state === S.SYNCING) _transition(S.IDLE, {}, { type: `HELD_${why.toUpperCase()}` });
    _refreshUI();
  }

  // This page may no longer write (ADR-082 §2): another tab remembered another account and merged into it. This page's
  // memory and token are the previous account's: the page reloads. Synchronous.
  /** @param {string} at */
  function _reloadForAccount(at) {
    L.log({ kind: "ACTION", event: "ACCOUNT_MISMATCH", at });
    _hold("reloading");
    reloadApp();
  }

  // ADR-082 §2: the remembered account is no longer this token's, or this page may not write (another tab signed in
  // with another account and merged into it). This page's token and memory are the previous account's: uploading them
  // would put the merged data in the previous account. Nothing is uploaded, and the page reloads. Synchronous, so
  // nothing separates it from the upload that follows (cycle.js calls it right before every upload and delete).
  /** @param {string} at */
  function _accountMoved(at) {
    if (A.rememberedHash() === _session.settledHash && A.writable()) return false;
    _reloadForAccount(at);
    return true;
  }

  // Settles the token's account before the cycle's first Drive request, inside the sync lock: the settled hash to go on
  // with, null when the cycle has ended. The log says what was settled, never the sub, the hash or the email (ADR-077
  // §5, ADR-082 §3).
  /** @param {boolean} pull @returns {Promise<string | null>} */
  async function _settleAccount(pull) {
    const gate = _session.gate;
    if (!gate || gate.token !== _token) throw new Error("no_token");
    if (_session.settledToken !== gate.token) {
      const info = await (gate.info ?? _fetchAccount(gate));
      if (_leftSyncing("userinfo")) return null;
      if (!info.ok) {
        // A failed request, not a decision: logged with the other requests, not among the errors (a pull retries it).
        L.log({ kind: "NETWORK", event: "ACCOUNT_FAIL", reason: `userinfo_${info.status}` });
        if (info.status === 401) { dispatch({ type: "SYNC_FAIL", reason: "401" }); return null; }   // re-auth
        if (_session.gate === gate) gate.info = null;   // the next cycle asks again
        dispatch({ type: pull ? "PULL_FAIL" : "SYNC_FAIL", reason: `http_${info.status}` });
        return null;
      }
      if (!info.sub) { _hold("stopped", "no_sub"); return null; }
      const hash = await A.accountHash(info.sub);
      if (_leftSyncing("account_hash")) return null;
      if (!_rememberAccount(hash, info, gate.scope)) return null;
      _session.settledToken = gate.token;
      _session.settledHash = hash;
    }
    return _accountMoved("cycle_start") ? null : _session.settledHash;
  }

  // Remembers the account under the sync lock, so two tabs do not settle at once (2단계 계획 해석 4). True when the cycle
  // goes on with this account: the same one, or another (or the first) one. Nothing about the previous account needs
  // clearing: the record of the Drive files names its account and is not read for another (drive-book.js, 해석 3).
  /**
   * @param {string} hash @param {import("../types.js").UserInfoResult} info the token's userinfo
   * @param {string | null} scope the token response's scope (ADR-094 §1)
   * @returns {boolean}
   */
  function _rememberAccount(hash, info, scope) {
    const email = info.email;
    // Another tab remembered another account while this page waited (userinfo, the hash): this page's memory and token
    // are the previous account's. Settling now would put that account back and let this page upload the merged data to
    // it (PR #936 review). Under the lock no other tab settles meanwhile; without Web Locks (iOS before 15.4) this check
    // is what stops it. Synchronous with the settle below.
    if (!A.writable()) { _reloadForAccount("settle"); return false; }
    const result = A.settle(hash);
    // Not saved: no sync this session. The previous account would stay remembered, and another tab holding its token
    // would not reload.
    if (result === "failed") { _hold("stopped", "adopt"); return false; }
    L.log({ kind: "ACTION", event: result === "same" ? "ACCOUNT_SAME" : "ACCOUNT_ADOPT" });
    if (result !== "same") {
      _dropChangesToken();
      window.syncStoreV2?.dropReminderGroup();   // before the cycle merges this device's data into the account's files
    }
    // The email goes with the account just remembered, in the same synchronous block as the check that this page may
    // write (PR #936 review): a late answer for the previous account no longer overwrites the new account's email, and an
    // answer without one removes the previous account's (settings and the next login_hint name the account).
    _session.email = email || null;
    try {
      if (_session.email) localStorage.setItem(SYNC_EMAIL_KEY, _session.email);
      else                localStorage.removeItem(SYNC_EMAIL_KEY);
    } catch {}
    _refreshUI();   // the email may have changed
    _noteAccountProfile(hash, info, scope);
    return true;
  }

  // The account's name and photo address go to the profile (js/app/profile.js, ADR-094 §2), which keeps them on this
  // device and fetches the photo when its address changed. Handed over, never logged (ADR-077 §5). A page whose profile
  // module has not run yet finds them in `window._pendingAccountInfo`.
  /** @param {string} hash @param {import("../types.js").UserInfoResult} info @param {string | null} scope */
  function _noteAccountProfile(hash, info, scope) {
    const account = { hash, email: info.email ?? null, name: info.name ?? null, picture: info.picture ?? null, scope };
    try {
      if (window.appProfile) window.appProfile.onAccountInfo(account);
      else window._pendingAccountInfo = account;
    } catch { /* the profile is shown from what was kept before */ }
  }

  // ── v2 data operations ────────────────────────────────────────────────────

  // 저장 공간이 차서 동기화가 멈췄다는 안내. 병합 결과의 저장(_storageFullNoticed)과 올리기 전 기록의 저장(_bookFullNoticed) 가운데
  // 어느 쪽이든 이미 알렸으면 다시 띄우지 않는다(사용자 결정 2026-10-31). 부르는 쪽이 자기 표시를 세운다.
  function _noticeStorageFull() {
    if (_storageFullNoticed || _bookFullNoticed) return;
    _snackbar("저장 공간이 부족합니다. 불필요한 북마크를 지워야 동기화할 수 있습니다.");
  }

  /**
   * @param {import("../types.js").SyncDoc} merged
   * @param {boolean} hadRemoteChanges
   * @param {boolean} [pull] a receive-only cycle (ADR-079 §1): it does not say a refused save of other devices' changes
   * @param {Partial<import("../types.js").SyncSettings>} [before] this device's settings before the merge: unchanged ones are not applied again
   * @returns {import("../types.js").SaveOutcome} the merged doc's save — anything but "saved" leaves this device as it was
   */
  function _applyMergedDoc(merged, hadRemoteChanges, pull = false, before = undefined) {
    // 옛 버전의 북마크 절 범위(2026-06-06 #205 전의 줄 글자)는 지금 표기로 옮겨 저장한다 — per-item times unchanged,
    // so the merge's pick between two copies of one time cannot bring the old form back (coding-pitfalls §38).
    if (typeof window.migrateLegacyBookmarkDoc === "function") window.migrateLegacyBookmarkDoc(merged);
    const outcome = V2.saveLocal(merged);
    if (outcome !== "saved") {
      _cycleSaveFailed = true;
      if (!pull || !_pullMergeFailLogged) {
        L.log({ kind: "ERROR", event: "MERGE_SAVE_FAIL", reason: hadRemoteChanges ? outcome : `${outcome}, no remote changes` });
      }
      if (pull) _pullMergeFailLogged = true;
      // 저장 공간이 차서 거절됐으면 다른 기기의 변경이 없어도 알린다. 이 기기의 편집도 올라가지 못하므로, 알리지 않으면 동기화가
      // 말없이 멈춘다. 이 안내는 저장하지 못하는 상태가 처음 생길 때 한 번만 띄운다(사용자 결정 2026-10-31). Any other refusal
      // is said only when something came from the other devices (사용자 결정 2026-10-26, known-issues §15.4). Deleting a
      // bookmark frees room and wakes the sync (scheduleUpload).
      if (outcome === "full") {
        _noticeStorageFull();
        _storageFullNoticed = true;
      } else if (hadRemoteChanges && !pull) {
        // 받기만 하는 동기화는 30초쯤마다 돌아, 같은 실패를 그때마다 알리게 된다. 그 알림은 정한 때의 동기화가 띄운다.
        _snackbar("다른 기기에서 변경된 데이터를 불러오지 못했습니다.");
      }
      return outcome;
    }
    _storageFullNoticed = false;
    _pullMergeFailLogged = false;
    // The doc above is saved, so a key the browser refuses here must not end the cycle in the "reconnect" error
    // (ADR-015 D7). A refused bookmark key is a stale second copy; a refused setting or reading-position key leaves
    // its old value for the next start until a later merge writes it (known-issues §35).
    try {
      const refused = V2.applyToLegacyKeys(merged);
      if (refused?.length) L.log({ kind: "ERROR", event: "LEGACY_KEYS_FAIL", reason: refused.join(", ") });
    } catch (err) {
      L.log({ kind: "ERROR", event: "LEGACY_KEYS_FAIL", reason: err instanceof Error ? err.message : String(err) });
    }
    // Refresh the visible bookmark surface (drawer or /bookmarks full view).
    if (typeof window.rerenderActiveBookmarkTree === "function") window.rerenderActiveBookmarkTree();
    else if (typeof window.renderBookmarkTree === "function") window.renderBookmarkTree();
    if (typeof window.rerenderActiveBookmarkTree !== "function") window.homeScreen?.refresh();   // the hub refreshes the home itself
    // The saved values may now differ from what the open view drew, with or without a newer time: of two copies with
    // the same time the merge may keep the other one (store-v2.js _tieKeeps). The function compares them and redraws
    // only then (ADR-041 §8).
    window.redrawIfSyncedSettingsChanged?.();
    // The profile another device set (ADR-094 §6) shows in the menu, the home's greeting and the profile screen.
    window.appProfile?.refresh();
    // The merged reading record is saved: a chapter another device finished may complete the 73 books here (ADR-069 §4).
    window.readingProgress?.cheerIfDue?.();
    // The statistics screen, when it is on screen, draws the merged record (another device's reading or picture, 설계
    // reading-grid §12). After cheerIfDue: a round finished by the merge has its `done` by then.
    window.readingStats?.refresh?.();
    // The calendar list marks the offices read on each day (ADR-103 §8): the days another device read.
    window.calendarMarks?.refresh();
    // SyncSettings stores `MTimed<unknown>`; the apply* helpers expect
    // narrowed primitive types. Cast at the boundary — runtime guarantees
    // the value matches because saveSetting is the only writer.
    const s = merged.settings;
    // Whatever hadRemoteChanges says: a value moved in at time 0 (store-v2.js adoptDeviceSettings) has no newer time, and its
    // key is written above all the same (ADR-112 §2).
    // Only a value the merge changed is applied: any remote change (another device's reading position) comes here, and
    // a receive-only cycle does every 10-40 s (ADR-079 §1). applyAudioShow redraws the bar for the chapter on screen,
    // which stops a chapter the player moved on to while the screen waits for the user (ADR-073 §3).
    /** @param {keyof import("../types.js").SyncSettings} k */
    const changed = (k) => s[k]?.v != null && s[k].v !== before?.[k]?.v
      // Two copies of an object value (the sort directions, the place) are never the same object: compare what they hold.
      && (typeof s[k].v !== "object" || JSON.stringify(s[k].v) !== JSON.stringify(before?.[k]?.v));
    if (changed("fontSize")    && typeof window.applyFontSize    === "function") window.applyFontSize(/** @type {number | string} */ (s.fontSize.v));
    if (changed("theme")       && typeof window.applyTheme       === "function") window.applyTheme(/** @type {string} */ (s.theme.v));
    if (changed("seasonBg")    && typeof window.applySeasonBg    === "function") window.applySeasonBg(/** @type {boolean} */ (s.seasonBg.v));
    if (changed("citeShow")    && typeof window.applyCiteShow    === "function") window.applyCiteShow(/** @type {boolean} */ (s.citeShow.v));
    if (changed("audioShow")   && typeof window.applyAudioShow   === "function") window.applyAudioShow(/** @type {boolean} */ (s.audioShow.v));
    // The key is already written (applyToLegacyKeys): the update dialog follows it as when the switch is used (ADR-112 §1).
    // Only when on turned to off or back: no value is on, and an off moved in by adoptDeviceSettings is 0. Applied again, on
    // closes a dialog a manual check opened, and off shows one the user has put off.
    /** @param {unknown} v */
    const autoOn = (v) => v == null || !!v;
    if (changed("autoUpdate") && autoOn(s.autoUpdate.v) !== autoOn(before?.autoUpdate?.v)) window.applyAutoUpdateSetting?.();
    // A settings screen on screen still shows the values it was drawn with: draw it again, as an auth change does.
    if (/** @type {Array<keyof import("../types.js").SyncSettings>} */ (Object.keys(s)).some(changed)) _refreshUI();
    // 다른 기기의 변경을 불러와도 알리지 않는다. 오류만 알린다(ADR-079 §2)
    return outcome;
  }

  // DISABLE (signOut · disable) can land during any network await of a cycle. Sync is off from then
  // on, so the rest of the cycle must not touch Drive or local data — no upload built after the await
  // (it would carry edits made after sign-out, sent with the token already cleared), no remote data
  // merged into local storage, no record of the Drive files written. Every await in _syncCycle and in
  // cycle.js (its `isLive`) is followed by this check, and so is the catch (an await that rejects after DISABLE).
  // It reads the state, not a per-cycle id: were the machine SYNCING again by the time the await
  // returns, this cycle is the one that settles it — _syncPending keeps that SYNC_REQUEST from
  // starting a second cycle.
  // A check per await is the chosen shape — cancelling in-flight requests (an AbortController per
  // cycle) or a shared await wrapper was weighed and declined (2026-10-17, coding-pitfalls §11):
  // a request already sent before sign-out carries pre-sign-out edits and may finish.
  /** @param {string} at */
  function _leftSyncing(at) {
    if (_state === S.SYNCING) return false;
    L.log({ kind: "ACTION", event: "SYNC_ABORTED", at, state: _state });
    return true;
  }

  // dev 주소의 시험 기록을 심은 동안의 표시(ADR-110 §3, js/app/dev-seed.js `DEV_SEED_KEY`, 이름을 함께 고친다). 연결은 drive-sync.js
  // `signIn`이 막고, 이것은 새 사이클(IDLE의 SYNC_REQUEST), 잠금을 얻은 사이클(`_lockedCycle`), 「파일도 삭제」의 마지막 올리기를 막는다.
  // 연결한 다른 탭과 같은 때 심은 경우까지다. 막은 것은 그 페이지에서 한 번만 적는다.
  let _devSeedLogged = false;
  function _devSeedHeld() {
    let held = false;
    try { held = localStorage.getItem("bible-dev-seed") !== null; } catch { /* none */ }
    if (held && !_devSeedLogged) {
      _devSeedLogged = true;
      L.log({ kind: "ACTION", event: "SYNC_HELD_DEV_SEED" });
    }
    return held;
  }

  // The one place a cycle starts — a cycle still running (it left SYNCING and came back) settles this
  // SYNCING itself (see _leftSyncing), and _cycleDone keeps pointing at it.
  /** @param {boolean} [pull] receive only: download and merge, upload nothing (ADR-079 §1) */
  function _startCycle(pull = false) {
    if (_syncPending) return;
    if (!_staleCheckDone) {
      _staleCheckDone = true;
      // Before the first cycle reads local state, so a pick a closed tab never confirmed is not uploaded (설계 §6의 11).
      try { V2.dropStalePick?.(Date.now()); } catch (err) {
        L.log({ kind: "ERROR", event: "PICK_DROP_FAIL", reason: err instanceof Error ? err.message : String(err) });
      }
    }
    _cycleDone = _syncCycle(pull);
  }

  // The cycle under the sync lock (2단계 계획 해석 4). A full cycle waits for the lock; a receive-only one does not: when
  // another tab holds it, that tab is syncing this device's data already, and this one ends with SYNC_SKIPPED. Without
  // Web Locks (iOS before 15.4) it runs unlocked: two tabs that overlap may take each other's upload for another
  // device's (the restored-device check), which costs a new device id and loses nothing (설계 「동기화 한 번의 차례」 1).
  /** @param {boolean} pull */
  async function _syncCycle(pull) {
    _syncPending = true;
    _cyclePull = pull;
    _cycleSaveFailed = false;
    const seq = pull ? 0 : ++_fullCycleSeq;
    /** @type {{ ok: boolean, rerun: boolean }} */
    const result = { ok: false, rerun: false };
    if (!pull) _lastFullSyncStartAt = Date.now();
    try {
      if (!_token) throw new Error("no_token");
      const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
      if (!locks || typeof locks.request !== "function") {
        await _lockedCycle(pull, result);
      } else if (pull) {
        const ran = await locks.request(SYNC_LOCK_NAME, { ifAvailable: true }, async (lock) => {
          if (!lock) return false;
          await _lockedCycle(pull, result);
          return true;
        });
        if (!ran && !_leftSyncing("lock")) dispatch({ type: "SYNC_SKIPPED" });
      } else {
        await locks.request(SYNC_LOCK_NAME, () => _lockedCycle(pull, result));
      }
    } catch (err) {
      // Always reported (the reason is what a copied diagnostic needs) — but a cycle that has stopped
      // (sign-out) or already settled dispatches nothing more.
      const msg = err instanceof Error ? err.message : String(err);
      L.log({ kind: "ERROR", event: "SYNC_EXCEPTION", reason: msg });
      if (_leftSyncing("exception")) return;
      dispatch({ type: "SYNC_FAIL", reason: msg === "no_token" ? "no_token" : "exception" });
    } finally {
      _syncPending = false;
      _cyclePull = false;
      _lastSyncEndAt = Date.now();
      if (!pull) {
        _lastFullSyncEndAt = _lastSyncEndAt;
        // A cycle that made a new device id uploaded nothing; the one it asks for at once uploads everything (2단계 계획
        // 해석 6). The waiters wait for that one, as a pick it confirmed would not be on Drive yet.
        if (!result.rerun) _settleWaiters((w) => w.after < seq, result.ok);
      }
    }
  }

  // Inside the lock: this page may still write (checked once, on entering), the token's account is settled, then one
  // cycle of cycle.js runs and its outcome becomes an event.
  /**
   * @param {boolean} pull
   * @param {{ ok: boolean, rerun: boolean }} [result] `ok` set when the cycle ends done with its merged doc saved, `rerun` when
   *   it made a new device id and uploaded nothing
   */
  async function _lockedCycle(pull, result) {
    // Logged once it holds the lock: a pull another tab's cycle skipped (SYNC_SKIPPED) did not run.
    if (pull) L.log({ kind: "ACTION", event: "PULL" });
    if (_leftSyncing("lock")) return;
    // Test data planted after this cycle was requested (another tab, ADR-110 §3): nothing is read or sent; the cycle did
    // nothing, as one another tab skipped.
    if (_devSeedHeld()) { dispatch({ type: "SYNC_SKIPPED" }); return; }
    if (!A.writable()) { _reloadForAccount("lock"); return; }
    const account = await _settleAccount(pull);
    if (account === null) return;
    const token = /** @type {string} */ (_token);
    const outcome = await window.syncCycle.run({
      token,
      pull,
      account,
      // Set by data-fetch.js from version.json, which may not have answered on the first cycle: the device info file is
      // written again within 24 hours anyway (2단계 계획 해석 10).
      appVersion: String(window.appVersion ?? ""),
      isLive: (at) => !_leftSyncing(at),
      accountMoved: _accountMoved,
      apply: (merged, hadRemoteChanges, before) => _applyMergedDoc(merged, hadRemoteChanges, pull, before),
      // A pull may ask the change list first and end without listing (ADR-081 §2); that is a SYNC_DONE as well.
      ...(pull ? { changes: _session.changes } : {}),
    });
    if (outcome.type === "ended") return;   // stopped (sign-out) or the page reloads: nothing to settle
    if (outcome.type === "done") {
      // A new device id was made: the next cycle uploads everything under it, now (2단계 계획 해석 6).
      if (outcome.rerun) { _resyncRequested = true; if (result) result.rerun = true; }
      if (!pull) { _bookFullNoticed = false; _okFullSyncStartAt = _lastFullSyncStartAt; }
      if (result && !_cycleSaveFailed) result.ok = true;
      dispatch({ type: "SYNC_DONE" });
      return;
    }
    // The record of the Drive files refused for lack of room before an upload: said once (_bookFullNoticed).
    if (outcome.reason === "book_full") {
      _noticeStorageFull();
      _bookFullNoticed = true;
    }
    // A 401 re-authenticates through SYNC_FAIL whatever the cycle; any other failure of a receive-only cycle is left
    // to the next pull (PULL_FAIL).
    if (pull && outcome.reason !== "401") dispatch({ type: "PULL_FAIL", reason: outcome.reason });
    else dispatch({ type: "SYNC_FAIL", reason: outcome.reason });
  }

  // ── _stopSync: the one way sync turns off ─────────────────────────────────
  // disable() (DISABLE, from any state) and deleteRemoteFile() both come here.
  //   • The flag goes to "0" first, so in-flight async work (silent refresh, code exchange) sees the
  //     intent through the flag guards even when no transition fires (already DISABLED, a silent
  //     refresh still pending).
  //   • The token goes, so no cycle can start and a running one stops at its next await (_leftSyncing). The change list's
  //     page token goes with it (_dropChangesToken).
  //   • Settings redraws in every state — deleteRemoteFile() → signOut() → disable() lands in DISABLED.

  /** @param {SyncEvent | { type: string }} event */
  function _stopSync(event) {
    localStorage.setItem(SYNC_ENABLED_KEY, "0");
    _token = null;
    _dropChangesToken();
    _settleWaiters(() => true, false);
    _transition(S.DISABLED, {}, event);   // from DISABLED this only resets the ctx
    _refreshUI();
  }

  // ── dispatch ──────────────────────────────────────────────────────────────

  /** @param {SyncEvent} event */
  function dispatch(event) {
    L.log({ kind: "ACTION", event: event.type, state: _state, ctx: { ..._ctx, backoffTimer: !!_ctx.backoffTimer } });

    // USER_CONSENT_REQUEST is a user-initiated retry — works from any state
    // except IDLE/SYNCING (no need / don't interrupt). Single uniform path:
    // full-page PKCE redirect to Google.
    if (event.type === "USER_CONSENT_REQUEST") {
      if (_state === S.IDLE || _state === S.SYNCING) return;
      _beginRedirect("consent");
      return;
    }

    // DISABLE (sign-out · settings off · another tab signed out) works from every state, DISABLED included.
    if (event.type === "DISABLE") {
      _stopSync(event);
      return;
    }

    switch (_state) {

      case S.DISABLED:
        if (event.type === "ENABLE") {
          // Single uniform path across desktop/Android/iOS: fire silent refresh
          // fire-and-forget. Three async outcomes:
          //   • took action (true) → already transitioned to IDLE/NEEDS_CONSENT/OFFLINE
          //   • no refresh token (false) → park in NEEDS_CONSENT here
          // No GIS, no popup, no redirect on cold start.
          void (async () => {
            const took = await _attemptSilentRefresh();
            if (!took && _state === S.DISABLED &&
                localStorage.getItem(SYNC_ENABLED_KEY) !== "0") {
              _transition(S.NEEDS_CONSENT, {}, { type: "ENABLE_NO_REFRESH_TOKEN" });
              _refreshUI();
            }
          })();
        }
        break;

      case S.NEEDS_CONSENT:
        // Left only by USER_CONSENT_REQUEST and DISABLE, both handled above.
        break;

      case S.IDLE:
        // While held (see _session.held) no cycle starts: a silent refresh's or a timer's request is dropped too.
        // While dev test data is planted (ADR-110 §3) none starts either, so it never reaches Drive.
        if (event.type === "SYNC_REQUEST" && !_session.held && !_devSeedHeld()) {
          // A receive-only request (requestSync `pull`) uploads nothing. A re-run still owed to an edit makes it a
          // full cycle, so the edit is not left waiting for the next moment that uploads.
          const pull = event.pull === true && !_resyncRequested;
          // Carry failure counts forward — they must accumulate across retry cycles.
          // backoffTimer is NOT carried (cleared by _transition default).
          _transition(S.SYNCING, {
            netFails:     _ctx.netFails,
            reAuthFails:  _ctx.reAuthFails,
          }, event);
          // A new full cycle reads local state afresh, so a pending re-run is covered by it.
          if (!pull) _resyncRequested = false;
          _startCycle(pull);
        }
        break;

      case S.SYNCING:
        if (event.type === "SYNC_DONE") {
          // A successful sync proves the auth + Drive cycle completed
          // end-to-end; only here is it safe to clear the redirect-attempts
          // counter. Resetting on token receipt alone (in acceptRedirectCode
          // or the IIFE) would defeat the loop cap when a 401 fires
          // immediately after every fresh token.
          localStorage.setItem(REDIRECT_ATTEMPTS_KEY, "0");
          _transition(S.IDLE, {}, event); // all counts reset, timer cleared
          if (_resyncRequested) {
            _resyncRequested = false;
            // After the cycle ends: this dispatch runs inside the finishing cycle, whose finally (_syncPending
            // = false) has not run yet — a SYNC_REQUEST now would find a cycle "still running" and leave the state
            // SYNCING with no cycle. A dispatch from a function the cycle awaits (_settleAccount) is more than one
            // microtask from that finally, so the next microtask is not enough (PR #936 review).
            void _cycleDone.then(() => dispatch({ type: "SYNC_REQUEST" }));
          }
        } else if (event.type === "SYNC_FAIL") {
          _handleSyncFail(event);
        } else if (event.type === "SYNC_SKIPPED") {
          // A receive-only cycle found another tab of this device syncing (2단계 계획 해석 4): it did nothing, so the
          // retry counts carry on as they were and the redirect attempts stay. A request kept meanwhile runs after it.
          _transition(S.IDLE, { netFails: _ctx.netFails, reAuthFails: _ctx.reAuthFails }, event);
          if (_resyncRequested) {
            _resyncRequested = false;
            void _cycleDone.then(() => dispatch({ type: "SYNC_REQUEST" }));   // as after SYNC_DONE
          }
        } else if (event.type === "PULL_FAIL") {
          // A receive-only cycle that failed (not 401, which re-authenticates through SYNC_FAIL) does not retry: the
          // next pull, 4-40 s later, is its retry. A backoff from each pull restarted a five-try run every 30 s for as
          // long as Drive kept refusing (rate limits, 5xx). The redirect-attempts counter stays: nothing succeeded. A
          // device gone offline waits in OFFLINE for the `online` event, as after a failed full cycle.
          if (!navigator.onLine) {
            _transition(S.OFFLINE, {}, event);
            _refreshUI();
          } else {
            _transition(S.IDLE, {}, event);
            if (_resyncRequested) {
              _resyncRequested = false;
              void _cycleDone.then(() => dispatch({ type: "SYNC_REQUEST" }));   // as after SYNC_DONE
            }
          }
        }
        break;

      case S.OFFLINE:
        if (event.type === "NET_RECOVERED") {
          // Try silent refresh again. If no refresh token exists in IDB
          // (shouldn't happen unless IDB was cleared while offline), fall
          // back to NEEDS_CONSENT.
          void (async () => {
            const took = await _attemptSilentRefresh();
            if (!took && _state === S.OFFLINE &&
                localStorage.getItem(SYNC_ENABLED_KEY) !== "0") {
              _transition(S.NEEDS_CONSENT, {}, { type: "NET_RECOVERED_NO_TOKEN" });
              _refreshUI();
            }
          })();
        }
        break;

      case S.ERROR:
        if (event.type === "ENABLE") {
          // ERROR-driven retry — clear stale attempt counter so user-initiated
          // reconnect gets a fresh window of MAX_REDIRECT_ATTEMPTS chances.
          localStorage.setItem(REDIRECT_ATTEMPTS_KEY, "0");
          _beginRedirect("consent");
        }
        break;
    }
  }

  // ── SYNC_FAIL handler (extracted for readability) ─────────────────────────
  // All branches use _transition() with explicit ctxPatch — no implicit resets.

  /** @param {{ type: "SYNC_FAIL"; reason: string }} event */
  function _handleSyncFail(event) {
    const { reason } = event;

    if (reason === "401") {
      _token = null;
      // MAX_REAUTH cap upfront — defends against a chronic 401 (Drive
      // rejecting even fresh tokens, e.g. revoked scope server-side). Without
      // this gate, silent refresh would loop forever because successful IDLE
      // transitions reset the legacy reauth counter.
      if (_ctx.reAuthFails >= MAX_REAUTH) {
        _snackbar("Google Drive 동기화 세션이 만료됐습니다. 설정에서 재연결해 주세요.");
        _transition(S.ERROR, {}, event);
        _refreshUI();
        return;
      }
      L.log({ kind: "ACTION", event: "REAUTH", attempt: _ctx.reAuthFails + 1 });
      _kickoff401Reauth(event, _ctx.reAuthFails + 1);
      return;
    }
    _handleSyncFailNon401(event);
  }

  /**
   * @param {{ type: "SYNC_FAIL"; reason: string }} event
   * @param {number} nextReAuthFails
   */
  async function _kickoff401Reauth(event, nextReAuthFails) {
    // fromReauth=true allows _attemptSilentRefresh to override the SYNCING
    // state we entered with — that's the whole point of this path.
    if (await _attemptSilentRefresh({ reAuthFails: nextReAuthFails }, true)) return;
    // No refresh token in IDB. Race guard (Bugbot PR #54 3차): user may have
    // called disable()/signOut() during the IDB load. Mirror the localStorage
    // flag check used by the silent path.
    if (localStorage.getItem(SYNC_ENABLED_KEY) === "0") {
      L.log({ kind: "ACTION", event: "REAUTH_RACE_LOST", reason: "sync_disabled" });
      return;
    }
    // Park in NEEDS_CONSENT — user must click "연결" to start a new PKCE round.
    _transition(S.NEEDS_CONSENT, { reAuthFails: nextReAuthFails }, event);
    _refreshUI();
  }

  /** @param {{ type: "SYNC_FAIL"; reason: string }} event */
  function _handleSyncFailNon401(event) {
    const { reason } = event;
    if (reason === "no_token" || reason === "exception") {
      _token = null;
      _snackbar("동기화 중 오류가 발생했습니다. 설정에서 재연결해 주세요.");
      _transition(S.ERROR, {}, event);
      _refreshUI();
    } else {
      // Any other failed request — exponential backoff (Drive asks for it on 403 rate limits · 429 · 5xx).
      // A device that is offline, or out of retries on a network failure (`http_0`), parks in OFFLINE —
      // the `online` event or the next request (requestSync) retries. Out of retries on an HTTP failure
      // goes back to IDLE: the server did answer, and an `online` event never comes on a connected
      // device, so OFFLINE would stop syncing for the rest of the session.
      const n = _ctx.netFails + 1;
      if (!navigator.onLine || (n > MAX_NET_RETRIES && reason === "http_0")) {
        _transition(S.OFFLINE, {}, event);
        _refreshUI();
      } else if (n > MAX_NET_RETRIES) {
        L.log({ kind: "ACTION", event: "RETRIES_EXHAUSTED", reason });
        _transition(S.IDLE, {}, event);   // counts reset — the next request starts afresh
      } else {
        const timer = _makeBackoffTimer(n);
        _transition(S.IDLE, { netFails: n, backoffTimer: timer }, event);
      }
    }
  }

  // ── Public API ────────────────────────────────────────────────────────────

  function enable()      { dispatch({ type: "ENABLE" }); }
  function disable()     { dispatch({ type: "DISABLE" }); }   // every state — _stopSync
  // Public sync entry point. Internal callers (silent refresh, timers,
  // acceptRedirectCode) dispatch SYNC_REQUEST directly — only requests that
  // arrive from the UI/app layer go through here. Pass `throttleMs` to skip
  // when a cycle finished within that window; used by visibilitychange polls
  // where firing four 1+s round-trips in 10 seconds (observed in logs) buys
  // no value over a single recent cycle.
  // `pull` asks for a receive-only cycle (drive-sync.js while the app shows: every 10 s on a PC and 30 s elsewhere, and
  // when the user turns to the device, ADR-079 §1): it downloads and merges and uploads nothing. A retry already waiting (backoff) is a full cycle that receives too, so a
  // pull then is dropped; it would also cancel that timer. Its throttle is not logged: it asks every few seconds.
  /** @param {{ throttleMs?: number, pull?: boolean }} [opts] */
  function requestSync(opts) {
    if (_session.held) return;   // dropped unlogged: pulls ask every 5-10 s
    const throttleMs = opts?.throttleMs;
    const pull = opts?.pull === true;
    const isPoll = pull || (typeof throttleMs === "number" && throttleMs > 0);
    // A poll during a cycle is already served by it; a user-driven request is kept for one more cycle. A receive-only
    // cycle serves only pulls: it uploads nothing, so any other request during it is kept too.
    if (_state === S.SYNCING && (!isPoll || (_cyclePull && !pull))) { _resyncRequested = true; return; }
    // OFFLINE waits for the `online` event, which never fires on a device that stayed online (requests
    // that kept failing while connected) — any request retries from there instead. A pull does so once per its window.
    if (_state === S.OFFLINE && navigator.onLine) {
      if (pull && typeof throttleMs === "number" && Date.now() - _lastPullRecoverAt < Math.max(throttleMs, PULL_RECOVER_MS)) return;
      if (pull) _lastPullRecoverAt = Date.now();
      dispatch({ type: "NET_RECOVERED" });
      return;
    }
    if (_state !== S.IDLE) return;
    if (pull && _ctx.backoffTimer) return;
    // A pull waits for any cycle; any other poll only for one that could upload.
    const lastEndAt = pull ? _lastSyncEndAt : _lastFullSyncEndAt;
    if (isPoll && typeof throttleMs === "number" && lastEndAt > 0) {
      const elapsed = Date.now() - lastEndAt;
      if (elapsed < throttleMs) {
        if (!pull) L.log({ kind: "ACTION", event: "SYNC_THROTTLED", elapsedMs: elapsed, throttleMs });
        return;
      }
    }
    dispatch(pull ? { type: "SYNC_REQUEST", pull: true } : { type: "SYNC_REQUEST" });
  }

  /**
   * Settles the waiters `which` picks with `ok`, and drops them.
   * @param {(w: { after: number }) => boolean} which @param {boolean} ok
   */
  function _settleWaiters(which, ok) {
    const done = _onceWaiters.filter(which);
    if (!done.length) return;
    _onceWaiters = _onceWaiters.filter((w) => !done.includes(w));
    for (const w of done) w.settle(ok);
  }

  /**
   * One full sync and its result (설계 reading-grid §6 「동기화를 기다리는 함수」): asks for a full cycle (requestSync) and
   * resolves true when the next full cycle to start ends done with its merged doc saved on this device, false when it
   * fails (SYNC_FAIL with or without a retry waiting, an exception, OFFLINE, ERROR, NEEDS_CONSENT, sign-out, the merged
   * doc refused) or none has ended within `timeoutMs`. A done cycle that made a new device id uploaded nothing: the
   * waiter waits for the cycle after it. A cycle running when it is asked has read local state already, so
   * it waits for the one after (requestSync keeps the request, `_resyncRequested`). Receive-only pulls do not count: one
   * may not list the files (ADR-081 §2). False at once while sync is held for this page, when sync is off, and when
   * Google's consent is needed. While sync is turning on (the saved sign-in is being renewed) it waits for its first cycle.
   * @param {number} [timeoutMs]
   * @returns {Promise<boolean>}
   */
  function syncOnce(timeoutMs = 20_000) {
    const starting = _state === S.DISABLED && localStorage.getItem(SYNC_ENABLED_KEY) === "1";
    // OFFLINE with the device offline: requestSync waits for the `online` event, so no cycle comes within the limit.
    if (_session.held || _state === S.ERROR || _state === S.NEEDS_CONSENT || (_state === S.DISABLED && !starting)
      || (_state === S.OFFLINE && !navigator.onLine)) {
      return Promise.resolve(false);
    }
    return new Promise((resolve) => {
      /** @type {ReturnType<typeof setTimeout> | undefined} */
      let timer;
      const waiter = {
        after: _fullCycleSeq,
        /** @param {boolean} ok */
        settle: (ok) => { clearTimeout(timer); resolve(ok); },
      };
      timer = setTimeout(() => _settleWaiters((w) => w === waiter, false), timeoutMs);
      _onceWaiters.push(waiter);
      if (!starting) requestSync();
    });
  }

  function getState()        { return _state; }
  // When the last cycle that could upload (not a receive-only pull) started and ended, and when the last one that ended
  // done started; 0 when none has.
  function lastFullSync() {
    return { startedAt: _lastFullSyncStartAt, endedAt: _lastFullSyncEndAt, okStartedAt: _okFullSyncStartAt };
  }
  // Sync stopped for the rest of this page because the account could not be settled (no sub, or remembering it failed);
  // settings says so (2단계 계획 해석 12). A page about to reload ("reloading") is not shown as held.
  function isHeld()          { return _session.held === "stopped"; }
  function getToken()        { return _token; }
  function getEmail()        { return _session.email ?? localStorage.getItem(SYNC_EMAIL_KEY); }
  function isEnabled()       { return _state !== S.DISABLED && _state !== S.ERROR; }
  function isAuthenticated() { return !!_token; }

  // Sign-out that keeps the file (the disconnect modal's 「파일 유지」, through drive-sync.js): this device's credentials
  // go — the access token leaves memory (disable() → _stopSync) and the saved refresh token leaves IDB, so the next
  // start lands in NEEDS_CONSENT rather than signing in again as that account — and sync stops. The data, the
  // remembered account and Drive's files stay (ADR-082 §1). Nothing is revoked at Google: its /revoke ends the account's
  // whole grant to the app, so every other device's sign-in would end too (ADR-081 §6).
  function signOut() {
    L.log({ kind: "ACTION", event: "SIGN_OUT" });
    void window.refreshStore?.clearRefreshToken().catch(() => {});
    localStorage.removeItem(SYNC_EMAIL_KEY);
    localStorage.setItem(SYNC_ENABLED_KEY, "0");
    disable();
  }

  // "파일도 삭제" disconnect (bookmark.js; drive-sync.js has already cleared what would outlive a page closed mid-delete —
  // the IDB refresh token, the sign-in flag, the account keys — and signOut() follows). 2단계 계획 해석 11:
  //   1. The settled account is checked and sync stops: the token leaves `_token` — settings draws "연결" at once, no new
  //      cycle starts, a running one stops at its next await (_leftSyncing).
  //   2. It waits for the sync lock, CYCLE_WAIT_MS at most (35 s: one Drive request's limit and 5 s more; a hung request
  //      in another tab must not hold the sign-out).
  //      Without Web Locks it waits as long for this page's running cycle.
  //   3. Inside the lock one ordinary cycle runs, so an edit not uploaded yet goes up first. Its deps differ from a sync's:
  //      the token read before the stop, `isLive` always true, `accountMoved` without the reload. A 401 gets one quiet
  //      refresh with `refreshToken` and the cycle runs again; a cycle that made a new device id (rerun) runs once more.
  //   4-5. syncCycle.finishDelete: unconfirmed unless that cycle is done with nothing pending; then the delete request in
  //      this device's info file when another device's file is listed, or else every sync.json of this host and every
  //      file of this device deleted (cycle.js, ADR-081 §6).
  //   6. Nothing is revoked at Google: its /revoke ends the account's whole grant to the app, so every other device's
  //      sign-in would end too (ADR-081 §6). The token is dropped with this page (step 1 took it out of `_token`).
  // Resolves true when the request was written or the files deleted, false when that could not be confirmed, null when
  // there was nothing to do (not connected). Why it was not confirmed is logged as DELETE_UNCONFIRMED.
  //
  // ADR-082 §3: Drive is touched only with a token whose account is settled as the remembered one. Before that (the
  // user signed in with another account and userinfo has not answered, or failed) settings still shows the remembered
  // account's email, and the files would be the signed-in account's: no Drive request, false (unconfirmed). The
  // token is dropped all the same, and not revoked, as everywhere else on this path.
  /**
   * @param {{ refreshToken?: string | null }} [opts]
   * @returns {Promise<boolean | null>}
   */
  async function deleteRemoteFile({ refreshToken = null } = {}) {
    let token = _token;
    if (!token) return null;
    // Read before _stopSync drops the token.
    const settledHash = _session.settledToken === token && A.rememberedHash() === _session.settledHash && A.writable()
      ? _session.settledHash : null;
    _stopSync({ type: "DELETE_REMOTE_FILE" });   // a stopped cycle uploads nothing more
    if (!settledHash) {
      L.log({ kind: "ERROR", event: "DELETE_UNCONFIRMED", reason: "account_unsettled" });
      // The disconnect still ends this page's sign-in, as 「파일 유지」 does: _stopSync dropped the token, and it is not
      // revoked at Google (that would end every other device's sign-in too, ADR-081 §6).
      return false;
    }

    let refreshed = false;
    // One quiet refresh on the first 401 — no state change; the new token lives only in this function and is dropped
    // when it returns, unrevoked like the old one (ADR-081 §6). The stored refresh token may be another tab's sign-in of
    // another account (ADR-082 §3): the new token is used only when its userinfo is the settled account's. Otherwise it
    // is left alone (that tab's sign-in is live) and the 401 stands.
    const refresh = async () => {
      if (!refreshToken || refreshed) return false;
      refreshed = true;
      const resp = await T.refreshAccessToken(refreshToken, /** @type {string} */ (window._syncClientId));
      L.log({ kind: "ACTION", event: "DELETE_TOKEN_REFRESH", ok: resp.ok, ...(resp.ok ? {} : { status: resp.status }) });
      if (!resp.ok || !(await _isSettledAccount(resp.access_token, settledHash))) return false;
      token = resp.access_token;
      return true;
    };
    /** @returns {import("../types.js").CycleDeps} */
    const deps = () => ({
      token: /** @type {string} */ (token),
      pull: false,
      account: settledHash,
      appVersion: String(window.appVersion ?? ""),
      isLive: () => true,
      // The account moved meanwhile (another tab signed in with another): nothing more goes to Drive. No reload: the
      // page is signing out.
      accountMoved: (at) => {
        if (A.rememberedHash() === settledHash && A.writable()) return false;
        L.log({ kind: "ACTION", event: "DELETE_ACCOUNT_MOVED", at });
        return true;
      },
      apply: (merged, hadRemoteChanges, before) => _applyMergedDoc(merged, hadRemoteChanges, false, before),
    });
    // Steps 3-5, inside the lock: null when confirmed, else why not.
    /** @returns {Promise<string | null>} */
    const inLock = async () => {
      // A device holding planted test data (ADR-110 §3) sends nothing, the delete's last upload included.
      if (_devSeedHeld()) return "dev_seed";
      const C = window.syncCycle;
      let reran = false;
      let outcome = await C.run(deps());
      for (;;) {
        if (outcome.type === "fail" && outcome.reason === "401" && await refresh()) outcome = await C.run(deps());
        else if (outcome.type === "done" && outcome.rerun && !reran) { reran = true; outcome = await C.run(deps()); }
        else break;
      }
      if (outcome.type !== "done") return outcome.type === "fail" ? `cycle_${outcome.reason}` : "cycle_ended";
      let fin = await C.finishDelete(deps(), outcome);
      if (!fin.ok && fin.reason === "401" && await refresh()) fin = await C.finishDelete(deps(), outcome);
      return fin.ok ? null : (fin.reason ?? "unknown");
    };

    /** @type {string | null} */
    let unconfirmed;
    try {
      unconfirmed = await _underDeleteLock(inLock);
    } catch (err) {
      unconfirmed = `exception: ${err instanceof Error ? err.message : String(err)}`;
    }
    if (unconfirmed) L.log({ kind: "ERROR", event: "DELETE_UNCONFIRMED", reason: unconfirmed });
    return unconfirmed === null;
  }

  // Runs `fn` under the sync lock, asked for at most CYCLE_WAIT_MS (2단계 계획 해석 11의 2): what it returns, or why it
  // did not run. Without Web Locks, after this page's running cycle has ended within that time.
  /** @param {() => Promise<string | null>} fn @returns {Promise<string | null>} */
  async function _underDeleteLock(fn) {
    const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
    if (!locks || typeof locks.request !== "function") {
      return (await _settles(_cycleDone, CYCLE_WAIT_MS)) ? fn() : "cycle_still_running";
    }
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), CYCLE_WAIT_MS);
    let granted = false;
    try {
      return await locks.request(SYNC_LOCK_NAME, { signal: ctl.signal }, () => {
        granted = true;
        clearTimeout(timer);
        return fn();
      });
    } catch (err) {
      if (!granted && ctl.signal.aborted) return "lock_timeout";
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  // Whether `token` belongs to the account whose hash is `hash` (userinfo). A failed request is not that account.
  /** @param {string} token @param {string} hash @returns {Promise<boolean>} */
  async function _isSettledAccount(token, hash) {
    /** @type {import("../types.js").UserInfoResult} */
    let info;
    try { info = await T.fetchUserInfo(token); } catch { info = { ok: false, status: 0, email: null, sub: null }; }
    const same = !!info.ok && !!info.sub && (await A.accountHash(info.sub)) === hash;
    if (!same) L.log({ kind: "ACTION", event: "DELETE_TOKEN_ACCOUNT", reason: info.ok ? "other_account" : `userinfo_${info.status}` });
    return same;
  }

  /**
   * True when `p` settles within `ms`, false when the time runs out first (the timer is cleared either way).
   * @param {Promise<unknown>} p
   * @param {number} ms
   * @returns {Promise<boolean>}
   */
  function _settles(p, ms) {
    return new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), ms);
      const done = () => { clearTimeout(timer); resolve(true); };
      p.then(done, done);
    });
  }

  return { enable, disable, signOut, requestSync, syncOnce, dispatch,
           acceptRedirectCode,
           getState, lastFullSync, isHeld, getToken, getEmail, isEnabled, isAuthenticated, deleteRemoteFile };
}

window.createSyncMachine = createSyncMachine;
window._syncScope = SCOPE;
window._syncRedirectAttemptsKey = REDIRECT_ATTEMPTS_KEY;

// ESM module marker (ADR-019). No runtime effect; signals TypeScript that
// this file is module-scoped, isolating function/typedef names.
export {};
