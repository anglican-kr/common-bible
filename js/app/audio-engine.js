// @ts-check
"use strict";

// Audio Engine — continuous playback across chapters. This file holds the pure
// part first: which chapter follows or precedes the one playing. It reads no
// DOM or window globals, so the block below runs in a vm for unit tests.

/** @typedef {import("../types.js").BookEntry} BookEntry */

// ── BEGIN CHAPTER_STEP ──
/** @typedef {{ bookId: string, chapter: number }} AudioSpot  chapter 0 is a book's prologue (머리말). */

/**
 * Books in playback order, without the liturgical psalter and canticles (they have no audio bar).
 * "vulgate" keeps books.json's order, which places the deuterocanonical books among the Old Testament books (불가타 배열).
 * "canonical" groups 구약, 외경, 신약 in turn; inside a group the order is books.json's.
 * @param {readonly BookEntry[]} books
 * @param {"canonical" | "vulgate"} bookOrder
 * @returns {BookEntry[]}
 */
function playOrder(books, bookOrder) {
  const playable = books.filter((b) => b.division !== "liturgical");
  if (bookOrder === "vulgate") return playable;
  return ["old_testament", "deuterocanon", "new_testament"].flatMap((division) =>
    playable.filter((b) => b.division === division));
}

/** Key of the chapter's mp3 in the audio manifest ("audio/gen-1.mp3"; a prologue is chapter 0).
 * @param {AudioSpot} spot
 * @returns {string}
 */
function audioKey(spot) {
  return `audio/${spot.bookId}-${spot.chapter}.mp3`;
}

/** Route of the chapter ("/gen/2", "/sir/prologue").
 * @param {AudioSpot} spot
 * @returns {string}
 */
function spotPath(spot) {
  return spot.chapter === 0 ? `/${spot.bookId}/prologue` : `/${spot.bookId}/${spot.chapter}`;
}

/**
 * The next (step 1) or previous (step -1) chapter, or null at either end of the order or when the book is not in it.
 * With `listed`, chapters whose key is missing from it are skipped; with null nothing is skipped.
 * A book with a prologue has chapter 0 before chapter 1.
 * @param {readonly BookEntry[]} books
 * @param {"canonical" | "vulgate"} bookOrder
 * @param {AudioSpot} spot
 * @param {1 | -1} step
 * @param {ReadonlySet<string> | null} listed
 * @returns {AudioSpot | null}
 */
function stepChapter(books, bookOrder, spot, step, listed) {
  /** @type {AudioSpot[]} */
  const spots = [];
  for (const b of playOrder(books, bookOrder)) {
    for (let chapter = b.has_prologue ? 0 : 1; chapter <= b.chapter_count; chapter++) {
      spots.push({ bookId: b.id, chapter });
    }
  }
  let i = spots.findIndex((s) => s.bookId === spot.bookId && s.chapter === spot.chapter);
  if (i < 0) return null;
  // Walk one spot at a time; the loop ends at either end of the list, so it cannot run forever.
  for (i += step; i >= 0 && i < spots.length; i += step) {
    if (!listed || listed.has(audioKey(spots[i]))) return spots[i];
  }
  return null;
}
// ── END CHAPTER_STEP ──
