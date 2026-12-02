// SHELL_CACHE name is derived from /sw-version.js (release.py rewrites it
// per release). Bumping APP_VERSION changes this importScripts target's
// byte-diff, which is how the SW update algorithm detects new releases. In a
// deploy build APP_VERSION is the build id "X.Y.Z-<app commit>" (ADR-052 §1),
// so the shell cache is "shell-X.Y.Z-<app commit>" there.
// DATA_CACHE / AUDIO_CACHE / FONT_CACHE names are fixed: content-hash
// manifests (bible-manifest.json, audio-manifest.json) drive per-entry
// invalidation through js/manifest-sync.js — see ADR-021.
importScripts("/sw-version.js");
const SHELL_CACHE = "shell-" + self.APP_VERSION;
const DATA_CACHE = "data";
const AUDIO_CACHE = "audio"; // must equal js/audio-cache.js AUDIO_CACHE_NAME
const FONT_CACHE = "fonts";

// dev/로컬: 로컬은 APP_VERSION 이 고정이고 dev 도 앱 커밋이 같은 배포 사이에는 SHELL_CACHE 가
// 무효화되지 않아 cache-first 가 옛 JS/CSS/HTML 을 계속 서빙한다(테스트 곤란). 이 호스트들에선 shell 파일을
// network-first 로 — SW·PWA·오프라인은 그대로 두되 온라인이면 항상 최신을 받고,
// 캐시는 오프라인 폴백으로만 쓴다. 프로덕션(bible.anglican.kr)은 cache-first 유지.
const IS_DEV =
  self.location.hostname === "dev.anglican.kr" ||
  self.location.hostname === "localhost" ||
  self.location.hostname === "127.0.0.1";

// LRU metadata sidecar for AUDIO_CACHE. Loaded best-effort: if the import
// fails (e.g. file missing in older deploy), audio caching still works,
// just without LRU bookkeeping.
try {
  importScripts("/js/audio-cache.js");
} catch (_) { /* fall through; bibleAudioCache stays undefined */ }

const KNOWN_CACHES = new Set([SHELL_CACHE, DATA_CACHE, AUDIO_CACHE, FONT_CACHE]);

// No "/": every navigation, "/" included, is answered from "/index.html" (the fetch handler's navigate branch), so a
// "/" copy was a second download of index.html on every install and never read.
const SHELL_FILES = [
  "/index.html",
  "/privacy.html",
  "/js/app.js",
  "/js/app/helpers.js",
  "/js/app/overlay.js",
  "/js/app/drop-panel.js",
  "/js/app/storage.js",
  "/js/app/settings-ui.js",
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
  "/js/app/citations.js",
  "/js/app/parallels.js",
  "/js/app/tab-history.js",
  "/js/app/data-fetch.js",
  "/js/app/audio-player.js",
  "/js/app/views.js",
  // 동적 import()로만 로드되는 모듈(태그 없음) — routing.js가 /calendar · /lectionary에
  // 처음 갈 때 불러온다(ADR-038 §2 「구현」). 설치 때 여기서 미리 받아, 앱을 한 번 연
  // 기기는 연결 없이도 그 화면의 모듈을 캐시에서 받는다(교회력 표는 처음 쓸 때 DATA_CACHE
  // 에 들어가므로, 오프라인에서 열리는 것은 온라인에서 한 번 연 화면이다) —
  // tests/unit/sw.test.js의 닫힘 검사가 import()도 따라간다.
  "/js/app/liturgical-engine.js",
  "/js/app/office-engine.js",
  "/js/app/lectionary.js",
  "/js/app/calendar.js",
  "/js/app/routing.js",
  "/js/app/bookmark-read.js",
  "/js/app/tabbar.js",
  "/js/drive-sync.js",
  "/js/audio-cache.js",
  "/js/manifest-sync.js",
  "/js/offline-save.js",
  "/js/sync/debug-log.js",
  "/js/sync/refresh-store.js",
  "/js/sync/transport.js",
  "/js/sync/store-v2.js",
  "/js/sync/state-machine.js",
  "/js/pre-fetch.js",
  "/js/gtag-init.js",
  "/js/search-worker.js",
  "/css/style.css",
  "/version.json",
  "/sw-version.js",
  "/data/books.json",
  "/data/search-meta.json",
  "/data/bible-manifest.json",
  "/data/audio-manifest.json",
  "/manifest.webmanifest",
  "/favicon.ico",
  "/assets/icons/icon-192.png",
  "/assets/icons/icon-512.png",
  "/assets/icons/icon-512-maskable.png",
];

// ── BEGIN CACHE_ROUTING ──
// Route /data/* paths to the appropriate cache.
// Returns SHELL_CACHE for non-data paths and for shell-precached data files
// (books.json, search-meta.json, *-manifest.json) that ship with the app shell.
// The first two are refreshed in the background (SHELL_DATA_REFRESH below), the
// manifests are network-first (handleManifest).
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

const MANIFEST_PATHS = new Set([
  "/data/bible-manifest.json",
  "/data/audio-manifest.json",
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

// 「오프라인 저장」이 받는 요청에 붙는 머리글(js/offline-save.js). 페이지가 응답을 받아 직접 저장하고 그
// 저장을 기다려야 공간 부족을 알 수 있으므로, 여기서는 캐시를 보지도 저장하지도 않고 네트워크로만 보낸다.
const OFFLINE_SAVE_HEADER = "X-Offline-Save";

// Network-first for content-hash manifests. The manifest must reflect what
// the server currently advertises so js/manifest-sync.js can detect drift
// and invalidate stale Cache API entries. Fall back to the precached copy
// in SHELL_CACHE when offline so the app still boots. The size list takes the
// same path with DATA_CACHE as its store, and so does data-version.json
// (ADR-063 §3).
function handleManifest(event, pathname, cacheName = SHELL_CACHE) {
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
      if (cached) return cached;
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
      const cache = await caches.open(SHELL_CACHE);
      await cache.put(event.request, res.clone());
    }
    return res;
  });
  // Keep the worker alive until the copy is stored; a failed refresh keeps the old copy.
  event.waitUntil(refresh.catch(() => {}));
  event.respondWith(caches.match(event.request).then((cached) => cached || refresh));
}
// ── END SHELL_DATA_REFRESH ──

// Cache app shell on install — do NOT skipWaiting() automatically.
// The client will send a SKIP_WAITING message after user confirms the update.
//
// Cache-busting strategy: fetch each shell URL with `?v=<APP_VERSION>` appended
// and `{ cache: "reload" }`, then store the response under the ORIGINAL request
// (no query) so the runtime fetch handler — which sees page requests without the
// query — still finds it. `cache: "reload"` only bypasses the browser HTTP cache;
// any CDN/origin layer that serves a stale 200 for the unversioned URL would
// otherwise poison SHELL_CACHE with the previous release's bytes, leaving
// version.json fresh (different bytes per release) but JS/CSS stale (same URL,
// same etag, cached). The unique query forces every layer to revalidate.
self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    // Fetch every shell file first (mirrors cache.addAll's atomicity: if any
    // fetch fails, the whole install fails before any cache.put runs, leaving
    // SHELL_CACHE in its prior state instead of half-updated).
    const pairs = await Promise.all(SHELL_FILES.map(async (url) => {
      const bust = url + (url.includes("?") ? "&" : "?") + "v=" + encodeURIComponent(self.APP_VERSION);
      const res = await fetch(bust, { cache: "reload" });
      if (!res.ok) throw new Error("Precache fetch failed: " + bust + " → " + res.status);
      return /** @type {[string, Response]} */ ([url, res]);
    }));
    await Promise.all(pairs.map(([url, res]) => cache.put(new Request(url), res)));
  })());
});

// ── BEGIN VERSION_REPLY ──
// The GET_VERSION answer: the version and app commit of the version.json this SW installed. The update toast links
// the build's release notes from them (app.js, ADR-063 §1). A build without app_commit (the repo's file) answers "".
/** @param {{ version?: string, app_commit?: string } | null} data */
function versionReply(data) {
  return { version: (data && data.version) || "", app: (data && data.app_commit) || "" };
}
// ── END VERSION_REPLY ──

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
self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((k) => !KNOWN_CACHES.has(k)).map((k) => caches.delete(k)));
    await _reconcileAudioCache().catch(() => { /* best-effort */ });
    await self.clients.claim();
  })());
});

// Cache-first for Google Font files: immutable, content-addressed URLs.
// Stored in FONT_CACHE which persists across cache bumps.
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

// ── BEGIN FONT_CSS ──
// Stale-while-revalidate for the Google Fonts stylesheet, kept in FONT_CACHE beside the files it names. index.html
// loads it with crossorigin, so the response is readable and can be stored (an opaque one is not ok and was never
// kept: every launch fetched the CSS again, about 116 KB gzipped, and offline the page had no @font-face at all).
// Not cache-first like the woff2 files: the URL is fixed but Google may answer with new font versions (new woff2
// URLs), and a copy kept forever would never see them. The refresh goes through the browser's HTTP cache (Google
// sends max-age=86400), so on most launches it costs no download. ignoreVary: Google varies on Sec-Fetch-* headers,
// which a Request object here never carries; there is one stylesheet per device either way.
function handleFontCss(event) {
  const refresh = fetch(event.request).then(async (res) => {
    if (res.ok) {
      const cache = await caches.open(FONT_CACHE);
      await cache.put(event.request, res.clone());
    }
    return res;
  });
  // Keep the worker alive until the copy is stored; a failed refresh keeps the old copy.
  event.waitUntil(refresh.catch(() => {}));
  event.respondWith(
    caches.open(FONT_CACHE)
      .then((cache) => cache.match(event.request, { ignoreVary: true }))
      .then((cached) => cached || refresh)
  );
}
// ── END FONT_CSS ──

// Cache-first for everything else, routed by pathname to shell/data/audio cache.
// Revalidate via { cache: "reload" } so a long-lived HTTP cache entry does not
// overwrite the SW cache with stale bytes during background refresh.
// Cache invalidation (data/audio) is driven by js/manifest-sync.js comparing
// content-hash manifests on each app boot — see ADR-021.
const DRIVE_HOSTNAMES = ["www.googleapis.com", "content.googleapis.com", "oauth2.googleapis.com", "accounts.google.com"];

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

  if (hostname === "fonts.gstatic.com") {
    handleFontFile(event);
    return;
  }

  if (hostname === "fonts.googleapis.com") {
    handleFontCss(event);
    return;
  }

  // Bypass cache for Google OAuth and Drive API — always network-only.
  if (DRIVE_HOSTNAMES.includes(hostname)) return;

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

  // Serve app shell for all navigation requests (History API SPA routing).
  // Exception: standalone HTML pages (e.g. privacy.html) are served directly.
  if (event.request.mode === "navigate") {
    const standalonePages = ["/privacy.html"];
    const shellPath = standalonePages.includes(pathname) ? pathname : "/index.html";
    // dev: network-first(최신 shell), 실패 시 캐시 폴백. prod: cache-first.
    event.respondWith(
      IS_DEV
        ? fetch(shellPath).then((res) => {
            if (res.ok) {
              const clone = res.clone();
              caches.open(SHELL_CACHE).then((cache) => cache.put(shellPath, clone));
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
          caches.open(SHELL_CACHE).then((cache) => cache.put(event.request, clone));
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
            caches.open(targetCache).then((cache) => cache.put(event.request, clone));
          }
        }
        return res;
      });
    })
  );
});
