// ── Unit tests for js/app/churches.js ───────────────────────────────────────
// Run with: node --test tests/unit/churches.test.js
//
// Runs the CHURCHES_MODEL block in node:vm (same approach as stats.test.js). 가까운 교회 찾기(ADR-111, 설계 church-finder §5, §8, §9).
// The churches here are made up: names, addresses, telephone numbers and coordinates do not belong to any real church.

import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadAppHelpers } from "./harness.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = fs.readFileSync(path.resolve(__dirname, "../../js/app/churches.js"), "utf8");

function extractBlock(name, source) {
  const begin = `// ── BEGIN ${name} ──`;
  const end = `// ── END ${name} ──`;
  const startIdx = source.indexOf(begin);
  const endIdx = source.indexOf(end);
  if (startIdx < 0 || endIdx < 0) throw new Error(`marker block ${name} not found`);
  return source.slice(startIdx, endIdx + end.length);
}

const ctx = vm.createContext({ Object, Array, Number, String, Math, Map, Set, JSON, encodeURIComponent });
vm.runInContext(
  `${extractBlock("CHURCHES_MODEL", SOURCE)}
   this.fns = { FINDER_TITLE, NO_ADDRESS_GROUP, TEXT, parseChurches, distanceKm, formatDistance, nearestFirst, groupByDiocese, dioceseLine,
     mapSearchQuery, mapSearchHref, telHref, locationFailNotice, missingPointCount, shownCount, mapOpenView };`,
  ctx,
  { filename: "churches.js" },
);
const fns = ctx.fns;
// 이름은 설정의 소속교회 목록과 같은 규칙으로 바꾼다(ADR-111 §6). 앱이 넘기는 함수를 그대로 쓴다
const { churchName } = loadAppHelpers();
const parse = (json) => fns.parseChurches(json, churchName);
const plain = (v) => JSON.parse(JSON.stringify(v));

// 지어낸 교회들. 서울 둘(가까운 곳과 먼 곳), 경기 하나, 부산 하나, 주소가 없는 곳 하나
const SAMPLE = {
  _meta: { source: "시험", updated: "2026-12-28", count: 5, coordinates: "© OpenStreetMap contributors" },
  churches: [
    { church_id: "aaaaaa", name: "가람성당", diocese: "서울", deanery: "강남", region: "서울", address: "서울 ○○구 가람로 12", lat: 37.5, lng: 127.0, tel: "02-000-0001", web: "https://garam.example" },
    { church_id: "bbbbbb", name: "나루성당", diocese: "서울", deanery: "강북", region: "서울", address: "서울 ○○구 나루로 3", lat: 37.6, lng: 127.0, tel: "02-000-0002" },
    { church_id: "cccccc", name: "다솜성당", diocese: "서울", deanery: "경기", region: "경기", address: "경기 ○○시 다솜로 7", lat: 37.3, lng: 127.1 },
    { church_id: "dddddd", name: "바다성당", diocese: "부산", region: "부산광역시", address: "부산 ○○구 바다로 1", lat: 35.1, lng: 129.0, tel: "051-000-0003" },
    { church_id: "eeeeee", name: "걷는길성당", diocese: "서울", web: "https://walk.example" },
  ],
};

test("parseChurches: 줄을 화면의 교회로 바꾸고, 날짜와 좌표의 출처를 읽는다", () => {
  const { churches, updated, coordinates } = parse(SAMPLE);
  assert.equal(churches.length, 5);
  assert.equal(updated, "2026-12-28");
  assert.equal(coordinates, "© OpenStreetMap contributors");
  assert.deepEqual(plain(churches[0]), {
    id: "aaaaaa", name: "가람교회", diocese: "서울", deanery: "강남", address: "서울 ○○구 가람로 12", tel: "02-000-0001",
    web: "https://garam.example", lat: 37.5, lng: 127.0,
  });
  // 주소가 없는 교회: 좌표가 없다
  assert.equal(churches[4].lat, undefined);
});

test("parseChurches: 자료의 「○○성당」을 「○○교회」로 적고, 주교좌성당, 기도소, 채플, 나눔교회의 이름은 그대로 둔다(사용자 결정 2026-12-31)", () => {
  const names = ["가람성당", "새날주교좌성당", "들녘기도소", "들꽃채플", "마루나눔교회", "성공회대학교성당"];
  const { churches } = parse({ churches: names.map((name, i) => ({ church_id: `n${i}`, name, tel: "02-000-0000" })) });
  assert.deepEqual(plain(churches.map((c) => c.name)), ["가람교회", "새날주교좌성당", "들녘기도소", "들꽃채플", "마루나눔교회", "성공회대학교성당"]);
});

test("parseChurches: 식별자나 이름이 없는 줄, 연락처도 주소도 없는 줄, 같은 식별자의 둘째 줄은 뺀다", () => {
  const { churches } = parse({ churches: [
    { name: "이름만성당", address: "서울 ○○구 1" },
    { church_id: "ffffff", address: "서울 ○○구 2" },
    { church_id: "gggggg", name: "빈성당" },
    { church_id: "hhhhhh", name: "첫줄성당", tel: "02-000-0009" },
    { church_id: "hhhhhh", name: "둘째줄성당", tel: "02-000-0010" },
    null, "글", 3,
  ] });
  assert.deepEqual(plain(churches.map((c) => c.name)), ["첫줄교회"]);
});

test("parseChurches: 홈페이지는 http(s) 주소만, 좌표는 둘 다 범위 안의 수이고 주소가 있을 때만 싣는다", () => {
  const { churches } = parse({ churches: [
    { church_id: "a1", name: "가", address: "서울 1", lat: 37, lng: 127, web: "javascript:alert(1)" },
    { church_id: "a2", name: "나", address: "서울 2", lat: 95, lng: 127, web: "ftp://x.example" },
    { church_id: "a3", name: "다", address: "서울 3", lat: "37", lng: 127, web: "HTTP://ok.example/path" },
    { church_id: "a4", name: "라", lat: 37, lng: 127, tel: "02-1" },
  ] });
  assert.deepEqual(plain(churches.map((c) => c.web)), ["", "", "HTTP://ok.example/path", ""]);
  assert.deepEqual(plain(churches.map((c) => c.lat ?? null)), [37, null, null, null]);
});

test("parseChurches: 형식이 아닌 값은 빈 목록이다", () => {
  for (const v of [null, undefined, 3, "x", {}, { churches: "x" }]) {
    const r = parse(v);
    assert.equal(r.churches.length, 0);
    assert.equal(r.updated, "");
  }
});

test("distanceKm: 하버사인 거리. 같은 점은 0, 위도 1도는 111.2km, 서울시청에서 부산시청은 약 325km", () => {
  assert.equal(fns.distanceKm({ lat: 37.5, lng: 127 }, { lat: 37.5, lng: 127 }), 0);
  assert.ok(Math.abs(fns.distanceKm({ lat: 0, lng: 0 }, { lat: 1, lng: 0 }) - 111.195) < 0.01);
  const seoulBusan = fns.distanceKm({ lat: 37.5663, lng: 126.9779 }, { lat: 35.1798, lng: 129.0750 });
  assert.ok(seoulBusan > 320 && seoulBusan < 330, String(seoulBusan));
  // 두 점의 차례를 바꿔도 같다
  assert.equal(fns.distanceKm({ lat: 37.6, lng: 127 }, { lat: 37.5, lng: 127.1 }), fns.distanceKm({ lat: 37.5, lng: 127.1 }, { lat: 37.6, lng: 127 }));
});

test("formatDistance: 1km 아래는 100m 단위(가장 짧아도 100m), 10km 아래는 0.1km, 그 위는 1km 단위", () => {
  assert.equal(fns.formatDistance(0), "100m");
  assert.equal(fns.formatDistance(0.04), "100m");
  assert.equal(fns.formatDistance(0.26), "300m");
  assert.equal(fns.formatDistance(0.84), "800m");
  assert.equal(fns.formatDistance(0.94), "900m");
  // 반올림해 1000m가 되면 km로 적는다
  assert.equal(fns.formatDistance(0.96), "1.0km");
  assert.equal(fns.formatDistance(1.24), "1.2km");
  assert.equal(fns.formatDistance(9.94), "9.9km");
  assert.equal(fns.formatDistance(9.96), "10km");
  assert.equal(fns.formatDistance(12.6), "13km");
  assert.equal(fns.formatDistance(325.4), "325km");
  assert.equal(fns.formatDistance(-1), "");
  assert.equal(fns.formatDistance(Number.NaN), "");
});

test("nearestFirst: 좌표가 있는 교회는 가까운 차례, 주소가 없는 교회는 따로 이름순", () => {
  const { churches } = parse(SAMPLE);
  const { near, unknown, noAddress } = fns.nearestFirst(churches, { lat: 37.59, lng: 127.0 });
  assert.deepEqual(plain(near.map((n) => n.church.name)), ["나루교회", "가람교회", "다솜교회", "바다교회"]);
  assert.ok(near[0].km < near[1].km);
  assert.deepEqual(plain(unknown), []);
  assert.deepEqual(plain(noAddress.map((c) => c.name)), ["걷는길교회"]);
});

test("nearestFirst: 주소는 있는데 좌표가 없는 교회는 거리를 모르는 교회로 따로 둔다. 교구별 목록에서는 제 교무구에 있다(자료 세션의 형식, 2026-12-26)", () => {
  const { churches } = parse({ churches: [
    { church_id: "p1", name: "좌표성당", diocese: "대전", deanery: "충북", address: "충북 ○○시 1", lat: 36.6, lng: 127.5, tel: "043-1" },
    { church_id: "p2", name: "들길성당", diocese: "대전", deanery: "충북", address: "충북 ○○시 들길 2", tel: "043-2" },
    { church_id: "p3", name: "나그네성당", diocese: "대전", deanery: "충북", web: "https://n.example" },
  ] });
  const { near, unknown, noAddress } = fns.nearestFirst(churches, { lat: 36.6, lng: 127.4 });
  assert.deepEqual(plain(near.map((n) => n.church.name)), ["좌표교회"]);
  assert.deepEqual(plain(unknown.map((c) => c.name)), ["들길교회"]);
  assert.deepEqual(plain(noAddress.map((c) => c.name)), ["나그네교회"]);
  assert.deepEqual(plain(fns.groupByDiocese(churches)[0].deaneries.map((q) => [q.name, q.churches.map((c) => c.name)])),
    [["충북교무구", ["나그네교회", "들길교회", "좌표교회"]]]);
});

test("missingPointCount: 주소는 있는데 좌표가 없는 교회만 센다. 주소가 없는 교회는 위치를 등록할 수 없어 세지 않는다(그러지 않으면 안내가 끝까지 남는다)", () => {
  const c = (id, extra) => ({ id, name: id, diocese: "", deanery: "", region: "", address: "", tel: "", web: "", ...extra });
  assert.equal(fns.missingPointCount([]), 0);
  assert.equal(fns.missingPointCount([c("a", { address: "가", lat: 37, lng: 127 }), c("b", { address: "나" }), c("c", { tel: "02-000-0000" })]), 1);
  assert.equal(fns.missingPointCount([c("a", { address: "가", lat: 37, lng: 127 }), c("c", { tel: "02-000-0000" })]), 0);
});

test("shownCount: 휴대폰은 5곳, 큰 화면은 10곳씩 늘고 전체를 넘지 않는다(사용자 결정 2026-12-27)", () => {
  assert.deepEqual([1, 2, 3].map((n) => fns.shownCount(n, false, 12)), [5, 10, 12]);
  assert.deepEqual([1, 2, 3].map((n) => fns.shownCount(n, true, 25)), [10, 20, 25]);
  assert.equal(fns.shownCount(1, false, 0), 0);
});

test("mapOpenView: 교회를 보고 돌아온 찾기 화면의 지도는 사용자가 마지막에 둔 자리로 연다(사용자 지시 2026-12-27)", () => {
  // 지어낸 자리들
  const moved = { point: { lat: 36.1, lng: 127.2 }, zoom: 12, searchHere: true };
  const ranked = { point: { lat: 35.3, lng: 128.4 }, zoom: 11 };
  // 옮긴 자리가 목록의 기준(「이 지도에서 다시 찾기」를 누른 자리)보다 먼저다. 목록의 기준은 그대로이고, 단추는 보이던 대로
  assert.deepEqual(plain(fns.mapOpenView(moved, ranked, true)),
    { view: { center: { lat: 36.1, lng: 127.2 }, zoom: 12 }, searchHere: true, restored: true });
  // 「이 지도에서 다시 찾기」를 누른 뒤 옮기지 않았으면 그 자리이고 단추는 없다
  assert.deepEqual(plain(fns.mapOpenView({ ...ranked, searchHere: false }, ranked, true)),
    { view: { center: { lat: 35.3, lng: 128.4 }, zoom: 11 }, searchHere: false, restored: true });
  // 기억한 자리가 없으면 목록의 기준, 그것도 없으면 처음 자리(나라 전체)
  assert.deepEqual(plain(fns.mapOpenView(null, ranked, true)), { view: { center: { lat: 35.3, lng: 128.4 }, zoom: 11 }, searchHere: false, restored: false });
  assert.deepEqual(plain(fns.mapOpenView(null, null, true)), { view: null, searchHere: false, restored: false });
  // 고른 교회가 있는 화면(휴대폰의 교회 화면, 큰 화면에서 교회를 연 주소)은 그 교회를 보이므로 기억한 자리로 열지 않는다
  assert.equal(fns.mapOpenView(moved, null, false).restored, false);
  assert.equal(fns.mapOpenView(moved, null, false).view, null);
});

test("nearestFirst: 거리가 같으면 이름순이다", () => {
  const { churches } = parse({ churches: [
    { church_id: "x1", name: "하늘성당", address: "서울 1", lat: 37.5, lng: 127.0, tel: "02-1" },
    { church_id: "x2", name: "가을성당", address: "서울 2", lat: 37.5, lng: 127.0, tel: "02-2" },
  ] });
  assert.deepEqual(plain(fns.nearestFirst(churches, { lat: 37.4, lng: 127 }).near.map((n) => n.church.name)), ["가을교회", "하늘교회"]);
});

test("groupByDiocese: 서울, 대전, 부산교구로 묶고 그 안을 교무구로 묶는다(사용자 지시 2027-01-01). 교무구 안은 이름순이다", () => {
  const c = (id, name, diocese, deanery) => ({ church_id: id, name, diocese, deanery, address: "서울 ○○구 1" });
  const { churches } = parse({ churches: [
    c("a", "하늘성당", "부산", "북부"), c("b", "바다성당", "부산", "중앙"),
    c("d", "들녘성당", "대전", "전라"), c("e", "가을성당", "대전", "충남"), c("f", "숲속채플", "대전"),
    c("g", "나루성당", "서울", "강화"), c("h", "가람성당", "서울", "강화"), c("i", "다솜성당", "서울교구", "중앙교무구"), c("j", "새날주교좌성당", "서울"),
  ] });
  const shape = plain(fns.groupByDiocese(churches).map((d) => [d.name, d.count, d.churches.map((x) => x.name), d.deaneries.map((q) => [q.name, q.churches.map((x) => x.name)])]));
  assert.deepEqual(shape, [
    // 교무구가 없는 교회는 교구 바로 아래에 있다. 자료가 「교구」와 「교무구」를 붙여 적었어도 같은 묶음이다
    ["서울교구", 4, ["새날주교좌성당"], [["중앙교무구", ["다솜교회"]], ["강화교무구", ["가람교회", "나루교회"]]]],
    ["대전교구", 3, ["숲속채플"], [["충남교무구", ["가을교회"]], ["전라교무구", ["들녘교회"]]]],
    ["부산교구", 2, [], [["중앙교무구", ["바다교회"]], ["북부교무구", ["하늘교회"]]]],
  ]);
});

test("groupByDiocese: 차례에 없는 교구와 교무구는 뒤에 이름순으로, 교구를 모르는 교회는 맨 끝의 「그 밖의 곳」에 둔다. 빠지는 교회는 없다", () => {
  const c = (id, diocese, deanery) => ({ church_id: id, name: `${id}성당`, diocese, deanery, tel: "02-1" });
  const { churches } = parse({ churches: [
    c("a", "", ""), c("b", "평양", ""), c("d", "제주", "동부"), c("e", "서울", "하늘"), c("f", "서울", "강화"), c("g", "서울", "가람"),
  ] });
  const groups = fns.groupByDiocese(churches);
  assert.deepEqual(plain(groups.map((d) => d.name)), ["서울교구", "제주교구", "평양교구", "그 밖의 곳"]);
  assert.deepEqual(plain(groups[0].deaneries.map((q) => q.name)), ["강화교무구", "가람교무구", "하늘교무구"]);
  assert.equal(groups.reduce((n, d) => n + d.count, 0), churches.length);
});

test("dioceseLine: 「서울교구 강남교무구」. 교무구가 없으면 교구만, 이미 붙인 낱말은 다시 붙이지 않는다", () => {
  assert.equal(fns.dioceseLine({ diocese: "서울", deanery: "강남" }), "서울교구 강남교무구");
  assert.equal(fns.dioceseLine({ diocese: "부산", deanery: "" }), "부산교구");
  assert.equal(fns.dioceseLine({ diocese: "대전교구", deanery: "충북교무구" }), "대전교구 충북교무구");
  assert.equal(fns.dioceseLine({ diocese: "", deanery: "" }), "");
});

test("mapSearchQuery: 쉼표 뒤의 상세주소와 끝의 괄호를 떼고 도로명과 건물 번호까지 남긴다", () => {
  assert.equal(fns.mapSearchQuery("경기 ○○시 가람로 7번길 5, 3층"), "경기 ○○시 가람로 7번길 5");
  assert.equal(fns.mapSearchQuery("서울 ○○구 나루로 8, 405호"), "서울 ○○구 나루로 8");
  assert.equal(fns.mapSearchQuery("서울 ○○구 다솜로 12 (다솜동)"), "서울 ○○구 다솜로 12");
  assert.equal(fns.mapSearchQuery("서울 ○○구 마루로 3"), "서울 ○○구 마루로 3");
  // 쉼표 없이 빈칸 뒤에 적은 상세주소도 뗀다. 「…번길」의 앞 숫자에서 끊지 않는다. 지번 주소는 그대로다
  assert.equal(fns.mapSearchQuery("세종 ○○ 하늘8로 12 가람상가 306호"), "세종 ○○ 하늘8로 12");
  assert.equal(fns.mapSearchQuery("제주 ○○시 바다로 34 지층"), "제주 ○○시 바다로 34");
  assert.equal(fns.mapSearchQuery("경기 ○○시 가람로 7번길 5-2 2층"), "경기 ○○시 가람로 7번길 5-2");
  assert.equal(fns.mapSearchQuery("충북 ○○군 ○○면 ○○리 27번지"), "충북 ○○군 ○○면 ○○리 27번지");
  assert.equal(fns.mapSearchQuery(""), "");
});

test("mapSearchHref: 네이버 지도와 카카오맵의 검색 웹 주소. 모든 기기에서 같고, 주소만 싣고 좌표와 내 위치는 싣지 않는다. 주소가 없으면 빈 글", () => {
  const c = { name: "가람성당", address: "경기 ○○시 가람로 19, 3층", lat: 37.5, lng: 127.01 };
  const q = encodeURIComponent("경기 ○○시 가람로 19");
  assert.equal(fns.mapSearchHref(c, "naver"), `https://map.naver.com/p/search/${q}`);
  assert.equal(fns.mapSearchHref(c, "kakao"), `https://map.kakao.com/link/search/${q}`);
  for (const site of ["naver", "kakao"]) assert.doesNotMatch(fns.mapSearchHref(c, site), /37\.5|127|%EA%B0%80%EB%9E%8C%EC%84%B1%EB%8B%B9/);
  assert.equal(fns.mapSearchHref({ name: "나그네교회", address: "" }, "naver"), "");
  assert.equal(fns.mapSearchHref({ name: "나그네교회", address: "" }, "kakao"), "");
});

test("telHref: 숫자만 남긴다", () => {
  assert.equal(fns.telHref("02-000-0001"), "tel:020000001");
  assert.equal(fns.telHref("(070) 0000 0000"), "tel:07000000000");
  assert.equal(fns.telHref("없음"), "");
});

test("locationFailNotice: 거부는 허용하는 방법과 단추의 이름, 받지 못함과 위치 기능이 없는 기기는 각자의 글(설계 §5.7)", () => {
  const how = "기기의 설정에서 … 확인한 뒤";
  const denied = fns.locationFailNotice({ code: 1 }, how);
  assert.equal(denied.title, "위치가 허용되지 않았습니다");
  assert.equal(denied.message, `${how} ‘위치 찾기’를 다시 눌러 주세요. 지금은 아래 목록에서 찾을 수 있습니다.`);
  for (const code of [2, 3]) {
    const n = fns.locationFailNotice({ code }, how);
    assert.equal(n.title, "위치를 확인하지 못했습니다");
    assert.equal(n.message, "잠시 뒤 ‘위치 찾기’를 다시 눌러 주세요. 지금은 아래 목록에서 찾을 수 있습니다.");
  }
  const none = fns.locationFailNotice(undefined, how);
  assert.equal(none.title, "위치를 받을 수 없습니다");
  assert.equal(none.message, "이 기기에서는 위치를 받을 수 없습니다. 아래 목록에서 찾을 수 있습니다.");
});

test("locationFailNotice: 「위치 다시 찾기」에서 받지 못했으면 그 단추의 이름과, 목록이 앞서 찾은 위치 그대로라는 것을 알린다", () => {
  const how = "… 확인한 뒤";
  assert.equal(fns.locationFailNotice({ code: 1 }, how, true).message,
    `${how} ‘위치 다시 찾기’를 다시 눌러 주세요. 목록은 앞서 찾은 위치에서 가까운 차례 그대로입니다.`);
  assert.equal(fns.locationFailNotice({ code: 3 }, how, true).message,
    "잠시 뒤 ‘위치 다시 찾기’를 다시 눌러 주세요. 목록은 앞서 찾은 위치에서 가까운 차례 그대로입니다.");
  assert.equal(fns.locationFailNotice(undefined, how, true).message,
    "이 기기에서는 위치를 받을 수 없습니다. 목록은 앞서 찾은 위치에서 가까운 차례 그대로입니다.");
});

test("동의 모달과 단추의 글은 와이어프레임의 것이고, 지도가 없는 화면의 글은 지도의 문장을 뺀 것이다. 장소는 「교회」다(사용자 결정 2026-12-31)", () => {
  assert.equal(fns.TEXT.consentTitle, "위치 정보 이용 동의");
  assert.equal(fns.TEXT.consentBodyMap, "지금 위치를 네이버 지도에 표시하고 가까운 교회를 찾는 데 씁니다. 지도를 보는 동안 보고 있는 지역이 네이버에 전달됩니다. 앱 운영자는 위치를 받거나 저장하지 않습니다.");
  assert.equal(fns.TEXT.consentBody, "지금 위치는 가까운 교회를 찾는 데만 씁니다. 위치는 이 기기 안에서만 쓰고, 앱 운영자는 위치를 받거나 저장하지 않습니다.");
  assert.equal(fns.TEXT.consentOk, "동의하고 찾기");
  assert.equal(fns.TEXT.locate, "위치 찾기");
  assert.equal(fns.TEXT.naverMap, "네이버 지도");
  assert.equal(fns.TEXT.kakaoMap, "카카오맵");
  assert.equal(fns.FINDER_TITLE, "가까운 교회 찾기");
  assert.equal(fns.NO_ADDRESS_GROUP, "주소가 없는 교회");
  assert.equal(fns.TEXT.parish, "소속교회");
  for (const [k, v] of Object.entries(fns.TEXT)) assert.doesNotMatch(v, /성당/, k);
});
