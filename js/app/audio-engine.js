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
// and the next chapter's text), audio-timer.js (the timer, ADR-073 §4),
// window.readingProgress (counts a chapter
// heard to the end) and window.bibleAudioCache (ADR-016 LRU). The two upward edges go
// through the window facade, because importing routing.js would close a cycle
// (routing → views → audio-player → audio-engine): window.replaceRoute
// (routing.js) draws the chapter the screen follows to, window.routeSeq
// (routing.js) tells whether the user has started another route since, and
// window.userBusy (app.js) tells when that move must wait.

import { getBooksCache, loadChapter, loadPrologue } from "./data-fetch.js";
import { startTimer, stopTimer, timerEndsAt, timeIsUp, checkTimer, playStarted, pausedByTimer, timerLeftSec } from "./audio-timer.js";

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
  const spots = bibleLine(books, bookOrder);
  let i = spots.findIndex((s) => s.bookId === spot.bookId && s.chapter === spot.chapter);
  if (i < 0) return null;
  // Walk one spot at a time; the loop ends at either end of the list, so it cannot run forever.
  for (i += step; i >= 0 && i < spots.length; i += step) {
    if (!listed || listed.has(audioKey(spots[i]))) return spots[i];
  }
  return null;
}

/**
 * Every Bible chapter in continuous playback's order (`playOrder`), a book with a prologue having chapter 0 before
 * chapter 1. Continuous playback (`stepChapter`) and the chapter screen's reading line (`readingLine`) share it, so the
 * Bible part of the two orders is the same.
 * @param {readonly BookEntry[]} books
 * @param {"canonical" | "vulgate"} bookOrder
 * @returns {AudioSpot[]}
 */
function bibleLine(books, bookOrder) {
  /** @type {AudioSpot[]} */
  const spots = [];
  for (const b of playOrder(books, bookOrder)) {
    for (let chapter = b.has_prologue ? 0 : 1; chapter <= b.chapter_count; chapter++) spots.push({ bookId: b.id, chapter });
  }
  return spots;
}

/**
 * A book's chapters in the order its list shows them. books.json's `chapter_order` (the canticles: 성모 마리아 송가 first, 사용자
 * 결정 2026-12-24, ADR-047 §6) when it holds every chapter 1..chapter_count once; otherwise 1..chapter_count, so data an
 * old or broken build wrote never hides or repeats a chapter. The reading line takes the liturgical books' order from
 * here, so this is where it is decided which canticle follows 전례시편 150편 and which one ends the line (ADR-099 §2).
 * The prologue is not in it.
 * @param {{ chapter_count: number, chapter_order?: unknown }} book
 * @returns {number[]}
 */
function chapterOrder(book) {
  const count = Number.isSafeInteger(book.chapter_count) && book.chapter_count > 0 ? book.chapter_count : 0;
  const plain = Array.from({ length: count }, (_, i) => i + 1);
  const order = book.chapter_order;
  if (!Array.isArray(order) || order.length !== count) return plain;
  const seen = new Set(order);
  return seen.size === count && plain.every((n) => seen.has(n)) ? order.slice() : plain;
}

/**
 * Every chapter in reading order (ADR-099 §2): the Bible in continuous playback's order (`bibleLine`), then the liturgical books — the prayer book's psalter and canticles — in books.json's order, each in the
 * order its list shows (`chapterOrder`). They follow the Bible rather than sit among its books (ADR-037 §3): 요한의
 * 묵시록 22장 is followed by 전례시편 1편 (사용자 결정 2026-12-24, 이슈 #1113).
 * @param {readonly BookEntry[]} books
 * @param {"canonical" | "vulgate"} bookOrder
 * @returns {AudioSpot[]}
 */
function readingLine(books, bookOrder) {
  const spots = bibleLine(books, bookOrder);
  for (const b of books.filter((x) => x.division === "liturgical")) {
    for (const chapter of chapterOrder(b)) spots.push({ bookId: b.id, chapter });
  }
  return spots;
}

/**
 * The chapter the chapter screen's ‹ › and arrow keys go to (ADR-099 §2): the reading line (`readingLine`), with nothing
 * skipped — a chapter with no recording is still a chapter to read. null at either end of the line (창세기 1장, the last
 * canticle) or for a chapter not in it. Continuous playback keeps to the Bible (`stepChapter`), so it never follows a
 * ‹ › into the psalter.
 * @param {readonly BookEntry[]} books
 * @param {"canonical" | "vulgate"} bookOrder
 * @param {AudioSpot} spot
 * @param {1 | -1} step
 * @returns {AudioSpot | null}
 */
function readingStep(books, bookOrder, spot, step) {
  const line = readingLine(books, bookOrder);
  const i = line.findIndex((s) => s.bookId === spot.bookId && s.chapter === spot.chapter);
  return i < 0 ? null : line[i + step] ?? null;
}
// ── END CHAPTER_STEP ──

// ── BEGIN LOOP_WRAP ──
// The player repeats (`loop`) while the next chapter is to follow, so the chapter never ends by itself (ADR-073 §6).
/** Within this many seconds of the end, the playhead counts as having reached the end. */
const WRAP_END_SEC = 1.5;
/** Within this many seconds of the start, the playhead counts as back at the start. */
const WRAP_START_SEC = 1;

/**
 * Has a repeating player just gone from its end back to its start? `last` is where the playhead was at the previous look,
 * moved on by the time played since (so a `timeupdate` that came late on a locked screen does not hide the end), `now`
 * the playhead now. A move the user made is not one: the engine records its target as the previous look first.
 * @param {number} last @param {number} now @param {number} duration
 * @returns {boolean}
 */
function loopWrapped(last, now, duration) {
  return Number.isFinite(duration) && duration > WRAP_END_SEC + WRAP_START_SEC
    && last >= duration - WRAP_END_SEC && now <= WRAP_START_SEC;
}
// ── END LOOP_WRAP ──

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
/** The playhead at the previous `timeupdate`, or where the engine last moved it: loopWrapped compares the playhead with it. */
let _lastTime = 0;
/** performance.now() when _lastTime was taken. */
let _lastAt = 0;
/** Set while the player waits for data in the middle of playing (`waiting` to `playing`): that time is not played. */
let _stalled = false;
/**
 * Set when the timer stopped playback and put the next chapter in: the screen follows it, and the router announces that
 * chapter's title as it draws it, which would replace the stop's announcement. The stop is announced after the title
 * once the screen is drawn (attach), or at once when the screen does not move now (_sayStop, ADR-073 §4).
 */
let _stopToSay = false;

// ── BEGIN PLAY_LOG ──
// 재생 기록. 재생 모듈이 한 일과 플레이어와 페이지의 사건을 시각과 함께 적는다. 실제 아이폰의 홈 화면 앱에서 잠긴 채 다음 장의
// 소리가 나지 않은 일(known-issues §119)의 원인을 찾으려고 dev에만 넣었고, 운영에서도 쓰도록 설정 「디버그 모드」를 켠 동안에만 적게
// 했다(ADR-077 §3). 앱을 다시 불러와도 남도록 기기 저장소에 적고, 「디버그 모드」를 끄면 지운다. 설정의 「보내기」가 이 기록을 진단
// 정보에 담고(ADR-077 §4), 「지우기」가 지운다.
const LOG_KEY = "bible-audio-log";
// About 300 KB of text. A chapter change writes about 15 lines and a beat comes every 30 s, about 210 lines an hour: a
// night of listening fits.
const LOG_MAX = 3000;
const LOG_BEAT_MS = 30000;
let _logOn = window.appStorage?.loadDebug?.() ?? false;
/** @type {string[] | null} The lines kept so far: this page's copy, used only when storage cannot be read or written. */
let _logCache = null;
// Marks this page's lines: an old page still alive (bfcache, or a page left playing) writes to the same key.
const _logPage = Math.random().toString(36).slice(2, 6);
/** When the engine itself last moved the playhead (seek, resume); a `seeking` long after it came from elsewhere (the lock screen's ±10 s buttons). */
let _appSeekAt = 0;

/** @returns {string[]} */
function _logLines() {
  // Read again on every line: another page of the app (an old one kept alive, the very case this log is for) writes the
  // same key, and a copy held since this page's first line would overwrite its lines.
  try {
    const kept = JSON.parse(localStorage.getItem(LOG_KEY) || "[]");
    if (Array.isArray(kept)) _logCache = kept;
  } catch { /* unreadable: keep this page's copy */ }
  return _logCache ??= [];
}

/** The player in a few words: the chapter in it, time/length, running state, ready and network states. */
function _playerState() {
  const a = _audio;
  if (!a) return "플레이어 없음";
  const where = _spot ? `${_spot.bookId}-${_spot.chapter}` : a.currentSrc ? `장 없음(${a.currentSrc.split("/").pop()})` : "장 없음";
  const run = a.ended ? "끝" : a.paused ? "멈춤" : "재생";
  const length = Number.isFinite(a.duration) ? a.duration.toFixed(1) : "?";
  return `${where} ${a.currentTime.toFixed(1)}/${length} ${run} r${a.readyState} n${a.networkState}${a.error ? ` 오류${a.error.code}` : ""}`;
}

/** @param {string} what @param {string} [detail] */
function _log(what, detail = "") {
  if (!_logOn) return;
  const d = new Date();
  const time = `${d.toTimeString().slice(0, 8)}.${String(d.getMilliseconds()).padStart(3, "0")}`;
  const shown = document.visibilityState === "visible" ? "보임" : "가려짐";
  const lines = _logLines();
  lines.push(`${time} [${_logPage}] ${what}${detail ? ` ${detail}` : ""} | ${_playerState()} | ${shown}`);
  if (lines.length > LOG_MAX) lines.splice(0, lines.length - LOG_MAX);
  try { localStorage.setItem(LOG_KEY, JSON.stringify(lines)); } catch { /* storage full or blocked: the line stays in memory */ }
}

/** @returns {string} what the iPhone's audio session is set to and doing ("playback/active"), or "없음" */
function _audioSessionState() {
  const session = /** @type {any} */ (navigator).audioSession;
  return session ? `${session.type}/${session.state}` : "없음";
}

/** @returns {string} the log with the state now on top, as text to paste into a report */
function _logReport() {
  const a = _audio;
  const ms = _mediaSession();
  const standalone = matchMedia("(display-mode: standalone)").matches || /** @type {any} */ (navigator).standalone === true;
  const version = window.appHelpers.versionFooter(window.appVersion, window.appBuild, location.hostname).label;
  const head = [
    `재생 기록 ${version} ${new Date().toISOString()}`,
    `기기: ${navigator.userAgent}`,
    `홈 화면 앱: ${standalone ? "예" : "아니오"}, 화면: ${document.visibilityState}, 주소: ${location.pathname}`,
    `소리 세션: ${_audioSessionState()}, 잠금 화면: ${ms?.metadata?.title ?? "이름 없음"} ${ms?.playbackState ?? ""}`,
    `재생 모듈: 장 ${_spot ? `${_spot.bookId}-${_spot.chapter}` : "없음"}, 옮길 장 ${_moveTo ? `${_moveTo.bookId}-${_moveTo.chapter}` : "없음"}, `
      + `넘어가는 중 ${_advancing}, 넘어가기 번호 ${_advanceSeq}, 경로 번호 ${_screenRoute}/${window.routeSeq?.() ?? "?"}`,
    a ? `플레이어: ${a.currentSrc || "소스 없음"} ${_playerState()} 속도 ${a.playbackRate}/${a.defaultPlaybackRate}` : "플레이어: 없음",
    "",
    "기록(오래된 것부터):",
  ];
  return head.concat(_logLines()).join("\n");
}

/** The first line of a page's log, or of the log from the moment 「디버그 모드」 was turned on. @param {string} what */
function _logStart(what) {
  const nav = /** @type {PerformanceNavigationTiming | undefined} */ (performance.getEntriesByType("navigation")[0]);
  const ios = navigator.userAgent.match(/OS (\d+)_(\d+)/);
  _log(what, `${nav?.type ?? "?"} ${location.pathname} iOS ${ios ? `${ios[1]}.${ios[2]}` : "아님"} 소리 세션 ${_audioSessionState()}`);
}

function _logClear() {
  _logCache = [];
  try { localStorage.removeItem(LOG_KEY); } catch { /* blocked: nothing kept */ }
}

// The listeners stay on whatever the setting: each line checks it (`_log`), so turning 「디버그 모드」 on starts the log at
// once without a reload. Off stops it and clears what was kept (ADR-077 §3).
if (_logOn) _logStart("앱 시작");
document.addEventListener("visibilitychange", () => _log(document.visibilityState === "visible" ? "화면 보임" : "화면 가려짐"));
window.addEventListener("pagehide", (e) => _log("페이지 떠남", e.persisted ? "보관" : ""));
// A page kept in the back-forward cache heard no storage event while it was there: it reads the setting again first, so
// a page restored after 「디버그 모드」 was turned off elsewhere writes nothing (ADR-077 §3).
window.addEventListener("pageshow", (e) => {
  if (!e.persisted) return;
  _logFollow(window.appStorage?.loadDebug?.() ?? false);
  _log("페이지 되살아남");
});
document.addEventListener("freeze", () => _log("페이지 얼림"));
document.addEventListener("resume", () => _log("페이지 풀림"));
/** @type {any} */ (navigator).audioSession?.addEventListener?.("statechange", () => _log("소리 세션 바뀜", _audioSessionState()));
// A line every 30 s while the player runs: a gap between them is a time the page's script did not run. Only while the
// log is on.
/** @type {ReturnType<typeof setInterval> | undefined} */
let _logBeat;
function _logBeatFollow() {
  clearInterval(_logBeat);
  _logBeat = _logOn ? setInterval(() => { if (_audio && !_audio.paused) _log("재생 중"); }, LOG_BEAT_MS) : undefined;
}
_logBeatFollow();
/** Follow 「디버그 모드」: on starts the log with a line, off stops it and clears what was kept. @param {boolean} on */
function _logFollow(on) {
  if (on === _logOn) return;
  _logOn = on;
  _logBeatFollow();
  if (on) _logStart("디버그 모드 켬");
  else _logClear();
}
window.appStorage?.watchDebug?.(_logFollow);
window.audioLog = { note: _log, report: _logReport, clear: _logClear };

/** Log the player's events, before the engine's own listeners act on them. @param {HTMLAudioElement} audio */
function _logPlayer(audio) {
  const types = ["loadstart", "loadedmetadata", "canplay", "play", "playing", "waiting", "stalled", "pause", "ended",
    "seeking", "seeked", "ratechange", "emptied", "abort", "error"];
  for (const type of types) {
    audio.addEventListener(type, () => {
      const notOurs = type === "seeking" && Date.now() - _appSeekAt > 1000;
      _log(`플레이어 ${type}`, notOurs ? "앱이 시키지 않은 이동" : "");
    });
  }
}
// ── END PLAY_LOG ──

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
  _log("장 끝", loadAudioContinuous() ? "연속 재생" : "연속 재생 꺼짐");
  clearAudioTime();
  // 앞 장을 먼저 세고 다음 장으로 넘어간다. 화면이 다음 장으로 옮겨 가면 앞 장의 화면이 닫혀 그 장을 세지 못한다(ADR-073 §3, ADR-069 §1).
  // 연속 재생을 끄면 지금처럼 한 장이 끝나면 멈춘다(ADR-073 §1). 타이머의 시간이 지났으면 타이머로 멈춘 것이다(ADR-073 §4)
  _countHeard();
  if (loadAudioContinuous()) go(1, true);
  else if (timeIsUp()) _timerStop("장 끝(연속 재생 꺼짐)");
}

// 장이 저절로 끝나면 아이폰의 홈 화면 앱은 오디오 세션을 닫고, 화면이 잠겨 있으면 다시 열지 못한다. 넘어간 장은 재생 중으로
// 보이지만 소리가 나지 않고 앱이 멈춘다(dev의 재생 기록 2026-12-09). 그래서 다음 장이 있으면 플레이어를 반복 재생으로 두어 끝나지
// 않게 하고, 처음으로 돌아가는 순간 다음 장으로 넘긴다. 끝나기 조금 전에 넘기면 끝의 무음이 짧은 장의 마지막 말소리를 자른다
// (ADR-073 §6, 2026-12-10).

/** Within this many seconds of the end, whether the player repeats is decided again: the 연속 재생 setting may have changed. */
const LOOP_CHECK_SEC = 10;

/** @returns {boolean} whether the attached chapter is to hand over to the next one: continuous play on, the list known, a next chapter */
function _nextFollows() {
  if (!_spot || !_keys || !loadAudioContinuous()) return false;
  const books = getBooksCache();
  return !!books && stepChapter(books, loadBookOrder(), _spot, 1, _keys) !== null;
}

/** Repeat the attached chapter while the next one is to follow; otherwise let it end and stop there. @param {HTMLAudioElement} audio */
function _setLoop(audio) {
  // A recording too short to tell its end from its start would repeat for ever.
  const loop = _nextFollows() && audio.duration > WRAP_END_SEC + WRAP_START_SEC;
  if (audio.loop === loop) return;
  audio.loop = loop;
  _log("반복 재생", loop ? "켬" : "끔");
}

/** @param {number} time  where the playhead is, or where the engine is about to move it */
function _markPlayhead(time) {
  _lastTime = time;
  _lastAt = performance.now();
}

/** If the repeating player has just gone back to its start, hand over to the next chapter. @param {HTMLAudioElement} audio */
function _handOffIfWrapped(audio) {
  if (!_spot || !audio.loop) return;
  const played = audio.paused || _stalled ? 0 : (performance.now() - _lastAt) / 1000 * audio.playbackRate;
  if (!loopWrapped(_lastTime + played, audio.currentTime, audio.duration)) return;
  _markPlayhead(audio.currentTime);   // `seeking` and the `timeupdate` after it see the same wrap
  _log("장 끝(반복 재생이 처음으로 돌아옴)");
  // As at a chapter's end (_onEnded): count it before the screen leaves it, then go on in this same event.
  _countHeard();
  const from = _spot;
  // With the timer's time up, go() puts the next chapter in without playing it (ADR-073 §4).
  go(1, true);
  // No next chapter was put in (the user started a route elsewhere, or none was found): stop here as at a chapter's end,
  // rather than let the repeat play the chapter again from its start. With the timer's time up that stop is the timer's.
  if (_spot === from) {
    audio.loop = false;
    if (timeIsUp()) _timerStop("넘기지 못하고 멈춤");
    audio.pause();
  }
  // Letting go of the chapter (go → _put → _release) saved its place at the start the loop went back to; it was heard to
  // the end, and that place would reopen it there.
  clearAudioTime();
}

/**
 * The player, made on first use with the listeners that keep the heard ranges and the saved position. They stay for
 * the element's lifetime and act on whichever chapter is attached; the bar adds its own listeners (audio-player.js).
 * @returns {HTMLAudioElement}
 */
function _player() {
  if (_audio) return _audio;
  const audio = new Audio();
  _logPlayer(audio);
  audio.addEventListener("play", () => {
    // Every play, also the lock screen's: a stop of the timer's is over (the bar announces pauses again), and is no
    // longer to be announced.
    playStarted();
    _stopToSay = false;
    if (!_spot) return;
    _markPlayhead(audio.currentTime);   // the time paused does not count as played (_handOffIfWrapped)
    _playAsked = true;
    // Touch LRU metadata + opportunistically request persisted storage on
    // first play after install (value moment, ADR-016 §F).
    const absUrl = new URL(mp3Path(_spot), location.href).href;
    window.bibleAudioCache?.touch(absUrl).catch(() => {});
    _maybeRequestPersist();
    // Read the audio list now: the chapter's end needs it known to go on at once, and whether to repeat depends on it.
    const playing = _spot;
    audioKeys().then(() => { if (_spot === playing) _setLoop(audio); });
  });
  audio.addEventListener("playing", () => {
    // A stall's wait is not played time (_handOffIfWrapped): count from where the player starts again.
    if (_stalled) {
      _stalled = false;
      _markPlayhead(audio.currentTime);
    }
    _prefetchNext();
  });
  // A wait for data while playing, not one a seek brings (the repeat's wrap is a seek, and is caught on `seeking`).
  audio.addEventListener("waiting", () => {
    if (!_spot || audio.seeking || audio.paused) return;
    _stalled = true;
    _markPlayhead(audio.currentTime);
  });
  audio.addEventListener("pause", () => {
    _flushHeard();
    // Save the position now, not only when the 1 s timer below fires: an update that reloads the page right after the
    // app is hidden (ADR-067 §2 does not wait for paused audio) would drop the timer and lose the place.
    savePosition();
    // 시간이 지난 뒤 사용자가 일시정지하면(잠금 화면, 전화가 끊은 것도) 타이머를 끈다. 그 사람은 깨어 있다(ADR-073 §4). 장 끝의
    // 멈춤, 넘어가며 생기는 멈춤, 타이머의 멈춤은 사용자의 일시정지가 아니다.
    if (timeIsUp() && !audio.ended && !_advancing && !pausedByTimer()) _timerOff("시간이 지난 뒤 일시정지");
  });
  audio.addEventListener("loadedmetadata", () => {
    if (_resumeAt && _resumeAt < audio.duration - 3) {
      _appSeekAt = Date.now();
      _markPlayhead(_resumeAt);
      audio.currentTime = _resumeAt;
    }
    // The chapter the advance put in started before its length was known (_setLoop needs it): decide now, not only in
    // its last 10 s, where a locked screen's sparse `timeupdate` may not come before it ends by itself.
    if (_spot && _playAsked) _setLoop(audio);
  });
  audio.addEventListener("timeupdate", () => {
    if (!_spot) return;
    _clearSaveTimer();
    _saveTimer = setTimeout(savePosition, 1000);
    _handOffIfWrapped(audio);
    if (audio.duration - audio.currentTime < LOOP_CHECK_SEC) _setLoop(audio);
    _markPlayhead(audio.currentTime);
    // A locked iPhone may hold the timer's setTimeout back; the playing player's `timeupdate` still comes.
    _checkTimer();
  });
  // The repeat goes back to the start with a seek: hand over at once, before the chapter's opening is heard.
  audio.addEventListener("seeking", () => _handOffIfWrapped(audio));
  audio.addEventListener("ended", _onEnded);
  // A chapter whose mp3 failed plays nothing for the screen to follow, so a move not made yet is dropped and the screen
  // stays on the chapter it shows; the bar shows the notice and empties the player (audio-player.js). A move made before
  // the error leaves the screen on the failed chapter, whose own bar shows the notice. Either way no move comes later.
  audio.addEventListener("error", _dropMove);
  _audio = audio;
  return audio;
}

// ── Timer (ADR-073 §4, 설계 continuous-audio §3) ──
// 타이머는 고른 때부터 실제 시각으로 센다. 시간이 되었을 때 재생 중이면 듣던 장을 끝까지 듣고 멈춘다. 연속 재생으로 다음 장이
// 있으면 그 장을 넣고 재생하지 않는다(일시정지로 멈춰 아이폰의 오디오 세션을 남긴다). 일시정지 중에 시간이 되거나, 시간이 지난 뒤
// 일시정지하면 타이머만 끈다. 장 화면을 떠났을 때와 마지막 장이 끝나 멈췄을 때도 끈다. 연속 재생을 끈 채 시간이 되기 전에 장이
// 끝나 멈춘 것은 끄지 않는다. 타이머는 audio-timer.js에 있고, 이 모듈만 그것을 호출한다.

/**
 * @param {"set" | "due" | "off" | "stopping" | "stopped"} reason  "stopping": the timer stopped playback and its
 *   announcement waits for the screen to follow (_sayStop)
 * @param {string | null} [title]  with "stopped": the title of the chapter the screen has just drawn, said before the stop
 */
function _timerChanged(reason, title = null) {
  window.dispatchEvent(new CustomEvent("audio-timer", { detail: { endsAt: timerEndsAt(), reason, title } }));
}

/**
 * Set the timer to `minutes`, or turn it off with 0. Nothing happens while no chapter is attached.
 * @param {number} minutes
 */
function setSleepTimer(minutes) {
  if (!element()) return;
  if (minutes > 0) {
    startTimer(minutes, () => _checkTimer());
    _log("타이머 켬", `${minutes}분`);
    _timerChanged("set");
  } else {
    stopTimer();
    _log("타이머 끔");
    _timerChanged("off");
  }
}

/**
 * Has the timer's time come? While playing the timer now waits for the chapter's end; while paused it only turns off.
 * A chapter that has just ended while the engine moves on from it counts as playing (go() decided already whether the
 * timer stops there), except in the user's press: a press on a stopped player turns a timer whose time is up off.
 * @param {boolean} [press]  called in the user's press (toggle, the chapter buttons)
 */
function _checkTimer(press = false) {
  if (!_audio) return;
  const result = checkTimer(_audio, !press && _advancing);
  if (result === "due") {
    // 데이터를 기다리느라 소리가 나지 않는 중에 시간이 되면 그 자리에서 멈춘다. 장 끝을 기다리면 연결이 돌아올 때 그 장의 나머지가
    // 밤에 재생된다. 다음에 재생하면 멈춘 자리부터 듣는다(ADR-073 §4). Before the pause, so that pause is the timer's.
    if (!_audio.paused && _stalled) {
      _timerStop("데이터를 기다리던 중");
      _audio.pause();
      return;
    }
    _log("타이머 시간 지남", "장 끝에서 멈춤");
    _timerChanged("due");
  } else if (result === "off") {
    _log("타이머 끔", "일시정지 중에 시간이 됨");
    _timerChanged("off");
  }
}

/**
 * The chapter heard when the timer's time came has ended (or the player waits for data when it came): the timer stops
 * playback here and turns off, and the bar announces the stop (「타이머가 끝나 재생을 멈췄습니다.」). Called before the
 * player pauses, so that pause is the timer's.
 * @param {string} why
 * @param {boolean} [later]  the next chapter was put in and the screen is to follow it: announced then (_stopToSay)
 */
function _timerStop(why, later = false) {
  if (timerEndsAt() === null) return;
  stopTimer(true);
  _log("타이머로 멈춤", why);
  _stopToSay = later;
  _timerChanged(later ? "stopping" : "stopped");
}

/**
 * Announce the stop held back for the screen's move (_stopToSay): after the title of the chapter the screen has just
 * drawn, or alone when the screen does not move now (the move waits for the user's work, or its text did not come).
 * @param {string | null} [title]
 */
function _sayStop(title = null) {
  if (!_stopToSay) return;
  _stopToSay = false;
  _timerChanged("stopped", title);
}

/**
 * Turn a timer that is on off without a word (leaving the chapter screen, the last chapter's end).
 * @param {string} why
 */
function _timerOff(why) {
  if (timerEndsAt() === null) return;
  stopTimer();
  _log("타이머 끔", why);
  _timerChanged("off");
}

/**
 * Seconds the timer has left before it stops playback, as the bar and the sheet show them: until its end time, then
 * until the end of the chapter in the player at its speed (ADR-073 §4). null while the timer is off.
 * @returns {number | null}
 */
function sleepTimerLeftSec() {
  const endsAt = timerEndsAt();
  if (endsAt === null) return null;
  const a = _audio;
  return timerLeftSec(endsAt, Date.now(), a ? a.duration : NaN, a ? a.currentTime : 0, a ? a.playbackRate : 1);
}

// Back from the lock screen or another app: a time that came while the page's timers were held back stops now.
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") _checkTimer(); });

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

/** The translation the recordings read (ADR-100 §8): the lock screen's line under the chapter's name. */
const TRANSLATION_NAME = "공동번역성서";

/** @returns {MediaSession | null} null where the browser has no Media Session API */
function _mediaSession() {
  return "mediaSession" in navigator && typeof MediaMetadata === "function" ? navigator.mediaSession : null;
}

/**
 * The chapter's name as the bar, the player sheet and the lock screen show it: 「창세기 2장」, a prologue 「집회서 머리말」.
 * @param {AudioSpot} spot
 * @returns {string | null} null for a book the list does not know (or before the list is read)
 */
function chapterName(spot) {
  const book = getBooksCache()?.find((b) => b.id === spot.bookId);
  if (!book) return null;
  return spot.chapter === 0 ? `${book.name_ko} 머리말` : window.appHelpers.chapterLabel(book, spot.chapter);
}

/** Name the attached chapter on the lock screen, and register the buttons the first time. */
function _showOnLockScreen() {
  const session = _mediaSession();
  if (!session || !_spot) return;
  const title = chapterName(_spot);
  if (title) {
    // 장 이름 아래 줄은 번역의 이름, 앨범 줄은 앱의 이름이다(ADR-100 §8)
    session.metadata = new MediaMetadata({ title, artist: TRANSLATION_NAME, album: window.appHelpers.APP_NAME });
    _log("잠금 화면 이름", title);
  } else {
    // A book the list does not know: no name for it, and the chapter let go of must not stay named.
    session.metadata = null;
    _log("잠금 화면 이름 지움");
  }
  if (_sessionReady) return;
  _sessionReady = true;
  _log("잠금 화면 단추 등록");
  // The handlers stay registered after detach(): they act only while a chapter is attached (element() is null otherwise),
  // and registering again on every chapter would only repeat the same calls.
  // 앞 장과 다음 장 단추는 연속 재생 설정과 상관없이 그 장으로 옮기고 재생한다(설계 continuous-audio §3).
  const handlers = /** @type {[MediaSessionAction, () => void][]} */ ([
    // Through the engine like the bar's own button, so the bar announces the press and the cache is touched.
    ["play", () => { _log("잠금 화면 재생"); if (element()?.paused) toggle(); }],
    ["pause", () => { _log("잠금 화면 일시정지"); if (element() && !element()?.paused) toggle(); }],
    ["previoustrack", () => { _log("잠금 화면 앞 장"); go(-1); }],
    ["nexttrack", () => { _log("잠금 화면 다음 장"); go(1); }],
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
  // The route drawing this chapter has just announced its title (views.js): a timer stop held back for it follows.
  _sayStop(chapterName({ bookId, chapter }));
  _screenRoute = window.routeSeq?.() ?? 0;
  _log("장 화면", `${bookId}-${chapter} ${location.pathname} 경로 번호 ${_screenRoute}`);
  // Opening another chapter stops the one playing (_put pauses it). With the timer's time up that is a pause of the
  // listener's, which turns the timer off (ADR-073 §4). Not left to the `pause` listener: the new mp3 put in right after
  // pause() drops that pause's event in a browser.
  const other = !_spot || _spot.bookId !== bookId || _spot.chapter !== chapter;
  if (other && _audio && !_audio.paused && timeIsUp()) _timerOff("시간이 지난 뒤 다른 장을 엶");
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
  _markPlayhead(0);
  _stalled = false;
  // Decided again for this chapter once it plays (_setLoop).
  audio.loop = false;
  _resumeAt = loadAudioTime(bookId, chapter);
  // Always preload metadata so total duration is visible before first play.
  // ADR-016 excludes preload accesses from LRU, so this does not pollute cache signals.
  audio.preload = "metadata";
  audio.src = mp3Path(_spot);
  _log("장 넣기", `${bookId}-${chapter}`);
  _showOnLockScreen();
}

/**
 * Let go of the attached chapter and empty the player; no chapter is attached afterwards.
 * @param {string} [why]  for the play log: leaving the chapter screen unless told otherwise (the mp3's notice, the setting)
 */
function detach(why = "장 화면을 떠남") {
  _log("장 빼기", `${why} ${location.pathname}`);
  _sayStop();
  // Leaving the chapter screen, or the bar's notice for an mp3 that failed: a move still waiting is dropped (ADR-073 §3).
  _dropMove();
  _advancing = false;
  _abortPrefetch();
  _timerOff(why);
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
 * manifest-sync refreshes it at boot and while the app stays open), the network only when no cache holds it: the same
 * order as audio-player.js `audioListed`. null when the list cannot be read; a later call tries again.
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

/**
 * The audio manifest's keys if audioKeys has read them already, else null. For the bar to know before drawing that a
 * chapter has no recording (audio-player.js `showAudioPlayer`).
 * @returns {ReadonlySet<string> | null}
 */
function knownAudioKeys() {
  return _keys;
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
    const nextKey = `${next.bookId}-${next.chapter}`;
    if (await caches.match(src, { ignoreVary: true })) {
      _log("미리 받기 필요 없음", nextKey);
      return;
    }
    // Through the service worker, which saves the copy in the audio cache once the body is whole.
    const res = await fetch(src, { signal: ctl.signal });
    if (res.ok) await res.arrayBuffer();
    _log("미리 받음", `${nextKey} ${res.status}`);
  } catch (e) {
    // Offline, aborted, or no Cache Storage: nothing to do.
    _log("미리 받기 실패", /** @type {Error} */ (e)?.name ?? String(e));
  }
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
  // A button (the sheet's or the lock screen's) is a press, as toggle()'s play is: a time that came while paused turns
  // the timer off first. Moving to another chapter while playing keeps a timer whose time is up: it stops at the end of
  // the chapter moved to (ADR-073 §4).
  if (!ended && audio.paused) _checkTimer(true);
  // The chapter that ended was the one heard when the timer's time came: the next one is put in, paused (ADR-073 §4).
  // Decided now: a time that comes while the audio list is read came after the chapter ended.
  const stop = ended && timeIsUp();
  // Set at once: the bar's `ended` listener runs right after this one and must see that the player goes on.
  const seq = ++_advanceSeq;
  _advancing = true;
  _log(ended ? "넘어가기(장 끝)" : "넘어가기(단추)", step === 1 ? "다음 장" : "앞 장");
  const settled = () => { if (seq === _advanceSeq) _advancing = false; };
  /** @param {ReadonlySet<string> | null} listed */
  const playNext = (listed) => {
    // While the list was read a newer advance or a press of the user's took over (toggle, seek), the player took another
    // chapter or none, or the user started a route to another screen: that newer choice stands. (A next chapter started
    // on the way to that screen would sound only until the screen puts its own chapter in the player.)
    if (seq !== _advanceSeq || _spot !== from || _userRouted()) {
      _log("넘어가기 버림", seq !== _advanceSeq ? "새 요청" : _spot !== from ? "장이 바뀜" : "사용자가 다른 화면으로 감");
      // The chapter heard when the timer's time came has ended and nothing follows it: that stop is the timer's (the
      // browser has stopped the player already, and the bar sees pausedByTimer). Not when a newer press took over: the
      // user's play or chapter button decides then.
      if (stop && seq === _advanceSeq) _timerStop("넘기지 못하고 멈춤");
      settled();
      return;
    }
    const books = getBooksCache();
    const next = books ? stepChapter(books, loadBookOrder(), from, step, listed) : null;
    if (!next) {
      _log("갈 장 없음", books ? "" : "책 목록 없음");
      settled();
      // The browser has already stopped a chapter that ended; this only makes sure. 창세기 1장에서 잠금 화면의 앞 장 단추를
      // 눌러도 듣던 장을 멈추지 않는다(최종 리뷰 2026-12-09). 마지막 장이 끝나 멈추면 타이머도 끈다(설계 continuous-audio §3).
      // 타이머의 시간이 지났으면 타이머로 멈춘 것으로 알린다(ADR-073 §4).
      if (ended) {
        if (stop) _timerStop(books ? "마지막 장" : "갈 장을 모름");
        audio.pause();
        _timerOff(books ? "마지막 장" : "갈 장을 모름");
      }
      return;
    }
    // Before the chapter is let go of (_put pauses it), so that the pause is the timer's. Announced when the screen
    // follows: the router's title would replace an announcement made now.
    if (stop) _timerStop("다음 장을 넣고 멈춤", true);
    _put(next.bookId, next.chapter);
    // Asked for before play(), so an error play() brings drops the move however soon it comes (the error listener).
    _follow(next);
    if (stop) {
      settled();
      return;
    }
    // Before play(): a source already known to be bad refuses it with no `play` event.
    _playAsked = true;
    // play() settles once the chapter plays, or when it is refused, interrupted or fails; the refusal leaves the player
    // paused and its bar showing so, and a load failure is the error listener's.
    audio.play().then(() => {
      _log("다음 장 play() 됨");
      settled();
    }, (e) => {
      _log("다음 장 play() 거절", /** @type {Error} */ (e)?.name ?? String(e));
      settled();
    });
  };
  // No wait when the list is known (read on the first play): the next chapter must start in the same event as the
  // repeat's wrap, while iOS still keeps the app's audio session open (ADR-073 §6).
  if (_keys) playNext(_keys);
  else {
    _log("오디오 목록 기다림");
    audioKeys().then(playNext);
  }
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
    if (!_tryMove()) {
      _log("화면 옮기기 미룸", "하던 일이 있음");
      _moveTimer = setInterval(_tryMove, MOVE_RETRY_MS);
    }
  }, () => {
    _log("화면 옮기기 버림", "본문을 받지 못함");
    if (_moveTo === to) {
      _dropMove();
      _sayStop();
    }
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
    _log("화면 옮기기 버림", "사용자가 다른 화면으로 감");
    _dropMove();
    // A timer stop held back for this move is announced when the user's screen is drawn (attach, detach).
    return true;
  }
  // 하던 일(열린 창, 고른 절과 북마크, 찾지 않은 검색어)이 있으면 소리만 다음 장으로 넘어가고 화면은 그 일이 끝날 때 옮긴다. 라우터는
  // 화면을 옮기며 열린 창을 닫고 절 고르기를 끝내, 쓰던 글이 사라진다(ADR-073 §3, 자동 업데이트를 미루는 때와 같다. ADR-067 §2)
  if (window.userBusy?.()) {
    _sayStop();
    return false;
  }
  _dropMove();
  const path = spotPath(to);
  // Already there (the user opened that chapter while the move waited): drawing it again would only reset the scroll.
  if (location.pathname === path) _sayStop();
  else {
    _log("화면 옮김", path);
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
    _log("사용자 재생");
    // A time that came while paused turns the timer off only (설계 continuous-audio §3). A suspended page may not have run
    // the timer's setTimeout or the visibilitychange check before this press (the lock screen's play button): check now,
    // while still paused, so that the play does not wait for the chapter's end as if the time had come while playing.
    // Not on `play`: the advance to the next chapter on a locked screen plays too, and must not turn a running timer off.
    _checkTimer(true);
    // play() on an ended player seeks back to the start by itself: that seek is the app's, not the lock screen's.
    if (audio.ended) _appSeekAt = Date.now();
    const playing = audio.play();
    // Always caught: `_log` writes only while 「디버그 모드」 is on, and a refusal left uncaught is an unhandled rejection.
    playing.catch((e) => _log("사용자 재생 play() 거절", e?.name ?? String(e)));
  } else {
    _log("사용자 일시정지");
    audio.pause();
  }
}

/** @param {number} sec */
function seek(sec) {
  const audio = element();
  if (!audio) return;
  _userTakesOver();
  // Dragging the progress bar seeks on every step: one line per drag is enough.
  if (Date.now() - _appSeekAt > 500) _log("사용자 이동", String(sec));
  _appSeekAt = Date.now();
  // Recorded before the move, so a drag from near the end back to the start is not taken for the repeat's wrap.
  _markPlayhead(sec);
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
  _log("재생 속도", String(rate));
  audio.defaultPlaybackRate = rate;
  audio.playbackRate = rate;
}

export { readingStep, spotPath, chapterOrder };
export { mp3Path, attach, detach, element, spot, chapterName, toggle, seek, setRate, savePosition, go, audioKeys, knownAudioKeys, advancing, playAsked };
export { setSleepTimer, sleepTimerLeftSec, pausedByTimer };
