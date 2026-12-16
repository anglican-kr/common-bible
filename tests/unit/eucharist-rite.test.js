// ── Unit tests for js/app/eucharist-rite.js — 감사성찬례 예식문의 그날 규칙 ─────────────
// Run with: node --test tests/unit/eucharist-rite.test.js
//
// 손으로 적은 그날(EucharistDay)만 쓴다(공개 CI에는 data/가 없다). 벌 id가 데이터에 있는지는
// eucharist-rite.data.test.js가 본다. 엔진의 LITURGICAL_CORE 구간을 먼저 잘라 넣어 yearAnchors, seasonOf,
// addDays는 진짜 함수다.

import test from "node:test";
import assert from "node:assert";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const ENGINE = fs.readFileSync(path.join(ROOT, "js/app/liturgical-engine.js"), "utf8");
const SOURCE = fs.readFileSync(path.join(ROOT, "js/app/eucharist-rite.js"), "utf8");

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
vm.runInContext(extractBlock("LITURGICAL_CORE", ENGINE), ctx, { filename: "liturgical-engine.js" });
vm.runInContext(extractBlock("EUCHARIST_DAY", SOURCE), ctx, { filename: "eucharist-rite.js" });

const plain = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

/**
 * 그날 하나. 전례일을 적지 않으면 격자 칸(temporal)이다.
 * @param {string} date
 * @param {string} [observanceId]
 * @param {object} [extra]  kind, rank, sanctoralClass
 */
const day = (date, observanceId = `grid:${date}`, extra = {}) => ({
  date, season: ctx.seasonOf(date), sunday: ctx.dayOfWeek(date) === 0, observanceId,
  kind: "temporal", rank: "feria", sanctoralClass: null, ...extra,
});
const feast = (date, id, rank, sanctoralClass = null) => day(date, id, { kind: "sanctoral", rank, sanctoralClass });

test("properSetOf: 전례일 id, 축일, 날짜 구간의 차례로 벌 하나", () => {
  const rows = [
    [day("2026-11-29"), "advent"],
    [feast("2026-12-25", "d1225-성탄-낮", "principal"), "christmas"],
    [feast("2027-01-06", "d0106-공현대축일", "principal"), "epiphany"],
    [day("2027-01-10"), "epiphany"],   // 주의 세례
    [day("2027-01-11"), "ordinary"],
    [day("2027-02-10"), "lent-early"],   // 재의 수요일
    [day("2027-03-06"), "lent-early"],   // 사순 4주일 전날
    [day("2027-03-07"), "lent-late"],   // 사순 4주일
    [day("2027-03-25", "t-성-목요일"), "maundy-thursday"],
    [day("2027-03-28", "t-부활대축일"), "easter"],
    [day("2027-05-05"), "easter"],   // 승천일 전날
    [day("2027-05-06", "t-승천대축일"), "ascension"],
    [day("2027-05-09"), "ascension"],   // 승천 후 주일
    [day("2027-05-10"), "pentecost"],
    [day("2027-05-16", "t-성령강림대축일"), "pentecost"],
    [day("2027-05-23", "t-성삼위일체대축일"), "trinity"],
    [day("2027-05-27", "t-그리스도의-성체일"), "corpus-christi"],
    [feast("2027-11-01", "d1101-모든-성인의-날", "principal"), "all-saints"],
    [feast("2027-05-14", "d0514-사도-성-마티아", "major_feast", "apostle"), "apostles"],
    [feast("2027-10-18", "d1018-성-루가", "major_feast", "evangelist"), "apostles"],
    [feast("2027-03-19", "d0319-성-요셉", "major_feast"), "saints"],   // 사순절이어도 성인축일
    [feast("2027-07-31", "d0731-성-아리마태아-요셉", "minor_feast", "saint"), "saints"],
    [feast("2027-04-05", "d0325-성모수태고지", "major_feast"), "christmas"],   // 옮겨 온 날도 id로
    [feast("2027-05-31", "d0531-성모-방문", "major_feast"), "mary"],
    [feast("2027-08-15", "d0815-성모안식", "major_feast"), "mary"],
    [feast("2027-09-08", "d0908-성모-탄신", "major_feast"), "mary"],
    [feast("2027-12-08", "d1208-성모시태", "minor_feast"), "mary"],
    [day("2027-09-12", "my-dedication", { kind: "sanctoral", rank: "major_feast" }), "dedication"],
    [feast("2027-08-06", "d0806-주의-변모", "major_feast", "lord"), "ordinary"],
    [feast("2027-03-01", "d0301-삼일절", "major_feast", "national"), "lent-early"],
    [feast("2027-12-07", "d1207-암브로스", "commemoration", "pastor"), "advent"],   // 기념일은 날짜 구간
    [day("2027-07-13"), "ordinary"],
    [day("2026-12-24"), "advent"],
    [day("2027-01-05"), "christmas"],   // 1월의 날은 그 해의 공현으로 센다
  ];
  for (const [d, want] of rows) assert.strictEqual(ctx.properSetOf(d), want, `${d.date} ${d.observanceId}`);
});

test("eucharistDefaults: 기원송가, 신경, 부활 파송, 사순절", () => {
  const rows = [
    [day("2026-11-29"), { kyrie: 3, creed: 1, easterDismissal: false, lent: false }],
    [feast("2027-03-19", "d0319-성-요셉", "major_feast"), { kyrie: 1, creed: 2, easterDismissal: false, lent: true }],
    [day("2027-04-04"), { kyrie: 4, creed: 1, easterDismissal: true, lent: false }],
    [day("2027-07-13"), { kyrie: 2, creed: 2, easterDismissal: false, lent: false }],
    [feast("2027-01-06", "d0106-공현대축일", "principal"), { kyrie: 4, creed: 1, easterDismissal: false, lent: false }],
    [feast("2027-11-01", "d1101-모든-성인의-날", "principal"), { kyrie: 4, creed: 1, easterDismissal: false, lent: false }],
    [day("2027-05-23", "t-성삼위일체대축일", { sunday: true }), { kyrie: 4, creed: 1, easterDismissal: false, lent: false }],
  ];
  for (const [d, want] of rows) assert.deepStrictEqual(plain(ctx.eucharistDefaults(d)), want, `${d.date} ${d.observanceId}`);
});

test("riteAvailable false only on holy saturday", () => {
  assert.strictEqual(ctx.riteAvailable(day("2027-03-27", "t-성-토요일")), false);
  assert.strictEqual(ctx.riteAvailable(day("2027-03-26", "t-성-금요일")), true);
  assert.strictEqual(ctx.riteAvailable(day("2027-03-27", "t-부활밤")), true);
  assert.strictEqual(ctx.riteAvailable(day("2027-03-25", "t-성-목요일")), true);
  assert.strictEqual(ctx.riteAvailable(day("2027-07-13")), true);
});

test("EUCHARIST_PRINCIPAL: 대축일 id", () => {
  const ids = [...vm.runInContext("EUCHARIST_PRINCIPAL", ctx)].sort();
  assert.deepStrictEqual(ids, [
    "d0106-공현대축일", "d1101-모든-성인의-날", "d1225-성탄-낮", "d1225-성탄-밤", "d1225-성탄-새벽",
    "t-부활대축일", "t-성령강림대축일", "t-성삼위일체대축일", "t-승천대축일",
  ].sort());
});
