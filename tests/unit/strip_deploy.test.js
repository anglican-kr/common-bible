// ── scripts/strip_deploy.mjs: 배포 사본의 JS와 CSS에서 주석과 공백을 뺀다(ADR-001 「빌드 단계」) ──
// Run with: node --test tests/unit/strip_deploy.test.js
//
// The server repo's build-deploy.sh runs the script on the deploy copy; the repo keeps its comments.
// These tests feed it the inputs a comment stripper gets wrong (regex and template literals, strings
// that hold `//` or `/*`, automatic semicolon insertion, CSS combinators and escapes), check that its
// own checks reject a changed program, and run it over every deployed JS and CSS file of this tree,
// so code that it cannot strip fails here rather than on deploy day. Needs `npm ci` (terser, acorn).

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import {
  KEEP_AS_IS,
  checkCss,
  checkJsTree,
  checkJsV8,
  checkToolVersions,
  jsKind,
  listFiles,
  stripCss,
  stripFile,
  stripJs,
} from "../../scripts/strip_deploy.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");

/** Strips and runs both versions of a classic script; returns [source result, stripped result]. */
async function runBoth(src) {
  const { code, kind } = await stripJs(src);
  assert.equal(kind, "script");
  checkJsTree(src, code, kind);
  const run = (c) => JSON.stringify(vm.runInNewContext(c));
  return [run(src), run(code), code];
}

// ── JS: 주석처럼 보이는 글 ──

test("strip_deploy: `/*! … */` 고지는 남기고 다른 주석은 뺀다. 배포되는 helpers.js에 Phosphor의 저작권 표시와 허락 문구가 있다(#1205)", async () => {
  const { code } = await stripJs("/* gone */ const f = () => {\n  /*! kept: © someone */\n  const a = 1; // gone too\n  return a;\n};");
  assert.match(code, /\/\*! kept: © someone \*\//);
  assert.doesNotMatch(code, /gone/);
  const helpers = fs.readFileSync(path.join(ROOT, "js/app/helpers.js"), "utf8");
  const out = (await stripJs(helpers)).code;
  const notice = fs.readFileSync(path.join(ROOT, "THIRD-PARTY-NOTICES.md"), "utf8").split("```")[1];
  const plain = (/** @type {string} */ t) => t.replace(/^\s*\*/gm, "").replace(/<\/?p>/g, " ").replace(/\s+/g, " ").trim();
  assert.ok(plain(out).includes(plain(notice)), "줄인 helpers.js에 고지가 없다");
  assert.ok(plain(fs.readFileSync(path.join(ROOT, "js/licenses.html"), "utf8")).includes(plain(notice)), "js/licenses.html의 고지가 THIRD-PARTY-NOTICES.md와 다르다");
});

test("strip_deploy: 정규식, 문자열, 템플릿 안의 // 와 /* 는 남고 주석만 빠진다", async () => {
  const src = [
    "// line comment",
    "const re = /\\/\\/ not a comment \\/* nor this *\\//g; /* block */",
    'const s = "http://x /* y */";',
    "const t = `a ${1 + /* inner */ 2} // b /* c */`;",
    "const d = 10 / 2 / /x/.source.length; // division then a regex",
    "[re.source, s, t, d];",
  ].join("\n");
  const [a, b, code] = await runBoth(src);
  assert.equal(b, a);
  assert.doesNotMatch(code, /line comment|block|inner|division then/);
  assert.match(code, /http:\/\/x \/\* y \*\//);
  assert.match(code, /\/\/ b \/\* c \*\//);
});

test("strip_deploy: 줄바꿈에 기댄 세미콜론 자동 삽입이 그대로다", async () => {
  const src = [
    "let a = 1",
    "let b = a",
    "++b",
    "function f() {",
    "  return",
    "  42",
    "}",
    "const g = a - -b, h = a + +b, i = a - --b;",
    // No semicolon goes in before "[" or "/": these lines continue the one above.
    "const c = [5]",
    "[0]",
    "const k = a",
    "/2/1",
    "const m = 1;[a, b, f(), g, h, i, c, k]",
  ].join("\n");
  const [x, y] = await runBoth(src);
  assert.equal(y, x);
  assert.deepEqual(JSON.parse(y), [1, 1, null, 3, 3, 0, 5, 0.5]);
});

test("strip_deploy: 이름을 바꾸지 않는다(안쪽 함수가 바깥 이름을 가려도)", async () => {
  const src = "function outer(e) { function onMove(e) { return e + 1; } return onMove(e) + onMove.name; }\nouter(1);";
  const { code } = await stripJs(src);
  assert.match(code, /function onMove\(e\)\{return e\+1\}/);
  assert.equal(vm.runInNewContext(code), "2onMove");
});

test('strip_deploy: "use strict" 지시문과 한글은 그대로 남는다', async () => {
  const src = '"use strict";\n// 주석\nconst label = "창세기 · 출애굽기";\nlabel;';
  const { code } = await stripJs(src);
  assert.ok(code.startsWith('"use strict";'));
  assert.match(code, /창세기 · 출애굽기/);
  assert.throws(() => vm.runInNewContext(code + "\nundeclared = 1;"), /undeclared is not defined/);
});

test("strip_deploy: 일반 스크립트와 모듈을 가른다(importScripts · import · import.meta · await)", async () => {
  assert.equal(jsKind('importScripts("/sw-version.js");\nself.x = 1;'), "script");
  const mod = 'import { a } from "./a.js";\n// c\nexport const b = a + 1;\nexport default await import(new URL("./w.js", import.meta.url).href);';
  assert.equal(jsKind(mod), "module");
  const { code, kind } = await stripJs(mod);
  assert.equal(kind, "module");
  checkJsTree(mod, code, kind);
  checkJsV8(code, kind, "mod.js");
  assert.throws(() => jsKind("const = 1;"), SyntaxError);
});

// ── JS: 검사가 바뀐 프로그램을 막는다 ──

test("strip_deploy: 구문 트리가 다르면 checkJsTree가 멈춘다", () => {
  assert.throws(() => checkJsTree("a = 1;", "a=2;", "script"), /syntax tree differs/);
  // A line break that ends a statement: dropping it joins `b` and `(c)` into a call.
  assert.throws(() => checkJsTree("a = b\n;(c)", "a=b(c)", "script"), /syntax tree differs/);
  assert.throws(() => checkJsTree("`${a}\\u00a0`", "`${b} `", "script"), /syntax tree differs/);
  assert.throws(() => checkJsTree('"use strict"; x', "x", "script"), /syntax tree differs/);
  // Spellings the printer may change are the same tree.
  checkJsTree("({'12.17': 1, a: a, b: `x\\u00a0`})", "({12.17:1,a,b:`x `})", "script");
  // ...but a tagged template reads the raw text, and `{__proto__}` is not `{__proto__: __proto__}`.
  assert.throws(() => checkJsTree("t`\\u00a0`", "t` `", "script"), /syntax tree differs/);
  assert.throws(() => checkJsTree("({__proto__: __proto__})", "({__proto__})", "script"), /syntax tree differs/);
});

test("strip_deploy: 문장 목록의 빈 문장(`};`, `x;;`)은 견주지 않고, 본문인 빈 문장은 견준다", () => {
  checkJsTree("function f() {};\nx;;\n{ ; }\nswitch (x) { case 1: ; }", "function f(){}x;{}switch(x){case 1:}", "script");
  assert.throws(() => checkJsTree("if (a);", "if(a){}", "script"), /syntax tree differs/);
  assert.throws(() => checkJsTree("for (;;);", "for(;;){}", "script"), /syntax tree differs/);
});

test("strip_deploy: 다르다는 오류는 파일 이름과 처음 다른 노드의 경로를 적는다", () => {
  assert.throws(
    () => checkJsTree("let q = 1;\na = 1;", "let q=1;a=2;", "script", "js/x.js"),
    /^Error: js\/x\.js: the output's syntax tree differs from the source's at Program\.body\[1\]\(ExpressionStatement\)\.expression\.right\.value\n {2}source 1\n {2}output 2$/,
  );
});

test("strip_deploy: 소스가 모듈로도 읽히면 출력도 모듈로 읽혀야 한다", () => {
  // `with` parses only as a sloppy classic script.
  assert.throws(() => checkJsTree("a;", "a;with(b){}", "script"), /does not parse as a module/);
});

test("strip_deploy: V8이 읽지 못하는 모듈은 checkJsV8이 멈춘다", () => {
  assert.throws(() => checkJsV8("export const a = ;", "module", "bad.js"), /node --check failed/);
  assert.throws(() => checkJsV8("let a = ;", "script", "bad.js"), SyntaxError);
});

// ── CSS ──

test("strip_deploy: CSS의 주석과 공백만 빠지고 값은 그대로다", () => {
  const src = [
    "/* header */",
    ":root {",
    "  --x: ;   /* empty value */",
    '  --quote: "a /* not */ b";',
    "}",
    "@media (min-width: 320px) and (max-width: 500px) {",
    "  .a  .b > .c::before { content: \"〕\"; margin: 0 auto; width: calc(100% - 2px); }",
    "}",
    ".d { background: url(http://e.x/a/*b*/c.png); color: var(--y, ); }",
    "",
  ].join("\n");
  const out = stripCss(src);
  checkCss(src, out);
  assert.equal(
    out,
    ':root{--x: ;--quote: "a /* not */ b";}' +
      "@media (min-width: 320px) and (max-width: 500px){" +
      '.a .b > .c::before{content: "〕";margin: 0 auto;width: calc(100% - 2px);}}' +
      ".d{background: url(http://e.x/a/*b*/c.png);color: var(--y, );}",
  );
});

test("strip_deploy: CSS 이스케이프 뒤의 공백 하나는 이스케이프의 일부다", () => {
  // `.\31 0` is the class "10"; `.\31  .x` is class "1" then a descendant `.x`.
  const src = ".\\31 0 { a: b }\n.\\31  .x { a: b }\n.a/**/.b{a:b}";
  const out = stripCss(src);
  checkCss(src, out);
  assert.equal(out, ".\\31 0{a: b}.\\31  .x{a: b}.a/**/.b{a:b}");
});

test("strip_deploy: checkCss는 바뀐 토큰과 지워진 자손 결합자를 막는다", () => {
  assert.throws(() => checkCss(".a .b{}", ".a.b{}"), /gap was removed/);
  assert.throws(() => checkCss("a{color:red}", "a{color:rex}"), /changed/);
  assert.throws(() => checkCss("a{b:c}", "a{b: c}"), /gap was added/);
  assert.throws(() => checkCss("a{}", "a{}/* x */"), /comment is left/);
  assert.throws(() => stripCss("a { /* open"), /unterminated comment/);
  assert.throws(() => stripCss('a { content: "x\n" }'), /newline in a string/);
});

// ── 도구와 파일 목록 ──

test("strip_deploy: 설치된 terser와 acorn이 package.json의 고정 버전과 같아야 한다", () => {
  checkToolVersions(ROOT);
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "strip-deploy-"));
  try {
    fs.writeFileSync(path.join(tmp, "package.json"), JSON.stringify({ devDependencies: { terser: "^5.0.0", acorn: "8.19.0" } }));
    assert.throws(() => checkToolVersions(tmp), /exact version/);
    fs.writeFileSync(path.join(tmp, "package.json"), JSON.stringify({ devDependencies: { terser: "5.0.0", acorn: "8.19.0" } }));
    assert.throws(() => checkToolVersions(tmp), /not installed/);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("strip_deploy: 배포 목록의 JS와 CSS만 고르고 sw-version.js는 그대로 둔다", () => {
  const files = listFiles(ROOT, ["sw.js", "sw-version.js", "version.json", "js/", "css/"]);
  assert.ok(KEEP_AS_IS.has("sw-version.js"));
  assert.ok(!files.includes("sw-version.js"));
  assert.ok(files.includes("sw.js") && files.includes("css/style.css") && files.includes("js/search-worker.js"));
  assert.ok(files.every((f) => /\.(js|css)$/.test(f)));
  assert.ok(!files.includes("js/types.d.ts"));
});

// ── 이 트리의 배포 파일 전부 ──

/**
 * Every JS and CSS file git tracks outside the dev-only folders: what the app can ship. The deploy
 * manifest (server repo) picks from these, so checking them all covers whatever it picks; a file
 * added to the app later is checked here without editing this test.
 */
function shippableFiles() {
  const out = execFileSync("git", ["ls-files", "-z", "--", "*.js", "*.mjs", "*.css"], { cwd: ROOT, encoding: "utf8" });
  return out
    .split("\0")
    .filter((f) => f && !/^(tests|tools|scripts|docs|data)\//.test(f) && !KEEP_AS_IS.has(f))
    .sort();
}

test("strip_deploy: 앱이 배포할 수 있는 JS와 CSS가 모두 검사를 통과하고 작아진다", async () => {
  const files = shippableFiles();
  // listFiles over the manifest's code paths picks the same files (the manifest ships js/, css/, sw.js).
  assert.deepEqual(listFiles(ROOT, ["sw.js", "sw-version.js", "js/", "css/"]), files);
  let before = 0;
  let after = 0;
  for (const rel of files) {
    const src = fs.readFileSync(path.join(ROOT, rel), "utf8");
    const out = await stripFile(rel, src);
    before += Buffer.byteLength(src);
    after += Buffer.byteLength(out);
  }
  assert.ok(files.length > 40, `${files.length} files`);
  assert.ok(after < before * 0.6, `${before} → ${after}`);
});
