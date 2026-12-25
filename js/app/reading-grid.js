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

// 읽은 때의 기록 한 건의 단위 구간(ADR-078 §4, 설계 verse-reading-progress §7): 「0-11,15」.
const UNIT_RANGES_RE = /^\d+(?:-\d+)?(?:,\d+(?:-\d+)?)*$/;

/**
 * 읽은 때의 기록 한 건이 지금 데이터의 장에서 읽은 단위(설계 §13 「누른 칸의 읽은 날」). 단위 번호는 격자의 칸과 같은 번호(장 안의 0부터,
 * `bible-units.json`의 단위)다. `n`은 지금 데이터의 그 장의 단위 수다.
 * - 옛 건(`[t, 책, 장, d]`, `[t, 책, 장, d, 1]`)은 장 하나를 다 읽어 센 건이라 장 전체다.
 * - 새 건(`[t, 책, 장, d, 곳, 구간, n]`)의 단위 수가 지금과 같으면 그 구간이다(`n` 밖의 번호는 버린다).
 * - 단위 수가 지금과 다르면(데이터가 바뀌었다) 번호가 다른 칸을 가리키므로, 그 건이 그때의 장 전체를 읽었을 때만 지금의 장 전체로 본다.
 *   일부만 읽은 건은 버린다. 장 횟수에서도 단위 수가 다른 `verses` 항목은 장 횟수로만 센다(reading-progress.js `unitBaseCounts`).
 * - 구간이나 단위 수의 형식이 틀리면 버린다.
 * @param {ReadonlyArray<unknown>} e 건 @param {number} n
 * @returns {Array<[number, number]> | null} 겹칠 수 있는 [처음, 끝] 구간들, 버리면 null
 */
function entryUnits(e, n) {
  if (e.length <= 5 || e[5] === undefined) return [[0, n - 1]];
  const spec = e[5], m = e[6];
  if (typeof spec !== "string" || !UNIT_RANGES_RE.test(spec) || !Number.isSafeInteger(m) || /** @type {number} */ (m) < 1 || /** @type {number} */ (m) > UNIT_MAX) return null;
  /** @type {Array<[number, number]>} */
  const ranges = [];
  for (const part of spec.split(",")) {
    const [a, b = a] = part.split("-").map(Number);
    if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a > b) return null;
    ranges.push([a, b]);
  }
  if (m === n) {
    /** @type {Array<[number, number]>} */
    const kept = [];
    for (const [a, b] of ranges) if (a < n) kept.push([a, Math.min(b, n - 1)]);
    return kept;
  }
  // Another unit count: only a read of that whole chapter still says which cells (all of them).
  const covered = new Uint8Array(/** @type {number} */ (m));
  for (const [a, b] of ranges) for (let u = a; u <= b && u < covered.length; u++) covered[u] = 1;
  return covered.every((x) => x === 1) ? [[0, n - 1]] : null;
}

/**
 * 칸마다 주어진 건 가운데 그 칸을 읽은 가장 이른 시각과 그 칸을 읽은 건의 수(설계 §13 「누른 칸의 읽은 날」). `entries`는
 * reading-rounds.js `roundLogEntries`가 정한 한 회차의 건(같은 건은 이미 하나)이다. 지금 데이터에 없는 책과 장의 건은 버린다.
 * 통계 화면을 열 때와 기록이 바뀔 때 한 번 계산하고, 칸을 누를 때는 이 배열을 읽기만 한다.
 * @param {GridLayout} layout @param {Iterable<ReadonlyArray<unknown>>} entries 앞의 넷이 형식에 맞는 건(시각, 책, 장, 걸린 시간)
 * @returns {{ first: Uint32Array, count: Uint16Array }} `first`는 UTC 초(0은 건이 없다), `count`는 65,535에서 멈춘다
 */
function cellReadTimes(layout, entries) {
  const first = new Uint32Array(layout.total);
  const count = new Uint16Array(layout.total);
  // The last entry that counted each cell (1-based), so a unit named twice in one entry is one read without a set per entry.
  const stamp = new Uint32Array(layout.total);
  /** @type {Map<string, number>} */
  const bookIndex = new Map(layout.books.map((b, i) => [b.id, i]));
  let k = 0;
  for (const e of entries) {
    k++;
    const t = /** @type {number} */ (e[0]), chapter = /** @type {number} */ (e[2]);
    const bi = bookIndex.get(/** @type {string} */ (e[1]));
    if (bi === undefined || !(t >= 1) || t > 0xffffffff) continue;
    const counts = layout.books[bi].counts;
    if (!Number.isSafeInteger(chapter) || chapter < 1 || chapter > counts.length) continue;
    const n = counts[chapter - 1];
    const ranges = entryUnits(e, n);
    if (!ranges) continue;
    const base = layout.chapterStarts[layout.bookFirstChapter[bi] + chapter - 1];
    for (const [a, b] of ranges) {
      for (let i = base + a, end = base + b; i <= end; i++) {
        if (stamp[i] === k) continue;
        stamp[i] = k;
        if (first[i] === 0 || t < first[i]) first[i] = t;
        if (count[i] < 0xffff) count[i]++;
      }
    }
  }
  return { first, count };
}

/**
 * 칸마다 그 회차에 처음 읽은 시각(설계 §13 「누른 칸의 읽은 날」, PM의 기본값 2026-12-25, 사용자 확인 대기). 0은 모른다.
 * - `entries`는 그 회차의 건(reading-rounds.js `roundLogEntries`)이다. 칸을 읽은 가장 이른 건의 시각이다(`cellReadTimes`).
 * - 1회차에는 읽은 때의 기록이 생기기 전(2026-12-05 무렵)에 센 읽기가 들어 있을 수 있다. 그런 읽기는 건이 없고 모든 건보다 이르다.
 *   그래서 1회차에서는 장의 단위 가운데 하나라도 읽은 횟수(`countsOf`, reading-progress.js `unitReadCounts`)가 모든 건(`allEntries`,
 *   회차를 가리지 않은 건) 가운데 그 칸을 읽은 건의 수보다 크면 그 장의 모든 칸의 처음 읽은 때를 모른다고 본다. 기록 전의 읽기는 장
 *   횟수로 세어 장의 모든 단위에 들어 있다. 칸마다 보면, 읽다 멈춘 방문 뒤에 그 장을 오디오로 세는 경우처럼 횟수 하나에 건이 둘인
 *   단위가 기록 전의 읽기를 가려 틀린 날을 보인다(PR 전 리뷰 2026-12-25). 2회차부터는 앞 회차를 마친 시각이 있어야 건을 정하고, 그 시각은
 *   기록이 생긴 뒤의 것이라 건이 없는 읽기는 앞 회차에 든다.
 * @param {{ layout: GridLayout, round: number, entries: Iterable<ReadonlyArray<unknown>>, allEntries?: Iterable<ReadonlyArray<unknown>>,
 *   countsOf?: (bookId: string, chapter: number, n: number) => ReadonlyArray<number> }} a `allEntries`와 `countsOf`는 1회차에만 쓴다.
 *   `allEntries`가 없으면 `entries`가 모든 건이다(아직 마치지 않은 1회차)
 * @returns {Uint32Array} UTC 초
 */
function cellFirstReads({ layout, round, entries, allEntries, countsOf }) {
  const { first, count } = cellReadTimes(layout, entries);
  if (round !== 1) return first;
  const logged = allEntries ? cellReadTimes(layout, allEntries).count : count;
  let k = 0;
  for (const book of layout.books) {
    for (let c = 0; c < book.counts.length; c++, k++) {
      const n = book.counts[c];
      const base = layout.chapterStarts[k];
      const counts = countsOf ? countsOf(book.id, c + 1, n) : [];
      // A read before the log counted the whole chapter, so it shows on every unit; but some flows log a unit twice for
      // one count (a screen read stopped, then the chapter counted by audio logs every unit again). Judge the chapter.
      let unlogged = !(Array.isArray(counts) && counts.length === n);
      for (let u = 0; u < n && !unlogged; u++) if (counts[u] > logged[base + u]) unlogged = true;
      if (unlogged) first.fill(0, base, base + n);
    }
  }
  return first;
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

// ── 확대와 옮기기(ADR-102 §8, 설계 §13 「확대와 옮기기」) ──
// 보기(`GridView`)는 칸 하나의 화면 크기(`scale`, CSS px)와 격자의 왼쪽 위 모서리가 `canvas`의 어디에 오는지(`ox`, `oy`, CSS px, 0 이하)다.
// `canvas`의 크기는 전체 보기의 크기 그대로이고, 확대하면 그 안에 격자의 일부가 보인다(그림 전체를 담는 큰 `canvas`는 만들지 않는다).

// 최대 확대: 칸 40px(설계 §13). 전체 보기의 칸이 이보다 크면 그 크기가 위다.
const GRID_MAX_CELL = 40;
// 확대와 축소 단추 한 번의 배율(설계 §13: 한 번에 2배씩, 화면의 가운데를 중심으로).
const GRID_ZOOM_STEP = 2;
// 칸의 화면 크기(CSS px)에 따라 더 그리는 것(ADR-102 §8). 이 값 이상이면 그린다.
const GRID_TIERS = Object.freeze({ books: 4, gaps: 14, verses: 16 });
// 배율을 비교할 때의 여유(부동소수점의 오차로 전체 보기가 「확대한 것」이 되지 않게).
const SCALE_EPS = 1e-6;

/** @typedef {{ scale: number, ox: number, oy: number }} GridView */
/** @typedef {{ cssWidth: number, cssHeight: number }} GridBox */
/** @typedef {{ x0: number, y0: number, x1: number, y1: number }} CellRange */

/** 전체 보기의 칸 크기. @param {GridBox} box @param {GridLayout} layout @returns {number} */
function fitScale(box, layout) {
  return box.cssWidth > 0 ? box.cssWidth / layout.cols : 0;
}

/** 최대 확대의 칸 크기. @param {GridBox} box @param {GridLayout} layout @returns {number} */
function maxScale(box, layout) {
  return Math.max(fitScale(box, layout), GRID_MAX_CELL);
}

/** 전체 보기. @param {GridBox} box @param {GridLayout} layout @returns {GridView} */
function fitView(box, layout) {
  return clampView({ scale: fitScale(box, layout), ox: 0, oy: 0 }, box, layout);
}

/**
 * 보기를 받을 수 있는 범위로 줄인다. 배율은 전체 보기와 최대 확대 사이, 자리는 격자가 `canvas`를 덮는 범위(그림이 틀 밖으로 나가지 않는다)다.
 * 격자가 `canvas`보다 작은 쪽(전체 보기에서 세로가 반올림으로 조금 짧을 때)은 가운데에 둔다. 숫자가 아닌 값은 전체 보기의 값으로 본다.
 * @param {GridView} view @param {GridBox} box @param {GridLayout} layout @returns {GridView}
 */
function clampView(view, box, layout) {
  const lo = fitScale(box, layout), hi = maxScale(box, layout);
  const scale = Number.isFinite(view.scale) ? Math.min(hi, Math.max(lo, view.scale)) : lo;
  /** @param {number} at @param {number} span @param {number} room */
  const place = (at, span, room) => (span <= room ? (room - span) / 2 : Math.min(0, Math.max(room - span, Number.isFinite(at) ? at : 0)));
  return { scale, ox: place(view.ox, layout.cols * scale, box.cssWidth), oy: place(view.oy, layout.rows * scale, box.cssHeight) };
}

/** 전체 보기보다 크게 보고 있는지. @param {GridView} view @param {GridBox} box @param {GridLayout} layout @returns {boolean} */
function isZoomed(view, box, layout) {
  return view.scale > fitScale(box, layout) * (1 + SCALE_EPS);
}

/** 더 확대할 수 있는지. @param {GridView} view @param {GridBox} box @param {GridLayout} layout @returns {boolean} */
function canZoomIn(view, box, layout) {
  return view.scale < maxScale(box, layout) * (1 - SCALE_EPS);
}

/**
 * `canvas`의 점 (`px`, `py`)(CSS px)를 중심으로 `factor`배 확대한다(1보다 작으면 축소). 그 점 아래의 격자 자리는 그대로 남고, 범위를
 * 넘으면 `clampView`가 줄인다.
 * @param {GridView} view @param {number} factor @param {number} px @param {number} py @param {GridBox} box @param {GridLayout} layout
 * @returns {GridView}
 */
function zoomAt(view, factor, px, py, box, layout) {
  if (!(factor > 0) || !Number.isFinite(factor)) return clampView(view, box, layout);
  const lo = fitScale(box, layout), hi = maxScale(box, layout);
  const scale = Math.min(hi, Math.max(lo, view.scale * factor));
  const k = view.scale > 0 ? scale / view.scale : 1;
  return clampView({ scale, ox: px - (px - view.ox) * k, oy: py - (py - view.oy) * k }, box, layout);
}

/** 격자를 (`dx`, `dy`)(CSS px)만큼 옮긴다. @param {GridView} view @param {number} dx @param {number} dy @param {GridBox} box @param {GridLayout} layout @returns {GridView} */
function panBy(view, dx, dy, box, layout) {
  return clampView({ scale: view.scale, ox: view.ox + dx, oy: view.oy + dy }, box, layout);
}

/**
 * 두 손가락의 한 걸음: 손가락이 (`a0`, `b0`)에서 (`a1`, `b1`)로 움직였다. 두 손가락 사이의 거리의 비율만큼 그 가운데 점을 중심으로 확대하고,
 * 가운데 점이 움직인 만큼 옮긴다. 손가락 아래의 격자 자리가 손가락을 따라간다.
 * @param {GridView} view
 * @param {{ x: number, y: number }} a0 @param {{ x: number, y: number }} b0 @param {{ x: number, y: number }} a1 @param {{ x: number, y: number }} b1
 * @param {GridBox} box @param {GridLayout} layout
 * @returns {GridView}
 */
function pinchStep(view, a0, b0, a1, b1, box, layout) {
  const d0 = Math.hypot(b0.x - a0.x, b0.y - a0.y), d1 = Math.hypot(b1.x - a1.x, b1.y - a1.y);
  const m0 = { x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2 }, m1 = { x: (a1.x + b1.x) / 2, y: (a1.y + b1.y) / 2 };
  const lo = fitScale(box, layout), hi = maxScale(box, layout);
  const factor = d0 > 0 && d1 > 0 ? d1 / d0 : 1;
  const scale = Math.min(hi, Math.max(lo, view.scale * factor));
  const k = view.scale > 0 ? scale / view.scale : 1;
  return clampView({ scale, ox: m1.x - (m0.x - view.ox) * k, oy: m1.y - (m0.y - view.oy) * k }, box, layout);
}

/**
 * 담을 폭이 바뀌었을 때(화면을 돌림, 창의 크기) 같은 배율(전체 보기에 대한 비율)과 같은 가운데 자리를 지킨 보기.
 * @param {GridView} view @param {GridBox} from @param {GridBox} to @param {GridLayout} layout @returns {GridView}
 */
function resizeView(view, from, to, layout) {
  const f0 = fitScale(from, layout), f1 = fitScale(to, layout);
  if (!(f0 > 0) || !(f1 > 0) || !(view.scale > 0)) return fitView(to, layout);
  const scale = (view.scale / f0) * f1;
  const cx = (from.cssWidth / 2 - view.ox) / view.scale, cy = (from.cssHeight / 2 - view.oy) / view.scale;
  return clampView({ scale, ox: to.cssWidth / 2 - cx * scale, oy: to.cssHeight / 2 - cy * scale }, to, layout);
}

/**
 * 보이는 칸의 범위: 가로 `x0` 이상 `x1` 미만, 세로 `y0` 이상 `y1` 미만(조금이라도 보이는 칸). 격자 밖으로 나가지 않는다.
 * @param {GridView} view @param {GridBox} box @param {GridLayout} layout @returns {CellRange}
 */
function visibleCells(view, box, layout) {
  const s = view.scale;
  if (!(s > 0)) return { x0: 0, y0: 0, x1: 0, y1: 0 };
  const x0 = Math.max(0, Math.floor(-view.ox / s)), y0 = Math.max(0, Math.floor(-view.oy / s));
  const x1 = Math.min(layout.cols, Math.ceil((box.cssWidth - view.ox) / s - SCALE_EPS));
  const y1 = Math.min(layout.rows, Math.ceil((box.cssHeight - view.oy) / s - SCALE_EPS));
  return { x0, y0, x1: Math.max(x0, x1), y1: Math.max(y0, y1) };
}

/**
 * `canvas`의 점 (`px`, `py`)(CSS px)에 있는 칸의 번호. 격자 밖이거나 마지막 줄의 남는 칸이면 -1이다.
 * @param {GridView} view @param {GridLayout} layout @param {number} px @param {number} py @returns {number}
 */
function cellAtPoint(view, layout, px, py) {
  if (!(view.scale > 0) || !Number.isFinite(px) || !Number.isFinite(py)) return -1;
  return cellIndexAt(layout, Math.floor((px - view.ox) / view.scale), Math.floor((py - view.oy) / view.scale));
}

/**
 * 그림 가운데의 칸(키보드로 칸을 고를 때, ADR-102 §8). 격자 밖이면 -1이다.
 * @param {GridView} view @param {GridBox} box @param {GridLayout} layout @returns {number}
 */
function centerCell(view, box, layout) {
  return cellAtPoint(view, layout, box.cssWidth / 2, box.cssHeight / 2);
}

/**
 * 칸의 화면 크기에서 더 그리는 것(ADR-102 §8): 책 경계선과 책 이름(4px 이상), 칸 사이의 틈(14px 이상), 장 경계선과 절 번호(16px 이상).
 * @param {number} scale @returns {{ books: boolean, gaps: boolean, verses: boolean }}
 */
function gridTiers(scale) {
  return { books: scale >= GRID_TIERS.books, gaps: scale >= GRID_TIERS.gaps, verses: scale >= GRID_TIERS.verses };
}

/**
 * 경계선 가운데 보이는 범위에 걸치는 것. 범위의 가장자리에 놓인 선(범위 밖 칸과의 경계)도 남긴다.
 * @param {ReadonlyArray<GridSegment>} segments @param {CellRange} r @returns {GridSegment[]}
 */
function segmentsIn(segments, r) {
  return segments.filter((g) => Math.max(g.x1, g.x2) >= r.x0 && Math.min(g.x1, g.x2) <= r.x1 && Math.max(g.y1, g.y2) >= r.y0 && Math.min(g.y1, g.y2) <= r.y1);
}

/**
 * 책 이름을 둘 자리(칸 단위의 직사각형, 설계 §13 「그 책의 칸이 차지한 영역의 가운데」). 책의 칸은 덜 찬 첫 줄, 가득 찬 줄들, 덜 찬 마지막
 * 줄의 계단 모양이다. 그 가운데 넓이가 가장 큰 직사각형(가득 찬 줄들의 묶음, 또는 덜 찬 한 줄)이다. 넓이가 같으면 앞의 것이다.
 * @param {GridLayout} layout @returns {Array<{ x: number, y: number, w: number, h: number }>} 책의 차례
 */
function bookLabelBoxes(layout) {
  const { cols } = layout;
  return layout.books.map((_, b) => {
    const start = layout.bookStarts[b], end = layout.bookStarts[b + 1];
    const r0 = Math.floor(start / cols), rEnd = Math.floor((end - 1) / cols);
    if (r0 === rEnd) return { x: start % cols, y: r0, w: end - start, h: 1 };
    /** @type {Array<{ x: number, y: number, w: number, h: number }>} */
    const boxes = [];
    const full0 = Math.ceil(start / cols), full1 = Math.floor(end / cols);
    if (start % cols) boxes.push({ x: start % cols, y: r0, w: cols - (start % cols), h: 1 });
    if (full1 > full0) boxes.push({ x: 0, y: full0, w: cols, h: full1 - full0 });
    if (end % cols) boxes.push({ x: 0, y: rEnd, w: end % cols, h: 1 });
    return boxes.reduce((best, box) => (box.w * box.h > best.w * best.h ? box : best));
  });
}
// ── END GRID_CALC ──

// ── 그리기, 확대와 옮기기(설계 §13 「그리기」, 「확대와 옮기기」, 「접근성」, 「성능」) ──
// 칸마다의 색을 157 × 세로 줄 수의 비트맵 하나(`paintCells`)에 쓰고 화면 밖 `canvas`에 둔다. 보이는 `canvas`는 전체 보기의 크기 그대로이고,
// 보기(`GridView`)가 정한 보이는 범위의 칸만 보간 없이 확대해 그린다. 기록이 바뀔 때만 비트맵을 다시 쓰고(`setBitmap`), 크기가 바뀌면 다시
// 그리기만 한다(`draw`). 확대와 옮기기는 보기만 바꾸고 `requestAnimationFrame` 한 번에 한 번 그린다. 칸의 화면 크기에 따라 그 위에 칸 사이의
// 틈, 장 경계선, 책 경계선, 절 번호, 책 이름, 누른 칸의 테두리를 더한다(ADR-102 §8). 선과 글자는 기기 화소에 맞춰 그려 흐리지 않다.

// 누르기로 세는 움직임의 위(CSS px). 이보다 멀리 움직이면 끌기다.
const TAP_SLOP = 8;
// 단추로 확대할 때 바뀌는 시간(ms). 움직임을 줄이는 설정에서는 바로 바꾼다(ADR-102 §8).
const ZOOM_ANIM_MS = 200;
// 책 이름의 글자 크기(CSS px)와 절 번호의 글자 크기의 범위.
const BOOK_LABEL_PX = 13;
const VERSE_LABEL_MIN_PX = 6;
const VERSE_LABEL_MAX_PX = 14;
// 휠 확대가 멈췄다고 보는 시간(ms). 그동안은 절 번호를 그리지 않는다.
const WHEEL_SETTLE_MS = 150;

/**
 * What the statistics screen gives the grid (stats.js). `onPress` gets the pressed cell (-1 off the cells); `verseLabel`
 * the verse number of unit `unit` of chapter `chapterIndex` (canon order) as the chapter screen prints it, or null before
 * that chapter's file is in; `wantChapters` the chapters whose numbers the view shows (called at each frame that draws
 * numbers); `bookName` a book's name; `onView` the zoom state whenever it changes (the zoom buttons).
 * @typedef {{
 *   onPress?: (cell: number) => void,
 *   verseLabel?: (chapterIndex: number, unit: number) => string | null,
 *   wantChapters?: (chapters: ReadonlyArray<number>) => void,
 *   bookName?: (bookIndex: number) => string,
 *   onView?: (state: { zoomed: boolean, canIn: boolean }) => void,
 * }} GridHooks
 */

/**
 * @typedef {{
 *   setBitmap: (rgba: Uint8ClampedArray, layout: GridLayout) => void,
 *   draw: (boxWidth: number) => void,
 *   zoomStep: (dir: 1 | -1) => void,
 *   fit: () => void,
 *   select: (cell: number) => void,
 *   redraw: () => void,
 *   destroy: () => void,
 *   readonly size: { cssWidth: number, cssHeight: number, pxWidth: number, pxHeight: number },
 *   readonly view: GridView | null,
 * }} GridCanvas
 */

/** @returns {boolean} */
function reducedMotion() {
  return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * The statistics screen's grid on `canvas` (설계 §13): the whole picture fitted to the width it is given at first; two
 * fingers, Ctrl or Cmd with the wheel (a trackpad's pinch), the zoom buttons and the keys zoom it; one finger or the
 * mouse moves it while it is zoomed; a press without a move names the cell (`hooks.onPress`).
 * @param {HTMLCanvasElement} canvas
 * @param {GridHooks} [hooks]
 * @returns {GridCanvas}
 */
function mountGridCanvas(canvas, hooks = {}) {
  const off = document.createElement("canvas");
  /** @type {GridLayout | null} */
  let layout = null;
  let size = { cssWidth: 0, cssHeight: 0, pxWidth: 0, pxHeight: 0 };
  let lastBox = 0;
  /** @type {GridView | null} */
  let view = null;
  let selected = -1;
  /** @type {{ books: GridSegment[], chapters: GridSegment[] | null, labels: Array<{ x: number, y: number, w: number, h: number }> } | null} */
  let lines = null;
  let colors = { line: "#000", label: "#000", halo: "#fff", font: "sans-serif" };
  let frame = 0;
  let anim = 0;
  // Verse-number widths at the current font (text → device px), so a pan measures each number once.
  /** @type {Map<string, number>} */
  const widths = new Map();
  let widthFont = "";
  // When the last wheel zoom came (performance.now), and its redraw once the wheel stops.
  let wheelAt = -Infinity;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let wheelTimer = null;
  // The scale the running button zoom ends at: a press meanwhile steps on from there, so two quick presses zoom ×4.
  let animEnd = 0;
  let reported = "";
  // The picture has the keyboard's focus (:focus-visible): a cross marks the middle cell, which Enter or Space picks while
  // zoomed. A pointer on the picture takes the cross away.
  let keyFocus = false;

  const box = () => ({ cssWidth: size.cssWidth, cssHeight: size.cssHeight });
  const readColors = () => {
    const css = getComputedStyle(canvas);
    const v = (/** @type {string} */ name, /** @type {string} */ dflt) => css.getPropertyValue(name).trim() || dflt;
    // The UI face (DESIGN.md), not the body text's that the canvas inherits.
    colors = { line: v("--grid-line", colors.line), label: v("--grid-label", colors.label), halo: v("--bg-card", colors.halo), font: v("--font-ui", css.fontFamily || "sans-serif") };
  };

  const report = () => {
    if (!layout || !view) return;
    const b = box();
    const zoomed = isZoomed(view, b, layout), canIn = canZoomIn(view, b, layout);
    canvas.classList.toggle("is-zoomed", zoomed);
    // What is drawn, for the e2e (the cell's size and the grid's corner in CSS px)
    canvas.dataset.cell = view.scale.toFixed(2);
    canvas.dataset.origin = `${view.ox.toFixed(1)},${view.oy.toFixed(1)}`;
    const key = `${zoomed}${canIn}`;
    if (key === reported) return;
    reported = key;
    hooks.onView?.({ zoomed, canIn });
  };

  const paint = () => {
    if (frame) { cancelAnimationFrame(frame); frame = 0; }
    const ctx = canvas.getContext("2d");
    if (!ctx || !layout) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!size.pxWidth || !size.pxHeight || !view || !lines) return;
    const L = layout, v = view, s = v.scale, b = box();
    const dpr = size.pxWidth / size.cssWidth;
    const r = visibleCells(v, b, L);
    report();
    // The labels drawn this frame (book names, verse numbers), for the e2e.
    let bookLabels = 0, verseLabels = 0;
    const counted = () => { canvas.dataset.labels = `${bookLabels},${verseLabels}`; };
    if (r.x1 <= r.x0 || r.y1 <= r.y0) { counted(); return; }
    // Device pixels throughout, each cell edge rounded to one: the lines and the cells meet without a blur.
    const X = (/** @type {number} */ cx) => Math.round((v.ox + cx * s) * dpr);
    const Y = (/** @type {number} */ cy) => Math.round((v.oy + cy * s) * dpr);
    // Nearest neighbour: each cell a block of one colour, whatever its size in device pixels (ADR-102 §8). Only the cells
    // in view are copied, so a large zoom draws no more than the whole view does.
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(off, r.x0, r.y0, r.x1 - r.x0, r.y1 - r.y0, X(r.x0), Y(r.y0), X(r.x1) - X(r.x0), Y(r.y1) - Y(r.y0));
    const tiers = gridTiers(s);
    const px = Math.max(1, Math.round(dpr));
    // 칸 사이의 틈(14px 이상): 칸의 경계마다 카드의 바탕색으로 1px
    if (tiers.gaps) {
      ctx.fillStyle = colors.halo;
      const top = Y(r.y0), bottom = Y(r.y1), left = X(r.x0), right = X(r.x1), h = px >> 1;
      for (let x = r.x0; x <= r.x1; x++) ctx.fillRect(X(x) - h, top, px, bottom - top);
      for (let y = r.y0; y <= r.y1; y++) ctx.fillRect(left, Y(y) - h, right - left, px);
    }
    /** @param {GridSegment} g @param {number} w */
    const segment = (g, w) => {
      const h = w >> 1;
      // Each line runs `h` past its ends, so the steps of a staircase boundary meet at the corners.
      if (g.y1 === g.y2) ctx.fillRect(X(Math.min(g.x1, g.x2)) - h, Y(g.y1) - h, Math.abs(X(g.x2) - X(g.x1)) + w, w);
      else ctx.fillRect(X(g.x1) - h, Y(Math.min(g.y1, g.y2)) - h, w, Math.abs(Y(g.y2) - Y(g.y1)) + w);
    };
    // 장 경계선(16px 이상), 그 위에 책 경계선(4px 이상, 16px 이상이면 2px). 칸 8px 이상에서는 선의 양쪽에 카드의 바탕색 1px를 먼저 깔아,
    // 선과 비슷한 색의 그림 위(라이트의 짙은 선과 그림의 어두운 칸, 다크의 밝은 선과 밝은 칸)에서도 선이 보인다
    if (tiers.verses && !lines.chapters) lines.chapters = chapterBoundaries(L);
    const chapterSegs = tiers.verses ? segmentsIn(/** @type {GridSegment[]} */ (lines.chapters), r) : [];
    const bookSegs = tiers.books ? segmentsIn(lines.books, r) : [];
    const bookW = tiers.verses ? 2 * px : px;
    if (s >= 8) {
      ctx.fillStyle = colors.halo;
      for (const g of chapterSegs) segment(g, px + 2 * px);
      for (const g of bookSegs) segment(g, bookW + 2 * px);
    }
    ctx.fillStyle = colors.line;
    for (const g of chapterSegs) segment(g, px);
    for (const g of bookSegs) segment(g, bookW);

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.lineJoin = "round";
    /** @param {string} text @param {number} x @param {number} y @param {number} halo */
    const label = (text, x, y, halo) => {
      ctx.lineWidth = halo;
      ctx.strokeStyle = colors.halo;
      ctx.strokeText(text, x, y);
      ctx.fillStyle = colors.label;
      ctx.fillText(text, x, y);
    };
    // 절 번호(16px 이상): 보이는 칸마다 장 화면이 찍는 번호. 받지 않은 장은 번호 없이 두고 받아 달라고 한다
    // 두 손가락이나 휠로 배율이 바뀌는 동안은 그리지 않고, 끝나면 한 번 그린다(프레임마다 칸 수천 개의 글자를 재고 그리지 않게)
    if (tiers.verses && hooks.verseLabel && !zooming()) {
      /** @type {Set<number>} */
      const want = new Set();
      const base = Math.min(VERSE_LABEL_MAX_PX, Math.max(8, Math.round(s * 0.5)));
      const room = (s - 3) * dpr;
      const baseFont = `${base * dpr}px ${colors.font}`;
      if (widthFont !== baseFont) { widths.clear(); widthFont = baseFont; }
      ctx.font = baseFont;
      let shrunk = false;
      for (let y = r.y0; y < r.y1; y++) {
        for (let x = r.x0; x < r.x1; x++) {
          const i = y * L.cols + x;
          if (i >= L.total) break;
          const at = chapterOfCell(L, i);
          if (!at) continue;
          want.add(at.chapterIndex);
          const text = hooks.verseLabel(at.chapterIndex, at.unit);
          if (!text) continue;
          let fs = base;
          let w = widths.get(text);
          if (w === undefined) {
            if (shrunk) { ctx.font = baseFont; shrunk = false; }
            w = ctx.measureText(text).width;
            widths.set(text, w);
          }
          if (w > room) {
            fs = (fs * room) / w;
            if (fs < VERSE_LABEL_MIN_PX) continue;
            ctx.font = `${fs * dpr}px ${colors.font}`;
            shrunk = true;
          } else if (shrunk) { ctx.font = baseFont; shrunk = false; }
          label(text, (X(x) + X(x + 1)) / 2, (Y(y) + Y(y + 1)) / 2, Math.max(2, fs * 0.3) * dpr);
          verseLabels++;
        }
      }
      hooks.wantChapters?.([...want]);
    } else if (!tiers.verses) hooks.wantChapters?.([]);
    // 책 이름(4px 이상): 책의 칸이 차지한 직사각형 가운데 보이는 부분의 가운데. 들어가지 않으면 그리지 않는다. 절 번호가 보이는 배율에서는
    // 번호와 섞이지 않게 카드의 바탕색 위에 쓴다
    if (tiers.books && hooks.bookName) {
      ctx.font = `600 ${BOOK_LABEL_PX * dpr}px ${colors.font}`;
      lines.labels.forEach((bx, bi) => {
        const left = Math.max(0, v.ox + bx.x * s), right = Math.min(b.cssWidth, v.ox + (bx.x + bx.w) * s);
        const top = Math.max(0, v.oy + bx.y * s), bottom = Math.min(b.cssHeight, v.oy + (bx.y + bx.h) * s);
        if (bottom - top < BOOK_LABEL_PX * 1.4 || right - left < BOOK_LABEL_PX) return;
        const name = /** @type {(i: number) => string} */ (hooks.bookName)(bi);
        const w = name ? ctx.measureText(name).width : 0;
        if (!name || w + 8 * dpr > (right - left) * dpr) return;
        const x = Math.round(((left + right) / 2) * dpr), y = Math.round(((top + bottom) / 2) * dpr);
        if (tiers.verses) {
          const pw = w + 12 * dpr, ph = BOOK_LABEL_PX * 1.6 * dpr;
          ctx.fillStyle = colors.halo;
          ctx.beginPath();
          // roundRect: Safari 16, Chrome 99. Older ones get a plain box.
          if (typeof ctx.roundRect === "function") ctx.roundRect(x - pw / 2, y - ph / 2, pw, ph, ph / 2);
          else ctx.rect(x - pw / 2, y - ph / 2, pw, ph);
          ctx.fill();
          ctx.fillStyle = colors.label;
          ctx.fillText(name, x, y);
        } else label(name, x, y, 3 * dpr);
        bookLabels++;
      });
    }
    counted();
    // 누른 칸의 테두리(설계 §13). 칸이 작으면 8px의 테두리를 칸의 가운데에 그린다
    if (selected >= 0 && selected < L.total) {
      const cx = selected % L.cols, cy = Math.floor(selected / L.cols);
      if (cx >= r.x0 && cx < r.x1 && cy >= r.y0 && cy < r.y1) {
        const min = 8 * dpr;
        let x0 = X(cx), x1 = X(cx + 1), y0 = Y(cy), y1 = Y(cy + 1);
        if (x1 - x0 < min) { const m = (x0 + x1) / 2; x0 = m - min / 2; x1 = m + min / 2; }
        if (y1 - y0 < min) { const m = (y0 + y1) / 2; y0 = m - min / 2; y1 = m + min / 2; }
        ctx.lineWidth = 4 * px;
        ctx.strokeStyle = colors.halo;
        ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
        ctx.lineWidth = 2 * px;
        ctx.strokeStyle = colors.label;
        ctx.strokeRect(x0, y0, x1 - x0, y1 - y0);
      }
    }
    drawCross(ctx);
  };

  /**
   * The keyboard's cross (ADR-102 §8, PM의 기본값 2026-12-25): a ring round the middle cell and four short arms out of it,
   * drawn while the picture has the keyboard's focus and is zoomed.
   * @param {CanvasRenderingContext2D} ctx
   */
  const drawCross = (ctx) => {
    const L = layout, v = view;
    const on = !!L && !!v && keyFocus && isZoomed(v, box(), L) && centerCell(v, box(), L) >= 0;
    if (on) canvas.dataset.cross = "1";
    else delete canvas.dataset.cross;
    if (!on || !L || !v) return;
    const dpr = size.pxWidth / size.cssWidth, s = v.scale, i = centerCell(v, box(), L);
    const px = Math.max(1, Math.round(dpr));
    const x0 = Math.round((v.ox + (i % L.cols) * s) * dpr), y0 = Math.round((v.oy + Math.floor(i / L.cols) * s) * dpr);
    const x1 = Math.round((v.ox + (i % L.cols + 1) * s) * dpr), y1 = Math.round((v.oy + (Math.floor(i / L.cols) + 1) * s) * dpr);
    const arm = Math.max(6 * dpr, (x1 - x0) / 2), mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
    const path = () => {
      ctx.beginPath();
      ctx.rect(x0, y0, x1 - x0, y1 - y0);
      ctx.moveTo(mx, y0); ctx.lineTo(mx, y0 - arm);
      ctx.moveTo(mx, y1); ctx.lineTo(mx, y1 + arm);
      ctx.moveTo(x0, my); ctx.lineTo(x0 - arm, my);
      ctx.moveTo(x1, my); ctx.lineTo(x1 + arm, my);
    };
    path();
    ctx.lineWidth = 4 * px;
    ctx.strokeStyle = colors.halo;
    ctx.stroke();
    path();
    ctx.lineWidth = 2 * px;
    ctx.strokeStyle = colors.label;
    ctx.stroke();
  };

  const schedule = () => { if (!frame) frame = requestAnimationFrame(paint); };
  // Two fingers down, or a wheel zoom in the last WHEEL_SETTLE_MS: the scale is changing.
  const zooming = () => pointers.size >= 2 || performance.now() - wheelAt < WHEEL_SETTLE_MS;
  /** @param {GridView} next */
  const setView = (next) => { view = next; schedule(); };
  const stopAnim = () => { if (anim) { cancelAnimationFrame(anim); anim = 0; } animEnd = 0; };

  /**
   * A button's or key's zoom about the middle of the picture (설계 §13): eased over ZOOM_ANIM_MS, or at once with reduced
   * motion. Each frame is `zoomAt` from where it began, so the last one lands where `zoomAt` puts the whole step.
   * @param {(from: GridView, b: GridBox, L: GridLayout) => number} scaleOf the scale to end at
   */
  const zoomTo = (scaleOf) => {
    if (!layout || !view) return;
    const L = layout, b = box(), from = view;
    const end = scaleOf(anim && animEnd ? { ...from, scale: animEnd } : from, b, L);
    stopAnim();
    const cx = b.cssWidth / 2, cy = b.cssHeight / 2;
    if (reducedMotion() || !(from.scale > 0)) { setView(zoomAt(from, end / from.scale, cx, cy, b, L)); return; }
    const t0 = performance.now();
    const step = (/** @type {number} */ now) => {
      const t = Math.min(1, (now - t0) / ZOOM_ANIM_MS);
      const e = 1 - (1 - t) ** 3;
      view = zoomAt(from, (from.scale * (end / from.scale) ** e) / from.scale, cx, cy, b, L);
      anim = t < 1 ? requestAnimationFrame(step) : 0;
      if (!anim) animEnd = 0;
      paint();
    };
    animEnd = end;
    anim = requestAnimationFrame(step);
  };

  /** @param {MouseEvent} e @returns {{ x: number, y: number }} the event's point in the canvas, CSS px */
  const point = (e) => {
    const rect = canvas.getBoundingClientRect();
    return { x: e.clientX - rect.left, y: e.clientY - rect.top };
  };

  // ── 손가락과 마우스(설계 §13 「확대와 옮기기」) ──
  // 확대하지 않은 동안 CSS가 `touch-action: pan-x pan-y`라 한 손가락으로 쓸면 브라우저가 화면을 스크롤하고(`pointercancel`), 두 손가락은
  // 이 코드가 받는다. 확대한 동안은 `touch-action: none`(`.is-zoomed`)이라 한 손가락도 이 코드가 받아 격자를 옮긴다.
  /** @type {Map<number, { x: number, y: number }>} */
  const pointers = new Map();
  /** The single pointer that may end as a press, until it moves past TAP_SLOP or another pointer comes down. @type {{ id: number, x: number, y: number, moved: boolean } | null} */
  let press = null;
  canvas.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    stopAnim();
    if (keyFocus) { keyFocus = false; schedule(); }
    const p = point(e);
    pointers.set(e.pointerId, p);
    press = pointers.size === 1 ? { id: e.pointerId, x: p.x, y: p.y, moved: false } : null;
    // Touch pointers are captured to the canvas already; the mouse's drag goes on outside it too.
    if (e.pointerType === "mouse") { try { canvas.setPointerCapture(e.pointerId); } catch { /* not active */ } }
  });
  canvas.addEventListener("pointermove", (e) => {
    const prev = pointers.get(e.pointerId);
    if (!prev || !layout || !view) return;
    const p = point(e);
    pointers.set(e.pointerId, p);
    // The move that crosses TAP_SLOP pans from where the finger came down, so the picture catches up with it at once.
    let from = prev;
    if (press && press.id === e.pointerId && !press.moved && Math.hypot(p.x - press.x, p.y - press.y) > TAP_SLOP) {
      press.moved = true;
      from = { x: press.x, y: press.y };
    }
    const b = box();
    if (pointers.size >= 2) {
      // The first two pointers pinch; a third changes nothing.
      const [ida, idb] = pointers.keys();
      const a1 = /** @type {{ x: number, y: number }} */ (pointers.get(ida)), b1 = /** @type {{ x: number, y: number }} */ (pointers.get(idb));
      setView(pinchStep(view, ida === e.pointerId ? prev : a1, idb === e.pointerId ? prev : b1, a1, b1, b, layout));
      return;
    }
    if (!isZoomed(view, b, layout) || (press && !press.moved)) return;
    if (e.pointerType === "mouse" && !(e.buttons & 1)) return;
    canvas.classList.add("is-grabbing");
    setView(panBy(view, p.x - from.x, p.y - from.y, b, layout));
  });
  /** @param {PointerEvent} e @param {boolean} cancelled */
  const pointerEnd = (e, cancelled) => {
    if (!pointers.delete(e.pointerId)) return;
    if (press && press.id === e.pointerId) {
      const p = point(e);
      // The release's own point too: events may come merged, with no move between the press and the release.
      if (!cancelled && !press.moved && Math.hypot(p.x - press.x, p.y - press.y) <= TAP_SLOP && layout && view) {
        hooks.onPress?.(cellAtPoint(view, layout, p.x, p.y));
      }
      press = null;
    }
    // The pinch is over: draw the verse numbers it left out.
    if (pointers.size < 2) schedule();
    if (!pointers.size) canvas.classList.remove("is-grabbing");
  };
  canvas.addEventListener("pointerup", (e) => pointerEnd(e, false));
  canvas.addEventListener("pointercancel", (e) => pointerEnd(e, true));
  // Two fingers that began on the picture are the picture's, whatever the browser would make of them (a two-finger
  // scroll, the page's zoom; iOS Safari's own `gesturestart`). A move the browser already scrolls with cannot be taken
  // back (`cancelable` false): the fingers lift and try again.
  canvas.addEventListener("touchstart", (e) => { if (e.targetTouches.length >= 2 && e.cancelable) e.preventDefault(); }, { passive: false });
  canvas.addEventListener("touchmove", (e) => {
    const zoomed = !!layout && !!view && isZoomed(view, box(), layout);
    if ((e.targetTouches.length >= 2 || zoomed) && e.cancelable) e.preventDefault();
  }, { passive: false });
  // Safari sends a trackpad's pinch (macOS, an iPad's trackpad) as gesture events, not as a wheel with `ctrlKey`: zoom by
  // the ratio of `scale` about the pointer. A touch pinch comes as two pointers too (and is zoomed there), so a gesture
  // while a pointer is down only keeps the page from zooming.
  let gestureScale = 1;
  /** @param {Event} e */
  const onGesture = (e) => {
    e.preventDefault();
    const g = /** @type {Event & { scale?: number, clientX?: number, clientY?: number }} */ (e);
    if (e.type === "gesturestart") { gestureScale = 1; return; }
    if (e.type !== "gesturechange" || pointers.size || !layout || !view) return;
    const scale = typeof g.scale === "number" && g.scale > 0 ? g.scale : gestureScale;
    const factor = scale / gestureScale;
    gestureScale = scale;
    if (!(factor > 0) || factor === 1) return;
    stopAnim();
    const rect = canvas.getBoundingClientRect();
    const px = typeof g.clientX === "number" ? g.clientX - rect.left : size.cssWidth / 2;
    const py = typeof g.clientY === "number" ? g.clientY - rect.top : size.cssHeight / 2;
    wheelAt = performance.now();
    if (wheelTimer !== null) clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => { wheelTimer = null; schedule(); }, WHEEL_SETTLE_MS + 10);
    setView(zoomAt(view, factor, px, py, box(), layout));
  };
  for (const type of ["gesturestart", "gesturechange", "gestureend"]) canvas.addEventListener(type, onGesture);

  // Ctrl or Cmd with the wheel, and a trackpad's pinch (Chrome and Safari send it as a wheel with `ctrlKey`): zoom about
  // the pointer. The wheel alone scrolls the page, zoomed or not (설계 §13 「PC」).
  canvas.addEventListener("wheel", (e) => {
    if (!e.ctrlKey && !e.metaKey) return;
    e.preventDefault();
    if (!layout || !view) return;
    stopAnim();
    const dy = e.deltaMode === 1 ? e.deltaY * 33 : e.deltaMode === 2 ? e.deltaY * size.cssHeight : e.deltaY;
    const p = point(e);
    wheelAt = performance.now();
    if (wheelTimer !== null) clearTimeout(wheelTimer);
    wheelTimer = setTimeout(() => { wheelTimer = null; schedule(); }, WHEEL_SETTLE_MS + 10);
    setView(zoomAt(view, Math.min(2, Math.max(0.5, 2 ** (-dy / 100))), p.x, p.y, box(), layout));
  }, { passive: false });

  // ── 키보드(설계 §13 「접근성」): 그림에 포커스가 있을 때 방향 키로 옮기고 +, -로 확대와 축소, 0으로 전체 보기 ──
  canvas.addEventListener("focus", () => {
    keyFocus = canvas.matches(":focus-visible");
    if (keyFocus) schedule();
  });
  canvas.addEventListener("blur", () => { if (keyFocus) { keyFocus = false; schedule(); } });
  canvas.addEventListener("keydown", (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey || !layout || !view) return;
    // A key on the focused picture: the keyboard is in use, show the cross.
    if (!keyFocus) { keyFocus = true; schedule(); }
    const b = box();
    // Enter or Space picks the middle cell while zoomed (at the whole view a cell is about 2px, too small to aim with).
    if ((e.key === "Enter" || e.key === " ") && isZoomed(view, b, layout)) {
      e.preventDefault();
      hooks.onPress?.(centerCell(view, b, layout));
      return;
    }
    const dx = b.cssWidth * 0.2, dy = b.cssHeight * 0.2;
    /** @type {Record<string, [number, number]>} */
    const moves = { ArrowLeft: [dx, 0], ArrowRight: [-dx, 0], ArrowUp: [0, dy], ArrowDown: [0, -dy] };
    if (e.key === "+" || e.key === "=") api.zoomStep(1);
    else if (e.key === "-" || e.key === "_") api.zoomStep(-1);
    else if (e.key === "0") api.fit();
    else if (Object.hasOwn(moves, e.key)) {
      // Not zoomed, the arrows scroll the page as anywhere else.
      if (!isZoomed(view, b, layout)) return;
      stopAnim();
      setView(panBy(view, moves[e.key][0], moves[e.key][1], b, layout));
    } else return;
    e.preventDefault();
  });

  /** @type {GridCanvas} */
  const api = {
    setBitmap(rgba, next) {
      if (next !== layout) {
        layout = next;
        lines = { books: bookBoundaries(next), chapters: null, labels: bookLabelBoxes(next) };
        view = null;
        reported = "";
      }
      readColors();
      off.width = next.cols;
      off.height = next.rows;
      const octx = off.getContext("2d");
      if (!octx) return;
      octx.putImageData(new ImageData(/** @type {Uint8ClampedArray<ArrayBuffer>} */ (rgba), next.cols, next.rows), 0, 0);
      // The caller draws next (stats.js `paint` calls `draw` with the box's width); a frame already asked for draws it too.
      if (lastBox && frame) schedule();
    },
    draw(boxWidth) {
      lastBox = boxWidth;
      if (!layout) return;
      const before = box();
      size = gridDrawSize(boxWidth, layout, window.devicePixelRatio || 1);
      if (canvas.width !== size.pxWidth) canvas.width = size.pxWidth;
      if (canvas.height !== size.pxHeight) canvas.height = size.pxHeight;
      canvas.style.width = `${size.cssWidth}px`;
      canvas.style.height = `${size.cssHeight}px`;
      const now = box();
      if (!view || !before.cssWidth) view = fitView(now, layout);
      else if (before.cssWidth !== now.cssWidth || before.cssHeight !== now.cssHeight) { stopAnim(); view = resizeView(view, before, now, layout); }
      else view = clampView(view, now, layout);
      paint();
    },
    zoomStep(dir) {
      zoomTo((from, b, L) => (dir > 0 ? Math.min(maxScale(b, L), from.scale * GRID_ZOOM_STEP) : Math.max(fitScale(b, L), from.scale / GRID_ZOOM_STEP)));
    },
    fit() {
      zoomTo((_, b, L) => fitScale(b, L));
    },
    select(cell) {
      selected = Number.isInteger(cell) ? cell : -1;
      schedule();
    },
    redraw() { schedule(); },
    destroy() {
      if (frame) { cancelAnimationFrame(frame); frame = 0; }
      stopAnim();
      if (wheelTimer !== null) { clearTimeout(wheelTimer); wheelTimer = null; }
      layout = null;
    },
    get size() { return size; },
    get view() { return view; },
  };
  return api;
}

export {
  GRID_COLS, GRID_MAX_WIDTH, GRID_MAX_CELL, GRID_ZOOM_STEP, GRID_TIERS, UNITS_FORMAT, UNIT_MAX, UNREAD_STYLE, UNREAD_FADE, gridLayout, cellXY, cellIndexAt,
  chapterOfCell, boundarySegments, bookBoundaries, chapterBoundaries, readCells, readTally, parseHexColor, coverColor, paintCells, allCells, gridDrawSize,
  entryUnits, cellReadTimes, cellFirstReads, fitScale, maxScale, fitView, clampView, isZoomed, canZoomIn, zoomAt, panBy, pinchStep, resizeView, visibleCells, cellAtPoint, centerCell, gridTiers, segmentsIn,
  bookLabelBoxes, mountGridCanvas,
};
