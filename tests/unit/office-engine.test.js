// ── Unit tests for js/app/office-engine.js — 성무일과 엔진(ADR-056) ─────────────
// Run with: node --test tests/unit/office-engine.test.js
//
// 합성한 줄과 손으로 적은 그날의 전례일만 쓴다(공개 CI에는 data/가 없다). 기도서 표와 견주는 시험은
// office-engine.data.test.js에 있다.

import test from "node:test";
import assert from "node:assert";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SEASON_BLOCK } from "./harness.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const ENGINE = fs.readFileSync(path.join(ROOT, "js/app/liturgical-engine.js"), "utf8");
const SOURCE = fs.readFileSync(path.join(ROOT, "js/app/office-engine.js"), "utf8");

function extractBlock(name, source) {
  const begin = `// ── BEGIN ${name} ──`;
  const end = `// ── END ${name} ──`;
  const startIdx = source.indexOf(begin);
  const endIdx = source.indexOf(end);
  if (startIdx < 0 || endIdx < 0) throw new Error(`marker block ${name} not found`);
  return source.slice(startIdx, endIdx + end.length);
}

const ctx = { Object, Array, Set, Map, String, Number, Boolean, Math, JSON, console, Error, parseInt, isNaN, Date, NaN };
vm.createContext(ctx);
vm.runInContext("const anchorCache = new Map(); const spansCache = new Map(); const transferCache = new Map(); const activatedOptionals = new Set();",
  ctx, { filename: "prelude" });
// 날짜 계산(parseDate, addDays, dayOfWeek, liturgicalYearOf, yearAnchors)은 엔진의 진짜 함수다
vm.runInContext(SEASON_BLOCK, ctx, { filename: "season.js" });
vm.runInContext(extractBlock("LITURGICAL_CORE", ENGINE), ctx, { filename: "liturgical-engine.js" });
vm.runInContext(extractBlock("OFFICE_LOOKUP", SOURCE), ctx, { filename: "office-engine.js" });
vm.runInContext(extractBlock("OFFICE_RITE", SOURCE), ctx, { filename: "office-engine.js#rite" });

const plain = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

// ── 합성 표 ──

const item = (slot, office, label, extra = {}) => ({ slot, office, bookId: slot === "psalm" ? "lps" : "x", label, refs: [{ chapter: 1, verseSpec: "all" }], ...extra });
/** 평범한 줄: 아침과 저녁의 시편, 하루의 독서 셋. */
const dayRow = (id, key, tag = id) => ({
  id, type: "weekday", season: null, week: null, weekday: null, date: null, name: null, cycle: null, title: tag, ...key,
  readings: [
    item("psalm", "morning", `${tag} 아침 시편`), item("psalm", "evening", `${tag} 저녁 시편`),
    item("first", "day", `${tag} 구약`), item("second", "day", `${tag} 서신`), item("gospel", "day", `${tag} 복음`),
  ],
});
const TABLE = {
  entries: [
    dayRow("ordinary-5-tue-c1", { season: "ordinary", week: 5, weekday: "tue", cycle: 1 }),
    dayRow("ordinary-5-tue-c2", { season: "ordinary", week: 5, weekday: "tue", cycle: 2 }),
    dayRow("ordinary-5-sun-c1", { season: "ordinary", week: 5, weekday: "sun", cycle: 1 }),
    dayRow("lent-0-thu-c1", { season: "lent", week: 0, weekday: "thu", cycle: 1 }),
    dayRow("lent-6-mon-c1", { season: "lent", week: 6, weekday: "mon", cycle: 1 }),
    dayRow("advent-3-sun-c1", { season: "advent", week: 3, weekday: "sun", cycle: 1 }),
    dayRow("christmas-1-sun-c1", { season: "christmas", week: 1, weekday: "sun", cycle: 1, name: "성탄1주일" }),
    dayRow("d1220-c1", { date: "12.20", cycle: 1 }),
    dayRow("d1229-c1", { date: "12.29", cycle: 1 }),
    // 저녁 시편이 없는 줄(12월 24일): 시편도 독서도 하루의 칸이다
    {
      id: "d1224-c1", type: "weekday", season: null, week: null, weekday: null, date: "12.24", name: null, cycle: 1, title: "12월 24일",
      readings: [item("psalm", "day", "시편 45, 46"), item("first", "day", "이사 35"), item("second", "day", "묵시 22"), item("gospel", "day", "루가 1")],
    },
    // 주요축일: 아침과 저녁이 인쇄된 줄. 날짜가 있어도 전례일 id로 찾는다
    {
      id: "d0325-성모수태고지", type: "feast", season: null, week: null, weekday: null, date: "03.25", name: "성모수태고지", cycle: null,
      title: "성모수태고지", observance_ids: ["d0325-성모수태고지"],
      readings: [
        item("psalm", "morning", "시편 85, 87"), item("psalm", "evening", "시편 110"),
        item("first", "morning", "이사 52"), item("second", "morning", "히브 2"),
        item("first", "evening", "지혜 9"), item("gospel", "evening", "요한 1"),
      ],
    },
    {
      id: "eve-성모수태고지-전야", type: "eve", season: null, week: null, weekday: null, date: "03.24", name: "성모수태고지 전야", cycle: null,
      title: "성모수태고지 전야", observance_ids: ["d0325-성모수태고지"],
      readings: [item("psalm", "evening", "시편 8, 138"), item("first", "evening", "창세 3"), item("second", "evening", "로마 5", { or: [{ bookId: "gal", label: "갈라 4:1-7", refs: [] }] })],
    },
    {
      id: "eve-성탄-전일", type: "eve", season: null, week: null, weekday: null, date: null, name: "성탄 전일", cycle: null, title: "성탄 전일",
      observance_ids: ["d1225-성탄-낮", "d1225-성탄-새벽"],
      readings: [item("psalm", "evening", "시편 89:1-18"), item("first", "evening", "이사 59"), item("second", "evening", "필립 2")],
    },
    // 절기와 요일이 있는 이름 있는 날: 전례일 id로도, 자리로도 같은 줄이다
    {
      ...dayRow("lent-6-fri-c1", { season: "lent", week: 6, weekday: "fri", cycle: 1, name: "성 금요일" }), observance_ids: ["t-성-금요일"],
      readings: [
        item("psalm", "morning", "시편 22"), item("psalm", "evening", "시편 40"),
        item("first", "day", "지혜 1"), item("second", "day", "1베드 1"), item("gospel", "morning", "요한 13"), item("gospel", "evening", "요한 19"),
      ],
    },
  ],
};
const oix = ctx.buildOfficeIndex(TABLE);

/** 손으로 적은 그날의 전례일. `official`은 지정 전례일의 id다. */
const day = (date, season, week, official = null) => ({
  date,
  coord: { season, week, type: ctx.dayOfWeek(date) === 0 ? "sunday" : "weekday", weekday: [null, "mon", "tue", "wed", "thu", "fri", "sat"][ctx.dayOfWeek(date)], year: null },
  official: official ? { observance: { id: official }, status: "proper" } : null,
});
/** 날짜마다의 전례일을 적은 표에서 `resolve`를 만든다. 표에 없는 날은 지정 전례일이 없는 연중 5주의 날이다. */
const resolverOf = (days) => {
  const byDate = new Map(days.map((d) => [d.date, d]));
  return (date) => byDate.get(date) ?? day(date, "ordinary", 5);
};
const labels = (prayer) => plain(prayer.readings.map((r) => r.label));

// ── 해 ──

test("해: 대림 1주일이 짝수 해에 있는 전례년이 해 1이다(ADR-056 §1, 기도서 508쪽)", () => {
  assert.strictEqual(ctx.officeCycleOf("2026-11-28"), 2, "대림 1주일 전날까지는 앞 전례년");
  assert.strictEqual(ctx.officeCycleOf("2026-11-29"), 1, "2026년 대림 1주일");
  assert.strictEqual(ctx.officeCycleOf("2027-06-15"), 1);
  assert.strictEqual(ctx.officeCycleOf("2027-11-27"), 1);
  assert.strictEqual(ctx.officeCycleOf("2027-11-28"), 2, "2027년 대림 1주일");
  // 기도서 508쪽의 예: 2004년 대림 1주일부터 해 1, 2005년 대림 1주일부터 해 2
  assert.strictEqual(ctx.officeCycleOf("2004-11-28"), 1);
  assert.strictEqual(ctx.officeCycleOf("2005-11-27"), 2);
  assert.strictEqual(ctx.officeCycleOf("없는 날"), null);
});

test("해: 12월에는 감사성찬례 평일의 해(달력 해의 홀짝)와 반대다", () => {
  // 2026-12-01은 달력으로 짝수 해지만 성무일과는 해 1이다
  assert.strictEqual(ctx.officeCycleOf("2026-12-01"), 1);
  assert.strictEqual(ctx.officeCycleOf("2027-12-01"), 2);
});

// ── 색인 ──

test("색인: 전례일 id, 전야, 날짜, 절기와 주와 요일로 나눈다", () => {
  assert.deepStrictEqual([...oix.byObservance.keys()].sort(), ["d0325-성모수태고지", "t-성-금요일"]);
  assert.deepStrictEqual([...oix.eveByObservance.keys()].sort(), ["d0325-성모수태고지", "d1225-성탄-낮", "d1225-성탄-새벽"]);
  assert.deepStrictEqual([...oix.byDate.keys()].sort(), ["12.20", "12.24", "12.29"]);
  assert.ok(oix.byCoord.has("lent|6|fri") && oix.byCoord.has("christmas|1|sun"));
  // 날짜가 인쇄된 주요축일과 전야는 날짜로 찾지 않는다(옮긴 축일, ADR-056 §2)
  assert.ok(!oix.byDate.has("03.25") && !oix.byDate.has("03.24"));
});

test("색인: 빈 표와 없는 표도 빈 색인이다", () => {
  for (const table of [null, undefined, {}, { entries: [] }]) {
    const empty = ctx.buildOfficeIndex(table);
    assert.strictEqual(empty.byCoord.size + empty.byDate.size + empty.byObservance.size + empty.eveByObservance.size, 0);
  }
});

// ── 줄을 찾는 차례(ADR-056 §2) ──

test("줄: 평일은 절기와 주와 요일의 줄이고, 해에 맞는 줄을 고른다", () => {
  // 2027-02-09는 화요일이고 해 1이다
  const o = ctx.officeDayIn(oix, "2027-02-09", resolverOf([]));
  assert.strictEqual(o.cycle, 1);
  assert.strictEqual(o.morning.row.id, "ordinary-5-tue-c1");
  // 2026-02-10도 화요일이고 해 2다
  const o2 = ctx.officeDayIn(oix, "2026-02-10", resolverOf([]));
  assert.strictEqual(o2.morning.row.id, "ordinary-5-tue-c2");
});

test("줄: 주일은 요일 낱말 sun으로 찾는다(엔진의 절기 위치는 주일의 요일이 null이다)", () => {
  const o = ctx.officeDayIn(oix, "2027-02-07", resolverOf([]));
  assert.strictEqual(o.morning.row.id, "ordinary-5-sun-c1");
});

test("줄: 재의 수요일 뒤는 사순 0주, 성주간은 사순 6주다(엔진은 두 곳에 주 번호를 주지 않는다)", () => {
  // 2027년 부활절은 3월 28일, 재의 수요일은 2월 10일, 성지주일은 3월 21일이다
  assert.strictEqual(ctx.yearAnchors(2027).easter, "2027-03-28");
  const resolve = resolverOf([day("2027-02-11", "lent", null), day("2027-03-22", "lent", null)]);
  assert.strictEqual(ctx.officeDayIn(oix, "2027-02-11", resolve).morning.row.id, "lent-0-thu-c1");
  assert.strictEqual(ctx.officeDayIn(oix, "2027-03-22", resolve).morning.row.id, "lent-6-mon-c1");
});

test("줄: 12월 17일부터는 날짜의 줄이다. 대림 3주일과 4주일도 같다", () => {
  // 2026-12-20은 대림 4주일이다
  const resolve = resolverOf([day("2026-12-20", "advent", 4), day("2026-12-13", "advent", 3)]);
  assert.strictEqual(ctx.officeDayIn(oix, "2026-12-20", resolve).morning.row.id, "d1220-c1");
  // 12월 17일 전의 대림 3주일은 주일의 줄이다
  assert.strictEqual(ctx.officeDayIn(oix, "2026-12-13", resolve).morning.row.id, "advent-3-sun-c1");
});

test("줄: 성탄절기의 평일은 날짜의 줄이고, 성탄 1주일은 주일의 줄이다", () => {
  const resolve = resolverOf([day("2026-12-27", "christmas", 1), day("2026-12-29", "christmas", null)]);
  assert.strictEqual(ctx.officeDayIn(oix, "2026-12-27", resolve).morning.row.id, "christmas-1-sun-c1");
  assert.strictEqual(ctx.officeDayIn(oix, "2026-12-29", resolve).morning.row.id, "d1229-c1");
});

test("줄: 지키는 축일의 줄이 날짜와 절기의 줄보다 먼저다. 옮긴 축일은 옮긴 날에 온다", () => {
  // 2027년 성모수태고지는 3월 25일(성 목요일)에서 4월 5일로 옮겨진다(ADR-056 §2)
  const resolve = resolverOf([
    day("2027-03-25", "lent", null, "t-성-목요일"),
    { ...day("2027-04-05", "easter", 2, "d0325-성모수태고지"), official: { observance: { id: "d0325-성모수태고지" }, status: "transferred_in", from: "2027-03-25" } },
  ]);
  const moved = ctx.officeDayIn(oix, "2027-04-05", resolve);
  assert.strictEqual(moved.morning.row.id, "d0325-성모수태고지");
  assert.strictEqual(moved.evening.row.id, "d0325-성모수태고지");
  // 본래 날짜에는 축일의 줄을 쓰지 않는다(표에 성 목요일의 줄이 없는 이 합성 표에서는 줄이 없다)
  assert.strictEqual(ctx.officeDayIn(oix, "2027-03-25", resolve).morning.row, null);
});

test("줄: 표에 없는 축일을 지키는 날은 그날의 줄을 읽는다", () => {
  const resolve = resolverOf([day("2027-02-09", "ordinary", 5, "d0209-표에-없는-성인")]);
  assert.strictEqual(ctx.officeDayIn(oix, "2027-02-09", resolve).morning.row.id, "ordinary-5-tue-c1");
});

test("줄: 그날의 줄이 없으면 줄 없이 빈 기도다", () => {
  const o = ctx.officeDayIn(oix, "2027-02-10", resolverOf([]));   // 연중 5주 수요일의 줄은 합성 표에 없다
  assert.deepStrictEqual(plain(o.morning), { row: null, readings: [] });
  assert.deepStrictEqual(plain(o.evening), { row: null, readings: [] });
});

test("교회력에 없는 날은 null이다", () => {
  assert.strictEqual(ctx.officeDayIn(oix, "2027-02-09", () => null), null);
});

// ── 아침과 저녁(ADR-056 §3) ──

test("아침에 시편과 구약, 저녁에 시편과 서신과 복음을 싣는다", () => {
  const o = ctx.officeDayIn(oix, "2027-02-09", resolverOf([]));
  const tag = "ordinary-5-tue-c1";
  assert.deepStrictEqual(labels(o.morning), [`${tag} 아침 시편`, `${tag} 구약`]);
  assert.deepStrictEqual(labels(o.evening), [`${tag} 저녁 시편`, `${tag} 서신`, `${tag} 복음`]);
  assert.deepStrictEqual(plain(o.morning.readings.map((r) => r.slot)), ["psalm", "first"]);
  assert.deepStrictEqual(plain(o.evening.readings.map((r) => r.slot)), ["psalm", "second", "gospel"]);
  assert.deepStrictEqual(plain(o.morning.row), { id: tag, title: tag, name: null, cycle: 1, eve: false });
});

test("화면에 넘기는 칸에는 아침과 저녁의 구별과 조건이 없다", () => {
  const o = ctx.officeDayIn(oix, "2027-02-09", resolverOf([]));
  for (const r of [...o.morning.readings, ...o.evening.readings]) assert.deepStrictEqual(Object.keys(r).sort(), ["bookId", "label", "refs", "slot"]);
});

test("저녁 시편이 없는 줄은 아침에 독서 셋을 모두 싣고, 저녁은 전일의 줄이다", () => {
  const resolve = resolverOf([day("2026-12-24", "advent", 4), day("2026-12-25", "christmas", null, "d1225-성탄-낮")]);
  const o = ctx.officeDayIn(oix, "2026-12-24", resolve);
  assert.deepStrictEqual(labels(o.morning), ["시편 45, 46", "이사 35", "묵시 22", "루가 1"]);
  assert.deepStrictEqual(labels(o.evening), ["시편 89:1-18", "이사 59", "필립 2"]);
  assert.strictEqual(o.morning.row.cycle, 1);
  assert.deepStrictEqual(plain(o.evening.row), { id: "eve-성탄-전일", title: "성탄 전일", name: "성탄 전일", cycle: null, eve: true });
});

test("아침과 저녁이 인쇄된 줄은 인쇄된 대로 싣는다", () => {
  const resolve = resolverOf([day("2026-03-25", "lent", 5, "d0325-성모수태고지")]);
  const o = ctx.officeDayIn(oix, "2026-03-25", resolve);
  assert.deepStrictEqual(labels(o.morning), ["시편 85, 87", "이사 52", "히브 2"]);
  assert.deepStrictEqual(labels(o.evening), ["시편 110", "지혜 9", "요한 1"]);
});

test("일부만 아침과 저녁이 인쇄된 줄(성 금요일): 나누지 않은 독서는 아침에 구약, 저녁에 서신이다", () => {
  const resolve = resolverOf([day("2027-03-26", "lent", null, "t-성-금요일")]);
  const o = ctx.officeDayIn(oix, "2027-03-26", resolve);
  assert.deepStrictEqual(labels(o.morning), ["시편 22", "지혜 1", "요한 13"]);
  assert.deepStrictEqual(labels(o.evening), ["시편 40", "1베드 1", "요한 19"]);
});

test("이름 있는 날은 전례일 id가 없어도 절기와 주와 요일로 같은 줄을 찾는다", () => {
  const resolve = resolverOf([day("2027-03-26", "lent", null)]);
  assert.strictEqual(ctx.officeDayIn(oix, "2027-03-26", resolve).morning.row.id, "lent-6-fri-c1");
});

test("다음 날 지키는 축일에 전야가 있으면 저녁은 그 줄이다. 그날이 주일이어도 같다", () => {
  // 2027-04-04는 부활 2주일이고, 다음 날 성모수태고지를 옮겨 지킨다(ADR-056 §2의 예)
  const resolve = resolverOf([
    day("2027-04-04", "ordinary", 5),
    day("2027-04-05", "easter", 2, "d0325-성모수태고지"),
  ]);
  const o = ctx.officeDayIn(oix, "2027-04-04", resolve);
  assert.deepStrictEqual(labels(o.morning), ["ordinary-5-sun-c1 아침 시편", "ordinary-5-sun-c1 구약"]);
  assert.deepStrictEqual(labels(o.evening), ["시편 8, 138", "창세 3", "로마 5"]);
  assert.strictEqual(o.evening.row.eve, true);
  // 「또는」 뒤의 칸은 그대로 넘긴다
  assert.deepStrictEqual(plain(o.evening.readings[2].or), [{ bookId: "gal", label: "갈라 4:1-7", refs: [] }]);
  // 인쇄된 날짜(3월 24일)의 저녁은 전야가 아니다
  const printed = ctx.officeDayIn(oix, "2027-03-24", resolve);
  assert.notStrictEqual(printed.evening.row && printed.evening.row.id, "eve-성모수태고지-전야");
});

test("다음 날이 교회력에 없으면 전야를 찾지 않고 그날의 줄을 쓴다", () => {
  const today = day("2027-02-09", "ordinary", 5);
  const o = ctx.officeDayIn(oix, "2027-02-09", (date) => (date === "2027-02-09" ? today : null));
  assert.strictEqual(o.evening.row.id, "ordinary-5-tue-c1");
});

// ── 조건이 달린 칸과 그 밖의 표시(ADR-042 §3) ──

test("조건이 달린 시편 칸은 그날이 조건에 맞으면 같은 자리의 칸을 대신하고, 맞지 않으면 뺀다", () => {
  const row = {
    ...dayRow("d1229-c1", { date: "12.29", cycle: 1 }),
    readings: [
      item("psalm", "morning", "시편 18:1-19"), item("psalm", "evening", "시편 18:20-50"),
      item("psalm", "evening", "시편 23, 27", { when: { weekday: "sat" } }),
      item("first", "day", "이사 12"), item("second", "day", "묵시 1"), item("gospel", "day", "요한 7"),
    ],
  };
  const index = ctx.buildOfficeIndex({ entries: [row] });
  // 2018-12-29는 토요일, 2026-12-29는 화요일이다. 둘 다 해 1이다
  const sat = ctx.officeDayIn(index, "2018-12-29", resolverOf([day("2018-12-29", "christmas", null)]));
  assert.strictEqual(ctx.dayOfWeek("2018-12-29"), 6);
  assert.strictEqual(ctx.officeCycleOf("2018-12-29"), 1);
  assert.deepStrictEqual(labels(sat.evening), ["시편 23, 27", "묵시 1", "요한 7"]);
  assert.deepStrictEqual(labels(sat.morning), ["시편 18:1-19", "이사 12"]);
  const tue = ctx.officeDayIn(index, "2026-12-29", resolverOf([day("2026-12-29", "christmas", null)]));
  assert.deepStrictEqual(labels(tue.evening), ["시편 18:20-50", "묵시 1", "요한 7"]);
});

test("인쇄된 「중」(partial)과 생략할 수 있는 절의 표시는 그대로 넘긴다", () => {
  const row = {
    ...dayRow("ordinary-5-tue-c1", { season: "ordinary", week: 5, weekday: "tue", cycle: 1 }),
    readings: [
      { slot: "psalm", office: "morning", bookId: "lps", label: "시편 [120], 121", refs: [{ chapter: 120, verseSpec: "all", optional: "all" }, { chapter: 121, verseSpec: "all" }] },
      item("psalm", "evening", "시편 4"),
      item("first", "day", "사무하 23:13-17중", { partial: true }), item("second", "day", "서신"), item("gospel", "day", "복음"),
    ],
  };
  const o = ctx.officeDayIn(ctx.buildOfficeIndex({ entries: [row] }), "2027-02-09", resolverOf([]));
  assert.deepStrictEqual(plain(o.morning.readings[0].refs), [{ chapter: 120, verseSpec: "all", optional: "all" }, { chapter: 121, verseSpec: "all" }]);
  assert.strictEqual(o.morning.readings[1].partial, true);
});

// ── 예식문의 조립(ADR-059 §3) ──

const GLORIA = { type: "text", role: "people", mark: "⦿", lines: ["영광이 성부와 성자와 성령께 ◯", "처음과 같이 지금도 그리고 영원히, 아멘."] };
const leader = (text) => ({ type: "text", role: "leader", mark: "○", lines: [text] });
const people = (text) => ({ type: "text", role: "people", mark: "⦿", lines: [text] });
const rubricItem = (text) => ({ type: "rubric", text });
const RITE = {
  id: "morning", title: "아침기도",
  intro: [rubricItem("개회성가 또는 묵상으로 시작할 수 있다. 성호경으로 시작할 수 있다.")],
  sections: [
    { title: "시작송가", items: [
      leader("주여, 우리 입을 열어주소서."), people("우리가 주님을 찬미하리이다."),
      rubricItem("아래의 시편 중에 하나를 선택한다."),
      { type: "psalm", n: 1, title: "시편 95:1-7", ref: { bookId: "lps", chapter: 95, verseSpec: "1-7" }, body: [GLORIA] },
      { type: "psalm", n: 2, title: "시편 100편", ref: { bookId: "lps", chapter: 100 }, body: [GLORIA] },
      rubricItem("부활주일에서 성령강림주일까지는 아래의 송가를 사용한다."),
      { type: "canticle", n: 3, title: "부활송가", source: "1고린 5:7-8", when: { from: "t-부활대축일", to: "t-성령강림대축일" }, replaces: [1, 2],
        body: [{ type: "verse", n: 1, lines: ["알렐루야. ◯", "지킵시다."] }, { type: "verse", n: 2, lines: ["묵은 누룩을 ◯", "새 빵을"] }, GLORIA] },
    ] },
    { title: "오늘의 시편", fill: "psalms", items: [rubricItem("성시 끝마다 아래 송영을 한다."), GLORIA] },
    { title: "성서독서", fill: "readings", items: [
      rubricItem("성서독서는 하나 또는 둘을 할 수 있다."), leader("1(2)독서는 (   )의 말씀입니다."),
      rubricItem("독서 후 다음과 같이 말한다."), leader("주님의 말씀입니다."), people("하느님께 감사합니다."),
    ] },
    { title: "독서 후 송가", fill: "canticles", items: [
      rubricItem("독서 후 아래의 송가 중 하나를 한다."),
      { type: "canticle", n: 1, title: "즈가리야송가", ref: { bookId: "cant", chapter: 11 }, source: "루가 1:68-79", body: [GLORIA] },
      { type: "canticle", n: 2, title: "시므온송가", ref: { bookId: "cant", chapter: 13 },
        body: [people("참 빛이 있으니"), { type: "text", role: "people", lines: GLORIA.lines }, people("참 빛이 있으니")] },
    ] },
    { title: "오늘의 본기도", fill: "collect", items: [leader("기도합시다."), rubricItem("교회력에 따른 오늘의 본기도를 드린다.")] },
    { title: "마침기도", items: [leader("주님을 찬미합시다."), people("하느님, 감사합니다."), rubricItem("마감성가를 부를 수 있다.")] },
  ],
};
const lesson = (slot, label) => ({ slot, bookId: "x", label, refs: [{ chapter: 1, verseSpec: "all" }] });
const PSALM = { slot: "psalm", bookId: "lps", label: "시편 134, 135", refs: [{ chapter: 134, verseSpec: "all" }, { chapter: 135, verseSpec: "all" }] };
const prayerOf = (...readings) => ({ row: null, readings });
/** 조각을 한 줄 글로: 눈으로 차례를 읽는다. */
const brief = (blocks) => plain(blocks).map((b) => {
  if (b.kind === "section") return `# ${b.title}`;
  if (b.kind === "rubric") return `[${b.text}]`;
  if (b.kind === "line") return `${b.mark || ""}${b.lines[0]}`;
  if (b.kind === "title") return `## ${b.text}`;
  if (b.kind === "song") return `<${b.ref.bookId} ${b.ref.chapter}:${b.ref.verseSpec}>`;
  if (b.kind === "verses") return `<절 ${b.verses.length}>`;
  if (b.kind === "psalms") return `<시편 칸 ${b.reading.label}>`;
  if (b.kind === "reading") return `<${b.n}독서 ${b.reading.label}>`;
  if (b.kind === "choice") return `<칩 ${b.titles.map((t, k) => (k === b.selected ? `*${t}` : t)).join(" | ")}>`;
  return `<${b.kind}>`;
});
const ORDINARY = "2026-11-26";   // 부활절기 밖
const EASTERTIDE = "2026-04-20"; // 2026년 부활주일은 4월 5일, 성령강림주일은 5월 24일

test("buildRite: 차례는 소제목 그대로이고 그날의 시편, 독서, 송가, 본기도가 제자리에 들어간다", () => {
  const out = brief(ctx.buildRite(RITE, prayerOf(PSALM, lesson("second", "에페 1:15-23"), lesson("gospel", "루가 19:11-27")), ORDINARY));
  assert.deepStrictEqual(out, [
    "[개회성가 또는 묵상으로 시작할 수 있습니다. 성호경으로 시작할 수 있습니다.]",
    "# 시작송가", "○주여, 우리 입을 열어주소서.", "⦿우리가 주님을 찬미하리이다.",
    "[아래의 시편 중에 하나를 선택합니다.]", "<칩 *시편 95:1-7 | 시편 100편>", "<lps 95:1-7>", "⦿영광이 성부와 성자와 성령께 ◯",
    "# 오늘의 시편", "<시편 칸 시편 134, 135>",
    "# 성서독서", "<1독서 에페 1:15-23>", "○주님의 말씀입니다.", "⦿하느님께 감사합니다.",
    "# 독서 후 송가", "## 즈가리야송가", "<cant 11:all>", "⦿영광이 성부와 성자와 성령께 ◯",
    "# 성서독서", "<2독서 루가 19:11-27>", "○주님의 말씀입니다.", "⦿하느님께 감사합니다.",
    "# 독서 후 송가", "## 시므온송가", "⦿참 빛이 있으니", "<cant 13:all>", "영광이 성부와 성자와 성령께 ◯", "⦿참 빛이 있으니",
    "# 오늘의 본기도", "○기도합시다.", "<collect>",
    "# 마침기도", "○주님을 찬미합시다.", "⦿하느님, 감사합니다.", "[마감성가를 부를 수 있습니다.]",
  ]);
});

test("buildRite: 성서독서 자리에서 알리는 틀 앞의 글은 첫 독서에만 싣는다", () => {
  const office = { id: "morning", title: "아침기도", sections: [
    { title: "성서독서", fill: "readings", items: [rubricItem("표에 없는 안내다."), leader("1(2)독서는 (   )의 말씀입니다."), leader("주님의 말씀입니다.")] },
    { title: "독서 후 송가", fill: "canticles", items: [] },
  ] };
  const out = brief(ctx.buildRite(office, prayerOf(lesson("first", "이사 1"), lesson("second", "로마 1")), ORDINARY));
  assert.deepStrictEqual(out, ["# 성서독서", "[표에 없는 안내다.]", "<1독서 이사 1>", "○주님의 말씀입니다.", "# 성서독서", "<2독서 로마 1>", "○주님의 말씀입니다."]);
});

test("buildRite: 시편 칸은 인쇄된 송영의 행을 받아 가고, 송영을 따로 싣지 않는다", () => {
  const blocks = plain(ctx.buildRite(RITE, prayerOf(PSALM), ORDINARY));
  const psalms = blocks.filter((b) => b.kind === "psalms");
  assert.strictEqual(psalms.length, 1);
  assert.deepStrictEqual(psalms[0].gloria, { role: "people", mark: "⦿", lines: GLORIA.lines });
  assert.strictEqual(psalms[0].reading.label, "시편 134, 135");
  const at = blocks.findIndex((b) => b.kind === "psalms");
  // 송영의 단락은 칸에 넘기고, 「성시 끝마다 아래 송영을 한다」는 가리키는 「아래」가 없어 싣지 않는다(사용자 결정 2026-11-30)
  assert.strictEqual(blocks[at - 1].kind, "section");
});

test("buildRite: 부활주일부터 성령강림주일까지는 초대 시편 둘과 그 안내 대신 부활송가와 그 안내만 싣는다", () => {
  const opening = (date) => {
    const out = brief(ctx.buildRite(RITE, prayerOf(PSALM), date));
    return out.slice(out.indexOf("# 시작송가") + 3, out.indexOf("# 오늘의 시편"));
  };
  const easter = ["[부활주일에서 성령강림주일까지는 아래의 송가를 사용합니다.]", "## 부활송가", "<절 2>", "⦿영광이 성부와 성자와 성령께 ◯"];
  assert.deepStrictEqual(opening(EASTERTIDE), easter);
  assert.deepStrictEqual(opening("2026-04-05"), easter, "부활주일");
  assert.deepStrictEqual(opening("2026-05-24"), easter, "성령강림주일");
  assert.strictEqual(opening("2026-04-04")[1], "<칩 *시편 95:1-7 | 시편 100편>", "성 토요일");
  assert.strictEqual(opening("2026-05-25")[1], "<칩 *시편 95:1-7 | 시편 100편>", "성령강림주일 다음 날");
  const verses = plain(ctx.buildRite(RITE, prayerOf(PSALM), EASTERTIDE)).find((b) => b.kind === "verses");
  assert.deepStrictEqual(verses.verses, [{ n: 1, lines: ["알렐루야. ◯", "지킵시다."] }, { n: 2, lines: ["묵은 누룩을 ◯", "새 빵을"] }]);
});

test("buildRite: 초대 시편은 주소의 차례로 고르고, 범위 밖이면 첫째, 부활절기에는 칩이 없다(ADR-059 §3)", () => {
  const opening = (date, invitatory) => {
    const out = brief(ctx.buildRite(RITE, prayerOf(PSALM), date, invitatory));
    return out.slice(out.indexOf("# 시작송가") + 4, out.indexOf("# 오늘의 시편"));
  };
  assert.deepStrictEqual(opening(ORDINARY, 2), ["<칩 시편 95:1-7 | *시편 100편>", "<lps 100:all>", "⦿영광이 성부와 성자와 성령께 ◯"]);
  const first = ["<칩 *시편 95:1-7 | 시편 100편>", "<lps 95:1-7>", "⦿영광이 성부와 성자와 성령께 ◯"];
  assert.deepStrictEqual(opening(ORDINARY, 3), first, "칩의 수를 넘는 값");
  assert.deepStrictEqual(opening(ORDINARY, null), first);
  assert.deepStrictEqual(opening(ORDINARY), first);
  // 칩의 조각은 고르지 않은 시편의 본문 자리도 실어, 화면이 미리 받아 둔다(연결이 끊긴 뒤에 칩을 눌러도 본문이 보인다)
  assert.deepStrictEqual(plain(ctx.buildRite(RITE, prayerOf(PSALM), ORDINARY)).find((b) => b.kind === "choice").refs,
    [{ bookId: "lps", chapter: 95, verseSpec: "1-7" }, { bookId: "lps", chapter: 100, verseSpec: "all" }]);
  const easter = plain(ctx.buildRite(RITE, prayerOf(PSALM), EASTERTIDE, 2));
  assert.ok(!easter.some((b) => b.kind === "choice"));
  assert.ok(brief(easter).includes("## 부활송가"));
});

test("buildRite: 본기도와 같은 자리의 기도는 인쇄된 행을 이어 한 문단으로 싣고, 다른 소제목의 행은 그대로다(ADR-059 §5)", () => {
  const office = { id: "morning", title: "아침기도", sections: [
    { title: "은혜를 구하는 기도", items: [{ type: "text", lines: ["주님의 뜻을 이루도록", "이끌어주시고,"] }, people("아멘")] },
    { title: "마침기도", items: [{ type: "text", role: "leader", mark: "○", lines: ["전능하시며,", "자비로우신 하느님,"] }] },
  ] };
  const lines = plain(ctx.buildRite(office, prayerOf(), ORDINARY)).filter((b) => b.kind === "line").map((b) => b.lines);
  assert.deepStrictEqual(lines, [["주님의 뜻을 이루도록 이끌어주시고,"], ["아멘"], ["전능하시며,", "자비로우신 하느님,"]]);
});

test("buildRite: 표에 없는 안내는 인쇄된 글 그대로다", () => {
  const office = { id: "morning", title: "아침기도", sections: [{ title: "마침기도", items: [rubricItem("표에 없는 안내다.")] }] };
  assert.deepStrictEqual(brief(ctx.buildRite(office, prayerOf(), ORDINARY)), ["# 마침기도", "[표에 없는 안내다.]"]);
});

test("buildRite: 독서가 하나면 첫째 송가만, 셋이면 셋째 독서 뒤에는 송가가 없다", () => {
  const songs = (...lessons) => brief(ctx.buildRite(RITE, prayerOf(PSALM, ...lessons), ORDINARY))
    .filter((x) => /^<\d독서|^## (즈가리야|시므온)/.test(x));
  assert.deepStrictEqual(songs(lesson("first", "구약")), ["<1독서 구약>", "## 즈가리야송가"]);
  assert.deepStrictEqual(songs(lesson("first", "구약"), lesson("second", "서신")), ["<1독서 구약>", "## 즈가리야송가", "<2독서 서신>", "## 시므온송가"]);
  assert.deepStrictEqual(songs(lesson("first", "구약"), lesson("second", "서신"), lesson("gospel", "복음")),
    ["<1독서 구약>", "## 즈가리야송가", "<2독서 서신>", "## 시므온송가", "<3독서 복음>"]);
  // 독서가 없는 기도는 독서의 자리도 송가의 자리도 두지 않는다
  const none = brief(ctx.buildRite(RITE, prayerOf(PSALM), ORDINARY));
  assert.ok(!none.includes("# 성서독서") && !none.includes("# 독서 후 송가"));
});

test("buildRite: 독서를 알리는 틀은 조각에 실려 가고, 송가를 고르라는 안내와 본기도를 찾으라는 안내는 싣지 않는다", () => {
  const blocks = plain(ctx.buildRite(RITE, prayerOf(PSALM, lesson("first", "구약")), ORDINARY));
  assert.strictEqual(blocks.find((b) => b.kind === "reading").announce, "1(2)독서는 (   )의 말씀입니다.");
  const rubrics = blocks.filter((b) => b.kind === "rubric").map((b) => b.text);
  assert.ok(!rubrics.includes("독서 후 아래의 송가 중 하나를 한다."));
  assert.ok(!rubrics.some((t) => t.startsWith("교회력에 따른")), "본기도를 찾으라는 안내는 본기도의 자리에 실린다");
  assert.strictEqual(blocks.find((b) => b.kind === "collect").rubric, "교회력에 따른 오늘의 본기도를 드립니다.");
  assert.ok(!blocks.some((b) => b.kind === "line" && b.lines[0].startsWith("1(2)독서")), "틀을 기도의 줄로 싣지 않는다");
});

test("buildRite: 본문을 따로 읽는 송가에 송영이 없으면 인쇄된 글 뒤에 본문을 두고, 기호 없는 단락과 잇는 연을 그대로 전한다", () => {
  const office = { id: "evening", title: "저녁기도", sections: [
    { title: "시작송가", items: [
      { type: "canticle", title: "은혜로운 빛이여", body: [people("은혜로운 빛이여,"), { type: "text", role: "people", continues: true, lines: ["해 저무는 이 때에,"] }] },
    ] },
    { title: "다른 송가", items: [{ type: "canticle", title: "후렴만 있는 송가", ref: { bookId: "cant", chapter: 5 }, body: [people("후렴")] }] },
  ] };
  const blocks = plain(ctx.buildRite(office, prayerOf(), ORDINARY));
  assert.deepStrictEqual(brief(blocks), ["# 시작송가", "## 은혜로운 빛이여", "⦿은혜로운 빛이여,", "해 저무는 이 때에,", "# 다른 송가", "## 후렴만 있는 송가", "⦿후렴", "<cant 5:all>"]);
  assert.deepStrictEqual(blocks[3], { kind: "line", role: "people", mark: null, lines: ["해 저무는 이 때에,"], continues: true, gap: false, gloria: false });
});

test("buildRite: 본문을 따로 읽는 송가의 인쇄된 절은 본문 앞이고, 본문은 송영 앞이다", () => {
  const office = { id: "morning", title: "아침기도", sections: [{ title: "시작송가", items: [
    { type: "canticle", title: "절이 인쇄된 송가", ref: { bookId: "cant", chapter: 5 }, body: [{ type: "verse", n: 1, lines: ["알렐루야."] }, GLORIA] },
  ] }] };
  assert.deepStrictEqual(brief(ctx.buildRite(office, prayerOf(), ORDINARY)),
    ["# 시작송가", "## 절이 인쇄된 송가", "<절 1>", "<cant 5:all>", "⦿영광이 성부와 성자와 성령께 ◯"]);
});

test("riteWhenCovers: 모르는 날의 이름이 든 기간은 쓰지 않는 기간이고, 월과 일로 적은 끝도 읽는다", () => {
  assert.strictEqual(ctx.riteWhenCovers({ from: "t-모르는-날", to: "t-성령강림대축일" }, EASTERTIDE), false);
  assert.strictEqual(ctx.riteWhenCovers({ from: "12.17", to: "12.24" }, "2026-12-20"), true);
  assert.strictEqual(ctx.riteWhenCovers({ from: "12.17", to: "12.24" }, "2026-12-25"), false);
});

// ── 요일별 송가(ADR-059 §3) ──

/** 183-191쪽의 송가 하나. 번호(`n`)는 장 번호와 같게 둔다. */
const cant = (chapter, title, body = [GLORIA]) => ({ type: "canticle", n: chapter, title, ref: { bookId: "cant", chapter }, body });
const CANTICLES = {
  id: "canticles", title: "성무일과 송가",
  sections: [
    cant(1, "모세송가", [rubricItem("특별히 부활절기에 알맞다."), GLORIA]),
    cant(7, "참회송가", [rubricItem("특별히 사순절기나 참회 전례에 사용한다.")]),
    cant(9, "구원송가"),
  ],
  schedule: [
    { n: 2, key: "mon", offices: { morning: { default: [{ after: 1, title: "참회송가", chapter: 7 }, { after: 2, title: "구원송가", chapter: 9 }] } } },
    { n: 5, key: "thu", offices: { morning: {
      default: [{ after: 1, title: "모세송가", chapter: 1 }], advent: [{ after: 2, title: "구원송가", chapter: 9 }],
    } } },
    { n: 8, key: "feast", offices: { morning: { default: [{ after: 1, title: "즈가리야송가", chapter: 11 }, { after: 2, title: "시므온송가", chapter: 13 }] } } },
  ],
  schedule_seasons: { advent: { from: "t-대림1주일", to: "12.24" }, lent: { from: "t-재의-수요일", to: "t-성-토요일" }, easter: { from: "t-부활대축일", to: "t-성령강림대축일" } },
};
const OFFICES = new Map([["morning", RITE], ["canticles", CANTICLES]]);
const FERIA = { id: "grid:x", rank: "feria" };
/** 그날과 다음 날의 지정 전례일을 주는 합성 `resolve`. */
const resolveWith = (byDate = {}) => (d) => ({ official: { observance: byDate[d] ?? FERIA } });
const titles = (songs) => plain(songs).map((s) => s.title);

test("riteScheduleKey: 전야는 다음 날이 대축일이나 주요축일(가)이면 feast, 주일은 sun, 그날이 그런 축일이면 feast, 나머지는 요일", () => {
  const pentecost = { id: "t-성령강림대축일", rank: "principal" };
  assert.strictEqual(ctx.riteScheduleKey("2027-05-15", true, FERIA, pentecost), "feast", "토요일의 성령강림 전일");
  assert.strictEqual(ctx.riteScheduleKey("2027-03-28", false, { id: "t-부활대축일", rank: "principal" }, null), "sun", "부활주일은 주일 줄");
  assert.strictEqual(ctx.riteScheduleKey("2026-11-30", false, { id: "d0325-x", rank: "major_feast", priority_group: "A" }, null), "feast");
  assert.strictEqual(ctx.riteScheduleKey("2026-11-30", false, { id: "d1130-x", rank: "major_feast", priority_group: "B" }, null), "mon", "주요축일(나)는 요일 줄");
  assert.strictEqual(ctx.riteScheduleKey("2027-03-25", false, { id: "t-성-목요일", rank: "principal" }, null), "thu", "성 목요일은 대축일 목록에 없다");
  assert.strictEqual(ctx.riteScheduleKey("2026-11-26", true, FERIA, null), "thu", "다음 날을 모르는 전야는 그날의 줄");
  assert.strictEqual(ctx.riteScheduleKey("2027-09-13", true, FERIA, { id: "d0914-x", rank: "major_feast", priority_group: "B" }), "mon");
});

test("riteScheduleSeason: 대림 1주일부터 12월 24일, 재의 수요일부터 성 토요일, 부활주일부터 성령강림주일", () => {
  const season = (d) => ctx.riteScheduleSeason(CANTICLES.schedule_seasons, d);
  assert.deepStrictEqual(
    ["2026-11-28", "2026-11-29", "2026-12-24", "2026-12-25", "2027-02-09", "2027-02-10", "2027-03-27", "2027-03-28", "2027-05-16", "2027-05-17"].map(season),
    [null, "advent", "advent", null, null, "lent", "lent", "easter", "easter", null]);
});

test("riteCanticlesOf: 절기 줄은 같은 자리만 대신하고, 표가 비운 자리는 예식문에 인쇄된 짝이다", () => {
  const of = (d, byDate) => titles(ctx.riteCanticlesOf(OFFICES, "morning", d, prayerOf(), resolveWith(byDate)));
  assert.deepStrictEqual(of("2026-11-26"), ["모세송가", "시므온송가"], "목요일 통상: 2독서 뒤는 인쇄된 둘째");
  assert.deepStrictEqual(of("2026-12-03"), ["모세송가", "구원송가"], "목요일 대림절: 2독서 뒤만 바뀐다");
  assert.deepStrictEqual(of("2026-11-30", { "2026-11-30": { id: "d0325-x", rank: "major_feast", priority_group: "A" } }), ["즈가리야송가", "시므온송가"]);
  // 인쇄된 짝에 있는 송가는 그 예식에 인쇄된 것을 쓴다(제목과 출처, 송영)
  const feast = plain(ctx.riteCanticlesOf(OFFICES, "morning", "2026-11-30", prayerOf(), resolveWith({ "2026-11-30": { id: "t-부활대축일", rank: "principal" } })));
  assert.strictEqual(feast[0].source, "루가 1:68-79");
});

test("riteCanticlesOf: 전야의 저녁은 다음 날의 전례일로 줄을 고른다", () => {
  const evening = { ...RITE, id: "evening" };
  const canticles = { ...CANTICLES, schedule: [
    { n: 6, key: "thu", offices: { evening: { default: [{ after: 1, title: "참회송가", chapter: 7 }, { after: 2, title: "구원송가", chapter: 9 }] } } },
    { n: 8, key: "feast", offices: { evening: { default: [{ after: 1, title: "모세송가", chapter: 1 }, { after: 2, title: "시므온송가", chapter: 13 }] } } },
  ] };
  const offices = new Map([["evening", evening], ["canticles", canticles]]);
  const eve = { row: { id: "eve-x", title: "성탄 전일", name: "성탄 전일", cycle: null, eve: true }, readings: [] };
  const christmas = resolveWith({ "2026-12-25": { id: "d1225-성탄-낮", rank: "principal" } });
  assert.deepStrictEqual(titles(ctx.riteCanticlesOf(offices, "evening", "2026-12-24", eve, christmas)), ["모세송가", "시므온송가"]);
  assert.deepStrictEqual(titles(ctx.riteCanticlesOf(offices, "evening", "2026-12-24", prayerOf(), christmas)), ["참회송가", "구원송가"], "전야 줄이 아니면 그날의 요일");
});

test("riteCanticlesOf: 배정표가 없으면 null", () => {
  assert.strictEqual(ctx.riteCanticlesOf(new Map([["morning", RITE]]), "morning", "2026-11-26", prayerOf(), resolveWith()), null);
  const bare = { ...CANTICLES };
  delete bare.schedule;
  assert.strictEqual(ctx.riteCanticlesOf(new Map([["morning", RITE], ["canticles", bare]]), "morning", "2026-11-26", prayerOf(), resolveWith()), null);
});

test("buildRite: 받은 송가가 있으면 인쇄된 짝 대신 싣고, 183-191쪽 송가 앞의 안내는 싣지 않는다", () => {
  const songs = [CANTICLES.sections[0], CANTICLES.sections[1]];
  const out = brief(ctx.buildRite(RITE, prayerOf(PSALM, lesson("first", "구약"), lesson("second", "서신")), ORDINARY, null, songs));
  assert.deepStrictEqual(out.filter((x) => x.startsWith("## ") || x.startsWith("<cant")), ["## 모세송가", "<cant 1:all>", "## 참회송가", "<cant 7:all>"]);
  assert.ok(!out.some((x) => x.startsWith("[특별히")), out.join("\n"));
});

test("buildRite: 받은 송가가 빈 목록이면 인쇄된 짝을 싣는다", () => {
  const out = brief(ctx.buildRite(RITE, prayerOf(PSALM, lesson("first", "구약")), ORDINARY, null, []));
  assert.ok(out.includes("## 즈가리야송가"), out.join("\n"));
});

test("riteCanticlesOf: 배정표의 장은 송가 책의 장이라, 송가 자리에 같은 번호의 시편이 있어도 고르지 않는다", () => {
  const withPsalm = { ...RITE, sections: RITE.sections.map((s) => (s.fill === "canticles"
    ? { ...s, items: [{ type: "psalm", n: 5, title: "시편 1편", ref: { bookId: "lps", chapter: 1 } }, ...s.items] } : s)) };
  const offices = new Map([["morning", withPsalm], ["canticles", CANTICLES]]);
  assert.deepStrictEqual(titles(ctx.riteCanticlesOf(offices, "morning", "2026-11-26", prayerOf(), resolveWith())), ["모세송가", "시므온송가"]);
});

test("riteAnnounce: 인쇄된 틀에 몇째 독서인지와 책의 이름을 넣고, 틀이 다르면 같은 문장을 새로 쓴다", () => {
  assert.strictEqual(ctx.riteAnnounce("1(2)독서는 (   )의 말씀입니다.", 1, "에페소인들에게 보낸 편지"), "1독서는 에페소인들에게 보낸 편지의 말씀입니다.");
  assert.strictEqual(ctx.riteAnnounce("1(2)독서는 (   )의 말씀입니다.", 3, "루가의 복음서"), "3독서는 루가의 복음서의 말씀입니다.");
  assert.strictEqual(ctx.riteAnnounce("독서를 듣겠습니다.", 2, "루가의 복음서"), "2독서는 루가의 복음서의 말씀입니다.");
});

test("buildRite: 초대 시편 칩에 이름표", () => {
  const choice = plain(ctx.buildRite(RITE, prayerOf(PSALM), ORDINARY)).find((b) => b.kind === "choice");
  assert.strictEqual(choice.param, "invitatory");
  assert.strictEqual(choice.name, "초대 시편");
});

// ── 밤기도의 조립(ADR-068 §3) ──

const prayerText = (...lines) => ({ type: "text", lines });
const option = (n, ...items) => ({ type: "option", n, items });
const psalmItem = (n, title, chapter) => ({ type: "psalm", n, title, ref: { bookId: "lps", chapter }, body: [GLORIA] });
const COMPLINE = {
  id: "compline", title: "밤기도",
  intro: [{ type: "rubric", lines: ["밤기도는 하루의 일과를 끝맺고 잠자기 전에 드리는 기도이다.", "잠시 묵상하거나 성가를 부름으로 시작할 수 있다."],
    text: "밤기도는 하루의 일과를 끝맺고 잠자기 전에 드리는 기도이다. 잠시 묵상하거나 성가를 부름으로 시작할 수 있다." }],
  sections: [
    { title: "죄의 고백", items: [leader("하느님께 우리의 죄를 고백합시다."), rubricItem("잠시 묵상한다."),
      { type: "text", role: "people", mark: "⦿", lines: ["전능하신 하느님,", "죄를 지었나이다."] }] },
    { title: "시편송가", items: [
      leader("하느님, 우리를 어서 구원하소서."), rubricItem("아래 시편 중 한두 편을 낭송한다."),
      psalmItem(1, "시편 4편", 4), { ...psalmItem(2, "시편 31:1-8", 31), ref: { bookId: "lps", chapter: 31, verseSpec: "1-8" } },
    ] },
    { title: "성서소구", items: [
      rubricItem("아래의 성서구절이나 다른 적절한 독서를 선택할 수 있다."),
      option(1, prayerText("주님께서는 우리 가운데에 계시는 분,", "그러니 우리를 저버리지 마십시오. (예레 14:9하)"), people("하느님, 감사합니다.")),
      option(2, prayerText("내 멍에는 편하고", "내 짐은 가볍다.", "(마태 11:28-30)"), people("하느님, 감사합니다.")),
    ] },
    { title: "본기도", items: [
      leader("기도합시다."), rubricItem("다음에 인도자는 아래 본기도 중 하나를 선택한다."),
      option(1, prayerText("주여, 어둠 속에서", "우리를 보호하소서."), people("아멘")),
      option(2, prayerText("자비하신 하느님,", "쉬게 하소서."), people("아멘")),
      option(3, prayerText("주여, 이곳에 오시어", "평안히 쉬게 하소서."), people("아멘")),
      rubricItem("이어서 다음 기도 중 하나를 선택한다."),
      option(1, prayerText("사랑의 주 하느님,", "지켜주소서."), people("아멘")),
      option(2, prayerText("하느님, 주님의 섭리가", "살게 하소서."), people("아멘")),
    ] },
    { title: "시므온송가 Nunc dimittis", items: [{ type: "canticle", title: "시므온송가", latin: "Nunc dimittis", ref: { bookId: "cant", chapter: 13 },
      source: "루가 2:29-32", body: [people("주여, 우리가 잠들 때에"), { type: "text", role: "people", lines: GLORIA.lines }, people("주여, 우리가 잠들 때에")] }] },
    { title: "마침기도", items: [leader("주님을 찬미합시다."), people("하느님, 감사합니다.")] },
  ],
};

test("buildFixedRite: 시편은 칩과 고른 한 편", () => {
  const psalms = (picks) => {
    const blocks = plain(ctx.buildFixedRite(COMPLINE, picks));
    const choice = blocks.find((b) => b.kind === "choice" && b.param === "psalm");
    const songs = blocks.filter((b) => b.kind === "song");
    const titles = blocks.filter((b) => b.kind === "title").map((b) => b.text);
    return { choice, songs, titles, brief: brief(blocks) };
  };
  const first = psalms({});
  assert.strictEqual(first.choice.name, "시편");
  assert.deepStrictEqual(first.choice.titles, ["시편 4편", "시편 31:1-8"]);
  assert.strictEqual(first.choice.selected, 0);
  assert.deepStrictEqual(first.choice.refs, [{ bookId: "lps", chapter: 4, verseSpec: "all" }, { bookId: "lps", chapter: 31, verseSpec: "1-8" }]);
  // 시므온송가는 본문을 송가 책에서 읽으므로 시편의 본문은 하나뿐이다
  assert.deepStrictEqual(first.songs.filter((s) => s.ref.bookId === "lps").map((s) => s.ref.chapter), [4]);
  assert.ok(!first.titles.includes("시편 4편"));
  // 안내는 칩 앞에 따로 남고, 인쇄된 송영은 시편 뒤에 실린다
  const at = first.brief.indexOf("[아래 시편 중 한두 편을 낭송합니다.]");
  assert.deepStrictEqual(first.brief.slice(at, at + 4), ["[아래 시편 중 한두 편을 낭송합니다.]", "<칩 *시편 4편 | 시편 31:1-8>", "<lps 4:all>", "⦿영광이 성부와 성자와 성령께 ◯"]);
  const second = psalms({ psalm: 2 });
  assert.strictEqual(second.choice.selected, 1);
  assert.deepStrictEqual(second.songs.filter((s) => s.ref.bookId === "lps").map((s) => s.ref.chapter), [31]);
  assert.strictEqual(psalms({ psalm: 3 }).choice.selected, 0, "칩의 수를 넘는 값");
  assert.strictEqual(psalms({ psalm: 0 }).choice.selected, 0);
});

test("buildFixedRite: 성서소구의 칩은 출처, 본문에서 출처를 뺀다", () => {
  const lessonOf = (picks) => {
    const blocks = plain(ctx.buildFixedRite(COMPLINE, picks));
    const at = blocks.findIndex((b) => b.kind === "choice" && b.param === "lesson");
    return { choice: blocks[at], after: blocks.slice(at + 1, blocks.findIndex((b, i) => i > at && b.kind === "section")) };
  };
  const first = lessonOf({});
  assert.strictEqual(first.choice.name, "성서소구");
  assert.deepStrictEqual(first.choice.titles, ["예레 14:9하", "마태 11:28-30"]);
  assert.deepStrictEqual(first.choice.refs, [null, null]);
  assert.strictEqual(first.choice.selected, 0);
  assert.deepStrictEqual(first.after.map((b) => [b.kind, b.mark, b.lines]), [
    ["line", null, ["주님께서는 우리 가운데에 계시는 분, 그러니 우리를 저버리지 마십시오."]],
    ["line", "⦿", ["하느님, 감사합니다."]],
  ]);
  // 출처만 있는 마지막 행은 빼고 잇는다
  const second = lessonOf({ lesson: 2 });
  assert.strictEqual(second.choice.selected, 1);
  assert.deepStrictEqual(second.after[0].lines, ["내 멍에는 편하고 내 짐은 가볍다."]);
});

test("buildFixedRite: 출처가 없는 성서소구는 번호 칩", () => {
  const office = { ...COMPLINE, sections: COMPLINE.sections.map((s) => (s.title !== "성서소구" ? s : { ...s, items: [
    s.items[0], s.items[1], option(2, prayerText("출처가 없는 구절이고", "끝에 괄호도 없다."), people("하느님, 감사합니다.")),
  ] })) };
  const blocks = plain(ctx.buildFixedRite(office, {}));
  const at = blocks.findIndex((b) => b.kind === "choice" && b.param === "lesson");
  assert.deepStrictEqual(blocks[at].titles, ["1", "2"]);
  // 출처를 빼지 않고 인쇄된 글 그대로 잇는다
  assert.deepStrictEqual(blocks[at + 1].lines, ["주님께서는 우리 가운데에 계시는 분, 그러니 우리를 저버리지 마십시오. (예레 14:9하)"]);
  const second = plain(ctx.buildFixedRite(office, { lesson: 2 }));
  assert.deepStrictEqual(second[at + 1].lines, ["출처가 없는 구절이고 끝에 괄호도 없다."]);
});

test("buildFixedRite: 본기도 두 묶음은 번호와 안내", () => {
  const collectOf = (picks) => {
    const blocks = plain(ctx.buildFixedRite(COMPLINE, picks));
    const from = blocks.findIndex((b) => b.kind === "section" && b.title === "본기도");
    return blocks.slice(from + 1, blocks.findIndex((b, i) => i > from && b.kind === "section"));
  };
  const first = collectOf({});
  assert.deepStrictEqual(first.map((b) => b.kind), ["line", "numbers", "line", "line", "numbers", "line", "line"]);
  const numbers = first.filter((b) => b.kind === "numbers");
  assert.deepStrictEqual(numbers.map((b) => [b.param, b.name, b.count, b.selected, b.rubric]), [
    ["collect", "본기도", 3, 0, "다음에 인도자는 아래 본기도 중 하나를 선택합니다."],
    ["prayer", "이어지는 기도", 2, 0, "이어서 다음 기도 중 하나를 선택합니다."],
  ]);
  assert.ok(!first.some((b) => b.kind === "rubric"), "번호 단추 앞의 안내는 따로 싣지 않는다");
  assert.deepStrictEqual(first[2].lines, ["주여, 어둠 속에서 우리를 보호하소서."]);
  assert.deepStrictEqual([first[3].mark, first[3].lines], ["⦿", ["아멘"]]);
  const picked = collectOf({ collect: 3, prayer: 2 });
  assert.deepStrictEqual(picked.filter((b) => b.kind === "numbers").map((b) => b.selected), [2, 1]);
  assert.deepStrictEqual(picked[2].lines, ["주여, 이곳에 오시어 평안히 쉬게 하소서."]);
  assert.deepStrictEqual(picked[5].lines, ["하느님, 주님의 섭리가 살게 하소서."]);
  assert.deepStrictEqual(collectOf({ collect: 4, prayer: -1 }).filter((b) => b.kind === "numbers").map((b) => b.selected), [0, 0]);
});

test("buildFixedRite: 송가뿐인 소제목은 제목 줄에 출처", () => {
  const blocks = plain(ctx.buildFixedRite(COMPLINE, {}));
  const at = blocks.findIndex((b) => b.kind === "section" && b.title === "시므온송가");
  assert.deepStrictEqual(blocks[at], { kind: "section", title: "시므온송가", source: "루가 2:29-32" });
  assert.deepStrictEqual(brief(blocks.slice(at + 1, at + 5)), ["⦿주여, 우리가 잠들 때에", "<cant 13:all>", "영광이 성부와 성자와 성령께 ◯", "⦿주여, 우리가 잠들 때에"]);
  assert.ok(!blocks.some((b) => b.kind === "title"));
  assert.ok(!JSON.stringify(blocks).includes("Nunc dimittis"));
});

test("buildFixedRite: 인쇄된 차례 그대로이고, 안내는 경어체, 고르지 않는 소제목의 행은 그대로다", () => {
  const blocks = plain(ctx.buildFixedRite(COMPLINE, {}));
  assert.deepStrictEqual(blocks.filter((b) => b.kind === "section").map((b) => b.title), ["죄의 고백", "시편송가", "성서소구", "본기도", "시므온송가", "마침기도"]);
  assert.deepStrictEqual(blocks[0], { kind: "rubric", text: "밤기도는 하루의 일과를 끝맺고 잠자기 전에 드리는 기도입니다. 잠시 묵상하거나 성가를 부름으로 시작할 수 있습니다." });
  assert.ok(brief(blocks).includes("[잠시 묵상합니다.]"));
  assert.ok(brief(blocks).includes("[아래의 성서구절이나 다른 적절한 독서를 선택할 수 있습니다.]"));
  assert.deepStrictEqual(blocks.find((b) => b.kind === "line" && b.mark === "⦿" && b.lines[0] === "전능하신 하느님,").lines, ["전능하신 하느님,", "죄를 지었나이다."]);
});

test("buildFixedRite: 밤기도의 번호 단추에는 「오늘」이 없다", () => {
  for (const today of [false, true]) {
    const numbers = plain(ctx.buildFixedRite(COMPLINE, {}, today)).filter((b) => b.kind === "numbers");
    assert.deepStrictEqual(numbers.map((b) => b.today), [false, false], String(today));
  }
});

// ── 낮기도의 조립(ADR-071 §3) ──

const MIDDAY = {
  id: "midday", title: "낮기도",
  intro: [{ type: "rubric", lines: ["낮기도는 아침 저녁기도 사이 정오를 전후하여 드리는 기도이다."], text: "낮기도는 아침 저녁기도 사이 정오를 전후하여 드리는 기도이다." }],
  sections: [
    { title: "시작송가", items: [
      leader("하느님, 우리를 어서 구원하소서."), people("주여, 우리를 빨리 도와주소서."), rubricItem("아래 시편 중 한두 편을 낭송한다."),
      { ...psalmItem(1, "시편 119:105-112", 119), ref: { bookId: "lps", chapter: 119, verseSpec: "105-112" } },
      psalmItem(2, "시편 121편", 121), psalmItem(3, "시편 126편", 126),
    ] },
    { title: "성서소구", items: [
      { type: "rubric", lines: ["인도자는 아래의 성서 구절 중에 선택하거나 또는 다른 적절한 독서를 할 수", "있다."],
        text: "인도자는 아래의 성서 구절 중에 선택하거나 또는 다른 적절한 독서를 할 수 있다." },
      option(1, prayerText("고통은 인내를 낳고", "하느님의 사랑을 부어주셨습니다. (로마 5:3하-5)"), people("하느님, 감사합니다.")),
      option(2, prayerText("누구든지 그리스도를 믿으면 새 사람이 됩니다.", "(2고린 5:17-18)"), people("하느님, 감사합니다.")),
      option(3, prayerText("나의 이름은 해 뜨는 데서", "(말라 1:11)"), people("하느님, 감사합니다.")),
      rubricItem("여기에서 침묵이나 영적 독서로 묵상을 인도할 수 있다."),
    ] },
    { title: "본기도", items: [
      leader("기도합시다."), rubricItem("인도자는 다음 기도 중 하나를 하며, 필요하다면 오늘의 본기도를 한다."),
      option(1, prayerText("하늘에 계신 성부여,", "기도하나이다."), people("아멘")),
      option(2, prayerText("은혜로우신 구세주여,", "다스리시나이다."), people("아멘")),
      option(3, prayerText("주 예수 그리스도여,", "다스리시나이다."), people("아멘")),
      { ...leader("주님을 찬미합시다."), blank_before: true }, people("하느님, 감사합니다."),
    ] },
  ],
};

/** 낮기도 본기도 소제목 안의 조각 */
const middayCollect = (picks, today) => {
  const blocks = plain(ctx.buildFixedRite(MIDDAY, picks, today));
  const from = blocks.findIndex((b) => b.kind === "section" && b.title === "본기도");
  return blocks.slice(from + 1);
};

test("buildFixedRite: 낮기도의 시편은 시작송가에서, 성서소구의 칩은 출처다", () => {
  const blocks = plain(ctx.buildFixedRite(MIDDAY, { psalm: 2, lesson: 3 }));
  assert.deepStrictEqual(blocks.filter((b) => b.kind === "section").map((b) => b.title), ["시작송가", "성서소구", "본기도"]);
  const psalm = blocks.find((b) => b.kind === "choice" && b.param === "psalm");
  assert.deepStrictEqual([psalm.name, psalm.titles, psalm.selected], ["시편", ["시편 119:105-112", "시편 121편", "시편 126편"], 1]);
  assert.deepStrictEqual(blocks.filter((b) => b.kind === "song").map((b) => b.ref.chapter), [121]);
  const lesson = blocks.findIndex((b) => b.kind === "choice" && b.param === "lesson");
  assert.deepStrictEqual([blocks[lesson].titles, blocks[lesson].selected], [["로마 5:3하-5", "2고린 5:17-18", "말라 1:11"], 2]);
  assert.deepStrictEqual(blocks[lesson + 1].lines, ["나의 이름은 해 뜨는 데서"]);
  // 안내는 모두 경어체다(ADR-071 §3)
  assert.deepStrictEqual(blocks[0], { kind: "rubric", text: "낮기도는 아침 저녁기도 사이 정오를 전후하여 드리는 기도입니다." });
  for (const text of ["인도자는 아래의 성서 구절 중에 선택하거나 또는 다른 적절한 독서를 할 수 있습니다.", "여기에서 침묵이나 영적 독서로 묵상을 인도할 수 있습니다."]) {
    assert.ok(brief(blocks).includes(`[${text}]`), text);
  }
});

test("buildFixedRite: 낮기도의 본기도는 「기도」 번호 단추이고, 「오늘」은 그날의 본기도를 넣을 때만 있다", () => {
  const plainPick = middayCollect({}, false);
  assert.deepStrictEqual(plainPick.map((b) => b.kind), ["line", "numbers", "line", "line", "line", "line"]);
  const numbers = plainPick[1];
  assert.deepStrictEqual([numbers.param, numbers.name, numbers.count, numbers.selected, numbers.today, numbers.rubric],
    ["prayer", "기도", 3, 0, false, "인도자는 다음 기도 중 하나를 하며, 필요하다면 오늘의 본기도를 합니다."]);
  assert.deepStrictEqual(plainPick[2].lines, ["하늘에 계신 성부여, 기도하나이다."]);
  assert.deepStrictEqual(middayCollect({}, true)[1].today, true);
  assert.ok(!middayCollect({}, true).some((b) => b.kind === "collect"), "첫째를 고르면 인쇄된 기도다");
  assert.deepStrictEqual(middayCollect({ prayer: 3 }, true)[2].lines, ["주 예수 그리스도여, 다스리시나이다."]);
});

test("buildFixedRite: 낮기도에서 「오늘」(넷째)을 고르면 인쇄된 기도와 아멘 대신 오늘의 본기도 자리다", () => {
  const today = middayCollect({ prayer: 4 }, true);
  assert.deepStrictEqual(today.map((b) => b.kind), ["line", "numbers", "collect", "line", "line"]);
  assert.deepStrictEqual([today[1].selected, today[1].count, today[1].today], [3, 3, true]);
  assert.deepStrictEqual(today[2], { kind: "collect", rubric: null });
  assert.deepStrictEqual(today.slice(3).map((b) => [b.mark, b.lines[0], b.gap]), [["○", "주님을 찬미합시다.", true], ["⦿", "하느님, 감사합니다.", false]]);
  // 그날의 본기도를 넣지 않으면 넷째는 범위 밖이라 첫째다
  const none = middayCollect({ prayer: 4 }, false);
  assert.deepStrictEqual([none[1].selected, none[1].today, none[2].lines], [0, false, ["하늘에 계신 성부여, 기도하나이다."]]);
  assert.strictEqual(middayCollect({ prayer: 5 }, true)[1].selected, 0);
});

test("예식문: 앞에 빈 줄이 인쇄된 단락(blank_before)은 gap이고, 나머지 단락은 아니다(사용자 결정 2026-12-04)", () => {
  const gap = (it) => ({ ...it, blank_before: true });
  const office = { ...COMPLINE, sections: [
    { title: "죄의 고백", items: [leader("주님은 하늘과 땅을 지으셨으니,"), people("우리의 구원은 주님의 이름에 있나이다."),
      gap(leader("하느님께 우리의 죄를 고백합시다.")), rubricItem("잠시 묵상한다."), people("전능하신 하느님,"), gap(leader("전능하신 하느님께서"))] },
    { title: "시므온송가 Nunc dimittis", items: [{ type: "canticle", title: "시므온송가", ref: { bookId: "cant", chapter: 13 }, source: "루가 2:29-32",
      body: [people("주여, 우리가 잠들 때에"), { type: "text", role: "people", lines: GLORIA.lines }, gap(people("주여, 우리가 잠들 때에"))] }] },
  ] };
  const lines = plain(ctx.buildFixedRite(office, {})).filter((b) => b.kind === "line");
  assert.deepStrictEqual(lines.filter((b) => b.gap).map((b) => b.lines[0]), ["하느님께 우리의 죄를 고백합시다.", "전능하신 하느님께서", "주여, 우리가 잠들 때에"]);
  assert.ok(lines.every((b) => typeof b.gap === "boolean"));
  // 아침기도와 저녁기도의 조립(buildRite)도 같은 조각을 쓴다
  const morning = { id: "morning", title: "아침기도", sections: [{ title: "마침기도", items: [people("아멘"), gap(leader("주님을 찬미합시다.")), people("하느님, 감사합니다.")] }] };
  assert.deepStrictEqual(plain(ctx.buildRite(morning, prayerOf(), ORDINARY)).filter((b) => b.kind === "line").map((b) => b.gap), [false, true, false]);
});

test("예식문: 「영광이 성부와 성자와 성령께」로 시작하는 단락은 끝 송영(gloria)이고, 나머지 단락은 아니다(사용자 요청 2026-12-04)", () => {
  // 시작송가의 계응은 송영을 인도자와 회중이 나누어 하고(149쪽), 송가는 본문 뒤에 회중의 송영이 인쇄되어 있다(153쪽)
  const morning = { id: "morning", title: "아침기도", sections: [
    { title: "시작송가", items: [leader("주여, 우리 입을 열어주소서."), people("우리가 주님을 찬미하리이다."),
      leader("영광이 성부와 성자와 성령께"), people("처음과 같이 지금도 그리고 영원히, 아멘.")] },
    { title: "독서 후 송가", items: [{ type: "canticle", title: "즈가리야송가", ref: { bookId: "cant", chapter: 11 }, source: "루가 1:68-79", body: [GLORIA] }] },
  ] };
  const lines = plain(ctx.buildRite(morning, prayerOf(), ORDINARY)).filter((b) => b.kind === "line");
  assert.deepStrictEqual(lines.map((b) => [b.lines[0], b.gloria]), [
    ["주여, 우리 입을 열어주소서.", false], ["우리가 주님을 찬미하리이다.", false], ["영광이 성부와 성자와 성령께", true],
    ["처음과 같이 지금도 그리고 영원히, 아멘.", false], ["영광이 성부와 성자와 성령께 ◯", true],
  ]);
  // 밤기도의 조립(buildFixedRite)도 같은 조각을 쓴다
  const compline = { ...COMPLINE, sections: [{ title: "시편송가", items: [leader("영광이 성부와 성자와 성령께"), people("처음과 같이 지금도 그리고 영원히, 아멘.")] }] };
  assert.deepStrictEqual(plain(ctx.buildFixedRite(compline, {})).filter((b) => b.kind === "line").map((b) => b.gloria), [true, false]);
});
