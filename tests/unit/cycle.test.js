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

/** The synced part of a doc (a folder's expand state is this device's alone). */
function synced(doc) {
  const items = {};
  for (const [id, item] of Object.entries(doc.bookmarks.items)) {
    const { expanded: _expanded, ...rest } = item;
    items[id] = rest;
  }
  return stable({ items, tombstones: doc.bookmarks.tombstones, settings: doc.settings, lastRead: doc.lastRead, reading: doc.reading ?? null });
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
  assert.equal(doc.reading.log.length, 2);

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
  assert.deepEqual(again.doc().reading.log, reads, "빠진 건이 자기 파일에서 돌아온다");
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

  await A.run();
  assert.equal(A.doc().bookmarks.items.gone, undefined);
  assert.equal(A.doc().bookmarks.tombstones.gone, 20);
  assert.ok(A.last.every((r) => ![device, marks].includes(r.id) || r.kind === "download"), "그 기기의 파일은 읽기만 한다");
  assert.ok(!downloads(A).some((r) => r.id === device), "기기 정보 파일은 받지 않는다");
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
// only when it merged and saved everything it read. The pull after a listing lists once more, the change list empty or
// not (`relist`): a write made just before the start page token may not be in that listing yet. The device's holder
// (`changes`) is page memory, as in the state machine. It also notes the file record's generation (`gen`) and when the
// pull listed (`listedAt`): a record dropped or replaced since, or ten minutes without a listing, makes the pull list.

const kinds = (dev) => dev.last.map((r) => r.kind);
/** The page token and the relist flag a device holds (its holder also notes the record's generation and when it listed). */
const tokenOf = (dev) => ({ token: dev.changes.token, relist: dev.changes.relist });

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
  await A.run({ pull: true });
  assert.deepEqual(kinds(A), ["changes", "list"], "목록을 받은 다음 받기는 바뀐 것이 없어도 목록을 한 번 더 받는다");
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
  await A.run({ pull: true });
  assert.deepEqual(kinds(A), ["changes", "list", "download"]);
  assert.ok(A.doc().bookmarks.items.z, "놓치지 않는다");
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

test("56. an own settings file an earlier build uploaded malformed is rewritten; with the record reset it is still skipped and stays", async () => {
  const skipTailUntilTest81 = true;
  const world = makeDriveWorld();
  const A = loadDevice({ world, name: "A" });
  A.edit((d) => { d.settings.theme = { v: "dark" }; });
  await A.run();
  // What an earlier build wrote and noted: the entry without _u, its checksum and its data hash as the base.
  const name = A.name("settings");
  const id = idOf(world, name);
  const malformed = { ...world.body(name).data, theme: { v: "dark" } };
  world.set(id, wrapFor(A.id(), malformed));
  const book = A.book();
  book.own[name] = { ...book.own[name], md5: world.files.get(id).md5, version: String(world.files.get(id).version), sent: A.store.dataHash(malformed) };
  book.base[name] = A.store.dataHash(malformed);
  A.localStorage._raw["bible-drive-files"] = JSON.stringify(book);

  await A.run();
  assert.deepEqual(uploadedNames(A), [name], "데이터 해시가 기준 해시와 달라 다시 올린다");
  assert.deepEqual(world.body(name).data.theme, { v: "dark", _u: 0 });

  // The tail below held until 4단계: with the record reset the own file was read first, and a malformed one was skipped,
  // so it stayed unconfirmed and was not written over (sync.md 「남은 일」). Since 4단계 계획 해석 19 unwrap reads it with
  // _u 0 and the file is confirmed and rewritten; 작업 4's test 81 replaces this tail. Skipped until then.
  if (skipTailUntilTest81) return;
  world.set(id, wrapFor(A.id(), malformed));
  delete A.localStorage._raw["bible-drive-files"];
  const again = loadDevice({ world, shareWith: A });
  const out = await again.run();
  assert.equal(out.type, "done");
  assert.ok(out.pending.includes(name), "확인하지 못한 자기 파일로 남는다");
  assert.ok(!uploadedNames(again).includes(name));
});
