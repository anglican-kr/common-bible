// @ts-check
"use strict";

// 완독한 그림을 저장하고 공유한다(이슈 #1228, ADR-102 §11, 설계 docs/design/reading-grid.md §21). 저장하는 그림은 화면의 격자 그림(157×226칸)을
// 칸 하나를 8배로 키운 PNG이고, 한 장은 인스타그램 피드의 4:5(2160×2700)다. 그림 안의 오른쪽 아래 구석에 시작 화면의 십자가를 서명처럼
// 두고, 아래 글 띠에 그림의 제목, 작가와 연도, 사용자가 적은 이름, 「N번째 성서 완독」, 독서 기간, 읽은 시간을 적는다(사용자 결정
// 2026-12-25). 프로필 사진과 앱 이름은 넣지 않는다. 그림은 서버 없이 기기의 `canvas`로 만든다. 공유는 파일을 넘길 수 있으면 공유 창
// (`navigator.share`), 아니면 내려받기다.
// 이 모듈은 회차 번호를 받아 그 회차의 그림을 만든다. 지금은 통계 화면의 완독 직후 단추(stats.js)만 부르지만, 지난 회차의 그림 모음(#1229,
// 3.1)도 같은 함수로 만든다.
// 순수 블록(`EXPORT_CALC`)은 독서 기간과 읽은 시간을 세는 규칙, 글, 크기, 파일 이름을 계산하고, 만든 PNG를 넘길 곳을 정한다(`deliverPng`,
// 공유 창과 내려받기는 인자로 받는다). 저장소, DOM, 시계를 읽지 않는다.
// Imports reading-rounds.js `roundLogEntries` alone (the round's entries, shared with the grid's read dates). The caller (stats.js) hands in the reading record's round times, the read log, the books, the
// grid's RGBA bitmap (reading-grid.js `paintCells` with every cell read) and the picture's title, artist and year.

import { roundLogEntries } from "./reading-rounds.js";

/** @typedef {import("../types.js").BookEntry} BookEntry */
/**
 * 한 회차의 독서 기간과 읽은 시간(설계 §21 「세는 규칙」). `start`는 그 회차의 읽기 가운데 가장 이른 건의 시각, `seconds`는 그 회차의
 * 읽기에 든 초의 합이고, 알 수 없으면 null이다. `done`은 그 회차를 마친 시각(UTC 초)이다.
 * @typedef {{ round: number, done: number, start: number | null, seconds: number | null }} RoundSpan
 */
/**
 * 그림 아래 글 띠의 글(설계 §21 「글」). 빈 글자는 그 줄을 두지 않는다.
 * @typedef {{ title: string, by: string, name: string, round: string, period: string, time: string }} ExportTexts
 */
/**
 * 그림 한 장의 배치(px). 격자 그림은 (`picX`, `picY`)에서 `picWidth × picHeight`, 글은 그 아래에 `picX`부터 왼쪽 정렬이다. `cross`는
 * 그림 안의 십자가의 잉크 상자(`x`, `y`, `w`, `h`)와, 밝기를 잴 칸의 범위(`cells`: 왼쪽 위 칸, 그 칸부터 오른쪽 아래 끝까지)다.
 * @typedef {{ scale: number, picX: number, picY: number, picWidth: number, picHeight: number, width: number, height: number,
 *   lines: Array<{ key: keyof ExportTexts, y: number, size: number }>,
 *   cross: { x: number, y: number, w: number, h: number, cells: { x: number, y: number } } }} ExportLayout
 */

// ── BEGIN EXPORT_CALC ──

// 읽은 기록 한 건의 시간(초)으로 세는 위(Claude 판단, 설계 §21). 장 화면의 시간은 화면이 보이는 동안 흐르므로, 큰 화면에서 장을 열어 둔
// 채 자리를 비우면 몇 시간이 한 건에 들어간다. 가장 긴 장(시편 119편)을 천천히 읽어도 한 시간 안이다.
const LOG_ENTRY_MAX_SEC = 3600;
// 칸 하나를 키우는 배수: 157×226칸이 1256×1808px. 보간 없이 칸이 또렷하다.
const EXPORT_SCALE = 8;
// 한 장의 크기: 인스타그램 피드의 4:5를 2배로(사용자 결정 2026-12-25 「피드 크기에 맞추자」, 「피드 비율은 4:5」). 피드는 가로 1080px로
// 줄여 보인다. 3:4(1080×1440)는 Meta의 안내가 엇갈려(설계 §21) 고르지 않았다.
const EXPORT_WIDTH = 2160;
const EXPORT_HEIGHT = 2700;
// 글 띠의 줄: 크기와 앞 줄의 기준선부터의 간격(px). 가장 작은 줄(62px)은 한 장을 390px로 줄이면 11.2px, 피드의 1080px에서 31px다(기준
// 11px 이상, PM 지적 2026-12-25). 이름 줄이 없으면 완독 줄이 이름 줄의 간격을 쓴다.
/** @type {ReadonlyArray<{ key: keyof ExportTexts, size: number, gap: number }>} */
const EXPORT_LINES = Object.freeze([
  { key: "title", size: 128, gap: 150 },
  { key: "by", size: 66, gap: 92 },
  { key: "name", size: 74, gap: 150 },
  { key: "round", size: 74, gap: 100 },
  { key: "period", size: 62, gap: 96 },
  { key: "time", size: 62, gap: 88 },
]);
// 마지막 줄의 기준선 아래 여백과 그림 위 여백의 최소(px).
const EXPORT_BOTTOM = 100;
const EXPORT_MIN_TOP = 96;
// 그림에 적는 이름의 길이(프로필의 이름과 같다, profile.js `PROFILE_NAME_MAX`).
const EXPORT_NAME_MAX = 30;
// 시작 화면의 십자가(index.html `#launch-screen`의 SVG, scripts/generate_splash.py가 시작 그림에 그리는 것)의 잉크 상자. 494×671의
// 좌표에서 (30, 30)부터 (465, 642)까지다(Chromium에서 그려 잰 값, 2026-12-25). 맞춤은 이 잉크의 끝이다.
const CROSS_INK = Object.freeze({ x: 30, y: 30, w: 435, h: 612 });
// 그림 안의 십자가(사용자 결정 2026-12-25): 높이는 그림 높이의 8%, 오른쪽 끝과 아래 끝에서 그림 폭의 2.5%(여백은 PM의 기본값).
const CROSS_HEIGHT = 0.08;
const CROSS_MARGIN = 0.025;
// 십자가에는 정해진 색상이 없다: 구석이 어두우면 밝은 무채색, 밝으면 어두운 무채색을 70%로 칠한다(사용자 결정 2026-12-25). 밝기가 경계값
// 미만이면 어둡다(PM의 기본값). 두 색은 시안의 값이다.
const CROSS_TONE = Object.freeze({ light: "#f5f5f5", dark: "#141414", alpha: 0.7, threshold: 0.5 });

/** @param {unknown} x @returns {x is number} */
function isSpanTime(x) { return typeof x === "number" && Number.isSafeInteger(x) && x >= 0; }

/**
 * 한 회차의 독서 기간과 읽은 시간을 읽은 기록(`reading.log`와 사용자 자료 DB의 건)에서 센다(설계 §21 「세는 규칙」).
 * - 그 회차의 건은 reading-rounds.js `roundLogEntries`가 정한다(앞 회차를 마친 시각보다 늦고 이 회차를 마친 시각 이하, 같은 건은
 *   한 번, 형식이 틀린 건은 빼고). 누른 칸의 읽은 날도 같은 함수를 쓴다(설계 §13). 앞 회차를 마친 시각이 없으면 시작을 알 수 없다.
 * - 1회차는 시작의 경계가 없다. 그 회차를 마칠 때까지 통독에 드는 모든 장(전례 구분을 뺀 책)에 건이 하나라도 있어야 읽은 기록이 그 회차를
 *   다 담았다고 본다. 한 장이라도 건이 없으면 그 장은 읽은 기록이 생기기 전(2026-12-05 무렵)에 읽은 것이라 시작도 시간도 알 수 없다.
 *   모든 장에 건이 있어도 그 회차가 읽은 기록이 생긴 뒤에 시작했다는 보장은 아니다(기록 전에 읽은 장을 기록 뒤에 다시 읽었으면 그 앞의
 *   읽기는 빠진다). 어림으로 받아들인다.
 * - 시간은 건마다 `LOG_ENTRY_MAX_SEC`까지 더한다. 합이 0이면 알 수 없다.
 * @param {{ round: number, done: number | null, prevDone: number | null, logs: Iterable<unknown>, books: ReadonlyArray<BookEntry> }} a
 * @returns {RoundSpan | null} 그 회차를 마친 시각이 없으면 null
 */
function roundSpan({ round, done, prevDone, logs, books }) {
  if (!Number.isSafeInteger(round) || round < 1 || !isSpanTime(done)) return null;
  const unknown = { round, done, start: null, seconds: null };
  const entries = roundLogEntries({ round, done, prevDone, logs });
  if (!entries || !entries.length) return unknown;
  /** @type {Set<string>} */
  const chapters = new Set();
  let start = Infinity, seconds = 0;
  for (const [t, bookId, chapter, d] of entries) {
    if (t < start) start = t;
    seconds += Math.min(d, LOG_ENTRY_MAX_SEC);
    if (round === 1) chapters.add(`${bookId}:${chapter}`);
  }
  if (round === 1) {
    for (const book of books) {
      if (book.division === "liturgical") continue;
      for (let c = 1; c <= book.chapter_count; c++) if (!chapters.has(`${book.id}:${c}`)) return unknown;
    }
  }
  return { round, done, start, seconds: seconds > 0 ? seconds : null };
}

/** 세 자리마다 쉼표(stats.js `groupDigits`와 같다). @param {number} n @returns {string} */
function digits(n) {
  return String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** 보는 기기의 날짜(「2026.3.1」). @param {number} sec UTC 초 @returns {string} */
function shortDate(sec) {
  const d = new Date(sec * 1000);
  return `${d.getFullYear()}.${d.getMonth() + 1}.${d.getDate()}`;
}

/** 보는 기기의 달력에서 두 시각 사이의 날수, 두 날을 모두 센다. @param {number} a @param {number} b UTC 초 @returns {number} */
function daysBetween(a, b) {
  const da = new Date(a * 1000), db = new Date(b * 1000);
  const dayA = Date.UTC(da.getFullYear(), da.getMonth(), da.getDate());
  const dayB = Date.UTC(db.getFullYear(), db.getMonth(), db.getDate());
  return Math.round((dayB - dayA) / 86_400_000) + 1;
}

/**
 * 독서 기간의 글(PM의 기본값 2026-12-25): 「2026.3.1 – 2026.12.24 · 299일」. 시작을 모르면 마친 날만, 같은 날이면 「2026.12.24 · 1일」.
 * 시작이 마친 날보다 늦으면(기기 시계가 틀렸다) 마친 날만이다.
 * @param {number | null} start @param {number} done UTC 초 @returns {string}
 */
function periodLabel(start, done) {
  if (start === null || start > done) return shortDate(done);
  const days = daysBetween(start, done);
  if (days <= 1) return `${shortDate(done)} · 1일`;
  return `${shortDate(start)} – ${shortDate(done)} · ${digits(days)}일`;
}

/**
 * 읽은 시간의 글(PM의 기본값 2026-12-25): 한 시간 이상은 「약 N시간」(반올림), 그 아래는 「약 N분」(1분 아래는 1분). 모르면 빈 글자다.
 * @param {number | null} seconds @returns {string}
 */
function durationLabel(seconds) {
  if (seconds === null || !(seconds > 0)) return "";
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `읽은 시간 약 ${minutes}분`;
  return `읽은 시간 약 ${digits(Math.round(seconds / 3600))}시간`;
}

/** 「N번째」: 1은 「첫 번째」(stats.js `finishedLine`과 같다). @param {number} n @returns {string} */
function exportOrdinal(n) {
  return n === 1 ? "첫 번째" : `${n}번째`;
}

/** 그림에 적는 이름: 앞뒤 빈칸을 빼고 `EXPORT_NAME_MAX`자까지. @param {unknown} name @returns {string} */
function exportName(name) {
  return typeof name === "string" ? [...name.trim()].slice(0, EXPORT_NAME_MAX).join("").trim() : "";
}

/**
 * 글 띠의 글(사용자 결정 2026-12-25: 제목, 작가, 이름, 「N번째 성서 완독」, 독서 기간, 읽은 시간. 연도는 작가 옆에, 이름은 완독 줄 위의
 * 한 줄). 2회차부터 「2번째 성서 완독」은 PM의 기본값이다.
 * @param {{ span: RoundSpan, title: string, artist: string, year: string, name?: string }} a
 * @returns {ExportTexts}
 */
function exportTexts({ span, title, artist, year, name = "" }) {
  return {
    title: title.trim(),
    by: [artist.trim(), year.trim()].filter(Boolean).join(", "),
    name: exportName(name),
    round: `${exportOrdinal(span.round)} 성서 완독`,
    period: periodLabel(span.start, span.done),
    time: durationLabel(span.seconds),
  };
}

/**
 * 그림 한 장의 배치(설계 §21 「그림」). 격자 그림은 칸을 `EXPORT_SCALE`배로 키워 가로 가운데에 두고, 글 띠는 그 아래에 둔다. 한 장은
 * `EXPORT_WIDTH × EXPORT_HEIGHT`이고, 글 띠의 높이만큼 그림을 위로 올린다. 위 여백이 `EXPORT_MIN_TOP`보다 작아지면(칸이나 줄이 더 많은 경우)
 * 그 여백을 지키고 한 장을 늘린다. 빈 글의 줄은 두지 않는다. 십자가는 그림 안의 오른쪽 아래 구석이다. 크기는 모두 정수 px다.
 * @param {number} cols @param {number} rows @param {ExportTexts} texts
 * @returns {ExportLayout}
 */
function exportLayout(cols, rows, texts) {
  const scale = EXPORT_SCALE;
  const picWidth = cols * scale, picHeight = rows * scale;
  /** @type {Array<{ key: keyof ExportTexts, size: number, gap: number }>} */
  const plan = [];
  for (const line of EXPORT_LINES) {
    if (!texts[line.key]) continue;
    // 이름 줄이 없으면 완독 줄이 기록의 첫 줄이라 이름 줄의 간격을 쓴다
    const gap = line.key === "round" && !texts.name ? /** @type {number} */ (EXPORT_LINES.find((l) => l.key === "name")?.gap) : line.gap;
    plan.push({ key: line.key, size: line.size, gap });
  }
  const band = plan.reduce((a, l) => a + l.gap, 0) + EXPORT_BOTTOM;
  const picY = Math.max(EXPORT_MIN_TOP, EXPORT_HEIGHT - band - picHeight);
  const picX = Math.round((Math.max(EXPORT_WIDTH, picWidth + 2 * EXPORT_MIN_TOP) - picWidth) / 2);
  /** @type {ExportLayout["lines"]} */
  const lines = [];
  let y = picY + picHeight;
  for (const l of plan) { y += l.gap; lines.push({ key: l.key, y, size: l.size }); }
  const width = Math.max(EXPORT_WIDTH, picWidth + 2 * EXPORT_MIN_TOP);
  const height = Math.max(EXPORT_HEIGHT, y + EXPORT_BOTTOM);
  // 십자가의 잉크: 오른쪽 끝과 아래 끝이 그림의 끝에서 여백만큼 안쪽(맞춤은 잉크의 끝, 사용자 결정 2026-12-25)
  const h = Math.round(picHeight * CROSS_HEIGHT);
  const w = Math.round((h * CROSS_INK.w) / CROSS_INK.h);
  const m = Math.round(picWidth * CROSS_MARGIN);
  const cx = picX + picWidth - m - w, cy = picY + picHeight - m - h;
  // 밝기를 잴 칸: 잉크의 상자에 여백을 더한 구석(그림의 오른쪽 아래 끝까지)
  const cells = { x: Math.max(0, Math.floor((cx - m - picX) / scale)), y: Math.max(0, Math.floor((cy - m - picY) / scale)) };
  return { scale, picX, picY, picWidth, picHeight, width, height, lines, cross: { x: cx, y: cy, w, h, cells } };
}

/**
 * 십자가를 밝게 칠할지(설계 §21 「그림 안의 십자가」). 구석의 칸들(`from`의 칸부터 오른쪽 아래 끝까지)의 밝기(Rec. 709 계수, sRGB 값을
 * 그대로 0-1로)를 평균해 `CROSS_TONE.threshold` 미만이면 어두운 구석이라 밝게 칠한다. 가운데(경계값과 같음)는 어둡게 칠한다. 투명한 칸
 * (마지막 줄의 남는 칸)은 세지 않고, 셀 칸이 없으면 밝은 종이 위라 어둡게 칠한다.
 * @param {ArrayLike<number>} rgba `cols × rows`칸의 RGBA @param {number} cols @param {number} rows @param {{ x: number, y: number }} from
 * @returns {{ lum: number | null, light: boolean }}
 */
function crossTone(rgba, cols, rows, from) {
  let sum = 0, n = 0;
  for (let y = Math.max(0, from.y); y < rows; y++) {
    for (let x = Math.max(0, from.x); x < cols; x++) {
      const i = (y * cols + x) * 4;
      if (!rgba[i + 3]) continue;
      sum += 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
      n++;
    }
  }
  if (!n) return { lum: null, light: false };
  // Rounded so that an exact middle (half black, half white) is not tipped by floating-point error.
  const lum = Math.round((sum / n / 255) * 1e6) / 1e6;
  return { lum, light: lum < CROSS_TONE.threshold };
}

/** 저장하는 파일의 이름(PM의 기본값 2026-12-25). 개인정보 없이, 회차 번호만. @param {number} round @returns {string} */
function exportFileName(round) {
  return `via-media-round-${round}.png`;
}

/**
 * 만든 PNG를 넘긴다(설계 §21 「단추와 넘기기」). 터치 기기(`env.touch`, 휴대폰과 태블릿)이고 파일을 공유할 수 있으면 공유 창을 열고, 아니면
 * 내려받는다. 큰 화면의 공유 창(Windows 등)에는 파일로 저장하는 항목이 없어 「그림 저장」을 눌러도 파일을 얻지 못하기 때문이다(Claude 판단,
 * PR 전 리뷰 2026-12-25). 공유 창은 누른 직후에만 열 수 있으므로 PNG는 미리 만들어 두고 누른 자리에서 부른다(diagnostics.js `sendReport`와
 * 같다).
 * - "shared": 공유 창에서 보낼 곳을 골랐다
 * - "cancelled": 공유 창을 닫았다. 오류로 알리지 않는다
 * - "refused": 공유 창이 거절되었고(`NotAllowedError`, 누른 뒤 시간이 지났다) `env.retry`가 참이라 내려받지 않았다. 다시 누르면 열린다
 * - "downloaded": 내려받기를 시작했다. 공유 창이 없거나, 그 밖의 이유로 거절되었을 때도
 * @param {Blob} blob @param {string} name 파일 이름
 * @param {{ navigator: Pick<Navigator, "share" | "canShare">, File?: typeof File, touch: boolean, retry?: boolean,
 *   download: (blob: Blob, name: string) => void }} env
 * @returns {Promise<"shared" | "cancelled" | "refused" | "downloaded">}
 */
async function deliverPng(blob, name, env) {
  const nav = env.navigator;
  /** @type {ShareData | null} */
  let data = null;
  try {
    if (env.touch && env.File) data = { files: [new env.File([blob], name, { type: "image/png" })] };
  } catch { /* no File constructor: download */ }
  if (data && typeof nav.share === "function" && typeof nav.canShare === "function" && nav.canShare(data)) {
    try {
      await nav.share(data);
      return "shared";
    } catch (e) {
      // A DOMException; not every engine makes it an Error, so read the name only.
      const why = /** @type {{ name?: unknown } | null} */ (e)?.name;
      if (why === "AbortError") return "cancelled";
      if (why === "NotAllowedError" && env.retry) return "refused";
      // Refused for another reason, or failed: download instead.
    }
  }
  env.download(blob, name);
  return "downloaded";
}

// ── END EXPORT_CALC ──

// 시작 화면의 십자가 경로(index.html `#launch-screen`의 두 `path`의 `d`와 같다. art-export.test.js가 비교한다). 파일을 받지 않고 코드에 두어
// 오프라인에서도 그리고, CSP의 `img-src`를 거치지 않는다.
const CROSS_PATHS = Object.freeze(["M197 30c4.07.73 7.92 1.88 11.88 3.06 13.35 3.7 26.07 2.29 39.12-2.06q3.69.87 7.31 1.94c12.84 3.43 26 3.26 38.37-2.1C296 30 296 30 299 31l-.52 1.68-2.36 7.7-.81 2.63A102 102 0 0 0 290.62 74v3.68c.17 12.67 2.07 24.89 4.38 37.32l1.3 7.29.39 2.15.37 2.08c4.45 25.17 4.63 60.1-7.06 83.48l1.64-.5c12.38-3.76 24.54-6.76 37.36-8.5l2.67-.4c5.5-.7 11.04-.73 16.58-.79l2.27-.04c12.34-.01 23.93 2.66 35.67 6.23 25.5 7.69 46 6.6 70.9-2.32q3.94-1.38 7.91-2.68l-.59 2.09q-1.22 4.45-2.41 8.91l-.64 2.2c-2.94 11.04-1.9 21.86 1.67 32.58 1.89 6.26 2.26 10.57.1 16.78-4.2 12.22-4.37 23.33-.1 35.57A57 57 0 0 1 465 307l-2-.61c-30.5-9.27-53.77-9.38-84.48-2.1l-2.66.62-2.33.57c-8.36 1.73-16.66 1.76-25.15 1.77h-2.24c-19.47-.03-37.36-3.2-56.14-8.25a738 738 0 0 0 2.57 40.23l1.22 14.08c5.4 61.63 3.44 120.28-4 181.68l-.28 2.2-1.25 10.27a317 317 0 0 0-2.57 37.73l-.01 2.25c0 17.22 1.84 34.07 7.68 50.36.64 2.2.64 2.2-.36 4.2l-2.23-.84-2.96-1.1-2.92-1.09c-5.55-1.87-10.76-2.23-16.58-2.28l-2.43-.03c-5.64.06-9.63 1.14-14.7 3.64-4.1 1.31-7.44-.63-11.18-2.3-11.48-3.28-23.32-1.27-34.16 3l-2.84 1-2-1 .73-1.82c2.65-7.16 4.16-14.29 5.46-21.8l.5-2.93c5.03-30.26.38-60.2-3.22-90.37l-.4-3.35-1.96-16.2c-3-24.52-4.57-48.95-4.61-73.65l-.01-3.92c-.05-31.14 2.68-62.03 5.6-93.01A2156 2156 0 0 0 206 299l-2.29.57-12.72 3.2c-13.87 3.4-27.6 4.67-41.87 4.67H147c-14.08 0-27.3-2.2-40.99-5.44q-4.1-.89-8.19-1.75l-2.98-.67c-22.54-4.6-43.3.89-64.83 7.42l4.19-12.56c2.52-10.87 1.01-21.56-2.22-32.04-1.65-5.76-2.66-10.02-.1-15.59 5.93-13.15 4-27.62-.87-40.78-1-3.03-1-3.03 0-5.03l3.45 1.4c26.87 10.52 48.96 11.32 76.61 3.04 8.66-2.58 16.88-4.88 25.94-5.44l2.09-.13c20.53-1.07 47.22.78 65.91 10.13l-.73-2.18c-11.16-35.75-8.67-71.42-1.45-107.58a117 117 0 0 0-2.19-55.98c-.89-3.17-1.66-6.37-2.44-9.57zm41.57 8.22c-4.76 1.04-9.34 1.1-14.2 1.1h-2.63A80 80 0 0 1 204 37l.8 3.23c6.8 28.2 4.35 53.3-1.08 81.47-5.91 30.89-3.2 63.6 7.28 93.3-5.5-.66-10.67-1.9-16-3.37-24.75-6.68-52.83-11.17-77.85-3.3-3.48 1.08-6.99 2.06-10.5 3.05l-5.52 1.6c-21.26 6.26-42.5 3.17-63.13-3.98l.44 2.64c1.98 12.73 3.54 26.58-2.55 38.55-2.44 4.98 1.13 12.91 2.41 17.95 2.62 10.71 1.53 20.14-.3 30.86l1.63-.33q2.58-.53 5.18-1.03 3.28-.66 6.54-1.44c20.3-4.5 39.82-2.46 59.89 2.17A181 181 0 0 0 210 293c.27 10.25-.59 20.32-1.5 30.51l-.46 5.34q-.6 7-1.23 14l-2.63 30.03c-1.22 13.85-2.3 27.71-2.38 41.62l-.02 2.75c-.27 44.54 4.54 88.15 9.96 132.3 3.28 26.76 3.07 51.88-1.74 78.45l-1 6 2.46-.44c13.25-2.22 23.74-1.83 36.54 2.44 1.83-.52 1.83-.52 3.81-1.37 11.07-4.39 22.76-2.9 34.19-.63a299 299 0 0 0-2.5-18.31c-4.7-29.26-1.09-57.94 2.47-87.15 1.26-10.4 2.45-20.82 3.65-31.23l.7-6.11c5.66-48.62 3.08-97.52-1.64-146.1-1-10.25-1.86-20.52-2.73-30.78l-1.25-14.37-.22-2.47L284 292l2.93 1.02c7.33 2.52 14.54 4.81 22.2 6.17l2.65.48c25.38 4.45 49.5 3.98 74.55-1.81 22.21-5.06 42.5-5.5 64.67.14q3 .54 6 1l-.48-3.47c-1.5-12.14-.9-23.28 2.7-34.98 1.21-5.51.07-9.96-1.78-15.18-3.17-11.11-2.08-24.04-.44-35.37l-3.87.75-2.8.54c-2.44.52-4.82 1.1-7.23 1.73-18.08 4.68-35.25 4.24-53.1-1.02l-5.5-1.57q-4.2-1.18-8.37-2.41l-2.55-.75-2.24-.67c-28.55-7.33-60 1.57-87.34 9.4l1.17-3.75c9.67-31.74 12.42-64.13 5.36-96.7-.88-4.25-1.55-8.52-2.22-12.8l-.37-2.4A167 167 0 0 1 286 83l-.23-3.79c-.44-10.69 1.2-20.54 3.54-30.97l.7-3.11q.3-1.37.64-2.78C291 40 291 40 290 37l-3.33.98c-5.13 1.27-10.1 1.36-15.36 1.33h-2.94c-5.42-.06-10.24-.52-15.5-2-5.57-1.55-8.86-.77-14.3.9", "M256.31 43c9.86 2.67 18.73 1.6 28.69 0 1.53 3.07.4 5.33-.37 8.63-5.6 24.13-1.54 48 3.01 71.96 5.39 28.37 1.95 55.58-5.34 83.18-1.04 4.09-2.02 8.02-2.3 12.23l2 2c1.78-.14 1.78-.14 3.95-.7l2.45-.6 2.6-.7 2.57-.69q2.7-.72 5.38-1.47c28.76-7.83 58.18-10.71 87.05-1.84l4.18 1.19q3.45.98 6.91 2.01c17.94 4.91 37.41 1.88 54.91-3.2l-.22 1.7c-1.46 12.63-1.2 23.27 3.22 35.3 1.26 3.79.48 5.1-.87 8.81-3.77 10.38-3.76 20.37-2.13 31.19-3.3 1.65-6.63 0-10.06-.87-5.98-1.47-11.77-2.88-17.94-3.13l-3.09-.16c-9.29-.25-17.89 1.22-26.91 3.16l-10.98 2.3-7.64 1.63c-28.52 6.03-59.53 2.85-87.12-6.36A22 22 0 0 0 281 288l-1 1c.01 2.5.1 4.95.25 7.44l.14 2.5c.73 12.04 1.86 24.05 2.93 36.07 4.02 45.13 4.02 45.13 5.06 63.93l.21 3.8c.95 19.02.44 38-.78 57.01l-.2 3.12a1359 1359 0 0 1-4.11 49.82l-.33 3.28c-.98 9.86-2 19.72-3.16 29.57-2.82 24.48-4.77 50.94.33 75.25.66 3.21.66 3.21.66 7.21l-3-.32c-10.38-.97-19.12-.22-29.14 3-2.4.41-3.68-.14-5.92-1.05-7.57-2.7-14.85-2.81-22.8-2.15l-3.5.3-2.64.22.37-2.07c5.31-30.62 3.14-59.24-.06-89.9-3.81-36.86-7.44-73.44-7.56-110.53l-.02-2.98c-.12-30.45 2.8-60.74 5.6-91.04l1.8-19.57c.7-7.61 1.36-15.27.87-22.91l-1-1c-5.8.48-11.1 1.77-16.69 3.38-21.17 5.82-44.55 8.55-66.37 5.5l-2.8-.39c-9.98-1.46-19.75-3.8-29.54-6.19-18.6-4.45-36.28-1.53-54.6 2.7l.06-1.78c.35-11.3.35-21.45-3.28-32.22-1.2-4.6.23-8.13 1.77-12.5 1.9-6.2 1.78-12.18 1.64-18.62l-.04-3.48L44 216l1.8.37 5.29 1.05 5.6 1.14a101 101 0 0 0 20.44 1.81h3.3A92 92 0 0 0 107 216l3.54-1.09q3.08-.96 6.14-1.98c9.75-2.73 19.15-3.29 29.26-3.24H148c18.07.1 34.5 3.13 51.9 7.9l2.61.73 4.87 1.34c5.4 1.45 5.4 1.45 7.62.34.44-4.68-.27-8.17-1.75-12.62-9.22-28.54-10.3-59.09-4.78-88.4 4.32-23.1 7.27-45.52 2.19-68.85C210 47 210 47 210 43l2.43.48c4.27.62 8.44.75 12.76.77l2.55.01a51 51 0 0 0 16.04-2.65c4.45-1.22 8.25.1 12.53 1.39M247 191c-1.96 9.15-2.31 18-2.26 27.31q.01 3.48-.01 6.96c-.01 7.75.22 15.2 2.27 22.73h2c.88-4.7 1.3-9.36 1.56-14.12l.13-2.28c1.54-29.49 1.54-29.49-2.69-40.6zm-60 63 1 2c1.83.41 1.83.41 4.23.63l2.66.26 2.86.24 2.92.25c14.02 1.15 27.39.18 41.33-1.38l-1-3a118 118 0 0 0-16.56-1.17h-2.39l-4.97-.02-7.53-.03-4.86-.01-2.23-.02c-5.37.02-10.27.91-15.46 2.25m66 0 1 2c1.74.41 1.74.41 4.02.63l2.52.26 2.71.24 2.78.25c14.2 1.22 27.84.13 41.97-1.38l-1-3a118 118 0 0 0-16.56-1.17h-2.39l-4.97-.02-7.53-.03-4.86-.01-2.23-.02c-5.37.02-10.27.91-15.46 2.25m-6 7c-2.18 8.58-2.3 16.8-2.26 25.59q.01 3.6-.01 7.22c-.01 8 .29 15.39 2.27 23.19h2c2.15-19.06 1.95-36.92 0-56z"]);

// ── 그리기(설계 §21 「그림」) ──

// 바탕과 글의 색은 테마와 상관없이 하나다(PM의 기본값 2026-12-25). 밝은 종이색.
const EXPORT_COLORS = Object.freeze({ paper: "#f6f2e9", text: "#26231f", muted: "#6a645a", rule: "#d8d0c2" });
// 글꼴을 기다리는 위(ms). 넘으면 있는 글꼴로 그린다.
const FONT_WAIT_MS = 3000;

/**
 * 앱의 글꼴: 제목은 본문 글꼴(`--font-body`), 나머지는 화면 글꼴(`--font-ui`). 사용자가 설정에서 고른 글꼴이다.
 * @returns {{ title: string, ui: string }}
 */
function appFonts() {
  const css = getComputedStyle(document.documentElement);
  const body = css.getPropertyValue("--font-body").trim() || "serif";
  const ui = css.getPropertyValue("--font-ui").trim() || "sans-serif";
  return { title: body, ui };
}

/**
 * 그 글에 쓸 글꼴을 받아 둔다. 한글 글꼴은 글자 범위마다 나뉜 파일이 많아 `document.fonts.load`에 글을 함께 넘긴다. `FONT_WAIT_MS`가
 * 지나거나 실패하면 기다리지 않는다.
 * @param {ReadonlyArray<[string, string]>} specs `[font, text]`
 * @returns {Promise<void>}
 */
async function loadFonts(specs) {
  const fonts = /** @type {FontFaceSet | undefined} */ (document.fonts);
  if (!fonts || typeof fonts.load !== "function") return;
  const all = Promise.all(specs.map(([font, text]) => fonts.load(font, text).catch(() => [])));
  await Promise.race([all, new Promise((resolve) => setTimeout(resolve, FONT_WAIT_MS))]);
}

/**
 * 그림 한 장을 `canvas`에 그린다.
 * @param {{ rgba: Uint8ClampedArray, cols: number, rows: number, texts: ExportTexts, fonts?: { title: string, ui: string },
 *   colors?: { paper: string, text: string, muted: string, rule: string } }} a
 *   `rgba`는 `cols × rows`칸의 RGBA(reading-grid.js `paintCells`)
 * @returns {Promise<HTMLCanvasElement>}
 */
async function drawExport({ rgba, cols, rows, texts, fonts = appFonts(), colors = EXPORT_COLORS }) {
  const L = exportLayout(cols, rows, texts);
  const fontOf = (/** @type {keyof ExportTexts} */ key, /** @type {number} */ size) =>
    key === "title" ? `600 ${size}px ${fonts.title}`
      : `${key === "name" ? 700 : key === "round" ? 600 : 400} ${size}px ${fonts.ui}`;
  await loadFonts(L.lines.map((l) => [fontOf(l.key, l.size), texts[l.key]]));

  const canvas = document.createElement("canvas");
  canvas.width = L.width;
  canvas.height = L.height;
  const ctx = /** @type {CanvasRenderingContext2D} */ (canvas.getContext("2d"));
  ctx.fillStyle = colors.paper;
  ctx.fillRect(0, 0, L.width, L.height);

  // 칸 하나가 정수배의 정사각형이다. 작은 비트맵을 보간 없이 키운다.
  const small = document.createElement("canvas");
  small.width = cols;
  small.height = rows;
  const sctx = /** @type {CanvasRenderingContext2D} */ (small.getContext("2d"));
  sctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), cols, rows), 0, 0);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(small, 0, 0, cols, rows, L.picX, L.picY, L.picWidth, L.picHeight);
  drawCross(ctx, L, crossTone(rgba, cols, rows, L.cross.cells).light);

  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  for (const line of L.lines) {
    ctx.font = fontOf(line.key, line.size);
    // 그림의 폭보다 긴 글(긴 이름, 긴 제목)은 가로로 눌리지 않게 글자를 줄여 맞춘다
    const wide = ctx.measureText(texts[line.key]).width;
    if (wide > L.picWidth) ctx.font = fontOf(line.key, Math.max(1, Math.floor((line.size * L.picWidth) / wide)));
    ctx.fillStyle = line.key === "title" || line.key === "name" || line.key === "round" ? colors.text : colors.muted;
    ctx.fillText(texts[line.key], L.picX, line.y, L.picWidth);
    // 작품의 글(제목, 작가)과 기록의 글 사이의 가는 선
    if (line.key === "by") {
      ctx.fillStyle = colors.rule;
      ctx.fillRect(L.picX, line.y + 50, 100, 4);
    }
  }
  return canvas;
}

/**
 * 그림 안의 십자가(사용자 결정 2026-12-25). 잉크의 왼쪽 위가 `L.cross`의 왼쪽 위에 오고 잉크의 높이가 `L.cross.h`가 되게, 밝은 무채색이나
 * 어두운 무채색을 `CROSS_TONE.alpha`로 매끈하게 칠한다(칸에 맞추지 않는다). `Path2D`가 없는 브라우저에서는 그리지 않고 저장한다.
 * @param {CanvasRenderingContext2D} ctx @param {ExportLayout} L @param {boolean} light
 */
function drawCross(ctx, L, light) {
  if (typeof Path2D !== "function") return;
  try {
    const k = L.cross.h / CROSS_INK.h;
    ctx.save();
    ctx.globalAlpha = CROSS_TONE.alpha;
    ctx.fillStyle = light ? CROSS_TONE.light : CROSS_TONE.dark;
    ctx.translate(L.cross.x - CROSS_INK.x * k, L.cross.y - CROSS_INK.y * k);
    ctx.scale(k, k);
    for (const d of CROSS_PATHS) ctx.fill(new Path2D(d));
    ctx.restore();
  } catch { /* drawn without the cross */ }
}

/** `canvas`를 PNG로. @param {HTMLCanvasElement} canvas @returns {Promise<Blob>} */
function canvasPng(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error("toBlob"))), "image/png");
  });
}

/** 내려받기 링크를 눌러 파일을 내려받는다(bookmark-menu.js `exportBookmarks`와 같다). @param {Blob} blob @param {string} name */
function downloadBlob(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.hidden = true;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // Safari starts the download after the click returns; revoking at once can cancel it.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

/**
 * 회차 하나의 그림 PNG와 파일 이름을 만든다(통계 화면의 완독 직후 단추, 뒤에 지난 회차의 그림 모음 #1229). `name`은 그림에 적는 이름이고
 * 비면 그 줄을 두지 않는다.
 * @param {{ round: number, done: number | null, prevDone: number | null, logs: Iterable<unknown>, books: ReadonlyArray<BookEntry>,
 *   rgba: Uint8ClampedArray, cols: number, rows: number, title: string, artist: string, year: string, name?: string }} a
 * @returns {Promise<{ blob: Blob, name: string, texts: ExportTexts } | null>} 그 회차를 마친 시각이 없으면 null
 */
async function makeRoundPng(a) {
  const span = roundSpan(a);
  if (!span) return null;
  const texts = exportTexts({ span, title: a.title, artist: a.artist, year: a.year, name: a.name });
  const canvas = await drawExport({ rgba: a.rgba, cols: a.cols, rows: a.rows, texts });
  try {
    const blob = await canvasPng(canvas);
    return { blob, name: exportFileName(a.round), texts };
  } finally {
    // Free the large bitmap at once, made or not: iOS counts every live canvas against one memory budget.
    canvas.width = canvas.height = 0;
  }
}

export {
  LOG_ENTRY_MAX_SEC, EXPORT_SCALE, EXPORT_WIDTH, EXPORT_HEIGHT, EXPORT_NAME_MAX, EXPORT_COLORS, CROSS_INK, CROSS_PATHS, CROSS_TONE, crossTone,
  exportName, roundSpan, periodLabel, durationLabel, exportTexts, exportLayout, exportFileName, drawExport,
  canvasPng, deliverPng, downloadBlob, makeRoundPng,
};
