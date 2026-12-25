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

const ctx = vm.createContext({ Object, Array, Number, String, Math, Map, Int32Array, Uint8Array, Uint8ClampedArray, Uint16Array, Uint32Array, parseInt });
vm.runInContext(
  `${extractBlock("GRID_CALC", SOURCE)}
   this.fns = { GRID_COLS, UNITS_FORMAT, UNIT_MAX, UNREAD_STYLE, UNREAD_FADE, gridLayout, cellXY, cellIndexAt, chapterOfCell, boundarySegments, bookBoundaries,
     chapterBoundaries, readCells, readTally, parseHexColor, coverColor, paintCells, allCells, gridDrawSize, GRID_MAX_WIDTH,
     GRID_MAX_CELL, GRID_ZOOM_STEP, GRID_TIERS, fitScale, maxScale, fitView, clampView, isZoomed, canZoomIn, zoomAt, panBy, pinchStep, resizeView,
     visibleCells, cellAtPoint, centerCell, gridTiers, segmentsIn, bookLabelBoxes, entryUnits, cellReadTimes, cellFirstReads };`,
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

// ── 확대와 옮기기(6단계, ADR-102 §8, 설계 §13) ──

// A 5-wide, 3-row grid drawn 100 CSS px wide: 20 px a cell at the whole view, 60 px tall.
const BOX = { cssWidth: 100, cssHeight: 60 };
const near = (a, b, why) => assert.ok(Math.abs(a - b) < 1e-9, `${why ?? ""} ${a} ≉ ${b}`);

test("fitView: 전체 보기는 담은 폭에 맞는 칸 크기, 자리는 0이다. 최대 확대는 칸 40px이고 전체 보기가 더 크면 그 크기다", () => {
  const g = small();
  assert.deepEqual(plain(fns.fitView(BOX, g)), { scale: 20, ox: 0, oy: 0 });
  assert.equal(fns.GRID_MAX_CELL, 40);
  assert.equal(fns.maxScale(BOX, g), 40);
  assert.equal(fns.maxScale({ cssWidth: 400, cssHeight: 240 }, g), 80, "전체 보기의 칸이 80px이면 그 크기가 위");
  assert.equal(fns.isZoomed(fns.fitView(BOX, g), BOX, g), false);
  assert.equal(fns.canZoomIn(fns.fitView(BOX, g), BOX, g), true);
  assert.equal(fns.canZoomIn(fns.fitView({ cssWidth: 400, cssHeight: 240 }, g), { cssWidth: 400, cssHeight: 240 }, g), false);
});

test("fitView: 세로가 반올림으로 담을 높이보다 짧으면 가운데에 둔다", () => {
  const g = small();   // 3 rows × 20 = 60
  assert.deepEqual(plain(fns.fitView({ cssWidth: 100, cssHeight: 61 }, g)), { scale: 20, ox: 0, oy: 0.5 });
});

test("clampView: 배율은 전체 보기와 최대 확대 사이, 자리는 격자가 canvas를 덮는 범위다(그림이 틀 밖으로 나가지 않는다)", () => {
  const g = small();
  assert.deepEqual(plain(fns.clampView({ scale: 5, ox: -30, oy: -30 }, BOX, g)), { scale: 20, ox: 0, oy: 0 }, "too small → whole view");
  assert.deepEqual(plain(fns.clampView({ scale: 99, ox: 0, oy: 0 }, BOX, g)), { scale: 40, ox: 0, oy: 0 }, "too large → 40");
  // At 40 px the grid is 200 × 120: ox in [-100, 0], oy in [-60, 0].
  assert.deepEqual(plain(fns.clampView({ scale: 40, ox: 10, oy: 10 }, BOX, g)), { scale: 40, ox: 0, oy: 0 });
  assert.deepEqual(plain(fns.clampView({ scale: 40, ox: -500, oy: -500 }, BOX, g)), { scale: 40, ox: -100, oy: -60 });
  assert.deepEqual(plain(fns.clampView({ scale: NaN, ox: NaN, oy: NaN }, BOX, g)), { scale: 20, ox: 0, oy: 0 });
});

test("zoomAt: 그 점 아래의 격자 자리가 그대로 남는다. 범위를 넘으면 줄인다", () => {
  const g = small();
  const v = fns.zoomAt(fns.fitView(BOX, g), 2, 50, 30, BOX, g);
  assert.deepEqual(plain(v), { scale: 40, ox: -50, oy: -30 }, "the centre stays at the centre");
  // The grid point under (50, 30) before and after is the same: (50 - 0) / 20 = 2.5 cells, (50 + 50) / 40 = 2.5 cells.
  near((50 - v.ox) / v.scale, 2.5);
  const corner = fns.zoomAt(fns.fitView(BOX, g), 2, 0, 0, BOX, g);
  assert.deepEqual(plain(corner), { scale: 40, ox: 0, oy: 0 }, "the top left corner stays");
  assert.deepEqual(plain(fns.zoomAt(v, 4, 50, 30, BOX, g)), plain(v), "past 40 px: 40 px and the same place");
  assert.deepEqual(plain(fns.zoomAt(v, 0.25, 10, 10, BOX, g)), { scale: 20, ox: 0, oy: 0 }, "below the whole view: the whole view");
  assert.deepEqual(plain(fns.zoomAt(v, 0, 10, 10, BOX, g)), plain(v), "a factor of 0 changes nothing");
  assert.deepEqual(plain(fns.zoomAt(v, NaN, 10, 10, BOX, g)), plain(v));
  assert.equal(fns.GRID_ZOOM_STEP, 2);
});

test("zoomAt: 가장자리 가까이에서 축소하면 격자가 틀을 덮도록 자리를 고친다", () => {
  const g = small();
  const v = { scale: 40, ox: -100, oy: -60 };   // the bottom right corner
  const out = fns.zoomAt(v, 0.75, 0, 0, BOX, g);   // 30 px about the top left corner → ox -75 would leave a gap on the right
  assert.equal(out.scale, 30);
  assert.equal(out.ox, -50, "100 - 5 × 30");
  assert.equal(out.oy, -30, "60 - 3 × 30");
});

test("panBy: 옮기되 틀 밖으로 나가지 않는다. 전체 보기에서는 옮겨지지 않는다", () => {
  const g = small();
  const v = { scale: 40, ox: -50, oy: -30 };
  assert.deepEqual(plain(fns.panBy(v, 20, -10, BOX, g)), { scale: 40, ox: -30, oy: -40 });
  assert.deepEqual(plain(fns.panBy(v, 999, 999, BOX, g)), { scale: 40, ox: 0, oy: 0 });
  assert.deepEqual(plain(fns.panBy(v, -999, -999, BOX, g)), { scale: 40, ox: -100, oy: -60 });
  assert.deepEqual(plain(fns.panBy(fns.fitView(BOX, g), 30, 30, BOX, g)), { scale: 20, ox: 0, oy: 0 });
});

test("pinchStep: 두 손가락 사이가 두 배로 벌어지면 그 가운데를 중심으로 두 배, 가운데가 움직이면 그만큼 옮긴다", () => {
  const g = small();
  const fit = fns.fitView(BOX, g);
  const spread = fns.pinchStep(fit, { x: 40, y: 30 }, { x: 60, y: 30 }, { x: 30, y: 30 }, { x: 70, y: 30 }, BOX, g);
  assert.deepEqual(plain(spread), { scale: 40, ox: -50, oy: -30 }, "the same as zoomAt(×2) at the middle (50, 30)");
  const moved = fns.pinchStep(spread, { x: 30, y: 30 }, { x: 70, y: 30 }, { x: 40, y: 35 }, { x: 80, y: 35 }, BOX, g);
  assert.deepEqual(plain(moved), { scale: 40, ox: -40, oy: -25 }, "the middle moved (+10, +5) at the same distance");
  const pinchedIn = fns.pinchStep(spread, { x: 30, y: 30 }, { x: 70, y: 30 }, { x: 45, y: 30 }, { x: 55, y: 30 }, BOX, g);
  assert.deepEqual(plain(pinchedIn), plain(fit), "pinched to a quarter: back to the whole view, not smaller");
  const same = fns.pinchStep(spread, { x: 50, y: 30 }, { x: 50, y: 30 }, { x: 50, y: 30 }, { x: 50, y: 30 }, BOX, g);
  assert.deepEqual(plain(same), plain(spread), "two fingers on one point: no zoom");
});

test("resizeView: 담을 폭이 바뀌면 전체 보기에 대한 배율과 가운데 자리를 지킨다", () => {
  const g = small();
  const v = { scale: 40, ox: -50, oy: -30 };   // ×2, centred
  const to = { cssWidth: 60, cssHeight: 36 };   // whole view 12 px
  assert.deepEqual(plain(fns.resizeView(v, BOX, to, g)), { scale: 24, ox: -30, oy: -18 }, "×2 of the new whole view, the same cell (2.5, 1.5) in the middle");
  assert.equal(fns.resizeView(v, BOX, { cssWidth: 150, cssHeight: 90 }, g).scale, 40, "×2 of 30 px is past 40 px: 40 px");
  assert.deepEqual(plain(fns.resizeView(v, { cssWidth: 0, cssHeight: 0 }, BOX, g)), { scale: 20, ox: 0, oy: 0 }, "no old size: the whole view");
});

test("visibleCells: 조금이라도 보이는 칸의 범위, 격자 밖으로 나가지 않는다", () => {
  const g = small();
  assert.deepEqual(plain(fns.visibleCells(fns.fitView(BOX, g), BOX, g)), { x0: 0, y0: 0, x1: 5, y1: 3 });
  // At 40 px, ox -50: x from 1.25 to 3.75 cells → 1..4; oy -30: y from 0.75 to 2.25 → 0..3.
  assert.deepEqual(plain(fns.visibleCells({ scale: 40, ox: -50, oy: -30 }, BOX, g)), { x0: 1, y0: 0, x1: 4, y1: 3 });
  // The right edge on a cell edge: ox -60 shows cells 1-3 (4 starts at 100 = the right edge); oy -60 shows rows 1-2.
  assert.deepEqual(plain(fns.visibleCells({ scale: 40, ox: -60, oy: -60 }, BOX, g)), { x0: 1, y0: 1, x1: 4, y1: 3 });
  assert.deepEqual(plain(fns.visibleCells({ scale: 0, ox: 0, oy: 0 }, BOX, g)), { x0: 0, y0: 0, x1: 0, y1: 0 });
});

test("cellAtPoint: 누른 점의 칸 번호, 격자 밖과 마지막 줄의 남는 칸은 -1이다", () => {
  const g = small();   // 14 cells: the last row has 4, (4, 2) is empty
  const fit = fns.fitView(BOX, g);
  assert.equal(fns.cellAtPoint(fit, g, 1, 1), 0);
  assert.equal(fns.cellAtPoint(fit, g, 99, 1), 4);
  assert.equal(fns.cellAtPoint(fit, g, 21, 21), 6);
  assert.equal(fns.cellAtPoint(fit, g, 79, 59), 13);
  assert.equal(fns.cellAtPoint(fit, g, 99, 59), -1, "the empty end of the last row");
  assert.equal(fns.cellAtPoint(fit, g, -1, 10), -1);
  assert.equal(fns.cellAtPoint(fit, g, 10, 61), -1);
  assert.equal(fns.cellAtPoint({ scale: 40, ox: -50, oy: -30 }, g, 50, 30), 7, "(50 + 50) / 40 = 2.5, (30 + 30) / 40 = 1.5 → (2, 1)");
  assert.equal(fns.cellAtPoint(fit, g, NaN, 1), -1);
});

test("gridTiers: 책 경계와 이름 4px, 칸 사이의 틈 14px, 장 경계와 절 번호 16px 이상(ADR-102 §8)", () => {
  assert.deepEqual(plain(fns.GRID_TIERS), { books: 4, gaps: 14, verses: 16 });
  assert.deepEqual(plain(fns.gridTiers(3.99)), { books: false, gaps: false, verses: false });
  assert.deepEqual(plain(fns.gridTiers(4)), { books: true, gaps: false, verses: false });
  assert.deepEqual(plain(fns.gridTiers(13.9)), { books: true, gaps: false, verses: false });
  assert.deepEqual(plain(fns.gridTiers(14)), { books: true, gaps: true, verses: false });
  assert.deepEqual(plain(fns.gridTiers(16)), { books: true, gaps: true, verses: true });
  assert.deepEqual(plain(fns.gridTiers(40)), { books: true, gaps: true, verses: true });
});

test("segmentsIn: 보이는 범위에 걸치는 선분만 남기고 가장자리의 선도 남긴다", () => {
  const g = small();
  const segs = fns.chapterBoundaries(g);
  const all = fns.segmentsIn(segs, { x0: 0, y0: 0, x1: 5, y1: 3 });
  assert.equal(all.length, segs.length);
  // Only row 0, columns 0-1: the cut at 3 is a vertical line at x 3 on row 0 → outside x ≤ 2.
  const left = fns.segmentsIn(segs, { x0: 0, y0: 0, x1: 2, y1: 1 });
  assert.ok(left.every((s) => Math.min(s.x1, s.x2) <= 2 && Math.min(s.y1, s.y2) <= 1));
  assert.ok(!left.some((s) => s.x1 === 3 && s.x2 === 3 && s.y1 === 0), "the line at x 3 on row 0 is outside");
  assert.deepEqual(plain(fns.segmentsIn(segs, { x0: 3, y0: 0, x1: 4, y1: 1 }).filter((s) => s.x1 === 3 && s.x2 === 3 && s.y1 === 0)),
    [{ x1: 3, y1: 0, x2: 3, y2: 1 }], "on the range's left edge: kept");
});

test("bookLabelBoxes: 책의 칸 가운데 넓이가 가장 큰 직사각형(가득 찬 줄의 묶음 또는 덜 찬 한 줄)", () => {
  // aa: cells 0-6 → row 0 full (0-4), row 1 cells 0-1. bb: cells 7-13 → row 1 cells 2-4, row 2 cells 0-3.
  const g = small();
  assert.deepEqual(plain(fns.bookLabelBoxes(g)), [{ x: 0, y: 0, w: 5, h: 1 }, { x: 0, y: 2, w: 4, h: 1 }]);
  // A book within one row.
  const one = fns.gridLayout({ format: 1, units: { aa: [1, 1], bb: [3, 1] } }, BOOKS, 10);
  assert.deepEqual(plain(fns.bookLabelBoxes(one)), [{ x: 0, y: 0, w: 2, h: 1 }, { x: 2, y: 0, w: 4, h: 1 }]);
  // Several full rows win over the partial rows: cells 2-22 on a 5-wide grid → rows 1-3 full.
  const tall = fns.gridLayout({ format: 1, units: { aa: [1, 1], bb: [20, 1] } }, BOOKS, 5);
  assert.deepEqual(plain(fns.bookLabelBoxes(tall))[1], { x: 0, y: 1, w: 5, h: 3 });
});

test("centerCell: 그림 가운데의 칸(키보드로 고를 칸), 격자 밖이면 -1", () => {
  const g = small();
  assert.equal(fns.centerCell(fns.fitView(BOX, g), BOX, g), 7, "(50, 30) / 20 → (2, 1)");
  assert.equal(fns.centerCell({ scale: 40, ox: -100, oy: -60 }, BOX, g), 13, "(150, 90) / 40 → (3, 2)");
  // The empty end of the last row under the middle: (4, 2) has no cell.
  assert.equal(fns.centerCell({ scale: 40, ox: -150, oy: -60 }, BOX, g), -1);
});

// ── 누른 칸의 읽은 날(이슈 #1235, 설계 §13) ──
// small(): aa 1장 칸 0-2, aa 2장 칸 3-6, bb 1장 칸 7-8, bb 2장 칸 9-13.

test("entryUnits: 옛 건은 장 전체, 새 건은 그 구간, 단위 수가 다르면 그때의 장 전체를 읽은 건만 지금의 장 전체", () => {
  assert.deepEqual(plain(fns.entryUnits([100, "aa", 2, 60], 4)), [[0, 3]], "[t, 책, 장, d]");
  assert.deepEqual(plain(fns.entryUnits([100, "aa", 2, 60, 1], 4)), [[0, 3]], "[t, 책, 장, d, 1] 오디오");
  assert.deepEqual(plain(fns.entryUnits([100, "aa", 2, 60, 0, "0-1,3", 4], 4)), [[0, 1], [3, 3]]);
  assert.deepEqual(plain(fns.entryUnits([100, "aa", 2, 60, 3, "2", 4, "2026-12-24"], 4)), [[2, 2]], "전례독서 탭의 여덟째 값(날짜)");
  assert.deepEqual(plain(fns.entryUnits([100, "aa", 2, 60, 0, "2-9", 4], 4)), [[2, 3]], "n 밖의 번호는 버린다");
  assert.deepEqual(plain(fns.entryUnits([100, "aa", 2, 60, 0, "0-4", 5], 4)), [[0, 3]], "그때 5단위의 장 전체: 지금의 장 전체");
  assert.equal(fns.entryUnits([100, "aa", 2, 60, 0, "0-2", 5], 4), null, "그때의 일부만 읽은 건은 다른 칸을 가리킨다");
  for (const bad of [[100, "aa", 2, 60, 0, "0-", 4], [100, "aa", 2, 60, 0, "3-1", 4], [100, "aa", 2, 60, 0, "", 4],
    [100, "aa", 2, 60, 0, "0-1", 0], [100, "aa", 2, 60, 0, "0-1"], [100, "aa", 2, 60, 0, 7, 4], [100, "aa", 2, 60, 0, "0-1", 5000]]) {
    assert.equal(fns.entryUnits(bad, 4), null, JSON.stringify(bad));
  }
});

test("cellReadTimes: 칸마다 가장 이른 건의 시각과 그 칸을 읽은 건의 수. 지금 데이터에 없는 책과 장은 버린다", () => {
  const g = small();
  const { first, count } = fns.cellReadTimes(g, [
    [300, "aa", 1, 60],
    [200, "aa", 1, 60, 0, "1", 3],
    [400, "bb", 2, 60, 0, "0,0-1", 5],
    [500, "zz", 1, 60],
    [600, "bb", 3, 60],
  ]);
  assert.deepEqual([...first], [300, 200, 300, 0, 0, 0, 0, 0, 0, 400, 400, 0, 0, 0]);
  assert.deepEqual([...count], [1, 2, 1, 0, 0, 0, 0, 0, 0, 1, 1, 0, 0, 0], "한 건이 같은 단위를 두 번 적어도 한 번 읽은 것");
});

test("cellFirstReads: 2회차부터는 그 회차의 건만으로 처음 읽은 때", () => {
  const g = small();
  const first = fns.cellFirstReads({ layout: g, round: 2, entries: [[900, "aa", 1, 60, 0, "0", 3]] });
  assert.equal(first[0], 900);
  assert.equal(first[1], 0, "건이 없는 칸은 모른다");
});

test("cellFirstReads: 1회차에서 읽은 횟수가 건의 수보다 많은 단위가 있는 장은 기록 전에 읽은 것이라 장 전체를 모른다", () => {
  const g = small();
  // `aa` 1장: 모든 단위가 건 하나에 횟수 1. `aa` 2장: 단위 1만 횟수 2(기록 전에 한 번 더 읽었다)
  const entries = [[300, "aa", 1, 60, 0, "0-2", 3], [400, "aa", 2, 60, 0, "0-3", 4]];
  const countsOf = (id, chapter, n) => (id === "aa" && chapter === 2 ? [1, 2, 1, 1] : id === "aa" ? [1, 1, 1] : new Array(n).fill(0));
  const first = fns.cellFirstReads({ layout: g, round: 1, entries, countsOf });
  assert.deepEqual([...first.slice(0, 7)], [300, 300, 300, 0, 0, 0, 0], "aa 2장은 장 전체를 모른다");
  // 마친 1회차: 그 회차의 건(시각 400까지)과 회차를 가리지 않은 모든 건으로 본다. 뒤의 건까지 세면 횟수와 같다
  const done = fns.cellFirstReads({ layout: g, round: 1, entries, allEntries: [...entries, [700, "aa", 2, 60, 0, "1", 4]], countsOf });
  assert.deepEqual([...done.slice(3, 7)], [400, 400, 400, 400]);
  const noCounts = fns.cellFirstReads({ layout: g, round: 1, entries });
  assert.equal(noCounts[0], 0, "횟수를 모르면 1회차의 날은 모른다");
});

test("cellFirstReads: 기록 전에 읽고, 1회차에 읽다 멈춘 뒤 오디오로 센 장은 건이 둘인 단위가 있어도 장 전체를 모른다(PR 전 리뷰)", () => {
  const g = small();
  // `aa` 1장: 기록 전에 한 번(건 없음), 화면으로 단위 0-1을 읽다 멈춤(건, 멈춘 기록 +1), 오디오로 장 전체(건, 장 횟수 +1, 멈춘 기록은 뺀다)
  const entries = [[300, "aa", 1, 60, 0, "0-1", 3], [500, "aa", 1, 400, 1, "0-2", 3]];
  const countsOf = (id, chapter, n) => (id === "aa" && chapter === 1 ? [2, 2, 2] : new Array(n).fill(0));
  const first = fns.cellFirstReads({ layout: g, round: 1, entries, countsOf });
  assert.deepEqual([...first.slice(0, 3)], [0, 0, 0], "단위 0, 1은 횟수와 건이 둘씩이지만 단위 2가 기록 전의 읽기를 드러낸다");
});
