// @ts-check
"use strict";

import { eveningStartOf, eveningCaption, LOCATION_DENIED_HOW } from "./sunset.js";
import { toKey, seasonOf, seasonStarts } from "./season.js";
import {
  makeProfileButton, initProfileMenu, refreshProfile, reopenProfileMenu, makeBackButton, hangUnderProfileButton, dialogOver, outsidePressCloser,
} from "./profile-menu.js";
import { fontList, offlineNoteFor, chooseFont, initFonts } from "./fonts.js";

// Settings panel + theme/season/font apply + launch screen. Phase 3 of the app.js modularization (ADR-018).
//
// Module pattern: IIFE + window.appSettings, mirrors helpers/storage.
// Cross-module dependencies:
//   - window.appHelpers: el, clearNode, _$, trapFocus, versionFooter, SHEET_INERT_SELECTORS
//   - window.viewportDiag (tabbar.js) and window.audioLog (audio-engine.js): the screen and play logs 「디버그 모드」 sends
//     and clears (ADR-077); window.syncDebugLog (sync layer) the sync log
//   - diagnostics.js (import() at the first 「보내기」): the report and the share sheet (ADR-077 §4)
//   - drive-check.js (import() at the first 「드라이브 확인」 on a dev host): the Drive check the report carries
//   - window.appStorage: load/save × Settings + FONT_SIZES
//   - app.js (still global, will modularize): announce,
//     openDriveDisconnectModal, clearAllCaches, parsePath, route
//   - sync layer: window.driveSync, window.syncDebugLog
//   - DOM anchors: $title (sync via window when needed)

/** @typedef {import("../types.js").AppSettings} AppSettings */

// The return type is declared so a member missing from `AppSettings` (types.d.ts) fails typecheck here, not
// later in whichever module destructures it (helpers.js does the same for `AppHelpers`).
window.appSettings = (/** @returns {AppSettings} */ () => {
  /** @typedef {import("../types.js").LaunchPalette} LaunchPalette */

  const { _$, el, clearNode, parishGroups, versionFooter, shownVersion, isDevHost, SHEET_INERT_SELECTORS, buildSidePanel, icon, headerIcon, ICON_PATHS, HEADER_ICON_PATHS } = window.appHelpers;
  const { createOverlay } = window.appOverlay;
  const {
    FONT_SIZES, KEEP_AWAKE_STOPS,
    loadFontSize, saveFontSize,
    loadLectionaryAltShow, saveLectionaryAltShow,
    loadOfficeBody, saveOfficeBody,
    loadOfficeCanticles, saveOfficeCanticles,
    loadSunsetPlace, saveSunsetPlace,
    loadParish, saveParish, loadBaptismalSaint, saveBaptismalSaint,
    loadSeasonBg, saveSeasonBg, saveLaunchPalette,
    loadFontChoice,
    loadTheme, saveTheme,
    loadBookOrder, saveBookOrder,
    loadCiteShow, saveCiteShow,
    loadAudioShow, saveAudioShow,
    loadAudioContinuous, saveAudioContinuous,
    loadKeepAwakeMinutes, saveKeepAwakeMinutes, loadKeepAwakeChosen, saveKeepAwakeChosen,
    loadAutoUpdate, saveAutoUpdate,
    loadKeyShortcuts, saveKeyShortcuts,
    loadDebug, saveDebug, watchDebug,
  } = window.appStorage;

  const $settingsAnchor = _$("settings-anchor");

  // ── BEGIN KEEP_AWAKE ──
  // 설정 「화면 꺼짐 방지」(ADR-065 §2, §5). Exercised by tests/unit/settings-ui.test.js. Holds a screen wake lock while
  // the page is visible until the chosen minutes pass since the last use (a press, a scroll, a wheel turn, a key, or
  // the page becoming visible again); a timer then releases it, and the next press, key or return asks again. A
  // scroll or a wheel turn only moves the last use on: they come many times a second, and a device that keeps
  // refusing (low power mode) would get a request on each; a touch scroll starts with a press anyway. A refused
  // request waits for the next press: a touch grants user activation on pointerup, not pointerdown (HTML
  // 「activation-triggering input event」), so both are listened to. The browser releases the lock as the page hides.
  // Capture listeners on the document see every use, even one a control stops from bubbling, and scroll events,
  // which do not bubble. Once the setting has been on in this tab, uses are recorded while it is 끔 too, so a time set
  // from another tab counts from this tab's last use; a tab that has never had it on starts counting when it is set.
  /**
   * @param {{ wakeLock?: WakeLock }} nav
   * @param {Pick<Document, "visibilityState" | "addEventListener">} doc
   * @param {{ now: () => number, setTimeout: (fn: () => void, ms: number) => number, clearTimeout: (id: number) => void }} clock
   * @returns {{ supported: boolean, apply: (minutes: number, opts?: { countAsUse?: boolean }) => void }}
   */
  function createKeepAwake(nav, doc, clock) {
    const wakeLock = nav.wakeLock;
    const supported = !!wakeLock && typeof wakeLock.request === "function";
    let limit = 0;      // ms the lock is held after the last use; 0 = 끔
    let lastUse = 0;
    /** @type {number | null} */
    let timer = null;
    let pending = false;
    let retry = false;  // a use came in while a request was pending
    let listening = false;
    /** @type {WakeLockSentinel | null} */
    let sentinel = null;

    const idle = () => clock.now() - lastUse >= limit;

    function drop() {
      const s = sentinel;
      sentinel = null;
      s?.release().catch(() => {});
    }

    function acquire() {
      // A lock the browser released whose 「release」 event has not run yet still counts as gone.
      if (sentinel?.released) sentinel = null;
      if (!wakeLock || !supported || !limit || sentinel || doc.visibilityState !== "visible" || idle()) return;
      // A use while a request is out (a touch's pointerup after its pointerdown asked without user activation) asks
      // again if that request is refused, so the activation the pointerup brings is not lost.
      if (pending) { retry = true; return; }
      pending = true;
      retry = false;
      /** @type {Promise<WakeLockSentinel>} */
      let req;
      try { req = wakeLock.request("screen"); } catch { pending = false; return; }
      req.then((s) => {
        pending = false;
        // Switched off, or the time ran out, while the request was pending.
        if (!limit || idle()) { s.release().catch(() => {}); return; }
        sentinel = s;
        s.addEventListener("release", () => { if (sentinel === s) sentinel = null; });
      }, () => {
        pending = false;
        if (retry) { retry = false; acquire(); }
      });
    }

    // One timer at a time: when it fires early (a use came in between) it re-arms for the rest of the time.
    function check() {
      timer = null;
      if (!limit) return;
      const left = limit - (clock.now() - lastUse);
      if (left > 0) timer = clock.setTimeout(check, left);
      else drop();
    }

    /** Move the last use on, without asking for the lock. */
    function touch() {
      lastUse = clock.now();
      if (limit && timer === null) timer = clock.setTimeout(check, limit);
    }

    function use() {
      touch();
      acquire();
    }

    /** @returns {boolean} whether the listeners were added just now */
    function listen() {
      if (listening) return false;
      listening = true;
      for (const type of ["pointerdown", "pointerup", "keydown"]) doc.addEventListener(type, use, true);
      for (const type of ["wheel", "scroll"]) doc.addEventListener(type, touch, { capture: true, passive: true });
      doc.addEventListener("visibilitychange", () => { if (doc.visibilityState === "visible") use(); });
      return true;
    }

    /**
     * @param {number} minutes
     * @param {{ countAsUse?: boolean }} [opts]  false when another tab chose the time: count from this tab's last use
     */
    function apply(minutes, { countAsUse = true } = {}) {
      limit = minutes * 60_000;
      if (!supported) return;
      if (timer !== null) { clock.clearTimeout(timer); timer = null; }
      if (!limit) { drop(); return; }
      // A tab that was not recording uses has none to count from, so it starts now.
      if (listen() || countAsUse) { use(); return; }
      check();   // re-arm from the last use, or release when it is already longer ago than the new time
      acquire();
    }

    return { supported, apply };
  }
  // ── END KEEP_AWAKE ──

  // ── BEGIN DRIVE_STATUS_LINE ──
  // The line under 백업 & 동기화 that says why sync does not run, null when it runs or is not connected. Exercised by
  // tests/unit/settings-ui.test.js. Sync stopped for this page (isHeld: the account could not be settled, 2단계 계획
  // 해석 12) shows while the state machine sits in IDLE; opening the app again settles the account anew. A page about to
  // reload is not held. 문구는 docs/pending-decisions.md 3-30.
  /**
   * @param {{ isAuthenticated: () => boolean, getStatus: () => string, isHeld: () => boolean }} sync
   * @returns {string | null}
   */
  function driveStatusLine(sync) {
    if (sync.isHeld()) return "동기화를 멈췄습니다. 앱을 다시 열어 주세요.";
    if (!sync.isAuthenticated() && sync.getStatus() === "ERROR") return "세션 만료. 재연결해 주세요.";
    return null;
  }
  // ── END DRIVE_STATUS_LINE ──

  const keepAwake = createKeepAwake(navigator, document, {
    now: () => Date.now(),
    setTimeout: (fn, ms) => window.setTimeout(fn, ms),
    clearTimeout: (id) => window.clearTimeout(id),
  });

  /** @param {number} minutes  0 (끔) or one of KEEP_AWAKE_STOPS */
  function applyKeepAwake(minutes) {
    keepAwake.apply(minutes);
  }

  // The 「화면 꺼짐 방지」 rows drawn now (makeKeepAwakeRows), each with the function that shows the stored state.
  /** @type {Set<{ row: HTMLElement, show: () => void }>} */
  const _keepAwakeRows = new Set();

  // Another tab of the app turned it on or off or chose another time (ADR-065 §5): follow it, both the lock and any row
  // drawn here, or this tab would keep the screen on (or let it go off) against the saved value the next time it is shown.
  window.addEventListener("storage", (e) => {
    if (e.key !== null && e.key !== "bible-keep-awake-minutes" && e.key !== "bible-keep-awake-chosen") return;
    if (e.key !== "bible-keep-awake-chosen") keepAwake.apply(loadKeepAwakeMinutes(), { countAsUse: false });
    for (const r of _keepAwakeRows) {
      if (r.row.isConnected) r.show();
      else _keepAwakeRows.delete(r);
    }
  });

  // ── Font size ──
  /** @param {number | string} size */
  function applyFontSize(size) {
    // 바꾸기 전과 뒤에 알려, 다시 그리지 않는 화면이 보던 자리를 지킨다(캘린더 목록의 맨 위 줄은 calendar.js `holdTopRow`, 성경 장과 전례독서는 routing.js `holdReadingPlace`)
    window.dispatchEvent(new Event("font-size:before-change"));
    document.documentElement.style.fontSize = `${size}px`;
    window.dispatchEvent(new Event("font-size:change"));
  }

  // ── Theme apply ──
  /** @type {((e: MediaQueryListEvent) => void) | null} */
  let _systemThemeListener = null;
  const _darkMQ = window.matchMedia("(prefers-color-scheme: dark)");

  /**
   * The color of the browser's own UI and the status bar: the launch screen's while it covers the app, then the page's
   * background, which follows the season (ADR-088 §8, ADR-025). Read from the stylesheet, so the values live there only.
   */
  function updateThemeMetaColor() {
    const root = document.documentElement;
    const css = getComputedStyle(root);
    const launching = !root.classList.contains("launch-done");
    // 홈에서는 홈의 맨 위 색이다(ADR-088 §8, ADR-090 §5). 라우터가 홈을 그릴 때 `home-view`를 붙이고 이 함수를 부른다
    const shown = root.classList.contains("home-view") ? "--home-top" : "--bg";
    const color = (launching ? css.getPropertyValue("--launch-bg").trim() || css.getPropertyValue("--paper") : css.getPropertyValue(shown)).trim();
    if (!color) return;   // the stylesheet failed to load: index.html's defaults stay
    document.querySelectorAll('meta[name="theme-color"]').forEach((meta) => {
      meta.setAttribute("content", color);
    });
  }

  /** @param {string} resolved  "light" or "dark" */
  function setResolvedTheme(resolved) {
    const root = document.documentElement;
    // The launch color was picked for the theme the page started in (js/pre-fetch.js). In the other theme the cross
    // would not show on it, so the launch screen falls back to that theme's paper.
    if (root.getAttribute("data-theme") !== resolved) root.style.removeProperty("--launch-bg");
    root.setAttribute("data-theme", resolved);
    updateThemeMetaColor();
  }

  /** @param {string} theme */
  function applyTheme(theme) {
    if (_systemThemeListener) {
      _darkMQ.removeEventListener("change", _systemThemeListener);
      _systemThemeListener = null;
    }
    const resolved = theme === "system" ? (_darkMQ.matches ? "dark" : "light") : theme;
    setResolvedTheme(resolved);
    if (theme === "system") {
      _systemThemeListener = (e) => setResolvedTheme(e.matches ? "dark" : "light");
      _darkMQ.addEventListener("change", _systemThemeListener);
    }
    // The open 글자 패널 shows a theme from another device (sync calls this) on its row (type-panel.js)
    window.dispatchEvent(new Event("theme:change"));
  }

  // ── Season background (ADR-088 §1, §3) ──
  // `data-season` on <html> picks the background (css/style.css). Set at boot, by the switch below, by a value synced from
  // another device (sync/state-machine.js) and when the app is shown again on another day.
  /** The day the background was last set for. @type {string} */
  let _seasonDay = "";

  /** @param {boolean} on */
  function applySeasonBg(on) {
    const now = new Date();
    _seasonDay = toKey(now.getFullYear(), now.getMonth() + 1, now.getDate());
    const season = on ? seasonOf(_seasonDay) : null;
    if (season) document.documentElement.setAttribute("data-season", season);
    else document.documentElement.removeAttribute("data-season");
    updateThemeMetaColor();
    // Turned off: clear at once, so an app closed before the idle callback does not start in the season's color.
    if (!season) { saveLaunchPalette(null); return; }
    const day = _seasonDay;
    const idle = window.requestIdleCallback ?? ((cb) => setTimeout(cb, 200));
    idle(() => { if (loadSeasonBg()) saveLaunchPalette(launchPalette(day)); });
  }

  /**
   * What js/pre-fetch.js colors the next launch screen with, before the stylesheet and the modules (ADR-088 §8): when each
   * season begins from today on, and its top-of-home color in both themes. The next launch may be in another season or
   * theme, so the values come from a hidden element that takes each pair in turn.
   * @param {string} today
   * @returns {LaunchPalette}
   */
  function launchPalette(today) {
    const starts = seasonStarts(today);
    /** @type {LaunchPalette["top"]} */
    const top = {};
    const probe = el("div", { hidden: "" });
    document.body.appendChild(probe);
    for (const [, season] of starts) {
      if (!season || top[season]) continue;
      probe.setAttribute("data-season", season);
      const [light, dark] = ["light", "dark"].map((theme) => {
        probe.setAttribute("data-theme", theme);
        return getComputedStyle(probe).getPropertyValue("--home-top").trim();
      });
      top[season] = [light, dark];
    }
    probe.remove();
    return { starts, top };
  }

  // The app was left open over midnight: like the 「오늘」 button's number (ADR-062 §5), the background follows when the app
  // is seen again, not while someone reads.
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState !== "visible") return;
    const now = new Date();
    if (toKey(now.getFullYear(), now.getMonth() + 1, now.getDate()) !== _seasonDay) applySeasonBg(loadSeasonBg());
  });

  // ── Cite/note visibility (ADR-022) ──
  // The one place the setting takes effect: boot (app.js, before the first view draws), the switch below, and a value
  // synced from another device (sync/state-machine.js calls window.applyCiteShow). Views draw chips, ※ markers and
  // note anchors whatever the setting, so nothing is redrawn: the class shows or hides chips and ※ markers (CSS), and
  // the word note anchors already drawn turn into buttons or back into plain words (citations.js setNoteAnchorsActive).
  /** @param {boolean} on */
  function applyCiteShow(on) {
    document.body.classList.toggle("cites-shown", !!on);
    window.appCitations?.setNoteAnchorsActive(!!on);
  }

  // ── Single-key shortcuts (ADR-091 §8, WCAG 2.1.4) ──
  // The keys themselves read `loadKeyShortcuts` when pressed (search.js, app.js). This only shows or hides their key
  // hints (the 「/」 in the search fields, the 「?」 in the search panel): CSS hides `.key-shortcut-hint` under
  // `html.key-shortcuts-off`. Applied at boot (app.js), by the switch, and when another tab changes the setting.
  /** @param {boolean} on */
  function applyKeyShortcuts(on) {
    document.documentElement.classList.toggle("key-shortcuts-off", !on);
  }
  window.addEventListener("storage", (e) => {
    if (e.key !== null && e.key !== "bible-key-shortcuts") return;
    const on = loadKeyShortcuts();
    applyKeyShortcuts(on);
    // A settings surface open in this tab shows the other tab's choice too, as 「자동 업데이트」 does.
    for (const sw of document.querySelectorAll(`input[role="switch"][aria-label="${KEY_SHORTCUTS_LABEL}"]`)) {
      if (sw instanceof HTMLInputElement) sw.checked = on;
    }
  });

  // ⓘ 안내(#1122). 목록은 앱이 정한 단축키의 자료(`appStorage.KEY_SHORTCUT_LIST`)에서 만들고, 스위치가 끄는 키와 늘 동작하는 키를 나눠 적는다
  const KEY_SHORTCUTS_INFO = "끄면 글자 키 하나로 된 단축키가 동작하지 않습니다. 음성 입력이나 화면 읽기 프로그램의 키와 겹칠 때 끕니다.";
  const KEY_LIST_GATED = "스위치로 끄는 키";
  const KEY_LIST_ALWAYS = "늘 동작하는 키";
  // 검색 방법 패널의 「키보드 단축키 목록」 줄로 왔다(`openKeyShortcutList`): 다음에 그리는 단축키 줄이 ⓘ 목록을 펼치고 그 단추에 포커스를 둔다.
  // 요청한 시각이다. 그 사이 화면이 바뀌어 줄을 그리지 않았으면 몇 초 뒤에 그냥 연 설정이 펼쳐지지 않게 버린다
  let _keyListOpenNext = 0;
  const KEY_LIST_OPEN_MS = 3000;
  const keyListRequested = () => _keyListOpenNext !== 0 && Date.now() - _keyListOpenNext < KEY_LIST_OPEN_MS;

  /**
   * The key list in the ⓘ description: one labelled list for the keys the switch turns off and one for the keys that always
   * work, so a screen reader reads each as a list with its count. Built from `KEY_SHORTCUT_LIST` (storage.js), the one
   * place a new shortcut is added.
   * @returns {HTMLElement}
   */
  function makeKeyList() {
    const wrap = el("div", { className: "key-list" });
    for (const [head, gated] of /** @type {[string, boolean][]} */ ([[KEY_LIST_GATED, true], [KEY_LIST_ALWAYS, false]])) {
      const keys = window.appStorage.KEY_SHORTCUT_LIST.filter((k) => k.gated === gated);
      if (!keys.length) continue;
      const id = `key-list-${++_toggleIdSeq}`;
      wrap.appendChild(el("p", { className: "key-list-head", id }, head));
      // role="list": Safari drops a <ul>'s list role when its markers are hidden
      const ul = el("ul", { className: "key-list-items", role: "list", "aria-labelledby": id });
      for (const k of keys) {
        // A screen reader may skip 「/」 and 「?」 at its default punctuation level: it hears the key's name instead
        const cap = k.spoken
          ? el("kbd", { className: "key-cap" }, el("span", { "aria-hidden": "true" }, k.label), el("span", { className: "sr-only" }, k.spoken))
          : el("kbd", { className: "key-cap" }, k.label);
        ul.appendChild(el("li", { className: "key-list-item" }, cap, el("span", {}, k.action)));
      }
      wrap.appendChild(ul);
    }
    return wrap;
  }

  /**
   * The 「키보드 단축키」 switch row (ADR-091 §8) with an ⓘ that lists every shortcut (#1122), built like
   * 「자동 업데이트」. The switch keeps `aria-label`, which the other tab's `storage` event looks it up by.
   * @returns {HTMLElement[]} the row and its description
   */
  function makeKeyShortcutsRows() {
    const id = `settings-key-shortcuts-${++_toggleIdSeq}`;
    const row = el("div", { className: "settings-row key-shortcuts-row" });
    const labelWrap = el("span", { className: "settings-label" });
    labelWrap.appendChild(el("label", { for: id }, KEY_SHORTCUTS_LABEL));
    // 다른 줄의 ⓘ는 「… 안내」이지만 이것은 목록을 연다. 이름이 그 내용을 말한다
    const infoBtn = makeInfoButton("단축키 목록");
    infoBtn.dataset.setting = "key-shortcuts-info";
    labelWrap.appendChild(infoBtn);
    row.appendChild(labelWrap);

    const sw = el("span", { className: "switch" });
    const input = /** @type {HTMLInputElement} */ (el("input", { type: "checkbox", role: "switch", className: "switch-input", id, "aria-label": KEY_SHORTCUTS_LABEL }));
    input.checked = loadKeyShortcuts();
    const track = el("span", { className: "switch-track", "aria-hidden": "true" });
    track.appendChild(el("span", { className: "switch-thumb" }));
    sw.append(input, track);
    row.appendChild(sw);

    const infoRow = makeInfoRow(infoBtn, KEY_SHORTCUTS_INFO, { extra: [makeKeyList()] });

    input.addEventListener("change", () => {
      const on = input.checked;
      saveKeyShortcuts(on);
      applyKeyShortcuts(on);
      announce(on ? `${KEY_SHORTCUTS_LABEL} 켜기` : `${KEY_SHORTCUTS_LABEL} 끄기`);
    });
    // role="switch" toggles on Enter as well as Space (same as makeToggleRow).
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        input.checked = !input.checked;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });

    if (keyListRequested()) {
      infoBtn.setAttribute("aria-expanded", "true");
      infoRow.hidden = false;
      // After the screen or the panel has taken its own focus and scroll. The request stays until a row still on screen
      // takes it: a redraw in between (a sync, a font arriving) builds a new row that opens again.
      requestAnimationFrame(() => requestAnimationFrame(() => {
        if (!infoBtn.isConnected || !keyListRequested()) return;
        _keyListOpenNext = 0;
        infoBtn.focus({ preventScroll: true });
        // The row goes to the top of what scrolls: the large layout's panel body (scrollIntoView would also shift the
        // panel itself, which clips), or the page under the small layout's title bar (`--top-bar-h`, bars.js). The large
        // layout's popover may still be growing in (a scale animation): screen distances are divided by its scale.
        const panelBody = /** @type {HTMLElement | null} */ (row.closest(".side-panel-body"));
        const top = row.getBoundingClientRect().top;
        if (panelBody) {
          const shown = panelBody.getBoundingClientRect();
          const scale = panelBody.offsetHeight && shown.height ? shown.height / panelBody.offsetHeight : 1;
          panelBody.scrollTop += (top - shown.top) / scale;
        }
        else window.scrollTo({ top: window.scrollY + top - (parseFloat(document.documentElement.style.getPropertyValue("--top-bar-h")) || 0), behavior: "instant" });
      }));
    }

    return [row, infoRow];
  }

  // 설정 줄의 이름(사용자 결정 2026-12-23, #1048). 이름이 하는 일을 말하므로 설명 글은 두지 않는다. 스크린 리더의 이름과 알림 글도 이 이름이다.
  // 2026-12-23 전에는 「요일별 송가」, 「절기 바탕색」이었다. 저장 키와 동기화 형식의 이름은 그대로다.
  // 단축키 줄은 2026-12-23부터 12-24까지 「‘/’와 ‘?’로 검색, 스페이스 재생」이었다. 무엇을 끄는지는 이제 ⓘ 목록이 알리므로 「키보드 단축키」로
  // 줄였다(사용자 결정 2026-12-24, #1122)
  const KEY_SHORTCUTS_LABEL = "키보드 단축키";
  const CANTICLES_LABEL = "요일과 절기에 맞춘 송가";
  const SEASON_BG_LABEL = "절기에 맞춰 바탕색 적용";

  // ── Launch screen ──
  // Gate fade-out on font readiness so a cold-cache visit does not show
  // system-font content briefly between fade-out end and swap arrival.
  // Bounded by timeout to avoid stalling on slow networks.
  const FONT_READY_TIMEOUT_MS = 1500;
  const _fontReadyPromise = (() => {
    if (!document.fonts || !document.fonts.ready) return Promise.resolve();
    // The Google Fonts stylesheet of the chosen font is put in by js/pre-fetch.js (ADR-101 §2), so it does not hold the
    // first paint: wait for it before asking for the fonts, or `fonts.ready` settles before its faces are known.
    const sheets = [...document.querySelectorAll("link[data-font-sheet]")].map((link) => (
      /** @type {HTMLLinkElement} */ (link).sheet || link.hasAttribute("data-state") ? Promise.resolve() : new Promise((resolve) => {
        link.addEventListener("load", resolve, { once: true });
        link.addEventListener("error", resolve, { once: true });
      })));
    const ready = Promise.all(sheets).then(() => document.fonts.ready).catch(() => {});
    const timeout = new Promise((resolve) => setTimeout(resolve, FONT_READY_TIMEOUT_MS));
    return Promise.race([ready, timeout]);
  })();

  let _launchScreenDismissed = false;

  /** The page behind the launch screen takes over: its background, and the browser UI's color with it. */
  function launchDone() {
    document.documentElement.classList.add("launch-done");
    performance.mark("app-launch-done");   // 진단 정보의 시작 시간(diagnostics.js `startupTimes`)
    updateThemeMetaColor();
  }

  function dismissLaunchScreen() {
    if (_launchScreenDismissed) return;
    _launchScreenDismissed = true;

    _fontReadyPromise.then(() => {
      const elNode = document.getElementById("launch-screen");
      if (!elNode) {
        launchDone();
        return;
      }

      // A page an app update reloaded drops the launch screen at once (ADR-067 §1): the user did not open the app, so
      // there is no start to show. The reload usually happens while the app is hidden, where requestAnimationFrame
      // callbacks do not run — the fade below would start only when the user is back, and run for its 2 s then.
      if (window.tabHistory?.reopenedForUpdate()) {
        elNode.remove();
        launchDone();
        return;
      }

      // Decouple from heavy rendering task for smoother start
      requestAnimationFrame(() => {
        elNode.classList.add("fade-out");
        // Change background early to avoid flash but after animation has committed
        setTimeout(launchDone, 50);
      });

      /** @param {AnimationEvent} e */
      const handler = (e) => {
        if (e.target !== elNode || (e.animationName !== "launch-screen-out")) return;
        elNode.removeEventListener("animationend", handler);
        elNode.remove();
      };
      elNode.addEventListener("animationend", handler);
    });
  }

  // ── OS detection (toggle look) ──
  // Drives the iOS (UISwitch) vs Material 3 vs desktop toggle styling. Kept
  // independent of install.js's detectPlatform(), which returns "installed"
  // when running standalone — here we always want the native OS look
  // regardless of install state. iPadOS 13+ masquerades as desktop Safari, so
  // fall back to the touch-points heuristic.
  /** @returns {"ios" | "android" | "desktop"} */
  function detectOS() {
    const ua = navigator.userAgent;
    const isIOS = /iPad|iPhone|iPod/.test(ua) ||
      (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
    if (isIOS) return "ios";
    // A (pointer: fine) match alone is enough — touch-screen Windows laptops
    // report maxTouchPoints > 0 but still have a precise mouse pointer, so
    // gating on maxTouchPoints === 0 would mis-classify them as Android.
    const isDesktop = typeof window.matchMedia === "function" &&
      window.matchMedia("(pointer: fine)").matches;
    return isDesktop ? "desktop" : "android";
  }

  // ── Toggle switch component ──
  // Monotonic id source for caption ↔ aria-describedby wiring; survives
  // rebuild() since each rebuild discards the previous nodes.
  let _toggleIdSeq = 0;

  /**
   * Build a settings row: text label (+ optional dynamic caption) on the left,
   * an OS-styled toggle switch on the right. The entire row is the tap target —
   * the <label> wraps both text and switch, so a click anywhere toggles it. The
   * input carries role="switch"; an explicit aria-label keeps the accessible
   * name to the bare label (the caption is linked via aria-describedby instead).
   * @param {Object} opts
   * @param {string} opts.labelText
   * @param {boolean} opts.checked
   * @param {(on: boolean) => void} opts.onToggle
   * @param {(on: boolean) => string} [opts.getCaption] When given, a caption is rendered and updated on toggle
   * @returns {HTMLDivElement}
   */
  function makeToggleRow({ labelText, checked, onToggle, getCaption }) {
    const row = el("div", { className: "settings-row settings-toggle-row" });
    const label = el("label", { className: "settings-toggle-label" });

    const textWrap = el("div", { className: "settings-toggle-text" });
    textWrap.appendChild(el("span", { className: "settings-label" }, labelText));

    /** @type {string | null} */
    let captionId = null;
    /** @type {HTMLElement | null} */
    let captionEl = null;
    if (getCaption) {
      captionId = `settings-toggle-cap-${++_toggleIdSeq}`;
      captionEl = el("span", { className: "settings-toggle-caption", id: captionId }, getCaption(checked));
      textWrap.appendChild(captionEl);
    }
    label.appendChild(textWrap);

    const sw = el("span", { className: "switch" });
    /** @type {Record<string, string>} */
    const inputAttrs = { type: "checkbox", role: "switch", className: "switch-input", "aria-label": labelText };
    if (captionId) inputAttrs["aria-describedby"] = captionId;
    const input = el("input", inputAttrs);
    input.checked = !!checked;
    const track = el("span", { className: "switch-track", "aria-hidden": "true" });
    track.appendChild(el("span", { className: "switch-thumb" }));
    sw.appendChild(input);
    sw.appendChild(track);
    label.appendChild(sw);
    row.appendChild(label);

    input.addEventListener("change", () => {
      const on = input.checked;
      if (captionEl && getCaption) captionEl.textContent = getCaption(on);
      onToggle(on);
    });
    // role="switch" should toggle on Enter as well as Space (native checkbox
    // only handles Space). Mirror the Space behaviour for Enter.
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        input.checked = !input.checked;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });

    return row;
  }

  // ── Select row component ──
  /** @typedef {[string, string] | { label: string, options: [string, string][] }} SelectOption [value, visible text], or a labelled group of them */

  /**
   * Replace a <select>'s options. A group becomes an <optgroup>.
   * @param {HTMLSelectElement} select @param {SelectOption[]} options @param {string} value
   */
  function fillSelect(select, options, value) {
    clearNode(select);
    for (const opt of options) {
      if (Array.isArray(opt)) {
        select.appendChild(el("option", { value: opt[0] }, opt[1]));
      } else {
        const group = el("optgroup", { label: opt.label });
        for (const [optValue, text] of opt.options) group.appendChild(el("option", { value: optValue }, text));
        select.appendChild(group);
      }
    }
    select.value = value;
  }

  /**
   * Build a settings row: a label on the left, a native <select> on the right, so
   * each OS shows its own picker. Changing it updates state in place — no rebuild
   * — so focus stays on the control (same reason as makeToggleRow).
   * `labelExtra` (an ⓘ button) sits beside the label, outside the <label> element, so the
   * button's name does not become part of the select's name.
   * @param {Object} opts
   * @param {string} opts.labelText
   * @param {string} opts.value
   * @param {SelectOption[]} opts.options
   * @param {(value: string) => void} opts.onChange
   * @param {HTMLElement} [opts.labelExtra]
   * @returns {{ row: HTMLDivElement, select: HTMLSelectElement }}
   */
  function makeSelectRow({ labelText, value, options, onChange, labelExtra }) {
    const row = el("div", { className: "settings-row" });
    const id = `settings-select-${++_toggleIdSeq}`;
    if (labelExtra) {
      const labelWrap = el("span", { className: "settings-label" });
      labelWrap.appendChild(el("label", { for: id }, labelText));
      labelWrap.appendChild(labelExtra);
      row.appendChild(labelWrap);
    } else {
      row.appendChild(el("label", { className: "settings-label", for: id }, labelText));
    }
    const wrap = el("span", { className: "settings-select-wrap" });
    const select = /** @type {HTMLSelectElement} */ (el("select", { className: "settings-select", id }));
    fillSelect(select, options, value);
    select.addEventListener("change", () => onChange(select.value));
    wrap.appendChild(select);
    row.appendChild(wrap);
    return { row, select };
  }

  // ── ⓘ description (ADR-041 §7) ──
  /** @param {string} ariaLabel @returns {HTMLButtonElement} */
  function makeInfoButton(ariaLabel) {
    const btn = /** @type {HTMLButtonElement} */ (el("button", { className: "settings-drive-info-btn", type: "button", "aria-label": ariaLabel, "aria-expanded": "false" }));
    btn.appendChild(icon(ICON_PATHS.info, "drive-info-icon"));
    return btn;
  }

  /**
   * The description an ⓘ button opens below its row (ADR-041 §7). `head` takes the top line (백업 & 동기화 puts the
   * account there, the text then goes below); without it the text sits there. `extra` follows. There is no close button:
   * pressing the ⓘ button again closes it, and so does Escape (사용자 결정 2026-12-23, #1048). Focus stays on the button.
   * The button's `aria-expanded` is the one source of truth: the button only sets it, and an observer shows or hides
   * the row from it — so the app-wide Escape fallback that collapses expanded triggers (app.js) hides the row too.
   * @param {HTMLButtonElement} infoBtn @param {string} text
   * @param {{ head?: HTMLElement | null, extra?: HTMLElement[] }} [opts]
   * @returns {HTMLDivElement}
   */
  function makeInfoRow(infoBtn, text, { head = null, extra = [] } = {}) {
    const row = el("div", { className: "settings-drive-info-row", id: `settings-info-${++_toggleIdSeq}` });
    row.hidden = true;
    const desc = el("div", { className: "settings-drive-info-desc" }, text);
    const top = el("div", { className: "settings-drive-info-top" });
    top.appendChild(head ?? desc);
    row.appendChild(top);
    if (head) row.appendChild(desc);
    for (const node of extra) row.appendChild(node);

    infoBtn.setAttribute("aria-controls", row.id);
    /** @param {boolean} open */
    const setOpen = (open) => infoBtn.setAttribute("aria-expanded", String(open));
    infoBtn.addEventListener("click", () => setOpen(infoBtn.getAttribute("aria-expanded") !== "true"));
    new MutationObserver(() => { row.hidden = infoBtn.getAttribute("aria-expanded") !== "true"; })
      .observe(infoBtn, { attributes: true, attributeFilter: ["aria-expanded"] });
    return row;
  }

  // ── 화면 꺼짐 방지 (ADR-065 §1, §6) ──
  /** @param {number} minutes @returns {string} 5분, …, 1시간, 2시간 */
  function keepAwakeText(minutes) {
    return minutes < 60 ? `${minutes}분` : `${minutes / 60}시간`;
  }

  /**
   * Put a 「화면 꺼짐 방지」 slider on the stop at `index`. The stop is also kept on the input, so a stop set from
   * another tab is not taken for the user's next move.
   * @param {HTMLInputElement} input @param {number} index
   */
  function showKeepAwake(input, index) {
    input.value = String(index);
    input.dataset.stop = String(index);
    input.setAttribute("aria-valuetext", keepAwakeText(KEEP_AWAKE_STOPS[index]));
    input.style.setProperty("--keep-awake-at", String(index / (KEEP_AWAKE_STOPS.length - 1)));
  }

  /** A short vibration as the slider settles on another stop (ADR-065 §6). */
  function stopHaptic() {
    if (typeof navigator.vibrate === "function") navigator.vibrate(10);
  }

  /**
   * The 「화면 꺼짐 방지」 row (ADR-065 §1): the label, the ⓘ button and a switch on top; while on, the chosen time
   * below the label (「마지막으로 사용한 뒤 30분」) and a slider whose value is the index of a stop in KEEP_AWAKE_STOPS,
   * a tick under each stop, and 5분 and 2시간 at the two ends. Off hides both. The switch keeps the time: turning it
   * back on uses the last stop chosen (loadKeepAwakeChosen). Same parts as 「해 질 때 저녁기도」 (makeSunsetRows).
   * @returns {HTMLElement[]} the row and its description
   */
  function makeKeepAwakeRows() {
    const id = `settings-keep-awake-${++_toggleIdSeq}`;
    const row = el("div", { className: "settings-row keep-awake-row" });
    const labelWrap = el("span", { className: "settings-label" });
    labelWrap.appendChild(el("label", { for: id }, "화면 꺼짐 방지"));
    const infoBtn = makeInfoButton("화면 꺼짐 방지 안내");
    labelWrap.appendChild(infoBtn);

    const sw = el("span", { className: "switch" });
    const toggle = /** @type {HTMLInputElement} */ (el("input", {
      type: "checkbox", role: "switch", className: "switch-input", id, "aria-describedby": `${id}-cap`, "data-setting": "keep-awake-switch",
    }));
    const track = el("span", { className: "switch-track", "aria-hidden": "true" });
    track.appendChild(el("span", { className: "switch-thumb" }));
    sw.append(toggle, track);

    const caption = el("span", { className: "settings-toggle-caption keep-awake-caption", id: `${id}-cap` });
    const last = KEEP_AWAKE_STOPS.length - 1;
    const input = /** @type {HTMLInputElement} */ (el("input", {
      type: "range", className: "keep-awake-range", min: "0", max: String(last), step: "1", "data-setting": "keep-awake",
      "aria-label": "화면을 켜 두는 시간",
    }));
    const ticks = el("div", { className: "keep-awake-ticks", "aria-hidden": "true" });
    for (let i = 0; i <= last; i++) ticks.appendChild(el("span", { className: "keep-awake-tick" }));
    const ends = el("div", { className: "keep-awake-ends", "aria-hidden": "true" },
      el("span", { className: "keep-awake-end" }, keepAwakeText(KEEP_AWAKE_STOPS[0])),
      el("span", { className: "keep-awake-end" }, keepAwakeText(KEEP_AWAKE_STOPS[last])));
    const slider = el("div", { className: "keep-awake-slider" }, input, ticks, ends);
    row.append(labelWrap, sw, caption, slider);

    // The switch, the caption and the slider always come from what is stored, so they never disagree with it.
    const show = () => {
      const on = loadKeepAwakeMinutes() > 0;
      const chosen = loadKeepAwakeChosen();
      toggle.checked = on;
      caption.hidden = !on;
      slider.hidden = !on;
      caption.textContent = `마지막으로 사용한 뒤 ${keepAwakeText(chosen)}`;
      showKeepAwake(input, Math.max(0, KEEP_AWAKE_STOPS.indexOf(chosen)));
    };
    show();
    _keepAwakeRows.add({ row, show });

    toggle.addEventListener("change", () => {
      // Turning off keeps the time it was on for, which may have been set by the old slider (ADR-065 §7).
      if (!toggle.checked) {
        const on = loadKeepAwakeMinutes();
        if (on) saveKeepAwakeChosen(on);
      }
      const minutes = toggle.checked ? loadKeepAwakeChosen() : 0;
      saveKeepAwakeMinutes(minutes);
      applyKeepAwake(minutes);
      show();
      announce(minutes ? `화면 꺼짐 방지 켜기, ${keepAwakeText(minutes)}` : "화면 꺼짐 방지 끄기");
    });
    // role="switch" toggles on Enter as well as Space (same as makeToggleRow).
    toggle.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        toggle.checked = !toggle.checked;
        toggle.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });

    input.addEventListener("input", () => {
      const index = Number(input.value);
      if (index === Number(input.dataset.stop)) return;
      const minutes = KEEP_AWAKE_STOPS[index];
      stopHaptic();
      saveKeepAwakeChosen(minutes);
      saveKeepAwakeMinutes(minutes);
      applyKeepAwake(minutes);
      show();
    });
    input.addEventListener("change", () => announce(`화면 꺼짐 방지 ${input.getAttribute("aria-valuetext")}`));

    return [row, makeInfoRow(infoBtn, "마지막으로 사용한 뒤 정한 시간 동안 화면이 꺼지지 않게 합니다. 배터리를 더 빨리 소모합니다.")];
  }

  // ── 오프라인 저장 (ADR-045 §2, §6) ──
  /** @param {number} bytes @returns {string} 1MB = 1,000,000 bytes, like the phone's storage screen */
  function formatMB(bytes) {
    return `${(bytes / 1e6).toFixed(1)}MB`;
  }

  /**
   * The ⓘ text (ADR-045 §2). The sizes stay in the caption beside the name. The Safari sentence is for an iPhone
   * Safari tab only — the home-screen app keeps its data, a Safari tab loses it after 7 days unopened (ADR-045 §5).
   * @returns {string}
   */
  function offlineInfoText() {
    const parts = ["성서 본문과 검색 자료, 캘린더와 전례독서에 쓰는 교회력 자료를 기기에 저장해 인터넷에 연결되지 않아도 모두 볼 수 있게 합니다."];
    if (window.install?.detectPlatform() === "ios-safari") {
      parts.push("Safari에서 7일 넘게 열지 않으면 저장한 자료가 지워질 수 있습니다. 홈 화면에 추가한 앱에서 켜면 오래 보관됩니다.");
    }
    parts.push("오디오 파일은 재생할 때 다운로드됩니다.");
    return parts.join(" ");
  }

  /**
   * Whether the caption can show the saved / total pair. offlineCaption and offlineCaptionShowsProgress share it, so the
   * pair is never printed beside the name (#1294).
   * @param {number | null | undefined} saved @param {number | null | undefined} total
   * @returns {saved is number}
   */
  function hasSavedPair(saved, total) {
    return saved != null && total != null;
  }

  /**
   * The text beside (or below) the name for each state (ADR-045 §2). Sizes are what the device stores.
   * @param {import("../types.js").OfflineSaveState} s @returns {string}
   */
  function offlineCaption({ status, saved, total }) {
    const of = hasSavedPair(saved, total) ? ` ${formatMB(saved)} / ${formatMB(/** @type {number} */ (total))}` : "";
    switch (status) {
      case "saving": return `저장 중${of}`;
      case "done": return total != null ? `${formatMB(total)} 모두 저장됨` : "모두 저장됨";
      case "offline": return `인터넷에 연결되면 이어서 저장합니다.${of}`;
      case "failed": return `일부 자료를 받지 못했습니다. 잠시 뒤 이어서 저장합니다.${of}`;
      case "no-space": return "기기의 저장 공간이 모자라 저장하지 못했습니다. 공간을 비운 뒤 다시 켜 주세요.";
      // 꺼져 있을 때는 받을 크기만이다(사용자 결정 2026-12-23, #1048). 무엇을 받는지는 ⓘ 설명이 말한다
      default: return total != null ? formatMB(total) : "";
    }
  }

  /**
   * Whether the caption shows the saved / total pair (saving, waiting for the internet, a server failure). That text
   * sits on its own line below the name, so the growing digits never move it beside the name and back (#1294).
   * @param {import("../types.js").OfflineSaveState} s @returns {boolean}
   */
  function offlineCaptionShowsProgress({ status, saved, total }) {
    return (status === "saving" || status === "offline" || status === "failed") && hasSavedPair(saved, total);
  }

  // 설정 「해 질 때 저녁기도」(ADR-074 §3)
  const SUNSET_LABEL = "해 질 때 저녁기도";
  const SUNSET_INFO = "켜면 이 기기의 위치로 그날 해 지는 시각을 계산해, 그때부터 저녁기도를 먼저 보여줍니다. 성 토요일에는 그때부터 부활밤을 먼저 보여줍니다. 위치는 이 기기에 저장하고, 동기화를 켜면 내 Google Drive에도 저장합니다.";
  const SUNSET_ASKING = "위치를 확인하는 중…";
  // 위치를 받지 못하면 까닭을 알림 창으로 알린다(사용자 결정 2026-12-24, #1105. ADR-074 §3). 거부는 허용하는 곳이 운영체제마다 달라
  // 고른다(sunset.js `LOCATION_DENIED_HOW`, 가까운 교회 찾기와 같은 글이다)
  const SUNSET_UNTIL = "그때까지 저녁기도는 오후 5시부터 엽니다.";
  // 「위치 다시 확인」에서 받지 못하면 저장해 둔 앞의 위치를 그대로 쓴다(#1118)
  const SUNSET_KEPT = "앞서 확인한 위치를 그대로 씁니다.";
  /**
   * The notice for a failed request: the browser's error code tells a refusal from a position that could not be had
   * (GeolocationPositionError: 1 denied, 2 unavailable, 3 timeout); no error means the device has no geolocation or zone.
   * `refresh`: the request came from 「위치 다시 확인」, which keeps the place stored before (ADR-074 §3).
   * @param {GeolocationPositionError | undefined} err @param {boolean} [refresh] @returns {{ title: string, message: string }}
   */
  const sunsetFailNotice = (err, refresh = false) => {
    const again = refresh ? "다시 확인해 주세요." : "다시 켜 주세요.";
    if (!err) {
      return { title: "위치를 받을 수 없습니다",
        message: refresh ? `이 기기에서는 위치를 받을 수 없어 ${SUNSET_KEPT}` : "이 기기에서는 위치를 받을 수 없어 저녁기도를 오후 5시부터 엽니다." };
    }
    const tail = refresh ? SUNSET_KEPT : SUNSET_UNTIL;
    if (err.code === 1) return { title: "위치가 허용되지 않았습니다", message: `${LOCATION_DENIED_HOW[detectOS()]} ${again} ${tail}` };
    return { title: "위치를 확인하지 못했습니다", message: `잠시 뒤 ${again} ${tail}` };
  };
  const SUNSET_REFRESH = "위치 다시 확인";
  /**
   * The 「위치 다시 확인」 button's icons (#1118): `refresh`, a circular arrow, turns while asking; `done`, a check, shows for
   * 2.5 s after the place was found. Phosphor like the ⓘ icon (ADR-108), in the text colour at the text size.
   * @param {"refresh" | "done"} kind @returns {SVGSVGElement}
   */
  const sunsetIcon = (kind) => icon(kind === "refresh" ? ICON_PATHS.arrowClockwise : ICON_PATHS.check,
    `sunset-refresh-icon sunset-refresh-icon--${kind}`);
  // Every 「해 질 때 저녁기도」 row built so far, so a location that arrives after the settings surface was rebuilt
  // (the user left and came back, a sync change redrew it) shows on the row now on screen too. Rows no longer on
  // screen are dropped when the rows are redrawn.
  /** @type {Set<{ row: HTMLElement, input: HTMLInputElement, refreshBtn: HTMLButtonElement, show: () => void }>} */
  const _sunsetRows = new Set();
  // One count for all rows: any later change, on whichever row, drops a location still on its way.
  let _sunsetAsking = 0;
  // The turn of a 「위치 다시 확인」 still on its way (0 when none): rows drawn meanwhile show it as asking too.
  let _sunsetRefreshing = 0;
  // 「확인했습니다」 on the refresh button for 2.5 s after a refresh found the place. One timer for all rows: a press or a
  // switch change meanwhile ends it, so a late timer never cuts the next result short.
  let _sunsetRefreshed = false;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let _sunsetRefreshedTimer;
  const endSunsetRefreshed = () => { _sunsetRefreshed = false; clearTimeout(_sunsetRefreshedTimer); };
  const showSunsetRows = () => {
    for (const r of _sunsetRows) {
      if (r.row.isConnected) r.show();
      else _sunsetRows.delete(r);
    }
  };

  /**
   * The 「해 질 때 저녁기도」 switch row and its ⓘ description (ADR-074 §3). Turning it on asks for the location once and
   * keeps it, synced as a setting (ADR-112 §3); turning it off removes it. The caption beside the name tells when today's evening
   * prayer opens. An open lectionary screen is not redrawn: the time only picks the tab a screen opens with (ADR-066 §3).
   * @returns {HTMLElement[]}
   */
  function makeSunsetRows() {
    const id = `settings-sunset-${++_toggleIdSeq}`;
    const row = el("div", { className: "settings-row sunset-row" });

    // 이름과 ⓘ 옆에 저녁기도를 여는 시각을 둔다(사용자 결정 2026-12-23, #1048). 들어가지 않으면 이름 아래로 넘어간다(makeToggleRow와 같다)
    const textWrap = el("div", { className: "settings-toggle-text" });
    const labelWrap = el("span", { className: "settings-label" });
    labelWrap.appendChild(el("label", { for: id }, SUNSET_LABEL));
    const infoBtn = makeInfoButton(`${SUNSET_LABEL} 안내`);
    labelWrap.appendChild(infoBtn);
    textWrap.appendChild(labelWrap);
    row.appendChild(textWrap);

    const sw = el("span", { className: "switch" });
    const input = /** @type {HTMLInputElement} */ (el("input", { type: "checkbox", role: "switch", className: "switch-input", id, "aria-describedby": `${id}-cap` }));
    input.dataset.setting = "sunset";
    const track = el("span", { className: "switch-track", "aria-hidden": "true" });
    track.appendChild(el("span", { className: "switch-thumb" }));
    sw.append(input, track);
    row.appendChild(sw);

    const caption = el("span", { className: "settings-toggle-caption sunset-caption", id: `${id}-cap` });
    // 켜 둔 동안 시각 뒤에 「위치 다시 확인」 아이콘 단추(사용자 결정 2026-12-24, #1118. ADR-074 §3). 옮겨 간 곳에서 껐다 켜지 않고
    // 위치를 바꾼다. ⓘ 안내 안에 두면 한 번 더 눌러야 하고 있는 줄 모른다(사용자 결정). 시각과 함께 줄을 바꾼다(`.sunset-time`)
    const refreshBtn = /** @type {HTMLButtonElement} */ (el("button", {
      className: "sunset-refresh", type: "button", "aria-label": SUNSET_REFRESH, title: SUNSET_REFRESH,
    }));
    refreshBtn.append(sunsetIcon("refresh"), sunsetIcon("done"));
    textWrap.appendChild(el("span", { className: "sunset-time" }, caption, refreshBtn));
    const infoRow = makeInfoRow(infoBtn, SUNSET_INFO);

    const zoneNow = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
    // The switch and the caption always come from what is stored, so they can never disagree with it. A refresh still on
    // its way shows as asking, on a row drawn meanwhile too.
    const show = () => {
      const place = loadSunsetPlace();
      const refreshing = _sunsetRefreshing !== 0 && _sunsetRefreshing === _sunsetAsking;
      input.checked = !!place;
      refreshBtn.hidden = !place;
      // Not `disabled` while asking: a disabled button drops the focus it has to <body> (the press is ignored instead)
      refreshBtn.setAttribute("aria-disabled", String(refreshing));
      // The icon turns while asking and becomes a check for 2.5 s after (CSS); the name stays 「위치 다시 확인」
      refreshBtn.dataset.state = refreshing ? "asking" : _sunsetRefreshed ? "done" : "";
      caption.textContent = refreshing && place ? SUNSET_ASKING : eveningCaption(eveningStartOf(place, new Date(), zoneNow()));
    };
    show();

    _sunsetRows.add({ row, input, refreshBtn, show });

    const onScreen = () => [..._sunsetRows].find((r) => r.row.isConnected && r.row.getClientRects().length > 0);
    /**
     * Ask for the location once: turning the switch on, or 「위치 다시 확인」 while it is on (`refresh`). 위치는 사용자가 고를 때만
     * 받는다. 앱을 열 때마다나 주기적으로 받지 않는다(ADR-074 §2)
     * @param {boolean} refresh
     */
    const askPlace = (refresh) => {
      const turn = ++_sunsetAsking;
      _sunsetRefreshing = refresh ? turn : 0;
      endSunsetRefreshed();
      if (refresh) {
        showSunsetRows();
        announce(SUNSET_ASKING);
      } else {
        caption.textContent = SUNSET_ASKING;
      }
      const done = () => {
        if (_sunsetRefreshing === turn) _sunsetRefreshing = 0;
        show();
        showSunsetRows();
      };
      // 받지 못하면 이름 옆의 글은 저장한 것으로 돌아가고(켤 때는 꺼진 때의 글, 다시 확인할 때는 앞의 위치와 켜진 스위치를 그대로),
      // 받지 못한 까닭을 알림 창으로 알린다(ADR-074 §3, pitfalls §29). 창은 설정의 이 줄이 화면에 있을 때만 띄운다: 위치는 15초까지 걸려,
      // 그사이 다른 화면으로 갔으면 끼워 넣지 않는다. 설정 안에서 다른 줄을 만지는 중이면 띄운다. 다른 창이 열려 있으면 그 창을
      // 덮어쓰지 않는다. 띄우지 않으면 제목만 알린다
      /** @param {GeolocationPositionError} [err] */
      const fail = (err) => {
        if (turn !== _sunsetAsking) return;
        done();
        // Turned off on another device while asking, as below: no place is kept, so the notice would be wrong.
        // Or, while turning it on, a place came from another device: the switch is on, so 「다시 켜 주세요」 would be wrong too.
        if (refresh === !loadSunsetPlace()) return;
        const notice = sunsetFailNotice(err, refresh);
        const shown = onScreen();
        const otherDialog = [...document.querySelectorAll("[aria-modal='true']")].some((d) =>
          d instanceof HTMLElement && !d.hidden && d.getClientRects().length > 0 && !(shown && d.contains(shown.row)));
        if (shown && !otherDialog && window.appBookmark?.openNoticeModal) {
          // Focus goes back to what was pressed, on the row on screen at close: a sync change may redraw the rows meanwhile.
          const back = () => {
            const r = onScreen();
            if (!r) return null;
            return refresh && r.refreshBtn.getClientRects().length > 0 ? r.refreshBtn : r.input;
          };
          window.appBookmark.openNoticeModal({ ...notice, returnTo: back });
        } else {
          announce(notice.title);
        }
      };
      const zone = zoneNow();
      if (!navigator.geolocation || !zone) { fail(); return; }
      navigator.geolocation.getCurrentPosition((pos) => {
        if (turn !== _sunsetAsking) return;
        // Turned off on another device while asking (a sync removed the place): saving would turn it on again everywhere.
        if (refresh && !loadSunsetPlace()) { done(); return; }
        saveSunsetPlace({ lat: pos.coords.latitude, lon: pos.coords.longitude, zone });
        done();
        if (!refresh) { announce(`${SUNSET_LABEL} 켜기`); return; }
        // 새 위치가 앞과 같아 시각이 그대로여도 끝났다는 것이 보이게 단추의 글을 잠시 바꾼다(설정 「업데이트」의 「지금 확인」과 같다)
        _sunsetRefreshed = true;
        showSunsetRows();
        _sunsetRefreshedTimer = setTimeout(() => { _sunsetRefreshed = false; showSunsetRows(); }, 2500);
        const time = eveningCaption(eveningStartOf(loadSunsetPlace(), new Date(), zone));
        announce(`위치를 새로 확인했습니다. ${time}`);
      }, fail, { enableHighAccuracy: false, timeout: 15000, maximumAge: refresh ? 0 : 600000 });
    };

    input.addEventListener("change", () => {
      if (!input.checked) {
        ++_sunsetAsking;
        _sunsetRefreshing = 0;
        endSunsetRefreshed();
        saveSunsetPlace(null);
        show();
        showSunsetRows();
        announce(`${SUNSET_LABEL} 끄기`);
        return;
      }
      askPlace(false);
    });
    refreshBtn.addEventListener("click", () => {
      if (!loadSunsetPlace() || refreshBtn.getAttribute("aria-disabled") === "true") return;
      askPlace(true);
    });
    // role="switch" toggles on Enter as well as Space (same as makeToggleRow).
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        input.checked = !input.checked;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });

    return [row, infoRow];
  }

  /**
   * The 「오프라인 저장」 switch row and its ⓘ description. The row follows window.offlineSave while it is on
   * screen; a rebuilt settings surface drops the old row, whose listener then unsubscribes itself.
   * @param {() => void} dismiss closes the desktop popover before the confirm dialog opens
   * @returns {HTMLElement[]}
   */
  function makeOfflineRows(dismiss) {
    const os = window.offlineSave;
    const id = `settings-offline-${++_toggleIdSeq}`;
    const row = el("div", { className: "settings-row offline-row" });

    // 이름과 ⓘ 옆에 받을 자료의 크기를 둔다(사용자 결정 2026-12-23, #1048). 들어가지 않으면 이름 아래로 넘어간다. 진행 중인 크기
    // (「12.3MB / 45.6MB」)를 보이는 동안은 길이와 상관없이 늘 이름 아래 줄 전체(스위치 아래까지)에 둔다(사용자 결정 2026-12-27, #1294).
    // 숫자의 자릿수가 바뀌어도 글이 옆과 아래를 오가지 않는다. 진행 막대는 그 아래 줄 전체다
    const textWrap = el("div", { className: "settings-toggle-text" });
    const labelWrap = el("span", { className: "settings-label" });
    labelWrap.appendChild(el("label", { for: id, id: `${id}-label` }, "오프라인 저장"));
    const infoBtn = makeInfoButton("오프라인 저장 안내");
    labelWrap.appendChild(infoBtn);
    textWrap.appendChild(labelWrap);
    row.appendChild(textWrap);

    const sw = el("span", { className: "switch" });
    const input = /** @type {HTMLInputElement} */ (el("input", { type: "checkbox", role: "switch", className: "switch-input", id, "aria-describedby": `${id}-cap` }));
    const track = el("span", { className: "switch-track", "aria-hidden": "true" });
    track.appendChild(el("span", { className: "switch-thumb" }));
    sw.append(input, track);
    row.appendChild(sw);

    const caption = el("span", { className: "settings-toggle-caption offline-caption", id: `${id}-cap` });
    textWrap.appendChild(caption);
    const progress = /** @type {HTMLProgressElement} */ (el("progress", { className: "offline-progress", "aria-labelledby": `${id}-label` }));
    row.appendChild(progress);

    const infoRow = makeInfoRow(infoBtn, offlineInfoText());

    /** @param {import("../types.js").OfflineSaveState} s */
    const render = (s) => {
      input.checked = os.isEnabled();
      caption.textContent = offlineCaption(s);
      // Before the size is known the text is empty; hidden, it takes no gap beside the name.
      caption.hidden = !caption.textContent;
      caption.classList.toggle("offline-caption--warn", s.status === "no-space");
      // 진행 중인 크기를 보이면 줄의 칸(이름 아래 줄 전체)으로, 아니면 이름의 칸(이름 옆)으로 옮긴다
      const below = offlineCaptionShowsProgress(s);
      if (below && caption.parentNode !== row) row.insertBefore(caption, progress);
      else if (!below && caption.parentNode !== textWrap) textWrap.appendChild(caption);
      const showBar = (s.status === "saving" || s.status === "offline" || s.status === "failed") && !!s.total;
      progress.hidden = !showBar;
      if (showBar) {
        progress.max = /** @type {number} */ (s.total);
        progress.value = s.saved ?? 0;
      }
      progress.classList.toggle("offline-progress--paused", s.status !== "saving");
    };
    let last = os.getState();
    render(last);
    // Before the first pass has measured the saved set, the switch shows on and the total; fill it in.
    if (last.status === "off" || last.status === "checking") {
      os.summary().then((sum) => {
        if (sum && os.getState().total == null) render({ ...os.getState(), total: sum.total });
      });
    }
    if (last.status === "checking") os.resume();

    const unsubscribe = os.subscribe((s) => {
      if (!row.isConnected) { unsubscribe(); return; }
      if (s.status !== last.status) {
        // 스크린 리더에 받기의 시작, 끝, 멈춤, 실패를 알린다(ADR-045 §2).
        if (s.status === "saving" && last.status !== "saving") announce("오프라인 저장을 시작합니다");
        else if (s.status !== "checking" && s.status !== "off") announce(offlineCaption(s));
      }
      last = s;
      render(s);
    });

    input.addEventListener("change", async () => {
      if (input.checked) { os.enable(); return; }
      // 창이 열린 동안 스위치는 켜진 채다. 「취소」는 아무것도 바꾸지 않는다(ADR-045 §6).
      input.checked = true;
      const saved = await os.savedBytes();
      dismiss();
      window.appBookmark.openConfirmModal({
        title: "오프라인 저장 끄기",
        message: `기기에 저장한 성서 본문과 교회력 자료 ${formatMB(saved)}를 삭제할까요? 삭제한 뒤에는 인터넷에 연결되어야 이 자료를 볼 수 있습니다. 북마크와 설정은 지우지 않습니다.`,
        confirmLabel: "삭제",
        onConfirm: () => { os.disable(); },
      });
    });
    // role="switch" toggles on Enter as well as Space (same as makeToggleRow).
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        input.checked = !input.checked;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });

    return [row, infoRow];
  }

  // ── 자동 업데이트 (ADR-067 §3) ──
  // Another tab of the app switched 「자동 업데이트」: follow it here too — the switch drawn here (through its own change
  // handler) and the update dialog (app.js `applyAutoUpdateSetting`). Saving the same value again fires no storage
  // event, so the tabs do not answer each other. A sync there writes on as "true" over no key (store-v2.js
  // applyToLegacyKeys): still on, so nothing follows; applied again it closed a dialog a manual check opened here.
  window.addEventListener("storage", (e) => {
    if (e.key !== null && e.key !== "bible-auto-update") return;
    /** @param {string | null} raw as loadAutoUpdate reads it */
    const onIn = (raw) => raw !== "0" && raw !== "false";
    if (e.key !== null && onIn(e.oldValue) === onIn(e.newValue)) return;
    const on = loadAutoUpdate();
    let drawn = false;
    for (const node of document.querySelectorAll('[data-setting="auto-update"]')) {
      const input = /** @type {HTMLInputElement} */ (node);
      if (input.checked === on) continue;
      input.checked = on;
      input.dispatchEvent(new Event("change", { bubbles: true }));
      drawn = true;
    }
    if (!drawn) window.applyAutoUpdateSetting?.();
  });

  /**
   * The manual check row: 「업데이트」 with 「지금 확인」. Reuses the update dialog flow via window.checkForUpdates; the
   * button itself just renders transient status text. A version it finds shows the dialog with 「자동 업데이트」 on too
   * (app.js `checkForUpdates`, ADR-067 §3, ADR-075 §2). Beside the name, the app version now running, as the version line
   * of the profile menu shows it without the app name (`shownVersion`, ADR-070 §4); empty until version.json is read.
   * @returns {HTMLDivElement}
   */
  function makeUpdateCheckRow() {
    const updateRow = el("div", { className: "settings-row update-row" });
    // 이름 옆에 지금의 앱 버전(사용자 결정 2026-12-24, #1098). 「해 질 때 저녁기도」의 시각과 같이 이름 옆에 두고, 들어가지 않으면
    // 이름 아래로 넘어간다. 화면 읽기 프로그램에는 「업데이트, 지금 버전 3.0.0」으로 읽힌다
    const textWrap = el("div", { className: "settings-toggle-text" });
    textWrap.appendChild(el("span", { className: "settings-label" }, "업데이트"));
    const caption = el("span", { className: "settings-toggle-caption update-version" });
    textWrap.appendChild(caption);
    updateRow.appendChild(textWrap);
    const showVersion = () => {
      const version = window.appVersion ? shownVersion(window.appVersion, window.appBuild?.build, location.hostname) : "";
      caption.replaceChildren(...(version ? [el("span", { className: "sr-only" }, ", 지금 버전 "), version] : []));
    };
    showVersion();
    // Settings opened before boot's loadVersion() finished: fill it in once the version arrives (as the profile menu's line).
    if (window.appVersion == null) loadVersion().then(() => { if (updateRow.isConnected) showVersion(); }, () => {});
    const updateBtn = el("button", {
      className: "settings-action-btn",
      type: "button",
      "aria-label": "업데이트 지금 확인",
    }, "지금 확인");
    let updateBusy = false;
    updateBtn.addEventListener("click", async () => {
      if (updateBusy) return;
      updateBusy = true;
      updateBtn.disabled = true;
      const restore = () => {
        setTimeout(() => {
          updateBusy = false;
          updateBtn.disabled = false;
          updateBtn.textContent = "지금 확인";
        }, 2500);
      };
      updateBtn.textContent = "확인 중…";
      try {
        const result = await (window.checkForUpdates?.() ?? Promise.resolve({ ok: false, reason: "not-ready" }));
        if (!result.ok) {
          updateBtn.textContent = "오류";
        } else if (result.status === "up-to-date") {
          updateBtn.textContent = "최신 버전";
        } else {
          // "waiting" or "installing" — the update dialog is (or will be) on screen.
          updateBtn.textContent = "업데이트 발견";
        }
      } catch (_) {
        updateBtn.textContent = "오류";
      } finally {
        restore();
      }
    });
    updateRow.appendChild(updateBtn);
    return updateRow;
  }

  /**
   * The 「자동 업데이트」 switch row (built like 「오프라인 저장」), its ⓘ description, and the manual check row right
   * below, shown whether the switch is on or off (ADR-067 §3, 사용자 결정 2026-12-05). The setting is synced (ADR-112 §1).
   * @returns {HTMLElement[]}
   */
  function makeAutoUpdateRows() {
    const id = `settings-auto-update-${++_toggleIdSeq}`;
    const row = el("div", { className: "settings-row auto-update-row" });

    const labelWrap = el("span", { className: "settings-label" });
    labelWrap.appendChild(el("label", { for: id }, "자동 업데이트"));
    const infoBtn = makeInfoButton("자동 업데이트 안내");
    labelWrap.appendChild(infoBtn);
    row.appendChild(labelWrap);

    const sw = el("span", { className: "switch" });
    const input = /** @type {HTMLInputElement} */ (el("input", { type: "checkbox", role: "switch", className: "switch-input", id }));
    input.checked = loadAutoUpdate();
    input.dataset.setting = "auto-update";
    const track = el("span", { className: "switch-track", "aria-hidden": "true" });
    track.appendChild(el("span", { className: "switch-thumb" }));
    sw.append(input, track);
    row.appendChild(sw);

    const infoRow = makeInfoRow(infoBtn, "앱을 쓰지 않는 동안 새 버전으로 업데이트합니다. 끄면 새 버전을 알려 줍니다.");

    input.addEventListener("change", () => {
      saveAutoUpdate(input.checked);
      window.applyAutoUpdateSetting?.();
    });
    // role="switch" toggles on Enter as well as Space (same as makeToggleRow).
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        input.checked = !input.checked;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });

    return [row, infoRow, makeUpdateCheckRow()];
  }

  // ── 디버그 모드 (ADR-077) ──
  // 설정 「시스템」 맨 끝의 스위치(§1). 켜면 안내 한 줄과 「진단 정보 [보내기]」, 「재생 기록 [지우기]」가 보인다(§2). 「보내기」는 확인 창에서
  // 동의를 받은 뒤 세 기록을 한 파일로 묶어 공유 창에 넘기고(diagnostics.js, §4), 보냈거나 복사했으면 「디버그 모드」를 끈다. 기록을 남기는
  // 일은 audio-engine.js(재생 기록)와 tabbar.js(화면 진단 기록)가 이 설정을 따라 한다(§3).
  // 받는 곳은 diagnostics.js `HELP_ADDRESS`와 같다. 바꾸면 index.html의 확인 창과 privacy.html도 고친다.
  const HELP_ADDRESS = "help@anglican.kr";
  const DEBUG_INFO = `앱이 예상과 다르게 동작할 때 ‘보내기’를 누르면, 그때의 기록을 메일이나 메시지로 ${HELP_ADDRESS}에 보낼 수 있습니다. `
    + "기록에는 계정, 북마크와 메모, 위치를 담지 않습니다. 재생 기록은 켜 두는 동안에만 이 기기에 남기고, 끄면 지웁니다. "
    + "보내고 나면 디버그 모드를 끕니다.";
  // 켠 동안 스위치 아래에 보이는 안내. 기록은 켠 때부터 남으므로 문제가 다시 생겨야 담긴다(§2). 앱의 다른 안내처럼 편한 말투다.
  const DEBUG_HINT = "이제부터 기록을 남겨요. 문제가 생겼을 때처럼 앱을 써 보시고, 다시 생기면 ‘보내기’를 눌러 주세요.";

  // 「드라이브 확인」(dev 호스트만)의 상태. 아래 「드라이브 확인」 절이 쓴다.
  // dropped: 「디버그 모드」 was turned off while a check ran, so its result is not kept even if it is turned back on.
  const driveCheck = { running: false, step: "", report: "", dropped: false };

  // Another tab switched 「디버그 모드」, or a 「보내기」 here turned it off: every switch drawn follows, with its rows. Turning it off
  // drops the 「드라이브 확인」 result too, as it does the play and screen logs (ADR-077 §3).
  watchDebug((on) => {
    if (!on) {
      driveCheck.report = "";
      driveCheck.dropped = true;
      renderDriveCheck();
    }
    for (const node of document.querySelectorAll('[data-setting="debug"]')) {
      const input = /** @type {HTMLInputElement} */ (node);
      input.checked = on;
      input.dispatchEvent(new Event("debug-follow"));
    }
  });

  /**
   * The 「디버그 모드」 switch row with its hint, its ⓘ description, and the two rows shown while it is on (ADR-077 §1, §2).
   * The setting stays on this device.
   * @param {() => void} dismiss closes the desktop popover before the consent dialog opens
   * @returns {HTMLElement[]}
   */
  function makeDebugRows(dismiss) {
    const id = `settings-debug-${++_toggleIdSeq}`;
    const row = el("div", { className: "settings-row debug-row" });

    const labelWrap = el("span", { className: "settings-label" });
    labelWrap.appendChild(el("label", { for: id }, "디버그 모드"));
    const infoBtn = makeInfoButton("디버그 모드 안내");
    labelWrap.appendChild(infoBtn);
    row.appendChild(labelWrap);

    const sw = el("span", { className: "switch" });
    const input = /** @type {HTMLInputElement} */ (el("input", { type: "checkbox", role: "switch", className: "switch-input", id, "aria-describedby": `${id}-cap` }));
    input.dataset.setting = "debug";
    const track = el("span", { className: "switch-track", "aria-hidden": "true" });
    track.appendChild(el("span", { className: "switch-thumb" }));
    sw.append(input, track);
    row.appendChild(sw);
    const hint = el("span", { className: "settings-toggle-caption debug-caption", id: `${id}-cap` }, DEBUG_HINT);
    row.appendChild(hint);

    const infoRow = makeInfoRow(infoBtn, DEBUG_INFO);

    const sendRow = el("div", { className: "settings-row" });
    sendRow.appendChild(el("span", { className: "settings-label" }, "진단 정보"));
    const sendBtn = el("button", { className: "settings-action-btn", type: "button", "aria-label": "진단 정보 보내기" }, "보내기");
    sendBtn.addEventListener("click", () => {
      dismiss();
      openDiagnosticsDialog();
    });
    sendRow.appendChild(sendBtn);

    const clearRow = el("div", { className: "settings-row" });
    clearRow.appendChild(el("span", { className: "settings-label" }, "재생 기록"));
    const clearBtn = el("button", { className: "settings-action-btn", type: "button", "aria-label": "재생 기록 지우기" }, "지우기");
    // A second press within the 2 s restarts the wait, so the first press's timer does not cut it short.
    let clearReset = 0;
    clearBtn.addEventListener("click", () => {
      window.audioLog?.clear();
      clearBtn.textContent = "지움 ✓";
      announce("재생 기록을 지웠습니다");
      clearTimeout(clearReset);
      clearReset = window.setTimeout(() => { clearBtn.textContent = "지우기"; }, 2000);
    });
    clearRow.appendChild(clearBtn);

    const checkRow = isDevHost(location.hostname) ? makeDriveCheckRow() : null;
    // dev 주소에서만: 완독 직후의 시험 기록(ADR-110). 운영에서는 줄을 만들지 않고 dev-seed.js도 불러오지 않는다
    const seedRows = isDevHost(location.hostname) ? [...makeDevSeedRows(), makePushTestRow()] : [];

    const render = () => {
      hint.hidden = !input.checked;
      // A description pointed at by aria-describedby is read even while hidden: the switch that is off would still say
      // 「이제부터 기록을 남겨요」, so it points at the hint only while on.
      if (input.checked) input.setAttribute("aria-describedby", hint.id);
      else input.removeAttribute("aria-describedby");
      sendRow.hidden = !input.checked;
      clearRow.hidden = !input.checked;
      if (checkRow) checkRow.hidden = !input.checked;
      for (const r of seedRows) r.hidden = !input.checked;
    };
    input.checked = loadDebug();
    render();
    input.addEventListener("change", () => {
      saveDebug(input.checked);
      render();
    });
    input.addEventListener("debug-follow", render);
    // role="switch" toggles on Enter as well as Space (same as makeToggleRow).
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        input.checked = !input.checked;
        input.dispatchEvent(new Event("change", { bubbles: true }));
      }
    });

    return checkRow ? [row, infoRow, sendRow, clearRow, checkRow, ...seedRows] : [row, infoRow, sendRow, clearRow];
  }

  // ── 드라이브 확인 (dev 호스트만) ──
  // 드라이브 동기화 재설계의 「구현 전에 확인할 것」을 실제 계정으로 잰다(설계 docs/design/drive-sync-redesign.md, drive-check.js).
  // 「디버그 모드」를 켠 동안 「재생 기록」 아래에 「드라이브 확인 [시작]」이 보인다. 결과는 진단 정보의 맨 끝 절이 되어 「보내기」로 받는다.
  // 확인은 설정을 닫아도 이어진다. 데스크톱 팝오버와 모바일 설정 화면의 줄이 모두 같은 상태를 보인다.
  /** Every 「드라이브 확인」 row drawn shows the shared state: its button and the line under it. */
  function renderDriveCheck() {
    for (const node of document.querySelectorAll("[data-drive-check]")) {
      const btn = /** @type {HTMLButtonElement | null} */ (node.querySelector("button"));
      const cap = /** @type {HTMLElement | null} */ (node.querySelector(".drive-check-caption"));
      if (btn) {
        btn.disabled = driveCheck.running;
        btn.textContent = driveCheck.running ? "확인 중" : "시작";
        // The name carries the text shown (WCAG 2.5.3): a running check is not read as 「시작」.
        btn.setAttribute("aria-label", driveCheck.running ? "드라이브 확인 중" : "드라이브 확인 시작");
      }
      if (cap) {
        cap.textContent = driveCheck.running
          ? `${driveCheck.step}…`
          : driveCheck.report ? "마쳤어요. ‘보내기’를 누르면 결과가 함께 가요." : "";
        cap.hidden = cap.textContent === "";
      }
    }
  }

  // ── 시험 기록(dev 주소만, ADR-110, js/app/dev-seed.js) ──
  // 「완독 직후 상태로 만들기」와 「원래 기록으로 되돌리기」. 심은 동안 `bible-dev-seed`가 남고, 줄 아래에 「시험 기록」이라고 알린다.
  const DEV_SEED_KEY = "bible-dev-seed";
  const devSeed = { busy: false, note: "" };

  function devSeeded() {
    try { return localStorage.getItem(DEV_SEED_KEY) !== null; } catch { return false; }
  }

  function renderDevSeed() {
    const seeded = devSeeded();
    document.documentElement.toggleAttribute("data-dev-seed", seeded);
    for (const node of document.querySelectorAll("[data-dev-seed-row]")) {
      for (const btn of node.querySelectorAll("button")) /** @type {HTMLButtonElement} */ (btn).disabled = devSeed.busy;
      const cap = /** @type {HTMLElement | null} */ (node.querySelector(".dev-seed-caption"));
      if (!cap) continue;
      cap.textContent = devSeed.note || (seeded ? "지금은 시험 기록입니다. 계정을 연결하기 전에 되돌려 주세요." : "");
      cap.hidden = cap.textContent === "";
    }
  }

  /** @param {"plant" | "restore"} what */
  async function runDevSeed(what) {
    if (devSeed.busy) return;
    devSeed.busy = true;
    devSeed.note = "";
    renderDevSeed();
    try {
      const mod = await import("./dev-seed.js");
      const env = mod.seedEnv();
      if (what === "plant") {
        const refusal = await mod.plantSeed(env);
        devSeed.note = refusal ?? "완독 직후 상태로 만들었습니다. 프로필 메뉴의 ‘독서 여정’에서 확인해 주세요.";
      } else {
        const r = await mod.restoreSeed(env);
        devSeed.note = r === "restored" ? "원래 기록으로 되돌렸습니다." : r === "none" ? "되돌릴 기록이 없습니다." : r;
      }
    } catch {
      // 표시를 남긴 뒤 멈췄으면 기록이 반쯤 바뀌었고 연결과 동기화가 막혀 있다: 되돌리게 한다
      devSeed.note = what === "restore" ? "되돌리지 못했습니다. 다시 눌러 주세요."
        : devSeeded() ? "만들다가 멈췄습니다. ‘되돌리기’를 눌러 주세요." : "만들지 못했습니다. 인터넷 연결을 확인해 주세요.";
    } finally {
      devSeed.busy = false;
      renderDevSeed();
      announce(devSeed.note);
    }
  }

  /** @returns {HTMLElement[]} */
  function makeDevSeedRows() {
    /** @param {string} label @param {string} text @param {"plant" | "restore"} what */
    const make = (label, text, what) => {
      const row = el("div", { className: "settings-row dev-seed-row" });
      row.dataset.devSeedRow = "";
      row.appendChild(el("span", { className: "settings-label" }, label));
      const btn = el("button", { className: "settings-action-btn", type: "button", "aria-label": label }, text);
      btn.dataset.devSeed = what;
      btn.addEventListener("click", () => { void runDevSeed(what); });
      row.appendChild(btn);
      return row;
    };
    const plant = make("완독 직후 상태로 만들기", "만들기", "plant");
    const restore = make("원래 기록으로 되돌리기", "되돌리기", "restore");
    restore.appendChild(el("span", { className: "settings-toggle-caption dev-seed-caption", role: "status" }));
    queueMicrotask(renderDevSeed);
    return [plant, restore];
  }

  // ── 알림 시험(dev 주소만, js/app/push-test.js) ──
  // 전례독서 알림의 아이폰 시험(이슈 #1215, 설계 docs/design/prayer-reminders.md §14의 1단계). 확인이 끝나면 지운다. 「받기」가 이 기기를
  // 구독하고, 단추가 「복사」로 바뀌어 구독을 복사한다. 「끝내기」가 구독을 해지한다.
  /** @returns {HTMLElement} */
  function makePushTestRow() {
    const row = el("div", { className: "settings-row dev-seed-row" });
    row.dataset.pushTest = "";
    row.appendChild(el("span", { className: "settings-label" }, "알림 시험"));
    const btn = /** @type {HTMLButtonElement} */ (el("button", { className: "settings-action-btn", type: "button", "aria-label": "알림 시험 받기" }, "받기"));
    const end = /** @type {HTMLButtonElement} */ (el("button", { className: "settings-action-btn", type: "button", "aria-label": "알림 시험 끝내기" }, "끝내기"));
    const cap = el("span", { className: "settings-toggle-caption dev-seed-caption", role: "status", hidden: "" });
    const say = (/** @type {string} */ text) => { cap.textContent = text; cap.hidden = false; };
    let copy = "";
    btn.addEventListener("click", async () => {
      if (copy) {
        try { await navigator.clipboard.writeText(copy); say("복사했습니다. Claude와의 대화에 붙여 넣어 주세요."); }
        catch { say(copy); }   // 복사를 막은 브라우저: 글을 보여 손으로 고르게 한다
        return;
      }
      btn.disabled = true;
      try {
        // Asked before the import: WebKit takes the request only inside the press, and a load in between may outlive it
        const permission = "Notification" in window ? await Notification.requestPermission() : "denied";
        const r = await (await import("./push-test.js")).subscribeForTest(permission);
        if ("refusal" in r) { say(r.refusal); return; }
        copy = r.text;
        btn.textContent = "복사";
        btn.setAttribute("aria-label", "알림 시험의 구독 복사");
        say("구독했습니다. ‘복사’를 눌러 주세요.");
      } catch (e) {
        say(`구독하지 못했습니다. ${e instanceof Error ? e.message : ""}`);
      } finally {
        btn.disabled = false;
      }
    });
    end.addEventListener("click", async () => {
      try {
        const ended = await (await import("./push-test.js")).endPushTest();
        copy = "";
        btn.textContent = "받기";
        btn.setAttribute("aria-label", "알림 시험 받기");
        say(ended ? "시험을 끝냈습니다. 이 기기로 알림이 오지 않습니다." : "켜 둔 시험이 없습니다.");
      } catch { say("끝내지 못했습니다. 다시 눌러 주세요."); }
    });
    const buttons = el("span", { className: "push-test-buttons" });
    buttons.append(btn, end);
    row.append(buttons, cap);
    return row;
  }

  /** @returns {HTMLElement} */
  function makeDriveCheckRow() {
    const row = el("div", { className: "settings-row drive-check-row" });
    row.dataset.driveCheck = "";
    row.appendChild(el("span", { className: "settings-label" }, "드라이브 확인"));
    const btn = el("button", { className: "settings-action-btn", type: "button", "aria-label": "드라이브 확인 시작" }, "시작");
    btn.addEventListener("click", () => { void startDriveCheck(); });
    row.appendChild(btn);
    row.appendChild(el("span", { className: "settings-toggle-caption drive-check-caption", role: "status" }));
    // Drawn after the others are in the DOM: the next render reaches this row too.
    queueMicrotask(renderDriveCheck);
    return row;
  }

  async function startDriveCheck() {
    if (driveCheck.running) return;
    const token = window.driveSync?.getAccessToken?.() ?? null;
    if (!token) {
      window._showSyncSnackbar?.("백업 & 동기화를 먼저 연결해 주세요.");
      return;
    }
    driveCheck.running = true;
    driveCheck.dropped = false;
    driveCheck.step = "시작하는 중";
    renderDriveCheck();
    try {
      const mod = await import("./drive-check.js");
      // Android Chrome tells the kind of network (wifi, cellular) and its speed class; effectiveType alone says "4g" on
      // Wi-Fi too. iOS tells neither.
      /** @type {{ type?: string, effectiveType?: string } | undefined} */
      const connection = /** @type {any} */ (navigator).connection;
      const report = await mod.runDriveCheck({
        token,
        fetch: (url, init) => fetch(url, init),
        now: () => Date.now(),
        sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
        id: Math.random().toString(36).slice(2, 10),
        net: [connection?.type, connection?.effectiveType].filter(Boolean).join(" ") || undefined,
        // The read-log DB timing runs on a scratch DB through reading-log.js's own snapshot code (drive-check.js runDbCheck).
        db: window.readingLog?.hasIndexedDB()
          ? { readingLog: window.readingLog, idb: globalThis.bibleIdb, indexedDB, now: () => performance.now() }
          : undefined,
        progress: (step) => {
          driveCheck.step = step;
          renderDriveCheck();
        },
      });
      // Turned off meanwhile (here or in another tab): nothing is kept, as for the other logs. Followed through watchDebug
      // rather than read back from storage, which a full or private-mode storage may not have written.
      driveCheck.report = driveCheck.dropped ? "" : report;
      if (!driveCheck.dropped) window._showSyncSnackbar?.("드라이브 확인을 마쳤어요. ‘보내기’로 결과를 보내 주세요.");
    } catch {
      window._showSyncSnackbar?.("드라이브 확인을 하지 못했어요. 잠시 뒤에 다시 눌러 주세요.");
    } finally {
      driveCheck.running = false;
      renderDriveCheck();
    }
  }

  // ── 진단 정보 보내기 확인 (ADR-077 §4) ──
  // 「보내기」를 누를 때마다 띄운다. 보내는 것, 보내지 않는 것, 목적, 받는 곳, 보관을 알리고(index.html의 글) 동의를 받는다. 보낼 글은
  // 창을 열 때 만든다. 공유 창은 누른 직후에만 열 수 있어, 「동의하고 보내기」를 누른 뒤에 만들면 열리지 않을 수 있다.
  const $diagModal = _$("diag-modal");
  const $diagTitle = _$("diag-modal-title");
  const $diagPreviewBtn = /** @type {HTMLButtonElement} */ (_$("diag-modal-preview-btn"));
  const $diagPreview = /** @type {HTMLTextAreaElement} */ (_$("diag-modal-preview"));
  const $diagStatus = _$("diag-modal-status");
  /** @type {typeof import("./diagnostics.js") | null} */
  let diagModule = null;
  let diagText = "";
  let diagFile = "";
  let diagSending = false;

  /** @param {boolean} open */
  function setDiagPreview(open) {
    $diagPreviewBtn.setAttribute("aria-expanded", String(open));
    $diagPreviewBtn.textContent = open ? "보낼 내용 접기" : "보낼 내용 보기";
    $diagPreview.hidden = !open;
  }

  const diagOverlay = createOverlay({
    panel: $diagModal,
    scrim: _$("diag-scrim"),
    inertSelectors: `${SHEET_INERT_SELECTORS}, #bm-select-bar, #notice-stack`,
    // The title, as in the update dialog: a control focused first would draw its ring as the dialog opens. Escape goes
    // through app.js's coordinator (window.closeDiagnosticsDialog).
    initialFocus: () => $diagTitle,
    onClose: () => {
      // A share sheet that never answered (its promise left pending) must not keep 「동의하고 보내기」 dead the next time.
      diagSending = false;
      diagText = "";
      $diagPreview.value = "";
      $diagStatus.textContent = "";
      setDiagPreview(false);
    },
  });

  /**
   * Whether a service worker controlled this page from its start, which the startup times are read against: a first visit
   * goes on under the worker that takes it later (ADR-067 §4), and js/pre-fetch.js read the page's build only there.
   * Reading `navigator.serviceWorker` can throw (storage blocked, see app.js).
   */
  function swControlledAtStart() {
    try { return !!navigator.serviceWorker?.controller && !window.pageBuildPromise; } catch { return false; }
  }

  /** Build the report now, then open the dialog: over the settings popover (desktop), else once no window is open. */
  async function openDiagnosticsDialog() {
    try {
      diagModule ??= await import("./diagnostics.js");
    } catch {
      window._showSyncSnackbar?.("진단 정보를 준비하지 못했어요. 잠시 뒤에 다시 눌러 주세요.");
      return;
    }
    const now = new Date();
    /** @type {{ report?: () => string } | undefined} */
    const viewportDiag = /** @type {any} */ (window).viewportDiag;
    diagText = diagModule.buildReport({
      now,
      build: versionFooter(window.appVersion, window.appBuild, location.hostname).label,
      device: navigator.userAgent,
      standalone: matchMedia("(display-mode: standalone)").matches || /** @type {any} */ (navigator).standalone === true,
      play: window.audioLog?.report() ?? "",
      sync: window.syncDebugLog?.dump() ?? "",
      screen: [diagModule.startupTimes(performance, swControlledAtStart()), viewportDiag?.report?.() ?? ""].join("\n"),
      drive: driveCheck.report,
    });
    diagFile = diagModule.reportFileName(now);
    $diagPreview.value = diagText;
    $diagStatus.textContent = "";
    setDiagPreview(false);
    // Over the large layout's settings popover it opens at once and gives focus back to 「보내기」 (ADR-092 §3, #1131); any
    // other open window closes first.
    if (window.settingsPopoverOpen?.()) diagOverlay.open();
    else window.appOverlay.whenNoOverlayOpen(() => diagOverlay.open());
  }

  function closeDiagnosticsDialog() {
    if (!diagOverlay.isOpen) return false;
    diagOverlay.close();
    return true;
  }
  window.closeDiagnosticsDialog = closeDiagnosticsDialog;

  $diagPreviewBtn.addEventListener("click", () => setDiagPreview($diagPreviewBtn.getAttribute("aria-expanded") !== "true"));
  _$("diag-modal-close").addEventListener("click", closeDiagnosticsDialog);
  _$("diag-modal-cancel").addEventListener("click", closeDiagnosticsDialog);
  _$("diag-scrim").addEventListener("click", closeDiagnosticsDialog);
  _$("diag-modal-send").addEventListener("click", async () => {
    if (diagSending || !diagModule || !diagText) return;
    diagSending = true;
    /** @type {Awaited<ReturnType<typeof diagModule.sendReport>>} */
    let result;
    try {
      // Called straight from the press: nothing is awaited before the share sheet opens (diagnostics.js `sendReport`).
      result = await diagModule.sendReport(diagText, diagFile, { navigator, File: window.File });
    } catch {
      // A browser whose share check throws: the text is left to copy by hand, and the button works again.
      result = "manual";
    } finally {
      diagSending = false;
    }
    // Closed the share sheet: nothing was sent, the dialog stays for another try or 「취소」.
    if (result === "cancelled") return;
    if (result === "manual") {
      setDiagPreview(true);
      $diagStatus.textContent = "복사하지 못했어요. 글을 길게 눌러 복사해 주세요.";
      $diagPreview.select();
      return;
    }
    diagOverlay.close();
    // Sent or copied: 「디버그 모드」 turns off and the logs it kept are cleared (§2, §3). What was sent was built at open.
    saveDebug(false);
    // The dialog gave focus back to 「보내기」, whose row has just hidden: the switch that turned off takes it (the mobile
    // settings screen; the desktop popover closed before the dialog opened).
    /** @type {HTMLElement | null} */ (document.querySelector('.settings-view [data-setting="debug"]'))?.focus();
    window._showSyncSnackbar?.(result === "shared"
      ? "보내 주셔서 고마워요. 디버그 모드를 껐어요."
      : `복사했어요. ${HELP_ADDRESS}로 보내 주세요. 디버그 모드를 껐어요.`);
  });

  // ── 목록에서 고르는 설정: 세례명, 소속교회 (ADR-041 §5, §6, §7, §9) ──
  // 응답 없이 멈춘 요청(연결은 됐지만 답이 오지 않는 망)을 이 시간 뒤에 받지 못한 것으로 본다. 서비스 워커는 캐시에
  // 없으면 시간 제한 없이 네트워크로 요청한다.
  const LIST_TIMEOUT_MS = 10_000;

  /**
   * 데이터 표 하나를 받아 선택 상자의 항목으로 바꾸는 함수를 만든다. 받은 목록은 기억하고, 받지 못하면 다음에 설정을 열 때 다시 받는다.
   * 옛 표(업데이트 전에 받아 둔 사본이라 식별자가 없음)면 항목이 없어 `outdated`가 참인 오류로 끝난다.
   * @param {string} file  `/data/lectionary/` 아래의 파일 이름
   * @param {(table: any) => SelectOption[]} optionsOf
   * @returns {() => Promise<SelectOption[]>}
   */
  function listLoader(file, optionsOf) {
    /** @type {Promise<SelectOption[]> | null} */
    let pending = null;
    return () => {
      if (pending) return pending;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), LIST_TIMEOUT_MS);
      return (pending = fetch(`/data/lectionary/${file}`, { signal: ctrl.signal })
        .then((res) => {
          if (!res.ok) throw new Error(`${file}: ${res.status}`);
          return res.json();
        })
        .then((table) => {
          const options = optionsOf(table);
          if (!options.length) throw Object.assign(new Error(`${file}: no ids`), { outdated: true });
          return options;
        })
        .finally(() => clearTimeout(timer))
        .catch((e) => { pending = null; throw e; }));
    };
  }

  /** 교회 목록 — 본당 표의 교회를 교구별로 묶는다(ADR-041 §6, §9). */
  const loadParishOptions = listLoader("local-observances.json", (table) => parishGroups(table)
    .map((g) => ({ label: `${g.diocese}교구`, options: g.churches.map((c) => /** @type {[string, string]} */ ([c.id, c.name])) })));

  /**
   * 성인 목록 — 월별 축일 표의 `saints`, 데이터가 정한 이름순 그대로다(ADR-041 §5). 식별자와 호칭이 비지 않고 축일이 하나 이상인 성인만
   * 넣는다. 엔진의 색인(`buildCalendarIndex`의 `saintFeasts`)과 같은 기준이라, 고를 수 있는 성인은 모두 줄이 생길 수 있고, 줄이 생기는
   * 성인은 모두 고를 수 있다(PR #545 리뷰).
   */
  const loadSaintOptions = listLoader("sanctoral.json", (table) => (table && Array.isArray(table.saints) ? table.saints : [])
    .filter((/** @type {any} */ s) => s && typeof s.id === "string" && s.id && typeof s.title === "string" && s.title
      && Array.isArray(s.feasts) && s.feasts.some((/** @type {unknown} */ f) => typeof f === "string" && f !== ""))
    .map((/** @type {any} */ s) => /** @type {[string, string]} */ ([s.id, s.title])));

  /** @param {SelectOption[]} options @param {string} value */
  function hasOption(options, value) {
    return options.some((o) => (Array.isArray(o) ? o[0] === value : o.options.some(([v]) => v === value)));
  }

  /**
   * 목록에서 고르는 설정의 행과 그 ⓘ 설명 행을 섹션에 넣는다(ADR-041 §9). 목록을 받는 동안 선택 상자는 「불러오는 중」 하나뿐이고 고를 수
   * 없다. 받지 못하면 「목록 없음」으로 고를 수 없게 두고 설명 행 아래에 안내를 보인다. 저장한 값이 목록에 없으면 「목록에 없는 …」 항목을
   * 더해 그것을 고른 채 보인다. 「선택 안 함」을 고르면 저장한 값이 지워진다.
   * 전례독서 화면과 캘린더 목록은 이 값을 쓰지만, 여기서 다시 그리지 않는다. 닫힌 선택 상자에서 화살표 키를 누르면 칸마다 값이 바뀌므로,
   * 그때마다 화면을 다시 그리면 팝오버가 닫힌다(WCAG 3.2.2, PR #542 리뷰). 팝오버가 닫힐 때 다시 그린다(`initSettings`)
   * @param {HTMLElement} section
   * @param {{ label: string, info: string, load: () => Promise<SelectOption[]>, saved: () => string, save: (value: string) => void,
   *   missing: string, failed: string, outdated: string }} spec
   */
  function appendListRows(section, { label, info, load, saved, save, missing, failed, outdated }) {
    const infoBtn = makeInfoButton(`${label} 안내`);
    /** @type {HTMLOptionElement | null} */
    let missingOption = null;
    const { row, select } = makeSelectRow({
      labelText: label,
      value: "",
      options: [["", "불러오는 중"]],
      labelExtra: infoBtn,
      onChange: (value) => {
        save(value);
        const name = select.selectedOptions[0]?.textContent ?? "";
        // 목록에 없던 값을 바꿨으면 그 항목은 더 고를 일이 없다
        if (missingOption && !missingOption.selected) { missingOption.remove(); missingOption = null; }
        announce(value ? `${label} ${name}` : `${label} 선택 안 함`);
      },
    });
    select.disabled = true;
    const infoRow = makeInfoRow(infoBtn, info);
    section.appendChild(row);
    section.appendChild(infoRow);

    load().then((options) => {
      if (!select.isConnected) return;   // the surface was rebuilt or closed meanwhile
      const value = saved();
      const known = hasOption(options, value);
      fillSelect(select, [
        ["", "선택 안 함"],
        ...(value && !known ? [/** @type {[string, string]} */ ([value, missing])] : []),
        ...options,
      ], value);
      if (value && !known) missingOption = select.options[1];
      select.disabled = false;
    }, (/** @type {any} */ e) => {
      if (!select.isConnected) return;
      fillSelect(select, [["", "목록 없음"]], "");
      const note = el("p", { className: "settings-drive-note", id: `settings-note-${++_toggleIdSeq}` },
        e && e.outdated ? outdated : failed);
      select.setAttribute("aria-describedby", note.id);
      infoRow.after(note);
    });
  }

  /** 세례명(ADR-041 §5, §7). @param {HTMLElement} section */
  function appendSaintRows(section) {
    appendListRows(section, {
      label: "세례명",
      info: "세례명과 일치하는 성인 축일에 성인을 기념하는 전례독서를 보여줍니다. 성인 목록에 세례명이 없는 분들에게는 모든 성인의 날이 있습니다! ❤️",
      load: loadSaintOptions,
      saved: loadBaptismalSaint,
      save: saveBaptismalSaint,
      missing: "목록에 없는 성인",
      failed: "성인 목록을 불러오지 못했습니다. 인터넷 연결을 확인한 뒤 설정을 다시 열어 주세요.",
      outdated: "성인 목록을 아직 업데이트하지 못했습니다. 잠시 뒤 설정을 다시 열어 주세요.",
    });
  }

  /** 소속교회(ADR-041 §6, §7). @param {HTMLElement} section */
  function appendParishRows(section) {
    appendListRows(section, {
      label: "소속교회",
      info: "소속교회의 성당 축성일과 교구설립일에 그날의 전례독서와 본기도를 보여줍니다.",
      load: loadParishOptions,
      saved: loadParish,
      save: saveParish,
      missing: "목록에 없는 교회",
      failed: "교회 목록을 불러오지 못했습니다. 인터넷 연결을 확인한 뒤 설정을 다시 열어 주세요.",
      outdated: "교회 목록을 아직 업데이트하지 못했습니다. 잠시 뒤 설정을 다시 열어 주세요.",
    });
  }

  // route() announces the view it draws, so a toggle's result goes after it, or that replaces the result. If the user
  // has moved on by then, the new view's title stays.
  // `keepPlace`: the lectionary view puts the scroll back where it was unless that draw starts at the top
  // (lectionary.js `scrollAfterDraw`). route() paints its loading placeholder first, which drops the scroll to the top.
  /** @param {string} msg @param {boolean} [keepPlace] */
  async function redrawThenAnnounce(msg, keepPlace = false) {
    if (keepPlace) window.dispatchEvent(new Event("settings:before-redraw"));
    // The same address is drawn again: a window that does not block the screen it changes stays open over it, and so
    // does the large layout's settings popover (its `staysOnNavigate`, ADR-092 §3). Other blocking windows close.
    const drawing = window.redrawHere?.({ whenBlocked: "close", beforeEvent: false, pageView: true });
    const seq = window.routeSeq?.();
    await drawing;
    if (window.routeSeq?.() === seq) announce(msg);
  }

  /** @param {string} title @returns {HTMLElement} */
  function makeSection(title) {
    const section = el("section", { className: "settings-section" });
    section.appendChild(el("h2", { className: "settings-section-title" }, title));
    return section;
  }

  /**
   * Put a built section on the surface: its rows go into one card under the section's title (ADR-092 §5). The rows are
   * moved, not copied, so the handles kept on them (a row hidden by another switch) stay live.
   * @param {HTMLElement} target @param {HTMLElement} section
   */
  function appendSection(target, section) {
    const card = el("div", { className: "settings-card" });
    card.append(...[...section.children].slice(1));
    section.appendChild(card);
    target.appendChild(section);
  }

  // ── 모양의 줄: 글자 크기, 글꼴, 테마 ──
  // 설정의 「모양」과 장 화면의 글자 패널(type-panel.js)이 같은 줄을 같은 함수(`makeAppearanceRows`)로 만든다(ADR-101 §6, 사용자 결정
  // 2026-12-24, #1080). 누르면 줄을 다시 그리지 않고 그 자리에서 고친다(`updateFontSizeRow`, `updateThemeRow`). 포커스가 누른 단추에 남는다.

  /**
   * The 글자 크기 row: 「가-」, the size, 「가+」 (ADR-101 §6, 사용자 결정 2026-12-24, #1080). There is no reset: with five
   * steps the default is at most three presses away. The middle cell is not a button; it shows the root's px, which the
   * body text (`.chapter-text`, 1rem) is drawn at, as a bare number (no unit). A screen reader reads the size
   * once, in the group's name (「글자 크기 18」, `aria-labelledby` the name and the cell); the cell itself is hidden from
   * it, and a press announces the new size. A press changes the row in place (`updateFontSizeRow`), not by drawing the
   * surface again: focus stays on the button, so the group's name is not read again on top of the announcement.
   * @returns {HTMLElement}
   */
  function makeFontSizeRow() {
    const sizeRow = el("div", { className: "settings-row" });
    const labelId = `settings-size-${++_toggleIdSeq}`;
    const valueId = `settings-size-value-${_toggleIdSeq}`;
    sizeRow.appendChild(el("span", { className: "settings-label", id: labelId }, "글자 크기"));
    const btnMinus = /** @type {HTMLButtonElement} */ (el("button", { className: "toolbar-btn", "aria-label": "글자 작게" }, "가-"));
    const value = el("span", { className: "settings-size-value", id: valueId, "aria-hidden": "true" });
    const btnPlus = /** @type {HTMLButtonElement} */ (el("button", { className: "toolbar-btn", "aria-label": "글자 크게" }, "가+"));

    /** @param {HTMLButtonElement} btn @param {number} step */
    const press = (btn, step) => {
      const ns = FONT_SIZES[FONT_SIZES.indexOf(loadFontSize()) + step];
      if (ns === undefined) return;
      const hadFocus = btn === document.activeElement;
      saveFontSize(ns);
      applyFontSize(ns);
      updateFontSizeRow(sizeRow);
      // At the end of the range the pressed button is disabled, which drops focus to the page: the other one takes it
      if (btn.disabled && hadFocus) (btn === btnMinus ? btnPlus : btnMinus).focus();
      announce(`글자 크기 ${ns}`);
    };
    btnMinus.addEventListener("click", () => press(btnMinus, -1));
    btnPlus.addEventListener("click", () => press(btnPlus, 1));

    const sizeGroup = el("div", { className: "btn-group settings-size-group", role: "group", "aria-labelledby": `${labelId} ${valueId}` });
    sizeGroup.append(btnMinus, value, btnPlus);
    sizeRow.appendChild(sizeGroup);
    updateFontSizeRow(sizeRow);
    return sizeRow;
  }

  /**
   * Show the stored size in a 글자 크기 row (its number cell and which end is disabled). The row's own presses call it, and the
   * 글자 패널 when a size comes from another device while it is open (type-panel.js).
   * @param {Element} row
   */
  function updateFontSizeRow(row) {
    const size = loadFontSize();
    const idx = FONT_SIZES.indexOf(size);
    const value = row.querySelector(".settings-size-value");
    if (value) value.textContent = String(size);
    const [minus, plus] = /** @type {HTMLButtonElement[]} */ ([...row.querySelectorAll(".settings-size-group > button")]);
    if (minus) minus.disabled = idx <= 0;
    if (plus) plus.disabled = idx >= FONT_SIZES.length - 1;
  }

  /**
   * The 테마 row. A press marks the pressed button in place (`updateThemeRow`): drawing the surface again dropped a
   * keyboard user's focus to the page (the settings screen) or to the panel (the large layout's settings panel).
   * @returns {HTMLElement}
   */
  function makeThemeRow() {
    const themeRow = el("div", { className: "settings-row" });
    const labelId = `settings-theme-${++_toggleIdSeq}`;
    themeRow.appendChild(el("span", { className: "settings-label", id: labelId }, "테마"));
    const themeGroup = el("div", { className: "btn-group settings-theme-group", role: "group", "aria-labelledby": labelId });
    for (const [value, label] of [["light", "라이트"], ["system", "시스템"], ["dark", "다크"]]) {
      const tbtn = el("button", { className: "toolbar-btn", "data-theme-value": value }, label);
      tbtn.addEventListener("click", () => {
        saveTheme(value);
        applyTheme(value);
        updateThemeRow(themeRow);
        announce(label + " 테마");
      });
      themeGroup.appendChild(tbtn);
    }
    themeRow.appendChild(themeGroup);
    updateThemeRow(themeRow);
    return themeRow;
  }

  /**
   * Mark the stored theme's button in a 테마 row. Its own presses call it, and the 글자 패널 when a theme comes from another
   * device while it is open (type-panel.js).
   * @param {Element} row
   */
  function updateThemeRow(row) {
    const current = loadTheme();
    for (const b of row.querySelectorAll(".settings-theme-group > button")) {
      if (b instanceof HTMLElement) b.setAttribute("aria-pressed", String(b.dataset.themeValue === current));
    }
  }

  /**
   * The two font rows of 「모양」 (ADR-101 §6): 「화면 글꼴」 and 「본문 글꼴」, each a native select (the body font's in two
   * groups, 명조 and 고딕, after 시스템 글꼴) with the offline note under it when the chosen font has one. Picking one
   * changes it in place, no rebuild, so focus stays on the select.
   * @returns {HTMLElement[]}
   */
  function makeFontRows() {
    /** @type {HTMLElement[]} */
    const nodes = [];
    for (const [role, labelText] of /** @type {const} */ ([["ui", "화면 글꼴"], ["body", "본문 글꼴"]])) {
      const list = fontList(role);
      /** @param {"serif" | "sans"} g @returns {[string, string][]} */
      const of = (g) => list.filter((f) => f.group === g).map((f) => /** @type {[string, string]} */ ([f.id, f.name]));
      /** @type {SelectOption[]} */
      const options = [["system", "시스템 글꼴"]];
      if (role === "body") options.push({ label: "명조", options: of("serif") }, { label: "고딕", options: of("sans") });
      else options.push(...of("sans"));
      const note = el("p", { className: "settings-font-note", id: `settings-font-note-${++_toggleIdSeq}` });
      const showNote = () => {
        const text = offlineNoteFor(role, loadFontChoice(role));
        note.textContent = text ?? "";
        note.hidden = !text;
      };
      const { row, select } = makeSelectRow({
        labelText,
        value: loadFontChoice(role).id,
        options,
        onChange: (id) => {
          const font = window.fontCatalog.fontFor(role, id);
          chooseFont(role, font.id).then(showNote);
          showNote();
          announce(`${labelText} ${font.name}`);
        },
      });
      select.setAttribute("aria-describedby", note.id);
      select.dataset.fontRole = role;   // the 글자 패널 sets it again when a font changes while open (type-panel.js)
      showNote();
      nodes.push(row, note);
    }
    return nodes;
  }

  /**
   * The first four rows of 「모양」, in order: 글자 크기, 화면 글꼴, 본문 글꼴 (each font row with its offline note), 테마. The
   * settings card and the chapter screen's 글자 패널 both draw these, so neither can drift from the other (ADR-101 §6).
   * Every control changes in place, so a press never draws the surface again.
   * @returns {HTMLElement[]}
   */
  function makeAppearanceRows() {
    return [makeFontSizeRow(), ...makeFontRows(), makeThemeRow()];
  }

  // ── Settings section builder (shared) ──
  // Builds the settings sections (성서, 전례독서, 모양, 시스템), each a card under its title (ADR-092 §5), into a target
  // container. Reused by BOTH the desktop
  // popover (initSettings → rebuild) and the mobile full-screen view
  // (renderSettingsView), so section construction stays identical (ADR-029 / P2).
  //
  // The container is cleared first. `rerender` is called for in-place re-renders
  // (font size / theme / color changes rebuild the whole surface so disabled
  // states and pressed indicators update). `dismiss` is called by action buttons
  // (install guide / drive connect-disconnect) just before they open a modal or
  // start an OAuth flow, so the host surface (popover) can close itself — for
  // the full-screen view it is a no-op.
  /**
   * @param {HTMLElement} target
   * @param {{ rerender: () => void, dismiss: () => void }} cbs
   */
  function buildSettingsSections(target, { rerender, dismiss }) {
    clearNode(target);

    // ── Section: 성서 ──
    // Boolean settings rendered as OS-native toggle switches (see makeToggleRow).
    // Toggling updates state in place — no rebuild — so focus stays on the switch.
    const bibleSection = makeSection("성서");

    // Deuterocanon placement: ON = mixed into the OT (vulgate order), OFF = separate section (canonical). The name says
    // what on means, so the row has no caption (사용자 결정 2026-12-23, #1048).
    const orderRow = makeToggleRow({
      labelText: "외경을 구약에 포함",
      checked: loadBookOrder() === "vulgate",
      onToggle: (on) => {
        saveBookOrder(on ? "vulgate" : "canonical");
        const { view } = parsePath();
        const result = on ? "구약에 외경 포함" : "외경 분리";
        if (view === "chapter" || view === "prologue") announce(result);
        else redrawThenAnnounce(result);
      },
    });

    // Cite/note visibility (ADR-022): ON = show inline citations & notes.
    const citeRow = makeToggleRow({
      labelText: "인용·주석 표시",
      checked: loadCiteShow(),
      onToggle: (on) => {
        saveCiteShow(on);
        // 장 화면과 전례독서 모두 applyCiteShow가 표시를 바꾸므로 다시 그리지 않는다. 데스크톱 설정 팝오버도 열린 채 남는다.
        applyCiteShow(on);
        announce(on ? "인용 본문·주석 표시" : "인용 본문·주석 숨김");
      },
    });

    // Audiobook visibility — when off, audio bar is hidden and the FAB
    // falls back to its lower default position (CSS sibling rule keys off
    // #audio-bar[hidden]).
    const audioRow = makeToggleRow({
      labelText: "오디오북",
      checked: loadAudioShow(),
      onToggle: (on) => {
        saveAudioShow(on);
        continuousRow.hidden = !on;
        if (typeof window.applyAudioShow === "function") window.applyAudioShow(on);
        announce(on ? "오디오북 켜기" : "오디오북 끄기");
      },
    });

    // 오디오북이 꺼져 있으면 오디오 막대가 없으므로 이 줄도 숨긴다. 「오디오북」 스위치가 hidden을 바꾼다
    const continuousRow = makeToggleRow({
      labelText: "연속 재생",
      checked: loadAudioContinuous(),
      onToggle: (on) => {
        saveAudioContinuous(on);
        announce(on ? "연속 재생 켜기" : "연속 재생 끄기");
      },
    });
    continuousRow.hidden = !loadAudioShow();

    bibleSection.appendChild(orderRow);
    bibleSection.appendChild(citeRow);
    bibleSection.appendChild(audioRow);
    bibleSection.appendChild(continuousRow);
    appendSection(target, bibleSection);

    // ── Section: 전례독서 ──
    const lectionarySection = makeSection("전례독서");
    lectionarySection.appendChild(makeToggleRow({
      labelText: "대체 독서 표시",
      checked: loadLectionaryAltShow(),
      onToggle: (on) => {
        saveLectionaryAltShow(on);
        const result = on ? "대체 독서 표시" : "대체 독서 숨김";
        // The desktop popover opens over the lectionary or the calendar's list, whose lines must follow. The
        // popover stays open over the redraw (its `staysOnNavigate`, ADR-092 §3), as over the 외경 toggle's book list.
        const here = parsePath();
        if (here.view === "lectionary" || (here.view === "calendar" && here.mode === "list")) redrawThenAnnounce(result);
        else announce(result);
      },
    }));
    // 감사성찬례 탭과 아침기도, 저녁기도 탭을 여는 형식(ADR-086 §1, ADR-059 §1). 2026-12-16에 「감사성찬례」, 「성무일과」 두 세그먼트를 스위치
    // 하나로 합쳤고 처음 값은 켬이다(사용자 결정). 데스크톱 팝오버가 전례독서 화면 위에 열렸으면 그 화면의 탭 링크와 설정을 따라 연 탭이 바뀌므로
    // 다시 그린다(대체 독서 표시와 같다). 줄 아래 안내 글은 두지 않는다(사용자 결정 2026-12-23, ADR-093 §6). 주일과 성탄대축일은 설정과 상관없이
    // 예식문이라 「본기도와 독서만」이 맞지 않았다
    lectionarySection.appendChild(makeToggleRow({
      labelText: "전례/예식문 보기",
      checked: loadOfficeBody() === "rite",
      onToggle: (on) => {
        saveOfficeBody(on ? "rite" : "readings");
        showRiteRows(on);
        const result = on ? "전례/예식문 보기 켜기" : "전례/예식문 보기 끄기";
        if (parsePath().view === "lectionary") redrawThenAnnounce(result, true);
        else announce(result);
      },
    }));
    // 예식문의 독서 후 송가(ADR-059 §1, §3, 사용자 결정 2026-11-30). 켜면 송가 배정표의 요일별 송가다. 줄은 「전례/예식문 보기」가 켜졌을 때만 보인다
    // (아래 `showRiteRows`). 설정을 따라 연 탭과 탭 링크가 바뀌므로 「전례/예식문 보기」 줄과 같이 다시 그린다. 독서만이면 바뀌는 것이 없어 다시 그리지
    // 않는다(다시 그리면 큰 화면의 설정 팝오버가 닫힌다). 줄은 독서만일 때 숨지만, 동기화로 받은 형식이 설정 줄을 다시 그리기 전에 바뀔 수 있어 이 확인을 남긴다
    const canticlesRow = makeToggleRow({
      labelText: CANTICLES_LABEL,
      checked: loadOfficeCanticles() === "weekly",
      onToggle: (on) => {
        saveOfficeCanticles(on ? "weekly" : "printed");
        const result = on ? `${CANTICLES_LABEL} 켜기` : `${CANTICLES_LABEL} 끄기`;
        if (parsePath().view === "lectionary" && loadOfficeBody() === "rite") redrawThenAnnounce(result, true);
        else announce(result);
      },
    });
    lectionarySection.appendChild(canticlesRow);
    // 해 질 때 저녁기도(ADR-074 §3). 기도를 여는 시각을 바꾸는 설정이라 전례독서 섹션에 둔다
    const sunsetRows = makeSunsetRows();
    for (const r of sunsetRows) lectionarySection.appendChild(r);
    // 「요일과 절기에 맞춘 송가」와 「해 질 때 저녁기도」는 「전례/예식문 보기」가 켜졌을 때만 보인다(ADR-059 §1, ADR-074 §3, 사용자 결정 2026-12-11).
    // 숨겨도 저장된 값은 그대로다. 해 질 때 저녁기도는 숨긴 동안에도 독서만의 저녁기도와 저녁 전례를 여는 시각에 쓴다(ADR-074 §1, §5).
    // 「읽던 페이지에서 시작」을 숨기는 방식과 같다(ADR-041 §3)
    /** @param {boolean} shown */
    function showRiteRows(shown) {
      canticlesRow.hidden = !shown;
      const [sunsetRow] = sunsetRows;
      sunsetRow.hidden = !shown;
      // The ⓘ description below the row follows its button's aria-expanded (makeInfoRow), so close it through the button.
      if (!shown) sunsetRow.querySelector(".settings-drive-info-btn")?.setAttribute("aria-expanded", "false");
    }
    showRiteRows(loadOfficeBody() === "rite");
    appendParishRows(lectionarySection);
    appendSaintRows(lectionarySection);
    appendSection(target, lectionarySection);

    // ── Section: 모양 ──
    const appearanceSection = makeSection("모양");

    // 글자 크기, 화면 글꼴, 본문 글꼴, 테마. 글자 패널(type-panel.js)도 이 네 줄을 그대로 쓴다(ADR-101 §6)
    for (const node of makeAppearanceRows()) appearanceSection.appendChild(node);

    // 「절기에 맞춰 바탕색 적용」(ADR-088 §3). 끄면 화면의 바탕이 종이 색이다
    appearanceSection.appendChild(makeToggleRow({
      labelText: SEASON_BG_LABEL,
      checked: loadSeasonBg(),
      onToggle: (on) => {
        saveSeasonBg(on);
        applySeasonBg(on);
        announce(on ? `${SEASON_BG_LABEL} 켜기` : `${SEASON_BG_LABEL} 끄기`);
      },
    }));
    // 화면 꺼짐 방지(ADR-065 §1): 「절기에 맞춰 바탕색 적용」 다음, 섹션의 마지막 행. 화면 켜 두기 기능이 없는 브라우저에서는 두지 않는다(§4).
    if (keepAwake.supported) for (const node of makeKeepAwakeRows()) appearanceSection.appendChild(node);
    appendSection(target, appearanceSection);

    // ── Section: 시스템 (key shortcuts, offline save, drive sync, update, cache) ──
    const showCache = "caches" in window;
    const showOffline = showCache && !!window.offlineSave;
    const showDrive = !!window.driveSync;
    const showUpdateCheck = "serviceWorker" in navigator;
    // 「디버그 모드」(ADR-077 §1) is on every browser, so the section always shows.
    {
      const systemSection = makeSection("시스템");

      // 섹션의 맨 위(ADR-092 §5). 「앱 설치」는 프로필 메뉴에 있다(ADR-092 §2). 모든 기기에 둔다(ADR-091 §8). 기기마다 따로라 동기화하지 않는다(사용자 결정 2026-12-23).
      for (const node of makeKeyShortcutsRows()) systemSection.appendChild(node);

      // 「백업 & 동기화」 위, 「키보드 단축키」 아래(ADR-045 §2).
      if (showOffline) {
        for (const node of makeOfflineRows(dismiss)) systemSection.appendChild(node);
      }

      if (showDrive) {
        const driveRow = el("div", { className: "settings-row" });
        const driveLabelSpan = el("span", { className: "settings-label" });
        driveLabelSpan.appendChild(document.createTextNode("백업 & 동기화"));
        const driveAuthed = window.driveSync.isAuthenticated();

        // i icon — visible regardless of auth state so users can read the
        // description before connecting.
        const infoBtn = makeInfoButton("백업 및 동기화 안내");
        driveLabelSpan.appendChild(infoBtn);
        driveRow.appendChild(driveLabelSpan);

        // Action button — 로그아웃 when connected (ADR-094 §5: the same dialog as the profile editor's), 연결 when not.
        if (driveAuthed) {
          // 동기화를 멈추는 동작이라 프로필 편집의 「로그아웃」과 같은 붉은 단추다(#1072).
          const disconnectBtn = el("button", { className: "settings-action-btn settings-action-btn--danger" }, "로그아웃");
          disconnectBtn.addEventListener("click", () => { dismiss(); openDriveDisconnectModal(); });
          driveRow.appendChild(disconnectBtn);
        } else {
          const connectBtn = el("button", { className: "settings-action-btn", "aria-label": "Google Drive 연결" }, "연결");
          connectBtn.addEventListener("click", () => { dismiss(); window.driveSync.signIn(); });
          driveRow.appendChild(connectBtn);
        }
        systemSection.appendChild(driveRow);
        // An unfinished 「파일도 삭제」 (failed, or the page closed mid-way) — stays until a delete succeeds,
        // the user reconnects or keeps the file (the snackbar at the time was gone in seconds).
        if (!driveAuthed && window.driveSync.isDeletePending()) {
          systemSection.appendChild(el("p", { className: "settings-drive-note" },
            "Drive에 동기화 파일이 남아 있을 수 있습니다. 지우려면 다시 연결한 뒤 ‘로그아웃’에서 ‘파일도 삭제’를 눌러 주세요."));
        }

        // Info row — description always present; the account line only when authenticated. Same part as 소속교회
        // (makeInfoRow): closing returns focus to the ⓘ button, so the destructive 초기화 button below doesn't grab focus
        // by DOM order when the close button hides itself. The sync log is sent from 「디버그 모드」 now (ADR-077 §2).
        const infoRow = makeInfoRow(infoBtn, "북마크·설정·읽기 기록을 Google Drive에 백업하고 여러 기기에서 동기화합니다. 실시간 동기화가 아니어서 다른 기기의 변경이 바로 보이지 않을 수 있습니다.", {
          head: driveAuthed ? el("div", { className: "settings-drive-info-email" }, `계정: ${window.driveSync.getUserEmail() ?? "연결됨"}`) : null,
        });
        systemSection.appendChild(infoRow);

        const statusLine = driveStatusLine(window.driveSync);
        if (statusLine) {
          systemSection.appendChild(el("p", { style: "font-size:0.78rem;color:var(--accent);padding:0 0.25rem 0.25rem;margin:0;" }, statusLine));
        }
      }

      // 「백업 & 동기화」와 「캐시」 사이(ADR-067 §3). 서비스 워커를 쓸 수 없는 브라우저에서는 두지 않는다.
      if (showUpdateCheck) {
        for (const node of makeAutoUpdateRows()) systemSection.appendChild(node);
      }

      if (showCache) {
        const cacheRow = el("div", { className: "settings-row" });
        cacheRow.appendChild(el("span", { className: "settings-label" }, "캐시"));
        // 되돌리기 어려운 동작의 단추(#1072, ADR-095 §3): 붉은 테두리와 글자, 경고 아이콘은 없다.
        const clearBtn = el("button", { className: "settings-action-btn settings-action-btn--danger", "aria-label": "캐시 초기화" }, "초기화");
        clearBtn.addEventListener("click", () => clearAllCaches());
        cacheRow.appendChild(clearBtn);
        systemSection.appendChild(cacheRow);
      }

      // 「캐시」 아래, 섹션의 맨 끝(ADR-077 §1).
      for (const node of makeDebugRows(dismiss)) systemSection.appendChild(node);

      appendSection(target, systemSection);
    }

    // 저작권과 버전 줄은 프로필 메뉴의 맨 아래로 옮겼다(ADR-092 §4).
  }

  // ── Mobile full-screen settings view (ADR-029 / P2) ──
  // Renders the same settings sections into #app for the mobile tab bar. Reuses
  // buildSettingsSections so desktop popover and this view stay identical. The
  // desktop popover is unaffected (it has its own host + open/close lifecycle).
  function renderSettingsView() {
    const $app = _$("app");
    const $title = _$("page-title");
    // Tag the document with the OS look so toggle styling can branch in CSS,
    // matching initSettings (which only runs once at boot).
    const os = detectOS();
    document.documentElement.classList.remove("os-ios", "os-android", "os-desktop");
    document.documentElement.classList.add(`os-${os}`);

    window.setTitle("설정");
    // 들어온 화면으로 돌아가는 ‹ 단추(ADR-092 §3, #1053). 프로필 메뉴에서 들어왔으면 메뉴가 열린 홈, 전례독서 ⓘ의 링크로 들어왔으면
    // 그 전례독서이고, 주소로 바로 열었으면 메뉴가 열린 홈이다(profile-menu.js `makeBackButton`)
    $title.appendChild(makeBackButton("/settings"));
    window.hideAudioBar();
    clearNode($app);

    const panel = el("div", { className: "settings-view", role: "region", "aria-label": "설정", tabindex: "-1" });
    $app.appendChild(panel);
    const rerender = () => buildSettingsSections(panel, { rerender, dismiss: () => {} });
    rerender();
    _viewRerender = () => {
      if (!panel.isConnected) { _viewRerender = null; return; }
      // Same as the popover's rebuild: focus on a removed control would fall to body — keep it in the view.
      const hadFocus = panel.contains(document.activeElement);
      rerender();
      if (hadFocus) panel.focus({ focusVisible: false });
    };
  }

  // The mobile settings view's re-render while it is on screen (renderSettingsView sets it) — auth changes
  // (sign-out · 「파일도 삭제」) and settings merged from another device redraw it like the popover; it used to keep showing 「해제」.
  /** @type {(() => void) | null} */
  let _viewRerender = null;

  // ── Settings popover ──
  function initSettings() {
    clearNode($settingsAnchor);
    // After the stylesheet: an offline start checks the kept font files, an online one downloads every weight (ADR-101 §4)
    initFonts();

    // Tag the document with the OS look so toggle styling can branch in CSS.
    const os = detectOS();
    document.documentElement.classList.remove("os-ios", "os-android", "os-desktop");
    document.documentElement.classList.add(`os-${os}`);

    // The top bar's right end holds the profile button (ADR-092 §1). On the large layout its menu's 「설정」 turns into this
    // popover in the menu's place, under the button (§3, user decision 2026-12-24, #1131): the settings take no column of
    // the screen, and its ‹ goes back to the menu. On the small layout the bar's anchor is hidden and the home's own
    // profile button opens the same menu, whose 「설정」 is the settings screen.
    initProfileMenu();
    const btn = makeProfileButton();
    // The head is 「‹ 설정 … 닫기」: a popover with a title keeps 「닫기」 at its end (user decision 2026-12-24, ADR-105 §2). A
    // reader on a touch screen reader has no Escape key, and a popover opened from the lectionary's ⓘ link has no ‹.
    const { panel: popover, head, body } = buildSidePanel({ className: "settings-popover", title: "설정", id: "settings-panel", onClose: () => closeSettings() });
    // A popover, not a right panel: no `.side-panel` rules apply to it (its own are under `#settings-panel` in style.css)
    popover.classList.remove("side-panel");
    // A dialog that keeps focus in it, like the profile menu it takes the place of
    popover.setAttribute("aria-modal", "true");
    const back = el("button", { type: "button", className: "settings-popover-back", "aria-label": "프로필 메뉴로 돌아가기" },
      headerIcon(HEADER_ICON_PATHS.back));
    back.addEventListener("click", () => {
      // Closed first, so the menu takes the profile button as where its own focus returns
      settingsOverlay.close();
      reopenProfileMenu(btn, "/settings");
    });
    head.prepend(back);
    popover.addEventListener("click", (e) => e.stopPropagation());

    // Thin wrapper around the shared section builder (buildSettingsSections).
    // Re-render keeps the scroll and the focused control (`rebuild`); the windows the rows open open over the popover.
    // The windows the rows open (the install guide, the logout, the offline confirm, the diagnostics) open over the
    // popover and give focus back to their row (#1131): nothing to dismiss first. Only 「Google 계정 연결」 leaves the page.
    const dismiss = () => {};
    function rebuild() {
      // A sync may redraw the rows while focus is in the popover: focus on a removed control would fall to <body>. The
      // control drawn again in its place takes it (the same name, else the same place among the controls).
      const active = /** @type {HTMLElement | null} */ (document.activeElement);
      const hadFocus = !!active && popover.contains(active);
      const inBody = hadFocus && body.contains(active);
      const controls = () => /** @type {HTMLElement[]} */ ([...body.querySelectorAll("button, a[href], input, select")]);
      const spot = inBody && active ? { label: active.getAttribute("aria-label") ?? active.id, index: controls().indexOf(active) } : null;
      const scroll = body.scrollTop;
      buildSettingsSections(body, { rerender: rebuild, dismiss });
      body.scrollTop = scroll;
      if (popover.hidden || !hadFocus || popover.contains(document.activeElement)) return;
      const now = controls();
      const again = spot ? (now.find((c) => spot.label && (c.getAttribute("aria-label") ?? c.id) === spot.label) ?? now[spot.index]) : null;
      // Else the popover itself: programmatic focus on a tabindex="-1" container draws no :focus-visible ring
      (again ?? popover).focus({ preventScroll: true });
    }

    /** Hang the popover under the profile button, its right edge on the button's, as the profile menu does. */
    const positionPopover = () => hangUnderProfileButton(popover, btn);

    /** The window changed: hang it again, or, become the small layout, give way to the settings screen. */
    function onResize() {
      if (!settingsOverlay.isOpen) return;
      if (!window.appHelpers.isLargeLayout() || btn.getClientRects().length === 0) {
        settingsOverlay.close();
        window.navigate?.("/settings");
        return;
      }
      positionPopover();
    }

    // A press outside closes it (profile-menu.js `outsidePressCloser`): not one that began inside it or on a dialog shown over
    // it (the 「해 질 때 저녁기도」 notice, ADR-074 §3). Focus the press moved elsewhere (the search field) stays there.
    const outside = outsidePressCloser(popover, () => settingsOverlay.close({ fromOutside: true }));

    // Overlay lifecycle (hidden toggle, focus trap, focus restore) is owned by the shared controller (ADR-032). A dialog,
    // like the menu it replaces: Tab stays in it and the screen behind cannot be reached until it closes, but nothing
    // dims (no scrim, no inert), so a setting just changed shows behind it at once. closeOnEsc stays off: app.js's
    // central Escape coordinator routes Escape here via window.closeSettings and closes the whole popover (PM default,
    // #1131). Focus goes back to the profile button, or to the lectionary's link that opened it (`returnTo`).
    /** The address the popover was opened at. @type {string | null} */
    let openedAt = null;
    const settingsOverlay = createOverlay({
      panel: popover,
      // open() names where focus goes back (openSettings `returnTo`); this is the fallback.
      returnFocus: btn,
      // The lectionary's ⓘ link it was opened from is drawn again under it by a setting that redraws the screen: focus goes
      // to the profile button rather than falling to <body>.
      returnFocusFallback: () => btn,
      // A setting that changes what the screen shows draws the same address again (`redrawThenAnnounce`, a merged sync,
      // the home's new day): the popover stays over it, the setting just changed in view. A route to another address (the
      // browser's back) closes it.
      staysOnNavigate: () => openedAt === location.pathname + location.search,
      onOpen: () => {
        openedAt = location.pathname + location.search;
        window.addEventListener("resize", onResize);
        outside.attach();
      },
      // 팝오버에서 바꾼 소속교회가 뒤에 열린 화면(전례독서, 캘린더 목록)의 내용을 바꾸면 닫은 뒤 다시 그린다. 포커스가 프로필 단추로
      // 돌아온 다음에 그리도록 한 차례 미루고, 닫으면서 다른 창(동기화 해제 확인)을 열었으면 그 창이 닫힌 뒤에 그린다.
      // 다시 그리는 route()가 열린 창을 모두 닫기 때문이다(ADR-041 §6, PR #542 리뷰)
      onClose: () => {
        openedAt = null;
        window.removeEventListener("resize", onResize);
        outside.detach();
        setTimeout(() => window.appOverlay.whenNoOverlayOpen(() => window.redrawIfSyncedSettingsChanged?.()), 0);
      },
    });

    // A size chosen in it changes the top bar's height (rem): hang it under the button again
    window.addEventListener("font-size:change", () => { if (settingsOverlay.isOpen) positionPopover(); });

    function closeSettings() { settingsOverlay.close(); }
    // Exposed so route() + app.js's Escape coordinator can dismiss it (ADR-029/032).
    window.closeSettings = closeSettings;
    window.settingsPopoverOpen = () => settingsOverlay.isOpen;
    // The top layer: open with no dialog over it (the notice the bookmark modules close on Escape)
    window.settingsPopoverOnTop = () => settingsOverlay.isOpen && !dialogOver(popover);

    // Open the popover below the profile button: the menu's 「설정」, `/settings` on the large layout, and the lectionary's
    // ⓘ link call this (ADR-092 §3). Keyboard users land on the first control; otherwise the popover itself takes focus,
    // so no stray :focus-visible ring shows on the first button (iOS Safari).
    // `returnTo`: where focus goes back on closing — the profile button for the menu's 「설정」, the link itself for the
    // lectionary's link (ADR-092 §3).
    // It opens alone among the popovers that hang from the bars (#1131): the 글자 popover closes as any blocking open closes
    // it (overlay.js `overOthers`); the chapter picker, the date picker and the bookmark popover are closed here.
    /** @param {boolean} [focusFirst] @param {HTMLElement | null} [returnTo] */
    function openSettings(focusFirst = false, returnTo = null) {
      if (settingsOverlay.isOpen) return;
      // ‹ goes back to the menu the popover was opened from. Opened elsewhere (the lectionary's ⓘ link, the address) it
      // has no menu to go back to, as the phone's settings screen opened from that link goes back to the link (§3).
      back.hidden = !!returnTo && returnTo !== btn;
      window.closeProfileEdit?.();
      window.closeChapterPopover?.();
      window.closeCalendarPicker?.();
      if (document.getElementById("bookmark-drawer")?.dataset.sideMode === "popover") window.closeBookmarkDrawer?.();
      rebuild();
      positionPopover();
      body.scrollTop = 0;
      settingsOverlay.open(returnTo ?? btn);
      const first = focusFirst ? /** @type {HTMLElement | null} */ (body.querySelector("button, a[href], input, select")) : null;
      (first ?? popover).focus({ preventScroll: true });
    }
    window.openSettings = openSettings;

    // 검색 방법 패널의 「키보드 단축키 목록」 줄(#1122): 설정을 열어 「키보드 단축키」의 ⓘ 목록을 펼치고 그 ⓘ 단추에
    // 포커스를 둔다. 큰 화면은 이 패널이고 닫으면 포커스가 `returnTo`로 돌아간다. 이미 열려 있었으면 다시 그리기만 해 처음 연 곳으로
    // 돌아간다. 휴대폰은 설정 화면이고 그 ‹ 단추가 검색 화면으로 돌아간다(ADR-092 §3)
    /** @param {HTMLElement | null} [returnTo] */
    window.openKeyShortcutList = (returnTo = null) => {
      _keyListOpenNext = Date.now();
      if (!window.appHelpers.isLargeLayout()) {
        if (window.enterScreen) window.enterScreen("/settings", false); else window.navigate?.("/settings");
        return;
      }
      if (settingsOverlay.isOpen) rebuild();
      else openSettings(false, returnTo);
    };

    // Allow the sync layer to trigger a UI refresh when auth state changes or a merge brings other settings.
    window.rebuildDriveSyncSection = () => {
      if (!popover.hidden) rebuild();
      _viewRerender?.();
      // The profile button, the menu, the home's greeting and the profile editor (ADR-094): the sign-in state may have
      // changed what they show.
      if (window.appProfile) window.appProfile.refresh(); else refreshProfile();
    };

    document.body.appendChild(popover);
    $settingsAnchor.appendChild(btn);
  }

  // Per-name global for the mobile full-screen settings view (ADR-029 / P2), so views.js can call it as a bare
  // global from route().
  window.renderSettingsView = renderSettingsView;

  return {
    initSettings,
    renderSettingsView,
    applyFontSize,
    applyTheme,
    applySeasonBg,
    applyCiteShow,
    applyKeepAwake,
    applyKeyShortcuts,
    dismissLaunchScreen,
    updateThemeMetaColor,
    loadParishOptions,
    fillSelect,
    makeAppearanceRows,
    updateFontSizeRow,
    updateThemeRow,
    detectOS,
  };
})();

// ESM module marker (ADR-019). No runtime effect; signals TypeScript that
// this file is module-scoped, isolating function/typedef names.
export {};
