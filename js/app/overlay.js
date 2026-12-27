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
  const { setInert, trapFocus, dragReleaseAction, isLargeLayout, isTwoColumn, LARGE_LAYOUT_QUERY, TWO_COLUMN_QUERY, SHEET_INERT_SELECTORS } =
    window.appHelpers;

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
   * @property {(() => boolean) | null} [popover]  True where (asked at each open) a panel that is not a right panel is a popover
   *   that blocks nothing: a press outside it closes it as one outside the right panel shown as a popover does (`attachOutside`,
   *   ADR-097 §7, §9), and opening it closes such a popover that is open, as popovers close each other. The large layout's
   *   chapter picker, under the title button (ADR-099 §3, issue #1142).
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
   * @property {(() => boolean) | null} [staysOnNavigate]  Asked by a route change (closeAllOverlays) with the new address
   *   already in place: true keeps the open panel open over the new screen. The PC's bookmark panel stays while the reader
   *   moves inside the Bible tab (ADR-097 §7). Also asked when a blocking overlay opens: true keeps a non-blocking one
   *   open under it (the large layout's player, ADR-100 §7).
   * @property {(() => (HTMLElement | null)) | null} [returnFocusTo]  Asked at close: an element it returns takes the place of
   *   the one focus would go back to, and is focused without scrolling the page (the propers panel that followed the screen
   *   to another rubric, ADR-086 §9). Null keeps it.
   * @property {(() => (HTMLElement | null)) | null} [returnFocusFallback]  Where focus goes on close when the element it
   *   would go back to has left the page or is hidden (a screen redrawn under a panel that stayed open).
   * @property {SidePanelOptions | null} [sidePanel]  On the large layout the panel is the floating right panel (ADR-097 §3-§6).
   *   Its mode follows the window, not `modal`: beside the screen as a second column ("dock", 1180px and wider), over the
   *   screen without dimming it ("float"), or over a dimmed screen ("cover", when `cover` says so). Only "cover" blocks the
   *   app. The mode is set again when the window crosses either width while the panel is open. On the small layout the
   *   overlay is what its other options say (a sheet).
   */

  /**
   * @typedef {Object} SidePanelOptions
   * @property {boolean | (() => boolean)} [cover]  Whether the panel dims and blocks the screen when there are no two columns.
   * @property {(() => boolean) | null} [asSheet]  True where the large layout opens it as its bottom sheet after all (the
   *   citations below two columns, ADR-097 §5, ADR-105 §5). Asked again when the window changes.
   * @property {(() => boolean) | null} [popover]  True where the large layout opens it as a popover under the element that
   *   opened it instead (the bookmark list below two columns, ADR-097 §7, ADR-105 §5): it covers nothing, moves nothing, is a
   *   named region, and a press outside it closes it. Asked at each open and when the mode is set again.
   * @property {(() => (HTMLElement | null)) | null} [anchor]  The popover hangs under this element (its right edge on the
   *   element's); without one, or when it is not on screen, where a floating panel's top stands.
   * @property {import("../types.js").SidePanelDock | null} [dock]  The panel can stand on the left too (ADR-104): registered by
   *   this, it gets its side (remembered on the device), the handle and its menu in its head, its opening buttons' side and
   *   the width rules. Without it a right panel stays on the right.
   * @property {boolean} [overOthers]  As a popover it opens over an open right panel and leaves it open, instead of closing
   *   it as a right panel does (the 글자 popover, ADR-101 §6). Opening a right panel still closes it.
   * @property {(() => void) | null} [onLayoutChange]  Runs after the mode was set again on a crossing of either width, with
   *   the panel still open. When the window became the small layout the panel is its sheet again by then (no mode); the
   *   hook decides whether it goes on as the sheet, is closed, or becomes a screen.
   */

  /** @typedef {"dock" | "float" | "cover" | "popover"} SidePanelMode */

  /**
   * The right panel's mode now (ADR-097 §4, §5). Null on the small layout.
   * @param {SidePanelOptions} side @returns {SidePanelMode | null}
   */
  function sidePanelMode(side) {
    if (!isLargeLayout() || side.asSheet?.()) return null;
    if (side.popover?.()) return "popover";
    if (isTwoColumn()) return "dock";
    const cover = typeof side.cover === "function" ? side.cover() : !!side.cover;
    return cover ? "cover" : "float";
  }

  // Registry of every createOverlay instance so closeAllOverlays() can dismiss
  // all open overlays on a route change without the router hardcoding each one
  // (ADR-034 PR5b).
  /**
   * `blocking` says whether the overlay, while open, blocks the rest of the app (its `modal` at the last open).
   * `followsAudio` marks a sheet that stays open while the audio engine moves the screen along (ADR-073 §3).
   * `relayout` is set for a side panel (ADR-097): it sets the mode again when the window crosses a width.
   * `staysOnNavigate` keeps an open panel over the new screen when it says so (closeAllOverlays).
   * `place` puts an open popover under its anchor again (a resize). `overOthers` marks the 글자 popover (`sidePanel.overOthers`).
   * `dock`, `side` and `openSeq` are a panel's registration to stand left too, the side it stands on, and when it was opened (ADR-104).
   * `asPopover` says whether it is open as a popover that is not a right panel (`popover`, the large layout's chapter picker).
   * @type {{ panel: HTMLElement, controller: { close: (opts?: { fromOutside?: boolean, keepFocus?: boolean }) => void, readonly isOpen: boolean, readonly sideMode: SidePanelMode | null }, onNavigateAway: (() => void) | null, blocking: () => boolean, followsAudio: boolean, relayout: ((opts?: { animate?: boolean }) => void) | null, staysOnNavigate: (() => boolean) | null, place: (() => void) | null, overOthers: boolean, dock: import("../types.js").SidePanelDock | null, side: () => "left" | "right", openSeq: () => number, asPopover: () => boolean, key: string, cell: () => DockCell | null, assign: (side: DockSide, cell: DockCell, opts?: { quiet?: boolean }) => void }[]}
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
  // A blocking one mid-dismiss finishes its exit animation too: the redraw waits for the last window to close, so it always
  // lands during that animation (routing.js `redrawIfSyncedSettingsChanged`, ADR-041 §8).
  // `keepFollowsAudio`: the audio engine is moving the screen to the next chapter, so a `followsAudio` sheet (the player
  // sheet) stays open over it. 재생 모듈이 소리를 따라 화면을 옮길 때 플레이어 시트가 닫히지 않게 한다(ADR-073 §3).
  /** @param {{ keepNonBlocking?: boolean, keepFollowsAudio?: boolean }} [opts] */
  function closeAllOverlays({ keepNonBlocking = false, keepFollowsAudio = false } = {}) {
    for (let i = _overlayRegistry.length - 1; i >= 0; i--) {
      const { panel, controller, onNavigateAway, blocking, followsAudio, staysOnNavigate } = _overlayRegistry[i];
      if (!panel.isConnected) { _overlayRegistry.splice(i, 1); continue; }
      if (controller.isOpen && staysOnNavigate?.()) continue;
      // Also when it is mid-dismiss: its own exit animation finishes and settles it. onNavigateAway would cut that short.
      if (keepFollowsAudio && followsAudio && (controller.isOpen || !panel.hidden)) continue;
      if (keepNonBlocking && (!blocking() || !controller.isOpen) && (controller.isOpen || !panel.hidden)) continue;
      if (controller.isOpen) controller.close();
      if (panel.hidden) continue;
      if (onNavigateAway) onNavigateAway();
      else panel.hidden = true;
    }
  }

  // 열린 창이 하나도 없을 때 실행할 일. route()가 열린 창을 모두 닫으므로, 화면을 다시 그리는 일은 열린 창이 없을 때로 미룬다.
  /** @type {Array<{ fn: () => void, exceptStaying: boolean }>} */
  const _whenClear = [];

  // 뒤를 막는 창만 센다. 뒤를 막지 않는 패널(작은 화면의 달력)은 같은 주소를 다시 그려도 열린 채로 있으므로(`closeAllOverlays`의
  // `keepNonBlocking`) 다시 그리기를 미룰 까닭이 없다. 미루면 달력을 닫을 때까지 아래 화면이 옛 내용이다(코드 리뷰 2026-11-28)
  // `exceptStaying`: not counting a blocking one that a redraw of this same address keeps open (its `staysOnNavigate`,
  // asked at the current address) — the large layout's settings over the book list (ADR-092 §3). 다시 그려도 닫히지 않는
  // 창을 기다리면 그 창을 닫을 때까지 뒤의 목록이 옛 내용이다(ADR-041 §8).
  /** @param {{ exceptStaying?: boolean }} [opts] */
  function anyOverlayOpen({ exceptStaying = false } = {}) {
    return _overlayRegistry.some(({ panel, controller, blocking, staysOnNavigate }) =>
      panel.isConnected && controller.isOpen && blocking() && !(exceptStaying && staysOnNavigate?.()));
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
    if (!_whenClear.length) return;
    const all = anyOverlayOpen();
    if (all && anyOverlayOpen({ exceptStaying: true })) return;
    const due = _whenClear.filter((w) => !all || w.exceptStaying);
    for (const w of due) _whenClear.splice(_whenClear.indexOf(w), 1);
    for (const { fn } of due) fn();
  }

  /**
   * 뒤를 막는 창이 하나도 없으면 `fn`을 바로 실행하고, 있으면 마지막 창이 닫힌 뒤에 실행한다. 설정 팝오버를 닫으면서 다른 창(동기화 해제
   * 확인)을 연 경우에 그 창을 닫지 않고 다시 그리려는 것이다(ADR-041 §6, PR #542 리뷰).
   * `exceptStaying`: also when the only ones left stay open over a redraw of this address (`anyOverlayOpen`).
   * @param {() => void} fn
   * @param {{ exceptStaying?: boolean }} [opts]
   */
  function whenNoOverlayOpen(fn, { exceptStaying = false } = {}) {
    _whenClear.push({ fn, exceptStaying });
    flushWhenClear();
  }

  // ── Two panels a side, in a top and a bottom cell (ADR-106) ──
  // Which open panel stands in which cell and which closes is decided here alone, from what stands where now and what
  // happened (an open, a close, a move from the menu, a change of the window). Pure: no DOM, so the unit tests run it.

  /** @typedef {"left" | "right"} DockSide */
  /** @typedef {"top" | "bottom"} DockPos */
  /** @typedef {"full" | "top" | "bottom"} DockCell */
  /**
   * @typedef {Object} DockItem  What stands in a column, or is about to.
   * @property {string} id
   * @property {string} place  what the device remembers: "left" | "right" (a side only) | "left-top" | … (a cell)
   * @property {number} seq  when it was opened (`openSeq`)
   * @property {boolean} [pinned]  the PC's docked player: never closed by these rules, and it decides the gathered column
   * @property {boolean} [rightOnly]  a column panel without `dock` (the search's book choice): the right side only
   * @property {boolean} [covers]  under two columns it covers the screen (the book choice): it shares no column with the player
   * @property {DockSide | null} [side]  where it stands now (null for the one being opened)
   * @property {DockCell | null} [cell]
   */
  /**
   * @typedef {Object} DockState
   * @property {DockItem[]} items  everything standing in a column, with the one an "open" event names among them
   * @property {0 | 1 | 2} columns  the columns shown: none (under two columns), one (both sides do not fit), two
   * @property {DockSide | null} [gather]  the side the one column stands on, as last decided
   * @property {string | null} [focusId]  the item focus is in
   * @property {{ type: "open" | "close" | "move" | "refit", id?: string, to?: string }} event
   */
  /**
   * @typedef {Object} DockResult
   * @property {{ id: string, side: DockSide, cell: DockCell }[]} items  where each item left open stands
   * @property {string[]} close  the items to close
   * @property {DockSide | null} gather
   * @property {Record<string, string>} places  what the device remembers anew
   */

  /** @param {string | undefined} place @returns {{ side: DockSide, pos: DockPos | null }} */
  function parsePlace(place) {
    const [side, pos] = String(place ?? "right").split("-");
    return { side: side === "left" ? "left" : "right", pos: pos === "top" || pos === "bottom" ? pos : null };
  }
  /** @param {DockItem} it @returns {DockSide} the side it is remembered on (the book choice: the right) */
  const memSideOf = (it) => (it.rightOnly ? "right" : parsePlace(it.place).side);
  /** @param {DockPos} p @returns {DockPos} */
  const otherPos = (p) => (p === "top" ? "bottom" : "top");

  /**
   * Two meeting in one column (ADR-106 §2): a remembered cell first; the same cell wanted, the one remembered on that side,
   * then the one opened first; neither with a cell, the player on top, else the one opened first.
   * @param {DockItem} a @param {DockItem} b @param {DockSide} side @returns {[DockItem, DockItem]} top, bottom
   */
  function pairCells(a, b, side) {
    const pa = parsePlace(a.place).pos;
    const pb = parsePlace(b.place).pos;
    const first = a.seq <= b.seq ? a : b;
    if (pa && pb && pa === pb) {
      const homeA = memSideOf(a) === side;
      const homeB = memSideOf(b) === side;
      const win = homeA !== homeB ? (homeA ? a : b) : first;
      const lose = win === a ? b : a;
      return pa === "top" ? [win, lose] : [lose, win];
    }
    if (pa) return pa === "top" ? [a, b] : [b, a];
    if (pb) return pb === "top" ? [b, a] : [a, b];
    if (a.pinned !== b.pinned) return a.pinned ? [a, b] : [b, a];
    return first === a ? [a, b] : [b, a];
  }

  /**
   * The cell a panel opened into a full column takes, and so closes the one in it (ADR-106 §4): its remembered cell, or the
   * cell of the column's first-opened panel; the player's cell never.
   * @param {DockItem} incoming @param {DockItem[]} col  the two standing there @returns {DockItem} the one to close
   */
  function displaced(incoming, col) {
    const want = parsePlace(incoming.place).pos;
    const closable = col.filter((c) => !c.pinned);
    if (want) {
      const at = col.find((c) => c.cell === want);
      if (at && !at.pinned) return at;
    }
    return [...closable].sort((a, b) => a.seq - b.seq)[0];
  }

  /**
   * Where everything stands after `state.event` (ADR-106 §2-§6, design §15.4).
   * @param {DockState} state @returns {DockResult}
   */
  function arrangeDock(state) {
    const { columns, event } = state;
    /** @type {string[]} */
    const close = [];
    /** @type {Record<string, string>} */
    const places = {};
    /** @type {DockItem[]} */
    let items = state.items.map((it) => ({ ...it }));
    const target = items.find((it) => it.id === event.id) ?? null;
    if (event.type === "close") items = items.filter((it) => it.id !== event.id);
    const opening = event.type === "open" ? target : null;
    const shut = (/** @type {DockItem} */ it) => { close.push(it.id); items = items.filter((x) => x !== it); };
    const put = (/** @type {DockItem} */ it, /** @type {DockSide} */ side, /** @type {DockCell} */ cell) => { it.side = side; it.cell = cell; };
    /** Two standing in one column, in distinct cells. */
    const together = (/** @type {DockItem} */ a, /** @type {DockItem} */ b) =>
      !!a.side && a.side === b.side && (a.cell === "top" || a.cell === "bottom") && (b.cell === "top" || b.cell === "bottom") && a.cell !== b.cell;
    /** Lay a column of up to two: alone the whole column; a pair already together keeps its cells, else meets by §2. */
    const layColumn = (/** @type {DockItem[]} */ col, /** @type {DockSide} */ side) => {
      if (col.length === 1) put(col[0], side, "full");
      else if (col.length === 2) {
        const [a, b] = col;
        if (together(a, b)) { put(a, side, /** @type {DockCell} */ (a.cell)); put(b, side, /** @type {DockCell} */ (b.cell)); }
        else { const [top, bottom] = pairCells(a, b, side); put(top, side, "top"); put(bottom, side, "bottom"); }
      }
    };
    /** The side the one column must stand on: the right while the book choice is open, else the docked player's. */
    const forced = () => {
      if (items.some((it) => it.rightOnly)) return /** @type {DockSide} */ ("right");
      const pinned = items.find((it) => it.pinned);
      return pinned ? memSideOf(pinned) : null;
    };
    const firstOf = (/** @type {DockItem[]} */ list) => [...list].sort((a, b) => a.seq - b.seq)[0];
    /** @type {DockSide | null} */
    let gather = null;

    if (columns === 0) {
      // Under two columns (ADR-104 §7): one panel, and the PC's docked player above it on the right (ADR-100 §6).
      const rest = items.filter((it) => !it.pinned);
      if (rest.length > 1) {
        const keep = opening && !opening.pinned ? opening
          : rest.find((it) => it.id === state.focusId) ?? [...rest].sort((a, b) => b.seq - a.seq)[0];
        for (const it of rest) if (it !== keep) shut(it);
      }
      // A covering panel covers the player too: it takes no cell under it, and the player keeps the whole column.
      for (const it of items) if (it.covers) put(it, "right", "full");
      const col = [...items.filter((it) => it.pinned).slice(0, 1), ...items.filter((it) => !it.pinned && !it.covers)];
      if (col.length === 1) put(col[0], "right", "full");
      else if (col.length === 2) { put(col[0], "right", "top"); put(col[1], "right", "bottom"); }
    } else if (columns === 2) {
      if (opening) {
        const side = memSideOf(opening);
        const col = items.filter((it) => it !== opening && it.side === side);
        if (col.length >= 2) {
          const out = displaced(opening, col);
          const cell = /** @type {DockCell} */ (out.cell);
          shut(out);
          put(opening, side, cell);
        } else if (col.length === 1) {
          const [top, bottom] = pairCells(opening, col[0], side);
          put(top, side, "top"); put(bottom, side, "bottom");
        } else put(opening, side, "full");
      } else if (event.type === "move" && target && event.to) {
        const { side, pos } = parsePlace(event.to);
        const want = /** @type {DockPos} */ (pos ?? "top");
        const fromSide = /** @type {DockSide} */ (target.side);
        const fromCell = /** @type {DockCell} */ (target.cell);
        target.place = event.to;
        places[target.id] = event.to;
        const col = items.filter((it) => it !== target && it.side === side);
        let swapped = false;
        if (col.length >= 2) {
          // A full column: the one in the chosen cell takes this one's place, and remembers it (ADR-106 §6).
          const other = col.find((c) => c.cell === want) ?? col[0];
          places[other.id] = fromCell === "full" ? fromSide : `${fromSide}-${fromCell}`;
          other.place = places[other.id];
          put(other, fromSide, fromCell);
          swapped = true;
          put(target, side, want);
        } else if (col.length === 1) {
          put(target, side, want);
          put(col[0], side, otherPos(want));
        } else put(target, side, "full");
        if (fromSide !== side && !swapped) {
          const stay = items.filter((it) => it !== target && it.side === fromSide);
          if (stay.length === 1) put(stay[0], fromSide, "full");
        }
      } else if (event.type === "close") {
        for (const side of /** @type {DockSide[]} */ (["left", "right"])) {
          const col = items.filter((it) => it.side === side);
          if (col.length === 1) put(col[0], side, "full");
        }
      } else {
        // A window that holds both sides: each goes to the side it is remembered on (ADR-106 §5).
        for (const side of /** @type {DockSide[]} */ (["left", "right"])) {
          const col = items.filter((it) => memSideOf(it) === side);
          while (col.length > 2) {
            const out = displaced(col[col.length - 1], col.slice(0, -1));
            shut(out);
            col.splice(col.indexOf(out), 1);
          }
          layColumn(col, side);
        }
      }
    } else if (opening) {
      // One column (ADR-106 §5): what opens joins it.
      const before = items.filter((it) => it !== opening);
      if (!before.length) {
        gather = forced() ?? memSideOf(opening);
        put(opening, gather, "full");
      } else if (before.length === 1) {
        const [y] = before;
        gather = forced() ?? /** @type {DockSide} */ (y.side ?? memSideOf(y));
        const [top, bottom] = pairCells(opening, y, gather);
        put(top, gather, "top"); put(bottom, gather, "bottom");
      } else {
        const was = /** @type {DockSide} */ (before[0].side ?? memSideOf(before[0]));
        const out = displaced(opening, before);
        const cell = /** @type {DockCell} */ (out.cell === "top" || out.cell === "bottom" ? out.cell : "top");
        shut(out);
        // Decided after the close: the book choice closed lets the docked player go back to its side (ADR-104 §8). The side
        // was the closed one's and neither left remembers it: the first opened of the two decides it again.
        gather = forced() ?? (items.some((it) => memSideOf(it) === was) ? was : memSideOf(firstOf(items)));
        const [rest] = items.filter((it) => it !== opening);
        put(opening, gather, cell);
        if (rest) put(rest, gather, otherPos(/** @type {DockPos} */ (cell)));
      }
    } else if (event.type === "move" && target && event.to) {
      const { side, pos } = parsePlace(event.to);
      const want = /** @type {DockPos} */ (pos ?? "top");
      target.place = event.to;
      places[target.id] = event.to;
      const other = items.find((it) => it !== target);
      gather = side;
      if (other) { put(target, side, want); put(other, side, otherPos(want)); } else put(target, side, "full");
    } else {
      // A close, or the window came to show one column (or a font size or the screen changed): keep up to two, gathered.
      if (items.length > 2) {
        const rank = (/** @type {DockItem} */ it) => (it.pinned ? 0 : it.id === state.focusId ? 1 : it.rightOnly ? 2 : 3);
        const order = [...items].sort((a, b) => rank(a) - rank(b) || b.seq - a.seq);
        for (const it of order.slice(2)) shut(it);
      }
      if (items.length === 1) {
        // Alone it goes back to the side it is remembered on: there is nothing to gather it with.
        gather = forced() ?? memSideOf(items[0]);
        put(items[0], gather, "full");
      } else if (items.length === 2) {
        const [a, b] = items;
        gather = forced() ?? (together(a, b) ? /** @type {DockSide} */ (a.side) : memSideOf(firstOf(items)));
        layColumn(items, gather);
      }
    }
    return {
      items: items.filter((it) => it.side && it.cell).map((it) => ({ id: it.id, side: /** @type {DockSide} */ (it.side), cell: /** @type {DockCell} */ (it.cell) })),
      close, gather, places,
    };
  }

  /**
   * The side menu's four rows for an item (ADR-106 §6, design §15.5): each says whether pressing it would do something.
   * @param {DockState} state  (its event is ignored) @param {string} id
   * @returns {{ place: string, side: DockSide, pos: DockPos, disabled: boolean }[]}
   */
  function dockMenuRows(state, id) {
    const me = state.items.find((it) => it.id === id);
    /** @type {{ place: string, side: DockSide, pos: DockPos, disabled: boolean }[]} */
    const rows = [];
    for (const side of /** @type {DockSide[]} */ (["left", "right"])) {
      for (const pos of /** @type {DockPos[]} */ (["top", "bottom"])) {
        let disabled = !me || !me.side || state.columns === 0 || !!me.rightOnly;
        if (!disabled && me) {
          const col = state.items.filter((it) => it !== me && it.side === side);
          if (side === me.side) disabled = me.cell === "full" || me.cell === pos;
          else if (state.columns === 1) {
            disabled = (state.items.some((it) => it.pinned && it !== me)) || (side === "left" && state.items.some((it) => it.rightOnly));
          } else if (col.length >= 2) {
            const occupant = col.find((c) => c.cell === pos);
            disabled = !!occupant?.rightOnly && me.side === "left";
          }
        }
        rows.push({ place: `${side}-${pos}`, side, pos, disabled });
      }
    }
    return rows;
  }

  /**
   * The side menu's rows and the drop's cells, by side (ADR-107 §2, user's direction 2026-12-25): a side the panel would
   * stand alone on is one row (「왼쪽으로 이동」, the whole column; only the side is remembered); a side it would share
   * with another is that side's two cells (「왼쪽 위로 이동」, 「왼쪽 아래로 이동」), and a full side's two cells swap
   * places. Built from the four rows (`dockMenuRows`, the four-row menu ADR-106 §6 had): to go back to it, use those.
   * @param {DockState} state  (its event is ignored) @param {string} id
   * @returns {{ place: string, side: DockSide, pos: DockPos | null, disabled: boolean }[]}
   */
  function dockMoveRows(state, id) {
    const four = dockMenuRows(state, id);
    const me = state.items.find((it) => it.id === id);
    /** @type {{ place: string, side: DockSide, pos: DockPos | null, disabled: boolean }[]} */
    const out = [];
    for (const side of /** @type {DockSide[]} */ (["left", "right"])) {
      const pair = four.filter((r) => r.side === side);
      // On a window of one column the whole column goes with it, so it shares that side with all the others.
      const others = state.items.filter((it) => it !== me && (state.columns === 1 || it.side === side));
      if (others.length) out.push(...pair);
      else out.push({ place: side, side, pos: null, disabled: pair.every((r) => r.disabled) });
    }
    return out;
  }

  /**
   * @typedef {Object} DropZone  A cell a dragged handle can be let go in (ADR-107 §2, design §16.4).
   * @property {string} place  the menu row's place ("left-top" …)
   * @property {DockSide} side
   * @property {DockPos | null} pos  null: the whole column (a side it would stand alone on)
   * @property {{ left: number, top: number, right: number, bottom: number }} hit  where the pointer picks it (window px)
   * @property {{ left: number, top: number, right: number, bottom: number }} box  the box drawn for it
   */
  /**
   * The cells a handle can be let go in (ADR-107 §2, design §16.4): one for each menu row that can be pressed (`dockMoveRows`:
   * a row without a cell is the whole column, top to bottom). Each stands
   * in the column where the panel would stand after the drop: on a window that holds both sides, the two still columns;
   * on one that holds one, that side alone (the other side's column falls over the reading column now, where it would
   * stand once the column crossed). A cell is picked from the column's inner edge out to the window's edge, and from under
   * the top bar down; the top and the bottom part at the column's middle height.
   * The player, which may also float, picks a cell only in the window's edge band (`band` px, where a release docked it
   * before cells, ADR-100 §5), from the window's top: anywhere else it floats (ADR-107 §5).
   * @param {{ rows: { place: string, side: DockSide, pos: DockPos | null, disabled: boolean }[], columns: number,
   *   metrics: { vw: number, vh: number, width: number, panelW: number, edge: number, gap: number, topBar: number }, band?: number }} o
   * @returns {DropZone[]}
   */
  function dockDropZones({ rows, columns, metrics, band }) {
    const { vw, vh, width, panelW, edge, gap, topBar } = metrics;
    const both = columns === 2 ? twoColumnPlaces({ vw, width, panelW, edge, gap, left: true, right: true }) : null;
    const top = topBar + edge;
    const bottom = vh - edge;
    const mid = (top + bottom) / 2;
    /** @type {DropZone[]} */
    const zones = [];
    for (const row of rows) {
      if (row.disabled) continue;
      const p = both ?? twoColumnPlaces({ vw, width, panelW, edge, gap, left: row.side === "left", right: row.side === "right" });
      const off = p ? (row.side === "left" ? p.leftPanel : p.rightPanel) : null;
      if (off === null) continue;
      const left = row.side === "left" ? off : vw - off - panelW;
      const right = left + panelW;
      const upper = row.pos !== "bottom";
      const lower = row.pos !== "top";
      const inner = band ? (row.side === "left" ? band : vw - band) : row.side === "left" ? right : left;
      zones.push({
        place: row.place, side: row.side, pos: row.pos,
        hit: { left: row.side === "left" ? 0 : inner, right: row.side === "left" ? inner : vw,
          top: upper ? (band ? 0 : topBar) : mid, bottom: lower ? vh : mid },
        box: { left, right, top: upper ? top : mid + edge / 2, bottom: lower ? bottom : mid - edge / 2 },
      });
    }
    return zones;
  }

  /** The cell the pointer is in, or null outside them all. @param {DropZone[]} zones @param {number} x @param {number} y */
  function dockDropAt(zones, x, y) {
    return zones.find((z) => x >= z.hit.left && x < z.hit.right && y >= z.hit.top && y < z.hit.bottom) ?? null;
  }

  // ── Panels on the left and the right (ADR-104), two a side (ADR-106) ──
  // A panel registered with `sidePanel.dock` stands where the reader put it, a side or a cell of it, on a window two
  // columns wide; where it stands among the others `arrangeDock` decides. The place is kept on the device.

  /** @type {Record<string, import("../types.js").PanelPlace> | null} */
  let _sides = null;
  /** The places the reader chose, read once from the device (`bible-panel-sides`); kept here too when storage is blocked. */
  function sides() {
    if (!_sides) _sides = window.appStorage?.loadPanelSides?.() ?? {};
    return _sides;
  }
  let _openCounter = 0;
  /** The keys of panels registered without `dock` (the book choice), for `arrangeDock`. */
  let _keyCounter = 0;

  /** @param {SidePanelMode | null} mode  whether a panel in that mode stands in a column (not the bookmark popover) */
  function takesColumn(mode) {
    return !!mode && mode !== "popover";
  }

  /** The columns shown now: none under two columns (and on the small layout), one where both sides do not fit, two. */
  function columnsNow() {
    if (!isLargeLayout() || !isTwoColumn()) return /** @type {0} */ (0);
    return bothFit() ? /** @type {2} */ (2) : /** @type {1} */ (1);
  }

  /** The PC's docked player in the cells (ADR-106 §1, §12): only while it is docked and open (audio-sheet.js). */
  /** @type {{ docked: boolean, seq: number, side: DockSide | null, cell: DockCell | null }} */
  const _player = { docked: false, seq: 0, side: null, cell: null };
  /** The side the one column stands on (ADR-106 §5), as `arrangeDock` last decided. @type {DockSide | null} */
  let _gather = null;

  /** Whether the search's book choice (a column panel without `dock`, the right only) stands in a column now. */
  function rightOnlyOpen() {
    return columnEntries().some((e) => !e.dock);
  }

  /**
   * The side a registered panel's opening buttons stand on (ADR-104 §5, ADR-106 §7): where the reader put it, on a window
   * two columns wide; on a window of one column with the PC's player docked, the player's side. Not where a panel stands
   * gathered for a while (ADR-106 §5): the buttons do not move as other panels open and close.
   * @param {string} id @returns {DockSide}
   */
  function sideOf(id) {
    if (!isLargeLayout() || !isTwoColumn()) return "right";
    if (_player.docked && !bothFit()) return playerSide();
    return parsePlace(sides()[id]).side;
  }

  /**
   * Whether the PC's docked player may stand on the left now (ADR-100 §6, ADR-104 §8): on a window two columns wide, and not
   * while the search's book choice, which stands on the right only, is open in a window too narrow for both.
   */
  function playerCanLeft() {
    if (!isLargeLayout() || !isTwoColumn()) return false;
    return bothFit() || !rightOnlyOpen();
  }

  /** The side the docked player stands on now, or would dock on (ADR-106 §5, §7). @returns {DockSide} */
  function playerSide() {
    if (_player.docked && _player.side) return _player.side;
    return parsePlace(sides().player).side === "left" && playerCanLeft() ? "left" : "right";
  }
  /** The docked player's cell (ADR-106 §1): "full" alone in its column, or the top or bottom. @returns {DockCell | null} */
  function playerCell() {
    return _player.docked ? _player.cell : null;
  }

  /**
   * The reader put the player on a side from the floating bar (its menu, a drag to an edge; audio-sheet.js): the side it
   * remembers changes, keeping its cell on the same side (ADR-106 §6).
   * @param {DockSide} side
   */
  function setPlayerSide(side) {
    const s = sides();
    if (parsePlace(s.player).side === side) return;
    s.player = side;
    window.appStorage?.savePanelSide?.("player", side);
    if (_player.docked) setDockPlace("player", side);
    else updateDockRoot();
  }

  /** @type {string | null} */
  let _playerSeen = null;
  /**
   * `player-side:change` when the docked player's side or cell changes: audio-sheet.js moves it, from where it stood when
   * a menu moved it (`animate`, `from`: its box before the move, measured before the columns were placed anew).
   * @param {boolean} [animate] @param {DOMRect | null} [from]
   */
  function notePlayerSide(animate = false, from = null) {
    const now = _player.docked ? `${playerSide()} ${_player.cell}` : null;
    if (now === _playerSeen) return;
    const moved = _playerSeen !== null && now !== null;
    _playerSeen = now;
    window.dispatchEvent?.(new CustomEvent("player-side:change", { detail: { animate: animate && moved, from: animate && moved ? from : null } }));
  }

  /** The open panels that stand in a column, first opened first. */
  function columnEntries() {
    return _overlayRegistry
      .filter(({ panel, controller, relayout }) => relayout && panel.isConnected && controller.isOpen && takesColumn(controller.sideMode))
      .sort((a, b) => a.openSeq() - b.openSeq());
  }

  /** What stands in the columns now, for `arrangeDock`. @returns {DockItem[]} */
  function dockItems() {
    /** @type {DockItem[]} */
    const items = columnEntries().map((e) => ({
      id: e.key, place: e.dock ? sides()[e.dock.id] ?? "right" : "right", seq: e.openSeq(), rightOnly: !e.dock, covers: e.controller.sideMode === "cover",
      side: e.cell() ? e.side() : null, cell: e.cell(),
    }));
    if (_player.docked) items.push({ id: "player", place: sides().player ?? "right", seq: _player.seq, pinned: true, side: _player.side, cell: _player.cell });
    return items;
  }

  /** The key of the column panel (or the player) focus is in. */
  function focusedKey() {
    const active = document.activeElement;
    if (!(active instanceof Node)) return null;
    const entry = columnEntries().find((e) => e.panel.contains(active));
    if (entry) return entry.key;
    const sheet = typeof document.getElementById === "function" ? document.getElementById("audio-sheet") : null;
    return _player.docked && sheet?.contains(active) ? "player" : null;
  }

  /** @param {{ type: "open" | "close" | "move" | "refit", id?: string, to?: string }} event @returns {DockResult} */
  function arrangeNow(event) {
    return arrangeDock({ items: dockItems(), columns: columnsNow(), gather: _gather, focusId: focusedKey(), event });
  }

  /** Set while an arrangement closes panels: their own close does not arrange again. */
  let _arranging = false;
  /** Bumped by each arrangement: a cell left to grow after a panel slid out grows only if nothing was arranged since. */
  let _arrangeGen = 0;
  /** Whether a dialog that is not a right panel (a new folder, a confirmation) is open over the panels. */
  function dialogOpen() {
    return _overlayRegistry.some((e) => !e.relayout && e.panel.isConnected && e.controller.isOpen && e.blocking());
  }
  /** Two panels that no longer fit wait for a dialog over them to close. */
  let _fitPending = false;

  /**
   * Carry out an arrangement: remember the new places, close what it closes (without moving focus), and give each panel and
   * the player its side and cell. `grow`: a panel left alone in its column grows to the whole column only once the one
   * that closed has slid out (ADR-106 §11).
   * @param {DockResult} r @param {{ animate?: boolean, grow?: boolean, opening?: string, moved?: boolean }} [opts]  moved: a
   *   menu moved them, so a panel whose cell changes goes from where it stood
   * @returns {boolean} false where a dialog over them holds the closes back (nothing done)
   */
  function applyArrange(r, { animate = false, grow = false, opening, moved = false } = {}) {
    if (r.close.length) {
      // A dialog over them holds the closes back; the panel being opened is no such dialog, though it covers (the book choice
      // under two columns).
      const held = columnEntries().filter((e) => r.close.includes(e.key) || e.key === opening);
      if (_overlayRegistry.some((e) => e.panel.isConnected && e.controller.isOpen && e.blocking() && !held.includes(e))) {
        _fitPending = true;
        return false;
      }
    }
    const gen = ++_arrangeGen;
    for (const [id, place] of Object.entries(r.places)) {
      sides()[id] = /** @type {import("../types.js").PanelPlace} */ (place);
      window.appStorage?.savePanelSide?.(id, /** @type {import("../types.js").PanelPlace} */ (place));
    }
    _gather = r.gather;
    _arranging = true;
    try {
      for (const id of r.close) _overlayRegistry.find((e) => e.key === id && e.controller.isOpen)?.controller.close({ fromOutside: true });
    } finally { _arranging = false; }
    /** @type {(() => void)[]} */
    const later = [];
    const motion = animate && !reducedMotion();
    for (const it of r.items) {
      if (it.id === "player") {
        const wasCell = _player.cell;
        const grows = grow && motion && _player.side === it.side && it.cell === "full" && (wasCell === "top" || wasCell === "bottom");
        if (grows) later.push(() => { _player.cell = it.cell; });
        else { _player.side = it.side; _player.cell = it.cell; }
        continue;
      }
      const entry = _overlayRegistry.find((e) => e.key === it.id && e.controller.isOpen);
      if (!entry) continue;
      if (it.id === opening) { entry.assign(it.side, it.cell, { quiet: true }); continue; }
      const wasCell = entry.cell();
      const sideChanges = entry.side() !== it.side && !!wasCell;
      if (grow && motion && !sideChanges && it.cell === "full" && (wasCell === "top" || wasCell === "bottom")) {
        later.push(() => entry.assign(it.side, it.cell));
        entry.assign(it.side, wasCell, { quiet: true });
        continue;
      }
      // A cell changed from a menu (the two of a column swapped): it goes from where it stood (ADR-106 §11).
      const from = moved && motion && !sideChanges && wasCell && wasCell !== it.cell && typeof entry.panel.animate === "function"
        ? entry.panel.getBoundingClientRect() : null;
      entry.assign(it.side, it.cell);
      if (sideChanges) entry.relayout?.({ animate });
      else if (from) {
        const to = entry.panel.getBoundingClientRect();
        const { duration, easing } = sideMotion("in");
        entry.panel.animate([{ transform: `translate(${from.left - to.left}px, ${from.top - to.top}px)` }, { transform: "none" }], { duration, easing });
      }
    }
    // After a move the caller places the columns first, then tells the player (it measures where it goes).
    if (!moved) updateDockRoot();
    if (later.length) {
      setTimeout(() => {
        if (gen !== _arrangeGen) return;
        for (const fn of later) fn();
        updateDockRoot();
      }, sideMotion("out").duration);
    }
    return true;
  }

  function retryFit() {
    if (!_fitPending) return;
    _fitPending = false;
    refit();
  }

  /**
   * A right panel kept as the large layout's bottom sheet (`asSheet`: the citations below two columns, ADR-105 §5) still
   * replaces a right panel shown as a popover (the bookmark list, the 글자 popover), as the panel it stands for would: the
   * blocking sheet would leave it hanging beside it, out of reach of a press outside it and of Tab (#1147). The dialogs a
   * popover opens itself are not right panels and leave it open.
   * @param {unknown} sheet
   */
  function closePopoversBesideSheet(sheet) {
    for (const entry of [..._overlayRegistry]) {
      if (entry.controller !== sheet && entry.controller.isOpen && entry.relayout && entry.controller.sideMode === "popover") {
        entry.controller.close({ fromOutside: true });
      }
    }
  }

  /**
   * Out of the columns (below two columns: popovers, floating and covering panels, the sheet a panel is kept as) one right
   * panel stands at a time, as `open()` leaves it (ADR-097 §3). A window narrowed from 1180px turns two panels of two sides
   * into two of these, and `arrangeDock` counts only columns, so the bookmark popover or a floating panel would stay beside a
   * blocking sheet, out of reach of Tab and of a press outside it (#1147). The rule is the one of ADR-104 §2 and ADR-106 §5: the one
   * focus was in before the panels were set again stays, else the one opened last; a dialog open over them holds the close
   * back; the others close without moving focus. A panel that became a blocking sheet took focus as it was set again: focus
   * goes back where it was before they close, and they hand none back to what opened them (a chip far up the chapter: the
   * page would scroll there). The 글자 popover (`overOthers`) closes beside the bookmark popover and under a panel that has
   * just become blocking, as on an open (ADR-101 §6), and stays over the others.
   * @param {Element | null} active  the focused element before the panels were set again
   * @param {Set<unknown>} wasBlocking  the panels that blocked the screen before they were set again
   */
  function keepOneOutOfColumns(active, wasBlocking) {
    const out = _overlayRegistry.filter((e) => e.relayout && e.controller.isOpen && e.panel.isConnected && e.controller.sideMode !== "dock");
    const main = out.filter((e) => !e.overOthers);
    if (!main.length) return;
    const keep = main.find((e) => active instanceof Node && e.panel.contains(active)) ?? main.reduce((a, b) => (b.openSeq() > a.openSeq() ? b : a));
    const overShut = keep.controller.sideMode === "popover" || (keep.blocking() && !wasBlocking.has(keep));
    const shut = out.filter((e) => e !== keep && (!e.overOthers || overShut));
    if (!shut.length) return;
    if (dialogOpen()) {
      _fitPending = true;
      return;
    }
    // The 글자 popover may have held focus (the kept panel holds it otherwise): it hands it back to its button as a close does.
    const holder = shut.find((e) => active instanceof Node && e.panel.contains(active)) ?? null;
    const now = document.activeElement;
    if (now instanceof HTMLElement && shut.some((e) => e !== holder && e.panel.contains(now))) {
      if (active instanceof HTMLElement && active !== document.body && active.isConnected && !shut.some((e) => e.panel.contains(active))) {
        active.focus({ preventScroll: true });
      } else now.blur();
    }
    for (const entry of shut) entry.controller.close(entry === holder ? { fromOutside: true } : { fromOutside: true, keepFocus: true });
  }

  /** Set every open panel's mode again, arrange them for the window (ADR-106 §5), and place the columns. */
  function refit(animate = false) {
    // The cells a drag shows were measured for the old window (ADR-107 §4).
    cancelDockDrag();
    const active = document.activeElement;
    const wasBlocking = new Set(_overlayRegistry.filter((e) => e.relayout && e.controller.isOpen && e.blocking()));
    for (const entry of [..._overlayRegistry]) if (entry.relayout && entry.controller.isOpen && entry.panel.isConnected) entry.relayout();
    // Out of the columns one panel at a time (#1147); in them, the cells (ADR-106 §5).
    if (isLargeLayout()) keepOneOutOfColumns(active, wasBlocking);
    applyArrange(arrangeNow({ type: "refit" }), { animate });
    syncDockedRoot(animate);
    updateDockRoot();
  }

  /** @type {string | null} */
  let _dockRootKey = null;
  /**
   * The root's marks for CSS (ADR-104 §5, ADR-106 §3, §7): `data-dock-left`, the registered panels whose buttons stand left;
   * `data-dock-first`, whether the player's button or the bookmark list's comes first on a side they share;
   * `data-dock-split-left` and `-right`, how a column of two shares its height. `panel-side:change` tells the title row to
   * measure its ends again.
   */
  /** @param {boolean} [animate]  a menu moved things: the player goes from where it stood (`from`) @param {DOMRect | null} [from] */
  function updateDockRoot(animate = false, from = null) {
    notePlayerSide(animate, from);
    const root = document.documentElement;
    if (!root?.dataset) return;
    const ids = [...new Set(_overlayRegistry.filter((e) => e.dock && e.panel.isConnected).map((e) => /** @type {import("../types.js").SidePanelDock} */ (e.dock).id))]
      .filter((id) => sideOf(id) === "left");
    const key = ids.join(" ");
    if (key) root.dataset.dockLeft = key;
    else delete root.dataset.dockLeft;
    // On a side both buttons share, the one remembered for the top cell is outermost; two remembered by side only, the
    // player's (it stands on top, ADR-106 §2).
    // A cell counts only on the side it was remembered on: gathered on the other side, the panel counts as by side only.
    const rank = (/** @type {string} */ id) => {
      const { side, pos } = parsePlace(sides()[id]);
      const at = id === "player" ? playerSide() : sideOf(id);
      return pos && side === at ? (pos === "top" ? 0 : 2) : id === "player" ? 1 : 1.5;
    };
    root.dataset.dockFirst = rank("player") <= rank("bookmarks") ? "player" : "bookmarks";
    for (const side of /** @type {DockSide[]} */ (["left", "right"])) {
      const cells = columnEntries().filter((e) => e.side() === side && e.controller.sideMode !== "cover")
        .map((e) => ({ cell: e.cell(), content: false }));
      if (_player.docked && _player.side === side) cells.push({ cell: _player.cell, content: true });
      const top = cells.find((c) => c.cell === "top");
      const bottom = cells.find((c) => c.cell === "bottom");
      const split = top && bottom ? (top.content ? "top-content" : bottom.content ? "bottom-content" : "half") : null;
      const name = side === "left" ? "dockSplitLeft" : "dockSplitRight";
      if (split) root.dataset[name] = split;
      else delete root.dataset[name];
    }
    if (key === _dockRootKey) return;
    const first = _dockRootKey === null;
    _dockRootKey = key;
    if (!first) window.dispatchEvent?.(new CustomEvent("panel-side:change"));
  }

  /**
   * The reader put a panel (or the docked player) in a cell, or a side (its menu, ADR-106 §6): kept on the device; the open
   * panel moves there, and what stands there moves aside or swaps places with it.
   * @param {string} id  the panel's `dock.id`, or "player" @param {string} place
   * @returns {DockResult | null}
   */
  function setDockPlace(id, place) {
    const entry = id === "player" ? null : _overlayRegistry.find((e) => e.dock?.id === id && e.panel.isConnected && e.controller.isOpen);
    const standing = id === "player" ? _player.docked && !!_player.cell : !!entry && !!entry.cell();
    if (!standing) {
      sides()[id] = /** @type {import("../types.js").PanelPlace} */ (place);
      window.appStorage?.savePanelSide?.(id, /** @type {import("../types.js").PanelPlace} */ (place));
      updateDockRoot();
      // The bookmark popover hangs from the list button where it now stands.
      entry?.relayout?.({ animate: true });
      return null;
    }
    const r = arrangeNow({ type: "move", id: id === "player" ? "player" : /** @type {NonNullable<typeof entry>} */ (entry).key, to: place });
    // Where the player stood, before the columns are placed anew: a column it leaves loses its place, and the player
    // measured after that would seem to stand at the window's edge.
    const sheet = _player.docked && typeof document.getElementById === "function" ? document.getElementById("audio-sheet") : null;
    const from = sheet && typeof sheet.getBoundingClientRect === "function" ? sheet.getBoundingClientRect() : null;
    // The swapped panel's key is its `dock.id` already; the book choice is never swapped (its rows cannot be pressed).
    applyArrange(r, { animate: true, moved: true });
    syncDockedRoot(true);
    updateDockRoot(!reducedMotion(), from);
    return r;
  }

  /** @param {DockSide} side @returns {string[]} the opening buttons' selectors that stand on that side */
  function dockButtons(side) {
    /** @type {string[]} */
    const out = [];
    for (const e of _overlayRegistry) {
      const sel = e.dock?.buttons;
      if (!sel || !e.panel.isConnected || out.includes(sel)) continue;
      if (sideOf(/** @type {import("../types.js").SidePanelDock} */ (e.dock).id) === side) out.push(sel);
    }
    return out;
  }

  // ── Escape with two panels open (ADR-104 §10) ──
  // Each panel's own Escape handler closes it while it is open; with one a side open, one Escape closes one: the one focus
  // is in, else the one opened last. Chosen once at the start of the key (window, capture), before any handler closes one.
  /** @type {HTMLElement | null} */
  let _escChoice = null;
  /** Chosen when no panel is this Escape's to close: matches none of them. */
  const _escNone = /** @type {HTMLElement} */ (/** @type {unknown} */ ({}));
  window.addEventListener?.("keydown", (e) => {
    if (e.key !== "Escape") return;
    // The choice is this key's alone: a later call of a panel's close (a button in another layer that closes it) is not.
    setTimeout(() => { _escChoice = null; }, 0);
    const cols = columnEntries();
    if (cols.length < 2) { _escChoice = null; return; }
    const active = document.activeElement;
    const focused = cols.find((c) => active instanceof Node && c.panel.contains(active));
    if (focused) { _escChoice = focused.panel; return; }
    // Focus on something outside both (a button in the text): a panel whose Escape needs focus in it or on nothing (the
    // bookmark list, ADR-097 §9) is left out; of the rest, the one opened last. None left: this Escape closes no panel.
    const onNothing = !active || active === document.body;
    const rest = onNothing ? cols : cols.filter((c) => !c.dock?.escInside);
    _escChoice = rest.length ? rest[rest.length - 1].panel : _escNone;
  }, true);
  /** @param {HTMLElement} panel  whether this Escape is that panel's to close */
  function escClaims(panel) {
    return !_escChoice || _escChoice === panel;
  }

  // ── The handle and its menu (ADR-104 §4) ──
  /** The menu open now, the handle that opened it and the panel (or the docked player) that handle is in. @type {{ handle: HTMLElement, panel: HTMLElement } | null} */
  let _menuFor = null;
  /** @type {HTMLElement | null} */
  let _menu = null;
  /** @type {((e: Event) => void) | null} */
  let _menuOutside = null;

  /** @param {import("../types.js").SidePanelDock} d @returns {HTMLButtonElement} */
  function makeDockHandle(d) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "dock-handle";
    btn.setAttribute("aria-label", `${d.name} 패널 자리`);
    btn.setAttribute("aria-haspopup", "menu");
    btn.setAttribute("aria-expanded", "false");
    btn.hidden = true;
    // The large player's handle (index.html #audio-sheet-move): six dots.
    btn.appendChild(dotsIcon());
    const guard = window.appHelpers?.dragClickGuard?.() ?? { down() {}, dragged() {}, afterDrag: () => false };
    btn.addEventListener("click", () => {
      // The click a drag ends with (or a touch fires late after it) is not a press (#1191).
      if (guard.afterDrag()) return;
      const panel = btn.closest?.(".side-panel");
      if (!(panel instanceof HTMLElement)) return;
      if (_menuFor?.handle === btn) closeDockMenu({ focusHandle: true });
      else openDockMenu(btn, panel, d);
    });
    // Dragged, it moves the panel to the cell it is let go in (ADR-107).
    btn.addEventListener("pointerdown", (e) => {
      const panel = btn.closest?.(".side-panel");
      if (!(panel instanceof HTMLElement)) return;
      dockDrag(btn, e, {
        name: d.name, element: panel, guard,
        zones: () => dropZonesFor(d.id),
        drop: (zone) => { if (zone) moveToPlace(d.id, d.name, zone.place); },
      });
    });
    return btn;
  }

  /** The handles' six dots (Phosphor dots-six-vertical, Bold, ADR-108 §2), as the large player's handle (index.html #audio-sheet-move). @returns {SVGSVGElement} */
  function dotsIcon() {
    return window.appHelpers.icon(window.appHelpers.ICON_PATHS.dotsSixVerticalBold);
  }

  /** The one side menu, made the first time; its rows are made at each open (`fillSideMenu`). */
  function dockMenu() {
    if (_menu) return _menu;
    const menu = document.createElement("div");
    menu.setAttribute("role", "menu");
    menu.hidden = true;
    // The bookmark list's 「더 보기」 menu's look (title-action-menu).
    menu.className = "title-action-menu dock-menu";
    menu.addEventListener("keydown", (e) => {
      const items = /** @type {HTMLElement[]} */ ([...menu.querySelectorAll(".dock-menu-item")]);
      const at = items.indexOf(/** @type {HTMLElement} */ (document.activeElement));
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        items[(at + (e.key === "ArrowDown" ? 1 : items.length - 1)) % items.length]?.focus();
      } else if (e.key === "Home" || e.key === "End") {
        e.preventDefault();
        items[e.key === "Home" ? 0 : items.length - 1]?.focus();
      } else if (e.key === "Escape") {
        // The menu only: the panel under it stays open (the handlers that close it listen on the document).
        e.preventDefault();
        e.stopPropagation();
        closeDockMenu({ focusHandle: true });
      } else if (e.key === "Tab") {
        // Back on the handle first: the key's own move then goes on to the element after it (or before, with Shift)
        // instead of from the menu at the body's end to the page's start.
        closeDockMenu({ focusHandle: true });
      }
    });
    document.body.appendChild(menu);
    _menu = menu;
    return menu;
  }

  /**
   * The menu's rows. Each row is an action (`menuitem`); one that would do nothing now (the side the panel stands on) stays
   * in its place, dimmed, and cannot be pressed (`aria-disabled`, not a checked row: PM's default, ADR-104 §4).
   * @param {HTMLElement} menu @param {import("../types.js").SideMenuRow[]} rows
   */
  function fillSideMenu(menu, rows) {
    menu.replaceChildren();
    for (const row of rows) {
      const item = document.createElement("button");
      item.type = "button";
      item.className = "title-action-menu-item title-action-menu-item--action dock-menu-item";
      item.setAttribute("role", "menuitem");
      if (row.side) item.dataset.side = row.side;
      if (row.id) item.dataset.row = row.id;
      if (row.disabled) item.setAttribute("aria-disabled", "true");
      item.tabIndex = -1;
      const text = document.createElement("span");
      text.className = "title-action-menu-label";
      text.textContent = row.label;
      item.appendChild(text);
      item.addEventListener("click", () => {
        // Nothing to do, and the menu stays open (a disabled menu item, WAI-ARIA APG).
        if (item.getAttribute("aria-disabled") === "true") return;
        row.run();
      });
      menu.appendChild(item);
    }
  }

  /**
   * Open the side menu under its handle (above it where the window has no room below: the floating player near the
   * window's bottom), focus its first row that can be pressed, and close it on a press outside.
   * @param {HTMLElement} handle @param {HTMLElement} panel @param {string} label @param {import("../types.js").SideMenuRow[]} rows
   */
  function openSideMenu(handle, panel, label, rows) {
    closeDockMenu();
    const menu = dockMenu();
    fillSideMenu(menu, rows);
    menu.setAttribute("aria-label", label);
    const r = handle.getBoundingClientRect();
    const vw = document.documentElement.clientWidth || window.innerWidth;
    const vh = document.documentElement.clientHeight || window.innerHeight;
    menu.hidden = false;
    const w = menu.offsetWidth;
    const h = menu.offsetHeight;
    const below = r.bottom + 4;
    menu.style.top = `${Math.round(below + h > vh - POPOVER_EDGE && r.top - 4 - h >= POPOVER_EDGE ? r.top - 4 - h : below)}px`;
    menu.style.left = `${Math.round(Math.max(POPOVER_EDGE, Math.min(r.left, vw - POPOVER_EDGE - w)))}px`;
    _menuFor = { handle, panel };
    handle.setAttribute("aria-expanded", "true");
    /** @type {HTMLElement | null} */ (menu.querySelector(".dock-menu-item:not([aria-disabled='true'])"))?.focus();
    // A press outside closes it; focus goes back to the handle only when it was in the menu (ADR-097 §9).
    _menuOutside = (e) => {
      const t = e.target;
      if (t instanceof Node && (menu.contains(t) || handle.contains(t))) return;
      const hadFocus = menu.contains(document.activeElement);
      closeDockMenu();
      if (hadFocus) requestAnimationFrame(() => { if (document.activeElement === document.body) handle.focus(); });
    };
    document.addEventListener("pointerdown", _menuOutside, true);
  }

  /**
   * The handle's press: the menu opens, or closes when this handle opened it (audio-sheet.js, the player's handle).
   * @param {HTMLElement} handle @param {HTMLElement} panel @param {string} label @param {import("../types.js").SideMenuRow[]} rows
   */
  function toggleSideMenu(handle, panel, label, rows) {
    if (_menuFor?.handle === handle) closeDockMenu({ focusHandle: true });
    else openSideMenu(handle, panel, label, rows);
  }

  /** The rows' words: a side, or a cell of it (ADR-107 §2). */
  const PLACE_WORDS = { left: "왼쪽", right: "오른쪽", "left-top": "왼쪽 위", "left-bottom": "왼쪽 아래", "right-top": "오른쪽 위", "right-bottom": "오른쪽 아래" };
  /** 「왼쪽으로」, 「왼쪽 위로」: 받침이 있는 말(쪽) 뒤에는 「으로」. @param {string} place */
  const toPlace = (place) => {
    const word = PLACE_WORDS[/** @type {keyof typeof PLACE_WORDS} */ (place)] ?? "";
    return `${word}${parsePlace(place).pos ? "로" : "으로"}`;
  };

  /**
   * The side menu's rows for a registered panel or the docked player (ADR-107 §2, `dockMoveRows`): a side it would stand
   * alone on is one row, a side it would share is that side's two cells. A row that would change nothing seen, or cannot be
   * done now, is dimmed. A panel shown as the tablet's popover stands in no column: its rows move its side (and its
   * button), the row of the side it is on dimmed (ADR-104 §4).
   * @param {string} id  `dock.id`, or "player" @param {string} name  for the announcement @param {() => void} [before]
   * @returns {import("../types.js").SideMenuRow[]}
   */
  function placeMenuRows(id, name, before) {
    const entry = id === "player" ? null : _overlayRegistry.find((e) => e.dock?.id === id && e.panel.isConnected && e.controller.isOpen);
    const key = id === "player" ? "player" : entry?.key ?? id;
    const inColumn = id === "player" ? _player.docked && !!_player.cell : !!entry?.cell();
    const rows = inColumn ? dockMoveRows({ items: dockItems(), columns: columnsNow(), event: { type: "refit" } }, key)
      : /** @type {DockSide[]} */ (["left", "right"]).map((side) => ({ place: side, side, pos: null, disabled: side === sideOf(id) || !isTwoColumn() }));
    return rows.map((row) => ({
      label: `${toPlace(row.place)} 이동`,
      side: row.side, id: row.place, disabled: row.disabled,
      run: () => {
        before?.();
        moveAndAnnounce(id, name, key, row.place);
      },
    }));
  }

  /**
   * A drop in a cell (ADR-107 §2): as the menu's row for that cell. @param {string} id  `dock.id`, or "player"
   * @param {string} name @param {string} place
   */
  function moveToPlace(id, name, place) {
    const key = id === "player" ? "player" : _overlayRegistry.find((e) => e.dock?.id === id && e.panel.isConnected && e.controller.isOpen)?.key ?? id;
    moveAndAnnounce(id, name, key, place);
  }

  /**
   * Put a panel or the docked player in a cell and say so once (the menu's row, a drop, ADR-106 §6, ADR-107 §2): 「북마크
   * 패널을 왼쪽 위로 옮겼습니다」, or the two that swapped places.
   * @param {string} id  `dock.id`, or "player" @param {string} name @param {string} key  its key in `arrangeDock` @param {string} place
   */
  function moveAndAnnounce(id, name, key, place) {
    const r = setDockPlace(id, /** @type {import("../types.js").PanelPlace} */ (place));
    const swapped = r ? Object.keys(r.places).find((k) => k !== key) : null;
    const other = swapped ? (swapped === "player" ? "플레이어" : `${_overlayRegistry.find((e) => e.key === swapped)?.dock?.name ?? ""} 패널`) : null;
    const me = id === "player" ? "플레이어" : `${name} 패널`;
    window.announce?.(other ? `${me}${id === "player" ? "와" : "과"} ${other}의 자리를 바꿨습니다`
      : `${me}${id === "player" ? "를" : "을"} ${toPlace(place)} 옮겼습니다`);
  }

  // ── Dragging a handle to a cell (ADR-107) ──
  // A press of the handle that moves past 8px is a drag: the panel stays where it stands, dimmed, a small label with its
  // name follows the pointer, and each cell it can be let go in shows a box (the one under the pointer filled). Let go in
  // a cell, it moves there as the menu's row would; anywhere else, or on Escape, nothing changes.

  /** The pointer moves this far (squared, px) before a press is a drag: as the large player's handle (audio-sheet.js). */
  const DRAG_START_SQ = 64;
  /** The drag going on now, if any. @type {{ element: HTMLElement, cancel: () => void } | null} */
  let _drag = null;
  /** @type {HTMLElement | null} */
  let _zoneLayer = null;

  /** Stop the drag going on (the window or the font changed, its panel closed): nothing moves. */
  function cancelDockDrag() {
    _drag?.cancel();
  }

  /**
   * A drag given up before its release (Escape, the window changed): the pointer is still down and captured, and its
   * release, however late, then fires a click on the handle. That click is not a press either (`guard`).
   * @param {number} pointerId @param {{ dragged: () => void }} guard
   */
  function guardLateRelease(pointerId, guard) {
    /** @param {PointerEvent} ev */
    const late = (ev) => {
      if (ev.pointerId !== pointerId) return;
      guard.dragged();
      window.removeEventListener("pointerup", late, true);
      window.removeEventListener("pointercancel", late, true);
    };
    window.addEventListener("pointerup", late, true);
    window.addEventListener("pointercancel", late, true);
  }

  /**
   * A drag run by another module (the floating player bar, audio-sheet.js) that the window's changes give up as this
   * module's own drags: `cancel` is called on them. Returns what ends the hold.
   * @param {HTMLElement} element @param {() => void} cancel @returns {() => void}
   */
  function holdDrag(element, cancel) {
    _drag?.cancel();
    const api = { element, cancel };
    _drag = api;
    return () => { if (_drag === api) _drag = null; };
  }

  /**
   * The cells a handle can be let go in now (ADR-107 §2), or null where it cannot be dragged: under two columns, a panel
   * that stands in no column (the bookmark popover), or a dialog over the panels. The floating player bar's cells are the
   * cells of the sides it may dock on (`playerCanLeft`), top and bottom.
   * @param {string} id  `dock.id`, or "player" @param {{ band?: number }} [opts]  band: the player's edge band (`dockDropZones`)
   * @returns {DropZone[] | null}
   */
  function dropZonesFor(id, { band } = {}) {
    const columns = columnsNow();
    if (!columns || dialogOpen()) return null;
    const metrics = dropMetrics();
    if (!metrics) return null;
    /** @type {{ place: string, side: DockSide, pos: DockPos | null, disabled: boolean }[]} */
    let rows;
    if (id === "player" && !_player.docked) {
      // Docking is opening (ADR-106 §4): on a side with nothing it takes the whole column, else a cell of it.
      const items = dockItems();
      const sidesNow = /** @type {DockSide[]} */ (playerCanLeft() ? ["left", "right"] : ["right"]);
      rows = [];
      for (const side of sidesNow) {
        if (!items.some((it) => columns === 1 || it.side === side)) rows.push({ place: side, side, pos: null, disabled: false });
        else for (const pos of /** @type {DockPos[]} */ (["top", "bottom"])) rows.push({ place: `${side}-${pos}`, side, pos, disabled: false });
      }
    } else {
      const entry = id === "player" ? null : _overlayRegistry.find((e) => e.dock?.id === id && e.panel.isConnected && e.controller.isOpen);
      const standing = id === "player" ? !!_player.cell : !!entry?.cell();
      if (!standing) return null;
      rows = dockMoveRows({ items: dockItems(), columns, event: { type: "refit" } }, id === "player" ? "player" : /** @type {NonNullable<typeof entry>} */ (entry).key);
    }
    return dockDropZones({ rows, columns, metrics, band });
  }

  /** The window's measures `dockDropZones` reads, from the same values the columns are placed from. */
  function dropMetrics() {
    const m = columnMetrics();
    if (!m) return null;
    const root = document.documentElement;
    const topBar = parseFloat(getComputedStyle(root).getPropertyValue("--top-bar-h")) || 0;
    return { ...m, gap: TWO_COLUMN_GAP, topBar, vh: root.clientHeight || window.innerHeight };
  }

  /**
   * Draw the cells' boxes over the page while a handle is dragged (hidden from screen readers; the drop is announced).
   * @param {DropZone[]} zones
   */
  function showDropZones(zones) {
    hideDropZones();
    const layer = document.createElement("div");
    layer.className = "dock-drop-zones";
    layer.setAttribute("aria-hidden", "true");
    for (const z of zones) {
      const box = document.createElement("div");
      box.className = "dock-drop-zone";
      box.dataset.place = z.place;
      box.style.left = `${z.box.left}px`;
      box.style.top = `${z.box.top}px`;
      box.style.width = `${z.box.right - z.box.left}px`;
      box.style.height = `${z.box.bottom - z.box.top}px`;
      layer.appendChild(box);
    }
    document.body.appendChild(layer);
    _zoneLayer = layer;
  }
  /** Fill the box of the cell under the pointer (`data-over`), or none. @param {DropZone | null} zone */
  function markDropZone(zone) {
    if (!_zoneLayer) return;
    for (const box of /** @type {HTMLElement[]} */ ([..._zoneLayer.children])) {
      if (zone && box.dataset.place === zone.place) box.dataset.over = "";
      else delete box.dataset.over;
    }
  }
  function hideDropZones() {
    _zoneLayer?.remove();
    _zoneLayer = null;
  }

  /** The label that follows the pointer: the handle's six dots and the panel's name (hidden from screen readers). @param {string} name */
  function dragGhost(name) {
    const ghost = document.createElement("div");
    ghost.className = "dock-drag-ghost";
    ghost.setAttribute("aria-hidden", "true");
    ghost.appendChild(dotsIcon());
    const label = document.createElement("span");
    label.textContent = name;
    ghost.appendChild(label);
    document.body.appendChild(ghost);
    return ghost;
  }

  /**
   * Follow one press of a handle (its `pointerdown`) and make it a drag once it moves past 8px (ADR-107 §1, design §16.3).
   * Nothing is drawn before then: a press let go sooner is the handle's click (its menu). After a drag the click that
   * follows is not a press (`guard`).
   * @param {HTMLElement} handle @param {PointerEvent} e
   * @param {{ name: string, element: HTMLElement, zones: () => DropZone[] | null,
   *   drop: (zone: DropZone | null, ev: PointerEvent) => void,
   *   guard: { down: () => void, dragged: () => void } }} o  zones: null where it cannot be dragged now (the drag does
   *   nothing); drop: the cell let go in, or null outside them all
   */
  function dockDrag(handle, e, { name, element, zones, drop, guard }) {
    if (e.button !== 0 || e.isPrimary === false) return;
    guard.down();
    const startX = e.clientX;
    const startY = e.clientY;
    const root = document.documentElement;
    /** @type {DropZone[] | null} */
    let list = null;
    /** @type {DropZone | null} */
    let over = null;
    /** @type {HTMLElement | null} */
    let ghost = null;
    let started = false;
    let dead = false;
    handle.setPointerCapture?.(e.pointerId);
    const api = { element, cancel: () => finish(null, false, true) };
    /** @param {number} x @param {number} y */
    const follow = (x, y) => {
      // The six dots under the pointer, where the handle was held (44px label, its dots 22px in).
      if (ghost) ghost.style.transform = `translate(${Math.round(x - 22)}px, ${Math.round(y - 22)}px)`;
      const z = list ? dockDropAt(list, x, y) : null;
      if (z !== over) { over = z; markDropZone(z); }
    };
    /** @param {PointerEvent} ev */
    const onMove = (ev) => {
      if (ev.pointerId !== e.pointerId || dead) return;
      if (!started) {
        const dx = ev.clientX - startX;
        const dy = ev.clientY - startY;
        if (dx * dx + dy * dy < DRAG_START_SQ) return;
        list = zones();
        // It cannot be dragged now: the drag does nothing, and its click does not open the menu either.
        if (!list) { dead = true; return; }
        started = true;
        _drag?.cancel();
        _drag = api;
        closeDockMenu();
        showDropZones(list);
        element.dataset.dockDragging = "";
        root.classList.add("dock-dragging");
        ghost = dragGhost(name);
        window.addEventListener("keydown", onKey, true);
      }
      follow(ev.clientX, ev.clientY);
    };
    /** @param {KeyboardEvent} ev  Escape gives the drag up; the panels' own Escape does not close one (window capture). */
    const onKey = (ev) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      finish(null, false, true);
    };
    /** @param {PointerEvent | null} ev @param {boolean} commit @param {boolean} [early]  given up with the pointer still down */
    function finish(ev, commit, early = false) {
      handle.removeEventListener("pointermove", onMove);
      handle.removeEventListener("pointerup", onUp);
      handle.removeEventListener("pointercancel", onCancel);
      handle.removeEventListener("lostpointercapture", onCancel);
      window.removeEventListener("keydown", onKey, true);
      if (_drag === api) _drag = null;
      if (dead || started) guard.dragged();
      if (!started) return;
      started = false;
      if (early) guardLateRelease(e.pointerId, guard);
      hideDropZones();
      ghost?.remove();
      ghost = null;
      delete element.dataset.dockDragging;
      root.classList.remove("dock-dragging");
      if (commit && ev && list) drop(dockDropAt(list, ev.clientX, ev.clientY), ev);
    }
    /** @param {PointerEvent} ev */
    function onUp(ev) { if (ev.pointerId === e.pointerId) finish(ev, true); }
    /** @param {PointerEvent} ev */
    function onCancel(ev) { if (ev.pointerId === e.pointerId) finish(null, false); }
    handle.addEventListener("pointermove", onMove);
    handle.addEventListener("pointerup", onUp);
    handle.addEventListener("pointercancel", onCancel);
    handle.addEventListener("lostpointercapture", onCancel);
  }

  /** @param {HTMLButtonElement} handle @param {HTMLElement} panel @param {import("../types.js").SidePanelDock} d */
  function openDockMenu(handle, panel, d) {
    openSideMenu(handle, panel, `${d.name} 패널 자리`, placeMenuRows(d.id, d.name, () => {
      closeDockMenu({ focusHandle: true });
    }).map((row) => ({ ...row, run: () => { row.run(); if (!handle.hidden) handle.focus(); } })));
  }

  /** @param {{ focusHandle?: boolean }} [opts] */
  function closeDockMenu({ focusHandle = false } = {}) {
    if (!_menuFor) return;
    const { handle } = _menuFor;
    _menuFor = null;
    if (_menu) _menu.hidden = true;
    handle.setAttribute("aria-expanded", "false");
    if (_menuOutside) { document.removeEventListener("pointerdown", _menuOutside, true); _menuOutside = null; }
    if (focusHandle && !handle.hidden) handle.focus();
  }

  /** The menu is closed when what its handle is in closes or changes its place (the player). @param {HTMLElement} panel */
  function closeSideMenu(panel) {
    if (_menuFor?.panel === panel) closeDockMenu();
  }

  /**
   * Build a controller for a single overlay. Returns stable `open`/`close`
   * handles plus an `isOpen` getter; both are idempotent (re-`open` while open
   * or `close` while closed is a no-op).
   *
   * @param {OverlayOptions} opts
   * @returns {import("../types.js").OverlayController}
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
      popover = null,
      trapContainer = undefined,
      initialFocus = null,
      returnFocus = true,
      ariaExpanded = null,
      onOpen = null,
      onClose = null,
      closeTransition = null,
      onNavigateAway = null,
      followsAudio = false,
      staysOnNavigate = null,
      returnFocusFallback = null,
      returnFocusTo = null,
      sidePanel = null,
    } = opts;
    // The right panel's own role and modality, put back on the small layout (a sheet keeps what the markup says).
    const _sheetRole = panel.getAttribute("role");
    const _sheetAriaModal = panel.getAttribute("aria-modal");
    /** @type {SidePanelMode | null} */
    let _sideMode = null;
    const dock = sidePanel?.dock ?? null;
    /** The side it stands on while it has a mode (ADR-104 §2): "left" only docked, or as a popover of a panel placed left
     * (then the side its button is on; the bookmark popover shows only below two columns, where every panel is right). @type {"left" | "right"} */
    let _side = "right";
    /** When it was opened, against the other panels: where two no longer fit, the one opened first closes (ADR-104 §2). */
    let _openSeq = 0;
    /** The handle in its head that opens the side menu (ADR-104 §4), made at its first open. @type {HTMLButtonElement | null} */
    let _handle = null;
    /** Its name for `arrangeDock`: the `dock.id`, or one made up for a right-only panel (the book choice). */
    const key = dock ? dock.id : `right-panel-${++_keyCounter}`;
    /** The cell it stands in while it stands in a column (ADR-106 §1), as `arrangeDock` gave it. @type {DockCell | null} */
    let _cell = null;
    /** The side `arrangeDock` gave it. @type {DockSide | null} */
    let _assignedSide = null;
    /** The side the panel stands on for its mode now (ADR-104 §5, ADR-106): in a column where it was arranged; as the
     * tablet's popover where its button is. */
    const sideNow = () => (takesColumn(_sideMode) && _cell && _assignedSide ? _assignedSide
      : dock && _sideMode === "popover" ? sideOf(dock.id) : "right");

    // A swipe on the scrim never scrolls the page behind it (_containTouchScroll).
    if (scrim) _containTouchScroll(scrim);

    let _open = false;
    // Read at open so one overlay can be modal in one layout and not in the other; close() undoes what open() did.
    let _modal = true;
    /** Whether it is open as a popover that is not a right panel (`popover`), read at open. */
    let _asPopover = false;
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
    /** @type {((e: Event) => void) | null} */
    let _outsideHandler = null;
    /** A popover's: where the press it lets go of began (ADR-097 §7). @type {((e: Event) => void) | null} */
    let _downHandler = null;
    /** Whether that press began inside the popover, or while a blocking layer was over it (a dialog opened from it). */
    let _downIgnored = false;
    /** Stops the exit of a right panel that slides out on its own (`side-panel-closing`). @type {(() => void) | null} */
    let _cancelLeave = null;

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

    /** Whether it is a popover that blocks nothing now: a right panel shown as one, or a panel opened as one (`popover`). */
    const isPopover = () => _sideMode === "popover" || _asPopover;
    /** Whether a press outside closes it now: a blocking popover asked for it, or a popover that blocks nothing. */
    const wantsOutside = () => (closeOnOutside && _modal) || isPopover();

    /**
     * Hang the popover under its anchor (ADR-097 §7): 8px below it, its right edge on the anchor's, at least the panel's
     * gap from the window's right edge. Without an anchor on screen the CSS places it where a floating panel's top stands.
     */
    function placePopover() {
      if (typeof panel.style?.setProperty !== "function") return;
      const clear = () => {
        panel.style.removeProperty("--popover-top");
        panel.style.removeProperty("--popover-right");
        panel.style.removeProperty("--popover-left");
      };
      if (_sideMode !== "popover") { clear(); return; }
      const anchor = sidePanel?.anchor?.() ?? null;
      if (!anchor || !anchor.isConnected || !anchor.getClientRects().length) { clear(); return; }
      const r = anchor.getBoundingClientRect();
      const vh = window.innerHeight;
      const rootStyle = getComputedStyle(document.documentElement);
      const barH = typeof rootStyle.getPropertyValue === "function" ? parseFloat(rootStyle.getPropertyValue("--top-bar-h")) || 0 : 0;
      // An anchor scrolled out of sight (the home's 「모두 보기」 after a scroll): where a floating panel's top stands.
      // (A button in the top bar group — the title row's, the book list's — is never under it.)
      const inBar = typeof anchor.closest === "function" && !!anchor.closest("#sticky-group");
      if (r.bottom <= 0 || r.top >= vh || (!inBar && r.bottom < barH)) { clear(); return; }
      // Too little room under a low anchor: lift it so at least POPOVER_MIN_H shows, at most to the panel's gap under the
      // top bar. A button in the bar itself (the title row's) hangs it right under the bar.
      let top = r.bottom + POPOVER_OFFSET;
      if (vh - top - POPOVER_EDGE < POPOVER_MIN_H) top = Math.max(barH + POPOVER_EDGE, vh - POPOVER_EDGE - POPOVER_MIN_H);
      top = Math.max(barH, top);
      const vw = document.documentElement.clientWidth || window.innerWidth;
      panel.style.setProperty("--popover-top", `${Math.round(top)}px`);
      // A panel placed left hangs from the left end of its button there (ADR-104 §5), the right one from the right end.
      if (_side === "left") {
        // An anchor far right (the home's 「모두 보기」) would push it past the window: at most its width from the right edge.
        const width = columnMetrics()?.panelW ?? panel.offsetWidth;
        panel.style.removeProperty("--popover-right");
        panel.style.setProperty("--popover-left", `${Math.max(POPOVER_EDGE, Math.round(Math.min(r.left, vw - POPOVER_EDGE - width)))}px`);
      } else {
        panel.style.removeProperty("--popover-left");
        panel.style.setProperty("--popover-right", `${Math.max(POPOVER_EDGE, Math.round(vw - r.right))}px`);
      }
    }

    /** The background a blocking open makes inert: the caller's, or for a covering right panel the sheets' list. */
    const blockSelectors = () => inertSelectors ?? (_sideMode === "cover" ? SHEET_INERT_SELECTORS : null);

    /** What the panel blocks while it is modal: the scrim, the inert background, the focus trap. @param {boolean} on */
    function setBlocking(on) {
      // A covering right panel without a scrim of its own (the profile editor) dims the screen with the shared one.
      const shade = scrim ?? (_sideMode === "cover" ? sidePanelScrim() : null);
      if (shade) shade.hidden = !on;
      const inert = blockSelectors();
      if (inert) setInert(on, inert);
      if (on && !_trapCleanup) _trapCleanup = trapFocus(trapContainer || panel);
      if (!on && _trapCleanup) { _trapCleanup(); _trapCleanup = null; }
    }

    /**
     * Mark the right panel with its mode (ADR-097): `data-side-mode` for CSS, and its role — a dialog only while it blocks
     * the screen; beside or over a usable screen it is a named region (complementary content, not a dialog). The root
     * gets `side-docked` while a panel stands as the second column.
     */
    /** @param {boolean} [animate]  the screen moves to or from the second column (an open or close, not a resize) */
    function markSideMode(animate = false) {
      if (!sidePanel) return;
      if (_sideMode) {
        panel.dataset.sideMode = _sideMode;
        panel.dataset.sideAt = _side;
        // Its cell (ADR-106 §1): CSS gives it the column, or the top or the bottom of it.
        if (_cell && (_sideMode === "dock" || _sideMode === "float")) panel.dataset.dockCell = _cell;
        else delete panel.dataset.dockCell;
        if (_sideMode === "cover") {
          panel.setAttribute("role", "dialog");
          panel.setAttribute("aria-modal", "true");
        } else {
          panel.setAttribute("role", "region");
          panel.removeAttribute("aria-modal");
        }
      } else {
        delete panel.dataset.sideMode;
        delete panel.dataset.sideAt;
        delete panel.dataset.dockCell;
        if (_sheetRole) panel.setAttribute("role", _sheetRole); else panel.removeAttribute("role");
        if (_sheetAriaModal) panel.setAttribute("aria-modal", _sheetAriaModal); else panel.removeAttribute("aria-modal");
      }
      syncDockedRoot(animate);
      syncHandle();
    }

    /**
     * The handle in the head (ADR-104 §4): made at the first open, shown where the panel can stand on either side or in
     * either cell — two columns, docked or the bookmark popover. Under the PC's docked player on a window of one column it
     * shows too: the cells can still be chosen (ADR-106 §6).
     */
    function syncHandle() {
      if (!dock?.head) return;
      if (!_handle) {
        const head = dock.head();
        if (!head) return;
        _handle = makeDockHandle(dock);
        head.prepend(_handle);
      }
      const can = _open && (_sideMode === "dock" || _sideMode === "popover") && isTwoColumn();
      _handle.hidden = !can;
      if (!can && _drag?.element === panel) cancelDockDrag();
      if (!can && _menuFor?.handle === _handle) {
        // Focus in the menu would fall to the page as the handle goes: it goes into the panel instead.
        const hadFocus = !!_menu && _menu.contains(document.activeElement);
        closeDockMenu();
        if (hadFocus && _open) (resolveInitialFocus() ?? panel).focus?.();
      }
    }

    /** A docked panel sliding out keeps the place it stood at (ADR-104 §10): the column's variables go as it leaves. */
    function pinLeavingPlace() {
      if (_sideMode !== "dock" || typeof panel.style?.setProperty !== "function") return;
      // Its laid-out place, not its box: the box carries a transform where an entry still plays (or one a style change
      // restarts at this moment), and would pin it outside the window.
      const cs = getComputedStyle(panel);
      const left = parseFloat(cs.left);
      const right = parseFloat(cs.right);
      const top = parseFloat(cs.top);
      const height = parseFloat(cs.height);
      const off = _side === "left" ? left : right;
      if (!Number.isFinite(off)) return;
      panel.style.setProperty(_side === "left" ? "left" : "right", `${off}px`);
      panel.style.setProperty("--side-panel-off", `${off}px`);
      // Its height too: the one left in its column grows to the whole column as it goes (ADR-106 §11).
      if (Number.isFinite(top) && Number.isFinite(height)) {
        panel.style.setProperty("top", `${top}px`);
        panel.style.setProperty("bottom", "auto");
        panel.style.setProperty("height", `${height}px`);
      }
    }
    function unpinPlace() {
      if (typeof panel.style?.removeProperty !== "function") return;
      panel.style.removeProperty("left");
      panel.style.removeProperty("right");
      panel.style.removeProperty("--side-panel-off");
      panel.style.removeProperty("top");
      panel.style.removeProperty("bottom");
      panel.style.removeProperty("height");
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
      // A right panel reopened while it slides out takes presses again, and its own exit (below in close) stops.
      if (_cancelLeave) { _cancelLeave(); _cancelLeave = null; }
      if (sidePanel) {
        panel.classList?.remove(SIDE_CLOSING, SIDE_INSTANT);
        panel.inert = false;
        unpinPlace();
      }
      _sideMode = sidePanel ? sidePanelMode(sidePanel) : null;
      _cell = null;
      _assignedSide = null;
      _side = sideNow();
      _openSeq = ++_openCounter;
      _modal = _sideMode ? _sideMode === "cover" : typeof modal === "function" ? modal() : modal;
      _asPopover = !sidePanel && !_modal && !!popover?.();

      // One right panel at a time (ADR-097 §3): opening one closes another that is open, a docked one too. The large
      // layout's player is not one of them: it floats over the screen, or on the PC stands above the panel on the same
      // right edge (ADR-100 §6), so neither closes the other.
      // The 글자 popover opens over it instead (`overOthers`, ADR-101 §6), closing only another popover: two would hang from
      // neighbouring buttons of the title row (one opened from the keyboard, with no press outside the other).
      // One panel a side (ADR-104 §2): a panel that takes a column closes the one on its side, and the other side's too where
      // the window does not hold both. Popovers and panels close each other as before.
      // A popover that is not a right panel (`popover`, the chapter picker under the title button) and a right panel shown as a
      // popover (the bookmark popover, the 글자 popover) do not hang together (issue #1142): opening one closes the
      // other, focus left where it is, as a press outside it would. Two right panels shown as popovers close each other below.
      if (isPopover()) {
        for (const entry of _overlayRegistry) {
          if (entry.controller === controller || !entry.controller.isOpen) continue;
          if (_asPopover ? entry.controller.sideMode === "popover" || entry.asPopover() : entry.asPopover()) {
            entry.controller.close({ fromOutside: true });
          }
        }
      }
      if (_sideMode) {
        const over = _sideMode === "popover" && !!sidePanel?.overOthers;
        const column = takesColumn(_sideMode);
        for (const entry of _overlayRegistry) {
          if (entry.controller === controller || !entry.controller.isOpen || !entry.relayout) continue;
          const other = entry.controller.sideMode;
          // Panels in columns are arranged below (ADR-106 §4, §5); popovers and panels close each other as before.
          const shut = over ? other === "popover" : !column || other === "popover";
          // The 글자 popover closes as a press outside would: focus already on what opened this one (a chip pressed from
          // the keyboard) stays there, so this one does not take the 글자 button as where focus returns.
          if (shut) entry.controller.close(entry.overOthers ? { fromOutside: true } : undefined);
        }
        if (column) {
          // Where it stands among the panels already open, and which of them closes (ADR-106 §4, §5). A panel this one
          // replaces leaves focus where it is: this one takes it next frame.
          const r = arrangeNow({ type: "open", id: key });
          const mine = r.items.find((it) => it.id === key);
          _cell = mine?.cell ?? "full";
          _assignedSide = mine?.side ?? "right";
          // Its side before the others are arranged: it comes in from that side, not moved there from the right.
          _side = sideNow();
          applyArrange(r, { animate: true, opening: key });
          // The split of its column changes with it, also under two columns where the columns are not placed (ADR-106 §3).
          updateDockRoot();
        }
      } else if (sidePanel && isLargeLayout()) {
        // A chip pressed from the keyboard leaves no press outside the popover (#1147).
        closePopoversBesideSheet(controller);
      }
      // One layer at a time: a blocking overlay closes any open non-blocking one first. The small layout's drop-down
      // calendar sits above every sheet and scrim, so a sheet opened from the screen it pushed down (a citation chip in
      // the lectionary) would otherwise open under it and leave it usable (ADR-058 §3). Before the focus capture below,
      // so focus the closing one hands back is what this one returns to.
      // A right panel beside or over a usable screen is not such a layer: the dialogs it opens (a confirmation, a new
      // folder, the chapter picker) open over it and leave it open (ADR-097 §9).
      if (_modal) {
        for (const entry of _overlayRegistry) {
          // The large layout's player stays as well (ADR-100 §7): it is kept over every screen it plays on (staysOnNavigate).
          // The 글자 popover (`overOthers`) opens no dialog of its own: a blocking one opened over it (the lectionary's date
          // picker from the keyboard) closes it, or it would hang under that layer (ADR-101 §6).
          if (entry.controller !== controller && entry.controller.isOpen && !entry.blocking()
            && (!entry.controller.sideMode || entry.overOthers) && !(entry.staysOnNavigate?.())) {
            entry.controller.close(entry.overOthers ? { fromOutside: true } : undefined);
          }
        }
      }

      // After the layers above closed (the small layout's calendar hands focus to what this one returns to). A panel this one
      // replaced on its side closed without moving focus (`fromOutside`), so focus is still on what opened this one.
      _returnTarget =
        explicitReturn !== undefined
          ? explicitReturn
          : returnFocus === true
            ? /** @type {HTMLElement | null} */ (document.activeElement)
            : returnFocus instanceof HTMLElement
              ? returnFocus
              : null;

      markSideMode(true);
      placePopover();
      panel.hidden = false;
      if (rootClass) document.documentElement.classList.add(rootClass);
      // A scrim shows only while the overlay blocks the app: a right panel beside or over a usable screen dims nothing.
      if (scrim && !_modal) scrim.hidden = true;
      if (_modal) setBlocking(true);
      setAriaExpanded("true");

      if (closeOnEsc) {
        _escHandler = (e) => {
          // With a panel on each side open, one Escape closes one (ADR-104 §10).
          if (e.key === "Escape" && !(_sideMode && !escClaims(panel))) {
            e.preventDefault();
            close();
          }
        };
        document.addEventListener("keydown", _escHandler);
      }

      if (wantsOutside()) attachOutside();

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

    // A press outside the open panel closes it (popovers, a covering right panel). Attached next frame so the very click
    // that opened the overlay doesn't bubble straight into this handler and close it immediately. The seq check drops the
    // frame of an open that was closed and reopened before it: that reopen queues its own, and two would leave one
    // listener unremovable.
    // A right panel shown as a popover (ADR-097 §7) covers nothing, so the dialogs it opens (a new folder, a confirmation)
    // and their scrims lie outside it. Its outside press is a pointer pressed and let go outside it, read in the capture
    // phase: iOS Safari sends no click for a tap on the page's plain text, and a script's own `click()` (the export's
    // download link) is no press. A press that began inside it (a drag let go outside) or while a blocking layer was open
    // over it is not one. Closed that way, it hands focus back only when the press did not take it somewhere else.
    function attachOutside() {
      const attachSeq = _seq;
      requestAnimationFrame(() => {
        if (!_open || attachSeq !== _seq || _outsideHandler || !wantsOutside()) return;
        /** @param {Event} e */
        // The side menu its handle opened (ADR-104 §4) hangs at the body's end: a press on it is not a press outside.
        const inside = (e) => e.composedPath().includes(panel) || (e.target instanceof Node && panel.contains(e.target))
          || (_menuFor?.panel === panel && !!_menu && e.target instanceof Node && _menu.contains(e.target));
        if (isPopover()) {
          _downHandler = (e) => {
            // The 글자 popover opens over the citations kept as the large layout's sheet (ADR-101 §6): that sheet is not a
            // layer opened from it, and a press outside the popover still closes it (#1147).
            _downIgnored = inside(e) || _overlayRegistry.some(({ panel: other, controller: c, blocking, relayout }) =>
              other !== panel && other.isConnected && c.isOpen && blocking() && !(sidePanel?.overOthers && relayout));
          };
          _outsideHandler = (e) => {
            const began = _downIgnored;
            _downIgnored = false;
            if (began || inside(e)) return;
            const t = e.target;
            if (outsideIgnore && t instanceof Element && t.closest(outsideIgnore)) return;
            close({ fromOutside: true });
          };
          document.addEventListener("pointerdown", _downHandler, true);
          document.addEventListener("pointerup", _outsideHandler, true);
          return;
        }
        _outsideHandler = (e) => {
          const t = e.target;
          // The path is fixed when the event is dispatched, so a click whose handler re-rendered the panel (the
          // pressed node is gone from it by now) still counts as inside — panel.contains(t) would say outside.
          if (inside(e)) return;
          if (outsideIgnore && t instanceof Element && t.closest(outsideIgnore)) return;
          close();
        };
        document.addEventListener("click", _outsideHandler);
      });
    }

    function detachOutside() {
      if (_outsideHandler) {
        document.removeEventListener("click", _outsideHandler);
        document.removeEventListener("pointerup", _outsideHandler, true);
        _outsideHandler = null;
      }
      if (_downHandler) { document.removeEventListener("pointerdown", _downHandler, true); _downHandler = null; }
      _downIgnored = false;
    }

    /**
     * The window crossed 700 × 600 or 1180px with the right panel open (ADR-097 §6): set its mode again and block or free the
     * screen to match, keeping the panel open with what is in it. Focus already in the panel stays; a panel that starts to
     * block takes focus when it is elsewhere, since the rest is inert now. On the small layout the caller's hook decides.
     */
    /**
     * @param {{ animate?: boolean }} [opts]  `animate`: the reader asked for the change (a panel moved to the other side from its
     *   menu, ADR-104 §4), so the screen moves to or from the second column and the panel comes in as on an open. A resize sets it at once.
     */
    function relayout({ animate = false } = {}) {
      if (!_open || !sidePanel) return;
      const next = sidePanelMode(sidePanel);
      // Several queries change at one resize (and a turn changes the orientation alone): only a new mode does anything.
      // Becoming the small layout the panel is its sheet again first (no mode, the markup's role, `modal`); the caller's
      // hook then decides whether it stays as the sheet, closes or becomes a screen.
      // A panel placed left changes its side alone when the window comes to hold both sides or no longer does, or the player
      // docks or leaves (ADR-104 §8), or the reader picks the other side (`animate`, its menu, §4).
      // Coming into a column (the tablet's popover pinned, the small layout grown large) it is arranged as an open is; going
      // out of one (unpinned, the window shrunk to the small layout) the others are arranged as for a close (ADR-106 §4).
      if (takesColumn(next) && !_cell) {
        const was = _sideMode;
        _sideMode = next;
        const r = arrangeNow({ type: "open", id: key });
        const mine = r.items.find((it) => it.id === key);
        _cell = mine?.cell ?? "full";
        _assignedSide = mine?.side ?? "right";
        applyArrange(r, { animate, opening: key });
        _sideMode = was;
      } else if (!takesColumn(next) && _cell) {
        _cell = null;
        const was = _sideMode;
        _sideMode = next;
        applyArrange(arrangeNow({ type: "close", id: key }), { animate });
        _sideMode = was;
      }
      const nextSide = takesColumn(next) && _cell && _assignedSide ? _assignedSide : dock && next === "popover" ? sideOf(dock.id) : "right";
      if (next === _sideMode && nextSide === _side) { markCell(); placePopover(); syncHandle(); return; }
      const sideOnly = next === _sideMode;
      const wasModal = _modal;
      // A popover comes in its own way (it grows where it hangs): the new mode's entry would play on a change of
      // `animation-name`, which a resize must not show (ADR-097 §11). Cleared by the next open or close.
      if (!animate && (_sideMode === "popover" || next === "popover")) panel.classList?.add(SIDE_INSTANT);
      else if (animate) panel.classList?.remove(SIDE_INSTANT);
      // A popover asked to become the panel moves from its place to the panel's instead of sliding in from the window's edge
      // as another window would (ADR-097 §11; no caller asks since the bookmark pin went, 2026-12-24).
      // Moved to the other side from its menu, it goes from where it stood to its new place the same way (ADR-104 §11).
      const pinnedFrom = animate && ((_sideMode === "popover" && (next === "dock" || next === "float")) || (sideOnly && next === "dock"))
        && !reducedMotion() && typeof panel.animate === "function" ? panel.getBoundingClientRect() : null;
      // Free what the old mode blocked before the mode (and with it the inert list) changes.
      if (wasModal) setBlocking(false);
      _sideMode = next;
      _side = nextSide;
      _modal = next ? next === "cover" : typeof modal === "function" ? modal() : modal;
      markSideMode(animate);
      placePopover();
      if (pinnedFrom) {
        panel.classList?.add(SIDE_INSTANT);
        const to = panel.getBoundingClientRect();
        const { duration, easing } = sideMotion("in");
        panel.animate([{ transform: `translate(${pinnedFrom.left - to.left}px, ${pinnedFrom.top - to.top}px)` }, { transform: "none" }],
          { duration, easing });
      }
      if (_modal) setBlocking(true);
      // The handler a popover attaches differs from a blocking one's: drop it on any change and attach the new mode's.
      detachOutside();
      if (wantsOutside()) attachOutside();
      // Not from a dialog open over it (a new folder's field): that dialog keeps focus, and the panel is reached once it closes.
      if (_modal && !wasModal && !panel.contains(document.activeElement) && !dialogOpen()) {
        const target = resolveInitialFocus() ?? panel;
        if (typeof target.focus === "function") target.focus();
      }
      if (!sideOnly) sidePanel.onLayoutChange?.();
    }

    /**
     * @param {{ fromOutside?: boolean, keepFocus?: boolean }} [opts]  `fromOutside`: a popover closed by a press outside it
     *   hands focus back only when that press left focus in the popover or on nothing (ADR-097 §9). `keepFocus`: it hands
     *   none back (a panel the window no longer holds, ADR-104 §2).
     */
    function close({ fromOutside = false, keepFocus = false } = {}) {
      if (!_open) return;
      _open = false;
      if (_drag?.element === panel) cancelDockDrag();
      const mySeq = ++_seq;
      // The large layout's right panel slides out (ADR-097 §11): it takes no press or focus while it does.
      const leavingSide = !!sidePanel && !!_sideMode;

      // Logical close runs immediately regardless of animation: the scrim,
      // background inert, focus trap, listeners and focus are all released now
      // so the app is interactive even while an exit animation plays.
      if (scrim) scrim.hidden = true;
      if (rootClass) document.documentElement.classList.remove(rootClass);
      if (_modal) setBlocking(false);
      setAriaExpanded("false");

      if (_escHandler) { document.removeEventListener("keydown", _escHandler); _escHandler = null; }
      detachOutside();
      // A close plays the mode's own exit: a resize's instant switch is over.
      if (sidePanel) panel.classList?.remove(SIDE_INSTANT);
      // The panel leaves the second column now, so the screen moves back to the whole width while the panel slides out. It
      // slides out from where it stood, though another panel keeps the second column and its places change (ADR-104 §10).
      if (leavingSide) pinLeavingPlace();
      if (_menuFor?.panel === panel) closeDockMenu();
      // The ones left in its column grow, or one gathered goes back to its side (ADR-106 §5, §11). An arrangement that
      // closes this one has arranged the rest already.
      const hadCell = _cell;
      _cell = null;
      if (hadCell && !_arranging) applyArrange(arrangeNow({ type: "close", id: key }), { animate: true, grow: true });
      if (sidePanel) { syncDockedRoot(true); if (hadCell) updateDockRoot(); }

      if (onClose) onClose();

      // A panel kept open over a redrawn screen (staysOnNavigate) finds the button it was opened from gone or hidden: the
      // caller names where focus goes then (the new screen's button), so it does not fall to <body> (ADR-097 §9).
      const chosen = _returnTarget ? returnFocusTo?.() ?? null : null;
      let target = chosen || _returnTarget;
      if (target && (!target.isConnected || !target.getClientRects?.().length) && returnFocusFallback) target = returnFocusFallback();
      const active = document.activeElement;
      if (keepFocus || (fromOutside && active && active !== document.body && !panel.contains(active))) target = null;
      if (target && typeof target.focus === "function") {
        // Guard: a re-render in onClose may have detached the element. A popover's button may be scrolled away (the
        // home's 「모두 보기」): focus goes back without moving the page the reader scrolled.
        // What `returnFocusTo` chose is focused where it stands: the screen the reader scrolled with the panel open stays put.
        try { target.focus(isPopover() || (chosen && target === chosen) ? { preventScroll: true } : undefined); } catch { /* element gone — ignore */ }
      }
      _returnTarget = null;
      // After focus went back: a focused element in an inert panel would lose focus to <body>.
      if (leavingSide) panel.inert = true;

      // Hide the panel: synchronously by default, or deferred to the exit
      // animation when closeTransition is set. The seq guard drops the hide if
      // the overlay was reopened in the meantime. A right panel without one of its own (the settings, the profile editor)
      // slides out with `side-panel-closing`, as the others do with theirs.
      const finalizeHide = () => {
        if (mySeq !== _seq) return;
        panel.hidden = true;
        if (sidePanel) { panel.inert = false; unpinPlace(); }
      };
      if (closeTransition) {
        closeTransition(panel, finalizeHide);
      } else if (leavingSide) {
        panel.classList?.add(SIDE_CLOSING);
        _cancelLeave = awaitExit(panel, SIDE_EXIT, () => {
          _cancelLeave = null;
          panel.classList?.remove(SIDE_CLOSING);
          finalizeHide();
        });
      } else {
        panel.hidden = true;
      }
      // 기다리는 일이 있으면 이 닫기가 끝난 뒤에 본다. 같은 누름으로 다른 창을 바로 열었으면 그 창이 닫힐 때까지 기다린다
      if (_whenClear.length) Promise.resolve().then(flushWhenClear);
      // Two panels that no longer fit waited for a dialog over them to close (ADR-104 §2): one of them closes now.
      if (_fitPending) Promise.resolve().then(retryFit);
    }

    /** Write its cell on the panel again (ADR-106 §1). */
    function markCell() {
      if (!sidePanel || !_open) return;
      if (_cell && (_sideMode === "dock" || _sideMode === "float")) panel.dataset.dockCell = _cell;
      else delete panel.dataset.dockCell;
    }

    /**
     * `arrangeDock` gave it a side and a cell: the cell is written now; a new side takes the caller's `relayout`.
     * @param {DockSide} side @param {DockCell} cell @param {{ quiet?: boolean }} [opts]  quiet: not written yet (its open
     *   or a later grow writes it)
     */
    function assign(side, cell, { quiet = false } = {}) {
      _assignedSide = side;
      _cell = cell;
      if (!quiet) markCell();
    }

    const controller = {
      open,
      /** @param {{ fromOutside?: boolean }} [opts] */
      close: (opts) => close(opts),
      relayout,
      get isOpen() { return _open; },
      get sideMode() { return _open ? _sideMode : null; },
    };
    // Per-open-rebuilt overlays push a fresh instance each time; closeAllOverlays
    // prunes detached panels (ADR-034 PR5b).
    _overlayRegistry.push({
      panel, controller, onNavigateAway, blocking: () => _modal, followsAudio, relayout: sidePanel ? (o) => relayout(o) : null, staysOnNavigate,
      place: sidePanel ? placePopover : null, overOthers: !!sidePanel?.overOthers,
      dock, side: () => _side, openSeq: () => _openSeq, asPopover: () => _open && _asPopover,
      key, cell: () => (_open ? _cell : null), assign,
    });
    if (dock) updateDockRoot();
    return controller;
  }

  // ── The covering right panel's scrim (ADR-097 §5) ──
  /** @type {HTMLElement | null} */
  let _sideScrim = null;
  /**
   * The one scrim the covering right panels without their own share, made the first time. A press on it is a press
   * outside the panel; the panel's outside-click closes it when it has one.
   */
  function sidePanelScrim() {
    if (!_sideScrim) {
      _sideScrim = document.createElement("div");
      _sideScrim.className = "side-panel-scrim";
      _sideScrim.setAttribute("aria-hidden", "true");
      _sideScrim.hidden = true;
      _containTouchScroll(_sideScrim);
      document.body.appendChild(_sideScrim);
    }
    return _sideScrim;
  }

  // ── The right panel's second column (ADR-097 §4, §11) ──
  // `side-docked` on the root while an open right panel stands beside the screen; CSS lays the screen out in what is left.
  // The PC's docked player (ADR-100 §6) takes the same column, left or right, while the window is that wide.
  // An open or a close moves the screen there and back in the time and curve the panel slides in and out with: the new
  // layout is set at once (the lines wrap once, not on every frame) and the screen is moved from where it was with a
  // transform (FLIP). A resize or a turn of the tablet sets it at once. Where the screen narrows beside the panel (a window
  // under the bundle's width, a large font) the chapter and the lectionary keep the line read at the top (`layout:*`
  // events, routing.js `holdReadingPlace`); the month table keeps its top row itself on a change of width (calendar.js).
  /** What moves with the screen: the screen, the tabs of the rows under the title row (their rows keep the window's left
   * edge), the ribbon at the reading column's right end: its picture, not its button. Beside a right panel the 44px target
   * stops at the panel's edge and the picture stands off its centre (css/style.css `--ribbon-hit-right`), so the button
   * moves 5px more or less than the picture; moved as the button, the picture would jump 5px and slide back. */
  // While it moves (0.25s in, 0.4s out) the screen has a transform and so is the containing block of fixed elements inside it: none
  // is shown then. The month table's preview of a day (calendar.js `.cal-peek`), which a hover shows, closes on `layout:change`.
  // Not the floating player: the user may be dragging it, and a move under the pointer pulls it from the hand.
  const SHIFTED = "main#app, #lect-tabs-slot .top-tabs, #division-tabs-slot .top-tabs, #chapter-ribbon svg, #audio-bar";
  /** @type {Animation[]} */
  let _shiftAnims = [];

  /** @param {boolean} [animate] */
  function syncDockedRoot(animate = false) {
    const docked = _overlayRegistry.some(({ panel, controller, relayout }) =>
      relayout && panel.isConnected && controller.sideMode === "dock") || (_player.docked && isTwoColumn());
    const root = document.documentElement;
    // The screen may wrap its lines anew where it narrows beside the panel: the chapter and the lectionary keep the line read
    // at the top where it was (routing.js `holdReadingPlace`). Their move is horizontal only, so this works under it.
    const wraps = root.classList.contains("side-docked") !== docked;
    if (wraps) window.dispatchEvent?.(new Event("layout:before-change"));
    const moving = animate && !reducedMotion() && typeof Element.prototype.animate === "function"
      ? /** @type {HTMLElement[]} */ ([...document.querySelectorAll(SHIFTED)]).filter((el) => el.getClientRects().length > 0)
      : [];
    // Where each is seen now, partway through the last move when the panel was reopened or swapped during it.
    const from = moving.map((el) => el.getBoundingClientRect().left);
    if (root.classList.contains("side-docked") === docked) {
      // Already beside the screen: a resize or another panel on the same side only places the two again, without a move. A
      // panel on the other side, where both sides do not fit, or one moved there from its menu, moves the screen across in
      // the panel's time and curve (ADR-104 §11).
      if (!docked) return;
      placeTwoColumns();
      if (moving.length) shiftFrom(moving, from, "in");
      return;
    }
    for (const a of _shiftAnims) a.cancel();
    _shiftAnims = [];
    // Placed before the class goes on. Going off on a close, the places stay: the panel slides out from where it stood. Going
    // off as the window narrows (no slide), they go: a panel or player still at the right edge stands 12px from it again.
    clearTimeout(_clearPlacesTimer);
    if (docked) placeTwoColumns();
    else if (!animate) clearTwoColumnPlaces();
    // After the slide they go too, unless something docked meanwhile: a player docked later on a window under two columns
    // (ADR-100 §6) reads them for its place and would stand at the old bundle's margin.
    else _clearPlacesTimer = setTimeout(() => { if (!root.classList.contains("side-docked")) clearTwoColumnPlaces(); }, sideMotion("out").duration + 100);
    root.classList.toggle("side-docked", docked);
    window.dispatchEvent?.(new Event("layout:change"));
    if (moving.length) shiftFrom(moving, from, docked ? "in" : "out");
  }

  /**
   * Move the screen from where each element was seen to where it stands now (FLIP). Elements that did not move are left.
   * @param {HTMLElement[]} moving @param {number[]} from @param {"in" | "out"} dir
   */
  function shiftFrom(moving, from, dir) {
    const dxs = moving.map((el, i) => from[i] - el.getBoundingClientRect().left);
    if (dxs.every((dx) => Math.abs(dx) < 1)) return;
    for (const a of _shiftAnims) a.cancel();
    _shiftAnims = [];
    const { duration, easing } = sideMotion(dir);
    moving.forEach((el, i) => {
      const dx = dxs[i];
      if (Math.abs(dx) < 1) return;
      // None of them has a transform of its own on the large layout (the small layout's drop-down pushes the screen down
      // with one), so the move replaces nothing; a replacing transform also runs on the compositor.
      const anim = el.animate([{ transform: `translateX(${dx}px)` }, { transform: "translateX(0)" }], { duration, easing });
      _shiftAnims.push(anim);
      anim.addEventListener("finish", () => { _shiftAnims = _shiftAnims.filter((a) => a !== anim); });
    });
  }

  /** The space between the screen's column and the panel beside it (ADR-104 §3, `--space-4`). */
  const TWO_COLUMN_GAP = 16;
  const TWO_COLUMN_VARS = ["--two-col-left", "--two-col-right", "--two-col-panel-right", "--two-col-panel-edge", "--two-col-panel-left",
    "--two-col-panel-left-edge"];
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let _clearPlacesTimer;
  function clearTwoColumnPlaces() {
    for (const name of TWO_COLUMN_VARS) document.documentElement.style?.removeProperty?.(name);
  }

  /**
   * Where the screen and the docked panels stand (ADR-097 §4, ADR-104 §3), from the window's width, the screen's own width
   * (its `max-width`: the 44rem reading column, the home's or the month table's), the panel's width, its gap from the
   * window's edge and its gap from the screen. Each panel stands that gap beside the screen:
   * - "still": the margin beside the centred screen holds the panel and both gaps. The screen does not move. Both sides fit
   *   only here.
   * - "bundle": it does not, but the screen, the gap and one panel fit the window with the edge's gap on both sides: the three
   *   stand in the middle as one, the screen's margin as wide as the panel's on the other side.
   * - "beside": not even those fit (a wide screen, a large font): the panel stands at the window's edge and the screen fills
   *   what is left beside it, in its middle.
   * Both sides asked where they do not fit (a dialog holds back the close, ADR-104 §2) stand as "still" would, over the screen.
   * Distances of the panels are from their window edge.
   * @param {{ vw: number, width: number, panelW: number, edge: number, gap: number, left: boolean, right: boolean }} o
   * @returns {import("../types.js").TwoColumnPlaces | null}
   */
  function twoColumnPlaces({ vw, width, panelW, edge, gap, left, right }) {
    if (!left && !right) return null;
    const centred = (vw - width) / 2;
    if (centred >= panelW + gap + edge || (left && right)) {
      const off = Math.max(edge, centred - gap - panelW);
      return { mode: "still", colLeft: centred, colWidth: width, leftPanel: left ? off : null, rightPanel: right ? off : null };
    }
    const m = (vw - width - gap - panelW) / 2;
    if (m >= edge) {
      return right ? { mode: "bundle", colLeft: m, colWidth: width, leftPanel: null, rightPanel: m }
        : { mode: "bundle", colLeft: m + panelW + gap, colWidth: width, leftPanel: m, rightPanel: null };
    }
    const room = vw - panelW - edge - gap;
    const w = Math.min(width, room);
    const inRoom = Math.max(0, (room - w) / 2);
    return right ? { mode: "beside", colLeft: inRoom, colWidth: w, leftPanel: null, rightPanel: edge }
      : { mode: "beside", colLeft: panelW + edge + gap + inRoom, colWidth: w, leftPanel: edge, rightPanel: null };
  }

  /** The widths the two columns are placed from, or null without the screen. */
  function columnMetrics() {
    const root = document.documentElement;
    const app = typeof document.getElementById === "function" ? document.getElementById("app") : null;
    if (!app || typeof getComputedStyle !== "function") return null;
    const vw = root.clientWidth || window.innerWidth;
    const rootStyle = getComputedStyle(root);
    const read = (/** @type {string} */ n) => (typeof rootStyle.getPropertyValue === "function" ? rootStyle.getPropertyValue(n).trim() : "");
    const edge = parseFloat(read("--side-panel-gap")) || 12;
    // The panel's width in CSS (rem, so it follows the font size), as wide as the window allows. Always this, not the shown
    // panel's box: the panel is placed before it shows, and its rounded `offsetWidth` (401 for 400.5px) placed again a frame
    // later narrowed the screen by half a pixel, enough to wrap a line anew under the reader.
    const raw = read("--side-panel-w");
    const fromCss = raw.endsWith("rem") ? parseFloat(raw) * (parseFloat(rootStyle.fontSize) || 16) : parseFloat(raw);
    const panelW = Math.min(Number.isFinite(fromCss) ? fromCss : 400, vw - 2 * edge);
    const maxW = parseFloat(getComputedStyle(app).maxWidth);
    const width = Number.isFinite(maxW) ? Math.min(maxW, vw) : vw;
    return { vw, width, panelW, edge };
  }

  /** Whether a panel on each side fits beside the screen without moving it (ADR-104 §3). */
  function bothFit() {
    if (!isLargeLayout() || !isTwoColumn()) return false;
    const m = columnMetrics();
    return !!m && (m.vw - m.width) / 2 >= m.panelW + TWO_COLUMN_GAP + m.edge;
  }

  /** Set the places as the root's `--two-col-*` (css/style.css) and `data-two-col`. */
  function placeTwoColumns() {
    const root = document.documentElement;
    if (typeof root.style?.setProperty !== "function") return;
    let left = false;
    let right = false;
    if (_player.docked && isTwoColumn()) {
      if (playerSide() === "left") left = true;
      else right = true;
    }
    for (const entry of columnEntries()) {
      if (entry.controller.sideMode !== "dock") continue;
      if (entry.side() === "left") left = true;
      else right = true;
    }
    const m = columnMetrics();
    const p = m && twoColumnPlaces({ ...m, gap: TWO_COLUMN_GAP, left, right });
    if (!m || !p) return;
    const set = (/** @type {string} */ name, /** @type {number} */ v) => root.style.setProperty(name, `${Math.round(v * 100) / 100}px`);
    set("--two-col-left", p.colLeft);
    set("--two-col-right", m.vw - p.colLeft - p.colWidth);
    if (p.rightPanel !== null) {
      set("--two-col-panel-right", p.rightPanel);
      set("--two-col-panel-edge", p.rightPanel + m.panelW);
    } else {
      root.style.removeProperty("--two-col-panel-right");
      root.style.removeProperty("--two-col-panel-edge");
    }
    if (p.leftPanel !== null) {
      set("--two-col-panel-left", p.leftPanel);
      set("--two-col-panel-left-edge", p.leftPanel + m.panelW);
    } else {
      root.style.removeProperty("--two-col-panel-left");
      root.style.removeProperty("--two-col-panel-left-edge");
    }
    root.dataset.twoCol = p.mode;
    // The player's side may have changed with the columns (the book choice opened or closed): the opening buttons follow it.
    updateDockRoot();
  }

  function reducedMotion() {
    return typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  }

  /**
   * The time and curve a right panel comes in or goes out with: the CSS properties the panel's own animation uses, so
   * the screen and the panel move as one.
   * @param {"in" | "out"} dir @returns {{ duration: number, easing: string }}
   */
  function sideMotion(dir) {
    const style = getComputedStyle(document.documentElement);
    /** @param {string} name */
    const read = (name) => (typeof style.getPropertyValue === "function" ? style.getPropertyValue(name).trim() : "");
    const raw = read(`--side-panel-${dir}-duration`);
    const n = parseFloat(raw);
    const duration = Number.isFinite(n) ? (raw.endsWith("ms") ? n : n * 1000) : 250;
    return { duration, easing: read(`--side-panel-${dir}-ease`) || "ease" };
  }

  // ── The exit of an overlay that plays an animation before it hides (ADR-097 §11) ──
  /** The class a right panel without an exit of its own slides out with, and the animation it starts (css/style.css). */
  const SIDE_CLOSING = "side-panel-closing";
  const SIDE_EXIT = "side-panel-out";
  /** Set while a resize switched a right panel to or from its popover: neither mode's entry plays (ADR-097 §11). */
  const SIDE_INSTANT = "side-panel-instant";
  /** The popover hangs this far under its anchor, and stays this far from the window's right edge (ADR-097 §7). */
  const POPOVER_OFFSET = 8;
  const POPOVER_EDGE = 12;
  /** The least height a popover is given under a low anchor before it is lifted (ADR-097 §7). */
  const POPOVER_MIN_H = 320;

  /**
   * Call `done` when the panel's own exit animation `name` (just started by a class) ends: at once when none runs, else at
   * its `animationend` or `animationcancel` (hidden by a route change), at the latest after the fallback, since an
   * animation that never runs to its end sends no event. The entry it replaced, cut short by a close during it, sends an
   * `animationcancel` of its own name, which is not the end of the exit. Returns what stops the wait.
   * @param {HTMLElement} panel @param {string} name @param {() => void} done @returns {() => void}
   */
  function awaitExit(panel, name, done) {
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    const stop = () => {
      clearTimeout(timer);
      panel.removeEventListener("animationend", finish);
      panel.removeEventListener("animationcancel", finish);
    };
    /** @param {AnimationEvent} [e] */
    function finish(e) {
      // An animation inside the panel bubbles up too. The fallback timer passes no event.
      if (e && (e.target !== panel || e.animationName !== name)) return;
      stop();
      done();
    }
    // A browser without the call shows no exit to wait for either.
    const running = typeof panel.getAnimations === "function" && panel.getAnimations().some((a) => a.playState === "running");
    if (!running) { done(); return () => {}; }
    panel.addEventListener("animationend", finish);
    panel.addEventListener("animationcancel", finish);
    timer = setTimeout(finish, sideMotion("out").duration + 100);
    return stop;
  }

  /**
   * The player is docked on the PC, or no longer (audio-sheet.js, ADR-100 §6): on the side `playerSide` says, the screen
   * moves beside it as for a docked panel when the window is two columns wide, with the same motion (FLIP above).
   * @param {boolean} on
   */
  function setPlayerDocked(on) {
    if (_player.docked === on) return;
    // Docking is opening in the cells, taking it off is closing (ADR-106 §4, §5, design §15.7): the panels that move go from
    // where they stood, as the screen moves (ADR-104 §11). Only on a window two columns wide, where this changes their side
    // and never their mode: a player closed because the window left the large layout may come before the panels' own
    // relayout, and a resize shows no motion (ADR-097 §11).
    const animate = isTwoColumn();
    if (on) {
      _player.docked = true;
      _player.seq = ++_openCounter;
      _player.side = null;
      _player.cell = null;
      const r = arrangeNow({ type: "open", id: "player" });
      const mine = r.items.find((it) => it.id === "player");
      _player.side = mine?.side ?? "right";
      _player.cell = mine?.cell ?? "full";
      applyArrange(r, { animate });
    } else {
      _player.docked = false;
      _player.side = null;
      _player.cell = null;
      applyArrange(arrangeNow({ type: "close", id: "player" }), { animate, grow: true });
    }
    syncDockedRoot(true);
    updateDockRoot();
  }

  // Crossing either width sets the open right panel's mode again (ADR-097 §6): rotating an iPad (820 ↔ 1180px) or resizing
  // a window keeps the panel open with what is in it.
  if (typeof window.matchMedia === "function") {
    // At once: the screen changed its width already (ADR-097 §11).
    // Two panels that no longer fit close one (ADR-104 §2); a panel placed left goes right below two columns and back.
    const relayoutAll = () => refit(false);
    // Between those widths the window, the screen's own width (another screen drawn under a panel kept open, its `max-width`
    // set by what it holds) and the font size still move the two columns' places, at once. Not a ResizeObserver: with both
    // margins fixed a wider `max-width` leaves the screen's box as it was, and it would see nothing.
    // A narrower window, a larger font or a wider screen may no longer hold a panel on each side, or a panel placed left
    // beside the PC's docked player (ADR-104 §2, §8).
    /** The columns shown at the last change, read at the first (a page's helpers may come after this module). @type {number | null} */
    let _columnsSeen = null;
    const replace = () => {
      // The cells a drag shows were measured for the old window, font or screen (ADR-107 §4).
      cancelDockDrag();
      const classes = document.documentElement.classList;
      const columns = columnsNow();
      if (_columnsSeen === null) _columnsSeen = columns;
      const items = dockItems();
      // The columns shown changed (a panel on each side no longer fits, or now does), or panels stand gathered: arrange.
      if (columns !== _columnsSeen || items.length > 1 || items.some((it) => it.side && it.side !== parsePlace(it.place).side && !it.rightOnly)) refit(false);
      else if (classes?.contains("side-docked")) placeTwoColumns();
      _columnsSeen = columns;
      updateDockRoot();
    };
    window.addEventListener?.("resize", replace);
    window.addEventListener?.("font-size:change", replace);
    const app = typeof document.getElementById === "function" ? document.getElementById("app") : null;
    if (app && typeof MutationObserver === "function") new MutationObserver(replace).observe(app, { childList: true });
    // Turning a tablet that stays below 1180px both ways (an iPad mini: 744 ↔ 1133px) crosses neither width.
    for (const q of [LARGE_LAYOUT_QUERY, TWO_COLUMN_QUERY, "(orientation: portrait)"]) window.matchMedia(q).addEventListener?.("change", relayoutAll);
    // An open popover hangs under its anchor again when the window changes (its anchor may have moved). The side menu hung
    // from a handle that may have moved: it closes.
    window.addEventListener?.("resize", () => {
      if (_menuFor) closeDockMenu({ focusHandle: true });
      for (const entry of _overlayRegistry) if (entry.place && entry.controller.isOpen && entry.panel.isConnected) entry.place();
    });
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

  return {
    createOverlay, closeAllOverlays, whenNoOverlayOpen, anyOverlayOpen, anyOverlayShown, attachSheetDrag, attachSheetResize, setPlayerDocked,
    playerSide, playerCell, playerCanLeft, setPlayerSide, toggleSideMenu, closeSideMenu, placeMenuRows,
    dockSide: sideOf, setDockPlace, dockButtons, escClaims, twoColumnPlaces, arrangeDock, dockMenuRows,
    dockMoveRows, dockDropZones, dockDropAt, dropZonesFor, holdDrag, guardLateRelease, dockDialogOpen: dialogOpen, dockDrag, moveToPlace, showDropZones, markDropZone, hideDropZones, cancelDockDrag,
  };
})();

// ESM module marker (ADR-019). No runtime effect; signals TypeScript that
// this file is module-scoped, isolating function/typedef names.
export {};
