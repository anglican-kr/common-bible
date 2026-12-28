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
//   - viewportShift · layoutSurplus · bottomShift · isTextEntry (VIEWPORT, sliced out and run alone): how far the bars are
//     moved to stay on the visible page while iOS has slid it (known-issues §88, §93), and the html.vv-shifted rules in
//     style.css that move them. Moved here with the code from tabbar.test.js on 2026-12-11.

import { test } from "node:test";
import assert from "node:assert/strict";
import { loadPage, withBar, pinnedBar } from "./dom-stub.js";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BARS_SOURCE = fs.readFileSync(path.resolve(__dirname, "../../js/app/bars.js"), "utf8");

/** The pure block between `// ── BEGIN name ──` and `// ── END name ──` in bars.js. @param {string} name */
function extractBarsBlock(name) {
  const begin = `// ── BEGIN ${name} ──`;
  const end = `// ── END ${name} ──`;
  const startIdx = BARS_SOURCE.indexOf(begin);
  const endIdx = BARS_SOURCE.indexOf(end);
  if (startIdx < 0 || endIdx < 0) throw new Error(`marker block ${name} not found in js/app/bars.js`);
  return BARS_SOURCE.slice(startIdx, endIdx + end.length);
}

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

test("barShift: iOS가 보이는 영역을 내린 동안 applyViewportShift가 :root에 넣은 --vv-shift(px) — 상단 바 아래에 두는 판은 barBottom()에서 이만큼 뺀다(known-issues §88)", () => {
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

test("bottomBarShift: 하단 막대를 옮긴 길이(--vv-bottom-shift, px) — 기준 영역이 긴 동안은 음수(위로, known-issues §93)", () => {
  const h = loadHelpers();
  const props = /** @type {Record<string, string>} */ ({ "--vv-shift": "0px", "--vv-bottom-shift": "-62px" });
  h.dom.document.documentElement.style = { getPropertyValue: (k) => props[k] ?? "" };
  assert.equal(h.bars.bottomBarShift(), -62);
  assert.equal(h.bars.barShift(), 0);
  props["--vv-bottom-shift"] = "142px";
  assert.equal(h.bars.bottomBarShift(), 142);
});

test("bottomBarShift: 어긋나지 않았으면(--vv-bottom-shift 없음) 0", () => {
  const h = loadHelpers();
  h.dom.document.documentElement.style = { getPropertyValue: () => "" };
  assert.equal(h.bars.bottomBarShift(), 0);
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

test("bottomBarsTop: 목록의 막대를 호출할 때마다 잰다 — 북마크 선택 바와 카운트 칩도 막대다(읽은 시간에서 그 뒤의 절을 뺀다, 2026-12-07)", () => {
  const h = loadHelpers();
  const rect = (el, top, bottom) => { el.getBoundingClientRect = () => box(top, bottom); return el; };
  const dock = rect(h.helpers.el("div", { id: "tab-dock" }), 740, 800);
  rect(h.helpers.el("div", { id: "audio-bar" }), 0, 0);                    // 숨은 오디오 바
  rect(h.helpers.el("div", { id: "sticky-group" }), 0, 60);                // 상단 바는 목록에 없다
  assert.equal(h.bars.bottomBarsTop(), 740);
  // 선택 바와 그 위의 카운트 칩도 막대다
  rect(dock, 0, 0);
  rect(h.helpers.el("div", { id: "bm-select-bar" }), 736, 796);
  rect(h.helpers.el("div", { id: "bm-select-count" }), 700, 728);
  assert.equal(h.bars.bottomBarsTop(), 700);
  // 절 선택 바는 고른 절 가까이에 뜨는 바라 화면 아래의 막대가 아니다(ADR-096 §7)
  rect(h.helpers.el("div", { id: "verse-select-bar" }), 600, 644);
  assert.equal(h.bars.bottomBarsTop(), 700);
  // 막대가 없으면 화면 높이
  assert.equal(loadHelpers().bars.bottomBarsTop(), 800);
});

// ── VIEWPORT — iOS가 상단 바와 하단 막대를 화면에서 밀어 낸 길이(known-issues §88) ──────────
// 순수 함수 — 자유 변수 없이 vm 에서 단독 실행.

function viewportCtx() {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(extractBarsBlock("VIEWPORT"), ctx, { filename: "bars-viewport.js" });
  return ctx;
}

test("viewportShift: 확대하지 않았고 입력 중이 아닌데 보이는 영역이 내려가 있으면 그 길이 — 2026-11-30 아이폰 보고의 142px", () => {
  const { viewportShift } = viewportCtx();
  assert.equal(viewportShift({ offsetTop: 142, scale: 1 }, false), 142);
  assert.equal(viewportShift({ offsetTop: 24.5, scale: 1 }, false), 24.5);
});

test("viewportShift: 어긋나지 않았으면 0 — 1px 아래의 차이는 셈하지 않는다", () => {
  const { viewportShift } = viewportCtx();
  assert.equal(viewportShift({ offsetTop: 0, scale: 1 }, false), 0);
  assert.equal(viewportShift({ offsetTop: 0.4, scale: 1 }, false), 0);
});

test("viewportShift: 입력 중이면 0 — 키보드가 떠 있을 때 iOS가 입력창을 보이려고 내린 것은 정상이다", () => {
  const { viewportShift } = viewportCtx();
  assert.equal(viewportShift({ offsetTop: 300, scale: 1 }, true), 0);
});

test("viewportShift: 손가락으로 확대한 동안은 0 — 확대한 화면을 옮기면 막대는 제자리에 있는 것이 맞다", () => {
  const { viewportShift } = viewportCtx();
  assert.equal(viewportShift({ offsetTop: 300, scale: 1.5 }, false), 0);
  assert.equal(viewportShift({ offsetTop: 300, scale: 1.005 }, false), 300);
});

test("viewportShift: visualViewport가 없는 브라우저는 0", () => {
  const { viewportShift } = viewportCtx();
  assert.equal(viewportShift(null, false), 0);
  assert.equal(viewportShift(undefined, false), 0);
});

// 2026-12-03에 받은 아이폰 화면 진단(known-issues §93): innerHeight 812, 고정 위치의 기준 영역 874, 보이는 영역은 0과 62 사이를 오르내린다.
// 그때 탭 바는 어느 자리에서든 보이는 화면의 아래 끝보다 62pt 아래에 있었다.
test("layoutSurplus: 홈 화면 앱에서 고정 위치의 기준 영역이 창보다 긴 만큼 — 받은 진단의 874와 812는 62", () => {
  const { layoutSurplus } = viewportCtx();
  assert.equal(layoutSurplus({ scale: 1 }, 874, 812, true, false), 62);
  assert.equal(layoutSurplus(null, 874, 812, true, false), 62);
});

test("layoutSurplus: 같거나 기준 영역이 짧으면 0 — 1px 아래의 차이는 셈하지 않는다", () => {
  const { layoutSurplus } = viewportCtx();
  assert.equal(layoutSurplus({ scale: 1 }, 812, 812, true, false), 0);
  assert.equal(layoutSurplus({ scale: 1 }, 812.4, 812, true, false), 0);
  assert.equal(layoutSurplus({ scale: 1 }, 760, 812, true, false), 0);
});

// 값을 받은 곳은 아이폰 홈 화면 앱뿐이다. 브라우저 탭에서는 브라우저의 막대가, 입력 중에는 키보드가 같은 차이를 만들 수 있다.
test("layoutSurplus: 홈 화면 앱이 아니거나 입력 중이면 0", () => {
  const { layoutSurplus } = viewportCtx();
  assert.equal(layoutSurplus({ scale: 1 }, 874, 812, false, false), 0);
  assert.equal(layoutSurplus({ scale: 1 }, 874, 812, true, true), 0);
});

test("layoutSurplus: 상태 표시줄보다 큰 차이(100px 이상)는 이 상태가 아니다 — 키보드 높이 336은 0", () => {
  const { layoutSurplus } = viewportCtx();
  assert.equal(layoutSurplus({ scale: 1 }, 874, 538, true, false), 0);
  assert.equal(layoutSurplus({ scale: 1 }, 874, 774, true, false), 0);
  assert.equal(layoutSurplus({ scale: 1 }, 874, 775, true, false), 99);
});

test("layoutSurplus: 손가락으로 확대한 동안과 높이를 재지 못한 때는 0", () => {
  const { layoutSurplus } = viewportCtx();
  assert.equal(layoutSurplus({ scale: 2 }, 874, 812, true, false), 0);
  assert.equal(layoutSurplus({ scale: 1 }, 0, 812, true, false), 0);
  assert.equal(layoutSurplus({ scale: 1 }, 874, 0, true, false), 0);
  assert.equal(layoutSurplus({ scale: 1 }, NaN, 812, true, false), 0);
  assert.equal(layoutSurplus({ scale: 1 }, 874, undefined, true, false), 0);
});

test("bottomShift: 하단 막대는 내려간 길이에서 기준 영역이 긴 만큼을 뺀다 — 받은 진단의 세 자리에서 모두 보이는 화면의 아래 끝", () => {
  const { viewportShift, layoutSurplus, bottomShift } = viewportCtx();
  // 보이는 화면의 아래 끝(기준 영역의 좌표) = offsetTop + 812, 옮긴 막대의 아래 끝 = 874 + bottomShift
  for (const offsetTop of [0, 42, 62]) {
    const vv = { offsetTop, scale: 1 };
    const moved = bottomShift(viewportShift(vv, false), layoutSurplus(vv, 874, 812, true, false));
    assert.equal(874 + moved, offsetTop + 812, `offsetTop ${offsetTop}`);
  }
  assert.equal(bottomShift(0, 62), -62);
  assert.equal(bottomShift(62, 62), 0);
});

test("bottomShift: 기준 영역이 길지 않으면 상단 바와 같은 길이 — known-issues §88의 142px", () => {
  const { bottomShift } = viewportCtx();
  assert.equal(bottomShift(142, 0), 142);
  assert.equal(bottomShift(0, 0), 0);
});

test("isTextEntry: 키보드나 고르기 판을 띄우는 칸만 — 글자 입력, 검색, 여러 줄, 편집 가능한 영역, 고르기", () => {
  const { isTextEntry } = viewportCtx();
  const input = (type) => ({ tagName: "INPUT", type, isContentEditable: false });
  for (const type of ["text", "search", "email", "number", "url", "password", ""]) assert.equal(isTextEntry(input(type)), true, type);
  assert.equal(isTextEntry({ tagName: "TEXTAREA", isContentEditable: false }), true);
  assert.equal(isTextEntry({ tagName: "SELECT", isContentEditable: false }), true);
  assert.equal(isTextEntry({ tagName: "DIV", isContentEditable: true }), true);
});

test("isTextEntry: 키보드를 띄우지 않는 칸과 단추, 포커스가 없을 때는 거짓", () => {
  const { isTextEntry } = viewportCtx();
  const input = (type) => ({ tagName: "INPUT", type, isContentEditable: false });
  for (const type of ["checkbox", "radio", "button", "submit", "reset", "range", "color", "file", "image", "hidden"]) {
    assert.equal(isTextEntry(input(type)), false, type);
  }
  assert.equal(isTextEntry({ tagName: "BUTTON", isContentEditable: false }), false);
  assert.equal(isTextEntry({ tagName: "BODY", isContentEditable: false }), false);
  assert.equal(isTextEntry(null), false);
});

// 상단 바와 화면 아래의 막대가 모두 같은 길이만큼 내려와야 한다. 하나라도 빠지면 그것만 제자리에서 떨어져 보인다.
test("style.css: 어긋난 동안(html.vv-shifted) 상단 바는 고정 자리를, 하단 막대는 옮기기를 그 길이만큼 내린다", () => {
  const css = fs.readFileSync(path.resolve(__dirname, "../../css/style.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  /** @type {Array<[string, string]>} [selector, declarations] for every rule whose selector names html.vv-shifted (a selector may have several, in different @media) */
  const rules = [];
  for (const m of css.matchAll(/([^{}]*html\.vv-shifted[^{}]*)\{([^{}]*)\}/g)) {
    for (const sel of m[1].split(",")) rules.push([sel.trim(), m[2]]);
  }
  const decl = (needle) => [...rules].filter(([sel]) => sel.includes(needle)).map(([, d]) => d.replace(/\s+/g, " "));
  assert.ok(decl("#sticky-group").some((d) => /top: var\(--vv-shift\)/.test(d)), "#sticky-group top");
  assert.ok(decl(".cal-week").some((d) => /top: calc\(var\(--top-bar-h, 0px\) \+ var\(--vv-shift\)\)/.test(d)), ".cal-week top");
  // 상단 바 아래에 두는 것(내려오는 패널과 그 뒤의 바탕, 덮지 않는 오른쪽 패널, ADR-097 §3)도 같은 옮기기로 상단 바를 따라간다. 자리는 barShift()를 빼고 잡는다.
  for (const bar of [".drop-panel", ".drop-backing", ".side-panel"]) {
    assert.ok(decl(bar).some((d) => /translate: 0 var\(--vv-shift\)/.test(d)), bar);
  }
  // 화면 아래의 막대는 아래 값으로 옮긴다. 상단 바의 값으로 옮기면 기준 영역이 긴 동안 그 차이만큼 화면 밖에 놓인다(known-issues §93).
  for (const bar of ["#tab-dock", "#audio-bar", "#bm-select-bar", "#notice-stack", "#cite-coachmark"]) {
    assert.ok(decl(bar).some((d) => /translate: 0 var\(--vv-bottom-shift\)/.test(d)), bar);
    assert.ok(!decl(bar).some((d) => /var\(--vv-shift\)/.test(d)), `${bar} must not read --vv-shift`);
  }
});

// 큰 화면의 플레이어(ADR-100)는 고정 위치다. 화면 아래에 있으면 하단 막대처럼, 상단 바 아래에 자리를 잡았으면 상단 바처럼 옮긴다.
// 빠지면 iPad에서 플레이어가 화면 가운데로 올라간다(옛 오디오 바의 사용자 보고 2026-12-02, known-issues §88).
test("style.css: 큰 화면의 플레이어는 어긋난 동안 처음 자리에서는 아래 값으로, 위로 옮기거나 붙였으면 상단 바의 값으로 옮긴다", () => {
  const css = fs.readFileSync(path.resolve(__dirname, "../../css/style.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  /** Bodies of the top-level @media blocks whose condition is exactly `cond`. */
  const mediaBodies = (cond) => {
    const bodies = [];
    const head = `@media ${cond} {`;
    for (let at = css.indexOf(head); at !== -1; at = css.indexOf(head, at + 1)) {
      // Skip a block nested in another (e.g. inside the small-screen query, where it could never apply).
      const before = css.slice(0, at);
      if ((before.match(/\{/g) || []).length !== (before.match(/\}/g) || []).length) continue;
      let depth = 0;
      let i = at + head.length - 1;
      for (; i < css.length; i++) {
        if (css[i] === "{") depth++;
        else if (css[i] === "}" && --depth === 0) break;
      }
      bodies.push(css.slice(at + head.length, i));
    }
    return bodies;
  };
  const rulesIn = (selector) => (body) => [...body.matchAll(/([^{}]*html\.vv-shifted[^{}]*)\{([^{}]*)\}/g)]
    .filter((m) => m[1].split(",").some((sel) => sel.trim() === `html.vv-shifted ${selector}`))
    .map((m) => m[2].replace(/\s+/g, " "));
  const large = (selector) => mediaBodies("(min-width: 700px) and (min-height: 600px)").flatMap(rulesIn(selector));
  // 처음 자리(화면 아래 가운데, 가운데 맞춤의 -50%)와 mp3 안내는 하단 막대처럼 아래 값으로 옮긴다
  for (const sel of ['#audio-sheet[data-place="float"]:not([data-at])', "#audio-bar"]) {
    assert.ok(large(sel).some((d) => /translate: -50% var\(--vv-bottom-shift\)/.test(d)), sel);
  }
  // 위로 옮긴 바(가운데 맞춤), 옮긴 자리와 붙인 패널은 상단 바 아래에 자리를 잡으므로 상단 바의 값으로 옮긴다
  assert.ok(large('#audio-sheet[data-place="float"][data-at="top"]').some((d) => /translate: -50% var\(--vv-shift\)/.test(d)), "top");
  for (const sel of ['#audio-sheet[data-place="float"][data-at="free"]', '#audio-sheet[data-place="dock"]']) {
    assert.ok(large(sel).some((d) => /translate: 0 var\(--vv-shift\)/.test(d)), sel);
  }
});

// 대화상자, 바텀 시트, 어두운 배경도 뷰포트가 밀린 동안 위치를 보정한다(2026-12-28). 다른 앱을 쓰다 돌아온 iPhone에서 visualViewport.offsetTop이
// 337px로 남은 진단 정보를 받았다. position: fixed 요소를 새로 만들고 보정을 빠뜨리면 이 테스트가 실패한다.
test("style.css: position: fixed 요소는 모두 보정 규칙이 있거나 이유를 적은 예외다 — 어두운 배경은 --vv-shift, 바텀 시트는 --vv-bottom-shift, 대화상자는 두 값의 평균", () => {
  const css = fs.readFileSync(path.resolve(__dirname, "../../css/style.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const AVERAGE = "translate: 0 calc((var(--vv-shift) + var(--vv-bottom-shift)) / 2)";
  const TOP = "translate: 0 var(--vv-shift)";
  const BOTTOM = "translate: 0 var(--vv-bottom-shift)";
  const NOT_MOVED = new Map([
    [".skip-link", "포커스를 받은 동안만 보인다"],
    [".cal-peek", "마우스로 여는 큰 화면의 미리 보기"],
    ["#note-tooltip", "누른 낱말의 자리를 재서 놓는다"],
    ["#verse-select-bar", "고른 절의 자리를 재서 놓는다"],
    ["#launch-screen", "앱을 여는 동안만 보이고 pre-fetch.js의 launchShift가 맞춘다"],
    [".install-copy-source", "화면 밖에 두는 복사용 글"],
    [".bm-drag-ghost", "끄는 동안만 보인다"],
    [".profile-photo-menu", "단추의 자리를 재서 놓는 메뉴"],
    [".profile-menu", "단추의 자리를 재서 놓는 메뉴. 상단 바의 단추에서 연 것(.from-bar)만 옮긴다"],
    [".dock-drop-zones", "큰 화면에서 끄는 동안만 보인다"],
    [".dock-drop-zone", "큰 화면에서 끄는 동안만 보인다"],
    [".dock-drag-ghost", "큰 화면에서 끄는 동안만 보인다"],
    [".dock-menu", "손잡이의 자리를 재서 놓는 메뉴"],
  ]);
  /**
   * The elements a selector list is about: the ids and classes of each selector's last compound. `:is(#a, #b).c` is two
   * elements, each with the class outside the list as well.
   * @param {string} list @returns {string[][]}
   */
  const subjects = (list) => list.replace(/:(?:not|has)\((?:[^()]|\([^()]*\))*\)/g, "").split(/,(?![^(]*\))/).flatMap((sel) => {
    const last = /** @type {string} */ (sel.trim().split(/\s+(?![^(]*\))/).pop());
    const names = (/** @type {string} */ part) => part.match(/[#.][\w-]+/g) ?? [];
    const outside = names(last.replace(/:is\([^()]*\)/, ""));
    const any = last.match(/:is\(([^()]*)\)/);
    return any ? any[1].split(",").map((one) => [...names(one), ...outside]) : [outside];
  });
  /** @type {Array<{ names: string[], body: string }>} the html.vv-shifted rules */
  const moved = [];
  /** @type {Array<{ names: string[], body: string }>} */
  const fixed = [];
  for (const [, selector, raw] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const body = raw.replace(/\s+/g, " ");
    const into = selector.includes("html.vv-shifted") ? moved : /position: fixed/.test(body) ? fixed : null;
    if (into) for (const names of subjects(selector)) into.push({ names, body });
  }
  assert.ok(fixed.length > 40, `the scan found the fixed elements (${fixed.length})`);
  const kinds = { scrim: 0, sheet: 0, dialog: 0 };
  for (const { names, body } of fixed) {
    const label = names.join("");
    if (names.some((n) => NOT_MOVED.has(n))) continue;
    // A rule that asks for a class the element may lack (.profile-menu.from-bar) does not count for it.
    const rules = moved.filter((m) => m.names.length > 0 && m.names.every((n) => names.includes(n))).map((m) => m.body);
    assert.ok(rules.length > 0, `${label}: no html.vv-shifted rule (known-issues §88), and not in NOT_MOVED`);
    const has = (decl) => rules.some((r) => r.includes(decl));
    if (/inset: 0;/.test(body)) { kinds.scrim++; assert.ok(has(TOP), `${label}: a scrim moves with the top bar`); }
    else if (/top: 50%/.test(body)) { kinds.dialog++; assert.ok(has(AVERAGE), `${label}: a centred dialog moves by the average`); }
    else if (/(?:^|[ ;])bottom: 0;/.test(body)) { kinds.sheet++; assert.ok(has(BOTTOM), `${label}: a bottom sheet moves with the bottom bars`); }
  }
  assert.ok(kinds.scrim >= 10 && kinds.dialog >= 10 && kinds.sheet >= 3, JSON.stringify(kinds));
});

// ── pageUnderStatusBar · statusBarAction (STATUS_BAR_BLUR, sliced out and run alone) ──────

function statusBarCtx() {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(extractBarsBlock("STATUS_BAR_BLUR"), ctx, { filename: "bars-status-bar.js" });
  return ctx;
}

test("pageUnderStatusBar: 흐릴 때 받은 값(안전 영역 62, 창 874의 화면 874)은 참, 흐리지 않을 때 받은 값(0, 812)은 거짓 — 2026-12-16 아이폰", () => {
  const { pageUnderStatusBar } = statusBarCtx();
  const base = { standalone: true, portrait: true, screenH: 874 };
  assert.equal(pageUnderStatusBar({ ...base, safeTop: 62, innerH: 874 }), true);
  assert.equal(pageUnderStatusBar({ ...base, safeTop: 0, innerH: 812 }), false);
});

test("pageUnderStatusBar: 홈 화면 앱이 아니거나 가로 화면이거나 안전 영역이 0이거나 창이 화면보다 낮으면 거짓", () => {
  const { pageUnderStatusBar } = statusBarCtx();
  const blurred = { standalone: true, portrait: true, safeTop: 62, innerH: 874, screenH: 874 };
  assert.equal(pageUnderStatusBar({ ...blurred, standalone: false }), false);   // 브라우저 탭
  assert.equal(pageUnderStatusBar({ ...blurred, portrait: false }), false);
  assert.equal(pageUnderStatusBar({ ...blurred, safeTop: 0 }), false);
  assert.equal(pageUnderStatusBar({ ...blurred, innerH: 812 }), false);
});

test("statusBarAction: 흐린 방식이고 아직 다시 불러오지 않았으면 쓰던 것이 없을 때 다시 불러오고, 있으면 기다린다", () => {
  const { statusBarAction } = statusBarCtx();
  assert.equal(statusBarAction(true, false, false), "reload");
  assert.equal(statusBarAction(true, false, true), "wait");
});

test("statusBarAction: 흐리지 않거나 이미 한 번 다시 불러왔으면 아무것도 하지 않는다 — 다시 불러와도 그대로일 때 깜빡이지 않는다", () => {
  const { statusBarAction } = statusBarCtx();
  assert.equal(statusBarAction(false, false, false), "none");
  assert.equal(statusBarAction(true, true, false), "none");
  assert.equal(statusBarAction(true, true, true), "none");
});

// ── statusBarWatcher: 언제 재는가(이슈 #1031) ──────
// 가짜 시계로 이벤트와 값을 차례대로 흉내 낸다. 값은 2026-12-23 아이폰 진단이다: 가로(402 높이, 안전 영역 0), 세로로 돌아온 직후 약 0.3초의
// 흐린 방식과 같은 값(62, 874 of 874), 그 뒤 평소 값(0, 812).
const LANDSCAPE = { standalone: true, portrait: false, safeTop: 0, innerH: 402, screenH: 874 };
const TURNING = { standalone: true, portrait: true, safeTop: 62, innerH: 874, screenH: 874 };
const USUAL = { standalone: true, portrait: true, safeTop: 0, innerH: 812, screenH: 874 };
const BLURRED = TURNING;

function watcherClock({ busy = () => false, tried = () => false } = {}) {
  const { statusBarWatcher } = statusBarCtx();
  let now = 0;
  let nextId = 1;
  /** @type {Map<number, { at: number, fn: () => void }>} */
  const timers = new Map();
  let state = USUAL;
  const reloads = [];
  const { later } = statusBarWatcher({
    measure: () => ({ ...state }),
    visible: () => true,
    tried,
    busy,
    reload: (sample) => reloads.push({ at: now, sample }),
    setTimeout: (fn, ms) => { const id = nextId++; timers.set(id, { at: now + ms, fn }); return id; },
    clearTimeout: (id) => { timers.delete(id); },
  });
  /** Runs the timers due up to `t`, in order. */
  const to = (t) => {
    for (;;) {
      const due = [...timers.entries()].filter(([, v]) => v.at <= t).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]);
      now = due[1].at;
      due[1].fn();
    }
    now = t;
  };
  return { later, to, reloads, set: (s) => { state = s; } };
}

test("statusBarWatcher: 가로로 돌린 1.5초 뒤가 세로로 돌아오는 0.3초 안이어도 다시 불러오지 않는다 — 2026-12-23 아이폰 진단, #1031", () => {
  const w = watcherClock();
  w.later();                     // 앱을 연 때. 1.5초에 평소 값을 잰다
  w.to(3000);
  w.set(LANDSCAPE); w.later();   // 가로로 돌린 resize
  w.to(4400);
  w.set(TURNING); w.later();     // 세로로 돌아온 resize: 0.3초 동안 흐린 방식과 같은 값
  w.to(4500);                    // 예전 코드는 가로 resize(3000)의 1.5초 뒤인 여기서 재어 다시 불러왔다
  w.to(4700);
  w.set(USUAL); w.later();       // 평소 값으로 돌아온 resize
  w.to(10_000);
  assert.deepEqual(w.reloads, []);
});

test("statusBarWatcher: 평소 값으로 돌아올 때 resize가 오지 않아도 1초 뒤 다시 재어 거른다", () => {
  const w = watcherClock();
  w.set(TURNING); w.later();
  w.to(1500);                    // 재는 때에 흐린 방식과 같은 값
  w.set(USUAL);                  // 이벤트 없이 평소 값으로
  w.to(10_000);
  assert.deepEqual(w.reloads, []);
});

test("statusBarWatcher: 흐린 방식이 가라앉은 값이면 마지막 이벤트의 1.5초 뒤에 재고 1초 뒤 다시 재어 한 번 다시 불러온다", () => {
  const w = watcherClock();
  w.set(BLURRED); w.later();
  w.to(1000); w.later();         // 사이의 resize가 재는 때를 뒤로 민다
  w.to(3499);
  assert.deepEqual(w.reloads, []);
  w.to(3500);
  assert.equal(w.reloads.length, 1);
  assert.equal(w.reloads[0].at, 3500);
  assert.equal(w.reloads[0].sample.safeTop, 62);
});

test("statusBarWatcher: 쓰던 것이 있으면 5초 뒤 다시 재고 1초 뒤 확인하며 기다리고, 끝나면 다시 불러온다. 이미 한 번 했으면 하지 않는다", () => {
  let busy = true;
  const w = watcherClock({ busy: () => busy });
  w.set(BLURRED); w.later();
  w.to(2500);                    // 1.5초에 재고 2.5초에 확인: 기다린다
  w.to(7500 + 1000 - 1);
  assert.deepEqual(w.reloads, []);
  busy = false;
  w.to(20_000);
  assert.equal(w.reloads.length, 1);
  const done = watcherClock({ tried: () => true });
  done.set(BLURRED); done.later();
  done.to(20_000);
  assert.deepEqual(done.reloads, []);
});

test("statusBarWatcher: 1초 뒤의 확인을 기다리는 동안 이벤트가 오면 처음부터 다시 잰다 — 돌리는 도중의 값 한 번으로 다시 불러오지 않는다", () => {
  const w = watcherClock();
  w.set(BLURRED); w.later();
  w.to(1500);                    // 흐린 값을 재고 1초 뒤의 확인을 기다린다
  w.to(2000);
  w.set(LANDSCAPE); w.later();   // 확인 전에 돌리기 시작
  w.to(3400);
  w.set(TURNING);                // 세로로 돌아오는 0.3초. 이 resize는 늦게 온다고 본다
  w.to(3500);                    // 2000의 1.5초 뒤: 첫 측정이어야 한다
  assert.deepEqual(w.reloads, []);
  w.to(3700);
  w.set(USUAL); w.later();
  w.to(20_000);
  assert.deepEqual(w.reloads, []);
});
