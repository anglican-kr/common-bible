// @ts-check
"use strict";

// ── 감사성찬례 예식문(js/app/eucharist-rite.js) ─────────────
// 그날의 처음 값(기원송가, 신경, 파송)과 특정문(시트에 펼쳐 둘 그날의 특정문들도)을 정하고, 그날의 예식문 블록을 조립한다(설계 docs/design/eucharist-rite.md, ADR-086).
// 특별절기 예식(양초축복, 재의 예식, 성지축복, 성 목요일, 성 금요일, 부활밤)과 사순절의 대연도, 참회연도도 여기서 붙인다(설계 §6-2).
// 그날(`EucharistDay`)은 전례독서 화면 모델에서 `eucharistDayOf`(lectionary.js)로 만든다.
//
// Three blocks:
//   EUCHARIST_DAY     — pure: the day's defaults and proper set. Sliced by the vm tests after the engine's LITURGICAL_CORE.
//   EUCHARIST_RITE    — pure: assembles the rite blocks (`buildEucharistRite`). Sliced after EUCHARIST_DAY and office-engine.js's
//                       OFFICE_RITE (it reuses `riteLineBlocks`).
//   EUCHARIST_PRELOAD — fetch + promise-cached preload of lectionary/eucharist-rite.json.

/** @typedef {import("../types.js").EucharistDay} EucharistDay */
/** @typedef {import("../types.js").ProperSetId} ProperSetId */
/** @typedef {import("../types.js").EucharistDefaults} EucharistDefaults */
/** @typedef {import("../types.js").EucharistPicks} EucharistPicks */
/** @typedef {import("../types.js").EucharistPickParam} EucharistPickParam */
/** @typedef {import("../types.js").EucharistReadings} EucharistReadings */
/** @typedef {import("../types.js").EucharistRiteDoc} EucharistRiteDoc */
/** @typedef {import("../types.js").EucharistRite} EucharistRite */
/** @typedef {import("../types.js").EucharistSection} EucharistSection */
/** @typedef {import("../types.js").EucharistEntry} EucharistEntry */
/** @typedef {import("../types.js").EucharistItem} EucharistItem */
/** @typedef {import("../types.js").EucharistGroup} EucharistGroup */
/** @typedef {import("../types.js").EucharistProperSet} EucharistProperSet */
/** @typedef {import("../types.js").EucharistProperPartId} EucharistProperPartId */
/** @typedef {import("../types.js").EucharistSpecialRite} EucharistSpecialRite */
/** @typedef {import("../types.js").EucharistLesson} EucharistLesson */
/** @typedef {import("../types.js").ReadingSlot} ReadingSlot */
/** @typedef {import("../types.js").RiteBlock} RiteBlock */

import { parseDate, toKey, addDays, yearAnchors, sundayCycle } from "./liturgical-engine.js";
import { riteLineBlocks } from "./office-engine.js";

const DATA_DIR = "/data";   // data-fetch.js does not export it (office-engine.js keeps its own copy too)

// ── BEGIN EUCHARIST_DAY ──
// Exercised by tests/unit/eucharist-rite.test.js (vm slice). The engine's LITURGICAL_CORE block is sliced in
// first, so parseDate / toKey / addDays / yearAnchors are the real functions here.

/** 대축일 — 기원송가 처음 값이 영광송이고 신경이 니케아 신경인 날. */
const EUCHARIST_PRINCIPAL = new Set([
  "d1225-성탄-밤", "d1225-성탄-새벽", "d1225-성탄-낮", "d0106-공현대축일",
  "t-부활대축일", "t-승천대축일", "t-성령강림대축일", "t-성삼위일체대축일", "d1101-모든-성인의-날",
]);

/** 전례일 id로 정해지는 절기 특정문(데이터 `group`이 `season`). 날짜 구간보다 먼저 본다. @type {Readonly<Record<string, ProperSetId>>} */
const SEASON_SET_BY_ID = {
  "t-성-목요일": "maundy-thursday",
  "t-성삼위일체대축일": "trinity",
  "t-그리스도의-성체일": "corpus-christi",
  "d1101-모든-성인의-날": "all-saints",
};

/** 전례일 id로 정해지는 특정문. 날짜 구간과 축일보다 먼저 본다. @type {Record<string, ProperSetId>} */
const PROPER_SET_BY_ID = {
  ...SEASON_SET_BY_ID,
  "d0325-성모수태고지": "christmas",
  "my-dedication": "dedication",
  "d0531-성모-방문": "mary",
  "d0815-성모안식": "mary",
  "d0908-성모-탄신": "mary",
  "d1208-성모시태": "mary",
  // 특정문이 없는 축일에는 「적절한 내용의 특정문」(282쪽). 내용이 맞는 특별기원 특정문이 있는 두 날(사용자 결정 2026-12-16)
  "d1102-모든-별세자의-날": "burial",
  "d0211-병자를-위한-기도일": "healing",
};

/**
 * 교회력 데이터에 성인 분류(`sanctoral_class`)가 없는 축일 가운데 성인축일 특정문을 쓰는 날. 분류가 없는 그 밖의 축일(세계평화를 위한
 * 기도일, 대한성공회 설립기념일)은 그 절기의 특정문이다(ADR-086 §5).
 */
const SAINTS_WITHOUT_CLASS = new Set(["d0319-성-요셉", "d0929-성-미카엘과-모든-천사들"]);

/**
 * 예식문을 보일 수 있는 날인가. 성 토요일 낮(`t-성-토요일`)만 예식이 없다(부활밤은 따로 된 후보 `t-부활밤`).
 * @param {EucharistDay} day
 * @returns {boolean}
 */
function riteAvailable(day) {
  return day.observanceId !== "t-성-토요일";
}

/**
 * 그날의 특정문 — 전례일 id, 성인 축일, 날짜 구간의 차례로 본다. 날짜 구간은 그 날짜의 해의 앵커로 센다(1월의 날은 앞 해의
 * 대림이 아니라 그 해의 공현과 주의 세례로).
 * @param {EucharistDay} day
 * @returns {ProperSetId}
 */
function properSetOf(day) {
  const byId = PROPER_SET_BY_ID[day.observanceId];
  if (byId) return byId;
  if (day.kind === "sanctoral" && (day.rank === "major_feast" || day.rank === "minor_feast")) {
    if (day.sanctoralClass === "apostle" || day.sanctoralClass === "evangelist") return "apostles";
    if (day.sanctoralClass == null ? SAINTS_WITHOUT_CLASS.has(day.observanceId)
      : day.sanctoralClass !== "lord" && day.sanctoralClass !== "national") return "saints";
  }
  return seasonSetByDate(day.date);
}

/**
 * 날짜 구간으로 정하는 절기 특정문. 그 날짜의 해의 앵커로 센다. 성 목요일부터 부활일 전까지(성 금요일, 성 토요일)는 어느 구간에도 해당하지 않아
 * 연중이다. 그날의 특정문(`properSetOf`)에서 그 날들은 특별절기 예식이 맡는다.
 * @param {string} d @returns {ProperSetId}
 */
function seasonSetByDate(d) {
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
 * 화면에 열린 날짜의 절기 특정문(ADR-086 §9, 사용자 결정 2026-12-16). 「절기에 맞는 다른 …」 시트에서 「절기」로 펼쳐 둔다. 축일이라 그날의 특정문이
 * 축일의 것이어도(성 요셉의 성인축일, 성모수태고지의 성탄 특정문) 그 절기의 것이다. 전례일 id로 정하는 절기 특정문(성찬제정일, 성 삼위일체주일,
 * 그리스도의 성체일, 모든 성인의 날)은 그날이고, 부활밤은 「부활일부터 승천일 전까지」, 성 목요일부터 부활일 전까지의 다른 날(성 금요일,
 * 성 토요일 낮)은 「사순4주부터 성주간까지」다. 그 밖은 날짜 구간(`seasonSetByDate`)이다. 시계를 읽지 않고 그날의 날짜만 쓴다.
 * @param {EucharistDay} day
 * @returns {ProperSetId}
 */
function eucharistSeasonSetOf(day) {
  const byId = SEASON_SET_BY_ID[day.observanceId];
  if (byId) return byId;
  if (day.observanceId === "t-부활밤") return "easter";
  if (inTriduum(day.date)) return "lent-late";
  return seasonSetByDate(day.date);
}

/** 성 목요일부터 부활일 전까지인가(그 해의 앵커로 센다). @param {string} d @returns {boolean} */
function inTriduum(d) {
  const p = parseDate(d);
  if (!p) return false;
  const a = yearAnchors(p.y);
  return d >= /** @type {string} */ (addDays(a.easter, -3)) && d < a.easter;
}

/** 「절기에 맞는 다른 …」 시트에서 맨 위 특정문의 표시와 그날의 절기 특정문의 표시(사용자 결정 2026-12-16. 처음 문구는 맨 위의 「이 날의 절기」였다) */
const PROPERS_DAY_LABEL = "이 날의 특정문";
const PROPERS_SEASON_LABEL = "절기";

/**
 * 시트에서 한 전례일의 특정문. 예식문이 빈 자리에 넣는 그날의 특정문(`properSetOf`)이다. 성 금요일과 부활밤은 특별절기 예식이 그날의 특정문을
 * 대신하고 `properSetOf`가 연중으로 보므로, 그날의 절기 특정문(`eucharistSeasonSetOf`)을 쓴다.
 * @param {EucharistDay} day @returns {ProperSetId}
 */
function sheetSetOf(day) {
  return !PROPER_SET_BY_ID[day.observanceId] && inTriduum(day.date) ? eucharistSeasonSetOf(day) : properSetOf(day);
}

/**
 * 「절기에 맞는 다른 …」 시트에서 펼쳐 둘 그날의 특정문과 그 차례(ADR-086 §9, 사용자 결정 2026-12-16). 맨 위는 고른 전례일의 특정문(「이 날의 특정문」),
 * 그 아래는 전례독서 목록의 다른 후보마다 그 전례일의 특정문(목록의 차례, 표시는 그 전례일의 짧은 이름), 끝은 그날의 절기 특정문(「절기」)이다. 같은
 * 특정문은 한 번만 둔다. 맨 위와 같은 것은 다시 두지 않고, 다른 후보의 특정문이 그날의 절기와 같으면(절기의 평일, 사계재) 그 후보의 이름이 아니라
 * 「절기」로 한 번 둔다. 예식이 없는 후보(성 토요일 낮)는 두지 않는다. 다른 후보의 그날은 날짜, 절기, 주일 여부가 같고 전례일만 그 후보의 것이다.
 * @param {EucharistDay} day  고른 전례일의 그날
 * @param {ReadonlyArray<{ day: EucharistDay, name: string }>} others  전례독서 목록의 고르지 않은 후보(목록의 차례)
 * @returns {Array<{ id: ProperSetId, label: string }>}
 */
function eucharistDayPropers(day, others) {
  const top = sheetSetOf(day);
  const season = eucharistSeasonSetOf(day);
  /** @type {Array<{ id: ProperSetId, label: string }>} */
  const out = [{ id: top, label: PROPERS_DAY_LABEL }];
  const seen = new Set([top, season]);
  for (const o of others) {
    if (!riteAvailable(o.day)) continue;
    const id = sheetSetOf(o.day);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ id, label: o.name });
  }
  if (season !== top) out.push({ id: season, label: PROPERS_SEASON_LABEL });
  return out;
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

// ── BEGIN EUCHARIST_RITE ──
// Exercised by tests/unit/eucharist-rite.test.js (synthetic rite) and, against the real rite, tests/unit/eucharist-rite.data.test.js.
// The vm tests slice office-engine.js's OFFICE_RITE block in first, so `riteLineBlocks` is the real function here.

/**
 * 화면에 보일 안내의 글(ADR-059 §5, ADR-086 §8). 데이터는 기도서에 인쇄된 대로 두고, 화면에는 끝만 경어체로 바꾼 글을 보인다. 값이 null인
 * 안내는 싣지 않는다: 그날의 철에 맞는 파송만 싣는 앱에서 「부활절부터 성령강림주일까지는」은 가리킬 것이 없고, 성찬기도 1-4양식 끝의
 * 「269쪽 주의 기도로 계속한다」는 화면에서 바로 뒤가 주의 기도다(2형식에서 고른 1-4양식이면 그 쪽은 1형식의 것이라 오히려 틀린다).
 * 1형식 1독서 뒤의 「독서 후에 성가나 시편을 할 수 있다」는 그날의 시편이 대신하고(데이터의 `replace: "psalm"`), 2독서 뒤의 같은 안내는
 * 싣는다(설계 §6). 특별절기 예식(110-146쪽)과 대연도, 참회연도(219-227쪽)의 안내도 이 표에 있다. 성지주일 복음의 해 안내(「가해」 등)는
 * 조립이 그해의 것만 남기고 싣지 않는다. 표에 없는 안내는 인쇄된 글 그대로이고, 예식문이 싣는 안내가 모두 표에 있는지는 실데이터 유닛이 본다.
 * @type {ReadonlyMap<string, string | null>}
 */
const EUCHARIST_RUBRIC_TEXT = new Map([
  // 1형식(244-272쪽)
  ["집전자와 예식 진행자들이 입당할 때 성가를 부를 수 있다. 입당 순행이 없는 경우에도 알맞은 성가를 부를 수 있다. 성호경으로 시작할 수 있다. 여기서 집전자는 적절한 인사를 하거나 그 날의 예배 의향을 설명할 수 있다.",
    "집전자와 예식 진행자들이 입당할 때 성가를 부를 수 있습니다. 입당 순행이 없는 경우에도 알맞은 성가를 부를 수 있습니다. 성호경으로 시작할 수 있습니다. 여기서 집전자는 적절한 인사를 하거나 그 날의 예배 의향을 설명할 수 있습니다."],
  ["집전자는 아래의 권고문이나 다른 절기에 맞는 권고문을 선택한다. 경우에 따라 십계명으로 대신하거나 생략할 수 있다.",
    "집전자는 아래의 권고문이나 다른 절기에 맞는 권고문을 선택합니다. 경우에 따라 십계명으로 대신하거나 생략할 수 있습니다."],
  ["잠시 묵상한다.", "잠시 묵상합니다."],
  ["집전자는 전례 의향에 따라 다음의 기원송가 중 하나를 사용할 수 있다. ‘기리에’는 사순절에, ‘우리에게 오시어’는 대림절에, ‘영광송’은 성탄과 부활절 그리고 대축일에, ‘거룩하신 하느님’은 연중에 사용한다. ‘영광송’은 사순절과 대림절, 별세성찬례에는 사용하지 않는다.",
    "집전자는 전례 의향에 따라 다음의 기원송가 중 하나를 사용할 수 있습니다. ‘기리에’는 사순절에, ‘우리에게 오시어’는 대림절에, ‘영광송’은 성탄과 부활절 그리고 대축일에, ‘거룩하신 하느님’은 연중에 사용합니다. ‘영광송’은 사순절과 대림절, 별세성찬례에는 사용하지 않습니다."],
  ["여기서 집전자는 적절한 인사를 하거나 그 날의 예배 의향을 설명할 수 있다.", "여기서 집전자는 적절한 인사를 하거나 그 날의 예배 의향을 설명할 수 있습니다."],
  ["이제 본기도를 드린다.", "이제 본기도를 드립니다."],
  ["독서 후 다음과 같이 말한다.", "독서 후 다음과 같이 말합니다."],
  ["독서 후에 성가나 시편을 할 수 있다.", "독서 후에 성가나 시편을 할 수 있습니다."],
  ["복음 전에 복음환호송을 할 수 있다.", "복음 전에 복음환호송을 할 수 있습니다."],
  ["복음 낭독 후 다음과 같이 말한다.", "복음 낭독 후 다음과 같이 말합니다."],
  ["모두 앉고 복음 말씀을 잠시 묵상한다.", "모두 앉고 복음 말씀을 잠시 묵상합니다."],
  ["니케아신경이나 사도신경 중에서 하나를 할 수 있다. 주일과 대축일에는 니케아신경을 권장한다. 니케아신경은 집전자와 회중이 교송으로 할 수도 있다.",
    "니케아신경이나 사도신경 중에서 하나를 할 수 있습니다. 주일과 대축일에는 니케아신경을 권장합니다. 니케아신경은 집전자와 회중이 교송으로 할 수도 있습니다."],
  ["각 기도마다 이 부분에서 구체적인 의향을 말할 수 있다.", "각 기도마다 이 부분에서 구체적인 의향을 말할 수 있습니다."],
  ["여기에서 특별한 기도가 있으면 그 의향을 말하고 아래의 기도를 할 수 있다.", "여기에서 특별한 기도가 있으면 그 의향을 말하고 아래의 기도를 할 수 있습니다."],
  ["교회를 위한 구체적인 기도 의향을 말할 수 있다.", "교회를 위한 구체적인 기도 의향을 말할 수 있습니다."],
  ["세상의 정의와 평화를 위한 구체적인 기도 의향을 말할 수 있다.", "세상의 정의와 평화를 위한 구체적인 기도 의향을 말할 수 있습니다."],
  ["고통받는 이웃을 위한 구체적인 기도 의향을 말할 수 있다.", "고통받는 이웃을 위한 구체적인 기도 의향을 말할 수 있습니다."],
  ["별세한 이들을 위한 구체적인 기도 의향을 말할 수 있다.", "별세한 이들을 위한 구체적인 기도 의향을 말할 수 있습니다."],
  ["여기에서 전체 기도 의향을 말할 수 있다.", "여기에서 전체 기도 의향을 말할 수 있습니다."],
  ["집전자는 아래의 인사 서문이나 절기에 맞는 다른 서문을 선택할 수 있다.", "집전자는 아래의 인사 서문이나 절기에 맞는 다른 서문을 선택할 수 있습니다."],
  ["성가를 부르며 봉헌준비를 한다. 예물이 준비되면 집전자는 아래의 기도나 절기에 맞는 다른 예물준비기도를 드린다.",
    "성가를 부르며 봉헌준비를 합니다. 예물이 준비되면 집전자는 아래의 기도나 절기에 맞는 다른 예물준비기도를 드립니다."],
  ["여기에서 절기에 따른 특송을 드린다.", "여기에서 절기에 따른 특송을 드립니다."],
  ["269쪽 주의 기도로 계속한다.", null],
  ["기념환호송 1양식, 2양식 중 선택하여 사용할 수 있다.", "기념환호송 1양식, 2양식 중 선택하여 사용할 수 있습니다."],
  ["아래의 감사서문 특송을 대신하여 절기에 따른 다른 특송을 사용할 수 있다.", "아래의 감사서문 특송을 대신하여 절기에 따른 다른 특송을 사용할 수 있습니다."],
  ["빵을 떼어 들어 보이면서 아래의 말을 한다.", "빵을 떼어 들어 보이면서 아래의 말을 합니다."],
  ["성체와 보혈을 들고 아래 초대의 말을 한다.", "성체와 보혈을 들고 아래 초대의 말을 합니다."],
  ["집전자는 성체를 영할 때 이렇게 말할 수 있다. “그리스도의 성체와 보혈은 저를 지키시어 영생에 이르게 하소서.”",
    "집전자는 성체를 영할 때 이렇게 말할 수 있습니다. “그리스도의 성체와 보혈은 저를 지키시어 영생에 이르게 하소서.”"],
  ["성체와 보혈을 나눌 때에 다음과 같이 말한다.", "성체와 보혈을 나눌 때에 다음과 같이 말합니다."],
  ["집전자는 아래의 기도나 절기에 맞는 다른 영성체후기도를 선택한다.", "집전자는 아래의 기도나 절기에 맞는 다른 영성체후기도를 선택합니다."],
  ["집전자는 절기에 맞는 다른 축복문을 선택할 수 있다.", "집전자는 절기에 맞는 다른 축복문을 선택할 수 있습니다."],
  ["집전자는 다음 가운데 하나로 파송 선언을 한다.", "집전자는 다음 가운데 하나로 파송 선언을 합니다."],
  ["부활절부터 성령강림주일까지는", null],
  ["파송성가를 할 수 있다.", "파송성가를 할 수 있습니다."],
  // 2형식(273-281쪽). 「독서 후 다음과 같이 말한다」, 「복음 낭독 후 …」, 「이제 본기도를 드린다」, 「파송성가를 …」는 위에 있다
  ["집전자와 예식 진행자들이 입당할 때에 입당성가를 할 수 있다. 입당 순행이 없는 경우에도 알맞은 성가를 부를 수 있다. 성호경으로 시작할 수 있다. 집전자는 적절한 인사말을 하거나 그 날의 예배 의향을 설명할 수 있다. 기원송가, 신경, 거룩하시다를 필요한 곳에서 사용할 수 있다.",
    "집전자와 예식 진행자들이 입당할 때에 입당성가를 할 수 있습니다. 입당 순행이 없는 경우에도 알맞은 성가를 부를 수 있습니다. 성호경으로 시작할 수 있습니다. 집전자는 적절한 인사말을 하거나 그 날의 예배 의향을 설명할 수 있습니다. 기원송가, 신경, 거룩하시다를 필요한 곳에서 사용할 수 있습니다."],
  ["잠시 묵상한 후 아래 기도를 한다.", "잠시 묵상한 후 아래 기도를 합니다."],
  ["여기서 집전자는 적절한 인사말을 하거나 그 날의 예배 의향을 설명할 수 있다.", "여기서 집전자는 적절한 인사말을 하거나 그 날의 예배 의향을 설명할 수 있습니다."],
  ["구약성서와 서신서 가운데 하나 또는 둘 다 읽을 수 있다.", "구약성서와 서신서 가운데 하나 또는 둘 다 읽을 수 있습니다."],
  ["그날의 상황에 맞는 다른 기도문을 사용할 수 있다.", "그날의 상황에 맞는 다른 기도문을 사용할 수 있습니다."],
  ["집전자는 다음이나 또는 다른 말로 평화의 인사를 한다.", "집전자는 다음이나 또는 다른 말로 평화의 인사를 합니다."],
  ["성가를 부르며 봉헌 준비를 한다. 예물이 준비되면 아래의 기도를 드린다.", "성가를 부르며 봉헌 준비를 합니다. 예물이 준비되면 아래의 기도를 드립니다."],
  // 277쪽. 인쇄된 글과 다른 사용자 결정이다(2026-12-16). 칩이 1-5양식을 차례로 보이므로 다른 양식을 쓸 수 있다는 것은 칩이 알린다
  ["다음의 성찬기도 대신 1형식의 다른 성찬기도를 사용할 수 있다.", "감사성찬례 2형식의 성찬기도는 5양식이 기본입니다."],
  ["집전자는 빵을 떼어 들어 보이면서 말한다.", "집전자는 빵을 떼어 들어 보이면서 말합니다."],
  ["빵을 뗀 후에 집전자는 다음 두 가지 초대의 말 중 선택하여 사용한다.", "빵을 뗀 후에 집전자는 다음 두 가지 초대의 말 중 선택하여 사용합니다."],
  ["이제 통상적인 방법으로 성체를 나눈다.", "이제 통상적인 방법으로 성체를 나눕니다."],
  ["집전자는 다음이나 다른 알맞은 기도를 할 수 있다.", "집전자는 다음이나 다른 알맞은 기도를 할 수 있습니다."],
  // 성찬례 특정문(282-325쪽): 별세성찬례 특정문의 축복문(319쪽)
  ["장례성찬례에서는 위의 축복 대신 다음의 별세자를 위한 축복을 한다.", "장례성찬례에서는 위의 축복 대신 다음의 별세자를 위한 축복을 합니다."],
  // 별세성찬례 특정문의 평화의 인사 서문(318쪽). 예식문에는 싣지 않고 「절기에 맞는 다른 서문」 시트에 싣는다(ADR-086 §9)
  ["장례성찬례에서는 평화의 인사를 생략한다.", "장례성찬례에서는 평화의 인사를 생략합니다."],
  // 십계명(326-328쪽)
  ["십계명은 사순절이나 참회의 절기에 죄의 고백을 대신하여 할 수 있다.", "십계명은 사순절이나 참회의 절기에 죄의 고백을 대신하여 할 수 있습니다."],
  ["여기에서 잠시 십계명을 묵상한 후에 다음의 기도를 드린다.", "여기에서 잠시 십계명을 묵상한 후에 다음의 기도를 드립니다."],
  // 특별절기 예식(110-146쪽). 성지주일의 해 안내(「가해」 등)는 조립이 싣지 않는다
  ["성찬례는 통상대로 진행하며 신앙고백, 평화의 인사와 축복기도는 생략한다. 지금까지 성막에 모셔 둔 성체는 이 날 성찬례에서 모두 영한다. 성금요일 영성체를 위해 새로운 성체를 넉넉히 축성한다. 이제부터 부활밤 예식 전까지 시편 끝에 하는 송영은 생략한다. 예식 이후 부활밤 예식 전까지 성찬례는 드리지 않는다.",
    "성찬례는 통상대로 진행하며 신앙고백, 평화의 인사와 축복기도는 생략합니다. 지금까지 성막에 모셔 둔 성체는 이 날 성찬례에서 모두 영합니다. 성금요일 영성체를 위해 새로운 성체를 넉넉히 축성합니다. 이제부터 부활밤 예식 전까지 시편 끝에 하는 송영은 생략합니다. 예식 이후 부활밤 예식 전까지 성찬례는 드리지 않습니다."],
  ["세족례를 지킨다면 설교 후에 다음 말로 시작한다.", "세족례를 지킨다면 설교 후에 다음 말로 시작합니다."],
  ["세족례를 하는 동안 적절한 성가를 부를 수 있다.", "세족례를 하는 동안 적절한 성가를 부를 수 있습니다."],
  ["영성체후기도 후에 아래의 시편을 송영 없이 교송하며, 제대초를 치운 후 제대보를 벗기고 묵상으로 예식을 마친다. 또는 성체보존예식 후에 할 수도 있다.",
    "영성체후기도 후에 아래의 시편을 송영 없이 교송하며, 제대초를 치운 후 제대보를 벗기고 묵상으로 예식을 마칩니다. 또는 성체보존예식 후에 할 수도 있습니다."],
  ["성당 또는 다른 적절한 장소에 성체 모실 준비를 미리 해둔다. 예식이 끝나면 집전자는 남은 성체를 모시고 준비된 장소로 순행하며, 회중은 이때 성체성가를 부른다. 집전자는 성체를 새로 마련한 장소에 모신 후에 분향한다. 집전자는 성체를 모실 때 마태오 복음 26:30-39 또는 36-46을 봉독한다. 성체를 모신 곳을 제외한 모든 곳의 불을 끄고 조용히 퇴장한다. 성체를 모신 곳에서 밤샘기도를 할 수 있다.",
    "성당 또는 다른 적절한 장소에 성체 모실 준비를 미리 해둡니다. 예식이 끝나면 집전자는 남은 성체를 모시고 준비된 장소로 순행하며, 회중은 이때 성체성가를 부릅니다. 집전자는 성체를 새로 마련한 장소에 모신 후에 분향합니다. 집전자는 성체를 모실 때 마태오 복음 26:30-39 또는 36-46을 봉독합니다. 성체를 모신 곳을 제외한 모든 곳의 불을 끄고 조용히 퇴장합니다. 성체를 모신 곳에서 밤샘기도를 할 수 있습니다."],
  ["성찬례 전에 제대 주위 또는 적절한 장소에서 양초축복 예식을 한다.", "성찬례 전에 제대 주위 또는 적절한 장소에서 양초축복 예식을 합니다."],
  ["아래의 기도로 준비된 초를 축복한다.", "아래의 기도로 준비된 초를 축복합니다."],
  ["여기에서 양초에 성수를 뿌리거나 분향할 수 있다. 축복한 초로 불을 켜고, 회중에게 작은 양초를 나누어 주었다면 이 초로부터 모두 불을 붙일 수 있다.",
    "여기에서 양초에 성수를 뿌리거나 분향할 수 있습니다. 축복한 초로 불을 켜고, 회중에게 작은 양초를 나누어 주었다면 이 초로부터 모두 불을 붙일 수 있습니다."],
  ["순행식이 있다면 적절한 성가를 부르며 순행을 시작한다. 제단에 이르러서 집전자는 아래의 말로 기도를 한다.", "순행식이 있다면 적절한 성가를 부르며 순행을 시작합니다. 제단에 이르러서 집전자는 아래의 말로 기도를 합니다."],
  ["이제 입당성가로 성찬례를 시작한다. 촛불을 회중에게 나누어 주었다면 본기도 후에 회중은 촛불을 끈다.", "이제 입당성가로 성찬례를 시작합니다. 촛불을 회중에게 나누어 주었다면 본기도 후에 회중은 촛불을 끕니다."],
  ["통상적으로 성찬례를 시작하되 개회예식에서 죄의 고백은 생략한다.", "통상적으로 성찬례를 시작하되 개회예식에서 죄의 고백은 생략합니다."],
  ["여기에서 집전자는 미리 준비된 재를 아래의 기도로 축복한다.", "여기에서 집전자는 미리 준비된 재를 아래의 기도로 축복합니다."],
  ["집전자는 재에 성수를 뿌리고 분향할 수 있다. 재 축복 후, 집전자는 먼저 자신의 이마에 재를 바르고, 신자들 이마에 재를 바르며 말한다.",
    "집전자는 재에 성수를 뿌리고 분향할 수 있습니다. 재 축복 후, 집전자는 먼저 자신의 이마에 재를 바르고, 신자들 이마에 재를 바르며 말합니다."],
  ["재를 바른 이들은 제자리로 돌아가 묵상한다. 이후에 모두 일어서서 참회연도를 드린다.", "재를 바른 이들은 제자리로 돌아가 묵상합니다. 이후에 모두 일어서서 참회연도를 드립니다."],
  ["교회와 세상을 위한 기도를 생략하고 평화의 인사로 성찬례를 계속한다. 사순절 동안 죄의 고백은 십계명이나 참회연도로 바꿀 수 있다. 개회예식은 대연도와 기리에로 바꿀 수 있다. 대연도를 하면 교회와 세상을 위한 기도는 생략한다.",
    "교회와 세상을 위한 기도를 생략하고 평화의 인사로 성찬례를 계속합니다. 사순절 동안 죄의 고백은 십계명이나 참회연도로 바꿀 수 있습니다. 개회예식은 대연도와 기리에로 바꿀 수 있습니다. 대연도를 하면 교회와 세상을 위한 기도는 생략합니다."],
  ["고난주일 성찬례 전에 성지축복과 순행 예식을 한다. 사정이 허락하면 성당 문 앞에서 성지를 축복하고 성당 주위를 돌아 순행한다. 고난주일 전날부터 부활밤예식 전까지 제단의 십자가는 자색보로 가릴 수 있다.",
    "고난주일 성찬례 전에 성지축복과 순행 예식을 합니다. 사정이 허락하면 성당 문 앞에서 성지를 축복하고 성당 주위를 돌아 순행합니다. 고난주일 전날부터 부활밤예식 전까지 제단의 십자가는 자색보로 가릴 수 있습니다."],
  ["기도 후에 준비된 가지에 성수를 뿌리거나 분향할 수 있다.", "기도 후에 준비된 가지에 성수를 뿌리거나 분향할 수 있습니다."],
  ["축복된 성지를 나누어주고 아래의 말로 순행을 시작한다. 순행 시에 적당한 성가나 시편 118:1-2, 19-29을 노래할 수 있다.",
    "축복된 성지를 나누어주고 아래의 말로 순행을 시작합니다. 순행 시에 적당한 성가나 시편 118:1-2, 19-29을 노래할 수 있습니다."],
  ["성당 문에 이르면 순행을 멈추고 다음 기도를 한다.", "성당 문에 이르면 순행을 멈추고 다음 기도를 합니다."],
  ["입당성가를 부르고 본기도로 성찬례를 시작한다. 축복된 성지는 집에 있는 십자가에 걸어놓았다가 다음 해 사순절 전 주일에 성당으로 가져온다. 수난복음 낭독은 통상적인 인사와 응답은 생략하고 바로 “우리 주 예수 그리스도의 수난복음입니다.” 하는 말로 시작한다. 교회 전통에 따라 회중은 수난복음 때에 서서 들으며, 예수께서 십자가에서 돌아가시는 장면에서는 모두 무릎을 꿇는다. 또는 수난복음 때에 모두 앉아서 들을 수 있으며, 예수께서 십자가를 지고 가시는 장면부터 모두 일어선다.",
    "입당성가를 부르고 본기도로 성찬례를 시작합니다. 축복된 성지는 집에 있는 십자가에 걸어놓았다가 다음 해 사순절 전 주일에 성당으로 가져옵니다. 수난복음 낭독은 통상적인 인사와 응답은 생략하고 바로 “우리 주 예수 그리스도의 수난복음입니다.” 하는 말로 시작합니다. 교회 전통에 따라 회중은 수난복음 때에 서서 들으며, 예수께서 십자가에서 돌아가시는 장면에서는 모두 무릎을 꿇습니다. 또는 수난복음 때에 모두 앉아서 들을 수 있으며, 예수께서 십자가를 지고 가시는 장면부터 모두 일어섭니다."],
  ["이 날과 다음 날은 성당 안에서 하는 모든 성사는 중지한다. 제대는 촛대, 제대보를 모두 치운 채 둔다. 입당예절 없이 집전자는 말 없이 입장하여 제단 앞에 엎드리거나 꿇어앉아 잠시 묵상한 후에 본기도로 예식을 시작한다.",
    "이 날과 다음 날은 성당 안에서 하는 모든 성사는 중지합니다. 제대는 촛대, 제대보를 모두 치운 채 둡니다. 입당예절 없이 집전자는 말 없이 입장하여 제단 앞에 엎드리거나 꿇어앉아 잠시 묵상한 후에 본기도로 예식을 시작합니다."],
  ["수난복음 전후에는 통상적인 응답을 생략하고 “우리 주 예수 그리스도의 수난복음입니다.”라는 말로 시작한다. 요한복음을 읽을 때는 19장 16절까지는 회중은 앉아서 듣다가 17절에서 모두 일어선다. 설교 후에 집전자는 제단 앞에 꿇어앉아서 장엄기도를 인도한다.",
    "수난복음 전후에는 통상적인 응답을 생략하고 “우리 주 예수 그리스도의 수난복음입니다.”라는 말로 시작합니다. 요한복음을 읽을 때는 19장 16절까지는 회중은 앉아서 듣다가 17절에서 모두 일어섭니다. 설교 후에 집전자는 제단 앞에 꿇어앉아서 장엄기도를 인도합니다."],
  ["신자들은 무릎을 꿇는다. 이 기도는 부제나 다른 지정된 사람이 인도하며 집전자는 처음 도입부와 침묵 다음에 오는 본기도만 한다.",
    "신자들은 무릎을 꿇습니다. 이 기도는 부제나 다른 지정된 사람이 인도하며 집전자는 처음 도입부와 침묵 다음에 오는 본기도만 합니다."],
  ["여기에서 잠시 침묵한다.", "여기에서 잠시 침묵합니다."],
  ["집전자는 복사와 함께 경배용 십자가를 들고 제단 앞으로 나오면서 회중을 향하여 세 번 십자가를 들고 말한다. 아래 응답을 하면서 집전자가 십자가를 높이 들면 모든 회중이 함께 경배하며 잠시 묵상한다.",
    "집전자는 복사와 함께 경배용 십자가를 들고 제단 앞으로 나오면서 회중을 향하여 세 번 십자가를 들고 말합니다. 아래 응답을 하면서 집전자가 십자가를 높이 들면 모든 회중이 함께 경배하며 잠시 묵상합니다."],
  ["십자가를 영성체하는 곳으로 옮겨 회중이 경배할 수 있는 곳에 두고 집전자가 먼저 경배하면 회중은 차례로 나와 경배한다. 십자가 경배를 하는 동안 성가대는 아래 책망가나 십자가 찬가를 노래한다. 또는 선창자와 회중이 교독한 후에 십자가 경배를 할 수 있다. 경배하는 동안 연주나 성가를 할 수 있다.",
    "십자가를 영성체하는 곳으로 옮겨 회중이 경배할 수 있는 곳에 두고 집전자가 먼저 경배하면 회중은 차례로 나와 경배합니다. 십자가 경배를 하는 동안 성가대는 아래 책망가나 십자가 찬가를 노래합니다. 또는 선창자와 회중이 교독한 후에 십자가 경배를 할 수 있습니다. 경배하는 동안 연주나 성가를 할 수 있습니다."],
  ["이하 같은 후렴으로 응답한다.", "이하 같은 후렴으로 응답합니다."],
  ["경배가 끝나면 경배한 십자가는 적절한 장소에 둔다. 제대에 촛대를 올려 놓고 촛불을 켠다. 그리고 성체포를 펴고 성체를 모셔온다.",
    "경배가 끝나면 경배한 십자가는 적절한 장소에 둡니다. 제대에 촛대를 올려 놓고 촛불을 켭니다. 그리고 성체포를 펴고 성체를 모셔옵니다."],
  ["이제 전날 축성된 성체만 분배한다.", "이제 전날 축성된 성체만 분배합니다."],
  ["영성체가 끝나면 아래의 기도로 수난예식을 마치고 집전자는 조용히 퇴장한다.", "영성체가 끝나면 아래의 기도로 수난예식을 마치고 집전자는 조용히 퇴장합니다."],
  ["예식이 끝난 후 십자가와 촛대, 제대보를 모두 치운다. 제단 십자가를 가렸다면 부활밤 예식 전에는 벗겨야 한다.", "예식이 끝난 후 십자가와 촛대, 제대보를 모두 치웁니다. 제단 십자가를 가렸다면 부활밤 예식 전에는 벗겨야 합니다."],
  ["성당의 불을 다 끈 후에 성당 입구에서 예식을 시작한다. 사제는 백색 예복을 입는다. 빛의 예식을 위하여 새 불 화로, 유향, 성수와 부활초를 준비하고, 회중에게는 작은 초를 미리 나누어준다. 모두 일어선다.",
    "성당의 불을 다 끈 후에 성당 입구에서 예식을 시작합니다. 사제는 백색 예복을 입습니다. 빛의 예식을 위하여 새 불 화로, 유향, 성수와 부활초를 준비하고, 회중에게는 작은 초를 미리 나누어줍니다. 모두 일어섭니다."],
  ["집전자는 다음 기도로 새 불을 축복한다.", "집전자는 다음 기도로 새 불을 축복합니다."],
  ["집전자는 새 불에 분향할 수 있다.", "집전자는 새 불에 분향할 수 있습니다."],
  ["집전자는 5개의 유향못을 축복한 후에 성수를 뿌린다. 다음과 같은 순서로 유향못을 부활초의 표시된 곳에 꽂으며 말한다.", "집전자는 5개의 유향못을 축복한 후에 성수를 뿌립니다. 다음과 같은 순서로 유향못을 부활초의 표시된 곳에 꽂으며 말합니다."],
  ["새 불에서 불을 붙여 부활초를 켜면서 말한다.", "새 불에서 불을 붙여 부활초를 켜면서 말합니다."],
  ["부활초를 아래의 기도로 축복한다.", "부활초를 아래의 기도로 축복합니다."],
  ["이제 부활초를 앞세우고 집전자와 복사들은 성당 안으로 순행한다. 부제가 성당 입구와 중앙, 그리고 제단 앞에서 부활초를 높이 들면서 아래의 말을 하거나 노래하면 회중은 부활초를 향하여 예를 드린다.",
    "이제 부활초를 앞세우고 집전자와 복사들은 성당 안으로 순행합니다. 부제가 성당 입구와 중앙, 그리고 제단 앞에서 부활초를 높이 들면서 아래의 말을 하거나 노래하면 회중은 부활초를 향하여 예를 드립니다."],
  ["응답 후에 회중은 부활초에서 불을 옮겨 붙인다.", "응답 후에 회중은 부활초에서 불을 옮겨 붙입니다."],
  ["제단에 이르러서 부활초를 촛대에 꽂는다. 부제는 부활촛대를 돌면서 분향한 후에 그 옆에서 아래 부활찬송을 한다. 선창자가 부활찬송을 한다면 인사와 계응은 부제가 한다.",
    "제단에 이르러서 부활초를 촛대에 꽂습니다. 부제는 부활촛대를 돌면서 분향한 후에 그 옆에서 아래 부활찬송을 합니다. 선창자가 부활찬송을 한다면 인사와 계응은 부제가 합니다."],
  ["부활찬송이 끝나면, 회중은 들고 있는 촛불을 끈다.", "부활찬송이 끝나면, 회중은 들고 있는 촛불을 끕니다."],
  ["집전자는 성서 낭독에 앞서 다음과 같이 말한다.", "집전자는 성서 낭독에 앞서 다음과 같이 말합니다."],
  ["모두 자리에 앉는다. 다음 성서 중에 출애굽기를 포함하여 3개 이상을 읽는다. 낭독 후에는 통상적인 방법으로 응답한다. 각 말씀에 따르는 본기도를 드리기 전에 잠시 침묵을 지킨다.",
    "모두 자리에 앉습니다. 다음 성서 중에 출애굽기를 포함하여 3개 이상을 읽습니다. 낭독 후에는 통상적인 방법으로 응답합니다. 각 말씀에 따르는 본기도를 드리기 전에 잠시 침묵을 지킵니다."],
  ["여기에서 모두 일어서고 부활초에서 제대초에 불을 붙인다. 그리고 성당의 모든 등을 켠 후 영광송을 시작한다. 이때 성당의 모든 종을 칠 수 있다.",
    "여기에서 모두 일어서고 부활초에서 제대초에 불을 붙입니다. 그리고 성당의 모든 등을 켠 후 영광송을 시작합니다. 이때 성당의 모든 종을 칠 수 있습니다."],
  ["통상적인 방법으로 복음환호송을 한 후에 복음을 낭독하고 설교를 한다.", "통상적인 방법으로 복음환호송을 한 후에 복음을 낭독하고 설교를 합니다."],
  ["설교 후에 세례언약을 갱신한다. 세례식을 할 경우 회중은 아래 세례언약을 세례후보자와 함께 함으로써 서약갱신을 대신할 수 있다. 모두 일어서고 집전자는 아래와 같이 말한다.",
    "설교 후에 세례언약을 갱신합니다. 세례식을 할 경우 회중은 아래 세례언약을 세례후보자와 함께 함으로써 서약갱신을 대신할 수 있습니다. 모두 일어서고 집전자는 아래와 같이 말합니다."],
  ["집전자는 회중에게 성수를 뿌린다. 견진성사가 있을 경우, 언약 문답은 세례식에서 같이 하고 견진성사에서는 생략한다.", "집전자는 회중에게 성수를 뿌립니다. 견진성사가 있을 경우, 언약 문답은 세례식에서 같이 하고 견진성사에서는 생략합니다."],
  // 여러 가지 연도(219-227쪽): 대연도와 참회연도 머리의 안내. 참회연도의 안내는 재의 예식(114쪽)에도 같은 글이다
  ["대연도(大連禱)는 탄원기도라고도 하며 사순절기 동안 정심기도와 죄의 고백 대신 할 수 있다. 대연도를 하면 개회기도, 죄의 고백, 교회와 세상을 위한 기도를 생략한다. 집전자와 봉사자들은 제단 앞에 무릎을 꿇고, 회중은 모두 무릎을 꿇거나 선다.",
    "대연도(大連禱)는 탄원기도라고도 하며 사순절기 동안 정심기도와 죄의 고백 대신 할 수 있습니다. 대연도를 하면 개회기도, 죄의 고백, 교회와 세상을 위한 기도를 생략합니다. 집전자와 봉사자들은 제단 앞에 무릎을 꿇고, 회중은 모두 무릎을 꿇거나 섭니다."],
  ["사순절이나 참회의 절기에 죄의 고백 대신에 할 수 있다.", "사순절이나 참회의 절기에 죄의 고백 대신에 할 수 있습니다."],
]);

/**
 * 특정문의 부분마다 칩의 주소 이름(ADR-086 §1, §5). 칩은 1형식에 글이 인쇄되지 않은 자리(복음환호송, 감사서문 특송)에만 있다. 인쇄된 기본 글이
 * 있는 부분(권고문, 평화의 인사 서문, 예물기도, 영성체후기도, 축복문)은 특정문이 대신하지 않아 칩이 없다(사용자 결정 2026-12-16).
 * @type {Readonly<Partial<Record<EucharistProperPartId, "alleluia" | "preface">>>}
 */
const EUCHARIST_PROPER_PARAM = { gospel_acclamation: "alleluia", preface: "preface" };
/** 고르는 묶음마다 칩의 주소 이름과 스크린 리더에 들리는 이름. */
const EUCHARIST_GROUP_PICK = /** @type {const} */ ({
  creed: { param: "creed", name: "신앙고백" },
  intercession: { param: "intercession", name: "교회와 세상을 위한 기도" },
  prayer: { param: "ep", name: "성찬기도" },
  veneration: { param: "veneration", name: "십자가 경배" },
});
/**
 * 2형식의 고르는 자리(`slot`)가 1형식의 어느 묶음에서 글을 가져오는가. 칩의 첫째는 「하지 않음」이다(ADR-086 §3). 데이터의 자리 `kyrie`와 `sanctus`는
 * 싣지 않는다. 2형식에 인쇄되지 않았다(사용자 결정 2026-12-16).
 */
const EUCHARIST_FORM2_OPTIONAL = /** @type {const} */ ({ creed: "creed" });
const EUCHARIST_NONE = "하지 않음";
/** 복음서의 책 id → 「성 (   )이/가 전한 거룩한 복음입니다」에 넣는 이름. */
const EUCHARIST_EVANGELIST = /** @type {Readonly<Record<string, string>>} */ ({ matt: "마태오", mark: "마르코", luke: "루가", john: "요한" });
const EUCHARIST_GOSPEL_BLANK = /성 \(\s*\)이\/가/;
/** 독서를 알리는 인쇄된 틀(「1독서는 (   )의 말씀입니다.」, 2형식 「1(2)독서는 …」). */
const EUCHARIST_ANNOUNCE = /^\d+(\(\d+\))?독서는 \(\s*\)의 말씀입니다\.?$/;
/** 사순절 복음환호송의 회중 응답(282쪽 「사순절에는 회중 응답으로 ‘알렐루야’를 쓰지 않고 …」). */
const EUCHARIST_LENT_RESPONSE = "그리스도여, 찬미와 영광 받으소서.";
const EUCHARIST_ALLELUIA = /^알렐루야, 알렐루야\.?$/;
/** 두 응답이 함께 인쇄된 줄(「알렐루야, 알렐루야. (또는 그리스도여, 찬미와 영광 받으소서.)」). 괄호 앞이 알렐루야다. */
const EUCHARIST_ALLELUIA_OR = /^(알렐루야, 알렐루야\.?)\s*\(또는 [^()]*\)$/;

/**
 * 특별절기 예식이 일반 예식문과 이어지는 규칙(설계 §6-2, 110-146쪽의 안내). 예식 id(데이터 `special`의 `id`)마다 하나다. 소제목은 이름으로
 * 찾고, 한자, 괄호, 영어 이름, 띄어쓰기는 견주지 않는다(`eucharistKey`. 1형식 「정심(淨心)기도」, 2형식 「영성체후기도」와 1형식 「영성체후 기도」).
 * - `before`: 예식을 개회예식 앞에 싣는다(일반 예식문은 `startAt`부터).
 * - `startAt`: 일반 예식문을 이어 가는 소제목. 그 앞의 소제목은 싣지 않는다.
 * - `omit`: 일반 예식문에서 빼는 소제목. 2형식의 고르는 자리(기원송가, 신앙고백)도 그 이름의 소제목으로 보고 뺀다.
 * - `insertAfter`: 일반 예식문의 소제목 뒤에 넣는 예식의 소제목들.
 * - `endAfter`: 일반 예식문이 끝나는 소제목(그 뒤에 넣는 예식의 소제목은 싣는다).
 * - `only`: 이 예식만 싣는다. 형식 칩을 두지 않는다.
 * - `propers`: 특정문처럼 쓰는 예식의 부(부활밤 145-146쪽 「성찬의 전례」). 그 부는 따로 싣지 않는다. 1형식은 인쇄된 `replace` 자리에,
 *   2형식은 `EUCHARIST_FORM2_PROPER_PLACES`의 자리에 넣는다(ADR-086 §7 「고른 형식의 성찬의 전례가 … 특정문처럼 넣어 이어진다」).
 * - `readings`: 예식에 인쇄된 성서독서 표를 그날의 독서로 채운다. `plain`은 복음 본문만(앞에 수난복음의 말, `passionGospel`), `rite`는
 *   1형식 복음서의 글과 함께 싣는다. 없으면 표를 싣지 않는다(일반 예식문의 말씀의 전례가 맡는다).
 * - `numbered`: false면 예식의 성서독서 표 자리의 독서에 번호를 붙여 알리는 말(「1독서는 (   )의 말씀입니다.」)을 싣지 않는다. 부활밤은
 *   구약 독서 일곱 뒤의 서신이라 번호가 맞지 않고, 기도서는 알리는 말을 따로 적지 않았다(141-142쪽). 응답은 통상대로 싣는다.
 * - `passionGospel`: 복음은 수난복음이다. 통상적인 인사, 알리는 말, 응답 대신 † 「우리 주 예수 그리스도의 수난복음입니다.」로 시작한다
 *   (성지주일 119쪽, 성 금요일 125쪽 「수난복음 … 통상적인 인사와 응답은 생략하고 … “우리 주 예수 그리스도의 수난복음입니다.” 하는 말로
 *   시작한다」). 성지주일은 일반 예식문의 복음서 소제목에, 성 금요일은 예식의 성서독서 표 자리에 적용한다.
 * - `gloria`: 이 소제목 아래에 1형식의 영광송을 싣는다(부활밤 141쪽 「영광송을 시작한다」).
 * - `easter`: 부활절기로 본다(부활밤의 알렐루야 파송).
 * - `noPsalmGloria`: 그날의 시편(`eupsalm`) 끝에 영광송을 싣지 않는다(`gloria: false`). 120쪽 「이제부터 부활밤 예식 전까지 시편 끝에 하는 송영은
 *   생략한다」라 성 목요일과 성 금요일이다. 이 예식들에 절로 인쇄된 시편(시편 22편, 책망가)에는 송영이 인쇄되지 않았다.
 * @type {Readonly<Record<string, {
 *   before?: boolean, startAt?: string, omit?: string[], insertAfter?: Record<string, string[]>, endAfter?: string, only?: boolean,
 *   propers?: string, readings?: "plain" | "rite", numbered?: boolean, passionGospel?: boolean, gloria?: string, easter?: boolean,
 *   noPsalmGloria?: boolean,
 * }>>}
 */
const SPECIAL_JOINS = {
  // 111쪽 「이제 입당성가로 성찬례를 시작한다.」
  candlemas: { before: true, startAt: "입당" },
  // 112쪽 「개회예식에서 죄의 고백은 생략한다」, 「설교 후에 재의 예식을 시작한다」, 115쪽 「교회와 세상을 위한 기도를 생략하고 평화의 인사로」
  "ash-wednesday": { omit: ["죄의 고백", "신앙고백", "교회와 세상을 위한 기도"], insertAfter: { 설교: ["재 축복", "참회연도"] } },
  // 119쪽 「입당성가를 부르고 본기도로 성찬례를 시작한다.」
  "palm-sunday": { before: true, startAt: "오늘의 본기도", passionGospel: true },
  // 120쪽 「신앙고백, 평화의 인사와 축복기도는 생략한다」, 「세족례를 지킨다면 설교 후에」, 121쪽 「영성체후기도 후에 … 묵상으로 예식을 마친다」.
  // 120쪽 「이제부터 부활밤 예식 전까지 시편 끝에 하는 송영은 생략한다」
  "maundy-thursday": {
    omit: ["신앙고백", "평화의 인사", "축복기도"], insertAfter: { 설교: ["세족례"], 영성체후기도: ["제대보 걷음", "성체보존"] }, endAfter: "영성체후기도",
    noPsalmGloria: true,
  },
  // 125쪽. 시편의 송영은 성 목요일의 120쪽 안내대로 생략한다
  "good-friday": { only: true, readings: "plain", passionGospel: true, noPsalmGloria: true },
  // 145쪽 「성찬의 전례는 평화의 인사로 계속한다.」
  "easter-vigil": {
    before: true, startAt: "평화의 인사", propers: "성찬의 전례", readings: "rite", numbered: false, gloria: "영광송", easter: true,
  },
};
/** 부활밤 성찬의 전례(145-146쪽)의 소제목 → 특정문의 부분. */
const SPECIAL_PROPER_PART = /** @type {Readonly<Record<string, EucharistProperPartId>>} */ ({
  평화의인사서문: "peace", 예물기도: "offertory", 감사서문특송: "preface", 영성체후기도: "postcommunion", 축복문: "blessing",
});
/**
 * 2형식에서 특별절기 예식의 특정문(`propers`, 부활밤 145-146쪽)이 들어가는 자리. 2형식(277-281쪽)에는 1형식의 `replace`가 없어 소제목과
 * 그 소제목의 몇째 † 단락(0부터)인지로 정한다. 감사서문 특송은 고른 1형식 1-3양식의 자리(`preface`)에만 들어가고, 5양식은 4양식처럼 제 감사를
 * 그대로 둔다. 파송은 2형식에 인쇄된 한 가지 그대로다(알렐루야를 더하지 않는다).
 * @type {Readonly<Record<string, { part: "peace" | "offertory" | "postcommunion" | "blessing", nth: number }>>}
 */
const EUCHARIST_FORM2_PROPER_PLACES = {
  // 277쪽 「그리스도는 우리의 평화이시니, …」 → 평화의 인사 서문
  평화의인사: { part: "peace", nth: 0 },
  // 277쪽 「기도합시다. 주님의 은혜로 …」 → 예물기도. 「기도합시다.」는 남긴다(1형식의 바꿈과 같다)
  봉헌준비: { part: "offertory", nth: 0 },
  // 280쪽 「기도합시다. 전능하신 하느님, …」 → 영성체후기도. 「기도합시다.」와 끝의 「아멘」은 남긴다
  영성체후기도: { part: "postcommunion", nth: 0 },
  // 281쪽 둘째 † 「하느님의 무한하신 평화가 …」 → 축복문(첫째 †는 「주님께서 여러분과 함께」)
  축복기도: { part: "blessing", nth: 1 },
};
/** 수난복음을 알리는 말(119쪽, 125쪽의 안내에 인쇄된 글). */
const EUCHARIST_PASSION_ANNOUNCE = "우리 주 예수 그리스도의 수난복음입니다.";
/** 2형식의 고르는 자리가 1형식의 어느 소제목에 해당하는가(`omit`이 함께 뺀다). */
const EUCHARIST_OPTIONAL_SECTION = /** @type {Readonly<Record<string, string>>} */ ({ creed: "신앙고백" });
/** 해의 안내(성지주일 117-118쪽의 「가해」 등). 주일 주기 A, B, C의 차례다. */
const EUCHARIST_YEAR_LABELS = ["가해", "나해", "다해"];
/**
 * 부활밤 구약 독서 일곱(138-141쪽)의 장절. 데이터의 `lesson`은 인쇄된 출처(「창세기 1:1-2:4상」)만 있어 본문을 읽을 장절을 여기에 둔다.
 * 출처와 같은 절을 덮는지는 실데이터 유닛이 본다(`vigil lesson refs cover the printed sources`).
 * @type {Readonly<Record<number, { bookId: string, refs: Array<{ chapter: number, verseSpec: string }> }>>}
 */
const VIGIL_LESSON_REFS = {
  1: { bookId: "gen", refs: [{ chapter: 1, verseSpec: "1-31" }, { chapter: 2, verseSpec: "1-3,4a" }] },
  2: { bookId: "gen", refs: [{ chapter: 7, verseSpec: "1-5,11-18" }, { chapter: 8, verseSpec: "6-18" }, { chapter: 9, verseSpec: "8-13" }] },
  3: { bookId: "gen", refs: [{ chapter: 22, verseSpec: "1-18" }] },
  4: { bookId: "exod", refs: [{ chapter: 14, verseSpec: "10-31" }, { chapter: 15, verseSpec: "20-21" }] },
  5: { bookId: "isa", refs: [{ chapter: 55, verseSpec: "1-11" }] },
  6: { bookId: "ezek", refs: [{ chapter: 37, verseSpec: "1-14" }] },
  7: { bookId: "zeph", refs: [{ chapter: 3, verseSpec: "14-20" }] },
};

/**
 * 성지 축복의 복음(117-118쪽). 예식에 인쇄된 해마다의 장절이고, 차례는 주일 주기 A, B, C(가해, 나해, 다해)다. 인쇄된 본문 대신 이 장절의 성경 본문을
 * 전례독서의 독서처럼 싣는다(사용자 결정 2026-12-16). 인쇄된 장절과 같은지는 실데이터 유닛이 본다(`palm gospel refs match the printed refs`).
 * @type {ReadonlyArray<ReadingSlot>}
 */
const PALM_GOSPEL_REFS = [
  { slot: "gospel", bookId: "matt", refs: [{ chapter: 21, verseSpec: "1-11" }], label: "마태 21:1-11" },
  { slot: "gospel", bookId: "mark", refs: [{ chapter: 11, verseSpec: "1-11" }], label: "마르 11:1-11" },
  { slot: "gospel", bookId: "luke", refs: [{ chapter: 19, verseSpec: "28-40" }], label: "루가 19:28-40" },
];

/**
 * 소제목을 견주는 열쇠. 괄호, 한자, 영어 이름, 앞 번호, 띄어쓰기를 뗀다(「정심(淨心)기도」 → 「정심기도」, 「1. 대연도(Great Litany)」 → 「대연도」).
 * @param {string | null | undefined} title
 */
function eucharistKey(title) {
  return String(title || "").replace(/\([^()]*\)/g, "").replace(/[\u3400-\u9fff\uf900-\ufaff]/g, "").replace(/\s+[A-Za-z].*$/, "")
    .replace(/^\d+\.\s*/, "").replace(/\s+/g, "");
}

/**
 * 주소의 값(1부터)이 `count`개 가운데 하나면 그 차례(0부터), 아니면 null.
 * @param {number | undefined} value @param {number} count @returns {number | null}
 */
function eucharistPickIndex(value, count) {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= count ? value - 1 : null;
}

/**
 * 고르는 묶음의 칩 글자. 인쇄된 제목에서 영어 이름, 「성찬기도 」, 한자를 뗀다(「기리에 Kyrie Eleison」 → 「기리에」, 「성찬기도 1양식」 → 「1양식」,
 * 「책망가(責望歌)」 → 「책망가」). 한자와 라틴어 이름을 괄호에 넣은 제목(데이터 2026-12-16 뒤, 「기리에(Kyrie Eleison)」)은 괄호째 뗀다.
 * @param {string} title
 */
function eucharistChipTitle(title) {
  return title.replace(/^성찬기도\s+/, "").replace(/\s*\((?:[\u3400-\u9fff\uf900-\ufaff]+|[A-Za-z][^()]*)\)/g, "")
    .replace(/\s+[A-Za-z].*$/, "").replace(/[\u3400-\u9fff\uf900-\ufaff]/g, "");
}

/**
 * 칩 하나. `refs`는 성무일과의 칩과 같은 모양(본문을 따로 읽지 않아 모두 null)이다.
 * @param {EucharistPickParam} param @param {string} name @param {string[]} titles @param {number} selected @param {number} initial
 * @param {number[]} [values]  칩마다 주소에 적는 값. 차례 + 1과 다를 때만 준다
 * @param {string[]} [labels]  칩마다 스크린 리더에 들리는 이름. 칩의 글자가 번호뿐일 때 준다(부활밤 구약 독서 「1) 천지창조」)
 * @returns {RiteBlock}
 */
function eucharistChoice(param, name, titles, selected, initial, values, labels) {
  return {
    kind: "choice", param, name, titles, selected, refs: titles.map(() => null), initial, ...(values ? { values } : {}), ...(labels ? { labels } : {}),
  };
}

/**
 * 조립에 쓰는 그날의 값. `set`은 그날의 특정문(부활밤은 그 예식의 성찬의 전례로 만든 특정문), `special`은 그날의 특별절기 예식이다.
 * `ownPropers`면 그 특정문이 특별절기 예식에 인쇄된 글이라(부활밤 145-146쪽) 인쇄된 기본 글을 대신한다. 아니면 그날의 특정문은 글이 인쇄되지 않은
 * 자리(복음환호송, 감사서문 특송)만 채운다(ADR-086 §5, 사용자 결정 2026-12-16). `form2Propers`면 2형식에도 그 예식의 특정문을 넣는다
 * (`EUCHARIST_FORM2_PROPER_PLACES`, 부활밤).
 * @typedef {{
 *   doc: EucharistRiteDoc, form: 1 | 2, form1: EucharistRite, readings: EucharistReadings, picks: EucharistPicks,
 *   defaults: EucharistDefaults, set: { parts: EucharistProperSet["parts"] } | null, special: EucharistSpecialRite | null, cycle: number,
 *   ownPropers: boolean, form2Propers: boolean,
 * }} EucharistContext
 */
/**
 * 그날 싣는 소제목 하나. `special`이면 특별절기 예식이나 연도의 소제목이다. `blocks`면 그 블록을 그대로 싣는다(대연도 칩).
 * `source`는 예식문에 인쇄된 소제목이다(일반 예식문의 처음을 싣는가를 본다).
 * @typedef {{ title: string | null, items: EucharistEntry[], special?: boolean, blocks?: RiteBlock[], source?: object }} EucharistPlanSection
 */
/** @typedef {{ title: string | null, sections: EucharistPlanSection[] }} EucharistPlanPart */

/**
 * 그날 특정문이 그 부분을 생략하라고 적었는가. 글 없이 안내만 있는 부분이다(성찬제정일의 평화의 인사와 축복기도, 290, 291쪽 「성찬제정일 전례에서는
 * 평화의 인사를 생략한다」, 「…축복기도가 없다」. 120쪽 「신앙고백, 평화의 인사와 축복기도는 생략한다」와 같다). 특정문이 없거나 그 부분이 없으면
 * 생략하지 않고 인쇄된 기본 글을 싣는다. 명시적인 생략만 뺀다(사용자 결정 2026-12-16).
 * @param {EucharistContext} c @param {EucharistProperPartId} id
 */
function eucharistProperMissing(c, id) {
  const part = c.set ? c.set.parts[id] : undefined;
  return !!part && !(part.items || []).length && !(part.options || []).length && !!(part.rubrics || []).length;
}

/**
 * 그날 특정문의 한 부분. 선택지가 둘 이상이면 칩(처음은 1)과 고른 것의 글이다. 복음환호송은 사순절이면 회중 응답을 바꾸고, 두 응답이 함께
 * 인쇄된 줄은 그날의 것 하나만 싣는다(282쪽). `replaced`는 이 글이 대신하는 인쇄된 단락이다. 말하는 사람과 기호를 넘겨받고, 그 첫 줄이
 * 「기도합시다.」면 그 줄을 남긴다(봉헌 준비). 그 끝 줄이 「아멘」으로 끝나고 새 글은 그렇지 않으면 끝에 「아멘」을 남긴다(2형식 영성체후기도
 * 280쪽은 회중의 「아멘」을 따로 두지 않고 기도 끝에 붙여 인쇄했다). 거꾸로 대신하는 단락이 「아멘」 없이 끝나고 새 글이 「아멘」으로
 * 끝나면 새 글의 「아멘」을 뺀다. 그 단락 뒤에 회중의 ⦿ 아멘이 따로 인쇄되어 있다(부활밤 예물기도 145쪽, 사용자 결정 2026-12-16).
 * @param {EucharistContext} c @param {EucharistProperPartId} id @param {EucharistItem | null} replaced
 * @returns {RiteBlock[] | null}  특정문이 없으면 null(인쇄된 글을 싣는다)
 */
function eucharistProperBlocks(c, id, replaced) {
  const part = c.set ? c.set.parts[id] : undefined;
  if (!part) return null;
  /** @type {RiteBlock[]} */
  const out = [];
  const options = part.options || [];
  /** @type {EucharistItem[]} */
  let items = [...(part.items || [])];
  const param = EUCHARIST_PROPER_PARAM[id];
  if (options.length > 1 && param) {
    const selected = eucharistPickIndex(c.picks[param], options.length) ?? 0;
    out.push(eucharistChoice(param, part.title, options.map((o) => o.label || String(o.n)), selected, 0));
    items = items.concat(options[selected].items);
  } else if (options.length >= 1) {
    items = items.concat(options[0].items);
  }
  if (id === "gospel_acclamation") {
    const lent = c.defaults.lent ? part.lent_response || EUCHARIST_LENT_RESPONSE : null;
    items = items.map((it) => (it.lines ? {
      ...it,
      lines: it.lines.map((line) => {
        const both = EUCHARIST_ALLELUIA_OR.exec(line);
        if (both) return lent || both[1];
        return lent && EUCHARIST_ALLELUIA.test(line) ? lent : line;
      }),
    } : it));
  }
  const first = items.findIndex((it) => it.type === "text");
  if (replaced && first >= 0) {
    const it = items[first];
    const old = replaced.lines || [];
    const keep = old[0] === "기도합시다." ? ["기도합시다."] : [];
    const lines = [...keep, ...(it.lines || [])];
    const oldAmen = /\s아멘\.?$/.test(old[old.length - 1] || "");
    const last = lines.length ? lines[lines.length - 1] : "";
    if (oldAmen && lines.length && !/아멘\.?$/.test(last)) {
      lines[lines.length - 1] = `${last} 아멘`;
    } else if (!oldAmen && /\s아멘\.?$/.test(last)) {
      lines[lines.length - 1] = last.replace(/\s아멘\.?$/, "");
    }
    items[first] = {
      ...it, role: it.role || replaced.role, mark: it.mark || replaced.mark, lines,
      ...(replaced.blank_before ? { blank_before: true } : {}),
    };
  }
  for (const it of items) out.push(...riteLineBlocks(it, false, EUCHARIST_RUBRIC_TEXT));
  return out;
}

/**
 * 1형식의 고르는 묶음에서 한 선택지의 글(2형식의 고르는 자리 `creed`와 부활밤의 영광송이 쓴다).
 * @param {EucharistContext} c @param {"kyrie" | "creed"} group
 * @returns {{ section: string, options: EucharistGroup["options"] } | null}
 */
function eucharistForm1Group(c, group) {
  for (const part of c.form1.parts) {
    for (const section of part.sections) {
      const g = section.items.find((it) => it.type === "group" && it.group === group);
      if (g && g.type === "group") return { section: section.title, options: g.options };
    }
  }
  return null;
}

/**
 * 1형식의 성찬기도 양식들(2형식이 1-4양식을 고를 때와 기념환호송, 거룩하시다의 글).
 * @param {EucharistContext} c @returns {EucharistGroup["options"]}
 */
function eucharistForm1Prayers(c) {
  for (const part of c.form1.parts) {
    for (const section of part.sections) {
      const g = section.items.find((it) => it.type === "group" && it.group === "prayer");
      if (g && g.type === "group") return g.options;
    }
  }
  return [];
}

/**
 * 고르는 묶음 하나(기원송가, 신앙고백, 교회와 세상을 위한 기도, 성찬기도). 선택지가 하나면 칩 없이 그 글이다.
 * - 2형식의 성찬기도는 칩이 1형식의 1-4양식과 5양식의 차례이고 처음 값은 5양식이다. 주소의 값은 양식 번호다(ADR-086 §3, 사용자 결정 2026-12-16).
 * - 1형식의 기원송가는 칩 없이 그날의 처음 값(`eucharistDefaults`의 `kyrie`) 하나를 싣고, 칩 자리에 그 기원송가의 제목을 소제목으로 단다(성찬기도의
 *   「거룩하시다」 소제목과 같은 모양, 사용자 결정 2026-12-16). 주소의 `kyrie`는 읽지 않는다.
 * @param {EucharistContext} c @param {EucharistGroup} g @returns {RiteBlock[]}
 */
function eucharistGroupBlocks(c, g) {
  if (g.group === "prayer" && c.form === 2) {
    const prayers = eucharistForm1Prayers(c);
    const own = g.options[0];
    const options = [...prayers, own];
    const titles = options.map((o) => eucharistChipTitle(o.title));
    const initial = prayers.length;
    const selected = eucharistPickIndex(c.picks.ep, prayers.length) ?? initial;
    const values = [...prayers.map((_, k) => k + 1), 5];
    return [eucharistChoice("ep", EUCHARIST_GROUP_PICK.prayer.name, titles, selected, initial, values), ...eucharistItemsBlocks(c, options[selected].items)];
  }
  if (g.group === "kyrie") {
    const chosen = g.options[Math.max(0, Math.min(c.defaults.kyrie - 1, g.options.length - 1))];
    if (!chosen) return [];
    return [{ kind: "section", title: chosen.title.replace(/^\d+[.)]\s*/, "") }, ...eucharistItemsBlocks(c, chosen.items)];
  }
  if (g.options.length === 1) return eucharistItemsBlocks(c, g.options[0].items);
  const { param, name } = EUCHARIST_GROUP_PICK[g.group];
  const initial = Math.min(g.group === "creed" ? c.defaults.creed - 1 : 0, g.options.length - 1);
  const selected = eucharistPickIndex(c.picks[param], g.options.length) ?? initial;
  return [
    eucharistChoice(param, name, g.options.map((o) => eucharistChipTitle(o.title)), selected, initial),
    ...eucharistItemsBlocks(c, g.options[selected].items),
  ];
}

/**
 * 2형식의 고르는 자리(신앙고백, ADR-086 §3). 1형식의 소제목을 두고 칩 「하지 않음」(처음)과 1형식에 인쇄된 것을 둔다. 주소의 값은 1형식 묶음의
 * 번호이고 「하지 않음」은 0이다. 기원송가와 거룩하시다의 자리는 싣지 않는다(사용자 결정 2026-12-16).
 * @param {EucharistContext} c @param {"creed"} name @returns {RiteBlock[]}
 */
function eucharistOptionalBlocks(c, name) {
  const found = eucharistForm1Group(c, EUCHARIST_FORM2_OPTIONAL[name]);
  if (!found) return [];
  const { param, name: label } = EUCHARIST_GROUP_PICK[name];
  const picked = eucharistPickIndex(c.picks[param], found.options.length);
  const selected = picked === null ? 0 : picked + 1;
  return [
    { kind: "section", title: found.section },
    eucharistChoice(param, label, [EUCHARIST_NONE, ...found.options.map((o) => eucharistChipTitle(o.title))], selected, 0,
      [0, ...found.options.map((_, k) => k + 1)]),
    ...(selected ? eucharistItemsBlocks(c, found.options[selected - 1].items) : []),
  ];
}

/**
 * 기념환호송 자리(성찬기도 3, 4양식). 칩 1양식(처음), 2양식과 고른 환호송의 글이다. 글은 1형식 성찬기도 1, 2양식에 인쇄된 것(`acclamation`)이다.
 * @param {EucharistContext} c @returns {RiteBlock[]}
 */
function eucharistAcclamationBlocks(c) {
  const printed = eucharistForm1Prayers(c).flatMap((o) => o.items)
    .filter((it) => it.type === "text" && typeof it.acclamation === "number");
  const numbers = [...new Set(printed.map((it) => /** @type {number} */ (/** @type {EucharistItem} */ (it).acclamation)))].sort((a, b) => a - b);
  if (!numbers.length) return [];
  const selected = eucharistPickIndex(c.picks.acclamation, numbers.length) ?? 0;
  const items = eucharistAcclamationGaps(/** @type {EucharistItem[]} */ (printed).filter((it) => it.acclamation === numbers[selected]));
  return [
    eucharistChoice("acclamation", "기념환호송", numbers.map((n) => `${n}양식`), selected, 0),
    ...items.flatMap((it) => riteLineBlocks(it, false, EUCHARIST_RUBRIC_TEXT)),
  ];
}

/**
 * 기념환호송을 계응처럼 띄운다(사용자 결정 2026-12-16). 환호송 번호(`acclamation`)가 같은 단락이 이어지는 동안 첫 단락은 앞에 단락이 있을 때만
 * 띄우고, 뒤의 단락(1양식의 † 「우리는 신앙의 신비를 선포합니다.」 뒤의 ⦿ 응답)은 붙인다. 인쇄된 빈 줄(259쪽은 ⦿ 앞에 빈 줄)과 일부러 다르다.
 * 데이터의 `blank_before`는 인쇄된 대로 두고 화면에서만 바꾼다. 성찬기도 1, 2양식에 인쇄된 자리와 3, 4양식의 칩 아래에 넣은 자리에 모두 쓴다.
 * @template {EucharistEntry} T @param {T[]} items @returns {T[]}
 */
function eucharistAcclamationGaps(items) {
  return items.map((it, k) => {
    if (it.type !== "text" || typeof it.acclamation !== "number") return it;
    const prev = items[k - 1];
    const gap = !!prev && prev.type === "text" && prev.acclamation !== it.acclamation;
    return gap === !!it.blank_before ? it : { ...it, blank_before: gap };
  });
}

/**
 * 복음사가의 이름과 조사(받침이 있으면 「이」, 없으면 「가」). 복음서가 아니면 null.
 * @param {EucharistContext} c @returns {{ name: string, subject: string } | null}
 */
function eucharistEvangelist(c) {
  const name = c.readings.gospel ? EUCHARIST_EVANGELIST[c.readings.gospel.bookId] : undefined;
  return name ? { name, subject: eucharistSubject(name) } : null;
}

/**
 * 인쇄된 단락의 차례를 블록으로. 채우는 자리(`slot`), 특정문이 대신하는 단락(`replace`), 고르는 묶음(`group`), 철(`when`)을 처리한다.
 * - 독서를 알리는 틀 바로 뒤가 독서 자리면 틀은 `eureading`의 `announce`로 옮긴다. 2형식의 `readings`는 1독서, 시편, 2독서를 차례로 내고
 *   독서마다 자리 뒤의 인쇄된 글(안내, 응답 두 줄)을 되풀이한다.
 * - 본기도 자리 바로 앞의 안내(「이제 본기도를 드린다」)는 인쇄된 대로 싣는다. 생략하라는 안내가 없다(사용자 결정 2026-12-16).
 * @param {EucharistContext} c @param {EucharistEntry[]} printedItems @returns {RiteBlock[]}
 */
function eucharistItemsBlocks(c, printedItems) {
  const items = eucharistAcclamationGaps(printedItems);
  /** @type {RiteBlock[]} */
  const out = [];
  const easter = c.defaults.easterDismissal;
  const evangelist = eucharistEvangelist(c);
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const next = items[i + 1];
    if ((it.type === "text" || it.type === "slot" || it.type === "option") && it.when && (it.when === "easter") !== easter) continue;
    if (it.type === "verse") {
      // 절로 인쇄된 시편과 송가(특별절기 예식)는 이어진 절을 한 덩이로
      const verses = [];
      for (; i < items.length; i++) {
        const v = items[i];
        if (v.type !== "verse") break;
        verses.push({ n: v.n || verses.length + 1, lines: v.lines || [] });
      }
      i--;
      out.push({ kind: "verses", verses });
    } else if (it.type === "lesson") {
      // 부활밤 구약 독서 일곱(138-141쪽)은 번호 칩으로 하나를 고른다(설계 §8의 1)
      /** @type {EucharistLesson[]} */
      const lessons = [];
      for (; i < items.length; i++) {
        const l = items[i];
        if (l.type !== "lesson") break;
        lessons.push(l);
      }
      i--;
      out.push(...eucharistLessonBlocks(c, lessons));
    } else if (it.type === "refs") {
      // 성서독서 표는 특별절기 예식의 조립(`eucharistSpecialBlocks`)이 그날의 독서로 바꾸거나 뺀다
    } else if (it.type === "heading") {
      out.push({ kind: "section", title: it.title });
    } else if (it.type === "group") {
      out.push(...eucharistGroupBlocks(c, it));
    } else if (it.type === "option") {
      out.push(...eucharistItemsBlocks(c, it.items));
    } else if (it.type === "slot") {
      const prev = items[i - 1];
      const announce = prev && prev.type === "text" && EUCHARIST_ANNOUNCE.test((prev.lines || [])[0] || "") ? /** @type {string[]} */ (prev.lines)[0] : null;
      if (it.name === "first" || it.name === "second") {
        if (c.readings[it.name]) out.push({ kind: "eureading", n: it.name === "first" ? 1 : 2, slot: it.name, announce });
      } else if (it.name === "readings") {
        // 2형식: 자리 뒤의 인쇄된 글(안내, 응답)은 독서마다 되풀이한다
        const after = items.slice(i + 1);
        const lessons = /** @type {const} */ (["first", "second"]).filter((s) => c.readings[s]);
        lessons.forEach((s, k) => {
          out.push({ kind: "eureading", n: k + 1, slot: s, announce });
          out.push(...eucharistItemsBlocks(c, after));
          if (k === 0 && c.readings.psalm) out.push({ kind: "eupsalm" });
        });
        break;
      } else if (it.name === "gospel") {
        if (c.readings.gospel) out.push({ kind: "eureading", n: 0, slot: "gospel", announce: null, ...(evangelist ? { evangelist: evangelist.name } : {}) });
      } else if (it.name === "collect") {
        out.push({ kind: "collect", rubric: null });
      } else if (it.name === "gospel_acclamation" || it.name === "preface") {
        // 2형식에서 고른 1형식 1-3양식의 특송 자리도 그날의 특송이다(그 양식에 인쇄된 안내 「여기에서 절기에 따른 특송을 드린다」)
        if (c.form === 1 || it.name === "preface") out.push(...(eucharistProperBlocks(c, it.name, null) || []));
      } else if (it.name === "acclamation") {
        out.push(...eucharistAcclamationBlocks(c));
      } else if (it.name === "creed") {
        out.push(...eucharistOptionalBlocks(c, it.name));
      }
      // 2형식의 `kyrie`와 `sanctus` 자리는 싣지 않는다(ADR-086 §3, 사용자 결정 2026-12-16)
    } else if (it.type === "rubric" && it.replace === "psalm" && c.readings.psalm) {
      out.push({ kind: "eupsalm" });
    } else if (it.type === "text" && next && next.type === "slot" && ["first", "second", "readings"].includes(next.name)
      && EUCHARIST_ANNOUNCE.test((it.lines || [])[0] || "")) {
      // 독서 자리의 `announce`로 옮긴다
    } else if (it.type === "text" && it.replace && it.replace !== "psalm" && c.ownPropers && c.set) {
      // 인쇄된 기본 글은 특별절기 예식이 그 자리의 글을 인쇄했을 때만 대신한다(부활밤 145-146쪽). 그 밖의 날은 인쇄된 글 그대로다(ADR-086 §5)
      out.push(...(eucharistProperBlocks(c, it.replace, it) || riteLineBlocks(it, false, EUCHARIST_RUBRIC_TEXT)));
    } else if (it.type === "text" && evangelist && (it.lines || []).some((l) => EUCHARIST_GOSPEL_BLANK.test(l))) {
      out.push(...riteLineBlocks({ ...it, lines: (it.lines || []).map((l) => l.replace(EUCHARIST_GOSPEL_BLANK, `성 ${evangelist.subject}`)) },
        false, EUCHARIST_RUBRIC_TEXT));
    } else if (it.type === "text" && it.qa) {
      // 세례언약 갱신의 문답(142-143쪽): 「문)」, 「답)」은 화면이 붙인다
      out.push(...riteLineBlocks(it, false, EUCHARIST_RUBRIC_TEXT).map((b) => (b.kind === "line" ? { ...b, qa: it.qa } : b)));
    } else if (it.type === "text" || it.type === "rubric") {
      out.push(...riteLineBlocks(it, false, EUCHARIST_RUBRIC_TEXT));
    }
  }
  return out;
}

/**
 * 부활밤 구약 독서: 번호 칩(「1」-「7」, 스크린 리더에는 「1) 천지창조」), 고른 독서의 제목과 출처를 적은 소제목 줄, 본문, 본기도.
 * @param {EucharistContext} c @param {EucharistLesson[]} lessons @returns {RiteBlock[]}
 */
function eucharistLessonBlocks(c, lessons) {
  if (!lessons.length) return [];
  const selected = eucharistPickIndex(c.picks.vigil, lessons.length) ?? 0;
  const lesson = lessons[selected];
  /** @param {EucharistLesson} l @returns {ReadingSlot | null} */
  const slotOf = (l) => {
    const r = VIGIL_LESSON_REFS[l.n];
    return r ? { slot: "first", bookId: r.bookId, refs: r.refs, label: l.source } : null;
  };
  // 칩마다 본문의 장절(`slots`)을 실어, 화면이 고르지 않은 독서의 장도 미리 받는다. 연결이 끊긴 뒤에 칩을 눌러도 본문이 보인다(성무일과 칩의 `refs`와
  // 같은 뜻. 독서 하나가 여러 장에 걸쳐 장 하나뿐인 `refs`에 담지 못한다)
  const chip = eucharistChoice("vigil", "구약 독서", lessons.map((l) => String(l.n)), selected, 0, undefined, lessons.map((l) => `${l.n}) ${l.title}`));
  /** @type {ReadingSlot[]} */
  const slots = [];
  for (const l of lessons) {
    const sl = slotOf(l);
    if (sl) slots.push(sl);
  }
  /** @type {RiteBlock[]} */
  const out = [
    chip.kind === "choice" ? { ...chip, slots } : chip,
    { kind: "section", title: `${lesson.n}) ${lesson.title}`, source: lesson.source },
  ];
  const reading = slotOf(lesson);
  if (reading) out.push({ kind: "eulesson", n: lesson.n, reading });
  out.push(...eucharistItemsBlocks(c, lesson.items));
  return out;
}

/**
 * 소제목 하나를 싣지 않는가(설계 §6): 그날의 2독서(또는 1독서)가 없으면 그 독서의 소제목 전체, 그날의 특정문에 그 부분의 글이 없으면(성찬제정일의
 * 평화의 인사와 축복기도) 그 부분이 대신하는 단락이 속한 소제목 전체다.
 * @param {EucharistContext} c @param {EucharistSection} section
 */
function eucharistSectionDropped(c, section) {
  for (const it of section.items) {
    if (it.type === "slot" && (it.name === "first" || it.name === "second") && !c.readings[it.name]) return true;
    if (c.form === 1 && it.type === "slot" && it.name === "gospel_acclamation" && eucharistProperMissing(c, "gospel_acclamation")) return true;
    if (c.form === 1 && it.type === "text" && it.replace && it.replace !== "psalm" && eucharistProperMissing(c, it.replace)) return true;
  }
  return false;
}

/**
 * 대연도(219-222쪽, 설계 §6-2). 사순절 1형식의 개회예식 첫머리에 칩 「통상」, 「대연도」를 두고, 대연도면 정심기도 자리에 대연도를 222쪽의
 * 기도와 「⦿ 아멘」까지(데이터의 `end`) 싣고 죄의 고백과 교회와 세상을 위한 기도를 뺀다. 기원송가는 그대로다(219쪽 「사순절기 동안 정심기도와
 * 죄의 고백 대신 할 수 있다」, 「…교회와 세상을 위한 기도를 생략한다」, 115쪽 「개회예식은 대연도와 기리에로 바꿀 수 있다」).
 * @param {EucharistContext} c @param {EucharistPlanPart[]} parts @returns {EucharistPlanPart[]}
 */
function eucharistLitanyPlan(c, parts) {
  const great = (c.doc.litanies || []).find((l) => l.id === "great");
  if (c.form !== 1 || !c.defaults.lent || !great || !great.end) return parts;
  const opening = parts.findIndex((p) => p.sections.some((s) => eucharistKey(s.title) === "정심기도"));
  if (opening < 0) return parts;
  // 처음 값은 「대연도」다(사용자 결정 2026-12-16). 처음 값은 주소에 적지 않아 「통상」이 `litany=1`이다
  const selected = c.picks.litany === 1 ? 0 : 1;
  /** @type {EucharistPlanSection} */
  const chip = { title: null, items: [], blocks: [eucharistChoice("litany", parts[opening].title || "개회예식", ["통상", "대연도"], selected, 1)] };
  const drop = new Set(selected ? ["죄의고백", "교회와세상을위한기도"] : []);
  return parts.map((part, k) => {
    const sections = part.sections.filter((s) => !drop.has(eucharistKey(s.title))).map((s) => (selected && eucharistKey(s.title) === "정심기도"
      ? { title: great.title.replace(/^\d+\.\s*/, ""), items: [...(great.rubrics || []), ...great.items.slice(0, great.end)], special: true, source: s.source }
      : s));
    return k === opening ? { ...part, sections: [chip, ...sections] } : { ...part, sections };
  });
}

/**
 * 특별절기 예식의 부. 제목이 없는 부(부활밤 밖의 다섯 예식)는 예식의 제목이 부의 제목이고, 예식 머리의 안내(`intro`)는 첫 부의 첫머리다.
 * 특정문처럼 쓰는 부(`propers`)는 싣지 않는다.
 * @param {EucharistContext} c @param {NonNullable<typeof SPECIAL_JOINS[string]>} join @returns {EucharistPlanPart[]}
 */
function eucharistSpecialParts(c, join) {
  const rite = /** @type {EucharistSpecialRite} */ (c.special);
  const parts = rite.parts.filter((p) => !join.propers || eucharistKey(p.title) !== eucharistKey(join.propers));
  return parts.map((p, k) => ({
    title: p.title || rite.title,
    sections: [
      ...(k === 0 && rite.intro && rite.intro.length ? [{ title: null, items: rite.intro, special: true }] : []),
      ...p.sections.map((s) => ({ title: s.title, items: s.items, special: true })),
    ],
  }));
}

/**
 * 일반 예식문의 소제목에 특별절기 예식의 규칙(`SPECIAL_JOINS`)을 적용한다: 빼고(`omit`), 앞을 자르고(`startAt`), 뒤를 자르고(`endAfter`),
 * 예식의 소제목을 넣는다(`insertAfter`). 그 형식에 없는 소제목은 건너뛴다(설계 §6-2 「그 형식에 있는 소제목에만」). 비게 된 부는 뺀다.
 * @param {EucharistContext} c @param {NonNullable<typeof SPECIAL_JOINS[string]>} join @param {EucharistPlanPart[]} parts
 * @returns {EucharistPlanPart[]}
 */
function eucharistJoinPlan(c, join, parts) {
  const omit = new Set((join.omit || []).map(eucharistKey));
  const optionalKey = (/** @type {EucharistEntry} */ it) => (it.type === "slot" ? EUCHARIST_OPTIONAL_SECTION[it.name] || "" : "");
  // 빼는 소제목 안에 2형식의 고르는 자리(`EUCHARIST_OPTIONAL_SECTION`, 지금은 신앙고백)가 있으면, 그 자리가 빼는 목록에 없을 때 자리만 남긴다.
  // 2형식의 기원송가 자리(죄의 고백 안)는 2026-12-16부터 싣지 않아 함께 빠진다
  let out = parts.map((part) => ({
    ...part,
    sections: part.sections.flatMap((s) => {
      const items = s.items.filter((it) => !omit.has(optionalKey(it)));
      if (!omit.has(eucharistKey(s.title))) return [{ ...s, items }];
      const kept = items.filter((it) => optionalKey(it));
      return kept.length ? [{ title: null, items: kept, source: s.source }] : [];
    }),
  }));
  /** 소제목 하나의 자리(부, 소제목 차례). 없으면 null. @param {string} title */
  const find = (title) => {
    const key = eucharistKey(title);
    for (let p = 0; p < out.length; p++) {
      const at = out[p].sections.findIndex((s) => eucharistKey(s.title) === key);
      if (at >= 0) return [p, at];
    }
    return null;
  };
  const start = join.startAt ? find(join.startAt) : null;
  if (start) out = [{ ...out[start[0]], sections: out[start[0]].sections.slice(start[1]) }, ...out.slice(start[0] + 1)];
  const end = join.endAfter ? find(join.endAfter) : null;
  if (end) out = [...out.slice(0, end[0]), { ...out[end[0]], sections: out[end[0]].sections.slice(0, end[1] + 1) }];
  const own = /** @type {EucharistSpecialRite} */ (c.special).parts.flatMap((p) => p.sections);
  for (const [after, titles] of Object.entries(join.insertAfter || {})) {
    const at = find(after);
    if (!at) continue;
    const added = titles.flatMap((t) => own.filter((s) => eucharistKey(s.title) === eucharistKey(t)))
      .map((s) => ({ title: s.title, items: s.items, special: true }));
    out[at[0]] = { ...out[at[0]], sections: [...out[at[0]].sections.slice(0, at[1] + 1), ...added, ...out[at[0]].sections.slice(at[1] + 1)] };
  }
  if (join.passionGospel) {
    out = out.map((p) => ({
      ...p,
      sections: p.sections.map((s) => (s.items.some((it) => it.type === "slot" && it.name === "gospel") ? { ...s, items: eucharistPassionItems(s.items) } : s)),
    }));
  }
  return out.filter((p) => p.sections.length);
}

/**
 * 그날 싣는 부와 소제목의 차례. 예식문에 인쇄된 차례에서 그날 싣지 않는 소제목을 빼고(`eucharistSectionDropped`), 사순절의 대연도 칩을 두고,
 * 그날의 특별절기 예식이 있으면 그 규칙대로 잇는다(설계 §6-2). 형식 머리의 안내(2형식 273쪽)는 일반 예식문을 처음부터 실을 때만 싣는다
 * (성지주일과 부활밤은 입당이 없다). 특별절기 예식이 앞에 오면(주의 봉헌) 그 안내는 개회예식 부의 맨 앞이다. 일반 예식문 안에 넣는 예식(재의 수요일, 성 목요일)은 그 예식 머리의 안내를 예식문 첫머리에 싣는다.
 * @param {EucharistContext} c @param {EucharistRite} rite
 * @returns {EucharistPlanPart[]}
 */
function eucharistPlan(c, rite) {
  const join = c.special ? SPECIAL_JOINS[c.special.id] : undefined;
  if (join && join.only) return eucharistSpecialParts(c, join);
  /** @type {EucharistPlanPart[]} */
  const printed = rite.parts.map((part) => ({
    title: part.title,
    sections: part.sections.filter((s) => !eucharistSectionDropped(c, s)).map((s) => ({ title: s.title, items: s.items, source: s })),
  }));
  const litany = eucharistLitanyPlan(c, printed);
  let parts = join ? eucharistJoinPlan(c, join, litany) : litany;
  // The litany chip heads the opening part. A rite that starts later (Palm Sunday) cuts the chip away with it, so a
  // litany pick left in the address must not drop the intercessions either: plan again without the litany
  if (join && litany !== printed && !parts.some((p) => p.sections.some((s) => s.blocks))) parts = eucharistJoinPlan(c, join, printed);
  const first = rite.parts.length ? rite.parts[0].sections[0] : undefined;
  const fromStart = parts.some((p) => p.sections.some((s) => s.source === first));
  /** @type {EucharistPlanPart[]} */
  const lead = fromStart && rite.intro && rite.intro.length ? [{ title: null, sections: [{ title: null, items: rite.intro }] }] : [];
  if (!join || !c.special) return [...lead, ...parts];
  if (join.before) {
    // After a special rite's parts an untitled block would attach to that rite's last section (and fold with it), so
    // the form's head rubric opens the opening part instead
    const [opening, ...rest] = parts;
    const head = lead.length && opening ? [{ ...opening, sections: [...lead[0].sections, ...opening.sections] }, ...rest] : [...lead, ...parts];
    return [...eucharistSpecialParts(c, join), ...head];
  }
  const intro = c.special.intro && c.special.intro.length ? [{ title: null, sections: [{ title: null, items: c.special.intro, special: true }] }] : [];
  return [...lead, ...intro, ...parts];
}

/**
 * 소제목 하나의 블록. 사순절 1형식의 죄의 고백은 소제목 아래에 칩 「죄의 고백」, 「십계명」, 「참회연도」를 두고, 고른 것으로 소제목의 항목을
 * 바꾼다(244쪽, 326쪽, 115쪽 「사순절 동안 죄의 고백은 십계명이나 참회연도로 바꿀 수 있다」). 참회연도는 「여러 가지 연도」(225-227쪽)의 것이다.
 * @param {EucharistContext} c @param {EucharistPlanSection} section @returns {RiteBlock[]}
 */
function eucharistSectionBlocks(c, section) {
  /** @type {RiteBlock[]} */
  const out = section.title ? [{ kind: "section", title: section.title }] : [];
  let items = c.form2Propers ? eucharistForm2ProperItems(section) : section.items;
  const confession = section.items.some((it) => it.type === "text" && it.replace === "exhortation");
  if (c.form === 1 && c.defaults.lent && confession && c.doc.decalogue) {
    const penitential = (c.doc.litanies || []).find((l) => l.id === "penitential");
    const titles = ["죄의 고백", c.doc.decalogue.title, ...(penitential ? [eucharistChipTitle(penitential.title.replace(/^\d+\.\s*/, ""))] : [])];
    const selected = eucharistPickIndex(c.picks.decalogue, titles.length) ?? 0;
    out.push(eucharistChoice("decalogue", "죄의 고백", titles, selected, 0));
    if (selected === 1) items = c.doc.decalogue.items;
    if (selected === 2 && penitential) items = [...(penitential.rubrics || []), ...penitential.items];
  }
  out.push(...eucharistItemsBlocks(c, items));
  return out;
}

/**
 * 2형식 소제목에서 특별절기 예식의 특정문이 대신할 † 단락에 `replace`를 단다(`EUCHARIST_FORM2_PROPER_PLACES`). 바꾸는 일은
 * `eucharistProperBlocks`가 1형식과 같이 한다. 자리가 없는 소제목은 그대로다.
 * @param {EucharistPlanSection} section @returns {EucharistEntry[]}
 */
function eucharistForm2ProperItems(section) {
  const place = EUCHARIST_FORM2_PROPER_PLACES[eucharistKey(section.title)];
  if (!place) return section.items;
  let seen = -1;
  return section.items.map((it) => {
    if (it.type !== "text" || it.mark !== "†") return it;
    seen += 1;
    return seen === place.nth ? { ...it, replace: place.part } : it;
  });
}

/** 받침이 있으면 「이」, 없으면 「가」를 붙인 이름. @param {string} name */
function eucharistSubject(name) {
  const code = name.charCodeAt(name.length - 1) - 0xac00;
  return `${name}${code >= 0 && code % 28 !== 0 ? "이" : "가"}`;
}

/**
 * 예식 안의 본기도인가: 본기도 소제목에서 「기도합시다.」로 시작하는 기도(성 금요일, 부활밤). 재의 수요일과 성 목요일의 본기도 소제목은
 * 일반 예식문 안에 넣지 않아(`insertAfter`에 없다) 여기에 오지 않는다.
 * @param {EucharistEntry} it
 */
function eucharistIsCollect(it) {
  return it.type === "text" && (it.lines || []).length > 1 && (it.lines || [])[0] === "기도합시다.";
}

/**
 * 수난복음의 복음서 소제목(`passionGospel`): 복음 앞의 인사와 알리는 말을 † 「우리 주 예수 그리스도의 수난복음입니다.」로 바꾸고, 복음 뒤의
 * 응답과 그 앞의 안내(「복음 낭독 후 다음과 같이 말한다」)를 뺀다. 그 밖의 안내(「모두 앉고 복음 말씀을 잠시 묵상한다」)는 남긴다.
 * @param {EucharistEntry[]} items @returns {EucharistEntry[]}
 */
function eucharistPassionItems(items) {
  const at = items.findIndex((it) => it.type === "slot" && it.name === "gospel");
  if (at < 0) return items;
  const after = items.slice(at + 1);
  /** @type {EucharistEntry} */
  const announce = { type: "text", role: "celebrant", mark: "†", lines: [EUCHARIST_PASSION_ANNOUNCE] };
  return [announce, items[at], ...after.filter((it, k) => it.type === "rubric" && !(after[k + 1] && after[k + 1].type === "text"))];
}

/**
 * 특별절기 예식에 인쇄된 성서독서 표 자리의 그날 독서: 1형식의 1독서와 2독서 소제목의 글(알리는 말, 응답, 시편)이다. 그날 없는 독서는 싣지 않는다.
 * `numbered`가 false면 알리는 말을 싣지 않는다(부활밤의 서신, `SPECIAL_JOINS`의 `numbered`).
 * @param {EucharistContext} c @param {boolean} [numbered] @returns {RiteBlock[]}
 */
function eucharistSpecialReadings(c, numbered = true) {
  const blocks = c.form1.parts.flatMap((p) => p.sections)
    .filter((s) => s.items.some((it) => it.type === "slot" && (it.name === "first" || it.name === "second")) && !eucharistSectionDropped(c, s))
    .flatMap((s) => eucharistItemsBlocks(c, s.items));
  return numbered ? blocks : blocks.map((b) => (b.kind === "eureading" ? { ...b, announce: null } : b));
}

/**
 * 특별절기 예식의 복음. `plain`은 복음 본문만이고 수난복음이면 그 앞에 † 「우리 주 예수 그리스도의 수난복음입니다.」(성 금요일),
 * `rite`는 1형식 복음서 소제목의 글과 함께다.
 * @param {EucharistContext} c @param {"plain" | "rite"} how @param {boolean} passion @returns {RiteBlock[]}
 */
function eucharistSpecialGospel(c, how, passion) {
  if (!c.readings.gospel) return [];
  if (how === "plain") {
    const evangelist = eucharistEvangelist(c);
    return [
      ...(passion ? riteLineBlocks({ type: "text", role: "celebrant", mark: "†", lines: [EUCHARIST_PASSION_ANNOUNCE] }, false, EUCHARIST_RUBRIC_TEXT) : []),
      { kind: "eureading", n: 0, slot: "gospel", announce: null, ...(evangelist ? { evangelist: evangelist.name } : {}) },
    ];
  }
  const section = c.form1.parts.flatMap((p) => p.sections).find((s) => s.items.some((it) => it.type === "slot" && it.name === "gospel"));
  return section ? eucharistItemsBlocks(c, section.items) : [];
}

/**
 * 특별절기 예식이나 연도의 소제목 하나(설계 §6-2).
 * - 본기도 소제목의 인쇄된 기도는 그날의 본기도(`collect`)로 채운다. 「기도합시다.」는 남기고, 뒤의 「⦿ 아멘」은 본기도의 맺음말이 맡는다.
 * - 성서독서 표(`refs`)는 `join.readings`면 그날의 독서로 채우고 복음은 소제목 끝(표 뒤의 안내 다음)에 싣는다. 아니면 싣지 않는다.
 * - 해의 안내(「가해」 등) 뒤의 기호 없는 단락은 그해의 것만 싣고, 안내는 싣지 않는다. 「(마태오/마르코/루가)가」는 그해의 이름으로 채운다.
 *   그해의 단락(성지 축복의 복음, 장절 줄과 인쇄된 본문)은 그해 장절의 성경 본문(`eulesson`, `PALM_GOSPEL_REFS`)으로 바꾼다(사용자 결정 2026-12-16).
 * @param {EucharistContext} c @param {typeof SPECIAL_JOINS[string] | undefined} join @param {EucharistPlanSection} section
 * @returns {RiteBlock[]}
 */
function eucharistSpecialBlocks(c, join, section) {
  /** @type {RiteBlock[]} */
  const out = section.title ? [{ kind: "section", title: section.title }] : [];
  const key = eucharistKey(section.title);
  const year = EUCHARIST_YEAR_LABELS[c.cycle];
  /** @type {EucharistEntry[]} */
  let run = [];
  const flush = () => { out.push(...eucharistItemsBlocks(c, run)); run = []; };
  const fill = (/** @type {string} */ line) => line.replace(/\(([^()]*\/[^()]*)\)(?:이|가)/, (m, names) => {
    const name = String(names).split("/")[c.cycle];
    return name ? eucharistSubject(name) : m;
  });
  let otherYear = false;
  let thisYear = false;
  let amen = false;
  let gospel = false;
  for (const it of section.items) {
    const printed = it.type === "rubric" ? it.text || (it.lines || []).join(" ") : "";
    if (it.type === "rubric" && EUCHARIST_YEAR_LABELS.includes(printed)) {
      otherYear = printed !== year;
      thisYear = printed === year;
      continue;
    }
    if (otherYear && it.type === "text" && !it.mark) continue;
    const yearGospel = thisYear && it.type === "text" && !it.mark ? PALM_GOSPEL_REFS[c.cycle] : undefined;
    otherYear = false;
    thisYear = false;
    if (yearGospel) {
      flush();
      out.push({ kind: "eulesson", n: 0, reading: yearGospel });
      continue;
    }
    if (amen && it.type === "text" && it.mark === "⦿" && (it.lines || []).join("") === "아멘") {
      amen = false;
      continue;
    }
    amen = false;
    if (it.type === "refs") {
      if (join && join.readings && !gospel) {
        flush();
        out.push(...eucharistSpecialReadings(c, join.numbered !== false));
        gospel = true;
      }
      continue;
    }
    if (key === "본기도" && eucharistIsCollect(it) && it.type === "text") {
      flush();
      if ((it.lines || [])[0] === "기도합시다.") out.push(...riteLineBlocks({ ...it, lines: ["기도합시다."] }, false, EUCHARIST_RUBRIC_TEXT));
      out.push({ kind: "collect", rubric: null });
      amen = true;
      continue;
    }
    run.push(it.type === "text" && it.lines ? { ...it, lines: it.lines.map(fill) } : it);
  }
  flush();
  if (gospel && join && join.readings) out.push(...eucharistSpecialGospel(c, join.readings, !!join.passionGospel));
  if (join && join.gloria && key === eucharistKey(join.gloria)) {
    const kyrie = eucharistForm1Group(c, "kyrie");
    const gloria = kyrie && kyrie.options.find((o) => eucharistChipTitle(o.title) === "영광송");
    if (gloria) out.push(...eucharistItemsBlocks(c, gloria.items));
  }
  return out;
}

/**
 * 부활밤의 성찬의 전례(145-146쪽)를 특정문처럼(평화의 인사 서문, 예물기도, 감사서문 특송, 영성체후기도, 축복문).
 * @param {EucharistSpecialRite} rite @param {string} title @returns {{ parts: EucharistProperSet["parts"] }}
 */
function eucharistSpecialSet(rite, title) {
  const part = rite.parts.find((p) => eucharistKey(p.title) === eucharistKey(title));
  /** @type {EucharistProperSet["parts"]} */
  const parts = {};
  for (const s of part ? part.sections : []) {
    const id = SPECIAL_PROPER_PART[eucharistKey(s.title)];
    if (id) parts[id] = { title: s.title || "", items: /** @type {EucharistItem[]} */ (s.items.filter((it) => it.type === "text" || it.type === "rubric")) };
  }
  return { parts };
}

/**
 * 그날의 감사성찬례 예식문(ADR-086 §3-§5, 설계 §6, §6-2). 화면이 차례대로 그리는 블록이다(`RiteBlock`).
 * - 맨 앞은 형식 칩(1형식이 처음), 그 뒤 2형식 머리의 안내, 부(`part`)마다 소제목과 그 글이다.
 * - 고르는 묶음은 칩과 고른 것의 글이다. 처음 값은 `eucharistDefaults`(신경)와 첫째이고, 2형식의 신앙고백은 「하지 않음」, 성찬기도는
 *   5양식이다. 1형식의 기원송가는 칩 없이 `eucharistDefaults`의 것 하나이고, 2형식에는 기원송가와 거룩하시다를 싣지 않는다.
 * - 1형식에 인쇄된 기본 글은 그대로 싣고, 그날의 특정문(`properSetOf`)은 글이 인쇄되지 않은 자리(복음환호송, 감사서문 특송)만 채운다. 칩은
 *   그 자리의 선택지가 둘 이상일 때만이다. 2형식은 고른 1형식 1-3양식의 감사서문 특송 자리에만 넣는다.
 * - 그날의 독서는 `eureading`과 `eupsalm`이 자리를 잡고, 본문은 화면이 `readings`에서 그린다.
 * - 그날의 전례일이 특별절기 예식(데이터 `special`)의 날이면 `SPECIAL_JOINS`대로 잇는다. 성 금요일은 그 예식만이고 형식 칩이 없다. 부활밤은
 *   특정문 대신 그 예식의 성찬의 전례를 쓴다(`properSetOf`는 두 날을 연중으로 본다).
 * 예식문이 없는 날(성 토요일 낮)은 빈 목록이다.
 * @param {EucharistRiteDoc} doc @param {EucharistDay} day @param {EucharistReadings} readings
 * @param {EucharistPicks} [picks]  주소의 고른 값(1부터). 없거나 범위 밖이면 처음 값
 * @returns {RiteBlock[]}
 */
function buildEucharistRite(doc, day, readings, picks = {}) {
  if (!riteAvailable(day)) return [];
  const special = (doc.special || []).find((r) => r.days.includes(day.observanceId) && SPECIAL_JOINS[r.id]) || null;
  const join = special ? SPECIAL_JOINS[special.id] : undefined;
  const only = !!(join && join.only);
  const form = !only && picks.form === 2 ? 2 : 1;
  const rite = doc.rites.find((x) => x.id === `form-${form}`);
  const form1 = doc.rites.find((x) => x.id === "form-1");
  if (!rite || !form1) return [];
  const defaults = eucharistDefaults(day);
  /** @type {EucharistContext["set"]} */
  let set = null;
  if (special && join && join.propers) set = eucharistSpecialSet(special, join.propers);
  else if (!only) set = doc.propers.sets.find((s) => s.id === properSetOf(day)) || null;
  /** @type {EucharistContext} */
  const c = {
    doc, form, form1, readings, picks, set, special, ownPropers: !!(join && join.propers), form2Propers: form === 2 && !!(join && join.propers),
    defaults: join && join.easter ? { ...defaults, easterDismissal: true, lent: false } : defaults,
    cycle: ["A", "B", "C"].indexOf(sundayCycle(day.date) || ""),
  };
  /** @type {RiteBlock[]} */
  const out = only ? [] : [eucharistChoice("form", "형식", ["1형식", "2형식"], form - 1, 0)];
  for (const part of eucharistPlan(c, rite)) {
    if (part.title) out.push({ kind: "part", title: part.title });
    for (const section of part.sections) {
      if (section.blocks) out.push(...section.blocks);
      else if (section.special) out.push(...eucharistSpecialBlocks(c, join, section));
      else out.push(...eucharistSectionBlocks(c, section));
    }
  }
  // 성 목요일부터 부활밤 전까지 시편 끝의 송영을 생략한다(120쪽, `noPsalmGloria`)
  return join && join.noPsalmGloria ? out.map((b) => (b.kind === "eupsalm" ? { ...b, gloria: false } : b)) : out;
}
/**
 * 「절기에 맞는 다른 …」 시트(ADR-086 §9, 사용자 결정 2026-12-16). 1형식의 안내에서 누르는 말과 그 말이 여는 특정문의 부분, 시트 머리의 이름이다.
 * 누르는 말은 화면에 보이는 경어체 안내(`EUCHARIST_RUBRIC_TEXT`의 값)에 있는 글 그대로다. 감사서문 특송은 성찬기도 1-3양식의 「여기에서 절기에 따른
 * 특송을 드립니다.」와 4양식의 「아래의 감사서문 특송을 대신하여 절기에 따른 다른 특송을 사용할 수 있습니다.」 두 곳이다.
 * @type {ReadonlyArray<{ part: EucharistProperPartId, name: string, phrases: string[] }>}
 */
const EUCHARIST_PROPERS_LINKS = [
  { part: "exhortation", name: "죄의 고백 권고문", phrases: ["다른 절기에 맞는 권고문"] },   // 244쪽
  { part: "peace", name: "평화의 인사 서문", phrases: ["절기에 맞는 다른 서문"] },   // 256쪽
  { part: "offertory", name: "예물기도", phrases: ["절기에 맞는 다른 예물준비기도"] },   // 256쪽
  { part: "preface", name: "감사서문 특송", phrases: ["절기에 따른 다른 특송", "절기에 따른 특송"] },   // 257, 260, 263, 266쪽
  { part: "postcommunion", name: "영성체후기도", phrases: ["절기에 맞는 다른 영성체후기도"] },   // 270쪽
  { part: "blessing", name: "축복문", phrases: ["절기에 맞는 다른 축복문"] },   // 270쪽
];
/** 시트의 두 묶음(데이터의 `group`)과 그 이름. 기도서의 차례다. */
const EUCHARIST_PROPERS_GROUPS = /** @type {const} */ ([
  { group: "season", name: "절기 특정문" },
  { group: "feast", name: "축일 및 특별기원 특정문" },
]);

/**
 * 화면에 보이는 안내 하나에서 시트를 여는 말(ADR-086 §9). 그 말이 없으면 null이다. `at`은 그 말이 시작하는 자리(글자 수)다.
 * @param {string} text  화면에 보이는 안내(경어체)
 * @returns {{ part: EucharistProperPartId, phrase: string, at: number } | null}
 */
function eucharistPropersLink(text) {
  for (const link of EUCHARIST_PROPERS_LINKS) {
    for (const phrase of link.phrases) {
      const at = text.indexOf(phrase);
      if (at >= 0) return { part: link.part, phrase, at };
    }
  }
  return null;
}

/**
 * 시트의 특정문 하나. 그 부분의 글이 없으면(성찬제정일의 평화의 인사 서문과 축복문처럼 안내뿐이면) null이다. 그릴 블록은 앞의 안내, 선택지 앞에
 * 함께 싣는 글, 선택지마다 번호와 이름의 줄(`title`, 「1) 영적 전투」, 이름이 없으면 「1)」)과 그 글의 차례다. `count`는 선택지가 둘 이상일 때의
 * 수다. 글은 예식문과 같은 함수(`riteLineBlocks`)로 블록을 만들어 줄 앞 기호, ✠, 행 나눔, 안내의 경어체가 같다.
 * @param {EucharistProperSet} set @param {EucharistProperPartId} id
 * @returns {{ id: ProperSetId, title: string, count: number | null, blocks: RiteBlock[] } | null}
 */
function eucharistPropersEntry(set, id) {
  const part = set.parts[id];
  if (!part) return null;
  const options = part.options || [];
  const items = part.items || [];
  if (!items.length && !options.length) return null;
  /** @type {RiteBlock[]} */
  const blocks = [];
  for (const it of [...(part.rubrics || []), ...items]) blocks.push(...riteLineBlocks(it, false, EUCHARIST_RUBRIC_TEXT));
  for (const o of options) {
    blocks.push({ kind: "title", text: o.label ? `${o.n}) ${o.label}` : `${o.n})`, source: null });
    for (const it of o.items) blocks.push(...riteLineBlocks(it, false, EUCHARIST_RUBRIC_TEXT));
  }
  return { id: set.id, title: set.title, count: options.length > 1 ? options.length : null, blocks };
}

/**
 * 「절기에 맞는 다른 …」 시트에 그릴 것(ADR-086 §9). 특정문 24가지에서 부분 `id` 하나만 모은다. 위(`days`)는 그날의 특정문들(`eucharistDayPropers`의
 * 차례와 표시)이고 펼쳐 그린다. 그 아래 두 묶음(절기 특정문, 축일 및 특별기원 특정문)에 나머지를 데이터(기도서)의 차례로 둔다. 위에 든 특정문은
 * 묶음에 다시 두지 않는다. 그 부분의 글이 없는 특정문은 위에서도 묶음에서도 빠진다.
 * @param {EucharistRiteDoc} doc @param {EucharistProperPartId} id
 * @param {ReadonlyArray<{ id: ProperSetId, label: string }>} days  그날의 특정문들(`eucharistDayPropers`)
 * @returns {{ title: string, days: Array<NonNullable<ReturnType<typeof eucharistPropersEntry>> & { label: string }>,
 *   groups: Array<{ name: string, entries: Array<NonNullable<ReturnType<typeof eucharistPropersEntry>>> }> }}
 */
function eucharistPropersSheet(doc, id, days) {
  const link = EUCHARIST_PROPERS_LINKS.find((l) => l.part === id);
  const sets = doc.propers.sets;
  const listed = new Set(days.map((d) => d.id));
  /** @type {Array<NonNullable<ReturnType<typeof eucharistPropersEntry>> & { label: string }>} */
  const top = [];
  for (const d of days) {
    const set = sets.find((s) => s.id === d.id);
    const entry = set ? eucharistPropersEntry(set, id) : null;
    if (entry) top.push({ ...entry, label: d.label });
  }
  const groups = EUCHARIST_PROPERS_GROUPS.map(({ group, name }) => {
    /** @type {Array<NonNullable<ReturnType<typeof eucharistPropersEntry>>>} */
    const entries = [];
    for (const s of sets) {
      if (s.group !== group || listed.has(s.id)) continue;
      const entry = eucharistPropersEntry(s, id);
      if (entry) entries.push(entry);
    }
    return { name, entries };
  });
  return { title: link ? link.name : "", days: top, groups };
}

/**
 * 특정문 패널이 따라가는 기준선(창 위에서의 거리, px. ADR-086 §9, 이슈 #1234). 본문이 보이는 영역(위에 붙은 막대 아래, `top`부터 창의 아래
 * `height`까지)의 위에서 3분의 1이다. 다만 문서의 끝에 다가가면 남은 스크롤 거리(`rest`)만큼 창의 아래에서 올라온 자리까지 내려가, 끝에서는 창의
 * 아래다. 높은 창에서는 끝까지 내려도 영성체후기도와 축복문의 안내가 3분의 1 선에 닿지 못했다(1830×2000에서 955px과 1460px, 선은 769px).
 * @param {number} top @param {number} height @param {number} rest
 * @returns {number}
 */
function eucharistPropersLine(top, height, rest) {
  const t = Math.max(0, Math.min(top, height));
  return Math.max(t + (height - t) / 3, height - Math.max(0, rest));
}

/**
 * 큰 화면에서 본문 곁에 붙은 특정문 패널이 따라갈 부분(ADR-086 §9, 이슈 #1234). 화면에 그려진 「절기에 맞는 다른 …」 안내들 가운데 기준선(`line`,
 * 창 위에서의 거리)을 가장 마지막에 지난 것의 부분이다. 아래로 옮기면 지난 것 가운데 마지막이, 위로 옮기면 그 앞의 것이 된다. 첫 안내가 아직
 * 기준선 아래면 첫 안내, 마지막 안내를 지났으면 마지막 안내다. 안내가 없으면(2형식, 모두 접은 부 안) null이다.
 * @param {ReadonlyArray<{ part: EucharistProperPartId, top: number }>} marks  화면 위에서 아래의 차례. `top`은 안내의 단추가 창 위에서 떨어진 거리
 * @param {number} line
 * @returns {EucharistProperPartId | null}
 */
function eucharistPropersPartAt(marks, line) {
  if (!marks.length) return null;
  let part = marks[0].part;
  for (const m of marks) {
    if (m.top > line) break;
    part = m.part;
  }
  return part;
}
// ── END EUCHARIST_RITE ──

// ── BEGIN EUCHARIST_PRELOAD ──
/** @type {Promise<EucharistRiteDoc> | null} */
let eucharistRitePromise = null;

/**
 * 예식문 데이터를 받는다(ADR-086 §8). 예식문을 볼 때만 부른다. 캐시 규칙은 성무일과의 `preloadRite`와 같다. 받는 약속을 캐시하고, 실패하면
 * 비워 다음 호출이 다시 받는다. 두 형식과 특정문이 없는 파일은 받지 못한 것으로 둔다.
 * @returns {Promise<EucharistRiteDoc>}
 */
function preloadEucharistRite() {
  return (eucharistRitePromise ??= fetch(`${DATA_DIR}/lectionary/eucharist-rite.json`)
    .then((res) => {
      if (!res.ok) throw new Error("Failed to load lectionary/eucharist-rite.json");
      return res.json();
    })
    .then((/** @type {EucharistRiteDoc} */ doc) => {
      const ids = new Set(((doc && doc.rites) || []).map((r) => r.id));
      if (!ids.has("form-1") || !ids.has("form-2") || !doc.propers || !Array.isArray(doc.propers.sets)) {
        throw new Error("lectionary/eucharist-rite.json has no rites or propers");
      }
      return doc;
    })
    .catch((e) => { eucharistRitePromise = null; throw e; }));
}
// ── END EUCHARIST_PRELOAD ──

export {
  EUCHARIST_PRINCIPAL, EUCHARIST_RUBRIC_TEXT, riteAvailable, properSetOf, eucharistSeasonSetOf, eucharistDayPropers, eucharistDefaults,
  buildEucharistRite, eucharistPropersLink, eucharistPropersSheet, eucharistPropersPartAt, eucharistPropersLine, preloadEucharistRite,
};
