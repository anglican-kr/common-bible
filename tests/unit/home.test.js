// ── js/app/home.js: 홈의 순수 함수(ADR-090 §5, §6) ──
// Run with: node --test tests/unit/home.test.js
//
// Runs the HOME_MODEL block in node:vm next to reading-progress.js's READING_CALC block, so the reading places use the
// real reading rules (ADR-069 §4). Same BEGIN/END marker slice approach as reading-progress.test.js.

import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HOME = fs.readFileSync(path.resolve(__dirname, "../../js/app/home.js"), "utf8");
const PROGRESS = fs.readFileSync(path.resolve(__dirname, "../../js/app/reading-progress.js"), "utf8");
const BOOKMARK_CORE = fs.readFileSync(path.resolve(__dirname, "../../js/app/bookmark-core.js"), "utf8");
const VIEWS = fs.readFileSync(path.resolve(__dirname, "../../js/app/views.js"), "utf8");
const OFFICE_LOG = fs.readFileSync(path.resolve(__dirname, "../../js/app/office-log.js"), "utf8");

function extractBlock(name, source) {
  const begin = `// ── BEGIN ${name} ──`;
  const end = `// ── END ${name} ──`;
  const startIdx = source.indexOf(begin);
  const endIdx = source.indexOf(end);
  if (startIdx < 0 || endIdx < 0) throw new Error(`marker block ${name} not found`);
  return source.slice(startIdx, endIdx + end.length);
}

/** `_walkBookmarks`, cut out of bookmark-core.js by its function text (the module has no block around it). */
function walkSource() {
  const start = BOOKMARK_CORE.indexOf("function _walkBookmarks(");
  const end = BOOKMARK_CORE.indexOf("\n}\n", start);
  return BOOKMARK_CORE.slice(start, end + 3);
}

const ctx = { Object, Array, Number, String, Math, Infinity, JSON, Map, Date, console };
vm.createContext(ctx);
// prayerHref reads officeDayOf (office-log.js) and toKey (season.js); toKey is the same "YYYY-MM-DD" key builder.
const TO_KEY = 'function toKey(y, m, d) { return String(y).padStart(4, "0") + "-" + String(m).padStart(2, "0") + "-" + String(d).padStart(2, "0"); }';
vm.runInContext(`${extractBlock("READING_CALC", PROGRESS)}\n${walkSource()}\n${extractBlock("OFFICE_LOG", OFFICE_LOG)}\n${extractBlock("PIECE_SPACE", VIEWS)}\n${TO_KEY}\n${extractBlock("HOME_MODEL", HOME)}
  this.fns = { homeDateLabel, greetingOf, josaOf, saintNameOf, prayerLabel, prayerPath, prayerHref, lastReadTimes, placeCards, recentBookmarks,
    bookmarkSnippet, placesKey, bookmarksKey, _walkBookmarks };`, ctx, { filename: "home.js" });
const F = ctx.fns;
const plain = (v) => JSON.parse(JSON.stringify(v));

const BOOKS = [
  { id: "gen", name_ko: "창세기", division: "old_testament", chapter_count: 50 },
  { id: "ps", name_ko: "시편", division: "old_testament", chapter_count: 150 },
  { id: "sir", name_ko: "집회서", division: "deuterocanon", chapter_count: 51, has_prologue: true },
  { id: "matt", name_ko: "마태오의 복음서", division: "new_testament", chapter_count: 28 },
  { id: "lps", name_ko: "전례시편", division: "liturgical", chapter_count: 150 },
];

test("homeDateLabel: 「12월 23일 수요일」", () => {
  assert.equal(F.homeDateLabel(new Date(2026, 11, 23, 9)), "12월 23일 수요일");
  assert.equal(F.homeDateLabel(new Date(2027, 0, 3, 23)), "1월 3일 일요일");
});

test("greetingOf: 세례명, 없으면 앱 안의 이름, 둘 다 없으면 앱의 이름(ADR-094 §7)", () => {
  assert.equal(F.greetingOf("요한", "Via Media", "홍길동"), "주님께서 요한과 함께", "세례명이 앞선다");
  assert.equal(F.greetingOf("", "Via Media", "홍길동"), "주님께서 홍길동과 함께");
  assert.equal(F.greetingOf("", "Via Media", ""), "Via Media");
  assert.equal(F.greetingOf("  ", "Via Media", " "), "Via Media", "공백만 있으면 이름이 없다");
});

test("greetingOf: 「주님께서 ○○과 함께」이고 「님」과 문장 부호가 없다. 조사는 끝소리로 고른다(ADR-090 §5)", () => {
  assert.equal(F.greetingOf("마리아", "Via Media"), "주님께서 마리아와 함께");
  assert.equal(F.greetingOf("Joshua Kim", "Via Media"), "주님께서 Joshua Kim과 함께");
  assert.equal(F.greetingOf(" 요한 ", "Via Media"), "주님께서 요한과 함께", "앞뒤 공백은 지운다");
  assert.equal(F.greetingOf("", "Via Media"), "Via Media");
});

test("josaOf: 한글 음절은 받침으로 고른다(ADR-090 §5)", () => {
  assert.equal(F.josaOf("요한"), "과", "받침 ㄴ");
  assert.equal(F.josaOf("마리아"), "와", "받침 없음");
  assert.equal(F.josaOf("바실"), "과", "ㄹ 받침도 「과」");
  assert.equal(F.josaOf("가"), "와", "음절 범위의 처음");
  assert.equal(F.josaOf("힣"), "과", "음절 범위의 끝");
  assert.equal(F.josaOf("김 요셉"), "과", "띄어 쓴 이름은 끝 글자만 본다");
  assert.equal(F.josaOf("\u1100\u1161\u11a8"), "과", "풀어 쓴 낱자(ㄱ+ㅏ+ㄱ)도 「각」으로 합쳐 본다");
});

test("josaOf: 로마자는 끝소리를 짐작한다(ADR-090 §5)", () => {
  // 끝이 l, m, n, ng
  for (const n of ["Paul", "William", "John", "Hong", "Joshua Kim"]) assert.equal(F.josaOf(n), "과", n);
  // 소리 나지 않는 e 앞이 l, m, n
  for (const n of ["Jane", "Anne", "Michelle", "Jerome"]) assert.equal(F.josaOf(n), "과", n);
  // 모음(y 포함)
  for (const n of ["Maria", "Joshua", "Lee", "Chloe", "Mary", "Lucy"]) assert.equal(F.josaOf(n), "와", n);
  // 그 밖의 자음과 그 밖의 e
  for (const n of ["David", "Peter", "James", "Grace", "Luke", "Clare"]) assert.equal(F.josaOf(n), "와", n);
  // 알고 받아들인 오류: 철자로 알 수 없는 받침
  assert.equal(F.josaOf("Jacob"), "와", "제이컵이지만 「와」");
});

test("josaOf: 로마자는 대소문자와 발음 구별 부호를 가리지 않는다", () => {
  assert.equal(F.josaOf("JOHN"), "과");
  assert.equal(F.josaOf("ＪＯＨＮ"), "과", "전각 글자");
  assert.equal(F.josaOf("José"), "와", "é는 e(끝이 모음)");
  assert.equal(F.josaOf("Jose\u0301"), "와", "풀어 쓴 é");
  assert.equal(F.josaOf("Ana Belén"), "과", "é를 떼면 n");
});

test("josaOf: 숫자는 한국어로 읽은 소리로 고른다(ADR-090 §5)", () => {
  const want = ["과", "과", "와", "과", "와", "와", "과", "과", "과", "와"];
  for (let d = 0; d < 10; d++) assert.equal(F.josaOf(`요셉${d}`), want[d], String(d));
  assert.equal(F.josaOf("Joseph 10"), "과", "여러 자리 수는 끝자리(십)");
  assert.equal(F.josaOf("요셉２"), "와", "전각 숫자");
});

test("josaOf: 끝의 문장 부호, 기호, 그림 문자는 건너뛰고, 다른 문자 체계와 빈 이름은 「와」(PM이 정한 처음 값)", () => {
  assert.equal(F.josaOf("요한 (홍길동)"), "과", "닫는 괄호를 건너뛰어 「동」");
  assert.equal(F.josaOf("Joshua K."), "와", "마침표를 건너뛰어 K");
  assert.equal(F.josaOf("요한🙏"), "과", "그림 문자를 건너뛴다");
  assert.equal(F.josaOf("마리아 👨‍👩‍👧"), "와", "이어 붙인 그림 문자도 건너뛴다");
  assert.equal(F.josaOf("李"), "와", "한자");
  assert.equal(F.josaOf("さくら"), "와", "가나");
  assert.equal(F.josaOf("Иван"), "와", "키릴 문자");
  assert.equal(F.josaOf("요ㅎ"), "와", "한글 낱자");
  assert.equal(F.josaOf("🙏"), "와", "읽을 글자가 없다");
  assert.equal(F.josaOf(""), "와", "빈 이름");
});

test("saintNameOf: 세례명으로 고른 성인의 이름, 이름이 비면 호칭의 괄호 앞, 없거나 표가 깨졌으면 빈 문자열", () => {
  const table = { saints: [
    { id: "a1", name: "그레고리", title: "대 그레고리(로마의 주교, 604년)" },
    { id: "b2", name: "", title: "니니안(갈로웨이의 주교, 432년경)" },
    null,
  ] };
  assert.equal(F.saintNameOf(table, "a1"), "그레고리");
  assert.equal(F.saintNameOf(table, "b2"), "니니안");
  assert.equal(F.saintNameOf(table, "zz"), "");
  assert.equal(F.saintNameOf(table, ""), "");
  assert.equal(F.saintNameOf({ saints: "x" }, "a1"), "");
  assert.equal(F.saintNameOf(null, "a1"), "");
});

test("prayerLabel: 감사성찬례는 독서만이면 「감사성찬례 독서」, 예식문 전체면 「감사성찬례」(ADR-090 §6)", () => {
  assert.equal(F.prayerLabel("eucharist", false), "감사성찬례 독서");
  assert.equal(F.prayerLabel("eucharist", true), "감사성찬례");
  assert.deepEqual(["morning", "midday", "evening", "compline"].map((t) => F.prayerLabel(t, false)), ["아침기도", "낮기도", "저녁기도", "밤기도"]);
});

test("prayerPath: 오늘의 그 탭 주소이고 형식은 설정을 따른다 — calendar.js lectionaryPathOf와 같은 쿼리", () => {
  assert.equal(F.prayerPath("eucharist", "readings"), "/lectionary");
  assert.equal(F.prayerPath("eucharist", "rite"), "/lectionary?rite=1");
  assert.equal(F.prayerPath("eucharist", "weekly"), "/lectionary?rite=1");
  assert.equal(F.prayerPath("morning", "readings"), "/lectionary?office=morning");
  assert.equal(F.prayerPath("morning", "rite"), "/lectionary?office=morning&rite=1");
  assert.equal(F.prayerPath("evening", "weekly"), "/lectionary?office=evening&rite=1&canticles=1");
  assert.equal(F.prayerPath("midday", "readings"), "/lectionary?office=midday");
  assert.equal(F.prayerPath("compline", "weekly"), "/lectionary?office=compline");
});

test("prayerPath: 날짜를 주면 그날의 주소다", () => {
  assert.equal(F.prayerPath("compline", "rite", "2026-12-24"), "/lectionary/2026-12-24?office=compline");
  assert.equal(F.prayerPath("eucharist", "rite", "2026-12-24"), "/lectionary/2026-12-24?rite=1");
  assert.equal(F.prayerPath("evening", "weekly", "2026-12-24"), "/lectionary/2026-12-24?office=evening&rite=1&canticles=1");
  assert.equal(F.prayerPath("eucharist", "readings", null), "/lectionary");
});

test("prayerHref: 0시부터 5시 전의 밤기도는 전날의 날짜를 적고, 그 밖은 날짜 없는 오늘의 주소 — 이슈 #1187", () => {
  const at = (y, mo, d, h, mi) => new Date(y, mo - 1, d, h, mi);
  assert.equal(F.prayerHref("compline", "rite", at(2026, 12, 25, 1, 6)), "/lectionary/2026-12-24?office=compline");
  assert.equal(F.prayerHref("compline", "rite", at(2026, 12, 25, 0, 0)), "/lectionary/2026-12-24?office=compline");
  assert.equal(F.prayerHref("compline", "rite", at(2026, 12, 25, 4, 59)), "/lectionary/2026-12-24?office=compline");
  assert.equal(F.prayerHref("compline", "rite", at(2026, 12, 25, 5, 0)), "/lectionary?office=compline");
  assert.equal(F.prayerHref("compline", "rite", at(2026, 12, 25, 21, 0)), "/lectionary?office=compline");
  assert.equal(F.prayerHref("compline", "rite", at(2027, 1, 1, 0, 30)), "/lectionary/2026-12-31?office=compline");
  // 자정이 지난 다른 기도는 새 날이다
  assert.equal(F.prayerHref("morning", "rite", at(2026, 12, 25, 0, 30)), "/lectionary?office=morning&rite=1");
  assert.equal(F.prayerHref("eucharist", "readings", at(2026, 12, 25, 0, 30)), "/lectionary");
});


test("placeCards: 마지막에 읽은 책이 먼저, 그다음 읽은 때가 늦은 책, 때가 없는 책은 성서의 차례(ADR-090 §5)", () => {
  const reading = {
    counts: { d1: { gen: [1, 1, 1], ps: [1], matt: [1, 1] } },
    partial: { sir: { 2: { r: 0, n: 3, v: 7 } } },
    log: [[100, "gen", 1, 60], [300, "matt", 1, 60], [200, "ps", 1, 60], [50, "matt", 2, 60]],
  };
  const cards = F.placeCards(BOOKS, reading, { bookId: "ps", chapter: 1, verse: 3 });
  assert.deepEqual(plain(cards.map((c) => c.book.id)), ["ps", "matt", "gen", "sir"]);
  assert.deepEqual(plain(cards.map((c) => [c.chapter, c.href])), [
    [2, "/ps/2"], [3, "/matt/3"], [4, "/gen/4"], [1, "/sir/1"],
  ]);
  // 이번 회차에 읽은 장의 비율
  assert.equal(cards[2].read, 3 / 50);
  assert.equal(cards[1].read, 2 / 28);
  assert.equal(cards[3].read, 0);
});

test("placeCards: 기록이 없어도 마지막에 읽은 책은 이어읽기의 장으로 간다. 전례시편은 넣지 않는다", () => {
  const cards = F.placeCards(BOOKS, {}, { bookId: "matt", chapter: 5, verse: 2 });
  assert.deepEqual(plain(cards.map((c) => [c.book.id, c.chapter, c.href])), [["matt", 5, "/matt/5?resume=1"]]);
  const prologue = F.placeCards(BOOKS, {}, { bookId: "sir", chapter: "prologue", verse: null });
  assert.deepEqual(plain(prologue.map((c) => [c.book.id, c.chapter, c.href])), [["sir", "prologue", "/sir/prologue?resume=1"]]);
  assert.deepEqual(plain(F.placeCards(BOOKS, { counts: { d1: { lps: [1] } } }, { bookId: "lps", chapter: 23, verse: null })), []);
  assert.deepEqual(plain(F.placeCards(BOOKS, {}, null)), []);
});

test("lastReadTimes: 책마다 가장 늦은 때이고 깨진 줄은 건너뛴다", () => {
  const times = F.lastReadTimes({ log: [[5, "gen", 1, 1], [9, "gen", 2, 1], ["x", "ps", 1, 1], [3, 7, 1, 1], null, [Infinity, "ps", 1, 1]] });
  assert.deepEqual([...times], [["gen", 9]]);
  assert.equal(F.lastReadTimes({ log: "x" }).size, 0);
});

test("recentBookmarks: 폴더 안까지 저장한 때가 늦은 셋, 때가 같으면 목록의 차례", () => {
  const tree = [
    { id: "a", type: "bookmark", bookId: "gen", chapter: 1, verseSpec: "1", createdAt: 10 },
    { id: "f", type: "folder", name: "폴더", children: [
      { id: "b", type: "bookmark", bookId: "ps", chapter: 23, verseSpec: "1-4", createdAt: 30 },
      { id: "c", type: "bookmark", bookId: "isa", chapter: 40, verseSpec: "31", createdAt: 20 },
    ] },
    { id: "d", type: "bookmark", bookId: "john", chapter: 3, verseSpec: "16", createdAt: 20 },
    { id: "e", type: "bookmark", createdAt: 99 },   // 책과 장이 없는 항목은 넣지 않는다
  ];
  assert.deepEqual(plain(F.recentBookmarks(tree, F._walkBookmarks, 3).map((b) => b.id)), ["b", "c", "d"]);
  assert.deepEqual(plain(F.recentBookmarks([], F._walkBookmarks, 3)), []);
});

test("bookmarkSnippet: 첫 절의 글이고 단락 기호는 뺀다. 장 전체는 1절, 없는 절은 빈 문자열", () => {
  const data = { verses: [
    { number: 1, segments: [{ type: "prose", text: "¶ 한처음에 하느님께서" }, { type: "prose", text: "하늘과 땅을 지어내셨다." }] },
    { number: 2, segments: [{ type: "prose", text: "땅은 아직" }] },
  ] };
  assert.equal(F.bookmarkSnippet(data, "1-2"), "한처음에 하느님께서 하늘과 땅을 지어내셨다.");
  assert.equal(F.bookmarkSnippet(data, "2,4"), "땅은 아직");
  assert.equal(F.bookmarkSnippet(data, "all"), "한처음에 하느님께서 하늘과 땅을 지어내셨다.");
  assert.equal(F.bookmarkSnippet(data, "9"), "");
  assert.equal(F.bookmarkSnippet({}, "1"), "");
  const inside = { verses: [{ number: 16, segments: [{ type: "prose", text: "¶ 네 집안이나 돌보아라.”¶ 그리하여 이스라엘 백성은" }] }] };
  assert.equal(F.bookmarkSnippet(inside, "16"), "네 집안이나 돌보아라.” 그리하여 이스라엘 백성은");
});

// 마태 5:31. 인용으로 나뉜 조각은 장 화면처럼 잇는다(views.js `verseText`). 조각마다 공백을 넣어 「‘ 누구든지」가 되었다(2026-12-30까지)
test("bookmarkSnippet: 인용으로 나뉜 절은 따옴표와 안의 글을 붙인다", () => {
  const data = { verses: [{ number: 31, segments: [
    { type: "prose", text: "¶“또한 ‘" }, { type: "prose", text: "누구든지 이혼장을 써주어라.", cite: "신명 24:1" },
    { type: "prose", text: "’ 하신 말씀이 있다." }] }] };
  assert.equal(F.bookmarkSnippet(data, "31"), "“또한 ‘누구든지 이혼장을 써주어라.’ 하신 말씀이 있다.");
});

// 잠언 5장은 6:22를, 다니 3장은 그리스어 추가 본문을 같은 번호의 제 절보다 앞에 싣는다
test("bookmarkSnippet: 번호가 같으면 그 장의 절이 옮겨 실린 절과 그리스어 추가 본문보다 먼저다", () => {
  const seg = (/** @type {string} */ text) => [{ type: "prose", text }];
  const data = { verses: [
    { number: 22, chapter_ref: 6, segments: seg("옮겨 실린 절") }, { number: 22, segments: seg("제 절") },
    { number: 24, lxx_only: true, segments: seg("추가 본문") }, { number: 24, alt_ref: 91, segments: seg("히브리 본문") },
    { number: 50, lxx_only: true, segments: seg("추가 본문만") }] };
  assert.equal(F.bookmarkSnippet(data, "22"), "제 절");
  assert.equal(F.bookmarkSnippet(data, "24"), "히브리 본문");
  assert.equal(F.bookmarkSnippet(data, "50"), "추가 본문만");   // 추가 본문만 골라 저장한 북마크
});

test("placesKey: 책, 장, 가는 곳, 읽은 비율 가운데 하나라도 다르면 열쇠가 다르다(#1223)", () => {
  const card = { book: { id: "john", name_ko: "요한의 복음서" }, chapter: 3, href: "/john/3?resume=1", read: 0.5 };
  const key = F.placesKey([card]);
  assert.equal(F.placesKey([{ ...card, book: { ...card.book } }]), key);   // 같은 값의 새 객체는 같은 열쇠
  for (const change of [{ chapter: 4 }, { href: "/john/4" }, { read: 0.6 }, { book: { id: "mark" } }]) {
    assert.notEqual(F.placesKey([{ ...card, ...change }]), key, JSON.stringify(change));
  }
  assert.notEqual(F.placesKey([]), key);
  assert.notEqual(F.placesKey([card, card]), key);
});

test("bookmarksKey: 북마크, 이름, 가는 곳, 장, 절의 범위와 차례가 같으면 같은 열쇠(#1223)", () => {
  const row = (id, label, verseSpec = "1") => ({ bm: { id, bookId: "gen", chapter: 1, verseSpec, createdAt: 5 }, label, href: `/gen/1/${verseSpec}` });
  const key = F.bookmarksKey([row("a", "창세 1"), row("b", "창세 2")]);
  assert.equal(F.bookmarksKey([row("a", "창세 1"), row("b", "창세 2")]), key);
  assert.notEqual(F.bookmarksKey([row("b", "창세 2"), row("a", "창세 1")]), key);   // 차례
  assert.notEqual(F.bookmarksKey([row("a", "새 이름"), row("b", "창세 2")]), key);   // 이름 바꾸기
  assert.notEqual(F.bookmarksKey([row("a", "창세 1", "2"), row("b", "창세 2")]), key);   // 범위 바꾸기: 본문 한 줄이 달라진다
  assert.notEqual(F.bookmarksKey([row("a", "창세 1")]), key);
  assert.equal(F.bookmarksKey([]), "[]");
});
