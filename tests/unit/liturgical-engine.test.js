// ── Unit tests for js/app/liturgical-engine.js — A1-a 계산 · A1-b 조회 계층 ─────
// Run with: node --test tests/unit/liturgical-engine.test.js
//
// 설계서 §7 「테스트 계획」 · 검토 문서 §5.1~5.6(PR 1) · §5.7~5.9(PR 2) 의 체크 항목을 잡는다.
// **이 파일은 합성 표와 순수 계산만 쓴다** — 공개 저장소의 필수 `Unit tests` 잡은
// actions/checkout 을 서브모듈 없이 돌려 `data/` 가 없다(설계서 §7). 실측 대조가
// 필요한 케이스는 `liturgical-engine.data.test.js` 로 갈라 engine-data.yml·sync-data.yml 에서 돈다.
//
// ADR-013 하네스 — 각 테스트가 extractBlock 을 자기 안에 복사해 갖고 vm.createContext
// 에 최소 전역만 넣는다. **`Date` 를 반드시 주입**해야 한다(기본 세트에 없다).

import test from "node:test";
import assert from "node:assert";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SEASON_BLOCK } from "./harness.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = fs.readFileSync(path.resolve(__dirname, "../../js/app/liturgical-engine.js"), "utf8");

function extractBlock(name, source) {
  const begin = `// ── BEGIN ${name} ──`;
  const end = `// ── END ${name} ──`;
  const startIdx = source.indexOf(begin);
  const endIdx = source.indexOf(end);
  if (startIdx < 0 || endIdx < 0) throw new Error(`marker block ${name} not found`);
  return source.slice(startIdx, endIdx + end.length);
}

const ctx = {
  Object, Array, Set, Map, String, Number, Boolean, Math, JSON, console, Error,
  parseInt, isNaN, Date, NaN,
};
vm.createContext(ctx);
// 모듈 상태는 블록 밖에 있으므로 prelude 로 재선언한다(설계서 §3.3).
const STATE_PRELUDE = "const anchorCache = new Map(); const spansCache = new Map(); const transferCache = new Map();"
  + " const activatedOptionals = new Set();";
vm.runInContext(STATE_PRELUDE, ctx, { filename: "prelude" });
vm.runInContext(SEASON_BLOCK, ctx, { filename: "season.js" });
vm.runInContext(extractBlock("LITURGICAL_CORE", SOURCE), ctx, { filename: "liturgical-engine.js" });
// 조회 블록은 계산 블록 위에서 돈다 — 같은 컨텍스트에 차례로 실행한다(설계서 §3.3, bookmark-read.test.js 선례).
vm.runInContext(extractBlock("LITURGICAL_LOOKUP", SOURCE), ctx, { filename: "liturgical-engine.js#lookup" });

// vm 값은 샌드박스 realm 의 프로토타입을 달고 나와 deepStrictEqual 이 구조가 같아도
// 틀린다(verse-spec.test.js 선례). 구조 비교 전에 평범한 데이터로 정규화한다.
const plain = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

const YEARS = [];
for (let y = 1900; y <= 2100; y++) YEARS.push(y);

// ── 5.1 부활절 computus · 파생일 (§4.2 · §4.3) ──

// 1900~2100 서방 부활절 **권위 표**. 미국 인구조사국 X-13ARIMA-SEATS `genhol` 부속 표
// (census.gov/data/software/x13as/genhol/easter-dates.html, 1900~2099)를 그대로 옮기고 2100 은
// 검토 문서 C-4.2-1 의 표본이다. Gauss 산식(엔진의 Meeus/Jones/Butcher 와 독립)으로 201년을
// 재계산해 표와 전부 합치함을 확인했다. 한 행이 한 십년, 열이 연도 끝자리(0~9).
// 표본 6개만 대조하던 종전 테스트는 나머지 195년을 주일·범위 불변식으로만 지켰다 — 범위
// 안의 엉뚱한 주일을 내는 computus 도 통과했다(3차 리뷰).
const EASTER = {
  1900: "04-15 04-07 03-30 04-12 04-03 04-23 04-15 03-31 04-19 04-11",
  1910: "03-27 04-16 04-07 03-23 04-12 04-04 04-23 04-08 03-31 04-20",
  1920: "04-04 03-27 04-16 04-01 04-20 04-12 04-04 04-17 04-08 03-31",
  1930: "04-20 04-05 03-27 04-16 04-01 04-21 04-12 03-28 04-17 04-09",
  1940: "03-24 04-13 04-05 04-25 04-09 04-01 04-21 04-06 03-28 04-17",
  1950: "04-09 03-25 04-13 04-05 04-18 04-10 04-01 04-21 04-06 03-29",
  1960: "04-17 04-02 04-22 04-14 03-29 04-18 04-10 03-26 04-14 04-06",
  1970: "03-29 04-11 04-02 04-22 04-14 03-30 04-18 04-10 03-26 04-15",
  1980: "04-06 04-19 04-11 04-03 04-22 04-07 03-30 04-19 04-03 03-26",
  1990: "04-15 03-31 04-19 04-11 04-03 04-16 04-07 03-30 04-12 04-04",
  2000: "04-23 04-15 03-31 04-20 04-11 03-27 04-16 04-08 03-23 04-12",
  2010: "04-04 04-24 04-08 03-31 04-20 04-05 03-27 04-16 04-01 04-21",
  2020: "04-12 04-04 04-17 04-09 03-31 04-20 04-05 03-28 04-16 04-01",
  2030: "04-21 04-13 03-28 04-17 04-09 03-25 04-13 04-05 04-25 04-10",
  2040: "04-01 04-21 04-06 03-29 04-17 04-09 03-25 04-14 04-05 04-18",
  2050: "04-10 04-02 04-21 04-06 03-29 04-18 04-02 04-22 04-14 03-30",
  2060: "04-18 04-10 03-26 04-15 04-06 03-29 04-11 04-03 04-22 04-14",
  2070: "03-30 04-19 04-10 03-26 04-15 04-07 04-19 04-11 04-03 04-23",
  2080: "04-07 03-30 04-19 04-04 03-26 04-15 03-31 04-20 04-11 04-03",
  2090: "04-16 04-08 03-30 04-12 04-04 04-24 04-15 03-31 04-20 04-12",
  2100: "03-28",
};

test("C-4.2-1 1900~2100 전 연도가 권위 표와 일치", () => {
  const bad = [];
  let n = 0;
  for (const [decade, row] of Object.entries(EASTER)) {
    row.split(" ").forEach((mmdd, i) => {
      const y = Number(decade) + i;
      n++;
      if (ctx.easterDate(y) !== `${y}-${mmdd}`) bad.push(`${y} ${ctx.easterDate(y)} ≠ ${mmdd}`);
    });
  }
  assert.deepStrictEqual(bad, []);
  assert.strictEqual(n, 201);
  // 검토 문서 C-4.2-1 이 따로 적어 둔 표본 — 표를 옮기다 행이 밀리면 여기서 잡힌다.
  for (const [y, exp] of [[1900, "04-15"], [1913, "03-23"], [2000, "04-23"], [2008, "03-23"], [2038, "04-25"], [2100, "03-28"]]) {
    assert.strictEqual(EASTER[Math.floor(y / 10) * 10].split(" ")[y % 10], exp, `표본 ${y}`);
  }
});

test("C-4.2-1 부활절은 언제나 주일 (1900~2100)", () => {
  const bad = YEARS.filter((y) => ctx.dayOfWeek(ctx.easterDate(y)) !== 0);
  assert.deepStrictEqual(bad, []);
});

test("C-4.2-2 부활절 범위 — 규정 3.22~4.25, 실측 3.23~4.25", () => {
  const mmdd = YEARS.map((y) => ctx.easterDate(y).slice(5));
  const min = mmdd.reduce((a, b) => (a < b ? a : b));
  const max = mmdd.reduce((a, b) => (a > b ? a : b));
  assert.ok(min >= "03-22" && max <= "04-25", `${min}~${max}`);
  assert.strictEqual(min, "03-23");
  assert.strictEqual(max, "04-25");
});

test("C-4.3-1 재의 수요일 = E−46 은 항상 수요일 · 2.4~3.10 · 2032 = 02-11", () => {
  const days = YEARS.map((y) => ctx.addDays(ctx.easterDate(y), -46));
  assert.deepStrictEqual(days.filter((d) => ctx.dayOfWeek(d) !== 3), []);
  const mmdd = days.map((d) => d.slice(5));
  const min = mmdd.reduce((a, b) => (a < b ? a : b));
  const max = mmdd.reduce((a, b) => (a > b ? a : b));
  assert.ok(min >= "02-04" && max <= "03-10", `${min}~${max}`);
  assert.strictEqual(min, "02-05");   // 실측
  assert.strictEqual(ctx.addDays(ctx.easterDate(2032), -46), "2032-02-11");
});

test("C-4.3-2 승천 목요일 · 성령강림 주일 · 삼위일체 주일 · 성체 목요일", () => {
  for (const y of YEARS) {
    const E = ctx.easterDate(y);
    assert.strictEqual(ctx.dayOfWeek(ctx.addDays(E, 39)), 4, `승천 ${y}`);
    assert.strictEqual(ctx.dayOfWeek(ctx.addDays(E, 49)), 0, `성령강림 ${y}`);
    assert.strictEqual(ctx.dayOfWeek(ctx.addDays(E, 56)), 0, `삼위일체 ${y}`);
    assert.strictEqual(ctx.dayOfWeek(ctx.addDays(E, 60)), 4, `성체 ${y}`);
  }
});

test("§4.3 easter_offset −1 은 성 토요일·부활밤이 공유하는 날짜다", () => {
  // 종전 이 테스트는 같은 인자로 evalRule 을 두 번 호출해 결과가 같다고 확인했다 —
  // 순수 함수라 어떤 구현에서도 통과하는 **동어반복**이었다. 체크리스트 C-4.3-3 이
  // 요구하는 「인덱스가 1:N」은 레코드 **둘**이 한 날짜로 모이는 것이고, 그 인덱스는
  // §5.4 권장 인덱스의 몫이라 계산 계층에서는 잡히지 않는다 — 아래 조회 계층의 C-4.3-3 이 잡는다.
  // 여기서 보는 것은 「서로 다른 레코드의 rule 이 같은 날짜를 낸다」까지다.
  const holySaturday = { kind: "easter_offset", days: -1 };
  const vigil = { kind: "easter_offset", days: -1 };   // 다른 레코드, 같은 규칙
  assert.deepStrictEqual(plain(ctx.evalRule(holySaturday, 2026)), ["2026-04-04"]);
  assert.deepStrictEqual(plain(ctx.evalRule(vigil, 2026)), ["2026-04-04"]);
  assert.strictEqual(ctx.addDays(ctx.easterDate(2026), -1), "2026-04-04");
});

test("C-4.3-5 rule: null · 모르는 kind 는 건너뛴다 (throw 아님)", () => {
  assert.deepStrictEqual(plain(ctx.evalRule(null, 2026)), []);
  assert.deepStrictEqual(plain(ctx.evalRule(undefined, 2026)), []);
  assert.deepStrictEqual(plain(ctx.evalRule({ kind: "made_up" }, 2026)), []);
  assert.deepStrictEqual(plain(ctx.evalRule({ kind: "easter_offset" }, 2026)), []);   // days 없음
  assert.deepStrictEqual(plain(ctx.evalRule({ kind: "ember_wfs", anchor: null }, 2026)), []);
});

test("§4.1 · §4.3 정수가 아닌 델타·서수·월일은 null / 빈 결과 — JSON 숫자는 NaN·소수일 수 있다 (§2)", () => {
  // 종전: 0.5 는 Date 가 잘라 같은 날, NaN·Infinity 는 "0NaN-NaN-NaN", 문자열 "3" 은 연결돼 5월 23일
  for (const bad of [0.5, -0.5, NaN, Infinity, -Infinity, "3", null, undefined, true]) {
    assert.strictEqual(ctx.addDays("2026-04-05", bad), null, `addDays ${String(bad)}`);
  }
  assert.strictEqual(ctx.addDays("2026-04-05", 7), "2026-04-12");
  assert.strictEqual(ctx.addDays("2026-04-05", -0), "2026-04-05");     // -0 도 정수다
  // 종전: nthSunday(2026, 11, 1.5) → "2026-11-4.5"
  for (const [y, m, n] of [[2026, 11, 1.5], [2026, 11, NaN], [2026, 11, "1"], [2026, 2.5, 1], [2026.5, 11, 1], [2026, 0, 1], [2026, 13, 1]]) {
    assert.strictEqual(ctx.nthSunday(y, m, n), null, `nthSunday ${y} ${m} ${n}`);
  }
  assert.strictEqual(ctx.nthSunday(2026, 11, 1), "2026-11-01");
  // 규칙 평가로 흘러들던 자리 — 종전엔 days: 0.5 가 부활절 당일을 냈다
  const r = (rule) => plain(ctx.evalRule(rule, 2026));
  assert.deepStrictEqual(r({ kind: "easter_offset", days: 0.5 }), []);
  assert.deepStrictEqual(r({ kind: "easter_offset", days: NaN }), []);
  assert.deepStrictEqual(r({ kind: "advent1_offset", days: "-7" }), []);
  assert.deepStrictEqual(r({ kind: "nth_sunday", month: 11, nth: 1.5 }), []);
  assert.deepStrictEqual(r({ kind: "first_sunday_after", month: 1.5, day: 6 }), []);
  assert.deepStrictEqual(r({ kind: "nearest_sunday", month: 11, day: 30.5 }), []);
  assert.deepStrictEqual(r({ kind: "last_sunday_before", month: NaN, day: 15 }), []);
  assert.deepStrictEqual(r({ kind: "ember_wfs", anchor: { kind: "easter_offset", days: 0.5 } }), []);
  assert.deepStrictEqual(r({ kind: "ember_wfs", anchor: { kind: "date", month: 9, day: 14.5 } }), []);
  // 정수면 그대로 — 검사가 정상 규칙을 깎지 않는다
  assert.deepStrictEqual(r({ kind: "easter_offset", days: -46 }), ["2026-02-18"]);
});

test("C-4.3-6 나머지 규칙 종류", () => {
  const r = (rule, y) => plain(ctx.evalRule(rule, y));
  assert.deepStrictEqual(r({ kind: "nth_sunday", month: 11, nth: 3 }, 2026), ["2026-11-15"]);
  assert.deepStrictEqual(r({ kind: "first_sunday_after", month: 1, day: 6 }, 2027), ["2027-01-10"]);
  // 1.6 이 주일인 해는 **엄격히 이후**라 다음 주일이다
  assert.strictEqual(ctx.dayOfWeek("2030-01-06"), 0);
  assert.deepStrictEqual(r({ kind: "first_sunday_after", month: 1, day: 6 }, 2030), ["2030-01-13"]);
  assert.deepStrictEqual(r({ kind: "nearest_sunday", month: 11, day: 30 }, 2025), ["2025-11-30"]);
  assert.deepStrictEqual(r({ kind: "advent1_offset", days: -7 }, 2026), ["2026-11-22"]);
  assert.deepStrictEqual(r({ kind: "last_sunday_before", month: 8, day: 15 }, 2026), ["2026-08-09"]);
  // 8.15 가 주일인 해는 **엄격히 이전**이라 한 주 앞이다(데이터 note)
  assert.strictEqual(ctx.dayOfWeek("2027-08-15"), 0);
  assert.deepStrictEqual(r({ kind: "last_sunday_before", month: 8, day: 15 }, 2027), ["2027-08-08"]);
});

test("C-4.3-7 ember_wfs — 네 계절 × 수·금·토 = 겹치지 않는 12일", () => {
  const RULES = [
    { kind: "ember_wfs", anchor: { kind: "easter_offset", days: -42 } },   // 춘계재
    { kind: "ember_wfs", anchor: { kind: "easter_offset", days: 49 } },    // 하계재
    { kind: "ember_wfs", anchor: { kind: "date", month: 9, day: 14 } },    // 추계재
    { kind: "ember_wfs", anchor: { kind: "date", month: 12, day: 13 } },   // 동계재
  ];
  for (const y of [2026, 2027, 2030, 2052]) {
    const all = RULES.flatMap((r) => ctx.evalRule(r, y));
    assert.strictEqual(all.length, 12, `${y} 날짜 수`);
    assert.strictEqual(new Set(all).size, 12, `${y} 겹침`);
    for (const d of all) assert.ok([3, 5, 6].includes(ctx.dayOfWeek(d)), `${d} 요일`);
  }
  // 춘계재 = 사순1주(E−42) 의 수·금·토
  const E26 = ctx.easterDate(2026);
  assert.deepStrictEqual(plain(ctx.evalRule(RULES[0], 2026)),
    [ctx.addDays(E26, -39), ctx.addDays(E26, -37), ctx.addDays(E26, -36)]);
  // 하계재 토요일 = 삼위일체(E+56) 전날
  const summer = plain(ctx.evalRule(RULES[1], 2026));
  assert.strictEqual(summer[2], ctx.addDays(E26, 55));
});

test("C-4.3-8 앵커 당일이 수요일이면 다음 주 — 각 28회 (1900~2100)", () => {
  assert.deepStrictEqual(plain(ctx.evalRule({ kind: "ember_wfs", anchor: { kind: "date", month: 9, day: 14 } }, 2022)),
    ["2022-09-21", "2022-09-23", "2022-09-24"]);
  assert.deepStrictEqual(plain(ctx.evalRule({ kind: "ember_wfs", anchor: { kind: "date", month: 12, day: 13 } }, 2023)),
    ["2023-12-20", "2023-12-22", "2023-12-23"]);
  const wedCount = (m, d) => YEARS.filter((y) => ctx.dayOfWeek(ctx.toKey(y, m, d)) === 3).length;
  assert.strictEqual(wedCount(9, 14), 28);
  assert.strictEqual(wedCount(12, 13), 28);
});

test("C-4.3-9 2026 하계재 5.27/29/30 · 추계재 9.16/18/19", () => {
  assert.deepStrictEqual(plain(ctx.evalRule({ kind: "ember_wfs", anchor: { kind: "easter_offset", days: 49 } }, 2026)),
    ["2026-05-27", "2026-05-29", "2026-05-30"]);
  assert.deepStrictEqual(plain(ctx.evalRule({ kind: "ember_wfs", anchor: { kind: "date", month: 9, day: 14 } }, 2026)),
    ["2026-09-16", "2026-09-18", "2026-09-19"]);
});

// ── 5.2 대림 앵커 · 전례년 · 주기 (§4.4 · §4.7) ──

test("C-4.4-1 대림1주일 — 다섯 해 · 항상 주일 · 11.27~12.03", () => {
  for (const [y, exp] of [[2023, "2023-12-03"], [2024, "2024-12-01"], [2025, "2025-11-30"],
                          [2026, "2026-11-29"], [2027, "2027-11-28"]]) {
    assert.strictEqual(ctx.advent1Date(y), exp, `${y}`);
  }
  const all = YEARS.map((y) => ctx.advent1Date(y));
  assert.deepStrictEqual(all.filter((d) => ctx.dayOfWeek(d) !== 0), []);
  const mmdd = all.map((d) => d.slice(5));
  assert.ok(mmdd.every((v) => v >= "11-27" && v <= "12-03"));
});

test("C-4.4-2 liturgicalYearOf — 경계는 달이 아니라 대림1 당일", () => {
  assert.strictEqual(ctx.liturgicalYearOf("2023-12-01"), 2023);   // 그해 대림1 은 12.03
  assert.strictEqual(ctx.liturgicalYearOf("2024-12-01"), 2025);   // 그해 대림1 이 12.01
  assert.strictEqual(ctx.liturgicalYearOf("2026-12-31"), 2027);
  assert.strictEqual(ctx.liturgicalYearOf("2027-01-01"), 2027);   // 12.31 과 1.1 은 같은 전례년
});

test("C-4.7-1 주일 주기 — 경계 네 날 · N % 3", () => {
  assert.strictEqual(ctx.sundayCycle("2025-11-29"), "C");
  assert.strictEqual(ctx.sundayCycle("2025-11-30"), "A");
  assert.strictEqual(ctx.sundayCycle("2026-11-28"), "A");
  assert.strictEqual(ctx.sundayCycle("2026-11-29"), "B");
  assert.strictEqual(ctx.sundayCycle("2026-06-07"), "A");
  assert.strictEqual(ctx.sundayCycle("2027-06-06"), "B");
  assert.strictEqual(ctx.sundayCycle("2028-06-04"), "C");
});

test("C-4.7-2 두 주기의 기준이 다르다 — 12월 어긋남은 의도", () => {
  // 주일 축은 **전례년**(대림에 넘어감), 평일 축은 **달력년**(1/1 에 넘어감)이다.
  // 2026-12-31 은 주일 주기로 이미 나해(전례년 2027)인데 평일 축의 기준은 아직 2026 이다.
  assert.strictEqual(ctx.liturgicalYearOf("2026-12-31"), 2027);
  assert.strictEqual(ctx.sundayCycle("2026-12-31"), "B");
  // 그날은 성탄절기라 평일 주기 자체가 없다(§4.7 — 연중 평일에만 I/II).
  assert.strictEqual(ctx.weekdayCycle("2026-12-31"), null);
  // 평일 축이 실제로 값을 갖는 연중 평일에서 홀·짝 전환을 잡는다.
  assert.strictEqual(ctx.weekdayCycle("2026-06-10"), "II");   // 짝수해
  assert.strictEqual(ctx.weekdayCycle("2027-06-09"), "I");    // 홀수해
  assert.strictEqual(ctx.weekdayCycle("2028-06-07"), "II");
});

test("C-4.7-3 I/II 는 연중 평일에만 — 절기 평일·주일은 null", () => {
  assert.strictEqual(ctx.weekdayCycle("2026-03-04"), null);   // 사순 평일
  assert.strictEqual(ctx.weekdayCycle("2026-12-22"), null);   // 대림 평일
  assert.strictEqual(ctx.weekdayCycle("2026-01-02"), null);   // 성탄절기 평일
  assert.strictEqual(ctx.weekdayCycle("2026-06-07"), null);   // 연중 주일은 A/B/C 축
});

// ── 5.3 절기 구간 (§4.5) ──

test("C-4.5-1 한 해가 정확히 한 절기씩 — 앵커로 독립 구성한 분할과 매일 일치 · 경계 전이 (1900~2100)", () => {
  // seasonOf 는 스칼라 하나를 내므로 「도메인 안의 값 + 일수」만 보면 모든 날이 ordinary 여도
  // 통과한다(4차 리뷰). 그래서 앵커에서 **분할을 따로 구성**해 매일 대조하고 경계마다 양쪽을 본다.
  const bad = [];
  for (const y of YEARS) {
    const E = ctx.easterDate(y);
    const b = ctx.baptismDate(y), ash = ctx.addDays(E, -46), pent = ctx.addDays(E, 49), adv = ctx.advent1Date(y);
    // 절기 순서대로 [이름, 시작, 끝] — 성탄절기는 해를 넘겨 앞뒤 두 조각이다
    const runs = [
      ["christmas", ctx.toKey(y, 1, 1), ctx.addDays(b, -1)],
      ["ordinary", b, ctx.addDays(ash, -1)],
      ["lent", ash, ctx.addDays(E, -1)],
      ["easter", E, pent],
      ["ordinary", ctx.addDays(pent, 1), ctx.addDays(adv, -1)],
      ["advent", adv, ctx.toKey(y, 12, 24)],
      ["christmas", ctx.toKey(y, 12, 25), ctx.toKey(y, 12, 31)],
    ];
    // 분할 자체가 빈틈·겹침 없이 이어진다 — 다음 조각의 시작은 앞 조각 끝의 다음날
    for (let i = 1; i < runs.length; i++) {
      if (runs[i][1] !== ctx.addDays(runs[i - 1][2], 1)) bad.push(`${y} ${runs[i - 1][0]}→${runs[i][0]} 이음새`);
    }
    // 경계 여섯 — 앞 조각의 마지막 날과 뒤 조각의 첫날이 각자의 절기다(전이가 실제로 일어난다)
    for (let i = 1; i < runs.length; i++) {
      const [prev, , last] = runs[i - 1], [next, first] = runs[i];
      if (ctx.seasonOf(last) !== prev || ctx.seasonOf(first) !== next) {
        bad.push(`${y} ${last}|${first} → ${ctx.seasonOf(last)}|${ctx.seasonOf(first)} (기대 ${prev}|${next})`);
      }
    }
    // 매일 대조 — 한 해 전부가 기대한 조각에 든다
    let n = 0;
    for (const [season, from, to] of runs) {
      for (let d = from; d <= to; d = ctx.addDays(d, 1)) {
        n++;
        if (ctx.seasonOf(d) !== season) bad.push(`${d} ${ctx.seasonOf(d)} ≠ ${season}`);
      }
    }
    const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
    if (n !== (leap ? 366 : 365)) bad.push(`${y} 일수 ${n}`);
  }
  assert.deepStrictEqual(bad, []);
});

test("C-4.5-2 경계 여섯 쌍", () => {
  const y = 2026, E = ctx.easterDate(y);                 // 2026-04-05
  const baptism = ctx.baptismDate(y);                    // 2026-01-11
  assert.strictEqual(ctx.seasonOf("2025-12-24"), "advent");
  assert.strictEqual(ctx.seasonOf("2025-12-25"), "christmas");
  assert.strictEqual(ctx.seasonOf(ctx.addDays(baptism, -1)), "christmas");
  assert.strictEqual(ctx.seasonOf(baptism), "ordinary");          // 세례주일이 연중 첫날
  assert.strictEqual(ctx.seasonOf(ctx.addDays(E, -47)), "ordinary");
  assert.strictEqual(ctx.seasonOf(ctx.addDays(E, -46)), "lent");  // 재의 수요일
  assert.strictEqual(ctx.seasonOf(ctx.addDays(E, -1)), "lent");   // 성 토요일
  assert.strictEqual(ctx.seasonOf(E), "easter");
  assert.strictEqual(ctx.seasonOf(ctx.addDays(E, 49)), "easter"); // 성령강림
  assert.strictEqual(ctx.seasonOf(ctx.addDays(E, 50)), "ordinary");
  assert.strictEqual(ctx.seasonOf(ctx.addDays(ctx.advent1Date(y), -1)), "ordinary");
  assert.strictEqual(ctx.seasonOf(ctx.advent1Date(y)), "advent");
});

test("C-4.5-3 epiphany 절기는 없다 — 1.6 은 christmas", () => {
  for (const y of [2026, 2027, 2030]) assert.strictEqual(ctx.seasonOf(ctx.toKey(y, 1, 6)), "christmas");
});

test("C-4.5-4 세례주일은 연중 첫날 · 성탄절기는 전날 끝난다 (미결10)", () => {
  for (const y of [2026, 2027, 2030, 2052]) {
    const b = ctx.baptismDate(y);
    assert.strictEqual(ctx.seasonOf(b), "ordinary", `${y} 세례주일`);
    assert.strictEqual(ctx.seasonOf(ctx.addDays(b, -1)), "christmas", `${y} 세례 전날`);
    assert.strictEqual(ctx.dayOfWeek(b), 0, `${y} 주일`);
  }
  assert.strictEqual(ctx.baptismDate(2030), "2030-01-13");   // 1.6 이 주일
});

test("C-4.5-5 연중1주 창 — 세례주일이 1900~2100 전부 01-07~01-13", () => {
  const out = YEARS.map((y) => ctx.baptismDate(y).slice(5)).filter((v) => v < "01-07" || v > "01-13");
  assert.deepStrictEqual(out, []);
});

// ── 5.4 연중 주차 (§4.6) ──

// 합성 표 — 실제 ordinal-weeks.json 과 같은 모양이되 이 테스트가 필요한 행만 둔다.
const WEEKS = {
  weeks: [
    { week: 1, windows: [{ from: "01-07", to: "01-13", anchor: "doy" }] },
    { week: 8, windows: [{ from: "02-25", to: "03-03", anchor: "doy" }, { from: "07-15", to: "07-21", anchor: "date" }] },
    { week: 9, windows: [{ from: "03-04", to: "03-07", anchor: "doy" }, { from: "07-22", to: "07-28", anchor: "date" }] },
    { week: 10, windows: [{ from: "06-05", to: "06-11", anchor: "date" }] },
    { week: 34, windows: [{ from: "11-20", to: "11-26", anchor: "date" }] },
  ],
};
const IDX = () => ctx.buildOrdinalIndex(WEEKS);

test("C-4.6-1 2052-03-03 → 9주 (윤년 회귀) — 8주 아님", () => {
  assert.strictEqual(ctx.dayOfWeek("2052-03-03"), 0);
  assert.strictEqual(ctx.dayOfYear("2052-03-03"), 63);   // 2/29 를 센다
  assert.strictEqual(ctx.ordinalWeekOf("2052-03-03", IDX()), 9);
  // 비윤년 같은 자리는 8주다 — 표가 2월 28일을 전제하기 때문
  assert.strictEqual(ctx.dayOfYear("2051-03-03"), 62);
});

test("C-4.6-3 평일은 그 주의 주일로 조회 — 2026-06-10 → 10주", () => {
  assert.strictEqual(ctx.sundayOfWeek("2026-06-10"), "2026-06-07");
  assert.strictEqual(ctx.ordinalWeekOf("2026-06-10", IDX()), 10);
  assert.strictEqual(ctx.ordinalWeekOf("2026-06-07", IDX()), 10);
});

test("C-4.6-4 doy · date 인덱스 분리 · 연중 밖에서는 표를 보지 않는다", () => {
  const idx = IDX();
  assert.strictEqual(idx.doy.length, 3);    // 1 · 8 · 9 주
  assert.strictEqual(idx.date.length, 4);   // 8 · 9 · 10 · 34 주
  assert.strictEqual(ctx.ordinalWeekOf("2026-04-05", idx), null);   // 부활대축일
  assert.strictEqual(ctx.ordinalWeekOf("2026-03-10", idx), null);   // 사순
  assert.strictEqual(ctx.ordinalWeekOf("2026-12-20", idx), null);   // 대림
  assert.strictEqual(ctx.ordinalWeekOf("2026-01-02", idx), null);   // 성탄절기
});

test("C-4.6-5 연중 34주 = advent1 − 7 매년 (1900~2100)", () => {
  const idx = IDX();
  for (const y of YEARS) {
    const kingship = ctx.addDays(ctx.advent1Date(y), -7);
    assert.strictEqual(ctx.seasonOf(kingship), "ordinary", `${y}`);
    assert.strictEqual(ctx.ordinalWeekOf(kingship, idx), 34, `${y}`);
  }
});

// ── 5.5 음력 (§4.8) ──

const KASI = {
  years: {
    "2026": { "1-1": "02-17", "8-15": "09-25" },
    "2032": { "1-1": "02-11", "8-15": "09-19" },
    "2040": { "1-1": "02-12", "8-15": "09-21" },
    "2049": { "1-1": "02-02", "8-15": "09-11" },
    "2050": { "1-1": "01-23", "8-15": "09-30" },
  },
};

test("C-4.8-1 표 조회", () => {
  assert.strictEqual(ctx.lunarDatesOf(KASI, 2026)["1-1"], "2026-02-17");
  assert.strictEqual(ctx.lunarDatesOf(KASI, 2026)["8-15"], "2026-09-25");
  assert.strictEqual(ctx.lunarDatesOf(KASI, 2049)["1-1"], "2049-02-02");
  assert.strictEqual(ctx.lunarDatesOf(KASI, 2032)["1-1"], "2032-02-11");
  assert.strictEqual(ctx.lunarDatesOf(KASI, 2040)["8-15"], "2040-09-21");
  assert.strictEqual(ctx.lunarDatesOf(KASI, 2050)["8-15"], "2050-09-30");
});

test("C-4.8-2 범위 밖 연도는 빈 결과 (throw 아님)", () => {
  assert.deepStrictEqual(plain(ctx.lunarDatesOf(KASI, 2024)), {});
  assert.deepStrictEqual(plain(ctx.lunarDatesOf(KASI, 2051)), {});
  assert.deepStrictEqual(plain(ctx.lunarDatesOf(null, 2026)), {});
  assert.deepStrictEqual(plain(ctx.lunarDatesOf({}, 2026)), {});
});

test("C-4.8-3 lunar 키는 문자 그대로 · MM.DD 도 정규화한다", () => {
  const out = ctx.lunarDatesOf(KASI, 2026);
  assert.deepStrictEqual(plain(Object.keys(out).sort()), ["1-1", "8-15"]);
  const dotted = { years: { "2026": { "1-1": "02.17" } } };
  assert.strictEqual(ctx.lunarDatesOf(dotted, 2026)["1-1"], "2026-02-17");
});

// ── 5.6 기간 축 (§4.10) ──

test("C-P-1 앵커만으로 계산 · 이름마다 구간 배열", () => {
  const s = ctx.spansOf(2026);
  assert.strictEqual(s.holyWeek.length, 1);
  assert.strictEqual(s.christmasToBaptism.length, 2);
  assert.strictEqual(s.christmasOctave.length, 2);
  for (const name of Object.keys(s)) {
    for (const seg of s[name]) assert.ok(seg.from <= seg.to, `${name} ${seg.from}..${seg.to}`);
  }
});

test("C-P-2 transferGuard = E−7..E+7", () => {
  const E = ctx.easterDate(2026);
  const g = ctx.spansOf(2026).transferGuard[0];
  assert.strictEqual(g.from, ctx.addDays(E, -7));
  assert.strictEqual(g.to, ctx.addDays(E, 7));
  assert.strictEqual(ctx.inSpan(ctx.addDays(E, -8), "transferGuard"), false);
  assert.strictEqual(ctx.inSpan(ctx.addDays(E, -7), "transferGuard"), true);
  assert.strictEqual(ctx.inSpan(ctx.addDays(E, 7), "transferGuard"), true);
  assert.strictEqual(ctx.inSpan(ctx.addDays(E, 8), "transferGuard"), false);
});

test("§4.10 holyWeekAfterPalm = E−6..E−1 — 성지주일은 들지 않고 성 토요일까지(→ R-6.3-holy-week-guard)", () => {
  const E = ctx.spansOf(2026).easterOctave[0].from;
  assert.strictEqual(ctx.inSpan(ctx.addDays(E, -7), "holyWeek"), true);
  assert.strictEqual(ctx.inSpan(ctx.addDays(E, -7), "holyWeekAfterPalm"), false);
  assert.strictEqual(ctx.inSpan(ctx.addDays(E, -6), "holyWeekAfterPalm"), true);
  assert.strictEqual(ctx.inSpan(ctx.addDays(E, -1), "holyWeekAfterPalm"), true);
  assert.strictEqual(ctx.inSpan(E, "holyWeekAfterPalm"), false);
});

test("C-P-3 색 보호 = holyWeek ∪ easterOctave · 승천 기간은 E+40 시작", () => {
  const E = ctx.easterDate(2026);
  const s = ctx.spansOf(2026);
  assert.strictEqual(s.holyWeek[0].to, ctx.addDays(E, -1));      // 성 토요일까지
  assert.strictEqual(s.easterOctave[0].from, E);
  assert.strictEqual(s.ascensionToPentecost[0].from, ctx.addDays(E, 40));
  assert.strictEqual(s.ascensionToPentecost[0].to, ctx.addDays(E, 48));
  // 승천일(E+39) 자체는 **제외**된다 — 그날은 자기 고유 본기도를 쓴다
  assert.strictEqual(ctx.inSpan(ctx.addDays(E, 39), "ascensionToPentecost"), false);
  assert.strictEqual(ctx.inSpan(ctx.addDays(E, 40), "ascensionToPentecost"), true);
});

test("C-P-4 성탄 기간의 연도 경계 — 조각 둘, 양쪽 끝이 참", () => {
  const s = ctx.spansOf(2026);
  assert.deepStrictEqual(plain(s.christmasToBaptism),
    [{ from: "2026-01-01", to: "2026-01-10" }, { from: "2026-12-25", to: "2026-12-31" }]);
  assert.strictEqual(ctx.inSpan("2026-01-09", "christmasToBaptism"), true);   // 금 · 비소재일
  assert.strictEqual(ctx.inSpan("2026-12-25", "christmasToBaptism"), true);
  assert.strictEqual(ctx.inSpan("2026-01-16", "christmasToBaptism"), false);
  assert.deepStrictEqual(plain(s.christmasOctave),
    [{ from: "2026-01-01", to: "2026-01-01" }, { from: "2026-12-25", to: "2026-12-31" }]);
});

test("§4.10 inSpan 은 연도를 날짜에서 정한다 — 표를 인자로 받지 않는다", () => {
  // 구간은 달력년으로 잘려 있어 어느 해의 표인지가 답을 바꾼다. 호출부가 표를 들고
  // 다닐 수 없게 인자를 없앴다 — 이웃 해 날짜에 조용히 틀린 답이 나오던 자리다.
  assert.strictEqual(ctx.inSpan("2027-01-02", "christmasToBaptism"), true);
  assert.strictEqual(ctx.inSpan("2026-01-02", "christmasToBaptism"), true);
  assert.strictEqual(ctx.inSpan.length, 2);   // (dateStr, name)
});

test("§4.10 모르는 구간 이름은 throw — 이름은 데이터가 아니라 코드다", () => {
  assert.throws(() => ctx.inSpan("2026-04-01", "transferguard"), /unknown span/);
  assert.throws(() => ctx.inSpan("2026-04-01", "toString"), /unknown span/);
  assert.strictEqual(ctx.inSpan("bad-date", "transferGuard"), false);   // 날짜 누락은 false
});

test("§4.10 spansOf 는 연도 캐시를 쓴다", () => {
  assert.strictEqual(ctx.spansOf(2026), ctx.spansOf(2026));
  assert.notStrictEqual(ctx.spansOf(2026), ctx.spansOf(2027));
});

test("§4.6 표 누락은 건너뛴다 — throw 아님 (§2)", () => {
  // from/to 가 없는 창, week 이 없는 행, 원시 표를 그대로 넘긴 경우
  assert.deepStrictEqual(plain(ctx.buildOrdinalIndex({ weeks: [{ week: 3, windows: [{ anchor: "doy", to: "01-20" }] }] })),
    { doy: [], date: [] });
  const noWeek = ctx.buildOrdinalIndex({ weeks: [{ windows: [{ anchor: "doy", from: "01-07", to: "01-13" }] }] });
  assert.strictEqual(ctx.ordinalWeekOf("2026-01-11", noWeek), null);   // undefined 가 아니다
  assert.strictEqual(ctx.ordinalWeekOf("2026-06-10", { weeks: [] }), null);
  assert.deepStrictEqual(plain(ctx.buildOrdinalIndex(null)), { doy: [], date: [] });
});

test("§4.6 표 형태 이탈은 건너뛴다 — 창이 배열이 아니거나 없는 날 (§2)", () => {
  const build = (weeks) => plain(ctx.buildOrdinalIndex({ weeks }));
  const EMPTY = { doy: [], date: [] };
  // windows 가 배열이 아닌 행 — 종전엔 for…of 가 throw 했다
  for (const windows of [5, "x", {}, true, null]) {
    assert.deepStrictEqual(build([{ week: 3, windows }]), EMPTY, String(windows));
  }
  assert.deepStrictEqual(build([null, 7, "row"]), EMPTY);                    // 행이 객체가 아님
  assert.deepStrictEqual(build([{ week: 3, windows: [null, 1] }]), EMPTY);   // 창이 객체가 아님
  // 없는 날 — 종전엔 `01-32` 를 32 로 읽어 2026-02-01(주일)이 4주라는 그럴듯한 오답을 냈다
  const bogus = { weeks: [{ week: 4, windows: [{ from: "01-26", to: "01-32", anchor: "doy" }] }] };
  assert.deepStrictEqual(plain(ctx.buildOrdinalIndex(bogus)), EMPTY);
  assert.strictEqual(ctx.dayOfWeek("2026-02-01"), 0);
  assert.strictEqual(ctx.ordinalWeekOf("2026-02-01", ctx.buildOrdinalIndex(bogus)), null);
  for (const bad of ["2-17", "02-29", "13-01", "00-10", "01-00", "2026-01-07", "01/07", 7, null]) {
    assert.deepStrictEqual(build([{ week: 4, windows: [{ from: bad, to: "02-03", anchor: "doy" }] }]), EMPTY, String(bad));
    assert.deepStrictEqual(build([{ week: 4, windows: [{ from: "01-28", to: bad, anchor: "doy" }] }]), EMPTY, String(bad));
  }
  // date 앵커도 같은 검사 — 다만 2/29 는 실재하는 날이라 허용한다
  assert.deepStrictEqual(build([{ week: 6, windows: [{ from: "05-08", to: "05-32", anchor: "date" }] }]), EMPTY);
  assert.strictEqual(build([{ week: 6, windows: [{ from: "02-23", to: "02-29", anchor: "date" }] }]).date.length, 1);
  // 뒤집힌 창(from > to)은 어디에도 맞지 않는 결함이라 넣지 않는다
  assert.deepStrictEqual(build([{ week: 6, windows: [
    { from: "05-14", to: "05-08", anchor: "date" }, { from: "02-17", to: "02-11", anchor: "doy" }] }]), EMPTY);
  // 주차는 1~34 정수다 — 종전엔 0 · 2.5 · 35 · NaN 이 인덱스에 들어가 그대로 반환됐다
  for (const week of [0, 2.5, 35, -1, NaN, Infinity, "3"]) {
    const t = { weeks: [{ week, windows: [{ from: "06-05", to: "06-11", anchor: "date" }] }] };
    assert.deepStrictEqual(plain(ctx.buildOrdinalIndex(t)), EMPTY, String(week));
    assert.strictEqual(ctx.ordinalWeekOf("2026-06-07", ctx.buildOrdinalIndex(t)), null, String(week));
  }
  for (const week of [1, 34]) {
    const t = { weeks: [{ week, windows: [{ from: "06-05", to: "06-11", anchor: "date" }] }] };
    assert.strictEqual(ctx.ordinalWeekOf("2026-06-07", ctx.buildOrdinalIndex(t)), week);
  }
  // 온전한 창은 그대로 — 검사가 정상 표를 깎지 않는다
  assert.strictEqual(build(WEEKS.weeks).doy.length + build(WEEKS.weeks).date.length, 7);
});

test("§4.8 음력 표기 이탈은 건너뛴다 — 그럴듯한 오답을 내지 않는다 (§2)", () => {
  const one = (v) => ({ years: { "2026": { "1-1": v } } });
  assert.deepStrictEqual(plain(ctx.lunarDatesOf(one("2-17"), 2026)), {});        // 단자리 월
  assert.deepStrictEqual(plain(ctx.lunarDatesOf(one("2026-02-17"), 2026)), {});  // 전체 날짜
  assert.deepStrictEqual(plain(ctx.lunarDatesOf(one(null), 2026)), {});
  assert.deepStrictEqual(plain(ctx.lunarDatesOf(one("02-30"), 2026)), {});       // 없는 날
  assert.deepStrictEqual(plain(ctx.lunarDatesOf(one("02.17"), 2026)), { "1-1": "2026-02-17" });
});

// ── 날짜 유틸 누락 처리 (§4.1 · §2) ──

test("§4.1 잘못된 입력은 null — throw 아님", () => {
  for (const bad of ["", "2026-1-1", "26-01-01", "2026/01/01", "2026-02-30", "2026-13-01", null, 42]) {
    assert.strictEqual(ctx.parseDate(bad), null, String(bad));
    assert.strictEqual(ctx.addDays(bad, 1), null, String(bad));
    assert.strictEqual(ctx.dayOfWeek(bad), -1, String(bad));
  }
  assert.deepStrictEqual(plain(ctx.parseDate("2024-02-29")), { y: 2024, m: 2, d: 29 });   // 윤년은 유효
});

test("§4.1 toISOString 함정 회피 — 로컬 날짜가 그대로 돈다", () => {
  assert.strictEqual(ctx.addDays("2026-12-31", 1), "2027-01-01");
  assert.strictEqual(ctx.addDays("2027-01-01", -1), "2026-12-31");
  assert.strictEqual(ctx.addDays("2024-02-28", 1), "2024-02-29");
  assert.strictEqual(ctx.addDays("2023-02-28", 1), "2023-03-01");
});

test("§4.1 계산 범위 — 그레고리력 이듬해(1583)부터 네 자리 연도(9999)까지, 판정 둘 · 상수는 엔진이 낸다(뷰는 손으로 비교하지 않는다)", () => {
  same([vm.runInContext("MIN_YEAR", ctx), vm.runInContext("MAX_YEAR", ctx)], [1583, 9999]);
  for (const y of [1583, 2026, 9999]) assert.strictEqual(ctx.isComputableYear(y), true, String(y));
  for (const y of [1582, 10000, 100, 99, 0, 2026.5, NaN, "2026"]) assert.strictEqual(ctx.isComputableYear(y), false, String(y));
  for (const d of ["1583-01-01", "2026-10-17", "9999-12-31"]) assert.strictEqual(ctx.isComputableDate(d), true, d);
  for (const d of ["1582-12-31", "0100-06-01", "0099-12-31", "10000-01-01", "2026-02-30", "2026-1-1", "", null]) {
    assert.strictEqual(ctx.isComputableDate(d), false, String(d));
  }
});

test("§4.1 내부 날짜 덧셈(shift)은 실패를 같은 날로 삼키지 않는다 — 삼키면 날짜를 하루씩 넘기는 루프가 끝나지 않았다(0100년대)", () => {
  // parseDate 는 0~99년을 거부한다(JS Date 가 1900년대로 바꾼다) — 그 해의 앵커에서 shift 가 같은 날을 돌려주면
  // computeTransfers 의 날짜 루프가 멈추지 않아 탭이 멈췄다(known-issues §5). 계산 범위 안에서는 실패하지 않는다(전 날짜 실측).
  assert.throws(() => ctx.shift("0099-12-31", 1), /shift: addDays\(0099-12-31, 1\) failed/);
  assert.throws(() => ctx.shift("2026-02-30", 1), /shift: addDays/);
  assert.strictEqual(ctx.shift("9999-12-31", -1), "9999-12-30");
  assert.strictEqual(ctx.shift("1583-01-01", -7), "1582-12-25");   // 범위 앞 해도 날짜 산술은 된다(1583 의 대림 · 성탄 절기)
});

// ════════════════════════════════════════════════════════════════════════════
// A1-b 조회 계층 — 합성 표 (설계서 §5 · 검토 문서 §5.7~§5.9 · PR 2)
// ════════════════════════════════════════════════════════════════════════════
// 실제 표와의 대조는 liturgical-engine.data.test.js 에 있다. 여기 표는 **규칙 하나씩을 가르도록**
// 꾸민 것이라 실제 데이터의 모양(래퍼 · 표기 · 필드)을 따르되 값은 지어냈다.

// vm 이 만든 배열 · 객체는 realm 이 달라 구조가 같아도 deepStrictEqual 이 틀린다 — 양쪽을 정규화한다.
const same = (a, b, msg) => assert.deepStrictEqual(plain(a), plain(b), msg);

const slot = (s, tag) => ({ slot: s, bookId: "x", refs: [{ chapter: 1, verseSpec: "1" }], label: `${tag}:${s}` });
const SAN = (id, date, name, extra = {}) => ({
  id, kind: "sanctoral", date, lunar: null, name, aliases: null, sanctoral_class: null, common_names: null,
  has_proper: true, rank: "minor_feast", precedence: 7, priority_group: null, transferable: false,
  transfer_to: null, outranks_sunday: false, color: "white", color_alt: null, ...extra,
});
const TMP = (id, name, rule, extra = {}) => ({
  id, kind: "temporal", name, aliases: null, coord_name: name, season: null, week: null, type: null, rule,
  rank: "principal", precedence: 1, priority_group: null, transferable: false, transfer_to: null,
  outranks_sunday: false, color: "white", color_alt: null, ...extra,
});
const REC = (id, fields = {}) => ({
  id, kind: "temporal", season: null, week: null, type: null, weekday: null, year: null, date: null, lunar: null,
  name: null, aliases: null, title: id, reading_track: null, set_no: 1, set_total: 1, set_note: null,
  readings: [slot("first", id), slot("psalm", id), slot("gospel", id)], ...fields,
});
const COL = (id, fields = {}) => ({
  id, kind: "temporal", season: null, week: null, type: null, weekday: null, year: null, date: null, lunar: null,
  name: null, aliases: null, title: `본기도 ${id}`, collect_no: 1, collect_total: 1, text: `본기도 ${id}`, ending: "A", ...fields,
});
const feastRec = (id, date, name, extra = {}) => REC(id, { kind: "sanctoral", type: "feast", date, name, ...extra });

const CAL_TABLES = {
  sanctoral: { _meta: {}, entries: [
    SAN("d0125-paul", "01.25", "사도 성 바울로의 회심", { rank: "major_feast", precedence: 6, sanctoral_class: "apostle" }),
    SAN("d0217-feast", "02.17", "합성 축일"),
    SAN("d0301-samil", "03.01", "삼일절", { sanctoral_class: "national" }),
    SAN("d0301-david", "03.01", "데이빗(주교, 601년경)", { sanctoral_class: "pastor", common_names: ["데이빗"], has_proper: false }),
    SAN("d1225-day", "12.25", "성탄 낮", { rank: "principal", precedence: 1 }),
    SAN("d1225-성탄-밤", "12.25", "성탄 밤", { rank: "principal", precedence: 1 }),   // 실제 id — 12.25 그날의 후보(ADR-083 §1)
    SAN("d1225-dawn", "12.25", "성탄 새벽", { rank: "principal", precedence: 1 }),
    SAN("d0929-founding", "09.29", "대한성공회 설립 기념일", { rank: "major_feast", precedence: 4 }),
    SAN("d0929-michael", "09.29", "성 미카엘과 모든 천사들", { rank: "major_feast", precedence: 3 }),
    SAN("d1231-sylvester", "12.31", "실베스터(로마의 주교, 335년)", { sanctoral_class: "pastor", common_names: ["실베스터"], has_proper: false }),
    SAN("d1231-wycliffe", "12.31", "위클리프(종교개혁자, 1384년)", { sanctoral_class: "teacher", has_proper: false }),
    SAN("d0101-name", "01.01", "거룩한 이름 예수", { rank: "major_feast", precedence: 3, sanctoral_class: "lord" }),
    SAN("d0101-peace", "01.01", "세계평화를 위한 기도일", { rank: "commemoration", has_proper: false, color: null }),
    SAN("d0624-baptist", "06.24", "성 세례 요한 탄생", { rank: "major_feast", precedence: 3, sanctoral_class: "saint" }),
    SAN("d1203-xavier", "12.03", "프란시스 사베리오", { sanctoral_class: "missionary" }),
    SAN("d0108-lucian", "01.08", "안티오키아의 루시안", { sanctoral_class: "martyr", common_names: ["루시안"], has_proper: false }),
    SAN("d0726-anna", "07.26", "안나와 요아킴", { sanctoral_class: "saint", common_names: ["안나", "요아킴"], has_proper: false }),
    SAN("d0214-cyril", "2-14", "키릴과 메토디우스", { sanctoral_class: "missionary", common_names: ["키릴", "메토디우스"], has_proper: false }),
    SAN("d1130-andrew", "11.30", "성 안드레아", { rank: "major_feast", precedence: 6, sanctoral_class: "apostle" }),
    SAN("d0503-memorial", "05.03", "합성 기념일", { rank: "commemoration", sanctoral_class: "martyr", has_proper: false, color: null }),
    SAN("d0607-anniv", "06.07", "합성 기념 행사", { sanctoral_class: "anniversary", has_proper: false }),
    SAN("d0611-martyr", "06.11", "합성 순교자", { sanctoral_class: "martyr", has_proper: false, common_names: ["합성"] }),
    SAN("lunar11-seol", null, "설날", { lunar: "1-1", rank: "regional_festival", precedence: 0, sanctoral_class: "national" }),
    "깨진 행", { id: 7, date: "03.03", name: "id 가 문자열이 아님" }, SAN("d0230-bad", "02.30", "없는 날"),
  ] },
  temporal: { _meta: {}, entries: [
    TMP("t-shrove", "합성 참회 화요일", { kind: "easter_offset", days: -47 }, { coord_name: null }),
    TMP("t-holy-sat", "성 토요일", { kind: "easter_offset", days: -1 }, { season: "lent", type: "weekday", color: "red" }),   // 실데이터처럼 prec 1 · 평일 성격(data#32)
    TMP("t-부활밤", "부활밤", { kind: "easter_offset", days: -1 }, { season: "easter", type: "feast" }),
    TMP("t-ember-summer", "하계재", { kind: "ember_wfs", anchor: { kind: "easter_offset", days: 49 } },
      { coord_name: null, type: "fast", rank: "feria", precedence: 8, color: "violet", penitential: true }),
    TMP("t-advent1", "대림1주일", { kind: "nearest_sunday", month: 11, day: 30 },
      { coord_name: null, season: "advent", week: 1, type: "sunday", rank: "privileged_sunday", precedence: 2, color: "violet" }),
    TMP("t-palm", "성지주일", { kind: "easter_offset", days: -7 },
      { aliases: ["고난주일"], season: "lent", type: "sunday", rank: "privileged_sunday", precedence: 2, color: "red" }),
    TMP("t-baptism", "주님의 세례", { kind: "first_sunday_after", month: 1, day: 6 },
      { season: "ordinary", week: 1, type: "sunday", rank: "major_feast", precedence: 3 }),
    TMP("t-norule", "규칙 없음", null),
  ] },
  // 표기 셋이 섞여 있다(§5.2) — 정규화가 받는지 본다. 둘째 행은 해를 넘긴다.
  periods: { _meta: {}, entries: [
    { id: "p-unity", from: "01.18", to: "01.25", name: "일치 기도 주간" },
    { id: "p-wrap", from: "12-30", to: "1.2", name: "해 넘김 기간" },
  ] },
  ordinalWeeks: { _meta: {}, weeks: [
    { week: 1, windows: [{ from: "01-07", to: "01-13", anchor: "doy" }] },
    { week: 2, windows: [{ from: "01-14", to: "01-20", anchor: "doy" }] },
    { week: 3, windows: [{ from: "01-21", to: "01-27", anchor: "doy" }] },
    { week: 26, windows: [{ from: "09-24", to: "09-30", anchor: "date" }] },
  ] },
  kasi: { _meta: {}, years: { "2026": { "1-1": "02-17", "8-15": "09-25" } } },
};

const LEC_TABLES = {
  readings: { _meta: {}, entries: [
    // 격자 — 트랙 둘, 주기 둘
    REC("ordinary-3-sun-A-t1", { season: "ordinary", week: 3, type: "sunday", year: "A", reading_track: 1 }),
    REC("ordinary-3-sun-A-t2", { season: "ordinary", week: 3, type: "sunday", year: "A", reading_track: 2 }),
    REC("ordinary-3-mon-II", { season: "ordinary", week: 3, type: "weekday", weekday: "mon", year: "II" }),
    REC("ordinary-3-mon-I", { season: "ordinary", week: 3, type: "weekday", weekday: "mon", year: "I" }),
    REC("ordinary-1-mon-II", { season: "ordinary", week: 1, type: "weekday", weekday: "mon", year: "II" }),
    REC("ordinary-1-tue-II", { season: "ordinary", week: 1, type: "weekday", weekday: "tue", year: "II" }),
    REC("advent-1-sun-A", { season: "advent", week: 1, type: "sunday", year: "A" }),
    REC("advent-1-sun-B", { season: "advent", week: 1, type: "sunday", year: "B" }),
    REC("advent-4-sun-B", { season: "advent", week: 4, type: "sunday", year: "B" }),
    REC("lent-2-tue", { season: "lent", week: 2, type: "weekday", weekday: "tue" }),
    // 고유명 평일 · 이름일 — 절기 위치 폴백을 쓰지 않는다(§5.3 판정 규칙)
    REC("holy-sat-s1", { season: "lent", type: "weekday", name: "성 토요일", set_no: 1, set_total: 2 }),
    REC("holy-sat-s2", { season: "lent", type: "weekday", name: "성 토요일", set_no: 2, set_total: 2 }),
    REC("holy-mon", { season: "lent", type: "weekday", weekday: "mon", name: "성주간 월요일" }),
    REC("ash-thu", { season: "lent", type: "weekday", weekday: "thu", name: "재의 수요일 후 목요일" }),
    REC("vigil-A", { season: "easter", type: "feast", name: "부활밤", year: "A" }),
    REC("vigil-B", { season: "easter", type: "feast", name: "부활밤", year: "B" }),
    REC("palm-A", { season: "lent", type: "sunday", name: "고난주일", year: "A" }),
    REC("baptism-A", { season: "ordinary", week: 1, type: "sunday", name: "주님의 세례", year: "A" }),
    // 사계재 — 계절이 이름 안에만 있다(§5.4 · 미결5)
    REC("ember-summer-wed", { type: "fast", weekday: "wed", name: "성직자의 성소를 위한 하계재 수요일" }),
    REC("ember-summer-fri-1", { type: "fast", weekday: "fri", name: "성직후보자의 성소를 위한 하계재 금요일" }),
    REC("ember-summer-fri-2", { type: "fast", weekday: "fri", name: "수도자의 성소를 위한 하계재 금요일" }),
    REC("ember-autumn-wed", { type: "fast", weekday: "wed", name: "성직자의 성소를 위한 추계재 수요일" }),
    // 날짜 전용 본문 — 격자 후보의 것(§5.4)
    REC("d0108-xmas-week", { kind: "sanctoral", season: "christmas", type: "weekday", date: "01.08", name: "성탄주간" }),
    REC("d1231-xmas-week", { kind: "sanctoral", season: "christmas", type: "weekday", date: "12.31", name: "성탄주간" }),
    REC("d1219-o", { kind: "sanctoral", season: "advent", type: "weekday", date: "12.19", name: "성탄 6일 전" }),
    REC("d1220-o", { kind: "sanctoral", season: "advent", type: "weekday", date: "12.20", name: "성탄 5일 전" }),
    // 월별 축일(sanctoral) — 날짜(+음력)로 닿는다
    feastRec("d0125-paul-s1", "01.25", "사도 성 바울로의 회심", { set_no: 1, set_total: 2 }),
    feastRec("d0125-paul-s2", "01.25", "사도 성 바울로의 회심", { set_no: 2, set_total: 2 }),
    feastRec("d0217-feast", "02.17", "합성 축일"),
    feastRec("d0301-samil", "03.01", "삼일절"),
    feastRec("d1225-day", "12.25", "성탄 낮"),
    feastRec("d1225-성탄-밤", "12.25", "성탄 밤"),
    feastRec("d1225-dawn", "12.25", "성탄 새벽"),
    feastRec("d0929-joint", "09.29", "성 미카엘과 모든 천사들 / 대한성공회 설립 기념일"),
    feastRec("d0101-name", "01.01", "거룩한 이름 예수"),
    feastRec("d0624-baptist", "06.24", "성 세례요한 탄생 축일"),     // 띄어쓰기 하나로 이름 조인이 빠진다
    feastRec("d1130-andrew", "11.30", "성 안드레아"),
    feastRec("d0503-other", "05.03", "남의 축일"),
    REC("lunar-seol", { kind: "sanctoral", type: "feast", lunar: "1-1", name: "설날" }),
    REC("bad-date", { kind: "sanctoral", type: "feast", date: "13.40", name: "깨진 날짜" }),
  ] },
  collects: { _meta: {}, entries: [
    COL(1, { season: "ordinary", week: 3, type: "sunday", year: "A" }),
    COL(2, { season: "lent", week: 3, type: "sunday", year: ["A", "C"] }),
    COL(3, { season: "lent", week: 3, type: "sunday", year: "B" }),
    COL(4, { season: "ordinary", week: 3, type: "weekday" }),
    COL(5, { season: "ordinary", week: 3, type: "weekday", weekday: ["mon"], year: "II" }),
    COL(10, { kind: "sanctoral", season: "christmas", type: "weekday", date: "01.08", name: "성탄주간", collect_no: 2, collect_total: 2 }),
    COL(9, { kind: "sanctoral", season: "christmas", type: "weekday", date: "01.08", name: "성탄주간", collect_no: 1, collect_total: 2 }),
    COL(20, { kind: "sanctoral", type: "feast", date: "03.01", name: "삼일절", ending: "C" }),
    COL(21, { kind: "sanctoral", type: "feast", date: "01.01", name: "거룩한 이름 예수" }),
    COL(22, { type: "fast", weekday: "fri", name: "성직후보자의 성소를 위한 하계재 금요일" }),
    COL(23, { type: "fast", weekday: "fri", name: "수도자의 성소를 위한 하계재 금요일" }),
    COL(24, { kind: "sanctoral", type: "feast", date: "12.03", name: "프란시스 사베리오" }),
  ] },
  commons: { _meta: {}, classes: {
    martyr: { label: "순교자", collect: { text: "{name}의 순교를 기억하며", ending: "A" },
      readings: [{ set: 2, slots: [slot("first", "m2")] }, { set: 1, slots: [slot("first", "m1")] }] },
    pastor: { label: "성직자", collect: { text: "주님의 종 {name}에게", ending: "A" }, readings: [{ set: 1, slots: [slot("first", "p1")] }] },
    teacher: { label: "신학자", collect: { text: "{name}을(를) 통해", ending: "A" }, readings: [{ set: 1, slots: [slot("first", "t1")] }] },
    missionary: { label: "선교사", collect: { text: "{name}을(를) 세우시어", ending: "A" },
      readings: [1, 2, 3].map((n) => ({ set: n, slots: [slot("first", `mi${n}`)] })) },
    saint: { label: "성인", collect: { text: "{name}의 모범을", ending: "A" }, readings: [{ set: 1, slots: [slot("first", "s1")] }] },
    anniversary: { label: "설립일", collect: { text: "{name}", ending: "A" }, readings: [] },
  } },
  // 반절 경계 표(데이터 lectionary/half-verses.json) — 줄 경계 · 줄 안 문구 · 「전체」
  halfVerses: { _meta: {}, entries: [
    { bookId: "lps", chapter: 104, verse: 35, half: "b", line: 2, text: null },
    { bookId: "gen", chapter: 12, verse: 4, half: "a", line: 1, text: "길을 옮겨 갔다." },
    { bookId: "rom", chapter: 3, verse: 22, half: "b", whole: true },
  ] },
  // 본당 표(데이터 lectionary/local-observances.json) — 같은 날 축성 · 축복이 섞인 날, 북한 성당, 깨진 행
  localObservances: { _meta: {}, _vocab: {}, province: { id: "province-대한성공회", name: "대한성공회", founded: "09.29", founded_year: 1992 }, dioceses: [
    { id: "dio-대전", name: "대전", founded: "05.27", founded_year: 1965 }, { id: "dio-서울", name: "서울", founded: "05.27", founded_year: 1965 },
    { id: "dio-부산", name: "부산", founded: "06.01", founded_year: 1974 },
  ], parishes: [
    { id: "par-가", church_id: "k7m3qx", name: "가성당", diocese: "서울", dedication: { date: "04.21", kind: "consecration",
      rank: "major_feast", precedence: 4, priority_group: "C", color: "white", common: "dedication", transferable: false, transfer_to: null } },
    { id: "par-나", church_id: "n4p8rt", name: "나성당", diocese: "대전", dedication: { date: "04.21", kind: "blessing" } },
    { id: "par-다", name: "북.다성당", diocese: null, dedication: { date: "04.21", kind: "consecration" } },   // 식별자가 없는 줄(업데이트 전의 표)
    { id: "par-라", church_id: "w2h9cd", name: "라성당", diocese: "부산", dedication: { date: "05.02", kind: "consecration" } },
    { id: "par-마", name: "마성당", diocese: "부산", dedication: null },
    { id: "par-바", name: "바성당", diocese: "부산", dedication: { date: "05.02", kind: "patron" } },
  ] },
};

const CAL = ctx.buildCalendarIndex(CAL_TABLES);
const LEC = ctx.buildLectionaryIndex(LEC_TABLES);
/** 공개 래퍼와 같은 길 — 날짜를 먼저 검사하고 연도 캐시의 계산을 넘긴다(CAL 에는 옮길 수 있는 행이 없어 옮김 계산의 결과가 비어 있다). */
const resolve = (d) => ctx.resolveDateIn(CAL, d, ctx.parseDate(d) ? ctx.transfersOf(CAL, Number(d.slice(0, 4))) : ctx.EMPTY_PASS());
const cand = (r, id) => r.candidates.find((c) => c.observance.id === id);
const gridOf = (r) => r.candidates.find((c) => c.observance.id.startsWith("grid:"));
const readingIds = (r, c) => ctx.findReadingsIn(LEC, CAL, r, c).map((g) => g.id);
const collectsFor = (r, id) => ctx.findCollectsIn(LEC, CAL, r).find((e) => e.candidate.observance.id === id).collects;

// ── 5.9 resolveDate 후보 (§5.5) ──

test("C-5.5-1 후보 출처 다섯 — 격자 · 날짜 · 음력 · 규칙 파생 · 빈 계산 결과", () => {
  const r = resolve("2026-02-17");   // 합성 참회 화요일(E−47) ∧ 합성 축일(02.17) ∧ 설(KASI 2026 1-1)
  same(r.candidates.map((c) => c.observance.id).sort(),
    ["d0217-feast", "grid:ordinary-x-weekday-tue", "lunar11-seol", "t-shrove"]);
  // 빈 계산 결과에서는 옮겨 온 것도 옮겨 간 것도 없다 — 재분류(B1)는 아래 5.10 이 본다
  assert.ok(r.candidates.every((c) => c.status === "proper" || c.status === "commemorated"));
  assert.ok(r.candidates.every((c) => !("from" in c) && !("to" in c)));
  // 빈 계산 결과는 **네 필드 전부** — §5.5 가 optionals 까지 읽는다
  const pass = ctx.EMPTY_PASS();
  same(Object.keys(pass).sort(), ["arrivals", "defects", "departures", "optionals"]);
  assert.ok(pass.arrivals instanceof Map && pass.departures instanceof Map && pass.optionals instanceof Map);
  assert.ok(Array.isArray(pass.defects) && pass.defects.length === 0);
  assert.notStrictEqual(ctx.EMPTY_PASS().arrivals, pass.arrivals);   // 호출마다 새 계산
});

test("C-5.5-1 · C-5.5-5 ⑤ 옮겨 온 축일 · 옮겨 간 축일 · 선택 봉헌 경로와 표시 순서 — 옮김 계산 결과를 채우면 형태 변경 없이 읽힌다", () => {
  // PR 3 의 옮김 계산을 흉내 낸다: 01.25 바울로가 다음 날로 옮겨 가고, 11.30 안드레아가 옮겨 오고, 선택 봉헌이 하나 더해진다
  const paul = CAL.sanctoralByDate.get("01.25")[0];
  const andrew = CAL.sanctoralByDate.get("11.30")[0];
  const pass = ctx.EMPTY_PASS();
  pass.departures.set("2026-01-25", [{ observance: paul, status: "transferred_out", to: "2026-01-26", displacedBy: "grid:ordinary-3-sunday" }]);
  pass.arrivals.set("2026-01-25", [{ observance: andrew, status: "transferred_in", from: "2025-11-30", displacedBy: "t-x" }]);
  pass.optionals.set("2026-01-25", [{ observance: andrew, status: "optional", from: "2026-11-30" }]);
  const r = ctx.resolveDateIn(CAL, "2026-01-25", pass);
  same(r.candidates.map((c) => `${c.observance.id}:${c.status}`), [
    "d0125-paul:transferred_out",        // ① 교회력에 따른 축일 — 옮겨 간 것도 자기 자리에 남아 안내된다
    "d1130-andrew:transferred_in",       // ② 옮겨 지키는 축일
    "d1130-andrew:optional",
    "grid:ordinary-3-sunday:proper",     // ③ 나머지
  ]);
  assert.strictEqual(r.candidates[0].to, "2026-01-26");
  assert.strictEqual(r.candidates[1].from, "2025-11-30");
  // 옮겨 간 것 · 선택 봉헌은 순위에 들지 않는다 — 이 합성 계산에서는 옮겨 온 축일(prec 6)이 연중 주일(5)보다 후순위다
  assert.strictEqual(r.official.observance.id, "grid:ordinary-3-sunday");
});

test("C-5.5-5 표시 순서 — ① 축일 · 재일(우선순위 순, 같은 값이면 id 순 — 배열 순서에 기대지 않는다) → ③ 격자", () => {
  const r = resolve("2026-12-25");
  same(r.candidates.map((c) => c.observance.id),
    ["d1225-dawn", "d1225-day", "d1225-성탄-밤", "grid:christmas-x-weekday-fri"]);   // 성탄 밤도 12.25 그날의 후보다(ADR-083 §1)
  const reversed = ctx.buildCalendarIndex({ ...CAL_TABLES, sanctoral: { entries: [...CAL_TABLES.sanctoral.entries].reverse() } });
  same(ctx.resolveDateIn(reversed, "2026-12-25", ctx.EMPTY_PASS()).candidates.map((c) => c.observance.id),
    r.candidates.map((c) => c.observance.id));
  // 출처가 아니라 우선순위가 ① 의 순서를 정한다 — 설(0) · 참회 화요일(1) · 축일(7), 출처 순(규칙 · 날짜 · 음력)이 아니다
  same(resolve("2026-02-17").candidates.map((c) => c.observance.id),
    ["lunar11-seol", "t-shrove", "d0217-feast", "grid:ordinary-x-weekday-tue"]);
});

test("C-4.3-3 easter_offset −1 인덱스가 1:N — 성 토요일과 부활밤이 둘 다 후보, 부활밤은 저녁 전례로 맨 끝", () => {
  const r = resolve("2026-04-04");
  // 낮(성 토요일 — prec 1 · 격자) 다음 저녁 전례(부활밤 — R-6.1-evening)
  same(r.candidates.map((c) => c.observance.id), ["t-holy-sat", "grid:lent-x-weekday-sat", "t-부활밤"]);
  same(r.candidates.map((c) => c.evening === true), [false, false, true]);
});

test("C-5.5-3 격자 ∧ 이동 축일(temporal) 행은 공존한다 — 대체가 아니다 · 우선순위가 같으면 범주 순서로 이동 축일이 앞선다", () => {
  const advent1 = resolve("2026-11-29");
  same(advent1.candidates.map((c) => c.observance.id), ["t-advent1", "grid:advent-1-sunday"]);
  // 대림1주일 행은 조인 이름이 없다 — 자기 절기 위치로 격자 레코드에 닿는다(§5.4). 2026-11-29 는 나해
  same(readingIds(advent1, cand(advent1, "t-advent1")), ["advent-1-sun-B"]);
  same(readingIds(advent1, gridOf(advent1)), ["advent-1-sun-B"]);
  const palm = resolve("2026-03-29");
  same(palm.candidates.map((c) => c.observance.id), ["t-palm", "grid:lent-x-sunday"]);
  same(readingIds(palm, cand(palm, "t-palm")), ["palm-A"]);   // 별칭(고난주일)도 조인 키
  // prec 2로 같다 — 범주 순서(이동 축일 > 격자)로 행이 앞서고 격자는 proper 로 남는다(→ R-6.2-tie-ladder)
  for (const r of [advent1, palm]) {
    assert.strictEqual(r.official.observance.kind, "temporal", r.date);
    assert.ok(!r.official.observance.id.startsWith("grid:"), r.date);
    assert.strictEqual(gridOf(r).status, "proper", r.date);
  }
  assert.strictEqual(palm.color, "red");
});

test("C-5.5-4 periods 는 배너용 — 2026-01-20 일치 기도 주간, 후보에는 없다 · 해를 넘기는 기간", () => {
  const r = resolve("2026-01-20");
  same(r.periods.map((p) => p.id), ["p-unity"]);
  assert.ok(!r.candidates.some((c) => c.observance.id.startsWith("p-")));
  same(resolve("2026-12-31").periods.map((p) => p.id), ["p-wrap"]);
  same(resolve("2027-01-02").periods.map((p) => p.id), ["p-wrap"]);
  same(resolve("2027-01-03").periods.map((p) => p.id), []);
});

test("C-5.5-2 Candidate 래퍼 · status 여섯 값 · 색 필드 셋(colorAlt 는 color_alt 와 같은 3형)이 js/types.d.ts 에 선언돼 있다", () => {
  const types = fs.readFileSync(path.resolve(__dirname, "../../js/types.d.ts"), "utf8");
  const union = types.match(/export type CandidateStatus =([^;]+);/);
  assert.ok(union, "CandidateStatus");
  same([...union[1].matchAll(/"([a-z_]+)"/g)].map((m) => m[1]).sort(),
    ["commemorated", "omitted", "optional", "proper", "transferred_in", "transferred_out"]);
  const resolved = types.match(/export interface ResolvedDate \{([^}]+)\}/);
  assert.ok(resolved, "ResolvedDate");
  // colorAlt · color_alt 는 배열도 받는다 — 대림 3주일 본기도의 color_alt 는 ["rose", "blue"] 다(2026-10-10 리뷰)
  for (const f of ["candidates: Candidate[]", "official: Candidate | null", "color: LiturgicalColor | null",
    "colorAlt: CodeField<LiturgicalColorAlt>;", "colors: LiturgicalColor[]"]) assert.ok(resolved[1].includes(f), f);
  assert.match(types, /export type CodeField<T extends string> = T \| T\[\] \| null;/);
  assert.match(types, /export interface Observance \{[^}]*color_alt\?: CodeField<LiturgicalColorAlt>;/);
  assert.match(types, /export interface Candidate \{[^}]*observance: Observance;[^}]*status: CandidateStatus;/);
});

// ── 격자의 절기 위치 · 격자 전례일 (§5.1 · §5.5) ──

test("§5.5 격자 전례일 id · 이름 · precedence — 절기 위치에서 합성한다", () => {
  const cases = [
    ["2026-01-25", "grid:ordinary-3-sunday", "연중 3주일", 5],
    ["2026-01-26", "grid:ordinary-3-weekday-mon", "연중 3주 월요일", 8],
    ["2026-03-03", "grid:lent-2-weekday-tue", "사순 2주 화요일", 8],          // 설계서 §5.5 의 예
    ["2026-02-22", "grid:lent-1-sunday", "사순 1주일", 2],
    ["2026-03-30", "grid:lent-x-weekday-mon", "성주간 월요일", 8],             // 고유명 평일
    ["2026-02-19", "grid:lent-x-weekday-thu", "재의 수요일 후 목요일", 8],
    ["2026-04-02", "grid:lent-x-weekday-thu", "성주간 목요일", 8],             // 이동 축일 행의 이름을 빌리지 않는다
    ["2026-04-06", "grid:easter-1-weekday-mon", "부활 1주 월요일", 8],
    ["2026-04-12", "grid:easter-2-sunday", "부활 2주일", 2],
    ["2026-05-24", "grid:easter-x-sunday", "부활 주일", 2],                    // 성령강림은 주차가 없다
    ["2026-12-16", "grid:advent-3-weekday-wed", "대림 3주 수요일", 8],
    ["2026-12-19", "grid:advent-3-weekday-sat", "성탄 6일 전", 8],             // 날짜 전용 본문의 이름
    ["2026-12-20", "grid:advent-4-sunday", "대림 4주일", 2],                   // 주일은 절기 위치의 이름
    ["2027-12-26", "grid:christmas-1-sunday", "성탄 1주일", 2],                // 검토 문서 부록 B 의 예
    ["2027-01-03", "grid:christmas-2-sunday", "성탄 2주일", 2],
    ["2022-12-25", "grid:christmas-x-sunday", "성탄 주일", 2],
    ["2026-12-30", "grid:christmas-x-weekday-wed", "성탄 1주 수요일", 8],
    ["2027-01-01", "grid:christmas-x-weekday-fri", "성탄 금요일", 8],          // 날짜 전용 본문이 없는 날
    ["2027-01-02", "grid:christmas-x-weekday-sat", "성탄 1주 토요일", 8],      // 기도서 486쪽의 날짜 고정 독서(2026-11-05)
  ];
  for (const [d, id, name, prec] of cases) {
    const g = gridOf(resolve(d)).observance;
    same([g.id, g.name, g.precedence], [id, name, prec], d);
  }
  assert.strictEqual(gridOf(resolve("2026-01-25")).observance.rank, "sunday");
  assert.strictEqual(gridOf(resolve("2026-02-22")).observance.rank, "privileged_sunday");
  assert.strictEqual(gridOf(resolve("2026-01-26")).observance.rank, "feria");
  // 격자의 색은 절기 기본색이다(§6.4 — ADR-036 §8 「격자일 레코드의 color 는 절기 기본색」)
  same([gridOf(resolve("2026-01-26")).observance.color, gridOf(resolve("2026-01-26")).observance.color_alt], ["green", null]);
});

test("§5.5 날짜 전용 본문을 받는 격자 평일은 그 본문의 이름을 단다 — 12.17-12.24 「성탄 N일 전」, 성탄 평일은 주일 기준의 이름 (사용자 결정 2026-11-03, 11-05)", () => {
  const nameOn = (d) => gridOf(resolve(d)).observance.name;
  // 2026: 12.17(목)-12.19(토)는 대림 3주, 12.20은 대림 4주일, 12.21(월)-12.24(목)는 대림 4주
  same(["2026-12-17", "2026-12-18", "2026-12-19", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24"].map(nameOn),
    ["성탄 8일 전", "성탄 7일 전", "성탄 6일 전", "성탄 4일 전", "성탄 3일 전", "성탄 2일 전", "성탄 1일 전"]);
  // 날짜가 주일이면 주일 본문이므로 절기 위치의 이름이다(pitfalls §18) — 2023-12-17은 대림 3주일, 2023-12-24는 대림 4주일
  same(["2023-12-17", "2023-12-24", "2026-12-20"].map(nameOn), ["대림 3주일", "대림 4주일", "대림 4주일"]);
  // 성탄 평일 — 12.30, 12.31, 1.3-1.5. 2027-01-03은 성탄 2주일
  same(["2026-12-30", "2026-12-31", "2027-01-04", "2027-01-05", "2027-01-03"].map(nameOn),
    ["성탄 1주 수요일", "성탄 1주 목요일", "성탄 2주 월요일", "성탄 2주 화요일", "성탄 2주일"]);
  // 1.7-1.12는 주의 세례 뒤면 연중이라 본문도 이름도 받지 않는다 — 2026은 1.11이 주의 세례
  same(["2026-01-08", "2026-01-12"].map(nameOn), ["성탄 2주 목요일", "연중 1주 월요일"]);
  // 고유명 평일 표지는 달지 않는다 — 캘린더 칸은 종전대로 이름 없는 평일이다
  assert.ok(!("properWeekday" in gridOf(resolve("2026-12-17")).observance));
});

test("§5.5 성탄 평일의 제목은 주일 기준이다 — 첫 주일 전의 평일은 「성탄 후 X요일」 (사용자 결정 2026-11-05)", () => {
  const nameOn = (d) => gridOf(resolve(d)).observance.name;
  const cases = {
    // 12.25가 금요일: 첫 주일 12.27, 2주일 1.3
    "2026-12-29": "성탄 1주 화요일", "2027-01-02": "성탄 1주 토요일", "2027-01-04": "성탄 2주 월요일", "2027-01-09": "성탄 2주 토요일",
    // 12.25가 월요일: 12.29, 12.30이 첫 주일 12.31 전. 같은 금요일이 1.5에 또 와도 이름이 다르다
    "2028-12-29": "성탄 후 금요일", "2028-12-30": "성탄 후 토요일", "2028-12-31": "성탄 1주일", "2029-01-05": "성탄 1주 금요일",
    // 12.25가 화요일: 12.29만 첫 주일 12.30 전. 1.6이 주일이라 1.7-1.12는 2주(주의 세례는 1.13)
    "2029-12-29": "성탄 후 토요일", "2029-12-30": "성탄 1주일", "2029-12-31": "성탄 1주 월요일", "2030-01-07": "성탄 2주 월요일", "2030-01-12": "성탄 2주 토요일",
    // 12.25가 일요일: 12.29-12.31이 첫 주일 1.1 전이고 성탄 2주일이 없다(주의 세례는 1.8)
    "2033-12-29": "성탄 후 목요일", "2033-12-31": "성탄 후 토요일", "2034-01-01": "성탄 1주일", "2034-01-02": "성탄 1주 월요일", "2034-01-07": "성탄 1주 토요일",
  };
  same(Object.keys(cases).map(nameOn), Object.values(cases));
});

test("§5.5 고유명 평일 표지 — 해마다 여섯 날(E−45~−43 · E−6~−4)의 격자에만 properWeekday: true, 그 밖의 격자에는 키가 없다", () => {
  // 같은 절기 위치 (lent, null, weekday) 의 성 목 · 금 · 토 격자(「성주간 X요일」)와 재의 수요일 격자, 번호 있는 사순 평일에는
  // 없다 — 뷰(캘린더 칸 이름)가 절기 위치로 다시 가려내지 않고 이 표지를 읽는다(PR #348 리뷰).
  const NAMES = ["재의 수요일 후 목요일", "재의 수요일 후 금요일", "재의 수요일 후 토요일", "성주간 월요일", "성주간 화요일", "성주간 수요일"];
  for (let y = 2025; y <= 2030; y++) {
    const E = ctx.easterDate(y);
    const want = [-45, -44, -43, -6, -5, -4].map((n) => ctx.addDays(E, n));
    const marked = [];
    for (let d = `${y}-01-01`; d <= `${y}-12-31`; d = ctx.addDays(d, 1)) {
      const g = gridOf(resolve(d)).observance;
      if ("properWeekday" in g) {
        assert.strictEqual(g.properWeekday, true, d);   // 참일 때만 키를 둔다(evening과 같은 방식)
        marked.push([d, g.name]);
      }
    }
    same(marked, want.map((d, i) => [d, NAMES[i]]), String(y));
  }
  // 2026 의 표지 없는 이웃 — 절기 위치가 같거나 비슷한 날
  for (const [d, id, name] of [
    ["2026-04-02", "grid:lent-x-weekday-thu", "성주간 목요일"],     // 재의 수요일 후 목요일(2.19)과 같은 id
    ["2026-04-03", "grid:lent-x-weekday-fri", "성주간 금요일"],
    ["2026-04-04", "grid:lent-x-weekday-sat", "성주간 토요일"],
    ["2026-02-18", "grid:lent-x-weekday-wed", "사순 수요일"],       // 재의 수요일 — 대표는 이동 축일 행
    ["2026-03-03", "grid:lent-2-weekday-tue", "사순 2주 화요일"],
    ["2026-03-29", "grid:lent-x-sunday", "사순 주일"],              // 성지주일
  ]) {
    const g = gridOf(resolve(d)).observance;
    same([g.id, g.name, "properWeekday" in g], [id, name, false], d);
  }
});

test("§5.1 절기 위치와 주기 — 연중 평일의 주기는 I/II, 그 밖은 A/B/C · 주일은 weekday null", () => {
  same(plain(resolve("2026-01-26").coord), { season: "ordinary", week: 3, type: "weekday", weekday: "mon", year: "II" });
  same(plain(resolve("2026-01-25").coord), { season: "ordinary", week: 3, type: "sunday", weekday: null, year: "A" });
  assert.strictEqual(resolve("2026-03-03").coord.year, "A");     // 절기 평일 — 주일 주기
  assert.strictEqual(resolve("2026-11-29").coord.year, "B");     // 대림 전환
  assert.strictEqual(resolve("bad"), null);
  assert.strictEqual(resolve("2026-02-30"), null);
});

// ── 5.8 폴백 · 조인 · 본문 (§5.3 · §5.4 · §5.6) ──

test("C-5.3-1 구체성 점수 — 단일 2 > 배열 1 > null 0 · 불일치 탈락 · 한 원소 배열 · season/week/type 정확 일치", () => {
  const req = { weekday: "mon", abc: "A", i2: "II" };
  const s = (rec, rq = req) => ctx.matchScore(rec, rq);
  assert.strictEqual(s({ weekday: "mon", year: "II" }), 4);
  assert.strictEqual(s({ weekday: ["mon"], year: null }), 1);            // 한 원소 배열은 배열이다(문자열 분기로 읽지 않는다)
  assert.strictEqual(s({ weekday: ["mon", "tue"], year: "II" }), 3);
  assert.strictEqual(s({ weekday: null, year: null }), 0);
  assert.strictEqual(s({ weekday: "tue", year: null }), -1);
  assert.strictEqual(s({ weekday: ["tue", "wed"], year: null }), -1);
  assert.strictEqual(s({ weekday: null, year: "I" }), -1);
  // A/B/C 와 I/II 는 다른 축이다 — 연중 평일에도 A/B/C 레코드는 주일 주기로 갈린다
  assert.strictEqual(s({ weekday: null, year: "A" }), 2);
  assert.strictEqual(s({ weekday: null, year: ["A", "C"] }), 1);
  assert.strictEqual(s({ weekday: null, year: "B" }), -1);
  assert.strictEqual(s({ year: "I" }, { weekday: null, abc: "C", i2: null }), -1);   // 절기 평일엔 I/II 가 없다
  const axes = { season: "ordinary", week: 3, type: "weekday" };
  assert.strictEqual(s({ season: "ordinary", week: 3, type: "weekday", weekday: null }, { ...req, axes }), 0);
  assert.strictEqual(s({ season: "ordinary", week: 4, type: "weekday", weekday: null }, { ...req, axes }), -1);
  assert.strictEqual(s({ season: "lent", week: 3, type: "weekday", weekday: null }, { ...req, axes }), -1);
  assert.strictEqual(s({ season: "ordinary", week: 3, type: "sunday", weekday: null }, { ...req, axes }), -1);
  // 실제 조회: 연중 3주 월요일 — 짝수해는 ["mon"]·II(점수 3)가 null(0)보다 앞서고, 홀수해 · 화요일은 null 이 남는다
  same(collectsFor(resolve("2026-01-26"), "grid:ordinary-3-weekday-mon").map((c) => c.id), [5]);
  same(collectsFor(resolve("2027-01-25"), "grid:ordinary-3-weekday-mon").map((c) => c.id), [4]);
  same(collectsFor(resolve("2026-01-27"), "grid:ordinary-3-weekday-tue").map((c) => c.id), [4]);
  // 사순3주 year ["A","C"] vs "B"
  same(collectsFor(resolve("2026-03-08"), "grid:lent-3-sunday").map((c) => c.id), [2]);
  same(collectsFor(resolve("2027-02-28"), "grid:lent-3-sunday").map((c) => c.id), [3]);
});

test("C-5.3-2 최고점 층 전체 보존 · collect_no / (트랙, 세트) 그룹 · id 정렬은 타입별(수 vs 사전)", () => {
  // 대체 본기도 두 건(collect_no 2 → 1 순으로 표에 있다)이 함께 남고 collect_no 순이다
  const r = resolve("2030-01-08");
  same(collectsFor(r, gridOf(r).observance.id).map((c) => [c.id, c.collect_no]), [[9, 1], [10, 2]]);
  // 트랙 1 · 2 가 다 남고 트랙 순이다
  same(readingIds(resolve("2026-01-25"), gridOf(resolve("2026-01-25"))), ["ordinary-3-sun-A-t1", "ordinary-3-sun-A-t2"]);
  // 세트 1 · 2 — 표 순서를 뒤집어도 같다
  const rev = ctx.buildLectionaryIndex({ ...LEC_TABLES, readings: { entries: [...LEC_TABLES.readings.entries].reverse() } });
  const paulDay = resolve("2026-01-26");
  const paulAt = { observance: CAL.sanctoralByDate.get("01.25")[0], status: "proper" };
  const rp = resolve("2026-01-25");
  same(ctx.findReadingsIn(rev, CAL, rp, paulAt).map((g) => g.id), ["d0125-paul-s1", "d0125-paul-s2"]);
  assert.ok(paulDay);
  // 정수 id 는 수치순(2 < 10), 문자열 id 는 사전순("a-10" < "a-2") — 섞지 않는다
  same([10, 2, 1].sort(ctx.compareIds), [1, 2, 10]);
  same(["a-2", "a-10", "a-1"].sort(ctx.compareIds), ["a-1", "a-10", "a-2"]);
});

test("C-5.3-4 이름 · 날짜가 있는 레코드는 폴백 해석 없음 — 성 토요일 독서가 성주간 평일에 퍼지지 않는다", () => {
  const holyMon = resolve("2026-03-30");
  same(readingIds(holyMon, gridOf(holyMon)), ["holy-mon"]);     // 고유명 평일은 이름으로
  for (const d of ["2026-03-31", "2026-04-01", "2026-02-20", "2026-02-18"]) {     // 성주간 화 · 수, 재의 수요일 후 금, 재의 수요일
    const r = resolve(d);
    same(readingIds(r, gridOf(r)), [], d);
  }
  const ashThu = resolve("2026-02-19");
  same(readingIds(ashThu, gridOf(ashThu)), ["ash-thu"]);
  // 성 토요일 본문은 자기 이동 축일 행으로만 — 세트 둘
  const holySat = resolve("2026-04-04");
  same(readingIds(holySat, cand(holySat, "t-holy-sat")), ["holy-sat-s1", "holy-sat-s2"]);
  same(readingIds(holySat, gridOf(holySat)), []);
  // 부활밤은 주기로 갈린다(2026 = 가해)
  same(readingIds(holySat, cand(holySat, "t-부활밤")), ["vigil-A"]);
});

test("C-5.4-1 date + lunar 1:N 인덱스 — 음력 전례일은 음력 키로, 한 날짜의 두 행은 둘 다 후보", () => {
  const r = resolve("2026-02-17");
  same(readingIds(r, cand(r, "lunar11-seol")), ["lunar-seol"]);
  same(readingIds(r, cand(r, "d0217-feast")), ["d0217-feast"]);
  const samil = resolve("2026-03-01");
  // 한 날짜의 두 행은 둘 다 후보 — prec 7로 같으면 고유 본기도가 있는 삼일절이 먼저다(→ R-6.1-prec7-tie-pairs)
  same(samil.candidates.map((c) => c.observance.id), ["d0301-samil", "d0301-david", "grid:lent-2-sunday"]);
  // 표기 정규화(§5.2) — "2-14" 도 02.14 로 오른다, 없는 날 · 깨진 행은 건너뛴다
  assert.ok(cand(resolve("2026-02-14"), "d0214-cyril"));
  assert.ok(!CAL.sanctoralByDate.has("02.30"));
  assert.strictEqual(ctx.normMonthDay("2-14"), "02.14");
  assert.strictEqual(ctx.normMonthDay("02-29"), "02.29");
  assert.strictEqual(ctx.normMonthDay("13.01"), null);
  assert.strictEqual(ctx.normMonthDay("2026-02-14"), null);
  assert.ok(!LEC.readings.byDate.has("13.40") && !LEC.readings.named.some((r) => r.id === "bad-date"));
});

test("C-5.4-3 사계재 — 이름 부분문자열 + 요일 조인 · 금요일 두 건 보존 · 다른 계절과 섞이지 않는다", () => {
  const wed = resolve("2026-05-27");
  same(readingIds(wed, cand(wed, "t-ember-summer")), ["ember-summer-wed"]);
  const fri = resolve("2026-05-29");
  same(readingIds(fri, cand(fri, "t-ember-summer")), ["ember-summer-fri-1", "ember-summer-fri-2"]);
  same(collectsFor(fri, "t-ember-summer").map((c) => c.id), [22, 23]);
  const sat = resolve("2026-05-30");
  same(readingIds(sat, cand(sat, "t-ember-summer")), []);   // 합성 표에 토요일 레코드가 없다
});

test("C-5.4-4 좁히기 규칙 ① — 날짜 전용 본문은 그날 절기와 맞을 때만 · 주일은 날짜 전용 평일 본문을 받지 않는다", () => {
  // 세례 1/7(2024) — 1/8 은 곧장 연중 1주 평일, 성탄주간 레코드를 버린다
  const after = resolve("2024-01-08");
  assert.strictEqual(after.coord.season, "ordinary");
  same(readingIds(after, gridOf(after)), ["ordinary-1-mon-II"]);
  // 세례 1/13(2030) — 1/8 은 성탄절기라 날짜 전용 본문
  const before = resolve("2030-01-08");
  assert.strictEqual(before.coord.season, "christmas");
  same(readingIds(before, gridOf(before)), ["d0108-xmas-week"]);
  // 2026-12-20 대림 4주일 — 「성탄 5일 전」(평일)이 아니라 주일 격자
  const adv4 = resolve("2026-12-20");
  same(readingIds(adv4, gridOf(adv4)), ["advent-4-sun-B"]);
});

test("§5.6 격자 경로는 단계마다 점수를 매긴 뒤 넘어간다 — 주기 한정 본문이 다른 해의 다음 단계를 막지 않는다", () => {
  // 앞 단계에 행이 **있어도** 요일 · 주기가 맞지 않아 최고점 층이 비면 다음 단계로 간다(2026-10-10 리뷰).
  const lix = ctx.buildLectionaryIndex({ ...LEC_TABLES, readings: { entries: [
    REC("d1218-A-only", { kind: "sanctoral", season: "advent", type: "weekday", date: "12.18", name: "성탄 7일 전", year: "A" }),
    REC("advent-3-fri", { season: "advent", week: 3, type: "weekday", weekday: "fri" }),
    REC("advent-3-thu", { season: "advent", week: 3, type: "weekday", weekday: "thu" }),
    REC("holy-mon-A-only", { season: "lent", type: "weekday", weekday: "mon", name: "성주간 월요일", year: "A" }),
    REC("lent-x-weekday", { season: "lent", type: "weekday" }),
  ] } });
  const ids = (d) => { const r = resolve(d); return ctx.findReadingsIn(lix, CAL, r, gridOf(r)).map((g) => g.id); };
  same(ids("2025-12-18"), ["d1218-A-only"]);   // 가해 — ① 날짜 전용 본문이 앞선다
  same(ids("2026-12-18"), ["advent-3-fri"]);   // 나해 — ① 의 층이 비어 ③ 절기 위치로
  same(ids("2026-03-30"), ["holy-mon-A-only"]); // 가해 — ② 고유명 평일
  same(ids("2027-03-22"), ["lent-x-weekday"]);  // 나해 — ② 의 층이 비어 ③ 절기 위치로
});

test("C-5.6-6 날짜 선택 순서 — grid: 는 resolved.date, 그 밖은 전례일 자신의 date (키의 존재가 아니라 출처)", () => {
  // 격자 전례일도 표시용 name 을 가진다 — 그래도 날짜 전용 본문을 resolved.date 로 찾는다
  const r = resolve("2026-12-19");
  const g = gridOf(r);
  assert.strictEqual(g.observance.id, "grid:advent-3-weekday-sat");
  assert.ok(g.observance.name);
  same(readingIds(r, g), ["d1219-o"]);
  // 옮겨 온 축일(transferred_in)은 **기원** 날짜로 — 목적지 12.01 에는 안드레아 본문이 없다
  const dest = resolve("2025-12-01");
  const andrew = { observance: CAL.sanctoralByDate.get("11.30")[0], status: "transferred_in", from: "2025-11-30", displacedBy: "t-advent1" };
  same(readingIds(dest, andrew), ["d1130-andrew"]);
  assert.ok(!LEC.readings.byDate.has("12.01"));
});

test("C-5.6-1 트랙과 세트는 다르다 — 트랙 순(없음 → 1 → 2) · 세트 순, 「2」를 트랙으로 읽지 않는다", () => {
  const holySat = resolve("2026-04-04");
  const groups = ctx.findReadingsIn(LEC, CAL, holySat, cand(holySat, "t-holy-sat"));
  same(groups.map((x) => [x.reading_track, x.set_no, x.set_total]), [[null, 1, 2], [null, 2, 2]]);
  const sun = ctx.findReadingsIn(LEC, CAL, resolve("2026-01-25"), gridOf(resolve("2026-01-25")));
  same(sun.map((x) => [x.reading_track, x.set_no]), [[1, 1], [2, 1]]);
  assert.ok(sun.every((x) => x.common === null));
});

test("C-5.6-2 슬롯은 이름으로 — 엔진은 슬롯 객체를 위치로 다시 매기지 않고 그대로 넘긴다", () => {
  const odd = REC("odd", { kind: "sanctoral", type: "feast", date: "06.24", name: "성 세례요한 탄생 축일",
    readings: [slot("gospel", "o"), slot("first", "o")] });   // 순서가 뒤집히고 둘째 독서 · 시편이 없다
  const lix = ctx.buildLectionaryIndex({ ...LEC_TABLES, readings: { entries: [odd] } });
  const r = resolve("2026-06-24");
  const [grp] = ctx.findReadingsIn(lix, CAL, r, cand(r, "d0624-baptist"));
  assert.strictEqual(grp.readings, odd.readings);
  same(grp.readings.map((s) => s.slot), ["gospel", "first"]);
});

test("C-5.6-4 성인 공통 독서 폴백 — 트리거는 「좁힌 고유 독서 0건」, 날짜 인덱스가 비었는가가 아니다", () => {
  // 양성: 사베리오(has_proper 참 · 독서 0) — 세 세트 전부, 인쇄 순, 그룹 형태 동형
  const xav = resolve("2026-12-03");
  const groups = ctx.findReadingsIn(LEC, CAL, xav, cand(xav, "d1203-xavier"));
  same(groups.map((x) => x.id), ["common:missionary-s1", "common:missionary-s2", "common:missionary-s3"]);
  same(plain(groups[0]), {
    id: "common:missionary-s1", title: "선교사", reading_track: null, set_no: 1, set_total: 3, set_note: null,
    readings: plain(LEC_TABLES.commons.classes.missionary.readings[0].slots), common: "missionary",
  });
  // 양성: 날짜에 **남의 본문**이 있어도 — 루시안(01.08 성탄주간) · 실베스터 · 위클리프(12.31 성탄주간) · 데이빗(03.01 삼일절)
  const at = (d, id) => { const r = resolve(d); return readingIds(r, cand(r, id)); };
  same(at("2030-01-08", "d0108-lucian"), ["common:martyr-s1", "common:martyr-s2"]);   // 세트 순(표는 2, 1)
  same(at("2026-12-31", "d1231-sylvester"), ["common:pastor-s1"]);
  same(at("2026-12-31", "d1231-wycliffe"), ["common:teacher-s1"]);
  same(at("2026-03-01", "d0301-david"), ["common:pastor-s1"]);
  // 음성: 행이 하나뿐인 날짜는 이름을 묻지 않는다 — 06.24 띄어쓰기 어긋남이 공통으로 빠지지 않는다
  same(at("2026-06-24", "d0624-baptist"), ["d0624-baptist"]);
  // 음성: 기념일은 빈 배열(분류가 있어도) · anniversary 는 세트가 0 이라 빈 배열 · 공통이 없는 분류(apostle)도 빈 배열
  same(at("2026-05-03", "d0503-memorial"), []);
  same(at("2026-06-07", "d0607-anniv"), []);
  const noCommon = { observance: SAN("x-apostle", "06.08", "합성 사도", { sanctoral_class: "apostle" }), status: "proper" };
  same(ctx.findReadingsIn(LEC, CAL, resolve("2026-06-08"), noCommon), []);
  // 배타: 고유가 하나라도 있으면 공통을 섞지 않는다 — 세례 요한은 공통(saint)이 있는 분류다
  const bap = resolve("2026-06-24");
  assert.ok(LEC_TABLES.commons.classes.saint.readings.length > 0);
  assert.ok(ctx.findReadingsIn(LEC, CAL, bap, cand(bap, "d0624-baptist")).every((x) => x.common === null));
  // status 무관: 고유 독서 없는 순교자를 옮겨 온 후보도 공통을 쓴다
  const moved = { observance: CAL.sanctoralByDate.get("06.11")[0], status: "transferred_in", from: "2026-06-11", displacedBy: "x" };
  same(ctx.findReadingsIn(LEC, CAL, resolve("2026-06-12"), moved).map((x) => x.common), ["martyr", "martyr"]);
  // 프로토타입 키를 분류로 읽지 않는다
  const proto = { observance: SAN("x-proto", "06.13", "합성", { sanctoral_class: "constructor" }), status: "proper" };
  same(ctx.findReadingsIn(LEC, CAL, resolve("2026-06-13"), proto), []);
});

test("C-5.6-3 findCollects — 전례일별 원소 · candidates 순 · 대체안은 collect_no 순 · 기념일은 빈 collects · 송영 코드", () => {
  const r = resolve("2026-01-01");
  const out = ctx.findCollectsIn(LEC, CAL, r);
  // 원소마다 candidate 연결 — 평면 배열이 아니다
  same(out.map((e) => e.candidate), r.candidates);
  same(out.map((e) => e.collects.map((c) => c.id)), [[21], [], []]);   // 거룩한 이름 · 세계평화(기념일) · 격자
  assert.strictEqual(collectsFor(resolve("2026-03-01"), "d0301-samil")[0].ending, "C");
  // 공통 본기도 — {name} 치환, 이름 배열은 「A와 B」(받침이면 「과」), common_names가 없으면 괄호 설명을 뗀다.
  // 이름 뒤 「을(를)」은 끝 글자 받침에 맞춰 하나로 고른다(사용자 결정 2026-11-03)
  const name = (d, id) => collectsFor(resolve(d), id)[0];
  same(plain(name("2026-07-26", "d0726-anna")),
    { id: "common:saint-c1", title: "성인", collect_no: 1, collect_total: 1, text: "안나와 요아킴의 모범을", ending: "A", common: "saint",
      template: "{name}의 모범을", names: ["안나", "요아킴"] });   // 원문과 이름 — 같은 유형의 성인을 모을 때 쓴다(2026-11-03)
  assert.strictEqual(name("2026-02-14", "d0214-cyril").text, "키릴과 메토디우스를 세우시어");
  assert.strictEqual(name("2026-12-31", "d1231-wycliffe").text, "위클리프를 통해");
  assert.strictEqual(ctx.fillCommonName("주님의 종 {name}을(를) 세우시어", "바실"), "주님의 종 바실을 세우시어");   // 받침 있음
  assert.strictEqual(ctx.fillCommonName("{name}교구(관구)를 위해 {name}에게", "서울"), "서울교구(관구)를 위해 서울에게");
  assert.strictEqual(name("2026-12-31", "d1231-sylvester").text, "주님의 종 실베스터에게");
  // 본기도 트리거는 has_proper — 사베리오(참)는 고유 본기도, 독서만 공통
  same(collectsFor(resolve("2026-12-03"), "d1203-xavier").map((c) => [c.id, c.common]), [[24, null]]);
  assert.strictEqual(ctx.displayNameOf({ name: "가", common_names: ["가", "나", "다"] }), "가, 나와 다");
  assert.strictEqual(ctx.joinNames(["발렌틴", "키릴", "메토디우스"]), "발렌틴, 키릴과 메토디우스");
});

test("미결12 잠정 — 1:N 좁히기: 12.25 세 갈래 · 09.29 합성 레코드는 둘 다 · 12.31 성탄주간은 성인 것이 아니다", () => {
  // C-5.6-5(🔴)는 미결12 가 닫힐 때까지 열려 있다 — 이 테스트는 잠정 구현이 그 항목을 지키는지 본다
  const xmas = resolve("2026-12-25");
  // 성탄 밤도 12.25 그날의 후보다(ADR-083 §1). 세 본문이 저마다 제 것으로 좁혀진다
  for (const id of ["d1225-day", "d1225-dawn", "d1225-성탄-밤"]) same(readingIds(xmas, cand(xmas, id)), [id]);
  const mich = resolve("2026-09-29");
  same(readingIds(mich, cand(mich, "d0929-michael")), ["d0929-joint"]);   // 좁히기 실패 → 남은 것 전부
  same(readingIds(mich, cand(mich, "d0929-founding")), ["d0929-joint"]);
  const eve = resolve("2026-12-31");
  same(readingIds(eve, gridOf(eve)), ["d1231-xmas-week"]);              // 성탄주간은 격자 후보의 것
  // 01.01 — 기념일(세계평화)은 같은 날짜의 거룩한 이름 예수 본문을 받지 않는다
  const ny = resolve("2026-01-01");
  same(readingIds(ny, cand(ny, "d0101-name")), ["d0101-name"]);
  same(readingIds(ny, cand(ny, "d0101-peace")), []);
});

test("C-2-1 기념일은 독서 · 본기도 빈 결과 — 날짜에 남의 본문이 있어도, 분류가 있어도 공통을 쓰지 않는다", () => {
  const r = resolve("2026-05-03");   // 합성 기념일(martyr 분류) 하나뿐인 날짜에 「남의 축일」 본문이 있다
  const c = cand(r, "d0503-memorial");
  same(ctx.findReadingsIn(LEC, CAL, r, c), []);
  same(collectsFor(r, "d0503-memorial"), []);
});

test("§2 표 누락은 빈 결과로 처리한다 — 래퍼 · 배열 · 행 모양이 틀려도 throw 하지 않는다", () => {
  for (const bad of [null, {}, { entries: 5 }, { entries: [null, 3, "x"] }]) {
    const cal = ctx.buildCalendarIndex({ sanctoral: bad, temporal: bad, periods: bad, ordinalWeeks: bad, kasi: bad });
    const r = ctx.resolveDateIn(cal, "2026-06-10", ctx.EMPTY_PASS());
    same(r.candidates.map((x) => x.observance.id), ["grid:ordinary-x-weekday-wed"], JSON.stringify(bad));
    const lix = ctx.buildLectionaryIndex({ readings: bad, collects: bad, commons: bad });
    same(ctx.findReadingsIn(lix, cal, r, r.candidates[0]), []);
    same(plain(ctx.findCollectsIn(lix, cal, r)).map((e) => e.collects), [[]]);
  }
  same(ctx.buildCalendarIndex(null).temporal, []);
  same(ctx.findReadingsIn(LEC, CAL, resolve("2026-06-10"), null), []);
  same(ctx.findCollectsIn(LEC, CAL, null), []);
  // rule: null 인 이동 축일 행은 후보에 오르지 않는다(C-4.3-5 와 같은 규칙)
  assert.ok(!CAL.temporal.every((t) => t.rule) && [...ctx.movableOf(CAL, 2026).values()].flat().every((t) => t.rule));
});

// ── 5.10 우선순위 · 5.13 전례색 · 재일 — B1 (§6.1 · §6.3 · §6.4) ──
// 지정 전례일 · 재분류 · 색은 옮김 계산과 무관하게 그날의 후보로 정해진다 — 빈 계산 결과(또는 손으로 채운 계산 결과)로 본다.
// 실제 연도의 기대값은 픽스처(winners.cases.json)가 기준이라 실데이터 파일이 소비한다(설계서 §7).

const B1_TABLES = {
  sanctoral: { _meta: {}, entries: [
    // 우선순위는 precedence 로만 — 같은 major_feast 가 3 · 6 으로 갈린다(C-6.1-1)
    SAN("d0607-b-sunday", "06.07", "합성 B 주일", { rank: "major_feast", precedence: 6, priority_group: "B" }),
    SAN("d0628-a-sunday", "06.28", "합성 A 주일", { rank: "major_feast", precedence: 3, priority_group: "A" }),
    // A 특례(outranks_sunday) 1.5 는 절기 주일(2)보다 앞서고, 특례 없는 A(3)는 후순위다(C-6.1-2)
    SAN("d0101-name", "01.01", "합성 거룩한 이름", { rank: "major_feast", precedence: 3, priority_group: "A", outranks_sunday: true }),
    SAN("d1210-a", "12.10", "합성 A 대림", { rank: "major_feast", precedence: 3, priority_group: "A" }),
    // A > C > B — 고정일끼리는 동시 봉헌이라 후순위인 쪽도 proper(C-6.1-5)
    SAN("d0612-a", "06.12", "합성 A", { rank: "major_feast", precedence: 3, priority_group: "A" }),
    SAN("d0612-c", "06.12", "합성 C", { rank: "major_feast", precedence: 4, priority_group: "C" }),
    SAN("d0612-b", "06.12", "합성 B", { rank: "major_feast", precedence: 6, priority_group: "B" }),
    // prec 7 축일 — 주일에 생략 · 옮길 수 있는 축일 셋과 같은 종류는 생략하지 않는다 · 동시 봉헌 · 보호 기간(C-6.1-6)
    SAN("d0614-minor", "06.14", "합성 축일"),
    SAN("d0621-movable", "06.21", "합성 옮길 수 있는 축일", { transferable: true, transfer_to: "next_day" }),
    SAN("d0815-a", "08.15", "합성 성모안식", { rank: "major_feast", precedence: 3, priority_group: "A" }),
    SAN("d0815-minor", "08.15", "합성 광복절"),
    SAN("d0329-minor", "03.29", "합성 성지주일 축일"),
    SAN("d0330-minor", "03.30", "합성 성주간 축일"),
    SAN("d0402-minor", "04.02", "합성 성 목요일 축일"),
    SAN("d0408-minor", "04.08", "합성 부활 8일 순교 축일", { color: "red" }),
    // prec 7로 같다 — 고유 본기도가 있는 쪽 먼저, 같으면 id(C-6.1-9)
    SAN("d0301-samil", "03.01", "삼일절", { has_proper: true, color: "red" }),
    SAN("d0301-david", "03.01", "데이빗", { has_proper: false }),
    SAN("d0214-valentine", "02.14", "발렌틴", { has_proper: false, color: "red" }),
    SAN("d0214-cyril", "02.14", "키릴과 메토디우스", { has_proper: false }),
    // 색 — 지정 전례일이 덮고(순교자 홍 · 성모 청 대체색), 성주간 · 부활 8일에서는 덮지 못한다(C-6.4-2)
    SAN("d0617-martyr", "06.17", "합성 순교자", { color: "red" }),
    SAN("d0616-mary", "06.16", "합성 성모 축일", { rank: "major_feast", precedence: 3, color_alt: "blue" }),
    SAN("d0331-fixed", "03.31", "합성 고정 축일", { rank: "major_feast", precedence: 3, color_alt: "blue" }),
    SAN("d0409-red", "04.09", "합성 사도", { rank: "major_feast", precedence: 6, color: "red" }),
    // 사계재 날 축일이 지정 전례일이면 병기(C-6.4-3)
    SAN("d0529-feast", "05.29", "합성 니니안"),
    // 월별 축일 표의 기념일 — 이름 줄
    SAN("d0611-memorial", "06.11", "합성 기념일", { rank: "commemoration", has_proper: false, color: null }),
    // 우선순위가 같으면 규칙일이 남는다(→ R-6.2-rule-day-stays — 옮기는 것은 옮김 계산의 몫이고 여기서는 지정 전례일만)
    SAN("d0531-visitation", "05.31", "합성 성모 방문", { rank: "major_feast", precedence: 3, transferable: true, transfer_to: "next_day" }),
    SAN("lunar11-seol", null, "설날", { lunar: "1-1", rank: "regional_festival", precedence: 0 }),
  ] },
  temporal: { _meta: {}, entries: [
    TMP("t-ash", "재의 수요일", { kind: "easter_offset", days: -46 }, { season: "lent", type: "fast", color: "violet" }),
    TMP("t-maundy", "성 목요일", { kind: "easter_offset", days: -3 }, { season: "lent", type: "feast", color: "red" }),
    TMP("t-good-friday", "성 금요일", { kind: "easter_offset", days: -2 }, { season: "lent", type: "fast", color: "red" }),
    TMP("t-holy-sat", "성 토요일", { kind: "easter_offset", days: -1 }, { season: "lent", type: "weekday", color: "red" }),   // 실데이터처럼 prec 1 · 평일 성격(data#32)
    TMP("t-부활밤", "부활밤", { kind: "easter_offset", days: -1 }, { season: "easter", type: "feast" }),
    TMP("t-pentecost", "성령강림대축일", { kind: "easter_offset", days: 49 }, { season: "easter", type: "feast", color: "red" }),
    TMP("t-corpus", "그리스도의 성체일", { kind: "easter_offset", days: 60 },
      { season: "ordinary", type: "feast", rank: "major_feast", precedence: 3, priority_group: "A", transferable: true, transfer_to: "next_day" }),
    TMP("t-kingship", "왕이신 그리스도 주일", { kind: "advent1_offset", days: -7 },
      { season: "ordinary", week: 34, type: "sunday", rank: "major_feast", precedence: 3, priority_group: "A" }),
    // 주일로 정의된 C 그룹. 실데이터에는 없다(추수감사주일은 2026-10-25부터 등급이 없다, data#45). 데이터 파서가
    // 이런 행에 commemorate_only를 주므로 그 경로를 합성 행으로 본다.
    TMP("t-c-sunday", "주일로 정의된 C 그룹", { kind: "nth_sunday", month: 11, nth: 3 },
      { season: "ordinary", type: "feast", rank: "major_feast", precedence: 4, priority_group: "C", transferable: true,
        transfer_to: "commemorate_only", color: null }),
    TMP("t-family", "가정주일", { kind: "nth_sunday", month: 5, nth: 2 }, { coord_name: null, type: "sunday", rank: null, precedence: null, color: null }),
    // 이동 축일 표의 기념일 — 평일에 떨어지는 합성 행(E+17 = 부활 3주 수요일, 보호 기간 밖). 지정 자격 판별을
    // kind(월별 축일 행)로 좁히면 7 이 격자 평일 8 보다 앞서 실패한다(설계서 §7 B1 항목 · C-6.1-12 — #340)
    TMP("t-memorial", "합성 temporal 기념일", { kind: "easter_offset", days: 17 },
      { coord_name: null, season: "easter", type: "feast", rank: "commemoration", precedence: 7, color: null }),
    TMP("t-ember-summer", "하계재", { kind: "ember_wfs", anchor: { kind: "easter_offset", days: 49 } },
      { coord_name: null, type: "fast", rank: "feria", precedence: 8, color: "violet", penitential: true }),
    TMP("t-ember-winter", "동계재", { kind: "ember_wfs", anchor: { kind: "date", month: 12, day: 13 } },
      { coord_name: null, type: "fast", rank: "feria", precedence: 8, color: "violet", penitential: true }),
  ] },
  periods: { _meta: {}, entries: [] },
  ordinalWeeks: { _meta: {}, weeks: [] },
  // 설 — 2032 는 재의 수요일(02-11), 2027 은 연중 주일(02-07), 2026 은 평일(02-17)
  kasi: { _meta: {}, years: { "2026": { "1-1": "02-17" }, "2027": { "1-1": "02-07" }, "2032": { "1-1": "02-11" } } },
};
const B1_CAL = ctx.buildCalendarIndex(B1_TABLES);
const rb = (d, pass = ctx.EMPTY_PASS()) => ctx.resolveDateIn(B1_CAL, d, pass);
/** [status, displacedBy] — displacedBy 가 없으면 null(필드가 없어야 한다). */
const fate = (r, id) => {
  const c = cand(r, id);
  assert.ok(c, `${r.date} 후보 ${id}`);
  return [c.status, "displacedBy" in c ? c.displacedBy : null];
};
const officialId = (r) => (r.official ? r.official.observance.id : null);

test("§5.5 고유명 평일 표지는 엔진이 합성한 격자에만 — 같은 절기 위치에 대표로 서는 이동 축일 행(재의 수요일 · 성 목 · 금 · 토)에는 없다", () => {
  for (const [d, id] of [["2026-02-18", "t-ash"], ["2026-04-02", "t-maundy"], ["2026-04-03", "t-good-friday"], ["2026-04-04", "t-holy-sat"]]) {
    const r = rb(d);
    assert.strictEqual(officialId(r), id, d);
    for (const c of r.candidates) assert.ok(!("properWeekday" in c.observance), `${d} ${c.observance.id}`);
  }
  // 고유명 평일 — 그날의 대표는 표지 단 격자다(캘린더 칸이 이 이름을 단다)
  for (const d of ["2026-02-19", "2026-03-30"]) {
    const r = rb(d);
    assert.ok(officialId(r).startsWith("grid:"), d);
    assert.strictEqual(r.official.observance.properWeekday, true, d);
  }
});

test("C-6.1-1 유효 precedence — 비교는 precedence 로만(rank 아님) · null 은 최하위 · 지향 · 이름 줄 9 · A 특례 1.5", () => {
  const ep = (o) => ctx.effectivePrecedence({ id: "x", kind: "sanctoral", name: "x", color: null, ...o });
  same([ep({ rank: "major_feast", precedence: 3 }), ep({ rank: "major_feast", precedence: 6 })], [3, 6]);
  assert.strictEqual(ep({ rank: null, precedence: null }), Infinity);
  assert.strictEqual(ep({ rank: "commemoration", precedence: 7 }), 9);
  assert.strictEqual(ep({ rank: "feria", precedence: 8, rule: { kind: "ember_wfs" } }), 9);
  assert.strictEqual(ep({ rank: "major_feast", precedence: 3, outranks_sunday: true }), 1.5);
  // 같은 rank(major_feast)가 연중 주일(5)에 대해 갈린다 — A(3)는 선순위이고 B(6)는 후순위다
  same(officialId(rb("2026-06-28")), "d0628-a-sunday");
  same(officialId(rb("2026-06-07")), "grid:ordinary-x-sunday");
  same(fate(rb("2026-06-07"), "d0607-b-sunday"), ["proper", null]);   // 옮기는 것은 옮김 계산의 몫(§6.5)
});

test("C-6.1-2 A 특례 1.5 — 절기 주일(2)보다도 선순위다, 특례 없는 A(3)는 절기 주일보다 후순위다", () => {
  const name = rb("2034-01-01");   // 성탄 1주일(prec 2)
  same(officialId(name), "d0101-name");
  same(gridOf(name).observance.id, "grid:christmas-1-sunday");
  const plainA = rb("2028-12-10");  // 대림 2주일(prec 2)
  same(officialId(plainA), "grid:advent-2-sunday");
  same(fate(plainA, "d1210-a"), ["proper", null]);
});

test("C-6.1-3 명절 > 대재일 — 2032-02-11 설이 지정 전례일, 재의 수요일은 proper 로 남고(데이터 transferable: false — 미결13) 그날은 대재일", () => {
  const r = rb("2032-02-11");
  same(officialId(r), "lunar11-seol");
  same(fate(r, "t-ash"), ["proper", null]);
  same([r.color, ctx.fastOf(r)], ["white", "major"]);
});

test("C-6.1-4 명절 ∧ 연중 주일 — 명절이 지정 전례일이고 주일 격자는 proper로 남는다(밀린 독서 보존, ADR-036 §7 규칙 5, 사용자 결정 2026-11-15)", () => {
  const r = rb("2027-02-07");
  same(officialId(r), "lunar11-seol");
  same(gridOf(r).status, "proper");
  same(r.candidates.map((c) => c.observance.id), ["lunar11-seol", "grid:ordinary-x-sunday"]);
});

test("C-6.1-5 A > C > B (잠정 — ADR-036 §6) · 고정일끼리는 동시 봉헌이라 후순위인 쪽도 proper", () => {
  const r = rb("2026-06-12");
  same(officialId(r), "d0612-a");
  same(r.candidates.map((c) => `${c.observance.id}:${c.status}`),
    ["d0612-a:proper", "d0612-c:proper", "d0612-b:proper", "grid:ordinary-x-weekday-fri:proper"]);
  assert.ok(r.candidates.every((c) => !("displacedBy" in c)));
  // 9.29 — 미카엘(3)이 설립 기념일(4)보다 앞서고 설립 기념일은 proper(미결18)
  const m = resolve("2026-09-29");
  same(officialId(m), "d0929-michael");
  same(fate(m, "d0929-founding"), ["proper", null]);
});

test("C-6.1-6 prec 7 축일은 그날 기념 — 가변인 상위에 밀리면 commemorated(departures 와 무관) · 고정일 상위에는 동시 봉헌", () => {
  // 주일에 밀린다 — 격자 주일이 displacedBy
  const sun = rb("2026-06-14");
  same(officialId(sun), "grid:ordinary-x-sunday");
  same(fate(sun, "d0614-minor"), ["commemorated", "grid:ordinary-x-sunday"]);
  same(sun.color, "green");   // commemorated 후보는 색에 기여하지 않는다
  // 평일에서는 축일(7)이 격자 평일(8)보다 선순위다
  same(officialId(rb("2027-06-14")), "d0614-minor");
  // 옮길 수 있는 축일 셋과 같은 종류(transferable)는 생략하지 않는다 — 옮기는 것은 옮김 계산(§6.5)
  same(fate(rb("2026-06-21"), "d0621-movable"), ["proper", null]);
  // 고정일 상위(8.15 성모안식)에는 밀린 것이 아니다 — 평일에는 proper, 주일에는 주일 격자에 밀린다
  same(fate(rb("2026-08-15"), "d0815-minor"), ["proper", null]);
  same(officialId(rb("2026-08-15")), "d0815-a");
  const sun815 = rb("2027-08-15");
  same(officialId(sun815), "d0815-a");
  same(fate(sun815, "d0815-minor"), ["commemorated", "grid:ordinary-x-sunday"]);
  same(gridOf(sun815).status, "proper");
  // 옮겨 온 축일에 밀린다 — 같은 날 옮겨 온 축일(prec 6)이 displacedBy(12.7 암브로스와 같은 경우)
  const andrew = CAL.sanctoralByDate.get("11.30")[0];
  const pass = ctx.EMPTY_PASS();
  pass.arrivals.set("2026-06-17", [{ observance: andrew, status: "transferred_in", from: "2026-06-16", displacedBy: "x" }]);
  const arr = rb("2026-06-17", pass);
  same(officialId(arr), "d1130-andrew");
  same(fate(arr, "d0617-martyr"), ["commemorated", "d1130-andrew"]);
});

test("R-6.3-holy-week-guard 성주간의 prec 7 은 생략 — guard 는 실제 후보가 없을 때만 displacedBy, 지정 전례일은 되지 않는다 · 부활 8일 평일의 축일은 그날의 대표", () => {
  // 성지주일의 축일은 생략하지 않고 그날 기념한다 — 다른 절기 주일과 같다(규정 「절기주일에 지켜야 한다면 기념한다」, 사용자 결정 2026-11-07)
  const palm = rb("2026-03-29");
  same(fate(palm, "d0329-minor"), ["commemorated", officialId(palm)]);
  same(ctx.guardCandidates("2026-03-29").length, 0);
  const mon = rb("2026-03-30");   // 성주간 월요일
  same(fate(mon, "d0330-minor"), ["omitted", "guard:holy-week"]);
  same(officialId(mon), "grid:lent-x-weekday-mon");
  assert.ok(!mon.candidates.some((c) => c.observance.id.startsWith("guard:")));   // 후보로 내지 않는다
  const thu = rb("2026-04-02");   // 성 목요일 — 실제 후보가 guard 보다 앞
  same(fate(thu, "d0402-minor"), ["omitted", "t-maundy"]);
  same(officialId(thu), "t-maundy");
  // 부활 8일 평일의 축일은 생략하지 않는다 — 그날의 대표이고 그 성인의 색이다(책자 2025-04-23 조오지 [홍], 사용자 결정 2026-10-24)
  const wed = rb("2026-04-08");
  same([fate(wed, "d0408-minor"), officialId(wed), wed.color], [["proper", null], "d0408-minor", "red"]);
  same(ctx.guardCandidates("2026-04-05").length, 0);   // 부활대축일부터 밖 — guard는 성지주일 다음 날부터 성 토요일까지뿐이다
  same(ctx.guardCandidates("2026-04-04").map((c) => c.observance.id), ["guard:holy-week"]);
});

test("C-6.1-7 · C-2-1 precedence null 은 정렬 최하위 · 지정 전례일이 아니다 — 주일 이름 줄(가정주일)은 그날 주일이 대표, 성 토요일은 prec 1 로 그날의 대표(부활밤은 저녁 전례)", () => {
  const sat = rb("2026-04-04");
  same(officialId(sat), "t-holy-sat");
  same(sat.candidates.map((c) => c.observance.id), ["t-holy-sat", "grid:lent-x-weekday-sat", "t-부활밤"]);
  same(fate(sat, "t-holy-sat"), ["proper", null]);
  same(fate(sat, "t-부활밤"), ["proper", null]);   // 저녁 전례 — 재분류 밖
  // 유효 precedence: null 은 표 · 종류와 무관하게 ∞ — 등급 없는 이동 축일 표의 평일 행을 8 로 읽던 예외는 성 토요일이 데이터에서
  // prec 1 이 되며 지웠다(data#32). same() 은 JSON 왕복이라 Infinity 가 null 이 되므로 하나씩 strictEqual 로 본다(PR #349 리뷰)
  for (const obs of [{ kind: "temporal", type: "weekday", precedence: null }, { kind: "temporal", type: "sunday", precedence: null },
    { kind: "sanctoral", precedence: null }]) {
    assert.strictEqual(ctx.effectivePrecedence(obs), Infinity, JSON.stringify(obs));
  }
  const family = rb("2026-05-10");   // 가정주일 — 부활 6주일
  same(officialId(family), "grid:easter-6-sunday");
  same(fate(family, "t-family"), ["proper", null]);
});

test("C-6.1-9 prec 7로 같은 순위 — 고유 본기도가 있는 쪽 먼저(3.01 삼일절), 같으면 id 사전순 · 둘 다 proper", () => {
  const samil = rb("2027-03-01");   // 사순 평일 — 둘 다 격자(8)보다 선순위다
  same(officialId(samil), "d0301-samil");
  same([fate(samil, "d0301-samil"), fate(samil, "d0301-david")], [["proper", null], ["proper", null]]);
  same(samil.color, "red");
  const pair = rb("2025-02-14");   // 둘 다 고유 본기도 없음 — id 순
  same(officialId(pair), "d0214-cyril");
  same(fate(pair, "d0214-valentine"), ["proper", null]);
  // 순서가 입력에 기대지 않는다
  const rev = ctx.buildCalendarIndex({ ...B1_TABLES, sanctoral: { entries: [...B1_TABLES.sanctoral.entries].reverse() } });
  same(ctx.resolveDateIn(rev, "2027-03-01", ctx.EMPTY_PASS()).official.observance.id, "d0301-samil");
});

test("R-6.2-tie-ladder 같은 값이면 옮겨 온 축일 > 이동 축일 > 월별 축일 > 격자", () => {
  const corpus = rb("2029-05-31");   // 성체일(이동 축일, prec 3) ∧ 성모 방문(월별 축일, prec 3) — 규칙일이 남는다
  same(officialId(corpus), "t-corpus");
  same(fate(corpus, "d0531-visitation"), ["proper", null]);   // 옮기는 것은 옮김 계산(§6.5)
  // 옮겨 온 축일(prec 3) ∧ 같은 값 고유 후보 — 옮겨 온 축일이 앞선다(→ R-6.2-chain-model)
  const visit = B1_CAL.sanctoralByDate.get("05.31")[0];
  const pass = ctx.EMPTY_PASS();
  pass.arrivals.set("2026-06-16", [{ observance: visit, status: "transferred_in", from: "2026-05-31", displacedBy: "t-x" }]);
  same(officialId(rb("2026-06-16", pass)), "d0531-visitation");
  same(ctx.ladderOf({ observance: visit, status: "transferred_in" }), 0);
  same(ctx.ladderOf({ observance: visit, status: "proper" }), 2);
});

test("C-6.1-11 · C-6.1-12 사계재 · 기념일은 지정 전례일이 아니다 — 이동 축일 표의 기념일 ∧ 평일 격자도(kind 가 아니라 rank)", () => {
  const ember = rb("2026-05-27");   // 하계재 수요일
  same(officialId(ember), "grid:ordinary-x-weekday-wed");
  same(fate(ember, "t-ember-summer"), ["proper", null]);
  const memorial = rb("2026-06-11");
  same(officialId(memorial), "grid:ordinary-x-weekday-thu");
  same(fate(memorial, "d0611-memorial"), ["proper", null]);
  // 이동 축일 표의 합성 기념일 — 부활 3주 수요일(격자 prec 8)
  const tm = rb("2026-04-22");
  same(officialId(tm), "grid:easter-3-weekday-wed");
  same(fate(tm, "t-memorial"), ["proper", null]);
  same(tm.color, "white");
});

test("R-6.4-color-order 대체 독서인 축일의 색은 그날 색을 덮지 않는다 — 그 본문을 고를 때만 쓴다(사용자 결정 2026-11-07, ADR-038 §3)", () => {
  const grid = { observance: { color: "green", color_alt: null } };
  const feast = (extra) => ({ status: "proper", observance: { id: "d0211-x", kind: "sanctoral", color: "violet", color_alt: null, ...extra } });
  assert.deepStrictEqual([...ctx.dayColorsOf("2028-02-11", grid, feast({}), []).colors], ["violet"]);
  assert.deepStrictEqual([...ctx.dayColorsOf("2028-02-11", grid, feast({ alternate_readings: true }), []).colors], ["green"]);
});

test("commemorate_only — 밀린 주일로 정의된 C 그룹(합성)은 commemorated(displacedBy), 지정 전례일이면 색이 비어 절기 바탕", () => {
  const r = rb("2022-11-20");   // 11월 셋째 주일 = 왕이신 그리스도 주일(대림1 2022-11-27)
  same(officialId(r), "t-kingship");
  same(fate(r, "t-c-sunday"), ["commemorated", "t-kingship"]);
  same(r.color, "white");
  const won = rb("2026-11-15");
  same(officialId(won), "t-c-sunday");
  same([won.color, plain(won.colors)], ["green", ["green"]]);
});

test("C-6.4-1 절기 기본색 — 대림 자 · 청(3주일 장미 · 청) · 성탄 백 · 사순 자(4주일 장미) · 성주간 전체 홍 · 부활 백 · 연중 녹", () => {
  const base = (d) => { const g = gridOf(rb(d)).observance; return [g.color, plain(g.color_alt)]; };
  same(base("2026-12-01"), ["violet", "blue"]);
  same(base("2026-12-13"), ["violet", ["rose", "blue"]]);
  same(base("2026-12-16"), ["violet", "blue"]);
  same(base("2026-12-28"), ["white", null]);
  same(base("2026-02-24"), ["violet", null]);
  same(base("2026-03-15"), ["violet", "rose"]);
  for (const d of ["2026-03-29", "2026-03-30", "2026-04-01", "2026-04-02", "2026-04-03", "2026-04-04"]) same(base(d), ["red", null], d);
  same(base("2026-04-05"), ["white", null]);
  same(base("2026-05-24"), ["white", null]);
  same(base("2026-07-07"), ["green", null]);
  // 그날의 색 = 지정 전례일 — 격자만 있는 날은 바탕, 성령강림은 행의 홍
  const advent3 = rb("2026-12-13");
  same([advent3.color, plain(advent3.colorAlt), plain(advent3.colors)], ["violet", ["rose", "blue"], ["violet"]]);
  same(rb("2026-05-24").color, "red");
  same(rb("2026-04-03").color, "red");   // 성 금요일
});

test("C-6.4-2 지정 전례일의 색이 덮는다 — 순교자 홍 · 성모 청 대체색, 성주간 · 부활 8일에도 그날 지키는 월별 축일은 축일 색 · 이동 축일인 지정 전례일은 보호", () => {
  same([rb("2026-06-17").color, rb("2026-06-17").colorAlt], ["red", null]);
  const mary = rb("2026-06-16");
  same([officialId(mary), mary.color, mary.colorAlt], ["d0616-mary", "white", "blue"]);
  // 성주간 화요일 · 부활 8일 — 그날 지키는 주요축일의 색이 기간 색을 넘는다(→ R-6.3-holy-week-guard, 책자 2024 [백] · 2025 [홍])
  const holyTue = rb("2026-03-31");
  same([officialId(holyTue), holyTue.color, holyTue.colorAlt, plain(holyTue.colors)], ["d0331-fixed", "white", "blue", ["white"]]);
  const octave = rb("2026-04-09");
  same([officialId(octave), octave.color], ["d0409-red", "red"]);
  // 성 토요일 — 지정 전례일은 성 토요일 행(홍), 부활밤(백)은 저녁 전례라 색에 참여하지 않는다(C-6.4-4 · R-6.1-evening)
  same([officialId(rb("2026-04-04")), rb("2026-04-04").color], ["t-holy-sat", "red"]);
  same([officialId(rb("2026-03-30")), rb("2026-03-30").color], ["grid:lent-x-weekday-mon", "red"]);
});

test("C-6.4-3 사계재 날은 자(→ R-6.4-ember-color) — 격자가 지정 전례일이면 그날 자, 축일이 지정 전례일이면 축일 색 + [자, 축일 색] 병기", () => {
  const wed = rb("2026-05-27");
  same([wed.color, plain(wed.colors)], ["violet", ["violet"]]);
  same(cand(wed, "t-ember-summer").observance.color, "violet");
  const fri = rb("2026-05-29");   // 하계재 금요일 ∧ 합성 니니안(백)
  same(officialId(fri), "d0529-feast");
  same([fri.color, plain(fri.colors)], ["white", ["violet", "white"]]);
  const winter = rb("2026-12-16");   // 동계재 — 대림 평일, 대체색은 대림의 청 그대로
  same([winter.color, plain(winter.colorAlt), plain(winter.colors)], ["violet", "blue", ["violet"]]);
  same(rb("2026-05-28").colors.length, 1);   // 사계재가 아닌 날은 병기가 없다
});

test("C-6.4-4 성 토요일은 홍 — 부활밤(백)은 저녁 전례라 그날 색에 참여하지 않는다(R-6.1-evening)", () => {
  const r = rb("2026-04-04");
  same([officialId(r), r.official.observance.color, r.color, plain(r.colors)], ["t-holy-sat", "red", "red", ["red"]]);
  const vigil = r.candidates.find((c) => c.observance.id === "t-부활밤");
  same([vigil.evening, vigil.observance.color], [true, "white"]);   // 백은 그 후보가 든다 — 뷰가 그 칩을 고를 때
});

test("C-6.1-13 저녁 전례(R-6.1-evening) — 부활밤은 성 토요일 저녁이고 지정 전례일 · 색 · 재분류 밖, 성탄 밤은 12.25 그날의 후보다(ADR-083 §1)", () => {
  const xmasEve = resolve("2026-12-24");
  assert.ok(!xmasEve.candidates.some((c) => c.observance.id === "d1225-성탄-밤" || c.evening), "12.24 에는 성탄 밤도 저녁 후보도 없다");
  same(officialId(xmasEve), "grid:advent-4-weekday-thu");
  const xmas = resolve("2026-12-25");
  const night = cand(xmas, "d1225-성탄-밤");
  same([night.status, night.evening], ["proper", undefined]);   // 그날 낮의 후보와 같이 판정에 든다
  same(officialId(xmas), "d1225-dawn");   // 12.25 의 대표는 세 대축일 가운데 id 순(C-6.1-8). 합성 표의 id 라 새벽이고, 실데이터는 낮이다
  const sat = rb("2026-04-04");
  same(sat.candidates.filter((c) => c.evening).map((c) => c.observance.id), ["t-부활밤"]);
  same([officialId(sat), sat.color], ["t-holy-sat", "red"]);
  for (const d of ["2026-04-05", "2026-12-23", "2026-12-26"]) assert.ok(!resolve(d).candidates.some((c) => c.evening), d);
  // 상수는 부활밤 하나뿐 — 늘면 이 확인과 설계서 R-6.1-evening 을 함께 고친다
  same([...vm.runInContext("EVENING_LITURGIES", ctx)], ["t-부활밤"]);
});

test("C-6.3-2 재일 판정에 저녁 후보는 들지 않는다 — 저녁 전례가 사순의 대축일이어도 그날 낮의 소재일은 그대로(→ R-6.1-evening)", () => {
  // 실데이터의 부활밤은 부활 시기라 지금은 결과가 같다 — 저녁 후보를 낮 후보로 세던 잠재 결함을 합성으로 지킨다(PR #349 리뷰)
  const coord = { season: "lent", week: null, type: "weekday", weekday: "sat", year: "A" };
  const day = { observance: { id: "t-holy-sat", kind: "temporal", rank: "principal", precedence: 1, type: "weekday", season: "lent" }, status: "proper" };
  const evening = { observance: { id: "t-x-eve", kind: "temporal", rank: "principal", precedence: 1, type: "feast", season: "lent" }, status: "proper", evening: true };
  same(ctx.fastOf({ date: "2026-04-04", coord, candidates: [day, evening] }), "minor");
  same(ctx.fastOf({ date: "2026-04-04", coord, candidates: [day, { ...evening, evening: undefined }] }), null);   // 낮 후보라면 소재일이 빠진다
});

test("C-6.3-1 재일 — 대재일 둘 · 사순 주간 40일(성 목요일은 아님) · 사계재 · 성탄절기 밖 금요일 (→ R-6.3-friday-fast)", () => {
  const fast = (d) => ctx.fastOf(rb(d));
  same([fast("2026-02-18"), fast("2026-04-03")], ["major", "major"]);
  same([fast("2026-04-02"), fast("2026-04-04")], [null, "minor"]);   // 성 목요일 · 성 토요일(부활밤이 있어도)
  // 사순절기 주간 40일 — 재의 수요일부터 성 토요일까지 주일을 뺀 날
  const counts = { major: 0, minor: 0, none: 0 };
  for (let d = "2026-02-18"; d <= "2026-04-04"; d = ctx.addDays(d, 1)) {
    if (ctx.dayOfWeek(d) === 0) { same(fast(d), null, d); continue; }
    counts[fast(d) || "none"]++;
  }
  same(counts, { major: 2, minor: 37, none: 1 });
  // 금요일 — 성탄절기(12.25 ~ 세례 주일 전날)는 아니다
  same([fast("2026-01-09"), fast("2026-01-16"), fast("2026-12-25"), fast("2027-01-08")], [null, "minor", null, null]);
  same(fast("2027-01-15"), "minor");   // 2027 세례 주일 1.10 뒤
  // 사계재는 지정 전례일과 무관하게 소재일 · 평범한 평일은 아니다
  same([fast("2026-05-27"), fast("2026-05-26")], ["minor", null]);
  same(ctx.fastOf(null), null);
});

// ── 5.11 · 5.12 옮김 계산 — 합성 표 (§6.2 · §6.5) ──
// 실제 연도의 옮김은 픽스처(transfers · optionals)가 기준이라 실데이터 파일이 소비한다(설계서 §7). 여기는 실제
// 연도로는 만들 수 없는 경로 — 연도 경계 · 옮길 날 수의 상한 · 선착순 · 옮겨 온 축일끼리 기원 순 · 해를 넘긴 선착순 · 옮겨 간 후순위 후보 ·
// 목적지 충돌 · 옮겨 지키기로 한 선택 봉헌이 비운 원래 날 · 경계 × 활성화 · 활성화 캐시 — 와 보호 기간이 옮김 계산에 끼어들지 않는다는 것
// (공개 스위트에서도 잡히게)을 잡는다. 1900~2100 에서 선착순이 서열 순과 갈리는 실제 사례는 보호 기간의 6해(부활 3.26 —
// 요셉 · 수태고지)뿐이고 그것은 서열 순이다(→ R-6.3-guard-order, 픽스처 T-2062-03-27) — 그 밖의 선착순은 여기 합성 표가 지킨다.

/**
 * 옮김 계산용 새 엔진 — 옮김 계산 캐시(연도 키 · 인덱스 하나용)와 활성화 집합이 표마다 새로 선다.
 * @returns {{e: any, index: any, pass: (y: number) => any, at: (d: string) => any, cache: () => Map<number, any>}}
 */
function passEngine(tables) {
  const e = { Object, Array, Set, Map, String, Number, Boolean, Math, JSON, console, Error, parseInt, isNaN, Date, NaN };
  vm.createContext(e);
  vm.runInContext(STATE_PRELUDE, e, { filename: "prelude" });
  vm.runInContext(SEASON_BLOCK, e, { filename: "season.js" });
  for (const b of ["LITURGICAL_CORE", "LITURGICAL_LOOKUP"]) vm.runInContext(extractBlock(b, SOURCE), e, { filename: `liturgical-engine.js#${b}` });
  const index = e.buildCalendarIndex(tables);
  const pass = (y) => e.transfersOf(index, y);
  return { e, index, pass, at: (d) => e.resolveDateIn(index, d, pass(Number(d.slice(0, 4)))), cache: () => vm.runInContext("transferCache", e) };
}
/** 옮길 수 있는 축일 — 기본은 B(prec 6) · next_day. */
const MOV = (id, date, extra = {}) => SAN(id, date, id, { rank: "major_feast", precedence: 6, transferable: true, transfer_to: "next_day", ...extra });
/** 막는 고정 대축일(prec 1) — 옮기지 않는다. */
const WALL = (id, date) => SAN(id, date, id, { rank: "principal", precedence: 1 });
const passTables = (sanctoral, temporal = [], kasi = null) => ({
  sanctoral: { entries: sanctoral }, temporal: { entries: temporal }, periods: { entries: [] }, ordinalWeeks: { weeks: [] }, kasi,
});
/** 옮김 계산의 색인 하나를 `날짜 → [id<-from ...]` 형식으로 — 비교하기 쉽게. `prefix`를 주면 그 날짜들만(이월 · 이웃 해 0단계를 거른다). */
const seats = (m, prefix = "") => Object.fromEntries([...m].filter(([d]) => d.startsWith(prefix)).sort()
  .map(([d, cs]) => [d, cs.map((c) => c.observance.id + (c.from ? "<-" + c.from : c.to ? "->" + c.to : ""))]));
const count = (m) => [...m.values()].flat().length;

test("C-6.5-15 연도 경계 — 12.31 이 밀려 1.1 에 옮겨 오고, Y+1 캐시만 먼저 만들어도 같다(이월 경로)", () => {
  // 고정일끼리는 충돌이 아니므로(동시 봉헌) 그날을 차지하는 후보는 해마다 달라지는 것이어야 한다 — 2028-12-31 은 성탄 1주일(prec 2)
  const tables = passTables([MOV("d1231-x", "12.31")]);
  const only = passEngine(tables);
  const jan1 = only.at("2029-01-01");   // Y+1 을 먼저 — 2028 은 이월을 얻는 임시 계산으로만 돈다
  same(fate(jan1, "d1231-x"), ["transferred_in", "grid:christmas-1-sunday"]);
  same([cand(jan1, "d1231-x").from, officialId(jan1)], ["2028-12-31", "d1231-x"]);
  same([...only.cache().keys()], [2029]);   // 임시 계산은 캐시에 없다
  // I-1 — 다음 해 계산은 옮겨 온 축일 1 · 옮겨 간 축일 0(이월로 옮겨 온 축일이 옮겨 간 기록은 전년도 계산에 있다)
  same([count(only.pass(2029).arrivals), count(only.pass(2029).departures)], [1, 0]);
  // 순서를 바꿔도 같다 — 기원 연도부터 만든 엔진
  const both = passEngine(tables);
  const dec31 = both.at("2028-12-31");
  same([fate(dec31, "d1231-x"), cand(dec31, "d1231-x").to], [["transferred_out", "grid:christmas-1-sunday"], "2029-01-01"]);
  same(plain(both.pass(2029)), plain(only.pass(2029)));
  same(seats(both.pass(2028).arrivals), { "2029-01-01": ["d1231-x<-2028-12-31"] });   // 정식 2028 옮김 계산의 해 넘김
});

test("C-6.5-18 해를 넘긴 선착순 — 12월 축일 둘이 같은 1월 날을 노리면 먼저 밀린 쪽이 배정된다(이 옮김 계산의 옮겨 온 축일과 다음 해 배정을 함께 본다)", () => {
  // 2029-12-30 주일에 X 가 밀리고 12.31 은 명절(prec 0)이 막아 X 는 1.1 로, 12.31 의 Z 는 명절에 밀려 1.1 을 노린다
  const t = passEngine(passTables(
    [MOV("d1230-x", "12.30"), MOV("d1231-z", "12.31"), SAN("lunar11-seol", null, "설날", { lunar: "1-1", rank: "regional_festival", precedence: 0 })],
    [], { years: { "2029": { "1-1": "12-31" } } }));
  same(seats(t.pass(2029).arrivals, "2030-"), { "2030-01-01": ["d1230-x<-2029-12-30"], "2030-01-02": ["d1231-z<-2029-12-31"] });
  same([officialId(t.at("2030-01-01")), officialId(t.at("2030-01-02"))], ["d1230-x", "d1231-z"]);
  same(fate(t.at("2030-01-02"), "d1231-z"), ["transferred_in", "lunar11-seol"]);
});

test("C-6.5-16 옮길 날 수의 상한 30일 — 넘으면 옮기지 않고 proper 로 남기며 defects 에 적는다 · 30일째는 배정된다", () => {
  // 2025-11-30 은 대림 1주일 — X 가 밀리고 12.1~12.30 을 대축일이 막는다. 12.31(31일째)은 비워 두어 상한에서 멈추는지 가른다
  const walls = (n) => Array.from({ length: n }, (_, i) => WALL(`d12${String(i + 1).padStart(2, "0")}-wall`, `12.${String(i + 1).padStart(2, "0")}`));
  const over = passEngine(passTables([MOV("d1130-x", "11.30"), ...walls(30)]));
  const p = over.pass(2025);
  same([p.defects, count(p.arrivals), count(p.departures)], [["d1130-x"], 0, 0]);
  same(fate(over.at("2025-11-30"), "d1130-x"), ["proper", null]);
  // 29일만 막으면 30일째(12.30)에 배정된다 — 상한이 30 보다 작아도, 31 이상이어도 이 둘 중 하나가 틀린다
  const edge = passEngine(passTables([MOV("d1130-x", "11.30"), ...walls(29)]));
  same([edge.pass(2025).defects, seats(edge.pass(2025).arrivals)], [[], { "2025-12-30": ["d1130-x<-2025-11-30"] }]);
});

/** 성주간 · 부활 대축일 — 2026 은 부활 4.5(성지주일 3.29 · 성 목 4.2 · 성 금 4.3 · 성 토 4.4 · 부활 2주일 4.12). */
const HOLY_WEEK_ROWS = [
  TMP("t-maundy", "성 목요일", { kind: "easter_offset", days: -3 }, { season: "lent", type: "feast", color: "red" }),
  TMP("t-good-friday", "성 금요일", { kind: "easter_offset", days: -2 }, { season: "lent", type: "fast", color: "red" }),
  TMP("t-holy-sat", "성 토요일", { kind: "easter_offset", days: -1 }, { season: "lent", type: "weekday", color: "red" }),   // 실데이터처럼 prec 1 · 평일 성격(data#32)
  TMP("t-부활밤", "부활밤", { kind: "easter_offset", days: -1 }, { season: "easter", type: "feast" }),
  TMP("t-easter", "부활대축일", { kind: "easter_offset", days: 0 }, { season: "easter", type: "feast" }),
];

test("R-6.3-holy-week-guard 옮김 계산 — 보호 기간은 주요축일을 밀지도 막지도 않는다 · 그날의 대축일 · 주일에 질 때만 보호 기간 뒤 첫 빈 날로", () => {
  const t = passEngine(passTables([
    MOV("d0330-b", "03.30"),                                           // 성주간 월 — 그날 지킨다
    MOV("d0402-a", "04.02", { precedence: 3, priority_group: "A" }),   // 성 목요일에 밀린다
    MOV("d0409-red", "04.09", { color: "red" }),                       // 부활 1주 목 — 그날 지킨다
    SAN("d0331-movable-minor", "03.31", "합성 옮길 수 있는 축일(prec 7)", { transferable: true, transfer_to: "next_day" }),
  ], HOLY_WEEK_ROWS));
  // 성 목요일의 A 는 보호 기간(~ 부활 2주일 4.12)이 끝난 뒤 첫 빈 날 4.13 부활 2주 월요일로(→ R-6.3-guard-destination — 2027 책자)
  same(seats(t.pass(2026).departures), { "2026-04-02": ["d0402-a->2026-04-13"] });
  same(fate(t.at("2026-04-13"), "d0402-a"), ["transferred_in", "t-maundy"]);
  for (const [d, id, color] of [["2026-03-30", "d0330-b", "white"], ["2026-04-09", "d0409-red", "red"]]) {
    const r = t.at(d);
    same([fate(r, id), officialId(r), r.color], [["proper", null], id, color], d);   // 축일 색이 기간 색(홍 · 백)을 넘는다
  }
  // 옮길 수 있는 축일(prec 7)은 옮김 계산이 옮기지 않고 guard 가 생략시킨다(→ R-6.1-prec7-omit)
  const tue = t.at("2026-03-31");
  same([fate(tue, "d0331-movable-minor"), officialId(tue), tue.color], [["omitted", "guard:holy-week"], "grid:lent-x-weekday-tue", "red"]);
  // 성 토요일은 성 토요일 행(prec 1)이 민다 — 부활밤은 저녁 전례라 옮김 판정에 들지 않는다(사용자 결정 2026-10-15 「성 토요일은
  // 부활밤에 밀리지 않아」, R-6.1-evening). 목적지는 역시 보호 기간 뒤 4.13
  const sat = passEngine(passTables([MOV("d0404-x", "04.04")], HOLY_WEEK_ROWS));
  same(seats(sat.pass(2026).arrivals), { "2026-04-13": ["d0404-x<-2026-04-04"] });
  same(fate(sat.at("2026-04-04"), "d0404-x"), ["transferred_out", "t-holy-sat"]);
});

/** 이틀 연속 대축일(가변 — 2026-06-15 · 06-16 = E+71 · E+72) — 그 둘에 밀린 축일이 같은 날(6.17)을 노린다. */
const TWO_WALLS = [
  TMP("t-wall-1", "합성 가변 대축일 1", { kind: "easter_offset", days: 71 }, { season: "ordinary", type: "feast" }),
  TMP("t-wall-2", "합성 가변 대축일 2", { kind: "easter_offset", days: 72 }, { season: "ordinary", type: "feast" }),
];

test("C-6.5-7 선착순 — 먼저 밀려 배정된 옮겨 온 축일을 우선순위가 높은 뒤의 옮겨 온 축일이 밀어내지 않는다(→ R-6.2-first-come)", () => {
  const t = passEngine(passTables([MOV("d0615-b", "06.15"), MOV("d0616-a", "06.16", { precedence: 3, priority_group: "A" })], TWO_WALLS));
  same(seats(t.pass(2026).arrivals), { "2026-06-17": ["d0615-b<-2026-06-15"], "2026-06-18": ["d0616-a<-2026-06-16"] });
  same([officialId(t.at("2026-06-17")), officialId(t.at("2026-06-18"))], ["d0615-b", "d0616-a"]);
  same(fate(t.at("2026-06-18"), "d0616-a"), ["transferred_in", "t-wall-2"]);
});

test("C-6.5-19 보호 기간 목적지 — 성주간 · 부활 8일 안에서 밀린 축일은 그 기간 다음 날(부활 2주 월요일)부터 빈 날을 찾는다(→ R-6.3-guard-destination)", () => {
  // 2026 부활 4.5 — 성지주일 3.29 · 성 목요일 4.2 · 부활 2주일 4.12 · 부활 2주 월요일 4.13. 둘 다 4.13 부터 찾고, 같은 서열(prec 6)
  // 이라 원래 날짜 순으로 배정된다(→ R-6.3-guard-order — 서열이 다르면 C-6.5-22)
  const walls = [
    TMP("t-palm", "합성 성지주일", { kind: "easter_offset", days: -7 }, { rank: "privileged_sunday", precedence: 2 }),
    TMP("t-thu", "합성 성 목요일", { kind: "easter_offset", days: -3 }),
  ];
  const t = passEngine(passTables([MOV("d0329-palm", "03.29"), MOV("d0402-thu", "04.02")], walls));
  same(seats(t.pass(2026).arrivals), { "2026-04-13": ["d0329-palm<-2026-03-29"], "2026-04-14": ["d0402-thu<-2026-04-02"] });
  same(fate(t.at("2026-04-13"), "d0329-palm"), ["transferred_in", "t-palm"]);
  same(fate(t.at("2026-04-14"), "d0402-thu"), ["transferred_in", "t-thu"]);
  same(fate(t.at("2026-04-02"), "d0402-thu"), ["transferred_out", "t-thu"]);
  // 색 보호(→ R-6.4-color-order): 이동 축일인 흰 지정 전례일(합성 성지주일 · 성 목요일)도 성주간에는 그날 색이 기간 색(홍)이다. 실데이터에서는
  // 이 보호가 색을 바꾸는 날이 없어져(유일한 실사례가 부활밤이 지정 전례일이던 날이었다) 합성으로 지킨다(PR #349 리뷰 — 설계서 §7 B1 「성주간 색 보호」)
  for (const [d, id] of [["2026-03-29", "t-palm"], ["2026-04-02", "t-thu"]]) {
    const r = t.at(d);
    same([officialId(r), r.official.observance.color, r.color], [id, "white", "red"], d);
  }
});

/** 이틀 연속 대축일(가변 — 2026-12-26 · 12-27 = E+265 · E+266) — 성탄 8일 안에서 밀린 축일이 12.28 을 노린다. */
const DEC_WALLS = [
  TMP("t-wall-d1", "합성 가변 대축일 12.26", { kind: "easter_offset", days: 265 }, { season: "christmas", type: "feast" }),
  TMP("t-wall-d2", "합성 가변 대축일 12.27", { kind: "easter_offset", days: 266 }, { season: "christmas", type: "feast" }),
];

test("C-6.5-20 연쇄 — 옮겨 온 축일에 밀린 옮길 수 있는 축일은 성인 분류와 무관하게 다음 날로 연쇄하고, 옮길 수 없는 축일은 그날 기념한다(→ R-6.2-chain-model)", () => {
  // 6.15 의 A(사도)가 wall-1(6.15) · wall-2(6.16)를 건너 6.17 에 옮겨 온다 — 6.17 의 고유 축일 S 가 밀린다.
  // 연쇄 범위(사도 · 복음사가 · 성탄 8일 순교만 연쇄 — R-6.2-chain-scope)는 2026-10-24 폐기했다(사용자 결정 — 유일한 실데이터
  // 근거였던 안나와 요아킴이 기도서대로 축일이 되어, 그날의 기념은 R-6.1-prec7-omit 이 설명한다)
  const run = (cls) => passEngine(passTables([MOV("d0615-a", "06.15", { sanctoral_class: "apostle" }), MOV("d0617-s", "06.17", { sanctoral_class: cls })], TWO_WALLS));
  for (const cls of ["apostle", "evangelist", "saint", "martyr", "lord", null]) {
    const t = run(cls);
    same(seats(t.pass(2026).arrivals), { "2026-06-17": ["d0615-a<-2026-06-15"], "2026-06-18": ["d0617-s<-2026-06-17"] }, String(cls));
    same(fate(t.at("2026-06-17"), "d0617-s"), ["transferred_out", "d0615-a"], String(cls));
    same(fate(t.at("2026-06-18"), "d0617-s"), ["transferred_in", "d0615-a"], String(cls));
  }
  // prec 7 — 옮길 수 있는 축일(성모 탄신 같은 축일)은 함께 연쇄하고, 옮길 수 없는 축일은 그날 기념(→ R-6.1-prec7-omit)
  const minor = (extra) => passEngine(passTables([MOV("d0615-a", "06.15", { sanctoral_class: "apostle" }), SAN("d0617-m", "06.17", "합성 축일", { sanctoral_class: "lord", ...extra })], TWO_WALLS));
  const movableMinor = minor({ transferable: true, transfer_to: "next_day" });
  same(seats(movableMinor.pass(2026).departures), { "2026-06-15": ["d0615-a->2026-06-17"], "2026-06-17": ["d0617-m->2026-06-18"] });
  same(fate(minor({}).at("2026-06-17"), "d0617-m"), ["commemorated", "d0615-a"]);
  // 성탄 3축일 — 12.26 의 A(사도)가 wall(12.26 · 12.27)을 건너 12.28 에 옮겨 오면 그날의 순교 축일 S 가 12.29 로
  const xmas = passEngine(passTables([MOV("d1226-a", "12.26", { sanctoral_class: "apostle" }), MOV("d1228-s", "12.28", { sanctoral_class: "martyr" })], DEC_WALLS));
  same(seats(xmas.pass(2026).arrivals), { "2026-12-28": ["d1226-a<-2026-12-26"], "2026-12-29": ["d1228-s<-2026-12-28"] });
  same(fate(xmas.at("2026-12-29"), "d1228-s"), ["transferred_in", "d1226-a"]);
});

test("C-6.5-21 옮겨 온 축일과 주일에 함께 밀린 축일은 다음 날로 옮긴다 — 밀어낸 것은 최상위(→ R-6.2-chain-model)", () => {
  // 2026-06-19(금) · 06-20(토, E+75 · E+76) 가변 대축일이 A(prec 3)를 6.21 연중 주일로 보낸다(연중 주일 5 는 A 를 막지 못한다).
  // 그 주일의 성인 축일 S(prec 6)는 A 와 주일 격자에 함께 밀린다 — 옮겨 온 축일이 없었어도 주일이 옮겼을 것이므로 기념이 아니라 6.22 로
  const walls = [
    TMP("t-wall-fri", "합성 가변 대축일 금", { kind: "easter_offset", days: 75 }, { season: "ordinary", type: "feast" }),
    TMP("t-wall-sat", "합성 가변 대축일 토", { kind: "easter_offset", days: 76 }, { season: "ordinary", type: "feast" }),
  ];
  const S = MOV("d0621-s", "06.21", { sanctoral_class: "saint" });
  const t = passEngine(passTables([MOV("d0619-a", "06.19", { precedence: 3, priority_group: "A" }), S], walls));
  same(seats(t.pass(2026).arrivals), { "2026-06-21": ["d0619-a<-2026-06-19"], "2026-06-22": ["d0621-s<-2026-06-21"] });
  const sun = t.at("2026-06-21");
  same([officialId(sun), fate(sun, "d0621-s")], ["d0619-a", ["transferred_out", "d0619-a"]]);   // displacedBy 는 밀어낸 것의 최상위
  same(fate(t.at("2026-06-22"), "d0621-s"), ["transferred_in", "d0619-a"]);
  // 옮겨 온 축일이 없어도 주일에 밀려 같은 6.22 로 간다 — 옮겨 온 축일은 그 결과를 바꾸지 않는다
  same(seats(passEngine(passTables([S], walls)).pass(2026).arrivals), { "2026-06-22": ["d0621-s<-2026-06-21"] });
});

test("C-6.5-22 보호 기간 안에서 밀린 축일끼리는 서열 순 — 뒤에 밀린 높은 쪽이 부활 2주 월요일에 먼저 배정된다(→ R-6.3-guard-order)", () => {
  // 2026 부활 4.5 — 성지주일 3.29 에 밀린 J(prec 6)가 먼저, 성 토요일 4.4 에 밀린 A(prec 3)가 나중이다. 선착순이면 J 4.13 ·
  // A 4.14 — 서열 순이라 A 4.13 · J 4.14(부활 3.26인 해의 요셉 · 수태고지와 같은 경우 — 픽스처 T-2062-03-27)
  const t = passEngine(passTables([MOV("d0329-j", "03.29"), MOV("d0404-a", "04.04", { precedence: 3, priority_group: "A" })], [
    ...HOLY_WEEK_ROWS,
    TMP("t-palm", "합성 성지주일", { kind: "easter_offset", days: -7 }, { rank: "privileged_sunday", precedence: 2 }),
  ]));
  same(seats(t.pass(2026).arrivals), { "2026-04-13": ["d0404-a<-2026-04-04"], "2026-04-14": ["d0329-j<-2026-03-29"] });
  same(fate(t.at("2026-04-13"), "d0404-a"), ["transferred_in", "t-holy-sat"]);
  same(fate(t.at("2026-04-14"), "d0329-j"), ["transferred_in", "t-palm"]);
  same(fate(t.at("2026-03-29"), "d0329-j"), ["transferred_out", "t-palm"]);
});

test("C-6.5-23 보호 기간은 막지 않는다 — 성지주일 전날 밀린 축일은 성주간 월요일에 배정되어 그날 축일 색이고, 그날의 옮길 수 있는 prec 7 은 옮겨 온 축일에 밀려 보호 기간 뒤로 간다", () => {
  // 2026 — 3.28(토, E−8 — 보호 기간 밖)의 가변 대축일이 X(prec 3)를 민다. 3.29 성지주일(절기 주일 2)은 X 를 막고, 보호 기간 안의
  // 3.30 성주간 월요일(격자 평일 8)은 막지 않는다(→ R-6.3-holy-week-guard · R-6.3-guard-destination). 막는 구현이면 4.13 으로 간다
  const t = passEngine(passTables([
    MOV("d0328-x", "03.28", { precedence: 3, priority_group: "A" }),                                    // 백
    SAN("d0330-m", "03.30", "합성 옮길 수 있는 축일(prec 7)", { transferable: true, transfer_to: "next_day" }),
  ], [TMP("t-wall-sat", "합성 가변 대축일", { kind: "easter_offset", days: -8 }, { season: "lent", type: "feast" })]));
  same(seats(t.pass(2026).arrivals), { "2026-03-30": ["d0328-x<-2026-03-28"], "2026-04-13": ["d0330-m<-2026-03-30"] });
  const mon = t.at("2026-03-30");
  // 성주간 평일보다 선순위인 월별 축일은 그 축일 색이다 — 제자리든 옮겨 왔든(→ R-6.4-color-order)
  same([officialId(mon), fate(mon, "d0328-x"), mon.color], ["d0328-x", ["transferred_in", "t-wall-sat"], "white"]);
  // 옮길 수 있는 prec 7 은 옮겨 온 축일에 밀리면 주일에 밀릴 때처럼 보호 기간 뒤 첫 빈 날로 간다(→ R-6.2-chain-model · R-6.3-guard-destination —
  // 2026-10-24 까지는 연쇄 범위 규칙 때문에 생략이었다). guard 에만 밀리면 생략이다(위 R-6.3-holy-week-guard 테스트)
  same(fate(mon, "d0330-m"), ["transferred_out", "d0328-x"]);
  assert.strictEqual(cand(t.at("2026-04-13"), "d0328-x"), undefined);
});

test("C-6.5-9 옮겨 온 축일끼리 기원 순 — 우선순위가 같으면 기원 날짜가 이른 쪽이 먼저 배정된다(id 순이 아니다)", () => {
  // id 사전순은 aa-late 가 먼저다 — 기원 순(6.15 → 6.16)이 앞선다
  const t = passEngine(passTables([MOV("zz-early", "06.15"), MOV("aa-late", "06.16")], TWO_WALLS));
  same(seats(t.pass(2026).arrivals), { "2026-06-17": ["zz-early<-2026-06-15"], "2026-06-18": ["aa-late<-2026-06-16"] });
});

test("C-6.5-17 옮겨 간 후순위 후보는 밀어내지 않는다 — 고정일 W · 가변 V · 고정일 C 가 한 날이면 V 만 옮겨지고 C 는 proper", () => {
  // 2026-06-10 = E+66(수). V 가 W 에 밀려 옮겨 간 뒤 C 에게 남은 상대는 고정일 W 뿐이다(→ 동시 봉헌)
  const t = passEngine(passTables(
    [SAN("d0610-w", "06.10", "합성 W", { rank: "major_feast", precedence: 3 }), MOV("d0610-c", "06.10")],
    [TMP("t-v", "합성 가변 V", { kind: "easter_offset", days: 66 }, { rank: "major_feast", precedence: 5, transferable: true, transfer_to: "next_day", season: "ordinary", type: "feast" })]));
  same(seats(t.pass(2026).departures), { "2026-06-10": ["t-v->2026-06-11"] });
  const r = t.at("2026-06-10");
  same([officialId(r), fate(r, "t-v"), fate(r, "d0610-c")], ["d0610-w", ["transferred_out", "d0610-w"], ["proper", null]]);
});

test("C-6.2-4 · C-6.2-11 목적지 충돌 — 옮겨 지키지 않는 선택 봉헌은 날짜를 차지하지 않고, 옮겨 지키기로 한 것은 밀려 옮겨 온 축일보다 먼저 배정된다", () => {
  // 2026-08-08(토) 명절이 A 축일을 민다 → 8.9 주일. 선택 봉헌 O 는 8.11(화) → 가까운 주일 8.9 — 기원이 충돌보다 **뒤**라
  // 날짜 루프 안에서 깔면 늦는다(0단계 선색인)
  const tables = passTables([
    SAN("d0811-o", "08.11", "합성 선택 봉헌", { rank: "major_feast", precedence: 3, transferable: true, transfer_to: "nearby_sunday" }),
    MOV("d0808-a", "08.08", { precedence: 3, priority_group: "A" }),
    SAN("lunar815-chuseok", null, "추석", { lunar: "8-15", rank: "regional_festival", precedence: 0 }),
  ], [], { years: { "2026": { "8-15": "08-08" } } });
  const off = passEngine(tables);
  const sun = off.at("2026-08-09");
  same([officialId(sun), fate(sun, "d0808-a"), cand(sun, "d0811-o").status], ["d0808-a", ["transferred_in", "lunar815-chuseok"], "optional"]);
  same(seats(off.pass(2026).optionals), { "2026-08-09": ["d0811-o<-2026-08-11"] });   // 옮겨 온 축일 · 옮겨 간 축일 색인 밖
  assert.ok(!off.pass(2026).arrivals.get("2026-08-09").some((c) => c.observance.id === "d0811-o"));
  same(cand(off.at("2026-08-11"), "d0811-o").status, "proper");
  // 옮겨 지키기로 하면 O 가 0단계에서 8.9 에 먼저 배정되고, A 는 선착순에 막혀 월요일로 간다
  const on = passEngine(tables);
  on.e.setActivatedOptionals(["d0811-o"]);
  same(seats(on.pass(2026).arrivals), { "2026-08-09": ["d0811-o<-2026-08-11"], "2026-08-10": ["d0808-a<-2026-08-08"] });
  const sunOn = on.at("2026-08-09");
  same([officialId(sunOn), fate(sunOn, "d0811-o")], ["d0811-o", ["transferred_in", null]]);
  same([fate(on.at("2026-08-11"), "d0811-o"), cand(on.at("2026-08-11"), "d0811-o").to], [["transferred_out", null], "2026-08-09"]);
});

test("C-6.2-8 옮겨 지키기로 한 선택 봉헌이 목적지에서 후순위여도 다시 옮기지 않는다 — 그날 옮길 고유 축일이 함께 있어도(옮겨 온 축일을 다시 옮기지 않는 것은 명시 분기)", () => {
  // 2026-08-09 주일 = 명절(prec 0). 옮겨 지키기로 한 O(8.11 → 8.9)는 명절보다 후순위지만 옮겨 온 축일이라 남고, 같은 날의 고유 축일 M 만 옮겨진다.
  // 실데이터 A-2030-02-03(설)은 그날 옮길 고유 축일이 없어 옮김 계산이 그날을 건너뛰므로 이 분기를 가르지 못한다
  const t = passEngine(passTables([
    SAN("d0811-o", "08.11", "합성 선택 봉헌", { rank: "major_feast", precedence: 3, transferable: true, transfer_to: "nearby_sunday" }),
    MOV("d0809-m", "08.09"),
    SAN("lunar815-chuseok", null, "추석", { lunar: "8-15", rank: "regional_festival", precedence: 0 }),
  ], [], { years: { "2026": { "8-15": "08-09" } } }));
  t.e.setActivatedOptionals(["d0811-o"]);
  same(seats(t.pass(2026).departures, "2026-08"), { "2026-08-09": ["d0809-m->2026-08-10"], "2026-08-11": ["d0811-o->2026-08-09"] });
  const sun = t.at("2026-08-09");
  same([officialId(sun), fate(sun, "d0811-o"), fate(sun, "d0809-m")], ["lunar815-chuseok", ["transferred_in", null], ["transferred_out", "lunar815-chuseok"]]);
});

test("C-6.2-12 옮겨 지키기로 한 선택 봉헌이 비운 원래 날 — 승천을 주일로 옮겨 지키기로 하면 그 목요일로 옮겨 가는 축일이 목요일에 배정된다", () => {
  // 2026-05-13(수, E+38) 합성 대축일이 F 를 민다 → 5.14 목(E+39 승천). 옮겨 지키지 않으면 승천이 막아 금요일
  const tables = passTables([MOV("d0513-f", "05.13")], [
    TMP("t-asc", "합성 승천", { kind: "easter_offset", days: 39 }, { season: "easter", type: "feast", transferable: true, transfer_to: "easter7_sunday" }),
    TMP("t-wed", "합성 수요일 대축일", { kind: "easter_offset", days: 38 }, { season: "easter", type: "feast" }),
  ]);
  const off = passEngine(tables);
  same(seats(off.pass(2026).arrivals), { "2026-05-15": ["d0513-f<-2026-05-13"] });
  same(seats(off.pass(2026).optionals), { "2026-05-17": ["t-asc<-2026-05-14"] });
  const on = passEngine(tables);
  on.e.setActivatedOptionals(["t-asc"]);
  same(seats(on.pass(2026).arrivals), { "2026-05-14": ["d0513-f<-2026-05-13"], "2026-05-17": ["t-asc<-2026-05-14"] });
  same(officialId(on.at("2026-05-14")), "d0513-f");
});

test("C-6.2-9 · C-6.2-6 연도 경계 × 활성화 — 다음 해 배정은 별도 맵이고, 임시 계산도 같은 활성화 집합을 본다", () => {
  // 2028-12-31(성탄 1주일)에 A 축일 X 가 밀린다. 2029-01-01~01.06 은 대축일이 막고, 공현(1.6 토)의 목적지는 1.7 주일이다
  const tables = (extra) => passTables([
    MOV("d1231-x", "12.31", { precedence: 3, priority_group: "A" }),
    ...["01.01", "01.02", "01.03", "01.04", "01.05"].map((d) => WALL(`d${d.replace(".", "")}-wall`, d)),
    SAN("d0106-epiphany", "01.06", "합성 공현", { rank: "principal", precedence: 1, transferable: true, transfer_to: "sunday_0102_0108" }),
    ...extra,
  ]);
  // 옮겨 지키지 않으면 1.7 주일(연중 주일 5 — A 를 막지 못한다)에 배정된다 — 옮겨 지키지 않는 공현 optional 은 날짜를 차지하지 않는다
  same(seats(passEngine(tables([])).pass(2028).arrivals, "2029-"), { "2029-01-07": ["d1231-x<-2028-12-31"] });
  // 옮겨 지키기로 하면 공현이 1.6 을 비운다 — 다음 해 배정의 「비운 기원」이 열린다
  const open = passEngine(tables([]));
  open.e.setActivatedOptionals(["d0106-epiphany"]);
  same(seats(open.pass(2028).arrivals, "2029-"), { "2029-01-06": ["d1231-x<-2028-12-31"] });
  // 1.6 을 다른 대축일이 막으면 1.7 은 옮겨 지키기로 한 공현이 배정된 날 — 「배정된 날」이 막아 1.8 로 간다
  const t = passEngine(tables([WALL("d0106-wall", "01.06")]));
  t.e.setActivatedOptionals(["d0106-epiphany"]);
  const y = t.pass(2029);
  const temp = t.e.computeTransfers(t.index, 2028, new Map(), vm.runInContext("activatedOptionals", t.e));
  const seed = t.e.spillOf(temp, 2029);
  same(seats(seed), { "2029-01-08": ["d1231-x<-2028-12-31"] });                     // ③ 이월에 공현이 없다
  same(seats(y.arrivals, "2029-01"), { "2029-01-07": ["d0106-epiphany<-2029-01-06"], "2029-01-08": ["d1231-x<-2028-12-31"] });   // ① 배정이 같다
  same([...y.arrivals.values()].flat().filter((c) => c.observance.id === "d0106-epiphany").length, 1);        // ② 공현 옮겨 온 축일은 한 건
  same(t.pass(2028).departures.get("2028-12-31")[0].to, "2029-01-08");                // ④ 기원 연도 캐시의 to = 다음 해 이월로 옮겨 온 축일
  same([count(y.departures), count(y.arrivals) - seed.size], [1, 1]);                 // I-1 — 옮겨 간 축일 = 옮겨 온 축일 − 이월로 옮겨 온 축일
  assert.ok(![...t.pass(2028).arrivals.keys()].includes("2029-01-07"));               // 다음 해 배정은 2028 옮김 계산의 옮겨 온 축일에 섞이지 않는다
});

test("C-6.2-7 활성화 집합이 실제로 바뀔 때만 옮김 계산 캐시를 비운다 — 같은 연도의 결과가 바뀐다", () => {
  const t = passEngine(passTables([], [
    TMP("t-asc", "합성 승천", { kind: "easter_offset", days: 39 }, { season: "easter", type: "feast", transferable: true, transfer_to: "easter7_sunday" }),
  ]));
  same(cand(t.at("2026-05-14"), "t-asc").status, "proper");
  assert.strictEqual(t.e.setActivatedOptionals([]), false);   // 같은 집합 — 캐시를 그대로 쓴다
  assert.ok(t.cache().has(2026));
  assert.strictEqual(t.e.setActivatedOptionals(["t-asc"]), true);
  same(t.cache().size, 0);
  same([cand(t.at("2026-05-14"), "t-asc").status, officialId(t.at("2026-05-17"))], ["transferred_out", "t-asc"]);
  assert.strictEqual(t.e.setActivatedOptionals(new Set(["t-asc"])), false);
  assert.ok(t.cache().has(2026));
  assert.strictEqual(t.e.setActivatedOptionals([]), true);
  same(cand(t.at("2026-05-17"), "t-asc").status, "optional");
});

test("§6.5 옮김 계산은 순수하다 — 이월 배열을 바꾸지 않고, 정수가 아닌 연도는 throw(§2 ③ — 날짜 루프가 끝나지 않는다)", () => {
  const t = passEngine(passTables([MOV("d0101-x", "01.01")]));
  const arrived = [{ observance: { id: "d1231-y", kind: "sanctoral", name: "y", rank: "major_feast", precedence: 6, color: "white" }, status: "transferred_in", from: "2028-12-31" }];
  const seed = new Map([["2029-01-01", arrived]]);
  t.e.computeTransfers(t.index, 2029, seed, new Set());
  same(arrived.length, 1);   // 2029-01-01 에 다른 옮겨 온 축일이 더해져도 호출자의 배열은 그대로
  assert.throws(() => t.e.computeTransfers(t.index, NaN, new Map(), new Set()), /year must be an integer/);
});

// ── 5.7 프리로드 · 캐시 · 누락 (§3.4 · §4.9) ──

test("C-4.9-1 anchorCache / transferCache 분리 · 42칸 월간 뷰의 computus ≤ 3 · 캐시에는 이월을 받은 완전한 계산 결과만", () => {
  // 규칙 파생 메모(`movableOf`)는 인덱스에 붙어 앵커 계산을 건너뛰게 하므로 새 인덱스로 센다 — 프리로드 직후와 같은 처지
  const fresh = ctx.buildCalendarIndex(CAL_TABLES);
  const view = (from) => { for (let i = 0, d = from; i < 42; i++, d = ctx.addDays(d, 1)) ctx.resolveDateIn(fresh, d, ctx.transfersOf(fresh, Number(d.slice(0, 4)))); };
  vm.runInContext("anchorCache.clear(); spansCache.clear(); transferCache.clear();", ctx);
  // 2026년 12월 월간 뷰 — 2026-11-29(주일)부터 42칸, 2027-01-09 까지
  view("2026-11-29");
  const anchors = [...vm.runInContext("anchorCache", ctx).keys()].sort();
  assert.ok(anchors.length <= 3, anchors.join(","));
  same(anchors, [2025, 2026, 2027]);   // Y · Y+1 을 걸치고, Y 의 완전한 계산이 이월로 Y−1 앵커를 요구한다(§4.9)
  const passes = vm.runInContext("transferCache", ctx);
  same([...passes.keys()].sort(), [2026, 2027]);
  for (const p of passes.values()) same(Object.keys(p).sort(), ["arrivals", "defects", "departures", "optionals"]);
  assert.strictEqual(ctx.transfersOf(fresh, 2026), passes.get(2026));   // 같은 해는 같은 계산
  assert.ok(!passes.has(2025));   // 이월을 얻으려고 돌린 2025 임시 계산은 캐시에 없다 — 반쪽 항목이 없다
  // 한 해만 걸치는 달(2026년 6월 뷰 5.31~7.11)은 두 번 — Y−1 · Y
  const june = ctx.buildCalendarIndex(CAL_TABLES);
  vm.runInContext("anchorCache.clear(); spansCache.clear(); transferCache.clear();", ctx);
  for (let i = 0, d = "2026-05-31"; i < 42; i++, d = ctx.addDays(d, 1)) ctx.resolveDateIn(june, d, ctx.transfersOf(june, 2026));
  same([...vm.runInContext("anchorCache", ctx).keys()].sort(), [2025, 2026]);
  vm.runInContext("transferCache.clear();", ctx);   // 연도 키 캐시는 인덱스 하나용이다 — 뒤의 CAL 조회가 남의 계산을 읽지 않게
});

/** 공개 래퍼까지 실은 새 엔진 — 모듈 상태가 테스트마다 새로 선다. */
function loadEngine(fetchImpl) {
  const c = {
    Object, Array, Set, Map, String, Number, Boolean, Math, JSON, console, Error,
    parseInt, isNaN, Date, NaN, Promise, fetch: fetchImpl, setTimeout,
  };
  vm.createContext(c);
  vm.runInContext(STATE_PRELUDE + ' const DATA_DIR = "/data"; let calendarIndex = null; let calendarPromise = null;'
    + " let lectionaryIndex = null; let lectionaryPromise = null; const optionalMissing = new Set(); const optionalRetries = new Map();",
    c, { filename: "prelude" });
  vm.runInContext(SEASON_BLOCK, c, { filename: "season.js" });
  for (const b of ["LITURGICAL_CORE", "LITURGICAL_LOOKUP", "LITURGICAL_PRELOAD"]) {
    vm.runInContext(extractBlock(b, SOURCE), c, { filename: `liturgical-engine.js#${b}` });
  }
  return c;
}
const FILES = {
  sanctoral: CAL_TABLES.sanctoral, "temporal-feasts": CAL_TABLES.temporal, periods: CAL_TABLES.periods,
  "ordinal-weeks": CAL_TABLES.ordinalWeeks, "kasi-lunar": CAL_TABLES.kasi,
  "eucharist-readings": LEC_TABLES.readings, "eucharist-collects": LEC_TABLES.collects,
  commons: LEC_TABLES.commons, "half-verses": LEC_TABLES.halfVerses,
  "local-observances": LEC_TABLES.localObservances,
};
/** fetch 가짜 — 요청한 URL 을 적고, `fail` 에 든 파일은 500 으로 답한다. */
function fakeFetch(calls, fail = new Set()) {
  return (url) => {
    calls.push(url);
    const name = url.replace(/^\/data\/lectionary\//, "").replace(/\.json$/, "");
    return Promise.resolve({ ok: !fail.has(name) && name in FILES, json: () => Promise.resolve(FILES[name]) });
  };
}

test("C-3.4-1 프리로드 전 동기 API 는 명확한 메시지로 throw", () => {
  const e = loadEngine(fakeFetch([]));
  assert.throws(() => e.resolveDate("2026-01-25"), /preloadCalendar\(\) must be awaited before resolveDate\(\)/);
  assert.throws(() => e.findReadings({}, {}), /preloadLectionary\(\) must be awaited before findReadings\(\)/);
  assert.throws(() => e.findCollects({}), /preloadLectionary\(\) must be awaited before findCollects\(\)/);
  assert.throws(() => e.findHalfVerse("lps", 104, 35, "b"), /preloadLectionary\(\) must be awaited before findHalfVerse\(\)/);
  assert.throws(() => e.findDedications("2026-04-21"), /preloadLectionary\(\) must be awaited before findDedications\(\)/);
});

test("C-3.4-2 세례명의 성인이 지키는 축일은 월별 축일 표의 `saints`에서 찾는다 — 고르지 않았거나 목록에 없거나 업데이트 전의 표면 빈 집합(ADR-041 §5)", async () => {
  const e0 = loadEngine(fakeFetch([]));
  assert.throws(() => e0.findSaintFeasts("vmbkfb"), /preloadCalendar\(\) must be awaited before findSaintFeasts\(\)/);
  await e0.preloadCalendar();   // 합성 표에는 성인 목록이 없다 — 업데이트 전의 표와 같다
  assert.strictEqual(e0.findSaintFeasts("vmbkfb").size, 0);
  const saints = [
    { id: "vmbkfb", name: "베드로", title: "사도 성 베드로", feasts: ["d0629-사도-성-베드로와-바울로", "d0801-사도-성-베드로의-탈옥", 7] },
    { id: "k7m3qx", feasts: "d0101-x" }, null, { feasts: ["d0102-x"] }, { id: "k7m3qy", title: "가", feasts: [] }, { id: "k7m3qz", title: "나", feasts: [3, ""] },
    { id: "k7m3qw", feasts: ["d1106-레오나드"] }, { id: "k7m3qv", title: "", feasts: ["d1106-레오나드"] },   // 호칭이 없으면 설정 목록에 없으므로 싣지 않는다
  ];
  const files = { ...FILES, sanctoral: { ...CAL_TABLES.sanctoral, saints } };
  const e = loadEngine((url) => {
    const name = url.replace(/^\/data\/lectionary\//, "").replace(/\.json$/, "");
    return Promise.resolve({ ok: name in files, json: () => Promise.resolve(files[name]) });
  });
  await e.preloadCalendar();
  same([...e.findSaintFeasts("vmbkfb")], ["d0629-사도-성-베드로와-바울로", "d0801-사도-성-베드로의-탈옥"]);   // 글자가 아닌 값은 버린다
  for (const id of ["", "zzzzzz", "k7m3qx", "k7m3qy", "k7m3qz", "k7m3qw", "k7m3qv"]) assert.strictEqual(e.findSaintFeasts(id).size, 0, id);   // 축일이나 호칭이 없는 성인은 싣지 않는다
  assert.strictEqual(vm.runInContext("calendarIndex", e).saintFeasts.size, 1);
});

test("C-3.5-1 반절 경계 표는 독서 묶음과 함께 실리고 「책:장:절+상하」로 찾는다 — 없으면 null(절 전체를 그린다, 사용자 결정 2026-10-22)", async () => {
  const e = loadEngine(fakeFetch([]));
  await e.preloadLectionary();
  same(plain(e.findHalfVerse("lps", 104, 35, "b")), { bookId: "lps", chapter: 104, verse: 35, half: "b", line: 2, text: null });
  assert.strictEqual(e.findHalfVerse("gen", 12, 4, "a").text, "길을 옮겨 갔다.");
  assert.strictEqual(e.findHalfVerse("rom", 3, 22, "b").whole, true);
  assert.strictEqual(e.findHalfVerse("lps", 104, 35, "a"), null);    // 상은 표에 없다
  assert.strictEqual(e.findHalfVerse("gen", 12, 40, "a"), null);
  // 표가 비어 있거나 형식이 깨져도 인덱스는 선다 — 조회는 null
  assert.strictEqual(e.buildLectionaryIndex({ ...LEC_TABLES, halfVerses: null }).halfVerses.size, 0);
});

test("C-3.5-2 반절 경계 표를 받지 못해도 독서 묶음은 선다 — 절 전체로 그리고, 다음 진입마다 이 표만 뒤에서 다시 받는다(리뷰 2026-10-22 — 업데이트 뒤 처음 오프라인)", async () => {
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const calls = [];
  const fail = new Set(["half-verses"]);
  const e = loadEngine(fakeFetch(calls, fail));
  await e.preloadCalendar();
  const bundle = e.preloadLectionary();
  await bundle;                                                  // 거부하지 않는다
  assert.strictEqual(e.findHalfVerse("lps", 104, 35, "b"), null);  // 빈 표 — 반절 대신 절 전체
  const r = e.resolveDate("2026-01-25");
  assert.ok(Array.isArray(e.findReadings(r, r.candidates[0])));    // 독서는 그대로 찾는다
  // 다음 진입 — 묶음 promise는 그대로라 큰 표 넷을 다시 받지 않고, 반절 표만 뒤에서 다시 받는다(동시에 둘이 와도 한 번)
  calls.length = 0;
  assert.strictEqual(e.preloadLectionary(), bundle);
  assert.strictEqual(e.preloadLectionary(), bundle);
  await settle();
  same(calls, ["/data/lectionary/half-verses.json"]);
  assert.strictEqual(e.findHalfVerse("lps", 104, 35, "b"), null);  // 아직 못 받았다
  // 연결이 돌아오면 다음 진입이 받고, 그다음 조회부터 반절이 있다
  fail.clear();
  calls.length = 0;
  await e.preloadLectionary();
  await settle();
  same(calls, ["/data/lectionary/half-verses.json"]);
  assert.strictEqual(e.findHalfVerse("lps", 104, 35, "b").line, 2);
  // 다 받았으면 더 받지 않는다
  calls.length = 0;
  await e.preloadLectionary();
  await settle();
  assert.strictEqual(calls.length, 0);
});

test("C-3.5-3 본당 표는 독서 묶음과 함께 실리고 양력 월일로 찾는다 — 표의 차례, 교회 식별자와 축성일의 분류(없으면 null), 축성일이 없거나 종류가 다른 행은 뺀다(사용자 결정 2026-11-04)", async () => {
  const e = loadEngine(fakeFetch([]));
  await e.preloadLectionary();
  // 해와 상관없이 월일로 찾는다. 「북.」 성당도 그대로 낸다 — 빼는 일은 화면이 한다(lectionary.js dedicationLines)
  // 축성일 전례일의 분류는 표의 값 그대로이고, 없으면 null이다
  const bare = { rank: null, precedence: null, priority_group: null, color: null, common: null, transferable: false, transfer_to: null };
  const want = [
    { name: "가성당", kind: "consecration", church_id: "k7m3qx",
      rank: "major_feast", precedence: 4, priority_group: "C", color: "white", common: "dedication", transferable: false, transfer_to: null },
    { name: "나성당", kind: "blessing", church_id: "n4p8rt", ...bare },
    { name: "북.다성당", kind: "consecration", church_id: null, ...bare },
  ];
  same(plain(e.findDedications("2026-04-21")), want);
  same(plain(e.findDedications("1999-04-21")), want);
  same(plain(e.findDedications("2026-05-02")), [{ name: "라성당", kind: "consecration", church_id: "w2h9cd", ...bare }]);   // 종류가 다른 「바성당」은 뺀다
  same(plain(e.findDedications("2026-04-22")), []);
  same(plain(e.findDedications("2026-02-30")), []);                                          // 잘못된 날짜
  // 돌려준 배열을 고쳐도 인덱스는 그대로다
  e.findDedications("2026-04-21")[0].name = "바뀜";
  assert.strictEqual(e.findDedications("2026-04-21")[0].name, "가성당");
  // 표가 없거나 형식이 깨져도 인덱스는 선다 — 조회는 빈 배열
  assert.strictEqual(e.buildLectionaryIndex({ ...LEC_TABLES, localObservances: null }).dedications.size, 0);
  assert.strictEqual(e.buildLectionaryIndex({ ...LEC_TABLES, localObservances: { parishes: {} } }).dedications.size, 0);
});

test("교구 설립일 — 소속교회가 속한 교구의 설립일만 내고, 공통 본기도의 「교구(관구)」를 「교구」로 고른다(ADR-041 §6, 사용자 결정 2026-11-09)", async () => {
  const e = loadEngine(fakeFetch([]));
  await e.preloadLectionary();
  const of = (d, parish) => plain(e.findFoundings(d, parish)).map((f) => [f.level, f.name, f.date, f.year]);
  same(plain(e.findFoundings("2026-05-27", "k7m3qx")).map((f) => f.label), ["서울교구"]);
  // 5.27은 서울교구와 대전교구가 겹치지만 소속교회의 교구 것만 낸다
  same(of("2026-05-27", "k7m3qx"), [["diocese", "서울", "05.27", 1965]]);
  same(of("2027-05-27", "n4p8rt"), [["diocese", "대전", "05.27", 1965]]);
  same(of("2026-06-01", "w2h9cd"), [["diocese", "부산", "06.01", 1974]]);
  // 다른 날, 고르지 않음, 표에 없는 교회는 없다. 교구가 없는 교회(북한에 있던 성당)는 교구 설립일이 없다
  same([of("2026-06-01", "k7m3qx"), of("2026-05-27", ""), of("2026-05-27"), of("2026-05-27", "zzzzzz")], [[], [], [], []]);
  const north = e.buildLectionaryIndex({ ...LEC_TABLES, localObservances: { ...LEC_TABLES.localObservances,
    parishes: [{ church_id: "nrth22", name: "북.가성당", diocese: null, dedication: null }] } });
  same([north.parishDiocese.has("nrth22"), plain(e.findFoundingsIn(north, "05.27", "nrth22"))], [false, []]);
  // 관구 설립일은 소속교회와 무관하게 낸다
  same(of("2026-09-29", "k7m3qx"), [["province", "대한성공회", "09.29", 1992]]);
  // 실제 원문. 앞의 「{name}교구(관구)」와 뒤의 「교구(관구)」를 함께 고른다(사용자 확인 2026-11-05)
  const lix = e.buildLectionaryIndex({ ...LEC_TABLES, commons: { classes: { anniversary: { label: "교구·관구 설립일",
    collect: { text: "이곳에 {name}교구(관구)를 세우심을 감사하나이다. 이 교구(관구)를 기억하시고", ending: "A" }, readings: [] } } } });
  same(e.findFoundingsIn(lix, "05.27", "k7m3qx")[0].collect.text, "이곳에 서울교구를 세우심을 감사하나이다. 이 교구를 기억하시고");
  same(e.findFoundingsIn(lix, "05.27", "k7m3qx")[0].collect.id, "common:anniversary-diocese-서울");   // 관구 본기도와 겹치지 않는 식별자
  // 본당 표를 받지 못했거나 교구 행이 깨졌으면 없다
  for (const lo of [null, { parishes: [{ church_id: "k7m3qx", diocese: "서울" }], dioceses: [{ name: "서울", founded: "5.27" }] }]) {
    same(plain(e.findFoundingsIn(e.buildLectionaryIndex({ ...LEC_TABLES, localObservances: lo }), "05.27", "k7m3qx")), []);
  }
});

test("관구 설립일 — 본당 표의 province를 양력 월일로 찾고, 설립일 공통 본기도의 「교구(관구)」를 「관구」로 고른다(ADR-041 §6)", async () => {
  const e = loadEngine(fakeFetch([]));
  assert.throws(() => e.findFoundings("2026-09-29"), /preloadLectionary\(\) must be awaited before findFoundings\(\)/);
  await e.preloadLectionary();
  const [f] = e.findFoundings("2027-09-29");
  same([f.name, f.date, f.year], ["대한성공회", "09.29", 1992]);
  same([f.collect.id, f.collect.common, f.collect.ending, f.collect.text], ["common:anniversary-province-대한성공회", "anniversary", "A", "대한성공회"]);
  same(plain(e.findFoundings("2027-09-28")), []);
  same(plain(e.findFoundings("2026-02-30")), []);
  // 실제 원문 — 앞의 「{name}교구(관구)」와 뒤의 「교구(관구)」를 함께 고른다(사용자 결정 2026-11-05)
  const lix = e.buildLectionaryIndex({ ...LEC_TABLES, commons: { classes: { anniversary: { label: "교구·관구 설립일",
    collect: { text: "이곳에 {name}교구(관구)를 세우심을 감사하나이다. 이 교구(관구)를 기억하시고", ending: "A" }, readings: [] } } } });
  assert.strictEqual(e.findFoundingsIn(lix, "09.29")[0].collect.text, "이곳에 대한성공회 관구를 세우심을 감사하나이다. 이 관구를 기억하시고");
  // 공통 본기도가 없으면 줄만 있고 본기도는 없다. 표가 없거나 형식이 깨지면 관구 설립일이 없다
  assert.strictEqual(e.findFoundingsIn(e.buildLectionaryIndex({ ...LEC_TABLES, commons: { classes: {} } }), "09.29")[0].collect, null);
  for (const lo of [null, { parishes: [] }, { province: { name: "대한성공회", founded: "9.29" } }]) {
    same(plain(e.findFoundingsIn(e.buildLectionaryIndex({ ...LEC_TABLES, localObservances: lo }), "09.29")), []);
  }
});

test("C-3.5-4 본당 표를 받지 못해도 독서 묶음은 선다 — 축성일 줄 없이 그리고, 다음 진입마다 이 표만 뒤에서 다시 받는다", async () => {
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const calls = [];
  const fail = new Set(["local-observances", "half-verses"]);
  const e = loadEngine(fakeFetch(calls, fail));
  await e.preloadLectionary();                                   // 거부하지 않는다
  same(plain(e.findDedications("2026-04-21")), []);
  // 다음 진입 — 받지 못한 선택 표 둘만 다시 받는다(표마다 동시에 둘이 와도 한 번)
  calls.length = 0;
  fail.delete("local-observances");
  e.preloadLectionary();
  e.preloadLectionary();
  await settle();
  same(calls.slice().sort(), ["/data/lectionary/half-verses.json", "/data/lectionary/local-observances.json"]);
  assert.strictEqual(e.findDedications("2026-04-21").length, 3);  // 본당 표는 받았다
  assert.strictEqual(e.findHalfVerse("lps", 104, 35, "b"), null);  // 반절 표는 아직이다
  // 그다음 진입은 아직 못 받은 반절 표만 다시 받는다
  calls.length = 0;
  await e.preloadLectionary();
  await settle();
  same(calls, ["/data/lectionary/half-verses.json"]);
});

test("C-3.4-2 동시 프리로드는 파일당 fetch 1회 · 실패한 프리로드는 캐시되지 않고 재시도가 다시 fetch", async () => {
  const calls = [];
  const fail = new Set(["kasi-lunar", "commons"]);
  const e = loadEngine(fakeFetch(calls, fail));
  // 실패 — 두 묶음 다 거부되고 promise 가 비워진다
  await assert.rejects(e.preloadCalendar(), /lectionary\/kasi-lunar\.json/);
  await assert.rejects(e.preloadLectionary(), /lectionary\/commons\.json/);
  assert.strictEqual(vm.runInContext("calendarPromise", e), null);
  assert.strictEqual(vm.runInContext("lectionaryPromise", e), null);
  assert.throws(() => e.resolveDate("2026-01-25"), /preloadCalendar/);
  // 재시도 — 네트워크가 돌아오면 다시 fetch 한다(종전 promise 를 되던지지 않는다)
  fail.clear();
  calls.length = 0;
  const [a, b] = [e.preloadCalendar(), e.preloadCalendar()];
  assert.strictEqual(a, b);                                   // 동시 진입은 같은 promise
  const [c, d] = [e.preloadLectionary(), e.preloadLectionary()];
  assert.strictEqual(c, d);
  await Promise.all([a, c]);
  same(calls.slice().sort(), Object.keys(FILES).map((f) => `/data/lectionary/${f}.json`).sort());
  // 그 뒤의 호출은 fetch 를 더 내지 않는다
  await e.preloadCalendar();
  await e.preloadLectionary();
  assert.strictEqual(calls.length, Object.keys(FILES).length);
  assert.strictEqual(e.resolveDate("2026-01-25").candidates[0].observance.id, "d0125-paul");
});

test("C-2-2 「빈 결과」와 「아직 안 불러옴」을 뷰가 구별할 수 있다", async () => {
  const e = loadEngine(fakeFetch([]));
  await e.preloadCalendar();
  const r = e.resolveDate("2026-06-10");   // 합성 표에 아무 본문도 없는 연중 평일
  assert.throws(() => e.findReadings(r, r.candidates[0]), /preloadLectionary/);   // 안 불러옴 — throw
  await e.preloadLectionary();
  const empty = e.findReadings(r, r.candidates[0]);                              // 불러왔지만 없음 — 빈 배열
  assert.ok(Array.isArray(empty) && empty.length === 0);
  same(plain(e.findCollects(r)).map((x) => x.collects), [[]]);
  assert.strictEqual(e.resolveDate("2026-13-01"), null);                         // 잘못된 날짜는 null(throw 아님)
});

test("C-2-3 resolveDate 는 계산 범위(1583~9999) 밖에 null — 옮김 계산에 닿기 전에 돌려보낸다(0100년대에서 탭이 멈췄다)", async () => {
  const e = loadEngine(fakeFetch([]));
  await e.preloadCalendar();
  for (const d of ["1582-12-31", "0100-06-01", "0101-01-01", "1000-03-01"]) assert.strictEqual(e.resolveDate(d), null, d);
  assert.strictEqual(vm.runInContext("transferCache.size", e), 0, "범위 밖 날짜는 옮김 계산을 하지 않는다");
  // 범위 끝은 푼다 — 앞뒤 해(1582 · 10000)의 앵커에 기대는 날도 shift 가 실패하지 않는다
  for (const d of ["1583-01-01", "9999-12-31"]) assert.ok(e.resolveDate(d)?.official, d);
});

test("§4.9 캘린더 인덱스가 새로 서면 옮김 계산 캐시를 비운다", async () => {
  const e = loadEngine(fakeFetch([]));
  vm.runInContext("transferCache.set(1999, null)", e);
  await e.preloadCalendar();
  assert.strictEqual(vm.runInContext("transferCache.has(1999)", e), false);
});

// ── 지키는 날의 표(설계서 §7, ADR-044 §1, §3) ──

/** 손으로 만든 지키는 날. */
const KD = (date, o = {}) => ({ date, obs: "o", setId: null, track: null, name: "이름", colors: ["white"], ...o });

test("liturgicalYearSpan: 대림 1주일부터 다음 대림 1주일 전날까지", () => {
  const e = loadEngine(fakeFetch([]));
  same(plain(e.liturgicalYearSpan("2026-11-16")), { from: "2025-11-30", to: "2026-11-28" });
  same(plain(e.liturgicalYearSpan("2026-11-29")), { from: "2026-11-29", to: "2027-11-27" });
  same(plain(e.liturgicalYearSpan("2025-11-30")), { from: "2025-11-30", to: "2026-11-28" });
});

test("openDayIn · nextDayIn: 이번 전례년의 날, 없으면 오늘부터의 첫날 — 표가 아직 거기까지 세지 않았으면 undefined, 끝까지 없으면 null", () => {
  const e = loadEngine(fakeFetch([]));
  const table = {
    from: "2025-11-30", to: "2028-12-31", last: "2055-12-31",
    byId: new Map([
      ["a", [KD("2026-03-01", { setId: "a" }), KD("2029-02-25", { setId: "a" })]],
      ["b", [KD("2027-03-07", { setId: "b" })]],
      ["c", [KD("2026-04-15", { setId: "c" }), KD("2027-04-07", { setId: "c" })]],
    ]),
    byName: new Map(),
  };
  const today = "2026-11-16";
  // 지났어도 이번 전례년의 날이다
  assert.strictEqual(e.openDayIn(table, ["a"], today).date, "2026-03-01");
  // 이번 전례년에 없으면 오늘부터의 첫날
  assert.strictEqual(e.openDayIn(table, ["b"], today).date, "2027-03-07");
  // 여럿이면 이번 전례년에서 가장 이른 날
  assert.strictEqual(e.openDayIn(table, ["c", "a"], today).date, "2026-03-01");
  // 이번 전례년에 여러 번 지키면 오늘이나 그 뒤의 첫날, 모두 지났으면 첫날이다(사계재, 성 안드레아. ADR-044 「한 전례년에 여러 번 오는 날」)
  const ember = { ...table, byId: new Map([["e", ["2026-02-25", "2026-02-27", "2026-02-28", "2027-02-17"].map((d) => KD(d, { setId: "e" }))]]) };
  assert.strictEqual(e.openDayIn(ember, ["e"], "2026-02-26").date, "2026-02-27");
  assert.strictEqual(e.openDayIn(ember, ["e"], "2026-02-27").date, "2026-02-27", "오늘이면 오늘");
  assert.strictEqual(e.openDayIn(ember, ["e"], today).date, "2026-02-25");
  // 표가 2028년까지라 2029년의 날은 아직 모른다
  assert.strictEqual(e.nextDayIn(table, ["a"], today), undefined);
  assert.strictEqual(e.nextDayIn(table, ["c"], today).date, "2027-04-07");
  assert.strictEqual(e.nextDayIn(table, ["c"], "2026-01-01").date, "2026-04-15");
  // 이번 전례년을 다 세지 않았으면 모른다
  assert.strictEqual(e.openDayIn({ ...table, to: "2026-06-30" }, ["a"], today), undefined);
  // 표의 끝(표가 시작하는 해부터 30년 뒤, 2026-11-18)까지 셌는데 없으면 null
  const full = { ...table, to: "2055-12-31" };
  assert.strictEqual(e.nextDayIn(full, ["nope"], today), null);
  assert.strictEqual(e.openDayIn(full, ["nope"], today), null);
});

test("christmasNamesIn: 성탄 평일의 화면 이름은 이번 전례년의 그 이름의 날에서 계산한다(ADR-044 §3)", () => {
  const e = loadEngine(fakeFetch([]));
  const wed = (date, setId) => KD(date, { obs: "grid:christmas-x-weekday-wed", setId, name: "성탄 1주 수요일" });
  const table = {
    from: "2025-11-30", to: "2050-12-31", last: "2055-12-31", byId: new Map(),
    byName: new Map([["성탄 1주 수요일", [wed("2025-12-31", "d1231"), wed("2026-12-30", "d1230")]]]),
  };
  // 다가오는 2026-12-30이 아니라 이번 전례년(2025-11-30부터)의 2025-12-31이다. 대림 1주일부터는 새 전례년의 이름이다
  same(plain([...e.christmasNamesIn(table, "2026-11-16")]), [["d1231", "성탄 1주 수요일"]]);
  same(plain([...e.christmasNamesIn(table, "2026-11-29")]), [["d1230", "성탄 1주 수요일"]]);
  assert.strictEqual(e.christmasNamesIn({ ...table, to: "2026-11-27" }, "2026-11-16"), null, "이번 전례년을 다 세지 않았다");
});

test("findReadingDay · findChristmasNames · readingLabel: 프리로드 뒤에 지키는 날의 표로 찾는다(ADR-044 §1, §3)", async () => {
  const e0 = loadEngine(fakeFetch([]));
  await assert.rejects(e0.findReadingDay(["d0125-paul-s1"], "2026-11-16"), /preloadLectionary\(\) must be awaited before keptDaysThrough\(\)/);
  assert.throws(() => e0.readingLabel("d0125-paul-s1", "first"), /preloadLectionary\(\) must be awaited before readingLabel\(\)/);

  const e = loadEngine(fakeFetch([]));
  await Promise.all([e.preloadCalendar(), e.preloadLectionary()]);
  // 해마다 같은 독서도 지났어도 이번 전례년의 날이다(ADR-044 §1). `from`을 주면 그날부터의 첫날이다
  const open = plain(await e.findReadingDay(["d0125-paul-s1"], "2026-11-16"));
  same([open.date, open.obs, open.setId, open.name], ["2026-01-25", "d0125-paul", "d0125-paul-s1", "사도 성 바울로의 회심"]);
  assert.strictEqual((await e.findReadingDay(["d0125-paul-s1"], "2026-01-25")).date, "2026-01-25", "오늘이면 오늘");
  // 해에 따라 다른 독서는 지났어도 이번 전례년의 날이다(대림 1주일 가해는 2025-11-30)
  assert.strictEqual((await e.findReadingDay(["advent-1-sun-A"], "2026-11-16")).date, "2025-11-30");
  assert.strictEqual((await e.findReadingDay(["d0125-paul-s1"], "2026-11-16", "2026-11-16")).date, "2027-01-25");
  // 표가 시작하기 전의 `from`은 표 없이 찾는다
  assert.strictEqual((await e.findReadingDay(["d0125-paul-s1"], "2026-11-16", "2024-01-01")).date, "2024-01-25");
  // 성탄 평일의 이름은 전례년마다 다르다: 12월 31일 독서는 2026 전례년(2025년 12월)에 성탄 1주 수요일, 2027 전례년에 성탄 1주 목요일
  assert.strictEqual((await e.findChristmasNames("2026-11-16")).get("d1231-xmas-week"), "성탄 1주 수요일");
  assert.strictEqual((await e.findChristmasNames("2026-11-29")).get("d1231-xmas-week"), "성탄 1주 목요일");
  // 그 이름으로 찾은 줄은 줄의 세트로 찾아 이번 전례년의 그날을 연다
  const named = plain(await e.findReadingDay(["d1231-xmas-week"], "2026-11-16"));
  same([named.date, named.setId, named.name], ["2025-12-31", "d1231-xmas-week", "성탄 1주 수요일"]);
  // 독서 표기는 엔진이 읽은 독서 표에서 꺼낸다(날짜, 이름, 격자의 행 모두)
  assert.strictEqual(e.readingLabel("d0125-paul-s1", "gospel"), "d0125-paul-s1:gospel");
  assert.strictEqual(e.readingLabel("ordinary-3-sun-A-t1", "first"), "ordinary-3-sun-A-t1:first");
  assert.strictEqual(e.readingLabel("d0125-paul-s1", "second"), null);
  assert.strictEqual(e.readingLabel("nope", "first"), null);
});

test("findReadingDay: 화면을 떠났으면 표를 더 세지 않고, 표 밖의 먼 `from`은 표를 늘리지 않고 그해부터 찾는다(ADR-044 §4, 2026-11-18)", { timeout: 20_000 }, async () => {
  const e = loadEngine(fakeFetch([]));
  await Promise.all([e.preloadCalendar(), e.preloadLectionary()]);
  const tableTo = () => vm.runInContext("keptDayTable ? keptDayTable.to : ''", e);
  // 없는 독서는 표의 끝(이번 전례년의 첫 해 2025년부터 30년 뒤, 2055년 끝)까지 세야 없다는 것을 안다. 화면을 떠났으면 처음 센 데서 그친다
  assert.strictEqual(await e.findReadingDay(["nope"], "2026-11-16", "2026-11-16", () => true), null);
  const first = tableTo();
  assert.ok(first < "2030-01-01", first);
  // 표의 끝 뒤의 from(연도를 붙인 검색이 여는 먼 해)은 표를 늘리지 않고 그해부터 한 해씩 찾는다. 2050년 뒤의 날도 찾는다
  assert.strictEqual((await e.findReadingDay(["d0125-paul-s1"], "2026-11-16", "2060-01-01")).date, "2060-01-25");
  assert.strictEqual(tableTo(), first, "표 밖의 from은 표를 늘리지 않는다");
  // 떠나지 않았으면 표의 끝까지 센다
  assert.strictEqual(await e.findReadingDay(["nope"], "2026-11-16", "2026-11-16"), null);
  assert.strictEqual(tableTo(), "2055-12-31");
  // 표의 끝 가까이의 from도 그해부터 30년을 찾는다. 표의 끝(2055년) 뒤의 날은 표 없이 이어 찾는다(코드 리뷰 2026-11-18)
  assert.strictEqual((await e.findReadingDay(["d0125-paul-s1"], "2026-11-16", "2055-12-01")).date, "2056-01-25");
  assert.strictEqual(tableTo(), "2055-12-31", "표를 끝 너머로 늘리지 않는다");
});

test("지키는 날의 표: 전례년이 표의 끝을 넘어도 답을 낸다 — 표의 끝에서 멈추지 않고, 캘린더의 마지막 해(9999년)에서도 끝난다(코드 리뷰 2026-11-16)", { timeout: 20_000 }, async () => {
  const e = loadEngine(fakeFetch([]));
  // 전례년이 대림 1주일(11.27)부터 이듬해 12월까지라 표의 끝(그해 12-31)보다 늦은 경우
  const table = { from: "2050-11-27", to: "2050-12-31", last: "2050-12-31", byId: new Map([["a", [KD("2050-12-25", { setId: "a" })]]]), byName: new Map() };
  assert.strictEqual(e.openDayIn(table, ["nope"], "2050-12-01"), null);
  assert.strictEqual(e.openDayIn(table, ["a"], "2050-12-01").date, "2050-12-25");
  same(plain([...e.christmasNamesIn(table, "2050-12-01")]), []);
  // 프리로드를 거친 공개 함수: 2050년 뒤의 날도 찾고(2026-11-18), 캘린더의 마지막 해에서는 그 뒤를 찾지 않고 끝난다
  await Promise.all([e.preloadCalendar(), e.preloadLectionary()]);
  assert.strictEqual((await e.findReadingDay(["d0125-paul-s1"], "2050-12-01")).date, "2051-01-25");
  assert.strictEqual(await e.findReadingDay(["d0125-paul-s1"], "9999-12-01"), null, "10000-01-25는 계산 범위 밖이다");
  assert.ok((await e.findChristmasNames("9999-12-01")) instanceof Map);
});

test("findKeptDays: 구간 안에 지키는 날을 모두 날짜 차례로, 같은 날은 한 번(해마다 같은 독서 줄의 다음 전례년, ADR-044 §1)", async () => {
  const e = loadEngine(fakeFetch([]));
  await Promise.all([e.preloadCalendar(), e.preloadLectionary()]);
  const dates = async (ids, from, to, stale) => plain(await e.findKeptDays(ids, "2026-11-16", from, to, stale)).map((d) => d.date);
  same(await dates(["d0125-paul-s1"], "2025-11-30", "2027-11-27"), ["2026-01-25", "2027-01-25"]);
  same(await dates(["d0125-paul-s1", "d0125-paul"], "2025-11-30", "2027-11-27"), ["2026-01-25", "2027-01-25"], "세트와 전례일이 같은 날");
  same(await dates(["d0125-paul-s1"], "2026-02-01", "2026-12-31"), []);
  same(await dates(["nope"], "2025-11-30", "2027-11-27"), [], "지키는 날이 없으면 빈 배열");
});

test("findReadingDay: 표보다 이른 `from`을 한 해씩 찾다가 화면을 떠났으면 그친다(코드 리뷰 2026-11-16)", async () => {
  const e = loadEngine(fakeFetch([]));
  await Promise.all([e.preloadCalendar(), e.preloadLectionary()]);
  let asked = 0;
  const stale = () => { asked += 1; return true; };
  assert.strictEqual(await e.findReadingDay(["nope"], "2026-11-16", "2000-01-01", stale), null);
  assert.strictEqual(asked, 1, "첫 해를 찾은 뒤 물었다");
});
