// @ts-check
// ── Refresh Token Store ───────────────────────────────────────────────────────
// AES-GCM encrypted IndexedDB store for OAuth refresh tokens (Phase 2i / PKCE).
//
// Key is generated extractable: false so structured-clone roundtrip into IDB
// preserves it, but no JS code (ours or attacker's via subtle.exportKey) can
// pull the raw bytes out — the key only flows through encrypt/decrypt.
//
// XSS still beats us: an attacker that runs in our origin can call
// loadRefreshToken() the same way we do. Strict CSP (index.html line 5) is
// the actual XSS defense; encryption-at-rest only hardens against passive
// storage exfiltration (malicious extensions reading IDB, device-level dump).
//
// IndexedDB layout:
//   db   = "bible-drive-sync" (v1)
//   keys store: { id="aes" → CryptoKey (non-extractable AES-GCM 256) }
//   tokens store: { id="refresh" → { iv: Uint8Array(12), ciphertext: ArrayBuffer, gen: string | null } }
//
// Clear mark (localStorage "bible-drive-token-generation"): every sign-out
// (clearRefreshToken without `failed`) writes a new random value before it
// reaches IndexedDB. A token is saved with
// the value it saw when its save began (gen), and loadRefreshToken uses it only
// while that is still the current value. So a sign-out holds even when its
// delete could not run (the DB did not open in time, the page closed first) and
// when a save that began before it writes after its delete: the next connect
// needs consent. localStorage because it is written at once, seen by every tab,
// and does not depend on the DB opening. Tokens saved before the mark existed
// have no gen and stay usable until the first clear.

/** @typedef {import("../types.js").RefreshTokenStore} RefreshTokenStore */

const _KEYS_STORE = "keys";
const _TOKENS_STORE = "tokens";
const _KEY_ID = "aes";
const _TOKEN_ID = "refresh";

// ── IndexedDB plumbing ────────────────────────────────────────────────────────
// Opened through globalThis.bibleIdb (js/idb.js, ADR-015 D3). Each operation
// opens its own connection and closes it when done, and a version change
// requested in another tab closes it. This DB holds credentials only.

/** @type {import("../types.js").IdbSpec} */
const _DB = {
  name: "bible-drive-sync",
  version: 1,
  upgrade(db) {
    if (!db.objectStoreNames.contains(_KEYS_STORE))   db.createObjectStore(_KEYS_STORE);
    if (!db.objectStoreNames.contains(_TOKENS_STORE)) db.createObjectStore(_TOKENS_STORE);
  },
};

let _idbMissingLogged = false;
/**
 * js/idb.js loads before this file (index.html). When it did not, fail with
 * that reason rather than a bare TypeError.
 * @returns {import("../types.js").BibleIdb}
 */
function _idb() {
  const idb = globalThis.bibleIdb;
  if (idb) return idb;
  const err = new Error("refresh-store: js/idb.js did not load (globalThis.bibleIdb is missing)");
  if (!_idbMissingLogged) { _idbMissingLogged = true; console.error(err.message); }
  throw err;
}

/** @returns {Promise<IDBDatabase>} */
function _openDB() {
  return _idb().open(_DB);
}

/**
 * @template T
 * @param {IDBRequest<T>} req
 * @returns {Promise<T>}
 */
function _reqAsPromise(req) {
  return _idb().request(req);
}

/**
 * Write in one transaction and wait until it completes: a write that aborts
 * while committing (disk full) rejects instead of counting as saved.
 * @param {IDBDatabase} db
 * @param {string} storeName
 * @param {(store: IDBObjectStore) => void} write
 * @returns {Promise<void>}
 */
function _commit(db, storeName, write) {
  const tx = db.transaction(storeName, "readwrite");
  write(tx.objectStore(storeName));
  return _idb().done(tx);
}

/**
 * @param {Uint8Array | undefined} a
 * @param {Uint8Array | undefined} b
 * @returns {boolean}
 */
function _sameBytes(a, b) {
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// ── Clear mark ────────────────────────────────────────────────────────────────

const _GENERATION_KEY = "bible-drive-token-generation";

/** @returns {string | null} the current mark; null before the first clear */
function _generation() {
  try { return localStorage.getItem(_GENERATION_KEY); } catch { return null; }
}

/** Voids every token saved so far: a new random mark, unique per call. */
function _newGeneration() {
  const value = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => b.toString(16).padStart(2, "0")).join("");
  try {
    localStorage.setItem(_GENERATION_KEY, value);
  } catch {
    // Storage refused it: the delete is all there is, as before the mark.
  }
}

// ── Tokens handed out ─────────────────────────────────────────────────────────
// The record each token loadRefreshToken returned came from: its mark and its
// IV (every save draws a fresh random IV, so the IV names the record). A
// rotation saves its new token under the mark of the token it replaces, and a
// token Google refused is dropped only while it is still the stored record:
// a sign-out or a newer token in between wins (another tab, or the await
// between a sign-out's mark and its sign-in flag in drive-sync.js).
// Entries stay for the page's life: two refreshes in flight may have read the
// same token, and the one that finishes second still needs its record (a few
// tokens per page at most). They are keyed by the token's SHA-256, not the
// token: the page keeps no refresh token in memory past the calls that use it,
// a signed-out or refused one included.

/** @type {Map<string, { gen: string | null, iv: Uint8Array }>} key: _handle(token) */
const _handedOut = new Map();

/**
 * @param {string} plain a refresh token
 * @returns {Promise<string>} its SHA-256 in hex
 */
async function _handle(plain) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(plain));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

// ── Key management ────────────────────────────────────────────────────────────

/** @returns {Promise<CryptoKey>} */
async function _getOrCreateKey() {
  const db = await _openDB();
  try {
    /** @type {CryptoKey | undefined} */
    const existing = await _reqAsPromise(
      db.transaction(_KEYS_STORE, "readonly").objectStore(_KEYS_STORE).get(_KEY_ID),
    );
    if (existing) return existing;

    // First call ever: generate a fresh AES-GCM key. extractable: false is the
    // load-bearing flag — once stored, neither our code nor an attacker can
    // call subtle.exportKey on it.
    const fresh = await crypto.subtle.generateKey(
      { name: "AES-GCM", length: 256 },
      false,
      ["encrypt", "decrypt"],
    );
    // Look again and write in one read-write transaction. Read-write
    // transactions on a store run one at a time, across tabs too, so when two
    // first calls race (two tabs finishing sign-in at once) the later one finds
    // the earlier one's key and uses it: overwriting it would leave the token
    // encrypted with it unreadable.
    let key = fresh;
    await _commit(db, _KEYS_STORE, (store) => {
      const req = store.get(_KEY_ID);
      // Issued from the success event, so the put is part of this transaction.
      req.onsuccess = () => {
        if (req.result) key = req.result;
        else store.put(fresh, _KEY_ID);
      };
    });
    return key;
  } finally {
    db.close();
  }
}

// ── Public API ────────────────────────────────────────────────────────────────

/**
 * Resolves true when the token is stored, false when a sign-out voided it
 * first (nothing to store then; not an error).
 * @param {string} plain
 * @param {{ replacing?: string }} [opts] replacing: the token this one rotates
 *   (from loadRefreshToken); the new token keeps that token's mark, so a
 *   sign-out after that token was read voids the new one too.
 * @returns {Promise<boolean>}
 */
async function saveRefreshToken(plain, { replacing } = {}) {
  // Read the current mark before the first await: a clear that comes while this
  // save runs voids the token this save writes. A rotation goes back to when the
  // token it replaces was read (a recorded mark, so looking it up after the
  // digest's await changes nothing).
  const current = _generation();
  const from = replacing === undefined ? undefined : _handedOut.get(await _handle(replacing));
  const gen = from ? from.gen : current;
  const key = await _getOrCreateKey();
  // AES-GCM requires a unique IV per (key, plaintext) pair. 12 bytes is the
  // standard length and keeps overhead minimal.
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(plain),
  );
  const db = await _openDB();
  try {
    let saved = false;
    await _commit(db, _TOKENS_STORE, (store) => {
      // Look when the transaction runs: a clear since this save began voided
      // this token, and a connect after that clear may have stored a current
      // one, which this void token must not overwrite. Nothing to save then;
      // the sign-out wins and the save ends without an error.
      const req = store.get(_TOKEN_ID);
      req.onsuccess = () => {
        if (_generation() !== gen) return;
        store.put({ iv, ciphertext, gen }, _TOKEN_ID);
        saved = true;
      };
    });
    return saved;
  } finally {
    db.close();
  }
}

/** @returns {Promise<string | null>} */
async function loadRefreshToken() {
  /** @type {IDBDatabase} */
  let db;
  try {
    db = await _openDB();
  } catch (err) {
    // js/idb.js did not load (a broken page), or the open gave up waiting
    // (TimeoutError, js/idb.js): not "no token". Reject so the caller records
    // why (state-machine REFRESH_LOAD_FAIL in the sync log).
    if (!globalThis.bibleIdb) throw err;
    if (/** @type {{ name?: unknown } | null} */ (err)?.name === "TimeoutError") throw err;
    // Safari private mode, quota exhausted, etc. Caller treats as "no token"
    // and falls through to NEEDS_CONSENT.
    return null;
  }

  try {
    /** @type {{ iv: Uint8Array; ciphertext: ArrayBuffer; gen?: string | null } | undefined} */
    const record = await _reqAsPromise(
      db.transaction(_TOKENS_STORE, "readonly").objectStore(_TOKENS_STORE).get(_TOKEN_ID),
    );
    if (!record) return null;
    if ((record.gen ?? null) !== _generation()) {
      // Saved before the last clear: a delete that did not run, or a save that
      // wrote after it. Never hand it out; drop it (best-effort). Look again in
      // the read-write transaction: a save in another tab may have written a
      // current token since the read above, and that one must stay.
      try {
        await _commit(db, _TOKENS_STORE, (store) => {
          const req = store.get(_TOKEN_ID);
          req.onsuccess = () => {
            /** @type {{ gen?: string | null } | undefined} */
            const now = req.result;
            if (now && (now.gen ?? null) !== _generation()) store.delete(_TOKEN_ID);
          };
        });
      } catch { /* still void */ }
      return null;
    }

    let key;
    try {
      key = await _getOrCreateKey();
    } catch (err) {
      // Same rule as the open above: an open that gave up waiting is not "no token".
      if (/** @type {{ name?: unknown } | null} */ (err)?.name === "TimeoutError") throw err;
      return null;
    }

    try {
      // Cast around TS 5.7+ Uint8Array<ArrayBufferLike> vs ArrayBuffer
      // distinction. Runtime invariant: we only ever store Uint8Array IVs
      // produced by crypto.getRandomValues, which are always ArrayBuffer-backed.
      const plain = await crypto.subtle.decrypt(
        { name: "AES-GCM", iv: /** @type {BufferSource} */ (record.iv) },
        key,
        record.ciphertext,
      );
      const token = new TextDecoder().decode(plain);
      _handedOut.set(await _handle(token), { gen: record.gen ?? null, iv: record.iv });
      return token;
    } catch {
      // Decrypt failure = stale ciphertext (key was regenerated, IDB partially
      // wiped, etc.). Drop the unrecoverable record so we don't loop on every
      // cold start. Best-effort: db.transaction() itself throws when a version
      // change elsewhere has closed the connection meanwhile (js/idb.js). Look
      // again in the read-write transaction, as for a void token above: a save
      // in another tab may have written a new token since the read, and that
      // one must stay. A record is the one read when its IV is the same (each
      // save draws a fresh random IV).
      try {
        await _commit(db, _TOKENS_STORE, (store) => {
          const req = store.get(_TOKEN_ID);
          req.onsuccess = () => {
            /** @type {{ iv?: Uint8Array } | undefined} */
            const now = req.result;
            if (now && _sameBytes(now.iv, record.iv)) store.delete(_TOKEN_ID);
          };
        });
      } catch { /* best-effort */ }
      return null;
    }
  } finally {
    db.close();
  }
}

/**
 * A sign-out: the new mark is written before the first await, so a caller
 * that does not wait (signOut) has already voided the token. The delete is
 * best-effort.
 *
 * With `failed` (a token from loadRefreshToken that Google refused): drop that
 * record only if it is still the stored one, and write no mark. A token stored
 * since (a sign-in in another tab) stays; the refused one is dead at Google
 * anyway, so a delete that does not run costs one more refused refresh. A
 * refused token this page did not hand out names no record: nothing is done
 * (never a sign-out's mark, which would void tokens other tabs stored).
 * @param {{ failed?: string }} [opts]
 * @returns {Promise<void>}
 */
async function clearRefreshToken({ failed } = {}) {
  if (failed === undefined) _newGeneration();   // a sign-out: before the first await
  const from = failed === undefined ? undefined : _handedOut.get(await _handle(failed));
  if (failed !== undefined && !from) return;
  /** @type {IDBDatabase} */
  let db;
  try {
    db = await _openDB();
  } catch {
    return;
  }
  try {
    await _commit(db, _TOKENS_STORE, (store) => {
      if (!from) {
        store.delete(_TOKEN_ID);
        return;
      }
      const req = store.get(_TOKEN_ID);
      req.onsuccess = () => {
        /** @type {{ iv?: Uint8Array } | undefined} */
        const now = req.result;
        if (now && _sameBytes(now.iv, from.iv)) store.delete(_TOKEN_ID);
      };
    });
  } catch {
    // db.transaction() itself throws on a connection a version change has closed.
  } finally {
    db.close();
  }
}

window.refreshStore = { saveRefreshToken, loadRefreshToken, clearRefreshToken };

// ESM module marker (ADR-019). No runtime effect; signals TypeScript that
// this file is module-scoped, isolating function/typedef names.
export {};
