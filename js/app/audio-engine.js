// @ts-check
"use strict";

// Audio Engine — continuous playback across chapters (ADR-073 §6). It keeps one
// <audio> for the app's lifetime: iOS refuses play() on a new element without a
// user gesture (a locked screen), but lets the same element take the next
// chapter's mp3. audio-player.js draws the bar for this player.
//
// The CHAPTER_STEP block (which chapter follows or precedes the one playing)
// reads no DOM or window globals, so it runs in a vm for unit tests. The player
// state below it owns the heard ranges (ADR-069 §1) and the saved position
// (bible-audio-pos).
//
// Dependencies point downward only: appStorage (audio time + heard ranges +
// persist hint), window.readingProgress (counts a chapter heard to the end) and
// window.bibleAudioCache (ADR-016 LRU).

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

const {
  loadAudioTime, saveAudioTime, clearAudioTime, loadAudioHeard, saveAudioHeard, _maybeRequestPersist,
} = window.appStorage;

const DATA_DIR = "/data";

/** The chapter's mp3 path ("/data/audio/gen-1.mp3"). @param {AudioSpot} spot @returns {string} */
function mp3Path(spot) {
  return `${DATA_DIR}/${audioKey(spot)}`;
}

/** @type {HTMLAudioElement | null} The one player; made on the first attach and kept while the app runs. */
let _audio = null;
/** @type {AudioSpot | null} The chapter in the player; null while none is attached. Its heard ranges are saved under it (설계 reading-progress §5). */
let _spot = null;
/** @type {number | null} The attached chapter's saved position, sought once its duration is known. */
let _resumeAt = null;
/** Set once the chapter was counted (by screen or by this audio) and its entry cleared: `audio.played` stays cumulative, so a later flush would bring the entry back. */
let _heardDone = false;
/** @type {ReturnType<typeof setTimeout> | null} */
let _saveTimer = null;

/**
 * Save the played ranges of the current audio into the heard store (`bible-audio-heard`). A prologue (chapter 0) is
 * never counted, so nothing would ever clear its entry: it is not recorded (ADR-069 §1).
 * @returns {boolean} whether the saved entry is heard enough to count the chapter
 */
function _flushHeard() {
  const audio = _audio;
  const spot = _spot;
  const rp = window.readingProgress;
  if (!audio || !spot || !rp || _heardDone || spot.chapter < 1) return false;
  if (!Number.isFinite(audio.duration) || audio.duration <= 0) return false;
  /** @type {Array<[number, number]>} */
  const ranges = [];
  for (let i = 0; i < audio.played.length; i++) ranges.push([audio.played.start(i), audio.played.end(i)]);
  if (!ranges.length) return false;
  const key = `${spot.bookId}-${spot.chapter}`;
  const store = rp.recordHeard(loadAudioHeard(), key, audio.duration, ranges);
  saveAudioHeard(store);
  return rp.heardEnough(store[key]);
}

// The chapter was counted by screen (reading-progress.js clears its entry): stop recording this audio element.
window.addEventListener("reading-counted", (e) => {
  const d = /** @type {CustomEvent} */ (e).detail;
  if (d && _spot && d.bookId === _spot.bookId && d.chapter === _spot.chapter) _heardDone = true;
});
window.addEventListener("pagehide", _flushHeard);
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") _flushHeard(); });

function _clearSaveTimer() {
  if (_saveTimer !== null) { clearTimeout(_saveTimer); _saveTimer = null; }
}

/** Save the playback position (`bible-audio-pos`) when it is past the start and the chapter has not ended. */
function savePosition() {
  const audio = _audio;
  const spot = _spot;
  if (!audio || !spot) return;
  if (audio.currentTime > 0 && !audio.ended) saveAudioTime(spot.bookId, spot.chapter, Math.floor(audio.currentTime));
}

function _onEnded() {
  if (!_spot) return;
  const { bookId, chapter } = _spot;
  clearAudioTime();
  // 모은 구간이 오디오 길이의 90% 이상이면 장을 세고 구간을 지운다. 못 미치면 구간을 남겨 다음에 그 장을 끝까지 들을 때 센다
  // (ADR-069 §1, 설계 §5). 이번 방문에 화면으로 이미 세었으면 그때 구간을 지웠고 이 오디오도 더 모으지 않는다(`_heardDone`).
  // 장을 떠나기 시작해 읽기 재기가 멈춘 뒤 새 화면이 이 오디오를 치우기 전에 끝나면 세지 못하므로, 그때도 구간을 남긴다.
  // `played` is cumulative, so listening to the end again in this visit still counts; only a cleared entry stops this
  // audio's recording (`_heardDone`).
  if (!_flushHeard()) return;
  // 읽은 때의 기록에는 들은 구간의 길이를 걸린 시간으로 적는다(ADR-069 §2). 화면을 잠그고 들은 시간은 앱이 재지 못한다
  const heardSec = window.readingProgress?.heardSeconds(loadAudioHeard()[`${bookId}-${chapter}`]) ?? 0;
  if (!window.readingProgress?.chapterHeard(bookId, chapter, heardSec)) return;
  _heardDone = true;
  const heard = loadAudioHeard();
  delete heard[`${bookId}-${chapter}`];
  saveAudioHeard(heard);
}

/**
 * The player, made on first use with the listeners that keep the heard ranges and the saved position. They stay for
 * the element's lifetime and act on whichever chapter is attached; the bar adds its own listeners (audio-player.js).
 * @returns {HTMLAudioElement}
 */
function _player() {
  if (_audio) return _audio;
  const audio = new Audio();
  audio.addEventListener("play", () => {
    if (!_spot) return;
    // Touch LRU metadata + opportunistically request persisted storage on
    // first play after install (value moment, ADR-016 §F).
    const absUrl = new URL(mp3Path(_spot), location.href).href;
    window.bibleAudioCache?.touch(absUrl).catch(() => {});
    _maybeRequestPersist();
  });
  audio.addEventListener("pause", () => {
    _flushHeard();
    // Save the position now, not only when the 1 s timer below fires: an update that reloads the page right after the
    // app is hidden (ADR-067 §2 does not wait for paused audio) would drop the timer and lose the place.
    savePosition();
  });
  audio.addEventListener("loadedmetadata", () => {
    if (_resumeAt && _resumeAt < audio.duration - 3) audio.currentTime = _resumeAt;
  });
  audio.addEventListener("timeupdate", () => {
    if (!_spot) return;
    _clearSaveTimer();
    _saveTimer = setTimeout(savePosition, 1000);
  });
  audio.addEventListener("ended", _onEnded);
  _audio = audio;
  return audio;
}

/** Let go of the attached chapter: record its heard ranges, save its position unless it ended, and pause it. */
function _release() {
  if (!_audio || !_spot) return;
  _flushHeard();
  savePosition();
  _clearSaveTimer();
  _audio.pause();
}

/**
 * Put a chapter in the player, paused. The chapter already attached is left as it is, so drawing it again does not
 * cut its sound; another chapter is let go first.
 * @param {string} bookId @param {number} chapter  0 is a book's prologue
 */
function attach(bookId, chapter) {
  if (_spot && _spot.bookId === bookId && _spot.chapter === chapter) return;
  _release();
  const audio = _player();
  _spot = { bookId, chapter };
  _heardDone = false;
  _resumeAt = loadAudioTime(bookId, chapter);
  // Always preload metadata so total duration is visible before first play.
  // ADR-016 excludes preload accesses from LRU, so this does not pollute cache signals.
  audio.preload = "metadata";
  audio.src = mp3Path(_spot);
}

/** Let go of the attached chapter and empty the player; no chapter is attached afterwards. */
function detach() {
  if (!_audio || !_spot) return;
  _release();
  _spot = null;
  _audio.removeAttribute("src");
  _audio.load();   // drops the old mp3's fetch and resets the element
}

/** @returns {HTMLAudioElement | null} the player while a chapter is attached */
function element() {
  return _spot ? _audio : null;
}

/** @returns {AudioSpot | null} the attached chapter */
function spot() {
  return _spot ? { ..._spot } : null;
}

function toggle() {
  const audio = element();
  if (!audio) return;
  if (audio.paused) {
    audio.play();
  } else {
    audio.pause();
  }
}

/** @param {number} sec */
function seek(sec) {
  const audio = element();
  if (audio) audio.currentTime = sec;
}

/**
 * Setting a new mp3 resets `playbackRate` to `defaultPlaybackRate`, so both are set: the rate then stays when the
 * player takes the next chapter (설계 continuous-audio §3).
 * @param {number} rate
 */
function setRate(rate) {
  const audio = element();
  if (!audio) return;
  audio.defaultPlaybackRate = rate;
  audio.playbackRate = rate;
}

export { attach, detach, element, spot, toggle, seek, setRate, savePosition };
