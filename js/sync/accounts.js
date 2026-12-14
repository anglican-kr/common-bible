// @ts-check
// ── Account-scoped data on this device (ADR-080) ──────────────────────────────
// The user data on this device belongs to the Google account signed in last. This module keeps track of which one
// (the account list) and decides, when a token arrives, whether its account is the same one, one to adopt the data
// as is, one to ask about, or another account to switch to.
//
// localStorage:
//   "bible-sync-accounts"  { active, devices: { [account hash]: device id }, legacy? } — this device, never uploaded
//
// Loaded after store-v2.js (index.html) and reaches it through window.syncStoreV2 when a function runs.
// The body is a function scope: the unit harness loads this file next to store-v2.js in one vm context as a classic
// script, where top-level names of the two files would collide.

(function () {
  /** @typedef {import("../types.js").SyncAccounts}       SyncAccounts */
  /** @typedef {import("../types.js").SyncAccountsLegacy} SyncAccountsLegacy */
  /** @typedef {import("../types.js").AccountDecision}    AccountDecision */

  const ACCOUNTS_KEY = "bible-sync-accounts";
  // Mirrored from state-machine.js (the sign-in keys it owns).
  const SYNC_ENABLED_KEY = "bible-drive-sync";
  const SYNC_EMAIL_KEY = "bible-drive-sync-email";
  const REDIRECT_ATTEMPTS_KEY = "bible-drive-redirect-attempts";

  const V2 = () => window.syncStoreV2;

  // ── Account hash ────────────────────────────────────────────────────────────

  // The first 32 hex digits of the SHA-256 of Google's stable user id (`sub`, ADR-080 §1). Only the hash is kept.
  /** @param {string} sub @returns {Promise<string>} */
  async function accountHash(sub) {
    if (typeof sub !== "string" || sub === "") throw new TypeError("accountHash: sub must be a non-empty string");
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(sub));
    let hex = "";
    for (const b of new Uint8Array(digest)) hex += b.toString(16).padStart(2, "0");
    return hex.slice(0, 32);
  }

  // ── Account list ────────────────────────────────────────────────────────────

  /** @param {unknown} x @returns {x is Record<string, unknown>} */
  const isRecord = (x) => x !== null && typeof x === "object" && !Array.isArray(x);

  /** @param {unknown} x @returns {x is SyncAccountsLegacy} */
  const isLegacy = (x) => isRecord(x) && typeof x.email === "string" && typeof x.trace === "boolean" &&
    typeof x.signedIn === "boolean";

  // The stored list, or null when there is none or it is damaged. A damaged `legacy` alone is left out: the account
  // list and the device ids still hold, and decide() reads the remaining traces instead.
  /** @returns {SyncAccounts | null} */
  function readAccounts() {
    let v;
    try { v = JSON.parse(localStorage.getItem(ACCOUNTS_KEY) ?? "null"); } catch { return null; }
    if (!isRecord(v)) return null;
    const { active, devices, legacy } = v;
    if (!(active === null || (typeof active === "string" && active !== ""))) return null;
    if (!isRecord(devices) || !Object.values(devices).every((d) => typeof d === "string" && d !== "")) return null;
    /** @type {SyncAccounts} */
    const out = { active, devices: /** @type {Record<string, string>} */ ({ ...devices }) };
    if (isLegacy(legacy)) out.legacy = { email: legacy.email, trace: legacy.trace, signedIn: legacy.signedIn };
    return out;
  }

  /** @param {SyncAccounts} a @returns {boolean} false when the browser refused the write */
  function writeAccounts(a) {
    try {
      localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(a));
      return true;
    } catch { return false; }
  }

  // ── Trace of the version before this one ────────────────────────────────────
  // 이 버전을 처음 실행할 때 한 번 적는다(구현 계획 해석 2). 옛 버전은 로그아웃할 때 이메일을 지워, 남은 데이터가 어느
  // 계정의 것인지 알 수 없다. 그래서 처음 로그인할 때 예전에 동기화한 흔적이 있으면 합칠지 묻는다(ADR-080 §2).

  /** @type {SyncAccountsLegacy | null} the trace written this session, kept even when the write was refused */
  let memLegacy = null;

  /** @param {string} key @returns {string | null} */
  const read = (key) => { try { return localStorage.getItem(key); } catch { return null; } };

  // The base list is not enough alone: a full storage drops it (store-v2.js saveLocal).
  const hasBaseIds = () => read(V2().storageKeys.baseIds) !== null;

  // Chapter counts of a device id other than this device's: this device merged another device's sync file.
  function hasOtherDeviceCounts() {
    try {
      const keys = V2().storageKeys;
      const own = JSON.parse(read(keys.meta) ?? "null")?.deviceId;
      const counts = JSON.parse(read(keys.doc) ?? "null")?.reading?.counts;
      return isRecord(counts) && Object.keys(counts).some((dev) => dev !== own);
    } catch { return false; }
  }

  // When the page came back from the sign-in page (the user pressed sign-in in the version before this one), sync
  // being on and the attempts key may be that sign-in's own, so they do not count as a trace.
  /** @param {{ redirectReturn: boolean }} opts */
  function snapshotLegacy({ redirectReturn }) {
    let stored;
    try { stored = localStorage.getItem(ACCOUNTS_KEY); } catch { return; }
    if (stored !== null) return;
    const syncOn = read(SYNC_ENABLED_KEY) === "1";
    const attempts = read(REDIRECT_ATTEMPTS_KEY) !== null;
    /** @type {SyncAccountsLegacy} */
    const legacy = {
      email: read(SYNC_EMAIL_KEY) ?? "",
      trace: (!redirectReturn && (syncOn || attempts)) || hasBaseIds() || hasOtherDeviceCounts(),
      signedIn: !redirectReturn && syncOn,
    };
    memLegacy = legacy;
    writeAccounts({ active: null, devices: {}, legacy });
  }

  // ── Decision ────────────────────────────────────────────────────────────────

  /** @param {string} a @param {string} b */
  const sameEmail = (a, b) => a.trim().toLowerCase() === b.trim().toLowerCase();

  // What to do with the data on this device for the account a token belongs to (구현 계획 해석 3, 8, 11):
  //   "same"   the account in use — nothing moves;
  //   "switch" another account is in use — switch;
  //   "adopt"  no account yet and the data is this account's (or nobody's) — take it as is;
  //   "ask"    no account yet and the data may be another account's — ask whether to merge.
  // Leaning to ask: a needless question costs a tap, a missing one mixes two accounts' data.
  /**
   * @param {{ hash: string, email: string | null, source: "redirect" | "refresh" }} args
   * @returns {AccountDecision}
   */
  function decide({ hash, email, source }) {
    const a = readAccounts();
    if (a?.active) {
      if (a.active !== hash) return "switch";
      // 앞 버전으로 되돌렸다가 돌아왔으면 앞 버전이 그동안 bible-sync-meta의 식별자로 셌다(해석 8).
      const deviceId = V2().getDeviceId();
      if (a.devices[hash] !== deviceId) writeAccounts({ ...a, devices: { ...a.devices, [hash]: deviceId } });
      return "same";
    }
    const legacy = a?.legacy ?? memLegacy;
    if (!legacy) return hasBaseIds() || hasOtherDeviceCounts() ? "ask" : "adopt";
    // 로그인한 채 업데이트한 기기: 갱신 토큰은 그때 로그인한 계정의 것이다.
    if (source === "refresh" && legacy.signedIn) return "adopt";
    // 갱신 토큰을 잃고 같은 계정으로 다시 로그인했다.
    if (legacy.email !== "" && typeof email === "string" && sameEmail(legacy.email, email)) return "adopt";
    return legacy.trace ? "ask" : "adopt";
  }

  // ── Archive of the other accounts' data ─────────────────────────────────────
  // IndexedDB bible-user-data / accounts (ADR-080 §4, ADR-015 D3): per account hash, the stored strings of the
  // account's keys while another account is in use. Version 1 creates the store; later stages raise the version to
  // add theirs.

  /** @typedef {import("../types.js").IdbSpec} IdbSpec */
  /** @typedef {import("../types.js").AccountArchive} AccountArchive */

  const ARCHIVE_STORE = "accounts";
  /** @type {IdbSpec} */
  const USER_DATA_DB = {
    name: "bible-user-data",
    version: 1,
    upgrade(db, oldVersion) {
      if (oldVersion < 1) db.createObjectStore(ARCHIVE_STORE);
    },
  };

  // 계정마다 나누는 키(구현 계획 해석 7): 동기화 문서, 옛 트리, 설정 14개, 읽던 위치, 기준 목록. The `sync.json`
  // cache (bible-drive-cache-*) is not kept: a switch removes it.
  /** @returns {string[]} */
  function accountKeys() {
    const k = V2().storageKeys;
    return [k.doc, k.legacyBookmarks, ...k.settings, k.lastRead, k.baseIds];
  }
  const ACCOUNT_KEYS = Object.freeze(accountKeys());

  // Saves the account's keys as they are now under `hash`, in one transaction; resolves once it has completed.
  /** @param {string} hash @param {string} switchId @returns {Promise<void>} */
  async function archive(hash, switchId) {
    /** @type {Record<string, string | null>} */
    const keys = {};
    for (const k of ACCOUNT_KEYS) keys[k] = localStorage.getItem(k);
    /** @type {AccountArchive} */
    const rec = { keys, switchId, at: Date.now() };
    await bibleIdb.withStore(USER_DATA_DB, ARCHIVE_STORE, "readwrite", async (store) => {
      await bibleIdb.request(store.put(rec, hash));
    });
  }

  /** @param {unknown} x @returns {x is AccountArchive} */
  const isArchive = (x) => isRecord(x) && typeof x.switchId === "string" && isRecord(x.keys) &&
    Object.values(x.keys).every((v) => v === null || typeof v === "string");

  /** @param {string} hash @returns {Promise<AccountArchive | null>} null when there is none (or it is damaged) */
  async function readArchive(hash) {
    const rec = await bibleIdb.withStore(USER_DATA_DB, ARCHIVE_STORE, "readonly",
      (store) => bibleIdb.request(store.get(hash)));
    return isArchive(rec) ? rec : null;
  }

  // Removes every account key, then writes the record's values (none for a key it holds as null, or for no record).
  // Removing first: a refused write then leaves a key empty, not the other account's value next to this one's (a new
  // account's empty document would show the old tree's bookmarks, store-v2.js _load). Removing is not refused for a
  // full storage. Stops at the first refused write.
  /** @param {AccountArchive | null} rec @returns {boolean} false when a write (or a removal) was refused */
  function restoreKeys(rec) {
    try {
      for (const k of ACCOUNT_KEYS) localStorage.removeItem(k);
      if (!rec) return true;
      for (const k of ACCOUNT_KEYS) {
        const v = Object.hasOwn(rec.keys, k) ? rec.keys[k] : null;
        if (typeof v === "string") localStorage.setItem(k, v);
      }
      return true;
    } catch { return false; }
  }

  window.syncAccounts = {
    ACCOUNTS_KEY,
    accountHash,
    readAccounts, writeAccounts,
    snapshotLegacy,
    decide,
    USER_DATA_DB, ACCOUNT_KEYS,
    archive, readArchive, restoreKeys,
  };
})();

// Marker so TypeScript treats this file as an ES module, as the other sync files (store-v2.js).
export {};
