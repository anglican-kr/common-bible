// @ts-check

// Content-hash manifest sync. Replaces the prior DATA_CACHE / AUDIO_CACHE
// rev-bump strategy with per-entry lazy invalidation (ADR-021).
//
// On boot, and while the app stays open (js/app.js `createDataChecker`), fetch /data/bible-manifest-v2.json + /data/audio-manifest-v2.json
// (sw.js routes both network-first; 16-hex hashes, ADR-021 §2 「해시의 길이」 —
// the 64-hex pair at the old names is for older apps), diff against the previous snapshot
// stored in IndexedDB, and delete Cache API entries whose hash changed
// since last sync. The user pulls fresh content on demand the next time
// they navigate to that chapter or play that mp3.
//
// First boot has no previous snapshot, so nothing is invalidated — the
// matching cache name changes from the migration release (data-3 → data,
// audio-1 → audio) already purge legacy entries via the activate handler.

window.manifestSync = (() => {
  const STORE = "snapshots";
  // Opened through globalThis.bibleIdb (js/idb.js, loaded before this file), which
  // closes each connection after the operation (ADR-015 D3, known-issues §114).
  /** @type {import("./types.js").IdbSpec} */
  const DB = {
    name: "bible-manifest-sync",
    version: 1,
    upgrade(db) {
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
    },
  };

  const BIBLE_MANIFEST_URL = "/data/bible-manifest-v2.json";
  const AUDIO_MANIFEST_URL = "/data/audio-manifest-v2.json";
  const DATA_CACHE = "data";
  const AUDIO_CACHE = "audio";

  /** @typedef {{ format: number, generated_at: string, entries: Record<string, string> }} Manifest */

  let _idbMissingLogged = false;
  /**
   * js/idb.js loads before this file (index.html). When it did not, fail with
   * that reason: syncManifests swallows the errors, so say it once here.
   * @returns {import("./types.js").BibleIdb}
   */
  function _idb() {
    const idb = globalThis.bibleIdb;
    if (idb) return idb;
    const err = new Error("manifest-sync: js/idb.js did not load (globalThis.bibleIdb is missing)");
    if (!_idbMissingLogged) { _idbMissingLogged = true; console.error(err.message); }
    throw err;
  }

  /**
   * @param {string} key
   * @returns {Promise<Manifest | null>}
   */
  async function _getSnapshot(key) {
    const idb = _idb();
    /** @type {Manifest | undefined} */
    const snapshot = await idb.withStore(DB, STORE, "readonly", (store) => idb.request(store.get(key)));
    return snapshot || null;
  }

  /**
   * Resolves once the snapshot is committed.
   * @param {string} key
   * @param {Manifest} manifest
   * @returns {Promise<void>}
   */
  async function _putSnapshot(key, manifest) {
    const idb = _idb();
    await idb.withStore(DB, STORE, "readwrite", (store) => idb.request(store.put(manifest, key)));
  }

  // sw.js puts this header on the stored copy it answers with when the server cannot be reached.
  const STORED_COPY_HEADER = "X-Stored-Copy";

  /**
   * The manifest the server has now, or null. The service worker's stored copy counts as null: it can be newer than the
   * snapshot (mp3s put off, a pass cut short), and evicting without the server leaves nothing to replace the files with.
   * `navigator.onLine` does not tell this case: it stays true on a network that does not get through.
   * @param {string} url
   * @returns {Promise<Manifest | null>}
   */
  async function _fetchManifest(url) {
    try {
      const res = await fetch(url, { cache: "no-cache" });
      if (!res.ok || res.headers?.get(STORED_COPY_HEADER)) return null;
      const data = await res.json();
      if (!data || typeof data !== "object" || !data.entries) return null;
      return /** @type {Manifest} */ (data);
    } catch {
      return null;
    }
  }

  /**
   * Convert a cached request URL (e.g. https://app/data/bible/gen-1.json)
   * to the manifest entry key (e.g. bible/gen-1.json). Returns null when
   * the path is not under /data/.
   * @param {string} requestUrl
   * @returns {string | null}
   */
  function _urlToManifestKey(requestUrl) {
    try {
      const { pathname } = new URL(requestUrl);
      const prefix = "/data/";
      if (!pathname.startsWith(prefix)) return null;
      return pathname.slice(prefix.length);
    } catch {
      return null;
    }
  }

  // A content hash is "<scheme>:<lowercase hex>". The data repo writes 16 hex
  // digits of the SHA-256 (ADR-021 §2 「해시의 길이」); manifests before that
  // carried all 64. A device's snapshot can hold either length, so the two are
  // compared by prefix: equal when the shorter one is long enough to identify
  // the content and the longer one starts with it.
  const HASH_RE = /^(sha256):([0-9a-f]+)$/;
  const MIN_HASH_HEX = 16;

  /**
   * Do two manifest hashes name the same content? Equal strings always do (as
   * before). Otherwise both must be `sha256:` hashes of lowercase hex, the
   * shorter at least MIN_HASH_HEX digits, and the longer must start with it.
   * Anything else — another scheme, malformed values, a prefix shorter than
   * MIN_HASH_HEX — counts as different, so a doubtful value evicts the cached
   * copy rather than keeping stale content.
   * @param {unknown} a
   * @param {unknown} b
   * @returns {boolean}
   */
  function _sameHash(a, b) {
    if (a === b) return true;
    if (typeof a !== "string" || typeof b !== "string") return false;
    const ma = HASH_RE.exec(a);
    const mb = HASH_RE.exec(b);
    if (!ma || !mb || ma[1] !== mb[1]) return false;
    const [shorter, longer] = ma[2].length <= mb[2].length ? [ma[2], mb[2]] : [mb[2], ma[2]];
    return shorter.length >= MIN_HASH_HEX && longer.startsWith(shorter);
  }

  /**
   * Diff current vs previous manifest. Returns the manifest keys whose
   * hash should cause the corresponding cache entry to be evicted:
   *  - removed from current (file deleted)
   *  - hash changed between previous and current (content changed; a
   *    16-digit hash and the 64-digit one it was cut from are the same, see
   *    _sameHash)
   *
   * Entries present in current but absent from previous are NOT invalidated:
   * the cached entry could have been written before the manifest existed
   * and the manifest entry is the new ground truth — we keep it until the
   * next change.
   *
   * @param {Manifest} current
   * @param {Manifest | null} previous
   * @returns {Set<string>}
   */
  function _staleKeys(current, previous) {
    const stale = new Set();
    if (!previous) return stale;
    for (const [key, oldHash] of Object.entries(previous.entries)) {
      const newHash = current.entries[key];
      if (newHash === undefined) {
        stale.add(key);
      } else if (!_sameHash(newHash, oldHash)) {
        stale.add(key);
      }
    }
    return stale;
  }

  /**
   * Rejects when the cache cannot be opened or read, so the caller does not store the snapshot: the files not evicted
   * here would otherwise never be compared again.
   * @param {string} cacheName
   * @param {Set<string>} staleKeys
   */
  async function _invalidateCache(cacheName, staleKeys) {
    if (!staleKeys.size) return 0;
    const cache = await caches.open(cacheName);
    const requests = await cache.keys();
    let evicted = 0;
    for (const req of requests) {
      const key = _urlToManifestKey(req.url);
      if (!key) continue;
      if (!staleKeys.has(key)) continue;
      await cache.delete(req);
      evicted++;
    }
    return evicted;
  }

  /**
   * Also clear the matching rows from the audio LRU sidecar so totalSize
   * accounting and pickEvictions don't reference deleted Cache entries.
   * @param {Set<string>} staleKeys
   */
  async function _pruneAudioSidecar(staleKeys) {
    if (!staleKeys.size) return;
    const ac = window.bibleAudioCache;
    if (!ac) return;
    const urls = [];
    for (const key of staleKeys) {
      urls.push(`${location.origin}/data/${key}`);
    }
    try { await ac.removeEntries(urls); } catch { /* best-effort */ }
  }

  // Snapshot keys. This app keeps the 16-hex manifests under keys of its own and
  // never writes or deletes the old ones: apps before the -v2 manifests read
  // "bible"/"audio" and compare with `!==`, so a 16-hex snapshot there would make
  // an older app (a rollback of the app, an older dev build) evict everything.
  // With no snapshot of its own yet, the first run takes the old app's 64-hex
  // snapshot as the previous one; _sameHash makes that a no-op for unchanged
  // files (ADR-021 §2 「해시의 길이」).
  const SNAPSHOT_KEYS = {
    bible: { key: "bible-v2", legacy: "bible" },
    audio: { key: "audio-v2", legacy: "audio" },
  };

  // The manifests already acted on whose snapshot could not be stored (no space left). Without them every later pass of
  // this page would evict, and 「오프라인 저장」 fetch, the same files again.
  /** @type {{ bible: Manifest | null, audio: Manifest | null }} */
  const _unsaved = { bible: null, audio: null };

  /** @param {"bible" | "audio"} kind @param {Manifest} manifest */
  async function _remember(kind, manifest) {
    _unsaved[kind] = manifest;
    try {
      await _putSnapshot(SNAPSHOT_KEYS[kind].key, manifest);
      _unsaved[kind] = null;
    } catch { /* kept in memory until a later pass stores it */ }
  }

  /**
   * The previous manifest for `kind`: this app's snapshot, else the older app's.
   * Rejects when the snapshot DB cannot be read (an open that gave up waiting,
   * js/idb.js missing): "no snapshot" would let the caller store the current
   * manifest unchecked, and the files that changed would never be evicted.
   * @param {"bible" | "audio"} kind
   * @returns {Promise<Manifest | null>}
   */
  async function _previous(kind) {
    const unsaved = _unsaved[kind];
    if (unsaved) return unsaved;
    const { key, legacy } = SNAPSHOT_KEYS[kind];
    const own = await _getSnapshot(key);
    if (own) return own;
    return _getSnapshot(legacy);
  }

  /**
   * Run one sync pass. Safe to call repeatedly; cheap when no diff.
   * @param {() => boolean} [audioBusy]  asked once the manifests are in: true leaves the audio cache and its snapshot as
   *   they are, so a later pass evicts the changed mp3s (the user pressed play while the manifests were on their way)
   * @returns {Promise<boolean>} whether a file of the bible manifest changed, was added or was removed since the last
   *   pass, so 「오프라인 저장」 has something to fetch (ADR-045 §4); false without an earlier snapshot
   */
  async function syncManifests(audioBusy) {
    const [bibleCurrent, audioCurrent] = await Promise.all([
      _fetchManifest(BIBLE_MANIFEST_URL),
      _fetchManifest(AUDIO_MANIFEST_URL),
    ]);

    let changed = false;
    // A snapshot that cannot be read is skipped, not treated as absent: the
    // stored one stays for the next pass to compare against.
    if (bibleCurrent) {
      const prev = await _previous("bible").catch(() => undefined);
      if (prev !== undefined) {
        const stale = _staleKeys(bibleCurrent, prev);
        changed = stale.size > 0 || (!!prev && Object.keys(bibleCurrent.entries).some((key) => !(key in prev.entries)));
        await _invalidateCache(DATA_CACHE, stale);
        await _remember("bible", bibleCurrent);
      }
    }

    if (audioCurrent) {
      const prev = await _previous("audio").catch(() => undefined);
      if (prev === undefined || audioBusy?.()) return changed;
      // The bible snapshot is stored by now, so a failure here must not lose `changed`: no later pass would report it.
      // The audio snapshot stays as it was, and the next pass evicts again.
      try {
        const stale = _staleKeys(audioCurrent, prev);
        await _invalidateCache(AUDIO_CACHE, stale);
        await _pruneAudioSidecar(stale);
        await _remember("audio", audioCurrent);
      } catch { /* best-effort */ }
    }
    return changed;
  }

  return {
    syncManifests,
    // Internals exposed for unit tests; not part of the public surface.
    _sameHash,
    _staleKeys,
    _urlToManifestKey,
  };
})();
