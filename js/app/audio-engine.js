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
// When a chapter ends it counts the chapter (ADR-069 §1), puts the next one in the
// same player and plays it, then has the screen follow (ADR-073 §1-§3).
//
// Dependencies point downward: appStorage (audio time + heard ranges +
// persist hint + continuous/book-order settings), data-fetch.js (the books list
// and the next chapter's text), window.readingProgress (counts a chapter heard
// to the end) and window.bibleAudioCache (ADR-016 LRU). The two upward edges go
// through the window facade, because importing routing.js would close a cycle
// (routing → views → audio-player → audio-engine): window.replaceRoute
// (routing.js) draws the chapter the screen follows to, window.routeSeq
// (routing.js) tells whether the user has started another route since, and
// window.userBusy (app.js) tells when that move must wait.

import { getBooksCache, loadChapter, loadPrologue } from "./data-fetch.js";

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
  loadAudioContinuous, loadBookOrder,
} = window.appStorage;

const DATA_DIR = "/data";
const AUDIO_MANIFEST_URL = `${DATA_DIR}/audio-manifest-v2.json`; // 16-hex hashes; only the keys are read (ADR-021 §2)
// On a Wi-Fi with no internet a request can hang for a long time; past this, the list is unreadable (audio-player.js
// waits as long for the same list).
const NETWORK_WAIT_MS = 5000;
// How often a move the user's work holds back is tried again (ADR-073 §3).
const MOVE_RETRY_MS = 1000;

/** The chapter's mp3 path ("/data/audio/gen-1.mp3"), the one URL the player, the bar and the prefetch all use. @param {AudioSpot} spot @returns {string} */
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
/** @type {ReadonlySet<string> | null} The audio manifest's keys once read (audioKeys); the list does not change while the app runs. */
let _keys = null;
/** @type {Promise<ReadonlySet<string> | null> | null} The read in flight, shared by its callers. */
let _keysReading = null;
/** @type {AudioSpot | null} The chapter the screen is to follow the player to; null while no move waits (_follow). */
let _moveTo = null;
/** @type {ReturnType<typeof setInterval> | null} Tries a move the user's work holds back again (_tryMove). */
let _moveTimer = null;
/** @type {string | null} The attached chapter whose next chapter was prefetched already ("gen-1"); one prefetch per attached chapter. */
let _prefetchedFor = null;
/** @type {AbortController | null} Stops the prefetch in flight when the chapter is let go of (detach). */
let _prefetchCtl = null;
/** Set from the start of go() until the next chapter's play() settles: the pause and play it brings are not the user's (advancing). */
let _advancing = false;
/** Numbers the advances, so that the late settle of an older one leaves a newer one's flag alone, and an advance a newer
 * one or a press of the user's replaced does not go on once the audio list comes (go). */
let _advanceSeq = 0;
/**
 * The router's route count (window.routeSeq, ADR-031) of the screen the attached chapter belongs to: taken when the bar
 * puts a chapter in (attach, called while a route draws that chapter) and when the engine starts its own route (_tryMove).
 * A route started since then that the engine did not start is the user going elsewhere (a link, back, a tab): the
 * screen is not moved over it, and no advance starts (_userRouted).
 */
let _screenRoute = 0;
/** Set once the attached chapter was asked to play (a play() the player ran, or the advance to it); a chapter put in clears it (playAsked). */
let _playAsked = false;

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

/** Count the attached chapter, which has just ended, as read when it was heard enough (ADR-069 §1). */
function _countHeard() {
  if (!_spot) return;
  const { bookId, chapter } = _spot;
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

function _onEnded() {
  if (!_spot) return;
  clearAudioTime();
  // 앞 장을 먼저 세고 다음 장으로 넘어간다. 화면이 다음 장으로 옮겨 가면 앞 장의 화면이 닫혀 그 장을 세지 못한다(ADR-073 §3, ADR-069 §1).
  // 연속 재생을 끄면 지금처럼 한 장이 끝나면 멈춘다(ADR-073 §1)
  _countHeard();
  if (loadAudioContinuous()) go(1, true);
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
    _playAsked = true;
    // Touch LRU metadata + opportunistically request persisted storage on
    // first play after install (value moment, ADR-016 §F).
    const absUrl = new URL(mp3Path(_spot), location.href).href;
    window.bibleAudioCache?.touch(absUrl).catch(() => {});
    _maybeRequestPersist();
    // Read the audio list now, so the chapter's end finds it known and go() plays the next chapter straight from `ended`.
    if (!_keys) audioKeys();
  });
  audio.addEventListener("playing", _prefetchNext);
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
  // A chapter whose mp3 failed plays nothing for the screen to follow, so a move not made yet is dropped and the screen
  // stays on the chapter it shows; the bar shows the notice and empties the player (audio-player.js). A move made before
  // the error leaves the screen on the failed chapter, whose own bar shows the notice. Either way no move comes later.
  audio.addEventListener("error", _dropMove);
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

// ── Lock screen (ADR-073 §5) ──

let _sessionReady = false;

/** @returns {MediaSession | null} null where the browser has no Media Session API */
function _mediaSession() {
  return "mediaSession" in navigator && typeof MediaMetadata === "function" ? navigator.mediaSession : null;
}

/** Name the attached chapter on the lock screen, and register the buttons the first time. */
function _showOnLockScreen() {
  const session = _mediaSession();
  if (!session || !_spot) return;
  const book = getBooksCache()?.find((b) => b.id === _spot?.bookId);
  if (book) {
    const title = _spot.chapter === 0 ? `${book.name_ko} 머리말` : window.appHelpers.chapterLabel(book, _spot.chapter);
    session.metadata = new MediaMetadata({ title, artist: "공동번역성서" });
  } else {
    // A book the list does not know: no name for it, and the chapter let go of must not stay named.
    session.metadata = null;
  }
  if (_sessionReady) return;
  _sessionReady = true;
  // The handlers stay registered after detach(): they act only while a chapter is attached (element() is null otherwise),
  // and registering again on every chapter would only repeat the same calls.
  // 앞 장과 다음 장 단추는 연속 재생 설정과 상관없이 그 장으로 옮기고 재생한다(설계 continuous-audio §3).
  const handlers = /** @type {[MediaSessionAction, () => void][]} */ ([
    // Through the engine like the bar's own button, so the bar announces the press and the cache is touched.
    ["play", () => { if (element()?.paused) toggle(); }],
    ["pause", () => { if (element() && !element()?.paused) toggle(); }],
    ["previoustrack", () => go(-1)],
    ["nexttrack", () => go(1)],
  ]);
  for (const [action, handler] of handlers) {
    try { session.setActionHandler(action, handler); } catch { /* an action this browser does not know */ }
  }
}

/**
 * Put the chapter the screen draws in the player, paused (the bar calls this while a route draws the chapter). The
 * chapter already attached is left as it is, so drawing it again does not cut its sound; another chapter is let go
 * first.
 * @param {string} bookId @param {number} chapter  0 is a book's prologue
 */
function attach(bookId, chapter) {
  _screenRoute = window.routeSeq?.() ?? 0;
  _put(bookId, chapter);
}

/**
 * Put a chapter in the player, paused, unless it is there already (attach, and the advance to the next chapter).
 * @param {string} bookId @param {number} chapter
 */
function _put(bookId, chapter) {
  if (_spot && _spot.bookId === bookId && _spot.chapter === chapter) return;
  // The screen no longer follows the chapter let go of (ADR-073 §3).
  _dropMove();
  _release();
  const audio = _player();
  _spot = { bookId, chapter };
  _heardDone = false;
  _playAsked = false;
  _prefetchedFor = null;
  _resumeAt = loadAudioTime(bookId, chapter);
  // Always preload metadata so total duration is visible before first play.
  // ADR-016 excludes preload accesses from LRU, so this does not pollute cache signals.
  audio.preload = "metadata";
  audio.src = mp3Path(_spot);
  _showOnLockScreen();
}

/** Let go of the attached chapter and empty the player; no chapter is attached afterwards. */
function detach() {
  // Leaving the chapter screen, or the bar's notice for an mp3 that failed: a move still waiting is dropped (ADR-073 §3).
  _dropMove();
  _advancing = false;
  _abortPrefetch();
  const session = _mediaSession();
  if (session) session.metadata = null;
  if (!_audio || !_spot) return;
  _release();
  _spot = null;
  _audio.removeAttribute("src");
  _audio.load();   // drops the old mp3's fetch and resets the element
}

// ── Continuous playback (ADR-073 §1-§3) ──

/**
 * The audio manifest's keys ("audio/gen-1.mp3"), read once and kept. Cache Storage's copy first (sw.js keeps it and
 * manifest-sync refreshes it at boot), the network only when no cache holds it: the same order as audio-player.js
 * `audioListed`. null when the list cannot be read; a later call tries again.
 * @returns {Promise<ReadonlySet<string> | null>}
 */
function audioKeys() {
  if (_keys) return Promise.resolve(_keys);
  if (!_keysReading) {
    _keysReading = _readKeys().then((keys) => {
      _keys = keys;
      _keysReading = null;
      return keys;
    });
  }
  return _keysReading;
}

/** @returns {Promise<ReadonlySet<string> | null>} never rejects */
async function _readKeys() {
  /** @param {Response} res @returns {Promise<ReadonlySet<string> | null>} */
  const keysOf = async (res) => {
    if (!res.ok) return null;
    const manifest = await res.json();
    const entries = manifest && manifest.entries;
    return typeof entries === "object" && entries !== null ? new Set(Object.keys(entries)) : null;
  };
  try {
    /** @type {Response | undefined} */
    let cached;
    try {
      cached = await caches.match(AUDIO_MANIFEST_URL);
    } catch { /* no Cache Storage (insecure context, some private modes): ask the network */ }
    if (cached) return await keysOf(cached);
    // The limit covers the body too: fetch() settles once the headers are in (audio-player.js `_fetchWithin`).
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), NETWORK_WAIT_MS);
    try {
      return await keysOf(await fetch(AUDIO_MANIFEST_URL, { signal: ctl.signal }));
    } finally {
      clearTimeout(timer);
    }
  } catch {
    return null;
  }
}

function _abortPrefetch() {
  _prefetchCtl?.abort();
  _prefetchCtl = null;
}

/**
 * Fetch the next chapter's mp3 and text while this one plays, once per attached chapter, so that the chapter change
 * (continuous play, the next-chapter buttons) has them at hand even on a bad connection (ADR-073 §2).
 * 한 장만 앞서 받는다: 그 다음 장은 그 장이 재생될 때 받는다(ADR-016의 캐시 상한을 지킨다). 미리 받기는 재생으로 치지 않으므로
 * 캐시의 마지막 재생 시각(`bibleAudioCache.touch`)을 갱신하지 않는다(ADR-016, ADR-073 §2). 연속 재생이 꺼져 있어도 받는다.
 * Every failure is silent: the chapter is fetched again when it is really needed.
 */
async function _prefetchNext() {
  const from = _spot;
  if (!from) return;
  const key = `${from.bookId}-${from.chapter}`;
  if (_prefetchedFor === key) return;
  _prefetchedFor = key;
  _abortPrefetch();
  const ctl = new AbortController();
  _prefetchCtl = ctl;
  try {
    const listed = await audioKeys();
    const books = getBooksCache();
    if (ctl.signal.aborted || !books) return;
    const next = stepChapter(books, loadBookOrder(), from, 1, listed);
    if (!next) return;
    // The text is fetched alongside the mp3 (loadChapter takes no signal; a late result is only cached).
    (next.chapter === 0 ? loadPrologue(next.bookId) : loadChapter(next.bookId, next.chapter)).catch(() => {});
    const src = mp3Path(next);
    if (await caches.match(src, { ignoreVary: true })) return;
    // Through the service worker, which saves the copy in the audio cache once the body is whole.
    const res = await fetch(src, { signal: ctl.signal });
    if (res.ok) await res.arrayBuffer();
  } catch { /* offline, aborted, or no Cache Storage: nothing to do */ }
}

/**
 * Play the chapter `step` away from the attached one in this same player, then have the screen follow it. The order is
 * stepChapter's: the 외경 setting's book order, chapters with no recording skipped (ADR-073 §2). With no such chapter
 * (the first chapter of 창세기 going back, the last of 요한의 묵시록 going on, or no books list) the player stays as it
 * is: a lock-screen button with nowhere to go leaves the chapter playing, and a chapter that ended stays stopped.
 * @param {1 | -1} step
 * @param {boolean} [ended]  the attached chapter has just played to its end (`ended`), rather than a button was pressed
 */
function go(step, ended = false) {
  const audio = _audio;
  const from = _spot;
  if (!audio || !from) return;
  // Set at once: the bar's `ended` listener runs right after this one and must see that the player goes on.
  const seq = ++_advanceSeq;
  _advancing = true;
  const settled = () => { if (seq === _advanceSeq) _advancing = false; };
  /** @param {ReadonlySet<string> | null} listed */
  const playNext = (listed) => {
    // While the list was read a newer advance or a press of the user's took over (toggle, seek), the player took another
    // chapter or none, or the user started a route to another screen: that newer choice stands. (A next chapter started
    // on the way to that screen would sound only until the screen puts its own chapter in the player.)
    if (seq !== _advanceSeq || _spot !== from || _userRouted()) {
      settled();
      return;
    }
    const books = getBooksCache();
    const next = books ? stepChapter(books, loadBookOrder(), from, step, listed) : null;
    if (!next) {
      settled();
      // The browser has already stopped a chapter that ended; this only makes sure. 창세기 1장에서 잠금 화면의 앞 장 단추를
      // 눌러도 듣던 장을 멈추지 않는다(최종 리뷰 2026-12-09).
      if (ended) audio.pause();
      return;
    }
    _put(next.bookId, next.chapter);
    // Asked for before play(), so an error play() brings drops the move however soon it comes (the error listener).
    _follow(next);
    // Before play(): a source already known to be bad refuses it with no `play` event.
    _playAsked = true;
    // play() settles once the chapter plays, or when it is refused, interrupted or fails; the refusal leaves the player
    // paused and its bar showing so, and a load failure is the error listener's.
    audio.play().then(settled, settled);
  };
  // No wait when the list is known (read on the first play): on iOS the same player went on to the next chapter on a
  // locked screen with play() straight from `ended` (설계 continuous-audio §7).
  if (_keys) playNext(_keys);
  else audioKeys().then(playNext);
}

/**
 * Have the screen follow the player to `to` (ADR-073 §3): fetch its text first, then replace the address (no history
 * entry per chapter) and draw it, at once or once the user's work is done (_tryMove).
 * 본문을 받지 못하면 화면은 앞 장에 두고 소리는 이어 간다. 실패 화면은 장 화면이 아니라서 재생을 멈춘다(views.js `commitBookTitle`이
 * `hideAudioBar`를 호출한다). 비행기 모드로 잠드는 경우다(설계 continuous-audio §3).
 * @param {AudioSpot} to
 */
function _follow(to) {
  _dropMove();
  _moveTo = to;
  // loadChapter takes no signal; a text that comes after the move was dropped is only ignored.
  const text = to.chapter === 0 ? loadPrologue(to.bookId) : loadChapter(to.bookId, to.chapter);
  text.then(() => {
    if (_moveTo !== to) return;   // dropped, or a newer move took its place, while the text came
    if (!_tryMove()) _moveTimer = setInterval(_tryMove, MOVE_RETRY_MS);
  }, () => {
    if (_moveTo === to) _dropMove();
  });
}

/**
 * Make the waiting move unless the user has something in progress; tried again every MOVE_RETRY_MS while held back.
 * @returns {boolean} false while the move must wait
 */
function _tryMove() {
  const to = _moveTo;
  if (!to) return true;
  // 사용자가 다른 화면으로 가기 시작했으면 옮기지 않는다. 라우터는 시작하자마자 절 고르기를 끝내고 열린 창을 닫은 뒤 그 장의 본문을
  // 기다리므로, 그동안은 하던 일이 없는 것으로 보인다. 그때 주소를 바꿔 쓰면 사용자가 연 화면을 버린다(최종 리뷰 2026-12-09).
  if (_userRouted()) {
    _dropMove();
    return true;
  }
  // 하던 일(열린 창, 고른 절과 북마크, 찾지 않은 검색어)이 있으면 소리만 다음 장으로 넘어가고 화면은 그 일이 끝날 때 옮긴다. 라우터는
  // 화면을 옮기며 열린 창을 닫고 절 고르기를 끝내, 쓰던 글이 사라진다(ADR-073 §3, 자동 업데이트를 미루는 때와 같다. ADR-067 §2)
  if (window.userBusy?.()) return false;
  _dropMove();
  const path = spotPath(to);
  // Already there (the user opened that chapter while the move waited): drawing it again would only reset the scroll.
  if (location.pathname !== path) {
    window.replaceRoute?.(path);
    // The route just started (route() takes its number before its first await) is the engine's own.
    _screenRoute = window.routeSeq?.() ?? 0;
  }
  return true;
}

/** @returns {boolean} whether a route the engine did not start has begun since the attached chapter's screen was drawn */
function _userRouted() {
  return (window.routeSeq?.() ?? 0) !== _screenRoute;
}

/** Forget the waiting move and stop trying it again. */
function _dropMove() {
  _moveTo = null;
  if (_moveTimer !== null) {
    clearInterval(_moveTimer);
    _moveTimer = null;
  }
}

/**
 * Is the player moving on to another chapter by itself (go(): after `ended`, or the lock screen's buttons)? The bar does
 * not announce the pause and play this brings.
 * 스크린 리더를 쓰는 분이 장마다 소리 위로 「일시정지」와 「재생」을 듣지 않게 한다. 넘어갈 때의 일시정지와 재생은 알리지 않는다.
 * 사용자가 누른 재생과 일시정지, 장 끝에서 재생이 멈춘 것은 알린다(ADR-073 §3, 2026-12-09).
 * @returns {boolean}
 */
function advancing() {
  return _advancing;
}

/**
 * Was the attached chapter asked to play (the user's press, or the player moving on to it)? An mp3 that fails after that
 * stops a sound the listener was hearing or waiting for; one that fails while the chapter only loads for its screen does
 * not (audio-player.js announces the first only).
 * @returns {boolean}
 */
function playAsked() {
  return _playAsked;
}

/** @returns {HTMLAudioElement | null} the player while a chapter is attached */
function element() {
  return _spot ? _audio : null;
}

/** @returns {AudioSpot | null} the attached chapter */
function spot() {
  return _spot ? { ..._spot } : null;
}

/**
 * The user's press (the bar's button, the lock screen, the space key) stops an advance still waiting for the audio list:
 * playing the chapter that ended again, or moving in it, is the user's choice, and the late list must not cut it by moving
 * on (known-issues §116). The press is announced even while the next chapter is still loading.
 */
function _userTakesOver() {
  _advanceSeq++;
  _advancing = false;
}

function toggle() {
  const audio = element();
  if (!audio) return;
  _userTakesOver();
  if (audio.paused) {
    audio.play();
  } else {
    audio.pause();
  }
}

/** @param {number} sec */
function seek(sec) {
  const audio = element();
  if (!audio) return;
  _userTakesOver();
  audio.currentTime = sec;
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

export { mp3Path, attach, detach, element, spot, toggle, seek, setRate, savePosition, go, audioKeys, advancing, playAsked };
