// ── Unit tests for js/app/overlay.js (ADR-032) ──────────────────────────────
// Run with: node --test tests/unit/overlay.test.js
//
// Loads the overlay.js IIFE in a vm context with a hand-written DOM stub (no
// jsdom), mirroring tests/unit/helpers.test.js. The stub exposes only what the
// controller touches: element .hidden / .focus() / .contains() / .closest() /
// setAttribute, a document with add/removeEventListener (+ test _dispatch),
// querySelectorAll and documentElement.classList, a *controllable*
// requestAnimationFrame (queued, flushed by the test), and Node/Element/
// HTMLElement classes so the controller's instanceof checks resolve. The
// appHelpers.setInert / trapFocus primitives are spies so we can assert the
// controller delegates to them (their real behavior is covered by
// helpers.test.js).
//
// Sections:
//   - open (show panel+scrim, inert, trap, aria, initial focus, onOpen)
//   - close (hide, inert off, trap cleanup, listeners off, focus restore, onClose order)
//   - escape (closeOnEsc gating)
//   - outside click (closeOnOutside, deferred attach, inside / ignore)
//   - misc (idempotency, rootClass, returnFocus variants)

import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOURCE_PATH = path.resolve(__dirname, "../../js/app/overlay.js");
// Strip the trailing `export {};` ESM marker so vm.runInContext (classic
// script) accepts it.
const SOURCE = fs.readFileSync(SOURCE_PATH, "utf8")
  .replace(/\nexport\s*\{\s*\}\s*;?\s*$/, "");

// ── DOM stub ────────────────────────────────────────────────────────────────

// Module-level so they're the SAME class objects the vm context sees — the
// controller's `x instanceof HTMLElement` resolves against these.
class Node {}
class Element extends Node {}
class HTMLElement extends Element {}

function makeEnv() {
  let activeElement = null;
  const docListeners = new Map(); // type -> Set<fn>
  const registry = []; // every element, for document.querySelectorAll
  const rafCbs = [];
  const trapCalls = [];
  const inertCalls = [];
  let trapCleanupCount = 0;

  class StubEl extends HTMLElement {
    constructor(tag = "div") {
      super();
      this.tagName = String(tag).toUpperCase();
      this.hidden = false;
      this.isConnected = true; // DOM-connected by default; tests set false to detach

      this._attrs = /** @type {Record<string,string>} */ ({});
      this._children = /** @type {StubEl[]} */ ([]);
      this._parent = /** @type {StubEl|null} */ (null);
      this.focusCount = 0;
      // Sheet-drag surface: style holds inline height/width strings; offset*
      // reflect the rendered size (parsed from style, falling back to _base*).
      this.style = /** @type {Record<string,string>} */ ({});
      this._baseH = 0;
      this._baseW = 0;
      this._listeners = /** @type {Map<string, Set<Function>>} */ (new Map());
      this.dataset = /** @type {Record<string,string>} */ ({});
      registry.push(this);
    }
    get offsetHeight() { const h = parseFloat(this.style.height); return Number.isNaN(h) ? this._baseH : h; }
    get offsetWidth() { const w = parseFloat(this.style.width); return Number.isNaN(w) ? this._baseW : w; }
    setPointerCapture() { /* no-op in stub */ }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, new Set());
      this._listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) { this._listeners.get(type)?.delete(fn); }
    /** Test-only: fire registered listeners with a fake event. */
    _dispatch(type, evt) {
      const set = this._listeners.get(type);
      if (!set) return;
      for (const fn of [...set]) fn(evt);
    }
    focus() { activeElement = this; this.focusCount++; }
    appendChild(c) { this._children.push(c); if (c) c._parent = this; return c; }
    contains(node) {
      if (node === this) return true;
      return this._children.some((c) => c && c.contains && c.contains(node));
    }
    setAttribute(k, v) { this._attrs[k] = String(v); }
    getAttribute(k) {
      return Object.prototype.hasOwnProperty.call(this._attrs, k) ? this._attrs[k] : null;
    }
    removeAttribute(k) { delete this._attrs[k]; }
    // Minimal selector matcher: #id, .class, bare tag.
    matchesSel(sel) {
      sel = sel.trim();
      if (sel.startsWith("#")) return this._attrs.id === sel.slice(1);
      if (sel.startsWith(".")) return (this._attrs.class || "").split(/\s+/).includes(sel.slice(1));
      if (/^[a-z]+$/i.test(sel)) return this.tagName === sel.toUpperCase();
      return false;
    }
    closest(sel) {
      let n = this;
      while (n) { if (n.matchesSel && n.matchesSel(sel)) return n; n = n._parent; }
      return null;
    }
    querySelector(sel) {
      for (const c of this._children) {
        if (c.matchesSel && c.matchesSel(sel)) return c;
        const deep = c.querySelector && c.querySelector(sel);
        if (deep) return deep;
      }
      return null;
    }
    // open() orders the confirm buttons inside the panel (ADR-095 §4); the stub panels hold none.
    querySelectorAll(sel) {
      const out = [];
      for (const c of this._children) {
        if (c.matchesSel && c.matchesSel(sel)) out.push(c);
        if (c.querySelectorAll) out.push(...c.querySelectorAll(sel));
      }
      return out;
    }
  }

  const documentElement = new StubEl("html");
  const classes = new Set();
  documentElement.classList = {
    add: (c) => classes.add(c),
    remove: (c) => classes.delete(c),
    contains: (c) => classes.has(c),
    toggle: (c, on) => { if (on) classes.add(c); else classes.delete(c); },
  };
  // matchMedia lists, so a test can cross a width with the panel open (fireMedia).
  const mediaListeners = [];
  const body = new StubEl("body");
  body.isConnected = true;

  const document = {
    get activeElement() { return activeElement; },
    documentElement,
    body,
    createElement: (tag) => new StubEl(tag),
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) { docListeners.get(type)?.delete(fn); },
    querySelectorAll(sel) {
      return registry.filter((e) => e.matchesSel && e.matchesSel(sel));
    },
    /** Test-only: fire registered listeners with a fake event. */
    _dispatch(type, evt) {
      const set = docListeners.get(type);
      if (!set) return;
      for (const fn of [...set]) fn(evt);
    },
    _listenerCount(type) { return docListeners.get(type)?.size || 0; },
  };

  const ctx = {
    console, JSON, Object, Array, Set, Map, Error, String, Number, Boolean, Math,
    document,
    Node, Element, HTMLElement,
    // Default small-layout viewport (drag is small-layout only; resize is large-layout only).
    innerWidth: 400,
    innerHeight: 800,
    matchMedia: (q) => ({ media: q, matches: false, addEventListener: (_t, fn) => mediaListeners.push(fn) }),
    // Root font size = the app's font-size setting (html font-size); the side-panel resize floor is in rem.
    rootFontSize: "18px",
    getComputedStyle: (el) => ({ fontSize: el === document.documentElement ? ctx.rootFontSize : "16px" }),
    requestAnimationFrame: (cb) => { rafCbs.push(cb); return rafCbs.length; },
    // A right panel's exit waits for its animation with a fallback timer (ADR-097 §11).
    setTimeout, clearTimeout,
    appHelpers: {
      setInert: (on, sel) => { inertCalls.push([on, sel]); },
      trapFocus: (container) => { trapCalls.push(container); return () => { trapCleanupCount++; }; },
      // Real threshold logic (mirrors js/app/helpers.js) so the drag-release
      // decision is exercised end-to-end.
      dragReleaseAction: (h, vh) => (h < vh * 0.20 ? "close" : h < vh * 0.30 ? "snap-min" : "stay"),
      // The sheet↔side-panel gate (ADR-050 §2), mirroring helpers.js LARGE_LAYOUT_QUERY on the stubbed viewport.
      // setViewport stays the control knob.
      isLargeLayout: () => ctx.innerWidth >= 700 && ctx.innerHeight >= 600,
      isTwoColumn: () => ctx.innerWidth >= 1180 && ctx.innerHeight >= 600,
      LARGE_LAYOUT_QUERY: "(min-width: 700px) and (min-height: 600px)",
      TWO_COLUMN_QUERY: "(min-width: 1180px)",
      SHEET_INERT_SELECTORS: "#sticky-group, main#app",
    },
  };
  vm.createContext(ctx);
  ctx.window = ctx;
  vm.runInContext(SOURCE, ctx, { filename: "overlay.js" });

  return {
    createOverlay: ctx.appOverlay.createOverlay,
    closeAllOverlays: ctx.appOverlay.closeAllOverlays,
    whenNoOverlayOpen: ctx.appOverlay.whenNoOverlayOpen,
    anyOverlayShown: ctx.appOverlay.anyOverlayShown,
    anyOverlayOpen: ctx.appOverlay.anyOverlayOpen,
    attachSheetDrag: ctx.appOverlay.attachSheetDrag,
    attachSheetResize: ctx.appOverlay.attachSheetResize,
    setPlayerDocked: ctx.appOverlay.setPlayerDocked,
    twoColumnPlaces: ctx.appOverlay.twoColumnPlaces,
    dockSide: ctx.appOverlay.dockSide,
    escClaims: ctx.appOverlay.escClaims,
    arrangeDock: ctx.appOverlay.arrangeDock,
    dockMenuRows: ctx.appOverlay.dockMenuRows,
    dockMoveRows: ctx.appOverlay.dockMoveRows,
    dockDropZones: ctx.appOverlay.dockDropZones,
    dockDropAt: ctx.appOverlay.dockDropAt,
    document,
    StubEl,
    setActive: (el) => { activeElement = el; },
    getActive: () => activeElement,
    /** Run + clear all queued requestAnimationFrame callbacks. */
    flushRaf: () => { rafCbs.splice(0).forEach((cb) => cb()); },
    /** Override the stub viewport (drag is small-layout only, resize large-layout only). */
    setViewport: (w, h) => { ctx.innerWidth = w; ctx.innerHeight = h; },
    /** The window crossed a width: run what overlay.js listens for (ADR-097 §6). */
    fireMedia: () => { for (const fn of mediaListeners) fn({ matches: false }); },
    setRootFontSize: (px) => { ctx.rootFontSize = `${px}px`; },
    trapCalls,
    inertCalls,
    getTrapCleanupCount: () => trapCleanupCount,
    classes,
  };
}

const ESC = { key: "Escape", preventDefault() {} };

// ── open ─────────────────────────────────────────────────────────────────────

test("open: shows panel + scrim, delegates inert/trap, sets aria, runs onOpen", () => {
  const env = makeEnv();
  const panel = new env.StubEl();
  const scrim = new env.StubEl();
  panel.hidden = true;
  scrim.hidden = true;
  const trigger = new env.StubEl();
  trigger.setAttribute("id", "trg");
  let opened = 0;
  const ov = env.createOverlay({
    panel, scrim, inertSelectors: "main", ariaExpanded: "#trg",
    onOpen: () => { opened++; },
  });

  ov.open();

  assert.equal(panel.hidden, false);
  assert.equal(scrim.hidden, false);
  assert.deepEqual(env.inertCalls[0], [true, "main"]);
  assert.equal(env.trapCalls[0], panel);
  assert.equal(trigger.getAttribute("aria-expanded"), "true");
  assert.equal(opened, 1);
  assert.equal(ov.isOpen, true);
});

test("open: initial focus runs on the next frame, not synchronously", () => {
  const env = makeEnv();
  const panel = new env.StubEl();
  const input = new env.StubEl("input");
  panel.appendChild(input);
  const ov = env.createOverlay({ panel, initialFocus: () => input });

  ov.open();
  assert.equal(input.focusCount, 0); // deferred

  env.flushRaf();
  assert.equal(input.focusCount, 1);
  assert.equal(env.getActive(), input);
});

test("open: closing before the next frame cancels the initial focus (known-issues §129)", () => {
  const env = makeEnv();
  const panel = new env.StubEl();
  const input = new env.StubEl("input");
  const trigger = new env.StubEl("button");
  panel.appendChild(input);
  const ov = env.createOverlay({ panel, initialFocus: () => input });

  ov.open(trigger);
  ov.close();
  env.flushRaf();
  assert.equal(input.focusCount, 0);
  assert.equal(env.getActive(), trigger);
});

test("open: close and reopen before the next frame focuses once, from the reopen's frame", () => {
  const env = makeEnv();
  const panel = new env.StubEl();
  const input = new env.StubEl("input");
  panel.appendChild(input);
  const ov = env.createOverlay({ panel, initialFocus: () => input });

  ov.open();
  ov.close();
  ov.open();
  env.flushRaf();
  assert.equal(input.focusCount, 1);
});

// ── close ──────────────────────────────────────────────────────────────────

test("close: hides, inert off, trap cleanup, aria false, restores focus, onClose first", () => {
  const env = makeEnv();
  const prev = new env.StubEl();
  const panel = new env.StubEl();
  const scrim = new env.StubEl();
  const trigger = new env.StubEl();
  trigger.setAttribute("id", "t");
  env.setActive(prev); // focused before open → restore target

  const order = [];
  const ov = env.createOverlay({
    panel, scrim, inertSelectors: "main", ariaExpanded: "#t",
    onClose: () => order.push("onClose"),
  });
  ov.open();
  // Record focus-restore ordering relative to onClose.
  const realFocus = prev.focus.bind(prev);
  prev.focus = () => { order.push("focus"); realFocus(); };

  ov.close();

  assert.equal(panel.hidden, true);
  assert.equal(scrim.hidden, true);
  assert.deepEqual(env.inertCalls.at(-1), [false, "main"]);
  assert.equal(env.getTrapCleanupCount(), 1);
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  assert.equal(ov.isOpen, false);
  assert.deepEqual(order, ["onClose", "focus"]); // onClose before focus restore
  assert.equal(env.getActive(), prev);
});

// ── escape ───────────────────────────────────────────────────────────────────

test("escape: closeOnEsc=true closes and then detaches the keydown listener", () => {
  const env = makeEnv();
  const panel = new env.StubEl();
  const ov = env.createOverlay({ panel, closeOnEsc: true });

  ov.open();
  assert.equal(env.document._listenerCount("keydown"), 1);
  env.document._dispatch("keydown", ESC);
  assert.equal(ov.isOpen, false);
  assert.equal(panel.hidden, true);
  assert.equal(env.document._listenerCount("keydown"), 0); // removed on close
});

test("escape: non-Escape keys are ignored", () => {
  const env = makeEnv();
  const panel = new env.StubEl();
  const ov = env.createOverlay({ panel, closeOnEsc: true });
  ov.open();
  env.document._dispatch("keydown", { key: "a", preventDefault() {} });
  assert.equal(ov.isOpen, true);
});

test("escape: closeOnEsc defaults off — no keydown listener, Escape ignored", () => {
  const env = makeEnv();
  const panel = new env.StubEl();
  const ov = env.createOverlay({ panel }); // closeOnEsc omitted → false
  ov.open();
  assert.equal(env.document._listenerCount("keydown"), 0);
  env.document._dispatch("keydown", ESC);
  assert.equal(ov.isOpen, true);
});

// ── outside click ────────────────────────────────────────────────────────────

/** A click whose dispatch path (`composedPath()`) is fixed when it is sent, like a browser's. */
const clickOn = (target, path) => ({ target, composedPath: () => path });

test("outside click: attaches next frame; inside and ignored targets stay open", () => {
  const env = makeEnv();
  const panel = new env.StubEl();
  const child = new env.StubEl();
  panel.appendChild(child);
  const trigger = new env.StubEl();
  trigger.setAttribute("id", "tg");
  const outside = new env.StubEl();

  const ov = env.createOverlay({ panel, closeOnOutside: true, outsideIgnore: "#tg" });
  ov.open();
  assert.equal(env.document._listenerCount("click"), 0); // deferred
  env.flushRaf();
  assert.equal(env.document._listenerCount("click"), 1);

  env.document._dispatch("click", clickOn(child, [child, panel]));   // inside
  assert.equal(ov.isOpen, true);
  env.document._dispatch("click", clickOn(trigger, [trigger])); // ignored trigger
  assert.equal(ov.isOpen, true);
  env.document._dispatch("click", clickOn(outside, [outside])); // truly outside
  assert.equal(ov.isOpen, false);
  assert.equal(env.document._listenerCount("click"), 0); // removed on close
});

test("outside click: close and reopen before the next frame attaches one listener, removed on close", () => {
  const env = makeEnv();
  const panel = new env.StubEl();
  const ov = env.createOverlay({ panel, closeOnOutside: true });
  ov.open();
  ov.close();
  ov.open();
  env.flushRaf();
  assert.equal(env.document._listenerCount("click"), 1);
  ov.close();
  assert.equal(env.document._listenerCount("click"), 0);
});

test("outside click: a node the click re-rendered out of the panel still counts as inside (dispatch path)", () => {
  const env = makeEnv();
  const panel = new env.StubEl();
  const gone = new env.StubEl();   // pressed inside, then removed by the panel's own click handler
  const ov = env.createOverlay({ panel, closeOnOutside: true });
  ov.open();
  env.flushRaf();
  assert.equal(panel.contains(gone), false);
  env.document._dispatch("click", clickOn(gone, [gone, panel]));
  assert.equal(ov.isOpen, true);
});

test("modal: false leaves the background usable — no inert, no focus trap, no outside-click close (ADR-058 §3)", () => {
  const env = makeEnv();
  const panel = new env.StubEl();
  const outside = new env.StubEl();
  const trigger = new env.StubEl();
  trigger.setAttribute("id", "drop");
  const ov = env.createOverlay({ panel, modal: false, inertSelectors: "main", closeOnOutside: true, ariaExpanded: "#drop" });

  ov.open();
  env.flushRaf();
  assert.equal(panel.hidden, false);
  assert.equal(trigger.getAttribute("aria-expanded"), "true");
  assert.deepEqual(env.inertCalls, []);
  assert.deepEqual(env.trapCalls, []);
  assert.equal(env.document._listenerCount("click"), 0);
  env.document._dispatch("click", clickOn(outside, [outside]));
  assert.equal(ov.isOpen, true);

  ov.close();
  assert.equal(panel.hidden, true);
  assert.deepEqual(env.inertCalls, []);   // nothing to undo
  assert.equal(env.getTrapCleanupCount(), 0);
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
});

test("modal: a function is read at each open, and close undoes only what that open did", () => {
  const env = makeEnv();
  const panel = new env.StubEl();
  let large = false;
  const ov = env.createOverlay({ panel, modal: () => large, inertSelectors: "main" });

  ov.open();
  large = true;   // the layout changes while open: close must not lift an inert that open never set
  ov.close();
  assert.deepEqual(env.inertCalls, []);
  assert.equal(env.getTrapCleanupCount(), 0);

  ov.open();
  assert.deepEqual(env.inertCalls, [[true, "main"]]);
  assert.equal(env.trapCalls.length, 1);
  large = false;
  ov.close();
  assert.deepEqual(env.inertCalls, [[true, "main"], [false, "main"]]);
  assert.equal(env.getTrapCleanupCount(), 1);
});

// ── misc ─────────────────────────────────────────────────────────────────────

test("idempotency: re-open / re-close are no-ops", () => {
  const env = makeEnv();
  const panel = new env.StubEl();
  const ov = env.createOverlay({ panel });
  ov.open();
  ov.open(); // no-op
  assert.equal(env.trapCalls.length, 1);
  ov.close();
  ov.close(); // no-op
  assert.equal(env.getTrapCleanupCount(), 1);
});

test("rootClass: toggled on <html> across open/close", () => {
  const env = makeEnv();
  const panel = new env.StubEl();
  const ov = env.createOverlay({ panel, rootClass: "sheet-open" });
  ov.open();
  assert.equal(env.classes.has("sheet-open"), true);
  ov.close();
  assert.equal(env.classes.has("sheet-open"), false);
});

test("returnFocus: explicit element wins over pre-open active element", () => {
  const env = makeEnv();
  const panel = new env.StubEl();
  const target = new env.StubEl();
  const other = new env.StubEl();
  env.setActive(other);
  const ov = env.createOverlay({ panel, returnFocus: target });
  ov.open();
  ov.close();
  assert.equal(env.getActive(), target);
});

test("returnFocus: false skips restore entirely", () => {
  const env = makeEnv();
  const panel = new env.StubEl();
  const other = new env.StubEl();
  const ov = env.createOverlay({ panel, returnFocus: false });
  ov.open();
  env.setActive(other);
  ov.close();
  assert.equal(env.getActive(), other); // untouched
});

test("open(arg): explicit return-focus argument overrides the default capture", () => {
  const env = makeEnv();
  const panel = new env.StubEl();
  const prev = new env.StubEl();
  const explicit = new env.StubEl();
  env.setActive(prev);
  const ov = env.createOverlay({ panel }); // returnFocus default true
  ov.open(explicit);
  ov.close();
  assert.equal(env.getActive(), explicit);
});

// ── closeTransition (animated / async dismiss) ───────────────────────────────

test("closeTransition: defers panel hide to finalizeHide; cleanup is immediate", () => {
  const env = makeEnv();
  const panel = new env.StubEl();
  const scrim = new env.StubEl();
  /** @type {(() => void) | null} */
  let finalize = null;
  const ov = env.createOverlay({
    panel, scrim, inertSelectors: "main",
    closeTransition: (_panel, done) => { finalize = done; }, // capture, don't call yet
  });
  ov.open();
  ov.close();
  // Logical close ran immediately…
  assert.equal(scrim.hidden, true);
  assert.deepEqual(env.inertCalls.at(-1), [false, "main"]);
  assert.equal(env.getTrapCleanupCount(), 1);
  assert.equal(ov.isOpen, false);
  // …but the panel is still visible while the exit animation plays.
  assert.equal(panel.hidden, false);
  // Animation end → finalize hides it.
  /** @type {() => void} */ (finalize)();
  assert.equal(panel.hidden, true);
});

test("closeTransition: re-open before finalizeHide cancels the pending hide", () => {
  const env = makeEnv();
  const panel = new env.StubEl();
  /** @type {(() => void) | null} */
  let finalize = null;
  const ov = env.createOverlay({
    panel,
    closeTransition: (_panel, done) => { finalize = done; },
  });
  ov.open();
  ov.close();
  assert.equal(panel.hidden, false); // deferred
  ov.open(); // re-open mid-animation
  assert.equal(ov.isOpen, true);
  /** @type {() => void} */ (finalize)(); // stale finalize from the cancelled close
  assert.equal(panel.hidden, false); // NOT hidden — the re-open won
});

// ── closeAllOverlays (route() dismiss-on-navigation, ADR-034 PR5b) ───────────

test("closeAllOverlays: closes every open overlay (full unwind) + force-hides panel", () => {
  const env = makeEnv();
  const a = new env.StubEl();
  const b = new env.StubEl();
  const ovA = env.createOverlay({ panel: a, inertSelectors: "main" });
  const ovB = env.createOverlay({ panel: b });
  ovA.open();
  ovB.open();
  env.closeAllOverlays();
  assert.equal(ovA.isOpen, false);
  assert.equal(ovB.isOpen, false);
  assert.equal(a.hidden, true);
  assert.equal(b.hidden, true);
});

test("followsAudio: anyOverlayShown은 기본으로 세고, exceptFollowsAudio면 빼고 센다", () => {
  const env = makeEnv();
  const sheet = new env.StubEl();
  const other = new env.StubEl();
  const ovSheet = env.createOverlay({ panel: sheet, followsAudio: true });
  const ovOther = env.createOverlay({ panel: other });
  ovSheet.open();
  assert.equal(env.anyOverlayShown(), true);
  assert.equal(env.anyOverlayShown({ exceptFollowsAudio: true }), false);
  ovOther.open();
  assert.equal(env.anyOverlayShown(), true);
  assert.equal(env.anyOverlayShown({ exceptFollowsAudio: true }), true);
});

test("exceptPanel: anyOverlayShown은 그 판 하나만 빼고 센다 — 업데이트 모달은 자동 업데이트를 미루지 않는다(ADR-075 §2)", () => {
  const env = makeEnv();
  const update = new env.StubEl();
  const other = new env.StubEl();
  const ovUpdate = env.createOverlay({ panel: update });
  const ovOther = env.createOverlay({ panel: other });
  ovUpdate.open();
  assert.equal(env.anyOverlayShown(), true);
  assert.equal(env.anyOverlayShown({ exceptPanel: update }), false);
  ovOther.open();
  assert.equal(env.anyOverlayShown({ exceptPanel: update }), true);
});

test("closeAllOverlays: keepFollowsAudio는 followsAudio 시트만 남기고 나머지를 닫는다", () => {
  const env = makeEnv();
  const sheet = new env.StubEl();
  const other = new env.StubEl();
  const ovSheet = env.createOverlay({ panel: sheet, followsAudio: true });
  const ovOther = env.createOverlay({ panel: other });
  ovSheet.open();
  ovOther.open();
  env.closeAllOverlays({ keepFollowsAudio: true });
  assert.equal(ovSheet.isOpen, true);
  assert.equal(sheet.hidden, false);
  assert.equal(ovOther.isOpen, false);
  assert.equal(other.hidden, true);
  env.closeAllOverlays();
  assert.equal(ovSheet.isOpen, false);
  assert.equal(sheet.hidden, true);
});

// The bug Bugbot caught (PR #227): force-hide must key off panel VISIBILITY, not
// isOpen. closeTransition overlays (cite sheet / drawer) set isOpen=false on
// close() but keep the panel visible until the exit animation finalizes — so a
// navigation mid-dismiss left them lingering when the force-hide was gated on
// isOpen.
test("closeAllOverlays: force-hides an animated panel mid-dismiss (isOpen already false)", () => {
  const env = makeEnv();
  const panel = new env.StubEl();
  /** @type {(() => void) | null} */
  let finalize = null;
  const ov = env.createOverlay({
    panel,
    closeTransition: (_p, done) => { finalize = done; }, // capture, never finalize
  });
  ov.open();
  ov.close(); // logical close: isOpen=false, panel deferred-visible
  assert.equal(ov.isOpen, false);
  assert.equal(panel.hidden, false); // still visible (animation in flight)
  env.closeAllOverlays(); // navigation lands mid-dismiss
  assert.equal(panel.hidden, true); // force-hidden so it doesn't linger over the next view
});

test("closeAllOverlays: onNavigateAway runs instead of the force-hide, open or mid-dismiss, and the exit finishes over the new view (ADR-058 §3)", () => {
  const env = makeEnv();
  const panel = new env.StubEl();
  /** @type {(() => void) | null} */
  let finalize = null;
  let away = 0;
  const ov = env.createOverlay({ panel, onNavigateAway: () => { away++; }, closeTransition: (_p, done) => { finalize = done; } });
  ov.open();
  env.closeAllOverlays();   // open: close() runs, then the hook
  assert.equal(ov.isOpen, false);
  assert.equal(panel.hidden, false);   // still folding away
  assert.equal(away, 1);
  env.closeAllOverlays();   // mid-dismiss (a normal close the reader made just before leaving): the hook again, no force-hide
  assert.equal(away, 2);
  assert.equal(panel.hidden, false);
  /** @type {() => void} */ (/** @type {unknown} */ (finalize))();
  assert.equal(panel.hidden, true);
  env.closeAllOverlays();   // hidden: nothing to settle
  assert.equal(away, 2);
});

test("closeAllOverlays({ keepNonBlocking }): a same-address redraw leaves an open non-blocking overlay open and closes the rest (ADR-058 §3)", () => {
  const env = makeEnv();
  const drop = new env.StubEl();
  const sheet = new env.StubEl();
  let away = 0;
  const dropOv = env.createOverlay({ panel: drop, modal: false, onNavigateAway: () => { away++; } });
  const sheetOv = env.createOverlay({ panel: sheet, modal: false });
  const blocking = env.createOverlay({ panel: new env.StubEl() });
  dropOv.open();
  sheetOv.open();
  env.closeAllOverlays({ keepNonBlocking: true });
  assert.equal(dropOv.isOpen && sheetOv.isOpen, true);
  assert.equal(drop.hidden, false);
  assert.equal(away, 0);
  blocking.open();   // closes the non-blocking ones (one layer at a time)
  env.closeAllOverlays({ keepNonBlocking: true });
  assert.equal(blocking.isOpen, false);
  dropOv.open();
  env.closeAllOverlays();   // a real navigation still closes it (no exit animation here, so no hook either)
  assert.equal(dropOv.isOpen, false);
  assert.equal(drop.hidden, true);
});

test("closeAllOverlays({ keepNonBlocking }): a non-blocking panel mid-dismiss finishes its own exit, without onNavigateAway (ADR-058 §3)", () => {
  const env = makeEnv();
  const drop = new env.StubEl();
  /** @type {(() => void) | null} */
  let finalize = null;
  let away = 0;
  const dropOv = env.createOverlay({ panel: drop, modal: false, onNavigateAway: () => { away++; }, closeTransition: (_p, done) => { finalize = done; } });
  dropOv.open();
  dropOv.close();   // folding up
  env.closeAllOverlays({ keepNonBlocking: true });   // a same-address redraw lands mid-fold
  assert.equal(away, 0);
  assert.equal(drop.hidden, false);
  /** @type {() => void} */ (/** @type {unknown} */ (finalize))();
  assert.equal(drop.hidden, true);
});

test("closeAllOverlays({ keepNonBlocking }): 닫히는 중인 창은 움직임을 끝까지 마친다. 다시 그리기는 마지막 창이 닫힌 바로 뒤에 온다(ADR-041 §8)", () => {
  const env = makeEnv();
  const panel = new env.StubEl();
  /** @type {(() => void) | null} */
  let finalize = null;
  const ov = env.createOverlay({ panel, closeTransition: (_p, done) => { finalize = done; } });
  ov.open();
  ov.close();
  env.closeAllOverlays({ keepNonBlocking: true });
  assert.equal(panel.hidden, false);
  /** @type {() => void} */ (/** @type {unknown} */ (finalize))();
  assert.equal(panel.hidden, true);
});

test("whenNoOverlayOpen: an open non-blocking overlay does not hold the work back (ADR-058 §3)", async () => {
  const env = makeEnv();
  const dropOv = env.createOverlay({ panel: new env.StubEl(), modal: false });
  const modalOv = env.createOverlay({ panel: new env.StubEl(), modal: () => true });
  const ran = [];
  dropOv.open();
  assert.equal(env.anyOverlayOpen(), false);
  env.whenNoOverlayOpen(() => ran.push("now"));
  assert.deepStrictEqual(ran, ["now"]);
  modalOv.open();
  assert.equal(env.anyOverlayOpen(), true);
  env.whenNoOverlayOpen(() => ran.push("later"));
  assert.deepStrictEqual(ran, ["now"]);
  modalOv.close();
  await Promise.resolve();
  assert.deepStrictEqual(ran, ["now", "later"]);
});

test("whenNoOverlayOpen({ exceptStaying }): a blocking overlay a redraw keeps open does not hold the redraw back (ADR-041 §8)", async () => {
  const env = makeEnv();
  // 큰 화면의 설정처럼 뒤를 막지만 같은 주소를 다시 그려도 닫히지 않는 창
  const stayOv = env.createOverlay({ panel: new env.StubEl(), modal: () => true, staysOnNavigate: () => true });
  const modalOv = env.createOverlay({ panel: new env.StubEl(), modal: () => true });
  const ran = [];
  stayOv.open();
  assert.equal(env.anyOverlayOpen(), true);
  assert.equal(env.anyOverlayOpen({ exceptStaying: true }), false);
  env.whenNoOverlayOpen(() => ran.push("redraw"), { exceptStaying: true });
  env.whenNoOverlayOpen(() => ran.push("plain"));
  assert.deepStrictEqual(ran, ["redraw"]);   // the plain one still waits for every blocking window
  modalOv.open();
  assert.equal(env.anyOverlayOpen({ exceptStaying: true }), true);
  env.whenNoOverlayOpen(() => ran.push("after dialog"), { exceptStaying: true });
  modalOv.close();
  await Promise.resolve();
  assert.deepStrictEqual(ran, ["redraw", "after dialog"]);
  stayOv.close();
  await Promise.resolve();
  assert.deepStrictEqual(ran, ["redraw", "after dialog", "plain"]);
});

test("open: a blocking overlay closes an open non-blocking one first, which hands focus back before the capture (ADR-058 §3)", () => {
  const env = makeEnv();
  const drop = new env.StubEl();
  const sheet = new env.StubEl();
  const chip = new env.StubEl();
  const icon = new env.StubEl();
  const order = [];
  const dropOv = env.createOverlay({ panel: drop, modal: false, onClose: () => { order.push("drop closed"); env.setActive(icon); } });
  const sheetOv = env.createOverlay({ panel: sheet, inertSelectors: "main" });
  const otherDrop = env.createOverlay({ panel: new env.StubEl(), modal: false });
  dropOv.open();
  otherDrop.open();   // two non-blocking ones stay open together
  assert.equal(dropOv.isOpen && otherDrop.isOpen, true);
  env.setActive(chip);
  sheetOv.open();
  assert.equal(dropOv.isOpen, false);
  assert.equal(otherDrop.isOpen, false);
  assert.deepEqual(order, ["drop closed"]);
  sheetOv.close();
  assert.equal(env.getActive(), icon);   // the sheet returns focus to where the closing drop left it
  // A non-blocking open leaves a blocking one alone
  sheetOv.open();
  dropOv.open();
  assert.equal(sheetOv.isOpen, true);
});

test("closeAllOverlays: leaves an already-hidden, never-opened overlay untouched", () => {
  const env = makeEnv();
  const panel = new env.StubEl();
  panel.hidden = true; // overlays ship hidden until first open
  env.createOverlay({ panel });
  env.closeAllOverlays();
  assert.equal(panel.hidden, true);
});

test("closeAllOverlays: skips detached panels (per-open-rebuilt overlays) without closing them", () => {
  const env = makeEnv();
  const stale = new env.StubEl();
  const live = new env.StubEl();
  const ovStale = env.createOverlay({ panel: stale });
  const ovLive = env.createOverlay({ panel: live });
  ovStale.open();
  ovLive.open();
  stale.isConnected = false; // its element was replaced in the DOM
  env.closeAllOverlays();
  // Detached entry is pruned + skipped (not closed); the live overlay still closes.
  assert.equal(ovStale.isOpen, true);
  assert.equal(ovLive.isOpen, false);
  assert.equal(live.hidden, true);
  // Pruned: a second pass is a no-op that doesn't revisit the stale entry.
  env.closeAllOverlays();
  assert.equal(ovLive.isOpen, false);
});

// ── attachSheetDrag (bottom-sheet drag-to-dismiss) ───────────────────────────

/**
 * Drive one drag gesture: pointerdown at startClientY (sheet at restH), move to
 * endClientY, release. Returns the sheet so the caller can assert height/close.
 */
function dragGesture(env, { restH = 500, startClientY, endClientY, onClose, maxRatio, fitContent }) {
  const handle = new env.StubEl();
  const sheet = new env.StubEl();
  sheet._baseH = restH;
  /** @type {{ onClose: () => void, maxRatio?: number, fitContent?: boolean }} */
  const opts = { onClose };
  if (maxRatio !== undefined) opts.maxRatio = maxRatio;
  if (fitContent !== undefined) opts.fitContent = fitContent;
  env.attachSheetDrag(handle, sheet, opts);
  handle._dispatch("pointerdown", { clientY: startClientY, pointerId: 1, preventDefault() {} });
  handle._dispatch("pointermove", { clientY: endClientY });
  handle._dispatch("pointerup", {});
  return { handle, sheet };
}

test("attachSheetDrag: release below the close threshold fires onClose", () => {
  const env = makeEnv(); // vh 800 → close < 160px
  let closed = 0;
  // restH 500, drag down 450px → 50px (< 160) → close.
  dragGesture(env, { restH: 500, startClientY: 300, endClientY: 750, onClose: () => { closed++; } });
  assert.equal(closed, 1);
});

test("attachSheetDrag: release in the snap range snaps to 30vh, no close", () => {
  const env = makeEnv(); // vh 800 → snap-min band [160, 240)
  let closed = 0;
  // restH 500, drag down 300px → 200px (in [160,240)) → snap-min.
  const { sheet } = dragGesture(env, { restH: 500, startClientY: 300, endClientY: 600, onClose: () => { closed++; } });
  assert.equal(closed, 0);
  assert.equal(sheet.style.height, "240px"); // 0.3 · 800
});

test("attachSheetDrag: release tall stays where dropped, no close", () => {
  const env = makeEnv();
  let closed = 0;
  // restH 500, drag down 100px → 400px (≥ 240) → stay.
  const { sheet } = dragGesture(env, { restH: 500, startClientY: 300, endClientY: 400, onClose: () => { closed++; } });
  assert.equal(closed, 0);
  assert.equal(sheet.style.height, "400px");
});

test("attachSheetDrag: height is clamped to maxRatio·vh while dragging up", () => {
  const env = makeEnv(); // vh 800, default maxRatio 0.9 → cap 720
  // restH 500, drag up 700px → would be 1200, clamped to 720.
  const { sheet } = dragGesture(env, { restH: 500, startClientY: 700, endClientY: 0, onClose: () => {} });
  assert.equal(sheet.style.height, "720px");
});

test("attachSheetDrag: custom maxRatio caps the dragged height", () => {
  const env = makeEnv(); // vh 800, maxRatio 0.5 → cap 400
  const { sheet } = dragGesture(env, { restH: 300, startClientY: 700, endClientY: 0, onClose: () => {}, maxRatio: 0.5 });
  assert.equal(sheet.style.height, "400px");
});

test("attachSheetDrag: fitContent clears the dragged height on a release that does not close (the player sheet)", () => {
  const env = makeEnv(); // vh 800
  let closed = 0;
  const onClose = () => { closed++; };
  // A short drag down (500 → 440, stay range), into the snap range (→ 200) and up (→ 700): back to the content's height.
  for (const endClientY of [360, 600, 100]) {
    const { sheet } = dragGesture(env, { restH: 500, startClientY: 300, endClientY, onClose, fitContent: true });
    assert.equal(sheet.style.height, "");
    assert.equal(sheet.offsetHeight, 500);
  }
  assert.equal(closed, 0);
  // Below 20vh it still closes.
  dragGesture(env, { restH: 500, startClientY: 300, endClientY: 750, onClose, fitContent: true });
  assert.equal(closed, 1);
});

test("attachSheetDrag: large layout (≥700×600) pointerdown is a no-op", () => {
  const env = makeEnv();
  env.setViewport(1000, 800); // large layout
  let closed = 0;
  const handle = new env.StubEl();
  const sheet = new env.StubEl();
  sheet._baseH = 500;
  env.attachSheetDrag(handle, sheet, { onClose: () => { closed++; } });
  handle._dispatch("pointerdown", { clientY: 300, pointerId: 1, preventDefault() {} });
  handle._dispatch("pointermove", { clientY: 750 }); // no listener registered
  handle._dispatch("pointerup", {});
  assert.equal(closed, 0);
  assert.equal(sheet.style.height, undefined); // never touched
});

// ── attachSheetResize (large-layout side-panel width) ─────────────────────────────

test("attachSheetResize: large-layout drag-left widens within clamp", () => {
  const env = makeEnv();
  env.setViewport(1200, 800); // large layout → cap 0.85·1200 = 1020
  const handle = new env.StubEl();
  const sheet = new env.StubEl();
  sheet._baseW = 400;
  env.attachSheetResize(handle, sheet);
  handle._dispatch("pointerdown", { clientX: 900, pointerId: 1, preventDefault() {} });
  handle._dispatch("pointermove", { clientX: 700 }); // drag left 200 → 600
  assert.equal(sheet.style.width, "600px");
});

test("attachSheetResize: width is clamped to the [minWidth, maxRatio·vw] band", () => {
  const env = makeEnv();
  env.setViewport(1000, 800); // cap 850, floor 13.3rem = 239.4px at the default 18px
  const handle = new env.StubEl();
  const sheet = new env.StubEl();
  sheet._baseW = 300;
  env.attachSheetResize(handle, sheet);
  handle._dispatch("pointerdown", { clientX: 500, pointerId: 1, preventDefault() {} });
  handle._dispatch("pointermove", { clientX: 1200 }); // drag right far → below floor → 239.4
  assert.equal(sheet.style.width, "239.4px");
  handle._dispatch("pointermove", { clientX: -1000 }); // drag left far → above cap → 850
  assert.equal(sheet.style.width, "850px");
});

test("attachSheetResize: the floor follows the font-size setting, read at each drag (ADR-055 §1)", () => {
  const env = makeEnv();
  env.setViewport(1000, 800);
  const handle = new env.StubEl();
  const sheet = new env.StubEl();
  sheet._baseW = 400;
  env.attachSheetResize(handle, sheet);
  for (const [font, floor] of [[24, 13.3 * 24], [16, 13.3 * 16]]) {
    env.setRootFontSize(font); // changed between two drags, as the settings popover does
    handle._dispatch("pointerdown", { clientX: 500, pointerId: 1, preventDefault() {} });
    handle._dispatch("pointermove", { clientX: 1200 });
    assert.ok(Math.abs(parseFloat(sheet.style.width) - floor) < 1e-6, `${font}px: ${sheet.style.width}`);
    handle._dispatch("pointerup", {});
  }
});

test("attachSheetResize: small layout (<700px wide) pointerdown is a no-op", () => {
  const env = makeEnv();
  env.setViewport(400, 800); // small layout
  const handle = new env.StubEl();
  const sheet = new env.StubEl();
  sheet._baseW = 400;
  env.attachSheetResize(handle, sheet);
  handle._dispatch("pointerdown", { clientX: 300, pointerId: 1, preventDefault() {} });
  handle._dispatch("pointermove", { clientX: 100 });
  assert.equal(sheet.style.width, undefined);
});

// ── whenNoOverlayOpen ────────────────────────────────────────────────────────

test("whenNoOverlayOpen: 열린 창이 없으면 바로 실행하고, 있으면 마지막 창이 닫힌 뒤에 실행한다(ADR-041 §6)", async () => {
  const env = makeEnv();
  const a = env.createOverlay({ panel: new env.StubEl("div") });
  const b = env.createOverlay({ panel: new env.StubEl("div") });
  const ran = [];
  env.whenNoOverlayOpen(() => ran.push("now"));
  assert.deepStrictEqual(ran, ["now"]);
  a.open();
  b.open();
  env.whenNoOverlayOpen(() => ran.push("later"));
  a.close();
  await Promise.resolve();
  assert.deepStrictEqual(ran, ["now"]);   // b가 아직 열려 있다
  b.close();
  await Promise.resolve();
  assert.deepStrictEqual(ran, ["now", "later"]);
  // 한 번만 실행한다
  a.open();
  a.close();
  await Promise.resolve();
  assert.deepStrictEqual(ran, ["now", "later"]);
});

// ── The large layout's floating right panel (ADR-097) ───────────────────────

test("sidePanel: 1180px and wider is the second column — no scrim, no inert, no trap, a region, the root docked", () => {
  const env = makeEnv();
  env.setViewport(1280, 800);
  const panel = new env.StubEl();
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  const scrim = new env.StubEl();
  scrim.hidden = true;
  const ov = env.createOverlay({ panel, scrim, inertSelectors: "main", closeOnOutside: true, sidePanel: { cover: true } });

  ov.open();
  env.flushRaf();
  assert.equal(ov.sideMode, "dock");
  assert.equal(panel.dataset.sideMode, "dock");
  assert.equal(panel.getAttribute("role"), "region");
  assert.equal(panel.getAttribute("aria-modal"), null);
  assert.equal(scrim.hidden, true);
  assert.deepEqual(env.inertCalls, []);
  assert.deepEqual(env.trapCalls, []);
  assert.equal(env.document._listenerCount("click"), 0);   // a press beside it does not close it
  assert.ok(env.classes.has("side-docked"));

  ov.close();
  assert.ok(!env.classes.has("side-docked"));
  assert.equal(ov.sideMode, null);
});

test("sidePanel: without two columns `cover` decides — a covering panel is a modal dialog, the other floats", () => {
  const env = makeEnv();
  env.setViewport(820, 1180);
  const covering = new env.StubEl();
  const shared = env.createOverlay({ panel: covering, sidePanel: { cover: true } });
  shared.open();
  assert.equal(shared.sideMode, "cover");
  assert.equal(covering.getAttribute("role"), "dialog");
  assert.equal(covering.getAttribute("aria-modal"), "true");
  // No scrim of its own: the shared one, and the sheets' inert list.
  const shade = env.document.body._children.find((c) => c.className === "side-panel-scrim");
  assert.ok(shade && shade.hidden === false);
  assert.deepEqual(env.inertCalls.at(-1), [true, "#sticky-group, main#app"]);
  assert.equal(env.trapCalls.at(-1), covering);
  assert.ok(!env.classes.has("side-docked"));
  shared.close();
  assert.equal(shade.hidden, true);
  assert.deepEqual(env.inertCalls.at(-1), [false, "#sticky-group, main#app"]);

  const floating = new env.StubEl();
  const ov = env.createOverlay({ panel: floating, sidePanel: { cover: false } });
  const inertBefore = env.inertCalls.length;
  ov.open();
  assert.equal(ov.sideMode, "float");
  assert.equal(floating.getAttribute("role"), "region");
  assert.equal(env.inertCalls.length, inertBefore);
});

test("sidePanel: two right panels stand in one column, the later below; a third closes the first opened (ADR-106 §4, §5)", () => {
  const env = makeEnv();
  env.setViewport(1280, 800);
  const pa = new env.StubEl(), pb = new env.StubEl(), pc = new env.StubEl();
  const a = env.createOverlay({ panel: pa, sidePanel: { cover: false } });
  const b = env.createOverlay({ panel: pb, sidePanel: { cover: true } });
  const c = env.createOverlay({ panel: pc, sidePanel: { cover: false } });
  a.open();
  assert.equal(pa.dataset.dockCell, "full");
  b.open();
  assert.equal(a.isOpen, true);
  assert.equal(b.isOpen, true);
  assert.equal(pa.dataset.dockCell, "top");
  assert.equal(pb.dataset.dockCell, "bottom");
  assert.ok(env.classes.has("side-docked"));
  c.open();
  assert.equal(a.isOpen, false, "the first opened's cell");
  assert.equal(pc.dataset.dockCell, "top");
  assert.equal(pb.dataset.dockCell, "bottom");
});

test("sidePanel: under two columns one panel at a time — opening one closes the other (ADR-104 §7)", () => {
  const env = makeEnv();
  env.setViewport(1000, 800);
  const a = env.createOverlay({ panel: new env.StubEl(), sidePanel: { cover: false } });
  const b = env.createOverlay({ panel: new env.StubEl(), sidePanel: { cover: false } });
  a.open();
  b.open();
  assert.equal(a.isOpen, false);
  assert.equal(b.isOpen, true);
  // A covering panel opened over a floating one closes it too: it is no dialog holding the close back.
  const c = env.createOverlay({ panel: new env.StubEl(), sidePanel: { cover: true } });
  c.open();
  assert.equal(c.sideMode, "cover");
  assert.equal(b.isOpen, false);
  assert.equal(c.isOpen, true);
});

test("sidePanel: crossing 1180px with the panel open sets the mode again and blocks or frees the screen (ADR-097 §6)", () => {
  const env = makeEnv();
  env.setViewport(1180, 820);   // an iPad held sideways
  const panel = new env.StubEl();
  const close = new env.StubEl("button");
  panel.appendChild(close);
  const changes = [];
  const ov = env.createOverlay({
    panel, initialFocus: () => close, sidePanel: { cover: true, onLayoutChange: () => changes.push(ov.sideMode) },
  });
  ov.open();
  assert.equal(ov.sideMode, "dock");
  const outside = new env.StubEl("button");
  env.setActive(outside);

  env.setViewport(820, 1180);   // turned upright: it covers now
  env.fireMedia();
  assert.equal(ov.isOpen, true);
  assert.equal(ov.sideMode, "cover");
  assert.equal(panel.getAttribute("role"), "dialog");
  assert.equal(env.trapCalls.at(-1), panel);
  assert.equal(env.getActive(), close, "focus moves into the panel that now blocks the rest");
  assert.ok(!env.classes.has("side-docked"));

  env.setViewport(1180, 820);   // and back
  env.fireMedia();
  assert.equal(ov.sideMode, "dock");
  assert.equal(panel.getAttribute("role"), "region");
  assert.equal(env.getTrapCleanupCount(), 1);
  assert.deepEqual(env.inertCalls.at(-1)?.[0], false);
  assert.ok(env.classes.has("side-docked"));
  assert.deepEqual(changes, ["cover", "dock"]);
});

test("sidePanel: becoming the small layout leaves it to onLayoutChange; without one the panel is its sheet again", () => {
  const env = makeEnv();
  env.setViewport(1280, 800);
  let asked = 0;
  const settings = new env.StubEl();
  const s = env.createOverlay({ panel: settings, sidePanel: { cover: false, onLayoutChange: () => { asked++; s.close(); } } });
  s.open();
  env.setViewport(400, 800);
  env.fireMedia();
  assert.equal(asked, 1);
  assert.equal(s.isOpen, false);

  env.setViewport(1280, 800);
  const sheet = new env.StubEl();
  sheet.setAttribute("role", "dialog");
  sheet.setAttribute("aria-modal", "true");
  const c = env.createOverlay({ panel: sheet, sidePanel: { cover: false } });
  c.open();
  assert.equal(sheet.getAttribute("aria-modal"), null);
  env.setViewport(400, 800);
  env.fireMedia();
  assert.equal(c.isOpen, true);
  assert.equal(c.sideMode, null);
  assert.equal(sheet.dataset.sideMode, undefined);
  assert.equal(sheet.getAttribute("role"), "dialog");
  assert.equal(sheet.getAttribute("aria-modal"), "true");
  assert.equal(env.trapCalls.at(-1), sheet, "the phone's sheet traps focus as before");
});

test("sidePanel: asSheet keeps the large layout's bottom sheet (the citations on an upright tablet)", () => {
  const env = makeEnv();
  env.setViewport(820, 1180);
  const panel = new env.StubEl();
  const ov = env.createOverlay({ panel, sidePanel: { cover: false, asSheet: () => true } });
  ov.open();
  assert.equal(ov.sideMode, null);
  assert.equal(panel.dataset.sideMode, undefined);
});

test("sidePanel: a right panel kept as the large layout's sheet closes the popover of another (#1147)", () => {
  // The citations below two columns open as the sheet; a chip pressed from the keyboard gives the bookmark popover no
  // press outside it, and the blocking sheet would leave it hanging beside it.
  const env = makeEnv();
  env.setViewport(1000, 800);
  const { panel } = popoverPanel(env);
  const list = env.createOverlay({ panel, sidePanel: { cover: false, popover: () => true } });
  list.open();
  assert.equal(list.sideMode, "popover");
  const cite = env.createOverlay({ panel: new env.StubEl(), sidePanel: { cover: false, asSheet: () => true } });
  cite.open();
  assert.equal(cite.sideMode, null);
  assert.equal(list.isOpen, false, "the popover closes");
});

test("sidePanel: a panel turning into the sheet under a dialog takes no focus from the dialog (#1147)", () => {
  const env = makeEnv();
  env.setViewport(1280, 800);
  let narrow = false;
  const cite = env.createOverlay({ panel: new env.StubEl(), sidePanel: { cover: false, asSheet: () => narrow } });
  cite.open();
  assert.equal(cite.sideMode, "dock");
  const dialogPanel = new env.StubEl();
  const dialog = env.createOverlay({ panel: dialogPanel });
  dialog.open();
  assert.equal(cite.isOpen, true, "a dialog leaves the panel open (ADR-097 §9)");
  const field = new env.StubEl("input");
  env.setActive(field);
  narrow = true;
  env.fireMedia();
  assert.equal(cite.sideMode, null, "the sheet at once (ADR-097 §11)");
  assert.equal(env.getActive(), field, "focus stays in the dialog");
});

test("staysOnNavigate: a route change keeps the panel open while it says so", () => {
  const env = makeEnv();
  env.setViewport(1280, 800);
  let stays = true;
  const ov = env.createOverlay({ panel: new env.StubEl(), sidePanel: { cover: false }, staysOnNavigate: () => stays });
  ov.open();
  env.closeAllOverlays();
  assert.equal(ov.isOpen, true);
  stays = false;
  env.closeAllOverlays();
  assert.equal(ov.isOpen, false);
});

test("sidePanel: a dialog opened over a panel that does not block leaves it open (ADR-097 §9); a drop-down still closes", () => {
  const env = makeEnv();
  env.setViewport(1280, 800);
  const panel = env.createOverlay({ panel: new env.StubEl(), sidePanel: { cover: false } });
  const drop = env.createOverlay({ panel: new env.StubEl(), modal: false });
  panel.open();
  drop.open();
  const confirm = env.createOverlay({ panel: new env.StubEl() });
  confirm.open();
  assert.equal(panel.isOpen, true, "the right panel stays under the dialog");
  assert.equal(drop.isOpen, false, "a non-blocking drop-down is still one layer and closes (ADR-058 §3)");
});

test("returnFocusFallback: a button redrawn while the panel stayed open gets focus from the fallback", () => {
  const env = makeEnv();
  env.setViewport(1280, 800);
  const oldBtn = new env.StubEl("button");
  const newBtn = new env.StubEl("button");
  const ov = env.createOverlay({ panel: new env.StubEl(), sidePanel: { cover: false }, returnFocusFallback: () => newBtn });
  ov.open(oldBtn);
  oldBtn.isConnected = false;   // the route drew the screen again
  ov.close();
  assert.equal(env.getActive(), newBtn);
});

test("the large layout's player and a right panel stay open together (ADR-100 §6)", () => {
  const env = makeEnv();
  env.setViewport(1280, 800);
  const player = env.createOverlay({ panel: new env.StubEl(), modal: false, followsAudio: true, staysOnNavigate: () => true });
  const panel = env.createOverlay({ panel: new env.StubEl(), sidePanel: { cover: false } });
  player.open();
  panel.open();
  assert.equal(player.isOpen, true, "a panel does not close the player");
  panel.close();
  panel.open();
  player.close();
  player.open();
  assert.equal(panel.isOpen, true, "the player does not close a panel");
});

test("the large layout's player stays under a dialog; the phone's player sheet still closes (ADR-100 §7)", () => {
  const env = makeEnv();
  env.setViewport(1280, 800);
  let large = true;
  const player = env.createOverlay({ panel: new env.StubEl(), modal: false, followsAudio: true, staysOnNavigate: () => large });
  player.open();
  env.createOverlay({ panel: new env.StubEl() }).open();
  assert.equal(player.isOpen, true);
  large = false;
  env.createOverlay({ panel: new env.StubEl() }).open();
  assert.equal(player.isOpen, false);
});

test("setPlayerDocked: the PC's docked player takes the second column only while the window is two columns wide", () => {
  const env = makeEnv();
  env.setViewport(1280, 800);
  env.setPlayerDocked(true);
  assert.ok(env.classes.has("side-docked"));
  env.setViewport(1000, 800);
  env.fireMedia();
  assert.ok(!env.classes.has("side-docked"));
  env.setViewport(1280, 800);
  env.fireMedia();
  assert.ok(env.classes.has("side-docked"));
  env.setPlayerDocked(false);
  assert.ok(!env.classes.has("side-docked"));
});

// ── The right panel's exit (ADR-097 §11, issue #1045) ──

/** A stub panel that runs the exit animation `name` once the class `closing` is on it, as CSS does. */
function animatedPanel(env, closing = "side-panel-closing", name = "side-panel-out") {
  const panel = new env.StubEl();
  const cls = new Set();
  panel.classList = { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c) };
  panel.getAnimations = () => (cls.has(closing) ? [{ playState: "running", animationName: name }] : []);
  return { panel, cls };
}

test("sidePanel exit: a panel without its own closeTransition slides out inert, focus back at once, hidden at animationend", () => {
  const env = makeEnv();
  env.setViewport(1024, 768);
  const { panel, cls } = animatedPanel(env);
  panel.hidden = true;
  const opener = new env.StubEl();
  env.setActive(opener);
  const ov = env.createOverlay({ panel, sidePanel: { cover: false } });
  ov.open();
  env.flushRaf();
  assert.equal(panel.inert, false);
  ov.close();
  assert.equal(ov.isOpen, false);
  assert.equal(env.getActive(), opener);        // focus goes back now, not after the slide
  assert.equal(panel.hidden, false);            // still sliding out
  assert.equal(panel.inert, true);              // takes no press or focus meanwhile
  assert.ok(cls.has("side-panel-closing"));
  panel._dispatch("animationend", { target: new env.StubEl(), animationName: "side-panel-out" });   // an animation inside it
  assert.equal(panel.hidden, false);
  // Closed while it slid in: the cut entry sends its cancel, which is not the end of the exit.
  panel._dispatch("animationcancel", { target: panel, animationName: "side-panel-in" });
  assert.equal(panel.hidden, false);
  panel._dispatch("animationend", { target: panel, animationName: "side-panel-out" });
  assert.equal(panel.hidden, true);
  assert.equal(panel.inert, false);
  assert.ok(!cls.has("side-panel-closing"));
});

test("sidePanel exit: reopening while it slides out keeps it shown and pressable; the old exit no longer hides it", () => {
  const env = makeEnv();
  env.setViewport(1024, 768);
  const { panel, cls } = animatedPanel(env);
  const ov = env.createOverlay({ panel, sidePanel: { cover: false } });
  ov.open();
  ov.close();
  ov.open();
  assert.equal(panel.inert, false);
  assert.ok(!cls.has("side-panel-closing"));
  panel._dispatch("animationend", { target: panel, animationName: "side-panel-out" });
  assert.equal(panel.hidden, false);
  assert.equal(ov.isOpen, true);
});

test("sidePanel exit: without an animationend the fallback hides it; with no animation running it hides at once", async () => {
  const env = makeEnv();
  env.setViewport(1024, 768);
  const { panel } = animatedPanel(env);
  const ov = env.createOverlay({ panel, sidePanel: { cover: false } });
  ov.open();
  ov.close();
  assert.equal(panel.hidden, false);
  await new Promise((r) => setTimeout(r, 400));   // 250ms fallback (no CSS value in the stub) + 100ms
  assert.equal(panel.hidden, true);

  // Reduced motion: the class starts no animation, so nothing is waited for.
  const still = new env.StubEl();
  still.classList = { add() {}, remove() {}, contains: () => false };
  still.getAnimations = () => [];
  const ov2 = env.createOverlay({ panel: still, sidePanel: { cover: false } });
  ov2.open();
  ov2.close();
  assert.equal(still.hidden, true);
});

test("sidePanel exit: a panel with its own closeTransition keeps it, and is inert until it hides; the small layout's sheet is not", () => {
  const env = makeEnv();
  env.setViewport(1280, 800);
  const panel = new env.StubEl();
  /** @type {(() => void) | null} */
  let finish = null;
  const ov = env.createOverlay({ panel, sidePanel: { cover: false }, closeTransition: (_p, done) => { finish = done; } });
  ov.open();
  ov.close();
  assert.equal(panel.inert, true);
  assert.equal(panel.hidden, false);
  finish();
  assert.equal(panel.hidden, true);
  assert.equal(panel.inert, false);

  env.setViewport(400, 800);
  const sheet = new env.StubEl();
  const ov2 = env.createOverlay({ panel: sheet, sidePanel: { cover: false }, closeTransition: () => {} });
  ov2.open();
  ov2.close();
  assert.notEqual(sheet.inert, true);
});

// ── exitClass: the sheets' exit, played by the controller (ADR-032 「구현」 4) ──

/** A sheet with an exit class, on the small layout; `log` records what `onExited` saw. */
function exitSheet(env) {
  const { panel, cls } = animatedPanel(env, "sheet-closing", "drawer-out");
  const log = [];
  const ov = env.createOverlay({
    panel, modal: false, exitClass: "sheet-closing",
    onOpen: () => log.push("open"),
    onClose: () => log.push("close"),
    onExited: () => log.push(`exited hidden=${panel.hidden} closing=${cls.has("sheet-closing")} height=${panel.style.height}`),
  });
  const end = (target = panel, animationName = "drawer-out") => panel._dispatch("animationend", { target, animationName });
  return { panel, cls, log, ov, end };
}

test("exitClass: the class plays the exit, then the panel hides, the class and the dragged size go, and onExited runs last", () => {
  const { panel, cls, log, ov, end } = exitSheet(makeEnv());
  ov.open();
  panel.style.height = "300px";
  panel.style.width = "500px";
  ov.close();
  assert.equal(panel.hidden, false);
  assert.ok(cls.has("sheet-closing"));
  assert.equal(panel.style.height, "300px", "it slides out at the size the drag left");
  end();
  assert.equal(panel.hidden, true);
  assert.ok(!cls.has("sheet-closing"));
  assert.equal(panel.style.width, "");
  assert.deepEqual(log, ["open", "close", "exited hidden=true closing=false height="]);
  assert.equal(panel._listeners.get("animationend").size, 0);
});

test("exitClass: an animation inside the sheet, or the cut entry's cancel, does not end the exit", () => {
  const env = makeEnv();
  const { panel, ov, end } = exitSheet(env);
  ov.open();
  ov.close();
  end(new env.StubEl());                                   // a child's animation of any name bubbles up
  assert.equal(panel.hidden, false);
  panel._dispatch("animationcancel", { target: panel, animationName: "drawer-in" });
  assert.equal(panel.hidden, false);
  end();
  assert.equal(panel.hidden, true);
});

test("exitClass: reopened during the exit it starts afresh — size and class cleared before onOpen — and the old exit touches nothing after", async () => {
  const { panel, cls, log, ov, end } = exitSheet(makeEnv());
  ov.open();
  panel.style.height = "80px";   // dragged down to close
  ov.close();
  ov.open();
  assert.deepEqual(log.slice(2), ["exited hidden=false closing=false height=", "open"]);
  assert.ok(!cls.has("sheet-closing"));
  assert.equal(panel._listeners.get("animationend").size, 0, "no listener of the old exit is left");
  panel.style.height = "420px";   // dragged after the reopen
  end();
  end(panel, "drawer-in");
  await new Promise((r) => setTimeout(r, 400));   // past the old exit's fallback (250 + 100ms in the stub)
  assert.equal(panel.hidden, false);
  assert.equal(panel.style.height, "420px");
  assert.equal(log.length, 4);

  ov.close();   // the next close waits for its own end
  assert.equal(panel.hidden, false);
  end();
  assert.equal(panel.hidden, true);
});

test("exitClass: a route change during the exit hides the sheet at once, and the size still goes", () => {
  const env = makeEnv();
  const { panel, cls, log, ov } = exitSheet(env);
  ov.open();
  panel.style.height = "300px";
  ov.close();
  env.closeAllOverlays();
  assert.equal(panel.hidden, true);
  panel._dispatch("animationcancel", { target: panel, animationName: "drawer-out" });   // `display: none` cancels it
  assert.ok(!cls.has("sheet-closing"));
  assert.equal(panel.style.height, "");
  assert.equal(log.filter((l) => l.startsWith("exited")).length, 1);
});

test("exitClass: with no animation running (reduced motion) the sheet hides at once; an end that never comes falls back", async () => {
  const env = makeEnv();
  const still = exitSheet(env);
  still.panel.getAnimations = () => [];
  still.ov.open();
  still.ov.close();
  assert.equal(still.panel.hidden, true);
  assert.ok(!still.cls.has("sheet-closing"));
  assert.equal(still.log.length, 3);

  const lost = exitSheet(env);
  lost.ov.open();
  lost.ov.close();
  assert.equal(lost.panel.hidden, false);
  await new Promise((r) => setTimeout(r, 400));
  assert.equal(lost.panel.hidden, true);
  assert.equal(lost.log.length, 3);
});

test("exitClass: a right panel plays its own class, not the shared one, and is inert until it hides", () => {
  const env = makeEnv();
  env.setViewport(1280, 800);
  const { panel, cls } = animatedPanel(env, "sheet-closing");
  const ov = env.createOverlay({ panel, sidePanel: { cover: false }, exitClass: "sheet-closing" });
  ov.open();
  ov.close();
  assert.ok(cls.has("sheet-closing") && !cls.has("side-panel-closing"));
  assert.equal(panel.inert, true);
  panel._dispatch("animationend", { target: panel, animationName: "side-panel-out" });
  assert.equal(panel.hidden, true);
  assert.equal(panel.inert, false);
});

// ── The bookmark popover: a right panel shown under its button below two columns (ADR-097 §7, ADR-105 §5) ──

/** A panel whose classList and style record what overlay.js sets on it. */
function popoverPanel(env) {
  const panel = new env.StubEl();
  const cls = new Set();
  panel.classList = { add: (...c) => c.forEach((x) => cls.add(x)), remove: (...c) => c.forEach((x) => cls.delete(x)), contains: (c) => cls.has(c) };
  const props = {};
  panel.style = { setProperty: (k, v) => { props[k] = v; }, removeProperty: (k) => { delete props[k]; } };
  return { panel, cls, props };
}

/** A button on screen at that box. */
function anchorAt(env, box) {
  const a = new env.StubEl("button");
  a.getClientRects = () => [box];
  a.getBoundingClientRect = () => box;
  return a;
}

test("sidePanel popover: covers nothing, moves nothing, is a region and hangs under its anchor", () => {
  const env = makeEnv();
  env.setViewport(1180, 820);
  env.document.documentElement.clientWidth = 1180;
  const { panel, props } = popoverPanel(env);
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  const scrim = new env.StubEl();
  scrim.hidden = true;
  const btn = anchorAt(env, { top: 60, bottom: 104, left: 1112, right: 1156 });
  const ov = env.createOverlay({ panel, scrim, inertSelectors: "main", sidePanel: { cover: false, popover: () => true, anchor: () => btn } });
  ov.open();
  assert.equal(ov.sideMode, "popover");
  assert.equal(panel.dataset.sideMode, "popover");
  assert.equal(panel.getAttribute("role"), "region");
  assert.equal(panel.getAttribute("aria-modal"), null);
  assert.equal(scrim.hidden, true);
  assert.deepEqual(env.inertCalls, []);
  assert.deepEqual(env.trapCalls, []);
  assert.ok(!env.classes.has("side-docked"), "two columns wide, yet the screen stays");
  assert.equal(props["--popover-top"], "112px");     // 8px under the button
  assert.equal(props["--popover-right"], "24px");    // its right edge on the button's
});

test("sidePanel popover: without its anchor on screen the CSS places it; near the edge it keeps 12px", () => {
  const env = makeEnv();
  env.setViewport(1024, 768);
  env.document.documentElement.clientWidth = 1024;
  const { panel, props } = popoverPanel(env);
  let anchor = null;
  const ov = env.createOverlay({ panel, sidePanel: { cover: false, popover: () => true, anchor: () => anchor } });
  ov.open();
  assert.equal(props["--popover-top"], undefined);
  assert.equal(props["--popover-right"], undefined);
  ov.close();
  anchor = anchorAt(env, { top: 0, bottom: 40, left: 990, right: 1020 });
  ov.open();
  assert.equal(props["--popover-right"], "12px");
});

test("sidePanel popover: a pointer pressed and let go outside closes it; one that began inside it or under a dialog does not", () => {
  const env = makeEnv();
  env.setViewport(1180, 820);
  const { panel } = popoverPanel(env);
  const row = new env.StubEl();
  panel.appendChild(row);
  const outside = new env.StubEl();
  const ov = env.createOverlay({ panel, sidePanel: { cover: false, popover: () => true } });
  ov.open();
  env.flushRaf();
  assert.equal(env.document._listenerCount("pointerdown"), 1);
  assert.equal(env.document._listenerCount("pointerup"), 1);
  // Not on click: iOS sends none for a tap on plain text, and a script's click() (the export's link) is no press.
  assert.equal(env.document._listenerCount("click"), 0);

  // A drag that began on a row and was let go outside.
  env.document._dispatch("pointerdown", clickOn(row, [row, panel]));
  env.document._dispatch("pointerup", clickOn(outside, [outside]));
  assert.equal(ov.isOpen, true);

  // A dialog opened from it (a new folder): its press and its scrim's are not outside.
  const dialogPanel = new env.StubEl();
  const dialog = env.createOverlay({ panel: dialogPanel });
  dialog.open();
  assert.equal(ov.isOpen, true, "a blocking dialog leaves the popover open (ADR-097 §9)");
  env.document._dispatch("pointerdown", clickOn(outside, [outside]));
  dialog.close();   // its scrim's own handler closed it before the press was let go
  env.document._dispatch("pointerup", clickOn(outside, [outside]));
  assert.equal(ov.isOpen, true);

  // A non-blocking overlay (the large layout's player) is outside it: the popover is for a moment's use.
  const player = new env.StubEl();
  const playerOv = env.createOverlay({ panel: player, modal: false });
  playerOv.open();
  env.document._dispatch("pointerdown", clickOn(player, [player]));
  env.document._dispatch("pointerup", clickOn(player, [player]));
  assert.equal(ov.isOpen, false);
  assert.equal(env.document._listenerCount("pointerdown"), 0);
  assert.equal(env.document._listenerCount("pointerup"), 0);
});

test("popover: a non-modal panel opened as a popover closes on a press outside, and it and a right panel shown as one close each other (#1142)", () => {
  const env = makeEnv();
  env.setViewport(1180, 820);
  const picker = new env.StubEl();
  picker.hidden = true;
  let large = true;
  const ov = env.createOverlay({ panel: picker, modal: false, popover: () => large, outsideIgnore: ".opener" });
  ov.open();
  env.flushRaf();
  assert.equal(env.document._listenerCount("pointerup"), 1);
  const outside = new env.StubEl();
  env.document._dispatch("pointerdown", clickOn(outside, [outside]));
  env.document._dispatch("pointerup", clickOn(outside, [outside]));
  assert.equal(ov.isOpen, false);
  // Where `popover` says no (the phone's drop-down panel), a press outside leaves it open.
  large = false;
  ov.open();
  env.flushRaf();
  assert.equal(env.document._listenerCount("pointerup"), 0);
  env.document._dispatch("click", clickOn(outside, [outside]));
  assert.equal(ov.isOpen, true);
  ov.close();
  // The bookmark popover and the picker: opening either closes the other.
  large = true;
  const { panel } = popoverPanel(env);
  const bm = env.createOverlay({ panel, sidePanel: { cover: false, popover: () => true } });
  bm.open();
  ov.open();
  assert.equal(bm.isOpen, false);
  bm.open();
  assert.equal(ov.isOpen, false);
  // Two right panels shown as popovers keep their own rule (the 글자 popover, `overOthers`, closes the other itself).
  const { panel: typePanel } = popoverPanel(env);
  const type = env.createOverlay({ panel: typePanel, sidePanel: { cover: false, popover: () => true, overOthers: true } });
  type.open();
  assert.equal(bm.isOpen, false);
});

test("sidePanel popover: closed by a press that took focus elsewhere, it leaves focus there", () => {
  const env = makeEnv();
  env.setViewport(1180, 820);
  const { panel } = popoverPanel(env);
  const opener = new env.StubEl("button");
  const field = new env.StubEl("input");
  const ov = env.createOverlay({ panel, sidePanel: { cover: false, popover: () => true } });
  env.setActive(opener);
  ov.open();
  env.flushRaf();
  env.document._dispatch("pointerdown", clickOn(field, [field]));
  env.setActive(field);
  env.document._dispatch("pointerup", clickOn(field, [field]));
  assert.equal(ov.isOpen, false);
  assert.equal(env.getActive(), field);

  // On nothing focusable (the page), focus goes back to the button it was opened from.
  env.setActive(opener);
  ov.open();
  env.flushRaf();
  env.setActive(env.document.body);
  const page = new env.StubEl();
  env.document._dispatch("pointerdown", clickOn(page, [page]));
  env.document._dispatch("pointerup", clickOn(page, [page]));
  assert.equal(env.getActive(), opener);
});

test("sidePanel popover: a low anchor lifts it to leave room, never over the top bar; one out of sight is the CSS place", () => {
  const env = makeEnv();
  env.setViewport(1180, 820);
  env.document.documentElement.clientWidth = 1180;
  const { panel, props } = popoverPanel(env);
  let anchor = anchorAt(env, { top: 720, bottom: 760, left: 1080, right: 1150 });
  const ov = env.createOverlay({ panel, sidePanel: { cover: false, popover: () => true, anchor: () => anchor } });
  ov.open();
  assert.equal(props["--popover-top"], `${820 - 12 - 320}px`);
  ov.close();
  anchor = anchorAt(env, { top: -240, bottom: -200, left: 1080, right: 1150 });
  ov.open();
  assert.equal(props["--popover-top"], undefined);
  assert.equal(props["--popover-right"], undefined);
});

test("sidePanel popover: a wider window turns the popover into the panel and a narrower one back, without an entry", () => {
  const env = makeEnv();
  env.setViewport(1133, 820);
  const { panel, cls } = popoverPanel(env);
  let narrow = true;
  const ov = env.createOverlay({ panel, sidePanel: { cover: false, popover: () => narrow } });
  ov.open();
  env.flushRaf();
  assert.equal(ov.sideMode, "popover");

  narrow = false;
  env.setViewport(1180, 820);
  env.fireMedia();
  assert.equal(ov.sideMode, "dock");
  assert.ok(env.classes.has("side-docked"));
  assert.ok(cls.has("side-panel-instant"), "no entry plays on a resize");
  assert.equal(env.document._listenerCount("pointerup"), 0, "the panel stays on a press beside it");
  assert.equal(env.document._listenerCount("pointerdown"), 0);

  narrow = true;
  env.setViewport(1133, 820);
  env.fireMedia();
  assert.equal(ov.sideMode, "popover");
  assert.ok(!env.classes.has("side-docked"));
  assert.ok(cls.has("side-panel-instant"), "no entry plays on a resize");
  env.flushRaf();
  assert.equal(env.document._listenerCount("pointerup"), 1);

  ov.close();
  assert.ok(!cls.has("side-panel-instant"), "the close plays the popover's exit");
});

test("sidePanel popover: one right panel at a time holds for the popover too", () => {
  const env = makeEnv();
  env.setViewport(1180, 820);
  const pop = env.createOverlay({ panel: popoverPanel(env).panel, sidePanel: { cover: false, popover: () => true } });
  const settings = env.createOverlay({ panel: new env.StubEl(), sidePanel: { cover: false } });
  pop.open();
  settings.open();
  assert.equal(pop.isOpen, false);
  pop.open();
  assert.equal(settings.isOpen, false);
  assert.equal(pop.sideMode, "popover");
});

test("sidePanel popover overOthers: opens over an open right panel and leaves it open; opening a right panel closes it (ADR-101 §6)", () => {
  const env = makeEnv();
  env.setViewport(1280, 800);
  const type = env.createOverlay({ panel: popoverPanel(env).panel, sidePanel: { popover: () => true, overOthers: true } });
  const bookmark = env.createOverlay({ panel: new env.StubEl(), sidePanel: { cover: false } });
  bookmark.open();
  assert.equal(bookmark.sideMode, "dock");
  type.open();
  assert.equal(type.sideMode, "popover");
  assert.equal(bookmark.isOpen, true, "the docked panel stays under the 글자 popover");
  assert.ok(env.classes.has("side-docked"), "and the screen keeps its two columns");
  bookmark.close();
  bookmark.open();
  assert.equal(type.isOpen, false, "a right panel opened over it closes it");
});

test("sidePanel popover overOthers: closes another popover, and a blocking overlay opened over it closes it (ADR-101 §6)", () => {
  const env = makeEnv();
  env.setViewport(1133, 744);
  const type = env.createOverlay({ panel: popoverPanel(env).panel, sidePanel: { popover: () => true, overOthers: true } });
  const list = env.createOverlay({ panel: popoverPanel(env).panel, sidePanel: { cover: false, popover: () => true } });
  const picker = env.createOverlay({ panel: new env.StubEl(), modal: true });
  const bookmark = env.createOverlay({ panel: new env.StubEl(), sidePanel: { cover: false } });
  list.open();
  type.open();
  assert.equal(list.isOpen, false, "two popovers would hang from neighbouring buttons");
  bookmark.open();
  type.open();
  picker.open();
  assert.equal(type.isOpen, false, "the date picker over it closes it");
  assert.equal(bookmark.isOpen, true, "a right panel stays under a dialog (ADR-097 §9)");
});

test("sidePanel popover overOthers: a right panel opened from the keyboard keeps focus where it was (ADR-101 §6)", () => {
  const env = makeEnv();
  env.setViewport(1280, 800);
  const typeBtn = new env.StubEl("button");
  const chip = new env.StubEl("button");
  const type = env.createOverlay({ panel: popoverPanel(env).panel, sidePanel: { popover: () => true, overOthers: true } });
  const cite = env.createOverlay({ panel: new env.StubEl(), returnFocus: true, sidePanel: { cover: false } });
  type.open(typeBtn);
  env.setActive(chip);   // Tab to a citation chip in the text, then Enter
  cite.open();
  assert.equal(type.isOpen, false);
  assert.equal(env.getActive(), chip, "focus is not pulled back to the 글자 button");
  cite.close();
  assert.equal(env.getActive(), chip, "and closing the panel returns it to the chip");
});


// ── Panels on the left and the right (ADR-104) ──

test("twoColumnPlaces: the reading column (792px) and a 400.5px panel 16px beside it, at the widths of design §4 (ADR-104 §3)", () => {
  const { twoColumnPlaces } = makeEnv();
  const at = (vw, side, width = 792) => twoColumnPlaces({ vw, width, panelW: 400.5, edge: 12, gap: 16, left: side === "left" || side === "both", right: side === "right" || side === "both" });
  // still: the screen does not move, each panel 16px beside it; both sides fit from 1649px
  assert.deepEqual({ ...at(1920, "both") }, { mode: "still", colLeft: 564, colWidth: 792, leftPanel: 147.5, rightPanel: 147.5 });
  assert.deepEqual({ ...at(1649, "left") }, { mode: "still", colLeft: 428.5, colWidth: 792, leftPanel: 12, rightPanel: null });
  // bundle from 1233px: the screen and the panel in the middle as one, mirrored for the left
  assert.deepEqual({ ...at(1440, "right") }, { mode: "bundle", colLeft: 115.75, colWidth: 792, leftPanel: null, rightPanel: 115.75 });
  assert.deepEqual({ ...at(1440, "left") }, { mode: "bundle", colLeft: 532.25, colWidth: 792, leftPanel: 115.75, rightPanel: null });
  assert.equal(at(1648, "left").mode, "bundle");
  assert.equal(at(1233, "right").mode, "bundle");
  // beside: under 1232.5px the panel stands 12px from its edge and the screen takes what is left
  assert.deepEqual({ ...at(1180, "right") }, { mode: "beside", colLeft: 0, colWidth: 751.5, leftPanel: null, rightPanel: 12 });
  assert.deepEqual({ ...at(1180, "left") }, { mode: "beside", colLeft: 428.5, colWidth: 751.5, leftPanel: 12, rightPanel: null });
  // a wider screen moves the bounds: the month table (1116px) is still only from 1973px
  assert.equal(at(1972, "left", 1116).mode, "bundle");
  assert.equal(at(1973, "left", 1116).mode, "still");
  // both asked where they do not fit (a dialog holds the close back): placed as still, no nearer the edge than 12px
  assert.deepEqual({ ...at(1440, "both") }, { mode: "still", colLeft: 324, colWidth: 792, leftPanel: 12, rightPanel: 12 });
  assert.equal(at(1440, "none"), null);
});

test("dockSide: right without two columns or without a remembered left; escClaims: any panel while fewer than two stand in columns (ADR-104 §5, §10)", () => {
  const env = makeEnv();
  env.setViewport(1000, 800);
  assert.equal(env.dockSide("bookmarks"), "right");
  env.setViewport(1920, 1000);
  assert.equal(env.dockSide("bookmarks"), "right", "nothing remembered: the right");
  const panel = new env.StubEl();
  assert.equal(env.escClaims(panel), true);
});

// ── ADR-106: two panels a side (design §15.4, §15.5) ──
// 북 bookmarks, 인 citations, 특 propers, 플 the docked player (pinned), 책 the book choice (right only). Written as in the
// design's tables: an item standing is [id, place, seq, side, cell]; the one opened has no side or cell.
const D = (id, place, seq, side = null, cell = null, extra = {}) => ({ id, place, seq, side, cell, ...extra });
const PLAYER = { pinned: true };
const BOOK = { rightOnly: true };
/** The result as "L=[a/b] R=[c]" in the design's notation, and what closed. */
function layout(r) {
  const col = (side) => {
    const at = r.items.filter((it) => it.side === side);
    const full = at.find((it) => it.cell === "full");
    if (full) return [full.id];
    return ["top", "bottom"].map((c) => at.find((it) => it.cell === c)?.id).filter(Boolean);
  };
  const L = col("left"), R = col("right");
  return [L.length ? `L=[${L.join("/")}]` : "", R.length ? `R=[${R.join("/")}]` : ""].filter(Boolean).join(" ")
    + (r.close.length ? ` closes ${r.close.join(",")}` : "");
}
const arrange = (env, columns, items, event, extra = {}) => layout(env.arrangeDock({ items, columns, event, ...extra }));

test("arrangeDock: opening on a window that holds both sides (design §15.4 rows 1-14-4)", () => {
  const env = makeEnv();
  assert.equal(arrange(env, 2, [D("북", "right", 1)], { type: "open", id: "북" }), "R=[북]");
  assert.equal(arrange(env, 2, [D("북", "right", 1, "right", "full"), D("인", "right", 2)], { type: "open", id: "인" }), "R=[북/인]", "2: the later below");
  assert.equal(arrange(env, 2, [D("북", "right", 1, "right", "full"), D("인", "right-top", 2)], { type: "open", id: "인" }), "R=[인/북]", "3");
  assert.equal(arrange(env, 2, [D("북", "right-bottom", 1, "right", "full"), D("인", "right", 2)], { type: "open", id: "인" }), "R=[인/북]", "4");
  assert.equal(arrange(env, 2, [D("플", "right", 1, "right", "full", PLAYER), D("북", "right", 2)], { type: "open", id: "북" }), "R=[플/북]", "5");
  assert.equal(arrange(env, 2, [D("북", "right", 1, "right", "full"), D("플", "right", 2, null, null, PLAYER)], { type: "open", id: "플" }), "R=[플/북]", "6: the player on top");
  assert.equal(arrange(env, 2, [D("북", "right-top", 1, "right", "full"), D("플", "right", 2, null, null, PLAYER)], { type: "open", id: "플" }), "R=[북/플]", "7");
  assert.equal(arrange(env, 2, [D("북", "left", 1, "left", "full"), D("인", "right", 2)], { type: "open", id: "인" }), "L=[북] R=[인]", "8");
  const fullR = [D("플", "right", 1, "right", "top", PLAYER), D("북", "right", 2, "right", "bottom")];
  assert.equal(arrange(env, 2, [...fullR, D("인", "right", 3)], { type: "open", id: "인" }), "R=[플/인] closes 북", "9");
  assert.equal(arrange(env, 2, [...fullR, D("인", "right-top", 3)], { type: "open", id: "인" }), "R=[플/인] closes 북", "10: never the player's cell");
  const fullL = [D("북", "left", 1, "left", "top"), D("인", "left", 2, "left", "bottom")];
  assert.equal(arrange(env, 2, [...fullL, D("특", "left", 3)], { type: "open", id: "특" }), "L=[특/인] closes 북", "11: takes the closed one's cell");
  assert.equal(arrange(env, 2, [...fullL, D("특", "left-bottom", 3)], { type: "open", id: "특" }), "L=[북/특] closes 인", "12");
  assert.equal(arrange(env, 2, [D("북", "right", 1, "right", "top"), D("인", "right", 2, "right", "bottom"), D("플", "right", 3, null, null, PLAYER)],
    { type: "open", id: "플" }), "R=[플/인] closes 북", "13, 14-4: docking is opening");
  assert.equal(arrange(env, 2, [D("북", "left", 1, "left", "full"), D("플", "right", 2, "right", "top", PLAYER), D("인", "right", 3, "right", "bottom"), D("책", "right", 4, null, null, BOOK)],
    { type: "open", id: "책" }), "L=[북] R=[플/책] closes 인", "14-2: four on the chapter screen");
  assert.equal(arrange(env, 2, [D("북", "left", 1, "left", "top"), D("인", "left", 2, "left", "bottom"), D("특", "right", 3, "right", "full"), D("책", "right", 4, null, null, BOOK)],
    { type: "open", id: "책" }), "L=[북/인] R=[특/책]", "14-3: all four stand");
});

test("arrangeDock: opening on a window of one column (design §15.4 rows 15-22-3)", () => {
  const env = makeEnv();
  assert.equal(arrange(env, 1, [D("북", "left", 1)], { type: "open", id: "북" }), "L=[북]", "15");
  assert.equal(arrange(env, 1, [D("북", "left", 1, "left", "full"), D("인", "right", 2)], { type: "open", id: "인" }), "L=[북/인]", "16: gathered on the left");
  assert.equal(arrange(env, 1, [D("인", "right", 1, "right", "full"), D("북", "left", 2)], { type: "open", id: "북" }), "R=[인/북]", "17");
  assert.equal(arrange(env, 1, [D("플", "right", 1, "right", "full", PLAYER), D("북", "left", 2)], { type: "open", id: "북" }), "R=[플/북]", "18");
  assert.equal(arrange(env, 1, [D("북", "left", 1, "left", "top"), D("인", "right", 2, "left", "bottom"), D("특", "right", 3)], { type: "open", id: "특" }),
    "R=[특/인] closes 북", "19: gathered again on the first opened's side");
  assert.equal(arrange(env, 1, [D("책", "right", 1, "right", "full", BOOK), D("북", "left", 2)], { type: "open", id: "북" }), "R=[책/북]", "20");
  assert.equal(arrange(env, 1, [D("플", "left", 1, "left", "full", PLAYER), D("책", "right", 2, null, null, BOOK)], { type: "open", id: "책" }), "R=[플/책]", "21");
  assert.equal(arrange(env, 1, [D("플", "left", 1, "left", "top", PLAYER), D("북", "left", 2, "left", "bottom"), D("인", "right", 3)], { type: "open", id: "인" }),
    "L=[플/인] closes 북", "22");
  assert.equal(arrange(env, 1, [D("북", "left", 1, "left", "top"), D("인", "right", 2, "left", "bottom"), D("플", "right", 3, null, null, PLAYER)], { type: "open", id: "플" }),
    "R=[플/인] closes 북", "22-2: the column goes to the player's side");
  assert.equal(arrange(env, 1, [D("플", "left", 1, "right", "top", PLAYER), D("책", "right", 2, "right", "bottom", BOOK), D("북", "left", 3)], { type: "open", id: "북" }),
    "L=[플/북] closes 책", "the book choice closed lets the player go back left, with the list");
  assert.equal(arrange(env, 0, [D("플", "right", 1, "right", "full", PLAYER), D("인", "right", 2)], { type: "open", id: "인" }), "R=[플/인]", "22-3: under two columns");
  assert.equal(arrange(env, 0, [D("북", "left", 1, "right", "full"), D("인", "right", 2)], { type: "open", id: "인" }), "R=[인] closes 북", "one panel under two columns");
  const r = env.arrangeDock({ items: [D("플", "right", 1, "right", "full", PLAYER), D("책", "right", 2, null, null, { rightOnly: true, covers: true })],
    columns: 0, event: { type: "open", id: "책" } });
  assert.deepEqual(r.items.map((it) => `${it.id}:${it.cell}`).sort(), ["책:full", "플:full"], "a covering panel shares no column with the player");
});

test("arrangeDock: moving from the menu (design §15.4 rows 25-38)", () => {
  const env = makeEnv();
  const move = (columns, items, id, to) => { const r = env.arrangeDock({ items, columns, event: { type: "move", id, to } }); return `${layout(r)} ${JSON.stringify(r.places)}`; };
  assert.equal(move(2, [D("북", "right", 1, "right", "full")], "북", "left-top"), 'L=[북] {"북":"left-top"}', "25");
  assert.equal(move(2, [D("북", "right", 1, "right", "top"), D("인", "right", 2, "right", "bottom")], "북", "left-bottom"), 'L=[북] R=[인] {"북":"left-bottom"}', "26");
  assert.equal(move(2, [D("북", "right", 1, "right", "top"), D("인", "right", 2, "right", "bottom")], "인", "right-top"), 'R=[인/북] {"인":"right-top"}', "27: the other keeps its memory");
  assert.equal(move(2, [D("북", "left", 1, "left", "full"), D("인", "right", 2, "right", "full")], "인", "left-top"), 'L=[인/북] {"인":"left-top"}', "28");
  assert.equal(move(2, [D("북", "left-top", 1, "left", "full"), D("인", "right", 2, "right", "full")], "인", "left-top"), 'L=[인/북] {"인":"left-top"}', "29: the one moved has the cell");
  const full = [D("북", "left", 1, "left", "full"), D("플", "right", 2, "right", "top", PLAYER), D("인", "right", 3, "right", "bottom")];
  assert.equal(move(2, full, "북", "right-bottom"), 'L=[인] R=[플/북] {"북":"right-bottom","인":"left"}', "30: a swap, both remembered");
  assert.equal(move(2, full, "북", "right-top"), 'L=[플] R=[북/인] {"북":"right-top","플":"left"}', "31");
  assert.equal(move(1, [D("북", "left", 1, "left", "full")], "북", "right-top"), 'R=[북] {"북":"right-top"}', "33");
  assert.equal(move(1, [D("북", "left", 1, "left", "top"), D("인", "right", 2, "left", "bottom")], "인", "right-bottom"), 'R=[북/인] {"인":"right-bottom"}', "34: the column goes");
  assert.equal(move(1, [D("북", "left", 1, "left", "top"), D("인", "right", 2, "left", "bottom")], "북", "left-bottom"), 'L=[인/북] {"북":"left-bottom"}', "35");
  assert.equal(move(1, [D("플", "right", 1, "right", "top", PLAYER), D("북", "left", 2, "right", "bottom")], "북", "right-top"), 'R=[북/플] {"북":"right-top"}', "37");
  assert.equal(move(1, [D("플", "right", 1, "right", "top", PLAYER), D("북", "left", 2, "right", "bottom")], "플", "left-top"), 'L=[플/북] {"플":"left-top"}', "38");
});

test("arrangeDock: closing and the window changing (design §15.4 rows 39-55)", () => {
  const env = makeEnv();
  const close = (columns, items, id) => arrange(env, columns, items, { type: "close", id });
  const refit = (columns, items, focusId = null) => arrange(env, columns, items, { type: "refit" }, { focusId });
  assert.equal(close(2, [D("북", "right", 1, "right", "top"), D("인", "right", 2, "right", "bottom")], "북"), "R=[인]", "39");
  assert.equal(close(2, [D("플", "right", 1, "right", "top", PLAYER), D("북", "right", 2, "right", "bottom")], "플"), "R=[북]", "40");
  assert.equal(close(1, [D("북", "left", 1, "left", "top"), D("인", "right", 2, "left", "bottom")], "북"), "R=[인]", "41: back to its side");
  assert.equal(close(1, [D("북", "left", 1, "left", "top"), D("인", "right", 2, "left", "bottom")], "인"), "L=[북]", "42");
  assert.equal(close(1, [D("플", "right", 1, "right", "top", PLAYER), D("북", "left", 2, "right", "bottom")], "플"), "L=[북]", "43");
  assert.equal(refit(1, [D("북", "left", 1, "left", "full"), D("인", "right", 2, "right", "full")]), "L=[북/인]", "45");
  assert.equal(refit(1, [D("북", "right", 1, "right", "top"), D("인", "right", 2, "right", "bottom")]), "R=[북/인]", "46");
  assert.equal(refit(1, [D("북", "left", 1, "left", "top"), D("특", "left", 3, "left", "bottom"), D("인", "right", 2, "right", "full")], "인"),
    "R=[인/특] closes 북", "47: the focused and the last opened stay, met anew");
  assert.equal(refit(1, [D("북", "left", 2, "left", "full"), D("플", "right", 1, "right", "top", PLAYER), D("인", "right", 3, "right", "bottom")]),
    "R=[플/인] closes 북", "48");
  assert.equal(refit(2, [D("북", "left", 1, "left", "top"), D("인", "right", 2, "left", "bottom")]), "L=[북] R=[인]", "49");
  assert.equal(refit(2, [D("플", "right", 1, "right", "top", PLAYER), D("북", "left", 2, "right", "bottom")]), "L=[북] R=[플]", "50");
  assert.equal(refit(0, [D("북", "left", 1, "left", "full"), D("인", "right", 2, "right", "full")], "북"), "R=[북] closes 인", "51");
  assert.equal(refit(2, [D("북", "left", 1, "right", "full")]), "L=[북]", "52");
  assert.equal(refit(1, [D("북", "left", 1, "right", "bottom")]), "L=[북]", "55: alone, back to its side");
  assert.equal(refit(1, [D("북", "left", 1, "right", "top"), D("인", "right-bottom", 2, "right", "bottom")]), "R=[북/인]", "together they keep their cells");
});

test("dockMenuRows: which of the four rows can be pressed (design §15.5)", () => {
  const env = makeEnv();
  const rows = (columns, items, id) => env.dockMenuRows({ items, columns, event: { type: "refit" } }, id)
    .map((r) => (r.disabled ? "-" : "+")).join("");
  assert.equal(rows(2, [D("북", "right", 1, "right", "full")], "북"), "++--", "alone on the right");
  assert.equal(rows(2, [D("북", "right", 1, "right", "top"), D("인", "right", 2, "right", "bottom")], "북"), "++-+", "right top, another below");
  assert.equal(rows(2, [D("인", "left", 1, "left", "top"), D("북", "left", 2, "left", "bottom")], "북"), "+-++", "left bottom");
  assert.equal(rows(1, [D("북", "left", 1, "left", "full")], "북"), "--++", "one column, alone on the left");
  assert.equal(rows(1, [D("플", "right", 1, "right", "top", PLAYER), D("북", "left", 2, "right", "bottom")], "북"), "--+-", "under the player");
  assert.equal(rows(1, [D("북", "right", 1, "right", "top"), D("책", "right", 2, "right", "bottom", BOOK)], "북"), "---+", "above the book choice");
  assert.equal(rows(1, [D("플", "right", 1, "right", "top", PLAYER), D("북", "left", 2, "right", "bottom")], "플"), "++-+", "the player's own menu moves the column, or swaps within it");
  assert.equal(rows(2, [D("북", "left", 1, "left", "full"), D("플", "right", 2, "right", "top", PLAYER), D("책", "right", 3, "right", "bottom", BOOK)], "북"), "--+-",
    "32: the book choice's cell cannot be swapped to the left");
});

// ── Dragging a handle to a cell (ADR-107, design §16.4) ──
/** The window's measures at the default font size (18px), the chapter screen's top bar 113px. */
const DROP_METRICS = (vw, vh) => ({ vw, vh, width: 792, panelW: 400.5, edge: 12, gap: 16, topBar: 113 });
/** The cells a drag shows for one item, by side (`dockMoveRows`). */
function dropZones(env, columns, items, id, vw, vh) {
  const rows = env.dockMoveRows({ items, columns, event: { type: "refit" } }, id);
  return env.dockDropZones({ rows, columns, metrics: DROP_METRICS(vw, vh) });
}
const across = (zones) => zones.map((z) => `${z.place} ${z.hit.left}-${z.hit.right}`).join(", ");

test("dockMoveRows: a side it would stand alone on is one row, a side it would share is its two cells (ADR-107 §2)", () => {
  const env = makeEnv();
  const rows = (columns, items, id) => env.dockMoveRows({ items, columns, event: { type: "refit" } }, id)
    .map((r) => `${r.place}${r.disabled ? "-" : "+"}`).join(" ");
  assert.equal(rows(2, [D("북", "right", 1, "right", "full")], "북"), "left+ right-", "alone on the right: 「왼쪽으로 이동」, 「오른쪽으로 이동」 dimmed");
  assert.equal(rows(2, [D("북", "right", 1, "right", "top"), D("인", "right", 2, "right", "bottom")], "북"), "left+ right-top- right-bottom+", "sharing the right");
  assert.equal(rows(2, [D("북", "left", 1, "left", "full"), D("인", "right", 2, "right", "full")], "북"), "left- right-top+ right-bottom+", "another alone on the right");
  assert.equal(rows(2, [D("북", "left", 1, "left", "full"), D("플", "right", 2, "right", "top", PLAYER), D("인", "right", 3, "right", "bottom")], "북"),
    "left- right-top+ right-bottom+", "a full right column: the cells swap");
  assert.equal(rows(1, [D("북", "left", 1, "left", "full")], "북"), "left- right+", "one column, alone");
  assert.equal(rows(1, [D("북", "left", 1, "left", "top"), D("인", "right", 2, "left", "bottom")], "인"), "left-top+ left-bottom- right-top+ right-bottom+",
    "one column of two: the column goes with it, so the other side has two cells too");
  assert.equal(rows(1, [D("플", "right", 1, "right", "top", PLAYER), D("북", "left", 2, "right", "bottom")], "북"), "left-top- left-bottom- right-top+ right-bottom-", "under the player");
});

test("dockDropZones: the cells of design §16.4's table, one for each row that can be pressed", () => {
  const env = makeEnv();
  // 1920 × 1080, both sides: the still columns 147.5-548 and 1372-1772.5, picked out to the window's edge.
  let z = dropZones(env, 2, [D("북", "right", 1, "right", "full")], "북", 1920, 1080);
  assert.equal(across(z), "left 0-548", "alone on the right: the empty left column is one cell");
  assert.deepEqual([z[0].hit.top, z[0].hit.bottom], [113, 1080], "the whole column, from under the top bar");
  assert.deepEqual({ ...z[0].box }, { left: 147.5, right: 548, top: 125, bottom: 1068 }, "the box: the whole column");
  z = dropZones(env, 2, [D("북", "right", 1, "right", "top"), D("인", "right", 2, "right", "bottom")], "북", 1920, 1080);
  assert.equal(across(z), "left 0-548, right-bottom 1372-1920", "right top, another below");
  assert.deepEqual([z[1].hit.top, z[1].hit.bottom], [596.5, 1080], "split at the column's middle height");
  assert.deepEqual({ ...z[1].box }, { left: 1372, right: 1772.5, top: 602.5, bottom: 1068 }, "the bottom box: 6px under the middle to the column's bottom");
  z = dropZones(env, 2, [D("북", "left", 1, "left", "full"), D("플", "right", 2, "right", "top", PLAYER), D("인", "right", 3, "right", "bottom")], "북", 1920, 1080);
  assert.equal(across(z), "right-top 1372-1920, right-bottom 1372-1920", "alone on the left beside a full right column");
  assert.deepEqual({ ...z[0].box }, { left: 1372, right: 1772.5, top: 125, bottom: 590.5 }, "the top box: the column's top to 6px over the middle");
  z = dropZones(env, 2, [D("북", "left", 1, "left", "full"), D("인", "right", 2, "right", "full")], "북", 1920, 1080);
  assert.equal(across(z), "right-top 1372-1920, right-bottom 1372-1920", "another alone on the right: its top half or bottom half");
  // 1440 × 900, one column: the other side's cells stand where the column would go (115.75-516.25), over the reading column.
  z = dropZones(env, 1, [D("북", "right", 1, "right", "full")], "북", 1440, 900);
  assert.equal(across(z), "left 0-516.25", "one column, alone on the right");
  z = dropZones(env, 1, [D("북", "right", 1, "right", "top"), D("인", "right", 2, "right", "bottom")], "북", 1440, 900);
  assert.equal(across(z), "left-top 0-516.25, left-bottom 0-516.25, right-bottom 923.75-1440", "one column of two");
  assert.deepEqual([z[0].hit.bottom, z[1].hit.top], [506.5, 506.5]);
  z = dropZones(env, 1, [D("플", "right", 1, "right", "top", PLAYER), D("북", "left", 2, "right", "bottom")], "북", 1440, 900);
  assert.equal(across(z), "right-top 923.75-1440", "under the player: the left rows are dimmed, no cell there");
  // 1180 × 820, the iPad held sideways: the panel 12px from the window's edge.
  z = dropZones(env, 1, [D("인", "right", 1, "right", "full")], "인", 1180, 820);
  assert.equal(across(z), "left 0-412.5");
});

test("dockDropAt: the cell the pointer is in, none between the columns or over the top bar", () => {
  const env = makeEnv();
  const zones = dropZones(env, 2, [D("북", "right", 1, "right", "top"), D("인", "right", 2, "right", "bottom")], "북", 1920, 1080);
  const at = (x, y) => env.dockDropAt(zones, x, y)?.place ?? null;
  assert.equal(at(0, 113), "left", "the window's left edge, just under the top bar");
  assert.equal(at(547.9, 1079), "left");
  assert.equal(at(548, 300), null, "the column's inner edge is outside");
  assert.equal(at(1919, 1079), "right-bottom", "out to the window's corner");
  assert.equal(at(1600, 596.4), null, "the dragged panel's own cell (its row dimmed)");
  assert.equal(at(1600, 596.5), "right-bottom", "the middle height is the bottom cell's");
  assert.equal(at(960, 500), null, "over the reading column");
  assert.equal(at(300, 112), null, "over the top bar");
});

test("dockDropZones: a drop in a cell gives what that menu row gives (ADR-107 §2, design §15.4 rows 25-38)", () => {
  const env = makeEnv();
  const cases = [
    [2, [D("북", "right", 1, "right", "full")], "북"],
    [2, [D("북", "right", 1, "right", "top"), D("인", "right", 2, "right", "bottom")], "북"],
    [2, [D("북", "right", 1, "right", "top"), D("인", "right", 2, "right", "bottom")], "인"],
    [2, [D("북", "left", 1, "left", "full"), D("인", "right", 2, "right", "full")], "인"],
    [2, [D("북", "left", 1, "left", "full"), D("플", "right", 2, "right", "top", PLAYER), D("인", "right", 3, "right", "bottom")], "북"],
    [2, [D("북", "left", 1, "left", "full"), D("플", "right", 2, "right", "top", PLAYER), D("책", "right", 3, "right", "bottom", BOOK)], "북"],
    [1, [D("북", "left", 1, "left", "full")], "북"],
    [1, [D("북", "left", 1, "left", "top"), D("인", "right", 2, "left", "bottom")], "인"],
    [1, [D("플", "right", 1, "right", "top", PLAYER), D("북", "left", 2, "right", "bottom")], "북"],
    [1, [D("플", "right", 1, "right", "top", PLAYER), D("북", "left", 2, "right", "bottom")], "플"],
  ];
  for (const [columns, items, id] of cases) {
    const rows = env.dockMoveRows({ items, columns, event: { type: "refit" } }, id);
    const zones = dropZones(env, columns, items, id, columns === 2 ? 1920 : 1440, 900);
    assert.deepEqual(zones.map((z) => z.place), rows.filter((r) => !r.disabled).map((r) => r.place), `${id}: the cells are the rows that can be pressed`);
    for (const zone of zones) {
      // Let go in the middle of the cell's box: the same arrangement as the menu's row for it.
      const hit = env.dockDropAt(zones, (zone.box.left + zone.box.right) / 2, (zone.box.top + zone.box.bottom) / 2);
      assert.equal(hit?.place, zone.place);
      const byDrop = env.arrangeDock({ items, columns, event: { type: "move", id, to: hit.place } });
      const byMenu = env.arrangeDock({ items, columns, event: { type: "move", id, to: zone.place } });
      assert.equal(`${layout(byDrop)} ${JSON.stringify(byDrop.places)}`, `${layout(byMenu)} ${JSON.stringify(byMenu.places)}`);
      if (!zone.pos) {
        // A side alone stands as the four-row menu's 「~ 위로 이동」 did (the whole column), remembering the side only.
        const top = env.arrangeDock({ items, columns, event: { type: "move", id, to: `${zone.side}-top` } });
        assert.equal(layout(byDrop), layout(top));
        assert.equal(byDrop.places[id], zone.side);
      }
    }
  }
});

test("dockDropZones: the player picks a cell only in the window's edge band, from the window's top (ADR-107 §5)", () => {
  const env = makeEnv();
  const rows = env.dockMoveRows({ items: [D("플", "right", 1, "right", "top", PLAYER), D("북", "right", 2, "right", "bottom")], columns: 2, event: { type: "refit" } }, "플");
  const zones = env.dockDropZones({ rows, columns: 2, metrics: DROP_METRICS(1920, 1080), band: 64 });
  assert.equal(zones.map((z) => `${z.place} ${z.hit.left}-${z.hit.right} ${z.hit.top}-${z.hit.bottom}`).join(", "),
    "left 0-64 0-1080, right-bottom 1856-1920 596.5-1080");
  assert.deepEqual({ ...zones[1].box }, { left: 1372, right: 1772.5, top: 602.5, bottom: 1068 }, "the box still stands where the column is");
  assert.equal(env.dockDropAt(zones, 300, 300), null, "over the left margin it floats");
  assert.equal(env.dockDropAt(zones, 10, 5)?.place, "left", "the edge over the top bar docks, as the edge did before");
});
