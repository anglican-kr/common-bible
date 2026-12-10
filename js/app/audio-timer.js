// @ts-check
"use strict";

// Timer of the audio player (ADR-073 §4, 설계 continuous-audio §4). The SLEEP_TIMER block below holds the labels the
// timer shows and reads aloud and the schedule of the fade-out. It has no imports and no globals, so unit tests slice it
// out by its markers and run it in a vm (see tests/unit/audio-timer.test.js).

// ── BEGIN SLEEP_TIMER ──
/** Lengths the sheet offers, in minutes. 0 turns the timer off. */
const TIMER_MINUTES = [0, 30, 60, 90, 120];
/** The sound is lowered over the last FADE_SEC seconds before the timer stops playback. */
const FADE_SEC = 30;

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

export { TIMER_MINUTES, FADE_SEC, timerChoiceLabel, remainingSec, timerClock, timerMinutes, timerSpeech, timerSetSpeech, fadePlan };
