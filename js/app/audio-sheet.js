// @ts-check
"use strict";

// Player sheet (ADR-073 §5, 설계 continuous-audio §4). The audio bar's open button shows it: a bottom sheet on the small
// layout and the right side panel on the large one, like the cite sheet. It does not block the page behind it (no scrim,
// no focus trap), and it stays open while the audio engine moves the screen to the next chapter (`followsAudio`,
// ADR-073 §3). It holds the playback position and the speed that used to sit in the bar.
//
// The markup is static in index.html; the body is built here on the first open. While open, the sheet listens to the
// player (audio-engine.js `element()`) under its own AbortController and lets go on close.
//
// The time format and the bar's open-button name (PLAYER_LABELS) live here, so the bar (audio-player.js) imports them
// from this module and this module imports nothing from the bar.

import { element, spot, chapterName, seek, setRate, savePosition, go, toggle } from "./audio-engine.js";

const { el, headerIcon, HEADER_ICON_PATHS } = window.appHelpers;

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
 * The open button's name: 「플레이어 열기, 창세기 2장, 1분 23초 지남」, without the chapter part when the name is unknown.
 * @param {string | null} name @param {number} sec @returns {string}
 */
function openLabel(name, sec) {
  return name ? `플레이어 열기, ${name}, ${elapsedSpeech(sec)} 지남` : `플레이어 열기, ${elapsedSpeech(sec)} 지남`;
}
// ── END PLAYER_LABELS ──

const SPEEDS = [1, 1.25, 1.5];

/** @param {number} rate @returns {string} */
const speedLabel = (rate) => `재생 속도 ${rate}배속`;

/** @type {{ open: (returnFocusEl?: HTMLElement | null) => void, close: () => void, readonly isOpen: boolean } | null} */
let _overlay = null;

/** @type {{ title: HTMLElement, progress: HTMLInputElement, elapsed: HTMLElement, duration: HTMLElement, play: HTMLElement, playIcon: HTMLElement, speed: HTMLElement, speedValue: HTMLElement } | null} */
let _ui = null;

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

  body.append(
    progress,
    el("div", { className: "audio-sheet-times" }, elapsed, duration),
    el("div", { className: "audio-sheet-transport" }, prev, play, next),
    el("div", { className: "audio-sheet-controls" }, speed),
  );
  const title = /** @type {HTMLElement} */ (document.getElementById("audio-sheet-title"));
  return { title, progress, elapsed, duration, play, playIcon, speed, speedValue };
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
  // APG's non-modal dialog). With focus outside, Escape is the page's (app.js, bookmark.js, citations.js).
  sheet.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !_overlay?.isOpen) return;
    e.preventDefault();
    e.stopPropagation();
    closePlayerSheet();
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

export { openPlayerSheet, closePlayerSheet, drawPlayerSheet, formatTime, openLabel };
