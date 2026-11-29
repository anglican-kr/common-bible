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
vm.runInContext(extractBlock("LITURGICAL_CORE", ENGINE), ctx, { filename: "liturgical-engine.js" });
vm.runInContext(extractBlock("OFFICE_LOOKUP", SOURCE), ctx, { filename: "office-engine.js" });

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
