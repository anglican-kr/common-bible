// Unit tests for js/app/fonts.js: the screen text the sliced screen font gets ahead of time (ADR-101 §7).
// Run with: node --test tests/unit/fonts.test.js
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { uiChars, htmlText } from "./ui-chars.js";

const SRC = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../js/app/fonts.js"), "utf8");

test("UI_CHARS는 앱의 화면 글(js/의 문자열과 index.html)의 한글을 모두 담는다 — 빠졌으면 `node tests/unit/ui-chars.js`의 출력으로 바꾼다", () => {
  const constant = SRC.match(/const UI_CHARS = "([^"]*)";/)?.[1] ?? "";
  const missing = [...uiChars()].filter((c) => !constant.includes(c));
  assert.deepEqual(missing, []);
});

test("본문 글꼴을 기다리는 한도는 0.8초다(사용자 결정 2026-12-23)", () => {
  assert.match(SRC, /const BODY_FONT_WAIT_MS = 800;/);
});

test("htmlText: 브라우저가 보이는 글만 남긴다 — script 안의 「<!--」는 주석이 아니고, 건너뛴 자리에서 주석이나 태그가 다시 생기지 않는다", () => {
  const han = (/** @type {string} */ html) => (htmlText(html).match(/[가-힣]+/g) ?? []).join(",");
  // 주석을 먼저 지우던 치환은 script 안의 「<!--」부터 다음 주석의 끝까지 지워, 그 사이의 보이는 글(「가」)을 뺐다
  assert.equal(han("<script>var a = '<!--';</script>가<!-- c -->나"), "가나");
  // CodeQL 경고 26, 27의 입력: 한 번 지운 자리에서 「<script」나 「<!--」가 다시 생기지 않는다. 브라우저도 「<scr<script>」를 이름이
  // 「scr<script」인 태그로, 「<!<!-- a -->」를 「>」에서 끝나는 주석으로 읽어 그 뒤의 글을 보인다
  assert.equal(han("<scr<script>x</script>ipt>숨김()</script>보임"), "숨김,보임");
  assert.equal(han("<!<!-- a -->-- x > 주석 -->보임"), "주석,보임");
  // 보통의 문서: 태그는 띄어쓰기 하나, 대문자 태그와 속성이 있는 script도 건너뛴다
  assert.equal(htmlText('<p>가<b>나</b></p><!-- 다 --><SCRIPT type="module">라</SCRIPT><style>마{}</style>바'), " 가 나    바");
  // 닫히지 않은 주석과 블록은 끝까지다
  assert.equal(htmlText("가<!-- 나"), "가");
  assert.equal(htmlText("가<script>나"), "가 ");
});
