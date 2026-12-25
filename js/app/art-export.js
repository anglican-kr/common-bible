// @ts-check
"use strict";

// 완독한 그림을 저장하고 공유한다(이슈 #1228, ADR-102 §11, 설계 docs/design/reading-grid.md §21). 저장하는 그림은 화면의 격자 그림(157×226칸)을
// 칸 하나를 정수배로 키운 PNG이고, 아래 글 띠에 그림의 제목, 작가와 연도, 「N번째 완독」, 독서 기간, 읽은 시간을 적는다(사용자 결정
// 2026-12-25). 이름, 프로필 사진, 앱 이름은 넣지 않는다. 그림은 서버 없이 기기의 `canvas`로 만든다. 공유는 파일을 넘길 수 있으면 공유 창
// (`navigator.share`), 아니면 내려받기다.
// 이 모듈은 회차 번호를 받아 그 회차의 그림을 만든다. 지금은 통계 화면의 완독 직후 단추(stats.js)만 부르지만, 지난 회차의 그림 모음(#1229,
// 3.1)도 같은 함수로 만든다.
// 순수 블록(`EXPORT_CALC`)은 독서 기간과 읽은 시간을 세는 규칙, 글, 크기, 파일 이름을 계산하고, 만든 PNG를 넘길 곳을 정한다(`deliverPng`,
// 공유 창과 내려받기는 인자로 받는다). 저장소, DOM, 시계를 읽지 않는다.
// Leaf module: no imports. The caller (stats.js) hands in the reading record's round times, the read log, the books, the
// grid's RGBA bitmap (reading-grid.js `paintCells` with every cell read) and the picture's title, artist and year.

/** @typedef {import("../types.js").BookEntry} BookEntry */
/**
 * 한 회차의 독서 기간과 읽은 시간(설계 §21 「세는 규칙」). `start`는 그 회차의 읽기 가운데 가장 이른 건의 시각, `seconds`는 그 회차의
 * 읽기에 든 초의 합이고, 알 수 없으면 null이다. `done`은 그 회차를 마친 시각(UTC 초)이다.
 * @typedef {{ round: number, done: number, start: number | null, seconds: number | null }} RoundSpan
 */
/**
 * 그림 아래 글 띠의 글(설계 §21 「글」). 빈 글자는 그 줄을 두지 않는다.
 * @typedef {{ title: string, by: string, round: string, period: string, time: string }} ExportTexts
 */
/**
 * 그림 한 장의 배치(px). 그림은 (`margin`, `margin`)에서 `picWidth × picHeight`, 글 띠는 그 아래 `bandTop`부터다.
 * @typedef {{ scale: number, margin: number, picWidth: number, picHeight: number, bandTop: number, width: number, height: number,
 *   lines: Array<{ key: keyof ExportTexts, y: number, size: number }> }} ExportLayout
 */

// ── BEGIN EXPORT_CALC ──

// 읽은 기록 한 건의 시간(초)으로 세는 위(Claude 판단, 설계 §21). 장 화면의 시간은 화면이 보이는 동안 흐르므로, 큰 화면에서 장을 열어 둔
// 채 자리를 비우면 몇 시간이 한 건에 들어간다. 가장 긴 장(시편 119편)을 천천히 읽어도 한 시간 안이다.
const LOG_ENTRY_MAX_SEC = 3600;
// 칸 하나를 키우는 배수(PM의 기본값 2026-12-25): 157×226칸이 1256×1808px. 보간 없이 칸이 또렷하다.
const EXPORT_SCALE = 8;

/** @param {unknown} x @returns {x is number} */
function isSpanTime(x) { return typeof x === "number" && Number.isSafeInteger(x) && x >= 0; }

/**
 * 한 회차의 독서 기간과 읽은 시간을 읽은 기록(`reading.log`와 사용자 자료 DB의 건)에서 센다(설계 §21 「세는 규칙」).
 * - 그 회차의 읽기는 앞 회차를 마친 시각(`prevDone`)보다 늦고 이 회차를 마친 시각(`done`) 이하에 센 건이다. 건이 어느 회차의 칸을
 *   칠했는지는 묻지 않는다. 그래서 모든 건이 한 회차에만 들어가고, 앞 회차 동안 더 읽어 둔 장은 앞 회차의 시간이다.
 * - 2회차부터 앞 회차를 마친 시각이 없으면(이 기능 전에 마친 회차, 옛 버전 기기가 마치고 아직 적지 않은 회차) 시작을 알 수 없다.
 * - 1회차는 시작의 경계가 없다. 그 회차를 마칠 때까지 통독에 드는 모든 장(전례 구분을 뺀 책)에 건이 하나라도 있어야 읽은 기록이 그 회차를
 *   다 담았다고 본다. 한 장이라도 건이 없으면 그 장은 읽은 기록이 생기기 전(2026-12-05 무렵)에 읽은 것이라 시작도 시간도 알 수 없다.
 *   모든 장에 건이 있어도 그 회차가 읽은 기록이 생긴 뒤에 시작했다는 보장은 아니다(기록 전에 읽은 장을 기록 뒤에 다시 읽었으면 그 앞의
 *   읽기는 빠진다). 어림으로 받아들인다.
 * - 같은 건이 둘(DB와 옛 필드)이면 한 번만 센다. 형식이 틀린 건은 건너뛴다.
 * - 시간은 건마다 `LOG_ENTRY_MAX_SEC`까지 더한다. 합이 0이면 알 수 없다.
 * @param {{ round: number, done: number | null, prevDone: number | null, logs: Iterable<unknown>, books: ReadonlyArray<BookEntry> }} a
 * @returns {RoundSpan | null} 그 회차를 마친 시각이 없으면 null
 */
function roundSpan({ round, done, prevDone, logs, books }) {
  if (!Number.isSafeInteger(round) || round < 1 || !isSpanTime(done)) return null;
  const unknown = { round, done, start: null, seconds: null };
  if (round >= 2 && !isSpanTime(prevDone)) return unknown;
  const lower = round >= 2 ? /** @type {number} */ (prevDone) : -1;
  /** @type {Set<string>} */
  const seen = new Set();
  /** @type {Set<string>} */
  const chapters = new Set();
  let start = Infinity, seconds = 0, count = 0;
  for (const e of logs) {
    if (!Array.isArray(e) || e.length < 4) continue;
    const [t, bookId, chapter, d] = e;
    if (!isSpanTime(t) || typeof bookId !== "string" || bookId === "" || !Number.isSafeInteger(chapter) || chapter < 1 || !isSpanTime(d)) continue;
    if (t <= lower || t > done) continue;
    const key = JSON.stringify(e);
    if (seen.has(key)) continue;
    seen.add(key);
    count++;
    if (t < start) start = t;
    seconds += Math.min(d, LOG_ENTRY_MAX_SEC);
    if (round === 1) chapters.add(`${bookId}:${chapter}`);
  }
  if (!count) return unknown;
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

/**
 * 글 띠의 글(사용자 결정 2026-12-25: 제목, 작가, 「N번째 완독」, 마친 날, 독서 기간, 읽은 시간. 연도는 작가 옆에).
 * @param {{ span: RoundSpan, title: string, artist: string, year: string }} a
 * @returns {ExportTexts}
 */
function exportTexts({ span, title, artist, year }) {
  return {
    title: title.trim(),
    by: [artist.trim(), year.trim()].filter(Boolean).join(", "),
    round: `${exportOrdinal(span.round)} 완독`,
    period: periodLabel(span.start, span.done),
    time: durationLabel(span.seconds),
  };
}

/**
 * 그림 한 장의 배치. 그림은 칸 하나를 `scale`배로 키우고 둘레에 여백을 둔다. 글 띠는 그림 아래에 글의 줄마다 크기와 기준선을 둔다.
 * 빈 글의 줄은 두지 않는다. 크기는 모두 정수 px다.
 * @param {number} cols @param {number} rows @param {ExportTexts} texts @param {number} [scale]
 * @returns {ExportLayout}
 */
function exportLayout(cols, rows, texts, scale = EXPORT_SCALE) {
  const picWidth = cols * scale, picHeight = rows * scale;
  // 여백과 글의 크기는 그림의 폭에 비례한다(폭 1256px에서 여백 96px, 제목 92px). 저장한 그림은 대개 사진 앱이나 메신저에서 휴대폰 화면의
  // 폭으로 줄여 보므로, 한 장 전체(1448px)를 390px로 줄였을 때 가장 작은 줄(46px)이 12px 남짓으로 읽히게 정했다(PM 지적 2026-12-25,
  // 기준 11px 이상).
  const unit = picWidth / 1256;
  const margin = Math.round(96 * unit);
  const bandTop = margin + picHeight;
  /** @type {Array<{ key: keyof ExportTexts, size: number, gap: number }>} */
  const plan = [
    { key: "title", size: 92, gap: 132 },
    { key: "by", size: 48, gap: 78 },
    { key: "round", size: 54, gap: 150 },
    { key: "period", size: 46, gap: 76 },
    { key: "time", size: 46, gap: 72 },
  ];
  /** @type {ExportLayout["lines"]} */
  const lines = [];
  let y = bandTop;
  for (const p of plan) {
    if (!texts[p.key]) continue;
    y += Math.round(p.gap * unit);
    lines.push({ key: p.key, y, size: Math.round(p.size * unit) });
  }
  const height = y + Math.round(112 * unit);
  return { scale, margin, picWidth, picHeight, bandTop, width: picWidth + 2 * margin, height, lines };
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
 *   scale?: number, align?: "left" | "center", colors?: { paper: string, text: string, muted: string, rule: string } }} a
 *   `rgba`는 `cols × rows`칸의 RGBA(reading-grid.js `paintCells`). `align`과 `colors`는 시안을 비교할 때만 바꾼다
 * @returns {Promise<HTMLCanvasElement>}
 */
async function drawExport({ rgba, cols, rows, texts, fonts = appFonts(), scale = EXPORT_SCALE, align = "left", colors = EXPORT_COLORS }) {
  const L = exportLayout(cols, rows, texts, scale);
  const fontOf = (/** @type {keyof ExportTexts} */ key, /** @type {number} */ size) =>
    key === "title" ? `600 ${size}px ${fonts.title}` : `${key === "round" ? 600 : 400} ${size}px ${fonts.ui}`;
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
  ctx.drawImage(small, 0, 0, cols, rows, L.margin, L.margin, L.picWidth, L.picHeight);

  // 작품의 글(제목, 작가)과 기록의 글(완독, 기간, 시간) 사이의 가는 선
  const x = align === "center" ? L.width / 2 : L.margin;
  ctx.textAlign = align === "center" ? "center" : "left";
  ctx.textBaseline = "alphabetic";
  const firstRecord = L.lines.find((l) => l.key === "round");
  const lastWork = [...L.lines].reverse().find((l) => l.key === "title" || l.key === "by");
  if (firstRecord && lastWork) {
    const ry = Math.round((lastWork.y + firstRecord.y - firstRecord.size) / 2);
    const rw = Math.round(L.picWidth * (align === "center" ? 0.12 : 0.08));
    ctx.fillStyle = colors.rule;
    ctx.fillRect(align === "center" ? Math.round(x - rw / 2) : x, ry, rw, Math.max(2, Math.round(L.scale / 4)));
  }
  for (const line of L.lines) {
    ctx.font = fontOf(line.key, line.size);
    // 그림의 폭보다 긴 글은 가로로 눌리지 않게 글자를 줄여 맞춘다(제목 92px는 한글 13자 남짓)
    const wide = ctx.measureText(texts[line.key]).width;
    if (wide > L.picWidth) ctx.font = fontOf(line.key, Math.max(1, Math.floor((line.size * L.picWidth) / wide)));
    ctx.fillStyle = line.key === "title" || line.key === "round" ? colors.text : colors.muted;
    ctx.fillText(texts[line.key], x, line.y, L.picWidth);
  }
  return canvas;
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
 * 회차 하나의 그림 PNG와 파일 이름을 만든다(통계 화면의 완독 직후 단추, 뒤에 지난 회차의 그림 모음 #1229).
 * @param {{ round: number, done: number | null, prevDone: number | null, logs: Iterable<unknown>, books: ReadonlyArray<BookEntry>,
 *   rgba: Uint8ClampedArray, cols: number, rows: number, title: string, artist: string, year: string }} a
 * @returns {Promise<{ blob: Blob, name: string, texts: ExportTexts } | null>} 그 회차를 마친 시각이 없으면 null
 */
async function makeRoundPng(a) {
  const span = roundSpan(a);
  if (!span) return null;
  const texts = exportTexts({ span, title: a.title, artist: a.artist, year: a.year });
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
  LOG_ENTRY_MAX_SEC, EXPORT_SCALE, EXPORT_COLORS, roundSpan, periodLabel, durationLabel, exportTexts, exportLayout, exportFileName, drawExport,
  canvasPng, deliverPng, downloadBlob, makeRoundPng,
};
