// ── Unit tests for js/sync/drive-files.js ────────────────────────────────────
// File names and the file format of the per-device, per-feature Drive files (2단계 계획 작업 2, 해석 7, 10, 15). The
// harness loads the real store-v2.js and drive-files.js in one vm context (loadDriveFiles); `ctx._syncFilePrefix` is the
// value drive-sync.js sets ("" on the production host, "dev-" elsewhere).

import { test } from "node:test";
import assert from "node:assert/strict";

import { loadDriveFiles } from "./harness.js";

const DEV = "0f8fad5b-d9cb-469f-a165-70867728950e";
const OTHER = "7c9e6679-7425-40de-944b-e07fc1f90ae7";

// Values from the vm context have that context's prototypes; compare them as JSON.
const plain = (x) => JSON.parse(JSON.stringify(x));

function prod() { const page = loadDriveFiles(); page.ctx._syncFilePrefix = ""; return page; }
function dev() { const page = loadDriveFiles(); page.ctx._syncFilePrefix = "dev-"; return page; }

// ── prefix, legacyName ──────────────────────────────────────────────────────

test("prefix: \"\" only when drive-sync.js set \"\"; dev- otherwise, also when unset", () => {
  assert.equal(prod().files.prefix(), "");
  assert.equal(dev().files.prefix(), "dev-");
  assert.equal(loadDriveFiles().files.prefix(), "dev-");
});

test("legacyName: sync.json on production, dev-sync.json elsewhere", () => {
  assert.equal(prod().files.legacyName(), "sync.json");
  assert.equal(dev().files.legacyName(), "dev-sync.json");
});

test("KINDS: the seven features in the plan's order, the profile (ADR-094 §6) before the device info", () => {
  assert.deepEqual(plain(prod().files.KINDS), ["bookmarks", "settings", "position", "progress", "reading-log", "profile", "device"]);
});

// ── parseName ───────────────────────────────────────────────────────────────

test("parseName: reads production and dev names on their own host", () => {
  assert.deepEqual(plain(prod().files.parseName(`bookmarks-${DEV}.json`)), { kind: "bookmarks", deviceId: DEV, suffix: "" });
  assert.deepEqual(plain(dev().files.parseName(`dev-settings-${DEV}.json`)), { kind: "settings", deviceId: DEV, suffix: "" });
  for (const kind of ["position", "progress", "reading-log", "device"]) {
    assert.equal(prod().files.parseName(`${kind}-${DEV}.json`)?.kind, kind);
  }
});

test("parseName: rejects an unknown feature, a 35-character id, upper case", () => {
  const { files } = prod();
  assert.equal(files.parseName(`notes-${DEV}.json`), null);
  assert.equal(files.parseName(`reading-${DEV}.json`), null);
  assert.equal(files.parseName(`bookmarks-${DEV.slice(1)}.json`), null);
  assert.equal(files.parseName(`bookmarks-${DEV.slice(1)}-2026.json`), null);
  assert.equal(files.parseName(`bookmarks-${DEV.toUpperCase()}.json`), null);
  assert.equal(files.parseName(`Bookmarks-${DEV}.json`), null);
  assert.equal(files.parseName(`reading-log-${DEV}-Delta.json`), null);
  assert.equal(files.parseName(`bookmarks-${DEV}.JSON`), null);
});

test("parseName: takes the suffixes -2026, -delta, -2027-delta", () => {
  const { files } = prod();
  assert.deepEqual(plain(files.parseName(`reading-log-${DEV}-2026.json`)), { kind: "reading-log", deviceId: DEV, suffix: "-2026" });
  assert.deepEqual(plain(files.parseName(`bookmarks-${DEV}-delta.json`)), { kind: "bookmarks", deviceId: DEV, suffix: "-delta" });
  assert.deepEqual(plain(files.parseName(`reading-log-${DEV}-2027-delta.json`)),
    { kind: "reading-log", deviceId: DEV, suffix: "-2027-delta" });
});

test("parseName: sync.json is no feature file", () => {
  assert.equal(prod().files.parseName("sync.json"), null);
  assert.equal(dev().files.parseName("dev-sync.json"), null);
});

test("parseName: production rejects dev- names, dev rejects names without dev-", () => {
  assert.equal(prod().files.parseName(`dev-bookmarks-${DEV}.json`), null);
  assert.equal(dev().files.parseName(`bookmarks-${DEV}.json`), null);
});

// ── ownName ─────────────────────────────────────────────────────────────────

test("ownerOf: the device id of a file of this host of any kind, a later build's too; null for anything else", () => {
  const p = prod().files, d = dev().files;
  assert.equal(p.ownerOf(`bookmarks-${DEV}.json`), DEV);
  assert.equal(p.ownerOf(`reading-log-${DEV}-2026.json`), DEV);
  assert.equal(p.ownerOf(`highlights-${OTHER}.json`), OTHER, "이 빌드가 모르는 종류");
  assert.equal(p.ownerOf(`study-notes-${OTHER}-delta.json`), OTHER);
  assert.equal(d.ownerOf(`dev-highlights-${OTHER}.json`), OTHER);
  assert.equal(d.ownerOf(`dev-device-${OTHER}.json`), OTHER);
  // Another host's file, and names of no device.
  assert.equal(p.ownerOf(`dev-highlights-${OTHER}.json`), null, "운영 주소에서 dev- 이름");
  assert.equal(d.ownerOf(`highlights-${OTHER}.json`), null, "dev 주소에서 dev- 없는 이름");
  for (const name of ["sync.json", "dev-sync.json", "notes.json", `${OTHER}.json`, `highlights-${OTHER.toUpperCase()}.json`,
    `highlights-${OTHER.slice(1)}.json`, `highlights-${OTHER}.txt`, `-${OTHER}.json`]) {
    assert.equal(p.ownerOf(name), null, name);
    assert.equal(d.ownerOf(name), null, name);
  }
});

test("ownName: prefix, feature, device, the year for the read log; parseName reads it back", () => {
  const p = prod(), d = dev();
  assert.equal(p.files.ownName("bookmarks", DEV), `bookmarks-${DEV}.json`);
  assert.equal(d.files.ownName("device", DEV), `dev-device-${DEV}.json`);
  assert.equal(p.files.ownName("reading-log", DEV, 2026), `reading-log-${DEV}-2026.json`);
  assert.deepEqual(plain(d.files.parseName(d.files.ownName("reading-log", DEV, 2027))),
    { kind: "reading-log", deviceId: DEV, suffix: "-2027" });
});

// ── wrap, unwrap ────────────────────────────────────────────────────────────

test("wrap: {schemaVersion: 1, deviceId, data} as JSON; unwrap returns the data", () => {
  const { files } = prod();
  const data = { items: {}, tombstones: { x: 5 } };
  const text = files.wrap(DEV, data);
  assert.deepEqual(JSON.parse(text), { schemaVersion: 1, deviceId: DEV, data });
  const parsed = files.parseName(`bookmarks-${DEV}.json`);
  assert.deepEqual(plain(files.unwrap(parsed, JSON.parse(text))), data);
});

test("unwrap: null for another schemaVersion, another device, a wrong data shape, a body that was no JSON", () => {
  const { files } = prod();
  const bm = files.parseName(`bookmarks-${DEV}.json`);
  const log = files.parseName(`reading-log-${DEV}-2026.json`);
  const good = { items: {}, tombstones: {} };
  assert.equal(files.unwrap(bm, { schemaVersion: 2, deviceId: DEV, data: good }), null);
  assert.equal(files.unwrap(bm, { schemaVersion: 1, deviceId: OTHER, data: good }), null);
  assert.equal(files.unwrap(bm, { schemaVersion: 1, deviceId: DEV, data: { tombstones: {} } }), null);
  assert.equal(files.unwrap(bm, { schemaVersion: 1, deviceId: DEV }), null);
  assert.equal(files.unwrap(log, { schemaVersion: 1, deviceId: DEV, data: { log: [] } }), null);
  assert.deepEqual(plain(files.unwrap(log, { schemaVersion: 1, deviceId: DEV, data: [] })), []);
  assert.equal(files.unwrap(bm, null), null);
  assert.equal(files.unwrap(bm, "text"), null);
  assert.equal(files.unwrap(bm, [good]), null);
});

test("unwrap: the shape of each feature", () => {
  const { files } = prod();
  const of = (kind, data) => files.unwrap(files.parseName(`${kind}-${DEV}.json`), { schemaVersion: 1, deviceId: DEV, data });
  assert.notEqual(of("settings", { fontSize: { v: 18, _u: 1 } }), null);
  assert.equal(of("settings", []), null);
  // unwrap's null means "skip this file", so a position is always a record (ownFiles writes { v: null, _u: 0 } for none).
  assert.equal(of("position", null), null);
  assert.notEqual(of("position", { v: { bookId: "gen", chapter: 1 }, _u: 1 }), null);
  assert.equal(of("position", "gen"), null);
  assert.notEqual(of("progress", { counts: {} }), null);
  assert.equal(of("progress", 3), null);
  assert.notEqual(of("device", { platform: {}, firstConnected: "2026-12-15", appVersion: "2.3.19" }), null);
  assert.equal(of("device", "x"), null);
});

// A settings or reading position file an earlier build uploaded with a _u that is no finite number is read with _u 0
// (4단계 계획 해석 19, ADR-081 §2), the rule ownFiles writes by: skipped, such a file kept its device from ever being
// cleaned up and a device that lost its file record from confirming its own settings file.
test("unwrap reads a setting whose _u is a string, null or missing with _u 0, and leaves out a setting that is a string, an array or null", () => {
  const { files } = prod();
  const parsed = files.parseName(`settings-${DEV}.json`);
  const data = {
    theme: { v: "dark" }, fontSize: { v: 18, _u: "1" }, lineHeight: { v: 1.8, _u: null }, font: { v: "serif", _u: NaN },
    kept: { v: 1, _u: 21 }, word: "big", list: [1, 2], nothing: null,
  };
  const body = { schemaVersion: 1, deviceId: DEV, data };
  const before = JSON.stringify(body);
  assert.deepEqual(plain(files.unwrap(parsed, body)), {
    theme: { v: "dark", _u: 0 }, fontSize: { v: 18, _u: 0 }, lineHeight: { v: 1.8, _u: 0 }, font: { v: "serif", _u: 0 },
    kept: { v: 1, _u: 21 },
  });
  assert.equal(JSON.stringify(body), before, "받은 본문은 그대로");
  assert.notEqual(files.unwrap(parsed, body), data, "새 객체");
  // A key "__proto__" stays an entry, as ownFiles keeps it.
  const proto = JSON.parse('{"__proto__": {"v": 1}}');
  assert.ok(Object.hasOwn(files.unwrap(parsed, { schemaVersion: 1, deviceId: DEV, data: proto }), "__proto__"));
  assert.deepEqual(plain(files.unwrap(parsed, { schemaVersion: 1, deviceId: DEV, data: {} })), {});
});

test("unwrap reads a reading position whose _u is no finite number with _u 0", () => {
  const { files } = prod();
  const parsed = files.parseName(`position-${DEV}.json`);
  const v = { bookId: "gen", chapter: 1 };
  for (const u of [undefined, null, "5", Infinity, NaN]) {
    const data = u === undefined ? { v } : { v, _u: u };
    const body = { schemaVersion: 1, deviceId: DEV, data };
    assert.deepEqual(plain(files.unwrap(parsed, body)), { v, _u: 0 }, String(u));
    assert.equal(Object.hasOwn(body.data, "_u") ? body.data._u : undefined, u, "받은 본문은 그대로");
  }
  assert.deepEqual(plain(files.unwrap(parsed, { schemaVersion: 1, deviceId: DEV, data: {} })), { _u: 0 });
  const good = { v, _u: 7 };
  const read = files.unwrap(parsed, { schemaVersion: 1, deviceId: DEV, data: good });
  assert.deepEqual(plain(read), { v, _u: 7 });
  assert.notEqual(read, good, "새 객체");
});

test("a settings file whose data is no object, and a file of another schemaVersion or another deviceId, is still skipped", () => {
  const { files } = prod();
  for (const kind of ["settings", "position"]) {
    const parsed = files.parseName(`${kind}-${DEV}.json`);
    for (const data of [[{ v: 1 }], "dark", null, 3, undefined]) {
      assert.equal(files.unwrap(parsed, { schemaVersion: 1, deviceId: DEV, data }), null, `${kind} ${JSON.stringify(data)}`);
    }
    const good = kind === "settings" ? { theme: { v: "dark" } } : { v: null };
    assert.equal(files.unwrap(parsed, { schemaVersion: 2, deviceId: DEV, data: good }), null);
    assert.equal(files.unwrap(parsed, { schemaVersion: 1, deviceId: OTHER, data: good }), null);
    assert.notEqual(files.unwrap(parsed, { schemaVersion: 1, deviceId: DEV, data: good }), null);
  }
});

// Read as 0, a tombstone time would bring the bookmark back; the file stays skipped.
test("a bookmark file with a tombstone that is no number is still skipped", () => {
  const { files, store } = prod();
  const of = (data) => files.unwrap(files.parseName(`bookmarks-${DEV}.json`), { schemaVersion: 1, deviceId: DEV, data });
  // What the merge would do with it: a tombstone that is no number drops the bookmark here without leaving a tombstone
  // (the time of death is NaN).
  const local = { bookmarks: { items: { b: { id: "b", type: "bookmark", parentId: null, _order: 0, _u: 5 } }, tombstones: {} }, settings: {}, lastRead: { v: null, _u: 0 } };
  const merged = plain(store.mergeAll(local, [files.docFrom("bookmarks", { items: {}, tombstones: { b: "x" } })]));
  assert.deepEqual(merged.bookmarks, { items: {}, tombstones: {} });

  assert.equal(of({ items: {}, tombstones: { b: "x" } }), null);
  assert.equal(of({ items: {}, tombstones: { b: null } }), null);
  assert.notEqual(of({ items: { a: { _u: 1 } }, tombstones: { b: 5 } }), null);
});

// ── ownFiles ────────────────────────────────────────────────────────────────

/** A doc with every feature: a folder with its expand state, a setting moved from the legacy keys at time 0, a reading
 * record with an unknown field and reads in two years, one at 2026-12-31 23:30 UTC (2027-01-01 08:30 in Korea). */
function fullDoc() {
  const lateDec = Date.UTC(2026, 11, 31, 23, 30) / 1000;
  return {
    bookmarks: {
      items: {
        f1: { id: "f1", type: "folder", name: "폴더", parentId: null, _order: 0, _u: 10, expanded: true },
        b1: { id: "b1", type: "bookmark", bookId: "gen", chapter: 1, parentId: "f1", _order: 0, _u: 11 },
      },
      tombstones: { gone: 12 },
    },
    settings: {
      fontSize: { v: 18, _u: 0 },
      theme: { v: "dark", _u: 20 },
      futureKey: { v: 1, _u: 21 },
    },
    lastRead: { v: { bookId: "gen", chapter: 3 }, _u: 30 },
    reading: {
      counts: { [DEV]: { gen: [1, 2] } },
      partial: { gen: { "3": { r: 0, n: 4, v: 5, d: 60 } } },
      cheered: 1,
      log: [
        [Date.UTC(2026, 5, 1) / 1000, "gen", 1, 300],
        [lateDec, "gen", 2, 200],
        [Date.UTC(2027, 0, 2) / 1000, "gen", 2, 100, 1],
      ],
      futureField: { a: 1 },
    },
    futureTop: "only on this device",
  };
}

// A cycle passes the DB's entries as the log (5단계 계획 해석 4); the tests below pass the doc's own log.
const ownOf = (files, doc) => files.ownFiles(doc, DEV, doc.reading?.log ?? null);

test("ownFiles: one file a feature, the read log one a year; no device info file", () => {
  const { files } = prod();
  const names = ownOf(files, fullDoc()).map((f) => f.name);
  assert.deepEqual(plain(names), [
    `bookmarks-${DEV}.json`, `settings-${DEV}.json`, `position-${DEV}.json`, `progress-${DEV}.json`,
    `reading-log-${DEV}-2026.json`, `reading-log-${DEV}-2027.json`,
  ]);
});

test("ownFiles: bookmarks lose their expand state", () => {
  const { files } = prod();
  const bm = ownOf(files, fullDoc()).find((f) => f.kind === "bookmarks");
  assert.equal(Object.hasOwn(bm.data.items.f1, "expanded"), false);
  assert.deepEqual(plain(bm.data.tombstones), { gone: 12 });
});

test("ownFiles: progress has no log and keeps the reading record's unknown field", () => {
  const { files } = prod();
  const progress = ownOf(files, fullDoc()).find((f) => f.kind === "progress");
  assert.equal(Object.hasOwn(progress.data, "log"), false);
  assert.deepEqual(plain(progress.data.futureField), { a: 1 });
  assert.equal(progress.data.cheered, 1);
});

test("ownFiles: a read counted at 2026-12-31 23:30 UTC (2027-01-01 08:30 in Korea) goes to the 2026 file", () => {
  const { files } = prod();
  const logs = ownOf(files, fullDoc()).filter((f) => f.kind === "reading-log");
  const y2026 = logs.find((f) => f.name.endsWith("-2026.json"));
  const y2027 = logs.find((f) => f.name.endsWith("-2027.json"));
  assert.deepEqual(plain(y2026.data.map((e) => e[0])), [Date.UTC(2026, 5, 1) / 1000, Date.UTC(2026, 11, 31, 23, 30) / 1000]);
  assert.deepEqual(plain(y2027.data.map((e) => e[0])), [Date.UTC(2027, 0, 2) / 1000]);
});

// 5단계 계획 작업 4, 해석 4: the read log files are built from the log the cycle passes (the DB's entries), never from
// the doc's reading.log, which is the legacy field only the earlier builds write files from.
test("ownFiles builds the reading-log files from the log given and leaves doc.reading.log out", () => {
  const { files } = prod();
  const doc = fullDoc();
  const entry = [Date.UTC(2025, 2, 1) / 1000, "exo", 3, 90];
  const own = files.ownFiles(doc, DEV, [entry]);
  const logs = own.filter((f) => f.kind === "reading-log");
  assert.deepEqual(plain(logs.map((f) => f.name)), [`reading-log-${DEV}-2025.json`], "넘긴 기록의 해만");
  assert.deepEqual(plain(logs[0].data), [entry]);
  assert.equal(Object.hasOwn(own.find((f) => f.kind === "progress").data, "log"), false);
  // The other files are what the doc gives.
  const without = (list) => plain(list.filter((f) => f.kind !== "reading-log"));
  assert.deepEqual(without(own), without(files.ownFiles(doc, DEV, null)));
});

test("ownFiles with a null log gives no reading-log file; the progress file holds no log either way", () => {
  const { files } = prod();
  const doc = fullDoc();
  const own = files.ownFiles(doc, DEV, null);
  assert.equal(own.some((f) => f.kind === "reading-log"), false, "문서에 기록이 있어도 기록 파일을 내놓지 않는다");
  assert.deepEqual(plain(own.map((f) => f.kind)), ["bookmarks", "settings", "position", "progress"]);
  for (const log of [null, [], doc.reading.log]) {
    const progress = files.ownFiles(doc, DEV, log).find((f) => f.kind === "progress");
    assert.equal(Object.hasOwn(progress.data, "log"), false, JSON.stringify(log));
    assert.equal(progress.data.cheered, 1);
  }
});

// A time in milliseconds instead of seconds, or past year 9999, made a five-digit year the cycle never reads as written
// (uploaded every full cycle) or `-NaN` past 8.64e15 ms. Such an entry stays in the doc but goes into no file.
test("ownFiles: a read whose time gives a year outside 1970-9999 goes into no file and stays in the doc", () => {
  const { files } = prod();
  const doc = fullDoc();
  const lastSecond = Date.UTC(9999, 11, 31, 23, 59, 59) / 1000;
  doc.reading.log.push(
    [Date.UTC(2026, 5, 2), "gen", 3, 60],            // milliseconds: year 58,000 and more
    [Date.UTC(10000, 0, 1) / 1000, "gen", 4, 60],     // the first second of year 10000
    [9e12, "gen", 5, 60],                             // past the Date range: an invalid date
    [lastSecond, "gen", 6, 60],                       // the last second of 9999 still has a file
  );
  const before = JSON.stringify(doc.reading.log);
  const logs = ownOf(files, doc).filter((f) => f.kind === "reading-log");
  assert.deepEqual(plain(logs.map((f) => f.name)), [
    `reading-log-${DEV}-2026.json`, `reading-log-${DEV}-2027.json`, `reading-log-${DEV}-9999.json`,
  ]);
  assert.deepEqual(plain(logs[2].data), [[lastSecond, "gen", 6, 60]]);
  for (const f of logs) assert.ok(/-\d{4}\.json$/.test(f.name), f.name);
  assert.equal(JSON.stringify(doc.reading.log), before);
});

test("ownFiles: a doc with no reading position or reading record gives the empty position, an empty progress, no log file", () => {
  const { files, store } = prod();
  const doc = store.loadLocal();
  delete doc.lastRead;
  const own = ownOf(files, doc);
  assert.deepEqual(plain(own.find((f) => f.kind === "position").data), { v: null, _u: 0 });
  assert.deepEqual(plain(own.find((f) => f.kind === "progress").data), {});
  assert.equal(own.some((f) => f.kind === "reading-log"), false);
});

// Saving bookmarks writes the items in tree order (store-v2.js _docWithBookmarks), and opening a folder saves them
// (bookmark-tree.js). The data hash (dataHash) follows the key order, so without a set order the bookmark file went up
// again with no change in it.
test("ownFiles gives the same bookmark data whatever the key order of the items map and of each item", () => {
  const { files, store } = prod();
  const a = fullDoc();
  const b = fullDoc();
  a.bookmarks.items.b2 = { id: "b2", type: "bookmark", bookId: "exo", chapter: 2, parentId: null, _order: 1, _u: 13 };
  a.bookmarks.tombstones.old = 3;
  // b: the same items and tombstones, the maps and each item's keys in the reverse order.
  const reversed = (o) => Object.fromEntries(Object.entries(o).reverse());
  b.bookmarks.items = reversed({ ...a.bookmarks.items });
  for (const id of Object.keys(b.bookmarks.items)) b.bookmarks.items[id] = reversed(b.bookmarks.items[id]);
  b.bookmarks.tombstones = reversed({ ...a.bookmarks.tombstones });
  const data = (doc) => ownOf(files, doc).find((f) => f.kind === "bookmarks").data;
  assert.equal(store.dataHash(data(a)), store.dataHash(data(b)));
  assert.deepEqual(Object.keys(data(b).items), ["b1", "b2", "f1"], "항목은 식별자 순서");
  assert.deepEqual(Object.keys(data(b).tombstones), ["gone", "old"], "삭제 기록은 식별자 순서");
  assert.deepEqual(Object.keys(data(b).items.b1), ["_order", "_u", "bookId", "chapter", "id", "parentId", "type"], "항목의 키는 이름 순서");
  // An item whose id is "__proto__" stays an item of its own (an assignment would set the object's prototype).
  const c = fullDoc();
  c.bookmarks.items = { ...c.bookmarks.items, ...JSON.parse('{"__proto__": {"id": "__proto__", "type": "bookmark", "parentId": null, "_order": 2, "_u": 14}}') };
  assert.ok(Object.hasOwn(data(c).items, "__proto__"));
});

test("ownFiles writes a setting and the reading position whose _u is no number with _u 0, and unwrap reads the file", () => {
  const { files } = prod();
  const doc = fullDoc();
  doc.settings.theme = { v: "dark" };
  doc.settings.fontSize = { v: 18, _u: "5" };
  doc.settings.lineHeight = { v: 1.8, _u: Infinity };
  doc.lastRead = { v: { bookId: "gen", chapter: 3 }, _u: null };
  const own = ownOf(files, doc);
  const settings = own.find((f) => f.kind === "settings");
  const position = own.find((f) => f.kind === "position");
  assert.deepEqual(plain(settings.data), {
    fontSize: { v: 18, _u: 0 }, theme: { v: "dark", _u: 0 }, futureKey: { v: 1, _u: 21 }, lineHeight: { v: 1.8, _u: 0 },
  });
  assert.deepEqual(plain(position.data), { v: { bookId: "gen", chapter: 3 }, _u: 0 });
  for (const f of [settings, position]) {
    const body = JSON.parse(files.wrap(DEV, f.data));
    assert.notEqual(files.unwrap(files.parseName(f.name), body), null, f.kind);
  }
  assert.deepEqual(doc.settings.theme, { v: "dark" }, "기기의 문서는 그대로");
});

test("ownFiles leaves out a setting entry that is no object and writes a reading position that is no object as the empty one; the file is still read", () => {
  const { files } = prod();
  const doc = fullDoc();
  doc.settings.broken = "big";
  doc.settings.nothing = null;
  doc.settings.list = [1, 2];
  doc.lastRead = "gen";
  const own = ownOf(files, doc);
  const settings = own.find((f) => f.kind === "settings");
  assert.deepEqual(Object.keys(settings.data), ["fontSize", "theme", "futureKey"]);
  assert.deepEqual(plain(own.find((f) => f.kind === "position").data), { v: null, _u: 0 }, "객체가 아닌 읽던 위치는 빈 위치로");
  const body = JSON.parse(files.wrap(DEV, settings.data));
  assert.notEqual(files.unwrap(files.parseName(settings.name), body), null);
});

// ── round trip ──────────────────────────────────────────────────────────────

// The synced part of a doc: bookmarks without the expand state, settings, reading position, reading record. Top-level
// unknown fields stay on the device (해석 7).
function syncedPart(doc) {
  const items = {};
  for (const [id, item] of Object.entries(doc.bookmarks.items)) {
    const { expanded: _e, ...rest } = item;
    items[id] = rest;
  }
  return plain({
    bookmarks: { items, tombstones: doc.bookmarks.tombstones },
    settings: doc.settings, lastRead: doc.lastRead,
    ...(doc.reading !== undefined ? { reading: doc.reading } : {}),
  });
}

test("round trip: mergeAll(an empty doc, docFrom of each own file) holds the doc's synced part, the time-0 setting too", () => {
  const { files, store } = prod();
  const doc = fullDoc();
  // Through JSON, as the files travel: what the other device reads is the parsed body.
  const sources = ownOf(files, doc).map((f) => {
    const body = JSON.parse(files.wrap(DEV, f.data));
    return files.docFrom(f.kind, files.unwrap(files.parseName(f.name), body));
  });
  const merged = store.mergeAll(store.loadLocal(), sources);
  // The empty doc's other settings are its { v: null, _u: 0 } defaults; the doc compared holds them too.
  const expected = syncedPart({ ...doc, settings: { ...plain(store.loadLocal().settings), ...doc.settings } });
  assert.deepEqual(syncedPart(merged), expected);
  assert.deepEqual(plain(merged.settings.fontSize), { v: 18, _u: 0 });
  assert.equal(Object.hasOwn(merged, "futureTop"), false);
});

test("unwrap gives what ownFiles wrote back unchanged", () => {
  const { files } = prod();
  const doc = fullDoc();
  doc.settings.broken = { v: 1 };
  doc.settings.word = "big";
  doc.lastRead = { v: { bookId: "gen", chapter: 3 } };
  for (const f of ownOf(files, doc)) {
    const body = JSON.parse(files.wrap(DEV, f.data));
    assert.deepEqual(plain(files.unwrap(files.parseName(f.name), body)), plain(f.data), f.name);
  }
});

test("round trip: the same result in any order of the files", () => {
  const { files, store } = prod();
  const sources = ownOf(files, fullDoc()).map((f) => files.docFrom(f.kind, f.data));
  const a = store.mergeAll(store.loadLocal(), sources);
  const b = store.mergeAll(store.loadLocal(), [...sources].reverse());
  assert.deepEqual(syncedPart(a), syncedPart(b));
});

test("docFrom: an empty progress adds no reading record; device info adds nothing", () => {
  const { files } = prod();
  assert.equal(Object.hasOwn(files.docFrom("progress", {}), "reading"), false);
  const d = files.docFrom("device", { platform: {}, firstConnected: "2026-12-15", appVersion: "2.3.19" });
  assert.deepEqual(plain(d.bookmarks), { items: {}, tombstones: {} });
  assert.equal(Object.hasOwn(d, "reading"), false);
});

// ── deviceInfo ──────────────────────────────────────────────────────────────

const UA = {
  iphone: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148",
  android: "Mozilla/5.0 (Linux; Android 15; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Mobile Safari/537.36",
  // Safari on a Mac — iPadOS Safari sends this same string, so an iPad reads as a Mac (설계).
  mac: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15",
  samsung: "Mozilla/5.0 (Linux; Android 15; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/28.0 Chrome/130.0.0.0 Mobile Safari/537.36",
  edge: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/138.0.0.0 Safari/537.36 Edg/138.0.0.0",
  firefoxLinux: "Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0",
  chromeIos: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/138.0 Mobile/15E148 Safari/604.1",
};

const info = (ua, more = {}) => plain(prod().files.deviceInfo({
  ua, standalone: false, appVersion: "2.3.19", firstConnected: "2026-12-15", ...more,
}));

test("deviceInfo: an iPhone home-screen app is iOS Safari, standalone", () => {
  assert.deepEqual(info(UA.iphone, { standalone: true }), {
    platform: { os: "ios", browser: "safari", standalone: true }, firstConnected: "2026-12-15", appVersion: "2.3.19",
  });
});

test("deviceInfo: Android Chrome", () => {
  assert.deepEqual(info(UA.android).platform, { os: "android", browser: "chrome", standalone: false });
});

test("deviceInfo: Mac Safari, which an iPad also reports", () => {
  assert.deepEqual(info(UA.mac).platform, { os: "macos", browser: "safari", standalone: false });
});

test("deviceInfo: the other browsers and systems", () => {
  assert.deepEqual(info(UA.samsung).platform, { os: "android", browser: "samsung", standalone: false });
  assert.deepEqual(info(UA.edge).platform, { os: "windows", browser: "edge", standalone: false });
  assert.deepEqual(info(UA.firefoxLinux).platform, { os: "linux", browser: "firefox", standalone: false });
  assert.deepEqual(info(UA.chromeIos).platform, { os: "ios", browser: "chrome", standalone: false });
  assert.deepEqual(info("curl/8").platform, { os: "other", browser: "other", standalone: false });
});

test("deviceInfo: deleteRequested only when true", () => {
  assert.equal(info(UA.mac, { deleteRequested: true }).deleteRequested, true);
  assert.equal(Object.hasOwn(info(UA.mac, { deleteRequested: false }), "deleteRequested"), false);
  assert.equal(Object.hasOwn(info(UA.mac), "deleteRequested"), false);
});

// ── The profile (ADR-094 §6) ─────────────────────────────────────────────────

const PHOTO = "data:image/jpeg;base64," + "A".repeat(400);
const wrapped = (data, deviceId = DEV) => ({ schemaVersion: 1, deviceId, data });

test("parseName reads the profile file; ownName writes it", () => {
  const { files } = prod();
  assert.deepEqual(plain(files.parseName(`profile-${DEV}.json`)), { kind: "profile", deviceId: DEV, suffix: "" });
  assert.equal(dev().files.parseName(`dev-profile-${DEV}.json`)?.kind, "profile");
  assert.equal(files.ownName("profile", DEV), `profile-${DEV}.json`);
});

test("unwrap profile: timed entries of a string or null, unknown entries kept, a missing time read as 0", () => {
  const { files } = prod();
  const parsed = files.parseName(`profile-${DEV}.json`);
  const data = { name: { v: "요셉", _u: 5 }, photo: { v: PHOTO, _u: 6 }, later: { v: "x", _u: 7, extra: 1 }, cleared: { v: null } };
  assert.deepEqual(plain(files.unwrap(parsed, wrapped(data))), {
    name: { v: "요셉", _u: 5 }, photo: { v: PHOTO, _u: 6 }, later: { v: "x", _u: 7, extra: 1 }, cleared: { v: null, _u: 0 },
  });
});

test("unwrap profile: null for data that is no object, an entry that is no object, a value that is no string or null, a photo past the limit", () => {
  const { files } = prod();
  const parsed = files.parseName(`profile-${DEV}.json`);
  for (const data of [
    [], "x", null,
    { name: "요셉" },
    { name: { v: 3, _u: 1 } },
    { name: { v: { a: 1 }, _u: 1 } },
    { photo: { v: "data:image/jpeg;base64," + "A".repeat(files.PROFILE_PHOTO_MAX), _u: 1 } },
    { name: { v: "가".repeat(files.PROFILE_TEXT_MAX + 1), _u: 1 } },
  ]) {
    assert.equal(files.unwrap(parsed, wrapped(data)), null, JSON.stringify(data).slice(0, 60));
  }
  assert.equal(files.unwrap(parsed, wrapped({ name: { v: "a", _u: 1 } }, OTHER)), null, "이름과 다른 기기");
});

test("ownFiles: no profile file while the profile was never set; one after it, last", () => {
  const { files } = prod();
  const doc = fullDoc();
  assert.equal(ownOf(files, doc).some((f) => f.kind === "profile"), false, "프로필이 없으면 파일도 없다");
  doc.profile = { name: { v: null, _u: 0 }, photo: { v: null, _u: 0 } };
  assert.equal(ownOf(files, doc).some((f) => f.kind === "profile"), false, "정한 적 없는 빈 항목뿐이면 파일이 없다");
  doc.profile = { name: { v: "요셉", _u: 9 }, photo: { v: null, _u: 0 }, odd: "not an entry" };
  const own = ownOf(files, doc);
  const last = own[own.length - 1];
  assert.equal(last.name, `profile-${DEV}.json`);
  assert.deepEqual(plain(last.data), { name: { v: "요셉", _u: 9 }, photo: { v: null, _u: 0 } }, "객체가 아닌 항목은 적지 않는다");
  doc.profile = { name: { v: null, _u: 12 } };
  assert.deepEqual(plain(ownOf(files, doc).find((f) => f.kind === "profile").data), { name: { v: null, _u: 12 } },
    "값을 지운 것도 그 시각으로 남는다");
});

test("docFrom profile: a doc that holds the profile only", () => {
  const { files } = prod();
  const doc = files.docFrom("profile", { name: { v: "요셉", _u: 3 } });
  assert.deepEqual(plain(doc.profile), { name: { v: "요셉", _u: 3 } });
  assert.deepEqual(plain(doc.bookmarks), { items: {}, tombstones: {} });
});
