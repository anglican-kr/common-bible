// ── Unit tests for js/app/reading-grid.js ───────────────────────────────────
// Run with: node --test tests/unit/reading-grid.test.js
//
// Runs the GRID_CALC block in node:vm (same approach as reading-rounds.test.js). ADR-102 §2, §3, 설계 reading-grid §3, §4,
// §13, §15. 실데이터(data/bible-units.json)와의 대조는 reading-grid.data.test.js에 있다.

import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = fs.readFileSync(path.resolve(__dirname, "../../js/app/reading-grid.js"), "utf8");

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
  `${extractBlock("GRID_CALC", SOURCE)}
   this.fns = { GRID_COLS, UNITS_FORMAT, UNIT_MAX, UNREAD_STYLE, UNREAD_FADE, gridLayout, cellXY, cellIndexAt, chapterOfCell, boundarySegments, bookBoundaries,
     chapterBoundaries, readCells, readTally, parseHexColor, coverColor, paintCells, allCells, gridDrawSize, GRID_MAX_WIDTH };`,
  ctx,
  { filename: "reading-grid.js" },
);
const fns = ctx.fns;
// Cross-realm values have the vm's prototypes, which trips assert.deepEqual.
const plain = (v) => JSON.parse(JSON.stringify(v));

// A small Bible: two books and a liturgical one, 3 + 4 + 2 + 5 = 14 units; on a 5-wide grid that is 3 rows, the last short by 1.
const BOOKS = [
  { id: "aa", division: "old_testament", chapter_count: 2 },
  { id: "lit", division: "liturgical", chapter_count: 1 },
  { id: "bb", division: "new_testament", chapter_count: 2 },
];
const UNITS = { format: 1, generated_at: "2026-12-25T00:00:00Z", units: { aa: [3, 4], bb: [2, 5], lit: [9] } };
const small = () => fns.gridLayout(UNITS, BOOKS, 5);

// ── bible-units.json 검사 ──

test("gridLayout: 책 차례대로 장마다 첫 칸을 누적하고, 전례 구분은 뺀다", () => {
  const g = small();
  assert.equal(g.cols, 5);
  assert.equal(g.total, 14);
  assert.equal(g.rows, 3, "Math.ceil(14 / 5)");
  assert.deepEqual(plain(g.books), [{ id: "aa", counts: [3, 4] }, { id: "bb", counts: [2, 5] }]);
  assert.deepEqual([...g.chapterStarts], [0, 3, 7, 9, 14], "1 more than the chapter count, ending with total");
  assert.deepEqual([...g.chapterBook], [0, 0, 1, 1]);
  assert.deepEqual([...g.bookStarts], [0, 7, 14]);
});

test("gridLayout: 가로 칸 수의 기본값은 157이다", () => {
  assert.equal(fns.GRID_COLS, 157);
  assert.equal(fns.gridLayout(UNITS, BOOKS).cols, 157);
  assert.equal(fns.gridLayout(UNITS, BOOKS).rows, 1);
});

test("gridLayout: 책의 차례는 units의 키 차례가 아니라 books.json의 차례다", () => {
  const units = { format: 1, units: { bb: [2, 5], aa: [3, 4] } };
  assert.deepEqual(plain(fns.gridLayout(units, BOOKS, 5).books.map((b) => b.id)), ["aa", "bb"]);
});

test("gridLayout: 형식이 틀리면 null이다(길이, 0, 문자열, 소수, 빠진 책, 형식 번호)", () => {
  const bad = (units, why, extra = {}) =>
    assert.equal(fns.gridLayout({ format: 1, ...extra, units }, BOOKS, 5), null, why);
  bad({ aa: [3], bb: [2, 5] }, "aa has 1 chapter count for 2 chapters");
  bad({ aa: [3, 4, 1], bb: [2, 5] }, "aa has 3 for 2");
  bad({ aa: [3, 0], bb: [2, 5] }, "a chapter with 0 units");
  bad({ aa: [3, -1], bb: [2, 5] }, "a negative count");
  bad({ aa: [3, "4"], bb: [2, 5] }, "a string");
  bad({ aa: [3, 4.5], bb: [2, 5] }, "not an integer");
  bad({ aa: [3, NaN], bb: [2, 5] }, "NaN");
  bad({ aa: [3, 4097], bb: [2, 5] }, "over UNIT_MAX (reading-progress.js UNIT_MAX_N)");
  bad({ aa: [3, 4] }, "bb missing");
  bad({ aa: { 0: 3, 1: 4, length: 2 }, bb: [2, 5] }, "not an array");
  bad({ aa: [3, 4], bb: [2, 5] }, "format 2", { format: 2 });
  bad(null, "units null");
  bad([[3, 4], [2, 5]], "units an array");
  assert.equal(fns.gridLayout(null, BOOKS, 5), null);
  assert.equal(fns.gridLayout("{}", BOOKS, 5), null);
  assert.equal(fns.gridLayout(UNITS, null, 5), null);
  assert.equal(fns.gridLayout(UNITS, [], 5), null, "no book at all");
  assert.equal(fns.gridLayout(UNITS, [BOOKS[1]], 5), null, "only a liturgical book");
  assert.equal(fns.gridLayout(UNITS, BOOKS, 0), null);
});

test("gridLayout: 전례 구분의 값과 모르는 책은 보지 않는다. 내장 속성 이름의 책 식별자에도 깨지지 않는다", () => {
  const units = { format: 1, units: { aa: [3, 4], bb: [2, 5], lit: "x", zz: [0] } };
  assert.equal(fns.gridLayout(units, BOOKS, 5).total, 14);
  assert.equal(fns.gridLayout(UNITS, [{ id: "toString", division: "old_testament", chapter_count: 1 }], 5), null,
    "an inherited name is not an own key");
  assert.equal(fns.gridLayout({ format: 1, units: { ...UNITS.units, cc: [] } },
    [...BOOKS, { id: "cc", division: "old_testament", chapter_count: 0 }], 5), null,
    "a book with no chapters has nothing to draw");
});

test("gridLayout: 받은 배열을 고쳐도 배치는 바뀌지 않는다", () => {
  const units = { format: 1, units: { aa: [3, 4], bb: [2, 5] } };
  const g = fns.gridLayout(units, BOOKS, 5);
  units.units.aa[0] = 99;
  assert.deepEqual(plain(g.books[0].counts), [3, 4]);
});

// ── 칸 번호와 자리 ──

test("cellXY, cellIndexAt: x = i % cols, y = floor(i / cols). 마지막 줄의 남는 칸과 격자 밖은 -1", () => {
  const g = small();
  assert.deepEqual(plain(fns.cellXY(g, 0)), { x: 0, y: 0 });
  assert.deepEqual(plain(fns.cellXY(g, 4)), { x: 4, y: 0 });
  assert.deepEqual(plain(fns.cellXY(g, 5)), { x: 0, y: 1 });
  assert.deepEqual(plain(fns.cellXY(g, 13)), { x: 3, y: 2 });
  for (let i = 0; i < g.total; i++) {
    const { x, y } = fns.cellXY(g, i);
    assert.equal(fns.cellIndexAt(g, x, y), i);
  }
  assert.equal(fns.cellIndexAt(g, 4, 2), -1, "the last row's leftover cell is background");
  assert.equal(fns.cellIndexAt(g, 5, 0), -1);
  assert.equal(fns.cellIndexAt(g, -1, 0), -1);
  assert.equal(fns.cellIndexAt(g, 0, 3), -1);
  assert.equal(fns.cellIndexAt(g, 0.5, 0), -1);
});

test("chapterOfCell: 첫 칸, 장의 경계 양쪽, 책의 경계, 마지막 칸", () => {
  const g = small();
  const at = (i) => plain(fns.chapterOfCell(g, i));
  assert.deepEqual(at(0), { bookId: "aa", bookIndex: 0, chapter: 1, chapterIndex: 0, unit: 0 });
  assert.deepEqual(at(2), { bookId: "aa", bookIndex: 0, chapter: 1, chapterIndex: 0, unit: 2 });
  assert.deepEqual(at(3), { bookId: "aa", bookIndex: 0, chapter: 2, chapterIndex: 1, unit: 0 });
  assert.deepEqual(at(6), { bookId: "aa", bookIndex: 0, chapter: 2, chapterIndex: 1, unit: 3 });
  assert.deepEqual(at(7), { bookId: "bb", bookIndex: 1, chapter: 1, chapterIndex: 2, unit: 0 });
  assert.deepEqual(at(9), { bookId: "bb", bookIndex: 1, chapter: 2, chapterIndex: 3, unit: 0 });
  assert.deepEqual(at(13), { bookId: "bb", bookIndex: 1, chapter: 2, chapterIndex: 3, unit: 4 });
  assert.equal(fns.chapterOfCell(g, 14), null);
  assert.equal(fns.chapterOfCell(g, -1), null);
  assert.equal(fns.chapterOfCell(g, 1.5), null);
});

test("chapterOfCell: 모든 칸이 누적 합과 같은 장을 찾는다(장 하나짜리 장이 이어져도)", () => {
  const books = [{ id: "a", division: "x", chapter_count: 6 }, { id: "b", division: "x", chapter_count: 3 }];
  const counts = { a: [1, 1, 2, 1, 7, 1], b: [1, 3, 1] };
  const g = fns.gridLayout({ format: 1, units: counts }, books, 4);
  let i = 0;
  for (const id of ["a", "b"]) {
    counts[id].forEach((n, c) => {
      for (let u = 0; u < n; u++, i++) {
        const hit = fns.chapterOfCell(g, i);
        assert.deepEqual([hit.bookId, hit.chapter, hit.unit], [id, c + 1, u], `cell ${i}`);
      }
    });
  }
  assert.equal(i, g.total);
});

// ── 경계선 ──

// Every segment drawn between cells a and b (a < s <= b in reading order) separates a cell before s from one at or
// after it; and every pair of edge-adjacent cells on opposite sides is covered. Checked by brute force on small grids.
function sidesOf(g, seg) {
  const pairs = [];
  if (seg.x1 === seg.x2) {
    for (let y = seg.y1; y < seg.y2; y++) pairs.push([fns.cellIndexAt(g, seg.x1 - 1, y), fns.cellIndexAt(g, seg.x1, y)]);
  } else {
    for (let x = seg.x1; x < seg.x2; x++) pairs.push([fns.cellIndexAt(g, x, seg.y1 - 1), fns.cellIndexAt(g, x, seg.y1)]);
  }
  return pairs;
}

test("boundarySegments: 경계를 사이에 둔 이웃 칸 쌍을 빠짐없이, 그 밖은 덮지 않는다(작은 격자의 모든 경계)", () => {
  for (const cols of [1, 2, 3, 5, 7]) {
    const books = [{ id: "a", division: "x", chapter_count: 1 }];
    const g = fns.gridLayout({ format: 1, units: { a: [17] } }, books, cols);
    for (let s = 1; s < g.total; s++) {
      const segs = fns.boundarySegments(g, [s]);
      const covered = new Set();
      for (const seg of segs) {
        assert.ok(seg.x1 === seg.x2 || seg.y1 === seg.y2, "horizontal or vertical");
        for (const [a, b] of sidesOf(g, seg)) {
          assert.ok(a >= 0 && b >= 0, `cols ${cols}, s ${s}: a segment beside a missing cell ${JSON.stringify(seg)}`);
          assert.ok(Math.min(a, b) < s && Math.max(a, b) >= s, `cols ${cols}, s ${s}: ${a}|${b} is not across the boundary`);
          covered.add(`${Math.min(a, b)}-${Math.max(a, b)}`);
        }
      }
      for (let a = 0; a < g.total; a++) {
        for (const b of [a + 1, a + cols]) {
          if (b >= g.total || (b === a + 1 && b % cols === 0)) continue;
          if (a < s && b >= s) assert.ok(covered.has(`${a}-${b}`), `cols ${cols}, s ${s}: ${a}|${b} not covered`);
        }
      }
    }
  }
});

test("boundarySegments: 줄의 중간은 세로선과 위아래 가로선, 줄의 처음은 가로선 하나. 0과 total은 경계가 아니다", () => {
  const g = small();
  assert.deepEqual(plain(fns.boundarySegments(g, [7])), [
    { x1: 2, y1: 1, x2: 5, y2: 1 },
    { x1: 0, y1: 2, x2: 2, y2: 2 },
    { x1: 2, y1: 1, x2: 2, y2: 2 },
  ], "horizontal lines from the top, then the vertical ones");
  assert.deepEqual(plain(fns.boundarySegments(g, [10])), [{ x1: 0, y1: 2, x2: 4, y2: 2 }], "row 2 has 4 cells");
  assert.deepEqual(plain(fns.boundarySegments(g, [0, 14, -1, 2.5])), []);
  assert.deepEqual(plain(fns.boundarySegments(g, [7, 7])), plain(fns.boundarySegments(g, [7])), "duplicates");
});

test("boundarySegments: 마지막 줄이 덜 찬 경우 칸이 없는 자리 아래로는 선을 긋지 않는다", () => {
  const g = small(); // the last row has 4 cells (10..13)
  // s = 9 at x 4 of row 1: below row 1 up to x 4, but row 2 has cells at x 0..3 only — all exist, so 0..4.
  assert.deepEqual(plain(fns.boundarySegments(g, [9])).filter((l) => l.y1 === 2), [{ x1: 0, y1: 2, x2: 4, y2: 2 }]);
  const books = [{ id: "a", division: "x", chapter_count: 2 }];
  const g2 = fns.gridLayout({ format: 1, units: { a: [9, 3] } }, books, 5); // 12 cells: last row 10, 11
  assert.deepEqual(plain(fns.boundarySegments(g2, [9])), [
    { x1: 4, y1: 1, x2: 5, y2: 1 },
    { x1: 0, y1: 2, x2: 2, y2: 2 },
    { x1: 4, y1: 1, x2: 4, y2: 2 },
  ], "the line under row 1 stops where row 2's cells end");
});

test("boundarySegments: 경계가 여럿이어도 선분은 겹치지 않고, 한 줄에서 이어지는 가로선은 하나다", () => {
  const books = [{ id: "a", division: "x", chapter_count: 8 }];
  const g = fns.gridLayout({ format: 1, units: { a: [2, 1, 3, 4, 1, 2, 5, 3] } }, books, 4); // 21 cells, last row 1
  const segs = fns.boundarySegments(g, g.chapterStarts);
  const edges = new Map();
  for (const seg of segs) {
    for (const [a, b] of sidesOf(g, seg)) {
      const key = `${Math.min(a, b)}-${Math.max(a, b)}`;
      edges.set(key, (edges.get(key) ?? 0) + 1);
    }
  }
  assert.deepEqual([...edges].filter(([, n]) => n > 1), [], "every cell edge at most once");
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const p = segs[i], q = segs[j];
      if (p.y1 === p.y2 && q.y1 === q.y2 && p.y1 === q.y1) {
        assert.ok(p.x2 < q.x1 || q.x2 < p.x1, `horizontal lines on row ${p.y1} touch or overlap: should be one`);
      }
    }
  }
});

test("bookBoundaries는 책이 바뀌는 곳, chapterBoundaries는 장이 바뀌는 곳(책 경계 포함)", () => {
  const g = small();
  assert.deepEqual(plain(fns.bookBoundaries(g)), plain(fns.boundarySegments(g, [7])));
  assert.deepEqual(plain(fns.chapterBoundaries(g)), plain(fns.boundarySegments(g, [3, 7, 9])));
});

// ── 칠하는 조건 ──

test("readCells: 절 항목마다 읽은 횟수가 이번 회차 이상인 칸만 1이다", () => {
  const g = small();
  const calls = [];
  const counts = { "aa:1": [2, 1, 3], "aa:2": [0, 0, 0, 0], "bb:1": [2, 2], "bb:2": [1, 5, 2, 0, 2] };
  const countsOf = (b, c, n) => { calls.push([b, c, n]); return counts[`${b}:${c}`]; };
  assert.deepEqual([...fns.readCells(g, countsOf, 2)], [1, 0, 1, 0, 0, 0, 0, 1, 1, 0, 1, 1, 0, 1]);
  assert.deepEqual(calls, [["aa", 1, 3], ["aa", 2, 4], ["bb", 1, 2], ["bb", 2, 5]], "once per chapter, with its unit count");
  assert.deepEqual([...fns.readCells(g, countsOf, 1)], [1, 1, 1, 0, 0, 0, 0, 1, 1, 1, 1, 1, 0, 1]);
});

test("readCells: 길이가 맞지 않는 답(unitReadCounts의 빈 배열)은 그 장을 읽지 않은 것으로, 회차가 1 미만이면 모두 0", () => {
  const g = small();
  const out = fns.readCells(g, (b, c) => (b === "aa" && c === 1 ? [] : b === "bb" && c === 1 ? [9, 9, 9] : [9, 9, 9, 9, 9]), 1);
  assert.deepEqual([...out], [0, 0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1]);
  assert.deepEqual([...fns.readCells(g, () => [9, 9, 9, 9, 9], 0)], new Array(14).fill(0));
  assert.deepEqual([...fns.readCells(g, () => null, 1)], new Array(14).fill(0));
});

test("readTally: 읽은 칸의 수, 전체와 책마다", () => {
  const g = small();
  const read = new Uint8Array([1, 0, 1, 0, 0, 0, 0, 1, 1, 0, 1, 1, 0, 1]);
  assert.deepEqual(plain(fns.readTally(g, read)), {
    read: 7, total: 14, books: [{ id: "aa", read: 2, total: 7 }, { id: "bb", read: 5, total: 7 }],
  });
});

// ── 칸의 색 ──

test("parseHexColor: #rrggbb만 받는다", () => {
  assert.deepEqual(plain(fns.parseHexColor("#e6e2DA")), [230, 226, 218]);
  assert.deepEqual(plain(fns.parseHexColor("#000000")), [0, 0, 0]);
  for (const bad of ["#fff", "e6e2da", "#e6e2dax", "#ggg000", null, 0xe6e2da]) assert.equal(fns.parseHexColor(bad), null);
});

test("coverColor: 그림의 cover가 그 테마에 맞는 값이면 그 색, 아니면 테마의 가림 색", () => {
  const theme = [230, 226, 218];
  const pic = (cover) => ({ width: 1, height: 1, rgb: new Uint8Array(3), cover });
  assert.deepEqual(plain(fns.coverColor(pic({ light: "#101010", dark: "#202020" }), "light", theme)), [16, 16, 16]);
  assert.deepEqual(plain(fns.coverColor(pic({ light: "#101010", dark: "#202020" }), "dark", theme)), [32, 32, 32]);
  assert.deepEqual(plain(fns.coverColor(pic(null), "dark", theme)), theme);
  assert.deepEqual(plain(fns.coverColor(pic({ light: "#101010" }), "dark", theme)), theme);
  assert.deepEqual(plain(fns.coverColor(pic({ light: "red", dark: "#202020" }), "light", theme)), theme);
  assert.deepEqual(plain(fns.coverColor(pic("#101010"), "light", theme)), theme);
  assert.deepEqual(plain(fns.coverColor(null, "light", theme)), theme, "no picture: the theme's cover");
});

const COVER = [230, 226, 218], READ = [40, 40, 50];
/** The RGBA of cell (x, y) in a painted bitmap. */
const px = (g, out, x, y) => [...out.slice((y * g.cols + x) * 4, (y * g.cols + x) * 4 + 4)];

test("paintCells: 그림이 있으면 읽은 칸은 그 칸 번호의 그림 색, 읽지 않은 칸은 가림 색, 남는 칸은 투명", () => {
  const g = small();
  const rgb = new Uint8Array(15 * 3);
  for (let i = 0; i < 15; i++) rgb.set([i, 100 + i, 200 + i], i * 3);
  const read = new Uint8Array(14);
  read[0] = 1; read[7] = 1; read[13] = 1;
  const out = fns.paintCells(g, read, { picture: { width: 5, height: 3, rgb }, cover: COVER, readColor: READ });
  assert.equal(out.length, 5 * 3 * 4);
  assert.deepEqual(px(g, out, 0, 0), [0, 100, 200, 255]);
  assert.deepEqual(px(g, out, 1, 0), [...COVER, 255]);
  assert.deepEqual(px(g, out, 2, 1), [7, 107, 207, 255]);
  assert.deepEqual(px(g, out, 3, 2), [13, 113, 213, 255]);
  assert.deepEqual(px(g, out, 4, 2), [0, 0, 0, 0], "the last row's leftover cell shows the card behind");
});

test("paintCells: 그림이 지금의 칸 수보다 작으면 그림 밖의 칸은 읽어도 가림 색(저장한 그림의 줄 수가 다를 때)", () => {
  const g = small();
  const rgb = new Uint8Array(10 * 3).fill(77);
  const out = fns.paintCells(g, new Uint8Array(14).fill(1), { picture: { width: 5, height: 2, rgb }, cover: COVER, readColor: READ });
  assert.deepEqual(px(g, out, 4, 1), [77, 77, 77, 255]);
  assert.deepEqual(px(g, out, 0, 2), [...COVER, 255]);
  // An unread cell past the picture has no picture colour to fade either.
  const tint = fns.paintCells(g, new Uint8Array(14), { picture: { width: 5, height: 2, rgb }, cover: COVER, readColor: READ, unread: "tint" });
  assert.deepEqual(px(g, tint, 0, 2), [...COVER, 255]);
});

test("paintCells: 그림이 없으면 두 가지 색(읽은 칸 readColor, 읽지 않은 칸 cover). 모든 칸이 1이면 그림 전체", () => {
  const g = small();
  const read = new Uint8Array(14);
  read[1] = 1;
  const two = fns.paintCells(g, read, { picture: null, cover: COVER, readColor: READ });
  assert.deepEqual(px(g, two, 1, 0), [...READ, 255]);
  assert.deepEqual(px(g, two, 0, 0), [...COVER, 255]);
  const rgb = new Uint8Array(14 * 3).fill(5);
  const full = fns.paintCells(g, new Uint8Array(14).fill(1), { picture: { width: 5, height: 3, rgb }, cover: COVER, readColor: READ });
  for (let i = 0; i < 14; i++) assert.deepEqual(px(g, full, i % 5, Math.floor(i / 5)), [5, 5, 5, 255]);
});

test("paintCells: 그림의 cover를 고른 coverColor의 결과를 넘기면 읽지 않은 칸이 그 색이다", () => {
  const g = small();
  const picture = { width: 5, height: 3, rgb: new Uint8Array(45), cover: { light: "#112233", dark: "#000000" } };
  const out = fns.paintCells(g, new Uint8Array(14), { picture, cover: fns.coverColor(picture, "light", COVER), readColor: READ });
  assert.deepEqual(px(g, out, 0, 0), [0x11, 0x22, 0x33, 255]);
});

test("paintCells: 읽지 않은 칸의 기본은 한 가지 색이고, \"gray\"와 \"tint\"는 그 칸의 그림 색을 흐리게 섞는다(ADR-102 §2)", () => {
  assert.equal(fns.UNREAD_STYLE, "cover", "사용자 결정 2026-12-24: 한 가지 색으로 가린다");
  const g = small();
  const rgb = new Uint8Array(15 * 3);
  rgb.set([200, 100, 0], 0);
  const read = new Uint8Array(14);
  const paint = (unread) => px(g, fns.paintCells(g, read, { picture: { width: 5, height: 3, rgb }, cover: [0, 0, 0], readColor: READ, unread }), 0, 0);
  const f = fns.UNREAD_FADE;
  assert.deepEqual(paint(undefined), [0, 0, 0, 255]);
  assert.deepEqual(paint("cover"), [0, 0, 0, 255]);
  assert.deepEqual(paint("tint"), [Math.round(200 * f), Math.round(100 * f), 0, 255]);
  const y = Math.round((0.2126 * 200 + 0.7152 * 100) * f);
  assert.deepEqual(paint("gray"), [y, y, y, 255]);
  // The two-colour grid (no picture) has no picture colour to fade: always the cover.
  assert.deepEqual(px(g, fns.paintCells(g, read, { picture: null, cover: COVER, readColor: READ, unread: "tint" }), 0, 0), [...COVER, 255]);
});

// ── 그리기(5단계, 설계 §13) ──

test("allCells: 모든 칸이 1이다(완독 직후의 그림 전체)", () => {
  const g = small();
  const all = fns.allCells(g);
  assert.equal(all.length, 14);
  assert.equal([...all].every((v) => v === 1), true);
});

test("gridDrawSize: 담을 폭과 720px 가운데 작은 값을 정수로 내리고, 높이는 격자의 비율, 비트맵은 그 크기 × dpr이다", () => {
  const g = fns.gridLayout(UNITS, BOOKS, 5);   // 5칸 × 3줄
  assert.deepEqual(plain(fns.gridDrawSize(350.7, g, 2)), { cssWidth: 350, cssHeight: 210, pxWidth: 700, pxHeight: 420 });
  assert.deepEqual(plain(fns.gridDrawSize(2000, g, 1)), { cssWidth: 720, cssHeight: 432, pxWidth: 720, pxHeight: 432 });
  assert.equal(fns.GRID_MAX_WIDTH, 720);
  assert.deepEqual(plain(fns.gridDrawSize(100, g, 1.5, 80)), { cssWidth: 80, cssHeight: 48, pxWidth: 120, pxHeight: 72 });
  assert.deepEqual(plain(fns.gridDrawSize(0, g, 2)), { cssWidth: 0, cssHeight: 0, pxWidth: 0, pxHeight: 0 });
  assert.deepEqual(plain(fns.gridDrawSize(-5, g, NaN)), { cssWidth: 0, cssHeight: 0, pxWidth: 0, pxHeight: 0 });
  assert.equal(fns.gridDrawSize(100, g, 0).pxWidth, 100, "dpr이 0이면 1로 본다");
});
