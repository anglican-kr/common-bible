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
 * held: the browser does not answer the opens until the test calls release() (the connection that held the upgrade
 * closed). The first held open fires onblocked; later ones queue behind it silently, as the browser serves the opens
 * of one DB in order.
 * @param {{ existingVersion?: number, fail?: Error | null, held?: boolean }} [opts]
 */
function makeIndexedDB({ existingVersion = 0, fail = null, held = false } = {}) {
  /** @type {any[]} */
  const handles = [];
  /** @type {(() => void)[]} */
  const heldOpens = [];
  let opens = 0;
  const indexedDB = {
    get opens() { return opens; },
    /** @param {string} name @param {number} version */
    open(name, version) {
      opens++;
      /** @type {any} */
      const req = { result: null, error: null, onsuccess: null, onerror: null, onupgradeneeded: null, onblocked: null };
      const proceed = () => {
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
        if (existingVersion < version) {
          // As in a browser, the open request carries the version change transaction while the upgrade runs.
          req.transaction = { mode: "versionchange" };
          req.onupgradeneeded?.({ oldVersion: existingVersion, newVersion: version, target: req });
          req.transaction = null;
        }
        req.onsuccess?.({ target: req });
      };
      queueMicrotask(() => {
        if (!held) return proceed();
        if (heldOpens.length === 0) req.onblocked?.({ oldVersion: existingVersion, newVersion: version, target: req });
        heldOpens.push(proceed);
      });
      return req;
    },
  };
  return {
    indexedDB, handles,
    release: () => {
      held = false;
      for (const proceed of heldOpens.splice(0)) proceed();
    },
  };
}

/** A page's document, as far as the wait reads it: visibility and its change event. */
function makeDocument() {
  /** @type {Set<() => void>} */
  const listeners = new Set();
  return {
    visibilityState: "visible",
    addEventListener: (/** @type {string} */ type, /** @type {() => void} */ fn) => { if (type === "visibilitychange") listeners.add(fn); },
    removeEventListener: (/** @type {string} */ type, /** @type {() => void} */ fn) => { if (type === "visibilitychange") listeners.delete(fn); },
    /** @param {"visible" | "hidden"} state */
    setVisibility(state) {
      this.visibilityState = state;
      for (const fn of [...listeners]) fn();
    },
    get listenerCount() { return listeners.size; },
  };
}

/**
 * Timers are held until the test fires them, and the clock moves only when the test moves it, so a test of the wait
 * does not sleep. page: run as a page (with a document); without it, as the service worker.
 * @param {{ existingVersion?: number, fail?: Error | null, held?: boolean, page?: boolean }} [opts]
 */
function load(opts = {}) {
  const { page = false, ...idbOpts } = opts;
  const { indexedDB, handles, release } = makeIndexedDB(idbOpts);
  /** @type {Map<number, { fn: () => void, delay: number }>} */
  const timers = new Map();
  let nextTimer = 1;
  const clock = { now: 1_000_000 };
  const doc = page ? makeDocument() : undefined;
  const ctx = {
    indexedDB, Promise, queueMicrotask, DOMException,
    Date: class extends Date { static now() { return clock.now; } },
    setTimeout: (/** @type {() => void} */ fn, /** @type {number} */ delay) => {
      timers.set(nextTimer, { fn, delay });
      return nextTimer++;
    },
    clearTimeout: (/** @type {number} */ id) => { timers.delete(id); },
    ...(doc ? { document: doc } : {}),
  };
  vm.createContext(ctx);
  vm.runInContext(IDB_SOURCE, ctx, { filename: "idb.js" });
  const fireTimers = () => {
    const due = [...timers.values()];
    timers.clear();
    for (const t of due) t.fn();
    return due.map((t) => t.delay);
  };
  return { idb: /** @type {any} */ (ctx).bibleIdb, indexedDB, handles, release, timers, fireTimers, clock, doc };
}

// A broken wait leaves the open pending forever: fail the test instead of hanging the run.
const WAIT_TEST = { timeout: 2000 };

/** Lets queued microtasks (the fake's open) run. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

/** A spec that records each upgrade call: the old version, and the mode of the transaction it was given. */
function spec(version = 1) {
  /** @type {number[]} */
  const upgrades = [];
  /** @type {(string | undefined)[]} */
  const txModes = [];
  return {
    upgrades,
    txModes,
    spec: {
      name: "bible-test", version,
      upgrade: (/** @type {any} */ _db, /** @type {number} */ oldVersion, /** @type {any} */ tx) => {
        upgrades.push(oldVersion);
        txModes.push(tx?.mode);
      },
    },
  };
}

// ── open ─────────────────────────────────────────────────────────────────────

test("open: 새 DB는 이전 버전 0과 버전 올리기의 트랜잭션으로 upgrade를 실행한다", async () => {
  const { idb } = load();
  const s = spec(1);
  const db = await idb.open(s.spec);
  assert.equal(db.name, "bible-test");
  assert.deepEqual(s.upgrades, [0]);
  assert.deepEqual(s.txModes, ["versionchange"], "있던 저장소를 고치려면 버전 올리기의 트랜잭션이 필요하다");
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

test("open: 브라우저가 10초 안에 답하지 않으면(버전 올리기가 막힘) TimeoutError로 거절한다", WAIT_TEST, async () => {
  const { idb, timers, fireTimers } = load({ existingVersion: 1, held: true });
  const p = idb.open(spec(2).spec);
  assert.equal(timers.size, 1, "막힘 이벤트를 기다리지 않고 부른 때부터 잰다");
  await settle();
  assert.deepEqual(fireTimers(), [10000]);
  await assert.rejects(p, (e) => /** @type {any} */ (e)?.name === "TimeoutError");
});

test("open: 막힌 요청 뒤에 줄 선 요청도(막힘 이벤트를 받지 못한다) 시간이 지나면 거절한다", WAIT_TEST, async () => {
  const { idb, fireTimers } = load({ existingVersion: 1, held: true });
  const first = idb.open(spec(2).spec);
  const queued = idb.open(spec(2).spec);
  await settle();
  fireTimers();
  await assert.rejects(first, (e) => /** @type {any} */ (e)?.name === "TimeoutError");
  await assert.rejects(queued, (e) => /** @type {any} */ (e)?.name === "TimeoutError");
});

test("open: 답이 오면 시간 제한을 지우고, 버전 올리기가 시작되면 오래 걸려도 거절하지 않는다", WAIT_TEST, async () => {
  /** @type {number[]} */
  const timersDuringUpgrade = [];
  const loaded = load({ existingVersion: 1, held: true });
  const p = loaded.idb.open({
    name: "bible-test", version: 2,
    upgrade: () => { timersDuringUpgrade.push(loaded.timers.size); },
  });
  await settle();
  loaded.release();
  const db = await p;
  assert.equal(db.closed, 0);
  assert.deepEqual(timersDuringUpgrade, [0], "옮기는 일이 길어도 시간 제한에 걸리지 않는다");
  assert.equal(loaded.timers.size, 0);
});

test("open: 포기한 요청이 브라우저에 남아 있는 동안 같은 DB의 새 요청은 바로 거절하고, 늦게 열린 연결은 닫는다", WAIT_TEST, async () => {
  const { idb, indexedDB, handles, release, fireTimers } = load({ existingVersion: 1, held: true });
  const p = idb.open(spec(2).spec);
  await settle();
  fireTimers();
  await assert.rejects(p);

  await assert.rejects(idb.open(spec(2).spec), (e) => /** @type {any} */ (e)?.name === "TimeoutError");
  assert.equal(indexedDB.opens, 1, "어차피 그 뒤에 줄 설 요청을 새로 보내지 않는다");

  release();
  assert.equal(handles.length, 1);
  assert.equal(handles[0].closed, 1, "아무도 쓰지도 닫지도 않을 연결이 다음 버전 올리기를 막지 않는다");
  const db = await idb.open(spec(2).spec);
  assert.equal(db.closed, 0, "포기한 요청이 처리되면 다시 연다");
});

test("open: 기다리는 동안 화면이 숨겨진 적이 있으면 시간이 다 돼도 한 번 더 기다리고, 그사이 답이 오면 연다", WAIT_TEST, async () => {
  const { idb, timers, fireTimers, clock, doc, release } = load({ existingVersion: 1, held: true, page: true });
  const p = idb.open(spec(2).spec);
  await settle();
  doc?.setVisibility("hidden");   // another app in front; the app is suspended
  doc?.setVisibility("visible");
  clock.now += 10_000;
  fireTimers();                   // on return, the timer runs before the answer that came meanwhile
  assert.equal(timers.size, 1, "실패로 끝내지 않고 한 번 더 기다린다");
  release();
  const db = await p;
  assert.equal(db.closed, 0);
  assert.equal(doc?.listenerCount, 0, "끝나면 화면 이벤트를 더 듣지 않는다");
});

test("open: 시간 제한이 1초 넘게 늦게 처리되면(앱이 멈춤, 메인 스레드가 바쁨) 한 번 더 기다린다", WAIT_TEST, async () => {
  const { idb, timers, fireTimers, clock, release } = load({ existingVersion: 1, held: true });   // service worker too
  const p = idb.open(spec(2).spec);
  await settle();
  clock.now += 11_500;
  fireTimers();
  assert.equal(timers.size, 1);
  release();
  assert.equal((await p).closed, 0);
});

test("open: 1초 안의 늦음은 그대로 시간 초과로 끝낸다", WAIT_TEST, async () => {
  const { idb, fireTimers, clock } = load({ existingVersion: 1, held: true });
  const p = idb.open(spec(2).spec);
  await settle();
  clock.now += 10_500;
  fireTimers();
  await assert.rejects(p, (e) => /** @type {any} */ (e)?.name === "TimeoutError");
});

test("open: 화면이 계속 숨겨져 있으면 실패로 끝내지 않고, 보인 뒤 10초가 지나야 거절한다", WAIT_TEST, async () => {
  const { idb, timers, fireTimers, clock, doc } = load({ existingVersion: 1, held: true, page: true });
  const p = idb.open(spec(2).spec);
  await settle();
  doc?.setVisibility("hidden");
  for (let round = 0; round < 3; round++) {
    clock.now += 10_000;
    fireTimers();
    assert.equal(timers.size, 1, "숨겨진 동안에는 계속 기다린다");
  }
  doc?.setVisibility("visible");
  clock.now += 10_000;
  fireTimers();                   // armed while hidden: one more round
  assert.equal(timers.size, 1);
  clock.now += 10_000;
  fireTimers();                   // a full round on screen
  await assert.rejects(p, (e) => /** @type {any} */ (e)?.name === "TimeoutError");
  assert.equal(doc?.listenerCount, 0);
});

test("open: 열기 요청이 바로 예외를 내면 거절하고 시간 제한을 남기지 않는다", async () => {
  const { idb, indexedDB, timers, doc } = load({ page: true });
  const err = new Error("InvalidStateError");
  indexedDB.open = () => { throw err; };
  await assert.rejects(idb.open(spec().spec), (e) => e === err);
  assert.equal(timers.size, 0, "남은 시간 제한이 이 DB를 막힌 것으로 적지 않는다");
  assert.equal(doc?.listenerCount, 0, "화면 이벤트도 듣지 않는다");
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

// ── withStore ────────────────────────────────────────────────────────────────

/**
 * Gives every handle a transaction(): the test settles it with tx.oncomplete() or tx.onabort().
 * @param {any[]} handles
 */
function withTransactions(handles) {
  /** @type {any[]} */
  const txs = [];
  const original = handles.push.bind(handles);
  handles.push = (/** @type {any[]} */ ...dbs) => {
    for (const db of dbs) {
      db.transaction = (/** @type {string} */ storeName, /** @type {string} */ mode) => {
        const tx = {
          storeName, mode, error: null, oncomplete: null, onerror: null, onabort: null, aborted: 0,
          objectStore: (/** @type {string} */ n) => ({ name: n }),
          abort() { this.aborted++; },
        };
        txs.push(tx);
        return tx;
      };
    }
    return original(...dbs);
  };
  return txs;
}

test("withStore: 트랜잭션이 끝난 뒤에야 fn의 값으로 해결하고 연결을 닫는다", async () => {
  const { idb, handles } = load();
  const txs = withTransactions(handles);
  let resolved = false;
  const p = idb.withStore(spec().spec, "entries", "readwrite", async (/** @type {any} */ store) => `wrote ${store.name}`)
    .then((/** @type {string} */ v) => { resolved = true; return v; });
  await settle();
  assert.equal(txs.length, 1);
  assert.equal(txs[0].mode, "readwrite");
  assert.equal(resolved, false, "요청이 성공해도 저장이 확정되기 전에는 끝나지 않는다");
  txs[0].oncomplete();
  assert.equal(await p, "wrote entries");
  assert.equal(handles[0].closed, 1);
});

test("withStore: 저장을 확정하다 중단되면 그 오류로 거절한다", async () => {
  const { idb, handles } = load();
  const txs = withTransactions(handles);
  const p = idb.withStore(spec().spec, "entries", "readwrite", async () => "ok");
  await settle();
  txs[0].error = new DOMException("The disk is full.", "QuotaExceededError");
  txs[0].onabort();
  await assert.rejects(p, (e) => /** @type {any} */ (e)?.name === "QuotaExceededError");
  assert.equal(handles[0].closed, 1);
});

test("withStore: fn이 실패하면 트랜잭션의 중단이 아니라 fn의 오류로 거절한다", async () => {
  const { idb, handles } = load();
  const txs = withTransactions(handles);
  const err = new Error("bad record");
  const rejected = assert.rejects(
    idb.withStore(spec().spec, "entries", "readwrite", async () => { throw err; }),
    (e) => e === err,
  );
  await settle();
  assert.equal(txs[0].aborted, 1, "fn이 실패하기 전에 한 쓰기는 확정하지 않는다");
  txs[0].onabort();
  await rejected;
  assert.equal(handles[0].closed, 1);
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

  // As in a browser: a failed request's error event reaches the transaction while tx.error is still null, and the
  // transaction records the error only when it aborts right after.
  /** @type {any} */
  const failed = { error: null };
  const p2 = idb.done(failed);
  const requestError = new Error("ConstraintError");
  failed.onerror({ target: { error: requestError } });
  failed.error = requestError;
  failed.onabort();
  await assert.rejects(p2, (e) => e === requestError);

  // A commit that fails (a full disk) aborts with the error and fires no error event.
  /** @type {any} */
  const full = { error: new Error("QuotaExceededError") };
  const p3 = idb.done(full);
  full.onabort();
  await assert.rejects(p3, (e) => e === full.error);

  // tx.abort() aborts with no error; the rejection still carries one.
  /** @type {any} */
  const aborted = { error: null };
  const p4 = idb.done(aborted);
  aborted.onabort();
  await assert.rejects(p4, (e) => /** @type {any} */ (e)?.name === "AbortError");

  // A request error its own handler cancelled (preventDefault) does not abort the transaction: it still commits.
  /** @type {any} */
  const handled = { error: null };
  const p5 = idb.done(handled);
  handled.onerror({ target: { error: new Error("ConstraintError") }, defaultPrevented: true });
  handled.oncomplete();
  assert.equal(await p5, undefined);
});
