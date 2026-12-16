// ── Unit tests for js/sync/drive-book.js ─────────────────────────────────────
// What this device noted about the account's Drive files ("bible-drive-files", 2단계 계획 작업 4, 해석 1-3, 9, 10). The
// harness loads the real store-v2.js, drive-files.js and drive-book.js in one vm context on one fake localStorage
// (loadDriveBook); `accounts: true` adds accounts.js so save sees syncAccounts.writable().

import { test } from "node:test";
import assert from "node:assert/strict";

import { loadDriveBook } from "./harness.js";

const KEY = "bible-drive-files";
const DOC_KEY = "bible-bookmarks-v2";
const HASH_KEY = "bible-sync-doc-hash";
const ACCOUNT_KEY = "bible-sync-account";
const ACC = "a".repeat(32);
const DEV = "0f8fad5b-d9cb-469f-a165-70867728950e";
const OTHER = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

const RETIRED = [
  "bible-drive-cache-file-id", "bible-drive-cache-file-name", "bible-drive-cache-etag",
  "bible-drive-cache-synced-hash", "bible-drive-cache-synced-u", "bible-drive-base-ids", "bible-drive-sync-updated",
];

// Values from the vm context have that context's prototypes; compare them as JSON.
const plain = (x) => JSON.parse(JSON.stringify(x));

function record(over = {}) {
  return {
    v: 2, gen: "g1", account: ACC, deviceId: DEV, firstConnected: "2026-12-01", logDbId: "db1",
    own: { [`dev-bookmarks-${DEV}.json`]: { id: "f1", version: "3", md5: "m1", sent: "h1" } },
    others: { f9: { name: `dev-bookmarks-${OTHER}.json`, md5: "m9", skipped: true } },
    base: { [`dev-bookmarks-${DEV}.json`]: "h1" },
    forced: [`dev-settings-${DEV}.json`],
    listed: ["f1", "f9"],
    ...over,
  };
}

// A storage where the doc hash matches the doc (no doc, no hash) and the book holds `rec`.
const withRecord = (rec, extra = {}) => ({ [KEY]: JSON.stringify(rec), ...extra });

function assertEmpty(book, account = ACC, deviceId = DEV) {
  assert.equal(book.v, 2);
  assert.equal(book.logDbId, null);
  assert.equal(typeof book.gen, "string");
  assert.ok(book.gen.length > 0);
  assert.equal(book.account, account);
  assert.equal(book.deviceId, deviceId);
  assert.equal(book.firstConnected, null);
  assert.deepEqual(plain(book.own), {});
  assert.deepEqual(plain(book.others), {});
  assert.deepEqual(plain(book.base), {});
  assert.deepEqual(plain(book.forced), []);
  assert.deepEqual(plain(book.listed), []);
}

// ── load ────────────────────────────────────────────────────────────────────

test("KEY is bible-drive-files", () => {
  assert.equal(loadDriveBook().book.KEY, KEY);
});

test("a stored record of this account and device id reads back as stored", () => {
  const rec = record();
  const { book } = loadDriveBook({ initialStorage: withRecord(rec) });
  const b = book.load(ACC, DEV);
  for (const k of Object.keys(rec)) assert.deepEqual(plain(b[k]), rec[k], k);
});

test("a missing record reads as an empty book", () => {
  assertEmpty(loadDriveBook().book.load(ACC, DEV));
});

test("a record of another account or device id reads as an empty book", () => {
  const { book } = loadDriveBook({ initialStorage: withRecord(record()) });
  assertEmpty(book.load("b".repeat(32), DEV), "b".repeat(32), DEV);
  assertEmpty(book.load(ACC, OTHER), ACC, OTHER);
});

test("damaged JSON reads as empty", () => {
  const { book } = loadDriveBook({ initialStorage: { [KEY]: "{not json" } });
  assertEmpty(book.load(ACC, DEV));
});

test("a record of the wrong shape or version reads as empty", () => {
  const bad = [
    null, [], "x", 3,
    record({ v: 3 }), record({ v: "2" }), record({ v: undefined }), record({ gen: 5 }), record({ gen: "" }),
    record({ own: [] }), record({ own: { n: "x" } }), record({ others: null }), record({ others: { f: 1 } }),
    record({ base: { n: 1 } }), record({ forced: "n" }), record({ forced: [1] }), record({ listed: {} }),
    record({ firstConnected: 7 }),
  ];
  for (const rec of bad) {
    const { book } = loadDriveBook({ initialStorage: { [KEY]: JSON.stringify(rec) } });
    assertEmpty(book.load(ACC, DEV));
  }
});

// 5단계 계획 해석 6, 8: logDbId names the user-data DB the read-log notes were taken against. The record is written as
// v 2 so an earlier build, which reads only v 1, starts from an empty book; this build still reads a v 1 record, whose
// read-log notes the cycle then drops (logDbId null).
test("a v 1 record of an earlier build reads with its notes and logDbId null", () => {
  const { logDbId: _drop, ...rest } = record();
  const v1 = { ...rest, v: 1 };
  for (const rec of [v1, { ...v1, logDbId: "db1" }]) {
    const { book } = loadDriveBook({ initialStorage: withRecord(rec) });
    const b = book.load(ACC, DEV);
    assert.equal(b.v, 2);
    assert.equal(b.logDbId, null, "v 1 기록에는 DB 식별자가 없다");
    assert.equal(b.gen, "g1");
    for (const k of ["firstConnected", "own", "others", "base", "forced", "listed"]) assert.deepEqual(plain(b[k]), rec[k], k);
  }
});

test("a record whose logDbId is neither a string nor null reads as an empty book", () => {
  const { logDbId: _drop, ...missing } = record();
  for (const rec of [missing, record({ logDbId: 5 }), record({ logDbId: {} }), record({ logDbId: ["db1"] })]) {
    const { book } = loadDriveBook({ initialStorage: withRecord(rec) });
    assertEmpty(book.load(ACC, DEV));
  }
  const { book } = loadDriveBook({ initialStorage: withRecord(record({ logDbId: null })) });
  const b = book.load(ACC, DEV);
  assert.equal(b.gen, "g1");
  assert.equal(b.logDbId, null);
});

test("empty books get a new gen each time", () => {
  const { book } = loadDriveBook();
  assert.notEqual(book.load(ACC, DEV).gen, book.load(ACC, DEV).gen);
});

// ── save ────────────────────────────────────────────────────────────────────

test("save writes the record without the load state, and the saved book saves again", () => {
  const { book, localStorage } = loadDriveBook();
  const b = book.load(ACC, DEV);
  b.firstConnected = "2026-12-15";
  b.base["n"] = "h";
  assert.equal(book.save(b), true);
  const stored = JSON.parse(localStorage.getItem(KEY));
  assert.deepEqual(Object.keys(stored).sort(),
    ["account", "base", "deviceId", "firstConnected", "forced", "gen", "listed", "logDbId", "others", "own", "v"]);
  assert.equal(stored.gen, b.gen);
  assert.equal(stored.firstConnected, "2026-12-15");
  b.forced.push("n");
  assert.equal(book.save(b), true, "the book's own write is not someone else's");
  assert.deepEqual(JSON.parse(localStorage.getItem(KEY)).forced, ["n"]);
  assert.deepEqual(plain(book.load(ACC, DEV).forced), ["n"]);
});

test("a record is saved as v 2 with logDbId", () => {
  {
    const { book, localStorage } = loadDriveBook();
    const b = book.load(ACC, DEV);
    b.logDbId = "db-x";
    assert.equal(book.save(b), true);
    const stored = JSON.parse(localStorage.getItem(KEY));
    assert.equal(stored.v, 2);
    assert.equal(stored.logDbId, "db-x");
    assert.equal(book.load(ACC, DEV).logDbId, "db-x");
  }
  // A v 1 record saved again becomes v 2, its logDbId null until the cycle sets it.
  {
    const { logDbId: _drop, ...rest } = record();
    const { book, localStorage } = loadDriveBook({ initialStorage: withRecord({ ...rest, v: 1 }) });
    assert.equal(book.saveOutcome(book.load(ACC, DEV)), "saved");
    const stored = JSON.parse(localStorage.getItem(KEY));
    assert.equal(stored.v, 2);
    assert.equal(stored.logDbId, null);
    assert.equal(stored.gen, "g1");
  }
});

test("save is refused on a page that may not write", () => {
  const { book, localStorage } = loadDriveBook({
    initialStorage: { [ACCOUNT_KEY]: JSON.stringify({ hash: ACC }), ...withRecord(record()) },
    accounts: true,
  });
  const b = book.load(ACC, DEV);
  b.forced = [];
  assert.equal(book.save(b), true, "the page's account is the remembered one");
  // Another tab signed in with another account.
  localStorage.setItem(ACCOUNT_KEY, JSON.stringify({ hash: "c".repeat(32) }));
  const before = localStorage.getItem(KEY);
  b.forced = ["x"];
  assert.equal(book.save(b), false);
  assert.equal(localStorage.getItem(KEY), before);
});

test("save is refused when the stored record's gen changed or it was removed after load", () => {
  // Removed after load (another tab's load dropped it, 해석 2).
  {
    const { book, localStorage } = loadDriveBook({ initialStorage: withRecord(record()) });
    const b = book.load(ACC, DEV);
    localStorage.removeItem(KEY);
    assert.equal(book.save(b), false);
    assert.equal(localStorage.getItem(KEY), null);
  }
  // Replaced by a record of another gen.
  {
    const { book, localStorage } = loadDriveBook({ initialStorage: withRecord(record()) });
    const b = book.load(ACC, DEV);
    const other = JSON.stringify(record({ gen: "g2" }));
    localStorage.setItem(KEY, other);
    assert.equal(book.save(b), false);
    assert.equal(localStorage.getItem(KEY), other);
  }
  // None at load, one written since.
  {
    const { book, localStorage } = loadDriveBook();
    const b = book.load(ACC, DEV);
    const other = JSON.stringify(record({ gen: "g2" }));
    localStorage.setItem(KEY, other);
    assert.equal(book.save(b), false);
    assert.equal(localStorage.getItem(KEY), other);
  }
  // Two books loaded from the same record: gen marks the record, not each save, so both go ahead (the cycle holds the
  // lock, 해석 3 — gen guards against the removal at load only).
  {
    const { book } = loadDriveBook({ initialStorage: withRecord(record()) });
    const a = book.load(ACC, DEV);
    const b = book.load(ACC, DEV);
    assert.equal(book.save(a), true);
    assert.equal(book.save(b), true, "a wrote the same gen: the record is still the one b was loaded with");
  }
});

test("an empty book read over another account's record replaces it", () => {
  const { book, localStorage } = loadDriveBook({ initialStorage: withRecord(record({ account: "b".repeat(32) })) });
  const b = book.load(ACC, DEV);
  assert.equal(book.save(b), true);
  assert.equal(JSON.parse(localStorage.getItem(KEY)).account, ACC);
});

test("an empty book read over damaged JSON replaces it", () => {
  const { book, localStorage } = loadDriveBook({ initialStorage: { [KEY]: "{not json" } });
  assert.equal(book.save(book.load(ACC, DEV)), true);
  assert.equal(JSON.parse(localStorage.getItem(KEY)).deviceId, DEV);
});

test("save returns false when storage refuses the write", () => {
  const { book, localStorage } = loadDriveBook();
  const b = book.load(ACC, DEV);
  localStorage.setItem = () => { throw new Error("QuotaExceededError"); };
  assert.equal(book.save(b), false);
});

test("saveOutcome tells a refusal for the storage quota apart from the others", () => {
  // Saved.
  {
    const { book } = loadDriveBook();
    assert.equal(book.saveOutcome(book.load(ACC, DEV)), "saved");
  }
  // The browser's quota: "full", and save is false.
  {
    const { book, localStorage } = loadDriveBook();
    const b = book.load(ACC, DEV);
    localStorage.setItem = () => { throw Object.assign(new Error("full"), { name: "QuotaExceededError" }); };
    assert.equal(book.saveOutcome(b), "full");
    assert.equal(book.save(b), false);
  }
  // Any other refusal by the browser.
  {
    const { book, localStorage } = loadDriveBook();
    const b = book.load(ACC, DEV);
    localStorage.setItem = () => { throw Object.assign(new Error("denied"), { name: "SecurityError" }); };
    assert.equal(book.saveOutcome(b), "failed");
  }
  // The stored record is not the one loaded.
  {
    const { book, localStorage } = loadDriveBook({ initialStorage: withRecord(record()) });
    const b = book.load(ACC, DEV);
    localStorage.setItem(KEY, JSON.stringify(record({ gen: "g2" })));
    assert.equal(book.saveOutcome(b), "failed");
  }
  // A page that may not write.
  {
    const { book, localStorage } = loadDriveBook({
      initialStorage: { [ACCOUNT_KEY]: JSON.stringify({ hash: ACC }), ...withRecord(record()) },
      accounts: true,
    });
    const b = book.load(ACC, DEV);
    localStorage.setItem(ACCOUNT_KEY, JSON.stringify({ hash: "c".repeat(32) }));
    assert.equal(book.saveOutcome(b), "failed");
  }
});

// ── at module load ──────────────────────────────────────────────────────────

test("loading drops the record when the doc hash does not match, and keeps it when it does", () => {
  // A doc and its hash as saveLocal writes them.
  const first = loadDriveBook();
  first.store.saveLocal(first.store.loadLocal());
  const doc = first.localStorage.getItem(DOC_KEY);
  const hash = first.localStorage.getItem(HASH_KEY);
  assert.ok(doc !== null && hash !== null);

  const keeps = [
    { [DOC_KEY]: doc, [HASH_KEY]: hash },
    {}, // no doc and no hash
  ];
  for (const s of keeps) {
    const page = loadDriveBook({ initialStorage: withRecord(record(), s) });
    assert.notEqual(page.localStorage.getItem(KEY), null);
    assert.equal(page.book.load(ACC, DEV).gen, "g1");
  }

  const drops = [
    { [DOC_KEY]: doc },                       // an older build saved without the hash
    { [DOC_KEY]: doc + " ", [HASH_KEY]: hash }, // another build changed the doc
    { [HASH_KEY]: hash },                     // the doc is gone
  ];
  for (const s of drops) {
    const page = loadDriveBook({ initialStorage: withRecord(record(), s) });
    assert.equal(page.localStorage.getItem(KEY), null);
    assertEmpty(page.book.load(ACC, DEV));
  }
});

// 5단계 계획 해석 9: saveLocal writes "s5:", and a doc an earlier build (2.3.20 on) saved with "s2:" still keeps the
// record; the cycle then reads the read-log files again by logDbId. No hash or another notation drops it, as before.
test("at load a doc hashed s2: keeps the record, one with no hash or another notation drops it", () => {
  const first = loadDriveBook();
  first.store.saveLocal(first.store.loadLocal());
  const doc = first.localStorage.getItem(DOC_KEY);
  const hash = first.localStorage.getItem(HASH_KEY);
  assert.ok(hash.startsWith("s5:"), hash);
  const sum = hash.slice(3);
  for (const h of ["s2:" + sum, "s5:" + sum]) {
    const page = loadDriveBook({ initialStorage: withRecord(record(), { [DOC_KEY]: doc, [HASH_KEY]: h }) });
    assert.equal(page.book.load(ACC, DEV).gen, "g1", h);
  }
  for (const extra of [{ [DOC_KEY]: doc }, { [DOC_KEY]: doc, [HASH_KEY]: "s1:" + sum }, { [DOC_KEY]: doc, [HASH_KEY]: sum }]) {
    const page = loadDriveBook({ initialStorage: withRecord(record(), extra) });
    assert.equal(page.localStorage.getItem(KEY), null, JSON.stringify(extra[HASH_KEY] ?? null));
    assertEmpty(page.book.load(ACC, DEV));
  }
});

test("loading drops the record when the doc hash cannot be checked: the check throws or the store is missing", () => {
  const hooks = [
    (ctx) => { ctx.syncStoreV2.docHashMatches = () => { throw new TypeError("boom"); }; },
    (ctx) => { ctx.syncStoreV2 = undefined; },
  ];
  for (const beforeBook of hooks) {
    const page = loadDriveBook({ initialStorage: withRecord(record()), beforeBook });
    assert.equal(page.localStorage.getItem(KEY), null, "the safe side: the next cycle reads every file again");
  }
});

test("loading removes the seven retired keys", () => {
  const initial = { "bible-drive-sync": "1", [ACCOUNT_KEY]: JSON.stringify({ hash: ACC }) };
  for (const k of RETIRED) initial[k] = "x";
  const { localStorage } = loadDriveBook({ initialStorage: initial });
  for (const k of RETIRED) assert.equal(localStorage.getItem(k), null, k);
  assert.equal(localStorage.getItem("bible-drive-sync"), "1");
  assert.notEqual(localStorage.getItem(ACCOUNT_KEY), null);
});
