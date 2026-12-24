// ── office-engine 실데이터 대조 — data/ 서브모듈이 있어야 돈다 ────────────────
// Run with: node --test tests/unit/office-engine.data.test.js
//
// 성무일과 엔진(ADR-056)이 기도서 표(`data/lectionary/office-readings.json`)와 달력 표 위에서 내는 값을 본다.
// 공개 저장소의 필수 `Unit tests` 잡에는 `data/`가 없어 건너뛰고, engine-data.yml과 sync-data.yml에서 돈다
// (liturgical-engine.data.test.js와 같다). 합성 표로 잡을 수 있는 것은 office-engine.test.js에 둔다.

import test from "node:test";
import assert from "node:assert";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";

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
vm.runInContext(extractBlock("LITURGICAL_CORE", ENGINE), ctx, { filename: "liturgical-engine.js" });
vm.runInContext(extractBlock("LITURGICAL_LOOKUP", ENGINE), ctx, { filename: "liturgical-engine.js#lookup" });
vm.runInContext(extractBlock("OFFICE_LOOKUP", SOURCE), ctx, { filename: "office-engine.js" });
vm.runInContext(extractBlock("OFFICE_RITE", SOURCE), ctx, { filename: "office-engine.js#rite" });

const LECTIONARY = path.join(ROOT, "data", "lectionary");
// 체크아웃 여부만 본다(liturgical-engine.data.test.js와 같은 이유). 파일 누락은 읽기 실패로 드러나게 둔다.
const haveData = fs.existsSync(LECTIONARY);
const SKIP = haveData ? false : "data/ 서브모듈 미체크아웃 — 로컬과 engine-data.yml·sync-data.yml 에서 돈다";
const read = (p) => JSON.parse(fs.readFileSync(path.join(LECTIONARY, p), "utf8"));
const plain = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

/** @type {{ table: any, oix: any, office: (date: string) => any, resolve: (date: string) => any } | null} */
let loaded = null;
function load() {
  if (loaded) return loaded;
  const cal = ctx.buildCalendarIndex({
    sanctoral: read("sanctoral.json"), temporal: read("temporal-feasts.json"), periods: read("periods.json"),
    ordinalWeeks: read("ordinal-weeks.json"), kasi: read("kasi-lunar.json"),
  });
  const table = read("office-readings.json");
  const oix = ctx.buildOfficeIndex(table);
  const resolve = (date) => (ctx.isComputableDate(date) ? ctx.resolveDateIn(cal, date, ctx.transfersOf(cal, Number(date.slice(0, 4)))) : null);
  loaded = { table, oix, resolve, office: (date) => ctx.officeDayIn(oix, date, resolve) };
  return loaded;
}
/** 한 기도의 표기들. 「또는」 뒤의 칸은 「또는」으로 잇는다. */
const labels = (prayer) => prayer.readings.map((r) => [r.label, ...(r.or || []).map((o) => o.label)].join(" 또는 "));
const eachDay = (from, to, fn) => { for (let d = from; d <= to; d = ctx.addDays(d, 1)) fn(d); };
/** 1900-2100년의 모든 날의 기도. 전수 시험 셋이 함께 쓰도록 한 번만 계산한다. @type {Array<[string, any]> | null} */
let sweep = null;
function allDays() {
  if (sweep) return sweep;
  const { office } = load();
  sweep = [];
  eachDay("1900-01-01", "2100-12-31", (d) => { /** @type {Array<[string, any]>} */ (sweep).push([d, office(d)]); });
  return sweep;
}

// ── 표와 색인 ──

test("달력 표의 전례일에 이어진 줄은 모두 실제 전례일을 가리킨다(ADR-056 §4)", { skip: SKIP }, () => {
  const { table } = load();
  const known = new Set([...read("sanctoral.json").entries, ...read("temporal-feasts.json").entries].map((e) => e.id));
  const linked = table.entries.filter((e) => e.observance_ids);
  assert.ok(linked.length >= 60, `이어진 줄 ${linked.length}개`);
  for (const e of linked) for (const id of e.observance_ids) assert.ok(known.has(id), `${e.id} → ${id}`);
  // 전일과 전야는 모두 이어져 있다. 이어지지 않은 전야는 어느 저녁에도 나오지 않는다
  for (const e of table.entries) if (e.type === "eve") assert.ok(e.observance_ids && e.observance_ids.length, e.id);
});

test("색인은 줄을 하나도 버리지 않는다", { skip: SKIP }, () => {
  const { table, oix } = load();
  const indexed = new Set();
  for (const map of [oix.byObservance, oix.byDate, oix.byCoord]) for (const rows of map.values()) for (const r of rows) indexed.add(r.id);
  for (const r of oix.eveByObservance.values()) indexed.add(r.id);
  assert.deepStrictEqual(table.entries.filter((e) => !indexed.has(e.id)).map((e) => e.id), []);
});

// ── 견본(설계 문서 §4, ADR-056 §2와 §3의 예) ──

const SAMPLES = [
  // [날짜, 해, 아침, 저녁, 저녁의 줄]
  ["2026-11-24", 2, ["시편 [120], 121, 122, 123", "즈가 11:4-17"], ["시편 124, 125, 126, [127]", "1고린 3:10-23", "루가 18:31-43"], "ordinary-34-tue-c2"],
  ["2026-11-29", 1, ["시편 146, 147", "이사 1:1-9"], ["시편 111, 112, 113", "2베드 3:1-10", "마태 25:1-13"], "advent-1-sun-c1"],
  // 저녁 시편이 없는 줄: 아침에 독서 셋, 저녁은 성탄 전일
  ["2026-12-24", 1, ["시편 45, 46", "이사 35:1-10", "묵시 22:12-17, 21", "루가 1:67-79"], ["시편 89:1-18", "이사 59:15-21", "필립 2:5-11"], "eve-성탄-전일"],
  // 주요축일: 인쇄된 아침과 저녁
  ["2026-08-06", 2, ["시편 2, 24", "출애 24:12-18", "2고린 4:1-6"], ["시편 72", "다니 7:9-10, 13-14", "요한 12:27-36상"], "d0806-주의-변모"],
  // 주일 저녁에 놓인 전야(옮긴 성모수태고지)
  ["2027-04-04", 1, ["시편 146, 147", "이사 43:8-13"], ["시편 8, 138", "창세 3:1-15", "로마 5:12-21 또는 갈라 4:1-7"], "eve-성모수태고지-전야"],
  // 성 삼위일체주일 저녁의 성모 방문 전야
  ["2026-05-31", 2, ["시편 146, 147", "욥기 38:1-11, 42:1-5"], ["시편 132", "이사 11:1-10", "히브 2:11-18"], "eve-성모-방문-전야"],
  // 성 금요일은 복음만, 성 토요일은 2독서만 아침과 저녁을 따로 정했다
  ["2027-03-26", 1, ["시편 22", "지혜 1:16-2:1, 12-22 또는 창세 22:1-14", "요한 13:36-38"], ["시편 40:1-13(14-17), 54", "1베드 1:10-20", "요한 19:38-42"], "lent-6-fri-c1"],
  ["2027-03-27", 1, ["시편 88", "욥기 19:21-27상", "히브 4:1-16"], ["시편 27", "로마 8:1-11"], "lent-6-sat-c1"],
];

for (const [date, cycle, morning, evening, eveningRow] of SAMPLES) {
  test(`견본 ${date}: 해 ${cycle}, 저녁의 줄 ${eveningRow}`, { skip: SKIP }, () => {
    const o = load().office(date);
    assert.strictEqual(o.cycle, cycle);
    assert.deepStrictEqual(plain(labels(o.morning)), morning);
    assert.deepStrictEqual(plain(labels(o.evening)), evening);
    assert.strictEqual(o.evening.row.id, eveningRow);
    assert.strictEqual(o.evening.row.eve, eveningRow.startsWith("eve-"));
  });
}

test("12월 26-28일의 축일이 주일에 밀리면 그 주일은 성탄 1주일, 옮긴 날은 축일의 줄이다(2026년)", { skip: SKIP }, () => {
  const { office } = load();
  assert.strictEqual(office("2026-12-26").morning.row.id, "d1226-성-스테파노");
  assert.strictEqual(office("2026-12-27").morning.row.id, "christmas-1-sun-c1");
  assert.strictEqual(office("2026-12-28").morning.row.id, "d1227-사도-성-요한");
  assert.strictEqual(office("2026-12-29").morning.row.id, "d1228-죄-없는-아기들의-순교");
  assert.strictEqual(office("2026-12-30").morning.row.id, "d1230-c1");
});

test("옮긴 축일은 옮긴 날에, 전야는 그 전날 저녁에 온다. 본래 날짜는 그날의 줄이다(2027년 성모수태고지)", { skip: SKIP }, () => {
  const { office } = load();
  assert.strictEqual(office("2027-03-25").morning.row.id, "lent-6-thu-c1", "성 목요일");
  assert.strictEqual(office("2027-03-24").evening.row.id, "lent-6-wed-c1", "인쇄된 날짜(3월 24일)의 저녁은 전야가 아니다");
  assert.strictEqual(office("2027-04-05").morning.row.id, "d0325-성모수태고지");
  assert.strictEqual(office("2027-04-05").evening.row.id, "d0325-성모수태고지");
});

test("1월 1일이 주일이면 성탄 1주일이 아니라 거룩한 이름 예수의 줄이다(2023년)", { skip: SKIP }, () => {
  const { office } = load();
  assert.strictEqual(office("2023-01-01").morning.row.id, "거룩한-이름-예수-c1");
  assert.strictEqual(office("2022-12-31").evening.row.id, "eve-거룩한-이름-예수-전야");
});

test("12월 17일 뒤의 대림 주일은 날짜의 줄이다(2023년 12월 17일, 대림 3주일)", { skip: SKIP }, () => {
  assert.strictEqual(load().office("2023-12-17").morning.row.id, "d1217-c2");
});

test("가까운 주일로 옮겨 지킬 수 있는 축일은 본래 날짜에 쓴다(주의 봉헌, 공현일, 모든 성인의 날)", { skip: SKIP }, () => {
  const { office } = load();
  for (const y of [2025, 2026, 2027, 2028]) {
    assert.strictEqual(office(`${y}-02-02`).morning.row.id, "d0202-주의-봉헌", String(y));
    assert.strictEqual(office(`${y}-02-01`).evening.row.id, "eve-주의-봉헌-전야", String(y));
    assert.match(office(`${y}-01-06`).morning.row.id, /^공현일-c[12]$/, String(y));
    assert.strictEqual(office(`${y}-01-05`).evening.row.id, "eve-공현일-전일", String(y));
    assert.strictEqual(office(`${y}-11-01`).morning.row.id, "d1101-모든-성인의-날", String(y));
    assert.strictEqual(office(`${y}-10-31`).evening.row.id, "eve-모든-성인의-날-전야", String(y));
  }
});

test("성령강림주일과 성 삼위일체주일 다음의 평일은 그 날짜의 연중 주의 줄이다(2027년)", { skip: SKIP }, () => {
  const { office } = load();
  assert.strictEqual(office("2027-05-16").morning.row.id, "성령강림주일-c1");
  assert.strictEqual(office("2027-05-17").morning.row.id, "ordinary-7-mon-c1");
  assert.strictEqual(office("2027-05-22").evening.row.id, "eve-성-삼위일체주일-전일");
  assert.strictEqual(office("2027-05-23").morning.row.id, "성-삼위일체주일-c1");
  assert.strictEqual(office("2027-05-24").morning.row.id, "ordinary-8-mon-c1");
  assert.strictEqual(office("2027-05-26").evening.row.id, "eve-그리스도의-성체-전야");
});

test("조건이 달린 시편 칸: 12월 29일이 토요일이면 저녁 시편은 23, 27편이다(2018년)", { skip: SKIP }, () => {
  const { office } = load();
  assert.strictEqual(labels(office("2018-12-29").evening)[0], "시편 23, 27");
  assert.strictEqual(labels(office("2026-12-29").evening)[0], "시편 19, 126", "2026년은 옮겨 온 죄 없는 아기들의 순교");
  assert.strictEqual(labels(office("2023-12-29").evening)[0], "시편 18:20-50", "2023년은 금요일이고 옮겨 온 축일이 없다");
});

// ── 전수 ──

test("1900-2100년의 모든 날이 아침과 저녁의 줄, 시편, 독서를 얻는다(줄을 찾지 못하는 날 0)", { skip: SKIP }, () => {
  const bad = [];
  /** 아침과 저녁에 놓이는 칸의 조합. 새 조합이 나오면 나눔 규칙이 바뀐 것이다 */
  const shapes = new Set();
  for (const [d, o] of allDays()) {
    if (!o || !o.morning.row || !o.evening.row) { bad.push(`${d} 줄 없음`); continue; }
    const shape = [o.morning, o.evening].map((p) => p.readings.map((r) => r.slot[0]).join("")).join("/");
    shapes.add(shape);
    for (const [name, p] of [["아침", o.morning], ["저녁", o.evening]]) {
      if (p.readings.filter((r) => r.slot === "psalm").length !== 1) bad.push(`${d} ${name} 시편 칸이 하나가 아니다`);
      if (p.readings.length < 2) bad.push(`${d} ${name} 독서 없음`);
      if (p.row.cycle !== null && p.row.cycle !== o.cycle) bad.push(`${d} ${name} 다른 해의 줄 ${p.row.id}`);
    }
    if (o.morning.row.eve) bad.push(`${d} 아침에 전야의 줄`);
  }
  assert.strictEqual(allDays().length, 73414);
  assert.deepStrictEqual(bad.slice(0, 20), []);
  // p 시편, f 1독서, s 2독서, g 복음. 「pf/psg」가 평일이고 나머지는 저녁 시편이 없는 줄, 인쇄된 아침과 저녁, 전일과 전야다
  assert.deepStrictEqual([...shapes].sort(), ["pf/pfg", "pf/pfs", "pf/psg", "pfg/pfg", "pfg/pfs", "pfg/psg", "pfs/pfg", "pfs/pfs", "pfs/ps", "pfsg/pfs"]);
});

test("표의 모든 줄이 1900-2100년의 어느 날엔가 쓰인다(찾지 못하는 줄 0)", { skip: SKIP }, () => {
  const { table } = load();
  const used = new Set();
  for (const [, o] of allDays()) for (const p of [o.morning, o.evening]) if (p.row) used.add(p.row.id);
  assert.deepStrictEqual(table.entries.filter((e) => !used.has(e.id)).map((e) => e.id), []);
});

test("저녁 시편이 없는 줄을 쓰는 날의 저녁은 언제나 전일의 줄이다(1900-2100년)", { skip: SKIP }, () => {
  const { table } = load();
  const noEvening = new Set(table.entries
    .filter((e) => e.type !== "eve" && !e.readings.some((r) => r.slot === "psalm" && r.office === "evening"))
    .map((e) => e.id));
  // 기도서 표의 다섯 줄(해마다 둘씩): 12월 24일, 1월 5일, 1월 12일, 부활 6주 수요일, 부활 7주 토요일(ADR-056 §3)
  assert.deepStrictEqual([...noEvening].map((id) => id.replace(/-c[12]$/, "")).filter((id, i, a) => a.indexOf(id) === i).sort(),
    ["d0105", "d0112", "d1224", "easter-6-wed", "easter-7-sat"]);
  const bad = allDays().filter(([, o]) => noEvening.has(o.morning.row.id) && !o.evening.row.eve).map(([d]) => d);
  assert.deepStrictEqual(bad, []);
});

test("전일과 전야는 가리키는 축일을 지키는 날의 전날 저녁에만 온다(2025-2050년)", { skip: SKIP }, () => {
  const { office, resolve, table } = load();
  const eves = new Map(table.entries.filter((e) => e.type === "eve").map((e) => [e.id, e]));
  const seen = new Map();
  eachDay("2025-01-01", "2050-12-31", (d) => {
    const row = office(d).evening.row;
    if (!row.eve) return;
    const next = resolve(ctx.addDays(d, 1));
    assert.ok(eves.get(row.id).observance_ids.includes(next.official.observance.id), `${d} ${row.id} → ${next.official.observance.id}`);
    seen.set(row.id, (seen.get(row.id) || 0) + 1);
  });
  // 열다섯 줄이 해마다 한 번씩 온다(26년)
  assert.strictEqual(seen.size, 15);
  for (const [id, n] of seen) assert.strictEqual(n, 26, id);
});

// ── 책자 대조의 덤프 ──

// 도구는 두 엔진 모듈을 그대로 불러와 도는 별도 스크립트라, 엔진이 내는 값의 이름을 바꿔도 다른 시험이 알아채지 못한다
// (lectionary.data.test.js의 engine-dump.mjs 시험과 같은 이유). 전일이 놓인 12월 24일과 성탄절을 실제로 실행해 본다.
test("책자 대조의 덤프(tools/booklet/office-dump.mjs)가 끝까지 돌고 아침과 저녁의 줄과 표기를 낸다", { skip: SKIP }, () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "office-dump-"));
  try {
    const out = path.join(dir, "office.json");
    execFileSync(process.execPath, [path.join(ROOT, "tools/booklet/office-dump.mjs"), "2026-12-24", "2026-12-25", out], { cwd: ROOT, stdio: "pipe" });
    const days = JSON.parse(fs.readFileSync(out, "utf8"));
    assert.deepStrictEqual(days.map((d) => d.date), ["2026-12-24", "2026-12-25"]);
    for (const d of days) {
      assert.ok(!d.error, d.date);
      assert.strictEqual(d.cycle, 1, d.date);
      for (const prayer of [d.morning, d.evening]) {
        assert.ok(typeof prayer.row === "string" && prayer.readings.length >= 2, `${d.date} ${prayer.row}`);
        for (const r of prayer.readings) assert.ok(r.slot && r.label && Array.isArray(r.or), `${d.date} ${prayer.row}`);
      }
    }
    assert.deepStrictEqual([days[0].evening.row, days[0].evening.eve], ["eve-성탄-전일", true]);
    assert.strictEqual(days[1].morning.row, "성탄절-c1");
    assert.strictEqual(days[1].official.id, "d1225-성탄-낮");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ── 예식문의 조립(ADR-059 §3, data/lectionary/daily-office.json) ──

/** @type {Map<string, any> | null} */
let rites = null;
function rite(tab) {
  rites ??= new Map(read("daily-office.json").offices.map((o) => [o.id, o]));
  return rites.get(tab);
}
const riteOf = (date, tab) => plain(ctx.buildRite(rite(tab), load().office(date)[tab], date));
const sectionsOf = (blocks) => blocks.filter((b) => b.kind === "section").map((b) => b.title);
const titlesOf = (blocks) => blocks.filter((b) => b.kind === "title").map((b) => b.text);
const isSong = (it) => it.type === "psalm" || it.type === "canticle";
/** 화면에 보일 안내의 표(ADR-059 §5). 블록의 `const`는 컨텍스트의 속성이 아니라 이름으로 읽는다. */
const RUBRIC_TEXT = vm.runInContext("RITE_RUBRIC_TEXT", ctx);
const SHOWN_RUBRICS = new Set([...RUBRIC_TEXT.values()].filter((v) => v !== null));

test("예식문 데이터: 아침기도와 저녁기도에 채우는 자리 넷이 있고, 독서 후 송가의 짝은 본문을 송가에서 읽는다", { skip: SKIP }, () => {
  for (const tab of ["morning", "evening"]) {
    const office = rite(tab);
    assert.deepStrictEqual(office.sections.map((s) => s.fill).filter(Boolean), ["psalms", "readings", "canticles", "collect"], tab);
    const pairs = office.sections.find((s) => s.fill === "canticles").items.filter(isSong);
    assert.deepStrictEqual(pairs.map((p) => p.n), [1, 2], tab);
    for (const p of pairs) assert.strictEqual(p.ref.bookId, "cant", `${tab} ${p.title}`);
    // 독서를 알리는 틀과 독서 뒤에 하는 말
    const printed = office.sections.find((s) => s.fill === "readings").items.filter((it) => it.type === "text").map((it) => it.lines[0]);
    assert.deepStrictEqual(printed, ["1(2)독서는 (   )의 말씀입니다.", "주님의 말씀입니다.", "하느님께 감사합니다."], tab);
  }
});

test("예식문 데이터: 본문을 따로 읽는 시편과 송가에는 송영이 하나씩 있고, 기간의 끝은 엔진이 아는 날이다", { skip: SKIP }, () => {
  for (const tab of ["morning", "evening"]) {
    for (const section of rite(tab).sections) {
      for (const it of section.items.filter(isSong)) {
        if (it.ref) assert.strictEqual(it.body.filter((b) => (b.lines || [])[0]?.startsWith("영광이 성부와 성자와 성령께")).length, 1, `${tab} ${it.title}`);
        if (it.when) {
          assert.notStrictEqual(ctx.riteDayOf(it.when.from, 2026), null, `${it.title} from ${it.when.from}`);
          assert.notStrictEqual(ctx.riteDayOf(it.when.to, 2026), null, `${it.title} to ${it.when.to}`);
        }
      }
    }
  }
});

test("예식문 2026-11-26(연중 34주 목요일): 소제목의 차례와 그날의 시편, 독서, 송가", { skip: SKIP }, () => {
  const evening = riteOf("2026-11-26", "evening");
  assert.deepStrictEqual(sectionsOf(evening), [
    "시작송가", "오늘의 시편", "성서독서", "독서 후 송가", "성서독서", "독서 후 송가",
    "사도신경", "주의 기도", "오늘의 본기도", "평화를 위한 기도", "보호를 구하는 기도", "마침기도",
  ]);
  assert.deepStrictEqual(evening.filter((b) => b.kind === "psalms").map((b) => b.reading.label), ["시편 134, 135"]);
  assert.deepStrictEqual(evening.filter((b) => b.kind === "reading").map((b) => `${b.n} ${b.reading.label}`), ["1 에페 1:15-23", "2 루가 19:11-27"]);
  // 기도서의 「성모 마리아송가」를 데이터가 화면의 표기 「성모 마리아 송가」로 싣게 된다(사용자 결정 2026-12-24, 이슈 #1108).
  // 데이터는 앱과 따로 배포되므로(ADR-061) 두 표기를 모두 받는다
  const titles = titlesOf(evening);
  assert.ok(["성모 마리아송가", "성모 마리아 송가"].includes(titles[1]), titles[1]);
  assert.deepStrictEqual([titles[0], titles[2]], ["은혜로운 빛이여", "시므온송가"]);
  assert.strictEqual(titles.length, 3);
  assert.deepStrictEqual(evening.filter((b) => b.kind === "song").map((b) => `${b.ref.bookId} ${b.ref.chapter}`), ["cant 12", "cant 13"]);
  assert.strictEqual(evening.filter((b) => b.kind === "collect").length, 1);

  const morning = riteOf("2026-11-26", "morning");
  assert.deepStrictEqual(sectionsOf(morning), [
    "시작송가", "오늘의 시편", "성서독서", "독서 후 송가",
    "사도신경", "주의 기도", "오늘의 본기도", "은혜를 구하는 기도", "선교를 위한 기도", "마침기도",
  ]);
  // 초대 시편 둘은 제목의 칩으로 고르고, 고른 하나(처음에는 첫째)만 싣는다(사용자 결정 2026-11-30)
  assert.deepStrictEqual(titlesOf(morning), ["즈가리야송가"]);
  assert.deepStrictEqual(morning.filter((b) => b.kind === "choice"), [{
    kind: "choice", param: "invitatory", name: "초대 시편", titles: ["시편 95:1-7", "시편 100편"], selected: 0,
    refs: [{ bookId: "lps", chapter: 95, verseSpec: "1-7" }, { bookId: "lps", chapter: 100, verseSpec: "all" }],
  }]);
  assert.deepStrictEqual(morning.filter((b) => b.kind === "song").map((b) => `${b.ref.bookId} ${b.ref.chapter}:${b.ref.verseSpec}`),
    ["lps 95:1-7", "cant 11:all"]);
  // 본기도와 같은 자리의 네 기도는 인쇄된 행을 이어 쓰고, 함께 읽는 사도신경과 마침기도는 인쇄된 행대로다(ADR-059 §5)
  const rowsIn = (blocks, title) => {
    const at = blocks.findIndex((b) => b.kind === "section" && b.title === title);
    const end = blocks.findIndex((b, i) => i > at && b.kind === "section");
    return blocks.slice(at + 1, end < 0 ? undefined : end).filter((b) => b.kind === "line").map((b) => b.lines.length);
  };
  for (const [blocks, title] of [[morning, "은혜를 구하는 기도"], [morning, "선교를 위한 기도"], [evening, "평화를 위한 기도"], [evening, "보호를 구하는 기도"]]) {
    assert.ok(rowsIn(blocks, title).every((n) => n === 1), title);
  }
  assert.ok(rowsIn(morning, "사도신경").some((n) => n > 1) && rowsIn(evening, "마침기도").some((n) => n > 1));
  const second = plain(ctx.buildRite(rite("morning"), load().office("2026-11-26").morning, "2026-11-26", 2));
  assert.deepStrictEqual(second.filter((b) => b.kind === "song").map((b) => `${b.ref.bookId} ${b.ref.chapter}`), ["lps 100", "cant 11"]);
});

test("예식문: 부활절기의 아침은 부활송가이고(8절), 아침에 독서가 셋인 날은 둘째 독서까지만 송가가 있다", { skip: SKIP }, () => {
  const easter = riteOf("2026-04-20", "morning");
  assert.deepStrictEqual(titlesOf(easter).slice(0, 1), ["부활송가"]);
  assert.strictEqual(easter.find((b) => b.kind === "verses").verses.length, 8);
  assert.ok(!titlesOf(easter).includes("시편 95:1-7"));
  // 12월 24일: 구약, 송가, 서신, 송가, 복음(ADR-056 §3, ADR-059 §3)
  const eve = riteOf("2026-12-24", "morning");
  const order = eve.filter((b) => b.kind === "reading" || b.kind === "title").map((b) => (b.kind === "reading" ? `${b.n}독서` : b.text));
  assert.deepStrictEqual(order.slice(-5), ["1독서", "즈가리야송가", "2독서", "이사야 첫째 송가", "3독서"]);
});

test("예식문 데이터: 안내의 표에 적은 글은 모두 아침기도, 낮기도, 저녁기도, 밤기도, 성무일과 송가에 인쇄된 안내다(ADR-059 §5, ADR-068 §3, ADR-071 §3)", { skip: SKIP }, () => {
  const printed = new Set();
  for (const tab of ["morning", "midday", "evening", "compline"]) {
    const office = rite(tab);
    const items = [...(office.intro || []), ...office.sections.flatMap((s) => s.items.flatMap((it) => [it, ...(it.body || []), ...(it.items || [])]))];
    for (const it of items) if (it.type === "rubric") printed.add(it.text || (it.lines || []).join(" "));
  }
  // 요일별 송가가 싣는 183-191쪽 송가의 안내(ADR-059 §3). 이 예식의 `sections`는 송가 항목이다
  for (const song of rite("canticles").sections) for (const it of song.body || []) if (it.type === "rubric") printed.add(it.text || (it.lines || []).join(" "));
  for (const key of RUBRIC_TEXT.keys()) assert.ok(printed.has(key), `데이터에 없는 안내: ${key}`);
});

// ── 요일별 송가(ADR-059 §3) ──

/** 그날 그 기도의 요일별 송가, 송가 책(`cant`)의 장 번호로. */
const weeklyOf = (date, tab) => {
  rite("morning");
  const { office, resolve } = load();
  return plain(ctx.riteCanticlesOf(rites, tab, date, office(date)[tab], resolve)).map((s) => s.ref.chapter);
};

test("요일별 송가: 견본 날의 송가(ADR-059 §3)", { skip: SKIP }, () => {
  const cases = [
    ["2026-11-30", "morning", [4, 9], "월, 사도 성 안드레아: 주요축일(나)는 요일 줄"],
    ["2027-07-22", "morning", [1, 4], "목, 성 막달라 마리아: 2독서 뒤는 인쇄된 짝"],
    ["2026-12-24", "morning", [1, 9], "목, 대림절: 2독서 뒤만 절기 줄"],
    ["2026-12-24", "evening", [12, 13], "성탄 전일: 다음 날의 대축일 줄"],
    ["2027-05-15", "evening", [12, 13], "토, 성령강림 전일: 다음 날이 주일이어도 대축일 줄"],
    ["2027-01-09", "evening", [12, 13], "토, 주의 세례 전일"],
    ["2027-05-16", "morning", [1, 2], "성령강림주일: 주일 줄의 부활절 송가"],
    ["2027-03-28", "morning", [1, 2], "부활주일: 주일 줄의 부활절 송가"],
    ["2027-04-05", "morning", [11, 2], "옮겨 온 성모수태고지: 주요축일(가)"],
    ["2026-12-25", "morning", [11, 2], "성탄일"],
    ["2027-02-10", "morning", [7, 11], "재의 수요일: 수요일 사순절"],
    ["2027-03-25", "morning", [1, 9], "성 목요일: 목요일 사순절"],
    ["2027-09-13", "evening", [1, 13], "성 십자가 전야: 다음 날이 주요축일(나)라 그날의 요일 줄"],
    ["2027-02-15", "evening", [7, 13], "월, 사순절: 1독서 뒤만 절기 줄"],
  ];
  for (const [date, tab, chapters, why] of cases) assert.deepStrictEqual(weeklyOf(date, tab), chapters, `${date} ${tab} ${why}`);
});

test("요일별 송가: 183-191쪽 송가는 그 쪽에 인쇄된 대로 싣고 앞의 안내는 싣지 않는다", { skip: SKIP }, () => {
  const { office, resolve } = load();
  const blocks = plain(ctx.buildRite(rite("evening"), office("2027-02-15").evening, "2027-02-15", null,
    ctx.riteCanticlesOf(rites, "evening", "2027-02-15", office("2027-02-15").evening, resolve)));
  assert.deepStrictEqual(titlesOf(blocks).slice(1), ["참회송가", "시므온송가"]);
  assert.ok(!blocks.some((b) => b.kind === "rubric" && b.text.startsWith("특별히")));
  // 참회송가에는 송영이 인쇄되어 있지 않다(189쪽)
  const at = blocks.findIndex((b) => b.kind === "title" && b.text === "참회송가");
  const next = blocks.findIndex((b, i) => i > at && b.kind === "section");
  assert.ok(!blocks.slice(at, next).some((b) => b.kind === "line" && b.lines[0].startsWith("영광이 성부와")));
});

test("요일별 송가 데이터: 대축일의 전례일 id는 모두 principal이고, principal 가운데 나머지는 재의 수요일, 성 목·금·토요일, 부활밤뿐이다", { skip: SKIP }, () => {
  const principal = vm.runInContext("RITE_SCHEDULE_PRINCIPAL", ctx);
  const entries = [...read("sanctoral.json").entries, ...read("temporal-feasts.json").entries];
  const ranked = new Set(entries.filter((e) => e.rank === "principal").map((e) => e.id));
  for (const id of principal) assert.ok(ranked.has(id), `principal이 아니거나 없는 id: ${id}`);
  assert.deepStrictEqual([...ranked].filter((id) => !principal.has(id)).sort(), ["t-부활밤", "t-성-금요일", "t-성-목요일", "t-성-토요일", "t-재의-수요일"]);
  assert.strictEqual(entries.filter((e) => e.rank === "major_feast" && e.priority_group === "A").length, 11, "주요축일(가) 열하나");
});

test("요일별 송가 데이터: 배정표의 송가는 모두 찾을 수 있고, 기간의 끝은 엔진이 아는 날이다", { skip: SKIP }, () => {
  const canticles = rite("canticles");
  assert.deepStrictEqual(canticles.schedule.map((r) => r.key), ["sun", "mon", "tue", "wed", "thu", "fri", "sat", "feast"]);
  const chapters = (tab) => new Set([
    ...rite(tab).sections.find((s) => s.fill === "canticles").items.filter(isSong).map((it) => it.ref.chapter),
    ...canticles.sections.map((it) => it.ref.chapter),
  ]);
  for (const row of canticles.schedule) {
    for (const [tab, cells] of Object.entries(row.offices)) {
      for (const [season, list] of Object.entries(cells)) {
        assert.ok(season === "default" || Object.hasOwn(canticles.schedule_seasons, season), `${row.key} ${tab} ${season}`);
        for (const e of list) assert.ok(chapters(tab).has(e.chapter), `${row.key} ${tab} ${season} ${e.title}`);
      }
    }
  }
  for (const [season, when] of Object.entries(canticles.schedule_seasons)) {
    for (const end of [when.from, when.to]) assert.notStrictEqual(ctx.riteDayOf(end, 2027), null, `${season} ${end}`);
  }
});

test("요일별 송가: 2026-2028년의 모든 날에 아침과 저녁의 송가가 둘이다", { skip: SKIP }, () => {
  for (let d = "2026-01-01"; d <= "2028-12-31"; d = ctx.addDays(d, 1)) {
    for (const tab of ["morning", "evening"]) assert.strictEqual(weeklyOf(d, tab).length, 2, `${d} ${tab}`);
  }
});

test("예식문: 2026-2028년의 모든 날에 아침과 저녁의 예식문이 시편 칸과 본기도의 자리를 낸다", { skip: SKIP }, () => {
  const { office, resolve } = load();
  let days = 0;
  for (let d = "2026-01-01"; d <= "2028-12-31"; d = ctx.addDays(d, 1)) {
    const day = office(d);
    for (const tab of ["morning", "evening"]) {
      const blocks = ctx.buildRite(rite(tab), day[tab], d);
      const count = (kind) => blocks.filter((b) => b.kind === kind).length;
      assert.ok(count("psalms") >= 1, `${d} ${tab} 시편`);
      assert.strictEqual(count("collect"), 1, `${d} ${tab} 본기도`);
      const lessons = day[tab].readings.filter((r) => r.slot !== "psalm").length;
      assert.strictEqual(count("reading"), lessons, `${d} ${tab} 독서`);
      // 송가의 수: 독서가 하나면 하나, 둘 이상이면 둘
      const canticles = blocks.filter((b) => b.kind === "song" && b.ref.bookId === "cant").length;
      assert.strictEqual(canticles, Math.min(lessons, 2), `${d} ${tab} 송가`);
      // 안내는 모두 표의 경어체 글이다(본기도를 찾지 못한 화면의 안내도). 표에 없는 안내가 생기면 인쇄된 한다체로 보인다(ADR-059 §5).
      // 초대 시편 칩의 다른 시편을 고른 예식문도 본다. 고른 시편의 본문 안 안내는 그 시편을 고를 때만 실린다
      const choice = blocks.find((b) => b.kind === "choice");
      const picks = choice ? choice.titles.slice(1).map((_, k) => ctx.buildRite(rite(tab), day[tab], d, k + 2)) : [];
      for (const [k, variant] of [blocks, ...picks].entries()) {
        for (const b of variant) {
          const text = b.kind === "rubric" ? b.text : b.kind === "collect" ? b.rubric : null;
          if (text !== null) assert.ok(SHOWN_RUBRICS.has(text), `${d} ${tab} 칩 ${k + 1} 표에 없는 안내: ${text}`);
        }
      }
      // 고르는 묶음은 아침기도의 초대 시편 하나다. 묶음이 더 생기면 주소의 `invitatory`를 어느 묶음에 쓸지 다시 정한다(ADR-059 §3)
      assert.ok(count("choice") <= (tab === "morning" ? 1 : 0), `${d} ${tab} 고르는 묶음`);
      // 소제목 바로 뒤의 송가 제목은 화면이 소제목 줄에 적는다(lectionary.js `buildRiteBody`, ADR-059 §5, 사용자 결정 2026-12-01). 그 자리는
      // 독서 후 송가뿐이고, 독서 후 송가는 늘 송가 제목으로 시작한다. 요일별 송가를 켠 예식문도 같다
      const canticleSection = rite(tab).sections.find((s) => s.fill === "canticles").title;
      const weekly = ctx.buildRite(rite(tab), day[tab], d, null, ctx.riteCanticlesOf(rites, tab, d, day[tab], resolve));
      for (const variant of [blocks, weekly]) {
        variant.forEach((b, i) => {
          if (b.kind === "section") assert.strictEqual(variant[i + 1]?.kind === "title", b.title === canticleSection, `${d} ${tab} ${b.title}`);
        });
      }
    }
    days++;
  }
  assert.strictEqual(days, 1096);
});

// ── 밤기도(ADR-068 §3) ──

/** 밤기도를 고를 수 있는 모든 조합으로(시편 넷, 성서소구 넷, 본기도 셋, 이어지는 기도 둘). */
function* complineVariants() {
  for (let psalm = 1; psalm <= 4; psalm++) {
    for (let lesson = 1; lesson <= 4; lesson++) {
      for (let collect = 1; collect <= 3; collect++) {
        for (let prayer = 1; prayer <= 2; prayer++) yield plain(ctx.buildFixedRite(rite("compline"), { psalm, lesson, collect, prayer }));
      }
    }
  }
}

test("밤기도: 소제목의 차례, 칩과 번호 단추의 수", { skip: SKIP }, () => {
  const blocks = plain(ctx.buildFixedRite(rite("compline")));
  assert.deepStrictEqual(sectionsOf(blocks), ["죄의 고백", "시편송가", "성서소구", "주의 기도", "본기도", "시므온송가", "마침기도"]);
  const choices = blocks.filter((b) => b.kind === "choice");
  assert.deepStrictEqual(choices.map((b) => [b.param, b.titles]), [
    ["psalm", ["시편 4편", "시편 31:1-8, 15-17, 22-24", "시편 91편", "시편 134편"]],
    ["lesson", ["예레 14:9하", "마태 11:28-30", "히브 13:20-21", "1베드 5:8-9상"]],
  ]);
  assert.deepStrictEqual(choices[0].refs.map((r) => `${r.chapter}:${r.verseSpec}`), ["4:all", "31:1-8,15-17,22-24", "91:all", "134:all"]);
  assert.deepStrictEqual(blocks.filter((b) => b.kind === "numbers").map((b) => [b.param, b.count]), [["collect", 3], ["prayer", 2]]);
  assert.deepStrictEqual(blocks.find((b) => b.kind === "section" && b.title === "시므온송가"), { kind: "section", title: "시므온송가", source: "루가 2:29-32" });
  assert.deepStrictEqual(titlesOf(blocks), []);
});

test("밤기도: 어느 것을 골라도 안내는 모두 경어체이고, 성서소구에 괄호 출처가 남지 않으며, 라틴어 이름은 싣지 않는다", { skip: SKIP }, () => {
  let n = 0;
  for (const blocks of complineVariants()) {
    const rubrics = [...blocks.filter((b) => b.kind === "rubric").map((b) => b.text), ...blocks.filter((b) => b.kind === "numbers").map((b) => b.rubric)];
    for (const text of rubrics) assert.ok(text && text.endsWith("니다.") && SHOWN_RUBRICS.has(text), `표에 없는 안내: ${text}`);
    assert.ok(!JSON.stringify(blocks).includes("Nunc dimittis"));
    const at = blocks.findIndex((b) => b.kind === "choice" && b.param === "lesson");
    const lesson = blocks[at + 1];
    assert.ok(lesson.kind === "line" && lesson.lines.length === 1 && !lesson.lines[0].includes("("), lesson.lines.join("/"));
    n++;
  }
  assert.strictEqual(n, 96);
});

// ── 낮기도(ADR-071 §3) ──

/** 낮기도를 고를 수 있는 모든 조합으로(시편 셋, 성서소구 셋, 기도 셋과 「오늘」). `today`가 거짓이면 「오늘」이 없다. */
function* middayVariants(today = true) {
  for (let psalm = 1; psalm <= 3; psalm++) {
    for (let lesson = 1; lesson <= 3; lesson++) {
      for (let prayer = 1; prayer <= (today ? 4 : 3); prayer++) yield plain(ctx.buildFixedRite(rite("midday"), { psalm, lesson, prayer }, today));
    }
  }
}

test("낮기도: 소제목의 차례, 칩과 번호 단추의 수", { skip: SKIP }, () => {
  const blocks = plain(ctx.buildFixedRite(rite("midday"), {}, true));
  assert.deepStrictEqual(sectionsOf(blocks), ["시작송가", "성서소구", "주의 기도", "본기도"]);
  const choices = blocks.filter((b) => b.kind === "choice");
  assert.deepStrictEqual(choices.map((b) => [b.param, b.titles]), [
    ["psalm", ["시편 119:105-112", "시편 121편", "시편 126편"]],
    ["lesson", ["로마 5:3하-5", "2고린 5:17-18", "말라 1:11"]],
  ]);
  assert.deepStrictEqual(choices[0].refs.map((r) => `${r.chapter}:${r.verseSpec}`), ["119:105-112", "121:all", "126:all"]);
  assert.deepStrictEqual(blocks.filter((b) => b.kind === "numbers").map((b) => [b.param, b.name, b.count, b.today]), [["prayer", "기도", 3, true]]);
  assert.deepStrictEqual(titlesOf(blocks), []);
});

test("낮기도: 어느 것을 골라도 안내는 모두 경어체이고, 성서소구에 괄호 출처가 남지 않으며, 「오늘」이면 오늘의 본기도 자리다", { skip: SKIP }, () => {
  let n = 0;
  for (const blocks of middayVariants()) {
    const rubrics = [...blocks.filter((b) => b.kind === "rubric").map((b) => b.text), ...blocks.filter((b) => b.kind === "numbers").map((b) => b.rubric)];
    for (const text of rubrics) assert.ok(text && text.endsWith("니다.") && SHOWN_RUBRICS.has(text), `표에 없는 안내: ${text}`);
    const at = blocks.findIndex((b) => b.kind === "choice" && b.param === "lesson");
    const lesson = blocks[at + 1];
    assert.ok(lesson.kind === "line" && lesson.lines.length === 1 && !lesson.lines[0].includes("("), lesson.lines.join("/"));
    const numbers = blocks.find((b) => b.kind === "numbers");
    const after = blocks[blocks.indexOf(numbers) + 1];
    assert.strictEqual(after.kind === "collect", numbers.selected === 3, `${numbers.selected}: ${after.kind}`);
    n++;
  }
  assert.strictEqual(n, 36);
});

test("예식문 데이터: 앞에 빈 줄이 인쇄된 단락(blank_before)은 화면에서 단락 바로 뒤에 와서 띄워진다(사용자 결정 2026-12-04)", { skip: SKIP }, () => {
  // 화면은 단락 바로 뒤의 gap만 띄운다(`.rite-line + .rite-line--gap`). 안내나 칩 뒤에 오면 띄우지 않으므로, 데이터가 그런 자리에 표시를 달면 여기서 알린다
  const { office } = load();
  /** @param {any[]} blocks @param {string} label */
  const check = (blocks, label) => blocks.forEach((b, i) => {
    if (b.kind === "line" && b.gap) assert.strictEqual(blocks[i - 1]?.kind, "line", `${label}: ${b.lines[0]}`);
  });
  for (const blocks of complineVariants()) check(blocks, "밤기도");
  // 「오늘」을 고르면 빈 줄 앞이 오늘의 본기도(`collect`)라 이 검사에서 뺀다. 화면은 그 간격을 따로 둔다(ADR-071 §3)
  for (const blocks of middayVariants(false)) check(blocks, "낮기도");
  for (let d = "2026-01-01"; d <= "2026-12-31"; d = ctx.addDays(d, 1)) {
    for (const tab of ["morning", "evening"]) check(plain(ctx.buildRite(rite(tab), office(d)[tab], d)), `${d} ${tab}`);
  }
  // 서브모듈이 blank_before를 담은 데이터를 가리키기 전에는 표시가 없다
  const marked = JSON.stringify(read("daily-office.json")).includes("\"blank_before\"");
  if (marked) {
    const blocks = plain(ctx.buildFixedRite(rite("compline")));
    const bid = blocks.find((b) => b.kind === "line" && b.lines[0] === "하느님께 우리의 죄를 고백합시다.");
    assert.strictEqual(bid?.gap, true);
    // 178쪽에는 빈 줄이 없지만 아침기도, 저녁기도의 같은 자리처럼 띄운다(사용자 결정 2026-12-04)
    const grace = blocks.find((b) => b.kind === "line" && b.lines[0].startsWith("주 예수 그리스도의 은총과"));
    assert.strictEqual(grace?.gap, true);
  }
});
