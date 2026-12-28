// ── Unit tests for js/app/tab-history.js ─────────────────────────────────────
// Run with: node --test tests/unit/tab-history.test.js
//
// tab-history.js is nav-bound at module top level (history.scrollRestoration,
// location/window reads, route() wiring), so scroll save/restore and the home/
// search tab restore wiring are e2e's responsibility (ADR-013). What IS
// unit-testable is tabOf() — the path→tab classification that decides which
// tab a route belongs to (drives lastPathForTab keys + the home-tab restore
// guard in tabbar.js). We slice the TABOF block (mirrors tabbar.test.js's
// BEGIN/END approach) and run it in a vm.
//
// Coverage:
//   - tabOf: 첫 세그먼트 분류 — 「/」와 /settings는 홈, search는 검색 탭, /bookmarks는 성서 탭(ADR-096 §6), lectionary/calendar는
//     calendar(ADR-038 §3), 그 외(읽기 스택)는 성서 탭(ADR-090 §2)
//   - 쿼리스트링·해시·선행 슬래시 변형에도 첫 세그먼트만 본다
//   - pickCalendarTabDest: 캘린더 탭을 누르면 갈 곳(ADR-038 §1) — 다른 탭, 전례독서(화면 크기와 마지막 보기), 목록, 월간
//   - packUpdateRestore / parseUpdateRestore: 업데이트로 다시 불러온 화면이 되살릴 기억(ADR-067 §4, UPDATE_RESTORE 블록) —
//     왕복(되살릴지 포함), 되살리지 않는 경우(없음, 깨진 JSON, 다른 판, 다른 주소), 어긋난 탭 · 스크롤 항목 빼기(다른 사이트로 읽히는 주소 포함),
//     스크롤 항목 50개(다시 열 주소, 보이는 화면, 탭마다의 마지막 화면은 늘 남기고 나머지는 최근에 쓴 것)

import test from "node:test";
import assert from "node:assert";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC_PATH = path.resolve(__dirname, "../../js/app/tab-history.js");
const SOURCE = fs.readFileSync(SRC_PATH, "utf8");

function extractBlock(name) {
  const begin = `// ── BEGIN ${name} ──`;
  const end = `// ── END ${name} ──`;
  const startIdx = SOURCE.indexOf(begin);
  const endIdx = SOURCE.indexOf(end);
  if (startIdx < 0 || endIdx < 0) {
    throw new Error(`marker block ${name} not found in js/app/tab-history.js`);
  }
  return SOURCE.slice(startIdx, endIdx + end.length);
}

const TABOF_BLOCK = extractBlock("TABOF");
const UPDATE_RESTORE_BLOCK = extractBlock("UPDATE_RESTORE");

// Evaluate the sliced blocks in a bare vm and pull out tabOf.
const ctx = { module: { exports: {} } };
vm.createContext(ctx);
vm.runInContext(`${TABOF_BLOCK}\n${UPDATE_RESTORE_BLOCK}\nmodule.exports = { tabOf, pickCalendarTabDest, isCalendarListPath, packUpdateRestore, parseUpdateRestore };`, ctx);
/** @type {{ packUpdateRestore: (path: string, shown: string, restore: boolean, lastPaths: Record<string, string>, scroll: [string, number][]) => string, parseUpdateRestore: (raw: string | null, current: string) => { restore: boolean, tabs: Record<string, string>, scroll: [string, number][] } | null }} */
const { packUpdateRestore, parseUpdateRestore } = ctx.module.exports;
// Out of the vm's realm, for deepEqual.
const plain = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)));
/** @type {{ tabOf: (p: string) => string, pickCalendarTabDest: (current: string, lastInTab: string, lastView: string, large: boolean, readingDate: string | null, today: string) => string, isCalendarListPath: (p: string) => boolean }} */
const { tabOf, pickCalendarTabDest, isCalendarListPath } = ctx.module.exports;

test("tabOf: 루트('/')는 home", () => {
  assert.equal(tabOf("/"), "home");
});

test("tabOf: 빈 문자열도 home(첫 세그먼트 없음)", () => {
  assert.equal(tabOf(""), "home");
});

test("tabOf: 성서 목록(/bible)과 구분 목록(/old_testament)은 성서 탭(ADR-090 §2)", () => {
  assert.equal(tabOf("/bible"), "bible");
  assert.equal(tabOf("/old_testament"), "bible");
  assert.equal(tabOf("/new_testament"), "bible");
  assert.equal(tabOf("/deuterocanon"), "bible");
});

test("tabOf: 장 목록(/john)·본문(/john/3)·절 딥링크(/john/3/16)·모아 읽기(/read)는 성서 탭", () => {
  assert.equal(tabOf("/john"), "bible");
  assert.equal(tabOf("/john/3"), "bible");
  assert.equal(tabOf("/john/3/16"), "bible");
  assert.equal(tabOf("/john/3/16-20"), "bible");
  assert.equal(tabOf("/read/f1"), "bible");
});

test("tabOf: 본문 + resume 쿼리도 성서 탭(첫 세그먼트 기준)", () => {
  assert.equal(tabOf("/john/3?resume=1"), "bible");
});

test("tabOf: /search 는 search", () => {
  assert.equal(tabOf("/search"), "search");
});

test("tabOf: 검색어·페이지 쿼리가 붙어도 search", () => {
  assert.equal(tabOf("/search?q=사랑&page=2"), "search");
});

test("tabOf: /bookmarks 는 성서 탭 — 북마크 탭은 없고, 그 주소는 성서 목록 위에 목록을 연다(ADR-096 §6)", () => {
  assert.equal(tabOf("/bookmarks"), "bible");
});

test("tabOf: /settings 는 홈 탭(ADR-090 §2 — 설정 탭을 없앴다)", () => {
  assert.equal(tabOf("/settings"), "home");
});

test("tabOf: /churches와 /churches/<식별자>는 홈 탭(ADR-111 §8)", () => {
  assert.equal(tabOf("/churches"), "home");
  assert.equal(tabOf("/churches/aaaaaa"), "home");
});

test("tabOf: 해시 변형도 첫 세그먼트만(/search#x → search)", () => {
  assert.equal(tabOf("/search#x"), "search");
});

test("tabOf: 비슷하지만 다른 경로는 성서 탭(예: /searchers, /settingsx)", () => {
  // 정확 일치만 해당 탭 — 첫 세그먼트가 'searchers' 면 책 이름으로 읽어 성서 탭으로 떨어진다.
  assert.equal(tabOf("/searchers"), "bible");
  assert.equal(tabOf("/settingsx"), "bible");
});

test("tabOf: /lectionary 와 /calendar 는 calendar(ADR-038 §1 · §3 — 캘린더 탭)", () => {
  assert.equal(tabOf("/lectionary"), "calendar");
  assert.equal(tabOf("/lectionary/2026-04-05?obs=t-x&track=2"), "calendar");
  assert.equal(tabOf("/calendar"), "calendar");
  assert.equal(tabOf("/calendar/2026-04"), "calendar");
  assert.equal(tabOf("/lectionaryx"), "bible");
});

// ADR-038 §1(사용자 결정 2026-11-30). 인자는 지금 경로, 이 탭의 마지막 화면, 마지막 캘린더 보기, 큰 화면인가, 전례독서가 그린 날, 오늘이다
const TODAY = "2026-11-30";
test("pickCalendarTabDest: 다른 탭에서는 이 탭의 마지막 화면(전례독서 포함)", () => {
  for (const here of ["/", "/john/3", "/search?q=사랑", "/bookmarks", "/settings"]) {
    for (const large of [false, true]) {
      assert.equal(pickCalendarTabDest(here, "/lectionary/2026-12-25?office=morning", "/calendar/list/2026-12-20", large, null, TODAY),
        "/lectionary/2026-12-25?office=morning", here);
      assert.equal(pickCalendarTabDest(here, "/calendar/list/2026-12-20", "/calendar/list/2026-12-20", large, null, TODAY), "/calendar/list/2026-12-20", here);
    }
  }
});

test("pickCalendarTabDest: 작은 화면의 전례독서에서는 보던 독서의 날이 맨 위인 목록", () => {
  // 목록의 12월 20일 줄에서 24일 독서를 열고 ›로 25일까지 옮겼다. 들어가기 전의 자리(20일)가 아니라 25일이다
  assert.equal(pickCalendarTabDest("/lectionary/2026-12-25", "/lectionary/2026-12-25", "/calendar/list/2026-12-20", false, "2026-12-25", TODAY),
    "/calendar/list/2026-12-25");
  // 탭과 형식이 붙은 주소도 그린 날이다. 오늘의 줄에는 날짜를 적지 않는다(calendar.js `listPathOf`)
  assert.equal(pickCalendarTabDest("/lectionary/2026-12-25?office=evening&rite=1", "/x", "/calendar/list", false, "2026-12-25", TODAY),
    "/calendar/list/2026-12-25");
  assert.equal(pickCalendarTabDest("/lectionary", "/lectionary", "/calendar/list/2027-03-01", false, TODAY, TODAY), "/calendar/list");
  assert.equal(pickCalendarTabDest("/lectionary/2026-11-30", "/x", "/calendar/list/2027-03-01", false, TODAY, TODAY), "/calendar/list");
  // 작은 화면에는 월간이 없다. 저장한 보기가 없거나(`/calendar`) 큰 화면에서 쓴 월간이어도 목록이다
  for (const lastView of ["/calendar", "/calendar/2026-10"]) {
    assert.equal(pickCalendarTabDest("/lectionary/2026-12-25", "/x", lastView, false, "2026-12-25", TODAY), "/calendar/list/2026-12-25", lastView);
  }
});

test("pickCalendarTabDest: 큰 화면의 전례독서에서는 마지막으로 쓴 보기의 그날", () => {
  assert.equal(pickCalendarTabDest("/lectionary/2026-12-25", "/x", "/calendar/list/2026-12-20", true, "2026-12-25", TODAY), "/calendar/list/2026-12-25");
  assert.equal(pickCalendarTabDest("/lectionary/2026-12-25", "/x", "/calendar/2026-10", true, "2026-12-25", TODAY), "/calendar/2026-12");
  assert.equal(pickCalendarTabDest("/lectionary/2026-12-25", "/x", "/calendar", true, "2026-12-25", TODAY), "/calendar/2026-12");
  // 이번 달에는 날짜를 적지 않는다(calendar.js `monthPathOf`). 그 주소가 마지막 보기로 저장되어 다음 달에도 그때의 이번 달을 연다
  assert.equal(pickCalendarTabDest("/lectionary/2026-11-17", "/x", "/calendar/2026-10", true, "2026-11-17", TODAY), "/calendar");
  assert.equal(pickCalendarTabDest("/lectionary/2026-11-30", "/x", "/calendar/list/2026-12-20", true, TODAY, TODAY), "/calendar/list");
});

test("pickCalendarTabDest: 그리지 못한 전례독서(잘못된 날짜)에서는 오늘", () => {
  assert.equal(pickCalendarTabDest("/lectionary/2026-02-31", "/lectionary/2026-02-31", "/calendar/list/2026-12-20", false, null, TODAY), "/calendar/list");
  assert.equal(pickCalendarTabDest("/lectionary/2026-02-31", "/x", "/calendar/list/2026-12-20", true, null, TODAY), "/calendar/list");
  assert.equal(pickCalendarTabDest("/lectionary/2026-02-31", "/x", "/calendar/2026-10", true, null, TODAY), "/calendar");
});

test("pickCalendarTabDest: 목록에서는 오늘 줄, 월간에서는 이번 달", () => {
  for (const here of ["/calendar/list", "/calendar/list/2027-03-01"]) {
    for (const large of [false, true]) assert.equal(pickCalendarTabDest(here, here, here, large, null, TODAY), "/calendar/list", here);
  }
  for (const here of ["/calendar", "/calendar/2027-03"]) assert.equal(pickCalendarTabDest(here, here, here, true, null, TODAY), "/calendar", here);
  // 앞 화면에서 남은 날(전례독서의 날)은 캘린더 보기에서 쓰지 않는다
  assert.equal(pickCalendarTabDest("/calendar/list/2027-03-01", "/x", "/x", false, "2026-12-25", TODAY), "/calendar/list");
});

test("isCalendarListPath: 목록 주소만 맞다", () => {
  for (const p of ["/calendar/list", "/calendar/list/2026-12-06", "/calendar/list?x=1"]) assert.equal(isCalendarListPath(p), true, p);
  for (const p of ["/calendar", "/calendar/2026-12", "/calendar/listing", "/lectionary/2026-12-06", "/"]) assert.equal(isCalendarListPath(p), false, p);
});


// ── 업데이트 뒤 되살리기 (ADR-067 §4, ADR-031 §6) ──
const TABS = { home: "/settings", bible: "/john/3", search: "/search?q=사랑", calendar: "/lectionary/2026-12-25?office=morning" };

test("packUpdateRestore → parseUpdateRestore: 주소가 같으면 되살릴지, 탭마다의 마지막 화면, 스크롤 기억을 그대로 돌려준다", () => {
  const scroll = [["/john/3", 1500], ["/calendar/2026-12", 0], ["/settings", 320.5]];
  const raw = packUpdateRestore("/settings", "/settings", true, TABS, scroll);
  assert.deepEqual(JSON.parse(raw), { v: 1, path: "/settings", restore: true, seen: false, first: false, tabs: TABS, scroll });
  assert.deepEqual(plain(parseUpdateRestore(raw, "/settings")), { restore: true, seen: false, first: false, tabs: TABS, scroll });
  // 라우트가 그리는 중에 적었으면 그 주소의 스크롤은 되살리지 않는다. 탭 기억과 스크롤 기억은 잇는다
  const drawing = packUpdateRestore("/john/4", "/john/3", false, TABS, scroll);
  assert.deepEqual(plain(parseUpdateRestore(drawing, "/john/4")), { restore: false, seen: false, first: false, tabs: TABS, scroll });
  // 되살릴지는 참일 때만 참이다(손으로 고친 저장값)
  assert.equal(parseUpdateRestore(JSON.stringify({ ...JSON.parse(raw), restore: "yes" }), "/settings").restore, false);
});

test("parseUpdateRestore: 없음, 깨진 JSON, 다른 판, 다른 주소면 아무것도 되살리지 않는다", () => {
  const raw = packUpdateRestore("/john/3", "/john/3", true, TABS, [["/john/3", 1500]]);
  assert.equal(parseUpdateRestore(null, "/john/3"), null);
  assert.equal(parseUpdateRestore("{not json", "/john/3"), null);
  assert.equal(parseUpdateRestore("null", "/john/3"), null);
  assert.equal(parseUpdateRestore('"text"', "/john/3"), null);
  assert.equal(parseUpdateRestore(JSON.stringify({ ...JSON.parse(raw), v: 2 }), "/john/3"), null);
  assert.equal(parseUpdateRestore(JSON.stringify({ ...JSON.parse(raw), v: "1" }), "/john/3"), null);
  // 적은 뒤 다른 화면으로 옮겼거나 다른 주소를 새로 고쳤다
  assert.equal(parseUpdateRestore(raw, "/john/4"), null);
  assert.equal(parseUpdateRestore(raw, "/john/3?resume=1"), null);
});

test("parseUpdateRestore: 그 탭의 앱 안 주소가 아닌 탭 항목은 뺀다", () => {
  const raw = JSON.stringify({ v: 1, path: "/", tabs: {
    home: "/search?q=x",         // 다른 탭의 주소
    search: "search?q=x",        // 슬래시로 시작하지 않는다
    bible: 42,
    settings: "/settings",       // 옛 버전의 설정 탭은 읽지 않는다(ADR-090 §3)
    bookmarks: "/bookmarks",     // 옛 버전의 북마크 탭도 읽지 않는다(ADR-096 §6)
    calendar: "/calendar/list/2026-12-20",
    extra: "/john/1",
  } });
  assert.deepEqual(plain(parseUpdateRestore(raw, "/")), { restore: false, seen: false, first: false, tabs: { calendar: "/calendar/list/2026-12-20" }, scroll: [] });
  // JSON 의 "__proto__" 키는 자기 속성이고 탭이 아니다
  assert.deepEqual(plain(parseUpdateRestore('{"v":1,"path":"/","tabs":{"__proto__":{"home":"/john/1"}}}', "/")), { restore: false, seen: false, first: false, tabs: {}, scroll: [] });
  // 탭 항목이 객체가 아니어도 되살릴 수 있는 것은 되살린다
  assert.deepEqual(plain(parseUpdateRestore(JSON.stringify({ v: 1, path: "/", tabs: "x", scroll: [["/", 10]] }), "/")), { restore: false, seen: false, first: false, tabs: {}, scroll: [["/", 10]] });
});

test("parseUpdateRestore: 주소 해석기가 다른 사이트로 읽는 주소(역슬래시, 제어 문자)는 탭 항목에서도 스크롤 항목에서도 뺀다", () => {
  // URL 해석기는 "/\evil.example/x"를 "//evil.example/x"로 읽고 "/\t/evil.example/x"에서 탭을 지워 같은 곳으로 간다
  const bad = ["/\\evil.example/x", "/\t/evil.example/x", "/\n/evil.example/x", "/\r/evil.example/x", "/john/3\u0000", "/john\u007f/3", "/john\\3"];
  for (const p of bad) {
    const raw = JSON.stringify({ v: 1, path: "/", tabs: { home: p }, scroll: [[p, 10], ["/john/3", 20]] });
    assert.deepEqual(plain(parseUpdateRestore(raw, "/")), { restore: false, seen: false, first: false, tabs: {}, scroll: [["/john/3", 20]] }, JSON.stringify(p));
  }
  // 그 해석이 정말 다른 사이트인지 확인해 둔다(이 시험이 지키는 까닭)
  assert.equal(new URL("/\\evil.example/x", "https://bible.anglican.kr").host, "evil.example");
  assert.equal(new URL("/\t/evil.example/x", "https://bible.anglican.kr").host, "evil.example");
  // 앱의 보통 주소는 그대로다
  const ok = ["/", "/john/3", "/search?q=%EC%82%AC%EB%9E%91&page=2", "/calendar/list/2026-12-20", "/lectionary/2026-12-25?office=morning&rite=1"];
  for (const p of ok) {
    const raw = JSON.stringify({ v: 1, path: "/", tabs: {}, scroll: [[p, 10]] });
    assert.deepEqual(plain(parseUpdateRestore(raw, "/")).scroll, [[p, 10]], p);
  }
});

test("parseUpdateRestore: [문자열, 0 이상의 유한한 수]가 아닌 스크롤 항목은 뺀다", () => {
  const raw = JSON.stringify({ v: 1, path: "/", tabs: {}, scroll: [
    ["/a", 10], ["/b", -1], ["/c", "20"], [3, 30], ["/d"], ["/e", 1, 2], "x", null, ["/f", null], ["/g", 0],
  ] });
  // 1e999 는 JSON 이 Infinity 를 적지 못해 null 이 된다 — 위의 ["/f", null] 과 같다
  assert.deepEqual(plain(parseUpdateRestore(raw, "/")), { restore: false, seen: false, first: false, tabs: {}, scroll: [["/a", 10], ["/g", 0]] });
  assert.deepEqual(plain(parseUpdateRestore(JSON.stringify({ v: 1, path: "/", tabs: {}, scroll: { "/a": 1 } }), "/")), { restore: false, seen: false, first: false, tabs: {}, scroll: [] });
});

test("packUpdateRestore: 스크롤 기억은 50개까지, 최근에 쓴 것부터 남긴다", () => {
  const scroll = Array.from({ length: 60 }, (_, i) => [`/p/${i}`, i * 10]);
  const packed = JSON.parse(packUpdateRestore("/p/59", "/p/59", true, { ...TABS, home: "/p/59" }, scroll)).scroll;
  assert.equal(packed.length, 50);
  assert.deepEqual(packed[0], ["/p/10", 100]);
  assert.deepEqual(packed.at(-1), ["/p/59", 590]);
  // 읽을 때도 50개를 넘기지 않는다(손으로 고친 저장값)
  assert.equal(parseUpdateRestore(JSON.stringify({ v: 1, path: "/", tabs: {}, scroll }), "/").scroll.length, 50);
});

test("packUpdateRestore: 다시 열 주소, 보이는 화면, 탭마다의 마지막 화면의 스크롤은 다른 화면이 아무리 많아도 남긴다", () => {
  // 홈 탭의 /ps/119를 1500까지 읽고 캘린더 탭에서 전례독서 55곳을 본 뒤 설정에서 업데이트했다(코드 리뷰 2026-12-03)
  const days = Array.from({ length: 55 }, (_, i) => [`/lectionary/2027-01-${String(i % 28 + 1).padStart(2, "0")}?n=${i}`, i]);
  const scroll = [["/ps/119", 1500], ["/search?q=사랑", 700], ...days, ["/settings", 40]];
  const tabs = { home: "/settings", bible: "/ps/119", search: "/search?q=사랑", calendar: days.at(-1)[0] };
  // 보이는 화면(다시 열 주소와 다르다: 라우트가 그리는 중)도 남긴다
  const packed = JSON.parse(packUpdateRestore("/settings", "/john/1", false, tabs, [["/john/1", 900], ...scroll])).scroll;
  assert.equal(packed.length, 50);
  const keys = packed.map(([p]) => p);
  for (const p of ["/ps/119", "/search?q=사랑", "/settings", "/john/1", days.at(-1)[0]]) assert.ok(keys.includes(p), p);
  // 나머지 자리는 가장 최근에 쓴 다른 화면이 채우고, 차례는 쓴 차례 그대로다
  assert.deepEqual(keys.filter((p) => p.startsWith("/lectionary/")), days.slice(-46).map(([p]) => p));
  assert.deepEqual(packed[0], ["/john/1", 900]);
  assert.deepEqual(packed[1], ["/ps/119", 1500]);
});

test("packUpdateRestore / parseUpdateRestore: 이미 그려 방문을 보낸 화면인지(seen)를 적고 읽는다", () => {
  // 다 그린 화면에서 바뀜: 다시 연 화면은 방문을 다시 보내지 않는다
  assert.equal(parseUpdateRestore(packUpdateRestore("/john/3", "/john/3", true, TABS, [], true), "/john/3").seen, true);
  // 그리는 중에 바뀜(링크, 뒤로 가기): 그 화면의 방문은 아직 보내지 않았다
  assert.equal(parseUpdateRestore(packUpdateRestore("/john/4", "/john/3", false, TABS, [], false), "/john/4").seen, false);
  // 적지 않으면 거짓이고, true가 아닌 값도 거짓이다
  assert.equal(parseUpdateRestore(packUpdateRestore("/john/3", "/john/3", true, TABS, []), "/john/3").seen, false);
  assert.equal(parseUpdateRestore(JSON.stringify({ v: 1, path: "/john/3", seen: "yes", tabs: {}, scroll: [] }), "/john/3").seen, false);
});

test("packUpdateRestore / parseUpdateRestore: 서비스 워커가 페이지를 처음 맡아 다시 불러온 것인지(first)를 적고 읽는다", () => {
  // 처음 방문에 서비스 워커가 설치를 마치고 페이지를 맡을 때: 업데이트가 아니고, 사용자가 방금 연 화면이다
  assert.equal(parseUpdateRestore(packUpdateRestore("/john/3", "/john/3", true, TABS, [], true, true), "/john/3").first, true);
  // 적지 않으면 거짓이고(업데이트), true가 아닌 값도 거짓이다
  assert.equal(parseUpdateRestore(packUpdateRestore("/john/3", "/john/3", true, TABS, [], true), "/john/3").first, false);
  assert.equal(parseUpdateRestore(JSON.stringify({ v: 1, path: "/john/3", first: 1, tabs: {}, scroll: [] }), "/john/3").first, false);
});
