// ── Unit tests for js/sync/cycle.js ──────────────────────────────────────────
// One sync cycle over the per-device files (2단계 계획 작업 5, 해석 1, 5-10, 15; 설계 「동기화 한 번의 차례」, 「복원한
// 기기」). A device (loadDevice) is the real store-v2.js, drive-files.js, drive-book.js, accounts.js, transport.js and
// cycle.js in one vm context; the world (makeDriveWorld) is one account's appDataFolder behind a fake fetch. The host is
// a dev host, so every name starts with dev-.

import { test } from "node:test";
import assert from "node:assert/strict";

import { makeDriveWorld, loadDevice } from "./harness.js";

const T0 = Date.UTC(2026, 11, 15, 9, 0, 0);
const HOUR = 3600e3;
const DAY = 24 * HOUR;
const OTHER = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
const OTHER2 = "16fd2706-8baf-433b-82eb-8c7fada847da";
const KINDS = ["bookmarks", "settings", "position", "progress"];

// Values from a vm context have that context's prototypes; compare them as JSON.
const plain = (x) => JSON.parse(JSON.stringify(x));

/** JSON with every object's keys sorted, to compare content whatever the key order. */
function stable(v) {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v !== null && typeof v === "object") {
    return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${stable(v[k])}`).join(",")}}`;
  }
  return JSON.stringify(v) ?? "null";
}

/**
 * The synced part of a doc (a folder's expand state is this device's alone). The read log is not: from stage 5 it syncs
 * through the user-data DB, and the old field keeps what each device counted before (5단계 계획 해석 1).
 */
function synced(doc) {
  const items = {};
  for (const [id, item] of Object.entries(doc.bookmarks.items)) {
    const { expanded: _expanded, ...rest } = item;
    items[id] = rest;
  }
  const { log: _log, ...reading } = doc.reading ?? {};
  return stable({ items, tombstones: doc.bookmarks.tombstones, settings: doc.settings, lastRead: doc.lastRead, reading });
}

const bm = (id, u, extra = {}) => ({ id, type: "bookmark", bookId: "gen", chapter: 1, parentId: null, _order: 0, _u: u, ...extra });
const addBookmark = (dev, id, u) => dev.edit((d) => { d.bookmarks.items[id] = bm(id, u); });
const wrapFor = (deviceId, data) => ({ schemaVersion: 1, deviceId, data });
const deviceData = (over = {}) => ({
  platform: { os: "android", browser: "chrome", standalone: false }, firstConnected: "2026-11-01", appVersion: "2.4.0", ...over,
});

/** A sync.json body as a build before stage 2 writes it. */
function legacyDoc({ items = {}, tombstones = {}, settings = {}, lastRead = { v: null, _u: 0 }, reading } = {}) {
  return { schemaVersion: 2, deviceId: "old-device", bookmarks: { items, tombstones }, settings, lastRead, ...(reading ? { reading } : {}) };
}

const isUpload = (r) => r.kind === "update" || r.kind === "create";
const uploads = (dev) => dev.last.filter(isUpload);
const uploadedNames = (dev) => uploads(dev).map((r) => r.name);
const downloads = (dev) => dev.last.filter((r) => r.kind === "download");
/** Waits until the held request arrives; fails rather than waits forever when the cycle ends first. */
const arrives = (hold, running) => Promise.race([
  hold.reached,
  running.then(() => { throw new Error("the cycle ended before the held request"); }),
]);
const idOf = (world, name) => {
  const found = world.byName(name);
  assert.equal(found.length, 1, `one file named ${name}`);
  return found[0].id;
};
/** A device's names of the features it writes, the device file last. */
const ownNames = (dev, kinds = KINDS) => [...kinds.map((k) => dev.name(k)), dev.name("device")];
/** No log entry carries a device id (file names hold it), the account hash or the token. */
function assertLogClean(dev, ids) {
  const text = JSON.stringify(dev.log);
  for (const id of [...ids, "a".repeat(32), dev.token]) assert.ok(!text.includes(id), `the log holds ${id}`);
}

// ── 1-7: what goes up and what is read ──────────────────────────────────────

test("1. first sync writes one file per feature and the device file, never sync.json", async () => {
  const world = makeDriveWorld();
  const legacyId = world.put("dev-sync.json", legacyDoc({ items: { old: bm("old", 5) } }));
  const legacyBefore = { ...world.files.get(legacyId) };
  const A = loadDevice({ world });
  addBookmark(A, "b1", T0);

  const out = await A.run();
  assert.deepEqual(out, { type: "done", hasOthers: false, ownIds: out.ownIds, legacyIds: [legacyId], legacyUnmerged: false, pending: [], rerun: false });
  assert.deepEqual(world.names(), ["dev-sync.json", ...ownNames(A)].sort());
  assert.equal(out.ownIds.length, 5);
  const legacyAfter = world.files.get(legacyId);
  assert.equal(legacyAfter.text, legacyBefore.text, "sync.json의 본문은 그대로");
  assert.equal(legacyAfter.version, legacyBefore.version, "sync.json의 version은 그대로");
  assert.ok(A.last.every((r) => r.id !== legacyId || r.kind === "download"), "sync.json은 받기만 한다");

  const body = world.body(A.name("bookmarks"));
  assert.equal(body.schemaVersion, 1);
  assert.equal(body.deviceId, A.id());
  assert.deepEqual(Object.keys(body.data.items).sort(), ["b1", "old"], "sync.json의 북마크도 이 기기의 파일에 담는다");
  assert.deepEqual(world.body(A.name("device")).data, {
    platform: { os: "ios", browser: "safari", standalone: false }, firstConnected: "2026-12-15", appVersion: "2.4.0",
  });
  assert.equal(A.book().firstConnected, "2026-12-15");
  assertLogClean(A, [A.id()]);
});

test("2. an edit on one device reaches another, which uploads nothing", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world, name: "A" });
  const B = loadDevice({ world, name: "B" });
  await A.run();
  await B.run();
  await A.run();

  addBookmark(A, "b1", T0 + 1000);
  await A.run();
  assert.deepEqual(uploadedNames(A), [A.name("bookmarks")]);

  const out = await B.run();
  assert.equal(out.type, "done");
  assert.ok(B.doc().bookmarks.items.b1, "B가 받았다");
  assert.deepEqual(downloads(B).map((r) => world.files.get(r.id)?.name), [A.name("bookmarks")]);
  assert.equal(uploads(B).length, 0, "다른 기기의 변경을 합친 것만으로는 올리지 않는다");
});

test("3. with nothing new a sync is one list request", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world, name: "A" });
  const B = loadDevice({ world, name: "B" });
  addBookmark(A, "a1", T0);
  addBookmark(B, "b1", T0);
  await A.run();
  await B.run();
  await A.run();

  for (const dev of [B, A, B]) {
    const out = await dev.run();
    assert.equal(out.type, "done");
    assert.deepEqual(dev.last.map((r) => r.kind), ["list"]);
  }
});

test("4. three devices converge whatever order they sync in", async () => {
  const world = makeDriveWorld();
  const [A, B, C] = ["A", "B", "C"].map((name) => loadDevice({ world, name }));
  // Two copies of one bookmark, one setting and the reading position at the same time on different devices.
  A.edit((d) => {
    d.bookmarks.items.x = bm("x", 100, { name: "A의 이름" });
    d.settings.fontSize = { v: 18, _u: 50 };
    d.lastRead = { v: { bookId: "gen", chapter: 2 }, _u: 70 };
  });
  B.edit((d) => {
    d.bookmarks.items.x = bm("x", 100, { name: "B의 이름" });
    d.bookmarks.items.y = bm("y", 101);
    d.settings.fontSize = { v: 20, _u: 50 };
    d.reading = { counts: { [B.id()]: { gen: [1] } }, log: [[Date.UTC(2026, 11, 1) / 1000, "gen", 1, 60]] };
  });
  C.edit((d) => {
    d.bookmarks.tombstones.y = 102;
    d.settings.theme = { v: "dark", _u: 60 };
    d.lastRead = { v: { bookId: "exo", chapter: 1 }, _u: 70 };
    d.reading = { counts: { [C.id()]: { exo: [2] } }, log: [[Date.UTC(2025, 5, 1) / 1000, "exo", 1, 30]] };
  });

  for (const order of [[A, B, C], [C, B, A], [B, A, C], [A, C, B]]) {
    for (const dev of order) assert.equal((await dev.run()).type, "done");
  }
  const docs = [A, B, C].map((d) => synced(d.doc()));
  assert.equal(docs[1], docs[0]);
  assert.equal(docs[2], docs[0]);
  const doc = A.doc();
  assert.equal(doc.bookmarks.items.y, undefined, "삭제 기록이 남는다");
  assert.equal(doc.settings.theme.v, "dark");
  const logs = await Promise.all([A, B, C].map((d) => d.dbLog()));
  assert.equal(logs[0].length, 2, "읽은 때의 기록은 DB에서 모인다");
  assert.deepEqual(logs[1], logs[0]);
  assert.deepEqual(logs[2], logs[0]);

  for (const dev of [C, A, B]) {
    assert.equal((await dev.run()).type, "done");
    assert.equal(uploads(dev).length, 0, "마지막 차례에는 올리기가 없다");
  }
  assert.equal(synced(B.doc()), docs[0]);
});

test("5. sync.json is read and never written, and the features it changed go up once", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world });
  await A.run();
  // A build before stage 2 writes sync.json: a newer bookmark and setting.
  const legacyId = world.put("dev-sync.json", legacyDoc({
    items: { old: bm("old", T0 + 5) },
    settings: { theme: { v: "sepia", _u: T0 + 6 } },
  }));
  const legacyText = world.files.get(legacyId).text;

  await A.run();
  assert.ok(A.doc().bookmarks.items.old);
  assert.equal(A.doc().settings.theme.v, "sepia");
  assert.deepEqual(uploadedNames(A).sort(), [A.name("bookmarks"), A.name("settings")].sort(), "바뀐 기능만 올린다");
  assert.ok(world.body(A.name("bookmarks")).data.items.old);

  await A.run();
  assert.deepEqual(A.last.map((r) => r.kind), ["list"], "같은 sync.json으로는 다시 받지도 올리지도 않는다");
  assert.equal(world.files.get(legacyId).text, legacyText);
  assert.equal(world.files.get(legacyId).version, 1);
});

test("6. every file named sync.json is read", async () => {
  const world = makeDriveWorld();
  const one = world.put("dev-sync.json", legacyDoc({ items: { s1: bm("s1", 10) } }));
  const two = world.put("dev-sync.json", legacyDoc({ items: { s2: bm("s2", 11) } }));
  const prod = world.put("sync.json", legacyDoc({ items: { prod: bm("prod", 12) } }));
  const A = loadDevice({ world });

  await A.run();
  const items = A.doc().bookmarks.items;
  assert.ok(items.s1 && items.s2, "1단계에서 두 탭이 하나씩 만든 파일도 읽는다");
  assert.equal(items.prod, undefined, "운영 주소의 sync.json은 읽지 않는다");
  assert.deepEqual(downloads(A).map((r) => r.id).filter((id) => [one, two, prod].includes(id)).sort(), [one, two].sort());
});

test("7. a vanished file makes the features it held go up", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world, name: "A" });
  const B = loadDevice({ world, name: "B" });
  addBookmark(B, "b1", T0);
  await B.run();
  await A.run();
  await A.run();
  assert.equal(uploads(A).length, 0);

  // Another device's file goes (a cleanup on another device): what it held must be in A's file.
  world.remove(idOf(world, B.name("bookmarks")));
  const pull = await A.run({ pull: true });
  assert.equal(pull.type, "done");
  assert.equal(uploads(A).length, 0, "받기만 하는 사이클은 올리지 않는다");
  await A.run();
  assert.deepEqual(uploadedNames(A), [A.name("bookmarks")], "받기만 하는 사이클이 본 사라짐도 다음 보통 사이클이 올린다");
  await A.run();
  assert.equal(uploads(A).length, 0);

  // sync.json holds every feature.
  const legacyId = world.put("dev-sync.json", legacyDoc({ items: { old: bm("old", 1) } }));
  await A.run();
  world.remove(legacyId);
  await A.run();
  assert.deepEqual(uploadedNames(A).sort(), KINDS.map((k) => A.name(k)).sort());
});

// ── 8-10: this device's own files (해석 6) ───────────────────────────────────

test("8. a copied device that overwrote our file is merged, then everything goes up under a new id", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world, name: "A" });
  addBookmark(A, "a0", T0);
  await A.run();
  // A backup restored on another device: the same storage, the same device id and record.
  const copy = loadDevice({ world, name: "copy", storage: { ...A.localStorage._raw } });
  const oldId = A.id();
  assert.equal(copy.id(), oldId);
  addBookmark(copy, "fromCopy", T0 + 10);
  await copy.run();
  assert.deepEqual(uploadedNames(copy), [A.name("bookmarks")], "복사한 기기는 같은 이름의 파일을 덮어쓴다");

  addBookmark(A, "fromA", T0 + 20);
  const oldFiles = new Map([...world.files.values()].filter((f) => f.name.includes(oldId)).map((f) => [f.id, f.text]));
  const oldBookmarks = A.name("bookmarks");
  const out = await A.run();
  assert.deepEqual(out, { type: "done", hasOthers: true, ownIds: [], legacyIds: [], legacyUnmerged: false, pending: [], rerun: true });
  assert.equal(uploads(A).length + A.last.filter((r) => r.kind === "delete").length, 0, "판단한 사이클은 아무것도 올리지 않는다");
  for (const [id, text] of oldFiles) assert.equal(world.files.get(id)?.text, text, "옛 이름의 파일은 바뀌지 않는다");
  assert.notEqual(A.id(), oldId, "새 기기 식별자");
  assert.ok(A.doc().bookmarks.items.fromCopy, "덮어쓴 파일을 다른 기기의 것으로 합쳤다");

  const next = await A.run();
  assert.equal(next.type, "done");
  assert.equal(next.rerun, false);
  for (const name of ownNames(A)) assert.equal(world.byName(name).length, 1, `${name}을 새 식별자로 썼다`);
  const items = { ...world.body(A.name("bookmarks")).data.items, ...world.body(oldBookmarks).data.items };
  assert.ok(items.fromA && items.fromCopy, "두 편집 모두 새 식별자의 파일과 옛 이름의 파일 가운데 어딘가에 있다");

  // The copy goes on with the old id and receives A's edit.
  await copy.run();
  assert.equal(copy.id(), oldId);
  assert.ok(copy.doc().bookmarks.items.fromA);
});

test("8b. the new device id keeps the date this device first connected", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world, name: "A" });
  await A.run();
  assert.equal(A.book().firstConnected, "2026-12-15");
  const copy = loadDevice({ world, name: "copy", storage: { ...A.localStorage._raw } });
  addBookmark(copy, "fromCopy", T0 + 10);
  await copy.run();

  A.clock.now += 3 * DAY;
  const out = await A.run();
  assert.equal(out.rerun, true);
  assert.equal(A.book().firstConnected, "2026-12-15", "새 식별자의 기록에 처음 연결한 날을 옮긴다");
  await A.run();
  assert.equal(world.body(A.name("device")).data.firstConnected, "2026-12-15", "새 기기 파일도 처음 연결한 날을 쓴다");
});

test("9. a lost upload response is our own write", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world });
  await A.run();
  addBookmark(A, "b1", T0 + 1);
  world.loseResponse(A.name("bookmarks"));
  assert.deepEqual(await A.run(), { type: "fail", reason: "http_0" });
  assert.ok(world.body(A.name("bookmarks")).data.items.b1, "올리기는 반영됐다");

  const id = A.id();
  const out = await A.run();
  assert.equal(out.type, "done");
  assert.equal(out.rerun, false);
  assert.equal(A.id(), id, "식별자를 바꾸지 않는다");
  assert.deepEqual(downloads(A).map((r) => r.id), [idOf(world, A.name("bookmarks"))], "바뀐 자기 파일을 받아 확인했다");
  assert.equal(uploads(A).length, 0, "보낸 것과 같으니 다시 올리지 않는다");
  assert.equal(A.book().own[A.name("bookmarks")].md5, world.byName(A.name("bookmarks"))[0].md5);
  await A.run();
  assert.deepEqual(A.last.map((r) => r.kind), ["list"]);
});

test("10. two own files of one name: the earliest stays, the other is merged then deleted", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world });
  const name = A.name("bookmarks");
  // Two tabs of this device made the file at once. The later id was created earlier.
  const later = world.put(name, wrapFor(A.id(), { items: { two: bm("two", 11) }, tombstones: {} }), { createdTime: "2026-12-02T00:00:00.000Z" });
  const earliest = world.put(name, wrapFor(A.id(), { items: { one: bm("one", 10) }, tombstones: {} }), { createdTime: "2026-12-01T00:00:00.000Z" });

  const out = await A.run();
  assert.equal(out.type, "done");
  const left = world.byName(name);
  assert.deepEqual(left.map((f) => f.id), [earliest], "createdTime이 이른 것을 남긴다");
  assert.deepEqual(Object.keys(JSON.parse(left[0].text).data.items).sort(), ["one", "two"]);
  assert.deepEqual(Object.keys(A.doc().bookmarks.items).sort(), ["one", "two"]);
  const del = A.last.findIndex((r) => r.kind === "delete" && r.id === later);
  const up = A.last.findIndex((r) => isUpload(r) && r.name === name);
  assert.ok(up >= 0 && del > up, "남긴 파일에 올리기가 성공한 뒤 지운다");
  assert.ok(!out.ownIds.includes(later));
  assert.equal(A.book().own[name].id, earliest);

  // Same createdTime: the smaller id stays.
  const world2 = makeDriveWorld();
  const B = loadDevice({ world: world2 });
  const bName = B.name("settings");
  const small = world2.put(bName, wrapFor(B.id(), { fontSize: { v: 18, _u: 3 } }), { createdTime: "2026-12-01T00:00:00.000Z" });
  world2.put(bName, wrapFor(B.id(), { theme: { v: "dark", _u: 4 } }), { createdTime: "2026-12-01T00:00:00.000Z" });
  await B.run();
  assert.deepEqual(world2.byName(bName).map((f) => f.id), [small]);
  assert.equal(B.doc().settings.fontSize.v, 18);
  assert.equal(B.doc().settings.theme.v, "dark");
});

// ── 11-15: failures ─────────────────────────────────────────────────────────

test("11. a failed download records no checksum and is fetched next time", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world, name: "A" });
  const B = loadDevice({ world, name: "B" });
  addBookmark(B, "b1", T0);
  await B.run();
  const id = idOf(world, B.name("bookmarks"));
  world.failDownload(id, 503);

  const out = await A.run();
  assert.equal(out.type, "done", "그 파일만 건너뛴다");
  assert.equal(A.book().others[id], undefined, "체크섬을 적지 않는다");
  assert.equal(A.doc().bookmarks.items.b1, undefined);
  assert.ok(A.book().others[idOf(world, B.name("settings"))], "나머지는 합쳤다");

  world.failDownload(id, null);
  await A.run();
  assert.ok(downloads(A).some((r) => r.id === id), "다음에 다시 받는다");
  assert.ok(A.doc().bookmarks.items.b1);
});

test("12. a refused save uploads nothing and records nothing", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world, name: "A" });
  const B = loadDevice({ world, name: "B" });
  await B.run();
  await A.run();
  addBookmark(B, "b1", T0);
  await B.run();
  addBookmark(A, "a1", T0);
  const bookBefore = A.book();
  const docBefore = A.doc();

  const out = await A.run({ apply: () => "full" });
  assert.equal(out.type, "done");
  assert.ok(downloads(A).length > 0);
  assert.equal(uploads(A).length, 0, "올리지 않는다");
  assert.deepEqual(A.book(), bookBefore, "체크섬도 기준 해시도 적지 않는다");
  assert.deepEqual(A.doc(), docBefore);
  assert.deepEqual(out.pending, [A.name("bookmarks")]);

  await A.run();
  assert.deepEqual(downloads(A).map((r) => r.id), [idOf(world, B.name("bookmarks"))], "같은 파일을 다시 받는다");
  assert.deepEqual(uploadedNames(A), [A.name("bookmarks")]);
  assert.deepEqual(Object.keys(world.body(A.name("bookmarks")).data.items).sort(), ["a1", "b1"]);
});

test("13. an edit during the upload goes up next cycle", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world });
  await A.run();
  addBookmark(A, "b1", T0 + 1);
  const hold = world.holdUpload(A.name("bookmarks"));
  const running = A.run();
  await arrives(hold, running);
  addBookmark(A, "b2", T0 + 2);
  hold.release();
  assert.equal((await running).type, "done");
  assert.deepEqual(Object.keys(world.body(A.name("bookmarks")).data.items), ["b1"]);

  await A.run();
  assert.deepEqual(uploadedNames(A), [A.name("bookmarks")], "보낸 것과 기기 안의 것이 달라 다시 올린다");
  assert.deepEqual(Object.keys(world.body(A.name("bookmarks")).data.items).sort(), ["b1", "b2"]);
  await A.run();
  assert.equal(uploads(A).length, 0);
});

test("14. a reset record downloads this device's own files before it uploads", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world });
  const reads = [[Date.UTC(2026, 11, 1) / 1000, "gen", 1, 60], [Date.UTC(2026, 11, 2) / 1000, "gen", 2, 70]];
  A.edit((d) => { d.reading = { log: reads }; });
  await A.run();
  assert.equal(world.body(A.name("reading-log", 2026)).data.length, 2);

  // An older build saved the doc in between and left a read out; it does not write the doc hash.
  const doc = A.doc();
  doc.reading.log = [reads[0]];
  A.localStorage._raw["bible-bookmarks-v2"] = JSON.stringify(doc);
  const again = loadDevice({ world, shareWith: A });
  assert.equal(again.book(), null, "앱을 열 때 기록을 버렸다");

  const out = await again.run();
  assert.equal(out.type, "done");
  assert.deepEqual(await again.dbLog(), reads, "빠진 건이 자기 파일에서 돌아온다");
  const logFile = idOf(world, again.name("reading-log", 2026));
  const got = again.last.findIndex((r) => r.kind === "download" && r.id === logFile);
  const sent = again.last.findIndex((r) => isUpload(r));
  assert.ok(got >= 0 && (sent < 0 || got < sent), "올리기 전에 받는다");
  assert.equal(world.body(again.name("reading-log", 2026)).data.length, 2, "자기 파일을 빠진 문서로 덮어쓰지 않는다");

  // An entry with an ill-typed field is no record either (drive-book.js checks only that it is a record): the file is
  // read and merged and noted again, and goes up at the next full cycle though the base hash says nothing changed here.
  const B = loadDevice({ world, name: "B" });
  await B.run();
  await again.run();
  const book = again.book();
  const name = again.name("bookmarks");
  const bId = idOf(world, B.name("bookmarks"));
  book.own[name] = { ...book.own[name], id: 7 };
  book.others[bId] = { ...book.others[bId], name: null };
  again.localStorage._raw["bible-drive-files"] = JSON.stringify(book);
  await again.run({ pull: true });
  assert.deepEqual(downloads(again).map((r) => r.id).sort(), [idOf(world, name), bId].sort());
  assert.equal(uploads(again).length, 0);
  await again.run();
  assert.equal(downloads(again).length, 0);
  assert.deepEqual(uploadedNames(again), [name]);
  assert.equal(again.book().own[name].id, idOf(world, name));
  assert.equal(again.book().others[bId].name, B.name("bookmarks"));
});

test("15. a damaged-shape or wrong-deviceId file is skipped and noted once; a non-JSON body is read again and logged once as an error; the rest syncs", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world });
  A.edit((d) => {
    d.settings.fontSize = { v: 18, _u: 5 };
    d.lastRead = { v: { bookId: "gen", chapter: 3 }, _u: 7 };
  });
  const notJson = world.put(`dev-bookmarks-${OTHER}.json`, "{not json");
  const otherDevice = world.put(`dev-settings-${OTHER}.json`, wrapFor(OTHER2, { fontSize: { v: 30, _u: 99 } }));
  // Data that is no object: still skipped (ADR-081 §2). Entries without a numeric _u are read with _u 0 since 4단계
  // (해석 19); drive-files.test.js's unwrap tests and tests 81-83 cover those.
  const badSettings = world.put(`dev-settings-${OTHER2}.json`, wrapFor(OTHER2, ["big"]));
  const notObject = world.put(`dev-position-${OTHER}.json`, wrapFor(OTHER, "gen"));
  // A tombstone that is no number would drop the bookmark here (death NaN) without leaving a tombstone.
  const badTombstone = world.put(`dev-bookmarks-${OTHER2}.json`, wrapFor(OTHER2, { items: {}, tombstones: { mine: "x" } }));
  addBookmark(A, "mine", T0);
  world.put(`dev-progress-${OTHER}.json`, wrapFor(OTHER, { counts: { [OTHER]: { gen: [2] } } }));
  const events = (event) => A.log.filter((e) => e.event === event);
  const skippedIds = [otherDevice, badSettings, notObject, badTombstone];

  const out = await A.run();
  assert.equal(out.type, "done");
  const doc = A.doc();
  assert.deepEqual(doc.reading.counts[OTHER], { gen: [2] }, "나머지는 합친다");
  assert.deepEqual(doc.settings.fontSize, { v: 18, _u: 5 });
  assert.deepEqual(doc.settings.theme, { v: null, _u: 0 });
  assert.deepEqual(doc.lastRead, { v: { bookId: "gen", chapter: 3 }, _u: 7 });
  assert.ok(doc.bookmarks.items.mine);
  assert.deepEqual(uploadedNames(A).sort(), ownNames(A).sort(), "자기 파일은 올린다");

  // Skipped: noted with its checksum, logged once, not read again.
  assert.deepEqual(events("FILE_SKIPPED").map((e) => e.fileId).sort(), skippedIds.map((id) => ".." + id).sort());
  for (const id of skippedIds) assert.equal(A.book().others[id].skipped, true);
  // A body that is no JSON may be one cut on the way: a failed download, read again, never noted as merged or skipped,
  // and one error line so diagnostics show it.
  assert.deepEqual(events("FILE_UNREADABLE").map((e) => [e.kind, e.reason, e.own, e.fileId]), [["ERROR", "bookmarks", false, ".." + notJson]]);
  assert.equal(A.book().others[notJson], undefined);

  await A.run({ pull: true });
  await A.run();
  assert.ok(downloads(A).some((r) => r.id === notJson), "다음 사이클에 다시 받는다");
  assert.ok(!downloads(A).some((r) => skippedIds.includes(r.id)), "건너뛴 파일은 체크섬이 같으면 받지 않는다");
  assert.equal(events("FILE_UNREADABLE").length, 1, "같은 파일과 체크섬은 한 번만 기록한다");
  assert.equal(events("FILE_SKIPPED").length, 4);
  assert.equal(A.book().others[notJson], undefined);

  world.set(notJson, "{still not json");
  await A.run();
  assert.equal(events("FILE_UNREADABLE").length, 2, "체크섬이 바뀌면 다시 기록한다");
  world.set(notJson, wrapFor(OTHER, { items: { fixed: bm("fixed", 5) }, tombstones: {} }));
  await A.run();
  assert.ok(A.doc().bookmarks.items.fixed);
  assert.equal(A.book().others[notJson].skipped, undefined);
  assertLogClean(A, [A.id(), OTHER, OTHER2]);
});

// ── 16-22: files and requests ───────────────────────────────────────────────

test("16. reading-log entries go to their UTC year's file; an unchanged year is not uploaded again", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world });
  const late2025 = Date.UTC(2025, 11, 31, 23, 30) / 1000;   // 2026-01-01 08:30 in Korea
  A.edit((d) => { d.reading = { log: [[late2025, "gen", 1, 60], [Date.UTC(2026, 0, 2) / 1000, "gen", 2, 60]] }; });
  await A.run();
  assert.deepEqual(world.body(A.name("reading-log", 2025)).data, [[late2025, "gen", 1, 60]]);
  assert.equal(world.body(A.name("reading-log", 2026)).data.length, 1);

  A.edit((d) => { d.reading.log.push([Date.UTC(2026, 5, 1) / 1000, "exo", 1, 30]); });
  await A.run();
  assert.deepEqual(uploadedNames(A), [A.name("reading-log", 2026)]);
  assert.equal(world.body(A.name("reading-log", 2026)).data.length, 2);
});

test("16b. a read whose time gives a year past 9999 makes no file and is not uploaded every cycle", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world });
  const ms = Date.UTC(2026, 5, 1);   // a time in milliseconds, not seconds: year 58,000 and more
  A.edit((d) => { d.reading = { log: [[Date.UTC(2026, 0, 2) / 1000, "gen", 2, 60], [ms, "gen", 3, 60]] }; });
  await A.run();
  assert.deepEqual(world.names().filter((n) => n.includes("reading-log")), [A.name("reading-log", 2026)]);

  const out = await A.run();
  assert.equal(out.type, "done");
  assert.deepEqual(A.last.map((r) => r.kind), ["list"], "고친 것이 없으면 목록 한 번");
  assert.ok(A.doc().reading.log.some((e) => e[0] === ms), "그 기록은 이 기기의 문서에 남는다");
});

test("17. the device file is written when missing or older than 24 h, not otherwise; a receive-only cycle never writes it", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world, standalone: true });
  const device = A.name("device");
  await A.run();
  assert.ok(uploadedNames(A).includes(device));
  assert.equal(world.body(device).data.platform.standalone, true);

  A.clock.now += 23 * HOUR;
  await A.run();
  assert.equal(uploads(A).length, 0, "24시간 안");
  A.clock.now += 2 * HOUR;
  await A.run({ pull: true });
  assert.equal(uploads(A).length, 0, "받기만 하는 사이클");
  await A.run({ appVersion: "2.4.1" });
  assert.deepEqual(uploadedNames(A), [device], "24시간이 넘었다");
  assert.equal(world.body(device).data.appVersion, "2.4.1");
  assert.equal(world.body(device).data.firstConnected, "2026-12-15", "처음 연결한 날은 그대로");

  world.remove(idOf(world, device));
  await A.run({ pull: true });
  assert.equal(uploads(A).length, 0);
  await A.run();
  assert.deepEqual(A.last.filter(isUpload).map((r) => r.kind), ["update", "create"], "없으면 다시 쓴다");
  assert.equal(world.byName(device).length, 1);

  // A device that asked for its files' deletion and connected again takes the request back.
  const book = A.book();
  book.own[device].deleteRequested = true;
  A.localStorage._raw["bible-drive-files"] = JSON.stringify(book);
  await A.run();
  assert.deepEqual(uploadedNames(A), [device]);
  assert.equal(world.body(device).data.deleteRequested, undefined);
  assert.equal(A.book().own[device].deleteRequested, undefined);
});

test("18. a 401 anywhere ends with fail 401; a list failure creates and deletes nothing", async () => {
  const world = makeDriveWorld();
  const B = loadDevice({ world, name: "B" });
  await B.run();
  const A = loadDevice({ world, name: "A" });
  const files = world.names();

  world.failList(503);
  assert.deepEqual(await A.run(), { type: "fail", reason: "http_503" });
  assert.deepEqual(A.last.map((r) => r.kind), ["list"]);
  assert.deepEqual(world.names(), files, "파일을 만들거나 지우지 않는다");
  world.failList(401);
  assert.deepEqual(await A.run(), { type: "fail", reason: "401" });
  world.failList(null);

  world.failDownload(idOf(world, B.name("settings")), 401);
  assert.deepEqual(await A.run(), { type: "fail", reason: "401" });
  assert.equal(uploads(A).length, 0);
  world.failDownload(idOf(world, B.name("settings")), null);

  world.failUpload(A.name("bookmarks"), 401);
  assert.deepEqual(await A.run(), { type: "fail", reason: "401" });
  assert.deepEqual(uploadedNames(A), [A.name("bookmarks")], "처음 실패한 곳에서 멈춘다");
  world.failUpload(A.name("bookmarks"), 500);
  assert.deepEqual(await A.run(), { type: "fail", reason: "http_500" });
  world.failUpload(A.name("bookmarks"), null);
  assert.equal((await A.run()).type, "done");
  for (const name of ownNames(A)) assert.equal(world.byName(name).length, 1);
});

test("19. a delete-requested device's tombstone removes the bookmark here", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world });
  addBookmark(A, "gone", 10);
  await A.run();
  const device = world.put(`dev-device-${OTHER}.json`, wrapFor(OTHER, deviceData({ deleteRequested: true })));
  const marks = world.put(`dev-bookmarks-${OTHER}.json`, wrapFor(OTHER, { items: {}, tombstones: { gone: 20 } }));

  await A.run({ pull: true });
  assert.equal(A.doc().bookmarks.items.gone, undefined);
  assert.equal(A.doc().bookmarks.tombstones.gone, 20);
  assert.ok(A.last.every((r) => ![device, marks].includes(r.id) || r.kind === "download"), "그 기기의 파일에는 쓰지 않는다");
  // Since 4단계 the device file is read for its request (해석 4); the normal cycle's cleanup is tests 61-64.
  assert.ok(downloads(A).some((r) => r.id === device), "기기 정보 파일도 받는다");
  assert.equal(A.book().others[device].deleteRequested, true);
});

test("20. when the account moved before an upload nothing more goes up", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world });
  let asked = 0;
  assert.deepEqual(await A.run({ accountMoved: () => ++asked > 1 }), { type: "ended" });
  assert.equal(uploads(A).length, 1, "계정이 바뀐 뒤에는 올리지 않는다");
  assert.equal(asked, 2);

  assert.deepEqual(await A.run({ accountMoved: () => true }), { type: "ended" });
  assert.equal(uploads(A).length, 0);
  // Stopped (sign-out) during a request: nothing after it.
  assert.deepEqual(await A.run({ isLive: (at) => at !== "list" }), { type: "ended" });
  assert.deepEqual(A.last.map((r) => r.kind), ["list"]);
  for (const name of ["B", "C"]) await loadDevice({ world, name }).run();
  addBookmark(A, "a1", T0);
  const docBefore = A.doc();
  assert.deepEqual(await A.run({ isLive: (at) => at !== "download" }), { type: "ended" });
  assert.equal(downloads(A).length, 4, "받던 것만 마치고 더 받지 않는다");
  assert.equal(uploads(A).length, 0);
  assert.deepEqual(A.doc(), docBefore, "멈춘 뒤에는 합치지 않는다");
});

test("21. a recorded own file missing from the list is updated by id; a 404 creates it", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world });
  await A.run();
  const name = A.name("bookmarks");
  const id = idOf(world, name);

  world.hideFromList(id);   // the listing lags
  await A.run();
  assert.deepEqual(A.last.filter(isUpload).map((r) => [r.kind, r.id]), [["update", id]], "적어 둔 id로 올린다");
  assert.equal(world.byName(name).length, 1, "중복 파일을 만들지 않는다");
  world.hideFromList(id, false);

  world.remove(id);
  await A.run();
  assert.deepEqual(A.last.filter(isUpload).map((r) => r.kind), ["update", "create"], "404이면 새로 만든다");
  const created = idOf(world, name);
  assert.notEqual(created, id);
  assert.equal(A.book().own[name].id, created);
  await A.run();
  assert.deepEqual(A.last.map((r) => r.kind), ["list"]);
});

test("22. a listing of two pages is read whole", async () => {
  const world = makeDriveWorld();
  const B = loadDevice({ world, name: "B" });
  const C = loadDevice({ world, name: "C" });
  addBookmark(B, "b1", T0);
  addBookmark(C, "c1", T0);
  await B.run();
  await C.run();
  world.pageSize = 4;
  const A = loadDevice({ world, name: "A" });
  await A.run();
  assert.ok(A.last.filter((r) => r.kind === "list").length >= 3);
  assert.ok(A.doc().bookmarks.items.b1 && A.doc().bookmarks.items.c1);
  await A.run();
  assert.equal(uploads(A).length, 0, "목록 일부를 사라진 파일로 읽지 않는다");
});

// ── 23-28 ───────────────────────────────────────────────────────────────────

test("23. an edit made during the downloads still goes up", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world, name: "A" });
  const B = loadDevice({ world, name: "B" });
  await A.run();
  addBookmark(B, "b1", T0);
  await B.run();
  const held = idOf(world, B.name("bookmarks"));
  const hold = world.holdDownload(held);
  const running = A.run();
  await arrives(hold, running);
  await new Promise((r) => setImmediate(r));
  const others = KINDS.filter((k) => k !== "bookmarks").map((k) => idOf(world, B.name(k)));
  for (const id of others) {
    assert.ok(world.requests.some((r) => r.who === A.token && r.kind === "download" && r.id === id), "다른 파일은 기다리지 않고 받는다");
  }
  addBookmark(A, "mine", T0 + 5);
  hold.release();
  assert.equal((await running).type, "done");
  assert.ok(A.doc().bookmarks.items.mine && A.doc().bookmarks.items.b1, "받는 동안의 편집이 병합 결과에 남는다");
  assert.ok(world.body(A.name("bookmarks")).data.items.mine, "그 사이클에서 올라간다");
});

test("24. when sending cannot be saved nothing is uploaded and the cycle fails with book_full or book_save", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world });
  await A.run();
  addBookmark(A, "b1", T0 + 1);
  A.refuse("bible-drive-files");
  assert.deepEqual(await A.run(), { type: "fail", reason: "book_full" }, "저장 공간이 차서 거절됐다");
  assert.equal(uploads(A).length, 0);
  assert.deepEqual(await A.run(), { type: "fail", reason: "book_full" });
  assert.equal(A.log.filter((e) => e.event === "BOOK_SAVE_FAIL").length, 1, "저장 공간이 찬 동안 한 번만 기록한다");
  // Any other refusal by the browser.
  A.refuse("bible-drive-files", "SecurityError");
  assert.deepEqual(await A.run(), { type: "fail", reason: "book_save" });
  assert.equal(uploads(A).length, 0);

  A.allow("bible-drive-files");
  const id = A.id();
  const out = await A.run();
  assert.equal(out.rerun, false);
  assert.equal(A.id(), id, "다음 사이클에서 식별자를 바꾸지 않는다");
  assert.deepEqual(uploadedNames(A), [A.name("bookmarks")]);
});

test("25. an invalid file is downloaded and logged once until its checksum changes", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world });
  const id = world.put(`dev-bookmarks-${OTHER}.json`, wrapFor(OTHER, { items: {} }));
  const skips = () => A.log.filter((e) => e.event === "FILE_SKIPPED").length;

  await A.run();
  assert.ok(downloads(A).some((r) => r.id === id));
  assert.equal(skips(), 1);
  await A.run({ pull: true });
  await A.run();
  assert.ok(!downloads(A).some((r) => r.id === id), "체크섬이 같으면 다시 받지 않는다");
  assert.equal(skips(), 1, "기록도 한 번만");

  world.set(id, wrapFor(OTHER, { items: {}, tombstones: [] }));
  await A.run();
  assert.equal(skips(), 2);
  world.set(id, wrapFor(OTHER, { items: { ok: bm("ok", 5) }, tombstones: {} }));
  await A.run();
  assert.ok(A.doc().bookmarks.items.ok);
  assert.equal(A.book().others[id].skipped, undefined);
});

test("26. a skipped own file and a refused save are reported in pending", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world });
  await A.run();
  const name = A.name("bookmarks");
  const id = idOf(world, name);
  // This device's file changed on Drive and cannot be read: it is not overwritten unchecked.
  world.set(id, wrapFor(A.id(), { items: { x: bm("x", 9) }, tombstones: {} }));
  world.failDownload(id, 500);
  addBookmark(A, "mine", T0);
  const out = await A.run();
  assert.equal(out.type, "done");
  assert.deepEqual(out.pending, [name]);
  assert.ok(!uploadedNames(A).includes(name));

  const world2 = makeDriveWorld();
  const C = loadDevice({ world: world2, name: "C" });
  const B = loadDevice({ world: world2, name: "B" });
  await C.run();
  addBookmark(B, "b1", T0);
  await B.run();
  C.edit((d) => { d.settings.theme = { v: "dark", _u: T0 }; });
  const refused = await C.run({ apply: () => "full" });
  assert.equal(refused.type, "done");
  assert.deepEqual(refused.pending, [C.name("settings")]);
});

test("27. the device file age is read from the record: a clock two days ahead does not rewrite it every cycle", async () => {
  const world = makeDriveWorld();   // Drive's clock: 2026-12-15 00:00 UTC
  const A = loadDevice({ world, clock: { now: Date.UTC(2026, 11, 17, 0, 0, 0) } });
  await A.run();
  assert.equal(world.body(A.name("device")).data.firstConnected, "2026-12-17", "기기 시각의 오늘");
  for (let i = 0; i < 3; i++) {
    A.clock.now += HOUR;
    await A.run();
    assert.equal(uploads(A).length, 0);
  }
  A.clock.now += DAY;
  await A.run();
  assert.deepEqual(uploadedNames(A), [A.name("device")]);
});

test("28. a setting at time 0 on an old device reaches a new device through sync.json", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world, name: "A" });
  await A.run();
  // A device that used the app before 1.3.0 moved its settings from the legacy keys at time 0 and wrote sync.json.
  const legacyId = world.put("dev-sync.json", legacyDoc({ settings: { fontSize: { v: 18, _u: 0 } } }));

  await A.run();
  assert.deepEqual(A.doc().settings.fontSize, { v: 18, _u: 0 }, "빈 기본값에 덮이지 않는다");
  assert.deepEqual(uploadedNames(A), [A.name("settings")]);
  assert.deepEqual(world.body(A.name("settings")).data.fontSize, { v: 18, _u: 0 });

  world.remove(legacyId);
  const C = loadDevice({ world, name: "C" });
  await C.run();
  assert.deepEqual(C.doc().settings.fontSize, { v: 18, _u: 0 }, "A의 설정 파일로 새 기기에 전해진다");
});

// ── 29-35: 「파일도 삭제」 after a cycle (finishDelete, 해석 11의 4-5) ──────────────────────────────────────────────
// Another device's file of this host (any kind, any suffix, an old device's too) makes the delete a request on this
// device's info file: the feature files and sync.json stay, so the other devices still merge them. With none, every
// sync.json of this host goes first, then every file of this device, any suffix (사용자 결정 2026-12-15, 2.3.19와
// 같다). A cycle that left a file pending confirms nothing. Another device's files are never written or deleted, nor
// the other host's files and names this build does not know.

/** Every request of the last run or finishDelete that wrote or deleted. */
const writes = (dev) => dev.last.filter((r) => r.kind !== "list" && r.kind !== "download");
/** A file's text and version, to tell it was not touched. */
const snapshot = (world, id) => ({ text: world.files.get(id).text, version: world.files.get(id).version });
/** Another device's info file: the delete becomes a request. */
const putOtherDevice = (world) => world.put(`dev-device-${OTHER}.json`, wrapFor(OTHER, deviceData()));

test("29. delete with another device's files writes the delete request and keeps the feature files", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world, name: "A" });
  const B = loadDevice({ world, name: "B" });
  addBookmark(A, "a1", T0);
  await A.run();
  await B.run();
  const done = await A.run();
  assert.equal(done.hasOthers, true);

  const result = await A.finishDelete(done);
  assert.deepEqual(result, { ok: true });
  const device = A.name("device");
  assert.deepEqual(writes(A).map((r) => [r.kind, r.name]), [["update", device]], "기기 정보 파일 하나만 다시 쓴다");
  assert.equal(world.body(device).data.deleteRequested, true);
  assert.equal(world.body(device).data.firstConnected, "2026-12-15", "처음 연결한 날은 그대로");
  for (const name of ownNames(A)) assert.equal(world.byName(name).length, 1, `${name}은 남는다`);
  assert.ok(world.body(A.name("bookmarks")).data.items.a1, "그 기기의 북마크는 다른 기기가 계속 합친다");
  const entry = A.book().own[device];
  assert.equal(entry.deleteRequested, true, "다시 연결하면 표시를 지우도록 적는다");
  assert.equal(entry.sending, undefined);
  assert.equal(typeof entry.sent, "string");
  assertLogClean(A, [A.id(), B.id()]);

  // The delete request is a write of this device: the next cycle does not take it for another device's.
  const next = await A.run();
  assert.equal(next.rerun, false);
  assert.ok(!A.log.some((e) => e.event === "DEVICE_ID_RENEWED"));
});

test("30. delete with no other file deletes every file of this device, any suffix", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world });
  addBookmark(A, "a1", T0);
  A.edit((d) => { d.reading = { log: [{ b: "gen", c: 1, t: T0 }] }; });
  await A.run();
  // A later build's file of this device, and names this check must leave alone: the other host's file of another device
  // (a production page writes it) and a name this build does not know.
  const delta = world.put(`dev-bookmarks-${A.id()}-delta.json`, wrapFor(A.id(), { items: {}, tombstones: {} }));
  const prodOther = world.put(`bookmarks-${OTHER}.json`, wrapFor(OTHER, { items: {}, tombstones: {} }));
  const unknown = world.put("notes.json", { hello: 1 });
  const done = await A.run();
  assert.equal(done.hasOthers, false, "다른 주소의 파일과 모르는 이름은 다른 기기의 파일로 세지 않는다");
  assert.ok(done.ownIds.includes(delta));

  const before = { prodOther: snapshot(world, prodOther), unknown: snapshot(world, unknown) };
  const result = await A.finishDelete(done);
  assert.deepEqual(result, { ok: true });
  assert.deepEqual(world.names(), ["bookmarks-" + OTHER + ".json", "notes.json"].sort(), "이 기기의 파일은 모두 지웠다");
  assert.ok(writes(A).every((r) => r.kind === "delete"), "지우기만 한다");
  assert.equal(writes(A).length, done.ownIds.length);
  assert.deepEqual(snapshot(world, prodOther), before.prodOther);
  assert.deepEqual(snapshot(world, unknown), before.unknown);
  assertLogClean(A, [A.id()]);

  // A file already gone (another tab, a retry) counts as deleted.
  const again = await A.finishDelete(done);
  assert.deepEqual(again, { ok: true });
  // A delete that fails is not confirmed.
  const world2 = makeDriveWorld();
  const C = loadDevice({ world: world2, name: "C" });
  await C.run();
  const doneC = await C.run();
  const ownId = doneC.ownIds[0];
  const realFetch = world2.fetch;
  world2.fetch = async (who, url, init = {}) => (init.method === "DELETE" && url.endsWith(`/${ownId}`)
    ? { ok: false, status: 503, headers: { get: () => null }, json: async () => ({}) }
    : realFetch(who, url, init));
  const failed = await C.finishDelete(doneC);
  assert.equal(failed.ok, false);
  assert.equal(failed.reason, "delete_http_503");
});

test("30b. a file made in the cycle whose answer could not be read leaves the delete unconfirmed", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world });
  // Every create is applied on Drive, but its answer body cannot be read: the new file's id is unknown here.
  const realFetch = world.fetch;
  world.fetch = async (who, url, init = {}) => {
    const res = await realFetch(who, url, init);
    if (init.method === "POST" && res.ok) return { ...res, json: async () => { throw new SyntaxError("cut"); } };
    return res;
  };
  const done = await A.run();
  assert.equal(done.type, "done");
  assert.equal(done.hasOthers, false);
  assert.ok(ownNames(A).every((n) => world.byName(n).length === 1), "파일은 드라이브에 만들어졌다");
  assert.deepEqual([...done.pending].sort(), ownNames(A).sort(), "식별자를 모르는 새 파일은 확인하지 못한 것이다");

  const result = await A.finishDelete(done);
  assert.deepEqual(result, { ok: false, reason: "pending" }, "남은 파일을 두고 지웠다고 하지 않는다");

  // The next listing names them: the files are this device's own writes, deleted on the next try.
  world.fetch = realFetch;
  const next = await A.run();
  assert.deepEqual(next.pending, []);
  assert.deepEqual(await A.finishDelete(next), { ok: true });
  assert.ok(ownNames(A).every((n) => world.byName(n).length === 0));
});

test("31. another device's file, any suffix and however old, makes the delete a request and keeps sync.json", async () => {
  // A device not seen for a year, with a name of a later build: its files are another device's (the cleanup of old
  // devices is stage 4).
  const world = makeDriveWorld();
  const old = { createdTime: "2025-01-01T00:00:00.000Z" };
  world.put(`dev-bookmarks-${OTHER}-delta.json`, wrapFor(OTHER, { items: {}, tombstones: {} }), old);
  world.put(`dev-device-${OTHER}.json`, wrapFor(OTHER, deviceData({ appVersion: "2.3.19", firstConnected: "2025-01-01" })), old);
  const legacyId = world.put("dev-sync.json", legacyDoc({ items: { old: bm("old", 5) } }));
  const A = loadDevice({ world });
  await A.run();
  const done = await A.run();
  assert.equal(done.hasOthers, true, "오래된 기기의 파일");
  assert.deepEqual(done.legacyIds, [legacyId]);
  const before = snapshot(world, legacyId);
  assert.deepEqual(await A.finishDelete(done), { ok: true });
  assert.equal(world.body(A.name("device")).data.deleteRequested, true);
  assert.ok(!writes(A).some((r) => r.kind === "delete"), "아무것도 지우지 않는다");
  assert.deepEqual(snapshot(world, legacyId), before, "sync.json은 그대로");
  for (const name of ownNames(A)) assert.equal(world.byName(name).length, 1);
});

test("31b. with only sync.json besides this device's files, every sync.json of this host goes first, then this device's files", async () => {
  const world = makeDriveWorld();
  const one = world.put("dev-sync.json", legacyDoc({ items: { s1: bm("s1", 10) } }));
  const two = world.put("dev-sync.json", legacyDoc({ items: { s2: bm("s2", 11) } }));
  const A = loadDevice({ world });
  addBookmark(A, "a1", T0);
  await A.run();
  const done = await A.run();
  assert.equal(done.hasOthers, false, "sync.json은 다른 기기의 파일로 세지 않는다");
  assert.deepEqual([...done.legacyIds].sort(), [one, two].sort());

  // A moved account sends nothing.
  assert.deepEqual(await A.finishDelete(done, { accountMoved: () => true }), { ok: false, reason: "ended" });
  assert.deepEqual(writes(A), []);

  assert.deepEqual(await A.finishDelete(done), { ok: true });
  assert.deepEqual(world.names(), [], "sync.json과 이 기기의 파일을 모두 지웠다");
  assert.ok(writes(A).every((r) => r.kind === "delete"), "지우기만 한다");
  assert.deepEqual(writes(A).slice(0, 2).map((r) => r.id).sort(), [one, two].sort(), "sync.json을 먼저 지운다");
  assert.equal(writes(A).length, done.ownIds.length + 2);
  assertLogClean(A, [A.id()]);
  // Already gone (another tab, a retry): deleted.
  assert.deepEqual(await A.finishDelete(done), { ok: true });
});

test("31c. a failed delete of sync.json leaves this device's files", async () => {
  const world = makeDriveWorld();
  const legacyId = world.put("dev-sync.json", legacyDoc({ items: { old: bm("old", 5) } }));
  const A = loadDevice({ world });
  await A.run();
  const done = await A.run();
  const realFetch = world.fetch;
  /** @type {string[]} */
  const deletes = [];
  world.fetch = async (who, url, init = {}) => {
    if (init.method === "DELETE") deletes.push(url);
    return init.method === "DELETE" && url.endsWith(`/${legacyId}`)
      ? { ok: false, status: 503, headers: { get: () => null }, json: async () => ({}) }
      : realFetch(who, url, init);
  };
  assert.deepEqual(await A.finishDelete(done), { ok: false, reason: "delete_http_503" });
  assert.equal(deletes.length, 1, "이 기기의 파일은 지우러 가지 않는다");
  for (const name of ownNames(A)) assert.equal(world.byName(name).length, 1, `${name}은 남는다`);
  // A 401 there asks for a refreshed token.
  world.fetch = async (who, url, init = {}) => (init.method === "DELETE"
    ? { ok: false, status: 401, headers: { get: () => null }, json: async () => ({}) }
    : realFetch(who, url, init));
  assert.deepEqual(await A.finishDelete(done), { ok: false, reason: "401" });
  world.fetch = realFetch;
  assert.deepEqual(await A.finishDelete(done), { ok: true });
  assert.deepEqual(world.names(), []);
});

test("31d. the other host's sync.json and a name this build does not know are never deleted", async () => {
  const world = makeDriveWorld();
  const devLegacy = world.put("dev-sync.json", legacyDoc({}));
  const prodLegacy = world.put("sync.json", legacyDoc({ items: { prod: bm("prod", 12) } }));
  const unknown = world.put("notes.json", { hello: 1 });
  const A = loadDevice({ world });
  await A.run();
  const done = await A.run();
  assert.equal(done.hasOthers, false);
  assert.deepEqual(done.legacyIds, [devLegacy], "운영 주소의 sync.json은 이 주소의 것이 아니다");
  const before = { prodLegacy: snapshot(world, prodLegacy), unknown: snapshot(world, unknown) };
  assert.deepEqual(await A.finishDelete(done), { ok: true });
  assert.deepEqual(world.names(), ["notes.json", "sync.json"]);
  assert.ok(writes(A).every((r) => r.id !== prodLegacy && r.id !== unknown));
  assert.deepEqual({ prodLegacy: snapshot(world, prodLegacy), unknown: snapshot(world, unknown) }, before);
});

test("31e. another device's file of a kind this build does not know makes the delete a request", async () => {
  const world = makeDriveWorld();
  const legacyId = world.put("dev-sync.json", legacyDoc({}));
  // A later build's feature file, without its device info file yet; the other host's one does not count.
  const later = world.put(`dev-highlights-${OTHER}.json`, wrapFor(OTHER, { marks: [] }));
  world.put(`highlights-${OTHER}.json`, wrapFor(OTHER, { marks: [] }));
  const A = loadDevice({ world });
  await A.run();
  const done = await A.run();
  assert.equal(done.hasOthers, true, "모르는 종류도 다른 기기의 파일이다");
  const before = { later: snapshot(world, later), legacy: snapshot(world, legacyId) };
  assert.deepEqual(await A.finishDelete(done), { ok: true });
  assert.equal(world.body(A.name("device")).data.deleteRequested, true);
  assert.ok(!writes(A).some((r) => r.kind === "delete"), "아무것도 지우지 않는다");
  assert.deepEqual({ later: snapshot(world, later), legacy: snapshot(world, legacyId) }, before);

  // Only this host's other-host name and this device's own later-build file: nothing of another device.
  const world2 = makeDriveWorld();
  world2.put(`highlights-${OTHER}.json`, wrapFor(OTHER, { marks: [] }));
  const B = loadDevice({ world: world2, name: "B" });
  await B.run();
  const mine = world2.put(`dev-highlights-${B.id()}.json`, wrapFor(B.id(), { marks: [] }));
  const doneB = await B.run();
  assert.equal(doneB.hasOthers, false, "이 기기의 모르는 종류와 다른 주소의 파일");
  assert.ok(!doneB.ownIds.includes(mine), "모르는 종류는 지우지 않는다");
});

test("31f. a sync.json not merged here in the cycle is never deleted: its download failed, or the merge was not saved", async () => {
  for (const how of ["download", "save"]) {
    const world = makeDriveWorld();
    const A = loadDevice({ world });
    await A.run();
    // An older build that still syncs adds a bookmark that only sync.json holds.
    const legacyId = world.put("dev-sync.json", legacyDoc({ items: { fromOld: bm("fromOld", 20) } }));
    if (how === "download") world.failDownload(legacyId, 503);
    const done = await A.run(how === "save" ? { apply: () => "full" } : {});
    assert.equal(done.type, "done", how);
    assert.equal(done.hasOthers, false, how);
    assert.deepEqual(done.pending, [], `${how}: 이 기기의 파일은 올릴 것이 없다`);
    assert.equal(done.legacyUnmerged, true, how);
    assert.deepEqual(await A.finishDelete(done), { ok: false, reason: "legacy_unmerged" }, how);
    assert.ok(!writes(A).some((r) => r.kind === "delete"), `${how}: 아무것도 지우지 않는다`);
    assert.equal(world.byName("dev-sync.json").length, 1, how);

    // Merged on the next try: then it goes, and what it held stays on this device.
    world.failDownload(legacyId, null);
    const next = await A.run();
    assert.equal(next.legacyUnmerged, false, how);
    assert.deepEqual(await A.finishDelete(next), { ok: true }, how);
    assert.deepEqual(world.names(), [], how);
    assert.ok(A.doc().bookmarks.items.fromOld, `${how}: sync.json에만 있던 북마크는 이 기기에 있다`);
  }
  // A sync.json skipped as unreadable holds nothing to merge: it does not stop the delete.
  const world = makeDriveWorld();
  world.put("dev-sync.json", { not: "a sync doc" });
  const C = loadDevice({ world, name: "C" });
  await C.run();
  const doneC = await C.run();
  assert.equal(doneC.legacyUnmerged, false);
  assert.deepEqual(await C.finishDelete(doneC), { ok: true });

  // A body that is no JSON may be one cut on the way: it is not merged, so the delete waits. A file stored broken keeps
  // it unconfirmed; removing the app's hidden data in Drive is the way out.
  const world3 = makeDriveWorld();
  world3.put("dev-sync.json", "{not json");
  const D = loadDevice({ world: world3, name: "D" });
  await D.run();
  const doneD = await D.run();
  assert.equal(doneD.legacyUnmerged, true);
  assert.deepEqual(await D.finishDelete(doneD), { ok: false, reason: "legacy_unmerged" });
  assert.equal(world3.byName("dev-sync.json").length, 1);
});

test("32. delete is unconfirmed when the cycle left a file pending", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world, name: "A" });
  const B = loadDevice({ world, name: "B" });
  await A.run();
  await B.run();
  // This device's bookmarks file changed on Drive and cannot be read (해석 11의 4).
  const id = idOf(world, A.name("bookmarks"));
  world.set(id, wrapFor(A.id(), { items: { x: bm("x", 9) }, tombstones: {} }));
  world.failDownload(id, 500);
  const done = await A.run();
  assert.deepEqual(done.pending, [A.name("bookmarks")]);
  const deviceBefore = snapshot(world, idOf(world, A.name("device")));

  const result = await A.finishDelete(done);
  assert.equal(result.ok, false);
  assert.equal(result.reason, "pending");
  assert.deepEqual(A.last, [], "드라이브에 요청하지 않는다");
  assert.deepEqual(snapshot(world, idOf(world, A.name("device"))), deviceBefore, "표시를 쓰지 않는다");

  // A cycle that failed, ended or made a new device id confirms nothing either.
  for (const [outcome, reason] of [
    [{ type: "fail", reason: "http_503" }, "cycle_http_503"],
    [{ type: "ended" }, "cycle_ended"],
    [{ type: "done", hasOthers: false, ownIds: [], legacyIds: [], legacyUnmerged: false, pending: [], rerun: true }, "rerun"],
  ]) {
    const r = await A.finishDelete(outcome);
    assert.deepEqual(r, { ok: false, reason });
    assert.deepEqual(A.last, []);
  }
});

test("33. with another device's files, delete never writes or deletes sync.json or another device's file", async () => {
  const world = makeDriveWorld();
  const legacyId = world.put("dev-sync.json", legacyDoc({ items: { old: bm("old", 5) } }));
  const A = loadDevice({ world, name: "A" });
  const B = loadDevice({ world, name: "B" });
  addBookmark(B, "b1", T0);
  await B.run();
  await A.run();
  const kept = [legacyId, ...ownNames(B).map((n) => idOf(world, n))];
  const before = kept.map((id) => snapshot(world, id));
  const done = await A.run();
  const result = await A.finishDelete(done);
  assert.deepEqual(result, { ok: true });
  assert.ok(writes(A).every((r) => !kept.includes(r.id)), "그 파일들에는 쓰지도 지우지도 않는다");
  assert.deepEqual(kept.map((id) => snapshot(world, id)), before);
  // The device file of this device was never listed (gone since): the request makes it anew.
  const world2 = makeDriveWorld();
  putOtherDevice(world2);
  const C = loadDevice({ world: world2, name: "C" });
  await C.run();
  world2.remove(idOf(world2, C.name("device")));
  const doneC = await C.run({ pull: true });
  assert.deepEqual(await C.finishDelete(doneC), { ok: true });
  assert.deepEqual(writes(C).map((r) => r.kind), ["update", "create"], "적어 둔 식별자가 404이면 새로 만든다");
  assert.equal(world2.body(C.name("device")).data.deleteRequested, true);
});

test("34. reconnecting rewrites the device file without the request", async () => {
  const world = makeDriveWorld();
  putOtherDevice(world);
  const A = loadDevice({ world });
  await A.run();
  const done = await A.run();
  assert.deepEqual(await A.finishDelete(done), { ok: true });
  const device = A.name("device");
  assert.equal(world.body(device).data.deleteRequested, true);

  // The next sync of this device (connected again) takes the request back, within 24 hours too.
  A.clock.now += HOUR;
  await A.run({ pull: true });
  assert.equal(world.body(device).data.deleteRequested, true, "받기만 하는 사이클은 쓰지 않는다");
  await A.run();
  assert.deepEqual(uploadedNames(A), [device]);
  assert.equal(world.body(device).data.deleteRequested, undefined);
  assert.equal(A.book().own[device].deleteRequested, undefined);

  // After the files were deleted, reconnecting writes them all again.
  const world2 = makeDriveWorld();
  const C = loadDevice({ world: world2, name: "C" });
  addBookmark(C, "c1", T0);
  await C.run();
  assert.deepEqual(await C.finishDelete(await C.run()), { ok: true });
  assert.deepEqual(world2.names(), []);
  await C.run();
  assert.deepEqual(world2.names(), ownNames(C).sort());
  assert.ok(world2.body(C.name("bookmarks")).data.items.c1);
});

test("35. a 401 or a moved account during the delete confirms nothing", async () => {
  const world = makeDriveWorld();
  putOtherDevice(world);
  const A = loadDevice({ world });
  await A.run();
  const done = await A.run();
  world.failUpload(A.name("device"), 401);
  assert.deepEqual(await A.finishDelete(done), { ok: false, reason: "401" });
  world.failUpload(A.name("device"), null);
  assert.deepEqual(await A.finishDelete(done, { accountMoved: () => true }), { ok: false, reason: "ended" });
  assert.deepEqual(writes(A), [], "계정이 바뀌었으면 요청하지 않는다");
  // The retry the caller makes with a refreshed token goes through.
  assert.deepEqual(await A.finishDelete(done), { ok: true });
  assert.equal(world.body(A.name("device")).data.deleteRequested, true);
});

test("36. a delete request whose answer was lost, or whose record was not saved, is still taken back on reconnecting", async () => {
  // The answer is lost on the way: the request is on Drive, finishDelete cannot confirm it.
  {
    const world = makeDriveWorld();
    putOtherDevice(world);
    const A = loadDevice({ world });
    await A.run();
    const done = await A.run();
    const device = A.name("device");
    world.loseResponse(device);
    assert.deepEqual(await A.finishDelete(done), { ok: false, reason: "request_http_0" });
    assert.equal(world.body(device).data.deleteRequested, true, "표시는 드라이브에 있다");
    A.clock.now += HOUR;
    await A.run();
    assert.deepEqual(uploadedNames(A), [device], "다시 연결하면 24시간 안이어도 다시 쓴다");
    assert.equal(world.body(device).data.deleteRequested, undefined);
    assert.ok(!A.log.some((e) => e.event === "DEVICE_ID_RENEWED"), "자기 쓰기로 판단한다");
  }
  // The record of the written request is refused (storage full) after the upload.
  {
    const world = makeDriveWorld();
    putOtherDevice(world);
    const A = loadDevice({ world });
    await A.run();
    const done = await A.run();
    const device = A.name("device");
    const hold = world.holdUpload(device);
    const running = A.finishDelete(done);
    await arrives(hold, running);
    A.refuse("bible-drive-files");
    hold.release();
    assert.deepEqual(await running, { ok: true });
    A.allow("bible-drive-files");
    assert.equal(world.body(device).data.deleteRequested, true);
    A.clock.now += HOUR;
    await A.run();
    assert.deepEqual(uploadedNames(A), [device], "다시 연결하면 다시 쓴다");
    assert.equal(world.body(device).data.deleteRequested, undefined);
    assert.equal(A.book().own[device].deleteRequested, undefined);
  }
});

// ── 37-47: a receive-only cycle asks the change list first (ADR-081 §2, ADR-079 §1) ──────────────────────────────────
// A pull holding a page token asks Drive's change list whether anything changed since; with nothing changed it ends
// there. Otherwise it takes a fresh start page token, lists and syncs as before, and keeps that token for the next pull
// only when it merged and saved everything it read. The first pull 30 s after a listing lists once more, the change list
// empty or not (`relist`): a write made just before the start page token may not be in that listing yet. The device's holder
// (`changes`) is page memory, as in the state machine. It also notes the file record's generation (`gen`) and when the
// pull listed (`listedAt`): a record dropped or replaced since, or ten minutes without a listing, makes the pull list.

const kinds = (dev) => dev.last.map((r) => r.kind);
/** The page token and the relist flag a device holds (its holder also notes the record's generation and when it listed). */
const tokenOf = (dev) => ({ token: dev.changes.token, relist: dev.changes.relist });
// The confirming listing comes from the first pull this long after the listing it confirms (cycle.js RELIST_AFTER_MS).
const RELIST_AFTER = 30_000;

/** Two devices that synced each other's files, A holding a page token from a clean pull and its confirming listing. */
async function pairWithToken() {
  const world = makeDriveWorld();
  const A = loadDevice({ world, name: "A" });
  const B = loadDevice({ world, name: "B" });
  await A.run();
  await B.run();
  await A.run();
  await A.run({ pull: true });
  assert.deepEqual(kinds(A), ["start_token", "list"], "페이지 토큰이 없는 첫 받기는 시작 페이지 토큰을 받은 뒤 목록을 받는다");
  assert.deepEqual(tokenOf(A), { token: world.pageToken(world.changes.length), relist: true });
  A.clock.now += RELIST_AFTER;
  await A.run({ pull: true });
  assert.deepEqual(kinds(A), ["changes", "list"], "목록을 받고 30초가 지난 다음 받기는 바뀐 것이 없어도 목록을 한 번 더 받는다");
  assert.deepEqual(tokenOf(A), { token: world.pageToken(world.changes.length), relist: false });
  return { world, A, B };
}

test("37. a quiet pull holding a page token is one change-list request, no listing, and keeps the token", async () => {
  const { A } = await pairWithToken();
  const token = A.changes.token;
  for (let i = 0; i < 2; i++) {
    const out = await A.run({ pull: true });
    assert.deepEqual(out, { type: "done", hasOthers: false, ownIds: [], legacyIds: [], legacyUnmerged: false, pending: [], rerun: false });
    assert.deepEqual(kinds(A), ["changes"], "목록을 받지 않는다");
    assert.deepEqual(tokenOf(A), { token, relist: false });
  }
  const lines = A.log.filter((e) => e.event === "CHANGES");
  assert.deepEqual(plain(lines.at(-1)), { kind: "NETWORK", event: "CHANGES", status: 200, changed: false, pages: 1 });
});

test("38. a pull after another device's upload lists, merges and keeps the start page token taken before the listing", async () => {
  const { world, A, B } = await pairWithToken();
  addBookmark(B, "b1", T0);
  await B.run();
  const taken = world.pageToken(world.changes.length);

  const out = await A.run({ pull: true });
  assert.equal(out.type, "done");
  assert.deepEqual(kinds(A), ["changes", "start_token", "list", "download"]);
  assert.ok(A.doc().bookmarks.items.b1);
  assert.equal(uploads(A).length, 0);
  assert.deepEqual(tokenOf(A), { token: taken, relist: true });
  assert.deepEqual(plain(A.log.filter((e) => e.event === "CHANGES").at(-1)), { kind: "NETWORK", event: "CHANGES", status: 200, changed: true, pages: 1 });

  A.clock.now += RELIST_AFTER;
  await A.run({ pull: true });
  assert.deepEqual(kinds(A), ["changes", "list"], "다음 받기는 목록을 한 번 더 받는다");
  assert.deepEqual(tokenOf(A), { token: taken, relist: false });
  await A.run({ pull: true });
  assert.deepEqual(kinds(A), ["changes"], "그다음은 묻기만 한다");
});

test("39. a change made between the start page token and the listing is merged now or next, and rings the next pull", async () => {
  // Seen by the listing: merged now, and the next pull lists once more for it.
  {
    const { world, A } = await pairWithToken();
    world.failChanges(410);   // a page token Drive no longer takes: the pull takes a fresh one
    world.afterStartToken(() => { world.put(`dev-bookmarks-${OTHER}.json`, wrapFor(OTHER, { items: { x: bm("x", 5) }, tombstones: {} })); });
    await A.run({ pull: true });
    world.failChanges(null);
    assert.ok(A.doc().bookmarks.items.x, "목록에 보인 변경은 지금 합친다");
    await A.run({ pull: true });
    assert.deepEqual(kinds(A), ["changes", "start_token", "list"], "토큰 뒤의 변경이라 다음 받기가 목록을 다시 받는다");
    A.clock.now += RELIST_AFTER;
    await A.run({ pull: true });
    assert.deepEqual(kinds(A), ["changes", "list"]);
    await A.run({ pull: true });
    assert.deepEqual(kinds(A), ["changes"]);
  }
  // Not yet in the listing (a listing that lags): the next pull still finds it.
  {
    const { world, A, B } = await pairWithToken();
    addBookmark(B, "b1", T0);
    await B.run();
    /** @type {string} */
    let late = "";
    world.afterStartToken(() => {
      late = world.put(`dev-bookmarks-${OTHER}.json`, wrapFor(OTHER, { items: { y: bm("y", 6) }, tombstones: {} }));
      world.hideFromList(late);
    });
    await A.run({ pull: true });
    assert.ok(A.doc().bookmarks.items.b1);
    assert.equal(A.doc().bookmarks.items.y, undefined, "목록에 아직 없다");
    world.hideFromList(late, false);
    await A.run({ pull: true });
    assert.deepEqual(kinds(A), ["changes", "start_token", "list", "download"]);
    assert.ok(A.doc().bookmarks.items.y, "놓치지 않는다");
  }
});

test("40. a failed download of another device's file drops the token: the next pull lists again and retries the file", async () => {
  const { world, A, B } = await pairWithToken();
  addBookmark(B, "b1", T0);
  await B.run();
  const id = idOf(world, B.name("bookmarks"));
  world.failDownload(id, 503);
  const out = await A.run({ pull: true });
  assert.equal(out.type, "done");
  assert.deepEqual(tokenOf(A), { token: null, relist: false }, "받지 못한 파일이 있으면 토큰을 버린다");
  assert.equal(A.doc().bookmarks.items.b1, undefined);

  world.failDownload(id, null);
  await A.run({ pull: true });
  assert.deepEqual(kinds(A), ["start_token", "list", "download"], "토큰이 없으니 묻지 않고 목록을 받는다");
  assert.ok(A.doc().bookmarks.items.b1);
  assert.ok(A.changes.token);
  A.clock.now += RELIST_AFTER;
  await A.run({ pull: true });
  assert.deepEqual(kinds(A), ["changes", "list"]);
  await A.run({ pull: true });
  assert.deepEqual(kinds(A), ["changes"]);
});

test("41. a refused merge save or a refused record save drops the token; so does a new device id", async () => {
  // The merged doc refused (storage full).
  {
    const { A, B } = await pairWithToken();
    addBookmark(B, "b1", T0);
    await B.run();
    await A.run({ pull: true, apply: () => "full" });
    assert.deepEqual(tokenOf(A), { token: null, relist: false });
    await A.run({ pull: true });
    assert.deepEqual(kinds(A), ["start_token", "list", "download"], "같은 파일을 다시 받는다");
    assert.ok(A.doc().bookmarks.items.b1);
    assert.ok(A.changes.token);
  }
  // The record of the files refused: what was read is not noted.
  {
    const { A, B } = await pairWithToken();
    addBookmark(B, "b1", T0);
    await B.run();
    A.refuse("bible-drive-files");
    const out = await A.run({ pull: true });
    assert.equal(out.type, "done");
    assert.ok(A.doc().bookmarks.items.b1, "병합은 저장했다");
    assert.deepEqual(tokenOf(A), { token: null, relist: false }, "기록을 저장하지 못했다");
    A.allow("bible-drive-files");
    await A.run({ pull: true });
    assert.deepEqual(kinds(A), ["start_token", "list", "download"], "적지 못한 파일을 다시 받는다");
    assert.ok(A.changes.token);
  }
  // Another device uses this device id (a restored backup): the pull merges it and renews the id.
  {
    const world = makeDriveWorld();
    const A = loadDevice({ world, name: "A" });
    await A.run();
    await A.run({ pull: true });
    assert.ok(A.changes.token);
    const copy = loadDevice({ world, name: "copy", storage: { ...A.localStorage._raw } });
    addBookmark(copy, "fromCopy", T0 + 10);
    await copy.run();
    const out = await A.run({ pull: true });
    assert.equal(out.rerun, true);
    assert.deepEqual(tokenOf(A), { token: null, relist: false }, "새 식별자를 만든 받기는 토큰을 남기지 않는다");
  }
  // This device's file changed on Drive into one it cannot read: unconfirmed (pending), so no token either.
  {
    const { world, A } = await pairWithToken();
    world.set(idOf(world, A.name("bookmarks")), wrapFor(A.id(), { items: "not a map", tombstones: {} }));
    const out = await A.run({ pull: true });
    assert.deepEqual(out.pending, [A.name("bookmarks")]);
    assert.equal(A.changes.token, null, "확인하지 못한 자기 파일이 있으면 토큰을 남기지 않는다");
  }
});

const PERMISSION = JSON.stringify({ error: { code: 403, errors: [{ domain: "global", reason: "insufficientPermissions" }] } });
const RATE_LIMIT = JSON.stringify({ error: { code: 403, errors: [{ domain: "usageLimits", reason: "rateLimitExceeded" }] } });

test("42. a change list answering 400, 403 (not a rate limit), 404, 410 or a malformed 200, or no start page token, falls back to the listing", async () => {
  for (const fault of [400, 403, 404, 410, '{"kind":"drive#changeList"}', '{"kind":"drive#changeList","changes":[]}', "[]", "not json"]) {
    const { world, A, B } = await pairWithToken();
    addBookmark(B, "b1", T0);
    await B.run();
    if (fault === 403) world.failChanges(403, PERMISSION);
    else if (typeof fault === "number") world.failChanges(fault);
    else world.changesBody(fault);
    const out = await A.run({ pull: true });
    world.failChanges(null);
    assert.equal(out.type, "done", String(fault));
    assert.deepEqual(kinds(A), ["changes", "start_token", "list", "download"], String(fault));
    assert.ok(A.doc().bookmarks.items.b1, String(fault));
    assert.deepEqual(tokenOf(A), { token: world.pageToken(world.changes.length), relist: true }, "새 시작 페이지 토큰을 쓴다");
    const line = A.log.filter((e) => e.event === "CHANGES").at(-1);
    assert.equal(line.status, typeof fault === "number" ? fault : 200, "본문이 맞지 않으면 그 상태 그대로");
    assert.equal(line.changed, null);
    if (fault === 403) assert.equal(line.reason, "insufficientPermissions", "403의 까닭을 적는다");
  }
  // A token Drive no longer takes (400 here) is one listing, its confirming listing, then quiet.
  {
    const { A } = await pairWithToken();
    A.changes.token = "ptok-999";
    await A.run({ pull: true });
    assert.deepEqual(kinds(A), ["changes", "start_token", "list"]);
    A.clock.now += RELIST_AFTER;
    await A.run({ pull: true });
    assert.deepEqual(kinds(A), ["changes", "list"]);
    await A.run({ pull: true });
    assert.deepEqual(kinds(A), ["changes"]);
  }
  // No start page token: the pull lists and syncs, and the next one lists again.
  {
    const { world, A, B } = await pairWithToken();
    addBookmark(B, "b1", T0);
    await B.run();
    world.failStartToken(400);
    const out = await A.run({ pull: true });
    assert.equal(out.type, "done");
    assert.ok(A.doc().bookmarks.items.b1);
    assert.deepEqual(tokenOf(A), { token: null, relist: false });
    world.failStartToken(null);
    await A.run({ pull: true });
    assert.deepEqual(kinds(A), ["start_token", "list"]);
    assert.ok(A.changes.token);
  }
});

test("43. a 401 on the change list or the start page token fails the pull with 401 and keeps no token", async () => {
  const { world, A } = await pairWithToken();
  world.failChanges(401);
  assert.deepEqual(await A.run({ pull: true }), { type: "fail", reason: "401" });
  assert.deepEqual(kinds(A), ["changes"]);
  assert.deepEqual(tokenOf(A), { token: null, relist: false });
  world.failChanges(null);
  world.failStartToken(401);
  assert.deepEqual(await A.run({ pull: true }), { type: "fail", reason: "401" });
  assert.deepEqual(kinds(A), ["start_token"]);
  assert.deepEqual(tokenOf(A), { token: null, relist: false });
});

test("44. a normal cycle never asks the change list and leaves the pull's token; a pull without a holder lists", async () => {
  const { world, A, B } = await pairWithToken();
  const token = A.changes.token;
  addBookmark(B, "b1", T0);
  await B.run();
  addBookmark(A, "a1", T0);
  await A.run();
  assert.ok(!A.last.some((r) => r.kind === "changes" || r.kind === "start_token"));
  assert.ok(A.doc().bookmarks.items.b1);
  assert.deepEqual(tokenOf(A), { token, relist: false }, "보통 사이클은 토큰을 건드리지 않는다");
  // Its own upload and B's file are in the change list: the next pull lists.
  await A.run({ pull: true });
  assert.deepEqual(kinds(A), ["changes", "start_token", "list"]);

  await A.run({ pull: true, changes: null });
  assert.deepEqual(kinds(A), ["list"], "보관할 곳이 없으면 지금처럼 목록만");
  assert.equal(world.requests.filter((r) => r.who === B.token && (r.kind === "changes" || r.kind === "start_token")).length, 0);
});

test("45. no page token goes into the log", async () => {
  const { world, A, B } = await pairWithToken();
  addBookmark(B, "b1", T0);
  await B.run();
  await A.run({ pull: true });
  await A.run({ pull: true });
  world.failChanges(410);
  await A.run({ pull: true });
  const text = JSON.stringify(A.log);
  assert.ok(!text.includes("ptok-"), "페이지 토큰의 값을 적지 않는다");
  assert.equal(A.log.filter((e) => e.event === "START_TOKEN").length, 3);
  assertLogClean(A, [A.id(), B.id()]);
});

test("46. a write the listing does not show yet when the pull lists is merged by the next pull's listing; the one after is quiet", async () => {
  const { world, A, B } = await pairWithToken();
  const id = idOf(world, B.name("bookmarks"));
  world.freezeInList(id);   // the listing goes on showing the version before B's write
  addBookmark(B, "late", T0);
  await B.run();

  await A.run({ pull: true });
  assert.deepEqual(kinds(A), ["changes", "start_token", "list"], "변경 목록은 울리지만 목록에는 아직 옛 버전이다");
  assert.equal(A.doc().bookmarks.items.late, undefined);
  assert.equal(A.changes.relist, true);

  world.freezeInList(id, false);
  A.clock.now += RELIST_AFTER;
  await A.run({ pull: true });
  assert.deepEqual(kinds(A), ["changes", "list", "download"], "변경 목록이 비어도 목록을 한 번 더 받는다");
  assert.ok(A.doc().bookmarks.items.late, "그 목록이 B의 변경을 받아 합친다");
  assert.equal(A.changes.relist, false);

  await A.run({ pull: true });
  assert.deepEqual(kinds(A), ["changes"], "확인한 뒤의 받기는 묻기만 한다");
});

test("47. the confirming pull still asks the change list: a write just before it is caught even when its listing lags too", async () => {
  // A pull that skipped the change list and took a fresh start page token would put that write before its token, and a
  // lagging listing would hide it from every later pull.
  const { world, A, B } = await pairWithToken();
  addBookmark(B, "b1", T0);
  await B.run();
  await A.run({ pull: true });
  assert.equal(A.changes.relist, true);

  const late = world.put(`dev-bookmarks-${OTHER}.json`, wrapFor(OTHER, { items: { z: bm("z", 7) }, tombstones: {} }));
  world.hideFromList(late);
  await A.run({ pull: true });
  assert.deepEqual(kinds(A), ["changes", "start_token", "list"], "확인하는 받기도 변경 목록에 물어 새 변경을 본다");
  assert.equal(A.doc().bookmarks.items.z, undefined, "목록에 아직 없다");
  assert.equal(A.changes.relist, true, "변경이 있어 받은 목록이라 다음 받기가 다시 확인한다");

  world.hideFromList(late, false);
  A.clock.now += RELIST_AFTER;
  await A.run({ pull: true });
  assert.deepEqual(kinds(A), ["changes", "list", "download"]);
  assert.ok(A.doc().bookmarks.items.z, "놓치지 않는다");
  await A.run({ pull: true });
  assert.deepEqual(kinds(A), ["changes"]);
});

test("54. a pull within 30 s of a listing only asks the change list and keeps relist; the first pull 30 s after it lists", async () => {
  // Pulls may now come 3 s apart (ADR-079 §1). A confirming listing so soon after the one it confirms could lag as that
  // one did, so it waits for the first pull RELIST_AFTER_MS after the listing; pulls before it are plain checks.
  const { world, A, B } = await pairWithToken();
  assert.equal(A.ctx.syncCycle.RELIST_AFTER_MS, RELIST_AFTER);
  const id = idOf(world, B.name("bookmarks"));
  world.freezeInList(id);   // the listing shows the version before B's write
  addBookmark(B, "late", T0);
  await B.run();
  await A.run({ pull: true });
  assert.deepEqual(kinds(A), ["changes", "start_token", "list"]);
  const listedAt = A.changes.listedAt;
  assert.equal(A.changes.relist, true);
  world.freezeInList(id, false);

  for (const step of [4_000, 6_000, 19_999]) {
    A.clock.now += step;
    await A.run({ pull: true });
    assert.deepEqual(kinds(A), ["changes"], `목록을 받고 ${A.clock.now - listedAt}ms 뒤의 받기는 묻기만 한다`);
    assert.deepEqual(tokenOf(A), { token: world.pageToken(world.changes.length), relist: true }, "relist는 남고 토큰은 답의 것이다");
    assert.equal(A.changes.listedAt, listedAt, "목록을 받은 때는 그대로다");
  }
  assert.equal(A.doc().bookmarks.items.late, undefined);

  A.clock.now += 1;   // 30 s after the listing
  await A.run({ pull: true });
  assert.deepEqual(kinds(A), ["changes", "list", "download"], "30초가 지난 첫 받기가 목록을 받는다");
  assert.ok(A.doc().bookmarks.items.late, "늦게 보인 변경을 합친다");
  assert.equal(A.changes.relist, false);
  await A.run({ pull: true });
  assert.deepEqual(kinds(A), ["changes"]);
});

test("48. pages left empty by changes to the account's other Drive files are followed: newStartPageToken after them is a quiet pull", async () => {
  const { world, A } = await pairWithToken();
  world.elsewhere(250);   // three pages of 100, none in appDataFolder
  const out = await A.run({ pull: true });
  assert.equal(out.type, "done");
  assert.deepEqual(kinds(A), ["changes", "changes", "changes"], "빈 쪽을 따라가고 목록은 받지 않는다");
  assert.deepEqual(tokenOf(A), { token: world.pageToken(world.changes.length), relist: false });
  assert.deepEqual(plain(A.log.filter((e) => e.event === "CHANGES").at(-1)), { kind: "NETWORK", event: "CHANGES", status: 200, changed: false, pages: 3 });
  await A.run({ pull: true });
  assert.deepEqual(kinds(A), ["changes"]);
});

test("49. more than five empty pages, or a change on page 2, make the pull list", async () => {
  {
    const { world, A } = await pairWithToken();
    world.elsewhere(600);
    await A.run({ pull: true });
    assert.deepEqual(kinds(A), ["changes", "changes", "changes", "changes", "changes", "start_token", "list"], "다섯 쪽 뒤에도 다음 쪽이 있으면 목록을 받는다");
    assert.equal(A.log.filter((e) => e.event === "CHANGES").at(-1).pages, 5);
  }
  {
    const { world, A, B } = await pairWithToken();
    world.elsewhere(150);
    addBookmark(B, "b1", T0);
    await B.run();
    await A.run({ pull: true });
    assert.deepEqual(kinds(A), ["changes", "changes", "start_token", "list", "download"], "둘째 쪽의 변경");
    assert.ok(A.doc().bookmarks.items.b1);
  }
});

test("50. a change list answering 429, 5xx or a 403 rate limit ends the pull without listing and keeps the page token", async () => {
  for (const [status, body] of [[429, "{}"], [500, "{}"], [503, "{}"], [403, RATE_LIMIT]]) {
    const { world, A, B } = await pairWithToken();
    addBookmark(B, "b1", T0);
    await B.run();
    const held = plain(A.changes);
    world.failChanges(status, body);
    assert.deepEqual(await A.run({ pull: true }), { type: "fail", reason: `http_${status}` }, String(status));
    assert.deepEqual(kinds(A), ["changes"], "요청 하나로 끝낸다");
    assert.deepEqual(plain(A.changes), held, "페이지 토큰은 그대로 둔다");
    world.failChanges(null);
    await A.run({ pull: true });
    assert.deepEqual(kinds(A), ["changes", "start_token", "list", "download"], "다음 받기가 그 토큰으로 다시 묻는다");
    assert.ok(A.doc().bookmarks.items.b1);
  }
  // A held relist survives too.
  {
    const { world, A } = await pairWithToken();
    A.changes.relist = true;
    world.failChanges(429);
    await A.run({ pull: true });
    assert.equal(A.changes.relist, true);
  }
});

test("51. a 429 or 5xx on the start page token ends the pull without listing; the held page token survives", async () => {
  // After a change.
  for (const status of [429, 503]) {
    const { world, A, B } = await pairWithToken();
    addBookmark(B, "b1", T0);
    await B.run();
    const held = plain(A.changes);
    world.failStartToken(status);
    assert.deepEqual(await A.run({ pull: true }), { type: "fail", reason: `http_${status}` });
    assert.deepEqual(kinds(A), ["changes", "start_token"], "목록을 받지 않는다");
    assert.deepEqual(plain(A.changes), held);
    world.failStartToken(null);
    await A.run({ pull: true });
    assert.deepEqual(kinds(A), ["changes", "start_token", "list", "download"]);
  }
  // Without a page token: nothing to keep.
  {
    const { world, A } = await pairWithToken();
    A.changes.token = null;
    world.failStartToken(429);
    assert.deepEqual(await A.run({ pull: true }), { type: "fail", reason: "http_429" });
    assert.deepEqual(kinds(A), ["start_token"]);
    assert.deepEqual(tokenOf(A), { token: null, relist: false });
  }
  // After a change list that no longer takes the token (410): that token is not kept.
  {
    const { world, A } = await pairWithToken();
    world.failChanges(410);
    world.failStartToken(429);
    assert.deepEqual(await A.run({ pull: true }), { type: "fail", reason: "http_429" });
    assert.deepEqual(tokenOf(A), { token: null, relist: false });
  }
});

test("52. a page token is kept with the file record's generation: a record cleared or replaced since makes the pull list", async () => {
  // Another tab's load dropped the shared record (the doc did not match its hash): every file must be read again, and
  // Drive has nothing new to say so.
  {
    const { world, A } = await pairWithToken();
    assert.equal(A.changes.gen, A.book().gen, "토큰과 함께 파일 기록의 세대를 둔다");
    A.localStorage.removeItem("bible-drive-files");
    await A.run({ pull: true });
    assert.deepEqual(kinds(A).slice(0, 2), ["start_token", "list"], "묻지 않고 목록부터 받는다");
    assert.ok(downloads(A).length > 0, "파일을 모두 다시 받는다");
    assert.deepEqual(tokenOf(A), { token: world.pageToken(world.changes.length), relist: true });
    assert.equal(A.changes.gen, A.book().gen, "새 기록의 세대");
  }
  // A record of another generation in its place (written by another tab's load, then its own cycle).
  {
    const { world, A } = await pairWithToken();
    const book = A.book();
    book.gen = "another-gen";
    A.localStorage._raw["bible-drive-files"] = JSON.stringify(book);
    await A.run({ pull: true });
    assert.deepEqual(kinds(A).slice(0, 2), ["start_token", "list"]);
    assert.deepEqual(tokenOf(A), { token: world.pageToken(world.changes.length), relist: true });
    assert.equal(A.changes.gen, "another-gen");
  }
  // The same generation: still quiet, the generation kept.
  {
    const { A } = await pairWithToken();
    const gen = A.changes.gen;
    await A.run({ pull: true });
    assert.deepEqual(kinds(A), ["changes"]);
    assert.equal(A.changes.gen, gen);
  }
});

test("53. ten minutes after a pull last listed, the next pull lists although nothing changed: a write both listings missed is merged", async () => {
  const { world, A, B } = await pairWithToken();
  assert.equal(A.ctx.syncCycle.PULL_RELIST_MS, 10 * 60_000);
  const id = idOf(world, B.name("bookmarks"));
  world.freezeInList(id);   // the listing and the confirming listing both show the version before B's write
  addBookmark(B, "late", T0);
  await B.run();
  await A.run({ pull: true });
  assert.deepEqual(kinds(A), ["changes", "start_token", "list"]);
  A.clock.now += RELIST_AFTER;
  await A.run({ pull: true });
  assert.deepEqual(kinds(A), ["changes", "list"], "다시 받은 목록도 늦다");
  assert.equal(A.changes.relist, false);
  assert.equal(A.changes.listedAt, A.clock.now, "목록을 받은 때");
  world.freezeInList(id, false);

  A.clock.now += 9 * 60_000;
  await A.run({ pull: true });
  assert.deepEqual(kinds(A), ["changes"], "10분 전에는 묻기만 한다");
  A.clock.now += 59_000;
  await A.run({ pull: true });
  assert.deepEqual(kinds(A), ["changes"]);
  assert.equal(A.doc().bookmarks.items.late, undefined);

  A.clock.now += 1_000;
  A.clock.now += RELIST_AFTER;
  await A.run({ pull: true });
  assert.deepEqual(kinds(A), ["changes", "list", "download"], "10분이 지나면 바뀐 것이 없어도 목록을 받는다");
  assert.ok(A.doc().bookmarks.items.late, "늦게 보인 변경을 합친다");
  assert.equal(A.changes.listedAt, A.clock.now);
  assert.equal(A.changes.relist, false, "확인하는 목록이라 다시 세우지 않는다");
  await A.run({ pull: true });
  assert.deepEqual(kinds(A), ["changes"]);
});

// ── 54-56: the bookmark file's key order and a setting whose _u is no number ──────────────────────────────────────
// Saving bookmarks writes the items in tree order (store-v2.js _docWithBookmarks) and opening a folder saves them
// (bookmark-tree.js), while the data hash (dataHash) follows the key order. ownFiles writes the bookmark data in id
// order and each item's keys in name order, so a new order alone uploads nothing. A setting or the reading position
// whose _u is no number goes up with _u 0, what the merge reads it as (store-v2.js _time): otherwise every other device
// skipped the whole settings file as malformed.

test("54. a cycle after only reordering items (as a folder toggle does) uploads nothing", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world });
  A.edit((d) => {
    d.bookmarks.items.f1 = { id: "f1", type: "folder", name: "폴더", parentId: null, _order: 0, _u: T0, expanded: false };
    d.bookmarks.items.b1 = bm("b1", T0, { parentId: "f1" });
    d.bookmarks.items.a1 = bm("a1", T0, { _order: 1 });
  });
  await A.run();
  // The folder opened: the doc is written again with the items in another order and each item's keys in another order.
  A.edit((d) => {
    const items = Object.entries(d.bookmarks.items).reverse()
      .map(([id, item]) => [id, Object.fromEntries(Object.entries(item).reverse())]);
    d.bookmarks.items = Object.fromEntries(items);
    d.bookmarks.items.f1.expanded = true;
  });
  assert.deepEqual(Object.keys(A.doc().bookmarks.items), ["a1", "b1", "f1"]);
  const out = await A.run();
  assert.equal(out.type, "done");
  assert.deepEqual(A.last.map((r) => r.kind), ["list"], "순서만 바뀐 북마크는 올리지 않는다");
});

test("54b. a device whose base hash was taken in the old order uploads its bookmark file once, then not again", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world });
  A.edit((d) => { d.bookmarks.items.b2 = bm("b2", T0); d.bookmarks.items.b1 = bm("b1", T0, { _order: 1 }); });
  await A.run();
  // The base hash an earlier build noted: the data in the doc's order (b2 before b1, each item's keys as stored).
  const name = A.name("bookmarks");
  const doc = A.doc();
  const book = A.book();
  book.base[name] = A.store.dataHash({ items: doc.bookmarks.items, tombstones: doc.bookmarks.tombstones });
  assert.notEqual(book.base[name], A.store.dataHash(world.body(name).data), "옛 순서의 해시는 새 순서의 해시와 다르다");
  A.localStorage._raw["bible-drive-files"] = JSON.stringify(book);

  await A.run();
  assert.deepEqual(uploadedNames(A), [name], "업데이트한 뒤 한 번 다시 올린다");
  await A.run();
  assert.deepEqual(A.last.map((r) => r.kind), ["list"]);
});

test("55. a device whose settings carry a non-numeric _u uploads a settings file that another device merges rather than skips", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world, name: "A" });
  // Only a damaged sync.json merged before leaves such entries: one with no _u, one whose _u is a string.
  A.edit((d) => {
    d.settings.theme = { v: "dark" };
    d.settings.fontSize = { v: 20, _u: "x" };
    d.lastRead = { v: { bookId: "exo", chapter: 4 } };
  });
  await A.run();
  assert.deepEqual(world.body(A.name("settings")).data.theme, { v: "dark", _u: 0 });
  assert.deepEqual(world.body(A.name("position")).data, { v: { bookId: "exo", chapter: 4 }, _u: 0 });

  const B = loadDevice({ world, name: "B" });
  await B.run();
  assert.equal(B.log.some((e) => e.event === "FILE_SKIPPED"), false, "B는 A의 파일을 건너뛰지 않는다");
  assert.deepEqual(B.doc().settings.theme, { v: "dark", _u: 0 });
  assert.deepEqual(B.doc().settings.fontSize, { v: 20, _u: 0 });
  assert.deepEqual(B.doc().lastRead, { v: { bookId: "exo", chapter: 4 }, _u: 0 });
  await A.run();
  assert.equal(uploads(A).length, 0, "고친 파일을 다시 올리지 않는다");
});

// ── 57-85: the cleanup (4단계 계획 작업 4) ─────────────────────────────────────────────────────────────────────────────
// A normal cycle that merged and saved everything picks another device asked for deletion or unwritten for 90 days by
// Drive's modifiedTime, and sync.json files unwritten for 90 days (cleanup.js pick). It uploads every own file of the
// features they hold, lists again, and deletes them if nothing changed (stillHolds), the device info file last. A device
// with a file this build cannot merge, or whose progress file holds an unknown field, stays whole. One device a cycle.

const OTHER3 = "9a4c1f2e-3b5d-4e6f-8a7b-0c1d2e3f4a5b";
const OTHER4 = "0f8fad5b-d9cb-469f-a165-70867728950e";
/** More than 90 days before the world's clock (2026-12-15). */
const OLD = "2026-09-01T00:00:00.000Z";
const deletes = (dev) => dev.last.filter((r) => r.kind === "delete");
const deletedIds = (dev) => deletes(dev).map((r) => r.id);
const lists = (dev) => dev.last.filter((r) => r.kind === "list").length;
/** The ids of the files whose name holds `deviceId`, the device file last as listed. */
const filesOf = (world, deviceId) => [...world.files.values()].filter((f) => f.name.includes(deviceId)).map((f) => f.id);
const left = (world, ids) => ids.filter((id) => world.files.has(id));
const logged = (dev, event) => dev.log.filter((e) => e.event === event);
/** A read in the read log, 2026. */
const READ = [Date.UTC(2026, 11, 1) / 1000, "gen", 1, 60];

/** Every bookmark id, tombstone id and read held by this host's device files on Drive. */
function onDrive(world) {
  const items = new Set(), tombstones = new Set(), reads = new Set();
  for (const f of world.files.values()) {
    if (!f.name.startsWith("dev-")) continue;
    let body;
    try { body = JSON.parse(f.text); } catch { continue; }
    if (/^dev-bookmarks-/.test(f.name)) {
      Object.keys(body.data.items).forEach((id) => items.add(id));
      Object.keys(body.data.tombstones).forEach((id) => tombstones.add(id));
    } else if (/^dev-reading-log-/.test(f.name)) body.data.forEach((r) => reads.add(JSON.stringify(r)));
  }
  return { items, tombstones, reads };
}
/** Drive holds B's bookmark, tombstone and read (seedB). */
function assertDriveHoldsB(world, why) {
  const d = onDrive(world);
  assert.ok(d.items.has("fromB"), `${why}: 북마크`);
  assert.ok(d.tombstones.has("goneB"), `${why}: 삭제 기록`);
  assert.ok(d.reads.has(JSON.stringify(READ)), `${why}: 읽은 때의 기록`);
}
/** B's data: a bookmark, a tombstone and a read. */
function seedB(B) {
  addBookmark(B, "fromB", T0);
  B.edit((d) => { d.bookmarks.tombstones.goneB = T0; d.reading = { log: [READ] }; });
}

/**
 * Another device's usual files as its build wrote them, all with modifiedTime `at` (the world's clock when undefined).
 * The device file last. `request` writes the delete request into it.
 */
function putDevice(world, id, { at = OLD, items = {}, tombstones = {}, settings = {}, progress = {}, request = false } = {}) {
  const times = { modifiedTime: at };
  return [
    world.put(`dev-bookmarks-${id}.json`, wrapFor(id, { items, tombstones }), times),
    world.put(`dev-settings-${id}.json`, wrapFor(id, settings), times),
    world.put(`dev-position-${id}.json`, wrapFor(id, { v: null, _u: 0 }), times),
    world.put(`dev-progress-${id}.json`, wrapFor(id, progress), times),
    world.put(`dev-device-${id}.json`, wrapFor(id, deviceData(request ? { deleteRequested: true } : {})), times),
  ];
}

/**
 * A and B synced each other's files; then 91 days pass on Drive and on A, and only A syncs (`rest`: its first cycle
 * after the rest, which writes its device file). A's next cycle sees B aged.
 */
async function agedPair({ rest = true } = {}) {
  const world = makeDriveWorld();
  const A = loadDevice({ world, name: "A" });
  const B = loadDevice({ world, name: "B" });
  addBookmark(A, "fromA", T0);
  seedB(B);
  await A.run();
  await B.run();
  await A.run();
  const bIds = filesOf(world, B.id());
  world.advance(91 * DAY);
  A.clock.now += 91 * DAY;
  if (rest) await A.run();
  return { world, A, B, bIds };
}

/** A and B synced each other's files, then B's 「파일도 삭제」 wrote its request (A's cycle has not read it yet). */
async function requestedPair() {
  const world = makeDriveWorld();
  const A = loadDevice({ world, name: "A" });
  const B = loadDevice({ world, name: "B" });
  addBookmark(A, "fromA", T0);
  seedB(B);
  await A.run();
  await B.run();
  await A.run();
  const doneB = await B.run();
  assert.equal(doneB.hasOthers, true);
  assert.deepEqual(await B.finishDelete(doneB), { ok: true });
  return { world, A, B, bIds: filesOf(world, B.id()) };
}
/** A's feature files that hold what B had (B read in 2026). */
const aFeatures = (A) => [...KINDS.map((k) => A.name(k)), A.name("reading-log", 2026)];

test("57. a device unwritten for 90 days is merged, this device's files of its features go up, then its files are deleted, the device file last", async () => {
  const { world, A, B, bIds } = await agedPair();
  assert.equal(bIds.length, 6);
  const bDevice = idOf(world, B.name("device"));
  const bProgress = idOf(world, B.name("progress"));

  const out = await A.run();
  assert.equal(out.type, "done");
  assert.deepEqual(A.last.map((r) => (isUpload(r) ? "upload" : r.kind)),
    ["list", "download", ...aFeatures(A).map(() => "upload"), "list", ...bIds.map(() => "delete")], "올리기, 목록, 삭제의 차례");
  assert.deepEqual(downloads(A).map((r) => r.id), [bProgress], "올리기 전에 그 기기의 progress 파일을 받아 모르는 필드를 본다");
  assert.deepEqual(uploadedNames(A).sort(), aFeatures(A).sort(), "그 기기의 기능의 자기 파일을 모두 올린다");
  assert.deepEqual(deletedIds(A).sort(), [...bIds].sort());
  assert.equal(deletedIds(A).at(-1), bDevice, "기기 정보 파일을 마지막에 지운다");
  assert.deepEqual(world.names(), [...ownNames(A), A.name("reading-log", 2026)].sort());
  const marks = world.body(A.name("bookmarks")).data;
  assert.ok(marks.items.fromB, "그 기기의 북마크가 이 기기의 파일에 있다");
  assert.equal(marks.tombstones.goneB, T0, "그 기기의 삭제 기록이 이 기기의 파일에 있다");
  assertDriveHoldsB(world, "지운 뒤");
  assert.deepEqual(plain(logged(A, "CLEANUP")).map(({ kind, what, reason, files }) => ({ kind, what, reason, files })),
    [{ kind: "ACTION", what: "device", reason: "aged", files: 6 }]);
  assert.equal(logged(A, "RELIST").length, 1);
  assert.equal(logged(A, "DELETE_STALE").length, 6);
  assertLogClean(A, [A.id(), B.id()]);
});

test("58. 90 days is measured in Drive's modifiedTime: a device clock a year ahead or a year behind cleans the same devices", async () => {
  /** @type {Record<string, number[]>} */
  const cleanedAt = {};
  for (const [label, offset] of [["right", 0], ["ahead", 365 * DAY], ["behind", -365 * DAY]]) {
    const world = makeDriveWorld();   // Drive's clock: 2026-12-15 00:00 UTC
    // 89 days before Drive's now, and one 120 days before.
    const young = putDevice(world, OTHER, { at: "2026-09-17T00:00:00.000Z", items: { y: bm("y", 1) } });
    const old = putDevice(world, OTHER2, { at: "2026-08-17T00:00:00.000Z", items: { o: bm("o", 1) } });
    const A = loadDevice({ world, clock: { now: T0 + offset } });
    cleanedAt[label] = [];
    const step = async () => {
      await A.run();
      cleanedAt[label].push(deletedIds(A).length);
    };
    await step();   // its listing holds only the others' files: Drive's now is theirs
    await step();   // the old one goes
    await step();
    world.advance(2 * DAY);
    A.clock.now += 2 * DAY;
    await step();   // writes its device file
    await step();   // the young one is 91 days old now
    assert.deepEqual(left(world, old), [], label);
    assert.deepEqual(left(world, young), [], label);
  }
  assert.deepEqual(cleanedAt.right, [0, 5, 0, 0, 5]);
  assert.deepEqual(cleanedAt.ahead, cleanedAt.right, "시계가 1년 빠른 기기");
  assert.deepEqual(cleanedAt.behind, cleanedAt.right, "시계가 1년 느린 기기");
});

test("59. a device back after a long rest judges nothing aged in its first cycle and cleans in its next", async () => {
  const { world, A, bIds } = await agedPair({ rest: false });
  const first = await A.run();
  assert.equal(first.type, "done");
  assert.deepEqual(deletes(A), [], "목록이 모두 옛 시각이라 오래됐다고 판단하지 않는다");
  assert.equal(lists(A), 1, "다시 받는 목록도 없다");
  assert.deepEqual(uploadedNames(A), [A.name("device")], "자기 파일을 올려 드라이브의 지금 시각을 만든다");
  await A.run();
  assert.deepEqual(left(world, bIds), [], "다음 사이클에 정리한다");
});

test("60. a device with no device file, one with only a device file, two files of one name and a -delta file are each cleaned whole", async () => {
  const world = makeDriveWorld();
  const times = { modifiedTime: OLD };
  const noDevice = [
    world.put(`dev-bookmarks-${OTHER}.json`, wrapFor(OTHER, { items: { n1: bm("n1", 1) }, tombstones: {} }), times),
    world.put(`dev-settings-${OTHER}.json`, wrapFor(OTHER, { theme: { v: "sepia", _u: 3 } }), times),
  ];
  const onlyDevice = [world.put(`dev-device-${OTHER2}.json`, wrapFor(OTHER2, deviceData()), times)];
  const twoOfOne = [
    world.put(`dev-bookmarks-${OTHER3}.json`, wrapFor(OTHER3, { items: { t1: bm("t1", 1) }, tombstones: {} }), times),
    world.put(`dev-bookmarks-${OTHER3}.json`, wrapFor(OTHER3, { items: { t2: bm("t2", 1) }, tombstones: {} }), times),
    world.put(`dev-device-${OTHER3}.json`, wrapFor(OTHER3, deviceData()), times),
  ];
  const delta = [
    world.put(`dev-bookmarks-${OTHER4}.json`, wrapFor(OTHER4, { items: { d1: bm("d1", 1) }, tombstones: {} }), times),
    world.put(`dev-bookmarks-${OTHER4}-delta.json`, wrapFor(OTHER4, { items: { d2: bm("d2", 1) }, tombstones: {} }), times),
    world.put(`dev-device-${OTHER4}.json`, wrapFor(OTHER4, deviceData()), times),
  ];
  const groups = [noDevice, onlyDevice, twoOfOne, delta];
  const A = loadDevice({ world });
  for (let i = 0; i < 7; i++) {
    await A.run();
    const gone = deletedIds(A);
    if (gone.length) {
      const group = groups.find((g) => g.includes(gone[0]));
      assert.deepEqual([...gone].sort(), [...group].sort(), "한 사이클에 한 기기의 파일을 모두 지운다");
    }
  }
  for (const g of groups) assert.deepEqual(left(world, g), []);
  const items = world.body(A.name("bookmarks")).data.items;
  for (const id of ["n1", "t1", "t2", "d1", "d2"]) assert.ok(items[id], `${id}이 이 기기의 파일에 있다`);
  assert.equal(world.body(A.name("settings")).data.theme.v, "sepia");
});

test("61. a delete-requested device is cleaned at first sight whatever its age", async () => {
  const { world, A, bIds } = await requestedPair();
  const out = await A.run();
  assert.equal(out.type, "done");
  assert.ok(downloads(A).some((r) => r.id === bIds.at(-1)), "표시가 든 기기 정보 파일을 받는다");
  assert.deepEqual([...deletedIds(A)].sort(), [...bIds].sort(), "바로 그 사이클에 지운다");
  assert.equal(deletedIds(A).at(-1), bIds.at(-1), "기기 정보 파일을 마지막에");
  assertDriveHoldsB(world, "지운 뒤");
  assert.deepEqual(plain(logged(A, "CLEANUP")).map((e) => e.reason), ["requested"]);
});

test("62. a device that took its request back is not cleaned: the device file is read again when its checksum changes", async () => {
  const { world, A, B, bIds } = await requestedPair();
  const bDevice = idOf(world, B.name("device"));
  await A.run({ pull: true });
  assert.equal(A.book().others[bDevice].deleteRequested, true, "받기만 하는 사이클이 표시를 적어 둔다");
  assert.deepEqual(deletes(A), []);

  // B connects again: its device file is written without the request.
  B.clock.now += HOUR;
  await B.run();
  assert.equal(world.body(B.name("device")).data.deleteRequested, undefined);
  await A.run();
  assert.ok(downloads(A).some((r) => r.id === bDevice), "체크섬이 바뀐 기기 정보 파일을 다시 받는다");
  assert.equal(A.book().others[bDevice].deleteRequested, undefined);
  assert.deepEqual(deletes(A), []);
  assert.deepEqual(left(world, bIds), bIds);
  await A.run();
  assert.deepEqual(deletes(A), []);
});

test("63. nothing is deleted unless every needed upload was answered: a failed upload, a lost answer or an own file left unconfirmed deletes nothing", async () => {
  {
    const { world, A, bIds } = await requestedPair();
    world.failUpload(A.name("settings"), 503);
    assert.deepEqual(await A.run(), { type: "fail", reason: "http_503" });
    assert.deepEqual(deletes(A), []);
    assert.equal(lists(A), 1);
    world.failUpload(A.name("settings"), null);
    await A.run();
    assert.deepEqual(left(world, bIds), [], "다음 사이클이 올리고 지운다");
  }
  {
    const { world, A, bIds } = await requestedPair();
    world.loseResponse(A.name("progress"));
    assert.deepEqual(await A.run(), { type: "fail", reason: "http_0" });
    assert.deepEqual(deletes(A), []);
    assert.deepEqual(left(world, bIds), bIds);
    await A.run();
    assert.deepEqual(left(world, bIds), []);
  }
  {
    // The record is reset and this device's bookmarks file cannot be downloaded: it stays unconfirmed, not written over.
    const { world, A, bIds } = await requestedPair();
    const mine = idOf(world, A.name("bookmarks"));
    world.failDownload(mine, 503);
    delete A.localStorage._raw["bible-drive-files"];
    const again = loadDevice({ world, shareWith: A });
    const out = await again.run();
    assert.equal(out.type, "done");
    assert.deepEqual(out.pending, [again.name("bookmarks")]);
    assert.deepEqual(deletes(again), [], "확인하지 못한 자기 파일이 있으면 지우지 않는다");
    assert.equal(lists(again), 1);
    world.failDownload(mine, null);
    await again.run();
    assert.deepEqual(left(world, bIds), []);
    assertDriveHoldsB(world, "지운 뒤");
  }
  {
    // This device's bookmarks file is gone from Drive, so it is made anew; Drive makes it but its answer cannot be read.
    const { world, A, bIds } = await requestedPair();
    world.remove(idOf(world, A.name("bookmarks")));
    const realFetch = world.fetch;
    world.fetch = async (who, url, init = {}) => {
      const res = await realFetch(who, url, init);
      if (init.method === "POST" && res.ok) return { ...res, json: async () => { throw new SyntaxError("cut"); } };
      return res;
    };
    const out = await A.run();
    world.fetch = realFetch;
    assert.equal(out.type, "done");
    assert.deepEqual(out.pending, [A.name("bookmarks")]);
    assert.deepEqual(deletes(A), [], "식별자를 받지 못한 올리기가 있으면 지우지 않는다");
    assert.equal(lists(A), 1);
    await A.run();
    assert.deepEqual(left(world, bIds), []);
    assertDriveHoldsB(world, "지운 뒤");
  }
});

test("64. stopped after the uploads or after some deletes, the next cycle uploads again and deletes the rest; at each point Drive holds every bookmark, tombstone and read", async () => {
  const { world, A, bIds } = await requestedPair();
  assertDriveHoldsB(world, "처음");
  assert.deepEqual(await A.run({ isLive: (at) => at !== "relist" }), { type: "ended" });
  assert.deepEqual(uploadedNames(A).sort(), aFeatures(A).sort());
  assert.deepEqual(deletes(A), []);
  assertDriveHoldsB(world, "올린 뒤 멈춤");

  let n = 0;
  assert.deepEqual(await A.run({ isLive: (at) => at !== "delete_stale" || ++n < 2 }), { type: "ended" });
  assert.deepEqual(uploadedNames(A).sort(), aFeatures(A).sort(), "다시 올린다");
  assert.equal(deletes(A).length, 2);
  assert.equal(left(world, bIds).length, 4);
  assert.ok(world.files.has(bIds.at(-1)), "기기 정보 파일은 남는다");
  assertDriveHoldsB(world, "일부만 지우고 멈춤");

  const out = await A.run();
  assert.equal(out.type, "done");
  assert.ok(uploads(A).length > 0, "다시 올린다");
  assert.deepEqual([...deletedIds(A)].sort(), bIds.slice(2).sort(), "남은 것을 지운다");
  assert.deepEqual(left(world, bIds), []);
  assertDriveHoldsB(world, "모두 지운 뒤");
});

test("65. a device with a file this build cannot merge is left whole: an unknown kind, schemaVersion 2, a failed download, a non-JSON body", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world });
  await A.run();
  const unknownKind = [...putDevice(world, OTHER, { request: true }), world.put(`dev-highlights-${OTHER}.json`, wrapFor(OTHER, { marks: [] }))];
  const schema2 = putDevice(world, OTHER2, { request: true });
  world.set(schema2[1], { schemaVersion: 2, deviceId: OTHER2, data: {} });
  const failed = putDevice(world, OTHER3, { request: true });
  world.failDownload(failed[0], 503);
  const notJson = putDevice(world, OTHER4, { request: true });
  world.set(notJson[0], "{not json");
  const all = [...unknownKind, ...schema2, ...failed, ...notJson];
  for (let i = 0; i < 3; i++) {
    const out = await A.run();
    assert.equal(out.type, "done");
    assert.deepEqual(deletes(A), [], "하나도 지우지 않는다");
    assert.equal(lists(A), 1, "정리할 것이 없으면 목록을 다시 받지 않는다");
  }
  assert.deepEqual(left(world, all), all);
});

test("66. a progress file holding a field this build does not know keeps its device, uploads nothing for it and is logged once a checksum", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world });
  await A.run();
  const ids = putDevice(world, OTHER, { request: true, progress: { counts: { [OTHER]: { gen: [2] } }, future: { gen: { 1: [1, 2] } } } });
  const progress = ids[3];
  const held = () => logged(A, "CLEANUP_HELD").filter((e) => e.reason === "unknown_field");

  await A.run();
  assert.deepEqual(deletes(A), []);
  assert.equal(uploads(A).length, 0, "그 기기 때문에 올리지 않는다");
  assert.equal(lists(A), 1);
  assert.deepEqual(plain(held()).map((e) => e.fileId), [".." + progress]);
  await A.run();
  assert.deepEqual(A.last.map((r) => r.kind), ["list"], "본 결과를 기억해 다시 받지 않는다");
  assert.equal(held().length, 1);

  world.set(progress, wrapFor(OTHER, { counts: { [OTHER]: { gen: [2, 3] } }, future: { gen: { 1: [1] } } }));
  await A.run();
  assert.equal(held().length, 2, "체크섬이 바뀌면 다시 기록한다");
  assert.deepEqual(deletes(A), []);

  // A new page reads the file once more to check it, then remembers.
  const again = loadDevice({ world, shareWith: A });
  await again.run();
  assert.deepEqual(downloads(again).map((r) => r.id), [progress]);
  assert.deepEqual(deletes(again), []);
  await again.run();
  assert.deepEqual(again.last.map((r) => r.kind), ["list"]);
  assert.deepEqual(left(world, ids), ids);
});

test("67. a write by the old device before the second listing shows there: none of its files is deleted", async () => {
  const { world, A, B, bIds } = await requestedPair();
  const bMarks = idOf(world, B.name("bookmarks"));
  const hold = world.holdUpload(A.name("bookmarks"));
  const running = A.run();
  await arrives(hold, running);
  // The old device (or its older build) writes while A uploads.
  const body = JSON.parse(world.files.get(bMarks).text);
  body.data.items.late = bm("late", T0 + 50);
  world.set(bMarks, body);
  hold.release();
  assert.equal((await running).type, "done");
  assert.equal(lists(A), 2, "다시 받은 목록에서 달라진 것을 본다");
  assert.deepEqual(deletes(A), [], "그 기기의 파일은 하나도 지우지 않는다");
  assert.equal(logged(A, "CLEANUP_HELD").filter((e) => e.reason === "changed").length, 1);

  await A.run();
  assert.ok(A.doc().bookmarks.items.late, "새 내용을 합친다");
  assert.deepEqual(deletes(A), [], "한 시간 안에는 다시 고르지 않는다");
  A.clock.now += HOUR;
  await A.run();
  assert.deepEqual(left(world, bIds), []);
  assert.ok(world.body(A.name("bookmarks")).data.items.late);
});

test("68. a write between the second listing and the delete is deleted unseen; the returning device writes its missing files again in its next cycle and its edit reaches the cleaner", async () => {
  const { world, A, B, bIds } = await requestedPair();
  const hold = world.holdDelete(bIds[0]);
  const running = A.run();
  await arrives(hold, running);
  // B connects again and writes an edit before A's first delete arrives.
  B.clock.now += HOUR;
  addBookmark(B, "late", T0 + 100);
  await B.run();
  assert.ok(world.body(B.name("bookmarks")).data.items.late);
  hold.release();
  assert.equal((await running).type, "done");
  assert.deepEqual(left(world, bIds), [], "다시 받은 목록 뒤의 쓰기는 막지 못한다");
  assert.equal(A.doc().bookmarks.items.late, undefined, "그 편집은 합치지 못한 채 지워졌다");
  assert.ok(B.doc().bookmarks.items.late, "그 편집은 그 기기 안에 있다");

  await B.run();
  assert.deepEqual(world.names().filter((n) => n.includes(B.id())), ownNames(B).concat(B.name("reading-log", 2026)).sort(),
    "돌아온 기기는 목록에 없는 자기 파일을 모두 다시 만든다");
  assert.ok(world.body(B.name("bookmarks")).data.items.late);
  assert.equal(world.body(B.name("device")).data.deleteRequested, undefined);
  await A.run();
  assert.ok(A.doc().bookmarks.items.late, "그 편집이 정리한 기기에 온다");
  assert.deepEqual(deletes(A), []);
});

test("69. two devices cleaning one old device at once both end done: a 404 counts as deleted and both keep its bookmarks", async () => {
  const world = makeDriveWorld();
  const [A, B, C] = ["A", "B", "C"].map((name) => loadDevice({ world, name }));
  seedB(B);
  for (const dev of [A, B, C, A]) await dev.run();
  assert.deepEqual(await B.finishDelete(await B.run()), { ok: true });
  const bIds = filesOf(world, B.id());

  const hold = world.holdDelete(bIds[0]);
  const running = A.run();
  await arrives(hold, running);
  const outC = await C.run();
  assert.equal(outC.type, "done");
  assert.deepEqual([...deletedIds(C)].sort(), [...bIds].sort());
  hold.release();
  const outA = await running;
  assert.equal(outA.type, "done");
  assert.deepEqual(plain(logged(A, "DELETE_STALE")).map((e) => e.status), bIds.map(() => 404), "이미 없는 파일은 지운 것으로 본다");
  assert.equal(logged(A, "CLEANUP").length, 1);
  assert.deepEqual(left(world, bIds), []);
  for (const dev of [A, C]) assert.ok(world.body(dev.name("bookmarks")).data.items.fromB);
  assertDriveHoldsB(world, "둘 다 지운 뒤");
});

test("70. a delete answering 5xx or nothing stops the cleaning, the cycle still ends done, and it is not tried again within CLEANUP_RETRY_MS; a 401 fails the cycle with 401", async () => {
  for (const status of [503, 0]) {
    const { world, A, bIds } = await requestedPair();
    assert.equal(A.ctx.syncCycle.CLEANUP_RETRY_MS, 60 * 60 * 1000);
    world.failDelete(bIds[0], status);
    const out = await A.run();
    assert.equal(out.type, "done", `${status}: 올리기는 끝났으니 동기화 실패가 아니다`);
    assert.equal(deletes(A).length, 1, `${status}: 거기서 멈춘다`);
    assert.deepEqual(left(world, bIds), bIds);
    world.failDelete(bIds[0], null);

    A.clock.now += 30 * 60e3;
    await A.run();
    assert.deepEqual(A.last.map((r) => r.kind), ["list"], `${status}: 한 시간 안에는 다시 고르지 않는다`);
    A.clock.now += 31 * 60e3;
    await A.run();
    assert.deepEqual(left(world, bIds), [], `${status}: 한 시간 뒤 다시 한다`);
  }
  const { world, A, bIds } = await requestedPair();
  world.failDelete(bIds[0], 401);
  assert.deepEqual(await A.run(), { type: "fail", reason: "401" });
  assert.deepEqual(left(world, bIds), bIds);
});

test("71. a receive-only cycle notes a request and deletes nothing; a quiet pull lists nothing", async () => {
  const { world, A, B, bIds } = await requestedPair();
  const bDevice = idOf(world, B.name("device"));
  const pull = await A.run({ pull: true });
  assert.equal(pull.type, "done");
  assert.ok(downloads(A).some((r) => r.id === bDevice));
  assert.equal(A.book().others[bDevice].deleteRequested, true);
  const sentOrDeleted = () => A.last.filter((r) => isUpload(r) || r.kind === "delete");
  assert.deepEqual(sentOrDeleted(), [], "받기만 하는 사이클은 올리지도 지우지도 않는다");
  await A.run({ pull: true });   // the listing that confirms the one before
  assert.deepEqual(sentOrDeleted(), []);
  await A.run({ pull: true });
  assert.deepEqual(A.last.map((r) => r.kind), ["changes"], "바뀐 것이 없으면 목록도 받지 않는다");
  assert.deepEqual(left(world, bIds), bIds);

  await A.run();
  assert.deepEqual(left(world, bIds), [], "다음 보통 사이클이 정리한다");
});

test("72. sync.json unwritten for 90 days is deleted once every feature file of this device went up; one written within 90 days stays", async () => {
  const world = makeDriveWorld();
  const legacyId = world.put("dev-sync.json", legacyDoc({
    items: { old: bm("old", 5) }, tombstones: { dead: 6 }, reading: { log: [READ] },
  }), { modifiedTime: OLD });
  const A = loadDevice({ world });
  await A.run();
  assert.ok(world.files.has(legacyId), "목록에 sync.json만 있으면 드라이브의 지금 시각이 그 파일의 시각이다");

  const out = await A.run();
  assert.equal(out.type, "done");
  assert.deepEqual(A.last.map((r) => (isUpload(r) ? "upload" : r.kind)), ["list", ...aFeatures(A).map(() => "upload"), "list", "delete"]);
  assert.deepEqual(uploadedNames(A).sort(), aFeatures(A).sort(), "다섯 기능의 자기 파일을 모두 올린다");
  assert.deepEqual(deletedIds(A), [legacyId]);
  assert.deepEqual(out.legacyIds, [], "지운 sync.json은 「파일도 삭제」에 넘기지 않는다");
  assert.equal(logged(A, "DELETE_LEGACY").length, 1);
  assert.deepEqual(plain(logged(A, "CLEANUP")).map(({ what, reason, files }) => ({ what, reason, files })),
    [{ what: "sync.json", reason: "aged", files: 1 }]);
  const marks = world.body(A.name("bookmarks")).data;
  assert.ok(marks.items.old);
  assert.equal(marks.tombstones.dead, 6);
  assert.ok(onDrive(world).reads.has(JSON.stringify(READ)));

  const world2 = makeDriveWorld();
  const fresh = world2.put("dev-sync.json", legacyDoc({ items: { s: bm("s", 5) } }), { modifiedTime: "2026-09-20T00:00:00.000Z" });
  const C = loadDevice({ world: world2, name: "C" });
  for (let i = 0; i < 3; i++) {
    await C.run();
    assert.deepEqual(deletes(C), []);
  }
  assert.ok(world2.files.has(fresh), "90일 안에 쓴 sync.json은 남는다");
});

test("73. of two sync.json files each goes by its own time; one that is no sync doc goes; one whose download failed stays", async () => {
  const world = makeDriveWorld();
  const old = { modifiedTime: OLD };
  const oldOk = world.put("dev-sync.json", legacyDoc({ items: { a: bm("a", 1) } }), old);
  const fresh = world.put("dev-sync.json", legacyDoc({ items: { b: bm("b", 1) } }));
  const noDoc = world.put("dev-sync.json", { not: "a sync doc" }, old);
  const failed = world.put("dev-sync.json", legacyDoc({ items: { c: bm("c", 1) } }), old);
  world.failDownload(failed, 503);
  const notJson = world.put("dev-sync.json", "{not json", old);
  const A = loadDevice({ world });
  // The fresh one gives Drive's now in the first listing: the old ones go in the first cycle.
  await A.run();
  assert.deepEqual([...deletedIds(A)].sort(), [oldOk, noDoc].sort());
  for (const id of [fresh, failed, notJson]) assert.ok(world.files.has(id));
  assert.ok(world.body(A.name("bookmarks")).data.items.a);
  await A.run();
  assert.deepEqual(deletes(A), []);
});

test("74. a sync.json written again after its delete, as 2.3.19 does, is merged and kept for 90 more days", async () => {
  const world = makeDriveWorld();
  world.put("dev-sync.json", legacyDoc({ items: { old: bm("old", 5) } }), { modifiedTime: OLD });
  const A = loadDevice({ world });
  await A.run();
  await A.run();
  assert.deepEqual(world.byName("dev-sync.json"), []);

  const back = world.put("dev-sync.json", legacyDoc({ items: { back: bm("back", T0 + 9) } }));
  await A.run();
  assert.ok(A.doc().bookmarks.items.back);
  assert.ok(world.files.has(back));
  world.advance(89 * DAY);
  A.clock.now += 89 * DAY;
  await A.run();
  await A.run();
  assert.ok(world.files.has(back), "90일 안");
  world.advance(2 * DAY);
  A.clock.now += 2 * DAY;
  await A.run();
  await A.run();
  assert.equal(world.files.has(back), false, "90일이 지나면 다시 지운다");
  assert.ok(world.body(A.name("bookmarks")).data.items.back);
});

test("75. the other host's files and unknown names are never deleted; a note-<36 chars>.json still counts as another device's file and is never cleaned", async () => {
  const world = makeDriveWorld();
  const old = { modifiedTime: OLD };
  const kept = [
    ...putDevice(world, OTHER, { request: true }),   // dev- files: the other host's on a production page
    world.put("dev-sync.json", legacyDoc({ items: { d: bm("d", 1) } }), old),
    world.put("notes-index.json", { notes: [] }, old),
    world.put(`note-${OTHER2}.json`, { title: "x" }, old),
    world.put("notes.json", { hello: 1 }, old),
  ];
  const before = kept.map((id) => snapshot(world, id));
  const A = loadDevice({ world });
  A.ctx._syncFilePrefix = "";
  let out;
  for (let i = 0; i < 3; i++) {
    out = await A.run();
    assert.equal(out.type, "done");
    assert.deepEqual(deletes(A), []);
  }
  assert.equal(out.hasOthers, true, "노트 실험 파일은 다른 기기의 파일로 센다");
  assert.ok(A.name("bookmarks").startsWith("bookmarks-"), "운영 주소의 기기");
  assert.deepEqual(kept.map((id) => snapshot(world, id)), before);
});

test("76. the files this device deleted are not taken for vanished: its next cycle uploads nothing", async () => {
  const { world, A, bIds } = await agedPair();
  await A.run();
  assert.deepEqual(left(world, bIds), []);
  await A.run();
  assert.deepEqual(A.last.map((r) => r.kind), ["list"]);
  assert.deepEqual(logged(A, "FILE_GONE"), []);
  assert.equal(A.book().listed.some((id) => bIds.includes(id)), false);
  assert.equal(Object.keys(A.book().others).some((id) => bIds.includes(id)), false);
});

test("77. another device that sees the cleaned files gone uploads its files of those features once", async () => {
  const world = makeDriveWorld();
  const [A, B, C] = ["A", "B", "C"].map((name) => loadDevice({ world, name }));
  seedB(B);
  for (const dev of [A, B, C, A]) await dev.run();
  assert.deepEqual(await B.finishDelete(await B.run()), { ok: true });
  const bIds = filesOf(world, B.id());
  await A.run();
  assert.deepEqual(left(world, bIds), []);
  await C.run();
  assert.deepEqual(uploadedNames(C).sort(), aFeatures(C).sort(), "그 기능의 자기 파일을 한 번 올린다");
  await C.run();
  assert.equal(uploads(C).length, 0);
});

test("78. when the account moved before a delete nothing more is deleted and the cycle ends", async () => {
  {
    const { world, A, bIds } = await requestedPair();
    assert.deepEqual(await A.run({ accountMoved: (at) => at === "delete_stale" }), { type: "ended" });
    assert.ok(uploads(A).length > 0);
    assert.deepEqual(deletes(A), []);
    assert.deepEqual(left(world, bIds), bIds);
  }
  {
    const { world, A, bIds } = await requestedPair();
    let n = 0;
    assert.deepEqual(await A.run({ accountMoved: (at) => at === "delete_stale" && ++n > 1 }), { type: "ended" });
    assert.equal(deletes(A).length, 1);
    assert.equal(left(world, bIds).length, bIds.length - 1);
  }
});

test("79. after the cleaning hasOthers counts what is left: 「파일도 삭제」 deletes sync.json and this device's files when the one other device was aged or requested, and writes the request when a device is left", async () => {
  {
    const { world, A } = await requestedPair();
    world.put("dev-sync.json", legacyDoc({ items: { s: bm("s", 1) } }));
    const done = await A.run();
    assert.equal(done.hasOthers, false, "정리한 뒤 남은 다른 기기의 파일이 없다");
    assert.equal(done.legacyIds.length, 1);
    assert.deepEqual(await A.finishDelete(done), { ok: true });
    assert.deepEqual(world.names(), [], "sync.json과 이 기기의 파일을 지웠다");
  }
  {
    const { world, A } = await agedPair();
    const done = await A.run();
    assert.equal(done.hasOthers, false);
    assert.deepEqual(await A.finishDelete(done), { ok: true });
    assert.deepEqual(world.names(), []);
  }
  {
    const world = makeDriveWorld();
    const [A, B, C] = ["A", "B", "C"].map((name) => loadDevice({ world, name }));
    seedB(B);
    for (const dev of [A, B, C, A]) await dev.run();
    assert.deepEqual(await B.finishDelete(await B.run()), { ok: true });
    const done = await A.run();
    assert.deepEqual(left(world, filesOf(world, B.id())), []);
    assert.equal(done.hasOthers, true, "C의 파일이 남았다");
    assert.deepEqual(await A.finishDelete(done), { ok: true });
    assert.equal(world.body(A.name("device")).data.deleteRequested, true, "표시를 남긴다");
    for (const name of ownNames(C)) assert.equal(world.byName(name).length, 1);
  }
});

test("80. one device a cycle, a requested one first; the rest go in the next cycles, and the cycle logs one CLEANUP line and shows no notice", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world });
  await A.run();
  const oldest = putDevice(world, OTHER, { at: "2026-08-01T00:00:00.000Z" });
  const older = putDevice(world, OTHER2, { at: OLD });
  const requested = putDevice(world, OTHER3, { request: true });
  const order = [];
  for (let i = 0; i < 4; i++) {
    const before = A.log.length;
    const out = await A.run();
    assert.deepEqual(Object.keys(out).sort(), ["hasOthers", "legacyIds", "legacyUnmerged", "ownIds", "pending", "rerun", "type"],
      "사이클의 결과에 정리한 것을 담지 않는다");
    const cleanups = A.log.slice(before).filter((e) => e.event === "CLEANUP");
    const gone = deletedIds(A);
    if (!gone.length) { assert.equal(cleanups.length, 0); continue; }
    assert.equal(cleanups.length, 1, "한 사이클에 CLEANUP 한 줄");
    order.push([oldest, older, requested].findIndex((ids) => [...ids].sort().join() === [...gone].sort().join()));
  }
  assert.deepEqual(order, [2, 0, 1], "삭제를 요청한 기기 먼저, 그다음 오래 쓰지 않은 기기부터");
});

test("81. with the record reset, an own settings file an earlier build uploaded malformed is read, merged and written again, and 「파일도 삭제」 is confirmed", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world, name: "A" });
  A.edit((d) => { d.settings.theme = { v: "dark" }; });
  await A.run();
  const name = A.name("settings");
  const id = idOf(world, name);
  // What an earlier build wrote: the entry without _u.
  world.set(id, wrapFor(A.id(), { ...world.body(name).data, theme: { v: "dark" } }));
  delete A.localStorage._raw["bible-drive-files"];
  const again = loadDevice({ world, shareWith: A });
  const out = await again.run();
  assert.equal(out.type, "done");
  assert.deepEqual(out.pending, [], "자기 설정 파일을 확인했다");
  assert.ok(uploadedNames(again).includes(name), "맞는 형식으로 다시 올린다");
  assert.deepEqual(world.body(name).data.theme, { v: "dark", _u: 0 });
  assert.deepEqual(logged(again, "FILE_SKIPPED"), []);
  assert.deepEqual(await again.finishDelete(out), { ok: true }, "「파일도 삭제」를 확인한다");
  assert.deepEqual(world.names(), []);
});

test("82. a settings file noted skipped by an earlier build is read once more after the update; one still unreadable is noted skipped again and not read every cycle", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world });
  await A.run();
  const settings = world.put(`dev-settings-${OTHER}.json`, wrapFor(OTHER, { theme: { v: "sepia" } }));
  const position = world.put(`dev-position-${OTHER}.json`, wrapFor(OTHER, { v: { bookId: "exo", chapter: 2 }, _u: "x" }));
  const stillBad = world.put(`dev-settings-${OTHER2}.json`, wrapFor(OTHER2, ["big"]));
  const badMarks = world.put(`dev-bookmarks-${OTHER2}.json`, wrapFor(OTHER2, { items: {}, tombstones: { x: "y" } }));
  // What an earlier build noted: every one of them skipped at its checksum.
  const book = A.book();
  for (const id of [settings, position, stillBad, badMarks]) {
    const f = world.files.get(id);
    book.others[id] = { name: f.name, md5: f.md5, skipped: true };
  }
  A.localStorage._raw["bible-drive-files"] = JSON.stringify(book);

  const again = loadDevice({ world, shareWith: A });   // the update: a new page
  await again.run();
  assert.deepEqual(downloads(again).map((r) => r.id).sort(), [settings, position, stillBad].sort(),
    "설정 파일과 읽던 위치 파일만 한 번 다시 받는다");
  assert.equal(again.doc().settings.theme.v, "sepia");
  assert.deepEqual(again.doc().lastRead.v, { bookId: "exo", chapter: 2 });
  assert.equal(again.book().others[settings].skipped, undefined);
  assert.equal(again.book().others[position].skipped, undefined);
  assert.equal(again.book().others[stillBad].skipped, true, "여전히 읽지 못하면 다시 건너뛴 것으로 적는다");
  assert.equal(again.book().others[badMarks].skipped, true);
  await again.run();
  assert.deepEqual(downloads(again), [], "사이클마다 다시 받지 않는다");
  await again.run({ pull: true });
  assert.deepEqual(downloads(again), []);
});

test("83. a device whose settings file an earlier build uploaded malformed is cleaned after 90 days", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world });
  await A.run();
  const ids = putDevice(world, OTHER, { settings: { theme: { v: "sepia" }, fontSize: { v: 20, _u: "x" }, bad: "x" } });
  await A.run();
  assert.deepEqual(logged(A, "FILE_SKIPPED"), []);
  assert.deepEqual(left(world, ids), [], "고쳐 읽은 파일을 가진 기기도 정리한다");
  const sent = world.body(A.name("settings")).data;
  assert.deepEqual(sent.theme, { v: "sepia", _u: 0 });
  assert.deepEqual(sent.fontSize, { v: 20, _u: 0 });
});

test("84. the device file is written again when the noted time is ahead of this device's clock", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world, clock: { now: T0 + 30 * DAY } });
  await A.run();
  A.clock.now = T0;   // the clock put right
  await A.run();
  assert.deepEqual(uploadedNames(A), [A.name("device")]);
  A.clock.now += HOUR;
  await A.run();
  assert.equal(uploads(A).length, 0);
});

test("85. no cleaning in a cycle that made a new device id, could not save the merge, or could not save the record", async () => {
  {
    const world = makeDriveWorld();
    const A = loadDevice({ world, name: "A" });
    const B = loadDevice({ world, name: "B" });
    seedB(B);
    await A.run();
    await B.run();
    await A.run();
    const copy = loadDevice({ world, name: "copy", storage: { ...A.localStorage._raw } });
    addBookmark(copy, "fromCopy", T0 + 10);
    await copy.run();
    assert.deepEqual(await B.finishDelete(await B.run()), { ok: true });
    const bIds = filesOf(world, B.id());
    const out = await A.run();
    assert.equal(out.rerun, true);
    assert.deepEqual(writes(A), [], "새 식별자를 만든 사이클");
    await A.run();
    assert.deepEqual(left(world, bIds), [], "다음 사이클은 정리한다");
  }
  {
    const { world, A, B, bIds } = await requestedPair();
    const bMarks = idOf(world, B.name("bookmarks"));
    const body = JSON.parse(world.files.get(bMarks).text);
    body.data.items.more = bm("more", T0 + 7);
    world.set(bMarks, body);
    const out = await A.run({ apply: () => "full" });
    assert.equal(out.type, "done");
    assert.deepEqual(writes(A), [], "병합 결과를 저장하지 못한 사이클");
    await A.run();
    assert.deepEqual(left(world, filesOf(world, B.id())), []);
    assert.deepEqual(left(world, bIds), []);
  }
  {
    const { world, A, bIds } = await requestedPair();
    A.refuse("bible-drive-files", "SecurityError");
    const out = await A.run();
    assert.equal(out.type, "done");
    assert.deepEqual(writes(A), [], "파일 기록을 저장하지 못한 사이클");
    assert.equal(lists(A), 1);
    A.allow("bible-drive-files");
    await A.run();
    assert.deepEqual(left(world, bIds), []);
  }
});

test("86. a device held for an unknown progress field does not keep the next device waiting: that one is cleaned in the same cycle", { timeout: 10_000 }, async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world });
  await A.run();
  // Both asked for deletion; the held one is older, so pick chooses it first and the cycle asks again without it.
  const held = putDevice(world, OTHER, { at: OLD, request: true, progress: { future: { gen: { 1: [1] } } } });
  const clean = putDevice(world, OTHER2, { at: "2026-10-01T00:00:00.000Z", request: true, items: { k: bm("k", 1) } });

  const out = await A.run();
  assert.equal(out.type, "done");
  assert.deepEqual([...deletedIds(A)].sort(), [...clean].sort(), "막힌 기기 옆의 기기를 같은 사이클에서 정리한다");
  assert.deepEqual(left(world, held), held, "막힌 기기는 그대로 둔다");
  assert.equal(logged(A, "CLEANUP_HELD").filter((e) => e.reason === "unknown_field").length, 1);
  assert.ok(world.body(A.name("bookmarks")).data.items.k);
  assert.equal(out.hasOthers, true, "막힌 기기의 파일이 남았다");

  await A.run();
  assert.deepEqual(A.last.map((r) => r.kind), ["list"], "다음 사이클은 막힌 기기를 다시 받지도 고르지도 않는다");
  assert.deepEqual(left(world, held), held);
});

test("87. a request withdrawn between the listings deletes nothing of that device, in that cycle or a later one", async () => {
  const { world, A, B, bIds } = await requestedPair();
  const hold = world.holdUpload(A.name("bookmarks"));
  const running = A.run();
  await arrives(hold, running);
  // B reconnects: its cycle rewrites the device file without the request.
  const outB = await B.run();
  assert.equal(outB.type, "done");
  assert.notEqual(world.body(B.name("device")).data.deleteRequested, true);
  hold.release();
  const out = await running;
  assert.equal(out.type, "done");
  assert.deepEqual(deletes(A), []);
  assert.equal(left(world, bIds).length, bIds.length);
  assert.equal(out.hasOthers, true);
  A.clock.now += 2 * HOUR;
  await A.run();
  assert.deepEqual(deletes(A), [], "요청이 없어졌으니 정리하지 않는다");
});

test("88. a file of an unknown kind left after the cleaning keeps 「파일도 삭제」 a request: hasOthers is true and this device's files stay", async () => {
  const { world, A, bIds } = await requestedPair();
  world.put(`dev-notes-${OTHER}.json`, wrapFor(OTHER, { x: 1 }));
  const done = await A.run();
  assert.deepEqual(left(world, bIds), []);
  assert.equal(done.hasOthers, true, "모르는 종류의 파일도 다른 기기의 파일로 센다");
  assert.deepEqual(await A.finishDelete(done), { ok: true });
  assert.equal(world.body(A.name("device")).data.deleteRequested, true);
  assert.equal(world.byName(A.name("bookmarks")).length, 1);
});

test("89. a device appearing between the listings keeps 「파일도 삭제」 a request; the requested device is still cleaned", async () => {
  const { world, A, bIds } = await requestedPair();
  const hold = world.holdUpload(A.name("bookmarks"));
  const running = A.run();
  await arrives(hold, running);
  const C = loadDevice({ world, name: "C" });
  addBookmark(C, "fromC", T0 + 5);
  await C.run();
  hold.release();
  const done = await running;
  assert.equal(done.type, "done");
  assert.deepEqual(left(world, bIds), [], "B는 정리한다");
  assert.equal(done.hasOthers, true, "두 번째 목록에 C의 파일이 있다");
  assert.deepEqual(await A.finishDelete(done), { ok: true });
  assert.equal(world.body(A.name("device")).data.deleteRequested, true);
  assert.equal(world.byName(A.name("bookmarks")).length, 1, "A의 파일은 남는다");
});

test("90. a cleaned device's settings, reading position, counts and cheered reach this device's files before the delete", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world, name: "A" });
  const B = loadDevice({ world, name: "B" });
  addBookmark(A, "fromA", T0);
  seedB(B);
  B.edit((d) => {
    d.settings.fontSize = { v: 22, _u: T0 + 10 };
    d.lastRead = { v: { bookId: "exo", chapter: 4 }, _u: T0 + 10 };
    d.reading = { ...(d.reading ?? {}), counts: { [B.id()]: { gen: [3] } }, cheered: 1 };
  });
  await A.run(); await B.run(); await A.run();
  // A merged B's values but its own files do not hold them: B's files do.
  assert.equal(world.body(A.name("settings")).data.fontSize.v, null);
  assert.equal(world.body(A.name("position")).data.v, null);
  assert.equal(world.body(A.name("progress")).data.counts?.[B.id()], undefined);
  assert.deepEqual(await B.finishDelete(await B.run()), { ok: true });
  await A.run();
  assert.deepEqual(left(world, filesOf(world, B.id())), []);
  assert.equal(world.body(A.name("settings")).data.fontSize.v, 22);
  assert.deepEqual(world.body(A.name("position")).data.v, { bookId: "exo", chapter: 4 });
  assert.deepEqual(world.body(A.name("progress")).data.counts[B.id()], { gen: [3] });
  assert.equal(world.body(A.name("progress")).data.cheered, 1);
});

// ── 91-95: the stage-4 items found and left before (PR #968 리뷰) ──────────────────────────────────────────────────────

test("91. a progress file read for unknown fields whose body is no JSON is logged FILE_UNREADABLE once a file and checksum, and its device is left out", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world });
  await A.run();
  // Merged while it was young and not asked for deletion.
  const ids = putDevice(world, OTHER, { at: "2026-12-14T00:00:00.000Z" });
  await A.run();
  assert.deepEqual(deletes(A), []);
  // The listing keeps the progress file's checksum as merged while its body turns into no JSON; then the device asks
  // for deletion, so the cleanup downloads the progress file to look for unknown fields.
  const progress = ids[3];
  world.freezeInList(progress);
  world.set(progress, "{not json");
  world.set(ids[4], wrapFor(OTHER, deviceData({ deleteRequested: true })));
  const unreadable = () => plain(logged(A, "FILE_UNREADABLE"));

  for (let i = 0; i < 2; i++) {
    const out = await A.run();
    assert.equal(out.type, "done");
    assert.ok(downloads(A).some((r) => r.id === progress), `${i}: 모르는 필드를 보려고 받는다`);
    assert.deepEqual(deletes(A), [], `${i}: 그 기기는 그 사이클에서 빠진다`);
  }
  assert.deepEqual(unreadable(), [{ kind: "ERROR", event: "FILE_UNREADABLE", reason: "progress", own: false, fileId: ".." + progress }],
    "파일과 체크섬마다 한 번 기록한다");
  assert.deepEqual(left(world, ids), ids);
});

test("92. CLEANUP_HELD for a changed target is logged once a state of its files in the second listing; the retry wait is set each time", async () => {
  const { world, A, B, bIds } = await requestedPair();
  // A file of B the first listing does not show and the second one does: B changed between the listings.
  const late = world.put(`dev-bookmarks-${B.id()}-delta.json`, wrapFor(B.id(), { items: {}, tombstones: {} }));
  const changed = () => logged(A, "CLEANUP_HELD").filter((e) => e.reason === "changed");
  const cycle = async () => {
    world.hideFromList(late);
    const hold = world.holdUpload(A.name("bookmarks"));
    const running = A.run();
    await arrives(hold, running);
    world.hideFromList(late, false);
    hold.release();
    assert.equal((await running).type, "done");
    assert.equal(lists(A), 2);
    assert.deepEqual(deletes(A), []);
  };

  await cycle();
  assert.equal(changed().length, 1);
  A.clock.now += 30 * 60e3;
  world.hideFromList(late);
  await A.run();
  assert.equal(lists(A), 1, "한 시간 안에는 다시 고르지 않는다");
  A.clock.now += 31 * 60e3;
  await cycle();
  assert.equal(changed().length, 1, "같은 상태는 다시 기록하지 않는다");
  A.clock.now += 30 * 60e3;
  world.hideFromList(late);
  await A.run();
  assert.equal(lists(A), 1, "기록하지 않아도 다시 하기 대기는 둔다");

  A.clock.now += 31 * 60e3;
  world.set(late, wrapFor(B.id(), { items: { more: bm("more", T0 + 9) }, tombstones: {} }));
  await cycle();
  assert.equal(changed().length, 2, "상태가 바뀌면 다시 기록한다");
  assert.deepEqual(left(world, bIds), bIds);
});

test("93. a target that needs an own file left unconfirmed this cycle is passed over: the next device is cleaned in the same cycle", { timeout: 10_000 }, async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world });
  await A.run();
  // Both asked for deletion; the one holding bookmarks is older, so pick chooses it first.
  const withMarks = putDevice(world, OTHER, { at: OLD, request: true, items: { m: bm("m", 1) } });
  const times = { modifiedTime: "2026-10-01T00:00:00.000Z" };
  const noMarks = [
    world.put(`dev-settings-${OTHER2}.json`, wrapFor(OTHER2, { theme: { v: "sepia", _u: 3 } }), times),
    world.put(`dev-device-${OTHER2}.json`, wrapFor(OTHER2, deviceData({ deleteRequested: true })), times),
  ];
  // This device's bookmarks file changed on Drive and cannot be downloaded: unconfirmed this cycle.
  const mine = idOf(world, A.name("bookmarks"));
  world.set(mine, { ...world.body(A.name("bookmarks")), extra: 1 });
  world.failDownload(mine, 503);

  const out = await A.run();
  assert.equal(out.type, "done");
  assert.deepEqual(out.pending, [A.name("bookmarks")]);
  assert.deepEqual([...deletedIds(A)].sort(), [...noMarks].sort(), "북마크 파일이 없는 기기를 같은 사이클에서 정리한다");
  assert.deepEqual(left(world, withMarks), withMarks, "확인하지 못한 자기 파일이 필요한 기기는 그대로 둔다");
  assert.equal(world.body(A.name("settings")).data.theme.v, "sepia");
  assert.deepEqual(logged(A, "CLEANUP_HELD"), [], "새 기록은 없다");

  world.failDownload(mine, null);
  await A.run();
  assert.deepEqual(left(world, withMarks), [], "자기 파일을 확인한 다음 사이클에 정리한다");
  assert.ok(world.body(A.name("bookmarks")).data.items.m);

  // sync.json needs every feature: with one own file unconfirmed it waits, and nothing is forced up for it.
  const legacyId = world.put("dev-sync.json", legacyDoc(), { modifiedTime: OLD });
  world.set(mine, { ...world.body(A.name("bookmarks")), extra: 2 });
  world.failDownload(mine, 503);
  const outLegacy = await A.run();
  assert.equal(outLegacy.type, "done");
  assert.deepEqual(deletes(A), [], "sync.json은 기다린다");
  assert.deepEqual(uploads(A), [], "그 때문에 자기 파일을 올리지 않는다");
  world.failDownload(mine, null);
  await A.run();
  assert.equal(world.files.has(legacyId), false, "다음 사이클에 지운다");
});

test("94. a second listing that fails sets the retry wait: within the hour nothing is forced up again, after it the target is cleaned", async () => {
  const { world, A, bIds } = await requestedPair();
  const hold = world.holdUpload(A.name("bookmarks"));
  const running = A.run();
  await arrives(hold, running);
  world.failList(500);
  hold.release();
  const out = await running;
  world.failList(null);
  assert.equal(out.type, "done");
  assert.deepEqual(uploadedNames(A).sort(), aFeatures(A).sort());
  assert.equal(lists(A), 2);
  assert.deepEqual(deletes(A), []);

  A.clock.now += 30 * 60e3;
  await A.run();
  assert.deepEqual(A.last.map((r) => r.kind), ["list"], "한 시간 안에는 자기 파일을 다시 올리지 않는다");
  assert.deepEqual(left(world, bIds), bIds);
  A.clock.now += 31 * 60e3;
  await A.run();
  assert.deepEqual(left(world, bIds), [], "한 시간 뒤 정리한다");
});

test("95. an own settings file a 2.3.20 build sent with _u null, its answer lost, is read as this device's write and written again with _u 0", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world });
  A.edit((d) => { d.settings.theme = { v: "dark", _u: T0 }; });
  await A.run();
  const name = A.name("settings");
  const id = idOf(world, name);
  // What 2.3.20 did after merging a damaged sync.json: the entry holds _u null, `sending` noted, the answer lost.
  A.edit((d) => { d.settings.theme = { v: "light", _u: null }; });
  const raw = { ...world.body(name).data, theme: { v: "light", _u: null } };
  world.set(id, wrapFor(A.id(), raw));
  const book = A.book();
  book.own[name].sending = A.store.dataHash(raw);
  A.localStorage._raw["bible-drive-files"] = JSON.stringify(book);
  const deviceId = A.id();

  const again = loadDevice({ world, shareWith: A });   // the update: a new page
  const out = await again.run();
  assert.equal(out.type, "done");
  assert.equal(out.rerun, false);
  assert.equal(again.id(), deviceId, "식별자를 바꾸지 않는다");
  assert.deepEqual(logged(again, "DEVICE_ID_RENEWED"), []);
  assert.deepEqual(plain(logged(again, "OWN_WRITE_FOUND")).map((e) => e.file), ["settings"]);
  assert.deepEqual(uploadedNames(again), [name], "숫자인 _u로 다시 올린다");
  assert.deepEqual(world.body(name).data.theme, { v: "light", _u: 0 });
  await again.run();
  assert.equal(uploads(again).length, 0);
});

// ── 96-111: the read log in the user-data DB (5단계 계획 작업 5, 해석 4-7, 11-13) ─────────────────────────────────────────
// After the listing the cycle reads the DB (readingLog.snapshot: the old field's entries the DB lacks go in, with the DB
// id), drops what it noted about the read-log files when the record names another DB id, puts the entries it received in
// the DB and merges only the rest of each doc. This device's read-log files are built from the DB's entries and those
// received, in memory. A cycle that cannot read the DB or put the entries notes no read-log file or sync.json, uploads
// no read-log file and cleans nothing; the other features sync as before. A page with no indexedDB works as stage 4.

/** A read at `day` of December 2026 (UTC seconds), as device.count writes it. @param {number} day @param {string} [book] */
const readOn = (day, book = "gen") => [Date.UTC(2026, 11, day) / 1000, book, day, 60];
/** The old field of a device's doc. */
const oldField = (dev) => dev.doc().reading?.log ?? [];
const yearFile = (dev, year = 2026) => dev.name("reading-log", year);
/** Counts `entry` on `dev` (count's arguments from the entry). */
const countRead = (dev, entry) => dev.count(entry[1], entry[2], entry[0], entry[3]);
/** Entries in the merge's order. */
const sorted = (entries) => [...entries].sort((a, b) => a[0] - b[0] || (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
const downloadedNames = (world, dev, ids) => downloads(dev).map((r) => ids.get(r.id) ?? world.files.get(r.id)?.name);

/** A run of `dev` whose put of the received entries is refused: the next commit fails once the download of `id` is held. */
async function runWithPutRefused(world, dev, id) {
  const hold = world.holdDownload(id);
  const running = dev.run();
  await arrives(hold, running);
  dev.db.failNextCommit();
  hold.release();
  return running;
}

test("96. a read moved to the DB goes up in its year file and the doc's old field gains nothing", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world });
  await A.run();
  const e = readOn(14);
  assert.equal(await countRead(A, e), true);
  assert.deepEqual(oldField(A), [], "DB로 옮긴 건은 옛 필드에서 뺐다");

  await A.run();
  assert.deepEqual(uploadedNames(A), [yearFile(A)]);
  assert.deepEqual(world.body(yearFile(A)).data, [e]);
  assert.deepEqual(oldField(A), [], "사이클이 옛 필드에 건을 더하지 않는다");
  await A.run();
  assert.deepEqual(A.last.map((r) => r.kind), ["list"]);
});

test("97. another device's reading-log entries go into the DB, not the doc, and nothing goes up for them alone", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world, name: "A" });
  const B = loadDevice({ world, name: "B" });
  const mine = readOn(1);
  await countRead(A, mine);
  await A.run();
  await B.run();
  await A.run();
  const theirs = readOn(2, "exo");
  await countRead(B, theirs);
  await B.run();

  await A.run();
  assert.deepEqual(downloads(A).map((r) => world.files.get(r.id)?.name), [yearFile(B)]);
  assert.deepEqual(await A.dbLog(), [mine, theirs]);
  assert.deepEqual(oldField(A), [], "받은 건은 옛 필드에 들어가지 않는다");
  assert.equal(uploads(A).length, 0, "다른 기기의 건을 합친 것만으로는 올리지 않는다");
  await A.run();
  assert.deepEqual(A.last.map((r) => r.kind), ["list"]);
});

test("98. a sync.json's reading.log goes into the DB, this device's year files go up, and the old field stays as it was", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world });
  const before5 = readOn(3);   // counted before the update: in the old field
  A.edit((d) => { d.reading = { log: [before5] }; });
  const late2025 = [Date.UTC(2025, 5, 1) / 1000, "exo", 1, 30];
  const fromOld = readOn(4, "lev");
  world.put("dev-sync.json", legacyDoc({ reading: { log: [late2025, fromOld] } }));

  await A.run();
  assert.deepEqual(await A.dbLog(), [late2025, before5, fromOld]);
  assert.deepEqual(oldField(A), [before5], "옛 필드는 그대로다");
  assert.deepEqual(world.body(yearFile(A, 2025)).data, [late2025]);
  assert.deepEqual(world.body(yearFile(A)).data, [before5, fromOld]);
  await A.run();
  assert.deepEqual(A.last.map((r) => r.kind), ["list"], "같은 sync.json은 다시 받지 않는다");
  assert.deepEqual(oldField(A), [before5]);
});

test("99. a put the DB refuses leaves the reading-log files and sync.json unnoted and the own reading-log files unsent, while bookmarks merge and go up; the next cycle reads those files again", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world, name: "A" });
  const B = loadDevice({ world, name: "B" });
  const mine = readOn(1);
  await countRead(A, mine);
  await A.run();
  await B.run();
  await A.run();
  const legacyRead = readOn(2, "lev");
  const legacyId = world.put("dev-sync.json", legacyDoc({ items: { old: bm("old", 5) }, reading: { log: [legacyRead] } }));
  const theirs = readOn(3, "exo");
  await countRead(B, theirs);
  addBookmark(B, "fromB", T0 + 1);
  await B.run();
  const bLog = idOf(world, yearFile(B));
  addBookmark(A, "mine", T0 + 2);
  const later = readOn(4, "num");
  await countRead(A, later);
  const ownBefore = world.body(yearFile(A)).data;

  const out = await runWithPutRefused(world, A, bLog);
  assert.equal(out.type, "done");
  assert.deepEqual(out.pending, [yearFile(A)], "자기 기록 파일은 확인하지 못한 파일이다");
  assert.equal(out.legacyUnmerged, true);
  assert.deepEqual(uploadedNames(A), [A.name("bookmarks")], "북마크만 올린다");
  assert.deepEqual(Object.keys(world.body(A.name("bookmarks")).data.items).sort(), ["fromB", "mine", "old"]);
  assert.deepEqual(world.body(yearFile(A)).data, ownBefore, "자기 기록 파일은 그대로다");
  assert.deepEqual(await A.dbLog(), [mine, later], "넣지 못한 건은 DB에 없다");
  assert.deepEqual(oldField(A), [], "받은 건을 옛 필드에 넣지 않는다");
  const book = A.book();
  assert.notEqual(book.others[bLog]?.md5, world.files.get(bLog).md5, "다른 기기의 기록 파일은 체크섬을 적지 않는다");
  assert.equal(book.others[legacyId], undefined, "sync.json은 체크섬을 적지 않는다");
  assert.ok(book.others[idOf(world, B.name("bookmarks"))], "북마크 파일은 적는다");
  assert.deepEqual(plain(logged(A, "LOG_DB_FAIL")), [{ kind: "ERROR", event: "LOG_DB_FAIL", at: "put", reason: "QuotaExceededError" }]);

  await A.run();
  assert.deepEqual(downloads(A).map((r) => r.id).sort(), [bLog, legacyId].sort(), "그 파일들을 다시 받는다");
  assert.deepEqual(await A.dbLog(), [mine, legacyRead, theirs, later]);
  assert.deepEqual(uploadedNames(A), [yearFile(A)]);
  assert.deepEqual(world.body(yearFile(A)).data, [mine, legacyRead, theirs, later]);
  assert.equal(logged(A, "LOG_DB_FAIL").length, 1);
  await A.run();
  assert.deepEqual(A.last.map((r) => r.kind), ["list"]);

  // Logged again once a cycle has put what it received.
  await countRead(B, readOn(5, "deu"));
  await B.run();
  await runWithPutRefused(world, A, bLog);
  assert.equal(logged(A, "LOG_DB_FAIL").length, 2);
});

test("100. with the DB emptied, the own and other reading-log files and sync.json are read again before any upload, and the own file keeps every entry", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world, name: "A" });
  const B = loadDevice({ world, name: "B" });
  const mine = readOn(1), theirs = readOn(2, "exo"), legacyRead = readOn(3, "lev");
  const legacyId = world.put("dev-sync.json", legacyDoc({ items: { old: bm("old", 5) }, reading: { log: [legacyRead] } }));
  await countRead(A, mine);
  await countRead(B, theirs);
  await A.run();
  await B.run();
  await A.run();
  const dbIdBefore = A.book().logDbId;
  assert.equal(typeof dbIdBefore, "string");

  A.db.reset();   // IndexedDB cleared alone
  const after = readOn(5, "num");
  await countRead(A, after);   // counted before the next cycle: the emptied DB is not empty any more
  const out = await A.run();
  assert.equal(out.type, "done");
  const ownLog = idOf(world, yearFile(A));
  assert.deepEqual(downloads(A).map((r) => r.id).sort(), [ownLog, idOf(world, yearFile(B)), legacyId].sort(),
    "기록 파일(자기 것 포함)과 sync.json만 다시 받는다");
  const firstUpload = A.last.findIndex(isUpload);
  assert.ok(firstUpload > Math.max(...downloads(A).map((r) => A.last.indexOf(r))), "모두 받은 뒤에 올린다");
  assert.deepEqual(world.body(yearFile(A)).data, [mine, theirs, legacyRead, after], "자기 기록 파일에 모든 건이 있다");
  assert.deepEqual(await A.dbLog(), [mine, theirs, legacyRead, after]);
  assert.deepEqual(plain(logged(A, "LOG_DB_RESET")).map((e) => e.event), ["LOG_DB_RESET"]);
  assert.notEqual(A.book().logDbId, dbIdBefore);
  assertLogClean(A, [A.id(), B.id(), dbIdBefore, A.book().logDbId]);
  await A.run();
  assert.deepEqual(A.last.map((r) => r.kind), ["list"]);

  // Emptied again, and the put of what the cycle read refused: the own file read is not taken as noted, so the next
  // cycle reads it again rather than write the emptied DB over it.
  A.db.reset();
  const refused = await runWithPutRefused(world, A, ownLog);
  assert.deepEqual(refused.pending.sort(), [yearFile(A)]);
  assert.equal(A.book().own[yearFile(A)], undefined, "받았지만 넣지 못한 자기 파일은 적지 않는다");
  assert.equal(uploads(A).length, 0);
  await A.run();
  assert.ok(downloads(A).some((r) => r.id === ownLog), "자기 기록 파일을 다시 받는다");
  assert.deepEqual(world.body(yearFile(A)).data, [mine, theirs, legacyRead, after], "자기 기록 파일의 건을 잃지 않는다");
});

test("101. a record with no logDbId (an earlier build's v 1) reads the reading-log files and sync.json again once, and no other feature's file", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world, name: "A" });
  const B = loadDevice({ world, name: "B" });
  const legacyId = world.put("dev-sync.json", legacyDoc({ items: { old: bm("old", 5) }, reading: { log: [readOn(3)] } }));
  await countRead(A, readOn(1));
  await countRead(B, readOn(2));
  addBookmark(B, "fromB", T0);
  await A.run();
  await B.run();
  await A.run();
  const book = A.book();
  book.v = 1;
  delete book.logDbId;
  A.localStorage._raw["bible-drive-files"] = JSON.stringify(book);

  const again = loadDevice({ world, shareWith: A });   // the update: a new page
  await again.run();
  assert.deepEqual(downloads(again).map((r) => r.id).sort(), [idOf(world, yearFile(A)), idOf(world, yearFile(B)), legacyId].sort());
  assert.deepEqual(uploadedNames(again), [yearFile(A)], "자기 기록 파일을 한 번 다시 올린다");
  assert.equal(again.book().v, 2);
  assert.equal(typeof again.book().logDbId, "string");
  await again.run();
  assert.deepEqual(again.last.map((r) => r.kind), ["list"], "한 번만 다시 받는다");
});

test("102. an own reading-log file another tab or a restored device wrote is read and merged before the upload, never written over", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world });
  const e1 = readOn(2);
  await countRead(A, e1);
  await A.run();
  const name = yearFile(A);
  const id = idOf(world, name);

  // An earlier build's tab on this device wrote the year file from its old field (e0 only) and its v 1 record.
  const e0 = readOn(1, "exo");
  world.set(id, wrapFor(A.id(), [e0]));
  const f = world.files.get(id);
  const book = A.book();
  book.v = 1;
  delete book.logDbId;
  book.own[name] = { id, version: String(f.version), md5: f.md5, sent: A.store.dataHash([e0]) };
  book.base[name] = A.store.dataHash([e0]);
  A.localStorage._raw["bible-drive-files"] = JSON.stringify(book);
  const again = loadDevice({ world, shareWith: A });
  await again.run();
  const got = again.last.findIndex((r) => r.kind === "download" && r.id === id);
  const sent = again.last.findIndex((r) => isUpload(r) && r.name === name);
  assert.ok(got >= 0 && got < sent, "올리기 전에 받는다");
  assert.deepEqual(world.body(name).data, [e0, e1], "받은 파일의 건과 DB의 건을 합쳐 올린다");
  assert.deepEqual(await again.dbLog(), [e0, e1]);

  // A device restored from a backup taken now (its own DB, empty), while the original goes on and writes the file.
  const copy = loadDevice({ world, name: "copy", storage: { ...A.localStorage._raw } });
  const e2 = readOn(3, "lev");
  await countRead(again, e2);
  await again.run();
  const e3 = readOn(4, "num");
  await countRead(copy, e3);
  for (let i = 0; i < 3; i++) await copy.run();
  for (let i = 0; i < 2; i++) await again.run();
  const d = onDrive(world);
  for (const e of [e0, e1, e2, e3]) assert.ok(d.reads.has(JSON.stringify(e)), `드라이브에 ${JSON.stringify(e)}가 있다`);
  assert.deepEqual(sorted(await copy.dbLog()), [e0, e1, e2, e3]);
});

test("103. a cycle whose DB cannot be opened syncs bookmarks, merges sync.json's bookmarks without noting it, downloads and uploads no reading-log file, cleans nothing, and leaves pending", async () => {
  const { world, A, bIds } = await agedPair();
  const legacyId = world.put("dev-sync.json", legacyDoc({ items: { legacyMark: bm("legacyMark", T0 + 5) }, reading: { log: [readOn(9)] } }));
  const otherLog = world.put(`dev-reading-log-${OTHER}-2026.json`, wrapFor(OTHER, [readOn(8, "exo")]));
  addBookmark(A, "mine", T0 + 6);
  // This device's write of its year file whose answer was lost (another tab's): with no DB it is not read either.
  const ownLog = idOf(world, yearFile(A));
  const lost = [READ, readOn(7, "num")];
  world.set(ownLog, wrapFor(A.id(), lost));
  const book = A.book();
  book.own[yearFile(A)].sending = A.store.dataHash(lost);
  A.localStorage._raw["bible-drive-files"] = JSON.stringify(book);
  const ownLogBefore = world.body(yearFile(A)).data;

  A.db.failOpens();
  const out = await A.run();
  assert.equal(out.type, "done");
  // The name noted (2026) and this year's on A's clock, 91 days on (2027).
  assert.deepEqual(out.pending.sort(), [yearFile(A), yearFile(A, 2027)].sort());
  assert.equal(out.legacyUnmerged, true);
  assert.deepEqual(downloads(A).map((r) => r.id), [legacyId], "sync.json만 받는다");
  assert.ok(A.doc().bookmarks.items.legacyMark, "sync.json의 북마크를 합친다");
  assert.deepEqual(oldField(A), [], "sync.json의 건을 옛 필드에 넣지 않는다");
  assert.equal(A.book().others[legacyId], undefined, "sync.json의 체크섬을 적지 않는다");
  assert.equal(A.book().others[otherLog], undefined);
  assert.deepEqual(uploadedNames(A), [A.name("bookmarks")]);
  assert.deepEqual(Object.keys(world.body(A.name("bookmarks")).data.items).sort(), ["fromA", "fromB", "legacyMark", "mine"]);
  assert.deepEqual(world.body(yearFile(A)).data, ownLogBefore);
  assert.deepEqual(deletes(A), [], "정리하지 않는다");
  assert.deepEqual(left(world, bIds), bIds);
  assert.deepEqual(plain(logged(A, "LOG_DB_FAIL")), [{ kind: "ERROR", event: "LOG_DB_FAIL", at: "snapshot", reason: "UnknownError" }]);

  await A.run();
  assert.equal(logged(A, "LOG_DB_FAIL").length, 1, "성공할 때까지 한 번 남긴다");
  assert.deepEqual(deletes(A), []);

  A.db.failOpens(false);
  const next = await A.run();
  assert.deepEqual(next.pending, []);
  assert.deepEqual(downloads(A).map((r) => r.id).slice(0, 3).sort(), [ownLog, legacyId, otherLog].sort(), "DB를 읽은 사이클이 다시 받는다");
  assert.deepEqual(plain(logged(A, "OWN_WRITE_FOUND")).map((e) => e.file), ["reading-log"]);
  assert.deepEqual(world.body(yearFile(A)).data, sorted([READ, readOn(7, "num"), readOn(8, "exo"), readOn(9)]));
  assert.deepEqual(left(world, bIds), [], "DB를 읽은 사이클이 정리한다");
});

test("104. a reading-log file gone while the DB could not be opened makes this device's year files go up in the next cycle that reads the DB", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world, name: "A" });
  const B = loadDevice({ world, name: "B" });
  await countRead(A, readOn(1));
  await countRead(B, readOn(2));
  await A.run();
  await B.run();
  await A.run();

  A.db.failOpens();
  world.remove(idOf(world, yearFile(B)));
  await A.run();
  assert.equal(logged(A, "FILE_GONE").length, 1);
  assert.equal(uploads(A).length, 0, "DB를 읽지 못한 사이클은 기록 파일을 올리지 않는다");
  await A.run();
  assert.equal(uploads(A).length, 0);

  A.db.failOpens(false);
  await A.run();
  assert.deepEqual(uploadedNames(A), [yearFile(A)], "DB를 읽은 사이클이 올린다");
  await A.run();
  assert.equal(uploads(A).length, 0);
});

test("105. a read counted while the cycle awaits a download is not taken as merged and goes up in the next cycle", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world, name: "A" });
  const B = loadDevice({ world, name: "B" });
  const e1 = readOn(1), e2 = readOn(2, "exo"), e3 = readOn(3, "lev");
  await countRead(A, e1);
  await A.run();
  await B.run();
  await A.run();
  await countRead(B, e2);
  await B.run();

  const hold = world.holdDownload(idOf(world, yearFile(B)));
  const running = A.run();
  await arrives(hold, running);
  assert.equal(await countRead(A, e3), true);
  hold.release();
  assert.equal((await running).type, "done");
  assert.equal(uploads(A).length, 0, "다른 기기의 건만 합쳤다");
  assert.deepEqual(await A.dbLog(), [e1, e2, e3]);

  await A.run();
  assert.deepEqual(uploadedNames(A), [yearFile(A)], "사이클 도중에 센 건은 다음 사이클에 올라간다");
  assert.deepEqual(world.body(yearFile(A)).data, [e1, e2, e3]);
});

test("106. two tabs: a read one tab moves during the other's cycle reaches Drive next cycle, and an entry both put is kept once", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world, name: "A" });
  const tab = loadDevice({ world, shareWith: A });
  const B = loadDevice({ world, name: "B" });
  const e1 = readOn(1), e2 = readOn(2, "exo"), e3 = readOn(3, "lev");
  await countRead(A, e1);
  await A.run();
  await B.run();
  await A.run();
  await countRead(B, e2);
  await B.run();

  const hold = world.holdDownload(idOf(world, yearFile(B)));
  const running = A.run();
  await arrives(hold, running);
  assert.equal(await countRead(tab, e3), true);
  assert.equal(await countRead(tab, e2), true, "다른 탭이 같은 건을 넣는다");
  hold.release();
  assert.equal((await running).type, "done");
  assert.deepEqual(await A.dbLog(), [e1, e2, e3], "두 탭이 넣은 같은 건은 하나다");

  await tab.run();
  assert.deepEqual(uploadedNames(tab), [yearFile(A)]);
  assert.deepEqual(world.body(yearFile(A)).data, [e1, e2, e3]);
  await A.run();
  assert.deepEqual(A.last.map((r) => r.kind), ["list"]);
});

test("107. an aged device's reading-log entries go into the DB and this device's year files go up from it before its files are deleted; with the DB unreadable or the put refused nothing is deleted", async () => {
  {
    const { world, A, bIds } = await agedPair();
    const out = await A.run();
    assert.equal(out.type, "done");
    assert.deepEqual(left(world, bIds), []);
    assert.ok((await A.dbLog()).some((e) => JSON.stringify(e) === JSON.stringify(READ)), "그 기기의 건이 DB에 있다");
    assert.deepEqual(oldField(A), []);
    assert.deepEqual(world.body(yearFile(A)).data, [READ], "DB로 만든 자기 기록 파일을 지우기 전에 올렸다");
    const sent = A.last.findIndex((r) => isUpload(r) && r.name === yearFile(A));
    const deleted = A.last.findIndex((r) => r.kind === "delete");
    assert.ok(sent >= 0 && sent < deleted);
  }
  {
    const { world, A, bIds } = await agedPair();
    A.db.failOpens();
    const out = await A.run();
    assert.equal(out.type, "done");
    assert.deepEqual(deletes(A), [], "DB를 읽지 못한 사이클은 지우지 않는다");
    assert.deepEqual(left(world, bIds), bIds);
  }
  {
    const { world, A, bIds } = await agedPair();
    const otherLog = world.put(`dev-reading-log-${OTHER}-2026.json`, wrapFor(OTHER, [readOn(8, "exo")]));
    const out = await runWithPutRefused(world, A, otherLog);
    assert.equal(out.type, "done");
    assert.deepEqual(deletes(A), [], "받은 건을 넣지 못한 사이클은 지우지 않는다");
    assert.deepEqual(left(world, bIds), bIds);
  }
});

test("108. 「파일도 삭제」 after a cycle whose DB cannot be opened is unconfirmed", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world });
  await countRead(A, readOn(1));
  await A.run();
  const before = world.names();

  A.db.failOpens();
  const done = await A.run();
  assert.deepEqual(done.pending, [yearFile(A)]);
  assert.deepEqual(await A.finishDelete(done), { ok: false, reason: "pending" });
  assert.deepEqual(A.last, []);
  assert.deepEqual(world.names(), before);

  A.db.failOpens(false);
  const again = await A.run();
  assert.deepEqual(await A.finishDelete(again), { ok: true });
  assert.deepEqual(world.names(), []);

  // A page whose reading-log.js did not load reads no DB either.
  const world2 = makeDriveWorld();
  const C = loadDevice({ world: world2, name: "C" });
  await countRead(C, readOn(1));
  await C.run();
  C.ctx.readingLog = undefined;
  const missing = await C.run();
  assert.deepEqual(missing.pending, [yearFile(C)]);
  assert.deepEqual(await C.finishDelete(missing), { ok: false, reason: "pending" });
  assert.deepEqual(plain(logged(C, "LOG_DB_FAIL")), [{ kind: "ERROR", event: "LOG_DB_FAIL", at: "snapshot", reason: "NoModule" }]);
});

test("109. with another account the DB's entries go up into that account's files", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world });
  const e1 = readOn(1), e2 = readOn(2, "exo");
  await countRead(A, e1);
  await A.run();
  const B = loadDevice({ world, name: "B" });
  await countRead(B, e2);
  await B.run();
  await A.run();

  const world2 = makeDriveWorld();   // another account's appDataFolder
  const other = loadDevice({ world: world2, shareWith: A });
  const out = await other.run({ account: "b".repeat(32) });
  assert.equal(out.type, "done");
  assert.deepEqual(world2.body(other.name("reading-log", 2026)).data, [e1, e2], "앞 계정에서 받은 건도 함께 올라간다");
  assert.deepEqual(logged(other, "LOG_DB_RESET"), [], "적어 둔 것이 없는 새 기록은 버릴 것이 없다");
});

test("110. a receive-only cycle puts the entries it reads into the DB and keeps the page token only when the DB was read", async () => {
  const { world, A, B } = await pairWithToken();
  const e1 = readOn(1, "exo");
  await countRead(B, e1);
  await B.run();
  const taken = world.pageToken(world.changes.length);
  const out = await A.run({ pull: true });
  assert.deepEqual(out.pending, []);
  assert.deepEqual(await A.dbLog(), [e1]);
  assert.deepEqual(oldField(A), []);
  assert.deepEqual(tokenOf(A), { token: taken, relist: true });

  const e2 = readOn(2, "lev");
  await countRead(B, e2);
  await B.run();
  A.db.failOpens();
  const failed = await A.run({ pull: true });
  assert.equal(failed.type, "done");
  assert.deepEqual(failed.pending, [yearFile(A)]);
  assert.equal(A.changes.token, null, "DB를 읽지 못한 받기는 페이지 토큰을 남기지 않는다");
  assert.equal(downloads(A).length, 0);

  A.db.failOpens(false);
  await A.run({ pull: true });
  assert.ok(kinds(A).includes("list"), "다음 받기는 목록을 받는다");
  assert.deepEqual(downloads(A).map((r) => r.id), [idOf(world, yearFile(B))]);
  assert.deepEqual(await A.dbLog(), [e1, e2]);
  assert.notEqual(A.changes.token, null);
});

test("111. a page with no indexedDB keeps the log in the old field and builds the reading-log files from it, as stage 4 does", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world, name: "A", db: null });
  const B = loadDevice({ world, name: "B" });
  const e1 = readOn(1);
  assert.equal(await countRead(A, e1), false, "DB가 없으면 옮기지 않는다");
  assert.deepEqual(oldField(A), [e1]);
  await A.run();
  assert.deepEqual(world.body(yearFile(A)).data, [e1]);
  await B.run();
  const e2 = readOn(2, "exo");
  await countRead(B, e2);
  await B.run();

  await A.run();
  assert.deepEqual(oldField(A), [e1, e2], "받은 건을 옛 필드에 합친다");
  assert.equal(uploads(A).length, 0);
  assert.deepEqual(logged(A, "LOG_DB_FAIL"), []);
  assert.deepEqual(logged(A, "LOG_DB_RESET"), []);
  const e3 = readOn(3, "lev");
  await countRead(A, e3);
  await A.run();
  assert.deepEqual(world.body(yearFile(A)).data, [e1, e2, e3]);
});

// ── The profile (ADR-094 §6) ─────────────────────────────────────────────────
// 앱 안의 이름과 사진은 기기마다의 프로필 파일로 오간다. 정한 적 없는 기기는 그 파일을 쓰지 않는다.

const PHOTO = "data:image/jpeg;base64,QUFBQQ==";
const setProfile = (dev, key, v, u) => dev.edit((d) => { d.profile = { ...(d.profile ?? {}), [key]: { v, _u: u } }; });

test("P1. a profile set on one device goes up in its profile file; another device takes it into its own file once", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world, name: "A" });
  const B = loadDevice({ world, name: "B" });
  await A.run();
  await B.run();
  assert.equal(world.byName(A.name("profile")).length, 0, "정한 적 없으면 프로필 파일이 없다");

  setProfile(A, "name", "요셉", T0 + 1000);
  await A.run();
  assert.deepEqual(uploadedNames(A), [A.name("profile")]);
  assert.deepEqual(world.body(A.name("profile")).data, { name: { v: "요셉", _u: T0 + 1000 } });

  await B.run();
  assert.deepEqual(B.doc().profile, { name: { v: "요셉", _u: T0 + 1000 } });
  // A feature with no own file goes up once (ADR-081 §3): each device's file holds the whole profile it knows.
  assert.deepEqual(uploadedNames(B), [B.name("profile")]);
  assert.deepEqual(world.body(B.name("profile")).data, { name: { v: "요셉", _u: T0 + 1000 } });

  setProfile(A, "name", "마리아", T0 + 2000);
  await A.run();
  await B.run();
  assert.equal(B.doc().profile.name.v, "마리아");
  assert.equal(uploads(B).length, 0, "그 뒤로는 받은 프로필만으로는 올리지 않는다");
});

test("P2. two devices change the profile before they sync: each entry's later change stays on both, in any order", async () => {
  for (const order of [["A", "B"], ["B", "A"]]) {
    const world = makeDriveWorld();
    const devs = { A: loadDevice({ world, name: "A" }), B: loadDevice({ world, name: "B" }) };
    const { A, B } = devs;
    await A.run();
    await B.run();
    setProfile(A, "name", "요셉", T0 + 100);
    setProfile(A, "photo", PHOTO, T0 + 300);
    setProfile(B, "name", "마리아", T0 + 200);
    setProfile(B, "photo", null, T0 + 250);
    for (const n of [...order, ...order]) assert.equal((await devs[n].run()).type, "done");
    const want = { name: { v: "마리아", _u: T0 + 200 }, photo: { v: PHOTO, _u: T0 + 300 } };
    assert.deepEqual(A.doc().profile, want, order.join());
    assert.deepEqual(B.doc().profile, want, order.join());
    for (const dev of [A, B]) {
      await dev.run();
      assert.equal(uploads(dev).length, 0, "맞춘 뒤에는 올리기가 없다");
    }
  }
});

test("P3. an aged device's profile is taken into this device's profile file before its files are deleted", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world, name: "A" });
  const B = loadDevice({ world, name: "B" });
  setProfile(B, "name", "요셉", T0);
  await A.run();
  await B.run();
  await A.run();
  const bIds = filesOf(world, B.id());
  world.advance(91 * DAY);
  A.clock.now += 91 * DAY;
  await A.run();
  await A.run();
  assert.deepEqual(left(world, bIds), [], "B의 파일을 모두 지웠다");
  assert.deepEqual(world.body(A.name("profile")).data, { name: { v: "요셉", _u: T0 } }, "B의 프로필이 A의 파일에 있다");
});

test("P4. a profile file of a wrong shape is skipped; the device's other files still merge", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world, name: "A" });
  putDevice(world, OTHER, { items: { fromOther: bm("fromOther", 5) } });
  world.put(`dev-profile-${OTHER}.json`, wrapFor(OTHER, { name: { v: 42, _u: 1 } }));
  assert.equal((await A.run()).type, "done");
  assert.ok(A.doc().bookmarks.items.fromOther);
  assert.equal(Object.hasOwn(A.doc(), "profile"), false);
  assert.equal(logged(A, "FILE_SKIPPED").length, 1);
});

// ── The place of 「해 질 때 저녁기도」 (ADR-112 §3) ───────────────────────────

const SEOUL = { lat: 37.6, lon: 127, zone: "Asia/Seoul" };
const setPlace = (dev, v, u) => dev.edit((d) => { d.settings.sunsetPlace = { v, _u: u }; });
const placeOnDrive = (world) => world.names().filter((n) => world.files.get(idOf(world, n)).text.includes("Asia/Seoul"));

/** A turned the setting on, and B, which has it from A, sent its own settings file since. */
async function pairWithPlace() {
  const world = makeDriveWorld();
  const A = loadDevice({ world, name: "A" });
  const B = loadDevice({ world, name: "B" });
  await A.run();
  await B.run();
  setPlace(A, SEOUL, T0 + 1000);
  await A.run();
  await B.run();
  assert.deepEqual(plain(B.doc().settings.sunsetPlace.v), SEOUL);
  B.edit((d) => { d.settings.theme = { v: "dark", _u: T0 + 2000 }; });
  await B.run();
  assert.deepEqual(placeOnDrive(world), [A.name("settings"), B.name("settings")].sort());
  return { world, A, B };
}

test("S1. turning the place off on one device takes it out of every device's settings file", async () => {
  const { world, A, B } = await pairWithPlace();
  setPlace(A, false, T0 + 3000);
  await A.run();
  assert.deepEqual(placeOnDrive(world), [B.name("settings")], "B의 파일에는 아직 남아 있다");
  await B.run();
  assert.deepEqual(uploadedNames(B), [B.name("settings")], "끈 것을 받은 기기는 자기 설정 파일을 다시 올린다");
  assert.deepEqual(placeOnDrive(world), []);
  await B.run();
  await A.run();
  await A.run();
  assert.equal(uploads(A).length + uploads(B).length, 0, "한 번만 올린다");
});

test("S2. a receive-only cycle that takes the off uploads nothing, and the next full cycle does", async () => {
  const { world, A, B } = await pairWithPlace();
  setPlace(A, false, T0 + 3000);
  await A.run();
  await B.run({ pull: true });
  assert.equal(B.doc().settings.sunsetPlace.v, false);
  assert.equal(uploads(B).length, 0);
  await B.run();
  assert.deepEqual(uploadedNames(B), [B.name("settings")]);
  assert.deepEqual(placeOnDrive(world), []);
});

test("S4. a device whose earlier build merged the off without sending its file sends it once after the update", async () => {
  const { world, A, B } = await pairWithPlace();
  setPlace(A, false, T0 + 3000);
  await A.run();
  // 2.4.x가 끈 것을 합친 뒤의 상태: 문서는 끔이고, 파일 기록에는 강제로 올릴 것도 끈 뒤에 올렸다는 표시도 없다
  await B.run({ pull: true });
  assert.deepEqual(placeOnDrive(world), [B.name("settings")]);
  await B.run();
  assert.deepEqual(uploadedNames(B), [B.name("settings")]);
  assert.deepEqual(placeOnDrive(world), []);
  await B.run();
  assert.equal(uploads(B).length, 0, "한 번만 올린다");
});

test("S3. a new place or another setting from another device uploads nothing here", async () => {
  const { A, B } = await pairWithPlace();
  setPlace(A, { lat: 33.5, lon: 126.5, zone: "Asia/Seoul" }, T0 + 3000);
  await A.run();
  await B.run();
  assert.equal(B.doc().settings.sunsetPlace.v.lat, 33.5);
  assert.equal(uploads(B).length, 0);
});

test("S5. a sort order the full storage kept out of the document is not undone by the next merge", async () => {
  const world = makeDriveWorld();
  const A = loadDevice({ world, name: "A" });
  const B = loadDevice({ world, name: "B" });
  const store = A.ctx.syncStoreV2, ls = A.ctx.localStorage;
  const choose = (v) => { ls.setItem("bible-bookmark-sort", v); store.saveSetting("bookmarkSort", v); };
  choose("title");
  await A.run();
  A.refuse("bible-bookmarks-v2");
  choose("modified");
  A.allow("bible-bookmarks-v2");   // 북마크를 지워 공간이 생겼다
  addBookmark(B, "b1", T0);
  await B.run();
  await A.run();
  assert.ok(A.doc().bookmarks.items.b1);
  assert.equal(ls.getItem("bible-bookmark-sort"), "modified");
  assert.equal(A.doc().settings.bookmarkSort.v, "modified");
  assert.equal(world.body(A.name("settings")).data.bookmarkSort.v, "modified");
});
