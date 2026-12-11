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
//   - viewportShift, isTextEntry (VIEWPORT): iOS가 상단 바와 하단 막대를 화면에서 밀어 낸 길이(known-issues §88)
//   - layoutSurplus, bottomShift (VIEWPORT): 기준 영역이 보이는 화면보다 긴 동안 하단 막대를 옮기는 길이(known-issues §93)
//   - pushDiag, diagLine, diagName, diagTop (VIEWPORT_DIAG): dev의 화면 진단 기록 — 바뀐 값만 한 줄씩, 처음 줄과 최근 줄을 남긴다(known-issues §93).
//     상태 표시줄 높이와 상태 표시줄 색을 찾는 자리의 요소도 적는다(known-issues §126)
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
  const links = [link("home"), link("calendar")];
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

test("syncHeaderNav: 그 밖의 화면은 「성서」 탭 — 검색 결과, 데스크톱에서 성서 목록 위에 여는 북마크와 설정도", () => {
  for (const active of ["home", "search", "bookmarks", "settings"]) {
    const { syncHeaderNav, current } = headerNavCtx();
    syncHeaderNav(active);
    assert.deepEqual(current(), ["home"], active);
  }
});

test("syncHeaderNav: 화면을 옮기면 앞의 표시를 지운다 — 표시는 늘 하나", () => {
  const { syncHeaderNav, current } = headerNavCtx();
  syncHeaderNav("calendar");
  syncHeaderNav("home");
  assert.deepEqual(current(), ["home"]);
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

// ── VIEWPORT — iOS가 상단 바와 하단 막대를 화면에서 밀어 낸 길이(known-issues §88) ──────────
// 순수 함수 — 자유 변수 없이 vm 에서 단독 실행.

function viewportCtx() {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(extractBlock("VIEWPORT"), ctx, { filename: "tabbar-viewport.js" });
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
  // 상단 바 아래에 두는 판(내려오는 판과 그 뒤의 바탕, 설정 팝오버)도 같은 옮기기로 상단 바를 따라간다. 자리는 barShift()를 빼고 잡는다.
  for (const bar of [".drop-panel", ".drop-backing", ".settings-popover"]) {
    assert.ok(decl(bar).some((d) => /translate: 0 var\(--vv-shift\)/.test(d)), bar);
  }
  // 화면 아래의 막대는 아래 값으로 옮긴다. 상단 바의 값으로 옮기면 기준 영역이 긴 동안 그 차이만큼 화면 밖에 놓인다(known-issues §93).
  for (const bar of ["#tab-dock", "#audio-bar", "#verse-select-bar", "#bm-select-bar", ".resume-banner"]) {
    assert.ok(decl(bar).some((d) => /translate: 0 var\(--vv-bottom-shift\)/.test(d)), bar);
    assert.ok(!decl(bar).some((d) => /var\(--vv-shift\)/.test(d)), `${bar} must not read --vv-shift`);
  }
});

// 큰 화면의 오디오 바는 본문 아래에 고정되는(sticky, bottom: 0) 막대라, 상단 바처럼 고정 자리(bottom)를 그 길이만큼 내린다.
// 옮기기(translate)는 본문 끝까지 스크롤해 제자리에 있을 때도 내려 버린다. 빠지면 iPad에서 오디오 바가 화면 가운데로 올라간다(사용자 보고 2026-12-02).
test("style.css: 큰 화면의 오디오 바는 어긋난 동안 아래 고정 자리를 그 길이만큼 내리고, 옮기지 않는다", () => {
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
  const rulesIn = (body) => [...body.matchAll(/([^{}]*html\.vv-shifted[^{}]*)\{([^{}]*)\}/g)]
    .filter((m) => m[1].split(",").some((sel) => sel.trim() === "html.vv-shifted #audio-bar"))
    .map((m) => m[2].replace(/\s+/g, " "));
  const large = mediaBodies("(min-width: 700px) and (min-height: 600px)").flatMap(rulesIn);
  assert.ok(large.some((d) => /bottom: calc\(-1 \* var\(--vv-bottom-shift\)\)/.test(d)), "large-screen #audio-bar bottom");
  assert.ok(!large.some((d) => /translate:/.test(d)), "large-screen #audio-bar must not translate");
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

