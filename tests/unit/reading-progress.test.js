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

const ctx = { Object, Array, Number, String, Math, Infinity, console };
vm.createContext(ctx);
vm.runInContext(
  `${extractBlock("READING_CALC", SOURCE)}
   this.fns = { chapterCount, bookRounds, readThroughs, cheerLines, cheerMessage, readingPlace, readingHref, bookListHref,
     addChapterRead, setPartial, partialSeconds, addReadLog, placeRecord };`,
  ctx,
  { filename: "reading-progress.js" },
);
const { chapterCount, bookRounds, readThroughs, cheerLines, cheerMessage, readingPlace, readingHref, bookListHref, addChapterRead,
  setPartial, partialSeconds, addReadLog, placeRecord } = ctx.fns;

// The tracker's pure timing rules (설계 reading-progress §5) run in their own sandbox: the block takes measurements
// only, no DOM.
const timingCtx = { Math, Number, Array, Infinity };
vm.createContext(timingCtx);
vm.runInContext(
  `${extractBlock("READING_TIMING", SOURCE)}
   this.fns = { isSeen, addSeenTime, readPrefix, initialTimes, visibleBottom, seenNeeds, visitPrefix, tickTime, wholeSeconds, SEEN_MS };`,
  timingCtx,
  { filename: "reading-progress.js" },
);
const { isSeen, addSeenTime, readPrefix, initialTimes, visibleBottom, seenNeeds, visitPrefix, tickTime, wholeSeconds, SEEN_MS } = timingCtx.fns;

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

test("장을 셀 때 센 시각과 걸린 시간을 한 건 남기고, 오디오로 센 건은 끝에 1을 단다", () => {
  const r = {};
  addReadLog(r, "gen", 3, 1796461200, 312, false);
  addReadLog(r, "gen", 4, 1796461500, 95, true);
  assert.deepEqual(plain(r.log), [[1796461200, "gen", 3, 312], [1796461500, "gen", 4, 95, 1]]);
  assert.equal(Object.hasOwn(r, "log"), true);
});

test("읽은 때의 기록: 어긋난 걸린 시간은 0으로 적고, 어긋난 시각이면 건을 남기지 않으며, 배열이 아닌 log는 새로 만든다", () => {
  const r = { log: "x" };
  addReadLog(r, "gen", 1, 100, NaN, false);
  addReadLog(r, "gen", 1, 101, -5, false);
  addReadLog(r, "gen", 1, 102, 7.6, false);
  assert.deepEqual(plain(r.log), [[100, "gen", 1, 0], [101, "gen", 1, 0], [102, "gen", 1, 8]]);
  for (const bad of [NaN, -1, 1.5, "100", undefined]) addReadLog(r, "gen", 1, bad, 10, false);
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

test("한 번에 더하는 시간은 2초까지다", () => {
  const t = [0, 0]; addSeenTime(t, [true, false], 60000); assert.deepEqual(plain(t), [2000, 0]);
});

test("보인 요소에만 흐른 시간을 더하고, 음수나 숫자가 아닌 시간은 0이다", () => {
  const t = [500, 0, 100];
  addSeenTime(t, [true, true, false], 1000);
  assert.deepEqual(plain(t), [1500, 1000, 100]);
  addSeenTime(t, [true, true, true], -3000);
  addSeenTime(t, [true, true, true], NaN);
  assert.deepEqual(plain(t), [1500, 1000, 100]);
});

test("앞에서부터 이어서 10초를 넘긴 요소만 센다", () => {
  assert.equal(readPrefix([10000, 11000, 3000, 20000]), 2);
  assert.equal(readPrefix([]), 0);
  assert.equal(readPrefix([9999]), 0);
  assert.equal(readPrefix([3000, 3000], 2000), 2);
  assert.equal(SEEN_MS, 10000);
});

test("모든 요소가 10초를 넘으면 다 읽은 것이다", () => {
  const t = [0, 0];
  for (let i = 0; i < 4; i++) addSeenTime(t, [true, true], 2000);
  addSeenTime(t, [true, true], 1000);
  assert.equal(readPrefix(t) === t.length, false);   // 9초
  addSeenTime(t, [true, true], 1000);
  assert.equal(readPrefix(t) === t.length, true);    // 10초
});

test("이어 읽기: 멈춘 기록의 앞 n개는 이미 10초를 넘긴 것으로 두되, 마지막 요소는 이 방문에서 재야 한다", () => {
  assert.deepEqual(plain(initialTimes(4, 2)), [SEEN_MS, SEEN_MS, 0, 0]);
  assert.deepEqual(plain(initialTimes(3, 0)), [0, 0, 0]);
  assert.deepEqual(plain(initialTimes(3, 9)), [SEEN_MS, SEEN_MS, 0]);   // 지금 데이터보다 긴 기록
  assert.deepEqual(plain(initialTimes(0, 2)), []);
  assert.equal(readPrefix(initialTimes(4, 2)), 2);
});

// ── 장을 연 때 보이던 요소의 채울 시간(ADR-069 §1) ──

test("장을 연 때 보이던 요소의 채울 시간은 본문 자리의 위 끝에서 요소 가운데까지의 거리에 비례한다", () => {
  // 본문 자리 100-900(높이 800). 가운데가 180(10분의 1), 500(절반), 900(맨 아래)인 요소
  const needs = seenNeeds([[160, 200], [480, 520], [880, 920]], 100, 900);
  assert.deepEqual(plain(needs), [1000, 5000, 10000]);
});

test("장을 연 때 보이지 않던 요소의 채울 시간은 10초다: 본문 자리 아래, 위, 상자가 없는 요소", () => {
  assert.deepEqual(plain(seenNeeds([[950, 990], [20, 60], [0, 0], [NaN, 40]], 100, 900)), [10000, 10000, 10000, 10000]);
  assert.deepEqual(plain(seenNeeds([[160, 200]], 500, 500)), [10000]);   // 본문 자리가 없다
});

test("본문 자리의 위 끝에 걸친 요소도 한 번은 재어져야 한다: 채울 시간은 0이 되지 않는다", () => {
  const [need] = seenNeeds([[80, 120]], 100, 900);   // 가운데가 위 끝이다
  assert.equal(need > 0, true);
  assert.equal(readPrefix([0], [need]), 0);
  assert.equal(readPrefix([1000], [need]), 1);
});

test("화면보다 긴 요소의 채울 시간은 10초를 넘지 않는다", () => {
  assert.deepEqual(plain(seenNeeds([[50, 2000]], 100, 900)), [10000]);
});

test("본문 자리의 절반보다 길고 자리보다 짧은 요소의 채울 시간은 가운데까지의 거리를 쓴다", () => {
  // 본문 자리 0-800. 요소 100-700(높이 600)은 절반(300)이 보이는 동안, 곧 400px을 올라가는 동안 보인다
  assert.deepEqual(plain(seenNeeds([[100, 700]], 0, 800)), [5000]);
  assert.equal(isSeen(100 - 400, 700 - 400, 0, 800), true);
  assert.equal(isSeen(100 - 401, 700 - 401, 0, 800), false);
});

test("본문 자리보다 긴 요소의 채울 시간은 아래 끝이 자리의 가운데에 올 때까지의 거리에 비례한다", () => {
  // 본문 자리 0-800. 요소 -500-900은 아래 끝이 400(자리의 절반)에 올 때까지 500px을 올라가는 동안 보인다
  assert.deepEqual(plain(seenNeeds([[-500, 900]], 0, 800)), [6250]);
  assert.equal(isSeen(-500 - 500, 900 - 500, 0, 800), true);
  assert.equal(isSeen(-500 - 501, 900 - 501, 0, 800), false);
});

test("요소마다 채울 시간이 다르면 앞에서부터 제 시간을 넘긴 요소만 센다", () => {
  assert.equal(readPrefix([2000, 5000, 5000, 20000], [1000, 4000, 7500, 10000]), 2);
  assert.equal(readPrefix([1000, 20000], [1500, 10000]), 0);
});

test("한 번의 측정이 더하는 시간: 흐른 시간이고, 2초까지이며, 음수나 숫자가 아니면 0이다", () => {
  assert.equal(tickTime(1000), 1000);
  assert.equal(tickTime(60000), 2000);
  assert.equal(tickTime(-5), 0);
  assert.equal(tickTime(NaN), 0);
});

test("장을 연 뒤 화면이 보인 시간이 10초가 되기 전에는 읽은 요소가 없다", () => {
  const times = [6000, 6000, 6000], needs = [1000, 4000, 10000];
  assert.equal(visitPrefix(times, needs, 9999), 0);
  assert.equal(visitPrefix(times, needs, 10000), 2);
  assert.equal(visitPrefix([10000, 10000], [1000, 10000], 0), 0);   // 이어 읽는 장도 10초 전에는 세지 않는다
});

test("읽으며 조금씩 올리는 사람: 1초에 10px씩 올리면 10초 뒤 첫 화면의 요소가 읽은 요소다", () => {
  // 작은 화면의 창세기 1장: 본문 자리 60-780, 절 높이 62, 1절의 위가 97
  const boxes = Array.from({ length: 30 }, (_, i) => [97 + i * 62, 159 + i * 62]);
  const needs = seenNeeds(boxes, 60, 780);
  const times = boxes.map(() => 0);
  let shown = 0;
  for (let s = 1; s <= 10; s++) {
    const seen = boxes.map(([top, bottom]) => isSeen(top - s * 10, bottom - s * 10, 60, 780));
    addSeenTime(times, seen, 1000);
    shown += 1000;
  }
  assert.equal(times[0] < SEEN_MS, true);            // 1절은 6초만 보였다
  assert.equal(visitPrefix(times, needs, shown) >= 9, true);
});

test("한 번에 쓸어내리는 사람: 1초에 한 화면씩 내리면 그 뒤 17초를 기다려도 읽은 요소가 없다", () => {
  const boxes = Array.from({ length: 30 }, (_, i) => [97 + i * 62, 159 + i * 62]);
  const needs = seenNeeds(boxes, 60, 780);
  const times = boxes.map(() => 0);
  let shown = 0, y = 0;
  for (let s = 1; s <= 20; s++) {
    if (s <= 3) y = s * 576;   // 본문 자리의 80%씩 세 번
    const seen = boxes.map(([top, bottom]) => isSeen(top - y, bottom - y, 60, 780));
    addSeenTime(times, seen, 1000);
    shown += 1000;
  }
  assert.equal(visitPrefix(times, needs, shown), 0);
});

test("보이는 자리의 아래 끝은 화면 끝과 화면 아래쪽 절반에 있는 아래 UI의 위쪽 끝 가운데 작은 값이다", () => {
  assert.equal(visibleBottom(800, []), 800);
  assert.equal(visibleBottom(800, [740]), 740);           // 탭 바
  assert.equal(visibleBottom(800, [740, 680]), 680);      // 탭 바 위의 오디오 바
  assert.equal(visibleBottom(800, [120]), 800);           // 화면 위쪽 절반의 것은 아래 UI가 아니다
  assert.equal(visibleBottom(800, [1200]), 800);          // 화면 밖(페이지 끝에 놓인 큰 화면의 오디오 바)
  assert.equal(visibleBottom(800, [NaN, 700]), 700);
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
