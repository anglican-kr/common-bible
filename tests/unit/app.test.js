// ── Unit tests for js/app.js ─────────────────────────────────────────────────
// Run with: node --test tests/unit/app.test.js
//
// app.js is the app's bootstrap: it touches the DOM, window facades and the service worker at module top level, so its
// flows are e2e's (tests/e2e/test_auto_update.py, test_update_toast.py). What IS unit-testable is the pure check the
// silent update uses (ADR-067 §2): `updateBlocked`, sliced from the `// ── BEGIN AUTO_UPDATE ──` block and run in a vm
// with minimal fakes.
//
// Coverage:
//   - updateBlocked: 하던 일이 하나씩 있을 때(오디오 재생, 중간에 멈춘 오디오, 열린 창, 컨트롤러 밖의 창 셋, 고른 절) 막고,
//     아무것도 없거나 처음 자리에서 멈췄거나 끝난 오디오면 막지 않는다

import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = fs.readFileSync(path.resolve(__dirname, "../../js/app.js"), "utf8");

function extractBlock(name) {
  const begin = `// ── BEGIN ${name} ──`;
  const end = `// ── END ${name} ──`;
  const startIdx = SOURCE.indexOf(begin);
  const endIdx = SOURCE.indexOf(end);
  if (startIdx < 0 || endIdx < 0) throw new Error(`marker block ${name} not found in js/app.js`);
  return SOURCE.slice(startIdx, endIdx + end.length);
}

const ctx = vm.createContext({});
vm.runInContext(`${extractBlock("AUTO_UPDATE")}\nglobalThis.__exports = { updateBlocked, UPDATE_BLOCKING_SELECTOR };`, ctx);
const { updateBlocked, UPDATE_BLOCKING_SELECTOR } = ctx.__exports;

/**
 * A document whose querySelector matches when the selector list names one of `present` — enough for the one selector
 * list the block queries (each listed part is matched by its exact text).
 * @param {string[]} present
 */
function fakeDoc(present = []) {
  return {
    querySelector(selector) {
      const parts = selector.split(",").map((p) => p.trim());
      return parts.some((p) => present.includes(p)) ? {} : null;
    },
  };
}

const AUDIO_AT_START = { paused: true, currentTime: 0, ended: false };

test("updateBlocked: 하던 일이 없으면 막지 않는다", () => {
  assert.equal(updateBlocked(fakeDoc(), null, false), false);
  assert.equal(updateBlocked(fakeDoc(), AUDIO_AT_START, false), false);
});

test("updateBlocked: 오디오가 재생 중이거나 중간에 멈춰 있으면 막는다", () => {
  assert.equal(updateBlocked(fakeDoc(), { paused: false, currentTime: 0, ended: false }, false), true);
  assert.equal(updateBlocked(fakeDoc(), { paused: false, currentTime: 42, ended: false }, false), true);
  assert.equal(updateBlocked(fakeDoc(), { paused: true, currentTime: 42, ended: false }, false), true);
});

test("updateBlocked: 처음 자리에서 멈췄거나 끝난 오디오는 막지 않는다", () => {
  assert.equal(updateBlocked(fakeDoc(), AUDIO_AT_START, false), false);
  assert.equal(updateBlocked(fakeDoc(), { paused: true, currentTime: 300, ended: true }, false), false);
});

test("updateBlocked: 창이 열려 있으면 막는다(오버레이 컨트롤러의 창)", () => {
  assert.equal(updateBlocked(fakeDoc(), null, true), true);
});

test("updateBlocked: 컨트롤러 밖의 창(북마크의 ⋯ 메뉴와 안내 팝오버, 설정의 ⓘ 설명)과 고른 절도 막는다", () => {
  const parts = UPDATE_BLOCKING_SELECTOR.split(",").map((p) => p.trim());
  assert.deepEqual(parts, [
    ".verse-selected", ".title-action-menu:not([hidden])", ".title-action-popover:not([hidden])", ".settings-drive-info-row:not([hidden])",
  ]);
  for (const part of parts) assert.equal(updateBlocked(fakeDoc([part]), null, false), true, part);
});
