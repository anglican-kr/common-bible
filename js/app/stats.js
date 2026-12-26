// @ts-check
"use strict";

// 독서 여정 화면(`/stats`, 홈 탭, ADR-102 §1, §8, §9, 설계 docs/design/reading-grid.md §12, §13). 프로필 메뉴의 「독서 여정」이 연다.
// 휴대폰은 설정 화면과 같이 ‹ 단추가 메뉴가 열린 홈으로 돌아가고, 큰 화면도 패널이 아니라 화면이며 ‹ 단추가 들어온 화면으로 돌아간다
// (ADR-092 §3, profile-menu.js `makeBackButton`). 「성서 읽기」 한 묶음이다. 기도와 독서의 기록은 캘린더 목록에 표시한다(ADR-103 §8).
// 「성서 읽기」는 절 격자의 그림, 그 아래의 도구(확대 단추 셋과 그 아래 칸을 누른 결과의 한 줄), 상태의 한 줄(상태와 「다시 시도」), 완독 직후의
// 그림 제목과 「그림 저장」 단추(이슈 #1228, art-export.js), 숫자, 스크린 리더에만 읽히는 책마다의 목록이다. 그림을 정하는 차례는 reading-rounds.js `choosePicture`, 격자의 계산과 그리기,
// 확대와 옮기기는 reading-grid.js가 맡는다(ADR-102 §8). 이 파일은 칸의 절 번호를 그리는 데 필요한 장 파일을 받고 칸을 누른 결과를 쓴다.
// Cross-module dependencies: window.appHelpers (el, clearNode, _$, icon, ICON_PATHS), window.setTitle, window.hideAudioBar,
// window.syncStoreV2, window.readingLog, window.driveSync (syncOnce), window.announce.

/** @typedef {import("../types.js").BookEntry} BookEntry */
/** @typedef {import("../types.js").ReadingRecord} ReadingRecord */
/** @typedef {import("./reading-grid.js").GridLayout} GridLayout */
/** @typedef {import("./reading-grid.js").GridCanvas} GridCanvas */
/** @typedef {import("../types.js").BibleVerse} BibleVerse */
/** @typedef {import("./reading-rounds.js").PickOutcome} PickOutcome */
/** @typedef {import("./reading-rounds.js").PickDeps} PickDeps */
/** @typedef {import("./reading-rounds.js").ArtPicture} ArtPicture */
/** @typedef {NonNullable<Awaited<ReturnType<typeof makeRoundPng>>>} ExportMade */

import { loadBooks, loadChapter, loadDataJson } from "./data-fetch.js";
import { readThroughs, unitReadCounts } from "./reading-progress.js";
import {
  currentRound, roundPicture, roundDone, parseArtPicture, choosePicture, readStoredPicture, storePicture, dropOtherPictures, PICK_WAIT_MS,
  SYNC_WAIT_MS, roundLogEntries,
} from "./reading-rounds.js";
import {
  gridLayout, readCells, readTally, paintCells, coverColor, parseHexColor, allCells, chapterOfCell, cellFirstReads, mountGridCanvas,
} from "./reading-grid.js";
import { formatVerseNumber, spokenVerseNumber } from "./views.js";
import { makeRoundPng, deliverPng, downloadBlob, exportName, EXPORT_NAME_MAX } from "./art-export.js";
import { makeBackButton } from "./profile-menu.js";
import { isConnected, appEntries, validName } from "./profile.js";
import { baptismalName } from "./home.js";

const { el, clearNode, _$, icon, ICON_PATHS } = window.appHelpers;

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
  "units-failed": "독서 여정을 불러오지 못했습니다.",
});
const RETRY_TEXT = "다시 시도";
// 완독 직후의 그림 저장(이슈 #1228, 설계 §21 「단추와 넘기기」). 단추의 글은 PM의 기본값(사용자 확인 대기)
// 그림에 넣을 이름(사용자 결정 2026-12-25: 사용자가 적는 이름, 「그림에 넣을 이름」 입력 칸). 처음 값과 기억은 PM의 기본값이다.
const ART_NAME_KEY = "bible-art-name";
// 이름을 고친 뒤 그림을 다시 만들기까지 기다리는 시간(ms). 글자마다 다시 만들지 않는다.
const ART_NAME_WAIT_MS = 400;
const SAVE_TEXT = /** @type {const} */ ({
  name: "그림에 넣을 이름",
  button: "그림 저장", failed: "그림을 만들지 못했습니다.", downloaded: "그림을 내려받았습니다.", again: "그림을 준비했습니다. 한 번 더 눌러 주세요.",
});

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

// 칸을 누른 결과(ADR-102 §8, 설계 §13)와 확대 단추의 이름.
const CELL_STATE = /** @type {const} */ ({ read: "읽음", unread: "아직 읽지 않음" });
const ZOOM_TEXT = /** @type {const} */ ({ in: "확대", out: "축소", fit: "전체 보기" });

/**
 * 누른 칸의 자리(설계 §13): 「시편 97:8」. `verse`는 장 화면이 찍는 절 번호(views.js `formatVerseNumber`: 반절 「8ㄱ」, 병합 절 「8-9」,
 * 그리스어 추가 본문 「(3)」, 괄호 번호 「24(91)」)와, 그 번호가 장을 담고 있는지(옮겨 실린 절 「41:6」)다. 장 파일을 받기 전(null)은
 * 「시편 97장」이다.
 * @param {string} name 책 이름(`books.json`의 `name_ko`) @param {number} chapter
 * @param {{ num: string, hasChapter: boolean } | null} verse
 * @returns {string}
 */
function cellPlace(name, chapter, verse) {
  if (!verse) return `${name} ${chapter}장`;
  return verse.hasChapter ? `${name} ${verse.num}` : `${name} ${chapter}:${verse.num}`;
}

/**
 * 누른 칸의 읽은 날, 보는 기기의 날짜(「2026.12.24」, 설계 §13, 사용자 결정 2026-12-25). 완독한 그림의 기간(art-export.js `shortDate`)과
 * 같은 표기다. 이 블록은 유닛 시험이 따로 떼어 실행하므로 그 함수를 가져오지 않고 같은 식을 둔다.
 * @param {number} sec UTC 초 @returns {string}
 */
function readDateLabel(sec) {
  const d = new Date(sec * 1000);
  return `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}`;
}

/** 읽은 칸의 상태 글: 읽은 날을 알면 「2026.12.24 읽음」, 모르면 「읽음」. @param {number | null} date UTC 초 @returns {string} */
function readState(date) {
  return date ? `${readDateLabel(date)} ${CELL_STATE.read}` : CELL_STATE.read;
}

/**
 * 칸을 누른 결과의 한 줄: 「시편 97:8 · 2026.12.24 읽음」, 읽은 날을 모르면 「시편 97:8 · 읽음」, 「시편 97:8 · 아직 읽지 않음」(설계 §13).
 * @param {string} place @param {boolean} read @param {number | null} [date] 그 회차에 처음 읽은 시각(UTC 초), 모르면 null
 * @returns {string}
 */
function cellLine(place, read, date = null) {
  return `${place} · ${read ? readState(date) : CELL_STATE.unread}`;
}

/**
 * 스크린 리더에 알리는 같은 내용(설계 §13). 쌍점과 괄호는 장 화면에서 절을 누를 때처럼 뜻으로 읽는다(views.js `spokenVerseNumber`,
 * 사용자 결정 2026-11-07): 「시편 97장 8절, 읽음」. 장 파일을 받기 전(`spoken`이 null)은 「시편 97장, 읽음」이다. 읽은 날은 점으로
 * 이은 숫자가 아니라 「2026년 12월 24일에 읽음」으로 읽는다(PM의 기본값 2026-12-25).
 * @param {string} name @param {number} chapter
 * @param {{ spoken: string, hasChapter: boolean } | null} verse `spoken`은 `spokenVerseNumber`의 결과
 * @param {boolean} read
 * @param {number | null} [date] 그 회차에 처음 읽은 시각(UTC 초), 모르면 null
 * @returns {string}
 */
function cellSpoken(name, chapter, verse, read, date = null) {
  const place = !verse ? `${name} ${chapter}장` : verse.hasChapter ? `${name} ${verse.spoken}` : `${name} ${chapter}장 ${verse.spoken}`;
  const state = !read ? CELL_STATE.unread : date ? `${doneDateLabel(date)}에 ${CELL_STATE.read}` : CELL_STATE.read;
  return `${place}, ${state}`;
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
 * A chapter file as the grid needs it: each unit's verse (the fields that name it) and the number the chapter screen
 * prints for it. null: the file could not be had (tried again once back online).
 * @typedef {{ verses: BibleVerse[], labels: string[] } | null} GridChapter
 */

/**
 * @typedef {{
 *   root: HTMLElement, card: HTMLElement, box: HTMLElement, canvas: HTMLCanvasElement, grid: GridCanvas,
 *   tools: HTMLElement, cellLine: HTMLElement, zoomIn: HTMLButtonElement, zoomOut: HTMLButtonElement, zoomFit: HTMLButtonElement,
 *   status: HTMLElement, statusText: HTMLElement, retry: HTMLButtonElement, caption: HTMLElement, save: HTMLElement,
 *   saveBtn: HTMLButtonElement, saveNote: HTMLElement, nameInput: HTMLInputElement, nameTouched: boolean,
 *   nameTimer: ReturnType<typeof setTimeout> | null, exportKey: string, exportJob: Promise<ExportMade | null> | null, exportReady: boolean,
 *   saving: boolean,
 *   numbers: HTMLElement,
 *   srList: HTMLElement, alive: boolean, attempt: { synced: boolean }, state: CardState,
 *   layout: GridLayout | null, books: ReadonlyArray<BookEntry>, picture: ArtPicture | null, finishedRound: number,
 *   marker: unknown, markerTimer: ReturnType<typeof setTimeout> | null, readingKey: string, needDecide: boolean,
 *   cleaned: boolean, teardown: Array<() => void>,
 *   read: Uint8Array | null, selected: number, announceCell: number,
 *   readDates: Uint32Array | null, datesKey: string, datesReady: boolean,
 *   chapters: Map<number, GridChapter>, chapterQueue: number[], chapterLoading: Set<number>, chapterWanted: Set<number>,
 *   chapterFailedAt: Map<number, number>,
 * }} StatsScreen
 */

// 절 번호를 그릴 장 파일을 한꺼번에 받는 수의 위. 칸 16px에서 휴대폰 화면 하나가 수십 장을 보인다.
const CHAPTER_FETCHES = 4;
// 받지 못한 장 파일을 다시 받기까지의 시간(ms).
const CHAPTER_RETRY_MS = 30_000;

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
  window.setTitle("독서 여정");
  // 들어온 화면으로 돌아가는 ‹ 단추(ADR-092 §3). 휴대폰에서 메뉴로 들어왔으면 메뉴가 열린 홈, 큰 화면이면 들어온 화면, 주소로 바로 열었으면
  // 메뉴가 열린 홈이다(profile-menu.js `makeBackButton`, `wireMenuScreen`)
  _$("page-title").appendChild(makeBackButton("/stats"));
  window.hideAudioBar();
  clearNode($app);

  // 포커스를 받아 방향 키로 옮기고 +, -, 0으로 확대, 축소, 전체 보기를 한다(ADR-102 §8, reading-grid.js `mountGridCanvas`)
  const canvas = /** @type {HTMLCanvasElement} */ (el("canvas", { className: "stats-grid", role: "img", "aria-label": "성서 읽기 그림.", tabindex: "0" }));
  const box = el("div", { className: "stats-grid-box" }, canvas);
  // 그림 아래의 도구: 확대 단추 셋과 그 아래 칸을 누른 결과의 한 줄(ADR-102 §8, WCAG 2.5.1, 한 줄의 자리는 늘 비워 둔다). 한 줄은 상태의 한 줄과 따로 두고, 스크린 리더에는
  // #a11y-announce로 알린다(이 줄은 라이브 영역이 아니다. 두 번 읽히지 않게)
  const cellLineEl = el("p", { className: "stats-cell-line" });
  cellLineEl.hidden = true;
  const zoomBtn = (/** @type {string} */ label, /** @type {string} */ d) =>
    /** @type {HTMLButtonElement} */ (el("button", { type: "button", className: "stats-zoom-btn", "aria-label": label, "aria-disabled": "true" }, icon(d)));
  const zoomIn = zoomBtn(ZOOM_TEXT.in, ICON_PATHS.magnifyingGlassPlus);
  const zoomOut = zoomBtn(ZOOM_TEXT.out, ICON_PATHS.magnifyingGlassMinus);
  const zoomFit = zoomBtn(ZOOM_TEXT.fit, ICON_PATHS.cornersIn);
  const tools = el("div", { className: "stats-grid-tools" }, el("div", { className: "stats-zoom" }, zoomIn, zoomOut, zoomFit), cellLineEl);
  const statusText = el("span", { className: "stats-status-text" });
  const retry = /** @type {HTMLButtonElement} */ (el("button", { type: "button", className: "stats-retry" }, RETRY_TEXT));
  retry.hidden = true;
  // A live region: the line changes while the picture is fetched, and a screen reader hears what became of it.
  const status = el("div", { className: "stats-status", role: "status", tabindex: "-1" }, statusText, retry);
  const caption = el("div", { className: "stats-caption" });
  caption.hidden = true;
  // 완독 직후의 「그림 저장」(이슈 #1228). 그림을 미리 만들어 두고 누른 자리에서 공유 창을 연다(설계 §21 「단추와 넘기기」)
  const saveBtn = /** @type {HTMLButtonElement} */ (el("button", { type: "button", className: "stats-save-btn" },
    icon(ICON_PATHS.downloadSimple), el("span", {}, SAVE_TEXT.button)));
  const saveNote = el("p", { className: "stats-save-note", role: "status" });
  saveNote.hidden = true;
  // 그림에 넣을 이름. 비우면 이름 없이 저장한다(설계 §21 「이름」)
  const nameInput = /** @type {HTMLInputElement} */ (el("input", {
    type: "text", id: "stats-name-input", className: "profile-name-input stats-name-input", maxlength: String(EXPORT_NAME_MAX),
    autocomplete: "off", enterkeyhint: "done",
  }));
  const nameRow = el("div", { className: "stats-name" },
    el("label", { className: "stats-name-label", for: "stats-name-input" }, SAVE_TEXT.name), nameInput);
  const save = el("div", { className: "stats-save" }, nameRow, saveBtn, saveNote);
  save.hidden = true;
  const card = el("div", { className: "stats-card stats-grid-card" }, box, tools, status, caption, save);
  const numbers = el("ul", { className: "stats-card stats-numbers" });
  const srList = el("ul", {});
  const heading = el("h2", { className: "stats-heading", id: "stats-bible-heading" }, "성서 읽기");
  // 묶음의 문장(사용자 결정 2026-12-25). 제목이 아니라 문단이라 스크린 리더는 묶음 이름 다음에 읽는다
  const epigraph = el("p", { className: "stats-epigraph" }, "성서 읽기는 하느님 앞에 우리를 드러내는 여정입니다.");
  const section = el("section", { className: "stats-section", "aria-labelledby": "stats-bible-heading" },
    heading, epigraph, card, numbers,
    el("div", { className: "sr-only" }, el("h3", {}, "책마다 이번 회차에 읽은 비율"), srList));
  const root = el("div", { className: "stats-view", role: "region", "aria-label": "독서 여정", tabindex: "-1" }, section);
  $app.appendChild(root);

  /** @type {StatsScreen} */
  const s = {
    root, card, box, canvas, grid: /** @type {GridCanvas} */ (/** @type {unknown} */ (null)), tools, cellLine: cellLineEl, zoomIn, zoomOut, zoomFit,
    status, statusText, retry, caption, save, saveBtn, saveNote, nameInput, nameTouched: false, nameTimer: null, exportKey: "", exportJob: null,
    exportReady: false, saving: false, numbers, srList,
    alive: true, attempt: { synced: false }, state: "init", layout: null, books: [], picture: null, finishedRound: 0,
    marker: null, markerTimer: null, readingKey: "", needDecide: false, cleaned: false, teardown: [],
    read: null, selected: -1, announceCell: -1, readDates: null, datesKey: "", datesReady: false, chapters: new Map(), chapterQueue: [], chapterLoading: new Set(), chapterWanted: new Set(),
    chapterFailedAt: new Map(),
  };
  s.grid = mountGridCanvas(canvas, {
    onPress: (cell) => onCellPress(s, cell),
    verseLabel: (k, unit) => s.chapters.get(k)?.labels[unit] ?? null,
    wantChapters: (list) => wantChapters(s, list),
    bookName: (b) => bookName(s, b),
    onView: ({ zoomed, canIn }) => {
      zoomIn.setAttribute("aria-disabled", String(!canIn));
      zoomOut.setAttribute("aria-disabled", String(!zoomed));
      zoomFit.setAttribute("aria-disabled", String(!zoomed));
    },
  });
  _screen = s;
  retry.addEventListener("click", () => onRetry(s));
  saveBtn.addEventListener("click", () => { void onSave(s); });
  setupArtName(s);
  // aria-disabled, not disabled: a button that goes out of use as it is pressed (축소 down to the whole view) keeps the focus.
  const onZoom = (/** @type {HTMLButtonElement} */ btn, /** @type {() => void} */ act) =>
    btn.addEventListener("click", () => { if (isLive(s) && btn.getAttribute("aria-disabled") !== "true") act(); });
  onZoom(zoomIn, () => s.grid.zoomStep(1));
  onZoom(zoomOut, () => s.grid.zoomStep(-1));
  onZoom(zoomFit, () => s.grid.fit());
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
  s.teardown.push(() => ro.disconnect(), () => mo.disconnect(), () => s.grid.destroy());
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
  s.card.replaceChildren(s.box, s.tools, s.status, s.caption, s.save);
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

/** The read log entries of the user-data DB (none without IndexedDB, or when it fails). @returns {Promise<unknown[]>} */
async function storedLogs() {
  const log = window.readingLog;
  if (!log || !log.hasIndexedDB()) return [];
  try { return await log.all(); } catch { return []; }
}

/** @param {StatsScreen} s @returns {PickDeps} */
function pickDeps(s) {
  return {
    loadReading: () => store()?.loadReading() ?? {},
    saveReading: (reading) => store()?.saveReading(reading) ?? "failed",
    throughs: (reading) => readThroughs(reading, s.books),
    logs: storedLogs,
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
  // 칸을 누른 결과는 그린 칸을 따른다: 완독 직후의 「앞 회차의 그림 전체」에서는 모든 칸이 읽음이다
  s.read = finished ? allCells(layout) : read;
  prepareReadDates(s, reading, finished || round, finished ? roundDone(reading, finished) : null);
  const rgba = paintCells(layout, s.read, { picture: showing, cover: coverColor(showing, theme, themeCover), readColor });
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
  // 「그림 저장」은 완독 직후에만(이슈 #1228)
  if (finished && s.picture) {
    s.save.hidden = false;
    prepareExport(s, reading, finished);
  } else {
    s.save.hidden = true;
    s.saveNote.hidden = true;
    s.exportKey = "";
    s.exportJob = null;
    s.exportReady = false;
  }

  const rows = numberRows({ throughs, done: throughs > 0 ? roundDone(reading, throughs) : null, read: tally.read, total: tally.total });
  s.numbers.replaceChildren(...rows.map((r) => el("li", { className: "stats-number" },
    el("span", { className: "stats-number-label" }, r.label), el("span", { className: "stats-number-value" }, r.value))));
  s.numbers.hidden = false;
  const names = new Map(s.books.map((b) => [b.id, b.name_ko]));
  s.srList.replaceChildren(...bookLines(tally.books, (id) => names.get(id) ?? id).map((t) => el("li", {}, t)));
  // 기록이 바뀌면 누른 칸의 「읽음」도 바뀐다(알리지 않는다)
  if (s.selected >= 0) showCell(s);
}

// ── 완독한 그림의 저장(이슈 #1228, ADR-102 §11, 설계 §21) ──

/**
 * Start making the finished round's PNG, once per round, record and picture: the share sheet opens only right after the
 * tap, so the PNG is ready before it (설계 §21 「단추와 넘기기」). The picture is the screen's, every cell read; the cells
 * past the picture (a picture shorter than the grid) take the light cover, as the export's paper is light. A job still
 * running is let finish before the next starts, so a run of merges never holds two large canvases at once.
 * @param {StatsScreen} s @param {ReadingRecord} reading @param {number} round the round just finished
 */
function prepareExport(s, reading, round) {
  const pic = s.picture, layout = s.layout;
  if (!pic || !layout) return;
  const name = exportName(s.nameInput.value);
  const key = `${round}:${s.readingKey}:${pic.title}:${pic.height}:${name}`;
  if (s.exportJob && s.exportKey === key) return;
  s.exportKey = key;
  const done = roundDone(reading, round);
  const prevDone = round > 1 ? roundDone(reading, round - 1) : null;
  const legacy = Array.isArray(reading.log) ? reading.log : [];
  const light = /** @type {[number, number, number]} */ (parseHexColor(FALLBACK.light.cover));
  const rgba = paintCells(layout, allCells(layout), { picture: pic, cover: coverColor(pic, "light", light), readColor: light });
  const books = s.books;
  const before = s.exportJob ?? Promise.resolve(null);
  /** @type {Promise<ExportMade | null>} */
  const job = before
    .then(() => storedLogs())
    .then((logs) => makeRoundPng({
      round, done, prevDone, logs: [...logs, ...legacy], books, rgba, cols: layout.cols, rows: layout.rows,
      title: pic.title, artist: pic.artist, year: pic.year, name,
    }))
    .catch(() => null);
  s.exportJob = job;
  s.exportReady = false;
  void job.then(() => { if (s.exportJob === job) s.exportReady = true; });
}

/**
 * 그림에 넣을 이름의 처음 값과 기억(PM의 기본값 2026-12-25). 이 기기에 적어 둔 이름이 있으면(빈 글도) 그것이다. 없으면 세례명, 없으면 앱
 * 안의 이름(프로필에서 정한 것)이다. Google 계정의 이름만 있으면 비워 둔다: 공개된 곳에 올리는 그림에 실명이 모르는 사이에 들어가지 않게.
 * 고치면 이 기기에 적고, 잠시 뒤 그림을 다시 만든다. 프로필의 이름은 바꾸지 않는다.
 * @param {StatsScreen} s
 */
function setupArtName(s) {
  /** @type {string | null} */
  let kept = null;
  try { kept = localStorage.getItem(ART_NAME_KEY); } catch { /* none */ }
  if (kept !== null) s.nameInput.value = exportName(kept);
  else {
    void baptismalName().then((saint) => {
      if (!isLive(s) || s.nameTouched) return;
      const first = exportName(saint) || exportName(validName(appEntries().name));
      if (first && first !== s.nameInput.value) { s.nameInput.value = first; renewExport(s); }
    });
  }
  s.nameInput.addEventListener("input", () => {
    s.nameTouched = true;
    try { localStorage.setItem(ART_NAME_KEY, s.nameInput.value); } catch { /* kept for this screen only */ }
    if (s.nameTimer !== null) clearTimeout(s.nameTimer);
    s.nameTimer = setTimeout(() => { s.nameTimer = null; renewExport(s); }, ART_NAME_WAIT_MS);
  });
  s.teardown.push(() => { if (s.nameTimer !== null) clearTimeout(s.nameTimer); });
}

/** Make the PNG again for the name now in the field (the finished state only). @param {StatsScreen} s */
function renewExport(s) {
  if (!isLive(s) || s.state !== "finished") return;
  prepareExport(s, store()?.loadReading() ?? {}, s.finishedRound);
}

/** A phone or tablet (a coarse pointer): the share sheet there can save the picture (art-export.js `deliverPng`). */
function touchDevice() {
  return typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
}

/**
 * 「그림 저장」: the PNG made ahead goes to the share sheet on a phone or tablet, or is downloaded (art-export.js
 * `deliverPng`). A share sheet closed says nothing; a download is told to a screen reader; a PNG that could not be made
 * says so under the button and is made again at the next tap. Tapped before the PNG was ready, the wait may outlast the
 * tap's activation and the share sheet be refused: then nothing is downloaded (on iOS the picture would go to Files
 * rather than Photos) and the line under the button asks for one more tap, which opens it at once.
 * @param {StatsScreen} s
 */
async function onSave(s) {
  if (s.saving || !isLive(s) || s.state !== "finished") return;
  // 이름을 막 고쳤으면 기다리지 않고 지금의 이름으로 만든다(아직 다 만들지 않았으니 「한 번 더 눌러 주세요」가 될 수 있다)
  if (s.nameTimer !== null) { clearTimeout(s.nameTimer); s.nameTimer = null; renewExport(s); }
  if (!s.exportJob) prepareExport(s, store()?.loadReading() ?? {}, s.finishedRound);
  if (!s.exportJob) return;
  const ready = s.exportReady;
  s.saving = true;
  s.saveBtn.setAttribute("aria-busy", "true");
  s.saveNote.hidden = true;
  try {
    // A merge meanwhile starts a newer job: wait for the latest one.
    /** @type {Promise<ExportMade | null> | null} */
    let job = null;
    /** @type {ExportMade | null} */
    let made = null;
    while (s.exportJob && job !== s.exportJob) {
      job = s.exportJob;
      made = await job;
    }
    // The finished state may have ended meanwhile (a merge brought a read of the next round): nothing to hand over.
    if (!isLive(s) || s.state !== "finished" || !s.exportJob) return;
    if (!made) {
      if (s.exportJob === job) { s.exportJob = null; s.exportKey = ""; s.exportReady = false; }
      s.saveNote.textContent = SAVE_TEXT.failed;
      s.saveNote.hidden = false;
      return;
    }
    const outcome = await deliverPng(made.blob, made.name,
      { navigator, File: typeof File === "function" ? File : undefined, touch: touchDevice(), retry: !ready, download: downloadBlob });
    if (!isLive(s)) return;
    if (outcome === "downloaded") window.announce(SAVE_TEXT.downloaded);
    else if (outcome === "refused") {
      s.saveNote.textContent = SAVE_TEXT.again;
      s.saveNote.hidden = false;
    }
  } finally {
    s.saving = false;
    s.saveBtn.removeAttribute("aria-busy");
  }
}

// ── 칸 누르기와 절 번호(ADR-102 §8, 설계 §13) ──

/** @param {StatsScreen} s @param {number} b the book's index in the layout @returns {string} */
function bookName(s, b) {
  const id = s.layout?.books[b]?.id;
  return (id && s.books.find((x) => x.id === id)?.name_ko) || id || "";
}

/**
 * A press on the grid (reading-grid.js `mountGridCanvas`): the cell's line, a border on it and the same said to a
 * screen reader. A press off the cells (the empty end of the last row) clears the line.
 * @param {StatsScreen} s @param {number} cell
 */
function onCellPress(s, cell) {
  if (!isLive(s) || !s.layout) return;
  s.selected = cell;
  s.grid.select(cell);
  if (cell < 0) { s.announceCell = -1; showCell(s); return; }
  const at = chapterOfCell(s.layout, cell);
  // The chapter's file is wanted for the verse number, and the read dates for the day: say the line once both are in (the
  // file could also not be had), not twice.
  if (!cellReady(s)) {
    s.announceCell = cell;
    if (at && !s.chapters.has(at.chapterIndex) && !s.chapterLoading.has(at.chapterIndex)) {
      s.chapterQueue = [at.chapterIndex, ...s.chapterQueue.filter((k) => k !== at.chapterIndex)];
      pumpChapters(s);
    }
    showCell(s);
    return;
  }
  s.announceCell = -1;
  showCell(s, true);
}

/** Write the pressed cell's line (설계 §13), and say it when `say`. @param {StatsScreen} s @param {boolean} [say] */
function showCell(s, say = false) {
  const L = s.layout;
  const at = L && s.selected >= 0 ? chapterOfCell(L, s.selected) : null;
  if (!L || !at) {
    s.cellLine.textContent = "";
    s.cellLine.hidden = true;
    return;
  }
  const name = bookName(s, at.bookIndex);
  const entry = s.chapters.get(at.chapterIndex);
  const v = entry ? entry.verses[at.unit] : undefined;
  const read = !!s.read?.[s.selected];
  const date = s.readDates?.[s.selected] || null;
  const hasChapter = !!v && !!v.chapter_ref && !v.lxx_only;
  s.cellLine.textContent = cellLine(cellPlace(name, at.chapter, entry && v ? { num: entry.labels[at.unit], hasChapter } : null), read, date);
  s.cellLine.hidden = false;
  if (say) window.announce(cellSpoken(name, at.chapter, entry && v ? { spoken: spokenVerseNumber(v, L.books[at.bookIndex].id), hasChapter } : null, read, date));
}

/**
 * The pressed cell has all its line needs: the verse number's chapter file (had, or could not be had) and the read dates.
 * @param {StatsScreen} s @returns {boolean}
 */
function cellReady(s) {
  if (!s.datesReady || !s.layout || s.selected < 0) return false;
  const at = chapterOfCell(s.layout, s.selected);
  return !at || s.chapters.has(at.chapterIndex);
}

/** Write the pressed cell's line again, and say it now if a press waits for it and it is complete. @param {StatsScreen} s */
function settleCell(s) {
  if (s.selected < 0) return;
  const say = s.announceCell === s.selected && cellReady(s);
  if (say) s.announceCell = -1;
  showCell(s, say);
}

/**
 * The day each cell was first read in the round on display (설계 §13 「누른 칸의 읽은 날」), worked out once when the
 * record changes, not on each press: the read log's entries of that round (reading-rounds.js `roundLogEntries`, the
 * same rule as the finished round's picture) from the user-data DB and the old field. While it is worked out again for
 * the same round the line keeps the dates it had (a merge does not blink them away); a new press's announcement waits
 * for the new ones. Another round starts with none.
 * @param {StatsScreen} s @param {ReadingRecord} reading @param {number} round the round drawn (the finished one right after finishing)
 * @param {number | null} done that round's finish time; null for the round being read
 */
function prepareReadDates(s, reading, round, done) {
  const layout = s.layout;
  if (!layout) return;
  const key = `${round}:${done}:${s.readingKey}`;
  if (key === s.datesKey) return;
  if (!s.datesKey.startsWith(`${round}:${done}:`)) s.readDates = null;
  s.datesKey = key;
  s.datesReady = false;
  const prevDone = round > 1 ? roundDone(reading, round - 1) : null;
  const legacy = Array.isArray(reading.log) ? reading.log : [];
  void storedLogs().then((stored) => {
    if (!isLive(s) || s.datesKey !== key || s.layout !== layout) return;
    /** @type {Uint32Array | null} */
    let dates = null;
    try {
      const logs = [...stored, ...legacy];
      const entries = roundLogEntries({ round, done, prevDone, logs });
      if (entries) {
        // The first round's guard needs every entry when the round is finished; the round being read already has them all.
        const allEntries = round === 1 && done !== null ? roundLogEntries({ round: 1, done: null, prevDone: null, logs }) ?? [] : undefined;
        dates = cellFirstReads({ layout, round, entries, allEntries, countsOf: (bookId, chapter, n) => unitReadCounts(reading, bookId, chapter, n) });
      }
    } catch { dates = null; }
    s.readDates = dates;
    s.datesReady = true;
    settleCell(s);
  });
}

/**
 * The chapters whose verse numbers the grid shows now (each frame that draws numbers): fetch those not had yet, a few
 * at a time; one the view has left by its turn is skipped.
 * @param {StatsScreen} s @param {ReadonlyArray<number>} list
 */
function wantChapters(s, list) {
  s.chapterWanted = new Set(list);
  const pressed = s.announceCell >= 0 && s.layout ? chapterOfCell(s.layout, s.announceCell)?.chapterIndex : undefined;
  s.chapterQueue = s.chapterQueue.filter((k) => s.chapterWanted.has(k) || k === pressed);
  const now = Date.now();
  for (const k of list) {
    // A file that could not be had is tried again after CHAPTER_RETRY_MS (a passing server error), and at once when back online.
    if (s.chapters.get(k) === null && now - (s.chapterFailedAt.get(k) ?? 0) >= CHAPTER_RETRY_MS) s.chapters.delete(k);
    if (!s.chapters.has(k) && !s.chapterLoading.has(k) && !s.chapterQueue.includes(k)) s.chapterQueue.push(k);
  }
  pumpChapters(s);
}

/** @param {StatsScreen} s */
function pumpChapters(s) {
  while (isLive(s) && s.chapterLoading.size < CHAPTER_FETCHES && s.chapterQueue.length) {
    const k = /** @type {number} */ (s.chapterQueue.shift());
    if (s.chapters.has(k) || s.chapterLoading.has(k)) continue;
    s.chapterLoading.add(k);
    void fetchGridChapter(s, k);
  }
}

/**
 * Fetch chapter `k` (canon order) with the app's own chapter fetch (the service worker keeps the files). A file whose
 * verse count differs from `bible-units.json`'s count for it is not used: its numbers would sit on other cells.
 * @param {StatsScreen} s @param {number} k
 */
async function fetchGridChapter(s, k) {
  const L = /** @type {GridLayout} */ (s.layout);
  const bi = L.chapterBook[k];
  const chapter = k - L.bookFirstChapter[bi] + 1;
  /** @type {GridChapter} */
  let entry = null;
  try {
    const data = await loadChapter(L.books[bi].id, chapter);
    const verses = Array.isArray(data?.verses) ? data.verses : [];
    if (verses.length === L.books[bi].counts[chapter - 1]) {
      const kept = verses.map((v) => /** @type {BibleVerse} */ ({
        number: v.number, part: v.part, range_end: v.range_end, alt_ref: v.alt_ref, lxx_only: v.lxx_only, chapter_ref: v.chapter_ref,
      }));
      entry = { verses: kept, labels: kept.map((v) => formatVerseNumber(v)) };
    }
  } catch { entry = null; }
  s.chapterLoading.delete(k);
  if (!isLive(s) || s.layout !== L) return;
  s.chapters.set(k, entry);
  if (entry) { s.chapterFailedAt.delete(k); s.grid.redraw(); }
  else s.chapterFailedAt.set(k, Date.now());
  if (s.selected >= 0 && chapterOfCell(L, s.selected)?.chapterIndex === k) settleCell(s);
  pumpChapters(s);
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
  // 받지 못한 장 파일은 다시 받는다(절 번호, 누른 칸의 한 줄)
  for (const [k, entry] of s.chapters) if (!entry) s.chapters.delete(k);
  s.grid.redraw();
});

window.readingStats = { refresh: () => refresh() };

export {
  renderStats, decideAgain, STATUS_TEXT, percentLabel, doneDateLabel, finishedLine, canvasLabel, numberRows, bookLines, groupDigits, cellPlace, cellLine,
  cellSpoken, CELL_STATE, ZOOM_TEXT, readDateLabel,
};
