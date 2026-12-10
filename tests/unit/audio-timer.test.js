// ── Unit tests for js/app/audio-timer.js ─────────────────────────────────────
// Run with: node --test tests/unit/audio-timer.test.js
//
// The SLEEP_TIMER block (labels and the time left of the timer, ADR-073 §4) is sliced out by its BEGIN/END markers
// and run in a vm, as in audio-engine.test.js.
//
// Coverage:
//   - 고를 수 있는 길이의 이름(끄기, 30분, 1시간, 1.5시간, 2시간)
//   - 남은 초(올림, 지나면 0)와 시트 칸의 시계(28:41, 1:30:00), 바의 남은 분(28분, 1분 아래도 1분)
//   - 타이머 칸의 읽기와 고를 때의 알림
//   - 시간이 지난 뒤 듣던 장이 끝날 때까지 남은 초(재생 속도 반영, 녹음 길이를 모르면 0)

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
  `${extractBlock("SLEEP_TIMER")}\nmodule.exports = { TIMER_MINUTES, timerChoices, timerChoiceLabel, remainingSec, timerClock, timerMinutes, timerSpeech, timerSetSpeech, chapterLeftSec, timerLeftSec };`,
  ctx,
);
const { timerChoiceLabel, remainingSec, timerClock, timerMinutes, timerSpeech, timerSetSpeech, chapterLeftSec, timerLeftSec } = ctx.module.exports;
// Arrays and objects made inside the vm have another realm's prototypes, which deepStrictEqual rejects: copy them here.
const TIMER_MINUTES = [...ctx.module.exports.TIMER_MINUTES];
const timerChoices = (/** @type {boolean} */ dev) => [...ctx.module.exports.timerChoices(dev)];

test("timerChoiceLabel", () => {
  assert.deepStrictEqual(TIMER_MINUTES.map(timerChoiceLabel), ["끄기", "30분", "1시간", "1.5시간", "2시간"]);
  // Only a half hour past the hour is written in hours; other minutes stay as they are.
  assert.strictEqual(timerChoiceLabel(150), "2.5시간");
  assert.strictEqual(timerChoiceLabel(100), "1시간 40분");
});
test("timerChoices: dev 호스트에만 끄기 다음에 1분", () => {
  assert.deepStrictEqual(timerChoices(false), TIMER_MINUTES);
  assert.deepStrictEqual(timerChoices(true).map(timerChoiceLabel), ["끄기", "1분", "30분", "1시간", "1.5시간", "2시간"]);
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
  assert.strictEqual(timerSetSpeech(90), "타이머를 1.5시간으로 맞췄습니다.");
});
test("chapterLeftSec: 장 끝까지 남은 초, 재생 속도 반영, 올림", () => {
  assert.strictEqual(chapterLeftSec(200, 67, 1), 133);
  assert.strictEqual(chapterLeftSec(200, 66.5, 1), 134);
  assert.strictEqual(chapterLeftSec(200, 50, 1.5), 100);
  assert.strictEqual(chapterLeftSec(200, 200, 1), 0);
  assert.strictEqual(chapterLeftSec(200, 210, 1), 0);
});
test("chapterLeftSec: 녹음 길이를 모르면 0, 이상한 속도는 1배속", () => {
  assert.strictEqual(chapterLeftSec(NaN, 10, 1), 0);
  assert.strictEqual(chapterLeftSec(Infinity, 10, 1), 0);
  assert.strictEqual(chapterLeftSec(0, 0, 1), 0);
  assert.strictEqual(chapterLeftSec(100, 40, 0), 60);
  assert.strictEqual(chapterLeftSec(100, 40, NaN), 60);
});
test("timerLeftSec: 끝 시각 전에는 끝 시각까지, 지나면 듣던 장의 끝까지", () => {
  assert.strictEqual(timerLeftSec(10_000, 8_500, 200, 67, 1), 2);
  assert.strictEqual(timerLeftSec(10_000, 10_000, 200, 67, 1), 133);
  assert.strictEqual(timerLeftSec(10_000, 99_000, 200, 50, 1.25), 120);
  assert.strictEqual(timerLeftSec(10_000, 12_000, NaN, 0, 1), 0);
  assert.strictEqual(timerClock(timerLeftSec(10_000, 12_000, 200, 67, 1)), "2:13");
  assert.strictEqual(timerSpeech(timerLeftSec(10_000, 12_000, 300, 120, 1)), "타이머, 3분 남음");
});
