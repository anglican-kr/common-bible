// Unit tests for js/map/church-map-protocol.js (the map document's checks, a classic script run in a vm) and the
// static rules of the map document js/map/map.html and its script js/map/map-frame.js (ADR-111 §4, §5; design
// docs/design/church-finder.md §4.4, §4.5).
"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROOT = path.join(__dirname, "..", "..");
const read = (/** @type {string} */ rel) => fs.readFileSync(path.join(ROOT, rel), "utf8");

function loadProtocol() {
  const ctx = { URL };
  vm.createContext(ctx);
  vm.runInContext("globalThis.globalThis = globalThis;\n" + read("js/map/church-map-protocol.js"), ctx);
  return /** @type {any} */ (ctx).churchMapProtocol;
}
const P = loadProtocol();
const T = P.TYPES;
// Values made in the vm carry its own Array/Object prototypes; compare plain copies.
const plain = (/** @type {unknown} */ v) => JSON.parse(JSON.stringify(v));

const CHURCH = { id: "jqdnsv", name: "용인성당", lat: 37.24, lng: 127.18 };
const KEY = "testkey123";   // a made-up Client ID

// ── 받는 메시지의 검증 ──────────────────────────────────────────────────────────

test("INIT: 교회마다 식별자, 이름, 좌표만 남기고 다른 값은 버린다", () => {
  const got = P.readToFrame({ type: T.INIT, churches: [{ ...CHURCH, tel: "010-0000-0000", address: "x" }], selected: "jqdnsv", clientId: KEY, extra: 1 });
  assert.deepEqual(plain(got), { type: T.INIT, churches: [CHURCH], selected: "jqdnsv", view: null, clientId: KEY });
});

test("INIT: 지도를 열 자리(view)는 없거나, 범위 안의 가운데와 네이버 지도의 확대 단계다", () => {
  const read = (view) => P.readToFrame({ type: T.INIT, churches: [CHURCH], selected: null, view, clientId: KEY });
  assert.deepEqual(plain(read({ center: { lat: 35.1, lng: 129, x: 1 }, zoom: 12, x: 1 })).view, { center: { lat: 35.1, lng: 129 }, zoom: 12 });
  assert.equal(read(null).view, null);
  for (const bad of [{}, { center: { lat: 35.1, lng: 129 } }, { center: { lat: 95, lng: 129 }, zoom: 12 }, { center: { lat: 35.1, lng: 129 }, zoom: 22 }, { center: { lat: 35.1, lng: 129 }, zoom: 1.5 }, "x"]) {
    assert.equal(read(bad), null, JSON.stringify(bad));
  }
});

test("INIT: 틀린 교회가 하나라도 있으면 메시지 전체를 버린다", () => {
  const bad = [
    { ...CHURCH, id: "../x" }, { ...CHURCH, id: "A1" }, { ...CHURCH, name: "" }, { ...CHURCH, name: "가".repeat(81) },
    { ...CHURCH, lat: 91 }, { ...CHURCH, lng: Number.NaN }, { ...CHURCH, lat: "37" }, null, [CHURCH],
  ];
  for (const c of bad) assert.equal(P.readToFrame({ type: T.INIT, churches: [CHURCH, c].map((x, i) => i ? x : { ...CHURCH, id: "aaaaaa" }), selected: null, clientId: KEY }), null, JSON.stringify(c));
  assert.equal(P.readToFrame({ type: T.INIT, churches: [CHURCH, CHURCH], selected: null, clientId: KEY }), null, "같은 식별자가 둘");
  assert.equal(P.readToFrame({ type: T.INIT, churches: [CHURCH], selected: "bbbbbb", clientId: KEY }), null, "목록에 없는 성당을 고름");
  assert.equal(P.readToFrame({ type: T.INIT, churches: "x", selected: null, clientId: KEY }), null);
  const many = Array.from({ length: P.MAX_CHURCHES + 1 }, (_, i) => ({ ...CHURCH, id: `c${i}` }));
  assert.equal(P.readToFrame({ type: T.INIT, churches: many, selected: null, clientId: KEY }), null, "너무 많은 성당");
  for (const clientId of [undefined, "", "a b", "x&callback=evil", "가나", "a".repeat(65), 12]) {
    assert.equal(P.readToFrame({ type: T.INIT, churches: [CHURCH], selected: null, clientId }), null, `Client ID ${JSON.stringify(clientId)}`);
  }
});

test("SELECT, FIT, USER_LOCATION: 형식이 맞을 때만 받는다", () => {
  assert.deepEqual(plain(P.readToFrame({ type: T.SELECT, id: "jqdnsv" })), { type: T.SELECT, id: "jqdnsv" });
  assert.deepEqual(plain(P.readToFrame({ type: T.SELECT, id: null })), { type: T.SELECT, id: null });
  assert.equal(P.readToFrame({ type: T.SELECT, id: 3 }), null);
  assert.deepEqual(plain(P.readToFrame({ type: T.FIT, ids: ["aaaaaa", "aaaaaa", "bbbbbb"] })), { type: T.FIT, ids: ["aaaaaa", "bbbbbb"] });
  assert.equal(P.readToFrame({ type: T.FIT, ids: [] }), null);
  assert.equal(P.readToFrame({ type: T.FIT, ids: ["<b>"] }), null);
  assert.deepEqual(plain(P.readToFrame({ type: T.USER_LOCATION, position: { lat: 37.5, lng: 127, accuracy: 20 } })),
    { type: T.USER_LOCATION, position: { lat: 37.5, lng: 127 }, keepView: false });
  // 고른 성당이 있으면 내 위치의 표시만 그린다. 참이 아닌 값은 모두 거짓이다
  assert.equal(P.readToFrame({ type: T.USER_LOCATION, position: { lat: 37.5, lng: 127 }, keepView: true }).keepView, true);
  assert.equal(P.readToFrame({ type: T.USER_LOCATION, position: { lat: 37.5, lng: 127 }, keepView: "1" }).keepView, false);
  assert.deepEqual(plain(P.readToFrame({ type: T.USER_LOCATION, position: null })), { type: T.USER_LOCATION, position: null });
  assert.equal(P.readToFrame({ type: T.USER_LOCATION, position: { lat: 37.5 } }), null);
});

test("모르는 형식과 지도 문서가 보내는 쪽의 형식은 받지 않는다", () => {
  for (const data of [null, "church-map:init", [], { type: "x" }, { type: T.LOADED }, { type: T.PICK, id: "aaaaaa" }, { type: T.CONNECT }]) {
    assert.equal(P.readToFrame(data), null, JSON.stringify(data));
  }
});

// ── 출처 ────────────────────────────────────────────────────────────────────

test("CONNECT는 부모 창에서, 지도 문서와 같은 출처에서 온 것만 받는다", () => {
  const parent = {};
  const frame = { parent, selfOrigin: "https://dev.anglican.kr" };
  const ok = { source: parent, origin: "https://dev.anglican.kr", data: { type: T.CONNECT } };
  assert.equal(P.isParentConnect(ok, frame), true);
  assert.equal(P.isParentConnect({ ...ok, source: {} }, frame), false, "다른 창");
  assert.equal(P.isParentConnect({ ...ok, origin: "https://bible.anglican.kr" }, frame), false, "다른 출처");
  assert.equal(P.isParentConnect({ ...ok, origin: "null" }, frame), false);
  assert.equal(P.isParentConnect({ ...ok, data: { type: T.INIT } }, frame), false);
  assert.equal(P.isParentConnect({ ...ok, source: null }, { parent: null, selfOrigin: frame.selfOrigin }), false);
});

// ── 지도 문서의 규칙 ─────────────────────────────────────────────────────────

const MAP_HTML = read("js/map/map.html");
const MAP_FRAME = read("js/map/map-frame.js");
const NAVER_HOST = /naver\.com|naver\.net|pstatic\.net|navercorp\.com/;

/** @param {string} html */
function cspOf(html) {
  const m = html.match(/http-equiv="Content-Security-Policy"\s+content="([^"]+)"/);
  assert.ok(m, "CSP meta not found");
  return Object.fromEntries(m[1].split(";").map((d) => d.trim()).filter(Boolean).map((d) => {
    const [name, ...values] = d.split(/\s+/);
    return [name, values];
  }));
}

test("지도 문서의 CSP: 기본은 모두 막고, 네이버의 호스트와 style 속성은 이 문서에만 연다", () => {
  const csp = cspOf(MAP_HTML);
  assert.deepEqual(csp["default-src"], ["'none'"]);
  assert.deepEqual(csp["script-src"], ["'self'", "https://oapi.map.naver.com", "https://nrbe.pstatic.net"]);
  assert.deepEqual(csp["style-src"], ["'self'"], "인라인 <style>은 열지 않는다");
  assert.deepEqual(csp["style-src-attr"], ["'unsafe-inline'"], "네이버의 스크립트가 로고와 컨트롤을 style 속성으로 그린다");
  assert.deepEqual(csp["connect-src"], ["'none'"], "로그 호스트(nelo)로 보내지 않는다");
  assert.deepEqual(csp["base-uri"], ["'none'"]);
  assert.ok(!Object.values(csp).flat().some((v) => v.includes("*")), "와일드카드를 쓰지 않는다");
  assert.ok(!Object.values(csp).flat().some((v) => v === "'unsafe-eval'"), "스크립트는 eval을 쓰지 않는다(정적 분석)");
  assert.ok(!(csp["script-src"] ?? []).includes("'unsafe-inline'"));
});

test("지도 문서에는 인라인 스크립트와 인라인 스타일이 없고, 스크립트는 같은 출처의 일반 스크립트다", () => {
  // The map document's comments name no tag, so the whole file is scanned (case-insensitively, as the browser reads tags).
  const scan = MAP_HTML;
  const tags = [...scan.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script\b[^>]*>/gi)];
  assert.equal(tags.length, (scan.match(/<script\b/gi) ?? []).length, "every <script> is a complete tag");
  assert.deepEqual(tags.map((m) => m[1].match(/src="([^"]+)"/)?.[1]), ["/js/map/church-map-protocol.js", "/js/map/map-frame.js"]);
  for (const m of tags) {
    assert.equal(m[2].trim(), "", "인라인 스크립트");
    assert.ok(!/type="module"/.test(m[1]), "프레임의 출처가 없어 모듈 요청은 CORS로 막힌다");
  }
  assert.ok(!/<style\b/i.test(scan) && !/\sstyle\s*=/i.test(scan), "인라인 스타일");
});

test("앱의 문서(index.html)의 CSP에는 네이버의 호스트가 없고 같은 출처의 프레임만 연다", () => {
  const csp = cspOf(read("index.html"));
  assert.ok(!NAVER_HOST.test(Object.entries(csp).filter(([k]) => k !== "font-src").flatMap(([, v]) => v).join(" ")),
    "글꼴(hangeul.pstatic.net) 말고는 네이버의 호스트가 없다");
  assert.deepEqual(csp["frame-src"], ["'self'"]);
});

test("지도의 스크립트: ncpKeyId로 불러오고, 위치 기능과 Client Secret을 쓰지 않는다", () => {
  // assert.ok with a message, never assert.match: a failure must not print the source.
  const code = MAP_FRAME.replace(/^\s*\/\/.*$/gm, "");
  const has = (/** @type {RegExp} */ re, /** @type {string} */ what) => assert.ok(re.test(code), what);
  const lacks = (/** @type {RegExp} */ re, /** @type {string} */ what) => assert.ok(!re.test(MAP_FRAME), what);
  has(/"https:\/\/oapi\.map\.naver\.com\/openapi\/v3\/maps\.js"/, "스크립트의 주소");
  has(/\?ncpKeyId=\$\{/, "키의 매개변수는 ncpKeyId");
  lacks(/ncpClientId/, "옛 매개변수");
  has(/\?ncpKeyId=\$\{encodeURIComponent\(init\.clientId\)\}/, "Client ID는 앱이 INIT으로 넘긴 값이다");
  lacks(/ncpKeyId=[0-9A-Za-z]/, "Client ID를 코드에 적지 않는다");
  lacks(/geolocation/, "지도 문서는 위치를 묻지 않는다");
  lacks(/X-NCP-APIGW-API-KEY|x-ncp-apigw|client_?secret/i, "Client Secret과 REST API의 머리글");
  lacks(/maps\.apigw\.ntruss\.com/, "지오코딩 같은 REST API를 부르지 않는다");
  has(/navermap_authFailure/, "인증 실패를 알린다");
});

test("지도 문서는 저장소와 쿠키를 쓰지 않고, 주소에 쿼리를 붙이지 않는다", () => {
  assert.ok(!/localStorage|sessionStorage|indexedDB|document\.cookie/.test(MAP_FRAME), "저장소");
  assert.ok(!/history\.|location\.(hash|search)\s*=/.test(MAP_FRAME), "주소를 바꾸지 않는다");
});

// ── 공개 저장소에 키를 두지 않는다(사용자 지시 2026-12-26) ──────────────────────

test("저장소의 파일에 네이버 Maps의 Client ID와 Client Secret이 없다", () => {
  // The values themselves are never read here: the check is that no file assigns one. The Client ID lives in the private
  // data repository (lectionary/map-config.json); the Client Secret nowhere at all.
  const { execFileSync } = require("node:child_process");
  const files = execFileSync("git", ["ls-files", "-z"], { cwd: ROOT, encoding: "utf8" }).split("\0")
    .filter((f) => f && !f.startsWith("data/") && /\.(js|mjs|cjs|json|html|css|md|py|sh|ya?ml|txt|conf)$/.test(f));
  const bad = [];
  const ASSIGN = /(NAVER_MAPS_CLIENT_ID|ncpKeyId|ncpClientId|naver_maps_client_id|X-NCP-APIGW-API-KEY(-ID)?|client_?secret)["']?\s*[:=]\s*["']?[0-9A-Za-z]{8,}/i;
  for (const f of files) {
    const text = fs.readFileSync(path.join(ROOT, f), "utf8");
    if (ASSIGN.test(text)) bad.push(f);
    if (text.includes(".env-" + "naver-maps") && !f.startsWith("docs/")) bad.push(`${f} (names the key file)`);
  }
  assert.deepEqual(bad, [], "키의 값을 적은 듯한 파일");
});
