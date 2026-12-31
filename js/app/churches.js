// @ts-check
"use strict";

// 가까운 교회 찾기(이슈 #960, ADR-111, 설계 docs/design/church-finder.md). 홈 탭의 두 주소다(ADR-111 §8):
//   /churches          찾기 화면. 지도(지도 모듈이 있을 때), 「위치 찾기」 카드와 그 아래의 목록(위치를 받기 전에는 교구와 교무구별, 받은 뒤에는 가까운 차례)
//   /churches/<식별자>  교회 화면. 큰 화면에서는 찾기 화면의 오른쪽 칸에 그 교회를 연 모습이다
// 위치는 「위치 찾기」를 누르고 앱의 동의 모달에서 동의했을 때만 한 번 받아(ADR-111 §1, §2), 이 모듈의 메모리에만 둔다. 저장소, 주소,
// 동기화에 적지 않고 교회 찾기의 화면을 떠나면 버린다(routing.js가 다른 화면을 그릴 때 `forgetChurchPosition`을 부른다). 동의는 그 기기에
// 기억해 다시 묻지 않는다(와이어프레임의 제안). 거리는 기기에서 계산한다(하버사인). 교회의 자료는 `lectionary/churches.json`이고(설계 §8.2),
// 화면을 처음 열 때 받는다. 홈을 그릴 때는 받지 않는다. 배치와 글은 2026-12-17, 12-18의 와이어프레임을 따른다.
// 앱 안의 지도(설계 §4, §9.4)는 지도 모듈(`church-map.js`, 지도 PR #1248)의 몫이다. 이 모듈은 지도의 자리를 두고, `setChurchMap`으로 지도
// 모듈의 `mountChurchMap`을 받으면 그 자리에 지도를 넣는다. 받기 전에는 자리를 그리지 않는다(약속은 설계 §4.5 「앱 쪽 모듈」).
// Cross-module dependencies: window.appHelpers (el, clearNode, _$, icon, ICON_PATHS, isLargeLayout, LARGE_LAYOUT_QUERY, isModifiedClick,
// churchName, SCROLL_ANCHORING), window.appBars (barBottom),
// window.appOverlay (createOverlay), window.appStorage (loadParish), window.appSettings (detectOS), window.appBookmark (openNoticeModal),
// window.setTitle, window.hideAudioBar, window.announce, window.route. localStorage: the consent and the map's opening (keys below).

/** @typedef {import("../types.js").Church} Church */
/** @typedef {import("../types.js").ChurchPoint} ChurchPoint */
/** @typedef {import("../types.js").ChurchMapMount} ChurchMapMount */
/** @typedef {import("../types.js").ChurchMapHandle} ChurchMapHandle */

import { loadDataJson } from "./data-fetch.js";
import { enterScreen, backMark } from "./profile-menu.js";
import { LOCATION_DENIED_HOW } from "./sunset.js";
import { mountChurchMap } from "./church-map.js";

const { el, clearNode, _$, icon, ICON_PATHS, isLargeLayout, LARGE_LAYOUT_QUERY, isModifiedClick, headerIcon, HEADER_ICON_PATHS, APP_NAME, churchName, SCROLL_ANCHORING } = window.appHelpers;

// ── BEGIN CHURCHES_MODEL ──
// Pure: tests/unit/churches.test.js slices this block.

/** 화면의 제목이자 방문 기록의 제목(ADR-111 §9). 교회 화면도 이 제목이다: 교회의 이름을 문서 제목과 방문 기록에 싣지 않는다. */
const FINDER_TITLE = "가까운 교회 찾기";

// 교구의 차례와 그 안의 교무구의 차례(사용자 지시 2027-01-01, ADR-111 §8). 교무구는 교구의 주소록이 적은 차례다. 여기에 없는 이름은 뒤에 이름순으로 둔다.
/** @type {ReadonlyArray<readonly [string, ReadonlyArray<string>]>} */
const DIOCESES = [
  ["서울", ["중앙", "강남", "서부", "남부", "강화"]],
  ["대전", ["중앙", "충남", "충북", "강원", "전라"]],
  ["부산", ["중앙", "북부"]],
];

/** 주소가 없는 교회의 묶음 이름(설계 §9.8의 넷째). 가까운 차례의 끝에 둔다(교구별 목록에서는 제 교무구에 있다). */
const NO_ADDRESS_GROUP = "주소가 없는 교회";
/** 주소는 있는데 좌표가 아직 없는 교회의 묶음 이름. 가까운 차례의 끝, 「주소가 없는 교회」 앞에 둔다(교구별 목록에서는 제 교무구에 있다). */
const NO_DISTANCE_GROUP = "거리를 알 수 없는 교회";

// 위치(설계 §5.2): 높은 정밀도를 청하지 않고 15초를 기다린다. 처음 찾을 때는 브라우저가 1분 안에 받아 둔 위치를 그대로 쓰고,
// 「위치 다시 찾기」는 새로 받는다.
const POSITION_TIMEOUT_MS = 15000;
const POSITION_MAX_AGE_MS = 60000;
// 브라우저가 알려 준 오차가 이보다 크면 목록 위에 안내를 둔다(설계 §5.2)
const ACCURACY_WARN_M = 1000;
// 지구의 평균 반지름(km, IUGG). 직선 거리(대원 거리)의 계산에 쓴다
const EARTH_RADIUS_KM = 6371.0088;

// 화면의 글. 와이어프레임(2026-12-17, 12-18, 사용자와 정함)의 글을 따른다. 장소를 가리키는 낱말은 「교회」다(사용자 결정 2026-12-31, ADR-111 §6)
const TEXT = /** @type {const} */ ({
  locate: "위치 찾기",
  locating: "위치를 확인하는 중…",
  relocate: "위치 다시 찾기",
  intro: "내 위치에서 가까운 교회를 거리순으로 보여 줍니다.",
  introMap: "지도를 옮겨서 찾을 수도 있습니다.",
  nearHere: "지금 위치에서 가까운 순",
  nearMap: "지도의 가운데에서 가까운 순",
  inaccurate: "위치가 정확하지 않을 수 있습니다.",
  straight: "거리는 직선 거리입니다.",
  parish: "소속교회",
  more: "더보기",
  loading: "교회 목록을 불러오는 중입니다.",
  // 좌표가 아직 없는 교회의 안내(사용자 지시 2026-12-27). `{n}`은 그런 교회의 수이고, 모두 등록되면 안내가 저절로 없어진다
  missingPoints: "교회 {n}곳의 위치 정보를 등록하는 중입니다. 지도에는 아직 보이지 않지만 목록에서 찾을 수 있습니다.",
  missingPoint: "지도에 표시할 위치 정보를 등록하는 중입니다.",
  offline: "인터넷에 연결하면 가까운 교회를 찾을 수 있습니다.",
  failed: "교회 목록을 불러오지 못했습니다.",
  empty: "준비된 교회 목록이 없습니다.",
  retry: "다시 시도",
  pick: "목록에서 교회를 누르면 여기에 보입니다.",
  address: "주소",
  tel: "전화",
  web: "홈페이지",
  naverMap: "네이버 지도",
  kakaoMap: "카카오맵",
  copied: "주소를 복사했습니다.",
  copyFailed: "주소를 복사하지 못했습니다.",
  consentTitle: "위치 정보 이용 동의",
  // 지도가 있을 때는 와이어프레임의 초안이다. 지도가 없는 목록만의 화면에서는 지도의 문장을 뺀 글이다(PM의 기본값, 사용자 확인 대기)
  consentBodyMap: "지금 위치를 네이버 지도에 표시하고 가까운 교회를 찾는 데 씁니다. 지도를 보는 동안 보고 있는 지역이 네이버에 전달됩니다. 앱 운영자는 위치를 받거나 저장하지 않습니다.",
  consentBody: "지금 위치는 가까운 교회를 찾는 데만 씁니다. 위치는 이 기기 안에서만 쓰고, 앱 운영자는 위치를 받거나 저장하지 않습니다.",
  consentOk: "동의하고 찾기",
  cancel: "취소",
});

/** @param {unknown} v @returns {v is number} */
function isFiniteNumber(v) {
  return typeof v === "number" && Number.isFinite(v);
}

/** @param {unknown} v @returns {string} 앞뒤의 빈칸을 뗀 글. 글이 아니면 빈 글이다 */
function textOf(v) {
  return typeof v === "string" ? v.trim() : "";
}

/**
 * `lectionary/churches.json`(설계 §8.2)을 화면이 쓰는 교회 목록으로 바꾼다. 식별자나 이름이 없는 줄은 뺀다. 홈페이지는 `http(s)://`로 시작할
 * 때만 싣는다(링크로 여는 값이라 다른 형식의 주소를 막는다). 좌표는 위도와 경도가 둘 다 범위 안의 수일 때만이다. 주소가 없는 교회는 홈페이지나
 * 전화가 있을 때만 싣는다(ADR-111 §6). 같은 식별자가 다시 나오면 앞의 줄을 쓴다. 이름은 `nameOf`가 바꾼 것이다: 자료의 「용인성당」을 설정의 소속교회
 * 목록과 같은 「용인교회」로 적는다(helpers.js `churchName`).
 * @param {unknown} json
 * @param {(name: string) => string} nameOf
 * @returns {{ churches: Church[], updated: string, coordinates: string }}
 */
function parseChurches(json, nameOf) {
  const root = /** @type {any} */ (json);
  const rows = root && Array.isArray(root.churches) ? root.churches : [];
  /** @type {Church[]} */
  const churches = [];
  const seen = new Set();
  for (const r of rows) {
    if (!r || typeof r !== "object") continue;
    const id = textOf(r.church_id);
    const name = nameOf(textOf(r.name));
    if (!id || !name || seen.has(id)) continue;
    const address = textOf(r.address);
    const tel = textOf(r.tel);
    const webRaw = textOf(r.web);
    const web = /^https?:\/\/[^\s/]+/i.test(webRaw) ? webRaw : "";
    if (!address && !tel && !web) continue;
    seen.add(id);
    /** @type {Church} */
    const c = { id, name, diocese: textOf(r.diocese), deanery: textOf(r.deanery), address, tel, web };
    if (address && isFiniteNumber(r.lat) && isFiniteNumber(r.lng) && Math.abs(r.lat) <= 90 && Math.abs(r.lng) <= 180) {
      c.lat = r.lat;
      c.lng = r.lng;
    }
    churches.push(c);
  }
  const meta = root && root._meta && typeof root._meta === "object" ? root._meta : {};
  return { churches, updated: textOf(meta.updated), coordinates: textOf(meta.coordinates) };
}

/**
 * 가까운 차례의 목록에서 보일 교회의 수. 휴대폰은 5곳, 큰 화면은 10곳씩 보이고 「더보기」를 누를 때마다 그만큼 더 보인다(사용자 결정 2026-12-27).
 * @param {number} pages  1부터. 「더보기」를 누르면 하나 는다
 * @param {boolean} large @param {number} total @returns {number}
 */
function shownCount(pages, large, total) {
  return Math.min(total, pages * (large ? 10 : 5));
}

/**
 * 찾기 화면의 지도가 열릴 자리(사용자 지시 2026-12-27: 교회를 보고 돌아오면 떠나기 직전에 보던 지도 그대로). 지도에 고른 교회가 없는 찾기 화면이면
 * 사용자가 마지막에 둔 자리(옮기거나 키운 자리, 「이 지도에서 다시 찾기」를 누른 자리)로, 그 자리가 없으면 목록이 가까운 차례를 매긴 지도의
 * 가운데로, 둘 다 없으면 처음 자리(null)로 연다. `searchHere`는 떠날 때 「이 지도에서 다시 찾기」가 보이던 자리면 참이다.
 * @param {{ point: { lat: number, lng: number }, zoom: number, searchHere: boolean } | null} userView
 * @param {{ point: { lat: number, lng: number }, zoom: number } | null} mapCenter
 * @param {boolean} finderWithoutChurch  찾기 화면이고 지도에 보일 고른 교회가 없다(좌표가 없는 교회를 골랐으면 없는 것이다)
 * @returns {{ view: { center: { lat: number, lng: number }, zoom: number } | null, searchHere: boolean, restored: boolean }}
 */
function mapOpenView(userView, mapCenter, finderWithoutChurch) {
  if (finderWithoutChurch && userView) {
    return { view: { center: userView.point, zoom: userView.zoom }, searchHere: userView.searchHere, restored: true };
  }
  return { view: mapCenter ? { center: mapCenter.point, zoom: mapCenter.zoom } : null, searchHere: false, restored: false };
}

/** @param {number} deg */
const rad = (deg) => (deg * Math.PI) / 180;

/**
 * 두 점 사이의 직선 거리(대원 거리, km). 하버사인 공식이다(설계 §5.3).
 * @param {ChurchPoint} a @param {ChurchPoint} b @returns {number}
 */
function distanceKm(a, b) {
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * 거리의 표기(설계 §5.3): 1km 아래는 100m 단위(가장 짧아도 「100m」), 10km 아래는 0.1km 단위, 그 위는 1km 단위다. 반올림해 단위가 바뀌는
 * 값(950m는 「1.0km」, 9.96km는 「10km」)은 다음 단위로 적는다.
 * @param {number} km @returns {string}
 */
function formatDistance(km) {
  if (!isFiniteNumber(km) || km < 0) return "";
  const m = Math.round(km * 10) * 100;
  if (m < 1000) return `${Math.max(100, m)}m`;
  const tenths = Math.round(km * 10) / 10;
  if (tenths < 10) return `${tenths.toFixed(1)}km`;
  return `${Math.round(km)}km`;
}

/** @param {Church | null} c @returns {boolean} whether the church has coordinates, so the map can show it */
function hasPoint(c) {
  return c !== null && c.lat !== undefined && c.lng !== undefined;
}

/**
 * 주소는 있는데 좌표가 아직 없는 교회의 수. 찾기 화면 맨 위의 안내에 쓴다. 주소가 없는 교회는 등록할 위치가 없으므로 세지 않는다.
 * @param {ReadonlyArray<Church>} churches @returns {number}
 */
function missingPointCount(churches) {
  return churches.filter((c) => c.address && !hasPoint(c)).length;
}

/** @param {Church} a @param {Church} b */
const byName = (a, b) => a.name.localeCompare(b.name, "ko");

/**
 * 가까운 차례(ADR-111 §8). 좌표가 있는 교회를 `from`에서 가까운 차례로 늘어놓고, 거리가 같으면 이름순이다. 거리를 모르는 교회는 따로 이름순으로
 * 둔다: 주소는 있는데 좌표가 아직 없는 교회(`unknown`, 사람이 좌표를 주기 전)와 주소가 없는 교회(`noAddress`)다.
 * @param {ReadonlyArray<Church>} churches @param {ChurchPoint} from
 * @returns {{ near: Array<{ church: Church, km: number }>, unknown: Church[], noAddress: Church[] }}
 */
function nearestFirst(churches, from) {
  /** @type {Array<{ church: Church, km: number }>} */
  const near = [];
  /** @type {Church[]} */
  const unknown = [];
  /** @type {Church[]} */
  const noAddress = [];
  for (const c of churches) {
    if (c.lat !== undefined && c.lng !== undefined) near.push({ church: c, km: distanceKm(from, { lat: c.lat, lng: c.lng }) });
    else (c.address ? unknown : noAddress).push(c);
  }
  near.sort((a, b) => a.km - b.km || byName(a.church, b.church));
  unknown.sort(byName);
  noAddress.sort(byName);
  return { near, unknown, noAddress };
}

/** @param {string} name @param {string} word @returns {string} 「서울」과 「교구」를 「서울교구」로. 이미 붙어 있으면 그대로, 이름이 없으면 빈 글이다 */
function withWord(name, word) {
  return !name || name.endsWith(word) ? name : `${name}${word}`;
}

/**
 * 위치를 쓰지 않는 사람의 목록(설계 §9.3): 교구로 묶고 그 안을 교무구로 다시 묶는다(사용자 지시 2027-01-01). 교무구 안은 이름순이다. 교무구가 없는
 * 교회(주교좌성당, 특수선교교회)는 `churches`에 있고, 교구를 알 수 없는 교회는 맨 끝의 「그 밖의 곳」이다. 빈 묶음은 없다.
 * @param {ReadonlyArray<Church>} churches
 * @returns {Array<{ name: string, count: number, churches: Church[], deaneries: Array<{ name: string, churches: Church[] }> }>}
 */
function groupByDiocese(churches) {
  /** @type {Map<string, Map<string, Church[]>>} */
  const dioceses = new Map();
  for (const c of [...churches].sort(byName)) {
    const diocese = withWord(c.diocese, "교구");
    const deanery = withWord(c.deanery, "교무구");
    const deaneries = dioceses.get(diocese) ?? new Map();
    dioceses.set(diocese, deaneries);
    deaneries.set(deanery, [...(deaneries.get(deanery) ?? []), c]);
  }
  // An unlisted name goes after the listed ones, by name; no name at all goes last
  const inOrder = (/** @type {Iterable<string>} */ names, /** @type {ReadonlyArray<string>} */ order) => {
    const rank = (/** @type {string} */ n) => (n ? (order.indexOf(n) + 1 || order.length + 1) : order.length + 2);
    return [...names].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b, "ko"));
  };
  return inOrder(dioceses.keys(), DIOCESES.map(([name]) => withWord(name, "교구"))).map((name) => {
    const deaneries = /** @type {Map<string, Church[]>} */ (dioceses.get(name));
    const known = DIOCESES.find(([n]) => withWord(n, "교구") === name)?.[1] ?? [];
    return {
      name: name || "그 밖의 곳",
      count: [...deaneries.values()].reduce((sum, list) => sum + list.length, 0),
      churches: deaneries.get("") ?? [],
      deaneries: inOrder(deaneries.keys(), known.map((n) => withWord(n, "교무구"))).filter(Boolean)
        .map((n) => ({ name: n, churches: /** @type {Church[]} */ (deaneries.get(n)) })),
    };
  });
}

/**
 * 교구와 교무구의 줄(「서울교구 강남교무구」, 사용자 결정 2026-12-18). 자료가 「교구」와 「교무구」를 붙여 적었어도 두 번 붙이지 않는다.
 * @param {Church} c @returns {string}
 */
function dioceseLine(c) {
  return [withWord(c.diocese, "교구"), withWord(c.deanery, "교무구")].filter(Boolean).join(" ");
}

/**
 * 지도 사이트에서 찾을 검색어: 교회의 주소에서 상세주소(쉼표 뒤의, 또는 건물 번호 뒤 빈칸 다음의 층, 호, 건물 이름)와 끝의 괄호(참고항목)를 뗀 도로명과 건물 번호까지다. 도로명주소는
 * 상세주소를 쉼표 뒤에 적는다. 뒷부분이 붙으면 검색이 그 글자까지 맞추려다 빗나갈 수 있다(2026-12-26, 네이버 지도에서 네 곳을 확인했고 줄여도 같은
 * 곳을 찾는다).
 * @param {string} address @returns {string}
 */
function mapSearchQuery(address) {
  const head = address.split(",")[0].replace(/\s*\([^)]*\)\s*$/, "").trim();
  // 쉼표 없이 빈칸 뒤에 적은 상세주소(「… 12 가람상가 306호」, 「… 34 지층」)도 뗀다: 마지막 도로명(…로, …길)과 그 건물 번호까지
  const road = head.match(/^(.*(?:로|길)\s*\d+(?:-\d+)?)(?:\s|$)/);
  return road ? road[1] : head;
}

/**
 * 「네이버 지도」와 「카카오맵」 단추가 여는 웹 주소(사용자 의견 2026-12-26, 와이어프레임의 「지도 앱에서 열기」를 대신한다). 모든 기기에서 같은 웹
 * 주소이고 교회의 주소로 찾는다. 앱 전용 주소(`nmap://`, `kakaomap://`)는 앱이 없는 기기에서 열리지 않아 쓰지 않는다. 좌표는 길 가운데인 것이 많아
 * 넘기지 않는다. 내 위치는 싣지 않는다(ADR-111 §5). 카카오맵의 주소는 공식 안내(https://apis.map.kakao.com/web/guide/#bigmapurl 「지도 검색결과
 * 바로가기」, `/link/search/검색어`)를 따른다. 주소가 없으면 빈 글이다.
 * @param {Church} c @param {"naver" | "kakao"} site @returns {string}
 */
function mapSearchHref(c, site) {
  const q = c.address ? mapSearchQuery(c.address) : "";
  if (!q) return "";
  return site === "naver" ? `https://map.naver.com/p/search/${encodeURIComponent(q)}` : `https://map.kakao.com/link/search/${encodeURIComponent(q)}`;
}

/**
 * 전화를 거는 링크(`tel:`). 숫자 말고는 뺀다(「02-000-0000」은 `tel:020000000`).
 * @param {string} tel @returns {string}
 */
function telHref(tel) {
  const digits = tel.replace(/[^0-9]/g, "");
  return digits ? `tel:${digits}` : "";
}

/**
 * 위치를 받지 못했을 때의 알림(설계 §5.7, ADR-074 §3의 표). 브라우저의 오류 코드로 거부(1)와 받지 못함(2 위치를 알 수 없음, 3 시간 초과)을
 * 나누고, 오류가 없으면 위치 기능이 없는 기기다. 거부는 운영체제마다 허용하는 곳이 달라 `deniedHow`가 그 방법이다. 「위치 다시 찾기」에서
 * 받지 못했으면(`again`) 그 단추의 이름을 적고, 목록은 앞서 찾은 위치 그대로라고 알린다(「해 질 때 저녁기도」의 「위치 다시 확인」과 같다).
 * @param {{ code: number } | undefined} err @param {string} deniedHow @param {boolean} [again]
 * @returns {{ title: string, message: string }}
 */
function locationFailNotice(err, deniedHow, again = false) {
  const button = again ? TEXT.relocate : TEXT.locate;
  const tail = again ? "목록은 앞서 찾은 위치에서 가까운 차례 그대로입니다." : "지금은 아래 목록에서 찾을 수 있습니다.";
  if (!err) return { title: "위치를 받을 수 없습니다", message: `이 기기에서는 위치를 받을 수 없습니다. ${again ? tail : "아래 목록에서 찾을 수 있습니다."}` };
  if (err.code === 1) return { title: "위치가 허용되지 않았습니다", message: `${deniedHow} ‘${button}’를 다시 눌러 주세요. ${tail}` };
  return { title: "위치를 확인하지 못했습니다", message: `잠시 뒤 ‘${button}’를 다시 눌러 주세요. ${tail}` };
}

// ── END CHURCHES_MODEL ──

// ── The data ──

/** The parsed file, once loaded in this page. @type {{ churches: Church[], updated: string, coordinates: string } | null} */
let _data = null;
/** @type {Promise<void> | null} */
let _loading = null;
/** Why the last load failed. @type {"offline" | "failed" | null} */
let _loadError = null;

/** Load `lectionary/churches.json` once. A failure is kept until the next attempt (「다시 시도」 or opening the screen again). */
function loadChurches() {
  if (_data) return Promise.resolve();
  if (!_loading) {
    _loadError = null;
    _loading = loadDataJson("lectionary/churches.json").then((json) => {
      _data = parseChurches(json, churchName);
    }, (e) => {
      console.error(e);
      _loadError = navigator.onLine === false ? "offline" : "failed";
    }).finally(() => { _loading = null; });
  }
  return _loading;
}

// ── Consent and the map's opening, remembered on this device ──

// 위치 정보 이용 동의는 한 번 동의하면 그 기기에서 다시 묻지 않는다(와이어프레임 2026-12-18의 제안, PM의 기본값, 사용자 확인 대기). 값은 동의한
// 글의 종류다: "list"는 지도가 없는 목록만의 글, "map"은 지도에 내 위치를 표시하는 글이다. 지도가 생긴 뒤에는 "list"에 동의한 사람에게도 다시
// 묻는다. 위치 자체는 저장하지 않는다(ADR-111 §1). 브라우저의 위치 권한은 브라우저가 따로 관리한다.
const CONSENT_KEY = "bible-church-location-consent";
// 「지도 보기」를 한 번 누른 기기는 다음부터 화면을 열면 지도를 바로 불러온다(설계 §9.4, PM의 기본값, 사용자 확인 대기)
const MAP_OPEN_KEY = "bible-church-map-open";

/** @param {string} key @returns {string} */
function readKey(key) {
  try { return localStorage.getItem(key) ?? ""; } catch { return ""; }
}
/** @param {string} key @param {string} value */
function writeKey(key, value) {
  try { localStorage.setItem(key, value); } catch { /* private mode: asked again next time */ }
}

/** @returns {boolean} whether this device agreed to the text the consent dialog shows now */
function consented() {
  const v = readKey(CONSENT_KEY);
  return _mount ? v === "map" : v === "list" || v === "map";
}

// ── Position (memory only, ADR-111 §1) ──

/** The position last found on the finder's screens, dropped when they are left. @type {(ChurchPoint & { accuracy: number }) | null} */
let _here = null;
/** The map's view the list is ordered from (「이 지도에서 다시 찾기」), else the list follows the position. @type {{ point: ChurchPoint, zoom: number } | null} */
let _mapCenter = null;
// Each request takes a turn; a position that arrives after a later request, or after the screens were left, is dropped.
let _turn = 0;
let _locating = false;
// Counts the churches picked, the same one again included: a position that arrives leaves the map on a church picked meanwhile.
let _picks = 0;
/**
 * The view the user last left the finder's map at (moved or zoomed it, or ranked the list from it): after a church's screen
 * the finder's map reopens there, not on the whole country (사용자 지시 2026-12-27). Moves the map makes itself (going to a
 * picked church, to the position) are not the user's. `searchHere`: 「이 지도에서 다시 찾기」 was showing. It does not change
 * the list's order (`_mapCenter` does). Memory only, dropped with the position (ADR-111 §1).
 * @type {{ point: ChurchPoint, zoom: number, searchHere: boolean } | null}
 */
let _userView = null;
// Counts the finder's maps reopened on the user's view: a position that arrives after one leaves that view as it is.
let _restores = 0;
// How far the list in the nearest-first order was opened: kept while the user looks at a church and comes back, and back to
// the start when the order changes (`foldList`).
let _pages = 1;
/** The groups the user folded or unfolded, by name: true is open. A group not here is as the list first draws it. @type {Map<string, boolean>} */
const _folds = new Map();
// Whether `_folds` is what the finder shows now, empty included. False until the finder is drawn and once it is left: the
// history entry has the groups then (`bringBackFolds`).
let _foldsLive = false;
/** The church just picked, until a list has opened its groups: the phone's church screen has no list, so the large layout's does when the window grows. @type {string | null} */
let _reveal = null;

/** @returns {Record<string, unknown>} */
function historyState() {
  return history.state && typeof history.state === "object" ? history.state : {};
}

/**
 * Write the groups on the finder's history entry. Going back to the finder after another screen, and the reload of an app update,
 * put the entry's scroll back (tab-history.js): without its groups the same scroll shows other churches.
 */
function keepFolds() {
  // The finder stays on screen while the next one loads, and the address is that one's by then
  if (!location.pathname.startsWith("/churches")) return;
  const { churchFolds: old, ...rest } = historyState();
  if (!_folds.size && old === undefined) return;
  history.replaceState(_folds.size ? { ...rest, churchFolds: [..._folds] } : rest, "");
}

/** The groups as this entry has them, unless the finder was not left since (`_foldsLive`). An older version may have written them. */
function bringBackFolds() {
  if (_foldsLive) { keepFolds(); return; }
  _foldsLive = true;
  // The finder left stays on screen while the next one loads: a group pressed then is not this visit's
  _folds.clear();
  const { churchFolds } = historyState();
  if (!Array.isArray(churchFolds)) return;
  for (const e of churchFolds) if (Array.isArray(e) && typeof e[0] === "string" && typeof e[1] === "boolean") _folds.set(e[0], e[1]);
}

/** The list has a new order: show its first churches again, and its groups as first drawn. */
function foldList() {
  _pages = 1;
  _folds.clear();
  keepFolds();
}

/**
 * Drop the position, the view the user left the finder's map at, and anything ordered from them (routing.js calls this when
 * it draws a screen that is not the finder's).
 */
function forgetChurchPosition() {
  _screen?.teardown();
  // Not `foldList`: the finder's entry keeps its groups for when the user goes back to it
  _pages = 1;
  _folds.clear();
  _foldsLive = false;
  _reveal = null;
  if (!_here && !_mapCenter && !_locating && !_userView) return;
  _here = null;
  _mapCenter = null;
  _userView = null;
  _locating = false;
  ++_turn;
}

// ── The map (설계 §4.5 「앱 쪽 모듈」, §9.4) ──

/** The map module's mount (`church-map.js` `mountChurchMap`), once handed in. Until then no map's slot is drawn. @type {ChurchMapMount | null} */
let _mount = null;

/**
 * The seam to the map module (지도 PR #1248, 설계 §4.5 「앱 쪽 모듈」): `setChurchMap(mountChurchMap)`. From the next draw the finder
 * has the map's slot (on the phone at the top of the finder and of a church's screen, on the large layout at the top of the right column) and
 * mounts the map in it. The map module draws its own 「지도 보기」 gate and its note; this module remembers on the device that
 * the gate was passed (`MAP_OPEN_KEY`) and hands it back as `opened`. Null takes the map away.
 * @param {ChurchMapMount | null} mount
 */
function setChurchMap(mount) {
  _mount = mount;
}

// 지도 PR #1248이 목록 PR #1246 뒤에 머지되어 여기서 잇는다(설계 §4.5).
setChurchMap(mountChurchMap);

// ── The screen ──

/**
 * @typedef {Object} FinderScreen
 * @property {HTMLElement} root
 * @property {HTMLElement} listBox    the list column (the whole screen on the phone)
 * @property {HTMLElement | null} detailBox  the large layout's right column
 * @property {string | null} churchId  the church shown (phone: the church screen; large: the right column)
 * @property {boolean} large
 * @property {ChurchMapHandle | null} map  the map mounted in the slot, if any
 * @property {() => void} teardown
 */
/** @type {FinderScreen | null} */
let _screen = null;

/** @param {FinderScreen} s */
function isLive(s) {
  return _screen === s && s.root.isConnected;
}

/** @returns {Church | null} */
function churchById(/** @type {string | null} */ id) {
  if (!id || !_data) return null;
  return _data.churches.find((c) => c.id === id) ?? null;
}

/** @returns {ChurchPoint | null} the point distances are measured from */
function referencePoint() {
  if (_mapCenter) return _mapCenter.point;
  return _here ? { lat: _here.lat, lng: _here.lng } : null;
}

/**
 * The finder (`/churches`) and a church (`/churches/<id>`); routing.js calls this for both. On the large layout both draw
 * the list on the left and the map and the church, or the hint, on the right.
 * @param {string | null} churchId
 * @param {boolean} [keepScroll]  a redraw of the screen the user is on (the layout or a setting changed), not one just entered
 * @returns {Promise<void>} once the data is in (or failed) and the screen is drawn
 */
function renderChurches(churchId, keepScroll = false) {
  if (_screen) _screen.teardown();
  _screen = null;
  bringBackFolds();
  const $app = _$("app");
  window.setTitle(FINDER_TITLE);
  _$("page-title").appendChild(makeFinderBack(churchId));
  window.hideAudioBar();
  clearNode($app);
  const large = isLargeLayout();
  const listBox = el("div", { className: "church-list-col" });
  const detailBox = large ? el("div", { className: "church-detail-col" }) : null;
  const root = el("div", { className: `church-view${large ? " church-view--split" : ""}`, role: "region", "aria-label": FINDER_TITLE, tabindex: "-1" });
  root.append(listBox, ...(detailBox ? [detailBox] : []));
  $app.appendChild(root);
  const mq = window.matchMedia?.(LARGE_LAYOUT_QUERY);
  /** @type {FinderScreen} */
  const s = { root, listBox, detailBox, churchId, large, map: null, teardown: () => {} };
  // The layout crossing the large layout's bound redraws the screen in the other arrangement (same address).
  const onLayout = () => {
    if (!isLive(s)) { s.teardown(); return; }
    // The phone's church screen opens at its top (its map would be half under the title bar at the large list's scroll)
    if (isLargeLayout() !== s.large) void renderChurches(s.churchId, isLargeLayout() || !s.churchId);
  };
  mq?.addEventListener?.("change", onLayout);
  s.teardown = () => {
    mq?.removeEventListener?.("change", onLayout);
    s.map?.destroy();
    s.map = null;
    if (_screen === s) _screen = null;
  };
  _screen = s;
  // Entered from a list scrolled down, the church's map would open half under the title bar. Going back restores the
  // finder's place after this (tab-history.js `onRouteEnd`).
  if (!keepScroll) window.scrollTo({ top: 0, behavior: "instant" });
  if (_data) { draw(s); return Promise.resolve(); }
  listBox.append(statusBlock(TEXT.loading, false));
  return loadChurches().then(() => { if (isLive(s)) draw(s); });
}

/**
 * The phone's church screen shows the church's name in the title bar (와이어프레임). The document title stays the finder's:
 * the visit records and the tag's own events read it, and the church's name would tell where the user is (ADR-111 §9).
 * @param {string} name
 */
function showChurchTitle(name) {
  const back = _$("page-title").querySelector(".title-back-btn");
  window.setTitle(name);
  if (back) _$("page-title").appendChild(back);
  document.title = `${FINDER_TITLE} — ${APP_NAME}`;
}

/** Draw the screen's content once the data is in (or failed). @param {FinderScreen} s */
function draw(s) {
  s.map?.destroy();
  s.map = null;
  clearNode(s.listBox);
  if (s.detailBox) clearNode(s.detailBox);
  if (!_data) {
    s.listBox.append(statusBlock(_loadError === "offline" ? TEXT.offline : TEXT.failed, true));
    return;
  }
  const church = churchById(s.churchId);
  if (s.churchId && !church) {
    // 없는 식별자의 주소는 찾기 화면을 보인다(설계 §9.2)
    history.replaceState(history.state, "", "/churches");
    s.churchId = null;
    // The ‹ button was made for a church screen (back to the finder); this is the finder, whose ‹ goes home
    _$("page-title").querySelector(".title-back-btn")?.replaceWith(makeFinderBack(null));
  }
  if (!s.large && church) {
    // 고른 교회를 지도에서 보인다(사용자 지시 2026-12-27). 좌표가 없는 교회에는 지도를 두지 않는다
    const slot = hasPoint(church) ? buildMapSlot() : null;
    showChurchTitle(church.name);
    s.listBox.append(...(slot ? [slot] : []), buildChurch(church, false));
    if (slot) mountMap(s, slot);
    return;
  }
  if (_data.churches.length === 0) {
    s.listBox.append(statusBlock(TEXT.empty, false));
    return;
  }
  // 와이어프레임의 배치: 휴대폰은 지도, 「위치 찾기」 카드(위치를 찾은 뒤에는 「지금 위치에서 가까운 순」 줄), 목록의 차례다. 큰 화면은 왼쪽에 카드와
  // 목록, 오른쪽에 지도와 고른 교회다. 지도를 쓸 수 없는 사람(화면 읽기 프로그램, 오프라인, 지도를 열지 않은 사람)을 위해 위치가 없을 때도
  // 교구별 목록을 카드 아래에 둔다(PM의 기본값)
  const slot = buildMapSlot();
  const missing = missingPointCount(_data.churches);
  if (missing) s.listBox.append(el("p", { className: "church-notice" }, TEXT.missingPoints.replace("{n}", String(missing))));
  if (s.detailBox) {
    s.listBox.append(buildLocateCard(s), buildList(s), buildFoot());
    s.detailBox.append(...(slot ? [slot] : []), el("div", { className: "church-detail-body" }));
    fillDetail(s);
  } else {
    _reveal = null;
    s.listBox.append(...(slot ? [slot] : []), buildLocateCard(s), buildList(s), buildFoot());
  }
  if (slot) mountMap(s, slot);
}

/**
 * The large layout's right column: the church picked, or the hint.
 * @param {FinderScreen} s
 */
function fillDetail(s) {
  // Picked just now, or on the phone's church screen before the window grew; else the same church drawn again
  const picked = _reveal !== null && _reveal === s.churchId;
  _reveal = null;
  const body = s.detailBox?.querySelector(".church-detail-body");
  if (!body) return;
  clearNode(body);
  const church = churchById(s.churchId);
  body.append(church ? buildChurch(church, true) : el("p", { className: "church-detail-hint" }, TEXT.pick));
  const holdPlace = picked ? holdListPlace(s) : () => {};
  for (const row of s.listBox.querySelectorAll(".church-row")) {
    const on = row.getAttribute("data-church") === s.churchId;
    row.classList.toggle("is-current", on);
    if (on) row.setAttribute("aria-current", "true");
    else row.removeAttribute("aria-current");
    // Picked on the map, or opened by its address: the groups the church is in open, so that its row is seen. Drawn again
    // (a setting changed), a group the user folded since stays folded
    if (on) for (let p = row.closest(FOLDED); p; p = p.parentElement?.closest(FOLDED) ?? null) _unfold.get(p)?.(picked);
  }
  holdPlace();
}

/**
 * A group that opens above the part of the list in view pushes it down. A browser without scroll anchoring (Safari before 27)
 * leaves the scroll as it was, so a press on the map would take the list away from the place the user was at.
 * @param {FinderScreen} s
 * @returns {() => void}  called after the groups opened, puts the first line under the title bar back where it was
 */
function holdListPlace(s) {
  if (SCROLL_ANCHORING) return () => {};
  const line = window.appBars.barBottom();
  const first = [...s.listBox.querySelectorAll(".church-fold, .church-row")].find((n) => !n.closest(FOLDED) && n.getBoundingClientRect().bottom > line);
  if (!first) return () => {};
  const top = first.getBoundingClientRect().top;
  return () => {
    const moved = first.getBoundingClientRect().top - top;
    if (moved) window.scrollBy({ top: moved, behavior: "instant" });
  };
}

/**
 * A status line in the list's place: loading, offline, failed, empty. A failure has 「다시 시도」.
 * @param {string} text @param {boolean} retry
 */
function statusBlock(text, retry) {
  const box = el("div", { className: "church-status", role: "status" }, el("p", {}, text));
  if (retry) {
    const btn = el("button", { type: "button", className: "church-retry" }, TEXT.retry);
    btn.addEventListener("click", () => {
      const s = _screen;
      if (!s) return;
      clearNode(s.listBox);
      s.listBox.append(statusBlock(TEXT.loading, false));
      void loadChurches().then(() => { if (isLive(s)) draw(s); });
    });
    box.append(btn);
  }
  return box;
}

// ── 「위치 찾기」 ──

/**
 * Before a position: the card with the note and 「위치 찾기」. After: the 「지금 위치에서 가까운 순」 line above the list, with
 * 「위치 다시 찾기」 at its end (와이어프레임: 지도의 둥근 단추가 같은 일을 한다. 지도가 없는 화면에서도 다시 찾을 수 있게 줄에 둔다).
 * @param {FinderScreen} s
 */
function buildLocateCard(s) {
  if (_here || _mapCenter) {
    const head = el("div", { className: "church-near-head" }, icon(ICON_PATHS.mapPin, "church-near-icon"),
      el("p", { className: "church-locate-title" }, _mapCenter ? TEXT.nearMap : TEXT.nearHere));
    // Ordered from the map's centre without a position yet, the button is 「위치 찾기」 and goes through the consent dialog
    const again = el("button", { type: "button", className: "church-relocate" }, _locating ? TEXT.locating : relocateLabel());
    if (_locating) again.setAttribute("aria-disabled", "true");
    again.addEventListener("click", () => { if (again.getAttribute("aria-disabled") !== "true") requestLocate(s, again); });
    head.append(again);
    const box = el("section", { className: "church-near", "aria-label": _mapCenter ? TEXT.nearMap : TEXT.nearHere }, head);
    if (!_mapCenter && _here && _here.accuracy > ACCURACY_WARN_M) box.append(el("p", { className: "church-locate-note" }, TEXT.inaccurate));
    return box;
  }
  const card = el("section", { className: "church-locate", "aria-label": TEXT.locate });
  const btn = el("button", { type: "button", className: "church-locate-btn" }, el("span", {}, _locating ? TEXT.locating : TEXT.locate));
  if (_locating) btn.setAttribute("aria-disabled", "true");
  btn.addEventListener("click", () => {
    if (btn.getAttribute("aria-disabled") !== "true") requestLocate(s, btn);
  });
  card.append(el("p", { className: "church-locate-intro" }, _mount ? `${TEXT.intro} ${TEXT.introMap}` : TEXT.intro), btn);
  return card;
}

/**
 * 「위치 찾기」: the consent dialog first unless this device agreed to the text it shows now (ADR-111 §2), then the position. The
 * map's own locate button comes here too (`onLocate`). A request already on its way is not started again.
 * @param {FinderScreen} s @param {HTMLElement} trigger  where focus goes back when the dialog closes
 */
function requestLocate(s, trigger) {
  if (_locating || !isLive(s)) return;
  // A device without the location feature: say so at once, without asking to agree to something it cannot do
  if (!navigator.geolocation || consented()) { locate(s, !!_here, trigger); return; }
  openConsent(trigger, () => {
    writeKey(CONSENT_KEY, _mount ? "map" : "list");
    if (isLive(s)) locate(s, false, trigger);
  });
}

/**
 * Ask the browser for the position once (설계 §5.2, §5.5). The card's button reads 「위치를 확인하는 중…」 and does nothing
 * meanwhile. `btn` is the button pressed: the card's, or the map's own (`api.locate`), which this never relabels.
 * @param {FinderScreen} s @param {boolean} fresh  「위치 다시 찾기」: a new position, not one the browser kept
 * @param {HTMLElement} btn
 */
function locate(s, fresh, btn) {
  const turn = ++_turn;
  const picksBefore = _picks;
  const restoresBefore = _restores;
  _locating = true;
  const own = s.root.querySelector(".church-locate-btn, .church-relocate");
  if (own instanceof HTMLElement) setBusy(own, true);
  window.announce(TEXT.locating);
  /** @param {{ code: number }} [err] */
  const fail = (err) => {
    if (turn !== _turn) return;
    _locating = false;
    const live = _screen;
    // Left the finder meanwhile: no dialog over another screen (ADR-074 §3 「창을 띄우지 않는 때」).
    if (!live || !live.root.isConnected) return;
    const pressed = live.root.querySelector(".church-locate-btn, .church-relocate");
    if (pressed instanceof HTMLElement) setBusy(pressed, false);
    // The phone's church screen, opened meanwhile, has neither the button nor the list the notice points to: it is another
    // screen in that sense, and 「위치 찾기」 is ready again when the user goes back.
    const notice = locationFailNotice(err, LOCATION_DENIED_HOW[window.appSettings.detectOS()], fresh && !!_here && !_mapCenter);
    if (!live.large && live.churchId) { window.announce(notice.title); return; }
    const otherDialog = [...document.querySelectorAll("[aria-modal='true']")].some((d) => d instanceof HTMLElement && !d.hidden && d.getClientRects().length > 0);
    if (!otherDialog && window.appBookmark?.openNoticeModal) {
      window.appBookmark.openNoticeModal({
        ...notice,
        // The button pressed (the map's own, or this card's while it is still on the page), else the card's button now
        returnTo: () => (btn.isConnected ? btn : /** @type {HTMLElement | null} */ (_screen?.root.querySelector(".church-locate-btn, .church-relocate") ?? null)),
      });
    } else {
      window.announce(notice.title);
    }
  };
  if (!navigator.geolocation) { fail(); return; }
  navigator.geolocation.getCurrentPosition((pos) => {
    if (turn !== _turn) return;
    _locating = false;
    const live = _screen;
    if (!live || !live.root.isConnected) return;
    _here = { lat: pos.coords.latitude, lng: pos.coords.longitude, accuracy: pos.coords.accuracy };
    _mapCenter = null;
    foldList();
    // The list or the church already drawn is redrawn in place, so an open map keeps its frame
    const card = live.listBox.querySelector(".church-card");
    const church = churchById(live.churchId);
    if (live.listBox.querySelector(".church-list")) {
      redrawList(live);
      // On the large layout a church picked while the position was on its way is the later choice: the map stays on it. So
      // does a map reopened on the user's view meanwhile (back from a church's screen): the position does not pull it away.
      const keep = (_picks !== picksBefore && hasPoint(church)) || _restores !== restoresBefore;
      if (!keep) _userView = null;
      showNearbyOnMap(live, keep);
    } else if (card && church) {
      // The phone's church screen, opened while the position was on its way: only the distance is new. A control in the
      // card may have the focus, so the line is replaced and not the card. The church stays in view on the map.
      const line = card.querySelector(".church-sub[data-line='diocese']");
      const next = buildChurch(church, false).querySelector(".church-sub[data-line='diocese']");
      if (line && next) line.replaceWith(next);
      else if (next) card.prepend(next);
      showNearbyOnMap(live, true);
    } else {
      draw(live);
    }
    // The card's button was replaced: focus the 「가까운 순」 line's button so the keyboard stays near where it was. A button
    // still on the page (the map's own) keeps the focus.
    if (!btn.isConnected) /** @type {HTMLElement | null} */ (live.root.querySelector(".church-relocate"))?.focus({ preventScroll: true });
    const first = _data ? nearestFirst(_data.churches, { lat: _here.lat, lng: _here.lng }).near[0] : undefined;
    const nearest = first ? `가장 가까운 곳은 ${first.church.name}, ${formatDistance(first.km)}` : "";
    // The phone's church screen has no list, so its order is not read out there
    const order = !live.large && church ? "" : TEXT.nearHere;
    window.announce([order, nearest].filter(Boolean).join(". "));
  }, (err) => fail(err), { enableHighAccuracy: false, timeout: POSITION_TIMEOUT_MS, maximumAge: fresh ? 0 : POSITION_MAX_AGE_MS });
}

/** @returns {string} the 「가까운 순」 line's button: 「위치 다시 찾기」 once a position was found, else 「위치 찾기」 */
function relocateLabel() {
  return _here ? TEXT.relocate : TEXT.locate;
}

/** @param {HTMLElement} btn @param {boolean} busy */
function setBusy(btn, busy) {
  const label = btn.classList.contains("church-relocate") ? relocateLabel() : TEXT.locate;
  const span = btn.querySelector("span") ?? btn;
  span.textContent = busy ? TEXT.locating : label;
  if (busy) btn.setAttribute("aria-disabled", "true");
  else btn.removeAttribute("aria-disabled");
}

// ── The consent dialog (ADR-111 §2, ADR-095) ──

/** @type {{ panel: HTMLElement, body: HTMLElement, overlay: import("../types.js").OverlayController } | null} */
let _consent = null;
/** @type {(() => void) | null} */
let _onAgree = null;

/**
 * The consent dialog, built at its first open. A confirm dialog of ADR-095: 「동의하고 찾기」 filled, 「취소」 text only, focus on the
 * title. A press behind it does not close it; 「취소」 and Escape close it and nothing changes. Its text is the map's when the
 * map is there.
 * @param {HTMLElement} trigger @param {() => void} onAgree
 */
function openConsent(trigger, onAgree) {
  if (!_consent) {
    const scrim = el("div", { id: "church-consent-scrim", "aria-hidden": "true" });
    scrim.hidden = true;
    const title = el("h2", { id: "church-consent-title", tabindex: "-1" }, TEXT.consentTitle);
    const body = el("p", { id: "church-consent-body" });
    const ok = el("button", { type: "button", className: "confirm-btn confirm-btn--fill", "data-confirm-rank": "1" }, TEXT.consentOk);
    const cancel = el("button", { type: "button", className: "confirm-btn confirm-btn--text", "data-confirm-rank": "3" }, TEXT.cancel);
    const panel = el("div", { id: "church-consent-modal", role: "dialog", "aria-modal": "true", "aria-labelledby": "church-consent-title", "aria-describedby": "church-consent-body" },
      title, body, el("div", { className: "confirm-actions" }, ok, cancel));
    panel.hidden = true;
    document.body.append(scrim, panel);
    const overlay = window.appOverlay.createOverlay({ panel, scrim, closeOnEsc: true, initialFocus: title, onClose: () => { _onAgree = null; } });
    ok.addEventListener("click", () => {
      const agree = _onAgree;
      overlay.close();
      agree?.();
    });
    cancel.addEventListener("click", () => overlay.close());
    _consent = { panel, body, overlay };
  }
  _consent.body.textContent = _mount ? TEXT.consentBodyMap : TEXT.consentBody;
  _onAgree = onAgree;
  _consent.overlay.open(trigger);
}

// ── The map's slot ──

// How many of the nearest churches the map marks after a position (`showNearby`)
const MAP_NEAREST = 10;

/**
 * The map's slot (설계 §9.4). Null until the map module is handed in (`setChurchMap`).
 * @returns {HTMLElement | null}
 */
function buildMapSlot() {
  if (!_mount || !_data) return null;
  return el("section", { className: "church-map-slot", "aria-label": "지도" });
}

/**
 * Mount the map in its slot (지도 PR #1248 `mountChurchMap`). The gate, the round 「위치 찾기」 button and 「이 지도에서 다시 찾기」 are the
 * map module's; their presses come back here.
 * @param {FinderScreen} s @param {HTMLElement} slot
 */
function mountMap(s, slot) {
  const data = _data;
  if (!_mount || !data || !isLive(s)) return;
  // The phone's church screen has a map of its own that only shows the church: finding a position and ordering the list
  // from the map's centre belong to the finder.
  const finder = s.large || !s.churchId;
  // Reopened on the view the user left (no church shown on this map; one without coordinates leaves the map where it was):
  // the list's order stays as it was
  const { view, searchHere, restored } = mapOpenView(_userView, _mapCenter, finder && !hasPoint(churchById(s.churchId)));
  if (restored) ++_restores;
  s.map = _mount(slot, {
    churches: data.churches,
    selected: s.churchId,
    opened: readKey(MAP_OPEN_KEY) === "1",
    hasList: finder,
    // Coming back from a church: the new map opens on the view the user left, not on the whole country
    view,
    searchHere,
    onOpenMap: () => writeKey(MAP_OPEN_KEY, "1"),
    onLocate: finder ? () => {
      if (!isLive(s)) return;
      const active = document.activeElement;
      requestLocate(s, active instanceof HTMLElement && slot.contains(active) ? active : slot);
    } : undefined,
    onPick: (id) => { if (isLive(s)) openChurch(s, id); },
    onSearchHere: finder ? ({ center, zoom }) => {
      if (!isLive(s)) return;
      _mapCenter = { point: { lat: center.lat, lng: center.lng }, zoom };
      _userView = { point: _mapCenter.point, zoom, searchHere: false };
      foldList();
      redrawList(s);
    } : undefined,
    // The finder's map remembers where the user left it; the phone's church screen has a map of its own
    onMove: finder ? ({ center, zoom }) => {
      if (!isLive(s)) return;
      _userView = { point: { lat: center.lat, lng: center.lng }, zoom, searchHere: true };
    } : undefined,
  });
  // The position is marked too, but a church already picked, the view the list is ordered from, or the view the user left, stays
  if (_here) showNearbyOnMap(s, hasPoint(churchById(s.churchId)) || !!_mapCenter || restored);
}

/**
 * After a position: the map marks it and moves to it.
 * @param {FinderScreen} s @param {boolean} [keepView]  only mark it: the map stays on the church it shows
 */
function showNearbyOnMap(s, keepView = false) {
  if (!s.map || !_here || !_data) return;
  const position = { lat: _here.lat, lng: _here.lng };
  s.map.showNearby({ position, keepView, nearestIds: nearestFirst(_data.churches, position).near.slice(0, MAP_NEAREST).map((n) => n.church.id) });
}

/** Redraw the locate card and the list in place, keeping the map's slot (and its frame) as it is. @param {FinderScreen} s */
function redrawList(s) {
  s.listBox.querySelector(".church-locate, .church-near")?.replaceWith(buildLocateCard(s));
  s.listBox.querySelector(".church-list")?.replaceWith(buildList(s));
  s.listBox.querySelector(".church-foot")?.replaceWith(buildFoot());
  if (s.detailBox) fillDetail(s);
}

// ── The list ──

/** @param {FinderScreen} s */
function buildList(s) {
  const data = /** @type {NonNullable<typeof _data>} */ (_data);
  const parish = window.appStorage.loadParish();
  const list = el("div", { className: "church-list" });
  const from = referencePoint();
  if (from) {
    const { near, unknown, noAddress } = nearestFirst(data.churches, from);
    list.append(...nearRows(s, near, parish));
    // Folded: the churches with no distance would otherwise come only after every 「더보기」
    for (const [name, churches] of /** @type {Array<[string, Church[]]>} */ ([[NO_DISTANCE_GROUP, unknown], [NO_ADDRESS_GROUP, noAddress]])) {
      if (churches.length) list.append(foldSection({ key: name, name, count: churches.length, level: 2, open: false }, (id) => [rows(s, churches, parish, id)]));
    }
  } else {
    for (const d of groupByDiocese(data.churches)) list.append(dioceseSection(s, d, parish));
  }
  return list;
}

/**
 * A diocese: open at first, with its churches outside any deanery and then its deaneries, each folded (사용자 지시 2027-01-01). So
 * the first look is the list of the deaneries, not of every church.
 * @param {FinderScreen} s @param {ReturnType<typeof groupByDiocese>[number]} d @param {string} parish
 */
function dioceseSection(s, d, parish) {
  return foldSection({ key: d.name, name: d.name, count: d.count, level: 2, open: true }, (id) => [
    el("div", { className: "church-group-card" },
      ...(d.churches.length ? [rows(s, d.churches, parish, id)] : []),
      ...d.deaneries.map((q) => foldSection({ key: `${d.name} ${q.name}`, name: q.name, count: q.churches.length, level: 3, open: false },
        (deaneryId) => [rows(s, q.churches, parish, deaneryId)]))),
  ]);
}

/**
 * The nearest churches, a page at a time, and 「더보기」 while there are more (사용자 결정 2026-12-27: 휴대폰은 5곳씩, 태블릿과 PC는 10곳씩).
 * @param {FinderScreen} s @param {Array<{ church: Church, km: number }>} near @param {string} parish
 * @returns {HTMLElement[]}
 */
function nearRows(s, near, parish) {
  const ul = el("ul", { className: "church-rows", "aria-label": _mapCenter ? TEXT.nearMap : TEXT.nearHere });
  /** Bring the rows up to the pages opened. */
  const fill = () => {
    const from = ul.childElementCount;
    for (const { church, km } of near.slice(from, shownCount(_pages, s.large, near.length))) ul.append(row(s, church, parish, formatDistance(km)));
  };
  fill();
  if (ul.childElementCount >= near.length) return [ul];
  const more = el("button", { type: "button", className: "church-more" }, TEXT.more);
  const label = () => more.setAttribute("aria-label", `교회 ${shownCount(_pages + 1, s.large, near.length) - ul.childElementCount}곳 ${TEXT.more}`);
  label();
  more.addEventListener("click", (e) => {
    const from = ul.childElementCount;
    ++_pages;
    fill();
    const added = ul.childElementCount;
    window.announce(`${added - from}곳을 더했습니다. ${near.length}곳 가운데 ${added}곳입니다.`);
    // From the keyboard (or a screen reader) the new rows come before the button: go on from the first of them
    const first = ul.children[from]?.querySelector("a");
    if (e.detail === 0 || added >= near.length) first?.focus({ preventScroll: e.detail !== 0 });
    if (added >= near.length) more.remove();
    else label();
  });
  return [ul, more];
}

/** A folded group's panel. The value lets the browser's find-in-page look inside (`foldSection`). */
const FOLDED = ".church-fold-panel[hidden]";
/** Opens the group of a panel (`fillDetail`); one the user folded, only when `picked`. @type {WeakMap<Element, (picked: boolean) => void>} */
const _unfold = new WeakMap();
// Group ids are numbered: a name has spaces (「주소가 없는 교회」), and `aria-labelledby` reads spaces as a list of ids.
let _groupSeq = 0;

/**
 * A group under a heading that folds and unfolds it: a caret, the name and the count. What the user opened or folded is kept while the
 * finder's screens are up (`_folds`) and for going back to them (`keepFolds`). A folded panel is `hidden="until-found"`: the browser's find-in-page looks inside and opens
 * the group it finds something in. A browser without it (Safari before 26.2) takes the attribute as plain `hidden`.
 * @param {{ key: string, name: string, count: number, level: 2 | 3, open: boolean }} group  `open`: before the user touches it
 * @param {(id: string) => HTMLElement[]} content  given the id of the group's name
 */
function foldSection({ key, name, count, level, open }, content) {
  const id = `church-group-${++_groupSeq}`;
  const panel = el("div", { className: "church-fold-panel", id: `${id}-panel` }, ...content(id));
  // The name without the count names the rows: a diocese's count is of all its churches, not of the rows right under it
  const btn = el("button", { type: "button", className: "church-fold", "aria-controls": panel.id },
    icon(ICON_PATHS.caretRight, "church-fold-caret"), el("span", { className: "church-fold-name", id }, name), " ", el("span", { className: "church-fold-count" }, `${count}곳`));
  const show = (/** @type {boolean} */ on) => {
    btn.setAttribute("aria-expanded", String(on));
    if (on) panel.removeAttribute("hidden");
    else panel.setAttribute("hidden", "until-found");
  };
  const set = (/** @type {boolean} */ on) => {
    _folds.set(key, on);
    show(on);
    keepFolds();
  };
  show(_folds.get(key) ?? open);
  btn.addEventListener("click", () => set(panel.hasAttribute("hidden")));
  panel.addEventListener("beforematch", () => set(true));
  _unfold.set(panel, (picked) => { if (picked || _folds.get(key) !== false) set(true); });
  return el("section", { className: `church-group church-group--h${level}` }, el(`h${level}`, { className: "church-fold-title" }, btn), panel);
}

/** The rows of a group, named by the element `labelId`. @param {FinderScreen} s @param {Church[]} churches @param {string} parish @param {string} labelId */
function rows(s, churches, parish, labelId) {
  return el("ul", { className: "church-rows", "aria-labelledby": labelId }, ...churches.map((c) => row(s, c, parish, "")));
}

/**
 * A row: name (with 「소속교회」), address, and the distance and a chevron at the right end (와이어프레임). A link to the church's
 * screen; on the large layout it opens the church in the right column without leaving the screen.
 * @param {FinderScreen} s @param {Church} c @param {string} parish @param {string} distance
 */
function row(s, c, parish, distance) {
  const name = el("span", { className: "church-row-name" }, c.name);
  if (parish && c.id === parish) name.append(" ", el("span", { className: "church-badge" }, TEXT.parish));
  const text = el("span", { className: "church-row-text" }, name, el("span", { className: "church-row-addr" }, c.address || dioceseLine(c)));
  const a = el("a", { className: "church-row", href: `/churches/${encodeURIComponent(c.id)}`, "data-church": c.id }, text);
  if (distance) a.append(el("span", { className: "church-row-dist" }, distance));
  a.append(icon(ICON_PATHS.caretRight, "church-row-chevron"));
  if (s.churchId === c.id) {
    a.classList.add("is-current");
    a.setAttribute("aria-current", "true");
  }
  a.addEventListener("click", (e) => {
    if (e.defaultPrevented || isModifiedClick(e)) return;
    e.preventDefault();
    openChurch(s, c.id);
  });
  return el("li", {}, a);
}

/**
 * Open a church: on the phone its screen (a history entry the ‹ button goes back by); on the large layout the right column,
 * the address following without a new entry. A dot pressed on the phone's church screen changes that screen the same way, so
 * its ‹ button still goes back to the finder in one step.
 * @param {FinderScreen} s @param {string} id
 */
function openChurch(s, id) {
  const path = `/churches/${encodeURIComponent(id)}`;
  ++_picks;
  _reveal = id;
  // The finder left stays on screen while the next one loads, and the address is that one's by then: a row pressed there opens
  // the church as a screen of its own. Following the address would put the church's address on the next screen.
  if (!isLive(s) || (!s.large && !s.churchId)) { enterScreen(path, false); return; }
  if (location.pathname !== path) history.replaceState(history.state, "", path);
  s.churchId = id;
  const church = churchById(id);
  if (s.large) {
    fillDetail(s);
    // The column scrolls by itself in a short window: bring its map, which moves to this church, back into view
    if (s.detailBox) s.detailBox.scrollTop = 0;
  } else if (church) {
    showChurchTitle(church.name);
    s.listBox.querySelector(".church-card")?.replaceWith(buildChurch(church, false));
  }
  s.map?.select(id);
  if (church) window.announce(church.name);
}

/**
 * The lines under the list: straight distance (when shown), the date the directory was checked, and the coordinates' credit
 * from the data (`_meta.coordinates`). An OpenStreetMap credit links to its copyright page (ODbL).
 */
function buildFoot() {
  const data = /** @type {NonNullable<typeof _data>} */ (_data);
  const foot = el("div", { className: "church-foot" });
  if (referencePoint()) foot.append(el("p", {}, TEXT.straight));
  if (data.updated) foot.append(el("p", {}, `주소록 확인 ${data.updated.replaceAll("-", ".")}`));
  if (data.coordinates) {
    const credit = el("p", {}, "좌표 ");
    if (/openstreetmap/i.test(data.coordinates)) {
      credit.append(el("a", { href: "https://www.openstreetmap.org/copyright", target: "_blank", rel: "noopener noreferrer" }, data.coordinates));
    } else {
      credit.append(data.coordinates);
    }
    foot.append(credit);
  }
  return foot;
}

// ── The church ──

/**
 * The church (와이어프레임 「교회를 눌렀을 때」): the diocese and deanery line with the distance, the address, telephone and
 * homepage rows, and 「네이버 지도」 and 「카카오맵」. The large layout's card carries the name; the phone shows it in the title bar.
 * @param {Church} c @param {boolean} withName
 */
function buildChurch(c, withName) {
  const box = el("article", { className: `church-card${withName ? "" : " church-card--screen"}`, "aria-label": c.name });
  if (withName) box.append(el("h2", { className: "church-name" }, c.name));
  const line = dioceseLine(c);
  // Always from the user's position: the list may be ordered from the map's centre, and only the list says so
  const from = _here;
  const dist = from && c.lat !== undefined && c.lng !== undefined ? formatDistance(distanceKm(from, { lat: c.lat, lng: c.lng })) : "";
  const sub = [line, dist].filter(Boolean).join(" · ");
  if (sub) box.append(el("p", { className: "church-sub", "data-line": "diocese" }, sub));
  const rows = el("ul", { className: "church-facts" });
  /** @param {string} d @param {string} label @param {HTMLElement} value */
  const fact = (d, label, value) => el("li", { className: "church-fact" }, icon(d, "church-fact-icon"), el("span", { className: "church-fact-label" }, label), value);
  if (c.address) {
    const status = el("span", { className: "church-copy-status" });
    const copy = el("button", { type: "button", className: "church-fact-value church-fact-btn", "aria-label": `${TEXT.address} ${c.address}, 눌러서 복사` },
      el("span", {}, c.address), status);
    /** @type {ReturnType<typeof setTimeout> | undefined} */
    let clear;
    copy.addEventListener("click", () => {
      // Shown under the address for a few seconds and read out each time (the same text twice in a status is not read again)
      const done = (/** @type {string} */ msg) => {
        status.textContent = msg;
        window.announce(msg);
        clearTimeout(clear);
        clear = setTimeout(() => { status.textContent = ""; }, 3000);
      };
      if (!navigator.clipboard?.writeText) { done(TEXT.copyFailed); return; }
      navigator.clipboard.writeText(c.address).then(() => done(TEXT.copied), () => done(TEXT.copyFailed));
    });
    rows.append(fact(ICON_PATHS.mapPin, TEXT.address, copy));
  }
  if (c.tel && telHref(c.tel)) {
    rows.append(fact(ICON_PATHS.phone, TEXT.tel, el("a", { className: "church-fact-value church-fact-link", href: telHref(c.tel), "aria-label": `${TEXT.tel} ${c.tel}` }, c.tel)));
  }
  if (c.web) {
    const web = el("button", { type: "button", className: "church-fact-value church-fact-link", "aria-label": `${TEXT.web} ${c.web}, 새 창`, "data-href": c.web },
      c.web.replace(/^https?:\/\//i, "").replace(/\/$/, ""));
    web.addEventListener("click", () => openOutside(c.web));
    rows.append(fact(ICON_PATHS.globe, TEXT.web, web));
  }
  if (rows.childNodes.length) box.append(rows);
  if (_mount && c.address && !hasPoint(c)) box.append(el("p", { className: "church-sub" }, TEXT.missingPoint));
  // 「네이버 지도」와 「카카오맵」(사용자 의견 2026-12-26). 한 번 눌러 바로 연다. 위에 제목을 두지 않는다(사용자 결정 2026-12-26: 제목 없이).
  // 단추마다의 이름(「네이버 지도에서 열기, 새 창」)이 뜻을 온전히 말하므로 묶음의 역할과 이름도 두지 않는다
  /** @type {Array<["naver" | "kakao", string]>} */
  const sites = [["naver", TEXT.naverMap], ["kakao", TEXT.kakaoMap]];
  const buttons = sites.flatMap(([site, label]) => {
    const href = mapSearchHref(c, site);
    if (!href) return [];
    const btn = el("button", { type: "button", className: "church-action", "data-site": site, "data-href": href, "aria-label": `${label}에서 열기, 새 창` }, label);
    btn.addEventListener("click", () => openOutside(href));
    return [btn];
  });
  if (buttons.length) box.append(el("div", { className: "church-open" }, ...buttons));
  return box;
}

/**
 * Open a page of another site in a new window, without telling it where it came from. The controls that do this (the
 * homepage, 「네이버 지도」, 「카카오맵」) are buttons, not links: Google Analytics' enhanced measurement records a click on a link
 * to another site with the link's address (outbound clicks), and these addresses name the church (ADR-111 §9).
 * @param {string} url
 */
function openOutside(url) {
  window.open(url, "_blank", "noopener,noreferrer");
}

// ── The ‹ button ──

/**
 * The title bar's ‹ (설계 §9.2): the finder goes back to the home, a church to the finder. A screen entered by a press in the
 * app (`enterScreen`, the hero's button and the rows) goes back one history entry; one opened by its address puts its parent in
 * its place. The large layout shows the finder beside the church, so its ‹ goes to the home from either address.
 * @param {string | null} churchId
 */
function makeFinderBack(churchId) {
  const toFinder = !!churchId && !isLargeLayout();
  const name = toFinder ? "목록" : "홈";
  const back = el("a", { className: "title-back-btn settings-back-btn", href: toFinder ? "/churches" : "/", "aria-label": name },
    headerIcon(HEADER_ICON_PATHS.back));
  back.addEventListener("click", (e) => {
    if (e.defaultPrevented || isModifiedClick(e)) return;
    e.preventDefault();
    const mark = backMark();
    const parent = toFinder ? "/churches" : "/";
    // An entry entered from its parent goes back to it; on the large layout a church entered from the finder is the finder's
    // own entry (the address followed the row without a new one), so going back reaches what was before the finder.
    if (mark && (mark.from === parent || (!toFinder && !mark.from.startsWith("/churches")))) { history.back(); return; }
    history.replaceState(null, "", parent);
    void window.route();
  });
  return back;
}

export {
  renderChurches, forgetChurchPosition, setChurchMap, FINDER_TITLE,
  parseChurches, distanceKm, formatDistance, nearestFirst, groupByDiocese, dioceseLine, mapSearchQuery, mapSearchHref, telHref, locationFailNotice,
};
