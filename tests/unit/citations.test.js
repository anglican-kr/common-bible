// ── Unit tests for js/app/citations.js ─────────────────────────────────────
// Run with: node --test tests/unit/citations.test.js
//
// Loads citations.js in a vm context with stubbed window.appHelpers (`el`,
// `clearNode`, `trapFocus`) and window.appBars, and tests the pure helpers exposed on
// window.appCitations. Sheet logic (DOM mounting) is out of scope for
// unit tests — covered by e2e. The relocation lookup's fetch is stubbed.
//
// Sections (one per `// ── <area> ──`):
//   - _computeCiteShowPositions (dedup)
//   - chipText
//   - buildCiteChip
//   - buildNoteElement
//   - setNoteAnchorsActive (setting 「인용·주석 표시」 on word note anchors)
//   - _noteTooltipTabTarget (known-issues §74 — Tab order around the tooltip)
//   - _outsideClickReturnsFocus (known-issues §73 — focus after a click outside the tooltip)
//   - _findRelocated (ADR-003 — a verse printed in another chapter)
//   - _citedChapters · _selectVerses (the chapters and verses the sheet shows for a cite)

import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const APP_PATH = path.resolve(__dirname, "../../js/app/citations.js");
// Strip trailing `export {};` ESM marker so vm.runInContext can evaluate.
const APP_SOURCE = fs.readFileSync(APP_PATH, "utf8")
  .replace(/\nexport\s*\{\s*\}\s*;?\s*$/, "");

// `hangingQuoteClass` comes from the real helpers.js rather than a stub — a
// hand-copied version would drift from production silently. helpers.js only
// defines functions at load, so an empty context is enough to evaluate it.
const HELPERS_PATH = path.resolve(__dirname, "../../js/app/helpers.js");
const HELPERS_SOURCE = fs.readFileSync(HELPERS_PATH, "utf8")
  .replace(/\nexport\s*\{\s*\}\s*;?\s*$/, "");
const { hangingQuoteClass } = (() => {
  const helperCtx = vm.createContext({});
  helperCtx.window = helperCtx;
  vm.runInContext(HELPERS_SOURCE, helperCtx, { filename: "helpers.js" });
  return helperCtx.appHelpers;
})();

// ── Minimal DOM element stub ─────────────────────────────────────────────────
// `el(tag, attrs, ...children)` returns a plain object. Mirrors the
// signature of window.appHelpers.el so citations.js code that builds DOM via
// `el(...)` produces inspectable tree without a real document.

function makeStubEl() {
  return function el(tag, attrs, ...children) {
    const node = {
      tag,
      attrs: { ...(attrs || {}) },
      className: (attrs && attrs.className) || "",
      children: [],
      appendChild(c) { this.children.push(c); return c; },
      get textContent() { return this.children.map(c => c?.text ?? c?.textContent ?? "").join(""); },
    };
    for (const c of children) {
      if (c == null) continue;
      if (typeof c === "string") node.children.push({ text: c });
      else node.children.push(c);
    }
    return node;
  };
}

/** @param {Record<string, unknown>} [globals] extra globals — `fetch` · `booksPromise` for _findRelocated */
function loadCitations(globals = {}) {
  const ctx = {
    console, JSON, Date, Math, Object, Array, Set, Map, Promise, Error,
    String, Number, Boolean, parseInt, parseFloat,
    ...globals,
  };
  vm.createContext(ctx);
  ctx.window = ctx;
  ctx.appHelpers = {
    el: makeStubEl(),
    clearNode: (n) => { n.children = []; },
    hangingQuoteClass,
    trapFocus: () => () => {},
  };
  // The sheet follows the top bar (bars.js); these tests never open it.
  ctx.appBars = { barBottom: () => 0, onBarResize: () => () => {} };
  // citations.js destructures createOverlay at module load (ADR-032); these
  // pure-function tests never open the sheet, so a no-op controller suffices.
  ctx.appOverlay = {
    createOverlay: () => ({ open() {}, close() {}, get isOpen() { return false; } }),
  };
  // Minimal document stub — citations.js uses document.createTextNode in
  // buildNoteElement and the sheet body renderer.
  ctx.document = {
    createTextNode: (s) => ({ text: String(s), textContent: String(s) }),
    addEventListener: () => {},
    body: { addEventListener: () => {} },
    documentElement: { classList: { add: () => {}, remove: () => {} } },
    getElementById: () => null,
  };
  // citations.js reads from `window.appHelpers` first, but our ctx aliases
  // window to itself — both are satisfied.
  vm.runInContext(APP_SOURCE, ctx, { filename: "citations.js" });
  return ctx.appCitations;
}

// ── _computeCiteShowPositions (dedup) ────────────────────────────────────────

test("_computeCiteShowPositions: empty input → empty set", () => {
  const c = loadCitations();
  const r = c._computeCiteShowPositions([]);
  assert.equal(r.size, 0);
});

test("_computeCiteShowPositions: single cite segment → marked", () => {
  const c = loadCitations();
  const r = c._computeCiteShowPositions([
    { number: 1, segments: [{ type: "prose", text: "abc", cite: "이사 53:5" }] },
  ]);
  assert.deepEqual([...r], ["0:0"]);
});

test("_computeCiteShowPositions: two consecutive same-cite verses → only the second", () => {
  const c = loadCitations();
  const r = c._computeCiteShowPositions([
    { number: 1, segments: [{ type: "prose", text: "a", cite: "이사 8:23-9:1" }] },
    { number: 2, segments: [{ type: "prose", text: "b", cite: "이사 8:23-9:1" }] },
  ]);
  assert.deepEqual([...r], ["1:0"]);
});

test("_computeCiteShowPositions: gap verse breaks the group → both render", () => {
  const c = loadCitations();
  const r = c._computeCiteShowPositions([
    { number: 1, segments: [{ type: "prose", text: "a", cite: "이사 53:5" }] },
    { number: 2, segments: [{ type: "prose", text: "no cite" }] },
    { number: 3, segments: [{ type: "prose", text: "b", cite: "이사 53:5" }] },
  ]);
  assert.deepEqual([...r].sort(), ["0:0", "2:0"]);
});

test("_computeCiteShowPositions: different tradition breaks group", () => {
  const c = loadCitations();
  const r = c._computeCiteShowPositions([
    { number: 1, segments: [{ type: "prose", text: "a", cite: "이사 40:3" }] },
    { number: 2, segments: [{ type: "prose", text: "b", cite: "이사 40:3", tradition: "칠십인역" }] },
  ]);
  assert.deepEqual([...r].sort(), ["0:0", "1:0"]);
});

test("_computeCiteShowPositions: different parallels breaks group", () => {
  const c = loadCitations();
  const r = c._computeCiteShowPositions([
    { number: 1, segments: [{ type: "prose", text: "a", cite: "출애 20:13", parallels: [{ ref: "신명 5:17" }] }] },
    { number: 2, segments: [{ type: "prose", text: "b", cite: "출애 20:13" }] },
  ]);
  assert.deepEqual([...r].sort(), ["0:0", "1:0"]);
});

test("_computeCiteShowPositions: same parallel ref but different per-parallel tradition breaks group", () => {
  // ADR-022 §2 개정: each parallel's (ref, tradition) is part of the dedup
  // key — a label flip from MT-default to [칠십인역] must NOT merge into the
  // preceding chip group, even when the bare ref matches.
  const c = loadCitations();
  const r = c._computeCiteShowPositions([
    { number: 1, segments: [{ type: "prose", text: "a", cite: "시편 16:8",
        parallels: [{ ref: "사도 2:25" }] }] },
    { number: 2, segments: [{ type: "prose", text: "b", cite: "시편 16:8",
        parallels: [{ ref: "사도 2:25", tradition: "칠십인역" }] }] },
  ]);
  assert.deepEqual([...r].sort(), ["0:0", "1:0"]);
});

test("_computeCiteShowPositions: two cite segments in same verse → only later", () => {
  const c = loadCitations();
  const r = c._computeCiteShowPositions([
    {
      number: 5,
      segments: [
        { type: "prose", text: "a", cite: "이사 53:5" },
        { type: "prose", text: "b", cite: "이사 53:5" },
      ],
    },
  ]);
  assert.deepEqual([...r], ["0:1"]);
});

test("_computeCiteShowPositions: ignores segments without cite", () => {
  const c = loadCitations();
  const r = c._computeCiteShowPositions([
    {
      number: 1,
      segments: [
        { type: "prose", text: "no cite" },
        { type: "prose", text: "cited", cite: "이사 53:5" },
        { type: "prose", text: "no cite again" },
      ],
    },
  ]);
  assert.deepEqual([...r], ["0:1"]);
});

// ── chipText ─────────────────────────────────────────────────────────────────

test("chipText: src only", () => {
  const c = loadCitations();
  assert.equal(c.chipText("이사 53:5", null, null), "(이사 53:5)");
});

test("chipText: src + tradition — tradition prefixed without separator", () => {
  const c = loadCitations();
  assert.equal(c.chipText("이사 40:3", null, "칠십인역"), "(칠십인역 이사 40:3)");
});

test("chipText: src + parallels", () => {
  const c = loadCitations();
  assert.equal(
    c.chipText("출애 20:13", [{ ref: "신명 5:17" }], null),
    "(출애 20:13 · 신명 5:17)",
  );
});

test("chipText: src + tradition + parallels — tradition fused to primary, separator only between refs", () => {
  const c = loadCitations();
  assert.equal(
    c.chipText("이사 40:3", [{ ref: "마르 1:3" }], "칠십인역"),
    "(칠십인역 이사 40:3 · 마르 1:3)",
  );
});

test("chipText: multi-parallel", () => {
  const c = loadCitations();
  assert.equal(
    c.chipText("출애 20:13", [{ ref: "신명 5:17" }, { ref: "마르 12:29" }], null),
    "(출애 20:13 · 신명 5:17 · 마르 12:29)",
  );
});

test("chipText: per-parallel tradition — only that parallel gets the prefix", () => {
  // ADR-022 §2 개정: src stays MT-default, a single parallel labelled
  // [칠십인역]. The src label has no prefix; only the parallel does.
  const c = loadCitations();
  assert.equal(
    c.chipText("시편 16:8", [
      { ref: "사도 2:25", tradition: "칠십인역" },
    ], null),
    "(시편 16:8 · 칠십인역 사도 2:25)",
  );
});

test("chipText: src tradition + mixed-tradition parallels", () => {
  const c = loadCitations();
  assert.equal(
    c.chipText("이사 40:3", [
      { ref: "신명 5:17" },                       // no label
      { ref: "시편 16:8", tradition: "칠십인역" }, // labelled
    ], "칠십인역"),
    "(칠십인역 이사 40:3 · 신명 5:17 · 칠십인역 시편 16:8)",
  );
});

test("chipText: empty parallels array treated as no parallels", () => {
  const c = loadCitations();
  assert.equal(c.chipText("이사 53:5", [], null), "(이사 53:5)");
});

// ── buildCiteChip ────────────────────────────────────────────────────────────

test("buildCiteChip: prose → inline class only", () => {
  const c = loadCitations();
  const node = c.buildCiteChip("이사 53:5", null, null, "prose");
  assert.equal(node.tag, "span");
  assert.equal(node.attrs.role, "button");
  assert.equal(node.attrs.tabindex, "0");
  assert.equal(node.attrs.className, "cite-chip");
  assert.equal(node.attrs["data-cite-src"], "이사 53:5");
  assert.equal(node.attrs["data-cite-tradition"], undefined);
  assert.equal(node.attrs["data-cite-parallels"], undefined);
  assert.equal(node.textContent, "(이사 53:5)");
  // The small label is an inner span so the outer box keeps the verse's font height (ADR-022 §6).
  assert.equal(node.children[0].attrs.className, "cite-chip-label");
});

test("buildCiteChip: poetry → cite-chip--poetry block class", () => {
  const c = loadCitations();
  const node = c.buildCiteChip("이사 7:14", null, "칠십인역", "poetry");
  assert.equal(node.attrs.className, "cite-chip cite-chip--poetry");
  assert.equal(node.attrs["data-cite-tradition"], "칠십인역");
  assert.equal(node.textContent, "(칠십인역 이사 7:14)");
});

test("buildCiteChip: parallels stored as semicolon-joined data attr", () => {
  const c = loadCitations();
  const node = c.buildCiteChip(
    "출애 20:13", [{ ref: "신명 5:17" }, { ref: "마르 12:29" }], null, "prose",
  );
  assert.equal(node.attrs["data-cite-parallels"], "신명 5:17;마르 12:29");
});

test("buildCiteChip: per-parallel tradition serialized as `[전통]` inline (round-trips source markdown)", () => {
  // ADR-022 §2 개정: the data attr re-uses the markdown notation so the
  // click delegation can round-trip without a parallel out-of-band schema.
  const c = loadCitations();
  const node = c.buildCiteChip(
    "시편 16:8",
    [
      { ref: "신명 5:17" },
      { ref: "시편 16:8", tradition: "칠십인역" },
    ],
    null,
    "prose",
  );
  assert.equal(
    node.attrs["data-cite-parallels"],
    "신명 5:17;시편 16:8 [칠십인역]",
  );
});

test("buildCiteChip: aria-label includes display text", () => {
  const c = loadCitations();
  const node = c.buildCiteChip("이사 53:5", null, null, "prose");
  assert.match(node.attrs["aria-label"], /\(이사 53:5\).*본문 보기/);
});

// ── Notes: anchor wrapping + tooltip ─────────────────────────────────────────
// wrapNoteAnchorsInArticle and tooltip open/close are DOM-positioning logic
// (TreeWalker, getBoundingClientRect, viewport math) — covered by e2e rather
// than the vm stub harness here (tests/e2e/test_note_tooltip.py,
// test_lectionary_cites.py).

// ── setNoteAnchorsActive (setting 「인용·주석 표시」) ─────────────────────────
// A word note anchor stays in the text whatever the setting. Off, it is plain text — no role, tab stop or name — so
// it is not an invisible keyboard stop; on, a button named 「<어절> 주석 보기」. settings-ui.js applyCiteShow calls this
// on the anchors already drawn (구현하며 정함 2026-11-08).

/** A drawn word anchor: `<span class="note-anchor" data-note-anchor="…">`, attributes in a Map. `mark` is the paragraph
 *  mark (`.pilcrow`) it stands in, if any. */
function fakeWordAnchor(word, attrs = {}, mark = null) {
  const map = new Map(Object.entries({ "data-note-anchor": word, ...attrs }));
  return {
    textContent: word,
    attrs: map,
    getAttribute: (k) => (map.has(k) ? map.get(k) : null),
    setAttribute: (k, v) => { map.set(k, String(v)); },
    removeAttribute: (k) => { map.delete(k); },
    closest: (sel) => (sel === ".pilcrow" ? mark : null),
  };
}

/** A root whose querySelectorAll hands back `anchors` and records the selector asked for. */
function fakeRoot(anchors) {
  const asked = [];
  return { asked, querySelectorAll: (sel) => { asked.push(sel); return anchors; } };
}

test("setNoteAnchorsActive: off → a word anchor drawn as a button turns into plain text", () => {
  const c = loadCitations();
  const a = fakeWordAnchor("베델", { role: "button", tabindex: "0", "aria-label": "베델 주석 보기" });
  c.setNoteAnchorsActive(false, fakeRoot([a]));
  assert.equal(a.getAttribute("role"), null);
  assert.equal(a.getAttribute("tabindex"), null);
  assert.equal(a.getAttribute("aria-label"), null);   // a role-less span keeps no name of its own
  assert.equal(a.getAttribute("data-note-anchor"), "베델");   // the note stays for when the setting comes back on
});

test("setNoteAnchorsActive: on → a plain word anchor becomes a button named 「<어절> 주석 보기」", () => {
  const c = loadCitations();
  const a = fakeWordAnchor("베델");
  c.setNoteAnchorsActive(true, fakeRoot([a]));
  assert.equal(a.getAttribute("role"), "button");
  assert.equal(a.getAttribute("tabindex"), "0");
  assert.equal(a.getAttribute("aria-label"), "베델 주석 보기");
});

test("setNoteAnchorsActive: a note on the paragraph mark (¶) → the mark is aria-hidden only while the setting is off", () => {
  const c = loadCitations();
  const mark = fakeWordAnchor("¶", { "aria-hidden": "true" });
  const a = fakeWordAnchor("¶", {}, mark);
  c.setNoteAnchorsActive(true, fakeRoot([a]));
  assert.equal(a.getAttribute("aria-label"), "¶ 주석 보기");
  assert.equal(mark.getAttribute("aria-hidden"), null);   // a hidden parent would keep the button from a screen reader
  c.setNoteAnchorsActive(false, fakeRoot([a]));
  assert.equal(mark.getAttribute("aria-hidden"), "true");
});

test("setNoteAnchorsActive: looks at word anchors only — the ※ variant marker is a <button> CSS hides", () => {
  const c = loadCitations();
  const root = fakeRoot([]);
  c.setNoteAnchorsActive(true, root);
  assert.deepEqual(root.asked, [".note-anchor:not(.note-anchor--variant)"]);
});

// ── _noteTooltipTabTarget (known-issues §74 — Tab order around the tooltip) ──
// The tooltip sits at the end of <body>; while it is open Tab walks as if it followed its anchor. Plain strings stand
// in for the elements: the page is `… anchor → next …`, the tooltip holds `ref1, ref2`.

const TAB_AT = { anchor: "anchor", inside: ["ref1", "ref2"], after: "next" };

// The tooltip's controls are out of the page's Tab order (tabindex -1), so every step inside it is ours too.
test("_noteTooltipTabTarget: Tab on the anchor enters the tooltip, steps through it, then goes on to what follows the anchor", () => {
  const c = loadCitations();
  assert.equal(c._noteTooltipTabTarget({ ...TAB_AT, shift: false, active: "anchor" }), "ref1");
  assert.equal(c._noteTooltipTabTarget({ ...TAB_AT, shift: false, active: "ref1" }), "ref2");
  assert.equal(c._noteTooltipTabTarget({ ...TAB_AT, shift: false, active: "ref2" }), "next");
  assert.equal(c._noteTooltipTabTarget({ ...TAB_AT, shift: false, active: "next" }), null);   // the page's own order again
});

test("_noteTooltipTabTarget: Shift+Tab walks the same way back", () => {
  const c = loadCitations();
  assert.equal(c._noteTooltipTabTarget({ ...TAB_AT, shift: true, active: "next" }), "ref2");
  assert.equal(c._noteTooltipTabTarget({ ...TAB_AT, shift: true, active: "ref2" }), "ref1");
  assert.equal(c._noteTooltipTabTarget({ ...TAB_AT, shift: true, active: "ref1" }), "anchor");
  assert.equal(c._noteTooltipTabTarget({ ...TAB_AT, shift: true, active: "anchor" }), null);
});

test("_noteTooltipTabTarget: a tooltip with no control, or nothing after the anchor, leaves Tab to the browser", () => {
  const c = loadCitations();
  assert.equal(c._noteTooltipTabTarget({ ...TAB_AT, inside: [], shift: false, active: "anchor" }), null);   // a word note
  // The anchor is the page's last stop: the tooltip's controls stay in the Tab order, and the document order (the
  // tooltip is last in <body>) is already 「right after the anchor」 — both ways, coming back from outside the page too.
  for (const active of ["anchor", "ref1", "ref2"]) {
    assert.equal(c._noteTooltipTabTarget({ ...TAB_AT, after: null, shift: false, active }), null);
    assert.equal(c._noteTooltipTabTarget({ ...TAB_AT, after: null, shift: true, active }), null);
  }
});

// ── _outsideClickReturnsFocus (known-issues §73 — focus after a click outside the tooltip) ──
// Stand-in elements: `contains` follows a parent chain, `matches` answers for the interactive-control selector only.

function focusNode(name, { interactive = false, parent = null } = {}) {
  const node = {
    name, parent,
    contains(other) { for (let n = other; n; n = n.parent) if (n === node) return true; return false; },
    matches: () => interactive,
  };
  return node;
}

test("_outsideClickReturnsFocus: focus left on the body, the anchor, or in the tooltip goes back to the anchor", () => {
  const c = loadCitations();
  const body = focusNode("body");
  const anchor = focusNode("anchor", { parent: body });
  const tooltip = focusNode("tooltip", { parent: body });
  const ref = focusNode("ref", { interactive: true, parent: tooltip });
  const target = focusNode("text", { parent: body });
  for (const active of [null, body, anchor, ref]) {
    assert.equal(c._outsideClickReturnsFocus({ active, body, anchor, tooltip, target }), true, active?.name);
  }
});

test("_outsideClickReturnsFocus: a container the click landed in (main#app after the skip link) is not a choice — back to the anchor", () => {
  const c = loadCitations();
  const body = focusNode("body");
  const main = focusNode("main", { parent: body });
  const anchor = focusNode("anchor", { parent: main });
  const tooltip = focusNode("tooltip", { parent: body });
  const verse = focusNode("verse", { parent: main });
  assert.equal(c._outsideClickReturnsFocus({ active: main, body, anchor, tooltip, target: verse }), true);
});

test("_outsideClickReturnsFocus: a control the click focused, or a panel it opened, keeps focus", () => {
  const c = loadCitations();
  const body = focusNode("body");
  const anchor = focusNode("anchor", { parent: body });
  const tooltip = focusNode("tooltip", { parent: body });
  const gear = focusNode("gear", { interactive: true, parent: body });
  const icon = focusNode("svg", { parent: gear });
  const popover = focusNode("popover", { parent: body });   // focused by the gear's own click handler; does not hold the gear
  assert.equal(c._outsideClickReturnsFocus({ active: gear, body, anchor, tooltip, target: icon }), false);
  assert.equal(c._outsideClickReturnsFocus({ active: popover, body, anchor, tooltip, target: icon }), false);
});

// ── _findRelocated (ADR-003 — a verse printed in another chapter) ────────────
// A cite whose verse is not in its own chapter file is looked up in the neighbouring chapters by `chapter_ref`.
// The scan stops three chapters out (RELOCATION_MAX_DISTANCE) — before PR #353 리뷰(2026-10-17) a verse that is
// nowhere fetched every chapter of the book one by one (149 for the Psalms). The data test
// (citations.data.test.js) checks that every relocated verse in the real data lies within that distance.

// A fake book: chapter files built from `chapters` ({ [n]: verses }), every fetched chapter number recorded.
function relocationHarness(bookId, chapterCount, chapters) {
  const fetched = [];
  const c = loadCitations({
    booksPromise: Promise.resolve([{ id: bookId, chapter_count: chapterCount }]),
    fetch: async (url) => {
      const n = Number(String(url).match(/-(\d+)\.json$/)[1]);
      fetched.push(n);
      return { ok: true, json: async () => ({ verses: chapters[n] ?? [{ number: 1 }] }) };
    },
  });
  return { c, fetched };
}

test("_findRelocated: 어디에도 없는 절은 앞뒤 3장까지만 받고 멈춘다 — 책 전체를 받지 않는다", async () => {
  const { c, fetched } = relocationHarness("ps", 150, {});
  const r = await c._findRelocated("ps", 75, [{ startCh: 75, startV: 99, endCh: null, endV: null }]);
  assert.equal(r, null);
  assert.deepEqual([...fetched].sort((a, b) => a - b), [72, 73, 74, 76, 77, 78]);
});

test("_findRelocated: 책 끝 근처에서는 있는 장만 받는다", async () => {
  const { c, fetched } = relocationHarness("ps", 150, {});
  await c._findRelocated("ps", 149, [{ startCh: 149, startV: 99, endCh: null, endV: null }]);
  assert.deepEqual([...fetched].sort((a, b) => a - b), [146, 147, 148, 150]);
});

test("_findRelocated: 3장 떨어진 장에 옮겨 실린 절은 찾는다 — 욥기 27장의 24:18-24 같은 경우", async () => {
  const printed = [18, 19, 20].map((n) => ({ number: n, chapter_ref: 24 }));
  const { c, fetched } = relocationHarness("job", 42, { 27: [{ number: 17 }, ...printed, { number: 18 }] });
  const r = await c._findRelocated("job", 24, [{ startCh: 24, startV: 18, endCh: null, endV: 20 }]);
  assert.equal(r?.fromChapter, 27);
  assert.deepEqual(r.verses.map((v) => v.number), [18, 19, 20]);   // 27장 제 절(chapter_ref 없음)은 섞이지 않는다
  assert.equal(fetched.at(-1), 27);                                  // 찾은 장에서 멈춘다
});

// ── _citedChapters · _selectVerses (the chapters and verses the sheet shows for a cite) ──
// 인쇄본은 이사 41:6-7을 40장의 19절 뒤에 싣는다(ADR-003). 번호만 보고 고르면 1베드 1:24의 「이사 40:6-8」에 41:6-7이 붙었다(2026-12-30까지).

const part = (startCh, startV, endCh = null, endV = null) => ({ startCh, startV, endCh, endV });
const ISA_40 = [...Array.from({ length: 19 }, (_, i) => ({ number: i + 1 })), { number: 6, chapter_ref: 41 },
  { number: 7, chapter_ref: 41 }, ...Array.from({ length: 12 }, (_, i) => ({ number: i + 20 }))];
const picked = (c, verses, parts, ch) => [...c._selectVerses(verses, parts, ch)].map((v) => `${v.chapter_ref ?? ch}:${v.number}`);

test("_selectVerses: 그 장에 옮겨 실린 다른 장의 절은 번호가 같아도 고르지 않는다", () => {
  const c = loadCitations();
  assert.deepEqual(picked(c, ISA_40, [part(40, 6, null, 8)], 40), ["40:6", "40:7", "40:8"]);
  assert.deepEqual(picked(c, ISA_40, [part(40, 6)], 40), ["40:6"]);
});

test("_selectVerses: 두 장에 걸친 인용이 옮겨 실린 절까지 이르면 인쇄본의 자리에 넣는다", () => {
  const c = loadCitations();
  assert.deepEqual(picked(c, ISA_40, [part(40, 19, 41, 10)], 40).slice(0, 4), ["40:19", "41:6", "41:7", "40:20"]);
  assert.deepEqual(picked(c, ISA_40, [part(40, 30, 41, 6)], 40), ["41:6", "40:30", "40:31"]);
});

// 41:6은 41장의 차례에 `_findRelocated`가 40장에서 찾아 보인다. 40장에서도 고르면 두 번 나온다
test("_selectVerses: 이 장에 이르지 않는 자리의 옮겨 실린 절은 고르지 않는다", () => {
  const c = loadCitations();
  assert.deepEqual(picked(c, ISA_40, [part(40, 31), part(41, 6)], 40), ["40:31"]);
});

test("_selectVerses: 여러 장에 걸친 인용은 첫 장의 끝, 가운데 장의 전체, 끝 장의 처음이다", () => {
  const c = loadCitations();
  const verses = [1, 2, 3, 4].map((number) => ({ number }));
  const parts = [part(18, 3, 20, 2)];
  assert.deepEqual(picked(c, verses, parts, 18), ["18:3", "18:4"]);
  assert.deepEqual(picked(c, verses, parts, 19), ["19:1", "19:2", "19:3", "19:4"]);
  assert.deepEqual(picked(c, verses, parts, 20), ["20:1", "20:2"]);
});

test("_selectVerses: 쉼표로 나눈 자리마다 제 장의 절만 고른다", () => {
  const c = loadCitations();
  const verses = [1, 2, 3, 4].map((number) => ({ number }));
  const parts = [part(17, 1), part(17, 3, null, 4), part(19, 2)];
  assert.deepEqual(picked(c, verses, parts, 17), ["17:1", "17:3", "17:4"]);
  assert.deepEqual(picked(c, verses, parts, 19), ["19:2"]);
});

// 이사 36장의 ※ 「2열왕 18:13-20:19」는 첫 장과 끝 장만 받아 19장이 빠졌다(2026-12-30까지)
test("_citedChapters: 첫 장과 끝 장 사이의 장도 든다", () => {
  const c = loadCitations();
  assert.deepEqual([...c._citedChapters([part(18, 13, 20, 19)])], [18, 19, 20]);
  assert.deepEqual([...c._citedChapters([part(19, 15), part(17, 6), part(19, 21)])], [17, 19]);
});
