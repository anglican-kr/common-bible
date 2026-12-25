// @ts-check
"use strict";

// 독서 통계 「성서 읽기」의 절 격자(ADR-102 §2, §3, 설계 docs/design/reading-grid.md §3, §4, §13). 성서 73권의 절 항목을 가로 157칸의
// 격자에 정경 차례로 놓고, 이번 통독 회차에 읽은 칸만 그림의 색으로 칠한다. 이 모듈의 순수 블록(`GRID_CALC`)은 `bible-units.json`의 검사,
// 칸 번호와 장의 대응, 책과 장의 경계선, 칠한 칸의 색, 전체 보기의 크기를 계산한다. 그 뒤의 `mountGridCanvas`가 `canvas`에 그린다(5단계,
// 확대 없이 전체 보기). 확대와 옮기기, 칸 누르기, 단계별 선과 글자는 6단계(설계 §17)에서 이 파일에 더한다. 화면과 그림 받기는 js/app/stats.js다.
// Leaf module: no imports. The pure block reads no storage, DOM or clock; the read counts come in through a callback
// (stats.js passes reading-progress.js `unitReadCounts` bound to the merged reading record).

/** @typedef {import("../types.js").BookEntry} BookEntry */
/** @typedef {[number, number, number]} Rgb */
/**
 * The grid's layout (설계 §3). Cell `i` (0-based) sits at `x = i % cols`, `y = Math.floor(i / cols)`. `chapterStarts` holds
 * every chapter's first cell in canon order plus `total` at the end (1,329 values for 1,328 chapters); `bookStarts`
 * the same per book (74 values). `chapterBook[k]` is the index in `books` of chapter `k`; `bookFirstChapter[b]` the
 * canon-order index of book `b`'s first chapter.
 * @typedef {{
 *   cols: number,
 *   rows: number,
 *   total: number,
 *   books: ReadonlyArray<{ id: string, counts: ReadonlyArray<number> }>,
 *   chapterStarts: Int32Array,
 *   chapterBook: Int32Array,
 *   bookStarts: Int32Array,
 *   bookFirstChapter: Int32Array,
 * }} GridLayout
 */
/** A boundary line in cell units: from (x1, y1) to (x2, y2), always horizontal or vertical. */
/** @typedef {{ x1: number, y1: number, x2: number, y2: number }} GridSegment */
/** A picture as kept on the device (설계 §8 「앱: 기기의 저장」): RGB bytes per cell, left to right, top to bottom. */
/** @typedef {{ width: number, height: number, rgb: Uint8Array, cover?: unknown }} GridPicture */

// ── BEGIN GRID_CALC ──
// 가로 칸 수(사용자 결정 2026-12-17, 설계 §2). 세로 줄 수는 절 항목 수에서 계산한다.
const GRID_COLS = 157;
// `bible-units.json`의 형식 번호(설계 §3).
const UNITS_FORMAT = 1;
// 장 하나의 절 항목 수의 위. reading-progress.js의 `UNIT_MAX_N`과 같다. `unitReadCounts`가 그보다 큰 `n`에 빈 배열을 돌려주므로,
// 그보다 큰 값은 격자에서도 형식이 틀린 것으로 본다.
const UNIT_MAX = 4096;
// 그림의 `cover`(그 그림에만 쓸 가림 색, 설계 §8)와 테마의 이름.
const GRID_THEMES = /** @type {const} */ (["light", "dark"]);
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
// 그림이 있을 때 읽지 않은 칸을 칠하는 방법(ADR-102 §2 「검토한 대안」, 설계 §13). "cover"는 한 가지 색(사용자 결정 2026-12-24),
// "gray"는 그 칸의 그림 색을 흑백으로 바꿔 가림 색과 섞은 색, "tint"는 그 칸의 그림 색을 가림 색과 섞은 색이다. 값 하나로 바꿀 수 있게 둔다.
const UNREAD_STYLE = /** @type {"cover" | "gray" | "tint"} */ ("cover");
// "gray"와 "tint"에서 그림 색의 몫(나머지는 가림 색). 고르지 않은 안이라 실제 기기로 정하지 않았다. 고를 때 정한다.
const UNREAD_FADE = 0.3;

/** @param {unknown} x @returns {x is Record<string, unknown>} */
function isGridRecord(x) { return x !== null && typeof x === "object" && !Array.isArray(x); }

/**
 * `bible-units.json`을 검사하고 격자의 배치를 만든다(설계 §3). 책의 차례는 `books.json`의 차례이고 전례 구분(`division: "liturgical"`)은
 * 뺀다. 설정 「외경을 구약에 포함」과 상관없다. 다음 가운데 하나라도 어긋나면 null이고, 통계 화면은 격자를 그리지 않고 「통계를 불러오지
 * 못했습니다.」를 보인다.
 * - `format`이 1이다.
 * - 전례 구분이 아닌 책마다 `units[책 식별자]`가 배열이고 길이가 그 책의 `chapter_count`와 같다.
 * - 원소는 1 이상 `UNIT_MAX` 이하의 정수다.
 * - 그런 책이 하나 이상 있다.
 * `units`에 있는 다른 키(전례 구분, 모르는 책)는 보지 않는다.
 * @param {unknown} json 받은 `bible-units.json`
 * @param {ReadonlyArray<BookEntry>} books `books.json`
 * @param {number} [cols] 가로 칸 수(시험이 작은 격자로 바꾼다)
 * @returns {GridLayout | null}
 */
function gridLayout(json, books, cols = GRID_COLS) {
  if (!isGridRecord(json) || json.format !== UNITS_FORMAT || !Array.isArray(books)) return null;
  if (!Number.isSafeInteger(cols) || cols < 1) return null;
  const units = json.units;
  if (!isGridRecord(units)) return null;
  /** @type {Array<{ id: string, counts: number[] }>} */
  const picked = [];
  for (const book of books) {
    if (!isGridRecord(book) || book.division === "liturgical") continue;
    const id = book.id;
    if (typeof id !== "string" || !Object.hasOwn(units, id)) return null;
    const counts = units[id];
    if (!Array.isArray(counts) || counts.length !== book.chapter_count || !counts.length) return null;
    if (!counts.every((n) => Number.isSafeInteger(n) && n >= 1 && n <= UNIT_MAX)) return null;
    picked.push({ id, counts: counts.slice() });
  }
  if (!picked.length) return null;
  const chapters = picked.reduce((s, b) => s + b.counts.length, 0);
  const chapterStarts = new Int32Array(chapters + 1);
  const chapterBook = new Int32Array(chapters);
  const bookStarts = new Int32Array(picked.length + 1);
  const bookFirstChapter = new Int32Array(picked.length);
  let k = 0, at = 0;
  picked.forEach((b, bi) => {
    bookStarts[bi] = at;
    bookFirstChapter[bi] = k;
    for (const n of b.counts) {
      chapterStarts[k] = at;
      chapterBook[k] = bi;
      at += n;
      k++;
    }
  });
  chapterStarts[chapters] = at;
  bookStarts[picked.length] = at;
  return { cols, rows: Math.ceil(at / cols), total: at, books: picked, chapterStarts, chapterBook, bookStarts, bookFirstChapter };
}

/**
 * 칸 번호의 자리(설계 §3).
 * @param {GridLayout} layout @param {number} i
 * @returns {{ x: number, y: number }}
 */
function cellXY(layout, i) {
  return { x: i % layout.cols, y: Math.floor(i / layout.cols) };
}

/**
 * 자리의 칸 번호. 격자 밖이거나 마지막 줄의 남는 칸(바탕)이면 -1이다.
 * @param {GridLayout} layout @param {number} x @param {number} y
 * @returns {number}
 */
function cellIndexAt(layout, x, y) {
  if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x >= layout.cols || y < 0) return -1;
  const i = y * layout.cols + x;
  return i < layout.total ? i : -1;
}

/**
 * 칸 번호가 속한 장(설계 §3, 누적 합의 이분 탐색). `chapterIndex`는 정경 차례의 장 번호(0부터), `chapter`는 그 책의 장(1부터),
 * `unit`은 그 장의 `verses` 배열 안의 차례(0부터)다. 격자 밖이면 null이다.
 * @param {GridLayout} layout @param {number} i
 * @returns {{ bookId: string, bookIndex: number, chapter: number, chapterIndex: number, unit: number } | null}
 */
function chapterOfCell(layout, i) {
  if (!Number.isInteger(i) || i < 0 || i >= layout.total) return null;
  const starts = layout.chapterStarts;
  // The last k with starts[k] <= i; starts is strictly increasing (every chapter has at least one unit).
  let lo = 0, hi = starts.length - 2;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (starts[mid] <= i) lo = mid;
    else hi = mid - 1;
  }
  const bookIndex = layout.chapterBook[lo];
  return {
    bookId: layout.books[bookIndex].id,
    bookIndex,
    chapter: lo - layout.bookFirstChapter[bookIndex] + 1,
    chapterIndex: lo,
    unit: i - starts[lo],
  };
}

/**
 * 칸 번호 `starts`의 경계선(설계 §13): 칸 차례를 `starts`에서 끊은 구간 사이의 선분. 칸이 왼쪽 위부터 한 줄씩 놓이므로 경계는 계단
 * 모양이다. 줄의 중간에서 끊기면 그 자리의 세로선과, 위아래로 이웃한 두 칸이 다른 구간인 곳의 가로선이다. 선분은 서로 겹치지 않고,
 * 같은 줄에서 이어지는 가로선은 하나로 합친다. 그래서 반투명한 색으로 선분마다 그어도 농도가 고르다. 칸이 없는 자리(첫 줄의 위, 마지막
 * 줄의 남는 칸)에는 긋지 않는다. 0, `total`, 그 밖의 값, 정수가 아닌 값은 경계가 아니다. 차례와 중복은 상관없다. 좌표는 칸 단위이고,
 * 가로선을 위에서부터 먼저, 그다음 세로선을 칸 번호 차례로 낸다. 칸 수만큼 한 번 훑는다.
 * @param {GridLayout} layout @param {ArrayLike<number>} starts
 * @returns {GridSegment[]}
 */
function boundarySegments(layout, starts) {
  const { cols, total } = layout;
  const cuts = [...new Set(Array.from(starts).filter((s) => Number.isInteger(s) && s > 0 && s < total))].sort((a, b) => a - b);
  // Which run each cell is in: the number of cuts at or before it.
  const run = new Int32Array(total);
  for (let k = 0, i = 0; i < total; i++) {
    while (k < cuts.length && cuts[k] <= i) k++;
    run[i] = k;
  }
  /** @type {GridSegment[]} */
  const out = [];
  for (let y = 1; y * cols < total; y++) {
    const end = Math.min(cols, total - y * cols);
    let from = -1;
    for (let x = 0; x <= end; x++) {
      const differs = x < end && run[y * cols + x] !== run[(y - 1) * cols + x];
      if (differs && from < 0) from = x;
      else if (!differs && from >= 0) {
        out.push({ x1: from, y1: y, x2: x, y2: y });
        from = -1;
      }
    }
  }
  for (const s of cuts) {
    const x = s % cols, y = Math.floor(s / cols);
    if (x > 0) out.push({ x1: x, y1: y, x2: x, y2: y + 1 });
  }
  return out;
}

/** 책 경계선(73권이면 72곳, 설계 §13). @param {GridLayout} layout @returns {GridSegment[]} */
function bookBoundaries(layout) {
  return boundarySegments(layout, layout.bookStarts);
}

/** 장 경계선(책 경계를 포함해 1,327곳, 설계 §13). @param {GridLayout} layout @returns {GridSegment[]} */
function chapterBoundaries(layout) {
  return boundarySegments(layout, layout.chapterStarts);
}

/**
 * 이번 회차에 읽은 칸(설계 §4). 장마다 `countsOf(bookId, chapter, n)`을 한 번(1,328번) 부르고, 그 절 항목의 값이 `round` 이상이면 1이다.
 * `countsOf`는 reading-progress.js의 `unitReadCounts(reading, bookId, chapter, n)`을 읽기 기록에 묶은 함수다. 길이가 `n`이 아닌 배열을
 * 돌려주면 그 장의 모든 칸이 읽지 않은 칸이다(`unitReadCounts`는 받을 수 없는 `n`에 빈 배열을 돌려준다).
 * @param {GridLayout} layout
 * @param {(bookId: string, chapter: number, n: number) => ReadonlyArray<number>} countsOf
 * @param {number} round 이번 통독 회차(reading-rounds.js `currentRound`, 1부터)
 * @returns {Uint8Array} 길이 `total`
 */
function readCells(layout, countsOf, round) {
  const out = new Uint8Array(layout.total);
  if (!Number.isSafeInteger(round) || round < 1) return out;
  let k = 0;
  for (const book of layout.books) {
    for (let c = 0; c < book.counts.length; c++, k++) {
      const n = book.counts[c];
      const counts = countsOf(book.id, c + 1, n);
      if (!Array.isArray(counts) || counts.length !== n) continue;
      const base = layout.chapterStarts[k];
      for (let u = 0; u < n; u++) if (counts[u] >= round) out[base + u] = 1;
    }
  }
  return out;
}

/**
 * 읽은 칸의 수, 전체와 책마다(설계 §12 「이번 회차」의 비율, §13 스크린 리더용 책마다의 목록).
 * @param {GridLayout} layout @param {Uint8Array} read `readCells`의 결과
 * @returns {{ read: number, total: number, books: Array<{ id: string, read: number, total: number }> }}
 */
function readTally(layout, read) {
  let all = 0;
  const books = layout.books.map((book, bi) => {
    const from = layout.bookStarts[bi], to = layout.bookStarts[bi + 1];
    let n = 0;
    for (let i = from; i < to; i++) if (read[i]) n++;
    all += n;
    return { id: book.id, read: n, total: to - from };
  });
  return { read: all, total: layout.total, books };
}

/**
 * `#rrggbb`를 [R, G, B]로. 형식에 맞지 않으면 null이다.
 * @param {unknown} hex @returns {Rgb | null}
 */
function parseHexColor(hex) {
  if (typeof hex !== "string" || !HEX_COLOR_RE.test(hex)) return null;
  const v = parseInt(hex.slice(1), 16);
  return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
}

/**
 * 읽지 않은 칸의 색(설계 §8, §9, §13). 그림의 `cover`가 `{ light, dark }`이고 그 테마의 값이 `#rrggbb`면 그 색, 아니면 테마의 가림 색
 * (`--grid-cover` 토큰의 값)이다. 그림이 없을 때도 테마의 가림 색이다.
 * @param {GridPicture | null | undefined} picture @param {"light" | "dark"} theme @param {Rgb} themeCover
 * @returns {Rgb}
 */
function coverColor(picture, theme, themeCover) {
  const cover = picture && isGridRecord(picture.cover) ? picture.cover : null;
  const own = cover && GRID_THEMES.includes(theme) && Object.hasOwn(cover, theme) ? parseHexColor(cover[theme]) : null;
  return own ?? themeCover;
}

/**
 * 격자의 비트맵(설계 §13): `cols × rows` 칸의 RGBA 바이트, 왼쪽 위부터 한 줄씩. 5단계가 `ImageData`에 담아 화면 밖 `canvas`에 둔다.
 * - 그림이 있으면 읽은 칸은 그 칸 번호의 그림 색(`rgb[i * 3 ..]`), 읽지 않은 칸은 `cover`다(`unread`가 "gray"나 "tint"면 그 칸의
 *   그림 색을 흐리게 바꿔 `cover`와 섞은 색). 그림이 지금의 칸 수보다 작으면(저장한
 *   그림의 `height`가 지금의 세로 줄 수와 다를 때, 설계 §8) 그림 밖의 칸은 읽어도 `cover`다.
 * - 그림이 없으면(그림을 받는 중, 받지 못함, 오프라인 등, 설계 §12의 「두 가지 색의 격자」) 읽은 칸은 `readColor`(`--grid-read`),
 *   읽지 않은 칸은 `cover`다.
 * - 완독 직후의 「앞 회차의 그림 전체」는 모든 칸이 1인 `read`를 넘긴다.
 * - 마지막 줄의 남는 칸은 투명(알파 0)이라 카드의 바탕이 보인다.
 * @param {GridLayout} layout
 * @param {Uint8Array} read `readCells`의 결과(길이 `total`)
 * @param {{ picture?: GridPicture | null, cover: Rgb, readColor: Rgb, unread?: "cover" | "gray" | "tint" }} colors `cover`는
 *   `coverColor`의 결과. `unread`가 없으면 `UNREAD_STYLE`이다
 * @returns {Uint8ClampedArray} 길이 `cols × rows × 4`
 */
function paintCells(layout, read, colors) {
  const { cols, rows, total } = layout;
  const out = new Uint8ClampedArray(cols * rows * 4);
  const picture = colors.picture;
  const rgb = picture && picture.rgb instanceof Uint8Array ? picture.rgb : null;
  const picCells = rgb ? Math.min(total, Math.floor(rgb.length / 3)) : 0;
  const [cr, cg, cb] = colors.cover;
  const [rr, rg, rb] = colors.readColor;
  const unread = colors.unread ?? UNREAD_STYLE;
  const keep = UNREAD_FADE, rest = 1 - UNREAD_FADE;
  for (let i = 0; i < total; i++) {
    const o = i * 4;
    if (read[i] && rgb && i < picCells) {
      out[o] = rgb[i * 3]; out[o + 1] = rgb[i * 3 + 1]; out[o + 2] = rgb[i * 3 + 2];
    } else if (!read[i] && rgb && i < picCells && unread !== "cover") {
      let r = rgb[i * 3], g = rgb[i * 3 + 1], b = rgb[i * 3 + 2];
      if (unread === "gray") r = g = b = 0.2126 * r + 0.7152 * g + 0.0722 * b;
      // Uint8ClampedArray rounds half to even and clamps.
      out[o] = r * keep + cr * rest; out[o + 1] = g * keep + cg * rest; out[o + 2] = b * keep + cb * rest;
    } else if (read[i] && !rgb) {
      out[o] = rr; out[o + 1] = rg; out[o + 2] = rb;
    } else {
      out[o] = cr; out[o + 1] = cg; out[o + 2] = cb;
    }
    out[o + 3] = 255;
  }
  return out;
}

/** 모든 칸이 1인 `read`(완독 직후의 「앞 회차의 그림 전체」, 설계 §6의 2). @param {GridLayout} layout @returns {Uint8Array} */
function allCells(layout) {
  return new Uint8Array(layout.total).fill(1);
}

// 그림의 폭의 위(ADR-102 §1: 큰 화면에서도 읽기 칸 720px을 넘지 않는다).
const GRID_MAX_WIDTH = 720;

/**
 * 전체 보기의 `canvas` 크기(설계 §13): 담을 칸의 폭(CSS px)과 `maxWidth` 가운데 작은 값을 정수로 내리고, 높이는 격자의 비율대로다. 비트맵의
 * 크기는 CSS 크기 × `dpr`을 반올림한 값이다(iOS의 `canvas` 크기 한도를 넘는 큰 `canvas`를 만들지 않는다). 폭이 0 이하면 모두 0이다.
 * @param {number} boxWidth @param {GridLayout} layout @param {number} dpr `devicePixelRatio` @param {number} [maxWidth]
 * @returns {{ cssWidth: number, cssHeight: number, pxWidth: number, pxHeight: number }}
 */
function gridDrawSize(boxWidth, layout, dpr, maxWidth = GRID_MAX_WIDTH) {
  const ratio = Number.isFinite(dpr) && dpr > 0 ? dpr : 1;
  const cssWidth = Math.max(0, Math.floor(Math.min(Number.isFinite(boxWidth) ? boxWidth : 0, maxWidth)));
  const cssHeight = Math.round((cssWidth * layout.rows) / layout.cols);
  return { cssWidth, cssHeight, pxWidth: Math.round(cssWidth * ratio), pxHeight: Math.round(cssHeight * ratio) };
}
// ── END GRID_CALC ──

// ── 그리기(설계 §13 「그리기」) ──
// 칸마다의 색을 157 × 세로 줄 수의 비트맵 하나(`paintCells`)에 쓰고 화면 밖 `canvas`에 둔다. 보이는 `canvas`에는 보간 없이 그 비트맵을
// 확대해 그린다. 기록이 바뀔 때만 비트맵을 다시 쓰고(`setBitmap`), 크기가 바뀌면 다시 그리기만 한다(`draw`). 확대와 옮기기(6단계)는
// `draw`가 쓰는 변환(`view`)만 바꾸고, 책 경계와 이름, 칸 사이의 틈, 장 경계와 절 번호는 그 위에 더한다.

/**
 * @typedef {{
 *   setBitmap: (rgba: Uint8ClampedArray, layout: GridLayout) => void,
 *   draw: (boxWidth: number) => void,
 *   readonly size: { cssWidth: number, cssHeight: number, pxWidth: number, pxHeight: number },
 * }} GridCanvas
 */

/**
 * The statistics screen's grid on `canvas`: the whole picture fitted to the width it is given (설계 §13).
 * @param {HTMLCanvasElement} canvas
 * @returns {GridCanvas}
 */
function mountGridCanvas(canvas) {
  const off = document.createElement("canvas");
  /** @type {GridLayout | null} */
  let layout = null;
  let size = { cssWidth: 0, cssHeight: 0, pxWidth: 0, pxHeight: 0 };
  let lastBox = 0;
  const paint = () => {
    const ctx = canvas.getContext("2d");
    if (!ctx || !layout) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!size.pxWidth || !size.pxHeight) return;
    // Nearest neighbour: each cell a block of one colour, whatever its size in device pixels (ADR-102 §8).
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(off, 0, 0, size.pxWidth, size.pxHeight);
  };
  return {
    setBitmap(rgba, next) {
      layout = next;
      off.width = next.cols;
      off.height = next.rows;
      const octx = off.getContext("2d");
      if (!octx) return;
      octx.putImageData(new ImageData(/** @type {Uint8ClampedArray<ArrayBuffer>} */ (rgba), next.cols, next.rows), 0, 0);
      if (lastBox) this.draw(lastBox);
    },
    draw(boxWidth) {
      lastBox = boxWidth;
      if (!layout) return;
      size = gridDrawSize(boxWidth, layout, window.devicePixelRatio || 1);
      if (canvas.width !== size.pxWidth) canvas.width = size.pxWidth;
      if (canvas.height !== size.pxHeight) canvas.height = size.pxHeight;
      canvas.style.width = `${size.cssWidth}px`;
      canvas.style.height = `${size.cssHeight}px`;
      paint();
    },
    get size() { return size; },
  };
}

export {
  GRID_COLS, GRID_MAX_WIDTH, UNITS_FORMAT, UNIT_MAX, UNREAD_STYLE, UNREAD_FADE, gridLayout, cellXY, cellIndexAt, chapterOfCell, boundarySegments,
  bookBoundaries, chapterBoundaries, readCells, readTally, parseHexColor, coverColor, paintCells, allCells, gridDrawSize, mountGridCanvas,
};
