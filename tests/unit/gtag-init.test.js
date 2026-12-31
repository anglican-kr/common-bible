// ── js/gtag-init.js: 방문 기록은 앱이 화면을 그린 뒤 한 번 보낸다(known-issues §46) ──
// Run with: node --test tests/unit/gtag-init.test.js
//
// gtag-init.js only queues commands on window.dataLayer; Google's tag (gtag.js, loaded async) reads the queue later. So
// run it in a vm with an empty window and read the queue. Left to its default, the `config` command makes the tag send
// the first screen's page_view itself, on top of the one routing.js trackPageView sends once the screen is drawn: the
// first screen then counted twice (2026-11-23 measurement, docs/changes/2026-11-24-analytics-double-pageview.md).

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// Both files run as one plain script in the vm: the import line and the export lines are dropped, and the address
// module goes first, as the browser evaluates it before gtag-init.js.
const ADDRESS_SOURCE = fs.readFileSync(path.resolve(__dirname, "../../js/app/masked-address.js"), "utf8")
  .replace(/\nexport \{ pageViewAddress, PICK_KEYS \};\s*$/, "\n");
const SOURCE = ADDRESS_SOURCE + fs.readFileSync(path.resolve(__dirname, "../../js/gtag-init.js"), "utf8")
  .replace(/^import \{ pageViewAddress \} from "\.\/app\/masked-address\.js";$/m, "")
  .replace(/\nexport \{\};\s*$/, "\n");

/**
 * Runs gtag-init.js on a page opened at `href` and returns the queued commands (as arrays), the `window.gtag` it left
 * and its `pageViewAddress`.
 * @param {string} [href]
 * @param {Record<string, unknown>} [globals]  what the window has besides the address (`matchMedia`, `navigator`)
 */
function run(href = "https://bible.anglican.kr/", globals = {}) {
  const ctx = vm.createContext({ URL, URLSearchParams, location: new URL(href), navigator: {}, ...globals });
  ctx.window = ctx;
  vm.runInContext(SOURCE, ctx, { filename: "masked-address.js+gtag-init.js" });
  // Array.from builds the arrays in this realm, and JSON copies the vm's objects, so deepEqual compares them with ours.
  const queue = () => Array.from(ctx.dataLayer, (/** @type {ArrayLike<unknown>} */ args) => JSON.parse(JSON.stringify(Array.from(args))));
  return { queue, gtag: ctx.gtag, pageViewAddress: /** @type {(href: string) => string} */ (ctx.pageViewAddress) };
}

test("gtag-init: 태그 설정은 첫 화면의 방문을 스스로 보내지 않는다(send_page_view: false)", () => {
  const configs = run().queue().filter((a) => a[0] === "config");
  assert.equal(configs.length, 1);
  assert.equal(configs[0][1], "G-2Q4SRGVNQN");
  // The params object comes from the vm's realm, so compare its fields rather than the object.
  const params = /** @type {Record<string, unknown>} */ (configs[0][2]);
  assert.deepEqual(Object.keys(params ?? {}).sort(), ["cookie_domain", "cookie_flags", "display_mode", "send_page_view"]);
  assert.equal(params.send_page_view, false);
});

test("gtag-init: 태그의 쿠키는 이 호스트에만, HTTPS로만 둔다(cookie_domain: none, Secure)", () => {
  // Left to its defaults, gtag.js sets `_ga` on the parent domain (`anglican.kr`), so requests to every other site under
  // it carry the cookie, and without `Secure` a plain `http://` request carries it unencrypted (ADR-015, 2026-12-07).
  const configs = run().queue().filter((a) => a[0] === "config");
  const params = /** @type {Record<string, unknown>} */ (configs[0][2]);
  assert.equal(params.cookie_domain, "none");
  const flags = String(params.cookie_flags).split(";").map((f) => f.trim().toLowerCase());
  assert.ok(flags.includes("secure"), `cookie_flags: ${params.cookie_flags}`);
  // Not Strict: WebKit may hide Strict cookies from scripts on a page opened from another site, and the tag would then
  // count a returning visitor as new.
  assert.ok(flags.includes("samesite=lax"), `cookie_flags: ${params.cookie_flags}`);
});

test("gtag-init: 홈 화면 앱으로 열었는지 브라우저로 열었는지를 모든 기록에 싣는다(display_mode)", () => {
  /** @param {Record<string, unknown>} globals */
  const mode = (globals) => /** @type {Record<string, unknown>} */ (run(undefined, globals).queue().find((a) => a[0] === "config")?.[2]).display_mode;
  /** @param {string} matching */
  const media = (matching) => (/** @type {string} */ query) => ({ matches: query === `(display-mode: ${matching})` });
  assert.equal(mode({ matchMedia: media("standalone") }), "standalone");
  assert.equal(mode({ matchMedia: media("browser") }), "browser");
  // An ordinary tab in full screen (F11) matches `fullscreen`; the installed app opens as `standalone`.
  assert.equal(mode({ matchMedia: media("fullscreen") }), "browser");
  // The iOS home screen app says so in `navigator.standalone`; its media query may still answer `browser` (install.js).
  assert.equal(mode({ matchMedia: media("browser"), navigator: { standalone: true } }), "standalone");
  assert.equal(mode({ matchMedia: media("browser"), navigator: { standalone: false } }), "browser");
});

test("gtag-init: 화면 상태를 알 수 없는 브라우저에서도 설정을 보낸다", () => {
  // A throw here would leave `window.gtag` unset and lose every visit of that browser.
  const { queue, gtag } = run(undefined, { matchMedia: undefined });
  assert.equal(queue().filter((a) => a[0] === "config").length, 1);
  assert.equal(typeof gtag, "function");
});

test("gtag-init: index.html이 불러오는 태그와 config의 측정 ID가 같다", () => {
  // The ID is written in two places. When they differ, or both name another stream, nothing fails and the stream in the
  // Analytics admin simply receives no data (2026-05-05 to 2026-11-23, PR #648).
  const html = fs.readFileSync(path.resolve(__dirname, "../../index.html"), "utf8");
  const tagIds = Array.from(html.matchAll(/googletagmanager\.com\/gtag\/js\?id=([A-Z0-9-]+)/g), (m) => m[1]);
  const configIds = run().queue().filter((a) => a[0] === "config").map((a) => a[1]);
  assert.equal(tagIds.length, 1);
  assert.deepEqual(configIds, tagIds);
});

test("gtag-init: 스스로는 방문을 보내지 않고, 앱이 호출하는 gtag가 같은 대기열에 쌓는다", () => {
  const { queue, gtag } = run();
  // `set`은 방문 기록이 아니라 태그가 스스로 보내는 기록에 실을 주소를 정해 둘 뿐이다(ADR-041 §8)
  assert.deepEqual(queue().map((a) => a[0]), ["js", "set", "config"]);
  assert.equal(typeof gtag, "function");
  gtag("event", "page_view", { page_title: "창세기 1장 — Via Media" });
  const last = queue().at(-1);
  assert.equal(last?.[0], "event");
  assert.equal(last?.[1], "page_view");
});

// ── 방문 기록에 싣는 주소(ADR-041 §8) ──

const SITE = "https://bible.anglican.kr";

test("pageViewAddress: 전례독서 주소에서 고른 전례일, 트랙, 독서 세트, 본기도를 뺀다(ADR-041 §8)", () => {
  const { pageViewAddress } = run();
  const cases = [
    // 세례명 줄과 축성일의 고정된 값. 날짜와 함께 남으면 세례명과 소속교회를 짐작하게 한다
    ["/lectionary/2026-11-06?obs=my-saint", "/lectionary/2026-11-06"],
    ["/lectionary/2025-05-11?obs=my-dedication&set=2&collect=1", "/lectionary/2025-05-11"],
    // 축성일이 먼저 열리는 날의 평일 줄. 다른 사람의 같은 날 주소에는 없다
    ["/lectionary/2025-01-31?obs=grid%3Aordinary-3-weekday-fri", "/lectionary/2025-01-31"],
    // 트랙은 세례명 줄과 축성일의 주소에 없어 함께 뺀다
    ["/lectionary?track=2", "/lectionary"],
    // 성무일과 탭의 값은 남기고 차례도 그대로다
    ["/lectionary/2026-12-10?office=morning&collect=2&rite=1&gospel=2", "/lectionary/2026-12-10?office=morning&rite=1&gospel=2"],
    ["/lectionary/2026-01-01?obs=x#top", "/lectionary/2026-01-01#top"],
    // 감사성찬례 예식문에서 고른 값도 뺀다. 예식문인지는 성무일과 탭처럼 남긴다(ADR-086 §1)
    ["/lectionary/2026-12-20?obs=x&rite=1&form=2&creed=2&intercession=2&ep=3&acclamation=2&decalogue=2&veneration=2&litany=2"
      + "&vigil=4&alleluia=2&preface=2", "/lectionary/2026-12-20?rite=1"],
  ];
  for (const [from, to] of cases) assert.equal(pageViewAddress(SITE + from), SITE + to, from);
});

test("pageViewAddress: 뺄 값이 없거나 전례독서가 아닌 주소는 받은 그대로다", () => {
  const { pageViewAddress } = run();
  for (const href of [
    "/lectionary/2026-12-10?office=evening&rite=1&canticles=1",
    "/lectionary/d/abc123?from=2026-01-01",
    "/search?q=%EC%82%AC%EB%9E%91&obs=1",   // 검색어는 사용자가 적은 것이라 그대로다
    "/lectionaryx?obs=1",
    "/calendar/list/2026-12-15",
  ]) {
    assert.equal(pageViewAddress(SITE + href), SITE + href, href);
  }
});

test("pageViewAddress: 성당 화면의 주소는 식별자 없이 찾기 화면의 주소다(ADR-111 §9)", () => {
  const { pageViewAddress } = run();
  assert.equal(pageViewAddress(`${SITE}/churches/aaaaaa`), `${SITE}/churches`);
  assert.equal(pageViewAddress(`${SITE}/churches/aaaaaa?x=1#y`), `${SITE}/churches`);
  assert.equal(pageViewAddress(`${SITE}/churches`), `${SITE}/churches`);
  // 다른 화면은 그대로다
  assert.equal(pageViewAddress(`${SITE}/churchesx/1`), `${SITE}/churchesx/1`);
});

test("gtag-init: 앱을 연 주소에서 고른 값을 뺀 주소를 태그에 먼저 정해 둔다(ADR-041 §8)", () => {
  // 태그가 첫 방문 기록 전에 스스로 보내는 기록(스크롤 등)이 세례명 줄의 주소를 싣지 않게 한다
  const queue = run(`${SITE}/lectionary/2026-11-06?obs=my-saint`).queue();
  const set = queue.findIndex((a) => a[0] === "set");
  assert.deepEqual(queue[set], ["set", { page_location: `${SITE}/lectionary/2026-11-06` }]);
  assert.ok(set < queue.findIndex((a) => a[0] === "config"), "config보다 먼저");
});

test("앱 모듈은 애널리틱스 파일을 가져오지 않는다: 차단기가 막거나 실행 중에 던져도 앱은 그대로 돈다", () => {
  // routing.js took `pageViewAddress` from gtag-init.js for a while (PR #898): a blocked or failing analytics file then
  // stopped the router from loading, and with it every screen. The address now comes from js/app/masked-address.js.
  const dir = path.resolve(__dirname, "../../js");
  const files = [path.join(dir, "app.js"), ...fs.readdirSync(path.join(dir, "app")).filter((f) => f.endsWith(".js")).map((f) => path.join(dir, "app", f))];
  for (const file of files) {
    const text = fs.readFileSync(file, "utf8");
    assert.doesNotMatch(text, /(?:import|from)\s*\(?\s*["'][^"']*gtag-init\.js["']/, path.relative(dir, file));
  }
});
