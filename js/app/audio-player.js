// @ts-check
"use strict";

// Audio Player — extracted from views.js (ADR-034 PR1, follow-up to
// ADR-018 Phase 7). Owns the #audio-bar lifecycle (build / teardown / live
// toggle / the notice shown when the mp3 cannot load). The player itself and its
// playback state live in audio-engine.js, which keeps one <audio> for the app's
// lifetime (ADR-073 §6); the bar puts the chapter in it (attach) and draws it.
//
// Dependencies point downward: appHelpers (el / clearNode / _$ / headerIcon),
// appStorage (show flag), data-fetch.js (the books list, to leave out the books
// that have no recordings), audio-engine.js (the player), audio-sheet.js (the
// player sheet the bar opens, ADR-073 §5, and the time format and button name
// the bar shares with it), audio-timer.js (the timer's labels), and the bare
// `announce` global (app.js Phase 8 owner). The one upward edge —
// applyAudioShow() needs the current route — reads `window.parsePath` via the
// facade rather than importing views.js, which would create an import cycle.
// ADR-034 PR5 (routing extraction) replaces that with a direct downward import
// of parsePath.

import { getBooksCache } from "./data-fetch.js";
import { mp3Path, attach, detach, element, spot, chapterName, toggle, advancing, playAsked, knownAudioKeys, sleepTimerLeftSec, pausedByTimer } from "./audio-engine.js";
import { openPlayerSheet, closePlayerSheet, drawPlayerSheet, drawSheetTimer, openLabel, toggleLargePlayer, syncLargePlayer } from "./audio-sheet.js";
import { timerMinutes } from "./audio-timer.js";

/** @typedef {import("../types.js").BookEntry} BookEntry */

const { _$, el, clearNode, headerIcon, HEADER_ICON_PATHS } = window.appHelpers;
const { loadAudioShow } = window.appStorage;

// DOM anchor. Redeclared locally so audio-player.js is self-contained (same
// pattern as views.js / bookmark.js).
const $audioBar = _$("audio-bar");

/** @type {AbortController | null} The drawn bar's listeners on the player; a new bar replaces them. */
let _barController = null;

/** @type {(() => void) | null} Draws the timer on the bar drawn now (its open button's name). */
let _paintBarTimer = null;

/** @type {ReturnType<typeof setInterval> | null} Redraws the timer every second while one is on. */
let _timerTicker = null;

/** The bar's controls, each named by the class of its role in the bar. A redrawn bar has the same ones. */
const BAR_CONTROLS = ["audio-play-btn", "audio-open-btn"];

/** @returns {string | null} the class of the bar control that holds keyboard focus, or null when none does */
function focusedBarControl() {
  const active = document.activeElement;
  if (!active || !$audioBar.contains(active)) return null;
  return BAR_CONTROLS.find((name) => active.classList.contains(name)) ?? null;
}

// ── BEGIN AUDIO_BOOKS ── (tests/unit/audio-player.test.js가 이 블록을 잘라 내어 검증한다)
// 전례시편과 송가(`division: "liturgical"`)는 녹음이 없어 처음부터 오디오 바를 보이지 않고 mp3도 요청하지 않는다(사용자 결정
// 2026-11-19, ADR-016 D4).
/**
 * Does this book get an audio bar? A book the list does not know (or no list yet) keeps the bar, as every book did
 * before; its mp3 request then decides whether a notice shows or the bar goes (AUDIO_ERROR_NOTICE).
 * @param {string} bookId @param {readonly BookEntry[] | null} books
 * @returns {boolean}
 */
function bookHasAudio(bookId, books) {
  const book = books ? books.find((b) => b.id === bookId) : undefined;
  return !book || book.division !== "liturgical";
}
// ── END AUDIO_BOOKS ──

// ── BEGIN AUDIO_ERROR_NOTICE ── (tests/unit/audio-player.test.js가 이 블록을 잘라 내어 검증한다)
// Why a chapter's mp3 failed to load, which decides what takes the player's place (ADR-016 D4). The media error cannot say why:
// Chromium reports a 404, a dropped connection and an offline device with the same MediaError (code 4), so the reasons
// are checked one by one, cheapest first, and the network is asked only when the first two leave "offline" possible.
// 오프라인이고, 오디오가 있는 장인데 이 기기에 저장되어 있지 않아 불러오지 못하면 「오프라인 상태」(`OFFLINE_NOTICE_SHOWN`)를
// 보인다. 캐시에서 지운 장과 한 번도 듣지 않은 장은 구별하지 않는다(사용자 결정 2026-11-07, known-issues §26). 그 밖에는
// 안내 없이 바를 숨기고(사용자 결정 2026-12-24, 이슈 #1180), 「오디오 파일을 준비 중입니다.」는 화면 읽기 프로그램에만 알린다
// (`showAudioUnavailable`).

/** @typedef {"offline" | "unavailable"} AudioNotice */

/**
 * 바에 보이는 글. 스크롤로 줄인 바는 폭 320px에서 두 원형 단추 사이의 152px(홈 표시줄이 있는 아이폰은 148px)뿐이라, 문장을 두면 큰 글자에서 바 밖으로 넘친다
 * (사용자 결정 2026-12-27, 이슈 #1104). 화면 읽기 프로그램에 알리는 글은 아래의 문장이다.
 */
const OFFLINE_NOTICE_SHOWN = "오프라인 상태";

/** 화면 읽기 프로그램에 알리는 글. @type {Record<AudioNotice, string>} */
const AUDIO_NOTICE_TEXT = {
  offline: "인터넷에 연결하면 들을 수 있습니다.",
  unavailable: "오디오 파일을 준비 중입니다.",
};

// 연속 재생으로 넘어간 장의 mp3를 받지 못하면 화면은 그 앞 장에 머문다. 알리는 글만으로는 어느 장의 일인지 알 수 없으므로 그 장의
// 이름을 앞에 둔다(known-issues §118). 보이는 글에는 넣지 않는다(이슈 #1104). 두 글의 문구는 사용자 결정 2026-12-10이다.
/**
 * Does the last syllable end in a final consonant? A copy of helpers.js `hasBatchim`: this block runs alone in the unit
 * test's vm, with no imports.
 * @param {string} word
 */
function endsInBatchim(word) {
  const code = word.charCodeAt(word.length - 1) - 0xac00;
  return code >= 0 && code < 11172 && code % 28 !== 0;
}

/**
 * The words announced to a screen reader. `name` is the chapter whose mp3 failed when it is not the one the bar was drawn for, else null.
 * @param {AudioNotice} notice @param {string | null} name
 * @returns {string}
 */
function noticeText(notice, name) {
  if (!name) return AUDIO_NOTICE_TEXT[notice];
  if (notice === "unavailable") return `${name} ${AUDIO_NOTICE_TEXT.unavailable}`;
  return `${name}${endsInBatchim(name) ? "은" : "는"} ${AUDIO_NOTICE_TEXT.offline}`;
}

const AUDIO_MANIFEST_URL = "/data/audio-manifest-v2.json"; // 16-hex hashes; only the keys are read here (ADR-021 §2)
// On a Wi-Fi with no internet a request can hang for a long time; past this, treat the server as unreachable.
const NETWORK_WAIT_MS = 5000;

/**
 * Key of a chapter's mp3 in the audio manifest's entries. Chapter 0 is a book's prologue (`sir-0`).
 * @param {string} bookId @param {number} chapter
 */
function audioManifestKey(bookId, chapter) {
  return `audio/${bookId}-${chapter}.mp3`;
}

/**
 * fetch() that gives up after NETWORK_WAIT_MS, or as soon as `signal` aborts (the player was torn down). `read` takes
 * what it needs from the response, the body included, inside that same window: fetch() settles once the headers are in,
 * and a server that then stalls mid-body kept a body read waiting past the limit, and past leaving the chapter
 * (PR #520 review).
 * @template T
 * @param {string} url @param {RequestInit} init @param {AbortSignal} signal
 * @param {(res: Response) => Promise<T> | T} read
 * @returns {Promise<T>}
 */
async function _fetchWithin(url, init, signal, read) {
  const ctl = new AbortController();
  const stop = () => ctl.abort();
  const timer = setTimeout(stop, NETWORK_WAIT_MS);
  if (signal.aborted) stop();
  else signal.addEventListener("abort", stop);
  try {
    return await read(await fetch(url, { ...init, signal: ctl.signal }));
  } finally {
    clearTimeout(timer);
    signal.removeEventListener("abort", stop);
  }
}

/**
 * Does the audio manifest list this mp3? sw.js keeps a copy of the manifest in its manifest cache and refreshes it on
 * every online start (manifest-sync fetches it at boot), so Cache Storage is read first and the answer never waits on
 * the network. The network is asked only when no cache holds it (first visit, or no service worker). Unreadable → false
 * (the bar goes, no notice).
 * @param {string} key @param {AbortSignal} signal @returns {Promise<boolean>}
 */
async function audioListed(key, signal) {
  /** @param {Response} res @returns {Promise<boolean>} */
  const lists = async (res) => {
    if (!res.ok) return false;
    const manifest = await res.json();
    const entries = manifest && manifest.entries;
    return typeof entries === "object" && entries !== null && Object.prototype.hasOwnProperty.call(entries, key);
  };
  try {
    /** @type {Response | undefined} */
    let cached;
    try {
      cached = await caches.match(AUDIO_MANIFEST_URL);
    } catch { /* no Cache Storage (insecure context, some private modes): ask the network */ }
    return cached ? await lists(cached) : await _fetchWithin(AUDIO_MANIFEST_URL, {}, signal, lists);
  } catch {
    return false;
  }
}

/**
 * Is the mp3 saved on this device? Looks it up in Cache Storage as sw.js does before playing it; ignoreVary so a
 * response stored with a Vary header still counts as saved. Unreadable → false.
 * @param {string} src @returns {Promise<boolean>}
 */
async function audioStored(src) {
  try {
    return !!(await caches.match(src, { ignoreVary: true }));
  } catch {
    return false;
  }
}

/**
 * Can the app reach its server right now? navigator.onLine is false only when the device has no network at all; it
 * stays true on a Wi-Fi with no internet, so the server is asked. A HEAD request skips the service worker (sw.js handles
 * GET only), and any HTTP answer, 404 included, means the network works.
 * @param {string} src @param {AbortSignal} signal @returns {Promise<boolean>}
 */
async function serverReachable(src, signal) {
  if (navigator.onLine === false) return false;
  try {
    return await _fetchWithin(src, { method: "HEAD", cache: "no-store" }, signal, () => true);   // any answer will do
  } catch {
    return false;
  }
}

/**
 * Pick the notice for a chapter whose mp3 failed to load. Never rejects.
 * @param {string} src  the mp3 path the player requested
 * @param {string} key  its manifest key (audioManifestKey)
 * @param {AbortSignal} signal  the player's signal; leaving the chapter cancels the pending requests
 * @returns {Promise<AudioNotice>}
 */
async function audioErrorNotice(src, key, signal) {
  if (!(await audioListed(key, signal))) return "unavailable"; // no recording for this chapter: connecting will not help
  if (await audioStored(src)) return "unavailable"; // the saved file itself failed: connecting will not help either
  return (await serverReachable(src, signal)) ? "unavailable" : "offline";
}
// ── END AUDIO_ERROR_NOTICE ──

/** Take the drawn bar's listeners off the player. */
function _unbindBar() {
  if (_barController) { _barController.abort(); _barController = null; }
  _paintBarTimer = null;
}

/**
 * @returns {string | null} the timer's minutes left as the bar shows them (「28분」), or null while it is off. Once its
 * time is up they count to the end of the chapter playing (audio-engine.js `sleepTimerLeftSec`).
 */
function timerLeft() {
  const sec = sleepTimerLeftSec();
  return sec === null ? null : timerMinutes(sec);
}

function _paintTimers() {
  _paintBarTimer?.();
  drawSheetTimer();
}

// The engine reports every change of the timer (audio-engine.js `_timerChanged`): the bar and the sheet follow it, and
// a ticker redraws them every second while it is on (after the time is up, the time left follows the playhead and the
// speed). A choice in the sheet is announced there; leaving the chapter screen turns the timer off without a word; the
// stop at the end of the chapter heard when the time came is announced here (설계 continuous-audio §4). When the screen
// follows the player to the next chapter, the router has just announced that chapter's title: the stop is said after it
// in the same announcement, which would otherwise replace it (ADR-073 §4).
window.addEventListener("audio-timer", (e) => {
  const { endsAt, reason, title } =
    /** @type {CustomEvent<{ endsAt: number | null, reason: string, title: string | null }>} */ (e).detail;
  if (endsAt !== null && _timerTicker === null) _timerTicker = setInterval(_paintTimers, 1000);
  if (endsAt === null && _timerTicker !== null) { clearInterval(_timerTicker); _timerTicker = null; }
  _paintTimers();
  const stopped = "타이머가 끝나 재생을 멈췄습니다.";
  if (reason === "stopped") announce(title ? `${title}. ${stopped}` : stopped);
});

// ── The title row's headphone button and position line (ADR-100 §2, §3) ──

const $pageTitle = _$("page-title");

// Whether keyboard focus was last given to the headphone button. Drawing a chapter clears the title row (views.js) and
// takes the focused button with it, which drops focus to <body> without a focus event anywhere: the new button takes it
// back (WCAG 2.4.3), as the bar's controls do (focusedBarControl).
let _headphoneHadFocus = false;
document.addEventListener("focusin", (e) => {
  _headphoneHadFocus = e.target instanceof Element && e.target.classList.contains("title-audio-btn");
});
// A press elsewhere moves the user on, also on text that takes no focus (focus goes to <body> with no focusin).
document.addEventListener("pointerdown", (e) => {
  if (!(e.target instanceof Element && e.target.closest(".title-audio-btn"))) _headphoneHadFocus = false;
}, true);

/**
 * Put the headphone button at the title row's left end (ADR-097 §2, ADR-100 §2), once per drawn title: the large layout's
 * way to show and hide the player. CSS hides it on the small layout, where the bar does that.
 */
function _ensureHeadphone() {
  if ($pageTitle.querySelector(":scope > .title-audio-btn")) return;
  const icon = headerIcon(HEADER_ICON_PATHS.headphones);
  const btn = el("button", {
    className: "title-start title-audio-btn", type: "button", "aria-label": "플레이어",
    "aria-controls": "audio-sheet", "aria-expanded": "false",
  }, icon);
  btn.addEventListener("click", toggleLargePlayer);
  $pageTitle.prepend(btn);
  const active = document.activeElement;
  if (_headphoneHadFocus && (!active || active === document.body)) btn.focus({ preventScroll: true });
  // The title row keeps its middle clear of its ends (views.js fitTopBar): measure it with the button.
  window.applyTitleCompactness?.();
}

/** Take the headphone button and the position line off the title row: no chapter plays here. */
function _dropHeadphone() {
  const btn = $pageTitle.querySelector(":scope > .title-audio-btn");
  if (btn) { btn.remove(); window.applyTitleCompactness?.(); }
  $pageTitle.classList.remove("audio-started");
  $pageTitle.style.removeProperty("--audio-fill");
}

/** @param {string} [why]  for the play log (audio-engine.js `detach`); leaving the chapter screen unless told otherwise */
function hideAudioBar(why) {
  // The sheet shows the player this empties.
  closePlayerSheet();
  _unbindBar();
  detach(why);
  $audioBar.hidden = true;
  clearNode($audioBar);
  _dropHeadphone();
}

/**
 * Does keyboard focus sit on the player: the bar, the sheet (the large layout's player) or the headphone button?
 * @returns {boolean}
 */
function playerHasFocus() {
  const active = document.activeElement;
  return !!active && active !== document.body
    && (!!active.closest("#audio-bar, #audio-sheet") || active.classList.contains("title-audio-btn"));
}

/**
 * Focus the main content, the skip link's target: where focus goes when the player it was on goes with no notice in its
 * place (WCAG 2.4.3, known-issues §117).
 */
function focusMain() {
  const main = document.getElementById("app");
  if (!main) return;
  if (!main.hasAttribute("tabindex")) main.tabIndex = -1;
  main.focus({ preventScroll: true });
}

/** @param {string} bookId @param {number} chapter */
function showAudioPlayer(bookId, chapter) {
  if (!loadAudioShow() || !bookHasAudio(bookId, getBooksCache())) {
    // 전례시편과 송가로 옮겨도 바에 있던 키보드 포커스가 페이지 처음으로 가지 않게 한다(아래 목록에 없는 장과 같다).
    const hadFocus = playerHasFocus();
    hideAudioBar();
    if (hadFocus) focusMain();
    return;
  }
  // 재생 모듈이 오디오 목록을 이미 읽었으면(처음 재생할 때 읽는다) 목록에 없는 장(토비트, 느헤미야 6장)은 바를 그리지 않는다.
  // 그려 두고 mp3 오류를 기다리면 바와 헤드폰 단추가 잠깐 보였다가 사라진다(구현하며 정함 2026-12-24, ADR-016 D4). 읽기 전이면
  // 지금처럼 그리고 오류가 숨긴다. 장을 열 때 목록을 읽기 시작하지 않는 것은, 장이 끝날 때 목록을 기다리는 경우(known-issues §116)의
  // 차례를 바꾸지 않으려는 것이다.
  const keys = knownAudioKeys();
  if (keys && !keys.has(audioManifestKey(bookId, chapter))) {
    const hadFocus = playerHasFocus();
    hideAudioBar("녹음이 없는 장");
    if (hadFocus) focusMain();
    return;
  }
  // Off first: letting go of another chapter pauses it, and this bar must not announce that pause.
  _unbindBar();
  attach(bookId, chapter);
  // attach() always leaves a chapter in the player.
  const audio = /** @type {HTMLAudioElement} */ (element());
  _barController = new AbortController();
  const { signal } = _barController;
  // The bar is also redrawn without the user doing anything: when the screen follows the player to the next chapter
  // (ADR-073 §3), or the same chapter is drawn again. The control that held keyboard focus gets it back in the new bar
  // below; removing it would drop focus to the start of the page (WCAG 2.4.3).
  const focused = focusedBarControl();
  clearNode($audioBar);

  // Build player UI. The player may be playing already (the same chapter drawn again), so the bar starts from its
  // state.
  const container = el("div", { className: "audio-player" });

  const playing = !audio.paused;
  const playBtn = el("button", {
    className: "audio-play-btn",
    "aria-label": playing ? "일시정지" : "재생",
  });
  const playIcon = el("span", { className: playing ? "audio-icon-pause" : "audio-icon-play", "aria-hidden": "true" });
  playBtn.appendChild(playIcon);

  // The rest of the bar is one button that opens the player sheet (ADR-100 §1): the progress line, which only shows the
  // position (moving it is the sheet's). The chapter's name, the time and the timer are not drawn; the button's name reads
  // them (openLabel).
  const line = el("span", { className: "audio-line", "aria-hidden": "true" });
  const openBtn = el("button", { className: "audio-open-btn", type: "button" }, line);
  openBtn.addEventListener("click", () => openPlayerSheet(openBtn));

  container.appendChild(playBtn);
  container.appendChild(openBtn);

  playBtn.addEventListener("click", toggle);

  // Only the user's play and pause are announced: not the ones the engine makes moving on to the next chapter
  // (audio-engine.js `advancing`), nor the pause the browser makes at a chapter's end (`ended` is already true), which is
  // announced at `ended` only when the player stops there.
  audio.addEventListener("play", () => {
    playBtn.setAttribute("aria-label", "일시정지");
    if (!advancing()) announce("재생");
  }, { signal });

  audio.addEventListener("playing", () => {
    playIcon.className = "audio-icon-pause";
  }, { signal });

  audio.addEventListener("waiting", () => {
    playIcon.className = "audio-icon-loading";
  }, { signal });

  audio.addEventListener("pause", () => {
    playIcon.className = "audio-icon-play";
    playBtn.setAttribute("aria-label", "재생");
    // The timer's stop is announced as such (the `audio-timer` listener above).
    if (!audio.ended && !advancing() && !pausedByTimer()) announce("일시정지");
  }, { signal });

  // Runs after the engine's own `ended` listener, which was added when the player was made: by now it has either started
  // the next chapter or left the player stopped, by the timer or not.
  audio.addEventListener("ended", () => {
    if (!advancing() && !pausedByTimer()) announce("일시정지");
  }, { signal });

  // The chapter's name is read from the player, not from the chapter this bar was drawn for: when the next chapter's
  // text cannot be loaded the screen stays on the chapter before, and the bar still names the one playing (설계 §3).
  /** @type {string | null} */
  let name = null;
  function paintName() {
    const at = spot();
    name = at ? chapterName(at) : null;
  }
  function paintLabel() {
    openBtn.setAttribute("aria-label", openLabel(name, audio.currentTime, timerLeft()));
  }
  // The timer's minutes left are in the button's name. It follows unless the button has focus (paintTime below).
  _paintBarTimer = () => {
    if (document.activeElement !== openBtn) paintLabel();
  };
  // audio-engine.js moves a resumed chapter to its saved place on loadedmetadata before these run.
  /** @param {Event} [e] */
  function paintTime(e) {
    const { currentTime, duration } = audio;
    const fill = `${isFinite(duration) && duration > 0 ? (currentTime / duration) * 100 : 0}%`;
    line.style.setProperty("--fill", fill);
    // The large layout's title row shows the position under it once the chapter has played (ADR-100 §3).
    $pageTitle.style.setProperty("--audio-fill", fill);
    $pageTitle.classList.toggle("audio-started", currentTime > 0);
    // A focused button whose name changes is read again by some screen readers: while it has focus, the name keeps the
    // time it had when focus came (set on focus below) and follows the player again once focus leaves.
    if (e?.type !== "timeupdate" || document.activeElement !== openBtn) paintLabel();
  }
  openBtn.addEventListener("focus", paintLabel);
  openBtn.addEventListener("blur", paintLabel);
  audio.addEventListener("loadstart", () => {
    paintName();
    paintTime();
    // The timer's stop puts the next chapter in paused (ADR-073 §4), and the new mp3 drops the `pause` event of the
    // pause() just before it: show the play button here.
    if (audio.paused) {
      playIcon.className = "audio-icon-play";
      playBtn.setAttribute("aria-label", "재생");
    }
  }, { signal });
  audio.addEventListener("loadedmetadata", paintTime, { signal });
  audio.addEventListener("timeupdate", paintTime, { signal });
  paintName();
  paintTime();
  _paintBarTimer();

  // Error: the mp3 did not load (preload="metadata" fetches it when the chapter opens, before any play). Find out why,
  // then replace the player with the offline notice or take the bar away (showAudioUnavailable).
  function showNotice() {
    // The chapter in the player, which may not be the one this bar was drawn for: continuous playback puts the next
    // chapter in the player before the screen follows (ADR-073 §3), and that chapter's mp3 is the one that failed.
    const failed = spot() ?? { bookId, chapter };
    const src = mp3Path(failed);
    // Read now: detach() below empties the player.
    const stoppedPlay = playAsked();
    audioErrorNotice(src, audioManifestKey(failed.bookId, failed.chapter), signal).then((notice) => {
      // Leaving the chapter or turning the player off while the checks ran aborted this signal; this chapter's notice
      // must not replace the bar the next chapter has built.
      if (signal.aborted) return;
      _unbindBar();
      detach("mp3 오류 안내");
      // The screen still shows the chapter this bar was drawn for: name the one that failed (known-issues §118).
      const moved = failed.bookId !== bookId || failed.chapter !== chapter;
      showAudioUnavailable(notice, stoppedPlay, moved ? chapterName(failed) : null);
    });
  }
  audio.addEventListener("error", showNotice, { signal });

  $audioBar.appendChild(container);
  $audioBar.hidden = false;
  _ensureHeadphone();
  // preventScroll: the chapter decides its own scroll (its top, or the verse to resume).
  if (focused) /** @type {HTMLElement | null} */ (container.querySelector(`.${focused}`))?.focus({ preventScroll: true });
  // The large layout's player shows unless the user hid it (ADR-100 §2); an open one shows the chapter now in the player.
  syncLargePlayer();
  drawPlayerSheet();
  // The player outlives the bar: an error that came before this bar was drawn (a check the redraw cut short) is
  // already on it and will not fire again.
  if (audio.error) showNotice();
}

/**
 * The player is gone for this chapter: the offline notice takes the bar's place, any other reason takes the bar away
 * (ADR-016 D4).
 * @param {AudioNotice} notice
 * @param {boolean} [stoppedPlay]  the mp3 failed after the chapter was asked to play (audio-engine.js `playAsked`)
 * @param {string | null} [name]  the failed chapter's name when it is not the chapter on screen (noticeText)
 */
function showAudioUnavailable(notice, stoppedPlay = false, name = null) {
  const text = noticeText(notice, name);
  // Keyboard focus on the controls this removes goes to the notice, or to the main content when no notice shows, not to
  // the start of the page (WCAG 2.4.3, known-issues §117).
  const hadFocus = playerHasFocus();
  // Nothing is left to play: the sheet (the large layout's player) and the headphone button go before the bar becomes the
  // notice, which the large layout shows in the player's first place (ADR-100 §2).
  closePlayerSheet();
  _dropHeadphone();
  clearNode($audioBar);
  if (notice === "offline") {
    const msg = el("p", { className: "audio-unavailable" });
    msg.appendChild(el("span", { className: "audio-unavailable-icon", "aria-hidden": "true" }));
    msg.appendChild(document.createTextNode(` ${OFFLINE_NOTICE_SHOWN}`));
    $audioBar.appendChild(msg);
    $audioBar.hidden = false;
    if (hadFocus) {
      msg.tabIndex = -1;
      msg.focus({ preventScroll: true });
    }
  } else {
    // 「오디오 파일을 준비 중입니다.」는 보이지 않고 바를 숨긴다(사용자 결정 2026-12-24, 이슈 #1180). 전례시편과 송가처럼
    // 헤드폰 단추도 바도 없는 장이 된다.
    $audioBar.hidden = true;
    if (hadFocus) focusMain();
  }
  // 듣던 소리나 기다리던 소리(누른 재생, 다음 장으로 넘어간 재생)가 이 오류로 멈췄으면 화면 읽기 프로그램에도 알린다(WCAG
  // 4.1.3). 연속 재생으로 넘어간 장이면 아무것도 누르지 않았는데 소리가 멈춘다. 바를 숨기는 경우에도 알린다. 컨트롤과 헤드폰
  // 단추가 사라지기만 하면 왜 멈췄는지 들을 길이 없다(Claude 판단 2026-12-24, ADR-016 「검토한 대안」 K). 장을 열며 미리 받다가
  // 실패한 것은 알리지 않는다. 알리는 칸이 하나라 라우터가 알린 장 제목이나 업데이트 안내를 덮어쓰기 때문이다(2026-12-09).
  if (stoppedPlay) announce(text);
}

// Live-toggle the audio player from the settings popover. Off: tear it down
// so the FAB's audio-bar CSS sibling rule drops it back to the lower default
// position. On: rebuild for the chapter currently in view (no-op on non-chapter
// routes — next chapter navigation will pick the toggle up via showAudioPlayer).
/** @param {boolean} on */
function applyAudioShow(on) {
  if (!on) { hideAudioBar("오디오북 끔"); return; }
  // Upward edge: parsePath lives in views.js (PR5 → routing.js). Read
  // it through the facade to keep this module free of an import cycle.
  const parsed = window.parsePath();
  if (parsed.view === "chapter") showAudioPlayer(parsed.bookId, parsed.chapter);
  else if (parsed.view === "prologue") showAudioPlayer(parsed.bookId, 0);
}

// ── Window facade ──
// External callers stay on window (out of ADR-034 PR1 scope, migrate when those
// modules are touched): search.js / settings-ui.js / bookmark.js call
// hideAudioBar; settings-ui.js / state-machine.js call applyAudioShow; app.js's
// spacebar play/pause handler reads getCurrentAudio and presses toggleAudio, the
// bar's own play button (audio-engine.js `toggle`).
window.hideAudioBar = hideAudioBar;
window.applyAudioShow = applyAudioShow;
window.getCurrentAudio = () => element();
window.toggleAudio = toggle;

// In-module callers (views.js renderChapter / renderPrologue / route)
// receive these as explicit ESM imports.
export { showAudioPlayer, hideAudioBar, applyAudioShow };
