// ── Unit tests for js/app/reading-progress.js ───────────────────────────────
// Run with: node --test tests/unit/reading-progress.test.js
//
// Runs the READING_CALC block in node:vm (same approach as verse-spec.test.js). ADR-069 §3-§4.

import test from "node:test";
import assert from "node:assert";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { loadStoreV2 } from "./harness.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = fs.readFileSync(path.resolve(__dirname, "../../js/app/reading-progress.js"), "utf8");

function extractBlock(name, source) {
  const begin = `// ── BEGIN ${name} ──`;
  const end = `// ── END ${name} ──`;
  const startIdx = source.indexOf(begin);
  const endIdx = source.indexOf(end);
  if (startIdx < 0 || endIdx < 0) throw new Error(`marker block ${name} not found`);
  return source.slice(startIdx, endIdx + end.length);
}

// A fresh sandbox per call: the block keeps the unit counts it learned (rememberUnitCount) in module state.
function loadCalc() {
  const c = { Object, Array, Number, String, Math, Infinity, Map, Set, console };
  vm.createContext(c);
  vm.runInContext(
    `${extractBlock("READING_CALC", SOURCE)}
     this.fns = { chapterCount, unitReadCounts, rememberUnitCount, parseUnitEntry, bookRounds, bookProgress, readingRate,
       readThroughs, cheerLines,
       cheerMessage, readingPlace, readingHref, bookListHref, addChapterRead, addUnitReads, removeUnitReads, partialCompletes,
       formatUnitRanges, setPartial, partialSeconds, addReadLog, placeRecord };`,
    c,
    { filename: "reading-progress.js" },
  );
  return c.fns;
}
const { chapterCount, unitReadCounts, parseUnitEntry, bookRounds, bookProgress, readingRate, readThroughs, cheerLines, cheerMessage, readingPlace,
  readingHref, bookListHref, addChapterRead, addUnitReads, removeUnitReads, partialCompletes, formatUnitRanges, setPartial,
  partialSeconds, addReadLog, placeRecord } = loadCalc();

// The tracker's pure timing rules (설계 reading-progress §5) run in their own sandbox: the block takes measurements
// only, no DOM.
const timingCtx = { Math, Number, Array, String, Infinity };
vm.createContext(timingCtx);
vm.runInContext(
  `${extractBlock("READING_TIMING", SOURCE)}
   this.fns = { isSeen, tickTime, wholeSeconds, lineNeed, allotReading, linesRead, initialFilled, leadingCount, unitsRead,
     READ_RATE, VISIT_MIN_MS };`,
  timingCtx,
  { filename: "reading-progress.js" },
);
const { isSeen, tickTime, wholeSeconds, lineNeed, allotReading, linesRead, initialFilled, leadingCount, unitsRead, READ_RATE,
  VISIT_MIN_MS } = timingCtx.fns;

const heardCtx = { Math, Number, Array, Object, Infinity };
vm.createContext(heardCtx);
vm.runInContext(
  `${extractBlock("AUDIO_HEARD", SOURCE)}
   this.fns = { unionRanges, recordHeard, heardEnough, heardSeconds };`,
  heardCtx,
  { filename: "reading-progress.js" },
);
const { unionRanges, recordHeard, heardEnough, heardSeconds } = heardCtx.fns;

// vm values carry the sandbox realm's prototypes; normalize before deepStrictEqual.
const plain = (v) => JSON.parse(JSON.stringify(v));

const gen = { id: "gen", name_ko: "창세기", chapter_count: 5, division: "old_testament" };
const exo = { id: "exo", name_ko: "출애굽기", chapter_count: 2, division: "old_testament" };
const lps = { id: "lps", name_ko: "전례시편", chapter_count: 3, division: "liturgical" };
const rec = (arr, extra = {}) => ({ counts: { A: { gen: arr } }, ...extra });

test("장의 횟수는 모든 기기의 합이다", () => {
  assert.equal(chapterCount({ counts: { A: { gen: [1, 2] }, B: { gen: [0, 1] } } }, "gen", 2), 3);
});

test("장의 횟수는 어긋난 값을 0으로 읽고 내장 속성 이름을 읽지 않는다", () => {
  const r = { counts: { A: { gen: [-1, 1.5, "x", null, 2] }, B: { gen: "x" }, C: "x", __proto__x: 1 } };
  assert.equal(chapterCount(r, "gen", 1), 0);
  assert.equal(chapterCount(r, "gen", 2), 0);
  assert.equal(chapterCount(r, "gen", 5), 2);
  assert.equal(chapterCount(r, "constructor", 1), 0);
  assert.equal(chapterCount({}, "gen", 1), 0);
  assert.equal(chapterCount({ counts: "x" }, "gen", 1), 0);
});

test("책의 완독 횟수는 가장 적게 읽은 장의 횟수이고, 장 수보다 긴 배열은 보지 않는다", () => {
  assert.equal(bookRounds(rec([2, 1, 1, 1, 1, 9]), gen), 1);
  assert.equal(bookRounds(rec([2, 1, 1, 1]), gen), 0);
  assert.equal(bookRounds(rec([2, 2, 2, 2, 2, 0]), gen), 2);
  assert.equal(bookRounds({}, gen), 0);
  assert.equal(bookRounds(rec([1]), { id: "x", chapter_count: 0 }), 0);
});

test("성서 목록의 독서율: 반올림한 정수이고, 읽기 시작한 책은 1% 아래로, 다 읽기 전에는 99% 위로 가지 않는다 (ADR-099 §5)", () => {
  assert.equal(readingRate(12, 50), 24);
  assert.equal(readingRate(2, 34), 6);           // 5.88은 6
  assert.equal(readingRate(1, 150), 1);          // 0.67도 0%가 아니다
  assert.equal(readingRate(149, 150), 99);
  assert.equal(readingRate(199, 200), 99);       // 99.5를 반올림해도 100%는 다 읽은 책에만
  assert.equal(readingRate(1, 1000), 1);
  assert.equal(readingRate(4, 4), 100);
  assert.equal(readingRate(0, 4), 0);
  assert.equal(readingRate(3, 0), 0);
});

test("성서 목록의 장별 표시: 다 읽은 장마다 참이고, 다 읽은 장이 없는 책과 전례 책은 null이다 (ADR-099 §5)", () => {
  assert.deepEqual(plain(bookProgress(rec([1, 0, 2, 0, 1]), gen)),
    { flags: [true, false, true, false, true], read: 3, total: 5, rate: 60 });
  assert.equal(bookProgress({}, gen), null, "기록이 없는 책");
  assert.equal(bookProgress(rec([0, 0, 0, 0, 0, 1]), gen), null, "장 수 밖의 장은 보지 않는다");
  assert.deepEqual(plain(bookProgress(rec([1, 1, 1, 1, 1, 1]), gen)).flags, [true, true, true, true, true]);
  // 일부만 읽은 장(멈춘 곳, 가운데만 읽은 단위)만 있는 책은 읽기 시작하지 않은 책이다(PM의 기본값)
  assert.equal(bookProgress({ partial: { gen: { 2: { r: 0, n: 31, v: 12 } } } }, gen), null);
  assert.equal(bookProgress({ verses: { A: { gen: { 2: [31, 0, 20, 25, 1] } } } }, gen), null);
  // 모든 단위를 읽은 장은 장의 횟수가 없어도 읽은 장이다(ADR-078 §3, 전례독서에서 읽은 것도 이렇게 들어온다)
  assert.deepEqual(plain(bookProgress({ verses: { A: { gen: { 2: [31, 0, 0, 30, 1] } } } }, gen)),
    { flags: [false, true, false, false, false], read: 1, total: 5, rate: 20 });
  assert.equal(bookProgress({ counts: { A: { lps: [1, 1, 1] } } }, lps), null, "전례시편은 시편 줄에 보인다");
  assert.equal(bookProgress(rec([1]), { id: "x", chapter_count: 0 }), null);
  // 여러 기기의 기록을 합친다
  assert.equal(bookProgress({ counts: { A: { exo: [1, 0] }, B: { exo: [0, 1] } } }, exo)?.rate, 100);
});

test("통독 횟수는 전례 책을 뺀 책들의 완독 횟수 가운데 가장 작은 값이다", () => {
  const r = { counts: { A: { gen: [2, 2, 2, 2, 2], exo: [3, 1] } } };
  assert.equal(readThroughs(r, [gen, exo, lps]), 1);
  assert.equal(readThroughs({ counts: { A: { gen: [1, 1, 1, 1, 1], exo: [1, 1] } } }, [gen, exo, lps]), 1);
  assert.equal(readThroughs(r, [gen, lps]), 2);
  assert.equal(readThroughs(r, [lps]), 0);
  assert.equal(readThroughs(r, []), 0);
});

test("읽던 위치는 이번 회차에 읽지 않은 가장 앞의 장이다", () => {
  assert.deepEqual(plain(readingPlace(rec([1, 1, 0, 1, 0]), gen)), { chapter: 3, verse: null, rounds: 0, started: true });
  assert.deepEqual(plain(readingPlace(rec([1, 1, 1, 1, 1]), gen)), { chapter: 1, verse: null, rounds: 1, started: true });
  assert.deepEqual(plain(readingPlace(rec([2, 1, 2, 1, 2]), gen)), { chapter: 2, verse: null, rounds: 1, started: true });
});

test("읽던 위치의 절은 그 장의 멈춘 기록이 이번 회차의 것일 때만 쓴다", () => {
  const mk = (p) => rec([0, 0, 0, 0, 0], { partial: { gen: p } });
  assert.equal(readingPlace(mk({ 1: { r: 0, n: 4, v: 7 } }), gen).verse, 7);
  assert.equal(readingPlace(mk({ 1: { r: 1, n: 4, v: 7 } }), gen).verse, null);
  assert.equal(readingPlace(mk({ 5: { r: 0, n: 4, v: 7 } }), gen).verse, null);
  assert.equal(readingPlace(mk({ 1: { r: 0, n: 0, v: 7 } }), gen).verse, null);
  assert.equal(readingPlace(mk({ 1: { r: 0, n: 4, v: 0 } }), gen).verse, null);
  const r3 = rec([1, 1, 0, 1, 0], { partial: { gen: { 3: { r: 0, n: 4, v: 7 } } } });
  assert.deepEqual(plain(readingPlace(r3, gen)), { chapter: 3, verse: 7, rounds: 0, started: true });
});

test("장의 가운데만 읽은 기록(verses)만 있어도 읽기 시작한 것이다", () => {
  assert.equal(readingPlace({ verses: { A: { gen: { 2: [31, 0, 20, 25, 1] } } } }, gen).started, true);
  assert.equal(readingPlace({ verses: { A: { gen: { 2: [31, 0, 25, 20, 1] } } } }, gen).started, false, "어긋난 값은 기록이 아니다");
  assert.equal(readingPlace({ verses: { A: { gen: { 9: [31, 0, 20, 25, 1] } } } }, gen).started, false, "책의 장 밖");
});

test("멈춘 기록만 있어도 읽기 시작한 것이고, 책의 장 밖의 기록은 세지 않는다", () => {
  assert.equal(readingPlace({ partial: { gen: { 2: { r: 0, n: 3, v: 2 } } } }, gen).started, true);
  assert.equal(readingPlace({ partial: { gen: { 9: { r: 0, n: 3, v: 2 } } } }, gen).started, false);
  assert.equal(readingPlace(rec([0, 0, 0, 0, 0, 3]), gen).started, false);
});

test("기록이 없거나 어긋난 책은 1장이고 started가 false다", () => {
  const none = { chapter: 1, verse: null, rounds: 0, started: false };
  assert.deepEqual(plain(readingPlace({}, gen)), none);
  assert.deepEqual(plain(readingPlace({ counts: { A: { gen: "x" } } }, gen)), none);
  assert.deepEqual(plain(readingPlace({ counts: { A: { gen: [-1, 1.5] } } }, gen)), none);
  assert.deepEqual(plain(readingPlace({}, { id: "x", chapter_count: 0 })), none);
  assert.deepEqual(plain(readingPlace({}, { id: "x" })), none);
});

test("읽던 위치의 주소: 절이 있으면 at 쿼리, 없으면 장, 기록이 없으면 1장", () => {
  assert.equal(readingHref({}, gen), "/gen/1");
  assert.equal(readingHref(rec([1, 1, 0, 1, 1]), gen), "/gen/3");
  assert.equal(readingHref(rec([1, 1, 0, 1, 1], { partial: { gen: { 3: { r: 0, n: 2, v: 9 } } } }), gen), "/gen/3?at=9");
});

test("성서 목록의 링크: 읽은 기록이 없는 책이 마지막에 읽은 책이면 이어읽기의 주소다(ADR-069 §4)", () => {
  const sir = { id: "sir", name_ko: "집회서", chapter_count: 51, division: "deuterocanon", has_prologue: true };
  assert.equal(bookListHref({}, gen, { bookId: "gen", chapter: 4, verse: 9 }), "/gen/4?resume=1");
  assert.equal(bookListHref({}, gen, { bookId: "gen", chapter: 4, verse: null }), "/gen/4?resume=1");
  assert.equal(bookListHref({}, sir, { bookId: "sir", chapter: "prologue", verse: null }), "/sir/prologue?resume=1");
  // 다른 책, 마지막에 읽은 곳이 없음, 그 책에 없는 장은 읽던 위치(기록이 없으니 1장)다
  assert.equal(bookListHref({}, gen, { bookId: "exo", chapter: 2, verse: 1 }), "/gen/1");
  assert.equal(bookListHref({}, gen, null), "/gen/1");
  assert.equal(bookListHref({}, gen, { bookId: "gen", chapter: 6, verse: 1 }), "/gen/1");
  assert.equal(bookListHref({}, gen, { bookId: "gen", chapter: 0, verse: 1 }), "/gen/1");
  assert.equal(bookListHref({}, gen, { bookId: "gen", chapter: "prologue", verse: null }), "/gen/1");
  // 읽은 기록이 있으면 마지막에 읽은 책이어도 읽던 위치다. 앞에서부터 읽다 멈춘 기록 하나도 기록이다
  assert.equal(bookListHref(rec([1, 1, 0, 1, 1]), gen, { bookId: "gen", chapter: 5, verse: 2 }), "/gen/3");
  assert.equal(bookListHref({ partial: { gen: { 4: { r: 0, n: 2, v: 9 } } } }, gen, { bookId: "gen", chapter: 4, verse: 9 }),
    "/gen/1");
  // 다른 책의 기록은 이 책의 기록이 아니다
  assert.equal(bookListHref({ counts: { A: { exo: [1] } } }, gen, { bookId: "gen", chapter: 3, verse: 2 }), "/gen/3?resume=1");
});

test("장을 읽으면 이 기기의 값에 1을 더하고 그 장의 멈춘 기록을 지운다", () => {
  const r = { partial: { gen: { 3: { r: 0, n: 2, v: 9 } } } };
  addChapterRead(r, "D", "gen", 3);
  assert.deepEqual(plain(r), { counts: { D: { gen: [0, 0, 1] } }, partial: {} });
  addChapterRead(r, "D", "gen", 3);
  assert.deepEqual(plain(r.counts.D.gen), [0, 0, 2]);
});

test("장을 읽어도 다른 장의 멈춘 기록은 남는다", () => {
  const r = { partial: { gen: { 3: { r: 0, n: 2, v: 9 }, 4: { r: 0, n: 1, v: 2 } } } };
  addChapterRead(r, "D", "gen", 3);
  assert.deepEqual(plain(r.partial), { gen: { 4: { r: 0, n: 1, v: 2 } } });
});

test("읽기 기록을 더할 때 내장 속성 이름의 칸을 새로 만든다", () => {
  const r = {};
  addChapterRead(r, "constructor", "constructor", 1);
  assert.deepEqual(plain(r), { counts: { constructor: { constructor: [1] } } });
  assert.equal(Object.hasOwn(r.counts, "constructor"), true);
});

test("멈춘 기록의 r은 기록할 때의 장의 횟수다", () => {
  const r = { counts: { A: { gen: [0, 1] }, B: { gen: [0, 1] } } };
  setPartial(r, "gen", 2, 5, 12);
  assert.deepEqual(plain(r.partial), { gen: { 2: { r: 2, n: 5, v: 12 } } });
  setPartial(r, "gen", 1, 1, 1);
  assert.equal(r.partial.gen[1].r, 0);
});

// ── 읽은 때와 걸린 시간(ADR-069 §2) ──

test("멈춘 기록에 걸린 시간을 함께 적고, 시간을 주지 않거나 어긋난 값이면 적지 않는다", () => {
  const r = {};
  setPartial(r, "gen", 2, 5, 12, 40);
  assert.deepEqual(plain(r.partial.gen[2]), { r: 0, n: 5, v: 12, d: 40 });
  setPartial(r, "gen", 2, 6, 13);
  assert.deepEqual(plain(r.partial.gen[2]), { r: 0, n: 6, v: 13 });
  for (const bad of [-1, 1.5, NaN, "40", null]) {
    setPartial(r, "gen", 3, 1, 1, bad);
    assert.deepEqual(plain(r.partial.gen[3]), { r: 0, n: 1, v: 1 }, String(bad));
  }
});

test("멈춘 기록의 걸린 시간은 이번 회차의 기록에서만 읽고, 없거나 어긋나면 0이다", () => {
  assert.equal(partialSeconds({ partial: { gen: { 2: { r: 0, n: 5, v: 12, d: 40 } } } }, "gen", 2), 40);
  assert.equal(partialSeconds({ partial: { gen: { 2: { r: 0, n: 5, v: 12 } } } }, "gen", 2), 0);
  assert.equal(partialSeconds({ partial: { gen: { 2: { r: 0, n: 5, v: 12, d: -3 } } } }, "gen", 2), 0);
  assert.equal(partialSeconds({ partial: { gen: { 2: { r: 0, n: 5, v: 12, d: "40" } } } }, "gen", 2), 0);
  // 그 장을 이미 한 번 센 뒤의 옛 기록(r이 장의 횟수와 다르다)
  assert.equal(partialSeconds({ counts: { A: { gen: [0, 1] } }, partial: { gen: { 2: { r: 0, n: 5, v: 12, d: 40 } } } }, "gen", 2), 0);
  assert.equal(partialSeconds({}, "gen", 2), 0);
});

test("읽은 때의 새 건: 시각, 책, 장, 걸린 시간, 곳, 새로 다 읽은 단위의 구간, 장의 단위 수(ADR-078 §4)", () => {
  const r = {};
  addReadLog(r, "matt", 5, 1796461200, 312, 0, "0-11", 48);
  addReadLog(r, "matt", 6, 1796461500, 95, 1, "0-33", 34);
  assert.deepEqual(plain(r.log), [[1796461200, "matt", 5, 312, 0, "0-11", 48], [1796461500, "matt", 6, 95, 1, "0-33", 34]]);
  assert.equal(Object.hasOwn(r, "log"), true);
});

test("구간이나 단위 수가 없으면 옛 건이다: 화면은 값 넷, 오디오는 끝에 1", () => {
  const r = {};
  addReadLog(r, "gen", 3, 1796461200, 312, 0);
  addReadLog(r, "gen", 4, 1796461500, 95, 1);
  addReadLog(r, "gen", 5, 1796461600, 9, 0, "", 31);
  addReadLog(r, "gen", 6, 1796461700, 9, 0, "0-1", 0);
  assert.deepEqual(plain(r.log), [[1796461200, "gen", 3, 312], [1796461500, "gen", 4, 95, 1], [1796461600, "gen", 5, 9],
    [1796461700, "gen", 6, 9]]);
});

test("addReadLog returns the entry it added, and null when it adds none", () => {
  const r = {};
  assert.deepEqual(plain(addReadLog(r, "gen", 3, 1796461200, 312, 0, "0-30", 31)), [1796461200, "gen", 3, 312, 0, "0-30", 31]);
  assert.deepEqual(plain(addReadLog(r, "gen", 4, 1796461500, 95, 1)), [1796461500, "gen", 4, 95, 1], "오디오로 센 옛 건은 끝에 1이 있다");
  assert.equal(addReadLog(r, "gen", 1, NaN, 10, 0), null, "어긋난 시각이면 null이다");
  assert.equal(r.log.length, 2);
});

test("읽은 때의 기록: 어긋난 걸린 시간은 0으로 적고, 어긋난 시각이면 건을 남기지 않으며, 배열이 아닌 log는 새로 만든다", () => {
  const r = { log: "x" };
  addReadLog(r, "gen", 1, 100, NaN, 0);
  addReadLog(r, "gen", 1, 101, -5, 0);
  addReadLog(r, "gen", 1, 102, 7.6, 0);
  assert.deepEqual(plain(r.log), [[100, "gen", 1, 0], [101, "gen", 1, 0], [102, "gen", 1, 8]]);
  for (const bad of [NaN, -1, 1.5, "100", undefined]) addReadLog(r, "gen", 1, bad, 10, 0);
  assert.equal(r.log.length, 3);
});

test("읽던 위치를 정하는 기록만 남긴 사본은 시각과 걸린 시간이 바뀌어도 같다", () => {
  const a = { counts: { A: { gen: [1] } }, partial: { gen: { 2: { r: 0, n: 5, v: 12, d: 40 } } }, log: [[100, "gen", 1, 60]], cheered: 1 };
  const b = { counts: { A: { gen: [1] } }, partial: { gen: { 2: { r: 0, n: 5, v: 12, d: 95 } } }, log: [[100, "gen", 1, 60], [200, "exo", 1, 5]] };
  assert.deepEqual(plain(placeRecord(a)), { counts: { A: { gen: [1] } }, partial: { gen: { 2: { r: 0, n: 5, v: 12 } } } });
  assert.deepEqual(plain(placeRecord(a)), plain(placeRecord(b)));
  // 멈춘 절이 달라지면 다르다
  const c = { ...a, partial: { gen: { 2: { r: 0, n: 6, v: 13, d: 40 } } } };
  assert.notDeepEqual(plain(placeRecord(a)), plain(placeRecord(c)));
  // 원본을 바꾸지 않고, 어긋난 기록에서도 던지지 않는다
  assert.equal(a.partial.gen[2].d, 40);
  assert.deepEqual(plain(placeRecord({ partial: "x", counts: 3 })), {});
  assert.deepEqual(plain(placeRecord({ partial: { gen: "x", exo: { 1: null, 2: { r: 0, n: 1, v: 1, d: 3 } } } })),
    { partial: { exo: { 2: { r: 0, n: 1, v: 1 } } } });
});

test("밀리초를 온전한 초로 내리고, 음수와 숫자가 아닌 값은 0이다", () => {
  assert.equal(wholeSeconds(12999), 12);
  assert.equal(wholeSeconds(999), 0);
  assert.equal(wholeSeconds(-5000), 0);
  assert.equal(wholeSeconds(NaN), 0);
});

test("들은 구간: 겹친 구간을 한 번만 세어 들은 길이를 초로 낸다", () => {
  assert.equal(heardSeconds({ d: 300, r: [[0, 100.4], [50, 120], [200, 290.2]] }), 210);
  assert.equal(heardSeconds({ d: 300, r: [[0, 99.6]] }), 100);   // 반올림한다
  assert.equal(heardSeconds({ d: 300, r: [] }), 0);
  assert.equal(heardSeconds(undefined), 0);
  assert.equal(heardSeconds({ d: 300, r: "x" }), 0);
});

// ── 장 읽기 재기(설계 §5) ──

test("보였다고 치는 요소: 절반 이상 보이거나 보이는 자리의 절반 이상을 덮는다", () => {
  assert.equal(isSeen(100, 140, 0, 800), true);
  assert.equal(isSeen(780, 840, 0, 800), false);   // 20px만 보인다
  assert.equal(isSeen(-500, 900, 0, 800), true);   // 화면보다 긴 절
  assert.equal(isSeen(0, 0, 0, 800), false);
});

test("보였다고 치는 요소의 경계: 꼭 절반이면 보인 것이고, 상단 바에 가린 몫은 빼고, 보이는 자리가 없으면 아무것도 보이지 않는다", () => {
  assert.equal(isSeen(770, 830, 0, 800), true);    // 60px 가운데 30px
  assert.equal(isSeen(40, 100, 80, 800), false);   // 상단 바(80) 아래로 20px만 나온다
  assert.equal(isSeen(60, 100, 80, 800), true);    // 40px 가운데 20px
  assert.equal(isSeen(900, 940, 0, 800), false);   // 보이는 자리 아래
  assert.equal(isSeen(-100, -40, 0, 800), false);  // 보이는 자리 위
  assert.equal(isSeen(100, 140, 500, 500), false); // 높이가 0인 보이는 자리
  assert.equal(isSeen(140, 100, 0, 800), false);   // 거꾸로 된 상자
  assert.equal(isSeen(NaN, 140, 0, 800), false);
  assert.equal(isSeen(200, 700, 300, 700), true);  // 보이는 자리(400)의 절반 이상(400)을 덮는다
});

test("한 번의 측정이 더하는 시간: 흐른 시간이고, 2초까지이며, 음수나 숫자가 아니면 0이다", () => {
  assert.equal(tickTime(1000), 1000);
  assert.equal(tickTime(60000), 2000);
  assert.equal(tickTime(-5), 0);
  assert.equal(tickTime(NaN), 0);
});

// ── 읽었는지 재는 규칙(ADR-078 §2, 설계 verse-reading-progress §5) ──

test("기준 속도는 초당 33음절이고, 방문이 3초가 되기 전에는 기록하지 않는다", () => {
  assert.equal(READ_RATE, 33);
  assert.equal(VISIT_MIN_MS, 3000);
});

test("줄마다 필요한 몫은 한글 음절 수이고, 한글이 없는 줄은 1이다", () => {
  assert.equal(lineNeed("¶ 한처음에 하느님께서 하늘과 땅을 지어내셨다."), 19);
  assert.equal(lineNeed("(24) Amen."), 1);
  assert.equal(lineNeed(""), 1);
  assert.equal(lineNeed("ABC 가나"), 2);
  assert.equal(lineNeed(undefined), 1);
});

test("1초마다 33음절을 보이는 줄에 위에서부터 나눠 주고 남은 것은 버린다", () => {
  const needs = [20, 20, 20];
  const filled = [0, 0, 0];
  allotReading(filled, needs, [true, true, true], 1000);
  assert.deepEqual(plain(filled), [20000, 13000, 0]);
  allotReading(filled, needs, [true, true, true], 1000);
  assert.deepEqual(plain(filled), [20000, 20000, 20000]);   // 둘째 줄이 7, 셋째 줄이 20을 받고 6이 남아 버린다
  // 다 채운 줄은 더 받지 않고, 남은 몫은 다음 측정으로 넘어가지 않는다
  const one = [0];
  allotReading(one, [5], [true], 1000);
  allotReading(one, [5], [true], 1000);
  assert.deepEqual(plain(one), [5000]);
});

test("보이지 않는 줄은 받지 않고, 함께 보이는 줄에 같은 시간을 겹쳐 주지 않는다", () => {
  const filled = [0, 0, 0];
  allotReading(filled, [10, 10, 10], [false, true, true], 1000);
  assert.deepEqual(plain(filled), [0, 10000, 10000]);
  // 짧은 줄 스무 개가 보이는 화면도 33음절씩만 읽는다(ADR-078 「검토한 대안」)
  const many = new Array(20).fill(0);
  allotReading(many, new Array(20).fill(10), new Array(20).fill(true), 1000);
  assert.equal(linesRead(many, new Array(20).fill(10)).filter(Boolean).length, 3);
});

test("350음절이 보이는 화면은 10.6초쯤 걸린다: 10초로는 모자라고 11초면 다 읽는다", () => {
  const needs = new Array(35).fill(10);
  const filled = new Array(35).fill(0);
  const seen = new Array(35).fill(true);
  for (let s = 0; s < 10; s++) allotReading(filled, needs, seen, 1000);
  assert.equal(linesRead(filled, needs).every(Boolean), false);
  allotReading(filled, needs, seen, 1000);
  assert.equal(linesRead(filled, needs).every(Boolean), true);
});

test("한 번의 측정은 2초까지만 더하고, 음수나 숫자가 아닌 시간은 아무것도 더하지 않는다", () => {
  const filled = [0, 0];
  allotReading(filled, [100, 100], [true, true], 60000);
  assert.deepEqual(plain(filled), [66000, 0]);
  allotReading(filled, [100, 100], [true, true], -1000);
  allotReading(filled, [100, 100], [true, true], NaN);
  assert.deepEqual(plain(filled), [66000, 0]);
  // 1밀리초 단위의 시간도 정수로 나눈다
  const f = [0];
  allotReading(f, [100], [true], 1003.7);
  assert.equal(f[0], Math.floor(1003.7 * 33));
});

test("이어 읽기: 멈춘 기록의 앞 n줄은 이미 읽은 것으로 두되, 마지막 줄은 이 방문에서 재야 한다", () => {
  assert.deepEqual(plain(initialFilled([3, 4, 5], 2)), [3000, 4000, 0]);
  assert.deepEqual(plain(initialFilled([3, 4, 5], 9)), [3000, 4000, 0]);
  assert.deepEqual(plain(initialFilled([3, 4, 5], 0)), [0, 0, 0]);
  assert.deepEqual(plain(initialFilled([], 3)), []);
  assert.equal(leadingCount(linesRead(initialFilled([3, 4, 5], 2), [3, 4, 5])), 2);
});

test("앞에서부터 이어서 참인 수", () => {
  assert.equal(leadingCount([true, true, false, true]), 2);
  assert.equal(leadingCount([]), 0);
  assert.equal(leadingCount([false]), 0);
});

test("단위는 그 단위의 줄이 모두 읽혔을 때 읽은 것이다: 운문의 여러 줄, 단위가 없는 줄, 줄이 없는 단위", () => {
  // 단위 0은 두 줄(운문), 단위 1은 한 줄, 단위 2는 줄이 없다. 넷째 줄은 이 장의 단위가 아니다
  const unitOf = [0, 0, 1, -1];
  assert.deepEqual(plain(unitsRead([true, false, true, false], unitOf, 3)), [false, true, false]);
  assert.deepEqual(plain(unitsRead([true, true, true, false], unitOf, 3)), [true, true, false]);
  assert.deepEqual(plain(unitsRead([true, true, true, true], [0, 0, 9, 1.5], 2)), [true, false]);
});

test("빨리 넘기면 화면마다 아래쪽 줄이 빠진다: 48절의 장을 화면(350음절)마다 머물며 초당 11, 22, 30음절은 다 읽고 36, 50음절은 못 읽는다", () => {
  // 절의 길이는 공동번역 본문의 분포(중간값 43음절, 5% 20, 95% 86, 설계 §12)를 따르는 정해진 수열이다. 공개 CI는 데이터를 받지
  // 않으므로(tests/README.md §1) 실제 장은 e2e의 속도 시험이 본다
  const needs = Array.from({ length: 48 }, (_, i) => 20 + ((i * 37 + 11) % 67));
  // 화면: 앞에서부터 350음절을 넘지 않게 담은 줄들. 다음 화면은 그다음 줄에서 시작한다
  const screens = [];
  for (let a = 0; a < needs.length;) {
    let b = a, sum = 0;
    while (b < needs.length && (b === a || sum + needs[b] <= 350)) sum += needs[b++];
    screens.push([a, b, sum]);
    a = b;
  }
  const run = (speed) => {
    const filled = needs.map(() => 0);
    for (const [a, b, sum] of screens) {
      const seen = needs.map((_, i) => i >= a && i < b);
      for (let s = 0; s < Math.ceil(sum / speed); s++) allotReading(filled, needs, seen, 1000);
    }
    return linesRead(filled, needs);
  };
  for (const speed of [11, 22, 30]) assert.equal(run(speed).every(Boolean), true, String(speed));
  for (const speed of [36, 50]) {
    const read = run(speed);
    assert.equal(read.every(Boolean), false, String(speed));
    // 빠진 줄은 그 화면의 아래쪽이다: 화면마다 읽은 줄이 앞에서부터 이어지고 그 뒤는 모두 빠진다
    for (const [a, b] of screens) {
      const part = read.slice(a, b);
      assert.equal(part.slice(leadingCount(part)).some(Boolean), false, `${speed} ${a}-${b}`);
    }
    assert.equal(read[0], true, "첫 화면의 첫 줄은 읽었다");
  }
});

// ── 절 단위의 기록(ADR-078 §1, §3, 설계 verse-reading-progress §6) ──

const matt = { id: "matt", name_ko: "마태오의 복음서", chapter_count: 28, division: "new_testament" };
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);

test("verses 값의 형식: [n, c, 시작, 끝, k, …]이고, 어긋나면 없는 것이다", () => {
  assert.deepEqual(plain(parseUnitEntry([48, 0, 0, 11, 1])), { n: 48, c: 0, ranges: [[0, 11, 1]] });
  assert.deepEqual(plain(parseUnitEntry([10, 2, 0, 1, 1, 3, 3, 2])), { n: 10, c: 2, ranges: [[0, 1, 1], [3, 3, 2]] });
  const bad = [
    undefined, null, "x", {}, [], [10, 0], [10, 0, 0, 1], [10, 0, 0, 1, 1, 2],   // 길이
    [0, 0, 0, 0, 1], [4097, 0, 0, 0, 1], [1.5, 0, 0, 0, 1], [10, -1, 0, 0, 1], [10, 0.5, 0, 0, 1], [10, 2 ** 21, 0, 0, 1],
    [10, 0, 0, 1, 0], [10, 0, 0, 1, -1], [10, 0, 0, 1, 1.5], [10, 0, 0, 1, 2 ** 21],   // k
    [10, 0, 3, 2, 1], [10, 0, 0, 10, 1], [10, 0, -1, 2, 1], [10, 0, "0", 2, 1],          // 구간
    [10, 0, 2, 4, 1, 4, 5, 1], [10, 0, 5, 6, 1, 1, 2, 1],                                  // 겹침, 차례
  ];
  for (const x of bad) assert.equal(parseUnitEntry(x), null, JSON.stringify(x));
  // 같은 k로 맞닿은 구간은 쓸 때 합치지만, 읽을 때는 받는다
  assert.notEqual(parseUnitEntry([10, 0, 0, 1, 1, 2, 3, 1]), null);
});

test("단위마다 읽은 횟수: 기기마다 장 횟수와 c + k 가운데 큰 값을 더한다", () => {
  const r = {
    counts: { A: { matt: [0, 0, 0, 0, 1] }, B: { matt: [0, 0, 0, 0, 0] } },
    verses: { B: { matt: { 5: [6, 0, 0, 2, 1, 4, 4, 2] } } },
  };
  assert.deepEqual(plain(unitReadCounts(r, "matt", 5, 6)), [2, 2, 2, 1, 3, 1]);
  assert.equal(chapterCount(r, "matt", 5, 6), 1);
  // 장 횟수가 c보다 크면(같은 기기에서 옛 버전으로 장을 셌다) 큰 값이다
  const old = { counts: { B: { matt: [0, 0, 0, 0, 2] } }, verses: { B: { matt: { 5: [6, 1, 0, 0, 2, 1, 1, 1] } } } };
  assert.deepEqual(plain(unitReadCounts(old, "matt", 5, 6)), [3, 2, 2, 2, 2, 2]);
  // verses에만 있는 기기도 센다
  assert.deepEqual(plain(unitReadCounts({ verses: { C: { matt: { 5: [3, 0, 1, 1, 1] } } } }, "matt", 5, 3)), [0, 1, 0]);
});

test("단위 수가 지금 데이터와 다른 값과 어긋난 값은 더 읽은 횟수가 없는 것이고, 장 횟수는 그대로다", () => {
  const r = { counts: { A: { matt: [0, 0, 0, 0, 1] } }, verses: { A: { matt: { 5: [47, 1, 0, 46, 1] } }, B: { matt: { 5: [48, 0, 0, 99, 1] } } } };
  assert.deepEqual(plain(unitReadCounts(r, "matt", 5, 48)), new Array(48).fill(1));
  assert.equal(chapterCount(r, "matt", 5, 48), 1);
  assert.deepEqual(plain(unitReadCounts(r, "matt", 5, 0)), []);
  assert.deepEqual(plain(unitReadCounts(r, "matt", 5, 1.5)), []);
  // 내장 속성 이름의 기기, 책, 장은 읽지 않는다
  const proto = JSON.parse('{"verses": {"__proto__": {"matt": {"5": [3, 0, 0, 2, 1]}}, "A": {"matt": {"__proto__": [3, 0, 0, 2, 1]}}}}');
  assert.deepEqual(plain(unitReadCounts(proto, "matt", 5, 3)), [0, 0, 0]);
});

test("단위 수를 주지 않으면: 이번 실행에서 연 장의 수, 아니면 값에 적힌 n이 모두 같을 때 그 값, 다르면 장 횟수만", () => {
  const fns = loadCalc();
  const r = { counts: { A: { matt: [0, 0, 0, 0, 0] } }, verses: { A: { matt: { 5: [3, 0, 0, 1, 1] } }, B: { matt: { 5: [3, 0, 2, 2, 1] } } } };
  assert.equal(fns.chapterCount(r, "matt", 5), 1, "적힌 n 3으로 센다: 두 기기가 장을 나눠 읽었다");
  const differ = { verses: { A: { matt: { 5: [3, 0, 0, 2, 1] } }, B: { matt: { 5: [4, 0, 0, 3, 1] } } } };
  assert.equal(fns.chapterCount(differ, "matt", 5), 0, "적힌 n이 다르면 더 읽은 횟수를 모두 없는 것으로 본다");
  fns.rememberUnitCount("matt", 5, 4);
  assert.equal(fns.chapterCount(differ, "matt", 5), 1, "연 장의 단위 수 4와 맞는 B의 값으로 센다");
  assert.equal(fns.chapterCount(r, "matt", 5), 0, "연 장의 단위 수와 다른 값은 세지 않는다");
  assert.equal(fns.chapterCount({ counts: { A: { matt: [0, 0, 0, 0, 2] } } }, "matt", 5), 2);
});

test("멈춘 기록의 u는 이번 회차의 것이고 단위 수보다 작을 때만 단위마다의 횟수에 1을 더한다", () => {
  const mk = (p, extra = {}) => ({ counts: { A: { matt: [0, 0, 0, 0, 0] } }, partial: { matt: { 5: p } }, ...extra });
  assert.deepEqual(plain(unitReadCounts(mk({ r: 0, n: 4, v: 3, u: 2 }), "matt", 5, 4)), [1, 1, 0, 0]);
  assert.deepEqual(plain(unitReadCounts(mk({ r: 0, n: 4, v: 3 }), "matt", 5, 4)), [0, 0, 0, 0], "u가 없는 옛 기록");
  assert.deepEqual(plain(unitReadCounts(mk({ r: 1, n: 4, v: 3, u: 2 }), "matt", 5, 4)), [0, 0, 0, 0], "지난 회차");
  assert.deepEqual(plain(unitReadCounts(mk({ r: 0, n: 4, v: 3, u: 4 }), "matt", 5, 4)), [0, 0, 0, 0], "u가 단위 수 이상");
  assert.deepEqual(plain(unitReadCounts(mk({ r: 0, n: 4, v: 3, u: 1.5 }), "matt", 5, 4)), [0, 0, 0, 0]);
  // 멈춘 기록과 다른 기기의 더 읽은 횟수가 함께 장을 덮으면 장을 다 읽은 것이다. 회차는 멈춘 기록을 빼고 센다
  const both = mk({ r: 0, n: 4, v: 3, u: 2 }, { verses: { B: { matt: { 5: [4, 0, 2, 3, 1] } } } });
  assert.deepEqual(plain(unitReadCounts(both, "matt", 5, 4)), [1, 1, 1, 1]);
  assert.equal(chapterCount(both, "matt", 5, 4), 1);
});

test("이 기기의 단위를 더하고, 모든 단위에 더 읽은 횟수가 있으면 장 횟수로 올린다", () => {
  const r = {};
  assert.equal(addUnitReads(r, "D", "matt", 5, 6, [0, 1, 2]), 0);
  assert.deepEqual(plain(r), { counts: { D: { matt: [0, 0, 0, 0, 0] } }, verses: { D: { matt: { 5: [6, 0, 0, 2, 1] } } } });
  addUnitReads(r, "D", "matt", 5, 6, [2, 3]);
  assert.deepEqual(plain(r.verses.D.matt[5]), [6, 0, 0, 1, 1, 2, 2, 2, 3, 3, 1]);
  r.partial = { matt: { 5: { r: 0, n: 2, v: 2 }, 6: { r: 0, n: 1, v: 1 } } };
  assert.equal(addUnitReads(r, "D", "matt", 5, 6, [4, 5]), 1, "올렸다");
  assert.deepEqual(plain(r.counts.D.matt), [0, 0, 0, 0, 1]);
  assert.deepEqual(plain(r.verses.D.matt[5]), [6, 1, 2, 2, 1], "2절만 한 번 더 읽었다");
  assert.deepEqual(plain(r.partial), { matt: { 6: { r: 0, n: 1, v: 1 } } }, "올리면 그 장의 멈춘 기록을 지운다");
  assert.deepEqual(plain(unitReadCounts(r, "matt", 5, 6)), [1, 1, 2, 1, 1, 1]);
  // 남은 더 읽은 횟수가 없으면 값을 지우고 빈 칸도 지운다
  addUnitReads(r, "D", "matt", 5, 6, [0, 1, 3, 4, 5]);
  assert.deepEqual(plain(r.counts.D.matt), [0, 0, 0, 0, 2]);
  assert.equal(Object.hasOwn(r, "verses"), false);
});

test("단위를 더할 때: 단위 수가 다른 옛 값은 버리고, 범위 밖과 겹친 단위는 무시하고, 단위가 없으면 아무것도 바꾸지 않는다", () => {
  const r = { verses: { D: { matt: { 5: [47, 0, 0, 46, 1] }, gen: { 1: [3, 0, 0, 0, 1] } } } };
  addUnitReads(r, "D", "matt", 5, 48, [0, 0, 1, 48, -1, 1.5, "2"]);
  assert.deepEqual(plain(r.verses.D.matt[5]), [48, 0, 0, 1, 1]);
  const before = JSON.stringify(r);
  assert.equal(addUnitReads(r, "D", "matt", 5, 48, []), 0);
  assert.equal(addUnitReads(r, "D", "matt", 5, 48, [99]), 0);
  assert.equal(addUnitReads(r, "D", "matt", 5, 0, [0]), 0);
  assert.equal(JSON.stringify(r), before);
  // 다른 기기의 값은 건드리지 않는다
  const two = { verses: { E: { matt: { 5: [4, 0, 0, 3, 1] } } } };
  addUnitReads(two, "D", "matt", 5, 4, [0, 1, 2, 3]);
  assert.deepEqual(plain(two.verses), { E: { matt: { 5: [4, 0, 0, 3, 1] } } });
  assert.deepEqual(plain(two.counts.D.matt), [0, 0, 0, 0, 1]);
});

test("이 기기의 값을 고칠 때 c를 지금의 장 횟수로 맞춘다(옛 버전으로 그 장을 센 경우)", () => {
  // c 0으로 적은 뒤 옛 버전이 장 횟수를 1 올렸다: 0-1의 c + k = 1은 장 횟수 1에 들어가 더 읽은 횟수가 없다
  const r = { counts: { D: { matt: [0, 0, 0, 0, 1] } }, verses: { D: { matt: { 5: [4, 0, 0, 1, 1, 2, 2, 3] } } } };
  addUnitReads(r, "D", "matt", 5, 4, [3]);
  assert.deepEqual(plain(r.verses.D.matt[5]), [4, 1, 2, 2, 2, 3, 3, 1]);
  assert.deepEqual(plain(unitReadCounts(r, "matt", 5, 4)), [1, 1, 3, 2]);
});

test("장을 읽으면 이 기기의 값의 c도 올려 더 읽은 횟수를 그대로 둔다", () => {
  const r = { counts: { D: { matt: [0, 0, 0, 0, 0] } }, verses: { D: { matt: { 5: [4, 0, 0, 1, 1] } } } };
  addChapterRead(r, "D", "matt", 5);
  assert.deepEqual(plain(r.verses.D.matt[5]), [4, 1, 0, 1, 1]);
  assert.deepEqual(plain(unitReadCounts(r, "matt", 5, 4)), [2, 2, 1, 1]);
  // 어긋난 값은 지운다
  const bad = { verses: { D: { matt: { 5: [4, 0, 3, 1, 1] } } } };
  addChapterRead(bad, "D", "matt", 5);
  assert.equal(Object.hasOwn(bad, "verses"), false);
});

test("읽던 위치 (나): 마태오 4장까지 읽고 전례독서로 5:1-12와 6장 전체를 읽으면 5장 처음, 5장을 읽으면 7장이다(ADR-078 §3)", () => {
  const fns = loadCalc();
  const r = { counts: { D: { matt: [1, 1, 1, 1] } } };
  fns.addUnitReads(r, "D", "matt", 5, 48, range(0, 11));
  assert.equal(fns.addUnitReads(r, "D", "matt", 6, 34, range(0, 33)), 1, "6장 전체는 장 횟수가 된다");
  assert.deepEqual(plain(fns.readingPlace(r, matt)), { chapter: 5, verse: null, rounds: 0, started: true });
  assert.equal(fns.readingHref(r, matt), "/matt/5");
  fns.addChapterRead(r, "D", "matt", 5);
  assert.deepEqual(plain(fns.readingPlace(r, matt)), { chapter: 7, verse: null, rounds: 0, started: true });
  // 5장의 1-12절은 두 번 읽었다
  assert.deepEqual(plain(fns.unitReadCounts(r, "matt", 5, 48)), [...new Array(12).fill(2), ...new Array(36).fill(1)]);
});

test("읽던 위치 (나): 일부만 읽은 장은 처음부터 다시 연다", () => {
  const fns = loadCalc();
  const r = { counts: { D: { matt: [1, 1, 1, 1] } } };
  fns.addUnitReads(r, "D", "matt", 5, 48, range(0, 46));
  assert.equal(fns.readingHref(r, matt), "/matt/5");
  assert.equal(fns.chapterCount(r, "matt", 5), 0);
});

test("멈춘 기록의 u를 적고, r은 멈춘 기록을 빼고 센 장의 회차다", () => {
  const r = { counts: { A: { matt: [0, 0, 0, 0, 0] } }, verses: { B: { matt: { 5: [4, 0, 0, 3, 1] } } } };
  setPartial(r, "matt", 5, 6, 3, 40, 2, 4);
  assert.deepEqual(plain(r.partial.matt[5]), { r: 1, n: 6, v: 3, d: 40, u: 2 });
  setPartial(r, "matt", 5, 6, 3, 40, 0, 4);
  assert.deepEqual(plain(r.partial.matt[5]), { r: 1, n: 6, v: 3, d: 40 }, "u가 1 미만이면 적지 않는다");
});

test("멈춘 기록과 이 기기의 더 읽은 횟수가 함께 장을 덮는지 본다(올림에 멈춘 기록을 넣는 때)", () => {
  const r = { verses: { D: { x: { 1: [6, 0, 3, 5, 1] } } } };
  assert.equal(partialCompletes(r, "D", "x", 1, 6, 3, []), true);
  assert.equal(partialCompletes(r, "D", "x", 1, 6, 2, []), false, "단위 2가 비었다");
  assert.equal(partialCompletes(r, "D", "x", 1, 6, 2, [2]), true, "이번 방문이 단위 2를 읽었다");
  assert.equal(partialCompletes({}, "D", "x", 1, 6, 3, [3, 4]), false);
  assert.equal(partialCompletes(r, "E", "x", 1, 6, 3, []), false, "다른 기기의 더 읽은 횟수는 이 기기의 올림에 들지 않는다");
  assert.equal(partialCompletes(r, "D", "x", 1, 6, 0, []), false);
  assert.equal(partialCompletes(r, "D", "x", 1, 0, 3, []), false);
});

test("장 횟수가 맡게 된 더 읽은 횟수를 뺀다: 0 밑으로 가지 않고, 다 빠지면 값을 지운다", () => {
  const r = { counts: { D: { x: [1] } }, verses: { D: { x: { 1: [4, 1, 0, 1, 2, 3, 3, 1] } } } };
  removeUnitReads(r, "D", "x", 1, 4, [0, 3, 2]);
  assert.deepEqual(plain(r.verses.D.x[1]), [4, 1, 0, 0, 1, 1, 1, 2]);
  removeUnitReads(r, "D", "x", 1, 4, [0, 1, 0, 1]);   // 같은 단위는 한 번만 뺀다
  assert.deepEqual(plain(r.verses.D.x[1]), [4, 1, 1, 1, 1]);
  removeUnitReads(r, "D", "x", 1, 4, [1, 2]);
  assert.equal(Object.hasOwn(r, "verses"), false);
  const other = { verses: { D: { x: { 1: [4, 0, 0, 3, 1] } } } };
  removeUnitReads(other, "D", "x", 1, 5, [0]);
  assert.deepEqual(plain(other.verses.D.x[1]), [4, 0, 0, 3, 1], "단위 수가 다른 값은 그대로다");
});

test("장의 횟수: 4096이 넘는 단위 수는 장 횟수만 본다", () => {
  assert.equal(chapterCount({}, "x", 1, 1e9), 0);
  assert.equal(chapterCount({ counts: { A: { x: [2] } } }, "x", 1, 5000), 2);
});

test("단위 번호를 기록의 구간으로 쓴다", () => {
  assert.equal(formatUnitRanges([0, 1, 2, 3, 11, 15, 16]), "0-3,11,15-16");
  assert.equal(formatUnitRanges([5, 3, 4, 4]), "3-5");
  assert.equal(formatUnitRanges([]), "");
  assert.equal(formatUnitRanges([-1, 1.5, 2]), "2");
});

test("읽던 위치를 정하는 기록에는 verses와 멈춘 기록의 u가 들어간다", () => {
  const a = { counts: { A: { gen: [1] } }, verses: { A: { gen: { 2: [3, 0, 0, 1, 1] } } }, partial: { gen: { 2: { r: 0, n: 5, v: 12, d: 40, u: 2 } } } };
  assert.deepEqual(plain(placeRecord(a)), { counts: { A: { gen: [1] } }, verses: { A: { gen: { 2: [3, 0, 0, 1, 1] } } }, partial: { gen: { 2: { r: 0, n: 5, v: 12, u: 2 } } } });
  assert.notDeepEqual(plain(placeRecord(a)), plain(placeRecord({ ...a, verses: { A: { gen: { 2: [3, 0, 0, 2, 1] } } } })));
});

// ── 동기화 병합과 함께(store-v2.js mergeReading, 설계 §6) ──

const { store } = loadStoreV2();
const merge = (a, b) => JSON.parse(JSON.stringify(store.mergeReading(a, b)));
// 옛 버전(verses를 모른다)의 병합: 장 횟수는 기기마다 큰 값, verses는 한쪽을 통째로 옮긴다(_copyUnknown). 어느 쪽인지 정한다
const oldMerge = (a, b, keep) => {
  const out = merge({ counts: a.counts }, { counts: b.counts });
  const v = (keep === "a" ? a : b).verses ?? (keep === "a" ? b : a).verses;
  return v ? { ...out, verses: JSON.parse(JSON.stringify(v)) } : out;
};

test("병합: 기기마다 장마다 값이 큰 것을 남기고, 장 횟수가 이미 담은 값은 지운다", () => {
  const a = { verses: { A: { matt: { 5: [4, 0, 0, 1, 1] } } } };
  const b = { verses: { A: { matt: { 5: [4, 0, 0, 2, 1] } }, B: { matt: { 5: [4, 0, 3, 3, 1] } } } };
  assert.deepEqual(merge(a, b).verses, { A: { matt: { 5: [4, 0, 0, 2, 1] } }, B: { matt: { 5: [4, 0, 3, 3, 1] } } });
  assert.deepEqual(merge(b, a).verses, merge(a, b).verses);
  // 올림 뒤의 장 횟수가 있으면 올림 전의 값은 지운다
  const promoted = { counts: { A: { matt: [0, 0, 0, 0, 1] } } };
  const before = { verses: { A: { matt: { 5: [4, 0, 0, 2, 1] } } } };
  assert.equal(merge(promoted, before).verses, undefined);
  // 값이 같은 크기면 JSON 문자열이 뒤에 오는 쪽(어느 차례로 합쳐도 같다)
  const x = { verses: { A: { matt: { 5: [4, 0, 0, 0, 2] } } } };
  const y = { verses: { A: { matt: { 5: [4, 0, 0, 1, 1] } } } };
  assert.deepEqual(merge(x, y).verses, merge(y, x).verses);
  // 어긋난 값은 버린다
  assert.equal(merge({ verses: { A: { matt: { 5: [4, 0, 3, 1, 1], x: [4, 0, 0, 0, 1] } } } }, {}).verses, undefined);
  assert.equal(merge({ verses: { A: "x", B: { matt: [1] } } }, { verses: 3 }).verses, undefined);
});

test("verses는 이 빌드가 아는 필드라 정리를 막지 않는다", () => {
  assert.deepEqual(JSON.parse(JSON.stringify(store.unknownReadingFields({ counts: {}, verses: {} }))), []);
});

test("병합은 합치는 차례와 상관없다: 세 사본의 여섯 차례와 묶는 방법이 모두 같은 결과다", () => {
  const p = {
    counts: { A: { matt: [0, 0, 0, 0, 1] }, B: { matt: [0, 0, 0, 0, 0], gen: [2] } },
    verses: { A: { matt: { 5: [4, 0, 0, 1, 1] } }, B: { matt: { 5: [4, 0, 0, 0, 1] }, gen: { 1: [3, 2, 1, 1, 1] } } },
    partial: { matt: { 5: { r: 0, n: 2, v: 2, u: 1 } } },
  };
  const q = {
    counts: { A: { matt: [0, 0, 0, 0, 0] }, C: { matt: [0, 0, 0, 0, 0] } },
    verses: { A: { matt: { 5: [4, 0, 0, 3, 1] } }, B: { matt: { 5: [4, 0, 0, 1, 1] } }, C: { matt: { 5: [4, 0, 2, 3, 2] } } },
  };
  const r = {
    counts: { A: { matt: [0, 0, 0, 0, 1] }, B: { gen: [1] } },
    verses: { A: { matt: { 5: [4, 1, 0, 2, 1] } }, B: { matt: { 5: [4, 0, 0, 0, 1, 2, 2, 1] }, gen: { 1: [3, 1, 0, 2, 3] } }, C: { matt: { 5: [4, 0, 2, 3, 1] } } },
  };
  const copies = { p, q, r };
  // 키의 차례는 보지 않는다(동기화도 sameReading으로 키 차례와 상관없이 비교한다)
  const stable = (v) => JSON.stringify(v, (_, x) => (x && typeof x === "object" && !Array.isArray(x)
    ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));
  const orders = [["p", "q", "r"], ["p", "r", "q"], ["q", "p", "r"], ["q", "r", "p"], ["r", "p", "q"], ["r", "q", "p"]];
  const results = new Set();
  for (const [x, y, z] of orders) {
    results.add(stable(merge(merge(copies[x], copies[y]), copies[z])));
    results.add(stable(merge(copies[x], merge(copies[y], copies[z]))));
  }
  assert.equal(results.size, 1, [...results].join("\n"));
  const m = JSON.parse([...results][0]);
  assert.equal(stable(merge(m, m)), stable(m), "같은 사본을 다시 합쳐도 그대로다");
  assert.ok(m.verses.A && m.verses.B && m.verses.C, "세 기기의 값이 모두 남는다");
});

test("옛 버전이 옮긴 지난 사본과 섞여도 한 번 읽은 것이 두 번이 되지 않는다(c를 함께 적는 까닭)", () => {
  const fns = loadCalc();
  // A(새 버전)가 1-5절을 읽고, 옛 버전 O가 그 사본을 받는다
  const A1 = {};
  fns.addUnitReads(A1, "A", "x", 1, 10, range(0, 4));
  const O1 = oldMerge({}, A1, "b");
  // A가 나머지를 읽어 장 횟수로 올린다. O는 장 횟수를 받지만 verses는 제 지난 사본을 남긴다
  const A2 = JSON.parse(JSON.stringify(A1));
  assert.equal(fns.addUnitReads(A2, "A", "x", 1, 10, range(5, 9)), 1);
  const O2 = oldMerge(O1, A2, "a");
  assert.deepEqual(O2.counts.A.x, [1]);
  assert.deepEqual(O2.verses.A.x[1], [10, 0, 0, 4, 1], "옛 버전의 파일에는 지난 사본과 늘어난 장 횟수가 함께 있다");
  // 새 기기 B가 두 파일을 어느 차례로 합치든 모든 절이 한 번이다
  for (const m of [merge(A2, O2), merge(O2, A2), merge(merge({}, O2), A2)]) {
    assert.deepEqual(fns.unitReadCounts(m, "x", 1, 10), new Array(10).fill(1), JSON.stringify(m));
    assert.equal(fns.chapterCount(m, "x", 1, 10), 1);
  }
  // O의 파일만 받아도(A의 파일이 아직 없다) 지난 사본은 c 0의 상태로 읽힌다: 줄지도, 두 배가 되지도 않는다
  assert.deepEqual(fns.unitReadCounts(merge({}, O2), "x", 1, 10), new Array(10).fill(1));
  assert.deepEqual(fns.unitReadCounts(merge({}, O1), "x", 1, 10), [1, 1, 1, 1, 1, 0, 0, 0, 0, 0]);
});

test("옛 버전과 함께 써도 완독과 읽던 위치가 뒤로 가지 않는다: 옛 버전은 verses를 지우지 않고 장 횟수를 줄이지 않는다", () => {
  const fns = loadCalc();
  const N = { counts: { N: { matt: [1, 1, 1, 1] } } };
  fns.addUnitReads(N, "N", "matt", 5, 48, range(0, 11));
  // 옛 버전이 4장까지의 장 횟수와 이 값을 받아 제 기록과 합치고(자기 장 하나를 더 읽었다) 다시 올린다
  const O = oldMerge({ counts: { O: { matt: [0, 0, 0, 0, 0, 0, 1] } } }, N, "b");
  const back = merge(N, O);
  assert.deepEqual(fns.unitReadCounts(back, "matt", 5, 48), [...new Array(12).fill(1), ...new Array(36).fill(0)]);
  assert.equal(fns.readingHref(back, matt), "/matt/5");
  assert.equal(fns.bookRounds(back, matt), 0);
});

test("들은 구간: 나눠 들은 구간과 겹친 구간을 합친다", () => {
  assert.deepEqual(plain(unionRanges([[0, 120]], [[118, 300], [400, 500]])), [[0, 300], [400, 500]]);
  assert.deepEqual(plain(unionRanges([[0, 10]], [[10, 20]])), [[0, 20]]);
});

test("들은 구간: 건너뛴 구간은 들은 것이 아니므로 90%에 모자란다", () => {
  assert.equal(heardEnough({ d: 300, r: [[0, 100], [200, 300]] }), false);
  assert.equal(heardEnough({ d: 300, r: [[0, 270]] }), true);
  assert.equal(heardEnough(undefined), false);
});

test("들은 구간: 오디오 길이가 바뀐 장은 모은 구간을 버린다", () => {
  const a = recordHeard({}, "gen-1", 300, [[0, 100]]);
  assert.deepEqual(plain(recordHeard(a, "gen-1", 300.4, [[100, 150]])["gen-1"]), { d: 300.4, r: [[0, 150]] });
  assert.deepEqual(plain(recordHeard(a, "gen-1", 312.5, [[200, 250]])["gen-1"]), { d: 312.5, r: [[200, 250]] });
});

test("들은 구간: 끝까지 듣지 않은 장은 최근 50장까지만 둔다", () => {
  let s = {};
  for (let i = 1; i <= 51; i++) s = recordHeard(s, `gen-${i}`, 100, [[0, 10]]);
  const keys = Object.keys(s);
  assert.equal(keys.length, 50);
  assert.equal(keys[0], "gen-2");
  s = recordHeard(s, "gen-2", 100, [[10, 20]]);
  assert.equal(Object.keys(s).at(-1), "gen-2");
});

test("축하 문구: 첫 문장은 처음과 두 번째부터가 다르고, 둘째 문장은 다음 줄에 온다", () => {
  assert.equal(cheerMessage(1, 0), `성서 73권, 1,328장을 모두 읽으셨습니다.\n${cheerLines(1)[0]}`);
  assert.equal(cheerMessage(2, 0), `성서 73권, 1,328장을 모두 2번 읽으셨습니다.\n${cheerLines(2)[0]}`);
});

test("축하 문구: 둘째 문장은 고르는 수에 따라 목록에서 하나씩 나오고, 다시 읽은 사람의 문장은 두 번째부터 섞인다", () => {
  const first = cheerLines(1), again = cheerLines(2);
  assert.equal(first.length, 9);
  assert.equal(again.length, 11);
  assert.deepEqual(Array.from(again.slice(0, 9)), Array.from(first));
  assert.equal(new Set(again).size, 11);
  for (const [n, lines] of [[1, first], [2, again]]) {
    // 구간 [i/len, (i+1)/len)의 가운데 값이 i번째 문장을 고른다
    lines.forEach((line, i) => assert.equal(cheerMessage(n, (i + 0.5) / lines.length).split("\n")[1], line));
    assert.equal(cheerMessage(n, 0.999999).split("\n")[1], lines.at(-1));
  }
  assert.ok(!first.includes("다시 읽으니 새로운 구절이 보이셨나요? 👀"));
  assert.ok(again.includes("다시 읽으니 새로운 구절이 보이셨나요? 👀"));
});

test("축하 문구: 고르는 수가 0 이상 1 미만이 아니면 첫 문장을 쓴다", () => {
  for (const pick of [1, -0.1, NaN, undefined, 2])
    assert.equal(cheerMessage(1, pick).split("\n")[1], cheerLines(1)[0]);
});

// ── 전례독서 화면과 전례시편 화면(ADR-078 §5, 설계 §8, §9, 3단계 계획) ──

const passageCtx = { Math, Number, Array, String, Object, Map, Set, Infinity };
vm.createContext(passageCtx);
vm.runInContext(
  `${extractBlock("PASSAGE_UNITS", SOURCE)}
   this.fns = { groupedUnitsRead, validPsalmMap, psalmUnitsRead, secondsByKey, LECTIONARY_PLACES, PSALTER_PLACE };`,
  passageCtx,
  { filename: "reading-progress.js" },
);
const { groupedUnitsRead, validPsalmMap, psalmUnitsRead, secondsByKey, LECTIONARY_PLACES, PSALTER_PLACE } = passageCtx.fns;
const unitsByKey = (m) => Object.fromEntries([...m].map(([k, v]) => [k, [...v].sort((a, b) => a - b)]));

test("곳의 번호: 감사성찬례 2, 아침기도 3, 낮기도 4, 저녁기도 5, 밤기도 6, 전례시편 화면 7", () => {
  assert.deepEqual(plain(LECTIONARY_PLACES), { eucharist: 2, morning: 3, midday: 4, evening: 5, compline: 6 });
  assert.equal(PSALTER_PLACE, 7);
});

test("전례독서의 단위: 성서 본문의 줄만 세고, 기도문과 지시문(키가 없는 줄)은 시간만 나눠 받는다", () => {
  // 줄: 기도문, 마태 5장 단위 0의 두 줄, 단위 1, 지시문
  const read = [true, true, true, false, true];
  const keyOf = [null, "matt:5", "matt:5", "matt:5", null];
  const unitOf = [-1, 0, 0, 1, -1];
  const groupOf = [-1, 0, 0, 0, -1];
  assert.deepEqual(unitsByKey(groupedUnitsRead(read, keyOf, unitOf, groupOf)), { "matt:5": [0] });
});

test("반만 실린 절: 화면에 그린 반쪽의 줄이 모두 읽히면 그 단위를 센다(사용자 결정 2026-12-24)", () => {
  // 운문 절의 줄 셋 가운데 독서표가 「8상」으로 앞의 둘만 실었다. 그린 두 줄을 읽으면 단위 7을 센다
  assert.deepEqual(unitsByKey(groupedUnitsRead([true, true], ["isa:40", "isa:40"], [7, 7], [0, 0])), { "isa:40": [7] });
  assert.deepEqual(unitsByKey(groupedUnitsRead([true, false], ["isa:40", "isa:40"], [7, 7], [0, 0])), {});
});

test("같은 절이 한 화면에 두 번 나오면 한 번만 세고, 어느 한 자리를 다 읽으면 센다", () => {
  // 초대 시편과 그날의 시편이 같은 편: 두 자리(그룹 0, 1)에 같은 단위 2가 있다
  const keyOf = ["lps:95", "lps:95", "lps:95", "lps:95"];
  const unitOf = [2, 2, 2, 2];
  const groupOf = [0, 0, 1, 1];
  assert.deepEqual(unitsByKey(groupedUnitsRead([true, true, false, false], keyOf, unitOf, groupOf)), { "lps:95": [2] });
  assert.deepEqual(unitsByKey(groupedUnitsRead([true, false, true, false], keyOf, unitOf, groupOf)), {}, "어느 자리도 다 읽지 않았다");
  assert.deepEqual(unitsByKey(groupedUnitsRead([true, true, true, true], keyOf, unitOf, groupOf)), { "lps:95": [2] }, "두 번 읽어도 한 번");
});

test("같은 장을 지나는 두 독서와 장을 넘는 독서는 장마다 따로 모은다", () => {
  const got = groupedUnitsRead([true, true, true], ["jonah:1", "jonah:2", "jonah:1"], [16, 0, 16], [0, 1, 2]);
  assert.deepEqual(unitsByKey(got), { "jonah:1": [16], "jonah:2": [0] });
});

test("대조표의 형식: 전례시편 단위마다 비지 않은 오름차순 목록, 시편 단위 수 안", () => {
  assert.equal(validPsalmMap([[0], [0, 1], [2]], 3, 3), true);
  for (const [units, n, count] of [
    [[[0], [0, 1]], 3, 3],        // 길이가 다르다
    [[[0], [], [2]], 3, 3],       // 빈 목록
    [[[0], [1, 0], [2]], 3, 3],   // 오름차순이 아니다
    [[[0], [1, 1], [2]], 3, 3],   // 겹친다
    [[[0], [1], [3]], 3, 3],      // 범위 밖
    [[[0], [1], [2]], 3, "3"],    // 단위 수가 숫자가 아니다
    [[[0], [1], [2]], 3, 0],
    [null, 0, 1],
    ["x", 1, 1],
  ]) assert.equal(validPsalmMap(units, n, count), false, JSON.stringify(units));
});

test("전례시편을 시편의 단위로: 시편 단위에 대응하는 전례시편 단위가 모두 읽혀야 그 시편 단위를 읽은 것이다", () => {
  // 23편: 전례시편 2절(단위 1)이 시편 1절의 끝 줄과 2절에 걸친다
  const map = [[0], [0, 1], [2], [3], [3], [4], [5]];
  assert.deepEqual(plain(psalmUnitsRead(new Set([0]), map, 6)), [], "시편 1절은 전례시편 1, 2절이 모두 읽혀야 한다");
  assert.deepEqual(plain(psalmUnitsRead(new Set([0, 1]), map, 6)), [0, 1]);
  assert.deepEqual(plain(psalmUnitsRead(new Set([3]), map, 6)), [], "시편 4절은 전례시편 단위 둘(3, 4)에 나뉘어 있다");
  assert.deepEqual(plain(psalmUnitsRead(new Set([0, 1, 2, 3, 4, 5, 6]), map, 6)), [0, 1, 2, 3, 4, 5]);
  // 대응하는 전례시편 단위가 없는 시편 단위는 읽히지 않는다
  assert.deepEqual(plain(psalmUnitsRead(new Set([0, 1]), [[0], [1]], 3)), [0, 1]);
});

test("장마다의 시간: 방문의 보인 시간을 줄에 나눠 준 몫의 비율로 나누고, 기도문의 몫은 어느 장에도 들지 않는다", () => {
  // 방문 60초, 몫은 기도문 1, 마태 5장 3, 시편 23편 2: 마태 30초, 시편 20초, 기도문의 10초는 어느 장에도 없다
  const got = secondsByKey([10000, 10000, 20000, 20000], [null, "matt:5", "matt:5", "ps:23"], 60000);
  assert.deepEqual(Object.fromEntries(got), { "matt:5": 30, "ps:23": 20 });
  assert.deepEqual(Object.fromEntries(secondsByKey([0, 0], ["matt:5", null], 9000)), { "matt:5": 0 }, "나눠 준 몫이 없으면 0");
});

test("addReadLog: 전례독서 탭의 건은 화면의 날짜를 여덟째 값으로 적고, 다른 곳과 어긋난 날짜는 적지 않는다(ADR-103 설계 §4)", () => {
  const r = {};
  assert.deepEqual(plain(addReadLog(r, "matt", 5, 1766534400, 212, 3, "0-11", 48, "2026-12-24")),
    [1766534400, "matt", 5, 212, 3, "0-11", 48, "2026-12-24"]);
  assert.deepEqual(plain(addReadLog(r, "ps", 23, 1766534400, 20, 2, "0-5", 6, "2026-12-24")).length, 8);
  assert.deepEqual(plain(addReadLog(r, "matt", 5, 1766534400, 212, 0, "0-11", 48, "2026-12-24")),
    [1766534400, "matt", 5, 212, 0, "0-11", 48], "장 화면에는 적지 않는다");
  assert.deepEqual(plain(addReadLog(r, "ps", 23, 1766534400, 20, 7, "0-5", 6, "2026-12-24")).length, 7, "전례시편 화면에도 적지 않는다");
  for (const bad of ["2026-13-01", "2026-1-1", "", 20261224, undefined]) {
    assert.equal(addReadLog(r, "matt", 5, 1766534400, 212, 3, "0-11", 48, /** @type {any} */ (bad)).length, 7, String(bad));
  }
});

test("여덟째 값이 날짜인 건은 지금의 병합이 받는 형식이라 옛 버전도 버리지 않는다(ADR-103 설계 §4)", () => {
  const entry = [1766534400, "matt", 5, 212, 3, "0-11", 48, "2026-12-24"];
  assert.equal(store.isLogEntry(entry), true);
  const merged = JSON.parse(JSON.stringify(store.mergeLog([entry], [[1766534300, "matt", 4, 100]])));
  assert.deepEqual(merged, [[1766534300, "matt", 4, 100], entry]);
  assert.deepEqual(merge({ log: [entry] }, { log: [] }).log, [entry]);
  assert.equal(store.isLogEntry([...entry, "x"]), false, "아홉 값은 받지 않는다: 날짜가 옛 버전과 맞는 형식의 마지막 자리다");
});
