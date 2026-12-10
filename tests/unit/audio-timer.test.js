// ── Unit tests for js/app/audio-timer.js ─────────────────────────────────────
// Run with: node --test tests/unit/audio-timer.test.js
//
// The SLEEP_TIMER block (labels and the fade schedule of the timer, ADR-073 §4) is sliced out by its BEGIN/END markers
// and run in a vm, as in audio-engine.test.js.
//
// Coverage:
//   - 고를 수 있는 길이의 이름(끄기, 30분, 1시간, 1시간 30분, 2시간)
//   - 남은 초(올림, 지나면 0)와 시트 칸의 시계(28:41, 1:30:00), 바의 남은 분(28분, 1분 아래도 1분)
//   - 타이머 칸의 읽기와 고를 때의 알림
//   - 마지막 30초 동안 소리를 1에서 0으로 줄이는 일정

import test from "node:test";
import assert from "node:assert";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = fs.readFileSync(path.resolve(__dirname, "../../js/app/audio-timer.js"), "utf8");

function extractBlock(name) {
  const begin = `// ── BEGIN ${name} ──`;
  const end = `// ── END ${name} ──`;
  const startIdx = SOURCE.indexOf(begin);
  const endIdx = SOURCE.indexOf(end);
  if (startIdx < 0 || endIdx < 0) {
    throw new Error(`marker block ${name} not found in js/app/audio-timer.js`);
  }
  return SOURCE.slice(startIdx, endIdx + end.length);
}

const ctx = { module: { exports: {} } };
vm.createContext(ctx);
vm.runInContext(
  `${extractBlock("SLEEP_TIMER")}\nmodule.exports = { TIMER_MINUTES, FADE_SEC, timerChoices, timerChoiceLabel, remainingSec, timerClock, timerMinutes, timerSpeech, timerSetSpeech, fadePlan };`,
  ctx,
);
const { timerChoiceLabel, remainingSec, timerClock, timerMinutes, timerSpeech, timerSetSpeech } = ctx.module.exports;
// Arrays and objects made inside the vm have another realm's prototypes, which deepStrictEqual rejects: copy them here.
const TIMER_MINUTES = [...ctx.module.exports.TIMER_MINUTES];
const fadePlan = (/** @type {number} */ sec) => ({ ...ctx.module.exports.fadePlan(sec) });
const timerChoices = (/** @type {boolean} */ dev) => [...ctx.module.exports.timerChoices(dev)];

test("timerChoiceLabel", () => {
  assert.deepStrictEqual(TIMER_MINUTES.map(timerChoiceLabel), ["끄기", "30분", "1시간", "1시간 30분", "2시간"]);
});
test("timerChoices: dev 호스트에만 끄기 다음에 1분", () => {
  assert.deepStrictEqual(timerChoices(false), TIMER_MINUTES);
  assert.deepStrictEqual(timerChoices(true).map(timerChoiceLabel), ["끄기", "1분", "30분", "1시간", "1시간 30분", "2시간"]);
  assert.strictEqual(timerSetSpeech(1), "타이머를 1분으로 맞췄습니다.");
});
test("remainingSec: 올림, 지나면 0", () => {
  assert.strictEqual(remainingSec(10_000, 8_500), 2);
  assert.strictEqual(remainingSec(10_000, 12_000), 0);
});
test("timerClock, timerMinutes, timerSpeech, timerSetSpeech", () => {
  assert.strictEqual(timerClock(28 * 60 + 41), "28:41");
  assert.strictEqual(timerClock(90 * 60), "1:30:00");
  assert.strictEqual(timerClock(5), "0:05");
  assert.strictEqual(timerMinutes(28 * 60 + 41), "28분");
  assert.strictEqual(timerMinutes(41), "1분");
  assert.strictEqual(timerMinutes(90 * 60), "90분");
  assert.strictEqual(timerSpeech(null), "타이머, 꺼짐");
  assert.strictEqual(timerSpeech(28 * 60 + 41), "타이머, 28분 남음");
  assert.strictEqual(timerSetSpeech(0), "타이머를 껐습니다.");
  assert.strictEqual(timerSetSpeech(90), "타이머를 1시간 30분으로 맞췄습니다.");
});
test("fadePlan: 마지막 30초 동안 1에서 0으로 줄인다", () => {
  assert.deepStrictEqual(fadePlan(1800), { holdSec: 1770, rampSec: 30, startGain: 1 });
  assert.deepStrictEqual(fadePlan(30), { holdSec: 0, rampSec: 30, startGain: 1 });
  assert.deepStrictEqual(fadePlan(10), { holdSec: 0, rampSec: 10, startGain: 10 / 30 });
  assert.deepStrictEqual(fadePlan(0), { holdSec: 0, rampSec: 0, startGain: 0 });
});
