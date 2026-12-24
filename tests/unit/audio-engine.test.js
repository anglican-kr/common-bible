// ── Unit tests for js/app/audio-engine.js ────────────────────────────────────
// Run with: node --test tests/unit/audio-engine.test.js
//
// The CHAPTER_STEP block (pure functions that pick the next or previous chapter for continuous playback) is sliced out
// by its BEGIN/END markers and run in a vm, as in audio-player.test.js. The book list is written inline (a subset of
// books.json in its real order) so the cases do not depend on the data repository.
//
// Coverage:
//   - 다음 장과 앞 장: 같은 책 안, 책 경계, 머리말(0장)은 1장 앞
//   - 오디오 목록에 없는 장은 건너뛴다. 목록이 null이면 건너뛰지 않는다
//   - 외경 배치(구약, 외경, 신약 묶음과 books.json의 차례)에 따라 책 경계가 다르다
//   - 처음과 끝, 차례에 없는 책(전례시편)은 null
//   - 장의 경로(/sir/prologue)와 오디오 목록의 키(audio/sir-0.mp3)
//   - 반복 재생이 끝에서 처음으로 돌아왔는지(LOOP_WRAP): 사용자가 끝 가까이에서 앞으로 옮긴 것과 길이를 모르는 때는 아니다

import test from "node:test";
import assert from "node:assert";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = fs.readFileSync(path.resolve(__dirname, "../../js/app/audio-engine.js"), "utf8");

function extractBlock(name) {
  const begin = `// ── BEGIN ${name} ──`;
  const end = `// ── END ${name} ──`;
  const startIdx = SOURCE.indexOf(begin);
  const endIdx = SOURCE.indexOf(end);
  if (startIdx < 0 || endIdx < 0) {
    throw new Error(`marker block ${name} not found in js/app/audio-engine.js`);
  }
  return SOURCE.slice(startIdx, endIdx + end.length);
}

const ctx = { module: { exports: {} } };
vm.createContext(ctx);
vm.runInContext(`${extractBlock("CHAPTER_STEP")}\nmodule.exports = { playOrder, audioKey, stepChapter, spotPath, readingStep, readingLine, chapterOrder, bibleLine };`, ctx);
const { audioKey, spotPath } = ctx.module.exports;
// Objects made inside the vm have another realm's prototypes, so deepStrictEqual needs them copied into this realm.
const local = (value) => (value === undefined ? value : JSON.parse(JSON.stringify(value)));
const playOrder = (...args) => local(ctx.module.exports.playOrder(...args));
const stepChapter = (...args) => local(ctx.module.exports.stepChapter(...args));

const book = (id, division, chapter_count, has_prologue = false) => ({ id, division, chapter_count, has_prologue });
const BOOKS = [
  book("gen", "old_testament", 50),
  book("exod", "old_testament", 40),
  book("neh", "old_testament", 13),
  book("tob", "deuterocanon", 14),
  book("jdt", "deuterocanon", 16),
  book("song", "old_testament", 8),
  book("wis", "deuterocanon", 19),
  book("sir", "deuterocanon", 51, true),
  book("bar", "deuterocanon", 6),
  book("mal", "old_testament", 3),
  book("matt", "new_testament", 28),
  book("rev", "new_testament", 22),
  book("lps", "liturgical", 150),
];

const LISTED = new Set(["audio/sir-0.mp3"]);
for (const b of BOOKS) {
  for (let n = 1; n <= b.chapter_count; n++) LISTED.add(`audio/${b.id}-${n}.mp3`);
}
LISTED.delete("audio/neh-6.mp3");
for (let n = 1; n <= 14; n++) LISTED.delete(`audio/tob-${n}.mp3`);

const step = (order, [bookId, chapter], s) => stepChapter(BOOKS, order, { bookId, chapter }, s, LISTED);

test("playOrder: 전례시편과 송가를 빼고, 외경 배치에 따라 묶는다", () => {
  const ids = (order) => playOrder(BOOKS, order).map((b) => b.id);
  assert.deepStrictEqual(ids("vulgate"), ["gen", "exod", "neh", "tob", "jdt", "song", "wis", "sir", "bar", "mal", "matt", "rev"]);
  assert.deepStrictEqual(ids("canonical"), ["gen", "exod", "neh", "song", "mal", "tob", "jdt", "wis", "sir", "bar", "matt", "rev"]);
});

test("stepChapter: 같은 책의 다음 장, 책이 끝나면 다음 책의 첫 장", () => {
  assert.deepStrictEqual(step("vulgate", ["gen", 1], 1), { bookId: "gen", chapter: 2 });
  assert.deepStrictEqual(step("vulgate", ["gen", 50], 1), { bookId: "exod", chapter: 1 });
});
test("stepChapter: 녹음이 없는 장은 건너뛴다", () => {
  assert.deepStrictEqual(step("vulgate", ["neh", 5], 1), { bookId: "neh", chapter: 7 });
  assert.deepStrictEqual(step("vulgate", ["neh", 13], 1), { bookId: "jdt", chapter: 1 });   // tob 전체
  assert.deepStrictEqual(stepChapter(BOOKS, "vulgate", { bookId: "neh", chapter: 5 }, 1, null), { bookId: "neh", chapter: 6 });
});
test("stepChapter: 머리말은 1장 앞이다", () => {
  assert.deepStrictEqual(step("vulgate", ["wis", 19], 1), { bookId: "sir", chapter: 0 });
  assert.deepStrictEqual(step("vulgate", ["sir", 0], 1), { bookId: "sir", chapter: 1 });
  assert.deepStrictEqual(step("vulgate", ["sir", 1], -1), { bookId: "sir", chapter: 0 });
  assert.deepStrictEqual(step("vulgate", ["sir", 0], -1), { bookId: "wis", chapter: 19 });
});
test("stepChapter: 외경 배치에 따라 차례가 다르다", () => {
  assert.deepStrictEqual(step("canonical", ["mal", 3], 1), { bookId: "jdt", chapter: 1 });   // 구약 끝 → 외경(tob 건너뜀)
  assert.deepStrictEqual(step("canonical", ["bar", 6], 1), { bookId: "matt", chapter: 1 });  // 외경 끝 → 신약
  assert.deepStrictEqual(step("vulgate", ["mal", 3], 1), { bookId: "matt", chapter: 1 });
  assert.deepStrictEqual(step("canonical", ["matt", 1], -1), { bookId: "bar", chapter: 6 });
  assert.deepStrictEqual(step("vulgate", ["matt", 1], -1), { bookId: "mal", chapter: 3 });
});
test("stepChapter: 처음과 끝, 차례에 없는 책은 null", () => {
  assert.strictEqual(step("vulgate", ["rev", 22], 1), null);
  assert.strictEqual(step("vulgate", ["gen", 1], -1), null);
  assert.strictEqual(step("vulgate", ["lps", 23], 1), null);
});
test("stepChapter: 목록에 남은 장이 없으면 null", () => {
  assert.strictEqual(step("vulgate", ["gen", 1], 1) !== null, true);
  assert.strictEqual(stepChapter(BOOKS, "vulgate", { bookId: "gen", chapter: 1 }, 1, new Set()), null);
});
test("spotPath, audioKey", () => {
  assert.strictEqual(spotPath({ bookId: "gen", chapter: 2 }), "/gen/2");
  assert.strictEqual(spotPath({ bookId: "sir", chapter: 0 }), "/sir/prologue");
  assert.strictEqual(audioKey({ bookId: "sir", chapter: 0 }), "audio/sir-0.mp3");
});

// ── LOOP_WRAP ──

const wrapCtx = { module: { exports: {} } };
vm.createContext(wrapCtx);
vm.runInContext(`${extractBlock("LOOP_WRAP")}\nmodule.exports = { loopWrapped };`, wrapCtx);
const { loopWrapped } = wrapCtx.module.exports;

test("loopWrapped: 끝 가까이에서 처음으로 돌아오면 참이다", () => {
  assert.strictEqual(loopWrapped(299.8, 0.05, 300), true);
  assert.strictEqual(loopWrapped(298.5, 1, 300), true, "1.5초 안과 1초 안의 경계");
});

test("loopWrapped: 끝에 이르지 않았거나 처음에서 멀면 거짓이다", () => {
  assert.strictEqual(loopWrapped(298.4, 0.05, 300), false, "끝에서 1.5초보다 멀다(사용자가 옮긴 곳에서 다시 재생)");
  assert.strictEqual(loopWrapped(299.8, 1.1, 300), false, "처음에서 1초보다 멀다(잠금 화면의 10초 건너뛰기 등)");
  assert.strictEqual(loopWrapped(120, 121, 300), false, "그냥 재생 중");
});

test("loopWrapped: 길이를 모르거나 아주 짧으면 거짓이다", () => {
  assert.strictEqual(loopWrapped(0, 0, NaN), false);
  assert.strictEqual(loopWrapped(1.9, 0, 2), false, "끝과 처음의 범위가 겹치는 길이");
});


// 장 화면의 ‹ ›(ADR-099 §2): 연속 재생의 차례에서 녹음이 없는 장도 건너뛰지 않고, 성서 뒤에 전례시편과 송가가 이어진다(#1113)
const readingStep = (...args) => local(ctx.module.exports.readingStep(...args));
test("readingStep: 연속 재생과 같은 차례이고 녹음이 없는 장도 간다", () => {
  assert.deepStrictEqual(readingStep(BOOKS, "vulgate", { bookId: "neh", chapter: 5 }, 1), { bookId: "neh", chapter: 6 });
  assert.deepStrictEqual(readingStep(BOOKS, "vulgate", { bookId: "neh", chapter: 5 }, 1),
    stepChapter(BOOKS, "vulgate", { bookId: "neh", chapter: 5 }, 1, null));
});
test("readingStep: 요한의 묵시록 22장과 전례시편 1편이 이어지고, 전례시편 150편 다음은 송가의 첫 장이다(ADR-099 §2, #1113)", () => {
  const books = [...BOOKS, { id: "cant", division: "liturgical", chapter_count: 13, has_prologue: false, titles: { 1: "모세송가" } }];
  for (const order of ["vulgate", "canonical"]) {
    assert.deepStrictEqual(readingStep(books, order, { bookId: "rev", chapter: 22 }, 1), { bookId: "lps", chapter: 1 });
    assert.deepStrictEqual(readingStep(books, order, { bookId: "lps", chapter: 1 }, -1), { bookId: "rev", chapter: 22 });
  }
  assert.deepStrictEqual(readingStep(books, "vulgate", { bookId: "lps", chapter: 1 }, 1), { bookId: "lps", chapter: 2 });
  assert.deepStrictEqual(readingStep(books, "vulgate", { bookId: "lps", chapter: 150 }, 1), { bookId: "cant", chapter: 1 });
  assert.deepStrictEqual(readingStep(books, "vulgate", { bookId: "cant", chapter: 1 }, -1), { bookId: "lps", chapter: 150 });
  // 줄의 처음과 끝, 줄에 없는 장
  assert.equal(readingStep(books, "vulgate", { bookId: "cant", chapter: 13 }, 1), null);
  assert.equal(readingStep(books, "vulgate", { bookId: "gen", chapter: 1 }, -1), null);
  assert.equal(readingStep(books, "vulgate", { bookId: "nope", chapter: 1 }, 1), null);
  assert.equal(readingStep(books, "vulgate", { bookId: "lps", chapter: 151 }, -1), null);
  // 연속 재생은 성서 안에서 멈춘다
  assert.equal(stepChapter(books, "vulgate", { bookId: "rev", chapter: 22 }, 1, null), null);
});
test("readingLine: 성서(연속 재생의 차례, 머리말 포함) 뒤에 성시의 책이 books.json의 차례로, 책마다 chapterOrder의 차례로 온다", () => {
  const books = [...BOOKS, { id: "cant", division: "liturgical", chapter_count: 3, has_prologue: false }];
  const line = local(ctx.module.exports.readingLine(books, "canonical"));
  const bibleSpots = local(ctx.module.exports.bibleLine(books, "canonical"));
  const bible = bibleSpots.length;
  assert.deepStrictEqual(line.slice(0, bible), bibleSpots);   // 성서 부분은 연속 재생과 같은 차례다
  assert.equal(line.length, bible + 150 + 3);
  assert.deepStrictEqual(line.slice(bible - 1, bible + 1), [{ bookId: "rev", chapter: 22 }, { bookId: "lps", chapter: 1 }]);
  assert.deepStrictEqual(line.slice(-3), [{ bookId: "cant", chapter: 1 }, { bookId: "cant", chapter: 2 }, { bookId: "cant", chapter: 3 }]);
});
test("chapterOrder: 보이는 차례가 없으면 1장부터이고, 장 수가 이상하면 빈 차례", () => {
  const order = (b) => local(ctx.module.exports.chapterOrder(b));
  assert.deepStrictEqual(order({ chapter_count: 3 }), [1, 2, 3]);
  assert.deepStrictEqual(order({ chapter_count: 0 }), []);
  assert.deepStrictEqual(order({ chapter_count: "x" }), []);
});
const chapterOrder = (book) => local(ctx.module.exports.chapterOrder(book));
const CANT_ORDER = [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13];
test("chapterOrder: books.json의 보이는 차례이고, 없거나 장을 빠뜨리거나 되풀이하면 번호 차례다(ADR-047 §6)", () => {
  const plain = Array.from({ length: 13 }, (_, i) => i + 1);
  assert.deepStrictEqual(chapterOrder({ chapter_count: 13, chapter_order: CANT_ORDER }), CANT_ORDER);
  assert.deepStrictEqual(chapterOrder({ chapter_count: 13 }), plain);
  assert.deepStrictEqual(chapterOrder({ chapter_count: 13, chapter_order: [12, 1, 2] }), plain);
  assert.deepStrictEqual(chapterOrder({ chapter_count: 13, chapter_order: [12, 12, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 13] }), plain);
  assert.deepStrictEqual(chapterOrder({ chapter_count: 13, chapter_order: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12] }), plain);
  assert.deepStrictEqual(chapterOrder({ chapter_count: 13, chapter_order: "12,1" }), plain);
  assert.deepStrictEqual(chapterOrder({ chapter_count: 0 }), []);
  // 돌려준 목록을 고쳐도 books.json의 칸은 그대로다
  const book = { chapter_count: 13, chapter_order: CANT_ORDER.slice() };
  ctx.module.exports.chapterOrder(book).reverse();
  assert.deepStrictEqual(book.chapter_order, CANT_ORDER);
});
test("readingStep: 송가는 보이는 차례로 옮긴다. 전례시편 150편 다음이 성모 마리아 송가이고 시므온 송가에서 줄이 끝난다(ADR-047 §6, ADR-099 §2)", () => {
  const books = [...BOOKS, { id: "cant", division: "liturgical", chapter_count: 13, has_prologue: false, chapter_order: CANT_ORDER }];
  assert.deepStrictEqual(readingStep(books, "vulgate", { bookId: "lps", chapter: 150 }, 1), { bookId: "cant", chapter: 12 });
  assert.deepStrictEqual(readingStep(books, "vulgate", { bookId: "cant", chapter: 12 }, -1), { bookId: "lps", chapter: 150 });
  assert.deepStrictEqual(readingStep(books, "vulgate", { bookId: "cant", chapter: 12 }, 1), { bookId: "cant", chapter: 1 });
  assert.deepStrictEqual(readingStep(books, "vulgate", { bookId: "cant", chapter: 1 }, -1), { bookId: "cant", chapter: 12 });
  assert.deepStrictEqual(readingStep(books, "vulgate", { bookId: "cant", chapter: 11 }, 1), { bookId: "cant", chapter: 13 });
  assert.deepStrictEqual(readingStep(books, "vulgate", { bookId: "cant", chapter: 13 }, -1), { bookId: "cant", chapter: 11 });
  assert.equal(readingStep(books, "vulgate", { bookId: "cant", chapter: 13 }, 1), null);
  assert.equal(readingStep(books, "vulgate", { bookId: "cant", chapter: 14 }, 1), null);
});
