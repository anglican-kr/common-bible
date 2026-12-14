// @ts-check
// ── The account this device syncs with (ADR-082) ──────────────────────────────
// Whatever account signs in, this device's data merges into its sync file (ADR-082 §1). This module remembers the
// account the device synced with last (§2): when a token's account is another one, or the first one, it clears what
// this device noted about the previous account's file before any Drive request, then remembers the new account.
//
// localStorage:
//   "bible-sync-account"  { hash } — this device, never uploaded. Fields other than `hash` are ignored (a branch build
//                         wrote { hash, email }).
//
// The body is a function scope: the unit harness loads this file next to store-v2.js in one vm context as a classic
// script, where top-level names of the two files would collide.

(function () {
  const ACCOUNT_KEY = "bible-sync-account";
  // The previous account's file bookkeeping (ADR-082 §2): the sync.json cache (state-machine.js CACHE_*_KEY) and the
  // base id list (store-v2.js _BASE_KEY). Both name that account's file id, wrong for another account.
  const CACHE_PREFIX = "bible-drive-cache-";
  const BASE_IDS_KEY = "bible-drive-base-ids";

  // ── Account hash ────────────────────────────────────────────────────────────

  // The first 32 hex digits of the SHA-256 of Google's stable user id (`sub`, ADR-082 §2). Only the hash is kept.
  /** @param {string} sub @returns {Promise<string>} */
  async function accountHash(sub) {
    if (typeof sub !== "string" || sub === "") throw new TypeError("accountHash: sub must be a non-empty string");
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(sub));
    let hex = "";
    for (const b of new Uint8Array(digest)) hex += b.toString(16).padStart(2, "0");
    return hex.slice(0, 32);
  }

  // ── The remembered account ──────────────────────────────────────────────────

  // The hash in a stored value; null when missing or damaged.
  /** @param {string | null} raw @returns {string | null} */
  function hashIn(raw) {
    let v;
    try { v = JSON.parse(raw ?? "null"); } catch { return null; }
    const hash = v !== null && typeof v === "object" && !Array.isArray(v) ? v.hash : null;
    return typeof hash === "string" && hash !== "" ? hash : null;
  }

  /** @returns {string | null} the remembered account's hash, null when none */
  function rememberedHash() {
    let raw = null;
    try { raw = localStorage.getItem(ACCOUNT_KEY); } catch {}
    return hashIn(raw);
  }

  // The account this page read when it loaded, or settled itself. Its writes go to that account's data only.
  let knownHash = rememberedHash();

  // Settles the token's account `hash` (ADR-082 §2), before the state machine's first Drive request with that token:
  //   "same"    the remembered account — nothing changes;
  //   "adopted" another account or the first one — `hash` is remembered and becomes the account this page knows;
  //             only when another account was remembered are the sync cache and the base ids cleared first. The device's data and device id stay: the sync
  //             that follows merges them into this account's file. Cleared before written: stopped in between, the
  //             remembered account is still the previous one and the next sign-in clears again;
  //   "failed"  the browser refused a step — the state machine stops sync for the session.
  /** @param {string} hash @returns {"same" | "adopted" | "failed"} */
  function settle(hash) {
    const remembered = rememberedHash();
    if (remembered === hash) return "same";
    try {
      // Only another remembered account's bookkeeping is wrong for this one. With none remembered (the first sign-in,
      // or the first run of this version on a device that was signed in) the cache is most likely this account's own:
      // a stale file id answers 404 and is dropped, and the base list is kept per file id anyway.
      if (remembered !== null) {
        /** @type {string[]} */
        const cache = [];
        for (let i = 0; i < localStorage.length; i++) {
          const k = localStorage.key(i);
          if (k !== null && k.startsWith(CACHE_PREFIX)) cache.push(k);
        }
        for (const k of cache) localStorage.removeItem(k);
        localStorage.removeItem(BASE_IDS_KEY);
      }
      localStorage.setItem(ACCOUNT_KEY, JSON.stringify({ hash }));
    } catch { return "failed"; }
    knownHash = hash;
    return "adopted";
  }

  // ── One at a time across tabs ───────────────────────────────────────────────

  const LOCK_NAME = "bible-sync-account";

  // Web Locks across tabs, so two tabs do not settle at once; without them (iOS before 15.4) fn runs as is.
  /**
   * @template T
   * @param {() => Promise<T>} fn
   * @returns {Promise<T>}
   */
  function withAccountLock(fn) {
    const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
    if (!locks || typeof locks.request !== "function") return fn();
    return locks.request(LOCK_NAME, () => fn());
  }

  // ── Pages that may no longer write (ADR-082 §2) ─────────────────────────────

  // Whether this page may write the account's data: the remembered account is the one this page knows. Another tab's
  // settle of another account ends it: this page's memory (the bookmark tree, the token) is the previous account's.
  /** @returns {boolean} */
  function writable() {
    return rememberedHash() === knownHash;
  }

  // A `storage` event (another tab's write) after which this page must reload: the remembered account changed (none →
  // an account included). A missing or damaged value counts as none.
  /** @param {{ key: string | null, oldValue: string | null, newValue: string | null }} e @returns {boolean} */
  function reloadsOnStorage({ key, oldValue, newValue }) {
    if (key !== ACCOUNT_KEY) return false;
    return hashIn(oldValue) !== hashIn(newValue);
  }

  window.syncAccounts = {
    ACCOUNT_KEY,
    accountHash,
    rememberedHash, settle,
    withAccountLock,
    writable, reloadsOnStorage,
  };
})();

// Marker so TypeScript treats this file as an ES module, as the other sync files (store-v2.js).
export {};
