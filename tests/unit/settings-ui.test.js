// ── Unit tests for js/app/settings-ui.js ─────────────────────────────────────
// Run with: node --test tests/unit/settings-ui.test.js
//
// One BEGIN/END block covers the testable surface:
//   - KEEP_AWAKE: createKeepAwake(nav, doc, clock) — the screen wake lock behind
//     the 설정 「화면 꺼짐 방지」 slider (ADR-065 §2, §5): held until the chosen
//     minutes pass since the last use. A fake navigator.wakeLock whose requests
//     the test resolves or rejects, a fake document (an EventTarget with
//     visibilityState), and a fake clock the test moves forward.
//
//   - DRIVE_STATUS_LINE: driveStatusLine(sync) — the line under 백업 & 동기화 that says why sync does not run: the
//     session expired (ERROR), or sync stopped for this page (driveSync.isHeld, 2단계 계획 해석 12).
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
const MIN = 60_000;

/** A clock whose timers run only when the test moves time forward. */
function makeClock() {
  let t = 0;
  let seq = 0;
  const timers = new Map();
  return {
    now: () => t,
    setTimeout: (fn, ms) => { timers.set(++seq, { at: t + ms, fn }); return seq; },
    clearTimeout: (id) => { timers.delete(id); },
    advance(ms) {
      const end = t + ms;
      for (;;) {
        const due = [...timers.entries()].filter(([, v]) => v.at <= end).sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        t = due[1].at;
        due[1].fn();
      }
      t = end;
    },
  };
}

// ── Tests ────────────────────────────────────────────────────────────────────

test("wakeLock이 없는 브라우저에서는 supported가 거짓이고, 시간을 정해도 예외 없이 아무것도 하지 않는다(ADR-065 §4)", async () => {
  const createKeepAwake = loadCreateKeepAwake();
  const doc = makeDoc();
  const k = createKeepAwake({}, doc, makeClock());
  assert.equal(k.supported, false);
  assert.doesNotThrow(() => k.apply(30));
  setVisibility(doc, "visible");
  tap(doc);
  await settle();
});

test("시간을 정하면 화면이 보일 때 \"screen\"을 한 번 요청한다", async () => {
  const createKeepAwake = loadCreateKeepAwake();
  const { nav, requests } = makeNav();
  const k = createKeepAwake(nav, makeDoc(), makeClock());
  assert.equal(k.supported, true);
  k.apply(30);
  assert.deepEqual(requests.map((r) => r.type), ["screen"]);
});

test("요청하는 동안에 다시 정해도, 받은 뒤에 다시 정해도 요청은 한 번이다", async () => {
  const createKeepAwake = loadCreateKeepAwake();
  const { nav, requests } = makeNav();
  const k = createKeepAwake(nav, makeDoc(), makeClock());
  k.apply(30);
  k.apply(30);
  requests[0].grant();
  await settle();
  k.apply(30);
  assert.equal(requests.length, 1);
});

test("끔을 고르면 받은 잠금을 푼다(ADR-065 §5)", async () => {
  const createKeepAwake = loadCreateKeepAwake();
  const { nav, requests } = makeNav();
  const k = createKeepAwake(nav, makeDoc(), makeClock());
  k.apply(30);
  const s = requests[0].grant();
  await settle();
  k.apply(0);
  assert.equal(s.releaseCalls, 1);
});

test("요청하는 동안에 끔을 골랐으면 늦게 받은 잠금을 바로 풀고, 그 뒤에 눌러도 요청하지 않는다", async () => {
  const createKeepAwake = loadCreateKeepAwake();
  const { nav, requests } = makeNav();
  const doc = makeDoc();
  const k = createKeepAwake(nav, doc, makeClock());
  k.apply(30);
  k.apply(0);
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
  const k = createKeepAwake(nav, doc, makeClock());
  k.apply(30);
  assert.equal(requests.length, 0);
  setVisibility(doc, "visible");
  assert.deepEqual(requests.map((r) => r.type), ["screen"]);
});

test("브라우저가 앱이 가려질 때 잠금을 풀면, 다시 보일 때 다시 요청한다(ADR-065 §5)", async () => {
  const createKeepAwake = loadCreateKeepAwake();
  const { nav, requests } = makeNav();
  const doc = makeDoc();
  const k = createKeepAwake(nav, doc, makeClock());
  k.apply(30);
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
    const k = createKeepAwake(nav, doc, makeClock());
    k.apply(30);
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

test("요청하는 동안 손을 떼고(pointerup) 그 요청이 거절되면 바로 다시 요청한다, 받으면 다시 요청하지 않는다", async () => {
  const createKeepAwake = loadCreateKeepAwake();
  const { nav, requests } = makeNav();
  const doc = makeDoc();
  const k = createKeepAwake(nav, doc, makeClock());
  k.apply(30);
  tap(doc);
  assert.equal(requests.length, 1);
  requests[0].deny();
  await settle();
  assert.equal(requests.length, 2);
  tap(doc);
  requests[1].grant();
  await settle();
  assert.equal(requests.length, 2);
});

test("끔을 고른 뒤에는 화면이 다시 보여도, 눌러도 요청하지 않는다", async () => {
  const createKeepAwake = loadCreateKeepAwake();
  const { nav, requests } = makeNav();
  const doc = makeDoc();
  const k = createKeepAwake(nav, doc, makeClock());
  k.apply(30);
  requests[0].grant();
  await settle();
  k.apply(0);
  setVisibility(doc, "hidden");
  setVisibility(doc, "visible");
  tap(doc);
  assert.equal(requests.length, 1);
});

test("브라우저가 이미 푼 잠금은 「release」 이벤트가 오기 전이라도 없는 것으로 보고, 다시 보일 때 다시 요청한다", async () => {
  const createKeepAwake = loadCreateKeepAwake();
  const { nav, requests } = makeNav();
  const doc = makeDoc();
  const k = createKeepAwake(nav, doc, makeClock());
  k.apply(30);
  const s = requests[0].grant();
  await settle();
  s.released = true;   // released, but its 「release」 event has not run yet
  setVisibility(doc, "hidden");
  setVisibility(doc, "visible");
  assert.equal(requests.length, 2);
});

test("요청이 그 자리에서 예외를 내도 시간 정하기가 예외 없이 끝나고, 다음에 누를 때 다시 요청한다", async () => {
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
  const k = createKeepAwake(nav, doc, makeClock());
  assert.doesNotThrow(() => k.apply(30));
  tap(doc);
  assert.equal(calls, 2);
  assert.deepEqual(requests.map((r) => r.type), ["screen"]);
});

test("마지막 사용 뒤 정한 시간이 지나면 잠금을 풀고, 다음에 사용할 때 다시 요청한다(ADR-065 §2, §5)", async () => {
  const createKeepAwake = loadCreateKeepAwake();
  const { nav, requests } = makeNav();
  const doc = makeDoc();
  const clock = makeClock();
  const k = createKeepAwake(nav, doc, clock);
  k.apply(5);
  const s = requests[0].grant();
  await settle();
  clock.advance(5 * MIN - 1);
  assert.equal(s.releaseCalls, 0);
  clock.advance(1);
  assert.equal(s.releaseCalls, 1);
  doc.dispatchEvent(new Event("pointerdown"));
  assert.equal(requests.length, 2);
});

test("사용할 때마다 시간을 새로 센다: 누르기, 스크롤, 휠, 키 입력", async () => {
  for (const type of ["pointerdown", "pointerup", "scroll", "wheel", "keydown"]) {
    const createKeepAwake = loadCreateKeepAwake();
    const { nav, requests } = makeNav();
    const doc = makeDoc();
    const clock = makeClock();
    const k = createKeepAwake(nav, doc, clock);
    k.apply(5);
    const s = requests[0].grant();
    await settle();
    clock.advance(4 * MIN);
    doc.dispatchEvent(new Event(type));
    clock.advance(4 * MIN);
    assert.equal(s.releaseCalls, 0, type);
    clock.advance(1 * MIN);
    assert.equal(s.releaseCalls, 1, type);
    assert.equal(requests.length, 1, type);
  }
});

test("시간이 지난 뒤에 늦게 받은 잠금은 바로 푼다", async () => {
  const createKeepAwake = loadCreateKeepAwake();
  const { nav, requests } = makeNav();
  const clock = makeClock();
  const k = createKeepAwake(nav, makeDoc(), clock);
  k.apply(5);
  clock.advance(5 * MIN);
  const s = requests[0].grant();
  await settle();
  assert.equal(s.releaseCalls, 1);
});

test("시간을 바꾸면 그때부터 새 시간으로 센다", async () => {
  const createKeepAwake = loadCreateKeepAwake();
  const { nav, requests } = makeNav();
  const clock = makeClock();
  const k = createKeepAwake(nav, makeDoc(), clock);
  k.apply(30);
  const s = requests[0].grant();
  await settle();
  clock.advance(10 * MIN);
  k.apply(5);
  clock.advance(5 * MIN - 1);
  assert.equal(s.releaseCalls, 0);
  clock.advance(1);
  assert.equal(s.releaseCalls, 1);
});

test("다시 보이게 되면 사용한 것으로 보고 시간을 새로 센다", async () => {
  const createKeepAwake = loadCreateKeepAwake();
  const { nav, requests } = makeNav();
  const doc = makeDoc();
  const clock = makeClock();
  const k = createKeepAwake(nav, doc, clock);
  k.apply(5);
  const s = requests[0].grant();
  await settle();
  doc.visibilityState = "hidden";
  s.release();
  doc.dispatchEvent(new Event("visibilitychange"));
  clock.advance(10 * MIN);
  setVisibility(doc, "visible");
  assert.equal(requests.length, 2);
  const s2 = requests[1].grant();
  await settle();
  clock.advance(5 * MIN - 1);
  assert.equal(s2.releaseCalls, 0);
});

test("거절이 계속되어도 스크롤과 휠은 다시 요청하지 않고, 누르기와 키 입력은 다시 요청한다", async () => {
  const createKeepAwake = loadCreateKeepAwake();
  const { nav, requests } = makeNav();
  const doc = makeDoc();
  const k = createKeepAwake(nav, doc, makeClock());
  k.apply(30);
  requests[0].deny();
  await settle();
  doc.dispatchEvent(new Event("scroll"));
  doc.dispatchEvent(new Event("wheel"));
  assert.equal(requests.length, 1);
  doc.dispatchEvent(new Event("keydown"));
  assert.equal(requests.length, 2);
});

test("다른 탭에서 바꾼 시간(countAsUse: false)은 이 탭의 마지막 사용부터 센다", async () => {
  const createKeepAwake = loadCreateKeepAwake();
  const { nav, requests } = makeNav();
  const clock = makeClock();
  const k = createKeepAwake(nav, makeDoc(), clock);
  k.apply(5);
  const s = requests[0].grant();
  await settle();
  clock.advance(4 * MIN);
  k.apply(60, { countAsUse: false });
  clock.advance(56 * MIN - 1);
  assert.equal(s.releaseCalls, 0);
  clock.advance(1);
  assert.equal(s.releaseCalls, 1);
  assert.equal(requests.length, 1);
});

test("다른 탭에서 더 짧은 시간으로 바꾸면, 이미 그만큼 쓰지 않은 탭은 바로 푼다", async () => {
  const createKeepAwake = loadCreateKeepAwake();
  const { nav, requests } = makeNav();
  const clock = makeClock();
  const k = createKeepAwake(nav, makeDoc(), clock);
  k.apply(30);
  const s = requests[0].grant();
  await settle();
  clock.advance(10 * MIN);
  k.apply(5, { countAsUse: false });
  assert.equal(s.releaseCalls, 1);
  assert.equal(requests.length, 1);
});

test("끔인 동안의 사용도 기록해, 다른 탭에서 시간을 정하면 그 사용부터 센다", async () => {
  const createKeepAwake = loadCreateKeepAwake();
  const { nav, requests } = makeNav();
  const doc = makeDoc();
  const clock = makeClock();
  const k = createKeepAwake(nav, doc, clock);
  k.apply(5);
  requests[0].grant();
  await settle();
  k.apply(0);
  clock.advance(10 * MIN);
  doc.dispatchEvent(new Event("pointerdown"));
  clock.advance(2 * MIN);
  k.apply(5, { countAsUse: false });
  assert.equal(requests.length, 2);
  const s = requests[1].grant();
  await settle();
  clock.advance(3 * MIN - 1);
  assert.equal(s.releaseCalls, 0);
  clock.advance(1);
  assert.equal(s.releaseCalls, 1);
});

test("다른 탭의 변경을 처음 받는 탭은 사용 기록이 없으므로 지금부터 센다", async () => {
  const createKeepAwake = loadCreateKeepAwake();
  const { nav, requests } = makeNav();
  const clock = makeClock();
  clock.advance(60 * MIN);
  const k = createKeepAwake(nav, makeDoc(), clock);
  k.apply(5, { countAsUse: false });
  assert.equal(requests.length, 1);
});

// ── 백업 & 동기화의 상태 줄 (DRIVE_STATUS_LINE) ─────────────────────────────────

function loadDriveStatusLine() {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(extractBlock("DRIVE_STATUS_LINE") + "\nglobalThis.driveStatusLine = driveStatusLine;", ctx, {
    filename: "settings-ui-drive-status-line.js",
  });
  return ctx.driveStatusLine;
}

/** A driveSync with the given state. */
const syncAt = ({ authed = true, status = "IDLE", held = false } = {}) => ({
  isAuthenticated: () => authed, getStatus: () => status, isHeld: () => held,
});

test("settings shows the stopped line only while held", () => {
  const line = loadDriveStatusLine();
  const stopped = "동기화를 멈췄습니다. 앱을 다시 열어 주세요.";
  assert.equal(line(syncAt({ held: true })), stopped, "계정을 판단하지 못해 멈췄다(상태는 IDLE)");
  assert.equal(line(syncAt({ held: false })), null, "멈추지 않았으면 줄이 없다");
  assert.equal(line(syncAt({ status: "SYNCING" })), null);
  assert.equal(line(syncAt({ authed: false, status: "DISABLED" })), null, "연결하지 않았으면 줄이 없다");
  // The session line stays as it was.
  assert.equal(line(syncAt({ authed: false, status: "ERROR" })), "세션 만료. 재연결해 주세요.");
});

test("one rite switch replaces the eucharist and office rows (ADR-086 §1)", () => {
  // 설정 「감사성찬례」와 「성무일과」 두 줄을 스위치 「전례/예식문 보기」 하나로 합쳤다(사용자 결정 2026-12-16)
  assert.ok(!SOURCE.includes('labelText: "감사성찬례"'));
  assert.ok(!SOURCE.includes('labelText: "성무일과"'));
  const at = SOURCE.indexOf('labelText: "전례/예식문 보기"');
  assert.ok(at > 0);
  const row = SOURCE.slice(SOURCE.lastIndexOf("makeToggleRow({", at), SOURCE.indexOf("}));", at));
  assert.match(row, /checked: loadOfficeBody\(\) === "rite"/);
  // 줄 아래 안내 글은 없다(사용자 결정 2026-12-23, ADR-093 §6)
  assert.doesNotMatch(row, /getCaption/);
  assert.match(row, /saveOfficeBody\(on \? "rite" : "readings"\)/);
  assert.ok(!/EucharistBody|EUCHARIST_BODIES/.test(SOURCE));
});
