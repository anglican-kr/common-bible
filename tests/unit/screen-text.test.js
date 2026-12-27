// ── 화면의 글에는 낫표를 쓰지 않는다 ─────────────────────────────────────────
// Run with: node --test tests/unit/screen-text.test.js
//
// 낫표(「」, 『』)는 개발 문서와 코드 주석이 인용과 화면의 글자를 묶는 표기다. 앱 화면의 글에서는 단추와 메뉴 이름을
// 작은따옴표(‘다시 불러오기’)로 묶는다(docs/writing.md pitfalls §29, 사용자 결정 2026-11-30). 화면의 글은 js/와 루트 스크립트의 문자열, index.html과 privacy.html의 글자,
// manifest.webmanifest의 이름과 설명, css/의 `content`에서 나오므로, 주석을 뺀 나머지에 낫표가 없는지 본다. 화면에
// 나오지 않는 문자열(기록, 오류 이름)도 함께 걸리지만, 그런 문자열에 낫표를 쓸 까닭이 없다.
//
// 스크립트의 주석과 문자열을 구분하는 코드는 sw.test.js, tsconfig.test.js와 함께 쓰는 module-graph.js의 codeView다.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { codeView, listJsFiles } from "./module-graph.js";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (rel) => fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");

const CORNER_BRACKETS = /[「」『』]/;

// Lines of `text` that hold a corner bracket, as "file:line: text".
const cornerLines = (file, text) => text.split("\n").flatMap((line, i) =>
  CORNER_BRACKETS.test(line) ? [`${file}:${i + 1}: ${line.trim()}`] : []);

// The site's scripts: everything under js/ and the scripts at the root (the service worker and its version).
const SCRIPTS = [
  ...listJsFiles("js"),
  ...fs.readdirSync(REPO_ROOT).filter((name) => name.endsWith(".js")),
].sort();

// Comments blanked at the same line breaks, so a reported line is the file's line.
const blankMatches = (text, re) => text.replace(re, (c) => c.replace(/[^\n]/g, " "));
// CSS has only block comments. codeView would take the `//` of an unquoted `url(https://…)` for a line comment and
// blank the rest of that line.
const withoutCssComments = (css) => blankMatches(css, /\/\*[\s\S]*?\*\//g);
// HTML comments, and the comments of inline scripts and styles (privacy.html sets its colours in a script, both pages
// have a <style>): a script's or a style's comment is not screen text.
const withoutHtmlComments = (html) => blankMatches(html, /<!--[\s\S]*?-->/g)
  .replace(/(<script\b[^>]*>)([\s\S]*?)(<\/script\b[^>]*>)/gi, (_, open, body, close) => open + codeView(body, { keepLiterals: true }) + close)
  .replace(/(<style\b[^>]*>)([\s\S]*?)(<\/style\b[^>]*>)/gi, (_, open, body, close) => open + withoutCssComments(body) + close);

test("codeView(keepLiterals): 주석만 지우고 문자열, 템플릿, 정규식의 글자는 남긴다", () => {
  const src = [
    'const a = "「가」"; // 「나」',
    "/* 「다」",
    "   「라」 */ const b = `「마」${c /* 「바」 */}「사」`;",
    "const d = '「아」', e = /「자」/;",
  ].join("\n");
  const view = codeView(src, { keepLiterals: true });
  assert.equal(view.length, src.length);
  assert.deepEqual(view.match(/[가-힣]/g), ["가", "마", "사", "아", "자"]);
  // 기본 보기는 문자열의 글자도 지운다. 두 보기가 같아지면 아래 검사가 아무것도 보지 않는다
  assert.equal(codeView(src).match(/[가-힣]/g), null);
});

test("화면의 글: js/와 루트의 스크립트는 주석 밖에 낫표가 없다", () => {
  assert.ok(SCRIPTS.includes("js/app/views.js") && SCRIPTS.includes("sw.js"), "스크립트 목록을 읽지 못했다");
  const found = SCRIPTS.flatMap((file) => cornerLines(file, codeView(read(file), { keepLiterals: true })));
  assert.deepEqual(found, [], "화면의 글에서 단추와 메뉴 이름은 작은따옴표(‘ ’)로 묶는다");
});

test("화면의 글: index.html과 privacy.html, js/licenses.html은 주석 밖에 낫표가 없다", () => {
  const html = read("index.html");
  assert.match(html, /<!--[\s\S]*?[「『][\s\S]*?-->/, "index.html의 주석에 낫표가 없으면 이 검사가 주석을 빼고 보는지 알 수 없다");
  const found = ["index.html", "privacy.html", "js/licenses.html"].flatMap((file) => cornerLines(file, withoutHtmlComments(read(file))));
  assert.deepEqual(found, [], "화면의 글에서 단추와 메뉴 이름은 작은따옴표(‘ ’)로 묶는다");
});

// The other files whose text reaches the screen: the install name and description, and CSS `content` (comments out).
test("화면의 글: manifest.webmanifest와 css/는 주석 밖에 낫표가 없다", () => {
  const styles = fs.readdirSync(path.join(REPO_ROOT, "css")).filter((name) => name.endsWith(".css")).map((name) => `css/${name}`);
  assert.ok(styles.includes("css/style.css"), "스타일 목록을 읽지 못했다");
  const found = [
    ...cornerLines("manifest.webmanifest", read("manifest.webmanifest")),
    ...styles.flatMap((file) => cornerLines(file, withoutCssComments(read(file)))),
  ];
  assert.deepEqual(found, [], "화면의 글에서 단추와 메뉴 이름은 작은따옴표(‘ ’)로 묶는다");
});
