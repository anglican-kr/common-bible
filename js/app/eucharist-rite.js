// @ts-check
"use strict";

// ── 감사성찬례 예식문(js/app/eucharist-rite.js) ─────────────
// 그날의 처음 값(기원송가, 신경, 파송)과 특정문 벌을 정하고, 그날의 예식문 블록을 조립한다(설계 docs/design/eucharist-rite.md, ADR-086).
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
/** @typedef {import("../types.js").RiteBlock} RiteBlock */

import { parseDate, toKey, addDays, yearAnchors } from "./liturgical-engine.js";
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

// ── BEGIN EUCHARIST_RITE ──
// Exercised by tests/unit/eucharist-rite.test.js (synthetic rite) and, against the real rite, tests/unit/eucharist-rite.data.test.js.
// The vm tests slice office-engine.js's OFFICE_RITE block in first, so `riteLineBlocks` is the real function here.

/**
 * 화면에 보일 안내의 글(ADR-059 §5, ADR-086 §8). 데이터는 기도서에 인쇄된 대로 두고, 화면에는 끝만 경어체로 바꾼 글을 보인다. 값이 null인
 * 안내는 싣지 않는다: 그날의 철에 맞는 파송만 싣는 앱에서 「부활절부터 성령강림주일까지는」은 가리킬 것이 없고, 성찬기도 1-4양식 끝의
 * 「269쪽 주의 기도로 계속한다」는 화면에서 바로 뒤가 주의 기도다(2형식에서 고른 1-4양식이면 그 쪽은 1형식의 것이라 오히려 틀린다).
 * 1형식 1독서 뒤의 「독서 후에 성가나 시편을 할 수 있다」는 그날의 시편이 대신하고(데이터의 `replace: "psalm"`), 2독서 뒤의 같은 안내는
 * 싣는다(설계 §6). 표에 없는 안내는 인쇄된 글 그대로이고, 예식문이 싣는 안내가 모두 표에 있는지는 실데이터 유닛이 본다.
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
  ["다음의 성찬기도 대신 1형식의 다른 성찬기도를 사용할 수 있다.", "다음의 성찬기도 대신 1형식의 다른 성찬기도를 사용할 수 있습니다."],
  ["집전자는 빵을 떼어 들어 보이면서 말한다.", "집전자는 빵을 떼어 들어 보이면서 말합니다."],
  ["빵을 뗀 후에 집전자는 다음 두 가지 초대의 말 중 선택하여 사용한다.", "빵을 뗀 후에 집전자는 다음 두 가지 초대의 말 중 선택하여 사용합니다."],
  ["이제 통상적인 방법으로 성체를 나눈다.", "이제 통상적인 방법으로 성체를 나눕니다."],
  ["집전자는 다음이나 다른 알맞은 기도를 할 수 있다.", "집전자는 다음이나 다른 알맞은 기도를 할 수 있습니다."],
  // 십계명(326-328쪽)
  ["십계명은 사순절이나 참회의 절기에 죄의 고백을 대신하여 할 수 있다.", "십계명은 사순절이나 참회의 절기에 죄의 고백을 대신하여 할 수 있습니다."],
  ["여기에서 잠시 십계명을 묵상한 후에 다음의 기도를 드린다.", "여기에서 잠시 십계명을 묵상한 후에 다음의 기도를 드립니다."],
]);

/** 특정문의 부분마다 칩의 주소 이름(ADR-086 §1). */
const EUCHARIST_PROPER_PARAM = /** @type {const} */ ({
  exhortation: "exhort", gospel_acclamation: "alleluia", peace: "peace", offertory: "offertory", preface: "preface",
  postcommunion: "postcomm", blessing: "blessing",
});
/** 고르는 묶음마다 칩의 주소 이름과 스크린 리더에 들리는 이름. */
const EUCHARIST_GROUP_PICK = /** @type {const} */ ({
  kyrie: { param: "kyrie", name: "기원송가" },
  creed: { param: "creed", name: "신앙고백" },
  intercession: { param: "intercession", name: "교회와 세상을 위한 기도" },
  prayer: { param: "ep", name: "성찬기도" },
});
/** 2형식의 고르는 자리(`slot`)가 1형식의 어느 묶음에서 글을 가져오는가. 칩의 첫째는 「하지 않음」이다(ADR-086 §3). */
const EUCHARIST_FORM2_OPTIONAL = /** @type {const} */ ({ kyrie: "kyrie", creed: "creed" });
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
 * 주소의 값(1부터)이 `count`개 가운데 하나면 그 차례(0부터), 아니면 null.
 * @param {number | undefined} value @param {number} count @returns {number | null}
 */
function eucharistPickIndex(value, count) {
  return typeof value === "number" && Number.isInteger(value) && value >= 1 && value <= count ? value - 1 : null;
}

/**
 * 고르는 묶음의 칩 글자. 인쇄된 제목에서 영어 이름과 「성찬기도 」를 뗀다(「기리에 Kyrie Eleison」 → 「기리에」, 「성찬기도 1양식」 → 「1양식」).
 * @param {string} title
 */
function eucharistChipTitle(title) {
  return title.replace(/^성찬기도\s+/, "").replace(/\s+[A-Za-z].*$/, "");
}

/**
 * 칩 하나. `refs`는 성무일과의 칩과 같은 모양(본문을 따로 읽지 않아 모두 null)이다.
 * @param {EucharistPickParam} param @param {string} name @param {string[]} titles @param {number} selected @param {number} initial
 * @param {number[]} [values]  칩마다 주소에 적는 값. 차례 + 1과 다를 때만 준다
 * @returns {RiteBlock}
 */
function eucharistChoice(param, name, titles, selected, initial, values) {
  return { kind: "choice", param, name, titles, selected, refs: titles.map(() => null), initial, ...(values ? { values } : {}) };
}

/**
 * 조립에 쓰는 그날의 값.
 * @typedef {{
 *   doc: EucharistRiteDoc, form: 1 | 2, form1: EucharistRite, readings: EucharistReadings, picks: EucharistPicks,
 *   defaults: EucharistDefaults, set: EucharistProperSet | null,
 * }} EucharistContext
 */

/**
 * 그날의 벌의 한 부분이 비었는가(성찬제정일의 평화의 인사와 축복기도는 안내뿐이다). 벌이 없으면(2형식, 데이터에 없는 벌) 비지 않은 것으로
 * 보고 인쇄된 기본 글을 싣는다.
 * @param {EucharistContext} c @param {EucharistProperPartId} id
 */
function eucharistProperMissing(c, id) {
  if (!c.set) return false;
  const part = c.set.parts[id];
  return !part || (!(part.items || []).length && !(part.options || []).length);
}

/**
 * 그날의 벌의 한 부분. 선택지가 둘 이상이면 칩(처음은 1)과 고른 것의 글이다. 복음환호송은 사순절이면 회중 응답을 바꾸고, 두 응답이 함께
 * 인쇄된 줄은 그날의 것 하나만 싣는다(282쪽). `replaced`는 이 글이 대신하는 인쇄된 단락이다. 말하는 사람과 기호를 넘겨받고, 그 첫 줄이
 * 「기도합시다.」면 그 줄을 남긴다(봉헌 준비).
 * @param {EucharistContext} c @param {EucharistProperPartId} id @param {EucharistItem | null} replaced
 * @returns {RiteBlock[] | null}  벌이 없으면 null(인쇄된 글을 싣는다)
 */
function eucharistProperBlocks(c, id, replaced) {
  const part = c.set ? c.set.parts[id] : undefined;
  if (!part) return null;
  /** @type {RiteBlock[]} */
  const out = [];
  const options = part.options || [];
  /** @type {EucharistItem[]} */
  let items = [...(part.items || [])];
  if (options.length > 1) {
    const param = EUCHARIST_PROPER_PARAM[id];
    const selected = eucharistPickIndex(c.picks[param], options.length) ?? 0;
    out.push(eucharistChoice(param, part.title, options.map((o) => o.label || String(o.n)), selected, 0));
    items = items.concat(options[selected].items);
  } else if (options.length === 1) {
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
    const keep = (replaced.lines || [])[0] === "기도합시다." ? ["기도합시다."] : [];
    items[first] = {
      ...it, role: it.role || replaced.role, mark: it.mark || replaced.mark, lines: [...keep, ...(it.lines || [])],
      ...(replaced.blank_before ? { blank_before: true } : {}),
    };
  }
  for (const it of items) out.push(...riteLineBlocks(it, false, EUCHARIST_RUBRIC_TEXT));
  return out;
}

/**
 * 1형식의 고르는 묶음에서 한 선택지의 글(고르는 자리 2형식 `kyrie`, `creed`가 쓴다).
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
 * 고르는 묶음 하나(기원송가, 신앙고백, 교회와 세상을 위한 기도, 성찬기도). 선택지가 하나면 칩 없이 그 글이다. 2형식의 성찬기도는 칩이
 * 5양식(처음)과 1형식의 1-4양식이고 주소의 값은 양식 번호다(설계 §6).
 * @param {EucharistContext} c @param {EucharistGroup} g @returns {RiteBlock[]}
 */
function eucharistGroupBlocks(c, g) {
  if (g.group === "prayer" && c.form === 2) {
    const prayers = eucharistForm1Prayers(c);
    const own = g.options[0];
    const titles = [own, ...prayers].map((o) => eucharistChipTitle(o.title));
    const selected = eucharistPickIndex(c.picks.ep, prayers.length) !== null ? /** @type {number} */ (c.picks.ep) : 0;
    const values = [5, ...prayers.map((_, k) => k + 1)];
    const chosen = selected === 0 ? own : prayers[selected - 1];
    return [eucharistChoice("ep", EUCHARIST_GROUP_PICK.prayer.name, titles, selected, 0, values), ...eucharistItemsBlocks(c, chosen.items)];
  }
  if (g.options.length === 1) return eucharistItemsBlocks(c, g.options[0].items);
  const { param, name } = EUCHARIST_GROUP_PICK[g.group];
  const initial = g.group === "kyrie" ? c.defaults.kyrie - 1 : g.group === "creed" ? c.defaults.creed - 1 : 0;
  const selected = eucharistPickIndex(c.picks[param], g.options.length) ?? Math.min(initial, g.options.length - 1);
  return [
    eucharistChoice(param, name, g.options.map((o) => eucharistChipTitle(o.title)), selected, initial),
    ...eucharistItemsBlocks(c, g.options[selected].items),
  ];
}

/**
 * 2형식의 고르는 자리(기원송가, 신앙고백, 거룩하시다, ADR-086 §3). 1형식의 소제목을 두고 칩 「하지 않음」(처음)과 1형식에 인쇄된 것을
 * 둔다. 주소의 값은 1형식 묶음의 번호이고 「하지 않음」은 0이다.
 * @param {EucharistContext} c @param {"kyrie" | "creed" | "sanctus"} name @returns {RiteBlock[]}
 */
function eucharistOptionalBlocks(c, name) {
  if (name === "sanctus") {
    // 1형식 성찬기도 1양식의 소제목 「거룩하시다 Sanctus」와 그 뒤의 ⦿ 단락
    const items = (eucharistForm1Prayers(c)[0] || { items: [] }).items;
    const at = items.findIndex((it) => it.type === "heading");
    const heading = items[at];
    const text = items[at + 1];
    if (at < 0 || !heading || heading.type !== "heading" || !text || text.type !== "text") return [];
    const selected = c.picks.sanctus === 1 ? 1 : 0;
    return [
      { kind: "section", title: heading.title },
      eucharistChoice("sanctus", eucharistChipTitle(heading.title), [EUCHARIST_NONE, eucharistChipTitle(heading.title)], selected, 0, [0, 1]),
      ...(selected ? riteLineBlocks({ ...text, blank_before: false }, false, EUCHARIST_RUBRIC_TEXT) : []),
    ];
  }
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
  const items = /** @type {EucharistItem[]} */ (printed).filter((it) => it.acclamation === numbers[selected]);
  return [
    eucharistChoice("acclamation", "기념환호송", numbers.map((n) => `${n}양식`), selected, 0),
    ...items.flatMap((it, k) => riteLineBlocks(k === 0 ? { ...it, blank_before: false } : it, false, EUCHARIST_RUBRIC_TEXT)),
  ];
}

/**
 * 복음사가의 이름과 조사(받침이 있으면 「이」, 없으면 「가」). 복음서가 아니면 null.
 * @param {EucharistContext} c @returns {{ name: string, subject: string } | null}
 */
function eucharistEvangelist(c) {
  const name = c.readings.gospel ? EUCHARIST_EVANGELIST[c.readings.gospel.bookId] : undefined;
  if (!name) return null;
  const code = name.charCodeAt(name.length - 1) - 0xac00;
  return { name, subject: `${name}${code >= 0 && code % 28 !== 0 ? "이" : "가"}` };
}

/**
 * 인쇄된 단락의 차례를 블록으로. 채우는 자리(`slot`), 특정문이 대신하는 단락(`replace`), 고르는 묶음(`group`), 철(`when`)을 처리한다.
 * - 독서를 알리는 틀 바로 뒤가 독서 자리면 틀은 `eureading`의 `announce`로 옮긴다. 2형식의 `readings`는 1독서, 시편, 2독서를 차례로 내고
 *   독서마다 자리 뒤의 인쇄된 글(안내, 응답 두 줄)을 되풀이한다.
 * - 본기도 자리 바로 앞의 안내는 `collect`의 `rubric`으로 옮긴다(그날의 본기도를 찾지 못한 화면만 보인다, ADR-059 §3).
 * @param {EucharistContext} c @param {EucharistEntry[]} items @returns {RiteBlock[]}
 */
function eucharistItemsBlocks(c, items) {
  /** @type {RiteBlock[]} */
  const out = [];
  const easter = c.defaults.easterDismissal;
  const evangelist = eucharistEvangelist(c);
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const next = items[i + 1];
    if ((it.type === "text" || it.type === "slot" || it.type === "option") && it.when && (it.when === "easter") !== easter) continue;
    if (it.type === "heading") {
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
        out.push({ kind: "collect", rubric: prev && prev.type === "rubric" ? riteRubricTextOf(prev) : null });
      } else if (it.name === "gospel_acclamation" || it.name === "preface") {
        if (c.form === 1) out.push(...(eucharistProperBlocks(c, it.name, null) || []));
      } else if (it.name === "acclamation") {
        out.push(...eucharistAcclamationBlocks(c));
      } else if (it.name === "kyrie" || it.name === "creed" || it.name === "sanctus") {
        out.push(...eucharistOptionalBlocks(c, it.name));
      }
    } else if (it.type === "rubric" && it.replace === "psalm" && c.readings.psalm) {
      out.push({ kind: "eupsalm" });
    } else if (it.type === "rubric" && next && next.type === "slot" && next.name === "collect") {
      // 본기도 자리의 조각에 싣는다
    } else if (it.type === "text" && next && next.type === "slot" && ["first", "second", "readings"].includes(next.name)
      && EUCHARIST_ANNOUNCE.test((it.lines || [])[0] || "")) {
      // 독서 자리의 `announce`로 옮긴다
    } else if (it.type === "text" && it.replace && it.replace !== "psalm" && c.form === 1 && c.set) {
      out.push(...(eucharistProperBlocks(c, it.replace, it) || riteLineBlocks(it, false, EUCHARIST_RUBRIC_TEXT)));
    } else if (it.type === "text" && evangelist && (it.lines || []).some((l) => EUCHARIST_GOSPEL_BLANK.test(l))) {
      out.push(...riteLineBlocks({ ...it, lines: (it.lines || []).map((l) => l.replace(EUCHARIST_GOSPEL_BLANK, `성 ${evangelist.subject}`)) },
        false, EUCHARIST_RUBRIC_TEXT));
    } else if (it.type === "text" || it.type === "rubric") {
      out.push(...riteLineBlocks(it, false, EUCHARIST_RUBRIC_TEXT));
    }
  }
  return out;
}

/** 본기도 자리의 안내(화면의 글). 싣지 않는 안내면 null. @param {EucharistItem} it */
function riteRubricTextOf(it) {
  const blocks = riteLineBlocks(it, false, EUCHARIST_RUBRIC_TEXT);
  return blocks.length && blocks[0].kind === "rubric" ? blocks[0].text : null;
}

/**
 * 소제목 하나를 싣지 않는가(설계 §6): 그날의 2독서(또는 1독서)가 없으면 그 독서의 소제목 전체, 그날의 벌에 그 부분의 글이 없으면(성찬제정일의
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
 * 그날 싣는 부와 소제목의 차례. 지금은 예식문에 인쇄된 차례 그대로다.
 * 특별절기 예식(설계 §6-2, Task B4b)은 여기서 소제목을 빼거나(재의 수요일의 죄의 고백 등) 예식의 소제목을 넣는다(개회예식 앞, 설교 뒤 등).
 * 빼는 규칙은 그 형식에 있는 소제목에만 적용한다.
 * @param {EucharistContext} c @param {EucharistRite} rite
 * @returns {Array<{ title: string, sections: EucharistSection[] }>}
 */
function eucharistPlan(c, rite) {
  return rite.parts.map((part) => ({ title: part.title, sections: part.sections.filter((s) => !eucharistSectionDropped(c, s)) }));
}

/**
 * 소제목 하나의 블록. 사순절 1형식의 죄의 고백은 소제목 아래에 칩 「죄의 고백」, 「십계명」을 두고, 십계명이면 소제목의 항목을 십계명으로
 * 바꾼다(244쪽, 326쪽). 참회연도(세째 칩)는 Task B4b가 더한다.
 * @param {EucharistContext} c @param {EucharistSection} section @returns {RiteBlock[]}
 */
function eucharistSectionBlocks(c, section) {
  /** @type {RiteBlock[]} */
  const out = [{ kind: "section", title: section.title }];
  let items = section.items;
  const confession = section.items.some((it) => it.type === "text" && it.replace === "exhortation");
  if (c.form === 1 && c.defaults.lent && confession && c.doc.decalogue) {
    const selected = c.picks.decalogue === 2 ? 1 : 0;
    out.push(eucharistChoice("decalogue", "죄의 고백", ["죄의 고백", c.doc.decalogue.title], selected, 0));
    if (selected === 1) items = c.doc.decalogue.items;
  }
  out.push(...eucharistItemsBlocks(c, items));
  return out;
}

/**
 * 그날의 감사성찬례 예식문(ADR-086 §3-§5, 설계 §6). 화면이 차례대로 그리는 블록이다(`RiteBlock`).
 * - 맨 앞은 형식 칩(1형식이 처음), 그 뒤 2형식 머리의 안내, 부(`part`)마다 소제목과 그 글이다.
 * - 고르는 묶음은 칩과 고른 것의 글이다. 처음 값은 `eucharistDefaults`(기원송가, 신경)와 첫째이고, 2형식의 기원송가, 신앙고백, 거룩하시다는
 *   「하지 않음」이다.
 * - 1형식에는 그날의 특정문 벌(`properSetOf`)을 넣는다. 칩은 그 부분의 선택지가 둘 이상일 때만이다.
 * - 그날의 독서는 `eureading`과 `eupsalm`이 자리를 잡고, 본문은 화면이 `readings`에서 그린다.
 * 예식문이 없는 날(성 토요일 낮)은 빈 목록이다.
 * @param {EucharistRiteDoc} doc @param {EucharistDay} day @param {EucharistReadings} readings
 * @param {EucharistPicks} [picks]  주소의 고른 값(1부터). 없거나 범위 밖이면 처음 값
 * @returns {RiteBlock[]}
 */
function buildEucharistRite(doc, day, readings, picks = {}) {
  if (!riteAvailable(day)) return [];
  const form = picks.form === 2 ? 2 : 1;
  const rite = doc.rites.find((x) => x.id === `form-${form}`);
  const form1 = doc.rites.find((x) => x.id === "form-1");
  if (!rite || !form1) return [];
  const setId = form === 1 ? properSetOf(day) : null;
  /** @type {EucharistContext} */
  const c = {
    doc, form, form1, readings, picks, defaults: eucharistDefaults(day),
    set: setId ? doc.propers.sets.find((s) => s.id === setId) || null : null,
  };
  /** @type {RiteBlock[]} */
  const out = [eucharistChoice("form", "형식", ["1형식", "2형식"], form - 1, 0)];
  for (const it of rite.intro || []) out.push(...riteLineBlocks(it, false, EUCHARIST_RUBRIC_TEXT));
  for (const part of eucharistPlan(c, rite)) {
    out.push({ kind: "part", title: part.title });
    for (const section of part.sections) out.push(...eucharistSectionBlocks(c, section));
  }
  return out;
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

export { EUCHARIST_PRINCIPAL, EUCHARIST_RUBRIC_TEXT, riteAvailable, properSetOf, eucharistDefaults, buildEucharistRite, preloadEucharistRite };
