// @ts-check
"use strict";

// ── 상단 바와 화면 아래 막대의 자리를 재는 곳 ──
// 상단 바(#sticky-group)의 아래 끝을 재고, 그 아래에 대상을 두는 스크롤을 하고, 상단 바의 크기 변화를 지켜본다. 상단 바의 아래 끝이 필요하거나
// 상단 바의 크기를 따라가야 하는 코드는 #sticky-group을 직접 재거나 지켜보지 않고 이 모듈을 쓴다. 따로 재던 곳이 화면마다 같은 문제를
// 다시 만들었다(known-issues §83, §98, 로드맵 「지금」 2번). 화면 아래 막대(탭 독, 오디오 바, 선택 바, 이어 읽기 알약)가 가리기 시작하는
// 자리도 여기서 잰다(`bottomBarsTop`). iOS가 보이는 영역만 옮긴 동안 두 막대를 보이는 화면에 붙잡는 보정(known-issues §88, §93)도 여기 있다
// (`applyViewportShift`, 2026-12-11에 tabbar.js에서 옮겼다).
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
   * How far (px) the top bar is moved down (`--vv-shift`, `applyViewportShift` below) to keep it on screen while iOS has slid
   * the visible page inside the layout viewport (known-issues §88); 0 otherwise. `barBottom()` includes it. A panel placed
   * under the top bar subtracts it from its `top` and moves by `--vv-shift` in CSS like the bars, so it follows the bar when
   * the shift changes on the next scroll frame without being placed again.
   * @returns {number}
   */
  function barShift() {
    return parseFloat(document.documentElement.style.getPropertyValue("--vv-shift")) || 0;
  }

  /**
   * How far (px) the bars at the bottom are moved (`--vv-bottom-shift`, `applyViewportShift` below): down with the top bar,
   * and up while the fixed-position rectangle is taller than the window (known-issues §93). Negative is up; 0 when neither.
   * @returns {number}
   */
  function bottomBarShift() {
    return parseFloat(document.documentElement.style.getPropertyValue("--vv-bottom-shift")) || 0;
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

  // ── 화면 아래 막대 ──
  // 화면 아래에 뜨는 막대: 작은 화면의 탭 독, 오디오 바, 북마크 선택의 바와 그 위에 뜨는 카운트 칩. 절 선택 바는 고른 절 가까이에
  // 뜨는 바라 화면 아래의 막대가 아니다(ADR-096 §7). 이 막대들
  // 위에 무엇을 두는 코드(하단 알림 열, tabbar.js)와 이 막대들에 가린 글을 빼는 코드(장을 읽은 시간, reading-progress.js)가 이 목록을
  // 쓴다. 새 하단 막대는 여기에 더한다. 전에는 두 곳이 목록을 따로 적어, 읽은 시간은 선택 바와 알약에 가린 절도 보인 것으로 셌다
  // (사용자 결정 2026-12-07로 합쳤다, pending-decisions 1-1).
  // 큰 화면의 떠 있는 플레이어도 화면 아래에 있는 동안 하단 막대로 센다(ADR-100 §4). 위로 옮겼거나 붙였으면 화면의 위쪽 절반이라 세지 않는다.
  const BOTTOM_BARS = "#tab-dock, #audio-bar, #audio-sheet[data-place='float'], #bm-select-bar, #bm-select-count";

  /**
   * The highest top among `rects` that lies in the lower half of a viewport `viewportHeight` tall, or `viewportHeight` when
   * none does: the line below which the bottom bars cover the page. An empty box is a hidden bar; a box whose top is in the
   * upper half is not at the bottom (the large layout's resume banner sticks under the header); one below the screen covers
   * nothing.
   * @param {ReadonlyArray<{ top: number, height: number }>} rects
   * @param {number} viewportHeight
   * @returns {number}
   */
  function barsTopOf(rects, viewportHeight) {
    let line = viewportHeight;
    for (const r of rects) if (r.height > 0 && r.top >= viewportHeight / 2 && r.top < line) line = r.top;
    return line;
  }

  /**
   * Where the bottom bars shown now start covering the page, in px from the top of the viewport; the viewport's height when
   * none is shown. Measured on every call, so it is right at that moment (the bars move with scroll, rotation, audio and the
   * selection modes).
   * @returns {number}
   */
  function bottomBarsTop() {
    const rects = [...document.querySelectorAll(BOTTOM_BARS)].map((e) => e.getBoundingClientRect());
    return barsTopOf(rects, window.innerHeight);
  }


  // ── 상단 바와 하단 막대를 보이는 화면에 붙잡기(known-issues §88) ──
  // 2026-12-11에 tabbar.js에서 옮겼다(사용자 결정 2026-12-11, 로드맵 「지금」). 막대의 자리를 정하는 코드를 이 모듈 한곳에 둔다.
  // iOS 26의 Safari와 홈 화면 앱은 이따금 보이는 영역(visual viewport)만 스크롤하고, 고정 위치와 고정되는 상단 바가 기준으로 삼는
  // 영역(layout viewport)은 그대로 둔다. 그러면 상단 바와 탭 바가 본문과 함께 올라가고 화면 아래가 빈다(사용자 보고 2026-11-30,
  // 성서 목록을 끝까지 내린 아이폰 화면에서 142pt). 키보드를 띄웠다 내린 뒤에 생긴다는 보고가 많다(WebKit 297779, Apple 포럼 800125).
  // 그 차이(visualViewport.offsetTop)만큼 상단 바의 고정 자리(top)를 내리고 하단 막대를 옮겨(translate) 화면에 붙잡는다. 어긋나지
  // 않은 동안은 아무것도 하지 않는다.
  // 아이폰 홈 화면 앱은 기준 영역이 보이는 화면보다 상태 표시줄 높이만큼 긴 상태로 열리기도 한다(known-issues §93, 2026-12-03에 받은
  // 화면 진단: innerHeight 812, 고정 위치의 기준 영역과 100vh 874). 그동안 화면 아래의 막대는 그 차이(62pt)만큼 화면 밖에 놓이고,
  // 보이는 영역은 그 차이 안에서 오르내린다. 그래서 하단 막대는 내려간 길이에서 그 차이를 뺀 만큼 옮긴다(`bottomShift`).
  // ── BEGIN VIEWPORT ── (tests/unit/bars.test.js 가 슬라이스해 검증)
  const NO_KEYBOARD_INPUTS = new Set(["checkbox", "radio", "button", "submit", "reset", "range", "color", "file", "image", "hidden"]);
  /**
   * Whether focus on `el` brings up the keyboard (or the select picker), during which iOS rightly scrolls the visual viewport
   * inside the layout viewport to keep the field in view.
   * @param {{ tagName: string, type?: string, isContentEditable?: boolean } | null | undefined} el
   */
  function isTextEntry(el) {
    if (!el) return false;
    if (el.isContentEditable) return true;
    if (el.tagName === "TEXTAREA" || el.tagName === "SELECT") return true;
    if (el.tagName === "INPUT") return !NO_KEYBOARD_INPUTS.has(String(el.type || "text").toLowerCase());
    return false;
  }
  /**
   * How far (px) the visible page sits below the layout viewport that fixed and sticky boxes are laid out against, when that is
   * the bug and not pinch zoom or the keyboard: the bars are moved down by this much.
   * @param {{ offsetTop: number, scale: number } | null | undefined} vv  window.visualViewport
   * @param {boolean} editing  a field that brings up the keyboard has focus (or just lost it)
   * @returns {number}
   */
  function viewportShift(vv, editing) {
    if (!vv || editing) return 0;
    // Pinch zoom pans the visual viewport over a still layout viewport by design.
    if (Math.abs(vv.scale - 1) > 0.01) return 0;
    return vv.offsetTop >= 1 ? vv.offsetTop : 0;
  }
  /**
   * How much taller (px) the rectangle that fixed boxes are laid out against is than the window, when that is the iOS home
   * screen app state below and the bars at the bottom sit this far under the visible page. 0 everywhere else: the state was
   * measured only there, and a browser's own bars or a keyboard may open the same gap for other reasons.
   * @param {{ scale: number } | null | undefined} vv  window.visualViewport
   * @param {number} fixedHeight  height of a `position: fixed; top: 0; bottom: 0` box
   * @param {number} innerHeight  window.innerHeight
   * @param {boolean} standalone  the iOS home screen app (`navigator.standalone`)
   * @param {boolean} editing  a field that brings up the keyboard has focus (or just lost it)
   * @returns {number}
   */
  function layoutSurplus(vv, fixedHeight, innerHeight, standalone, editing) {
    if (!standalone || editing) return 0;
    // iOS reports the zoomed (smaller) height as innerHeight during pinch zoom.
    if (vv && Math.abs(vv.scale - 1) > 0.01) return 0;
    if (!(fixedHeight > 0) || !(innerHeight > 0)) return 0;
    const surplus = fixedHeight - innerHeight;
    // The surplus is the status bar, which is under 100px (pre-fetch.js `launchShift`); anything else is not this state.
    return surplus >= 1 && surplus < 100 ? surplus : 0;
  }
  /**
   * How far (px) the bars at the bottom move to sit at the bottom of the visible page: down with the top bar (`shift`), and up
   * by the surplus. Negative moves them up.
   * @param {number} shift  viewportShift()
   * @param {number} surplus  layoutSurplus()
   * @returns {number}
   */
  function bottomShift(shift, surplus) {
    return shift - surplus;
  }
  // ── END VIEWPORT ──

  // The keyboard takes a moment to slide away after the field loses focus, and iOS scrolls the visual viewport back meanwhile.
  // That offset is real, so wait for it to settle before reading any leftover offset as the bug.
  const KEYBOARD_SETTLE_MS = 600;
  let _keyboardSettleUntil = 0;
  let _viewportFrame = 0;
  let _viewportShift = 0;
  let _bottomShift = 0;
  /** @type {HTMLDivElement | null} */
  let _fixedProbe = null;
  /**
   * The rectangle that position: fixed boxes are laid out against, measured off a hidden `position: fixed; top: 0; bottom: 0`
   * box made on the first call. The shift reads its height; the dev screen diagnostics (tabbar.js) read its top and height too.
   * @returns {DOMRect}
   */
  function fixedBox() {
    if (!_fixedProbe) {
      _fixedProbe = document.createElement("div");
      _fixedProbe.setAttribute("aria-hidden", "true");
      _fixedProbe.style.cssText = "position:fixed;top:0;bottom:0;left:0;width:0;visibility:hidden;pointer-events:none";
      document.body.appendChild(_fixedProbe);
    }
    return _fixedProbe.getBoundingClientRect();
  }
  function applyViewportShift() {
    _viewportFrame = 0;
    const editing = isTextEntry(/** @type {HTMLElement | null} */ (document.activeElement))
      || performance.now() < _keyboardSettleUntil;
    const vv = window.visualViewport;
    const shift = viewportShift(vv, editing);
    const standalone = /** @type {Navigator & { standalone?: boolean }} */ (navigator).standalone === true;
    const surplus = layoutSurplus(vv, fixedBox().height, window.innerHeight, standalone, editing);
    const bottom = bottomShift(shift, surplus);
    if (shift === _viewportShift && bottom === _bottomShift) return;
    _viewportShift = shift;
    _bottomShift = bottom;
    const root = document.documentElement;
    const on = shift !== 0 || bottom !== 0;
    // Both are set while either is: the rules under html.vv-shifted read both, and `barShift` and `bottomBarShift` read them.
    if (on) {
      root.style.setProperty("--vv-shift", `${shift}px`);
      root.style.setProperty("--vv-bottom-shift", `${bottom}px`);
    } else {
      root.style.removeProperty("--vv-shift");
      root.style.removeProperty("--vv-bottom-shift");
    }
    root.classList.toggle("vv-shifted", on);
  }
  // A rAF requested from a scroll event runs in the same frame (scroll steps come before animation frame callbacks).
  function scheduleViewportShift() {
    if (!_viewportFrame) _viewportFrame = requestAnimationFrame(applyViewportShift);
  }
  if (window.visualViewport) {
    window.visualViewport.addEventListener("scroll", scheduleViewportShift, { passive: true });
    window.visualViewport.addEventListener("resize", scheduleViewportShift, { passive: true });
    window.addEventListener("scroll", scheduleViewportShift, { passive: true });
    window.addEventListener("resize", scheduleViewportShift, { passive: true });
    document.addEventListener("focusin", scheduleViewportShift);
    document.addEventListener("focusout", (e) => {
      if (!isTextEntry(/** @type {HTMLElement | null} */ (e.target))) return;
      _keyboardSettleUntil = performance.now() + KEYBOARD_SETTLE_MS;
      setTimeout(scheduleViewportShift, KEYBOARD_SETTLE_MS);
    });
    scheduleViewportShift();
  }

  // ── 상태 표시줄 자리가 흐린 방식으로 열린 앱을 한 번 다시 불러오기(known-issues §126, ADR-087) ──
  // 아이폰 홈 화면 앱은 열 때마다 페이지를 상태 표시줄 아래에서 시작하게 하거나 그 밑까지 그린다. 밑까지 그린 방식에서만 iOS가 상태 표시줄 자리를
  // 흐리게 하고, 앱을 끄고 다시 열면 사라진다(사용자 확인 2026-12-16). 다시 불러오기가 같은 일을 하는지 보려고 dev에서만 한 번 해 본다.
  // ── BEGIN STATUS_BAR_BLUR ── (tests/unit/bars.test.js가 슬라이스해 검증)
  /**
   * Whether iOS draws the page under the status bar: the Home Screen app in portrait, with a status-bar inset and a window as tall as
   * the screen. Measured on an iPhone: 62 and 874 of 874 in the blurred state, 0 and 812 of 874 in the other one.
   * @param {{ standalone: boolean, portrait: boolean, safeTop: number, innerH: number, screenH: number }} s
   * @returns {boolean}
   */
  function pageUnderStatusBar(s) {
    return s.standalone && s.portrait && s.safeTop > 0 && s.innerH >= s.screenH;
  }
  /**
   * What to do about the blurred state: nothing (not blurred, or already reloaded once in this launch), wait (something is in
   * progress that a reload would lose), or reload.
   * @param {boolean} under  `pageUnderStatusBar`
   * @param {boolean} tried  the page was reloaded for this already, or it cannot be noted
   * @param {boolean} busy  something is in progress (app.js `updateBlocked`)
   * @returns {"none" | "wait" | "reload"}
   */
  function statusBarAction(under, tried, busy) {
    if (!under || tried) return "none";
    return busy ? "wait" : "reload";
  }
  const STATUS_BAR_SETTLE_MS = 1500;
  const STATUS_BAR_CONFIRM_MS = 1000;
  const STATUS_BAR_RETRY_MS = 5000;
  /**
   * When to look at the state: 1.5s after the last of a run of events (a resize, the return from the background, a page show), not
   * after the first. Turning the phone from landscape back to portrait gives the blurred values (62, 874 of 874) for about 0.3s
   * before the usual ones (0, 812) on an iPhone (2026-12-23 diagnostics, issue #1031); a look timed from the first event of the turn
   * could land in them. A state that looks blurred is measured once more 1s later and reloads only if it still is, in case the
   * settling values come without an event. While `busy`, it measures again 5s later and confirms 1s after that, as at first.
   * @template T
   * @param {{
   *   measure: () => T & { standalone: boolean, portrait: boolean, safeTop: number, innerH: number, screenH: number },
   *   visible: () => boolean, tried: () => boolean, busy: () => boolean, reload: (sample: T) => void,
   *   setTimeout: (fn: () => void, ms: number) => number, clearTimeout: (id: number) => void,
   * }} o
   * @returns {{ later: () => void }}
   */
  function statusBarWatcher(o) {
    let timer = 0;
    let confirming = false;
    /** @param {() => void} fn @param {number} ms */
    const arm = (fn, ms) => {
      if (timer) o.clearTimeout(timer);
      timer = o.setTimeout(() => { timer = 0; fn(); }, ms);
    };
    const check = () => {
      const second = confirming;
      confirming = false;
      if (!o.visible()) return;
      const sample = o.measure();
      const action = statusBarAction(pageUnderStatusBar(sample), o.tried(), o.busy());
      if (action === "none") return;
      if (!second) { confirming = true; arm(check, STATUS_BAR_CONFIRM_MS); return; }
      if (action === "wait") { arm(check, STATUS_BAR_RETRY_MS); return; }
      o.reload(sample);
    };
    return { later: () => { confirming = false; arm(check, STATUS_BAR_SETTLE_MS); } };
  }
  // ── END STATUS_BAR_BLUR ──
  const STATUS_BAR_KEY = "bible-statusbar-reload";

  /** The note of the reload for the diagnostics (screen report), or null when this launch made none. @returns {string | null} */
  function statusBarReloadNote() {
    try { return sessionStorage.getItem(STATUS_BAR_KEY); } catch { return null; }
  }

  /**
   * Reloads the page once when the app is in the blurred state. `reload` keeps the screen (app.js); `busy` tells whether a reload
   * would lose something. Checked 1.5s after the start and after the last of a run of resizes, returns from the background and page
   * shows, while the page is visible, and confirmed 1s later (`statusBarWatcher`); a reload waits for `busy` to clear, measuring
   * again 5s later. At most one reload per launch: the note
   * stays in `sessionStorage` until the app is closed, and tells the reloaded page's report what the page was before.
   * @param {() => void} reload
   * @param {() => boolean} busy
   */
  function watchStatusBarMode(reload, busy) {
    const { later } = statusBarWatcher({
      measure: () => ({
        standalone: /** @type {Navigator & { standalone?: boolean }} */ (navigator).standalone === true,
        portrait: window.innerHeight > window.innerWidth, safeTop: measureSafeTop(), innerH: window.innerHeight, screenH: window.screen.height,
      }),
      visible: () => document.visibilityState === "visible",
      tried: () => statusBarReloadNote() !== null,
      busy,
      reload: ({ safeTop, innerH, screenH }) => {
        try {
          sessionStorage.setItem(STATUS_BAR_KEY, JSON.stringify({ at: new Date().toISOString(), safeTop, inner: innerH, screen: screenH }));
        } catch { return; } // a note that cannot be kept could not stop a second reload
        reload();
      },
      setTimeout: (fn, ms) => window.setTimeout(fn, ms),
      clearTimeout: (id) => window.clearTimeout(id),
    });
    later();
    window.addEventListener("resize", later, { passive: true });
    window.addEventListener("pageshow", later);
    document.addEventListener("visibilitychange", later);
  }
  /** The status-bar inset (`env(safe-area-inset-top)`) in px, read off a box of its own. */
  function measureSafeTop() {
    const box = document.createElement("div");
    box.setAttribute("aria-hidden", "true");
    box.style.cssText = "position:absolute;top:0;left:0;width:0;height:0;visibility:hidden;pointer-events:none;padding-top:env(safe-area-inset-top)";
    document.body.appendChild(box);
    const px = parseFloat(getComputedStyle(box).paddingTop) || 0;
    box.remove();
    return px;
  }

  return { barBottom, barShift, bottomBarShift, fixedBox, scrollUnderBar, watchBar, onBarResize, bottomBarsTop, barsTopOf, watchStatusBarMode, statusBarReloadNote };
})();

export {};
