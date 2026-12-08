// @ts-check
"use strict";

// 오디오 시험 화면 — dev 전용, 버리는 시험(2026-12-08)
// 연속 재생과 타이머를 설계하기 전에, 실제 아이폰의 잠긴 화면에서 두 가지를 확인한다(사용자 요청 2026-12-08).
//   시험 1: 플레이어 하나로 장이 끝나면 다음 장을 이어서 재생하는지. 다음 장의 mp3는 앞 장을 재생하는 동안 미리 받는다.
//           타이머가 지나면 듣던 장을 끝까지 듣고 멈춘다(타이머의 「나」 방식).
//   시험 2: 같은 연속 재생을 소리 크기를 줄이는 경로(Web Audio)로 보내도 잠긴 화면에서 소리가 나는지, 타이머가 되면 30초
//           동안 소리를 줄이며 멈추는지(「가」 방식). 아이폰은 플레이어의 소리 크기(`volume`)를 바꾸지 못한다(MDN 호환성 자료).
// 시험이 끝나면 이 파일, 설정의 단추(settings-ui.js와 css/style.css의 한 줄), sw.js 목록의 한 줄, 주제 문서의 한 줄을 지운다.
// 앱의 플레이어(audio-player.js)와 섞지 않는다.
//
// How it works, in the terms the real feature would use:
//   - One <audio> element for the whole run. At `ended` it gets the next chapter's src and play() is called on it again:
//     iOS refuses play() on an element created while the screen is locked, so the app's per-chapter `new Audio()`
//     (audio-player.js) cannot be the shape of continuous play. Whether this same-element hand-off survives a locked
//     screen is the first thing the log answers (the play() promise of every hand-off is logged).
//   - The next chapter's mp3 is fetched once the current one is playing. The request goes through sw.js like the
//     player's own, so the file lands in the audio cache (ADR-016) and the next src is answered from it.
//   - Run 2 builds the AudioContext in the button's click (a user gesture) and schedules the fade on the audio clock right
//     away (setValueAtTime + linearRampToValueAtTime), so the fade itself needs no script while the screen is locked.
//     Script pauses the element once the fade's end has passed by the wall clock, checked on `timeupdate` and on a 1 s
//     interval; the log then shows the gain at that moment, so a fade the audio clock did not run is visible.
//   - Every event goes to a log with wall-clock time, saved to localStorage on each line, so it survives the lock and a
//     reload. A heartbeat every 15 s shows, by its gaps, when the page was not running.

import { loadBooks } from "./data-fetch.js";

/** @typedef {import("../types.js").BookEntry} BookEntry */
/** @typedef {{ bookId: string, chapter: number }} Spot */
/**
 * @typedef {Object} Run
 * @property {1 | 2} kind
 * @property {HTMLAudioElement} audio  the one element of the run
 * @property {Spot} spot  the chapter loaded now
 * @property {AudioContext | null} ctx  run 2 only
 * @property {GainNode | null} gain  run 2 only
 * @property {number} startedAt  Date.now() at the press
 * @property {number} timerAt  Date.now() when the timer is up (run 1: stop at that chapter's end; run 2: start the fade); 0 = no timer
 * @property {boolean} fadeLogged  run 2: the fade's start time was logged
 * @property {AbortController} stop  aborts every listener and fetch of the run
 * @property {number} errors  load errors in a row
 * @property {boolean} lead  the first chapter still has to seek to LEAD_SEC before its end
 * @property {string} prefetchedFor  `src` of the chapter whose next chapter was already fetched
 * @property {ReturnType<typeof setInterval> | undefined} beat
 * @property {ReturnType<typeof setInterval> | undefined} fadeCheck
 */

const { el } = window.appHelpers;

const LOG_KEY = "bible-audio-test-log";
const LOG_MAX = 600;
/** The first chapter starts this far before its end, so the first hand-off comes soon after the screen is locked. */
const LEAD_SEC = 20;
const FADE_SEC = 30;
const BEAT_MS = 15000;
const TIMER_CHOICES = [0, 1, 2, 3, 5, 10, 30];
const TIMER_DEFAULT = 2;

/** @type {string[]} */
let logLines = [];
/** @type {Run | null} */
let run = null;

// ── Panel ── built on the first open and kept; closing stops the run.
/** @type {HTMLElement | null} */
let $panel = null;
/** @type {HTMLTextAreaElement | null} */
let $log = null;
/** @type {HTMLElement | null} */
let $status = null;
/** @type {import("../types.js").OverlayController | null} */
let overlay = null;

/** @param {number} n */
const pad = (n) => String(n).padStart(2, "0");
/** @param {number} ms */
const clock = (ms) => { const d = new Date(ms); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
/** @param {number} sec */
const mmss = (sec) => (Number.isFinite(sec) ? `${Math.floor(sec / 60)}:${pad(Math.floor(sec % 60))}` : "?");

/** @param {string} msg */
function log(msg) {
  logLines.push(`${clock(Date.now())} ${msg}`);
  if (logLines.length > LOG_MAX) logLines = logLines.slice(-LOG_MAX);
  try { localStorage.setItem(LOG_KEY, JSON.stringify(logLines)); } catch { /* full or blocked: the panel still shows it */ }
  if ($log) { $log.value = logLines.join("\n"); $log.scrollTop = $log.scrollHeight; }
}

/** @returns {string[]} */
function loadLog() {
  try {
    const v = JSON.parse(localStorage.getItem(LOG_KEY) || "[]");
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : [];
  } catch {
    return [];
  }
}

/** @param {string} text */
function setStatus(text) {
  if ($status) $status.textContent = text;
}

/** @param {Spot} s */
const srcOf = (s) => `/data/audio/${s.bookId}-${s.chapter}.mp3`;

/** @param {readonly BookEntry[]} books @param {Spot} s */
function nameOf(books, s) {
  const b = books.find((x) => x.id === s.bookId);
  return `${b ? b.name_ko : s.bookId} ${s.chapter}장`;
}

/**
 * The chapter one step after (or before) `spot`, in the order of books.json, leaving out the books with no recordings
 * (전례시편과 송가). Null past either end.
 * @param {readonly BookEntry[]} books @param {Spot} spot @param {1 | -1} step
 * @returns {Spot | null}
 */
function stepChapter(books, spot, step) {
  const list = books.filter((b) => b.division !== "liturgical");
  const i = list.findIndex((b) => b.id === spot.bookId);
  if (i < 0) return null;
  const ch = spot.chapter + step;
  if (ch >= 1 && ch <= list[i].chapter_count) return { bookId: spot.bookId, chapter: ch };
  const next = list[i + step];
  return next ? { bookId: next.id, chapter: step === 1 ? 1 : next.chapter_count } : null;
}

function standalone() {
  return /** @type {any} */ (navigator).standalone === true || matchMedia("(display-mode: standalone)").matches;
}

// ── Run ──

/** @param {Run} r @param {string} why */
function play(r, why) {
  if (r.ctx && r.ctx.state !== "running") {
    const ctx = r.ctx;
    ctx.resume().then(() => log(`AudioContext 다시 시작(${why}): ${ctx.state}`), (e) => log(`AudioContext 다시 시작 실패(${why}): ${e}`));
  }
  r.audio.play().then(
    () => log(`play() 성공(${why})`),
    (e) => log(`play() 거절(${why}): ${e && e.name ? e.name : e}`),
  );
}

/** @param {Run} r @param {readonly BookEntry[]} books @param {Spot} spot */
function load(r, books, spot) {
  r.spot = spot;
  r.audio.src = srcOf(spot);
  log(`장 불러오기: ${nameOf(books, spot)}`);
  setStatus(`시험 ${r.kind} 진행 중: ${nameOf(books, spot)}`);
  const ms = navigator.mediaSession;
  if (ms && typeof MediaMetadata === "function") {
    try {
      ms.metadata = new MediaMetadata({ title: nameOf(books, spot), artist: "공동번역성서", album: `오디오 시험 ${r.kind}` });
    } catch { /* metadata is a nicety here */ }
  }
}

/** @param {Run} r @param {readonly BookEntry[]} books @param {1 | -1} step @param {string} why */
function go(r, books, step, why) {
  const next = stepChapter(books, r.spot, step);
  if (!next) { stopRun(step === 1 ? "마지막 장이 끝남" : "첫 장에서 앞 장이 없음"); return; }
  load(r, books, next);
  play(r, why);
}

/**
 * Fetch the chapter after the current one so that its src is answered from the audio cache. Logs whether it was already
 * saved, how long the download took, and whether sw.js kept it.
 * @param {Run} r @param {readonly BookEntry[]} books
 */
async function prefetchNext(r, books) {
  const next = stepChapter(books, r.spot, 1);
  if (!next) return;
  const src = srcOf(next);
  try {
    if (await caches.match(src, { ignoreVary: true })) { log(`다음 장 미리 받기: 이미 기기에 있음(${nameOf(books, next)})`); return; }
  } catch { /* no Cache Storage: fetch it anyway */ }
  const t = Date.now();
  try {
    const res = await fetch(src, { signal: r.stop.signal });
    if (!res.ok) { log(`다음 장 미리 받기 실패: HTTP ${res.status}`); return; }
    const size = (await res.blob()).size;
    log(`다음 장 미리 받기 끝: ${nameOf(books, next)}, ${(size / 1e6).toFixed(1)}MB, ${((Date.now() - t) / 1000).toFixed(1)}초`);
    // sw.js stores its copy in waitUntil after answering; give it a moment before looking.
    setTimeout(() => {
      caches.match(src, { ignoreVary: true })
        .then((hit) => log(`다음 장 저장 확인: ${hit ? "기기에 있음" : "기기에 없음"}`), () => log("다음 장 저장 확인: 캐시를 읽지 못함"));
    }, 3000);
  } catch (e) {
    if (!r.stop.signal.aborted) log(`다음 장 미리 받기 실패: ${e}`);
  }
}

/** @param {Run} r @param {readonly BookEntry[]} books */
function beat(r, books) {
  if (run !== r) return;
  const a = r.audio;
  const parts = [
    `${a.paused ? "멈춤" : "재생 중"}: ${nameOf(books, r.spot)} ${mmss(a.currentTime)} / ${mmss(a.duration)}`,
    `시작 뒤 ${mmss((Date.now() - r.startedAt) / 1000)}`,
  ];
  if (r.ctx && r.gain) parts.push(`소리 크기 ${r.gain.gain.value.toFixed(2)}, 오디오 시계 ${mmss(r.ctx.currentTime)}(${r.ctx.state})`);
  parts.push(`화면 ${document.visibilityState === "visible" ? "보임" : "가려짐"}`);
  log(parts.join(", "));
}

/** Run 2: log the fade's start by the wall clock, and stop once its end has passed. @param {Run} r */
function checkFade(r) {
  if (run !== r || !r.ctx || !r.gain || !r.timerAt) return;
  const now = Date.now();
  if (!r.fadeLogged && now >= r.timerAt) {
    r.fadeLogged = true;
    log(`소리 줄이기 시작 시각(시계): 소리 크기 ${r.gain.gain.value.toFixed(2)}, 오디오 시계 ${mmss(r.ctx.currentTime)}(${r.ctx.state})`);
  }
  const end = r.timerAt + FADE_SEC * 1000;
  if (now >= end + 1000) {
    log(`소리 줄이기 끝(시계, ${((now - end) / 1000).toFixed(0)}초 늦게 확인): 소리 크기 ${r.gain.gain.value.toFixed(2)}, 오디오 시계 ${mmss(r.ctx.currentTime)}(${r.ctx.state})`);
    stopRun("타이머: 소리를 줄인 뒤 멈춤");
  }
}

/**
 * @param {1 | 2} kind @param {readonly BookEntry[]} books @param {Spot} spot @param {boolean} lead @param {number} timerMin
 */
function startRun(kind, books, spot, lead, timerMin) {
  stopRun("새 시험을 시작함");
  window.hideAudioBar?.(); // the app's own player must not play over the test
  // Everything up to play() runs inside the click: iOS needs the user's gesture for both play() and the AudioContext.
  const audio = new Audio();
  audio.preload = "auto";
  const stop = new AbortController();
  const { signal } = stop;
  const now = Date.now();
  /** @type {Run} */
  const r = {
    kind, audio, spot, ctx: null, gain: null, startedAt: now, timerAt: timerMin > 0 ? now + timerMin * 60000 : 0,
    fadeLogged: false, stop, errors: 0, lead, prefetchedFor: "", beat: undefined, fadeCheck: undefined,
  };
  run = r;
  log(`── 시험 ${kind} 시작: ${nameOf(books, spot)}${lead ? `, 끝 ${LEAD_SEC}초 전부터` : ""}, 타이머 ${timerMin > 0 ? `${timerMin}분(${clock(r.timerAt)})` : "없음"}`);
  log(`환경: 홈 화면 앱 ${standalone() ? "예" : "아니오"}, 서비스 워커 ${navigator.serviceWorker?.controller ? "있음" : "없음"}, ${navigator.userAgent}`);

  if (kind === 2) {
    /** @type {any} */
    const session = /** @type {any} */ (navigator).audioSession;
    if (session) {
      try { session.type = "playback"; log(`audioSession.type: ${session.type}`); } catch (e) { log(`audioSession 설정 실패: ${e}`); }
      try { session.addEventListener("statechange", () => log(`audioSession 상태: ${session.state}`), { signal }); } catch { /* no events */ }
    } else {
      log("audioSession 없음(iOS 16.4 아래이거나 Safari가 아님)");
    }
    /** @type {typeof AudioContext} */
    const AC = window.AudioContext || /** @type {any} */ (window).webkitAudioContext;
    const ctx = new AC();
    const gain = ctx.createGain();
    ctx.createMediaElementSource(audio).connect(gain).connect(ctx.destination);
    r.ctx = ctx;
    r.gain = gain;
    ctx.addEventListener("statechange", () => log(`AudioContext 상태: ${ctx.state}, 오디오 시계 ${mmss(ctx.currentTime)}`), { signal });
    log(`AudioContext 만듦: ${ctx.state}`);
    if (r.timerAt) {
      // Scheduled now on the audio clock, so no script has to run when the fade starts.
      const t0 = ctx.currentTime;
      const delay = timerMin * 60;
      gain.gain.setValueAtTime(1, t0);
      gain.gain.setValueAtTime(1, t0 + delay);
      gain.gain.linearRampToValueAtTime(0, t0 + delay + FADE_SEC);
      log(`소리 줄이기 예약: 오디오 시계 ${mmss(t0 + delay)}부터 ${FADE_SEC}초 동안(시계로 ${clock(r.timerAt)})`);
      r.fadeCheck = setInterval(() => checkFade(r), 1000);
    }
  }

  audio.addEventListener("loadedmetadata", () => {
    log(`길이: ${mmss(audio.duration)}`);
    if (r.lead && Number.isFinite(audio.duration) && audio.duration > LEAD_SEC + 1) audio.currentTime = audio.duration - LEAD_SEC;
    r.lead = false;
  }, { signal });
  audio.addEventListener("playing", () => {
    r.errors = 0;
    log("재생 시작됨(playing)");
    if (r.prefetchedFor !== audio.src) { r.prefetchedFor = audio.src; prefetchNext(r, books); }
  }, { signal });
  audio.addEventListener("pause", () => { if (!audio.ended) log("일시정지됨(pause)"); }, { signal });
  audio.addEventListener("waiting", () => log("기다림(waiting)"), { signal });
  audio.addEventListener("stalled", () => log("받기 멈춤(stalled)"), { signal });
  audio.addEventListener("timeupdate", () => checkFade(r), { signal });
  audio.addEventListener("ended", () => {
    log(`장 끝: ${nameOf(books, r.spot)}, 화면 ${document.visibilityState === "visible" ? "보임" : "가려짐"}`);
    if (r.kind === 1 && r.timerAt && Date.now() >= r.timerAt) { stopRun("타이머: 시간이 지나 장 끝에서 멈춤"); return; }
    go(r, books, 1, "다음 장으로 넘어감");
  }, { signal });
  audio.addEventListener("error", () => {
    log(`불러오기 오류: ${audio.error ? `code ${audio.error.code}` : "알 수 없음"} (${nameOf(books, r.spot)})`);
    if (++r.errors >= 3) { stopRun("오류가 세 번 이어짐"); return; }
    go(r, books, 1, "오류로 다음 장");
  }, { signal });

  document.addEventListener("visibilitychange", () => log(`화면 ${document.visibilityState === "visible" ? "다시 보임" : "가려짐"}`), { signal });
  window.addEventListener("pagehide", () => log("페이지 떠남(pagehide)"), { signal });
  window.addEventListener("pageshow", () => log("페이지 보임(pageshow)"), { signal });

  const ms = navigator.mediaSession;
  if (ms) {
    /** @type {Array<[MediaSessionAction, () => void]>} */
    const handlers = [
      ["play", () => { log("잠금 화면: 재생"); play(r, "잠금 화면"); }],
      ["pause", () => { log("잠금 화면: 일시정지"); audio.pause(); }],
      ["nexttrack", () => { log("잠금 화면: 다음 장"); go(r, books, 1, "잠금 화면 다음 장"); }],
      ["previoustrack", () => { log("잠금 화면: 앞 장"); go(r, books, -1, "잠금 화면 앞 장"); }],
    ];
    for (const [action, handler] of handlers) {
      try { ms.setActionHandler(action, handler); } catch { log(`잠금 화면 단추를 쓰지 못함: ${action}`); }
    }
  }

  r.beat = setInterval(() => beat(r, books), BEAT_MS);
  load(r, books, spot);
  play(r, "시작 단추");
}

/** @param {string} reason */
function stopRun(reason) {
  const r = run;
  if (!r) return;
  run = null;
  r.stop.abort();
  clearInterval(r.beat);
  clearInterval(r.fadeCheck);
  r.audio.pause();
  r.audio.removeAttribute("src");
  r.audio.load();
  if (r.ctx) r.ctx.close().catch(() => {});
  const ms = navigator.mediaSession;
  if (ms) {
    for (const action of /** @type {MediaSessionAction[]} */ (["play", "pause", "nexttrack", "previoustrack"])) {
      try { ms.setActionHandler(action, null); } catch { /* not offered */ }
    }
    ms.metadata = null;
  }
  log(`── 시험 ${r.kind} 멈춤: ${reason}`);
  setStatus(`멈춤: ${reason}`);
}

// ── Panel ──

/** @param {string} text */
const para = (text) => el("p", { className: "audio-test-text" }, text);

/** @param {HTMLElement} node @param {Partial<CSSStyleDeclaration>} style */
function styled(node, style) {
  Object.assign(node.style, style);
  return node;
}

/** @param {readonly BookEntry[]} books @returns {HTMLElement} */
function buildPanel(books) {
  const panel = styled(el("div", {
    className: "audio-test", role: "dialog", "aria-modal": "true", "aria-labelledby": "audio-test-title",
  }), {
    position: "fixed", inset: "0", zIndex: "1000", overflowY: "auto", overscrollBehavior: "contain",
    background: "var(--bg)", color: "var(--text)",
    padding: "max(1rem, env(safe-area-inset-top)) max(1rem, env(safe-area-inset-right)) max(1rem, env(safe-area-inset-bottom)) max(1rem, env(safe-area-inset-left))",
  });
  panel.hidden = true;

  const title = el("h2", { id: "audio-test-title" }, "오디오 시험 (dev 전용)");
  const closeBtn = el("button", { type: "button", className: "audio-test-close" }, "닫기");

  const bookSel = /** @type {HTMLSelectElement} */ (el("select", { id: "audio-test-book" }));
  for (const b of books.filter((x) => x.division !== "liturgical")) bookSel.appendChild(el("option", { value: b.id }, b.name_ko));
  bookSel.value = "gen";
  const chapterIn = /** @type {HTMLInputElement} */ (el("input", { id: "audio-test-chapter", type: "number", min: "1", value: "1", inputmode: "numeric" }));
  const leadIn = /** @type {HTMLInputElement} */ (el("input", { id: "audio-test-lead", type: "checkbox" }));
  leadIn.checked = true;
  const timerSel = /** @type {HTMLSelectElement} */ (el("select", { id: "audio-test-timer" }));
  for (const m of TIMER_CHOICES) timerSel.appendChild(el("option", { value: String(m) }, m > 0 ? `${m}분` : "없음"));
  timerSel.value = String(TIMER_DEFAULT);

  // The app's font size on the controls too: iOS zooms the page into a field whose text is under 16px.
  for (const c of [bookSel, chapterIn, timerSel]) styled(c, { font: "inherit", minHeight: "var(--touch-target, 44px)" });
  styled(leadIn, { width: "1.5rem", height: "1.5rem", verticalAlign: "middle" });
  const field = (/** @type {string} */ forId, /** @type {string} */ text, /** @type {HTMLElement} */ control) =>
    styled(el("p", {}, el("label", { for: forId }, text), " ", control), { margin: "0.5rem 0" });

  const btn = (/** @type {string} */ text) => styled(el("button", { type: "button" }, text), {
    display: "block", width: "100%", minHeight: "var(--touch-target, 44px)", margin: "0.5rem 0", font: "inherit",
  });
  const run1 = btn("시험 1 시작: 연속 재생");
  const run2 = btn("시험 2 시작: 소리를 줄이는 경로로 연속 재생");
  const stopBtn = btn("멈추기");
  const copyBtn = btn("기록 복사");
  const clearBtn = btn("기록 지우기");

  const status = el("p", { role: "status" }, "멈춤");
  $status = status;
  const logArea = /** @type {HTMLTextAreaElement} */ (el("textarea", { readonly: "", rows: "14", "aria-label": "시험 기록" }));
  styled(logArea, { display: "block", width: "100%", boxSizing: "border-box", fontFamily: "ui-monospace, monospace", fontSize: "0.75rem" });
  $log = logArea;

  /** @returns {[Spot, boolean, number]} */
  const choices = () => {
    const book = books.find((b) => b.id === bookSel.value);
    const max = book ? book.chapter_count : 1;
    const chapter = Math.min(max, Math.max(1, Math.floor(Number(chapterIn.value)) || 1));
    return [{ bookId: bookSel.value, chapter }, leadIn.checked, Number(timerSel.value)];
  };
  run1.addEventListener("click", () => startRun(1, books, ...choices()));
  run2.addEventListener("click", () => startRun(2, books, ...choices()));
  stopBtn.addEventListener("click", () => stopRun("멈추기 단추"));
  copyBtn.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(logLines.join("\n"));
      copyBtn.textContent = "복사됨 ✓";
    } catch {
      logArea.focus();
      logArea.select();
      copyBtn.textContent = "복사하지 못했습니다. 기록을 길게 눌러 복사하세요";
    }
    setTimeout(() => { copyBtn.textContent = "기록 복사"; }, 2500);
  });
  clearBtn.addEventListener("click", () => {
    logLines = [];
    try { localStorage.removeItem(LOG_KEY); } catch { /* blocked */ }
    logArea.value = "";
  });
  closeBtn.addEventListener("click", () => overlay?.close());

  panel.append(
    title,
    para("화면을 잠그고 들어 보는 시험입니다. 시작을 누른 뒤 화면을 잠그세요. 다 듣고 나면 앱을 열어 기록을 복사해 보내 주세요."),
    para("시험 1: 장이 끝나면 같은 플레이어로 다음 장을 이어서 재생합니다. 타이머가 지나면 듣던 장을 끝까지 듣고 멈춥니다."),
    para(`시험 2: 같은 연속 재생을 소리 크기를 줄일 수 있는 경로로 재생합니다. 타이머가 되면 ${FADE_SEC}초 동안 소리를 줄이며 멈춥니다. 무음 모드를 켠 채로도 한 번 해 보세요.`),
    para(`처음 장은 끝나기 ${LEAD_SEC}초 전부터 재생해 곧 다음 장으로 넘어갑니다. 잠금 화면의 앞뒤 단추는 장을 넘깁니다.`),
    field("audio-test-book", "시작할 책", bookSel),
    field("audio-test-chapter", "장", chapterIn),
    field("audio-test-lead", `처음 장은 끝나기 ${LEAD_SEC}초 전부터`, leadIn),
    field("audio-test-timer", "타이머", timerSel),
    run1, run2, stopBtn, status, copyBtn, clearBtn, logArea, btn("닫기"),
  );
  const lastClose = /** @type {HTMLElement} */ (panel.lastElementChild);
  lastClose.addEventListener("click", () => overlay?.close());
  panel.insertBefore(closeBtn, title);
  return panel;
}

/**
 * Open the test panel (settings-ui.js calls this from the dev-only button).
 * @param {HTMLElement} [opener]  focus returns here on close
 */
async function openAudioTest(opener) {
  if (!$panel) {
    const books = await loadBooks();
    logLines = loadLog();
    $panel = buildPanel(books);
    document.body.appendChild($panel);
    if ($log) $log.value = logLines.join("\n");
    // Registered with the overlay controller so the auto-update (ADR-067 §2) waits while the panel is open, and Escape
    // and focus work as in the app's other windows.
    overlay = window.appOverlay.createOverlay({
      panel: $panel,
      closeOnEsc: true,
      initialFocus: () => /** @type {HTMLElement | null} */ ($panel?.querySelector(".audio-test-close") ?? null),
      onClose: () => stopRun("시험 화면을 닫음"),
    });
  }
  overlay?.open(opener ?? null);
}

export { openAudioTest };
