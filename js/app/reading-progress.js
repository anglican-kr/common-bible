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
 * A stopped read of `chapter`, if it is valid for the chapter's current round (r equals the chapter's count). Its time
 * spent (d, seconds) is given only when it is a count.
 * @param {ReadingRecord} reading @param {string} bookId @param {number} chapter
 * @returns {ReadingPartial | null}
 */
function validPartial(reading, bookId, chapter) {
  const p = /** @type {any} */ (ownValue(ownValue(ownValue(reading, "partial"), bookId), String(chapter)));
  if (p == null || typeof p !== "object") return null;
  const { r, n, v, d } = p;
  if (!isCountValue(r) || !isCountValue(n) || !isCountValue(v) || n < 1 || v < 1) return null;
  if (r !== chapterCount(reading, bookId, chapter)) return null;
  return isCountValue(d) ? { r, n, v, d } : { r, n, v };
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
 * Record a stopped read: n verses seen in order, stopped at verse v; r is the chapter's count now. `d` is the seconds
 * spent on the chapter so far (ADR-069 §2); left out when it is not a count. Mutates `reading`.
 * @param {ReadingRecord} reading @param {string} bookId @param {number} chapter @param {number} n @param {number} v
 * @param {number} [d]
 * @returns {void}
 */
function setPartial(reading, bookId, chapter, n, v, d) {
  const book = ownChild(ownChild(reading, "partial"), bookId);
  const r = chapterCount(reading, bookId, chapter);
  Object.defineProperty(book, String(chapter), {
    value: isCountValue(d) ? { r, n, v, d } : { r, n, v },
    writable: true, enumerable: true, configurable: true,
  });
}

/**
 * Add one entry to the read log: the chapter was counted at `t` (UTC seconds) after `d` seconds; an entry counted by
 * audio ends with 1 (ADR-069 §2). A time that is not a count adds nothing; a duration that is not a positive number is 0.
 * 시각은 기기 시계를 그대로 믿는다. 시간대는 적지 않고, 보일 때 보는 기기의 시간대로 바꾼다(사용자 결정 2026-12-05).
 * Mutates `reading`.
 * @param {ReadingRecord} reading @param {string} bookId @param {number} chapter @param {number} t @param {number} d
 * @param {boolean} audio
 * @returns {import("../types.js").ReadingLogEntry | null}  the entry added, or null when nothing was added
 */
function addReadLog(reading, bookId, chapter, t, d, audio) {
  if (!isCountValue(t)) return null;
  /** @type {any} */
  let log = ownValue(reading, "log");
  if (!Array.isArray(log)) {
    log = [];
    Object.defineProperty(reading, "log", { value: log, writable: true, enumerable: true, configurable: true });
  }
  const sec = Number.isFinite(d) && d > 0 ? Math.round(d) : 0;
  /** @type {import("../types.js").ReadingLogEntry} */
  const entry = audio ? [t, bookId, chapter, sec, 1] : [t, bookId, chapter, sec];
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
      if (key !== "__proto__" && p != null && typeof p === "object") kept[key] = { r: p.r, n: p.n, v: p.v };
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
// The chapter tracker's rules over measurements only (rects, elapsed time), so unit tests run them in node:vm.
// 장을 읽은 것으로 치는 때: 장 본문의 모든 절 요소가 저마다 합해서 채울 시간 이상 보였을 때다(ADR-069 §1, 설계 §5). 채울 시간은
// 10초이고(처음에는 15초였다, 사용자 결정 2026-12-04), 장을 연 때 이미 보이던 요소만 위쪽일수록 짧다(seenNeeds).

/** Time a verse element has to be seen before it counts as read, and the time a visit lasts before anything is recorded. */
const SEEN_MS = 10000;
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
 * Add the time of one measurement (tickTime) to each element seen. Mutates `times`.
 * @param {number[]} times  ms seen so far, per element
 * @param {ReadonlyArray<boolean>} seen  per element, this measurement
 * @param {number} elapsedMs
 * @returns {void}
 */
function addSeenTime(times, seen, elapsedMs) {
  const add = tickTime(elapsedMs);
  if (!add) return;
  for (let i = 0; i < times.length; i++) if (seen[i]) times[i] += add;
}

/**
 * How many elements from the start were each seen for their needed time or more, without a gap. The chapter is read
 * when this is all of them.
 * @param {ReadonlyArray<number>} times @param {number | ReadonlyArray<number>} [needs]  one time for all, or one each
 * @returns {number}
 */
function readPrefix(times, needs = SEEN_MS) {
  let n = 0;
  while (n < times.length && times[n] >= (typeof needs === "number" ? needs : needs[n])) n++;
  return n;
}

/**
 * The time each element needs, from the first measurement of a visit. An element seen then needs SEEN_MS times the
 * share of the visible region it can still move up while seen (isSeen) — from the region's top to the element's middle,
 * or for an element taller than the region, until its bottom is at the region's middle. Every other element needs
 * SEEN_MS.
 * 화면 아래에서 올라오는 요소는 본문 자리를 다 지나는 동안 보이지만, 장을 연 때 위쪽에 있던 요소는 조금만 올려도 벗어난다. 읽으며
 * 조금씩 올리는 사람의 첫 절이 제 시간을 채우지 못해 장이 통째로 기록되지 않았다(ADR-069 §1, 사용자 결정 2026-12-04). 같은 속도
 * 기준(본문 자리 하나에 10초)을 지나갈 거리만큼만 요구한다. 한 번은 재어져야 하므로 0은 되지 않는다.
 * @param {ReadonlyArray<readonly [number, number]>} boxes  each element's [top, bottom], viewport px
 * @param {number} viewTop @param {number} viewBottom  the visible region
 * @returns {number[]}
 */
function seenNeeds(boxes, viewTop, viewBottom) {
  const viewHeight = viewBottom - viewTop;
  return boxes.map(([top, bottom]) => {
    if (!isSeen(top, bottom, viewTop, viewBottom)) return SEEN_MS;
    const share = (bottom - viewTop - Math.min(bottom - top, viewHeight) / 2) / viewHeight;
    return Math.max(1, Math.round(SEEN_MS * Math.min(share, 1)));
  });
}

/**
 * readPrefix once the visit has lasted SEEN_MS; 0 before that, so a chapter opened for a moment records nothing
 * (ADR-069 §1). `shownMs` is the time the app was visible in this visit, added the way addSeenTime adds.
 * @param {ReadonlyArray<number>} times @param {ReadonlyArray<number>} needs @param {number} shownMs
 * @returns {number}
 */
function visitPrefix(times, needs, shownMs) {
  return shownMs >= SEEN_MS ? readPrefix(times, needs) : 0;
}

/**
 * Starting times for `count` elements when a stopped read had seen the first `n`: those are already read.
 * The last element is always left to measure, so a record longer than the chapter now is (data changed) never counts
 * the chapter before anything is seen in this visit.
 * @param {number} count @param {number} n
 * @returns {number[]}
 */
function initialTimes(count, n) {
  const done = Math.max(0, Math.min(n, count - 1));
  return Array.from({ length: count }, (_, i) => (i < done ? SEEN_MS : 0));
}

// ── END READING_TIMING ──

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
 * @property {Element[]} items  the chapter's verse elements, document order
 * @property {number[]} times  ms each was seen
 * @property {number[] | null} needs  ms each has to be seen (seenNeeds); null until the visit's first measurement
 * @property {number} shown  ms the app was visible in this visit; nothing is recorded before SEEN_MS (visitPrefix)
 * @property {number} added  ms of `shown` already added to the stopped read's time spent (ADR-069 §2)
 * @property {number} prefix  elements read from the start (visitPrefix; a resumed read's count until then)
 * @property {number} last  performance.now() of the last measurement
 * @property {boolean} counted  this visit has counted the chapter; no more measuring
 * @property {boolean} pendingSave  a partial save waits in `saveTimer`
 * @property {ReturnType<typeof setInterval> | null} interval
 * @property {ReturnType<typeof setTimeout> | null} saveTimer
 * @property {AbortController} listeners
 */

/** @type {ChapterTracker | null} */
let _tracker = null;

/** @param {ChapterTracker} t */
function measure(t) {
  const now = performance.now();
  const elapsed = now - t.last;
  t.last = now;
  // 화면이 가려진 동안(다른 탭, 앱 전환)은 시간을 더하지 않는다(ADR-069 §1). 지난 시각만 옮겨 다시 보일 때 그 사이를 더하지 않는다
  if (document.visibilityState !== "visible") return;
  // 닫을 수 없는 새 주소 안내가 가린 장은 읽는 것이 아니다. 세면 안내를 볼 때마다 기록이 늘고 새 앱까지 동기화된다(ADR-113 §7)
  if (window.moveNotice?.locked()) return;
  // 보이는 자리는 상단 바 아래부터 화면 아래 막대(탭 독, 오디오 바, 선택 바와 카운트 칩, 이어 읽기 알약)의 위까지다. 선택 바와 알약에
  // 가린 절도 보인 것이 아니다(사용자 결정 2026-12-07)
  const viewTop = window.appBars?.barBottom() ?? 0;
  const viewBottom = window.appBars?.bottomBarsTop() ?? window.innerHeight;
  const boxes = t.items.map((el) => {
    const box = el.getBoundingClientRect();
    return /** @type {[number, number]} */ ([box.top, box.bottom]);
  });
  // The first measurement, not the start of the tracker: a resumed or restored chapter has scrolled to its place by now.
  // 장을 연 때 보이던 요소만 채울 시간이 짧다. 그 뒤에 들어온 요소는 10초다(ADR-069 §1)
  if (!t.needs) t.needs = seenNeeds(boxes, viewTop, viewBottom);
  addSeenTime(t.times, boxes.map(([top, bottom]) => isSeen(top, bottom, viewTop, viewBottom)), elapsed);
  t.shown += tickTime(elapsed);
  const prefix = visitPrefix(t.times, t.needs, t.shown);
  if (prefix === t.times.length) {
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
 * Save the stopped read: the first `prefix` elements, stopped at the last one's verse number, when the visit read
 * further than the record of this round (a record that already reaches further, another device's synced in meanwhile,
 * is kept). Either way the visit's time not yet added goes onto the record's time spent (ADR-069 §2), so with a record
 * of this round and nothing read further only the time is saved. Called when a save waits, when the app is hidden and
 * when the chapter is left.
 * 멈춘 기록이 없는 장에는 시간도 남기지 않는다. 그 방문에서 본 절은 다음에 처음부터 다시 잰다(ADR-069 §2).
 * @param {ChapterTracker} t
 */
function flushPartial(t) {
  if (t.saveTimer !== null) clearTimeout(t.saveTimer);
  t.saveTimer = null;
  const advanced = t.pendingSave;
  t.pendingSave = false;
  const store = window.syncStoreV2;
  // A counted visit has nothing left to save. Before the visit has lasted SEEN_MS nothing is recorded, its time
  // included (ADR-069 §1); the prefix cannot have advanced by then (visitPrefix).
  if (!store || t.counted || t.shown < SEEN_MS) return;
  const reading = store.loadReading();
  const kept = validPartial(reading, t.bookId, t.chapter);
  const sec = wholeSeconds(t.shown - t.added);
  let n, v;
  if (kept && (!advanced || kept.n >= t.prefix)) {
    if (sec < 1) return;
    ({ n, v } = kept);
  } else if (advanced) {
    // 「3a」처럼 나뉜 절은 그 절 번호다. 번호가 없는 요소면 읽던 절을 가리킬 수 없으므로 저장하지 않는다
    v = parseInt(t.items[t.prefix - 1]?.getAttribute("data-vref") ?? "", 10);
    if (!Number.isSafeInteger(v) || v < 1) return;
    n = t.prefix;
  } else {
    return;
  }
  t.added += sec * 1000;
  setPartial(reading, t.bookId, t.chapter, n, v, (kept?.d ?? 0) + sec);
  // 저장이 거절되어도(기기 저장 공간이 가득 참) 알리지 않는다. 마지막에 읽은 곳의 저장과 같다(known-issues §35)
  store.saveReading(reading);
  // 읽기 기록은 읽던 위치와 같은 때에 동기화한다(ADR-079 §1)
}

/**
 * Count this visit's read of the chapter and stop measuring it. A visit counts once, by screen or by audio (ADR-069 §1).
 * The read log gets one entry: now, and the time the read took (ADR-069 §2) — by screen the stopped read's time plus
 * this visit's time not yet added to it, by audio the heard length the player gives.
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
  // Before addChapterRead, which drops the stopped read and its time
  const took = heardSec ?? partialSeconds(reading, t.bookId, t.chapter) + wholeSeconds(t.shown - t.added);
  addChapterRead(reading, store.getDeviceId(), t.bookId, t.chapter);
  const entry = addReadLog(reading, t.bookId, t.chapter, Math.floor(Date.now() / 1000), took, heardSec !== null);
  const saved = store.saveReading(reading) === "saved";
  // Once saved, the entry is in the old field with the count; the DB module puts it in the user-data DB and then drops
  // it from the field. A refused save keeps neither the count nor the entry, so nothing is moved: an entry in the DB
  // without its count would be uploaded to every device (known-issues §35 covers the lost count). Not awaited: the
  // order of the count, the celebration and the sync request stays.
  const log = window.readingLog;
  if (saved && entry && log && log.hasIndexedDB()) void log.moveEntry(entry);
  // 장을 세면 바로 동기화한다. 화면으로 읽은 장은 마지막 화면의 절이 10초 보인 뒤에 세므로 맨 아래 동기화가 먼저 실행되고, 화면을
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
 * @returns {void}
 */
function cheerIfDue() {
  // 닫을 수 없는 새 주소 안내 뒤에서는 축하를 띄울 수 없다. 축하한 것으로 적으면 새 앱도 띄우지 않으므로 적지 않는다(ADR-113 §7)
  if (window.moveNotice?.locked()) return;
  const store = window.syncStoreV2;
  const books = window.getBooksCache?.();
  if (!store || !books) return;
  const reading = store.loadReading();
  const n = readThroughs(reading, books);
  const cheered = typeof reading.cheered === "number" && reading.cheered > 0 ? reading.cheered : 0;
  if (n <= cheered) return;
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
 * Start measuring the chapter on screen. Call after the chapter is drawn; a stopped read of this round resumes
 * (its first n elements are already read).
 * @param {string} bookId @param {number} chapter
 * @returns {void}
 */
function startReadingTracker(bookId, chapter) {
  stopReadingTracker();
  const items = [...document.querySelectorAll("#app .verse[data-vkey]")].filter((el) => el.getClientRects().length > 0);
  const stopped = items.length && window.syncStoreV2
    ? validPartial(window.syncStoreV2.loadReading(), bookId, chapter) : null;
  const times = initialTimes(items.length, stopped ? stopped.n : 0);
  /** @type {ChapterTracker} */
  const t = {
    bookId, chapter, items, times, needs: null, shown: 0, added: 0, prefix: readPrefix(times), last: performance.now(), counted: false,
    pendingSave: false, interval: null, saveTimer: null, listeners: new AbortController(),
  };
  _tracker = t;
  if (!items.length) return;
  t.interval = setInterval(() => measure(t), TICK_MS);
  // Hidden: save a waiting stopped read now (the app may be closed from the switcher). Shown again: measure from now.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") t.last = performance.now();
    else flushPartial(t);
  }, { signal: t.listeners.signal });
  window.addEventListener("pagehide", () => flushPartial(t), { signal: t.listeners.signal });
}

/**
 * Stop measuring (leaving the chapter). A stopped read that waits to be saved is saved first, and the visit's time is
 * added to the chapter's stopped read (flushPartial).
 * @returns {void}
 */
function stopReadingTracker() {
  const t = _tracker;
  if (!t) return;
  _tracker = null;
  flushPartial(t);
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

// ── Window facade ──
window.readingProgress = {
  chapterCount, bookRounds, readThroughs, cheerLines, cheerMessage, cheerIfDue, readingPlace, readingHref, addChapterRead,
  setPartial, partialSeconds, addReadLog, placeRecord, isSeen, tickTime, wholeSeconds, addSeenTime, readPrefix, seenNeeds,
  visitPrefix, initialTimes, startReadingTracker, stopReadingTracker, chapterHeard, unionRanges, recordHeard,
  heardEnough, heardSeconds,
};

export {
  chapterCount, bookRounds, readThroughs, cheerLines, cheerMessage, cheerIfDue, readingPlace, readingHref, bookListHref, addChapterRead,
  setPartial, partialSeconds, addReadLog, placeRecord, isSeen, tickTime, wholeSeconds, addSeenTime, readPrefix, seenNeeds,
  visitPrefix, initialTimes, startReadingTracker, stopReadingTracker, chapterHeard, unionRanges, recordHeard,
  heardEnough, heardSeconds,
};
