// @ts-check
"use strict";

// Daily Office lectionary engine (ADR-056). Given a date, finds the row of the prayer book's Daily Office table
// (data `lectionary/office-readings.json`, ADR-042) and splits it into Morning and Evening Prayer. No DOM.
//
// What the day IS stays with the liturgical engine (`resolveDate` — the day's coordinate and its official observance,
// transfers included). This module only maps that answer onto the office table:
//   1. a row tied to the official observance (`observance_ids` — the data repo joins the two tables, ADR-056 §4)
//   2. a dated row, from 12.17 to the day before the Baptism of the Lord (Christmas Sundays 1 and 2 excepted)
//   3. the row of the season, week and weekday
// and the evening takes the eve row whenever tomorrow's official observance has one.
//
// Three blocks, as in liturgical-engine.js:
//   OFFICE_LOOKUP  — pure functions over an index and a `resolve` function. Sliced by the vm test harness after the
//                    engine's LITURGICAL_CORE block (parseDate, addDays, dayOfWeek, liturgicalYearOf, yearAnchors).
//   OFFICE_RITE    — pure: puts the day's psalms, lessons and canticles into the printed order of Morning or Evening
//                    Prayer (data `lectionary/daily-office.json`, ADR-059 §3), and lays out Compline and Midday Prayer
//                    with their picks (ADR-068 §3, ADR-071 §3). Sliced after OFFICE_LOOKUP.
//   OFFICE_PRELOAD — fetch + promise-cached preloads and the public wrappers that read module state.

/** @typedef {import("../types.js").ResolvedDate} ResolvedDate */
/** @typedef {import("../types.js").OfficeReading} OfficeReading */
/** @typedef {import("../types.js").OfficeRowInfo} OfficeRowInfo */
/** @typedef {import("../types.js").OfficePrayer} OfficePrayer */
/** @typedef {import("../types.js").OfficeDay} OfficeDay */
/** @typedef {import("../types.js").RiteLine} RiteLine */
/** @typedef {import("../types.js").RiteSong} RiteSong */
/** @typedef {import("../types.js").RiteSection} RiteSection */
/** @typedef {import("../types.js").RiteOffice} RiteOffice */
/** @typedef {import("../types.js").RiteOption} RiteOption */
/** @typedef {import("../types.js").RiteBlock} RiteBlock */
/** @typedef {import("../types.js").RitePicks} RitePicks */
/** @typedef {import("../types.js").Observance} Observance */
/** @typedef {import("../types.js").RiteScheduleKey} RiteScheduleKey */
/** @typedef {import("../types.js").RiteScheduleSeason} RiteScheduleSeason */
/** @typedef {import("../types.js").RiteScheduleEntry} RiteScheduleEntry */
/** @typedef {import("../types.js").EucharistItem} EucharistItem */

/**
 * 표의 한 줄(데이터 레코드). 읽는 칸만 적는다.
 * @typedef {{
 *   id: string, type: string, season: string | null, week: number | null, weekday: string | null, date: string | null,
 *   name: string | null, cycle: 1 | 2 | null, title: string, observance_ids?: string[],
 *   readings: Array<OfficeReading & { office: "morning" | "evening" | "day", when?: { weekday?: string } }>,
 * }} OfficeRow
 */
/**
 * @typedef {{
 *   byObservance: Map<string, OfficeRow[]>, eveByObservance: Map<string, OfficeRow>,
 *   byDate: Map<string, OfficeRow[]>, byCoord: Map<string, OfficeRow[]>,
 * }} OfficeIndex
 */

import { parseDate, addDays, dayOfWeek, liturgicalYearOf, yearAnchors, isComputableDate, preloadCalendar, resolveDate } from "./liturgical-engine.js";

const DATA_DIR = "/data";   // data-fetch.js does not export it (liturgical-engine.js keeps its own copy too)
/** @type {OfficeIndex | null} */
let officeIndex = null;
/** @type {Promise<OfficeIndex> | null} */
let officePromise = null;
/** @type {Map<string, RiteOffice> | null} */
let riteOffices = null;
/** @type {Promise<Map<string, RiteOffice>> | null} */
let ritePromise = null;

// ── BEGIN OFFICE_LOOKUP ──
// Exercised by tests/unit/office-engine.test.js (synthetic rows) and, against the real tables,
// tests/unit/office-engine.data.test.js.

/** 표의 요일 낱말. 엔진의 절기 위치는 주일의 요일이 null이라 여기서 센다(설계 문서 §4 「어긋나는 곳」). */
const OFFICE_WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
/** 한 기도 안의 차례: 시편, 1독서(구약), 2독서(서신), 복음(기도서 508쪽). */
const OFFICE_SLOT_ORDER = { psalm: 0, first: 1, second: 2, gospel: 3 };
/** 날짜의 줄을 쓰기 시작하는 날(기도서 511쪽 「12월 17일부터 1월 12일까지는 해당 날짜의 독서를 사용한다」). */
const OFFICE_DATED_FROM = "12.17";

/** @param {unknown} season @param {unknown} week @param {unknown} weekday */
function officeCoordKey(season, week, weekday) {
  return `${season}|${week}|${weekday}`;
}

/**
 * 표를 찾는 색인. 줄을 세 가지 키로 나눈다(데이터 `_meta.lookup`, ADR-056 §4).
 * - `observance_ids`가 있는 줄은 달력 표의 그 전례일을 지키는 날의 줄이다. 전일과 전야(`type: "eve"`)는 그 전날 저녁의 줄이다.
 *   인쇄된 날짜(`date`)로 찾지 않는다. 축일이 옮겨지면 줄도 함께 옮겨진다(ADR-056 §2).
 * - 절기와 주와 요일이 있는 줄은 그 자리의 줄이다. 전례일 id가 함께 있어도 두 길이 같은 줄을 낸다.
 * - 나머지는 날짜의 줄이다(12월 17일부터 1월 12일까지).
 * @param {{ entries?: OfficeRow[] } | null | undefined} table
 * @returns {OfficeIndex}
 */
function buildOfficeIndex(table) {
  /** @type {OfficeIndex} */
  const oix = { byObservance: new Map(), eveByObservance: new Map(), byDate: new Map(), byCoord: new Map() };
  /** @param {Map<string, OfficeRow[]>} map @param {string} key @param {OfficeRow} row */
  const push = (map, key, row) => {
    const rows = map.get(key);
    if (rows) rows.push(row);
    else map.set(key, [row]);
  };
  for (const row of (table && table.entries) || []) {
    const ids = row.observance_ids || [];
    if (row.type === "eve") {
      for (const id of ids) oix.eveByObservance.set(id, row);
      continue;
    }
    for (const id of ids) push(oix.byObservance, id, row);
    if (row.season && row.weekday) push(oix.byCoord, officeCoordKey(row.season, row.week, row.weekday), row);
    else if (row.date && !ids.length) push(oix.byDate, row.date, row);
  }
  return oix;
}

/**
 * 성무일과의 해(ADR-056 §1). 그날이 속한 전례년의 대림 1주일이 짝수 해에 있으면 해 1, 홀수 해에 있으면 해 2다(기도서 508쪽, 470쪽 표).
 * 달력 해의 홀짝으로 정하는 감사성찬례 평일의 해와 12월에 반대가 된다.
 * @param {string} dateStr @returns {1 | 2 | null} 잘못된 날짜면 null
 */
function officeCycleOf(dateStr) {
  const ly = liturgicalYearOf(dateStr);   // 그 전례년이 끝나는 해. 대림 1주일은 그 앞 해에 있다
  if (!Number.isFinite(ly)) return null;
  return (ly - 1) % 2 === 0 ? 1 : 2;
}

/** 줄들 가운데 그 해의 줄. 해가 정해지지 않은 줄(`cycle: null`)은 두 해에 같이 쓴다. @param {OfficeRow[] | undefined} rows @param {1 | 2} cycle */
function officeRowFor(rows, cycle) {
  return (rows && rows.find((r) => r.cycle === cycle || r.cycle === null)) || null;
}

/**
 * 그날의 줄(아침기도의 줄이고, 전일이나 전야가 없으면 저녁기도의 줄이다). 찾는 차례는 ADR-056 §2의 표다.
 * 표에 없는 축일과 기념일의 날에는 그날의 다른 줄을 읽으므로, 지정 전례일의 줄이 없으면 날짜나 절기의 줄로 내려간다.
 * @param {OfficeIndex} oix @param {ResolvedDate} resolved @param {1 | 2} cycle
 * @returns {OfficeRow | null}
 */
function officeRowOf(oix, resolved, cycle) {
  // 1. 지키는 축일과 이름 있는 날. 감사성찬례의 엔진이 정한 지정 전례일이 기준이라 옮긴 축일은 옮긴 날에 온다.
  //    가까운 주일로 옮겨 지킬 수 있는 날(선택 봉헌)은 본래 날짜다. 엔진의 활성화 집합이 비어 있어 지정 전례일이 그대로 본래 날짜에 있다
  //    (`setActivatedOptionals`를 부르는 곳이 생기면 여기서는 활성화하지 않은 결과를 받아야 한다).
  const official = resolved.official ? resolved.official.observance.id : null;
  const feast = official ? officeRowFor(oix.byObservance.get(official), cycle) : null;
  if (feast) return feast;
  const { coord, date } = resolved;
  const md = `${date.slice(5, 7)}.${date.slice(8, 10)}`;
  // 2. 날짜의 줄. 12월 17일부터 주의 세례 주일 전날(성탄절기의 끝)까지이고 대림 3주일과 4주일도 날짜의 줄이다.
  //    성탄 1주일과 2주일만 주일의 줄을 쓴다(엔진이 그 주일에 주 번호 1, 2를 준다).
  const christmasSunday = coord.season === "christmas" && coord.type === "sunday" && coord.week !== null;
  const dated = (coord.season === "advent" && md >= OFFICE_DATED_FROM) || (coord.season === "christmas" && !christmasSunday);
  if (dated) return officeRowFor(oix.byDate.get(md), cycle);
  // 3. 절기와 주와 요일. 재의 수요일부터 그 토요일까지는 사순 0주, 성주간은 사순 6주다(ADR-042 §3). 엔진은 두 곳에 주 번호를 주지 않는다.
  let week = coord.week;
  if (coord.season === "lent" && week === null) {
    const y = Number(date.slice(0, 4));
    const palm = addDays(yearAnchors(y).easter, -7);
    week = palm !== null && date >= palm ? 6 : 0;
  }
  return officeRowFor(oix.byCoord.get(officeCoordKey(coord.season, week, OFFICE_WEEKDAYS[dayOfWeek(date)])), cycle);
}

/**
 * 조건이 달린 칸(`when`, 「* 토요일이면 시편 136」)을 푼다(ADR-042 §3). 그날이 조건에 맞으면 같은 자리(`slot`과 `office`)의 조건 없는 칸을
 * 대신하고, 맞지 않으면 뺀다.
 * @param {OfficeRow["readings"]} readings @param {string} dateStr
 * @returns {OfficeRow["readings"]}
 */
function officeReadingsOn(readings, dateStr) {
  const weekday = OFFICE_WEEKDAYS[dayOfWeek(dateStr)];
  const met = readings.filter((r) => r.when && r.when.weekday === weekday);
  return readings.filter((r) => (r.when ? met.includes(r) : !met.some((c) => c.slot === r.slot && c.office === r.office)));
}

/** 화면에 넘기는 칸 — 아침과 저녁의 구별(`office`)과 조건(`when`)은 이미 풀었으므로 뗀다. @param {OfficeRow["readings"][number]} r @returns {OfficeReading} */
function officeReadingOf(r) {
  /** @type {OfficeReading} */
  const out = { slot: r.slot, bookId: r.bookId, label: r.label, refs: r.refs };
  if (r.or) out.or = r.or;
  if (r.partial) out.partial = true;
  return out;
}

/** @param {OfficeRow | null} row @returns {OfficeRowInfo | null} */
function officeRowInfo(row) {
  return row ? { id: row.id, title: row.title, name: row.name, cycle: row.cycle, eve: row.type === "eve" } : null;
}

/**
 * 그날의 아침기도와 저녁기도(ADR-056 §2, §3).
 * - 시편은 표가 나눈 대로다. 아침과 저녁을 나누지 않은 시편 칸(저녁 시편이 없는 줄)은 아침기도의 것이다.
 * - 하루의 독서 셋은 아침에 1독서(구약), 저녁에 2독서(서신)와 복음이다. 아침이나 저녁이 인쇄된 칸은 인쇄된 대로다.
 * - 저녁 시편이 없는 줄(12월 24일, 1월 5일, 1월 12일, 부활 6주 수요일, 부활 7주 토요일)은 아침에 독서 셋을 모두 싣는다. 저녁은 전일의 줄이 맡는다.
 * - 다음 날 지키는 축일에 전일이나 전야의 줄이 있으면 저녁은 언제나 그 줄이다. 그날이 주일이나 대축일이어도 같다.
 * @param {OfficeIndex} oix @param {string} dateStr
 * @param {(dateStr: string) => ResolvedDate | null} resolve  그날의 전례일(`resolveDate`). 계산 범위 밖이면 null
 * @returns {OfficeDay | null} 잘못된 날짜이거나 교회력에 없는 날이면 null
 */
function officeDayIn(oix, dateStr, resolve) {
  const resolved = resolve(dateStr);
  const cycle = officeCycleOf(dateStr);
  if (!resolved || cycle === null) return null;
  const row = officeRowOf(oix, resolved, cycle);
  const tomorrow = addDays(dateStr, 1);
  const next = tomorrow !== null ? resolve(tomorrow) : null;
  const eve = (next && next.official && oix.eveByObservance.get(next.official.observance.id)) || null;

  const items = row ? officeReadingsOn(row.readings, dateStr) : [];
  const hasEveningPsalm = items.some((r) => r.slot === "psalm" && r.office === "evening");
  /** @type {OfficeRow["readings"]} */
  const morning = [];
  /** @type {OfficeRow["readings"]} */
  let evening = [];
  for (const r of items) {
    if (r.office === "morning") morning.push(r);
    else if (r.office === "evening") evening.push(r);
    else if (r.slot === "psalm" || r.slot === "first" || !hasEveningPsalm) morning.push(r);
    else evening.push(r);
  }
  if (eve) evening = officeReadingsOn(eve.readings, dateStr);
  /** @param {OfficeRow["readings"]} list */
  const inOrder = (list) => list
    .map((r, i) => ({ r, i }))
    .sort((a, b) => (OFFICE_SLOT_ORDER[a.r.slot] - OFFICE_SLOT_ORDER[b.r.slot]) || (a.i - b.i))
    .map(({ r }) => officeReadingOf(r));
  return {
    date: dateStr,
    cycle,
    morning: { row: officeRowInfo(row), readings: inOrder(morning) },
    evening: { row: officeRowInfo(eve || row), readings: inOrder(evening) },
  };
}
// ── END OFFICE_LOOKUP ──

// ── BEGIN OFFICE_RITE ──
// Exercised by tests/unit/office-engine.test.js (synthetic offices) and, against the real rite,
// tests/unit/office-engine.data.test.js.

/** 송영의 첫머리. 본문을 전례시편이나 송가에서 읽는 시편과 송가는 인쇄된 글(`body`)의 송영 앞이 본문의 자리다. */
const RITE_GLORIA_START = "영광이 성부와 성자와 성령께";
/**
 * 예식문 데이터가 기간(`when`, `schedule_seasons`)의 처음과 끝에 적는 날의 이름과 그해의 날짜(`yearAnchors`의 칸, 그 날에서 며칠).
 * 성 토요일은 부활주일 전날이다.
 */
const RITE_ANCHORS = /** @type {const} */ ({
  "t-대림1주일": ["advent1", 0], "t-재의-수요일": ["ash", 0], "t-성-토요일": ["easter", -1],
  "t-부활대축일": ["easter", 0], "t-성령강림대축일": ["pentecost", 0],
});

/**
 * 기간의 한쪽 끝(달력 표의 id나 「월.일」)이 그해의 어느 날인가. 모르는 이름이면 null이다.
 * @param {string} key @param {number} year @returns {string | null}
 */
function riteDayOf(key, year) {
  const md = /^(\d\d)\.(\d\d)$/.exec(key);
  if (md) return `${String(year).padStart(4, "0")}-${md[1]}-${md[2]}`;
  if (!Object.hasOwn(RITE_ANCHORS, key)) return null;
  const [anchor, offset] = RITE_ANCHORS[/** @type {keyof typeof RITE_ANCHORS} */ (key)];
  return addDays(yearAnchors(year)[anchor], offset);
}

/**
 * 그날이 그 기간(처음과 끝을 모두 포함)에 있는가. 기간은 한 해 안에 있다(부활주일부터 성령강림주일까지). 끝을 모르면 쓰지 않는 기간으로 본다.
 * @param {{ from: string, to: string }} when @param {string} dateStr "YYYY-MM-DD"
 */
function riteWhenCovers(when, dateStr) {
  const year = Number(dateStr.slice(0, 4));
  const from = riteDayOf(when.from, year);
  const to = riteDayOf(when.to, year);
  return from !== null && to !== null && from <= dateStr && dateStr <= to;
}

/** @param {RiteLine | RiteSong | RiteOption | undefined} it @returns {it is RiteSong} */
function isRiteSong(it) {
  return !!it && (it.type === "psalm" || it.type === "canticle");
}

/**
 * 화면에 보일 안내의 글(ADR-059 §5). 데이터는 기도서에 인쇄된 대로 두고, 화면에는 끝만 바꾼 경어체로 보인다(사용자 결정 2026-11-30).
 * 값이 null인 안내는 싣지 않는다(§3): 송영이 시편마다 붙어 가리키는 「아래」가 없는 안내, 뒤의 두 줄이 기호로 말하는 사람을 보이는 안내,
 * 화면에 그날의 독서가 이미 실려 있는 성서독서의 첫 안내다.
 * 표에 없는 안내는 인쇄된 글 그대로다. 아침기도와 저녁기도가 싣는 안내가 모두 표에 있는지는 실데이터 유닛이 본다.
 * @type {ReadonlyMap<string, string | null>}
 */
const RITE_RUBRIC_TEXT = new Map([
  ["개회성가 또는 묵상으로 시작할 수 있다. 성호경으로 시작할 수 있다.", "개회성가 또는 묵상으로 시작할 수 있습니다. 성호경으로 시작할 수 있습니다."],
  ["아래의 시편 중에 하나를 선택한다.", "아래의 시편 중에 하나를 선택합니다."],
  ["부활주일에서 성령강림주일까지는 아래의 송가를 사용한다.", "부활주일에서 성령강림주일까지는 아래의 송가를 사용합니다."],
  ["성시 끝마다 아래 송영을 한다.", null],
  ["성서독서는 하나 또는 둘을 할 수 있다.", null],
  ["성서독서는 하나 또는 둘을 읽을 수 있다.", null],
  ["독서 후 다음과 같이 말한다.", null],
  ["성서낭독 후에 독서자는 말한다.", null],
  ["여기서 특별한 의향의 기도를 드릴 수 있다.", "여기서 특별한 의향의 기도를 드릴 수 있습니다."],
  ["교회력에 따른 오늘의 본기도를 드린다.", "교회력에 따른 오늘의 본기도를 드립니다."],
  ["앞에서 하지 않았다면 여기서 특별한 의향의 기도를 드릴 수 있다.", "앞에서 하지 않았다면 여기서 특별한 의향의 기도를 드릴 수 있습니다."],
  ["위의 기도 대신에 아래 별세자를 위한 기도를 드릴 수 있다.", "위의 기도 대신에 아래 별세자를 위한 기도를 드릴 수 있습니다."],
  ["마감성가를 부를 수 있다.", "마감성가를 부를 수 있습니다."],
  ["마침성가를 부를 수 있다.", "마침성가를 부를 수 있습니다."],
  // 밤기도(170-178쪽)의 안내(ADR-068 §3). 「여기서 특별한 의향의 기도를 드릴 수 있다.」는 위에 있다
  ["밤기도는 하루의 일과를 끝맺고 잠자기 전에 드리는 기도이다. 잠시 묵상하거나 성가를 부름으로 시작할 수 있다.",
    "밤기도는 하루의 일과를 끝맺고 잠자기 전에 드리는 기도입니다. 잠시 묵상하거나 성가를 부름으로 시작할 수 있습니다."],
  ["잠시 묵상한다.", "잠시 묵상합니다."],
  ["아래 시편 중 한두 편을 낭송한다.", "아래 시편 중 한두 편을 낭송합니다."],
  ["아래의 성서구절이나 다른 적절한 독서를 선택할 수 있다.", "아래의 성서구절이나 다른 적절한 독서를 선택할 수 있습니다."],
  ["다음에 인도자는 아래 본기도 중 하나를 선택한다.", "다음에 인도자는 아래 본기도 중 하나를 선택합니다."],
  ["이어서 다음 기도 중 하나를 선택한다.", "이어서 다음 기도 중 하나를 선택합니다."],
  // 낮기도(158-162쪽)의 안내(ADR-071 §3). 「아래 시편 중 한두 편을 낭송한다.」와 「여기서 특별한 의향의 기도를 드릴 수 있다.」는 위에 있다
  ["낮기도는 아침 저녁기도 사이 정오를 전후하여 드리는 기도이다.", "낮기도는 아침 저녁기도 사이 정오를 전후하여 드리는 기도입니다."],
  ["인도자는 아래의 성서 구절 중에 선택하거나 또는 다른 적절한 독서를 할 수 있다.",
    "인도자는 아래의 성서 구절 중에 선택하거나 또는 다른 적절한 독서를 할 수 있습니다."],
  ["여기에서 침묵이나 영적 독서로 묵상을 인도할 수 있다.", "여기에서 침묵이나 영적 독서로 묵상을 인도할 수 있습니다."],
  ["인도자는 다음 기도 중 하나를 하며, 필요하다면 오늘의 본기도를 한다.", "인도자는 다음 기도 중 하나를 하며, 필요하다면 오늘의 본기도를 합니다."],
  // 183-191쪽 송가 앞의 안내. 요일별 송가는 배정표가 이미 그날의 송가를 골랐다(ADR-059 §3, 2026-11-30)
  ["특별히 부활절기에 알맞다.", null],
  ["특별히 사순절기나 참회 전례에 사용한다.", null],
]);

/**
 * 인쇄된 행을 이어 한 문단으로 싣는 소제목(ADR-059 §5, 사용자 결정 2026-11-30). 오늘의 본기도와 같은 자리의 기도이고, 인쇄된 행은 지면의 폭에서
 * 넘어간 것이다. 계응, 사도신경, 주의 기도, 마침기도는 함께 읽는 자리라 인쇄된 행대로 둔다.
 * @type {ReadonlySet<string>}
 */
const RITE_PROSE_SECTIONS = new Set(["은혜를 구하는 기도", "선교를 위한 기도", "평화를 위한 기도", "보호를 구하는 기도"]);

/**
 * 인쇄된 안내를 화면의 글로(`RITE_RUBRIC_TEXT`). 싣지 않는 안내는 null이다. 감사성찬례 예식문은 제 표(`EUCHARIST_RUBRIC_TEXT`)를 넘긴다.
 * @param {RiteLine | EucharistItem} it @param {ReadonlyMap<string, string | null>} [table] @returns {string | null}
 */
function riteRubricText(it, table = RITE_RUBRIC_TEXT) {
  const printed = it.text || (it.lines || []).join(" ");
  return table.has(printed) ? table.get(printed) ?? null : printed;
}

/**
 * 인쇄된 단락 하나. 안내는 이은 문단(`text`)으로, 기도와 시는 인쇄된 행(`lines`)으로 싣는다. 싣지 않는 안내는 빈 목록이다. `prose`면 행을
 * 이어 한 문단으로 싣는다(`RITE_PROSE_SECTIONS`). `gap`은 기도서가 앞에 빈 줄을 찍은 단락이다(데이터의 `blank_before`, 사용자 결정 2026-12-04).
 * `gloria`는 끝 송영의 첫 줄로 시작하는 단락이고(시작송가의 계응에서는 인도자의 줄, 시편과 송가에서는 회중의 송영), 화면이 어디서나 그 앞을
 * 띄운다(사용자 요청 2026-12-04).
 * 감사성찬례 예식문(`eucharist-rite.js`)도 이 함수를 쓰고 안내의 표(`table`)만 제 것을 넘긴다.
 * @param {RiteLine | EucharistItem} it @param {boolean} [prose] @param {ReadonlyMap<string, string | null>} [table]
 * @returns {RiteBlock[]}
 */
function riteLineBlocks(it, prose = false, table = RITE_RUBRIC_TEXT) {
  if (it.type === "rubric") {
    const text = riteRubricText(it, table);
    return text === null ? [] : [{ kind: "rubric", text }];
  }
  const lines = it.lines || (it.text ? [it.text] : []);
  return [{
    kind: "line", role: it.role || null, mark: it.mark || null, lines: prose && lines.length > 1 ? [lines.join(" ")] : lines,
    continues: !!it.continues, gap: !!it.blank_before, gloria: !!lines[0]?.startsWith(RITE_GLORIA_START),
  }];
}

/**
 * 시편이나 송가 하나: 이름, 인쇄된 글, 본문. 본문을 전례시편이나 송가에서 읽는 것(`ref`)은 인쇄된 글의 송영 앞에 본문을 둔다. 시므온송가는
 * 후렴, 본문, 송영, 후렴의 차례다(165쪽). 송영이 없으면 인쇄된 글 뒤다. 절로 인쇄된 본문(부활송가)은 한 덩이로 묶는다.
 * @param {RiteSong} song @returns {RiteBlock[]}
 */
function riteSongBlocks(song) {
  /** @type {RiteBlock[]} */
  const out = [{ kind: "title", text: song.title, source: song.source || null }];
  const body = song.body || [];
  const gloriaAt = body.findIndex((b) => (b.lines || [])[0]?.startsWith(RITE_GLORIA_START));
  const textAt = !song.ref ? -1 : gloriaAt < 0 ? body.length : gloriaAt;
  /** @type {Array<{ n: number, lines: string[] }>} */
  let verses = [];
  const flush = () => {
    if (verses.length) out.push({ kind: "verses", verses });
    verses = [];
  };
  body.forEach((b, i) => {
    // 본문 앞에 인쇄된 절은 본문보다 먼저다
    if (i === textAt && song.ref) {
      flush();
      out.push({ kind: "song", ref: { ...song.ref, verseSpec: song.ref.verseSpec || "all" }, label: song.title });
    }
    if (b.type === "verse") {
      verses.push({ n: b.n || verses.length + 1, lines: b.lines || [] });
      return;
    }
    flush();
    out.push(...riteLineBlocks(b));
  });
  flush();
  if (song.ref && textAt === body.length) out.push({ kind: "song", ref: { ...song.ref, verseSpec: song.ref.verseSpec || "all" }, label: song.title });
  return out;
}

/**
 * 독서 뒤에 하는 송가(기도서 182쪽 「모든 독서 후에는 송가를 한다」, 「독서가 하나일 경우 첫 번째 송가를 한다」). 독서가 하나면 첫째 송가만,
 * 둘이면 독서마다 하나다. 셋이면 구약, 송가, 서신, 송가, 복음이고 복음 뒤에는 없다(ADR-059 §3).
 * @param {number} i  몇째 독서인가(0부터) @param {RiteSong[]} pairs  예식문에 인쇄된 송가의 짝(번호 차례)
 * @returns {RiteSong | null}
 */
function riteCanticleAfter(i, pairs) {
  return i < 2 && i < pairs.length ? pairs[i] : null;
}

/**
 * 송가 배정표의 「대축일, 주의 축일」 줄을 쓰는 전례일(ADR-059 §3, 사용자 결정 2026-11-30). 기도서의 대축일 일곱(성탄일은 세 미사의 전례일)과
 * 주요축일(가)(교회력 데이터의 `major_feast` A, 「그리스도의 생애와 관련있는 축일」)이다. 재의 수요일, 성 목요일, 성 금요일, 성 토요일, 부활밤은
 * 데이터의 등급이 같은 `principal`이지만 기도서의 대축일 목록에 없다.
 */
const RITE_SCHEDULE_PRINCIPAL = new Set([
  "d1225-성탄-밤", "d1225-성탄-새벽", "d1225-성탄-낮", "d0106-공현대축일", "t-부활대축일", "t-승천대축일", "t-성령강림대축일",
  "t-성삼위일체대축일", "d1101-모든-성인의-날",
]);
/** `dayOfWeek`의 값(0 = 주일) 차례의 배정표 요일 키. */
const RITE_WEEKDAYS = /** @type {const} */ (["sun", "mon", "tue", "wed", "thu", "fri", "sat"]);

/** 「대축일, 주의 축일」 줄을 쓰는 전례일인가(`RITE_SCHEDULE_PRINCIPAL`). @param {Observance | null | undefined} obs */
function riteScheduleFeast(obs) {
  return !!obs && (RITE_SCHEDULE_PRINCIPAL.has(obs.id) || (obs.rank === "major_feast" && obs.priority_group === "A"));
}

/**
 * 송가 배정표의 어느 줄인가(ADR-059 §3). 전일이나 전야의 줄을 쓰는 저녁은 다음 날이 「대축일, 주의 축일」이면 그 줄이다(다음 날이 주일이어도.
 * 본기도와 같은 규칙). 그 밖에는 주일이면 주일 줄이고(주일의 통상 송가는 그 줄과 같고 절기 줄만 다르다. 부활주일과 성령강림주일은 부활절 송가),
 * 그날이 「대축일, 주의 축일」이면 그 줄, 나머지는 요일 줄이다.
 * @param {string} dateStr "YYYY-MM-DD" @param {boolean} eve  전일이나 전야의 줄을 쓰는 저녁인가
 * @param {Observance | null} today  그날의 지정 전례일 @param {Observance | null} next  다음 날의 지정 전례일(전야가 아니면 읽지 않는다)
 * @returns {RiteScheduleKey}
 */
function riteScheduleKey(dateStr, eve, today, next) {
  if (eve && riteScheduleFeast(next)) return "feast";
  const weekday = RITE_WEEKDAYS[dayOfWeek(dateStr)];
  if (weekday === "sun") return "sun";
  return riteScheduleFeast(today) ? "feast" : weekday;
}

/**
 * 그날 쓰는 절기 줄(데이터의 `schedule_seasons`). 대림절, 사순절, 부활절 밖이면 null이다.
 * @param {Partial<Record<RiteScheduleSeason, { from: string, to: string }>>} seasons @param {string} dateStr
 * @returns {RiteScheduleSeason | null}
 */
function riteScheduleSeason(seasons, dateStr) {
  for (const season of /** @type {const} */ (["advent", "lent", "easter"])) {
    const when = seasons[season];
    if (when && riteWhenCovers(when, dateStr)) return season;
  }
  return null;
}

/**
 * 요일별 송가(ADR-059 §3). 1독서 뒤와 2독서 뒤의 송가를 차례로 낸다. 자리마다 절기 줄(같은 `after`), 통상 줄, 예식문에 인쇄된 짝의 차례로
 * 찾는다(표가 비운 자리는 인쇄된 짝. 목요일 아침의 2독서 뒤가 그렇다). 송가는 그 예식에 인쇄된 짝에 있으면 그것을, 없으면 183-191쪽의 것을
 * 쓴다(제목, 출처, 인쇄된 송영). 데이터에 배정표가 없으면(옛 파일) null이고, 부르는 쪽은 인쇄된 짝을 쓴다.
 * @param {Map<string, RiteOffice>} offices @param {"morning" | "evening"} tab @param {string} dateStr "YYYY-MM-DD"
 * @param {OfficePrayer} prayer  그 기도의 독서(전일이나 전야의 줄인지 본다)
 * @param {(date: string) => ResolvedDate | null} resolve  그날의 전례(엔진의 `resolveDate`)
 * @returns {RiteSong[] | null}
 */
function riteCanticlesOf(offices, tab, dateStr, prayer, resolve) {
  const office = offices.get(tab);
  const canticles = offices.get("canticles");
  if (!office || !canticles || !canticles.schedule || !canticles.schedule_seasons) return null;
  /** @param {string | null} d */
  const observanceOf = (d) => {
    const r = d ? resolve(d) : null;
    return r && r.official ? r.official.observance : null;
  };
  const eve = tab === "evening" && !!prayer.row && prayer.row.eve;
  const key = riteScheduleKey(dateStr, eve, observanceOf(dateStr), eve ? observanceOf(addDays(dateStr, 1)) : null);
  const cells = canticles.schedule.find((r) => r.key === key)?.offices[tab] || {};
  const season = riteScheduleSeason(canticles.schedule_seasons, dateStr);
  const printed = /** @type {RiteSong[]} */ ((office.sections.find((s) => s.fill === "canticles")?.items || []).filter(isRiteSong));
  // 이 예식의 `sections`는 소제목이 아니라 송가 항목이다(183-191쪽)
  const pages = /** @type {RiteSong[]} */ (/** @type {unknown} */ (canticles.sections)).filter(isRiteSong);
  /** @param {number} chapter */
  const songOf = (chapter) => {
    // The schedule names a chapter of the canticle book only; a psalm printed in the same section must not match
    /** @param {RiteSong} x */
    const is = (x) => !!x.ref && x.ref.bookId === "cant" && x.ref.chapter === chapter;
    return printed.find(is) || pages.find(is) || null;
  };
  /** @type {RiteSong[]} */
  const out = [];
  for (const after of [1, 2]) {
    /** @param {RiteScheduleEntry[] | undefined} list */
    const at = (list) => (list || []).find((e) => e.after === after) || null;
    const entry = (season && at(cells[season])) || at(cells.default);
    const song = (entry && songOf(entry.chapter)) || printed.find((x) => x.n === after) || null;
    if (!song) break;   // keep positions aligned: a gap would shift the second canticle under the first lesson
    out.push(song);
  }
  return out;
}

/**
 * 독서를 알리는 말. 인쇄된 틀 「1(2)독서는 (   )의 말씀입니다.」에 몇째 독서인지와 책의 이름을 넣는다. 틀이 그 모양이 아니면 같은 문장을 새로 쓴다.
 * @param {string} template @param {number} n @param {string} book
 */
function riteAnnounce(template, n, book) {
  const filled = template.replace(/^\d+\(\d+\)독서/, `${n}독서`).replace(/\(\s*\)/, book);
  return filled !== template && filled.includes(book) && filled.startsWith(`${n}독서`) ? filled : `${n}독서는 ${book}의 말씀입니다.`;
}

/**
 * 아침기도나 저녁기도의 예식문을 그날의 것으로 채운다(ADR-059 §3). 차례는 데이터의 소제목 차례 그대로이고, 채우는 자리는 넷이다(`fill`).
 * - 시편(`psalms`): 그날의 시편 칸. 인쇄된 송영은 따로 싣지 않고 칸에 넘겨(기호와 말하는 사람까지), 화면이 시편 한 편이 끝날 때마다 싣는다.
 * - 독서(`readings`)와 송가(`canticles`): 독서 하나 뒤에 송가 하나를 번갈아 싣는다. 독서 자리의 인쇄된 글(안내, 알리는 틀, 독서 뒤에 하는 말)은
 *   독서마다 되풀이하고, 알리는 틀 앞의 글은 첫 독서에만 둔다(인쇄된 첫 안내 「성서독서는 하나 또는 둘을 할 수 있다」는 `RITE_RUBRIC_TEXT`가
 *   싣지 않는다). 송가 자리의 안내(고르는 법)는 싣지 않는다.
 * - 본기도(`collect`): 인쇄된 「기도합시다」 뒤가 본기도의 자리다. 본기도를 찾으라는 안내는 조각에 실어, 그날의 본기도를 찾지 못한 화면만 보인다.
 * 그 밖의 자리에서 시편이나 송가가 이어 인쇄되어 있으면 고르는 것이다. 둘 이상이면 제목의 칩(`choice`)을 두고 고른 하나만 싣는다. 칩이 이름을
 * 보이므로 고른 것의 제목은 싣지 않는다(사용자 결정 2026-11-30). 예식문 데이터에서 그런 묶음은 아침기도 시작송가의 초대 시편뿐이라, 주소의
 * 값(`invitatory`)이 그 묶음에서 고른다. 쓰는 기간이 정해진 것(`when`)은 그 기간에만 싣고, 그때는 대신하는 것(`replaces`)을 뺀다. 묶음이
 * 통째로 빠지면 바로 앞의 안내도 뺀다.
 * 안내는 화면의 글(경어체)로 바꾸고, 싣지 않는 안내는 뺀다(`RITE_RUBRIC_TEXT`).
 * @param {RiteOffice} office @param {OfficePrayer} prayer @param {string} dateStr "YYYY-MM-DD"
 * @param {number | null} [invitatory]  고르는 묶음의 몇째인가(1부터, 주소의 `invitatory`). 없거나 묶음의 수를 넘으면 첫째다
 * @param {RiteSong[] | null} [canticles]  독서 후 송가(1독서 뒤, 2독서 뒤). 요일별 송가(`riteCanticlesOf`)이고, 없으면 예식문에 인쇄된 짝이다
 * @returns {RiteBlock[]}
 */
function buildRite(office, prayer, dateStr, invitatory = null, canticles = null) {
  /** @type {RiteBlock[]} */
  const out = [];
  for (const it of office.intro || []) out.push(...riteLineBlocks(it));
  const psalms = prayer.readings.filter((r) => r.slot === "psalm");
  const lessons = prayer.readings.filter((r) => r.slot !== "psalm");
  const readingsSection = office.sections.find((s) => s.fill === "readings") || null;

  for (const section of office.sections) {
    const items = section.items || [];
    if (section.fill === "readings") continue;
    if (section.fill === "canticles") {
      const printed = readingsSection ? /** @type {RiteLine[]} */ (readingsSection.items.filter((it) => !isRiteSong(it))) : [];
      const announceAt = printed.findIndex((it) => it.type === "text");
      const announce = announceAt < 0 ? null : printed[announceAt];
      // An empty list would drop every canticle; fall back to the printed pairs as for null
      const pairs = canticles && canticles.length ? canticles : items.filter(isRiteSong).sort((a, b) => (a.n || 0) - (b.n || 0));
      lessons.forEach((reading, i) => {
        out.push({ kind: "section", title: readingsSection ? readingsSection.title : "성서독서" });
        if (i === 0) for (const it of printed.slice(0, Math.max(announceAt, 0))) out.push(...riteLineBlocks(it));
        out.push({ kind: "reading", n: i + 1, reading, announce: announce ? (announce.lines || [])[0] || null : null });
        for (const it of printed.slice(announceAt + 1)) out.push(...riteLineBlocks(it));
        const canticle = riteCanticleAfter(i, pairs);
        if (canticle) out.push({ kind: "section", title: section.title }, ...riteSongBlocks(canticle));
      });
      continue;
    }
    if (section.fill === "psalms") {
      const lines = /** @type {RiteLine[]} */ (items.filter((it) => !isRiteSong(it)));
      const gloria = lines.find((it) => it.type === "text") || null;
      out.push({ kind: "section", title: section.title });
      for (const it of lines) if (it !== gloria) out.push(...riteLineBlocks(it));
      // 인쇄된 송영의 기호와 말하는 사람도 넘겨, 화면이 시편마다 붙이는 송영에 그대로 보인다(ADR-059 §5)
      const printed = gloria ? { role: gloria.role || null, mark: gloria.mark || null, lines: gloria.lines || [] } : null;
      for (const reading of psalms) out.push({ kind: "psalms", reading, gloria: printed });
      continue;
    }
    out.push({ kind: "section", title: section.title });
    if (section.fill === "collect") {
      const lines = /** @type {RiteLine[]} */ (items.filter((it) => !isRiteSong(it)));
      for (const it of lines) if (it.type !== "rubric") out.push(...riteLineBlocks(it));
      const rubric = lines.find((it) => it.type === "rubric");
      out.push({ kind: "collect", rubric: rubric ? riteRubricText(rubric) || null : null });
      continue;
    }
    const songs = items.filter(isRiteSong);
    const inSeason = songs.filter((x) => x.when && riteWhenCovers(x.when, dateStr));
    const replaced = new Set(inSeason.flatMap((x) => x.replaces || []));
    /** @param {RiteSong} x */
    const shown = (x) => (x.when ? inSeason.includes(x) : !(x.n !== undefined && replaced.has(x.n)));
    for (let i = 0; i < items.length;) {
      const it = items[i];
      const from = isRiteSong(it) ? i : it.type === "rubric" && isRiteSong(items[i + 1]) ? i + 1 : -1;
      if (from < 0) {
        out.push(...riteLineBlocks(/** @type {RiteLine} */ (it), RITE_PROSE_SECTIONS.has(section.title)));
        i++;
        continue;
      }
      let to = from;
      while (isRiteSong(items[to])) to++;
      const kept = /** @type {RiteSong[]} */ (items.slice(from, to)).filter(shown);
      if (kept.length && from > i) out.push(...riteLineBlocks(/** @type {RiteLine} */ (it)));
      if (kept.length > 1) {
        const selected = invitatory !== null && invitatory >= 1 && invitatory <= kept.length ? invitatory - 1 : 0;
        // 고르지 않은 것의 본문 자리도 실어, 화면이 미리 받아 둔다. 연결이 끊긴 뒤에 칩을 눌러도 본문이 보인다
        const refs = kept.map((x) => (x.ref ? { ...x.ref, verseSpec: x.ref.verseSpec || "all" } : null));
        out.push({ kind: "choice", param: "invitatory", name: "초대 시편", titles: kept.map((x) => x.title), selected, refs });
        out.push(...riteSongBlocks(kept[selected]).filter((b) => b.kind !== "title"));
      } else {
        for (const x of kept) out.push(...riteSongBlocks(x));
      }
      i = to;
    }
  }
  return out;
}

/**
 * 날마다 같은 예식문(낮기도, 밤기도)의 고르는 자리(ADR-068 §3, ADR-071 §3). 데이터는 인쇄된 대로 두고, 앱이 예식마다, 소제목마다 어느 묶음을
 * 고르게 할지 정한다. 소제목 안에서 같은 종류(`type`)가 잇달아 인쇄된 것이 한 묶음이고, 묶음은 인쇄된 차례로 이 목록의 차례와 짝을 짓는다.
 * 시편과 성서소구는 칩(`choice`), 본기도는 안내 아래 줄의 번호 단추(`numbers`)다. `today`인 묶음은 인쇄된 기도 뒤에 「오늘」(그날의 본기도)을 둘 수
 * 있다(낮기도, ADR-071 §3).
 * @typedef {{ type: "psalm" | "option", kind: "choice" | "numbers", param: "psalm" | "lesson" | "collect" | "prayer", name: string, today?: true }} RiteFixedPick
 * @type {ReadonlyMap<string, ReadonlyMap<string, ReadonlyArray<RiteFixedPick>>>}
 */
const RITE_FIXED_PICKS = new Map([
  ["compline", new Map([
    ["시편송가", [{ type: "psalm", kind: "choice", param: "psalm", name: "시편" }]],
    ["성서소구", [{ type: "option", kind: "choice", param: "lesson", name: "성서소구" }]],
    ["본기도", [
      { type: "option", kind: "numbers", param: "collect", name: "본기도" },
      { type: "option", kind: "numbers", param: "prayer", name: "이어지는 기도" },
    ]],
  ])],
  // 인쇄된 안내가 본기도의 셋을 「다음 기도」라 부른다. 「오늘」은 그날의 본기도다(「필요하다면 오늘의 본기도를 한다」)
  ["midday", new Map([
    ["시작송가", [{ type: "psalm", kind: "choice", param: "psalm", name: "시편" }]],
    ["성서소구", [{ type: "option", kind: "choice", param: "lesson", name: "성서소구" }]],
    ["본기도", [{ type: "option", kind: "numbers", param: "prayer", name: "기도", today: true }]],
  ])],
]);

/** 성서소구 본문 끝에 괄호로 인쇄된 출처(「(예레 14:9하)」). */
const RITE_LESSON_SOURCE = /\s*\(([^()]+)\)$/;

/**
 * 고른 성서소구나 기도의 글. 말하는 사람이 없는 글(성서 구절, 기도)은 인쇄된 행을 이어 한 문단으로 싣고(ADR-068 §3 「이어 쓰는 글」), 회중의
 * 응답은 행대로 둔다.
 * @param {RiteLine[]} items @returns {RiteBlock[]}
 */
function riteOptionBlocks(items) {
  return items.flatMap((it) => riteLineBlocks(it, it.type === "text" && !it.role));
}

/**
 * 날마다 같은 예식문(밤기도 ADR-068 §3, 낮기도 ADR-071 §3). 그날의 것을 넣는 자리가 없고, 차례는 데이터의 소제목 차례 그대로다. 고르는
 * 자리(`RITE_FIXED_PICKS`의 그 예식)는 묶음의 칩이나 번호 단추를 두고 고른 하나만 싣는다.
 * - 시편: 인쇄된 제목의 칩. 칩이 이름을 보이므로 고른 시편의 제목은 싣지 않고, 인쇄된 송영은 시편 뒤에 싣는다.
 * - 성서소구: 본문 끝에 괄호로 인쇄된 출처의 칩. 칩이 출처를 보이므로 본문에서 뺀다. 출처가 없는 것이 하나라도 있으면 번호의 칩이고 빼지 않는다.
 * - 본기도의 묶음: 번호 단추. 바로 앞의 안내는 단추와 함께 그리므로 따로 싣지 않고 단추의 조각에 싣는다. `today`이고 묶음이 「오늘」을 둘 수 있으면
 *   단추가 하나 더 있고(인쇄된 기도의 수 + 1), 그것을 고르면 인쇄된 기도(응답 「아멘」까지) 대신 오늘의 본기도 자리(`collect`)를 싣는다.
 * 송가 하나뿐인 소제목(「시므온송가 Nunc dimittis」)은 송가의 이름과 출처를 소제목 줄에 적고, 송가의 제목 줄과 라틴어 이름은 싣지 않는다.
 * 그 밖의 글은 인쇄된 행대로다. 안내는 화면의 글(경어체)이다(`RITE_RUBRIC_TEXT`).
 * @param {RiteOffice} office  `compline`이나 `midday` 예식
 * @param {RitePicks} [picks]  고른 것(1부터, 주소의 값). 없거나 범위 밖이면 첫째다
 * @param {boolean} [today]  그날의 본기도가 있어 「오늘」을 둘 수 있는가
 * @returns {RiteBlock[]}
 */
function buildFixedRite(office, picks = {}, today = false) {
  /** @type {RiteBlock[]} */
  const out = [];
  for (const it of office.intro || []) out.push(...riteLineBlocks(it));
  /** @param {number | undefined} pick @param {number} count */
  const selectedOf = (pick, count) => (typeof pick === "number" && Number.isInteger(pick) && pick >= 1 && pick <= count ? pick - 1 : 0);

  for (const section of office.sections) {
    const items = section.items || [];
    const only = items.length === 1 ? items[0] : null;
    if (only && only.type === "canticle" && section.title.startsWith(only.title)) {
      out.push({ kind: "section", title: only.title, source: only.source || null });
      out.push(...riteSongBlocks(only).filter((b) => b.kind !== "title"));
      continue;
    }
    out.push({ kind: "section", title: section.title });
    const specs = [...(RITE_FIXED_PICKS.get(office.id)?.get(section.title) || [])];
    /** @type {string | null} */
    let numbersRubric = null;
    for (let i = 0; i < items.length;) {
      const it = items[i];
      const spec = specs.length && specs[0].type === it.type ? specs.shift() : null;
      // 번호 단추는 바로 앞의 안내 아래 줄에 그린다. 그 안내는 단추의 조각에 실어 따로 싣지 않는다
      if (!spec && it.type === "rubric" && specs.length && specs[0].kind === "numbers" && items[i + 1]?.type === specs[0].type) {
        numbersRubric = riteRubricText(it);
        i++;
        continue;
      }
      if (!spec) {
        // An option with no pick point left: print every option as it stands rather than drop it
        out.push(...(it.type === "option" ? riteOptionBlocks(it.items) : isRiteSong(it) ? riteSongBlocks(it) : riteLineBlocks(it)));
        i++;
        continue;
      }
      let to = i;
      while (to < items.length && items[to].type === spec.type) to++;
      const run = items.slice(i, to);
      const selected = selectedOf(picks[spec.param], run.length);
      i = to;
      if (spec.type === "psalm") {
        const songs = /** @type {RiteSong[]} */ (run);
        // 고르지 않은 시편의 본문 자리도 실어, 화면이 미리 받아 둔다(ADR-068 §3)
        const refs = songs.map((x) => (x.ref ? { ...x.ref, verseSpec: x.ref.verseSpec || "all" } : null));
        out.push({ kind: "choice", param: /** @type {"psalm"} */ (spec.param), name: spec.name, titles: songs.map((x) => x.title), selected, refs });
        out.push(...riteSongBlocks(songs[selected]).filter((b) => b.kind !== "title"));
        continue;
      }
      const options = /** @type {RiteOption[]} */ (run);
      if (spec.kind === "numbers") {
        // 「오늘」은 인쇄된 기도 뒤의 단추다. 주소의 값은 인쇄된 기도의 수 + 1이다(ADR-071 §3)
        const withToday = today && !!spec.today;
        const picked = selectedOf(picks[spec.param], options.length + (withToday ? 1 : 0));
        out.push({
          kind: "numbers", param: /** @type {"collect" | "prayer"} */ (spec.param), name: spec.name, count: options.length, selected: picked,
          rubric: numbersRubric, today: withToday,
        });
        numbersRubric = null;
        if (picked === options.length) out.push({ kind: "collect", rubric: null });
        else out.push(...riteOptionBlocks(options[picked].items));
        continue;
      }
      // 성서소구: 첫 글의 마지막 행 끝에 괄호로 인쇄된 출처가 칩의 이름이다
      const sources = options.map((o) => {
        const text = o.items.find((x) => x.type === "text");
        const last = text && text.lines ? text.lines[text.lines.length - 1] : "";
        const m = RITE_LESSON_SOURCE.exec(last || "");
        return m ? { text, source: m[1], rest: last.slice(0, m.index) } : null;
      });
      const sourced = sources.every((x) => x !== null);
      out.push({
        kind: "choice", param: /** @type {"lesson"} */ (spec.param), name: spec.name,
        titles: sourced ? sources.map((x) => /** @type {NonNullable<typeof x>} */ (x).source) : options.map((_, k) => String(k + 1)),
        selected, refs: options.map(() => null),
      });
      const picked = sources[selected];
      const body = !sourced || !picked ? options[selected].items : options[selected].items.map((x) => {
        if (x !== picked.text) return x;
        const lines = /** @type {string[]} */ (x.lines).slice(0, -1);
        if (picked.rest) lines.push(picked.rest);
        return { ...x, lines };
      });
      out.push(...riteOptionBlocks(body));
    }
  }
  return out;
}
// ── END OFFICE_RITE ──

// ── BEGIN OFFICE_PRELOAD ──
/**
 * 성무일과 독서 표를 받는다(ADR-056 §5). 캐시 규칙은 엔진의 `preloadCalendar`와 같다. 받는 약속을 캐시하고, 실패하면 비워 다음 호출이 다시
 * 받는다. 줄을 찾는 데 그날의 전례일이 필요하므로 캘린더 묶음도 함께 받는다. 표만 받지 못해도 다른 화면을 막지 않게, 부르는 쪽이 실패를
 * 받아들인다(목록은 성무일과 칸을 빼고, 탭은 받지 못했다고 적는다).
 * @returns {Promise<OfficeIndex>}
 */
function preloadOffice() {
  return (officePromise ??= Promise.all([
    fetch(`${DATA_DIR}/lectionary/office-readings.json`).then((res) => {
      if (!res.ok) throw new Error("Failed to load lectionary/office-readings.json");
      return res.json();
    }),
    preloadCalendar(),
  ])
    .then(([table]) => {
      const oix = buildOfficeIndex(table);
      // 전례일 id가 없는 옛 표(data#100 전)로는 축일과 전야의 줄을 찾지 못해 그날의 다른 줄을 낸다. 틀린 독서를 보이느니 받지 못한 것으로 둔다
      // (목록은 성무일과 칸을 빼고, 탭은 받지 못했다고 적는다). 앱보다 데이터가 늦게 나간 동안의 일이다
      if (!oix.byObservance.size || !oix.eveByObservance.size) throw new Error("lectionary/office-readings.json has no observance_ids");
      return (officeIndex = oix);
    })
    .catch((e) => { officePromise = null; throw e; }));
}

/** 표를 받았는가. 받지 못한 채 그리는 화면(목록)이 성무일과 칸을 뺄지 가린다. */
function isOfficeLoaded() {
  return officeIndex !== null;
}

/**
 * 그날의 아침기도와 저녁기도 — 동기. 받기 전에 부르면 예외를 던진다(엔진의 `resolveDate`와 같다. 조용히 빈 값을 주면 화면이 「독서 없음」으로
 * 잘못 그린다). 잘못된 날짜와 계산 범위 밖은 null이다.
 * @param {string} dateStr "YYYY-MM-DD"
 * @returns {OfficeDay | null}
 */
function findOffice(dateStr) {
  if (!officeIndex) throw new Error("preloadOffice() must be awaited before findOffice()");
  if (!parseDate(dateStr) || !isComputableDate(dateStr)) return null;
  // 다음 날이 계산 범위 밖이면(9999-12-31) 전야를 찾지 않는다
  return officeDayIn(officeIndex, dateStr, (d) => (isComputableDate(d) ? resolveDate(d) : null));
}

/**
 * 예식문 데이터를 받는다(ADR-059 §3). 캐시 규칙은 `preloadOffice`와 같다. 그날의 것을 넣는 자리(`fill`, data#97)가 없는 옛 파일은 받지 못한
 * 것으로 둔다. 자리를 모르면 예식문에 시편과 독서를 넣지 못한다.
 * @returns {Promise<Map<string, RiteOffice>>}
 */
function preloadRite() {
  return (ritePromise ??= fetch(`${DATA_DIR}/lectionary/daily-office.json`)
    .then((res) => {
      if (!res.ok) throw new Error("Failed to load lectionary/daily-office.json");
      return res.json();
    })
    .then((data) => {
      /** @type {Map<string, RiteOffice>} */
      const offices = new Map(((data && data.offices) || []).map((/** @type {RiteOffice} */ o) => [o.id, o]));
      for (const id of ["morning", "evening"]) {
        const fills = new Set((offices.get(id)?.sections || []).map((s) => s.fill));
        if (!["psalms", "readings", "canticles", "collect"].every((f) => fills.has(/** @type {RiteSection["fill"]} */ (f)))) {
          throw new Error(`lectionary/daily-office.json has no fill slots for ${id}`);
        }
      }
      return (riteOffices = offices);
    })
    .catch((e) => { ritePromise = null; throw e; }));
}

/**
 * 그날의 아침기도나 저녁기도 예식문 — 동기. `preloadOffice`와 `preloadRite`를 받은 뒤에 부른다(받기 전이면 예외). 잘못된 날짜와 계산 범위 밖은
 * null이다.
 * @param {string} dateStr "YYYY-MM-DD" @param {"morning" | "evening"} tab
 * @param {number | null} [invitatory]  주소의 `invitatory`(초대 시편의 몇째, `buildRite`)
 * @param {boolean} [weekly]  요일별 송가로 보는가(주소의 `canticles=1`, ADR-059 §1)
 * @returns {RiteBlock[] | null}
 */
function findRite(dateStr, tab, invitatory = null, weekly = false) {
  if (!riteOffices) throw new Error("preloadRite() must be awaited before findRite()");
  const day = findOffice(dateStr);
  const office = riteOffices.get(tab);
  if (!day || !office) return null;
  // 다음 날이 계산 범위 밖이면(9999-12-31의 전야) 다음 날의 전례일을 모르는 것으로 본다
  const canticles = weekly ? riteCanticlesOf(riteOffices, tab, dateStr, day[tab], (d) => (isComputableDate(d) ? resolveDate(d) : null)) : null;
  return buildRite(office, day[tab], dateStr, invitatory, canticles);
}

/**
 * 날마다 같은 예식문(밤기도 ADR-068 §3, 낮기도 ADR-071 §3) — 동기. `preloadRite`를 받은 뒤에 부른다(받기 전이면 예외). 날마다 같으므로 날짜를
 * 받지 않는다. 데이터에 그 예식이 없으면(옛 파일) null이다.
 * @param {"compline" | "midday"} id
 * @param {RitePicks} [picks]  주소의 고른 것(1부터). 밤기도는 `psalm`, `lesson`, `collect`, `prayer`, 낮기도는 `psalm`, `lesson`, `prayer`
 * @param {boolean} [today]  그날의 본기도를 찾아 낮기도 본기도에 「오늘」을 둘 수 있는가
 * @returns {RiteBlock[] | null}
 */
function findFixedRite(id, picks = {}, today = false) {
  if (!riteOffices) throw new Error("preloadRite() must be awaited before findFixedRite()");
  const office = riteOffices.get(id);
  return office ? buildFixedRite(office, picks, today) : null;
}
// ── END OFFICE_PRELOAD ──

export {
  buildOfficeIndex, officeCycleOf, officeDayIn, preloadOffice, isOfficeLoaded, findOffice, buildRite, buildFixedRite, riteAnnounce, riteLineBlocks,
  preloadRite, findRite, findFixedRite,
};
