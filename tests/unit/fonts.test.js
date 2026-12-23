// Unit tests for js/app/fonts.js: the screen text the sliced screen font gets ahead of time (ADR-101 §7).
// Run with: node --test tests/unit/fonts.test.js
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { uiChars } from "./ui-chars.js";

const SRC = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../js/app/fonts.js"), "utf8");

test("UI_CHARS는 앱의 화면 글(js/의 문자열과 index.html)의 한글을 모두 담는다 — 빠졌으면 `node tests/unit/ui-chars.js`의 출력으로 바꾼다", () => {
  const constant = SRC.match(/const UI_CHARS = "([^"]*)";/)?.[1] ?? "";
  const missing = [...uiChars()].filter((c) => !constant.includes(c));
  assert.deepEqual(missing, []);
});

test("본문 글꼴을 기다리는 한도는 0.8초다(사용자 결정 2026-12-23)", () => {
  assert.match(SRC, /const BODY_FONT_WAIT_MS = 800;/);
});
