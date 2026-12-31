// @ts-check
"use strict";

// Data fetching — extracted from views.js (ADR-034 PR2, follow-up to
// ADR-018). Leaf module: fetch wrappers + module-level caches (booksCache /
// appVersion) that feed Views/Routing and external modules. No DOM, no
// app-module dependencies — the lowest layer of the views split.

/** @typedef {import("../types.js").BooksData} BooksData */
/** @typedef {import("../types.js").BibleChapter} BibleChapter */
/** @typedef {import("../types.js").BiblePrologue} BiblePrologue */

const DATA_DIR = "/data";

// Module state. Views/Routing read the books through loadBooks()'s return
// value; external modules read the caches via window.getBooksCache() /
// window.appVersion.
/** @type {BooksData | null} */
let booksCache = null;
/** @type {string | null} */
let appVersion = null;

// ── BEGIN DATA_FETCHING ──
// Exercised by tests/unit/views.test.js (marker slice + prelude stubs
// for DATA_DIR / booksCache / appVersion / window). The 4 functions are fetch
// wrappers with caching: loadBooks/loadVersion update module state
// (booksCache/appVersion); loadChapter/loadPrologue are pure pass-throughs.

/** @returns {Promise<BooksData>} */
async function loadBooks() {
  if (booksCache) return booksCache;
  // Use pre-fetched promise if available (js/pre-fetch.js sets window.booksPromise)
  const promise = window.booksPromise || fetch(`${DATA_DIR}/books.json`).then((res) => {
    if (!res.ok) throw new Error("Failed to load books.json");
    return res.json();
  });
  let data;
  try {
    data = await promise;
  } catch (err) {
    // A failed pre-fetch must not stay cached — the next call fetches again (the 송가 names of the lectionary view
    // depend on this list, ADR-047 §5).
    if (promise === window.booksPromise) window.booksPromise = undefined;
    throw err;
  }
  booksCache = data;
  return data;
}

/** @type {Promise<string> | null} */
let versionPromise = null;

/** @returns {Promise<string>} */
async function loadVersion() {
  if (appVersion) return appVersion;
  // The settings view (drawn before boot's idle call) and app.js can both ask while the first fetch is in flight:
  // share it, so a late failure of a second fetch cannot overwrite the first one's result.
  if (!versionPromise) versionPromise = fetchVersion().finally(() => { versionPromise = null; });
  return versionPromise;
}

// 앱의 새 주소(ADR-113 §1). 데이터의 `moved_to`가 이 값과 글자까지 같을 때만 안내를 켠다. 데이터 저장소의 시험
// (tests/test_deploy_files.py)도 이 값만 받는다.
const NEW_ADDRESS = "https://viamedia.anglican.kr";

/** @returns {Promise<string>} */
async function fetchVersion() {
  window.appMovedTo = null;
  window.appClosesAt = null;
  try {
    const [res, dataInfo] = await Promise.all([fetch("/version.json"), fetchDataInfo()]);
    const data = await res.json();
    appVersion = data.version;
    // Build ids (ADR-052) and the build number (ADR-070 §1): only the copy zipped by the server repo's build has them.
    // 데이터는 앱과 따로 배포한다(ADR-061 §6). 데이터 커밋, 데이터 버전(ADR-063 §2), 데이터 빌드 번호(ADR-070 §3)는 데이터
    // 빌드의 data-version.json이 알려 주고, 그 파일이 없는 사이트(전환 전)에서는 앱 빌드의 version.json에 적힌 커밋을 쓴다.
    window.appBuild = {
      app: typeof data.app_commit === "string" ? data.app_commit : "",
      data: dataInfo?.commit ?? (typeof data.data_commit === "string" ? data.data_commit : ""),
      dataVersion: dataInfo?.version ?? "",
      build: buildNumber(data.build) ?? 0,
      dataBuild: dataInfo?.build ?? 0,
    };
    if (dataInfo) setMove(dataInfo);
    // 형식 확인(ADR-063 §5): 서버의 데이터를 이 앱이 읽지 못하면 새 앱으로 바꾼다(app.js).
    if (dataInfo?.format != null && !readsDataFormat(data.data_formats, dataInfo.format)) window.requireAppUpdate?.();
  } catch {
    appVersion = "";
    window.appBuild = null;
  }
  // Mirror to window so settings-ui.js can read it for the version footer.
  window.appVersion = appVersion;
  return appVersion ?? "";
}

/** @param {{ movedTo: string | null, closesAt: number | null }} info  the new address and the closing day (ADR-113 §1, §7) */
function setMove({ movedTo, closesAt }) {
  const on = !!movedTo && movedTo !== location.origin;
  window.appMovedTo = on ? movedTo : null;
  window.appClosesAt = on ? closesAt : null;
}

/**
 * Read the new address and the closing day again: loadVersion() reads them once per page load, and a page can stay loaded
 * for days or have started offline from a stored copy, while the day may be put off in the data (ADR-113 §7).
 * @returns {Promise<boolean>} whether the data could be read
 */
async function rereadMove() {
  const info = await fetchDataInfo();
  if (info) setMove(info);
  return !!info;
}

/**
 * A build number (ADR-070 §1, §3): a positive integer, or null for anything else.
 * @param {unknown} n @returns {number | null}
 */
function buildNumber(n) {
  // Same rule as `isBuildNumber` (js/app/helpers.js) and `versionReply` (sw.js): keep them in step.
  return typeof n === "number" && Number.isInteger(n) && n > 0 ? n : null;
}

/**
 * When the old address closes (ADR-113 §7): midnight in Korea at the start of `closes_on`, in ms. Null for anything but a
 * real date written YYYY-MM-DD, so a slip in the data never locks anyone out.
 * @param {unknown} day @returns {number | null}
 */
function closingTime(day) {
  if (typeof day !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const utc = Date.parse(`${day}T00:00:00Z`);
  // Some engines roll 02-30 over to March: the date must come back as it was written.
  if (Number.isNaN(utc) || new Date(utc).toISOString().slice(0, 10) !== day) return null;
  return utc - 9 * 60 * 60 * 1000;
}

/**
 * The data build's ids from /data/data-version.json (ADR-061 §2, ADR-063 §2, ADR-070 §3): its format number, commit,
 * data version and build number. Null when the site has no such file (before the split, or a local server that
 * answers a missing file with index.html) or it cannot be read; a field the file lacks or holds in another shape is
 * null (the repo's copy carries the format only, data builds made before ADR-063 have no version and those made
 * before ADR-070 no build; the version is a date, YYYY.MM.DD, and the build a positive integer). The service worker
 * fetches this file network first (ADR-063 §3), so it names the data the server has now.
 * @returns {Promise<{ format: number | null, commit: string | null, version: string | null, build: number | null,
 *   movedTo: string | null, closesAt: number | null } | null>}  `movedTo`: the app's new address (ADR-113 §1), null for any
 *   other value. `closesAt`: `closingTime` of `closes_on`
 */
async function fetchDataInfo() {
  try {
    const res = await fetch(`${DATA_DIR}/data-version.json`);
    if (!res.ok) return null;
    const info = await res.json();
    if (!info || typeof info !== "object") return null;
    return {
      format: Number.isInteger(info.format) && info.format > 0 ? info.format : null,
      commit: typeof info.commit === "string" ? info.commit : null,
      version: typeof info.version === "string" && /^\d{4}\.\d{2}\.\d{2}$/.test(info.version) ? info.version : null,
      build: buildNumber(info.build),
      movedTo: info.moved_to === NEW_ADDRESS ? NEW_ADDRESS : null,
      closesAt: closingTime(info.closes_on),
    };
  } catch {
    return null;
  }
}

/**
 * Whether an app whose version.json lists `dataFormats` reads data of `format` (ADR-061 §2). An app without a valid
 * list reads format 1 only.
 * @param {unknown} dataFormats  version.json's data_formats
 * @param {number} format  the data build's format number
 * @returns {boolean}
 */
function readsDataFormat(dataFormats, format) {
  const formats = Array.isArray(dataFormats) && dataFormats.length > 0
    && dataFormats.every((f) => Number.isInteger(f) && f > 0) ? dataFormats : [1];
  return formats.includes(format);
}

/**
 * @param {string} bookId
 * @param {number} chapter
 * @returns {Promise<BibleChapter>}
 */
async function loadChapter(bookId, chapter) {
  const res = await fetch(`${DATA_DIR}/bible/${bookId}-${chapter}.json`);
  if (!res.ok) throw new Error(`Failed to load ${bookId}-${chapter}.json`);
  return res.json();
}

/** @param {string} bookId @returns {Promise<BiblePrologue>} */
async function loadPrologue(bookId) {
  const res = await fetch(`${DATA_DIR}/bible/${bookId}-prologue.json`);
  if (!res.ok) throw new Error(`Failed to load ${bookId}-prologue.json`);
  return res.json();
}
// ── END DATA_FETCHING ──

/** @returns {BooksData | null} */
function getBooksCache() { return booksCache; }

// ── Window facade ──
// External callers stay on window (out of ADR-034 PR2 scope, migrate when those
// modules are touched): search.js (loadBooks), app.js (loadVersion), bookmark.js
// (getBooksCache); settings-ui.js reads the window.appVersion that loadVersion
// mirrors. window.booksPromise is owned by js/pre-fetch.js and only read here.
window.loadBooks = loadBooks;
window.loadVersion = loadVersion;
window.rereadMove = rereadMove;   // move-notice.js
window.loadChapter = loadChapter;
window.loadPrologue = loadPrologue;
window.getBooksCache = getBooksCache;

// In-module callers (views.js route / renderChapter / renderPrologue)
// receive these as explicit ESM imports.
export { loadBooks, loadVersion, loadChapter, loadPrologue, getBooksCache };
