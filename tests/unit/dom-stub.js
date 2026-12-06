// ── DOM stub for the unit tests of helpers.js and bars.js ──────────────────
// Moved out of helpers.test.js (2026-12-07) when the top bar code left helpers.js for bars.js: both test files load
// the two modules into one page over this stub. Not a test file itself (`node --test tests/unit/*.test.js` skips it).

import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stripEsmMarker } from "./harness.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HELPERS_SOURCE = stripEsmMarker(fs.readFileSync(path.resolve(__dirname, "../../js/app/helpers.js"), "utf8"));
const BARS_SOURCE = stripEsmMarker(fs.readFileSync(path.resolve(__dirname, "../../js/app/bars.js"), "utf8"));

/**
 * Build a fresh in-memory DOM stub. Tracks every element created so that
 * `document.getElementById` and `document.querySelectorAll` can resolve
 * against the registry without us walking a tree. `activeElement` is
 * mutable via `el.focus()` so the focus-trap tests can simulate browser
 * focus state.
 */
export function makeDom() {
  /** @type {Array<any>} */
  const registry = [];
  let activeElement = null;
  // Page scroll for createFocusMemory: an element's `_docTop` is its document
  // offset, so its viewport top is `_docTop - view.scrollY`. scrollTo and
  // scrollIntoView clamp to [0, view.maxScroll] like a real page and record the
  // requested y and behavior (the restore must scroll instantly).
  const view = { scrollY: 0, innerHeight: 800, maxScroll: 100000, scrolls: /** @type {Array<{ y: number, behavior: string }>} */ ([]) };
  const scrollPage = (y, behavior) => {
    view.scrolls.push({ y, behavior });
    view.scrollY = Math.max(0, Math.min(view.maxScroll, y));
  };

  function makeElement(tag) {
    const listeners = new Map(); // type -> Set<fn>
    const el = {
      tagName: String(tag).toUpperCase(),
      _attrs: /** @type {Record<string,string>} */ ({}),
      _children: /** @type {Array<any>} */ ([]),
      _parent: /** @type {any} */ (null),
      _classNameStr: "",
      _textContentStr: "",
      _inert: false,
      _disabled: false,
      get className() { return this._classNameStr; },
      set className(v) { this._classNameStr = String(v); },
      get textContent() {
        return this._children
          .map((c) => typeof c === "string" ? c : (c?.nodeType === 3 ? c.data : c?.textContent ?? ""))
          .join("") || this._textContentStr;
      },
      set textContent(v) {
        this._textContentStr = String(v);
        this._children = [];
      },
      get firstChild() { return this._children[0] || null; },
      get inert() { return this._inert; },
      set inert(v) { this._inert = !!v; },
      get disabled() { return this._disabled; },
      set disabled(v) { this._disabled = !!v; },
      appendChild(child) {
        this._children.push(child);
        if (child && typeof child === "object") child._parent = this;
        return child;
      },
      removeChild(child) {
        const i = this._children.indexOf(child);
        if (i >= 0) this._children.splice(i, 1);
        if (child && typeof child === "object") child._parent = null;
        return child;
      },
      setAttribute(k, v) {
        const s = String(v);
        this._attrs[k] = s;
        // Mirror to the property mode for the few attrs the spec exposes
        // both ways. Helpers test only relies on tabindex via attribute.
      },
      getAttribute(k) { return Object.prototype.hasOwnProperty.call(this._attrs, k) ? this._attrs[k] : null; },
      removeAttribute(k) { delete this._attrs[k]; },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, new Set());
        listeners.get(type).add(fn);
      },
      removeEventListener(type, fn) {
        listeners.get(type)?.delete(fn);
      },
      _listeners: listeners,
      /** Test-only: dispatch a fake event-like object to the registered listeners. */
      _dispatch(type, evt) {
        const set = listeners.get(type);
        if (!set) return;
        for (const fn of [...set]) fn(evt);
      },
      focus(opts) { activeElement = this; this._focusOpts = opts; },
      /** Test-only rendering: `_rendered = false` stands in for display: none (no boxes). */
      _rendered: true,
      getClientRects() { return this._rendered ? [{}] : []; },
      querySelectorAll(selector) {
        return findAll(this, selector);
      },
      closest(selector) {
        for (let n = this; n; n = n._parent) if (n.tagName && matches(n, selector)) return n;
        return null;
      },
      contains(node) {
        for (let n = node; n; n = n._parent) if (n === this) return true;
        return false;
      },
      /** block: "center" only — the restore's off-screen fallback. */
      scrollIntoView(opts) {
        scrollPage(view.scrollY + this.getBoundingClientRect().top - (view.innerHeight - this._height) / 2, opts && opts.behavior);
      },
      /** data-* attributes → camelCase keys, read-only (enough for `dataset.focusKey`). */
      get dataset() {
        const ds = {};
        for (const [k, v] of Object.entries(this._attrs)) {
          if (k.startsWith("data-")) ds[k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = v;
        }
        return ds;
      },
      _docTop: 0,
      _height: 20,
      getBoundingClientRect() {
        const top = this._docTop - view.scrollY;
        return { top, bottom: top + this._height, height: this._height };
      },
    };
    registry.push(el);
    return el;
  }

  function makeText(data) {
    return { nodeType: 3, data: String(data), parentNode: null };
  }

  // Selector matcher tailored to helpers.js needs:
  //   - 'a[href]', 'button:not([disabled])', 'input:not([disabled])',
  //     '[tabindex]:not([tabindex="-1"])'
  //   - tag-only: 'span', 'main'
  //   - class:  '.foo'
  //   - attr:   '[name="x"]', '[hidden]'
  //   - combos: 'tag.class', 'tag[attr]', 'tag:not(...)', '[a]:not([b])'
  function matches(el, sel) {
    sel = sel.trim();
    // commas: split into alternatives
    if (sel.includes(",")) {
      return sel.split(",").some((p) => matches(el, p));
    }
    // :not(...)
    const notIdx = sel.indexOf(":not(");
    if (notIdx >= 0) {
      const head = sel.slice(0, notIdx);
      const innerEnd = sel.lastIndexOf(")");
      const inner = sel.slice(notIdx + 5, innerEnd);
      const tail = sel.slice(innerEnd + 1).trim();
      if (head && !matches(el, head)) return false;
      if (matches(el, inner)) return false;
      if (tail) return matches(el, tail);
      return true;
    }
    // attribute pattern at end
    const attrMatch = sel.match(/^(.*?)(\[[^\]]+\])$/);
    if (attrMatch && attrMatch[1] !== sel) {
      const [, head, attr] = attrMatch;
      if (head && !matches(el, head)) return false;
      const m = attr.match(/^\[(\w[\w-]*)(?:=(.*))?\]$/);
      if (!m) return false;
      const [, k, vRaw] = m;
      if (vRaw === undefined) return Object.prototype.hasOwnProperty.call(el._attrs, k);
      const want = vRaw.replace(/^"|"$/g, "");
      return el._attrs[k] === want;
    }
    // .class
    if (sel.startsWith(".")) {
      return el._classNameStr.split(/\s+/).includes(sel.slice(1));
    }
    // #id
    if (sel.startsWith("#")) {
      return el._attrs.id === sel.slice(1);
    }
    // tag.class
    const tagClass = sel.match(/^([a-z]+)\.(\S+)$/i);
    if (tagClass) {
      return el.tagName === tagClass[1].toUpperCase()
        && el._classNameStr.split(/\s+/).includes(tagClass[2]);
    }
    // bare tag
    if (/^[a-z]+$/i.test(sel)) {
      return el.tagName === sel.toUpperCase();
    }
    return false;
  }

  // Walk the descendants of `root` (or registry if root is document)
  function findAll(root, selector) {
    const parts = selector.split(",").map((p) => p.trim());
    /** @type {Array<any>} */
    const out = [];
    function visit(node) {
      if (!node || !node._children) return;
      for (const child of node._children) {
        if (child && child.tagName) {
          if (parts.some((p) => matches(child, p))) out.push(child);
          visit(child);
        }
      }
    }
    visit(root);
    return out;
  }

  const document = {
    createElement: (tag) => makeElement(tag),
    // headerIcon builds SVG — keep the namespace so the test can check it
    createElementNS: (ns, tag) => Object.assign(makeElement(tag), { namespaceURI: ns }),
    createTextNode: (d) => makeText(d),
    getElementById: (id) => registry.find((e) => e._attrs.id === id) || null,
    querySelectorAll: (selector) => {
      const parts = selector.split(",").map((p) => p.trim());
      const out = registry.filter((el) => parts.some((p) => matches(el, p)));
      // forEach is already inherited from Array, but keep an explicit
      // reference so the call shape mirrors NodeList.
      return out;
    },
    get activeElement() { return activeElement; },
    // Identity only — restore treats focus on <body> / <html> as "lost with the old screen".
    body: {},
    documentElement: {},
  };

  return {
    document,
    view,
    scrollPage,
    /** Test-only hook to seed activeElement directly. */
    setActive(el) { activeElement = el; },
    /** Test-only hook to read activeElement without going through getter. */
    getActive() { return activeElement; },
    /**
     * Test-only hook: drop `node` and its subtree from the document, like
     * route() clearing the old screen — `document.querySelectorAll` stops
     * finding it.
     */
    detach(node) {
      const gone = new Set();
      const walk = (n) => { gone.add(n); for (const c of n._children || []) walk(c); };
      walk(node);
      for (let i = registry.length - 1; i >= 0; i--) if (gone.has(registry[i])) registry.splice(i, 1);
    },
    _registry: registry,
  };
}

// `instanceof Element` / `HTMLElement` inside helpers.js and bars.js — stub nodes pass by shape (they carry a tagName).
export function shapeClass() {
  const C = function () {};
  Object.defineProperty(C, Symbol.hasInstance, { value: (o) => !!o && typeof o.tagName === "string" });
  return C;
}

/**
 * helpers.js and then bars.js — the page's order — in one context over a fresh DOM stub.
 * @param {{ anchoring?: boolean }} [opts]  anchoring: the page has CSS scroll anchoring
 *   (`CSS.supports("overflow-anchor", "auto")` — read once when helpers.js loads)
 */
export function loadPage(opts = {}) {
  const dom = makeDom();
  const { view } = dom;
  const ctx = {
    console, JSON, Object, Array, Set, Map, Error, String, Number, Boolean, Math,
    document: dom.document,
    Element: shapeClass(),
    HTMLElement: shapeClass(),
    get scrollY() { return view.scrollY; },
    get innerHeight() { return view.innerHeight; },
    scrollTo(a, b) {
      const o = typeof a === "object" && a ? a : { top: b, behavior: undefined };
      dom.scrollPage(o.top, o.behavior);
    },
  };
  if (opts.anchoring) ctx.CSS = { supports: (prop, value) => prop === "overflow-anchor" && value === "auto" };
  vm.createContext(ctx);
  ctx.window = ctx;
  vm.runInContext(HELPERS_SOURCE, ctx, { filename: "helpers.js" });
  vm.runInContext(BARS_SOURCE, ctx, { filename: "bars.js" });
  return {
    helpers: ctx.appHelpers,
    bars: ctx.appBars,
    dom,
    ctx,
  };
}

// ── Top bar fixtures ──

/** 상단 바 묶음(#sticky-group) — 높이는 상태 표시줄 여백을 담은 값(62 + 60). */
export function withBar(h, height = 122.5) {
  const bar = h.helpers.el("div", { id: "sticky-group" });
  bar._height = height;
  return bar;
}

/** 화면 맨 위에 고정된 상단 바(sticky) — 스크롤해도 화면 위치가 그대로다. */
export function pinnedBar(h, height) {
  const bar = withBar(h, height);
  bar.getBoundingClientRect = () => ({ top: 0, bottom: bar._height, height: bar._height });
  return bar;
}
