// @ts-check
"use strict";

// Timer of the audio player (ADR-073 §4, §6, 설계 continuous-audio §3-§5). The SLEEP_TIMER block below holds the labels
// the timer shows and reads aloud and the schedule of the fade-out. It has no imports and no globals, so unit tests slice
// it out by its markers and run it in a vm (see tests/unit/audio-timer.test.js); the bar and the sheet import its labels.
// The runtime after it keeps the timer and the sound path that lowers the volume. Only the audio engine calls the runtime
// (audio-engine.js `setSleepTimer`); this module imports nothing, so no import cycle can pass through it.

// ── BEGIN SLEEP_TIMER ──
/** Lengths the sheet offers, in minutes. 0 turns the timer off. */
const TIMER_MINUTES = [0, 30, 60, 90, 120];
/** The sound is lowered over the last FADE_SEC seconds before the timer stops playback. */
const FADE_SEC = 30;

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
 * Name of a length in the sheet's choices.
 * @param {number} min
 * @returns {string}
 */
function timerChoiceLabel(min) {
  if (min <= 0) return "끄기";
  const h = Math.floor(min / 60);
  const m = min % 60;
  if (h === 0) return `${m}분`;
  return m === 0 ? `${h}시간` : `${h}시간 ${m}분`;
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
 * Gain schedule for the `sec` seconds that are left: hold, then ramp down to 0 over the last FADE_SEC seconds.
 * @param {number} sec
 * @returns {{ holdSec: number, rampSec: number, startGain: number }}
 */
function fadePlan(sec) {
  if (sec <= 0) return { holdSec: 0, rampSec: 0, startGain: 0 };
  if (sec >= FADE_SEC) return { holdSec: sec - FADE_SEC, rampSec: FADE_SEC, startGain: 1 };
  return { holdSec: 0, rampSec: sec, startGain: sec / FADE_SEC };
}
// ── END SLEEP_TIMER ──

// ── Runtime: the timer and the sound path (only audio-engine.js calls these) ──
// 소리 경로(`AudioContext`, `MediaElementAudioSourceNode`, `GainNode`)는 타이머를 처음 고를 때 그 누름 안에서 만든다(아이폰은 누름
// 밖에서 만든 경로를 멈춘 채 둔다). 경로를 한 번 거친 플레이어는 그 뒤로 경로로만 소리가 나므로, 첫 재생에서 모두에게 만들면 타이머를
// 쓰지 않는 사람까지 경로가 멈추는 아이폰의 경우(무음 모드, 전화의 끊김)를 겪는다. 만든 뒤에는 앱이 켜져 있는 동안 닫지 않는다.
// 만들 수 없으면 경로 없이 재생하고, 타이머는 시간이 되면 줄이지 않고 멈춘다(ADR-073 §6, 설계 continuous-audio §5, §8).

/** @type {number | null} When the timer ends (epoch ms), or null while it is off. */
let _endsAt = null;
/** @type {ReturnType<typeof setTimeout> | null} */
let _dueTimer = null;
/** @type {AudioContext | null} Set once the player's sound goes through it: from then on it must be resumed to be heard. */
let _ctx = null;
/** @type {GainNode | null} The volume the fade lowers; null when the path could not be completed. */
let _gain = null;
/** Set from the timer's pause() until that pause's `pause` event has passed (pausedByTimer). */
let _timerPaused = false;

/** @typedef {{ made: true } | { made: false, why: string }} PathResult */

/**
 * Make the sound path for the player. Once the element's source node exists the element is heard only through the
 * context, so a failure after that keeps the context and connects the source straight to the speakers.
 * @param {HTMLAudioElement} audio
 * @returns {PathResult}
 */
function _makePath(audio) {
  /** @type {AudioContext | null} */
  let ctx = null;
  /** @type {MediaElementAudioSourceNode | null} */
  let source = null;
  try {
    ctx = new AudioContext();
    source = ctx.createMediaElementSource(audio);
    const gain = ctx.createGain();
    source.connect(gain);
    gain.connect(ctx.destination);
    _ctx = ctx;
    _gain = gain;
  } catch (e) {
    const why = /** @type {Error} */ (e)?.name ?? String(e);
    if (source && ctx) {
      _ctx = ctx;
      try { source.connect(ctx.destination); } catch { /* nothing more to try */ }
      _playbackSession();
    } else {
      ctx?.close().catch(() => {});
    }
    return { made: false, why };
  }
  _playbackSession();
  return { made: true };
}

/**
 * The iPhone's audio session: play as media (through the silent switch), as the <audio> element alone does. Set whenever
 * the player's sound goes through the path, also a half-made one: under "auto" the path may follow the silent switch.
 */
function _playbackSession() {
  const session = /** @type {{ type?: string } | undefined} */ (/** @type {any} */ (navigator).audioSession);
  if (session) {
    try { session.type = "playback"; } catch { /* a type this browser does not know */ }
  }
}

/**
 * Start the path again (an iPhone stops it when the page is hidden or the audio is cut off). Called in the user's press
 * where it can be: an iPhone starts a stopped path only inside one. The caller handles a refusal (the engine logs it).
 * @returns {Promise<void> | null} resume()'s promise, or null when there is no path
 */
function resumePath() {
  return _ctx ? _ctx.resume() : null;
}

/** @returns {AudioContextState | "interrupted" | null} the path's state ("running", "suspended", iOS's "interrupted"), or null with no path */
function pathState() {
  return _ctx ? /** @type {AudioContextState | "interrupted"} */ (_ctx.state) : null;
}

/**
 * The volume from now until the timer ends: hold, then down to 0 over the last FADE_SEC seconds (fadePlan), on the
 * path's own clock. The seconds left are not rounded, so the ramp ends when the timer does.
 */
function scheduleFade() {
  if (!_ctx || !_gain || _endsAt === null) return;
  const now = _ctx.currentTime;
  const { holdSec, rampSec, startGain } = fadePlan(Math.max(0, (_endsAt - Date.now()) / 1000));
  const g = _gain.gain;
  g.cancelScheduledValues(now);
  g.setValueAtTime(startGain, now);
  if (holdSec > 0) g.setValueAtTime(1, now + holdSec);
  g.linearRampToValueAtTime(0, now + holdSec + rampSec);
}

/** Drop the fade and put the volume back to 1. */
function _fullVolume() {
  if (!_ctx || !_gain) return;
  const now = _ctx.currentTime;
  _gain.gain.cancelScheduledValues(now);
  _gain.gain.setValueAtTime(1, now);
}

function _clearDue() {
  if (_dueTimer !== null) { clearTimeout(_dueTimer); _dueTimer = null; }
}

/**
 * Set the timer to end `minutes` from now; it counts while paused too. Called in the user's press (the sheet's choice),
 * which is where the sound path can be made; the caller then starts it (resumePath), in the same press. `onDue` runs
 * when the end time comes (a timer that fires early waits on).
 * @param {HTMLAudioElement} audio  the engine's player
 * @param {number} minutes
 * @param {() => void} [onDue]  defaults to checkTimer(audio); the engine passes its own, which reports the result
 * @returns {PathResult | null} the sound path made or not on this call, or null when it was there already
 */
function startTimer(audio, minutes, onDue = () => { checkTimer(audio); }) {
  _endsAt = Date.now() + minutes * 60000;
  const path = _ctx ? null : _makePath(audio);
  if (!audio.paused) scheduleFade();
  _clearDue();
  const arm = () => {
    if (_endsAt === null) return;
    const wait = _endsAt - Date.now();
    if (wait > 0) _dueTimer = setTimeout(arm, wait);
    else { _dueTimer = null; onDue(); }
  };
  arm();
  return path;
}

/**
 * Turn the timer off: forget the end time and, unless told not to, drop the fade and put the volume back to 1. The
 * timer's own stop and leaving the chapter screen keep the volume: pause() reaches the speakers a moment later, and a
 * buffered moment at full volume would wake the listener. Every play puts it back to 1 (wakeSound).
 * @param {boolean} [restoreVolume]
 */
function stopTimer(restoreVolume = true) {
  _endsAt = null;
  _clearDue();
  if (restoreVolume) _fullVolume();
}

/** @returns {number | null} when the timer ends (epoch ms), or null while it is off */
function timerEndsAt() {
  return _endsAt;
}

/**
 * Before the player plays (the user's press, and every `play`): start a path the iPhone has stopped again, and set the
 * volume for now, 1 with no timer or the fade from what is left (a fade cut short by a pause goes on from there).
 * @returns {Promise<void> | null} resume()'s promise for the caller to handle (resumePath), or null when there is no path
 */
function wakeSound() {
  _timerPaused = false;
  const resuming = resumePath();
  if (_endsAt === null) _fullVolume();
  else scheduleFade();
  return resuming;
}

/**
 * Has the end time passed? Then stop the playing player ("stopped"), or only turn the timer off while it is paused
 * ("off"). null while the timer is off or its time has not come.
 * @param {HTMLAudioElement} audio
 * @returns {"stopped" | "off" | null}
 */
function checkTimer(audio) {
  if (_endsAt === null || Date.now() < _endsAt) return null;
  if (audio.paused) {
    stopTimer();
    return "off";
  }
  _timerPaused = true;
  // Added before pause(), so it runs after the listeners already on the player (the bar's reads pausedByTimer).
  audio.addEventListener("pause", () => { _timerPaused = false; }, { once: true });
  audio.pause();
  stopTimer(false);
  return "stopped";
}

/** @returns {boolean} whether the player's pause now is the timer's, until that pause's `pause` event has passed */
function pausedByTimer() {
  return _timerPaused;
}

export { TIMER_MINUTES, FADE_SEC, timerChoices, timerChoiceLabel, remainingSec, timerClock, timerMinutes, timerSpeech, timerSetSpeech, fadePlan };
export { startTimer, stopTimer, timerEndsAt, wakeSound, resumePath, pathState, scheduleFade, checkTimer, pausedByTimer };
