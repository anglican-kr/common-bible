// @ts-check
"use strict";

// Timer of the audio player (ADR-073 §4, §6, 설계 continuous-audio §3-§5). The SLEEP_TIMER block below holds the labels
// the timer shows and reads aloud and the time it has left. It has no imports and no globals, so unit tests slice it out
// by its markers and run it in a vm (see tests/unit/audio-timer.test.js); the bar and the sheet import its labels. The
// runtime after it keeps the timer. Only the audio engine calls the runtime (audio-engine.js `setSleepTimer`); this
// module imports nothing, so no import cycle can pass through it.

// ── BEGIN SLEEP_TIMER ──
/** Lengths the sheet offers, in minutes. 0 turns the timer off. */
const TIMER_MINUTES = [0, 30, 60, 90, 120];

/**
 * Lengths the sheet shows. Dev hosts also get 1분 right after 끄기, so that a stop by the timer can be checked on the
 * iPhone without waiting 30 minutes (known-issues §125). Temporary, like the dev play log; both go together.
 * @param {boolean} dev
 * @returns {number[]}
 */
function timerChoices(dev) {
  return dev ? [TIMER_MINUTES[0], 1, ...TIMER_MINUTES.slice(1)] : [...TIMER_MINUTES];
}

/**
 * Name of a length in the sheet's choices. A half hour past the hour is 「1.5시간」, short enough for the five choices to
 * share one row (사용자 결정 2026-12-10).
 * @param {number} min
 * @returns {string}
 */
function timerChoiceLabel(min) {
  if (min <= 0) return "끄기";
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return `${m}분`;
  if (m === 0) return `${h}시간`;
  return m === 30 ? `${h}.5시간` : `${h}시간 ${m}분`;
}

/**
 * Seconds left until endsAt, rounded up, never below 0.
 * @param {number} endsAt  epoch ms
 * @param {number} now  epoch ms
 * @returns {number}
 */
function remainingSec(endsAt, now) {
  return Math.max(0, Math.ceil((endsAt - now) / 1000));
}

/**
 * Remaining time shown in the sheet's timer row: "28:41", "1:30:00".
 * @param {number} sec
 * @returns {string}
 */
function timerClock(sec) {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/**
 * Remaining minutes shown on the bar: "28분". Rounded down, but never below 1.
 * @param {number} sec
 * @returns {string}
 */
function timerMinutes(sec) {
  return `${Math.max(1, Math.floor(sec / 60))}분`;
}

/**
 * Screen reader text of the timer row. null means the timer is off.
 * @param {number | null} sec
 * @returns {string}
 */
function timerSpeech(sec) {
  return sec == null ? "타이머, 꺼짐" : `타이머, ${timerMinutes(sec)} 남음`;
}

/**
 * Announcement when a length is chosen. Every choosable length ends in a final consonant, hence "으로".
 * @param {number} min
 * @returns {string}
 */
function timerSetSpeech(min) {
  return min <= 0 ? "타이머를 껐습니다." : `타이머를 ${timerChoiceLabel(min)}으로 맞췄습니다.`;
}

/**
 * Seconds until the chapter in the player ends at the speed it plays, rounded up, never below 0. 0 while its length is
 * not known: the timer's time has come already, and there is nothing to count until the length is read.
 * @param {number} duration  the recording's length in seconds (NaN or Infinity while not known)
 * @param {number} currentTime
 * @param {number} rate  playbackRate; anything but a positive number counts as 1
 * @returns {number}
 */
function chapterLeftSec(duration, currentTime, rate) {
  if (!Number.isFinite(duration) || duration <= 0) return 0;
  const speed = Number.isFinite(rate) && rate > 0 ? rate : 1;
  return Math.max(0, Math.ceil((duration - currentTime) / speed));
}

/**
 * Seconds the timer has left before it stops playback: until its end time, and once that has passed, until the end of
 * the chapter heard then (ADR-073 §4, 사용자 결정 2026-12-10).
 * @param {number} endsAt  epoch ms
 * @param {number} now  epoch ms
 * @param {number} duration @param {number} currentTime @param {number} rate  the player's, as chapterLeftSec takes them
 * @returns {number}
 */
function timerLeftSec(endsAt, now, duration, currentTime, rate) {
  return now < endsAt ? remainingSec(endsAt, now) : chapterLeftSec(duration, currentTime, rate);
}
// ── END SLEEP_TIMER ──

// ── Runtime: the timer (only audio-engine.js calls these) ──
// 시간이 되었을 때 재생 중이면 타이머는 「시간이 지난」 채 켜져 있고, 재생 모듈이 듣던 장의 끝에서 멈춘다. 소리 크기는 바꾸지 않는다.
// 처음에는 Web Audio로 마지막 30초 동안 소리를 줄였으나, 실제 아이폰에서 그 경로를 한 번 만든 뒤에는 일시정지하고 10초쯤 지나면
// 다시 재생해도 소리가 나지 않았다(ADR-073 §4, 2026-12-10).

/** @type {number | null} When the timer ends (epoch ms), or null while it is off. */
let _endsAt = null;
/** Set once a check found the end time passed while the player played: the timer now waits for the chapter's end. */
let _due = false;
/** @type {ReturnType<typeof setTimeout> | null} */
let _dueTimer = null;
/** Set when the timer stops playback, until the next play (pausedByTimer). */
let _timerPaused = false;

function _clearDue() {
  if (_dueTimer !== null) { clearTimeout(_dueTimer); _dueTimer = null; }
}

/**
 * Set the timer to end `minutes` from now; it counts while paused too. `onDue` runs when the end time comes (a timer
 * that fires early waits on).
 * @param {number} minutes
 * @param {() => void} onDue  the engine's check (audio-engine.js `_checkTimer`)
 */
function startTimer(minutes, onDue) {
  _endsAt = Date.now() + minutes * 60000;
  _due = false;
  _clearDue();
  const arm = () => {
    if (_endsAt === null) return;
    const wait = _endsAt - Date.now();
    if (wait > 0) _dueTimer = setTimeout(arm, wait);
    else { _dueTimer = null; onDue(); }
  };
  arm();
}

/**
 * Turn the timer off. With `stopsPlayback` the timer is what stops the player now: its pause and the chapter's end are
 * the timer's until the next play (pausedByTimer), so the bar announces the stop as such rather than 「일시정지」.
 * @param {boolean} [stopsPlayback]
 */
function stopTimer(stopsPlayback = false) {
  _endsAt = null;
  _due = false;
  _clearDue();
  if (stopsPlayback) _timerPaused = true;
}

/** @returns {number | null} when the timer ends (epoch ms), or null while it is off */
function timerEndsAt() {
  return _endsAt;
}

/** @returns {boolean} whether the timer is on and its end time has passed */
function timeIsUp() {
  return _endsAt !== null && Date.now() >= _endsAt;
}

/**
 * Has the end time passed? While the player plays the timer then waits for the chapter's end ("due", once); a paused
 * player only turns it off ("off"), also one whose chapter ended earlier. null while the timer is off, its time has not
 * come, or it waits already.
 * @param {HTMLAudioElement} audio
 * @param {boolean} advancing  the engine is moving on from the chapter that has just ended (audio-engine.js `go`): that
 *   ended player still counts as playing, and the engine stops it at the next chapter (ADR-073 §4)
 * @returns {"due" | "off" | null}
 */
function checkTimer(audio, advancing) {
  if (!timeIsUp()) return null;
  if (audio.paused && !(audio.ended && advancing)) {
    stopTimer();
    return "off";
  }
  if (_due) return null;
  _due = true;
  _clearDue();
  return "due";
}

/** The player plays again: a stop of the timer's is over. */
function playStarted() {
  _timerPaused = false;
}

/** @returns {boolean} whether the player stopped by the timer and has not played since */
function pausedByTimer() {
  return _timerPaused;
}

export { TIMER_MINUTES, timerChoices, timerChoiceLabel, remainingSec, timerClock, timerMinutes, timerSpeech, timerSetSpeech, chapterLeftSec, timerLeftSec };
export { startTimer, stopTimer, timerEndsAt, timeIsUp, checkTimer, playStarted, pausedByTimer };
