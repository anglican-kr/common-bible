// ── Unit tests for js/app/bars.js ───────────────────────────────────────────
// Run with: node --test tests/unit/bars.test.js
//
// Loads helpers.js and bars.js into one page over the DOM stub shared with helpers.test.js (dom-stub.js). The elements
// are made with helpers.js `el`; their box is the stub's (`_height`, `_docTop`).
//
// Sections:
//   - barBottom · barShift · watchBar · onBarResize (the top bar's measured bottom for JS, how far iOS has moved it down
//     (known-issues §88), its height as `--top-bar-h` for CSS, the one observer of its size and what follows it)
//   - scrollUnderBar (a target right under the top bar, placed again on the next frame unless the reader has scrolled)
//   - bottomBarsTop · barsTopOf (where the bars at the bottom of the screen start covering the page: the notice stack sits
//     above it, the reading tracker leaves out what is below it)

import { test } from "node:test";
import assert from "node:assert/strict";
import { loadPage, withBar, pinnedBar } from "./dom-stub.js";

/** @param {{ anchoring?: boolean }} [opts] */
function loadHelpers(opts = {}) {
  return loadPage(opts);
}

// ── barBottom · barShift · watchBar · onBarResize ──────────────────────────────────────

test("barBottom: 상단 바 묶음(#sticky-group)의 아래쪽을 호출할 때마다 잰다 — 높이가 바뀌면 바로 따라간다", () => {
  const h = loadHelpers();
  const bar = withBar(h);
  assert.equal(h.bars.barBottom(), 122.5);
  bar._height = 60;   // 데스크톱에서 윗줄이 접혔다
  assert.equal(h.bars.barBottom(), 60);
});

test("barBottom: 상단 바가 없으면 0 — 가린 곳이 없다", () => {
  assert.equal(loadHelpers().bars.barBottom(), 0);
});

test("barShift: iOS가 보이는 영역을 내린 동안 tabbar.js가 :root 에 넣은 --vv-shift(px) — 상단 바 아래에 두는 판은 barBottom()에서 이만큼 뺀다(known-issues §88)", () => {
  const h = loadHelpers();
  const props = /** @type {Record<string, string>} */ ({ "--vv-shift": "142px" });
  h.dom.document.documentElement.style = { getPropertyValue: (k) => props[k] ?? "" };
  assert.equal(h.bars.barShift(), 142);
  props["--vv-shift"] = "24.5px";
  assert.equal(h.bars.barShift(), 24.5);
});

test("barShift: 어긋나지 않았으면(--vv-shift 없음) 0", () => {
  const h = loadHelpers();
  h.dom.document.documentElement.style = { getPropertyValue: () => "" };
  assert.equal(h.bars.barShift(), 0);
});

/** 상단 바를 지켜보는 관찰을 기록하는 ResizeObserver 대역. `fire()`는 브라우저가 크기를 알리는 때다. */
function fakeBarObserver(h) {
  /** @type {Array<{ cb: Function, target: any, opts: any }>} */
  const observers = [];
  h.ctx.ResizeObserver = class {
    constructor(cb) { this.cb = cb; }
    observe(target, opts) { observers.push({ cb: this.cb, target, opts }); }
  };
  const props = /** @type {Record<string, string>} */ ({});
  h.dom.document.documentElement.style = { setProperty(k, v) { props[k] = v; } };
  return { observers, props, fire: () => observers[0].cb([]) };
}

test("watchBar: 상단 바의 높이를 :root 의 --top-bar-h 에 넣고 높이가 바뀔 때마다 고친다 — 테두리 상자를 지켜봐 상태 표시줄 여백도 센다", () => {
  const h = loadHelpers();
  const bar = withBar(h);
  const o = fakeBarObserver(h);
  h.bars.watchBar();
  assert.equal(o.observers.length, 1);
  assert.equal(o.observers[0].target, bar);
  assert.deepEqual({ ...o.observers[0].opts }, { box: "border-box" });
  o.fire();   // 브라우저가 첫 크기를 알린다(첫 화면을 그리기 전)
  assert.equal(o.props["--top-bar-h"], "122.5px");
  bar._height = 60;
  o.fire();
  assert.equal(o.props["--top-bar-h"], "60px");
});

test("watchBar: 상단 바나 ResizeObserver 가 없으면 아무것도 하지 않는다", () => {
  const h = loadHelpers();
  h.bars.watchBar();   // ResizeObserver 없음 — 던지지 않는다
  let made = 0;
  h.ctx.ResizeObserver = class { constructor() { made++; } observe() {} };
  h.bars.watchBar();   // 상단 바 없음
  assert.equal(made, 0);
});

test("onBarResize: 상단 바의 크기가 바뀔 때마다 받은 함수를 받은 차례로 부른다 — --top-bar-h 를 고친 뒤라 CSS도 새 높이다. 구독할 때는 부르지 않는다", () => {
  const h = loadHelpers();
  const bar = withBar(h);
  const o = fakeBarObserver(h);
  h.bars.watchBar();
  /** @type {string[]} */
  const calls = [];
  h.bars.onBarResize(() => calls.push(`a ${o.props["--top-bar-h"]}`));
  h.bars.onBarResize(() => calls.push("b"));
  assert.deepEqual(calls, []);
  bar._height = 80;
  o.fire();
  assert.deepEqual(calls, ["a 80px", "b"]);
  // 관찰을 시작하기 전에 구독한 것도 받는다(앱이 시작할 때 첫 화면보다 먼저 시작하지만, 차례에 기대지 않는다)
  const h2 = loadHelpers();
  withBar(h2);
  const o2 = fakeBarObserver(h2);
  let early = 0;
  h2.bars.onBarResize(() => { early++; });
  h2.bars.watchBar();
  o2.fire();
  assert.equal(early, 1);
});

test("onBarResize: 돌려준 함수나 signal 의 중단으로 멈춘다. 같은 함수를 두 번 받으면 따로 멈춘다. 이미 중단된 signal 이면 받지 않는다", () => {
  const h = loadHelpers();
  withBar(h);
  const o = fakeBarObserver(h);
  h.bars.watchBar();
  let n = 0;
  const fn = () => { n++; };
  const stopFirst = h.bars.onBarResize(fn);
  h.bars.onBarResize(fn);
  o.fire();
  assert.equal(n, 2);
  stopFirst();
  o.fire();
  assert.equal(n, 3);   // 둘째 구독은 남는다

  let m = 0;
  const listening = new AbortController();
  h.bars.onBarResize(() => { m++; }, { signal: listening.signal });
  o.fire();
  listening.abort();
  o.fire();
  assert.equal(m, 1);

  let late = 0;
  h.bars.onBarResize(() => { late++; }, { signal: listening.signal });
  o.fire();
  assert.equal(late, 0);
});

test("onBarResize: 같은 알림 안에서 앞의 함수가 멈춘 구독은 그 알림에서도 부르지 않는다 — 판이 툴팁을 닫으면 툴팁은 따라가지 않는다", () => {
  const h = loadHelpers();
  withBar(h);
  const o = fakeBarObserver(h);
  h.bars.watchBar();
  let tooltip = 0;
  /** @type {() => void} */
  let stopTooltip = () => {};
  h.bars.onBarResize(() => { stopTooltip(); });
  stopTooltip = h.bars.onBarResize(() => { tooltip++; });
  o.fire();
  assert.equal(tooltip, 0);
});

test("onBarResize: 한 함수가 던져도 나머지는 불리고, 던진 오류는 따로 다시 던져 알린다", () => {
  const h = loadHelpers();
  withBar(h);
  const o = fakeBarObserver(h);
  /** @type {Function[]} */
  const queued = [];
  h.ctx.queueMicrotask = (cb) => { queued.push(cb); };
  h.bars.watchBar();
  let after = 0;
  h.bars.onBarResize(() => { throw new Error("판이 없다"); });
  h.bars.onBarResize(() => { after++; });
  o.fire();
  assert.equal(after, 1);
  assert.equal(queued.length, 1);
  assert.throws(() => queued[0](), /판이 없다/);
});

// ── scrollUnderBar ──────────────────────────────────────────────────────────

/**
 * scrollUnderBar 가 쓰는 브라우저 기능 — 다음 프레임, 창의 이벤트(AbortSignal 로 떼어 낸다). 상단 바는 고정(높이 60 — 데스크톱의
 * 한 줄 상단 바, ADR-043)이고 대상은 문서 2000. 상단 바가 접히지 않으므로 접힘을 기다리는 타이머는 없다.
 */
function scrollEnv(h) {
  const frames = /** @type {Function[]} */ ([]);
  const timers = /** @type {Array<{ cb: Function, ms: number }>} */ ([]);
  const winListeners = new Map();
  h.ctx.requestAnimationFrame = (cb) => { frames.push(cb); return frames.length; };
  h.ctx.setTimeout = (cb, ms) => { timers.push({ cb, ms }); return timers.length; };
  h.ctx.AbortController = AbortController;
  h.ctx.addEventListener = (type, fn, opts) => {
    if (!winListeners.has(type)) winListeners.set(type, new Set());
    winListeners.get(type).add(fn);
    opts?.signal?.addEventListener("abort", () => winListeners.get(type).delete(fn));
  };
  const bar = pinnedBar(h, 60);
  const target = h.helpers.el("span", { className: "verse" });
  target._docTop = 2000;
  target.isConnected = true;
  return {
    bar, target, frames, timers,
    input(type) { for (const fn of [...(winListeners.get(type) ?? [])]) fn({ type }); },
    listening() { return [...winListeners].filter(([, fns]) => fns.size).map(([type]) => type).sort(); },
  };
}

test("scrollUnderBar: 대상의 위쪽을 상단 바 바로 아래에 두고(즉시 스크롤), 다음 프레임에 한 번 더 맞춘다", () => {
  const h = loadHelpers();
  const env = scrollEnv(h);
  h.bars.scrollUnderBar(env.target);
  assert.equal(env.target.getBoundingClientRect().top, 60);
  assert.deepEqual(h.dom.view.scrolls, [{ y: 1940, behavior: "instant" }]);
  assert.equal(env.frames.length, 1);
  env.frames[0]();
  assert.equal(env.target.getBoundingClientRect().top, 60);
});

test("scrollUnderBar: 다음 프레임에 상단 바의 높이가 달라져 있으면(웹 글꼴, 이어 읽기 배너) 그 높이에 다시 맞춘다", () => {
  const h = loadHelpers();
  const env = scrollEnv(h);
  h.bars.scrollUnderBar(env.target);
  env.bar._height = 72;
  env.frames[0]();
  assert.equal(env.target.getBoundingClientRect().top, 72);
});

test("scrollUnderBar: 남길 거리를 함수로 주면 둘 때마다 다시 읽는다(달력이 밀어 낸 길이가 다음 프레임 전에 바뀐다, known-issues §90)", () => {
  const h = loadHelpers();
  const env = scrollEnv(h);
  let below = 40;
  h.bars.scrollUnderBar(env.target, () => below);
  assert.equal(env.target.getBoundingClientRect().top, 100);
  below = 86;
  env.frames[0]();
  assert.equal(env.target.getBoundingClientRect().top, 146);
});

test("scrollUnderBar: 그사이 독자가 스크롤을 시작했으면(휠 · 터치 · 포인터 · 키) 다시 맞추지 않는다", () => {
  for (const type of ["wheel", "touchstart", "pointerdown", "keydown"]) {
    const h = loadHelpers();
    const env = scrollEnv(h);
    h.bars.scrollUnderBar(env.target);
    env.input(type);
    env.bar._height = 72;
    env.frames[0]();
    assert.equal(h.dom.view.scrolls.length, 1, type);
  }
});

test("scrollUnderBar: 다음 프레임 뒤에는 기다리지 않는다 — 창의 이벤트 처리기를 떼고 타이머도 없다(상단 바가 접히지 않는다, ADR-043 §1)", () => {
  const h = loadHelpers();
  const env = scrollEnv(h);
  h.bars.scrollUnderBar(env.target);
  assert.deepEqual(env.listening(), ["keydown", "pointerdown", "touchstart", "wheel"]);
  env.frames[0]();
  assert.deepEqual(env.listening(), []);
  assert.deepEqual(env.timers, []);
  assert.equal(env.frames.length, 1);
});

// ── bottomBarsTop · barsTopOf ───────────────────────────────────────────────

const box = (top, bottom) => ({ top, bottom, height: bottom - top });

test("barsTopOf: 화면 아래쪽 절반의 막대 가운데 가장 위의 것의 위쪽 — 탭 독, 그 위에 뜬 오디오 바와 이어 읽기 알약, 선택 바 위의 카운트 칩", () => {
  const h = loadHelpers();
  const { barsTopOf } = h.bars;
  assert.equal(barsTopOf([box(740, 800)], 800), 740);                    // 탭 독
  assert.equal(barsTopOf([box(740, 800), box(680, 736)], 800), 680);     // 탭 독 위의 오디오 바
  assert.equal(barsTopOf([box(780, 840), box(712, 772)], 844), 712);     // 390×844 세로의 이어 읽기 알약은 독 위의 따로 된 줄
  assert.equal(barsTopOf([box(600, 660), box(554, 592)], 664), 554);     // 선택 바 위의 카운트 칩
});

test("barsTopOf: 막대가 없으면 화면 높이 — 숨은 막대(빈 상자), 화면 위쪽 절반의 상자, 화면 밖의 상자는 세지 않는다", () => {
  const h = loadHelpers();
  const { barsTopOf } = h.bars;
  assert.equal(barsTopOf([], 800), 800);
  assert.equal(barsTopOf([box(0, 0)], 800), 800);                          // display: none
  assert.equal(barsTopOf([box(56, 100), box(600, 660)], 664), 600);       // 큰 화면의 이어 읽기 배너는 헤더 아래에 붙어 있다
  assert.equal(barsTopOf([box(1200, 1260)], 800), 800);                    // 화면 아래 밖
  assert.equal(barsTopOf([{ top: NaN, height: NaN }, box(700, 760)], 800), 700);
});

test("bottomBarsTop: 목록의 막대를 호출할 때마다 잰다 — 절 선택 바와 카운트 칩도 막대다(읽은 시간에서 그 뒤의 절을 뺀다, 2026-12-07)", () => {
  const h = loadHelpers();
  const rect = (el, top, bottom) => { el.getBoundingClientRect = () => box(top, bottom); return el; };
  const dock = rect(h.helpers.el("div", { id: "tab-dock" }), 740, 800);
  rect(h.helpers.el("div", { id: "audio-bar" }), 0, 0);                    // 숨은 오디오 바
  rect(h.helpers.el("div", { id: "sticky-group" }), 0, 60);                // 상단 바는 목록에 없다
  assert.equal(h.bars.bottomBarsTop(), 740);
  // 절 선택 모드: 탭 독은 숨고 선택 바와 그 위의 카운트 칩이 뜬다
  rect(dock, 0, 0);
  rect(h.helpers.el("div", { id: "verse-select-bar" }), 736, 796);
  rect(h.helpers.el("div", { id: "verse-select-count" }), 700, 728);
  assert.equal(h.bars.bottomBarsTop(), 700);
  // 이어 읽기 알약(클래스로 찾는다)
  const h2 = loadHelpers();
  rect(h2.helpers.el("div", { className: "resume-banner" }), 668, 728);
  assert.equal(h2.bars.bottomBarsTop(), 668);
  // 막대가 없으면 화면 높이
  assert.equal(loadHelpers().bars.bottomBarsTop(), 800);
});
