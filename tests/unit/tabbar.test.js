// ── Unit tests for js/app/tabbar.js ──────────────────────────────────────────
// Run with: node --test tests/unit/tabbar.test.js
//
// tabbar.js is nav- and DOM-bound at module top level (getElementById + click
// listeners), so the tab and search-circle behavior is e2e's responsibility
// (ADR-013). What IS unit-testable are the pure blocks we slice out (mirrors
// search.test.js's BEGIN/END approach) and run in a vm:
//
// Coverage:
//   - nextScrollCollapsed (SCROLL): 스크롤 축소의 접기와 펴기
//   - syncHeaderNav (HEADER_NAV): 데스크톱 상단 바의 목적지 탭 표시
//   - noticeBottom (NOTICE): 하단 알림 열을 화면 아래 막대 가운데 가장 위의 것보다 위에 두는 거리(막대를 고르는 일은 bars.test.js)
//   (viewportShift, layoutSurplus, bottomShift, isTextEntry와 html.vv-shifted의 CSS는 2026-12-11에 bars.js와 함께 bars.test.js로 옮겼다)
//   - pushDiag, diagLine, diagName, diagTop (VIEWPORT_DIAG): dev의 화면 진단 기록 — 바뀐 값만 한 줄씩, 처음 줄과 최근 줄을 남긴다(known-issues §93).
//     상태 표시줄 높이와 상태 표시줄 색을 찾는 자리의 요소도 적는다(known-issues §126)
//   - barEndFrames, searchFrames, frameValueAt, tabShift (LIQUID): 검색을 오갈 때 검색 원형과 탭 바의 오른쪽 끝의 출렁임, 그동안 원이 탭을 따라가는 거리(이슈 #1317)
//   - animateGlyph, moveFrames, settleFrames (WOBBLE, LIQUID): 고른 아이콘과 표시의 출렁임 — 다시 누를 때(이동 단계 없음)도 탭을 옮겨 닿은 뒤와 같은
//     키프레임이고(표시는 제자리), 아이콘의 Fill을 다시 그리지 않는다
// The bottom-dock keyboard handling (KEYBOARD) went with the search morph (ADR-048).

import test from "node:test";
import assert from "node:assert";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TABBAR_PATH = path.resolve(__dirname, "../../js/app/tabbar.js");
const TABBAR_SOURCE = fs.readFileSync(TABBAR_PATH, "utf8");

function extractBlock(name) {
  const begin = `// ── BEGIN ${name} ──`;
  const end = `// ── END ${name} ──`;
  const startIdx = TABBAR_SOURCE.indexOf(begin);
  const endIdx = TABBAR_SOURCE.indexOf(end);
  if (startIdx < 0 || endIdx < 0) {
    throw new Error(`marker block ${name} not found in js/app/tabbar.js`);
  }
  return TABBAR_SOURCE.slice(startIdx, endIdx + end.length);
}

// ── nextScrollCollapsed (SCROLL 블록) ─────────────────────────────────────────
// 순수 함수 — 자유 변수 없이 vm 에서 단독 실행.

const SCROLL_BLOCK = extractBlock("SCROLL");
function scrollCtx() {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(SCROLL_BLOCK, ctx);
  return ctx;
}

test("nextScrollCollapsed: 최상단(y<=4)은 항상 복구(false)", () => {
  const { nextScrollCollapsed } = scrollCtx();
  assert.equal(nextScrollCollapsed(0, 500, true), false);
  assert.equal(nextScrollCollapsed(4, 500, true), false);
});

test("nextScrollCollapsed: 아래로 + 임계(64) 초과 → 접힘(true)", () => {
  const { nextScrollCollapsed } = scrollCtx();
  assert.equal(nextScrollCollapsed(200, 100, false), true);
});

test("nextScrollCollapsed: 아래로지만 임계 이하 → 유지", () => {
  const { nextScrollCollapsed } = scrollCtx();
  assert.equal(nextScrollCollapsed(50, 10, false), false); // 아직 64 이하
});

test("nextScrollCollapsed: 중간에서 위로 스크롤 → 유지(깜빡임 방지)", () => {
  const { nextScrollCollapsed } = scrollCtx();
  // 접힌 상태에서 위로(y<lastY) 올라가도 최상단 아니면 그대로 접힘 유지.
  assert.equal(nextScrollCollapsed(300, 500, true), true);
});

// ── HEADER_NAV — 데스크톱 상단 바의 목적지 탭 표시(ADR-043 §3) ─────────────────

function headerNavCtx() {
  const link = (nav) => {
    const attrs = new Map([["data-nav", nav]]);
    return {
      getAttribute: (k) => attrs.get(k) ?? null,
      setAttribute: (k, v) => attrs.set(k, v),
      removeAttribute: (k) => attrs.delete(k),
    };
  };
  const links = [link("home"), link("bible"), link("calendar")];
  const ctx = { document: { querySelectorAll: (sel) => (sel === "#header-nav [data-nav]" ? links : []) } };
  vm.createContext(ctx);
  vm.runInContext(extractBlock("HEADER_NAV"), ctx, { filename: "tabbar-header-nav.js" });
  const current = () => links.filter((a) => a.getAttribute("aria-current") === "page").map((a) => a.getAttribute("data-nav"));
  return { syncHeaderNav: ctx.syncHeaderNav, current };
}

test("syncHeaderNav: 캘린더와 전례독서(탭 바의 calendar)는 「캘린더」 탭에 aria-current", () => {
  const { syncHeaderNav, current } = headerNavCtx();
  syncHeaderNav("calendar");
  assert.deepEqual(current(), ["calendar"]);
});

test("syncHeaderNav: 홈과 설정(탭 바의 home)은 「홈」 탭(ADR-090 §1)", () => {
  const { syncHeaderNav, current } = headerNavCtx();
  syncHeaderNav("home");
  assert.deepEqual(current(), ["home"]);
});

test("syncHeaderNav: 성서 화면은 「성서」 탭(ADR-096 §6: 북마크 탭은 없다)", () => {
  const { syncHeaderNav, current } = headerNavCtx();
  syncHeaderNav("bible");
  assert.deepEqual(current(), ["bible"]);
});

test("syncHeaderNav: 검색 화면에서는 어느 탭도 표시하지 않는다(ADR-097 §1) — 앞의 표시도 지운다", () => {
  const { syncHeaderNav, current } = headerNavCtx();
  syncHeaderNav("bible");
  syncHeaderNav("search");
  assert.deepEqual(current(), []);
});

test("syncHeaderNav: 화면을 옮기면 앞의 표시를 지운다 — 표시는 늘 하나", () => {
  const { syncHeaderNav, current } = headerNavCtx();
  syncHeaderNav("calendar");
  syncHeaderNav("bible");
  assert.deepEqual(current(), ["bible"]);
  syncHeaderNav("calendar");
  assert.deepEqual(current(), ["calendar"]);
});

// ── NOTICE — 하단 알림 열의 자리(2026-11-21) ─────────────────────────────────────
// 순수 함수 — 자유 변수 없이 vm 에서 단독 실행.

function noticeCtx() {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(extractBlock("NOTICE"), ctx, { filename: "tabbar-notice.js" });
  return ctx;
}
test("noticeBottom: 화면 아래 막대가 가리기 시작하는 자리(bars.js bottomBarsTop)보다 8px 위 — 업데이트 토스트가 탭 바를 가리지 않는다", () => {
  const { noticeBottom } = noticeCtx();
  // iPhone 13 세로(높이 664): dock 600-660.
  assert.equal(noticeBottom(600, 664), 72);
  // 세로의 이어 읽기 알약은 탭 독 위의 따로 된 줄이다(390×844: 독 780-840, 알약 712-772).
  assert.equal(noticeBottom(712, 844), 140);
  assert.equal(noticeBottom(599.6, 664), 72);   // 반올림한다
});

test("noticeBottom: 화면 아래에 막대가 없으면(데스크톱) null — CSS의 기본 자리를 쓴다", () => {
  const { noticeBottom } = noticeCtx();
  assert.equal(noticeBottom(800, 800), null);
});

// ── VIEWPORT_DIAG — dev의 화면 진단 기록(known-issues §93) ──────────

function diagCtx() {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(extractBlock("VIEWPORT_DIAG"), ctx, { filename: "tabbar-viewport-diag.js" });
  return ctx;
}
/** @param {number} t @param {Record<string, number | string>} [over] */
const entry = (t, over = {}) => ({ t, ev: "vv-scroll", inner: 812, client: 812, vvH: 812, vvTop: 0, scale: 1, fixedTop: 0, fixedH: 812, shift: 0, bottom: 0, hidden: false, scrollY: t, safeTop: 62, top: "div#sticky-group", ...over });

test("pushDiag: 스크롤만 바뀐 값은 적지 않고, 크기나 보이는 영역이나 기준 영역이 바뀌면 적는다", () => {
  const { pushDiag } = diagCtx();
  const log = [];
  pushDiag(log, entry(0, { ev: "start" }));
  pushDiag(log, entry(10));             // scrollY only
  assert.equal(log.length, 1);
  pushDiag(log, entry(20, { vvTop: 62 }));
  pushDiag(log, entry(30, { vvTop: 62, fixedH: 874 }));
  pushDiag(log, entry(40, { vvTop: 62, fixedH: 874, shift: 62 }));
  pushDiag(log, entry(50, { vvTop: 62, fixedH: 874, shift: 62, ev: "resize" })); // same numbers, other event
  pushDiag(log, entry(60, { vvTop: 62, fixedH: 874, shift: 62, bottom: -62 }));
  assert.deepEqual(log.map((e) => e.t), [0, 20, 30, 40, 60]);
});

// 2026-12-03의 진단에서는 앱을 연 뒤 64초 동안 한 줄도 없었다. 화면이 가려져 있었는지를 값만으로는 알 수 없었다.
test("pushDiag: 값이 같아도 화면이 가려지거나 다시 보이면 적는다", () => {
  const { pushDiag, diagLine } = diagCtx();
  const log = [];
  pushDiag(log, entry(0, { ev: "start", hidden: true }));
  pushDiag(log, entry(10, { ev: "1s", hidden: true }));
  pushDiag(log, entry(20, { ev: "visible" }));
  pushDiag(log, entry(30, { ev: "hidden", hidden: true }));
  assert.deepEqual(log.map((e) => e.t), [0, 20, 30]);
  assert.match(diagLine(log[0]), /^0ms start \(hidden\): /);
  assert.match(diagLine(log[1]), /^20ms visible: /);
});

test("pushDiag: 넘치면 처음 줄(앱을 연 직후)과 최근 줄을 남기고 그 사이를 버린다", () => {
  const { pushDiag } = diagCtx();
  const log = [];
  for (let i = 0; i < 20; i++) pushDiag(log, entry(i, { inner: 800 + i }), 8, 3);
  assert.deepEqual(log.map((e) => e.t), [0, 1, 2, 15, 16, 17, 18, 19]);
});

test("diagLine: 한 줄에 때, 까닭, 크기, 보이는 영역, 고정 위치의 기준 영역, 붙잡은 길이(상단 바와 하단 막대), 스크롤, 상태 표시줄 높이, 맨 위의 요소를 적는다", () => {
  const { diagLine } = diagCtx();
  assert.equal(diagLine(entry(1234, { ev: "load", vvTop: 62.5, fixedH: 874, shift: 62.5, scrollY: 300 })),
    "1234ms load: inner 812 client 812 vv 812@62.5 fixed 0+874 shift 62.5 bottom 0 y 300 safe 62 top div#sticky-group");
  assert.equal(diagLine(entry(5, { scale: 1.5 })), "5ms vv-scroll: inner 812 client 812 vv 812@0 ×1.5 fixed 0+812 shift 0 bottom 0 y 5 safe 62 top div#sticky-group");
  assert.equal(diagLine(entry(7, { fixedH: 874, bottom: -62, safeTop: 0, top: "none(p.verse)" })),
    "7ms vv-scroll: inner 812 client 812 vv 812@0 fixed 0+874 shift 0 bottom -62 y 7 safe 0 top none(p.verse)");
});

// 상태 표시줄 자리가 흐려지면 앱을 끌 때까지 남는다(known-issues §126). iOS는 고정 위치 기준 영역의 맨 위 가운데에 있는 고정 요소의 색을 그 자리에
// 칠하고, 찾지 못하면 흐리게 둔다. 그 자리의 요소가 바뀐 때를 알아야 하므로 스크롤만 바뀌었어도 그 요소나 상태 표시줄 높이가 바뀌면 적는다.
test("pushDiag: 맨 위의 요소나 상태 표시줄 높이가 바뀌면 다른 값이 같아도 적는다", () => {
  const { pushDiag } = diagCtx();
  const log = [];
  pushDiag(log, entry(0, { ev: "start" }));
  pushDiag(log, entry(10, { ev: "dom", top: "div#bookmark-scrim" }));
  pushDiag(log, entry(20, { ev: "dom" }));
  pushDiag(log, entry(30, { ev: "scroll" }));                    // scrollY only
  pushDiag(log, entry(40, { ev: "scroll", top: "none(p.verse)" }));
  pushDiag(log, entry(50, { ev: "resize", top: "none(p.verse)", safeTop: 0 }));
  assert.deepEqual(log.map((e) => e.t), [0, 10, 20, 40, 50]);
});

test("diagName, diagTop: 요소는 태그, id, 첫 클래스로 적고, 고정 요소가 없으면 맞은 요소를 괄호에 적는다", () => {
  const { diagName, diagTop } = diagCtx();
  assert.equal(diagName("DIV", "sticky-group", ""), "div#sticky-group");
  assert.equal(diagName("DIV", "", "  drop-backing extra "), "div.drop-backing");
  assert.equal(diagName("svg", "", ""), "svg");
  assert.equal(diagName("DIV", "launch-screen", "fade-out"), "div#launch-screen.fade-out");
  assert.equal(diagTop("div#sticky-group", "header#app-header"), "div#sticky-group");
  assert.equal(diagTop(null, "p.verse"), "none(p.verse)");
  assert.equal(diagTop(null, null), "none");
});

// ── animateGlyph, settleFrames (WOBBLE, LIQUID 블록) — 다시 누를 때의 아이콘과 표시(이슈 #1206, 2026-12-27) ──────────────
// 아이콘은 요소의 animate()만 부르므로, 부른 키프레임과 길이를 적어 두는 가짜 요소로 vm에서 실행한다.

function glyphCtx() {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(extractBlock("WOBBLE"), ctx, { filename: "tabbar-wobble.js" });
  vm.runInContext(extractBlock("LIQUID"), ctx, { filename: "tabbar-liquid.js" });
  return ctx;
}
function fakeGlyph() {
  /** @type {Array<{ name: string, kf: any[], opts: any }>} */
  const calls = [];
  const el = (name) => ({ animate: (kf, opts) => { calls.push({ name, kf, opts }); return { name }; } });
  return { glyph: { ...el("glyph"), querySelector: (sel) => el(sel) }, calls };
}
// 키프레임을 비교할 수 있는 값으로(오프셋은 소수점 넷째 자리까지)
const frame = (f) => ({ transform: f.transform, offset: Math.round(f.offset * 1e4) / 1e4, easing: f.easing });

for (const k of [1, 0.5]) {
  test(`animateGlyph: 다시 누를 때(p = 0)의 키프레임은 탭을 옮겨 닿은 뒤의 키프레임과 같다(세기 ${k})`, () => {
    const { animateGlyph } = glyphCtx();
    const travel = 220, wobble = 720, total = travel + wobble, p = travel / total;
    const move = fakeGlyph();
    animateGlyph(move.glyph, total, p, k);
    const again = fakeGlyph();
    animateGlyph(again.glyph, wobble, 0, k, { fill: false });
    const [m] = move.calls.filter((c) => c.name === "glyph");
    const [r] = again.calls.filter((c) => c.name === "glyph");
    // 닿은 순간(오프셋 p)부터의 키프레임을 출렁임 단계의 비율로 옮긴 것이 다시 누를 때의 키프레임이다. 다시 누를 때의 첫 키프레임은 이동 단계의
    // 시작(오프셋 0)이 p = 0으로 겹친 것이라 뺀다
    const arrived = m.kf.filter((f) => f.offset >= p).map((f) => frame({ ...f, offset: (f.offset - p) / (1 - p) }));
    assert.deepEqual(r.kf.slice(1).map(frame), arrived);
    assert.equal(r.kf[0].transform, r.kf[1].transform);
    // 길이도 출렁임 단계의 길이와 같다
    assert.equal(r.opts.duration, wobble);
    assert.ok(Math.abs(m.opts.duration * (1 - p) - r.opts.duration) < 1e-9);
    // 눌렸다가(0.88) 마루에서 커지는 세 주기다
    assert.ok(r.kf.some((f) => f.transform === `scale(${1 + (0.88 - 1) * k})`));
    assert.ok(r.kf.some((f) => f.transform === `scale(${1 + (1.16 - 1) * k})`));
  });
}

test("animateGlyph: fill이 거짓이면 Regular와 Fill을 그리지 않는다(이미 Fill인 아이콘이 깜박이지 않는다). 탭을 옮길 때는 그린다", () => {
  const { animateGlyph } = glyphCtx();
  const again = fakeGlyph();
  const anims = animateGlyph(again.glyph, 720, 0, 1, { fill: false });
  assert.equal(anims.length, 1);
  assert.deepEqual(again.calls.map((c) => c.name), ["glyph"]);
  const move = fakeGlyph();
  animateGlyph(move.glyph, 940, 220 / 940, 1);
  assert.deepEqual(move.calls.map((c) => c.name), ["glyph", ".icon-fill", ".icon-regular"]);
});

// 표시의 키프레임을 비교할 수 있는 값으로
const liquid = (f) => ({ c: f.c, w: f.w, sx: Math.round(f.sx * 1e6) / 1e6, sy: Math.round(f.sy * 1e6) / 1e6, offset: Math.round(f.offset * 1e4) / 1e4, easing: f.easing });

for (const [label, ax, ay] of [["원", 1, 1], ["직사각형", 0.24, 0.3]]) {
  test(`settleFrames: 다시 누를 때(p = 0, 지나침 0)의 ${label}은 탭을 옮겨 닿은 뒤의 키프레임과 같고 제자리에 있다`, () => {
    const { moveFrames, settleFrames } = glyphCtx();
    const p = 220 / 940;
    const again = settleFrames({ c1: 150, w1: 56, dir: 0, o: 0, k: 1, p: 0, ax, ay });
    // 가로 자리는 늘 그 탭의 가운데이고, 가로세로 비만 출렁인다
    assert.ok(again.every((f) => f.c === 150 && f.w === 56));
    assert.ok(Math.min(...again.map((f) => f.sx)) < 1 && Math.max(...again.map((f) => f.sx)) > 1);
    // 옮겨 갈 때 닿은 순간(오프셋 p)부터의 키프레임을 출렁임 단계의 비율로 옮긴 것과 같다. 지나침이 있으면 가로 자리만 다르다
    for (const o of [0, 7]) {
      const moved = moveFrames({ c0: 30, c1: 150, w0: 56, w1: 56, sx0: 1, sy0: 1, op0: 1, fade: false, k: 1, p, o, ax, ay })
        .filter((f) => f.offset >= p).map((f) => liquid({ ...f, c: o ? 150 : f.c, offset: (f.offset - p) / (1 - p) }));
      assert.deepEqual(again.map(liquid), moved);
    }
  });
}

// ── barEndFrames, searchFrames, frameValueAt, tabShift (LIQUID 블록) — 검색을 오갈 때의 출렁임(이슈 #1317) ──────────────

test("barEndFrames: 이동 단계에는 앞의 폭(x0)에서 쉬는 폭으로 돌아오고, 출렁임 단계는 펼친 뒤의 출렁임과 같은 키프레임이며 첫 마루가 dir 쪽이다", () => {
  const { barEndFrames, settleFrames } = glyphCtx();
  const p = 220 / 940;
  for (const dir of [1, -1]) {
    const f = barEndFrames({ x0: -3, dir, o: 7, k: 1, p });
    assert.equal(f[0].offset, 0);
    assert.equal(f[0].c, -3);
    assert.equal(f[1].offset, p);
    assert.equal(f[1].c, 0);
    assert.equal(f[f.length - 1].c, 0);
    const settle = settleFrames({ c1: 0, w1: 0, dir, o: 7, k: 1, p, ax: 0, ay: 0 });
    assert.deepEqual(f.slice(1).map((x) => [x.c, x.offset, x.easing]), settle.map((x) => [x.c, x.offset, x.easing]));
    assert.ok(Math.abs(f[2].c - dir * 7) < 1e-9 && Math.abs(f[3].c + dir * 4.2) < 1e-9, JSON.stringify(f));
  }
});

test("searchFrames: 검색 원형의 마루와 골은 탭 바의 끝의 마루와 골과 같은 때이고, 돌아올 때는 이동 단계의 눌림이 없다(이슈 #1317)", () => {
  const { searchFrames, barEndFrames } = glyphCtx();
  const p = 220 / 940;
  const go = searchFrames({ from: [0, 0], p, k: 1, press: true });
  const back = searchFrames({ from: [0, 0], p, k: 1, press: false });
  const bar = barEndFrames({ x0: 0, dir: -1, o: 7, k: 1, p });
  // 출렁임 단계(첫 마루부터)의 키프레임은 두 방향이 같다
  const beats = (f) => f.filter((x) => x.offset > p + 0.05).map((x) => [x.x, x.y, Math.round(x.offset * 1e6)]);
  assert.deepEqual(beats(go), beats(back));
  // 가는 쪽은 이동 단계에 눌리고, 돌아오는 쪽은 그대로다
  assert.ok(go.some((x) => x.offset <= p + 1e-9 && x.x < 0));
  assert.ok(back.every((x) => x.offset > p + 1e-9 || (x.x === 0 && x.y === 0)));
  // 검색 원형이 부풀 때(마루, x > 0) 탭 바는 들어가고(c < 0), 줄어들 때(골) 늘어난다
  for (const b of bar.filter((x) => x.c !== 0)) {
    const at = back.find((x) => Math.abs(x.offset - b.offset) < 1e-9);
    assert.ok(at && Math.sign(at.x) === -Math.sign(b.c), JSON.stringify([b, at]));
  }
  // 첫 마루에서 가로 6%, 세로 3.5%
  const crest = back.find((x) => x.x > 0);
  assert.ok(Math.abs(crest.x - 0.06) < 1e-9 && Math.abs(crest.y - 0.035) < 1e-9);
  // 앞의 출렁임이 남긴 크기에서 시작한다
  assert.deepEqual([searchFrames({ from: [0.02, 0.01], p, k: 1, press: false })[0].x], [0.02]);
});

test("frameValueAt: 키프레임 위에서는 그 값이고, 사이에서는 앞 키프레임의 곡선을 따른다", () => {
  const { frameValueAt, easeAt } = glyphCtx();
  const frames = [{ c: 0, offset: 0, easing: "cubic-bezier(0.37, 0, 0.63, 1)" }, { c: 10, offset: 0.5 }, { c: -4, offset: 1 }];
  assert.ok(Math.abs(frameValueAt(frames, 0)) < 1e-9);
  assert.ok(Math.abs(frameValueAt(frames, 0.5) - 10) < 1e-9);
  assert.ok(Math.abs(frameValueAt(frames, 1) + 4) < 1e-9);
  // 대칭인 곡선의 가운데는 절반, 앞쪽은 곧은 선보다 느리다
  assert.ok(Math.abs(frameValueAt(frames, 0.25) - 5) < 1e-3);
  assert.ok(frameValueAt(frames, 0.1) < 2);
  // 곡선이 없는 구간은 곧은 선이다
  assert.ok(Math.abs(frameValueAt(frames, 0.75) - 3) < 1e-9);
  assert.equal(easeAt(undefined, 0.3), 0.3);
});

test("tabShift: 탭 바가 들어가면 탭의 칸이 고르게 좁아져 오른쪽 탭일수록 많이 옮겨 가고, 늘어나도 칸은 쉬는 폭(max-width)보다 넓어지지 않는다", () => {
  const { tabShift } = glyphCtx();
  // 칸 60px 셋: 7px 들어가면 칸마다 7/3px 좁아진다
  assert.ok(Math.abs(tabShift(-7, 0, 3, 60, 60) + 7 / 6) < 1e-9);
  assert.ok(Math.abs(tabShift(-7, 2, 3, 60, 60) + 35 / 6) < 1e-9);
  assert.equal(tabShift(4.2, 2, 3, 60, 60), 0);
  // 좁은 화면에서 이미 좁아진 칸(54px)은 늘어나는 만큼 쉬는 폭까지 넓어진다
  assert.ok(Math.abs(tabShift(9, 1, 3, 54, 60) - 1.5 * 3) < 1e-9);
  assert.ok(Math.abs(tabShift(30, 1, 3, 54, 60) - 1.5 * 6) < 1e-9);
});
