// @ts-check
"use strict";

// Reading progress: how many times each chapter, each book and the whole Bible were read, where a book's reading
// stopped, and the link back to it (ADR-069 §3-§4, 설계 reading-progress §2, §4).
// The calculation and timing blocks below have no DOM and no imports, so unit tests run them in node:vm. The chapter
// tracker after them measures the verse elements on screen (설계 §5). Its one import is the notice dialog of the
// read-through congratulation (bookmark-modals.js, which does not import this module back); the rest it uses is on
// window.
// 읽기 기록은 동기화 문서의 `reading` 칸이다. 장마다 읽은 횟수는 기기별 배열로 두고 장 화면의 합이 장의 횟수다.
// 장을 셀 때마다 센 시각(UTC 초)과 걸린 시간(초)을 한 건씩 남긴다(ADR-069 §2). 새 건은 장 횟수와 같은 저장으로 `log`에 먼저 들어가고,
// 곧 사용자 자료 DB(window.readingLog)로 옮겨져 `log`에서 빠진다. 화면에는 아직 쓰지 않는다.

import { openNoticeModal } from "./bookmark-modals.js";
import { verseInstanceKeys } from "./verse-spec.js";
import { judgeOffice, officeDayOf } from "./office-log.js";
import { roundsToFinish, withRoundDone } from "./reading-rounds.js";

/** @typedef {import("../types.js").BookEntry} BookEntry */
/** @typedef {import("../types.js").ReadingRecord} ReadingRecord */
/** @typedef {import("../types.js").ReadingPartial} ReadingPartial */
/** @typedef {import("../types.js").ReadingPosition} ReadingPosition */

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

// ── 절 단위의 기록(ADR-078 §1, §3, 설계 verse-reading-progress §4, §6) ──
// 읽기 단위는 장 데이터의 `verses` 원소 하나이고 번호는 배열 안의 0부터 센 차례다. `verses[기기][책][장] = [n, c, 시작, 끝, k, …]`는
// 그 기기에서 그 단위를 c + k번 읽었다는 뜻이다(n은 장의 단위 수, c는 적을 때 그 기기의 장 횟수). 그 기기의 그 단위의 횟수는
// 그 기기의 장 횟수와 c + k 가운데 큰 값이다. store-v2.js `_unitEntry`가 같은 형식을 읽는다. 두 곳을 함께 고친다.

/** Bounds of a well-formed `verses` value: no chapter has more units than this, no count is larger. */
const UNIT_MAX_N = 4096;
const UNIT_MAX_COUNT = 1 << 20;

/**
 * A `verses` value read as it would be from a damaged file: null unless it is [n, c, start, end, k, …] with 1 ≤ n ≤ 4096,
 * 0 ≤ c, ranges in order, not overlapping, inside 0..n-1 and 1 ≤ k. Counts above 2^20 are malformed too.
 * @param {unknown} x
 * @returns {{ n: number, c: number, ranges: Array<[number, number, number]> } | null}
 */
function parseUnitEntry(x) {
  if (!Array.isArray(x) || x.length < 5 || (x.length - 2) % 3 !== 0) return null;
  const n = x[0], c = x[1];
  if (!Number.isSafeInteger(n) || n < 1 || n > UNIT_MAX_N || !isCountValue(c) || c > UNIT_MAX_COUNT) return null;
  /** @type {Array<[number, number, number]>} */
  const ranges = [];
  let prevEnd = -1;
  for (let i = 2; i < x.length; i += 3) {
    const s = x[i], e = x[i + 1], k = x[i + 2];
    if (!isCountValue(s) || !isCountValue(e) || !Number.isSafeInteger(k) || k < 1 || k > UNIT_MAX_COUNT) return null;
    if (s <= prevEnd || e < s || e >= n) return null;
    ranges.push([s, e, k]);
    prevEnd = e;
  }
  return { n, c, ranges };
}

/** Unit counts learned from chapter data this run (the chapter screen gives them, rememberUnitCount). */
/** @type {Map<string, number>} */
const knownUnitCounts = new Map();

/**
 * Remember a chapter's unit count, its data's `verses` length, for the places that count without opening the chapter.
 * @param {string} bookId @param {number} chapter @param {number} n
 * @returns {void}
 */
function rememberUnitCount(bookId, chapter, n) {
  if (Number.isSafeInteger(n) && n >= 1 && n <= UNIT_MAX_N) knownUnitCounts.set(`${bookId}-${chapter}`, n);
}

/** @param {ReadingRecord} reading @returns {string[]} every device key of `counts` and `verses`, without "__proto__" */
function readingDevices(reading) {
  const keys = new Set();
  for (const field of ["counts", "verses"]) {
    const map = ownValue(reading, field);
    if (map != null && typeof map === "object" && !Array.isArray(map)) for (const k of Object.keys(map)) keys.add(k);
  }
  keys.delete("__proto__");
  return [...keys];
}

/** @param {ReadingRecord} reading @param {string} dev @param {string} bookId @param {number} chapter @returns {number} */
function deviceChapterCount(reading, dev, bookId, chapter) {
  const arr = ownValue(ownValue(ownValue(reading, "counts"), dev), bookId);
  return Array.isArray(arr) && isCountValue(arr[chapter - 1]) ? arr[chapter - 1] : 0;
}

/** @param {ReadingRecord} reading @param {string} dev @param {string} bookId @param {number} chapter */
function deviceUnitEntry(reading, dev, bookId, chapter) {
  return parseUnitEntry(ownValue(ownValue(ownValue(ownValue(reading, "verses"), dev), bookId), String(chapter)));
}

/**
 * The unit count to count a chapter with when the caller does not give it: the chapter's data's, when it was opened this
 * run; else the n its well-formed `verses` values carry, when they all agree; else 0, which counts the chapter by its
 * counts alone (no value, or values written against different data — 설계 §6).
 * @param {ReadingRecord} reading @param {string} bookId @param {number} chapter
 * @returns {number}
 */
function resolveUnitCount(reading, bookId, chapter) {
  const known = knownUnitCounts.get(`${bookId}-${chapter}`);
  if (known) return known;
  let n = 0;
  for (const dev of readingDevices(reading)) {
    const entry = deviceUnitEntry(reading, dev, bookId, chapter);
    if (!entry) continue;
    if (n && entry.n !== n) return 0;
    n = entry.n;
  }
  return n;
}

/**
 * Each unit's count over all devices without the stopped read: per device the larger of its chapter count and c + k
 * (a value whose n is not `n` adds nothing over the chapter count).
 * @param {ReadingRecord} reading @param {string} bookId @param {number} chapter @param {number} n
 * @returns {number[]}
 */
function unitBaseCounts(reading, bookId, chapter, n) {
  const out = new Array(n).fill(0);
  for (const dev of readingDevices(reading)) {
    const count = deviceChapterCount(reading, dev, bookId, chapter);
    const entry = deviceUnitEntry(reading, dev, bookId, chapter);
    if (!entry || entry.n !== n) {
      if (count) for (let i = 0; i < n; i++) out[i] += count;
      continue;
    }
    const base = Math.max(count, entry.c);
    let i = 0;
    for (const [s, e, k] of entry.ranges) {
      for (; i < s; i++) out[i] += base;
      const t = Math.max(count, entry.c + k);
      for (; i <= e; i++) out[i] += t;
    }
    for (; i < n; i++) out[i] += base;
  }
  return out;
}

/**
 * The round a chapter's stopped read belongs to: the times the chapter was read without that read — the smallest unit
 * count, or the sum of the counts when its units are unknown (n 0).
 * @param {ReadingRecord} reading @param {string} bookId @param {number} chapter @param {number} n
 * @returns {number}
 */
function roundOf(reading, bookId, chapter, n) {
  if (n >= 1) return Math.min(...unitBaseCounts(reading, bookId, chapter, n));
  let total = 0;
  for (const dev of readingDevices(reading)) total += deviceChapterCount(reading, dev, bookId, chapter);
  return total;
}

/**
 * How many times each unit of a chapter was read (ADR-078 §3): over all devices the larger of the device's chapter count
 * and its c + k, plus 1 where this round's stopped read covers the unit from the chapter's start (u). `n` is the
 * chapter's unit count in today's data. The reading grid asks this (ADR-102 §3).
 * @param {ReadingRecord} reading @param {string} bookId @param {number} chapter @param {number} n
 * @returns {number[]} length n; [] for an n that is not a positive count
 */
function unitReadCounts(reading, bookId, chapter, n) {
  if (!Number.isSafeInteger(n) || n < 1 || n > UNIT_MAX_N) return [];
  const out = unitBaseCounts(reading, bookId, chapter, n);
  const p = validPartial(reading, bookId, chapter, n);
  if (p && p.u !== undefined && p.u < n) for (let i = 0; i < p.u; i++) out[i] += 1;
  return out;
}

/**
 * Times a chapter was read whole: the smallest unit count (unitReadCounts). Without `n` the unit count is resolved
 * (resolveUnitCount); a chapter whose units are unknown counts the sum of the counts over all devices.
 * Same sum as `_chapterTotal` in js/sync/store-v2.js for a chapter without `verses`; that copy stays on counts alone
 * (its use, dropping a stopped read, must match old builds).
 * @param {ReadingRecord} reading @param {string} bookId @param {number} chapter 1-based @param {number} [n]
 * @returns {number}
 */
function chapterCount(reading, bookId, chapter, n) {
  const units = n === undefined ? resolveUnitCount(reading, bookId, chapter) : n;
  if (!Number.isSafeInteger(units) || units < 1 || units > UNIT_MAX_N) return roundOf(reading, bookId, chapter, 0);
  return Math.min(...unitReadCounts(reading, bookId, chapter, units));
}

/** @param {BookEntry} book @returns {number} */
function chapterTotal(book) {
  return Number.isSafeInteger(book?.chapter_count) && book.chapter_count > 0 ? book.chapter_count : 0;
}

/**
 * The book list's reading rate (ADR-099 §5): read ÷ total as a rounded whole percent, never below 1 once a chapter is read
 * and never 100 before every chapter is.
 * @param {number} read @param {number} total
 * @returns {number}
 */
function readingRate(read, total) {
  if (!(total > 0) || !(read > 0)) return 0;
  if (read >= total) return 100;
  return Math.min(99, Math.max(1, Math.round((read / total) * 100)));
}

/**
 * A book's reading for the book list's per-chapter line (ADR-099 §5): per chapter 1..chapter_count whether it was read
 * whole, how many were, and the rate. null for a book not started (no chapter read whole) and for the liturgical books
 * (a liturgical psalm read counts as the psalm's, ADR-078 §5; canticles are not measured).
 * A chapter counts read when it was read whole at least once in all the record. When the reading rounds of ADR-102 §3
 * come, "read" becomes "read in this round" here, and only here.
 * @param {ReadingRecord} reading @param {BookEntry} book
 * @returns {{ flags: boolean[], read: number, total: number, rate: number } | null}
 */
function bookProgress(reading, book) {
  if (book?.division === "liturgical") return null;
  const total = chapterTotal(book);
  if (total < 1) return null;
  /** @type {boolean[]} */
  const flags = [];
  let read = 0;
  for (let c = 1; c <= total; c++) {
    const done = chapterCount(reading, book.id, c) >= 1;
    flags.push(done);
    if (done) read++;
  }
  return read ? { flags, read, total, rate: readingRate(read, total) } : null;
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
 * A stopped read of `chapter`, if it is valid for the chapter's current round (r equals roundOf: the times the chapter
 * was read without this read). Its time spent (d, seconds) is given only when it is a count, its units read from the start
 * (u) only when it is a count from 1 (and below the unit count when that is known).
 * @param {ReadingRecord} reading @param {string} bookId @param {number} chapter @param {number} [n] the chapter's units
 * @returns {ReadingPartial | null}
 */
function validPartial(reading, bookId, chapter, n) {
  const p = /** @type {any} */ (ownValue(ownValue(ownValue(reading, "partial"), bookId), String(chapter)));
  if (p == null || typeof p !== "object") return null;
  const { r, n: seen, v, d, u } = p;
  if (!isCountValue(r) || !isCountValue(seen) || !isCountValue(v) || seen < 1 || v < 1) return null;
  const units = n === undefined ? resolveUnitCount(reading, bookId, chapter) : n;
  const known = Number.isSafeInteger(units) && units >= 1 && units <= UNIT_MAX_N;
  if (r !== roundOf(reading, bookId, chapter, known ? units : 0)) return null;
  /** @type {ReadingPartial} */
  const out = { r, n: seen, v };
  if (isCountValue(d)) out.d = d;
  if (isCountValue(u) && u >= 1 && (!known || u < units)) out.u = u;
  return out;
}

/**
 * Seconds already spent on the chapter's stopped read of this round; 0 with no such read or no time on it.
 * @param {ReadingRecord} reading @param {string} bookId @param {number} chapter
 * @returns {number}
 */
function partialSeconds(reading, bookId, chapter) {
  return validPartial(reading, bookId, chapter)?.d ?? 0;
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
  // One pass over the chapters' counts (the same minimum as bookRounds): the book list asks this for every book.
  const counts = [];
  for (let c = 1; c <= n; c++) counts.push(chapterCount(reading, book.id, c));
  const rounds = Math.min(...counts);
  let chapter = 0;
  let started = false;
  for (let c = 1; c <= n; c++) {
    const k = counts[c - 1];
    if (!chapter && k === rounds) chapter = c;
    if (!started && (k >= 1 || validPartial(reading, book.id, c) || hasUnitEntry(reading, book.id, c))) started = true;
  }
  const partial = validPartial(reading, book.id, chapter);
  return { chapter, verse: partial ? partial.v : null, rounds, started };
}

/**
 * Whether any device has a well-formed `verses` value for the chapter: units of it were read beyond the chapter count, so
 * reading of the book has started (a chapter read only in its middle has no count and no stopped read).
 * @param {ReadingRecord} reading @param {string} bookId @param {number} chapter
 * @returns {boolean}
 */
function hasUnitEntry(reading, bookId, chapter) {
  return readingDevices(reading).some((dev) => deviceUnitEntry(reading, dev, bookId, chapter) !== null);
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
 * Where a book in the book list links: its reading place, except a book with no record that is the last-read book,
 * which links where 이어읽기 does when that place is in the book.
 * 이 기능 전부터 쓰던 사용자는 읽기 기록이 없어, 읽던 책을 1장으로 보내면 그 장을 열 때 이어읽기의 자리도 1장으로 바뀐다
 * (ADR-069 §4, 사용자 결정 2026-12-04). 그 책에 장의 횟수나 멈춘 기록이 생기면 읽던 위치를 따른다.
 * @param {ReadingRecord} reading @param {BookEntry} book @param {ReadingPosition | null} lastRead
 * @returns {string}
 */
function bookListHref(reading, book, lastRead) {
  if (lastRead && lastRead.bookId === book.id && !readingPlace(reading, book).started) {
    const { chapter } = lastRead;
    const inBook = chapter === "prologue"
      ? Boolean(book.has_prologue)
      : Number.isSafeInteger(chapter) && chapter >= 1 && chapter <= chapterTotal(book);
    if (inBook) return `/${book.id}/${chapter}?resume=1`;
  }
  return readingHref(reading, book);
}

/**
 * This device's counts array for a book, created (and padded with 0 up to `chapter`) when missing.
 * @param {ReadingRecord} reading @param {string} deviceId @param {string} bookId @param {number} chapter
 * @returns {number[]}
 */
function ownCountsArray(reading, deviceId, bookId, chapter) {
  const dev = ownChild(ownChild(reading, "counts"), deviceId);
  /** @type {any} */
  let arr = ownValue(dev, bookId);
  if (!Array.isArray(arr)) {
    arr = [];
    Object.defineProperty(dev, bookId, { value: arr, writable: true, enumerable: true, configurable: true });
  }
  while (arr.length < chapter) arr.push(0);
  if (!isCountValue(arr[chapter - 1])) arr[chapter - 1] = 0;
  return arr;
}

/**
 * This device's extra reads of a chapter's units over its chapter count `count`, one per unit: the device's value moved
 * onto `count` (c + k - count, at least 0). A value that is malformed or for another n gives none (설계 §6: a device whose
 * chapter count is above c had counted the chapter in an old build; what goes is the chapter's partly read record).
 * @param {ReadingRecord} reading @param {string} deviceId @param {string} bookId @param {number} chapter
 * @param {number} n @param {number} count
 * @returns {number[]}
 */
function ownExtraReads(reading, deviceId, bookId, chapter, n, count) {
  const k = new Array(n).fill(0);
  const entry = deviceUnitEntry(reading, deviceId, bookId, chapter);
  if (!entry || entry.n !== n) return k;
  for (const [s, e, add] of entry.ranges) for (let i = s; i <= e; i++) k[i] = Math.max(0, entry.c + add - count);
  return k;
}

/**
 * Write this device's value for a chapter: [n, count, ranges of equal k > 0 …], or remove it (and the book's and the
 * device's object left empty) when no unit has an extra read.
 * @param {ReadingRecord} reading @param {string} deviceId @param {string} bookId @param {number} chapter
 * @param {number} count @param {number[]} k
 * @returns {void}
 */
function writeOwnEntry(reading, deviceId, bookId, chapter, count, k) {
  /** @type {number[]} */
  const entry = [k.length, count];
  for (let i = 0; i < k.length;) {
    if (!k[i]) { i++; continue; }
    let j = i;
    while (j + 1 < k.length && k[j + 1] === k[i]) j++;
    entry.push(i, j, k[i]);
    i = j + 1;
  }
  const key = String(chapter);
  if (entry.length > 2) {
    const book = ownChild(ownChild(ownChild(reading, "verses"), deviceId), bookId);
    Object.defineProperty(book, key, { value: entry, writable: true, enumerable: true, configurable: true });
    return;
  }
  const verses = /** @type {any} */ (ownValue(reading, "verses"));
  const dev = ownValue(verses, deviceId);
  const book = /** @type {any} */ (ownValue(dev, bookId));
  if (book == null || typeof book !== "object" || !Object.hasOwn(book, key)) return;
  delete book[key];
  if (!Object.keys(book).length) delete /** @type {any} */ (dev)[bookId];
  if (!Object.keys(/** @type {any} */ (dev)).length) delete verses[deviceId];
  if (!Object.keys(verses).length) delete /** @type {any} */ (reading).verses;
}

/** Drop a chapter's stopped read, and the book's partial object when it is left empty. @param {ReadingRecord} reading @param {string} bookId @param {number} chapter */
function dropPartial(reading, bookId, chapter) {
  const partial = ownValue(reading, "partial");
  /** @type {any} */
  const book = ownValue(partial, bookId);
  if (book != null && typeof book === "object") {
    delete book[String(chapter)];
    if (Object.keys(book).length === 0) delete /** @type {any} */ (partial)[bookId];
  }
}

/**
 * Add one read of a chapter to this device's counts (padding a short array with 0) and drop the chapter's stopped read,
 * and the book's partial object when it is left empty. This device's `verses` value of the chapter keeps its units'
 * extra reads over the raised count (its c goes up with the count). Mutates `reading`.
 * @param {ReadingRecord} reading @param {string} deviceId @param {string} bookId @param {number} chapter 1-based
 * @returns {void}
 */
function addChapterRead(reading, deviceId, bookId, chapter) {
  const arr = ownCountsArray(reading, deviceId, bookId, chapter);
  const entry = deviceUnitEntry(reading, deviceId, bookId, chapter);
  const k = entry ? ownExtraReads(reading, deviceId, bookId, chapter, entry.n, arr[chapter - 1]) : null;
  arr[chapter - 1] += 1;
  if (k) writeOwnEntry(reading, deviceId, bookId, chapter, arr[chapter - 1], k);
  else if (ownValue(ownValue(ownValue(reading, "verses"), deviceId), bookId) != null) {
    writeOwnEntry(reading, deviceId, bookId, chapter, arr[chapter - 1], []);   // a malformed value goes
  }
  dropPartial(reading, bookId, chapter);
}

/**
 * Add one read to each of `units` (unit numbers of a chapter of `n` units) on this device (ADR-078 §3). When every unit
 * then has an extra read, the device's chapter count goes up and one extra read comes off every unit (올림), the
 * chapter's stopped read going as with addChapterRead. Mutates `reading`.
 * @param {ReadingRecord} reading @param {string} deviceId @param {string} bookId @param {number} chapter
 * @param {number} n @param {ReadonlyArray<number>} units
 * @returns {number} how many times the chapter count went up (0 or more)
 */
function addUnitReads(reading, deviceId, bookId, chapter, n, units) {
  if (!Number.isSafeInteger(n) || n < 1 || n > UNIT_MAX_N) return 0;
  const picked = [...new Set(units)].filter((u) => Number.isSafeInteger(u) && u >= 0 && u < n);
  if (!picked.length) return 0;
  const arr = ownCountsArray(reading, deviceId, bookId, chapter);
  const k = ownExtraReads(reading, deviceId, bookId, chapter, n, arr[chapter - 1]);
  for (const u of picked) k[u] += 1;
  const raised = Math.min(...k);
  if (raised > 0) {
    for (let i = 0; i < n; i++) k[i] -= raised;
    arr[chapter - 1] += raised;
    dropPartial(reading, bookId, chapter);
  }
  writeOwnEntry(reading, deviceId, bookId, chapter, arr[chapter - 1], k);
  return raised;
}

/**
 * Take one extra read off each of `units` on this device (never below none), for reads a count of the same chapter
 * already holds. Mutates `reading`.
 * @param {ReadingRecord} reading @param {string} deviceId @param {string} bookId @param {number} chapter
 * @param {number} n @param {ReadonlyArray<number>} units
 * @returns {void}
 */
function removeUnitReads(reading, deviceId, bookId, chapter, n, units) {
  const entry = deviceUnitEntry(reading, deviceId, bookId, chapter);
  if (!entry || entry.n !== n || !units.length) return;
  const count = deviceChapterCount(reading, deviceId, bookId, chapter);
  const k = ownExtraReads(reading, deviceId, bookId, chapter, n, count);
  for (const u of new Set(units)) if (Number.isSafeInteger(u) && u >= 0 && u < n && k[u] > 0) k[u] -= 1;
  writeOwnEntry(reading, deviceId, bookId, chapter, count, k);
}

/**
 * Whether the stopped read (units 0..u-1 read from the chapter's start) with this device's extra reads and `extra` would
 * cover every unit of the chapter: then those first units go to this device's extra reads too, so the chapter count goes
 * up and old builds see the chapter read (설계 §6 「올림」).
 * @param {ReadingRecord} reading @param {string} deviceId @param {string} bookId @param {number} chapter
 * @param {number} n @param {number} u @param {ReadonlyArray<number>} extra
 * @returns {boolean}
 */
function partialCompletes(reading, deviceId, bookId, chapter, n, u, extra) {
  if (!Number.isSafeInteger(n) || n < 1 || n > UNIT_MAX_N || !(u >= 1)) return false;
  const k = ownExtraReads(reading, deviceId, bookId, chapter, n, deviceChapterCount(reading, deviceId, bookId, chapter));
  for (const i of extra) if (i >= 0 && i < n) k[i] += 1;
  return k.every((x, i) => x >= 1 || i < u);
}

/**
 * Unit numbers as the read log writes them (설계 §7): ascending runs, "0-11,15". Duplicates and anything that is not a
 * non-negative integer are left out.
 * @param {ReadonlyArray<number>} units
 * @returns {string}
 */
function formatUnitRanges(units) {
  const sorted = [...new Set(units)].filter((u) => isCountValue(u)).sort((a, b) => a - b);
  /** @type {string[]} */
  const parts = [];
  for (let i = 0; i < sorted.length;) {
    let j = i;
    while (j + 1 < sorted.length && sorted[j + 1] === sorted[j] + 1) j++;
    parts.push(i === j ? String(sorted[i]) : `${sorted[i]}-${sorted[j]}`);
    i = j + 1;
  }
  return parts.join(",");
}

/**
 * Record a stopped read: n verse elements seen in order, stopped at verse v, u units read from the chapter's start (left
 * out when not a count from 1); r is the chapter's round now (roundOf, with `units` the chapter's unit count when known).
 * `d` is the seconds spent on the chapter so far (ADR-069 §2); left out when it is not a count. Mutates `reading`.
 * @param {ReadingRecord} reading @param {string} bookId @param {number} chapter @param {number} n @param {number} v
 * @param {number} [d] @param {number} [u] @param {number} [units]
 * @returns {void}
 */
function setPartial(reading, bookId, chapter, n, v, d, u, units) {
  const book = ownChild(ownChild(reading, "partial"), bookId);
  const known = Number.isSafeInteger(units) && /** @type {number} */ (units) >= 1 && /** @type {number} */ (units) <= UNIT_MAX_N;
  const r = roundOf(reading, bookId, chapter, known ? /** @type {number} */ (units) : resolveUnitCount(reading, bookId, chapter));
  /** @type {ReadingPartial} */
  const value = { r, n, v };
  if (isCountValue(d)) value.d = d;
  if (isCountValue(u) && u >= 1) value.u = u;
  Object.defineProperty(book, String(chapter), { value, writable: true, enumerable: true, configurable: true });
}

/** A screen's date as the read log's eighth value writes it (ADR-103 설계 §4). */
const LOG_DATE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

/**
 * Add one entry to the read log (ADR-078 §4): [t, bookId, chapter, d, place, units, n] — read at `t` (UTC seconds) for
 * `d` seconds, at `place` (0 the chapter screen, 1 audio, 2-6 the lectionary's tabs, 7 the liturgical psalter's chapter
 * screen), the units newly read as formatUnitRanges writes them, of a chapter of `n` units. An entry of a lectionary tab
 * (place 2-6) gets the screen's date ("YYYY-MM-DD") as its eighth value (ADR-103 설계 §4); a date that is not one, or of
 * another place, is left out. Without units or n it is the old entry of a counted chapter, [t, bookId, chapter, d] and 1
 * after it by audio (ADR-069 §2). A time that is not a count adds nothing; a duration that is not a positive number is 0.
 * 시각은 기기 시계를 그대로 믿는다. 시간대는 적지 않고, 보일 때 보는 기기의 시간대로 바꾼다(사용자 결정 2026-12-05).
 * Mutates `reading`.
 * @param {ReadingRecord} reading @param {string} bookId @param {number} chapter @param {number} t @param {number} d
 * @param {number} place @param {string} [units] @param {number} [n] @param {string} [date]
 * @returns {import("../types.js").ReadingLogEntry | null}  the entry added, or null when nothing was added
 */
function addReadLog(reading, bookId, chapter, t, d, place, units, n, date) {
  if (!isCountValue(t)) return null;
  /** @type {any} */
  let log = ownValue(reading, "log");
  if (!Array.isArray(log)) {
    log = [];
    Object.defineProperty(reading, "log", { value: log, writable: true, enumerable: true, configurable: true });
  }
  const sec = Number.isFinite(d) && d > 0 ? Math.round(d) : 0;
  const where = isCountValue(place) ? place : 0;
  /** @type {import("../types.js").ReadingLogEntry} */
  const entry = typeof units === "string" && units !== "" && Number.isSafeInteger(n) && /** @type {number} */ (n) >= 1
    ? [t, bookId, chapter, sec, where, units, /** @type {number} */ (n)]
    : where === 1 ? [t, bookId, chapter, sec, 1] : [t, bookId, chapter, sec];
  if (entry.length === 7 && where >= 2 && where <= 6 && typeof date === "string" && LOG_DATE.test(date)) entry.push(date);
  log.push(entry);
  return entry;
}

/**
 * A copy holding only what a book's reading place depends on: the counts and each stopped read's r, n, v. The book
 * list compares it to tell whether its links changed, so a record that differs only in times (the read log, a stopped
 * read's seconds) does not redraw the list. `counts` is shared with `reading`, not copied.
 * @param {ReadingRecord} reading
 * @returns {ReadingRecord}
 */
function placeRecord(reading) {
  /** @type {ReadingRecord} */
  const out = {};
  const counts = ownValue(reading, "counts");
  if (counts != null && typeof counts === "object" && !Array.isArray(counts)) out.counts = /** @type {any} */ (counts);
  // The units read on each device decide whether a chapter was read whole (ADR-078 §3)
  const verses = ownValue(reading, "verses");
  if (verses != null && typeof verses === "object" && !Array.isArray(verses)) out.verses = /** @type {any} */ (verses);
  const partial = ownValue(reading, "partial");
  if (partial == null || typeof partial !== "object") return out;
  /** @type {Record<string, Record<string, ReadingPartial>>} */
  const books = {};
  for (const bookId of Object.keys(partial)) {
    const chapters = ownValue(partial, bookId);
    if (bookId === "__proto__" || chapters == null || typeof chapters !== "object") continue;
    /** @type {Record<string, ReadingPartial>} */
    const kept = {};
    for (const key of Object.keys(chapters)) {
      const p = /** @type {any} */ (ownValue(chapters, key));
      if (key !== "__proto__" && p != null && typeof p === "object") kept[key] = { r: p.r, n: p.n, v: p.v, u: p.u };
    }
    if (Object.keys(kept).length) books[bookId] = kept;
  }
  if (Object.keys(books).length) out.partial = books;
  return out;
}
// 축하 창 본문의 둘째 문장(ADR-069 §3, 사용자 결정 2026-12-05). 장과 절의 수, 인용은 공동번역 본문 그대로다
// (시편 119편 176절, 117편 2절, 오바디야 1장, 창세 1:1 "한처음에", 묵시 22:20 "아멘. 오소서, 주 예수여!"). 외경 일곱 권은
// 성서 목록의 어느 책 차례에서나 토비트가 처음이고 바룩이 끝이다.
const CHEER_LINES = [
  "낳고, 낳고, 또 낳고… 족보의 이름도 빠짐없이 읽으셨군요. 📜",
  "민수기의 인구 조사도 끝까지 함께 세셨네요. 🧮",
  "성막의 치수도, 성전의 치수도 꼼꼼히 재 보셨군요. 📏",
  "시편 119편, 176절도 끝까지 읽으셨네요. 👏",
  "두 절뿐인 시편 117편도 잊지 않으셨군요. 🎶",
  "오바디야처럼 한 장뿐인 책도 지나치지 않으셨네요. 🔍",
  "욥의 친구들 이야기도 끝까지 들어 주셨군요. 👂",
  "토비트부터 바룩까지, 외경 일곱 권도 빠뜨리지 않으셨네요. 📚",
  "“한처음에”부터 “아멘. 오소서, 주 예수여!”까지 다 오셨습니다. 🙌",
];
// 두 번째 완독부터 함께 고르는 문장
const CHEER_AGAIN_LINES = [
  "다시 읽으니 새로운 구절이 보이셨나요? 👀",
  "이쯤 되면 족보도 외우시겠어요. 😄",
];

/**
 * Second sentences the nth read-through's congratulation picks from: the again-lines join from the second time.
 * Always a fresh array, so a caller cannot change the lists.
 * @param {number} n
 * @returns {string[]}
 */
function cheerLines(n) {
  return n <= 1 ? [...CHEER_LINES] : [...CHEER_LINES, ...CHEER_AGAIN_LINES];
}

/**
 * Congratulation text for the nth read-through (ADR-069 §3): the fixed first sentence, a line break, and one of
 * `cheerLines(n)` chosen by `pick`.
 * @param {number} n
 * @param {number} pick a number in [0, 1) (`Math.random()` in the app); anything else picks the first line
 * @returns {string}
 */
function cheerMessage(n, pick) {
  const fact = n <= 1 ? "성서 73권, 1,328장을 모두 읽으셨습니다." : `성서 73권, 1,328장을 모두 ${n}번 읽으셨습니다.`;
  const lines = cheerLines(n);
  const i = pick >= 0 && pick < 1 ? Math.floor(pick * lines.length) : 0;
  return `${fact}\n${lines[i]}`;
}

// ── END READING_CALC ──

// ── BEGIN READING_TIMING ──
// The chapter tracker's rules over measurements only (rects, elapsed time, text), so unit tests run them in node:vm.
// 읽었는지 재는 규칙(ADR-078 §2, 설계 verse-reading-progress §5): 줄마다 필요한 몫은 그 줄의 한글 음절 수다. 1초마다 흐른 시간 ×
// 33음절을 그 순간 보이는 줄 가운데 아직 다 읽지 않은 줄에 문서의 차례대로 위에서부터 나눠 준다. 남은 것은 버린다. 방문의 앱
// 화면이 보인 시간이 3초가 되기 전에는 아무것도 기록하지 않는다. 기준 속도는 평균 묵독 속도(약 11음절/초)의 세 배다(사용자 결정
// 2026-12-11). 처음에는 모든 줄이 10초씩 보여야 했다(ADR-069 §1).

/** Syllables read per second: three times the average silent reading speed (사용자 결정 2026-12-11). */
const READ_RATE = 33;
/** The time a visit lasts before anything is recorded (ADR-078 §2). */
const VISIT_MIN_MS = 3000;
/** The most one measurement adds: a device that slept between ticks does not add the time it slept. */
const MAX_TICK_MS = 2000;

/**
 * Whether an element counts as seen: at least half of its height is inside the visible region, or it covers at least
 * half of that region (a verse taller than the screen). Nothing is seen in an empty region or of an empty box.
 * @param {number} top @param {number} bottom  the element's box, viewport px
 * @param {number} viewTop @param {number} viewBottom  the visible region: under the top bar, above the bottom UI
 * @returns {boolean}
 */
function isSeen(top, bottom, viewTop, viewBottom) {
  const height = bottom - top;
  const viewHeight = viewBottom - viewTop;
  if (!(height > 0) || !(viewHeight > 0)) return false;
  const shown = Math.min(bottom, viewBottom) - Math.max(top, viewTop);
  if (!(shown > 0)) return false;
  return shown * 2 >= height || shown * 2 >= viewHeight;
}

/**
 * The time one measurement adds: the time since the last one, at most MAX_TICK_MS; 0 for a negative or non-numeric time.
 * @param {number} elapsedMs
 * @returns {number}
 */
function tickTime(elapsedMs) {
  return elapsedMs > 0 ? Math.min(elapsedMs, MAX_TICK_MS) : 0;
}

/**
 * Whole seconds in a time of milliseconds, rounded down; 0 for a negative or non-numeric time.
 * @param {number} ms
 * @returns {number}
 */
function wholeSeconds(ms) {
  return ms > 0 ? Math.floor(ms / 1000) : 0;
}

/**
 * The share a line needs (ADR-078 §2): its Hangul syllables, 1 for a line with none.
 * @param {string} text
 * @returns {number}
 */
function lineNeed(text) {
  const m = String(text ?? "").match(/[가-힣]/g);
  return m ? m.length : 1;
}

/**
 * Give one measurement's reading to the lines seen: tickTime(elapsedMs) × READ_RATE syllables, to the seen lines not yet
 * read in document order, each up to its need; what is left over goes. Shares are kept in syllable-milliseconds
 * (`need` × 1000) so the sums stay whole numbers. Mutates `filled`.
 * @param {number[]} filled  syllable-ms read so far, per line
 * @param {ReadonlyArray<number>} needs  syllables per line (lineNeed)
 * @param {ReadonlyArray<boolean>} seen  per line, this measurement
 * @param {number} elapsedMs
 * @returns {void}
 */
function allotReading(filled, needs, seen, elapsedMs) {
  let budget = Math.floor(tickTime(elapsedMs) * READ_RATE);
  for (let i = 0; i < filled.length && budget > 0; i++) {
    if (!seen[i]) continue;
    const take = Math.min(needs[i] * 1000 - filled[i], budget);
    if (take <= 0) continue;
    filled[i] += take;
    budget -= take;
  }
}

/**
 * Per line, whether it was read: its share reached its need.
 * @param {ReadonlyArray<number>} filled @param {ReadonlyArray<number>} needs
 * @returns {boolean[]}
 */
function linesRead(filled, needs) {
  return filled.map((f, i) => f >= needs[i] * 1000);
}

/**
 * Starting shares when a stopped read had seen the first `n` lines: those are read. The last line is always left to
 * measure, so a record longer than the chapter now is (data changed) never counts the chapter before anything is read in
 * this visit.
 * @param {ReadonlyArray<number>} needs @param {number} n
 * @returns {number[]}
 */
function initialFilled(needs, n) {
  const done = Math.max(0, Math.min(n, needs.length - 1));
  return needs.map((need, i) => (i < done ? need * 1000 : 0));
}

/**
 * How many items from the start are each true, without a gap.
 * @param {ReadonlyArray<boolean>} flags
 * @returns {number}
 */
function leadingCount(flags) {
  let n = 0;
  while (n < flags.length && flags[n]) n++;
  return n;
}

/**
 * Per unit of a chapter of `n` units, whether it was read: it has lines and every one of them was read (ADR-078 §1: a
 * unit is read when all its lines are). Lines whose unit is not one of the chapter's (-1, out of range) belong to none.
 * @param {ReadonlyArray<boolean>} read  per line @param {ReadonlyArray<number>} unitOf  per line @param {number} n
 * @returns {boolean[]}
 */
function unitsRead(read, unitOf, n) {
  const lines = new Array(n).fill(0);
  const done = new Array(n).fill(0);
  for (let i = 0; i < read.length; i++) {
    const u = unitOf[i];
    if (!Number.isSafeInteger(u) || u < 0 || u >= n) continue;
    lines[u]++;
    if (read[i]) done[u]++;
  }
  return lines.map((count, u) => count > 0 && done[u] === count);
}

// ── END READING_TIMING ──

// ── BEGIN PASSAGE_UNITS ──
// 전례독서 화면과 전례시편의 장 화면에서 센 단위(ADR-078 §5, 설계 verse-reading-progress §8, §9). Pure functions over line
// facts (read, chapter key, unit, where it appears), so unit tests run them in node:vm.

/** The read log's place of each lectionary tab (ADR-078 §4). */
const LECTIONARY_PLACES = Object.freeze({ eucharist: 2, morning: 3, midday: 4, evening: 5, compline: 6 });
/** The read log's place of the liturgical psalter's chapter screen. */
const PSALTER_PLACE = 7;

/**
 * Units read per chapter (key "bookId:chapter"): a unit counts when, at one place it appears on the screen (`groupOf`,
 * an excerpt), every one of its lines there was read. The same verse drawn twice (two readings, the invitatory psalm and
 * the day's psalm) counts once, and reading either place is enough (설계 §8, 구현 계획 3). Lines with no key or unit
 * (prayers, rubrics, canticles) belong to none.
 * @param {ReadonlyArray<boolean>} read  per line
 * @param {ReadonlyArray<string | null>} keyOf  per line, the chapter key or null
 * @param {ReadonlyArray<number>} unitOf  per line, the unit number in that chapter
 * @param {ReadonlyArray<number>} groupOf  per line, the place it appears
 * @returns {Map<string, Set<number>>}
 */
function groupedUnitsRead(read, keyOf, unitOf, groupOf) {
  /** @type {Map<string, { key: string, unit: number, lines: number, done: number }>} */
  const parts = new Map();
  for (let i = 0; i < read.length; i++) {
    const key = keyOf[i];
    const unit = unitOf[i];
    if (typeof key !== "string" || !Number.isSafeInteger(unit) || unit < 0) continue;
    const id = `${key}|${unit}|${groupOf[i]}`;
    let part = parts.get(id);
    if (!part) parts.set(id, part = { key, unit, lines: 0, done: 0 });
    part.lines++;
    if (read[i]) part.done++;
  }
  /** @type {Map<string, Set<number>>} */
  const out = new Map();
  for (const { key, unit, lines, done } of parts.values()) {
    if (done !== lines) continue;
    let units = out.get(key);
    if (!units) out.set(key, units = new Set());
    units.add(unit);
  }
  return out;
}

/**
 * Whether a liturgical psalm's map (데이터 ADR-039 v2.2 `psalm_units`) fits: one list per liturgical unit, each a
 * non-empty ascending list of psalm units below `psalmCount`.
 * @param {unknown} units @param {number} lpsCount @param {unknown} psalmCount
 * @returns {boolean}
 */
function validPsalmMap(units, lpsCount, psalmCount) {
  if (!Array.isArray(units) || units.length !== lpsCount || !Number.isSafeInteger(psalmCount)) return false;
  const top = /** @type {number} */ (psalmCount);
  if (top < 1 || top > 4096) return false;
  return units.every((row) => Array.isArray(row) && row.length > 0
    && row.every((u, i) => Number.isSafeInteger(u) && u >= 0 && u < top && (i === 0 || u > row[i - 1])));
}

/**
 * The psalm's units read when these liturgical units were (ADR-078 §5): a psalm unit is read when every liturgical unit
 * the map gives it was read in this visit. A psalm unit no liturgical unit maps to is never read here.
 * @param {ReadonlySet<number>} lpsRead
 * @param {ReadonlyArray<ReadonlyArray<number>>} units  the map, validPsalmMap
 * @param {number} psalmCount
 * @returns {number[]}  ascending
 */
function psalmUnitsRead(lpsRead, units, psalmCount) {
  const need = new Array(psalmCount).fill(0);
  const got = new Array(psalmCount).fill(0);
  units.forEach((row, i) => {
    for (const u of row) {
      need[u]++;
      if (lpsRead.has(i)) got[u]++;
    }
  });
  /** @type {number[]} */
  const out = [];
  for (let u = 0; u < psalmCount; u++) if (need[u] > 0 && got[u] === need[u]) out.push(u);
  return out;
}

/**
 * Each chapter's share of the visit's time (key → whole seconds, rounded): the time the app was shown in the visit, split
 * by the reading (syllable-ms, allotReading) its lines got against all lines'. A visit of several chapters leaves each its
 * share, and the share of prayers and rubrics goes to none (구현 계획 5). The share is of real time, as the chapter
 * screen's entry has the visit's time.
 * @param {ReadonlyArray<number>} filled @param {ReadonlyArray<string | null>} keyOf @param {number} shownMs
 * @returns {Map<string, number>}
 */
function secondsByKey(filled, keyOf, shownMs) {
  /** @type {Map<string, number>} */
  const sums = new Map();
  let total = 0;
  for (let i = 0; i < filled.length; i++) {
    total += filled[i];
    const key = keyOf[i];
    if (typeof key === "string") sums.set(key, (sums.get(key) ?? 0) + filled[i]);
  }
  const shown = shownMs > 0 ? shownMs : 0;
  for (const [key, sum] of sums) sums.set(key, total > 0 ? Math.round((shown * sum) / total / 1000) : 0);
  return sums;
}
// ── END PASSAGE_UNITS ──

// ── BEGIN AUDIO_HEARD ──
// Heard ranges of a chapter's audio (설계 §5 「오디오」). Pure functions; the audio player stores the result under
// `bible-audio-heard`, which is not synced. A skipped part is not heard, so ranges are kept, not a single position.
const HEARD_MAX_ENTRIES = 50;
const HEARD_DURATION_TOLERANCE = 0.5; // seconds; a longer difference means the recording was replaced
const HEARD_ENOUGH = 0.9;

/**
 * Merge two range lists: sorted, overlapping or touching ranges joined.
 * @param {Array<[number, number]>} a @param {Array<[number, number]>} b
 * @returns {Array<[number, number]>}
 */
function unionRanges(a, b) {
  const all = [...a, ...b]
    .filter((r) => Array.isArray(r) && Number.isFinite(r[0]) && Number.isFinite(r[1]) && r[1] > r[0])
    .map((r) => /** @type {[number, number]} */ ([r[0], r[1]]))
    .sort((x, y) => x[0] - y[0]);
  /** @type {Array<[number, number]>} */
  const out = [];
  for (const r of all) {
    const last = out[out.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else out.push(r);
  }
  return out;
}

/**
 * Add heard ranges to a chapter's entry. A different duration (beyond 0.5 s) drops the old ranges. The key moves to
 * the end and the oldest keys beyond 50 are removed. Returns a new store.
 * @param {Record<string, { d: number; r: Array<[number, number]> }>} store
 * @param {string} key @param {number} duration @param {Array<[number, number]>} ranges
 * @returns {Record<string, { d: number; r: Array<[number, number]> }>}
 */
function recordHeard(store, key, duration, ranges) {
  const old = store[key];
  const same = old && Number.isFinite(old.d) && Math.abs(old.d - duration) <= HEARD_DURATION_TOLERANCE;
  const merged = unionRanges(same && Array.isArray(old.r) ? old.r : [], ranges);
  /** @type {Record<string, { d: number; r: Array<[number, number]> }>} */
  const next = {};
  for (const k of Object.keys(store)) if (k !== key) next[k] = store[k];
  next[key] = { d: duration, r: merged };
  const keys = Object.keys(next);
  for (const k of keys.slice(0, Math.max(0, keys.length - HEARD_MAX_ENTRIES))) delete next[k];
  return next;
}

/**
 * Whether the merged heard length is at least 90% of the duration.
 * @param {{ d: number; r: Array<[number, number]> } | undefined} entry
 * @returns {boolean}
 */
function heardEnough(entry) {
  if (!entry || !Number.isFinite(entry.d) || entry.d <= 0 || !Array.isArray(entry.r)) return false;
  let total = 0;
  for (const r of unionRanges(entry.r, [])) total += r[1] - r[0];
  return total >= entry.d * HEARD_ENOUGH;
}

/**
 * The merged heard length in whole seconds: the time a read counted by audio took (ADR-069 §2).
 * @param {{ d: number; r: Array<[number, number]> } | undefined} entry
 * @returns {number}
 */
function heardSeconds(entry) {
  if (!entry || !Array.isArray(entry.r)) return 0;
  let total = 0;
  for (const r of unionRanges(entry.r, [])) total += r[1] - r[0];
  return Math.round(total);
}
// ── END AUDIO_HEARD ──

// ── Chapter tracker (DOM) ──
// Started by routing.js after a chapter of the 73 books is drawn, stopped at the start of every route() (설계 §5).
// One 1 s interval measures; nothing runs on scroll, so reading never stutters (설계 §1).

const TICK_MS = 1000;
/** Partial saves are gathered like the reading-position scroll tracker's (routing.js startScrollTracking). */
const PARTIAL_SAVE_DELAY_MS = 500;

/**
 * @typedef {object} ChapterTracker
 * @property {string} bookId
 * @property {number} chapter
 * @property {Element[]} items  the chapter's verse elements (lines), document order
 * @property {number[]} needs  syllables each line needs (lineNeed)
 * @property {number[]} unitOf  each line's unit number, -1 for none (ADR-078 §1)
 * @property {number} units  the chapter's unit count, its data's `verses` length; 0 when the data was not given
 * @property {number[]} filled  syllable-ms each line was given in this visit (allotReading)
 * @property {boolean[]} unitsAtStart  per unit, read when the visit started: the stopped read's lines, or written by an
 *   earlier visit while the chapter stayed open (`recorded`)
 * @property {boolean[]} fromPartial  per unit, read when the visit started because the stopped read's lines are
 * @property {boolean[]} recorded  per unit, written by a visit that ended while the chapter stayed open (ADR-078 §2)
 * @property {number[]} recordedExtra  units such visits added to this device's extra reads
 * @property {number} shown  ms the app was visible in this visit; nothing is recorded before VISIT_MIN_MS
 * @property {number} added  ms of `shown` already added to the stopped read's time spent (ADR-069 §2)
 * @property {number} prefix  lines read from the start (a resumed read's count until the visit reads further)
 * @property {number} last  performance.now() of the last measurement
 * @property {boolean} counted  the chapter was counted while open; no more measuring
 * @property {boolean} ended  the visit ended (the app was hidden); the next one starts when it is shown again
 * @property {boolean} pendingSave  a partial save waits in `saveTimer`
 * @property {ReturnType<typeof setInterval> | null} interval
 * @property {ReturnType<typeof setTimeout> | null} saveTimer
 * @property {AbortController} listeners
 */

/** @type {ChapterTracker | null} */
let _tracker = null;
/** The tracker stopped last and when: a tracker started again on the same chapter soon after (a redraw) keeps what its
 * visits wrote. */
/** @type {ChapterTracker | null} */
let _stopped = null;
let _stoppedAt = 0;
/** A redraw starts the new tracker within this time of stopping the old one (the route loads the chapter in between). */
const REDRAW_MS = 5000;

/**
 * What a new tracker of a chapter starts with from the visits already written: those of the tracker stopped last when it
 * was on the same chapter with the same units and stopped less than REDRAW_MS ago, so a redraw (a synced setting redraws
 * the chapter, ADR-041 §8) does not count the same screen again; none otherwise (leaving the chapter and opening it again
 * is a new reading).
 * @param {string} bookId @param {number} chapter @param {number} units
 * @returns {{ recorded: boolean[], recordedExtra: number[] }}
 */
function carried(bookId, chapter, units) {
  const s = _stopped;
  if (s && s.bookId === bookId && s.chapter === chapter && s.units === units && performance.now() - _stoppedAt < REDRAW_MS) {
    return { recorded: [...s.recorded], recordedExtra: [...s.recordedExtra] };
  }
  return { recorded: new Array(units).fill(false), recordedExtra: [] };
}

/**
 * Start a visit (ADR-078 §2): a stopped read of this round has its first n lines read already; the rest are measured
 * from nothing, and nothing is recorded until the visit has lasted VISIT_MIN_MS.
 * @param {ChapterTracker} t
 */
function startVisit(t) {
  const stopped = t.items.length && window.syncStoreV2
    ? validPartial(window.syncStoreV2.loadReading(), t.bookId, t.chapter, t.units || undefined) : null;
  t.filled = initialFilled(t.needs, stopped ? stopped.n : 0);
  const read = linesRead(t.filled, t.needs);
  // 앱을 오가며 방문이 새로 시작되어도, 장을 열어 둔 동안 앞의 방문이 적은 단위는 다시 세지 않는다. 그 화면에 다시 10초쯤 머물면
  // 위에서부터 나눠 주는 몫으로 같은 줄이 또 다 읽혀, 한 번 읽은 단위가 앱을 오갈 때마다 늘었다(PR 전 리뷰 2026-12-24)
  t.fromPartial = unitsRead(read, t.unitOf, t.units);
  t.unitsAtStart = t.fromPartial.map((done, i) => done || Boolean(t.recorded[i]));
  t.prefix = leadingCount(read);
  t.shown = 0;
  t.added = 0;
  t.ended = false;
  t.pendingSave = false;
  t.last = performance.now();
}

/** @param {ChapterTracker} t */
function measure(t) {
  const now = performance.now();
  const elapsed = now - t.last;
  t.last = now;
  // 화면이 가려진 동안(다른 탭, 앱 전환)은 시간을 더하지 않는다(ADR-069 §1). 지난 시각만 옮겨 다시 보일 때 그 사이를 더하지 않는다
  if (document.visibilityState !== "visible" || t.ended) return;
  // 보이는 자리는 상단 바 아래부터 화면 아래 막대(탭 독, 오디오 바, 북마크 선택 바와 카운트 칩)의 위까지다. 막대에 가린 절도 보인
  // 것이 아니다(사용자 결정 2026-12-07, bars.js BOTTOM_BARS)
  const viewTop = window.appBars?.barBottom() ?? 0;
  const viewBottom = window.appBars?.bottomBarsTop() ?? window.innerHeight;
  const seen = t.items.map((el) => {
    const box = el.getBoundingClientRect();
    return isSeen(box.top, box.bottom, viewTop, viewBottom);
  });
  allotReading(t.filled, t.needs, seen, elapsed);
  t.shown += tickTime(elapsed);
  if (t.shown < VISIT_MIN_MS) return;
  const prefix = leadingCount(linesRead(t.filled, t.needs));
  if (prefix === t.items.length) {
    countVisit(t);
    return;
  }
  if (prefix > t.prefix) {
    t.prefix = prefix;
    t.pendingSave = true;
    if (t.saveTimer !== null) clearTimeout(t.saveTimer);
    t.saveTimer = setTimeout(() => flushPartial(t), PARTIAL_SAVE_DELAY_MS);
  }
}

/**
 * What saving the stopped read would write: the first `prefix` lines, stopped at the last one's verse number, with the
 * units read from the start (u), when the visit read further than the record of this round (a record that already reaches
 * further, another device's synced in meanwhile, is kept, its u raised to this visit's). Either way the visit's time not
 * yet added goes onto the record's time spent (ADR-069 §2), so with a record of this round and nothing read further only
 * the time is saved. `u` is what the stopped read covers from the start after the save (0 with none); `write` is null
 * when nothing would change.
 * 멈춘 기록이 없는 장에는 시간도 남기지 않는다. 그 방문에서 본 절은 다음에 처음부터 다시 잰다(ADR-069 §2).
 * @param {ChapterTracker} t @param {ReadingRecord} reading @param {boolean} advanced
 * @returns {{ u: number, sec: number, write: { n: number, v: number, d: number, u: number } | null }}
 */
function planPartial(t, reading, advanced) {
  const kept = validPartial(reading, t.bookId, t.chapter, t.units || undefined);
  const read = linesRead(t.filled, t.needs);
  const u = t.units ? leadingCount(unitsRead(read, t.unitOf, t.units)) : 0;
  const sec = wholeSeconds(t.shown - t.added);
  let n, v, keptU = kept?.u ?? 0;
  if (kept && (!advanced || kept.n >= t.prefix)) {
    if (sec < 1 && u <= keptU) return { u: keptU, sec: 0, write: null };
    ({ n, v } = kept);
  } else if (advanced) {
    // 「3a」처럼 나뉜 절은 그 절 번호다. 번호가 없는 요소면 읽던 절을 가리킬 수 없으므로 저장하지 않는다
    v = parseInt(t.items[t.prefix - 1]?.getAttribute("data-vref") ?? "", 10);
    if (!Number.isSafeInteger(v) || v < 1) return { u: keptU, sec: 0, write: null };
    n = t.prefix;
    keptU = 0;
  } else {
    return { u: 0, sec: 0, write: null };
  }
  const out = Math.max(u, keptU);
  return { u: out, sec, write: { n, v, d: (kept?.d ?? 0) + sec, u: out } };
}

/**
 * Save the stopped read (planPartial). Called when a save waits after the lines read from the start grew; the visit's
 * other units are written when it ends (endVisit). A refused save is tried again at the next save or the visit's end.
 * @param {ChapterTracker} t
 */
function flushPartial(t) {
  if (t.saveTimer !== null) clearTimeout(t.saveTimer);
  t.saveTimer = null;
  const advanced = t.pendingSave;
  t.pendingSave = false;
  const store = window.syncStoreV2;
  // A counted visit has nothing left to save. Before the visit has lasted VISIT_MIN_MS nothing is recorded, its time
  // included (ADR-078 §2); the prefix cannot have advanced by then (measure).
  if (!store || t.counted || t.ended || t.shown < VISIT_MIN_MS) return;
  const reading = store.loadReading();
  const { sec, write } = planPartial(t, reading, advanced);
  if (!write) return;
  setPartial(reading, t.bookId, t.chapter, write.n, write.v, write.d, write.u, t.units);
  // 저장이 거절되어도(기기 저장 공간이 가득 참) 알리지 않는다. 마지막에 읽은 곳의 저장과 같다(known-issues §35). 거절된 저장은
  // 다음 저장이나 방문의 끝에 다시 한다
  if (store.saveReading(reading) === "saved") t.added += sec * 1000;
  else t.pendingSave = t.pendingSave || advanced;
  // 읽기 기록은 읽던 위치와 같은 때에 동기화한다(ADR-079 §1)
}

/**
 * Put a new read log entry in the user-data DB once the save that holds it went through (5단계: the entry goes into the
 * old field with the counts in one save, the DB module moves it and drops it from the field). A refused save keeps neither
 * the counts nor the entry, so nothing is moved: an entry in the DB without its count would be uploaded to every device
 * (known-issues §35 covers the lost count). Not awaited.
 * @param {boolean} saved @param {import("../types.js").ReadingLogEntry | null} entry
 */
function moveSavedEntry(saved, entry) {
  const log = window.readingLog;
  if (saved && entry && log && log.hasIndexedDB()) void log.moveEntry(entry);
}

/**
 * End the visit (leaving the chapter, the app hidden, the page closed — ADR-078 §2): add one read on this device to each
 * unit read in this visit that the stopped read does not cover from the start (ADR-078 §3, 설계 §5), save the stopped
 * read, and leave one read log entry with the units newly read and the visit's time (설계 §7). When the stopped read and
 * this device's extra reads then cover the whole chapter, the stopped read's units become extra reads too and the
 * chapter count goes up (설계 §6 「올림」). Nothing before the visit lasted VISIT_MIN_MS; a counted chapter has nothing left.
 * @param {ChapterTracker} t
 */
function endVisit(t) {
  if (t.saveTimer !== null) clearTimeout(t.saveTimer);
  t.saveTimer = null;
  const advanced = t.pendingSave;
  t.pendingSave = false;
  const store = window.syncStoreV2;
  const wasEnded = t.ended;
  t.ended = true;
  if (!store || t.counted || wasEnded || t.shown < VISIT_MIN_MS) return;
  const reading = store.loadReading();
  const dev = store.getDeviceId();
  const plan = planPartial(t, reading, advanced);
  /** @type {number[]} */
  const fresh = [];
  /** @type {number[]} */
  const extra = [];
  if (t.units) {
    const done = unitsRead(linesRead(t.filled, t.needs), t.unitOf, t.units);
    for (let i = 0; i < t.units; i++) {
      if (!done[i] || t.unitsAtStart[i]) continue;
      fresh.push(i);
      if (i >= plan.u) extra.push(i);
    }
  }
  if (!plan.write && !fresh.length) return;
  const visitExtra = [...extra];
  if (partialCompletes(reading, dev, t.bookId, t.chapter, t.units, plan.u, extra)) {
    for (let i = 0; i < plan.u; i++) if (!extra.includes(i)) extra.push(i);
  }
  const before = chapterCount(reading, t.bookId, t.chapter, t.units || undefined);
  const raised = extra.length ? addUnitReads(reading, dev, t.bookId, t.chapter, t.units, extra) : 0;
  // 멈춘 기록은 더 읽은 횟수를 적은 뒤에 쓴다. 회차(r)가 그 뒤의 것이어야 바로 지난 회차의 기록이 되지 않는다(PR 전 리뷰 2026-12-24).
  // 올렸으면 그 장은 이번 회차를 다 읽었고 멈춘 기록도 더 읽은 횟수에 들어갔다
  if (!raised && plan.write) {
    const w = plan.write;
    setPartial(reading, t.bookId, t.chapter, w.n, w.v, w.d, w.u, t.units);
  }
  const entry = fresh.length
    ? addReadLog(reading, t.bookId, t.chapter, Math.floor(Date.now() / 1000), wholeSeconds(t.shown), 0, formatUnitRanges(fresh), t.units)
    : null;
  const saved = store.saveReading(reading) === "saved";
  moveSavedEntry(saved, entry);
  if (!saved) return;
  for (const i of fresh) t.recorded[i] = true;
  if (raised) {
    // 한 번 연 동안에는 한 번까지 센다(ADR-069 §1). 그 뒤 오디오로 다 들어도 다시 세지 않는다
    t.counted = true;
    if (t.interval !== null) clearInterval(t.interval);
    t.interval = null;
  } else {
    t.recordedExtra.push(...visitExtra);
  }
  if (raised || chapterCount(reading, t.bookId, t.chapter, t.units || undefined) > before) {
    // 이 장을 다 읽었다. 장을 셀 때와 같이 바로 동기화하고 축하를 본다(ADR-079 §1)
    window.driveSync?.scheduleUpload("screen-count");
    window.readingProgress?.cheerIfDue?.();
  }
}

/**
 * Count this visit's read of the chapter and stop measuring it. A visit counts once, by screen or by audio (ADR-069 §1).
 * The read log gets one entry (설계 §7): now, the visit's time by screen or the heard length by audio, and the units newly
 * read — by screen those not read when the visit started, by audio all.
 * @param {ChapterTracker} t
 * @param {number | null} [heardSec]  the heard length in seconds when the audio counted the chapter; null by screen
 */
function countVisit(t, heardSec = null) {
  t.counted = true;
  t.pendingSave = false;
  if (t.saveTimer !== null) clearTimeout(t.saveTimer);
  t.saveTimer = null;
  if (t.interval !== null) clearInterval(t.interval);
  t.interval = null;
  t.listeners.abort();
  const store = window.syncStoreV2;
  if (!store) return;
  const reading = store.loadReading();
  // 화면을 잠그고 들어 장을 센 때, 장을 열어 둔 동안 앞의 방문이 더 읽은 횟수로 적은 단위는 이 장 횟수가 맡는다. 화면을 켜 둔 채
  // 들은 때(방문이 이어져 아직 적지 않았다)와 같게 한 번으로 센다(ADR-069 §1 「한 방문에서는 먼저 온 것만」)
  if (heardSec !== null && t.recordedExtra.length) {
    removeUnitReads(reading, store.getDeviceId(), t.bookId, t.chapter, t.units, t.recordedExtra);
  }
  addChapterRead(reading, store.getDeviceId(), t.bookId, t.chapter);
  const all = Array.from({ length: t.units }, (_, i) => i);
  // 화면으로 다 읽은 장은 이 방문에서 모든 줄을 읽었다. 멈춘 기록이 이미 읽은 것으로 둔 줄의 단위만 빼고, 앞의 방문이 적은 단위도
  // 다시 읽었으므로 넣는다
  const fresh = heardSec === null ? all.filter((i) => !t.fromPartial[i]) : all;
  const took = heardSec ?? wholeSeconds(t.shown);
  const entry = addReadLog(reading, t.bookId, t.chapter, Math.floor(Date.now() / 1000), took, heardSec === null ? 0 : 1,
    formatUnitRanges(fresh), t.units);
  const saved = store.saveReading(reading) === "saved";
  moveSavedEntry(saved, entry);
  // 장을 세면 바로 동기화한다. 화면으로 읽은 장은 마지막 화면의 절을 다 읽은 뒤에 세므로 맨 아래 동기화가 먼저 실행되고, 화면을
  // 잠그고 듣는 동안에는 다른 화면으로 옮기거나 맨 아래에 이르는 일이 없다(ADR-079 §1)
  window.driveSync?.scheduleUpload(heardSec === null ? "screen-count" : "audio-count");
  // A chapter counted by screen needs no heard ranges any more (설계 §5)
  const { loadAudioHeard, saveAudioHeard } = window.appStorage;
  const heard = loadAudioHeard();
  const hk = `${t.bookId}-${t.chapter}`;
  if (hk in heard) { delete heard[hk]; saveAudioHeard(heard); }
  // The player holding this chapter must stop recording too, or its next flush brings the entry back
  window.dispatchEvent(new CustomEvent("reading-counted", { detail: { bookId: t.bookId, chapter: t.chapter } }));
  // 통독 축하는 장의 횟수를 더한 뒤에 본다(설계 §6)
  window.readingProgress?.cheerIfDue?.();
}

/**
 * Open the congratulation notice once when the read-through count passes `reading.cheered`. The raised `cheered`
 * is saved first and the notice opens only if that save succeeded, so a failed save cannot repeat it (설계 §6). While a
 * blocking dialog is open the notice waits until it closes.
 * Each round newly finished gets its finish time `done` in the same save (ADR-102 §4, 설계 reading-grid §5 「쓰는 때」).
 * Before that, a round with a picture that an older build finished and celebrated gets the time of this check, saved
 * apart and whatever that save comes to.
 * @returns {void}
 */
function cheerIfDue() {
  const store = window.syncStoreV2;
  const books = window.getBooksCache?.();
  if (!store || !books) return;
  const reading = store.loadReading();
  const n = readThroughs(reading, books);
  const now = Math.floor(Date.now() / 1000);
  // A clock before 1970 gives no time to write: write none, or each call would save and upload the same record again
  const canStamp = Number.isSafeInteger(now) && now >= 0;
  // 옛 버전 기기가 마치고 축하한 회차: 축하의 판단과 따로 저장하고, 결과와 상관없이 판단을 이어 간다(설계 reading-grid §5)
  const { late } = roundsToFinish(reading, n);
  if (late.length && canStamp) {
    reading.rounds = withRoundDone(reading, late, now);
    if (store.saveReading(reading) === "saved") window.driveSync?.scheduleUpload("round-done");
  }
  const cheered = typeof reading.cheered === "number" && reading.cheered > 0 ? reading.cheered : 0;
  if (n <= cheered) return;
  // 새로 마친 회차의 완독 시각은 올린 축하 횟수와 같은 저장에 넣는다. 저장이 거절되면 둘 다 남지 않고 다음 호출에서 다시 한다
  const { fresh } = roundsToFinish(reading, n);
  if (fresh.length && canStamp) reading.rounds = withRoundDone(reading, fresh, now);
  reading.cheered = n;
  if (store.saveReading(reading) !== "saved") return;
  // 올린 축하 횟수는 바로 동기화한다. 다른 기기의 기록을 합쳐 통독을 마친 때에는 그 동기화가 올릴지 판단한 뒤에 이 값을 저장하므로,
  // 다시 요청하지 않으면 다른 기기가 늦게 받아 같은 축하를 다시 띄운다. 통독을 마칠 때 한 번뿐이다(ADR-079 §1)
  window.driveSync?.scheduleUpload("cheer");
  // The notice reuses the confirm dialog, so it waits for any open dialog (a delete confirm, the save modal) to close:
  // opened over the confirm it would replace that dialog's text and OK action.
  const message = cheerMessage(n, Math.random());
  const open = () => openNoticeModal({ title: "🎉 완독을 축하합니다!", message });
  if (window.appOverlay?.whenNoOverlayOpen) window.appOverlay.whenNoOverlayOpen(open);
  else open();
}

/**
 * Start measuring the chapter on screen. Call after the chapter is drawn, with the chapter data's `verses`: each line
 * (`.verse[data-vkey]`) belongs to the unit whose instance key is before the "/" of its `data-vkey` (verse-spec.js
 * verseInstanceKeys, 설계 §4). A stopped read of this round resumes (its first n lines are already read).
 * @param {string} bookId @param {number} chapter
 * @param {ReadonlyArray<import("../types.js").BibleVerse>} [verses]
 * @returns {void}
 */
function startReadingTracker(bookId, chapter, verses) {
  stopReadingTracker();
  const items = [...document.querySelectorAll("#app .verse[data-vkey]")].filter((el) => el.getClientRects().length > 0);
  const units = Array.isArray(verses) ? verses.length : 0;
  if (units) rememberUnitCount(bookId, chapter, units);
  const unitIndex = new Map(units ? verseInstanceKeys(/** @type {any} */ (verses)).map((key, i) => [key, i]) : []);
  const unitOf = items.map((el) => {
    const vkey = el.getAttribute("data-vkey") ?? "";
    const slash = vkey.indexOf("/");
    return slash < 0 ? -1 : unitIndex.get(vkey.slice(0, slash)) ?? -1;
  });
  /** @type {ChapterTracker} */
  const t = {
    bookId, chapter, items, needs: items.map((el) => lineNeed(el.textContent ?? "")), unitOf, units, filled: [],
    unitsAtStart: [], fromPartial: [], ...carried(bookId, chapter, units), shown: 0, added: 0, prefix: 0, last: performance.now(), counted: false, ended: false,
    pendingSave: false, interval: null, saveTimer: null, listeners: new AbortController(),
  };
  startVisit(t);
  _tracker = t;
  if (!items.length) return;
  t.interval = setInterval(() => measure(t), TICK_MS);
  // Hidden: the visit ends and is saved now (the app may be closed from the switcher). Shown again: a new visit.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") endVisit(t);
    else if (t.ended && !t.counted) startVisit(t);
    else t.last = performance.now();
  }, { signal: t.listeners.signal });
  window.addEventListener("pagehide", () => endVisit(t), { signal: t.listeners.signal });
  // 뒤로-앞으로 캐시에서 되살린 페이지는 보이는 채로 돌아와 visibilitychange가 오지 않을 수 있다. 그때도 새 방문을 시작한다
  window.addEventListener("pageshow", () => {
    if (document.visibilityState === "visible" && t.ended && !t.counted) startVisit(t);
  }, { signal: t.listeners.signal });
}

/**
 * Stop measuring (leaving the chapter or the passage screen): the visit ends and is saved (endVisit, endPassageVisit).
 * @returns {void}
 */
function stopReadingTracker() {
  stopPassageTracker();
  const t = _tracker;
  if (!t) return;
  _tracker = null;
  endVisit(t);
  _stopped = t;
  _stoppedAt = performance.now();
  if (t.interval !== null) clearInterval(t.interval);
  t.interval = null;
  t.listeners.abort();
}

/**
 * The chapter's audio was heard to the end (설계 §5 「오디오」): count it, unless this visit already counted it or the
 * tracker is on another screen. `heardSec` is the heard length (heardSeconds), the time the read log keeps for it.
 * @param {string} bookId @param {number} chapter @param {number} [heardSec]
 * @returns {boolean} whether it counted now
 */
function chapterHeard(bookId, chapter, heardSec = 0) {
  const t = _tracker;
  if (!t || t.counted || t.bookId !== bookId || t.chapter !== chapter) return false;
  countVisit(t, Number.isFinite(heardSec) ? heardSec : 0);
  return true;
}

// ── Passage tracker (DOM) ──
// The lectionary's tabs and the liturgical psalter's chapter screen (ADR-078 §5, 설계 verse-reading-progress §8). The
// same rule as the chapter tracker (READING_TIMING): every text line of the screen takes time in document order, and only
// the Bible's lines count as units. No stopped read (`partial`); each visit leaves extra reads and one read log entry per
// chapter it read units of. A liturgical psalm's units become the psalm's through the map in its chapter file.

/**
 * The lectionary screen drawn last (ADR-103 설계 §5 「재는 방문」): its date, tab and the device's date when it was drawn.
 * lectionary.js sets it when a tab's draw succeeds and clears it when a draw starts; the router starts the tracker after.
 * @typedef {{ date: string, tab: string, openedDay: string }} LectionaryVisitInfo
 */
/** @type {LectionaryVisitInfo | null} */
let _lectionaryDrawn = null;

/**
 * Called by lectionary.js: the screen it drew (null when a draw starts or failed).
 * @param {LectionaryVisitInfo | null} info
 * @returns {void}
 */
function noteLectionaryDrawn(info) {
  _lectionaryDrawn = info ? { ...info } : null;
}

/**
 * A chapter whose units the passage screen counts. A liturgical psalm counts as the psalm (`bookId` "ps") through `map`.
 * @typedef {{ bookId: string, chapter: number, n: number, map: number[][] | null }} PassageTarget
 */

/**
 * @typedef {object} PassageTracker
 * @property {number} id  this tracker's number, new for every screen drawn (the judgement's visit, ADR-103 설계 §5)
 * @property {"lectionary" | "psalter"} kind
 * @property {string} key  a redraw of the same screen within REDRAW_MS keeps what was written ("lect|place|date", "lps|n")
 * @property {number} place  the read log's place (LECTIONARY_PLACES, PSALTER_PLACE)
 * @property {LectionaryVisitInfo | null} info  the lectionary screen's date and tab; null on the psalter screen
 * @property {number} hiddenAt  wall-clock ms when the app was last hidden (0: not hidden since the screen was drawn)
 * @property {number} lastWall  Date.now() of the last measurement or of the app shown again (a long gap is a sleep, reopenedDay)
 * @property {Element[]} items  every text line, document order
 * @property {number[]} needs
 * @property {Array<string | null>} keyOf  per line, the chapter key ("matt:5", "lps:23") of a Bible line, else null
 * @property {number[]} unitOf  per line, its unit in that chapter's file
 * @property {number[]} groupOf  per line, the excerpt it is in
 * @property {Map<string, PassageTarget>} targets  chapter key → the chapter counted
 * @property {Map<string, Set<number>>} recorded  target "bookId:chapter" → units written while the screen stayed open
 * @property {number[]} filled
 * @property {number} shown
 * @property {number} last
 * @property {boolean} ended
 * @property {ReturnType<typeof setInterval> | null} interval
 * @property {AbortController} listeners
 */

/** @type {PassageTracker | null} */
let _passage = null;
let _passageSeq = 0;
/** @type {{ key: string, recorded: Map<string, Set<number>>, at: number, openedDay: string | null, hiddenAt: number } | null} */
let _stoppedPassage = null;

const PASSAGE_LINES = ".verse[data-vkey], .rite-line, .rite-rubric, .lect-collect-text";

/**
 * A line's share: its visible text's Hangul syllables (lineNeed). Text only screen readers read (`.sr-only`) and hidden
 * marks (`aria-hidden`) are left out (ADR-103 설계 §5).
 * @param {Element} el
 * @returns {number}
 */
function visibleNeed(el) {
  let text = "";
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const hidden = n.parentElement?.closest(".sr-only, [aria-hidden='true']");
    if (hidden && el.contains(hidden)) continue;
    text += n.textContent ?? "";
  }
  return lineNeed(text);
}

/**
 * The psalm a liturgical psalm's article counts as, from its map (`data-psalm-units`, `data-psalm-unit-count`); null
 * without a map that fits, so the psalm is not counted (설계 §9: no map, no count).
 * @param {Element} article @param {number} chapter @param {number} lpsCount
 * @returns {PassageTarget | null}
 */
function psalmTargetOf(article, chapter, lpsCount) {
  let map;
  try { map = JSON.parse(article.getAttribute("data-psalm-units") ?? ""); } catch { return null; }
  const psalmCount = Number(article.getAttribute("data-psalm-unit-count"));
  return validPsalmMap(map, lpsCount, psalmCount) ? { bookId: "ps", chapter, n: psalmCount, map } : null;
}

/**
 * Start a visit (ADR-078 §2): every line is measured from nothing; nothing is recorded before VISIT_MIN_MS.
 * @param {PassageTracker} t
 */
function startPassageVisit(t) {
  t.filled = t.needs.map(() => 0);
  t.shown = 0;
  t.ended = false;
  t.last = performance.now();
}

/** @param {PassageTracker} t */
function measurePassage(t) {
  const now = performance.now();
  const elapsed = now - t.last;
  t.last = now;
  const wall = Date.now();
  const lastWall = t.lastWall;
  t.lastWall = wall;
  if (document.visibilityState !== "visible" || t.ended) return;
  // 화면이 보이는 채 기기가 잠들면(노트북을 덮음) 가려짐 이벤트 없이 측정만 멈춘다. 측정 사이가 길면 그동안 가려진 것으로 보고, 가려졌다
  // 다시 보일 때처럼 방문을 끝내고 새로 시작한다. 잠들기 전에 읽은 줄이 새 방문(다음 날 아침이면 그날 연 화면)의 판정에 들어가지 않는다
  // (ADR-103 설계 §5 「기록하는 날」)
  if (!t.hiddenAt && lastWall && wall - lastWall > REOPEN_HIDDEN_MS) {
    endPassageVisit(t, false);
    t.hiddenAt = lastWall;
    reopenedDay(t);
    startPassageVisit(t);
    return;
  }
  const viewTop = window.appBars?.barBottom() ?? 0;
  const viewBottom = window.appBars?.bottomBarsTop() ?? window.innerHeight;
  const seen = t.items.map((el) => {
    const box = el.getBoundingClientRect();
    return isSeen(box.top, box.bottom, viewTop, viewBottom);
  });
  allotReading(t.filled, t.needs, seen, elapsed);
  t.shown += tickTime(elapsed);
  // 이번 주 줄의 판정(ADR-103 설계 §5)이 같은 측정을 읽는다
  if (t.kind === "lectionary") {
    window.dispatchEvent(new CustomEvent("reading-measured"));
    try {
      judgeOffice(lectionaryVisit());
    } catch (err) {
      // 판정이 실패해도 재는 일은 이어 간다
      console.warn("office judgement failed", err);
    }
  }
}

/**
 * End the visit (leaving the screen, the app hidden, the page closed): for each chapter, the units read in this visit and
 * not written while the screen stayed open get one extra read on this device (올림 when they complete the chapter), and
 * one read log entry with the chapter's share of the time (설계 §7, 구현 계획 5). One save. A completed chapter syncs at
 * once and may bring the congratulation, as on the chapter screen; otherwise leaving the lectionary syncs what it saved
 * (구현 계획 6). Nothing before VISIT_MIN_MS.
 * @param {PassageTracker} t @param {boolean} leaving  the screen is left (not hidden)
 */
function endPassageVisit(t, leaving) {
  const store = window.syncStoreV2;
  const wasEnded = t.ended;
  t.ended = true;
  if (!store || wasEnded || t.shown < VISIT_MIN_MS) return;
  const read = linesRead(t.filled, t.needs);
  const bySource = groupedUnitsRead(read, t.keyOf, t.unitOf, t.groupOf);
  const secs = secondsByKey(t.filled, t.keyOf, t.shown);
  /** @type {Map<string, { target: PassageTarget, units: Set<number>, sec: number }>} */
  const fresh = new Map();
  for (const [key, units] of bySource) {
    const target = t.targets.get(key);
    if (!target) continue;
    const got = target.map ? psalmUnitsRead(units, target.map, target.n) : [...units].filter((u) => u < target.n);
    const tkey = `${target.bookId}:${target.chapter}`;
    const done = t.recorded.get(tkey);
    const entry = fresh.get(tkey) ?? { target, units: new Set(), sec: 0 };
    for (const u of got) if (!done?.has(u)) entry.units.add(u);
    entry.sec += secs.get(key) ?? 0;
    if (entry.units.size) fresh.set(tkey, entry);
  }
  if (!fresh.size) return;
  const reading = store.loadReading();
  const dev = store.getDeviceId();
  const now = Math.floor(Date.now() / 1000);
  let completed = false;
  /** @type {Array<import("../types.js").ReadingLogEntry | null>} */
  const entries = [];
  for (const { target, units, sec } of fresh.values()) {
    const before = chapterCount(reading, target.bookId, target.chapter, target.n);
    const extra = [...units];
    // 장 화면에서 멈춘 기록(앞부분)과 이번에 읽은 단위가 함께 장을 덮으면, 멈춘 기록의 단위도 더 읽은 횟수에 넣어 장 횟수로 올리고
    // 멈춘 기록을 지운다. 장 화면의 방문과 같다(설계 §6 「올림」, PR 전 리뷰 2026-12-24). 건의 구간은 이번 방문의 단위만이다
    const u = validPartial(reading, target.bookId, target.chapter, target.n)?.u ?? 0;
    if (u && partialCompletes(reading, dev, target.bookId, target.chapter, target.n, u, extra)) {
      for (let i = 0; i < u; i++) if (!units.has(i)) extra.push(i);
    }
    const raised = addUnitReads(reading, dev, target.bookId, target.chapter, target.n, extra);
    if (raised || chapterCount(reading, target.bookId, target.chapter, target.n) > before) completed = true;
    entries.push(addReadLog(reading, target.bookId, target.chapter, now, sec, t.place, formatUnitRanges([...units]), target.n,
      t.info?.date));
  }
  const saved = store.saveReading(reading) === "saved";
  for (const entry of entries) moveSavedEntry(saved, entry);
  if (!saved) return;
  for (const [tkey, { units }] of fresh) {
    const done = t.recorded.get(tkey) ?? new Set();
    for (const u of units) done.add(u);
    t.recorded.set(tkey, done);
  }
  if (completed) {
    window.driveSync?.scheduleUpload("screen-count");
    window.readingProgress?.cheerIfDue?.();
  } else if (leaving && t.kind === "lectionary") {
    // 장 화면의 일부만 읽은 단위는 화면을 떠날 때의 동기화(leave-reading)로 올라간다. 전례독서 화면에도 같은 때를 둔다
    window.driveSync?.scheduleUpload("leave-lectionary");
  }
}

/**
 * Start measuring a passage screen whose lines are drawn: hidden lines (a folded rite part) stay in the list and take
 * time once shown (ADR-103 설계 §5).
 * @param {Omit<PassageTracker, "id" | "items" | "needs" | "filled" | "shown" | "last" | "ended" | "interval" | "listeners" | "recorded" | "hiddenAt" | "lastWall">} base
 * @param {Element[]} items
 */
function startPassage(base, items) {
  stopReadingTracker();
  const redraw = !!_stoppedPassage && _stoppedPassage.key === base.key && performance.now() - _stoppedPassage.at < REDRAW_MS;
  const kept = redraw && _stoppedPassage
    ? new Map([..._stoppedPassage.recorded].map(([k, v]) => [k, new Set(v)])) : new Map();
  // 같은 화면을 곧바로 다시 그리면(동기화로 받은 설정 등) 그 화면을 연 날도 이어받는다. 자정 직전에 연 화면이 자정 뒤에 저절로 다시 그려져도
  // 그날의 전례독서를 그날 연 화면으로 남는다(ADR-103 설계 §5 「기록하는 날」). 앞 화면이 그날 연 화면이었을 때만 이어받는다. 전날 미리 연 내일의
  // 화면을 자정 뒤 5초 안에 다시 열면 그날 연 화면이므로 새로 연 날을 쓴다
  if (redraw && _stoppedPassage?.openedDay && base.info && _stoppedPassage.openedDay === base.info.date) {
    base = { ...base, info: { ...base.info, openedDay: _stoppedPassage.openedDay } };
  }
  // 가려진 채 다시 그린 화면(가려지기 직전에 시작한 동기화가 받은 설정 등)도 가려진 때를 이어받아, 다시 보일 때 화면을 연 날을 다시 본다(reopenedDay)
  const hiddenAt = redraw && _stoppedPassage?.hiddenAt ? _stoppedPassage.hiddenAt : document.visibilityState !== "visible" ? Date.now() : 0;
  /** @type {PassageTracker} */
  const t = {
    ...base, id: ++_passageSeq, items, needs: items.map(visibleNeed), recorded: kept, filled: [], shown: 0, last: performance.now(), ended: false, hiddenAt, lastWall: Date.now(),
    interval: null, listeners: new AbortController(),
  };
  for (const target of t.targets.values()) rememberUnitCount(target.bookId, target.chapter, target.n);
  startPassageVisit(t);
  _passage = t;
  // 가려진 때를 이어받았는데 이미 다시 보이면 보임 이벤트가 더 오지 않는다. 지금 화면을 연 날을 다시 본다
  if (t.hiddenAt && document.visibilityState === "visible") reopenedDay(t);
  // 셀 장이 없는 탭(대조표가 없는 데이터의 낮기도와 밤기도)도 전례독서 화면이면 잰다. 이번 주 줄의 판정이 같은 측정을 읽는다
  if (!items.length || (!t.targets.size && t.kind !== "lectionary")) return;
  t.interval = setInterval(() => measurePassage(t), TICK_MS);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") {
      t.hiddenAt = Date.now();
      endPassageVisit(t, false);
    } else {
      reopenedDay(t);
      if (t.ended) startPassageVisit(t);
      else t.last = performance.now();
    }
  }, { signal: t.listeners.signal });
  window.addEventListener("pagehide", () => {
    t.hiddenAt = Date.now();
    endPassageVisit(t, false);
  }, { signal: t.listeners.signal });
  window.addEventListener("pageshow", () => {
    if (document.visibilityState !== "visible") return;
    reopenedDay(t);
    if (t.ended) startPassageVisit(t);
  }, { signal: t.listeners.signal });
}

/** How long the app may stay hidden across midnight and still count as the screen opened the day before (ADR-103 설계 §5). */
const REOPEN_HIDDEN_MS = 30 * 60 * 1000;

/**
 * 앱이 가려진 동안 그 탭의 기도의 날(`officeDayOf`)이 바뀌고 30분 넘게 지났다가 다시 보이면, 그 화면을 그날 새로 연 것으로 본다(`openedDay`를 지금의 기도의 날로). 전날 열어 둔 화면을
 * 다음 날 아침에 마저 읽어도 전날의 기록이 되지 않는다(사용자 결정 「그날의 전례독서를 그날에」). 자정 둘레의 짧은 화면 잠금은 그대로 이어 간다
 * (ADR-103 설계 §5 「기록하는 날」).
 * @param {PassageTracker} t
 */
function reopenedDay(t) {
  const hiddenAt = t.hiddenAt;
  t.hiddenAt = 0;
  t.lastWall = Date.now();
  if (!t.info || !hiddenAt || Date.now() - hiddenAt <= REOPEN_HIDDEN_MS) return;
  const tab = t.info.tab;
  /** 그 탭의 기도의 날(기기의 날짜, 5시 전의 밤기도는 전날, ADR-103 §3). @param {Date} d */
  const dayOf = (d) => officeDayOf(tab, String(d.getFullYear()).padStart(4, "0") + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" +
    String(d.getDate()).padStart(2, "0"), d.getHours() * 60 + d.getMinutes());
  const today = dayOf(new Date());
  // 그 기도의 날이 가려진 동안 바뀌었을 때만이다. 자정 전에 연 밤기도를 자정 뒤까지 읽다가 화면이 꺼져 30분 넘게 지나도 그 화면을 연 날은
  // 그대로다. 밤기도는 5시 전이면 여전히 전날이라 0시 40분에 다시 켜도 바꾸지 않는다(이슈 #1187)
  if (dayOf(new Date(hiddenAt)) === today) return;
  if (today !== t.info.openedDay) t.info = { ...t.info, openedDay: today };
}

/**
 * Start measuring the lectionary screen just drawn (ADR-078 §5): the Bible's lines in its reading sections count as the
 * units of the chapter file they were drawn from (a liturgical psalm as the psalm), canticles not. Does nothing when the
 * draw did not leave its date and tab (noteLectionaryDrawn).
 * @returns {void}
 */
function startLectionaryTracker() {
  stopReadingTracker();
  const info = _lectionaryDrawn;
  // 한 번 그린 화면의 정보는 한 번만 쓴다. 전례독서 모듈을 받지 못한 실패 화면처럼 lectionary.js가 돌지 않아 비우지 못한 그리기에서
  // 앞서 그린 탭의 날짜와 탭으로 재지 않게 한다
  _lectionaryDrawn = null;
  const place = info ? LECTIONARY_PLACES[/** @type {keyof typeof LECTIONARY_PLACES} */ (info.tab)] : undefined;
  if (!info || !place) return;
  /** @type {Map<string, PassageTarget>} */
  const targets = new Map();
  /** @type {Map<Element, { key: string, group: number }>} */
  const articles = new Map();
  document.querySelectorAll("#app section.lect-reading article.chapter-text[data-book-id]").forEach((article, group) => {
    const bookId = article.getAttribute("data-book-id") ?? "";
    const chapter = Number(article.getAttribute("data-chapter"));
    const n = Number(article.getAttribute("data-units"));
    if (bookId === "cant" || !bookId || !Number.isSafeInteger(chapter) || chapter < 1 || !Number.isSafeInteger(n) || n < 1) return;
    const key = `${bookId}:${chapter}`;
    if (!targets.has(key)) {
      const target = bookId === "lps" ? psalmTargetOf(article, chapter, n) : { bookId, chapter, n, map: null };
      if (!target) return;
      targets.set(key, target);
    }
    articles.set(article, { key, group });
  });
  const all = [...document.querySelectorAll(`#app :is(${PASSAGE_LINES})`)];
  const items = all.filter((el) => !el.parentElement?.closest(PASSAGE_LINES));
  /** @type {Array<string | null>} */
  const keyOf = [];
  /** @type {number[]} */
  const unitOf = [];
  /** @type {number[]} */
  const groupOf = [];
  for (const el of items) {
    const at = el.matches(".verse[data-unit]") ? articles.get(/** @type {Element} */ (el.closest("article.chapter-text"))) : undefined;
    keyOf.push(at ? at.key : null);
    unitOf.push(at ? Number(el.getAttribute("data-unit")) : -1);
    groupOf.push(at ? at.group : -1);
  }
  startPassage({
    kind: "lectionary", key: `lect|${place}|${info.date}`, place, info, keyOf, unitOf, groupOf, targets,
  }, items);
}

/**
 * Start measuring a liturgical psalm's chapter screen (`/lps/<n>`, ADR-078 §5): its units count as the psalm's through
 * the map in the chapter data. Without a map that fits nothing is measured.
 * @param {number} chapter
 * @param {import("../types.js").BibleChapter} data
 * @returns {void}
 */
function startPsalterTracker(chapter, data) {
  stopReadingTracker();
  const verses = Array.isArray(data?.verses) ? data.verses : [];
  if (!validPsalmMap(data?.psalm_units, verses.length, data?.psalm_unit_count)) return;
  const key = `lps:${chapter}`;
  /** @type {Map<string, PassageTarget>} */
  const targets = new Map([[key, {
    bookId: "ps", chapter, n: /** @type {number} */ (data.psalm_unit_count), map: /** @type {number[][]} */ (data.psalm_units),
  }]]);
  const unitIndex = new Map(verseInstanceKeys(/** @type {any} */ (verses)).map((k, i) => [k, i]));
  const items = [...document.querySelectorAll("#app .verse[data-vkey]")].filter((el) => el.getClientRects().length > 0);
  const unitOf = items.map((el) => {
    const vkey = el.getAttribute("data-vkey") ?? "";
    const slash = vkey.indexOf("/");
    return slash < 0 ? -1 : unitIndex.get(vkey.slice(0, slash)) ?? -1;
  });
  startPassage({
    kind: "psalter", key: `lps|${chapter}`, place: PSALTER_PLACE, info: null,
    keyOf: unitOf.map((u) => (u >= 0 ? key : null)), unitOf, groupOf: items.map(() => 0), targets,
  }, items);
}

/** Stop the passage tracker: the visit ends and is saved; a redraw of the same screen soon after keeps what it wrote. */
function stopPassageTracker() {
  const t = _passage;
  if (!t) return;
  _passage = null;
  endPassageVisit(t, true);
  _stoppedPassage = { key: t.key, recorded: t.recorded, at: performance.now(), openedDay: t.info?.openedDay ?? null, hiddenAt: t.hiddenAt };
  if (t.interval !== null) clearInterval(t.interval);
  t.interval = null;
  t.listeners.abort();
}

/**
 * The lectionary visit being measured, for the week line's judgement (ADR-103 설계 §5): the screen's date and tab, and
 * per text line (document order) whether it was read in this visit, and the tracker's number (`id`, new for every screen
 * drawn). null on any other screen.
 * @returns {(LectionaryVisitInfo & { id: number, lines: Element[], read: boolean[] }) | null}
 */
function lectionaryVisit() {
  const t = _passage;
  if (!t || t.kind !== "lectionary" || !t.info) return null;
  return { ...t.info, id: t.id, lines: [...t.items], read: linesRead(t.filled, t.needs) };
}

// ── Window facade ──
window.readingProgress = {
  chapterCount, unitReadCounts, rememberUnitCount, bookRounds, bookProgress, readingRate, readThroughs, cheerLines,
  cheerMessage, cheerIfDue, readingPlace,
  readingHref, bookListHref, addChapterRead, addUnitReads, formatUnitRanges, setPartial, partialSeconds, addReadLog, placeRecord,
  isSeen, tickTime, wholeSeconds, lineNeed, allotReading, linesRead, initialFilled, leadingCount, unitsRead,
  startReadingTracker, stopReadingTracker, chapterHeard, startLectionaryTracker, startPsalterTracker, noteLectionaryDrawn,
  lectionaryVisit, groupedUnitsRead, validPsalmMap, psalmUnitsRead, secondsByKey, LECTIONARY_PLACES, PSALTER_PLACE,
  unionRanges, recordHeard, heardEnough, heardSeconds,
};

export {
  chapterCount, unitReadCounts, rememberUnitCount, bookRounds, bookProgress, readingRate, readThroughs, cheerLines,
  cheerMessage, cheerIfDue, readingPlace,
  readingHref, bookListHref, addChapterRead, addUnitReads, formatUnitRanges, setPartial, partialSeconds, addReadLog, placeRecord,
  isSeen, tickTime, wholeSeconds, lineNeed, allotReading, linesRead, initialFilled, leadingCount, unitsRead,
  startReadingTracker, stopReadingTracker, chapterHeard, startLectionaryTracker, startPsalterTracker, noteLectionaryDrawn,
  lectionaryVisit, groupedUnitsRead, validPsalmMap, psalmUnitsRead, secondsByKey, LECTIONARY_PLACES, PSALTER_PLACE,
  unionRanges, recordHeard, heardEnough, heardSeconds,
};
