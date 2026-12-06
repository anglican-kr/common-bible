// @ts-check
"use strict";

// ── 상단 바의 자리를 재는 곳 ──
// 상단 바(#sticky-group)의 아래 끝을 재고, 그 아래에 대상을 두는 스크롤을 하고, 상단 바의 크기 변화를 지켜본다. 상단 바의 아래 끝이 필요하거나
// 상단 바의 크기를 따라가야 하는 코드는 #sticky-group을 직접 재거나 지켜보지 않고 이 모듈을 쓴다. 따로 재던 곳이 화면마다 같은 문제를
// 다시 만들었다(known-issues §83, §98, 로드맵 「지금」 2번).
//
// The bar's height is never a number in the code: it grows with the font-size setting (rem), with the status-bar
// inset (its padding-top, env(safe-area-inset-top) — about 62px when an iPhone Home Screen app draws under the
// status bar) and with the resume banner and division tabs it holds. JS measures it with barBottom; CSS reads
// `--top-bar-h`, which watchBar keeps up to date. The bar is pinned at `top: 0` and sits at the very top of the
// document, so its height and its bottom edge on screen are the same number.
//
// IIFE + window 이름 공간은 helpers.js와 같다(ADR-018). index.html에서 helpers.js 바로 뒤에 불러와, 이것을 쓰는 모듈보다 먼저 실행된다.
// 이 모듈은 다른 모듈을 읽지 않는다. 끝의 export는 ESM 표시다(ADR-019).

/** @typedef {import("../types.js").AppBars} AppBars */

// The return type is declared so a function missing from `AppBars` (types.d.ts) fails typecheck here.
window.appBars = (/** @returns {AppBars} */ () => {
  /**
   * The bottom edge of the top bar, in px from the top of the viewport — what lies above it is covered.
   * Measured on every call, so it is right at that moment.
   * @returns {number}
   */
  function barBottom() {
    return document.getElementById("sticky-group")?.getBoundingClientRect().bottom ?? 0;
  }

  /**
   * How far (px) tabbar.js has moved the top bar down (`--vv-shift`) to keep it on screen while iOS has slid the visible page
   * inside the layout viewport (known-issues §88); 0 otherwise. `barBottom()` includes it. A panel placed under the top bar
   * subtracts it from its `top` and moves by `--vv-shift` in CSS like the bars, so it follows the bar when the shift changes on
   * the next scroll frame without being placed again.
   * @returns {number}
   */
  function barShift() {
    return parseFloat(document.documentElement.style.getPropertyValue("--vv-shift")) || 0;
  }

  /**
   * Scroll the page so the top of `target` sits right under the top bar — the calendar list's row of the address
   * (calendar.js), the verse a resumed chapter goes back to (views.js renderChapter). Placed again on the next
   * frame, once the layout of the new view has settled — unless the reader has started to scroll by then (wheel,
   * touch, pointer, key): placing again would take their scroll back.
   * `below` may be a function, read again at each placement: what it measures can change before the next frame. The calendar
   * list passes the length the dropped calendar has pushed it by (calendar.js scrollToRow), which grows when the calendar turns
   * to a month with more weeks; reusing the length of the first placement scrolled the row under the calendar by the difference
   * whenever the next frame came after the push had moved (known-issues §90).
   * @param {Element} target
   * @param {number | (() => number)} [below]  px to leave between the bar and the target — the calendar list's pinned week head
   */
  function scrollUnderBar(target, below = 0) {
    const place = () => {
      if (!target.isConnected) return;
      const gap = typeof below === "function" ? below() : below;
      window.scrollTo({ top: window.scrollY + target.getBoundingClientRect().top - barBottom() - gap, behavior: "instant" });
    };
    place();
    const waiting = new AbortController();
    let moved = false;
    for (const type of ["wheel", "touchstart", "pointerdown", "keydown"]) {
      window.addEventListener(type, () => { moved = true; }, { passive: true, signal: waiting.signal });
    }
    requestAnimationFrame(() => {
      waiting.abort();
      if (!moved) place();
    });
  }

  /** What runs when the top bar changes size (`onBarResize`). @type {Set<() => void>} */
  const barResizeCallbacks = new Set();

  /**
   * The app's one ResizeObserver on the top bar; app.js starts it once at boot. On every change of the bar's size it
   * mirrors the height into `--top-bar-h` on the root element, for CSS rules that must leave the bar out (the calendar
   * list's scroll-padding-top) — CSS cannot read another element's size — and then runs what `onBarResize` was given.
   * The first value is written before the first paint; the border box counts the status-bar padding.
   */
  function watchBar() {
    const bar = document.getElementById("sticky-group");
    if (!bar || typeof ResizeObserver !== "function") return;
    new ResizeObserver(() => {
      document.documentElement.style.setProperty("--top-bar-h", `${bar.getBoundingClientRect().height}px`);
      for (const fn of [...barResizeCallbacks]) {
        // One stopped by an earlier follower in this same round is not run (as a disconnected observer would not be)
        if (!barResizeCallbacks.has(fn)) continue;
        // One failing follower must not keep the others off the bar. Rethrown on its own so it is still reported.
        try { fn(); } catch (err) { queueMicrotask(() => { throw err; }); }
      }
    }).observe(bar, { box: "border-box" });
  }

  /**
   * Run `fn` each time the top bar changes size with the window left as it is: the resume banner or the division tabs
   * appear, the font size or the status-bar height changes, a late web font rewraps the title. What is placed against the
   * bar's bottom (`barBottom`) and stays on screen across such a change follows the bar through this instead of observing
   * it itself — the drop panels (drop-panel.js `track`), the calendar list's pinned week label, the note tooltip. When
   * each kept its own observer, a new one could forget it and drift off the bar (known-issues §83, §98).
   * Not run on subscribing: the caller places itself then. Returns the function that stops it; aborting `signal` does too.
   * @param {() => void} fn
   * @param {{ signal?: AbortSignal }} [opts]
   * @returns {() => void}
   */
  function onBarResize(fn, { signal } = {}) {
    if (signal?.aborted) return () => {};
    // A wrapper of its own, so the same function given twice is two subscriptions and each stop ends only its own
    const entry = () => fn();
    barResizeCallbacks.add(entry);
    const stop = () => {
      barResizeCallbacks.delete(entry);
      signal?.removeEventListener("abort", stop);
    };
    signal?.addEventListener("abort", stop, { once: true });
    return stop;
  }

  return { barBottom, barShift, scrollUnderBar, watchBar, onBarResize };
})();

export {};
