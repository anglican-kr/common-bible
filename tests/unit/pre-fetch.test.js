// Unit tests for js/pre-fetch.js, a classic script run in a vm with stubbed browser globals.
// The launch screen's cross moves up by half the status bar in the iOS home screen app, so it lines up with the
// startup image that covers the whole screen (ADR-007 §8).
"use strict";

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const SOURCE = fs.readFileSync(path.join(__dirname, "..", "..", "js", "pre-fetch.js"), "utf8");

/**
 * Run pre-fetch.js against a stubbed page and return what it left behind.
 * @param {{ storage?: Record<string, string>, osDark?: boolean, today?: string, standalone?: boolean, innerWidth?: number, innerHeight?: number, screenWidth?: number, screenHeight?: number, serviceWorker?: () => unknown, onLine?: boolean, performance?: { setResourceTimingBufferSize: (size: number) => void }, measure?: (font: string, text: string) => number }} page
 *   `serviceWorker` is the getter of `navigator.serviceWorker`; left out, the page has none. `measure` is a canvas's
 *   `measureText` width; left out, the page has no canvas.
 */
function run(page) {
  /** @type {Record<string, string>} */
  const props = {};
  /** @type {string[]} */
  const fetched = [];
  /** @type {(RequestInit | undefined)[]} */
  const inits = [];
  /** @type {Record<string, string>} */
  const attrs = {};
  /** The canvas fonts measured with. @type {string[]} */
  const fonts = [];
  // index.html's two tags, light then dark
  /** The links put in <head>, as plain records. @type {Record<string, string>[]} */
  const head = [];
  const metas = ["#faf8f5", "#232229"].map((content) => ({ content, getAttribute: () => content, setAttribute(/** @type {string} */ _k, /** @type {string} */ v) { this.content = v; } }));
  const RealDate = Date;
  class FixedDate extends RealDate { constructor() { super(`${page.today ?? "2026-12-22"}T09:00:00`); } }
  const ctx = {
    Date: FixedDate,
    navigator: { ...(page.standalone === undefined ? {} : { standalone: page.standalone }), ...(page.onLine === undefined ? {} : { onLine: page.onLine }) },
    document: {
      documentElement: {
        style: { setProperty: (k, v) => { props[k] = v; } },
        setAttribute: (k, v) => { attrs[k] = v; },
        removeAttribute: (k) => { delete attrs[k]; },
      },
      querySelectorAll: (/** @type {string} */ sel) => (sel === 'meta[name="theme-color"]' ? metas : []),
      // `link[data-font-sheet="…"]` and `link[data-font-preconnect]` over the links put in <head>
      querySelector: (/** @type {string} */ sel) => {
        const m = sel.match(/^link\[([a-z-]+)(?:="([^"]*)")?\]$/);
        return (m && head.find((l) => m[1] in l && (m[2] === undefined || l[m[1]] === m[2]))) || null;
      },
      createElement: (/** @type {string} */ tag) => {
        if (tag === "canvas") {
          const measure = page.measure;
          return { getContext: () => (measure ? { font: "", measureText(/** @type {string} */ t) { fonts.push(this.font); return { width: measure(this.font, t) }; } } : null) };
        }
        /** @type {Record<string, string>} */
        const link = {};
        return Object.assign(link, { setAttribute: (/** @type {string} */ k, /** @type {string} */ v) => { link[k] = v; }, addEventListener: () => {} });
      },
      head: { appendChild: (/** @type {Record<string, string>} */ l) => { head.push(l); } },
    },
    fetch: (/** @type {string} */ url, /** @type {RequestInit | undefined} */ init) => {
      fetched.push(url);
      inits.push(init);
      return new Promise(() => {});
    },
  };
  if (page.serviceWorker) Object.defineProperty(ctx.navigator, "serviceWorker", { get: page.serviceWorker, enumerable: true });
  ctx.window = { innerWidth: page.innerWidth ?? 402, innerHeight: page.innerHeight ?? 812, screen: { width: page.screenWidth ?? 402, height: page.screenHeight ?? 874 } };
  if (page.storage) {
    const stored = page.storage;
    ctx.localStorage = { getItem: (/** @type {string} */ k) => stored[k] ?? null };
  }
  Object.assign(ctx.window, { matchMedia: () => ({ matches: page.osDark === true }) });
  Object.assign(ctx.window, { navigator: ctx.navigator, document: ctx.document, fetch: ctx.fetch, performance: page.performance });
  vm.createContext(ctx);
  vm.runInContext(SOURCE, ctx, { filename: "pre-fetch.js" });
  const links = head.map(({ setAttribute: _s, addEventListener: _a, ...l }) => l);
  return { props, attrs, links, fonts, theme: metas.map((m) => m.content), fetched, inits, launchShift: ctx.launchShift, booksPromise: ctx.window.booksPromise, window: ctx.window };
}

test("pre-fetch: books.json을 곧바로 받기 시작한다", () => {
  const { fetched, booksPromise } = run({});
  assert.deepStrictEqual(fetched, ["/data/books.json"]);
  assert.strictEqual(typeof booksPromise?.then, "function");
});

// known-issues §13.5: index.html의 미리 받기(`<link rel="preload" as="fetch">`)와 이 fetch가 같은 요청이어야 브라우저가 한 번만
// 받는다. WebKit은 no-cors끼리만, Chromium은 요청 방식과 자격 증명(credentials)이 모두 같을 때 미리 받은 것을 쓴다
// (Playwright WebKit과 Chromium에서 잼, 2026-12-02). crossorigin이 없는 링크는 no-cors이고 자격 증명은 include다.
test("pre-fetch: books.json 요청이 index.html의 미리 받기와 같은 방식이다", () => {
  const { inits } = run({});
  assert.deepStrictEqual(JSON.parse(JSON.stringify(inits[0] ?? {})), { mode: "no-cors", credentials: "include" });
  const html = fs.readFileSync(path.join(__dirname, "..", "..", "index.html"), "utf8");
  const links = html.match(/<link\b[^>]*href="\/data\/books\.json"[^>]*>/g) ?? [];
  assert.strictEqual(links.length, 1, "expected one books.json link");
  assert.match(links[0], /rel="preload"/);
  assert.match(links[0], /as="fetch"/);
  assert.doesNotMatch(links[0], /crossorigin/, "a crossorigin preload is cors; the no-cors fetch would not reuse it");
});

test("launchShift: 홈 화면 앱의 세로 화면은 상태 표시줄의 절반만큼 올린다", () => {
  const { launchShift } = run({});
  // 402×874 화면에서 상태 표시줄 62px 아래부터 그린다
  assert.strictEqual(launchShift(true, 402, 812, 402, 874), 31);
  assert.strictEqual(launchShift(true, 390, 797, 390, 844), 23.5);
});

test("launchShift: 상태 표시줄 밑까지 그리거나, 브라우저이거나, 가로 화면이면 올리지 않는다", () => {
  const { launchShift } = run({});
  assert.strictEqual(launchShift(true, 402, 874, 402, 874), 0);
  assert.strictEqual(launchShift(false, 402, 700, 402, 874), 0);
  assert.strictEqual(launchShift(true, 874, 402, 402, 874), 0);
  // 상태 표시줄로 볼 수 없는 차이(화면 크기를 아직 정하는 중)
  assert.strictEqual(launchShift(true, 402, 600, 402, 874), 0);
  // 아이패드에서 다른 앱과 나눠 쓰는 창은 시작 이미지가 없다
  assert.strictEqual(launchShift(true, 507, 1170, 834, 1194), 0);
});

test("pre-fetch: 홈 화면 앱이면 --launch-shift를 적고, 아니면 적지 않는다", () => {
  assert.deepStrictEqual({ ...run({ standalone: true }).props }, { "--launch-shift": "31px" });
  assert.deepStrictEqual({ ...run({ standalone: false, innerHeight: 700 }).props }, {});
  assert.deepStrictEqual({ ...run({ innerHeight: 700 }).props }, {});
});

// ADR-067 §4: app.js는 모듈을 실행할 때 서비스 워커가 바뀌는 것을 듣는다. 그 전에 다른 탭이 새 버전으로 바꾸면 놓치므로, 페이지의 첫 스크립트가 적어
// 두고 app.js가 보고 바로 다시 불러온다(`reloadOnControllerChange`).
test("pre-fetch: app.js가 실행되기 전에 서비스 워커가 바뀌면 적어 둔다", () => {
  /** @type {Record<string, { fn: () => void, opts: unknown }>} */
  const listeners = {};
  const container = { addEventListener: (/** @type {string} */ type, /** @type {() => void} */ fn, /** @type {unknown} */ opts) => { listeners[type] = { fn, opts }; } };
  const { window } = run({ serviceWorker: () => container });
  assert.strictEqual(window.swSwitchedBeforeApp, undefined);
  listeners.controllerchange.fn();
  assert.strictEqual(window.swSwitchedBeforeApp, true);
});

// ADR-067 §4: 첫 방문의 화면은 자기 빌드를 곧바로 읽어 둔다. 첫 라우트 뒤에 읽으면 그사이 배포된 새 빌드를 자기 빌드로 알게 된다.
test("pre-fetch: 서비스 워커가 맡지 않은 페이지만 version.json을 읽어 둔다", () => {
  const container = { addEventListener: () => {} };
  const first = run({ serviceWorker: () => ({ ...container, controller: null }) });
  assert.deepStrictEqual(first.fetched, ["/data/books.json", "/version.json"]);
  assert.strictEqual(typeof first.window.pageBuildPromise?.then, "function");
  const later = run({ serviceWorker: () => ({ ...container, controller: {} }) });
  assert.deepStrictEqual(later.fetched, ["/data/books.json"]);
  assert.strictEqual(later.window.pageBuildPromise, undefined);
});

// 첫 방문의 화면은 서비스 워커가 맡기 전에 받은 파일을 브라우저의 요청 기록에서 읽는다. 기록은 기본 250개에서 멈춘다.
test("pre-fetch: 서비스 워커가 맡지 않은 페이지만 요청 기록의 한도를 늘린다", () => {
  const sizeFor = (/** @type {unknown} */ controller) => {
    /** @type {number[]} */
    const sizes = [];
    run({ serviceWorker: () => ({ addEventListener: () => {}, controller }), performance: { setResourceTimingBufferSize: (n) => { sizes.push(n); } } });
    return sizes;
  };
  assert.deepStrictEqual(sizeFor(null), [3000]);
  assert.deepStrictEqual(sizeFor({}), []);
});

test("pre-fetch: 서비스 워커를 읽으면 예외가 나는 문서에서도 나머지를 마친다", () => {
  const { window, props } = run({ standalone: true, serviceWorker: () => { throw new Error("SecurityError"); } });
  assert.strictEqual(window.swSwitchedBeforeApp, undefined);
  assert.deepStrictEqual({ ...props }, { "--launch-shift": "31px" });
});

// ── 시작 화면의 색(ADR-088 §8) ──

const PALETTE = JSON.stringify({
  starts: [["2026-11-29", "advent"], ["2026-12-25", "christmas"], ["2027-01-10", "ordinary"], ["2028-01-01", null]],
  top: { advent: ["#d8d6f2", "#32305a"], christmas: ["#f5e5bb", "#32324c"], ordinary: ["#dde5d2", "#273930"] },
});
/** @param {Parameters<typeof run>[0]} page */
const launch = (page) => { const { props, attrs, theme } = run(page); return [attrs["data-theme"], props["--launch-bg"] ?? null, ...theme]; };

test("시작 화면: 저장한 목록에서 오늘의 절기 색을 테마에 맞게 넣고, 두 theme-color도 그 색이다", () => {
  const storage = { "bible-launch-palette": PALETTE };
  assert.deepStrictEqual(launch({ storage }), ["light", "#d8d6f2", "#d8d6f2", "#d8d6f2"]);
  assert.deepStrictEqual(launch({ storage, osDark: true }), ["dark", "#32305a", "#32305a", "#32305a"]);
  // 고른 테마가 OS와 다르면 고른 테마다
  assert.deepStrictEqual(launch({ storage: { ...storage, "bible-theme": "light" }, osDark: true }), ["light", "#d8d6f2", "#d8d6f2", "#d8d6f2"]);
  assert.deepStrictEqual(launch({ storage: { ...storage, "bible-theme": "dark" } }), ["dark", "#32305a", "#32305a", "#32305a"]);
});

test("시작 화면: 지난번에 연 뒤 절기가 바뀌었으면 새 절기의 색이다", () => {
  const storage = { "bible-launch-palette": PALETTE };
  assert.strictEqual(launch({ storage, today: "2026-12-24" })[1], "#d8d6f2");
  assert.strictEqual(launch({ storage, today: "2026-12-25" })[1], "#f5e5bb");
  assert.strictEqual(launch({ storage, today: "2027-01-10" })[1], "#dde5d2");
});

test("시작 화면: 저장한 색이 없거나, 목록이 끝났거나, 값이 깨졌으면 종이 색이다", () => {
  const paper = ["light", null, "#faf8f5", "#faf8f5"];
  assert.deepStrictEqual(launch({ storage: {} }), paper);
  assert.deepStrictEqual(launch({ storage: {}, osDark: true }), ["dark", null, "#232229", "#232229"]);
  assert.deepStrictEqual(launch({ storage: { "bible-launch-palette": PALETTE }, today: "2028-01-01" }), paper);
  assert.deepStrictEqual(launch({ storage: { "bible-launch-palette": PALETTE }, today: "2026-01-01" }), paper);
  assert.strictEqual(launch({ storage: { "bible-launch-palette": '{"starts":[["2026-11-29","advent"]],"top":{"advent":["red","x"]}}' } })[1], null);
  // 값이 깨졌어도 theme-color는 고른 테마의 종이 색이다. 시작 화면과 상태 표시줄의 색이 갈리지 않는다
  for (const broken of ["{", "null", "[]", '{"starts":1}']) {
    assert.deepStrictEqual(launch({ storage: { "bible-launch-palette": broken, "bible-theme": "dark" } }), ["dark", null, "#232229", "#232229"], broken);
  }
});

test("시작 화면: 저장소를 읽을 수 없어도 나머지를 마친다", () => {
  const { props, fetched } = run({ standalone: true });
  assert.deepStrictEqual(fetched, ["/data/books.json"]);
  assert.deepStrictEqual({ ...props }, { "--launch-shift": "31px" });
});

// ── 글꼴(ADR-101) ──
// 첫 그리기 전에 고른 글꼴을 <html>에 적고, Google Fonts의 글꼴이면 그 스타일시트만 넣는다. 고르지 않은 글꼴은 받지 않는다.

const sheetsOf = (/** @type {Record<string, string>[]} */ links) => links.filter((l) => l.rel === "stylesheet").map((l) => l.href);

test("글꼴: 처음 값은 화면 글꼴이 시스템 글꼴, 본문 글꼴이 본명조이고 본명조의 스타일시트만 받는다", () => {
  const { attrs, links } = run({ storage: {} });
  assert.strictEqual(attrs["data-ui-font"], "system");
  assert.strictEqual(attrs["data-body-font"], "noto-serif");
  assert.deepStrictEqual(sheetsOf(links), ["https://fonts.googleapis.com/css2?family=Noto+Serif+KR:wght@400..700&display=swap"]);
  // 「시스템 글꼴」은 기기의 글꼴만 쓴다(사용자 결정 2026-12-23): Noto Sans KR을 받지 않는다
  assert.ok(!sheetsOf(links).some((h) => h.includes("Noto+Sans")));
  assert.deepStrictEqual(links.filter((l) => l.rel === "preconnect").map((l) => l.href), ["https://fonts.googleapis.com", "https://fonts.gstatic.com"]);
});

test("글꼴: 파일째 받는 글꼴만 골랐으면 Google에 연결하지 않는다", () => {
  const { attrs, links } = run({ storage: { "bible-ui-font": "pretendard", "bible-body-font": "maruburi" } });
  assert.strictEqual(attrs["data-ui-font"], "pretendard");
  assert.strictEqual(attrs["data-body-font"], "maruburi");
  assert.deepStrictEqual(links, []);
});

test("글꼴: 두 역할이 Google의 다른 글꼴이면 스타일시트 둘과 연결 한 벌이다", () => {
  const { links } = run({ storage: { "bible-ui-font": "noto-sans", "bible-body-font": "gowun-batang" } });
  assert.deepStrictEqual(sheetsOf(links), [
    "https://fonts.googleapis.com/css2?family=Noto+Sans+KR:wght@400..700&display=swap",
    "https://fonts.googleapis.com/css2?family=Gowun+Batang:wght@400;700&display=swap",
  ]);
  assert.strictEqual(links.filter((l) => l.rel === "preconnect").length, 2);
});

test("글꼴: 목록에 없는 값과 그 역할에 없는 글꼴은 처음 값이다", () => {
  // 명조는 화면 글꼴이 아니다
  const { attrs } = run({ storage: { "bible-ui-font": "maruburi", "bible-body-font": "comic-sans" } });
  assert.strictEqual(attrs["data-ui-font"], "system");
  assert.strictEqual(attrs["data-body-font"], "noto-serif");
});

test("글꼴: 오프라인으로 시작하면 받는 글꼴은 대체 목록으로 그린다(파일 글꼴은 앱이 받아 둔 파일을 확인한 뒤 바꾼다)", () => {
  const offline = run({ onLine: false, storage: {} });
  // 꺼진 글꼴은 이름이 규칙에 없어 스타일시트를 넣지 않는다(서비스 워커가 실패시키고, 런치 스크린이 그것을 기다렸다)
  assert.deepStrictEqual(offline.links, []);
  const sliced = offline.attrs;
  assert.ok("data-body-font-off" in sliced, "a sliced font mixes the kept slices with the system font offline (ADR-001)");
  assert.ok(!("data-ui-font-off" in sliced), "the system font is the device's");
  const file = run({ onLine: false, storage: { "bible-body-font": "suit", "bible-ui-font": "suit" } }).attrs;
  assert.ok("data-body-font-off" in file && "data-ui-font-off" in file);
  const online = run({ storage: { "bible-body-font": "suit" } }).attrs;
  assert.ok(!("data-body-font-off" in online));
});

test("글꼴 목록: 본문 12가지와 화면 7가지가 사용자가 정한 차례다(2026-12-23)", () => {
  const { window: w } = run({});
  const list = JSON.parse(JSON.stringify(w.fontCatalog.list));
  assert.deepStrictEqual(list.map((f) => f.name), [
    "시스템 글꼴", "본명조", "고운바탕", "KoPub 바탕 2.0", "마루 부리", "나눔명조",
    "본고딕", "Pretendard", "나눔바른고딕", "나눔스퀘어 네오", "KoPub 돋움 2.0", "스위트",
  ]);
  assert.deepStrictEqual(list.filter((f) => f.ui).map((f) => f.name), [
    "시스템 글꼴", "본고딕", "Pretendard", "나눔바른고딕", "나눔스퀘어 네오", "KoPub 돋움 2.0", "스위트",
  ]);
  // 조각으로 받는 것은 Google Fonts의 넷이다. 고른 글꼴은 고르는 곳에서 오프라인 안내를 보인다
  assert.deepStrictEqual(list.filter((f) => f.kind === "sliced").map((f) => f.id), ["noto-serif", "gowun-batang", "nanum-myeongjo", "noto-sans"]);
});

test("글꼴 목록과 css/style.css가 맞다: 글꼴마다 규칙이 있고, 파일 글꼴은 @font-face, 조각 글꼴은 없다", () => {
  const css = fs.readFileSync(path.join(__dirname, "..", "..", "css", "style.css"), "utf8");
  const { window: w } = run({});
  const faces = new Set([...css.matchAll(/@font-face\s*\{[^}]*font-family:\s*"([^"]+)"/g)].map((m) => m[1]));
  for (const f of w.fontCatalog.list) {
    if (f.id !== "noto-serif" && f.id !== "system") assert.match(css, new RegExp(`\\[data-body-font="${f.id}"\\]`), f.id);
    if (f.ui && f.id !== "system") assert.match(css, new RegExp(`\\[data-ui-font="${f.id}"\\]`), f.id);
    if (f.kind === "file") {
      assert.ok(faces.has(/** @type {string} */ (f.family)), `${f.id}: no @font-face`);
      // 파일의 주소는 그 글꼴의 `cached`로 시작한다(앱이 고르지 않은 글꼴의 파일을 글꼴 캐시에서 지운다)
      const urls = [...css.matchAll(new RegExp(`@font-face\\s*\\{[^}]*font-family:\\s*"${f.family}"[^}]*\\}`, "g"))]
        .flatMap((m) => [...m[0].matchAll(/url\("([^"]+)"\)/g)].map((u) => u[1]));
      assert.ok(urls.length > 0 && urls.every((u) => u.startsWith(/** @type {string} */ (f.cached))), `${f.id}: ${urls}`);
    } else if (f.family) {
      assert.ok(!faces.has(f.family), `${f.id}: Google Fonts declares it`);
    }
  }
});

test("따옴표의 폭: 시스템 글꼴과 명조의 대체 목록을 css/style.css와 같은 목록으로 재어 --hang-system-*, --hang-serif-*에 둔다", () => {
  const css = fs.readFileSync(path.join(__dirname, "..", "..", "css", "style.css"), "utf8");
  const stack = (/** @type {string} */ name) => /** @type {RegExpMatchArray} */ (css.match(new RegExp(`--${name}:\\s*([^;]+);`)))[1].trim();
  const widths = { '"': 40, "“": 51.4, "'": 18 };
  const { props, fonts } = run({ measure: (_font, t) => widths[/** @type {keyof typeof widths} */ (t)] });
  assert.deepEqual([...new Set(fonts)], [`400 100px ${stack("font-system")}`, `400 100px ${stack("font-serif-rest")}`]);
  for (const s of ["system", "serif"]) {
    assert.equal(props[`--hang-${s}-straight`], "0.400em");
    assert.equal(props[`--hang-${s}-curly`], "0.514em");
    assert.equal(props[`--hang-${s}-single`], "0.180em");
  }
  // CSS가 그 변수를 쓰고, 재지 못했을 때의 옛 값을 둔다
  for (const s of ["system", "serif"]) assert.match(css, new RegExp(`--hang-curly: var\\(--hang-${s}-curly, 0\\.444em\\)`));
});

test("따옴표의 폭: 캔버스가 없거나 잰 값이 이상하면 적지 않는다(CSS의 옛 값)", () => {
  assert.deepEqual(Object.keys(run({}).props).filter((k) => k.startsWith("--hang")), []);
  assert.deepEqual(Object.keys(run({ measure: () => 0 }).props).filter((k) => k.startsWith("--hang")), []);
});

test("개인정보 처리방침의 글꼴 목록이 받는 글꼴과 같다 — KoPub을 빼면(`KOPUB_ON`) 처리방침도 고친다", () => {
  const html = fs.readFileSync(path.join(__dirname, "..", "..", "privacy.html"), "utf8");
  const section = html.slice(html.indexOf("1-7. 글꼴"), html.indexOf("<h2>2. 수집 목적</h2>"));
  const listed = [...section.matchAll(/<li>([^<]+)<\/li>/g)].flatMap((m) => m[1].split(": ")[1].split(", ").map((n) => n.replace(/\(.*\)$/, "")));
  const { window: w } = run({});
  const fetched = JSON.parse(JSON.stringify(w.fontCatalog.list)).filter((f) => f.kind !== "system").map((f) => f.name);
  assert.deepStrictEqual([...listed].sort(), [...fetched].sort());
});
