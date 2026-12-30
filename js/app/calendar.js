// @ts-check
"use strict";

// Calendar tab (ADR-038 §1 · §2 — A2). The church calendar a month at a time at
// /calendar[/YYYY-MM], or as a list without ends at /calendar/list[/YYYY-MM-DD]:
// a month cell links to the day's row in the list, a list row to the day's
// lectionary page (/lectionary/YYYY-MM-DD — the A3 view). The small layout has
// the list only (ADR-058 §1). Each day shows its representative name
// and its liturgical colour dots. The engine decides what each day IS
// (resolveDate — ADR-037 §6, design §5.5); this module only decides what a cell
// SHOWS. Only the small calendar bundle is preloaded (design §3.5 — ~105KB of
// definition tables); the ~1.6MB lectionary bundle stays with the reading view.
//
// State rides in the URL and every control is a link, so the global <a>
// interceptor (routing.js) navigates and the back button / shared links /
// keyboard work unchanged — the same contract as the lectionary view.
//
// 사용자 결정(2026-10-15 — A2 계획의 잠정안 일괄 승인, coding-pitfalls §24):
//   칸 이름은 하나 — 그날의 대표(엔진의 official). 대표가 이름 없는 평일(격자)이면 사계재처럼 이름 있는
//   다른 후보, 주일 · 고유명 평일(성주간 월~수 · 재의 수요일 후 목~토)은 격자 이름. 나머지 후보는 목록 줄과
//   전례독서 목록에서 본다. 주요축일이 아닌 성인 축일과 기념일은 칸에 적지 않는다(사용자 결정 2026-12-02, `isQuietFeast`).
//   선택 봉헌(「옮겨 지킬 수 있음」)은 월간 칸에 보이지 않는다 — 목록 줄의 보조 이름으로.
//   전례년이 바뀌는 날(대림 1주일)에 「나해 시작」 같은 표지(설계서 미결3 — 엔진의 liturgicalYearOf로 가른다).
//   독서 성구는 달력에 싣지 않는다(설계서 미결41) — 독서 묶음(1.6MB)을 달력에서 받지 않으려고.
//   탭 이름 · 화면 제목은 「캘린더」(사용자 「"교회력"은 "캘린더"로」 2026-10-15) — 교회력 자체를 말하는 문구는 그대로.

/** @typedef {import("../types.js").ResolvedDate} ResolvedDate */
/** @typedef {import("../types.js").Candidate} Candidate */
/** @typedef {import("../types.js").OfficeDay} OfficeDay */

import {
  parseDate, toKey, addDays, dayOfWeek, liturgicalYearOf, preloadCalendar, preloadLectionary, resolveDate,
  MIN_YEAR, MAX_YEAR, isComputableYear, isComputableDate,
} from "./liturgical-engine.js";
import {
  LITURGICAL_VIEWS, THIS_MONTH_LABEL, commitLiturgicalTitle, renderLiturgicalFailure, renderLiturgicalLoadFailure,
  applyTitleCompactness, buildFitText,
} from "./views.js";
import {
  shortName, statusSuffix, isGrid, todayKey, commitDateBar, headLinesOf, lectionaryModelOf, titleDateLengths, titleDateProbes,
  CYCLE_LABEL, COLOR_LABEL, WEEKDAY_KO, TRACK_NAME, OFFICE_NAME, MEMORIAL_CLASS_ORDER, EUCHARIST_ORDER, EUCHARIST_FEAST_NAME, settingForm,
} from "./lectionary.js";
import { preloadOffice, isOfficeLoaded, findOffice } from "./office-engine.js";
import { DOT_OFFICES, officesOn } from "./office-log.js";

const {
  _$, el, clearNode, CAL_SCROLL_CLASS, HEADER_ICON_PATHS, SCROLL_ANCHORING, focusSpotOf, restoreFocusSpot, headerIcon,
  isModifiedClick, isSmallLayout, LARGE_LAYOUT_QUERY, roomBesidePanels, SHEET_INERT_SELECTORS, DATE_PICKER_FOCUS_KEY, datePickerTrigger, calendarDropTrigger,
} = window.appHelpers;
// barBottom: 상단 바의 아래쪽(화면 위에서 잰 값). onBarResize: 상단 바의 크기가 바뀔 때마다 부른다.
const { barBottom, onBarResize, scrollUnderBar } = window.appBars;

const $app = _$("app");
// 이름은 views.js에 있다 — 이 모듈을 받지 못했을 때 라우터가 같은 제목으로 실패 화면을 그린다.
const PAGE_TITLE = LITURGICAL_VIEWS.calendar.title;

/** parsePath가 /calendar에서 내는 서술자(routing.js PARSE_PATH — 정의는 types.d.ts `Route`). @typedef {import("../types.js").CalendarRoute} CalendarRoute */
/**
 * 이름 하나 — 목록 줄의 이름 줄 원소. `away` 는 그날 지키지 않는 후보(옮겨 감 · 생략)라 흐리게 그린다.
 * @typedef {{ name: string, title: string, suffix: string, away: boolean }} CalendarName
 */
/** 캘린더의 색 하나(`calendarColorsOf`). `or`이면 앞의 색과 「또는」으로 읽는다(성인의 색이 다른 날). @typedef {{ code: string, or: boolean }} CalendarColor */
/**
 * 교회력 하루 — 월간 칸과 목록 줄이 같이 쓰는 표시 단위(`calendarDay` 의 반환).
 * @typedef {{
 *   date: string, day: number, weekday: number, href: string | null,
 *   cellName: string, cellTitle: string, cellSuffix: string,
 *   primary: CalendarName | null, others: CalendarName[], plainName: CalendarName | null,
 *   colors: CalendarColor[], cycle: string | null, yearStart: string | null,
 * }} CalendarDay
 */
/**
 * 월간 표의 칸 하나(ADR-093 §2) — 순수 함수 `weekCellOf`의 반환. `dateText`는 칸의 날짜(달의 1일은 「1월 1일」), `month`는 "YYYY-MM", `saints`는 다른 성인 한 줄의 이름들,
 * `readings`는 감사성찬례의 장절이다.
 * @typedef {CalendarDay & { isToday: boolean, label: string, dateText: string, month: string, saints: string[], readings: ListReading[] }} WeekCell
 */
/**
 * 월간 화면의 상단 바 — 순수 함수 `monthBarOf`의 반환.
 * @typedef {{
 *   year: number, month: number, title: string, lengths: string[],
 *   hrefs: { prev: string | null, next: string | null, today: string, view: string },
 * }} CalendarMonth
 */
/** 목록 줄의 장절 한 줄 — 「감사성찬례」와 그 아래 작은 글(감사성찬례가 둘 이상인 날의 전례일 이름, 트랙 이름), 장절들, 어느 기도인지, 그날 읽었는지(ADR-060 §2). @typedef {{ name: string, note: string | null, refs: string[], office: DotOffice, read: boolean }} ListReading */
/** 목록이 읽은 표시를 두는 기도(ADR-103 §8). @typedef {import("./office-log.js").DotOffice} DotOffice */
/**
 * 목록 줄 하나 — 순수 함수 `listRowOf` 의 반환.
 * @typedef {{
 *   date: string, day: number, weekday: string, isSunday: boolean, week: string, href: string, isToday: boolean, level: "major" | "minor" | "",
 *   title: string, subtitle: string | null, embers: string[], feasts: string[], colors: { code: string, name: string, or: boolean }[], meta: string[], lines: string[], readings: ListReading[], read: string, label: string,
 * }} ListRow
 */
/**
 * 목록의 상단 바가 보이는 달 — 순수 함수 `listMonthOf` 의 반환.
 * @typedef {{
 *   year: number, month: number, title: string, lengths: string[],
 *   hrefs: { prev: string | null, next: string | null, today: string, view: string },
 * }} ListMonth
 */
/**
 * 그려 둔 목록이나 월간 표. `kind`는 목록(`list`, 날마다 한 줄)과 큰 화면의 월간 표(`weeks`, 주마다 한 줄, ADR-093 §1)다. 둘은 같은 스크롤 장치를 쓴다.
 * `first`와 `last`는 그려 둔 첫날과 끝날이고, `above`와 `below`는 줄 앞뒤의 경계 요소다. 경계가 화면에 가까워지면 줄을 더한다.
 * `top`은 주소에 남긴 맨 위 줄의 날짜(월간 표는 주소에 남긴 달)이고, `month`는 상단 바의 달("YYYY-MM")이며, `isStale`은 이 목록을 그린 라우트가 낡았는지 본다.
 * `weekOf`는 월간 표에서 그 주의 칸 일곱이다.
 * @typedef {{
 *   kind: "list" | "weeks", root: HTMLElement, above: HTMLElement, below: HTMLElement, first: string, last: string, month: string, today: string, top: string,
 *   rowOf: (date: string) => ListRow | null, isStale: () => boolean, weekOf?: (sunday: string) => WeekCell[],
 * }} ListView
 */
/** 전례독서 모델. @typedef {import("./lectionary.js").LectionaryModel} LectionaryModel */
/**
 * 날짜 고르기의 날 패널 칸 하나 — `pickerDays`의 반환. `weekday`는 일요일이 0이다. `outside`는 첫 주와 마지막 주의 빈 칸을 채운 앞뒤 달의 날이다.
 * @typedef {{ date: string, day: number, weekday: number, colors: CalendarColor[], isToday: boolean, isCurrent: boolean, outside?: boolean }} PickerDay
 */
/** 날 패널 — 칸은 일요일부터 7칸씩이고 다른 달의 날은 null이다. 앞뒤 달이 계산 범위 밖이면 null. @typedef {{ y: number, m: number, title: string, cells: (PickerDay | null)[], prev: { y: number, m: number } | null, next: { y: number, m: number } | null }} PickerDays */
/** 달 패널과 해 패널의 칸 하나(해 패널은 `m`이 0). @typedef {{ y: number, m: number, label: string, isToday: boolean, isCurrent: boolean }} PickerCell */
/** 달 패널 — 앞뒤 해가 계산 범위 밖이면 null. @typedef {{ title: string, cells: PickerCell[], prev: number | null, next: number | null }} PickerMonths */
/** 해 패널 — `prev`와 `next`는 앞뒤 쪽의 첫 해. @typedef {{ title: string, cells: PickerCell[], prev: number | null, next: number | null }} PickerYears */

// ── BEGIN CALENDAR_MODEL ──
// Exercised by tests/unit/calendar.test.js (vm slice — no DOM) and, against
// the real tables, by tests/unit/calendar.data.test.js. Pure decisions only:
// which name a cell shows, which names a row lists, which colours the dots
// wear, where the liturgical year turns, and how a month lays out on the
// 6 × 7 grid. The test loaders slice the engine's LITURGICAL_CORE (+ LOOKUP)
// block and lectionary's LECTIONARY_MODEL block alongside, so parseDate /
// addDays / liturgicalYearOf / shortName / statusSuffix are the real functions.
// Names here must not collide with those blocks — they share one vm context.

const CAL_WEEKDAY_FULL = ["일요일", "월요일", "화요일", "수요일", "목요일", "금요일", "토요일"];

/**
 * "YYYY-MM" → {y, m}. 형식이 틀리거나 교회력을 계산하는 연도(엔진 `isComputableYear` — 1583-9999) 밖이면 null.
 * @param {string | null | undefined} s
 * @returns {{ y: number, m: number } | null}
 */
function parseMonthParam(s) {
  if (typeof s !== "string") return null;
  const mt = s.match(/^(\d{4})-(\d{2})$/);
  if (!mt) return null;
  const y = Number(mt[1]);
  const m = Number(mt[2]);
  if (m < 1 || m > 12 || !isComputableYear(y)) return null;
  return { y, m };
}

/**
 * `delta`달 옮긴 달. 해를 넘고, 계산 범위 밖이면 null이다(‹ › 단추가 사라지거나 누를 수 없다).
 * @param {number} y @param {number} m @param {number} delta
 * @returns {{ y: number, m: number } | null}
 */
function monthStep(y, m, delta) {
  const index = y * 12 + (m - 1) + delta;
  const ny = Math.floor(index / 12);
  return isComputableYear(ny) ? { y: ny, m: index - ny * 12 + 1 } : null;
}

/** 그날 지키지 않는 후보 — 다른 날로 옮겨 감 · 생략. 줄에서 흐리게 그린다(이름은 남긴다 — 「후보 전부 노출」). */
function isAwayCandidate(/** @type {Candidate} */ c) {
  return c.status === "transferred_out" || c.status === "omitted";
}

/**
 * 월간 칸에 이름을 다는 후보(사용자 결정 2026-10-15): 대표가 격자가 아니면 대표. 격자면 주일 · 고유명 평일은
 * 그 격자(「연중 29주일」 · 「성주간 월요일」), 그 밖의 평일은 그날 지키는 이름 있는 후보(사계재) — 없으면
 * 이름 없는 평일이라 null(칸에는 날짜와 색 점만). 고유명 평일은 엔진이 격자 전례일에 단 표지(`properWeekday`)로
 * 가린다 — 절기 위치 (lent, null, weekday) 는 성 목 · 금 · 토의 격자와 같아 절기 위치로는 가를 수 없고,
 * 그 의미는 엔진의 몫이다
 * (설계서 §5.5 — 절기 위치로 가리던 때는 엔진이 주 번호를 매기면 칸이 조용히 빈 이름이 됐다 — PR #348 리뷰).
 * @param {ResolvedDate} resolved
 * @returns {Candidate | null}
 */
function cellCandidateOf(resolved) {
  const official = resolved.official || null;
  if (!official) return null;
  if (!isGrid(official) && !isQuietFeast(official)) return official;
  // 대표가 칸에 적지 않는 성인 축일이면 그날의 격자로 본다 — 그날 기본 독서가 평일이다(사용자 결정 2026-12-02, ADR-038 §2)
  const grid = isGrid(official) ? official : resolved.candidates.find(isGrid) || null;
  if (grid && resolved.coord && resolved.coord.type === "sunday") return grid;
  if (grid && grid.observance.properWeekday === true) return grid;
  // 저녁 전례(부활밤 — 성 토요일 저녁)는 그날의 이름이 아니다(→ 설계서 R-6.1-evening — 그날 낮의 대표 · 색에 참여하지 않는다) —
  // 칸에 실으면 「부활밤」 이름에 그날 색(홍) 점이 붙는다(PR #349 리뷰). 목록 줄에는 「· 저녁」 상태 표시로 남는다.
  return resolved.candidates.find((c) => !isGrid(c) && !isQuietFeast(c) && !isAwayCandidate(c) && c.status !== "optional" && !c.evening) || null;
}

/**
 * 칸의 이름으로 강조하지 않는 전례일 — 주요축일이 아닌 성인 축일 가운데 고유 본문(`has_proper`)이 없는 것과 기념일이다(사용자 결정
 * 2026-12-02, ADR-038 §2). 그날 기본 독서가 평일인 날이라 목록 줄도 제목으로 올리지 않는다(`rowTitleOf`, ADR-060 §2). 성인은 성인 유형
 * (`MEMORIAL_CLASS_ORDER`)이 있는 월별 축일이다. 칸은 독서 묶음 없이 그리므로 고유 독서가 아니라 고유 본문 표시로 가린다. 고유 본기도만 있는
 * 12.3 프란시스 사베리오는 칸에 남는다.
 * @param {Candidate} c
 */
function isQuietFeast(c) {
  const o = c.observance;
  if (o.kind !== "sanctoral") return false;
  if (o.rank === "commemoration") return true;
  // 고유 본문 표시가 없으면 고유로 본다. 엔진이 고유 본기도를 찾는 규칙(`collectsOf`의 `has_proper !== false`)과 같다
  return o.rank === "minor_feast" && o.has_proper === false
    && typeof o.sanctoral_class === "string" && MEMORIAL_CLASS_ORDER.includes(o.sanctoral_class);
}

/**
 * 월간 칸에 쓰는 짧은 이름 — `shortName`에 더해 번호 붙은 주일은 「대림1주」처럼 줄인다(ADR-038 §2):
 * 「연중 32주일」 → 「연중32주」 · 「대림1주일」 → 「대림1주」. 폰의 칸 폭(약 4글자)에 한 줄로 들어간다.
 * 번호 없는 주일(성지주일 · 삼위일체 주일)과 평일 이름은 그대로. 목록 줄과 링크 이름은 줄이지 않은 이름이다.
 * @param {string | null | undefined} name
 */
function cellLabel(name) {
  return shortName(name).replace(/^(\S+?)\s*(\d+)주일$/, "$1$2주");
}

/**
 * 그날의 정식 색. 사계재 날의 축일이면 자색과 백색을 함께 싣는다. `colors`가 없으면 `color` 하나다. 선택 대체색(장미, 청)은 싣지 않는다(DESIGN.md §2).
 * 그날 지키는 성인 축일이 둘 이상이고 색이 다르면 성인들의 색을 전례독서 머리와 같은 차례(성인 유형 차례, 같으면 후보 차례)로 더하고, 성인 색끼리는 「또는」(`or`)이다. 2.14는 「적색 또는 백색」,
 * 춘계재와 겹친 해는 「자색 · 적색 또는 백색」이다(사용자 결정 2026-12-01, known-issues §92). 두 성인 가운데 하나만 고를 수 없어 둘 다 고를 수 있는
 * 색으로 본다. 성인은 전례독서 화면의 기리는 성인과 같이 성인 유형(`MEMORIAL_CLASS_ORDER`)이 있는 월별 축일이다.
 * 월간 칸의 점(`calendarDay`), 날짜 고르기 패널의 점(`pickerColorsOf`), 목록 줄(`listRowOf`)이 같이 쓴다. 엔진이 못 푼 날(null)은 색이 없다.
 * @param {ResolvedDate | null} resolved
 * @returns {CalendarColor[]}
 */
function calendarColorsOf(resolved) {
  if (!resolved) return [];
  const day = Array.isArray(resolved.colors) && resolved.colors.length ? resolved.colors : (resolved.color ? [resolved.color] : []);
  /** @type {CalendarColor[]} */
  const colors = day.map((code) => ({ code, or: false }));
  const saints = resolved.candidates.filter((c) => c.status === "proper" && !c.evening && c.observance.kind === "sanctoral"
    && typeof c.observance.sanctoral_class === "string" && MEMORIAL_CLASS_ORDER.includes(c.observance.sanctoral_class)
    && typeof c.observance.color === "string");
  // Same order as the lectionary header's colorsOr (memorialOf): class rank, then candidate order (sort is stable).
  const rank = (/** @type {Candidate} */ c) => MEMORIAL_CLASS_ORDER.indexOf(/** @type {string} */ (c.observance.sanctoral_class));
  const saintColors = [...new Set(saints.slice().sort((a, b) => rank(a) - rank(b)).map((c) => /** @type {string} */ (c.observance.color)))];
  if (saintColors.length < 2) return colors;
  for (const code of saintColors) {
    if (colors.some((c) => c.code === code)) continue;
    // 「또는」 when a saint colour already precedes it in the list — not by its index among the saint colours,
    // which would read 「백색 · 적색」 when the first saint colour is already one of the day's colours further on.
    colors.push({ code, or: colors.some((c) => saintColors.includes(c.code)) });
  }
  return colors;
}

/** 후보 → 줄의 이름 원소. @param {Candidate} c @returns {CalendarName} */
function nameOfCandidate(c) {
  const full = String(c.observance.name || "");
  return { name: shortName(full), title: full, suffix: statusSuffix(c), away: isAwayCandidate(c) };
}

/**
 * 하루의 표시 단위(순수). `resolved` 가 null 이면(계산 범위 밖 · 잘못된 날짜) 날짜만 있는 빈 하루 — 링크도 없다.
 * - 칸 이름: `cellCandidateOf` 하나 — 괄호 설명을 뗀 이름(전례독서 목록과 같은 `shortName`), 전체 이름은 `cellTitle`, 그 후보의
 *   상태 표시(「· 10월 18일에서 옮겨 옴」)는 `cellSuffix` — 칸에는 보이지 않고 링크 이름에 붙는다.
 * - 줄: 첫 이름은 그날의 대표(격자 평일도 이름이 있다 — 「연중 28주 금요일」), 그 밖의 이름 있는 후보(격자 제외)를
 *   후보 순서대로 — 상태 표시(「· 10월 18일에서 옮겨 옴」 · 「· 옮겨 지킬 수 있음」)를 전례독서 목록과 같은 말로.
 * - 색: 그날의 정식 색(`colors` — 사계재 날 축일이면 [자, 백] 병기). 선택 대체색(장미 · 청)은 싣지 않는다(DESIGN.md §2).
 * - 주기: 주일만(「가해」) — 평일 주기(홀수해 · 짝수해)는 싣지 않는다.
 * - 전례년 첫날: 대림 1주일 — 그날부터 새 주기(「나해 시작」, 미결3).
 * @param {string} date  "YYYY-MM-DD"
 * @param {ResolvedDate | null} resolved
 * @returns {CalendarDay}
 */
function calendarDay(date, resolved) {
  const p = parseDate(date);
  const day = p ? p.d : Number(date.slice(-2)) || 0;
  const weekday = p ? dayOfWeek(date) : -1;
  if (!p || !resolved) {
    return { date, day, weekday, href: null, cellName: "", cellTitle: "", cellSuffix: "", primary: null, others: [], plainName: null, colors: [], cycle: null, yearStart: null };
  }
  const cell = cellCandidateOf(resolved);
  // 감사성찬례를 여럿 드리는 축일(12.25)은 칸에 축일 이름 하나를 적는다(「성탄대축일」, ADR-083 §3)
  const feastCell = !!cell && EUCHARIST_ORDER.includes(cell.observance.id);
  const official = resolved.official || null;
  const others = resolved.candidates
    .filter((c) => !isGrid(c) && c !== official)
    .map(nameOfCandidate);
  const colors = calendarColorsOf(resolved);
  // 칸이 비면 링크 이름은 그날의 평일 이름이다. 대표가 칸에 적지 않는 성인이면 그 성인이 아니라 격자다(2.14 「연중 5주 토요일」, 2026-12-02)
  const gridCandidate = resolved.candidates.find(isGrid) || null;
  const plain = official && isQuietFeast(official) && gridCandidate ? gridCandidate : official;
  const coord = resolved.coord;
  const cycleCode = coord && coord.type === "sunday" ? coord.year : null;
  const cycle = cycleCode && CYCLE_LABEL[cycleCode] ? CYCLE_LABEL[cycleCode] : null;
  // 전례년은 대림 1주일 — 주일 — 에 바뀌므로 주기가 있는 날(주일)만 앞날과 견준다. 42칸마다 두 번씩 셈하지 않게.
  const prev = cycle ? addDays(date, -1) : null;
  const yearStart = prev !== null && liturgicalYearOf(prev) !== liturgicalYearOf(date) ? `${cycle} 시작` : null;
  return {
    date, day, weekday,
    href: `/calendar/list/${date}`,
    cellName: cell ? (feastCell ? EUCHARIST_FEAST_NAME : cellLabel(cell.observance.name)) : "",
    cellTitle: cell ? (feastCell ? EUCHARIST_FEAST_NAME : String(cell.observance.name || "")) : "",
    cellSuffix: cell ? statusSuffix(cell) : "",
    primary: official ? nameOfCandidate(official) : null,
    others,
    plainName: plain ? nameOfCandidate(plain) : null,
    colors,
    cycle,
    yearStart,
  };
}

/** 캘린더 색 목록 → 「자색 · 백색」, 성인의 색이 다른 날은 「적색 또는 백색」. @param {CalendarColor[]} colors */
function colorNames(colors) {
  return colors.map((c, i) => (i > 0 ? (c.or ? " 또는 " : " · ") : "") + (COLOR_LABEL[c.code] || c.code)).join("");
}

/**
 * 칸 링크의 접근 가능한 이름 — 「오늘, 9월 21일 월요일, 사도 성 마태오, 적색」. 이름은 칸에 보이는 그대로다(주일 「연중24주」 ·
 * 사계재 날 「추계재」) — 보이는 글자가 접근 가능한 이름 안에 있어야 음성 제어가 그 글자로 누르고 스크린 리더도 보이는 이름을
 * 읽는다(WCAG 2.5.3 Label in Name; 대표 이름을 싣던 때는 격자 평일 · 주일 칸이 어긋났다 — PR #348 리뷰). 이름 없는 평일 칸은
 * 대표(격자) 이름을, 대표가 칸에 적지 않는 성인이면 그날의 격자 이름(`plainName`)을 싣고, 색은 점뿐이라(DESIGN.md §2 — 색만으로 정보를 전하지 않는다) 전례년 표지 · 색 이름도 글자로 싣는다.
 * @param {CalendarDay} d @param {boolean} isToday
 */
function dayAriaLabel(d, isToday) {
  const p = parseDate(d.date);
  const parts = [];
  if (isToday) parts.push("오늘");
  parts.push(p ? `${p.m}월 ${p.d}일 ${CAL_WEEKDAY_FULL[d.weekday] || ""}`.trim() : d.date);
  if (d.cellName) parts.push(d.cellName + d.cellSuffix);
  else if (d.plainName) parts.push(d.plainName.name + d.plainName.suffix);
  if (d.yearStart) parts.push(d.yearStart);
  if (d.colors.length) parts.push(colorNames(d.colors));
  return parts.join(", ");
}

/**
 * 표 칸의 날짜. 엔진의 날짜 덧셈은 계산 범위 끝 달의 앞뒤 칸(1583년 1월 표의 1582-12-26 · 9999년 12월 표의 10000-01-08)까지
 * 낸다 — 그래도 null 이면 틀린 표를 그리지 말고 멈춘다(같은 날짜로 메우면 같은 링크가 여러 칸에 생긴다 — PR #348 리뷰).
 * @param {string} from @param {number} n
 */
function gridDate(from, n) {
  const d = addDays(from, n);
  if (d === null) throw new Error(`calendar grid: addDays(${from}, ${n}) failed`);
  return d;
}

/**
 * 월간 표 칸의 「다른 성인」 한 줄(ADR-093 §2). 목록 줄의 그날 기리는 다른 성인의 축일(`feasts`)과 그 밖의 줄(`lines`, 기념일 등)이고, 괄호 설명과
 * 「 · 대체 독서」 같은 뒤의 설명은 뗀다. 칸의 이름과 같은 것은 적지 않는다(12.3 프란시스 사베리오). 독서 묶음을 받지 못해 줄이 없으면 캘린더 묶음의
 * 다른 후보 이름이다(그날 지키지 않는 후보는 뺀다).
 * @param {CalendarDay} d @param {ListRow | null} row
 * @returns {string[]}
 */
function cellOthersOf(d, row) {
  const bare = (/** @type {string} */ text) => text.split(" · ")[0].replace(/\([^()]*\)/g, "").trim();
  // 「1월 31일로 옮겨 지킬 수 있음」 같은 안내는 사람의 이름이 아니라 적지 않는다(목록 줄과 전례독서 화면에 있다)
  const status = / 옮겨 (?:지킬 수 있음|옴)$/;
  // 「연중 4주 · 주의 봉헌 축일 대체 독서」처럼 절기와 주의 이름으로 시작하는 줄은 기리는 이가 아니라 독서의 안내이고, 「1992년 9월 29일 관구설립일」처럼
  // 날짜로 시작하는 줄은 설립일의 안내다
  const week = /^(?:\S+ \d+주(?:일)?|\d{4}년 .*)$/;
  const names = (row ? [...row.feasts, ...row.lines].filter((line) => !status.test(line)).map(bare)
    : d.others.filter((o) => !o.away).map((o) => bare(o.name))).filter((name) => !week.test(name));
  const own = new Set([d.cellName, d.cellTitle, bare(d.cellTitle)].filter(Boolean));
  return [...new Set(names)].filter((name) => name && !own.has(name));
}

/**
 * 월간 표의 칸 하나(ADR-093 §2, §3). 날짜(달의 1일은 「1월 1일」), 전례색, 이름은 지금의 칸과 같고(`calendarDay`), 다른 성인 한 줄과 감사성찬례의
 * 장절을 더한다. 장절은 목록 줄의 감사성찬례와 같다(그날 처음 보이는 독서, 따로 드리는 감사성찬례는 저마다 이름과 함께). 칸을 누르면 그날의
 * 전례독서로 가고 탭은 시각으로 고른다(목록 줄과 같다). 링크 이름에는 보이는 글을 모두 싣는다(WCAG 2.5.3). 계산 범위 밖의 날은 날짜만 있고 링크가 없다.
 * @param {string} date  "YYYY-MM-DD"
 * @param {string} today  "YYYY-MM-DD"
 * @param {ResolvedDate | null} resolved  계산 범위 밖이면 null
 * @param {ListRow | null} row  그날의 목록 줄. 독서 묶음을 받지 못했으면 null
 * @returns {WeekCell}
 */
function weekCellOf(date, today, resolved, row) {
  const d = calendarDay(date, resolved);
  const p = parseDate(date);
  const isToday = date === today;
  const saints = resolved ? cellOthersOf(d, row) : [];
  const readings = row ? row.readings.filter((r) => r.name === "감사성찬례") : [];
  const label = [
    dayAriaLabel(d, isToday), ...saints,
    ...readings.map((r) => [r.name, r.note, r.refs.join(", ")].filter(Boolean).join(" ")),
  ].filter(Boolean).join(", ");
  return {
    ...d,
    href: d.href && `/lectionary/${date}?office=auto`,
    isToday, label, saints, readings,
    dateText: p && p.d === 1 ? `${p.m}월 1일` : String(d.day),
    month: date.slice(0, 7),
  };
}

/**
 * 한 주의 칸 일곱(일요일부터). 엔진의 날짜 덧셈은 계산 범위 끝 주의 앞뒤 날까지 낸다(1582-12-26, 10000-01-01). 범위 밖의 날은 엔진에 묻지 않는다.
 * @param {string} sunday  "YYYY-MM-DD" — 그 주의 일요일
 * @param {string} today  "YYYY-MM-DD"
 * @param {(date: string) => ResolvedDate | null} resolve
 * @param {(date: string) => ListRow | null} rowOf  그날의 목록 줄. 독서 묶음이 없으면 늘 null
 * @returns {WeekCell[]}
 */
function buildWeek(sunday, today, resolve, rowOf) {
  /** @type {WeekCell[]} */
  const cells = [];
  for (let i = 0; i < 7; i++) {
    const date = gridDate(sunday, i);
    const ok = isComputableDate(date);
    cells.push(weekCellOf(date, today, ok ? resolve(date) : null, ok ? rowOf(date) : null));
  }
  return cells;
}

/**
 * 화면에 가장 많이 보이는 달(ADR-093 §1). 주마다 보이는 비율(`seen`, 0-1)만큼 그 주의 날을 달마다 세고, 가장 많은 달을 낸다. 같으면 앞의 달이다.
 * 보이는 주가 없으면 null이다.
 * @param {{ months: string[], seen: number }[]} rows  `months`는 그 주의 날마다 "YYYY-MM"
 * @returns {string | null}
 */
function mostVisibleMonth(rows) {
  /** @type {Map<string, number>} */
  const count = new Map();
  for (const { months, seen } of rows) {
    if (!(seen > 0)) continue;
    for (const ym of months) count.set(ym, (count.get(ym) ?? 0) + seen);
  }
  let best = null;
  let most = 0;
  for (const [ym, n] of [...count].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))) {
    if (n > most + 1e-9) {
      best = ym;
      most = n;
    }
  }
  return best;
}

/**
 * 월간 화면의 상단 바(ADR-038 §2, ADR-093 §1). ‹ ›는 앞뒤 달의 월간, 「오늘」은 이번 달의 오늘이 있는 주, 오른쪽 단추는 목록이다(이번 달이면 오늘 줄, 다른 달은
 * 그 달 1일의 줄).
 * @param {number} y @param {number} m  1-12
 * @param {string} today  "YYYY-MM-DD"
 * @returns {CalendarMonth}
 */
function monthBarOf(y, m, today) {
  const key = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}`;
  return {
    year: y, month: m, title: `${y}년 ${m}월`, lengths: titleDateLengths(y, m),
    hrefs: {
      // 「오늘」은 이번 달로 가고 오늘이 있는 주를 맨 위에 둔다(ADR-093 §1, 사용자 결정 2026-12-28, `todayWeekSeq`)
      prev: monthStepPath(y, m, -1, today), next: monthStepPath(y, m, 1, today), today: "/calendar",
      view: today.slice(0, 7) === key ? "/calendar/list" : `/calendar/list/${key}-01`,
    },
  };
}

/**
 * 그 줄을 맨 위에 두는 목록 주소(ADR-038 §2). 오늘 줄에는 날짜를 적지 않아, 다음 날 다시 열면 그날의 오늘 줄이다(사용자 결정 2026-11-07).
 * @param {string} date  "YYYY-MM-DD"
 * @param {string} today  "YYYY-MM-DD"
 */
function listPathOf(date, today) {
  return date === today ? "/calendar/list" : `/calendar/list/${date}`;
}

/**
 * 그날의 전례독서 주소. 오늘은 날짜 없이 `/lectionary`라 다음 날 다시 열면 그날의 독서다(`listPathOf`와 같은 규칙). 전례독서 화면의 날짜
 * 고르기가 쓴다(ADR-038 §2 「날짜 고르기」, 사용자 결정 2026-11-18). 고른 전례일과 독서 세트(`?obs=` 등)는 붙이지 않아 그날의 기본 독서다.
 * 성무일과 탭에서 열었으면 그날의 같은 탭이다(ADR-060 §1, ADR-068 §1, ADR-071 §1). 감사성찬례 탭(`office`가 null)은 `form`이 감사성찬례 설정의 형식이고,
 * 예식문(`rite`)이면 `?rite=1`이다. 보던 형식과 고른 값은 넘기지 않는다(ADR-086 §2).
 * @param {string} date  "YYYY-MM-DD"
 * @param {string} today  "YYYY-MM-DD"
 * @param {"morning" | "midday" | "evening" | "compline" | null} [office]
 * @param {import("../types.js").OfficeForm} [form]  그 탭의 형식. 아침기도와 저녁기도는 설정의 형식이다(`pickerTabOf`, ADR-086 §2). 낮기도와 밤기도는 늘 예식문이라 적지 않는다.
 *   쿼리는 lectionary.js `officeQuery`, `eucharistTabQuery`와 같다
 */
function lectionaryPathOf(date, today, office = null, form = "readings") {
  const query = office === "midday" || office === "compline" ? `?office=${office}`
    : office ? `?office=${office}${form === "readings" ? "" : "&rite=1"}${form === "weekly" ? "&canticles=1" : ""}`
    : form === "rite" ? "?rite=1" : "";
  return `${date === today ? "/lectionary" : `/lectionary/${date}`}${query}`;
}

/**
 * 그 달의 월간 주소. 이번 달에는 날짜를 적지 않아, 다음 달에 다시 열면 그달이다(`listPathOf`와 같은 규칙). 목록의 월간 단추와 날짜 고르기 패널의
 * 달이 쓴다.
 * @param {number} y @param {number} m  1-12
 * @param {string} today  "YYYY-MM-DD"
 */
function monthPathOf(y, m, today) {
  const key = `${String(y).padStart(4, "0")}-${String(m).padStart(2, "0")}`;
  return today.slice(0, 7) === key ? "/calendar" : `/calendar/${key}`;
}

/**
 * 월간 ‹ ›의 주소. 이번 달이면 날짜 없이 `/calendar`다(`monthPathOf`). 계산 범위 밖이면 null이라 단추가 사라진다.
 * @param {number} y @param {number} m @param {-1 | 1} delta
 * @param {string} today  "YYYY-MM-DD"
 */
function monthStepPath(y, m, delta, today) {
  const to = monthStep(y, m, delta);
  return to && monthPathOf(to.y, to.m, today);
}

/**
 * 목록 ‹ ›의 주소. 앞뒤 달 1일의 줄이고, 그날이 오늘(매달 1일)이면 날짜 없이 `/calendar/list`다(`listPathOf`). 계산 범위 밖이면 null이라 단추가 사라진다.
 * @param {number} y @param {number} m @param {-1 | 1} delta
 * @param {string} today  "YYYY-MM-DD"
 */
function listStepPath(y, m, delta, today) {
  const to = monthStep(y, m, delta);
  return to && listPathOf(toKey(to.y, to.m, 1), today);
}

/**
 * 목록 줄의 등급 — 주일과 대축일, 주요축일은 `major`, 축일은 `minor`, 평일은 빈 값이다. 모든 날을 보이므로 주일과 축일을 찾기 쉽게
 * 한다. 굵기는 두 단계라 `major`와 `minor`의 제목이 모두 500, 평일이 400이다(DESIGN.md §3, 사용자 결정 2026-11-16). 검색 결과의 전례일 줄도
 * 같은 규칙을 색인으로 따로 계산한다(search.js `LECT_BOLD_RANKS`, `lectRowOf`). 한쪽을 고치면 다른 쪽도 고친다.
 * @param {LectionaryModel} m
 * @returns {"major" | "minor" | ""}
 */
function rowLevelOf(m) {
  // 소속교회와 무관한 그날의 기본 독서로 정한다. 소속교회 축성일의 줄도 월간 칸처럼 그날의 강조를 따른다(ADR-041 §6, PR #542 리뷰)
  const rank = m.publicInitial.observance.rank;
  if (m.resolved.coord.type === "sunday" || rank === "principal" || rank === "privileged_sunday" || rank === "major_feast" || rank === "sunday") return "major";
  return rank === "minor_feast" || rank === "regional_festival" ? "minor" : "";
}

/**
 * 목록 줄의 감사성찬례를 드리는 때의 차례로 놓는 비교 함수(ADR-060 §2). 저녁 전례(성 토요일의 부활밤)는 맨 뒤이고, 같은 축일의
 * 감사성찬례끼리는 `EUCHARIST_ORDER`(lectionary.js)의 차례다. 표에 없는 감사성찬례는 표에 있는 것보다 앞이고, 같은 자리끼리는 받은 차례 그대로다(정렬이 안정적이다).
 * @param {LectionaryModel} a @param {LectionaryModel} b
 */
function byEucharistTime(a, b) {
  const evening = (/** @type {LectionaryModel} */ x) => (x.selected.evening ? 1 : 0);
  const order = (/** @type {LectionaryModel} */ x) => EUCHARIST_ORDER.indexOf(x.selected.observance.id);
  return evening(a) - evening(b) || order(a) - order(b);
}

/**
 * 그날 따로 드리는 다른 감사성찬례의 전례일 id(ADR-060 §2). 전례독서 목록의 줄 가운데 처음 보이는 독서와 다른 때에 드리는 것이다. 저녁 전례(성
 * 토요일의 부활밤, 설계서 R-6.1-evening)와 같은 날 지키는 다른 대축일(12.25의 성탄 밤과 새벽)이다. 대축일 둘이 한 날에 겹치면 옮김 계산이
 * 하나를 옮기므로, 한 날에 함께 남은 대축일은 한 축일의 여러 감사성찬례다(성탄일은 밤, 새벽, 낮의 세 감사성찬례. ADR-044 §3). 그 밖의 줄(사계재의
 * 지향, 추수감사주일과 연중 주일, 설날과 평일, 대체 독서, 옮겨 지킬 수 있는 축일)은 한 감사성찬례에서 고르는 독서라 넣지 않는다. 줄에 적는 차례는
 * `byEucharistTime`이 정한다.
 * @param {LectionaryModel} m  그날 처음 보이는 독서의 모델
 * @returns {string[]}
 */
function otherEucharistIdsOf(m) {
  // 주일로 옮겨 지킬 수 있는 대축일(`optional`, 성탄 2주일의 공현대축일)은 그 주일의 감사성찬례에서 고르는 독서다
  const ids = m.choices.filter((c) => c.candidate !== m.selected
    && (c.candidate.evening || (c.candidate.observance.rank === "principal" && c.candidate.status === "proper")))
    .map((c) => c.candidate.observance.id);
  return [...new Set(ids)];
}

/**
 * 줄의 글에서 요일을 뺀다(ADR-058 §2). 왼쪽 날짜 칸이 요일을 보이므로, 절기와 주 번호로 만든 평일 이름의 끝 요일만 뺀다. 「연중 34주 화요일」은
 * 「연중 34주」다. 요일이 이름의 일부인 날(성주간 월요일, 재의 수요일)과 주 번호가 없는 이름(「성탄 후 화요일」)은 그대로다. 뒤의 상태
 * 표시(「 · 저녁」)는 남긴다.
 * @param {string} text
 */
function rowTextOf(text) {
  return text.replace(/^(.+ \d+주) [월화수목금토]요일(?=$| ·)/, "$1");
}

/**
 * 주 번호가 없고 주일과 절기가 다른 날의 주간 라벨(ADR-060 §2). 주 중간에 바뀐 절기다. 성탄일부터 다음 주일 전까지는 「성탄 후 주간」, 재의 수요일부터
 * 토요일까지는 「사순 시작」이다(사용자 결정 2026-11-27). 나머지 셋은 계산 범위 끝에서 주일을 풀지 못할 때만 쓴다.
 */
const SEASON_HEAD = { advent: "대림", christmas: "성탄 후 주간", lent: "사순 시작", easter: "부활", ordinary: "연중" };
/**
 * 주 번호가 없고 그 주 평일에도 주 번호가 없는 주일의 주간 라벨. 성지주일은 「성주간」, 성탄일이 주일이면 「성탄 후 주간」이다(ADR-060 §2, 사용자 결정 2026-11-27).
 */
const UNNUMBERED_SUNDAY_HEAD = { lent: "성주간", christmas: "성탄 후 주간" };

/**
 * 그날 격자의 이름에서 읽는 주 이름 — 「연중 34주일」과 「연중 34주 화요일」은 「연중 34주」다. 주 번호가 없으면(「성령강림대축일」,
 * 「성탄 8일 전」, 「재의 수요일 후 목요일」, 「성주간 월요일」) null이다.
 * @param {ResolvedDate | null} resolved
 * @returns {string | null}
 */
function ownWeekOf(resolved) {
  const grid = resolved?.candidates.find(isGrid);
  const name = grid ? String(grid.observance.name || "") : "";
  const numbered = name.match(/^(.+ \d+주)(?:일| [월화수목금토]요일)$/);
  return numbered ? numbered[1] : null;
}

/**
 * 주일의 주간 라벨. 주일이 주 번호 없는 대축일이면 그 주 평일 독서가 속한 주를 따른다(사용자 결정 2026-11-27). 성령강림대축일의 평일은
 * 연중 주간이라(기도서 연중 주일 구간표) 「연중 7주」 같은 이름이다. 평일에도 주 번호가 없으면 `UNNUMBERED_SUNDAY_HEAD`다.
 * @param {ResolvedDate} sunday
 * @param {() => ResolvedDate | null} mondayOf  그다음 월요일. 주일에 주 번호가 없을 때만 부른다. 계산 범위 밖이면 null
 * @returns {string | null}
 */
function sundayWeekOf(sunday, mondayOf) {
  const season = sunday.coord.season || "";
  return ownWeekOf(sunday) ?? ownWeekOf(mondayOf()) ?? /** @type {Record<string, string>} */ (UNNUMBERED_SUNDAY_HEAD)[season] ?? null;
}

/**
 * 그날이 속한 주의 이름 — 목록의 주간 라벨(ADR-060 §2). 주 번호가 있으면 그것이고, 주일은 `sundayWeekOf`, 주 번호가 없는 평일은 그 주
 * 주일의 주간 라벨을 잇는다. 주 중간에 절기가 바뀌어 주일과 절기가 다르면 `SEASON_HEAD`다(대림 4주 안의 성탄일은 「성탄 후 주간」, 재의
 * 수요일은 「사순 시작」).
 * 주일과 월요일은 그날에 주 번호가 없을 때만 푼다. 대부분의 평일은 제 이름에 주 번호가 있어, 줄마다 엔진을 세 번 돌리지 않는다(코드 리뷰 2026-11-27).
 * @param {ResolvedDate} resolved
 * @param {() => ResolvedDate | null} sundayOf  그 주의 주일(그날이 주일이면 그날). 계산 범위 밖이면 null
 * @param {() => ResolvedDate | null} mondayOf  그 주의 월요일. 계산 범위 밖이면 null
 * @returns {string}
 */
function weekLabelOf(resolved, sundayOf, mondayOf) {
  const own = ownWeekOf(resolved);
  if (own) return own;
  const season = resolved.coord.season || "";
  const sunday = sundayOf();
  if (sunday && (sunday === resolved || sunday.coord.season === season)) {
    const head = sundayWeekOf(sunday, mondayOf);
    if (head) return head;
  }
  return /** @type {Record<string, string>} */ (SEASON_HEAD)[season] ?? "";
}

/**
 * 줄의 제목과 그 아래 줄(ADR-060 §2). 주간 라벨과 같은 평일 이름(「연중 34주」)은 적지 않고 제목 없이 둔다. 그날 기리는 성인과 기념일은 제목으로
 * 올리지 않고 아래 줄에 둔다(사용자 결정 2026-12-02 — 주요축일이 아닌 성인 축일을 전례일로 강조하지 않는다. 2.14처럼 성인이 둘인 날 한 사람만
 * 제목이 되지도 않는다). 아래 줄은 순서를 그대로 두고 이름 뒤의 「축일」, 「기념일」만 뗀다. 다른 전례일로 내려간 평일 이름이 주간 라벨과 같으면
 * (축성일이 제목인 날의 「연중 3주」) 그 줄도 적지 않는다(사용자 결정 2026-11-27).
 * @param {string} title  요일을 뺀 제목
 * @param {string[]} all  제목 아래의 줄
 * @param {string} week  주간 라벨
 * @returns {{ title: string, subtitle: string | null, feasts: string[], lines: string[] }}
 */
function rowTitleOf(title, all, week) {
  // 이름 뒤의 「축일」, 「기념일」은 제목에도 아래 줄에도 적지 않는다(사용자 결정 2026-11-27). 축일 줄과 그 밖의 줄을 이 꼬리말로 가르므로 가른 뒤에 뗀다
  const bare = (/** @type {string} */ line) => line.replace(/ (?:축일|기념일)$/, "");
  // 그날 기리는 성인의 축일은 축성일, 기념일 줄보다 위에 둔다(사용자 결정 2026-11-27)
  const isFeast = (/** @type {string} */ line) => / 축일$/.test(line);
  /** @param {string[]} from */
  const split = (from) => ({ feasts: from.filter(isFeast).map(bare), lines: from.filter((line) => !isFeast(line)).map(bare) });
  const lines = all.filter((line) => line !== week);
  if (title === week) return { title: "", subtitle: null, ...split(lines) };
  // 제목의 괄호 설명도 제목 아래 첫 줄로 내린다(「성 니콜라(대한성공회 수호성인, 미라의 주교, 326년)」, 사용자 결정 2026-11-27)
  const own = title.match(/^([^()]+)\(([^()]+)\)$/);
  return { title: own ? own[1] : title, subtitle: own ? own[2] : null, ...split(lines) };
}

/**
 * 목록 줄 하나(ADR-060 §2, ADR-038 §2 「목록 보기」). 글은 전례독서 제목 영역과 같고(`headLinesOf`), 주간 라벨과 같은 평일 이름은 적지 않는다(`rowTitleOf`).
 * 해(「짝수해」, 「나해 시작」)와 색 이름은 줄에 적지 않는다. 색은 날짜 칸의 막대이고, 색 이름은 링크 이름에 싣는다. 선택 대체색은 싣지 않는다
 * (DESIGN.md §2). 장절은 전례독서 화면이 처음 보이는 독서(기본 전례일, 첫째 세트, 기억한 트랙)다. 그날 따로 드리는 감사성찬례가 더 있으면
 * (`otherEucharistIdsOf`) 그 독서도 차례로 적고, 감사성찬례마다 「감사성찬례」 아래에 그 전례일의 이름을 적는다. 그 아래에 아침기도와 저녁기도의 장절을 엔진이
 * 낸 대로 적는다(ADR-056 §3). 생략할 수 있는 시편의 표시는 기도서 표의 글자 그대로이고, 「또는」이 있는 칸은 앞의 것만 적는다(감사성찬례의
 * 줄과 같다). 그날 그 기도의 독서가 없거나 성무일과 독서 표를 받지 못했으면(`office`가 null) 그 줄을 뺀다.
 * @param {LectionaryModel} m
 * @param {string} today  "YYYY-MM-DD"
 * @param {string} week  그날이 속한 주의 이름(`weekLabelOf`)
 * @param {OfficeDay | null} [office]  그날의 아침기도와 저녁기도
 * @param {LectionaryModel[]} [more]  그날 따로 드리는 다른 감사성찬례의 모델(`otherEucharistIdsOf`). 저마다 그 전례일을 처음 연 화면이다. 줄의 차례는 `byEucharistTime`이 정한다
 * @param {DotOffice[]} [read]  그날 읽은 기도(office-log.js). 그 기도의 장절 앞에 읽은 표시를 둔다(ADR-103 §8). 감사성찬례가 여럿인 날은 기록이 어느 것인지
 *   구별하지 않아(ADR-103 §1) 모두에 둔다
 * @returns {ListRow}
 */
function listRowOf(m, today, week, office = null, more = [], read = []) {
  const { date } = m;
  const head = headLinesOf(m);
  const p = /** @type {{ y: number, m: number, d: number }} */ (parseDate(date));
  const weekday = dayOfWeek(date);
  // 대재일, 소재일, 기도 주간과 교회 축성일은 한 줄에 가운뎃점으로 잇는다. 옮긴 축일의 안내(「12월 6일에서 옮겨 옴」)는 목록에 적지 않는다.
  // 전례독서 화면에는 그대로 있다(사용자 결정 2026-11-27, 줄을 짧게 하려고)
  const dedications = new Set(m.dedicationLines);
  // 교회 축성일과 축복일은 목록에서 「축성」, 「축복」으로 줄인다(「강릉성당 축성」, 사용자 결정 2026-11-27). 제목이 소속교회의 축성일이어도 같다
  const short = (/** @type {string} */ text) => text.replace(/ (축성|축복)일$/, " $1");
  const meta = [...head.meta.filter((item) => item.kind !== "cycle").map((item) => item.text), ...m.dedicationLines.map(short)];
  const names = head.names.filter((line) => !dedications.has(line));
  // 주일로 옮겨 지킬 수 있다는 안내(「1월 4일로 옮겨 지킬 수 있음」)는 실제로 옮긴 것이 아니라 고를 수 있다는 뜻이라 남긴다(사용자 결정 2026-11-27)
  // 설과 겹쳐 옮겨 온 해(2049-02-03)는 안내가 「2월 2일에서 옮겨 옴 · 1월 31일로 옮겨 지킬 수 있음」으로 이어져 있어 항목마다 고른다
  const optional = head.notes.flatMap((note) => note.split(" · ").filter((part) => / 옮겨 지킬 수 있음$/.test(part)));
  // 다른 전례일로 내려간 소속교회의 축성일(주일, 축일과 겹친 날)도 「축성」으로 줄인다
  const shown = rowTitleOf(rowTextOf(head.title), [...optional, ...names, ...head.others.map((o) => short(rowTextOf(o)))], week);
  // 감사성찬례를 여럿 드리는 축일(12.25)은 제목을 축일 이름 하나로 적고, 다른 감사성찬례의 이름(성탄 밤, 새벽)은 아래 줄에 적지 않는다. 그 이름은
  // 장절의 「감사성찬례」 아래에 있다(사용자 결정 2026-12-15, ADR-083 §3)
  const feastDay = EUCHARIST_ORDER.includes(m.selected.observance.id);
  const memberNames = new Set(feastDay ? m.resolved.candidates.filter((c) => EUCHARIST_ORDER.includes(c.observance.id))
    .map((c) => shortName(String(c.observance.name || ""))) : []);
  const subtitle = feastDay ? null : shown.subtitle;
  const feasts = shown.feasts.filter((line) => !memberNames.has(line));
  const lines = shown.lines.filter((line) => !memberNames.has(line));
  // 사계재는 괄호 설명 바로 아래, 성인 축일과 소재일, 축성의 줄보다 먼저다. 그날의 색(자색)을 정하고 그날이 소재일인 까닭이며, 월간 칸도 성인 대신
  // 사계재를 적는다(사용자 결정 2026-12-02, ADR-060 §2)
  const embers = head.embers.map((e) => short(rowTextOf(e)));
  const title = feastDay ? EUCHARIST_FEAST_NAME : short(shown.title);
  const isToday = date === today;
  // 색은 그날의 색이다(월간 칸과 같은 `calendarColorsOf`). 사계재 날의 축일이면 자색과 축일 색을, 성인의 색이 다른 날은 「적색 또는 백색」을 그린다.
  // 전례독서 머리의 색(`m.colors`)은 고른 독서의 색 하나라 쓰지 않는다(사용자 결정 2026-12-01). 처음 화면이 자기 색을 가진 후보인 날(소속교회의
  // 축성일은 그날이 평일이어도 백색, `ownColor`)은 머리의 색 그대로다
  const dayColors = m.ownColor ? m.colors.map((code) => ({ code, or: false })) : calendarColorsOf(m.resolved);
  const colorNamesText = colorNames(dayColors);
  // 감사성찬례가 둘 이상인 날(12.25의 성탄 밤과 새벽과 낮, 성 토요일의 부활밤)은 모두 적고, 저마다 「감사성찬례」 아래에 전례일의 이름을
  // 적어 구별한다(사용자 결정 2026-12-14, ADR-060 §2). 이름은 전례독서 목록의 줄 이름이고, 차례는 드리는 때의 차례다(성탄은 밤, 새벽, 낮)
  const eucharists = [m, ...more].filter((x) => (x.slots || []).length).sort(byEucharistTime);
  // 하나만 남아도 그날 처음 보이는 독서가 아니면(그날의 독서가 없고 저녁 전례만 있으면) 이름을 적는다. 그날의 독서로 읽히지 않게 한다
  const named = eucharists.length > 1 || (eucharists.length === 1 && eucharists[0] !== m);
  /** @type {ListReading[]} */
  const readings = eucharists.map((x) => {
    const slots = x.slots || [];
    const own = named ? (x.choices.find((c) => c.candidate === x.selected && c.active)?.name ?? shortName(String(x.selected.observance.name || ""))) : null;
    const note = [own ? rowTextOf(own) : null, x.track ? TRACK_NAME[x.track] : null].filter(Boolean).join(" · ") || null;
    return { name: "감사성찬례", note, refs: slots.map((s) => s.label).filter(Boolean), office: "eucharist", read: read.includes("eucharist") };
  });
  for (const key of /** @type {const} */ (["morning", "evening"])) {
    const refs = office ? office[key].readings.map((r) => r.label).filter(Boolean) : [];
    if (refs.length) readings.push({ name: OFFICE_NAME[key], note: null, refs, office: key, read: read.includes(key) });
  }
  const level = rowLevelOf(m);
  return {
    date, day: p.d, weekday: WEEKDAY_KO[weekday], isSunday: weekday === 0, week, href: `/lectionary/${date}?office=auto`, isToday,
    level,
    title, subtitle, embers, feasts,
    colors: dayColors.map((c) => ({ code: c.code, name: COLOR_LABEL[c.code] || c.code, or: c.or })),
    meta, lines, readings, read: read.join(" "),
    // 보이는 글을 모두 싣는다(WCAG 2.5.3). 색은 막대뿐이라 이름으로 싣고, 읽은 표시는 「읽음」으로 싣는다.
    label: [
      isToday ? "오늘" : null, `${p.m}월 ${p.d}일 ${CAL_WEEKDAY_FULL[weekday]}`, title, subtitle, colorNamesText, ...embers, ...feasts, ...meta, ...lines,
      ...readings.map((r) => [r.name, r.note, r.read ? "읽음" : null, r.refs.join(", ")].filter(Boolean).join(" ")),
    ].filter(Boolean).join(", "),
  };
}

/** 한 번에 더하고 내리는 줄 수(한 주, ADR-038 §2). */
const LIST_STEP_DAYS = 7;
/** 처음에 그리는 줄 — 주소의 날짜 앞 2주와 뒤 4주. */
const LIST_DAYS_BEFORE = 14;
const LIST_DAYS_AFTER = 28;
/** 화면에 두는 줄 수(약 200일, ADR-038 §2). */
const LIST_MAX_ROWS = 196;
/** 월간 표에서 처음에 그리는 주 — 주소의 주 앞 네 주와 뒤 여덟 주(ADR-093 §1). */
const WEEK_DAYS_BEFORE = 28;
const WEEK_DAYS_AFTER = 55;
/** 월간 표에서 한 번에 더하는 날(두 주). */
const WEEK_STEP_DAYS = 14;
/** 월간 표에 두는 주(약 반년)와 한 번에 내리는 주(ADR-093 §1). */
const WEEK_MAX_ROWS = 26;
const WEEK_TRIM_STEP = 4;

/**
 * 그 날짜 바로 앞의 n일을 날짜 차례로. 계산 범위(1583-9999) 밖은 뺀다 — 범위 끝이면 빈 배열이다.
 * @param {string} date @param {number} n
 * @returns {string[]}
 */
function listDatesBefore(date, n) {
  /** @type {string[]} */
  const dates = [];
  for (let i = n; i >= 1; i--) {
    const d = addDays(date, -i);
    if (d !== null && isComputableDate(d)) dates.push(d);
  }
  return dates;
}

/**
 * 그 날짜 바로 뒤의 n일을 날짜 차례로. 계산 범위 밖은 뺀다.
 * @param {string} date @param {number} n
 * @returns {string[]}
 */
function listDatesAfter(date, n) {
  /** @type {string[]} */
  const dates = [];
  for (let i = 1; i <= n; i++) {
    const d = addDays(date, i);
    if (d !== null && isComputableDate(d)) dates.push(d);
  }
  return dates;
}

/**
 * 목록의 상단 바가 보이는 달(ADR-038 §2). ‹ ›는 앞뒤 달 1일의 줄, 「오늘」은 오늘 줄, 오른쪽 단추는 그 달의 월간이다.
 * @param {number} y @param {number} m  1~12
 * @param {string} today  "YYYY-MM-DD"
 * @returns {ListMonth}
 */
function listMonthOf(y, m, today) {
  return {
    year: y, month: m, title: `${y}년 ${m}월`, lengths: titleDateLengths(y, m),
    // 「오늘」은 목록의 오늘 줄로 간다(ADR-038 §2, 사용자 결정 2026-12-28). 주소에 날짜가 없어, 목록을 켜 둔 채 날이 바뀌어도 누른 때의 오늘이다
    hrefs: { prev: listStepPath(y, m, -1, today), next: listStepPath(y, m, 1, today), today: "/calendar/list", view: monthPathOf(y, m, today) },
  };
}

/**
 * 줄이 너무 많으면 보던 줄에서 먼 쪽부터 한 주씩 내린다(ADR-038 §2). 내릴 줄 수를 낸다. 월간 표는 26주까지 두고 네 주씩 내린다(ADR-093 §1).
 * 쪽마다 내릴 수 있는 줄은 `room`까지다. 화면에서 줄을 더하는 거리 안의 줄은 내리면 곧 다시 더하므로 세지 않는다(`trimRoomOf`, #1249). 먼 쪽에
 * 내릴 줄이 남지 않으면 다른 쪽에서 내리고, 양쪽 모두 남지 않으면 `max`를 넘어도 그대로 둔다.
 * @param {number} total  그려 둔 줄 수
 * @param {number} topIndex  상단 바 바로 아래 줄의 차례
 * @param {number} [max]  둘 줄 수 @param {number} [step]  한 번에 내리는 줄 수
 * @param {{ above: number, below: number }} [room]  위와 아래에서 내릴 수 있는 줄 수
 * @returns {{ above: number, below: number }}
 */
function listTrimOf(total, topIndex, max = LIST_MAX_ROWS, step = LIST_STEP_DAYS, room = { above: Infinity, below: Infinity }) {
  let above = topIndex;
  let below = total - topIndex - 1;
  let roomAbove = room.above;
  let roomBelow = room.below;
  const cut = { above: 0, below: 0 };
  while (above + below + 1 > max) {
    const canAbove = above > 0 && roomAbove > 0;
    const canBelow = below > 0 && roomBelow > 0;
    if (canAbove && (above >= below || !canBelow)) {
      const n = Math.min(step, above, roomAbove);
      above -= n;
      roomAbove -= n;
      cut.above += n;
    } else if (canBelow) {
      const n = Math.min(step, below, roomBelow);
      below -= n;
      roomBelow -= n;
      cut.below += n;
    } else {
      break;
    }
  }
  return cut;
}

/** 맞춘 자리로 치는 오차(px). 줄의 위치와 스크롤 값이 소수 자리라 맞춘 자리에서도 조금 어긋난다. */
const LIST_SNAP_SLACK_PX = 1;

/**
 * 스크롤하는 키가 가리키는 쪽: 아래 1, 위 -1. 스크롤하지 않거나 알 수 없는 키는 0이다(Tab으로 옮긴 포커스가 일으킨 스크롤 등은 스크롤 값으로 잰다).
 * @param {{ key: string, shiftKey: boolean }} e
 * @returns {number}
 */
function keyScrollDir(e) {
  if (e.key === "ArrowDown" || e.key === "PageDown" || e.key === "End") return 1;
  if (e.key === "ArrowUp" || e.key === "PageUp" || e.key === "Home") return -1;
  if (e.key === " ") return e.shiftKey ? -1 : 1;
  return 0;
}

/**
 * 스크롤이 멈춘 자리에서 맞출 자리를 고른다(ADR-060 §2 「스크롤이 멈추면」). 손가락으로 밀었으면 가장 가까운 자리다. 휠과 키보드는 한 번에 움직이는
 * 거리가 정해져 있어(40-100px) 줄 높이의 절반보다 짧으면 가장 가까운 자리가 움직이기 전의 자리라 제자리로 돌아온다. 그래서 움직인 쪽으로 움직이기 전의
 * 자리를 넘는 자리 가운데 가장 가까운 자리로 간다.
 * @param {number[]} stops  맞출 수 있는 스크롤 값
 * @param {number} at  지금의 스크롤 값
 * @param {number | null} from  휠이나 키보드로 움직이기 전의 스크롤 값. 손가락이면 null
 * @param {number | null} [toward]  움직인 쪽을 재는 스크롤 값. 맞추는 스크롤이 가는 도중에 휠을 돌렸으면 `from`은 그 스크롤의 끝이고 이것은 휠을
 *   돌리기 직전의 자리다. 끝에서 재면 그 스크롤이 끝나기 전에 아래로 돌린 휠을 위로 돌린 것으로 본다. 주지 않으면 `from`이다
 * @param {number} [known]  입력이 알려 준 움직인 쪽(아래 1, 위 -1). 휠의 방향과 화살표, Page 키가 그렇다. 있으면 스크롤 값으로 재지 않는다.
 *   맞추는 스크롤이 위로 가는 순간에 아래로 돌린 휠이 오면, 스크롤 값은 그 스크롤이 움직인 쪽(위)을 가리킨다. 그대로 재면 휠을 아래로 돌리는데 목록이
 *   한 줄씩 위로 간다(줄이 길수록 맞추는 스크롤이 길어 자주 겹친다, 2026-11-29).
 *   다만 화면이 움직이기 전의 자리에서 그 반대쪽에 와 있고 스크롤 값도 반대쪽으로 움직였으면 스크롤 값을 따른다. 이어진 스크롤 하나에서 이것은
 *   마지막 입력의 방향뿐이다. 아래로 여러 줄 내린 끝에 조금 되돌렸을 때 이것만 보면 움직이기 전의 자리보다 위의 줄로 돌아간다(코드 리뷰 2026-11-29)
 * @returns {number | null}  맞출 스크롤 값. 이미 맞았으면 null
 */
function listSnapOf(stops, at, from, toward = from, known = 0) {
  const measured = toward !== null && Math.abs(at - toward) > LIST_SNAP_SLACK_PX ? Math.sign(at - toward) : 0;
  const reversed = known !== 0 && from !== null && (at - from) * known < -LIST_SNAP_SLACK_PX && measured === -known;
  const dir = from === null ? 0 : (known && !reversed ? known : measured);
  const ahead = dir && from !== null ? stops.filter((s) => (s - from) * dir > LIST_SNAP_SLACK_PX) : stops;
  /** @type {number | null} */
  let best = null;
  for (const s of ahead.length ? ahead : stops) if (best === null || Math.abs(s - at) < Math.abs(best - at)) best = s;
  return best === null || Math.abs(best - at) <= LIST_SNAP_SLACK_PX ? null : best;
}

// 날짜 고르기(ADR-038 §2 「날짜 고르기」): 상단 바의 달 제목이 여는 패널의 세 단계. 날 패널은 목록이 날까지 고를 때, 달 패널은 월간이 처음 열 때와 날 패널의
// 머리를 눌렀을 때, 해 패널은 달 패널의 머리를 눌렀을 때다. 캘린더의 계산 범위(1583-9999년) 밖으로는 옮기지 않는다.

/** 해 패널 한 쪽의 해 수 — 네 칸씩 세 줄. */
const PICKER_YEAR_PAGE = 12;

/** 그달의 날 수. 그 날짜가 있는지는 엔진의 `parseDate`가 가린다(2월 29일은 윤년에만 있다). @param {number} y @param {number} m  1-12 */
function daysInMonth(y, m) {
  let d = 28;
  while (d < 31 && parseDate(toKey(y, m, d + 1))) d++;
  return d;
}

/**
 * 날 패널: 그달의 날을 일요일부터 칸에 넣는다. 다른 달의 날은 비운다(null). 날마다 그날의 색(월간 칸의 점과 같다), 오늘인지, 지금 보는 날(목록의
 * 맨 위 줄)인지를 싣는다. `adjacent`면 첫 주와 마지막 주의 빈 칸을 앞뒤 달의 날로 채운다(작은 화면의 달력, ADR-058 §3, 사용자 결정 2026-11-28).
 * 그 날은 `outside`이고 오늘이나 지금 보는 날로 표시하지 않는다. 앞뒤 달이 계산 범위 밖이면 비운 채 둔다.
 * @param {number} y @param {number} m
 * @param {string} today  "YYYY-MM-DD"
 * @param {string | null} current  지금 보는 날
 * @param {(date: string) => CalendarColor[]} colorsOf  그날의 색
 * @param {boolean} [adjacent]
 * @returns {PickerDays}
 */
function pickerDays(y, m, today, current, colorsOf, adjacent = false) {
  const lead = dayOfWeek(toKey(y, m, 1));
  const prev = monthStep(y, m, -1);
  const next = monthStep(y, m, 1);
  /** @type {(y: number, m: number, d: number, weekday: number) => PickerDay} */
  const outsideDay = (py, pm, d, weekday) => {
    const date = toKey(py, pm, d);
    return { date, day: d, weekday, colors: colorsOf(date), isToday: false, isCurrent: false, outside: true };
  };
  /** @type {(PickerDay | null)[]} */
  const cells = [];
  const prevLast = adjacent && prev ? daysInMonth(prev.y, prev.m) : 0;
  for (let i = 0; i < lead; i++) cells.push(adjacent && prev ? outsideDay(prev.y, prev.m, prevLast - lead + 1 + i, i) : null);
  const last = daysInMonth(y, m);
  for (let d = 1; d <= last; d++) {
    const date = toKey(y, m, d);
    cells.push({ date, day: d, weekday: (lead + d - 1) % 7, colors: colorsOf(date), isToday: date === today, isCurrent: date === current });
  }
  for (let d = 1; cells.length % 7; d++) cells.push(adjacent && next ? outsideDay(next.y, next.m, d, cells.length % 7) : null);
  return { y, m, title: `${y}년 ${m}월`, cells, prev, next };
}

/**
 * 달 패널: 그해의 열두 달. 지금 보는 달(월간은 그 달, 목록은 맨 위 줄의 달)과 오늘이 있는 달을 표시한다.
 * @param {number} y
 * @param {string} today  "YYYY-MM-DD"
 * @param {{ y: number, m: number } | null} current
 * @returns {PickerMonths}
 */
function pickerMonths(y, today, current) {
  const t = parseDate(today);
  /** @type {PickerCell[]} */
  const cells = [];
  for (let m = 1; m <= 12; m++) {
    cells.push({ y, m, label: `${m}월`, isToday: !!t && t.y === y && t.m === m, isCurrent: !!current && current.y === y && current.m === m });
  }
  return { title: `${y}년`, cells, prev: isComputableYear(y - 1) ? y - 1 : null, next: isComputableYear(y + 1) ? y + 1 : null };
}

/**
 * 해 패널 한 쪽의 첫 해. 고른 해가 둘째 줄의 첫 칸에 오게 넷 앞에서 시작한다. 지난 몇 해보다 앞으로 올 해를 더 많이 보이려는 것이다.
 * 계산 범위의 끝에서는 범위 안으로 당긴다.
 * @param {number} y
 */
function pickerYearStart(y) {
  return Math.min(Math.max(y - 4, MIN_YEAR), MAX_YEAR - PICKER_YEAR_PAGE + 1);
}

/**
 * 해 패널: `start`부터 열두 해. ‹ ›는 열두 해씩 옮기고, 계산 범위의 끝에서는 범위 안의 마지막 쪽에서 멈춘다.
 * @param {number} start  `pickerYearStart`의 값이나 앞뒤 쪽의 첫 해
 * @param {string} today  "YYYY-MM-DD"
 * @param {number | null} current  지금 보는 해
 * @returns {PickerYears}
 */
function pickerYears(start, today, current) {
  const t = parseDate(today);
  const last = start + PICKER_YEAR_PAGE - 1;
  /** @type {PickerCell[]} */
  const cells = [];
  for (let y = start; y <= last; y++) cells.push({ y, m: 0, label: String(y), isToday: !!t && t.y === y, isCurrent: y === current });
  return { title: `${start}-${last}년`, cells, prev: pickerYearStep(start, -1), next: pickerYearStep(start, 1) };
}

/**
 * 해 패널에서 한 쪽 옮긴 첫 해. 열두 해씩 옮기되 계산 범위의 끝에서는 범위 안의 마지막 쪽에서 멈추고, 더 옮길 쪽이 없으면 null이다.
 * @param {number} start  지금 쪽의 첫 해 @param {-1 | 1} dir
 * @returns {number | null}
 */
function pickerYearStep(start, dir) {
  if (dir < 0) return start > MIN_YEAR ? Math.max(start - PICKER_YEAR_PAGE, MIN_YEAR) : null;
  return start + PICKER_YEAR_PAGE - 1 < MAX_YEAR ? Math.min(start + PICKER_YEAR_PAGE, MAX_YEAR - PICKER_YEAR_PAGE + 1) : null;
}

/** A swipe has to travel this far sideways (px) to step — the install slider's 40px. */
const SWIPE_STEP_PX = 40;
/** …and this much more sideways than up or down, the bookmark rows' axis bias (bookmark-gestures.js `SWIPE_ANGLE_BIAS`). */
const SWIPE_STEP_BIAS = 1.2;

/**
 * 손가락을 뗀 자리까지 움직인 거리로 쓸어넘기기를 정한다(사용자 결정 2026-12-02, ADR-058 §3). 왼쪽으로 쓸면 ›(1), 오른쪽으로 쓸면 ‹(-1)이고,
 * 짧거나 비스듬하면 0이다. 제자리로 돌아와 뗀 손가락은 옮기지 않는다.
 * @param {number} dx  가로로 움직인 거리(오른쪽이 +)
 * @param {number} dy  세로로 움직인 거리
 * @returns {-1 | 0 | 1}
 */
function swipeStepOf(dx, dy) {
  if (!(Math.abs(dx) >= SWIPE_STEP_PX && Math.abs(dx) > Math.abs(dy) * SWIPE_STEP_BIAS)) return 0;
  return dx < 0 ? 1 : -1;
}
/**
 * 지금 쪽에서 한 쪽 옮긴 자리. 날 패널은 한 달, 달 패널은 한 해, 해 패널은 열두 해이고, 계산 범위 밖이면 null이다.
 * @param {{ mode: "day" | "month" | "year", y: number, m: number, yearStart: number }} s @param {-1 | 1} dir
 * @returns {{ y: number, m: number, yearStart: number } | null}
 */
function pickerSpotStep(s, dir) {
  if (s.mode === "day") {
    const to = monthStep(s.y, s.m, dir);
    return to ? { y: to.y, m: to.m, yearStart: s.yearStart } : null;
  }
  if (s.mode === "month") return isComputableYear(s.y + dir) ? { y: s.y + dir, m: s.m, yearStart: s.yearStart } : null;
  const to = pickerYearStep(s.yearStart, dir);
  return to === null ? null : { y: s.y, m: s.m, yearStart: to };
}
// ── END CALENDAR_MODEL ──

// ── DOM ──

// 달 이동(이전 · 다음 · 오늘)은 #app 을 통째로 다시 그린다(route() 가 스켈레톤으로 먼저 비운다). 누른 링크가 사라져 포커스가
// body로 빠지면 키보드 · 스크린 리더 사용자는 달을 넘길 때마다 건너뛰기 링크 · 헤더 · 탭부터 다시 지나와야 한다(WCAG 2.4.3 —
// PR #348 리뷰). 그 링크들은 `data-focus-key`(범위 끝에서 자리만 남는 앞뒤 단추는 `data-focus-fallback` 「오늘」도)만 달고,
// 라우터가 누른 자리를 재 두었다가 새 화면의 같은 컨트롤로 포커스를 돌려준다(routing.js — 전례독서 · 구분 탭 · 검색과 같다).

/** 지금 그려 둔 달 — 달이 바뀌었는지 `commitMonth`가 본다. @type {string | null} */

/** 같은 화면 안에서 달이 바뀌면 고정 문구(setTitle) 대신 그 달을 읽힌다 — 전례독서의 announceDay 와 같은 몫. */
function announceMonth(/** @type {CalendarMonth} */ model) {
  announce(`${model.title} ${PAGE_TITLE}`);
}

/** 월간 표의 「오늘」을 누른 라우트의 순번. 그 라우트의 표는 오늘이 있는 주를 맨 위에 둔다(`renderCalendarView`). @type {number | null} */
let todayWeekSeq = null;

/**
 * 상단 바의 제목 자리에 달 이동 줄을 그린다 — 전례독서와 같은 줄이다(사용자 결정 2026-11-07). 달 제목은 날짜를 고르는 패널을 여는 단추다
 * (ADR-038 §2 「날짜 고르기」).
 * @param {CalendarMonth | ListMonth} model
 * @param {"month" | "list"} view  지금 보기. 오른쪽 단추는 다른 보기로 간다
 */
function commitMonthBar(model, view) {
  // 달은 「2027년 1월」이고 폭이 모자라면 「27년 1월」, 「1월」로 줄인다(ADR-062 §4). 스크린 리더는 전체 달을 읽는다(큰 화면은 단추의 이름,
  // 작은 화면은 숨긴 글). 작은 화면의 달 제목은 글자이고, 오른쪽 단추가 월간 달력을 내린다(ADR-058 §3). 큰 화면은 달 제목이 패널을 여는 단추다
  const small = isSmallLayout();
  const month = el("span", { className: "cal-month" },
    buildFitText(model.lengths, titleDateProbes(model.year, false), small ? model.title : undefined, titleDateProbes(model.year, true)));
  const trigger = small ? calendarDropTrigger("") : datePickerTrigger(month);
  setPickerTrigger(trigger, model, view);
  // 작은 화면의 달력은 뒤를 막지 않아 열린 동안에도 아이콘을 누를 수 있다. 다시 누르면 닫는다(ADR-058 §3)
  trigger.addEventListener("click", (e) => {
    if (!closeCalendarPicker()) openCalendarPicker(trigger, view, e.detail > 0);
  });
  // 이전 · 다음 달은 계산 범위 밖이면 자리만 지킨다
  commitDateBar({
    title: small ? month : trigger,
    todayHref: model.hrefs.today,
    prev: { href: model.hrefs.prev, label: "이전 달" },
    next: { href: model.hrefs.next, label: "다음 달" },
    view: small ? { trigger } : view === "month"
      ? { href: model.hrefs.view, label: "목록으로 보기", icon: HEADER_ICON_PATHS.viewList }
      : { href: model.hrefs.view, label: "월간으로 보기", icon: HEADER_ICON_PATHS.viewMonth },
  });
  // 월간 표의 「오늘」은 이번 달의 주소이지만 1일의 주가 아니라 오늘의 주를 연다. 이 처리기가 라우터(문서의 클릭 처리)보다 먼저 돌므로 이 누름의
  // 라우트는 다음 순번이다. 새 탭으로 여는 클릭은 이 화면을 바꾸지 않으므로 남기지 않는다
  if (view === "month") {
    _$("page-title").querySelector("a.lect-today")?.addEventListener("click", (e) => {
      const seq = window.routeSeq?.();
      if (seq !== undefined && !isModifiedClick(/** @type {MouseEvent} */ (e))) todayWeekSeq = seq + 1;
    });
  }
  // 새 줄을 그린 뒤에 삼는다. 작은 화면은 달력의 머리를 새 줄에 넣으므로(`mountPickerHead`), 먼저 삼으면 머리가 지울 옛 줄에 들어간다
  adoptPickerTrigger(trigger, view);
  if (pickerState?.trigger === trigger) placePicker();
}

// ── 날짜 고르기(ADR-038 §2 「날짜 고르기」, ADR-058 §3, DESIGN.md §6) ──
// 큰 화면에서는 상단 바의 달 제목이 여는 팝오버이고, 작은 화면에서는 오른쪽 단추가 상단 바 아래로 내리는 월간 달력이다. 같은 요소를 CSS가 바꾼다.
// 팝오버는 뒤를 막는다. 작은 화면의 달력은 뒤를 막지 않고, 그 아래의 화면(#app)을 달력 맨 아래 구분선의 위 끝까지 밀어 낸다(drop-panel.js). 밀려난 화면은 그대로 스크롤하고 누를 수
// 있다(사용자 결정 2026-11-28). 전례독서 화면도 같은 패널을 연다(lectionary.js `openDatePicker`가 이 모듈의 `openCalendarPicker`를 부른다,
// 2026-11-18). 패널은 한 번에 한 단계만 보인다. 날과 월간의 달은 링크라 고르면 라우터가 그 화면을 그리고(route()가 열린 패널을 닫는다), 해와 목록,
// 전례독서의 달은 단추라 패널 안에서 한 단계 아래로 내려간다. 다만 작은 화면의 캘린더 목록에서 날을 고르면 패널을 닫지 않고 그 아래 목록을 그날로
// 옮긴다(`showDateInList`). 패널은 상단 바(#sticky-group) 바로 뒤에 한 번 만들어 두고 다시 쓴다. 작은 화면의 달력은 Tab을 가두지 않아 문서의 차례대로
// 가므로 상단 바, 달력, 화면의 차례여야 한다. 제목 칸(#page-title)에는 두지 않는다. 그 칸에 `container-type`이 있으면
// 고정 위치(position: fixed)가 화면이 아니라 그 칸을 기준으로 잡힌다(2026-11-28까지 그랬다).

/** 패널 머리의 ‹ ›. 작은 화면의 상단 바와 같다(ADR-062 §3). */
const PICKER_ICON = { prev: HEADER_ICON_PATHS.stepPrev, next: HEADER_ICON_PATHS.stepNext };

/**
 * 패널의 상태. `view`는 패널을 연 화면(월간, 목록, 전례독서), `mode`는 지금 단계다. `y`와 `m`은 날 패널과 달 패널이 보이는 해와 달이고, `yearStart`는 해 패널의 첫 해다.
 * `current`는 지금 보는 날(목록의 맨 위 줄, 전례독서의 그날)이라 월간은 null이고, `currentMonth`는 지금 보는 달이다. `pointer`는 마지막 입력이 손가락이나 마우스였는지다. 열 때 정하고, 패널이 열린 동안
 * 누르거나 키를 칠 때마다 바꾼다(`ensurePicker`). 그래서 탭으로 열고 Esc로 닫으면 제목 단추에 포커스 테두리를 그린다.
 * @typedef {{
 *   view: PickerView, mode: "day" | "month" | "year", y: number, m: number, yearStart: number,
 *   current: string | null, currentMonth: { y: number, m: number }, today: string, trigger: HTMLElement, pointer: boolean,
 * }} PickerState
 */
/** 패널을 연 화면. 월간은 해와 달까지, 목록과 전례독서는 날까지 고른다(ADR-038 §2 「날짜 고르기」). @typedef {"month" | "list" | "lectionary"} PickerView */
/** @type {PickerState | null} */
let pickerState = null;
/**
 * 한 번 만들어 두는 패널의 요소와 오버레이 제어기(ADR-032).
 * @type {{
 *   panel: HTMLElement, head: HTMLElement, steps: HTMLElement, title: HTMLElement, year: HTMLButtonElement, month: HTMLButtonElement,
 *   prev: HTMLButtonElement, next: HTMLButtonElement, body: HTMLElement, track: HTMLElement,
 *   overlay: { open: (returnFocusEl?: HTMLElement | null) => void, close: () => void, readonly isOpen: boolean },
 * } | null}
 */
let picker = null;
/**
 * 포커스가 있던 패널의 머리 단추(제목, ‹ ›). 작은 화면에서 머리는 상단 바 안에 있어, 상단 바를 다시 그리면(받은 설정, 목록의 범위 끝) 문서에서 빠지며
 * 포커스를 잃는다. 새 줄에 다시 넣을 때 돌려준다(`mountPickerHead`). @type {HTMLElement | null}
 */
let pickerHeadFocus = null;
/** 작은 화면과 큰 화면의 경계를 넘어 패널을 닫는 중이다. 달력과 팝오버는 자리가 다르므로 움직임 없이 닫는다. */
let layoutSwitching = false;

/**
 * 제목 단추가 여는 패널의 달과 단추의 이름. 목록은 스크롤하면 맨 위 줄의 달로 바뀐다(`updateMonthBar`).
 * @param {HTMLElement} trigger @param {CalendarMonth | ListMonth} model @param {"month" | "list"} view
 */
function setPickerTrigger(trigger, model, view) {
  trigger.dataset.ym = `${String(model.year).padStart(4, "0")}-${String(model.month).padStart(2, "0")}`;
  trigger.setAttribute("aria-label", `${model.title}, ${view === "month" ? "해와 달 고르기" : "날짜 고르기"}`);
}

/** 그날의 색. 월간 칸의 점과 같은 함수로 정한다(`calendarColorsOf`). 교회력 자료는 캘린더 화면이 이미 받아 두었다. @param {string} date @returns {CalendarColor[]} */
function pickerColorsOf(date) {
  if (!isComputableDate(date)) return [];
  try {
    return calendarColorsOf(resolveDate(date));
  } catch (err) {
    console.warn("날짜 고르기: 그날의 색을 계산하지 못했습니다", err);
    return [];
  }
}

/** 패널이 포커스를 둘 칸 — 지금 보는 것, 없으면 첫 칸. */
function pickerFocusTarget() {
  // 패널이 미끄러지는 동안 띠에는 앞뒤 쪽도 있다. 지금 쪽에서 찾는다
  const root = pickerShown?.el ?? picker?.body;
  if (!root) return null;
  return /** @type {HTMLElement | null} */ (root.querySelector('[aria-current="true"]') || root.querySelector("a[href], button"));
}

/**
 * 포커스를 옮긴다. 스크롤하지 않는다. 목록 화면은 스크롤 고정 때문에 상단 바 높이만큼 위쪽 여백(scroll-padding-top)을 두는데, 스크립트가 상단 바
 * 안의 제목 단추로 포커스를 옮기면 브라우저가 그 단추를 여백에 가려진 것으로 보고 페이지를 스크롤한다(known-issues §56). 마지막 입력이 손가락이나
 * 마우스였으면 포커스 테두리를 그리지 않는다. WebKit(iOS)은 탭한 뒤 스크립트가 옮긴 포커스에 테두리를 그린다(helpers.js `restoreFocusSpot`과 같다).
 * 패널의 칸은 화면이 낮으면 패널 안에서 스크롤하므로, 칸 안의 대상이 가려져 있으면 패널의 칸만 스크롤해 보인다.
 * @param {HTMLElement | null | undefined} target
 */
function focusInPicker(target) {
  if (!target) return;
  target.focus(pickerState?.pointer ? { preventScroll: true, focusVisible: false } : { preventScroll: true });
  const body = picker?.body;
  if (!body || !body.contains(target)) return;
  const b = body.getBoundingClientRect();
  const r = target.getBoundingClientRect();
  if (r.bottom > b.bottom) body.scrollTop += r.bottom - b.bottom;
  else if (r.top < b.top) body.scrollTop -= b.top - r.top;
}

/** 패널의 머리 글을 알린다 — 단계를 바꾸거나 ‹ ›로 옮겼을 때. */
function announcePicker() {
  if (!picker) return;
  announce(picker.title.dataset.text || "");
}

/**
 * 날 패널의 날 하나. 목록에서 열었으면 그날의 줄을 맨 위에 두는 목록으로, 전례독서에서 열었으면 그날의 전례독서로 가는 링크다. 이름은 월간 칸처럼
 * 오늘, 날짜와 요일, 색이다.
 * @param {PickerDay} c @param {number} m @param {string} today  "YYYY-MM-DD" @param {PickerView} view
 * @param {PickerTab | null} tab  전례독서에서 연 달력이 가는 탭과 형식(`pickerTabOf`). 목록에서 열었으면 null
 */
function buildPickerDay(c, m, today, view, tab) {
  const cls = ["cal-picker-day"];
  if (c.isCurrent) cls.push("is-selected");
  if (c.isToday) cls.push("is-today");
  // 첫 주와 마지막 주를 채운 앞뒤 달의 날은 흐리게 그린다. 이름은 그날의 달로 읽는다(작은 화면, ADR-058 §3)
  if (c.outside) cls.push("is-outside");
  const month = c.outside ? Number(c.date.slice(5, 7)) : m;
  const label = [c.isToday ? "오늘" : null, `${month}월 ${c.day}일 ${CAL_WEEKDAY_FULL[c.weekday]}`, c.colors.length ? colorNames(c.colors) : null]
    .filter(Boolean).join(", ");
  const a = el("a", {
    // 감사성찬례 탭은 그날의 설정 형식이다. 주일과 성탄대축일은 설정과 상관없이 예식문이다(ADR-093 §6)
    className: cls.join(" "),
    href: view === "lectionary" && tab
      ? lectionaryPathOf(c.date, today, tab.office, tab.office === null ? window.appStorage.loadEucharistBodyOn(c.date) : tab.form)
      : listPathOf(c.date, today),
    "aria-label": label,
    "data-date": c.date, "data-focus-key": DATE_PICKER_FOCUS_KEY,
  });
  if (c.isCurrent) a.setAttribute("aria-current", "true");
  a.appendChild(el("span", { className: "cal-picker-num" }, String(c.day)));
  // 전례색은 목록의 날짜 칸처럼 끝이 둥근 짧은 막대다(사용자 결정 2026-11-28)
  const bars = el("span", { className: "cal-picker-bars", "aria-hidden": "true" });
  for (const color of c.colors) bars.appendChild(el("span", { className: `cal-picker-bar lit-swatch lit-swatch--${color.code}` }));
  a.appendChild(bars);
  return a;
}

/**
 * 전례독서에서 연 달력의 날이 가는 탭과 형식. 달력 한 장에 한 번 읽는다(`buildPickerDays`). 성무일과 탭에서 연 달력은 그날의 같은 탭으로, 설정의
 * 형식으로 간다(ADR-060 §1, ADR-059 §1, ADR-068 §1, ADR-071 §1, lectionary.js `settingForm`). 감사성찬례 탭에서 연 달력은 그날의 설정 형식으로 간다(날마다 묻는다,
 * `buildPickerDay`, ADR-093 §6). 그날 스위치로 바꾼 형식은 넘기지 않는다(ADR-086 §2). 목록에서 연 달력은 null이다.
 * @typedef {{ office: "morning" | "midday" | "evening" | "compline" | null, form: import("../types.js").OfficeForm }} PickerTab
 * @param {PickerView} view @returns {PickerTab | null}
 */
function pickerTabOf(view) {
  if (view !== "lectionary") return null;
  const here = window.parsePath?.();
  const office = here && here.view === "lectionary" ? here.office ?? null : null;
  // 아침기도와 저녁기도 탭도 설정의 형식이다. 그날의 스위치로 바꾼 형식은 그날 그 탭에만 쓴다(ADR-086 §2, 사용자 결정 2026-12-27)
  const form = office === null ? window.appStorage.loadOfficeBody() : settingForm();
  return { office, form };
}

/** 날 패널: 요일 머리가 있는 표. 다른 달의 날은 빈 칸이거나(큰 화면) 흐린 날이다(작은 화면). @param {PickerDays} days @param {string} today  "YYYY-MM-DD" @param {PickerView} view */
function buildPickerDays(days, today, view) {
  const tab = pickerTabOf(view);
  const table = el("table", { className: "cal-picker-days" });
  table.appendChild(el("caption", { className: "sr-only" }, days.title));
  const head = el("tr");
  for (const full of CAL_WEEKDAY_FULL) head.appendChild(el("th", { scope: "col", abbr: full }, full.slice(0, 1)));
  table.appendChild(el("thead", null, head));
  const rows = el("tbody");
  for (let i = 0; i < days.cells.length; i += 7) {
    const tr = el("tr");
    for (const c of days.cells.slice(i, i + 7)) tr.appendChild(el("td", null, c ? buildPickerDay(c, days.m, today, view, tab) : null));
    rows.appendChild(tr);
  }
  table.appendChild(rows);
  return table;
}

/**
 * 달 패널과 해 패널의 칸 열둘. 월간의 달은 그 달로 가는 링크(`link`)이고, 이번 달은 날짜 없이 `/calendar`다(`monthPathOf`). 목록의 달(`month`)과
 * 해(`year`)는 패널 안에서 한 단계 아래로 가는 단추다.
 * @param {PickerMonths | PickerYears} page @param {"link" | "month" | "year"} kind @param {string} today  "YYYY-MM-DD"
 */
function buildPickerCells(page, kind, today) {
  const grid = el("div", { className: "cal-picker-grid", role: "group", "aria-label": page.title });
  for (const c of page.cells) {
    const cls = ["cal-picker-cell"];
    if (c.isCurrent) cls.push("is-selected");
    if (c.isToday) cls.push("is-today");
    const label = kind === "year" ? `${c.y}년${c.isToday ? ", 올해" : ""}` : `${c.y}년 ${c.m}월${c.isToday ? ", 이번 달" : ""}`;
    /** @type {HTMLElement} */
    let node;
    if (kind === "link") {
      node = el("a", { className: cls.join(" "), href: monthPathOf(c.y, c.m, today), "aria-label": label, "data-focus-key": DATE_PICKER_FOCUS_KEY }, c.label);
    } else {
      node = el("button", { type: "button", className: cls.join(" "), "aria-label": label }, c.label);
      node.dataset[kind] = String(kind === "year" ? c.y : c.m);
    }
    if (c.isCurrent) node.setAttribute("aria-current", "true");
    grid.appendChild(node);
  }
  return grid;
}

/** 패널 한 쪽의 자리. 날 패널은 `y`와 `m`, 달 패널은 `y`, 해 패널은 `yearStart`를 본다. @typedef {{ y: number, m: number, yearStart: number }} PickerSpot */
/**
 * 만들어 둔 패널 한 쪽. 자리, 그 쪽에 표시한 지금 보는 날이나 달(`pickerMarkOf`), 칸의 모델, ‹ ›의 이름, 요소(`.cal-picker-page`)다. 문서 밖에서 만들 수
 * 있어 앞뒤 쪽을 미리 만들어 둔다(`preparePickerBeside`).
 * @typedef {{ spot: PickerSpot, mark: string, page: PickerDays | PickerMonths | PickerYears, labels: [string, string], el: HTMLElement }} PickerPage
 */

/** 지금 보이는 패널 한 쪽. ‹ ›로 넘기면 패널이 미끄러지기 전에 다음 쪽으로 바뀐다(`turnPickerPage`). @type {PickerPage | null} */
let pickerShown = null;
/**
 * 지금 쪽의 앞뒤 쪽. `undefined`는 아직 만들지 않았고, `null`은 계산 범위 밖이라 없다. 쓸어넘기거나 ‹ ›를 누를 때 만들어 둔 패널을 옮기기만 하게 한다.
 * 한 달을 만드는 데 PC에서 약 17ms, CPU를 4배 느리게 하면 약 80ms가 걸려(2026-12-02 측정, 대부분 날마다 전례색을 계산하는 몫) 움직임의 한 프레임 안에
 * 끝나지 않는다.
 * @type {{ prev: PickerPage | null | undefined, next: PickerPage | null | undefined }}
 */
let pickerBeside = { prev: undefined, next: undefined };

/** @param {PickerState} s @returns {PickerSpot} */
function pickerSpotOf(s) {
  return { y: s.y, m: s.m, yearStart: s.yearStart };
}

/**
 * 그 쪽에 표시하는 지금 보는 날(날 패널)이나 달(달 패널, 해 패널). 그 쪽 밖이면 빈 글이다. 앞뒤 쪽은 미리 만들어 두므로, 그 뒤 목록을 스크롤해 이것이
 * 바뀌면(`selectPickerDay`) 다시 만든다(`pickerBesidePage`). 넘기기 전에는 넘길 때마다 새로 만들어 늘 지금 상태였다.
 * @param {PickerState} s @param {PickerSpot} spot @returns {string}
 */
function pickerMarkOf(s, spot) {
  if (s.mode === "day") {
    const d = s.current ? parseDate(s.current) : null;
    return d && d.y === spot.y && d.m === spot.m ? `${d.y}-${d.m}-${d.d}` : "";
  }
  const { y, m } = s.currentMonth;
  if (s.mode === "month") return y === spot.y ? `${y}-${m}` : "";
  return y >= spot.yearStart && y < spot.yearStart + PICKER_YEAR_PAGE ? String(y) : "";
}

/** 패널 한 쪽을 만든다. 문서에 넣지 않는다. @param {PickerState} s @param {PickerSpot} spot @returns {PickerPage} */
function buildPickerPage(s, spot) {
  const mark = pickerMarkOf(s, spot);
  if (s.mode === "day") {
    const page = pickerDays(spot.y, spot.m, s.today, s.current, pickerColorsOf, isSmallLayout());
    return { spot, mark, page, labels: ["이전 달", "다음 달"], el: el("div", { className: "cal-picker-page" }, buildPickerDays(page, s.today, s.view)) };
  }
  if (s.mode === "month") {
    const page = pickerMonths(spot.y, s.today, s.currentMonth);
    return { spot, mark, page, labels: ["이전 해", "다음 해"], el: el("div", { className: "cal-picker-page" }, buildPickerCells(page, s.view === "month" ? "link" : "month", s.today)) };
  }
  const page = pickerYears(spot.yearStart, s.today, s.currentMonth.y);
  return { spot, mark, page, labels: ["이전 열두 해", "다음 열두 해"], el: el("div", { className: "cal-picker-page" }, buildPickerCells(page, "year", s.today)) };
}

/**
 * 머리의 해나 달 단추 하나를 고친다. 글이 그대로면 요소를 건드리지 않아 포커스와 누르던 상태가 남는다. 해 단추는 표기가 둘이다(「2027년」, 「27년」).
 * 짧은 표기는 작은 화면의 상단 바가 좁을 때만 보인다(CSS `.cal-picker-ym.is-short`).
 * @param {HTMLButtonElement} chip @param {string[]} texts  표기. 첫째가 기본 @param {string} label @param {boolean} pressed
 */
function setPickerChip(chip, texts, label, pressed) {
  if (chip.dataset.texts !== texts.join("|")) {
    chip.dataset.texts = texts.join("|");
    clearNode(chip);
    // 표기가 하나뿐인 단추(달)는 줄이지 않는다
    texts.forEach((text, i) => chip.appendChild(el("span", {
      className: texts.length < 2 ? "cal-picker-chip-text" : i ? "cal-picker-chip-short" : "cal-picker-chip-full", "aria-hidden": "true",
    }, text)));
  }
  chip.setAttribute("aria-label", label);
  chip.setAttribute("aria-pressed", String(pressed));
}

/**
 * 머리(해와 달의 두 단추, ‹ ›의 이름과 누를 수 있는지)를 그 쪽에 맞춘다. 머리의 단추 요소는 그대로 두어, 그 단추를 누른 포커스가 사라지지 않는다.
 * @param {PickerState} s @param {PickerPage} shown
 */
function applyPickerHead(s, shown) {
  const p = picker;
  if (!p) return;
  const { page, labels, spot } = shown;
  // 머리는 해와 달의 두 단추다(ADR-093 §5). 날 패널과 달 패널은 보이는 쪽의 해와 달이고, 해 패널은 열두 해를 넘겨도 고르던 해와 달이다
  const y = s.mode === "year" ? s.y : spot.y;
  const m = s.mode === "day" ? spot.m : s.m;
  const year = String(y);
  setPickerChip(p.year, [`${year}년`, `${year.slice(-2)}년`], `${year}년, 해 고르기`, s.mode === "year");
  setPickerChip(p.month, [`${m}월`], `${m}월, 달 고르기`, s.mode === "month");
  // 바꾼 단계나 쪽을 알리는 글(`announcePicker`). 해 패널은 열두 해의 범위다
  p.title.dataset.text = page.title;
  // 작은 화면에서는 머리가 상단 바에 있다(`mountPickerHead`). 폭이 모자라면 해를 두 자리로 줄인다(views.js `fitDateCell`, ADR-062 §4)
  if (p.title.closest("#page-title")) applyTitleCompactness();
  p.prev.disabled = page.prev === null;
  p.next.disabled = page.next === null;
  p.prev.setAttribute("aria-label", labels[0]);
  p.next.setAttribute("aria-label", labels[1]);
}

/** 패널을 지금 단계로 다시 그린다. 미끄러지던 패널은 끝으로 보내고, 만들어 둔 앞뒤 쪽은 버리고 다시 만든다. */
function renderPicker() {
  const s = pickerState;
  const p = picker;
  if (!s || !p) return;
  settlePickerSlide();
  const shown = buildPickerPage(s, pickerSpotOf(s));
  clearNode(p.track);
  p.track.appendChild(shown.el);
  p.body.scrollTop = 0;
  pickerShown = shown;
  applyPickerHead(s, shown);
  pickerBeside = { prev: undefined, next: undefined };
  preparePickerBeside();
}

/**
 * ‹ ›: 날 패널은 한 달, 달 패널은 한 해, 해 패널은 열두 해씩 옮긴다. 패널은 쓸어넘길 때처럼 옆으로 미끄러져 넘어간다(사용자 결정 2026-12-02, ADR-058 §3).
 * @param {-1 | 1} dir
 */
function stepPicker(dir) {
  settlePickerSlide();
  turnPickerPage(dir, 0, true);
}

/** 앞뒤 쪽을 미리 만들기 전에 기다리는 시간(ms). 패널이 펼쳐지는 움직임(약 0.3초)과 겹치지 않게 한다. */
const PICKER_BESIDE_DELAY_MS = 350;
/** 미리 만들기의 차례. 패널을 다시 그리거나 넘기면 늘어, 낡은 예약은 아무것도 하지 않는다. */
let pickerBesideRound = 0;

/**
 * 미리 만든 앞뒤 쪽을 다시 만들어야 한다. 아직 만들지 않았거나, 만든 뒤 지금 보는 날이나 달이 바뀌었다(`pickerMarkOf`).
 * @param {PickerState} s @param {PickerPage | null | undefined} page
 */
function pickerBesideDue(s, page) {
  return page === undefined || (page !== null && page.mark !== pickerMarkOf(s, page.spot));
}

/** 그 쪽의 앞뒤 쪽. 만들어 두지 않았거나 낡았으면 지금 만든다. @param {-1 | 1} dir @returns {PickerPage | null} */
function pickerBesidePage(dir) {
  const s = pickerState;
  if (!s) return null;
  const key = dir < 0 ? "prev" : "next";
  const made = pickerBeside[key];
  if (made !== undefined && !pickerBesideDue(s, made)) return made;
  // 낡은 쪽은 옆에서 뺀다. 앞뒤 쪽은 누를 수 없어(inert) 포커스가 없다
  made?.el.remove();
  const spot = pickerSpotStep(s, dir);
  const page = spot ? buildPickerPage(s, spot) : null;
  pickerBeside[key] = page;
  return page;
}

/**
 * 앞뒤 쪽을 여유 있을 때 한 쪽씩 만들어 지금 쪽의 옆에 넣어 둔다. 다음 쪽을 먼저 만든다. 패널의 자르기 밖이라 보이지 않는다. 문서에 넣어 두어야 배치
 * 계산까지 미리 끝나, 끌기를 시작할 때 띠를 옮기기만 한다. 패널이 닫혔거나 미끄러지는 중이면 그만둔다(넘긴 뒤 다시 예약한다). iOS Safari에는
 * `requestIdleCallback`이 없어 짧은 지연으로 대신한다.
 */
function preparePickerBeside() {
  const round = ++pickerBesideRound;
  /** @param {() => void} fn */
  const later = (fn) => (typeof requestIdleCallback === "function" ? requestIdleCallback(fn, { timeout: 500 }) : setTimeout(fn, 50));
  const one = () => {
    const s = pickerState;
    if (round !== pickerBesideRound || !picker?.overlay.isOpen || !s || pickerSlide) return;
    const dir = pickerBesideDue(s, pickerBeside.next) ? 1 : pickerBesideDue(s, pickerBeside.prev) ? -1 : 0;
    if (!dir) return;
    const page = pickerBesidePage(dir);
    if (page) putPickerBeside(page, dir);
    later(one);
  };
  setTimeout(() => later(one), PICKER_BESIDE_DELAY_MS);
}

/** 패널이 미끄러지는 시간(ms). 패널의 너비를 다 갈 때 이만큼이고, 남은 거리에 비례한다(가장 짧게 120ms). */
const PICKER_SLIDE_MS = 280;
/** 손가락이 이만큼(px) 움직이기 전에는 끄는지 누르는지 정하지 않는다. 북마크 줄의 쓸어넘기기와 같다(bookmark-gestures.js `SWIPE_SLOP_PX`). */
const PICKER_SLOP_PX = 8;
/** 계산 범위의 끝 쪽으로 끌면 패널은 손가락이 움직인 거리의 이만큼만 따라온다. */
const PICKER_EDGE_PULL = 0.3;
const pickerReduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

/**
 * 지금 미끄러지는 패널. 손가락으로 끄는 중이면 `anim`이 null이다. `done`은 움직임이 끝나면 패널을 바꿔 끼우거나 제자리에 둔다.
 * @type {{ anim: Animation | null, done: () => void } | null}
 */
let pickerSlide = null;

/**
 * 패널 한 쪽을 지금 쪽의 옆(dir쪽)에 둔다. 자리는 CSS가 정한다(`.is-beside-prev`, `.is-beside-next`, 패널의 너비만큼 옆). 지금 쪽 뒤에 넣어, 지금 쪽이 늘
 * 띠의 첫 쪽이다. 누를 수 없고 스크린 리더도 읽지 않는다.
 * @param {PickerPage} page @param {-1 | 1} dir
 */
function putPickerBeside(page, dir) {
  const p = picker;
  if (!p) return;
  page.el.classList.add("is-beside");
  page.el.classList.toggle("is-beside-prev", dir < 0);
  page.el.classList.toggle("is-beside-next", dir > 0);
  page.el.inert = true;
  page.el.setAttribute("aria-hidden", "true");
  if (page.el.parentElement !== p.track) p.track.appendChild(page.el);
}

/** 패널 한 쪽을 누를 수 있게 하고 스크린 리더가 읽게 한다. 자리(옆)는 미끄러진 뒤에 옮긴다(`landPickerPage`). @param {PickerPage} page */
function markPickerShown(page) {
  page.el.inert = false;
  page.el.removeAttribute("aria-hidden");
}

/** 패널의 너비(px). 미끄러지는 패널은 패널의 가장자리까지 보이고(CSS `.cal-picker-body`의 좌우 여백), 앞뒤 쪽은 이만큼 떨어져 있다. */
function pickerSpan() {
  return Math.max(picker?.body.clientWidth ?? 0, 1);
}

/**
 * 패널을 dir쪽의 다음 쪽으로 넘긴다. 상태는 바로 바꾸고, 패널은 `from`(지금 옮겨 놓은 거리, px)에서 미끄러진 뒤 바꿔 끼운다(`landPickerPage`). 머리,
 * 포커스, 알림은 미끄러지기 시작한 다음 프레임에서 바꾼다(`settleHead`). 머리의 글자를 바꾸면 글자 폭을 재느라 화면 배치를 다시 계산해, CPU를 4배
 * 느리게 하면 약 120ms가 걸린다(2026-12-02 측정). 먼저 하면 그동안 패널이 손을 뗀 자리에 멈춰 있다. 미끄러지기는 브라우저가 화면 합성 단계에서 따로
 * 움직이므로 그 사이에 머리를 바꿔도 끊기지 않는다. 움직임을 줄이는 설정이면 바로 바꿔 끼운다. 넘길 쪽이 없으면(계산 범위 끝) false다.
 * @param {-1 | 1} dir @param {number} from
 * @param {boolean} pressed  ‹ ›를 눌렀다. 범위 끝이라 그 단추를 더 누를 수 없게 되면 포커스가 사라지지 않게 맞은편 단추로 옮긴다
 * @returns {boolean}
 */
function turnPickerPage(dir, from, pressed) {
  const s = pickerState;
  const p = picker;
  const old = pickerShown;
  if (!s || !p || !old) return false;
  const next = pickerBesidePage(dir);
  if (!next) return false;
  putPickerBeside(next, dir);
  const focusOnOld = old.el.contains(document.activeElement);
  s.y = next.spot.y;
  s.m = next.spot.m;
  s.yearStart = next.spot.yearStart;
  pickerShown = next;
  ++pickerBesideRound;
  let headDone = false;
  const settleHead = () => {
    if (headDone || pickerShown !== next) return;
    headDone = true;
    applyPickerHead(s, next);
    // 넘긴 패널의 칸에 포커스가 있었으면 새 쪽의 지금 칸이나 첫 칸에 둔다(단계를 바꿀 때와 같다). 옛 쪽은 미끄러져 나가는 동안 누를 수 없다
    markPickerShown(next);
    if (focusOnOld) focusInPicker(pickerFocusTarget());
    old.el.inert = true;
    old.el.setAttribute("aria-hidden", "true");
    if (pressed && (dir < 0 ? p.prev : p.next).disabled) focusInPicker(dir < 0 ? p.next : p.prev);
    announcePicker();
  };
  const land = () => {
    settleHead();
    landPickerPage(dir, old, next);
  };
  if (pickerReduceMotion.matches) {
    land();
    return true;
  }
  slidePickerTrack(from, -dir * pickerSpan(), land);
  requestAnimationFrame(() => requestAnimationFrame(settleHead));
  return true;
}

/**
 * 미끄러진 패널을 바꿔 끼운다. 새 쪽이 제자리에 들어오고 옛 쪽은 빠져 반대편의 앞뒤 쪽으로 남는다. 패널의 높이(주 수)는 이때 바뀌고, 밀려난 화면은
 * 달력의 높이를 따라 움직인다(drop-panel.js `track`).
 * @param {-1 | 1} dir @param {PickerPage} old @param {PickerPage} next
 */
function landPickerPage(dir, old, next) {
  const p = picker;
  if (!p) return;
  // 두 쪽 떨어진 패널은 빼고, 옛 쪽은 띠의 끝으로 옮겨 반대편 옆에 둔다. 새 쪽이 띠의 첫 쪽이 된다. 포커스는 새 쪽에 있으므로 옮기는 옛 쪽에는 없다
  for (const child of [...p.track.children]) if (child !== next.el && child !== old.el) child.remove();
  next.el.classList.remove("is-beside", "is-beside-prev", "is-beside-next");
  p.track.appendChild(old.el);
  putPickerBeside(old, dir > 0 ? -1 : 1);
  p.track.style.transform = "";
  p.track.classList.remove("is-sliding");
  p.body.scrollTop = 0;
  // 미끄러지는 동안 Tab으로 새 쪽의 칸에 포커스가 가면 브라우저가 칸 상자를 가로로 스크롤한다(overflow-x: hidden도 스크롤은 된다). 사용자는 되돌릴 수 없다
  p.body.scrollLeft = 0;
  pickerBeside = dir > 0 ? { prev: old, next: undefined } : { prev: undefined, next: old };
  preparePickerBeside();
}

/** 끌던 패널을 제자리에 둔다. 앞뒤 쪽은 옆에 그대로 둔다. */
function restPickerTrack() {
  const p = picker;
  if (!p) return;
  p.track.style.transform = "";
  p.track.classList.remove("is-sliding");
  p.body.scrollLeft = 0;
}

/**
 * 패널의 띠를 `from`에서 `to`(px)로 미끄러뜨리고 끝나면 `done`을 부른다. 옮기기(transform)만 움직여 브라우저가 그려 둔 그림을 옮기므로 기기의 성능을
 * 거의 타지 않는다.
 * @param {number} from @param {number} to @param {() => void} done
 */
function slidePickerTrack(from, to, done) {
  const p = picker;
  if (!p) return;
  const duration = Math.max(120, PICKER_SLIDE_MS * Math.min(1, Math.abs(to - from) / pickerSpan()));
  p.track.classList.add("is-sliding");
  p.track.style.transform = `translateX(${to}px)`;
  const anim = p.track.animate([{ transform: `translateX(${from}px)` }, { transform: `translateX(${to}px)` }],
    { duration, easing: "cubic-bezier(0.25, 0.46, 0.45, 0.94)" });
  const slide = { anim, done };
  pickerSlide = slide;
  anim.onfinish = () => {
    if (pickerSlide !== slide) return;
    pickerSlide = null;
    done();
  };
}

/**
 * 미끄러지는 패널을 바로 끝으로 보낸다. 패널을 다시 그리거나, 다시 넘기거나, 닫기 전에 부른다. 손가락으로 끄는 중이면 패널을 제자리에 두고 그 끌기를
 * 그만둔다.
 */
function settlePickerSlide() {
  const slide = pickerSlide;
  if (!slide) return;
  pickerSlide = null;
  slide.anim?.cancel();
  slide.done();
}

/**
 * 달력을 손가락으로 좌우로 끌면 패널이 따라 움직이고 옆 달이 따라 들어온다. 손을 떼면 `swipeStepOf`가 넘길지 정하고, 넘기면 마저 미끄러지고 아니면
 * 제자리로 돌아온다(사용자 결정 2026-12-02, ADR-058 §3). 손가락만 본다. 마우스로 끄는 것은 글자 선택이다. 움직임을 줄이는 설정이면 패널은 따라오지 않고
 * 손을 뗄 때 바로 바뀐다.
 *
 * The surface carries `touch-action: pan-y pinch-zoom` (CSS), so a vertical drag still scrolls — the browser takes it
 * and sends `pointercancel` — while a sideways one stays with us. The first move past `PICKER_SLOP_PX` decides: sideways
 * by `SWIPE_STEP_BIAS` drags the page, anything else is left alone. Touch pointers are implicitly captured to the pressed
 * element, so the moves and the release reach the surface even when the finger leaves it. A second finger (a pinch)
 * drops the gesture, and so does a pinch-zoomed page (`isPageZoomed`): there the drag pans the zoomed page instead (WCAG
 * 1.4.4). Browsers synthesize no click once the finger moved past the tap slop, so the day the drag started on is not
 * pressed (the e2e drags start on one).
 * @param {HTMLElement} surface
 */
function dragPickerPages(surface) {
  /** @type {{ id: number, x: number, y: number, offset: number, how: "wait" | "drag" | "plain" | "off", slide: typeof pickerSlide } | null} */
  let g = null;
  surface.addEventListener("pointerdown", (e) => {
    // 끄는 중에 두 번째 손가락이 닿으면 끌기를 그만둔다. 패널을 옮겨 둔 채 두지 않고 제자리로 돌려보낸다. 그 뒤의 pointercancel은 이 끌기를 보지 못한다
    if (g?.how === "drag" && pickerSlide === g.slide) {
      pickerSlide = null;
      slidePickerTrack(g.offset, 0, restPickerTrack);
    }
    g = e.pointerType === "touch" && e.isPrimary && !isPageZoomed() && picker?.overlay.isOpen
      ? { id: e.pointerId, x: e.clientX, y: e.clientY, offset: 0, how: "wait", slide: null }
      : null;
  });
  surface.addEventListener("pointermove", (e) => {
    const p = picker;
    if (!g || !p || e.pointerId !== g.id || g.how === "off" || g.how === "plain") return;
    const dx = e.clientX - g.x;
    const dy = e.clientY - g.y;
    if (g.how === "wait") {
      if (Math.hypot(dx, dy) < PICKER_SLOP_PX) return;
      if (Math.abs(dx) <= Math.abs(dy) * SWIPE_STEP_BIAS) {
        g.how = "off";
        return;
      }
      if (pickerReduceMotion.matches) {
        g.how = "plain";
        return;
      }
      // 끌기를 시작한다. 미끄러지던 패널은 끝으로 보내고, 앞뒤 쪽을 옆에 둔다. 만들어 두지 않았으면 지금 만든다
      settlePickerSlide();
      for (const dir of /** @type {const} */ ([-1, 1])) {
        const page = pickerBesidePage(dir);
        if (page) putPickerBeside(page, dir);
      }
      p.track.classList.add("is-sliding");
      g.slide = { anim: null, done: restPickerTrack };
      pickerSlide = g.slide;
      g.how = "drag";
    }
    // 다른 일(패널을 다시 그리기, 닫기)이 끌기를 그만두게 했다
    if (pickerSlide !== g.slide) {
      g.how = "off";
      return;
    }
    const span = pickerSpan();
    const toward = dx < 0 ? pickerBeside.next : pickerBeside.prev;
    const offset = Math.max(-span, Math.min(span, toward ? dx : dx * PICKER_EDGE_PULL));
    g.offset = offset;
    p.track.style.transform = `translateX(${offset}px)`;
  });
  surface.addEventListener("pointerup", (e) => {
    if (!g || e.pointerId !== g.id) return;
    const gesture = g;
    g = null;
    const dir = swipeStepOf(e.clientX - gesture.x, e.clientY - gesture.y);
    if (gesture.how === "drag") {
      if (pickerSlide !== gesture.slide) return;
      pickerSlide = null;
      if (!(dir && turnPickerPage(dir, gesture.offset, false))) slidePickerTrack(gesture.offset, 0, restPickerTrack);
    } else if (dir && (gesture.how === "plain" || gesture.how === "wait") && picker?.overlay.isOpen) {
      settlePickerSlide();
      turnPickerPage(dir, 0, false);
    }
  });
  surface.addEventListener("pointercancel", (e) => {
    if (!g || e.pointerId !== g.id) return;
    const gesture = g;
    g = null;
    if (gesture.how !== "drag" || pickerSlide !== gesture.slide) return;
    pickerSlide = null;
    slidePickerTrack(gesture.offset, 0, restPickerTrack);
  });
}

/**
 * The page is pinch-zoomed in (the same test as bars.js `viewportShift`). A sideways drag then pans the zoomed page
 * as it does everywhere else: `onSwipeStep` and `dragPickerPages` step nothing and the surfaces hand the drag back to the browser (CSS
 * `html.page-zoomed`, kept by `markPageZoom`). iOS zooms whatever the viewport meta says.
 */
function isPageZoomed() {
  const vv = window.visualViewport;
  return !!vv && Math.abs(vv.scale - 1) > 0.01;
}
function markPageZoom() {
  document.documentElement.classList.toggle("page-zoomed", isPageZoomed());
}
window.visualViewport?.addEventListener("resize", markPageZoom);
markPageZoom();

/**
 * 큰 화면의 월간 표를 손가락으로 좌우로 쓸어넘기면 ‹ ›를 누른 것과 같다(2026-12-02, ADR-038 §2). 손가락을 뗄 때 `swipeStepOf`로 정해 한 번
 * 옮긴다. 표는 따라 움직이지 않는다. 넘길 때마다 화면 전체를 다시 그리기 때문이다. 내려오는 달력은 `dragPickerPages`다. 손가락만 본다. 마우스로
 * 끄는 것은 글자 선택이다.
 *
 * The surface carries `touch-action: pan-y pinch-zoom` (CSS), so a vertical drag still scrolls — the browser takes it
 * and sends `pointercancel` — while a sideways one stays with us. Touch pointers are implicitly captured to the
 * pressed element, so the release reaches the surface even when the finger ends outside it. A second finger (a pinch)
 * drops the gesture, and so does a pinch-zoomed page (`isPageZoomed`): there the drag pans the zoomed page instead (WCAG
 * 1.4.4). Browsers synthesize no click once the finger moved past the tap slop, far below `SWIPE_STEP_PX`,
 * so the day or cell the swipe started on is not pressed (the e2e swipes start on one).
 * @param {HTMLElement} surface
 * @param {(dir: -1 | 1) => void} step
 */
function onSwipeStep(surface, step) {
  /** @type {{ id: number, x: number, y: number } | null} */
  let start = null;
  surface.addEventListener("pointerdown", (e) => {
    start = e.pointerType === "touch" && e.isPrimary && !isPageZoomed() ? { id: e.pointerId, x: e.clientX, y: e.clientY } : null;
  });
  surface.addEventListener("pointerup", (e) => {
    if (!start || e.pointerId !== start.id) return;
    const dir = swipeStepOf(e.clientX - start.x, e.clientY - start.y);
    start = null;
    if (dir) step(dir);
  });
  surface.addEventListener("pointercancel", (e) => {
    if (start && e.pointerId === start.id) start = null;
  });
}

/**
 * 패널의 자리. 큰 화면의 팝오버는 제목 아래 가운데에 두고 화면 밖으로 나가지 않게 당긴다. 작은 화면의 달력과 밀려난 화면을 덮는 바탕은 상단 바의 아래
 * 끝에서 시작한다(drop-panel.js `place`). 화면이 낮으면 패널을 화면 안에 두고 패널의 칸만 스크롤한다(CSS `.cal-picker-body`).
 */
function placePicker() {
  const s = pickerState;
  const p = picker;
  if (!s || !p) return;
  window.appDropPanel.place(p.panel, s.trigger);
}

// 작은 화면의 달력이 밀어 낸 화면(ADR-058 §3, 사용자 결정 2026-11-28)은 장 고르기 패널과 함께 쓰는 drop-panel.js가 맡는다. 줄의 자리를 화면에서 잴
// 때(getBoundingClientRect)는 밀어 낸 길이가 더해져 있으므로 `pushedBy`를 더해 견준다
const { pushedBy, pushMoving, finishPushMotion } = window.appDropPanel;

/**
 * 작은 화면의 달력에서 고른 날의 줄을 달력 바로 아래(밀려난 목록의 맨 위)에 둔다. 달력은 열어 둔다(ADR-058 §3, 사용자 결정 2026-11-28). 그려 둔 줄이면
 * 스크롤만 하고, 아니면 그날의 줄을 맨 위에 두고 목록을 다시 그린다. 상단 바의 달과 주소는 스크롤로 맨 위 줄이 바뀔 때처럼 맞추고 방문 기록은 늘리지 않는다.
 * 목록이 없거나 낡았으면 아무것도 하지 않고 false다. 그때는 링크대로 라우터가 그 목록을 그린다.
 * @param {string} date
 * @returns {boolean}
 */
function showDateInList(date) {
  let list = activeList;
  if (!list?.root.isConnected || list.isStale()) return false;
  // 화면이 아직 밀려나는 중이면(달력을 연 직후) 끝으로 보낸다. 움직이는 중의 길이로 재면 움직임이 끝난 뒤 고른 줄이 맨 위에서 벗어난다
  finishPushMotion();
  if (list.root.querySelector(`li[data-date="${date}"]`)) scrollToRow(date);
  // 그려 둔 줄이어도 그 뒤의 줄이 모자라면(목록의 아래 끝 가까이) 스크롤이 끝에 막혀 그 줄이 맨 위에 오지 못한다. 그때도 그날의 줄을 맨 위에 두고
  // 다시 그린다. 그러지 않으면 아래에서 맨 위 줄로 적는 날이 고른 날이 아니다
  if (rowUnderBar(list.root)?.dataset.date !== date) list = drawList(date, list.today, list.rowOf, list.isStale);
  // 다시 그린 목록은 그날의 달과 날을 이미 적어 두었으므로, 비우고 다시 잰다
  list.month = "";
  list.top = "";
  followTopMonth(list);
  saveTopRow(list);
  return true;
}

/**
 * 작은 화면의 달력이 열린 동안 목록의 맨 위 줄이 바뀌거나 날을 고르면 달력의 지금 보는 날도 그날로 바꾼다(ADR-058 §3). 날 패널이 다른 달이면 그 달을
 * 보인다. 달 패널과 해 패널을 보는 중이면 패널은 그대로 두고 지금 보는 날만 바꿔 둔다. 같은 달이면 칸의 표시만 옮겨, 누른 칸의 포커스를 잃지 않는다.
 * @param {string} date
 */
function selectPickerDay(date) {
  const s = pickerState;
  const p = picker;
  const d = parseDate(date);
  // 큰 화면의 팝오버는 뒤를 막으므로, 그 뒤에서 목록이 스크롤돼도 보던 패널을 바꾸지 않는다
  if (!s || !p?.overlay.isOpen || s.view !== "list" || s.current === date || !d || !isSmallLayout()) return;
  s.current = date;
  s.currentMonth = { y: d.y, m: d.m };
  // 미리 만든 앞뒤 쪽이 옛 날이나 달을 표시하고 있으면 여유 있을 때 다시 만든다(`pickerBesideDue`). 아직 만들지 않은 쪽은 이미 예약되어 있다
  if ([pickerBeside.prev, pickerBeside.next].some((page) => page && pickerBesideDue(s, page))) preparePickerBeside();
  if (s.mode !== "day") return;
  if (s.y === d.y && s.m === d.m) {
    // 패널이 미끄러지는 동안 띠의 앞뒤 쪽에도 같은 날(첫 주와 마지막 주의 흐린 날)이 있어 지금 쪽에서만 바꾼다
    for (const a of /** @type {NodeListOf<HTMLElement>} */ ((pickerShown?.el ?? p.body).querySelectorAll(".cal-picker-day"))) {
      const on = a.dataset.date === date;
      a.classList.toggle("is-selected", on);
      if (on) a.setAttribute("aria-current", "true");
      else a.removeAttribute("aria-current");
    }
    return;
  }
  const focused = p.body.contains(document.activeElement);
  s.y = d.y;
  s.m = d.m;
  renderPicker();
  if (focused) focusInPicker(pickerFocusTarget());
}

/** 패널의 요소와 오버레이 제어기를 처음 쓸 때 만든다. */
function ensurePicker() {
  if (picker) return picker;
  const panel = el("div", { className: "cal-picker drop-panel", role: "dialog", "aria-label": "날짜 고르기" });
  panel.hidden = true;
  // 머리는 해와 달의 두 단추다(ADR-093 §5). 누른 단추가 채워지고 그 단계의 패널을 보인다. 채워진 단추를 다시 누르면 날 패널로 돌아간다
  const year = /** @type {HTMLButtonElement} */ (el("button", { type: "button", className: "cal-picker-chip", "data-step": "year", "aria-pressed": "false" }));
  const month = /** @type {HTMLButtonElement} */ (el("button", { type: "button", className: "cal-picker-chip", "data-step": "month", "aria-pressed": "false" }));
  const title = el("span", { className: "cal-picker-title cal-picker-ym" }, year, month);
  const prev = /** @type {HTMLButtonElement} */ (el("button", { type: "button", className: "cal-picker-step" }, headerIcon(PICKER_ICON.prev)));
  const next = /** @type {HTMLButtonElement} */ (el("button", { type: "button", className: "cal-picker-step" }, headerIcon(PICKER_ICON.next)));
  const steps = el("span", { className: "cal-picker-steps" }, prev, next);
  const head = el("div", { className: "cal-picker-head" }, title, steps);
  // 패널의 칸은 띠(track) 안에 있다. 넘길 때는 앞뒤 쪽을 띠의 옆에 두고 띠를 미끄러뜨린다(`turnPickerPage`)
  const track = el("div", { className: "cal-picker-track" });
  const body = el("div", { className: "cal-picker-body" }, track);
  // 「닫기」 단추는 두지 않는다. 작은 화면의 달력은 아이콘을 다시 누르거나 Esc로 닫고, 팝오버는 바깥을 누르거나 Esc로 닫는다(사용자 결정 2026-11-28)
  panel.append(head, body);
  window.appDropPanel.mount(panel);

  // 큰 화면 레이아웃이면 팝오버다. 다른 시트가 오른쪽 패널로 바뀌는 조건과 같다(helpers.js, ADR-050 §2, DESIGN.md §6)
  const large = window.matchMedia(LARGE_LAYOUT_QUERY);
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  /** 접히는 중이면 멈추는 함수(drop-panel.js `foldUp`). 움직임 중에 다시 열면 부른다. @type {(() => void) | null} */
  let cancelClosing = null;
  /** 큰 화면에서 사라진 팝오버의 자리를 지우는 타이머 @type {ReturnType<typeof setTimeout> | undefined} */
  let clearPlaceTimer;
  const overlay = window.appOverlay.createOverlay({
    panel,
    // 큰 화면의 팝오버만 뒤를 막는다. 작은 화면의 달력은 밀려난 화면을 그대로 쓰게 두어, 막지 않고 Tab을 가두지 않으며 바깥을 눌러도 닫지 않는다
    // (ADR-058 §3). 아이콘을 다시 누르거나 Esc로 닫는다
    modal: () => large.matches,
    // 팝오버가 열린 동안 상단 바도 막혀(inert) 제목 단추를 다시 누를 수 없다. 그 자리를 누르면 바깥 누르기 처리가 패널을 닫는다
    closeOnOutside: true,
    // 팝오버가 열린 동안 막아 두는 뒤 화면. 책 고르기 시트와 같은 범위다(helpers.js `SHEET_INERT_SELECTORS`)
    inertSelectors: SHEET_INERT_SELECTORS,
    ariaExpanded: ".cal-picker-trigger",
    // 처음 포커스와 닫은 뒤의 포커스는 여기서 옮긴다. 제어기의 기본(`focus()`)은 스크롤하고 탭한 뒤에도 테두리를 그린다(`focusInPicker`)
    onOpen: () => {
      cancelClosing?.();
      cancelClosing = null;
      panel.setAttribute("aria-modal", String(large.matches));
      mountPickerHead();
      placePicker();
      // 큰 화면의 팝오버는 뒤를 막으므로 그 뒤의 주석 툴팁도 닫는다. 남겨 두면 Esc가 팝오버보다 가려진 툴팁을 먼저 닫는다(app.js). 제목 단추를
      // 누르는 것은 툴팁 바깥을 누르는 것이기도 하지만, 그 처리(citations.js)는 단추의 처리보다 나중에 돌므로 여기서 닫아 둔다
      if (!large.matches) window.appDropPanel.push(panel);
      else window.appCitations?.hideNoteTooltip();
      requestAnimationFrame(() => {
        if (overlay.isOpen) focusInPicker(pickerFocusTarget());
      });
    },
    // 포커스가 패널 안에 있었으면 패널을 연 단추로 돌려준다. 작은 화면의 달력은 뒤를 막지 않으므로, 밀려난 화면에 있던 포커스는 그 자리에 둔다
    // 작은 화면에서 상단 바에 넣어 둔 머리(`mountPickerHead`)는 패널의 머리로 돌려놓는다. 그 머리에 있던 포커스도 패널을 연 단추로 간다
    onClose: () => {
      // 미끄러지던 패널은 끝으로 보낸다. 상태와 머리는 이미 넘긴 쪽이다
      settlePickerSlide();
      const active = document.activeElement;
      const onHead = title.contains(active) || active === prev || active === next;
      mountPickerHead();
      const trigger = pickerState?.trigger;
      if ((onHead || !document.activeElement || document.activeElement === document.body || panel.contains(active)) && trigger?.isConnected) {
        focusInPicker(trigger);
      }
    },
    // 작은 화면의 달력은 위로 미끄러져 닫힌다. 팝오버, 움직임을 줄인 설정, 작은 화면과 큰 화면의 경계를 넘을 때는 바로 닫는다
    // 다른 화면으로 가면(라우터가 닫으면) 패널을 바로 숨기지 않고 새 화면 위에서 접혀 올라가게 한다. 새 화면은 밀려나지 않은 제자리에 바로 그린다
    // (사용자 결정 2026-11-28). 패널이 열려 있었든 접히는 중이었든 라우터가 이것을 부른다. 화면이 올라가는 움직임을 끝으로 보내지 않으면 새 화면이
    // 아래에서 올라온다. 패널의 링크를 눌러 떠날 때는 패널의 처리기가 먼저 닫고(아래) 같은 누름에서 라우터가 이것을 부른다
    onNavigateAway: window.appDropPanel.settle,
    closeTransition: (p, finalizeHide) => {
      // 큰 화면의 팝오버는 숨긴 뒤에도 CSS의 전환으로 잠시 그 자리에서 사라진다(ADR-097 §11). 자리는 그 뒤에 지운다. 그사이 다시 열었으면 지우지 않는다
      if (large.matches && !layoutSwitching && !reduceMotion.matches) {
        finalizeHide();
        // A close, a reopen and a close again before the first fade ended: only the last one clears, after its fade
        clearTimeout(clearPlaceTimer);
        clearPlaceTimer = setTimeout(() => { if (p.hidden) window.appDropPanel.clearPlace(p); }, 500);   // > --popover-out-duration (0.4s)
        return;
      }
      if (layoutSwitching || large.matches || reduceMotion.matches) {
        finalizeHide();
        window.appDropPanel.clearPlace(p);
        return;
      }
      // 밀려난 화면도 함께 올라간다. 패널이 숨거나 다른 화면으로 가면 drop-panel.js `settle`이 정리한다
      cancelClosing = window.appDropPanel.foldUp(p, "drop-closing", () => {
        cancelClosing = null;
        finalizeHide();
      });
    },
  });

  // 패널이 숨으면 화면을 제자리에 둔다. 패널을 바꾸거나 달을 옮기거나 목록을 스크롤해 주 수가 다른 달로 넘어가 달력의 높이가 바뀌면, 밀려난 화면은
  // 달력이 펼쳐질 때와 같은 움직임으로 따라간다(drop-panel.js `track`, 사용자 결정 2026-11-28)
  // 패널이 열린 채 상단 바의 크기만 바뀌면(이어 읽기 배너나 구분 탭이 나타날 때, 글꼴이 늦게 들어올 때, 받은 설정으로 날짜 줄을 다시 그릴 때) 자리와
  // 밀어 낸 길이를 다시 잡는다(known-issues §83)
  window.appDropPanel.track(panel, () => overlay.isOpen, placePicker);
  // 작은 화면에서 달력이 열린 채 상단 바를 다시 그리면 머리가 옛 줄과 함께 문서에서 빠진다. 날짜 줄은 그린 뒤 머리를 다시 넣지만
  // (`adoptPickerTrigger`), 받은 설정으로 다시 그린 화면이 실패 화면이면 그 줄이 없다. 상단 바의 내용이 바뀔 때마다 머리의 자리를 다시 정해, 새 줄에 넣거나
  // 패널 안으로 돌려놓는다(코드 리뷰 2026-11-29). 이미 제자리면 아무것도 하지 않는다
  const titleRow = document.getElementById("page-title");
  if (titleRow) {
    new MutationObserver(() => {
      if (overlay.isOpen && !large.matches) mountPickerHead();
    }).observe(titleRow, { childList: true });
  }
  // 마지막 입력을 적어 둔다. 닫은 뒤 제목 단추의 포커스 테두리는 연 입력이 아니라 이것으로 정한다(`focusInPicker`)
  document.addEventListener("pointerdown", () => { if (overlay.isOpen && pickerState) pickerState.pointer = true; }, true);
  document.addEventListener("keydown", () => { if (overlay.isOpen && pickerState) pickerState.pointer = false; }, true);
  // 해 단추는 해 패널, 달 단추는 달 패널을 연다. 채워진 단추를 다시 누르면 날 패널로 돌아간다. 월간에서 연 패널은 날 패널이 없어 달 패널이다(ADR-093 §5)
  /** @param {"year" | "month"} step */
  const pickStep = (step) => {
    const s = pickerState;
    if (!s) return;
    const floor = s.view === "month" ? "month" : "day";
    s.mode = s.mode === step ? floor : step;
    if (s.mode === "year") s.yearStart = pickerYearStart(s.y);
    renderPicker();
    focusInPicker(pickerFocusTarget());
    announcePicker();
  };
  year.addEventListener("click", () => pickStep("year"));
  month.addEventListener("click", () => pickStep("month"));
  prev.addEventListener("click", () => stepPicker(-1));
  next.addEventListener("click", () => stepPicker(1));
  // 패널을 좌우로 끌면 패널이 따라 움직이고, 손을 떼면 ‹ ›처럼 넘어간다(사용자 결정 2026-12-02, ADR-058 §3)
  dragPickerPages(panel);
  // 머리의 포커스를 기억한다. 문서에서 빠지며 잃은 포커스(blur가 오더라도 그 뒤 연결이 끊겨 있다)는 지우지 않는다
  for (const b of [year, month, prev, next]) {
    b.addEventListener("focus", () => { pickerHeadFocus = b; });
    b.addEventListener("blur", () => {
      // 문서에서 빠지며 온 blur 뒤 같은 작업 안에서 새 줄에 다시 넣고 포커스를 돌려줬으면(`mountPickerHead`) 지우지 않는다
      queueMicrotask(() => { if (pickerHeadFocus === b && b.isConnected && document.activeElement !== b) pickerHeadFocus = null; });
    });
  }
  // 해를 고르면 그해의 달 패널, 목록에서 달을 고르면 그달의 날 패널로 내려간다
  body.addEventListener("click", (e) => {
    const s = pickerState;
    const cell = e.target instanceof Element ? e.target.closest("button[data-year], button[data-month]") : null;
    if (!s || !(cell instanceof HTMLElement)) return;
    // 다시 그리면 누른 칸이 패널에서 빠지지만, 오버레이의 「바깥을 누르면 닫기」는 누른 때의 경로로 패널 안을 가린다(overlay.js)
    if (cell.dataset.year) {
      s.y = Number(cell.dataset.year);
      s.mode = "month";
    } else {
      s.m = Number(cell.dataset.month);
      s.mode = "day";
    }
    renderPicker();
    focusInPicker(pickerFocusTarget());
    announcePicker();
  });
  // 날과 월간의 달은 링크다. 라우터가 그 화면으로 가기 전에 패널을 닫아 포커스를 제목 단추로 돌려 둔다. 수정 키를 누른 클릭은 새 탭에서 열리고
  // 라우터가 이 화면을 바꾸지 않으므로 패널을 그대로 둔다(라우터와 같은 조건, helpers.js `isModifiedClick`)
  panel.addEventListener("click", (e) => {
    if (isModifiedClick(e)) return;
    const a = e.target instanceof Element ? e.target.closest("a[href]") : null;
    if (!(a instanceof HTMLElement)) return;
    // 작은 화면의 캘린더 목록에서 날을 고르면 패널을 닫지 않고 그 아래 목록을 그날로 옮긴다(ADR-058 §3, 사용자 결정 2026-11-28). 라우터는 막은
    // 클릭을 지나친다(routing.js). 포커스는 누른 칸에 있으므로 무엇이 바뀌었는지 알린다
    const date = a.dataset.date;
    if (date && !large.matches && pickerState?.view === "list" && showDateInList(date)) {
      e.preventDefault();
      selectPickerDay(date);
      const d = /** @type {{ y: number, m: number, d: number }} */ (parseDate(date));
      announce(`${d.m}월 ${d.d}일 ${CAL_WEEKDAY_FULL[dayOfWeek(date) ?? 0]} 목록`);
      return;
    }
    overlay.close();
  });
  // 창 크기가 바뀌면 자리를 다시 잡는다. 작은 화면에서는 밀어 낸 길이도 다시 잰다(`placePicker`). 레이아웃의 경계를 넘으면 아래의 change 처리가 패널을 닫는다
  window.addEventListener("resize", () => {
    if (overlay.isOpen) placePicker();
  });
  // 큰 화면의 검색창은 창 폭을 따라 넓이가 바뀌고 그 변화가 전환 효과로 이어진다(CSS `#search-bar`). 그동안 상단 바의 가운데 칸이 옮겨 가므로, 창
  // 크기가 바뀐 순간에 잡은 자리는 전환이 끝나면 제목 단추에서 벗어나 있다(폭 1280px에서 1100px으로 줄이면 6px). 검색창의 크기가 바뀔 때마다 다시 잡는다
  // 왼쪽의 탭도 같다. 탭이 넷이 된 뒤로(ADR-090 §1) 창을 줄이면 상단 바를 맞추는 일(views.js `fitTopBar`)이 탭을 아이콘만으로 바꾸고, 그 다음
  // 프레임에 가운데 칸이 옮겨 간다(폭 1280px에서 1100px으로 줄이면 15-22px)
  const searchBar = document.getElementById("search-bar");
  const headerNav = document.getElementById("header-nav");
  if (typeof ResizeObserver === "function") {
    const follow = new ResizeObserver(() => {
      if (overlay.isOpen && large.matches) placePicker();
    });
    if (searchBar) follow.observe(searchBar);
    if (headerNav) follow.observe(headerNav);
  }
  picker = { panel, head, steps, title, year, month, prev, next, body, track, overlay };
  return picker;
}

/**
 * 작은 화면에서 달력이 열린 동안 달력의 머리(제목 단추와 ‹ ›)를 상단 바의 글자 칸에 넣는다(ADR-062 §3). 달력의 ‹ ›는 제목 바로 오른쪽이다
 * (ADR-085 §3). 상단 바의 글자와 ‹ ›는 그동안 CSS가 숨긴다(`#page-title:has(.cal-picker-title)`). 패널이 닫히면, 그리고 큰 화면의 팝오버에서는 패널의 머리로 돌려놓는다. 상단 바를 다시 그리면
 * (목록의 범위 끝, 받은 설정) 새 줄에 다시 넣는다(`adoptPickerTrigger`). 다른 화면으로 가면 새 줄을 그리며 빠지고, 다음에 열 때 제자리로 돌아온다.
 * 요소를 옮기므로 처리기와 이름은 그대로다.
 */
function mountPickerHead() {
  const p = picker;
  if (!p) return;
  const bar = document.getElementById("page-title");
  const cell = bar?.querySelector(":scope > .lect-bar-title");
  // 옛 줄과 함께 문서에서 빠진 머리 단추에 포커스가 있었으면 다시 넣은 뒤 돌려준다
  const lost = pickerHeadFocus && !pickerHeadFocus.isConnected ? pickerHeadFocus : null;
  const giveBack = () => {
    const active = document.activeElement;
    if (lost && lost.isConnected && !lost.hidden && (!active || active === document.body)) focusInPicker(lost);
  };
  if (p.overlay.isOpen && !window.matchMedia(LARGE_LAYOUT_QUERY).matches && cell) {
    const moved = p.title.parentElement !== cell || p.prev.parentElement !== cell;
    if (moved) cell.append(p.title, p.prev, p.next);
    // Already in place (the bar's observer firing after `adoptPickerTrigger` did the move): nothing to fit again.
    if (moved) applyTitleCompactness();
    giveBack();
    return;
  }
  const wasInBar = p.title.parentElement !== p.head;
  if (wasInBar) {
    p.head.prepend(p.title);
    // 상단 바에서 줄인 해(「27년」, views.js `fitDateCell`)를 패널 안에서는 쓰지 않는다. 패널 안의 머리는 줄이지 않는다(큰 화면의 팝오버와 같다)
    p.title.style.minWidth = "";
    p.title.classList.remove("is-short");
  }
  if (p.prev.parentElement !== p.steps) p.steps.append(p.prev, p.next);
  // 열린 채 상단 바가 날짜 줄이 아닌 화면(실패 화면)으로 바뀌었으면 머리는 패널 안에 보인다(CSS). 거기서 포커스를 돌려준다
  if (p.overlay.isOpen) giveBack();
  else pickerHeadFocus = null;
  // 상단 바의 글자는 달력이 열린 동안 숨어 있어 표기를 고르지 않았다(views.js `fitDateCell`). 그사이 폭이나 글자 크기가 바뀌었을 수 있다
  if (wasInBar && bar?.querySelector(":scope > .lect-bar-title")) applyTitleCompactness();
}

/**
 * 제목 단추를 누르면 패널을 연다. 월간은 달 패널, 목록과 전례독서는 날 패널로 연다. 목록에서 지금 보는 날은 상단 바 바로 아래 줄이고,
 * 전례독서에서는 그 화면의 날(제목 단추의 `data-date`)이다. 전례독서 화면은 이 함수를 모듈을 불러온 뒤 부른다(lectionary.js `openDatePicker`).
 * @param {HTMLElement} trigger @param {PickerView} view
 * @param {boolean} pointer  손가락이나 마우스로 눌렀다(키보드면 false)
 */
function openCalendarPicker(trigger, view, pointer) {
  const p = ensurePicker();
  // 전례독서 화면은 패널을 불러오는 사이 날짜를 두 번 누를 수 있다. 열린 패널의 상태와 칸을 다시 만들지 않는다(코드 리뷰 2026-11-18)
  if (p.overlay.isOpen) return;
  const listRoot = view === "list" ? $app.querySelector(".cal-list") : null;
  const current = view === "lectionary" ? trigger.dataset.date || null
    : listRoot instanceof HTMLElement ? rowUnderBar(listRoot)?.dataset.date ?? null : null;
  const cp = current ? parseDate(current) : null;
  // 목록은 패널의 달과 지금 보는 날을 같은 줄(맨 위 줄)에서 정한다. 상단 바의 달은 스크롤 뒤 다음 화면을 그릴 때 그 줄을 따라가므로(`followTopMonth`),
  // 그 사이에 누르면 앞의 달일 수 있다
  const [ty, tm] = (trigger.dataset.ym || "").split("-").map(Number);
  const y = cp ? cp.y : ty;
  const m = cp ? cp.m : tm;
  if (!y || !m) return;
  pickerRedrawPending = false;
  pickerState = {
    view, mode: view === "month" ? "month" : "day", y, m, yearStart: pickerYearStart(y),
    current, currentMonth: { y, m }, today: todayKey(new Date()), trigger, pointer,
  };
  // 패널의 이름은 제목 단추가 알리는 일과 같게 한다. 월간은 해와 달까지만 고른다
  p.panel.setAttribute("aria-label", view === "month" ? "해와 달 고르기" : "날짜 고르기");
  renderPicker();
  p.overlay.open(null);
}

/**
 * 열린 패널을 닫는다. 닫았으면 true다. 패널이 없거나 닫히는 움직임 중이면 이미 닫혔으므로 false다. 앱 전체의 Esc 처리(app.js)가 패널부터 닫고, false면
 * Esc가 다음 단계로 간다. 작은 화면의 달력 아이콘과 전례독서의 아이콘(lectionary.js `openDatePicker`)도 열린 패널을 이것으로 닫는다.
 */
function closeCalendarPicker() {
  if (!picker?.overlay.isOpen) return false;
  picker.overlay.close();
  return true;
}
window.closeCalendarPicker = closeCalendarPicker;

/**
 * 패널이 열린 채 상단 바를 다시 그리면 새 단추를 패널의 단추로 삼는다. 데스크톱 목록에서 팝오버 아래로 스크롤해 계산 범위 끝에 이른 때와, 다른 기기에서
 * 받은 설정으로 같은 화면을 다시 그릴 때(작은 화면의 달력은 열린 채로 있다. routing.js `redrawIfSyncedSettingsChanged`)다. 그러지 않으면 닫을 때
 * 포커스를 돌려줄 곳과 팝오버의 자리를 잴 곳이 문서에서 빠진 단추이고, 새 단추는 패널이 닫혀 있다고 알린다(`aria-expanded`).
 * @param {HTMLElement} trigger
 * @param {PickerView} view
 * @returns {boolean} 삼았으면 true
 */
function adoptPickerTrigger(trigger, view) {
  if (!pickerState || !picker?.overlay.isOpen || pickerState.view !== view) return false;
  pickerState.trigger = trigger;
  trigger.setAttribute("aria-expanded", "true");
  mountPickerHead();
  // 받은 설정(교구, 본당)이 그날의 색을 바꿨을 수 있다. 아래 화면만 새로 그리면 열어 둔 달력의 막대가 옛 색이다
  if (pickerRedrawPending) {
    pickerRedrawPending = false;
    rerenderPickerKeepingFocus();
  }
  return true;
}
window.adoptCalendarPickerTrigger = adoptPickerTrigger;

/** 받은 설정으로 같은 화면을 다시 그리는 중이고 패널이 열려 있다(routing.js `redrawIfSyncedSettingsChanged`). 새 단추를 삼을 때 패널도 다시 그린다. */
let pickerRedrawPending = false;
window.addEventListener("route:before-redraw", () => {
  if (picker?.overlay.isOpen) pickerRedrawPending = true;
});

/** 패널을 같은 단계로 다시 그린다. 패널 안의 포커스와 칸의 스크롤은 같은 자리에 둔다. */
function rerenderPickerKeepingFocus() {
  const p = picker;
  if (!p) return;
  settlePickerSlide();
  // 띠에는 앞뒤 쪽도 있다. 지금 쪽에서 센다
  const focusables = () => [...(pickerShown?.el ?? p.body).querySelectorAll("a[href], button")];
  const i = focusables().indexOf(/** @type {Element} */ (document.activeElement));
  const scroll = p.body.scrollTop;
  renderPicker();
  p.body.scrollTop = scroll;
  if (i >= 0) focusInPicker(/** @type {HTMLElement | undefined} */ (focusables()[i]) ?? pickerFocusTarget());
}

/** 색 점 줄 — 장식(aria-hidden). 색 이름은 링크 이름이 싣는다. @param {CalendarColor[]} colors */
function buildDots(colors) {
  const dots = el("span", { className: "cal-dots", "aria-hidden": "true" });
  for (const c of colors) dots.appendChild(el("span", { className: `cal-dot lit-swatch lit-swatch--${c.code}` }));
  return dots;
}

/**
 * 월간 표의 칸(ADR-093 §2). 칸 전체가 그날 전례독서로 가는 링크다(§3). 위에서부터 날짜와 그 오른쪽의 색 점, 이름, 다른 성인 한 줄, 감사성찬례의
 * 장절이다. 제목의 달이 아닌 날은 흐리게 그린다(`cal-cell--out`, 스크롤하면 `dimOutsideMonth`가 고친다).
 * @param {WeekCell} cell @param {string} month  제목의 달 "YYYY-MM"
 */
function buildWeekCell(cell, month) {
  const cls = ["cal-cell"];
  if (cell.month !== month) cls.push("cal-cell--out");
  if (cell.isToday) cls.push("cal-cell--today");
  const inner = cell.href
    ? el("a", { className: cls.join(" "), href: cell.href, "aria-label": cell.label, "data-date": cell.date, "data-month": cell.month })
    : el("span", { className: cls.join(" "), "data-month": cell.month });
  if (cell.href && cell.isToday) inner.setAttribute("aria-current", "date");
  const head = el("span", { className: "cal-cell-head" });
  head.appendChild(el("span", { className: "cal-date" }, cell.dateText));
  if (cell.colors.length) head.appendChild(buildDots(cell.colors));
  inner.appendChild(head);
  // 전례년 첫날 표지는 칸 폭에 맞게 주기만(「나해」) — 「나해 시작」 전체는 title · 링크 이름 · 목록 줄에.
  if (cell.yearStart) inner.appendChild(el("span", { className: "cal-mark", title: cell.yearStart }, cell.cycle || cell.yearStart));
  if (cell.cellName) {
    const name = el("span", { className: "cal-name" }, cell.cellName);
    if (cell.cellTitle && cell.cellTitle !== cell.cellName) name.setAttribute("title", cell.cellTitle);
    inner.appendChild(name);
  }
  // 다른 성인은 한 줄이고 넘치면 줄임표다. 다 적은 글은 링크 이름에 있다
  if (cell.saints.length) inner.appendChild(el("span", { className: "cal-others" }, cell.saints.join(" · ")));
  if (cell.readings.length) {
    const box = el("span", { className: "cal-readings" });
    for (const r of cell.readings) {
      const one = el("span", { className: "cal-reading" });
      if (r.note) one.appendChild(el("span", { className: "cal-reading-note" }, r.note));
      // 장절 하나는 중간에서 줄을 바꾸지 않는다(목록 줄과 같다). 가운뎃점은 앞 장절에 붙인다
      r.refs.forEach((ref, i) => {
        const item = el("span", { className: "cal-row-ref" }, ref);
        if (i < r.refs.length - 1) {
          item.appendChild(el("span", { className: "cal-row-sep", "aria-hidden": "true" }, "\u00A0·"));
          one.append(item, " ");
        } else one.appendChild(item);
      });
      box.appendChild(one);
    }
    inner.appendChild(box);
  }
  return inner;
}

/**
 * 월간 표의 한 주(ADR-093 §1). `data-date`는 그 주의 일요일이고 `data-last`는 그 주에서 그린 마지막 날(계산 범위 끝 주는 범위 안의 끝날)이다. 높이는
 * 그 주에서 가장 긴 칸이다(CSS 격자의 한 줄).
 * @param {WeekCell[]} cells @param {string} month  제목의 달
 */
function buildWeekRow(cells, month) {
  const li = el("li", { className: "cal-week-row", "data-date": cells[0].date });
  const inRange = cells.filter((c) => c.href);
  li.dataset.last = (inRange[inRange.length - 1] ?? cells[6]).date;
  for (const cell of cells) li.appendChild(buildWeekCell(cell, month));
  return li;
}

/**
 * 월간 표에 주를 맨 앞이나 맨 뒤에 더한다(ADR-093 §1). 받은 날짜의 일요일마다 한 주이고, 이미 그린 주는 건너뛴다.
 * @param {ListView} list
 * @param {string[]} dates  날짜 차례
 * @param {boolean} atStart
 */
function addWeekRows(list, dates, atStart) {
  const rows = /** @type {HTMLElement} */ (list.root.querySelector(".cal-week-rows"));
  /** @type {string[]} */
  const sundays = [];
  for (const date of dates) {
    const sunday = gridDate(date, -dayOfWeek(date));
    if (sundays[sundays.length - 1] !== sunday) sundays.push(sunday);
  }
  for (const sunday of atStart ? [...sundays].reverse() : sundays) {
    if (rows.querySelector(`:scope > li[data-date="${sunday}"]`)) continue;
    const li = buildWeekRow(/** @type {(s: string) => WeekCell[]} */ (list.weekOf)(sunday), list.month);
    if (atStart) rows.prepend(li);
    else rows.append(li);
  }
  if (!dates.length) return;
  if (atStart) list.first = dates[0];
  else list.last = dates[dates.length - 1];
}

/**
 * 제목의 달이 아닌 날을 흐리게 그린다(ADR-093 §1). 제목의 달이 바뀔 때마다 칸의 표시를 고친다.
 * @param {HTMLElement} root @param {string} month  "YYYY-MM"
 */
function dimOutsideMonth(root, month) {
  for (const cell of root.querySelectorAll(".cal-week-row > .cal-cell")) {
    if (!(cell instanceof HTMLElement)) continue;
    const out = cell.dataset.month !== month;
    if (cell.classList.contains("cal-cell--out") !== out) cell.classList.toggle("cal-cell--out", out);
  }
}

/**
 * 화면에 가장 많이 보이는 달(ADR-093 §1). 요일 머리 아래에서 화면 아래 끝까지 보이는 주마다, 그 주가 보이는 비율만큼 그 주의 날을 달마다 센다(`mostVisibleMonth`).
 * @param {HTMLElement} root
 */
function visibleMonthOf(root) {
  const top = barBottom() + weekHeadHeight(root);
  const bottom = window.innerHeight;
  /** @type {{ months: string[], seen: number }[]} */
  const rows = [];
  for (const li of root.querySelectorAll("li.cal-week-row")) {
    const box = li.getBoundingClientRect();
    if (box.bottom <= top) continue;
    if (box.top >= bottom) break;
    const seen = box.height > 0 ? (Math.min(box.bottom, bottom) - Math.max(box.top, top)) / box.height : 0;
    rows.push({ months: [...li.children].map((c) => (c instanceof HTMLElement ? c.dataset.month ?? "" : "")).filter(Boolean), seen });
  }
  return mostVisibleMonth(rows);
}

/**
 * 월간 표의 제목 달을 화면에 가장 많이 보이는 달로 맞춘다(ADR-093 §1). 상단 바의 달과 문서 제목을 바꾸고, 그 달이 아닌 날을 흐리게 그린다. 주소는
 * 스크롤이 멈춘 뒤에 바꾼다(`saveTopMonth`).
 * @param {ListView} list
 */
function followVisibleMonth(list) {
  const ym = visibleMonthOf(list.root);
  if (!ym || ym === list.month) return;
  list.month = ym;
  const p = /** @type {{ y: number, m: number, d: number }} */ (parseDate(`${ym}-01`));
  const model = monthBarOf(p.y, p.m, list.today);
  updateMonthBar(model, "month");
  document.title = `${model.title} ${PAGE_TITLE} — ${window.appHelpers.APP_NAME}`;
  dimOutsideMonth(list.root, ym);
}

/**
 * 제목의 달이 바뀌었으면 주소에 남긴다(ADR-093 §1, `/calendar/YYYY-MM`, 이번 달은 `/calendar`). 방문 기록을 늘리지 않는다(`replaceListAddress`).
 * @param {ListView} list
 */
function saveTopMonth(list) {
  // 맨 위 주의 일요일도 이 기록에 남겨, 뒤로 가기와 새로 고침이 그 주로 돌아온다(`commitWeeks`). 주소의 형식은 그대로다(ADR-093 §1)
  const week = rowUnderBar(list.root)?.dataset.date ?? null;
  const state = history.state && typeof history.state === "object" ? history.state : {};
  if (list.month === list.top && week === state.calWeek) return;
  // 주만 바뀌었으면 주소는 그대로 둔다. 연 주소(이번 달의 `/calendar/YYYY-MM`)를 독자가 스크롤하기 전에 고쳐 쓰지 않는다
  const moved = list.month !== list.top;
  list.top = list.month;
  const p = /** @type {{ y: number, m: number, d: number }} */ (parseDate(`${list.month}-01`));
  const path = moved ? monthPathOf(p.y, p.m, todayKey(new Date())) : location.pathname + location.search;
  history.replaceState({ ...state, calWeek: week }, "", path);
  if (!moved) return;
  window.tabHistory?.recordPath(path);
  window.tabHistory?.rememberCalendarView();
}

// ── 월간 표의 미리 보기(ADR-093 §3) ──
// 마우스를 칸에 올리고 잠깐 두거나 키보드로 칸에 초점을 두면, 칸 옆에 그날의 목록 줄을 작은 창으로 보인다. 창은 하나를 만들어 두고 다시 쓴다.
// 창은 마우스를 받지 않는다(CSS `pointer-events: none`, #1129). 창이 덮은 옆 칸에도 마우스가 닿아, 옆 칸으로 옮기면 그 칸의 창으로 바뀌고 누르면 그날로 간다.
// 마우스가 칸을 벗어나거나 초점이 떠나거나 Esc를 누르면 닫힌다. 손가락으로는 열지 않는다.

/** 마우스를 올린 뒤 창을 열기까지(ms). 칸 위를 지나가기만 하면 열지 않는다. */
const PEEK_OPEN_MS = 300;
/** 마우스가 칸을 벗어난 뒤 닫기까지, 창이 열린 동안 다른 칸으로 옮긴 뒤 바꾸기까지(ms). 칸 사이의 틈을 지나는 동안 창이 깜박이지 않게 한다. */
const PEEK_CLOSE_MS = 150;
/** 창과 화면 가장자리, 요일 머리, 열린 옆 패널 사이(px). */
const PEEK_GAP_PX = 8;
/** 칸의 양옆 모두 창이 들어가지 않을 때 넓은 쪽에 맞춰 좁히는 가장 좁은 폭(rem). 이보다 좁으면 줄이 너무 잘게 꺾여 칸을 덮는다. */
const PEEK_MIN_REM = 16;

/**
 * 월간 표에 미리 보기를 단다. 창은 표의 루트 안에 하나를 두고 화면에 고정한 자리에 그린다(스크롤하면 칸을 따라 옮긴다).
 * @param {ListView} list
 * @param {AbortSignal} signal  표를 다시 그리거나 다른 화면으로 가면 풀린다
 */
function attachPeek(list, signal) {
  const { root } = list;
  const peek = el("div", { className: "cal-peek", id: "cal-peek", role: "tooltip" });
  peek.hidden = true;
  root.appendChild(peek);
  const hoverable = window.matchMedia("(hover: hover)");
  /** @type {HTMLElement | null} */
  let shownFor = null;
  let openTimer = 0;
  let closeTimer = 0;
  /** Esc로 닫은 칸. 마우스와 초점이 그 칸을 떠나기 전에는 다시 열지 않는다. @type {HTMLElement | null} */
  let dismissed = null;

  const place = () => {
    if (!shownFor || peek.hidden) return;
    const cell = shownFor.getBoundingClientRect();
    const rows = (root.querySelector(".cal-week-rows") ?? root).getBoundingClientRect();
    const vw = document.documentElement.clientWidth;
    // 캘린더 영역(#1153): 주의 줄(`.cal-week-rows`)의 좌우 끝 안, 고정된 요일 머리의 아래부터 표의 아래 끝까지다. 창의 가장자리와 열린 옆
    // 패널(helpers.js `roomBesidePanels`)에서는 8px 떨어진다. 창은 이 영역보다 넓거나 높아지지 않는다
    const { left: lo, right: hi } = roomBesidePanels(cell.left + cell.width / 2,
      Math.max(rows.left, PEEK_GAP_PX), Math.min(rows.right, vw - PEEK_GAP_PX), PEEK_GAP_PX);
    const top = Math.max(rows.top, barBottom() + weekHeadHeight(root) + PEEK_GAP_PX);
    const bottom = Math.min(rows.bottom, window.innerHeight - PEEK_GAP_PX);
    // 표의 끝이 요일 머리 가까이까지 올라가 영역이 비면 창의 테두리만 남지 않게 닫는다
    if (bottom <= top || hi <= lo) {
      hide();
      return;
    }
    peek.style.maxWidth = `${Math.max(0, Math.floor(hi - lo))}px`;
    peek.style.maxHeight = `${Math.max(0, Math.floor(bottom - top))}px`;
    // 칸에 붙인다. 어느 칸의 창인지 보이게 한다. 오른쪽에 자리가 없으면 왼쪽이다. 양쪽 모두 모자라면(좁은 영역, 큰 글자) 넓은 쪽의 폭으로 창을
    // 좁힌다. 그 폭이 `PEEK_MIN_REM`보다 좁으면 좁히지 않고 영역의 왼쪽 끝에 두어 칸을 덮는다
    const width = peek.getBoundingClientRect().width;
    const roomRight = hi - (cell.right - 1);
    const roomLeft = cell.left + 1 - lo;
    const minWidth = PEEK_MIN_REM * (parseFloat(getComputedStyle(document.documentElement).fontSize) || 16);
    let left = lo;
    if (width <= roomRight) left = cell.right - 1;
    else if (width <= roomLeft) left = cell.left + 1 - width;
    else if (Math.max(roomRight, roomLeft) >= minWidth) {
      const right = roomRight >= roomLeft;
      peek.style.maxWidth = `${Math.floor(right ? roomRight : roomLeft)}px`;
      left = right ? cell.right - 1 : lo;
    }
    const box = peek.getBoundingClientRect();
    left = Math.max(lo, Math.min(left, hi - box.width));
    let y = Math.max(cell.top, top);
    if (y + box.height > bottom) y = Math.max(top, bottom - box.height);
    peek.style.left = `${Math.round(left)}px`;
    peek.style.top = `${Math.round(y)}px`;
  };
  // 옆 패널이 들어오거나 나가 표가 옮겨 가는 동안(overlay.js `layout:change`, 0.25-0.4초) 표에 CSS `transform`이 있어, 화면에 고정해 그리는 창의
  // 자리가 어긋난다. 그동안은 열지 않고, 열려 있던 창은 `layout:change`에 닫는다. 이미 두 열인 채 패널의 쪽을 바꾸는 경로(overlay.js)는 이 이벤트를
  // 보내지 않지만, 그 동작은 모두 누름이나 초점 이동으로 시작해 `pointerout`이나 `focusout`이 창을 먼저 닫는다
  const sliding = () => !!root.closest("main#app")?.getAnimations?.().some((a) => a.playState === "running");
  const hide = () => {
    clearTimeout(openTimer);
    clearTimeout(closeTimer);
    if (shownFor) shownFor.removeAttribute("aria-describedby");
    shownFor = null;
    peek.hidden = true;
    clearNode(peek);
  };
  /** @param {HTMLElement} cell */
  const show = (cell) => {
    clearTimeout(openTimer);
    clearTimeout(closeTimer);
    if (shownFor === cell || cell === dismissed || !cell.isConnected || sliding()) return;
    const row = cell.dataset.date ? list.rowOf(cell.dataset.date) : null;
    if (!row) {
      hide();
      return;
    }
    if (shownFor) shownFor.removeAttribute("aria-describedby");
    clearNode(peek);
    const body = el("div", { className: rowClassOf(row).join(" ") });
    fillRow(body, row);
    peek.appendChild(body);
    peek.hidden = false;
    shownFor = cell;
    cell.setAttribute("aria-describedby", peek.id);
    place();
  };
  const cellOf = (/** @type {EventTarget | null} */ t) => (t instanceof Element ? t.closest(".cal-week-row > a.cal-cell") : null);
  root.addEventListener("pointerover", (e) => {
    if (e.pointerType !== "mouse" || !hoverable.matches) return;
    const cell = cellOf(e.target);
    if (!(cell instanceof HTMLElement)) return;
    clearTimeout(closeTimer);
    // 옆 칸에 들어갔다가 0.15초 안에 돌아오면 그 칸으로 바꾸려던 것을 거둔다
    clearTimeout(openTimer);
    if (cell === shownFor) return;
    // 창이 열린 동안 다른 칸으로 옮기면 잠깐 기다렸다가 바꾼다
    openTimer = window.setTimeout(() => show(cell), shownFor ? PEEK_CLOSE_MS : PEEK_OPEN_MS);
  }, { signal });
  root.addEventListener("pointerout", (e) => {
    if (e.pointerType !== "mouse") return;
    const to = e.relatedTarget instanceof Element ? e.relatedTarget : null;
    const from = cellOf(e.target);
    if (from && from === dismissed && !(to && from.contains(to))) dismissed = null;
    // 칸 안에서 옮기는 동안은 닫지 않는다
    if (to && shownFor && shownFor.contains(to)) return;
    clearTimeout(openTimer);
    if (!shownFor || shownFor.contains(document.activeElement)) return;
    clearTimeout(closeTimer);
    closeTimer = window.setTimeout(hide, PEEK_CLOSE_MS);
  }, { signal });
  root.addEventListener("focusin", (e) => {
    const cell = cellOf(e.target);
    if (!(cell instanceof HTMLElement)) return;
    // 키보드로 옮긴 초점에만 연다. 누른 칸은 곧 다른 화면으로 간다
    if (!cell.matches(":focus-visible")) return;
    show(cell);
  }, { signal });
  root.addEventListener("focusout", (e) => {
    const cell = cellOf(e.target);
    if (cell === dismissed) dismissed = null;
    if (cell && cell === shownFor) hide();
  }, { signal });
  // Esc는 창만 닫고 초점과 마우스는 그 자리에 둔다(WCAG 1.4.13). 앱 전체의 Esc 처리(app.js)보다 먼저 받는다
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape" || !shownFor) return;
    // 다른 곳(검색 창, 날짜 고르기)에 초점이 있으면 그곳의 Esc다
    const active = document.activeElement;
    if (active && active !== document.body && !root.contains(active)) return;
    dismissed = shownFor;
    hide();
    e.stopPropagation();
  }, { capture: true, signal });
  window.addEventListener("scroll", () => { if (shownFor) requestAnimationFrame(place); }, { passive: true, signal });
  window.addEventListener("resize", hide, { passive: true, signal });
  window.addEventListener("layout:change", hide, { signal });
  signal.addEventListener("abort", hide);
}

/** 대재일, 소재일, 기도 주간. 없으면 null. @param {ListRow} row */
function buildRowMeta(row) {
  if (!row.meta.length) return null;
  const meta = el("span", { className: "cal-row-meta" });
  for (const text of row.meta) meta.appendChild(el("span", {}, text));
  return meta;
}

/**
 * 장절(ADR-060 §2) — 「감사성찬례」를 왼쪽에, 장절을 오른쪽에 둔다. 장절 하나는 중간에서 줄을 바꾸지 않는다. 링크 안이라 목록 요소(`dl`)를
 * 쓰지 않고 글자로 둔다. 읽는 차례는 링크 이름(`row.label`)이 맡는다. 그날 읽은 기도의 이름 앞에는 홈의 이번 주 줄과 같은 색의 점을 두고(ADR-103 §8),
 * 읽지 않은 기도의 이름도 같은 자리에서 시작한다(CSS). 미리 보기는 칸의 설명이라 점의 이름 「읽음」이 읽힌다.
 * @param {ListReading[]} readings
 */
function buildRowReadings(readings) {
  const box = el("span", { className: "cal-row-readings" });
  for (const r of readings) {
    const name = el("span", { className: "cal-row-office" }, r.name);
    if (r.note) name.appendChild(el("span", { className: "cal-row-track" }, r.note));
    if (r.read) name.prepend(el("span", { className: "cal-row-read", "data-office": r.office, role: "img", "aria-label": "읽음" }));
    const refs = el("span", { className: "cal-row-refs" });
    // 가운뎃점은 앞 장절에 붙여 줄 머리에 오지 않게 하고, 그 뒤의 빈칸에서 줄을 바꾼다. 장절과 가운뎃점 사이는 줄을 바꾸지 않는 빈칸이다.
    // 보통 빈칸이면 한 줄보다 긴 장절이 그 안에서 줄을 바꿀 때 가운뎃점만 다음 줄로 넘어간다(코드 리뷰 2026-11-29)
    r.refs.forEach((ref, i) => {
      const item = el("span", { className: "cal-row-ref" }, ref);
      if (i < r.refs.length - 1) {
        item.appendChild(el("span", { className: "cal-row-sep", "aria-hidden": "true" }, "\u00A0·"));
        refs.append(item, " ");
      } else refs.appendChild(item);
    });
    // 이름과 장절의 묶음. 좁은 줄에서는 묶음이 없는 것처럼 두 열의 격자에 놓이고(CSS `display: contents`), 큰 화면의 넓은 줄에서는 묶음마다 한 칸이다(ADR-093 §4)
    box.appendChild(el("span", { className: "cal-row-reading" }, name, refs));
  }
  return box;
}

/** 줄의 클래스 — 등급과 오늘. @param {ListRow} row @returns {string[]} */
function rowClassOf(row) {
  const cls = ["cal-row"];
  if (row.level) cls.push(`cal-row--${row.level}`);
  if (row.isToday) cls.push("cal-row--today");
  return cls;
}

/**
 * 줄의 내용(날짜 칸과 글 칸)을 채운다. 목록의 줄(`buildRow`)과 월간 표의 미리 보기(`attachPeek`)가 같이 쓴다.
 * @param {HTMLElement} box @param {ListRow} row
 */
function fillRow(box, row) {
  const date = el("span", { className: "cal-row-date" });
  date.appendChild(el("span", { className: "cal-row-day" }, String(row.day)));
  const colors = el("span", { className: "cal-row-colors", "aria-hidden": "true" });
  for (const color of row.colors) colors.appendChild(el("span", { className: `cal-row-bar lit-swatch lit-swatch--${color.code}` }));
  date.appendChild(colors);
  date.appendChild(el("span", { className: "cal-row-weekday" }, row.weekday));
  box.appendChild(date);
  const body = el("span", { className: "cal-row-body" });
  if (row.title) body.appendChild(el("span", { className: "cal-row-title" }, row.title));
  // 성인의 설명은 제목 바로 아래, 소재일과 축성일 줄보다 먼저다(사용자 결정 2026-11-27). 그다음이 사계재다(사용자 결정 2026-12-02)
  if (row.subtitle) body.appendChild(el("span", { className: "cal-row-line cal-row-subtitle" }, row.subtitle));
  for (const ember of row.embers) body.appendChild(el("span", { className: "cal-row-line" }, ember));
  for (const feast of row.feasts) body.appendChild(el("span", { className: "cal-row-line" }, feast));
  const meta = buildRowMeta(row);
  if (meta) body.appendChild(meta);
  for (const line of row.lines) body.appendChild(el("span", { className: "cal-row-line" }, line));
  if (row.readings.length) body.appendChild(buildRowReadings(row.readings));
  box.appendChild(body);
}

/** 줄 전체가 그날 전례독서로 가는 링크다(ADR-060 §2). @param {ListRow} row */
function buildRow(row) {
  const a = el("a", { className: rowClassOf(row).join(" "), href: row.href, "aria-label": row.label });
  if (row.isToday) a.setAttribute("aria-current", "date");
  fillRow(a, row);
  const li = el("li", { "data-date": row.date, "data-week": row.week, "data-read": row.read });
  if (row.isSunday) li.dataset.sunday = "";
  li.appendChild(a);
  return li;
}

/**
 * 주 하나의 묶음 — 주간 라벨과 그 주의 줄 목록(ADR-060 §2). 라벨은 스크롤하면 상단 바 아래에 고정되고(CSS `position: sticky`), 묶음의
 * 마지막 줄이 지나가면 다음 묶음의 주간 라벨에 밀려 사라진다. 고정은 묶음 안에서만 되므로 주마다 묶음을 따로 둔다.
 * @param {string} week
 */
function buildWeekGroup(week) {
  const group = el("div", { className: "cal-week-group", "data-week": week });
  group.appendChild(el("h3", { className: "cal-week" }, week));
  group.appendChild(el("ul", { className: "cal-rows", role: "list" }));
  return group;
}

/**
 * 그 줄이 이 묶음에 이어지는가. 새 묶음(새 라벨)은 주일, 주 이름이 바뀐 줄, 달 묶음의 첫 줄에서 시작한다(ADR-060 §2).
 * @param {HTMLElement | null} group
 * @param {HTMLElement} li  더할 줄
 * @param {HTMLElement | null} after  그 묶음에서 더할 줄 바로 뒤에 오는 줄. 맨 뒤에 더하면 null
 */
function joinsGroup(group, li, after) {
  if (!group || group.dataset.week !== li.dataset.week) return false;
  return after ? !("sunday" in after.dataset) : !("sunday" in li.dataset);
}

/**
 * 그 날짜의 줄이 고정된 주간 라벨 바로 아래에 오게 스크롤한다. 달의 첫 줄이면 달 이름이 함께 보이게 달 이름부터 둔다. 데스크톱은 스크롤하면 상단 바가
 * 접히므로 접힌 뒤에 다시 맞추고, 그사이 독자가 스크롤을 시작하면 맞추지 않는다(bars.js `scrollUnderBar`, 이어 읽기와 같다). 작은 화면의 달력이
 * 목록을 밀어 냈으면 줄은 화면에서 그만큼 아래에 있으므로, 배치에서 상단 바 바로 아래에 오게 그만큼 더 스크롤한다(`pushedBy`). 그러면 화면에서는 달력
 * 바로 아래다.
 * @param {string} date
 */
function scrollToRow(date) {
  const row = $app.querySelector(`li[data-date="${date}"]`);
  if (!row) return;
  // 밀어 낸 길이는 둘 때마다 다시 잰다. 다음 프레임에 다시 둘 때는 달력이 주 수가 다른 달로 넘어가 길이가 바뀌어 있을 수 있다(known-issues §90)
  const section = row.closest("section");
  if (section && section.querySelector("li[data-date]") === row) scrollUnderBar(section, pushedBy);
  else scrollUnderBar(row, () => weekHeadHeight(row.closest(".cal-list") ?? $app) + pushedBy());
}

/** 달 하나의 묶음 — 달 이름과 주 묶음들. @param {string} ym  "YYYY-MM" @param {string} title */
function buildListSection(ym, title) {
  const section = el("section", { "aria-label": title, "data-month": ym });
  section.appendChild(el("h2", { className: "cal-list-month" }, title));
  return section;
}

/**
 * 줄을 맨 앞이나 맨 뒤에 더한다. 달이 바뀌면 달 묶음을, 주가 바뀌면 주 묶음을 새로 만든다.
 * @param {ListView} list
 * @param {string[]} dates  날짜 차례
 * @param {boolean} atStart
 */
function addListRows(list, dates, atStart) {
  for (const date of atStart ? [...dates].reverse() : dates) {
    const row = list.rowOf(date);
    if (!row) continue;
    const ym = date.slice(0, 7);
    let section = list.root.querySelector(`section[data-month="${ym}"]`);
    if (!section) {
      const p = /** @type {{ y: number, m: number, d: number }} */ (parseDate(date));
      section = buildListSection(ym, listMonthOf(p.y, p.m, list.today).title);
      if (atStart) list.above.after(section);
      else list.below.before(section);
    }
    const li = buildRow(row);
    const groups = section.querySelectorAll(":scope > .cal-week-group");
    let group = /** @type {HTMLElement | null} */ (atStart ? groups[0] ?? null : groups[groups.length - 1] ?? null);
    const after = atStart ? /** @type {HTMLElement | null} */ (group?.querySelector("li[data-date]") ?? null) : null;
    if (!joinsGroup(group, li, after)) {
      group = buildWeekGroup(row.week);
      const title = section.querySelector(":scope > .cal-list-month");
      if (atStart && title) title.after(group);
      else if (atStart) section.prepend(group);
      else section.append(group);
    }
    const rows = /** @type {HTMLElement} */ (/** @type {HTMLElement} */ (group).querySelector("ul"));
    if (atStart) rows.prepend(li);
    else rows.append(li);
  }
  if (!dates.length) return;
  if (atStart) list.first = dates[0];
  else list.last = dates[dates.length - 1];
}

/**
 * 고정된 주간 라벨의 높이. 라벨이 고정된 동안 그 아래가 보이는 자리의 시작이다(ADR-060 §2). 라벨은 모두 높이가 같다(CSS `--cal-week-h`).
 * @param {Element} root
 */
function weekHeadHeight(root) {
  return root.querySelector(".cal-week")?.getBoundingClientRect().height ?? 0;
}

/**
 * 상단 바 밑으로 이만큼만 보이는 줄은 보던 줄이 아니다. 줄을 상단 바 바로 아래에 두어도 소수점 값이 어긋나고, 웹 글꼴을 늦게 받으면 스크롤 고정이 지켜도
 * 약 2px 밀린다(2026-11-07 측정). 그 앞줄을 맨 위 줄로 치면 스크롤하지 않았는데 주소가 하루 앞날로 밀리고 달 이름이 앞달이 된다.
 */
const ROW_PEEK_PX = 8;

/**
 * 맨 위 줄을 찾는 선: 상단 바와 고정된 주간 라벨의 아래 끝에 앞줄의 자투리를 더한 자리다. 작은 화면의 달력이 목록을 밀어 냈으면 화면에서 그만큼
 * 아래다(`pushedBy`). 줄의 자리도 그만큼 아래라, 맨 위 줄은 달력이 열려도 같다.
 * @param {HTMLElement} root
 */
function topRowLine(root) {
  return barBottom() + pushedBy() + weekHeadHeight(root) + ROW_PEEK_PX;
}

/** 상단 바와 고정된 주간 라벨 바로 아래의 달 묶음. @param {HTMLElement} root */
function sectionUnderBar(root) {
  const bottom = topRowLine(root);
  for (const section of root.querySelectorAll("section")) {
    if (section.getBoundingClientRect().bottom > bottom) return section;
  }
  return null;
}

/** 상단 바와 고정된 주간 라벨 바로 아래의 줄 — 「맨 위 줄」(ADR-038 §2, ADR-060 §2). @param {HTMLElement} root */
function rowUnderBar(root) {
  const bottom = topRowLine(root);
  for (const li of /** @type {NodeListOf<HTMLElement>} */ (sectionUnderBar(root)?.querySelectorAll("li[data-date]") ?? [])) {
    if (li.getBoundingClientRect().bottom > bottom) return li;
  }
  return null;
}

/**
 * 위쪽 줄을 바꾸는 동안 보던 줄을 그 자리에 둔다(ADR-038 §2). 스크롤 고정이 있는 브라우저는 스스로 지키므로 줄이 움직이지 않아 아무것도 고치지 않는다.
 * 다만 스크롤 값이 0이면 브라우저도 고치지 않아 여기서 고친다. 이 함수는 스크롤 중에도 실행되므로 같은 태스크 안에서만 잰다. 다음 프레임까지 기다리면
 * 그사이 독자가 움직인 만큼을 되돌린다.
 * @param {HTMLElement} root
 * @param {() => void} change
 */
function keepRowInPlace(root, change) {
  const row = rowUnderBar(root);
  const before = row?.getBoundingClientRect().top ?? 0;
  change();
  if (!row?.isConnected) return;
  const moved = row.getBoundingClientRect().top - before;
  if (moved) window.scrollBy({ top: moved, behavior: "instant" });
}

/**
 * 글자 크기가 바뀌어도 맨 위 줄을 상단 바 아래 같은 자리에 두도록, 바뀌기 전의 자리를 잰다. 루트 글자 크기가 바뀌면 줄 안의 rem 값(줄의 최소 높이,
 * 여백)도 바뀌는데, 이런 값의 변화는 브라우저의 스크롤 고정을 끈다(CSS Scroll Anchoring의 suppression trigger, 2026-12-02 Chromium 측정). 그래서
 * 스크롤 값은 그대로이고 위쪽 줄이 커진 만큼 보던 줄이 아래로 밀린다. 상단 바와 주간 라벨도 함께 커지므로, 줄과 맨 위 줄의 선(상단 바와 라벨의 아래
 * 끝) 사이의 거리를 지킨다. 달의 첫 줄이 달 이름과 함께 보이면(`scrollToRow`) 달 묶음의 위 끝과 상단 바 사이의 거리를 지킨다.
 * @param {HTMLElement} root
 * @returns {() => void}  바꾼 뒤에 부르면 그 거리로 되돌린다
 */
function holdTopRow(root) {
  const row = rowUnderBar(root);
  if (!row) return () => {};
  const section = row.closest("section");
  const titled = !!section && section.querySelector("li[data-date]") === row && section.getBoundingClientRect().top >= barBottom() + pushedBy() - 1;
  const anchor = titled ? /** @type {HTMLElement} */ (section) : row;
  const line = () => barBottom() + pushedBy() + (titled ? 0 : weekHeadHeight(root));
  const before = anchor.getBoundingClientRect().top - line();
  return () => {
    if (!anchor.isConnected) return;
    const moved = anchor.getBoundingClientRect().top - line() - before;
    if (moved) window.scrollBy({ top: moved, behavior: "instant" });
  };
}

/**
 * 위와 아래에서 내릴 수 있는 줄 수(#1249): 화면에서 줄을 더하는 거리(`LIST_EDGE_MARGIN_PX`) 밖에 온전히 있는 맨 앞과 맨 뒤의 줄이다. 그 안의 줄을
 * 내리면 목록의 끝이 그 거리 안으로 들어와 관찰자(`startListScroll`)가 곧 줄을 다시 더한다. 위쪽에 더하면 스크롤 값이 바뀌어 멈춤 판단이 다시
 * 시작되고, 멈춘 뒤 또 내려, 화면을 그대로 두어도 내리고 더하기를 끝없이 되풀이했다(1920×950에서 2027년 3월의 월간 표, 약 1초마다). 내린 줄의
 * 끝이 남은 줄의 끝이 되므로, 줄이 그 거리 밖에 온전히 있으면 내린 뒤의 끝도 그 거리 밖이다. 1px은 소수 픽셀의 어긋남이다.
 * @param {HTMLElement[]} rows  문서 차례의 줄
 * @returns {{ above: number, below: number }}
 */
function trimRoomOf(rows) {
  const far = LIST_EDGE_MARGIN_PX + 1;
  let above = 0;
  while (above < rows.length && rows[above].getBoundingClientRect().bottom < -far) above++;
  let below = 0;
  while (below < rows.length - above && rows[rows.length - 1 - below].getBoundingClientRect().top > window.innerHeight + far) below++;
  return { above, below };
}

/**
 * 먼 줄을 내린다. 포커스가 있는 줄과 줄을 더하는 거리 안의 줄은 지킨다(`trimRoomOf`).
 * @param {ListView} list
 * @returns {boolean}  내렸으면 true
 */
function trimList(list) {
  const rows = /** @type {HTMLElement[]} */ (Array.from(list.root.querySelectorAll("li[data-date]")));
  const top = rows.indexOf(/** @type {HTMLElement} */ (rowUnderBar(list.root)));
  if (top < 0) return false;
  const room = trimRoomOf(rows);
  const cut = list.kind === "weeks" ? listTrimOf(rows.length, top, WEEK_MAX_ROWS, WEEK_TRIM_STEP, room) : listTrimOf(rows.length, top, LIST_MAX_ROWS, LIST_STEP_DAYS, room);
  if (!cut.above && !cut.below) return false;
  const focused = rows.findIndex((li) => li.contains(document.activeElement));
  const above = focused >= 0 && focused < top ? Math.min(cut.above, focused) : cut.above;
  const below = focused > top ? Math.min(cut.below, rows.length - 1 - focused) : cut.below;
  keepRowInPlace(list.root, () => {
    for (const li of rows.slice(0, above)) li.remove();
    for (const li of rows.slice(rows.length - below)) li.remove();
    // 줄이 빈 주 묶음과 달 묶음을 지운다. 남은 묶음은 라벨을 지킨다. 위쪽을 내리면 남은 첫 줄의 묶음이 달 묶음의 첫 줄이 된다
    for (const group of list.root.querySelectorAll(".cal-week-group")) if (!group.querySelector("li[data-date]")) group.remove();
    for (const section of list.root.querySelectorAll("section")) if (!section.querySelector("li[data-date]")) section.remove();
  });
  list.first = rows[above].dataset.date ?? list.first;
  // 월간 표의 주는 그 주에서 그린 마지막 날(`data-last`)이 끝날이다
  const lastRow = rows[rows.length - 1 - below];
  list.last = lastRow.dataset.last ?? lastRow.dataset.date ?? list.last;
  return above + below > 0;
}

/** 지금 그려 둔 목록. 다른 화면으로 가면 문서에서 빠진다. @type {ListView | null} */
let activeList = null;

/**
 * 스크롤을 따라 상단 바를 고친다. 다시 그리지 않고 글자와 주소만 바꿔, 누르던 단추와 포커스를 잃지 않는다. 계산 범위 끝에서는 단추가 자리만 남으므로
 * 통째로 다시 그린다. 라우터를 거치지 않으므로 포커스는 여기서 돌려준다. 사라진 단추에 있었으면 「오늘」로 간다(WCAG 2.4.3).
 * @param {ListMonth | CalendarMonth} model @param {"month" | "list"} [view]
 */
function updateMonthBar(model, view = "list") {
  const bar = _$("page-title");
  const prev = bar.querySelector('a[data-focus-key="prev"]');
  const next = bar.querySelector('a[data-focus-key="next"]');
  if (!prev !== !model.hrefs.prev || !next !== !model.hrefs.next) {
    const active = document.activeElement;
    const spot = active && focusSpotOf(active, new Event("scroll"), null);
    commitMonthBar(model, view);
    restoreFocusSpot(spot, null);
    return;
  }
  const holder = bar.querySelector(".cal-month > .fit-text");
  if (holder instanceof HTMLElement) {
    model.lengths.forEach((text, i) => {
      const len = holder.querySelector(`:scope > .fit-len-${i}`);
      if (len) len.textContent = text;
    });
    const sr = holder.querySelector(":scope > .sr-only");
    if (sr) sr.textContent = model.title;
    holder.dataset.probes = JSON.stringify(titleDateProbes(model.year, false));
    holder.dataset.widthProbes = JSON.stringify(titleDateProbes(model.year, true));
    applyTitleCompactness();
  }
  const trigger = bar.querySelector(".cal-picker-trigger");
  if (trigger instanceof HTMLElement) setPickerTrigger(trigger, model, view);
  if (model.hrefs.prev) prev?.setAttribute("href", model.hrefs.prev);
  if (model.hrefs.next) next?.setAttribute("href", model.hrefs.next);
  bar.querySelector("a.title-view-btn")?.setAttribute("href", model.hrefs.view);
}

/** 목록의 문서 제목. @param {ListMonth} model */
function listTitleOf(model) {
  return `${model.title} ${PAGE_TITLE} 목록`;
}

/**
 * 상단 바 아래에 고정된 주간 라벨에만 그림자를 둔다(`.is-stuck`). 캘린더 화면은 상단 바의 그림자를 없애고, 그 경계를 고정된 라벨 아래로
 * 옮긴다(사용자 결정 2026-11-27). CSS로는 고정된 상태를 알 수 없어(scroll-state 질의는 Safari에 없다) 스크롤, 화면 크기, 상단 바 높이가 바뀔
 * 때마다 잰다. 다음 주의 라벨에 밀려 올라가는 동안도 고정된 것으로 본다.
 * @param {Element} root
 */
function markStuckWeek(root) {
  const heads = [...root.querySelectorAll(".cal-week")];
  if (!heads.length) return;
  // Compare with the labels' own sticky offset (--top-bar-h), not barBottom(): a ResizeObserver updates that variable a frame
  // after the bar changes height, and the label sits wherever the variable says. The small layout's drop-down calendar moves the
  // whole list down on screen (a transform), the pinned labels with it (pushedBy).
  const top = (parseFloat(getComputedStyle(heads[0]).top) || 0) + pushedBy();
  // A label is pinned while its week group straddles the line: the group started above it and has not ended yet. That also
  // covers the label being pushed off by the next week's, so the shadow does not blink out between two weeks.
  // Measure every label first, then toggle: a class change between reads would force a style recalc per label.
  // The group has top padding, so a group that started just above the line still shows its label below it, unpinned: also
  // require the label itself to be at (or pushed above) the line.
  // Groups are in document order, so once one starts below the line every later one does too: skip measuring those.
  let below = false;
  const states = heads.map((head) => {
    if (below) return { head, stuck: false };
    const box = /** @type {HTMLElement} */ (head.parentElement).getBoundingClientRect();
    if (box.top >= top - 0.5) {
      below = true;
      return { head, stuck: false };
    }
    const at = head.getBoundingClientRect().top;
    return { head, stuck: box.bottom > top + 0.5 && at <= top + 0.5 };
  });
  for (const { head, stuck } of states) if (head.classList.contains("is-stuck") !== stuck) head.classList.toggle("is-stuck", stuck);
}

/** 상단 바의 달과 문서 제목을 맨 위 줄의 달로 맞춘다(ADR-038 §2). @param {ListView} list */
function followTopMonth(list) {
  const ym = sectionUnderBar(list.root)?.dataset.month;
  if (!ym || ym === list.month) return;
  list.month = ym;
  const p = /** @type {{ y: number, m: number, d: number }} */ (parseDate(`${ym}-01`));
  const model = listMonthOf(p.y, p.m, list.today);
  updateMonthBar(model);
  document.title = `${listTitleOf(model)} — ${window.appHelpers.APP_NAME}`;
}

/**
 * 방문 기록 항목을 늘리지 않고 목록의 주소를 바꾼다. 탭과 앱 다시 열기도 이 주소로 돌아오게 함께 기억한다(ADR-038 §1). 주소를 바꿔도
 * 방문 통계는 늘지 않는다. 앱은 화면을 그릴 때만 방문을 보내고(`routing.js`의 `trackPageView`), 주소가 바뀌면 저절로 보내는 애널리틱스
 * 설정은 꺼 두었다(사용자 결정 2026-11-23, ADR-038 §2, pitfalls §43).
 * @param {string} path
 */
function replaceListAddress(path) {
  history.replaceState(history.state, "", path);
  window.tabHistory?.recordPath(path);
  window.tabHistory?.rememberCalendarView();
}

/**
 * 맨 위 줄이 바뀌었으면 주소에 남긴다(ADR-038 §2). 바뀌지 않았으면 주소를 건드리지 않아, 오늘을 보다 닫으면 다음 날 그날의 오늘 줄이 열린다. 앱을 켜 둔 채
 * 날이 바뀔 수 있으므로 오늘은 목록을 그린 때가 아니라 지금으로 잰다.
 * @param {ListView} list
 */
function saveTopRow(list) {
  const date = rowUnderBar(list.root)?.dataset.date;
  if (!date || date === list.top) return;
  list.top = date;
  replaceListAddress(listPathOf(date, todayKey(new Date())));
  // 작은 화면의 달력이 열려 있으면 지금 보는 날이 맨 위 줄을 따라간다(ADR-058 §3)
  selectPickerDay(date);
}

/** 경계가 화면에서 이만큼(작은 화면에서 줄 12개쯤. 세 독서의 장절을 적은 줄은 150px 안팎이다) 가까워지면 줄을 더한다. */
const LIST_EDGE_MARGIN_PX = 2000;
/** 스크롤 이벤트가 이만큼 없으면 멈춘 것으로 본다. Safari 27 전의 iOS는 관성의 끝자락에 고쳐도 관성이 끊기므로 넉넉히 둔다. */
const LIST_SETTLE_MS = 200;
/** 스크롤이 끝났다는 이벤트(`scrollend`, Safari 26.2부터). 있으면 멈춤 판단에 함께 쓴다(`startListScroll`). */
const HAS_SCROLLEND = "onscrollend" in window;
/** `scrollend`가 오지 않아도 스크롤 이벤트가 이만큼 없으면 멈춘 것으로 본다. */
const LIST_MOVING_LIMIT_MS = 1000;
/** 휠, 키보드, 마우스를 쓴 뒤 이만큼 안에 시작한 스크롤만 독자의 스크롤로 본다. 손가락이 닿아 있거나 마우스 단추를 누르고 있는 동안의 스크롤은 늘 독자의 것이다. */
const LIST_INPUT_MS = 500;

/**
 * 그 키가 페이지를 스크롤할 수 있는가. 다른 처리가 막은 키, 글을 쓰는 칸(입력 칸, 고르기 상자)의 키, 단추를 누르는 스페이스는 스크롤하지 않는다.
 * 그런 키가 움직인 쪽(`keyScrollDir`)을 남기면, 그 뒤 앱이 일으킨 스크롤을 맞출 때 움직이지 않은 목록이 한 줄 넘어간다(코드 리뷰 2026-11-30)
 * @param {KeyboardEvent} e
 */
function keyMayScroll(e) {
  if (e.defaultPrevented) return false;
  const target = e.target instanceof Element ? e.target : null;
  if (!target) return true;
  if (target.closest("input, textarea, select, [contenteditable]:not([contenteditable='false'])")) return false;
  return !(e.key === " " && target.closest("button, summary, [role='button']"));
}

/**
 * 맞출 수 있는 스크롤 값(ADR-060 §2 「스크롤이 멈추면」): 줄의 위 끝이 고정된 주간 라벨 바로 아래에 오는 값, 달 묶음의 위 끝(달 이름)이 상단 바 바로
 * 아래에 오는 값(`scrollToRow`와 같다), 문서의 맨 위와 맨 아래다. 지금 화면에서 한 화면 거리 안의 줄만 잰다. 라벨이 실제로 고정되는 자리
 * (`--top-bar-h`)에 맞추고, 작은 화면의 달력이 목록을 밀어 냈으면 그만큼 아래다(`pushedBy`).
 * @param {HTMLElement} root
 * @returns {{ stops: number[], line: number, max: number }}  `line`은 줄을 맞추는 화면의 선, `max`는 스크롤 값의 끝
 */
function listSnapStops(root) {
  const scroller = document.scrollingElement ?? document.documentElement;
  const max = Math.max(scroller.scrollHeight - window.innerHeight, 0);
  const head = root.querySelector(".cal-week");
  const top = (head ? parseFloat(getComputedStyle(head).top) || 0 : barBottom()) + pushedBy();
  const line = top + (head?.getBoundingClientRect().height ?? 0);
  const y = window.scrollY;
  const reach = window.innerHeight;
  const stops = [0, max];
  // Sections and rows are in document order: skip the ones far above, stop at the first one far below.
  for (const section of root.querySelectorAll("section")) {
    const box = section.getBoundingClientRect();
    if (box.bottom < line - reach) continue;
    if (box.top > line + reach) break;
    stops.push(y + box.top - top);
    for (const li of section.querySelectorAll("li[data-date]")) {
      const at = li.getBoundingClientRect().top;
      if (at < line - reach) continue;
      if (at > line + reach) break;
      stops.push(y + at - line);
    }
  }
  return { stops: stops.map((s) => Math.min(Math.max(s, 0), max)), line, max };
}

/** 지금 목록의 이어 붙이기를 멈춘다 — 목록을 다시 그리거나 월간으로 갈 때. @type {(() => void) | null} */
let stopList = null;

/**
 * 위아래로 이어 붙이기 시작한다(ADR-038 §2). 아래쪽은 스크롤 중에도 더한다. 위쪽은 스크롤 고정이 있는 브라우저에서 스크롤 값이 0보다 클 때만 스크롤 중에 더하고, 그 밖에는 스크롤이
 * 멈추고 손을 뗀 뒤에 더한다. Safari 27 전의 iOS는 관성 스크롤 중에 스크롤 값을 바꾸면 관성이 끊기기 때문이다(WebKit 버그 187449). 먼 줄 내리기는
 * 어느 브라우저에서나 멈춘 뒤에 한다. 멈춘 뒤에는 맨 위 줄을 주소에 남긴다. 데스크톱에서 상단 바가 접히는 동안에는 맨 위 줄이 달라 보이지만, 스크롤 고정이
 * 프레임마다 스크롤 값을 고쳐 스크롤 이벤트가 이어지므로 멈춤 판단은 접힌 뒤 줄을 다시 맞춘 다음에 실행된다(`scrollToRow`).
 * @param {ListView} list
 * @returns {AbortSignal}  목록을 멈추면 풀린다
 */
function startListScroll(list) {
  const { root, above, below } = list;
  const listeners = new AbortController();
  let wantAbove = false;
  let touching = false;
  let moving = false;
  let lastScrollAt = 0;
  let timer = 0;
  let frame = 0;
  /** 라벨 그림자를 다음 프레임에 한 번만 잰다. */
  let markFrame = 0;
  /** 마지막 입력: "touch"(손가락), "step"(휠과 키보드), "drag"(마우스로 스크롤 막대 끌기 등)와 그때. @type {string | null} */
  let input = null;
  let inputAt = 0;
  /** 마지막 휠이나 키가 가리킨 쪽(아래 1, 위 -1). 모르면 0이고 그때는 스크롤 값으로 잰다(`listSnapOf`의 `known`). */
  let stepDir = 0;
  /** 독자가 입력으로 일으킨 스크롤이면 그 입력. 앱이 옮긴 스크롤은 null이라 멈춰도 맞추지 않는다(`snapTop`). @type {string | null} */
  let readerScroll = null;
  /**
   * 독자가 움직이기 전의 스크롤 값. 휠이나 키보드로 움직이기 전의 자리(`listSnapOf`의 `from`)로 쓴다. 앱이 옮긴 스크롤과 맞추고 난 자리를 적고,
   * 맞추는 스크롤이 가는 중이면 그 끝이다. 위쪽 줄을 더하거나 내려 스크롤 값이 바뀌면 함께 옮긴다(`shiftRest`). 휠 사건이 올 때의 값은 쓰지 않는다.
   * Chrome은 스크롤을 막지 않는 휠 처리기를 기다리지 않아, 그때는 이미 움직였을 수 있다.
   */
  let restY = window.scrollY;
  /** 맞추는 스크롤이 가는 값. 가는 동안의 스크롤 값은 `restY`에 적지 않는다. @type {number | null} */
  let snapTo = null;
  /** 맞추는 스크롤을 시작한 뒤 스크롤 사건이 왔는가. 오지 않았으면 스크롤 값이 움직이지 않은 것이라 이어 가지 않는다. */
  let snapScrolled = false;
  /** 직전 스크롤 사건의 스크롤 값. */
  let lastY = window.scrollY;
  /** 독자가 맞추는 스크롤을 도중에 끊었으면 끊기 직전의 스크롤 값. 움직인 쪽을 여기서 잰다(`listSnapOf`의 `toward`). @type {number | null} */
  let cutY = null;
  /** 마우스나 펜의 단추를 누르고 있는가. 스크롤 막대를 잡고 있는 동안에는 맞추지 않는다. */
  let pressing = false;
  /** 그린 뒤 독자가 스크롤한 적이 있는가. 월간 표의 제목 달은 그 뒤에만 보이는 달을 따른다(ADR-093 §1). */
  let readerMoved = false;
  /** 마지막 입력 뒤에 포커스를 받은 목록 안의 요소. 그 입력(Tab)이 옮긴 포커스다(`snapTop`). @type {Element | null} */
  let focusMoved = null;

  /** 콜백은 한 번 나온 뒤 경계가 계속 가까워도 다시 나오지 않으므로, 다시 관찰해 다음 프레임의 콜백을 받는다. @param {HTMLElement} edge */
  const observeAgain = (edge) => {
    observer.unobserve(edge);
    observer.observe(edge);
  };
  // 월간 표는 주마다 한 줄이라 두 주씩 더한다(ADR-093 §1)
  const weeks = list.kind === "weeks";
  const step = weeks ? WEEK_STEP_DAYS : LIST_STEP_DAYS;
  const addRows = weeks ? addWeekRows : addListRows;
  const growBelow = () => {
    const dates = listDatesAfter(list.last, step);
    if (!dates.length) {
      observer.unobserve(below);
      return;
    }
    addRows(list, dates, false);
    observeAgain(below);
  };
  const growAbove = () => {
    const dates = listDatesBefore(list.first, step);
    if (!dates.length) {
      observer.unobserve(above);
      return;
    }
    shiftRest(() => keepRowInPlace(root, () => addRows(list, dates, true)));
    observeAgain(above);
  };
  /**
   * 위쪽 줄을 더하거나 내리면 보던 줄은 그 자리에 있고 스크롤 값만 바뀐다(`keepRowInPlace`). 독자가 움직이기 전의 자리와 맞추는 중인 자리도 같은 만큼
   * 옮긴다. 옮기지 않으면 휠을 위로 돌리는 동안 위쪽 줄이 더해질 때 움직인 쪽을 아래로 잘못 보고 제자리로 돌아온다.
   * @template T
   * @param {() => T} change
   * @returns {T}
   */
  const shiftRest = (change) => {
    const before = window.scrollY;
    const result = change();
    const moved = window.scrollY - before;
    restY += moved;
    lastY += moved;
    if (snapTo !== null) {
      snapTo += moved;
      // 맞추는 스크롤을 시작한 바로 그 프레임에 줄이 더해지면, Chrome이 그 스크롤을 첫 스크롤 사건 전에 멈추고 `scrollend`부터 보낸다. 움직이지 않은
      // 스크롤로 보고 그만두지 않고 `snapTop`이 옮겨 둔 끝으로 이어 가게 한다
      if (moved) snapScrolled = true;
    }
    if (cutY !== null) cutY += moved;
    return result;
  };
  const stop = () => {
    listeners.abort();
    observer.disconnect();
    clearTimeout(timer);
    cancelAnimationFrame(frame);
    cancelAnimationFrame(markFrame);
    if (stopList === stop) stopList = null;
  };
  // 낡은 라우트가 남기면 새 화면의 주소를 덮어쓴다. 다른 화면으로 가는 동안에는 이 목록이 아직 문서에 남아 있을 수 있다.
  const savePosition = () => {
    if (!root.isConnected) {
      stop();
      return;
    }
    if (!list.isStale()) (weeks ? saveTopMonth : saveTopRow)(list);
  };
  /**
   * 독자가 스크롤을 멈추면 맨 위 줄을 고정된 주간 라벨 바로 아래에 맞춘다(ADR-060 §2 「스크롤이 멈추면」). 줄이 라벨에 반쯤 가린 채 남으면 보이는
   * 날짜와 달력이 고른 날(맨 위 줄)이 어긋나 보인다(사용자 보고 2026-11-29). 앱이 옮긴 스크롤(날짜의 줄로 가기, 위쪽 줄을 더한 뒤의 고침)은 이미
   * 맞춘 자리라 건드리지 않는다. 키보드로 옮긴 포커스가 맞추면서 화면 밖으로 나가게 되면 맞추지 않는다(WCAG 2.4.7). Tab으로 포커스를 옮긴 줄이
   * 화면 밖에 남았으면 그 줄에 맞춘다.
   * @returns {boolean}  맞추는 스크롤을 시작했거나 달력이 움직이기를 마치기를 기다리면 true. 멈춘 뒤의 나머지 일은 그 뒤로 미룬다
   */
  const snapTop = () => {
    if (!root.isConnected || list.isStale()) return false;
    const kind = readerScroll;
    // 작은 화면의 달력이 화면을 밀어 내는 중이거나, `scrollend`가 없는 브라우저(Safari 26.2 전)에서 손가락으로 민 관성이 아직 남았을 수 있으면
    // 기다린다. 관성의 끝자락은 스크롤 사건이 띄엄띄엄 와서 200ms만 없어도 멈춘 것으로 보이는데, 그 iOS는 관성 중에 스크롤 값을 바꾸면 관성이
    // 끊긴다(WebKit 버그 187449). 그래서 손가락 스크롤은 사건이 LIST_MOVING_LIMIT_MS 동안 없을 때 맞춘다
    if (kind && (pushMoving() || (kind === "touch" && !HAS_SCROLLEND && performance.now() - lastScrollAt < LIST_MOVING_LIMIT_MS))) {
      armSettle();
      return true;
    }
    if (kind === "drag" && pressing) return false;   // 단추를 놓으면 다시 온다
    readerScroll = null;
    const pending = snapTo;
    snapTo = null;
    const from = kind === "step" ? restY : null;
    const toward = kind === "step" ? cutY ?? restY : null;
    cutY = null;
    const y = window.scrollY;
    restY = y;
    const { stops, line, max } = listSnapStops(root);
    if (y < 0 || y > max + LIST_SNAP_SLACK_PX) return false;   // iOS에서 끝을 지나 튕기는 중
    /** @type {number | null} */
    let target = null;
    if (kind) {
      input = null;   // 이 입력은 여기서 다 썼다. 맞추는 스크롤은 독자의 스크롤이 아니다
      target = listSnapOf(stops, y, from, toward, kind === "step" ? stepDir : 0);
      stepDir = 0;
    } else if (pending !== null) {
      // 맞추는 스크롤이 끝까지 가지 못했다. 가는 동안 위쪽 줄이 더해지면 Chrome이 그 스크롤을 멈춘다. 옮겨 둔 끝(`shiftRest`)으로 이어 간다
      const end = Math.min(Math.max(pending, 0), max);
      if (snapScrolled && Math.abs(end - y) > LIST_SNAP_SLACK_PX) target = end;
    }
    // Tab이 옮긴 포커스는 그 키의 스크롤이 멈춘 때에만 쓰고 지운다. 그 스크롤이 시작하기 전에 앞서 걸어 둔 멈춤 판단이 먼저 오면(독자의 스크롤이 아닌
    // 때) 여기서 지우지 않는다. 지우면 뒤에 오는 Tab의 스크롤이 멈춘 때 포커스 받은 줄을 맞추지 못했다(느린 기기에서 열 번에 한 번쯤)
    const moved = kind === "step" ? focusMoved : null;
    if (kind === "step") focusMoved = null;
    const active = document.activeElement;
    const focused = active instanceof HTMLElement && root.contains(active) ? active : null;
    const box = focused?.getBoundingClientRect() ?? null;
    /** @param {number} shift */
    const seen = (shift) => !!box && box.top - shift >= line - LIST_SNAP_SLACK_PX && box.bottom - shift <= window.innerHeight + LIST_SNAP_SLACK_PX;
    // Tab으로 옮긴 포커스를 보이게 하는 브라우저의 스크롤이 그 줄까지 가기 전에 멈췄다. 먼 줄로 가는 부드러운 스크롤은 도중에 위쪽 줄이 더해지면
    // Chrome이 멈춘다. 포커스 받은 줄이 화면 밖에 남으므로 그 줄을 라벨 바로 아래에 맞춘다(WCAG 2.4.7, known-issues §56)
    const row = focused && moved === focused ? focused.closest("li[data-date]") : null;
    if (kind === "step" && row && !seen(0)) target = Math.min(Math.max(y + row.getBoundingClientRect().top - line, 0), max);
    if (target === null) return false;
    if (seen(0) && !seen(target - y)) return false;
    restY = target;
    snapTo = target;
    snapScrolled = false;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    window.scrollTo({ top: target, behavior: reduce ? "instant" : "smooth" });
    // 스크롤 값이 움직이지 않으면(잰 끝과 실제 끝이 다르면) 스크롤 사건도 `scrollend`도 오지 않는다. 멈춘 뒤의 일을 그대로 두지 않게 다시 잰다
    armSettle();
    return true;
  };
  const settled = () => {
    if (!root.isConnected) {
      stop();
      return;
    }
    if (touching) return;   // 손을 떼면 다시 잰다
    // 관성 스크롤의 끝자락은 스크롤 이벤트가 띄엄띄엄 와서 타이머만으로는 멈춘 것으로 잘못 볼 수 있다. `scrollend`가 있으면 그것을 기다린다.
    // 오지 않는 경우에 대비해, 스크롤 이벤트가 LIST_MOVING_LIMIT_MS 동안 없으면 멈춘 것으로 본다.
    if (moving && performance.now() - lastScrollAt < LIST_MOVING_LIMIT_MS) {
      armSettle();
      return;
    }
    moving = false;
    if (snapTop()) return;   // 맞추는 스크롤이 멈추면 다시 온다
    if (wantAbove) {
      wantAbove = false;
      growAbove();
    }
    if (shiftRest(() => trimList(list))) {
      // 범위 끝에서 관찰을 멈췄을 수 있다. 이미 관찰 중이면 아무 일도 없다.
      observer.observe(above);
      observer.observe(below);
    }
    savePosition();
  };
  const armSettle = () => {
    clearTimeout(timer);
    timer = window.setTimeout(settled, LIST_SETTLE_MS);
  };
  const observer = new IntersectionObserver((entries) => {
    // 다른 화면으로 가면 경계가 문서에서 빠져 콜백이 나온다. 여기서 정리한다.
    if (!root.isConnected) {
      stop();
      return;
    }
    for (const entry of entries) {
      if (entry.target === below) {
        if (entry.isIntersecting) growBelow();
      } else if (!entry.isIntersecting) {
        wantAbove = false;
      } else if (SCROLL_ANCHORING && window.scrollY > 0) {
        growAbove();
      } else {
        // 스크롤 값이 0 이하(맨 위, iOS에서 맨 위를 지나 튕기는 중)면 브라우저가 줄을 지키지 않아 코드가 스크롤 값을 고친다. 움직이는 중에 고치면
        // iOS가 고정 위치의 상단 바와 탭 바를 화면에서 떼어 내용과 함께 움직이므로(iOS 27.2, 2026-11-26) 멈춘 뒤로 미룬다
        wantAbove = true;
        armSettle();
      }
    }
  }, { rootMargin: `${LIST_EDGE_MARGIN_PX}px 0px` });

  const { signal } = listeners;
  window.addEventListener("scroll", () => {
    if (!root.isConnected) {
      stop();
      return;
    }
    if (HAS_SCROLLEND) moving = true;
    lastScrollAt = performance.now();
    if (snapTo !== null) snapScrolled = true;
    if (input && (touching || (input === "drag" && pressing) || lastScrollAt - inputAt < LIST_INPUT_MS)) {
      if (!readerScroll && snapTo !== null) cutY = lastY;   // 맞추는 스크롤을 끊었다
      readerScroll = input;
      readerMoved = true;
    } else if (!readerScroll && snapTo === null) restY = window.scrollY;   // 앱이 옮긴 스크롤
    lastY = window.scrollY;
    armSettle();
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      if (root.isConnected) {
        holdForWidth();   // 상단 바의 달을 고르기 전에. 폭이 바뀐 뒤 resize보다 먼저 온 프레임이면 여기서 되살린다
        // 월간 표의 제목 달은 독자가 스크롤한 뒤에만 따라간다. 처음 그린 자리(주소의 달 1일이 있는 주)에서는 다음 달이 더 많이 보여도 주소의 달이다.
        // 그러지 않으면 높은 화면에서 ‹로 앞 달을 열어도 곧 다음 달로 돌아가 앞으로 갈 수 없다(요구사항 리뷰 2026-12-23)
        if (!weeks) followTopMonth(list);
        else if (readerMoved) followVisibleMonth(list);
        markStuckWeek(root);
      }
    });
  }, { passive: true, signal });
  // 스크롤하지 않아도 라벨의 고정 상태가 바뀌는 때(같은 자리로 다시 그리기, 화면 크기나 상단 바 높이의 변화)에도 잰다.
  // 다시 그린 목록은 scrollUnderBar가 다음 프레임에 한 번 더 자리를 잡으므로, 그 뒤의 프레임에서 잰다.
  const markNextFrame = () => {
    markFrame ||= requestAnimationFrame(() => {
      markFrame = 0;
      if (root.isConnected) markStuckWeek(root);
    });
  };
  markNextFrame();
  // 창 폭이 바뀌면(화면 돌리기, 창 크기) 줄바꿈이 달라져 위쪽 줄의 높이가 바뀌는데, 브라우저의 스크롤 고정은 이 변화를 지키지 않는다(Chromium은
  // 조상의 폭이 바뀌면 고정을 끈다, Safari는 스크롤 고정이 없다). 스크롤 값이 그대로라 보던 줄이 밀리고, 다음 스크롤 사건에서 상단 바의 달과 주소가
  // 밀린 줄을 따라간다. 폭이 바뀌기 전의 맨 위 줄의 자리를 늘 잡아 두었다가(`holdTopRow`) 폭이 바뀌면 되살린다(known-issues §131). 사양을 따르는
  // 브라우저는 resize를 같은 프레임의 스크롤 프레임보다 먼저 보내지만, 이 차례에 기대지 않도록 잡아 두는 쪽(`holdForWidth`)이 먼저 폭을 본다
  /** @type {(() => void) | null} */
  let widthHold = null;
  let heldWidth = window.innerWidth;
  const holdForWidth = () => {
    if (window.innerWidth !== heldWidth && widthHold) shiftRest(widthHold);
    widthHold = root.isConnected && !list.isStale() ? holdTopRow(root) : null;
    heldWidth = window.innerWidth;
  };
  holdForWidth();
  window.addEventListener("resize", () => {
    holdForWidth();
    markNextFrame();
  }, { passive: true, signal });
  // 창 크기는 그대로이고 상단 바만 높아지거나 낮아지는 때(이어 읽기 배너, 글자 크기). 목록을 멈추면(`stop`) 함께 멈춘다
  onBarResize(markNextFrame, { signal });
  window.addEventListener("scrollend", () => {
    moving = false;
    // 손을 뗀 뒤 멈췄으면 기다리지 않고 맞춘다. 맞추는 스크롤의 스크롤 이벤트가 멈춤 판단을 다시 시작한다
    if (!touching && snapTop()) return;
    armSettle();
  }, { passive: true, signal });
  /** @param {string} kind */
  const noteInput = (kind) => {
    input = kind;
    inputAt = performance.now();
    focusMoved = null;
  };
  // 키(Tab)가 옮긴 포커스는 keydown 뒤에 온다. 그 뒤의 스크롤은 브라우저가 포커스 받은 요소를 보이게 하는 스크롤이다
  document.addEventListener("focusin", (e) => {
    if (e.target instanceof Element && root.contains(e.target)) focusMoved = e.target;
  }, { signal });
  window.addEventListener("wheel", (e) => {
    if (!e.deltaY || e.ctrlKey) return;   // ctrl과 함께 돌리면 확대다
    noteInput("step");
    stepDir = Math.sign(e.deltaY);
  }, { passive: true, signal });
  window.addEventListener("keydown", (e) => {
    noteInput("step");
    stepDir = keyMayScroll(e) ? keyScrollDir(e) : 0;
  }, { passive: true, signal });
  window.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "touch") return;   // 손가락은 touchstart가 맡는다
    noteInput("drag");
    pressing = true;
  }, { passive: true, signal });
  /** 단추를 놓았다. 스크롤 막대를 끌다 놓은 뒤에는 pointerup이 오지 않는 브라우저가 있어, 단추 없이 움직여도 놓은 것으로 본다. @param {PointerEvent} e */
  const unpress = (e) => {
    if (!pressing || (e.type === "pointermove" && e.buttons)) return;
    pressing = false;
    if (readerScroll === "drag") armSettle();
  };
  window.addEventListener("pointerup", unpress, { passive: true, signal });
  window.addEventListener("pointercancel", unpress, { passive: true, signal });
  window.addEventListener("pointermove", unpress, { passive: true, signal });
  /** 손가락 하나를 떼도 이벤트가 나온다. 남은 손가락이 있으면 계속 기다린다. @param {TouchEvent} e */
  const release = (e) => {
    touching = e.touches.length > 0;
    if (!touching) armSettle();
  };
  window.addEventListener("touchstart", () => {
    touching = true;
    noteInput("touch");
    // 맞추는 스크롤은 손가락이 멈춘다. 멈춘 자리는 줄 사이일 수 있어, 스크롤 사건이 더 오지 않아도 손을 떼면 가장 가까운 자리로 다시 맞춘다
    if (snapTo !== null) readerScroll = "touch";
    snapTo = null;
  }, { passive: true, signal });
  window.addEventListener("touchend", release, { passive: true, signal });
  window.addEventListener("touchcancel", release, { passive: true, signal });
  // 스크롤이 멈추기 전에 누르거나, 화면을 떠나거나, 동기화로 받은 설정이 다시 그려도 남긴다. 캡처 단계라 링크가 주소를 옮기기 전에 지금 항목에 적는다.
  window.addEventListener("click", savePosition, { capture: true, signal });
  window.addEventListener("pagehide", savePosition, { signal });
  document.addEventListener("visibilitychange", savePosition, { signal });
  window.addEventListener("route:before-redraw", savePosition, { signal });
  // 글자 크기만 바뀌면(다른 기기에서 동기화한 글자 크기) 목록을 다시 그리지 않는다. 바뀌기 전의 맨 위 줄을 같은 자리에 둔다(settings-ui.js `applyFontSize`)
  /** @type {(() => void) | null} */
  let fontHold = null;
  window.addEventListener("font-size:before-change", () => {
    fontHold = root.isConnected && !list.isStale() ? holdTopRow(root) : null;
  }, { signal });
  window.addEventListener("font-size:change", () => {
    const hold = fontHold;
    fontHold = null;
    if (hold) shiftRest(hold);
    holdForWidth();
  }, { signal });
  observer.observe(above);
  observer.observe(below);
  stopList = stop;
  return signal;
}

/**
 * Commit the list view — synchronous, called only after both bundles are loaded and the route is still current.
 * @param {ListMonth} month  주소의 날짜가 있는 달
 * @param {string} anchor  "YYYY-MM-DD" — 상단 바 바로 아래에 둘 줄
 * @param {string} today  "YYYY-MM-DD"
 * @param {(date: string) => ListRow | null} rowOf
 * @param {() => boolean} isStale
 */
function commitList(month, anchor, today, rowOf, isStale) {
  stopList?.();
  commitLiturgicalTitle("calendar");   // 문서 제목(views.js)
  commitMonthBar(month, "list");
  drawList(anchor, today, rowOf, isStale);
  announce(listTitleOf(month));
  // 전례독서의 오른쪽 단추나 공유한 주소로 오늘 날짜의 줄을 열어도 오늘 줄의 주소로 맞춘다(ADR-038 §2)
  const path = listPathOf(anchor, today);
  if (location.pathname !== path) replaceListAddress(path);
}

/**
 * 목록을 그 날짜의 줄이 맨 위에 오게 새로 그리고 이어 붙이기를 시작한다. 상단 바와 주소는 부르는 쪽이 맞춘다(`commitList`, `showDateInList`).
 * @param {string} anchor  "YYYY-MM-DD" — 상단 바 바로 아래에 둘 줄
 * @param {string} today  "YYYY-MM-DD"
 * @param {(date: string) => ListRow | null} rowOf
 * @param {() => boolean} isStale
 * @returns {ListView}
 */
function drawList(anchor, today, rowOf, isStale) {
  stopList?.();
  clearNode($app);
  document.documentElement.classList.add(CAL_SCROLL_CLASS);   // clearNode가 뗀 것을 다시 붙인다. 줄에 맞추는 스크롤과 포커스보다 먼저다
  const root = el("div", { className: "calendar cal-list" });
  const above = el("div", { "aria-hidden": "true" });
  const below = el("div", { "aria-hidden": "true" });
  root.append(above, below);
  $app.appendChild(root);
  const dates = [...listDatesBefore(anchor, LIST_DAYS_BEFORE), anchor, ...listDatesAfter(anchor, LIST_DAYS_AFTER)];
  /** @type {ListView} */
  const list = { kind: /** @type {const} */ ("list"), root, above, below, first: dates[0], last: anchor, month: anchor.slice(0, 7), today, top: anchor, rowOf, isStale };
  addListRows(list, dates, false);
  activeList = list;
  scrollToRow(anchor);
  startListScroll(list);
  return list;
}

/** 읽은 표시를 그리는 읽기 기록(ADR-103 §4). 저장소의 문서를 줄마다 풀지 않게, 화면을 그릴 때와 `refreshReadMarks`가 한 번 받아 둔다. @type {import("../types.js").ReadingRecord} */
let readingNow = {};
function takeReading() { readingNow = window.syncStoreV2?.loadReading() ?? {}; }
/** 그날 읽은 기도 가운데 목록에 줄이 있는 것(감사성찬례, 아침기도, 저녁기도). @param {string} date */
function readOn(date) {
  const read = /** @type {string[]} */ (officesOn(readingNow, date));
  return DOT_OFFICES.filter((office) => read.includes(office));
}

/**
 * 캘린더를 보는 동안 읽은 날의 기록이 바뀌면(다른 기기에서 동기화, 같은 기기의 다른 탭) 표시가 달라진 줄의 장절과 링크 이름만 바꾼다. 읽은 표시의
 * 자리는 늘 비워 두므로 줄의 높이가 그대로이고 스크롤이 움직이지 않는다. 월간 표는 미리 보기를 열 때 `readingNow`를 읽는다.
 */
function refreshReadMarks() {
  const list = activeList;
  if (!list?.root.isConnected) return;
  takeReading();
  if (list.kind !== "list") return;
  for (const li of /** @type {NodeListOf<HTMLElement>} */ (list.root.querySelectorAll("li[data-date]"))) {
    const date = /** @type {string} */ (li.dataset.date);
    if (li.dataset.read === readOn(date).join(" ")) continue;
    const row = list.rowOf(date);
    const link = li.querySelector(":scope > a.cal-row");
    if (!row || !link) continue;
    li.dataset.read = row.read;
    link.setAttribute("aria-label", row.label);
    link.querySelector(".cal-row-readings")?.replaceWith(buildRowReadings(row.readings));
  }
}
window.calendarMarks = { refresh: refreshReadMarks };
// 읽기 기록은 동기화 문서(`bible-bookmarks-v2`)에 있다. 키가 null이면 저장소를 비운 것이다
window.addEventListener("storage", (e) => { if (e.key === null || e.key === "bible-bookmarks-v2") refreshReadMarks(); });
// 뒤로-앞으로 캐시에서 되살린 페이지는 그동안의 storage 이벤트를 받지 못했다
window.addEventListener("pageshow", (e) => { if (e.persisted) refreshReadMarks(); });

/**
 * 그날의 목록 줄을 만드는 함수(ADR-060 §2). 목록과 월간 표(칸의 독서와 미리 보기, ADR-093 §2, §3)가 같이 쓴다. 캘린더 묶음과 독서 묶음을 받은 뒤에 부른다.
 * @param {string} today  "YYYY-MM-DD"
 * @returns {(date: string) => ListRow | null}
 */
function listRowOn(today) {
  takeReading();
  return (date) => {
    const resolved = resolveDate(date);
    const m = resolved && lectionaryModelOf(resolved, { obs: null, track: null, set: null, collect: null });
    if (!m) return null;
    const sundayDate = addDays(date, -dayOfWeek(date));
    const resolveIn = (/** @type {string | null} */ d) => (d === date ? resolved : (d !== null && isComputableDate(d) ? resolveDate(d) : null));
    const sundayOf = () => resolveIn(sundayDate);
    const mondayOf = () => resolveIn(sundayDate !== null ? addDays(sundayDate, 1) : null);
    // 그날 따로 드리는 다른 감사성찬례는 그 전례일을 처음 연 화면의 독서다(ADR-060 §2). 12.25와 성 토요일에만 있다
    const more = otherEucharistIdsOf(m).flatMap((obs) => lectionaryModelOf(resolved, { obs, track: null, set: null, collect: null }) || []);
    // 줄을 더할 때마다 다시 본다. 처음에 받지 못한 표를 뒤에서 받았으면 그 뒤에 더하는 줄부터 싣는다
    return listRowOf(m, today, weekLabelOf(resolved, sundayOf, mondayOf), isOfficeLoaded() ? findOffice(date) : null, more, readOn(date));
  };
}

/**
 * 큰 화면의 월간 표를 그 달 1일이 있는 주(「오늘」로 열었으면 오늘이 있는 주)가 요일 머리 바로 아래에 오게 새로 그리고 이어 붙이기를 시작한다(ADR-093 §1). 목록과 같은 스크롤 장치다
 * (`startListScroll`). 상단 바의 달은 화면에 가장 많이 보이는 달을 따르고, 스크롤이 멈추면 그 달을 주소에 남긴다.
 * @param {CalendarMonth} model  주소의 달
 * @param {string} today  "YYYY-MM-DD"
 * @param {(date: string) => ListRow | null} rowOf  독서 묶음을 받지 못했으면 늘 null이다
 * @param {() => boolean} isStale
 * @param {boolean} atToday  오늘이 있는 주를 맨 위에 두는가
 */
function commitWeeks(model, today, rowOf, isStale, atToday) {
  stopList?.();
  commitLiturgicalTitle("calendar");   // 문서 제목(views.js)
  commitMonthBar(model, "month");
  clearNode($app);
  const key = `${String(model.year).padStart(4, "0")}-${String(model.month).padStart(2, "0")}`;
  document.documentElement.classList.add(CAL_SCROLL_CLASS);   // 목록과 같다(`drawList`)
  const root = el("div", { className: "calendar cal-weeks" });
  const above = el("div", { "aria-hidden": "true" });
  const below = el("div", { "aria-hidden": "true" });
  // 요일 머리는 상단 바 아래에 고정된다(목록의 주간 라벨과 같은 `.cal-week`). 칸의 링크 이름에 요일이 있어 스크린 리더에는 숨긴다
  const head = el("div", { className: "cal-week cal-weekdays", "aria-hidden": "true" });
  for (const w of WEEKDAY_KO) head.appendChild(el("span", {}, w));
  const section = el("section", { className: "cal-grid", "aria-label": `${PAGE_TITLE} 월간 표` },
    head, el("ul", { className: "cal-week-rows", role: "list" }));
  root.append(above, section, below);
  $app.appendChild(root);
  const first = toKey(model.year, model.month, 1);
  // 뒤로 가기와 새로 고침은 떠날 때의 맨 위 주로 돌아온다(`saveTopMonth`가 이 기록에 남긴다). 주소의 달에서 여섯 주 안일 때만 믿는다
  const kept = history.state && typeof history.state === "object" ? /** @type {Record<string, unknown>} */ (history.state).calWeek : null;
  const firstSunday = gridDate(first, -dayOfWeek(first));
  const near = typeof kept === "string" && isComputableDate(kept) && dayOfWeek(kept) === 0
    && [-6, -5, -4, -3, -2, -1, 0, 1, 2, 3, 4, 5, 6].some((w) => addDays(firstSunday, w * 7) === kept);
  const todayWeek = gridDate(today, -dayOfWeek(today));
  // 스크롤이 멈추기 전에 떠나도 새로 고침과 앞으로 가기가 이 주로 돌아온다
  if (atToday) history.replaceState({ ...(history.state && typeof history.state === "object" ? history.state : {}), calWeek: todayWeek }, "");
  const anchor = atToday ? todayWeek : near ? /** @type {string} */ (kept) : firstSunday;
  // 높은 화면에서도 그 주를 요일 머리 바로 아래에 둘 수 있게 화면 높이만큼(주 하나를 짧게 약 90px로 잡는다) 더 그린다
  const after = Math.max(WEEK_DAYS_AFTER, (Math.ceil(window.innerHeight / 90) + 2) * 7 - 1);
  const dates = [...listDatesBefore(anchor, WEEK_DAYS_BEFORE), ...(isComputableDate(anchor) ? [anchor] : []), ...listDatesAfter(anchor, after)];
  /** @type {ListView} */
  const list = {
    kind: "weeks", root, above, below, first: dates[0], last: dates[dates.length - 1], month: key, today, top: key, rowOf, isStale,
    weekOf: (sunday) => buildWeek(sunday, today, resolveDate, rowOf),
  };
  addWeekRows(list, dates, false);
  activeList = list;
  scrollToRow(anchor);
  attachPeek(list, startListScroll(list));
  // 표를 좌우로 쓸어넘기면 상단 바의 ‹ ›와 같은 주소로 간다(ADR-038 §2 「구현」). 제목의 달에서 옮긴다. 계산 범위의 끝에서는 ‹ ›처럼 옮기지 않는다
  onSwipeStep(root, (dir) => {
    const p = /** @type {{ y: number, m: number, d: number }} */ (parseDate(`${list.month}-01`));
    const href = monthStepPath(p.y, p.m, dir < 0 ? -1 : 1, todayKey(new Date()));
    if (href) window.navigate(href);
  });
  announceMonth(model);
}

/**
 * /calendar/list[/YYYY-MM-DD](ADR-038 §2 「목록 보기」). 줄의 글이 전례독서와 같아야 해서 독서 묶음도 받는다 — 월간은 받지 않는다.
 * @param {string | null} param  주소의 날짜 — null 이면 오늘
 * @param {string} today  "YYYY-MM-DD"
 * @param {() => boolean} isStale
 * @returns {Promise<string>}
 */
async function renderListView(param, today, isStale) {
  const anchor = param ?? today;
  const target = parseDate(anchor);
  if (!target || !isComputableDate(anchor)) {
    return renderLiturgicalFailure("calendar", {
      message: "잘못된 날짜입니다",
      subtitle: `주소는 /calendar/list/YYYY-MM-DD 형식이어야 합니다(${MIN_YEAR}년 ~ ${MAX_YEAR}년). ‘${THIS_MONTH_LABEL}’를 눌러 주세요.`,
      action: "this-month",
    });
  }
  try {
    // 성무일과 독서 표는 감사성찬례 독서 묶음과 함께 받는다. 그 표만 받지 못하면 줄에서 아침기도와 저녁기도만 뺀다(ADR-056 §5). 개편 전에
    // 오프라인 저장을 마친 기기에는 이 표가 없어, 실패로 두면 통신 없이 열리던 목록이 열리지 않는다
    await Promise.all([preloadCalendar(), preloadLectionary(), preloadOffice().catch((err) => { console.error(err); return null; })]);
  } catch (err) {
    if (isStale()) return PAGE_TITLE;
    console.error(err);
    return renderLiturgicalLoadFailure("calendar");
  }
  if (isStale()) return PAGE_TITLE;
  const month = listMonthOf(target.y, target.m, today);
  commitList(month, anchor, today, listRowOn(today), isStale);
  window.tabHistory?.rememberCalendarView();
  return listTitleOf(month);
}

/**
 * Full-screen calendar view for /calendar[/YYYY-MM] and /calendar/list[/YYYY-MM-DD] (ADR-038 §2). Returns the page title for the router's page meta.
 * Data-first: nothing touches #app until the calendar bundle is loaded and the route is still the current one (ADR-031 guard).
 * @param {CalendarRoute} parsed
 * @returns {Promise<string>}
 */
async function renderCalendarView(parsed) {
  const routeSeq = window.routeSeq;   // 한 번 잡아 둔다 — 클로저 안에서도 타입이 좁혀지게
  const entrySeq = typeof routeSeq === "function" ? routeSeq() : null;
  const isStale = () => entrySeq !== null && typeof routeSeq === "function" && routeSeq() !== entrySeq;

  const today = todayKey(new Date());
  if (parsed.mode === "list") return renderListView(parsed.date, today, isStale);
  const target = parsed.month === null ? parseMonthParam(today.slice(0, 7)) : parseMonthParam(parsed.month);
  // 작은 화면의 캘린더는 목록 하나다(ADR-058 §1). `/calendar`는 오늘 줄, `/calendar/YYYY-MM`은 그 달 1일의 줄이고, 주소는 그 줄의 목록 주소가 된다
  if (target && isSmallLayout()) return renderListView(parsed.month === null ? null : toKey(target.y, target.m, 1), today, isStale);
  if (!target) {
    // 전체 화면 실패(DESIGN.md §6) — 다음 행동은 「이번 달 캘린더」(다른 화면으로 가므로 링크)
    return renderLiturgicalFailure("calendar", {
      message: "잘못된 날짜입니다",
      subtitle: `주소는 /calendar/YYYY-MM 형식이어야 합니다(${MIN_YEAR}년 ~ ${MAX_YEAR}년). ‘${THIS_MONTH_LABEL}’를 눌러 주세요.`,
      action: "this-month",
    });
  }
  // 칸의 독서와 미리 보기에 감사성찬례 독서 묶음과 성무일과 독서 표를 함께 받는다(ADR-093 §1). 둘은 받지 못해도 그것 없이 그린다
  const readings = preloadLectionary().then(() => true, (err) => { console.error(err); return false; });
  const office = preloadOffice().catch((err) => { console.error(err); return null; });
  try {
    await preloadCalendar();
  } catch (err) {
    // 교회력 자료를 받지 못했다(오프라인 · 캐시 없음) — 낡은 요청이면 조용히 끝낸다(route() 가 새 화면을 그리고 있다).
    // 화면 모듈을 받지 못했을 때와 같은 실패 화면이다 — 「다시 불러오기」가 실패한 그 달을 다시 연다.
    if (isStale()) return PAGE_TITLE;
    console.error(err);
    return renderLiturgicalLoadFailure("calendar");
  }
  const [hasReadings] = await Promise.all([readings, office]);
  if (isStale()) return PAGE_TITLE;
  // 자료를 받는 사이 창이 작은 화면이 되었을 수 있다
  if (isSmallLayout()) return renderListView(parsed.month === null ? null : toKey(target.y, target.m, 1), today, isStale);
  const model = monthBarOf(target.y, target.m, today);
  commitWeeks(model, today, hasReadings ? listRowOn(today) : () => null, isStale, entrySeq !== null && entrySeq === todayWeekSeq);
  window.tabHistory?.rememberCalendarView();   // 제대로 그린 보기만 기억한다 — 위의 실패 화면은 남지 않는다(ADR-038 §1)
  return `${model.title} ${PAGE_TITLE}`;
}

/**
 * 앱 화면이 작은 화면과 큰 화면의 경계를 넘으면(iPad에서 창을 나눌 때) 열린 패널을 닫고 그 레이아웃의 캘린더로 바꾼다(ADR-058 §1). 목록은 두 레이아웃에
 * 있으므로 상단 바의 줄만 다시 그려 보던 줄이 그대로다. 월간은 작은 화면에 없으므로 라우터가 목록으로 다시 그린다. 포커스는 같은 단추로
 * 돌려주고, 그 레이아웃에 없는 단추였으면 날짜 고르기 단추로 간다(WCAG 2.4.3). 패널을 먼저 닫는 것은 route()가 닫으면 닫는 움직임이 시작되기 때문이다.
 * 설정처럼 다른 창이 열려 있으면 route()가 그 창을 닫으므로, 창이 닫힌 뒤에 다시 그린다.
 */
function onLayoutChange() {
  const wasOpen = !!picker?.overlay.isOpen;
  layoutSwitching = true;
  picker?.overlay.close();
  layoutSwitching = false;
  // 전례독서의 줄은 lectionary.js가 먼저 다시 그려, 패널을 연 단추가 이미 문서에 없다. 새 단추로 포커스를 돌려준다
  if (wasOpen && !pickerState?.trigger.isConnected) {
    focusInPicker(/** @type {HTMLElement | null} */ (_$("page-title").querySelector(".cal-picker-trigger")));
  }
  const here = window.parsePath?.();
  if (here?.view !== "calendar") return;
  if (!activeList?.root.isConnected || here.mode !== "list") {
    window.appOverlay.whenNoOverlayOpen(() => { void redrawForLayout(); });
    return;
  }
  const spot = layoutFocusSpot();
  const p = /** @type {{ y: number, m: number, d: number }} */ (parseDate(`${activeList.month}-01`));
  commitMonthBar(listMonthOf(p.y, p.m, activeList.today), "list");
  restoreFocusSpot(spot, null);
}

/**
 * 레이아웃이 바뀌기 전의 포커스 자리. 작은 화면에는 보기 전환 단추가 없다. 월간 칸처럼 돌려줄 자리(`data-focus-key`)가 없는 요소에 있었으면
 * 다시 그린 뒤 날짜 고르기 단추로 간다(WCAG 2.4.3).
 */
function layoutFocusSpot() {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement) || active === document.body) return null;
  // 새 단추는 전의 단추에 포커스 테두리가 있었을 때만 그린다. 누르거나 탭하면 테두리가 없고, 창 크기가 바뀐 것은 입력이 아니다
  const pointer = !active.matches(":focus-visible");
  const spot = focusSpotOf(active, new Event("resize"), null);
  if (spot) return { ...spot, fallback: spot.fallback ?? DATE_PICKER_FOCUS_KEY, pointer };
  if (!$app.contains(active) && !_$("page-title").contains(active)) return null;
  return { key: DATE_PICKER_FOCUS_KEY, fallback: null, y: window.scrollY, top: 0, offset: null, pointer };
}

/**
 * 지금 레이아웃의 캘린더로 다시 그린다. 다른 창이 닫히기를 기다리는 동안 다른 화면으로 갔으면 그리지 않는다. 읽는 분이 화면을 연 것이
 * 아니므로 방문은 보내지 않는다(ADR-038 §2).
 */
async function redrawForLayout() {
  if (window.parsePath?.().view !== "calendar") return;
  const spot = layoutFocusSpot();
  await window.route?.({ pageView: false });
  restoreFocusSpot(spot, null);
}
if (typeof window.matchMedia === "function") {
  window.matchMedia(LARGE_LAYOUT_QUERY).addEventListener("change", onLayoutChange);
}

// 전례독서 화면은 이 모듈을 부팅 때 받지 않고 날짜를 누를 때 불러와 패널을 연다(lectionary.js `openDatePicker`, 보기 "lectionary")
/**
 * 홈 히어로의 전례일(ADR-090 §5): 이름은 월간 칸과 같은 후보(`cellCandidateOf`)의 짧은 이름이고, 칸이 비는 평일은 그날의 평일 이름이다(「연중 28주
 * 금요일」). 칸의 줄임(「연중32주」)은 쓰지 않는다. 색은 월간 칸의 점과 같은 그날의 색이다(`calendarColorsOf`). 교회력 묶음을 받지 못하면 오류로
 * 끝나고, 계산 범위 밖의 날은 null이다.
 * @param {string} date  "YYYY-MM-DD"
 * @returns {Promise<{ name: string, colors: Array<{ code: string, name: string }> } | null>}
 */
async function heroDayOf(date) {
  await preloadCalendar();
  const resolved = resolveDate(date);
  if (!resolved) return null;
  const cell = cellCandidateOf(resolved);
  const day = calendarDay(date, resolved);
  const name = cell ? (EUCHARIST_ORDER.includes(cell.observance.id) ? EUCHARIST_FEAST_NAME : shortName(cell.observance.name)) : day.plainName?.name ?? "";
  return { name, colors: day.colors.map((c) => ({ code: c.code, name: COLOR_LABEL[c.code] || c.code })) };
}

export { renderCalendarView, calendarDay, openCalendarPicker, heroDayOf };
