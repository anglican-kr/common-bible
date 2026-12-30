// ── Unit tests for js/app/views.js ──────────────────────────────────
// Run with: node --test tests/unit/views.test.js
//
// Same vm + BEGIN/END marker slice approach as bookmark.test.js. Ten marker
// pairs cover the testable surface; Pull-to-refresh / startScrollTracking /
// Audio Player remain out of scope — those need touch gestures or
// `getBoundingClientRect` and are deferred until jsdom adoption (ADR-013
// dual-track, 2026-05-11).
//
// Coverage:
//   - DATA_FETCHING block — loadBooks / loadVersion / loadChapter /
//     loadPrologue. fetch + window stubs.
//   - TITLE block — setTitle. $title + clearNode + el + announce stubs.
//   - DIVISION block — divisionLabels / divisionOrder / effectiveDivision /
//     bookListPath + constants. loadBookOrder stub.
//   - DIVISION_TABS block — buildDivisionTabs. Tab anchors per book-order
//     setting + active-tab marking. el + divisionLabels/divisionOrder stubs.
//   - POPOVER block — setTitleWithChapterPicker. Open/close contract + focus
//     trap + click-outside-to-close + click-on-link-to-close. Richer DOM stub
//     with addEventListener + classList + hidden + querySelector + contains.
//   - VERSE_SELECTION block — _verseSelectionUnit (every line of a verse is
//     one unit, by verse instance — not by the number two verses can share; a
//     data half verse is its own unit) + _verseRangeKeys (anchor→target
//     inclusive range, either direction, verse-unit boundary expansion).
//   - VERSE_NUMBER block — formatVerseNumber. Verse-number display string:
//     plain / dual [N_M] / LXX-only [_N] / cross-ref / range / half verse (「2ㄱ」).
//     spokenVerseNumber — what a tap on a verse announces, the same verse in words: 「41장 6절」 /
//     「그리스어 추가 본문 24절」 / 「24절, 그리스어 번호 91」 / 「17절 추가 본문 1」, otherwise 「8ㄱ절」.
//     dualNumberingNote — the note above a chapter with bracketed numbers; Esther's names the addition.
//   - PIECE_SPACE block — pieceTrailingSpace. The space drawn after a verse piece, and the
//     pieces that get none (a cite piece the verse continues, punctuation only, ends with an opening quote).
//     citePieceSpace — where the space after a prose cite piece goes (glue / after the chip / normal).
//   - FAILURE_TEXT block — bibleFailureText. The copy of the Bible screens' full-screen failure
//     (missing chapter, no such page, data not received; psalms count 편) + the shared reload subtitle.
//     SEARCH_FAILURE_TEXT — the search view's failure when the worker could not search (ADR-048 §6).

import test from "node:test";
import assert from "node:assert";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const VIEWS_PATH = path.resolve(__dirname, "../../js/app/views.js");
const VIEWS_SOURCE = fs.readFileSync(VIEWS_PATH, "utf8");
// Data fetching moved to its own module (ADR-034 PR2). The DATA_FETCHING marker
// block now lives there, so its loader slices from this source, not VIEWS_SOURCE.
const DATA_FETCH_PATH = path.resolve(__dirname, "../../js/app/data-fetch.js");
const DATA_FETCH_SOURCE = fs.readFileSync(DATA_FETCH_PATH, "utf8");
// The chapter popover drives the shared overlay controller (ADR-032). The
// POPOVER loader injects the REAL overlay.js so its open/close lifecycle runs
// against the test DOM stub. Strip the trailing `export {};` ESM marker.
const OVERLAY_PATH = path.resolve(__dirname, "../../js/app/overlay.js");
const OVERLAY_SOURCE = fs.readFileSync(OVERLAY_PATH, "utf8")
  .replace(/\nexport\s*\{\s*\}\s*;?\s*$/, "");

// The chapter naming rules (chUnit, chUnitNoun, chapterTitle, chapterLabel, missingChapterText, hasBatchim) are helpers.js's:
// 「편」 for the psalms, no unit and the 송가 name for the canticles (ADR-047). The POPOVER and FAILURE_TEXT loaders run
// that file for them rather than restate the rules (helpers.test.js checks them on their own).
const HELPERS_SOURCE = fs.readFileSync(path.resolve(__dirname, "../../js/app/helpers.js"), "utf8")
  .replace(/\nexport\s*\{\s*\}\s*;?\s*$/, "");
function realNaming() {
  const ctx = { window: {}, Object, Array, String, Math, Number, JSON, console, Error };
  vm.createContext(ctx);
  vm.runInContext(HELPERS_SOURCE, ctx, { filename: "helpers.js" });
  const { chUnit, chUnitNoun, chapterTitle, chapterLabel, missingChapterText, hasBatchim } = ctx.window.appHelpers;
  return { chUnit, chUnitNoun, chapterTitle, chapterLabel, missingChapterText, hasBatchim };
}

function extractBlock(name, source = VIEWS_SOURCE) {
  const begin = `// ── BEGIN ${name} ──`;
  const end = `// ── END ${name} ──`;
  const startIdx = source.indexOf(begin);
  const endIdx = source.indexOf(end);
  if (startIdx < 0 || endIdx < 0) {
    throw new Error(`marker block ${name} not found`);
  }
  return source.slice(startIdx, endIdx + end.length);
}

// ── DATA_FETCHING loader ─────────────────────────────────────────────────────
// Provides:
//   - `fetch` — assignable from outside via `ctx._fetchImpl` so each test
//     can supply a different response without rebuilding the context.
//   - `DATA_DIR` — mirrors the production constant.
//   - `booksCache` / `appVersion` — module state declared in prelude.
//   - `window` — stub object so `window.booksPromise` / `window.appVersion`
//     reads/writes work.

function loadDataFetching() {
  const fetchCalls = [];
  /** @type {(url: string) => Promise<any>} */
  let fetchImpl = async (_url) => ({
    ok: true,
    json: async () => ({}),
  });
  const windowStub = { booksPromise: undefined, appVersion: null, appBuild: undefined };

  const ctx = {
    Promise, Object, Array, Set, Map, JSON, console, Error,
    window: windowStub,
    fetch: async (url, init) => {
      fetchCalls.push(url);
      return fetchImpl(url, init);
    },
  };
  vm.createContext(ctx);
  // Prelude: DATA_DIR + module state + peek helpers (function declarations
  // hoist into globalThis even when `let` declarations don't).
  const prelude = `
    const DATA_DIR = "/data";
    let booksCache = null;
    let appVersion = null;
    function _peekBooksCache() { return booksCache; }
    function _peekAppVersion() { return appVersion; }
    function _setBooksCache(v) { booksCache = v; }
  `;
  vm.runInContext(prelude + extractBlock("DATA_FETCHING", DATA_FETCH_SOURCE), ctx, {
    filename: "data-fetch.js",
  });
  return {
    ctx, fetchCalls, windowStub,
    setFetch: (fn) => { fetchImpl = fn; },
    loadBooks: ctx.loadBooks,
    loadVersion: ctx.loadVersion,
    loadChapter: ctx.loadChapter,
    loadPrologue: ctx.loadPrologue,
    peekBooksCache: () => ctx._peekBooksCache(),
    peekAppVersion: () => ctx._peekAppVersion(),
    setBooksCache: (v) => ctx._setBooksCache(v),
  };
}

// ── DIVISION loader ──────────────────────────────────────────────────────────

function loadDivision(initialBookOrder = "canonical", large = false) {
  const ctx = { Object, Array, String, Number, Boolean, console, Error };
  vm.createContext(ctx);
  let bookOrder = initialBookOrder;
  ctx._bookOrderImpl = () => bookOrder;
  ctx.isLargeLayout = () => large;
  const prelude = `function loadBookOrder() { return _bookOrderImpl(); }`;
  vm.runInContext(prelude + extractBlock("DIVISION"), ctx, {
    filename: "views-division.js",
  });
  return {
    ctx,
    setBookOrder: (v) => { bookOrder = v; },
    divisionLabels: ctx.divisionLabels,
    divisionOrder: ctx.divisionOrder,
    effectiveDivision: ctx.effectiveDivision,
    bookListPath: ctx.bookListPath,
    DIVISION_LABELS: ctx.DIVISION_LABELS,
    DIVISION_ORDER: ctx.DIVISION_ORDER,
  };
}

// ── Minimal DOM stub (shared by TITLE + BREADCRUMB) ──────────────────────────
// Same shape as search.test.js / bookmark.test.js Element stubs but pared to
// what setTitle / setTitleWithChapterPicker actually use.

function makeDom() {
  class StubText {
    constructor(text) {
      this.nodeType = 3;
      this.data = String(text);
    }
    get textContent() { return this.data; }
  }
  class StubElement {
    constructor(tag) {
      this.nodeType = 1;
      this.tagName = String(tag).toUpperCase();
      this.children = [];
      this.attributes = {};
      this._textOverride = null;
      // Minimal CSSOM shim: production code sets custom properties / transform
      // via .style (CSP blocks style *attributes*, so .style is the only path).
      this.style = {
        _props: {},
        setProperty(k, v) { this._props[k] = String(v); },
        getPropertyValue(k) { return this._props[k] || ""; },
        removeProperty(k) { delete this._props[k]; },
      };
    }
    appendChild(c) { this.children.push(c); return c; }
    setAttribute(k, v) { this.attributes[k] = String(v); }
    removeAttribute(k) { delete this.attributes[k]; }
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null;
    }
    set className(v) { this.attributes.class = String(v); }
    get className() { return this.attributes.class || ""; }
    get classList() {
      // Minimal classList shim: setTitle calls .remove("compact"); the simple
      // StubElement doesn't track classes structurally, so remove is a no-op.
      // The popover loader's RichElement has its own (fuller) implementation.
      return this._classList || (this._classList = {
        add: () => {},
        remove: () => {},
        contains: () => false,
        toggle: () => false,
      });
    }
    set textContent(v) {
      this.children = [];
      this._textOverride = String(v);
    }
    get textContent() {
      if (this._textOverride !== null) return this._textOverride;
      return this.children
        .map((c) => (c && typeof c.textContent === "string" ? c.textContent : ""))
        .join("");
    }
  }
  const document = {
    createElement: (tag) => new StubElement(tag),
    createTextNode: (text) => new StubText(text),
    title: "",
  };
  return { document, StubElement, StubText };
}

// `el` shim — copy of helpers.js's el(). String/className/textContent/
// fall-through-to-setAttribute matches production.
const EL_SHIM = `
function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  if (attrs) {
    for (const [k, v] of Object.entries(attrs)) {
      if (k === "className") node.className = v;
      else if (k === "textContent") node.textContent = v;
      else node.setAttribute(k, v);
    }
  }
  for (const child of children) {
    if (typeof child === "string") node.appendChild(document.createTextNode(child));
    else if (child) node.appendChild(child);
  }
  return node;
}
function clearNode(node) {
  node.children = [];
  if ("_textOverride" in node) node._textOverride = null;
}
`;

// ── TITLE loader ─────────────────────────────────────────────────────────────

function loadTitle() {
  const { document, StubElement } = makeDom();
  const $title = new StubElement("h1");
  $title.id = "page-title";
  const announceCalls = [];
  const ribbonCalls = [];
  const ctx = {
    Object, Array, String, Number, Boolean, JSON, console, Error,
    // A plain title hides the chapter screen's ribbon (ADR-096 §1); the calls are recorded.
    window: { setRibbonChapter: (c) => { ribbonCalls.push(c); } },
    document, $title, APP_NAME: "Via Media",
    announce: (msg) => { announceCalls.push(msg); },
    // setTitle fits the desktop top bar around every title (views.js fitTopBar); it measures rendered geometry,
    // which this DOM stub does not have.
    applyTitleCompactness: () => {},
  };
  vm.createContext(ctx);
  vm.runInContext(EL_SHIM + extractBlock("TITLE"), ctx, {
    filename: "views-title.js",
  });
  return {
    ctx, document, $title, announceCalls, ribbonCalls,
    setTitle: ctx.setTitle,
  };
}

// ── DIVISION_TABS loader ─────────────────────────────────────────────────────

function loadDivisionTabs(order = ["old_testament", "deuterocanon", "new_testament"], pathname = "/old_testament") {
  const { document } = makeDom();
  const labels = {
    old_testament: "구약",
    deuterocanon: "외경",
    new_testament: "신약",
  };
  const ctx = {
    Object, Array, String, Number, Boolean, JSON, console, Error,
    document,
    divisionLabels: () => labels,
    divisionOrder: () => order,
    // The DIVISION block's: the Bible's divisions, then 「성시」(ADR-099 §5)
    LIST_LITURGICAL: "liturgical",
    listTabOrder: () => [...order, "liturgical"],
    bibleListPath: () => "/bible",
    location: { pathname },
  };
  vm.createContext(ctx);
  vm.runInContext(EL_SHIM + extractBlock("DIVISION_TABS"), ctx, {
    filename: "views-division-tabs.js",
  });
  return {
    ctx,
    buildDivisionTabs: ctx.buildDivisionTabs,
  };
}

// ── VERSE_SELECTION loader ───────────────────────────────────────────────────
// DOM-pure helper that reads classList + data-vkey off a passed article node.
// Mini article stub returns the supplied verse spans for querySelectorAll
// (".verse[data-vkey]"); per-span classList.contains is a one-class check.

function loadVerseSelection() {
  const ctx = { Object, Array, String, Number, Boolean, console, Error };
  vm.createContext(ctx);
  vm.runInContext(extractBlock("VERSE_SELECTION"), ctx, {
    filename: "views-verse-selection.js",
  });
  return {
    ctx,
    verseSelectionUnit: ctx._verseSelectionUnit,
    verseRangeKeys: ctx._verseRangeKeys,
  };
}

/** @param {Array<[string, boolean]>} verses [data-vkey, isPoetry] tuples — "<instance key>/<data-vref>" */
function makeArticleStub(verses) {
  const elements = verses.map(([key, isPoetry]) => ({
    getAttribute: (k) => (k === "data-vkey" ? key : null),
    classList: { contains: (cls) => isPoetry && cls === "verse-poetry" },
  }));
  return {
    querySelectorAll: (sel) => (sel === ".verse[data-vkey]" ? elements : []),
  };
}

// ── VERSE_NUMBER loader ──────────────────────────────────────────────────────
// Pure verse-number formatting. No DOM, no globals.

// formatVerseNumber imports halfVerseMark from verse-spec.js — run that module's block first so the test uses the
// real mapping.
const VERSE_SPEC_SOURCE = fs.readFileSync(path.resolve(__dirname, "../../js/app/verse-spec.js"), "utf8");
const AUDIO_ENGINE_SOURCE = fs.readFileSync(path.resolve(__dirname, "../../js/app/audio-engine.js"), "utf8");

function loadVerseNumber() {
  const ctx = { Object, Array, Set, Map, String, Number, Boolean, Math, JSON, console, Error, parseInt, isNaN };
  vm.createContext(ctx);
  vm.runInContext(extractBlock("VERSE_SPEC", VERSE_SPEC_SOURCE), ctx, { filename: "verse-spec.js" });
  vm.runInContext(extractBlock("VERSE_NUMBER"), ctx, {
    filename: "views-verse-number.js",
  });
  return {
    formatVerseNumber: ctx.formatVerseNumber,
    spokenVerseNumber: ctx.spokenVerseNumber,
    dualNumberingNote: ctx.dualNumberingNote,
  };
}

// ── PIECE_SPACE loader ───────────────────────────────────────────────────────
// Pure: the space drawn after a verse piece. No DOM, no globals.

function loadPieceSpace() {
  const ctx = { String, RegExp };
  vm.createContext(ctx);
  vm.runInContext(extractBlock("PIECE_SPACE"), ctx, { filename: "views-piece-space.js" });
  return { pieceTrailingSpace: ctx.pieceTrailingSpace, citePieceSpace: ctx.citePieceSpace };
}

// ── FAILURE_TEXT loader ──────────────────────────────────────────────────────
// Pure: the copy of the full-screen failure screens, with helpers.js's naming rules (realNaming). The result is made in
// the vm's realm, so tests compare a JSON copy.

function loadFailureText() {
  const ctx = { String, ...realNaming(), bibleListPath: () => "/bible" };
  vm.createContext(ctx);
  vm.runInContext(extractBlock("FAILURE_TEXT"), ctx, { filename: "views-failure-text.js" });
  return {
    /** @param {...any} args */
    bibleFailureText: (...args) => JSON.parse(JSON.stringify(ctx.bibleFailureText(...args))),
    RELOAD_SUBTITLE: vm.runInContext("RELOAD_SUBTITLE", ctx),
    SEARCH_FAILURE_TEXT: JSON.parse(JSON.stringify(vm.runInContext("SEARCH_FAILURE_TEXT", ctx))),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Tests
// ─────────────────────────────────────────────────────────────────────────────

// ── DATA_FETCHING ────────────────────────────────────────────────────────────

test("loadBooks: returns cached value without fetching when booksCache is set", async () => {
  const h = loadDataFetching();
  const cached = [{ id: "gen", name_ko: "창세기" }];
  h.setBooksCache(cached);
  const result = await h.loadBooks();
  assert.equal(h.fetchCalls.length, 0);
  // Cross-realm equality: compare via JSON
  assert.deepEqual(JSON.parse(JSON.stringify(result)), cached);
});

test("loadBooks: uses window.booksPromise if available (skips fetch)", async () => {
  const h = loadDataFetching();
  const prefetched = [{ id: "rev", name_ko: "묵시록" }];
  h.windowStub.booksPromise = Promise.resolve(prefetched);
  const result = await h.loadBooks();
  assert.equal(h.fetchCalls.length, 0, "fetch should not be called when booksPromise is present");
  assert.deepEqual(JSON.parse(JSON.stringify(result)), prefetched);
  // Cache populated for subsequent calls
  assert.deepEqual(JSON.parse(JSON.stringify(h.peekBooksCache())), prefetched);
});

test("loadBooks: falls back to fetch when no cache and no booksPromise", async () => {
  const h = loadDataFetching();
  const fetched = [{ id: "matt", name_ko: "마태오" }];
  h.setFetch(async () => ({ ok: true, json: async () => fetched }));
  const result = await h.loadBooks();
  assert.equal(h.fetchCalls.length, 1);
  assert.equal(h.fetchCalls[0], "/data/books.json");
  assert.deepEqual(JSON.parse(JSON.stringify(result)), fetched);
});

test("loadBooks: 미리 받기(window.booksPromise)가 실패하면 그 실패를 붙들지 않고 다음 호출에 다시 받는다", async () => {
  const h = loadDataFetching();
  h.windowStub.booksPromise = Promise.reject(new Error("Failed to pre-fetch books.json"));
  await assert.rejects(() => h.loadBooks(), /pre-fetch/);
  assert.equal(h.windowStub.booksPromise, undefined, "실패한 미리 받기를 지운다");
  const fetched = [{ id: "cant", name_ko: "성무일과 송가", titles: { "6": "이사야 셋째 송가" } }];
  h.setFetch(async () => ({ ok: true, json: async () => fetched }));
  const result = await h.loadBooks();
  assert.equal(h.fetchCalls.length, 1, "다음 호출은 새로 받는다");
  assert.deepEqual(JSON.parse(JSON.stringify(result)), fetched);
});

test("loadBooks: throws on fetch !ok response", async () => {
  const h = loadDataFetching();
  h.setFetch(async () => ({ ok: false, json: async () => null }));
  await assert.rejects(() => h.loadBooks(), /Failed to pre-fetch books\.json|Failed to load books\.json/);
});

test("loadVersion: returns cached value when appVersion is set", async () => {
  const h = loadDataFetching();
  // Initially appVersion is null. First call fetches; subsequent returns cached.
  h.setFetch(async () => ({ ok: true, json: async () => ({ version: "1.4.7" }) }));
  const v1 = await h.loadVersion();
  assert.equal(v1, "1.4.7");
  h.setFetch(async () => { throw new Error("should not fetch again"); });
  const v2 = await h.loadVersion();
  assert.equal(v2, "1.4.7");
});

test("loadVersion: mirrors result onto window.appVersion", async () => {
  const h = loadDataFetching();
  h.setFetch(async () => ({ ok: true, json: async () => ({ version: "1.5.0" }) }));
  await h.loadVersion();
  assert.equal(h.windowStub.appVersion, "1.5.0");
});

test("loadVersion: returns empty string on fetch failure", async () => {
  const h = loadDataFetching();
  h.setFetch(async () => { throw new Error("network down"); });
  const v = await h.loadVersion();
  assert.equal(v, "");
});

test("loadVersion: mirrors the build ids of a deployed version.json onto window.appBuild (ADR-052)", async () => {
  const h = loadDataFetching();
  h.setFetch(async () => ({ ok: true, json: async () => ({ version: "2.2.4", app_commit: "9985216", data_commit: "1de377e" }) }));
  assert.equal(await h.loadVersion(), "2.2.4");
  assert.deepEqual({ ...h.windowStub.appBuild }, { app: "9985216", data: "1de377e", dataVersion: "", build: 0, dataBuild: 0 });
});

test("loadVersion: the data build's data-version.json names the data commit (ADR-061 §6)", async () => {
  const h = loadDataFetching();
  h.setFetch(async (url) => (url === "/data/data-version.json"
    ? { ok: true, json: async () => ({ format: 1, commit: "82c056b" }) }
    : { ok: true, json: async () => ({ version: "2.3.0", data_formats: [1], app_commit: "9985216", data_commit: "1de377e" }) }));
  assert.equal(await h.loadVersion(), "2.3.0");
  assert.deepEqual({ ...h.windowStub.appBuild }, { app: "9985216", data: "82c056b", dataVersion: "", build: 0, dataBuild: 0 });
  assert.ok(h.fetchCalls.includes("/data/data-version.json"));
});

test("loadVersion: without data-version.json (before the split, a local server) the version.json value stays", async () => {
  for (const dataRes of [
    { ok: false, json: async () => ({}) },
    { ok: true, json: async () => ({ format: 1 }) },
    { ok: true, json: async () => { throw new SyntaxError("not JSON"); } },
  ]) {
    const h = loadDataFetching();
    h.setFetch(async (url) => (url === "/data/data-version.json"
      ? dataRes
      : { ok: true, json: async () => ({ version: "2.2.4", app_commit: "9985216", data_commit: "1de377e" }) }));
    await h.loadVersion();
    assert.deepEqual({ ...h.windowStub.appBuild }, { app: "9985216", data: "1de377e", dataVersion: "", build: 0, dataBuild: 0 });
  }
});

test("loadVersion: the data build's data-version.json names the data version too (ADR-063 §2)", async () => {
  const h = loadDataFetching();
  h.setFetch(async (url) => (url === "/data/data-version.json"
    ? { ok: true, json: async () => ({ format: 1, commit: "c03e052", version: "2026.11.29" }) }
    : { ok: true, json: async () => ({ version: "2.2.11", data_formats: [1], app_commit: "f3da15e" }) }));
  await h.loadVersion();
  assert.deepEqual({ ...h.windowStub.appBuild }, { app: "f3da15e", data: "c03e052", dataVersion: "2026.11.29", build: 0, dataBuild: 0 });
});

test("loadVersion: mirrors the build numbers of version.json and data-version.json (ADR-070 §4)", async () => {
  const h = loadDataFetching();
  h.setFetch(async (url) => (url === "/data/data-version.json"
    ? { ok: true, json: async () => ({ format: 1, commit: "bd18d5e", version: "2026.12.05", build: 1 }) }
    : { ok: true, json: async () => ({ version: "2.3.12", data_formats: [1], app_commit: "270b16f", build: 3 }) }));
  await h.loadVersion();
  assert.deepEqual({ ...h.windowStub.appBuild }, { app: "270b16f", data: "bd18d5e", dataVersion: "2026.12.05", build: 3, dataBuild: 1 });
});

test("loadVersion: a build that is missing or not a positive integer gives 0 (ADR-070 §4)", async () => {
  for (const build of [undefined, "3", 0, -1, 3.5, null, "3<b>"]) {
    const h = loadDataFetching();
    h.setFetch(async (url) => (url === "/data/data-version.json"
      ? { ok: true, json: async () => ({ format: 1, commit: "bd18d5e", version: "2026.12.05", build }) }
      : { ok: true, json: async () => ({ version: "2.3.12", data_formats: [1], app_commit: "270b16f", build }) }));
    await h.loadVersion();
    assert.deepEqual({ ...h.windowStub.appBuild }, { app: "270b16f", data: "bd18d5e", dataVersion: "2026.12.05", build: 0, dataBuild: 0 }, String(build));
  }
});

/**
 * loadVersion() with a version.json and a data-version.json; returns how often it asked for the new app (ADR-063 §5).
 * @param {object} versionJson @param {object | null} dataVersionJson  null: the site has no data-version.json
 */
async function formatCheckCalls(versionJson, dataVersionJson) {
  const h = loadDataFetching();
  let calls = 0;
  h.windowStub.requireAppUpdate = () => { calls += 1; };
  h.setFetch(async (url) => (url === "/data/data-version.json"
    ? (dataVersionJson ? { ok: true, json: async () => dataVersionJson } : { ok: false, json: async () => ({}) })
    : { ok: true, json: async () => versionJson }));
  await h.loadVersion();
  return calls;
}

test("loadVersion: data of a format this app cannot read asks for the new app (ADR-063 §5)", async () => {
  assert.equal(await formatCheckCalls({ version: "2.2.11", data_formats: [1] }, { format: 2, commit: "c03e052" }), 1);
  // An app without data_formats reads format 1 only (ADR-061 §2).
  assert.equal(await formatCheckCalls({ version: "2.2.8" }, { format: 2, commit: "c03e052" }), 1);
  assert.equal(await formatCheckCalls({ version: "2.2.11", data_formats: "1" }, { format: 2 }), 1);
});

test("loadVersion: data this app reads, or no data-version.json, does not ask for an update", async () => {
  assert.equal(await formatCheckCalls({ version: "2.2.11", data_formats: [1] }, { format: 1, commit: "c03e052" }), 0);
  assert.equal(await formatCheckCalls({ version: "2.3.0", data_formats: [1, 2] }, { format: 2, commit: "c03e052" }), 0);
  assert.equal(await formatCheckCalls({ version: "2.2.8" }, { format: 1, commit: "e123d73" }), 0);
  // No file (before the split), the repo's copy of a local server, or no valid format number: nothing to compare.
  assert.equal(await formatCheckCalls({ version: "2.2.11", data_formats: [1] }, null), 0);
  assert.equal(await formatCheckCalls({ version: "2.2.11", data_formats: [1] }, { commit: "c03e052" }), 0);
  assert.equal(await formatCheckCalls({ version: "2.2.11", data_formats: [1] }, { format: "2", commit: "c03e052" }), 0);
  assert.equal(await formatCheckCalls({ version: "2.2.11", data_formats: [1] }, { format: 0 }), 0);
});

test("readsServerData: compares the format the server has now with this app's list, without asking for the new app", async () => {
  const h = loadDataFetching();
  let calls = 0;
  h.windowStub.requireAppUpdate = () => { calls += 1; };
  /** @type {object | null} */
  let dataInfo = { format: 1 };
  h.setFetch(async (url) => (url === "/data/data-version.json"
    ? { ok: !!dataInfo, status: dataInfo ? 200 : 404, json: async () => dataInfo }
    : { ok: true, json: async () => ({ version: "3.0.0", data_formats: [1] }) }));
  await h.loadVersion();
  assert.equal(await h.ctx.readsServerData(), true);
  dataInfo = { format: 2 };  // the data was deployed while the app stayed open
  assert.equal(await h.ctx.readsServerData(), false);
  assert.equal(calls, 0);
  dataInfo = null;
  assert.equal(await h.ctx.readsServerData(), true, "no format number: nothing to compare");
});

test("readsServerData: false while this app's own formats are unknown (version.json failed)", async () => {
  const h = loadDataFetching();
  h.setFetch(async (url) => {
    if (url === "/version.json") throw new Error("offline");
    return { ok: true, json: async () => ({ format: 1 }) };
  });
  assert.equal(await h.ctx.readsServerData(), false);
});

test("readsServerData: after version.json failed at the start, a later check does not ask for the new app either", async () => {
  const h = loadDataFetching();
  let calls = 0;
  let started = false;
  h.windowStub.requireAppUpdate = () => { calls += 1; };
  h.setFetch(async (url) => {
    if (url === "/data/data-version.json") return { ok: true, json: async () => ({ format: 2 }) };
    if (!started) throw new Error("offline");
    return { ok: true, json: async () => ({ version: "3.0.0", data_formats: [1] }) };
  });
  await h.loadVersion();
  started = true;
  assert.equal(await h.ctx.readsServerData(), false);
  assert.equal(calls, 0, "no reload in the middle of reading");
});

test("readsServerData: false when the server's format could not be asked (a server error, no connection)", async () => {
  const h = loadDataFetching();
  /** @type {() => object} */
  let answer = () => ({ ok: false, status: 502 });
  /** @type {any} */
  let init;
  h.setFetch(async (url, opts) => {
    if (url !== "/data/data-version.json") return { ok: true, json: async () => ({ version: "3.0.0", data_formats: [1] }) };
    init = opts;
    return answer();
  });
  await h.loadVersion();
  assert.equal(await h.ctx.readsServerData(), false);
  assert.equal(init?.headers?.["X-Offline-Save"], "1", "past the service worker, whose stored copy would answer without a connection");
  answer = () => ({ ok: false, status: 403 });
  assert.equal(await h.ctx.readsServerData(), false, "refused, not missing");
  answer = () => { throw new TypeError("offline"); };
  assert.equal(await h.ctx.readsServerData(), false);
  answer = () => ({ ok: false, status: 404 });
  assert.equal(await h.ctx.readsServerData(), true, "no such file: nothing to compare");
});

test("readsServerData: a good answer replaces the copy sw.js keeps for a launch without a connection", async () => {
  const h = loadDataFetching();
  /** @type {any[]} */
  const kept = [];
  /** @type {any} */ (h.ctx).caches = { open: async (name) => ({ put: async (url, res) => { kept.push([name, url, await res.json()]); } }) };
  let ok = true;
  h.setFetch(async (url) => (url === "/version.json" ? Response.json({ version: "3.0.0", data_formats: [1] })
    : ok ? Response.json({ format: 1, version: "2026.12.30" }) : new Response("", { status: 502 })));
  await h.loadVersion();
  assert.equal(await h.ctx.readsServerData(), true);
  ok = false;
  assert.equal(await h.ctx.readsServerData(), false);
  await new Promise((r) => setTimeout(r));
  assert.deepEqual(JSON.parse(JSON.stringify(kept)), [["data", "/data/data-version.json", { format: 1, version: "2026.12.30" }]]);
});

test("readsServerData: a format this app cannot read is not kept, so a launch without a connection does not ask for a new app", async () => {
  const h = loadDataFetching();
  let puts = 0;
  /** @type {any} */ (h.ctx).caches = { open: async () => ({ put: async () => { puts += 1; } }) };
  h.setFetch(async (url) => Response.json(url === "/version.json" ? { version: "3.0.0", data_formats: [1] } : { format: 2 }));
  await h.loadVersion();
  assert.equal(await h.ctx.readsServerData(), false);
  await new Promise((r) => setTimeout(r));
  assert.equal(puts, 0);
});

test("loadVersion: calls made while the first fetch is in flight share it (one request, one result)", async () => {
  // The settings view drawn before boot's loadVersion() finished asks again (ADR-063 §1). A second request whose
  // failure lands last would overwrite the first one's version and build ids.
  const h = loadDataFetching();
  let calls = 0;
  /** @type {(v: any) => void} */
  let release = () => {};
  h.setFetch((url) => {
    if (url !== "/version.json") return Promise.resolve({ ok: false, json: async () => ({}) });
    calls++;
    if (calls > 1) return Promise.reject(new Error("second request"));
    return new Promise((resolve) => { release = resolve; });
  });
  const first = h.loadVersion();
  const second = h.loadVersion();
  release({ ok: true, json: async () => ({ version: "2.2.4", app_commit: "9985216", data_commit: "1de377e" }) });
  assert.deepEqual(await Promise.all([first, second]), ["2.2.4", "2.2.4"]);
  assert.equal(calls, 1);
  assert.equal(h.windowStub.appVersion, "2.2.4");
  assert.deepEqual({ ...h.windowStub.appBuild }, { app: "9985216", data: "1de377e", dataVersion: "", build: 0, dataBuild: 0 });
});

test("loadVersion: after a failed fetch the next call fetches again", async () => {
  const h = loadDataFetching();
  h.setFetch(async () => { throw new Error("network down"); });
  assert.equal(await h.loadVersion(), "");
  h.setFetch(async () => ({ ok: true, json: async () => ({ version: "2.2.4" }) }));
  assert.equal(await h.loadVersion(), "2.2.4");
});

test("loadVersion: the repo's version.json (no ids) gives empty ids, a failed fetch gives null", async () => {
  const h = loadDataFetching();
  h.setFetch(async () => ({ ok: true, json: async () => ({ version: "2.2.4", app_commit: 9985216 }) }));
  await h.loadVersion();
  assert.deepEqual({ ...h.windowStub.appBuild }, { app: "", data: "", dataVersion: "", build: 0, dataBuild: 0 });
  const h2 = loadDataFetching();
  h2.setFetch(async () => { throw new Error("network down"); });
  await h2.loadVersion();
  assert.equal(h2.windowStub.appBuild, null);
});

test("loadChapter: hits /data/bible/{bookId}-{chapter}.json", async () => {
  const h = loadDataFetching();
  const chapterData = { book_id: "gen", chapter: 1, verses: [] };
  h.setFetch(async () => ({ ok: true, json: async () => chapterData }));
  const result = await h.loadChapter("gen", 1);
  assert.equal(h.fetchCalls[0], "/data/bible/gen-1.json");
  assert.deepEqual(JSON.parse(JSON.stringify(result)), chapterData);
});

test("loadChapter: throws on !ok", async () => {
  const h = loadDataFetching();
  h.setFetch(async () => ({ ok: false, json: async () => null }));
  await assert.rejects(() => h.loadChapter("gen", 1), /Failed to load gen-1\.json/);
});

test("loadPrologue: hits /data/bible/{bookId}-prologue.json", async () => {
  const h = loadDataFetching();
  const prologueData = { book_id: "sir", paragraphs: ["..."] };
  h.setFetch(async () => ({ ok: true, json: async () => prologueData }));
  const result = await h.loadPrologue("sir");
  assert.equal(h.fetchCalls[0], "/data/bible/sir-prologue.json");
  assert.deepEqual(JSON.parse(JSON.stringify(result)), prologueData);
});

test("loadPrologue: throws on !ok", async () => {
  const h = loadDataFetching();
  h.setFetch(async () => ({ ok: false, json: async () => null }));
  await assert.rejects(() => h.loadPrologue("sir"), /Failed to load sir-prologue\.json/);
});

// ── DIVISION ─────────────────────────────────────────────────────────────────

test("divisionLabels: canonical → 3 entries (구약/외경/신약)", () => {
  const h = loadDivision("canonical");
  const labels = h.divisionLabels();
  assert.equal(Object.keys(labels).length, 3);
  assert.equal(labels.old_testament, "구약");
  assert.equal(labels.deuterocanon, "외경");
  assert.equal(labels.new_testament, "신약");
});

test("divisionLabels: vulgate → 2 entries (no deuterocanon)", () => {
  const h = loadDivision("vulgate");
  const labels = h.divisionLabels();
  assert.equal(Object.keys(labels).length, 2);
  assert.equal(labels.old_testament, "구약");
  assert.equal(labels.new_testament, "신약");
  assert.equal(labels.deuterocanon, undefined);
});

test("divisionOrder: canonical → 3 items in canonical order", () => {
  const h = loadDivision("canonical");
  assert.deepEqual(
    JSON.parse(JSON.stringify(h.divisionOrder())),
    ["old_testament", "deuterocanon", "new_testament"],
  );
});

test("divisionOrder: vulgate → 2 items, deuterocanon dropped", () => {
  const h = loadDivision("vulgate");
  assert.deepEqual(
    JSON.parse(JSON.stringify(h.divisionOrder())),
    ["old_testament", "new_testament"],
  );
});

test("effectiveDivision: canonical mode keeps deuterocanon", () => {
  const h = loadDivision("canonical");
  assert.equal(h.effectiveDivision({ id: "tob", division: "deuterocanon" }), "deuterocanon");
});

test("effectiveDivision: vulgate mode folds deuterocanon into old_testament", () => {
  const h = loadDivision("vulgate");
  assert.equal(h.effectiveDivision({ id: "tob", division: "deuterocanon" }), "old_testament");
});

test("effectiveDivision: vulgate mode preserves non-deuterocanon divisions", () => {
  const h = loadDivision("vulgate");
  assert.equal(h.effectiveDivision({ id: "gen", division: "old_testament" }), "old_testament");
  assert.equal(h.effectiveDivision({ id: "matt", division: "new_testament" }), "new_testament");
});

// 「성서 목록으로」(헤더 집 단추 · 탭 바 홈)의 목적지. 전례시편 · 송가는 구분 탭 어디에도 없어 `/liturgical` 로 가면
// 「해당 성서를 찾을 수 없습니다」가 떴다 — 성서 목록 첫 화면으로 간다(PR #353 리뷰, 2026-10-17).
test("bookListPath: canonical — the book's own division tab", () => {
  const h = loadDivision("canonical");
  assert.equal(h.bookListPath({ id: "john", division: "new_testament" }), "/new_testament");
  assert.equal(h.bookListPath({ id: "tob", division: "deuterocanon" }), "/deuterocanon");
});

test("bookListPath: vulgate — deuterocanon folds into the old_testament tab", () => {
  const h = loadDivision("vulgate");
  assert.equal(h.bookListPath({ id: "tob", division: "deuterocanon" }), "/old_testament");
});

test("bookListPath: 전례시편과 송가는 「성시」 탭이다(ADR-099 §5)", () => {
  for (const order of ["canonical", "vulgate"]) {
    const h = loadDivision(order);
    assert.equal(h.bookListPath({ id: "lps", division: "liturgical" }), "/liturgical", order);
    assert.equal(h.bookListPath({ id: "cant", division: "liturgical" }), "/liturgical", order);
  }
});

test("bookListPath: 큰 화면은 모든 구분을 한 화면에 보이므로 어느 책이든 /bible이다(ADR-090 §2)", () => {
  const h = loadDivision("canonical", true);
  for (const division of ["old_testament", "deuterocanon", "new_testament", "liturgical"]) {
    assert.equal(h.bookListPath({ id: "x", division }), "/bible", division);
  }
});

test("bibleListPath: 성서 목록의 대표 주소는 화면과 설정에 상관없이 /bible이다(ADR-090 §2)", () => {
  for (const order of ["canonical", "vulgate"]) {
    for (const large of [false, true]) assert.equal(loadDivision(order, large).ctx.bibleListPath(), "/bible");
  }
});

test("listTabOrder, listTabLabel: 성서의 구분 뒤 맨 끝에 「성시」다(ADR-099 §5)", () => {
  assert.deepEqual([...loadDivision("canonical").ctx.listTabOrder()], ["old_testament", "deuterocanon", "new_testament", "liturgical"]);
  const h = loadDivision("vulgate");
  assert.deepEqual([...h.ctx.listTabOrder()], ["old_testament", "new_testament", "liturgical"]);
  assert.equal(h.ctx.listTabLabel("liturgical"), "성시");
  assert.equal(h.ctx.listTabLabel("deuterocanon"), "외경");
  // 물려받은 이름(`constructor`)과 모르는 이름은 탭이 아니다
  assert.equal(h.ctx.listTabLabel("constructor"), null);
  assert.equal(h.ctx.listTabLabel("gen"), null);
});

// (DIVISION_LABELS / DIVISION_ORDER constants are not exposed on globalThis
// — `const` at script top-level binds in script scope, not on the vm
// context object. The contents are exercised indirectly via the
// divisionLabels()/divisionOrder() canonical-mode tests above.)

// ── TITLE ────────────────────────────────────────────────────────────────────

test("setTitle: simple text — clears $title, appends text node, calls announce", () => {
  const h = loadTitle();
  h.setTitle("창세기 1장");
  // $title now has one child (a text node)
  assert.equal(h.$title.children.length, 1);
  assert.equal(h.$title.children[0].nodeType, 3);
  assert.equal(h.$title.children[0].data, "창세기 1장");
  // announce was called with the same text
  assert.deepEqual(h.announceCalls, ["창세기 1장"]);
});

test("setTitle: a plain title is no chapter screen — it hides the ribbon (ADR-096 §1)", () => {
  const h = loadTitle();
  h.setTitle("설정");
  assert.deepEqual(h.ribbonCalls, [null]);
});

test("setTitle: the app name alone leaves document.title without suffix (ADR-090 §9)", () => {
  const h = loadTitle();
  h.setTitle("Via Media");
  assert.equal(h.document.title, "Via Media");
});

test("setTitle: any other text gets ' — Via Media' suffix — 성서 목록의 「성서 & 성시」도", () => {
  const h = loadTitle();
  h.setTitle("창세기");
  assert.equal(h.document.title, "창세기 — Via Media");
  h.setTitle("성서 & 성시");
  assert.equal(h.document.title, "성서 & 성시 — Via Media");
});

test("setTitle: clears prior $title content before appending", () => {
  const h = loadTitle();
  h.setTitle("첫 호출");
  assert.equal(h.$title.children.length, 1);
  h.setTitle("두 번째 호출");
  // Should still be one child (cleared then re-appended), with the new text
  assert.equal(h.$title.children.length, 1);
  assert.equal(h.$title.children[0].data, "두 번째 호출");
});

// ── DIVISION_TABS ────────────────────────────────────────────────────────────

test("buildDivisionTabs: canonical → 4 tab anchors in order with labels, 「성시」 last (ADR-099 §5)", () => {
  const h = loadDivisionTabs();
  const nav = h.buildDivisionTabs("old_testament");
  assert.equal(nav.tagName, "NAV");
  // 전례독서의 탭 줄과 같은 클래스다(ADR-024 §1, 2026-12-24에 구획 단추로 바꿨다가 되돌렸다). 미끄러지는 칩은 없고 자식은 탭 링크뿐이다.
  assert.equal(nav.className, "top-tabs");
  assert.equal(nav.getAttribute("aria-label"), "구분");
  const tabs = nav.children;
  assert.equal(tabs.length, 4);
  assert.deepEqual(tabs.map((a) => a.textContent), ["구약", "외경", "신약", "성시"]);
  assert.deepEqual(
    tabs.map((a) => a.getAttribute("href")),
    ["/old_testament", "/deuterocanon", "/new_testament", "/liturgical"]
  );
  for (const a of tabs) assert.equal(a.tagName, "A");
});

test("buildDivisionTabs: /bible에서는 고른 탭만 /bible이다. 같은 목록이 방문 기록에 쌓이지 않는다(ADR-090 §2)", () => {
  const h = loadDivisionTabs(undefined, "/bible");
  assert.deepEqual(
    h.buildDivisionTabs("old_testament").children.map((a) => a.getAttribute("href")),
    ["/bible", "/deuterocanon", "/new_testament", "/liturgical"]
  );
});

test("buildDivisionTabs: vulgate → 외경 dropped", () => {
  const h = loadDivisionTabs(["old_testament", "new_testament"]);
  const nav = h.buildDivisionTabs("old_testament");
  const tabs = nav.children;
  assert.equal(tabs.length, 3);
  assert.deepEqual(tabs.map((a) => a.textContent), ["구약", "신약", "성시"]);
});

test("buildDivisionTabs: marks the active tab with class + aria-current", () => {
  const h = loadDivisionTabs();
  const nav = h.buildDivisionTabs("new_testament");
  const [ot, dc, nt, lit] = nav.children;
  assert.equal(lit.className, "top-tab");
  assert.equal(ot.className, "top-tab");
  assert.equal(dc.className, "top-tab");
  assert.equal(nt.className, "top-tab is-active");
  assert.equal(nt.getAttribute("aria-current"), "page");
  assert.equal(ot.getAttribute("aria-current"), null);
});

test("buildDivisionTabs: each tab carries a focus key — route() clears the slot, the router puts focus back on the pressed tab", () => {
  const h = loadDivisionTabs();
  const tabs = h.buildDivisionTabs("old_testament").children;
  assert.deepEqual(tabs.map((a) => a.getAttribute("data-focus-key")), ["div:old_testament", "div:deuterocanon", "div:new_testament", "div:liturgical"]);
});

// ── BOOK_LIST_PLACE ──────────────────────────────────────────────────────────

function loadBookListPlace() {
  const ctx = { Object, Array, String, Number, Boolean, RegExp, console, Error,
    chUnit: (id) => (id === "cant" ? "" : id === "ps" || id === "lps" ? "편" : "장") };
  vm.createContext(ctx);
  vm.runInContext(extractBlock("BOOK_LIST_PLACE"), ctx, { filename: "views-book-list-place.js" });
  return ctx.bookListPlace;
}

test("bookListPlace: a row names the chapter its link opens, only when that is not chapter 1 (ADR-099 §5)", () => {
  const place = loadBookListPlace();
  assert.equal(place({ id: "gen" }, "/gen/1"), null);
  assert.equal(place({ id: "gen" }, "/gen/1?at=5"), null);        // stopped in chapter 1: still chapter 1
  assert.equal(place({ id: "gen" }, "/gen/1?resume=1"), null);
  assert.equal(place({ id: "gen" }, "/gen/12"), "12장");
  assert.equal(place({ id: "gen" }, "/gen/12?at=7"), "12장");
  assert.equal(place({ id: "ps" }, "/ps/23"), "23편");
  assert.equal(place({ id: "lps" }, "/lps/23?resume=1"), "23편");
  assert.equal(place({ id: "sir" }, "/sir/prologue?resume=1"), "머리말");
  assert.equal(place({ id: "gen" }, "/gen"), null);
  assert.equal(place({ id: "gen" }, "/gen/x"), null);
});

// ── BOOK_GAUGE ───────────────────────────────────────────────────────────────

function loadBookGauge() {
  const ctx = { Object, Array, String, Number, console,
    chUnit: (id) => (id === "cant" ? "" : id === "ps" || id === "lps" ? "편" : "장") };
  vm.createContext(ctx);
  vm.runInContext(`${extractBlock("BOOK_GAUGE")}\nthis.fns = { bookGaugeImage, bookRateText };`, ctx, { filename: "views-book-gauge.js" });
  return ctx.fns;
}

/** The ink a soft gauge image lays on the line, in percent of the line: the area under its alpha over 0-100%. */
function gaugeInk(soft) {
  const stops = [];
  for (const m of soft.matchAll(/(transparent|var\(--book-gauge-read\)) (-?[\d.]+)%(?: (-?[\d.]+)%)?/g)) {
    const alpha = m[1] === "transparent" ? 0 : 1;
    stops.push([Number(m[2]), alpha]);
    if (m[3] !== undefined) stops.push([Number(m[3]), alpha]);
  }
  const at = (x) => {   // CSS: before the first stop and after the last, the colour holds
    if (x <= stops[0][0]) return stops[0][1];
    for (let i = 1; i < stops.length; i++) {
      const [x0, a0] = stops[i - 1], [x1, a1] = stops[i];
      if (x <= x1) return x1 === x0 ? a1 : a0 + ((a1 - a0) * (x - x0)) / (x1 - x0);
    }
    return stops[stops.length - 1][1];
  };
  let sum = 0;
  const steps = 200000;
  for (let i = 0; i < steps; i++) sum += at(((i + 0.5) / steps) * 100);
  return (sum / steps) * 100;
}

test("bookGaugeImage: 읽은 장만 짙고 구간 사이는 비며, 끝은 경계를 가운데에 둔 풀림이라 먹의 양이 읽은 몫과 같다 (ADR-099 §5, #1195)", () => {
  const { bookGaugeImage } = loadBookGauge();
  const R = "var(--book-gauge-read)";
  // 1장부터 읽은 책: 줄의 왼쪽 끝은 풀리지 않고, 오른쪽 끝은 짙기의 절반이 구간의 끝인 3%에 걸쳐 풀린다
  assert.deepEqual({ ...bookGaugeImage([true, true, false, false], 3) }, {
    soft: `linear-gradient(to right, ${R} 0% 48.5%, transparent 51.5%)`,
    hard: `linear-gradient(to right, transparent 0%, ${R} 0% 50%, transparent 50%)`,
  });
  // 가운데의 구간: 양 끝이 경계의 안팎으로 1.5%씩
  assert.equal(bookGaugeImage([false, true, false, false], 3).soft,
    `linear-gradient(to right, transparent 23.5%, ${R} 26.5% 48.5%, transparent 51.5%)`);
  // 구간 사이는 잇지 않고 바탕 선이다(사용자 결정 2026-12-27). 마지막 장까지 읽은 구간은 오른쪽 끝에서 풀리지 않는다
  assert.equal(bookGaugeImage([true, false, true, true], 3).soft,
    `linear-gradient(to right, ${R} 0% 23.5%, transparent 26.5%, transparent 48.5%, ${R} 51.5% 100%)`);
  // 풀림의 한쪽은 구간 너비의 절반을 넘지 않는다(시편 76편만: 0.67% 구간이 바깥으로 0.33%씩만 번진다)
  assert.equal(bookGaugeImage(Array.from({ length: 150 }, (_, i) => i === 75), 3).soft,
    `linear-gradient(to right, transparent 49.6667%, ${R} 50.3333% 50.3333%, transparent 51%)`);
  // 앞뒤 구간까지 거리의 절반도 넘지 않아 두 풀림이 겹치지 않는다(1편씩 건너 읽은 시편: 틈 0.67%의 가운데에서 둘 다 투명)
  assert.match(bookGaugeImage(Array.from({ length: 150 }, (_, i) => i === 2 || i === 4), 3).soft,
    /transparent 2\.3333%, transparent 2\.3333%/);
  // 다 읽은 책과 한 장짜리 책(오바디야), 읽은 장이 없는 책
  assert.equal(bookGaugeImage([true]).soft, `linear-gradient(to right, ${R} 0% 100%)`);
  assert.deepEqual({ ...bookGaugeImage([false, false]) }, { soft: "none", hard: "none" });
  // 다리가 없다: 중간 짙기(color-mix)가 없고, 띄엄띄엄 읽은 사무엘상(세 장마다 한 장)도 구간 사이가 투명하다
  const sam = bookGaugeImage(Array.from({ length: 31 }, (_, i) => i % 3 === 0)).soft;
  assert.doesNotMatch(sam, /color-mix/);
  assert.equal((sam.match(/transparent -?[\d.]+%/g) ?? []).length, 2 * 10);   // 구간 열하나, 그 사이 열 곳의 양쪽
  // 먹의 양은 읽은 장의 몫과 같다: 띄엄띄엄 14편을 읽은 시편(9%), 떨어진 두 장, 첫 장, 1편씩 건너 읽은 시편
  const read = (n, list) => Array.from({ length: n }, (_, i) => list.includes(i + 1));
  const cases = [read(150, [4, 15, 22, 30, 41, 50, 58, 67, 77, 88, 96, 108, 119, 131]), read(13, [3, 9]), read(8, [1]),
    Array.from({ length: 150 }, (_, i) => i % 2 === 0), read(31, [2, 3, 4, 20, 31])];
  for (const flags of cases) {
    const share = (flags.filter(Boolean).length / flags.length) * 100;
    assert.ok(Math.abs(gaugeInk(bookGaugeImage(flags).soft) - share) < 0.01, `${share}`);
  }
  // 정지점은 구간 수만큼이다(시편 150칸이어도). 기본 풀림은 BOOK_GAUGE_FADE(3%)
  const alt = bookGaugeImage(Array.from({ length: 150 }, (_, i) => i % 2 === 0)).soft;
  assert.equal((alt.match(/var\(--book-gauge-read\) [\d.]+% [\d.]+%/g) ?? []).length, 75);
});

test("bookRateText: 보이는 독서율과 화면 읽기 프로그램이 읽는 장 수, 시편은 편 (ADR-099 §5)", () => {
  const { bookRateText } = loadBookGauge();
  assert.deepEqual({ ...bookRateText({ id: "gen" }, { read: 12, total: 50, rate: 24 }) },
    { shown: "24%", spoken: "50장 가운데 12장 읽음" });
  assert.deepEqual({ ...bookRateText({ id: "ps" }, { read: 3, total: 150, rate: 2 }) },
    { shown: "2%", spoken: "150편 가운데 3편 읽음" });
});

// ── Richer DOM stub for POPOVER + COMPACT_HEADER ─────────────────────────────
// The popover/compact-header functions need a richer surface than the basic
// makeDom() above: addEventListener, hidden, classList, focus(), contains(),
// querySelector. Kept separate from makeDom() so the simpler TITLE/BREADCRUMB
// tests keep their lighter stub.

function makeRichDom() {
  let activeElement = null;
  const docListeners = new Map();
  let documentTitle = "";

  class RichElement {
    constructor(tag) {
      this.nodeType = 1;
      this.tagName = String(tag).toUpperCase();
      this.children = [];
      this.attributes = {};
      this._textOverride = null;
      this._listeners = new Map();
      this._classNames = new Set();
      this._hidden = false;
      this.parentNode = null;
    }
    appendChild(c) {
      if (c?.parentNode) c.parentNode.removeChild(c);
      this.children.push(c);
      if (c) c.parentNode = this;
      return c;
    }
    append(...cs) { for (const c of cs) this.appendChild(c); }
    prepend(c) {
      if (c?.parentNode) c.parentNode.removeChild(c);
      this.children.unshift(c);
      if (c) c.parentNode = this;
    }
    remove() { this.parentNode?.removeChild(this); }
    get nextElementSibling() {
      const sibs = this.parentNode?.children ?? [];
      return sibs.slice(sibs.indexOf(this) + 1).find((c) => c?.tagName) ?? null;
    }
    get previousElementSibling() {
      const sibs = this.parentNode?.children ?? [];
      return sibs.slice(0, sibs.indexOf(this)).reverse().find((c) => c?.tagName) ?? null;
    }
    before(c) {
      const p = this.parentNode;
      if (!p) return;
      if (c.parentNode) c.parentNode.removeChild(c);
      p.children.splice(p.children.indexOf(this), 0, c);
      c.parentNode = p;
    }
    after(c) {
      const p = this.parentNode;
      if (!p) return;
      if (c.parentNode) c.parentNode.removeChild(c);
      p.children.splice(p.children.indexOf(this) + 1, 0, c);
      c.parentNode = p;
    }
    /** `data-*` attributes as `dataset` (camelCase keys), as the DOM does. */
    get dataset() {
      const self = this;
      const attr = (k) => `data-${String(k).replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`;
      return new Proxy({}, {
        get: (_t, k) => self.getAttribute(attr(k)) ?? undefined,
        set: (_t, k, v) => { self.setAttribute(attr(k), v); return true; },
      });
    }
    getBoundingClientRect() { return { top: 0, bottom: 0, left: 0, right: 0, width: 0, height: 0 }; }
    get offsetHeight() { return 0; }
    get clientHeight() { return 0; }
    insertBefore(c, ref) {
      const idx = ref ? this.children.indexOf(ref) : -1;
      if (idx >= 0) this.children.splice(idx, 0, c);
      else this.children.push(c);
      if (c) c.parentNode = this;
      return c;
    }
    removeChild(c) {
      const idx = this.children.indexOf(c);
      if (idx >= 0) this.children.splice(idx, 1);
      if (c) c.parentNode = null;
      return c;
    }
    setAttribute(k, v) { this.attributes[k] = String(v); }
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(this.attributes, k) ? this.attributes[k] : null;
    }
    removeAttribute(k) { delete this.attributes[k]; }
    set className(v) {
      const s = String(v);
      this.attributes.class = s;
      this._classNames = new Set(s.split(/\s+/).filter(Boolean));
    }
    get className() { return this.attributes.class || ""; }
    set textContent(v) {
      this.children = [];
      this._textOverride = String(v);
    }
    get textContent() {
      if (this._textOverride !== null) return this._textOverride;
      return this.children.map((c) => c?.textContent ?? c?.data ?? "").join("");
    }
    set hidden(v) { this._hidden = !!v; }
    get hidden() { return this._hidden; }
    get classList() {
      const set = this._classNames;
      const self = this;
      return {
        add: (c) => { set.add(c); self.attributes.class = [...set].join(" "); },
        remove: (c) => { set.delete(c); self.attributes.class = [...set].join(" "); },
        contains: (c) => set.has(c),
      };
    }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(fn);
    }
    removeEventListener(type, fn) {
      const arr = this._listeners.get(type);
      if (!arr) return;
      const i = arr.indexOf(fn);
      if (i >= 0) arr.splice(i, 1);
    }
    /** Test-only dispatch */
    _dispatch(type, evt) {
      const arr = this._listeners.get(type);
      if (!arr) return;
      for (const fn of [...arr]) fn(evt);
    }
    focus() { activeElement = this; }
    contains(node) {
      let n = node;
      while (n) {
        if (n === this) return true;
        n = n.parentNode;
      }
      return false;
    }
    // A small selector engine: comma lists of compounds (tag, .class, [attr], [attr="v"]), each optionally after
    // `:scope > ` (direct children only).
    _matches(compound) {
      const m = compound.match(/^([a-z]*)((?:\.[\w-]+)*)((?:\[[^\]]+\])*)$/i);
      if (!m) return false;
      if (m[1] && this.tagName !== m[1].toUpperCase()) return false;
      for (const c of m[2].split(".").filter(Boolean)) if (!this._classNames?.has(c)) return false;
      for (const a of m[3].match(/\[[^\]]+\]/g) ?? []) {
        const [, k, v] = a.match(/^\[([\w-]+)(?:="([^"]*)")?\]$/) ?? [];
        if (!k || !Object.prototype.hasOwnProperty.call(this.attributes, k)) return false;
        if (v !== undefined && this.attributes[k] !== v) return false;
      }
      return true;
    }
    closest(selector) {
      const parts = String(selector).split(",").map((x) => x.trim());
      let n = this;
      while (n) {
        if (n._matches && parts.some((p) => n._matches(p))) return n;
        n = n.parentNode;
      }
      return null;
    }
    querySelectorAll(selector) {
      const parts = String(selector).split(",").map((x) => x.trim());
      const out = [];
      const walk = (node, depth) => {
        if (!node || !node.children) return;
        for (const c of node.children) {
          if (c?.tagName) {
            const hit = parts.some((p) => (p.startsWith(":scope > ") ? depth === 0 && c._matches(p.slice(9)) : c._matches(p)));
            if (hit) out.push(c);
            walk(c, depth + 1);
          }
        }
      };
      walk(this, 0);
      return out;
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }
  }

  const document = {
    createElement: (tag) => new RichElement(tag),
    createTextNode: (text) => ({ nodeType: 3, data: String(text), textContent: String(text), parentNode: null }),
    addEventListener: (type, fn) => {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener: (type, fn) => {
      docListeners.get(type)?.delete(fn);
    },
    _dispatch: (type, evt) => {
      const set = docListeners.get(type);
      if (set) for (const fn of [...set]) fn(evt);
    },
    get title() { return documentTitle; },
    set title(v) { documentTitle = v; },
  };

  return {
    document,
    RichElement,
    getActive: () => activeElement,
    setActive: (el) => { activeElement = el; },
  };
}

// ── POPOVER loader ───────────────────────────────────────────────────────────
// Provides shims for el / clearNode / trapFocus, helpers.js's naming rules (realNaming) + stubs for
// announce, divisionLabels/divisionOrder, buildHomeBtn /
// buildBookmarkHeaderBtn. Loads only the POPOVER block.

function loadPopover({ large = true, mobileNames = {}, books = null, bookOrder = "vulgate" } = {}) {
  const dom = makeRichDom();
  const $title = new dom.RichElement("h1");
  $title.setAttribute("id", "page-title");
  const announceCalls = [];
  const trapFocusCalls = [];
  const trapFocusCleanups = [];
  const dropCalls = [];
  const listBtnCalls = [];
  const ribbonCalls = [];
  const mounted = [];
  // 판을 drop-panel.js `track`에 맡긴 것(상단 바의 크기를 따라가기, known-issues §98)을 기록한다
  /** @type {Array<{ panel: any, isOpen: () => boolean, replace: () => void }>} */
  const trackCalls = [];
  dom.document.getElementById = () => null;

  // Markers for `t instanceof Node` / `t instanceof Element` checks inside
  // the production code. Using Symbol.hasInstance lets cross-realm
  // RichElement instances pass these checks based on duck-typed shape.
  const NodeMarker = function () {};
  Object.defineProperty(NodeMarker, Symbol.hasInstance, {
    value: (o) => !!o && typeof o.nodeType === "number",
  });
  const ElementMarker = function () {};
  Object.defineProperty(ElementMarker, Symbol.hasInstance, {
    value: (o) => !!o && typeof o.tagName === "string",
  });

  const ctx = {
    Object, Array, String, Number, Boolean, JSON, console, Error,
    Node: NodeMarker, Element: ElementMarker, HTMLElement: ElementMarker,
    document: dom.document, $title, APP_NAME: "Via Media",
    announce: (msg) => { announceCalls.push(msg); },
    ...realNaming(),
    divisionLabels: () => ({
      old_testament: "구약",
      deuterocanon: "외경",
      new_testament: "신약",
    }),
    divisionOrder: () => ["old_testament", "deuterocanon", "new_testament"],
    effectiveDivision: (b) => b.division,
    // The ‹ › (ADR-099 §2): the real step function of audio-engine.js over the books the test gives
    getBooksCache: () => books,
    loadBookOrder: () => bookOrder,
    headerIcon: (d) => { const svg = new dom.RichElement("svg"); svg.setAttribute("d", d); return svg; },
    HEADER_ICON_PATHS: { stepPrev: "prev", stepNext: "next" },
    ICON_PATHS: { caretUp: "up" },
    trapFocus: (container) => {
      trapFocusCalls.push(container);
      const cleanup = () => { trapFocusCleanups.push(container); };
      return cleanup;
    },
    // 「성서 목록으로」 destination — the rule itself is the DIVISION block's (tested there); here only that the
    // home button takes it.
    bookListPath: (b) => `/list-for-${b.id}`,
    buildBookmarkHeaderBtn: (bookId, chapter) => {
      listBtnCalls.push([bookId, chapter]);
      return new dom.RichElement("button");
    },
    // 공유 단추(share.js, ADR-116 §5)는 자리만 본다. 제목과 주소는 share.test.js가 본다
    buildShareButton: (className) => { const b = new dom.RichElement("button"); b.className = className; return b; },
    chapterShareOf: () => ({ title: "", url: "" }),
    // The 글자 button (type-panel.js, ADR-101 §6) stands before the list button.
    buildTypeButton: () => {
      const b = new dom.RichElement("button");
      b.className = "title-type-btn";
      return b;
    },
    // The chapter screen's ribbon (ADR-096 §1): the calls are recorded.
    setRibbonChapter: (c) => { ribbonCalls.push(c); },
    // setTitleWithChapterPicker reads from this map to emit the mobile-shortened
    // span; tests don't care about the swap mechanics, so an empty map (the default) means
    // every book takes the plain-text branch.
    NT_MOBILE_NAME: mobileNames,
    // applyTitleCompactness measures rendered geometry; in this DOM stub
    // there's no real layout, so it's a no-op for popover tests.
    applyTitleCompactness: () => {},
    measureTitleCompactness: () => {},
    // The chapter popover drives the shared overlay controller (ADR-032); run
    // rAF synchronously so the controller's outside-click listener + initial
    // focus land within the synchronous _dispatch flow these tests use.
    requestAnimationFrame: (cb) => { cb(); return 0; },
    // 큰 화면은 제목 아래의 팝오버, 작은 화면은 상단 바 아래로 내려오는 판이다(ADR-062 §6)
    LARGE_LAYOUT_QUERY: "(large)",
    matchMedia: (q) => ({ matches: q === "(large)" ? large : false, addEventListener: () => {} }),
    innerHeight: 800,
    addEventListener: () => {},
    // drop-panel.js — the panel goes right after the top bar, outside $title; the calls are recorded
    appDropPanel: {
      mount: (panel) => { dropCalls.push(["mount"]); mounted.push(panel); },
      place: () => { dropCalls.push(["place"]); },
      clearPlace: () => {},
      push: (panel) => { dropCalls.push(["push", panel]); },
      settle: () => { dropCalls.push(["settle"]); },
      track: (panel, isOpen, replace) => { trackCalls.push({ panel, isOpen, replace }); },
      foldUp: (_panel, cls, finalizeHide) => { dropCalls.push(["foldUp", cls]); finalizeHide(); return () => {}; },
    },
  };
  vm.createContext(ctx);
  // Load the REAL overlay controller into this context so the popover tests
  // exercise the production open/close lifecycle. trapFocus is the recording
  // stub above (so existing call-count assertions still hold); setInert is a
  // no-op (the chapter popover passes no inertSelectors).
  ctx.window = ctx;
  ctx.appHelpers = { setInert: () => {}, trapFocus: ctx.trapFocus };
  vm.runInContext(OVERLAY_SOURCE, ctx, { filename: "overlay.js" });
  ctx.createOverlay = ctx.appOverlay.createOverlay;
  vm.runInContext(extractBlock("CHAPTER_STEP", AUDIO_ENGINE_SOURCE), ctx, { filename: "audio-engine.js" });
  vm.runInContext(EL_SHIM + extractBlock("POPOVER"), ctx, {
    filename: "views-popover.js",
  });
  return {
    ctx, dom, $title,
    announceCalls, trapFocusCalls, trapFocusCleanups, dropCalls, trackCalls, listBtnCalls, ribbonCalls,
    setTitleWithChapterPicker: ctx.setTitleWithChapterPicker,
    /** The one chapter picker panel (mounted once, after the top bar). */
    panel: () => mounted[0],
    /** Opens the picker from the title button and returns the panel. */
    open: () => { $title.querySelector(".title-picker-btn")._dispatch("click", {}); return mounted[0]; },
    /** The title button, the ‹ › and the bookmark list button. */
    btn: () => $title.querySelector(".title-picker-btn"),
    step: (dir) => $title.querySelector(`.title-step[data-dir="${dir}"]`),
    chips: () => $title.querySelector(".title-pick-chips"),
    listBtn: () => $title.children[$title.children.length - 1],
  };
}

test("setTitleWithChapterPicker: appends picker btn + 글자 btn + share btn + bookmark btn — no home button (ADR-043 §3, ADR-101 §6, ADR-116 §5)", () => {
  const h = loadPopover();
  const book = { id: "gen", name_ko: "창세기", chapter_count: 50, has_prologue: false, division: "old_testament" };
  h.setTitleWithChapterPicker(book, 3);
  // The large layout: ‹, the title button, the two buttons of the open picker, ›, the 글자 button, the share button, the bookmark list button — the way up to
  // the book list is the 성서 tab, not a title button (ADR-099 §1)
  assert.deepEqual(h.$title.children.map((c) => c.className), ["title-step", "title-picker-btn", "title-pick-chips", "title-step", "title-type-btn", "title-share-btn", ""]);
  assert.equal(h.btn().tagName, "BUTTON"); // picker btn
  assert.equal(h.listBtn().tagName, "BUTTON"); // bookmark list btn
  // The list button knows the chapter (its menu's 「절 선택」), and the ribbon stands for it (ADR-096 §1, §5)
  assert.deepEqual(h.listBtnCalls, [["gen", 3]]);
  assert.deepEqual(JSON.parse(JSON.stringify(h.ribbonCalls)), [{ bookId: "gen", chapter: 3 }]);
});

test("setTitleWithChapterPicker: 장 고르기 판은 제목 칸 밖(상단 바 뒤)에 한 번만 만든다(ADR-062 §6)", () => {
  const h = loadPopover();
  const book = { id: "gen", name_ko: "창세기", chapter_count: 50, has_prologue: false, division: "old_testament" };
  h.setTitleWithChapterPicker(book, 3);
  h.setTitleWithChapterPicker(book, 4);
  assert.equal(h.dropCalls.filter(([c]) => c === "mount").length, 1);
  assert.equal(h.panel().className, "chapter-popover drop-panel");
  assert.equal(h.panel().hidden, true);
  // 다시 그린 제목의 장으로 채운다
  const grid = h.open().children.at(-1);
  assert.equal(grid.children[3].className, "popover-item current");
});

test("setTitleWithChapterPicker: psalms uses '편' unit", () => {
  const h = loadPopover();
  const book = { id: "ps", name_ko: "시편", chapter_count: 150, has_prologue: false, division: "old_testament" };
  h.setTitleWithChapterPicker(book, 23);
  const btn = h.btn();
  assert.equal(btn.textContent, "시편 23편");
  assert.equal(h.dom.document.title, "시편 23편 — Via Media");
});

test("setTitleWithChapterPicker: non-psalms uses '장' unit", () => {
  const h = loadPopover();
  const book = { id: "gen", name_ko: "창세기", chapter_count: 50, has_prologue: false, division: "old_testament" };
  h.setTitleWithChapterPicker(book, 1);
  const btn = h.btn();
  assert.equal(btn.textContent, "창세기 1장");
});

test("setTitleWithChapterPicker: 단추의 이름은 보이는 제목으로 시작하고 「장 선택」으로 끝난다(WCAG 2.5.3)", () => {
  const h = loadPopover();
  const book = { id: "gen", name_ko: "창세기", chapter_count: 50, has_prologue: false, division: "old_testament" };
  h.setTitleWithChapterPicker(book, 1);
  assert.equal(h.btn().getAttribute("aria-label"), "창세기 1장, 장 선택");
  // 신약의 줄인 이름(「마태오 3장」)은 휴대폰에서만 보인다. 이름은 성서 목록의 책 링크처럼 정식 이름이다
  const nt = loadPopover({ mobileNames: { matt: "마태오" } });
  nt.setTitleWithChapterPicker({ id: "matt", name_ko: "마태오의 복음서", chapter_count: 28, has_prologue: false, division: "new_testament" }, 3);
  assert.equal(nt.btn().getAttribute("aria-label"), "마태오의 복음서 3장, 장 선택");
});

test("setTitleWithChapterPicker: 송가는 송가 이름이고, 고르기 목록은 숫자 대신 이름이다(ADR-047 §2, §3)", () => {
  const h = loadPopover();
  const titles = { 1: "모세송가", 2: "하느님 찬미송가", 3: "창조송가" };
  const book = { id: "cant", name_ko: "성무일과 송가", chapter_count: 3, has_prologue: false, division: "liturgical", titles };
  h.setTitleWithChapterPicker(book, 2);
  const btn = h.btn();
  assert.equal(btn.textContent, "하느님 찬미송가");
  assert.equal(btn.getAttribute("aria-label"), "하느님 찬미송가, 송가 선택");
  assert.equal(h.dom.document.title, "하느님 찬미송가 — Via Media");
  const popover = h.open();
  assert.equal(popover.getAttribute("aria-label"), "송가 선택");
  const grid = popover.children.at(-1);
  assert.equal(grid.className, "popover-grid popover-names");
  assert.deepEqual(grid.children.map((a) => a.textContent), ["모세송가", "하느님 찬미송가", "창조송가"]);
  assert.deepEqual(grid.children.map((a) => a.getAttribute("href")), ["/cant/1", "/cant/2", "/cant/3"]);
  assert.equal(grid.children[1].className, "popover-item current");
});

test("setTitleWithChapterPicker: 1번에만 이름이 없어도 이름 칸이고, 그 번호는 숫자다", () => {
  const h = loadPopover();
  const book = {
    id: "cant", name_ko: "성무일과 송가", chapter_count: 3, has_prologue: false, division: "liturgical",
    titles: { 2: "하느님 찬미송가", 3: "창조송가" },
  };
  h.setTitleWithChapterPicker(book, 3);
  const grid = h.open().children.at(-1);
  assert.equal(grid.className, "popover-grid popover-names");
  assert.deepEqual(grid.children.map((a) => a.textContent), ["1", "하느님 찬미송가", "창조송가"]);
});

test("setTitleWithChapterPicker: 송가 이름이 없으면 번호만 보이고 「장」은 붙이지 않는다", () => {
  const h = loadPopover();
  const book = { id: "cant", name_ko: "성무일과 송가", chapter_count: 3, has_prologue: false, division: "liturgical" };
  h.setTitleWithChapterPicker(book, 2);
  assert.equal(h.btn().textContent, "성무일과 송가 2");
  const grid = h.open().children.at(-1);
  assert.equal(grid.className, "popover-grid");
  assert.equal(grid.children[1].textContent, "2");
});

test("setTitleWithChapterPicker: 제목 글자는 단추 안에 감싸 둔다 — 휴대폰에서 말줄임표로 자를 때 꺾쇠를 남기려는 것", () => {
  const h = loadPopover();
  const book = { id: "2macc", name_ko: "마카베오하", chapter_count: 15, has_prologue: false, division: "deuterocanon" };
  h.setTitleWithChapterPicker(book, 15);
  const btn = h.btn();
  assert.equal(btn.children.length, 1);
  assert.equal(btn.children[0].className, "title-picker-label");
  assert.equal(btn.children[0].textContent, "마카베오하 15장");
});

test("setTitleWithChapterPicker: popover grid has chapter_count items", () => {
  const h = loadPopover();
  const book = { id: "gen", name_ko: "창세기", chapter_count: 5, has_prologue: false, division: "old_testament" };
  h.setTitleWithChapterPicker(book, 2);
  const grid = h.open().children.at(-1);
  assert.equal(grid.children.length, 5);
  // Each is an <a>
  for (let i = 0; i < 5; i++) {
    assert.equal(grid.children[i].tagName, "A");
    assert.equal(grid.children[i].getAttribute("href"), `/gen/${i + 1}`);
  }
});

test("setTitleWithChapterPicker: marks current chapter with 'current' class", () => {
  const h = loadPopover();
  const book = { id: "gen", name_ko: "창세기", chapter_count: 3, has_prologue: false, division: "old_testament" };
  h.setTitleWithChapterPicker(book, 2);
  const grid = h.open().children.at(-1);
  assert.equal(grid.children[0].className, "popover-item");
  assert.equal(grid.children[1].className, "popover-item current");
  assert.equal(grid.children[2].className, "popover-item");
});

test("setTitleWithChapterPicker: prepends '머리말' link when has_prologue", () => {
  const h = loadPopover();
  const book = { id: "sir", name_ko: "집회서", chapter_count: 51, has_prologue: true, division: "deuterocanon" };
  h.setTitleWithChapterPicker(book, 1);
  const grid = h.open().children.at(-1);
  // prologue link first, then 51 chapter links = 52 total
  assert.equal(grid.children.length, 52);
  assert.equal(grid.children[0].textContent, "머리말");
  assert.equal(grid.children[0].getAttribute("href"), "/sir/prologue");
  assert.equal(grid.children[0].className, "popover-item popover-prologue");
  assert.equal(grid.children[1].getAttribute("href"), "/sir/1");
});

test("setTitleWithChapterPicker: 머리말 화면의 제목도 장 고르기를 열고, 판에서는 머리말 칸이 지금 칸이다(사용자 결정 2026-12-07)", () => {
  const h = loadPopover();
  const book = { id: "sir", name_ko: "집회서", chapter_count: 51, has_prologue: true, division: "deuterocanon" };
  h.setTitleWithChapterPicker(book, 0);
  // 글자 단추와 북마크 목록 단추는 있지만 리본은 없다. 북마크는 장과 절을 담아 머리말을 저장할 수 없다(ADR-096 §1, §5)
  assert.equal(h.$title.children.length, 7);
  assert.deepEqual(h.listBtnCalls, [[null, null]]);
  assert.deepEqual(h.ribbonCalls, [null]);
  const btn = h.btn();
  assert.equal(btn.textContent, "집회서 머리말");
  assert.equal(btn.getAttribute("aria-label"), "집회서 머리말, 장 선택");
  assert.equal(h.dom.document.title, "집회서 머리말 — Via Media");
  const grid = h.open().children.at(-1);
  assert.equal(grid.children[0].className, "popover-item popover-prologue current");
  assert.equal(grid.children[0].getAttribute("aria-current"), "true");
  assert.equal(grid.children[1].className, "popover-item");
  assert.equal(grid.children[1].getAttribute("aria-current"), null);
});

for (const large of [false, true]) test(`setTitleWithChapterPicker: btn click opens the panel, a region that traps no focus, ${large ? "큰 화면" : "휴대폰"}(ADR-099 §3)`, () => {
  const h = loadPopover({ large });
  const book = { id: "gen", name_ko: "창세기", chapter_count: 5, has_prologue: false, division: "old_testament" };
  h.setTitleWithChapterPicker(book, 1);
  const btn = h.btn();
  btn._dispatch("click", {});
  const popover = h.panel();
  assert.equal(popover.hidden, false);
  assert.equal(btn.getAttribute("aria-expanded"), "true");
  assert.equal(h.trapFocusCalls.length, 0);
  assert.equal(popover.getAttribute("role"), "region");
  // 휴대폰의 패널은 본문을 밀어 내고, 큰 화면의 팝오버는 밀지 않는다(이슈 #1142)
  assert.deepEqual(h.dropCalls.find(([c]) => c === "push"), large ? undefined : ["push", popover]);
});

test("setTitleWithChapterPicker: opening focuses + marks the current chapter", () => {
  const h = loadPopover();
  const book = { id: "ps", name_ko: "시편", chapter_count: 150, has_prologue: false, division: "old_testament" };
  h.setTitleWithChapterPicker(book, 100);
  const btn = h.btn();
  btn._dispatch("click", {});
  const active = h.dom.getActive();
  assert.equal(active.className, "popover-item current");
  assert.equal(active.textContent, "100");
  assert.equal(active.getAttribute("aria-current"), "true");
});

test("setTitleWithChapterPicker: clicking a grid <a> closes popover", () => {
  const h = loadPopover();
  const book = { id: "gen", name_ko: "창세기", chapter_count: 3, has_prologue: false, division: "old_testament" };
  h.setTitleWithChapterPicker(book, 1);
  const btn = h.btn();
  btn._dispatch("click", {});
  const popover = h.panel();
  const link = popover.children.at(-1).children[1]; // chapter 2
  popover._dispatch("click", { target: link });
  assert.equal(popover.hidden, true);
});

test("setTitleWithChapterPicker: 휴대폰의 판은 본문을 밀어 내고, 바깥을 눌러도 닫지 않으며 제목을 다시 누르면 접힌다(ADR-099 §3)", () => {
  const h = loadPopover({ large: false });
  const book = { id: "gen", name_ko: "창세기", chapter_count: 5, has_prologue: false, division: "old_testament" };
  h.setTitleWithChapterPicker(book, 1);
  const btn = h.btn();
  const panel = h.open();
  assert.deepEqual(h.dropCalls.find(([c]) => c === "push"), ["push", panel]);
  // 바깥(밀려난 본문)을 눌러도 닫지 않는다
  const verse = new h.dom.RichElement("span");
  for (const type of ["pointerdown", "pointerup", "click"]) h.dom.document._dispatch(type, { target: verse, composedPath: () => [verse] });
  assert.equal(panel.hidden, false);
  // 제목을 다시 누르면 접혀 올라간다
  btn._dispatch("click", {});
  assert.equal(panel.hidden, true);
  assert.equal(btn.getAttribute("aria-expanded"), "false");
  assert.deepEqual(h.dropCalls.find(([c]) => c === "foldUp"), ["foldUp", "drop-closing"]);
});

test("setTitleWithChapterPicker: 큰 화면의 팝오버는 밀지 않고, 바깥을 누르면 닫히며, 장을 고르면 움직임 없이 닫힌다(이슈 #1142)", () => {
  const h = loadPopover({ large: true });
  const book = { id: "gen", name_ko: "창세기", chapter_count: 5, has_prologue: false, division: "old_testament" };
  h.setTitleWithChapterPicker(book, 1);
  const btn = h.btn();
  const panel = h.open();
  assert.equal(h.dropCalls.find(([c]) => c === "push"), undefined);
  // 머리: 두 단추와 오른쪽 끝의 「닫기」(사용자 결정 2026-12-24)
  const head = panel.children[0];
  assert.equal(head.className, "picker-head");
  assert.deepEqual(head.children.map((c) => c.getAttribute("data-pick")), ["book", "chapter", null]);
  assert.equal(head.children[1].textContent, "1장");
  assert.equal(head.children[2].textContent, "닫기");
  head.children[2]._dispatch("click", {});
  assert.equal(panel.hidden, true);
  h.open();
  // 바깥(본문)을 눌렀다 떼면 닫히고, 포커스는 누른 곳에 둔다
  const verse = new h.dom.RichElement("span");
  h.dom.document._dispatch("pointerdown", { target: verse, composedPath: () => [verse] });
  h.dom.document._dispatch("pointerup", { target: verse, composedPath: () => [verse] });
  assert.equal(panel.hidden, true);
  assert.equal(btn.getAttribute("aria-expanded"), "false");
  assert.deepEqual(h.dropCalls.find(([c]) => c === "foldUp"), ["foldUp", "drop-closing"]);
  // 다시 열어 장을 누르면 접히는 움직임 없이 바로 닫힌다. 장의 칸은 제목 단추와 같은 포커스 자리다
  const folds = () => h.dropCalls.filter(([c]) => c === "foldUp").length;
  const before = folds();
  h.open();
  const link = panel.children.at(-1).children[2];
  assert.equal(link.getAttribute("data-focus-key"), "picker");
  panel._dispatch("click", { target: link });
  assert.equal(panel.hidden, true);
  assert.equal(folds(), before);
});

test("setTitleWithChapterPicker: 판을 drop-panel.js `track`에 맡겨, 열린 채 상단 바의 크기만 바뀌면 자리를 다시 잡게 한다(known-issues §98)", () => {
  const h = loadPopover({ large: false });
  const book = { id: "gen", name_ko: "창세기", chapter_count: 5, has_prologue: false, division: "old_testament" };
  h.setTitleWithChapterPicker(book, 1);
  assert.equal(h.trackCalls.length, 1);
  const [t] = h.trackCalls;
  assert.equal(t.panel, h.panel());
  // 판이 열렸는지는 track 이 묻는다(닫힌 판은 다시 잡지 않는다, drop-panel.test.js)
  assert.equal(t.isOpen(), false);
  h.open();
  assert.equal(t.isOpen(), true);
  const places = () => h.dropCalls.filter(([c]) => c === "place").length;
  const before = places();
  t.replace();
  assert.equal(places(), before + 1);
  // 같은 장을 다시 그려도 판은 하나라 다시 맡기지 않는다
  h.setTitleWithChapterPicker(book, 2);
  assert.equal(h.trackCalls.length, 1);
});

test("setTitleWithChapterPicker: 열린 채 같은 장을 다시 그리면 새 제목 단추도 열린 상태다", () => {
  const h = loadPopover({ large: false });
  const book = { id: "gen", name_ko: "창세기", chapter_count: 5, has_prologue: false, division: "old_testament" };
  h.setTitleWithChapterPicker(book, 1);
  h.open();
  h.setTitleWithChapterPicker(book, 1);
  assert.equal(h.btn().getAttribute("aria-expanded"), "true");
});

// ── 장 고르기의 책과 장, 이전 장과 다음 장(ADR-099) ─────────────────────────────

const STEP_BOOKS = [
  { id: "gen", name_ko: "창세기", short_name_ko: "창세", chapter_count: 50, has_prologue: false, division: "old_testament" },
  { id: "tob", name_ko: "토비트", short_name_ko: "토비", chapter_count: 14, has_prologue: false, division: "deuterocanon" },
  { id: "wis", name_ko: "지혜서", short_name_ko: "지혜", chapter_count: 19, has_prologue: false, division: "deuterocanon" },
  { id: "sir", name_ko: "집회서", short_name_ko: "집회", chapter_count: 51, has_prologue: true, division: "deuterocanon" },
  { id: "mal", name_ko: "말라기", short_name_ko: "말라", chapter_count: 3, has_prologue: false, division: "old_testament" },
  { id: "matt", name_ko: "마태오의 복음서", short_name_ko: "마태", chapter_count: 28, has_prologue: false, division: "new_testament" },
  { id: "rev", name_ko: "요한의 묵시록", short_name_ko: "묵시", chapter_count: 22, has_prologue: false, division: "new_testament" },
  { id: "lps", name_ko: "전례시편", short_name_ko: "전례시편", chapter_count: 150, has_prologue: false, division: "liturgical" },
  { id: "cant", name_ko: "성무일과 송가", short_name_ko: "송가", chapter_count: 2, has_prologue: false, division: "liturgical",
    titles: { 1: "모세송가", 2: "하느님 찬미송가" } },
];
const stepBook = (id) => STEP_BOOKS.find((b) => b.id === id);

test("‹ ›: 휴대폰은 장 이름 뒤, 큰 화면은 장 이름 앞뒤다(ADR-099 §1)", () => {
  const phone = loadPopover({ large: false, books: STEP_BOOKS });
  phone.setTitleWithChapterPicker(stepBook("gen"), 2);
  assert.deepEqual(phone.$title.children.map((c) => c.className), ["title-picker-btn", "title-pick-chips", "title-step", "title-step", "title-type-btn", "title-share-btn", ""]);
  assert.equal(phone.step("prev").getAttribute("href"), "/gen/1");
  assert.equal(phone.step("next").getAttribute("href"), "/gen/3");
  assert.equal(phone.step("next").getAttribute("aria-label"), "다음 장, 창세기 3장");
  const large = loadPopover({ large: true, books: STEP_BOOKS });
  large.setTitleWithChapterPicker(stepBook("gen"), 2);
  assert.equal(large.$title.children[0].getAttribute("data-dir"), "prev");
  assert.equal(large.$title.children[3].getAttribute("data-dir"), "next");
});

test("‹ ›: 책의 끝에서는 앞뒤 책으로 넘어가고, 차례는 설정 「외경」을 따른다(ADR-099 §2)", () => {
  const vulgate = loadPopover({ books: STEP_BOOKS, bookOrder: "vulgate" });
  vulgate.setTitleWithChapterPicker(stepBook("gen"), 50);
  assert.equal(vulgate.step("next").getAttribute("href"), "/tob/1");
  assert.equal(vulgate.step("next").getAttribute("aria-label"), "다음 장, 토비트 1장");
  const canonical = loadPopover({ books: STEP_BOOKS, bookOrder: "canonical" });
  canonical.setTitleWithChapterPicker(stepBook("gen"), 50);
  assert.equal(canonical.step("next").getAttribute("href"), "/mal/1");
  canonical.setTitleWithChapterPicker(stepBook("matt"), 1);
  // 따로 보이기: 구약, 외경, 신약이라 마태오 1장의 이전은 외경의 끝이다
  assert.equal(canonical.step("prev").getAttribute("href"), "/sir/51");
});

test("‹ ›: 집회서 머리말은 지혜서와 1장 사이다(ADR-099 §2)", () => {
  const h = loadPopover({ books: STEP_BOOKS });
  h.setTitleWithChapterPicker(stepBook("wis"), 19);
  assert.equal(h.step("next").getAttribute("href"), "/sir/prologue");
  assert.equal(h.step("next").getAttribute("aria-label"), "다음 장, 집회서 머리말");
  h.setTitleWithChapterPicker(stepBook("sir"), 0);
  assert.equal(h.step("prev").getAttribute("href"), "/wis/19");
  assert.equal(h.step("next").getAttribute("href"), "/sir/1");
});

test("‹ ›: 성서 뒤에 전례시편과 송가가 이어지고, 줄의 처음과 끝에는 단추 없이 자리만 둔다(ADR-099 §1, §2, #1113)", () => {
  const h = loadPopover({ books: STEP_BOOKS });
  h.setTitleWithChapterPicker(stepBook("gen"), 1);
  assert.equal(h.step("prev").tagName, "SPAN");
  assert.equal(h.step("prev").getAttribute("aria-hidden"), "true");
  h.setTitleWithChapterPicker(stepBook("rev"), 22);
  assert.equal(h.step("next").getAttribute("href"), "/lps/1");
  assert.equal(h.step("next").getAttribute("aria-label"), "다음 편, 전례시편 1편");
  h.setTitleWithChapterPicker(stepBook("lps"), 1);
  assert.equal(h.step("prev").getAttribute("href"), "/rev/22");
  assert.equal(h.step("prev").getAttribute("aria-label"), "이전 장, 요한의 묵시록 22장");
  h.setTitleWithChapterPicker(stepBook("lps"), 150);
  assert.equal(h.step("next").getAttribute("href"), "/cant/1");
  assert.equal(h.step("prev").getAttribute("href"), "/lps/149");
  assert.equal(h.step("prev").getAttribute("aria-label"), "이전 편, 전례시편 149편");
  h.setTitleWithChapterPicker(stepBook("cant"), 1);
  assert.equal(h.step("prev").getAttribute("href"), "/lps/150");
  assert.equal(h.step("next").getAttribute("aria-label"), "다음 송가, 하느님 찬미송가");
  const last = STEP_BOOKS.find((b) => b.id === "cant").chapter_count;
  h.setTitleWithChapterPicker(stepBook("cant"), last);
  assert.equal(h.step("next").tagName, "SPAN");
});

test("‹ ›: 책의 목록을 아직 받지 못했으면 자리만 둔다", () => {
  const h = loadPopover({ books: null });
  h.setTitleWithChapterPicker(stepBook("gen"), 2);
  assert.equal(h.step("prev").tagName, "SPAN");
  assert.equal(h.step("next").tagName, "SPAN");
});

test("장 고르기: 열린 동안 제목은 책과 장의 두 단추이고, 장 단추가 채워진다(ADR-099 §3)", () => {
  const h = loadPopover({ books: STEP_BOOKS });
  h.setTitleWithChapterPicker(stepBook("gen"), 12);
  h.open();
  const [bookChip, chapterChip, close] = h.chips().children;
  assert.equal(bookChip.textContent, "창세기");
  assert.equal(bookChip.getAttribute("aria-pressed"), "false");
  assert.equal(chapterChip.textContent, "12장");
  assert.equal(chapterChip.getAttribute("aria-pressed"), "true");
  assert.equal(close.getAttribute("aria-label"), "고르기 닫기");
  // 채워진 장 단추를 다시 누르면 닫힌다
  chapterChip._dispatch("click", {});
  assert.equal(h.panel().hidden, true);
});

test("장 고르기: 책 단추는 책의 격자를 보이고, 큰 화면은 탭 없이 묶음이다(ADR-099 §3, §5)", () => {
  const h = loadPopover({ large: true, books: STEP_BOOKS });
  h.setTitleWithChapterPicker(stepBook("gen"), 12);
  const panel = h.open();
  const [bookChip] = h.chips().children;
  bookChip._dispatch("click", {});
  assert.equal(bookChip.getAttribute("aria-pressed"), "true");
  assert.equal(panel.getAttribute("aria-label"), "책 선택");
  const groups = panel.querySelectorAll(".picker-group");
  assert.deepEqual(groups.map((g) => g.querySelector(".picker-group-name").textContent), ["구약", "외경", "신약", "성시"]);
  const gen = panel.querySelector(".picker-book.current");
  assert.equal(gen.getAttribute("data-book-id"), "gen");
  assert.equal(gen.textContent, "창세");
  // 「전례시편」처럼 넉 자 이상인 이름은 두 칸이다
  assert.ok(panel.querySelectorAll(".picker-book").find((c) => c.getAttribute("data-book-id") === "lps").className.includes("is-wide"));
  // 채워진 책 단추를 다시 누르면 장의 격자로 돌아온다
  bookChip._dispatch("click", {});
  assert.equal(panel.children.at(-1).className, "popover-grid");
});

test("장 고르기: 휴대폰의 책의 격자는 구분 탭이고, 구약에 든 외경은 「외경」을 읽는다(ADR-099 §3, §5)", () => {
  const h = loadPopover({ large: false, books: STEP_BOOKS });
  // 구약에 포함: 구약 탭 안의 외경
  h.ctx.divisionOrder = () => ["old_testament", "new_testament"];
  h.ctx.effectiveDivision = (b) => (b.division === "deuterocanon" ? "old_testament" : b.division);
  h.setTitleWithChapterPicker(stepBook("tob"), 3);
  const panel = h.open();
  h.chips().children[0]._dispatch("click", {});
  const tabs = panel.querySelector(".picker-tabs");
  assert.deepEqual(tabs.children.map((t) => t.textContent), ["구약", "신약", "성시"]);
  assert.equal(tabs.children[0].getAttribute("aria-selected"), "true");
  const tob = panel.querySelector(".picker-book.current");
  assert.ok(tob.className.includes("is-deutero"));
  assert.equal(tob.textContent, "토비 외경");
  // 탭을 누르면 그 구분의 칸이다
  tabs.children[2]._dispatch("click", {});
  assert.deepEqual(panel.querySelectorAll(".picker-book").map((c) => c.getAttribute("data-book-id")), ["lps", "cant"]);
});

test("장 고르기: 책을 고르면 그 책의 장 격자이고, 장 단추는 「편 고르기」다(ADR-099 §3)", () => {
  const h = loadPopover({ books: STEP_BOOKS });
  h.setTitleWithChapterPicker(stepBook("gen"), 12);
  const panel = h.open();
  const [bookChip, chapterChip] = h.chips().children;
  bookChip._dispatch("click", {});
  const lps = panel.querySelectorAll(".picker-book").find((c) => c.getAttribute("data-book-id") === "lps");
  panel._dispatch("click", { target: lps });
  assert.equal(panel.hidden, false);
  const grid = panel.children.at(-1);
  assert.equal(grid.children.length, 150);
  assert.equal(grid.querySelector(".popover-item.current"), null);
  assert.equal(bookChip.textContent, "전례시편");
  assert.equal(chapterChip.textContent, "편 고르기");
  assert.equal(chapterChip.getAttribute("aria-pressed"), "true");
});
// ── VERSE_SELECTION ──────────────────────────────────────────────────────────

test("_verseSelectionUnit: single-span verse → [key] only", () => {
  const h = loadVerseSelection();
  const article = makeArticleStub([["3/3", false]]);
  assert.deepEqual(h.verseSelectionUnit(article, "3/3"), ["3/3"]);
});

test("_verseSelectionUnit: pure-poetry multi-part → all parts (any entry key)", () => {
  const h = loadVerseSelection();
  const article = makeArticleStub([["3/3a", true], ["3/3b", true], ["3/3c", true]]);
  assert.deepEqual(h.verseSelectionUnit(article, "3/3a"), ["3/3a", "3/3b", "3/3c"]);
  assert.deepEqual(h.verseSelectionUnit(article, "3/3b"), ["3/3a", "3/3b", "3/3c"]);
  assert.deepEqual(h.verseSelectionUnit(article, "3/3c"), ["3/3a", "3/3b", "3/3c"]);
});

test("_verseSelectionUnit: 산문 여러 줄 절도 절 전체 — 인용 칩 자리에서 나뉜 줄이다(사용자 결정 2026-10-22, 종전엔 누른 줄만)", () => {
  const h = loadVerseSelection();
  // 마태 10:35 — 산문 두 줄, 문장 중간에서 끊긴다.
  const article = makeArticleStub([["34/34", false], ["35/35a", false], ["35/35b", false], ["36/36", false]]);
  assert.deepEqual(h.verseSelectionUnit(article, "35/35a"), ["35/35a", "35/35b"]);
  assert.deepEqual(h.verseSelectionUnit(article, "35/35b"), ["35/35a", "35/35b"]);
});

test("_verseSelectionUnit: 운문과 산문이 섞인 절도 절 전체(사용자 결정 2026-10-22, 종전엔 누른 줄만)", () => {
  const h = loadVerseSelection();
  // 1고린 15:54 — 산문 줄 다음에 인용 구절(운문).
  const article = makeArticleStub([["54/54a", false], ["54/54b", true], ["55/55a", true]]);
  assert.deepEqual(h.verseSelectionUnit(article, "54/54a"), ["54/54a", "54/54b"]);
  assert.deepEqual(h.verseSelectionUnit(article, "54/54b"), ["54/54a", "54/54b"]);
});

test("_verseSelectionUnit: groups by verse, not contamination across neighboring verses", () => {
  const h = loadVerseSelection();
  const article = makeArticleStub([
    ["3/3a", true], ["3/3b", true], ["3/3c", true],
    ["4/4a", true], ["4/4b", true],
  ]);
  assert.deepEqual(h.verseSelectionUnit(article, "3/3a"), ["3/3a", "3/3b", "3/3c"]);
  assert.deepEqual(h.verseSelectionUnit(article, "4/4a"), ["4/4a", "4/4b"]);
});

test("_verseSelectionUnit: 번호가 같은 다른 절은 한 단위가 아니다 — 이사 40 의 41:6 · 다니 3 의 그리스어 (26)(known-issues §5)", () => {
  const h = loadVerseSelection();
  const isa = makeArticleStub([
    ["6/6a", true], ["6/6b", true], ["19/19a", true], ["6_c41/6a", true], ["6_c41/6b", true],
  ]);
  assert.deepEqual(h.verseSelectionUnit(isa, "6_c41/6a"), ["6_c41/6a", "6_c41/6b"]);
  assert.deepEqual(h.verseSelectionUnit(isa, "6/6b"), ["6/6a", "6/6b"]);
  // 그리스어 (26) 은 두 줄 운문, 히브리 26(93) 은 산문 한 줄 — 번호로 묶던 때는 둘이 한 단위였다.
  const dan = makeArticleStub([["26_lxx/26a", true], ["26_lxx/26b", true], ["26_93/26", false]]);
  assert.deepEqual(h.verseSelectionUnit(dan, "26_lxx/26b"), ["26_lxx/26a", "26_lxx/26b"]);
  assert.deepEqual(h.verseSelectionUnit(dan, "26_93/26"), ["26_93/26"]);
  // 원본 중복 마커(집회 29:15)의 두 절도 따로다.
  const dup = makeArticleStub([["9/9a", true], ["9/9b", true], ["9~2/9a", true], ["9~2/9b", true]]);
  assert.deepEqual(h.verseSelectionUnit(dup, "9~2/9a"), ["9~2/9a", "9~2/9b"]);
});

test("_verseSelectionUnit: 데이터의 반쪽 절은 따로 고른다(사용자 결정 2026-10-22, 종전엔 운문이면 두 반쪽을 함께) · ¶ 구절은 그 번호 절과 한 단위", () => {
  const h = loadVerseSelection();
  // 이사 7 — 8a · 9a · 8b · 9b 순서.
  const isa7 = makeArticleStub([
    ["8a/8aa", true], ["8a/8ab", true], ["9a/9aa", true], ["9a/9ab", true], ["8b/8ba", true], ["8b/8bb", true],
  ]);
  assert.deepEqual(h.verseSelectionUnit(isa7, "8b/8ba"), ["8b/8ba", "8b/8bb"]);
  assert.deepEqual(h.verseSelectionUnit(isa7, "8a/8ab"), ["8a/8aa", "8a/8ab"]);
  // 1사무 24 — 한 줄짜리 산문 반쪽 절.
  const sam = makeArticleStub([["4/4", false], ["5a/5a", false], ["7/7", false], ["8a/8a", false], ["5b/5b", false]]);
  assert.deepEqual(h.verseSelectionUnit(sam, "5a/5a"), ["5a/5a"]);
  // 전례시편 23 — 4절 다음 ¶ 구절.
  const lps = makeArticleStub([["4/4a", true], ["4/4b", true], ["4_v/4a", true], ["4_v/4b", true], ["5/5a", true]]);
  assert.deepEqual(h.verseSelectionUnit(lps, "4_v/4a"), ["4/4a", "4/4b", "4_v/4a", "4_v/4b"]);
});

test("_verseSelectionUnit: null article → defensive [key]", () => {
  const h = loadVerseSelection();
  assert.deepEqual(h.verseSelectionUnit(null, "3/3a"), ["3/3a"]);
});

test("_verseRangeKeys: forward range is inclusive of both endpoints", () => {
  const h = loadVerseSelection();
  const all = ["1", "2", "3", "4", "5"];
  assert.deepEqual(h.verseRangeKeys(all, "2", "4"), ["2", "3", "4"]);
});

test("_verseRangeKeys: backward range (anchor after target) yields same span", () => {
  const h = loadVerseSelection();
  const all = ["1", "2", "3", "4", "5"];
  assert.deepEqual(h.verseRangeKeys(all, "4", "2"), ["2", "3", "4"]);
});

test("_verseRangeKeys: same anchor and target → that single verse", () => {
  const h = loadVerseSelection();
  const all = ["1", "2", "3"];
  assert.deepEqual(h.verseRangeKeys(all, "2", "2"), ["2"]);
});

test("_verseRangeKeys: unknown endpoint → empty (defensive)", () => {
  const h = loadVerseSelection();
  const all = ["1", "2", "3"];
  assert.deepEqual(h.verseRangeKeys(all, "2", "9"), []);
  assert.deepEqual(h.verseRangeKeys(all, "x", "2"), []);
});

test("_verseRangeKeys: endpoint inside a poetry unit expands to the whole unit", () => {
  const h = loadVerseSelection();
  const all = ["1", "2a", "2b", "2c", "3", "4a", "4b"];
  // target "2b" pulls in 2a/2c; anchor "4a" pulls in 4b.
  const unit = (key) => {
    if (key.startsWith("2")) return ["2a", "2b", "2c"];
    if (key.startsWith("4")) return ["4a", "4b"];
    return [key];
  };
  assert.deepEqual(
    h.verseRangeKeys(all, "4a", "2b", unit),
    ["2a", "2b", "2c", "3", "4a", "4b"],
  );
});

test("_verseRangeKeys: without unitFn, no boundary expansion", () => {
  const h = loadVerseSelection();
  const all = ["1", "2a", "2b", "2c", "3"];
  assert.deepEqual(h.verseRangeKeys(all, "2b", "3"), ["2b", "2c", "3"]);
});

test("_verseRangeKeys: 나훔 1:1 → 2ㄱ — 범위가 9절 뒤의 2ㄴ 까지 늘어나지 않는다(사용자 결정 2026-10-22, 종전 1-9절)", () => {
  const h = loadVerseSelection();
  // 실제 화면의 키(2026-10-22 덤프, 10절까지). 1절만 산문, 7-8 은 일곱 줄인 병합 절이다.
  const poem = (instance, ref, letters) => [...letters].map((l) => [`${instance}/${ref}${l}`, true]);
  const rows = [["1/1", false], ...poem("2a", "2a", "ab"), ...poem("3", "3", "abcde"), ...poem("4", "4", "abcd"),
    ...poem("5", "5", "abcd"), ...poem("6", "6", "abcd"), ...poem("7", "7-8", "abcdefg"), ...poem("9", "9", "abc"),
    ...poem("2b", "2b", "ab"), ...poem("10", "10", "ab")];
  const article = makeArticleStub(rows);
  const all = rows.map(([k]) => k);
  const lines = (instance) => all.filter((k) => k.startsWith(`${instance}/`));
  const unit = (key) => h.verseSelectionUnit(article, key);
  assert.deepEqual(h.verseRangeKeys(all, "1/1", "2a/2ab", unit), ["1/1", ...lines("2a")]);
  assert.deepEqual(h.verseRangeKeys(all, "2b/2ba", "9/9b", unit), [...lines("9"), ...lines("2b")]);
  assert.deepEqual(h.verseRangeKeys(all, "3/3b", "1/1", unit), ["1/1", ...lines("2a"), ...lines("3")]);
  assert.deepEqual(h.verseRangeKeys(all, "6/6d", "7/7-8c", unit), [...lines("6"), ...lines("7")]);
});

test("_verseRangeKeys: 옮겨 실린 41:6 에서 시작한 범위는 그 자리에서 시작한다 — 번호로는 앞의 40:6 에서 시작했다", () => {
  const h = loadVerseSelection();
  const all = ["6/6a", "6/6b", "19/19a", "6_c41/6a", "6_c41/6b", "20/20a"];
  assert.deepEqual(h.verseRangeKeys(all, "6_c41/6a", "20/20a"), ["6_c41/6a", "6_c41/6b", "20/20a"]);
});

// ── VERSE_NUMBER ─────────────────────────────────────────────────────────────

test("formatVerseNumber: plain verse → bare number", () => {
  const { formatVerseNumber } = loadVerseNumber();
  assert.equal(formatVerseNumber({ number: 24 }), "24");
});

test("formatVerseNumber: dual manuscript numbering [N_M] → N(M)", () => {
  const { formatVerseNumber } = loadVerseNumber();
  assert.equal(formatVerseNumber({ number: 24, alt_ref: 91 }), "24(91)");
});

test("formatVerseNumber: LXX-only verse [_N] → (N) in parens", () => {
  const { formatVerseNumber } = loadVerseNumber();
  assert.equal(formatVerseNumber({ number: 24, lxx_only: true }), "(24)");
});

test("formatVerseNumber: cross-chapter ref → chapter:number prefix", () => {
  const { formatVerseNumber } = loadVerseNumber();
  assert.equal(formatVerseNumber({ number: 6, chapter_ref: 41 }), "41:6");
});

test("formatVerseNumber: verse range → start-end", () => {
  const { formatVerseNumber } = loadVerseNumber();
  assert.equal(formatVerseNumber({ number: 17, range_end: 18 }), "17-18");
});

test("formatVerseNumber: 데이터의 반쪽 절은 인쇄본대로 「2ㄱ」 「2ㄴ」(사용자 결정 2026-10-22, 종전 「2a」)", () => {
  const { formatVerseNumber } = loadVerseNumber();
  assert.equal(formatVerseNumber({ number: 2, part: "a" }), "2ㄱ");
  assert.equal(formatVerseNumber({ number: 2, part: "b" }), "2ㄴ");
});

// 절을 누르면 읽어 주는 말(known-issues §17.1). 종전에는 `data-vref`의 번호만 읽어, 아래 네 경우가 같은 장의 다른 절과
// 같게 들렸다(「6절」, 「24절」, 「24절」, 「17절」). 사용자 결정 2026-11-07: 쌍점과 괄호를 뜻으로 읽는다.
test("spokenVerseNumber: 화면의 「41:6」 「(24)」 「24(91)」 「17(1)」을 뜻으로 읽는다(사용자 결정 2026-11-07)", () => {
  const { spokenVerseNumber } = loadVerseNumber();
  // 이사 40장에 옮겨 실린 41:6과 이 장의 6절
  assert.equal(spokenVerseNumber({ number: 6, chapter_ref: 41 }, "isa"), "41장 6절");
  assert.equal(spokenVerseNumber({ number: 6 }, "isa"), "6절");
  // 다니 3장의 그리스어 추가 본문 (24)와 히브리 본문 24(91)
  assert.equal(spokenVerseNumber({ number: 24, lxx_only: true }, "dan"), "그리스어 추가 본문 24절");
  assert.equal(spokenVerseNumber({ number: 24, alt_ref: 91 }, "dan"), "24절, 그리스어 번호 91");
  // 에스 4장의 추가 본문 17(1)과 히브리 본문 17절
  assert.equal(spokenVerseNumber({ number: 17, alt_ref: 1 }, "esth"), "17절 추가 본문 1");
  assert.equal(spokenVerseNumber({ number: 17 }, "esth"), "17절");
});

test("spokenVerseNumber: 같은 `alt_ref`가 에스델에서만 추가 본문이고, 다른 책은 ADR-003의 뜻대로 그리스어 번호로 읽는다", () => {
  const { spokenVerseNumber } = loadVerseNumber();
  assert.equal(spokenVerseNumber({ number: 8, alt_ref: 1 }, "esth"), "8절 추가 본문 1");
  assert.equal(spokenVerseNumber({ number: 33, alt_ref: 100 }, "dan"), "33절, 그리스어 번호 100");
  assert.equal(spokenVerseNumber({ number: 3, alt_ref: 4 }, "tob"), "3절, 그리스어 번호 4");
});

test("dualNumberingNote: 에스델의 안내만 괄호가 붙은 절을 추가 본문이라고 밝힌다(사용자 결정 2026-11-07, known-issues §49)", () => {
  const { dualNumberingNote, spokenVerseNumber } = loadVerseNumber();
  assert.equal(dualNumberingNote("esth"), "※ 괄호 안 번호는 70인역 그리스어 사본에 있는 추가 본문의 절 번호입니다.");
  assert.equal(dualNumberingNote("dan"), "※ 괄호 안 번호는 70인역 그리스어 사본의 절 번호입니다.");
  // 절을 누를 때의 안내와 같은 낱말을 쓴다. 다니엘은 추가 본문이 아니라 같은 절의 그리스어 번호다.
  assert.ok(dualNumberingNote("esth").includes("추가 본문"));
  assert.ok(spokenVerseNumber({ number: 17, alt_ref: 1 }, "esth").includes("추가 본문"));
  assert.ok(!dualNumberingNote("dan").includes("추가 본문"));
});

test("spokenVerseNumber: 그 밖의 절은 지금처럼 화면의 번호에 「절」을 붙인다(반쪽 절 「8ㄱ절」, 병합 절 「7-8절」, ¶ 구절은 물려받은 번호)", () => {
  const { spokenVerseNumber } = loadVerseNumber();
  assert.equal(spokenVerseNumber({ number: 16 }, "john"), "16절");
  assert.equal(spokenVerseNumber({ number: 8, part: "a" }, "isa"), "8ㄱ절");
  assert.equal(spokenVerseNumber({ number: 8, part: "b" }, "isa"), "8ㄴ절");
  assert.equal(spokenVerseNumber({ number: 7, range_end: 8 }, "nah"), "7-8절");
  assert.equal(spokenVerseNumber({ number: 5, versicle: true }, "lps"), "5절");
});

test("spokenVerseNumber: 표지가 겹치면 화면의 번호와 같은 차례로 이어 읽는다(데이터에는 아직 없다, 2026-11-07 전수)", () => {
  const { spokenVerseNumber } = loadVerseNumber();
  assert.equal(spokenVerseNumber({ number: 6, part: "a", chapter_ref: 41 }, "isa"), "41장 6ㄱ절");
  assert.equal(spokenVerseNumber({ number: 6, range_end: 7, chapter_ref: 41 }, "isa"), "41장 6-7절");
  assert.equal(spokenVerseNumber({ number: 24, part: "b", lxx_only: true }, "dan"), "그리스어 추가 본문 24ㄴ절");
  assert.equal(spokenVerseNumber({ number: 17, part: "a", alt_ref: 2 }, "esth"), "17ㄱ절 추가 본문 2");
  assert.equal(spokenVerseNumber({ number: 9, chapter_ref: 2, alt_ref: 30 }, "dan"), "2장 9절, 그리스어 번호 30");
});

// ── PIECE_SPACE ──────────────────────────────────────────────────────────────

test("pieceTrailingSpace: 보통 조각은 끝에 공백 한 칸", () => {
  const { pieceTrailingSpace } = loadPieceSpace();
  assert.equal(pieceTrailingSpace("하느님께서 하늘과 땅을 지어내셨다."), " ");
  assert.equal(pieceTrailingSpace("”는 복음을 미리 전해 주었던 것입니다."), " ");
});

test("pieceTrailingSpace: 부르는 쪽이 간격을 따로 두면 공백이 없다(citePieceSpace의 glue, after-chip)", () => {
  const { pieceTrailingSpace } = loadPieceSpace();
  assert.equal(pieceTrailingSpace("너로 말미암아 만백성이 복을 받으리라.", true), "");
});

// 줄글 인용 조각 뒤의 공백은 칩을 그렸는지가 아니라 뒤에 무엇이 오는지로 정한다. 칩은 설정으로 감춰지고 복사에서 빠지기
// 때문이다(코드 리뷰 2026-11-09, 구현하며 정함).
const PROSE = { type: "prose" };
const CITE = { type: "prose", cite: "창세 12:3" };

test("citePieceSpace: 같은 절의 줄글 조각이 이어지면 칩이 있든 없든 붙인다(갈라 3:8 「받으리라.”는」)", () => {
  const { citePieceSpace } = loadPieceSpace();
  assert.equal(citePieceSpace(CITE, PROSE, true), "glue");
  assert.equal(citePieceSpace(CITE, PROSE, false), "glue");   // 같은 인용이 이어져 칩을 뒤로 미룬 조각도
});

test("citePieceSpace: 절 끝의 인용 조각에 칩이 붙으면 공백은 칩 뒤로(1베드 2:22 「없었습니다. 그분은」)", () => {
  const { citePieceSpace } = loadPieceSpace();
  assert.equal(citePieceSpace(CITE, undefined, true), "after-chip");
  // 새 단락이나 운문이 이어져도 같은 줄에서 잇지 않으므로 칩 뒤에 둔다
  assert.equal(citePieceSpace(CITE, { type: "prose", paragraph_break: true }, true), "after-chip");
  assert.equal(citePieceSpace(CITE, { type: "poetry" }, true), "after-chip");
});

test("citePieceSpace: 칩이 없고 이어지는 조각도 없으면 보통 공백, 인용이 아니거나 운문이면 늘 보통", () => {
  const { citePieceSpace } = loadPieceSpace();
  assert.equal(citePieceSpace(CITE, undefined, false), "normal");
  assert.equal(citePieceSpace(PROSE, PROSE, false), "normal");
  assert.equal(citePieceSpace({ type: "poetry", cite: "시편 2:7" }, undefined, true), "normal");
});

test("pieceTrailingSpace: 부호뿐인 조각에는 공백이 없다", () => {
  const { pieceTrailingSpace } = loadPieceSpace();
  for (const t of ["“", "‘", ",", ".", "”", ")", "…", " "]) assert.equal(pieceTrailingSpace(t), "", JSON.stringify(t));
});

test("pieceTrailingSpace: 여는 따옴표로 끝나는 조각에는 공백이 없다(갈라 3:8의 「아브라함에게 “」)", () => {
  const { pieceTrailingSpace } = loadPieceSpace();
  assert.equal(pieceTrailingSpace("그래서 성서는 아브라함에게 “"), "");
  assert.equal(pieceTrailingSpace("예수께서 말씀하셨다. ‘"), "");
});

test("pieceTrailingSpace: 닫는 따옴표로 끝나거나 따옴표가 가운데에 있는 조각은 공백을 둔다", () => {
  const { pieceTrailingSpace } = loadPieceSpace();
  assert.equal(pieceTrailingSpace("빛이 생겨라!”"), " ");
  assert.equal(pieceTrailingSpace("하느님께서 “빛이 생겨라!” 하시자"), " ");
  assert.equal(pieceTrailingSpace("그가 ‘예’ 하고 대답하였다."), " ");
  // 곧은 따옴표는 여닫이를 알 수 없어 건드리지 않는다.
  assert.equal(pieceTrailingSpace('그가 말하였다. "'), " ");
});

// ── FAILURE_TEXT ─────────────────────────────────────────────────────────────
// 성서 화면의 실패 화면에 쓸 글(ADR-024 §6, 사용자 결정 2026-11-07). 그전엔 「해당 장을 찾을 수 없습니다.」 같은 한 줄이었다.

const JOHN = { id: "john", name_ko: "요한의 복음서" };

test("bibleFailureText: 없는 장은 「요한의 복음서에는 99장이 없습니다」와 그 책의 「장 목록」", () => {
  const { bibleFailureText } = loadFailureText();
  assert.deepEqual(bibleFailureText("no-chapter", JOHN, 99), {
    message: "요한의 복음서에는 99장이 없습니다",
    subtitle: "‘장 목록’을 눌러 다른 장을 골라 주세요.",
    link: { label: "장 목록", href: "/john" },
  });
});

test("bibleFailureText: 시편은 장 대신 편이다(chUnit — 장 선택 단추의 「편 선택」과 같다)", () => {
  const { bibleFailureText } = loadFailureText();
  const psalms = { id: "ps", name_ko: "시편" };
  assert.deepEqual(bibleFailureText("no-chapter", psalms, 151), {
    message: "시편에는 151편이 없습니다",
    subtitle: "‘편 목록’을 눌러 다른 편을 골라 주세요.",
    link: { label: "편 목록", href: "/ps" },
  });
  assert.equal(bibleFailureText("no-page", psalms).subtitle, "‘편 목록’을 눌러 편을 골라 주세요.");
});

test("bibleFailureText: 송가는 「14번 송가가 없습니다」와 「송가 목록」이다(ADR-047 §3)", () => {
  const { bibleFailureText } = loadFailureText();
  const canticles = { id: "cant", name_ko: "성무일과 송가" };
  assert.deepEqual(bibleFailureText("no-chapter", canticles, 14), {
    message: "성무일과 송가에는 14번 송가가 없습니다",
    subtitle: "‘송가 목록’을 눌러 다른 송가를 골라 주세요.",
    link: { label: "송가 목록", href: "/cant" },
  });
  assert.equal(bibleFailureText("no-page", canticles).subtitle, "‘송가 목록’을 눌러 송가를 골라 주세요.");
});

test("bibleFailureText: 책을 모르는 없는 주소(/xyz)는 「성서 목록」으로 보낸다", () => {
  const { bibleFailureText } = loadFailureText();
  assert.deepEqual(bibleFailureText("no-page", null), {
    message: "없는 주소입니다",
    subtitle: "‘성서 목록’을 눌러 책을 골라 주세요.",
    link: { label: "성서 목록", href: "/bible" },   // 「/」는 홈이다(ADR-090 §2)
  });
});

test("bibleFailureText: 책은 있고 그 뒤가 없는 주소(/john/abc · 머리말이 없는 책의 머리말)는 그 책의 「장 목록」으로 보낸다", () => {
  const { bibleFailureText } = loadFailureText();
  assert.deepEqual(bibleFailureText("no-page", JOHN), {
    message: "없는 주소입니다",
    subtitle: "‘장 목록’을 눌러 장을 골라 주세요.",
    link: { label: "장 목록", href: "/john" },
  });
});

test("bibleFailureText: 자료를 받지 못하면 링크 없이 「다시 불러오기」 — 부제는 캘린더 · 전례독서와 같은 글이다", () => {
  const { bibleFailureText, RELOAD_SUBTITLE } = loadFailureText();
  assert.equal(RELOAD_SUBTITLE, "네트워크 연결을 확인한 뒤 ‘다시 불러오기’를 눌러 주세요.");
  for (const book of [JOHN, null]) {
    assert.deepEqual(bibleFailureText("load", book), {
      message: "성서 자료를 불러오지 못했습니다",
      subtitle: RELOAD_SUBTITLE,
      link: null,
    });
  }
});

test("SEARCH_FAILURE_TEXT: 검색이 결과를 받지 못하면 「검색 자료를 불러오지 못했습니다」 — 부제는 다른 실패 화면과 같은 글이다(ADR-048 §6)", () => {
  const { SEARCH_FAILURE_TEXT, RELOAD_SUBTITLE } = loadFailureText();
  assert.deepEqual(SEARCH_FAILURE_TEXT, {
    message: "검색 자료를 불러오지 못했습니다",
    subtitle: "네트워크 연결을 확인한 뒤 ‘다시 불러오기’를 눌러 주세요.",
  });
  assert.equal(SEARCH_FAILURE_TEXT.subtitle, RELOAD_SUBTITLE);
});

// ── LAST_READ(ADR-099 §4) ────────────────────────────────────────────────────

function loadLastRead() {
  // The expected times are built in the machine's own time zone, as lastReadText reads them (the device's zone)
  const ctx = { Object, Array, Number, String, Date, Math, console };
  vm.createContext(ctx);
  vm.runInContext(extractBlock("LAST_READ"), ctx, { filename: "views-last-read.js" });
  return ctx;
}

test("lastReadAt: 그 장의 읽은 때 가운데 가장 늦은 건이고, 기록이 없으면 null이다(ADR-099 §4)", () => {
  const { lastReadAt } = loadLastRead();
  const log = [[100, "gen", 1, 60], [300, "gen", 1, 60, 1], [200, "gen", 1, 60], [400, "gen", 2, 60], ["x", "gen", 1, 0], null];
  assert.equal(lastReadAt(log, "gen", 1), 300);
  assert.equal(lastReadAt(log, "gen", 3), null);
  assert.equal(lastReadAt([], "gen", 1), null);
});

test("lastReadAt: 장을 연 뒤에 센 건은 보지 않는다 — 연 때의 기록만(ADR-099 §4)", () => {
  const { lastReadAt } = loadLastRead();
  const log = [[100, "gen", 1, 60], [300, "gen", 1, 60]];
  assert.equal(lastReadAt(log, "gen", 1, 250), 100);
  assert.equal(lastReadAt(log, "gen", 1, 50), null);
});

test("lastReadText: 올해면 연도 없이, 정각이면 분 없이 적는다(ADR-099 §4)", () => {
  const { lastReadText } = loadLastRead();
  const sec = (y, mo, d, h, mi) => new Date(y, mo - 1, d, h, mi).getTime() / 1000;
  const now = new Date(2026, 11, 23, 10, 0);
  assert.equal(lastReadText(sec(2026, 12, 22, 21, 14), now), "12월 22일 오후 9시 14분");
  assert.equal(lastReadText(sec(2026, 12, 22, 9, 0), now), "12월 22일 오전 9시");
  assert.equal(lastReadText(sec(2026, 1, 2, 0, 5), now), "1월 2일 오전 12시 5분");
  assert.equal(lastReadText(sec(2026, 1, 2, 12, 30), now), "1월 2일 오후 12시 30분");
  assert.equal(lastReadText(sec(2025, 12, 31, 23, 59), now), "2025년 12월 31일 오후 11시 59분");
});
