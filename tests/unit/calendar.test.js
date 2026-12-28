// ── Unit tests for js/app/calendar.js — CALENDAR_MODEL block ─────────────────
// Run with: node --test tests/unit/calendar.test.js
//
// Same vm + BEGIN/END marker slice approach as lectionary.test.js. Only the pure
// CALENDAR_MODEL block is covered — which name a month cell shows, which names a
// row lists, which colours the dots wear, where the liturgical year turns, and
// how a month lays out on the 6 × 7 grid. The DOM renderer (renderCalendarView)
// needs the engine preload and is e2e's job (tests/e2e/test_calendar_view.py,
// ADR-013 dual-track). Real-table cases live in calendar.data.test.js
// (설계서 §7 — 공개 CI 는 data/ 가 없다).
//
// The engine's LITURGICAL_CORE + LITURGICAL_LOOKUP blocks and lectionary's
// LECTIONARY_MODEL block (+ verse-spec's VERSE_SPEC, which it references) are
// sliced in first, so parseDate / addDays / liturgicalYearOf / shortName /
// statusSuffix are the real functions. `resolve` is injected — the cases hand
// the grid synthetic `ResolvedDate` objects.

import test from "node:test";
import assert from "node:assert";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadAppHelpers, SEASON_BLOCK } from "./harness.js";
// 화면 모델이 쓰는 공용 도우미. 손으로 옮긴 사본 대신 진짜 helpers.js의 것을 한 번만 받는다.
const { isFormerNorthChurch } = loadAppHelpers();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const CALENDAR_SOURCE = fs.readFileSync(path.join(ROOT, "js/app/calendar.js"), "utf8");
const LECTIONARY_SOURCE = fs.readFileSync(path.join(ROOT, "js/app/lectionary.js"), "utf8");
const ENGINE_SOURCE = fs.readFileSync(path.join(ROOT, "js/app/liturgical-engine.js"), "utf8");
const VERSE_SPEC_SOURCE = fs.readFileSync(path.join(ROOT, "js/app/verse-spec.js"), "utf8");

function extractBlock(name, source) {
  const begin = `// ── BEGIN ${name} ──`;
  const end = `// ── END ${name} ──`;
  const startIdx = source.indexOf(begin);
  const endIdx = source.indexOf(end);
  if (startIdx < 0 || endIdx < 0) throw new Error(`marker block ${name} not found`);
  return source.slice(startIdx, endIdx + end.length);
}

const BLOCKS = [
  ["LITURGICAL_CORE", ENGINE_SOURCE],
  ["LITURGICAL_LOOKUP", ENGINE_SOURCE],
  ["VERSE_SPEC", VERSE_SPEC_SOURCE],
  ["LECTIONARY_MODEL", LECTIONARY_SOURCE],
  ["CALENDAR_MODEL", CALENDAR_SOURCE],
];

function load() {
  const ctx = {
    Object, Array, Set, Map, String, Number, Boolean, Math, JSON, console, Error,
    parseInt, isNaN, Date, NaN, URLSearchParams,
    isFormerNorthChurch,
  };
  vm.createContext(ctx);
  // 엔진 모듈 상태는 블록 밖에 있어 prelude 로 재선언한다(설계서 §3.3).
  vm.runInContext("const anchorCache = new Map(); const spansCache = new Map(); const transferCache = new Map(); const activatedOptionals = new Set();",
    ctx, { filename: "prelude" });
  vm.runInContext(SEASON_BLOCK, ctx, { filename: "season.js" });
  for (const [name, source] of BLOCKS) vm.runInContext(extractBlock(name, source), ctx, { filename: name });
  return ctx;
}

const ctx = load();
// vm 이 만든 배열 · 객체는 realm 이 달라 deepStrictEqual 이 프로토타입에서 틀린다 — 양쪽을 정규화한다.
const plain = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
const same = (a, b, msg) => assert.deepStrictEqual(plain(a), plain(b), msg);
/** 캘린더 색(`{ code, or }`) 목록의 색 코드. */
const codes = (colors) => colors.map((c) => c.code);

// ── 합성 재료 ─────────────────────────────────────────────────────────────────

const obs = (id, name, extra = {}) => ({
  id, kind: id.startsWith("t-") || id.startsWith("grid:") ? "temporal" : "sanctoral", name,
  rank: null, precedence: null, color: null, color_alt: null, transferable: false, transfer_to: null, ...extra,
});
const cand = (observance, status = "proper", extra = {}) => ({ observance, status, ...extra });
const WEEKDAY = { season: "ordinary", week: 28, type: "weekday", weekday: "thu", year: "II" };
const SUNDAY = (week, year = "A", season = "ordinary") => ({ season, week, type: "sunday", weekday: null, year });
/** `ResolvedDate` 형식 — 연중 평일(짝수해)이 기본 절기 위치, 대표는 첫 후보. */
const resolvedOf = (date, candidates, extra = {}) => ({
  date, coord: WEEKDAY, candidates, official: candidates[0] || null, periods: [],
  color: "green", colors: ["green"], colorAlt: null, ...extra,
});
const grid = (id, name) => cand(obs(`grid:${id}`, name));
/** 그날의 평범한 평일 — 이름 없는 격자 하나. */
const plainDay = (date) => resolvedOf(date, [grid("ordinary-28-weekday-thu", "연중 28주 목요일")]);

// ── 블록 이름이 겹치지 않는다 ─────────────────────────────────────────────────

test("CALENDAR_MODEL 의 최상위 이름이 엔진 · 전례독서 · verse-spec 블록과 겹치지 않는다 — 한 vm 에서 함수가 조용히 덮이지 않게", () => {
  const names = (src) => new Set([...src.matchAll(/^(?:function|const|let|var)\s+([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]));
  const mine = names(extractBlock("CALENDAR_MODEL", CALENDAR_SOURCE));
  assert.ok(mine.has("buildWeek") && mine.has("calendarDay"), "이름 추출이 동작한다");
  for (const [name, source] of BLOCKS.slice(0, -1)) {
    const clash = [...names(extractBlock(name, source))].filter((n) => mine.has(n));
    same(clash, [], `${name} 와 겹치는 이름`);
  }
  same([...names(SEASON_BLOCK)].filter((n) => mine.has(n)), [], "season.js 와 겹치는 이름");
});

// ── 달 주소 ───────────────────────────────────────────────────────────────────

test("parseMonthParam: YYYY-MM 만 · 달 1~12 · 교회력을 계산하는 연도(1583~9999) 안", () => {
  same(ctx.parseMonthParam("2026-10"), { y: 2026, m: 10 });
  same(ctx.parseMonthParam("9999-12"), { y: 9999, m: 12 });
  same(ctx.parseMonthParam("1583-01"), { y: 1583, m: 1 });
  for (const bad of ["2026-13", "2026-00", "2026-1", "26-10", "2026-10-15", "abcd-10", "1582-12", "10000-01", "", null, undefined]) {
    assert.strictEqual(ctx.parseMonthParam(bad), null, String(bad));
  }
});

test("monthStepPath: 해를 넘는 앞뒤 달, 이번 달은 날짜 없이 /calendar, 계산 범위 밖은 null(이전/다음 단추가 사라진다)", () => {
  assert.strictEqual(ctx.monthStepPath(2026, 1, -1, "2026-11-17"), "/calendar/2025-12");
  assert.strictEqual(ctx.monthStepPath(2026, 12, 1, "2026-11-17"), "/calendar/2027-01");
  assert.strictEqual(ctx.monthStepPath(2026, 12, -1, "2026-11-17"), "/calendar");   // 이번 달
  assert.strictEqual(ctx.monthStepPath(2026, 10, 1, "2026-11-17"), "/calendar");
  assert.strictEqual(ctx.monthStepPath(1583, 1, -1, "2026-11-17"), null);
  assert.strictEqual(ctx.monthStepPath(9999, 12, 1, "2026-11-17"), null);
});

test("listStepPath: 앞뒤 달 1일의 줄, 그날이 오늘(매달 1일)이면 날짜 없이 /calendar/list, 계산 범위 밖은 null", () => {
  assert.strictEqual(ctx.listStepPath(2026, 11, 1, "2026-11-17"), "/calendar/list/2026-12-01");
  assert.strictEqual(ctx.listStepPath(2027, 1, -1, "2026-11-17"), "/calendar/list/2026-12-01");
  assert.strictEqual(ctx.listStepPath(2026, 11, 1, "2026-12-01"), "/calendar/list");   // 오늘 줄
  assert.strictEqual(ctx.listStepPath(1583, 1, -1, "2026-11-17"), null);
  assert.strictEqual(ctx.listStepPath(9999, 12, 1, "2026-11-17"), null);
});

// ── 월간 표의 배치 ────────────────────────────────────────────────────────────

/** 그 달 1일이 있는 주부터 여섯 주의 칸 — 월간 표가 그 달을 열 때 처음 보이는 주들(ADR-093 §1). */
const monthCells = (y, m, today, resolve, rowOf = () => null) => {
  const first = ctx.toKey(y, m, 1);
  const sunday = ctx.gridDate(first, -ctx.dayOfWeek(first));
  return Array.from({ length: 6 }, (_, w) => ctx.buildWeek(ctx.gridDate(sunday, w * 7), today, resolve, rowOf)).flat();
};

test("buildWeek: 일요일부터 일곱 칸. 칸은 그날의 전례독서로 가고 탭은 시각으로 고른다(ADR-093 §3). 달의 1일은 달을 함께 적는다", () => {
  const calls = [];
  const cells = ctx.buildWeek("2026-09-27", "2026-10-01", (d) => { calls.push(d); return plainDay(d); }, () => null);
  same(cells.map((c) => c.date), ["2026-09-27", "2026-09-28", "2026-09-29", "2026-09-30", "2026-10-01", "2026-10-02", "2026-10-03"]);
  same(cells.map((c) => c.weekday), [0, 1, 2, 3, 4, 5, 6]);
  same(cells.map((c) => c.dateText), ["27", "28", "29", "30", "10월 1일", "2", "3"]);
  same(cells.map((c) => c.month), ["2026-09", "2026-09", "2026-09", "2026-09", "2026-10", "2026-10", "2026-10"]);
  assert.strictEqual(cells[0].href, "/lectionary/2026-09-27?office=auto");
  assert.strictEqual(cells[4].href, "/lectionary/2026-10-01?office=auto");   // 오늘도 날짜를 적는다(목록 줄과 같다)
  same(cells.filter((c) => c.isToday).map((c) => c.date), ["2026-10-01"]);
  assert.strictEqual(calls.length, 7);
});

test("buildWeek: 계산 범위 끝(1583년 1월 · 9999년 12월) — 범위 밖 칸은 엔진과 목록 줄에 묻지 않고 링크가 없다", () => {
  const asked = [];
  const first = ctx.buildWeek("1582-12-26", "2026-10-15", (d) => { asked.push(d); return plainDay(d); }, (d) => { asked.push(`row ${d}`); return null; });
  assert.strictEqual(first[0].date, "1582-12-26");
  assert.strictEqual(first[0].href, null);
  same(first[0].colors, []);
  same(first[0].saints, []);
  assert.strictEqual(first[6].date, "1583-01-01");
  assert.ok(first[6].href);
  same(asked, ["1583-01-01", "row 1583-01-01"]);
  const last = ctx.buildWeek("9999-12-26", "2026-10-15", plainDay, () => null);
  same(last.filter((c) => c.href === null).map((c) => c.date), ["10000-01-01"]);
});

test("weekCellOf: 다른 성인은 목록 줄의 축일과 그 밖의 줄에서 괄호 설명과 뒤의 설명을 떼고, 칸 이름과 같은 것과 옮김 안내는 뺀다(ADR-093 §2)", () => {
  const resolved = resolvedOf("2026-12-03", [cand(obs("d1203-프란시스-사베리오", "프란시스 사베리오(선교사, 동양 수호성인, 1552년)", { rank: "minor_feast" }), "proper", { has_proper: true })]);
  const row = { feasts: ["프란시스 사베리오(선교사, 동양 수호성인, 1552년)", "암브로스(밀라노의 주교, 397년)"], lines: ["삼일절 · 대체 독서", "1월 4일로 옮겨 지킬 수 있음"],
    readings: [{ name: "감사성찬례", note: null, refs: ["이사 26:1-6", "시편 118:18-27"] }, { name: "아침기도", note: null, refs: ["시편 1"] }] };
  const cell = ctx.weekCellOf("2026-12-03", "2026-10-15", resolved, row);
  same(cell.saints, ["암브로스", "삼일절"]);
  // 절기와 주의 이름으로 시작하는 줄(대체 독서의 안내)은 기리는 이가 아니다
  same(ctx.weekCellOf("2026-12-03", "2026-10-15", resolved, { ...row, lines: ["연중 4주 · 주의 봉헌 축일 대체 독서", "1992년 9월 29일 관구설립일"] }).saints, ["암브로스"]);
  // 독서는 감사성찬례만 칸에 적는다. 아침기도와 저녁기도는 미리 보기에 있다
  same(cell.readings.map((r) => r.name), ["감사성찬례"]);
  // 링크 이름에 보이는 글을 모두 싣는다(WCAG 2.5.3)
  assert.ok(cell.label.endsWith("암브로스, 삼일절, 감사성찬례 이사 26:1-6, 시편 118:18-27"), cell.label);
  // 독서 묶음이 없으면(줄이 null) 캘린더 묶음의 다른 후보 이름이고, 그날 지키지 않는 후보는 뺀다
  const offline = resolvedOf("2026-12-07", [cand(obs("d1207-성-니콜라", "성 니콜라", { rank: "major_feast" })), cand(obs("d1207-암브로스", "암브로스(밀라노의 주교, 397년)", { rank: "minor_feast" })),
    cand(obs("d1206-x", "옮겨 간 이", { rank: "minor_feast" }), "transferred_out")]);
  same(ctx.weekCellOf("2026-12-07", "2026-10-15", offline, null).saints, ["암브로스"]);
  same(ctx.weekCellOf("2026-12-07", "2026-10-15", offline, null).readings, []);
});

test("mostVisibleMonth: 보이는 비율만큼 주의 날을 달마다 세어 가장 많은 달, 같으면 앞의 달이다(ADR-093 §1)", () => {
  const week = (a, n) => [...Array(n).fill(a[0]), ...Array(7 - n).fill(a[1])];
  // 11.29-12.5 주가 맨 위에 반만 보이고 12월의 두 주가 다 보인다
  assert.strictEqual(ctx.mostVisibleMonth([{ months: week(["2026-11", "2026-12"], 2), seen: 0.5 }, { months: week(["2026-12"], 7), seen: 1 }]), "2026-12");
  // 1월이 넷, 12월이 셋인 주 하나뿐이면 1월이다
  assert.strictEqual(ctx.mostVisibleMonth([{ months: week(["2026-12", "2027-01"], 3), seen: 1 }]), "2027-01");
  // 같으면 앞의 달
  assert.strictEqual(ctx.mostVisibleMonth([{ months: week(["2026-12", "2027-01"], 3), seen: 1 }, { months: week(["2026-12"], 7), seen: 1 / 7 }]), "2026-12");
  assert.strictEqual(ctx.mostVisibleMonth([]), null);
  assert.strictEqual(ctx.mostVisibleMonth([{ months: week(["2026-12"], 7), seen: 0 }]), null);
});

test("monthBarOf: 상단 바의 ‹ ›는 앞뒤 달, 「오늘」은 오늘의 전례독서, 오른쪽 단추는 목록이다. 계산 범위 끝에서는 단추가 사라진다", () => {
  const m = ctx.monthBarOf(2026, 10, "2026-10-15");
  assert.strictEqual(m.title, "2026년 10월");
  same(m.lengths, ["2026년 10월", "26년 10월", "10월"]);   // 폭이 모자랄 때의 표기(ADR-062 §4)
  same(m.hrefs, { prev: "/calendar/2026-09", next: "/calendar/2026-11", today: "/lectionary?office=auto", view: "/calendar/list" });
  same(ctx.monthBarOf(2026, 12, "2026-10-15").hrefs, { prev: "/calendar/2026-11", next: "/calendar/2027-01", today: "/lectionary?office=auto", view: "/calendar/list/2026-12-01" });
  assert.strictEqual(ctx.monthBarOf(2026, 12, "2026-11-17").hrefs.prev, "/calendar");   // 이번 달로 가는 ‹는 날짜 없이
  assert.strictEqual(ctx.monthBarOf(1583, 1, "2026-10-15").hrefs.prev, null);
  assert.strictEqual(ctx.monthBarOf(9999, 12, "2026-10-15").hrefs.next, null);
});

// ── 칸의 이름 하나(사용자 결정 2026-10-15) ────────────────────────────────────

test("calendarDay: 대표가 고유 본문이 있는 축일이면 그 이름 — 괄호 설명은 떼고 전체 이름은 title", () => {
  const teresa = cand(obs("d1015-아빌라의-데레사", "아빌라의 데레사(1592년)", { rank: "minor_feast", color: "white", sanctoral_class: "saint", has_proper: true }));
  const d = ctx.calendarDay("2026-10-15", resolvedOf("2026-10-15", [teresa, grid("ordinary-28-weekday-thu", "연중 28주 목요일")],
    { color: "white", colors: ["white"] }));
  assert.strictEqual(d.cellName, "아빌라의 데레사");
  assert.strictEqual(d.cellTitle, "아빌라의 데레사(1592년)");
  same(d.primary, { name: "아빌라의 데레사", title: "아빌라의 데레사(1592년)", suffix: "", away: false });
  same(d.others, []);   // 격자 후보(연중 28주 목요일)는 줄에도 싣지 않는다 — 독서 화면의 칩이 맡는다
  same(codes(d.colors), ["white"]);
  assert.strictEqual(d.cycle, null);   // 평일은 주기를 싣지 않는다
  assert.strictEqual(d.href, "/calendar/list/2026-10-15");
});

test("calendarDay: 주일은 격자 이름을 「연중29주」처럼 줄인다(ADR-038 §2) — 줄과 링크 이름은 그대로", () => {
  const sunday = grid("ordinary-29-sunday", "연중 29주일");
  const d = ctx.calendarDay("2026-10-18", resolvedOf("2026-10-18", [sunday], { coord: SUNDAY(29) }));
  assert.strictEqual(d.cellName, "연중29주");
  assert.strictEqual(d.primary.name, "연중 29주일");
  assert.strictEqual(d.cycle, "가해");
  assert.strictEqual(ctx.cellLabel("대림1주일"), "대림1주");
  assert.strictEqual(ctx.cellLabel("부활 7주일"), "부활7주");
  assert.strictEqual(ctx.cellLabel("성탄 1주일"), "성탄1주");
  assert.strictEqual(ctx.cellLabel("성지주일"), "성지주일");   // 번호 없는 주일은 그대로
  assert.strictEqual(ctx.cellLabel("삼위일체 주일"), "삼위일체 주일");
  assert.strictEqual(ctx.cellLabel("연중 28주 목요일"), "연중 28주 목요일");
});

test("calendarDay: 주요축일이 아닌 성인 축일(고유 본문 없음)과 기념일은 칸에 적지 않는다(사용자 결정 2026-12-02, ADR-038 §2)", () => {
  const valentine = cand(obs("d0214-발렌틴", "발렌틴(순교자)", { rank: "minor_feast", color: "red", sanctoral_class: "martyr", has_proper: false }));
  const cyril = cand(obs("d0214-키릴과-메토디우스", "키릴과 메토디우스", { rank: "minor_feast", color: "white", sanctoral_class: "missionary", has_proper: false }));
  const saturday = grid("ordinary-5-weekday-sat", "연중 5주 토요일");
  // 2.14 — 대표는 발렌틴이지만 칸은 이름 없이, 링크 이름은 그날의 평일 이름이다
  const feb14 = ctx.calendarDay("2026-02-14", resolvedOf("2026-02-14", [valentine, cyril, saturday], { color: "red", colors: ["red"] }));
  same([feb14.cellName, feb14.cellTitle, feb14.primary.name, feb14.plainName.name], ["", "", "발렌틴", "연중 5주 토요일"]);
  assert.strictEqual(ctx.dayAriaLabel(feb14, false), "2월 14일 토요일, 연중 5주 토요일, 적색 또는 백색");
  // 사계재 날이면 사계재(2026-09-16 니니안과 추계재 수요일)
  const ninian = cand(obs("d0916-니니안", "니니안(주교)", { rank: "minor_feast", color: "white", sanctoral_class: "missionary", has_proper: false }));
  const ember = cand(obs("t-추계재", "추계재", { rank: "feria", color: "violet" }));
  const sep16 = ctx.calendarDay("2026-09-16", resolvedOf("2026-09-16", [ninian, ember, grid("ordinary-24-weekday-wed", "연중 24주 수요일")], { color: "white", colors: ["violet", "white"] }));
  assert.strictEqual(sep16.cellName, "추계재");
  // 고유명 평일이면 그 평일(재의 수요일 후 금요일에 온 성인 — 2025-03-07 페르페투아)
  const perpetua = cand(obs("d0307-페르페투아", "페르페투아와 동료들", { rank: "minor_feast", color: "red", sanctoral_class: "martyr", has_proper: false }));
  const ashFri = cand(obs("grid:lent-0-weekday-fri", "재의 수요일 후 금요일", { properWeekday: true }));
  assert.strictEqual(ctx.calendarDay("2025-03-07", resolvedOf("2025-03-07", [perpetua, ashFri], { color: "red", colors: ["red"] })).cellName, "재의 수요일 후 금요일");
  // 고유 본문이 있는 축일(사도 성 베드로의 탈옥)은 적는다
  const peter = cand(obs("d0801-사도-성-베드로의-탈옥", "사도 성 베드로의 탈옥", { rank: "minor_feast", color: "red", sanctoral_class: "apostle", has_proper: true }));
  assert.strictEqual(ctx.calendarDay("2026-08-01", resolvedOf("2026-08-01", [peter, saturday], { color: "red", colors: ["red"] })).cellName, "사도 성 베드로의 탈옥");
  // 성인이 아닌 축일(병자를 위한 기도일)은 고유 본문이 없어도 적는다
  const sick = cand(obs("d0211-병자를-위한-기도일", "병자를 위한 기도일", { rank: "minor_feast", color: "violet", sanctoral_class: null }));
  assert.strictEqual(ctx.calendarDay("2027-02-11", resolvedOf("2027-02-11", [sick, saturday], { color: "violet", colors: ["violet"] })).cellName, "병자를 위한 기도일");
  // 격자 평일의 기념일(존 웨슬리)도 적지 않는다
  const wesley = cand(obs("d0524-존-웨슬리", "존 웨슬리(사제)", { rank: "commemoration" }));
  assert.strictEqual(ctx.calendarDay("2025-05-24", resolvedOf("2025-05-24", [grid("easter-5-weekday-sat", "부활 5주 토요일"), wesley], { color: "white", colors: ["white"] })).cellName, "");
});

test("calendarDay: 대표가 이름 없는 평일이면 그날 지키는 이름 있는 후보 — 사계재, 없으면 빈 이름", () => {
  const friday = grid("ordinary-24-weekday-fri", "연중 24주 금요일");
  const ember = cand(obs("t-추계재", "추계재", { rank: "feria", precedence: 8, color: "violet" }));
  const d = ctx.calendarDay("2026-09-18", resolvedOf("2026-09-18", [friday, ember], { color: "violet", colors: ["violet"] }));
  assert.strictEqual(d.cellName, "추계재");
  assert.strictEqual(d.primary.name, "연중 24주 금요일");   // 줄의 첫 이름은 그날의 대표
  same(d.others.map((o) => o.name), ["추계재"]);
  same(codes(d.colors), ["violet"]);

  const plain = ctx.calendarDay("2026-10-16", plainDay("2026-10-16"));
  assert.strictEqual(plain.cellName, "");
  assert.strictEqual(plain.primary.name, "연중 28주 목요일");
});

test("calendarDay: 저녁 전례(evening)는 칸 이름이 되지 않는다 — 대표가 격자 평일이어도 칸은 이름 없이, 저녁 전례는 줄에 「· 저녁」(PR #349 리뷰)", () => {
  // 저녁 전례는 그날 저녁 후보다(설계서 R-6.1-evening) — 칸에 실으면 그 이름에 그날 낮의 색 점이 붙는다. 처음 찾은 것은 성탄 밤이 12.24
  // 저녁이던 때다(성탄 밤은 ADR-083으로 12.25 그날의 후보가 되었다). 지금 저녁 전례는 부활밤뿐이고 성 토요일의 대표가 이동 축일 행이라 실데이터에는
  // 없는 경우지만, 저녁 후보를 칸 이름으로 고르는 잠재 결함을 합성으로 지킨다
  const weekday = grid("lent-x-weekday-sat", "사순 토요일");
  const vigil = cand(obs("t-부활밤", "부활밤", { rank: "principal", precedence: 1, color: "white" }), "proper", { evening: true });
  const d = ctx.calendarDay("2026-04-04", resolvedOf("2026-04-04", [weekday, vigil],
    { coord: { season: "lent", week: null, type: "weekday", weekday: "sat", year: "II" }, color: "red", colors: ["red"] }));
  assert.strictEqual(d.cellName, "");
  assert.strictEqual(ctx.dayAriaLabel(d, false), "4월 4일 토요일, 사순 토요일, 적색");
  same(d.others.map((o) => o.name + o.suffix), ["부활밤 · 저녁"]);   // 줄(2단계)에는 남는다
});

test("calendarDay: 고유명 평일(성주간 월~수 · 재의 수요일 후 목~토)은 격자여도 이름을 단다 — 엔진 표지 properWeekday 로 가린다", () => {
  // 절기 위치를 일부러 번호 있는 형식으로 둔다 — 엔진이 주 번호를 매겨도 표지만 있으면 칸 이름은 그대로다(PR #348 리뷰가 짚은 어긋남)
  const holyMon = cand(obs("grid:lent-6-weekday-mon", "성주간 월요일", { properWeekday: true }));
  const d = ctx.calendarDay("2026-03-30", resolvedOf("2026-03-30", [holyMon],
    { coord: { season: "lent", week: 6, type: "weekday", weekday: "mon", year: "A" }, color: "red", colors: ["red"] }));
  assert.strictEqual(d.cellName, "성주간 월요일");
  const lentTue = grid("lent-2-weekday-tue", "사순 2주 화요일");
  const plain = ctx.calendarDay("2026-03-03", resolvedOf("2026-03-03", [lentTue],
    { coord: { season: "lent", week: 2, type: "weekday", weekday: "tue", year: "A" }, color: "violet", colors: ["violet"] }));
  assert.strictEqual(plain.cellName, "");   // 번호 있는 사순 평일은 이름 없는 평일
});

test("calendarDay: 절기 위치가 고유명 평일과 같아도(lent, null, weekday) 표지가 없는 격자는 이름 없는 평일 — 뷰는 절기 위치를 읽지 않는다", () => {
  // 성 목 · 금 · 토의 격자(「성주간 X요일」)가 이 절기 위치에 있다 — 그날의 대표는 이동 축일 행이지만, 격자가 대표로 와도 칸은 비어야 한다
  const holyThu = grid("lent-x-weekday-thu", "성주간 목요일");
  const d = ctx.calendarDay("2026-04-02", resolvedOf("2026-04-02", [holyThu],
    { coord: { season: "lent", week: null, type: "weekday", weekday: "thu", year: "A" }, color: "red", colors: ["red"] }));
  assert.strictEqual(d.cellName, "");
  assert.strictEqual(ctx.dayAriaLabel(d, false), "4월 2일 목요일, 성주간 목요일, 적색");   // 이름 없는 평일 칸 — 링크 이름은 대표 이름
});

test("calendarDay: 옮겨 간 · 생략된 후보는 칸 이름이 되지 않고 줄에서 흐리게(away) — 상태 표시는 칩과 같은 말", () => {
  const sunday = grid("ordinary-29-sunday", "연중 29주일");
  const luke = cand(obs("d1018-성-루가", "성 루가(복음사가)", { rank: "major_feast", color: "red" }), "transferred_out",
    { to: "2026-10-19", displacedBy: sunday.observance.id });
  const d = ctx.calendarDay("2026-10-18", resolvedOf("2026-10-18", [sunday, luke], { coord: SUNDAY(29) }));
  assert.strictEqual(d.cellName, "연중29주");
  same(d.others, [{ name: "성 루가", title: "성 루가(복음사가)", suffix: " · → 10월 19일", away: true }]);

  const weekday = grid("ordinary-29-weekday-tue", "연중 29주 화요일");
  const omitted = cand(obs("d1020-x", "어떤 성인(주교)", { rank: "minor_feast" }), "omitted", { displacedBy: "guard:holy-week" });
  const e = ctx.calendarDay("2026-10-20", resolvedOf("2026-10-20", [weekday, omitted]));
  assert.strictEqual(e.cellName, "");   // 생략된 축일은 그날의 이름이 아니다
  same(e.others.map((o) => [o.name, o.suffix, o.away]), [["어떤 성인", " · 생략", true]]);
});

test("calendarDay: 선택 봉헌(「옮겨 지킬 수 있음」)은 월간 칸에 없고 줄의 보조 이름 — 흐리지 않는다", () => {
  const sunday = grid("easter-7-sunday", "부활 7주일");
  const ascension = cand(obs("t-승천대축일", "승천대축일", { rank: "principal", precedence: 1, color: "white" }), "optional", { from: "2026-05-14" });
  const d = ctx.calendarDay("2026-05-17", resolvedOf("2026-05-17", [ascension, sunday],
    { official: sunday, coord: SUNDAY(7, "A", "easter"), color: "white", colors: ["white"] }));
  assert.strictEqual(d.cellName, "부활7주");
  same(d.others, [{ name: "승천대축일", title: "승천대축일", suffix: " · 5월 14일에서 옮겨 지킬 수 있음", away: false }]);
});

test("calendarDay: 옮겨 온 대표는 줄에서 「… 에서 옮겨 옴」, 기념만 하는 후보는 이름만", () => {
  const james = cand(obs("d0725-사도-성-장-야고보", "사도 성 장 야고보", { rank: "major_feast", color: "red" }), "transferred_in",
    { from: "2027-07-25", displacedBy: "grid:ordinary-17-sunday" });
  const anne = cand(obs("d0726-안나와-요아킴", "안나와 요아킴(성모 마리아의 양친)", { rank: "major_feast", color: "white" }), "commemorated",
    { displacedBy: james.observance.id });
  const d = ctx.calendarDay("2027-07-26", resolvedOf("2027-07-26", [anne, james, grid("ordinary-17-weekday-mon", "연중 17주 월요일")],
    { official: james, color: "red", colors: ["red"] }));
  assert.strictEqual(d.cellName, "사도 성 장 야고보");
  same(d.primary, { name: "사도 성 장 야고보", title: "사도 성 장 야고보", suffix: " · 7월 25일에서 옮겨 옴", away: false });
  same(d.others, [{ name: "안나와 요아킴", title: "안나와 요아킴(성모 마리아의 양친)", suffix: "", away: false }]);
});

test("calendarDay: 색은 그날의 정식 색(병기 포함) — 선택 대체색(장미 · 청)은 싣지 않는다 · colors 가 없으면 color 하나", () => {
  const ninian = cand(obs("d0916-니니안", "니니안(갈로웨이의 주교)", { color: "white" }));
  const ember = cand(obs("t-추계재", "추계재", { color: "violet" }));
  const d = ctx.calendarDay("2026-09-16", resolvedOf("2026-09-16", [ninian, ember], { color: "white", colors: ["violet", "white"] }));
  same(codes(d.colors), ["violet", "white"]);
  const gaudete = ctx.calendarDay("2026-12-13", resolvedOf("2026-12-13", [grid("advent-3-sunday", "대림 3주일")],
    { coord: SUNDAY(3, "B", "advent"), color: "violet", colors: ["violet"], colorAlt: ["rose", "blue"] }));
  same(codes(gaudete.colors), ["violet"]);
  const legacy = ctx.calendarDay("2026-10-16", resolvedOf("2026-10-16", [grid("ordinary-28-weekday-fri", "연중 28주 금요일")],
    { color: "green", colors: [] }));
  same(codes(legacy.colors), ["green"]);
});

test("calendarColorsOf: 월간 칸과 날짜 고르기 판과 목록 줄이 같이 쓰는 색 — colors 그대로, 없으면 color 하나, 엔진이 못 푼 날은 빈 배열", () => {
  const ember = resolvedOf("2026-09-16", [cand(obs("t-추계재", "추계재", { color: "violet" }))], { color: "white", colors: ["violet", "white"] });
  same(ctx.calendarColorsOf(ember), [{ code: "violet", or: false }, { code: "white", or: false }]);
  same(ctx.calendarColorsOf(resolvedOf("2026-10-16", [grid("ordinary-28-weekday-fri", "연중 28주 금요일")], { color: "green", colors: [] })), [{ code: "green", or: false }]);
  same(ctx.calendarColorsOf(null), []);
});

test("calendarColorsOf: 그날 지키는 성인 축일이 둘 이상이고 색이 다르면 성인 색을 모두 더하고 「또는」으로 잇는다(사용자 결정 2026-12-01, known-issues §92)", () => {
  const valentine = cand(obs("d0214-발렌틴", "발렌틴(로마의 사제, 순교자, 269년)", { color: "red", sanctoral_class: "martyr" }));
  const cyril = cand(obs("d0214-키릴과-메토디우스", "키릴과 메토디우스", { color: "white", sanctoral_class: "missionary" }));
  const weekday = grid("ordinary-5-weekday-sat", "연중 5주 토요일");
  // 2.14 — 엔진의 그날 색은 대표(발렌틴)의 적색 하나다
  same(ctx.calendarColorsOf(resolvedOf("2026-02-14", [valentine, cyril, weekday], { color: "red", colors: ["red"] })),
    [{ code: "red", or: false }, { code: "white", or: true }]);
  // 춘계재와 겹친 해(2035-02-14) — 자색 · 적색 또는 백색
  const ember = cand(obs("t-춘계재", "춘계재", { color: "violet" }));
  same(ctx.calendarColorsOf(resolvedOf("2035-02-14", [valentine, cyril, ember, weekday], { color: "red", colors: ["violet", "red"] })),
    [{ code: "violet", or: false }, { code: "red", or: false }, { code: "white", or: true }]);
  // 후보 차례가 성인 유형 차례와 달라도 머리(memorialOf)와 같은 차례이고, 그날의 색에 이미 있는 성인 색 뒤의 색은 「또는」이다
  same(ctx.calendarColorsOf(resolvedOf("2026-02-14", [cyril, valentine, weekday], { color: "white", colors: ["white"] })),
    [{ code: "white", or: false }, { code: "red", or: true }]);
  // 성인이 하나뿐인 날(3.1 — 대표는 삼일절, 데이빗 백색)은 더하지 않는다
  const samil = cand(obs("d0301-삼일절", "삼일절", { color: "green", sanctoral_class: "national" }));
  const david = cand(obs("d0301-데이빗", "데이빗(메네비아의 주교)", { color: "white", sanctoral_class: "pastor" }));
  same(ctx.calendarColorsOf(resolvedOf("2027-03-01", [samil, david, weekday], { color: "green", colors: ["green"] })), [{ code: "green", or: false }]);
  // 색이 같은 성인 둘(6.9 에프렘과 콜룸바), 기념만 하는 성인, 저녁 전례는 더하지 않는다
  const ephrem = cand(obs("d0609-에프렘", "에프렘", { color: "white", sanctoral_class: "teacher" }));
  const columba = cand(obs("d0609-콜룸바", "콜룸바", { color: "white", sanctoral_class: "monastic" }));
  same(ctx.calendarColorsOf(resolvedOf("2026-06-09", [ephrem, columba, weekday], { color: "white", colors: ["white"] })), [{ code: "white", or: false }]);
  const commemorated = cand(obs("d0214-키릴과-메토디우스", "키릴과 메토디우스", { color: "white", sanctoral_class: "missionary" }), "commemorated");
  same(ctx.calendarColorsOf(resolvedOf("2026-02-14", [valentine, commemorated, weekday], { color: "red", colors: ["red"] })), [{ code: "red", or: false }]);
  const evening = cand(obs("d0214-키릴과-메토디우스", "키릴과 메토디우스", { color: "white", sanctoral_class: "missionary" }), "proper", { evening: true });
  same(ctx.calendarColorsOf(resolvedOf("2026-02-14", [valentine, evening, weekday], { color: "red", colors: ["red"] })), [{ code: "red", or: false }]);
});

test("calendarDay: 전례년 첫날(대림 1주일 — 엔진 liturgicalYearOf 가 바뀌는 날)에 「나해 시작」, 그 전날 · 다음 주일엔 없다", () => {
  const advent1 = cand(obs("t-대림1주일", "대림1주일", { rank: "privileged_sunday", color: "violet" }));
  const d = ctx.calendarDay("2026-11-29", resolvedOf("2026-11-29", [advent1], { coord: SUNDAY(1, "B", "advent"), color: "violet", colors: ["violet"] }));
  assert.strictEqual(d.yearStart, "나해 시작");
  assert.strictEqual(d.cycle, "나해");
  assert.strictEqual(d.cellName, "대림1주");
  const eve = ctx.calendarDay("2026-11-28", plainDay("2026-11-28"));
  assert.strictEqual(eve.yearStart, null);
  const advent2 = ctx.calendarDay("2026-12-06", resolvedOf("2026-12-06", [grid("advent-2-sunday", "대림 2주일")],
    { coord: SUNDAY(2, "B", "advent"), color: "violet", colors: ["violet"] }));
  assert.strictEqual(advent2.yearStart, null);
  assert.strictEqual(advent2.cycle, "나해");
});

test("calendarDay: 엔진이 못 푼 날(null)은 날짜만 — 링크 · 이름 · 색 없음", () => {
  same(ctx.calendarDay("1582-12-31", null), {
    date: "1582-12-31", day: 31, weekday: 5, href: null, cellName: "", cellTitle: "", cellSuffix: "",
    primary: null, others: [], plainName: null, colors: [], cycle: null, yearStart: null,
  });
});

// ── 링크 이름(접근성) ─────────────────────────────────────────────────────────

test("dayAriaLabel: 「오늘, 9월 21일 월요일, 사도 성 마태오, 적색」 — 색 이름은 글자로(색만으로 전하지 않는다)", () => {
  const matthew = cand(obs("d0921-사도-성-마태오", "사도 성 마태오(복음사가)", { rank: "major_feast", color: "red", sanctoral_class: "evangelist" }));
  const d = ctx.calendarDay("2026-09-21", resolvedOf("2026-09-21", [matthew], { color: "red", colors: ["red"] }));
  assert.strictEqual(ctx.dayAriaLabel(d, true), "오늘, 9월 21일 월요일, 사도 성 마태오, 적색");
  assert.strictEqual(ctx.dayAriaLabel(d, false), "9월 21일 월요일, 사도 성 마태오, 적색");
  // 이름 없는 평일도 링크 이름에는 그날의 이름이 있다 · 병기 색은 둘 다
  const ember = ctx.calendarDay("2026-09-16", resolvedOf("2026-09-16",
    [cand(obs("d0916-니니안", "니니안(주교)", { color: "white" })), cand(obs("t-추계재", "추계재", { color: "violet" }))],
    { color: "white", colors: ["violet", "white"] }));
  assert.strictEqual(ctx.dayAriaLabel(ember, false), "9월 16일 수요일, 니니안, 자색 · 백색");
  // 성인 색끼리는 「또는」이다(2.14, 사용자 결정 2026-12-01)
  const both = ctx.calendarDay("2026-02-14", resolvedOf("2026-02-14",
    [cand(obs("d0214-발렌틴", "발렌틴(순교자)", { color: "red", sanctoral_class: "martyr" })),
      cand(obs("d0214-키릴과-메토디우스", "키릴과 메토디우스", { color: "white", sanctoral_class: "missionary" }))],
    { color: "red", colors: ["red"] }));
  assert.strictEqual(ctx.dayAriaLabel(both, false), "2월 14일 토요일, 발렌틴, 적색 또는 백색");
  const advent1 = ctx.calendarDay("2026-11-29", resolvedOf("2026-11-29", [cand(obs("t-대림1주일", "대림1주일"))],
    { coord: SUNDAY(1, "B", "advent"), color: "violet", colors: ["violet"] }));
  assert.strictEqual(ctx.dayAriaLabel(advent1, false), "11월 29일 일요일, 대림1주, 나해 시작, 자색");
  const blank = ctx.calendarDay("1582-12-31", null);
  assert.strictEqual(ctx.dayAriaLabel(blank, false), "12월 31일 금요일");
});

test("dayAriaLabel: 이름은 칸에 보이는 그대로(WCAG 2.5.3) — 사계재 칸 「추계재」 · 주일 「연중29주」 · 상태 표시는 붙고, 이름 없는 평일만 대표 이름", () => {
  // 대표가 격자 평일인 사계재 날 — 칸은 「추계재」를 보이므로 링크 이름도 「추계재」(대표 「연중 24주 금요일」이 아니라 — PR #348 리뷰)
  const ember = ctx.calendarDay("2026-09-18", resolvedOf("2026-09-18",
    [grid("ordinary-24-weekday-fri", "연중 24주 금요일"), cand(obs("t-추계재", "추계재", { rank: "feria", color: "violet" }))],
    { color: "violet", colors: ["violet"] }));
  assert.strictEqual(ember.cellName, "추계재");
  assert.strictEqual(ctx.dayAriaLabel(ember, false), "9월 18일 금요일, 추계재, 자색");
  // 주일 — 보이는 「연중29주」 그대로(앞의 「일요일」이 「주일」을 대신 말한다)
  const sunday = ctx.calendarDay("2026-10-18", resolvedOf("2026-10-18", [grid("ordinary-29-sunday", "연중 29주일")], { coord: SUNDAY(29) }));
  assert.strictEqual(ctx.dayAriaLabel(sunday, false), "10월 18일 일요일, 연중29주, 녹색");
  // 격자 평일 칸의 기념일 — 칸에 적지 않으므로(사용자 결정 2026-12-02) 링크 이름은 그날의 평일 이름이다
  const wesley = ctx.calendarDay("2025-05-24", resolvedOf("2025-05-24",
    [grid("easter-5-weekday-sat", "부활 5주 토요일"), cand(obs("d0524-존-웨슬리", "존 웨슬리(사제)", { rank: "commemoration" }))],
    { color: "white", colors: ["white"] }));
  assert.strictEqual(wesley.cellName, "");
  assert.strictEqual(ctx.dayAriaLabel(wesley, false), "5월 24일 토요일, 부활 5주 토요일, 백색");
  // 옮겨 온 대표 — 상태 표시 「· 7월 25일에서 옮겨 옴」은 칸에 안 보이고 링크 이름에 붙는다
  const james = cand(obs("d0725-사도-성-장-야고보", "사도 성 장 야고보", { rank: "major_feast", color: "red" }), "transferred_in", { from: "2027-07-25" });
  const moved = ctx.calendarDay("2027-07-26", resolvedOf("2027-07-26", [james], { color: "red", colors: ["red"] }));
  assert.strictEqual(ctx.dayAriaLabel(moved, false), "7월 26일 월요일, 사도 성 장 야고보 · 7월 25일에서 옮겨 옴, 적색");
  // 이름 없는 평일 — 칸에는 날짜뿐이라 대표(격자) 이름이 링크 이름의 이름
  const plain = ctx.calendarDay("2026-10-16", plainDay("2026-10-16"));
  assert.strictEqual(plain.cellName, "");
  assert.strictEqual(ctx.dayAriaLabel(plain, false), "10월 16일 금요일, 연중 28주 목요일, 녹색");
});

test("buildWeek: 칸에 보이는 이름은 늘 그 칸의 링크 이름 안에 있다(WCAG 2.5.3)", () => {
  // 주일은 주일의 절기 위치, 18일은 사계재(격자 평일이 대표), 나머지는 이름 없는 평일
  const resolve = (d) => {
    if (ctx.dayOfWeek(d) === 0) return resolvedOf(d, [grid("ordinary-x-sunday", "연중 24주일")], { coord: SUNDAY(24) });
    if (d.endsWith("-18")) {
      return resolvedOf(d, [grid("ordinary-x-weekday", "연중 24주 금요일"), cand(obs("t-추계재", "추계재", { rank: "feria" }))]);
    }
    return plainDay(d);
  };
  const cells = monthCells(2026, 9, "2026-10-15", resolve);
  const named = cells.filter((c) => c.cellName);
  assert.ok(named.length >= 7, "주일 · 사계재 칸이 이름을 단다");
  for (const c of named) assert.ok(c.label.includes(c.cellName), `${c.date}: 「${c.cellName}」 ⊄ 「${c.label}」`);
});

test("calendarDay: 전례년 경계는 주일에만 견준다 — 평일 칸은 liturgicalYearOf 를 호출하지 않는다(PR #348 리뷰 — 42칸마다 두 번씩 셈하던 것)", () => {
  const original = ctx.liturgicalYearOf;
  let calls = 0;
  ctx.liturgicalYearOf = (d) => { calls++; return original(d); };
  try {
    const resolve = (d) => (ctx.dayOfWeek(d) === 0
      ? resolvedOf(d, [grid("ordinary-x-sunday", "연중 29주일")], { coord: SUNDAY(29) })
      : plainDay(d));
    monthCells(2026, 10, "2026-10-15", resolve);
    assert.strictEqual(calls, 6 * 2, "주일 여섯 칸 × (그날 · 앞날)");
  } finally {
    ctx.liturgicalYearOf = original;
  }
});

test("buildWeek: 엔진 날짜 덧셈이 실패하면 틀린 표를 그리지 않고 멈춘다 — 같은 날짜로 메우지 않는다(PR #348 리뷰)", () => {
  assert.throws(() => ctx.gridDate("2026-13-01", 1), /calendar grid/);
  assert.throws(() => ctx.buildWeek("2026-13-01", "2026-10-15", plainDay, () => null), /calendar grid/);
  assert.strictEqual(ctx.gridDate("9999-12-31", 8), "10000-01-08");   // 계산 범위 끝 표의 뒤 칸까지는 낸다
});

test("buildWeek: 다른 성인과 독서가 없는 칸의 label 은 dayAriaLabel 과 같고, 오늘 칸만 「오늘」로 시작한다", () => {
  const cells = monthCells(2026, 10, "2026-10-15", plainDay);
  for (const c of cells) assert.strictEqual(c.label, ctx.dayAriaLabel(c, c.isToday), c.date);
  same(cells.filter((c) => c.label.startsWith("오늘")).map((c) => c.date), ["2026-10-15"]);
});

// ── 목록 줄(ADR-038 §2 「목록 보기」) ────────────────────────────────────────

/** 전례독서 모델 가운데 줄이 읽는 곳만. */
const headModel = (date, resolved, extra = {}) => ({
  date, resolved, selected: resolved.candidates[0], initial: resolved.candidates[0], publicInitial: resolved.candidates[0], dayName: "연중 28주 목요일",
  colors: ["green"], colorAlt: [], colorsOr: false, cycle: "짝수해", fast: null,
  selectedNote: null, transferNotes: [], memorialSaints: [], passiveDays: [], foundingLines: [], commemorations: [],
  textlessDays: [], dedicationLines: [], choices: [], ...extra,
});

test("listRowOf: 평범한 평일도 줄이 있고 보통 굵기다 — 평일 이름과 해는 적지 않고 색은 링크 이름에 싣는다(ADR-060 §2)", () => {
  const r = ctx.listRowOf(headModel("2026-10-15", plainDay("2026-10-15")), "2026-10-14", "연중 28주");
  assert.strictEqual(r.date, "2026-10-15");
  assert.strictEqual(r.day, 15);
  assert.strictEqual(r.weekday, "목");
  // 줄을 누르면 그날 전례독서 화면이고, 탭은 시각으로 고른다(ADR-066 §2)
  assert.strictEqual(r.href, "/lectionary/2026-10-15?office=auto");
  assert.strictEqual(r.isToday, false);
  assert.strictEqual(r.level, "");
  assert.strictEqual(r.title, "");   // 「연중 28주」는 주간 라벨에 있다
  assert.strictEqual(r.week, "연중 28주");
  assert.strictEqual(r.isSunday, false);
  same(r.colors, [{ code: "green", name: "녹색", or: false }]);
  same(r.meta, []);
  same(r.lines, []);
  same(r.readings, []);   // 모델에 독서가 없으면 장절도 없다
  assert.strictEqual(r.label, "10월 15일 목요일, 녹색");
});

test("listRowOf: 글의 차례 — 소재일과 축성일 한 줄, 이름 줄, 다른 전례일. 옮김 안내는 적지 않는다", () => {
  const resolved = resolvedOf("2026-12-07", [cand(obs("d1206", "성 니콜라", { rank: "major_feast" }))], { color: "white", colors: ["white"] });
  const r = ctx.listRowOf(headModel("2026-12-07", resolved, {
    dayName: "성 니콜라(대한성공회 수호성인)",
    selectedNote: "12월 6일에서 옮겨 옴",
    transferNotes: ["누군가 축일을 12월 8일로 옮김"],
    memorialSaints: [cand(obs("d1207", "암브로스(밀라노의 주교)"))],
    dedicationLines: ["서울산성당 축성일"],
    choices: [
      { candidate: cand(obs("grid:advent-2-1", "대림 2주 월요일")), name: "대림 2주 월요일", suffix: "", active: false },
      { candidate: resolved.candidates[0], name: "성 니콜라", suffix: "", active: true },
    ],
    colors: ["white"], fast: "minor",
    slots: [{ label: "이사 61:1-3" }, { label: "시편 96" }, { label: "마태 9:35-38" }], track: null,
  }), "2026-12-07", "대림 2주");
  same(r.meta, ["소재일", "서울산성당 축성"]);   // 축성일은 소재일과 한 줄이고 「축성」으로 줄인다(사용자 결정 2026-11-27)
  same([r.feasts, r.lines], [["암브로스(밀라노의 주교)"], []]);   // 아래 줄의 「축일」도 뗀다(사용자 결정 2026-11-27). 옮김 안내는 적지 않는다. 다른 전례일의 평일 이름은 주간 라벨과 같아 적지 않는다
  assert.strictEqual(r.level, "major");
  assert.strictEqual(r.isToday, true);
  assert.ok(r.label.startsWith("오늘, 12월 7일 월요일, 성 니콜라, 대한성공회 수호성인, 백색, 암브로스(밀라노의 주교), 소재일, 서울산성당 축성"), r.label);
  same(r.readings, [{ name: "감사성찬례", note: null, refs: ["이사 61:1-3", "시편 96", "마태 9:35-38"], office: "eucharist", read: false }]);
  assert.ok(r.label.endsWith("서울산성당 축성, 감사성찬례 이사 61:1-3, 시편 96, 마태 9:35-38"), r.label);
});

test("listRowOf: 사계재는 제목 아래 첫 줄이다 — 성인 축일과 소재일, 축성의 줄보다 위(사용자 결정 2026-12-02, ADR-060 §2)", () => {
  const weekday = cand(obs("grid:ordinary-24-wed", "연중 24주 수요일"));
  const ember = cand(obs("ember-autumn-wed", "추계재", { rule: { kind: "ember_wfs" }, color: "violet" }));
  const resolved = resolvedOf("2026-09-16", [weekday, ember], { color: "violet", colors: ["violet"] });
  const r = ctx.listRowOf(headModel("2026-09-16", resolved, {
    dayName: "연중 24주 수요일",
    memorialSaints: [cand(obs("d0916", "니니안(갈로웨이의 주교)"))],
    commemorations: [cand(obs("c0916", "누군가 서품(1965년)"))],
    dedicationLines: ["넙성성당 축성일"],
    choices: [
      { candidate: weekday, name: "연중 24주 수요일", suffix: "", active: true },
      { candidate: ember, name: "성직자의 성소를 위한 추계재", suffix: "", active: false },
    ],
    fast: "minor",
  }), "2026-01-01", "연중 24주");
  same([r.title, r.embers, r.feasts, r.meta, r.lines],
    ["", ["성직자의 성소를 위한 추계재"], ["니니안(갈로웨이의 주교)"], ["소재일", "넙성성당 축성"], ["누군가 서품(1965년)"]]);
  // 링크 이름도 보이는 차례다
  assert.strictEqual(r.label, "9월 16일 수요일, 자색, 성직자의 성소를 위한 추계재, 니니안(갈로웨이의 주교), 소재일, 넙성성당 축성, 누군가 서품(1965년)");
});

test("listRowOf: 트랙이 있는 주일은 「감사성찬례」 아래에 트랙 이름을 적는다", () => {
  const coord = SUNDAY(28);
  const resolved = resolvedOf("2026-10-11", [grid("ordinary-28", "연중 28주일")], { coord });
  const r = ctx.listRowOf(headModel("2026-10-11", resolved, { dayName: "연중 28주일", slots: [{ label: "열왕하 5:14-17" }], track: 2 }), "2026-01-01", "연중 28주");
  assert.strictEqual(r.title, "연중 28주일");   // 주일 이름은 주간 라벨과 달라 그대로다
  assert.strictEqual(r.isSunday, true);
  same(r.readings, [{ name: "감사성찬례", note: "복음 주제", refs: ["열왕하 5:14-17"], office: "eucharist", read: false }]);
  assert.ok(r.label.includes("감사성찬례 복음 주제 열왕하 5:14-17"), r.label);
});

test("otherEucharistIdsOf: 그날 따로 드리는 감사성찬례는 저녁 전례와 같은 날의 다른 대축일뿐이다. 고르는 독서는 넣지 않는다(ADR-060 §2)", () => {
  const row = (candidate, active, name = String(candidate.observance.name)) => ({ candidate, name, suffix: "", active });
  // 12.25 — 성탄 낮(처음 보이는 독서), 밤, 새벽은 세 감사성찬례다(ADR-083). 대체 독서로 보이는 격자 평일은 넣지 않는다
  const day = cand(obs("d1225-성탄-낮", "성탄 낮", { rank: "principal" }));
  const night = cand(obs("d1225-성탄-밤", "성탄 밤", { rank: "principal" }));
  const dawn = cand(obs("d1225-성탄-새벽", "성탄 새벽", { rank: "principal" }));
  const weekday = cand(obs("grid:christmas-x-weekday-fri", "성탄 후 금요일", { rank: "feria" }));
  same(ctx.otherEucharistIdsOf({ selected: day, choices: [row(day, true), row(night, false), row(dawn, false), row(weekday, false)] }),
    ["d1225-성탄-밤", "d1225-성탄-새벽"]);
  // 성 토요일 — 성 토요일과 저녁의 부활밤
  const saturday = cand(obs("t-성-토요일", "성 토요일", { rank: "principal" }));
  const vigil = cand(obs("t-부활밤", "부활밤", { rank: "principal" }), "proper", { evening: true });
  same(ctx.otherEucharistIdsOf({ selected: saturday, choices: [row(saturday, true), row(vigil, false)] }), ["t-부활밤"]);
  // 사계재의 지향, 추수감사주일은 한 감사성찬례에서 고르는 독서다. 세트마다 줄이 있는 후보는 한 번만 센다(부활밤의 두 줄)
  const ember = cand(obs("ember-autumn-fri", "추계재", { rank: "minor_feast" }));
  const sunday = cand(obs("grid:ordinary-33", "연중 33주일", { rank: "sunday" }));
  const harvest = cand(obs("t-추수감사주일", "추수감사주일", { rank: "major_feast" }));
  same(ctx.otherEucharistIdsOf({ selected: weekday, choices: [row(ember, false, "성직후보자"), row(ember, false, "수도자"), row(weekday, true)] }), []);
  same(ctx.otherEucharistIdsOf({ selected: saturday, choices: [row(saturday, true), row(vigil, false, "가"), row(vigil, false, "나")] }), ["t-부활밤"]);
  same(ctx.otherEucharistIdsOf({ selected: sunday, choices: [row(sunday, true), row(harvest, false)] }), []);
  // 주일로 옮겨 지킬 수 있는 대축일(`optional`)은 그 주일의 감사성찬례에서 고르는 독서다
  const epiphany = cand(obs("d0106-공현대축일", "공현대축일", { rank: "principal" }), "optional", { from: "2026-01-06" });
  const christmas2 = cand(obs("grid:christmas-2-sunday", "성탄 2주일", { rank: "privileged_sunday" }));
  same(ctx.otherEucharistIdsOf({ selected: christmas2, choices: [row(epiphany, false), row(christmas2, true)] }), []);
  same(ctx.otherEucharistIdsOf({ selected: saturday, choices: [] }), []);
});

test("listRowOf: 감사성찬례가 둘 이상인 날은 모두 적고, 「감사성찬례」 아래에 저마다 전례일 이름을 적는다(사용자 결정 2026-12-14, ADR-060 §2)", () => {
  const saturday = cand(obs("t-성-토요일", "성 토요일", { rank: "principal" }));
  const vigil = cand(obs("t-부활밤", "부활밤", { rank: "principal" }), "proper", { evening: true });
  const resolved = resolvedOf("2026-04-04", [saturday, vigil], { color: "red", colors: ["red"] });
  const choices = (active) => [
    { candidate: saturday, name: "성 토요일", suffix: "", active: active === saturday },
    { candidate: vigil, name: "부활밤", suffix: " · 저녁", active: active === vigil },
  ];
  const m = headModel("2026-04-04", resolved, { dayName: "성 토요일", choices: choices(saturday), slots: [{ label: "욥기 14:1-14" }, { label: "마태 27:57-66" }], track: null });
  const eve = headModel("2026-04-04", resolved, {
    selected: vigil, dayName: "부활밤", choices: choices(vigil), slots: [{ label: "로마 6:3-11" }, { label: "마태 28:1-10" }], track: null,
  });
  const r = ctx.listRowOf(m, "2026-01-01", "성주간", null, [eve]);
  same(r.readings, [
    { name: "감사성찬례", note: "성 토요일", refs: ["욥기 14:1-14", "마태 27:57-66"], office: "eucharist", read: false },
    { name: "감사성찬례", note: "부활밤", refs: ["로마 6:3-11", "마태 28:1-10"], office: "eucharist", read: false },
  ]);
  assert.ok(r.label.endsWith("감사성찬례 성 토요일 욥기 14:1-14, 마태 27:57-66, 감사성찬례 부활밤 로마 6:3-11, 마태 28:1-10"), r.label);
  // 감사성찬례가 하나뿐인 날은 이름을 적지 않는다. 트랙 이름은 이름 뒤에 잇는다
  same(ctx.listRowOf(m, "2026-01-01", "성주간").readings, [{ name: "감사성찬례", note: null, refs: ["욥기 14:1-14", "마태 27:57-66"], office: "eucharist", read: false }]);
  same(ctx.listRowOf({ ...m, track: 1 }, "2026-01-01", "성주간", null, [eve]).readings[0].note, "성 토요일 · 연속 독서");
  // 독서가 없는 감사성찬례는 줄을 두지 않고, 남은 하나에는 이름을 적지 않는다
  same(ctx.listRowOf(m, "2026-01-01", "성주간", null, [{ ...eve, slots: [] }]).readings.map((x) => x.note), [null]);
  // 그날의 독서가 없고 저녁 전례만 남으면 이름을 적는다. 그날의 감사성찬례로 읽히지 않게 한다
  same(ctx.listRowOf({ ...m, slots: [] }, "2026-01-01", "성주간", null, [eve]).readings.map((x) => x.note), ["부활밤"]);
});

test("listRowOf: 감사성찬례는 드리는 때의 차례다 — 성탄은 밤, 새벽, 낮이고 저녁 전례는 맨 뒤다(사용자 확인 2026-12-14, ADR-060 §2, ADR-083 §3)", () => {
  const model = (candidate, label) => headModel("2026-12-25", resolvedOf("2026-12-25", [candidate]), {
    selected: candidate, choices: [{ candidate, name: String(candidate.observance.name), suffix: "", active: true }], slots: [{ label }], track: null,
  });
  const day = model(cand(obs("d1225-성탄-낮", "성탄 낮", { rank: "principal" })), "요한 1:1-14");
  const night = model(cand(obs("d1225-성탄-밤", "성탄 밤", { rank: "principal" })), "루가 2:1-14");
  const dawn = model(cand(obs("d1225-성탄-새벽", "성탄 새벽", { rank: "principal" })), "루가 2:1-20");
  // 처음 보이는 독서(낮)가 앞에 오고 나머지가 전례독서 목록의 차례(밤, 새벽)로 와도 밤, 새벽, 낮이다(ADR-083 §3)
  same(ctx.listRowOf(day, "2026-01-01", "성탄 후 주간", null, [night, dawn]).readings.map((x) => x.note), ["성탄 밤", "성탄 새벽", "성탄 낮"]);
  same(ctx.listRowOf(dawn, "2026-01-01", "성탄 후 주간", null, [day, night]).readings.map((x) => x.note), ["성탄 밤", "성탄 새벽", "성탄 낮"]);
  // 저녁 전례(부활밤)는 그날 낮의 감사성찬례 뒤다. 표에 없는 전례일은 받은 차례 그대로 앞이다
  const saturday = model(cand(obs("t-성-토요일", "성 토요일", { rank: "principal" })), "마태 27:57-66");
  const vigil = model(cand(obs("t-부활밤", "부활밤", { rank: "principal" }), "proper", { evening: true }), "마태 28:1-10");
  same(ctx.listRowOf(vigil, "2026-01-01", "성주간", null, [saturday]).readings.map((x) => x.note), ["성 토요일", "부활밤"]);
  same(ctx.listRowOf(saturday, "2026-01-01", "성주간", null, [vigil]).readings.map((x) => x.note), ["성 토요일", "부활밤"]);
});

test("성탄대축일: 감사성찬례를 여럿 드리는 축일은 월간 칸과 목록 줄의 제목을 축일 이름 하나로 적는다(사용자 결정 2026-12-15, ADR-083 §3)", () => {
  const day = cand(obs("d1225-성탄-낮", "성탄 낮", { rank: "principal", precedence: 1, color: "white" }));
  const night = cand(obs("d1225-성탄-밤", "성탄 밤", { rank: "principal", precedence: 1, color: "white" }));
  const dawn = cand(obs("d1225-성탄-새벽", "성탄 새벽", { rank: "principal", precedence: 1, color: "white" }));
  const resolved = resolvedOf("2026-12-25", [day, night, dawn], { color: "white", colors: ["white"] });
  const cell = ctx.calendarDay("2026-12-25", resolved);
  same([cell.cellName, cell.cellTitle, cell.primary.name], ["성탄대축일", "성탄대축일", "성탄 낮"]);
  assert.strictEqual(ctx.dayAriaLabel(cell, false), "12월 25일 금요일, 성탄대축일, 백색");
  const row = (candidate, active) => ({ candidate, name: String(candidate.observance.name), suffix: "", active });
  const m = headModel("2026-12-25", resolved, {
    dayName: "성탄 낮", colors: ["white"], choices: [row(night, false), row(dawn, false), row(day, true)], slots: [{ label: "요한 1:1-14" }], track: null,
  });
  const r = ctx.listRowOf(m, "2026-01-01", "성탄 후 주간");
  same([r.title, r.subtitle, r.feasts, r.lines], ["성탄대축일", null, [], []]);   // 성탄 밤, 새벽은 아래 줄에 적지 않는다
  assert.ok(r.label.startsWith("12월 25일 금요일, 성탄대축일, 백색"), r.label);
  // 다른 날은 그대로다
  const plain = ctx.listRowOf(headModel("2026-12-26", resolvedOf("2026-12-26", [cand(obs("d1226", "성 스테파노", { rank: "major_feast" }))]), { dayName: "성 스테파노" }), "2026-01-01", "성탄 후 주간");
  assert.strictEqual(plain.title, "성 스테파노");
});

test("rowTitleOf: 주간 라벨과 같은 평일 이름은 적지 않고, 성인 축일과 기념일은 제목으로 올리지 않고 아래 줄에 둔다(사용자 결정 2026-12-02, ADR-060 §2)", () => {
  same(ctx.rowTitleOf("연중 34주", ["클레멘트(로마의 주교, 순교자, 100년경) 축일"], "연중 34주"),
    { title: "", subtitle: null, feasts: ["클레멘트(로마의 주교, 순교자, 100년경)"], lines: [] });
  same(ctx.rowTitleOf("연중 34주", ["알렉산드리아의 카타리나(순교자, 4세기) 축일", "원주성당 축성일"], "연중 34주"),
    { title: "", subtitle: null, feasts: ["알렉산드리아의 카타리나(순교자, 4세기)"], lines: ["원주성당 축성일"] });
  // 성인이 둘인 날(2.14)은 두 사람이 같은 자리다
  same(ctx.rowTitleOf("연중 5주", ["발렌틴(사제, 의사, 순교자, 로마, 269년경) 축일", "키릴과 메토디우스(슬라브 선교사, 주교, 869년, 885년) 축일"], "연중 5주"),
    { title: "", subtitle: null, feasts: ["발렌틴(사제, 의사, 순교자, 로마, 269년경)", "키릴과 메토디우스(슬라브 선교사, 주교, 869년, 885년)"], lines: [] });
  same(ctx.rowTitleOf("연중 34주", ["성프란시스수녀회 설립 기념일"], "연중 34주"), { title: "", subtitle: null, feasts: [], lines: ["성프란시스수녀회 설립"] });
  // 그날의 제목은 괄호 설명을 아래로 내린다(사용자 결정 2026-11-27). 괄호가 둘이면 그대로다
  same(ctx.rowTitleOf("성 니콜라(대한성공회 수호성인, 미라의 주교, 326년)", [], "대림 2주"),
    { title: "성 니콜라", subtitle: "대한성공회 수호성인, 미라의 주교, 326년", feasts: [], lines: [] });
  same(ctx.rowTitleOf("마틴 루터(종교개혁자, 1546년)와 종교개혁의 순교자들 기념일", [], "연중 30주"),
    { title: "마틴 루터(종교개혁자, 1546년)와 종교개혁의 순교자들 기념일", subtitle: null, feasts: [], lines: [] });
  // 제목이 다른 날도 주간 라벨과 같은 줄(다른 전례일로 내려간 평일)은 적지 않는다(사용자 결정 2026-11-27)
  same(ctx.rowTitleOf("용인성당 축성일", ["연중 3주"], "연중 3주"), { title: "용인성당 축성일", subtitle: null, feasts: [], lines: [] });
  same(ctx.rowTitleOf("연중 34주", ["평택성당 축성일"], "연중 34주"), { title: "", subtitle: null, feasts: [], lines: ["평택성당 축성일"] });
  // 성인의 축일은 축성일, 기념일 줄보다 위(feasts)다(사용자 결정 2026-11-27)
  same(ctx.rowTitleOf("연중 31주", ["삼흥리성당 축성일", "레오나드(은수자, 6세기) 축일"], "연중 31주"),
    { title: "", subtitle: null, feasts: ["레오나드(은수자, 6세기)"], lines: ["삼흥리성당 축성일"] });
  same(ctx.rowTitleOf("연중 34주", ["성 니콜라 축일을 12월 7일로 옮김"], "연중 34주"), { title: "", subtitle: null, feasts: [], lines: ["성 니콜라 축일을 12월 7일로 옮김"] });
  same(ctx.rowTitleOf("연중 2주", ["가 기념일", "나(사제, 300년) 축일"], "연중 2주"), { title: "", subtitle: null, feasts: ["나(사제, 300년)"], lines: ["가"] });
  // 주간 라벨과 다른 제목(주일, 고유 독서가 있는 축일, 「성탄 8일 전」)은 그대로다
  same(ctx.rowTitleOf("성탄 8일 전", ["누구 축일"], "대림 3주"), { title: "성탄 8일 전", subtitle: null, feasts: ["누구"], lines: [] });
});

test("rowTextOf: 절기와 주 번호로 만든 평일 이름에서만 요일을 뺀다(ADR-058 §2)", () => {
  same(["연중 34주 화요일", "대림 1주 월요일", "부활 2주 토요일", "성탄 1주 목요일", "사순 3주 수요일 · 저녁"].map(ctx.rowTextOf),
    ["연중 34주", "대림 1주", "부활 2주", "성탄 1주", "사순 3주 · 저녁"]);
  // 요일이 이름의 일부이거나 주 번호가 없으면 그대로다
  for (const keep of ["성주간 월요일", "재의 수요일", "재의 수요일 후 목요일", "성 금요일", "성탄 후 화요일", "대림1주일", "연중 34주일", "레오나드(은수자, 6세기) 축일"]) {
    assert.strictEqual(ctx.rowTextOf(keep), keep);
  }
});

test("listRowOf: 아침기도와 저녁기도의 장절을 감사성찬례 아래에 적는다. 「또는」은 앞의 것만, 생략 표시는 표의 글자 그대로다(ADR-060 §2)", () => {
  const cell = (label, extra = {}) => ({ slot: "psalm", bookId: "lps", label, refs: [], ...extra });
  const office = {
    date: "2026-10-15", cycle: 2,
    morning: { row: null, readings: [cell("시편 [120], 121, 122, 123"), cell("즈가 11:4-17")] },
    evening: { row: null, readings: [cell("시편 [59, 60]", { or: [cell("시편 19, 46")] }), cell("1고린 3:10-23"), cell("루가 18:31-43")] },
  };
  const m = headModel("2026-10-15", plainDay("2026-10-15"), { slots: [{ label: "묵시 14:14-19" }, { label: "시편 96" }], track: null });
  const r = ctx.listRowOf(m, "2026-01-01", "연중 28주", office);
  same(r.readings, [
    { name: "감사성찬례", note: null, refs: ["묵시 14:14-19", "시편 96"], office: "eucharist", read: false },
    { name: "아침기도", note: null, refs: ["시편 [120], 121, 122, 123", "즈가 11:4-17"], office: "morning", read: false },
    { name: "저녁기도", note: null, refs: ["시편 [59, 60]", "1고린 3:10-23", "루가 18:31-43"], office: "evening", read: false },
  ]);
  // 링크 이름에 보이는 글을 모두 싣는다(WCAG 2.5.3)
  assert.match(r.label, /아침기도 시편 \[120\], 121, 122, 123, 즈가 11:4-17, 저녁기도 시편 \[59, 60\], 1고린 3:10-23, 루가 18:31-43$/);
  // 줄 전체는 여전히 그날 전례독서 화면으로 가는 링크 하나다. 탭은 시각으로 고른다(ADR-066 §2)
  assert.strictEqual(r.href, "/lectionary/2026-10-15?office=auto");
});

test("listRowOf: 그날 읽은 기도의 장절에 표시하고 링크 이름에 「읽음」을 싣는다. 감사성찬례가 여럿이면 모두다(ADR-103 §8)", () => {
  const cell = (label) => ({ slot: "psalm", bookId: "lps", label, refs: [] });
  const office = { date: "2026-10-15", cycle: 2, morning: { row: null, readings: [cell("시편 1")] }, evening: { row: null, readings: [cell("시편 4")] } };
  const m = headModel("2026-10-15", plainDay("2026-10-15"), { slots: [{ label: "묵시 14:14-19" }], track: null });
  const r = ctx.listRowOf(m, "2026-01-01", "연중 28주", office, [], ["eucharist", "evening"]);
  same(r.readings.map((x) => [x.office, x.read]), [["eucharist", true], ["morning", false], ["evening", true]]);
  assert.strictEqual(r.read, "eucharist evening");
  assert.match(r.label, /감사성찬례 읽음 묵시 14:14-19, 아침기도 시편 1, 저녁기도 읽음 시편 4$/);
  const none = ctx.listRowOf(m, "2026-01-01", "연중 28주", office);
  assert.strictEqual(none.read, "");
  assert.ok(!none.label.includes("읽음"));
  const day = headModel("2026-12-25", resolvedOf("2026-12-25", [cand(obs("d1225-성탄-낮", "성탄 낮", { rank: "principal_feast" }))]), { dayName: "성탄 낮", slots: [{ label: "이사 52:7-10" }] });
  const night = { ...day, slots: [{ label: "이사 9:1-6" }] };
  same(ctx.listRowOf(day, "2026-01-01", "성탄 후 주간", null, [night], ["eucharist"]).readings.map((x) => x.read), [true, true]);
});

test("listRowOf: 성무일과 독서 표를 받지 못했거나 그 기도의 독서가 없으면 그 줄을 뺀다(ADR-056 §5)", () => {
  const m = headModel("2026-10-15", plainDay("2026-10-15"), { slots: [{ label: "묵시 14:14-19" }], track: null });
  same(ctx.listRowOf(m, "2026-01-01", "연중 28주", null).readings.map((x) => x.name), ["감사성찬례"]);
  same(ctx.listRowOf(m, "2026-01-01", "연중 28주").readings.map((x) => x.name), ["감사성찬례"]);
  const onlyEvening = {
    date: "2026-10-15", cycle: 2, morning: { row: null, readings: [] },
    evening: { row: null, readings: [{ slot: "psalm", bookId: "lps", label: "시편 4", refs: [] }] },
  };
  same(ctx.listRowOf(m, "2026-01-01", "연중 28주", onlyEvening).readings.map((x) => x.name), ["감사성찬례", "저녁기도"]);
});

test("listRowOf: 굵기 — 주일과 대축일, 주요축일은 major, 축일은 minor", () => {
  const level = (candidate, coord = WEEKDAY) => ctx.listRowOf(headModel("2026-10-15", resolvedOf("2026-10-15", [candidate], { coord })), "2026-01-01", "연중 28주").level;
  assert.strictEqual(level(grid("ordinary-28", "연중 28주일"), SUNDAY(28)), "major");
  assert.strictEqual(level(cand(obs("a", "가", { rank: "principal" }))), "major");
  assert.strictEqual(level(cand(obs("b", "나", { rank: "major_feast" }))), "major");
  assert.strictEqual(level(cand(obs("c", "다", { rank: "minor_feast" }))), "minor");
  assert.strictEqual(level(cand(obs("d", "라", { rank: "regional_festival" }))), "minor");
  assert.strictEqual(level(cand(obs("e", "마", { rank: "commemoration" }))), "");
  // 소속교회 축성일(주요축일 C)이 제목인 평일 줄도 그날의 기본 독서(평일)대로 보통 굵기이고, 월간 칸과 같다(ADR-041 §6, PR #542 리뷰)
  const weekday = cand(obs("grid:ordinary-28-weekday-thu", "연중 28주 목요일", { rank: "feria" }));
  const mine = cand(obs("my-dedication", "용인성당 축성일", { rank: "major_feast" }));
  const r = resolvedOf("2026-10-15", [weekday], { coord: WEEKDAY });
  assert.strictEqual(ctx.listRowOf(headModel("2026-10-15", r, { selected: mine, initial: mine, dayName: "용인성당 축성일" }), "2026-01-01", "연중 28주").level, "");
});

test("listRowOf: 전례년 첫날에도 해를 적지 않는다(ADR-060 §2)", () => {
  const coord = SUNDAY(1, "B", "advent");
  const resolved = resolvedOf("2026-11-29", [grid("advent-1", "대림1주일")], { coord });
  const r = ctx.listRowOf(headModel("2026-11-29", resolved, { cycle: "나해", dayName: "대림1주일" }), "2026-11-07", "대림 1주");
  same(r.meta, []);
  assert.ok(!r.label.includes("나해"), r.label);
});

test("listRowOf: 색은 그날의 색이다 — 함께 적는 색이 둘이면 머리가 하나여도 둘 다 적고, 성인의 색이 다르면 「또는」이다. 선택 대체색은 싣지 않는다", () => {
  // 사계재 날의 축일(2026-09-16 니니안과 추계재) — 전례독서 머리는 고른 독서의 색 하나(백색)이지만 목록 줄은 그날의 [자, 백]이다(사용자 결정 2026-12-01)
  const ember = resolvedOf("2026-09-16", [grid("ordinary-24-weekday-wed", "연중 24주 수요일")], { color: "white", colors: ["violet", "white"], colorAlt: "blue" });
  const both = ctx.listRowOf(headModel("2026-09-16", ember, { colors: ["white"], colorAlt: ["blue"] }), "2026-01-01", "연중 24주");
  same(both.colors.map((c) => [c.code, c.or]), [["violet", false], ["white", false]]);
  assert.ok(both.label.includes("자색 · 백색"), both.label);
  // 성인의 색이 다른 날(2.14) — 줄도 그날의 색이고, 춘계재와 겹친 해(2035-02-14)는 자색이 앞에 붙는다(사용자 결정 2026-12-01, known-issues §92)
  const valentine = cand(obs("d0214-발렌틴", "발렌틴(순교자)", { color: "red", sanctoral_class: "martyr" }));
  const cyril = cand(obs("d0214-키릴과-메토디우스", "키릴과 메토디우스", { color: "white", sanctoral_class: "missionary" }));
  const feb14 = resolvedOf("2026-02-14", [valentine, cyril, grid("ordinary-5-weekday-sat", "연중 5주 토요일")], { color: "red", colors: ["red"] });
  const either = ctx.listRowOf(headModel("2026-02-14", feb14, { colors: ["red", "white"], colorsOr: true }), "2026-01-01", "연중 5주");
  same(either.colors.map((c) => [c.code, c.or]), [["red", false], ["white", true]]);
  assert.ok(either.label.includes("적색 또는 백색"), either.label);
  const ember14 = resolvedOf("2035-02-14", [valentine, cyril, cand(obs("t-춘계재", "춘계재", { color: "violet" }))], { color: "red", colors: ["violet", "red"] });
  const three = ctx.listRowOf(headModel("2035-02-14", ember14, { colors: ["red", "white"], colorsOr: true }), "2026-01-01", "사순 1주");
  same(three.colors.map((c) => [c.code, c.or]), [["violet", false], ["red", false], ["white", true]]);
  assert.ok(three.label.includes("자색 · 적색 또는 백색"), three.label);
});

test("listMonthOf: 앞뒤 달은 1일의 줄, 「오늘」은 오늘 줄, 오른쪽 단추는 그 달", () => {
  const m = ctx.listMonthOf(2028, 2, "2026-10-15");
  assert.strictEqual(m.title, "2028년 2월");
  same(m.lengths, ["2028년 2월", "28년 2월", "2월"]);
  same(m.hrefs, { prev: "/calendar/list/2028-01-01", next: "/calendar/list/2028-03-01", today: "/calendar/list", view: "/calendar/2028-02" });
  assert.strictEqual(ctx.listMonthOf(2026, 10, "2026-10-15").hrefs.view, "/calendar");   // 이번 달
  assert.strictEqual(ctx.listMonthOf(9999, 12, "2026-10-15").hrefs.next, null);   // 계산 범위 끝
  assert.strictEqual(ctx.listMonthOf(1583, 1, "2026-10-15").hrefs.prev, null);
  assert.strictEqual(ctx.listMonthOf(2026, 12, "2026-10-15").hrefs.next, "/calendar/list/2027-01-01");
  assert.strictEqual(ctx.listMonthOf(2026, 11, "2026-12-01").hrefs.next, "/calendar/list");   // 매달 1일에는 오늘 줄
});

test("listPathOf: 오늘 줄에는 날짜를 적지 않고, 다른 날은 날짜를 적는다(사용자 결정 2026-11-07)", () => {
  assert.strictEqual(ctx.listPathOf("2026-10-15", "2026-10-15"), "/calendar/list");
  assert.strictEqual(ctx.listPathOf("2026-10-14", "2026-10-15"), "/calendar/list/2026-10-14");
  assert.strictEqual(ctx.listPathOf("2027-01-01", "2026-10-15"), "/calendar/list/2027-01-01");
});

test("lectionaryPathOf: 전례독서 화면의 날짜 고르기 — 오늘은 날짜 없이 /lectionary, 다른 날은 그 날짜(ADR-038 §2, 2026-11-18)", () => {
  assert.strictEqual(ctx.lectionaryPathOf("2026-11-18", "2026-11-18"), "/lectionary");
  assert.strictEqual(ctx.lectionaryPathOf("2027-05-10", "2026-11-18"), "/lectionary/2027-05-10");
  // 아침기도나 저녁기도 탭에서 열었으면 그날의 같은 탭이다(ADR-060 §1)
  assert.strictEqual(ctx.lectionaryPathOf("2027-05-10", "2026-11-18", "evening"), "/lectionary/2027-05-10?office=evening");
  assert.strictEqual(ctx.lectionaryPathOf("2026-11-18", "2026-11-18", "morning"), "/lectionary?office=morning");
  // 예식문으로 보던 탭에서 연 달력은 예식문으로 간다(ADR-059 §1). 감사성찬례 탭에는 형식이 없다
  assert.strictEqual(ctx.lectionaryPathOf("2027-05-10", "2026-11-18", "evening", "rite"), "/lectionary/2027-05-10?office=evening&rite=1");
  assert.strictEqual(ctx.lectionaryPathOf("2027-05-10", "2026-11-18", "morning", "weekly"), "/lectionary/2027-05-10?office=morning&rite=1&canticles=1");
  assert.strictEqual(ctx.lectionaryPathOf("2027-05-10", "2026-11-18", null, "weekly"), "/lectionary/2027-05-10");
  // 감사성찬례 탭은 감사성찬례 설정의 형식으로 연다. 보던 형식과 고른 값은 넘기지 않는다(ADR-086 §2)
  assert.strictEqual(ctx.lectionaryPathOf("2027-05-10", "2026-11-18", null, "rite"), "/lectionary/2027-05-10?rite=1");
  assert.strictEqual(ctx.lectionaryPathOf("2026-11-18", "2026-11-18", null, "rite"), "/lectionary?rite=1");
  // 밤기도 탭에서 연 달력은 그날의 밤기도로 간다. 밤기도는 늘 예식문이라 형식을 적지 않는다(ADR-068 §1)
  assert.strictEqual(ctx.lectionaryPathOf("2027-05-10", "2026-11-18", "compline"), "/lectionary/2027-05-10?office=compline");
  assert.strictEqual(ctx.lectionaryPathOf("2026-11-18", "2026-11-18", "compline", "rite"), "/lectionary?office=compline");
  // 낮기도도 그날의 낮기도로 가고 형식을 적지 않는다(ADR-071 §1)
  assert.strictEqual(ctx.lectionaryPathOf("2027-05-10", "2026-11-18", "midday"), "/lectionary/2027-05-10?office=midday");
  assert.strictEqual(ctx.lectionaryPathOf("2026-11-18", "2026-11-18", "midday", "weekly"), "/lectionary?office=midday");
});

test("monthPathOf: 이번 달에는 날짜를 적지 않고, 다른 달은 그 달을 적는다", () => {
  assert.strictEqual(ctx.monthPathOf(2026, 11, "2026-11-17"), "/calendar");
  assert.strictEqual(ctx.monthPathOf(2026, 12, "2026-11-17"), "/calendar/2026-12");
  assert.strictEqual(ctx.monthPathOf(2025, 11, "2026-11-17"), "/calendar/2025-11");
  assert.strictEqual(ctx.monthPathOf(1583, 1, "2026-11-17"), "/calendar/1583-01");
});

test("listDatesBefore, listDatesAfter: 날짜 차례로 달과 해를 넘고, 윤년 2월을 지나며, 그 날짜는 빼고 낸다", () => {
  same(ctx.listDatesBefore("2027-01-02", 3), ["2026-12-30", "2026-12-31", "2027-01-01"]);
  same(ctx.listDatesAfter("2026-12-30", 3), ["2026-12-31", "2027-01-01", "2027-01-02"]);
  same(ctx.listDatesAfter("2028-02-28", 2), ["2028-02-29", "2028-03-01"]);
  same(ctx.listDatesBefore("2027-03-01", 1), ["2027-02-28"]);
});

test("listDatesBefore, listDatesAfter: 계산 범위 끝에서는 범위 안의 날만 내고, 끝이면 빈 배열이다", () => {
  same(ctx.listDatesBefore("1583-01-03", 7), ["1583-01-01", "1583-01-02"]);
  same(ctx.listDatesBefore("1583-01-01", 7), []);
  same(ctx.listDatesAfter("9999-12-30", 7), ["9999-12-31"]);
  same(ctx.listDatesAfter("9999-12-31", 7), []);
});

test("listTrimOf: 줄이 196개 이하면 내리지 않고, 넘으면 먼 쪽부터 한 주씩 내린다", () => {
  same(ctx.listTrimOf(196, 100), { above: 0, below: 0 });
  same(ctx.listTrimOf(197, 150), { above: 7, below: 0 });   // 위가 멀다
  same(ctx.listTrimOf(197, 20), { above: 0, below: 7 });   // 아래가 멀다
  same(ctx.listTrimOf(400, 390), { above: 210, below: 0 });   // 멀리 내려왔다
  const both = ctx.listTrimOf(400, 200);   // 가운데면 양쪽에서 번갈아 내린다
  assert.ok(both.above > 0 && both.below > 0, JSON.stringify(both));
  assert.ok(400 - both.above - both.below <= 196);
  assert.strictEqual(both.above % 7, 0);
  assert.strictEqual(both.below % 7, 0);
});

test("listTrimOf: 줄을 더하는 거리 안의 줄은 내리지 않는다(#1249) — 내릴 수 있는 줄만 먼 쪽부터 내리고, 없으면 다른 쪽에서 내린다", () => {
  // 월간 표: 30주 가운데 맨 위가 18번째. 위가 멀지만 위에서 내릴 수 있는 것은 2주뿐이라 나머지는 아래에서 내린다
  same(ctx.listTrimOf(30, 17, 26, 4, { above: 2, below: 10 }), { above: 2, below: 4 });
  // 양쪽 모두 내릴 줄이 없으면 26주를 넘어도 그대로 둔다. 내리면 곧 다시 더해 내리고 더하기를 되풀이한다
  same(ctx.listTrimOf(34, 17, 26, 4, { above: 0, below: 0 }), { above: 0, below: 0 });
  same(ctx.listTrimOf(34, 17, 26, 4, { above: 1, below: 0 }), { above: 1, below: 0 });
  // 내릴 줄이 넉넉하면 전과 같다
  same(ctx.listTrimOf(197, 150, 196, 7, { above: 150, below: 46 }), { above: 7, below: 0 });
});

test("listSnapOf: 손가락이면 가장 가까운 자리, 이미 맞았으면(1px 안) 그대로다", () => {
  const stops = [0, 1000, 1120, 1265, 1400, 5000];
  assert.strictEqual(ctx.listSnapOf(stops, 1050, null), 1000);   // 줄의 절반 넘게 보이면 그 줄
  assert.strictEqual(ctx.listSnapOf(stops, 1090, null), 1120);   // 절반 넘게 가렸으면 다음 줄
  assert.strictEqual(ctx.listSnapOf(stops, 1120.6, null), null);
  assert.strictEqual(ctx.listSnapOf(stops, 12, null), 0);   // 문서의 맨 위도 맞춘 자리다
  assert.strictEqual(ctx.listSnapOf([], 300, null), null);
});

test("listSnapOf: 휠과 키보드는 움직인 쪽으로 움직이기 전의 자리를 넘는 가장 가까운 자리다", () => {
  const stops = [0, 1000, 1120, 1265, 1400, 5000];
  // 휠 한 번(40px)은 줄의 절반보다 짧다. 가장 가까운 자리는 제자리(1000)지만 다음 줄로 간다
  assert.strictEqual(ctx.listSnapOf(stops, 1040, 1000), 1120);
  assert.strictEqual(ctx.listSnapOf(stops, 1225, 1265), 1120);   // 위로도 같다
  // 여러 번 돌려 멀리 갔으면 넘은 자리 가운데 가장 가까운 자리다. 조금 되돌아올 수 있다
  assert.strictEqual(ctx.listSnapOf(stops, 1290, 1000), 1265);
  assert.strictEqual(ctx.listSnapOf(stops, 1400, 1000), null);   // 맞은 자리에 멈췄다
  // 움직이지 않았으면(1px 안) 가장 가까운 자리다
  assert.strictEqual(ctx.listSnapOf(stops, 1000.5, 1000), null);
  assert.strictEqual(ctx.listSnapOf(stops, 1030, 1029.5), 1000);
  // 움직인 쪽에 자리가 없으면(문서 끝) 가장 가까운 자리다
  assert.strictEqual(ctx.listSnapOf([0, 1000], 1030, 1000), 1000);
});

test("listSnapOf: 맞추는 스크롤(끝 1120)을 1060에서 끊은 휠은 끊은 자리에서 움직인 쪽을 잰다", () => {
  const stops = [0, 1000, 1120, 1265, 1400, 5000];
  // 아래로 40px 돌려 1100에 멈췄다. 끝(1120)에서 재면 위로 움직인 것으로 보아 1000으로 돌아간다
  assert.strictEqual(ctx.listSnapOf(stops, 1100, 1120, 1060), 1265);
  assert.strictEqual(ctx.listSnapOf(stops, 1020, 1120, 1060), 1000);   // 위로 돌렸으면 위 줄이다
});

test("listSnapOf: 휠이나 키가 알려 준 쪽이 있으면 스크롤 값으로 재지 않는다. 화면이 움직이기 전 자리의 반대쪽에 와 있고 스크롤 값도 반대쪽으로 움직였을 때만 스크롤 값을 따른다", () => {
  const stops = [0, 1000, 1120, 1265, 1400, 5000];
  // 맞추는 스크롤이 1160에서 1120으로 올라가 끝난 순간에 아래로 돌린 휠이 왔다. 스크롤 값은 위로 움직였지만(1125 → 1120) 다음 줄로 간다
  assert.strictEqual(ctx.listSnapOf(stops, 1120, 1120, 1125, 1), 1265);
  assert.strictEqual(ctx.listSnapOf(stops, 1120, 1120, 1125), 1000, "알려 준 쪽이 없으면 스크롤 값이 움직인 쪽(위)이다");
  assert.strictEqual(ctx.listSnapOf(stops, 1120, 1120, 1115, -1), 1000);   // 위로 돌린 휠
  // 실제로 움직였을 때는 전과 같다
  assert.strictEqual(ctx.listSnapOf(stops, 1040, 1000, 1000, 1), 1120);
  assert.strictEqual(ctx.listSnapOf(stops, 1290, 1000, 1000, 1), 1265);
  // 알려 준 쪽에 자리가 없으면(문서 끝) 가장 가까운 자리다
  assert.strictEqual(ctx.listSnapOf([0, 1000], 1000, 1000, 1000, 1), null);
  // 손가락(움직이기 전의 자리가 없다)은 알려 준 쪽을 쓰지 않는다
  assert.strictEqual(ctx.listSnapOf(stops, 1050, null, null, 1), 1000);
  // 이어진 스크롤 하나의 끝에 방향을 바꿨다. 1000에서 아래로 여러 줄 내린 뒤 조금 되돌렸으면(마지막 휠은 위) 움직이기 전의 자리보다 위의
  // 줄(0)이 아니라 지금 자리에서 가장 가까운 줄이다. 알려 준 쪽은 마지막 입력의 방향뿐이라, 화면이 그 반대쪽에 와 있고 스크롤 값도 반대쪽으로
  // 움직였으면 스크롤 값을 따른다
  assert.strictEqual(ctx.listSnapOf(stops, 1390, 1000, 1000, -1), 1400);
  assert.strictEqual(ctx.listSnapOf(stops, 1300, 1000, 1000, -1), 1265);
  assert.strictEqual(ctx.listSnapOf(stops, 1010, 1400, 1400, 1), 1000, "위로 올라간 끝에 아래로 조금 되돌린 때도 같다");
  // 맞추는 스크롤(끝 1265)이 아래로 가는 도중(1150)에 위로 돌린 휠은 화면이 그 끝의 위쪽에 있으므로 알려 준 쪽을 쓴다
  assert.strictEqual(ctx.listSnapOf(stops, 1150, 1265, 1160, -1), 1120);
  // 같은 도중에 아래로 돌린 휠은 화면이 그 끝의 위쪽에 있어도 스크롤 값이 위로 움직이지 않았으므로 알려 준 쪽이다(끝의 다음 줄)
  assert.strictEqual(ctx.listSnapOf(stops, 1150, 1265, 1150, 1), 1400);
  assert.strictEqual(ctx.listSnapOf(stops, 1170, 1265, 1150, 1), 1400);
});

test("keyScrollDir: 스크롤하는 키가 가리키는 쪽. 그 밖의 키는 0이다", () => {
  const dir = (key, shiftKey = false) => ctx.keyScrollDir({ key, shiftKey });
  same(["ArrowDown", "PageDown", "End", " "].map((k) => dir(k)), [1, 1, 1, 1]);
  same(["ArrowUp", "PageUp", "Home"].map((k) => dir(k)), [-1, -1, -1]);
  assert.strictEqual(dir(" ", true), -1);   // Shift와 함께 누른 스페이스는 위로 간다
  same(["Tab", "Enter", "a", "Escape"].map((k) => dir(k)), [0, 0, 0, 0]);
});

// ── 날짜 고르기(ADR-038 §2 「날짜 고르기」) ─────────────────────────────────────────

test("daysInMonth: 그레고리력의 날 수 — 윤년 2월(4년마다, 100년은 빼고 400년은 넣는다)", () => {
  assert.strictEqual(ctx.daysInMonth(2027, 2), 28);
  assert.strictEqual(ctx.daysInMonth(2028, 2), 29);
  assert.strictEqual(ctx.daysInMonth(1900, 2), 28);
  assert.strictEqual(ctx.daysInMonth(2000, 2), 29);
  same([1, 3, 4, 6, 9, 11, 12].map((m) => ctx.daysInMonth(2026, m)), [31, 31, 30, 30, 30, 30, 31]);
});

test("monthStep: 해를 넘어 달을 옮기고, 계산 범위(1583-9999년) 밖이면 null이다", () => {
  same(ctx.monthStep(2026, 12, 1), { y: 2027, m: 1 });
  same(ctx.monthStep(2027, 1, -1), { y: 2026, m: 12 });
  same(ctx.monthStep(2027, 2, 13), { y: 2028, m: 3 });
  assert.strictEqual(ctx.monthStep(1583, 1, -1), null);
  assert.strictEqual(ctx.monthStep(9999, 12, 1), null);
});

test("pickerDays: 일요일부터 칸에 넣고 다른 달의 날은 비운다. 오늘, 지금 보는 날, 그날의 색을 싣는다", () => {
  const colorsOf = (date) => [{ code: date === "2027-02-10" ? "violet" : "green", or: false }];
  const days = ctx.pickerDays(2027, 2, "2026-11-17", "2027-02-10", colorsOf);
  assert.strictEqual(days.title, "2027년 2월");
  // 2027-02-01은 월요일 — 맨 앞 한 칸이 빈다. 28일 + 앞 1칸 = 29칸, 7의 배수로 35칸
  assert.strictEqual(days.cells.length, 35);
  assert.strictEqual(days.cells[0], null);
  same(days.cells[1], { date: "2027-02-01", day: 1, weekday: 1, colors: [{ code: "green", or: false }], isToday: false, isCurrent: false });
  same(days.cells[10], { date: "2027-02-10", day: 10, weekday: 3, colors: [{ code: "violet", or: false }], isToday: false, isCurrent: true });
  assert.ok(days.cells.slice(29).every((c) => c === null));
  same(days.prev, { y: 2027, m: 1 });
  same(days.next, { y: 2027, m: 3 });
  // 일요일로 시작하는 달은 앞 칸이 없고, 오늘을 표시한다
  const nov = ctx.pickerDays(2026, 11, "2026-11-17", null, () => []);
  assert.strictEqual(nov.cells[0].date, "2026-11-01");
  assert.strictEqual(nov.cells.length, 35);
  assert.ok(nov.cells.find((c) => c && c.date === "2026-11-17").isToday);
  assert.ok(nov.cells.every((c) => c === null || !c.isCurrent));
});

test("pickerDays(adjacent): 작은 화면의 달력은 첫 주와 마지막 주의 빈 칸을 앞뒤 달의 날로 채운다(ADR-058 §3, 2026-11-28)", () => {
  const colorsOf = (date) => [{ code: date === "2027-01-31" ? "white" : "green", or: false }];
  // 2027-02-01은 월요일이고 28일은 일요일 — 앞에 1월 31일, 뒤에 3월 1-6일
  const days = ctx.pickerDays(2027, 2, "2027-01-31", "2027-01-31", colorsOf, true);
  assert.strictEqual(days.cells.length, 35);
  same(days.cells[0], { date: "2027-01-31", day: 31, weekday: 0, colors: [{ code: "white", or: false }], isToday: false, isCurrent: false, outside: true });
  same(days.cells.slice(29).map((c) => [c.date, c.weekday, c.outside]), [
    ["2027-03-01", 1, true], ["2027-03-02", 2, true], ["2027-03-03", 3, true], ["2027-03-04", 4, true], ["2027-03-05", 5, true], ["2027-03-06", 6, true],
  ]);
  assert.ok(days.cells.slice(1, 29).every((c) => c && !c.outside));
  // 주 수는 그대로다 — 다른 달의 날로 주를 더하지 않는다
  assert.strictEqual(ctx.pickerDays(2026, 2, "2026-11-17", null, () => [], true).cells.length, 28);
  // 앞뒤 달이 계산 범위 밖이면 비운 채 둔다(1583-01-01은 토요일, 9999-12-31은 금요일)
  const first = ctx.pickerDays(1583, 1, "2026-11-17", null, () => [], true);
  assert.ok(first.cells.slice(0, 6).every((c) => c === null));
  const end = ctx.pickerDays(9999, 12, "2026-11-17", null, () => [], true);
  assert.strictEqual(end.cells[end.cells.length - 1], null);
});

test("pickerDays: 계산 범위의 끝 달은 그쪽으로 옮길 수 없다", () => {
  assert.strictEqual(ctx.pickerDays(1583, 1, "2026-11-17", null, () => []).prev, null);
  assert.strictEqual(ctx.pickerDays(9999, 12, "2026-11-17", null, () => []).next, null);
});

test("pickerMonths: 열두 달, 지금 보는 달과 오늘이 있는 달을 표시하고, 범위 끝의 해는 그쪽으로 옮길 수 없다", () => {
  const months = ctx.pickerMonths(2026, "2026-11-17", { y: 2026, m: 3 });
  assert.strictEqual(months.title, "2026년");
  same(months.cells.map((c) => c.label), ["1월", "2월", "3월", "4월", "5월", "6월", "7월", "8월", "9월", "10월", "11월", "12월"]);
  same(months.cells.filter((c) => c.isCurrent).map((c) => c.m), [3]);
  same(months.cells.filter((c) => c.isToday).map((c) => c.m), [11]);
  assert.strictEqual(months.prev, 2025);
  assert.strictEqual(months.next, 2027);
  // 다른 해에는 오늘이 있는 달이 없다
  assert.ok(ctx.pickerMonths(2027, "2026-11-17", null).cells.every((c) => !c.isToday && !c.isCurrent));
  assert.strictEqual(ctx.pickerMonths(1583, "2026-11-17", null).prev, null);
  assert.strictEqual(ctx.pickerMonths(9999, "2026-11-17", null).next, null);
});

test("pickerYearStart, pickerYears: 고른 해가 둘째 줄 첫 칸에 오고, 열두 해씩 옮기며, 범위 끝에서는 범위 안의 쪽에서 멈춘다", () => {
  assert.strictEqual(ctx.pickerYearStart(2026), 2022);
  const years = ctx.pickerYears(2022, "2026-11-17", 2027);
  assert.strictEqual(years.title, "2022-2033년");
  same(years.cells.map((c) => c.y), [2022, 2023, 2024, 2025, 2026, 2027, 2028, 2029, 2030, 2031, 2032, 2033]);
  assert.strictEqual(years.cells[4].isToday, true);   // 2026은 둘째 줄 첫 칸
  same(years.cells.filter((c) => c.isCurrent).map((c) => c.y), [2027]);
  assert.strictEqual(years.prev, 2010);
  assert.strictEqual(years.next, 2034);
  // 범위의 첫머리: 첫 해 앞으로 당기지 않고, 앞쪽은 없다
  assert.strictEqual(ctx.pickerYearStart(1585), 1583);
  assert.strictEqual(ctx.pickerYears(1583, "2026-11-17", null).prev, null);
  assert.strictEqual(ctx.pickerYears(1590, "2026-11-17", null).prev, 1583);
  // 범위의 끝: 마지막 쪽은 9988-9999이고 그 뒤는 없다
  assert.strictEqual(ctx.pickerYearStart(9998), 9988);
  assert.strictEqual(ctx.pickerYears(9988, "2026-11-17", null).next, null);
  assert.strictEqual(ctx.pickerYears(9980, "2026-11-17", null).next, 9988);
});

test("pickerYearStep: 해 판의 ‹ ›는 열두 해씩 옮기고, 범위 끝에서는 범위 안의 마지막 쪽에서 멈추며, 더 갈 쪽이 없으면 null이다", () => {
  assert.strictEqual(ctx.pickerYearStep(2022, -1), 2010);
  assert.strictEqual(ctx.pickerYearStep(2022, 1), 2034);
  assert.strictEqual(ctx.pickerYearStep(1590, -1), 1583);
  assert.strictEqual(ctx.pickerYearStep(1583, -1), null);
  assert.strictEqual(ctx.pickerYearStep(9980, 1), 9988);
  assert.strictEqual(ctx.pickerYearStep(9988, 1), null);
});

test("swipeStepOf: 왼쪽으로 쓸면 ›(1), 오른쪽으로 쓸면 ‹(-1)이다", () => {
  assert.strictEqual(ctx.swipeStepOf(-80, 0), 1);
  assert.strictEqual(ctx.swipeStepOf(80, 0), -1);
  // 가로 40px부터다
  assert.strictEqual(ctx.swipeStepOf(-40, 0), 1);
  assert.strictEqual(ctx.swipeStepOf(40, 10), -1);
});

test("swipeStepOf: 짧거나 비스듬하거나 제자리로 돌아온 손가락은 옮기지 않는다(0)", () => {
  // 누름과 손이 떨린 정도
  assert.strictEqual(ctx.swipeStepOf(0, 0), 0);
  assert.strictEqual(ctx.swipeStepOf(-39, 0), 0);
  assert.strictEqual(ctx.swipeStepOf(39, 0), 0);
  // 세로 움직임의 1.2배를 넘어야 한다. 45도로 쓴 것과 세로 스크롤은 옮기지 않는다
  assert.strictEqual(ctx.swipeStepOf(-60, 50), 0);
  assert.strictEqual(ctx.swipeStepOf(-60, -60), 0);
  assert.strictEqual(ctx.swipeStepOf(-61, 50), 1);
  assert.strictEqual(ctx.swipeStepOf(10, 200), 0);
});

test("pickerSpotStep: 날 판은 한 달, 달 판은 한 해, 해 판은 열두 해씩 옮기고, 계산 범위 밖이면 null이다", () => {
  same(ctx.pickerSpotStep({ mode: "day", y: 2027, m: 12, yearStart: 2023 }, 1), { y: 2028, m: 1, yearStart: 2023 });
  same(ctx.pickerSpotStep({ mode: "day", y: 2027, m: 1, yearStart: 2023 }, -1), { y: 2026, m: 12, yearStart: 2023 });
  assert.strictEqual(ctx.pickerSpotStep({ mode: "day", y: 1583, m: 1, yearStart: 1583 }, -1), null);
  assert.strictEqual(ctx.pickerSpotStep({ mode: "day", y: 9999, m: 12, yearStart: 9988 }, 1), null);
  same(ctx.pickerSpotStep({ mode: "month", y: 2027, m: 2, yearStart: 2023 }, 1), { y: 2028, m: 2, yearStart: 2023 });
  assert.strictEqual(ctx.pickerSpotStep({ mode: "month", y: 1583, m: 2, yearStart: 1583 }, -1), null);
  // 해 판은 첫 해만 옮기고 고른 해와 달은 그대로다
  same(ctx.pickerSpotStep({ mode: "year", y: 2027, m: 2, yearStart: 2023 }, 1), { y: 2027, m: 2, yearStart: 2035 });
  assert.strictEqual(ctx.pickerSpotStep({ mode: "year", y: 2027, m: 2, yearStart: 1583 }, -1), null);
});
