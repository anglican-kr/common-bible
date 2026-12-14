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
  // being on and the attempts key may be that sign-in's own, so they do not count as a trace. A cancelled or failed
  // sign-in comes back too: the version before turned sync on when the button was pressed. A stored email does count:
  // the version before removes it only on sign-out, so the device was that account's. decide() compares the email
  // first, so the same account is still not asked.
  /** @param {{ redirectReturn: boolean }} opts */
  function snapshotLegacy({ redirectReturn }) {
    let stored;
    try { stored = localStorage.getItem(ACCOUNTS_KEY); } catch { return; }
    if (stored !== null) return;
    const syncOn = read(SYNC_ENABLED_KEY) === "1";
    const attempts = read(REDIRECT_ATTEMPTS_KEY) !== null;
    const email = read(SYNC_EMAIL_KEY) ?? "";
    /** @type {SyncAccountsLegacy} */
    const legacy = {
      email,
      trace: (!redirectReturn && (syncOn || attempts)) || email !== "" || hasBaseIds() || hasOtherDeviceCounts(),
      signedIn: !redirectReturn && syncOn,
    };
    memLegacy = legacy;
    writeAccounts({ active: null, devices: {}, legacy });
  }

  // A sign-in on this version replaced the refresh token: from then on a refresh token is not the one of the account
  // signed in before the update, so `signedIn` no longer vouches for it (state-machine.js acceptRedirectCode, before it
  // saves the new refresh token). Only while no account is in use: adopt() drops `legacy` anyway.
  function forgetSignedIn() {
    if (memLegacy) memLegacy = { ...memLegacy, signedIn: false };
    const a = readAccounts();
    if (a && !a.active && a.legacy?.signedIn) writeAccounts({ ...a, legacy: { ...a.legacy, signedIn: false } });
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
    // 로그인한 채 업데이트한 기기: 갱신 토큰은 그때 로그인한 계정의 것이다. 이 버전에서 로그인하면 forgetSignedIn이 지우지만,
    // 그때 적은 이메일이 다른 계정이면 받아들이지 않고 아래 규칙으로 판단한다.
    if (source === "refresh" && legacy.signedIn &&
        (legacy.email === "" || (typeof email === "string" && sameEmail(legacy.email, email)))) return "adopt";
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

  // Saves the account's keys as they are now under `hash`, in one transaction; resolves once it has completed. Strict
  // durability: the keys change right after, so the archive must be on disk when it completes, not after a power loss
  // could drop it. A browser that does not know the option ignores it.
  /** @param {string} hash @param {string} switchId @returns {Promise<void>} */
  async function archive(hash, switchId) {
    /** @type {Record<string, string | null>} */
    const keys = {};
    for (const k of ACCOUNT_KEYS) keys[k] = localStorage.getItem(k);
    /** @type {AccountArchive} */
    const rec = { keys, switchId, at: Date.now() };
    await bibleIdb.withStore(USER_DATA_DB, ARCHIVE_STORE, "readwrite", async (store) => {
      await bibleIdb.request(store.put(rec, hash));
    }, { durability: "strict" });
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

  // ── Taking the data as an account's ─────────────────────────────────────────

  // The account this page read when it loaded, or took itself (adopt). Its writes go to that account's keys only.
  let knownActive = readAccounts()?.active ?? null;

  /** @returns {string} */
  const randomId = () => (typeof crypto.randomUUID === "function" ? crypto.randomUUID() : V2().uuid());

  // The data on this device is `hash`'s from now on; it keeps the device id in use (ADR-080 §2: 합치면 지금 식별자를
  // 이어받는다). The id is the one in bible-sync-meta even when the list held another (해석 8).
  /** @param {string} hash @returns {boolean} false when the list could not be saved (do not sync then, 해석 3) */
  function adopt(hash) {
    const a = readAccounts();
    if (!writeAccounts({ active: hash, devices: { ...a?.devices, [hash]: V2().getDeviceId() } })) return false;
    knownActive = hash;
    return true;
  }

  const CACHE_PREFIX = "bible-drive-cache-";

  // The `sync.json` cache names the previous account's file; it is not archived.
  function clearCache() {
    /** @type {string[]} */
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k !== null && k.startsWith(CACHE_PREFIX)) keys.push(k);
    }
    for (const k of keys) localStorage.removeItem(k);
  }

  // 「합치지 않기」: 이 기기의 계정 데이터를 버리고 새 식별자로 `hash`의 것이 된다. 지우기를 먼저 한다(해석 7). 거꾸로 하면
  // 그사이 멈췄을 때 버리려던 데이터를 그 계정에 합친다.
  /** @param {string} hash @returns {boolean} */
  function discardAndAdopt(hash) {
    try {
      if (!restoreKeys(null)) return false;
      clearCache();
    } catch { return false; }
    if (!V2().setDeviceId(randomId())) return false;
    return adopt(hash);
  }

  // ── Switching accounts ──────────────────────────────────────────────────────
  // 한 번에 하나(해석 6). localStorage "bible-drive-switching" { from, to, id } marks a switch under way; the archive
  // of `from` carries the same id (switchId), so a switch that stopped can tell whether that archive is done. The
  // account keys change only once it is: until then they are still `from`'s.

  /** @typedef {import("../types.js").AccountSwitchMarker} AccountSwitchMarker */

  const SWITCHING_KEY = "bible-drive-switching";
  const LOCK_NAME = "bible-account-switch";

  // Web Locks across tabs; without them (iOS before 15.4) fn runs as is.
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

  /** @returns {AccountSwitchMarker | "damaged" | null} */
  function readMarker() {
    const raw = localStorage.getItem(SWITCHING_KEY);
    if (raw === null) return null;
    try {
      const m = JSON.parse(raw);
      const ok = (/** @type {unknown} */ x) => typeof x === "string" && x !== "";
      if (isRecord(m) && ok(m.from) && ok(m.to) && ok(m.id)) return { from: String(m.from), to: String(m.to), id: String(m.id) };
    } catch {}
    return "damaged";
  }

  const removeMarker = () => {
    try { localStorage.removeItem(SWITCHING_KEY); return true; } catch { return false; }
  };

  // From the archive of `m.from` (done, with m.id) on: the keys, the list and the device id become `m.to`'s. Each
  // step gives the same result when it runs again, so a switch that stopped anywhere here runs it again from the
  // top. A refused write puts `m.from`'s keys back and leaves `m.from` in use (해석 7).
  /** @param {AccountSwitchMarker} m @returns {Promise<"switched" | "failed">} */
  async function finishSwitch(m) {
    /** @type {AccountArchive | null} */
    let toRec;
    /** @type {AccountArchive | null} */
    let fromRec;
    try {
      toRec = await readArchive(m.to);
      fromRec = await readArchive(m.from);
    } catch { return "failed"; }  // the keys may be half restored: the marker stays
    if (fromRec?.switchId !== m.id) return "failed";
    const a = readAccounts();
    const devices = { ...a?.devices };
    // The id `m.from` counted with: bible-sync-meta's while it is still in use (해석 8).
    const fromId = a?.active === m.from ? V2().getDeviceId() : devices[m.from];
    if (fromId) devices[m.from] = fromId;
    const toId = devices[m.to] ?? randomId();
    let switched = false;
    try {
      switched = restoreKeys(toRec);
      if (switched) clearCache();
    } catch { switched = false; }
    switched = switched && writeAccounts({ active: m.to, devices: { ...devices, [m.to]: toId } }) && V2().setDeviceId(toId);
    if (switched) return removeMarker() ? "switched" : "failed";
    // 되돌린다. 되돌리기도 거절되면 표시를 남긴다: 보관함에 있으므로 잃지 않고, 다음에 앱을 열면 이어 한다.
    const reverted = restoreKeys(fromRec) && writeAccounts({ active: m.from, devices }) &&
      (!fromId || V2().setDeviceId(fromId));
    if (reverted) removeMarker();
    return "failed";
  }

  /** @returns {Promise<"none" | "resumed" | "failed">} */
  async function resumeLocked() {
    const m = readMarker();
    if (m === null) return "none";
    // Nothing tells which accounts it was about; the page reloads on what the keys hold.
    if (m === "damaged") return removeMarker() ? "resumed" : "failed";
    /** @type {AccountArchive | null} */
    let rec;
    try { rec = await readArchive(m.from); } catch { return "failed"; }
    // 보관을 마치지 않았으면(지난 바꾸기의 기록이거나 없다) 지금 키는 아직 앞 계정의 것이다. 처음부터 한다.
    if (rec?.switchId !== m.id) {
      try { await archive(m.from, m.id); } catch {
        // The keys were never changed: drop the switch, `m.from` stays in use (해석 12).
        removeMarker();
        return "failed";
      }
    }
    return (await finishSwitch(m)) === "switched" ? "resumed" : "failed";
  }

  // A switch that stopped (the app closed) is finished, not started again: archiving again would put the half
  // restored keys over `from`'s archive.
  /** @returns {Promise<"none" | "resumed" | "failed">} */
  function resumeSwitch() {
    return withSwitchLock(resumeLocked);
  }

  /** @param {string} to @returns {Promise<"switched" | "failed">} */
  function switchAccount(to) {
    return withSwitchLock(async () => {
      if (readMarker() !== null) return (await resumeLocked()) === "resumed" ? "switched" : "failed";
      const a = readAccounts();
      if (!a?.active) return "failed";
      if (a.active === to) return "switched";  // another tab switched first: the caller reloads
      /** @type {AccountSwitchMarker} */
      const m = { from: a.active, to, id: randomId() };
      try { localStorage.setItem(SWITCHING_KEY, JSON.stringify(m)); } catch { return "failed"; }
      try { await archive(m.from, m.id); } catch {
        removeMarker();
        return "failed";
      }
      return finishSwitch(m);
    });
  }

  // Whether this page may write the account's data: no switch under way, and the account in use is the one this
  // page knows. Another tab's switch, or this tab's own before it reloads, ends it (해석 10).
  /** @returns {boolean} */
  function writable() {
    try {
      if (localStorage.getItem(SWITCHING_KEY) !== null) return false;
    } catch { return true; }
    return (readAccounts()?.active ?? null) === knownActive;
  }

  // ── Another tab changed the account (해석 10) ──────────────────────────────
  // A `storage` event (another tab's write) after which this page must reload: a switch began (the marker appeared), or
  // the account in use changed. A write that keeps `active` (snapshotLegacy's first list, decide's device ids) does not.
  // A missing or damaged value counts as no account.
  /** @param {string | null} raw @returns {string | null} */
  function activeOf(raw) {
    try {
      const v = JSON.parse(raw ?? "null");
      return isRecord(v) && typeof v.active === "string" && v.active !== "" ? v.active : null;
    } catch { return null; }
  }

  /** @param {{ key: string | null, oldValue: string | null, newValue: string | null }} e @returns {boolean} */
  function reloadsOnStorage({ key, oldValue, newValue }) {
    if (key === SWITCHING_KEY) return oldValue === null && newValue !== null;
    if (key === ACCOUNTS_KEY) return activeOf(oldValue) !== activeOf(newValue);
    return false;
  }

  window.syncAccounts = {
    ACCOUNTS_KEY,
    accountHash,
    readAccounts, writeAccounts,
    snapshotLegacy, forgetSignedIn,
    decide,
    USER_DATA_DB, ACCOUNT_KEYS,
    archive, readArchive, restoreKeys,
    SWITCHING_KEY,
    withSwitchLock,
    adopt, discardAndAdopt,
    switchAccount, resumeSwitch,
    // The start's resumeSwitch() (app.js puts it here); initDriveSync waits for it before sync starts.
    ready: /** @type {Promise<"none" | "resumed" | "failed">} */ (Promise.resolve("none")),
    writable,
    reloadsOnStorage,
  };
})();

// Marker so TypeScript treats this file as an ES module, as the other sync files (store-v2.js).
export {};
