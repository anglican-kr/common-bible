// ── 감사성찬례 예식문(js/app/eucharist-rite.js) ─────────────
// 그날의 처음 값(기원송가, 신경, 파송)과 특정문 벌을 정한다(설계 docs/design/eucharist-rite.md, ADR-086).
// 그날(`EucharistDay`)은 전례독서 화면 모델에서 `eucharistDayOf`(lectionary.js)로 만든다.

/** @typedef {import("../types.js").EucharistDay} EucharistDay */
/** @typedef {import("../types.js").ProperSetId} ProperSetId */
/** @typedef {import("../types.js").EucharistDefaults} EucharistDefaults */

import { parseDate, toKey, addDays, yearAnchors } from "./liturgical-engine.js";

// ── BEGIN EUCHARIST_DAY ──
// Exercised by tests/unit/eucharist-rite.test.js (vm slice). The engine's LITURGICAL_CORE block is sliced in
// first, so parseDate / toKey / addDays / yearAnchors are the real functions here.

/** 대축일 — 기원송가 처음 값이 영광송이고 신경이 니케아 신경인 날. */
const EUCHARIST_PRINCIPAL = new Set([
  "d1225-성탄-밤", "d1225-성탄-새벽", "d1225-성탄-낮", "d0106-공현대축일",
  "t-부활대축일", "t-승천대축일", "t-성령강림대축일", "t-성삼위일체대축일", "d1101-모든-성인의-날",
]);

/** 전례일 id로 정해지는 특정문 벌. 날짜 구간과 축일보다 먼저 본다. @type {Record<string, ProperSetId>} */
const PROPER_SET_BY_ID = {
  "t-성-목요일": "maundy-thursday",
  "t-성삼위일체대축일": "trinity",
  "t-그리스도의-성체일": "corpus-christi",
  "d1101-모든-성인의-날": "all-saints",
  "d0325-성모수태고지": "christmas",
  "my-dedication": "dedication",
  "d0531-성모-방문": "mary",
  "d0815-성모안식": "mary",
  "d0908-성모-탄신": "mary",
  "d1208-성모시태": "mary",
};

/**
 * 예식문을 보일 수 있는 날인가. 성 토요일 낮(`t-성-토요일`)만 예식이 없다(부활밤은 따로 된 후보 `t-부활밤`).
 * @param {EucharistDay} day
 * @returns {boolean}
 */
function riteAvailable(day) {
  return day.observanceId !== "t-성-토요일";
}

/**
 * 그날의 특정문 벌 — 전례일 id, 성인 축일, 날짜 구간의 차례로 본다. 날짜 구간은 그 날짜의 해의 앵커로 센다(1월의 날은 앞 해의
 * 대림이 아니라 그 해의 공현과 주의 세례로).
 * @param {EucharistDay} day
 * @returns {ProperSetId}
 */
function properSetOf(day) {
  const byId = PROPER_SET_BY_ID[day.observanceId];
  if (byId) return byId;
  if (day.kind === "sanctoral" && (day.rank === "major_feast" || day.rank === "minor_feast")) {
    if (day.sanctoralClass === "apostle" || day.sanctoralClass === "evangelist") return "apostles";
    if (day.sanctoralClass !== "lord" && day.sanctoralClass !== "national") return "saints";
  }
  const d = day.date;
  const p = parseDate(d);
  if (!p) return "ordinary";
  const a = yearAnchors(p.y);
  if (d >= toKey(p.y, 12, 25)) return "christmas";
  if (d >= a.advent1) return "advent";
  if (d < toKey(p.y, 1, 6)) return "christmas";
  if (d <= a.baptism) return "epiphany";
  const lent4 = /** @type {string} */ (addDays(a.ash, 25));
  const maundy = /** @type {string} */ (addDays(a.easter, -3));
  if (d >= a.ash && d < lent4) return "lent-early";
  if (d >= lent4 && d < maundy) return "lent-late";
  const ascension = /** @type {string} */ (addDays(a.easter, 39));
  const afterAscension = /** @type {string} */ (addDays(a.easter, 42));
  if (d >= a.easter && d < ascension) return "easter";
  if (d >= ascension && d <= afterAscension) return "ascension";
  if (d > afterAscension && d <= a.pentecost) return "pentecost";
  return "ordinary";
}

/**
 * 그날의 처음 값. 기원송가는 사순절 1(기리에), 대림절 3(우리에게 오시어), 성탄절기, 부활절기, 대축일 4(영광송), 그 밖 2(거룩하신
 * 하느님). 신경은 주일이나 대축일이면 1(니케아), 아니면 2(사도신경).
 * @param {EucharistDay} day
 * @returns {EucharistDefaults}
 */
function eucharistDefaults(day) {
  const principal = EUCHARIST_PRINCIPAL.has(day.observanceId);
  /** @type {1 | 2 | 3 | 4} */
  let kyrie = 2;
  if (day.season === "lent") kyrie = 1;
  else if (day.season === "advent") kyrie = 3;
  else if (day.season === "christmas" || day.season === "easter" || principal) kyrie = 4;
  return {
    kyrie,
    creed: day.sunday || principal ? 1 : 2,
    easterDismissal: day.season === "easter",
    lent: day.season === "lent",
  };
}
// ── END EUCHARIST_DAY ──

export { EUCHARIST_PRINCIPAL, riteAvailable, properSetOf, eucharistDefaults };
