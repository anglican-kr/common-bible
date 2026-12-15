// @ts-check
// ── Sync Transport ────────────────────────────────────────────────────────────
// Pure functions: no global state, token passed as argument.
// Each function returns structured results rather than throwing on HTTP errors,
// so callers (state machine) can decide how to handle each status code.
//
// Phase 2h 단계 4 이후 — OAuth는 PKCE Authorization Code 단일 경로.
// GIS Token Client / FedCM / Implicit Flow wrapper는 모두 제거됐다.

/** @typedef {import("../types.js").RedirectCallbackResult} RedirectCallbackResult */
/** @typedef {import("../types.js").DriveListedFile}        DriveListedFile */
/** @typedef {import("../types.js").DriveListResult}        DriveListResult */
/** @typedef {import("../types.js").DriveFileDownload}      DriveFileDownload */
/** @typedef {import("../types.js").DriveFileUpload}        DriveFileUpload */

const DRIVE_API = "https://www.googleapis.com/drive/v3";
const DRIVE_UPLOAD_API = "https://www.googleapis.com/upload/drive/v3";
const _OAUTH_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth";
// Same-origin proxy. nginx (`location /oauth/token`) appends client_secret to
// the request body and forwards to https://oauth2.googleapis.com/token. This
// keeps client_secret out of the SPA bundle, git history, and GitHub's secret
// scanner — only the server has it.
const _OAUTH_TOKEN_URL = "/oauth/token";
const _OAUTH_REVOKE_URL = "https://oauth2.googleapis.com/revoke";

// Hostnames that must bypass the service worker cache (Drive + OAuth).
/** @type {readonly string[]} */
const DRIVE_HOSTNAMES = [
  "www.googleapis.com",
  "content.googleapis.com",
  "oauth2.googleapis.com",
];

// ── Platform detection ───────────────────────────────────────────────────────
// Kept because drive-sync / state-machine consumers still distinguish iOS for
// non-auth reasons (e.g. PWA install hints elsewhere). The PKCE redirect path
// is identical across platforms.

/** @returns {boolean} */
function isIOS() {
  const ua = navigator.userAgent;
  if (/iPhone|iPod/.test(ua)) return true;
  if (/iPad/.test(ua)) return true;
  // iPadOS 13+ reports MacIntel UA but exposes touch.
  if (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1) return true;
  return false;
}

// ── PKCE Authorization Code Flow ─────────────────────────────────────────────
// Implements RFC 7636. All platforms (desktop, Android, iOS) share this path.
//
// Flow:
//   1. generatePKCEPair() → {verifier, challenge} where challenge = b64url(SHA-256(verifier))
//   2. beginRedirectAuth() persists verifier+nonce, navigates to Google's
//      auth endpoint with code_challenge=<challenge>, response_type=code.
//   3. After Google redirects back with ?code=...&state=..., consumeRedirectCallback()
//      validates nonce, returns {code, verifier, ...}.
//   4. exchangeCodeForToken(code, verifier) POSTs to /token endpoint, gets back
//      {access_token, refresh_token, expires_in}.
//   5. Later, refreshAccessToken(refreshToken) silently mints new access tokens
//      without any UI — handles refresh-token rotation when present.
//
// The sessionStorage key value retains the historical "-pkce" suffix so that
// any in-flight PKCE callback at the moment of a future deploy is still
// matched. The legacy "bible-drive-redirect-state" key (Implicit Flow,
// Phase 2f) was removed in Phase 2h step 4 along with consumeRedirectCallback's
// implicit-flow ancestor.

const _REDIRECT_STATE_KEY = "bible-drive-redirect-state-pkce";
const _REDIRECT_STATE_MAX_AGE_MS = 10 * 60 * 1000;

// Snapshot of session-history length taken right before the page navigates to
// Google. The state machine reads this after a successful callback to compute
// how many history entries the Google round trip added, so a single back-press
// from the app can jump directly to the page the user was on BEFORE clicking
// "연결". Held in its own key so consumeRedirectCallback's single-use cleanup
// of the OAuth state doesn't accidentally remove it.
const _BACK_NAV_KEY = "bible-drive-back-nav-context";

/** @returns {string} */
function _genNonce() {
  const buf = new Uint8Array(32);
  crypto.getRandomValues(buf);
  return Array.from(buf, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Encode bytes as base64url-without-padding (RFC 4648 §5).
 * @param {Uint8Array} bytes
 * @returns {string}
 */
function _b64url(bytes) {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/**
 * @param {string} ascii
 * @returns {Promise<string>}
 */
async function _sha256Base64Url(ascii) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(ascii));
  return _b64url(new Uint8Array(buf));
}

/**
 * Generate a fresh PKCE verifier/challenge pair. Verifier is 43 base64url
 * characters (32 random bytes), well within the RFC 7636 §4.1 length range
 * of 43-128.
 * @returns {Promise<{ verifier: string; challenge: string }>}
 */
async function generatePKCEPair() {
  const buf = new Uint8Array(32);
  crypto.getRandomValues(buf);
  const verifier = _b64url(buf);
  const challenge = await _sha256Base64Url(verifier);
  return { verifier, challenge };
}

/**
 * Begin OAuth 2.0 Authorization Code Flow with PKCE. Page navigates away
 * immediately; never await. Persists verifier + nonce + returnTo in
 * sessionStorage for the callback handler.
 * @param {string} clientId
 * @param {string} scope
 * @param {{ prompt?: string }} [opts]
 * @returns {Promise<void>}
 */
async function beginRedirectAuth(clientId, scope, { prompt } = {}) {
  const { verifier, challenge } = await generatePKCEPair();
  const nonce = _genNonce();
  const returnTo = location.pathname + location.search;
  sessionStorage.setItem(_REDIRECT_STATE_KEY, JSON.stringify({
    nonce, verifier, returnTo, ts: Date.now(), flow: "pkce-v1",
  }));
  // Capture history.length BEFORE the redirect so the post-callback back-nav
  // guard can compute "Google flow entry count" and jump past them in one
  // history.go() rather than absorbing back-presses indefinitely.
  sessionStorage.setItem(_BACK_NAV_KEY, JSON.stringify({
    historyLengthAtRedirect: history.length,
    ts: Date.now(),
  }));

  const params = new URLSearchParams({
    response_type: "code",
    client_id: clientId,
    redirect_uri: location.origin + "/",
    scope,
    state: nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
    include_granted_scopes: "true",
    access_type: "offline",
  });
  if (prompt) params.set("prompt", prompt);
  const hint = localStorage.getItem("bible-drive-sync-email");
  if (hint) params.set("login_hint", hint);

  // Use href (not replace) so back-navigation can return to the app.
  location.href = `${_OAUTH_AUTH_URL}?${params}`;
}

// Synchronous PKCE callback consumption — must run before routing reads
// location. Code-flow callbacks arrive in the query string (?code=...&state=...).
//
// Returns null if no PKCE callback in URL, validation result otherwise. The
// code+verifier pair is single-use: caller must immediately POST them to the
// token endpoint via exchangeCodeForToken.
//
// Important: state nonce is verified BEFORE sessionStorage is consumed. A
// crafted URL like `?error=access_denied&state=anything` (no real OAuth
// initiation behind it) must not be able to clobber a legitimate in-flight
// OAuth state. Google echoes the state in both success and error responses,
// so requiring a match in both branches is correct per RFC 6749 §10.12.
/** @returns {RedirectCallbackResult | null} */
function consumeRedirectCallback() {
  const search = location.search;
  if (!search || search.length < 2) return null;
  const params = new URLSearchParams(search);
  const hasCode = params.has("code");
  const hasError = params.has("error");
  if (!hasCode && !hasError) return null;

  const raw = sessionStorage.getItem(_REDIRECT_STATE_KEY);
  // No saved state → can't validate; surface as error so callers can show
  // a clear message. (This branch only fires when ?code=... appears in URL
  // without our app having initiated the redirect — likely a stale link or
  // an attack attempt.)
  if (!raw) return { ok: false, reason: "no_state" };

  let saved;
  try {
    saved = JSON.parse(raw);
  } catch {
    // Corrupted state — safe to discard (nothing to preserve).
    sessionStorage.removeItem(_REDIRECT_STATE_KEY);
    return { ok: false, reason: "bad_state" };
  }

  if (saved.flow !== "pkce-v1") return null; // not our callback (forward-compat)

  // Validate nonce BEFORE consuming. Mismatch → leave sessionStorage intact
  // so a real callback that arrives shortly after can still validate.
  const returnedState = params.get("state");
  if (!returnedState || returnedState !== saved.nonce) {
    return { ok: false, reason: "state_mismatch" };
  }

  // State matched — single-use consume.
  sessionStorage.removeItem(_REDIRECT_STATE_KEY);
  const returnTo = saved.returnTo || "/";

  if (Date.now() - saved.ts > _REDIRECT_STATE_MAX_AGE_MS) {
    return { ok: false, reason: "state_expired", returnTo };
  }

  if (hasError) return { ok: false, reason: params.get("error") ?? "unknown_error", returnTo };

  const code = params.get("code");
  if (!code) return { ok: false, reason: "empty_code", returnTo };
  if (typeof saved.verifier !== "string" || !saved.verifier) {
    return { ok: false, reason: "missing_verifier", returnTo };
  }

  return { ok: true, code, verifier: saved.verifier, returnTo };
}

/**
 * Exchange an authorization code for an access + refresh token pair. Called
 * once per sign-in (or re-consent). Never throws — returns a structured result.
 *
 * Google's "Web application" OAuth client requires client_secret on /token
 * (RFC 7636 deviation). To keep the secret out of the SPA bundle and git
 * history, this POSTs to a same-origin nginx proxy at /oauth/token, which
 * injects client_secret server-side before forwarding to Google.
 *
 * @param {string} code
 * @param {string} verifier
 * @param {string} clientId
 * @returns {Promise<import("../types.js").TokenExchangeResponse>}
 */
async function exchangeCodeForToken(code, verifier, clientId) {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    code_verifier: verifier,
    client_id: clientId,
    redirect_uri: location.origin + "/",
  });
  try {
    const res = await fetch(_OAUTH_TOKEN_URL, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
    });
    /** @type {Record<string, unknown>} */
    let json;
    try { json = await res.json(); } catch { json = {}; }
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: typeof json.error === "string" ? json.error : "http_error",
      };
    }
    return {
      ok: true,
      access_token: typeof json.access_token === "string" ? json.access_token : "",
      refresh_token: typeof json.refresh_token === "string" ? json.refresh_token : "",
      expires_in: typeof json.expires_in === "number" ? json.expires_in : 3600,
      scope: typeof json.scope === "string" ? json.scope : "",
    };
  } catch {
    return { ok: false, status: 0, error: "network" };
  }
}

/**
 * Mint a fresh access token from a stored refresh token. Google may rotate the
 * refresh token; if the response includes a new one we surface it so the
 * caller can persist the rotated value (failing to do so means the OLD token
 * stays valid for ~24h then breaks). If absent, the original refresh token
 * remains valid and the caller should NOT overwrite it.
 *
 * Posts to the same-origin /oauth/token proxy (see exchangeCodeForToken) which
 * injects client_secret server-side.
 *
 * Gives up after DRIVE_TIMEOUT_MS, the request and the body read alike, and ends as the network failure: 「파일도 삭제」
 * refreshes on a 401 inside the sync lock, so an answer that never comes would keep every other tab from syncing.
 *
 * @param {string} refreshToken
 * @param {string} clientId
 * @returns {Promise<import("../types.js").RefreshTokenResponse>}
 */
async function refreshAccessToken(refreshToken, clientId) {
  const body = new URLSearchParams({
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: clientId,
  });
  /** @returns {import("../types.js").RefreshTokenResponse} */
  const network = () => ({ ok: false, status: 0, error: "network" });
  return _driveTimed(async (signal) => {
    try {
      /** @type {RequestInit} */
      const init = {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body,
      };
      if (signal) init.signal = signal;
      const res = await fetch(_OAUTH_TOKEN_URL, init);
      /** @type {Record<string, unknown>} */
      let json;
      try { json = await res.json(); } catch { json = {}; }
      if (!res.ok) {
        return {
          ok: false,
          status: res.status,
          error: typeof json.error === "string" ? json.error : "http_error",
        };
      }
      return {
        ok: true,
        access_token: typeof json.access_token === "string" ? json.access_token : "",
        // Only present when Google rotates — caller checks for non-null/non-empty.
        refresh_token: typeof json.refresh_token === "string" && json.refresh_token
          ? json.refresh_token : null,
        expires_in: typeof json.expires_in === "number" ? json.expires_in : 3600,
      };
    } catch {
      return network();
    }
  }, network);
}

// Revoke an access (or refresh) token via Google's /revoke endpoint. Best
// effort — never throws. Used by signOut() for explicit credential cleanup.
/** @param {string | null} token */
function revokeToken(token) {
  if (!token) return;
  try {
    void fetch(`${_OAUTH_REVOKE_URL}?token=${encodeURIComponent(token)}`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
    }).catch(() => {});
  } catch (_) {}
}

// ── User info ─────────────────────────────────────────────────────────────────

// The account the token belongs to (ADR-082 §3): the state machine waits for this before any Drive request, so it never
// throws and gives up after USERINFO_TIMEOUT_MS. `ok` is a 2xx with a readable body; `status` 0 is a network error, an
// unreadable body or the time limit. `sub` (Google's stable user id) or `email` may be missing from a 2xx: null then.
const USERINFO_TIMEOUT_MS = 15_000;

/**
 * @param {string} token
 * @returns {Promise<import("../types.js").UserInfoResult>}
 */
async function fetchUserInfo(token) {
  /** @param {number} status @returns {import("../types.js").UserInfoResult} */
  const failed = (status) => ({ ok: false, status, email: null, sub: null });
  const ctrl = typeof AbortController === "function" ? new AbortController() : null;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  // A timer rather than AbortSignal.timeout: it ends the wait where AbortController is missing too.
  /** @type {Promise<import("../types.js").UserInfoResult>} */
  const timedOut = new Promise((resolve) => {
    timer = setTimeout(() => { ctrl?.abort(); resolve(failed(0)); }, USERINFO_TIMEOUT_MS);
  });
  const request = (async () => {
    try {
      /** @type {RequestInit} */
      const init = { headers: { Authorization: `Bearer ${token}` } };
      if (ctrl) init.signal = ctrl.signal;
      const r = await fetch("https://www.googleapis.com/oauth2/v3/userinfo", init);
      if (!r.ok) return failed(r.status);
      let info;
      try { info = await r.json(); } catch { return failed(0); }
      /** @param {unknown} v */
      const str = (v) => (typeof v === "string" && v !== "" ? v : null);
      return { ok: true, status: r.status, email: str(info?.email), sub: str(info?.sub) };
    } catch { return failed(0); }
  })();
  try {
    return await Promise.race([request, timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

// ── Drive API primitives ──────────────────────────────────────────────────────

// Every Drive request gives up after DRIVE_TIMEOUT_MS and ends as status 0 (2단계 계획 전체 제약). The sync cycle holds the
// `bible-drive-sync` lock across its requests, so one that never answers would keep every other tab from syncing.
const DRIVE_TIMEOUT_MS = 30_000;

/**
 * Run one Drive operation (the request and the reading of its body) under DRIVE_TIMEOUT_MS; refreshAccessToken uses it too. `run` gets the signal to hand to
 * fetch; past the limit the request is aborted and `onTimeout()` is the result. A timer rather than AbortSignal.timeout, as in
 * fetchUserInfo: it ends the wait where AbortController is missing too.
 * @template T
 * @param {(signal: AbortSignal | undefined) => Promise<T>} run
 * @param {() => T} onTimeout
 * @returns {Promise<T>}
 */
async function _driveTimed(run, onTimeout) {
  const ctrl = typeof AbortController === "function" ? new AbortController() : null;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  /** @type {Promise<T>} */
  const timedOut = new Promise((resolve) => {
    timer = setTimeout(() => { ctrl?.abort(); resolve(onTimeout()); }, DRIVE_TIMEOUT_MS);
  });
  try {
    return await Promise.race([run(ctrl?.signal), timedOut]);
  } finally {
    clearTimeout(timer);
  }
}

// Returns { res, status, ok } — never throws on HTTP errors, only on network-level failures (no connection, an aborted
// request). It has no time limit of its own: every caller runs it inside _driveTimed and passes its `signal`, so the limit
// covers the body read too. Not exported for that reason.
/**
 * @param {string} path
 * @param {{ token: string, method?: string, signal?: AbortSignal }} opts
 * @returns {Promise<{ res: Response, status: number, ok: boolean }>}
 */
async function driveFetch(path, { token, method = "GET", signal }) {
  /** @type {RequestInit} */
  const opts = { method, headers: { Authorization: `Bearer ${token}` } };
  if (signal) opts.signal = signal;
  const res = await fetch(`${DRIVE_API}${path}`, opts);
  return { res, status: res.status, ok: res.ok };
}

/** @param {unknown} v @returns {string | null} */
const _str = (v) => (typeof v === "string" ? v : null);

// ── Per-device files (2단계 계획 작업 3) ──────────────────────────────────────

const _LIST_FIELDS = "nextPageToken,files(id,name,md5Checksum,version,modifiedTime,createdTime)";

// Every file in appDataFolder, every page. No `q`: the cycle sorts the names itself (drive-files.js), and a file it does not
// know is still listed so it is never taken for "missing". A page that fails fails the whole listing (status, `files: []`) —
// a partial list would read as files gone from Drive. An unreadable body is status 0.
/**
 * @param {string} token
 * @returns {Promise<DriveListResult>}
 */
function listAppFiles(token) {
  /** @param {number} status @returns {DriveListResult} */
  const failed = (status) => ({ status, files: [] });
  return _driveTimed(async (signal) => {
    try {
      /** @type {DriveListedFile[]} */
      const files = [];
      /** @type {string | null} */
      let pageToken = null;
      let status = 0;
      do {
        const params = new URLSearchParams({ spaces: "appDataFolder", pageSize: "1000", fields: _LIST_FIELDS });
        if (pageToken) params.set("pageToken", pageToken);
        const r = await driveFetch(`/files?${params}`, { token, signal });
        if (!r.ok) return failed(r.status);
        status = r.status;
        let data;
        try { data = await r.res.json(); } catch { return failed(0); }
        for (const f of Array.isArray(data?.files) ? data.files : []) {
          if (typeof f?.id !== "string" || typeof f?.name !== "string") continue;
          files.push({
            id: f.id,
            name: f.name,
            md5: _str(f.md5Checksum),
            version: _str(f.version),
            modifiedTime: _str(f.modifiedTime),
            createdTime: _str(f.createdTime),
          });
        }
        pageToken = typeof data?.nextPageToken === "string" && data.nextPageToken !== "" ? data.nextPageToken : null;
      } while (pageToken);
      return { status, files };
    } catch { return failed(0); }
  }, () => failed(0));
}

// A file's content, parsed as JSON. `body` is null on any failure; a 2xx whose body cannot be read is status 0. One that
// arrived whole but is no JSON is marked `unreadable` as well: still a failed download (a body cut on the way may look
// the same), but the cycle logs it once so a damaged file shows in the diagnostics (2단계 계획 작업 5).
/**
 * @param {string} token
 * @param {string} id
 * @returns {Promise<DriveFileDownload>}
 */
function downloadFile(token, id) {
  /** @param {number} status @returns {DriveFileDownload} */
  const failed = (status) => ({ status, body: null });
  return _driveTimed(async (signal) => {
    try {
      const r = await driveFetch(`/files/${encodeURIComponent(id)}?alt=media`, { token, signal });
      if (!r.ok) return failed(r.status);
      /** @type {unknown} */
      let body;
      try { body = await r.res.json(); } catch (err) {
        // By name: the error may come from another realm (a test's fetch).
        return /** @type {{ name?: unknown } | null} */ (err)?.name === "SyntaxError" ? { ...failed(0), unreadable: true } : failed(0);
      }
      return { status: r.status, body };
    } catch { return failed(0); }
  }, () => failed(0));
}

const _UPLOAD_FIELDS = "fields=id,version,md5Checksum";

// Write `text` to the file `id` (PATCH, media upload), or create `name` in appDataFolder (multipart POST) when there is no id.
// `file` is the id, version and md5 from a 2xx answer (null if the body cannot be read: the write happened all the same);
// a non-2xx status passes through — 404 for an id that no longer exists, so the cycle can create the file anew.
/**
 * @param {string} token
 * @param {{ id?: string, name: string, text: string }} upload
 * @returns {Promise<DriveFileUpload>}
 */
function uploadFile(token, { id, name, text }) {
  /** @param {number} status @returns {DriveFileUpload} */
  const failed = (status) => ({ ok: false, status, file: null });
  return _driveTimed(async (signal) => {
    try {
      /** @type {RequestInit} */
      let init;
      /** @type {string} */
      let url;
      if (id) {
        url = `${DRIVE_UPLOAD_API}/files/${encodeURIComponent(id)}?uploadType=media&${_UPLOAD_FIELDS}`;
        init = {
          method: "PATCH",
          headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
          body: text,
        };
      } else {
        url = `${DRIVE_UPLOAD_API}/files?uploadType=multipart&${_UPLOAD_FIELDS}`;
        const form = new FormData();
        form.append("metadata", new Blob([JSON.stringify({ name, parents: ["appDataFolder"] })], { type: "application/json" }));
        form.append("file", new Blob([text], { type: "application/json" }));
        init = { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form };
      }
      if (signal) init.signal = signal;
      const res = await fetch(url, init);
      if (!res.ok) return failed(res.status);
      /** @type {DriveFileUpload["file"]} */
      let file = null;
      try {
        const meta = await res.json();
        if (typeof meta?.id === "string") {
          file = { id: meta.id, version: _str(meta.version), md5: _str(meta.md5Checksum) };
        }
      } catch { /* body unreadable — the write happened; the next listing shows the file */ }
      return { ok: true, status: res.status, file };
    } catch { return failed(0); }
  }, () => failed(0));
}

// ── The change list (ADR-081 §2) ──────────────────────────────────────────────
// A receive-only cycle asks it whether anything changed in appDataFolder since a page token, before it lists. The
// listing stays the only way to find which files changed: these two only decide whether to list.

/** @param {unknown} x @returns {x is Record<string, unknown>} */
const _isRecord = (x) => x !== null && typeof x === "object" && !Array.isArray(x);

// Drive's reason for a refusal: `error.errors[0].reason`, else `error.status` (the same reading as drive-check.js
// reasonOf), only when it is one word. Read only for a 403, where it tells a rate limit from a missing permission; null
// when the body arrived whole but is no JSON. A body cut while it was read throws, as in _changeBody: the caller's
// status 0, so a pull waits instead of taking a cut rate-limit answer for another 403 (PR #959 리뷰).
/** @param {Response} res @returns {Promise<string | null>} */
async function _errorReason(res) {
  /** @type {any} */
  let body;
  try { body = await res.json(); } catch (err) {
    if (/** @type {{ name?: unknown } | null} */ (err)?.name === "SyntaxError") return null;
    throw err;
  }
  const r = body?.error?.errors?.[0]?.reason ?? body?.error?.status;
  return typeof r === "string" && /^[A-Za-z_]{1,64}$/.test(r) ? r : null;
}

const _RATE_LIMIT_REASONS = ["rateLimitExceeded", "userRateLimitExceeded"];

// A 2xx body of the change list, parsed. `undefined` when it arrived whole but is no JSON (a SyntaxError, by name: the
// error may come from another realm, as in downloadFile); any other error (the connection cut while reading) throws.
/** @param {Response} res @returns {Promise<unknown>} */
async function _changeBody(res) {
  try { return await res.json(); } catch (err) {
    if (/** @type {{ name?: unknown } | null} */ (err)?.name === "SyntaxError") return undefined;
    throw err;
  }
}

// Whether Drive asks to wait: no answer (status 0: a network failure, an unreadable body, the time limit), 429, a 5xx, or a
// 403 whose reason is a rate limit (Drive's guide: back off and try again later). A receive-only cycle that meets one
// ends there rather than make more requests (ADR-079 §1); the next pull, 30-40 s later, is its retry. Any other failure
// (400, 404, 410, another 403) says the request itself is wrong, and waiting would not change the answer.
/** @param {number} status @param {string | null} reason @returns {boolean} */
function asksToWait(status, reason) {
  return status === 0 || status === 429 || status >= 500 || (status === 403 && reason !== null && _RATE_LIMIT_REASONS.includes(reason));
}

// The change list's position now (`changes/startPageToken`; no `spaces`: the answer is the same for appDataFolder, measured
// 2026-12-15). `token` is null on any failure. A 2xx whose body has no startPageToken keeps its status with no token (a
// malformed answer, not a reason to wait); a body cut while it was read is status 0. `reason` is Drive's for a 403
// (_errorReason), null otherwise.
/**
 * @param {string} token
 * @returns {Promise<import("../types.js").DriveStartTokenResult>}
 */
function getStartPageToken(token) {
  /** @param {number} status @param {string | null} [reason] @returns {import("../types.js").DriveStartTokenResult} */
  const failed = (status, reason = null) => ({ status, token: null, reason });
  return _driveTimed(async (signal) => {
    try {
      const r = await driveFetch("/changes/startPageToken", { token, signal });
      if (!r.ok) return failed(r.status, r.status === 403 ? await _errorReason(r.res) : null);
      const data = await _changeBody(r.res);
      const start = _isRecord(data) ? data.startPageToken : undefined;
      return typeof start === "string" && start !== "" ? { status: r.status, token: start, reason: null } : failed(r.status);
    } catch { return failed(0); }
  }, () => failed(0));
}

const _CHANGE_FIELDS = "newStartPageToken,nextPageToken,changes(fileId)";
// The pages one check reads at most. The change log is the account's: changes to its other Drive files leave pages that are
// empty after the appDataFolder filter yet carry nextPageToken (PR #959 리뷰).
const CHANGE_PAGES_MAX = 5;

// Whether appDataFolder changed since `pageToken`. A page with a change is changed. An empty page with nextPageToken is
// followed, CHANGE_PAGES_MAX pages at most; still another page after them is taken as changed (the safe side: the caller
// lists). The last page's newStartPageToken after empty pages is nothing changed: `next` is that token for the next
// question. A 2xx that is neither (no `changes` list, no newStartPageToken, no JSON) is a failure with `changed` null and
// its status kept, never "nothing changed": a malformed answer, which waiting would not change. A body cut while it was
// read is status 0. `pages` is the requests sent; one time limit covers them all. `reason` is Drive's for a 403.
/**
 * @param {string} token
 * @param {string} pageToken
 * @returns {Promise<import("../types.js").DriveChangesResult>}
 */
function checkChanges(token, pageToken) {
  let pages = 0;
  /** @param {number} status @param {string | null} [reason] @returns {import("../types.js").DriveChangesResult} */
  const failed = (status, reason = null) => ({ status, changed: null, next: null, pages, reason });
  return _driveTimed(async (signal) => {
    try {
      let at = pageToken;
      for (;;) {
        const params = new URLSearchParams({ pageToken: at, spaces: "appDataFolder", pageSize: "100", fields: _CHANGE_FIELDS });
        pages++;
        const r = await driveFetch(`/changes?${params}`, { token, signal });
        if (!r.ok) return failed(r.status, r.status === 403 ? await _errorReason(r.res) : null);
        const data = await _changeBody(r.res);
        if (!_isRecord(data) || !Array.isArray(data.changes)) return failed(r.status);
        if (data.changes.length > 0) return { status: r.status, changed: true, next: null, pages, reason: null };
        const more = data.nextPageToken;
        if (typeof more === "string" && more !== "") {
          if (pages >= CHANGE_PAGES_MAX) return { status: r.status, changed: true, next: null, pages, reason: null };
          at = more;
          continue;
        }
        const next = data.newStartPageToken;
        return typeof next === "string" && next !== "" ? { status: r.status, changed: false, next, pages, reason: null } : failed(r.status);
      }
    } catch { return failed(0); }
  }, () => failed(0));
}

// Delete a file. Returns { ok, status } — 404 means it was already gone; 0 = network error or the time limit.
/**
 * @param {string} token
 * @param {string} fileId
 * @returns {Promise<{ ok: boolean, status: number }>}
 */
function deleteFile(token, fileId) {
  return _driveTimed(async (signal) => {
    try {
      const { ok, status } = await driveFetch(`/files/${encodeURIComponent(fileId)}`, { token, method: "DELETE", signal });
      return { ok, status };
    } catch { return { ok: false, status: 0 }; }
  }, () => ({ ok: false, status: 0 }));
}

window.syncTransport = {
  DRIVE_HOSTNAMES,
  isIOS,
  generatePKCEPair,
  beginRedirectAuth,
  consumeRedirectCallback,
  exchangeCodeForToken,
  refreshAccessToken,
  revokeToken,
  fetchUserInfo,
  DRIVE_TIMEOUT_MS,
  listAppFiles,
  downloadFile,
  uploadFile,
  deleteFile,
  getStartPageToken,
  checkChanges,
  CHANGE_PAGES_MAX,
  asksToWait,
};

// ESM module marker (ADR-019). No runtime effect; signals TypeScript that
// this file is module-scoped, isolating function/typedef names.
export {};
