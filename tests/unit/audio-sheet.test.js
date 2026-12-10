// ── Unit tests for js/app/audio-sheet.js ─────────────────────────────────────
// Run with: node --test tests/unit/audio-sheet.test.js
//
// audio-sheet.js builds the player sheet from the DOM and the audio engine, so the sheet itself is e2e's job
// (tests/e2e/test_audio.py, test_audio_controls.py). What IS unit-testable is the PLAYER_LABELS block: the time format
// the bar and the sheet show, and the name a screen reader reads for the bar's open button. The block is sliced out
// (BEGIN/END markers, as in audio-player.test.js) and run in a vm.
//
// Coverage:
//   - 시간 표시(「3:50」, 길이를 모르면 「0:00」)
//   - 지난 시간의 읽기(「1분 23초」, 1분이 안 되면 「23초」, 0이나 숫자가 아니면 「0초」)
//   - 플레이어 열기 단추의 이름(「플레이어 열기, 창세기 2장, 1분 23초 지남」, 이름이 없으면 그 부분을 뺀다, 타이머가 켜져 있으면
//     끝에 「, 타이머 28분 남음」, 설계 continuous-audio §4)

import test from "node:test";
import assert from "node:assert";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_PATH = path.resolve(__dirname, "../../js/app/audio-sheet.js");
const SOURCE = fs.readFileSync(SRC_PATH, "utf8");

function extractBlock(name) {
  const begin = `// ── BEGIN ${name} ──`;
  const end = `// ── END ${name} ──`;
  const startIdx = SOURCE.indexOf(begin);
  const endIdx = SOURCE.indexOf(end);
  if (startIdx < 0 || endIdx < 0) {
    throw new Error(`marker block ${name} not found in js/app/audio-sheet.js`);
  }
  return SOURCE.slice(startIdx, endIdx + end.length);
}

function load() {
  const ctx = { module: { exports: {} } };
  vm.createContext(ctx);
  vm.runInContext(`${extractBlock("PLAYER_LABELS")}\nmodule.exports = { formatTime, elapsedSpeech, openLabel };`, ctx);
  return ctx.module.exports;
}

// ── 바의 시간과 읽는 이름 ──

test("시간 표시: 분과 두 자리 초, 길이를 모르면 0:00", () => {
  const { formatTime } = load();
  assert.equal(formatTime(230), "3:50");
  assert.equal(formatTime(NaN), "0:00", "길이를 아직 모른다");
});

test("지난 시간의 읽기: 1분 23초, 1분이 안 되면 초만, 0이나 숫자가 아니면 0초", () => {
  const { elapsedSpeech } = load();
  assert.equal(elapsedSpeech(83), "1분 23초");
  assert.equal(elapsedSpeech(23), "23초");
  assert.equal(elapsedSpeech(NaN), "0초");
  assert.equal(elapsedSpeech(0), "0초");
});

test("플레이어 열기 단추의 이름(설계 continuous-audio §4)", () => {
  const { openLabel } = load();
  assert.equal(openLabel("창세기 2장", 83), "플레이어 열기, 창세기 2장, 1분 23초 지남");
  assert.equal(openLabel(null, 0), "플레이어 열기, 0초 지남", "목록에 없는 책은 이름을 뺀다");
  assert.equal(openLabel("창세기 2장", 83, "28분"), "플레이어 열기, 창세기 2장, 1분 23초 지남, 타이머 28분 남음", "타이머가 켜져 있다");
  assert.equal(openLabel("창세기 2장", 83, null), "플레이어 열기, 창세기 2장, 1분 23초 지남", "타이머가 꺼져 있다");
});
