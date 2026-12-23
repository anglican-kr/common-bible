// ── calendar 뷰 모델 ↔ 실데이터 대조 — data/ 서브모듈이 있어야 돈다 ───────────
// Run with: node --test tests/unit/calendar.data.test.js
//
// **공개 저장소의 필수 `Unit tests` 잡에서는 돌지 않는다**(설계서 §7 — 서브모듈이 없다).
// lectionary.data.test.js 와 같은 자리 — engine-data.yml · sync-data.yml 양쪽에 등록돼 돈다.
// 합성 재료로 잡을 수 있는 것은 calendar.test.js 에 둔다. 여기서는 실제 정의 표 위에서 엔진이 낸
// `ResolvedDate` 를 월간 표 모델(`buildWeek` · `calendarDay`)에 넣어 A2 계획의 날짜 예(사용자 결정
// 2026-10-15 — coding-pitfalls §24)가 실제 날짜에서 그렇게 보이는지, 그리고 42칸 월간 표가 엔진의 연도
// 캐시를 지키는지(설계서 §4.9 「computus 최대 세 번」 — 검토 문서 C-4.9-1) 본다. 캘린더 묶음(정의 표 5종)만
// 쓴다 — 달력은 독서 묶음을 받지 않는다(설계서 §3.5).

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

const ctx = {
  Object, Array, Set, Map, String, Number, Boolean, Math, JSON, console, Error,
  parseInt, isNaN, Date, NaN, URLSearchParams,
  isFormerNorthChurch,
};
vm.createContext(ctx);
vm.runInContext("const anchorCache = new Map(); const spansCache = new Map(); const transferCache = new Map(); const activatedOptionals = new Set();",
  ctx, { filename: "prelude" });
vm.runInContext(SEASON_BLOCK, ctx, { filename: "season.js" });
vm.runInContext(extractBlock("LITURGICAL_CORE", ENGINE_SOURCE), ctx, { filename: "liturgical-engine.js" });
vm.runInContext(extractBlock("LITURGICAL_LOOKUP", ENGINE_SOURCE), ctx, { filename: "liturgical-engine.js#lookup" });
vm.runInContext(extractBlock("VERSE_SPEC", VERSE_SPEC_SOURCE), ctx, { filename: "verse-spec.js" });
vm.runInContext(extractBlock("LECTIONARY_MODEL", LECTIONARY_SOURCE), ctx, { filename: "lectionary.js" });
vm.runInContext(extractBlock("CALENDAR_MODEL", CALENDAR_SOURCE), ctx, { filename: "calendar.js" });

const LECTIONARY = path.join(ROOT, "data", "lectionary");
// 체크아웃 여부만 본다(liturgical-engine.data.test.js 와 같은 이유).
const haveData = fs.existsSync(LECTIONARY);
const SKIP = haveData ? false : "data/ 서브모듈 미체크아웃 — 로컬과 engine-data.yml·sync-data.yml 에서 돈다";
const read = (p) => JSON.parse(fs.readFileSync(path.join(LECTIONARY, p), "utf8"));
const plain = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
// vm 이 만든 배열 · 객체는 realm 이 달라 deepStrictEqual 이 프로토타입에서 틀린다 — 양쪽을 정규화한다.
const same = (a, b, msg) => assert.deepStrictEqual(plain(a), plain(b), msg);
/** 캘린더 색(`{ code, or }`) 목록의 색 코드. */
const codes = (colors) => colors.map((c) => c.code);

const TABLES = () => ({
  sanctoral: read("sanctoral.json"), temporal: read("temporal-feasts.json"), periods: read("periods.json"),
  ordinalWeeks: read("ordinal-weeks.json"), kasi: read("kasi-lunar.json"),
});
let cal = null;
const index = () => (cal ??= ctx.buildCalendarIndex(TABLES()));
/** 브라우저의 엔진 `resolveDate` 와 같은 조합(liturgical-engine.js `resolveDate`). */
const resolve = (d) => ctx.resolveDateIn(index(), d, ctx.transfersOf(index(), Number(d.slice(0, 4))));
const day = (d) => ctx.calendarDay(d, resolve(d));
const others = (d) => d.others.map((o) => o.name + o.suffix + (o.away ? " [away]" : ""));

// ── A2 계획의 날짜 예(사용자 결정 2026-10-15) ────────────────────────────────

test("2026-09-29 — 칸은 대표 하나(성 미카엘과 모든 천사들), 줄에는 대한성공회 설립기념일도", { skip: SKIP }, () => {
  const d = day("2026-09-29");
  assert.strictEqual(d.cellName, "성 미카엘과 모든 천사들");
  same(others(d), ["대한성공회 설립기념일"]);
  same(codes(d.colors), ["white"]);
});

test("사계재 — 2026-09-18 금(격자가 대표)은 칸 「추계재」 자색, 09-16 니니안(축일이 대표)도 칸은 「추계재」이고 자 · 백 병기", { skip: SKIP }, () => {
  const fri = day("2026-09-18");
  assert.strictEqual(fri.cellName, "추계재");
  assert.strictEqual(fri.primary.name, "연중 24주 금요일");
  same(codes(fri.colors), ["violet"]);
  const wed = day("2026-09-16");
  assert.strictEqual(wed.cellName, "추계재");   // 주요축일이 아닌 성인 축일은 칸에 적지 않는다(사용자 결정 2026-12-02)
  assert.strictEqual(wed.primary.name, "니니안");
  same(others(wed), ["추계재"]);
  same(codes(wed.colors), ["violet", "white"]);
  // 목록 줄도 그날의 색이다. 전례독서 머리는 고른 독서의 색 하나(백색)이지만 줄은 [자, 백]이다(사용자 결정 2026-12-01)
  same(rowOf("2026-09-16").colors.map((c) => c.code), ["violet", "white"]);
  same(rowOf("2027-09-15").colors.map((c) => c.code), ["violet", "white"]);
});

test("목록 줄 — 사계재는 제목 아래 첫 줄이고, 성인 축일과 소재일, 축성의 줄보다 위다(사용자 결정 2026-12-02, ADR-060 §2)", { skip: SKIP }, () => {
  const lines = (r) => [r.title, ...r.embers, ...r.feasts, r.meta.join(" · "), ...r.lines].filter(Boolean);
  same(lines(rowOf("2026-12-16")), ["성직자의 성소를 위한 동계재", "소재일 · 석포리성당 축성"]);
  same(lines(rowOf("2026-12-18")), ["성탄 7일 전", "성직후보자의 성소를 위한 동계재", "수도자의 성소를 위한 동계재", "소재일 · 안산성당 축성"]);
  // 성인 축일과 겹친 날도 사계재가 먼저다. 월간 칸의 이름(「추계재」)과 색 점의 차례(자, 백)와 같다
  same(lines(rowOf("2026-09-16")), ["성직자의 성소를 위한 추계재", "니니안(갈로웨이의 주교, 픽트의 선교사, 432년경)", "소재일 · 넙성성당, 의정부양주성당 축성"]);
  // 기념일 같은 그 밖의 줄은 그대로 아래다
  same(lines(rowOf("2029-12-21")), ["성탄 4일 전", "성직후보자의 성소를 위한 동계재", "수도자의 성소를 위한 동계재", "소재일", "대한성공회 첫 한인 사제 김희준 서품(1915년)"]);
});

test("2.14 발렌틴(적색)과 키릴과 메토디우스(백색) — 칸과 목록 줄은 두 성인의 색 「적색 또는 백색」, 춘계재와 겹친 해는 자색도(사용자 결정 2026-12-01, known-issues §92)", { skip: SKIP }, () => {
  const pairs = (colors) => colors.map((c) => [c.code, c.or]);
  same(pairs(day("2026-02-14").colors), [["red", false], ["white", true]]);
  same(pairs(day("2035-02-14").colors), [["violet", false], ["red", false], ["white", true]]);
  same(pairs(day("2046-02-14").colors), [["violet", false], ["red", false], ["white", true]]);
  same(pairs(rowOf("2026-02-14").colors), [["red", false], ["white", true]]);
  same(pairs(rowOf("2035-02-14").colors), [["violet", false], ["red", false], ["white", true]]);
  assert.ok(rowOf("2035-02-14").label.includes("자색 · 적색 또는 백색"), rowOf("2035-02-14").label);
  // 성인이 하나뿐인 3.1(삼일절이 대표, 데이빗)은 그날의 색 하나다
  same(codes(day("2027-03-01").colors), [resolve("2027-03-01").color]);
});

test("2027-07-26 — 옮겨 온 야고보가 칸 이름, 줄에 「7월 25일에서 옮겨 옴」 · 기념만 하는 안나와 요아킴은 이름만", { skip: SKIP }, () => {
  const d = day("2027-07-26");
  assert.strictEqual(d.cellName, "사도 성 장 야고보");
  assert.strictEqual(d.primary.suffix, " · 7월 25일에서 옮겨 옴");
  same(others(d), ["안나와 요아킴"]);
  same(codes(d.colors), ["red"]);
});

test("선택 봉헌 — 2026-05-17 칸은 「부활7주」, 줄에 「승천대축일 · 5월 14일에서 옮겨 지킬 수 있음」; 08-09 평화통일주일 · 주의 변모", { skip: SKIP }, () => {
  const d = day("2026-05-17");
  assert.strictEqual(d.cellName, "부활7주");
  same(others(d), ["승천대축일 · 5월 14일에서 옮겨 지킬 수 있음"]);
  const aug = day("2026-08-09");
  assert.strictEqual(aug.cellName, "연중19주");
  same(others(aug), ["평화통일주일", "주의 변모 · 8월 6일에서 옮겨 지킬 수 있음"]);
});

test("옮겨 간 축일 — 2026-10-18 칸 「연중29주」, 루가는 줄에서 흐리게 「→ 10월 19일」; 10-19 칸은 루가", { skip: SKIP }, () => {
  const d = day("2026-10-18");
  assert.strictEqual(d.cellName, "연중29주");
  same(others(d), ["성 루가 · → 10월 19일 [away]"]);
  const mon = day("2026-10-19");
  assert.strictEqual(mon.cellName, "성 루가");
  assert.strictEqual(mon.primary.suffix, " · 10월 18일에서 옮겨 옴");
});

test("전례년 경계(미결3) — 2026-11-29 대림 1주일에 「나해 시작」, 칸 「대림1주」; 11-28 · 12-06 에는 없다", { skip: SKIP }, () => {
  const d = day("2026-11-29");
  assert.strictEqual(d.yearStart, "나해 시작");
  assert.strictEqual(d.cellName, "대림1주");
  assert.strictEqual(day("2026-11-28").yearStart, null);
  assert.strictEqual(day("2026-12-06").yearStart, null);
  // 해마다 대림 1주일 하루만 — 2025 ~ 2030
  for (let y = 2025; y <= 2030; y++) {
    const starts = [];
    for (let d2 = `${y}-01-01`; d2 <= `${y}-12-31`; d2 = ctx.addDays(d2, 1)) if (day(d2).yearStart) starts.push(d2);
    same(starts, [ctx.advent1Date(y)], String(y));
  }
});

test("성지주일의 축일은 주간과 목록 줄에 보통 글로, 성주간 평일의 축일은 흐린 「· 생략」으로 보인다 — 2027-03-21 · 2035-03-21 토마스 크랜머(사용자 결정 2026-11-07)", { skip: SKIP }, () => {
  const palm = day("2027-03-21");
  assert.strictEqual(palm.cellName, "성지주일");
  const kept = palm.others.find((o) => o.name === "토마스 크랜머");
  assert.deepStrictEqual([kept.suffix, kept.away], ["", false]);
  const omitted = day("2035-03-21").others.find((o) => o.name === "토마스 크랜머");
  assert.deepStrictEqual([omitted.suffix, omitted.away], [" · 생략", true]);
});

test("고유명 평일 — 2026-03-30 성주간 월요일 · 2026-02-19 재의 수요일 후 목요일은 격자여도 칸 이름이 있다", { skip: SKIP }, () => {
  assert.strictEqual(day("2026-03-30").cellName, "성주간 월요일");
  assert.strictEqual(day("2026-02-19").cellName, "재의 수요일 후 목요일");
  assert.strictEqual(day("2026-03-03").cellName, "");   // 번호 있는 사순 평일
});

test("저녁 전례 — 평일 12.24 칸은 이름 없이, 12.25 칸은 성탄대축일이고 대표는 성탄 낮, 성 토요일 칸은 「성 토요일」(PR #349 — R-6.1-evening, ADR-083)", { skip: SKIP }, () => {
  // 평일 12.24 칸이 저녁 전례 「성탄 밤」 이름에 그날 색(자) 점을 달던 결함(PR #349 리뷰)이 있었다. 성탄 밤은 이제 12.25 그날의 후보다(ADR-083 §1)
  for (let y = 2025; y <= 2034; y++) {
    const eve = `${y}-12-24`;
    const d = day(eve);
    assert.ok(!others(d).some((o) => o.startsWith("성탄 밤")), `${eve} ${others(d)}`);
    assert.strictEqual(d.cellName, d.weekday === 0 ? "대림4주" : "", eve);   // 주일이면 대림 4주일
    // 12.25는 12.24가 주일인 해(2028)에도 본다
    const xmas = day(`${y}-12-25`);
    // 칸은 감사성찬례 이름 대신 축일 이름 하나다(사용자 결정 2026-12-15, ADR-083 §3). 그날의 대표는 성탄 낮 그대로다
    same([xmas.cellName, xmas.cellTitle, codes(xmas.colors), xmas.primary.name], ["성탄대축일", "성탄대축일", ["white"], "성탄 낮"], `${y}-12-25`);
    assert.ok(["성탄 밤", "성탄 새벽"].every((n) => others(xmas).includes(n)), `${y}-12-25 ${others(xmas)}`);
    assert.ok(ctx.dayAriaLabel(xmas, false).includes("성탄대축일"), ctx.dayAriaLabel(xmas, false));
  }
  for (const sat of ["2026-04-04", "2027-03-27", "2042-04-05"]) {
    const d = day(sat);
    assert.strictEqual(d.cellName, "성 토요일", sat);
    same(codes(d.colors), ["red"], sat);
  }
});

test("기념일 — 2026-04-05 는 부활대축일이 칸, 마틴 루터 킹은 줄에 「· 기념일」 · 2026-01-01 세계평화를 위한 기도일은 축일이라 상태 표시가 없다", { skip: SKIP }, () => {
  const easter = day("2026-04-05");
  assert.strictEqual(easter.cellName, "부활대축일");
  same(others(easter), ["마틴 루터 킹 · 기념일"]);
  // 기도서 월별 축일의 바탕체(축일) — 거룩한 이름 예수와 해마다 같은 날이라 밀린 것이 아니다(동시 봉헌, 사용자 결정 2026-10-24)
  const jan1 = day("2026-01-01");
  assert.strictEqual(jan1.cellName, "거룩한 이름 예수");
  same(others(jan1), ["세계평화를 위한 기도일"]);
});

// ── 전수: 2025 ~ 2027 의 모든 달 ─────────────────────────────────────────────

/** 그 달 1일이 있는 주부터 여섯 주의 칸 — 월간 표가 그 달을 열 때 처음 보이는 주들(ADR-093 §1). 독서 묶음 없이(줄이 null) 그린다. */
const monthCells = (y, m, today, res, rowOf = () => null) => {
  const first = ctx.toKey(y, m, 1);
  const sunday = ctx.gridDate(first, -ctx.dayOfWeek(first));
  return Array.from({ length: 6 }, (_, w) => ctx.buildWeek(ctx.gridDate(sunday, w * 7), today, res, rowOf)).flat();
};

test("2025 ~ 2027 의 모든 월간 표 — 그달 칸은 링크 · 색이 있고, 주일 칸에는 이름이 있다, 칸 이름은 두 줄 폭을 크게 넘지 않는다", { skip: SKIP }, () => {
  let longest = "";
  for (let y = 2025; y <= 2027; y++) {
    for (let m = 1; m <= 12; m++) {
      const key = `${y}-${String(m).padStart(2, "0")}`;
      const cells = monthCells(y, m, "2026-10-15", resolve);
      assert.strictEqual(cells.length, 42);
      for (const c of cells.filter((x) => x.month === key)) {
        assert.strictEqual(c.href, `/lectionary/${c.date}?office=auto`, c.date);   // 칸은 그날의 전례독서로 간다(ADR-093 §3)
        assert.ok(c.colors.length >= 1 && c.colors.every((k) => ["white", "red", "green", "violet"].includes(k.code)), `${c.date} ${codes(c.colors)}`);
        if (c.weekday === 0) assert.ok(c.cellName, `${c.date} 주일 칸 이름이 비었다`);
        assert.ok(c.primary, `${c.date} 대표 없음`);
        if (c.cellName.length > longest.length) longest = c.cellName;
      }
    }
  }
  // 칸은 폰에서 한 줄 약 4글자 · 두 줄 — 그보다 긴 이름은 말줄임된다(전체 이름은 title · 링크 이름). 극단값만 지킨다.
  assert.ok(longest.length <= 40, longest);
});

test("2025 ~ 2027 — 칸에 보이는 이름은 늘 그 칸의 링크 이름 안에 있다(WCAG 2.5.3 Label in Name — PR #348 리뷰)", { skip: SKIP }, () => {
  // 대표 이름을 링크 이름에 싣던 때는 사계재 · 기념일을 보이는 격자 평일 칸 54곳과 주일 칸 128곳(「연중24주」 ↔ 「연중 24주일」)이 어긋났다.
  let named = 0;
  for (let y = 2025; y <= 2027; y++) {
    for (let m = 1; m <= 12; m++) {
      const key = `${y}-${String(m).padStart(2, "0")}`;
      for (const c of monthCells(y, m, "2026-10-15", resolve)) {
        if (c.month !== key || !c.cellName) continue;
        named++;
        assert.ok(c.label.includes(c.cellName), `${c.date}: 「${c.cellName}」 ⊄ 「${c.label}」`);
      }
    }
  }
  assert.ok(named >= 300, `이름 단 칸 ${named}`);   // 2026-12-02부터 주요축일이 아닌 성인 축일과 기념일은 이름이 없어 356칸이다
  assert.strictEqual(ctx.dayAriaLabel(day("2026-09-18"), false), "9월 18일 금요일, 추계재, 자색");
  assert.strictEqual(ctx.dayAriaLabel(day("2026-09-13"), false), "9월 13일 일요일, 연중24주, 녹색");
});

test("42칸 월간 표가 엔진 연도 캐시를 지킨다 — 해를 걸친 2026년 12월은 앵커 세 해(2025 · 2026 · 2027), 6월은 두 해(설계서 §4.9 · C-4.9-1)", { skip: SKIP }, () => {
  // 규칙 파생 메모(`movableOf`)가 인덱스에 붙어 있어 새 인덱스로 센다 — 프리로드 직후와 같은 처지
  const fresh = ctx.buildCalendarIndex(TABLES());
  const resolveFresh = (d) => ctx.resolveDateIn(fresh, d, ctx.transfersOf(fresh, Number(d.slice(0, 4))));
  vm.runInContext("anchorCache.clear(); spansCache.clear(); transferCache.clear();", ctx);
  monthCells(2026, 12, "2026-10-15", resolveFresh);
  same([...vm.runInContext("anchorCache", ctx).keys()].sort(), [2025, 2026, 2027]);
  const june = ctx.buildCalendarIndex(TABLES());
  vm.runInContext("anchorCache.clear(); spansCache.clear(); transferCache.clear();", ctx);
  monthCells(2026, 6, "2026-10-15", (d) => ctx.resolveDateIn(june, d, ctx.transfersOf(june, Number(d.slice(0, 4)))));
  same([...vm.runInContext("anchorCache", ctx).keys()].sort(), [2025, 2026]);
  // 연도 키 캐시는 인덱스 하나용이다 — 뒤의 조회가 남의 인덱스로 만든 옮김 계산을 읽지 않게
  vm.runInContext("transferCache.clear();", ctx);
});

// ── 목록 줄 — 실제 표 위의 전례독서 모델(사용자 결정 2026-11-07, ADR-038 §2 「목록 보기」) ──

let lecIndex = null;
const lec = () => (lecIndex ??= ctx.buildLectionaryIndex({
  readings: read("eucharist-readings.json"), collects: read("eucharist-collects.json"),
  commons: read("commons.json"), localObservances: read("local-observances.json"),
}));
/** 공개 래퍼(`lectionaryModelOf`)와 같은 조합의 전례독서 모델. `parish`는 설정 「소속교회」의 교회 식별자, `saint`는 「세례명」의 성인 식별자다. */
function headModel(d, parish = "", saint = "", obs = null) {
  const r = resolve(d);
  const cache = new Map();
  const groupsOf = (c) => {
    if (!cache.has(c.observance.id)) cache.set(c.observance.id, ctx.findReadingsIn(lec(), index(), r, c));
    return cache.get(c.observance.id);
  };
  const key = `${d.slice(5, 7)}.${d.slice(8, 10)}`;
  const dedications = lec().dedications.get(key) || [];
  const mine = ctx.myDedicationOf(dedications, parish);
  const collects = ctx.findCollectsIn(lec(), index(), mine ? { ...r, candidates: [mine.candidate, ...r.candidates] } : r);
  return ctx.buildLectionaryModel(r, { obs, track: null, set: null, collect: null }, groupsOf, collects, null,
    dedications, false, ctx.findFoundingsIn(lec(), key, parish), mine, new Set((saint && index().saintFeasts.get(saint)) || []));
}
/** 그날이 속한 주의 이름 — 목록이 주일을 함께 풀어 정한다(ADR-060 §2). */
const weekOf = (d) => {
  const sunday = ctx.addDays(d, -ctx.dayOfWeek(d));
  return ctx.weekLabelOf(resolve(d), () => resolve(sunday), () => resolve(ctx.addDays(sunday, 1)));
};
/** 그날 따로 드리는 다른 감사성찬례의 모델 — 목록(`renderListView`)처럼 그 전례일을 처음 연 화면이다(ADR-060 §2). */
const moreOf = (d, m, parish = "", saint = "") => ctx.otherEucharistIdsOf(m).map((obs) => headModel(d, parish, saint, obs));
const rowOf = (d, parish = "", saint = "") => {
  const m = headModel(d, parish, saint);
  return ctx.listRowOf(m, "2026-11-07", weekOf(d), null, moreOf(d, m, parish, saint));
};
/** 그날의 월간 표 칸 — 목록 줄과 함께(ADR-093 §2). */
const cellOf = (d) => ctx.weekCellOf(d, "2026-11-07", resolve(d), rowOf(d));

test("월간 표의 칸: 다른 성인 한 줄과 감사성찬례의 장절은 목록 줄에서 온다. 대재일과 소재일, 축성은 적지 않는다(ADR-093 §2)", { skip: SKIP }, () => {
  same(cellOf("2026-02-14").saints, ["발렌틴", "키릴과 메토디우스"]);
  same(cellOf("2026-12-03").saints, []);   // 칸 이름(프란시스 사베리오)과 같은 줄은 다시 적지 않는다
  same(cellOf("2026-12-07").saints, ["암브로스"]);
  same(cellOf("2026-09-16").saints, ["니니안"]);   // 사계재와 소재일, 축성은 칸에 없다
  same(cellOf("2026-04-05").saints, ["마틴 루터 킹"]);
  same(cellOf("2026-12-07").readings.map((r) => r.refs.join(" · ")), ["이사 58:8-12 · 시편 27 · 2고린 4:5-6 · 요한 12:35-47"]);
  // 따로 드리는 감사성찬례가 둘 이상인 날은 저마다 이름과 함께다
  same(cellOf("2026-12-25").readings.map((r) => r.note), ["성탄 밤", "성탄 새벽", "성탄 낮"]);
});

/** 본당 표에서 교회 이름으로 찾은 교회 식별자. */
const churchIdOf = (name) => read("local-observances.json").parishes.find((p) => p.name === name).church_id;

test("목록 줄. 소속교회를 고르면 전례독서 화면처럼 축성일이 제목이고, 교구 설립일 줄이 생긴다(ADR-041 §6)", { skip: SKIP }, () => {
  const yongin = churchIdOf("용인성당");   // 서울교구, 축성일 01.31
  same([rowOf("2025-01-31").title, rowOf("2025-01-31", yongin).title], ["", "용인성당 축성"]);
  // 색은 축성일의 백색이다. 그날의 색(평일 녹색)이 아니라 줄을 누르면 열리는 머리의 색이다(`ownColor`, 코드 리뷰 2026-12-01)
  same([rowOf("2025-01-31").colors.map((c) => c.code), rowOf("2025-01-31", yongin).colors.map((c) => c.code)], [["green"], ["white"]]);
  // 주일과 겹쳐 다른 전례일로 내려간 해(2027-01-31 연중 4주일)도 「축성」으로 줄인다
  assert.ok(rowOf("2027-01-31", yongin).lines.includes("용인성당 축성"), rowOf("2027-01-31", yongin).lines.join(" | "));   // 목록은 「축성일」을 「축성」으로 줄인다(사용자 결정 2026-11-27). 평일 이름은 주간 라벨에만 있다(ADR-060 §2)
  assert.strictEqual(rowOf("2025-01-31", yongin).level, "");   // 굵기는 그날의 기본 독서(평일)를 따른다
  const founding = rowOf("2026-05-27", yongin);
  assert.ok(founding.lines.includes("1965년 5월 27일 서울교구설립일"), founding.lines.join(" | "));
  assert.ok(!rowOf("2026-05-27").lines.some((l) => l.includes("교구설립일")));
  assert.ok(!rowOf("2026-05-27", churchIdOf("부산주교좌성당")).lines.some((l) => l.includes("교구설립일")));
});

test("목록 줄. 세례명을 고르면 전례독서 화면처럼 그 성인의 이름 줄이 다른 전례일의 줄로 옮겨 가고, 글은 다른 사람과 같다(ADR-041 §5, 사용자 결정 2026-11-10)", { skip: SKIP }, () => {
  const leonard = read("sanctoral.json").saints.find((s) => s.title === "레오나드(은수자, 6세기)").id;
  const none = rowOf("2026-11-06");
  const mine = rowOf("2026-11-06", "", leonard);
  // 세례명의 성인 줄은 다른 전례일의 줄에 있지만, 목록은 어느 쪽이든 제목 없이 아래 줄에 둔다(ADR-060 §2, 사용자 결정 2026-12-02)
  same([none.title, mine.title], ["", ""]);
  same([none.feasts, mine.feasts], [["레오나드(은수자, 6세기)"], ["레오나드(은수자, 6세기)"]]);
  same([...mine.lines].sort(), [...none.lines].sort());   // 같은 글이 두 번 보이지 않고, 빠지는 글도 없다
});

test("목록 줄 — 11.6은 제목 없이 레오나드가 아래 줄이고, 월간 칸도 이름이 없다(사용자 결정 2026-12-02, ADR-060 §2)", { skip: SKIP }, () => {
  const r = rowOf("2026-11-06");
  assert.strictEqual(r.week, "연중 31주");
  same([r.title, r.subtitle], ["", null]);
  same(r.feasts, ["레오나드(은수자, 6세기)"]);
  assert.strictEqual(day("2026-11-06").cellName, "");
  same(r.meta, ["소재일", "삼흥리성당 축성"]);   // 해는 적지 않는다. 축성일은 소재일과 한 줄이다(사용자 결정 2026-11-27)
  same(r.lines, []);
  assert.strictEqual(r.level, "");   // 그날 기본 독서(평일)의 굵기다
  same(r.readings.map((x) => x.name), ["감사성찬례"]);
  assert.ok(r.readings[0].refs.length >= 3, r.readings[0].refs.join(" · "));
});

test("목록 줄 — 주일, 전례년 첫날, 옮겨 온 축일, 저녁 전례, 대체색", { skip: SKIP }, () => {
  const sunday = rowOf("2026-11-08");
  assert.strictEqual(sunday.title, "연중 32주일");
  assert.strictEqual(sunday.level, "major");
  same(sunday.meta, []);
  same(sunday.readings.map((x) => x.note), ["연속 독서"]);   // 기억한 트랙이 없으면 첫 트랙
  const first = rowOf("2026-11-29");
  assert.ok(!first.label.includes("나해"), first.label);   // 전례년 첫날의 「나해 시작」도 적지 않는다
  same(first.meta, []);
  const moved = rowOf("2026-12-07");
  assert.ok(moved.title.startsWith("성 니콜라"), moved.title);
  // 옮긴 축일의 안내는 목록에 적지 않는다(사용자 결정 2026-11-27). 전례독서 화면에는 있다
  assert.ok(headModel("2026-12-07").selectedNote, "전례독서 화면에는 옮겨 온 안내가 있다");
  for (const r of [moved, rowOf("2026-12-06")]) assert.ok(!r.lines.some((l) => /옮겨 옴|옮김/.test(l)) && !r.label.includes("옮"), r.label);
  // 주일로 옮겨 지킬 수 있다는 안내는 남긴다 — 2026-01-06 공현대축일(사용자 결정 2026-11-27)
  assert.ok(rowOf("2026-01-06").lines.includes("1월 4일로 옮겨 지킬 수 있음"), rowOf("2026-01-06").lines.join(" | "));
  // 설과 겹쳐 옮겨 온 해는 안내가 이어져 있다(「2월 2일에서 옮겨 옴 · 1월 31일로 옮겨 지킬 수 있음」). 옮겨 옴만 뺀다
  const lunar = rowOf("2049-02-03");
  assert.ok(lunar.lines.includes("1월 31일로 옮겨 지킬 수 있음") && !lunar.label.includes("옮겨 옴"), lunar.label);
  // 성탄 밤은 12.25 그날의 전례일이라 「· 저녁」이 없고, 12.24 줄에는 없다(ADR-083 §1)
  // 12.25 줄은 제목 「성탄대축일」 하나이고 감사성찬례 이름(성탄 밤, 새벽)은 아래 줄에 없다. 그 이름은 장절의 「감사성찬례」 아래에 있다(ADR-083 §3)
  const xmasRow = rowOf("2026-12-25");
  same([xmasRow.title, xmasRow.subtitle, xmasRow.feasts, xmasRow.lines], ["성탄대축일", null, [], []]);
  same(xmasRow.readings.filter((x) => x.name === "감사성찬례").map((x) => x.note), ["성탄 밤", "성탄 새벽", "성탄 낮"]);
  assert.ok(!rowOf("2026-12-24").lines.some((l) => l.startsWith("성탄 밤")), rowOf("2026-12-24").lines.join(" | "));
  same(rowOf("2026-12-13").colors.map((c) => c.code), ["violet"]);   // 대림 3주일의 장미, 청은 전례독서 머리에만
  assert.ok(headModel("2026-12-13").colorAlt.length > 0);
});

test("목록 줄 — 2025-2030의 모든 날에 줄이 있고 글이 제목 영역과 같다(평일 이름은 주간 라벨로, 성인 축일과 기념일은 아래 줄로, ADR-060 §2)", { skip: SKIP }, () => {
  const keeps = new Set();   // 요일이 남은 제목
  const xmasDays = [];   // 제목이 축일 이름(성탄대축일)인 날
  // 블록의 `const`는 맥락의 속성이 아니라 `vm`으로 꺼낸다
  const EUCHARIST_ORDER = vm.runInContext("EUCHARIST_ORDER", ctx);
  const EUCHARIST_FEAST_NAME = vm.runInContext("EUCHARIST_FEAST_NAME", ctx);
  const weeks = new Set();
  for (let d = "2025-01-01"; d <= "2030-12-31"; d = ctx.addDays(d, 1)) {
    const m = headModel(d);
    const head = ctx.headLinesOf(m);
    const week = weekOf(d);
    const r = ctx.listRowOf(m, "2026-11-07", week, null, moreOf(d, m));
    weeks.add(week.replace(/\d+/, "N"));
    const base = ctx.rowTextOf(head.title);
    // 옮김 안내(notes)는 적지 않고, 축성일은 대재일, 소재일과 한 줄(meta)이다. 주간 라벨과 같은 줄도 적지 않는다
    const dedications = headModel(d).dedicationLines;
    const short = (/** @type {string} */ l) => l.replace(/ (축성|축복)일$/, " $1");   // 「축성일」, 「축복일」은 「축성」, 「축복」으로 줄인다(사용자 결정 2026-11-27)
    for (const line of dedications) assert.ok(r.meta.includes(short(line)), `${d}: ${line}`);
    assert.ok(![r.title, ...r.meta].some((t) => /(축성|축복)일$/.test(t)), `${d}: ${r.meta}`);
    // 옮긴 안내는 적지 않고, 「옮겨 지킬 수 있음」은 남긴다(사용자 결정 2026-11-27)
    const optional = head.notes.filter((n) => / 옮겨 지킬 수 있음$/.test(n));
    const shownLines = [...r.feasts, ...r.lines];   // 다른 성인의 축일(feasts)은 소재일, 축성일 줄보다 위다(사용자 결정 2026-11-27)
    // 사계재는 그 위다(사용자 결정 2026-12-02). 코드는 규칙 종류로 가르고, 여기서는 이름으로 대조한다
    assert.ok(r.embers.every((l) => /계재$/.test(l)) && !shownLines.some((l) => /계재$/.test(l)), `${d}: ${r.embers} | ${shownLines}`);
    for (const note of head.notes) assert.strictEqual(shownLines.includes(note), optional.includes(note), `${d}: ${note}`);
    const all = [...optional, ...head.names.filter((l) => !dedications.includes(l)), ...head.others.map(ctx.rowTextOf)].filter((l) => l !== week);
    const bare = (/** @type {string} */ l) => l.replace(/ (?:축일|기념일)$/, "");   // 아래 줄의 「축일」, 「기념일」도 뗀다(사용자 결정 2026-11-27)
    // 다른 성인의 축일은 feasts, 그 밖의 줄은 lines다. 두 묶음 안의 차례는 데이터 차례 그대로다
    const split = (/** @type {string[]} */ xs) => [xs.filter((l) => / 축일$/.test(l)).map(bare), xs.filter((l) => !/ 축일$/.test(l)).map(bare)];
    assert.ok(!shownLines.some((l) => / (?:축일|기념일)$/.test(l)), `${d}: ${shownLines}`);
    assert.ok(!shownLines.includes(week), `${d}: ${shownLines}`);
    // 그날 제목의 괄호 설명은 제목 바로 아래(subtitle)로 내린다. 다시 붙이면 원래 제목이다
    const whole = r.subtitle && base !== week ? `${r.title}(${r.subtitle})` : r.title;
    // 감사성찬례를 여럿 드리는 축일(12.25)은 제목이 축일 이름이고 다른 감사성찬례의 이름을 아래 줄에서 뺀다(ADR-083 §3). 나머지 줄은 같다
    const feastDay = EUCHARIST_ORDER.includes(m.selected.observance.id);
    if (feastDay) {
      assert.strictEqual(r.title, EUCHARIST_FEAST_NAME, d);
      const members = m.resolved.candidates.filter((c) => EUCHARIST_ORDER.includes(c.observance.id)).map((c) => ctx.shortName(c.observance.name));
      const [feastLines, otherLines] = split(all);
      same([r.feasts, r.lines], [feastLines.filter((l) => !members.includes(l)), otherLines.filter((l) => !members.includes(l))], d);
      xmasDays.push(d);
    } else if (whole === short(base) && base !== week) same([r.feasts, r.lines], split(all), d);
    else {
      assert.strictEqual(base, week, d);   // 적지 않거나 바꾼 제목은 주간 라벨과 같은 평일 이름뿐이다
      // 성인 축일과 기념일도 제목으로 올리지 않는다(사용자 결정 2026-12-02)
      same([r.title, r.subtitle, r.feasts, r.lines], ["", null, ...split(all)], d);
    }
    if (/[월화수목금토]요일/.test(r.title)) keeps.add(r.title.replace(/[월화수목금토]요일/g, "X요일"));
    assert.ok(r.colors.length > 0, d);
    assert.ok(!/undefined|null/.test(r.label), `${d}: ${r.label}`);
    for (const text of [r.title, ...r.embers, ...r.feasts, ...r.meta, ...r.lines, ...r.readings.flatMap((x) => [x.name, x.note, ...x.refs]).filter(Boolean)]) assert.ok(r.label.includes(text), `${d}: ${text}`);   // 보이는 글이 링크 이름에 있다(WCAG 2.5.3)
    assert.ok(!r.meta.some((t) => /해$/.test(t)), `${d}: ${r.meta}`);   // 해는 적지 않는다
  }
  // 요일이 남는 제목은 ADR-058 §2가 든 날뿐이다. 새 이름이 생기면 요일을 뺄지 정해야 한다
  same([...keeps].sort(), ["성 X요일", "성주간 X요일", "성탄 후 X요일", "재의 X요일", "재의 X요일 후 X요일"]);
  // 주간 라벨은 「절기 N주」와 주 번호가 없는 셋뿐이다(ADR-060 §2)
  same([...weeks].sort(), ["대림 N주", "부활 N주", "사순 N주", "사순 시작", "성주간", "성탄 N주", "성탄 후 주간", "연중 N주"]);
  same(xmasDays.map((d) => d.slice(5)), Array(6).fill("12-25"));   // 2025-2030의 12.25뿐이다
});

test("목록 줄 — 감사성찬례가 둘 이상인 날은 모두 적고 저마다 전례일 이름을 단다(사용자 결정 2026-12-14, ADR-060 §2, ADR-083)", { skip: SKIP }, () => {
  const eucharists = (d) => rowOf(d).readings.filter((x) => x.name === "감사성찬례");
  const notes = (d) => eucharists(d).map((x) => x.note);
  // 성탄 밤은 12.25 0시의 감사성찬례다(ADR-083 §1). 12.24는 감사성찬례가 하나라 이름을 달지 않는다
  same(notes("2026-12-24"), [null]);
  same(notes("2028-12-24"), [null]);   // 주일인 12.24
  // 성탄 감사성찬례의 차례는 밤, 새벽, 낮이다(사용자 확인 2026-12-14). 저녁 전례는 맨 뒤다
  same(notes("2026-12-25"), ["성탄 밤", "성탄 새벽", "성탄 낮"]);
  same(notes("2026-04-04"), ["성 토요일", "부활밤"]);
  // 장절은 그 전례일을 처음 연 전례독서 화면의 독서다
  const labels = (d, obs = null) => headModel(d, "", "", obs).slots.map((s) => s.label);
  same(eucharists("2026-12-25").map((x) => x.refs), [labels("2026-12-25", "d1225-성탄-밤"), labels("2026-12-25", "d1225-성탄-새벽"), labels("2026-12-25")]);
  same(eucharists("2026-04-04").map((x) => x.refs), [labels("2026-04-04"), labels("2026-04-04", "t-부활밤")]);
  // 고르는 독서(추수감사주일, 사계재의 지향, 주일로 옮겨 지킬 수 있는 공현대축일과 승천대축일, 설날)는 늘어놓지 않는다
  // 감사성찬례는 하나이고 전례일 이름을 달지 않는다(트랙 이름은 그대로다)
  for (const d of ["2026-11-15", "2026-09-18", "2026-01-04", "2026-05-17", "2026-02-17"]) {
    const [note, ...rest] = notes(d);
    assert.ok(!rest.length && [null, "연속 독서", "복음 주제"].includes(note), `${d}: ${notes(d)}`);
  }
  // 그런 날은 12.25와 성 토요일뿐이다. 새 날이 생기면 그날의 감사성찬례가 정말 둘인지 정한다
  const found = new Set();
  for (let d = "2025-01-01"; d <= "2050-12-31"; d = ctx.addDays(d, 1)) {
    const ids = ctx.otherEucharistIdsOf(headModel(d));
    if (!ids.length) continue;
    const holySaturday = ctx.addDays(ctx.easterDate(Number(d.slice(0, 4))), -1);
    found.add(`${d === holySaturday ? "성 토요일" : d.slice(5)} ${ids.join()}`);
  }
  same([...found].sort(), ["12-25 d1225-성탄-밤,d1225-성탄-새벽", "성 토요일 t-부활밤"]);
});

test("주간 라벨 — 주 번호가 없는 주일과 주 중간에 절기가 바뀌는 날(ADR-060 §2, 사용자 결정 2026-11-27)", { skip: SKIP }, () => {
  const cases = {
    "2026-11-22": "연중 34주", "2026-11-26": "연중 34주", "2026-11-29": "대림 1주",
    "2026-12-20": "대림 4주", "2026-12-24": "대림 4주", "2026-12-25": "성탄 후 주간", "2026-12-26": "성탄 후 주간", "2026-12-27": "성탄 1주",
    "2027-02-07": "연중 5주", "2027-02-09": "연중 5주", "2027-02-10": "사순 시작", "2027-02-13": "사순 시작", "2027-02-14": "사순 1주",
    "2027-03-21": "성주간", "2027-03-25": "성주간", "2027-03-28": "부활 1주",
    "2027-05-16": "연중 7주", "2027-05-17": "연중 7주", "2026-05-24": "연중 8주",   // 성령강림대축일은 그 주 평일의 주(사용자 결정 2026-11-27)
    "2022-12-25": "성탄 후 주간", "2022-12-29": "성탄 후 주간", "2023-01-01": "성탄 1주",   // 성탄일이 주일인 해
  };
  same(Object.fromEntries(Object.keys(cases).map((d) => [d, weekOf(d)])), cases);
});

test("주간 라벨 — 주 번호가 있는 날은 주일과 월요일을 풀지 않는다(코드 리뷰 2026-11-27)", { skip: SKIP }, () => {
  const never = () => { throw new Error("풀지 않아야 한다"); };
  assert.strictEqual(ctx.weekLabelOf(resolve("2026-11-26"), never, never), "연중 34주");
  assert.strictEqual(ctx.weekLabelOf(resolve("2027-05-09"), never, never), "부활 7주");
});

test("목록 — 위아래로 이어지는 날짜마다 줄이 있다(달과 해를 넘을 때 포함)", { skip: SKIP }, () => {
  for (const d of [...ctx.listDatesBefore("2027-01-15", 40), ...ctx.listDatesAfter("2028-02-15", 40)]) {
    assert.strictEqual(rowOf(d).date, d);
  }
});
