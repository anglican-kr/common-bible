// ── Unit tests for js/app/helpers.js ────────────────────────────────────────
// Run with: node --test tests/unit/helpers.test.js
//
// Loads the full helpers.js IIFE in a vm context with a hand-written DOM
// stub. The stub is deliberately minimal — only the surface helpers.js
// touches (createElement, querySelectorAll on document AND container,
// activeElement, focus(), addEventListener / dispatch). This avoids jsdom
// while still letting us test focus-trap key cycling and inert toggling.
//
// Sections:
//   - _$ (getElementById wrapper)
//   - chUnit (psalms and 전례시편 vs everything else, no unit for the canticles), chUnitNoun, chapterTitle, chapterLabel,
//     missingChapterText (the 송가 name in place of a chapter number, ADR-047)
//   - el (createElement + attrs + children)
//   - clearNode (firstChild loop)
//   - hangingQuoteClass (leading quote → gutter class, straight + curly)
//   - quoteRuns (a quote and the character beside it on each side that is not a space stay on one poetry line, ADR-053 §2)
//   - quoteRunPlan (where those runs fall on a line's pieces of text: text nodes, highlights, whole note anchors, #1221)
//   - missingQuotes · verseRuns (the quotes an excerpt lost to the verses left out, and the runs of verses that follow
//     each other in the text, ADR-038 §3 「독서 렌더」)
//   - holdStart (where the box that holds a responsory ◯ on the line of the letter before it starts, ADR-053 §2)
//   - setInert (inert + aria-hidden toggle on selector matches)
//   - trapFocus (Tab / Shift-Tab cycling within a container)
//   - dragReleaseAction (bottom-sheet drag-resize release thresholds)
//   - icon · headerIcon · ICON_PATHS · HEADER_ICON_PATHS (Phosphor SVG — one spec and one path per glyph, ADR-108; index.html's copies)
//   - isModifiedClick (modifier / non-primary clicks the page leaves to the browser)
//   - focusSpotOf · restoreFocusSpot (the router puts focus back on the pressed control after a redraw)
//   - isFormerNorthChurch · parishGroups (the 소속교회 list from the parish table, ADR-041 §6)
//   - LARGE_LAYOUT_QUERY (the layout condition is written once in JS and only as two queries in CSS, ADR-050 §2)
//   - versionFooter · shownVersion (the settings version line: the data build on every host, the app build on dev hosts, ADR-070 §4)
//   - isDevHost (the dev hosts: the version line's commit link, the settings screen diagnostic, known-issues §93)
//   - revealScrollLeft (where a tab row that scrolls sideways stops to show the chosen tab, ADR-068 §1)

import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadAppHelpers } from "./harness.js";
import { loadPage, pinnedBar } from "./dom-stub.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOURCE_PATH = path.resolve(__dirname, "../../js/app/helpers.js");
// Strip the trailing `export {};` ESM marker so vm.runInContext (classic
// script) accepts it.
const SOURCE = fs.readFileSync(SOURCE_PATH, "utf8")
  .replace(/\nexport\s*\{\s*\}\s*;?\s*$/, "");

// ── Loader ──────────────────────────────────────────────────────────────────
// The DOM stub and the loader are in dom-stub.js, shared with bars.test.js: helpers.js and bars.js load into one page
// (restoreFocusSpot reads the top bar through bars.js).

/** @param {{ anchoring?: boolean }} [opts] */
function loadHelpers(opts = {}) {
  return loadPage(opts);
}

// ── _$ ──────────────────────────────────────────────────────────────────────

test("_$: returns the element with the given id", () => {
  const h = loadHelpers();
  const target = h.helpers.el("button", { id: "go" });
  // `el()` doesn't attach to the document, but it still registers the node;
  // _$ uses getElementById which scans the registry.
  assert.equal(h.helpers._$("go"), target);
});

test("_$: returns null when no element matches", () => {
  const h = loadHelpers();
  assert.equal(h.helpers._$("missing"), null);
});

// ── chUnit ──────────────────────────────────────────────────────────────────

test("chUnit: 'ps' returns '편'", () => {
  const h = loadHelpers();
  assert.equal(h.helpers.chUnit("ps"), "편");
});

test("chUnit: 전례시편 'lps'도 '편'이다(ADR-046 §4)", () => {
  const h = loadHelpers();
  assert.equal(h.helpers.chUnit("lps"), "편");
});

test("chUnit: any other book id returns '장'", () => {
  const h = loadHelpers();
  assert.equal(h.helpers.chUnit("gen"), "장");
  assert.equal(h.helpers.chUnit("rev"), "장");
  assert.equal(h.helpers.chUnit(""), "장");
  assert.equal(h.helpers.chUnit("PS"), "장");  // case-sensitive
});

test("chUnit: 송가 'cant'에는 단위가 없다(ADR-047 §1)", () => {
  const h = loadHelpers();
  assert.equal(h.helpers.chUnit("cant"), "");
});

// ── chUnitNoun, chapterTitle, chapterLabel, missingChapterText (ADR-047) ─────

const CANTICLES = {
  id: "cant", name_ko: "성무일과 송가", short_name_ko: "송가", chapter_count: 13,
  titles: { 1: "모세송가", 5: "이사야 둘째 송가", 6: "이사야 셋째 송가", 7: "참회송가" },
};

test("chUnitNoun: 단위를 이름으로 쓰는 자리는 「장」, 「편」이고 송가는 「송가」다", () => {
  const h = loadHelpers();
  assert.equal(h.helpers.chUnitNoun("gen"), "장");
  assert.equal(h.helpers.chUnitNoun("ps"), "편");
  assert.equal(h.helpers.chUnitNoun("lps"), "편");
  assert.equal(h.helpers.chUnitNoun("cant"), "송가");
});

test("chapterTitle: books.json의 송가 이름을 읽고, 다른 책이나 없는 번호는 null이다", () => {
  const h = loadHelpers();
  const { chapterTitle } = h.helpers;
  assert.equal(chapterTitle(CANTICLES, 6), "이사야 셋째 송가");
  assert.equal(chapterTitle(CANTICLES, "6"), "이사야 셋째 송가");
  assert.equal(chapterTitle(CANTICLES, 14), null);
  assert.equal(chapterTitle(CANTICLES, "toString"), null);   // only its own keys
  assert.equal(chapterTitle(CANTICLES, null), null);
  assert.equal(chapterTitle({ id: "gen", name_ko: "창세기" }, 1), null);
  assert.equal(chapterTitle(null, 1), null);
  assert.equal(chapterTitle(undefined, 1), null);
  assert.equal(chapterTitle({ id: "cant", titles: { 6: "" } }, 6), null);
});

test("chapterSource: books.json의 송가 출처를 읽고, 출처가 없는 송가나 다른 책은 null이다(ADR-047 §6)", () => {
  const h = loadHelpers();
  const { chapterSource } = h.helpers;
  const book = { id: "cant", sources: { 3: "다니 3:57-90 비교", 12: "루가 1:46-55" } };
  assert.equal(chapterSource(book, 12), "루가 1:46-55");
  assert.equal(chapterSource(book, "3"), "다니 3:57-90 비교");
  assert.equal(chapterSource(book, 2), null);   // 하느님 찬미송가에는 기도서가 출처를 인쇄하지 않았다
  assert.equal(chapterSource(book, "toString"), null);
  assert.equal(chapterSource(book, null), null);
  assert.equal(chapterSource(CANTICLES, 6), null);   // 그 칸이 없는 옛 books.json
  assert.equal(chapterSource({ id: "cant", sources: { 6: "" } }, 6), null);
  assert.equal(chapterSource(null, 1), null);
});

test("chapterLabel: 「책 N장」, 「시편 N편」이고 송가는 책 이름 없이 송가 이름이다", () => {
  const h = loadHelpers();
  const { chapterLabel } = h.helpers;
  assert.equal(chapterLabel({ id: "gen", name_ko: "창세기" }, 3), "창세기 3장");
  assert.equal(chapterLabel({ id: "ps", name_ko: "시편" }, 23), "시편 23편");
  assert.equal(chapterLabel({ id: "mark", name_ko: "마르코의 복음서" }, 1, "마르코"), "마르코 1장");
  assert.equal(chapterLabel(CANTICLES, 6), "이사야 셋째 송가");
  assert.equal(chapterLabel(CANTICLES, 6, "송가"), "이사야 셋째 송가");
  // 이름이 없으면(그 칸이 없는 books.json) 번호만 남는다 — 「장」은 붙이지 않는다
  assert.equal(chapterLabel({ id: "cant", name_ko: "성무일과 송가" }, 6), "성무일과 송가 6");
});

test("verseRefLabel: 「책 장:절」이고 송가는 송가 이름과 절이다(복사 출처와 북마크 이름, ADR-047 §1)", () => {
  const h = loadHelpers();
  const { verseRefLabel } = h.helpers;
  assert.equal(verseRefLabel({ id: "john" }, 3, "16", "요한의 복음서"), "요한의 복음서 3:16");
  assert.equal(verseRefLabel(CANTICLES, 6, "1-3", "성무일과 송가"), "이사야 셋째 송가 1-3");
  assert.equal(verseRefLabel(CANTICLES, 2, "1-3", "송가"), "송가 2:1-3");   // 이름이 없는 번호
  assert.equal(verseRefLabel(undefined, 6, "1", "cant"), "cant 6:1");
});

test("hasBatchim: 끝 글자의 받침 — 한글 음절이 아니면 없다", () => {
  const h = loadHelpers();
  const { hasBatchim } = h.helpers;
  assert.equal(hasBatchim("장"), true);
  assert.equal(hasBatchim("편"), true);
  assert.equal(hasBatchim("송가"), false);
  assert.equal(hasBatchim("23"), false);
});

test("missingChapterText: 없는 장의 안내 — 송가는 「14번 송가가 없습니다」", () => {
  const h = loadHelpers();
  const { missingChapterText } = h.helpers;
  assert.equal(missingChapterText("john", "요한의 복음서", 99), "요한의 복음서에는 99장이 없습니다");
  assert.equal(missingChapterText("ps", "시편", 151), "시편에는 151편이 없습니다");
  assert.equal(missingChapterText("cant", "성무일과 송가", 14), "성무일과 송가에는 14번 송가가 없습니다");
});

// ── el ──────────────────────────────────────────────────────────────────────

test("el: creates an element with the given tag", () => {
  const h = loadHelpers();
  const node = h.helpers.el("div");
  assert.equal(node.tagName, "DIV");
});

test("el: applies className via attrs.className", () => {
  const h = loadHelpers();
  const node = h.helpers.el("button", { className: "primary big" });
  assert.equal(node.className, "primary big");
});

test("el: applies textContent via attrs.textContent", () => {
  const h = loadHelpers();
  const node = h.helpers.el("span", { textContent: "안녕" });
  assert.equal(node.textContent, "안녕");
});

test("el: applies other attrs via setAttribute", () => {
  const h = loadHelpers();
  const node = h.helpers.el("a", { href: "/gen/1", id: "x", "aria-label": "구약" });
  assert.equal(node.getAttribute("href"), "/gen/1");
  assert.equal(node.getAttribute("id"), "x");
  assert.equal(node.getAttribute("aria-label"), "구약");
});

test("el: appends string children as text nodes", () => {
  const h = loadHelpers();
  const node = h.helpers.el("p", null, "사랑은 ", "오래 참고");
  // Two text node children
  assert.equal(node._children.length, 2);
  assert.equal(node._children[0].nodeType, 3);
  assert.equal(node._children[0].data, "사랑은 ");
  assert.equal(node._children[1].data, "오래 참고");
});

test("el: appends Node children directly", () => {
  const h = loadHelpers();
  const inner = h.helpers.el("strong", null, "사랑");
  const outer = h.helpers.el("p", null, "은 ", inner, " 오래 참고");
  assert.equal(outer._children.length, 3);
  assert.equal(outer._children[1], inner);
});

test("el: skips null/undefined children", () => {
  const h = loadHelpers();
  const node = h.helpers.el("div", null, "a", null, undefined, "b");
  assert.equal(node._children.length, 2);
  assert.equal(node._children[0].data, "a");
  assert.equal(node._children[1].data, "b");
});

test("el: handles null/undefined attrs (no throw, no attrs set)", () => {
  const h = loadHelpers();
  const a = h.helpers.el("div", null);
  const b = h.helpers.el("div", undefined);
  assert.deepEqual(a._attrs, {});
  assert.deepEqual(b._attrs, {});
});

test("el: numeric / boolean attribute values are coerced via setAttribute (string)", () => {
  const h = loadHelpers();
  const node = h.helpers.el("textarea", { rows: 4, readOnly: true });
  assert.equal(node.getAttribute("rows"), "4");
  assert.equal(node.getAttribute("readOnly"), "true");
});

// ── clearNode ──────────────────────────────────────────────────────────────

test("clearNode: removes all children", () => {
  const h = loadHelpers();
  const node = h.helpers.el("ul", null,
    h.helpers.el("li"), h.helpers.el("li"), h.helpers.el("li"));
  assert.equal(node._children.length, 3);
  h.helpers.clearNode(node);
  assert.equal(node._children.length, 0);
  assert.equal(node.firstChild, null);
});

test("clearNode: empty node is a no-op", () => {
  const h = loadHelpers();
  const node = h.helpers.el("div");
  assert.doesNotThrow(() => h.helpers.clearNode(node));
  assert.equal(node._children.length, 0);
});

test("clearNode: only removes direct children (not deeper)", () => {
  const h = loadHelpers();
  const grandchild = h.helpers.el("span", null, "deep");
  const child = h.helpers.el("p", null, grandchild);
  const root = h.helpers.el("div", null, child);
  h.helpers.clearNode(root);
  assert.equal(root._children.length, 0);
  // The grandchild is still attached to its (now-detached) parent
  assert.equal(child._children.length, 1);
  assert.equal(child._children[0], grandchild);
});

// ── hangingQuoteClass ───────────────────────────────────────────────────────

test("hangingQuoteClass: straight double quote hangs with the wide offset", () => {
  const h = loadHelpers();
  assert.equal(h.helpers.hangingQuoteClass('"'), "hanging-quote");
});

test("hangingQuoteClass: curly double quotes hang with their own offset", () => {
  const h = loadHelpers();
  // Liturgical psalter text is typeset with “ ” (ADR-039). A poetry line may
  // open with either, and both are wider than the straight form (0.444em vs
  // 0.389em), so they carry the --curly offset.
  assert.equal(h.helpers.hangingQuoteClass("“"), "hanging-quote hanging-quote--curly");
  assert.equal(h.helpers.hangingQuoteClass("”"), "hanging-quote hanging-quote--curly");
});

test("hangingQuoteClass: straight single quote gets the narrow offset", () => {
  const h = loadHelpers();
  assert.equal(
    h.helpers.hangingQuoteClass("'"),
    "hanging-quote hanging-quote--single",
  );
});

test("hangingQuoteClass: curly single quotes get the narrow offset", () => {
  const h = loadHelpers();
  assert.equal(
    h.helpers.hangingQuoteClass("‘"),
    "hanging-quote hanging-quote--single",
  );
  assert.equal(
    h.helpers.hangingQuoteClass("’"),
    "hanging-quote hanging-quote--single",
  );
});

test("hangingQuoteClass: non-quote characters do not hang", () => {
  const h = loadHelpers();
  assert.equal(h.helpers.hangingQuoteClass("주"), "");
  assert.equal(h.helpers.hangingQuoteClass("("), "");
  assert.equal(h.helpers.hangingQuoteClass("¶"), "");
});

test("hangingQuoteClass: empty line and undefined do not hang", () => {
  const h = loadHelpers();
  // `line[0]` is undefined on an empty line — must not throw or hang.
  assert.equal(h.helpers.hangingQuoteClass(undefined), "");
  assert.equal(h.helpers.hangingQuoteClass(""), "");
});

// ── quoteRuns ──────────────────────────────────────────────────────────────

/** @param {string} text @returns {string[]} the run texts, as an array of this realm (the vm's arrays compare unequal) */
function runTexts(h, text) {
  return Array.from(h.helpers.quoteRuns(text), ([s, e]) => text.slice(s, e));
}

test("quoteRuns: a closing quote between a word and its particle holds both letters (이사 1:26, 61:3)", () => {
  const h = loadHelpers();
  assert.deepEqual(runTexts(h, "그제야 너는 ‘정의의 도시, 성실한 마을’이라 불릴 것이다. "), ["‘정", "을’이"]);
  assert.deepEqual(runTexts(h, "‘주께서 심으신 정의의 느티나무 숲’이라 하여라. "), ["‘주", "숲’이"]);
  assert.deepEqual(runTexts(h, "너의 이름은 “찬양”이라 이름지어 "), ["“찬양”이"]);
});

test("quoteRuns: a quote with a space on one side goes with the character on its other side (전례시편 96:10)", () => {
  const h = loadHelpers();
  // Safari on an iPhone broke after this 「“」 and left it at the end of the line (2026-11-24).
  assert.deepEqual(runTexts(h, "이 땅을 든든하게 세우신 주 앞에서 “주님이 왕이시다.”고 만방에 외쳐라.\u00a0"), ["“주", ".”고"]);
  assert.deepEqual(runTexts(h, "너는 ‘정의의 도시’ 하고 "), ["‘정", "시’"]);   // opening after a space, closing before one
  assert.deepEqual(runTexts(h, "“주여, 어찌하여” "), ["“주", "여”"]);        // a text that opens and ends with quotes
  assert.deepEqual(runTexts(h, "말하였다.” "), [".”"]);
  assert.deepEqual(runTexts(h, "말하였다.”"), [".”"]);                       // at the end of the text too
  assert.deepEqual(runTexts(h, "아이고!’ 곡하는"), ["!’"]);
});

test("quoteRuns: a quote with spaces on both sides makes no run", () => {
  const h = loadHelpers();
  assert.deepEqual(runTexts(h, "가 “ 나"), []);
  assert.deepEqual(runTexts(h, "”"), []);
});

test("quoteRuns: runs that touch become one, and straight quotes count too", () => {
  const h = loadHelpers();
  assert.deepEqual(runTexts(h, "이것은 ‘가’라 한다 "), ["‘가’라"]);
  assert.deepEqual(runTexts(h, "부르기를‘나의 백성’이라"), ["를‘나", "성’이"]);
  assert.deepEqual(runTexts(h, "그것을 '말씀'이라 하였다"), ["'말씀'이"]);   // 「'말」 and 「씀'이」 touch
  assert.deepEqual(runTexts(h, "하였다.’”그리고"), [".’”그"]);   // two quotes in a row are one run
  assert.deepEqual(runTexts(h, "구원하리라.’” "), [".’”"]);
  assert.deepEqual(runTexts(h, "보고 “‘일어나"), ["“‘일"]);
  assert.deepEqual(runTexts(h, "일반 글"), []);
  assert.deepEqual(runTexts(h, ""), []);
});

test("quoteRuns: a no-break space is a space — the quote before ◯ goes only with the letter before it", () => {
  const h = loadHelpers();
  assert.deepEqual(runTexts(h, "‘하느님’\u00a0"), ["‘하", "님’"]);
  assert.deepEqual(runTexts(h, "‘주님’\u00a0"), ["‘주님’"]);   // 「‘주」 and 「님’」 touch
});

// ── quoteRunPlan ───────────────────────────────────────────────────────────
// A line's text comes in pieces: text nodes, a search highlight's text, a note anchor taken whole (null), and breaks
// ("") where another element stands (helpers.js wrapQuoteRunsInLine, ADR-053 §2, #1221).

/** @returns {number[][]} the plan as arrays of this realm */
function planOf(h, pieces) {
  return JSON.parse(JSON.stringify(h.helpers.quoteRunPlan(pieces)));
}

test("quoteRunPlan: an opening quote after a space goes with the next letter in the same piece (기원송가 안내, #1221)", () => {
  const h = loadHelpers();
  const text = "‘우리에게 오시어’는 대림절에, ‘영광송’은 성탄과";
  // 「‘영광송’은」 has three letters between its quotes, so its two runs do not touch.
  assert.deepEqual(planOf(h, [text]).map(([, a, , b]) => text.slice(a, b)), ["‘우", "어’는", "‘영", "송’은"]);
});

test("quoteRunPlan: a run crosses into a search highlight on either side of the quote", () => {
  const h = loadHelpers();
  // 「… ‘」 + mark 「영광송」 + 「’은 …」: the opener takes the highlight's first letter, the closer its last.
  assert.deepEqual(planOf(h, ["대림절에, ‘", "영광송", "’은 성탄"]), [[0, 6, 1, 1], [1, 2, 2, 2]]);
  // A one-letter highlight between the quotes joins the two runs into one.
  assert.deepEqual(planOf(h, ["말 ‘", "가", "’라"]), [[0, 2, 2, 2]]);
});

test("quoteRunPlan: a break stops a run and a note anchor goes in whole", () => {
  const h = loadHelpers();
  // The U+2060 after a verse number is a break: the opener at the head of the text goes only with the letter after it.
  assert.deepEqual(planOf(h, ["", "“주님이 왕이시다.”"]), [[1, 0, 1, 2], [1, 9, 1, 11]]);
  // An element in between (a button, a chip) is a break too: the quote before it makes no run with it.
  assert.deepEqual(planOf(h, ["가 ‘", "", "다"]), []);
  // A word note anchor with no space is one letter, taken whole: offsets 0 and 1.
  assert.deepEqual(planOf(h, ["그는 ‘", null, "’라 하였다"]), [[0, 3, 2, 2]]);
  assert.deepEqual(planOf(h, [null, "’라"]), [[0, 0, 1, 2]]);
});

test("quoteRunPlan: text with no quote makes no run", () => {
  const h = loadHelpers();
  assert.deepEqual(planOf(h, ["일반 글", "", "강조"]), []);
  assert.deepEqual(planOf(h, []), []);
});

// ── missingQuotes ──────────────────────────────────────────────────────────
// An excerpt can lose one side of a pair to the verses left out (ADR-038 §3 「독서 렌더」).

/** @returns {{ open: string, close: string }} the result as a plain object of this realm */
function missingOf(h, text) {
  return JSON.parse(JSON.stringify(h.helpers.missingQuotes(text)));
}

test("missingQuotes: a closing quote with no opener asks for the opener (이사 45:6하-8)", () => {
  const h = loadHelpers();
  assert.deepEqual(missingOf(h, "내가 야훼다. 누가 또 있느냐? 빛을 만든 것도 나요, … 창조한 것은 나 야훼다.”"), { open: "“", close: "" });
});

test("missingQuotes: an opener left open asks for the closer (이사 7:10-16)", () => {
  const h = loadHelpers();
  assert.deepEqual(missingOf(h, "이사야가 말하였다. “다윗 왕실은 들어라. … 저 두 왕의 땅은 황무지가 되리라."), { open: "", close: "”" });
});

test("missingQuotes: nested quotes missing on both levels come outer first in front, inner first behind", () => {
  const h = loadHelpers();
  // 에제 17:22-24 ends 「…이룬다.’”」 with both openers before the reading.
  assert.deepEqual(missingOf(h, "주 야훼가 말한다. … 말한 대로 이룬다.’”"), { open: "“‘", close: "" });
  assert.deepEqual(missingOf(h, "이룬다.’” 그리고 “너는 ‘가라"), { open: "“‘", close: "’”" });
});

test("missingQuotes: balanced text and text without quotes need nothing", () => {
  const h = loadHelpers();
  assert.deepEqual(missingOf(h, "“가 ‘나’ 다” 라"), { open: "", close: "" });
  assert.deepEqual(missingOf(h, "들어라, 이스라엘아."), { open: "", close: "" });
  assert.deepEqual(missingOf(h, ""), { open: "", close: "" });
});

test("missingQuotes: crossed pairs add nothing rather than a guess", () => {
  const h = loadHelpers();
  assert.deepEqual(missingOf(h, "“가 ‘나” 다’"), { open: "", close: "" });
});

// ── verseRuns ──────────────────────────────────────────────────────────────

/** A verse of a synthetic chapter. @param {number} n @param {object} [extra] */
const vOf = (n, extra = {}) => ({ number: n, segments: [], ...extra });

/** @returns {number[][]} the runs as arrays of this realm */
function runsOf(h, picks) {
  return JSON.parse(JSON.stringify(h.helpers.verseRuns(picks)));
}

test("verseRuns: a skipped verse starts a new run (이사 61:1-4, 8-11)", () => {
  const h = loadHelpers();
  const verses = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((n) => vOf(n));
  const picks = [0, 1, 2, 3, 7, 8].map((i) => ({ chapter: 61, verses, verse: verses[i] }));
  assert.deepEqual(runsOf(h, picks), [[0, 1, 2, 3], [4, 5]]);
});

test("verseRuns: a verse moved in from another chapter between two picks does not break the run (이사 40의 41:6-7)", () => {
  const h = loadHelpers();
  const verses = [vOf(19), vOf(6, { chapter_ref: 41 }), vOf(7, { chapter_ref: 41 }), vOf(20)];
  assert.deepEqual(runsOf(h, [{ chapter: 40, verses, verse: verses[0] }, { chapter: 40, verses, verse: verses[3] }]), [[0, 1]]);
});

test("verseRuns: a verse of the Greek text between two picks breaks the run", () => {
  const h = loadHelpers();
  const verses = [vOf(1), vOf(1, { lxx_only: true }), vOf(2)];
  assert.deepEqual(runsOf(h, [{ chapter: 4, verses, verse: verses[0] }, { chapter: 4, verses, verse: verses[2] }]), [[0], [1]]);
});

test("verseRuns: the last verse of a chapter runs on into the first verse of the next (요나 1:1-2:2)", () => {
  const h = loadHelpers();
  const one = [vOf(15), vOf(16), vOf(17)];
  const two = [vOf(1), vOf(2)];
  const picks = [{ chapter: 1, verses: one, verse: one[1] }, { chapter: 1, verses: one, verse: one[2] },
    { chapter: 2, verses: two, verse: two[0] }, { chapter: 2, verses: two, verse: two[1] }];
  assert.deepEqual(runsOf(h, picks), [[0, 1, 2, 3]]);
});

test("verseRuns: a verse moved in at a chapter's end does not stop the run going on into the next chapter", () => {
  const h = loadHelpers();
  const one = [vOf(16), vOf(17), vOf(9, { chapter_ref: 3 })];
  const two = [vOf(13, { chapter_ref: 1 }), vOf(1)];
  assert.deepEqual(runsOf(h, [{ chapter: 1, verses: one, verse: one[1] }, { chapter: 2, verses: two, verse: two[1] }]), [[0, 1]]);
});

test("verseRuns: a chapter left before its last verse, or a chapter skipped, does not run on", () => {
  const h = loadHelpers();
  const one = [vOf(16), vOf(17)];
  const two = [vOf(1), vOf(2)];
  const three = [vOf(1)];
  assert.deepEqual(runsOf(h, [{ chapter: 1, verses: one, verse: one[0] }, { chapter: 2, verses: two, verse: two[0] }]), [[0], [1]]);
  assert.deepEqual(runsOf(h, [{ chapter: 1, verses: one, verse: one[1] }, { chapter: 3, verses: three, verse: three[0] }]), [[0], [1]]);
  assert.deepEqual(runsOf(h, [{ chapter: 1, verses: one, verse: one[1] }, { chapter: 2, verses: two, verse: two[1] }]), [[0], [1]]);
});

test("verseRuns: no picks make no runs", () => {
  const h = loadHelpers();
  assert.deepEqual(runsOf(h, []), []);
});

// ── holdStart ──────────────────────────────────────────────────────────────

/** @param {ReturnType<typeof loadHelpers>} h @param {string} text @returns {string | null} the part of `text` the ◯ box holds */
function heldText(h, text) {
  const at = h.helpers.holdStart(text);
  return at < 0 ? null : text.slice(at);
}

test("holdStart: the box holds the last letter and what follows it — the punctuation and the no-break space", () => {
  const h = loadHelpers();
  // Safari on an iPhone broke between 「경배하여라.」 and the no-break space (전례시편 96:9, 2026-11-24).
  assert.equal(heldText(h, "거룩한 광채 입으신 주님을 경배하여라. "), "라. ");
  assert.equal(heldText(h, "그는 정의로 세상을 재판하시며 "), "며 ");
  assert.equal(heldText(h, "하느님이 어디 있느냐?” "), "냐?” ");   // 전례시편 10:4
  assert.equal(heldText(h, "끊어 버리자!”, "), "자!”, ");          // 전례시편 2:3
  assert.equal(heldText(h, "영광이 성부와 성자와 성령께"), "께");           // 영광송: ◯ 앞에 공백이 없다
});

test("holdStart: after a space when only punctuation follows it; -1 when the text has no letter or space", () => {
  const h = loadHelpers();
  assert.equal(heldText(h, "그 날에 — "), "— ");
  assert.equal(heldText(h, "주님의 것 "), "");          // the box starts after the space and takes nothing from this text
  assert.equal(h.helpers.holdStart(". "), -1);    // the letter is in a box before it (a note anchor, a highlight)
  assert.equal(h.helpers.holdStart("⁠"), -1);
  assert.equal(h.helpers.holdStart(""), -1);
});

// ── setInert ───────────────────────────────────────────────────────────────

test("setInert: on=true sets .inert and aria-hidden on every match", () => {
  const h = loadHelpers();
  const a = h.helpers.el("main", { id: "m" });
  const b = h.helpers.el("aside");
  const c = h.helpers.el("nav");
  // Wire them under a notional document root so querySelectorAll can find them
  // — our registry-based document.querySelectorAll works without a tree.
  h.helpers.setInert(true, "main, aside, nav");
  for (const n of [a, b, c]) {
    assert.equal(n.inert, true);
    assert.equal(n.getAttribute("aria-hidden"), "true");
  }
});

test("setInert: on=false clears .inert and removes aria-hidden", () => {
  const h = loadHelpers();
  const a = h.helpers.el("main");
  a.inert = true;
  a.setAttribute("aria-hidden", "true");
  h.helpers.setInert(false, "main");
  assert.equal(a.inert, false);
  assert.equal(a.getAttribute("aria-hidden"), null);
});

test("setInert: no-op when no elements match", () => {
  const h = loadHelpers();
  assert.doesNotThrow(() => h.helpers.setInert(true, "section.does-not-exist"));
});

test("setInert: comma selector hits multiple element types", () => {
  const h = loadHelpers();
  const m = h.helpers.el("main");
  const x = h.helpers.el("aside");
  const y = h.helpers.el("nav");  // also matched
  h.helpers.setInert(true, "main, aside");
  assert.equal(m.inert, true);
  assert.equal(x.inert, true);
  assert.equal(y.inert, false, "nav not in selector list");
});

// ── trapFocus ───────────────────────────────────────────────────────────────

function makeKeyEvent(key, opts = {}) {
  return {
    key,
    shiftKey: !!opts.shiftKey,
    _prevented: false,
    preventDefault() { this._prevented = true; },
  };
}

function buildFocusableContainer(helpers) {
  // Three focusable elements inside a container. Selector match relies on
  // 'a[href]', 'button:not([disabled])', 'input:not([disabled])'.
  const link = helpers.el("a", { href: "/x" });
  const btn = helpers.el("button");
  const inp = helpers.el("input");
  const container = helpers.el("div", null, link, btn, inp);
  return { container, link, btn, inp };
}

test("trapFocus: returns a cleanup function", () => {
  const h = loadHelpers();
  const { container } = buildFocusableContainer(h.helpers);
  const cleanup = h.helpers.trapFocus(container);
  assert.equal(typeof cleanup, "function");
});

test("trapFocus: non-Tab keys do not preventDefault and do not move focus", () => {
  const h = loadHelpers();
  const { container, link } = buildFocusableContainer(h.helpers);
  link.focus();
  h.helpers.trapFocus(container);
  const e = makeKeyEvent("Enter");
  container._dispatch("keydown", e);
  assert.equal(e._prevented, false);
  assert.equal(h.dom.getActive(), link, "focus unchanged");
});

test("trapFocus: empty container (no focusables) is a silent no-op on Tab", () => {
  const h = loadHelpers();
  const container = h.helpers.el("div");  // no children
  h.helpers.trapFocus(container);
  const e = makeKeyEvent("Tab");
  assert.doesNotThrow(() => container._dispatch("keydown", e));
  assert.equal(e._prevented, false);
});

test("trapFocus: Tab from the last focusable wraps to the first", () => {
  const h = loadHelpers();
  const { container, link, inp } = buildFocusableContainer(h.helpers);
  inp.focus();  // last focusable
  h.helpers.trapFocus(container);
  const e = makeKeyEvent("Tab");
  container._dispatch("keydown", e);
  assert.equal(e._prevented, true);
  assert.equal(h.dom.getActive(), link, "focus wrapped to first");
});

test("trapFocus: Shift+Tab from the first focusable wraps to the last", () => {
  const h = loadHelpers();
  const { container, link, inp } = buildFocusableContainer(h.helpers);
  link.focus();  // first focusable
  h.helpers.trapFocus(container);
  const e = makeKeyEvent("Tab", { shiftKey: true });
  container._dispatch("keydown", e);
  assert.equal(e._prevented, true);
  assert.equal(h.dom.getActive(), inp, "focus wrapped to last");
});

test("trapFocus: skips unrendered focusables when wrapping (display: none close row)", () => {
  const h = loadHelpers();
  const { container, link, btn, inp } = buildFocusableContainer(h.helpers);
  link._rendered = false;  // first in DOM order but not rendered
  btn.focus();  // first rendered focusable
  h.helpers.trapFocus(container);
  const back = makeKeyEvent("Tab", { shiftKey: true });
  container._dispatch("keydown", back);
  assert.equal(back._prevented, true);
  assert.equal(h.dom.getActive(), inp, "Shift+Tab from the first rendered stop wraps to the last");
  const fwd = makeKeyEvent("Tab");
  container._dispatch("keydown", fwd);
  assert.equal(fwd._prevented, true);
  assert.equal(h.dom.getActive(), btn, "Tab from the last wraps to the first rendered stop");
});

test("trapFocus: skips focusables inside an inert subtree (the date picker's months kept beside the shown one)", () => {
  const h = loadHelpers();
  const link = h.helpers.el("a", { href: "/x" });
  const btn = h.helpers.el("button");
  const besideLink = h.helpers.el("a", { href: "/y" });
  const beside = h.helpers.el("div", null, besideLink);
  beside.setAttribute("inert", "");
  const container = h.helpers.el("div", null, link, btn, beside);
  btn.focus();  // last focusable outside the inert subtree
  h.helpers.trapFocus(container);
  const fwd = makeKeyEvent("Tab");
  container._dispatch("keydown", fwd);
  assert.equal(fwd._prevented, true);
  assert.equal(h.dom.getActive(), link, "Tab from the last live stop wraps to the first");
  const back = makeKeyEvent("Tab", { shiftKey: true });
  container._dispatch("keydown", back);
  assert.equal(back._prevented, true);
  assert.equal(h.dom.getActive(), btn, "Shift+Tab from the first wraps to the last live stop, not the inert link");
});

test("trapFocus: Shift+Tab from the container itself wraps to the last", () => {
  const h = loadHelpers();
  const { container, inp } = buildFocusableContainer(h.helpers);
  // activeElement === container — happens right after a modal opens and
  // focus hasn't been moved into a child yet.
  h.dom.setActive(container);
  h.helpers.trapFocus(container);
  const e = makeKeyEvent("Tab", { shiftKey: true });
  container._dispatch("keydown", e);
  assert.equal(e._prevented, true);
  assert.equal(h.dom.getActive(), inp);
});

test("trapFocus: Tab between focusables does not preventDefault (browser default)", () => {
  const h = loadHelpers();
  const { container, btn } = buildFocusableContainer(h.helpers);
  btn.focus();  // middle focusable, neither first nor last
  h.helpers.trapFocus(container);
  const e = makeKeyEvent("Tab");
  container._dispatch("keydown", e);
  assert.equal(e._prevented, false);
  assert.equal(h.dom.getActive(), btn, "focus unchanged — browser handles default");
});

test("trapFocus: cleanup function removes the listener", () => {
  const h = loadHelpers();
  const { container, link, inp } = buildFocusableContainer(h.helpers);
  inp.focus();
  const cleanup = h.helpers.trapFocus(container);
  cleanup();
  // After cleanup, dispatching Tab should NOT trigger the wrap.
  const e = makeKeyEvent("Tab");
  container._dispatch("keydown", e);
  assert.equal(e._prevented, false);
  assert.equal(h.dom.getActive(), inp, "focus unchanged after cleanup");
});

test("trapFocus: ignores disabled inputs / buttons", () => {
  const h = loadHelpers();
  const link = h.helpers.el("a", { href: "/x" });
  const btn = h.helpers.el("button");
  btn.disabled = true;  // excluded by 'button:not([disabled])'... but our
                         // matcher checks the [disabled] attribute, not the property
  const inp = h.helpers.el("input");
  const container = h.helpers.el("div", null, link, btn, inp);

  // helpers.js' selector is 'button:not([disabled])'. Our matcher reads
  // the [disabled] attribute, so we set it explicitly to mirror the real
  // browser semantics for this test.
  btn.setAttribute("disabled", "");

  inp.focus();
  h.helpers.trapFocus(container);
  const e = makeKeyEvent("Tab");
  container._dispatch("keydown", e);
  // Last focusable was inp; first should be the link, btn skipped.
  assert.equal(e._prevented, true);
  assert.equal(h.dom.getActive(), link);
});

test("trapFocus: ignores tabindex=-1 elements", () => {
  const h = loadHelpers();
  const link = h.helpers.el("a", { href: "/x" });
  const skip = h.helpers.el("span", { tabindex: "-1" });
  const inp = h.helpers.el("input");
  const container = h.helpers.el("div", null, link, skip, inp);
  inp.focus();
  h.helpers.trapFocus(container);
  const e = makeKeyEvent("Tab");
  container._dispatch("keydown", e);
  assert.equal(e._prevented, true);
  // [tabindex]:not([tabindex="-1"]) excludes tabindex=-1, so first is the link
  assert.equal(h.dom.getActive(), link);
});

test("trapFocus: includes elements with explicit tabindex (not -1)", () => {
  const h = loadHelpers();
  const div = h.helpers.el("div", { tabindex: "0" });
  const btn = h.helpers.el("button");
  const container = h.helpers.el("section", null, div, btn);
  btn.focus();  // last focusable
  h.helpers.trapFocus(container);
  const e = makeKeyEvent("Tab");
  container._dispatch("keydown", e);
  // div has tabindex=0 — first focusable; btn was last → wraps to div
  assert.equal(e._prevented, true);
  assert.equal(h.dom.getActive(), div);
});

// ── dragReleaseAction ───────────────────────────────────────────────────────
// Three-tier release semantics for any drag-resizable bottom sheet.
// Regression guard: Cursor Bugbot caught that an earlier cite-sheet draft
// clamped the move handler at 30vh while checking close at <20vh, making
// snap-close unreachable. Pinning this as a pure helper means the same
// bug class can't reappear in search-sheet, bookmark-drawer, or any future
// sheet that reuses this decision.

test("dragReleaseAction: well below 20vh → close", () => {
  const h = loadHelpers();
  assert.equal(h.helpers.dragReleaseAction(50, 1000), "close"); // 5vh
});

test("dragReleaseAction: just below 20vh → close", () => {
  const h = loadHelpers();
  assert.equal(h.helpers.dragReleaseAction(199, 1000), "close");
});

test("dragReleaseAction: exactly at 20vh → snap-min (close is strict <)", () => {
  const h = loadHelpers();
  assert.equal(h.helpers.dragReleaseAction(200, 1000), "snap-min");
});

test("dragReleaseAction: between 20vh and 30vh → snap-min", () => {
  const h = loadHelpers();
  assert.equal(h.helpers.dragReleaseAction(250, 1000), "snap-min");
});

test("dragReleaseAction: just below 30vh → snap-min", () => {
  const h = loadHelpers();
  assert.equal(h.helpers.dragReleaseAction(299, 1000), "snap-min");
});

test("dragReleaseAction: exactly at 30vh → stay (snap-min is strict <)", () => {
  const h = loadHelpers();
  assert.equal(h.helpers.dragReleaseAction(300, 1000), "stay");
});

test("dragReleaseAction: well above 30vh → stay", () => {
  const h = loadHelpers();
  assert.equal(h.helpers.dragReleaseAction(700, 1000), "stay");
});

test("dragReleaseAction: thresholds scale with viewport height", () => {
  const h = loadHelpers();
  // 100px in an 800px viewport is 12.5vh → close
  assert.equal(h.helpers.dragReleaseAction(100, 800), "close");
  // 200px in 800px is 25vh → snap-min
  assert.equal(h.helpers.dragReleaseAction(200, 800), "snap-min");
  // 400px in 800px is 50vh → stay
  assert.equal(h.helpers.dragReleaseAction(400, 800), "stay");
});

test("dragReleaseAction: a taller rest min moves the snap line, not the close line", () => {
  // 책 선택 시트는 칩 두 줄이 보이는 높이에서 멈춘다(ADR-033 「책 선택 시트의 구분 탭」, 사용자 결정 2026-11-19)
  const h = loadHelpers();
  assert.equal(h.helpers.dragReleaseAction(199, 1000, 420), "close");
  assert.equal(h.helpers.dragReleaseAction(350, 1000, 420), "snap-min");
  assert.equal(h.helpers.dragReleaseAction(419, 1000, 420), "snap-min");
  assert.equal(h.helpers.dragReleaseAction(420, 1000, 420), "stay");
});

// ── emptyState (shared empty-state builder, ADR-032) ─────────────────────────

test("emptyState: builds icon slot + title + subtitle structure", () => {
  const h = loadHelpers();
  const icon = h.helpers.el("svg");
  const node = h.helpers.emptyState({ icon, title: "없음", subtitle: "안내" });
  assert.equal(node.tagName, "DIV");
  assert.equal(node.className, "empty-state");
  assert.equal(node._children.length, 3);
  const [iconWrap, title, subtitle] = node._children;
  assert.equal(iconWrap.className, "empty-state-icon");
  assert.equal(iconWrap.getAttribute("aria-hidden"), "true");
  assert.equal(iconWrap._children[0], icon); // the passed-in glyph node
  assert.equal(title.className, "empty-state-title");
  assert.equal(title.textContent, "없음");
  assert.equal(subtitle.className, "empty-state-subtitle");
  assert.equal(subtitle.textContent, "안내");
});

test("emptyState: tag + role mount it as a presentational <li>", () => {
  const h = loadHelpers();
  const node = h.helpers.emptyState({ icon: null, title: "t", subtitle: "s", tag: "li", role: "presentation" });
  assert.equal(node.tagName, "LI");
  assert.equal(node.getAttribute("role"), "presentation");
});

test("emptyState: null icon leaves an empty icon slot (no crash)", () => {
  const h = loadHelpers();
  const node = h.helpers.emptyState({ icon: null, title: "t", subtitle: "s" });
  assert.equal(node._children[0].className, "empty-state-icon");
  assert.equal(node._children[0]._children.length, 0);
});

// ── icon · headerIcon · ICON_PATHS · HEADER_ICON_PATHS (Phosphor glyphs — one spec, one path per glyph, ADR-108) ──

test("icon: a 256-unit SVG filled with the text colour, one path, no size (CSS sizes it in rem)", () => {
  const h = loadHelpers();
  const SVG_NS = "http://www.w3.org/2000/svg";
  const svg = h.helpers.icon(h.helpers.ICON_PATHS.folder, "bm-x");
  assert.equal(svg.tagName, "SVG");
  assert.equal(svg.namespaceURI, SVG_NS);
  assert.deepEqual({ ...svg._attrs }, { viewBox: "0 0 256 256", fill: "currentColor", "aria-hidden": "true", class: "bm-x" });
  assert.equal(svg._children.length, 1);
  const path = svg._children[0];
  assert.equal(path.tagName, "PATH");
  assert.equal(path.namespaceURI, SVG_NS);
  // The glyph is a filled outline: no stroke, so no CSS stroke width can change it
  assert.deepEqual({ ...path._attrs }, { d: h.helpers.ICON_PATHS.folder });
  assert.equal(h.helpers.icon(h.helpers.ICON_PATHS.x).getAttribute("class"), null);
});

test("headerIcon: icon with the title-back-icon class, a fresh node on every call", () => {
  const h = loadHelpers();
  const P = h.helpers.HEADER_ICON_PATHS;
  const a = h.helpers.headerIcon(P.back);
  const b = h.helpers.headerIcon(P.back);
  assert.notEqual(a, b);
  assert.notEqual(a._children[0], b._children[0]);
  assert.deepEqual({ ...a._attrs }, { viewBox: "0 0 256 256", fill: "currentColor", "aria-hidden": "true", class: "title-back-icon" });
  assert.equal(a._children[0].getAttribute("d"), P.back);
});

test("HEADER_ICON_PATHS: every role draws an ICON_PATHS glyph, and controls of one role share it", () => {
  const h = loadHelpers();
  const { HEADER_ICON_PATHS: P, ICON_PATHS: I } = h.helpers;
  assert.deepEqual({ ...P }, {
    back: I.caretLeft, home: I.house, viewMonth: I.calendarDots, viewList: I.listBullets,
    // ‹ › of the small layout's date bar, the chapter title and the date picker — the picker's steps take the bar's place
    stepPrev: I.caretLeft, stepNext: I.caretRight,
    // the player sheet's previous and next chapter, the timer, and the large layout's headphone button (ADR-100 §2)
    chapterPrev: I.skipBackFill, chapterNext: I.skipForwardFill, timer: I.timer, headphones: I.headphones,
  });
  assert.ok(Object.isFrozen(P));
});

test("ICON_PATHS: frozen, one path per glyph on the 256-unit grid; every Fill but the player's transport has its Regular", () => {
  const h = loadHelpers();
  const I = h.helpers.ICON_PATHS;
  assert.ok(Object.isFrozen(I));
  // The player's transport is always filled (ADR-108 §2)
  const fillOnly = new Set(["playFill", "pauseFill", "skipBackFill", "skipForwardFill"]);
  for (const [name, d] of Object.entries(I)) {
    assert.match(d, /^M[\d.,\-A-Za-z ]+Z?$/, name);
    // Phosphor draws inside its 256 box: no coordinate past it
    for (const n of d.match(/-?\d+(\.\d+)?/g) || []) assert.ok(Math.abs(Number(n)) <= 256, `${name}: ${n}`);
    if (name.endsWith("Fill") && !fillOnly.has(name)) assert.ok(I[name.slice(0, -4)], `${name} has no Regular`);
  }
  assert.equal(new Set(Object.values(I)).size, Object.keys(I).length, "two names for one glyph");
});

test("index.html: every Phosphor path it carries is an ICON_PATHS glyph, and the tabs' defs hold Regular and Fill", () => {
  const h = loadHelpers();
  const I = h.helpers.ICON_PATHS;
  const html = fs.readFileSync(path.resolve(__dirname, "../../index.html"), "utf8");
  const glyphs = new Set(Object.values(I));
  // The 256-unit SVGs and the defs: the launch screen's cross (its own viewBox) and the ribbon (0 0 14 20) are drawn by hand
  const svgs = [...html.matchAll(/<svg[^>]*viewBox="(?:0 -?\d+ 256 256)"[^>]*>(.*?)<\/svg>/gs)].map((m) => m[1]);
  const defs = html.match(/<svg class="icon-defs"[^>]*>(.*?)<\/svg>/s);
  assert.ok(defs, "index.html has the icon defs");
  let count = 0;
  for (const body of [...svgs, defs[1]]) {
    for (const m of body.matchAll(/<path(?: id="([^"]+)")? d="([^"]+)"/g)) {
      assert.ok(glyphs.has(m[2]), `index.html path ${m[1] || m[2].slice(0, 30)} is not an ICON_PATHS glyph`);
      count++;
    }
  }
  assert.ok(count >= 15, `only ${count} paths found`);
  for (const name of ["house", "bookOpen", "calendarBlank", "notepad", "magnifyingGlass"]) {
    assert.ok(defs[1].includes(`<path id="ph-${name}" d="${I[name]}"/>`), `defs: ${name}`);
    assert.ok(defs[1].includes(`<path id="ph-${name}-fill" d="${I[`${name}Fill`]}"/>`), `defs: ${name}-fill`);
  }
  // Each <use> points at a def that exists
  for (const m of html.matchAll(/<use[^>]* href="#([^"]+)"/g)) assert.ok(defs[1].includes(`id="${m[1]}"`), `use #${m[1]}`);
});

test("index.html: the bookmark select bar's share, move and delete are Fill, its cancel the Regular x", () => {
  // 사용자 결정 2026-12-27, ADR-108 §2
  const I = loadHelpers().helpers.ICON_PATHS;
  const html = fs.readFileSync(path.resolve(__dirname, "../../index.html"), "utf8");
  const glyphOf = (id) => html.match(new RegExp(`<button id="${id}"[^>]*>\\s*<svg[^>]*><path d="([^"]+)"`))?.[1];
  assert.equal(glyphOf("bm-select-share-btn"), I.exportFill);
  assert.equal(glyphOf("bm-select-move-btn"), I.folderFill);
  assert.equal(glyphOf("bm-select-delete-btn"), I.trashFill);
  assert.equal(glyphOf("bm-select-cancel-btn"), I.x);
});

// ── isModifiedClick (new-tab clicks the page must not act on, PR #348) ───────

test("isModifiedClick: a plain primary click is handled in the page", () => {
  const h = loadHelpers();
  const plain = { ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, button: 0 };
  assert.equal(h.helpers.isModifiedClick(plain), false);
});

test("isModifiedClick: any modifier key or a non-primary button belongs to the browser (new tab / window)", () => {
  const h = loadHelpers();
  const base = { ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, button: 0 };
  for (const key of ["ctrlKey", "metaKey", "shiftKey", "altKey"]) {
    assert.equal(h.helpers.isModifiedClick({ ...base, [key]: true }), true, key);
  }
  assert.equal(h.helpers.isModifiedClick({ ...base, button: 1 }), true, "middle button");
});

// ── focusSpotOf · restoreFocusSpot (the router puts focus back on the pressed control after a redraw) ──

const CLICK = { ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, button: 0, detail: 0 };

/** A FocusSpot with defaults — each case sets what it varies. */
const spotOf = (o) => ({ key: "next", fallback: null, y: 0, top: 0, offset: 0, pointer: false, ...o });

/**
 * A view root at document offset `rootTop` holding links tagged with data-focus-key,
 * each `[key, offsetWithinRoot, fallback?]`. Returns the root and the links by key.
 */
function viewWith(helpers, rootTop, links) {
  const root = helpers.el("div", { className: "view" });
  root._docTop = rootTop;
  const byKey = {};
  for (const [key, offset, fallback] of links) {
    const attrs = { href: "/x", "data-focus-key": key };
    if (fallback) attrs["data-focus-fallback"] = fallback;
    const a = helpers.el("a", attrs, helpers.el("span", null, key));
    a._docTop = rootTop + offset;
    root.appendChild(a);
    byKey[key] = a;
  }
  return { root, byKey };
}

test("focusSpotOf: 누른 링크의 자리 — 키 · 대체 키 · 스크롤 · 화면 위치 · 루트(#app) 안 위치 · 누른 방식(Enter 는 detail 0, 마우스 · 탭은 누른 횟수)", () => {
  const h = loadHelpers();
  const { root, byKey } = viewWith(h.helpers, 100, [["next", 60, "today"]]);
  h.dom.view.scrollY = 50;
  assert.deepEqual({ ...h.helpers.focusSpotOf(byKey.next, CLICK, root) },
    { key: "next", fallback: "today", y: 50, top: 110, offset: 60, pointer: false });
  assert.equal(h.helpers.focusSpotOf(byKey.next, { ...CLICK, detail: 1 }, root).pointer, true);
});

test("focusSpotOf: data-focus-key 가 없는 링크는 자리가 없고, 루트 밖 컨트롤(머리의 구분 탭 — sticky)은 루트 안 위치가 없다", () => {
  const h = loadHelpers();
  const { root } = viewWith(h.helpers, 100, []);
  const verse = h.helpers.el("a", { href: "/john/3" }, "요한 3장");
  root.appendChild(verse);
  assert.equal(h.helpers.focusSpotOf(verse, CLICK, root), null, "다른 화면으로 가는 링크 — 라우터는 자리를 남기지 않는다");
  const tab = h.helpers.el("a", { href: "/new_testament", "data-focus-key": "div:new_testament" }, "신약");
  tab._docTop = 40;
  assert.deepEqual({ ...h.helpers.focusSpotOf(tab, CLICK, root) },
    { key: "div:new_testament", fallback: null, y: 0, top: 40, offset: null, pointer: false });
});

test("restoreFocusSpot: 새 화면에서 같은 키를 값으로 찾는다 — 콜론 · 한글이 든 전례일 id 도, 없으면 대체 키(범위 끝의 「오늘」 · 마지막 쪽의 「← 이전」), 그것도 없으면 null", () => {
  const h = loadHelpers();
  const keys = ["prev", "today", "obs:grid:lent-2-weekday-tue", "obs:d0916-니니안", "page:prev"];
  const { root, byKey } = viewWith(h.helpers, 0, keys.map((k, i) => [k, 40 * i]));
  const restore = (spot) => { h.dom.setActive(null); return h.helpers.restoreFocusSpot(spot, root); };
  assert.equal(restore(spotOf({ key: "obs:d0916-니니안", top: 120, offset: 120 })), byKey["obs:d0916-니니안"]);
  assert.equal(h.dom.getActive(), byKey["obs:d0916-니니안"]);
  assert.deepEqual({ ...byKey["obs:d0916-니니안"]._focusOpts }, { preventScroll: true });   // 스크롤은 restore 가 정한다
  assert.equal(restore(spotOf({ key: "obs:grid:lent-2-weekday-tue", top: 80, offset: 80 })), byKey["obs:grid:lent-2-weekday-tue"]);
  assert.equal(restore(spotOf({ key: "next", fallback: "today", top: 40, offset: 40 })), byKey.today);
  assert.equal(restore(spotOf({ key: "page:next", fallback: "page:prev", top: 160, offset: 160 })), byKey["page:prev"]);
  assert.equal(restore(spotOf({ key: "next" })), null);
  assert.equal(restore(null), null);
  assert.equal(h.dom.getActive(), null, "찾지 못하면 포커스를 옮기지 않는다");
});

test("restoreFocusSpot: 그려지지 않은 요소(닫힌 날짜 고르기 판의 링크)는 같은 키여도 고르지 않고 대체 키로 간다", () => {
  const h = loadHelpers();
  const { root, byKey } = viewWith(h.helpers, 0, [["date-picker-title", 0], ["today", 40]]);
  byKey["date-picker-title"]._rendered = false;   // 판은 닫혀 있고(hidden) 새 화면에는 제목 단추가 없다
  h.dom.setActive(null);
  assert.equal(h.helpers.restoreFocusSpot(spotOf({ key: "date-picker-title", fallback: "today", top: 0, offset: 0 }), root), byKey.today);
  assert.equal(h.dom.getActive(), byKey.today);
});

test("restoreFocusSpot: 누른 때의 화면 위치로 — 스켈레톤이 스크롤을 맨 위로 눌렀어도 같은 컨트롤이 같은 자리에, 스크롤은 즉시", () => {
  const h = loadHelpers();
  // 누른 때: 스크롤 218, 루트 문서 위치 100, 컨트롤은 루트 안 300 — 화면 위치 182
  const spot = spotOf({ key: "set:2", y: 218, top: 182, offset: 300 });
  h.dom.view.scrollY = 0;   // 새 장을 받는 사이 스켈레톤이 그려져 맨 위로
  const { root, byKey } = viewWith(h.helpers, 100, [["set:1", 300], ["set:2", 300]]);
  h.helpers.restoreFocusSpot(spot, root);
  assert.equal(h.dom.view.scrollY, 218);
  assert.equal(byKey["set:2"].getBoundingClientRect().top, 182);
  // root 의 scroll-behavior: smooth 를 옵션으로 넘는다 — 인라인 스타일 토글은 Chromium 에서 (0, 0) 스크롤이 여전히 애니메이트됐다
  assert.deepEqual(h.dom.view.scrolls, [{ y: 218, behavior: "instant" }]);
  // 새 화면에서 컨트롤이 루트 안 40px 아래로 왔으면(위의 내용이 늘었다) 그만큼 더 내려 화면 위치를 지킨다
  const h2 = loadHelpers();
  const v2 = viewWith(h2.helpers, 100, [["set:2", 340]]);
  h2.helpers.restoreFocusSpot(spot, v2.root);
  assert.equal(v2.byKey["set:2"].getBoundingClientRect().top, 182);
  // 스크롤이 그대로인 다시 그리기(받을 것이 없었다)는 스크롤하지 않는다
  const h3 = loadHelpers();
  h3.dom.view.scrollY = 218;
  const v3 = viewWith(h3.helpers, 100, [["set:2", 300]]);
  h3.helpers.restoreFocusSpot(spot, v3.root);
  assert.deepEqual(h3.dom.view.scrolls, []);
});

test("restoreFocusSpot: 누를 때 이미 화면 밖이던 컨트롤(포커스를 둔 채 스크롤해 내려간 뒤 Enter)은 같은 자리 대신 가운데로", () => {
  const h = loadHelpers();
  // 누른 때: 스크롤 2000, 「다음날」은 문서 120(루트 100 + 20) — 화면 위 -1880
  const spot = spotOf({ key: "next", y: 2000, top: -1880, offset: 20 });
  const { root, byKey } = viewWith(h.helpers, 100, [["prev", 20], ["next", 20]]);
  h.helpers.restoreFocusSpot(spot, root);
  assert.equal(h.dom.getActive(), byKey.next);
  assert.deepEqual(h.dom.view.scrolls.map((s) => s.behavior), ["instant", "instant"], "같은 자리 → 가운데, 둘 다 즉시");
  assert.equal(h.dom.view.scrollY, 0);   // 가운데에 둘 만큼 올라갈 수 없어 맨 위 — 컨트롤은 화면 안
  assert.equal(byKey.next.getBoundingClientRect().top, 120);
});

test("restoreFocusSpot: 스크롤 고정(scroll anchoring)이 있으면 누른 때의 화면 위치(top)로 — 그사이 데스크톱 머리의 검색 줄이 펼쳐져 루트가 내려가도", () => {
  // 누른 때: 스크롤 166, 머리가 접혀 루트는 문서 100, 컨트롤은 루트 안 236 — 화면 위치 170
  const press = (h) => {
    h.dom.view.scrollY = 166;
    const v = viewWith(h.helpers, 100, [["set:2", 236]]);
    const spot = h.helpers.focusSpotOf(v.byKey["set:2"], CLICK, v.root);
    h.dom.detach(v.root);   // route() 가 옛 화면을 비운다
    return spot;
  };
  // 새 장을 받는 사이 스크롤이 0 으로 눌리며 머리의 검색 줄(46px)이 펼쳐졌다 — 새 루트는 문서 146
  const redraw = (h, spot) => {
    h.dom.view.scrollY = 0;
    const v = viewWith(h.helpers, 146, [["set:2", 236]]);
    h.helpers.restoreFocusSpot(spot, v.root);
    return v.byKey["set:2"].getBoundingClientRect().top;
  };
  const a = loadHelpers({ anchoring: true });
  assert.equal(redraw(a, press(a)), 170, "지금 레이아웃에서 화면 위치 그대로 — 머리가 다시 접혀도 브라우저가 내용을 붙잡는다");
  // 스크롤 고정이 없는 브라우저(Safari 26 까지)는 루트 안 위치로 — 지금은 46px 아래지만, 머리가 다시 접히며 내용이 올라와 170
  const b = loadHelpers();
  assert.equal(redraw(b, press(b)), 216);
});

test("restoreFocusSpot: 루트 밖 컨트롤(머리의 구분 탭 — sticky)은 스크롤 고정이 없어도 스크롤하지 않고 포커스만 — 제자리에 붙어 있다", () => {
  const h = loadHelpers();
  const { root } = viewWith(h.helpers, 100, [["div:old_testament", 0]]);   // 새 목록(#app) 에는 다른 키뿐
  const tab = h.helpers.el("a", { href: "/new_testament", "data-focus-key": "div:new_testament" }, "신약");
  tab._docTop = 40;
  assert.equal(h.helpers.restoreFocusSpot(spotOf({ key: "div:new_testament", y: 300, top: 40, offset: null }), root), tab);
  assert.equal(h.dom.getActive(), tab);
  assert.deepEqual(h.dom.view.scrolls, []);
});

test("restoreFocusSpot: 마우스 · 탭으로 누른 복원은 링 없이(focusVisible: false — iOS 는 탭 뒤 스크립트 포커스에 링을 그린다), Enter 는 링을 남긴다", () => {
  const h = loadHelpers();
  const { root, byKey } = viewWith(h.helpers, 0, [["next", 10]]);
  h.helpers.restoreFocusSpot(spotOf({ key: "next", top: 10, offset: 10, pointer: true }), root);
  assert.deepEqual({ ...byKey.next._focusOpts }, { preventScroll: true, focusVisible: false });
  h.dom.setActive(null);
  h.helpers.restoreFocusSpot(spotOf({ key: "next", top: 10, offset: 10, pointer: false }), root);
  assert.deepEqual({ ...byKey.next._focusOpts }, { preventScroll: true });
});

test("restoreFocusSpot: 다시 그리는 사이 독자가 포커스를 다른 데로 옮겼으면(머리의 검색 · 팝오버) 포커스도 스크롤도 건드리지 않는다", () => {
  const h = loadHelpers();
  // 누른 링크는 옛 화면과 함께 사라져 포커스가 body 로 떨어진다 — 그때만 돌려준다
  const search = h.helpers.el("input", { id: "search-input" });
  h.dom.setActive(search);
  const { root, byKey } = viewWith(h.helpers, 100, [["set:2", 300]]);
  const spot = spotOf({ key: "set:2", y: 218, top: 182, offset: 300 });
  assert.equal(h.helpers.restoreFocusSpot(spot, root), null);
  assert.equal(h.dom.getActive(), search, "검색 칸에 남는다 — 이어 치는 글자 · Enter 가 그 칸으로 간다");
  assert.deepEqual(h.dom.view.scrolls, []);
  h.dom.setActive(h.dom.document.body);
  assert.equal(h.helpers.restoreFocusSpot(spot, root), byKey["set:2"]);
  assert.equal(h.dom.getActive(), byKey["set:2"]);
});

test("restoreFocusSpot: 같은 자리가 상단 바 밑이면(가려진 링크에서 Enter) 가운데로 — 상단 바 안의 컨트롤(구분 탭)은 그대로", () => {
  const h = loadHelpers();
  pinnedBar(h, 122);
  // 누른 때: 스크롤 1000, 「다음날」은 문서 1040 — 화면 위 40, 상단 바(아래쪽 122)에 다 가려져 있었다
  const { root, byKey } = viewWith(h.helpers, 100, [["next", 940]]);
  h.helpers.restoreFocusSpot(spotOf({ key: "next", y: 1000, top: 40, offset: 940 }), root);
  assert.deepEqual(h.dom.view.scrolls.map((s) => s.behavior), ["instant", "instant"], "같은 자리 → 가운데");
  assert.equal(byKey.next.getBoundingClientRect().top, 390);
  // 상단 바 안의 컨트롤은 상단 바 아래쪽보다 위에 있어도 보인다
  const h2 = loadHelpers();
  const bar2 = pinnedBar(h2, 122);
  const tab = h2.helpers.el("a", { href: "/new_testament", "data-focus-key": "div:new_testament" }, "신약");
  bar2.appendChild(tab);
  tab.getBoundingClientRect = () => ({ top: 70, bottom: 110, height: 40 });
  const v2 = viewWith(h2.helpers, 100, []);
  assert.equal(h2.helpers.restoreFocusSpot(spotOf({ key: "div:new_testament", y: 300, top: 70, offset: null }), v2.root), tab);
  assert.deepEqual(h2.dom.view.scrolls, []);
});

// ── 본당 표 (ADR-041 §6) ─────────────────────────────────────────────────────

const { isFormerNorthChurch, churchName, parishGroups } = loadAppHelpers();
// vm objects carry the sandbox realm's prototypes — normalize before deepEqual.
const plainOf = (v) => JSON.parse(JSON.stringify(v));

test("isFormerNorthChurch: 「북.」으로 시작하는 성당만 북한에 있던 성당이다", () => {
  assert.equal(isFormerNorthChurch("북.해주성당"), true);
  assert.equal(isFormerNorthChurch("해주성당"), false);
  assert.equal(isFormerNorthChurch("서울북.성당"), false);
});

test("parishGroups: 서울, 대전, 부산 다음에 다른 교구를 이름순으로 두고, 묶음 안은 이름의 사전순이다", () => {
  const table = { parishes: [
    { church_id: "aaaaaa", name: "용인성당", diocese: "서울" },
    { church_id: "bbbbbb", name: "강남성당", diocese: "서울" },
    { church_id: "cccccc", name: "부산주교좌성당", diocese: "부산" },
    { church_id: "dddddd", name: "공주성당", diocese: "대전" },
    { church_id: "eeeeee", name: "가상성당", diocese: "제주" },
    { church_id: "ffffff", name: "나상성당", diocese: "광주" },
  ] };
  const groups = plainOf(parishGroups(table));
  assert.deepEqual(groups.map((g) => g.diocese), ["서울", "대전", "부산", "광주", "제주"]);
  assert.deepEqual(groups[0].churches, [{ id: "bbbbbb", name: "강남교회" }, { id: "aaaaaa", name: "용인교회" }]);
  assert.deepEqual(groups[2].churches, [{ id: "cccccc", name: "부산주교좌성당" }]);
});

test("churchName: 목록에는 「성당」을 「교회」로 적고, 주교좌성당, 성공회대학교성당, 「성당」으로 끝나지 않는 이름은 그대로, 성가수도회성당은 「성가수도회」다(ADR-041 §6)", () => {
  assert.equal(churchName("용인성당"), "용인교회");
  assert.equal(churchName("남양주성생원성당"), "남양주성생원교회");
  assert.equal(churchName("성공회대학교성당"), "성공회대학교성당");
  assert.equal(churchName("성가수도회성당"), "성가수도회");
  assert.equal(churchName("toString"), "toString");
  assert.equal(churchName("서울주교좌성당"), "서울주교좌성당");
  assert.equal(churchName("경주기도소"), "경주기도소");
  assert.equal(churchName("성당동성당"), "성당동교회");
});

test("parishGroups: 같은 식별자는 한 항목이고, 북한에 있던 성당과 교구나 식별자가 없거나 깨진 줄은 뺀다", () => {
  const table = { parishes: [
    { church_id: "r9n5b3", name: "파주성당", diocese: "서울" },
    { church_id: "r9n5b3", name: "파주성당", diocese: "서울" },
    { church_id: "qmhpfh", name: "북.버드내성당", diocese: "서울" },
    { church_id: "jqdnsv", name: "교구없는성당", diocese: null },
    { church_id: "", name: "식별자없는성당", diocese: "서울" },
    { name: "옛표성당", diocese: "서울" },
    null,
    { church_id: 5, name: "숫자성당", diocese: "서울" },
  ] };
  assert.deepEqual(plainOf(parishGroups(table)), [{ diocese: "서울", churches: [{ id: "r9n5b3", name: "파주교회" }] }]);
});

test("parishGroups: 표가 없거나 형식이 깨졌으면 빈 목록이다", () => {
  for (const table of [null, undefined, {}, { parishes: "x" }, { parishes: [] }]) {
    assert.deepEqual(plainOf(parishGroups(table)), [], JSON.stringify(table));
  }
});

// ── Layout condition (ADR-050 §2) ───────────────────────────────────────────

test("layout condition: one string in JS, and only that query and its exact complement in CSS (ADR-050 §2)", () => {
  const large = SOURCE.match(/const LARGE_LAYOUT_QUERY = "([^"]+)";/)?.[1];
  assert.equal(large, "(min-width: 700px) and (min-height: 600px)");
  const root = path.resolve(__dirname, "../..");
  // Comments are dropped first: some mention `@media` in prose.
  const css = fs.readFileSync(path.join(root, "css/style.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  const queries = [...css.matchAll(/@media\s+([^{]+?)\s*\{/g)].map((m) => m[1].replace(/\s+/g, " "));
  // Any query at the layout's scale (the old 768/769px boundary or the new 700 × 600) must be one of the two, so
  // exactly one layout holds at every size. Finer rules (900px tab labels, landscape phones) nest inside them.
  // A query list (`A, B`) is several queries; each one at the layout's scale is checked on its own.
  const layoutScale = queries.flatMap((q) => q.split(/\s*,\s*/)).filter((q) => /\b(700|600|768|769)px\b/.test(q));
  for (const q of layoutScale) {
    assert.ok(q === large || q === `not all and ${large}`, `unexpected layout query: @media ${q}`);
  }
  assert.ok(layoutScale.includes(large), "the large layout's query is used");
  assert.ok(layoutScale.includes(`not all and ${large}`), "the small layout's query is used");
  // JS modules ask helpers.js (isLargeLayout, isSmallLayout) instead of writing a size query of their own.
  const dir = path.join(root, "js/app");
  for (const f of fs.readdirSync(dir).filter((n) => n.endsWith(".js") && n !== "helpers.js")) {
    const src = fs.readFileSync(path.join(dir, f), "utf8");
    assert.ok(!/matchMedia\(\s*["'`][^"'`]*\b(700|600|768|769)px/.test(src), `${f} writes its own layout query`);
  }
});

// ── Widths in rem (ADR-055) ─────────────────────────────────────────────────

test("widths: boxes that hold text are sized in rem, so they follow the font-size setting (ADR-055 §1, §3)", () => {
  const root = path.resolve(__dirname, "../..");
  const css = fs.readFileSync(path.join(root, "css/style.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  assert.match(css, /--max-width:\s*min\(40rem, 100vw - 2 \* max\(env\(safe-area-inset-left, 0px\), env\(safe-area-inset-right, 0px\)\)\);/,
    "the reading column is 40rem, inside the side safe areas (ADR-055 §2, §4)");
  // index.html's critical pre-paint styles carry their own copy of the token; keep it the same.
  const html = fs.readFileSync(path.join(root, "index.html"), "utf8");
  const token = (src) => src.match(/--max-width:\s*([^;]+);/)?.[1];
  assert.equal(token(html), token(css), "index.html critical --max-width matches css/style.css");
  // A width declaration (not a media or container query: those follow `(`) with a px length of 100 or more
  // is a box that holds text. What stays px is smaller: switches (51-52px), icons, handles, the 44px touch
  // target. Gutters inside a viewport cap (`calc(100vw - 16px)`) are small too. The `flex` and
  // `grid-template-columns` shorthands and width tokens (`--*-w`, `--*-width`) carry widths as well;
  // `--sidebar-w` is a reserved token no rule reads (ADR-028).
  const px = [];
  const decl = /(?<=[;{}]\s*)((?:min-|max-)?(?:width|inline-size)|flex-basis|flex|grid-template-columns|--(?!sidebar-w\b)[\w-]*-(?:w|width))\s*:\s*([^;}]+)/g;
  for (const m of css.matchAll(decl)) {
    if ([...m[2].matchAll(/(\d+(?:\.\d+)?)px\b/g)].some((n) => Number(n[1]) >= 100)) px.push(`${m[1]}: ${m[2].trim()}`);
  }
  assert.deepEqual(px, [], "text boxes sized in px");
});

// ── Hover only where a pointer hovers (known-issues §72) ────────────────────

test("hover: every :hover rule sits inside @media (hover: hover) or (pointer: fine), so a tap leaves no hover look", () => {
  const root = path.resolve(__dirname, "../..");
  const css = fs.readFileSync(path.join(root, "css/style.css"), "utf8").replace(/\/\*[\s\S]*?\*\//g, "");
  // Hover rules that reveal a control with no other way to reach it by touch would stay unguarded and be listed here.
  // None: the bookmark rows' hover edit/delete pair is display: none where touch swipes instead (ADR-050 §3).
  const allowed = [];
  const guards = ["@media (hover: hover)", "@media (pointer: fine)"];
  // No CSS nesting in this file: a `{` opens an at-rule block or a style rule, and a style rule holds no braces.
  const stack = [];
  const unguarded = [];
  let prelude = "";
  for (const ch of css) {
    if (ch === "{") {
      const p = prelude.trim().replace(/\s+/g, " ");
      if (!p.startsWith("@") && p.includes(":hover") && !stack.some((s) => guards.includes(s)) && !allowed.includes(p)) {
        unguarded.push(p);
      }
      stack.push(p);
      prelude = "";
    } else if (ch === "}") {
      stack.pop();
      prelude = "";
    } else if (ch === ";") {
      prelude = "";
    } else {
      prelude += ch;
    }
  }
  assert.equal(stack.length, 0, "braces balance");
  assert.deepEqual(unguarded, [], "hover rules outside @media (hover: hover)");
});

// ── Version footer (ADR-063 §1, ADR-070 §4) ─────────────────────────────────

const { versionFooter, versionLabel, shownVersion, isDevHost, releaseUrl } = loadAppHelpers();
const REPO = "https://github.com/anglican-kr/common-bible";
const BUILD = { app: "270b16f", data: "bd18d5e", dataVersion: "2026.12.05", build: 3, dataBuild: 1 };
// Not a positive integer: counts as no build number (ADR-070 §4).
const INVALID_BUILDS = ["3", 0, -1, 3.5, NaN, null, "3<b>"];

test("versionFooter: dev shows the app and data build numbers and links the build's pre-release notes", () => {
  assert.deepEqual(plainOf(versionFooter("2.3.12", BUILD, "dev.anglican.kr")), {
    label: "Via Media 2.3.12.3 · 데이터 2026.12.05.1",
    // The settings screen shows one line each: the app build, then the data build (사용자 결정 2026-12-05).
    lines: ["Via Media 2.3.12.3", "데이터 2026.12.05.1"],
    href: `${REPO}/releases/tag/2.3.12.3`,
  });
});

test("versionFooter: production shows the version without the app build number and links the version's release", () => {
  assert.deepEqual(plainOf(versionFooter("2.3.12", BUILD, "bible.anglican.kr")), {
    // The diagnostic line keeps the build id: a report names the exact build (ADR-070 §4).
    label: "Via Media 2.3.12.3 · 데이터 2026.12.05.1",
    // Production always ships build 1, so the settings line drops it; the data build number stays (사용자 결정 2026-12-17).
    lines: ["Via Media 2.3.12", "데이터 2026.12.05.1"],
    href: `${REPO}/releases/tag/2.3.12`,
  });
});

test("versionFooter: without an app build number the app line is the version and links its release; the hash does not show", () => {
  const { build: _build, ...noBuild } = BUILD;
  for (const build of [{ ...BUILD, build: 0 }, noBuild]) {
    for (const host of ["dev.anglican.kr", "localhost", "bible.anglican.kr"]) {
      assert.deepEqual(plainOf(versionFooter("2.3.12", build, host)), {
        label: "Via Media 2.3.12 · 데이터 2026.12.05.1",
        lines: ["Via Media 2.3.12", "데이터 2026.12.05.1"],
        href: `${REPO}/releases/tag/2.3.12`,
      }, `${JSON.stringify(build)} ${host}`);
    }
  }
});

test("versionFooter: a data build made before ADR-070 (no data build number) shows the date and the data hash", () => {
  const { dataBuild: _dataBuild, ...noDataBuild } = BUILD;
  for (const build of [{ ...BUILD, dataBuild: 0 }, noDataBuild]) {
    for (const host of ["dev.anglican.kr", "bible.anglican.kr"]) {
      const app = host === "dev.anglican.kr" ? "Via Media 2.3.12.3" : "Via Media 2.3.12";
      assert.deepEqual(plainOf(versionFooter("2.3.12", build, host).lines),
        [app, "데이터 2026.12.05-bd18d5e"], `${JSON.stringify(build)} ${host}`);
      // Without a data version too (made before ADR-063): the data hash alone.
      for (const dataVersion of [undefined, ""]) {
        assert.equal(versionFooter("2.3.12", { ...build, dataVersion }, host).label,
          "Via Media 2.3.12.3 · 데이터 bd18d5e", `${JSON.stringify(build)} ${host}`);
      }
      // No data hash: the app line alone.
      const appOnly = versionFooter("2.3.12", { ...build, data: "", dataVersion: "" }, host);
      assert.equal(appOnly.label, "Via Media 2.3.12.3");
      assert.deepEqual(plainOf(appOnly.lines), [app]);
    }
  }
});

test("versionFooter: a data build number and date without the data hash still show the data line", () => {
  assert.deepEqual(plainOf(versionFooter("2.3.12", { ...BUILD, data: "" }, "dev.anglican.kr").lines),
    ["Via Media 2.3.12.3", "데이터 2026.12.05.1"]);
  assert.deepEqual(plainOf(versionFooter("2.3.12", { ...BUILD, data: "" }, "bible.anglican.kr").lines),
    ["Via Media 2.3.12", "데이터 2026.12.05.1"]);
});

test("versionFooter: a build number that is not a positive integer counts as missing", () => {
  for (const n of INVALID_BUILDS) {
    const app = versionFooter("2.3.12", { ...BUILD, build: /** @type {any} */ (n) }, "dev.anglican.kr");
    assert.deepEqual(plainOf(app.lines), ["Via Media 2.3.12", "데이터 2026.12.05.1"], String(n));
    assert.equal(app.href, `${REPO}/releases/tag/2.3.12`, String(n));
    const data = versionFooter("2.3.12", { ...BUILD, dataBuild: /** @type {any} */ (n) }, "dev.anglican.kr");
    assert.deepEqual(plainOf(data.lines), ["Via Media 2.3.12.3", "데이터 2026.12.05-bd18d5e"], String(n));
  }
});

test("releaseUrl: a dev host with the build number opens that build's pre-release; otherwise the version's Release", () => {
  assert.equal(releaseUrl("2.3.12", 3, "dev.anglican.kr"), `${REPO}/releases/tag/2.3.12.3`);
  assert.equal(releaseUrl("2.3.12", 3, "localhost"), `${REPO}/releases/tag/2.3.12.3`);
  // Production has no pre-release page for a build: the version's Release.
  assert.equal(releaseUrl("2.3.12", 3, "bible.anglican.kr"), `${REPO}/releases/tag/2.3.12`);
  // No build number (the repo's version.json, a service worker that did not answer) or one that is not a positive
  // integer; an app hash (an old caller) is not a build number either.
  for (const build of [...INVALID_BUILDS, undefined, "", "270b16f"]) {
    assert.equal(releaseUrl("2.3.12", build, "dev.anglican.kr"), `${REPO}/releases/tag/2.3.12`, String(build));
  }
  for (const version of ["", null, undefined]) {
    assert.equal(releaseUrl(version, 3, "dev.anglican.kr"), `${REPO}/releases`, String(version));
  }
});

test("versionLabel: the version with the build number, or the version alone", () => {
  assert.equal(versionLabel("2.3.12", 3), "2.3.12.3");
  assert.equal(versionLabel("2.3.12", 0), "2.3.12");
  for (const n of [...INVALID_BUILDS, undefined]) assert.equal(versionLabel("2.3.12", n), "2.3.12", String(n));
  // No version (a service worker that answered a build number alone): empty, so the toast falls back to 「최신 버전」.
  assert.equal(versionLabel("", 3), "");
});

test("shownVersion: a dev host shows the build id; production shows the version alone (ADR-070 §4)", () => {
  for (const host of ["dev.anglican.kr", "localhost", "127.0.0.1"]) assert.equal(shownVersion("2.3.12", 3, host), "2.3.12.3", host);
  for (const host of ["bible.anglican.kr", ""]) assert.equal(shownVersion("2.3.12", 3, host), "2.3.12", host);
  // No build number: the version alone everywhere. No version: empty, so the update title falls back to 「새 버전」.
  for (const host of ["dev.anglican.kr", "bible.anglican.kr"]) {
    for (const n of [...INVALID_BUILDS, undefined]) assert.equal(shownVersion("2.3.12", n, host), "2.3.12", `${String(n)} ${host}`);
    assert.equal(shownVersion("", 3, host), "", host);
  }
});

test("versionFooter: no ids (the repo's version.json, an old build, a failed fetch) keeps the version line", () => {
  for (const build of [null, undefined, { app: "", data: "", dataVersion: "", build: 0, dataBuild: 0 }]) {
    assert.deepEqual(plainOf(versionFooter("2.3.12", build, "localhost")), {
      label: "Via Media 2.3.12",
      lines: ["Via Media 2.3.12"],
      href: `${REPO}/releases/tag/2.3.12`,
    }, JSON.stringify(build));
  }
  assert.deepEqual(plainOf(versionFooter("", BUILD, "dev.anglican.kr")), { label: "Via Media", lines: ["Via Media"], href: `${REPO}/releases` });
  assert.deepEqual(plainOf(versionFooter(null, null, "bible.anglican.kr")), { label: "Via Media", lines: ["Via Media"], href: `${REPO}/releases` });
});

test("versionFooter: a data hash or a data version in another shape counts as missing", () => {
  const OLD = { ...BUILD, dataBuild: 0 };
  for (const data of ["bd18d5", "BD18D5E", "bd18d5e "]) {
    assert.equal(versionFooter("2.3.12", { ...OLD, data }, "bible.anglican.kr").label, "Via Media 2.3.12.3", data);
  }
  for (const dataVersion of ["2026-12-05", "2026.12.5", "26.12.05", "2026.12.05<b>", 20261205]) {
    // A data build number needs the date; without one the line falls back to the data hash.
    for (const build of [BUILD, OLD]) {
      assert.equal(versionFooter("2.3.12", { ...build, dataVersion: /** @type {any} */ (dataVersion) }, "bible.anglican.kr").label,
        "Via Media 2.3.12.3 · 데이터 bd18d5e", `${String(dataVersion)} ${build.dataBuild}`);
    }
  }
});

test("versionFooter: the hosts that link the build's pre-release are sw.js's IS_DEV hosts", () => {
  const sw = fs.readFileSync(path.resolve(__dirname, "../../sw.js"), "utf8");
  const block = sw.match(/const IS_DEV =([\s\S]*?);/)?.[1] ?? "";
  const hosts = [...block.matchAll(/hostname === "([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(hosts, ["dev.anglican.kr", "localhost", "127.0.0.1"]);
  for (const host of hosts) {
    assert.equal(versionFooter("2.3.12", BUILD, host).href, `${REPO}/releases/tag/2.3.12.3`, host);
  }
  assert.equal(versionFooter("2.3.12", BUILD, "bible.anglican.kr").href, `${REPO}/releases/tag/2.3.12`);
});

test("isDevHost: sw.js의 IS_DEV 호스트만 dev다(설정의 화면 진단 단추, known-issues §93)", () => {
  for (const host of ["dev.anglican.kr", "localhost", "127.0.0.1"]) assert.equal(isDevHost(host), true, host);
  for (const host of ["bible.anglican.kr", "viamedia.anglican.kr", "", "dev.anglican.kr.evil.example", "anglican.kr"]) assert.equal(isDevHost(host), false, host);
});

// ── roomBesidePanels (ADR-104, #1143, #1153) ─────────────────────

const helpersForRoom = loadAppHelpers();
// Copied into this realm's object: the vm context's objects have another prototype, which deepEqual tells apart.
const roomBesidePanels = (...args) => ({ ...helpersForRoom.roomBesidePanels(...args) });
const box = (left, right) => ({ left, right, width: right - left });

test("roomBesidePanels: 패널이 없으면 받은 폭 그대로다", () => {
  assert.deepEqual(roomBesidePanels(800, 210, 1294, 8, []), { left: 210, right: 1294 });
});

test("roomBesidePanels: 오른쪽 패널은 그 왼쪽 끝 8px 앞에서, 왼쪽 패널은 오른쪽 끝 8px 뒤에서 폭을 끝낸다", () => {
  // 1920px에 오른쪽에 붙은 프로필 편집 패널(e2e에서 잰 값): 표는 210-1294, 패널은 1326-1726
  assert.deepEqual(roomBesidePanels(1216, 210, 1294, 8, [box(1326, 1726)]), { left: 210, right: 1294 });
  assert.deepEqual(roomBesidePanels(1216, 210, 1912, 8, [box(1326, 1726)]), { left: 210, right: 1318 });
  assert.deepEqual(roomBesidePanels(600, 8, 1912, 8, [box(147, 548), box(1326, 1726)]), { left: 556, right: 1318 });
});

test("roomBesidePanels: 가운데를 덮는 패널과 폭이 없는 패널은 세지 않는다", () => {
  assert.deepEqual(roomBesidePanels(700, 8, 1172, 8, [box(600, 1000), box(900, 900)]), { left: 8, right: 1172 });
});

// ── revealScrollLeft (ADR-068 §1 「탭 줄이 화면보다 넓을 때」) ─────────────────────

const { revealScrollLeft } = loadAppHelpers();
// 폭 320px, 글자 24px의 네 탭(e2e test_office_compline.py에서 잰 값): 안쪽 여백 16px, 내용 368px, 가장 큰 scrollLeft 48.
// 탭마다 [여백을 뺀 왼쪽, 여백을 더한 오른쪽]
const ROW_TABS = { eucharist: [0, 135], morning: [103, 219], evening: [187, 303], compline: [271, 368] };
const reveal = (start, key, view = 320, max = 48) => revealScrollLeft(start, ...ROW_TABS[key], view, max);

test("revealScrollLeft: 다 보이는 탭은 줄을 옮기지 않는다", () => {
  assert.equal(reveal(0, "eucharist"), 0);
  assert.equal(reveal(0, "evening"), 0);
  assert.equal(reveal(48, "morning"), 48);   // 밤기도에서 아침기도로(ADR-068 §2): 이미 보인다
  assert.equal(reveal(20, "evening"), 20);   // 손으로 밀어 둔 자리
});

test("revealScrollLeft: 오른쪽에 가려진 탭은 그 끝(여백까지)이 줄의 오른쪽 끝에 오도록, 왼쪽에 가려진 탭은 그 처음이 왼쪽 끝에 오도록 가장 적게 옮긴다", () => {
  assert.equal(reveal(0, "compline"), 48);
  assert.equal(reveal(20, "compline"), 48);
  assert.equal(reveal(48, "eucharist"), 0);
  assert.equal(revealScrollLeft(60, 40, 100, 200, 300), 40);
  assert.equal(revealScrollLeft(0, 250, 300, 200, 300), 100);
});

test("revealScrollLeft: 줄의 범위(0부터 max까지) 밖으로 옮기지 않고, 줄보다 넓은 탭은 처음을 보인다", () => {
  assert.equal(revealScrollLeft(0, 300, 400, 200, 150), 150);   // 끝의 여백이 스크롤 범위에 들지 않는 엔진
  assert.equal(revealScrollLeft(30, -16, 50, 200, 150), 0);
  assert.equal(revealScrollLeft(0, 100, 400, 200, 500), 100);   // 탭이 줄보다 넓다
  assert.equal(revealScrollLeft(0, 10, 50, 200, -1), 0);
});

const { dragClickGuard } = loadAppHelpers();

test("dragClickGuard: the click within its time after a drag is not a press; a new pointerdown or no drag lets it be (#1191)", () => {
  const g = dragClickGuard();
  assert.equal(g.afterDrag(), false, "no drag yet: a press");
  g.dragged();
  assert.equal(g.afterDrag(), true, "the click a drag leaves");
  g.down();
  assert.equal(g.afterDrag(), false, "a new press forgets the old drag");
  const none = dragClickGuard(0);
  none.dragged();
  assert.equal(none.afterDrag(), false, "a zero window keeps no click back");
});
