// ── js/idb.js unit tests ─────────────────────────────────────────────────────
// Run with: node --test tests/unit/idb.test.js
//
// The IndexedDB plumbing every IndexedDB module uses (ADR-015 D3, known-issues
// §114). indexedDB.open is scripted here: each test decides whether the open
// upgrades, succeeds or fails, and counts close() on the handles it gave out.
// Store operations are covered by the modules' own tests (refresh-store,
// audio-cache, manifest-sync), which run idb.js in front of the module.

import test from "node:test";
import assert from "node:assert";
import vm from "node:vm";
import { IDB_SOURCE } from "./harness.js";

/**
 * @param {{ existingVersion?: number, fail?: Error | null }} [opts]
 */
function makeIndexedDB({ existingVersion = 0, fail = null } = {}) {
  /** @type {any[]} */
  const handles = [];
  const indexedDB = {
    /** @param {string} name @param {number} version */
    open(name, version) {
      /** @type {any} */
      const req = { result: null, error: null, onsuccess: null, onerror: null, onupgradeneeded: null };
      queueMicrotask(() => {
        if (fail) {
          req.error = fail;
          req.onerror?.({ target: req });
          return;
        }
        const db = {
          name, version, closed: 0, onversionchange: null,
          close() { this.closed++; },
        };
        handles.push(db);
        req.result = db;
        if (existingVersion < version) req.onupgradeneeded?.({ oldVersion: existingVersion, newVersion: version, target: req });
        req.onsuccess?.({ target: req });
      });
      return req;
    },
  };
  return { indexedDB, handles };
}

/** @param {{ existingVersion?: number, fail?: Error | null }} [opts] */
function load(opts) {
  const { indexedDB, handles } = makeIndexedDB(opts);
  const ctx = { indexedDB, Promise, queueMicrotask };
  vm.createContext(ctx);
  vm.runInContext(IDB_SOURCE, ctx, { filename: "idb.js" });
  return { idb: /** @type {any} */ (ctx).bibleIdb, handles };
}

/** A spec that records each upgrade call. */
function spec(version = 1) {
  /** @type {number[]} */
  const upgrades = [];
  return {
    upgrades,
    spec: { name: "bible-test", version, upgrade: (/** @type {any} */ _db, /** @type {number} */ oldVersion) => { upgrades.push(oldVersion); } },
  };
}

// ── open ─────────────────────────────────────────────────────────────────────

test("open: 새 DB는 이전 버전 0으로 upgrade를 실행한다", async () => {
  const { idb } = load();
  const s = spec(1);
  const db = await idb.open(s.spec);
  assert.equal(db.name, "bible-test");
  assert.deepEqual(s.upgrades, [0]);
});

test("open: 버전이 오르면 이전 버전으로 upgrade를 실행하고, 같으면 실행하지 않는다", async () => {
  const bumped = spec(3);
  await load({ existingVersion: 2 }).idb.open(bumped.spec);
  assert.deepEqual(bumped.upgrades, [2]);

  const same = spec(2);
  await load({ existingVersion: 2 }).idb.open(same.spec);
  assert.deepEqual(same.upgrades, []);
});

test("open: 다른 탭이나 서비스 워커가 버전을 올리면 연결을 닫는다", async () => {
  const { idb } = load();
  const db = await idb.open(spec().spec);
  assert.equal(typeof db.onversionchange, "function", "열린 연결이 버전 올리기를 기다리게 하지 않는다");
  assert.equal(db.closed, 0);
  db.onversionchange({ oldVersion: 1, newVersion: 2 });
  assert.equal(db.closed, 1);
});

test("open: 열기 요청이 실패하면 그 오류로 거절한다", async () => {
  const err = new Error("QuotaExceededError");
  const { idb } = load({ fail: err });
  await assert.rejects(idb.open(spec().spec), (e) => e === err);
});

// ── withDB ───────────────────────────────────────────────────────────────────

test("withDB: fn이 끝나면 연결을 닫고 fn의 값을 돌려준다", async () => {
  const { idb, handles } = load();
  const value = await idb.withDB(spec().spec, async (/** @type {any} */ db) => {
    assert.equal(db.closed, 0, "fn이 도는 동안에는 열려 있다");
    return 42;
  });
  assert.equal(value, 42);
  assert.equal(handles.length, 1);
  assert.equal(handles[0].closed, 1);
});

test("withDB: fn이 실패해도 연결을 닫고 그 오류로 거절한다", async () => {
  const { idb, handles } = load();
  const err = new Error("boom");
  await assert.rejects(idb.withDB(spec().spec, async () => { throw err; }), (e) => e === err);
  assert.equal(handles[0].closed, 1);
});

test("withDB: 열지 못하면 fn을 부르지 않고 거절한다", async () => {
  const { idb } = load({ fail: new Error("blocked by policy") });
  let called = false;
  await assert.rejects(idb.withDB(spec().spec, async () => { called = true; }));
  assert.equal(called, false);
});

// ── request, done ────────────────────────────────────────────────────────────

test("request: 성공하면 결과로, 실패하면 그 오류로", async () => {
  const { idb } = load();
  /** @type {any} */
  const ok = { result: undefined, error: null };
  const p1 = idb.request(ok);
  ok.result = "value";
  ok.onsuccess();
  assert.equal(await p1, "value");

  /** @type {any} */
  const bad = { result: undefined, error: null };
  const p2 = idb.request(bad);
  bad.error = new Error("ConstraintError");
  bad.onerror();
  await assert.rejects(p2, (e) => e === bad.error);
});

test("done: 트랜잭션이 끝나면 해결하고, 오류나 중단이면 거절한다", async () => {
  const { idb } = load();
  /** @type {any} */
  const committed = { error: null };
  const p1 = idb.done(committed);
  committed.oncomplete();
  assert.equal(await p1, undefined);

  /** @type {any} */
  const failed = { error: new Error("QuotaExceededError") };
  const p2 = idb.done(failed);
  failed.onerror();
  await assert.rejects(p2, (e) => e === failed.error);

  /** @type {any} */
  const aborted = { error: null };
  const p3 = idb.done(aborted);
  aborted.onabort();
  await assert.rejects(p3);
});
