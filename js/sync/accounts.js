// @ts-check
// ── The account this device syncs with (ADR-082) ──────────────────────────────
// One device, one Google account: the user data on this device belongs to the account it synced with last. This module
// remembers that account and decides, when a token arrives, whether its account is the same one, one to adopt the data
// as is (a first sign-in), or another account — then the state machine asks whether to replace this device's data.
//
// localStorage:
//   "bible-sync-account"  { hash, email } — this device, never uploaded. `hash` identifies the account (null until a
//                         sign-in on this version settled one); `email` is shown in the dialog only, as it can change.
//
// Loaded after store-v2.js (index.html) and reaches it through window.syncStoreV2 when a function runs.
// The body is a function scope: the unit harness loads this file next to store-v2.js in one vm context as a classic
// script, where top-level names of the two files would collide.

(function () {
  /** @typedef {import("../types.js").SyncAccountRecord} SyncAccountRecord */
  /** @typedef {import("../types.js").AccountDecision}   AccountDecision */

  const ACCOUNT_KEY = "bible-sync-account";
  // Mirrored from state-machine.js: the version before this one kept the signed-in email here while signed in.
  const SYNC_EMAIL_KEY = "bible-drive-sync-email";
  const CACHE_PREFIX = "bible-drive-cache-";

  const V2 = () => window.syncStoreV2;

  // ── Account hash ────────────────────────────────────────────────────────────

  // The first 32 hex digits of the SHA-256 of Google's stable user id (`sub`, ADR-082 §1). Only the hash is kept.
  /** @param {string} sub @returns {Promise<string>} */
  async function accountHash(sub) {
    if (typeof sub !== "string" || sub === "") throw new TypeError("accountHash: sub must be a non-empty string");
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(sub));
    let hex = "";
    for (const b of new Uint8Array(digest)) hex += b.toString(16).padStart(2, "0");
    return hex.slice(0, 32);
  }

  // ── The remembered account ──────────────────────────────────────────────────

  /** @param {unknown} x @returns {x is Record<string, unknown>} */
  const isRecord = (x) => x !== null && typeof x === "object" && !Array.isArray(x);

  /** @param {string | null} raw @returns {SyncAccountRecord | null} null when missing or damaged */
  function parse(raw) {
    let v;
    try { v = JSON.parse(raw ?? "null"); } catch { return null; }
    if (!isRecord(v)) return null;
    const { hash, email } = v;
    if (!(hash === null || (typeof hash === "string" && hash !== ""))) return null;
    if (typeof email !== "string") return null;
    return { hash, email };
  }

  // The record written at this start, kept in memory too: the start's write may be refused (a full storage).
  /** @type {SyncAccountRecord | null} */
  let memRecord = null;

  // The remembered account: the stored one, else the one this start meant to write, else none.
  /** @returns {SyncAccountRecord} */
  function read() {
    let raw = null;
    try { raw = localStorage.getItem(ACCOUNT_KEY); } catch {}
    return parse(raw) ?? memRecord ?? { hash: null, email: "" };
  }

  /** @param {SyncAccountRecord} rec @returns {boolean} false when the browser refused the write */
  function write(rec) {
    try {
      localStorage.setItem(ACCOUNT_KEY, JSON.stringify(rec));
      return true;
    } catch { return false; }
  }

  // At app start, before anything on this load writes the data (app.js ACCOUNT_START). A device updated from the version
  // before this one has no record: the email that version left is the last account's (ADR-082 §1). That version keeps it
  // only while signed in, so a device signed out there starts with no email and merges silently (§2).
  function ensureRecord() {
    let stored = null;
    try { stored = localStorage.getItem(ACCOUNT_KEY); } catch { return; }
    if (stored !== null) return;
    let email = "";
    try { email = localStorage.getItem(SYNC_EMAIL_KEY) ?? ""; } catch {}
    memRecord = { hash: null, email };
    write(memRecord);
  }

  // ── Decision ────────────────────────────────────────────────────────────────

  /** @param {string} a @param {string} b */
  const sameEmail = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

  // What to do with the data on this device for the account a token belongs to (ADR-082 §2, §3):
  //   "same"  the remembered account — nothing moves;
  //   "adopt" no account remembered yet and the data is this account's (or nobody's) — take it as is;
  //   "other" another account — the state machine asks whether to replace this device's data;
  //   "unknown" a device signed in on the version before whose token's userinfo gave no email — nothing to compare the
  //           remembered email with, so neither "adopt" nor "other": the state machine stops sync for the session.
  /**
   * @param {{ hash: string, email: string | null }} args
   * @returns {AccountDecision}
   */
  function decide({ hash, email }) {
    const rec = read();
    if (rec.hash !== null) {
      if (rec.hash !== hash) return "other";
      // The account's email changed (or the record had none): only what the dialog shows.
      if (email && email !== rec.email) write({ hash, email });
      return "same";
    }
    // 옛 버전에서 로그인한 채 업데이트한 기기: 그때의 이메일과 같아야 그 계정의 데이터다(§2).
    // 이메일을 모르면 같은 사람인지 알 수 없다: 묻지도 합치지도 않는다.
    if (rec.email !== "") {
      if (!email) return "unknown";
      return sameEmail(rec.email, email) ? "adopt" : "other";
    }
    // 로그인한 적 없는 기기, 옛 버전에서 로그아웃한 기기: 묻지 않고 합친다(§2).
    return "adopt";
  }

  // ── Taking the data as an account's ─────────────────────────────────────────

  // The account this page read when it loaded, or adopted itself. Its writes go to that account's data only.
  let knownHash = read().hash;

  // The data on this device is `hash`'s from now on; it keeps the device id in use, so this device's chapter counts in
  // the sync file go on (ADR-082 §2).
  /** @param {string} hash @param {string} email @returns {boolean} false when the record could not be saved */
  function adopt(hash, email) {
    if (!write({ hash, email })) return false;
    knownHash = hash;
    return true;
  }

  // 계정마다의 키(ADR-082 §3 「바꾸기」): 동기화 문서, 옛 트리, 설정 14개, 읽던 위치, 기준 목록. The sync.json cache
  // (bible-drive-cache-*) goes too: it names the previous account's file.
  /** @returns {string[]} */
  function accountKeys() {
    const k = V2().storageKeys;
    return [k.doc, k.legacyBookmarks, ...k.settings, k.lastRead, k.baseIds];
  }
  const ACCOUNT_KEYS = Object.freeze(accountKeys());

  /** @returns {string} */
  const randomId = () => (typeof crypto.randomUUID === "function" ? crypto.randomUUID() : V2().uuid());

  // 「바꾸기」(ADR-082 §3): 이 기기의 계정 데이터와 동기화 캐시를 지우고, 새 기기 식별자를 만들고, 새 계정을 기억한다. 지운
  // 뒤에 계정을 적는다. 그 사이에 멈추면 기억한 계정은 앞 계정 그대로라 다음 로그인이 다시 확인하므로, 두 계정의 데이터가
  // 섞이지 않는다.
  // This page does not take `hash` as the account it knows: its memory (the bookmark tree, the reading position) is the
  // previous account's, and it reloads right after. Until then it may not write (pagehide's saves included).
  /** @param {string} hash @param {string} email @returns {boolean} false when a removal or a write was refused */
  function replaceWith(hash, email) {
    try {
      for (const k of ACCOUNT_KEYS) localStorage.removeItem(k);
      /** @type {string[]} */
      const cache = [];
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (k !== null && k.startsWith(CACHE_PREFIX)) cache.push(k);
      }
      for (const k of cache) localStorage.removeItem(k);
    } catch { return false; }
    if (!V2().setDeviceId(randomId())) return false;
    return write({ hash, email });
  }

  // ── One at a time across tabs ───────────────────────────────────────────────

  const LOCK_NAME = "bible-account-switch";

  // Web Locks across tabs, so two tabs do not decide and replace at once; without them (iOS before 15.4) fn runs as is.
  /**
   * @template T
   * @param {() => Promise<T>} fn
   * @returns {Promise<T>}
   */
  function withSwitchLock(fn) {
    const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
    if (!locks || typeof locks.request !== "function") return fn();
    return locks.request(LOCK_NAME, () => fn());
  }

  // ── Pages that may no longer write (ADR-082 §3, 구현 계획 해석 10) ──────────

  // Whether this page may write the account's data: the remembered account is the one this page knows. Another tab's
  // adopt or replacement, or this page's own replacement before it reloads, ends it.
  /** @returns {boolean} */
  function writable() {
    return read().hash === knownHash;
  }

  // A `storage` event (another tab's write) after which this page must reload: the remembered account changed. A write
  // that keeps the hash (the start's record, an email update) does not. A missing or damaged value counts as none.
  /** @param {{ key: string | null, oldValue: string | null, newValue: string | null }} e @returns {boolean} */
  function reloadsOnStorage({ key, oldValue, newValue }) {
    if (key !== ACCOUNT_KEY) return false;
    return (parse(oldValue)?.hash ?? null) !== (parse(newValue)?.hash ?? null);
  }

  window.syncAccounts = {
    ACCOUNT_KEY, ACCOUNT_KEYS,
    accountHash,
    read, ensureRecord,
    decide, adopt, replaceWith,
    withSwitchLock,
    writable, reloadsOnStorage,
  };
})();

// Marker so TypeScript treats this file as an ES module, as the other sync files (store-v2.js).
export {};
