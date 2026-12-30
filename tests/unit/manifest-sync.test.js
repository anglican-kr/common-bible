// ── Unit tests for js/manifest-sync.js ───────────────────────────────────────
// Loads manifest-sync.js inside a fresh node:vm context per test with stubs
// for IndexedDB (snapshot store), Cache API (data + audio caches), and
// fetch (manifest endpoints). Covers the diff-based invalidation contract:
// removed entries are evicted, changed hashes are evicted, unchanged hashes
// stay, first-boot (no previous snapshot) is a no-op, and offline fetch
// failure leaves caches untouched.

import test from "node:test";
import assert from "node:assert";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { IDB_SOURCE } from "./harness.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = fs.readFileSync(
  path.resolve(__dirname, "../../js/manifest-sync.js"),
  "utf8",
);

// ── In-memory IndexedDB (matches audio-cache.test.js shape) ──────────────────

function makeFakeIDB() {
  const databases = new Map();
  // Connections opened and not yet closed (known-issues §114: the module once left every one open).
  let openConnections = 0;

  function fire(req, fn) {
    queueMicrotask(() => {
      try {
        req.result = fn();
        if (req.onsuccess) req.onsuccess({ target: req });
      } catch (err) {
        req.error = err;
        if (req.onerror) req.onerror({ target: req });
      }
    });
  }

  function makeStore(map) {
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
    };
  }

  function makeTransaction(db, names) {
    const arr = Array.isArray(names) ? names : [names];
    const stores = arr.map((n) => makeStore(db.stores.get(n)));
    const tx = {
      oncomplete: null,
      onerror: null,
      objectStore(name) {
        const idx = arr.indexOf(name);
        return stores[idx];
      },
    };
    queueMicrotask(() => { if (tx.oncomplete) tx.oncomplete({}); });
    return tx;
  }

  return {
    open(name, version) {
      const req = { result: null, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
      queueMicrotask(() => {
        let db = databases.get(name);
        const isNew = !db;
        if (isNew) {
          db = { version: 0, stores: new Map() };
          databases.set(name, db);
        }
        const needsUpgrade = isNew || db.version < version;
        const handle = {
          objectStoreNames: { contains: (n) => db.stores.has(n) },
          createObjectStore: (n) => {
            const m = new Map();
            db.stores.set(n, m);
            return makeStore(m);
          },
          transaction: (names) => makeTransaction(db, names),
          onversionchange: null,
          close: () => { openConnections--; },
        };
        openConnections++;
        req.result = handle;
        if (needsUpgrade) {
          db.version = version;
          if (req.onupgradeneeded) req.onupgradeneeded({ target: req });
        }
        if (req.onsuccess) req.onsuccess({ target: req });
      });
      return req;
    },
    _databases: databases,
    get _openConnections() { return openConnections; },
  };
}

// ── In-memory Cache API ──────────────────────────────────────────────────────

function makeFakeCaches() {
  const caches = new Map();

  function makeCache(store) {
    return {
      keys: async () => Array.from(store.keys()).map((url) => ({ url })),
      delete: async (req) => {
        const url = typeof req === "string" ? req : req.url;
        return store.delete(url);
      },
      put: async (req, _res) => {
        const url = typeof req === "string" ? req : req.url;
        store.set(url, true);
      },
      match: async (req) => {
        const url = typeof req === "string" ? req : req.url;
        return store.has(url) ? {} : undefined;
      },
    };
  }

  return {
    async open(name) {
      if (!caches.has(name)) caches.set(name, new Map());
      return makeCache(caches.get(name));
    },
    _store: caches,
  };
}

// ── Manifest fixtures ────────────────────────────────────────────────────────

function manifest(entries) {
  return { format: 1, generated_at: "2026-01-01T00:00:00Z", entries };
}

// ── Test harness ─────────────────────────────────────────────────────────────

function load({ fetchStub, fakeIDB = makeFakeIDB(), fakeCaches = makeFakeCaches() } = {}) {
  const win = {};
  const ctx = {
    window: win,
    indexedDB: fakeIDB,
    caches: fakeCaches,
    fetch: fetchStub || (async () => { throw new Error("fetch not stubbed"); }),
    location: { origin: "https://example.test" },
    queueMicrotask,
    setTimeout,
    clearTimeout,
    Promise,
    URL,
    Object,
    Set,
    console,
  };
  vm.createContext(ctx);
  vm.runInContext(IDB_SOURCE, ctx, { filename: "idb.js" });
  vm.runInContext(SOURCE, ctx);
  return { ms: win.manifestSync, fakeCaches, fakeIDB, ctx };
}

// ── _staleKeys: pure-function diff contract ──────────────────────────────────

test("_staleKeys: no previous snapshot returns empty", () => {
  const { ms } = load();
  const cur = manifest({ "bible/gen-1.json": "sha256:a" });
  assert.equal(ms._staleKeys(cur, null).size, 0);
});

test("_staleKeys: unchanged entries are not stale", () => {
  const { ms } = load();
  const prev = manifest({ "bible/gen-1.json": "sha256:a", "bible/gen-2.json": "sha256:b" });
  const cur = manifest({ "bible/gen-1.json": "sha256:a", "bible/gen-2.json": "sha256:b" });
  assert.equal(ms._staleKeys(cur, prev).size, 0);
});

test("_staleKeys: changed hash marks entry stale", () => {
  const { ms } = load();
  const prev = manifest({ "bible/gen-1.json": "sha256:old" });
  const cur = manifest({ "bible/gen-1.json": "sha256:new" });
  const stale = ms._staleKeys(cur, prev);
  assert.equal(stale.size, 1);
  assert.ok(stale.has("bible/gen-1.json"));
});

test("_staleKeys: removed entry marks stale", () => {
  const { ms } = load();
  const prev = manifest({ "bible/gen-1.json": "sha256:a", "bible/gen-2.json": "sha256:b" });
  const cur = manifest({ "bible/gen-1.json": "sha256:a" });
  const stale = ms._staleKeys(cur, prev);
  assert.equal(stale.size, 1);
  assert.ok(stale.has("bible/gen-2.json"));
});

test("_staleKeys: entries new in current (not in previous) are not stale", () => {
  const { ms } = load();
  const prev = manifest({ "bible/gen-1.json": "sha256:a" });
  const cur = manifest({ "bible/gen-1.json": "sha256:a", "bible/gen-2.json": "sha256:b" });
  assert.equal(ms._staleKeys(cur, prev).size, 0);
});

// ── _urlToManifestKey: path stripping ────────────────────────────────────────

test("_urlToManifestKey: strips /data/ prefix", () => {
  const { ms } = load();
  assert.equal(
    ms._urlToManifestKey("https://app.test/data/bible/gen-1.json"),
    "bible/gen-1.json",
  );
});

test("_urlToManifestKey: audio paths", () => {
  const { ms } = load();
  assert.equal(
    ms._urlToManifestKey("https://app.test/data/audio/1chr-1.mp3"),
    "audio/1chr-1.mp3",
  );
});

test("_urlToManifestKey: non-data path returns null", () => {
  const { ms } = load();
  assert.equal(ms._urlToManifestKey("https://app.test/js/app.js"), null);
});

test("_urlToManifestKey: invalid URL returns null", () => {
  const { ms } = load();
  assert.equal(ms._urlToManifestKey("not-a-url"), null);
});

// ── syncManifests: end-to-end with stubs ─────────────────────────────────────

test("syncManifests: first boot leaves cache entries alone (no prev snapshot)", async () => {
  const bible = manifest({ "bible/gen-1.json": "sha256:a" });
  const audio = manifest({ "audio/1chr-1.mp3": "sha256:x" });
  const fetchStub = async (url) => {
    const u = typeof url === "string" ? url : url.url;
    const body = u.includes("audio") ? audio : bible;
    return { ok: true, json: async () => body };
  };
  const { ms, fakeCaches } = load({ fetchStub });

  // Pre-seed data cache with entries that ARE in the manifest.
  const dataCache = await fakeCaches.open("data");
  await dataCache.put({ url: "https://example.test/data/bible/gen-1.json" });
  const audioCache = await fakeCaches.open("audio");
  await audioCache.put({ url: "https://example.test/data/audio/1chr-1.mp3" });

  await ms.syncManifests();

  assert.equal(fakeCaches._store.get("data").size, 1, "data entry kept");
  assert.equal(fakeCaches._store.get("audio").size, 1, "audio entry kept");
});

test("syncManifests: closes every connection it opens (known-issues §114)", async () => {
  const bible = manifest({ "bible/gen-1.json": "sha256:a" });
  const audio = manifest({ "audio/1chr-1.mp3": "sha256:x" });
  const fetchStub = async (url) => {
    const u = typeof url === "string" ? url : url.url;
    return { ok: true, json: async () => (u.includes("audio") ? audio : bible) };
  };
  const { ms, fakeIDB } = load({ fetchStub });

  await ms.syncManifests(); // first boot: reads both snapshots (none yet) and writes both
  await ms.syncManifests(); // second boot: reads this app's snapshots

  // The module swallows IndexedDB errors, so a pass that never reached IndexedDB would also leave nothing open.
  const snapshots = fakeIDB._databases.get("bible-manifest-sync")?.stores.get("snapshots");
  assert.deepEqual([...(snapshots?.keys() ?? [])].sort(), ["audio-v2", "bible-v2"], "both passes went through IndexedDB");
  assert.equal(fakeIDB._openConnections, 0);
});

test("syncManifests: second boot with changed hash evicts that entry only", async () => {
  // Boot 1: seed snapshot with "sha256:old".
  const oldBible = manifest({
    "bible/gen-1.json": "sha256:old",
    "bible/gen-2.json": "sha256:b",
  });
  const audio = manifest({});
  let currentBible = oldBible;
  const fetchStub = async (url) => {
    const u = typeof url === "string" ? url : url.url;
    const body = u.includes("audio") ? audio : currentBible;
    return { ok: true, json: async () => body };
  };
  const { ms, fakeCaches } = load({ fetchStub });

  const dataCache = await fakeCaches.open("data");
  await dataCache.put({ url: "https://example.test/data/bible/gen-1.json" });
  await dataCache.put({ url: "https://example.test/data/bible/gen-2.json" });

  await ms.syncManifests(); // snapshot stored

  // Boot 2: gen-1 hash changed, gen-2 unchanged.
  currentBible = manifest({
    "bible/gen-1.json": "sha256:new",
    "bible/gen-2.json": "sha256:b",
  });
  await ms.syncManifests();

  const remaining = Array.from(fakeCaches._store.get("data").keys());
  assert.equal(remaining.length, 1);
  assert.ok(remaining[0].endsWith("/data/bible/gen-2.json"),
            "gen-2 kept, gen-1 evicted");
});

test("syncManifests: network failure leaves caches untouched", async () => {
  const fetchStub = async () => { throw new Error("offline"); };
  const { ms, fakeCaches } = load({ fetchStub });

  const dataCache = await fakeCaches.open("data");
  await dataCache.put({ url: "https://example.test/data/bible/gen-1.json" });

  await ms.syncManifests();

  assert.equal(fakeCaches._store.get("data").size, 1,
               "cache preserved when manifest unreachable");
});

test("syncManifests: malformed manifest is ignored, cache preserved", async () => {
  const fetchStub = async () => ({ ok: true, json: async () => ({ no: "entries" }) });
  const { ms, fakeCaches } = load({ fetchStub });

  const dataCache = await fakeCaches.open("data");
  await dataCache.put({ url: "https://example.test/data/bible/gen-1.json" });

  await ms.syncManifests();

  assert.equal(fakeCaches._store.get("data").size, 1);
});

test("syncManifests: removed manifest entry evicts cache entry on second boot", async () => {
  let currentBible = manifest({
    "bible/gen-1.json": "sha256:a",
    "bible/gen-2.json": "sha256:b",
  });
  const audio = manifest({});
  const fetchStub = async (url) => {
    const u = typeof url === "string" ? url : url.url;
    return { ok: true, json: async () => (u.includes("audio") ? audio : currentBible) };
  };
  const { ms, fakeCaches } = load({ fetchStub });

  const dataCache = await fakeCaches.open("data");
  await dataCache.put({ url: "https://example.test/data/bible/gen-1.json" });
  await dataCache.put({ url: "https://example.test/data/bible/gen-2.json" });

  await ms.syncManifests(); // snapshot stored

  // gen-2 removed from manifest (e.g. book restructure).
  currentBible = manifest({ "bible/gen-1.json": "sha256:a" });
  await ms.syncManifests();

  const remaining = Array.from(fakeCaches._store.get("data").keys());
  assert.equal(remaining.length, 1);
  assert.ok(remaining[0].endsWith("/data/bible/gen-1.json"));
});

// ── 16-digit hashes (ADR-021 §2 「해시의 길이」) ─────────────────────────────
// The data repo cuts the SHA-256 to 16 hex digits. A device's snapshot still
// holds the 64-digit hashes from before, so a 64-digit hash and the 16-digit
// one cut from it must read as the same content; otherwise the first boot on
// the short manifests would evict every cached chapter and mp3.

const LONG_A = "sha256:3a7f903fdb6f5953631a124ca9bc315967c78d42284e8f446a67ba164f806b3c";
const LONG_B = "sha256:4c69b905b04dac013ffb96e68b320f502db2eedcfacb101e4518f211b2cf16cd";
const short = (h) => h.slice(0, "sha256:".length + 16);

test("_sameHash: a 64-digit hash and its 16-digit prefix are the same, in both directions", () => {
  const { ms } = load();
  assert.equal(ms._sameHash(LONG_A, short(LONG_A)), true);
  assert.equal(ms._sameHash(short(LONG_A), LONG_A), true);
});

test("_sameHash: a 16-digit hash that is not the prefix differs", () => {
  const { ms } = load();
  assert.equal(ms._sameHash(LONG_A, short(LONG_B)), false);
  // Same first 15 digits, last one differs.
  const near = short(LONG_A).slice(0, -1) + (LONG_A.at(22) === "0" ? "1" : "0");
  assert.equal(ms._sameHash(LONG_A, near), false);
});

test("_sameHash: two 16-digit hashes compare as equal strings", () => {
  const { ms } = load();
  assert.equal(ms._sameHash(short(LONG_A), short(LONG_A)), true);
  assert.equal(ms._sameHash(short(LONG_A), short(LONG_B)), false);
});

test("_sameHash: a prefix shorter than 16 digits does not vouch for the content", () => {
  const { ms } = load();
  const fifteen = LONG_A.slice(0, "sha256:".length + 15);
  assert.equal(ms._sameHash(LONG_A, fifteen), false);
  assert.equal(ms._sameHash(fifteen, LONG_A), false);
  assert.equal(ms._sameHash("sha256:3a7f", LONG_A), false);
});

test("_sameHash: another scheme, missing scheme, uppercase or non-hex values differ unless identical", () => {
  const { ms } = load();
  const hex = LONG_A.slice("sha256:".length);
  assert.equal(ms._sameHash(`sha512:${hex}`, short(LONG_A)), false);
  assert.equal(ms._sameHash(hex, short(LONG_A)), false);
  assert.equal(ms._sameHash(LONG_A.toUpperCase(), short(LONG_A)), false);
  assert.equal(ms._sameHash(`${short(LONG_A)}zz`, LONG_A), false);
  assert.equal(ms._sameHash(undefined, short(LONG_A)), false);
  assert.equal(ms._sameHash(42, 42), true, "identical values stay equal, as before");
});

test("_staleKeys: long snapshot against short manifest marks only the changed entry", () => {
  const { ms } = load();
  const prev = manifest({ "bible/gen-1.json": LONG_A, "bible/gen-2.json": LONG_B, "bible/gen-3.json": LONG_A });
  const cur = manifest({
    "bible/gen-1.json": short(LONG_A),
    "bible/gen-2.json": short(LONG_A), // content changed
    // gen-3 removed
  });
  assert.deepEqual([...ms._staleKeys(cur, prev)].sort(), ["bible/gen-2.json", "bible/gen-3.json"]);
});

test("_staleKeys: a mixed manifest (some long, some short) against either snapshot", () => {
  const { ms } = load();
  const mixed = manifest({ "bible/gen-1.json": LONG_A, "bible/gen-2.json": short(LONG_B) });
  assert.equal(ms._staleKeys(mixed, manifest({ "bible/gen-1.json": short(LONG_A), "bible/gen-2.json": LONG_B })).size, 0);
  assert.equal(ms._staleKeys(mixed, manifest({ "bible/gen-1.json": LONG_A, "bible/gen-2.json": short(LONG_B) })).size, 0);
  // A short snapshot meeting the long manifests again (data rollback) is no change either.
  assert.equal(ms._staleKeys(manifest({ "bible/gen-1.json": LONG_A }), manifest({ "bible/gen-1.json": short(LONG_A) })).size, 0);
});

/** The snapshot syncManifests stored under `key`, read through the same fake IndexedDB. */
function readSnapshot(fakeIDB, key) {
  return new Promise((resolve, reject) => {
    const req = fakeIDB.open("bible-manifest-sync", 1);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const get = req.result.transaction("snapshots", "readonly").objectStore("snapshots").get(key);
      get.onsuccess = () => resolve(get.result);
      get.onerror = () => reject(get.error);
    };
  });
}

test("syncManifests: switching from 64-digit to 16-digit manifests evicts nothing, then only what changed", async () => {
  const keys = ["bible/gen-1.json", "bible/gen-2.json", "lectionary/sanctoral.json"];
  const audioKeys = ["audio/gen-1.mp3", "audio/gen-2.mp3"];
  const longBible = manifest(Object.fromEntries(keys.map((k, i) => [k, i % 2 ? LONG_B : LONG_A])));
  const longAudio = manifest(Object.fromEntries(audioKeys.map((k, i) => [k, i % 2 ? LONG_B : LONG_A])));
  const shorten = (m) => manifest(Object.fromEntries(Object.entries(m.entries).map(([k, h]) => [k, short(h)])));
  let current = { bible: longBible, audio: longAudio };
  const fetchStub = async (url) => {
    const u = typeof url === "string" ? url : url.url;
    return { ok: true, json: async () => (u.includes("audio") ? current.audio : current.bible) };
  };
  const { ms, fakeCaches, fakeIDB } = load({ fetchStub });
  const dataCache = await fakeCaches.open("data");
  for (const k of keys) await dataCache.put({ url: `https://example.test/data/${k}` });
  const audioCache = await fakeCaches.open("audio");
  for (const k of audioKeys) await audioCache.put({ url: `https://example.test/data/${k}` });

  await ms.syncManifests(); // boot on today's 64-digit manifests: snapshot is long

  current = { bible: shorten(longBible), audio: shorten(longAudio) };
  await ms.syncManifests(); // first boot on the 16-digit manifests
  assert.equal(fakeCaches._store.get("data").size, keys.length, "no chapter evicted");
  assert.equal(fakeCaches._store.get("audio").size, audioKeys.length, "no mp3 evicted");
  assert.equal((await readSnapshot(fakeIDB, "bible-v2")).entries["bible/gen-1.json"], short(LONG_A),
               "the snapshot now holds the 16-digit hashes");

  // One chapter's content changes under the 16-digit manifests.
  current = { bible: manifest({ ...current.bible.entries, "bible/gen-2.json": short(LONG_A) }), audio: current.audio };
  await ms.syncManifests();
  const remaining = Array.from(fakeCaches._store.get("data").keys()).map((u) => u.replace("https://example.test/data/", ""));
  assert.deepEqual(remaining.sort(), ["bible/gen-1.json", "lectionary/sanctoral.json"]);
  assert.equal(fakeCaches._store.get("audio").size, audioKeys.length);
});

test("syncManifests: a snapshot that cannot be read is kept, so the next pass still evicts what changed", async () => {
  let current = manifest({ "bible/gen-1.json": "sha256:a", "bible/gen-2.json": "sha256:b" });
  const fetchStub = async (url) => {
    const u = typeof url === "string" ? url : url.url;
    return { ok: true, json: async () => (u.includes("audio") ? manifest({}) : current) };
  };
  const { ms, fakeCaches, fakeIDB, ctx } = load({ fetchStub });
  const dataCache = await fakeCaches.open("data");
  for (const k of ["bible/gen-1.json", "bible/gen-2.json"]) await dataCache.put({ url: `https://example.test/data/${k}` });
  await ms.syncManifests();

  // gen-2 changes while the reads fail (an open that gave up waiting); writes would still go through.
  current = manifest({ "bible/gen-1.json": "sha256:a", "bible/gen-2.json": "sha256:c" });
  const idb = ctx.bibleIdb;
  ctx.bibleIdb = {
    ...idb,
    withStore: (spec, store, mode, fn) => (mode === "readonly"
      ? Promise.reject(new DOMException("bible-manifest-sync v1: no answer", "TimeoutError"))
      : idb.withStore(spec, store, mode, fn)),
  };
  await ms.syncManifests();
  assert.equal((await readSnapshot(fakeIDB, "bible-v2")).entries["bible/gen-2.json"], "sha256:b", "the old snapshot stays");

  ctx.bibleIdb = idb;
  await ms.syncManifests();
  const remaining = Array.from(fakeCaches._store.get("data").keys()).map((u) => u.replace("https://example.test/data/", ""));
  assert.deepEqual(remaining, ["bible/gen-1.json"]);
});

test("syncManifests: fetches only the 16-digit manifests (the 64-digit pair is for older apps)", async () => {
  const urls = [];
  const fetchStub = async (url) => {
    urls.push(typeof url === "string" ? url : url.url);
    return { ok: true, json: async () => manifest({}) };
  };
  const { ms } = load({ fetchStub });
  await ms.syncManifests();
  assert.deepEqual(urls.sort(), ["/data/audio-manifest-v2.json", "/data/bible-manifest-v2.json"]);
});

test("syncManifests: a site without the 16-digit manifests (404) evicts nothing and keeps the old snapshot", async () => {
  let site = { bible: manifest({ "bible/gen-1.json": LONG_A }), audio: manifest({}) };
  const fetchStub = async (url) => {
    const u = typeof url === "string" ? url : url.url;
    const body = u.includes("audio") ? site.audio : site.bible;
    return body ? { ok: true, json: async () => body } : { ok: false, status: 404, json: async () => { throw new Error("404"); } };
  };
  const { ms, fakeCaches, fakeIDB } = load({ fetchStub });
  const dataCache = await fakeCaches.open("data");
  await dataCache.put({ url: "https://example.test/data/bible/gen-1.json" });
  await ms.syncManifests();
  site = { bible: null, audio: null };
  await ms.syncManifests();
  assert.equal(fakeCaches._store.get("data").size, 1);
  assert.equal((await readSnapshot(fakeIDB, "bible-v2")).entries["bible/gen-1.json"], LONG_A);
});


// ── Older apps on the same device (rollback) ─────────────────────────────────
// Apps before the -v2 manifests fetch the 64-hex pair, compare against the
// snapshots "bible"/"audio" with `!==`, and overwrite them. If this app wrote a
// 16-hex snapshot there, an app rollback (or an older dev build) would evict
// every chapter and mp3. This app keeps its own keys and only reads the old ones.

/** What js/manifest-sync.js did before the -v2 manifests (origin/dev 01743663), on the same storage. */
async function oldAppSync(fakeIDB, fakeCaches, longSite) {
  const db = await new Promise((resolve) => {
    const r = fakeIDB.open("bible-manifest-sync", 1);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains("snapshots")) r.result.createObjectStore("snapshots"); };
    r.onsuccess = () => resolve(r.result);
  });
  const get = (key) => new Promise((resolve) => {
    const g = db.transaction("snapshots", "readonly").objectStore("snapshots").get(key);
    g.onsuccess = () => resolve(g.result || null);
  });
  const put = (key, value) => new Promise((resolve) => {
    const tx = db.transaction("snapshots", "readwrite");
    tx.objectStore("snapshots").put(value, key);
    tx.oncomplete = () => resolve();
  });
  for (const [kind, cacheName] of [["bible", "data"], ["audio", "audio"]]) {
    const cur = longSite[kind];
    const prev = await get(kind);
    if (prev) {
      const cache = await fakeCaches.open(cacheName);
      for (const [key, oldHash] of Object.entries(prev.entries)) {
        if (cur.entries[key] === undefined || cur.entries[key] !== oldHash) {
          for (const req of await cache.keys()) if (req.url.endsWith(`/data/${key}`)) await cache.delete(req);
        }
      }
    }
    await put(kind, cur);
  }
}

function deviceAcrossApps() {
  const fakeIDB = makeFakeIDB();
  const fakeCaches = makeFakeCaches();
  const long = {
    bible: manifest({ "bible/gen-1.json": LONG_A, "bible/gen-2.json": LONG_B }),
    audio: manifest({ "audio/gen-1.mp3": LONG_A }),
  };
  const shorten = (m) => manifest(Object.fromEntries(Object.entries(m.entries).map(([k, h]) => [k, short(h)])));
  const site = { long, short: { bible: shorten(long.bible), audio: shorten(long.audio) } };
  const fetchStub = async (url) => {
    const u = typeof url === "string" ? url : url.url;
    const pair = u.includes("-v2") ? site.short : site.long;
    return { ok: true, json: async () => (u.includes("audio") ? pair.audio : pair.bible) };
  };
  const { ms } = load({ fetchStub, fakeIDB, fakeCaches });
  /** Change one chapter on the site: both pairs, as the data build writes them. */
  const change = (key, hash) => {
    site.long = { ...site.long, bible: manifest({ ...site.long.bible.entries, [key]: hash }) };
    site.short = { ...site.short, bible: manifest({ ...site.short.bible.entries, [key]: short(hash) }) };
  };
  const seed = async () => {
    const d = await fakeCaches.open("data");
    for (const k of Object.keys(long.bible.entries)) await d.put({ url: `https://example.test/data/${k}` });
    const a = await fakeCaches.open("audio");
    for (const k of Object.keys(long.audio.entries)) await a.put({ url: `https://example.test/data/${k}` });
  };
  return { fakeIDB, fakeCaches, site, ms, change, seed,
           oldApp: () => oldAppSync(fakeIDB, fakeCaches, site.long), newApp: () => ms.syncManifests() };
}

const dataKeys = (fakeCaches) => [...fakeCaches._store.get("data").keys()].map((u) => u.replace("https://example.test/data/", "")).sort();

test("old app → new app → old app again (a rollback): nothing evicted, the old snapshot keeps 64 digits", async () => {
  const d = deviceAcrossApps();
  await d.oldApp();
  await d.seed();
  await d.newApp();
  assert.deepEqual(dataKeys(d.fakeCaches), ["bible/gen-1.json", "bible/gen-2.json"]);
  assert.equal((await readSnapshot(d.fakeIDB, "bible")).entries["bible/gen-1.json"], LONG_A, "old key untouched");
  assert.equal((await readSnapshot(d.fakeIDB, "bible-v2")).entries["bible/gen-1.json"], short(LONG_A));
  await d.oldApp();
  assert.deepEqual(dataKeys(d.fakeCaches), ["bible/gen-1.json", "bible/gen-2.json"]);
  assert.equal(d.fakeCaches._store.get("audio").size, 1);
  await d.newApp(); // and forward again
  assert.deepEqual(dataKeys(d.fakeCaches), ["bible/gen-1.json", "bible/gen-2.json"]);
  assert.equal(d.fakeCaches._store.get("audio").size, 1);
});

test("old app → new app → (one chapter changes) → old app: only that chapter is evicted", async () => {
  const d = deviceAcrossApps();
  await d.oldApp();
  await d.seed();
  await d.newApp();
  d.change("bible/gen-2.json", LONG_A);
  await d.oldApp();
  assert.deepEqual(dataKeys(d.fakeCaches), ["bible/gen-1.json"]);
  assert.equal(d.fakeCaches._store.get("audio").size, 1);
});

test("old app → new app with one chapter changed in between: only that chapter is evicted", async () => {
  const d = deviceAcrossApps();
  await d.oldApp();
  await d.seed();
  d.change("bible/gen-1.json", LONG_B);
  await d.newApp();
  assert.deepEqual(dataKeys(d.fakeCaches), ["bible/gen-2.json"]);
  assert.equal(d.fakeCaches._store.get("audio").size, 1);
});

// ── 바뀐 데이터가 있었는지(ADR-045 §4: 바뀐 때만 오프라인 저장을 다시 받는다) ──

test("syncManifests: tells whether the data files changed since the last pass (changed, added, removed)", async () => {
  let bible = manifest({ "bible/gen-1.json": "sha256:a" });
  let audio = manifest({ "audio/gen-1.mp3": "sha256:x" });
  const { ms } = load({
    fetchStub: async (url) => ({ ok: true, json: async () => (url.includes("audio") ? audio : bible) }),
  });
  assert.equal(await ms.syncManifests(), false, "no snapshot to compare with");
  assert.equal(await ms.syncManifests(), false, "unchanged");
  bible = manifest({ "bible/gen-1.json": "sha256:b" });
  assert.equal(await ms.syncManifests(), true, "changed");
  bible = manifest({ "bible/gen-1.json": "sha256:b", "bible/gen-2.json": "sha256:c" });
  assert.equal(await ms.syncManifests(), true, "added");
  bible = manifest({ "bible/gen-2.json": "sha256:c" });
  assert.equal(await ms.syncManifests(), true, "removed");
  audio = manifest({ "audio/gen-1.mp3": "sha256:y" });
  assert.equal(await ms.syncManifests(), false, "the offline save holds no audio");
});

test("syncManifests: audio that started while the manifests were on their way keeps its mp3 until a later pass", async () => {
  let bible = manifest({ "bible/gen-1.json": "sha256:a" });
  let audio = manifest({ "audio/gen-1.mp3": "sha256:x" });
  const { ms, fakeCaches, fakeIDB } = load({
    fetchStub: async (url) => ({ ok: true, json: async () => (url.includes("audio") ? audio : bible) }),
  });
  await ms.syncManifests();
  await (await fakeCaches.open("audio")).put({ url: "https://example.test/data/audio/gen-1.mp3" });
  bible = manifest({ "bible/gen-1.json": "sha256:b" });
  audio = manifest({ "audio/gen-1.mp3": "sha256:y" });
  assert.equal(await ms.syncManifests(() => true), true, "the text is still compared");
  assert.equal(fakeCaches._store.get("audio").size, 1);
  assert.equal((await readSnapshot(fakeIDB, "audio-v2")).entries["audio/gen-1.mp3"], "sha256:x");
  await ms.syncManifests(() => false);
  assert.equal(fakeCaches._store.get("audio").size, 0);
});

test("syncManifests: a failure in the audio cache still tells that the data files changed", async () => {
  let bible = manifest({ "bible/gen-1.json": "sha256:a" });
  let audio = manifest({ "audio/gen-1.mp3": "sha256:x" });
  const { ms, fakeCaches, fakeIDB } = load({
    fetchStub: async (url) => ({ ok: true, json: async () => (url.includes("audio") ? audio : bible) }),
  });
  await ms.syncManifests();
  bible = manifest({ "bible/gen-1.json": "sha256:b" });
  audio = manifest({ "audio/gen-1.mp3": "sha256:y" });
  const open = fakeCaches.open;
  fakeCaches.open = async (name) => (name === "audio" ? { keys: async () => { throw new Error("cache error"); } } : open(name));
  assert.equal(await ms.syncManifests(), true);
  assert.equal((await readSnapshot(fakeIDB, "audio-v2")).entries["audio/gen-1.mp3"], "sha256:x", "the next pass evicts the mp3");
});

test("syncManifests: with no space to store the snapshot, later passes do not evict the same files again", async () => {
  let current = manifest({ "bible/gen-1.json": "sha256:a" });
  const { ms, fakeCaches, fakeIDB, ctx } = load({
    fetchStub: async (url) => ({ ok: true, json: async () => (url.includes("audio") ? manifest({}) : current) }),
  });
  await ms.syncManifests();
  current = manifest({ "bible/gen-1.json": "sha256:b" });
  const idb = ctx.bibleIdb;
  ctx.bibleIdb = {
    ...idb,
    withStore: (spec, store, mode, fn) => (mode === "readwrite"
      ? Promise.reject(new DOMException("no space", "QuotaExceededError")) : idb.withStore(spec, store, mode, fn)),
  };
  assert.equal(await ms.syncManifests(), true);
  const dataCache = await fakeCaches.open("data");
  await dataCache.put({ url: "https://example.test/data/bible/gen-1.json" });   // fetched again
  assert.equal(await ms.syncManifests(), false);
  assert.equal(fakeCaches._store.get("data").size, 1);

  ctx.bibleIdb = idb;
  await ms.syncManifests();
  assert.equal((await readSnapshot(fakeIDB, "bible-v2")).entries["bible/gen-1.json"], "sha256:b", "stored once there is room");
});

test("syncManifests: a cache that cannot be opened keeps the snapshot, so the next pass still evicts the changed file", async () => {
  let current = manifest({ "bible/gen-1.json": "sha256:a" });
  const { ms, fakeCaches, fakeIDB } = load({
    fetchStub: async (url) => ({ ok: true, json: async () => (url.includes("audio") ? manifest({}) : current) }),
  });
  await ms.syncManifests();
  await (await fakeCaches.open("data")).put({ url: "https://example.test/data/bible/gen-1.json" });
  current = manifest({ "bible/gen-1.json": "sha256:b" });
  const open = fakeCaches.open;
  fakeCaches.open = async () => { throw new Error("cache error"); };
  await ms.syncManifests().catch(() => {});
  assert.equal((await readSnapshot(fakeIDB, "bible-v2")).entries["bible/gen-1.json"], "sha256:a");
  fakeCaches.open = open;
  assert.equal(await ms.syncManifests(), true);
  assert.equal(fakeCaches._store.get("data").size, 0);
});

test("syncManifests: the service worker's stored copies are not compared, so nothing is evicted while the server cannot be reached", async () => {
  let entries = "a";
  let copy = false;
  const { ms, fakeCaches, fakeIDB } = load({
    fetchStub: async (url) => ({ ok: true, headers: new Headers(copy ? { "X-Stored-Copy": "1" } : {}),
      json: async () => manifest({ [url.includes("audio") ? "audio/gen-1.mp3" : "bible/gen-1.json"]: `sha256:${entries}` }) }),
  });
  await ms.syncManifests();
  await (await fakeCaches.open("data")).put({ url: "https://example.test/data/bible/gen-1.json" });
  await (await fakeCaches.open("audio")).put({ url: "https://example.test/data/audio/gen-1.mp3" });
  entries = "b";   // the worker stored the new manifests, and the page stopped before it compared them
  copy = true;
  assert.equal(await ms.syncManifests(), false);
  assert.deepEqual([fakeCaches._store.get("data").size, fakeCaches._store.get("audio").size], [1, 1]);
  assert.equal((await readSnapshot(fakeIDB, "audio-v2")).entries["audio/gen-1.mp3"], "sha256:a", "left for the next pass");
  copy = false;
  assert.equal(await ms.syncManifests(), true);
  assert.deepEqual([fakeCaches._store.get("data").size, fakeCaches._store.get("audio").size], [0, 0]);
});
