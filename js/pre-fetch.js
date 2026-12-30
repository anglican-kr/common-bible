// @ts-check

// Start fetching books.json immediately to avoid waiting for app.js to load.
//
// This file stays as a classic script (no `export {};` marker, no
// `<script type="module">`) — see ADR-019 §"예외". `<head>` non-defer
// loading lets the books.json fetch start before DOM parsing finishes; ESM
// would force automatic deferred execution and lose that head-start.
//
// The request must match index.html's `<link rel="preload" as="fetch">` (no crossorigin) or the browser fetches the file
// twice (known-issues §13.5). WebKit reuses the preload only for a no-cors fetch; Chromium also wants the credentials
// mode the link gives a no-cors request ("include"). Measured in Playwright WebKit and Chromium, 2026-12-02: the old
// pairing (crossorigin link, default fetch) cost WebKit two requests. A same-origin no-cors response is still readable.
window.booksPromise = fetch("/data/books.json", { mode: "no-cors", credentials: "include" }).then(res => {
  if (!res.ok) throw new Error("Failed to pre-fetch books.json");
  return res.json();
});

// ── Launch screen: line the cross up with the iOS startup image (ADR-007 §8) ──
// iOS shows the startup image (assets/splash) over the whole screen, then the page's #launch-screen. The home screen
// app's page usually starts below the status bar, so the launch screen's center sits half the status bar lower than
// the image's and the cross dropped at the handoff (seen on an iPhone, 2026-11-20). Measured here, before the page's
// first paint: the screen's height less the page's is the status bar (the page reaches the bottom edge), and the cross
// moves up by half of it (`--launch-shift`, css/style.css `#launch-screen svg`). Only the iOS home screen app in
// portrait, in a window as wide as the screen: the startup images are portrait and full screen, in Safari the gap is
// the browser's own bars, and an iPad window beside another app (Split View, Stage Manager) gets no image. When iOS
// draws the page under the status bar the gap is 0 and nothing moves.
/**
 * How far to move the launch screen's cross up, in CSS px; 0 when it should not move.
 * @param {boolean} standalone  the iOS home screen app (`navigator.standalone`)
 * @param {number} innerW  the page's width
 * @param {number} innerH  the page's height
 * @param {number} screenW  the screen's width (iOS reports the portrait width)
 * @param {number} screenH  the screen's height (iOS reports the portrait height)
 * @returns {number}
 */
function launchShift(standalone, innerW, innerH, screenW, screenH) {
  if (!standalone || innerH <= innerW || innerW !== screenW) return 0;
  const gap = screenH - innerH;
  // A status bar is under 100px; anything else is not one (a page still sizing, a bar we do not know)
  return gap > 0 && gap < 100 ? gap / 2 : 0;
}

try {
  const shift = launchShift(/** @type {Navigator & { standalone?: boolean }} */ (navigator).standalone === true,
    window.innerWidth, window.innerHeight, window.screen.width, window.screen.height);
  if (shift) document.documentElement.style.setProperty("--launch-shift", `${shift}px`);
} catch { /* the launch screen stays centered */ }

// ── Launch screen: the theme and the season's color before the first paint (ADR-088 §8) ──
// The launch screen takes the top-of-home color of today's season in the user's theme, so the app follows it without a
// jump in color. Neither the stylesheet nor the season calculation has loaded here: settings-ui.js saved the colors and
// the days the seasons begin at the last launch (`bible-launch-palette`, LaunchPalette). Nothing saved (first launch, the
// setting 「절기에 맞춰 바탕색 적용」 off, a list that has run out) leaves paper, index.html's default. The browser UI's color
// (theme-color) follows; index.html's two tags only know the OS theme, so an explicit theme overwrites both.
/**
 * Today's launch color, or null for paper — also when the stored value is broken, so the caller still sets theme-color.
 * @param {string | null} saved  the stored palette, JSON
 * @param {string} today  "YYYY-MM-DD"
 * @param {boolean} dark
 * @returns {string | null}
 */
function launchColor(saved, today, dark) {
  if (!saved) return null;
  try {
    /** @type {import("./types.js").LaunchPalette} */
    const { starts, top } = JSON.parse(saved);
    let season = null;
    for (const [start, name] of starts) if (start <= today) season = name;
    const color = season && top[season]?.[dark ? 1 : 0];
    return color && /^#[0-9a-f]{6}$/i.test(color) ? color : null;
  } catch {
    return null;
  }
}

try {
  const theme = localStorage.getItem("bible-theme");
  const dark = theme === "dark" || (theme !== "light" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  const root = document.documentElement;
  root.setAttribute("data-theme", dark ? "dark" : "light");
  const now = new Date();
  const today = [String(now.getFullYear()).padStart(4, "0"), String(now.getMonth() + 1).padStart(2, "0"), String(now.getDate()).padStart(2, "0")].join("-");
  const color = launchColor(localStorage.getItem("bible-launch-palette"), today, dark);
  if (color) root.style.setProperty("--launch-bg", color);
  const metas = document.querySelectorAll('meta[name="theme-color"]');
  // The tags stand in the order light, dark, above this script in index.html.
  const shown = color ?? metas[dark ? 1 : 0]?.getAttribute("content");
  if (shown) for (const meta of metas) meta.setAttribute("content", shown);
} catch { /* storage blocked: paper in the OS theme */ }

// ── Fonts before the first paint (ADR-101) ──
// 화면 글꼴과 본문 글꼴의 목록은 여기 한 곳에 둔다. 첫 그리기 전에 고른 글꼴을 `<html>`의 `data-ui-font`, `data-body-font`에 적고
// (css/style.css가 그 값으로 글꼴 목록을 정한다), 고른 글꼴이 Google Fonts의 것이면 그 스타일시트만 넣는다. 고르지 않은 글꼴은 받지
// 않는다. 앱의 모듈(js/app/fonts.js)은 `window.fontCatalog`로 같은 목록을 읽는다.
// - kind "system": 기기의 글꼴만 쓴다. 받지 않는다.
// - kind "sliced": Google Fonts가 `unicode-range` 조각으로 준다. 오프라인에서는 시스템 글꼴로 그린다(조각이 섞이지 않게, ADR-001).
// - kind "file": 굵기마다 파일 하나(css/style.css의 `@font-face`). 받아 둔 기기에서는 오프라인에서도 그 글꼴로 그린다.
// 차례는 사용자가 정한 차례다(2026-12-23, 이슈 #1014): 시스템 글꼴, 명조 다섯, 고딕 여섯. 화면 글꼴은 시스템 글꼴과 고딕 여섯이다.
/**
 * KoPub 2.0의 두 글꼴. 한국출판인회의에 웹 임베딩 승인을 신청했고(2026-12-23) 승인을 받지 못하면 목록에서 뺀다. 빼려면 이 값만
 * false로 바꾼다: 목록과 설정에서 사라지고, 이미 고른 기기는 처음 값으로 그린다.
 */
const KOPUB_ON = true;
const FONT_ALL = /** @type {import("./types.js").FontChoice[]} */ ([
  { id: "system", family: null, name: "시스템 글꼴", group: "system", ui: true, kind: "system" },
  { id: "noto-serif", family: "Noto Serif KR", name: "본명조", group: "serif", ui: false, kind: "sliced", sheet: "Noto+Serif+KR:wght@400..700", cached: "https://fonts.gstatic.com/s/notoserifkr/" },
  { id: "gowun-batang", family: "Gowun Batang", name: "고운바탕", group: "serif", ui: false, kind: "sliced", sheet: "Gowun+Batang:wght@400;700", cached: "https://fonts.gstatic.com/s/gowunbatang/" },
  { id: "kopub-batang", family: "KoPub Batang", name: "KoPub 바탕 2.0", group: "serif", ui: false, kind: "file", cached: "https://cdn.jsdelivr.net/gh/projectnoonnu/2507-1@1.0/KoPubBatang" },
  { id: "maruburi", family: "MaruBuri", name: "마루 부리", group: "serif", ui: false, kind: "file", cached: "https://hangeul.pstatic.net/hangeul_static/webfont/MaruBuri/" },
  { id: "nanum-myeongjo", family: "Nanum Myeongjo", name: "나눔명조", group: "serif", ui: false, kind: "sliced", sheet: "Nanum+Myeongjo:wght@400;700", cached: "https://fonts.gstatic.com/s/nanummyeongjo/" },
  { id: "noto-sans", family: "Noto Sans KR", name: "본고딕", group: "sans", ui: true, kind: "sliced", sheet: "Noto+Sans+KR:wght@400..700", cached: "https://fonts.gstatic.com/s/notosanskr/" },
  { id: "pretendard", family: "Pretendard", name: "Pretendard", group: "sans", ui: true, kind: "file", cached: "https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/" },
  { id: "nanum-barun-gothic", family: "NanumBarunGothic", name: "나눔바른고딕", group: "sans", ui: true, kind: "file", cached: "https://hangeul.pstatic.net/hangeul_static/webfont/NanumBarunGothic/" },
  { id: "nanum-square-neo", family: "NanumSquareNeo", name: "나눔스퀘어 네오", group: "sans", ui: true, kind: "file", cached: "https://hangeul.pstatic.net/hangeul_static/webfont/NanumSquareNeo/" },
  { id: "kopub-dotum", family: "KoPub Dotum", name: "KoPub 돋움 2.0", group: "sans", ui: true, kind: "file", cached: "https://cdn.jsdelivr.net/gh/projectnoonnu/2507-1@1.0/KoPubDotum" },
  { id: "suit", family: "SUIT", name: "스위트", group: "sans", ui: true, kind: "file", cached: "https://cdn.jsdelivr.net/gh/sun-typeface/SUIT@v2.0.5/" },
]);
const FONT_CATALOG = FONT_ALL.filter((f) => KOPUB_ON || !f.id.startsWith("kopub-"));
/** The first values: the device's font on screen, 본명조 for the text (사용자 결정 2026-12-23). */
const DEFAULT_UI_FONT = "system";
const DEFAULT_BODY_FONT = "noto-serif";
const FONT_KEYS = { ui: "bible-ui-font", body: "bible-body-font" };

/**
 * The font a stored value names for a role, or the role's first value when it names none (nothing stored, a font taken
 * off the list, a value broken by hand).
 * @param {"ui" | "body"} role @param {string | null} stored
 * @returns {import("./types.js").FontChoice}
 */
function fontFor(role, stored) {
  const fallback = role === "ui" ? DEFAULT_UI_FONT : DEFAULT_BODY_FONT;
  const ok = (/** @type {import("./types.js").FontChoice} */ f) => role === "body" || f.ui;
  return FONT_CATALOG.find((f) => f.id === stored && ok(f)) ?? /** @type {import("./types.js").FontChoice} */ (FONT_CATALOG.find((f) => f.id === fallback));
}

/**
 * Put a Google Fonts stylesheet in the page once, with the two connections it needs. The stylesheet is not saved by the
 * service worker, which fails it offline (sw.js), so a sliced font is then the system font.
 * @param {string} sheet  the css2 `family` value
 * @returns {HTMLLinkElement | null} the link, null when it was already there
 */
function addFontSheet(sheet) {
  const href = `https://fonts.googleapis.com/css2?family=${sheet}&display=swap`;
  if (document.querySelector(`link[data-font-sheet="${sheet}"]`)) return null;
  if (!document.querySelector("link[data-font-preconnect]")) {
    for (const origin of ["https://fonts.googleapis.com", "https://fonts.gstatic.com"]) {
      const pre = document.createElement("link");
      pre.rel = "preconnect";
      pre.href = origin;
      pre.crossOrigin = "";
      pre.setAttribute("data-font-preconnect", "");
      document.head.appendChild(pre);
    }
  }
  const link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = href;
  link.setAttribute("data-font-sheet", sheet);
  // Without credentials, as the font files themselves: Google Fonts answers CORS, and no cookie goes with the request
  link.crossOrigin = "";
  // A script-inserted stylesheet does not hold the first paint as index.html's link did (pitfalls §8): where the browser
  // knows `blocking`, it does again; elsewhere the launch screen waits for it (settings-ui.js `_fontReadyPromise`).
  link.setAttribute("blocking", "render");
  // Whether it came, for js/app/fonts.js: a failed sheet has no `sheet` either, and its events are past by then
  link.addEventListener("load", () => link.setAttribute("data-state", "loaded"), { once: true });
  // A sheet that did not come leaves its roles in the fallback, which then also takes the fallback's quote widths (ADR-101 §5)
  link.addEventListener("error", () => {
    link.setAttribute("data-state", "failed");
    const root = document.documentElement;
    for (const role of /** @type {const} */ (["ui", "body"])) {
      const font = FONT_CATALOG.find((f) => f.id === root.getAttribute(`data-${role}-font`));
      if (font && font.sheet === sheet) markFont(role, font, true);
    }
  }, { once: true });
  document.head.appendChild(link);
  return link;
}

/**
 * Mark a role's font on `<html>`: `data-<role>-font` names it, and `data-<role>-font-off` says it is not drawn (the role's
 * fallback is, css/style.css). Offline, a sliced font is off; a file font is off until js/app/fonts.js has found every
 * weight it needs in the font cache, so a missing weight is neither synthesized nor drawn in another font beside it.
 * @param {"ui" | "body"} role @param {import("./types.js").FontChoice} font @param {boolean} off  not drawn (ignored for the system font)
 */
function markFont(role, font, off) {
  const root = document.documentElement;
  root.setAttribute(`data-${role}-font`, font.id);
  if (off && font.kind !== "system") root.setAttribute(`data-${role}-font-off`, "");
  else root.removeAttribute(`data-${role}-font-off`);
}

window.fontCatalog = { list: FONT_CATALOG, cachedPrefixes: FONT_ALL.map((f) => f.cached).filter((p) => !!p).map(String), fontFor, addFontSheet, markFont, keys: FONT_KEYS, defaults: { ui: DEFAULT_UI_FONT, body: DEFAULT_BODY_FONT } };

try {
  const offline = navigator.onLine === false;
  for (const role of /** @type {const} */ (["ui", "body"])) {
    let stored = null;
    try { stored = localStorage.getItem(FONT_KEYS[role]); } catch { /* storage blocked: the first values */ }
    const font = fontFor(role, stored);
    markFont(role, font, offline);
    // Offline the off rules do not name the font, so its stylesheet (which the service worker fails) is not put in
    if (font.sheet && !offline) addFontSheet(font.sheet);
  }
} catch { /* the stylesheet's first values */ }

// ── The device fonts' quote widths (ADR-101 §5) ──
// A poetry line's leading quote hangs into the gutter by its own advance width. A web font's widths are fixed in
// css/style.css; the device's fonts differ from one device to the next, so the two stacks the body falls back to (the
// system font, and the serif drawn while a 명조 is off or late) are measured here, before the first paint, into
// `--hang-<stack>-<mark>`. The stacks are the same as css/style.css's `--font-system` and `--font-serif-rest`.
const HANG_STACKS = {
  system: '-apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Malgun Gothic", sans-serif',
  serif: '"Batang", serif',
};
/** The marks each `--hang-*` width is for: the Bible's straight quotes and the psalter's curly double (helpers.js `hangingQuoteClass`). */
const HANG_MARKS = { straight: '"', curly: "“", single: "'" };

try {
  const ctx = document.createElement("canvas").getContext("2d");
  if (ctx) {
    const root = document.documentElement.style;
    for (const [stack, family] of Object.entries(HANG_STACKS)) {
      ctx.font = `400 100px ${family}`;
      for (const [mark, ch] of Object.entries(HANG_MARKS)) {
        const em = ctx.measureText(ch).width / 100;
        // A width outside a quote's sensible range means the measure failed: the stylesheet's value stays
        if (em > 0.05 && em < 1) root.setProperty(`--hang-${stack}-${mark}`, `${em.toFixed(3)}em`);
      }
    }
  }
} catch { /* the stylesheet's values */ }

// ── A service worker switch before app.js runs (ADR-067 §4) ──
// app.js listens for `controllerchange` once its module runs, after the modules before it are fetched. Another tab can
// switch to a new version meanwhile (the update dialog's button, data the app cannot read), and this page would run on
// under the new worker without reloading. This is the page's first script: it notes the switch, and app.js handles it
// at once when it finds the note (`reloadOnControllerChange`).
//
// On a first visit no worker controls the page. The build this page runs is read now, next to the files it is made of, so
// that app.js can compare it with the first worker's when that takes the page (`reloadOnControllerChange`): a build
// deployed while the page loads must not pass for the page's own. That page also tells the worker what it read before
// (`keepWhatWasRead`), from the browser's resource timings: they stop at 250 by default, and a slow install leaves time to
// read more (the start alone is about 80), so the limit is raised past the offline save's whole set.
try {
  if ("serviceWorker" in navigator) {
    const container = navigator.serviceWorker;
    container.addEventListener("controllerchange", () => { window.swSwitchedBeforeApp = true; }, { once: true });
    if (!container.controller) {
      window.pageBuildPromise = fetch("/version.json").then((res) => (res.ok ? res.json() : null)).catch(() => null);
      window.performance?.setResourceTimingBufferSize?.(3000);
    }
  }
} catch { /* reading navigator.serviceWorker throws in a sandboxed document: no worker to switch */ }
