// ── Unit tests for js/app/drop-panel.js (ADR-058 §3, ADR-062 §6) ───────────
// Run with: node --test tests/unit/drop-panel.test.js
//
// Loads the drop-panel.js IIFE in a vm context with stubs for what `track` touches: what it takes from
// `window.appHelpers` and `window.appBars` (`onBarResize` records what it is given), MutationObserver and ResizeObserver that only record,
// and a document with querySelectorAll and documentElement. Where the panel lands and how far it pushes the page are
// measured in a real layout, so the e2e (`test_calendar_view.py`, `test_navigation.py`) cover them.
//
// Sections:
//   - track (a panel follows the top bar's size while it is open, known-issues §83, §98)

import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stripEsmMarker } from "./harness.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = stripEsmMarker(fs.readFileSync(path.resolve(__dirname, "../../js/app/drop-panel.js"), "utf8"));

function loadDropPanel() {
  /** @type {Array<() => void>} */
  const barFollowers = [];
  const ctx = {
    Math, parseFloat,
    document: {
      documentElement: { classList: { contains: () => false }, style: { getPropertyValue: () => "" } },
      querySelectorAll: () => [],
    },
    MutationObserver: class { observe() {} },
    ResizeObserver: class { observe() {} },
    appHelpers: { LARGE_LAYOUT_QUERY: "(large)" },
    appBars: {
      barBottom: () => 0,
      barShift: () => 0,
      onBarResize: (fn) => { barFollowers.push(fn); return () => {}; },
    },
  };
  vm.createContext(ctx);
  ctx.window = ctx;
  vm.runInContext(SOURCE, ctx, { filename: "drop-panel.js" });
  return { drop: ctx.appDropPanel, barFollowers };
}

// ── track ───────────────────────────────────────────────────────────────────

test("track: 판마다 상단 바의 크기 변화를 한 번 받고, 판이 열린 동안에만 자리를 다시 잡는다(known-issues §83, §98)", () => {
  const { drop, barFollowers } = loadDropPanel();
  let open = false;
  let replaced = 0;
  drop.track({ hidden: true }, () => open, () => { replaced++; });
  assert.equal(barFollowers.length, 1);
  barFollowers[0]();   // 닫힌 판은 다시 잡지 않는다
  assert.equal(replaced, 0);
  open = true;
  barFollowers[0]();
  assert.equal(replaced, 1);
  open = false;   // 닫은 뒤에 온 알림
  barFollowers[0]();
  assert.equal(replaced, 1);
});

test("track: 두 판(달력과 장 고르기)은 따로 받아, 열린 판만 다시 잡는다", () => {
  const { drop, barFollowers } = loadDropPanel();
  /** @type {string[]} */
  const replaced = [];
  drop.track({ hidden: true }, () => true, () => { replaced.push("calendar"); });
  drop.track({ hidden: true }, () => false, () => { replaced.push("chapter"); });
  assert.equal(barFollowers.length, 2);
  for (const fn of barFollowers) fn();
  assert.deepEqual(replaced, ["calendar"]);
});
