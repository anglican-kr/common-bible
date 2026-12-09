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
vm.runInContext(`${extractBlock("CHAPTER_STEP")}\nmodule.exports = { playOrder, audioKey, stepChapter, spotPath };`, ctx);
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
