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
 * @param {{ standalone?: boolean, innerWidth?: number, innerHeight?: number, screenWidth?: number, screenHeight?: number }} page
 */
function run(page) {
  /** @type {Record<string, string>} */
  const props = {};
  /** @type {string[]} */
  const fetched = [];
  /** @type {(RequestInit | undefined)[]} */
  const inits = [];
  const ctx = {
    navigator: page.standalone === undefined ? {} : { standalone: page.standalone },
    document: { documentElement: { style: { setProperty: (k, v) => { props[k] = v; } } } },
    fetch: (/** @type {string} */ url, /** @type {RequestInit | undefined} */ init) => {
      fetched.push(url);
      inits.push(init);
      return new Promise(() => {});
    },
  };
  ctx.window = { innerWidth: page.innerWidth ?? 402, innerHeight: page.innerHeight ?? 812, screen: { width: page.screenWidth ?? 402, height: page.screenHeight ?? 874 } };
  Object.assign(ctx.window, { navigator: ctx.navigator, document: ctx.document, fetch: ctx.fetch });
  vm.createContext(ctx);
  vm.runInContext(SOURCE, ctx, { filename: "pre-fetch.js" });
  return { props, fetched, inits, launchShift: ctx.launchShift, booksPromise: ctx.window.booksPromise };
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
