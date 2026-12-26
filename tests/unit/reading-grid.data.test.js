// ── reading-grid ↔ 실데이터 대조 — data/ 서브모듈이 있어야 돈다 ────────────────
// Run with: node --test tests/unit/reading-grid.data.test.js
//
// **공개 저장소의 필수 `Unit tests` 잡에서는 돌지 않는다**(서브모듈이 없다). engine-data.yml과 sync-data.yml에서 돈다.
// 설계 docs/design/reading-grid.md §3, §15: `data/bible-units.json`을 격자 배치로 읽은 결과가 `data/bible/`의 장 파일(`verses`)과
// 장마다 같고, 그 합이 157 × 세로 줄 수에 들어맞는지 본다. 그림 파일(`data/art/`)의 크기가 지금의 격자와 같은지도 본다.

import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const DATA = path.join(ROOT, "data");
const UNITS_PATH = path.join(DATA, "bible-units.json");
// The submodule is there when books.json is; bible-units.json missing from a checked-out data tree is a failure, not a skip.
const haveData = fs.existsSync(path.join(DATA, "books.json"));
const SKIP = haveData ? false : "data/ 서브모듈 미체크아웃 — 로컬과 engine-data.yml·sync-data.yml에서 돈다";

function extractBlock(name, source) {
  const begin = `// ── BEGIN ${name} ──`;
  const end = `// ── END ${name} ──`;
  const startIdx = source.indexOf(begin);
  const endIdx = source.indexOf(end);
  if (startIdx < 0 || endIdx < 0) throw new Error(`marker block ${name} not found`);
  return source.slice(startIdx, endIdx + end.length);
}

const ctx = vm.createContext({ Object, Array, Number, String, Math, Int32Array, Uint8Array, Uint8ClampedArray, parseInt });
vm.runInContext(
  `${extractBlock("GRID_CALC", fs.readFileSync(path.join(ROOT, "js/app/reading-grid.js"), "utf8"))}
   this.fns = { GRID_COLS, gridLayout, chapterOfCell, bookBoundaries, chapterBoundaries };`,
  ctx,
  { filename: "reading-grid.js" },
);
const fns = ctx.fns;

const readJson = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
const books = haveData ? readJson(path.join(DATA, "books.json")) : [];
const layout = haveData && fs.existsSync(UNITS_PATH) ? fns.gridLayout(readJson(UNITS_PATH), books) : null;
const bibleBooks = books.filter((b) => b.division !== "liturgical");

test("bible-units.json이 앱의 검사를 통과하고, 73권을 books.json의 차례로 담는다", { skip: SKIP }, () => {
  assert.ok(fs.existsSync(UNITS_PATH), "data/bible-units.json is missing (data#123 added it)");
  assert.ok(layout, "gridLayout rejected data/bible-units.json — the stats screen would show 「독서 여정을 불러오지 못했습니다.」");
  assert.equal(layout.cols, 157);
  assert.deepEqual([...layout.books.map((b) => b.id)], bibleBooks.map((b) => b.id));
  assert.equal(layout.books.length, 73);
});

test("장마다의 절 항목 수가 data/bible/의 장 파일의 verses 수와 같고, 합이 157 × 세로 줄 수에 들어맞는다", { skip: SKIP }, () => {
  let verses = 0;
  const wrong = [];
  for (const [bi, book] of bibleBooks.entries()) {
    for (let c = 1; c <= book.chapter_count; c++) {
      const file = path.join(DATA, "bible", `${book.id}-${c}.json`);
      const n = readJson(file).verses.length;
      verses += n;
      if (layout.books[bi].counts[c - 1] !== n) wrong.push(`${book.id} ${c}: ${layout.books[bi].counts[c - 1]} ≠ ${n}`);
    }
  }
  assert.deepEqual(wrong, []);
  assert.equal(layout.total, verses);
  assert.equal(layout.chapterStarts.length, bibleBooks.reduce((s, b) => s + b.chapter_count, 0) + 1);
  assert.equal(layout.rows, Math.ceil(verses / 157));
  assert.ok(layout.total <= 157 * layout.rows && layout.total > 157 * (layout.rows - 1));
});

test("칸 번호의 장: 첫 칸은 창세기 1장 첫 절 항목, 마지막 칸은 묵시록 마지막 장의 마지막 절 항목", { skip: SKIP }, () => {
  const first = fns.chapterOfCell(layout, 0);
  assert.deepEqual([first.bookId, first.chapter, first.unit], [bibleBooks[0].id, 1, 0]);
  const lastBook = bibleBooks.at(-1);
  const lastN = readJson(path.join(DATA, "bible", `${lastBook.id}-${lastBook.chapter_count}.json`)).verses.length;
  const last = fns.chapterOfCell(layout, layout.total - 1);
  assert.deepEqual([last.bookId, last.chapter, last.unit], [lastBook.id, lastBook.chapter_count, lastN - 1]);
});

test("경계선은 책 경계와 장 경계마다 하나 이상의 선분이다", { skip: SKIP }, () => {
  assert.ok(fns.bookBoundaries(layout).length >= 72);
  assert.ok(fns.chapterBoundaries(layout).length >= layout.chapterStarts.length - 2);
});

test("art.json의 그림 파일이 모두 있고 크기가 지금의 격자와 같다(157 × 세로 줄 수, rgb는 칸마다 3바이트)", { skip: SKIP }, () => {
  const list = readJson(path.join(DATA, "art.json"));
  const ids = new Set([list.first, ...list.pictures.map((p) => p.id)]);
  for (const id of ids) {
    const pic = readJson(path.join(DATA, "art", `${id}.json`));
    assert.equal(pic.width, layout.cols, id);
    assert.equal(pic.height, layout.rows, id);
    assert.equal(Buffer.from(pic.rgb, "base64").length, pic.width * pic.height * 3, id);
  }
});
