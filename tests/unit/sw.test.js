// ── sw.js 정적 검증 — SHELL_FILES 패리티 + 캐시 라우팅 ───────────────────────
// Run with: node --test tests/unit/sw.test.js
//
// sw.js precaches every SHELL_FILES entry atomically at install time (see the
// install handler). If one entry 404s the whole install fails and the app
// won't boot offline. sw.js can't be imported as a whole — it calls
// importScripts at top level — so this suite reaches into the source two ways:
//
//   • Text parsing, for the `const SHELL_FILES = [...]` array and the ESM
//     import specifiers — static, and dynamic import() with a literal
//     specifier — of every module the page reaches (invariants 1-3, 5 and 6).
//     Imports are read off a code view of each file (codeView — comments and
//     the text inside string / template / regex literals blanked), so an
//     import named in a comment, a JSDoc type or a string is not an edge.
//   • vm evaluation of the `// ── BEGIN/END CACHE_ROUTING ──` marker block,
//     which brackets `cacheNameFor()` in sw.js so it can run in isolation with
//     the three cache-name constants stubbed (invariant 4). **Those markers are
//     load-bearing — do not delete them as unused comments**; extractBlock()
//     throws when either one is missing.
//
// The invariants:
//
//   1. Existence — every app-repo SHELL_FILES entry resolves to a real file.
//   2. Parity   — every local <script src> / <link href> that index.html
//                 loads is in SHELL_FILES, so the app's runtime dependencies
//                 are all available offline. (This is the guard that would
//                 have caught js/sync/refresh-store.js being loaded by the
//                 page but absent from the precache list.)
//   3. Closure  — every module reachable from those <script> tags through
//                 ESM import (static, or a literal dynamic import() — how
//                 routing.js loads the calendar · lectionary views on first
//                 visit) is in SHELL_FILES too. (2) only sees
//                 tags, which is how bookmark.js's five import-only modules
//                 (bookmark-{tree,gestures,select,menu,verse-select}.js) sat
//                 outside the precache list unnoticed. On a first visit those
//                 imports load before the SW exists, so nothing caches them;
//                 the next launch offline serves bookmark.js from cache and
//                 then fails resolving its imports, taking the whole module
//                 graph down. Only a second online visit (fetches now routed
//                 through the SW) heals it (PR #319).
//   4. Routing  — every path prefix that bible-manifest.json tracks routes to
//                 DATA_CACHE. A data path missing from cacheNameFor falls into
//                 SHELL_CACHE, where manifest-sync never invalidates it (it
//                 clears DATA_CACHE only), so a content-hash change leaves the
//                 stale bytes sitting there until the next shell bump — which
//                 is exactly what happened to lectionary/*.json (ADR-037 §7).
//                 Skipped with a stated reason when the private data/ submodule
//                 isn't checked out: it runs locally and in sync-data.yml, not
//                 in test.yml.
//   5. Lazy     — whatever a literal import() loads stays out of the boot graph
//                 (tags + static imports): today the calendar, the lectionary
//                 view and the liturgical engine (ADR-038 §2). A tag or static
//                 import coming back keeps the app working, so nothing else
//                 would notice — the cold first visit's boot would carry them
//                 again (Slow 4G DOMContentLoaded +390 ms, measured 2026-10-17).
//                 Every import() in js/ must name its module literally, or this
//                 and invariant 3 can't follow it.
//   6. At once  — each `Promise.all([import(a), import(b), …])` group in
//                 routing.js names exactly a's static imports minus the boot
//                 graph, so a view's modules are requested together instead of
//                 one round trip after another (ADR-038 「검토한 대안 — 모듈
//                 로드」 D).
//
// /data/* entries are intentionally excluded from the existence check: those
// live in the common-bible-data submodule, which CI does not check out, and
// build-deploy.sh already aborts on missing deploy-manifest entries at deploy
// time. There is no "/" entry: navigations are answered from /index.html.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  codeView, parseStaticImports, parseDynamicImports, resolveSpec, readSite, importClosure, listJsFiles,
} from "./module-graph.js";
import { inMap, revisionOf } from "../../scripts/shell_revisions.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");

const SW_SOURCE = fs.readFileSync(path.join(REPO_ROOT, "sw.js"), "utf8");
const INDEX_HTML = fs.readFileSync(path.join(REPO_ROOT, "index.html"), "utf8");

// ── Parse helpers ────────────────────────────────────────────────────────────

// Pull the string literals out of the `const SHELL_FILES = [ ... ];` block.
function parseShellFiles(src) {
  const block = src.match(/const\s+SHELL_FILES\s*=\s*\[([\s\S]*?)\];/);
  assert.ok(block, "could not locate SHELL_FILES array in sw.js");
  return [...block[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

// All local resource references the page loads at runtime: <script src="/...">
// and <link rel="stylesheet" href="/...">. External (https://) refs are ignored.
function parseHtmlLocalRefs(html) {
  const scripts = [...html.matchAll(/<script\b[^>]*\bsrc="(\/[^"]+)"/g)].map((m) => m[1]);
  const styles = [...html.matchAll(/<link\b[^>]*\brel="stylesheet"[^>]*\bhref="(\/[^"]+)"/g)]
    .map((m) => m[1]);
  return [...scripts, ...styles];
}

const SHELL_FILES = parseShellFiles(SW_SOURCE);
const SHELL_SET = new Set(SHELL_FILES);

// ── 파싱 sanity ──────────────────────────────────────────────────────────────

test("SHELL_FILES가 파싱되며 핵심 셸 엔트리를 포함한다", () => {
  assert.ok(SHELL_FILES.length > 10, `expected a populated list, got ${SHELL_FILES.length}`);
  for (const required of ["/index.html", "/sw-version.js", "/css/style.css"]) {
    assert.ok(SHELL_SET.has(required), `SHELL_FILES is missing ${required}`);
  }
});

test("SHELL_FILES에 중복 엔트리가 없다", () => {
  assert.equal(SHELL_SET.size, SHELL_FILES.length,
    `duplicate entries: ${SHELL_FILES.filter((p, i) => SHELL_FILES.indexOf(p) !== i)}`);
});

// ── 디스크 존재 (앱 저장소 파일) ──────────────────────────────────────────────

test("data/ 외 모든 SHELL_FILES 엔트리는 실제 파일로 존재한다", () => {
  // /data/* is the submodule (not in CI).
  const checkable = SHELL_FILES.filter((p) => !p.startsWith("/data/"));
  const missing = checkable.filter((p) => !fs.existsSync(path.join(REPO_ROOT, p.slice(1))));
  assert.deepEqual(missing, [], `SHELL_FILES entries with no file on disk: ${missing}`);
});

// ── 이동 요청은 /index.html로 답한다 ─────────────────────────────────────────
// 앱의 주소(/, /gen/1, /calendar …)로 이동하면 서비스 워커는 모두 셸 캐시의 /index.html을 낸다. 따로 열리는 페이지
// (standalonePages)만 제 파일이다. 그래서 "/"를 따로 미리 받으면 설치 때마다 index.html을 한 번 더 받고 쓰지 않는다.
test("이동 요청이 내는 파일은 모두 SHELL_FILES에 있고, 쓰지 않는 \"/\"는 없다", () => {
  const handler = SW_SOURCE.slice(SW_SOURCE.indexOf('self.addEventListener("fetch"'));
  const nav = handler.slice(handler.indexOf('if (event.request.mode === "navigate") {'));
  const pages = nav.match(/const standalonePages = \[([^\]]*)\];/);
  assert.ok(pages, "could not locate standalonePages in the navigate branch");
  assert.match(nav, /const shellPath = standalonePages\.includes\(pathname\) \? pathname : "\/index\.html";/,
    "every other navigation must be answered from /index.html");
  const targets = ["/index.html", ...[...pages[1].matchAll(/"([^"]+)"/g)].map((m) => m[1])];
  assert.deepEqual(targets.filter((p) => !SHELL_SET.has(p)), [], "a navigation target missing from SHELL_FILES fails offline");
  assert.ok(!SHELL_SET.has("/"), '"/" is never read (navigations get /index.html), so precaching it downloads index.html twice');
});

// ── index.html ↔ SHELL_FILES 패리티 ──────────────────────────────────────────

test("index.html이 로드하는 모든 로컬 script/style이 SHELL_FILES에 있다", () => {
  // One direction only: a worker (search-worker.js) or SW importScripts target
  // (audio-cache.js) may legitimately be in SHELL_FILES without a <script> tag,
  // so we don't assert the reverse.
  const refs = parseHtmlLocalRefs(INDEX_HTML);
  assert.ok(refs.length > 0, "parsed no local refs from index.html — selector likely broke");
  const notPrecached = refs.filter((p) => !SHELL_SET.has(p));
  assert.deepEqual(notPrecached, [],
    `index.html loads these but sw.js won't precache them (offline gap): ${notPrecached}`);
});

// ── ESM import 닫힘 ↔ SHELL_FILES 패리티 ─────────────────────────────────────
// 위 패리티는 index.html 의 태그만 본다. ESM `import` 로만 끌려오는 모듈은 태그가
// 없어 거기 안 걸린다 — bookmark.js 가 import 하는 5모듈이 실제로 SHELL_FILES 에
// 없었다. 첫 방문에서는 그 import 가 SW 등록보다 먼저 로드돼 아무도 캐시하지
// 않으므로, 설치 직후 오프라인으로 열면 bookmark.js 는 캐시에서 오고 그 import 는
// 실패해 모듈 그래프째 깨진다. 두 번째 온라인 방문(이제 fetch 가 SW 를 거친다)
// 에서야 채워지니 증상이 잘 안 보였을 뿐이다. 그래서 <script> 태그에서 출발해
// import를 끝까지 따라간 닫힘 전체가 SHELL_FILES에 있는지 대조한다. 정적 import만이
// 아니라 지정자가 글자 그대로인 동적 import()도 따라간다 — routing.js가 캘린더 · 전례독서
// 모듈을 그 화면에 처음 갈 때 그렇게 불러온다(ADR-038 §2 「구현」). 그 모듈이나 그것이
// import하는 모듈이 빠지면 오프라인에서 그 화면만 「다시 불러오기」 실패 화면이 된다.
// 그래프를 읽는 코드(codeView, importClosure)는 module-graph.js에 있다. tsconfig.test.js와 함께 쓴다.

const BOOT_ENTRIES = parseHtmlLocalRefs(INDEX_HTML).filter((p) => p.endsWith(".js"));
const BOOT_GRAPH = importClosure(BOOT_ENTRIES, { dynamic: false });
const FULL_GRAPH = importClosure(BOOT_ENTRIES, { dynamic: true });

// Precached scripts that no import reaches, each for a reason: a Worker's entry and a service worker importScripts
// target are loaded by URL, not imported.
const SHELL_SCRIPTS_NOT_IMPORTED = ["/js/search-worker.js", "/sw-version.js"];

test("index.html에서 import(정적 · 동적)로 닿는 모든 모듈이 SHELL_FILES에 있다", () => {
  assert.ok(FULL_GRAPH.staticEdges > 0, "정적 import 간선을 하나도 못 찾았다 — 파서가 깨졌을 가능성");
  const notPrecached = [...FULL_GRAPH.reachable].filter((p) => !SHELL_SET.has(p));
  assert.deepEqual(notPrecached, [],
    `import로 로드되지만 sw.js가 프리캐시하지 않는다 (오프라인 구멍): ${notPrecached}`);
});

test("SHELL_FILES의 스크립트는 (Worker · importScripts 대상을 빼면) 모두 import로 닿는다 — 파서가 간선을 놓치지 않았다", () => {
  // 위 검사의 거꾸로다. 파서가 간선을 놓치면 닫힘이 작아져 위 검사는 조용히 통과한다 — bookmark.js가 import하는
  // 다섯 모듈(#319)이 그 예다. 프리캐시 목록에 있는데 닫힘에 없는 스크립트가 생기면 여기서 드러난다.
  const unreached = SHELL_FILES.filter((p) => p.endsWith(".js") && !FULL_GRAPH.reachable.has(p));
  assert.deepEqual(unreached, SHELL_SCRIPTS_NOT_IMPORTED,
    "SHELL_FILES에 있는데 index.html에서 import로 닿지 않는다 — 파서가 간선을 놓쳤거나 쓰지 않는 파일이다");
});

// ── 지연 로드 — 부팅 그래프 밖 · 한꺼번에 ───────────────────────────────────
// 캘린더 · 전례독서 · 교회력 엔진(원본 약 210KB)은 index.html의 태그나 정적 import로 싣지 않고, routing.js가
// /calendar · /lectionary에 처음 갈 때 import()로 불러온다(ADR-038 §2 「구현」, known-issues §6 — 2026-10-17).
// 태그나 정적 import가 하나라도 다시 생기면 앱은 그대로 돌아 다른 검사로는 드러나지 않고, 첫 방문의 부팅이 셋을
// 다시 받는다(느린 4G DOMContentLoaded +390ms). 그래서 이름을 적어 두는 대신 규칙으로 본다 — import()로 불러오는
// 모듈은 무엇이든 부팅 그래프 밖에 있어야 하고, 지정자는 글자 그대로여야 한다.

const ROUTING = "/js/app/routing.js";

function dynamicTargets() {
  const targets = new Set();
  for (const p of FULL_GRAPH.reachable) {
    if (!fs.existsSync(path.join(REPO_ROOT, p.slice(1)))) continue;
    for (const { spec } of parseDynamicImports(readSite(p)).specs) targets.add(resolveSpec(p, spec));
  }
  return targets;
}


test("js/의 import()는 모두 지정자가 글자 그대로다 — 오프라인 목록 · 부팅 그래프 검사가 따라갈 수 있다", () => {
  const computed = listJsFiles("js").flatMap((f) =>
    parseDynamicImports(fs.readFileSync(path.join(REPO_ROOT, f), "utf8")).computed.map((at) => `${f} ${at}`));
  assert.deepEqual(computed, [],
    "import()의 지정자가 계산식이거나 상대 .js 경로가 아니다 — 닫힘 · 지연 검사가 그 모듈을 볼 수 없다");
});

test("import()로 불러오는 모듈은 부팅 그래프(태그 + 정적 import) 밖에 있다", () => {
  assert.ok(BOOT_GRAPH.staticEdges > 0, "정적 import 간선을 하나도 못 찾았다 — 파서가 깨졌을 가능성");
  const targets = dynamicTargets();
  // 닻 — routing.js의 import()를 파서가 읽었는지. 이것이 없으면 아래 규칙은 아무것도 보지 않고 통과한다.
  for (const view of ["/js/app/calendar.js", "/js/app/lectionary.js"]) {
    assert.ok(targets.has(view), `${view}가 import() 대상에 없다 — routing.js의 import()를 파서가 못 읽었다`);
  }
  assert.deepEqual([...targets].filter((t) => BOOT_GRAPH.reachable.has(t)), [],
    "import()로 불러오는 모듈이 부팅 때 싣는 그래프에 들어왔다 — 첫 방문의 부팅이 그것을 다시 받는다");
});

// routing.js의 `Promise.all([import(a), import(b), …])` 묶음 — 묶음마다 해석한 경로 목록(첫 원소가 그 화면의 모듈).
function atOnceGroups() {
  const src = readSite(ROUTING);
  const code = codeView(src);
  const dynamics = parseDynamicImports(src).specs;
  const groups = [];
  for (const m of code.matchAll(/Promise\.all\(\s*\[/g)) {
    const open = m.index + m[0].length - 1;
    let depth = 0;
    let close = open;
    for (; close < code.length; close++) {
      if (code[close] === "[") depth++;
      else if (code[close] === "]" && --depth === 0) break;
    }
    const group = dynamics.filter((d) => d.at > open && d.at < close).map((d) => resolveSpec(ROUTING, d.spec));
    if (group.length) groups.push(group);
  }
  return groups;
}

const sorted = (xs) => [...new Set(xs)].sort();

test("routing.js의 한꺼번에 묶음은 그 화면 모듈이 끌어오는 것 전부(부팅 그래프 밖)와 같다", () => {
  // 묶음에서 의존 모듈이 빠지면 브라우저가 화면 모듈을 받은 뒤에야 그것을 찾아 왕복이 하나 더 든다(차례로 받기 — 2026-10-17
  // 실측: 첫 방문의 캘린더 탭 → 표가 느린 4G에서 main보다 +676ms, 한꺼번에는 +527ms · ADR-038 「검토한 대안 — 모듈 로드」 D).
  // 남는 것이 있으면 쓰지 않는 모듈을 받는다.
  const groups = atOnceGroups();
  assert.ok(groups.length >= 2, `한꺼번에 묶음을 ${groups.length}개 찾았다 — 캘린더 · 전례독서 둘이 있어야 한다`);
  for (const group of groups) {
    const want = sorted([...importClosure([group[0]], { dynamic: false }).reachable].filter((p) => !BOOT_GRAPH.reachable.has(p)));
    assert.deepEqual(sorted(group), want, `${group[0]}의 묶음이 그 모듈의 import와 다르다`);
  }
});

test("codeView: 주석 · 문자열 · 정규식 속의 import는 간선이 아니다 — 따옴표 셋 · 띄어 쓴 import(는 읽는다", () => {
  const dyn = (src) => parseDynamicImports(src);
  assert.deepEqual(dyn('// import("./a.js")\n/* import("./b.js") */ /** @type {typeof import("./c.js")} */').specs, []);
  assert.deepEqual(dyn('const u = "https://x/import(\\"./d.js\\")"; const t = `import("./e.js")`;').specs, []);
  assert.deepEqual(dyn('const re = /["\'`]\\/\\//g; import(\'./f.js\'); import ("./g.js"); import(`./h.js`);').specs
    .map((d) => d.spec), ["./f.js", "./g.js", "./h.js"]);
  assert.deepEqual(dyn('const x = `${a ? `${b}` : "}"}`; import("./i.js");').specs.map((d) => d.spec), ["./i.js"]);
  assert.deepEqual(dyn('const n = a / b; const m = c / d; import("./j.js");').specs.map((d) => d.spec), ["./j.js"]);
  assert.equal(dyn('import("./" + name); import(`./${name}.js`); import(spec); import("https://x/y.js");').computed.length, 4);
  assert.deepEqual(parseStaticImports('import a from "./k.js";\n// import b from "./l.js";\nexport { c } from \'./m.js\';\nimport "./n.js";'),
    ["./k.js", "./m.js", "./n.js"]);
});

// ── cacheNameFor ↔ bible-manifest 라우팅 ─────────────────────────────────────
// `cacheNameFor`에서 빠진 데이터 경로는 SHELL_CACHE로 들어가고, 거기 남은
// 바이트는 콘텐츠 해시 무효화를 못 받는다 — manifest-sync가 낡은 항목을
// DATA_CACHE에서만 지우기 때문이다. 실제로 `lectionary/*.json` 11건이
// bible-manifest 에 편입된 뒤에도 SHELL_CACHE 로 가고 있었다(ADR-037 §7 미이행).
//
// 그래서 개별 경로를 나열해 확인하는 대신, **매니페스트가 추적하는 접두사 전부**가
// DATA_CACHE 로 가는지 대조한다. 새 데이터 디렉터리가 매니페스트에 들어왔는데
// 라우팅을 안 고치면 그때 실패한다.

function loadCacheNameFor(src) {
  const block = extractBlock("CACHE_ROUTING", src, "sw.js");
  const ctx = vm.createContext({ AUDIO_CACHE: "audio", DATA_CACHE: "data", SHELL_CACHE: "shell-x" });
  vm.runInContext(block + "\nglobalThis.__fn = cacheNameFor;", ctx);
  return ctx.__fn;
}

function extractBlock(name, source, file) {
  const begin = `// ── BEGIN ${name} ──`;
  const end = `// ── END ${name} ──`;
  const startIdx = source.indexOf(begin);
  const endIdx = source.indexOf(end);
  if (startIdx < 0 || endIdx < 0) {
    throw new Error(`marker block ${name} not found in ${file}`);
  }
  return source.slice(startIdx, endIdx + end.length);
}

const cacheNameFor = loadCacheNameFor(SW_SOURCE);

test("cacheNameFor: 오디오·성서·전례 데이터가 각 캐시로 간다", () => {
  assert.equal(cacheNameFor("/data/audio/gen-1.mp3"), "audio");
  assert.equal(cacheNameFor("/data/bible/gen-1.json"), "data");
  assert.equal(cacheNameFor("/data/lectionary/eucharist-readings.json"), "data");
  assert.equal(cacheNameFor("/data/search-ot.json"), "data");
  // 셸과 함께 실리는 데이터 파일은 SHELL_CACHE 가 맞다.
  assert.equal(cacheNameFor("/data/books.json"), "shell-x");
  assert.equal(cacheNameFor("/index.html"), "shell-x");
});

test("bible-manifest 가 추적하는 모든 접두사가 DATA_CACHE 로 라우팅된다", (t) => {
  // data/ 는 비공개 서브모듈이라 CI 에 체크아웃되지 않는다. 없으면 이유를 남기고
  // 건너뛴다 — 로컬과 sync-data.yml 에서는 실제로 돈다.
  const manifestPath = path.join(REPO_ROOT, "data", "bible-manifest-v2.json");
  if (!fs.existsSync(manifestPath)) {
    t.skip("data/ 서브모듈이 체크아웃되지 않았다 (비공개)");
    return;
  }
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  const keys = Object.keys(manifest.entries);
  assert.ok(keys.length > 0, "bible-manifest-v2.json 에 entries 가 없다");

  // 매니페스트 키는 /data/ 아래의 상대 경로다(manifest-sync._urlToManifestKey).
  const misrouted = [...new Set(
    keys.filter((k) => cacheNameFor(`/data/${k}`) !== "data")
        .map((k) => (k.includes("/") ? k.slice(0, k.indexOf("/") + 1) : k)),
  )];
  assert.deepEqual(misrouted, [],
    "매니페스트가 추적하는데 DATA_CACHE 로 안 가는 경로 — "
    + `해시가 바뀌어도 무효화되지 않는다: ${misrouted}`);
});

// ── 데이터만 낸 배포에서도 바뀌는 셸 데이터 (ADR-061 §6) ─────────────────────
//
// books.json과 search-meta.json은 설치 때 셸 캐시에 미리 받는다. 데이터를 앱과 따로 배포하면 서비스 워커가 새로
// 설치되지 않으므로, 운영에서 이 둘은 캐시의 사본을 먼저 내고 뒤에서 새로 받아 그 사본을 바꾼다. 아래는
// `// ── BEGIN/END SHELL_DATA_REFRESH ──` 블록을 vm으로 실행해 그 동작을 본다(표시는 지우지 않는다).

function loadShellDataRefresh({ cached = null, network, putFails = false }) {
  const stored = [];
  const ctx = vm.createContext({
    SHELL_CACHE: "shell-x",
    Set,
    Request: class { constructor(req, init) { this.url = req.url; this.init = init; } },
    fetch: async (req) => network(req),
    caches: {
      match: async () => cached,
      open: async (name) => ({ put: async (req, res) => {
        if (putFails) throw new Error("QuotaExceededError");
        stored.push({ name, url: req.url, body: res.body });
      } }),
    },
  });
  vm.runInContext(extractBlock("SHELL_DATA_REFRESH", SW_SOURCE, "sw.js")
    + "\nglobalThis.__paths = SHELL_DATA_REFRESH_PATHS; globalThis.__handle = handleShellDataRefresh;", ctx);
  const run = async (url) => {
    let response;
    const waits = [];
    ctx.__handle({
      request: { url },
      respondWith: (p) => { response = p; },
      waitUntil: (p) => { waits.push(p); },
    });
    const res = await response;
    await Promise.all(waits);
    return res;
  };
  return { paths: ctx.__paths, run, stored };
}

const fakeRes = (body, ok = true) => ({ ok, body, clone() { return fakeRes(body, ok); } });

test("셸 데이터 갱신: books.json과 search-meta.json이 대상이고, 설치 때 셸 캐시에 미리 받는다", () => {
  const { paths } = loadShellDataRefresh({ network: async () => fakeRes("new") });
  assert.deepEqual([...paths].sort(), ["/data/books.json", "/data/search-meta.json"]);
  for (const p of paths) {
    assert.ok(SHELL_SET.has(p), `${p} must stay in SHELL_FILES so the first offline launch has it`);
    assert.equal(cacheNameFor(p), "shell-x", `${p} lives in SHELL_CACHE, where the refresh stores it`);
  }
});

test("셸 데이터 갱신: 캐시의 사본을 먼저 내고, 새로 받은 파일로 셸 캐시를 바꾼다", async () => {
  const h = loadShellDataRefresh({ cached: fakeRes("old"), network: async () => fakeRes("new") });
  const res = await h.run("https://bible.anglican.kr/data/books.json");
  assert.equal(res.body, "old");
  assert.deepEqual(h.stored, [{ name: "shell-x", url: "https://bible.anglican.kr/data/books.json", body: "new" }]);
});

test("셸 데이터 갱신: 받기에 실패하거나 서버가 오류를 내면 사본을 그대로 둔다", async () => {
  for (const network of [async () => { throw new TypeError("offline"); }, async () => fakeRes("error page", false)]) {
    const h = loadShellDataRefresh({ cached: fakeRes("old"), network });
    assert.equal((await h.run("https://bible.anglican.kr/data/search-meta.json")).body, "old");
    assert.deepEqual(h.stored, []);
  }
});

test("셸 데이터 갱신: 사본이 없으면 네트워크의 응답을 내고 저장한다", async () => {
  const h = loadShellDataRefresh({ network: async () => fakeRes("new") });
  assert.equal((await h.run("https://bible.anglican.kr/data/books.json")).body, "new");
  assert.equal(h.stored.length, 1);
});

test("셸 데이터 갱신: 저장에 실패해도(공간 부족) 받은 응답을 낸다", async () => {
  const h = loadShellDataRefresh({ network: async () => fakeRes("new"), putFails: true });
  assert.equal((await h.run("https://bible.anglican.kr/data/books.json")).body, "new");
  assert.deepEqual(h.stored, []);
  const kept = loadShellDataRefresh({ cached: fakeRes("old"), network: async () => fakeRes("new"), putFails: true });
  assert.equal((await kept.run("https://bible.anglican.kr/data/books.json")).body, "old");
});

test("셸 데이터 갱신: 운영에서만 쓰고, dev 호스트는 다른 셸 파일처럼 네트워크 우선이다", () => {
  const handler = SW_SOURCE.slice(SW_SOURCE.indexOf('self.addEventListener("fetch"'));
  const refresh = handler.indexOf("if (!IS_DEV && SHELL_DATA_REFRESH_PATHS.has(pathname))");
  assert.ok(refresh > 0, "the fetch handler must send these paths to handleShellDataRefresh outside dev hosts");
  assert.ok(refresh < handler.indexOf("const targetCache = cacheNameFor(pathname);"),
    "the refresh must come before the cache-first branch, which would otherwise serve the stale copy");
});

// ── 첫 방문에 페이지가 먼저 받은 파일 (ADR-067 §4) ──────────────────────────
// 서비스 워커가 화면을 다시 불러오지 않고 맡으므로, 그 전에 페이지가 받은 파일을 페이지가 알려 주면(KEEP_LOADED) 캐시에 둔다. 어느 캐시인지는
// fetch 처리기와 같아야 한다. `// ── BEGIN/END KEEP_LOADED ──` 블록을 vm으로 실행한다(표시는 지우지 않는다).
function loadKeepLoaded({ present = [], network = async () => ({ ok: true }) } = {}) {
  /** @type {{ cache: string, url: string }[]} */
  const stored = [];
  /** @type {{ url: string, init: unknown }[]} */
  const asked = [];
  const ctx = vm.createContext({
    URL, Set,
    self: { location: { origin: "https://app.test", href: "https://app.test/sw.js" } },
    SHELL_CACHE: "shell-x", DATA_CACHE: "data", AUDIO_CACHE: "audio", FONT_CACHE: "fonts", MANIFEST_CACHE: "manifests",
    MANIFEST_PATHS: new Set(["/data/bible-manifest-v2.json", "/data/audio-manifest-v2.json"]),
    SIZE_LIST_PATH: "/data/bible-sizes.json", DATA_VERSION_PATH: "/data/data-version.json", BIBLE_UNITS_PATH: "/data/bible-units.json",
    isFontFile: (/** @type {string} */ host) => host === "fonts.gstatic.com",
    cacheNameFor,
    fetch: async (/** @type {string} */ url, /** @type {unknown} */ init) => { asked.push({ url, init }); return network(url); },
    caches: { open: async (/** @type {string} */ cache) => ({
      match: async (/** @type {string} */ url) => (present.includes(url) ? {} : undefined),
      put: async (/** @type {string} */ url) => { stored.push({ cache, url }); },
    }) },
  });
  vm.runInContext(extractBlock("KEEP_LOADED", SW_SOURCE, "sw.js") + "\nglobalThis.__keep = { keepCacheFor, keepLoaded };", ctx);
  return { ...ctx.__keep, stored, asked };
}

test("KEEP_LOADED: 데이터, 매니페스트, 글꼴은 fetch 처리기가 쓰는 캐시에 둔다", () => {
  const { keepCacheFor } = loadKeepLoaded();
  const cacheOf = (/** @type {string} */ path) => keepCacheFor(`https://app.test${path}`);
  assert.equal(cacheOf("/data/bible/john-3.json"), "data");
  assert.equal(cacheOf("/data/lectionary/periods.json"), "data");
  assert.equal(cacheOf("/data/search-ot.json"), "data");
  assert.equal(cacheOf("/data/data-version.json"), "data");
  assert.equal(cacheOf("/data/bible-units.json"), "data");
  assert.equal(cacheOf("/data/bible-manifest-v2.json"), "manifests");
  assert.equal(keepCacheFor("https://fonts.gstatic.com/s/notoserifkr/a.woff2"), "fonts");
});

test("KEEP_LOADED: 셸 파일, 그림, 오디오, 다른 곳의 파일은 두지 않는다", () => {
  const { keepCacheFor } = loadKeepLoaded();
  for (const path of ["/", "/js/app.js", "/data/books.json", "/data/art.json", "/data/art/a.webp", "/data/audio/john-3.mp3"]) {
    assert.equal(keepCacheFor(`https://app.test${path}`), null, path);
  }
  assert.equal(keepCacheFor("https://fonts.googleapis.com/css2?family=Noto+Serif+KR"), null);
  assert.equal(keepCacheFor("https://other.test/data/bible/john-3.json"), null);
});

test("KEEP_LOADED: 캐시에 없는 것만 한 번씩, 데이터는 서버에 바뀌었는지 물어 받는다", async () => {
  const [kept, fresh] = ["https://app.test/data/bible/john-3.json", "https://app.test/data/bible/john-4.json"];
  const h = loadKeepLoaded({ present: [kept] });
  await h.keepLoaded([kept, fresh, fresh, "https://app.test/js/app.js"]);
  assert.deepEqual(h.stored, [{ cache: "data", url: fresh }]);
  assert.deepEqual(JSON.parse(JSON.stringify(h.asked)), [{ url: fresh, init: { cache: "no-cache" } }]);
});

test("KEEP_LOADED: 하나가 실패해도 나머지를 두고, 오류 응답과 잘못된 값은 두지 않는다", async () => {
  const [gone, broken, fine] = ["a", "b", "c"].map((n) => `https://app.test/data/bible/${n}.json`);
  const h = loadKeepLoaded({ network: async (/** @type {string} */ url) => {
    if (url === broken) throw new TypeError("offline");
    return { ok: url !== gone };
  } });
  await h.keepLoaded([gone, broken, "http://[", fine]);
  assert.deepEqual(h.stored, [{ cache: "data", url: fine }]);
  await h.keepLoaded(undefined);
  assert.equal(h.stored.length, 1);
});

// ── 데이터 버전 파일 (ADR-063 §3) ─────────────────────────────────────────────
// /data/data-version.json은 dev와 운영 모두 매니페스트처럼 네트워크에서 먼저 받는다. 셸 캐시에서 먼저 내면 데이터만 낸
// 배포 뒤에도 다음 앱 릴리스까지 처음 받은 값이 남아, 버전 줄과 형식 확인(ADR-063 §5)이 옛 데이터를 본다.
test("데이터 버전 파일: 모든 호스트에서 캐시보다 네트워크를 먼저 본다", () => {
  assert.match(SW_SOURCE, /const DATA_VERSION_PATH = "\/data\/data-version\.json";/);
  const handler = SW_SOURCE.slice(SW_SOURCE.indexOf('self.addEventListener("fetch"'));
  const route = handler.indexOf("if (pathname === DATA_VERSION_PATH) {\n    handleManifest(event, pathname, DATA_CACHE);");
  assert.ok(route > 0, "the fetch handler must send data-version.json to handleManifest (network first, the DATA_CACHE copy offline: "
    + "an app update deletes the shell cache)");
  assert.ok(route < handler.indexOf("if (IS_DEV && targetCache === SHELL_CACHE)"), "before the dev-only branch: every host");
  assert.ok(route < handler.indexOf("const targetCache = cacheNameFor(pathname);"),
    "before the cache-first branch, which would otherwise serve the copy cached at first use until the next release");
});

test("매니페스트: 네트워크에서 받지 못해 사본으로 답하면 사본이라는 머리글을 붙인다 — manifest-sync.js가 비교하지 않는다", async () => {
  const start = SW_SOURCE.indexOf("const STORED_COPY_HEADER");
  const code = SW_SOURCE.slice(start, SW_SOURCE.indexOf("// ── BEGIN SHELL_DATA_REFRESH ──"));
  let reachable = true;
  const ctx = vm.createContext({ Headers, Response, MANIFEST_CACHE: "manifests",
    Request: class { constructor(req) { this.url = req.url; } },
    fetch: async () => { if (!reachable) throw new TypeError("offline"); return Response.json({ from: "server" }); },
    caches: { open: async () => ({ put: async () => {} }), match: async () => Response.json({ from: "copy" }) } });
  vm.runInContext(`${code}\nglobalThis.__handle = handleManifest;`, ctx);
  const ask = async (cacheName) => {
    /** @type {any} */
    let answer;
    ctx.__handle({ request: { url: "/data/x.json" }, respondWith: (r) => { answer = r; } }, "/data/x.json", cacheName);
    const res = await answer;
    return [res.headers.get("X-Stored-Copy"), (await res.json()).from];
  };
  assert.deepEqual(await ask(), [null, "server"]);
  reachable = false;
  assert.deepEqual(await ask(), ["1", "copy"]);
  assert.deepEqual(await ask("data"), [null, "copy"], "the size list and the version file are used as they are");
  const page = fs.readFileSync(path.resolve(__dirname, "../../js/manifest-sync.js"), "utf8");
  assert.match(page, /const STORED_COPY_HEADER = "X-Stored-Copy";/, "both files name the same header");
});

// GET_VERSION의 답(`versionReply`)에 새 판의 빌드 번호가 있어야 업데이트 알림이 네 자리 버전을 보이고 dev에서 그 빌드의
// pre-release를 연다(ADR-070 §4). 앱 커밋은 이 ADR 전의 페이지가 읽으므로 그대로 답한다(ADR-063 §1).
test("versionReply: GET_VERSION answers the installed version.json's version, app commit and build number", () => {
  const ctx = vm.createContext({});
  vm.runInContext(extractBlock("VERSION_REPLY", SW_SOURCE, "sw.js") + "\nglobalThis.__reply = versionReply;", ctx);
  const plain = (v) => JSON.parse(JSON.stringify(v));
  assert.deepEqual(plain(ctx.__reply({ version: "2.3.13", data_formats: [1], app_commit: "9874180", build: 2 })),
    { version: "2.3.13", app: "9874180", build: 2 });
  // A build made before ADR-070 has no build; one that is not a positive integer counts as missing.
  for (const build of [undefined, "2", 0, -1, 2.5, NaN, null]) {
    assert.deepEqual(plain(ctx.__reply({ version: "2.3.13", data_formats: [1], app_commit: "9874180", build })),
      { version: "2.3.13", app: "9874180", build: 0 }, String(build));
  }
  // The repo's version.json (local server) has no app_commit; a missing or unreadable file answers nothing.
  assert.deepEqual(plain(ctx.__reply({ version: "2.3.6", data_formats: [1] })), { version: "2.3.6", app: "", build: 0 });
  assert.deepEqual(plain(ctx.__reply(null)), { version: "", app: "", build: 0 });
  // The message handler sends this reply on both paths.
  assert.equal((SW_SOURCE.match(/port\.postMessage\(versionReply\(/g) || []).length, 2);
});

// ── 글꼴 스타일시트 (Google Fonts CSS) ───────────────────────────────────────
// 온라인이면 서비스 워커는 스타일시트에 답하지 않고 네트워크로 보내, 브라우저의 HTTP 캐시가 하루 동안 답한다(Google의
// max-age=86400). 오프라인이면 실패시켜 화면 전체가 시스템 글꼴이다. HTTP 캐시는 오프라인에서도 답하고, 사본의 규칙이
// 있으면 FONT_CACHE에 있는 글꼴 조각만 Noto로, 나머지는 시스템 글꼴로 그려 한 줄 안에서 글꼴이 섞인다(PR #767 리뷰,
// 사용자 결정 2026-12-02).
// 아래는 sw.js 전체를 vm으로 실행해 fetch 처리기에 요청을 보낸다.

/** Run sw.js in a vm on the given host; returns its fetch listener. */
function loadSwFetch(hostname, onLine = true) {
  const listeners = {};
  const ctx = {
    importScripts: (url) => { if (url === "/sw-version.js") ctx.APP_VERSION = "9.9.9"; },
    location: { hostname, origin: "https://" + hostname },
    navigator: { onLine },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    caches: { open: async () => ({ match: async () => undefined, put: async () => {} }), match: async () => undefined },
    fetch: async () => ({ ok: true, clone() { return this; } }),
    Request: class { constructor(req) { this.url = typeof req === "string" ? req : req.url; } },
    Response: { error: () => ({ type: "error" }) },
    URL, Set, Promise, console,
  };
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(SW_SOURCE, ctx, { filename: "sw.js" });
  return listeners.fetch;
}

/** Dispatch a GET to the fetch listener; what the worker answered with (respondWith), or null when it let it through. */
function swAnswer(listener, url) {
  let answer = null;
  listener({
    request: { method: "GET", url, mode: "no-cors", headers: { has: () => false } },
    respondWith: (r) => { answer = r; },
    waitUntil: () => {},
  });
  return answer;
}

const FONT_CSS_URL = "https://fonts.googleapis.com/css2?family=Noto+Serif+KR:wght@400..700&display=swap";

test("글꼴 스타일시트: 온라인이면 서비스 워커가 답하지 않고 네트워크(브라우저의 HTTP 캐시)로 보낸다", () => {
  for (const host of ["bible.anglican.kr", "dev.anglican.kr", "localhost"]) {
    const listener = loadSwFetch(host);
    assert.equal(swAnswer(listener, FONT_CSS_URL), null,
      `${host}: going through the worker skipped the HTTP cache (cache: reload) and refetched the stylesheet on every launch`);
    // The harness does reach the worker: the woff2 files are still kept in FONT_CACHE.
    assert.notEqual(swAnswer(listener, "https://fonts.gstatic.com/s/notoserifkr/v1/x.woff2"), null);
  }
});

test("릴리스 노트: GitHub API 요청은 서비스 워커가 답하지 않는다 — 셸 캐시에 넣지 않는다(ADR-075 §3)", () => {
  for (const host of ["bible.anglican.kr", "dev.anglican.kr", "localhost"]) {
    const listener = loadSwFetch(host);
    assert.equal(swAnswer(listener, "https://api.github.com/repos/anglican-kr/common-bible/releases/tags/2.3.19"), null,
      `${host}: the cache-first branch kept the first answer in the shell cache and showed it for every later version check`);
  }
});

test("글꼴 스타일시트: 오프라인이면 실패시켜 화면 전체가 시스템 글꼴이다", () => {
  for (const host of ["bible.anglican.kr", "localhost"]) {
    const answer = swAnswer(loadSwFetch(host, false), FONT_CSS_URL);
    assert.deepEqual(JSON.parse(JSON.stringify(answer)), { type: "error" },
      `${host}: the HTTP cache would answer offline within the day, and the stylesheet's rules then mix Noto slices with the system font`);
  }
});

test("글꼴 스타일시트: index.html에는 두지 않는다 — pre-fetch.js가 고른 글꼴의 것만 넣는다(ADR-101 §2)", () => {
  const links = [...INDEX_HTML.matchAll(/<link\b[^>]*href="https:\/\/fonts\.(googleapis|gstatic)\.com[^"]*"[^>]*>/g)].map((m) => m[0]);
  assert.deepEqual(links, [], "a static link fetches 본명조's stylesheet (and connects to Google) even when another font is chosen");
});

test("글꼴 파일: jsDelivr와 네이버의 woff2, woff는 FONT_CACHE에서 먼저 찾는다(ADR-101 §2)", () => {
  const listener = loadSwFetch("bible.anglican.kr");
  for (const url of [
    "https://cdn.jsdelivr.net/gh/sun-typeface/SUIT@v2.0.5/fonts/variable/woff2/SUIT-Variable.woff2",
    "https://hangeul.pstatic.net/hangeul_static/webfont/MaruBuri/MaruBuri-Regular.woff2",
    "https://hangeul.pstatic.net/hangeul_static/webfont/NanumBarunGothic/NanumBarunGothicWeb.woff",
  ]) assert.notEqual(swAnswer(listener, url), null, url);
});

// ── 바뀐 셸 파일만 받기 (ADR-021 §5) ─────────────────────────────────────────
// 설치는 빌드의 해시 목록(sw-version.js의 self.SHELL_REVISIONS)과 셸 캐시 항목의 머리글(X-Shell-Revision)을 견주어,
// 같은 항목은 옛 셸 캐시에서 옮기고 바뀐 파일만 받는다. 아래는 sw.js 전체를 vm으로 실행하고, 진짜 Response와
// Web Crypto 위에 만든 작은 Cache Storage와 서버로 install, activate, fetch 처리기를 돌린다.

const ORIGIN = "https://bible.anglican.kr";
const REVISION_HEADER = "x-shell-revision";

class FakeCache {
  constructor() { /** @type {Map<string, {status: number, headers: [string, string][], body: ArrayBuffer}>} */ this.entries = new Map(); }
  static key(req) { return new URL(typeof req === "string" ? req : req.url, ORIGIN).href; }
  async match(req) {
    const e = this.entries.get(FakeCache.key(req));
    return e ? new Response(e.body.slice(0), { status: e.status, headers: e.headers }) : undefined;
  }
  async put(req, res) {
    const body = await res.arrayBuffer();
    this.entries.set(FakeCache.key(req), { status: res.status, headers: [...res.headers], body });
  }
  async keys() { return [...this.entries.keys()].map((url) => ({ url })); }
  async delete(req) { return this.entries.delete(FakeCache.key(req)); }
  /** Test helpers: body text and revision label of a path. */
  text(p) { const e = this.entries.get(FakeCache.key(p)); return e && Buffer.from(e.body).toString(); }
  label(p) { const e = this.entries.get(FakeCache.key(p)); return e && new Headers(e.headers).get(REVISION_HEADER); }
}

class FakeCacheStorage {
  constructor() { /** @type {Map<string, FakeCache>} */ this.stores = new Map(); }
  async open(name) { if (!this.stores.has(name)) this.stores.set(name, new FakeCache()); return this.stores.get(name); }
  async keys() { return [...this.stores.keys()]; }
  async delete(name) { return this.stores.delete(name); }
  async has(name) { return this.stores.has(name); }
  async match(req) {
    for (const c of this.stores.values()) { const r = await c.match(req); if (r) return r; }
    return undefined;
  }
}

/** A Request that resolves a relative URL against the site, as in a worker. */
class SiteRequest extends Request {
  constructor(input, init) { super(typeof input === "string" ? new URL(input, ORIGIN) : input, init); }
}

/** Every SHELL_FILES path with a body for build `build`; `changed` paths get a body of their own. */
function buildFiles(build, changed = []) {
  const files = new Map();
  for (const p of SHELL_FILES) files.set(p, `body of ${p}`);
  for (const p of changed) files.set(p, `body of ${p} in ${build}`);
  files.set("/sw-version.js", `self.APP_VERSION = "${build}";`);
  files.set("/data/bible-manifest-v2.json", `{"entries":{"bible/gen-1.json":"${build}"}}`);
  files.set("/data/audio-manifest-v2.json", `{"entries":{"audio/gen-1.mp3":"${build}"}}`);
  // The 64-hex pair older apps read; this worker must not route it as a manifest.
  files.set("/data/bible-manifest.json", `{"entries":{"bible/gen-1.json":"long ${build}"}}`);
  files.set("/data/audio-manifest.json", `{"entries":{"audio/gen-1.mp3":"long ${build}"}}`);
  return files;
}

/** The map the deploy build writes for these files (scripts/shell_revisions.mjs). */
function revisionsFor(files) {
  const map = {};
  for (const p of SHELL_FILES.filter(inMap)) map[p] = revisionOf(Buffer.from(files.get(p)));
  return map;
}

/** The site: serves `files`, records each request as path + query; `fail` paths answer 500, `offline` throws. */
function makeServer(files, { fail = [], date = "Wed, 02 Dec 2026 12:00:00 GMT" } = {}) {
  const server = { files, requests: [], offline: false };
  server.fetch = async (input) => {
    const url = new URL(typeof input === "string" ? input : input.url, ORIGIN);
    server.requests.push(url.pathname + url.search);
    if (server.offline) throw new TypeError("Failed to fetch");
    if (fail.includes(url.pathname)) return new Response("error", { status: 500 });
    if (!server.files.has(url.pathname)) return new Response("not found", { status: 404 });
    const body = server.files.get(url.pathname);
    return new Response(body, { status: 200, headers: {
      "content-type": "text/plain", "content-encoding": "gzip", "content-length": "7", date,
    } });
  };
  return server;
}

/** Run sw.js for one build; install() and activate() resolve when their waitUntil does. */
function loadSw({ version, revisions = null, storage, server, hostname = "bible.anglican.kr", windows = [], onSkipWaiting = () => {} }) {
  const listeners = {};
  const ctx = {
    importScripts: (url) => {
      if (url !== "/sw-version.js") return;
      ctx.APP_VERSION = version;
      if (revisions) ctx.SHELL_REVISIONS = revisions;
    },
    location: { hostname },
    navigator: { onLine: true },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    caches: storage,
    fetch: (input, init) => server.fetch(input, init),
    Request: SiteRequest, Response, Headers, crypto: globalThis.crypto, URL, console,
    clients: { claim: async () => {}, matchAll: async () => windows },
    skipWaiting: async () => { onSkipWaiting(); },
    MessageChannel, setTimeout, clearTimeout,
  };
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(SW_SOURCE, ctx, { filename: "sw.js" });
  const run = (type) => {
    let done = Promise.resolve();
    listeners[type]({ waitUntil: (p) => { done = p; } });
    return done;
  };
  /** Dispatch a GET; resolves to the response the worker answered with. */
  const get = async (path) => {
    let answer = null;
    const waits = [];
    listeners.fetch({
      request: new Request(ORIGIN + path),
      respondWith: (r) => { answer = r; },
      waitUntil: (p) => { waits.push(p); },
    });
    const res = await answer;
    await Promise.all(waits);
    return res;
  };
  /** Post a message from `source`; resolves when its waitUntil does. */
  const message = (data, source = null) => {
    let done = Promise.resolve();
    listeners.message({ data, source, ports: [], waitUntil: (p) => { done = p; } });
    return done;
  };
  return { install: () => run("install"), activate: () => run("activate"), get, message };
}

/** Install build `build` into a storage; returns what the server was asked for. */
async function installBuild(storage, build, files, { map = true, fail = [] } = {}) {
  const server = makeServer(files, { fail });
  const sw = loadSw({ version: build, revisions: map ? revisionsFor(files) : null, storage, server });
  const stats = JSON.parse(JSON.stringify(await sw.install()));   // out of the vm's realm, for deepEqual
  return { server, stats, sw };
}

const fetchedPaths = (server) => server.requests.map((r) => r.split("?")[0]).sort();
const UNMAPPED = SHELL_FILES.filter((p) => !inMap(p)).sort();
// Fetched on every install, never copied: the server's document headers must reach devices on the next update.
const DOCUMENTS = ["/index.html", "/js/licenses.html", "/privacy.html"];
/** The listed files an install fetched, the always-fetched documents left out. */
const fetchedListed = (server) => fetchedPaths(server).filter((p) => inMap(p) && !DOCUMENTS.includes(p));

/** Wait for a store the worker does not await (runtime puts hash the body first); fails after about a second. */
async function eventually(check, what) {
  const deadline = Date.now() + 1000;
  while (!check()) {
    if (Date.now() > deadline) assert.fail(`timed out waiting for ${what}`);
    await new Promise((r) => setTimeout(r, 2));
  }
}

test("셸 설치: SW와 빌드 스크립트가 같은 해시를 쓴다(SHA-256 앞 16자리)", async () => {
  const storage = new FakeCacheStorage();
  const files = buildFiles("A");
  await installBuild(storage, "shell-test", files);
  const cache = storage.stores.get("shell-shell-test");
  for (const p of SHELL_FILES) {
    assert.equal(cache.label(p), revisionOf(Buffer.from(files.get(p))), `${p}: the stored label is the bytes' revision`);
  }
});

test("셸 설치: 처음 설치하면 모두 받는다. 목록의 파일은 ?v=<해시>, 나머지는 ?v=<APP_VERSION>", async () => {
  const storage = new FakeCacheStorage();
  const files = buildFiles("A");
  const map = revisionsFor(files);
  const { server, stats } = await installBuild(storage, "2.4.0-aaaaaaa", files);
  assert.deepEqual(stats, { fetched: SHELL_FILES.length, copied: 0, kept: 0 });
  const want = SHELL_FILES.map((p) => p + "?v=" + (map[p] || "2.4.0-aaaaaaa")).sort();
  assert.deepEqual([...server.requests].sort(), want);
  const cache = storage.stores.get("shell-2.4.0-aaaaaaa");
  for (const p of SHELL_FILES) assert.equal(cache.text(p), files.get(p), `${p} stored under the bare URL`);
  const stored = cache.entries.get(ORIGIN + "/js/app.js");
  const headers = new Headers(stored.headers);
  assert.equal(headers.get("content-encoding"), null, "the stored body is decoded; the header would misdescribe it");
  assert.equal(headers.get("content-length"), null);
  assert.equal(headers.get("content-type"), "text/plain", "other headers are kept");
});

test("셸 설치: 업데이트에서 바뀐 파일 3개는 받고 나머지는 옛 셸 캐시에서 옮긴다", async () => {
  const storage = new FakeCacheStorage();
  await installBuild(storage, "2.4.0-aaaaaaa", buildFiles("A"));
  const changed = ["/js/app.js", "/css/style.css", "/js/app/views.js"];
  const filesB = buildFiles("B", changed);
  const { server, stats } = await installBuild(storage, "2.4.0-bbbbbbb", filesB);
  assert.deepEqual(fetchedListed(server), [...changed].sort(), "exactly the changed app files go to the network");
  assert.deepEqual(fetchedPaths(server).filter((p) => !inMap(p)), UNMAPPED, "data files and sw-version.js are always fetched");
  assert.deepEqual(fetchedPaths(server).filter((p) => DOCUMENTS.includes(p)), DOCUMENTS, "so are the documents, unchanged");
  const fetchedCount = changed.length + UNMAPPED.length + DOCUMENTS.length;
  assert.deepEqual(stats, { fetched: fetchedCount, copied: SHELL_FILES.length - fetchedCount, kept: 0 });
  const cache = storage.stores.get("shell-2.4.0-bbbbbbb");
  for (const p of SHELL_FILES) assert.equal(cache.text(p), filesB.get(p), `${p}: the new shell cache holds build B`);
  assert.equal(storage.stores.get("shell-2.4.0-aaaaaaa").text("/js/app.js"), "body of /js/app.js", "the old cache is untouched");
});

test("셸 설치: 이동 요청이 내는 문서는 바뀌지 않아도 늘 받는다 — 서버가 바꾼 문서 머리글이 업데이트로 퍼진다", async () => {
  const storage = new FakeCacheStorage();
  const files = buildFiles("A");
  await installBuild(storage, "A", files);
  // The server now sends another header with the documents; the files themselves are unchanged.
  const server = makeServer(files);
  const plain = server.fetch;
  server.fetch = async (input, init) => {
    const res = await plain(input, init);
    const headers = new Headers(res.headers);
    headers.set("x-frame-options", "DENY");
    return new Response(await res.arrayBuffer(), { status: res.status, headers });
  };
  const sw = loadSw({ version: "B", revisions: revisionsFor(files), storage, server });
  await sw.install();
  assert.deepEqual(fetchedPaths(server).filter(inMap), DOCUMENTS, "of the listed files only the documents are fetched");
  const shellB = storage.stores.get("shell-B");
  for (const p of DOCUMENTS) assert.equal(new Headers(shellB.entries.get(ORIGIN + p).headers).get("x-frame-options"), "DENY", p);
  assert.equal(new Headers(shellB.entries.get(ORIGIN + "/js/app.js").headers).get("x-frame-options"), null, "copied files keep their headers");
});

test("셸 설치: 늘 받는 문서는 이동 요청이 내는 문서와 같다", () => {
  const block = SW_SOURCE.match(/const DOCUMENT_FILES = new Set\(\[([^\]]*)\]\);/);
  assert.ok(block, "DOCUMENT_FILES not found in sw.js");
  const listed = [...block[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]).sort();
  const nav = SW_SOURCE.slice(SW_SOURCE.indexOf('if (event.request.mode === "navigate") {'));
  const pages = [...nav.match(/const standalonePages = \[([^\]]*)\];/)[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  assert.deepEqual(listed, ["/index.html", ...pages].sort());
  assert.deepEqual(listed, DOCUMENTS);
});

test("셸 설치: 옛 항목의 해시가 다르거나 항목이 없으면 받는다", async () => {
  const storage = new FakeCacheStorage();
  const files = buildFiles("A");
  await installBuild(storage, "old", files);
  const old = storage.stores.get("shell-old");
  // A label that does not match (e.g. bytes from a server that moved on mid-install) and a missing entry.
  const e = old.entries.get(ORIGIN + "/js/app/helpers.js");
  e.headers = e.headers.map(([k, v]) => [k, k === REVISION_HEADER ? "0000000000000000" : v]);
  await old.delete("/js/app/routing.js");
  const { server } = await installBuild(storage, "new", files);
  assert.deepEqual(fetchedListed(server), ["/js/app/helpers.js", "/js/app/routing.js"]);
});

test("셸 설치: 머리글이 없는 옛 항목(이 방식 전의 캐시, 실행 중에 넣은 응답)은 옮기지 않는다", async () => {
  const storage = new FakeCacheStorage();
  const files = buildFiles("A");
  const old = await storage.open("shell-2.3.6-1234567");
  for (const p of SHELL_FILES) await old.put(p, new Response(files.get(p)));   // what the previous sw.js stored
  const { server, stats } = await installBuild(storage, "2.4.0-aaaaaaa", files);
  assert.equal(stats.copied, 0, "the first rollout downloads everything once");
  assert.deepEqual(fetchedPaths(server), [...SHELL_FILES].sort());
});

test("셸 설치: 실행 중에 셸 캐시에 넣는 응답도 그 바이트의 해시를 단다 — 덮어쓴 항목이 옛 해시로 옮겨지지 않는다", async () => {
  // Why a label on each entry and not an index of the install: on dev the old worker is network-first and stores
  // whatever the server has now into its own cache.
  const storage = new FakeCacheStorage();
  const filesA = buildFiles("A");
  await installBuild(storage, "A", filesA);
  // Build B changes app.js; the old worker, network-first on dev, stores B's bytes into its own cache…
  const filesB = buildFiles("B", ["/js/app.js"]);
  const devSw = loadSw({ version: "A", revisions: revisionsFor(filesA), storage, server: makeServer(filesB), hostname: "dev.anglican.kr" });
  const shellA = storage.stores.get("shell-A");
  // Mark style.css so its runtime put (same bytes) is seen to replace the installed entry.
  shellA.entries.get(ORIGIN + "/css/style.css").headers.push(["x-test", "installed"]);
  await devSw.get("/js/app.js");
  await devSw.get("/css/style.css");
  const wantB = revisionOf(Buffer.from(filesB.get("/js/app.js")));
  await eventually(() => shellA.label("/js/app.js") === wantB, "the runtime put of app.js");
  await eventually(() => !new Headers(shellA.entries.get(ORIGIN + "/css/style.css").headers).has("x-test"), "the runtime put of style.css");
  assert.equal(shellA.text("/js/app.js"), filesB.get("/js/app.js"), "labelled with what it now holds");
  // …and build C reverts it to A's bytes: the overwritten entry must not pass for A's revision. The unchanged
  // style.css, stored at runtime too, is still copied.
  const { server } = await installBuild(storage, "C", filesA);
  assert.deepEqual(fetchedListed(server), ["/js/app.js"]);
  assert.equal(storage.stores.get("shell-C").text("/js/app.js"), filesA.get("/js/app.js"));
});

test("셸 설치: 운영에서 캐시에 없던 셸 파일을 받아 넣을 때도 해시를 단다", async () => {
  const storage = new FakeCacheStorage();
  const files = buildFiles("A");
  const sw = loadSw({ version: "A", revisions: revisionsFor(files), storage, server: makeServer(files) });
  await sw.get("/js/app/views.js");
  const want = revisionOf(Buffer.from(files.get("/js/app/views.js")));
  await eventually(() => storage.stores.get("shell-A")?.label("/js/app/views.js") === want, "the cache-miss put of views.js");
});

test("셸 설치: 목록이 없는 빌드(로컬 서버, 옛 빌드)는 전처럼 모두 ?v=<APP_VERSION>으로 받는다", async () => {
  const storage = new FakeCacheStorage();
  const files = buildFiles("A");
  await installBuild(storage, "2.3.6", files);
  const { server, stats } = await installBuild(storage, "2.3.7", files, { map: false });
  assert.equal(stats.copied, 0);
  assert.deepEqual([...server.requests].sort(), SHELL_FILES.map((p) => p + "?v=2.3.7").sort());
});

test("셸 설치: 받기가 하나라도 실패하면 설치가 실패하고 아무것도 넣지 않는다", async () => {
  const storage = new FakeCacheStorage();
  await installBuild(storage, "A", buildFiles("A"));
  const before = [...storage.stores.get("shell-A").entries.keys()];
  const filesB = buildFiles("B", ["/js/app.js", "/css/style.css"]);
  await assert.rejects(installBuild(storage, "B", filesB, { fail: ["/css/style.css"] }), /Precache fetch failed: \/css\/style\.css\?v=/);
  assert.deepEqual([...storage.stores.get("shell-A").entries.keys()], before, "the old shell cache is intact");
  assert.equal(storage.stores.get("shell-A").text("/js/app.js"), "body of /js/app.js");
  assert.equal(storage.stores.get("shell-B")?.entries.size ?? 0, 0, "nothing copied or fetched was put");
});

test("셸 설치: 같은 캐시 이름으로 다시 설치하면 맞는 항목은 그대로 두고 다른 것만 받는다", async () => {
  // A rebuild with the same build id (only the build tools changed, ADR-052 §2) installs into the same cache name.
  const storage = new FakeCacheStorage();
  await installBuild(storage, "2.4.0-aaaaaaa", buildFiles("A"));
  const { server, stats } = await installBuild(storage, "2.4.0-aaaaaaa", buildFiles("A2", ["/js/app.js"]));
  assert.deepEqual(fetchedListed(server), ["/js/app.js"]);
  assert.equal(stats.kept, SHELL_FILES.length - 1 - UNMAPPED.length - DOCUMENTS.length);
  assert.equal(storage.stores.get("shell-2.4.0-aaaaaaa").text("/js/app.js"), "body of /js/app.js in A2");
});

// ── 매니페스트의 오프라인 사본 (ADR-021 §2) ──────────────────────────────────

test("매니페스트: 셸에 미리 받지 않는다", () => {
  for (const p of ["/data/bible-manifest-v2.json", "/data/audio-manifest-v2.json", "/data/bible-manifest.json", "/data/audio-manifest.json"]) {
    assert.ok(!SHELL_SET.has(p), `${p} is network-first; a precached copy was downloaded on every update and dropped with the shell cache`);
  }
});

test("매니페스트: 받은 것을 매니페스트 캐시에 두고, 오프라인이면 그 사본을 낸다. 앱 업데이트와 오프라인 저장 끄기 뒤에도 남는다", async () => {
  const storage = new FakeCacheStorage();
  const files = buildFiles("A");
  const { server, sw } = await installBuild(storage, "A", files);
  const online = await sw.get("/data/audio-manifest-v2.json");
  assert.equal(await online.text(), files.get("/data/audio-manifest-v2.json"));
  assert.ok(storage.stores.get("manifests").text("/data/audio-manifest-v2.json"), "stored in MANIFEST_CACHE");
  assert.equal(storage.stores.get("shell-A").text("/data/audio-manifest-v2.json"), undefined, "not in the shell cache");

  // An app update: build B installs and activates, which deletes the old shell cache.
  const B = await installBuild(storage, "B", buildFiles("B", ["/js/app.js"]));
  await B.sw.activate();
  assert.deepEqual([...storage.stores.keys()].sort(), ["manifests", "shell-B"]);
  // Turning off 「오프라인 저장」 deletes DATA_CACHE only (js/offline-save.js disable, offline-save.test.js).
  await storage.delete("data");

  B.server.offline = true;
  const offline = await B.sw.get("/data/audio-manifest-v2.json");
  assert.equal(offline.status, 200);
  assert.equal(await offline.text(), files.get("/data/audio-manifest-v2.json"));
  void server;
});

test("매니페스트: activate가 지우지 않는 캐시에 매니페스트 캐시가 있다", async () => {
  const storage = new FakeCacheStorage();
  for (const name of ["shell-old", "data", "audio", "fonts", "manifests", "data-3"]) await storage.open(name);
  const { sw } = await installBuild(storage, "new", buildFiles("A"));
  await sw.activate();
  assert.deepEqual([...storage.stores.keys()].sort(), ["audio", "data", "fonts", "manifests", "shell-new"]);
});

test("매니페스트: 16자리 매니페스트만 매니페스트로 받는다(ADR-021 §2 「해시의 길이」)", async () => {
  const storage = new FakeCacheStorage();
  const files = buildFiles("A");
  const { server, sw } = await installBuild(storage, "A", files);
  server.requests.length = 0;
  for (const p of ["/data/bible-manifest-v2.json", "/data/audio-manifest-v2.json"]) {
    assert.equal(await (await sw.get(p)).text(), files.get(p));
    assert.ok(storage.stores.get("manifests").text(p), `${p} stored in MANIFEST_CACHE`);
  }
  assert.deepEqual(server.requests, ["/data/bible-manifest-v2.json", "/data/audio-manifest-v2.json"], "network first, no query");
});

// ── 독서 여정 격자의 데이터(ADR-102 §8, 설계 reading-grid §8 「앱: 서비스 워커」) ─────────────────────────────
// 그림 목록(art.json)과 그림(art/<식별자>.json)은 앱이 받아 사용자 자료 DB에 두므로 서비스 워커가 답하지 않는다. 장마다 절 항목 수
// (bible-units.json)는 data-version.json처럼 네트워크를 먼저 쓰고 사본을 DATA_CACHE에 둔다.

test("격자의 그림: /data/art.json과 /data/art/ 아래는 서비스 워커가 답하지 않는다 — 셸 캐시에 넣지 않는다", () => {
  for (const host of ["bible.anglican.kr", "dev.anglican.kr", "localhost"]) {
    const listener = loadSwFetch(host);
    for (const p of ["/data/art.json", "/data/art/acfc50e8f88c2429.json", "/data/art/x.json"]) {
      assert.equal(swAnswer(listener, ORIGIN + p), null,
        `${host} ${p}: the cache-first branch kept the first answer in the shell cache until the next app update`);
    }
    // The harness does reach the worker: a neighbouring data path is still answered.
    assert.notEqual(swAnswer(listener, ORIGIN + "/data/books.json"), null);
    assert.notEqual(swAnswer(listener, ORIGIN + "/data/artist.json"), null, "only art.json and the art/ folder");
  }
  assert.ok(!SHELL_SET.has("/data/art.json") && !SHELL_SET.has("/data/bible-units.json"), "neither is precached");
});

test("격자의 절 항목 수: bible-units.json은 네트워크 먼저, 사본은 DATA_CACHE. 오프라인이면 사본을 내고, 앱 업데이트 뒤에도 남는다", async () => {
  const storage = new FakeCacheStorage();
  const files = buildFiles("A");
  files.set("/data/bible-units.json", '{"format":1,"units":{"gen":[31]}}');
  const { server, sw } = await installBuild(storage, "A", files);
  server.requests.length = 0;
  const online = await sw.get("/data/bible-units.json");
  assert.equal(await online.text(), files.get("/data/bible-units.json"));
  assert.deepEqual(server.requests, ["/data/bible-units.json"], "network first, no query");
  assert.ok(storage.stores.get("data").text("/data/bible-units.json"), "stored in DATA_CACHE");
  assert.equal(storage.stores.get("shell-A").text("/data/bible-units.json"), undefined, "not in the shell cache");

  // A data-only deploy changes the file: the next request sees it although the worker is the same.
  files.set("/data/bible-units.json", '{"format":1,"units":{"gen":[32]}}');
  assert.equal(await (await sw.get("/data/bible-units.json")).text(), files.get("/data/bible-units.json"));

  const B = await installBuild(storage, "B", buildFiles("B", ["/js/app.js"]));
  await B.sw.activate();
  B.server.offline = true;
  const offline = await B.sw.get("/data/bible-units.json");
  assert.equal(offline.status, 200);
  assert.equal(await offline.text(), '{"format":1,"units":{"gen":[32]}}');

  // Turning off 「오프라인 저장」 deletes DATA_CACHE and the copy with it; offline there is then nothing to show.
  await storage.delete("data");
  assert.equal((await B.sw.get("/data/bible-units.json")).status, 504);
});

test("매니페스트: activate가 매니페스트 캐시에 남은 64자리 매니페스트의 사본을 지우고 16자리 사본은 둔다", async () => {
  const storage = new FakeCacheStorage();
  const manifests = await storage.open("manifests");
  await manifests.put("/data/audio-manifest.json", new Response("long audio"));
  await manifests.put("/data/bible-manifest.json", new Response("long bible"));
  await manifests.put("/data/audio-manifest-v2.json", new Response("short audio"));
  const old = await storage.open("shell-2.3.5-1111111");
  await old.put("/data/audio-manifest.json", new Response("long audio in the old shell"));
  const { sw } = await installBuild(storage, "2.4.0-aaaaaaa", buildFiles("A"));
  await sw.activate();
  assert.equal(manifests.text("/data/audio-manifest.json"), undefined);
  assert.equal(manifests.text("/data/bible-manifest.json"), undefined);
  assert.equal(manifests.text("/data/audio-manifest-v2.json"), "short audio");
  assert.ok(!storage.stores.has("shell-2.3.5-1111111"), "the old shell cache (and its copy) is deleted as before");

  // No manifest cache yet (a build before it): activate does not create one.
  const fresh = new FakeCacheStorage();
  const B = await installBuild(fresh, "B", buildFiles("B"));
  await B.sw.activate();
  assert.ok(!fresh.stores.has("manifests"));
});

// ── 자동 업데이트: 모든 창이 가려져 있고 하던 일이 없을 때만 바꾼다 (ADR-067 §2) ──
// `// ── BEGIN/END IDLE_SWITCH ──` 블록을 vm으로 실행한다(표시는 지우지 않는다). 창은 가짜다. 답하는 창은 받은 포트로 답한다.

function loadIdleSwitch() {
  const ctx = vm.createContext({ MessageChannel, setTimeout, clearTimeout, URL, Promise });
  vm.runInContext(extractBlock("IDLE_SWITCH", SW_SOURCE, "sw.js") + "\nglobalThis.__sw = { askClientIdle, allWindowsIdle, idleAfterAsking };", ctx);
  return ctx.__sw;
}
const idleSwitch = loadIdleSwitch();

/**
 * A fake window client. `reply`: true / false answers `{ idle }`, "other" answers something else, "never" stays silent,
 * "throw" fails to post. Records the queries it got.
 */
function fakeWindow({ url = ORIGIN + "/john/3", visibilityState = "hidden", reply = true, id = Math.random().toString(36) } = {}) {
  const asked = [];
  return {
    id, url, visibilityState, asked,
    postMessage(msg, transfer) {
      asked.push(msg);
      if (reply === "throw") throw new Error("DataCloneError");
      const port = transfer && transfer[0];
      if (reply === "never") return;
      port.postMessage(reply === "other" ? { busy: true } : { idle: reply });
      port.close();
    },
  };
}

test("askClientIdle: { idle: true } 답만 바꿔도 된다이고, 다른 답, 답 없음, 보내기 실패는 아니다", async () => {
  const { askClientIdle } = idleSwitch;
  const yes = fakeWindow({ reply: true });
  assert.equal(await askClientIdle(yes, 200), true);
  assert.deepEqual(JSON.parse(JSON.stringify(yes.asked)), [{ type: "UPDATE_IDLE_QUERY" }]);
  assert.equal(await askClientIdle(fakeWindow({ reply: false }), 200), false);
  assert.equal(await askClientIdle(fakeWindow({ reply: "other" }), 200), false);
  const started = Date.now();
  assert.equal(await askClientIdle(fakeWindow({ reply: "never" }), 50), false);
  assert.ok(Date.now() - started >= 45, "waits for the timeout");
  assert.equal(await askClientIdle(fakeWindow({ reply: "throw" }), 200), false);
});

test("allWindowsIdle: 모든 창이 가려져 있고 모두 바꿔도 된다고 답하면 바꾼다. 창이 없어도 바꾼다", async () => {
  const { allWindowsIdle, askClientIdle } = idleSwitch;
  const ask = (c) => askClientIdle(c, 200);
  assert.equal(await allWindowsIdle([fakeWindow(), fakeWindow({ url: ORIGIN + "/settings" })], ask), true);
  assert.equal(await allWindowsIdle([], ask), true);
});

test("allWindowsIdle: 화면이 보이는 창이 하나라도 있으면 아무에게도 묻지 않고 바꾸지 않는다", async () => {
  const { allWindowsIdle } = idleSwitch;
  let asked = 0;
  const ask = async () => { asked++; return true; };
  assert.equal(await allWindowsIdle([fakeWindow(), fakeWindow({ visibilityState: "visible" })], ask), false);
  assert.equal(await allWindowsIdle([fakeWindow({ visibilityState: "prerender" })], ask), false);
  assert.equal(asked, 0);
});

test("allWindowsIdle: 가려진 창이 하던 일이 있다고 답하거나, 답하지 않거나, 물을 수 없으면 바꾸지 않는다", async () => {
  const { allWindowsIdle, askClientIdle } = idleSwitch;
  const ask = (c) => askClientIdle(c, 50);
  assert.equal(await allWindowsIdle([fakeWindow(), fakeWindow({ reply: false })], ask), false);
  assert.equal(await allWindowsIdle([fakeWindow(), fakeWindow({ reply: "never" })], ask), false);
  assert.equal(await allWindowsIdle([fakeWindow({ reply: "throw" })], ask), false);
  assert.equal(await allWindowsIdle([fakeWindow()], async () => { throw new Error("x"); }), false);
});

test("allWindowsIdle: /privacy.html 창은 앱을 실행하지 않으므로 묻지도 세지도 않는다", async () => {
  const { allWindowsIdle } = idleSwitch;
  let asked = 0;
  const ask = async () => { asked++; return true; };
  // 화면이 보여도 앱 창이 아니다
  assert.equal(await allWindowsIdle([fakeWindow({ url: ORIGIN + "/privacy.html", visibilityState: "visible", reply: "never" })], ask), true);
  assert.equal(await allWindowsIdle([fakeWindow({ url: ORIGIN + "/js/licenses.html", visibilityState: "visible", reply: "never" })], ask), true);
  assert.equal(asked, 0);
  assert.equal(await allWindowsIdle([fakeWindow({ url: ORIGIN + "/privacy.html?x=1", reply: "never" }), fakeWindow()], ask), true);
  assert.equal(asked, 1);
});

test("allWindowsIdle: 가까운 교회 찾기의 지도 문서(/js/map/map.html) 프레임도 앱 창이 아니다(ADR-111 §4)", async () => {
  const { allWindowsIdle } = idleSwitch;
  let asked = 0;
  const ask = async () => { asked++; return true; };
  // sandbox가 없는 프레임이면 지도 문서도 이 워커의 창이 된다. 답하지 않아도 업데이트를 막지 않는다.
  assert.equal(await allWindowsIdle([fakeWindow({ url: ORIGIN + "/js/map/map.html", reply: "never" }), fakeWindow()], ask), true);
  assert.equal(asked, 1);
});

test("가까운 교회 찾기의 지도 문서와 네이버의 호스트는 이동 요청의 갈래보다 앞에서 네트워크로만 보낸다", () => {
  const handler = SW_SOURCE.slice(SW_SOURCE.indexOf('self.addEventListener("fetch"'));
  const naver = handler.indexOf("if (NAVER_MAP_HOSTNAMES.includes(hostname)) return;");
  const doc = handler.indexOf("if (url.origin === self.location.origin && pathname.startsWith(MAP_DOCUMENT_DIR)) return;");
  const navigate = handler.indexOf('if (event.request.mode === "navigate") {');
  assert.ok(naver > 0 && doc > 0 && navigate > 0, "branches not found");
  assert.ok(naver < navigate && doc < navigate, "otherwise the map document's navigation is answered with /index.html");
  const hosts = SW_SOURCE.match(/const NAVER_MAP_HOSTNAMES = \[([^\]]*)\]/);
  assert.ok(hosts, "NAVER_MAP_HOSTNAMES not found");
  const listed = [...hosts[1].matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  // 지도 문서의 CSP가 허용한 바깥 호스트는 모두 이 목록에 있다(그 밖의 호스트는 CSP가 막는다).
  const mapHtml = fs.readFileSync(path.join(REPO_ROOT, "js/map/map.html"), "utf8");
  const cspHosts = [...mapHtml.matchAll(/https:\/\/([a-z0-9.-]+)/g)].map((m) => m[1]);
  assert.deepEqual(cspHosts.filter((h) => !listed.includes(h)), []);
  assert.ok(!SHELL_SET.has("/js/map/map.html") && !SHELL_FILES.some((p) => p.startsWith("/js/map/")), "미리 받지 않는다");
});

test("SKIP_WAITING_IF_IDLE: 모든 창이 바꿔도 될 때만 skipWaiting, 묻는 창 자신은 다시 묻지 않는다. SKIP_WAITING은 그대로 바로 바꾼다", async () => {
  const storage = new FakeCacheStorage();
  const server = makeServer(buildFiles("A"));
  const run = async (windows, source) => {
    let skipped = 0;
    const sw = loadSw({ version: "A", storage, server, windows, onSkipWaiting: () => { skipped++; } });
    await sw.message({ type: "SKIP_WAITING_IF_IDLE" }, source);
    return skipped;
  };
  const me = fakeWindow({ reply: "never", id: "me" });
  // 묻는 창(가려짐)만 있다: 다시 묻지 않고 바꾼다
  assert.equal(await run([me], { id: "me" }), 1);
  assert.equal(me.asked.length, 0);
  // 다른 가려진 창이 바꿔도 된다고 답한다
  const other = fakeWindow({ reply: true });
  assert.equal(await run([me, other], { id: "me" }), 1);
  assert.equal(other.asked.length, 1);
  // 다른 창이 보이거나, 하던 일이 있다
  assert.equal(await run([me, fakeWindow({ visibilityState: "visible" })], { id: "me" }), 0);
  assert.equal(await run([me, fakeWindow({ reply: false })], { id: "me" }), 0);
  // 묻는 창도 그사이 다시 보인다
  assert.equal(await run([fakeWindow({ id: "me", visibilityState: "visible" })], { id: "me" }), 0);
  // 출처를 모르면 모두에게 묻는다
  assert.equal(await run([fakeWindow({ reply: true })], null), 1);

  let skipped = 0;
  const sw = loadSw({ version: "A", storage, server, windows: [fakeWindow({ visibilityState: "visible" })], onSkipWaiting: () => { skipped++; } });
  await sw.message({ type: "SKIP_WAITING" });
  assert.equal(skipped, 1);
});

test("idleAfterAsking: 답을 기다리는 사이 다시 보인 창이 있으면 바꾸지 않는다", async () => {
  const { idleAfterAsking } = idleSwitch;
  const a = fakeWindow();
  const b = fakeWindow();
  // 모두 가려져 있고 모두 바꿔도 된다고 답했으며, 답이 온 뒤에도 가려져 있다
  assert.equal(await idleAfterAsking(() => Promise.resolve([a, b]), () => Promise.resolve(true)), true);
  // 물을 때는 가려져 있던 창이 답을 기다리는 사이 다시 보인다(사용자가 돌아왔다)
  let listed = 0;
  const lists = () => Promise.resolve(++listed === 1 ? [a, b] : [{ ...a, visibilityState: "visible" }, b]);
  assert.equal(await idleAfterAsking(lists, () => Promise.resolve(true)), false);
  assert.equal(listed, 2);
  // 바꾸면 안 된다는 답이 있으면 창을 다시 읽지 않는다
  listed = 0;
  const once = () => { listed += 1; return Promise.resolve([a, b]); };
  assert.equal(await idleAfterAsking(once, (c) => Promise.resolve(c !== b)), false);
  assert.equal(listed, 1);
  // 답을 기다리는 사이 새로 열린 창도 가려져 있어야 한다
  listed = 0;
  const grows = () => Promise.resolve(++listed === 1 ? [a] : [a, fakeWindow({ visibilityState: "visible" })]);
  assert.equal(await idleAfterAsking(grows, () => Promise.resolve(true)), false);
});

// ── 전례독서 알림(ADR-109, 설계 prayer-reminders.md §9.1) ─────────────────────
// 선언형 웹 푸시를 지원하지 않는 브라우저에서만 호출된다. 아이폰은 알림을 띄우지 않은 푸시가 세 번이면 구독을 지우므로, 메시지를
// 읽지 못해도 알림은 띄운다.

function loadPushBlock() {
  const ctx = vm.createContext({ URL, Promise });
  vm.runInContext(extractBlock("IDLE_SWITCH", SW_SOURCE, "sw.js") + extractBlock("PUSH", SW_SOURCE, "sw.js")
    + "\nglobalThis.__push = { pushNotice, sitePath, openPath };", ctx);
  return ctx.__push;
}
const pushText = (over = {}) => JSON.stringify({ web_push: 8030, notification: {
  title: "오전 6:30", body: "아침기도", navigate: ORIGIN + "/lectionary?office=morning", lang: "ko", tag: "morning", ...over } });
const asPlain = (v) => JSON.parse(JSON.stringify(v));

test("pushNotice: 서버가 보낸 선언형 메시지를 그대로 알림으로 바꾼다", () => {
  const { pushNotice } = loadPushBlock();
  assert.deepEqual(asPlain(pushNotice(pushText(), ORIGIN)), {
    title: "오전 6:30",
    options: { body: "아침기도", lang: "ko", tag: "morning", icon: "/assets/icons/icon-192.png", badge: "/assets/icons/badge-96.png",
      data: { path: "/lectionary?office=morning" } },
  });
});

test("pushNotice: 메시지가 없거나 읽지 못해도 알림은 띄운다", () => {
  const { pushNotice } = loadPushBlock();
  for (const text of ["", "x", "null", "5", "[]", "{}", '{"notification":null}', '{"notification":{"title":""}}', '{"notification":{"title":5}}', undefined]) {
    const n = asPlain(pushNotice(text, ORIGIN));
    assert.deepEqual([n.title, n.options.body, n.options.data.path], ["Via Media", "전례독서 알림이 있습니다.", "/"], String(text));
  }
  // 제목만 온전하면 나머지의 잘못된 값은 빈 글로 둔다
  const n = asPlain(pushNotice(pushText({ body: 5, tag: {}, lang: null, navigate: 7 }), ORIGIN));
  assert.deepEqual([n.title, n.options.body, n.options.tag, n.options.lang, n.options.data.path], ["오전 6:30", "", "", "ko", "/"]);
});

test("sitePath: 이 사이트의 주소만 경로로 바꾸고 나머지는 첫 화면이다", () => {
  const { sitePath } = loadPushBlock();
  assert.equal(sitePath(ORIGIN + "/settings/reminders", ORIGIN), "/settings/reminders");
  assert.equal(sitePath("/lectionary?office=evening", ORIGIN), "/lectionary?office=evening");
  for (const url of ["https://example.com/a", "http://" + new URL(ORIGIN).host + "/a", "javascript:alert(1)", "//example.com/a", ORIGIN + "//example.com/a", ORIGIN + "/\\example.com/a", "blob:" + ORIGIN + "/a",
    "https://[", "", null, undefined, 5, {}]) {
    assert.equal(sitePath(url, ORIGIN), "/", String(url));
  }
});

/** 가짜 창. 받은 메시지와 앞으로 가져온 횟수를 적는다. */
function noticeWindow({ path = "/john/3", focused = false, visibilityState = "hidden", canFocus = true } = {}) {
  const w = { url: ORIGIN + path, focused, visibilityState, got: [], raised: 0,
    postMessage(m) { w.got.push(asPlain(m)); },
    async focus() { if (!canFocus) throw new Error("InvalidAccessError"); w.raised++; return w; } };
  return w;
}
async function clickNotice(windows, path = "/lectionary?office=morning") {
  const opened = [];
  await loadPushBlock().openPath(path, { matchAll: async () => windows, openWindow: async (p) => { opened.push(p); return null; } });
  return opened;
}

test("openPath: 열린 창이 있으면 그 창에 주소를 보내고 앞으로 가져온다", async () => {
  const w = noticeWindow();
  assert.deepEqual(await clickNotice([w]), []);
  assert.deepEqual([w.got, w.raised], [[{ type: "OPEN_PATH", path: "/lectionary?office=morning" }], 1]);
});

test("openPath: 보던 창, 보이는 창, 나머지의 차례로 고른다", async () => {
  const hidden = noticeWindow(), visible = noticeWindow({ visibilityState: "visible" }), focused = noticeWindow({ focused: true, visibilityState: "visible" });
  await clickNotice([hidden, visible, focused]);
  assert.deepEqual([hidden.raised, visible.raised, focused.raised], [0, 0, 1]);
  await clickNotice([hidden, visible]);
  assert.deepEqual([hidden.raised, visible.raised], [0, 1]);
});

test("openPath: 앱을 실행하지 않는 창만 있거나 창이 없으면 새로 연다", async () => {
  assert.deepEqual(await clickNotice([]), ["/lectionary?office=morning"]);
  const policy = noticeWindow({ path: "/privacy.html", visibilityState: "visible" });
  assert.deepEqual(await clickNotice([policy]), ["/lectionary?office=morning"]);
  assert.deepEqual(policy.got, []);
  // 주소창에 API의 주소를 넣어 연 탭. 서비스 워커가 답하지 않아 서버의 JSON이 보인다
  const api = noticeWindow({ path: "/api/push/health", visibilityState: "visible" });
  assert.deepEqual(await clickNotice([api]), ["/lectionary?office=morning"]);
  assert.deepEqual(api.got, []);
});

test("openPath: 창을 앞으로 가져오지 못하면 새로 연다", async () => {
  assert.deepEqual(await clickNotice([noticeWindow({ canFocus: false })]), ["/lectionary?office=morning"]);
});

/** sw.js 전체를 실행하고 push와 notificationclick 처리기를 호출한다. */
function loadSwPush() {
  const listeners = {}, shown = [], opened = [];
  const ctx = {
    importScripts: (url) => { if (url === "/sw-version.js") ctx.APP_VERSION = "9.9.9"; },
    location: { hostname: new URL(ORIGIN).hostname, origin: ORIGIN },
    navigator: { onLine: true },
    addEventListener: (type, fn) => { listeners[type] = fn; },
    registration: { showNotification: async (title, options) => { shown.push(asPlain({ title, options })); } },
    clients: { matchAll: async () => [], openWindow: async (p) => { opened.push(p); } },
    caches: {}, Request: class {}, Response: {}, URL, Set, Promise, console,
  };
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(SW_SOURCE, ctx, { filename: "sw.js" });
  const fire = async (type, event) => { const waits = []; listeners[type]({ ...event, waitUntil: (p) => waits.push(p) }); assert.equal(waits.length, 1); await waits[0]; };
  return { fire, shown, opened };
}

test("push 처리기: 온 메시지마다 알림을 하나 띄운다", async () => {
  const sw = loadSwPush();
  await sw.fire("push", { data: { text: () => pushText() } });
  await sw.fire("push", { data: null });
  await sw.fire("push", { data: { text: () => { throw new Error("unreadable"); } } });
  assert.deepEqual(sw.shown.map((n) => n.title), ["오전 6:30", "Via Media", "Via Media"]);
});

test("notificationclick 처리기: 알림을 닫고 적어 둔 주소를 연다. 적힌 것이 없으면 첫 화면이다", async () => {
  const sw = loadSwPush();
  let closed = 0;
  const close = () => { closed++; };
  await sw.fire("notificationclick", { notification: { data: { path: "/lectionary?office=morning" }, close } });
  await sw.fire("notificationclick", { notification: { data: null, close } });
  await sw.fire("notificationclick", { notification: { data: { path: "https://example.com/" }, close } });
  assert.deepEqual([sw.opened, closed], [["/lectionary?office=morning", "/", "/"], 3]);
});

test("알림의 API(/api/)는 서비스 워커가 답하지 않는다 — 셸 캐시에 넣지 않는다", () => {
  const listener = loadSwFetch(new URL(ORIGIN).hostname);
  for (const path of ["/api/push/key", "/api/push/health"]) assert.equal(swAnswer(listener, ORIGIN + path), null, path);
});
