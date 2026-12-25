// @ts-check
"use strict";

// 가까운 성당 찾기(이슈 #960, ADR-111, 설계 docs/design/church-finder.md). 홈 탭의 두 주소다(ADR-111 §8):
//   /churches          찾기 화면. 「내 위치 찾기」 카드와 그 아래의 목록(위치를 받기 전에는 시도별, 받은 뒤에는 가까운 차례)
//   /churches/<식별자>  성당 화면. 큰 화면에서는 찾기 화면의 오른쪽 칸에 그 교회를 연 모습이다
// 위치는 「내 위치 찾기」를 누르고 앱의 동의 모달에서 동의했을 때만 한 번 받아(ADR-111 §1, §2), 이 모듈의 메모리에만 둔다. 저장소, 주소,
// 동기화에 적지 않고 성당 찾기의 화면을 떠나면 버린다(routing.js가 다른 화면을 그릴 때 `forgetChurchPosition`을 부른다). 동의도 저장하지 않고
// 앱을 새로 연 뒤 처음 누를 때 한 번 묻는다. 거리는 기기에서 계산한다(하버사인). 교회의 자료는 `lectionary/churches.json`이고(설계 §8.2),
// 화면을 처음 열 때 받는다. 홈을 그릴 때는 받지 않는다.
// 앱 안의 지도(설계 §4, §9.4)는 다른 모듈의 몫이다. 이 모듈은 지도의 자리와 「지도 보기」 단추를 두고, 지도 모듈이 `setChurchMap`으로 자신을
// 알리기 전까지 그 자리를 숨긴다(주고받는 값은 설계 §4.5 「앱과 지도 문서가 주고받는 것」).
// Cross-module dependencies: window.appHelpers (el, clearNode, _$, icon, ICON_PATHS, isLargeLayout, LARGE_LAYOUT_QUERY, isModifiedClick),
// window.appOverlay (createOverlay), window.appStorage (loadParish), window.appSettings (detectOS), window.appBookmark (openNoticeModal),
// window.setTitle, window.hideAudioBar, window.announce, window.route.

/** @typedef {import("../types.js").Church} Church */
/** @typedef {import("../types.js").ChurchPoint} ChurchPoint */
/** @typedef {import("../types.js").ChurchMap} ChurchMap */

import { loadDataJson } from "./data-fetch.js";
import { enterScreen, backMark } from "./profile-menu.js";
import { LOCATION_DENIED_HOW } from "./sunset.js";

const { el, clearNode, _$, icon, ICON_PATHS, isLargeLayout, LARGE_LAYOUT_QUERY, isModifiedClick, headerIcon, HEADER_ICON_PATHS } = window.appHelpers;

// ── BEGIN CHURCHES_MODEL ──
// Pure: tests/unit/churches.test.js slices this block.

/** 화면의 제목이자 방문 기록의 제목(ADR-111 §9). 성당 화면도 이 제목이다: 교회의 이름을 문서 제목과 방문 기록에 싣지 않는다. */
const FINDER_TITLE = "가까운 성당 찾기";

// 시도의 차례(행정구역의 표준 차례, 설계 §9.3)와 자료가 적을 수 있는 다른 이름. 화면에는 첫 이름(줄인 이름)을 적는다.
/** @type {ReadonlyArray<ReadonlyArray<string>>} */
const REGIONS = [
  ["서울", "서울특별시"], ["부산", "부산광역시"], ["대구", "대구광역시"], ["인천", "인천광역시"], ["광주", "광주광역시"],
  ["대전", "대전광역시"], ["울산", "울산광역시"], ["세종", "세종특별자치시"], ["경기", "경기도"], ["강원", "강원특별자치도", "강원도"],
  ["충북", "충청북도"], ["충남", "충청남도"], ["전북", "전북특별자치도", "전라북도"], ["전남", "전라남도"], ["경북", "경상북도"],
  ["경남", "경상남도"], ["제주", "제주특별자치도"],
];

/** 주소가 없는 교회의 묶음 이름(설계 §9.8의 넷째). 시도별 목록과 가까운 차례의 끝에 둔다. */
const NO_ADDRESS_GROUP = "주소가 없는 교회";
/** 주소는 있는데 좌표가 아직 없는 교회의 묶음 이름. 가까운 차례의 끝, 「주소가 없는 교회」 앞에 둔다(시도별 목록에서는 제 시도에 있다). */
const NO_DISTANCE_GROUP = "거리를 알 수 없는 교회";

// 위치(설계 §5.2): 높은 정밀도를 청하지 않고 15초를 기다린다. 처음 찾을 때는 브라우저가 1분 안에 받아 둔 위치를 그대로 쓰고,
// 「위치 다시 찾기」는 새로 받는다.
const POSITION_TIMEOUT_MS = 15000;
const POSITION_MAX_AGE_MS = 60000;
// 브라우저가 알려 준 오차가 이보다 크면 목록 위에 안내를 둔다(설계 §5.2)
const ACCURACY_WARN_M = 1000;
// 지구의 평균 반지름(km, IUGG). 직선 거리(대원 거리)의 계산에 쓴다
const EARTH_RADIUS_KM = 6371.0088;

const TEXT = /** @type {const} */ ({
  locate: "내 위치 찾기",
  locating: "위치를 확인하는 중…",
  relocate: "위치 다시 찾기",
  intro: "내 위치에서 가까운 성당을 거리순으로 보여 드립니다.",
  nearHere: "내 위치에서 가까운 차례",
  nearMap: "지도의 가운데에서 가까운 차례",
  inaccurate: "위치가 정확하지 않을 수 있습니다.",
  straight: "거리는 직선 거리입니다.",
  parish: "소속교회",
  loading: "성당 목록을 불러오는 중입니다.",
  offline: "인터넷에 연결하면 가까운 성당을 찾을 수 있습니다.",
  failed: "성당 목록을 불러오지 못했습니다.",
  empty: "준비된 성당 목록이 없습니다.",
  retry: "다시 시도",
  pick: "목록에서 교회를 누르면 여기에 보입니다.",
  call: "전화 걸기",
  naver: "네이버 지도에서 보기",
  copied: "주소를 복사했습니다.",
  copyFailed: "주소를 복사하지 못했습니다.",
  mapShow: "지도 보기",
  mapNote: "지도는 네이버가 제공합니다. 지도를 열면 기기의 접속 정보와 보고 있는 지역이 네이버로 전달됩니다.",
  consentTitle: "위치를 사용할까요?",
  // 설계 §5.6의 첫째 안(PM의 기본값, 사용자 확인 대기)
  consentBody: "지금 위치를 한 번 확인해 가까운 성당을 찾는 데만 씁니다. 위치는 이 기기 안에서만 쓰고 저장하지 않으며, 운영자나 다른 회사로 보내지 않습니다.",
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
 * 자료의 시도 이름을 목록에 적는 이름으로 바꾼다. 정해 둔 열일곱 이름이 아니면 빈 글이다(시도별 목록의 끝, 「그 밖의 곳」으로 간다).
 * @param {string} region @returns {string}
 */
function regionOf(region) {
  for (const names of REGIONS) if (names.includes(region)) return names[0];
  return "";
}

/**
 * `lectionary/churches.json`(설계 §8.2)을 화면이 쓰는 교회 목록으로 바꾼다. 식별자나 이름이 없는 줄은 뺀다. 홈페이지는 `http(s)://`로 시작할
 * 때만 싣는다(링크로 여는 값이라 다른 형식의 주소를 막는다). 좌표는 위도와 경도가 둘 다 범위 안의 수일 때만이다. 주소가 없는 교회는 홈페이지나
 * 전화가 있을 때만 싣는다(ADR-111 §6). 같은 식별자가 다시 나오면 앞의 줄을 쓴다.
 * @param {unknown} json
 * @returns {{ churches: Church[], updated: string, coordinates: string }}
 */
function parseChurches(json) {
  const root = /** @type {any} */ (json);
  const rows = root && Array.isArray(root.churches) ? root.churches : [];
  /** @type {Church[]} */
  const churches = [];
  const seen = new Set();
  for (const r of rows) {
    if (!r || typeof r !== "object") continue;
    const id = textOf(r.church_id);
    const name = textOf(r.name);
    if (!id || !name || seen.has(id)) continue;
    const address = textOf(r.address);
    const tel = textOf(r.tel);
    const webRaw = textOf(r.web);
    const web = /^https?:\/\/[^\s/]+/i.test(webRaw) ? webRaw : "";
    if (!address && !tel && !web) continue;
    seen.add(id);
    /** @type {Church} */
    const c = { id, name, diocese: textOf(r.diocese), deanery: textOf(r.deanery), region: address ? regionOf(textOf(r.region)) : "", address, tel, web };
    if (address && isFiniteNumber(r.lat) && isFiniteNumber(r.lng) && Math.abs(r.lat) <= 90 && Math.abs(r.lng) <= 180) {
      c.lat = r.lat;
      c.lng = r.lng;
    }
    churches.push(c);
  }
  const meta = root && root._meta && typeof root._meta === "object" ? root._meta : {};
  return { churches, updated: textOf(meta.updated), coordinates: textOf(meta.coordinates) };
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

/**
 * 위치를 쓰지 않는 사람의 목록(설계 §9.3): 시도의 표준 차례로 묶고, 그 안은 이름순이다. 시도를 알 수 없는 교회는 「그 밖의 곳」, 주소가 없는
 * 교회는 맨 끝의 「주소가 없는 교회」다. 빈 묶음은 없다.
 * @param {ReadonlyArray<Church>} churches
 * @returns {Array<{ name: string, churches: Church[] }>}
 */
function groupByRegion(churches) {
  /** @type {Map<string, Church[]>} */
  const groups = new Map();
  const add = (/** @type {string} */ key, /** @type {Church} */ c) => {
    const list = groups.get(key);
    if (list) list.push(c);
    else groups.set(key, [c]);
  };
  for (const c of churches) add(!c.address ? NO_ADDRESS_GROUP : c.region || "그 밖의 곳", c);
  const order = [...REGIONS.map((names) => names[0]), "그 밖의 곳", NO_ADDRESS_GROUP];
  return order.filter((name) => groups.has(name)).map((name) => ({ name, churches: /** @type {Church[]} */ (groups.get(name)).sort(byName) }));
}

/**
 * 교구와 교무구의 줄(「서울교구 강남교무구」, 사용자 결정 2026-12-18). 자료가 「교구」와 「교무구」를 붙여 적었어도 두 번 붙이지 않는다.
 * @param {Church} c @returns {string}
 */
function dioceseLine(c) {
  const diocese = c.diocese ? (c.diocese.endsWith("교구") ? c.diocese : `${c.diocese}교구`) : "";
  const deanery = c.deanery ? (c.deanery.endsWith("교무구") ? c.deanery : `${c.deanery}교무구`) : "";
  return [diocese, deanery].filter(Boolean).join(" ");
}

/**
 * 「네이버 지도에서 보기」의 주소(설계 §9.6): 네이버 지도의 웹 주소에 교회의 주소를 검색어로 넣는다. 내 위치는 싣지 않는다(ADR-111 §5).
 * 주소가 없으면 빈 글이다.
 * @param {Church} c @returns {string}
 */
function naverMapHref(c) {
  return c.address ? `https://map.naver.com/p/search/${encodeURIComponent(c.address)}` : "";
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
      _data = parseChurches(json);
    }, (e) => {
      console.error(e);
      _loadError = navigator.onLine === false ? "offline" : "failed";
    }).finally(() => { _loading = null; });
  }
  return _loading;
}

// ── Position and consent (memory only, ADR-111 §1, §2) ──

// Agreed in the consent dialog in this run of the app. Not stored: a new run asks again.
let _consented = false;
/** The position last found on the finder's screens, dropped when they are left. @type {(ChurchPoint & { accuracy: number }) | null} */
let _here = null;
/** The point the list is ordered from when the map moved it ("map"), else the position ("here"). @type {{ kind: "map", point: ChurchPoint } | null} */
let _mapCenter = null;
// Each request takes a turn; a position that arrives after a later request, or after the screens were left, is dropped.
let _turn = 0;
let _locating = false;

/** Drop the position and anything ordered from it (routing.js calls this when it draws a screen that is not the finder's). */
function forgetChurchPosition() {
  _screen?.teardown();
  if (!_here && !_mapCenter && !_locating) return;
  _here = null;
  _mapCenter = null;
  _locating = false;
  ++_turn;
}

// ── The map's slot (설계 §4.5, §9.4) ──

/** The map module, once it has registered itself. Until then the slot and 「지도 보기」 stay hidden. @type {ChurchMap | null} */
let _map = null;

/**
 * The map module registers here (the map session's module, 설계 §4.5). From the next draw the finder shows 「지도 보기」 and its
 * note in the map's slot; pressing it calls `map.open(slot, api)` with the slot and the finder's side of the exchange. After
 * that the finder calls `map.update()` whenever what `api` reports changes (the position, the point the list is ordered
 * from, the church picked), and keeps the slot in place while it redraws the list.
 * @param {ChurchMap | null} map
 */
function setChurchMap(map) {
  _map = map;
}

/** Tell the open map that the position, the reference point or the church picked changed. */
function notifyMap() {
  if (_map && _screen?.root.querySelector(".church-map.is-open")) _map.update?.();
}

// ── The screen ──

/**
 * @typedef {Object} FinderScreen
 * @property {HTMLElement} root
 * @property {HTMLElement} listBox    the list column (the whole screen on the phone's list)
 * @property {HTMLElement | null} detailBox  the large layout's right column
 * @property {string | null} churchId  the church shown (phone: the church screen; large: the right column)
 * @property {boolean} large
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
 * the list on the left and the church, or the hint, on the right.
 * @param {string | null} churchId
 */
function renderChurches(churchId) {
  if (_screen) _screen.teardown();
  _screen = null;
  const $app = _$("app");
  window.setTitle(FINDER_TITLE);
  _$("page-title").appendChild(makeFinderBack(churchId));
  window.hideAudioBar();
  clearNode($app);
  const large = isLargeLayout();
  const listBox = el("div", { className: "church-list-col" });
  const detailBox = large ? el("div", { className: "church-detail-col" }) : null;
  const root = el("div", { className: `church-view${large ? " church-view--split" : ""}`, role: "region", "aria-label": FINDER_TITLE, tabindex: "-1" });
  if (!large && churchId) root.append(listBox);
  else root.append(listBox, ...(detailBox ? [detailBox] : []));
  $app.appendChild(root);
  const mq = window.matchMedia?.(LARGE_LAYOUT_QUERY);
  /** @type {FinderScreen} */
  const s = { root, listBox, detailBox, churchId, large, teardown: () => {} };
  // The layout crossing the large layout's bound redraws the screen in the other arrangement (same address).
  const onLayout = () => {
    if (!isLive(s)) { s.teardown(); return; }
    if (isLargeLayout() !== s.large) renderChurches(s.churchId);
  };
  mq?.addEventListener?.("change", onLayout);
  s.teardown = () => { mq?.removeEventListener?.("change", onLayout); if (_screen === s) _screen = null; };
  _screen = s;
  if (_data) { draw(s); return; }
  listBox.append(statusBlock(TEXT.loading, false));
  void loadChurches().then(() => { if (isLive(s)) draw(s); });
}

/** Draw the screen's content once the data is in (or failed). @param {FinderScreen} s */
function draw(s) {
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
    s.listBox.append(buildChurch(church));
    return;
  }
  if (_data.churches.length === 0) {
    s.listBox.append(statusBlock(TEXT.empty, false));
  } else {
    // The map's slot: above the list on the phone, at the top of the right column on the large layout (설계 §9.5)
    s.listBox.append(buildLocateCard(s), ...(s.detailBox ? [] : buildMapSlot(s)), buildList(s), buildFoot());
    if (s.detailBox) s.detailBox.append(...buildMapSlot(s), el("div", { className: "church-detail-body" }));
  }
  if (s.detailBox) fillDetail(s);
}

/** The large layout's right column: the church picked, or the hint. @param {FinderScreen} s */
function fillDetail(s) {
  const body = s.detailBox?.querySelector(".church-detail-body");
  if (!body) return;
  clearNode(body);
  const church = churchById(s.churchId);
  body.append(church ? buildChurch(church) : el("p", { className: "church-detail-hint" }, TEXT.pick));
  for (const row of s.listBox.querySelectorAll(".church-row")) {
    const on = row.getAttribute("data-church") === s.churchId;
    row.classList.toggle("is-current", on);
    if (on) row.setAttribute("aria-current", "true");
    else row.removeAttribute("aria-current");
  }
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

// ── 「내 위치 찾기」 ──

/** The card at the top: the button before a position, the 「가까운 차례」 line with 「위치 다시 찾기」 after. @param {FinderScreen} s */
function buildLocateCard(s) {
  const card = el("section", { className: "church-locate", "aria-label": TEXT.locate });
  if (_here || _mapCenter) {
    const head = el("div", { className: "church-locate-head" },
      el("p", { className: "church-locate-title" }, _mapCenter ? TEXT.nearMap : TEXT.nearHere));
    // Ordered from the map's centre without a position yet, the button is 「내 위치 찾기」 and goes through the consent dialog
    const again = el("button", { type: "button", className: "church-relocate" }, _locating ? TEXT.locating : relocateLabel());
    if (_locating) again.setAttribute("aria-disabled", "true");
    again.addEventListener("click", () => { if (again.getAttribute("aria-disabled") !== "true") requestLocate(s, again); });
    head.append(again);
    card.append(head);
    if (!_mapCenter && _here && _here.accuracy > ACCURACY_WARN_M) card.append(el("p", { className: "church-locate-note" }, TEXT.inaccurate));
    return card;
  }
  const btn = el("button", { type: "button", className: "church-locate-btn" }, icon(ICON_PATHS.crosshair, "church-locate-icon"),
    el("span", {}, _locating ? TEXT.locating : TEXT.locate));
  if (_locating) btn.setAttribute("aria-disabled", "true");
  btn.addEventListener("click", () => {
    if (btn.getAttribute("aria-disabled") !== "true") requestLocate(s, btn);
  });
  card.append(el("p", { className: "church-locate-intro" }, TEXT.intro), btn);
  return card;
}

/**
 * 「내 위치 찾기」: the consent dialog first in this run (ADR-111 §2), then the position. The map's own locate button comes
 * here too (`api.locate`). A request already on its way is not started again.
 * @param {FinderScreen} s @param {HTMLElement} trigger  where focus goes back when the dialog closes
 */
function requestLocate(s, trigger) {
  if (_locating || !isLive(s)) return;
  // A device without the location feature: say so at once, without asking to agree to something it cannot do
  if (!navigator.geolocation || _consented) { locate(s, !!_here, trigger); return; }
  openConsent(trigger, () => {
    _consented = true;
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
    const notice = locationFailNotice(err, LOCATION_DENIED_HOW[window.appSettings.detectOS()], fresh && !!_here && !_mapCenter);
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
    // The list already drawn is redrawn in place, so an open map keeps its frame; a church screen draws again
    if (live.listBox.querySelector(".church-list")) redrawList(live);
    else draw(live);
    notifyMap();
    // The card's button was replaced: focus the 「가까운 차례」 line's button so the keyboard stays near where it was. A button
    // still on the page (the map's own) keeps the focus.
    if (!btn.isConnected) /** @type {HTMLElement | null} */ (live.root.querySelector(".church-relocate"))?.focus({ preventScroll: true });
    const first = _data ? nearestFirst(_data.churches, { lat: _here.lat, lng: _here.lng }).near[0] : undefined;
    window.announce(first ? `${TEXT.nearHere}. 가장 가까운 곳은 ${first.church.name}, ${formatDistance(first.km)}` : TEXT.nearHere);
  }, (err) => fail(err), { enableHighAccuracy: false, timeout: POSITION_TIMEOUT_MS, maximumAge: fresh ? 0 : POSITION_MAX_AGE_MS });
}

/** @returns {string} the 「가까운 차례」 line's button: 「위치 다시 찾기」 once a position was found, else 「내 위치 찾기」 */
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

/** @type {{ panel: HTMLElement, ok: HTMLButtonElement, overlay: import("../types.js").OverlayController } | null} */
let _consent = null;
/** @type {(() => void) | null} */
let _onAgree = null;

/**
 * The consent dialog, built at its first open. A confirm dialog of ADR-095: 「동의하고 찾기」 filled, 「취소」 text only, focus on the
 * title. A press behind it does not close it; 「취소」 and Escape close it and nothing changes.
 * @param {HTMLElement} trigger @param {() => void} onAgree
 */
function openConsent(trigger, onAgree) {
  if (!_consent) {
    const scrim = el("div", { id: "church-consent-scrim", "aria-hidden": "true" });
    scrim.hidden = true;
    const title = el("h2", { id: "church-consent-title", tabindex: "-1" }, TEXT.consentTitle);
    const ok = /** @type {HTMLButtonElement} */ (el("button", { type: "button", className: "confirm-btn confirm-btn--fill", "data-confirm-rank": "1" }, TEXT.consentOk));
    const cancel = el("button", { type: "button", className: "confirm-btn confirm-btn--text", "data-confirm-rank": "3" }, TEXT.cancel);
    const panel = el("div", { id: "church-consent-modal", role: "dialog", "aria-modal": "true", "aria-labelledby": "church-consent-title", "aria-describedby": "church-consent-body" },
      title, el("p", { id: "church-consent-body" }, TEXT.consentBody), el("div", { className: "confirm-actions" }, ok, cancel));
    panel.hidden = true;
    document.body.append(scrim, panel);
    const overlay = window.appOverlay.createOverlay({ panel, scrim, closeOnEsc: true, initialFocus: title, onClose: () => { _onAgree = null; } });
    ok.addEventListener("click", () => {
      const agree = _onAgree;
      overlay.close();
      agree?.();
    });
    cancel.addEventListener("click", () => overlay.close());
    _consent = { panel, ok, overlay };
  }
  _onAgree = onAgree;
  _consent.overlay.open(trigger);
}

// ── The map's slot ──

/**
 * The map's slot and 「지도 보기」 with its note (설계 §9.4). Nothing until the map module registers (`setChurchMap`).
 * @param {FinderScreen} s @returns {HTMLElement[]}
 */
function buildMapSlot(s) {
  if (!_map || !_data) return [];
  const map = _map;
  const slot = el("section", { className: "church-map", "aria-label": "지도" });
  const btn = el("button", { type: "button", className: "church-map-btn" }, icon(ICON_PATHS.mapTrifold, "church-map-icon"), el("span", {}, TEXT.mapShow));
  slot.append(el("p", { className: "church-map-note" }, TEXT.mapNote), btn);
  btn.addEventListener("click", () => {
    const data = _data;
    if (!data || !isLive(s)) return;
    clearNode(slot);
    slot.classList.add("is-open");
    map.open(slot, {
      churches: data.churches.flatMap((c) => (c.lat !== undefined && c.lng !== undefined ? [{ id: c.id, name: c.name, lat: c.lat, lng: c.lng }] : [])),
      here: () => (_here ? { lat: _here.lat, lng: _here.lng } : null),
      selected: () => (_screen ? _screen.churchId : null),
      select: (id) => { if (_screen && isLive(_screen)) openChurch(_screen, id); },
      locate: (trigger) => { if (_screen && isLive(_screen)) requestLocate(_screen, trigger); },
      orderFrom: (point) => {
        if (!_screen || !isLive(_screen)) return;
        _mapCenter = point ? { kind: "map", point } : null;
        redrawList(_screen);
        notifyMap();
      },
    });
  });
  return [slot];
}

/** Redraw the locate card and the list in place, keeping the map's slot (and its frame) as it is. @param {FinderScreen} s */
function redrawList(s) {
  s.listBox.querySelector(".church-locate")?.replaceWith(buildLocateCard(s));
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
    const ul = el("ul", { className: "church-rows", "aria-label": _mapCenter ? TEXT.nearMap : TEXT.nearHere });
    for (const { church, km } of near) ul.append(row(s, church, parish, formatDistance(km)));
    list.append(ul);
    if (unknown.length) list.append(group(s, NO_DISTANCE_GROUP, unknown, parish));
    if (noAddress.length) list.append(group(s, NO_ADDRESS_GROUP, noAddress, parish));
  } else {
    for (const g of groupByRegion(data.churches)) list.append(group(s, g.name, g.churches, parish));
  }
  return list;
}

// Group ids are numbered: a name has spaces (「주소가 없는 교회」), and `aria-labelledby` reads spaces as a list of ids.
let _groupSeq = 0;

/** A titled group of rows. @param {FinderScreen} s @param {string} name @param {Church[]} churches @param {string} parish */
function group(s, name, churches, parish) {
  const id = `church-group-${++_groupSeq}`;
  const ul = el("ul", { className: "church-rows", "aria-labelledby": id });
  for (const c of churches) ul.append(row(s, c, parish, ""));
  return el("section", { className: "church-group" }, el("h2", { className: "church-group-title", id }, name), ul);
}

/**
 * A row: name (with 「소속교회」), address, and the distance at the right end. A link to the church's screen; on the large
 * layout it opens the church in the right column without leaving the screen.
 * @param {FinderScreen} s @param {Church} c @param {string} parish @param {string} distance
 */
function row(s, c, parish, distance) {
  const name = el("span", { className: "church-row-name" }, c.name);
  if (parish && c.id === parish) name.append(" ", el("span", { className: "church-badge" }, TEXT.parish));
  const text = el("span", { className: "church-row-text" }, name, el("span", { className: "church-row-addr" }, c.address || dioceseLine(c)));
  const a = el("a", { className: "church-row", href: `/churches/${encodeURIComponent(c.id)}`, "data-church": c.id }, text);
  if (distance) a.append(el("span", { className: "church-row-dist" }, distance));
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
 * the address following without a new entry.
 * @param {FinderScreen} s @param {string} id
 */
function openChurch(s, id) {
  const path = `/churches/${encodeURIComponent(id)}`;
  if (!s.large) { enterScreen(path, false); return; }
  if (location.pathname !== path) history.replaceState(history.state, "", path);
  s.churchId = id;
  fillDetail(s);
  notifyMap();
  const church = churchById(id);
  if (church) window.announce(church.name);
}

/** The lines under the list: straight distance (when shown), the date the directory was checked, the coordinates' credit. */
function buildFoot() {
  const data = /** @type {NonNullable<typeof _data>} */ (_data);
  const foot = el("div", { className: "church-foot" });
  if (referencePoint()) foot.append(el("p", {}, TEXT.straight));
  if (data.updated) foot.append(el("p", {}, `주소록 확인 ${data.updated.replaceAll("-", ".")}`));
  if (data.coordinates) foot.append(el("p", {}, `좌표 ${data.coordinates}`));
  return foot;
}

// ── The church ──

/** The church's content (설계 §9.6). @param {Church} c */
function buildChurch(c) {
  const box = el("article", { className: "church-card", "aria-labelledby": "church-name" });
  box.append(el("h2", { className: "church-name", id: "church-name" }, c.name));
  const sub = el("p", { className: "church-sub" });
  const line = dioceseLine(c);
  if (line) sub.append(el("span", {}, line));
  const from = referencePoint();
  if (from && c.lat !== undefined && c.lng !== undefined) {
    const km = distanceKm(from, { lat: c.lat, lng: c.lng });
    sub.append(el("span", { className: "church-sub-dist" }, `${_mapCenter ? "지도의 가운데에서" : "내 위치에서"} ${formatDistance(km)}`));
  }
  if (sub.childNodes.length) box.append(sub);
  const rows = el("ul", { className: "church-facts" });
  if (c.address) {
    const status = el("span", { className: "church-copy-status" });
    const copy = el("button", { type: "button", className: "church-fact church-fact-btn", "aria-label": `주소 ${c.address}, 눌러서 복사` },
      icon(ICON_PATHS.mapPin, "church-fact-icon"), el("span", { className: "church-fact-text" }, c.address));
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
    rows.append(el("li", {}, copy, status));
  }
  if (c.tel && telHref(c.tel)) {
    rows.append(el("li", {}, el("a", { className: "church-fact", href: telHref(c.tel), "aria-label": `전화 ${c.tel}` },
      icon(ICON_PATHS.phone, "church-fact-icon"), el("span", { className: "church-fact-text" }, c.tel))));
  }
  if (c.web) {
    const web = el("button", { type: "button", className: "church-fact church-fact--link", "aria-label": `홈페이지 ${c.web}, 새 창`, "data-href": c.web },
      icon(ICON_PATHS.globe, "church-fact-icon"), el("span", { className: "church-fact-text" }, c.web.replace(/^https?:\/\//i, "").replace(/\/$/, "")));
    web.addEventListener("click", () => openOutside(c.web));
    rows.append(el("li", {}, web));
  }
  box.append(rows);
  const actions = el("div", { className: "church-actions" });
  if (c.tel && telHref(c.tel)) actions.append(el("a", { className: "church-action church-action--fill", href: telHref(c.tel) }, icon(ICON_PATHS.phone, "church-action-icon"), el("span", {}, TEXT.call)));
  const naver = naverMapHref(c);
  if (naver) {
    const btn = el("button", { type: "button", className: "church-action", "aria-label": `${TEXT.naver}, 새 창`, "data-href": naver },
      icon(ICON_PATHS.mapTrifold, "church-action-icon"), el("span", {}, TEXT.naver));
    btn.addEventListener("click", () => openOutside(naver));
    actions.append(btn);
  }
  if (actions.childNodes.length) box.append(actions);
  return box;
}

/**
 * Open a page of another site in a new window, without telling it where it came from. The two such controls (the homepage
 * and 「네이버 지도에서 보기」) are buttons, not links: Google Analytics' enhanced measurement records a click on a link to
 * another site with the link's address (outbound clicks), and these addresses name the church (ADR-111 §9).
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
  parseChurches, distanceKm, formatDistance, nearestFirst, groupByRegion, dioceseLine, naverMapHref, telHref, locationFailNotice,
};
