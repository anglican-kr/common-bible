"use strict";

// Unit tests for js/app/routing.js — the pure PARSE_PATH block (parsePath).
// parsePath turns location.pathname/search into a route descriptor with no DOM
// or history side effects, so it slices cleanly into a bare vm. The real
// verse-spec VERSE_SPEC block (parseVerseSpec / selectedVersesToSpec /
// isWellFormedSpec) is loaded alongside so the multi-segment deep-link branch
// is exercised faithfully rather than against a stub. Harness mirrors
// tests/unit/views.test.js.
// The PAGE_VIEW block (trackPageView / flushPageViews) runs over the real
// js/app/masked-address.js and gtag-init.js in the same vm: gtag-init.js's `gtag`
// queues commands on dataLayer, which the tests read, and masked-address.js's
// `pageViewAddress` is what routing.js imports.

const test = require("node:test");
const assert = require("node:assert");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const ROUTING_PATH = path.resolve(__dirname, "../../js/app/routing.js");
const ROUTING_SOURCE = fs.readFileSync(ROUTING_PATH, "utf8");
const VERSE_SPEC_PATH = path.resolve(__dirname, "../../js/app/verse-spec.js");
const VERSE_SPEC_SOURCE = fs.readFileSync(VERSE_SPEC_PATH, "utf8");

/** Slice a `// ── BEGIN NAME ── … // ── END NAME ──` block out of a source. */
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

// ── parsePath loader ─────────────────────────────────────────────────────────
// Builds a context whose `location` is mutable so each test can point at a
// different URL without rebuilding the vm. DIVISION_LABELS carries the real
// division ids so a single-segment division resolves differently from a book.

function loadParsePath() {
  const locationStub = { pathname: "/", search: "" };
  const ctx = {
    Promise, Object, Array, Set, Map, JSON, console, Error, Math, RegExp,
    String, Number, parseInt, parseFloat, isFinite, decodeURIComponent,
    URLSearchParams,
    location: locationStub,
  };
  vm.createContext(ctx);
  const prelude = `
    const DIVISION_LABELS = {
      old_testament: "구약",
      deuterocanon: "외경",
      new_testament: "신약",
    };
  `;
  vm.runInContext(
    prelude
      + extractBlock("VERSE_SPEC", VERSE_SPEC_SOURCE, "verse-spec.js")
      + extractBlock("PARSE_PATH", ROUTING_SOURCE, "routing.js"),
    ctx,
    { filename: "routing.js" },
  );
  return {
    /** @param {string} pathname @param {string} [search] */
    parse(pathname, search = "") {
      locationStub.pathname = pathname;
      locationStub.search = search;
      return ctx.parsePath();
    },
  };
}

const { parse } = loadParsePath();

// ── root + tab destinations ──

test("parsePath: 루트('/')는 홈(ADR-090 §2)", () => {
  assert.deepEqual(parse("/"), { view: "home" });
});

test("parsePath: 빈 pathname(슬래시 없음)도 홈", () => {
  assert.deepEqual(parse(""), { view: "home" });
});

test("parsePath: /bookmarks → bookmarks 뷰", () => {
  assert.deepEqual(parse("/bookmarks"), { view: "bookmarks" });
});

test("parsePath: /settings → settings 뷰", () => {
  assert.deepEqual(parse("/settings"), { view: "settings" });
});

test("parsePath: /churches는 찾기 화면, /churches/<식별자>는 성당 화면이다(ADR-111 §8)", () => {
  assert.deepEqual(parse("/churches"), { view: "churches", churchId: null });
  assert.deepEqual(parse("/churches/aaaaaa"), { view: "churches", churchId: "aaaaaa" });
  assert.deepEqual(parse("/churches/a%20b"), { view: "churches", churchId: "a b" });
  // 식별자 뒤에 경로가 더 있거나 비었으면 찾기 화면이다. 깨진 이스케이프는 원문이다
  assert.deepEqual(parse("/churches/aaaaaa/x"), { view: "churches", churchId: null });
  assert.deepEqual(parse("/churches/"), { view: "churches", churchId: null });
  assert.deepEqual(parse("/churches/%E0"), { view: "churches", churchId: "%E0" });
});

// ── search route ──

test("parsePath: /search 빈 쿼리는 기본값(page 1, filterBooks [], group null, book null)", () => {
  assert.deepEqual(parse("/search"), {
    view: "search", query: "", page: 1, filterBooks: [], group: null, book: null,
  });
});

test("parsePath: /search book은 고른 책 알약이고 빈 값은 null(ADR-049 §2)", () => {
  assert.strictEqual(parse("/search", "?q=사랑&in=luke&in=john&book=john").book, "john");
  assert.strictEqual(parse("/search", "?q=사랑&in=luke&book=").book, null);
});

test("parsePath: /search group은 전례일 알약만 읽고 나머지 값은 null(ADR-044 §1)", () => {
  assert.strictEqual(parse("/search", "?q=베드로&group=lectionary").group, "lectionary");
  assert.strictEqual(parse("/search", "?q=베드로&group=bible").group, null);
  assert.strictEqual(parse("/search", "?q=베드로&group=").group, null);
});

test("parsePath: /search 쿼리·페이지·in 스코프 파싱", () => {
  const r = parse("/search", "?q=사랑&page=3&in=john&in=mark");
  assert.equal(r.view, "search");
  assert.equal(r.query, "사랑");
  assert.equal(r.page, 3);
  assert.deepEqual(r.filterBooks, ["john", "mark"]);
});

test("parsePath: /search page가 비정상이면 1로 폴백", () => {
  assert.equal(parse("/search", "?page=abc").page, 1);
  assert.equal(parse("/search", "?page=0").page, 1);
});

test("parsePath: /search in의 빈 값은 걸러짐", () => {
  assert.deepEqual(parse("/search", "?in=&in=john").filterBooks, ["john"]);
});

// ── bookmark-read route (ADR-035) ──

test("parsePath: /read → bookmark-read, folderId null", () => {
  assert.deepEqual(parse("/read"), { view: "bookmark-read", folderId: null });
});

test("parsePath: /read/<id> → folderId 디코드", () => {
  assert.deepEqual(parse("/read/abc123"),
    { view: "bookmark-read", folderId: "abc123" });
});

test("parsePath: /read/<깨진 퍼센트 이스케이프>는 throw 하지 않고 원문을 folderId 로 — 뷰가 「읽을 북마크가 없습니다」(PR #348 리뷰)", () => {
  // parsePath 는 route() 의 try 밖에서 돈다 — 여기서 throw 하면 런치 화면이 걷히지 않는다(known-issues §6 이던 것).
  assert.deepEqual(parse("/read/%E0%A4%A"), { view: "bookmark-read", folderId: "%E0%A4%A" });
});

test("parsePath: /read/<id> percent-encoding 디코드", () => {
  assert.equal(parse("/read/a%20b").folderId, "a b");
});

// ── lectionary route (ADR-038 §3) ──

test("parsePath: /lectionary → lectionary 뷰, date null(오늘), 상태 전부 null", () => {
  assert.deepEqual(parse("/lectionary"), {
    view: "lectionary", date: null, slug: null, from: null, obs: null, track: null, set: null, collect: null, office: null,
  });
});

test("parsePath: /lectionary/YYYY-MM-DD + 쿼리 네 키 파싱", () => {
  const r = parse("/lectionary/2026-04-05", "?obs=grid:easter-1-sunday&track=2&set=2&collect=3");
  assert.deepEqual(r, {
    view: "lectionary", date: "2026-04-05", slug: null, from: null, obs: "grid:easter-1-sunday", track: 2, set: 2, collect: 3, office: null,
  });
});

test("parsePath: 아침기도와 저녁기도 탭의 rite=1은 예식문 전체이고, 다른 값이나 감사성찬례 탭에서는 없다(ADR-059 §1)", () => {
  assert.equal(parse("/lectionary/2026-11-26", "?office=evening&rite=1").rite, true);
  assert.equal(parse("/lectionary", "?office=morning&rite=1").rite, true, "오늘의 주소에도 붙는다");
  assert.equal(parse("/lectionary/2026-11-26", "?office=evening&rite=1&collect=2").collect, 2, "본기도 대체안과 함께 쓴다");
  for (const q of ["?office=evening", "?office=evening&rite=0", "?office=evening&rite=true", "?office=evening&rite="]) {
    assert.equal("rite" in parse("/lectionary/2026-11-26", q), false, q);
  }
  // 감사성찬례 탭(`office`가 없거나 다른 값)의 rite=1은 감사성찬례 예식문이다(ADR-086 §1)
  for (const q of ["?rite=1", "?office=noon&rite=1"]) assert.equal(parse("/lectionary/2026-11-26", q).rite, true, q);
  assert.equal("rite" in parse("/lectionary/d/advent-1-mon-B-t1-s1", "?office=morning&rite=1"), false, "보조 주소는 탭을 읽지 않는다");
});

test("eucharist tab reads rite and picks", () => {
  const r = parse("/lectionary/2026-12-20", "?rite=1&form=2&ep=3");
  assert.equal(r.rite, true);
  assert.equal(r.office, null);
  // 값은 vm 컨텍스트의 객체라 펼쳐서 비교한다
  assert.deepStrictEqual({ ...r.eucharistPicks }, { form: 2, ep: 3 });
  // 이름 전부를 읽는다. 전례일, 트랙, 세트, 본기도 번호와 함께 쓴다
  // 기원송가(`kyrie`)와 2형식의 거룩하시다(`sanctus`)는 칩이 없어 읽지 않는다(ADR-086 §1, 2026-12-16)
  const names = ["form", "creed", "intercession", "ep", "acclamation", "decalogue", "veneration", "litany", "vigil", "alleluia", "preface"];
  const all = parse("/lectionary", `?obs=x&track=2&set=2&collect=3&rite=1&${names.map((k, i) => `${k}=${i + 1}`).join("&")}`);
  assert.deepStrictEqual({ ...all.eucharistPicks }, Object.fromEntries(names.map((k, i) => [k, i + 1])));
  assert.equal(all.collect, 3);
  assert.equal(all.obs, "x");
  const gone = parse("/lectionary/2026-12-20", "?rite=1&kyrie=2&sanctus=1&ep=5");
  assert.deepStrictEqual({ ...gone.eucharistPicks }, { ep: 5 });
  // 양의 정수가 아닌 값은 없다. 성무일과 탭의 값(canticles, invitatory, 「또는」의 칸)은 읽지 않는다
  const bad = parse("/lectionary/2026-12-20", "?rite=1&form=0&ep=2x&kyrie=-1&canticles=1&invitatory=2&gospel=2");
  for (const k of ["eucharistPicks", "canticles", "invitatory", "picks"]) assert.equal(k in bad, false, k);
  assert.equal(bad.rite, true);
});

test("eucharist picks ignored without rite", () => {
  for (const q of ["?form=2&ep=3", "?rite=0&form=2", "?rite=true&ep=3"]) {
    const r = parse("/lectionary/2026-12-20", q);
    assert.equal("rite" in r, false, q);
    assert.equal("eucharistPicks" in r, false, q);
  }
  // 성무일과 탭, 시각으로 고르는 탭, 보조 주소에서는 감사성찬례의 값을 읽지 않는다
  for (const [p, q] of [["/lectionary/2026-12-20", "?office=morning&rite=1&form=2"], ["/lectionary/2026-12-20", "?office=compline&rite=1&ep=3"],
    ["/lectionary", "?office=auto&rite=1&form=2"], ["/lectionary/d/x", "?rite=1&form=2"]]) {
    assert.equal("eucharistPicks" in parse(p, q), false, q);
  }
  assert.equal("rite" in parse("/lectionary", "?office=auto&rite=1"), false, "시각으로 고르는 탭은 설정의 형식이다");
  assert.equal("rite" in parse("/lectionary/d/x", "?rite=1"), false, "보조 주소는 탭을 읽지 않는다");
});

test("parsePath: canticles=1은 예식문 주소에서만 요일별 송가이고, 다른 값이나 예식문이 아니면 없다(ADR-059 §1)", () => {
  assert.equal(parse("/lectionary/2026-11-30", "?office=morning&rite=1&canticles=1").canticles, true);
  assert.equal(parse("/lectionary", "?office=evening&rite=1&canticles=1&collect=2").collect, 2, "본기도 대체안과 함께 쓴다");
  for (const q of ["?office=morning&canticles=1", "?canticles=1", "?office=morning&rite=1&canticles=0", "?office=morning&rite=1&canticles=true", "?office=morning&rite=1"]) {
    assert.equal("canticles" in parse("/lectionary/2026-11-30", q), false, q);
  }
});

test("parsePath: 예식문 주소의 invitatory는 초대 시편의 차례이고, 양의 정수가 아니거나 예식문이 아니면 없다(ADR-059 §3)", () => {
  assert.equal(parse("/lectionary/2026-11-26", "?office=morning&rite=1&invitatory=2").invitatory, 2);
  assert.equal(parse("/lectionary/2026-11-26", "?office=morning&rite=1&invitatory=2&collect=2").collect, 2, "본기도 대체안과 함께 쓴다");
  for (const q of ["?office=morning&invitatory=2", "?invitatory=2", "?office=morning&rite=1&invitatory=0", "?office=morning&rite=1&invitatory=2x"]) {
    assert.equal("invitatory" in parse("/lectionary/2026-11-26", q), false, q);
  }
});

test("parsePath: 성무일과 탭 주소의 psalm, first, second, gospel은 「또는」이 있는 칸에서 고른 차례다(ADR-060 §1)", () => {
  // 값은 vm 컨텍스트의 객체라 펼쳐서 비교한다
  assert.deepStrictEqual({ ...parse("/lectionary/2027-03-28", "?office=evening&psalm=2&gospel=2").picks }, { psalm: 2, gospel: 2 });
  assert.deepStrictEqual({ ...parse("/lectionary/2027-03-28", "?office=evening&rite=1&invitatory=2&gospel=2&collect=2").picks }, { gospel: 2 }, "예식문과 함께 쓴다");
  assert.deepStrictEqual({ ...parse("/lectionary", "?office=morning&first=3&second=1").picks }, { first: 3, second: 1 }, "범위는 화면이 본다");
  // 감사성찬례 탭이거나 양의 정수가 아니면 없다
  for (const q of ["?gospel=2", "?office=noon&gospel=2", "?office=evening&gospel=0", "?office=evening&psalm=2x", "?office=evening"]) {
    assert.equal("picks" in parse("/lectionary/2027-03-28", q), false, q);
  }
});

test("parsePath: lectionary의 탭은 ?office=morning과 evening뿐이고, 없거나 다른 값이면 감사성찬례(null)다(ADR-060 §1)", () => {
  assert.equal(parse("/lectionary/2026-11-26", "?office=morning").office, "morning");
  assert.equal(parse("/lectionary/2026-11-26", "?office=evening").office, "evening");
  assert.equal(parse("/lectionary", "?office=evening").office, "evening", "오늘의 주소에도 붙는다");
  assert.equal(parse("/lectionary", "?office=evening").date, null);
  for (const q of ["", "?office=", "?office=noon", "?office=Morning", "?office=morning%20"]) {
    assert.equal(parse("/lectionary/2026-11-26", q).office, null, q);
  }
  // 검색 결과의 보조 주소는 날짜 주소로 바뀐 뒤에 그리므로 탭을 읽지 않는다
  assert.equal(parse("/lectionary/d/advent-1-mon-B-t1-s1", "?office=morning").office, null);
});

test("parsePath: ?office=compline은 밤기도 탭이고, 예식문의 다른 값은 읽지 않는다(ADR-068 §1)", () => {
  const r = parse("/lectionary/2026-12-03", "?office=compline");
  assert.equal(r.office, "compline");
  assert.equal(r.rite, undefined, "밤기도는 늘 예식문이라 주소에 rite가 없다");
  assert.equal(parse("/lectionary", "?office=compline").office, "compline", "오늘의 주소에도 붙는다");
  // 다른 탭의 값(rite, canticles, invitatory, 「또는」의 칸)은 읽지 않는다
  const foreign = parse("/lectionary/2026-12-03", "?office=compline&rite=1&canticles=1&invitatory=2&first=2&gospel=2");
  for (const k of ["rite", "canticles", "invitatory", "picks"]) assert.equal(k in foreign, false, k);
  // 검색 결과의 보조 주소는 탭을 읽지 않는다
  assert.equal(parse("/lectionary/d/x", "?office=compline").office, null);
});

test("parsePath: 밤기도 주소의 psalm, lesson, collect, prayer는 고른 차례이고, 양의 정수가 아니면 없다(ADR-068 §3)", () => {
  assert.deepStrictEqual({ ...parse("/lectionary/2026-12-03", "?office=compline&psalm=2&lesson=4&collect=3&prayer=2").ritePicks },
    { psalm: 2, lesson: 4, collect: 3, prayer: 2 });
  assert.deepStrictEqual({ ...parse("/lectionary", "?office=compline&psalm=9").ritePicks }, { psalm: 9 }, "범위는 화면이 본다");
  assert.equal("ritePicks" in parse("/lectionary/2026-12-03", "?office=compline&psalm=0&lesson=abc&collect=1.5"), false);
  assert.equal("ritePicks" in parse("/lectionary/2026-12-03", "?office=compline"), false);
  // 밤기도와 낮기도가 아니면 없다
  for (const q of ["?office=evening&lesson=2", "?office=morning&rite=1&prayer=2", "?psalm=2&lesson=2"]) {
    assert.equal("ritePicks" in parse("/lectionary/2026-12-03", q), false, q);
  }
});

test("parsePath: ?office=midday는 낮기도 탭이고, 예식문의 다른 값은 읽지 않는다(ADR-071 §1)", () => {
  const r = parse("/lectionary/2026-12-06", "?office=midday");
  assert.equal(r.office, "midday");
  assert.equal(r.rite, undefined, "낮기도는 늘 예식문이라 주소에 rite가 없다");
  assert.equal(parse("/lectionary", "?office=midday").office, "midday", "오늘의 주소에도 붙는다");
  const foreign = parse("/lectionary/2026-12-06", "?office=midday&rite=1&canticles=1&invitatory=2&first=2&gospel=2");
  for (const k of ["rite", "canticles", "invitatory", "picks", "ritePicks"]) assert.equal(k in foreign, false, k);
  assert.equal(parse("/lectionary/d/x", "?office=midday").office, null);
});

test("parsePath: 낮기도 주소의 psalm, lesson, prayer는 고른 차례이고, collect는 오늘의 본기도 대체안이라 고른 것에 넣지 않는다(ADR-071 §3)", () => {
  const r = parse("/lectionary/2026-12-06", "?office=midday&psalm=2&lesson=3&prayer=4&collect=2");
  assert.deepStrictEqual({ ...r.ritePicks }, { psalm: 2, lesson: 3, prayer: 4 });
  assert.equal(r.collect, 2);
  assert.deepStrictEqual({ ...parse("/lectionary", "?office=midday&prayer=9").ritePicks }, { prayer: 9 }, "범위는 화면이 본다");
  assert.equal("ritePicks" in parse("/lectionary/2026-12-06", "?office=midday&collect=2"), false);
});

test("parsePath: ?office=auto는 시각으로 고르는 탭(byTime)이고, 그 밖의 주소에는 byTime이 없다(ADR-066 §2)", () => {
  const r = parse("/lectionary/2026-11-26", "?office=auto");
  assert.equal(r.byTime, true);
  assert.equal(r.office, null, "탭은 화면이 고른다");
  assert.equal(r.date, "2026-11-26");
  assert.equal(parse("/lectionary", "?office=auto").byTime, true, "오늘의 주소에도 붙는다");
  for (const q of ["", "?office=morning", "?office=evening", "?office=Auto", "?office=auto%20", "?auto=1"]) {
    assert.equal("byTime" in parse("/lectionary/2026-11-26", q), false, q);
  }
  assert.equal("byTime" in parse("/lectionary/d/advent-1-mon-B-t1-s1", "?office=auto"), false, "검색 결과의 보조 주소는 감사성찬례다");
});

test("parsePath: lectionary 쿼리의 범위 밖 값은 null(track 3 · set 0 · 빈 obs)", () => {
  const r = parse("/lectionary/2026-04-05", "?obs=&track=3&set=0&collect=abc");
  assert.equal(r.obs, null);
  assert.equal(r.track, null);
  assert.equal(r.set, null);
  assert.equal(r.collect, null);
});

test("parsePath: lectionary 쿼리 값은 통째로 양의 정수여야 한다 — 「2junk」 「1.5」 「3x」 「02」 는 null(Copilot 3회차)", () => {
  const r = parse("/lectionary/2026-04-05", "?track=2junk&set=1.5&collect=3x");
  assert.deepEqual([r.track, r.set, r.collect], [null, null, null]);
  assert.equal(parse("/lectionary/2026-04-05", "?set=02").set, null);
  assert.equal(parse("/lectionary/2026-04-05", "?set=12").set, 12);
  // 자릿수가 넘치면 Number 가 Infinity · 근사 정수가 된다 — 안전 정수가 아니면 null(Copilot 10회차)
  assert.equal(parse("/lectionary/2026-04-05", "?set=" + "9".repeat(400)).set, null);
  assert.equal(parse("/lectionary/2026-04-05", "?collect=9007199254740993").collect, null);
  assert.equal(parse("/lectionary/2026-04-05", "?collect=9007199254740991").collect, 9007199254740991);
});

test("parsePath: 깨진 퍼센트 이스케이프는 throw 하지 않고 원문을 date 로 넘긴다 — 뷰가 「잘못된 날짜」로 거부(Copilot 3회차)", () => {
  assert.equal(parse("/lectionary/%E0%A4%A").date, "%E0%A4%A");
  assert.equal(parse("/lectionary/2026-04-05").date, "2026-04-05");
});

test("parsePath: /lectionary/ 아래 나머지는 date 로 그대로 넘긴다(검증은 뷰)", () => {
  assert.equal(parse("/lectionary/2026-13-99").date, "2026-13-99");
  assert.equal(parse("/lectionary/2026-13-99").slug, null);
});

test("parsePath: /lectionary/d/<slug>는 slug로 읽고 date는 null이다(ADR-044 §1)", () => {
  const r = parse("/lectionary/d/advent-1-mon-B-t1-s1,advent-1-mon-C-t1-s1");
  assert.strictEqual(r.date, null);
  assert.strictEqual(r.slug, "advent-1-mon-B-t1-s1,advent-1-mon-C-t1-s1");
  // 한글 전례일 키는 퍼센트 인코딩으로 온다
  assert.strictEqual(parse(`/lectionary/d/${encodeURIComponent("d1229-성탄주간")}`).slug, "d1229-성탄주간");
  assert.strictEqual(parse("/lectionary/d/").slug, "");
  assert.strictEqual(r.from, null);
});

test("parsePath: 보조 주소의 ?from=은 날짜 모양일 때만 읽고, 날짜 주소에서는 읽지 않는다(ADR-044 §1)", () => {
  assert.strictEqual(parse("/lectionary/d/lent-2-sun-A-t1-s1", "?from=2029-02-25").from, "2029-02-25");
  assert.strictEqual(parse("/lectionary/d/lent-2-sun-A-t1-s1", "?from=2029-2-25").from, null);
  assert.strictEqual(parse("/lectionary/d/lent-2-sun-A-t1-s1", "?from=tomorrow").from, null);
  assert.strictEqual(parse("/lectionary/2026-03-01", "?from=2029-02-25").from, null);
});

test("parsePath: 'lectionary' 는 책 id 로 읽히지 않는다", () => {
  assert.equal(parse("/lectionary").view, "lectionary");
  assert.equal(parse("/lectionaryx").view, "chapters");   // 정확 일치 · 접두 'lectionary/' 만
});

// ── calendar route (ADR-038 §1 · §2 A2) ──

test("parsePath: /calendar → calendar 월간, month null(이번 달)", () => {
  assert.deepEqual(parse("/calendar"), { view: "calendar", mode: "month", month: null });
});

test("parsePath: /calendar/YYYY-MM → 그 달 — 검증은 뷰(깨진 값도 month 로 넘긴다)", () => {
  assert.deepEqual(parse("/calendar/2026-11"), { view: "calendar", mode: "month", month: "2026-11" });
  assert.equal(parse("/calendar/2026-13").month, "2026-13");
  assert.equal(parse("/calendar/%E0%A4%A").month, "%E0%A4%A");   // 깨진 퍼센트 이스케이프는 throw 하지 않는다
});

test("parsePath: /calendar/list → 목록, date null(오늘) · /calendar/list/YYYY-MM-DD → 그 날짜 — 검증은 뷰", () => {
  assert.deepEqual(parse("/calendar/list"), { view: "calendar", mode: "list", date: null });
  assert.deepEqual(parse("/calendar/list/2026-12-06"), { view: "calendar", mode: "list", date: "2026-12-06" });
  assert.equal(parse("/calendar/list/2026-13-99").date, "2026-13-99");   // 깨진 값도 date 로 넘긴다
  assert.equal(parse("/calendar/listing").mode, "month");   // 「list」로 시작할 뿐인 값은 달로 읽혀 뷰가 알린다
});

test("parsePath: 'calendar' 는 책 id 로 읽히지 않는다 — 정확 일치 · 접두 'calendar/' 만", () => {
  assert.equal(parse("/calendar").view, "calendar");
  assert.equal(parse("/calendarx").view, "chapters");
});

// ── division vs book (single segment) ──

test("parsePath: 알려진 division id → division 뷰", () => {
  assert.deepEqual(parse("/old_testament"),
    { view: "division", division: "old_testament" });
  assert.deepEqual(parse("/deuterocanon"),
    { view: "division", division: "deuterocanon" });
});

test("parsePath: /bible은 구분을 정하지 않은 성서 목록이다(ADR-090 §2)", () => {
  assert.deepEqual(parse("/bible"), { view: "division", division: null });
});

test("parsePath: division이 아닌 단일 세그먼트는 책 chapters 뷰", () => {
  assert.deepEqual(parse("/genesis"), { view: "chapters", bookId: "genesis" });
});

test("parsePath: 객체가 물려받은 이름(constructor · toString · __proto__ · hasOwnProperty)은 division 이 아니다 — 책 id 로 읽혀 route() 가 「없는 주소입니다」 실패 화면을 그린다(PR #353 리뷰)", () => {
  // 구분 표를 그냥 색인하면 이 이름들도 참이라 구분 뷰로 갈렸고, 탭 제목이
  // 「function Object() { [native code] } — Via Media」가 됐다(main 부터 — 2026-10-17 재현).
  for (const name of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
    assert.deepEqual(parse(`/${name}`), { view: "chapters", bookId: name }, name);
  }
});

// ── prologue ──

test("parsePath: /<book>/prologue → prologue 뷰", () => {
  assert.deepEqual(parse("/john/prologue"), { view: "prologue", bookId: "john" });
});

// ── chapter view + verse deep-links ──

test("parsePath: /<book>/<chapter> → chapter 뷰, 하이라이트 없음", () => {
  const r = parse("/john/3");
  assert.equal(r.view, "chapter");
  assert.equal(r.bookId, "john");
  assert.equal(r.chapter, 3);
  assert.equal(r.highlightVerse, null);
  assert.equal(r.highlightVerseEnd, null);
  assert.equal(r.highlightVerseSpec, null);
  assert.equal(r.resume, false);
});

test("parsePath: 단일 절 딥링크 /<book>/<ch>/<v>", () => {
  const r = parse("/john/3/16");
  assert.equal(r.highlightVerse, 16);
  assert.equal(r.highlightVerseEnd, null);
});

test("parsePath: 절 범위 딥링크 /<book>/<ch>/<v1>-<v2>", () => {
  const r = parse("/john/3/16-20");
  assert.equal(r.highlightVerse, 16);
  assert.equal(r.highlightVerseEnd, 20);
});

test("parsePath: 역순 범위는 min/max로 정규화", () => {
  const r = parse("/john/3/20-16");
  assert.equal(r.highlightVerse, 16);
  assert.equal(r.highlightVerseEnd, 20);
});

test("parsePath: 동일 범위(16-16)는 단일 절로 축약", () => {
  const r = parse("/john/3/16-16");
  assert.equal(r.highlightVerse, 16);
  assert.equal(r.highlightVerseEnd, null);
});

test("parsePath: 다중 세그먼트 스펙은 verse-spec로 정규화", () => {
  const r = parse("/john/3/1-3,4,10-12");
  // start 1, end 12; adjacent segments merge as the spec is re-serialized canonical.
  assert.equal(r.highlightVerse, 1);
  assert.equal(r.highlightVerseEnd, 12);
  assert.equal(r.highlightVerseSpec, "1-4,10-12");
});

// ── 여러 구간은 앱이 쓰는 표기만 — 아래 갈래가 절 하나하나로 펼친다(known-issues §15) ──

test("parsePath: 큰 범위가 든 여러 구간은 펼치지 않고 강조 없이 장만 연다 — 예외는 시작 화면을 멈췄다(known-issues §15)", () => {
  // 1-4294967296 — Array.from이 「Invalid array length」를 던져 route()가 끝나지 못했다(처음 여는 링크면 시작 화면에서 멈춤).
  // 1-100000000은 30초 넘게 펼치다 「Set maximum size exceeded」. 이 넷은 뒤의 「,5」 때문에 순서 검사에도 걸린다 —
  // 숫자 상한(1-999)만 따로 보는 것은 오름차순 셋이다. 5,7-4294967296은 배열 길이 한도(2³²−1) 안이라 예외 없이
  // 42억 칸을 채우다 탭이 죽었다(Page crashed — PR #362 리뷰).
  for (const spec of [
    "1-4294967296,5", "1-100000000,5", "1-1000,5", "9007199254740993,5",
    "5,7-4294967296", "5,1000", "5,9007199254740993",
  ]) {
    const r = parse(`/john/3/${spec}`);
    assert.equal(r.view, "chapter", spec);
    assert.equal(r.chapter, 3, spec);
    assert.equal(r.highlightVerseSpec, null, spec);
    assert.equal(r.highlightVerse, null, spec);
    assert.equal(r.highlightVerseEnd, null, spec);
  }
});

test("parsePath: 구간이 1,000개를 넘거나 같은 구간을 되풀이한 주소는 강조 없이 장만 연다 — 탭 바가 스크롤 프레임마다 주소를 다시 읽는다", () => {
  const LETTERS = "abcdefghijklmnop";
  const floods = [
    Array.from({ length: 1001 }, (_, i) => `${1 + Math.floor(i / 16)}${LETTERS[i % 16]}`).join(","),   // 오름차순 부분 절 1,001개
    Array(1000).fill("1-176").join(","),
    Array(100_000).fill("16").join(","),
  ];
  for (const spec of floods) {
    const r = parse(`/ps/119/${spec}`);
    assert.equal(r.highlightVerseSpec, null, spec.slice(0, 24));
    assert.equal(r.highlightVerse, null, spec.slice(0, 24));
  }
});

test("parsePath: 앱이 쓰지 않는 순서 · 겹침 · 앞자리 0의 여러 구간도 강조 없이 장만 연다(가져오기 검사와 같은 기준 — ADR-040)", () => {
  for (const spec of ["10-12,1-3", "1-5,3-7", "16,16", "3b,3a", "016,20", "5-3,7", "5a,3", "16aa,3"]) {
    const r = parse(`/john/3/${spec}`);
    assert.equal(r.view, "chapter", spec);
    assert.equal(r.highlightVerseSpec, null, spec);
    assert.equal(r.highlightVerse, null, spec);
  }
});

test("parsePath: 주소의 앞뒤 쉼표는 걷고 본다 — 링크 바로 뒤에 친 쉼표(사용자 결정 2026-10-21)", () => {
  // main은 parseVerseSpec이 빈 구간을 건너뛰어 이런 링크도 강조했다. 가져오기 검사는 그대로 엄격하다(bookmark.test.js).
  assert.equal(parse("/john/3/16,").highlightVerse, 16);
  assert.equal(parse(`/john/3/16${",".repeat(200_000)}`).highlightVerse, 16);
  assert.equal(parse("/john/3/16-18,20,").highlightVerseSpec, "16-18,20");
  const lead = parse("/john/3/,,16-18");
  assert.equal(lead.highlightVerse, 16);
  assert.equal(lead.highlightVerseEnd, 18);
  // 가운데의 빈 구간 · 같은 값 범위는 그대로 앱이 쓰지 않는 표기라 장만 연다.
  for (const spec of ["16,,18", "16-16,18", ","]) {
    const r = parse(`/john/3/${spec}`);
    assert.equal(r.highlightVerseSpec, null, spec);
    assert.equal(r.highlightVerse, null, spec);
  }
});

test("parsePath: 긴 쉼표 줄 뒤에 다른 글자가 와도 바로 끝난다 — 정규식(/^,+|,+$/)으로 걷으면 제곱 시간", () => {
  // 그 정규식은 쉼표 4만 개에 약 1초가 걸렸다(쉼표가 두 배면 네 배). 이 함수는 스크롤 프레임마다 돈다.
  // 반복문은 처음 · 마지막 글자에서 바로 멈춘다 — 상한은 그 차이를 넉넉히 덮는다.
  const started = Date.now();
  const r = parse(`/john/3/16${",".repeat(100_000)}x`);
  assert.ok(Date.now() - started < 2000, `${Date.now() - started}ms`);
  assert.equal(r.highlightVerseSpec, null);
  assert.equal(r.highlightVerse, null);
});

test("parsePath: #205 전 앱이 쓴 표기(16aa · 16-17a)는 예전처럼 그 구간만 빠진다(사용자 결정 2026-10-19)", () => {
  assert.equal(parse("/john/3/16aa,17").highlightVerseSpec, "17");
  assert.equal(parse("/john/3/16-17a,16-17b").highlightVerseSpec, null);
});

test("parsePath: 구간 하나는 펼치지 않으므로 큰 끝도 그대로 넘긴다 — renderChapter가 장의 마지막 절로 자른다", () => {
  const r = parse("/john/3/1-4294967296");
  assert.equal(r.highlightVerse, 1);
  assert.equal(r.highlightVerseEnd, 4294967296);
  assert.equal(r.highlightVerseSpec, null);
});

test("parsePath: 부분 절(3a,3b) 스펙 보존", () => {
  const r = parse("/john/3/3a,3b");
  assert.equal(r.highlightVerse, 3);
  assert.equal(r.highlightVerseSpec, "3a,3b");
});

test("parsePath: hl 쿼리는 highlightQuery로 전달", () => {
  assert.equal(parse("/john/3/16", "?hl=사랑").highlightQuery, "사랑");
});

test("parsePath: resume 쿼리 존재 시 resume true", () => {
  assert.equal(parse("/john/3", "?resume").resume, true);
});

test("parsePath: ?at=9는 at 9이고 resume은 거짓이다", () => {
  const r = parse("/gen/4", "?at=9");
  assert.equal(r.at, 9);
  assert.equal(r.resume, false);
  assert.equal(r.highlightVerse, null);
});

test("parsePath: ?at=0, ?at=abc, ?at=1.5, ?at=-3, 없는 at는 at null이다", () => {
  for (const q of ["?at=0", "?at=abc", "?at=1.5", "?at=-3", "?at=", "?at=99999999999999999999", ""]) {
    assert.equal(parse("/gen/4", q).at, null, q);
  }
});

test("parsePath: chapter는 정수로 파싱", () => {
  assert.strictEqual(parse("/genesis/12").chapter, 12);
});

// ── IN_PAGE_LINK — 페이지 안 링크(「본문 바로가기」)는 라우트가 아니다 ─────────────
// 전역 <a> 인터셉터가 이것으로 갈라 대상으로 포커스만 옮긴다(known-issues §5 — 그전엔 route() 로 같은 화면을 다시 그렸다).

function loadInPageLink() {
  const ctx = { decodeURIComponent, String };
  vm.createContext(ctx);
  vm.runInContext(extractBlock("IN_PAGE_LINK", ROUTING_SOURCE, "routing.js"), ctx, { filename: "routing.js#in-page" });
  return ctx.inPageTargetId;
}
const inPageTargetId = loadInPageLink();
const linkUrl = (href) => new URL(href, "https://bible.anglican.kr/john/3?hl=x");
const HERE = { pathname: "/john/3", search: "?hl=x" };

test("inPageTargetId: 같은 경로 · 쿼리로 가는 조각 링크는 대상 id — 「본문 바로가기」(#app)", () => {
  assert.strictEqual(inPageTargetId(linkUrl("#app"), HERE), "app");
  assert.strictEqual(inPageTargetId(linkUrl("/john/3?hl=x#app"), HERE), "app");
  assert.strictEqual(inPageTargetId(linkUrl("#%EB%B3%B8%EB%AC%B8"), HERE), "본문");   // 퍼센트 이스케이프는 풀어서
  assert.strictEqual(inPageTargetId(linkUrl("#%E0%A4%A"), HERE), "%E0%A4%A");        // 깨진 이스케이프는 원문 그대로(throw 아님)
});

test("inPageTargetId: 조각이 없거나(빈 「#」 포함) 다른 경로 · 쿼리로 가는 링크는 null — 라우터가 이동한다", () => {
  for (const href of ["/john/3?hl=x", "/john/4#app", "/john/3#app", "#", "/john/3?hl=x#"]) {
    assert.strictEqual(inPageTargetId(linkUrl(href), HERE), null, href);
  }
});

// ── 방문 기록(PAGE_VIEW) ─────────────────────────────────────────────────────

// The address module and gtag-init.js as one plain script, the way gtag-init.test.js runs them.
const GTAG_INIT_SOURCE = fs.readFileSync(path.resolve(__dirname, "../../js/app/masked-address.js"), "utf8")
  .replace(/\nexport \{ pageViewAddress, PICK_KEYS \};\s*$/, "\n")
  + fs.readFileSync(path.resolve(__dirname, "../../js/gtag-init.js"), "utf8")
    .replace(/^import \{ pageViewAddress \} from "\.\/app\/masked-address\.js";$/m, "")
    .replace(/\nexport \{\};\s*$/, "\n");

/** gtag-init.js and the PAGE_VIEW block on a page at `href` titled `title`. Idle callbacks wait until `idle()` runs them. */
function loadPageView(href, title) {
  /** @type {Array<() => void>} */
  const waiting = [];
  const ctx = vm.createContext({
    navigator: {}, URL, URLSearchParams, Set, Date, setTimeout,
    location: new URL(href),
    document: { title },
    requestIdleCallback: (/** @type {() => void} */ cb) => { waiting.push(cb); },
    APP_NAME: "Via Media",
  });
  ctx.window = ctx;
  vm.runInContext(GTAG_INIT_SOURCE + extractBlock("PAGE_VIEW", ROUTING_SOURCE, "routing.js"), ctx, { filename: "routing.js#page-view" });
  const sent = () => JSON.parse(JSON.stringify(Array.from(ctx.dataLayer, (args) => Array.from(args))))
    .filter((a) => a[0] === "event" || (a[0] === "set" && "page_title" in a[1]));
  return { ctx, sent, idle: () => { for (const cb of waiting.splice(0)) cb(); } };
}

const SITE = "https://bible.anglican.kr";

test("trackPageView: 세례명 줄은 주소에서 고른 값을 빼고 준 제목을 보내며, 태그에도 같은 주소와 제목을 정한다(ADR-041 §8)", () => {
  const { ctx, sent, idle } = loadPageView(`${SITE}/lectionary/2026-11-06?obs=my-saint&set=2`, "전례독서 — Via Media");
  ctx.trackPageView(true, "연중 31주 금요일 전례독서");
  const view = { page_title: "연중 31주 금요일 전례독서 — Via Media", page_location: `${SITE}/lectionary/2026-11-06`, page_path: "/lectionary/2026-11-06" };
  // 태그가 스스로 보내는 기록(스크롤, 머문 시간)도 이 주소와 제목을 싣도록 화면을 그리자마자 정한다. 방문 기록은 한가할 때 보낸다
  const set = ["set", { page_title: view.page_title, page_location: view.page_location }];
  assert.deepStrictEqual(sent(), [set]);
  idle();
  assert.deepStrictEqual(sent(), [set, ["event", "page_view", view]]);
});

test("trackPageView: 제목을 주지 않으면 문서 제목이고, 전례독서가 아닌 주소는 그대로 보낸다", () => {
  const { ctx, sent, idle } = loadPageView(`${SITE}/search?q=%EC%82%AC%EB%9E%91`, "\"사랑\" 검색 — Via Media");
  ctx.trackPageView();
  idle();
  assert.deepStrictEqual(sent().at(-1), ["event", "page_view", {
    page_title: "\"사랑\" 검색 — Via Media", page_location: `${SITE}/search?q=%EC%82%AC%EB%9E%91`, page_path: "/search?q=%EC%82%AC%EB%9E%91",
  }]);
});

test("flushPageViews: 기다리던 방문을 바로 보낸다", () => {
  const { ctx, sent } = loadPageView(`${SITE}/lectionary/2025-05-11?obs=my-dedication`, "전례독서 — Via Media");
  ctx.trackPageView(true, "부활 4주일 전례독서");
  ctx.flushPageViews();
  assert.deepStrictEqual(sent().map((a) => [a[0], a[1].page_location ?? a[2].page_location]), [
    ["set", `${SITE}/lectionary/2025-05-11`],
    ["event", `${SITE}/lectionary/2025-05-11`],
  ]);
});

test("trackPageView: 업데이트로 다시 연 화면은 방문을 보내지 않고 태그에 주소와 제목만 정한다(ADR-067 §4, ADR-041 §8)", () => {
  const { ctx, sent, idle } = loadPageView(`${SITE}/lectionary/2026-11-06?obs=my-saint`, "전례독서 — Via Media");
  ctx.tabHistory = { takeUpdateReopen: () => true };
  ctx.trackPageView(true, "연중 31주 금요일 전례독서");
  idle();
  assert.deepStrictEqual(sent(), [
    ["set", { page_title: "연중 31주 금요일 전례독서 — Via Media", page_location: `${SITE}/lectionary/2026-11-06` }],
  ]);
});

test("trackPageView: 방문으로 세지 않는 화면도 태그에 그 화면의 주소와 제목을 정하고, 업데이트 표지는 남긴다(ADR-073 §3)", () => {
  // 오디오가 다음 장으로 넘긴 화면(`replaceRoute`). 정하지 않으면 그 뒤의 스크롤과 머문 시간이 앞 장에 실린다
  const { ctx, sent, idle } = loadPageView(`${SITE}/gen/3`, "창세기 3장 — Via Media");
  let asked = 0;
  ctx.tabHistory = { takeUpdateReopen: () => { asked++; return true; } };
  ctx.trackPageView(false);
  idle();
  assert.deepStrictEqual(sent(), [["set", { page_title: "창세기 3장 — Via Media", page_location: `${SITE}/gen/3` }]]);
  assert.equal(asked, 0, "업데이트로 다시 연 화면인지는 방문을 보낼 화면이 묻는다");
});

test("trackPageView: 기다리던 방문을 보낼 때 그 뒤에 그린 화면의 주소와 제목을 덮어쓰지 않는다", () => {
  const { ctx, sent, idle } = loadPageView(`${SITE}/gen/1`, "창세기 1장 — Via Media");
  ctx.trackPageView();
  ctx.location = new URL(`${SITE}/gen/2`);
  ctx.document.title = "창세기 2장 — Via Media";
  ctx.trackPageView(false);
  idle();
  const log = sent();
  assert.deepStrictEqual(log.at(-1), ["event", "page_view", { page_title: "창세기 1장 — Via Media", page_location: `${SITE}/gen/1`, page_path: "/gen/1" }]);
  assert.deepStrictEqual(log.filter((a) => a[0] === "set").at(-1), ["set", { page_title: "창세기 2장 — Via Media", page_location: `${SITE}/gen/2` }]);
});

// ── SYNC_MOMENTS ─────────────────────────────────────────────────────────────
// Pure predicates route() and startScrollTracking use to decide when reading asks for a sync (ADR-079 §1).

function loadSyncMoments() {
  const ctx = { Number };
  vm.createContext(ctx);
  vm.runInContext(
    extractBlock("SYNC_MOMENTS", ROUTING_SOURCE, "routing.js")
      + "\nthis.leavesReading = leavesReading; this.atPageBottom = atPageBottom;",
    ctx,
    { filename: "routing.js" },
  );
  return ctx;
}

test("leavesReading: 장과 머리말에서 그 둘이 아닌 화면으로 옮길 때만 참이다", () => {
  const { leavesReading } = loadSyncMoments();
  for (const [from, to] of [["chapter", "bookmarks"], ["prologue", "search"], ["chapter", "books"], ["chapter", "lectionary"]]) {
    assert.strictEqual(leavesReading(from, to), true, `${from} → ${to}`);
  }
  // 같은 장을 다시 그리는 일(받은 설정으로 다시 그리기)과 다음 장으로 넘기는 일은 화면을 떠나는 것이 아니다
  for (const [from, to] of [["chapter", "chapter"], ["chapter", "prologue"], ["prologue", "chapter"], ["books", "bookmarks"], [null, "chapter"], [null, "books"]]) {
    assert.strictEqual(leavesReading(from, to), false, `${from} → ${to}`);
  }
});

test("atPageBottom: 화면보다 긴 페이지가 맨 아래에서 8px 안이면 참이다", () => {
  const { atPageBottom } = loadSyncMoments();
  assert.strictEqual(atPageBottom(1192, 800, 2000), true);
  assert.strictEqual(atPageBottom(1191, 800, 2000), false);
  assert.strictEqual(atPageBottom(1300, 800, 2000), true);
  assert.strictEqual(atPageBottom(0, 800, 805), true, "조금이라도 스크롤하는 페이지");
  // 화면 하나에 다 보이는 짧은 장은 맨 아래로 보지 않는다. iOS의 튕김 스크롤이 내는 이벤트만으로 동기화하지 않게(ADR-079 §1)
  assert.strictEqual(atPageBottom(0, 800, 800), false);
  assert.strictEqual(atPageBottom(0, 800, 600), false);
  assert.strictEqual(atPageBottom(NaN, 800, 2000), false);
  assert.strictEqual(atPageBottom(0, 800, Infinity), false);
});

// ── REDRAW_CHECK ─────────────────────────────────────────────────────────────
// Whether a value received by sync (or changed in the settings popover) changes what the open screen shows (ADR-041 §8).

function loadRedrawCheck() {
  const ctx = {};
  vm.createContext(ctx);
  vm.runInContext(
    extractBlock("REDRAW_CHECK", ROUTING_SOURCE, "routing.js") + "\nthis.screenIsStale = screenIsStale;",
    ctx,
    { filename: "routing.js" },
  );
  return ctx.screenIsStale;
}

const DRAWN = { altShow: false, parish: null, saint: null, bookOrder: "canonical", officeBody: "rite", officeCanticles: "printed" };
const LECT = { view: "lectionary" };
const LIST = { view: "calendar", mode: "list" };
const MONTH = { view: "calendar", mode: "month" };
const HOME = { view: "home" };
const FOUND = { view: "search", query: "사랑" };
const EMPTY_SEARCH = { view: "search", query: "" };
const CHAPTER = { view: "chapter" };
const DIVISION = { view: "division" };

/** Every value a screen may read, changed one at a time. */
const CHANGES = {
  altShow: { altShow: true }, parish: { parish: "p" }, saint: { saint: "s" }, bookOrder: { bookOrder: "vulgate" },
  officeBody: { officeBody: "readings" }, officeCanticles: { officeCanticles: "weekly" },
};

for (const [name, route, bookList, redraws] of [
  ["전례독서", LECT, false, ["altShow", "parish", "saint", "officeBody", "officeCanticles"]],
  ["캘린더 목록", LIST, false, ["altShow", "parish", "saint"]],
  ["캘린더 월간", MONTH, false, []],
  ["홈", HOME, false, ["saint", "officeBody", "officeCanticles"]],
  ["검색 결과", FOUND, false, ["parish", "officeBody"]],
  ["빈 검색(성서 목록 없음)", EMPTY_SEARCH, false, []],
  ["빈 검색(성서 목록 있음)", EMPTY_SEARCH, true, ["bookOrder"]],
  ["성서 목록", DIVISION, true, ["bookOrder"]],
  ["장", CHAPTER, false, []],
]) {
  test(`screenIsStale: ${name}은 자기가 쓰는 설정이 바뀔 때만 다시 그린다`, () => {
    const screenIsStale = loadRedrawCheck();
    const screen = { bookList, weekStale: () => false, placesMoved: () => false };
    assert.strictEqual(screenIsStale(route, DRAWN, { ...DRAWN }, screen), false, "바뀐 것 없음");
    const got = Object.keys(CHANGES).filter((k) => screenIsStale(route, DRAWN, { ...DRAWN, ...CHANGES[k] }, screen));
    assert.deepStrictEqual(got, redraws);
  });
}

test("screenIsStale: 전례독서의 요일별 송가는 예식문 전체일 때만 본다", () => {
  const screenIsStale = loadRedrawCheck();
  const readings = { ...DRAWN, officeBody: "readings" };
  const screen = { bookList: false, weekStale: () => false, placesMoved: () => false };
  assert.strictEqual(screenIsStale(LECT, readings, { ...readings, officeCanticles: "weekly" }, screen), false);
});

test("screenIsStale: 이번 주 줄은 홈에서만, 읽던 위치는 성서 목록이 있을 때만 본다", () => {
  const screenIsStale = loadRedrawCheck();
  const never = () => { throw new Error("보지 않는 값을 읽었다"); };
  const ask = (route, screen) => screenIsStale(route, DRAWN, { ...DRAWN }, { bookList: false, weekStale: never, placesMoved: never, ...screen });
  assert.strictEqual(ask(HOME, { weekStale: () => true }), true);
  assert.strictEqual(ask(HOME, { weekStale: () => false }), false);
  assert.strictEqual(ask(DIVISION, { bookList: true, placesMoved: () => true }), true);
  assert.strictEqual(ask(DIVISION, { bookList: true, placesMoved: () => false }), false);
  // 장을 받는 동안 앞 화면의 목록이 아직 보이는 경우
  assert.strictEqual(ask(CHAPTER, { bookList: true, placesMoved: () => true }), true);
  for (const route of [LECT, LIST, MONTH, FOUND, EMPTY_SEARCH, CHAPTER]) assert.strictEqual(ask(route, {}), false, route.view);
});
