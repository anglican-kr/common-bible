// ── Test harness for js/sync/state-machine.js ────────────────────────────────
// Loads the state machine inside a fresh node:vm context per test, with all
// browser-only globals (window, localStorage, navigator, document, setTimeout)
// stubbed. Exposes loadMachine(opts) which returns { machine, ctx, stubs,
// logEntries, fireAllTimers } so tests can drive transitions and inspect
// internal state via the L.log spy.
//
// Why node:vm? state-machine.js is loaded as a classic <script> in the browser
// — it relies on `window.syncTransport`, `window.syncStoreV2`, `window.syncDebugLog`
// being set before the file runs, and exports its factory by writing to
// `window.createSyncMachine`. We replicate that environment without ESM.

import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Sync files are ES modules in production (ADR-019, browser loads them via
// `<script type="module">`). The vm-based test harness uses `runInContext`,
// which only accepts classic scripts — `export {}` would throw SyntaxError.
// Strip the trailing ESM marker before evaluating; the rest of the file is
// classic-script-compatible. First regex matches the standard 2-comment
// preamble + `export {};`, second is a fallback for the bare marker.
export function stripEsmMarker(src) {
  return src.replace(/\n\s*\/\/[^\n]*\n\s*\/\/[^\n]*\n\s*export\s*\{\s*\}\s*;?\s*$/, "")
            .replace(/\n\s*export\s*\{\s*\}\s*;?\s*$/, "");
}

const HELPERS_PATH = path.resolve(__dirname, "../../js/app/helpers.js");
const HELPERS_SOURCE = stripEsmMarker(fs.readFileSync(HELPERS_PATH, "utf8"));

/**
 * The real `window.appHelpers` (helpers.js only defines functions at load, so an empty context is enough). Tests that
 * slice a block using one of its functions take it from here instead of a hand-copied stub that would drift.
 */
export function loadAppHelpers() {
  const ctx = vm.createContext({});
  ctx.window = ctx;
  vm.runInContext(HELPERS_SOURCE, ctx, { filename: "helpers.js" });
  return ctx.appHelpers;
}

const STATE_MACHINE_PATH = path.resolve(__dirname, "../../js/sync/state-machine.js");
const SOURCE = stripEsmMarker(fs.readFileSync(STATE_MACHINE_PATH, "utf8"));
// js/idb.js — the IndexedDB plumbing every IndexedDB module calls through globalThis.bibleIdb (ADR-015 D3).
// Run it in a module's vm context before the module, as the page and sw.js load it first.
export const IDB_SOURCE = fs.readFileSync(path.resolve(__dirname, "../../js/idb.js"), "utf8");
const REFRESH_STORE_PATH = path.resolve(__dirname, "../../js/sync/refresh-store.js");
const REFRESH_STORE_SOURCE = stripEsmMarker(fs.readFileSync(REFRESH_STORE_PATH, "utf8"));
const TRANSPORT_PATH = path.resolve(__dirname, "../../js/sync/transport.js");
const TRANSPORT_SOURCE = stripEsmMarker(fs.readFileSync(TRANSPORT_PATH, "utf8"));

// Constants mirrored from state-machine.js — kept here so tests can assert
// against them without parsing the source. Only those actually used by
// state-machine.test.js are exported.
export const REDIRECT_ATTEMPTS_KEY = "bible-drive-redirect-attempts";
export const SYNC_ENABLED_KEY = "bible-drive-sync";
export const SYNC_EMAIL_KEY = "bible-drive-sync-email";
export const MAX_REDIRECT_ATTEMPTS = 3;
// Sync cache keys (mirrored from state-machine.js).
export const CACHE_FILE_ID_KEY  = "bible-drive-cache-file-id";
export const CACHE_ETAG_KEY     = "bible-drive-cache-etag";
export const CACHE_SYNCED_HASH_KEY = "bible-drive-cache-synced-hash";
export const LEGACY_CACHE_SYNCED_U_KEY = "bible-drive-cache-synced-u";

// ── In-memory localStorage ───────────────────────────────────────────────────

export function makeLocalStorage(initial = {}) {
  const store = { ...initial };
  return {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
    clear: () => { for (const k of Object.keys(store)) delete store[k]; },
    // Walked by code that measures what is stored (store-v2.js saveBaseIds), as the browser's localStorage is.
    key: (i) => Object.keys(store)[i] ?? null,
    get length() { return Object.keys(store).length; },
    _raw: store,
  };
}

// ── Stub factories ───────────────────────────────────────────────────────────

function makeTransportStub({
  isIOS = false, uploadResult, findFileId, downloadResult,
  refreshResult, exchangeResult,
} = {}) {
  return {
    isIOS: () => isIOS,
    revokeToken: () => {},
    beginRedirectAuth: async () => {},
    consumeRedirectCallback: () => null,
    generatePKCEPair: async () => ({ verifier: "v".repeat(43), challenge: "c".repeat(43) }),
    exchangeCodeForToken: async () => (exchangeResult ?? {
      ok: true, access_token: "test-access", refresh_token: "test-refresh",
      expires_in: 3600, scope: "drive.appdata email",
    }),
    refreshAccessToken: async () => (refreshResult ?? {
      ok: true, access_token: "test-access-2", refresh_token: null, expires_in: 3600,
    }),
    // The signed-in account (ADR-082 §3): makeAccountsStub reads "test-sub" as the remembered account by default.
    fetchUserInfo: async () => ({ ok: true, status: 200, email: "test@example.com", sub: "test-sub" }),
    // `findFileId` is the file the lookup finds (null = none yet); a failed lookup is an override.
    findSyncFileId: async () => {
      const fileId = findFileId !== undefined ? findFileId : null;
      return { fileId, fileIds: fileId ? [fileId] : [], status: 200 };
    },
    downloadSyncFile: async () => (downloadResult ?? { doc: null, etag: null, status: 200 }),
    uploadSyncFile: async () => (uploadResult ?? { ok: true, status: 200, etag: '"etag-1"' }),
    deleteSyncFile: async () => ({ ok: true, status: 204 }),
    // Stand-in for transport.js _driveFileName, reading the test's window._syncFileName — loadMachine binds `win`.
    driveFileName() {
      const name = this.win?._syncFileName;
      return typeof name === "string" && name !== "" ? name : "sync.json";
    },
    DRIVE_HOSTNAMES: [],
  };
}

// In-memory refreshStore for state-machine tests. Mirrors the IDB-backed
// real implementation's contract: load returns null if no token, save
// overwrites, clear removes.
function makeRefreshStoreStub({ initialToken = null } = {}) {
  let token = initialToken;
  /** @type {{ save: number, load: number, clear: number, saveOpts: any[], clearOpts: any[] }} */
  const calls = { save: 0, load: 0, clear: 0, saveOpts: [], clearOpts: [] };
  return {
    saveRefreshToken: async (t, opts) => { calls.save++; calls.saveOpts.push(opts); token = t; return true; },
    loadRefreshToken: async () => { calls.load++; return token; },
    clearRefreshToken: async (opts) => { calls.clear++; calls.clearOpts.push(opts); token = null; },
    /** @returns {string | null} */
    _peek: () => token,
    _calls: calls,
  };
}

function makeStoreV2Stub() {
  const emptyDoc = () => ({
    bookmarks: { items: {}, tombstones: {} },
    settings: {
      fontSize: { v: null, _u: 0 }, colorScheme: { v: null, _u: 0 },
      theme: { v: null, _u: 0 }, bookOrder: { v: null, _u: 0 },
      startupBehavior: { v: null, _u: 0 },
    },
    lastRead: { v: null, _u: 0 },
  });
  return {
    getDeviceId: () => "test-device",
    loadLocal: () => emptyDoc(),
    saveLocal: () => "saved",
    sweepRetiredSettings: () => {},
    saveBaseIds: () => "saved",
    clearBaseIds: () => false,
    goneFromDrive: () => [],
    loadBookmarks: () => [],
    saveBookmarks: () => "saved",
    saveSetting: () => {},
    saveLastRead: () => {},
    migrateLegacyIfNeeded: () => {},
    mergeDocs: (local) => local,
    // The real one: a pure function of the two docs, so the tests that stub mergeDocs still see what the machine logs.
    remoteChanges: (local, merged) => realStoreV2().remoteChanges(local, merged),
    maxU: () => 0,
    sameReading: () => true,
    // Follows the test's maxU, so a test that marks a local change by raising maxU also changes the fingerprint.
    // Tests about the fingerprint itself replace it with a content-based one.
    /** @this {{ maxU: (doc: unknown) => number }} @param {unknown} doc */
    fingerprint(doc) { return String(this.maxU(doc)); },
    buildSyncPayload: (deviceId) => ({ schemaVersion: 2, deviceId, ...emptyDoc() }),
    validateRemote: () => true,
    bookmarkTreeFromFlat: () => [],
    applyToLegacyKeys: () => [],
  };
}

// window.syncAccounts for state-machine tests (js/sync/accounts.js has its own tests). By default the remembered account
// is the stub user's ("test-sub"), so every token is the same account and existing tests sync as before. `state` is what
// the stub holds: set `hash` (null = none remembered), `settleFails` (the browser refuses to remember another account),
// `writable`. `calls` records what the machine asked. The hash is "h:" + sub, so a test can tell it in a log without
// hashing.
function makeAccountsStub({ hash = "h:test-sub", settleFails = false, writable = true } = {}) {
  const state = { hash, settleFails, writable };
  const calls = { settle: [], lock: 0 };
  return {
    state, calls,
    accountHash: async (sub) => `h:${sub}`,
    rememberedHash: () => state.hash,
    settle(h) {
      calls.settle.push(h);
      if (state.hash === h) return "same";
      if (state.settleFails) return "failed";
      state.hash = h;
      return "adopted";
    },
    withAccountLock: async (fn) => { calls.lock++; return fn(); },
    writable: () => state.writable,
  };
}

function makeDebugLogStub() {
  const entries = [];
  return {
    entries,
    log: (entry) => { entries.push(entry); },
    mask: (_, value) => (value == null ? value : `[masked]`),
    dump: () => "",
  };
}

// ── Fake timers ──────────────────────────────────────────────────────────────
// Stored as { id, fn, delay } so tests can fire all pending timers and observe
// resulting transitions. Used when useRealTimers: false. The map is created
// per-loader-call inside loadMachine so each machine has independent state.

function fireAllPending(pending) {
  const ids = [...pending.keys()];
  const fns = ids.map((id) => pending.get(id).fn);
  pending.clear();
  for (const fn of fns) {
    try { fn(); } catch (_) { /* surface via test assertions */ }
  }
}

// ── Minimal in-memory IndexedDB ──────────────────────────────────────────────
// Just enough surface for refresh-store.js: open() + transaction(name).objectStore(name)
// + get/put/delete returning IDBRequest-shaped objects. CryptoKey values are
// stored by reference (no structured-clone) which is fine for unit tests.

function makeFakeIndexedDB() {
  /** Map<dbName, { version, stores: Map<storeName, Map<key, value>> }> */
  const databases = new Map();
  // Read-write transactions left to fail while committing (QuotaExceededError, changes rolled back).
  let failCommits = 0;

  /** @param {Promise<void>} [ready] the transaction has started (an earlier read-write one has finished) */
  function _fireAsync(req, fn, onSettled, ready = Promise.resolve()) {
    ready.then(() => {
      try {
        const result = fn();
        req.result = result;
        if (req.onsuccess) req.onsuccess({ target: req });
      } catch (err) {
        req.error = err;
        if (req.onerror) req.onerror({ target: req });
      } finally {
        if (onSettled) onSettled();
      }
    });
  }

  /**
   * @param {Map} map
   * @param {(() => () => void) | null} track a transaction's request counter
   * @param {Promise<void>} [ready] when the transaction's requests may run
   */
  function _makeStore(map, track = null, ready = undefined) {
    const fire = (req, fn) => _fireAsync(req, fn, track ? track() : null, ready);
    return {
      get(key) {
        const req = { result: undefined, error: null, onsuccess: null, onerror: null };
        fire(req, () => map.get(key));
        return req;
      },
      put(value, key) {
        const req = { result: undefined, error: null, onsuccess: null, onerror: null };
        fire(req, () => { map.set(key, value); return key; });
        return req;
      },
      delete(key) {
        const req = { result: undefined, error: null, onsuccess: null, onerror: null };
        fire(req, () => { map.delete(key); return undefined; });
        return req;
      },
    };
  }

  // Like the real thing, a transaction completes once its requests have settled and the code that
  // ran on their results has had its turn (a timer after the last one), so a request made from an
  // awaited result still belongs to it. Read-write transactions on one DB run one at a time in the
  // order they were made, across connections (tabs) too: a later one's requests wait until the
  // earlier one has finished. (Browsers serialize only overlapping scopes and also hold read-only
  // transactions behind an earlier read-write one; one queue per DB is a stricter, valid order.)
  function _makeTx(record, names, mode) {
    let pending = 0;
    let finished = false;
    /** @type {() => void} */
    let markFinished = () => {};
    /** @type {Promise<void>} */
    let ready = Promise.resolve();
    /** @type {[string, Map][]} */
    let before = [];
    if (mode === "readwrite") {
      ready = (record.rwTail || Promise.resolve()).then(() => {
        before = names.map((n) => [n, new Map(record.stores.get(n) || [])]);
      });
      record.rwTail = new Promise((resolve) => { markFinished = resolve; });
    }
    const tx = {
      mode, error: null, oncomplete: null, onerror: null, onabort: null,
      objectStore(n) {
        if (!names.includes(n)) throw new Error(`store ${n} not in transaction scope`);
        const map = record.stores.get(n);
        if (!map) throw new Error(`store ${n} not found`);
        return _makeStore(map, track, ready);
      },
    };
    const finishLater = () => ready.then(() => setTimeout(() => {
      if (finished || pending > 0) return;
      finished = true;
      markFinished();
      if (mode === "readwrite" && failCommits > 0) {
        failCommits--;
        for (const [n, copy] of before) {
          const map = record.stores.get(n);
          map.clear();
          for (const [k, v] of copy) map.set(k, v);
        }
        tx.error = new DOMException("The disk is full.", "QuotaExceededError");
        if (tx.onabort) tx.onabort({ target: tx });
      } else if (tx.oncomplete) {
        tx.oncomplete({ target: tx });
      }
    }, 0));
    const track = () => { pending++; return () => { pending--; finishLater(); }; };
    finishLater();
    return tx;
  }

  function _makeDb(record) {
    return {
      get objectStoreNames() {
        return { contains: (n) => record.stores.has(n) };
      },
      createObjectStore(name) {
        if (!record.stores.has(name)) record.stores.set(name, new Map());
        return _makeStore(record.stores.get(name));
      },
      transaction(storeNames, mode = "readonly") {
        const names = Array.isArray(storeNames) ? storeNames : [storeNames];
        return _makeTx(record, names, mode);
      },
      close() {},
    };
  }

  const indexedDB = {
    open(name, version) {
      const req = {
        result: null, error: null,
        onsuccess: null, onupgradeneeded: null, onerror: null,
      };
      Promise.resolve().then(() => {
        let record = databases.get(name);
        const isUpgrade = !record || record.version < version;
        if (!record) {
          record = { version: 0, stores: new Map() };
          databases.set(name, record);
        }
        const dbHandle = _makeDb(record);
        req.result = dbHandle;
        if (isUpgrade) {
          const oldVersion = record.version;
          record.version = version;
          if (req.onupgradeneeded) req.onupgradeneeded({ oldVersion, newVersion: version, target: req });
        }
        if (req.onsuccess) req.onsuccess({ target: req });
      });
      return req;
    },
  };

  return {
    indexedDB,
    /** Direct access to underlying maps for assertions / tampering. */
    _peek: (dbName, storeName) => {
      const rec = databases.get(dbName);
      return rec ? rec.stores.get(storeName) : undefined;
    },
    _reset: () => databases.clear(),
    /** The next read-write transaction aborts while committing, as on a full disk. */
    _failNextCommit: () => { failCommits++; },
  };
}

// ── refresh-store loader ─────────────────────────────────────────────────────
// Each call creates a fresh vm context with isolated fake IDB + Node's real
// Web Crypto. Real crypto means the AES-GCM round-trip and `extractable: false`
// behavior are exercised, not just stubbed.

/**
 * @param {{ withIdb?: boolean, shareWith?: any, crypto?: Crypto }} [opts]
 *   shareWith: another loadRefreshStore() result — a second tab of the same origin, on the same IndexedDB and
 *   localStorage. crypto: stands in for Web Crypto (to slow one tab's calls down).
 */
export function loadRefreshStore({ withIdb = true, shareWith = null, crypto = globalThis.crypto } = {}) {
  const fake = shareWith ? shareWith.fake : makeFakeIndexedDB();
  const { indexedDB, _peek, _reset, _failNextCommit } = fake;
  const localStorage = shareWith ? shareWith.localStorage : makeLocalStorage();

  /** @type {string[]} console.error lines, kept out of the test output */
  const consoleErrors = [];
  const ctx = {
    console: { ...console, error: (...args) => { consoleErrors.push(args.join(" ")); } },
    Promise, Object, Array, Map, Set, JSON, Error,
    Uint8Array, ArrayBuffer, DataView,
    TextEncoder, TextDecoder,
    crypto,
    indexedDB,
    localStorage,
    setTimeout, clearTimeout, DOMException,
  };
  vm.createContext(ctx);
  ctx.window = ctx;
  if (withIdb) vm.runInContext(IDB_SOURCE, ctx, { filename: "idb.js" });
  vm.runInContext(REFRESH_STORE_SOURCE, ctx, { filename: "refresh-store.js" });

  return {
    store: ctx.refreshStore,
    ctx,
    fake,
    localStorage,
    peek: _peek,
    reset: _reset,
    failNextCommit: _failNextCommit,
    consoleErrors,
  };
}

// ── store-v2 loader (state-machine tests that run the real store) ─────────────
// One device's store in its own vm context, on its own localStorage. `clock.now` is that device's clock (Date.now),
// read at every call so a test can move it forward. Pass the store as `overrideStubs.V2` to loadMachine.

const STORE_V2_PATH = path.resolve(__dirname, "../../js/sync/store-v2.js");
const STORE_V2_SOURCE = stripEsmMarker(fs.readFileSync(STORE_V2_PATH, "utf8"));

/** @type {any} */
let _realStoreV2 = null;
/** The real store-v2.js, loaded once, for the stub's pure functions. */
function realStoreV2() { return (_realStoreV2 ??= loadStoreV2().store); }

/** @param {{ initialStorage?: Record<string, string>, clock?: { now: number } }} [opts] */
export function loadStoreV2({ initialStorage = {}, clock } = {}) {
  const localStorage = makeLocalStorage(initialStorage);
  const ClockDate = clock ? class extends Date { static now() { return clock.now; } } : Date;
  const ctx = {
    localStorage,
    JSON, Object, Array, Set, Map, String, Number, Boolean, Math, Date: ClockDate,
    console, Error, isNaN, parseInt,
  };
  vm.createContext(ctx);
  ctx.window = ctx;
  vm.runInContext(STORE_V2_SOURCE, ctx, { filename: "store-v2.js" });
  return { store: ctx.syncStoreV2, localStorage };
}

// ── accounts loader (js/sync/accounts.js, ADR-082) ───────────────────────────
// One page: the real store-v2.js and accounts.js in one vm context, as index.html loads them. Pass `shareWith` (an
// earlier result) to load another page on the same localStorage and Web Locks: the same tab after a reload, or a second
// tab. The module reads the account it knows (writable) when it loads, so a new page is how a test reloads.
//   - localStorage is makeLocalStorage(): to refuse a write, replace its setItem (shared with every page).
//   - locks: true gives navigator.locks a minimal Web Locks (one exclusive queue per name, shared through shareWith);
//     false leaves navigator.locks out, as on iOS before 15.4.

const ACCOUNTS_PATH = path.resolve(__dirname, "../../js/sync/accounts.js");

function makeFakeLocks() {
  /** @type {Map<string, Promise<void>>} */
  const tails = new Map();
  /** @type {string[]} the names granted, in order */
  const granted = [];
  return {
    granted,
    /** @template T @param {string} name @param {() => Promise<T> | T} fn @returns {Promise<T>} */
    request(name, fn) {
      const prev = tails.get(name) ?? Promise.resolve();
      const run = prev.then(() => { granted.push(name); return fn(); });
      tails.set(name, run.then(() => {}, () => {}));
      return run;
    },
  };
}

/** @param {{ initialStorage?: Record<string, string>, shareWith?: any, locks?: boolean, crypto?: any }} [opts] */
export function loadAccounts({ initialStorage = {}, shareWith = null, locks = false, crypto = globalThis.crypto } = {}) {
  const localStorage = shareWith ? shareWith.localStorage : makeLocalStorage(initialStorage);
  const fakeLocks = shareWith ? shareWith.locks : (locks ? makeFakeLocks() : null);
  const ctx = {
    localStorage,
    navigator: fakeLocks ? { locks: fakeLocks } : {},
    crypto, TextEncoder, Uint8Array, ArrayBuffer,
    JSON, Object, Array, Set, Map, String, Number, Boolean, Math, Date, Promise,
    console, Error, TypeError, isNaN, parseInt, DOMException,
    setTimeout, clearTimeout,
  };
  vm.createContext(ctx);
  ctx.window = ctx;
  vm.runInContext(STORE_V2_SOURCE, ctx, { filename: "store-v2.js" });
  vm.runInContext(stripEsmMarker(fs.readFileSync(ACCOUNTS_PATH, "utf8")), ctx, { filename: "accounts.js" });
  return { accounts: ctx.syncAccounts, store: ctx.syncStoreV2, localStorage, locks: fakeLocks, ctx };
}

// ── drive-files loader (js/sync/drive-files.js, 2단계 계획 작업 2) ──────────────
// The real store-v2.js and drive-files.js in one vm context, as index.html loads them. drive-files.js reads
// `window._syncFilePrefix` when called: set `ctx._syncFilePrefix` ("" for the production host, "dev-" elsewhere).

const DRIVE_FILES_PATH = path.resolve(__dirname, "../../js/sync/drive-files.js");

export function loadDriveFiles({ initialStorage = {} } = {}) {
  const localStorage = makeLocalStorage(initialStorage);
  const ctx = {
    localStorage,
    JSON, Object, Array, Set, Map, String, Number, Boolean, Math, Date,
    console, Error, TypeError, isNaN, parseInt,
  };
  vm.createContext(ctx);
  ctx.window = ctx;
  vm.runInContext(STORE_V2_SOURCE, ctx, { filename: "store-v2.js" });
  vm.runInContext(stripEsmMarker(fs.readFileSync(DRIVE_FILES_PATH, "utf8")), ctx, { filename: "drive-files.js" });
  return { files: ctx.syncDriveFiles, store: ctx.syncStoreV2, localStorage, ctx };
}

// ── drive-book loader (js/sync/drive-book.js, 2단계 계획 작업 4) ────────────────
// The real store-v2.js, drive-files.js and drive-book.js in one vm context on one fake localStorage, as index.html
// loads them; `accounts: true` adds accounts.js after them (it loads after drive-book.js in index.html), so save sees
// syncAccounts.writable(). drive-book.js clears keys when it loads: pass the stored values as `initialStorage`.

const DRIVE_BOOK_PATH = path.resolve(__dirname, "../../js/sync/drive-book.js");

/** @param {{ initialStorage?: Record<string, string>, accounts?: boolean }} [opts] */
export function loadDriveBook({ initialStorage = {}, accounts = false } = {}) {
  const localStorage = makeLocalStorage(initialStorage);
  const ctx = {
    localStorage,
    JSON, Object, Array, Set, Map, String, Number, Boolean, Math, Date,
    console, Error, TypeError, isNaN, parseInt,
  };
  vm.createContext(ctx);
  ctx.window = ctx;
  vm.runInContext(STORE_V2_SOURCE, ctx, { filename: "store-v2.js" });
  vm.runInContext(stripEsmMarker(fs.readFileSync(DRIVE_FILES_PATH, "utf8")), ctx, { filename: "drive-files.js" });
  vm.runInContext(stripEsmMarker(fs.readFileSync(DRIVE_BOOK_PATH, "utf8")), ctx, { filename: "drive-book.js" });
  if (accounts) vm.runInContext(stripEsmMarker(fs.readFileSync(ACCOUNTS_PATH, "utf8")), ctx, { filename: "accounts.js" });
  return { book: ctx.syncDriveBook, store: ctx.syncStoreV2, accounts: ctx.syncAccounts, localStorage, ctx };
}

// ── account pages (state-machine tests across pages, ADR-082) ────────────────
// One page = the real store-v2.js, accounts.js and state-machine.js in one vm context (loadAccounts plus the machine),
// with a fake Google whose tokens carry the account's sub and a fake Drive holding one file per account. `shareWith`
// loads another page (a reload or a second tab) on the same localStorage, sessionStorage, Web Locks, refresh token and
// Drive. The world:
//   - uploads: every upload, as { sub, payload };
//   - requests: every Drive request, as { kind, sub, fileId } (find, download, upload; fileId for download and an
//     update);
//   - refresh.token: the refresh token in IndexedDB (shared by every page);
//   - revoked: the tokens revoked;
//   - net.hook(kind, refreshToken): may answer a token refresh instead of the fake (a dead refresh token);
//   - userinfo.hook(token): may answer userinfo instead of the fake (a missing email).
// A sign-in code is "code:<sub>"; its tokens are "tok:<sub>:<n>" and "rt:<sub>". The email of sub X is X@example.com.

export function makeAccountWorld() {
  let n = 0;
  /** @type {Map<string, { fileId: string, doc: any, v: number }>} sub -> that account's sync file */
  const drive = new Map();
  /** @type {{ sub: string, payload: any }[]} */
  const uploads = [];
  /** @type {{ kind: string, sub: string }[]} */
  const requests = [];
  return {
    drive, uploads, requests,
    revoked: /** @type {string[]} */ ([]),
    refresh: { token: /** @type {string | null} */ (null) },
    userinfo: { hook: /** @type {((token: string) => Promise<any>) | null} */ (null) },
    net: { hook: /** @type {((kind: string, rt: string) => Promise<any>) | null} */ (null) },
    accessFor: (/** @type {string} */ sub) => `tok:${sub}:${++n}`,
    subOf: (/** @type {string} */ token) => String(token).split(":")[1],
  };
}

/** @param {ReturnType<typeof makeAccountWorld>} world */
function makeAccountTransport(world) {
  const copy = (x) => JSON.parse(JSON.stringify(x));
  return {
    isIOS: () => false,
    revokeToken: (token) => { if (token) world.revoked.push(token); },
    beginRedirectAuth: async () => {},
    consumeRedirectCallback: () => null,
    exchangeCodeForToken: async (code) => {
      const sub = String(code).replace(/^code:/, "");
      return { ok: true, access_token: world.accessFor(sub), refresh_token: `rt:${sub}`, expires_in: 3600 };
    },
    refreshAccessToken: async (rt) => {
      const hooked = world.net.hook && await world.net.hook("refresh", rt);
      if (hooked) return hooked;
      return { ok: true, access_token: world.accessFor(String(rt).replace(/^rt:/, "")), refresh_token: null, expires_in: 3600 };
    },
    fetchUserInfo: async (token) => {
      const hooked = world.userinfo.hook && await world.userinfo.hook(token);
      if (hooked) return hooked;
      const sub = world.subOf(token);
      return { ok: true, status: 200, email: `${sub}@example.com`, sub };
    },
    findSyncFileId: async (token) => {
      world.requests.push({ kind: "find", sub: world.subOf(token) });
      const f = world.drive.get(world.subOf(token));
      return { fileId: f?.fileId ?? null, fileIds: f ? [f.fileId] : [], status: 200 };
    },
    downloadSyncFile: async (token, fileId) => {
      world.requests.push({ kind: "download", sub: world.subOf(token), fileId });
      const f = world.drive.get(world.subOf(token));
      if (!f || f.fileId !== fileId) return { doc: null, etag: null, status: 404 };
      return { doc: copy(f.doc), etag: `"e-${f.v}"`, status: 200 };
    },
    uploadSyncFile: async (token, payload, opts = {}) => {
      const sub = world.subOf(token);
      world.requests.push({ kind: "upload", sub, fileId: opts.fileId ?? null });
      world.uploads.push({ sub, payload: copy(payload) });
      let f = world.drive.get(sub);
      if (!f) { f = { fileId: `file-${sub}`, doc: null, v: 0 }; world.drive.set(sub, f); }
      f.doc = copy(payload);
      f.v++;
      return { ok: true, status: 200, etag: `"e-${f.v}"`, fileId: opts.fileId ? undefined : f.fileId };
    },
    deleteSyncFile: async () => ({ ok: true, status: 204 }),
    driveFileName: () => "sync.json",
    DRIVE_HOSTNAMES: [],
  };
}

/**
 * @param {{ world: ReturnType<typeof makeAccountWorld>, initialStorage?: Record<string, string>, shareWith?: any }} opts
 */
export function loadAccountPage({ world, initialStorage = {}, shareWith = null }) {
  const page = loadAccounts({ initialStorage, shareWith: shareWith?.page ?? null, locks: true });
  const ctx = page.ctx;
  ctx.syncTransport = makeAccountTransport(world);
  ctx.syncDebugLog = makeDebugLogStub();
  ctx.refreshStore = {
    saveRefreshToken: async (t) => { world.refresh.token = t; return true; },
    loadRefreshToken: async () => world.refresh.token,
    clearRefreshToken: async () => { world.refresh.token = null; },
  };
  ctx.sessionStorage = shareWith ? shareWith.ctx.sessionStorage : makeLocalStorage();
  ctx.navigator.onLine = true;
  ctx.location = { reload() {} };
  /** @type {string[]} */
  const snackbar = [];
  ctx._showSyncSnackbar = (msg) => { snackbar.push(msg); };
  Object.assign(ctx, { Symbol, isFinite, parseFloat, setImmediate, clearImmediate, _syncClientId: "test-client-id" });
  vm.runInContext(SOURCE, ctx, { filename: "state-machine.js" });
  const reloads = { count: 0 };
  const machine = ctx.createSyncMachine({ onStateChange: () => {}, reloadApp: () => { reloads.count++; } });
  // Lets the cycles run to the end.
  const settle = async () => {
    for (let i = 0; i < 6; i++) {
      for (let j = 0; j < 10; j++) await new Promise((r) => setImmediate(r));
      await new Promise((r) => setTimeout(r, 5));
    }
  };
  return { page, ctx, machine, accounts: page.accounts, store: page.store, localStorage: page.localStorage, reloads, snackbar,
    logEntries: ctx.syncDebugLog.entries, settle };
}

/**
 * What app.js does with the data when a page starts: the move of the legacy keys.
 * @param {ReturnType<typeof loadAccountPage>} p
 */
export function startAccountPage(p) {
  p.store.migrateLegacyIfNeeded();
}

// ── transport loader (for PKCE function tests) ───────────────────────────────
// transport.js needs only: location/sessionStorage/localStorage stubs, real
// Web Crypto, real fetch (overridable per-test), and Node base globals. No
// window.google or other browser-only auth SDK is required — Phase 2h step 4
// removed the GIS Token Client wrapper, so transport.js is pure PKCE +
// fetch().

/**
 * @param {object} [opts]
 * @param {{pathname?: string, search?: string, hash?: string, origin?: string}} [opts.location]
 * @param {Record<string, string>} [opts.sessionStorageInit]
 * @param {Record<string, string>} [opts.localStorageInit]
 * @param {(input: any, init?: any) => Promise<any>} [opts.fetch]
 * @param {string} [opts.userAgent]
 */
export function loadTransport(opts = {}) {
  const {
    location: locInit = {},
    sessionStorageInit = {},
    localStorageInit = {},
    fetch: fetchStub,
    userAgent = "Mozilla/5.0 (X11; Linux x86_64) Chrome/120",
  } = opts;

  const sessionStorage = makeLocalStorage(sessionStorageInit);
  const localStorage = makeLocalStorage(localStorageInit);

  // Capturing location proxy: tests inspect what `location.href = ...`
  // received without actually navigating.
  const location = {
    pathname: locInit.pathname ?? "/",
    search: locInit.search ?? "",
    hash: locInit.hash ?? "",
    origin: locInit.origin ?? "http://localhost:8080",
    _hrefAssignments: [],
    /** @type {string} */
    _href: "",
  };
  Object.defineProperty(location, "href", {
    get() { return location._href; },
    set(v) { location._href = v; location._hrefAssignments.push(v); },
  });

  // Wrap whichever fetch implementation we end up using so `fetchCalls`
  // captures every request (test-provided stubs included).
  const fetchCalls = [];
  const innerFetch = fetchStub ?? (async () => ({
    ok: true, status: 200,
    headers: { get: () => null },
    json: async () => ({}),
    text: async () => "",
  }));
  const fetch = async (url, init) => {
    fetchCalls.push({ url, init });
    return innerFetch(url, init);
  };

  // Minimal history stub. transport.js reads `history.length` when persisting
  // PKCE state and `history.go(-N)` is exercised through state-machine paths,
  // not transport directly — capturing calls here is enough for the few unit
  // tests that touch it.
  const history = {
    length: 1,
    _goCalls: /** @type {number[]} */ ([]),
    /** @param {number} n */
    go(n) { history._goCalls.push(n); },
  };

  const ctx = {
    console, Promise, Object, Array, Map, Set, JSON, Error,
    Uint8Array, ArrayBuffer, DataView,
    TextEncoder, TextDecoder,
    URL, URLSearchParams,
    btoa, atob,
    Date, Math,
    parseInt, parseFloat, String, Number, Boolean,
    setTimeout, clearTimeout, setImmediate, clearImmediate,
    crypto: globalThis.crypto,
    location,
    history,
    sessionStorage,
    localStorage,
    navigator: { userAgent, platform: "Linux x86_64", maxTouchPoints: 0 },
    FormData, Blob,   // uploadSyncFile's multipart create
    AbortController,  // fetchUserInfo cancels a request past its time limit
    fetch: (url, init) => fetch(url, init),
  };
  vm.createContext(ctx);
  ctx.window = ctx;
  vm.runInContext(TRANSPORT_SOURCE, ctx, { filename: "transport.js" });

  return {
    transport: ctx.syncTransport,
    ctx,
    location,
    history,
    sessionStorage,
    localStorage,
    fetchCalls,
  };
}

// ── Main loader ──────────────────────────────────────────────────────────────

export function loadMachine(opts = {}) {
  const {
    isIOS = false,
    uploadResult,
    findFileId,
    downloadResult,
    refreshResult,
    exchangeResult,
    initialRefreshToken = null,
    initialStorage = {},
    overrideStubs = {},
    useRealTimers = true,
    onlineFlag = true,
    accounts = {},
    machineOpts = {},
  } = opts;

  const localStorage = makeLocalStorage(initialStorage);
  const T = {
    ...makeTransportStub({
      isIOS, uploadResult, findFileId, downloadResult,
      refreshResult, exchangeResult,
    }),
    ...overrideStubs.T,
  };
  const V2 = { ...makeStoreV2Stub(), ...overrideStubs.V2 };
  const L = makeDebugLogStub();
  const A = { ...makeAccountsStub(accounts), ...overrideStubs.A };
  const refreshStore = overrideStubs.refreshStore ?? makeRefreshStoreStub({ initialToken: initialRefreshToken });

  const fakePending = new Map();
  let fakeNextId = 1;
  const fakeSetTimeout = (fn, delay) => {
    const id = fakeNextId++;
    fakePending.set(id, { fn, delay });
    return id;
  };
  const fakeClearTimeout = (id) => { fakePending.delete(id); };

  // Build context. window/self-reference must be set after createContext.
  const ctx = {
    console,
    Date,
    Math,
    Promise,
    Object,
    Array,
    Set,
    Map,
    JSON,
    Error,
    parseInt,
    parseFloat,
    String,
    Number,
    Boolean,
    Symbol,
    isFinite,
    isNaN,
    setTimeout: useRealTimers ? setTimeout : fakeSetTimeout,
    clearTimeout: useRealTimers ? clearTimeout : fakeClearTimeout,
    setImmediate,
    clearImmediate,
    localStorage,
    navigator: { onLine: onlineFlag },
    syncTransport: T,
    syncStoreV2: V2,
    syncAccounts: A,
    syncDebugLog: L,
    refreshStore,
    _syncClientId: "test-client-id",
  };

  vm.createContext(ctx);
  // Self-reference: scripts that read `window.X` should resolve to the same
  // bag of globals that the script writes to (e.g. `window.createSyncMachine = ...`).
  ctx.window = ctx;

  T.win = ctx;
  vm.runInContext(SOURCE, ctx, { filename: "state-machine.js" });

  const onStateChange = () => {};
  // reloadApp counts instead of reloading.
  const reloads = { count: 0 };
  const machine = ctx.createSyncMachine({ onStateChange, reloadApp: () => { reloads.count++; }, ...machineOpts });

  // Helper: find ctx snapshot at a specific event in the log.
  function ctxAt(eventType) {
    const entry = L.entries.find((e) => e.kind === "ACTION" && e.event === eventType);
    return entry?.ctx ?? null;
  }

  // Helper: drain microtasks so async _syncCycle settles.
  async function drain(times = 1) {
    for (let i = 0; i < times; i++) await new Promise((r) => setImmediate(r));
  }

  return {
    machine,
    ctx,
    stubs: { T, V2, L, A, refreshStore },
    logEntries: L.entries,
    localStorage,
    reloads,
    refreshStore,
    ctxAt,
    drain,
    fireAllTimers: () => fireAllPending(fakePending),
    pendingTimers: fakePending,
  };
}
