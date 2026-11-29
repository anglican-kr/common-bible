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
// Two blocks, as in liturgical-engine.js:
//   OFFICE_LOOKUP  — pure functions over an index and a `resolve` function. Sliced by the vm test harness after the
//                    engine's LITURGICAL_CORE block (parseDate, addDays, dayOfWeek, liturgicalYearOf, yearAnchors).
//   OFFICE_PRELOAD — fetch + promise-cached preload and the public wrapper that reads module state.

/** @typedef {import("../types.js").ResolvedDate} ResolvedDate */
/** @typedef {import("../types.js").OfficeReading} OfficeReading */
/** @typedef {import("../types.js").OfficeRowInfo} OfficeRowInfo */
/** @typedef {import("../types.js").OfficePrayer} OfficePrayer */
/** @typedef {import("../types.js").OfficeDay} OfficeDay */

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
// ── END OFFICE_PRELOAD ──

export { buildOfficeIndex, officeCycleOf, officeDayIn, preloadOffice, isOfficeLoaded, findOffice };
