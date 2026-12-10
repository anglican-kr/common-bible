// @ts-check
"use strict";

// Player sheet (ADR-073 §5, 설계 continuous-audio §4). The audio bar's open button shows it: a bottom sheet on the small
// layout and the right side panel on the large one, like the cite sheet. It does not block the page behind it (no scrim,
// no focus trap), and it stays open while the audio engine moves the screen to the next chapter (`followsAudio`,
// ADR-073 §3). It holds the playback position and the speed that used to sit in the bar, and the timer (ADR-073 §4).
//
// The markup is static in index.html; the body is built here on the first open. While open, the sheet listens to the
// player (audio-engine.js `element()`) under its own AbortController and lets go on close.
//
// The time format and the bar's open-button name (PLAYER_LABELS) live here, so the bar (audio-player.js) imports them
// from this module and this module imports nothing from the bar.

import { element, spot, chapterName, seek, setRate, savePosition, go, toggle, setSleepTimer, sleepTimerEndsAt } from "./audio-engine.js";
import { timerChoices, timerChoiceLabel, remainingSec, timerClock, timerSpeech, timerSetSpeech } from "./audio-timer.js";

const { el, headerIcon, HEADER_ICON_PATHS, isDevHost } = window.appHelpers;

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
  const playIcon = el("span", { className: "audio-icon-play", "aria-hidden": "true" });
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

  // The timer cell: the moon and 「끄기」 or the time left, 「타이머」 under them (설계 continuous-audio §4). Pressing it puts
  // the picker in the bottom row's place; a choice folds it back and focus returns to the cell.
  const timerIcon = headerIcon(HEADER_ICON_PATHS.moon);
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
  el("p", { className: "audio-timer-picker-desc" }, "시간이 되면 30초 동안 소리를 줄이며 멈춥니다"),
  el("div", { className: "audio-timer-choices" }, ...choices));
  const controls = el("div", { className: "audio-sheet-controls" }, speed, timer);

  timer.addEventListener("click", _openPicker);
  for (const choice of choices) {
    choice.addEventListener("click", () => {
      const min = Number(choice.dataset.minutes);
      // In this press: the first choice makes the sound path (audio-timer.js `startTimer`).
      setSleepTimer(min);
      _chosenMin = sleepTimerEndsAt() === null ? 0 : min;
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

/** Show the timer's choices in the bottom row's place, the one now in effect pressed, and focus it. */
function _openPicker() {
  if (!_ui) return;
  _pressChosen();
  _ui.controls.hidden = true;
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
  _ui.timer.setAttribute("aria-expanded", "false");
  if (focusCell) _ui.timer.focus();
}

/**
 * Draw the timer cell from the engine's timer: 「끄기」 or the time left (「28:41」), outlined while on. Its name changes
 * once a minute; while the cell has focus it keeps the name it had, as the bar's open button does (a focused button whose
 * name changes is read again), and follows again on blur.
 */
function _paintTimer() {
  if (!_ui) return;
  const endsAt = sleepTimerEndsAt();
  if (endsAt === null && _chosenMin !== 0) {
    _chosenMin = 0;
    // The time ran out (or the timer went off) with the choices open: 끄기 is the one in effect now.
    if (!_ui.picker.hidden) _pressChosen();
  }
  const sec = endsAt === null ? null : remainingSec(endsAt, Date.now());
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

function _ensureOverlay() {
  if (_overlay) return _overlay;
  const sheet = /** @type {HTMLElement} */ (document.getElementById("audio-sheet"));
  _ui = _buildBody(/** @type {HTMLElement} */ (document.getElementById("audio-sheet-body")));
  const { createOverlay, attachSheetDrag, attachSheetResize } = window.appOverlay;
  // Same animated dismiss as the cite sheet: the panel hides after `.audio-sheet-closing` plays (350 ms fallback, which
  // reduced motion relies on), and the size a drag left inline resets after the slide (attachSheetDrag's contract).
  // closeOnEsc stays off and the sheet takes Escape on its own panel below: the page behind stays usable (a verse
  // selection, the note tooltip), and a document-level Escape would close the sheet together with that layer (app.js:
  // one Escape never closes two layers). Focus is not restored by the controller but in onClose, as the chapter picker
  // does (views.js).
  _overlay = createOverlay({
    panel: sheet,
    modal: false,
    returnFocus: false,
    followsAudio: true,
    initialFocus: () => document.getElementById("audio-sheet-close"),
    onOpen: () => {
      if (_closeTimer) { clearTimeout(_closeTimer); _closeTimer = null; }
      // Opened again during the close animation: the next animation's end (the opening one) must not run the cleanup.
      if (_closeDone) { sheet.removeEventListener("animationend", _closeDone); _closeDone = null; }
      sheet.classList.remove("audio-sheet-closing");
    },
    onClose: () => {
      _unlisten();
      _seekingByUser = false;
      _closePicker(false);
      // Focus goes back to the bar's open button only when it was in the sheet (or nowhere): focus the user moved out
      // of this non-modal sheet stays where it is, also when another window's opening closes the sheet, so that window
      // returns focus to its own button (WCAG 2.4.3). The bar is redrawn when the screen follows the player
      // (ADR-073 §3): the button that opened the sheet may be gone, so the new bar's one takes focus.
      const active = document.activeElement;
      if (!active || active === document.body || sheet.contains(active)) {
        const target = _returnEl?.isConnected
          ? _returnEl
          : /** @type {HTMLElement | null} */ (document.querySelector("#audio-bar .audio-open-btn"));
        target?.focus();
      }
      _returnEl = null;
    },
    closeTransition: (panel, finalizeHide) => {
      panel.classList.add("audio-sheet-closing");
      const done = () => {
        if (_closeTimer) { clearTimeout(_closeTimer); _closeTimer = null; }
        if (_closeDone) { panel.removeEventListener("animationend", _closeDone); _closeDone = null; }
        finalizeHide();   // a no-op when the sheet was opened again meanwhile
        panel.classList.remove("audio-sheet-closing");
        panel.style.height = "";
        panel.style.width = "";
      };
      _closeDone = done;
      panel.addEventListener("animationend", done, { once: true });
      _closeTimer = setTimeout(done, 350);
    },
  });
  document.getElementById("audio-sheet-close")?.addEventListener("click", closePlayerSheet);
  // Escape closes the sheet only while focus is inside it, and the document's Escape handlers do not also run (the
  // APG's non-modal dialog). With focus outside, Escape is the page's (app.js, bookmark.js, citations.js). One Escape
  // closes one layer: an open timer picker folds back to its cell first.
  sheet.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !_overlay?.isOpen) return;
    e.preventDefault();
    e.stopPropagation();
    if (_ui && !_ui.picker.hidden) _closePicker();
    else closePlayerSheet();
  });
  const handle = document.getElementById("audio-sheet-handle");
  const resize = document.getElementById("audio-sheet-resize");
  // The sheet is as tall as its content: a release that does not close puts it back to that height.
  if (handle) attachSheetDrag(handle, sheet, { onClose: closePlayerSheet, fitContent: true });
  if (resize) attachSheetResize(resize, sheet);
  return _overlay;
}

/** @param {HTMLElement} [returnFocusEl]  the bar's open button: focus goes back to it on close when it was in the sheet */
function openPlayerSheet(returnFocusEl) {
  const overlay = _ensureOverlay();
  if (overlay.isOpen) return;
  _returnEl = returnFocusEl ?? null;
  overlay.open();
  _listen();
  drawPlayerSheet();
}

function closePlayerSheet() {
  _overlay?.close();
}

export { openPlayerSheet, closePlayerSheet, drawPlayerSheet, drawSheetTimer, formatTime, openLabel };
