// ── Unit tests for js/app/settings-ui.js ─────────────────────────────────────
// Run with: node --test tests/unit/settings-ui.test.js
//
// One BEGIN/END block covers the testable surface:
//   - KEEP_AWAKE: createKeepAwake(nav, doc) — the screen wake lock behind the
//     설정 「화면 꺼짐 방지」 (ADR-065 §5). A fake navigator.wakeLock whose
//     requests the test resolves or rejects, and a fake document (an
//     EventTarget with visibilityState).
//
// Out of scope: the settings rows themselves (DOM-heavy) — tests/e2e/test_settings.py.

import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_PATH = path.resolve(__dirname, "../../js/app/settings-ui.js");
const SOURCE = fs.readFileSync(SRC_PATH, "utf8");

function extractBlock(name) {
  const begin = `// ── BEGIN ${name} ──`;
  const end = `// ── END ${name} ──`;
  const startIdx = SOURCE.indexOf(begin);
  const endIdx = SOURCE.indexOf(end);
  if (startIdx < 0 || endIdx < 0) {
    throw new Error(`marker block ${name} not found in js/app/settings-ui.js`);
  }
  return SOURCE.slice(startIdx, endIdx + end.length);
}

function loadCreateKeepAwake() {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(extractBlock("KEEP_AWAKE") + "\nglobalThis.createKeepAwake = createKeepAwake;", ctx, {
    filename: "settings-ui-keep-awake.js",
  });
  return ctx.createKeepAwake;
}

// ── Fakes ────────────────────────────────────────────────────────────────────

/** A lock the fake API hands out: `release()` fires 「release」 once, like WakeLockSentinel. */
function makeSentinel() {
  const s = new EventTarget();
  s.released = false;
  s.releaseCalls = 0;
  s.release = () => {
    s.releaseCalls++;
    if (!s.released) {
      s.released = true;
      s.dispatchEvent(new Event("release"));
    }
    return Promise.resolve();
  };
  return s;
}

/** navigator with a wakeLock whose requests stay pending until the test settles them. */
function makeNav() {
  const requests = [];
  const nav = {
    wakeLock: {
      request(type) {
        const rec = { type, sentinel: null };
        const p = new Promise((resolve, reject) => {
          rec.grant = () => { rec.sentinel = makeSentinel(); resolve(rec.sentinel); return rec.sentinel; };
          rec.deny = () => { const e = new Error("denied"); e.name = "NotAllowedError"; reject(e); };
        });
        requests.push(rec);
        return p;
      },
    },
  };
  return { nav, requests };
}

function makeDoc(state = "visible") {
  const doc = new EventTarget();
  doc.visibilityState = state;
  return doc;
}

function setVisibility(doc, state) {
  doc.visibilityState = state;
  doc.dispatchEvent(new Event("visibilitychange"));
}

const tap = (doc) => doc.dispatchEvent(new Event("pointerup"));
const settle = () => new Promise(setImmediate);

// ── Tests ────────────────────────────────────────────────────────────────────

test("wakeLock이 없는 브라우저에서는 supported가 거짓이고, 켜도 예외 없이 아무것도 하지 않는다(ADR-065 §4)", async () => {
  const createKeepAwake = loadCreateKeepAwake();
  const doc = makeDoc();
  const k = createKeepAwake({}, doc);
  assert.equal(k.supported, false);
  assert.doesNotThrow(() => k.apply(true));
  setVisibility(doc, "visible");
  tap(doc);
  await settle();
});

test("켜면 화면이 보일 때 \"screen\"을 한 번 요청한다", async () => {
  const createKeepAwake = loadCreateKeepAwake();
  const { nav, requests } = makeNav();
  const k = createKeepAwake(nav, makeDoc());
  assert.equal(k.supported, true);
  k.apply(true);
  assert.deepEqual(requests.map((r) => r.type), ["screen"]);
});

test("요청하는 동안에 다시 켜도, 받은 뒤에 다시 켜도 요청은 한 번이다", async () => {
  const createKeepAwake = loadCreateKeepAwake();
  const { nav, requests } = makeNav();
  const k = createKeepAwake(nav, makeDoc());
  k.apply(true);
  k.apply(true);
  requests[0].grant();
  await settle();
  k.apply(true);
  assert.equal(requests.length, 1);
});

test("끄면 받은 잠금을 푼다(ADR-065 §5)", async () => {
  const createKeepAwake = loadCreateKeepAwake();
  const { nav, requests } = makeNav();
  const k = createKeepAwake(nav, makeDoc());
  k.apply(true);
  const s = requests[0].grant();
  await settle();
  k.apply(false);
  assert.equal(s.releaseCalls, 1);
});

test("요청하는 동안에 껐으면 늦게 받은 잠금을 바로 풀고, 그 뒤에 눌러도 요청하지 않는다", async () => {
  const createKeepAwake = loadCreateKeepAwake();
  const { nav, requests } = makeNav();
  const doc = makeDoc();
  const k = createKeepAwake(nav, doc);
  k.apply(true);
  k.apply(false);
  const s = requests[0].grant();
  await settle();
  assert.equal(s.releaseCalls, 1);
  tap(doc);
  assert.equal(requests.length, 1);
});

test("숨은 화면에서는 요청하지 않고, 화면이 보이게 되면 요청한다", async () => {
  const createKeepAwake = loadCreateKeepAwake();
  const { nav, requests } = makeNav();
  const doc = makeDoc("hidden");
  const k = createKeepAwake(nav, doc);
  k.apply(true);
  assert.equal(requests.length, 0);
  setVisibility(doc, "visible");
  assert.deepEqual(requests.map((r) => r.type), ["screen"]);
});

test("브라우저가 앱이 가려질 때 잠금을 풀면, 다시 보일 때 다시 요청한다(ADR-065 §5)", async () => {
  const createKeepAwake = loadCreateKeepAwake();
  const { nav, requests } = makeNav();
  const doc = makeDoc();
  const k = createKeepAwake(nav, doc);
  k.apply(true);
  const s = requests[0].grant();
  await settle();
  doc.visibilityState = "hidden";
  s.release();   // the browser releases the lock as the page hides
  doc.dispatchEvent(new Event("visibilitychange"));
  assert.equal(requests.length, 1);
  setVisibility(doc, "visible");
  assert.equal(requests.length, 2);
});

test("거절되면 다음에 화면을 누를 때(pointerup) 다시 요청하고, 잠금을 받은 뒤의 누름은 요청하지 않는다", async () => {
  const createKeepAwake = loadCreateKeepAwake();
  const { nav, requests } = makeNav();
  const doc = makeDoc();
  const unhandled = [];
  const onUnhandled = (reason) => unhandled.push(reason);
  process.on("unhandledRejection", onUnhandled);
  try {
    const k = createKeepAwake(nav, doc);
    k.apply(true);
    requests[0].deny();
    await settle();
    tap(doc);
    assert.equal(requests.length, 2);
    requests[1].grant();
    await settle();
    tap(doc);
    assert.equal(requests.length, 2);
    await settle();
    assert.deepEqual(unhandled, []);
  } finally {
    process.off("unhandledRejection", onUnhandled);
  }
});

test("끈 뒤에는 화면이 다시 보여도, 눌러도 요청하지 않는다", async () => {
  const createKeepAwake = loadCreateKeepAwake();
  const { nav, requests } = makeNav();
  const doc = makeDoc();
  const k = createKeepAwake(nav, doc);
  k.apply(true);
  requests[0].grant();
  await settle();
  k.apply(false);
  setVisibility(doc, "hidden");
  setVisibility(doc, "visible");
  tap(doc);
  assert.equal(requests.length, 1);
});

test("브라우저가 이미 푼 잠금은 「release」 이벤트가 오기 전이라도 없는 것으로 보고, 다시 보일 때 다시 요청한다", async () => {
  const createKeepAwake = loadCreateKeepAwake();
  const { nav, requests } = makeNav();
  const doc = makeDoc();
  const k = createKeepAwake(nav, doc);
  k.apply(true);
  const s = requests[0].grant();
  await settle();
  s.released = true;   // released, but its 「release」 event has not run yet
  setVisibility(doc, "hidden");
  setVisibility(doc, "visible");
  assert.equal(requests.length, 2);
});

test("요청이 그 자리에서 예외를 내도 켜기가 예외 없이 끝나고, 다음에 누를 때 다시 요청한다", async () => {
  const createKeepAwake = loadCreateKeepAwake();
  const { nav, requests } = makeNav();
  const doc = makeDoc();
  const request = nav.wakeLock.request;
  let calls = 0;
  nav.wakeLock.request = (type) => {
    calls++;
    if (calls === 1) throw new TypeError("not supported");
    return request(type);
  };
  const k = createKeepAwake(nav, doc);
  assert.doesNotThrow(() => k.apply(true));
  tap(doc);
  assert.equal(calls, 2);
  assert.deepEqual(requests.map((r) => r.type), ["screen"]);
});
