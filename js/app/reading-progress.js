// @ts-check
"use strict";

// Reading progress: how many times each chapter, each book and the whole Bible were read, where a book's reading
// stopped, and the link back to it (ADR-069 §3-§4, 설계 reading-progress §2, §4).
// The calculation block below has no DOM and no imports, so unit tests run it in node:vm. Leaf module.
// 읽기 기록은 동기화 문서의 `reading` 칸이다. 장마다 읽은 횟수는 기기별 배열로 두고 장 화면의 합이 장의 횟수다.

/** @typedef {import("../types.js").BookEntry} BookEntry */
/** @typedef {import("../types.js").ReadingRecord} ReadingRecord */
/** @typedef {import("../types.js").ReadingPartial} ReadingPartial */

// ── BEGIN READING_CALC ──
// Every read below uses own keys only (a synced record may carry names like "constructor") and counts a value only if it
// is a non-negative safe integer; anything else is 0 or absent.

/** @param {unknown} map @param {string} key @returns {unknown} */
function ownValue(map, key) {
  return map != null && typeof map === "object" && Object.hasOwn(map, key) ? /** @type {any} */ (map)[key] : undefined;
}

/** @param {unknown} x @returns {x is number} */
function isCountValue(x) {
  return Number.isSafeInteger(x) && /** @type {number} */ (x) >= 0;
}

/**
 * Own-key child object, created as an own property when missing (also for "__proto__").
 * @param {any} parent @param {string} key @returns {any}
 */
function ownChild(parent, key) {
  const cur = ownValue(parent, key);
  if (cur != null && typeof cur === "object" && !Array.isArray(cur)) return cur;
  const fresh = {};
  Object.defineProperty(parent, key, { value: fresh, writable: true, enumerable: true, configurable: true });
  return fresh;
}

/**
 * Sum of one chapter's counts over all devices. Same rule as `_chapterTotal` in js/sync/store-v2.js, which cannot import
 * app modules; keep the two in step.
 * @param {ReadingRecord} reading @param {string} bookId @param {number} chapter 1-based
 * @returns {number}
 */
function chapterCount(reading, bookId, chapter) {
  const counts = ownValue(reading, "counts");
  if (counts == null || typeof counts !== "object") return 0;
  let total = 0;
  for (const dev of Object.keys(counts)) {
    if (dev === "__proto__") continue;
    const arr = ownValue(ownValue(counts, dev), bookId);
    if (Array.isArray(arr) && isCountValue(arr[chapter - 1])) total += arr[chapter - 1];
  }
  return total;
}

/** @param {BookEntry} book @returns {number} */
function chapterTotal(book) {
  return Number.isSafeInteger(book?.chapter_count) && book.chapter_count > 0 ? book.chapter_count : 0;
}

/**
 * Times the whole book was read: the smallest chapter count over chapters 1..chapter_count. Entries past chapter_count
 * are ignored; a missing chapter is 0.
 * @param {ReadingRecord} reading @param {BookEntry} book
 * @returns {number}
 */
function bookRounds(reading, book) {
  const n = chapterTotal(book);
  if (n < 1) return 0;
  let min = Infinity;
  for (let c = 1; c <= n; c++) {
    const k = chapterCount(reading, book.id, c);
    if (k < min) min = k;
    if (min === 0) break;
  }
  return min;
}

/**
 * Times the 73 books were all read: the smallest `bookRounds` over books outside the liturgical division; 0 with none.
 * @param {ReadingRecord} reading @param {ReadonlyArray<BookEntry>} books
 * @returns {number}
 */
function readThroughs(reading, books) {
  let min = Infinity;
  for (const book of books) {
    if (book.division === "liturgical") continue;
    const k = bookRounds(reading, book);
    if (k < min) min = k;
    if (min === 0) break;
  }
  return min === Infinity ? 0 : min;
}

/**
 * A stopped read of `chapter`, if it is valid for the chapter's current round (r equals the chapter's count).
 * @param {ReadingRecord} reading @param {string} bookId @param {number} chapter
 * @returns {ReadingPartial | null}
 */
function validPartial(reading, bookId, chapter) {
  const p = /** @type {any} */ (ownValue(ownValue(ownValue(reading, "partial"), bookId), String(chapter)));
  if (p == null || typeof p !== "object") return null;
  const { r, n, v } = p;
  if (!isCountValue(r) || !isCountValue(n) || !isCountValue(v) || n < 1 || v < 1) return null;
  return r === chapterCount(reading, bookId, chapter) ? { r, n, v } : null;
}

/**
 * Where a book's reading stands: the first chapter not yet read this round (count equals the book's rounds), the verse
 * where it stopped if that chapter has a valid stopped read, and whether anything was read at all.
 * @param {ReadingRecord} reading @param {BookEntry} book
 * @returns {{ chapter: number, verse: number | null, rounds: number, started: boolean }}
 */
function readingPlace(reading, book) {
  const n = chapterTotal(book);
  if (n < 1) return { chapter: 1, verse: null, rounds: 0, started: false };
  const rounds = bookRounds(reading, book);
  let chapter = 0;
  let started = false;
  for (let c = 1; c <= n; c++) {
    const k = chapterCount(reading, book.id, c);
    if (!chapter && k === rounds) chapter = c;
    if (k >= 1 || validPartial(reading, book.id, c)) started = true;
  }
  const partial = validPartial(reading, book.id, chapter);
  return { chapter, verse: partial ? partial.v : null, rounds, started };
}

/**
 * Link to a book's reading place: /id/chapter?at=verse with a stopped verse, /id/chapter without, /id/1 for no record.
 * @param {ReadingRecord} reading @param {BookEntry} book
 * @returns {string}
 */
function readingHref(reading, book) {
  const { chapter, verse } = readingPlace(reading, book);
  return verse == null ? `/${book.id}/${chapter}` : `/${book.id}/${chapter}?at=${verse}`;
}

/**
 * Add one read of a chapter to this device's counts (padding a short array with 0) and drop the chapter's stopped read,
 * and the book's partial object when it is left empty. Mutates `reading`.
 * @param {ReadingRecord} reading @param {string} deviceId @param {string} bookId @param {number} chapter 1-based
 * @returns {void}
 */
function addChapterRead(reading, deviceId, bookId, chapter) {
  const dev = ownChild(ownChild(reading, "counts"), deviceId);
  /** @type {any} */
  let arr = ownValue(dev, bookId);
  if (!Array.isArray(arr)) {
    arr = [];
    Object.defineProperty(dev, bookId, { value: arr, writable: true, enumerable: true, configurable: true });
  }
  while (arr.length < chapter) arr.push(0);
  arr[chapter - 1] = (isCountValue(arr[chapter - 1]) ? arr[chapter - 1] : 0) + 1;
  const partial = ownValue(reading, "partial");
  /** @type {any} */
  const book = ownValue(partial, bookId);
  if (book != null && typeof book === "object") {
    delete book[String(chapter)];
    if (Object.keys(book).length === 0) delete /** @type {any} */ (partial)[bookId];
  }
}

/**
 * Record a stopped read: n verses seen in order, stopped at verse v; r is the chapter's count now. Mutates `reading`.
 * @param {ReadingRecord} reading @param {string} bookId @param {number} chapter @param {number} n @param {number} v
 * @returns {void}
 */
function setPartial(reading, bookId, chapter, n, v) {
  const book = ownChild(ownChild(reading, "partial"), bookId);
  Object.defineProperty(book, String(chapter), {
    value: { r: chapterCount(reading, bookId, chapter), n, v },
    writable: true, enumerable: true, configurable: true,
  });
}
// ── END READING_CALC ──

// ── Window facade ──
// Later tasks add the tracker and the celebration to this same object.
window.readingProgress = { chapterCount, bookRounds, readThroughs, readingPlace, readingHref, addChapterRead, setPartial };

export { chapterCount, bookRounds, readThroughs, readingPlace, readingHref, addChapterRead, setPartial };
