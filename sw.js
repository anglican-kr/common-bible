// SHELL_CACHE name is derived from /sw-version.js (release.py rewrites it
// per release). Bumping APP_VERSION changes this importScripts target's
// byte-diff, which is how the SW update algorithm detects new releases. In a
// deploy build APP_VERSION is the build id "X.Y.Z.N" (ADR-070 §1), so the
// shell cache is "shell-X.Y.Z.N" there.
// DATA_CACHE / AUDIO_CACHE / FONT_CACHE / MANIFEST_CACHE names are fixed:
// content-hash manifests (bible-manifest-v2.json, audio-manifest-v2.json) drive
// per-entry invalidation through js/manifest-sync.js — see ADR-021.
// A deploy build's sw-version.js also sets self.SHELL_REVISIONS, the content
// hash of every app shell file, so an update fetches only the changed ones
// (SHELL_INSTALL below, ADR-021 §5).
importScripts("/sw-version.js");
const SHELL_CACHE = "shell-" + self.APP_VERSION;
const DATA_CACHE = "data";
const AUDIO_CACHE = "audio"; // must equal js/audio-cache.js AUDIO_CACHE_NAME
const FONT_CACHE = "fonts";
// The offline copies of the two content-hash manifests (handleManifest, MANIFEST_PATHS). Not the shell cache, which every app update
// replaces, and not DATA_CACHE, which turning off 「오프라인 저장」 deletes (ADR-021 §2).
const MANIFEST_CACHE = "manifests";

// dev/로컬: 로컬은 APP_VERSION 이 고정이고 dev 도 앱 커밋이 같은 배포 사이에는 SHELL_CACHE 가
// 무효화되지 않아 cache-first 가 옛 JS/CSS/HTML 을 계속 서빙한다(테스트 곤란). 이 호스트들에선 shell 파일을
// network-first 로 — SW·PWA·오프라인은 그대로 두되 온라인이면 항상 최신을 받고,
// 캐시는 오프라인 폴백으로만 쓴다. 이 목록에 없는 호스트(운영)는 cache-first 유지.
const IS_DEV =
  self.location.hostname === "dev.anglican.kr" ||
  self.location.hostname === "localhost" ||
  self.location.hostname === "127.0.0.1";

// LRU metadata sidecar for AUDIO_CACHE, after the IndexedDB plumbing it opens
// its DB with (js/idb.js, ADR-015 D3). Loaded best-effort: if an import
// fails (e.g. file missing in older deploy), audio caching still works,
// just without LRU bookkeeping.
try {
  importScripts("/js/idb.js");
  importScripts("/js/audio-cache.js");
} catch (_) { /* fall through; bibleAudioCache stays undefined */ }

const KNOWN_CACHES = new Set([SHELL_CACHE, DATA_CACHE, AUDIO_CACHE, FONT_CACHE, MANIFEST_CACHE]);

// No "/": every navigation, "/" included, is answered from "/index.html" (the fetch handler's navigate branch), so a
// "/" copy was a second download of index.html on every install and never read. No content-hash manifests either:
// they are network-first and keep their offline copy in MANIFEST_CACHE (ADR-021 §2).
const SHELL_FILES = [
  "/index.html",
  "/privacy.html",
  "/js/licenses.html",
  "/js/app.js",
  "/js/app/helpers.js",
  "/js/app/bars.js",
  "/js/app/overlay.js",
  "/js/app/drop-panel.js",
  "/js/app/storage.js",
  // settings-ui.js와 교회력 엔진이 import로 끌어온다(태그 없음, ADR-088 §1).
  "/js/app/season.js",
  "/js/app/settings-ui.js",
  // settings-ui.js와 home.js가 import로 끌어온다(태그 없음, ADR-092 §1).
  "/js/app/profile-menu.js",
  // profile-menu.js와 home.js가 import로 끌어온다(태그 없음, ADR-094).
  "/js/app/profile.js",
  "/js/app/profile-edit.js",
  // home.js와 settings-ui.js가 import로 끌어온다(태그 없음, ADR-109 §7).
  "/js/app/reminders-ui.js",
  "/js/app/reminders.js",
  // settings-ui.js, views.js, lectionary.js가 import로 끌어온다(태그 없음, ADR-101).
  "/js/app/fonts.js",
  "/js/app/type-panel.js",
  "/js/app/share.js",
  "/js/app/install.js",
  "/js/app/search.js",
  "/js/app/reading-context.js",
  "/js/app/verse-spec.js",
  "/js/app/bookmark-core.js",
  "/js/app/bookmark-modals.js",
  "/js/app/bookmark.js",
  // ESM import 로만 로드되는 모듈(index.html 에 <script> 태그 없음) — bookmark.js 가
  // 끌어온다. 태그가 없으면 index.html↔SHELL_FILES 패리티 검사에 안 걸리므로
  // tests/unit/sw.test.js 가 import 그래프 닫힘까지 따로 대조한다.
  "/js/app/bookmark-tree.js",
  "/js/app/bookmark-gestures.js",
  "/js/app/bookmark-select.js",
  "/js/app/bookmark-menu.js",
  "/js/app/bookmark-verse-select.js",
  "/js/app/bookmark-ribbon.js",
  // bookmark-modals.js 와 bookmark.js 가 import 로 끌어오는 가져오기 계산(2026-12-05).
  "/js/app/bookmark-import.js",
  "/js/app/citations.js",
  "/js/app/parallels.js",
  "/js/app/tab-history.js",
  "/js/app/data-fetch.js",
  "/js/app/audio-player.js",
  "/js/app/audio-engine.js",
  "/js/app/audio-sheet.js",
  "/js/app/audio-timer.js",
  "/js/app/views.js",
  // 동적 import()로만 로드되는 모듈(태그 없음) — routing.js가 /calendar · /lectionary에
  // 처음 갈 때 불러온다(ADR-038 §2 「구현」). 설치 때 여기서 미리 받아, 앱을 한 번 연
  // 기기는 연결 없이도 그 화면의 모듈을 캐시에서 받는다(교회력 표는 처음 쓸 때 DATA_CACHE
  // 에 들어가므로, 오프라인에서 열리는 것은 온라인에서 한 번 연 화면이다) —
  // tests/unit/sw.test.js의 닫힘 검사가 import()도 따라간다.
  "/js/app/liturgical-engine.js",
  "/js/app/office-engine.js",
  "/js/app/eucharist-rite.js",
  "/js/app/lectionary-share.js",
  "/js/app/lectionary.js",
  "/js/app/sunset.js",
  "/js/app/calendar.js",
  "/js/app/routing.js",
  "/js/app/home.js",
  "/js/app/reading-progress.js",
  "/js/app/office-log.js",
  "/js/app/reading-rounds.js",
  "/js/app/reading-grid.js",
  "/js/app/stats.js",
  "/js/app/churches.js",
  // churches.js가 import로 끌어온다(가까운 교회 찾기의 지도 자리, ADR-111 §4). 지도 문서(js/map/)는 미리 받지 않는다.
  "/js/app/church-map.js",
  "/js/app/art-export.js",
  "/js/app/bookmark-read.js",
  "/js/app/tabbar.js",
  "/js/drive-sync.js",
  "/js/idb.js",
  "/js/audio-cache.js",
  "/js/manifest-sync.js",
  "/js/offline-save.js",
  "/js/sync/debug-log.js",
  "/js/sync/refresh-store.js",
  "/js/sync/transport.js",
  "/js/sync/store-v2.js",
  "/js/sync/drive-files.js",
  "/js/sync/drive-book.js",
  "/js/sync/reading-log.js",
  "/js/sync/cleanup.js",
  "/js/sync/accounts.js",
  "/js/sync/cycle.js",
  "/js/sync/state-machine.js",
  "/js/pre-fetch.js",
  "/js/gtag-init.js",
  "/js/app/masked-address.js",
  // app.js가 업데이트 모달을 열 때 import()로 불러오는 릴리스 노트 모듈(ADR-075 §4).
  "/js/app/release-notes.js",
  // 설정 「디버그 모드」의 「보내기」가 import()로 불러오는 진단 정보 모듈(ADR-077 §4).
  "/js/app/diagnostics.js",
  // dev 호스트의 설정 「디버그 모드」에서 「드라이브 확인」이 import()로 불러오는 모듈. 운영에서는 불러오지 않지만 닫힘 검사가 따라간다.
  "/js/app/drive-check.js",
  // dev 호스트의 설정 「디버그 모드」에서 시험 기록의 단추가 import()로 불러오는 모듈(ADR-110). 운영에서는 불러오지 않지만 닫힘 검사가 따라간다.
  "/js/app/dev-seed.js",
  "/js/search-worker.js",
  "/css/style.css",
  "/version.json",
  "/sw-version.js",
  "/data/books.json",
  "/data/search-meta.json",
  "/manifest.webmanifest",
  "/favicon.ico",
  "/assets/icons/icon-192.png",
  "/assets/icons/icon-512.png",
  "/assets/icons/icon-512-maskable.png",
  "/assets/icons/badge-96.png",
];

// ── BEGIN CACHE_ROUTING ──
// Route /data/* paths to the appropriate cache.
// Returns SHELL_CACHE for non-data paths and for the shell-precached data files
// (books.json, search-meta.json), which are refreshed in the background
// (SHELL_DATA_REFRESH below). The manifests never get here: the fetch handler
// sends them to handleManifest first (network-first, MANIFEST_CACHE).
//
// 여기 빠진 데이터 경로는 SHELL_CACHE 로 떨어지는데, 그러면 **콘텐츠 해시
// 무효화를 못 받는다** — `manifest-sync.js` 는 낡은 항목을 DATA_CACHE 에서만
// 지우므로(`_invalidateCache(DATA_CACHE, stale)`) SHELL_CACHE에 들어간 바이트는
// 해시가 바뀌어도 살아남고, 다음 릴리스가 셸을 통째로 갈 때까지 남는다.
// bible-manifest 가 추적하는 접두사는 반드시 여기에도 있어야 한다
// (`tests/unit/sw.test.js` 가 대조한다).
function cacheNameFor(pathname) {
  if (pathname.startsWith("/data/audio/")) return AUDIO_CACHE;
  if (pathname.startsWith("/data/bible/")) return DATA_CACHE;
  if (pathname.startsWith("/data/lectionary/")) return DATA_CACHE;
  if (pathname === "/data/search-ot.json" ||
      pathname === "/data/search-nt.json" ||
      pathname === "/data/search-dc.json" ||
      pathname === "/data/search-lit.json") {
    return DATA_CACHE;
  }
  return SHELL_CACHE;
}
// ── END CACHE_ROUTING ──

// The 16-hex manifests (ADR-021 §2 「해시의 길이」). The data build also ships the 64-hex pair at the old names for
// apps before this one; this app never requests those.
const MANIFEST_PATHS = new Set([
  "/data/bible-manifest-v2.json",
  "/data/audio-manifest-v2.json",
]);

// 설정의 「오프라인 저장」이 쓰는 크기 목록(ADR-045 §8). 매니페스트처럼 네트워크에서 먼저 받되, 셸 캐시가 아니라
// DATA_CACHE에 둔다. 셸에 미리 받아 두면 이 기능을 쓰지 않는 기기도 설치 때마다 받고, 셸 캐시에 두면 셸
// 버전을 올릴 때 지워져 오프라인에서 크기를 보이지 못한다. 스위치를 끄면 DATA_CACHE와 함께 지워진다.
const SIZE_LIST_PATH = "/data/bible-sizes.json";

// The data build's ids — format number, commit, data version (ADR-061 §2, ADR-063 §2). Network first like the
// manifests on every host, the cached copy only offline (ADR-063 §3): the version line and the app's format check
// must see the data the server has now, and a data-only deploy leaves the shell cache as it is. The copy is kept in
// DATA_CACHE like the size list, since an app update deletes the old shell cache and an offline start right after it
// would have none.
const DATA_VERSION_PATH = "/data/data-version.json";

// 독서 여정 격자의 장마다 절 항목 수(ADR-102 §3, 설계 reading-grid §3, §8 「앱: 서비스 워커」). data-version.json처럼 네트워크를 먼저
// 쓰고 사본을 DATA_CACHE에 둔다. 오프라인에서는 사본을 쓰고, 「오프라인 저장」을 끄면 DATA_CACHE와 함께 지워져 다음에 온라인에서 다시 받는다.
// 셸 캐시로 가면 데이터만 배포해 장의 절 항목 수가 바뀌어도 앱을 업데이트할 때까지 옛 값이 남는다.
const BIBLE_UNITS_PATH = "/data/bible-units.json";

// 격자의 그림 목록과 그림(ADR-102 §8, 설계 §8): 앱이 받아 사용자 자료 DB에 두므로 서비스 워커는 캐시하지 않고 네트워크로만 보낸다.
// 아래의 캐시 우선 갈래에 들어가면 셸 캐시에 남아, 데이터에서 그림을 더하거나 빼도 앱을 업데이트할 때까지 처음 받은 목록이 보인다.
/** @param {string} pathname @returns {boolean} */
function isArtPath(pathname) {
  return pathname === "/data/art.json" || pathname.startsWith("/data/art/");
}

// 「오프라인 저장」이 받는 요청에 붙는 머리글(js/offline-save.js). 페이지가 응답을 받아 직접 저장하고 그
// 저장을 기다려야 공간 부족을 알 수 있으므로, 여기서는 캐시를 보지도 저장하지도 않고 네트워크로만 보낸다.
// 앱을 열어 둔 동안 서버 데이터의 형식을 묻는 요청(js/app/data-fetch.js `readsServerData`)에도 붙는다. 저장한 사본은 지금의 서버를 말해 주지 않는다.
const OFFLINE_SAVE_HEADER = "X-Offline-Save";

// 네트워크에서 받지 못해 저장한 사본으로 답한 매니페스트에 붙는 머리글. js/manifest-sync.js는 이 답을 비교하지 않는다.
const STORED_COPY_HEADER = "X-Stored-Copy";

/** The stored manifest, labelled as a copy: it says nothing about the server now. */
function asStoredCopy(/** @type {Response} */ res) {
  const headers = new Headers(res.headers);
  // The body is already decoded, as in withRevision.
  headers.delete("content-encoding");
  headers.delete("content-length");
  headers.set(STORED_COPY_HEADER, "1");
  return new Response(res.body, { status: res.status, statusText: res.statusText, headers });
}

// Network-first for content-hash manifests. The manifest must reflect what
// the server currently advertises so js/manifest-sync.js can detect drift
// and invalidate stale Cache API entries. Each good response is stored in
// MANIFEST_CACHE and that copy is the offline fallback (caches.match, so any
// cache holding the path answers), labelled with STORED_COPY_HEADER. The size list takes the same path with
// DATA_CACHE as its store, and so does data-version.json (ADR-063 §3).
function handleManifest(event, pathname, cacheName = MANIFEST_CACHE) {
  event.respondWith((async () => {
    try {
      const res = await fetch(new Request(event.request, { cache: "no-cache" }));
      if (res.ok) {
        const cache = await caches.open(cacheName);
        cache.put(event.request, res.clone());
      }
      return res;
    } catch {
      const cached = await caches.match(pathname);
      if (cached) return cacheName === MANIFEST_CACHE ? asStoredCopy(cached) : cached;
      return new Response("", { status: 504, statusText: "Manifest unreachable" });
    }
  })());
}

// ── BEGIN SHELL_DATA_REFRESH ──
// 데이터는 앱과 따로 배포한다(ADR-061 §6). 셸과 함께 설치 때 받는 데이터 파일 가운데 이 둘은 데이터만 낸
// 배포에서도 바뀌어야 하는데, 서비스 워커가 새로 설치되지 않으면 셸 캐시의 사본이 그대로 남는다. 앱이 열릴
// 때 기다리는 파일이라 네트워크를 기다리지 않는다. 캐시의 사본을 먼저 내고 뒤에서 새로 받아 그 사본을
// 바꾸므로, 데이터만 낸 배포 뒤 다음 실행부터 새 파일을 쓴다. dev 호스트는 다른 셸 파일처럼 네트워크 우선이다.
const SHELL_DATA_REFRESH_PATHS = new Set([
  "/data/books.json",
  "/data/search-meta.json",
]);

// Stale-while-revalidate into SHELL_CACHE. The refresh revalidates with the
// server (`no-cache`: an unchanged file costs a 304) and only a 2xx replaces
// the copy. Without a cached copy (install failed to store it, or the shell
// was cleared) the page waits for the network like any cache miss.
function handleShellDataRefresh(event) {
  const refresh = fetch(new Request(event.request, { cache: "no-cache" })).then(async (res) => {
    if (res.ok) {
      // A failed store (quota) keeps the old copy; it must not turn this good response into a failure.
      await caches.open(SHELL_CACHE).then((cache) => cache.put(event.request, res.clone())).catch(() => {});
    }
    return res;
  });
  // Keep the worker alive until the copy is stored; a failed refresh keeps the old copy.
  event.waitUntil(refresh.catch(() => {}));
  event.respondWith(caches.match(event.request).then((cached) => cached || refresh));
}
// ── END SHELL_DATA_REFRESH ──

// ── BEGIN SHELL_INSTALL ──
// Cache app shell on install — do NOT skipWaiting() here. The new worker waits until a page asks it to take over
// (message handler below): SKIP_WAITING when the user taps the update toast or the app cannot read the server's data
// (ADR-063 §5), SKIP_WAITING_IF_IDLE when a page with 「자동 업데이트」 on is hidden — then only if every window is
// hidden and has nothing in progress (ADR-067 §1, §2). Closing every window also switches, as the browser does.
//
// Only the changed files are downloaded (ADR-021 §5). Every response the
// install stores carries REVISION_HEADER: the revision of the very bytes
// stored, computed from the body here. The deploy build lists each app shell
// file's revision in sw-version.js (self.SHELL_REVISIONS, written by
// scripts/shell_revisions.mjs from the zipped bytes). A file whose revision an
// older shell cache already holds is copied from there; the rest are fetched.
// The header is trusted without re-hashing the copy: every put into a shell
// cache goes through withRevision, which computes it from the very bytes being
// stored — the install's and the runtime's (dev network-first, cache misses)
// alike — so an entry the runtime overwrote is labelled with what it now holds.
//
// The navigation documents are always fetched (DOCUMENT_FILES below).
//
// Cache busting: a listed file is fetched as `?v=<revision>`, any other
// (books.json and search-meta.json, which are data; sw-version.js, which holds
// the map; every file when there is no map — local server, older builds) as
// `?v=<APP_VERSION>`, with `{ cache: "reload" }`. A CDN/origin layer that kept
// an older 200 for the bare URL can't answer a query it has never seen, so
// SHELL_CACHE never gets the previous release's bytes (the 1.5.4 incident).
// The response is stored under the ORIGINAL request (no query) so the runtime
// fetch handler finds it.
//
// Atomic like cache.addAll: every fetch completes before anything is put, so a
// failed fetch fails the install and leaves the caches as they were. Each body
// is read as soon as its response arrives (known-issues §80: Chromium throttles
// an installing worker, and responses left unread held up the remaining
// requests).
const REVISION_HEADER = "X-Shell-Revision";

// The navigation documents are fetched on every install, never copied (~13 KB gzip): a copy keeps the response
// headers it was stored with, and the server sends these documents headers of their own (X-Frame-Options, COOP,
// Permissions-Policy, Referrer-Policy). Fetching them keeps a server header change reaching every device on its next
// app update, as before. The fetch handler's navigate branch answers with exactly these (tests/unit/sw.test.js).
const DOCUMENT_FILES = new Set(["/index.html", "/privacy.html", "/js/licenses.html"]);

/** Revision of a body: the first 16 hex digits of its SHA-256, as scripts/shell_revisions.mjs writes them. */
async function contentRevision(/** @type {ArrayBuffer} */ body) {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", body));
  let hex = "";
  for (let i = 0; i < 8; i++) hex += digest[i].toString(16).padStart(2, "0");
  return hex;
}

/** The build's revision map, or null when sw-version.js has none (local server, older builds, the repo's file). */
function shellRevisions() {
  const map = self.SHELL_REVISIONS;
  return map && typeof map === "object" ? map : null;
}

/** Fetch one shell file past every HTTP cache and return the response to store, labelled with its revision. */
async function fetchShellFile(/** @type {string} */ url, /** @type {string | null} */ revision) {
  const bust = url + (url.includes("?") ? "&" : "?") + "v=" + encodeURIComponent(revision || self.APP_VERSION);
  const res = await fetch(bust, { cache: "reload" });
  if (!res.ok) throw new Error("Precache fetch failed: " + bust + " → " + res.status);
  return withRevision(res);
}

/** The response to store in a shell cache: its body read, REVISION_HEADER set to that body's revision. */
async function withRevision(/** @type {Response} */ res) {
  const body = await res.arrayBuffer();
  const headers = new Headers(res.headers);
  // The body is already decoded; a stored copy keeping these would describe bytes it does not have.
  headers.delete("content-encoding");
  headers.delete("content-length");
  // The bytes' own revision, not the map's: a server that moved to another build mid-install, or a proxy that
  // rewrote the file, gets a label that makes the next update fetch the file again.
  headers.set(REVISION_HEADER, await contentRevision(body));
  return new Response(body, { status: res.status, statusText: res.statusText, headers });
}

/** Fill SHELL_CACHE; returns how many files were fetched, copied from an older shell cache, and already there. */
async function installShell() {
  const revisions = shellRevisions();
  const names = await caches.keys();
  const target = await caches.open(SHELL_CACHE);
  const sources = await Promise.all(names.filter((n) => n.startsWith("shell-") && n !== SHELL_CACHE).map((n) => caches.open(n)));
  /** @type {Array<[string, Response]>} */
  const copies = [];
  /** @type {Array<[string, string | null]>} */
  const toFetch = [];
  let kept = 0;
  await Promise.all(SHELL_FILES.map(async (url) => {
    const revision = revisions && Object.prototype.hasOwnProperty.call(revisions, url) && typeof revisions[url] === "string"
      ? revisions[url] : null;
    if (revision && !DOCUMENT_FILES.has(url)) {
      // Same cache name (a rebuild of the same build id, or a retried install): an entry already right stays.
      const present = await target.match(url);
      if (present && present.headers.get(REVISION_HEADER) === revision) { kept++; return; }
      for (const source of sources) {
        const old = await source.match(url);
        if (old && old.headers.get(REVISION_HEADER) === revision) { copies.push([url, old]); return; }
      }
    }
    toFetch.push([url, revision]);
  }));
  const fetched = await Promise.all(toFetch.map(async ([url, revision]) =>
    /** @type {[string, Response]} */ ([url, await fetchShellFile(url, revision)])));
  await Promise.all([...copies, ...fetched].map(([url, res]) => target.put(new Request(url), res)));
  return { fetched: fetched.length, copied: copies.length, kept };
}
/** A runtime put into SHELL_CACHE (dev network-first, cache misses), labelled like the install's. */
function putShell(/** @type {RequestInfo} */ request, /** @type {Response} */ res) {
  return Promise.all([caches.open(SHELL_CACHE), withRevision(res)]).then(([cache, labelled]) => cache.put(request, labelled));
}
// ── END SHELL_INSTALL ──

self.addEventListener("install", (event) => {
  event.waitUntil(installShell());
});

// ── BEGIN VERSION_REPLY ──
// The GET_VERSION answer: the version, app commit and build number of the version.json this SW installed. The update
// toast shows "X.Y.Z.N" and links the build's release notes from them (app.js, ADR-070 §4); pages made before ADR-070
// read the app commit (ADR-063 §1). A build without app_commit (the repo's file) answers ""; one without a build number
// (the repo's file, a build made before ADR-070) answers 0.
/** @param {{ version?: string, app_commit?: string, build?: unknown } | null} data */
function versionReply(data) {
  const build = data && data.build;
  return {
    version: (data && data.version) || "",
    app: (data && data.app_commit) || "",
    // A positive integer, the same rule as `buildNumber` (js/app/data-fetch.js) and `isBuildNumber` (js/app/helpers.js),
    // which the worker cannot import: keep the three in step.
    build: typeof build === "number" && Number.isInteger(build) && build > 0 ? build : 0,
  };
}
// ── END VERSION_REPLY ──

// ── BEGIN KEEP_LOADED ──
// 첫 방문에 이 워커가 페이지를 맡아도 앱은 화면을 다시 불러오지 않는다(ADR-067 §4). 그 전에 페이지가 받은 데이터와 글꼴은 이 워커를 거치지
// 않아 캐시에 없으므로, 페이지가 알려 준 주소(KEEP_LOADED)를 여기서 캐시에 둔다. 그러지 않으면 첫 방문에 본 화면이 오프라인에서 열리지 않는다.
// 셸 파일은 설치할 때 받아 두었다. 데이터는 HTTP 캐시의 사본이 그대로인지만 서버에 묻는다(304).

/**
 * The cache the fetch handler would have kept this file in, or null for a file it keeps nowhere, the shell holds already,
 * or audio (a played mp3 is kept when it is played again).
 * @param {string} href
 * @returns {string | null}
 */
function keepCacheFor(href) {
  const { origin, hostname, pathname } = new URL(href, self.location.href);
  if (isFontFile(hostname, pathname)) return FONT_CACHE;
  if (origin !== self.location.origin) return null;
  if (MANIFEST_PATHS.has(pathname)) return MANIFEST_CACHE;
  if (pathname === SIZE_LIST_PATH || pathname === DATA_VERSION_PATH || pathname === BIBLE_UNITS_PATH) return DATA_CACHE;
  return cacheNameFor(pathname) === DATA_CACHE ? DATA_CACHE : null;
}

/**
 * Keep the files a page loaded before this worker took it. One that fails is left for the next time it is read.
 * @param {unknown} urls
 * @returns {Promise<void>}
 */
async function keepLoaded(urls) {
  if (!Array.isArray(urls)) return;
  await Promise.all([...new Set(urls)].map(async (url) => {
    try {
      const name = keepCacheFor(url);
      if (!name) return;
      const cache = await caches.open(name);
      if (await cache.match(url)) return;
      const res = await fetch(url, name === FONT_CACHE ? {} : { cache: "no-cache" });
      if (res.ok) await cache.put(url, res);
    } catch { /* offline, no room, a malformed address */ }
  }));
}
// ── END KEEP_LOADED ──

// ── BEGIN IDLE_SWITCH ──
// 자동 업데이트(ADR-067 §2): 가려진 페이지가 바꿔도 되는지 물으면, 같은 앱의 창이 모두 가려져 있고 모두 하던 일이 없다고 답할 때만
// 바꾼다. 화면이 보이는 창이 있으면 묻지 않고, 정한 시간 안에 답하지 않은 창이 있으면 바꾸지 않는다.

/**
 * Ask one window whether it can be reloaded now. True only for a reply `{ idle: true }` within `timeoutMs`.
 * @param {{ postMessage: (message: unknown, transfer: Transferable[]) => void }} client
 * @param {number} timeoutMs
 * @returns {Promise<boolean>}
 */
function askClientIdle(client, timeoutMs) {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let timer;
    let settled = false;
    /** @param {boolean} idle */
    const finish = (idle) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      channel.port1.close();
      resolve(idle);
    };
    channel.port1.onmessage = (e) => finish(!!(e.data && e.data.idle === true));
    try {
      client.postMessage({ type: "UPDATE_IDLE_QUERY" }, [channel.port2]);
    } catch {
      finish(false);
      return;
    }
    timer = setTimeout(() => finish(false), timeoutMs);
  });
}

const NOT_APP_WINDOWS = ["/privacy.html", "/js/licenses.html", "/js/map/map.html"];
/** @param {{ url: string }} client @returns {boolean} */
function isAppWindow(client) {
  try {
    const { pathname } = new URL(client.url);
    return !NOT_APP_WINDOWS.includes(pathname) && !pathname.startsWith("/api/");   // a tab on an API address shows the server's JSON
  } catch { return true; }
}

/**
 * Whether every app window is hidden and answers idle. `/privacy.html`, `/js/licenses.html` and the church map's frame (`/js/map/map.html`,
 * a client of its own when it is not sandboxed) do not run the app (no answer, nothing to lose), so they are left out.
 * A visible window refuses without asking anyone.
 * @param {{ url: string, visibilityState?: string }[]} clientList
 * @param {(client: any) => Promise<boolean>} ask
 * @returns {Promise<boolean>}
 */
function allWindowsIdle(clientList, ask) {
  const windows = clientList.filter(isAppWindow);
  if (windows.some((c) => c.visibilityState !== "hidden")) return Promise.resolve(false);
  return Promise.all(windows.map((c) => ask(c).catch(() => false))).then((answers) => answers.every(Boolean));
}

/**
 * Whether to switch now: every window is hidden and idle, and all are still hidden once the answers are in. The answers
 * take time (up to the timeout), and a window shown again meanwhile must not be reloaded in view (ADR-067 §1).
 * @param {() => Promise<{ url: string, visibilityState?: string }[]>} listWindows
 * @param {(client: any) => Promise<boolean>} ask
 * @returns {Promise<boolean>}
 */
function idleAfterAsking(listWindows, ask) {
  return listWindows()
    .then((list) => allWindowsIdle(list, ask))
    .then((idle) => (idle ? listWindows().then((list) => allWindowsIdle(list, () => Promise.resolve(true))) : false));
}
// ── END IDLE_SWITCH ──

const IDLE_REPLY_TIMEOUT_MS = 1000;

// ── BEGIN PUSH ──
// 전례독서 알림(ADR-109, 설계 docs/design/prayer-reminders.md §7.4, §9.1). 서버는 선언형 웹 푸시의 JSON을 보낸다. 그것을 지원하는
// 브라우저(iOS 18.4, Safari 18.5, Firefox 162부터)는 여기를 거치지 않고 알림을 띄우고 연다. 나머지 브라우저에서만 아래가 호출된다.

/**
 * 이 사이트의 주소면 경로와 쿼리, 아니면 "/". 알림은 다른 사이트를 열지 않는다.
 * @param {unknown} url @param {string} origin @returns {string}
 */
function sitePath(url, origin) {
  if (typeof url !== "string" || !url) return "/";
  try {
    const u = new URL(url, origin);
    // A path that starts with "//" would be read as another host by openWindow and pushState. A blob: address has this
    // origin and no path of its own.
    return u.origin === origin && /^\/(?!\/)/.test(u.pathname) ? u.pathname + u.search : "/";
  } catch {
    return "/";
  }
}

/**
 * 푸시 메시지를 알림의 값으로. 읽지 못해도 정해 둔 글을 돌려준다. 알림을 띄우지 않은 푸시가 이어지면 브라우저가 구독을 지운다.
 * @param {unknown} text @param {string} origin
 */
function pushNotice(text, origin) {
  const look = { icon: "/assets/icons/icon-192.png", badge: "/assets/icons/badge-96.png" };
  /** @type {Record<string, unknown>} */
  let n = {};
  try { n = JSON.parse(String(text)).notification || {}; } catch { /* the fixed text below */ }
  /** @param {unknown} v @param {string} [other] */
  const str = (v, other = "") => (typeof v === "string" ? v : other);
  if (!str(n.title)) return { title: "Via Media", options: { body: "전례독서 알림이 있습니다.", lang: "ko", tag: "", ...look, data: { path: "/" } } };
  return {
    title: str(n.title),
    options: { body: str(n.body), lang: str(n.lang, "ko"), tag: str(n.tag), ...look, data: { path: sitePath(n.navigate, origin) } },
  };
}

/**
 * 알림을 눌렀을 때. 열린 창이 있으면 그 창의 라우터가 옮기게 하고 앞으로 가져온다. 창을 다시 불러오지 않으므로 재생 중인 오디오가 이어진다.
 * @param {string} path
 * @param {{ matchAll: (o: object) => Promise<any[]>, openWindow: (p: string) => Promise<unknown> }} clients
 */
async function openPath(path, clients) {
  const windows = (await clients.matchAll({ type: "window", includeUncontrolled: true })).filter(isAppWindow);
  const target = windows.find((c) => c.focused) || windows.find((c) => c.visibilityState === "visible") || windows[0];
  if (target) {
    try {
      await target.focus();
      target.postMessage({ type: "OPEN_PATH", path });   // app.js가 받는다
      return;
    } catch { /* the window could not be raised: open a new one */ }
  }
  await clients.openWindow(path);
}
// ── END PUSH ──

self.addEventListener("push", (event) => {
  let text = "";
  try { text = event.data ? event.data.text() : ""; } catch { /* the fixed text */ }
  const { title, options } = pushNotice(text, self.location.origin);
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const data = event.notification.data;
  event.waitUntil(openPath(sitePath(data && data.path, self.location.origin), self.clients));
});

// Allow the client to trigger skipWaiting via postMessage,
// or to query this SW's bundled version for the update toast.
// GET_VERSION reads /version.json from THIS SW's own SHELL_CACHE so the
// reply reflects the version about to be installed, not the one currently
// active in the page (the active SW serves a stale copy of version.json).
self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
    return;
  }
  if (event.data && event.data.type === "SKIP_WAITING_IF_IDLE") {
    // The page that asks has just checked itself (hidden, nothing in progress) and may be suspended right after
    // being hidden (iOS), so it is not asked again; it must still be hidden when the windows are listed.
    const source = /** @type {{ id?: string } | null} */ (event.source);
    event.waitUntil(
      idleAfterAsking(
        () => self.clients.matchAll({ type: "window", includeUncontrolled: true }),
        (c) => (source && source.id && c.id === source.id ? Promise.resolve(true) : askClientIdle(c, IDLE_REPLY_TIMEOUT_MS)),
      )
        .then((idle) => (idle ? self.skipWaiting() : undefined))
        .catch(() => { /* not switching now: the next hide asks again */ })
    );
    return;
  }
  if (event.data && event.data.type === "KEEP_LOADED") {
    event.waitUntil(keepLoaded(event.data.urls));
    return;
  }
  if (event.data && event.data.type === "GET_VERSION") {
    const port = event.ports && event.ports[0];
    if (!port) return;
    event.waitUntil(
      caches.open(SHELL_CACHE)
        .then((cache) => cache.match("/version.json"))
        .then((res) => (res ? res.json() : null))
        .then((data) => port.postMessage(versionReply(data)))
        .catch(() => port.postMessage(versionReply(null)))
    );
  }
});

// Remove caches that are not in the active set on activate, then reconcile
// the AUDIO_CACHE sidecar (IDB metadata) with Cache API contents so stale
// state from prior incomplete writes or DevTools-cleared storage doesn't
// drift the LRU bookkeeping.
//
// clients.claim() is awaited INSIDE waitUntil after reconcile, not outside.
// If we claimed early, fetch events from claimed clients could arrive while
// reconcile is mid-flight: a concurrent _putAudioAndEnforceCap recordEntry()
// could add an IDB row whose URL was orphan in reconcile's snapshot — step
// (b)'s removeEntries would then delete the freshly added row, recreating
// the drift we are trying to fix (Bugbot PR #67).
// ── BEGIN LEGACY_MANIFEST_COPIES ──
// The 64-hex manifests' offline copies that builds before the -v2 names kept in MANIFEST_CACHE (dev builds from #774
// on; earlier builds kept them in the shell cache, which activate deletes anyway). This app never reads them, and
// nothing else would ever delete them from MANIFEST_CACHE (about 280KB). Drop them when this worker activates.
const LEGACY_MANIFEST_PATHS = ["/data/bible-manifest.json", "/data/audio-manifest.json"];
async function dropLegacyManifestCopies() {
  if (!(await caches.has(MANIFEST_CACHE))) return;
  const cache = await caches.open(MANIFEST_CACHE);
  for (const path of LEGACY_MANIFEST_PATHS) await cache.delete(path);
}
// ── END LEGACY_MANIFEST_COPIES ──

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await dropLegacyManifestCopies().catch(() => { /* best-effort: a leftover copy is only unused storage */ });
    await Promise.all(keys.filter((k) => !KNOWN_CACHES.has(k)).map((k) => caches.delete(k)));
    await _reconcileAudioCache().catch(() => { /* best-effort */ });
    await self.clients.claim();
  })());
});

// Cache-first for font files: Google's slices (immutable, content-addressed URLs) and the whole-file fonts from jsDelivr and
// Naver (ADR-101 §2). jsDelivr's addresses carry a pinned version; Naver's carry none and are cached for good here, so a
// file Naver changes is picked up only after the app (js/app/fonts.js) drops it with the font. Stored in FONT_CACHE,
// which persists across cache bumps.
const FONT_FILE_HOSTS = ["fonts.gstatic.com", "hangeul.pstatic.net", "cdn.jsdelivr.net"];
/** @param {string} hostname @param {string} pathname @returns {boolean} */
function isFontFile(hostname, pathname) {
  if (hostname === "fonts.gstatic.com") return true;
  return FONT_FILE_HOSTS.includes(hostname) && /\.woff2?$/.test(pathname);
}

/** @param {FetchEvent} event */
function handleFontFile(event) {
  event.respondWith(
    caches.open(FONT_CACHE).then((cache) =>
      cache.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((res) => {
          if (res.ok) cache.put(event.request, res.clone());
          return res;
        });
      })
    )
  );
}

// Cache-first for everything else, routed by pathname to shell/data/audio cache.
// Revalidate via { cache: "reload" } so a long-lived HTTP cache entry does not
// overwrite the SW cache with stale bytes during background refresh.
// Cache invalidation (data/audio) is driven by js/manifest-sync.js comparing
// content-hash manifests on each app boot and while the app stays open — see ADR-021.
const DRIVE_HOSTNAMES = ["www.googleapis.com", "content.googleapis.com", "oauth2.googleapis.com", "accounts.google.com"];

// 가까운 교회 찾기의 지도(ADR-111 §4): 지도 문서(js/map/)와 네이버의 호스트는 네트워크로만 보낸다. 네이버의 약관이 결과 데이터의 저장을
// 막고(설계 church-finder.md §4.3, §4.6), 지도는 오프라인에서 그려지지 않는다. 앱은 지도 문서를 sandbox를 준 프레임으로 넣어 그 요청이 이
// 워커를 거치지 않는 것이 보통이지만, sandbox가 없는 프레임이어도 셸 캐시에 남지 않게 한다. 호스트는 지도 문서의 CSP와 같다.
const NAVER_MAP_HOSTNAMES = ["oapi.map.naver.com", "nrbe.pstatic.net", "ssl.pstatic.net", "map.pstatic.net", "simg.pstatic.net",
  "kr-col-ext.nelo.navercorp.com"];
const MAP_DOCUMENT_DIR = "/js/map/";

// URLs currently being put + cap-enforced. Two concurrent fetches without this
// guard could pick overlapping eviction sets and delete each other's just-put
// mp3 before playback starts. Eviction filters this set out.
const _inflightAudioUrls = new Set();

// Audio path: store in AUDIO_CACHE, record sidecar metadata, enforce hard cap.
// Runs inside event.waitUntil so the response is delivered immediately and the
// bookkeeping completes in background. Errors are swallowed — caching is
// best-effort and must never break playback. (See ADR-016.)
async function _putAudioAndEnforceCap(request, response) {
  _inflightAudioUrls.add(request.url);
  try {
    const ac = self.bibleAudioCache;

    // Compute byteSize BEFORE cache.put consumes the response body. Prefer
    // Content-Length (cheap, no body read), fall back to clone().blob().size
    // when missing/invalid (chunked transfer / gzip / Range / proxy stripped
    // it). Without this fallback the LRU sidecar records 0 bytes and the
    // entry escapes cap accounting forever — quota exhaustion follow.
    let byteSize = 0;
    if (ac) {
      const cl = response.headers.get("content-length");
      byteSize = cl ? Number(cl) : 0;
      if (!Number.isFinite(byteSize) || byteSize <= 0) {
        try {
          const blob = await response.clone().blob();
          byteSize = blob.size;
        } catch { byteSize = 0; }
      }
    }

    const cache = await caches.open(AUDIO_CACHE);
    await cache.put(request, response);

    if (!ac) return;
    await ac.recordEntry(request.url, byteSize);
    const total = await ac.totalSize();
    if (total <= ac.HARD_CAP) return;
    const { urls } = await ac.pickEvictions(ac.SOFT_CAP);
    // Filter out URLs currently being put — these are mid-fetch, deleting
    // them would race the put and break playback. They'll be re-evaluated
    // after their own _putAudioAndEnforceCap call returns.
    const evictable = urls.filter((u) => !_inflightAudioUrls.has(u));
    if (!evictable.length) return;
    await Promise.all(evictable.map((u) => cache.delete(u)));
    await ac.removeEntries(evictable);
  } finally {
    _inflightAudioUrls.delete(request.url);
  }
}

// Reconcile AUDIO_CACHE sidecar (IDB metadata) with Cache API contents.
// Called on SW activate. Two drift scenarios this fixes:
//   (a) cache.put succeeded but recordEntry failed in a prior session
//       → mp3 in Cache, no IDB row → escapes LRU forever. Recover by
//          recording the entry with byteSize from the cached blob.
//   (b) DevTools or browser settings cleared one side → IDB rows for mp3s
//       no longer in Cache → repeated fetches think the file is cached.
//       Remove orphan IDB rows.
// Cost is bounded by number of mismatches, not full cache size — typical
// healthy state finishes in microseconds.
async function _reconcileAudioCache() {
  const ac = self.bibleAudioCache;
  if (!ac) return;
  let cache;
  try { cache = await caches.open(AUDIO_CACHE); } catch { return; }
  const requests = await cache.keys();
  const cacheUrls = new Set(requests.map((r) => r.url));
  const idbEntries = await ac._listAll();
  const idbUrls = new Set(idbEntries.map((e) => e.url));

  // (a) Cache entries without IDB metadata → record them.
  for (const req of requests) {
    if (idbUrls.has(req.url)) continue;
    try {
      const res = await cache.match(req);
      if (!res) continue;
      const blob = await res.clone().blob();
      await ac.recordEntry(req.url, blob.size);
    } catch { /* skip individual failures, keep reconciling */ }
  }

  // (b) IDB rows without Cache entries → remove the orphans.
  const orphans = idbEntries.filter((e) => !cacheUrls.has(e.url)).map((e) => e.url);
  if (orphans.length) await ac.removeEntries(orphans);
}

self.addEventListener("fetch", (event) => {
  // Cache API only supports GET. Without this guard, same-origin POSTs (most
  // notably the BFF endpoint /oauth/token) fall through to cache.put and throw
  // "Request method 'POST' is unsupported" — harmless to the request itself
  // but spams the console. Let non-GET pass through to the network untouched.
  if (event.request.method !== "GET") return;

  const url = new URL(event.request.url);
  const { hostname, pathname } = url;

  if (isFontFile(hostname, pathname)) {
    handleFontFile(event);
    return;
  }

  // The Google Fonts stylesheet goes to the network untouched, so the browser's HTTP cache answers it (Google sends
  // max-age=86400): a launch within a day downloads nothing. Offline it must fail, so the whole page uses the system
  // font (사용자 결정 2026-12-02): FONT_CACHE holds only the woff2 slices used online, and with the stylesheet's rules
  // the other slices fall back one by one, mixing two fonts in a line. The HTTP cache would still answer offline
  // within the day, hence the explicit failure.
  if (hostname === "fonts.googleapis.com") {
    if (self.navigator.onLine === false) event.respondWith(Response.error());
    return;
  }

  // Bypass cache for Google OAuth and Drive API — always network-only.
  if (DRIVE_HOSTNAMES.includes(hostname)) return;

  if (NAVER_MAP_HOSTNAMES.includes(hostname)) return;
  if (url.origin === self.location.origin && pathname.startsWith(MAP_DOCUMENT_DIR)) return;

  // 계정의 사진(ADR-094 §2): 앱이 받아 사용자 자료 DB에 두므로 캐시하지 않는다. 아래의 캐시 우선 갈래에 들어가면 셸 캐시에 남는다.
  if (hostname === "lh3.googleusercontent.com") return;

  // 업데이트 모달의 릴리스 노트(ADR-075 §3): GitHub API는 네트워크로만 보낸다. 아래의 캐시 우선 갈래에 들어가면 처음 받은 답이
  // 셸 캐시에 남는다.
  if (hostname === "api.github.com") return;

  // 전례독서 알림의 API(ADR-109): 늘 서버의 지금 값을 읽는다.
  if (url.origin === self.location.origin && pathname.startsWith("/api/")) return;

  // 격자의 그림 목록과 그림(설계 reading-grid §8): 네트워크로만 보낸다. 앱이 사용자 자료 DB에 저장한다.
  if (isArtPath(pathname)) return;

  if (event.request.headers.has(OFFLINE_SAVE_HEADER)) {
    event.respondWith(fetch(event.request));
    return;
  }

  if (MANIFEST_PATHS.has(pathname)) {
    handleManifest(event, pathname);
    return;
  }

  if (pathname === SIZE_LIST_PATH) {
    handleManifest(event, pathname, DATA_CACHE);
    return;
  }

  if (pathname === DATA_VERSION_PATH) {
    handleManifest(event, pathname, DATA_CACHE);
    return;
  }

  if (pathname === BIBLE_UNITS_PATH) {
    handleManifest(event, pathname, DATA_CACHE);
    return;
  }

  // Serve app shell for all navigation requests (History API SPA routing).
  // Exception: standalone HTML pages (e.g. privacy.html) are served directly.
  if (event.request.mode === "navigate") {
    const standalonePages = ["/privacy.html", "/js/licenses.html"];
    const shellPath = standalonePages.includes(pathname) ? pathname : "/index.html";
    // dev: network-first(최신 shell), 실패 시 캐시 폴백. prod: cache-first.
    event.respondWith(
      IS_DEV
        ? fetch(shellPath).then((res) => {
            if (res.ok) {
              const clone = res.clone();
              putShell(shellPath, clone).catch(() => {});
            }
            return res;
          }).catch(() => caches.match(shellPath))
        : caches.match(shellPath).then((cached) => cached || fetch(shellPath))
    );
    return;
  }

  if (!IS_DEV && SHELL_DATA_REFRESH_PATHS.has(pathname)) {
    handleShellDataRefresh(event);
    return;
  }

  const targetCache = cacheNameFor(pathname);
  // dev + shell 파일(JS/CSS/HTML 등 SHELL_CACHE 대상)은 network-first 로 항상 최신.
  // 데이터·오디오는 그대로(매니페스트 무효화/대용량 재다운로드 회피).
  if (IS_DEV && targetCache === SHELL_CACHE) {
    event.respondWith(
      fetch(new Request(event.request, { cache: "reload" })).then((res) => {
        if (res.ok) {
          const clone = res.clone();
          putShell(event.request, clone).catch(() => {});
        }
        return res;
      }).catch(() => caches.match(event.request))
    );
    return;
  }
  event.respondWith(
    caches.match(event.request).then((cached) => {
      if (cached) return cached;
      return fetch(new Request(event.request, { cache: "reload" })).then((res) => {
        if (res.ok) {
          const clone = res.clone();
          if (targetCache === AUDIO_CACHE) {
            event.waitUntil(_putAudioAndEnforceCap(event.request, clone).catch(() => {}));
          } else {
            const put = targetCache === SHELL_CACHE ? putShell(event.request, clone)
              : caches.open(targetCache).then((cache) => cache.put(event.request, clone));
            put.catch(() => {});
          }
        }
        return res;
      });
    })
  );
});
