// @ts-check
"use strict";

// Overlay/dialog lifecycle controller (ADR-032). One factory gathers the
// open/close + `.hidden` toggle + scrim + trapFocus + Escape + setInert +
// focus-restore plumbing that was hand-rolled at 12 call sites (bookmark
// modals/drawer, install modal, cite sheet, settings/chapter popovers). Built
// on `window.appHelpers` primitives — no framework, no deps. IIFE + window
// namespace mirrors helpers.js (ADR-018) + ESM marker (ADR-019).
//
// Migration note: this is introduced one overlay at a time (ADR-032 "점진
// 교체"). The Escape key is *opt-in* per overlay (`closeOnEsc`) precisely so a
// freshly-migrated dialog can keep deferring to a pre-existing stacked Escape
// router (e.g. bookmark.js's document-level handler that closes the topmost of
// confirm > import > merge > save > drawer) until every
// sibling migrates and that router can be retired wholesale. Turning closeOnEsc
// on while such a router still runs would double-handle Escape and close the
// dialog *and* whatever sits beneath it.

/** @typedef {import("../types.js").AppOverlay} AppOverlay */

// The return type is declared so a member missing from `AppOverlay` (types.d.ts) fails typecheck here, not
// later in whichever module destructures it (helpers.js does the same for `AppHelpers`).
window.appOverlay = (/** @returns {AppOverlay} */ () => {
  const { setInert, trapFocus, dragReleaseAction, isLargeLayout } = window.appHelpers;

  /**
   * @typedef {Object} OverlayOptions
   * @property {HTMLElement} panel  Dialog root; shown/hidden via `.hidden`.
   * @property {HTMLElement | null} [scrim]  Optional backdrop, toggled with the panel.
   * @property {boolean | (() => boolean)} [modal]  Whether the open panel blocks the rest of the app. Default true. When false
   *   (read at each open), the background stays usable: no `inert`, no focus trap, no outside-click close. The small layout's
   *   drop-down calendar is non-modal: the list it pushes down can be scrolled and tapped (ADR-058 §3).
   * @property {string | null} [inertSelectors]  Background `inert` targets (delegated to `setInert`).
   * @property {string | null} [rootClass]  Class added to `<html>` while open (e.g. cite sheet).
   * @property {boolean} [closeOnEsc]  Escape (document keydown) closes. Default false — see migration note.
   * @property {boolean} [closeOnOutside]  Click outside the panel closes (popovers). Default false.
   * @property {string | null} [outsideIgnore]  Selector of trigger(s) to ignore on outside-click (so the toggle button doesn't reopen).
   * @property {HTMLElement} [trapContainer]  Focus-trap root; defaults to `panel`.
   * @property {(() => (HTMLElement | null)) | HTMLElement | string | null} [initialFocus]  Focused after open (next frame).
   * @property {boolean | HTMLElement} [returnFocus]  Restore focus on close. `true` (default) = element focused just before open; or an explicit element.
   * @property {string | null} [ariaExpanded]  Selector of trigger(s) whose `aria-expanded` mirrors the open state.
   * @property {(() => void) | null} [onOpen]
   * @property {(() => void) | null} [onClose]  Runs before focus restore, so it can tear down child state first.
   * @property {((panel: HTMLElement, finalizeHide: () => void) => void) | null} [closeTransition]
   *   Animated/async dismiss. When set, close() runs the logical close
   *   immediately (scrim hide, inert off, trap/listener teardown, onClose, focus
   *   restore) but DEFERS `panel.hidden = true` to `finalizeHide` — call it when
   *   the exit animation ends. A re-open before then cancels the pending hide
   *   (sequence-guarded), so rapid close→open never hides the freshly reopened
   *   panel. Without it, the panel hides synchronously.
   * @property {(() => void) | null} [onNavigateAway]  Set this and a route change
   *   (closeAllOverlays) no longer hides the still-visible panel at once: it calls
   *   this instead — after close() when the panel was open, as is when it was
   *   already mid-dismiss — and the exit animation finishes over the incoming view.
   *   The small layout's drop-down calendar folds up over the new screen and puts
   *   the screen it pushed down back in place (ADR-058 §3).
   * @property {boolean} [followsAudio]  A sheet that stays open while the audio engine moves the screen along
   *   (`route({ followsAudio })`), and that `anyOverlayShown({ exceptFollowsAudio })` does not count (ADR-073 §3).
   */

  // Registry of every createOverlay instance so closeAllOverlays() can dismiss
  // all open overlays on a route change without the router hardcoding each one
  // (ADR-034 PR5b).
  /**
   * `blocking` says whether the overlay, while open, blocks the rest of the app (its `modal` at the last open).
   * `followsAudio` marks a sheet that stays open while the audio engine moves the screen along (ADR-073 §3).
   * @type {{ panel: HTMLElement, controller: { close: () => void, readonly isOpen: boolean }, onNavigateAway: (() => void) | null, blocking: () => boolean, followsAudio: boolean }[]}
   */
  const _overlayRegistry = [];

  // Close every currently-open overlay (route() calls this on navigation).
  // controller.close() runs the full unwind (scrim / inert / focus trap /
  // onClose / focus restore). The force-hide is keyed off panel VISIBILITY, not
  // isOpen: animated-dismiss overlays (closeTransition — cite sheet, drawer) set
  // isOpen=false immediately but keep the panel visible until the exit animation
  // ends, so a navigation mid-dismiss must still force the panel hidden now or it
  // lingers over the incoming view (matches the old closeIfOpen `!node.hidden`
  // contract; Bugbot PR #227). An overlay made with `onNavigateAway` is the
  // exception: its exit animation is meant to play over the incoming view (its
  // closeTransition still hides it when the animation ends), and the hook runs
  // whether the route found it open or already mid-dismiss. Detached panels
  // (per-open-rebuilt overlays whose element was replaced, e.g. chapter picker) are
  // pruned so the list stays bounded.
  // `keepNonBlocking`: the same address is being redrawn (synced settings changed what the screen shows), so an open
  // overlay that does not block the app (the small layout's drop-down calendar) stays open over the redrawn screen.
  // 다른 기기에서 받은 설정으로 다시 그릴 때 열어 둔 달력이 접혔다(코드 리뷰 2026-11-28, ADR-058 §3).
  // `keepFollowsAudio`: the audio engine is moving the screen to the next chapter, so a `followsAudio` sheet (the player
  // sheet) stays open over it. 재생 모듈이 소리를 따라 화면을 옮길 때 플레이어 시트가 닫히지 않게 한다(ADR-073 §3).
  /** @param {{ keepNonBlocking?: boolean, keepFollowsAudio?: boolean }} [opts] */
  function closeAllOverlays({ keepNonBlocking = false, keepFollowsAudio = false } = {}) {
    for (let i = _overlayRegistry.length - 1; i >= 0; i--) {
      const { panel, controller, onNavigateAway, blocking, followsAudio } = _overlayRegistry[i];
      if (!panel.isConnected) { _overlayRegistry.splice(i, 1); continue; }
      // Also when it is mid-dismiss: its own exit animation finishes and settles it. onNavigateAway would cut that short.
      if (keepFollowsAudio && followsAudio && (controller.isOpen || !panel.hidden)) continue;
      if (keepNonBlocking && !blocking() && (controller.isOpen || !panel.hidden)) continue;
      if (controller.isOpen) controller.close();
      if (panel.hidden) continue;
      if (onNavigateAway) onNavigateAway();
      else panel.hidden = true;
    }
  }

  // 열린 창이 하나도 없을 때 실행할 일. route()가 열린 창을 모두 닫으므로, 화면을 다시 그리는 일은 열린 창이 없을 때로 미룬다.
  /** @type {Array<() => void>} */
  const _whenClear = [];

  // 뒤를 막는 창만 센다. 뒤를 막지 않는 패널(작은 화면의 달력)은 같은 주소를 다시 그려도 열린 채로 있으므로(`closeAllOverlays`의
  // `keepNonBlocking`) 다시 그리기를 미룰 까닭이 없다. 미루면 달력을 닫을 때까지 아래 화면이 옛 내용이다(코드 리뷰 2026-11-28)
  function anyOverlayOpen() {
    return _overlayRegistry.some(({ panel, controller, blocking }) => panel.isConnected && controller.isOpen && blocking());
  }

  // 뒤를 막지 않는 패널까지 열린 창을 모두 센다. 자동 업데이트는 창이 하나라도 열려 있으면 화면을 다시 불러오지 않는다(ADR-067 §2).
  // `exceptFollowsAudio`: not counting the player sheet, which is open while the user just listens (`window.userBusy`, ADR-073 §3).
  // `exceptPanel`: not counting that one panel — the update dialog, which holds nothing to lose and must not hold back the
  // update it announces (app.js `idleForUpdate`, ADR-075 §2).
  /** @param {{ exceptFollowsAudio?: boolean, exceptPanel?: HTMLElement | null }} [opts] */
  function anyOverlayShown({ exceptFollowsAudio = false, exceptPanel = null } = {}) {
    return _overlayRegistry.some(({ panel, controller, followsAudio }) =>
      panel.isConnected && controller.isOpen && panel !== exceptPanel && !(exceptFollowsAudio && followsAudio));
  }

  function flushWhenClear() {
    if (anyOverlayOpen()) return;
    for (const fn of _whenClear.splice(0)) fn();
  }

  /**
   * 뒤를 막는 창이 하나도 없으면 `fn`을 바로 실행하고, 있으면 마지막 창이 닫힌 뒤에 실행한다. 설정 팝오버를 닫으면서 다른 창(앱 설치 안내,
   * 동기화 해제 확인)을 연 경우에 그 창을 닫지 않고 다시 그리려는 것이다(ADR-041 §6, PR #542 리뷰).
   * @param {() => void} fn
   */
  function whenNoOverlayOpen(fn) {
    _whenClear.push(fn);
    flushWhenClear();
  }

  /**
   * Build a controller for a single overlay. Returns stable `open`/`close`
   * handles plus an `isOpen` getter; both are idempotent (re-`open` while open
   * or `close` while closed is a no-op).
   *
   * @param {OverlayOptions} opts
   * @returns {{ open: (returnFocusEl?: HTMLElement | null) => void, close: () => void, readonly isOpen: boolean }}
   */
  function createOverlay(opts) {
    const {
      panel,
      scrim = null,
      modal = true,
      inertSelectors = null,
      rootClass = null,
      closeOnEsc = false,
      closeOnOutside = false,
      outsideIgnore = null,
      trapContainer = undefined,
      initialFocus = null,
      returnFocus = true,
      ariaExpanded = null,
      onOpen = null,
      onClose = null,
      closeTransition = null,
      onNavigateAway = null,
      followsAudio = false,
    } = opts;

    // A swipe on the scrim never scrolls the page behind it (_containTouchScroll).
    if (scrim) _containTouchScroll(scrim);

    let _open = false;
    // Read at open so one overlay can be modal in one layout and not in the other; close() undoes what open() did.
    let _modal = true;
    // Monotonic guard bumped on every open + close. A deferred (animated) hide
    // captures the seq at close time and only fires if it's still current —
    // a re-open (which bumps the seq) cancels a pending hide.
    let _seq = 0;
    /** @type {(() => void) | null} */
    let _trapCleanup = null;
    /** @type {HTMLElement | null} */
    let _returnTarget = null;
    /** @type {((e: KeyboardEvent) => void) | null} */
    let _escHandler = null;
    /** @type {((e: MouseEvent) => void) | null} */
    let _outsideHandler = null;

    /** @param {"true" | "false"} val */
    function setAriaExpanded(val) {
      if (!ariaExpanded) return;
      document.querySelectorAll(ariaExpanded).forEach((t) => t.setAttribute("aria-expanded", val));
    }

    /** @returns {HTMLElement | null} */
    function resolveInitialFocus() {
      if (!initialFocus) return null;
      if (typeof initialFocus === "function") return initialFocus();
      if (typeof initialFocus === "string") {
        return /** @type {HTMLElement | null} */ (panel.querySelector(initialFocus));
      }
      return initialFocus;
    }

    /**
     * @param {HTMLElement | null} [explicitReturn]  Override the focus-restore
     *   target (else the element focused just before open, when returnFocus).
     */
    function open(explicitReturn) {
      // A dialog that builds its buttons on every open (the bookmark save dialog) gets them in the layout's order here,
      // also when it rebuilds while already open; the ones in index.html were ordered at startup (ADR-095 §4).
      if (confirmRow) orderConfirmButtons(confirmRow.matches, panel);
      if (_open) return;
      _open = true;
      _seq++; // cancel any pending deferred hide from a prior animated close
      _modal = typeof modal === "function" ? modal() : modal;
      // One layer at a time: a blocking overlay closes any open non-blocking one first. The small layout's drop-down
      // calendar sits above every sheet and scrim, so a sheet opened from the screen it pushed down (a citation chip in
      // the lectionary) would otherwise open under it and leave it usable (ADR-058 §3). Before the focus capture below,
      // so focus the closing one hands back is what this one returns to.
      if (_modal) {
        for (const entry of _overlayRegistry) {
          if (entry.controller !== controller && entry.controller.isOpen && !entry.blocking()) entry.controller.close();
        }
      }

      _returnTarget =
        explicitReturn !== undefined
          ? explicitReturn
          : returnFocus === true
            ? /** @type {HTMLElement | null} */ (document.activeElement)
            : returnFocus instanceof HTMLElement
              ? returnFocus
              : null;

      if (scrim) scrim.hidden = false;
      panel.hidden = false;
      if (rootClass) document.documentElement.classList.add(rootClass);
      if (inertSelectors && _modal) setInert(true, inertSelectors);
      setAriaExpanded("true");

      if (_modal) _trapCleanup = trapFocus(trapContainer || panel);

      if (closeOnEsc) {
        _escHandler = (e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            close();
          }
        };
        document.addEventListener("keydown", _escHandler);
      }

      if (closeOnOutside && _modal) {
        // Attach next frame so the very click that opened the overlay doesn't
        // bubble straight into this handler and close it immediately. The seq check drops the frame of an open that
        // was closed and reopened before it: that reopen queues its own, and two would leave one listener unremovable.
        const attachSeq = _seq;
        requestAnimationFrame(() => {
          if (!_open || attachSeq !== _seq) return;
          _outsideHandler = (e) => {
            const t = e.target;
            // The path is fixed when the event is dispatched, so a click whose handler re-rendered the panel (the
            // pressed node is gone from it by now) still counts as inside — panel.contains(t) would say outside.
            if (e.composedPath().includes(panel) || (t instanceof Node && panel.contains(t))) return;
            if (outsideIgnore && t instanceof Element && t.closest(outsideIgnore)) return;
            close();
          };
          document.addEventListener("click", _outsideHandler);
        });
      }

      if (onOpen) onOpen();

      // A close (or close and reopen) before the next frame cancels this focus: it would move focus off the element
      // close() handed it back to, onto the closing panel, which then hides and leaves focus on <body>.
      const openSeq = _seq;
      requestAnimationFrame(() => {
        if (!_open || openSeq !== _seq) return;
        const target = resolveInitialFocus();
        if (target && typeof target.focus === "function") target.focus();
      });
    }

    function close() {
      if (!_open) return;
      _open = false;
      const mySeq = ++_seq;

      // Logical close runs immediately regardless of animation: the scrim,
      // background inert, focus trap, listeners and focus are all released now
      // so the app is interactive even while an exit animation plays.
      if (scrim) scrim.hidden = true;
      if (rootClass) document.documentElement.classList.remove(rootClass);
      if (inertSelectors && _modal) setInert(false, inertSelectors);
      setAriaExpanded("false");

      if (_trapCleanup) { _trapCleanup(); _trapCleanup = null; }
      if (_escHandler) { document.removeEventListener("keydown", _escHandler); _escHandler = null; }
      if (_outsideHandler) { document.removeEventListener("click", _outsideHandler); _outsideHandler = null; }

      if (onClose) onClose();

      if (_returnTarget && typeof _returnTarget.focus === "function") {
        // Guard: a re-render in onClose may have detached the element.
        try { _returnTarget.focus(); } catch { /* element gone — ignore */ }
      }
      _returnTarget = null;

      // Hide the panel: synchronously by default, or deferred to the exit
      // animation when closeTransition is set. The seq guard drops the hide if
      // the overlay was reopened in the meantime.
      if (closeTransition) {
        closeTransition(panel, () => { if (mySeq === _seq) panel.hidden = true; });
      } else {
        panel.hidden = true;
      }
      // 기다리는 일이 있으면 이 닫기가 끝난 뒤에 본다. 같은 누름으로 다른 창을 바로 열었으면 그 창이 닫힐 때까지 기다린다
      if (_whenClear.length) Promise.resolve().then(flushWhenClear);
    }

    const controller = {
      open,
      close,
      get isOpen() { return _open; },
    };
    // Per-open-rebuilt overlays push a fresh instance each time; closeAllOverlays
    // prunes detached panels (ADR-034 PR5b).
    _overlayRegistry.push({ panel, controller, onNavigateAway, blocking: () => _modal, followsAudio });
    return controller;
  }

  // ── A swipe on a sheet or a scrim does not scroll the page behind ───────────
  // A swipe that nothing under the finger can scroll goes on to the page (scroll chaining), so the page behind a fixed
  // sheet or scrim scrolls (iOS Safari, Chrome; the player sheet on an iPhone 2026-12-10). `overscroll-behavior: contain`
  // does not stop that where the box under the finger does not overflow (iOS). So a move is cancelled unless a box
  // between the finger and the panel can still scroll that way, or the seek bar (a range input) takes a sideways drag.
  // A move that starts diagonally is judged the same way: let through, it would start the page's scroll. Two fingers
  // (zoom) and the drag of a text selection's handles are left to the browser.

  /**
   * @param {EventTarget | null} target
   * @param {HTMLElement} panel
   * @param {number} dx  this move of the finger: > 0 right, which scrolls a box toward its left edge
   * @param {number} dy  this move of the finger: > 0 down, which scrolls a box toward its top
   * @returns {boolean} whether a box from target up to panel takes the move itself
   */
  function _takesMove(target, panel, dx, dy) {
    const sideways = Math.abs(dx) > Math.abs(dy);
    for (let el = target instanceof Element ? target : null; el; el = el.parentElement) {
      // Blink and WebKit drag a range input in its own handling of the touch, which a cancelled move skips.
      if (sideways && el instanceof HTMLInputElement && el.type === "range") return true;
      if (sideways) {
        if (el.scrollWidth > el.clientWidth + 1) {
          const overflow = getComputedStyle(el).overflowX;
          if ((overflow === "auto" || overflow === "scroll")
              && (dx > 0 ? el.scrollLeft > 0 : el.scrollLeft + el.clientWidth < el.scrollWidth - 1)) return true;
        }
      } else if (el.scrollHeight > el.clientHeight + 1) {
        const overflow = getComputedStyle(el).overflowY;
        if ((overflow === "auto" || overflow === "scroll")
            && (dy > 0 ? el.scrollTop > 0 : el.scrollTop + el.clientHeight < el.scrollHeight - 1)) return true;
      }
      if (el === panel) break;
    }
    return false;
  }

  /** @param {HTMLElement} panel  a sheet, or a scrim */
  function _containTouchScroll(panel) {
    let lastX = 0;
    let lastY = 0;
    // Keep the point of the finger left as touches[0]: after a pinch the remaining finger may be another one, and a
    // stale point would read as one long move in the wrong direction.
    /** @param {TouchEvent} e */
    const track = (e) => {
      if (!e.touches.length) return;
      lastX = e.touches[0].clientX;
      lastY = e.touches[0].clientY;
    };
    panel.addEventListener("touchstart", track, { passive: true });
    panel.addEventListener("touchend", track, { passive: true });
    panel.addEventListener("touchcancel", track, { passive: true });
    panel.addEventListener("touchmove", (e) => {
      if (e.touches.length !== 1) { track(e); return; }
      const { clientX, clientY } = e.touches[0];
      const dx = clientX - lastX;
      const dy = clientY - lastY;
      lastX = clientX;
      lastY = clientY;
      // A move the browser already scrolls with can no longer be cancelled.
      if (!e.cancelable || (dx === 0 && dy === 0)) return;
      // The handles of a text selection in the sheet (a citation's words) are dragged by the browser.
      const selection = getSelection();
      if (selection && !selection.isCollapsed && selection.anchorNode && panel.contains(selection.anchorNode)) return;
      if (!_takesMove(e.target, panel, dx, dy)) e.preventDefault();
    }, { passive: false });
  }

  // ── Bottom-sheet drag plumbing (ADR-032 §2) ─────────────────────────────────
  // Shared pointer batching for drag-resizable bottom sheets, factored out of
  // the bookmark drawer + cite sheet (which previously hand-rolled identical
  // pointerdown→capture→move→up handlers, sharing only the pure
  // `dragReleaseAction`). The lifecycle (open/close, scrim, focus) is the
  // overlay's / caller's concern; this only wires the drag gesture.

  // The large layout shows these sheets as fixed-size side panels, the small
  // layout as bottom sheets (ADR-050 §2). helpers.js LARGE_LAYOUT_QUERY is the
  // condition CSS writes, so the gesture and the look always agree.
  const _isSidePanel = () => isLargeLayout();

  /**
   * Drag the sheet's top handle to resize, and release to close / snap-min /
   * stay (small layout only; the large layout uses a fixed side panel and this
   * is a no-op).
   * The move clamp's lower bound is 0 (NOT the rest min) so the user can drag
   * visually below the rest height — that's the affordance the snap-close
   * gesture needs, and a hard rest-min clamp would make `dragReleaseAction`'s
   * close branch unreachable (Bugbot caught exactly that regression).
   *
   * @param {HTMLElement} handle
   * @param {HTMLElement} sheet
   * @param {{ onClose: () => void, maxRatio?: number, minHeight?: () => number, fitContent?: boolean }} opts
   *   onClose runs when the release gesture decides "close"; the caller owns the
   *   actual dismiss (and any inline-height reset). maxRatio caps the dragged
   *   height as a fraction of viewport height (default 0.9). minHeight, read on
   *   each release, raises the rest min above 30vh (px) for a sheet whose fixed
   *   rows would leave its content out of sight there. fitContent is for a sheet
   *   as tall as its content (the player sheet): a release that does not close
   *   clears the dragged height, so the sheet goes back to its content's height
   *   instead of resting shorter (its rows pushed into a scroll) or taller (empty
   *   space under them).
   */
  function attachSheetDrag(handle, sheet, { onClose, maxRatio = 0.9, minHeight, fitContent = false }) {
    _containTouchScroll(sheet);
    let startY = 0;
    let startH = 0;
    /** @param {number} clientY */
    function onMove(clientY) {
      const delta = startY - clientY;
      const newH = Math.min(Math.max(startH + delta, 0), window.innerHeight * maxRatio);
      sheet.style.height = `${newH}px`;
    }
    /** @param {PointerEvent} e */
    function onPointerMove(e) { onMove(e.clientY); }
    function onPointerUp() {
      handle.removeEventListener("pointermove", onPointerMove);
      const vh = window.innerHeight;
      const restMin = Math.min(Math.max(vh * 0.3, minHeight ? minHeight() : 0), vh * maxRatio);
      const action = dragReleaseAction(sheet.offsetHeight, vh, restMin);
      if (action === "close") onClose();
      else if (fitContent) sheet.style.height = "";
      else if (action === "snap-min") sheet.style.height = `${restMin}px`;
    }
    handle.addEventListener("pointerdown", (e) => {
      if (_isSidePanel()) return; // large layout: fixed-size side panel
      e.preventDefault();
      startY = e.clientY;
      startH = sheet.offsetHeight;
      handle.setPointerCapture(e.pointerId);
      handle.addEventListener("pointermove", onPointerMove);
      handle.addEventListener("pointerup", onPointerUp, { once: true });
    });
  }

  /**
   * Desktop-only (wide + mouse): drag a left-edge handle to resize the side
   * panel's width. Drag left widens; clamp to [minWidthRem, maxRatio·viewport-width].
   * The small layout is a no-op (the sheet is a bottom drawer there).
   * The floor is in rem so it follows the font-size setting like the panel's own
   * CSS width (ADR-055 §1); it is read at each pointerdown.
   *
   * @param {HTMLElement} handle
   * @param {HTMLElement} sheet
   * @param {{ minWidthRem?: number, maxRatio?: number }} [opts]
   */
  function attachSheetResize(handle, sheet, { minWidthRem = 13.3, maxRatio = 0.85 } = {}) {
    let startX = 0;
    let startW = 0;
    let minWidth = 0;
    /** @param {PointerEvent} e */
    function onPointerMove(e) {
      const delta = startX - e.clientX; // drag left = wider
      const newW = Math.min(Math.max(startW + delta, minWidth), window.innerWidth * maxRatio);
      sheet.style.width = `${newW}px`;
    }
    function onPointerUp() {
      handle.removeEventListener("pointermove", onPointerMove);
    }
    handle.addEventListener("pointerdown", (e) => {
      if (!_isSidePanel()) return; // small layout: bottom sheet, no width resize
      e.preventDefault();
      startX = e.clientX;
      startW = sheet.offsetWidth;
      minWidth = minWidthRem * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 18);
      handle.setPointerCapture(e.pointerId);
      handle.addEventListener("pointermove", onPointerMove);
      handle.addEventListener("pointerup", onPointerUp, { once: true });
    });
  }

  // ── 확인 창의 단추 차례(ADR-095 §3, §4) ──
  // 휴대폰은 세로로 쌓아 주된 동작이 위(data-confirm-rank 1), 「취소」가 아래(3)다. 큰 화면과 가로로 든 휴대폰은 가로 한 줄에 「취소」가
  // 왼쪽, 주된 동작이 오른쪽 끝이다. Tab과 스크린 리더가 보이는 차례를 따르도록 CSS로 뒤집지 않고 문서의 차례를 바꾼다(WCAG 2.4.3,
  // 1.3.2). The query is the one css/style.css writes for the row layout.
  const CONFIRM_ROW_QUERY = "(min-width: 700px) and (min-height: 600px), (orientation: landscape) and (max-height: 500px)";

  /**
   * Put every confirm dialog's buttons in the order its layout shows them.
   * @param {boolean} row @param {ParentNode} [root]  only the dialogs inside it (an overlay being opened)
   */
  function orderConfirmButtons(row, root = document) {
    /** @param {Element} b */
    const rank = (b) => Number(/** @type {HTMLElement} */ (b).dataset.confirmRank) || 2;
    for (const box of root.querySelectorAll(".confirm-actions")) {
      const buttons = [...box.querySelectorAll(":scope > [data-confirm-rank]")];
      const sorted = [...buttons].sort((a, b) => (row ? rank(b) - rank(a) : rank(a) - rank(b)));
      if (sorted.every((b, i) => b === buttons[i])) continue;
      // Moving a node drops its focus: a button focused while the window turned keeps it.
      const focused = document.activeElement;
      box.append(...sorted);
      if (focused instanceof HTMLElement && box.contains(focused) && document.activeElement !== focused) {
        focused.focus({ preventScroll: true });
      }
    }
  }
  // A page without the DOM query (a unit test's stub document) has no dialogs to order.
  const confirmRow = typeof document.querySelectorAll === "function" ? window.matchMedia?.(CONFIRM_ROW_QUERY) : undefined;
  if (confirmRow) {
    orderConfirmButtons(confirmRow.matches);
    confirmRow.addEventListener?.("change", (e) => orderConfirmButtons(e.matches));
  }

  return { createOverlay, closeAllOverlays, whenNoOverlayOpen, anyOverlayOpen, anyOverlayShown, attachSheetDrag, attachSheetResize };
})();

// ESM module marker (ADR-019). No runtime effect; signals TypeScript that
// this file is module-scoped, isolating function/typedef names.
export {};
