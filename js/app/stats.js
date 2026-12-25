// @ts-check
"use strict";

// 독서 통계 화면(`/stats`, 홈 탭, ADR-102 §1, §8, §9, 설계 docs/design/reading-grid.md §12, §13). 프로필 메뉴의 「독서 통계」가 연다.
// 휴대폰은 설정 화면과 같이 ‹ 단추가 메뉴가 열린 홈으로 돌아가고, 큰 화면도 패널이 아니라 화면이며 ‹ 단추가 들어온 화면으로 돌아간다
// (ADR-092 §3, profile-menu.js `makeBackButton`). 지금은 「성서 읽기」 한 묶음이다. 「기도와 독서」는 뒤 단계에서 그 위에 같은 카드로 더한다.
// 「성서 읽기」는 절 격자의 그림(확대 없이 전체 보기), 그 아래의 한 줄(상태와 「다시 시도」, 완독 직후의 그림 제목), 숫자, 스크린 리더에만
// 읽히는 책마다의 목록이다. 그림을 정하는 차례는 reading-rounds.js `choosePicture`, 격자의 계산과 그리기는 reading-grid.js가 맡는다.
// 6단계(확대, 옮기기, 칸 누르기)는 같은 `canvas`와 reading-grid.js `mountGridCanvas` 위에 더한다.
// Cross-module dependencies: window.appHelpers (el, clearNode, _$), window.setTitle, window.hideAudioBar, window.syncStoreV2,
// window.readingLog, window.driveSync (syncOnce).

/** @typedef {import("../types.js").BookEntry} BookEntry */
/** @typedef {import("../types.js").ReadingRecord} ReadingRecord */
/** @typedef {import("./reading-grid.js").GridLayout} GridLayout */
/** @typedef {import("./reading-grid.js").GridCanvas} GridCanvas */
/** @typedef {import("./reading-rounds.js").PickOutcome} PickOutcome */
/** @typedef {import("./reading-rounds.js").PickDeps} PickDeps */
/** @typedef {import("./reading-rounds.js").ArtPicture} ArtPicture */

import { loadBooks, loadDataJson } from "./data-fetch.js";
import { readThroughs, unitReadCounts } from "./reading-progress.js";
import {
  currentRound, roundPicture, roundDone, parseArtPicture, choosePicture, readStoredPicture, storePicture, dropOtherPictures, PICK_WAIT_MS,
  SYNC_WAIT_MS,
} from "./reading-rounds.js";
import { gridLayout, readCells, readTally, paintCells, coverColor, parseHexColor, allCells, mountGridCanvas } from "./reading-grid.js";
import { makeBackButton } from "./profile-menu.js";
import { isConnected } from "./profile.js";

const { el, clearNode, _$ } = window.appHelpers;

// ── BEGIN STATS_MODEL ──
// Pure: tests/unit/stats.test.js slices this block.

// 그림 아래 한 줄의 글(설계 §12 「상태마다 보이는 것」). "empty"는 그림을 받았고 이번 회차에 읽은 칸이 없을 때다.
const STATUS_TEXT = /** @type {const} */ ({
  empty: "성서를 읽으면 그림이 드러납니다.",
  loading: "그림을 받고 있습니다.",
  offline: "인터넷에 연결되면 이번 회차의 그림을 받습니다.",
  "sync-failed": "동기화한 뒤에 그림을 받습니다.",
  "fetch-failed": "그림을 받지 못했습니다.",
  "no-pictures": "준비된 그림이 없습니다.",
  "units-failed": "통계를 불러오지 못했습니다.",
});
const RETRY_TEXT = "다시 시도";

/** 세 자리마다 쉼표(「35,482」). 기기의 언어 설정과 상관없이 같다. @param {number} n @returns {string} */
function groupDigits(n) {
  return String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/**
 * 읽은 비율, 소수점 아래 한 자리(설계 §12 「숫자」의 「이번 회차 34.2%」). 한 칸이라도 읽었으면 0.1% 아래로 보이지 않고, 다 읽기 전에는
 * 100.0%로 보이지 않는다(reading-progress.js `readingRate`와 같은 까닭).
 * @param {number} read @param {number} total @returns {string}
 */
function percentLabel(read, total) {
  if (!(total > 0) || !(read > 0)) return "0.0%";
  if (read >= total) return "100.0%";
  const v = Math.min(99.9, Math.max(0.1, Math.round((read / total) * 1000) / 10));
  return `${v.toFixed(1)}%`;
}

/** 완독한 날, 보는 기기의 날짜(「2026년 12월 24일」). @param {number} sec UTC 초 @returns {string} */
function doneDateLabel(sec) {
  const d = new Date(sec * 1000);
  return `${d.getFullYear()}년 ${d.getMonth() + 1}월 ${d.getDate()}일`;
}

/** 「N번째」: 1은 「첫 번째」. @param {number} n @returns {string} */
function ordinal(n) {
  return n === 1 ? "첫 번째" : `${n}번째`;
}

/** 완독 직후 상태의 한 줄(설계 §12). @param {number} round 마친 회차 @returns {string} */
function finishedLine(round) {
  return `${ordinal(round)} 완독 그림입니다. 다음 회차를 읽기 시작하면 새 그림이 나옵니다.`;
}

/**
 * `canvas`의 대체 글(설계 §13 「접근성」).
 * @param {{ read: number, total: number, picture: boolean, finished?: number }} s `finished`는 완독 직후 상태의 마친 회차
 * @returns {string}
 */
function canvasLabel({ read, total, picture, finished }) {
  const head = finished ? `성서 읽기 그림. ${ordinal(finished)} 완독 그림 전체입니다.` : "성서 읽기 그림.";
  const tail = `이번 회차 ${groupDigits(total)}칸 가운데 ${groupDigits(read)}칸(${percentLabel(read, total)})을 읽었습니다.`;
  return `${head} ${tail}${picture ? "" : " 아직 그림을 받지 않았습니다."}`;
}

/**
 * 숫자의 줄(설계 §12 「숫자」, ADR-102 §9). 최근 완독일은 통독 횟수와 같은 번호의 회차를 마친 시각이 있을 때만 둔다.
 * @param {{ throughs: number, done: number | null, read: number, total: number }} s
 * @returns {Array<{ label: string, value: string }>}
 */
function numberRows({ throughs, done, read, total }) {
  /** @type {Array<{ label: string, value: string }>} */
  const rows = [{ label: "완독", value: `${groupDigits(throughs)}회` }];
  if (throughs > 0 && done !== null) rows.push({ label: "최근 완독", value: doneDateLabel(done) });
  rows.push({ label: "이번 회차", value: percentLabel(read, total) });
  return rows;
}

/**
 * 스크린 리더에만 읽히는 책마다의 줄(설계 §13): 「창세기 12.5%」.
 * @param {ReadonlyArray<{ id: string, read: number, total: number }>} books reading-grid.js `readTally`의 `books`
 * @param {(id: string) => string} nameOf
 * @returns {string[]}
 */
function bookLines(books, nameOf) {
  return books.map((b) => `${nameOf(b.id)} ${percentLabel(b.read, b.total)}`);
}

// 정하기가 끝난 결과 가운데 그대로 두는 것: 실패와 기다림 밖의 상태다. 「다시 시도」나 그 뒤의 기록 변경이 다시 정한다.
const SETTLED_FAILURES = /** @type {const} */ (["sync-failed", "fetch-failed", "no-pictures", "offline", "stale"]);

/**
 * 정하는 동안 동기화가 기록을 합쳐 다시 그리기를 미뤘을 때(`needDecide`), 끝난 뒤 한 번 더 정할지. 그사이 열린 다른 화면은 늘 정한다.
 * 같은 화면이면 결과가 실패가 아닐 때와, 실패여도 이번 회차에 그림 기록이 생겼을 때(합친 기록이 다른 기기의 그림을 남겼다, 설계 §7
 * 경우 2, 4)만이다. 실패 뒤에 늘 다시 정하면, 다른 기기의 파일이 바뀌는 동안 올리기가 실패할 때 사이클마다 정하고 거두기를 되풀이한다.
 * @param {{ sameScreen: boolean, kind: string | null, roundHasPicture: boolean }} s `kind`는 끝난 정하기의 결과(예외로 끝났으면 null)
 * @returns {boolean}
 */
function decideAgain({ sameScreen, kind, roundHasPicture }) {
  if (!sameScreen || roundHasPicture) return true;
  return kind !== null && !(/** @type {readonly string[]} */ (SETTLED_FAILURES)).includes(kind);
}
// ── END STATS_MODEL ──

const store = () => window.syncStoreV2;
const READING_DOC_KEY = "bible-bookmarks-v2";
// 테마의 가림 색과 두 가지 색 격자의 읽은 칸(css/style.css `--grid-cover`, `--grid-read`)을 읽지 못했을 때의 값.
const FALLBACK = /** @type {const} */ ({ light: { cover: "#e6e2da", read: "#5a554d" }, dark: { cover: "#000000", read: "#b5ada1" } });

/**
 * What the card shows (설계 §12): "init" until the first outcome (nothing said yet, so a picture kept on the device
 * appears without 「그림을 받고 있습니다.」 flashing first), "picture", "finished" (just after a read-through), "stale" (a
 * pick another tab never confirmed: 「동기화한 뒤에 그림을 받습니다.」 and 「다시 시도」), or a status of STATUS_TEXT.
 * @typedef {"init" | "picture" | "finished" | "stale" | "loading" | "offline" | "sync-failed" | "fetch-failed" | "no-pictures" | "units-failed"} CardState
 */

/**
 * @typedef {{
 *   root: HTMLElement, card: HTMLElement, box: HTMLElement, canvas: HTMLCanvasElement, grid: GridCanvas,
 *   status: HTMLElement, statusText: HTMLElement, retry: HTMLButtonElement, caption: HTMLElement, numbers: HTMLElement,
 *   srList: HTMLElement, alive: boolean, attempt: { synced: boolean }, state: CardState,
 *   layout: GridLayout | null, books: ReadonlyArray<BookEntry>, picture: ArtPicture | null, finishedRound: number,
 *   marker: unknown, markerTimer: ReturnType<typeof setTimeout> | null, readingKey: string, needDecide: boolean,
 *   cleaned: boolean, teardown: Array<() => void>,
 * }} StatsScreen
 */

/** The screen on display, if any. @type {StatsScreen | null} */
let _screen = null;
// A pick runs at most once at a time in this page (설계 §6 「같은 화면에서 2-10이 겹쳐 돌지 않게」). A screen opened meanwhile
// waits for it (`needDecide`).
let _picking = false;

/** @param {StatsScreen} s */
function isLive(s) {
  return s.alive && s.root.isConnected;
}

/** @param {StatsScreen} s */
function closeScreen(s) {
  if (!s.alive) return;
  s.alive = false;
  if (s.markerTimer !== null) clearTimeout(s.markerTimer);
  for (const fn of s.teardown) fn();
  if (_screen === s) _screen = null;
}

/** @returns {string} the reading record as stored, to tell whether a refresh changes it */
function readingKey() {
  try { return JSON.stringify(store()?.loadReading() ?? {}); } catch { return ""; }
}

/** The statistics screen (routing.js calls this for `/stats`). */
function renderStats() {
  if (_screen) closeScreen(_screen);
  const $app = _$("app");
  window.setTitle("독서 통계");
  // 들어온 화면으로 돌아가는 ‹ 단추(ADR-092 §3). 휴대폰에서 메뉴로 들어왔으면 메뉴가 열린 홈, 큰 화면이면 들어온 화면, 주소로 바로 열었으면
  // 메뉴가 열린 홈이다(profile-menu.js `makeBackButton`, `wireMenuScreen`)
  _$("page-title").appendChild(makeBackButton("/stats"));
  window.hideAudioBar();
  clearNode($app);

  const canvas = /** @type {HTMLCanvasElement} */ (el("canvas", { className: "stats-grid", role: "img", "aria-label": "성서 읽기 그림." }));
  const box = el("div", { className: "stats-grid-box" }, canvas);
  const statusText = el("span", { className: "stats-status-text" });
  const retry = /** @type {HTMLButtonElement} */ (el("button", { type: "button", className: "stats-retry" }, RETRY_TEXT));
  retry.hidden = true;
  // A live region: the line changes while the picture is fetched, and a screen reader hears what became of it.
  const status = el("div", { className: "stats-status", role: "status", tabindex: "-1" }, statusText, retry);
  const caption = el("div", { className: "stats-caption" });
  caption.hidden = true;
  const card = el("div", { className: "stats-card stats-grid-card" }, box, status, caption);
  const numbers = el("ul", { className: "stats-card stats-numbers" });
  const srList = el("ul", {});
  const heading = el("h2", { className: "stats-heading", id: "stats-bible-heading" }, "성서 읽기");
  // 묶음의 문장(사용자 결정 2026-12-25). 제목이 아니라 문단이라 스크린 리더는 묶음 이름 다음에 읽는다
  const epigraph = el("p", { className: "stats-epigraph" }, "성서 읽기는 하느님 앞에 선 우리를 드러내는 여정입니다.");
  const section = el("section", { className: "stats-section", "aria-labelledby": "stats-bible-heading" },
    heading, epigraph, card, numbers,
    el("div", { className: "sr-only" }, el("h3", {}, "책마다 이번 회차에 읽은 비율"), srList));
  const root = el("div", { className: "stats-view", role: "region", "aria-label": "독서 통계", tabindex: "-1" }, section);
  $app.appendChild(root);

  /** @type {StatsScreen} */
  const s = {
    root, card, box, canvas, grid: mountGridCanvas(canvas), status, statusText, retry, caption, numbers, srList,
    alive: true, attempt: { synced: false }, state: "init", layout: null, books: [], picture: null, finishedRound: 0,
    marker: null, markerTimer: null, readingKey: "", needDecide: false, cleaned: false, teardown: [],
  };
  _screen = s;
  retry.addEventListener("click", () => onRetry(s));
  // The route to another screen empties #app; the first callback after that lets go of the screen (and the observers).
  const ro = new ResizeObserver(() => {
    if (isLive(s)) s.grid.draw(s.box.clientWidth);
    else closeScreen(s);
  });
  ro.observe(box);
  // The theme (the setting, or the system's when it follows it) changes the cover colour: paint again.
  const mo = new MutationObserver(() => {
    if (!isLive(s)) closeScreen(s);
    else if (s.layout) paint(s);
  });
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  s.teardown.push(() => ro.disconnect(), () => mo.disconnect());
  void start(s);
}

/** @param {StatsScreen} s */
async function start(s) {
  /** @type {GridLayout | null} */
  let layout = null;
  try {
    const [units, books] = await Promise.all([loadDataJson("bible-units.json"), loadBooks()]);
    s.books = books;
    layout = gridLayout(units, books);
  } catch { layout = null; }
  if (!isLive(s)) return;
  if (!layout) { setState(s, "units-failed"); return; }
  s.layout = layout;
  paint(s);
  void decide(s);
}

/**
 * Back online after `bible-units.json` could not be had: the same screen tries again, without drawing the title anew
 * (a screen reader would hear it again).
 * @param {StatsScreen} s
 */
async function restart(s) {
  s.card.replaceChildren(s.box, s.status, s.caption);
  s.state = "init";
  s.statusText.textContent = "";
  s.status.hidden = true;
  await start(s);
}

/**
 * Run the pick (reading-rounds.js `choosePicture`) and show what it came to. One at a time in this page: a screen
 * opened while one runs waits for it.
 * @param {StatsScreen} s
 */
async function decide(s) {
  if (!isLive(s) || !s.layout) return;
  if (_picking) { s.needDecide = true; return; }
  _picking = true;
  /** @type {string | null} */
  let kind = null;
  try {
    const outcome = await choosePicture(pickDeps(s), s.attempt);
    kind = outcome.kind;
    if (isLive(s)) await applyOutcome(s, outcome);
  } finally {
    _picking = false;
    const next = _screen;
    if (next && next.needDecide && isLive(next)) {
      next.needDecide = false;
      const reading = store()?.loadReading() ?? {};
      const roundHasPicture = !!roundPicture(reading, currentRound(readThroughs(reading, next.books)));
      if (decideAgain({ sameScreen: next === s, kind, roundHasPicture })) void decide(next);
    }
  }
}

/** @param {StatsScreen} s @returns {PickDeps} */
function pickDeps(s) {
  return {
    loadReading: () => store()?.loadReading() ?? {},
    saveReading: (reading) => store()?.saveReading(reading) ?? "failed",
    throughs: (reading) => readThroughs(reading, s.books),
    logs: async () => {
      const log = window.readingLog;
      if (!log || !log.hasIndexedDB()) return [];
      try { return await log.all(); } catch { return []; }
    },
    online: () => navigator.onLine !== false,
    connected: () => !!window.driveSync && isConnected(),
    syncOnce: () => window.driveSync?.syncOnce(SYNC_WAIT_MS) ?? Promise.resolve(false),
    fetchList: () => loadDataJson("art.json"),
    random: Math.random,
    nowMs: Date.now,
    loadMarker: () => store()?.loadPickMarker() ?? null,
    saveMarker: (marker) => store()?.savePickMarker(marker) ?? false,
    clearMarker: () => store()?.clearPickMarker(),
    withdraw: (marker) => { store()?.withdrawPick(marker); },
    alive: () => isLive(s),
    busy: () => { if (isLive(s) && s.state !== "loading") setState(s, "loading"); },
  };
}

/** @param {StatsScreen} s @param {PickOutcome} o */
async function applyOutcome(s, o) {
  if (s.markerTimer !== null) { clearTimeout(s.markerTimer); s.markerTimer = null; }
  switch (o.kind) {
    case "gone": return;
    case "picture": await showPicture(s, o.id, 0); return;
    case "finished": await showPicture(s, o.id, o.round); return;
    case "waiting": {
      // Another tab of this device picked and waits for its upload (설계 §6의 1): wait with it, then look again. Its
      // storage events redraw sooner when it ends.
      setState(s, "loading");
      const at = typeof o.marker.at === "number" ? o.marker.at : Date.now();
      s.markerTimer = setTimeout(() => { s.markerTimer = null; void decide(s); }, Math.max(0, at + PICK_WAIT_MS - Date.now()) + 500);
      return;
    }
    case "stale":
      s.marker = o.marker;
      setState(s, "stale");
      return;
    default:
      s.picture = null;
      setState(s, o.kind);
  }
}

/** 「다시 시도」(설계 §12): the pick from the start, with a new attempt. A stale marker is taken back first (§6의 1, 11). @param {StatsScreen} s */
function onRetry(s) {
  if (!isLive(s)) return;
  if (s.state === "stale") {
    store()?.withdrawPick(s.marker);
    store()?.clearPickMarker();
    s.marker = null;
  }
  s.attempt = { synced: false };
  // The button hides while the pick runs: keep the focus on the line it was in, which says what is happening.
  if (s.status.contains(document.activeElement)) s.status.focus({ preventScroll: true });
  void decide(s);
}

/**
 * The picture `id` (설계 §8 「앱: 기기의 저장」): the device's copy, fetched when there is none or its rows differ from the
 * grid's (and the device is online). `finishedRound` above 0 shows it whole (just after a read-through).
 * @param {StatsScreen} s @param {string} id @param {number} finishedRound
 */
async function showPicture(s, id, finishedRound) {
  const layout = /** @type {GridLayout} */ (s.layout);
  const online = navigator.onLine !== false;
  let pic = await readStoredPicture(id);
  if (!isLive(s)) return;
  if (pic && pic.width !== layout.cols) pic = null;
  if (!pic || (pic.height !== layout.rows && online)) {
    if (!online) { s.picture = null; setState(s, "offline"); return; }
    setState(s, "loading");
    const fetched = await fetchPicture(id, layout);
    if (!isLive(s)) return;
    if (fetched) {
      await storePicture(id, fetched);
      pic = fetched;
    } else if (!pic) {
      s.picture = null;
      setState(s, "fetch-failed");
      return;
    }
  }
  s.picture = pic;
  s.finishedRound = finishedRound;
  setState(s, finishedRound ? "finished" : "picture");
  if (!s.cleaned) {
    s.cleaned = true;
    // 지금 회차와 바로 앞 회차의 그림만 남긴다(설계 §8 「지우는 때」)
    const reading = store()?.loadReading() ?? {};
    const round = currentRound(readThroughs(reading, s.books));
    const keep = [id, roundPicture(reading, round)?.p, roundPicture(reading, round - 1)?.p].filter((x) => typeof x === "string");
    void dropOtherPictures(/** @type {string[]} */ (keep));
  }
}

/**
 * Fetch and check `art/<id>.json`: null when it fails, is not in form, or is not as wide as the grid.
 * @param {string} id @param {GridLayout} layout @returns {Promise<ArtPicture | null>}
 */
async function fetchPicture(id, layout) {
  try {
    const pic = parseArtPicture(await loadDataJson(`art/${id}.json`), (b64) => atob(b64));
    return pic && pic.width === layout.cols ? pic : null;
  } catch { return null; }
}

/** @param {StatsScreen} s @param {CardState} state */
function setState(s, state) {
  s.state = state;
  if (state === "units-failed") {
    // 카드 대신 한 줄(설계 §12). 숫자와 책마다의 목록도 격자에서 계산하므로 두지 않는다
    s.card.replaceChildren(s.status);
    s.statusText.textContent = STATUS_TEXT["units-failed"];
    s.retry.hidden = true;
    s.status.hidden = false;
    s.numbers.hidden = true;
    return;
  }
  if (s.layout) paint(s);
}

/** Draw the grid, the line under it, the numbers and the list for the reading record as stored. @param {StatsScreen} s */
function paint(s) {
  const layout = s.layout;
  if (!layout) return;
  const reading = store()?.loadReading() ?? {};
  s.readingKey = readingKey();
  const throughs = readThroughs(reading, s.books);
  const round = currentRound(throughs);
  const read = readCells(layout, (bookId, chapter, n) => unitReadCounts(reading, bookId, chapter, n), round);
  const tally = readTally(layout, read);
  const theme = document.documentElement.dataset.theme === "dark" ? "dark" : "light";
  const css = getComputedStyle(s.canvas);
  const themeCover = parseHexColor(css.getPropertyValue("--grid-cover").trim()) ?? /** @type {[number, number, number]} */ (parseHexColor(FALLBACK[theme].cover));
  const readColor = parseHexColor(css.getPropertyValue("--grid-read").trim()) ?? /** @type {[number, number, number]} */ (parseHexColor(FALLBACK[theme].read));
  const showing = s.state === "picture" || s.state === "finished" ? s.picture : null;
  const finished = s.state === "finished" ? s.finishedRound : 0;
  const rgba = paintCells(layout, finished ? allCells(layout) : read, { picture: showing, cover: coverColor(showing, theme, themeCover), readColor });
  s.grid.setBitmap(rgba, layout);
  s.grid.draw(s.box.clientWidth);
  s.canvas.setAttribute("aria-label", canvasLabel({ read: tally.read, total: tally.total, picture: !!showing, ...(finished ? { finished } : {}) }));

  // 그림 아래의 한 줄(설계 §12)
  /** @type {string} */
  let line = "";
  if (s.state === "picture") line = tally.read ? "" : STATUS_TEXT.empty;
  else if (s.state === "finished") line = finishedLine(finished);
  else if (s.state === "stale") line = STATUS_TEXT["sync-failed"];
  else if (s.state !== "init") line = STATUS_TEXT[s.state];
  s.statusText.textContent = line;
  s.retry.hidden = !(s.state === "stale" || s.state === "sync-failed" || s.state === "fetch-failed");
  s.status.hidden = !line;
  // 그림의 제목, 작가, 연도는 그 회차를 마친 뒤에만(사용자 결정 2026-12-24)
  const pic = finished ? s.picture : null;
  if (pic && pic.title) {
    const by = [pic.artist, pic.year].filter(Boolean).join(", ");
    s.caption.replaceChildren(el("p", { className: "stats-caption-title" }, pic.title), ...(by ? [el("p", { className: "stats-caption-by" }, by)] : []));
    s.caption.hidden = false;
  } else {
    s.caption.replaceChildren();
    s.caption.hidden = true;
  }

  const rows = numberRows({ throughs, done: throughs > 0 ? roundDone(reading, throughs) : null, read: tally.read, total: tally.total });
  s.numbers.replaceChildren(...rows.map((r) => el("li", { className: "stats-number" },
    el("span", { className: "stats-number-label" }, r.label), el("span", { className: "stats-number-value" }, r.value))));
  s.numbers.hidden = false;
  const names = new Map(s.books.map((b) => [b.id, b.name_ko]));
  s.srList.replaceChildren(...bookLines(tally.books, (id) => names.get(id) ?? id).map((t) => el("li", {}, t)));
}

/**
 * The reading record changed while the screen is shown (a merge of another device's record, another tab's edit, 설계
 * §12): draw it again, and run the pick again (another device may have picked this round's picture). While a pick runs
 * the grid is drawn now and the pick runs again once that one ends, unless it ended in a failure (`decideAgain`).
 * @param {boolean} [force] also when the record is the same (the pick marker changed)
 */
function refresh(force = false) {
  const s = _screen;
  if (!s) return;
  if (!isLive(s)) { closeScreen(s); return; }
  if (!s.layout) return;
  if (!force && readingKey() === s.readingKey) return;
  // A pick runs: draw the record now, and run the pick again once it ends. A merge meanwhile may have kept another
  // device's picture for this round or finished the round, which the running pick read before (설계 §7 경우 2, 4).
  if (_picking) { s.needDecide = true; paint(s); return; }
  void decide(s);
}

// Another tab of this device saved the record or its pick marker (설계 §6의 1, §7 경우 8).
window.addEventListener("storage", (e) => {
  if (!_screen) return;
  const pickKey = store()?.PICK_KEY;
  if (e.key === null || e.key === READING_DOC_KEY) refresh();
  else if (pickKey && e.key === pickKey) refresh(true);
});

// Back online: a screen that could not fetch for want of the network tries again (설계 §6의 3).
window.addEventListener("online", () => {
  const s = _screen;
  if (!s || !isLive(s)) return;
  if (s.state === "units-failed") { void restart(s); return; }
  if (s.state === "offline") { s.attempt = { synced: false }; void decide(s); }
});

window.readingStats = { refresh: () => refresh() };

export { renderStats, decideAgain, STATUS_TEXT, percentLabel, doneDateLabel, finishedLine, canvasLabel, numberRows, bookLines, groupDigits };
