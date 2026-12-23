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

// ── A service worker switch before app.js runs (ADR-067 §4) ──
// app.js listens for `controllerchange` once its module runs, after the modules before it are fetched. Another tab can
// switch to a new version meanwhile (the update dialog's button, data the app cannot read), and this page would run on
// under the new worker without reloading. This is the page's first script: it notes the switch, and app.js reloads at
// once when it finds the note (`reloadOnControllerChange`).
try {
  if ("serviceWorker" in navigator) {
    navigator.serviceWorker.addEventListener("controllerchange", () => { window.swSwitchedBeforeApp = true; }, { once: true });
  }
} catch { /* reading navigator.serviceWorker throws in a sandboxed document: no worker to switch */ }
