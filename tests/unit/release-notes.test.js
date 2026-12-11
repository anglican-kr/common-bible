// ── Unit tests for js/app/release-notes.js ──────────────────────────────────
// Run with: node --test tests/unit/release-notes.test.js
//
// The update dialog's release notes (ADR-075 §3, §4). The module is a leaf ES module that touches nothing at load, so
// it is imported as is. Rendering takes the document as an argument; a small fake document below records what it
// builds and prints it back as tags, so the tests read what a user would see.
//
// Coverage:
//   - parseReleaseNotes: 실제 2.3.18 노트(요약 문단, ### 제목, 들여쓴 하위 목록, 굵게), 「전체 변경 내역」 줄 빼기, HTML은 글자,
//     `https:`만 링크, 맨 주소, 코드, 여러 줄 문단, 목록 항목의 이어지는 줄
//   - renderReleaseNotes: 요소로만 그린다(제목은 h3, 링크는 새 창)
//   - releaseNotesTags: dev는 pre-release 먼저, 운영은 정식 Release 먼저, 빌드 번호가 없으면 버전 하나, 버전이 없으면 없음
//   - fetchReleaseNotes: 첫 태그가 없으면 다음 태그, 모두 실패하면 null, 빈 본문은 없는 것, 시한이 지나면 null, 요청의 주소와 설정

import test from "node:test";
import assert from "node:assert/strict";

const { parseReleaseNotes, renderReleaseNotes, releaseNotesTags, fetchReleaseNotes, RELEASES_API } =
  await import("../../js/app/release-notes.js");

// 2.3.18의 GitHub Release 본문에서 줄인 것(구조는 그대로).
const NOTES_2_3_18 = [
  "오디오북을 다음 장으로 이어 듣고, 타이머로 멈출 수 있습니다.",
  "",
  "### 새 기능",
  "",
  "- 캘린더나 시작 화면에서 전례독서를 열면 해 지는 시각부터 저녁기도가 열립니다.",
  "  - 새벽 5시부터 아침기도,",
  "  - 해 질 때부터 저녁기도,",
  "- 설정의 ‘연속 재생’에서 끌 수 있습니다.",
  "",
  "### 알려진 문제",
  "",
  "- 느헤미야 7장의 오디오 파일은 아직 없습니다.",
  "",
  "**전체 변경 내역**: https://github.com/anglican-kr/common-bible/compare/2.3.17...2.3.18",
  "",
].join("\n");

/** @param {string} text */
const plain = (text) => ({ text });

test("parseReleaseNotes: 요약 문단, ### 제목, 들여쓴 하위 목록을 읽고 「전체 변경 내역」 줄은 뺀다", () => {
  assert.deepEqual(parseReleaseNotes(NOTES_2_3_18), [
    { type: "p", inline: [plain("오디오북을 다음 장으로 이어 듣고, 타이머로 멈출 수 있습니다.")] },
    { type: "h", inline: [plain("새 기능")] },
    {
      type: "ul",
      items: [
        {
          inline: [plain("캘린더나 시작 화면에서 전례독서를 열면 해 지는 시각부터 저녁기도가 열립니다.")],
          children: [{
            type: "ul",
            items: [
              { inline: [plain("새벽 5시부터 아침기도,")], children: [] },
              { inline: [plain("해 질 때부터 저녁기도,")], children: [] },
            ],
          }],
        },
        { inline: [plain("설정의 ‘연속 재생’에서 끌 수 있습니다.")], children: [] },
      ],
    },
    { type: "h", inline: [plain("알려진 문제")] },
    { type: "ul", items: [{ inline: [plain("느헤미야 7장의 오디오 파일은 아직 없습니다.")], children: [] }] },
  ]);
});

test("parseReleaseNotes: 원장이 없는 dev 빌드의 노트(## 제목, Full Changelog 줄, CRLF)도 읽는다", () => {
  const md = "## 변경 사항\r\n\r\n* 탭 바를 고쳤습니다.\r\n\r\n**Full Changelog**: https://github.com/a/b/compare/1...2\r\n";
  assert.deepEqual(parseReleaseNotes(md), [
    { type: "h", inline: [plain("변경 사항")] },
    { type: "ul", items: [{ inline: [plain("탭 바를 고쳤습니다.")], children: [] }] },
  ]);
});

test("parseReleaseNotes: 굵게, 코드, [글](https 주소), 맨 https 주소를 읽는다", () => {
  const [p] = parseReleaseNotes("**중요**: `bible-auto-update`를 [안내](https://example.org/a) 참고, https://example.org/b.");
  assert.deepEqual(p.inline, [
    { text: "중요", bold: true },
    plain(": "),
    { text: "bible-auto-update", code: true },
    plain("를 "),
    { text: "안내", href: "https://example.org/a" },
    plain(" 참고, "),
    { text: "https://example.org/b", href: "https://example.org/b" },
    plain("."),
  ]);
});

test("parseReleaseNotes: https가 아닌 링크는 링크가 되지 않는다(글은 남는다)", () => {
  const [p] = parseReleaseNotes("[누르기](javascript:alert(1)) [옛 주소](http://example.org) http://example.org/c");
  assert.ok(p.inline.every((part) => !("href" in part)), JSON.stringify(p.inline));
  assert.equal(p.inline.map((part) => part.text).join(""), "누르기 옛 주소 http://example.org/c");
});

test("parseReleaseNotes: 빗금 없이 쓴 https: 주소는 링크가 되지 않는다(같은 사이트 주소로 풀린다)", () => {
  const [p] = parseReleaseNotes("[보기](https:example.org) [하나](https:/example.org) [대문자](HTTPS://example.org/a)");
  assert.deepEqual(p.inline.filter((part) => "href" in part), [{ text: "대문자", href: "HTTPS://example.org/a" }]);
  assert.equal(p.inline.map((part) => part.text).join(""), "보기 하나 대문자");
});

test("parseReleaseNotes: HTML은 글자 그대로다", () => {
  const [p] = parseReleaseNotes("<img src=x onerror=alert(1)> <script>alert(1)</script>");
  assert.deepEqual(p.inline, [plain("<img src=x onerror=alert(1)> <script>alert(1)</script>")]);
});

test("parseReleaseNotes: 여러 줄 문단은 한 문단이고, 들여쓴 이어지는 줄은 그 목록 항목에 붙는다", () => {
  assert.deepEqual(parseReleaseNotes("첫 줄\n둘째 줄\n\n- 항목\n  이어지는 줄\n"), [
    { type: "p", inline: [plain("첫 줄 둘째 줄")] },
    { type: "ul", items: [{ inline: [plain("항목 이어지는 줄")], children: [] }] },
  ]);
});

test("parseReleaseNotes: 빈 노트는 블록이 없다", () => {
  assert.deepEqual(parseReleaseNotes(""), []);
  assert.deepEqual(parseReleaseNotes("\n\n**전체 변경 내역**: https://github.com/x\n"), []);
});

// ── renderReleaseNotes ──

/** A document that records what is built. `html()` prints a node back as tags with its attributes in order. */
function fakeDoc() {
  const node = (tag) => {
    const n = {
      tag, attrs: /** @type {[string, string][]} */ ([]), kids: /** @type {any[]} */ ([]),
      append(...more) { n.kids.push(...more); },
      setAttribute(k, v) { n.attrs.push([k, String(v)]); },
    };
    return n;
  };
  return {
    createDocumentFragment: () => node(null),
    createElement: (tag) => node(tag),
    createTextNode: (text) => ({ text }),
  };
}
function html(n) {
  if ("text" in n) return n.text;
  const inner = n.kids.map(html).join("");
  if (!n.tag) return inner;
  const attrs = n.attrs.map(([k, v]) => ` ${k}="${v}"`).join("");
  return `<${n.tag}${attrs}>${inner}</${n.tag}>`;
}

test("renderReleaseNotes: 제목은 h3, 목록은 ul과 li, 굵게는 strong, 코드는 code, 링크는 새 창의 a다", () => {
  const blocks = parseReleaseNotes("### 새 기능\n\n- **오디오** `x` [보기](https://example.org)\n  - 하위\n\n끝.");
  assert.equal(html(renderReleaseNotes(blocks, fakeDoc())),
    "<h3>새 기능</h3>"
    + "<ul><li><strong>오디오</strong> <code>x</code> "
    + "<a href=\"https://example.org\" target=\"_blank\" rel=\"noopener noreferrer\">보기</a>"
    + "<ul><li>하위</li></ul></li></ul>"
    + "<p>끝.</p>");
});

test("renderReleaseNotes: 글에 든 HTML은 글자 노드다", () => {
  const frag = renderReleaseNotes(parseReleaseNotes("<b>굵게</b>"), fakeDoc());
  assert.deepEqual(frag.kids[0].kids, [{ text: "<b>굵게</b>" }]);
});

// ── releaseNotesTags ──

test("releaseNotesTags: dev 호스트는 그 빌드의 pre-release를 먼저, 그다음 정식 Release", () => {
  assert.deepEqual(releaseNotesTags("2.3.19", 2, true), ["2.3.19.2", "2.3.19"]);
});

test("releaseNotesTags: 운영은 정식 Release를 먼저, 아직 없을 때를 위해 그 빌드의 pre-release", () => {
  assert.deepEqual(releaseNotesTags("2.3.19", 2, false), ["2.3.19", "2.3.19.2"]);
});

test("releaseNotesTags: 빌드 번호가 없거나 양의 정수가 아니면 버전 하나, 버전이 없으면 없음", () => {
  assert.deepEqual(releaseNotesTags("2.3.19", 0, true), ["2.3.19"]);
  assert.deepEqual(releaseNotesTags("2.3.19", 1.5, false), ["2.3.19"]);
  assert.deepEqual(releaseNotesTags("", 3, false), []);
});

// ── fetchReleaseNotes ──

/** @param {Record<string, { status: number, body?: unknown } | "hang" | "throw">} answers  by tag */
function fakeFetch(answers) {
  const calls = /** @type {{ url: string, init: RequestInit }[]} */ ([]);
  const fetch = (url, init) => {
    calls.push({ url, init });
    const tag = decodeURIComponent(url.slice(RELEASES_API.length));
    const a = answers[tag] ?? { status: 404 };
    if (a === "throw") return Promise.reject(new TypeError("Failed to fetch"));
    if (a === "hang") {
      return new Promise((_, reject) => init.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
    }
    return Promise.resolve({ ok: a.status === 200, status: a.status, json: async () => ({ body: a.body }) });
  };
  return { fetch, calls };
}

test("fetchReleaseNotes: 첫 태그가 없으면(404) 다음 태그의 본문을 돌려준다", async () => {
  const { fetch, calls } = fakeFetch({ "2.3.19.2": { status: 200, body: "### 새 기능" } });
  assert.equal(await fetchReleaseNotes(["2.3.19", "2.3.19.2"], { fetch }), "### 새 기능");
  assert.deepEqual(calls.map((c) => c.url), [`${RELEASES_API}2.3.19`, `${RELEASES_API}2.3.19.2`]);
});

test("fetchReleaseNotes: GitHub API의 tags 주소를 쿠키와 리퍼러 없이 요청한다", async () => {
  const { fetch, calls } = fakeFetch({ "2.3.19": { status: 200, body: "x" } });
  await fetchReleaseNotes(["2.3.19"], { fetch });
  assert.equal(RELEASES_API, "https://api.github.com/repos/anglican-kr/common-bible/releases/tags/");
  assert.equal(calls[0].init.credentials, "omit");
  assert.equal(calls[0].init.referrerPolicy, "no-referrer");
});

test("fetchReleaseNotes: 모두 실패하면(요청 한도 403, 네트워크 오류, 빈 본문) null", async () => {
  const { fetch } = fakeFetch({ a: { status: 403 }, b: "throw", c: { status: 200, body: "  " }, d: { status: 200, body: null } });
  assert.equal(await fetchReleaseNotes(["a", "b", "c", "d"], { fetch }), null);
  assert.equal(await fetchReleaseNotes([], { fetch }), null);
});

test("fetchReleaseNotes: 시한이 지나면 남은 태그를 묻지 않고 null", async () => {
  const { fetch, calls } = fakeFetch({ a: "hang", b: { status: 200, body: "늦음" } });
  assert.equal(await fetchReleaseNotes(["a", "b"], { fetch, timeoutMs: 20 }), null);
  assert.equal(calls.length, 1);
});
