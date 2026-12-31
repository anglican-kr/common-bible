// ── Unit tests for js/drive-sync.js ──────────────────────────────────────────
// Run with: node --test tests/unit/drive-sync.test.js
//
// drive-sync.js is the facade over the state machine. What is unit-tested here is WHEN it asks the machine for a cycle
// (ADR-079 §1): the receive-only check while the page shows (PC every 10 s, other devices every 30 s), the pull when
// the user turns to the device after a time without input or returns to the app (now, then 4 s and 10 s later), and the
// reading position's sync 10 s after the last save, at most once a minute. The idle time before an input counts is 20 s
// on a PC and 60 s elsewhere. The whole file runs in a vm with a fake clock (setTimeout, setInterval, Date.now), a stub
// machine that records requestSync, and stub window and document.
// What a cycle does is state-machine.test.js's and cycle.test.js's.

import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { stripEsmMarker, makeLocalStorage } from "./harness.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = stripEsmMarker(fs.readFileSync(path.resolve(__dirname, "../../js/drive-sync.js"), "utf8"));

// ── Fake clock ───────────────────────────────────────────────────────────────

function makeClock(start = 1_000_000) {
  let now = start;
  let seq = 0;
  /** @type {Map<number, { at: number, fn: () => void, every: number | null }>} */
  const timers = new Map();
  const add = (fn, ms, every) => { const id = ++seq; timers.set(id, { at: now + Math.max(0, ms ?? 0), fn, every }); return id; };
  return {
    now: () => now,
    setTimeout: (fn, ms) => add(fn, ms, null),
    setInterval: (fn, ms) => add(fn, ms, ms),
    clearTimeout: (id) => { timers.delete(id); },
    clearInterval: (id) => { timers.delete(id); },
    /** Moves time on by ms, firing every timer that falls due in order (timers set meanwhile included). */
    advance(ms) {
      const end = now + ms;
      for (;;) {
        let next = null;
        for (const [id, t] of timers) if (t.at <= end && (next === null || t.at < next[1].at || (t.at === next[1].at && id < next[0]))) next = [id, t];
        if (!next) break;
        const [id, t] = next;
        now = t.at;
        if (t.every !== null) t.at += t.every; else timers.delete(id);
        t.fn();
      }
      now = end;
    },
    pending: () => timers.size,
  };
}

// ── Loader ───────────────────────────────────────────────────────────────────

/**
 * @param {{ desktop?: boolean, signedIn?: boolean, finePointer?: boolean }} [o]
 */
function loadDriveSync({ desktop = false, signedIn = true, finePointer = desktop } = {}) {
  const clock = makeClock();
  /** @type {Array<{ at: number, opts: any }>} */
  const requests = [];
  const log = [];
  const full = { startedAt: 0, endedAt: 0, okStartedAt: 0 };
  const machine = {
    authenticated: signedIn,
    requestSync(opts) { requests.push({ at: clock.now(), opts: opts ? { ...opts } : undefined }); },
    isAuthenticated() { return this.authenticated; },
    isEnabled() { return this.authenticated; },
    getState() { return this.authenticated ? "IDLE" : "DISABLED"; },
    lastFullSync() { return { ...full }; },
    uploadedAll() { return full.okStartedAt > 0; },
    enable() {}, disable() {}, signOut() { this.authenticated = false; },
    isHeld() { return false; }, getToken() { return null; }, getEmail() { return null; },
  };
  const classes = new Set(desktop ? ["os-desktop"] : []);
  /** @type {Record<string, Array<{ fn: (e: any) => void, opts: any }>>} */
  const listeners = {};
  const document = {
    visibilityState: "visible",
    documentElement: { classList: { contains: (c) => classes.has(c) } },
    getElementById: () => null,
    body: null,
  };
  class FakeDate extends Date { static now() { return clock.now(); } }
  const ctx = {
    console, JSON, Math, Object, Array, Set, Map, Promise, Error, String, Number, Boolean,
    Date: FakeDate,
    setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout,
    setInterval: clock.setInterval, clearInterval: clock.clearInterval,
    localStorage: makeLocalStorage(),
    location: { hostname: "localhost", pathname: "/" },
    history: { replaceState() {} },
    document,
    matchMedia: (q) => ({ matches: q === "(pointer: fine)" ? finePointer : false }),
    addEventListener: (type, fn, opts) => { (listeners[type] ??= []).push({ fn, opts }); },
    syncDebugLog: { log: (e) => log.push(e) },
    createSyncMachine: () => machine,
  };
  vm.createContext(ctx);
  ctx.window = ctx;
  vm.runInContext(SOURCE, ctx, { filename: "drive-sync.js" });
  const fire = (type, e = {}) => { for (const l of listeners[type] ?? []) l.fn({ type, ...e }); };
  return {
    clock, machine, requests, log, full, listeners, document, classes, fire,
    driveSync: ctx.driveSync,
    /** requestSync calls with a given throttle (and pull flag), as times relative to `from`. */
    asked: (throttleMs, { pull = true, from = 0 } = {}) => requests
      .filter((r) => (r.opts?.throttleMs ?? null) === throttleMs && (r.opts?.pull === true) === pull)
      .map((r) => r.at - from),
  };
}

// ── Receive-only check while the page shows ─────────────────────────────────

test("기본 간격: PC가 아닌 기기는 10초마다 보고 마지막 동기화가 끝나고 30초가 지났으면 받는다(throttleMs 30000)", () => {
  const h = loadDriveSync();
  const t0 = h.clock.now();
  h.clock.advance(40_000);
  assert.deepEqual(h.asked(30_000, { from: t0 }), [10_000, 20_000, 30_000, 40_000]);
  assert.deepEqual(h.asked(10_000, { from: t0 }), []);
});

test("기본 간격: PC(html.os-desktop)는 5초마다 보고 10초가 지났으면 받는다(throttleMs 10000)", () => {
  const h = loadDriveSync({ desktop: true });
  const t0 = h.clock.now();
  h.clock.advance(20_000);
  assert.deepEqual(h.asked(10_000, { from: t0 }), [5_000, 10_000, 15_000, 20_000]);
  assert.deepEqual(h.asked(30_000, { from: t0 }), []);
});

test("기본 간격: 기기 구분은 매번 읽는다 — 설정 모듈이 os-desktop을 나중에 달아도 따른다", () => {
  const h = loadDriveSync();
  const t0 = h.clock.now();
  h.clock.advance(10_000);   // 첫 확인은 PC가 아닌 간격
  h.classes.add("os-desktop");
  h.clock.advance(20_000);
  assert.deepEqual(h.asked(30_000, { from: t0 }), [10_000]);
  // 이미 잡아 둔 다음 확인(20초)부터 PC의 간격을 따른다
  assert.deepEqual(h.asked(10_000, { from: t0 }), [20_000, 25_000, 30_000]);
});

test("기본 간격: 가려진 페이지와 로그인하지 않은 페이지는 받지 않는다", () => {
  const h = loadDriveSync({ desktop: true });
  h.document.visibilityState = "hidden";
  h.clock.advance(30_000);
  assert.equal(h.requests.length, 0);
  h.document.visibilityState = "visible";
  h.machine.authenticated = false;
  h.clock.advance(30_000);
  assert.equal(h.requests.length, 0);
});

// ── Turning to the device ───────────────────────────────────────────────────

test("입력: PC는 20초 넘게 입력이 없다가 입력이 오면 바로 받고(throttleMs 3000), 4초와 10초 뒤에 한 번씩 더 받는다", () => {
  const h = loadDriveSync({ desktop: true });
  h.clock.advance(25_000);
  const t = h.clock.now();
  h.fire("pointerdown");
  h.clock.advance(15_000);
  assert.deepEqual(h.asked(3_000, { from: t }), [0, 4_000, 10_000]);
});

test("입력: PC가 아닌 기기는 60초 넘게 입력이 없었을 때만 받는다 — 읽다가 화면을 넘기는 입력마다 받지 않는다", () => {
  const h = loadDriveSync();
  h.clock.advance(59_000);
  h.fire("touchstart");   // 페이지를 연 뒤 59초
  h.clock.advance(15_000);
  assert.deepEqual(h.asked(3_000), [], "60초가 안 되었다");
  h.clock.advance(46_000);   // 마지막 입력 뒤 61초
  const t = h.clock.now();
  h.fire("touchstart");
  h.clock.advance(15_000);
  assert.deepEqual(h.asked(3_000, { from: t }), [0, 4_000, 10_000]);
});

test("입력: 기준보다 짧게 쉰 뒤의 입력은 받지 않는다 — 입력마다 마지막 입력 시각을 새로 적는다", () => {
  const h = loadDriveSync({ desktop: true });
  h.clock.advance(19_000);
  h.fire("keydown");   // 페이지를 연 뒤 19초
  h.clock.advance(19_000);
  h.fire("touchstart");   // 앞 입력 뒤 19초
  h.clock.advance(19_000);
  h.fire("wheel");
  h.clock.advance(15_000);
  assert.deepEqual(h.asked(3_000), []);
  h.clock.advance(6_000);   // 마지막 입력 뒤 21초
  const t = h.clock.now();
  h.fire("wheel");
  assert.deepEqual(h.asked(3_000, { from: t }), [0]);
});

test("입력: 받는 입력은 pointerdown, keydown, wheel, touchstart이고, pointermove는 정밀한 포인터(PC)에서만 듣는다. 모두 passive다", () => {
  const coarse = loadDriveSync();
  for (const type of ["pointerdown", "keydown", "wheel", "touchstart"]) {
    assert.equal(coarse.listeners[type]?.length, 1, type);
    assert.equal(coarse.listeners[type][0].opts?.passive, true, type);
  }
  assert.equal(coarse.listeners.pointermove, undefined, "터치 기기는 pointermove를 듣지 않는다");

  const fine = loadDriveSync({ desktop: true });
  assert.equal(fine.listeners.pointermove?.length, 1);
  assert.equal(fine.listeners.pointermove[0].opts?.passive, true);
  fine.clock.advance(21_000);
  const t = fine.clock.now();
  fine.fire("pointermove");
  fine.fire("pointermove");   // 바로 뒤의 움직임은 시각만 적는다
  assert.deepEqual(fine.asked(3_000, { from: t }), [0]);
});

test("입력: 가려졌거나 로그인하지 않았으면 받지 않고, 4초와 10초 뒤의 받기도 그때 가려졌거나 로그아웃했으면 하지 않는다", () => {
  const signedOut = loadDriveSync({ desktop: true, signedIn: false });
  signedOut.clock.advance(21_000);
  signedOut.fire("pointerdown");
  signedOut.clock.advance(15_000);
  assert.deepEqual(signedOut.asked(3_000), []);

  const h = loadDriveSync({ desktop: true });
  h.clock.advance(21_000);
  const t = h.clock.now();
  h.fire("pointerdown");
  h.clock.advance(2_000);
  h.document.visibilityState = "hidden";
  h.clock.advance(3_000);   // +4초: 가려졌다
  h.document.visibilityState = "visible";
  h.machine.authenticated = false;
  h.clock.advance(10_000);   // +10초: 로그아웃했다
  assert.deepEqual(h.asked(3_000, { from: t }), [0]);
});

// ── Returning to the app ────────────────────────────────────────────────────

test("앱으로 돌아올 때: pollSync는 보통 동기화를 15초 건너뛰기로, 이어 받기를 3초 건너뛰기로 요청하고, 4초와 10초 뒤에 받는다", () => {
  const h = loadDriveSync();
  h.clock.advance(60_000);
  const t = h.clock.now();
  h.driveSync.pollSync();
  h.clock.advance(15_000);
  assert.deepEqual(h.asked(15_000, { pull: false, from: t }), [0], "보통 동기화(올리기까지)다");
  assert.deepEqual(h.asked(3_000, { from: t }), [0, 4_000, 10_000]);
  const order = h.requests.filter((r) => r.at === t && [15_000, 3_000].includes(r.opts.throttleMs)).map((r) => r.opts.pull === true);
  assert.deepEqual(order, [false, true], "보통 동기화를 먼저 요청한다: 그것이 돌면 받기는 버려지고, 건너뛰면 받기가 돈다");
});

test("앱으로 돌아올 때: 돌아온 것이 입력의 기준이 되어, 바로 뒤의 첫 입력은 다시 받지 않는다", () => {
  const h = loadDriveSync({ desktop: true });
  h.clock.advance(60_000);
  const t = h.clock.now();
  h.driveSync.pollSync();
  h.clock.advance(500);
  h.fire("touchstart");
  h.clock.advance(15_000);
  assert.deepEqual(h.asked(3_000, { from: t }), [0, 4_000, 10_000]);
});

test("뒤따르는 받기는 쌓이지 않는다 — 새로 받기를 시작하면 기다리던 4초와 10초 뒤의 받기를 지우고 다시 잡는다", () => {
  const h = loadDriveSync();
  h.clock.advance(60_000);
  const t = h.clock.now();
  h.driveSync.pollSync();
  h.clock.advance(2_000);
  h.driveSync.pollSync();   // 2초 뒤 다시 돌아왔다
  h.clock.advance(15_000);
  assert.deepEqual(h.asked(3_000, { from: t }), [0, 2_000, 6_000, 12_000], "앞의 뒤따르는 둘은 지워졌다");
  assert.deepEqual(h.asked(15_000, { pull: false, from: t }), [0, 2_000]);
});

// ── Reading position ────────────────────────────────────────────────────────

/** The sync requests scheduleUpload made (no options), as times relative to `from`. */
const uploads = (h, from) => h.requests.filter((r) => r.opts === undefined).map((r) => r.at - from);
const positionLogs = (h) => h.log.filter((e) => e.event === "LOCAL_CHANGE" && e.reason === "position-idle");

test("읽던 위치: 마지막 저장 10초 뒤에 position-idle로 동기화를 요청한다(scheduleUpload의 300ms 뒤)", () => {
  const h = loadDriveSync();
  h.clock.advance(120_000);
  const t = h.clock.now();
  h.driveSync.positionSaved();
  h.clock.advance(9_999);
  assert.deepEqual(uploads(h, t), []);
  h.clock.advance(1_000);
  assert.deepEqual(uploads(h, t), [10_300]);
  assert.equal(positionLogs(h).length, 1);
});

test("읽던 위치: 10초 안에 다시 저장하면 10초를 다시 센다 — 타이머는 하나다", () => {
  const h = loadDriveSync();
  h.clock.advance(120_000);
  const t = h.clock.now();
  h.driveSync.positionSaved();
  h.clock.advance(6_000);
  h.driveSync.positionSaved();
  h.clock.advance(6_000);
  h.driveSync.positionSaved();
  h.clock.advance(30_000);
  assert.deepEqual(uploads(h, t), [22_300]);
  assert.equal(positionLogs(h).length, 1);
});

test("읽던 위치: 올릴 수 있는 동기화를 마친 지 1분이 안 되었으면 1분이 될 때 요청한다", () => {
  const h = loadDriveSync();
  h.clock.advance(120_000);
  const t = h.clock.now();
  h.full.startedAt = t - 2_000;
  h.full.endedAt = t - 1_000;   // 저장 직전에 끝난 보통 동기화(그 동기화는 이 저장을 담지 않았다)
  h.driveSync.positionSaved();
  h.clock.advance(58_000);
  assert.deepEqual(uploads(h, t), []);
  h.clock.advance(10_000);
  assert.deepEqual(uploads(h, t), [59_300]);
});

test("읽던 위치: 저장 뒤에 시작한 보통 동기화가 있으면 요청하지 않는다 — 그 동기화가 위치를 올렸다", () => {
  const h = loadDriveSync();
  h.clock.advance(120_000);
  const t = h.clock.now();
  h.driveSync.positionSaved();
  h.clock.advance(3_000);
  h.full.startedAt = h.clock.now();   // 맨 아래 동기화 등, 성공했다
  h.full.okStartedAt = h.full.startedAt;
  h.full.endedAt = h.clock.now() + 1_500;
  h.clock.advance(120_000);
  assert.deepEqual(uploads(h, t), []);
  assert.equal(positionLogs(h).length, 0);
});

test("읽던 위치: 저장 뒤에 시작한 보통 동기화가 실패했으면 그대로 요청한다(1분 간격은 지킨다)", () => {
  const h = loadDriveSync();
  h.clock.advance(120_000);
  const t = h.clock.now();
  h.driveSync.positionSaved();
  h.clock.advance(3_000);
  h.full.startedAt = h.clock.now();   // 시작했지만 실패해 okStartedAt은 그대로다
  h.full.endedAt = h.clock.now() + 1_000;
  h.clock.advance(120_000);
  assert.deepEqual(uploads(h, t), [64_300], "실패한 동기화가 끝난 때부터 1분 뒤");
  assert.equal(positionLogs(h).length, 1);
});

test("읽던 위치: 저장 뒤에 시작한 보통 동기화가 아직 도는 중이면 10초 뒤에 다시 보고, 성공했으면 요청하지 않는다", () => {
  const h = loadDriveSync();
  h.clock.advance(120_000);
  const t = h.clock.now();
  h.full.endedAt = t - 90_000;
  h.driveSync.positionSaved();
  h.clock.advance(3_000);
  h.full.startedAt = h.clock.now();   // 도는 중: 끝난 때는 앞 사이클의 것이다
  h.clock.advance(12_000);   // +15초: 10초가 지났을 때 아직 돌고 있었다
  h.full.endedAt = h.clock.now();
  h.full.okStartedAt = h.full.startedAt;   // 성공했다
  h.clock.advance(120_000);
  assert.deepEqual(uploads(h, t), []);
});

test("읽던 위치: 가려진 동안 10초가 지나 건너뛴 위치는 앱으로 돌아올 때 보통 동기화를 건너뛰어도 올린다(1분 간격은 지킨다)", () => {
  const h = loadDriveSync();
  h.clock.advance(120_000);
  const t = h.clock.now();
  h.full.startedAt = h.full.okStartedAt = t - 31_000;
  h.full.endedAt = t - 30_000;
  h.driveSync.positionSaved();
  h.clock.advance(3_000);
  h.document.visibilityState = "hidden";
  h.clock.advance(9_000);   // +12초: 가려진 동안 10초가 지났다
  assert.deepEqual(uploads(h, t), []);
  h.document.visibilityState = "visible";
  h.driveSync.pollSync();   // 상태 기계 대역은 사이클을 시작하지 않는다(15초 건너뛰기에 걸린 경우)
  h.clock.advance(60_000);
  assert.deepEqual(uploads(h, t), [30_300], "앞 보통 동기화가 끝나고 1분 뒤");
});

test("읽던 위치: 로그인하지 않았으면 타이머를 잡지 않고, 때가 되었을 때 가려졌거나 로그아웃했으면 요청하지 않는다", () => {
  const signedOut = loadDriveSync({ signedIn: false });
  const pending = signedOut.clock.pending();
  signedOut.driveSync.positionSaved();
  assert.equal(signedOut.clock.pending(), pending, "타이머를 잡지 않는다");

  const hidden = loadDriveSync();
  hidden.clock.advance(120_000);
  const t = hidden.clock.now();
  hidden.driveSync.positionSaved();
  hidden.document.visibilityState = "hidden";
  hidden.clock.advance(20_000);
  hidden.document.visibilityState = "visible";
  hidden.clock.advance(60_000);
  assert.deepEqual(uploads(hidden, t), [], "가려진 동안의 위치는 앱으로 돌아올 때 올라간다");

  const out = loadDriveSync();
  out.clock.advance(120_000);
  const t2 = out.clock.now();
  out.driveSync.positionSaved();
  out.machine.authenticated = false;
  out.clock.advance(20_000);
  assert.deepEqual(uploads(out, t2), []);
});

// ── hasSynced (새 주소 안내, ADR-113 §2) ────────────────────────────────────

test("hasSynced: 올린 뒤에 바꾼 것이 있으면 그것까지 올린 동기화가 끝나야 참이다 — 연결이 없는 동안의 편집도 센다", () => {
  const h = loadDriveSync();
  h.clock.advance(1_000);
  assert.equal(h.driveSync.hasSynced(), false, "아직 올린 동기화가 없다");
  h.full.okStartedAt = h.clock.now();
  h.clock.advance(1_000);
  assert.equal(h.driveSync.hasSynced(), true);
  h.driveSync.scheduleUpload();
  assert.equal(h.driveSync.hasSynced(), false, "편집이 이 기기에만 있다");
  h.clock.advance(5_000);
  assert.equal(h.driveSync.hasSynced(), false, "올리기가 실패했다");
  h.full.okStartedAt = h.clock.now();
  assert.equal(h.driveSync.hasSynced(), true);
  h.clock.advance(1_000);
  h.machine.authenticated = false;
  h.driveSync.scheduleUpload();
  assert.equal(h.driveSync.hasSynced(), false, "토큰이 없는 동안의 편집");
});

test("uploadFailing: 이 페이지에서 끝난 동기화가 모두 실패했을 때만 참이다 — 첫 업로드가 느리거나 연결이 없는 동안은 아니다(ADR-113 §7)", () => {
  const h = loadDriveSync();
  assert.equal(h.driveSync.uploadFailing(), false, "아직 시작하지 않았다");
  h.full.startedAt = 1_000;
  assert.equal(h.driveSync.uploadFailing(), false, "첫 업로드가 실행 중이다");
  h.full.endedAt = 2_000;
  assert.equal(h.driveSync.uploadFailing(), true);
  h.full.startedAt = 3_000;
  assert.equal(h.driveSync.uploadFailing(), true, "다시 시도하는 동안 단추가 깜박이지 않는다");
  h.machine.getState = () => "OFFLINE";
  assert.equal(h.driveSync.uploadFailing(), false, "연결이 없으면 다시 연결할 수도 없다");
  h.machine.getState = () => "IDLE";
  h.full.okStartedAt = 3_000;
  h.full.endedAt = 4_000;
  assert.equal(h.driveSync.uploadFailing(), false);
});
