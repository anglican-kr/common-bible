// ── Unit tests for js/app/churches.js ───────────────────────────────────────
// Run with: node --test tests/unit/churches.test.js
//
// Runs the CHURCHES_MODEL block in node:vm (same approach as stats.test.js). 가까운 성당 찾기(ADR-111, 설계 church-finder §5, §8, §9).
// The churches here are made up: names, addresses, telephone numbers and coordinates do not belong to any real church.

import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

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
   this.fns = { FINDER_TITLE, NO_ADDRESS_GROUP, TEXT, parseChurches, distanceKm, formatDistance, nearestFirst, groupByRegion, dioceseLine,
     naverMapHref, telHref, locationFailNotice, regionOf };`,
  ctx,
  { filename: "churches.js" },
);
const fns = ctx.fns;
const plain = (v) => JSON.parse(JSON.stringify(v));

// 지어낸 교회들. 서울 둘(가까운 곳과 먼 곳), 경기 하나, 부산 하나, 주소가 없는 곳 하나
const SAMPLE = {
  _meta: { source: "시험", updated: "2026-12-28", count: 5, coordinates: "© OpenStreetMap contributors" },
  churches: [
    { church_id: "aaaaaa", name: "가람교회", diocese: "서울", deanery: "강남", region: "서울", address: "서울 ○○구 가람로 12", lat: 37.5, lng: 127.0, tel: "02-000-0001", web: "https://garam.example" },
    { church_id: "bbbbbb", name: "나루교회", diocese: "서울", deanery: "강북", region: "서울", address: "서울 ○○구 나루로 3", lat: 37.6, lng: 127.0, tel: "02-000-0002" },
    { church_id: "cccccc", name: "다솜교회", diocese: "서울", deanery: "경기", region: "경기", address: "경기 ○○시 다솜로 7", lat: 37.3, lng: 127.1 },
    { church_id: "dddddd", name: "바다교회", diocese: "부산", region: "부산광역시", address: "부산 ○○구 바다로 1", lat: 35.1, lng: 129.0, tel: "051-000-0003" },
    { church_id: "eeeeee", name: "걷는길교회", diocese: "서울", web: "https://walk.example" },
  ],
};

test("parseChurches: 줄을 화면의 교회로 바꾸고, 날짜와 좌표의 출처를 읽는다", () => {
  const { churches, updated, coordinates } = fns.parseChurches(SAMPLE);
  assert.equal(churches.length, 5);
  assert.equal(updated, "2026-12-28");
  assert.equal(coordinates, "© OpenStreetMap contributors");
  assert.deepEqual(plain(churches[0]), {
    id: "aaaaaa", name: "가람교회", diocese: "서울", deanery: "강남", region: "서울", address: "서울 ○○구 가람로 12", tel: "02-000-0001",
    web: "https://garam.example", lat: 37.5, lng: 127.0,
  });
  // 시도의 다른 이름(「부산광역시」)은 줄인 이름이다
  assert.equal(churches[3].region, "부산");
  // 주소가 없는 교회: 시도와 좌표가 없다
  assert.equal(churches[4].region, "");
  assert.equal(churches[4].lat, undefined);
});

test("parseChurches: 식별자나 이름이 없는 줄, 연락처도 주소도 없는 줄, 같은 식별자의 둘째 줄은 뺀다", () => {
  const { churches } = fns.parseChurches({ churches: [
    { name: "이름만교회", address: "서울 ○○구 1" },
    { church_id: "ffffff", address: "서울 ○○구 2" },
    { church_id: "gggggg", name: "빈교회" },
    { church_id: "hhhhhh", name: "첫줄교회", tel: "02-000-0009" },
    { church_id: "hhhhhh", name: "둘째줄교회", tel: "02-000-0010" },
    null, "글", 3,
  ] });
  assert.deepEqual(plain(churches.map((c) => c.name)), ["첫줄교회"]);
});

test("parseChurches: 홈페이지는 http(s) 주소만, 좌표는 둘 다 범위 안의 수이고 주소가 있을 때만 싣는다", () => {
  const { churches } = fns.parseChurches({ churches: [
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
    const r = fns.parseChurches(v);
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
  const { churches } = fns.parseChurches(SAMPLE);
  const { near, unknown, noAddress } = fns.nearestFirst(churches, { lat: 37.59, lng: 127.0 });
  assert.deepEqual(plain(near.map((n) => n.church.name)), ["나루교회", "가람교회", "다솜교회", "바다교회"]);
  assert.ok(near[0].km < near[1].km);
  assert.deepEqual(plain(unknown), []);
  assert.deepEqual(plain(noAddress.map((c) => c.name)), ["걷는길교회"]);
});

test("nearestFirst: 주소는 있는데 좌표가 없는 교회는 거리를 모르는 교회로 따로 둔다. 시도별 목록에서는 제 시도에 있다(자료 세션의 형식, 2026-12-26)", () => {
  const { churches } = fns.parseChurches({ churches: [
    { church_id: "p1", name: "좌표교회", region: "충북", address: "충북 ○○시 1", lat: 36.6, lng: 127.5, tel: "043-1" },
    { church_id: "p2", name: "들길교회", region: "충북", address: "충북 ○○시 들길 2", tel: "043-2" },
    { church_id: "p3", name: "나그네교회", web: "https://n.example" },
  ] });
  const { near, unknown, noAddress } = fns.nearestFirst(churches, { lat: 36.6, lng: 127.4 });
  assert.deepEqual(plain(near.map((n) => n.church.name)), ["좌표교회"]);
  assert.deepEqual(plain(unknown.map((c) => c.name)), ["들길교회"]);
  assert.deepEqual(plain(noAddress.map((c) => c.name)), ["나그네교회"]);
  const groups = fns.groupByRegion(churches);
  assert.deepEqual(plain(groups.map((g) => [g.name, g.churches.map((c) => c.name)])), [["충북", ["들길교회", "좌표교회"]], [fns.NO_ADDRESS_GROUP, ["나그네교회"]]]);
});

test("nearestFirst: 거리가 같으면 이름순이다", () => {
  const { churches } = fns.parseChurches({ churches: [
    { church_id: "x1", name: "하늘교회", address: "서울 1", lat: 37.5, lng: 127.0, tel: "02-1" },
    { church_id: "x2", name: "가을교회", address: "서울 2", lat: 37.5, lng: 127.0, tel: "02-2" },
  ] });
  assert.deepEqual(plain(fns.nearestFirst(churches, { lat: 37.4, lng: 127 }).near.map((n) => n.church.name)), ["가을교회", "하늘교회"]);
});

test("groupByRegion: 시도의 표준 차례, 그 안은 이름순, 주소가 없는 교회는 맨 끝, 빈 묶음은 없다", () => {
  const { churches } = fns.parseChurches({ churches: [
    ...SAMPLE.churches,
    { church_id: "zz", name: "가나교회", region: "서울", address: "서울 ○○구 9", tel: "02-9" },
    { church_id: "yy", name: "모름교회", region: "어딘가", address: "어딘가 1", tel: "02-8" },
  ] });
  const groups = fns.groupByRegion(churches);
  assert.deepEqual(plain(groups.map((g) => g.name)), ["서울", "부산", "경기", "그 밖의 곳", fns.NO_ADDRESS_GROUP]);
  assert.deepEqual(plain(groups[0].churches.map((c) => c.name)), ["가나교회", "가람교회", "나루교회"]);
});

test("regionOf: 열일곱 시도의 줄인 이름과 다른 이름", () => {
  assert.equal(fns.regionOf("서울특별시"), "서울");
  assert.equal(fns.regionOf("강원도"), "강원");
  assert.equal(fns.regionOf("강원특별자치도"), "강원");
  assert.equal(fns.regionOf("전라북도"), "전북");
  assert.equal(fns.regionOf("제주"), "제주");
  assert.equal(fns.regionOf("평양"), "");
});

test("dioceseLine: 「서울교구 강남교무구」. 교무구가 없으면 교구만, 이미 붙인 낱말은 다시 붙이지 않는다", () => {
  assert.equal(fns.dioceseLine({ diocese: "서울", deanery: "강남" }), "서울교구 강남교무구");
  assert.equal(fns.dioceseLine({ diocese: "부산", deanery: "" }), "부산교구");
  assert.equal(fns.dioceseLine({ diocese: "대전교구", deanery: "충북교무구" }), "대전교구 충북교무구");
  assert.equal(fns.dioceseLine({ diocese: "", deanery: "" }), "");
});

test("naverMapHref: 교회의 주소만 검색어로 싣는다. 주소가 없으면 빈 글", () => {
  assert.equal(fns.naverMapHref({ address: "서울 ○○구 가람로 12" }), `https://map.naver.com/p/search/${encodeURIComponent("서울 ○○구 가람로 12")}`);
  assert.equal(fns.naverMapHref({ address: "" }), "");
  // 좌표나 내 위치를 싣지 않는다
  assert.doesNotMatch(fns.naverMapHref({ address: "서울 1", lat: 37.5, lng: 127 }), /37\.5|127/);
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
  assert.equal(denied.message, `${how} ‘내 위치 찾기’를 다시 눌러 주세요. 지금은 아래 목록에서 찾을 수 있습니다.`);
  for (const code of [2, 3]) {
    const n = fns.locationFailNotice({ code }, how);
    assert.equal(n.title, "위치를 확인하지 못했습니다");
    assert.equal(n.message, "잠시 뒤 ‘내 위치 찾기’를 다시 눌러 주세요. 지금은 아래 목록에서 찾을 수 있습니다.");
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

test("동의 모달의 글은 설계 §5.6의 첫째 안이고, 화면의 제목은 「가까운 성당 찾기」다", () => {
  assert.equal(fns.TEXT.consentTitle, "위치를 사용할까요?");
  assert.equal(fns.TEXT.consentBody, "지금 위치를 한 번 확인해 가까운 성당을 찾는 데만 씁니다. 위치는 이 기기 안에서만 쓰고 저장하지 않으며, 운영자나 다른 회사로 보내지 않습니다.");
  assert.equal(fns.TEXT.consentOk, "동의하고 찾기");
  assert.equal(fns.TEXT.locate, "내 위치 찾기");
  assert.equal(fns.FINDER_TITLE, "가까운 성당 찾기");
});
