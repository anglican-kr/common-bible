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

const ctx = { Object, Array, Number, String, Infinity, console };
vm.createContext(ctx);
vm.runInContext(
  `${extractBlock("READING_CALC", SOURCE)}
   this.fns = { chapterCount, bookRounds, readThroughs, readingPlace, readingHref, addChapterRead, setPartial };`,
  ctx,
  { filename: "reading-progress.js" },
);
const { chapterCount, bookRounds, readThroughs, readingPlace, readingHref, addChapterRead, setPartial } = ctx.fns;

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
