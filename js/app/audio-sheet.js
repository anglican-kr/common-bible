// @ts-check
"use strict";

// Player sheet (ADR-073 §5, 설계 continuous-audio §4) and the large layout's player (ADR-100). On the small layout the audio
// bar's open button shows it as a bottom sheet. On the large layout the same panel is the player itself, shown and hidden
// by the title row's headphone button (audio-player.js): a one-line bar floating over the screen (`data-place="float"`, the
// tablet and the PC), or on the PC a panel docked where the bookmark panel stands (`data-place="dock"`, ADR-100 §6). It
// never blocks the page behind it (no scrim, no focus trap), and it stays open while the audio engine moves the screen to
// the next chapter (`followsAudio`, ADR-073 §3); on the large layout it also stays over every chapter the user goes to
// (`staysOnNavigate`). It holds the playback position, the chapter steps, the speed and the timer (ADR-073 §4).
//
// The markup is static in index.html; the body is built here on the first open. While open, the sheet listens to the
// player (audio-engine.js `element()`) under its own AbortController and lets go on close.
//
// The time format and the bar's open-button name (PLAYER_LABELS) live here, so the bar (audio-player.js) imports them
// from this module and this module imports nothing from the bar.

import { element, spot, chapterName, seek, setRate, savePosition, go, toggle, setSleepTimer, sleepTimerLeftSec } from "./audio-engine.js";
import { timerChoices, timerChoiceLabel, timerClock, timerSpeech, timerSetSpeech } from "./audio-timer.js";

const { el, icon, ICON_PATHS, headerIcon, HEADER_ICON_PATHS, isDevHost, isLargeLayout, isTouchInput, LARGE_LAYOUT_QUERY, TOUCH_INPUT_QUERY,
  TWO_COLUMN_QUERY } = window.appHelpers;
const { loadAudioPlayerPrefs, saveAudioPlayerPrefs } = window.appStorage;

// ── BEGIN PLAYER_LABELS ── (tests/unit/audio-sheet.test.js가 이 블록을 잘라 내어 검증한다)
// 바와 시트의 시간 표시, 스크린 리더가 읽는 바의 플레이어 열기 단추의 이름(설계 continuous-audio §4). 바(audio-player.js)가 가져다 쓴다.

/** 「3:50」 @param {number} sec @returns {string} */
function formatTime(sec) {
  if (!isFinite(sec)) return "0:00";
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

/** 「1분 23초」, under a minute 「23초」, a whole minute 「2분」; 0 or not a number 「0초」. @param {number} sec @returns {string} */
function elapsedSpeech(sec) {
  const total = isFinite(sec) && sec > 0 ? Math.floor(sec) : 0;
  const m = Math.floor(total / 60);
  const s = total % 60;
  if (m === 0) return `${s}초`;
  return s === 0 ? `${m}분` : `${m}분 ${s}초`;
}

/**
 * The open button's name: 「플레이어 열기, 창세기 2장, 1분 23초 지남」, without the chapter part when the name is unknown,
 * and 「, 타이머 28분 남음」 at the end while a timer is on.
 * @param {string | null} name @param {number} sec
 * @param {string | null} [timerLeft]  the timer's minutes left as the bar shows them (「28분」), null while it is off
 * @returns {string}
 */
function openLabel(name, sec, timerLeft = null) {
  const label = name ? `플레이어 열기, ${name}, ${elapsedSpeech(sec)} 지남` : `플레이어 열기, ${elapsedSpeech(sec)} 지남`;
  return timerLeft ? `${label}, 타이머 ${timerLeft} 남음` : label;
}
// ── END PLAYER_LABELS ──

/**
 * The glyph of a play button, the bar's and the player's: Phosphor's play and pause both inside, one shown by the box's class
 * (style.css `.audio-icon-play`, `.audio-icon-pause`; `.audio-icon-loading` shows neither and draws the spinner). The caller
 * changes the class as the player goes.
 * @param {boolean} playing @returns {HTMLElement}
 */
function playStateIcon(playing) {
  return el("span", { className: playing ? "audio-icon-pause" : "audio-icon-play", "aria-hidden": "true" },
    icon(ICON_PATHS.playFill, "play-glyph-play"), icon(ICON_PATHS.pauseFill, "play-glyph-pause"));
}

const SPEEDS = [1, 1.25, 1.5];

/** @param {number} rate @returns {string} */
const speedLabel = (rate) => `재생 속도 ${rate}배속`;

/** @type {{ open: (returnFocusEl?: HTMLElement | null) => void, close: () => void, readonly isOpen: boolean } | null} */
let _overlay = null;

/**
 * @typedef {{ title: HTMLElement, progress: HTMLInputElement, elapsed: HTMLElement, duration: HTMLElement, play: HTMLElement,
 *   playIcon: HTMLElement, speed: HTMLElement, speedValue: HTMLElement, controls: HTMLElement, timer: HTMLElement,
 *   timerValue: HTMLElement, picker: HTMLElement, choices: HTMLElement[] }} SheetUi
 */

/** @type {SheetUi | null} */
let _ui = null;

/** The length last chosen (timerChoices), pressed in the picker while the timer is on; 0 while it is off. */
let _chosenMin = 0;

/** @type {AbortController | null} The open sheet's listeners on the player. */
let _playerListeners = null;

/** @type {HTMLElement | null} The bar's open button that opened the sheet: focus goes back to it on close. */
let _returnEl = null;

/** @type {ReturnType<typeof setTimeout> | null} */
let _closeTimer = null;

/** @type {(() => void) | null} The close transition's animationend listener, taken off when the sheet opens again. */
let _closeDone = null;

/** While the user drags the position, the player's timeupdate must not move the thumb back under the finger. */
let _seekingByUser = false;

/** @param {HTMLElement} body */
function _buildBody(body) {
  const progress = document.createElement("input");
  progress.type = "range";
  progress.className = "audio-sheet-progress";
  progress.min = "0";
  progress.max = "0";
  progress.value = "0";
  progress.setAttribute("aria-label", "재생 위치");

  const elapsed = el("span", { className: "audio-sheet-elapsed" }, "0:00");
  const duration = el("span", { className: "audio-sheet-duration" }, "0:00");

  // The middle row: previous chapter, the big play button, next chapter. With no chapter to go to the engine leaves the
  // player as it is (설계 continuous-audio §3, as the lock screen's buttons).
  const prevIcon = headerIcon(HEADER_ICON_PATHS.chapterPrev);
  prevIcon.setAttribute("class", "audio-sheet-step-icon");
  const prev = el("button", { className: "audio-sheet-prev", type: "button", "aria-label": "앞 장" }, prevIcon);
  const nextIcon = headerIcon(HEADER_ICON_PATHS.chapterNext);
  nextIcon.setAttribute("class", "audio-sheet-step-icon");
  const next = el("button", { className: "audio-sheet-next", type: "button", "aria-label": "다음 장" }, nextIcon);
  const playIcon = playStateIcon(false);
  const play = el("button", { className: "audio-sheet-play", type: "button", "aria-label": "재생" }, playIcon);
  prev.addEventListener("click", () => go(-1));
  next.addEventListener("click", () => go(1));
  play.addEventListener("click", toggle);

  const speedValue = el("span", { className: "audio-sheet-speed-value" }, "1×");
  const speed = el("button", { className: "audio-sheet-speed", type: "button", "aria-label": speedLabel(1) },
    speedValue, el("span", { className: "audio-sheet-speed-name" }, "재생 속도"));

  // Dragging seeks on every step; letting go while paused saves the place now, for the same reason as the player's
  // pause handler (audio-engine.js): the 1 s timer the seek's timeupdate started may not fire before an update reloads
  // the hidden page (ADR-067 §2).
  progress.addEventListener("input", () => {
    _seekingByUser = true;
    seek(Number(progress.value));
    _paintFill();
  });
  progress.addEventListener("change", () => {
    _seekingByUser = false;
    if (element()?.paused) savePosition();
  });

  speed.addEventListener("click", () => {
    const audio = element();
    if (!audio) return;
    const rate = SPEEDS[(Math.max(0, SPEEDS.indexOf(audio.playbackRate)) + 1) % SPEEDS.length];
    setRate(rate);
    _paintSpeed(rate);
    announce(speedLabel(rate));
  });

  // The timer cell: the stopwatch and 「끄기」 or the time left, 「타이머」 under them (설계 continuous-audio §4). Pressing it puts
  // the picker in the bottom row's place; a choice folds it back and focus returns to the cell.
  const timerIcon = headerIcon(HEADER_ICON_PATHS.timer);
  timerIcon.setAttribute("class", "audio-sheet-timer-icon");
  const timerValue = el("span", { className: "audio-sheet-timer-value" }, timerChoiceLabel(0));
  const timer = el("button", {
    className: "audio-sheet-timer", type: "button", "aria-label": timerSpeech(null),
    "aria-expanded": "false", "aria-controls": "audio-timer-picker",
  }, el("span", { className: "audio-sheet-timer-top" }, timerIcon, timerValue),
  el("span", { className: "audio-sheet-timer-name" }, "타이머"));
  const choices = timerChoices(isDevHost(location.hostname)).map((min) => el("button", {
    className: "audio-timer-choice", type: "button", "data-minutes": String(min), "aria-pressed": "false",
  }, timerChoiceLabel(min)));
  const picker = el("div", {
    className: "audio-timer-picker", id: "audio-timer-picker", role: "group",
    "aria-labelledby": "audio-timer-picker-title", hidden: "",
  }, el("h3", { className: "audio-timer-picker-title", id: "audio-timer-picker-title" }, "타이머"),
  el("p", { className: "audio-timer-picker-desc" }, "시간이 되면 듣던 장을 끝까지 듣고 멈춥니다."),
  el("div", { className: "audio-timer-choices" }, ...choices));
  const controls = el("div", { className: "audio-sheet-controls" }, speed, timer);

  timer.addEventListener("click", _openPicker);
  for (const choice of choices) {
    choice.addEventListener("click", () => {
      const min = Number(choice.dataset.minutes);
      setSleepTimer(min);
      _chosenMin = sleepTimerLeftSec() === null ? 0 : min;
      announce(timerSetSpeech(min));
      _closePicker();
    });
  }
  // Painted by the bar's ticker and on every change (audio-player.js); focus keeps the name it had (_paintTimer).
  timer.addEventListener("blur", () => _paintTimer());

  body.append(
    progress,
    el("div", { className: "audio-sheet-times" }, elapsed, duration),
    el("div", { className: "audio-sheet-transport" }, prev, play, next),
    controls,
    picker,
  );
  const title = /** @type {HTMLElement} */ (document.getElementById("audio-sheet-title"));
  return { title, progress, elapsed, duration, play, playIcon, speed, speedValue, controls, timer, timerValue, picker, choices };
}

/** Press the choice now in effect. */
function _pressChosen() {
  if (!_ui) return;
  for (const choice of _ui.choices) {
    choice.setAttribute("aria-pressed", String(Number(choice.dataset.minutes) === _chosenMin));
  }
}

/**
 * Show the timer's choices, the one now in effect pressed, and focus it: in the bottom row's place on the sheet and the
 * docked panel, above the floating bar (below it while the bar is in the window's upper half, ADR-100 §4).
 */
function _openPicker() {
  if (!_ui) return;
  _pressChosen();
  const floating = _placeNow() === "float";
  if (floating) _sheetEl().dataset.pickerBelow = String(_inUpperHalf());
  else _ui.controls.hidden = true;
  _ui.picker.hidden = false;
  _ui.timer.setAttribute("aria-expanded", "true");
  // The picker is taller than the row it replaces: on a short screen with large text its last choices would sit below
  // the sheet's scrolled view. Bring all of it into view, and where it is taller than the view (a phone on its side),
  // at least all the choices; then focus without a second scroll.
  _ui.picker.scrollIntoView({ block: "nearest" });
  _ui.choices[0].parentElement?.scrollIntoView({ block: "nearest" });
  /** @type {HTMLElement | undefined} */ (_ui.choices.find((c) => c.getAttribute("aria-pressed") === "true"))
    ?.focus({ preventScroll: true });
}

/** Fold the choices back into the bottom row. @param {boolean} [focusCell]  move focus to the timer cell */
function _closePicker(focusCell = true) {
  if (!_ui || _ui.picker.hidden) return;
  _ui.picker.hidden = true;
  _ui.controls.hidden = false;
  delete _sheetEl().dataset.pickerBelow;
  _ui.timer.setAttribute("aria-expanded", "false");
  if (focusCell) _ui.timer.focus();
}

/**
 * Draw the timer cell from the engine's timer: 「끄기」 or the time left (「28:41」; once the time is up, to the end of the
 * chapter playing), outlined while on. Its name changes
 * once a minute; while the cell has focus it keeps the name it had, as the bar's open button does (a focused button whose
 * name changes is read again), and follows again on blur.
 */
function _paintTimer() {
  if (!_ui) return;
  const sec = sleepTimerLeftSec();
  if (sec === null && _chosenMin !== 0) {
    _chosenMin = 0;
    // The time ran out (or the timer went off) with the choices open: 끄기 is the one in effect now.
    if (!_ui.picker.hidden) _pressChosen();
  }
  _ui.timerValue.textContent = sec === null ? timerChoiceLabel(0) : timerClock(sec);
  _ui.timer.classList.toggle("is-on", sec !== null);
  if (document.activeElement !== _ui.timer) _ui.timer.setAttribute("aria-label", timerSpeech(sec));
}

/** Redraw the open sheet's timer cell (the bar's ticker calls this every second while a timer is on). */
function drawSheetTimer() {
  if (_overlay?.isOpen) _paintTimer();
}

function _paintFill() {
  if (!_ui) return;
  const max = Number(_ui.progress.max);
  const pct = max > 0 ? (Number(_ui.progress.value) / max) * 100 : 0;
  _ui.progress.style.setProperty("--fill", `${pct}%`);
}

function _paintTime() {
  const audio = element();
  if (!audio || !_ui) return;
  if (!_seekingByUser) _ui.progress.value = String(Math.floor(audio.currentTime));
  _paintFill();
  _ui.elapsed.textContent = formatTime(audio.currentTime);
  _ui.duration.textContent = formatTime(audio.duration);
}

/** The big button follows the player: 「일시정지」 while it plays, the spinner while it waits for data. */
function _paintPlay() {
  const audio = element();
  if (!audio || !_ui) return;
  _ui.play.setAttribute("aria-label", audio.paused ? "재생" : "일시정지");
  _ui.playIcon.className = audio.paused ? "audio-icon-play" : "audio-icon-pause";
}

function _paintWaiting() {
  if (_ui) _ui.playIcon.className = "audio-icon-loading";
}

/** @param {number} rate */
function _paintSpeed(rate) {
  if (!_ui) return;
  _ui.speedValue.textContent = `${rate}×`;
  _ui.speed.setAttribute("aria-label", speedLabel(rate));
}

/** Redraw the open sheet from the player's state now: the chapter's name, the position and the speed. */
function drawPlayerSheet() {
  if (!_overlay?.isOpen || !_ui) return;
  const at = spot();
  _ui.title.textContent = (at && chapterName(at)) ?? "";
  const audio = element();
  if (!audio) return;
  _ui.progress.max = String(isFinite(audio.duration) ? Math.floor(audio.duration) : 0);
  _paintTime();
  _paintPlay();
  _paintSpeed(audio.playbackRate);
  _paintTimer();
}

function _unlisten() {
  if (_playerListeners) { _playerListeners.abort(); _playerListeners = null; }
}

function _listen() {
  _unlisten();
  const audio = element();
  if (!audio) return;
  _playerListeners = new AbortController();
  const { signal } = _playerListeners;
  // loadstart: the engine has put another chapter in the player (the next one, or a button's); its name shows at once.
  audio.addEventListener("loadstart", drawPlayerSheet, { signal });
  audio.addEventListener("loadedmetadata", drawPlayerSheet, { signal });
  audio.addEventListener("timeupdate", _paintTime, { signal });
  for (const type of ["play", "playing", "pause"]) audio.addEventListener(type, _paintPlay, { signal });
  audio.addEventListener("waiting", _paintWaiting, { signal });
}

// ── The large layout's player (ADR-100) ──

/** @typedef {"float" | "dock"} PlayerPlace */

/** The large layout's player as the user left it on this device: hidden, docked, moved (storage.js). */
let _prefs = loadAudioPlayerPrefs();

/** How near the window's left or right edge a drag must end to dock the PC's player on that side (ADR-100 §6). */
const DOCK_ZONE_PX = 64;

/** How far an arrow key moves the floating bar (ADR-100 §5). */
const ARROW_STEP_PX = 32;

/** @returns {HTMLElement} */
function _sheetEl() {
  return /** @type {HTMLElement} */ (document.getElementById("audio-sheet"));
}

/** @returns {HTMLElement | null} the title row's headphone button (audio-player.js), when the chapter has one */
function _headphone() {
  return /** @type {HTMLElement | null} */ (document.querySelector("#page-title .title-audio-btn"));
}

/** @returns {boolean} whether the PC's player may dock: the large layout with a mouse, not a tablet (ADR-100 §6) */
function _canDock() {
  return isLargeLayout() && !isTouchInput();
}

/**
 * Where the player stands now: null on the small layout (the bottom sheet), docked on the PC when so left (on the side
 * overlay.js `playerSide` gives), floating otherwise (ADR-100 §4, §6).
 * @returns {PlayerPlace | null}
 */
function _placeNow() {
  if (!isLargeLayout()) return null;
  return _canDock() && _prefs.docked ? "dock" : "float";
}

/** @returns {boolean} whether the floating bar's centre is in the window's upper half */
function _inUpperHalf() {
  const r = _sheetEl().getBoundingClientRect();
  return r.top + r.height / 2 < window.innerHeight / 2;
}

function _savePrefs() {
  saveAudioPlayerPrefs(_prefs);
}

/** The gap the floating bar keeps from the window's edges and from a docked panel (`--side-panel-gap`, 12px). */
function _freeGap() {
  return parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--side-panel-gap")) || 12;
}

/** The narrowest the floating bar draws its controls in (27rem, as beside a floating right panel in css/style.css). */
function _barMinWidth() {
  return 27 * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16);
}

/**
 * The room a moved bar may stand in across the window: inside the window, and beside a panel docked on either side
 * (ADR-104) out of it, so the panel does not stand over the bar's play button (#1144).
 * @returns {{ lo: number, hi: number }} the room's left and right ends in pixels from the window's left edge
 */
function _freeRoom() {
  const root = document.documentElement;
  const gap = _freeGap();
  let lo = gap;
  let hi = window.innerWidth - gap;
  if (root.classList.contains("side-docked")) {
    // overlay.js `placeTwoColumns`: the left panel's right edge from the window's left, the right panel's left edge from
    // the window's right (each set only while a panel stands on that side).
    const style = getComputedStyle(root);
    const leftEdge = parseFloat(style.getPropertyValue("--two-col-panel-left-edge"));
    const rightEdge = parseFloat(style.getPropertyValue("--two-col-panel-edge"));
    if (Number.isFinite(leftEdge)) lo = Math.max(lo, leftEdge + gap);
    if (Number.isFinite(rightEdge)) hi = Math.min(hi, (root.clientWidth || window.innerWidth) - rightEdge - gap);
  }
  return { lo, hi: Math.max(lo, hi) };
}

/**
 * Put the floating bar with its centre at (cx, cy), kept inside the window below the top bar and the title row, and out
 * of a docked panel (`_freeRoom`), narrowed to the room between two panels. Where that room is narrower than the bar's
 * controls (both panels held over the screen, ADR-104 §2), the bar keeps its narrowest width from the room's left end and
 * the right panel stands over its end, as beside a floating panel (ADR-100 §4).
 * @param {number} cx @param {number} cy
 * @returns {{ x: number, y: number }} its centre as fractions of the window, as stored
 */
function _setFreeAt(cx, cy) {
  const sheet = _sheetEl();
  sheet.dataset.at = "free";
  const { lo, hi } = _freeRoom();
  sheet.style.maxWidth = `${Math.floor(Math.max(hi - lo, _barMinWidth()))}px`;
  const { width, height } = sheet.getBoundingClientRect();
  const gap = _freeGap();
  const topBar = parseFloat(getComputedStyle(document.documentElement).getPropertyValue("--top-bar-h")) || 0;
  const maxLeft = Math.max(lo, hi - width);
  const maxTop = Math.max(topBar + gap, window.innerHeight - height - gap);
  const left = Math.min(maxLeft, Math.max(lo, cx - width / 2));
  const top = Math.min(maxTop, Math.max(topBar + gap, cy - height / 2));
  sheet.style.left = `${Math.round(left)}px`;
  sheet.style.top = `${Math.round(top)}px`;
  return { x: (left + width / 2) / window.innerWidth, y: (top + height / 2) / window.innerHeight };
}

/** Place the floating bar where it was left: its first place, the top, or a moved centre kept inside the window. */
function _positionFloat() {
  const sheet = _sheetEl();
  const at = _placeNow() === "float" ? _prefs.at : null;
  sheet.style.left = "";
  sheet.style.top = "";
  sheet.style.maxWidth = "";
  if (at === null || _placeNow() !== "float") delete sheet.dataset.at;
  else if (at === "top") sheet.dataset.at = "top";
  else if (!sheet.hidden) _setFreeAt(at.x * window.innerWidth, at.y * window.innerHeight);
}

/** @type {ResizeObserver | null} Mirrors the docked player's content height for the cell it and a panel share. */
let _dockObserver = null;

/**
 * The docked player's content height (ADR-106 §3): its head and the rows in its body as they would stand unheld, with its
 * padding and border. Not the box: in a cell shared with a panel the box is held under it (css/style.css), its body
 * scrolls, and the box measured would only ever say what the cell already allows.
 * @returns {number}
 */
function _dockContentHeight() {
  const sheet = _sheetEl();
  const cs = getComputedStyle(sheet);
  let h = ["paddingTop", "paddingBottom", "borderTopWidth", "borderBottomWidth"].reduce((n, k) => n + (parseFloat(cs[/** @type {any} */ (k)]) || 0), 0);
  for (const child of sheet.children) h += child.id === "audio-sheet-body" ? child.scrollHeight : /** @type {HTMLElement} */ (child).offsetHeight;
  return Math.ceil(h);
}

/**
 * The docked player stands in a cell of its side (ADR-106 §1, §3): the root gets `player-docked` and its content height
 * (`--player-dock-h`) while it is open and docked, and the screen moves beside it as for a docked panel. The height is
 * measured before it docks, so the cell it joins never holds it at nothing, and kept after it leaves (the next docking
 * starts from it). The head, the body and the body's rows are watched: in a held box only they change size.
 */
function _syncDock() {
  const root = document.documentElement;
  const docked = !!_overlay?.isOpen && _placeNow() === "dock";
  root.classList.toggle("player-docked", docked);
  if (docked) root.style.setProperty("--player-dock-h", `${_dockContentHeight()}px`);
  window.appOverlay.setPlayerDocked(docked);
  _paintSide();
  if (docked && !_dockObserver && typeof ResizeObserver === "function") {
    _dockObserver = new ResizeObserver(() => root.style.setProperty("--player-dock-h", `${_dockContentHeight()}px`));
    const sheet = _sheetEl();
    _dockObserver.observe(sheet);
    for (const id of ["audio-sheet-header", "audio-sheet-body"]) {
      const el = document.getElementById(id);
      if (el) _dockObserver.observe(el);
    }
    for (const row of document.getElementById("audio-sheet-body")?.children ?? []) _dockObserver.observe(row);
  } else if (!docked && _dockObserver) {
    _dockObserver.disconnect();
    _dockObserver = null;
  }
}

/**
 * The docked player's side and cell (`data-side`, `data-dock-cell` on the sheet): what overlay.js `playerSide` and
 * `playerCell` say while docked (ADR-106 §1). A player going out keeps the side and cell it slides out of.
 */
function _paintSide() {
  const sheet = _sheetEl();
  const docked = !!_overlay?.isOpen && _placeNow() === "dock";
  if (!docked) {
    // A closing docked player keeps its side to slide out of it; a floating one has none.
    if (_placeNow() !== "dock") { delete sheet.dataset.side; delete sheet.dataset.dockCell; }
    return;
  }
  sheet.dataset.side = window.appOverlay.playerSide() === "left" ? "left" : "right";
  sheet.dataset.dockCell = window.appOverlay.playerCell() ?? "full";
}

/**
 * The headphone button follows the PC's player docked on the right, also while it is hidden (ADR-104 §5, user decision
 * 2026-12-24, #1158): `player-dock-right` on the root puts it at the title row's right end (css/style.css), and the row
 * measures its ends again. Floating, docked left, or on the tablet, it stays at the left end.
 */
function _paintHeadphoneSide() {
  const docked = _placeNow() === "dock";
  const right = docked && window.appOverlay.playerSide() === "right";
  // Docked left it stands at the left end as when floating, but it counts among the left panels' buttons for their order
  // (`player-dock-left`, ADR-106 §7).
  const left = docked && !right;
  const root = document.documentElement;
  root.classList.toggle("player-dock-left", left);
  if (root.classList.contains("player-dock-right") === right) return;
  root.classList.toggle("player-dock-right", right);
  window.applyTitleCompactness?.();
}

/**
 * The move handle's name (ADR-100 §5): on the PC it opens the place menu (「플레이어 자리」, as a panel's handle, ADR-104
 * §10); on the tablet it says where a press moves the bar.
 */
function _paintMoveLabel() {
  const move = document.getElementById("audio-sheet-move");
  if (!move) return;
  if (_placeNow() && _canDock()) {
    move.setAttribute("aria-label", "플레이어 자리");
    move.setAttribute("aria-haspopup", "menu");
    if (!move.hasAttribute("aria-expanded")) move.setAttribute("aria-expanded", "false");
    return;
  }
  move.removeAttribute("aria-haspopup");
  move.removeAttribute("aria-expanded");
  move.setAttribute("aria-label", _inUpperHalf() ? "플레이어를 아래로 옮기기" : "플레이어를 위로 옮기기");
}

/**
 * Put the controls in the order they are drawn, so Tab and a screen reader go the way the eye does (WCAG 2.4.3, 1.3.2).
 * The sheet and the docked panel: the title and 「닫기」 at the head, then the position, the times, the chapter steps
 * with play, the speed and the timer. The floating bar is one row from the left: the handle, the chapter steps with play,
 * the position with its times, the speed, the timer and the hide button, so 「닫기」 moves to the row's end.
 * @param {PlayerPlace | null} place
 */
function _orderForPlace(place) {
  const body = document.getElementById("audio-sheet-body");
  const header = document.getElementById("audio-sheet-header");
  const close = document.getElementById("audio-sheet-close");
  if (!body || !header || !close || !_ui) return;
  const transport = /** @type {HTMLElement} */ (_ui.play.parentElement);
  const times = /** @type {HTMLElement} */ (_ui.elapsed.parentElement);
  if (place === "float") body.append(transport, _ui.progress, times, _ui.controls, _ui.picker, close);
  else {
    body.append(_ui.progress, times, transport, _ui.controls, _ui.picker);
    header.append(close);
  }
}

/**
 * Set the panel up for where it stands now: the small layout's bottom sheet (a non-modal dialog named by its title) or the
 * large layout's player (a named region, ADR-100 §7), floating or docked.
 */
function _applyPlace() {
  const sheet = _sheetEl();
  const place = _placeNow();
  const close = document.getElementById("audio-sheet-close");
  if (place) {
    sheet.dataset.place = place;
    sheet.setAttribute("role", "region");
    sheet.setAttribute("aria-label", "오디오 플레이어");
    sheet.removeAttribute("aria-labelledby");
    // Docked, the visible 「닫기」 is its name, as a panel's (WCAG 2.5.3); the floating bar's cross says what it does.
    if (place === "float") close?.setAttribute("aria-label", "플레이어 숨기기");
    else close?.removeAttribute("aria-label");
  } else {
    delete sheet.dataset.place;
    sheet.setAttribute("role", "dialog");
    sheet.removeAttribute("aria-label");
    sheet.setAttribute("aria-labelledby", "audio-sheet-title");
    close?.removeAttribute("aria-label");
  }
  // The timer's choices open in the row's place or over the bar: fold them for the new place. The place menu hung from the
  // handle where it stood.
  _closePicker(false);
  window.appOverlay.closeSideMenu(sheet);
  _orderForPlace(place);
  // Docking and undocking place the columns anew (overlay.js `setPlayerDocked`) before a moved bar keeps out of them.
  _syncDock();
  _positionFloat();
  _paintMoveLabel();
  _paintHeadphoneSide();
}

/** Remember the large layout's player shown or hidden, and show the headphone button's state (ADR-100 §2). */
function _paintHeadphone() {
  _headphone()?.setAttribute("aria-expanded", String(!!_overlay?.isOpen));
  _paintHeadphoneSide();
}

/**
 * Hide the large layout's player because the user asked (the hide button, Escape, the headphone button): remembered on
 * this device, playback goes on (ADR-100 §2), and focus that was in the player goes to the headphone button.
 */
function _hideByUser() {
  _prefs.hidden = true;
  _savePrefs();
  closePlayerSheet();
}

/** The headphone button (audio-player.js): show or hide the large layout's player (ADR-100 §2). Focus stays on the button. */
function toggleLargePlayer() {
  if (_overlay?.isOpen) { _hideByUser(); return; }
  _prefs.hidden = false;
  _savePrefs();
  openPlayerSheet(_headphone());
}

/**
 * The bar has drawn a chapter (audio-player.js): on the large layout the player shows unless the user hid it, and takes
 * no focus (ADR-100 §7). On the small layout the bar opens the sheet.
 */
function syncLargePlayer() {
  if (!isLargeLayout()) return;
  if (_prefs.hidden) closePlayerSheet();
  else if (!_overlay?.isOpen) openPlayerSheet(_headphone());
  _paintHeadphone();
}

/** The click a touch fires after a drag of the handle is not a press (helpers.js `dragClickGuard`, #1191). */
const _afterDrag = window.appHelpers.dragClickGuard();

/**
 * Dock the PC's player on a side, or take it off (ADR-100 §6): remembered on the device, and the new place shows its
 * coming in, also after a drag left the player still (§9).
 * @param {"left" | "right" | null} side  null takes it off as the floating bar
 */
function _dockOn(side) {
  if (side) window.appOverlay.setPlayerSide(side);
  _prefs.docked = !!side;
  _savePrefs();
  _sheetEl().classList.remove("audio-sheet-still");
  _applyPlace();
}

/**
 * The docked player moved from its menu (ADR-106 §6, §11): it goes from where it stood to its new place in the panels'
 * coming-in time and curve, as a panel moved from its menu does.
 * @param {DOMRect} from
 */
function _moveFrom(from) {
  const sheet = _sheetEl();
  _paintSide();
  const to = sheet.getBoundingClientRect();
  const dx = from.left - to.left;
  const dy = from.top - to.top;
  if ((Math.abs(dx) < 1 && Math.abs(dy) < 1) || typeof sheet.animate !== "function" || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const style = getComputedStyle(document.documentElement);
  const raw = style.getPropertyValue("--side-panel-in-duration").trim();
  const n = parseFloat(raw);
  const duration = Number.isFinite(n) ? (raw.endsWith("ms") ? n : n * 1000) : 250;
  sheet.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: "none" }],
    { duration, easing: style.getPropertyValue("--side-panel-in-ease").trim() || "ease" });
}

/**
 * The PC's place menu (ADR-100 §5, §6, issue #1158): the floating bar docks on either side; the docked player moves to
 * the other side or comes off as the floating bar. A side it stands on, or the left where it cannot stand now (a window
 * under two columns, ADR-104 §7, §8), is a row that cannot be pressed. Focus stays on the handle (ADR-104 §10).
 * @returns {import("../types.js").SideMenuRow[]}
 */
function _placeMenuRows() {
  const { playerCanLeft } = window.appOverlay;
  const canLeft = playerCanLeft();
  if (_placeNow() === "dock") {
    // The four cells as a panel's menu has them (ADR-106 §6), and taking it off as the floating bar. The move shows in the
    // `player-side:change` handler below, as when another panel's menu moves the player.
    const rows = window.appOverlay.placeMenuRows("player", "플레이어", _focusMove);
    return [
      ...rows,
      { label: "패널에서 분리", id: "float", run: () => { _focusMove(); _dockOn(null); announce("플레이어를 패널에서 분리했습니다."); } },
    ];
  }
  return /** @type {const} */ ([["left", "왼쪽에 붙이기"], ["right", "오른쪽에 붙이기"]]).map(([side, label]) => ({
    label, side, disabled: side === "left" && !canLeft,
    run: () => {
      _focusMove();
      _dockOn(side);
      announce(`플레이어를 ${side === "left" ? "왼쪽" : "오른쪽"}에 붙였습니다.`);
    },
  }));
}

/** Focus the move handle: the menu's choices leave it there (`_applyPlace` closes the menu, which gives none back). */
function _focusMove() {
  window.appOverlay.closeSideMenu(_sheetEl());
  document.getElementById("audio-sheet-move")?.focus();
}

/** Press the move handle (ADR-100 §5): the tablet's bar goes to the other half; on the PC the place menu opens. */
function _pressMove() {
  if (_afterDrag.afterDrag()) return;
  const place = _placeNow();
  if (!place) return;
  const move = document.getElementById("audio-sheet-move");
  if (_canDock() && move) {
    window.appOverlay.toggleSideMenu(move, _sheetEl(), "플레이어 자리", _placeMenuRows());
    return;
  }
  const up = !_inUpperHalf();
  _prefs.at = up ? "top" : null;
  announce(up ? "플레이어를 위로 옮겼습니다." : "플레이어를 아래로 옮겼습니다.");
  _savePrefs();
  // The new place shows its coming in, also after a drag left the player still (ADR-100 §9).
  _sheetEl().classList.remove("audio-sheet-still");
  _applyPlace();
}

/**
 * The side a drag let go at the window's edge docks the PC's player on (ADR-100 §5, §6), on a window without cells: one
 * under two columns, where the docked player stands at the right edge. The left only where it may stand there now.
 * Where there are cells (ADR-107 §5) the same edge band picks one of them by the pointer's height instead.
 * @param {number} x @returns {"left" | "right" | null}
 */
function _dockZone(x) {
  if (!_canDock()) return null;
  if (x >= window.innerWidth - DOCK_ZONE_PX) return "right";
  if (x <= DOCK_ZONE_PX && window.appOverlay.playerCanLeft()) return "left";
  return null;
}

/** The sides' and cells' words for the announcement of a drop (overlay.js `PLACE_WORDS`). */
const _CELL_WORDS = /** @type {Record<string, string>} */ ({ left: "왼쪽", right: "오른쪽", "left-top": "왼쪽 위", "left-bottom": "왼쪽 아래", "right-top": "오른쪽 위", "right-bottom": "오른쪽 아래" });

/**
 * Dock the floating bar on the side or in the cell it was let go in (ADR-107 §5): that is remembered (a side alone: the
 * side only), and docking is opening in the cells (ADR-106 §4), so in a full column the panel in that cell closes.
 * @param {string} place
 */
function _dockAt(place) {
  window.appOverlay.setDockPlace("player", /** @type {import("../types.js").PanelPlace} */ (place));
  _prefs.docked = true;
  _savePrefs();
  _sheetEl().classList.remove("audio-sheet-still");
  _applyPlace();
  announce(`플레이어를 ${_CELL_WORDS[place] ?? ""}에 붙였습니다.`);
}

/**
 * The docked player let go outside the cells (ADR-107 §5, ADR-100 §5): it comes off as the floating bar there, its handle
 * where the pointer was, and shows its coming in at the new place (ADR-100 §9).
 * @param {HTMLElement} move @param {number} x @param {number} y
 */
function _floatAt(move, x, y) {
  const sheet = _sheetEl();
  _prefs.docked = false;
  _applyPlace();
  const bar = sheet.getBoundingClientRect();
  const handle = move.getBoundingClientRect();
  const offX = handle.left - bar.left + handle.width / 2;
  _prefs.at = _setFreeAt(x - offX + bar.width / 2, y);
  _savePrefs();
  _applyPlace();
  announce("플레이어를 패널에서 분리했습니다.");
}

/**
 * Drag the move handle (ADR-100 §5, ADR-107 §5). The docked player is dragged as a panel is (overlay.js `dockDrag`): it
 * stays docked, dimmed, until it is let go, in a cell (as its menu's row) or anywhere else (off as the floating bar
 * there). The floating bar follows the pointer; on the PC the cells it can dock in show. Either way a cell is picked in
 * the window's left or right edge band, by the pointer's height: elsewhere the player floats, so the cells do not take
 * the page from it (on a window without cells, the edge docks it on that side). A press without a drag is `_pressMove`.
 * @param {HTMLElement} move
 */
function _attachMoveDrag(move) {
  move.addEventListener("pointerdown", (e) => {
    if (!_placeNow() || e.button !== 0) return;
    const sheet = _sheetEl();
    if (_placeNow() === "dock") {
      window.appOverlay.dockDrag(move, e, {
        name: "플레이어", element: sheet, guard: _afterDrag,
        // Never none: outside the cells it comes off as the floating bar. The player may float, so its cells are picked at
        // the window's edges only (ADR-107 §5). A release at an edge with no cell there (its own column, alone in it; a
        // window under two columns, which has none) leaves it docked where it stands, as a release there did before.
        // A dialog over the panels: the drag does nothing (ADR-107 §1).
        zones: () => (window.appOverlay.dockDialogOpen() ? null : window.appOverlay.dropZonesFor("player", { band: DOCK_ZONE_PX }) ?? []),
        drop: (zone, ev) => {
          if (zone) { window.appOverlay.moveToPlace("player", "플레이어", zone.place); return; }
          if (_dockZone(ev.clientX)) return;
          _floatAt(move, ev.clientX, ev.clientY);
        },
      });
      return;
    }
    _afterDrag.down();
    const startX = e.clientX;
    const startY = e.clientY;
    const start = sheet.getBoundingClientRect();
    const root = document.documentElement;
    let dragging = false;
    const offX = startX - start.left;
    const offY = startY - start.top;
    /** @type {import("../types.js").DropZone[] | null} */
    let zones = null;
    /** @type {import("../types.js").DropZone | null} */
    let over = null;
    /** @type {(() => void) | null} */
    let release = null;
    move.setPointerCapture?.(e.pointerId);
    /** @param {PointerEvent} ev */
    const onMove = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      const dx = ev.clientX - startX;
      const dy = ev.clientY - startY;
      if (!dragging) {
        if (dx * dx + dy * dy < 64) return;   // a press drifts a few pixels
        dragging = true;
        window.appOverlay.closeSideMenu(sheet);
        // The player follows the pointer without its coming in, now and after the release.
        sheet.classList.add("audio-sheet-dragging", "audio-sheet-still");
        zones = _canDock() ? window.appOverlay.dropZonesFor("player", { band: DOCK_ZONE_PX }) : null;
        if (zones) {
          window.appOverlay.showDropZones(zones);
          root.classList.add("dock-dragging");
        }
        // Escape gives the drag up (not the player: its own Escape hides it), and so do the window's changes.
        window.addEventListener("keydown", onKey, true);
        release = window.appOverlay.holdDrag(sheet, () => end(null, true));
      }
      const { width, height } = sheet.getBoundingClientRect();
      _setFreeAt(ev.clientX - offX + width / 2, ev.clientY - offY + height / 2);
      const z = zones ? window.appOverlay.dockDropAt(zones, ev.clientX, ev.clientY) : null;
      if (z !== over) { over = z; window.appOverlay.markDropZone(z); }
      sheet.classList.toggle("audio-sheet-dock-hint", zones ? !!z : !!_dockZone(ev.clientX));
    };
    /** @param {KeyboardEvent} ev */
    const onKey = (ev) => {
      if (ev.key !== "Escape") return;
      ev.preventDefault();
      ev.stopPropagation();
      end(null, true);
    };
    /**
     * The drag ends: let go (`ev`), or given up (Escape, the window changed, the capture lost) with the bar back where it
     * was. @param {PointerEvent | null} ev @param {boolean} [early]  given up with the pointer still down
     */
    const end = (ev, early = false) => {
      move.removeEventListener("pointermove", onMove);
      move.removeEventListener("pointerup", onUp);
      move.removeEventListener("pointercancel", onLost);
      move.removeEventListener("lostpointercapture", onLost);
      window.removeEventListener("keydown", onKey, true);
      release?.();
      if (!dragging) return;
      dragging = false;
      sheet.classList.remove("audio-sheet-dragging", "audio-sheet-dock-hint");
      if (zones) {
        window.appOverlay.hideDropZones();
        root.classList.remove("dock-dragging");
      }
      // The click this pointerup fires is not a press; given up early, nor is the release still to come.
      _afterDrag.dragged();
      if (early) window.appOverlay.guardLateRelease(e.pointerId, _afterDrag);
      if (!ev) {
        _applyPlace();   // back where it was: its remembered place was not changed
        return;
      }
      const cell = zones ? window.appOverlay.dockDropAt(zones, ev.clientX, ev.clientY) : null;
      if (cell) { _dockAt(cell.place); return; }   // the dock shows its coming in
      const edge = !zones ? _dockZone(ev.clientX) : null;
      if (edge) {
        _dockOn(edge);
        return;
      }
      const r = sheet.getBoundingClientRect();
      _prefs.at = _setFreeAt(r.left + r.width / 2, r.top + r.height / 2);
      _savePrefs();
      _applyPlace();
    };
    /** @param {PointerEvent} ev */
    const onUp = (ev) => { if (ev.pointerId === e.pointerId) end(ev); };
    /** @param {PointerEvent} ev */
    const onLost = (ev) => { if (ev.pointerId === e.pointerId) end(null); };
    move.addEventListener("pointermove", onMove);
    move.addEventListener("pointerup", onUp);
    move.addEventListener("pointercancel", onLost);
    move.addEventListener("lostpointercapture", onLost);
  });
  // The arrow keys move the floating bar a step that way (ADR-100 §5); Enter and Space press it as a button does.
  move.addEventListener("keydown", (e) => {
    if (_placeNow() !== "float") return;
    /** @type {Record<string, [number, number]>} */
    const steps = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const step = steps[e.key];
    if (!step) return;
    e.preventDefault();
    const r = _sheetEl().getBoundingClientRect();
    const at = _setFreeAt(r.left + r.width / 2 + step[0] * ARROW_STEP_PX, r.top + r.height / 2 + step[1] * ARROW_STEP_PX);
    // Up and down keep the remembered place across: a bar moved aside for a docked panel goes back there once it closes.
    const was = _prefs.at;
    _prefs.at = step[0] === 0 && was && typeof was === "object" ? { x: was.x, y: at.y } : at;
    _savePrefs();
    _paintMoveLabel();
  });
  move.addEventListener("click", _pressMove);
}

/** The window crossed the large layout, the touch input or the two columns: the player takes the new place. */
/** The next close is a layout change's: the panel hides at once, with no slide in the new layout's shape. */
let _instantClose = false;

function _closeAtOnce() {
  _instantClose = true;
  _overlay?.close();
  _instantClose = false;
}

function _onLayoutChange() {
  const open = !!_overlay?.isOpen;
  if (!isLargeLayout()) {
    // The phone has the bar: the player leaves the screen with the large layout. A sheet the user opened stays.
    if (open && _sheetEl().dataset.place) _closeAtOnce();
  } else if (open && !_sheetEl().dataset.place && _prefs.hidden) {
    // The phone's sheet was open, but the user hid the large layout's player (ADR-100 §2).
    _closeAtOnce();
  } else if (!open && !_prefs.hidden && document.querySelector("#audio-bar .audio-player")) {
    openPlayerSheet(_headphone());
  }
  _applyPlace();
  _paintHeadphone();
}

/**
 * How long the panel's exit animation runs, from the CSS it just took (`.audio-sheet-closing`): the wait's limit follows
 * the tokens (DESIGN.md §9) instead of a number of its own.
 * @param {HTMLElement} panel @returns {number} milliseconds
 */
function _exitMs(panel) {
  const raw = getComputedStyle(panel).animationDuration.split(",")[0].trim();
  const n = parseFloat(raw);
  if (!Number.isFinite(n)) return 250;
  return raw.endsWith("ms") ? n : n * 1000;
}

/**
 * Hold the docked player where it stands, in px from its side's window edge, and slide it out over that distance.
 * @param {HTMLElement} panel
 */
function _pinLeavingPlace(panel) {
  const r = panel.getBoundingClientRect();
  const left = panel.dataset.side === "left";
  const off = left ? r.left : (document.documentElement.clientWidth || window.innerWidth) - r.right;
  panel.style.setProperty(left ? "left" : "right", `${off}px`);
  panel.style.setProperty("--side-panel-off", `${off}px`);
}

function _ensureOverlay() {
  if (_overlay) return _overlay;
  const sheet = _sheetEl();
  _ui = _buildBody(/** @type {HTMLElement} */ (document.getElementById("audio-sheet-body")));
  const { createOverlay, attachSheetDrag } = window.appOverlay;
  // Same animated dismiss as the cite sheet: the panel hides after `.audio-sheet-closing` plays (a fallback a little after its length; under
  // reduced motion it hides at once), and the size a drag left inline resets after the slide (attachSheetDrag's contract).
  // closeOnEsc stays off and the sheet takes Escape on its own panel below: the page behind stays usable (a verse
  // selection, the note tooltip), and a document-level Escape would close the sheet together with that layer (app.js:
  // one Escape never closes two layers). Focus is not restored by the controller but in onClose, as the chapter picker
  // does (views.js).
  _overlay = createOverlay({
    panel: sheet,
    modal: false,
    returnFocus: false,
    followsAudio: true,
    // The large layout's player is part of every chapter screen it plays on (ADR-100 §4): the bar closes it when the
    // screen is no chapter (hideAudioBar).
    staysOnNavigate: () => isLargeLayout(),
    ariaExpanded: "#page-title .title-audio-btn",
    // The sheet takes focus; the large layout's player, shown with a chapter or by the headphone button, does not (ADR-100 §7).
    initialFocus: () => (isLargeLayout() ? null : document.getElementById("audio-sheet-close")),
    onOpen: () => {
      if (_closeTimer) { clearTimeout(_closeTimer); _closeTimer = null; }
      // Opened again during the close animation: the next animation's end (the opening one) must not run the cleanup.
      if (_closeDone) { sheet.removeEventListener("animationend", _closeDone); _closeDone = null; }
      sheet.classList.remove("audio-sheet-closing", "audio-sheet-still");
      sheet.inert = false;
      // Opened again while it slid out docked: the place it was held at goes (`_pinLeavingPlace`; the close's end that clears
      // it no longer runs).
      sheet.style.left = "";
      sheet.style.right = "";
      sheet.style.removeProperty("--side-panel-off");
    },
    onClose: () => {
      window.appOverlay.closeSideMenu(sheet);
      _unlisten();
      _seekingByUser = false;
      _closePicker(false);
      // Focus goes back only when it was in the sheet (or nowhere): focus the user moved out of this non-modal sheet stays
      // where it is, also when another window's opening closes the sheet, so that window returns focus to its own button
      // (WCAG 2.4.3). On the small layout it goes to the bar's open button; the bar is redrawn when the screen follows the
      // player (ADR-073 §3), so the button that opened the sheet may be gone and the new bar's one takes focus. On the
      // large layout it goes to the headphone button (ADR-100 §7).
      // The large layout's player also closes without the user (a screen with no chapter, a layout change, a redraw):
      // focus that was nowhere stays nowhere then, or the next Tab would start at the title row (ADR-100 §7).
      const active = document.activeElement;
      const nowhere = !active || active === document.body;
      if (sheet.contains(active) || (nowhere && !sheet.dataset.place)) {
        const barOpen = /** @type {HTMLElement | null} */ (document.querySelector("#audio-bar .audio-open-btn"));
        const headphone = _headphone();
        // The headphone button is hidden on the small layout: a close for a layout change gives focus to the bar.
        const target = sheet.dataset.place && headphone?.getClientRects().length
          ? headphone
          : _returnEl?.isConnected && _returnEl.getClientRects().length ? _returnEl : barOpen;
        target?.focus();
      }
      _returnEl = null;
    },
    closeTransition: (panel, finalizeHide) => {
      panel.classList.add("audio-sheet-closing");
      // Going out it takes no press and no focus, as a right panel going out (DESIGN.md §9).
      panel.inert = true;
      // The screen moves back with the docked player's slide, as with a right panel's close (DESIGN.md §9); the panels
      // stacked under it move up after it (`_syncDock` in done).
      // It slides out from where it stands: placed with the columns, it is held at its place in px first, as a docked panel
      // going out is (overlay.js `pinLeavingPlace`), or a panel still open on the other side would move its column away.
      if (panel.dataset.place === "dock") {
        _pinLeavingPlace(panel);
        window.appOverlay.setPlayerDocked(false);
      }
      const done = () => {
        if (_closeTimer) { clearTimeout(_closeTimer); _closeTimer = null; }
        if (_closeDone) { panel.removeEventListener("animationend", _closeDone); _closeDone = null; }
        finalizeHide();   // a no-op when the sheet was opened again meanwhile
        panel.classList.remove("audio-sheet-closing");
        panel.inert = false;
        panel.style.height = "";
        panel.style.width = "";
        panel.style.left = "";
        panel.style.right = "";
        panel.style.removeProperty("--side-panel-off");
        // The panels under a docked player move up once it is gone, not under its slide.
        _syncDock();
      };
      // Reduced motion plays no animation: the panel hides at once, not after the fallback below.
      if (_instantClose || window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) { done(); return; }
      _closeDone = done;
      panel.addEventListener("animationend", done, { once: true });
      // At the latest a little after the exit's own length (the floating bar's, or the right panels' token when docked).
      _closeTimer = setTimeout(done, _exitMs(panel) + 100);
    },
  });
  // On the large layout 「닫기」 hides the player (ADR-100 §2).
  document.getElementById("audio-sheet-close")?.addEventListener("click", () => {
    if (_placeNow()) _hideByUser(); else closePlayerSheet();
  });
  // Escape closes the sheet only while focus is inside it, and the document's Escape handlers do not also run (the
  // APG's non-modal dialog). With focus outside, Escape is the page's (app.js, bookmark.js, citations.js). One Escape
  // closes one layer: an open timer picker folds back to its cell first. On the large layout it hides the player.
  sheet.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !_overlay?.isOpen) return;
    e.preventDefault();
    e.stopPropagation();
    if (_ui && !_ui.picker.hidden) _closePicker();
    else if (_placeNow()) _hideByUser();
    else closePlayerSheet();
  });
  const handle = document.getElementById("audio-sheet-handle");
  // The sheet is as tall as its content: a release that does not close puts it back to that height.
  if (handle) attachSheetDrag(handle, sheet, { onClose: closePlayerSheet, fitContent: true });
  const move = document.getElementById("audio-sheet-move");
  if (move) _attachMoveDrag(move);
  return _overlay;
}

// From the start, not from the first open: a window that starts small and is widened shows the player at once.
if (typeof window.matchMedia === "function") {
  for (const q of [LARGE_LAYOUT_QUERY, TOUCH_INPUT_QUERY, TWO_COLUMN_QUERY]) {
    window.matchMedia(q).addEventListener?.("change", _onLayoutChange);
  }
}
// A moved bar stays inside a window that shrank or turned (ADR-100 §5); its first place and the top follow by CSS.
let _resizeFrame = 0;
window.addEventListener("resize", () => {
  if (_resizeFrame) return;
  _resizeFrame = requestAnimationFrame(() => {
    _resizeFrame = 0;
    if (_overlay?.isOpen) { _positionFloat(); _paintMoveLabel(); }
    _paintHeadphoneSide();
  });
});
// The docked player's side changed without a press: the window came to hold both sides or no longer does, or the search's
// book choice, which stands on the right only, opened or closed (overlay.js `notePlayerSide`, ADR-104 §8).
// A move from a menu (`detail.animate`, this one's or a panel's that moved the player aside) shows it going from where it
// stood (ADR-106 §11).
window.addEventListener("player-side:change", (e) => {
  if (_overlay?.isOpen && _placeNow() === "dock") {
    const detail = /** @type {CustomEvent} */ (e).detail;
    if (detail?.animate) _moveFrom(detail.from ?? _sheetEl().getBoundingClientRect());
    else _paintSide();
  }
  _paintHeadphoneSide();
});
// A panel docked or closed on either side (ADR-104), or the columns moved: a moved bar keeps out of the panels and returns
// to its place once they close (#1144). Its first place and the top follow by CSS. The root's class and style change for
// other reasons too, so only a change of the panels' edges re-places it.
let _roomKey = "";
if (typeof MutationObserver === "function") {
  new MutationObserver(() => {
    const room = _freeRoom();
    const key = `${room.lo},${room.hi}`;
    if (key === _roomKey) return;
    _roomKey = key;
    if (_overlay?.isOpen && _placeNow() === "float" && _prefs.at && _prefs.at !== "top"
      && !_sheetEl().classList.contains("audio-sheet-dragging")) _positionFloat();
  }).observe(document.documentElement, { attributes: true, attributeFilter: ["class", "style", "data-two-col"] });
}

/** @param {HTMLElement | null} [returnFocusEl]  the bar's open button: focus goes back to it on close when it was in the sheet */
function openPlayerSheet(returnFocusEl) {
  const overlay = _ensureOverlay();
  if (overlay.isOpen) return;
  _returnEl = returnFocusEl ?? null;
  overlay.open();
  _applyPlace();
  _listen();
  drawPlayerSheet();
  _paintHeadphone();
}

function closePlayerSheet() {
  _overlay?.close();
}

export { openPlayerSheet, closePlayerSheet, drawPlayerSheet, drawSheetTimer, formatTime, openLabel, playStateIcon, toggleLargePlayer, syncLargePlayer };
