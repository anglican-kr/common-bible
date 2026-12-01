// @ts-check
"use strict";

// Liturgical calendar engine (ADR-037 §6). Leaf module: no imports, no DOM.
// Two-phase API — callers await preloadCalendar()/preloadLectionary() once,
// then the resolve/find functions are synchronous and pure over the loaded
// tables. See docs/design/liturgical-engine.md §3.4 for why.
//
// Three marker blocks, each sliced by the vm test harness (design §3.3):
//   LITURGICAL_CORE    — A1-a: date arithmetic, computus, rule evaluation, season
//                        spans, ordinal weeks, cycles, lunar lookup, period axis.
//   LITURGICAL_LOOKUP  — A1-b: table indexes, grid coordinate, candidate assembly,
//                        fallback matching, readings/collects lookup. B1: precedence
//                        ladder, official + reclassification, colour, fast days, and the
//                        yearly transfer pass (design §6.5). Pure — every function takes
//                        the index it reads as an argument; the only module state it
//                        touches is the transfer-pass cache and the activation set.
//   LITURGICAL_PRELOAD — fetch + promise-cached preload and the public wrappers
//                        that read module state.
//
// 모든 날짜는 로컬 `new Date(y, m - 1, d)` 와 "YYYY-MM-DD" 문자열로 다룬다.
// **`toISOString()` 으로 날짜 문자열을 만들지 않는다** — UTC 오프셋 때문에 KST 에서
// 하루 어긋난다(설계서 §4, ADR-037 §6 이 명시적으로 지시).

/**
 * @typedef {{
 *   year: number, easter: string, advent1: string, baptism: string,
 *   ash: string, pentecost: string
 * }} YearAnchors
 */

/** @typedef {{from: string, to: string}} Span */

/** @typedef {import("../types.js").LiturgicalCoord} LiturgicalCoord */
/** @typedef {import("../types.js").LiturgicalSeason} LiturgicalSeason */
/** @typedef {import("../types.js").LiturgicalColor} LiturgicalColor */
/** @typedef {import("../types.js").LiturgicalColorAlt} LiturgicalColorAlt */
/** @typedef {import("../types.js").LiturgicalFast} LiturgicalFast */
/** @typedef {import("../types.js").HalfVerse} HalfVerse */
/** @typedef {import("../types.js").ParishDedication} ParishDedication */
/** @typedef {import("../types.js").Founding} Founding */
/** @typedef {import("../types.js").WeekdayCode} WeekdayCode */
/** @typedef {import("../types.js").Observance} Observance */
/** @typedef {import("../types.js").Candidate} Candidate */
/** @typedef {import("../types.js").ResolvedDate} ResolvedDate */
/** @typedef {import("../types.js").LiturgicalPeriod} LiturgicalPeriod */
/** @typedef {import("../types.js").ReadingSlot} ReadingSlot */
/** @typedef {import("../types.js").ReadingGroup} ReadingGroup */
/** @typedef {import("../types.js").CollectOption} CollectOption */
/** @typedef {import("../types.js").CandidateCollects} CandidateCollects */

/**
 * 본문 레코드 — eucharist-readings · eucharist-collects 가 공유하는 전례일 키 필드와 각자의 본문 필드.
 * `weekday` · `year` 는 `null | 코드 | 코드 배열` 3형이다(설계서 §5.2).
 * @typedef {{
 *   id: string | number, kind?: string, season?: string | null, week?: number | null,
 *   type?: string | null, weekday?: string | string[] | null, year?: string | string[] | null,
 *   date?: string | null, lunar?: string | null, name?: string | null, aliases?: string[] | null,
 *   title?: string, reading_track?: number | null, set_no?: number, set_total?: number,
 *   set_note?: string | null, readings?: ReadingSlot[],
 *   collect_no?: number, collect_total?: number, text?: string, ending?: string | null,
 * }} TextRecord
 */

/**
 * 본문 표 하나의 인덱스(설계서 §5.4 권장 인덱스 3). `byCoord` 에는 이름 · 날짜 · 음력이 모두 없는
 * 격자 레코드만, `named` 에는 이름은 있고 날짜 · 음력이 없는 레코드만 오른다.
 * @typedef {{
 *   byDate: Map<string, TextRecord[]>, byLunar: Map<string, TextRecord[]>,
 *   byName: Map<string, TextRecord[]>, byCoord: Map<string, TextRecord[]>, named: TextRecord[],
 * }} TextIndex
 */

/**
 * `commons.json` 의 분류 하나 — 본기도 하나(`{name}` 자리표시)와 독서 세트 N 개.
 * @typedef {{
 *   label?: string, color?: string | null,
 *   collect?: {text?: string, ending?: string | null} | null,
 *   readings?: Array<{set: number, slots: ReadingSlot[]}>,
 * }} CommonClass
 */

/**
 * @typedef {{
 *   readings: TextIndex, collects: TextIndex,
 *   commons: Record<string, CommonClass>,
 *   halfVerses: Map<string, HalfVerse>, dedications: Map<string, ParishDedication[]>,
 *   province: {name: string, date: string, year: number | null} | null,
 *   dioceses: Array<{name: string, date: string, year: number | null}>, parishDiocese: Map<string, string>,
 * }} LectionaryIndex
 */

/**
 * 캘린더 묶음의 인덱스(설계서 §5.4 권장 인덱스 1 · 2 · 4). `movable` 은 규칙 파생 전례일의
 * 연도 메모다 — 표에 의존하므로 `anchorCache` 처럼 순수 파생값이 아니라 인덱스에 붙는다.
 * `eveningTomorrowDays` 는 내일로 정의돼 오늘 저녁에 드리는 저녁 전례(→ R-6.1-evening)의 정의 월일 — `resolveDateIn`
 * 이 그 전날에만 내일의 전례일을 본다. null(규칙 · 음력 행이 끼어 미리 모른다) · 없음(손으로 만든 인덱스)이면 날마다 본다.
 * `saintFeasts` 는 세례명의 성인 식별자 → 그 성인이 지키는 축일의 전례일 id(ADR-041 §5, 월별 축일 표의 `saints`). 없으면(손으로 만든 인덱스,
 * 업데이트 전의 표) 세례명 줄이 없다.
 * @typedef {{
 *   sanctoralByDate: Map<string, Observance[]>, sanctoralByLunar: Map<string, Observance[]>,
 *   temporal: Observance[], periods: Array<{period: LiturgicalPeriod, from: string, to: string}>,
 *   ordinal: ReturnType<typeof buildOrdinalIndex>,
 *   kasi: {years?: Record<string, Record<string, string>>} | null,
 *   movable: Map<number, Map<string, Observance[]>>,
 *   eveningTomorrowDays?: Set<string> | null,
 *   saintFeasts?: Map<string, string[]>,
 * }} CalendarIndex
 */

/**
 * 옮김 계산의 결과(설계서 §6.5) — 한 해의 옮겨 온 축일 · 옮겨 간 축일 · 선택 봉헌 색인. 네 필드를 **모두** 갖는다.
 * @typedef {{
 *   arrivals: Map<string, Candidate[]>, departures: Map<string, Candidate[]>,
 *   optionals: Map<string, Candidate[]>, defects: string[],
 * }} TransferPass
 */

// 연도 캐시(§4.9) — 순수 파생값이라 무효화가 필요 없다. 블록 밖에 두어 테스트가
// prelude 로 재선언한다(ADR-013 하네스 제약, 설계서 §3.3).
/** @type {Map<number, YearAnchors>} */
const anchorCache = new Map();
/** @type {Map<number, Record<string, Span[]>>} */
const spansCache = new Map();
// 옮김 계산 캐시(§4.9) — **완전한(이월을 받은) 계산 결과만** 들어간다. 키는 연도이고 캘린더 인덱스 하나를 위한
// 캐시다 — 인덱스가 새로 서면(`preloadCalendar`) · 활성화 집합이 바뀌면(`setActivatedOptionals`) 통째로 비운다.
/** @type {Map<number, TransferPass>} */
const transferCache = new Map();
// 선택 봉헌 활성화 집합(§6.2 활성화 계약) — v1 은 빈 집합이다(설계서 미결15 — 채우는 설정 UI 는 아직 없다).
// 옮김 계산이 표 말고 의존하는 유일한 입력이라, 바뀌면 `transferCache` 를 비운다(§4.9).
/** @type {Set<string>} */
const activatedOptionals = new Set();

// 프리로드 상태(§3.4) — 값과 **promise** 를 따로 둔다. promise 를 캐시하므로 동시 진입이
// fetch 를 한 번만 내고, 실패한 promise 는 비워 다음 진입이 다시 시도한다.
const DATA_DIR = "/data";   // data-fetch.js does not export it
/** @type {CalendarIndex | null} */
let calendarIndex = null;
/** @type {Promise<CalendarIndex> | null} */
let calendarPromise = null;
/** @type {LectionaryIndex | null} */
let lectionaryIndex = null;
/** @type {Promise<LectionaryIndex> | null} */
let lectionaryPromise = null;
// 받지 못해도 묶음을 막지 않는 표(반절 경계 표, 본당 표 — §3.5) 가운데 아직 못 받은 것과 다시 받는 중인 것. 못 받은
// 표는 다음 진입마다 그 표만 뒤에서 다시 받는다.
/** @type {Set<string>} */
const optionalMissing = new Set();
/** @type {Map<string, Promise<void>>} */
const optionalRetries = new Map();

// ── BEGIN LITURGICAL_CORE ──
// 날짜 산술 · computus · 오프셋 전개 · 절기 구간 · 연중 주차 · 주기 산정 · 기간 축.
// 외부 입력은 `ordinal-weeks` · `kasi-lunar` 두 표뿐이고 둘 다 인자로 받는다 — 그래서
// 계산만 검증하는 테스트가 조회용 표 스텁을 만들 필요가 없다(설계서 §3.3).

// ── §4.1 날짜 유틸 ──

/**
 * "YYYY-MM-DD" → {y, m, d}. 형식이 틀리면 null (throw 아님 — search.js `formatSearchDate` 선례).
 * @param {string} s
 * @returns {{y: number, m: number, d: number} | null}
 */
function parseDate(s) {
  if (typeof s !== "string") return null;
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const y = parseInt(m[1], 10);
  const mo = parseInt(m[2], 10);
  const d = parseInt(m[3], 10);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  // 2월 30일 같은 값은 Date 가 넘겨 버리므로 되읽어 대조한다.
  const probe = new Date(y, mo - 1, d);
  if (probe.getFullYear() !== y || probe.getMonth() !== mo - 1 || probe.getDate() !== d) return null;
  return { y, m: mo, d };
}

/**
 * @param {number} y @param {number} m @param {number} d
 * @returns {string} "YYYY-MM-DD"
 */
function toKey(y, m, d) {
  return String(y).padStart(4, "0") + "-" + String(m).padStart(2, "0") + "-" + String(d).padStart(2, "0");
}

// 교회력을 계산하는 연도 — 그레고리력이 시작된(1582-10-15) 이듬해부터 날짜 키가 네 자리인 해까지. computus(§4.2)는
// 그레고리력 산식이고 `parseDate` 는 네 자리 연도만 받는다(0~99년은 JS `Date` 가 1900년대로 바꿔 거부한다). 범위의
// 기준은 엔진이다 — 뷰(전례독서 · 캘린더)는 연도를 손으로 비교하지 않고 아래 두 판정과 이 상수를 읽는다(문구의 「1583년」).
const MIN_YEAR = 1583;
const MAX_YEAR = 9999;

/**
 * 교회력을 계산하는 연도인가 — 정수이고 `MIN_YEAR` ~ `MAX_YEAR`.
 * @param {number} y
 * @returns {boolean}
 */
function isComputableYear(y) {
  return Number.isInteger(y) && y >= MIN_YEAR && y <= MAX_YEAR;
}

/**
 * 교회력을 계산하는 날짜인가 — 형식이 맞고(`parseDate`) 연도가 범위 안. `resolveDate` 가 null 을 내는 경계와 같다.
 * @param {string} s "YYYY-MM-DD"
 * @returns {boolean}
 */
function isComputableDate(s) {
  const p = parseDate(s);
  return !!p && isComputableYear(p.y);
}

/**
 * 날짜 문자열 덧셈. 입력이 틀리면 null — **델타가 정수가 아니어도** null 이다. `Date` 는
 * 0.5 를 잘라 같은 날을 내고 NaN 은 `0NaN-NaN-NaN` 을, 문자열 "3" 은 연결돼 엉뚱한 날을
 * 낸다. 규칙 오프셋이 JSON 에서 이리로 흐르므로 여기서 막아야 §2 의 「빈 결과」가 된다.
 * @param {string} s @param {number} n
 * @returns {string | null}
 */
function addDays(s, n) {
  const p = parseDate(s);
  if (!p || !Number.isInteger(n)) return null;
  const dt = new Date(p.y, p.m - 1, p.d + n);
  return toKey(dt.getFullYear(), dt.getMonth() + 1, dt.getDate());
}

/**
 * 0(일)~6(토). 입력이 틀리면 -1.
 * @param {string} s
 * @returns {number}
 */
function dayOfWeek(s) {
  const p = parseDate(s);
  if (!p) return -1;
  return new Date(p.y, p.m - 1, p.d).getDay();
}

/**
 * 1~366. **윤년의 2/29 를 센다** — 연중 주차 `doy` 앵커가 이 정의를 전제한다(§4.6).
 * @param {string} s
 * @returns {number}
 */
function dayOfYear(s) {
  const p = parseDate(s);
  if (!p) return -1;
  const start = new Date(p.y, 0, 1);
  const here = new Date(p.y, p.m - 1, p.d);
  return Math.round((here.getTime() - start.getTime()) / 86400000) + 1;
}

/**
 * 가장 가까운 주일. 정확히 3.5일 떨어지는 경우는 없으므로 거리가 같은 경우가 없다.
 * @param {string} s
 * @returns {string | null}
 */
function nearestSunday(s) {
  const w = dayOfWeek(s);
  if (w < 0) return null;
  return addDays(s, w <= 3 ? -w : 7 - w);
}

/**
 * **엄격히 이후**의 첫 주일 — 그날이 주일이어도 다음 주일을 낸다.
 * @param {string} s
 * @returns {string | null}
 */
function firstSundayAfter(s) {
  const w = dayOfWeek(s);
  if (w < 0) return null;
  return addDays(s, 7 - w);
}

/**
 * **엄격히 이전**의 마지막 주일 — 그날이 주일이어도 전 주일을 낸다.
 * @param {string} s
 * @returns {string | null}
 */
function lastSundayBefore(s) {
  const w = dayOfWeek(s);
  if (w < 0) return null;
  return addDays(s, w === 0 ? -7 : -w);
}

/**
 * 그 달의 n 번째 주일. 달을 넘기면 null.
 * @param {number} y @param {number} m @param {number} n
 * @returns {string | null}
 */
function nthSunday(y, m, n) {
  // 서수 1.5 는 `2026-11-4.5` 같은 깨진 키를 만든다 — 연·월·서수 모두 정수여야 한다.
  if (!Number.isInteger(y) || !Number.isInteger(m) || m < 1 || m > 12) return null;
  if (!Number.isInteger(n) || n < 1) return null;
  const first = toKey(y, m, 1);
  const w = dayOfWeek(first);
  if (w < 0) return null;
  const day = 1 + ((7 - w) % 7) + (n - 1) * 7;
  const probe = new Date(y, m - 1, day);
  if (probe.getMonth() !== m - 1) return null;
  return toKey(y, m, day);
}

/**
 * 그 날이 속한 주의 주일(그날이 주일이면 그날). 주간은 주일에 시작한다.
 * @param {string} s
 * @returns {string | null}
 */
function sundayOfWeek(s) {
  const w = dayOfWeek(s);
  if (w < 0) return null;
  return w === 0 ? s : addDays(s, -w);
}

/**
 * 내부 전용 날짜 덧셈. **입력이 언제나 유효한 자리에서만** 쓴다(앵커 · toKey 산출물).
 * `addDays` 는 공개 계약이 `string | null` 이라 그대로 쓰면 호출부마다 캐스트가 생기고,
 * 캐스트는 `@ts-check` 가 검증하지 않는다 — 그래서 좁히기를 한 곳에 모은다.
 * 실패는 크게 낸다 — 같은 날로 삼키면 날짜를 하루씩 넘기는 루프(`computeTransfers`)가 끝나지 않는다(0100년대를
 * 풀 때 탭이 멈췄다 — `parseDate` 가 0~99년을 거부한다). 계산 범위(`isComputableYear`) 안에서는 일어나지 않는다
 * (1583~9999 전 날짜 실측, 2026-10-17); 범위 밖은 공개 래퍼 `resolveDate` 가 먼저 null 로 돌려보낸다.
 * @param {string} dateStr @param {number} nn
 * @returns {string}
 */
function shift(dateStr, nn) {
  const v = addDays(dateStr, nn);
  if (v === null) throw new Error(`shift: addDays(${dateStr}, ${nn}) failed — the date is outside the computable range`);
  return v;
}

// ── §4.2 부활절 computus ──

/**
 * Anonymous Gregorian algorithm (Meeus/Jones/Butcher) — ADR-036 §11 채택.
 * 서방 그레고리력이다(정교회 율리우스력 computus 가 아니다). 교회력 부활절은
 * 천문값이 아니라 교회 춘분 3/21 + 교회 보름표(epact)라 닫힌 산식으로 재구현이 안전하다.
 * @param {number} y
 * @returns {string}
 */
function easterDate(y) {
  const a = y % 19;
  const b = Math.floor(y / 100);
  const c = y % 100;
  const d = Math.floor(b / 4);
  const e = b % 4;
  const f = Math.floor((b + 8) / 25);
  const g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30;
  const i = Math.floor(c / 4);
  const k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31);
  const day = ((h + l - 7 * m + 114) % 31) + 1;
  return toKey(y, month, day);
}

// ── §4.4 대림 앵커 · 전례년 ──

/**
 * 대림 1주일 = 11월 30일에 가장 가까운 주일 = 성탄일 전 네 번째 주일. 11.27~12.03.
 * @param {number} y
 * @returns {string}
 */
function advent1Date(/** @type {number} */ y) {
  const s = nearestSunday(toKey(y, 11, 30));
  // nearestSunday 는 유효한 입력에 언제나 값을 낸다.
  return s === null ? toKey(y, 11, 30) : s;
}

/** 주의 세례 주일 = 1.6 **이후** 첫 주일(엄격히 이후 — 1.6 이 주일이면 다음 주일). */
function baptismDate(/** @type {number} */ y) {
  const s = firstSundayAfter(toKey(y, 1, 6));
  return s === null ? toKey(y, 1, 7) : s;
}

/**
 * 전례년 — 그 해가 **끝나는** 달력년으로 부른다. 경계는 달이 아니라 `advent1Date(y)`
 * 그 날이다. 「12월부터 새 전례년」으로 잡으면 12월 1~2일을 **어떤 해에만** 틀리게
 * 넣는다(2023-12-01 은 아직 전년, 2024-12-01 은 새 전례년 — §4.4).
 * @param {string} dateStr
 * @returns {number}
 */
function liturgicalYearOf(dateStr) {
  const p = parseDate(dateStr);
  if (!p) return NaN;
  return dateStr >= yearAnchors(p.y).advent1 ? p.y + 1 : p.y;
}

// ── §4.9 연도 앵커 캐시 ──

/**
 * 한 해의 부활절·대림·세례주일·재의 수요일·성령강림을 **연도당 한 번만** 계산한다.
 * @param {number} y
 * @returns {YearAnchors}
 */
function yearAnchors(y) {
  const hit = anchorCache.get(y);
  if (hit) return hit;
  const easter = easterDate(y);
  /** @type {YearAnchors} */
  const a = {
    year: y,
    easter,
    advent1: advent1Date(y),
    baptism: baptismDate(y),
    ash: shift(easter, -46),
    pentecost: shift(easter, 49),
  };
  anchorCache.set(y, a);
  return a;
}

// ── §4.5 절기 구간 ──

/**
 * 절기 구간을 **먼저 확정**하고 남는 자리가 연중이다. 도메인 다섯 — `epiphany` 는
 * 없다(ADR-036 §4). 주의 세례 주일은 **연중시기의 첫날**이라 성탄절기는 그
 * 전날 끝난다(§4.5).
 * @param {string} dateStr
 * @returns {"advent"|"christmas"|"ordinary"|"lent"|"easter"|null}
 */
function seasonOf(dateStr) {
  const p = parseDate(dateStr);
  if (!p) return null;
  const a = yearAnchors(p.y);
  // 전년 12.25 에 시작한 성탄절기 — 세례 **전날**까지(→ R-4.5-baptism-ordinary-1).
  if (dateStr < a.baptism) return "christmas";
  if (dateStr >= a.ash && dateStr < a.easter) return "lent";
  if (dateStr >= a.easter && dateStr <= a.pentecost) return "easter";
  if (dateStr >= a.advent1 && dateStr <= toKey(p.y, 12, 24)) return "advent";
  if (dateStr >= toKey(p.y, 12, 25)) return "christmas";
  return "ordinary";
}

// ── §4.7 주기 산정 ──

/**
 * 주일 A/B/C — 대림 시작 기준 3년 주기. 2026 = 가해(사용자 확정 2026-08-29)에서
 * 전체가 결정된다: 전례년 `N % 3` 이 1 → A · 2 → B · 0 → C.
 * @param {string} dateStr
 * @returns {"A"|"B"|"C"|null}
 */
function sundayCycle(dateStr) {
  const n = liturgicalYearOf(dateStr);
  if (!Number.isFinite(n)) return null;
  const r = n % 3;
  return r === 1 ? "A" : r === 2 ? "B" : "C";
}

/**
 * 평일 I/II — **홀·짝 달력년** 2년 주기(ADR-036 §2: 홀수해 I · 짝수해 II). 주일 주기와
 * 기준이 달라 12월 대림 이후 구간에서 어긋나는데 그것이 의도된 동작이다(§4.7).
 * 연중 평일에만 값이 있고 그 밖은 null.
 * @param {string} dateStr
 * @returns {"I"|"II"|null}
 */
function weekdayCycle(dateStr) {
  const p = parseDate(dateStr);
  if (!p) return null;
  if (seasonOf(dateStr) !== "ordinary") return null;
  if (dayOfWeek(dateStr) === 0) return null;   // 주일은 A/B/C 축이다
  return p.y % 2 === 1 ? "I" : "II";
}

// ── §4.3 규칙 평가 ──

/** 사계재 앵커 다음의 수·금·토 사흘. 「다음」은 **엄격히 이후**다(§4.3). */
function emberDaysAfter(/** @type {string} */ anchorKey) {
  const w = dayOfWeek(anchorKey);
  if (w < 0) return [];
  const toWed = ((3 - w + 6) % 7) + 1;         // 앵커가 수요일이면 다음 주 수요일
  const wed = addDays(anchorKey, toWed);
  if (wed === null) return [];
  return [wed, addDays(wed, 2), addDays(wed, 3)].filter((d) => d !== null);
}

/**
 * 데이터의 `rule` 은 빌드 시 이미 구조화돼 있다(ADR-036 §5) — 엔진은 문법을 다시
 * 파싱하지 않고 `rule.kind` 로만 분기한다. `rule` 이 null 이거나 모르는 kind 면
 * **건너뛴다**(빈 배열, throw 아님 — §2 설계 원칙).
 * @param {{kind?: string, days?: number, month?: number, day?: number, nth?: number, anchor?: any} | null | undefined} rule
 * @param {number} y
 * @returns {string[]} 그 해의 날짜들. 규칙 하나가 날짜 셋을 낳는 것은 `ember_wfs` 뿐이다.
 */
function evalRule(rule, y) {
  if (!rule || typeof rule.kind !== "string") return [];
  const a = yearAnchors(y);
  const one = (/** @type {string | null} */ v) => (v === null || v === undefined ? [] : [v]);
  // JSON 의 숫자는 NaN·소수일 수 있다 — `days: 0.5` 는 Date 가 잘라 부활절 당일을, NaN 은
  // `0NaN-NaN-NaN` 을 냈다. §2 의 누락은 빈 결과지 그럴듯한 오답이 아니다: 정수만 받는다.
  /**
   * @param {unknown} v
   * @returns {v is number}
   */
  const int = (v) => Number.isInteger(v);
  switch (rule.kind) {
    case "easter_offset":
      return int(rule.days) ? one(addDays(a.easter, rule.days)) : [];
    case "advent1_offset":
      return int(rule.days) ? one(addDays(a.advent1, rule.days)) : [];
    case "nth_sunday":
      return int(rule.month) && int(rule.nth)
        ? one(nthSunday(y, rule.month, rule.nth)) : [];
    case "first_sunday_after":
      return int(rule.month) && int(rule.day)
        ? one(firstSundayAfter(toKey(y, rule.month, rule.day))) : [];
    case "nearest_sunday":
      return int(rule.month) && int(rule.day)
        ? one(nearestSunday(toKey(y, rule.month, rule.day))) : [];
    case "last_sunday_before":
      return int(rule.month) && int(rule.day)
        ? one(lastSundayBefore(toKey(y, rule.month, rule.day))) : [];
    case "ember_wfs": {
      const anc = rule.anchor;
      if (!anc || typeof anc !== "object") return [];
      if (anc.kind === "easter_offset" && int(anc.days)) {
        const k = addDays(a.easter, anc.days);
        return k === null ? [] : emberDaysAfter(k);
      }
      if (anc.kind === "date" && int(anc.month) && int(anc.day)) {
        return emberDaysAfter(toKey(y, anc.month, anc.day));
      }
      return [];
    }
    default:
      return [];   // 모르는 kind 는 조용히 건너뛴다
  }
}

// ── §4.6 연중 주차 ──

/** 달 길이(비윤년). 표의 `MM-DD` 가 실재하는 날인지 검사할 때 쓴다. */
const MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/**
 * 연중 주차의 계약 범위 1~34(§4.6 「34주 · 구간 38개」 · ADR-036 §11 왕이신 그리스도 = 연중34주).
 * 표의 `_meta.weeks` 와 같은 값이지만 계약은 코드가 정한다 — 표가 0 · 2.5 · 35 를 실으면
 * 결함이지 주차가 아니다.
 */
const ORDINAL_WEEKS = 34;

/**
 * 표의 "MM-DD" → {m, d}. 형식이 틀리거나 없는 날이면 null. `01-32` 를 32 로 읽으면 2월
 * 1일 주일이 **그럴듯한 오답**을 낸다 — §2 는 누락을 「빈 결과」로 처리하라는 것이지
 * 오답으로 처리하라는 것이 아니다. 2/29 는 `date` 앵커에서만 실재한다(`doy` 표는
 * 비윤년을 전제하므로 거기서는 없는 날이다).
 * @param {unknown} s @param {boolean} leapOk
 * @returns {{m: number, d: number} | null}
 */
function parseMmdd(s, leapOk) {
  const m = typeof s === "string" ? s.match(/^(\d{2})-(\d{2})$/) : null;
  if (!m) return null;
  const mo = parseInt(m[1], 10);
  const d = parseInt(m[2], 10);
  if (mo < 1 || mo > 12) return null;
  const max = MONTH_DAYS[mo - 1] + (leapOk && mo === 2 ? 1 : 0);
  return d >= 1 && d <= max ? { m: mo, d } : null;
}

/** "MM-DD" → **비윤년 기준** 연중 일수. 표의 구간은 2월이 28일일 때 맞아떨어진다. 없는 날은 -1. */
function nonLeapDoy(/** @type {string} */ mmdd) {
  const p = parseMmdd(mmdd, false);
  if (!p) return -1;
  const cum = [0, 31, 59, 90, 120, 151, 181, 212, 243, 273, 304, 334];
  return cum[p.m - 1] + p.d;
}

/**
 * `ordinal-weeks.json` 의 `weeks[]` 를 **`doy` 인덱스와 `date` 인덱스로 분리** 구축한다
 * (앵커별로 비교 방식이 다르다 — §5.4 권장 인덱스 4).
 * @param {{weeks?: Array<{week: number, windows?: Array<{from: string, to: string, anchor: string}>}>} | null} table
 * @returns {{doy: Array<{week: number, from: number, to: number}>, date: Array<{week: number, from: string, to: string}>}}
 */
function buildOrdinalIndex(table) {
  /** @type {{doy: Array<{week: number, from: number, to: number}>, date: Array<{week: number, from: string, to: string}>}} */
  const idx = { doy: [], date: [] };
  const weeks = table && Array.isArray(table.weeks) ? table.weeks : [];
  // 행·창의 **모양**부터 검사한다 — `windows: 5` 같은 값은 `for…of` 가 throw 하고, 주차
  // 없는 행은 ordinalWeekOf 가 undefined 를 낸다. 누락은 건너뛴다(§2) — 오답을 내지 않는다.
  for (const w of weeks) {
    if (!w || typeof w !== "object") continue;
    if (!Number.isInteger(w.week) || w.week < 1 || w.week > ORDINAL_WEEKS) continue;   // 0 · 2.5 · 35 · NaN
    if (!Array.isArray(w.windows)) continue;
    for (const win of w.windows) {
      if (!win || typeof win !== "object") continue;
      if (win.anchor === "doy") {
        const from = nonLeapDoy(win.from), to = nonLeapDoy(win.to);
        if (from < 0 || to < 0 || from > to) continue;       // 없는 날 · 뒤집힌 창
        idx.doy.push({ week: w.week, from, to });
      } else if (win.anchor === "date") {
        if (!parseMmdd(win.from, true) || !parseMmdd(win.to, true) || win.from > win.to) continue;
        idx.date.push({ week: w.week, from: win.from, to: win.to });
      }
    }
  }
  return idx;
}

/**
 * 연중 주차. **평일은 자기 날짜로 찾지 않고 그 주의 주일로 조회**한다(§4.6).
 * 공현 후(재의 수요일 전)는 `doy` 앵커 — 날짜는 2/29 를 세고 표는 세지 않으므로
 * 윤년에 3월이 한 칸 밀린다(2052-03-03 = 9주). 성령강림 후는 `date` 앵커.
 * **연중 구간 밖에서는 표를 보지 않는다.**
 * @param {string} dateStr
 * @param {ReturnType<typeof buildOrdinalIndex>} index
 * @returns {number | null} 1~34
 */
function ordinalWeekOf(dateStr, index) {
  if (!index || !Array.isArray(index.doy) || !Array.isArray(index.date)) return null;  // 원시 표를 받으면
  if (seasonOf(dateStr) !== "ordinary") return null;
  const sunday = sundayOfWeek(dateStr);
  if (sunday === null) return null;
  // **어느 인덱스를 볼지는 창 자신의 `anchor` 가 정한다** — 계절 앵커로 다시 유도하면
  // 같은 사실의 출처가 둘이 되고, 표가 재의 수요일 뒤에 `doy` 창을 갖게 되는 순간 그
  // 창이 영영 안 잡힌다. 실측으로 두 묶음은 겹치지 않는다(doy 01-07~03-07 · date
  // 05-08~11-26) — 그래서 둘 다 보고 **하나만** 맞을 때 그 주차를 낸다.
  const doy = dayOfYear(sunday);
  const mmdd = sunday.slice(5);
  /** @type {number[]} */
  const hits = [];
  for (const w of index.doy) if (doy >= w.from && doy <= w.to) hits.push(w.week);
  for (const w of index.date) if (mmdd >= w.from && mmdd <= w.to) hits.push(w.week);
  if (hits.length !== 1) return null;   // 0 = 표에 없는 자리 · 2 이상 = 표 결함(§2 — 조용히 고르지 않는다)
  return hits[0];
}

// ── §4.8 음력 ──

/**
 * KASI 표 조회. 천문 계산을 내장하지 않는다 — 한국 음력은 기준 자오선이 달라
 * 드물게 하루 어긋난다(ADR-036 §9). **범위 밖 연도는 빈 객체**(throw 아님).
 * 표의 값은 `MM-DD` 하이픈이라 `MM.DD` 계열과 비교하려면 정규화가 필요하다(§5.2).
 * @param {{years?: Record<string, Record<string, string>>} | null} table
 * @param {number} y
 * @returns {Record<string, string>} 예 {"1-1": "2026-02-17", "8-15": "2026-09-25"}
 */
function lunarDatesOf(table, y) {
  const years = table && table.years ? table.years : null;
  const row = years ? years[String(y)] : null;
  if (!row) return {};
  /** @type {Record<string, string>} */
  const out = {};
  for (const key of Object.keys(row)) {
    const raw = row[key];
    if (typeof raw !== "string") continue;                  // 못 읽는 행은 건너뛴다(§2)
    const m = raw.replace(".", "-").match(/^(\d{2})-(\d{2})$/);
    if (!m) continue;                                       // "2-17" · "2026-02-17" 같은 표기 이탈
    const key2 = toKey(y, parseInt(m[1], 10), parseInt(m[2], 10));
    if (parseDate(key2) === null) continue;                 // 02-30 같은 값
    out[key] = key2;
  }
  return out;
}

// ── §4.10 기간 축 ──

/**
 * 절기(§4.5)와 **독립된 축**. 앵커만으로 순수 계산하고 데이터가 필요 없다.
 * 이름마다 **그 달력년으로 자른** `[from, to]` 구간의 배열을 낸다 — 부활절 기준
 * 구간은 한 해 안에 들지만 **성탄 기간 둘은 해를 넘어** 한 해에 두 조각이 된다.
 * @param {number} y
 * @returns {Record<string, Span[]>}
 */
function spansOf(y) {
  const hit = spansCache.get(y);
  if (hit) return hit;
  const a = yearAnchors(y);
  const off = (/** @type {number} */ nn) => shift(a.easter, nn);
  const dec25 = toKey(y, 12, 25);
  const dec31 = toKey(y, 12, 31);
  const jan1 = toKey(y, 1, 1);
  /** @type {Record<string, Span[]>} */
  const table = {
    holyWeek: [{ from: off(-7), to: off(-1) }],
    // 축일을 생략하는 기간(guard). 성지주일의 축일은 다른 절기 주일처럼 그날 기념한다(→ R-6.3-holy-week-guard, 사용자 결정 2026-11-07).
    holyWeekAfterPalm: [{ from: off(-6), to: off(-1) }],
    easterOctave: [{ from: off(0), to: off(7) }],
    transferGuard: [{ from: off(-7), to: off(7) }],
    // 승천일(E+39)은 **제외** — 기도서 원문 「승천일 이후 성령강림주일 전까지」(§4.10).
    ascensionToPentecost: [{ from: off(40), to: off(48) }],
    dec17to24: [{ from: toKey(y, 12, 17), to: toKey(y, 12, 24) }],
    // 조각 ① 은 전년 12.25 에 시작한 기간의 올해 몫, ② 는 올해 시작분.
    christmasToBaptism: [{ from: jan1, to: shift(a.baptism, -1) }, { from: dec25, to: dec31 }],
    christmasOctave: [{ from: jan1, to: jan1 }, { from: dec25, to: dec31 }],
  };
  spansCache.set(y, table);
  return table;
}

/**
 * 구간 중 하나에 들면 참. 부르는 쪽은 범위를 직접 비교하지 않고 이것으로 묻는다 —
 * 성주간·부활 8일 보호를 §6.3 ① · §6.4 · §6.5 셋이 각자 비교하던 것을 없앤다.
 *
 * **표를 인자로 받지 않는다.** 구간은 달력년으로 잘려 있으므로(§4.10) 어느 해의 표인지가
 * 답을 바꾼다 — 호출부가 루프 밖에서 `spansOf(Y)` 를 뽑아 들고 다니면 이웃 해의 날짜에
 * 조용히 틀린 답이 나온다(성탄 기간의 1월 조각이 통째로 거짓이 된다). 연도는 **날짜가**
 * 정하고, 반복 비용은 `spansCache` 가 줄인다.
 *
 * **모르는 이름은 throw 한다.** 구간 이름은 데이터가 아니라 **코드**라 오타는 누락이
 * 아니라 결함이다 — §2 의 「빈 결과 + 계속 진행」은 데이터 누락에 대한 규칙이고, 여기서
 * 조용히 `false` 를 내면 보호가 꺼진 채로 돈다(§4.10 이 없애려던 바로 그 어긋남이다).
 * @param {string} dateStr @param {string} name
 * @returns {boolean}
 */
function inSpan(dateStr, name) {
  const p = parseDate(dateStr);
  if (!p) return false;
  const table = spansOf(p.y);
  if (!Object.prototype.hasOwnProperty.call(table, name)) {
    throw new Error(`inSpan: unknown span "${name}" — §4.10 의 이름 목록을 확인할 것`);
  }
  for (const sp of table[name]) if (dateStr >= sp.from && dateStr <= sp.to) return true;
  return false;
}
// ── END LITURGICAL_CORE ──

// ── BEGIN LITURGICAL_LOOKUP ──
// 표 인덱스 · 격자의 절기 위치 계산 · 후보 조립 · 폴백 매칭 · 독서/본기도 조회 · 우선순위와 옮김 계산(B1). **순수하다** —
// 읽는 인덱스를 전부 인자로 받는다(설계서 §3.3). 모듈 상태는 옮김 계산 캐시 `transferCache` 와 선택 봉헌
// 활성화 집합 `activatedOptionals` 둘만 만지고(`transfersOf` · `setActivatedOptionals`), 둘 다 블록 밖에 둬
// 테스트가 prelude 로 재선언한다. LITURGICAL_CORE 를 먼저 실행한 컨텍스트에서 돈다.

/** 예약 접두사 — 정의 표 · 본문 표 id 에 나타나지 않는다(§5.5 · §5.6 · §6.5). */
const GRID_PREFIX = "grid:";
const GUARD_PREFIX = "guard:";
const COMMON_PREFIX = "common:";

/** 요일 번호(0 = 일) → 코드. 일요일 코드는 없다 — 주일은 `type: "sunday"` 다(§5.1). */
/** @type {Array<WeekdayCode | null>} */
const WEEKDAY_CODES = [null, "mon", "tue", "wed", "thu", "fri", "sat"];

/** 격자 전례일의 표시명 재료. 표시는 뷰의 몫이고 이 이름은 기본값이다. */
const SEASON_LABEL = { advent: "대림", christmas: "성탄", ordinary: "연중", lent: "사순", easter: "부활" };
const WEEKDAY_LABEL = { mon: "월요일", tue: "화요일", wed: "수요일", thu: "목요일", fri: "금요일", sat: "토요일" };

/**
 * **고유명 평일** — 데이터가 절기 위치가 아니라 이름으로만 가르는 앵커 파생 평일(ADR-036 §2 「고유명
 * 평일은 제외」). 재의 수요일 주간과 성주간은 절기 위치가 똑같이 `(lent, null, weekday, 요일)` 이라
 * 절기 위치로는 「재의 수요일 후 토요일」과 「성 토요일」을 가를 수 없다 — 그래서 그날의 격자 전례일이
 * 이 이름을 달고, 본문은 그 이름으로 찾는다(§5.6 격자 경로 ②). 키는 부활절 기준 오프셋.
 */
/** @type {Record<string, string>} */
const PROPER_WEEKDAY_NAMES = {
  "-45": "재의 수요일 후 목요일", "-44": "재의 수요일 후 금요일", "-43": "재의 수요일 후 토요일",
  "-6": "성주간 월요일", "-5": "성주간 화요일", "-4": "성주간 수요일",
};

/**
 * **날짜로 이름이 정해진 평일** — 독서와 본기도 표에만 있고 정의 표에는 행이 없는 날짜 전용 평일 본문(`type: weekday`,
 * 설계서 §5.4)의 날짜, 절기, 이름. 그날 격자 평일의 기본 본문이 이 본문이므로(§5.6 격자 경로 ①) 격자 평일도 그 본문의
 * 이름을 단다(성탄 평일의 제목만 주일 기준으로 만든다 — `christmasWeekdayName`). 제목이 「대림 3주 목요일」인데 본문은 「성탄 8일 전」이던 것을 고쳤다(사용자 결정 2026-11-03 「그날의 기본
 * 독서 이름이 제목」). 본문을 찾는 경로 ①과 같은 조건(`type` · `season`이 그날의 절기 위치와 같을 때)에서만 쓴다. 그래서
 * 주일(대림 3, 4주일과 성탄 1, 2주일)과 주의 세례 뒤의 1.7-1.12(연중)는 절기 위치의 이름 그대로다. 정의 표가 아니라
 * 본문 표가 아는 날짜라 코어가 직접 갖고, 데이터와의 일치는 실데이터 테스트가 지킨다.
 * @type {Readonly<Record<string, { season: LiturgicalSeason, name: string }>>}
 */
const DATED_WEEKDAY_NAMES = Object.freeze({
  "12.17": { season: "advent", name: "성탄 8일 전" }, "12.18": { season: "advent", name: "성탄 7일 전" },
  "12.19": { season: "advent", name: "성탄 6일 전" }, "12.20": { season: "advent", name: "성탄 5일 전" },
  "12.21": { season: "advent", name: "성탄 4일 전" }, "12.22": { season: "advent", name: "성탄 3일 전" },
  "12.23": { season: "advent", name: "성탄 2일 전" }, "12.24": { season: "advent", name: "성탄 1일 전" },
  "12.29": { season: "christmas", name: "성탄주간" },
  "12.30": { season: "christmas", name: "성탄주간" }, "12.31": { season: "christmas", name: "성탄주간" },
  "01.02": { season: "christmas", name: "성탄주간" },
  "01.03": { season: "christmas", name: "성탄주간" }, "01.04": { season: "christmas", name: "성탄주간" },
  "01.05": { season: "christmas", name: "성탄주간" }, "01.07": { season: "christmas", name: "성탄주간" },
  "01.08": { season: "christmas", name: "성탄주간" }, "01.09": { season: "christmas", name: "성탄주간" },
  "01.10": { season: "christmas", name: "성탄주간" }, "01.11": { season: "christmas", name: "성탄주간" },
  "01.12": { season: "christmas", name: "성탄주간" },
});

/**
 * **저녁 전례**(→ R-6.1-evening — 설계서 미결20 닫힘, 사용자 결정 2026-10-15): 그날 저녁에 드리는 감사성찬례라
 * **어떤 판정에도 참여하지 않는다** — 그날의 대표(`official`) · 색 · 재분류(`settle`)에도, 축일을 다른 날로 옮기는
 * 계산(옮김 계산, §6.5 `computeTransfers`)에도. 후보 목록 맨 끝에 `evening: true` 로 실려 독서 화면에서 칩으로 고른다.
 * 성 토요일에 걸린 주요축일을 미는 것은 성 토요일 행 자신이다(데이터 등급 「대축일」 · prec 1 — 사용자 결정
 * 2026-10-15 「성 토요일은 부활밤에 밀리지 않아」, → R-6.3-holy-week-guard).
 * 값은 데이터의 정의 날짜에서 실제로 드리는 날까지의 날 수다: 부활밤은 정의 날짜(성 토요일 — `easter_offset: -1`)
 * 그날 저녁(0), 성탄 밤은 12.25 로 정의돼 있지만 전날 12.24 저녁(-1 — 2024 · 2025 · 2026 책자가 12.24 칸에
 * 「성탄밤 [백]」으로 싣는다). 이 둘만 지원한다 — 다른 값이면 후보가 어느 날에도 실리지 않으므로 타입이 막는다.
 * 키는 정의 표의 id 다 — 실데이터 테스트가 두 id 의 실재를 지킨다.
 * @type {Readonly<Record<string, 0 | -1>>}
 */
const EVENING_LITURGIES = Object.freeze({ "t-부활밤": 0, "d1225-성탄-밤": -1 });

/** 저녁 전례인가(→ R-6.1-evening) — 그날의 판정 · 옮김 계산이 이 행을 빼고 센다. @param {Observance} obs */
function isEveningLiturgy(obs) {
  return Object.prototype.hasOwnProperty.call(EVENING_LITURGIES, obs.id);
}

// ── §5.2 표기 정규화 · 공용 ──

/**
 * 월·일 표기 → 내부 표준 `"MM.DD"`. 점 · 하이픈과 0 채움 유무를 다 받는다(§5.2 — 데이터에 세 표기가
 * 섞여 있다). 형식 이탈 · 없는 날(`02.30`)은 null — 그 레코드는 날짜 인덱스에 넣지 않는다(§2).
 * 02.29 는 실재하는 날로 받는다(윤년에만 오는 날짜 키).
 * @param {unknown} s
 * @returns {string | null}
 */
function normMonthDay(s) {
  if (typeof s !== "string") return null;
  const m = s.match(/^(\d{1,2})[.-](\d{1,2})$/);
  if (!m) return null;
  const mo = parseInt(m[1], 10);
  const d = parseInt(m[2], 10);
  if (mo < 1 || mo > 12 || d < 1 || d > MONTH_DAYS[mo - 1] + (mo === 2 ? 1 : 0)) return null;
  return String(mo).padStart(2, "0") + "." + String(d).padStart(2, "0");
}

/** "YYYY-MM-DD" → "MM.DD". 유효한 키에만 쓴다. */
function monthDayOf(/** @type {string} */ dateStr) {
  return dateStr.slice(5, 7) + "." + dateStr.slice(8, 10);
}

/** 두 유효한 날짜 키 사이의 일수(to − from). */
function dayDiff(/** @type {string} */ from, /** @type {string} */ to) {
  const a = parseDate(from);
  const b = parseDate(to);
  if (!a || !b) return NaN;
  return Math.round((new Date(b.y, b.m - 1, b.d).getTime() - new Date(a.y, a.m - 1, a.d).getTime()) / 86400000);
}

/**
 * 래퍼 객체에서 행 배열을 꺼낸다(§5.2 — 모든 파일이 객체 래퍼다). 래퍼나 배열이 없으면 빈 배열,
 * 객체가 아닌 행은 건너뛴다 — 모양 이탈도 누락처럼 건너뛴다(§2).
 * @param {any} table @param {string} key
 * @returns {any[]}
 */
function rowsOf(table, key) {
  const v = table && typeof table === "object" ? table[key] : null;
  return Array.isArray(v) ? v.filter((r) => r && typeof r === "object") : [];
}

/**
 * @template T
 * @param {Map<string, T[]>} map @param {string} key @param {T} value
 */
function pushTo(map, key, value) {
  const arr = map.get(key);
  if (arr) arr.push(value);
  else map.set(key, [value]);
}

/**
 * 정렬 키 비교 — **문자열은 사전순, 정수는 수치순**이고 둘을 섞지 않는다(§5.2 — readings id 는
 * 문자열, collects id 는 정수). 섞이면 수가 앞이다(결정성만 지킨다).
 * @param {string | number} a @param {string | number} b
 */
function compareIds(a, b) {
  if (typeof a === "number" && typeof b === "number") return a - b;
  if (typeof a === "number") return -1;
  if (typeof b === "number") return 1;
  return a < b ? -1 : a > b ? 1 : 0;
}

/** 이름 · 별칭 목록. */
function namesOfRow(/** @type {{name?: string | null, aliases?: string[] | null}} */ row) {
  /** @type {string[]} */
  const out = [];
  if (typeof row.name === "string" && row.name !== "") out.push(row.name);
  if (Array.isArray(row.aliases)) for (const a of row.aliases) if (typeof a === "string" && a !== "") out.push(a);
  return out;
}

/** 두 행의 이름 · 별칭이 **정확히** 하나라도 겹치는가(미결12 잠정 — 느슨한 일치는 쓰지 않는다). */
function namesMeet(/** @type {any} */ a, /** @type {any} */ b) {
  const bs = namesOfRow(b);
  return namesOfRow(a).some((n) => bs.includes(n));
}

// ── §5.4 캘린더 인덱스 ──

/**
 * 캘린더 묶음 다섯 표 → 조회 인덱스(§5.4 권장 인덱스 1 · 2 · 4). 프리로드 때 한 번 만든다.
 * 표의 행은 **복사하지 않고 그대로** 전례일로 쓴다 — `Observance` 는 정의 표의 행이다(§1.3).
 * 날짜 · 음력 인덱스는 **1:N** 이다(같은 날짜에 성인이 둘 이상 — §5.2).
 * @param {{sanctoral?: any, temporal?: any, periods?: any, ordinalWeeks?: any, kasi?: any} | null} tables
 * @returns {CalendarIndex}
 */
function buildCalendarIndex(tables) {
  const t = tables || {};
  /** @type {Map<string, Observance[]>} */
  const sanctoralByDate = new Map();
  /** @type {Map<string, Observance[]>} */
  const sanctoralByLunar = new Map();
  for (const row of rowsOf(t.sanctoral, "entries")) {
    if (typeof row.id !== "string") continue;
    const md = normMonthDay(row.date);
    if (md) pushTo(sanctoralByDate, md, row);
    if (typeof row.lunar === "string" && row.lunar !== "") pushTo(sanctoralByLunar, row.lunar, row);
  }
  /** @type {Array<{period: LiturgicalPeriod, from: string, to: string}>} */
  const periods = [];
  for (const row of rowsOf(t.periods, "entries")) {
    const from = normMonthDay(row.from);
    const to = normMonthDay(row.to);
    if (typeof row.id === "string" && from && to) periods.push({ period: row, from, to });
  }
  periods.sort((a, b) => compareIds(a.period.id, b.period.id));
  /** @type {Map<string, string[]>} */
  const saintFeasts = new Map();
  // 설정의 세례명 목록(settings-ui.js `loadSaintOptions`)과 같은 기준이다. 식별자와 호칭이 비지 않고 축일이 하나 이상인 성인만 싣는다
  for (const row of rowsOf(t.sanctoral, "saints")) {
    const feasts = Array.isArray(row.feasts) ? row.feasts.filter((/** @type {unknown} */ f) => typeof f === "string" && f !== "") : [];
    if (typeof row.id === "string" && row.id && typeof row.title === "string" && row.title && feasts.length) saintFeasts.set(row.id, feasts);
  }
  return {
    sanctoralByDate,
    sanctoralByLunar,
    temporal: rowsOf(t.temporal, "entries").filter((r) => typeof r.id === "string"),
    periods,
    ordinal: buildOrdinalIndex(t.ordinalWeeks || null),
    kasi: t.kasi && typeof t.kasi === "object" ? t.kasi : null,
    movable: new Map(),
    eveningTomorrowDays: eveningTomorrowDaysOf(sanctoralByDate),
    saintFeasts,
  };
}

/**
 * 내일로 정의돼 오늘 저녁에 드리는 저녁 전례(`EVENING_LITURGIES` 값 −1)의 정의 월일(→ R-6.1-evening — 성탄 밤 12.25).
 * 날짜로 정의된 월별 축일(sanctoral) 행만 미리 알 수 있다 — 그 밖(규칙 · 음력 행이거나 표에 없음)이면 null 이라 날마다 내일을 본다.
 * @param {Map<string, Observance[]>} sanctoralByDate
 * @returns {Set<string> | null}
 */
function eveningTomorrowDaysOf(sanctoralByDate) {
  /** @type {Set<string>} */
  const days = new Set();
  for (const [id, offset] of Object.entries(EVENING_LITURGIES)) {
    if (offset !== -1) continue;
    const md = [...sanctoralByDate].find(([, rows]) => rows.some((r) => r.id === id));
    if (!md) return null;
    days.add(md[0]);
  }
  return days;
}

/**
 * 규칙 파생 전례일(§5.5 출처 ④) — 그해 이동 축일(temporal) 규칙을 **한 번** 평가해 날짜 → 행 색인으로 둔다.
 * 규칙 일곱 종류는 전부 자기 달력년 안에 떨어진다(사계재 12.13 앵커 → 늦어도 12.23, 1.6 이후 첫
 * 주일 → 늦어도 1.13) — 해를 넘기는 결과는 그 해의 날짜 조회가 닿지 않으므로 실데이터 테스트가
 * 1900~2100 에서 확인한다. 같은 날짜에 두 행(성 토요일 · 부활밤 — easter −1)이면 둘 다 오른다(1:N).
 * @param {CalendarIndex} index @param {number} y
 * @returns {Map<string, Observance[]>}
 */
function movableOf(index, y) {
  const hit = index.movable.get(y);
  if (hit) return hit;
  /** @type {Map<string, Observance[]>} */
  const out = new Map();
  for (const row of index.temporal) {
    for (const d of new Set(evalRule(row.rule, y))) pushTo(out, d, row);
  }
  index.movable.set(y, out);
  return out;
}

// ── §5.1 · §5.5 격자의 절기 위치와 격자 전례일 ──

/**
 * 절기 주차 — 데이터의 격자 레코드가 쓰는 번호와 같다. 연중은 표(§4.6), 절기는 앵커에서 센다:
 * 대림 1~4 · 사순 1~5(재의 수요일 주간과 성지주일 ~ 성 토요일은 null — 데이터가 이름으로 가르는
 * 날들이다) · 부활 1~7(부활 8일의 평일이 1주, 부활 2주일 = E+7; 성령강림은 null) · 성탄 주일
 * 1 · 2(12.26 ~ 1.1 이 1, 1.2 이후가 2 — 12.25 가 주일이면 null) · 성탄 평일은 null.
 * @param {string} dateStr @param {LiturgicalSeason} season
 * @param {ReturnType<typeof buildOrdinalIndex>} ordinal
 * @returns {number | null}
 */
function seasonWeekOf(dateStr, season, ordinal) {
  if (season === "ordinary") return ordinalWeekOf(dateStr, ordinal);
  const a = yearAnchors(parseInt(dateStr.slice(0, 4), 10));
  const sunday = sundayOfWeek(dateStr);
  if (sunday === null) return null;
  if (season === "advent") return Math.floor(dayDiff(a.advent1, sunday) / 7) + 1;
  if (season === "lent") {
    const first = shift(a.easter, -42);
    if (dateStr >= shift(a.easter, -7) || sunday < first) return null;
    return Math.floor(dayDiff(first, sunday) / 7) + 1;
  }
  if (season === "easter") {
    const n = Math.floor(dayDiff(a.easter, dateStr) / 7) + 1;
    return n <= 7 ? n : null;
  }
  // christmas
  if (dayOfWeek(dateStr) !== 0) return null;
  const md = monthDayOf(dateStr);
  if (md === "12.25") return null;
  return christmasSundayNo(md);
}

/** 성탄 주일의 번호(`MM.DD`) — 12.26-1.1의 주일이 1, 1.2 이후의 주일이 2. 12.25와 그 앞의 주일은 부르는 쪽이 거른다. @param {string} md */
function christmasSundayNo(md) {
  return md >= "12.26" || md === "01.01" ? 1 : 2;
}

/**
 * 그 날의 절기 위치와 주기(§5.1). 잘못된 날짜면 null. `year` 는 연중 평일이면 I/II, 그 밖은 A/B/C 다 —
 * 본문을 고를 때는 레코드 코드가 어느 축인지 보고 두 주기를 따로 대조한다(`matchScore`).
 * @param {string} dateStr @param {ReturnType<typeof buildOrdinalIndex>} ordinal
 * @returns {LiturgicalCoord | null}
 */
function coordOf(dateStr, ordinal) {
  if (!parseDate(dateStr)) return null;
  const season = seasonOf(dateStr);
  if (season === null) return null;
  const dow = dayOfWeek(dateStr);
  return {
    season,
    week: seasonWeekOf(dateStr, season, ordinal),
    type: dow === 0 ? "sunday" : "weekday",
    weekday: WEEKDAY_CODES[dow] || null,
    year: weekdayCycle(dateStr) || sundayCycle(dateStr),
  };
}

/**
 * 그날이 고유명 평일이면 그 이름(위 표), 아니면 undefined. 표의 키가 부활절 기준 오프셋이라 그해의 앵커로 센다.
 * @param {string} dateStr @param {LiturgicalCoord} coord
 * @returns {string | undefined}
 */
function properWeekdayNameOf(dateStr, coord) {
  if (coord.type !== "weekday") return undefined;
  return PROPER_WEEKDAY_NAMES[String(dayDiff(yearAnchors(parseInt(dateStr.slice(0, 4), 10)).easter, dateStr))];
}

/**
 * 성탄 평일의 제목(사용자 결정 2026-11-05) — 주일 기준으로 센다. 그 주의 주일이 성탄 N주일이면 「성탄 N주 X요일」이고, 경계는 주일
 * 이름과 같다(`christmasSundayNo`). 12.25 뒤 첫 주일이 오기 전의 평일(12.25가 월, 화, 일요일인 해의 12.29-12.31)은 그 주에
 * 번호 붙은 주일이 없어 「성탄 후 X요일」이다.
 * @param {string} dateStr  날짜 전용 본문이 있는 성탄 평일(12.29-1.12)
 * @param {string} weekday  「월요일」 등
 * @returns {string}
 */
function christmasWeekdayName(dateStr, weekday) {
  const md = monthDayOf(/** @type {string} */ (sundayOfWeek(dateStr)));
  return md >= "12.01" && md <= "12.25" ? `성탄 후 ${weekday}` : `성탄 ${christmasSundayNo(md)}주 ${weekday}`;
}

/**
 * 그날의 격자 평일이 날짜 전용 본문을 받으면 제목(`DATED_WEEKDAY_NAMES`), 아니면 undefined. 「성탄 N일 전」은 본문의 이름 그대로이고,
 * 본문 이름이 모두 「성탄주간」인 성탄 평일만 주일 기준의 이름을 만든다(`christmasWeekdayName`).
 * @param {string} dateStr @param {LiturgicalCoord} coord
 * @returns {string | undefined}
 */
function datedWeekdayNameOf(dateStr, coord) {
  if (coord.type !== "weekday" || !coord.weekday) return undefined;
  const e = DATED_WEEKDAY_NAMES[monthDayOf(dateStr)];
  if (!e || e.season !== coord.season) return undefined;
  return e.season === "christmas" ? christmasWeekdayName(dateStr, WEEKDAY_LABEL[coord.weekday]) : e.name;
}

/**
 * 격자 전례일의 표시명. 고유명 평일(위 표)은 그 이름을, 날짜 전용 본문을 받는 평일은 그 본문의 이름을 쓰고,
 * 그 밖은 절기 위치에서 만든다(「연중 3주일」 · 「사순 2주 화요일」). 성 목 · 금 · 토는 이동 축일 행이 따로 있으므로
 * 격자는 「성주간 X요일」이다 — 이동 축일 행의 이름을 빌리면 같은 본문이 후보 둘에 붙는다.
 * @param {string} dateStr @param {LiturgicalCoord} coord
 * @param {string | undefined} proper  `properWeekdayNameOf(dateStr, coord)` — 호출하는 쪽(gridObservance)이 표지에도 쓰므로 한 번 센 값을 받는다
 * @returns {string}
 */
function gridName(dateStr, coord, proper) {
  const s = SEASON_LABEL[coord.season];
  if (coord.type === "sunday") return coord.week === null ? s + " 주일" : s + " " + coord.week + "주일";
  const w = coord.weekday ? WEEKDAY_LABEL[coord.weekday] : "";
  if (proper) return proper;
  const dated = datedWeekdayNameOf(dateStr, coord);
  if (dated) return dated;
  if (coord.week === null && inSpan(dateStr, "holyWeek")) return "성주간 " + w;
  return coord.week === null ? s + " " + w : s + " " + coord.week + "주 " + w;
}

/**
 * 절기 기본색(ADR-036 §8). 성주간은 절기(사순)와 달리 전체가 홍이라 기간 축으로 따로 본다.
 * @type {Record<LiturgicalSeason, LiturgicalColor>}
 */
const SEASON_COLOR = { advent: "violet", christmas: "white", ordinary: "green", lent: "violet", easter: "white" };

/**
 * 그 날의 **절기 기본색**과 선택 대체색(§6.4 결정 순서의 첫 단계 — 지정 전례일이 덮기 전의 바탕). 성주간
 * (성지주일 ~ 성 토요일)은 전체 홍이다 — 경계는 `spansOf` 의 `holyWeek` 이고 날짜를 따로 비교하지
 * 않는다(§4.10). 대체색은 데이터 `color_alt` 와 같은 뜻 · 같은 3형이다: 대림은 청(대림 3주일은 장미 ·
 * 청 둘 다), 사순 4주일은 장미. 성령강림 · 삼위일체 · 왕이신 그리스도의 색은 그 날의 이동 축일 행이
 * 지정 전례일로 덮는다 — 바탕은 절기만 안다.
 * @param {string} dateStr @param {LiturgicalCoord} coord
 * @returns {{color: LiturgicalColor, alt: import("../types.js").CodeField<LiturgicalColorAlt>}}
 */
function seasonColorOf(dateStr, coord) {
  if (inSpan(dateStr, "holyWeek")) return { color: "red", alt: null };
  const color = SEASON_COLOR[coord.season];
  if (coord.season === "advent") {
    return { color, alt: coord.type === "sunday" && coord.week === 3 ? ["rose", "blue"] : "blue" };
  }
  if (coord.season === "lent" && coord.type === "sunday" && coord.week === 4) return { color, alt: "rose" };
  return { color, alt: null };
}

/**
 * ① 격자 전례일 — 정의 표에 행이 없어 절기 위치에서 **합성**한다(§5.5). id 는
 * `grid:<season>-<week|x>-<type>[-<weekday>]`, precedence 는 §6.1 우선순위표(절기 주일 2 · 연중 주일 5 ·
 * 평일 8). 색은 절기 기본색이다(§6.4 — ADR-036 §8 「격자일 레코드의 color 는 절기 위치에서 파생한 절기
 * 기본색」). 그날의 색은 이 바탕 위에 지정 전례일이 덮는다(`dayColorsOf`).
 *
 * 고유명 평일(위 표의 여섯 날)에는 `properWeekday: true` 를 단다 — 그 밖의 날에는 키가 없다. 절기 위치가 `(lent, null,
 * weekday)` 로 같은 날 가운데 어느 날이 고유한 이름을 가졌는지는 엔진만 안다(같은 절기 위치의 성 목 · 금 · 토 격자는 「성주간
 * X요일」이라 표지가 없다). 뷰가 절기 위치로 다시 가려내지 않고 이 표지를 읽는다 — 캘린더 칸 이름(PR #348 리뷰).
 * @param {string} dateStr @param {LiturgicalCoord} coord
 * @returns {Observance}
 */
function gridObservance(dateStr, coord) {
  const week = coord.week === null ? "x" : String(coord.week);
  const ordinarySunday = coord.type === "sunday" && coord.season === "ordinary";
  const base = seasonColorOf(dateStr, coord);
  const proper = properWeekdayNameOf(dateStr, coord);
  /** @type {Observance} */
  const obs = {
    id: GRID_PREFIX + coord.season + "-" + week + "-" + coord.type + (coord.weekday ? "-" + coord.weekday : ""),
    kind: "temporal",
    name: gridName(dateStr, coord, proper),
    aliases: null,
    season: coord.season,
    week: coord.week,
    type: coord.type,
    rank: coord.type === "weekday" ? "feria" : ordinarySunday ? "sunday" : "privileged_sunday",
    precedence: coord.type === "weekday" ? 8 : ordinarySunday ? 5 : 2,
    color: base.color,
    color_alt: base.alt,
  };
  if (proper) obs.properWeekday = true;
  return obs;
}

// ── §4.9 · §6.5 옮김 계산 캐시 ──

/**
 * 옮김 계산의 빈 결과 — 네 필드를 **모두** 갖는다. §5.5 가 `optionals` 까지 읽으므로 둘만 있으면
 * `undefined` 접근이다(§6.5 마지막 단락).
 * @returns {TransferPass}
 */
function EMPTY_PASS() {
  return { arrivals: new Map(), departures: new Map(), optionals: new Map(), defects: [] };
}

/**
 * 연도 `y` 의 옮김 계산(§4.9 `transferCache` · §6.5 연도 경계). 캐시에는 **완전한** 계산 결과만 들어간다 —
 * `y−1` 의 이월 없는 **임시** 계산을 돌려 `y` 로 넘어온 축일(해 넘김)을 얻고, 그것을 이월로 `y` 의 옮김 계산을
 * 만든다. 임시 계산은 캐시에 넣지 않는다(`y−1` 을 조회하면 그때 `y−2` 의 해 넘김으로 따로 완전하게 만든다).
 * 두 계산에 **같은** 활성화 집합을 넘긴다 — 다른 집합을 보면 12월 결과가 어긋난다. 깊이 1 로 충분한지는
 * 실데이터 불변식(검토 문서 I-7a)이 1900~2100 에서 지킨다.
 * @param {CalendarIndex} index @param {number} y
 * @returns {TransferPass}
 */
function transfersOf(index, y) {
  const hit = transferCache.get(y);
  if (hit) return hit;
  const prev = computeTransfers(index, y - 1, new Map(), activatedOptionals);
  const pass = computeTransfers(index, y, spillOf(prev, y), activatedOptionals);
  transferCache.set(y, pass);
  return pass;
}

/**
 * 전년도 계산이 `y` 로 넘긴 옮겨 온 축일 — 날짜가 `y` 이고 `from` 이 전년도인 것(§6.5 연도 경계). `from` 거름은
 * 이중 안전장치다 — 다음 해 배정(`nextYearSeats`)은 별도 맵이라 애초에 옮김 계산의 옮겨 온 축일에 섞이지 않는다.
 * @param {TransferPass} prev @param {number} y
 * @returns {Map<string, Candidate[]>}
 */
function spillOf(prev, y) {
  const head = String(y).padStart(4, "0") + "-";
  const prevHead = String(y - 1).padStart(4, "0") + "-";
  /** @type {Map<string, Candidate[]>} */
  const seed = new Map();
  for (const [d, cs] of prev.arrivals) {
    if (!d.startsWith(head)) continue;
    const spilled = cs.filter((c) => typeof c.from === "string" && c.from.startsWith(prevHead));
    if (spilled.length) seed.set(d, spilled);
  }
  return seed;
}

/**
 * 선택 봉헌 활성화 집합을 바꾼다(§6.2 활성화 계약 — 옮겨 지키기로 한 축일은 원래 날짜에서 목적지 주일로 옮겨 온 축일이
 * 된다). **집합이 실제로 바뀔 때만** 옮김 계산 캐시를 비운다(§4.9) — 같은 집합을 다시 넣으면 옮김 계산을 다시
 * 하지 않는다. v1 은 호출하는 곳이 없다 — 빈 집합이다(설계서 미결15). 호출하는 곳이 생기면 옮김 계산으로 만든 표인 지키는 날의 표
 * (`keptDayTable`)와 연도를 붙인 이름 검색의 해마다의 표(`yearDayTables`)도 함께 비워야 한다(코드 리뷰 2026-11-17).
 * @param {Iterable<string>} ids 켤 전례일 id
 * @returns {boolean} 바뀌었으면 참
 */
function setActivatedOptionals(ids) {
  const next = new Set(ids);
  if (next.size === activatedOptionals.size && [...next].every((id) => activatedOptionals.has(id))) return false;
  activatedOptionals.clear();
  for (const id of next) activatedOptionals.add(id);
  transferCache.clear();
  return true;
}

// ── §5.5 resolveDate — 후보 집합 ──

/**
 * 그 날짜에 걸린 `periods` 행(배너용 겹침 표시) — 우선순위 비교에 참여하지 않으므로 후보가 아니다.
 * 해를 넘기는 기간(예: `12.25 ~ 01.05`)도 받는다.
 * @param {CalendarIndex} index @param {string} md "MM.DD"
 * @returns {LiturgicalPeriod[]}
 */
function periodsOn(index, md) {
  /** @type {LiturgicalPeriod[]} */
  const out = [];
  for (const p of index.periods) {
    const inside = p.from <= p.to ? md >= p.from && md <= p.to : md >= p.from || md <= p.to;
    if (inside) out.push(p.period);
  }
  return out;
}

/**
 * 그 날짜의 **고유** 전례일 — §5.5 출처 ② 양력 날짜 · ③ 음력(둘 다 월별 축일) · ④ 규칙 파생(① 격자는 따로 합성한다).
 * 같은 행이 두 출처에서 오면 한 번만 낸다. 순서는 뜻이 없다 — 표시 순서와 지정 전례일은 우선순위가 정한다
 * (`compareCandidates`). 음력 표 범위 밖 연도는 ③ 이 빈다(§2).
 * @param {CalendarIndex} index @param {string} dateStr
 * @returns {Observance[]}
 */
function ownObservancesOn(index, dateStr) {
  const y = parseInt(dateStr.slice(0, 4), 10);
  const rows = [
    ...(movableOf(index, y).get(dateStr) || []),
    ...(index.sanctoralByDate.get(monthDayOf(dateStr)) || []),
  ];
  const lunar = lunarDatesOf(index.kasi, y);
  for (const key of Object.keys(lunar)) {
    if (lunar[key] === dateStr) rows.push(...(index.sanctoralByLunar.get(key) || []));
  }
  /** @type {Observance[]} */
  const out = [];
  const seen = new Set();
  for (const r of rows) {
    if (seen.has(r.id)) continue;
    seen.add(r.id);
    out.push(r);
  }
  return out;
}

// ── §6.1 · §6.2 우선순위표 · 지정 전례일 · 재분류 (B1) ──

/** 성주간의 가상 후보 id(§6.5 `guard`) — 표에 없고 후보로 내지 않는다. */
const GUARD_ID = GUARD_PREFIX + "holy-week";

/**
 * 성지주일 다음 날부터 성 토요일까지(`spansOf().holyWeekAfterPalm`, §4.10)의 가상 후보. 그 안의 날에는 유효
 * precedence 1 · `transferable: false` 인 합성 후보 하나, 밖의 날에는 빈 배열이다. 지정 전례일 · 재분류
 * (`settle`)의 순위에만 들어가 그 기간의 prec 7 축일을 생략시킨다 — 부활 8일의 평일 축일은 그날 지키고(책자,
 * 사용자 결정 2026-10-24), 성지주일의 축일은 그날 기념한다(기도서 「절기주일에 지켜야 한다면 기념한다」, 사용자 결정
 * 2026-11-07 → R-6.3-holy-week-guard). 옮김 계산은 이것을 보지 않는다(주요축일은 그날 지키고
 * 그날의 대축일이나 주일보다 후순위일 때만 옮긴다). 그날의 후보(§5.5 출처 ①~⑤)로는 내지 않는다 — 뷰에 보이지 않는다.
 * @param {string} dateStr
 * @returns {Candidate[]}
 */
function guardCandidates(dateStr) {
  if (!inSpan(dateStr, "holyWeekAfterPalm")) return [];
  return [{
    observance: {
      id: GUARD_ID, kind: "temporal", name: "성주간", aliases: null,
      rank: null, precedence: 1, transferable: false, transfer_to: null, color: null, color_alt: null,
    },
    status: "proper",
  }];
}

/**
 * 지정 자격이 없는 지향 · 이름 줄 — 사계재(규칙 종류)와 기념일(`rank`). 이름이 아니라 구조 필드로
 * 판별하고, 표(`kind`)를 보지 않는다 — 기념일은 월별 축일 표와 이동 축일 표 양쪽에 있다(→ R-6.1-ineligible).
 * @param {Observance} obs
 */
function isIneligible(obs) {
  return obs.rank === "commemoration" || !!(obs.rule && obs.rule.kind === "ember_wfs");
}

/**
 * 지정 판정의 **유효 precedence**(→ R-6.1-ladder) — 낮을수록 우선. `precedence: null` 은 정렬 최하위
 * (등급이 없다), 지향 · 이름 줄은 9(등급은 있지만 그날의 독서를 정하지 않는다 — → R-6.1-ineligible),
 * A 특례(`outranks_sunday`)는 1 과 2 사이라 1.5, 그 밖은 데이터 값 그대로다. **`rank` 로 비교하지
 * 않는다** — `major_feast` 가 3 · 4 · 6 으로 갈린다.
 *
 * 명절(설, 추석)은 데이터 값 0 그대로라 주일보다도 선순위다. 「2027 전례독서」 책자 최종본이 2027-02-07(연중 주일)을
 * 설날 독서로 지켰다(ADR-036 §7 규칙 5, 사용자 결정 2026-11-15. 2026-11-09에 신부님 확인으로 정했던 「주일이 먼저」를
 * 되돌렸고, 교회력 주제 문서의 「나중에 점검할 항목」에 있다).
 * @param {Observance} obs
 * @returns {number}
 */
function effectivePrecedence(obs) {
  const p = obs.precedence;
  if (typeof p !== "number" || !Number.isFinite(p)) return Number.POSITIVE_INFINITY;
  if (isIneligible(obs)) return 9;
  if (obs.outranks_sunday === true) return 1.5;
  return p;
}

/** 범주 순서의 칸(→ R-6.2-tie-ladder) — 옮겨 온 축일 0 > 이동 축일 1 > 월별 축일 2 > 격자 3 > 합성 guard 4. */
function ladderOf(/** @type {Candidate} */ c) {
  const id = c.observance.id;
  if (id.startsWith(GUARD_PREFIX)) return 4;
  if (c.status === "transferred_in") return 0;
  if (id.startsWith(GRID_PREFIX)) return 3;
  return c.observance.kind === "temporal" ? 1 : 2;
}

/**
 * 순위 비교 — 키는 `(유효 precedence, 범주 순서, 고유 본기도, id)` 이고 앞이 선순위다(→ R-6.2-tie-ladder).
 * 고유 본기도(`has_proper`)가 있는 쪽이 먼저인 키는 같은 범주 안에서 우선순위가 같을 때의 순서를 정한다 — prec 7 축일 다섯
 * 쌍 가운데 한쪽만 고유 본기도를 가진 것은 3.01 뿐이라 삼일절이 데이빗 앞에 선다(→ R-6.1-prec7-tie-pairs).
 * 마지막 `id` 사전순은 결정성만 지키는 안전망이다(§5.3과 같은 안정 정렬).
 * @param {Candidate} a @param {Candidate} b
 * @returns {number}
 */
function compareCandidates(a, b) {
  const pa = effectivePrecedence(a.observance);
  const pb = effectivePrecedence(b.observance);
  if (pa !== pb) return pa < pb ? -1 : 1;   // 뺄셈은 ∞ − ∞ 가 NaN 이다
  const la = ladderOf(a);
  const lb = ladderOf(b);
  if (la !== lb) return la - lb;
  const ha = a.observance.has_proper === true ? 0 : 1;
  const hb = b.observance.has_proper === true ? 0 : 1;
  if (ha !== hb) return ha - hb;
  return compareIds(a.observance.id, b.observance.id);
}

/** 순위대로 정렬한 새 배열 — 입력 순서에 기대지 않는다. */
function rankCandidates(/** @type {Candidate[]} */ cands) {
  return [...cands].sort(compareCandidates);
}

/**
 * 겹침이 해마다 달라지는가(§6.5 「고정일끼리는 충돌이 아니다」) — 격자 · 이동 축일 · 음력 명절 ·
 * 옮겨 온 축일 · guard 는 참(격자 · guard 도 `kind: "temporal"` 이다), 월별 축일의 고정 `date` 행은 거짓이다.
 * @param {Candidate} c
 */
function variesByYear(c) {
  if (c.status === "transferred_in") return true;
  const o = c.observance;
  if (o.kind === "temporal") return true;
  return typeof o.lunar === "string" && o.lunar !== "";
}

/**
 * `c` 를 **밀어내는 것 전부** — 순위에서 `c` 보다 앞서고, 둘 중 어느 한쪽이라도 겹침이 해마다 달라지는 후보
 * (guard 포함, 순위 순). 앞선 것이 전부 고정일이면 빈 배열 — 매년 같은 날에 함께 오는 **동시 봉헌**이라 진
 * 쪽도 밀린 것이 아니다(9.29 설립 기념일 · 8.15 광복절 — §6.5 · 미결18). 같은 값의 옮겨 온 축일이 고유 후보를
 * 앞서는 것(→ R-6.2-chain-model)과 규칙일이 고정일을 앞서는 것(→ R-6.2-rule-day-stays)은 순위가 이미 담고 있다.
 *
 * **그날에 남아 있는 것만 센다**(`staying`). 옮김 계산은 그날의 후순위 후보를 순위대로 옮겨 보내며 `staying` 을
 * 줄여 넘긴다 — 고정일 W · 가변 V · 더 낮은 고정일 C 가 함께 있으면 V 가 옮겨 간 뒤 C 에게 남은 상대는 W
 * 뿐이라 C 는 밀린 것이 아니다(옮겨 간 V 를 세면 고정일끼리인 W · C 가 충돌로 둔갑한다, §6.5). `settle` 은
 * 옮겨 간 것을 이미 뺀 순위를 넘기므로 `staying` 이 없다 — 지정 전례일 · 재분류의 「밀렸다」와 옮김 계산의 「밀렸다」가
 * 이 한 함수다(`displacerOf` 가 이것을 읽는다).
 * @param {Candidate[]} ranked @param {Candidate} c
 * @param {Set<Candidate>} [staying] 그날 남아 있는 후보 — 없으면 `ranked` 전부
 * @returns {Candidate[]}
 */
function displacersOf(ranked, c, staying) {
  const i = ranked.indexOf(c);
  return ranked.slice(0, Math.max(i, 0))
    .filter((w) => (!staying || staying.has(w)) && (variesByYear(w) || variesByYear(c)));
}

/**
 * `c` 를 **밀어낸 것** — `displacersOf` 가운데 **실제 후보를 우선**한 최상위, 실제 후보가 없을 때만 guard 다
 * (§6.5 `displacer` — guard 는 `settle` 의 순위에만 있다). 밀어내는 것이 없으면 null.
 * @param {Candidate[]} ranked @param {Candidate} c
 * @param {Set<Candidate>} [staying] 그날 남아 있는 후보 — 없으면 `ranked` 전부
 * @returns {Candidate | null}
 */
function displacerOf(ranked, c, staying) {
  const above = displacersOf(ranked, c, staying);
  return above.find((w) => !w.observance.id.startsWith(GUARD_PREFIX))
    || above.find((w) => w.observance.id.startsWith(GUARD_PREFIX))
    || null;
}

/**
 * 지정 전례일과 재분류(§5.5 상태 목록 · R-6.2-conflict-steps). 그날 남아 있는 후보(`proper` · `transferred_in` —
 * 옮겨 간 것과 선택 봉헌은 순위에 들지 않는다)와 보호 기간의 guard 를 순위대로 세우고, 밀린(`displacerOf`)
 * 고유 후보 가운데
 *  - prec 7 **축일**(`minor_feast` · `transferable` 아님)은 옮기지 않고 그날 `commemorated`(→ R-6.1-prec7-omit —
 *    기도서 「지켜야 한다면 기념한다」와 책자가 그 주일에 이름을 적는 관행, 사용자 결정 2026-10-24). 성지주일을 뺀
 *    성주간에서만 `omitted` 다 — guard 도 밀어낸다(→ R-6.3-holy-week-guard). 부활 8일의 평일에는 밀리지 않아 그날의 대표다(책자는
 *    그 성인의 색, 독서는 그날 평일 것 — 사용자 결정 2026-10-24). `transferable` 인 축일 셋도 성주간에 그날 남았으면
 *    `omitted` 다 — guard 에만 밀려 옮김 계산이 옮기지 않았어도(옮김 계산은 guard 를 보지 않는다) 성주간의 prec 7 은
 *    생략이다(그 셋의 날짜는 성주간에 들지 않아 실데이터에는 없다),
 *  - `commemorate_only`(교구 설립일. 지역 축일 표라 아직 싣지 않아 실데이터에는 없다)는 `commemorated` — 둘 다
 *    `displacedBy` 를 싣는다.
 * 나머지는 그대로다 — 격자, 지향 · 이름 줄, `precedence: null`, `transferable: false` 인 상위 축일, 동시
 * 봉헌에서 후순위인 쪽, 옮길 날 수의 상한을 넘겨 옮기지 못한 축일(`defects` — §6.5). 옮겨진 축일은 옮김 계산이 이미
 * `transferred_out` 으로 냈다.
 *
 * `official` 은 순위에서 처음 오는 **실제** 후보 가운데 지정 자격이 있고(유효 precedence ≤ 8) 재분류 뒤에도
 * `proper` · `transferred_in` 인 것이다 — guard 는 후보가 아니라 지정 전례일이 되지 않는다(성주간 평일의 지정 전례일은
 * 격자다). 격자가 언제나 있으므로 유효한 날짜에는 지정 전례일이 있다.
 * @param {string} dateStr @param {Candidate[]} cands 그날의 후보 전부(옮겨 간 축일 · 선택 봉헌 포함)
 * @returns {{candidates: Candidate[], official: Candidate | null}} candidates 는 입력과 같은 순서 — 재분류된 것만 새 객체
 */
function settle(dateStr, cands) {
  const staying = cands.filter((c) => c.status === "proper" || c.status === "transferred_in");
  const ranked = rankCandidates([...staying, ...guardCandidates(dateStr)]);
  /** @type {Map<Candidate, Candidate>} */
  const reclassified = new Map();
  for (const c of staying) {
    if (c.status !== "proper") continue;   // 옮겨 온 축일은 다시 밀리지 않는다(→ R-6.2-first-come)
    const o = c.observance;
    const minor = o.rank === "minor_feast";
    const commemorate = o.transfer_to === "commemorate_only";
    if (!minor && !commemorate) continue;   // 옮길 수 있는 주요축일은 밀리면 옮김 계산이 이미 옮겼다
    const by = displacerOf(ranked, c);
    if (!by) continue;
    // 옮길 수 있는 축일이 proper 로 남았으면 옮김 계산이 옮기지 않은 것이다 — 성주간이면 guard 에만 밀린 것이라 생략(성주간의
    // prec 7 은 생략), 밖에서는 옮길 날 수의 상한에 걸린 것(`defects`)이다
    const omit = minor && inSpan(dateStr, "holyWeekAfterPalm");
    // 그 밖에서 밀린 축일(옮길 수 없는 prec 7)은 그날 기념한다(→ R-6.1-prec7-omit) — 성지주일 · 부활대축일 · 부활 2주일에 걸린 것도
    const kept = minor && !omit && o.transferable !== true;
    if (omit || kept || commemorate) reclassified.set(c, { observance: o, status: omit ? "omitted" : "commemorated", displacedBy: by.observance.id });
  }
  const after = (/** @type {Candidate} */ c) => reclassified.get(c) || c;
  const official = ranked.map(after).find((c) =>
    !c.observance.id.startsWith(GUARD_PREFIX)
    && (c.status === "proper" || c.status === "transferred_in")
    && effectivePrecedence(c.observance) <= 8) || null;
  return { candidates: cands.map(after), official };
}

// ── §6.2 · §6.5 옮김 계산 (B1) ──

/** 옮길 날 수의 상한(§6.5) — 실측으로 가장 멀리 옮긴 축일은 16일 뒤로 간다(부활 3.26 인 해 성지주일의 요셉 → 부활 2주 화요일 — 수태고지가 월요일에 먼저 배정된다, → R-6.3-guard-order). 넘으면 옮기지 않고 `defects` 에 적는다. */
const MAX_SHIFT = 30;

/** 선택 봉헌 목적지 — `transfer_to` 여섯 값 가운데 밀려 옮김이 아닌 넷(→ R-6.2-destinations). */
const OPTIONAL_KINDS = new Set(["nearby_sunday", "sunday_0102_0108", "sunday_1030_1105", "easter7_sunday"]);

/** @typedef {{observance: Observance, origin: string, dest: string}} OptionalObservance */
/** @typedef {{nextArrivals: Map<string, Candidate[]>, nextDepartures: Map<string, Candidate[]>}} NextYearSeats */

/**
 * 선택 봉헌의 목적지 주일(→ R-6.2-destinations · R-6.2-nearby-sunday). 기원이 주일이면 `nearby_sunday` 는
 * 그날 자신을 내고, 공현 · 모든 성인도 그날이 창 안의 주일이라 같은 날을 낸다 — 호출하는 쪽이 「목적지 없음」으로 거른다.
 * @param {string | null | undefined} kind @param {string} origin @param {number} y
 * @returns {string | null}
 */
function optionalDestOf(kind, origin, y) {
  switch (kind) {
    case "nearby_sunday": return nearestSunday(origin);
    case "sunday_0102_0108": return firstSundayAfter(toKey(y, 1, 1));     // 1.2~1.8 의 주일
    case "sunday_1030_1105": return firstSundayAfter(toKey(y, 10, 29));   // 10.30~11.5 의 주일
    case "easter7_sunday": return shift(yearAnchors(y).easter, 42);       // 승천 뒤 주일(부활 7주일)
    default: return null;
  }
}

/**
 * 그해의 선택 봉헌(§6.2) — 0단계 선색인의 재료. 순위와 무관하고 그해 앵커와 표만 본다 — 옮김 계산을 요구하지
 * 않으므로 다음 해 배정(`nextYearSeats`)이 재귀 없이 호출한다. 목적지가 그날 자신이면(그날이 주일) 없다.
 * 순서는 기원 날짜 → id 다(표의 행 순서에 기대지 않는다).
 * @param {CalendarIndex} index @param {number} y
 * @returns {OptionalObservance[]}
 */
function optionalObservancesOf(index, y) {
  /** @type {OptionalObservance[]} */
  const out = [];
  const add = (/** @type {Observance} */ o, /** @type {string} */ origin) => {
    const dest = optionalDestOf(o.transfer_to, origin, y);
    if (dest && dest !== origin) out.push({ observance: o, origin, dest });
  };
  for (const [md, rows] of index.sanctoralByDate) {
    const origin = toKey(y, parseInt(md.slice(0, 2), 10), parseInt(md.slice(3, 5), 10));
    if (!parseDate(origin)) continue;   // 02.29 는 윤년에만
    for (const o of rows) if (o.transfer_to && OPTIONAL_KINDS.has(o.transfer_to)) add(o, origin);
  }
  for (const o of index.temporal) {
    if (!o.transfer_to || !OPTIONAL_KINDS.has(o.transfer_to)) continue;
    for (const origin of new Set(evalRule(o.rule, y))) add(o, origin);
  }
  return out.sort((a, b) => (a.origin !== b.origin ? (a.origin < b.origin ? -1 : 1) : compareIds(a.observance.id, b.observance.id)));
}

/**
 * 다음 해 배정(§6.5) — 옮겨 지키기로 한 선택 봉헌이 `year + 1` 에 **배정된 날**(막는다)과 **비운 기원**(연다). 목적지
 * 탐색이 실제로 해를 넘길 때만 호출한다(§4.9 — 다음 해 computus 를 미리 돌리지 않는다). 별도 맵이라 옮김 계산의
 * 옮겨 온 축일 · 옮겨 간 축일에 섞이지 않는다 — 캐시에도 해 넘김에도 불변식의 셈에도 들어가지 않는다.
 * @param {CalendarIndex} index @param {number} year @param {Set<string>} activated
 * @returns {NextYearSeats}
 */
function nextYearSeats(index, year, activated) {
  /** @type {NextYearSeats} */
  const seats = { nextArrivals: new Map(), nextDepartures: new Map() };
  for (const o of optionalObservancesOf(index, year + 1)) {
    if (!activated.has(o.observance.id)) continue;   // 옮겨 지키지 않는 것은 날짜를 차지하지 않는다(§6.2)
    pushTo(seats.nextArrivals, o.dest, /** @type {Candidate} */ ({ observance: o.observance, status: "transferred_in", from: o.origin }));
    pushTo(seats.nextDepartures, o.origin, /** @type {Candidate} */ ({ observance: o.observance, status: "transferred_out", to: o.dest }));
  }
  return seats;
}

/**
 * 밀려 옮김에 참여하는가 — `transferable` ∧ 우선순위가 있고 ∧ 「기념만」이 아니다(§6.2). 목적지는 `transfer_to`
 * 값과 무관하게 언제나 다음 빈 날이다 — 선택 봉헌 종류도 충돌로는 다음날로 간다(2049 주의 봉헌).
 * @param {Observance} o
 */
function movesOnConflict(o) {
  return o.transferable === true && typeof o.precedence === "number" && o.transfer_to !== "commemorate_only";
}

/**
 * 연도 `year` 의 옮김 계산(→ R-6.5-year-pass) — 연도 캐시를 채울 때 한 번 돈다(`transfersOf`).
 *
 * **0단계 — 선택 봉헌 선색인.** 목적지가 기원보다 앞일 수 있어(2028 주의 봉헌 2.2 → 1.30) 날짜 루프 전에 한
 * 해를 깐다. 옮겨 지키기로 한 것은 실제로 옮기고(원래 날짜 `transferred_out` · 목적지 `transferred_in` — 밀린 것이 아니라
 * 택한 것이라 `displacedBy` 가 없다), 옮겨 지키지 않는 것은 목적지 주일에 `optional` 로만 넣는다(§6.2 활성화 계약).
 *
 * **1단계 — 날짜 순 밀려 옮김.** 그날의 후보(고유 전례일 — 옮겨 지키기로 한 선택 봉헌은 뺀다 — · 격자 · 옮겨 온 축일)를
 * 지정 판정과 같은 순위(`rankCandidates`)로 세우고, 옮길 수 있는 고유 후보가 밀렸으면(`displacerOf` —
 * `settle` 의 「밀렸다」와 같은 판정) 다음 빈 날로 보낸다. 보호 기간의 guard 는 여기 넣지 않는다 — 성주간 ·
 * 부활 8일의 주요축일은 그날 지키고 그날의 대축일이나 주일(실제 후보)보다 후순위일 때만 옮긴다(→ R-6.3-holy-week-guard).
 * 옮겨 간 것은 그날의 남은 후순위 후보를 밀지 못한다(`staying`). 옮겨 온 축일은 다시 옮기지 않는다(→ R-6.2-first-come). 옮길 날 수가
 * `MAX_SHIFT` 를 넘으면 옮기지 않고 `defects` 에 적는다 — 그 축일은 기원 날짜에 `proper` 로 남는다.
 *
 * 빈 날은 「`c` 보다 높은 고유 후보가 없고(같은 값은 `c` 가 민다 — → R-6.2-chain-model), 옮겨 온 후보가
 * 없다(우선순위 무관 — → R-6.2-first-come)」이다 — 보호 기간은 막지 않는다. 다만 **보호 기간 안에서 밀린** 축일은
 * 그 자리에서 배정하지 않고 모아 두었다가, 그 기간을 다 돈 뒤 **서열 순**(유효 precedence — 같으면 밀린 순서, 곧
 * 원래 날짜 순)으로 부활 2주 월요일부터 빈 날을 찾는다(→ R-6.3-guard-destination — 2027 책자: 성 목요일의
 * 수태고지 → 4.5; → R-6.3-guard-order — 부활 3.26 인 해: 수태고지 4.3 · 요셉 4.4). 옮겨 온 축일에 밀린 옮길 수 있는
 * 축일도 다른 충돌과 같이 다음 빈 날로 옮긴다(연쇄 — → R-6.2-chain-model; 옮길 수 없는 축일은 `settle` 이 그날
 * 기념으로 낸다). 해를 넘긴 날짜에서는 이 계산이
 * 이미 그리로 넘긴 옮겨 온 축일과 다음 해 배정(`nextYearSeats`)을 **함께** 본다 — 한쪽만 보면 12월 축일 둘이 같은
 * 1월 날에 배정된다.
 *
 * 순수 함수다 — 본당 설정을 보지 않고(지역 축일은 옮김에 영향을 주지 않는다 — §4.9), `seed`(전년도 옮김 계산이
 * 넘긴 옮겨 온 축일)의 배열은 복제해서 쓰며 인자를 바꾸지 않는다.
 * @param {CalendarIndex} index @param {number} year
 * @param {Map<string, Candidate[]>} seed @param {Set<string>} activated 호출자가 반드시 넘긴다(기본값 없음)
 * @returns {TransferPass}
 */
function computeTransfers(index, year, seed, activated) {
  // 연도는 데이터가 아니라 코드가 넘긴다(공개 래퍼가 날짜를 먼저 검사한다) — 정수가 아니면 날짜 루프가
  // 끝나지 않으므로(`NaN` 이면 접두사가 「0NaN-」으로 맞물린다) 조용히 넘기지 않고 크게 실패한다(§2 ③)
  if (!Number.isInteger(year)) throw new Error(`computeTransfers: year must be an integer, got ${year}`);
  const head = String(year).padStart(4, "0") + "-";
  /** @type {TransferPass} */
  const pass = EMPTY_PASS();
  const { arrivals, departures, optionals, defects } = pass;
  for (const [d, cs] of seed) arrivals.set(d, [...cs]);   // 호출자의 배열에 push 하지 않는다

  // ── 0단계: 선택 봉헌 선색인
  for (const o of optionalObservancesOf(index, year)) {
    if (activated.has(o.observance.id)) {
      pushTo(arrivals, o.dest, /** @type {Candidate} */ ({ observance: o.observance, status: "transferred_in", from: o.origin }));
      pushTo(departures, o.origin, /** @type {Candidate} */ ({ observance: o.observance, status: "transferred_out", to: o.dest }));
    } else {
      pushTo(optionals, o.dest, /** @type {Candidate} */ ({ observance: o.observance, status: "optional", from: o.origin }));
    }
  }

  /**
   * 그날 순위에 드는 고유 후보 — 고유 전례일(`ownObservancesOn`)과 격자에서 옮겨 지키기로 한 선택 봉헌을 뺀 것. 저녁 전례는
   * 순위에 들지 않는다(→ R-6.1-evening) — 성 토요일의 주요축일을 미는 것은 부활밤이 아니라 성 토요일 행(prec 1)이다.
   */
  const ownAt = (/** @type {string} */ d, /** @type {Map<string, Candidate[]>} */ gone) => {
    const left = (gone.get(d) || []).map((x) => x.observance.id);
    /** @type {Candidate[]} */
    const out = ownObservancesOn(index, d)
      .filter((o) => !left.includes(o.id) && !isEveningLiturgy(o))
      .map((o) => ({ observance: o, status: "proper" }));
    const coord = coordOf(d, index.ordinal);
    if (coord) out.push({ observance: gridObservance(d, coord), status: "proper" });
    return out;
  };

  /** @type {NextYearSeats | null} */
  let seats = null;   // 지연 — 목적지 탐색이 해를 넘길 때만 다음 해 앵커를 계산한다(§4.9)
  /** `c` 가 `dest` 에서 앞설 수 있으면 빈 날이다(§6.5 `isFree`). */
  const isFree = (/** @type {string} */ dest, /** @type {Candidate} */ c) => {
    const next = dest.startsWith(head) ? null : (seats ??= nextYearSeats(index, year, activated));
    // 옮겨 온 축일이 하나라도 있으면 우선순위와 무관하게 찬 날(→ R-6.2-first-come)
    if ((arrivals.get(dest) || []).length || (next && (next.nextArrivals.get(dest) || []).length)) return false;
    // 그날의 고유 후보 가운데 c 보다 높은 것이 없다 — 같은 값은 c 가 민다(→ R-6.2-chain-model). 보호 기간은
    // 막지 않는다 — 성 금요일 · 부활대축일 같은 실제 후보가 막고, 성 토요일은 성 토요일 행(prec 1)이 막는다(부활밤은
    // 저녁 전례라 순위에 없다, → R-6.1-evening)
    const mine = effectivePrecedence(c.observance);
    return !ownAt(dest, next ? next.nextDepartures : departures).some((w) => effectivePrecedence(w.observance) < mine);
  };

  // ── 1단계: 밀려 옮김 — 1.1 → 12.31 날짜 순. next_day 는 앞으로만 가므로 d 에 이르면 arrivals.get(d) 는 완성돼 있다
  // (보호 기간에서 밀린 축일은 그 기간 뒤에만 배정되므로, 기간을 다 돌 때까지 미뤄 배정해도 이 성질은 그대로다)
  const guard = spansOf(year).transferGuard[0];   // 성지주일 ~ 부활 2주일(§4.10)
  const afterGuard = shift(guard.to, 1);           // 부활 2주 월요일 — 그 안에서 밀린 축일의 목적지 하한(→ R-6.3-guard-destination)
  /** 보호 기간 안에서 밀려 자리를 기다리는 축일 — 밀린 순서(날짜 → 그날 순위)대로 쌓인다(→ R-6.3-guard-order). */
  /** @type {Array<{c: Candidate, from: string, displacedBy: string}>} */
  const held = [];
  /** `c` 를 `from` 에서 `start` 부터 찾은 첫 빈 날로 옮긴다 — 상한을 넘으면 옮기지 않고 `defects` 에 적는다(거짓). */
  const seat = (/** @type {Candidate} */ c, /** @type {string} */ from, /** @type {string} */ start, /** @type {string} */ displacedBy) => {
    let dest = start;
    while (dayDiff(from, dest) <= MAX_SHIFT && !isFree(dest, c)) dest = shift(dest, 1);
    if (dayDiff(from, dest) > MAX_SHIFT) { defects.push(c.observance.id); return false; }
    pushTo(arrivals, dest, /** @type {Candidate} */ ({ observance: c.observance, status: "transferred_in", from, displacedBy }));
    pushTo(departures, from, /** @type {Candidate} */ ({ observance: c.observance, status: "transferred_out", to: dest, displacedBy }));
    return true;
  };
  for (let d = toKey(year, 1, 1); d.startsWith(head); d = shift(d, 1)) {
    if (d === afterGuard) {
      // 서열 순(유효 precedence) — 같으면 밀린 순서 그대로(안정 정렬). 부활 3.26 인 해는 성 토요일에 밀린 수태고지(prec 3)가
      // 먼저 밀린 요셉(prec 6)보다 먼저 4.3 에 배정된다(→ R-6.3-guard-order — 영국 Common Worship 의 요셉 규칙과 같다)
      held.sort((a, b) => {
        const pa = effectivePrecedence(a.c.observance);
        const pb = effectivePrecedence(b.c.observance);
        return pa === pb ? 0 : pa < pb ? -1 : 1;
      });
      for (const h of held) seat(h.c, h.from, afterGuard, h.displacedBy);
    }
    // 옮길 수 있는 고유 전례일이 없는 날은 옮겨 간 축일이 생기지 않는다(옮겨 온 축일은 다시 옮기지 않는다) — 순위를 세우지 않는다
    if (!ownObservancesOn(index, d).some(movesOnConflict)) continue;
    // guard 는 넣지 않는다 — 보호 기간이 주요축일을 밀지 않는다(→ R-6.3-holy-week-guard)
    const ranked = rankCandidates([...ownAt(d, departures), ...(arrivals.get(d) || [])]);
    const staying = new Set(ranked);   // 옮겨 간 것은 남은 후순위 후보를 밀어낼 수 없다
    for (const c of ranked.slice(1)) {   // 순위 순 — 같은 기원이면 정렬 키 순으로 먼저 배정된다(→ R-6.2-first-come)
      if (c.status !== "proper" || !movesOnConflict(c.observance)) continue;   // 옮겨 온 축일 · 격자는 옮기지 않는다
      const by = displacerOf(ranked, c, staying);
      if (!by) continue;   // 앞선 것이 전부 고정일이면 동시 봉헌 — 충돌이 아니다
      const displacedBy = by.observance.id;   // 실제로 밀어낸 것의 최상위 — ranked[0] 이 아닐 수 있다
      if (inSpan(d, "transferGuard")) {
        // 보호 기간(성지주일 ~ 부활 2주일) 안에서 밀렸다 — 그 기간을 다 돈 뒤 서열 순으로 배정한다(위). 그날의 남은 후순위 후보에게는
        // 이미 옮겨 간 것이다(목적지가 상한을 넘는 것은 합성 표에서만 — 실측 최장 16일)
        held.push({ c, from: d, displacedBy });
        staying.delete(c);
        continue;
      }
      if (seat(c, d, shift(d, 1), displacedBy)) staying.delete(c);
    }
  }
  return pass;
}

// ── §6.4 전례색 · §6.3 재일 (B1) ──

/** 사계재 후보인가 — 규칙 종류로 판별한다(이름 아님, → R-6.1-ineligible). */
function isEmber(/** @type {Observance} */ obs) {
  return !!(obs.rule && obs.rule.kind === "ember_wfs");
}

/**
 * 그날의 색(→ R-6.4-color-order): 절기 기본색(격자 전례일의 색)을 깔고 → 지정 전례일의 색이 덮고 →
 * 성주간 · 부활 8일(`holyWeek` ∪ `easterOctave`, §4.10)에는 이동 축일인 지정 전례일이 덮지 못한다(E−1 의 지정 전례일은 성 토요일
 * 행 — 부활밤은 저녁 전례라 색에 참여하지 않는다, → R-6.1-evening). 그날 지키는 월별 축일(주요축일 — 제자리든 옮겨 왔든,
 * 부활 8일 평일의 축일)이 지정 전례일이면 그 축일 색이다(→ R-6.3-holy-week-guard — 성주간의 prec 7 축일은 생략되어 지정 전례일이 되지 않는다). 지정 전례일의 색이 비었으면
 * 바탕이 남는다. 대체 독서인 축일(2.11 병자를 위한 기도일)의 색도 덮지 않는다 — 그 본문을 고를 때만 쓴다(사용자 결정 2026-11-07, ADR-038 §3). 사계재 날은 **자**다(→ R-6.4-ember-color):
 * 바탕이 남으면(지정 전례일이 격자) 그날 색이 자이고, 축일이 덮으면 그 색이 대표로 남고 `colors` 에 자를 앞세워
 * 병기한다(책자의 [자/백] 순). `colors` 는 병기 목록이라 병기가 없는 날은 `[color]` 다. `omitted` ·
 * `commemorated` 후보와 기념일은 색에 기여하지 않는다.
 * @param {string} dateStr @param {Candidate} grid @param {Candidate | null} official @param {Candidate[]} cands
 * @returns {{color: LiturgicalColor | null, colorAlt: import("../types.js").CodeField<LiturgicalColorAlt>, colors: LiturgicalColor[]}}
 */
function dayColorsOf(dateStr, grid, official, cands) {
  const guarded = (inSpan(dateStr, "holyWeek") || inSpan(dateStr, "easterOctave"))
    && !(official && official.observance.kind === "sanctoral");
  const covers = official && official.observance.color && !official.observance.alternate_readings && !guarded;
  const top = covers ? official.observance : grid.observance;
  const color = top.color;
  const colorAlt = top.color_alt ?? null;
  if (!color) return { color: null, colorAlt, colors: [] };
  const ember = cands.find((c) => c.status === "proper" && isEmber(c.observance) && c.observance.color);
  const violet = ember ? ember.observance.color : null;
  if (!violet) return { color, colorAlt, colors: [color] };
  if (top === grid.observance) return { color: violet, colorAlt, colors: [violet] };
  return { color, colorAlt, colors: color === violet ? [violet] : [violet, color] };
}

/**
 * 그날이 재일인가(§6.3 · 기도서 원문 「재일」) — `"major"` 대재일(재의 수요일 · 성 금요일), `"minor"` 소재일(사순
 * 절기 중 주간 40일 · 사계재일 · 성탄절기를 제외한 모든 금요일), 아니면 null. **지정 전례일과 무관하다** — 그날
 * 남아 있는 후보(`proper` · `transferred_in`)와 날짜로 판정한다: 사계재가 지향이어도 그날은 소재일이다.
 * 금요일의 성탄절기는 `spansOf().christmasToBaptism`(§4.10)으로 보고 날짜를 따로 비교하지 않는다
 * (→ R-6.3-friday-fast). 성 목요일은 대축일이고 재일이 아니다(ADR-036 §6) — 사순절기의 대축일 행이 그날
 * 있으면 소재일에서 뺀다. `ResolvedDate` 의 형태를 바꾸지 않으려고 따로 둔 함수다(§6.5 마지막 단락).
 * @param {ResolvedDate} resolved
 * @returns {LiturgicalFast | null}
 */
function fastOf(resolved) {
  if (!resolved || !resolved.coord || !Array.isArray(resolved.candidates)) return null;
  // 그날 지키는 후보 — 저녁 전례(`evening`)는 그날 낮의 재일 판정에 들지 않는다(→ R-6.1-evening)
  const here = resolved.candidates
    .filter((c) => (c.status === "proper" || c.status === "transferred_in") && !c.evening)
    .map((c) => c.observance);
  if (here.some((o) => o.rank === "principal" && o.type === "fast")) return "major";
  if (here.some((o) => o.penitential === true)) return "minor";
  const { season, type, weekday } = resolved.coord;
  if (season === "lent" && type === "weekday") {
    return here.some((o) => o.rank === "principal" && o.type === "feast" && o.season === "lent") ? null : "minor";
  }
  return weekday === "fri" && !inSpan(resolved.date, "christmasToBaptism") ? "minor" : null;
}

// ── §5.5 resolveDate ──

/**
 * 그 날의 후보 **전부**(§5.5) — 출처 다섯: ① 격자 ② 양력 날짜 ③ 음력(②, ③은 월별 축일) ④ 규칙 파생 ⑤ 옮겨 온 축일.
 * ①~④ 가 그 날짜의 고유 후보(`proper`)이고 ⑤ 만 다른 날짜에서 온다 — 다만 저녁 전례(→ R-6.1-evening)는
 * 자리를 옮긴다: 그 날짜로 정의돼 그날 저녁에 드리는 것(부활밤)은 고유 후보에서 빼 끝에 저녁 후보로, 다음 날짜로
 * 정의돼 그날 저녁에 드리는 것(성탄 밤)은 그날의 저녁 후보로 가져온다(`evening: true` · `proper` — 판정에 넣지 않는다).
 * 옮김 계산의 옮겨 간 축일 색인에 있는 고유 후보는 `transferred_out` 으로, 선택 봉헌은 `optional` 로 덧붙는다. 그 위에서
 * B1 이 지정 전례일을 정하고 밀린 고유 후보를 재분류하며(`settle`) 그날의 색을 낸다(`dayColorsOf`). 후보는 하나도
 * 버리지 않는다(ADR-036 §7 「밀린 독서 보존」).
 *
 * 표시 순서(ADR-037 §6): ① 교회력에 따른 축일 · 재일(우선순위 순 — `compareCandidates`) → ② 옮겨 지키는 축일
 * (옮겨 온 축일 → 선택 봉헌, 옮김 계산의 순서) → ③ 나머지(격자) → ④ 저녁 전례(하루의 순서대로 낮 다음 저녁).
 * @param {CalendarIndex} index @param {string} dateStr @param {TransferPass} pass
 * @returns {ResolvedDate | null} 잘못된 날짜면 null
 */
function resolveDateIn(index, dateStr, pass) {
  const coord = coordOf(dateStr, index.ordinal);
  if (!coord) return null;

  /** @type {Map<string, Candidate>} */
  const departed = new Map();
  for (const c of pass.departures.get(dateStr) || []) departed.set(c.observance.id, c);
  // 저녁 전례(→ R-6.1-evening)는 어떤 판정(지정 전례일 · 색 · 재분류 — `settle`)에도 넣지 않는다. 오늘로 정의돼 오늘 저녁에
  // 드리는 것(부활밤)과 내일로 정의돼 오늘 저녁에 드리는 것(성탄 밤 — 12.24 저녁)이 오늘의 저녁 후보이고, 오늘로
  // 정의됐지만 전날 저녁에 드리는 것(12.25 의 성탄 밤)은 오늘의 후보가 아니다. 내일의 전례일은 내일로 정의된 저녁
  // 전례가 있는 날에만 모은다 — 날마다 모으면 조회가 한 번 더 돈다(PR #349 리뷰 — 12.31 엔 다음 해 표까지 만든다).
  const ownRows = ownObservancesOn(index, dateStr);
  const tomorrow = shift(dateStr, 1);
  const eves = index.eveningTomorrowDays;
  /** @type {Observance[]} */
  const eveningRows = [
    ...ownRows.filter((o) => EVENING_LITURGIES[o.id] === 0),
    ...(!eves || eves.has(monthDayOf(tomorrow))
      ? ownObservancesOn(index, tomorrow).filter((o) => EVENING_LITURGIES[o.id] === -1) : []),
  ];
  /** @type {Candidate[]} */
  const feasts = ownRows
    .filter((o) => !isEveningLiturgy(o))
    .map((o) => departed.get(o.id) || { observance: o, status: "proper" });
  /** @type {Candidate[]} */
  const moved = [...(pass.arrivals.get(dateStr) || []), ...(pass.optionals.get(dateStr) || [])];
  /** @type {Candidate} */
  const grid = { observance: gridObservance(dateStr, coord), status: "proper" };

  const { candidates, official } = settle(dateStr, [...feasts, ...moved, grid]);
  const own = candidates.slice(0, feasts.length).sort(compareCandidates);
  // 같은 저녁에 둘 이상이어도 표의 행 순서에 기대지 않는다(C-5.5-5) — 낮의 후보와 같은 키로 줄 세운다.
  /** @type {Candidate[]} */
  const evening = eveningRows.map((o) => ({ observance: o, status: "proper", evening: true }));
  evening.sort(compareCandidates);
  return {
    date: dateStr,
    coord,
    // 표시 순서(§5.5): 그날 낮의 후보(① 축일 · 재일 → ② 옮겨 지키는 축일 → ③ 격자) 다음에 저녁 전례
    candidates: [...own, ...candidates.slice(feasts.length), ...evening],
    official,
    periods: periodsOn(index, monthDayOf(dateStr)),
    ...dayColorsOf(dateStr, grid, official, candidates),
  };
}

// ── §5.3 폴백 매칭 — 구체성 점수 ──

/**
 * @typedef {{
 *   weekday: WeekdayCode | null, abc: "A" | "B" | "C" | null, i2: "I" | "II" | null,
 *   axes?: {season: string, week: number | null, type: string},
 * }} MatchRequest
 */

/** 축 하나의 점수 — 단일 코드 일치 2 · 배열 포함 1 · null 0 · 불일치 -1(§5.3). */
function codeScore(/** @type {unknown} */ v, /** @type {(c: string) => boolean} */ ok) {
  if (v === null || v === undefined) return 0;
  if (Array.isArray(v)) return v.some((c) => typeof c === "string" && ok(c)) ? 1 : -1;
  return typeof v === "string" && ok(v) ? 2 : -1;
}

/**
 * 주기 코드가 그 날과 맞는가. A/B/C 는 주일 주기와, I/II 는 연중 평일 주기와 **따로** 대조한다 —
 * 두 도메인이 겹치지 않으므로 레코드의 코드가 어느 축인지 말해 준다(11.01 모든 성인의 날 A/B/C
 * 가 연중 평일에 와도 주일 주기로 갈린다).
 * @param {string} code @param {MatchRequest} req
 */
function cycleMatches(code, req) {
  if (code === "A" || code === "B" || code === "C") return code === req.abc;
  if (code === "I" || code === "II") return code === req.i2;
  return false;
}

/**
 * 구체성 점수(§5.3) — `weekday` · `year` 두 축의 합, 어느 축이든 불일치면 -1. `axes` 를 주면
 * `season` · `week` · `type` 은 **정확히** 맞아야 한다(폴백 없음 — 절기 위치 경로). 이름 · 날짜 경로는
 * 그 셋을 보지 않는다(레코드가 자기 이름 · 날짜로 이미 정해져 있다).
 * @param {TextRecord} record @param {MatchRequest} req
 * @returns {number}
 */
function matchScore(record, req) {
  if (req.axes) {
    const ax = req.axes;
    if (record.season !== ax.season || (record.week ?? null) !== ax.week || record.type !== ax.type) return -1;
  }
  const w = codeScore(record.weekday, (c) => c === req.weekday);
  if (w < 0) return -1;
  const y = codeScore(record.year, (c) => cycleMatches(c, req));
  if (y < 0) return -1;
  return w + y;
}

/**
 * 최고점 **층** 전부(§5.3) — 한 건이 아니라 한 층이 앞선다. 같은 전례일 키에 의도적으로 공존하는 대체
 * 본기도(`collect_no`) · 독서 세트(`set_no` · `reading_track`)는 점수가 같아 함께 남는다.
 * @param {TextRecord[]} records @param {MatchRequest} req
 * @returns {TextRecord[]}
 */
function topLayer(records, req) {
  let best = -1;
  /** @type {TextRecord[]} */
  const out = [];
  for (const r of new Set(records)) {
    const s = matchScore(r, req);
    if (s < 0 || s < best) continue;
    if (s > best) { best = s; out.length = 0; }
    out.push(r);
  }
  return out;
}

/** 그 날의 매칭 요청 — 요일과 두 주기. 주기는 **지키는 날**(`resolved.date`)의 것이다. */
function requestOf(/** @type {ResolvedDate} */ resolved) {
  return {
    weekday: resolved.coord.weekday,
    abc: sundayCycle(resolved.date),
    i2: weekdayCycle(resolved.date),
  };
}

// ── §5.4 · §5.6 본문 조회 ──

/**
 * 본문 표 하나 → 인덱스(§5.4 권장 인덱스 3). 레코드는 복사하지 않는다. 날짜 · 음력이 있는 레코드는
 * 그 키의 인덱스에만 넣고, 이름만 있는 레코드는 `byName` · `named`에, 셋 다 없는 격자 레코드만
 * `byCoord`에 넣는다 — **이름 · 날짜가 있는 레코드는 폴백 해석을 하지 않는다**(§5.3 판정 규칙 — 성 토요일
 * 독서가 성주간 평일 전체에 퍼지지 않게). 날짜 표기가 깨진 레코드는 어느 인덱스에도 넣지 않는다(§2).
 * @param {any} table
 * @returns {TextIndex}
 */
function buildTextIndex(table) {
  /** @type {TextIndex} */
  const ix = { byDate: new Map(), byLunar: new Map(), byName: new Map(), byCoord: new Map(), named: [] };
  for (const r of rowsOf(table, "entries")) {
    if (typeof r.id !== "string" && typeof r.id !== "number") continue;
    const md = normMonthDay(r.date);
    if (r.date != null && md === null) continue;
    const lunar = typeof r.lunar === "string" && r.lunar !== "" ? r.lunar : null;
    if (md) pushTo(ix.byDate, md, r);
    if (lunar) pushTo(ix.byLunar, lunar, r);
    if (md || lunar) continue;
    const names = namesOfRow(r);
    if (names.length) {
      ix.named.push(r);
      for (const n of new Set(names)) pushTo(ix.byName, n, r);
    } else {
      pushTo(ix.byCoord, coordKey(r.season, r.week, r.type), r);
    }
  }
  return ix;
}

/** 절기 위치 인덱스 키. `week: null` 은 `x`. */
function coordKey(/** @type {unknown} */ season, /** @type {unknown} */ week, /** @type {unknown} */ type) {
  return String(season) + "|" + (week === null || week === undefined ? "x" : String(week)) + "|" + String(type);
}

/**
 * 독서 묶음 다섯 표 → 인덱스. `commons.classes`는 배열이 아니라 **맵**이다(§5.2). 반절 경계 표는 「bookId:장:절+a|b」 키로 찾는다(`halfVerseKey`). 본당 표
 * (`local-observances`)는 축성일 「MM.DD」 키로 찾고(`buildDedicationIndex`), 같은 표의 관구 설립일(`foundedOf`), 교구 설립일(`diocesesOf`), 교회마다 속한
 * 교구(`parishDioceseOf`)도 읽는다.
 * @param {{readings?: any, collects?: any, commons?: any, halfVerses?: any, localObservances?: any} | null} tables
 * @returns {LectionaryIndex}
 */
function buildLectionaryIndex(tables) {
  const t = tables || {};
  const classes = t.commons && typeof t.commons === "object" ? t.commons.classes : null;
  return {
    readings: buildTextIndex(t.readings),
    collects: buildTextIndex(t.collects),
    commons: classes && typeof classes === "object" && !Array.isArray(classes) ? classes : {},
    halfVerses: buildHalfVerseIndex(t.halfVerses),
    ...localObservancesOf(t.localObservances),
  };
}

/**
 * 본당 표(`local-observances.json`)에서 만드는 색인 값 넷. 처음 받을 때(`buildLectionaryIndex`)와 늦게 받을 때(`setOptionalTable`)가 이 함수
 * 하나를 써서 둘의 색인이 같다.
 * @param {any} table
 * @returns {Pick<LectionaryIndex, "dedications" | "province" | "dioceses" | "parishDiocese">}
 */
function localObservancesOf(table) {
  return {
    dedications: buildDedicationIndex(table),
    province: foundedOf(table && table.province),   // 관구 설립일, 없거나 형식이 깨졌으면 null
    dioceses: diocesesOf(table),
    parishDiocese: parishDioceseOf(table),
  };
}

/**
 * 설립일 행 하나(관구, 교구)의 이름, 「MM.DD」, 설립연도. 형식이 깨졌으면 null이다.
 * @param {any} row @returns {{name: string, date: string, year: number | null} | null}
 */
function foundedOf(row) {
  if (!row || typeof row.name !== "string" || typeof row.founded !== "string" || !/^\d{2}\.\d{2}$/.test(row.founded)) return null;
  return { name: row.name, date: row.founded, year: Number.isInteger(row.founded_year) ? row.founded_year : null };
}

/**
 * 본당 표의 교구 설립일(`dioceses`, ADR-041 §6). 형식이 깨진 행은 뺀다.
 * @param {any} table @returns {Array<{name: string, date: string, year: number | null}>}
 */
function diocesesOf(table) {
  const rows = table && Array.isArray(table.dioceses) ? table.dioceses : [];
  return rows.flatMap((/** @type {any} */ row) => { const f = foundedOf(row); return f ? [f] : []; });
}

/**
 * 교회 식별자마다 그 교회가 속한 교구 이름(「서울」)을 담는다. 소속교회의 교구 설립일을 찾는 데 쓴다(ADR-041 §6). 식별자나 교구가 없는 행(북한에 있던
 * 성당, 업데이트 전의 표)은 뺀다.
 * @param {any} table @returns {Map<string, string>}
 */
function parishDioceseOf(table) {
  /** @type {Map<string, string>} */
  const map = new Map();
  for (const p of (table && Array.isArray(table.parishes) ? table.parishes : [])) {
    if (p && typeof p.church_id === "string" && p.church_id !== "" && typeof p.diocese === "string" && p.diocese !== "") map.set(p.church_id, p.diocese);
  }
  return map;
}

/**
 * 본당 표(`local-observances.json`) → 축성일 「MM.DD」 키의 Map. 값은 그날 축성되거나 축복된 교회들이고, 차례는 표의
 * 차례(파서가 날짜, 이름 순으로 정렬한다)다. 축성일, 종류(축성, 축복), 교회 식별자, 축성일 전례일의 분류(등급, 우선순위, 묶음, 색, 공통 분류,
 * 옮김)를 읽는다. 식별자와 분류는 소속교회의 축성일 후보를 만드는 데 쓰고(ADR-041 §6), 업데이트 전의 표라 식별자가 없으면 null이다. 본당 축일의 등급 격상(ADR-036 B2 `scope` 오버레이)은 아직 없고, 옮김 계산도
 * 본당 표를 보지 않는다(§4.9). 표가 없거나 형식이 깨졌으면 빈 Map이다.
 * @param {any} table @returns {Map<string, ParishDedication[]>}
 */
function buildDedicationIndex(table) {
  /** @type {Map<string, ParishDedication[]>} */
  const map = new Map();
  for (const p of (table && Array.isArray(table.parishes) ? table.parishes : [])) {
    const d = p && p.dedication;
    if (!d || typeof d.date !== "string" || typeof p.name !== "string") continue;
    if (d.kind !== "consecration" && d.kind !== "blessing") continue;
    const list = map.get(d.date);
    /** @type {ParishDedication} */
    const entry = {
      name: p.name, kind: d.kind,
      church_id: typeof p.church_id === "string" && p.church_id !== "" ? p.church_id : null,
      // 축성일 전례일의 분류는 표의 값 그대로 싣는다. 화면이 소속교회의 축성일 후보를 이 값으로 만든다(lectionary.js `myDedicationOf`)
      rank: typeof d.rank === "string" ? d.rank : null,
      precedence: typeof d.precedence === "number" && Number.isFinite(d.precedence) ? d.precedence : null,
      priority_group: d.priority_group === "A" || d.priority_group === "B" || d.priority_group === "C" ? d.priority_group : null,
      color: typeof d.color === "string" ? d.color : null,
      common: typeof d.common === "string" && d.common !== "" ? d.common : null,
      transferable: d.transferable === true,
      transfer_to: typeof d.transfer_to === "string" ? d.transfer_to : null,
    };
    if (list) list.push(entry); else map.set(d.date, [entry]);
  }
  return map;
}

/** 반절 경계 표 → 「bookId:장:절+a|b」 키의 Map. 표가 없거나 형식이 깨졌으면 빈 Map이다. @param {any} table */
function buildHalfVerseIndex(table) {
  /** @type {Map<string, HalfVerse>} */
  const map = new Map();
  for (const e of (table && Array.isArray(table.entries) ? table.entries : [])) {
    map.set(halfVerseKey(e.bookId, e.chapter, e.verse, e.half), e);
  }
  return map;
}

/** @param {string} bookId @param {number} chapter @param {number} verse @param {string} half @returns {string} */
function halfVerseKey(bookId, chapter, verse, half) {
  return `${bookId}:${chapter}:${verse}${half}`;
}

/**
 * 한 전례일의 **고유** 본문 레코드(독서 또는 본기도 표) — 최고점 층(§5.3), 정렬 전.
 *
 * **어느 키로 인덱스를 치는가는 전례일의 출처가 정한다**(§5.6 — 키의 존재 여부가 아니라 id 접두사):
 *
 * - **격자**(`grid:`) — ① 물어본 날짜(`resolved.date`)의 **날짜 전용 본문**: `type` · `season` 이
 *   그날의 절기 위치와 같은 것만(좁히기 규칙 ① — 주의 세례 뒤의 성탄주간 레코드는 버린다. 성인의 축일
 *   레코드는 `type: feast` 라 여기 오지 않는다) ② **고유명 평일**의 이름(성주간 월 ~ 수 · 재의
 *   수요일 후 목 ~ 토) ③ 절기 위치 폴백(§5.3 — 이름 · 날짜 없는 레코드만). 앞 단계의 **최고점 층**이
 *   비어야 다음 단계로 간다 — 행이 있는지가 아니라 요일 · 주기 점수를 매긴 결과로 가른다.
 * - **규칙 행**(이동 축일) — `coord_name` · 별칭으로 이름 조인 / 사계재는 이름 부분문자열 + 요일
 *   (§5.4 · 미결5) / 조인 이름이 없고 절기 위치가 있는 행(대림1주일)은 그 절기 위치로.
 * - **월별 축일 행**(양력 날짜 · 음력) — 전례일 **자신의** `date` · `lunar`(옮겨 온 축일도 기원 날짜에 색인돼
 *   있다). 날짜 인덱스는 1:N 이라 좁힌다(미결12 잠정): 날짜 전용 평일 본문(`type: weekday` — 격자
 *   후보의 것)은 언제나 걷어내고, 그 날짜에 월별 축일 행이 둘 이상이면 같은 날짜의 **다른** 전례일
 *   이름에 정확히 맞는 본문을 걷어낸 뒤 이 전례일의 이름 · 별칭에 정확히 맞는 것으로 좁힌다 —
 *   좁히기가 실패하면 조용히 하나를 고르지 않고 **남은 것 전부**를 낸다. 행이 하나뿐인 날짜는
 *   이름을 묻지 않는다(06.24 의 띄어쓰기 어긋남이 「고유 없음」으로 빠지지 않게).
 * @param {TextIndex} tix @param {CalendarIndex} cal @param {ResolvedDate} resolved @param {Observance} obs
 * @returns {TextRecord[]}
 */
function properRecords(tix, cal, resolved, obs) {
  const req = requestOf(resolved);
  const coord = resolved.coord;
  if (obs.id.startsWith(GRID_PREFIX)) {
    // 단계마다 **점수를 매긴 뒤** 비었는지 본다 — 행이 있어도 요일 · 주기가 맞지 않아 최고점 층이
    // 비면 다음 단계로 간다. 주기 한정 날짜 본문이, 다른 해에 절기 위치로 찾을 본문을 막으면 안 된다(2026-10-10 리뷰).
    const same = (/** @type {TextRecord} */ r) => r.type === coord.type && r.season === coord.season;
    const dated = topLayer((tix.byDate.get(monthDayOf(resolved.date)) || []).filter(same), req);
    if (dated.length) return dated;
    const named = topLayer((tix.byName.get(obs.name) || []).filter(same), req);
    if (named.length) return named;
    const axes = { season: coord.season, week: coord.week, type: coord.type };
    return topLayer(tix.byCoord.get(coordKey(coord.season, coord.week, coord.type)) || [], { ...req, axes });
  }

  const md = normMonthDay(obs.date);
  const lunar = typeof obs.lunar === "string" && obs.lunar !== "" ? obs.lunar : null;
  if (md || lunar) {
    const pool = (md ? tix.byDate.get(md) : lunar ? tix.byLunar.get(lunar) : null) || [];
    const rows = (md ? cal.sanctoralByDate.get(md) : lunar ? cal.sanctoralByLunar.get(lunar) : null) || [];
    const others = rows.filter((o) => o.id !== obs.id);
    let mine = pool.filter((r) => r.type !== "weekday");
    if (others.length) {
      mine = mine.filter((r) => !others.some((o) => namesMeet(r, o)));
      const exact = mine.filter((r) => namesMeet(r, obs));
      if (exact.length) mine = exact;
    }
    return topLayer(mine, req);
  }

  if (obs.kind !== "temporal" || obs.id.includes(":")) return [];   // guard: 등 다른 합성 전례일
  if (typeof obs.coord_name === "string" && obs.coord_name !== "") {
    const keys = [obs.coord_name, ...(Array.isArray(obs.aliases) ? obs.aliases : [])];
    return topLayer(keys.flatMap((k) => tix.byName.get(k) || []), req);
  }
  if (obs.rule && obs.rule.kind === "ember_wfs" && obs.name) {
    return topLayer(tix.named.filter((r) => typeof r.name === "string" && r.name.includes(obs.name)), req);
  }
  if (obs.season && obs.type) {
    const axes = { season: obs.season, week: obs.week ?? null, type: obs.type };
    return topLayer(tix.byCoord.get(coordKey(axes.season, axes.week, axes.type)) || [], { ...req, axes });
  }
  return [];
}

/** 레코드 → 독서 그룹(세트 하나가 그룹 하나 — §5.6). 슬롯은 복사하지 않는다. */
function readingGroupOf(/** @type {TextRecord} */ r) {
  /** @type {ReadingGroup} */
  const g = {
    id: String(r.id),
    title: typeof r.title === "string" ? r.title : "",
    reading_track: r.reading_track === 1 || r.reading_track === 2 ? r.reading_track : null,
    set_no: Number.isInteger(r.set_no) ? /** @type {number} */ (r.set_no) : 1,
    set_total: Number.isInteger(r.set_total) ? /** @type {number} */ (r.set_total) : 1,
    set_note: typeof r.set_note === "string" ? r.set_note : null,
    readings: Array.isArray(r.readings) ? r.readings : [],
    common: null,
  };
  return g;
}

/**
 * 그룹 순서 — 트랙(없음 → 1 → 2) · 세트 번호 · id. 세트 번호는 데이터가 이미 결정적으로 매겼다
 * (옛 연도판은 뒤로, 인쇄 순, 본 독서가 대안보다 앞 — ADR-037 §1 「세트 번호」). 배열 순서에 기대지 않는다.
 * @param {ReadingGroup} a @param {ReadingGroup} b
 */
function compareGroups(a, b) {
  return (a.reading_track ?? 0) - (b.reading_track ?? 0) || a.set_no - b.set_no || compareIds(a.id, b.id);
}

/** 공통 분류 — 프로토타입 키(`constructor` 등)를 분류로 읽지 않는다. */
function commonClassOf(/** @type {LectionaryIndex} */ lix, /** @type {unknown} */ cls) {
  if (typeof cls !== "string" || !Object.prototype.hasOwnProperty.call(lix.commons, cls)) return null;
  const c = lix.commons[cls];
  return c && typeof c === "object" ? c : null;
}

/**
 * **성인 공통 독서 폴백**(§5.6 · 미결11). 호출자가 「좁힌 고유 독서 0건」을 확인한 뒤 호출한다 —
 * 트리거는 날짜 인덱스가 비었는가가 아니다. 자격: 분류가 공통에 있고 · 기념일이 아니고 · 세트가
 * 있다. 후보의 `status` 는 보지 않는다(전례일로 판정). 반환은 고유와 같은 그룹 형태 + `common`
 * 표지 + id `common:<class>-s<set>` — 세트를 전부 낸다(기도서가 「다음 중 하나」로 인쇄한 것).
 * @param {LectionaryIndex} lix @param {Observance} obs
 * @returns {ReadingGroup[]}
 */
function commonReadings(lix, obs) {
  if (obs.rank === "commemoration") return [];
  const cls = obs.sanctoral_class;
  const entry = commonClassOf(lix, cls);
  if (!entry || typeof cls !== "string") return [];
  const sets = (Array.isArray(entry.readings) ? entry.readings : [])
    .filter((s) => s && Number.isInteger(s.set) && Array.isArray(s.slots))
    .sort((a, b) => a.set - b.set);
  return sets.map((s) => ({
    id: COMMON_PREFIX + cls + "-s" + s.set,
    title: typeof entry.label === "string" ? entry.label : cls,
    reading_track: null,
    set_no: s.set,
    set_total: sets.length,
    set_note: null,
    readings: s.slots,
    common: cls,
  }));
}

/**
 * 고른 후보 **하나**의 독서(§5.6) — `reading_track` · `set_no` 별 그룹. 고유가 하나라도 있으면
 * 공통을 내지 않는다(배타). 기념일은 설계상 본문이 없다(§2) — 날짜에 남의 본문이 있어도 받지 않는다.
 * 결과가 없으면 빈 배열이다(throw 아님 — 격자 빈 칸 · 표에 없는 날도 정상 경로).
 * @param {LectionaryIndex} lix @param {CalendarIndex} cal
 * @param {ResolvedDate} resolved @param {Candidate} candidate
 * @returns {ReadingGroup[]}
 */
function findReadingsIn(lix, cal, resolved, candidate) {
  const obs = candidate && candidate.observance;
  if (!obs || typeof obs.id !== "string" || !resolved || !resolved.coord) return [];
  if (obs.rank === "commemoration") return [];
  const own = properRecords(lix.readings, cal, resolved, obs);
  if (own.length) return own.map(readingGroupOf).sort(compareGroups);
  return commonReadings(lix, obs);
}

/**
 * 끝 글자에 받침이 있는가. 공통 본기도에 넣는 이름은 모두 한글 음절로 끝난다 — 실데이터 테스트가 지킨다
 * (`liturgical-engine.data.test.js`, 2026-11-03 기준 99개). 그래서 한글이 아닌 끝 글자는 따로 다루지 않는다.
 */
function hasFinalConsonant(/** @type {string} */ word) {
  return (word.charCodeAt(word.length - 1) - 0xac00) % 28 !== 0;
}

/** 한국어 접속 조사 — 끝 글자에 받침이 있으면 「과」, 없으면 「와」(안나와 요아킴 · 키릴과 메토디우스). */
function withParticle(/** @type {string} */ word) {
  return word + (hasFinalConsonant(word) ? "과" : "와");
}

/**
 * 공통 본기도의 `{name}` 자리에 넣을 이름들. `common_names`가 있으면 그것을, 없으면 표의 이름에서 끝의 괄호 설명
 * (「(종교개혁자, 1384년)」)을 뗀 것 하나.
 * @param {Observance} obs @returns {string[]}
 */
function namesOf(obs) {
  const names = Array.isArray(obs.common_names) ? obs.common_names.filter((n) => typeof n === "string" && n !== "") : [];
  if (!names.length) names.push(String(obs.name || "").replace(/\s*\([^()]*\)\s*$/, ""));
  return names;
}

/** 이름들을 한 자리에 — 「A」, 「A와 B」, 「A, B와 C」(받침이면 「과」). @param {string[]} names */
function joinNames(names) {
  if (names.length === 1) return names[0];
  return names.slice(0, -2).map((n) => n + ", ").join("") + withParticle(names[names.length - 2]) + " " + names[names.length - 1];
}

/** 공통 본기도의 `{name}` 자리에 넣을 이름(배열이면 「A와 B」). @param {Observance} obs */
function displayNameOf(obs) {
  return joinNames(namesOf(obs));
}

/**
 * 공통 본기도의 `{name}` 자리에 이름을 넣는다. 바로 뒤의 「을(를)」은 이름의 끝 글자 받침에 맞춰 하나로 고른다(사용자 결정
 * 2026-11-03 — 「레오나드를」, 「바실을」). 원문(commons.json)의 이름 뒤 조사 표기는 「을(를)」 하나뿐이다(2026-11-03 확인).
 * @param {string} text @param {string} name
 */
function fillCommonName(text, name) {
  return text.split("{name}을(를)").join(name + (hasFinalConsonant(name) ? "을" : "를")).split("{name}").join(name);
}

/** 레코드 → 본기도 하나. */
function collectOptionOf(/** @type {TextRecord} */ r) {
  /** @type {CollectOption} */
  const c = {
    id: r.id,
    title: typeof r.title === "string" ? r.title : "",
    collect_no: Number.isInteger(r.collect_no) ? /** @type {number} */ (r.collect_no) : 1,
    collect_total: Number.isInteger(r.collect_total) ? /** @type {number} */ (r.collect_total) : 1,
    text: typeof r.text === "string" ? r.text : "",
    ending: r.ending === "A" || r.ending === "B" || r.ending === "C" ? r.ending : null,
    common: null,
  };
  return c;
}

/**
 * 한 전례일의 본기도 — 같은 전례일의 자유선택 대체안(`collect_no`)이 여럿일 수 있다. 트리거가
 * 독서와 다르다: **`has_proper: false` 이면 공통**이다(본기도 축의 사실 — 파서가 실매칭으로 정한다,
 * §5.6). 공통은 `{name}` 을 성인 이름으로 채운 하나이고 id 는 `common:<class>-c1`.
 * @param {LectionaryIndex} lix @param {CalendarIndex} cal @param {ResolvedDate} resolved @param {Observance} obs
 * @returns {CollectOption[]}
 */
function collectsOf(lix, cal, resolved, obs) {
  if (!obs || typeof obs.id !== "string" || obs.rank === "commemoration") return [];
  if (obs.has_proper !== false) {
    return properRecords(lix.collects, cal, resolved, obs)
      .map(collectOptionOf)
      .sort((a, b) => a.collect_no - b.collect_no || compareIds(a.id, b.id));
  }
  const cls = obs.sanctoral_class;
  const entry = commonClassOf(lix, cls);
  const tmpl = entry && entry.collect && typeof entry.collect.text === "string" ? entry.collect : null;
  if (!entry || !tmpl || typeof cls !== "string") return [];
  const e = tmpl.ending;
  return [{
    id: COMMON_PREFIX + cls + "-c1",
    title: typeof entry.label === "string" ? entry.label : cls,
    collect_no: 1,
    collect_total: 1,
    text: fillCommonName(String(tmpl.text), displayNameOf(obs)),
    ending: e === "A" || e === "B" || e === "C" ? e : null,
    common: cls,
    template: String(tmpl.text),
    names: namesOf(obs),
  }];
}

/**
 * 설립일의 표시 이름. 관구는 「관구」, 교구는 「서울교구」다. 이름 줄(「1965년 5월 27일 서울교구설립일」, lectionary.js `foundingLines`)과
 * 본기도(「이곳에 서울교구를 세우심을」, `foundingCollectOf`)가 이 이름을 함께 쓴다.
 * @param {string} name @param {Founding["level"]} level
 */
function foundingLabelOf(name, level) {
  return foundingWordsOf(name, level).label;
}

/**
 * 설립일의 종류마다 쓰는 말. 이름 줄의 표시 이름(`label`), 본기도 앞쪽 「{name}교구(관구)」 자리(`head`), 뒤쪽 「교구(관구)」 자리(`tail`).
 * 규칙을 이 표 한 곳에 둔다.
 * @param {string} name @param {Founding["level"]} level
 * @returns {{label: string, head: string, tail: string}}
 */
function foundingWordsOf(name, level) {
  return level === "province"
    ? { label: "관구", head: `${name} 관구`, tail: "관구" }
    : { label: `${name}교구`, head: `${name}교구`, tail: "교구" };
}

/**
 * 설립일 공통 본기도(`commons.json`의 `anniversary`)에 설립일 하나의 이름을 넣어 만든다(ADR-041 §6). 원문의 「{name}교구(관구)」와 뒤쪽 「교구(관구)」를
 * 설립일의 종류에 따라 고른다(사용자 확인 2026-11-05). 관구 설립일이면 「이곳에 대한성공회 관구를 세우심을 감사하나이다… 이 관구를
 * 기억하시고」, 교구 설립일이면 「이곳에 서울교구를 세우심을 감사하나이다… 이 교구를 기억하시고」다. 공통 본기도가 없으면 null이다.
 * @param {LectionaryIndex} lix @param {string} name @param {Founding["level"]} level
 * @returns {CollectOption | null}
 */
function foundingCollectOf(lix, name, level) {
  const words = foundingWordsOf(name, level);
  const entry = commonClassOf(lix, "anniversary");
  const tmpl = entry && entry.collect && typeof entry.collect.text === "string" ? entry.collect : null;
  if (!entry || !tmpl) return null;
  const e = tmpl.ending;
  return {
    // 관구와 교구의 본기도가 한 날에 함께 와도 겹치지 않게 종류와 이름을 넣는다
    id: COMMON_PREFIX + "anniversary-" + level + "-" + name,
    title: typeof entry.label === "string" ? entry.label : "anniversary",
    collect_no: 1,
    collect_total: 1,
    text: String(tmpl.text).split("{name}교구(관구)").join(words.head).split("교구(관구)").join(words.tail).split("{name}").join(name),
    ending: e === "A" || e === "B" || e === "C" ? e : null,
    common: "anniversary",
  };
}

/**
 * 그날(「MM.DD」)의 설립일. 관구 설립일, 그리고 소속교회(`parish`, 교회 식별자)가 속한 교구의 설립일(ADR-041 §6). 관구 설립일은 모든
 * 사용자에게 같고, 교구 설립일은 소속교회를 고른 사람에게 그 교회의 교구 것만 낸다(사용자 결정 2026-11-09. 같은 날 설립된 교구가 둘 이상이어도 그 교회의 교구 하나다).
 * 차례는 관구, 교구다. 전례일 후보가 아니라 화면이 덧붙이는 것이라 교회력 판정(대표, 색, 옮김)에 끼지 않는다.
 * @param {LectionaryIndex} lix @param {string} monthDay 「MM.DD」 @param {string} [parish]  빈 문자열은 선택 안 함
 * @returns {Founding[]}
 */
function findFoundingsIn(lix, monthDay, parish = "") {
  /** @type {Founding[]} */
  const out = [];
  const p = lix.province;
  if (p && p.date === monthDay) {
    out.push({ level: "province", name: p.name, label: foundingLabelOf(p.name, "province"), date: p.date, year: p.year, collect: foundingCollectOf(lix, p.name, "province") });
  }
  const diocese = parish ? lix.parishDiocese.get(parish) : undefined;
  const d = diocese ? lix.dioceses.find((x) => x.name === diocese && x.date === monthDay) : undefined;
  if (d) out.push({ level: "diocese", name: d.name, label: foundingLabelOf(d.name, "diocese"), date: d.date, year: d.year, collect: foundingCollectOf(lix, d.name, "diocese") });
  return out;
}

/**
 * 그날의 본기도(§5.6 · ADR-038 §3) — **두 축을 구분한다**: 원소 하나가 전례일 하나(`{candidate,
 * collects}`, 순서는 `candidates` 순)이고 그 안의 `collects` 가 같은 전례일의 대체안이다. 뷰는
 * 고른 후보의 것을 앞에 두고 나머지를 열거한다 — 재배열만 하고 재조회하지 않는다. 기념일 후보의
 * 원소는 빈 `collects` 다.
 * @param {LectionaryIndex} lix @param {CalendarIndex} cal @param {ResolvedDate} resolved
 * @returns {CandidateCollects[]}
 */
function findCollectsIn(lix, cal, resolved) {
  if (!resolved || !Array.isArray(resolved.candidates)) return [];
  return resolved.candidates.map((candidate) => ({
    candidate,
    collects: collectsOf(lix, cal, resolved, candidate.observance),
  }));
}

/**
 * 독서 표의 행(독서 세트) 모두. 이름으로 찾는 행은 `byName`과 `named`에 함께 들어 두 번 나올 수 있다.
 * @param {LectionaryIndex} lix
 */
function* readingRowsIn(lix) {
  const { byDate, byLunar, byName, byCoord, named } = lix.readings;
  for (const map of [byDate, byLunar, byName, byCoord]) for (const rows of map.values()) yield* rows;
  yield* named;
}

/**
 * 보조 주소(`/lectionary/d/<slug>`, ADR-044 §1)가 가리킬 수 있는 식별자: 독서 세트의 `id`와 표에 있는 전례일의 `id`.
 * @param {LectionaryIndex} lix @param {CalendarIndex} cal
 * @returns {Set<string>}
 */
function slugTargetsIn(lix, cal) {
  /** @type {Set<string>} */
  const ids = new Set();
  for (const r of readingRowsIn(lix)) ids.add(String(r.id));
  for (const map of [cal.sanctoralByDate, cal.sanctoralByLunar]) for (const list of map.values()) for (const o of list) ids.add(o.id);
  for (const o of cal.temporal) ids.add(o.id);
  return ids;
}

/**
 * 독서 세트나 전례일(`ids`)을 `from`부터 `to`까지(둘 다 포함) 처음 지키는 날(설계서 §7). 지키는 날은 후보의 상태가 `proper`나
 * `transferred_in`인 날이다. 다른 날로 옮겨 간 날과 선택 봉헌으로만 오는 날은 그날 읽는 독서가 아니다. 독서 세트는 그 후보가 내는
 * 독서 그룹의 `id`로, 전례일은 후보의 `observance.id`로 견준다. 공통 독서는 견주지 않는다(지키는 날의 표와 같다). 찾은 세트의 `setId`와
 * 트랙, 사계재의 날인가(`ember`, `KeptDay`와 같다)를 함께 돌려준다. 세트의 차례(`?set=`)는
 * 전례독서 화면이 선택지를 합치고 늘어놓은 차례라 화면이 정한다. 없으면 null.
 * @param {LectionaryIndex} lix @param {CalendarIndex} cal
 * @param {Set<string>} ids  @param {string} from  @param {string} to  "YYYY-MM-DD"
 * @returns {{ date: string, obs: string, setId: string | null, track: 1 | 2 | null, ember: boolean } | null}
 */
function firstKeptDayIn(lix, cal, ids, from, to) {
  let year = 0;
  /** @type {TransferPass | null} */
  let pass = null;
  for (let d = /** @type {string | null} */ (from); d && d <= to; d = addDays(d, 1)) {
    const y = Number(d.slice(0, 4));
    if (y !== year) {
      pass = transfersOf(cal, y);
      year = y;
    }
    const resolved = resolveDateIn(cal, d, /** @type {TransferPass} */ (pass));
    if (!resolved) continue;
    for (const c of resolved.candidates) {
      if (c.status !== "proper" && c.status !== "transferred_in") continue;
      const ember = isEmber(c.observance);
      if (ids.has(c.observance.id)) return { date: d, obs: c.observance.id, setId: null, track: null, ember };
      for (const g of findReadingsIn(lix, cal, resolved, c)) {
        if (!g.common && ids.has(g.id)) return { date: d, obs: c.observance.id, setId: g.id, track: g.reading_track, ember };
      }
    }
  }
  return null;
}

/** `null | 코드 | 코드 배열` 3형 → 배열. @param {unknown} v @returns {string[]} */
function altList(v) {
  if (v === null || v === undefined) return [];
  return (Array.isArray(v) ? v : [v]).filter((x) => typeof x === "string");
}

/**
 * 전례독서 화면 머리의 색(ADR-038 §3 · 설계서 R-6.4-color-order) — **고른 본문의 색 하나를 따른다**(사용자 결정 2026-10-12,
 * pitfalls §21, 2026-12-01): 고른 후보가 자기 색을 가진 **비격자** 후보이고 그 색이 그날의 대표색과 다르면 그 색 하나
 * (사계재 자 · 성 토요일 저녁의 부활밤 백 · 생략된 성인). 그 밖은 그날의 대표색 `color` 하나 + `colorAlt` —
 * 사계재 날에 추석이나 성인을 고르거나 평일을 고르면 축일 색 하나다. 함께 적는 색(`colors`, 사계재 날 축일의 [자, 백])은 고르기 전의
 * 그날을 보이는 캘린더만 그린다(사용자 결정 2026-12-01 — 그전에는 머리도 [자, 백]이라 추석을 골라도 자색이 함께 보였다).
 * 대체색(장미 · 청)은 원래 색과 함께 남는다. 격자 후보는 자기 색이 아니라 절기 바탕색을 들고 있어 제외.
 * 「재일 독서를 읽을 때만 자색, 어차피 선택 독서」(2026-09-17)의 일반화.
 * 화면이 만든 후보(소속교회의 축성일)는 엔진이 그날 색을 계산할 때 넣지 않았으므로 색이 같아도 자기 색 하나다. 그날 함께 적는 색(사계재의
 * 자색)이나 대체색(성모 축일의 청색)을 받지 않는다(ADR-041 §6, PR #542 리뷰). 전례독서 화면과 검색 결과의 색 점(지키는 날의 표)이 함께
 * 쓴다(ADR-044 §1, 코드 리뷰 2026-11-16).
 * @param {ResolvedDate} resolved @param {Candidate | null} selected
 * @returns {{ colors: string[], colorAlt: string[], ownColor: boolean }}
 */
function headerColors(resolved, selected) {
  const obs = selected ? selected.observance : null;
  if (selected && obs && !obs.id.startsWith(GRID_PREFIX) && typeof obs.color === "string"
    && (obs.color !== resolved.color || !resolved.candidates.includes(selected))) {
    return { colors: [obs.color], colorAlt: altList(obs.color_alt), ownColor: true };
  }
  return { colors: resolved.color ? [resolved.color] : [], colorAlt: altList(resolved.colorAlt), ownColor: false };
}

/**
 * 지키는 날 하나(`extendKeptDaysIn`). `setId`가 null이면 전례일로 찾은 날이다. `colors`는 그 전례일을 고른 전례독서 화면 머리의 색이다
 * (`headerColors`, 대체색은 빼고). 검색 결과의 색 점이 이 색이다(ADR-044 §1). `ember`는 사계재의 날인가다(규칙 종류로 판별, `isEmber`).
 * 검색 결과가 같은 날의 줄에서 사계재를 평일 아래에 둔다(ADR-044 §1, 사용자 결정 2026-11-23).
 * @typedef {{ date: string, obs: string, setId: string | null, track: 1 | 2 | null, name: string, colors: string[], ember: boolean }} KeptDay
 */
/**
 * 지키는 날의 표. `from`부터 `to`까지(둘 다 포함, `to`가 빈 문자열이면 아직 하루도 세지 않았다) 독서 세트의 `id`와 전례일의 `id`마다
 * 지키는 날을 날짜 차례로 모은다. 성탄 평일은 화면의 이름으로도 모은다(`byName`).
 * 지키는 날을 찾는 끝은 `last`다(`keptLastFrom`).
 * @typedef {{ from: string, to: string, last: string, byId: Map<string, KeptDay[]>, byName: Map<string, KeptDay[]> }} KeptDayTable
 */

/**
 * 지키는 날을 찾는 햇수. 찾기 시작한 해부터 이만큼 뒤 해의 끝까지 찾는다(ADR-044 §4, 사용자 결정 2026-11-18). 한 해를 세는 데 20-35ms가 걸려,
 * 그 독서를 읽는 날이 없을 때 끝없이 세지 않게 끝을 둔다. 2026년 11월에는 2055년 끝까지이고, 전에 두었던 고정된 끝(2050년)과 기다리는 시간이 비슷하다.
 */
const KEPT_DAYS_YEARS = 30;

/**
 * 그날이 있는 해부터 찾는 끝(`KEPT_DAYS_YEARS` 뒤 해의 12월 31일). 캘린더의 마지막 해(9999년)를 넘지 않는다.
 * @param {string} date "YYYY-MM-DD" @returns {string}
 */
function keptLastFrom(date) {
  return `${Math.min(Number(date.slice(0, 4)) + KEPT_DAYS_YEARS, MAX_YEAR)}-12-31`;
}
/** 성탄 평일의 격자 전례일(`grid:christmas-x-weekday-wed`). 이름이 주일을 기준으로 해마다 바뀐다(`christmasWeekdayName`). */
const CHRISTMAS_WEEKDAY_PREFIX = `${GRID_PREFIX}christmas-x-weekday-`;

/**
 * 전례년(대림 1주일부터 다음 대림 1주일 전날까지) 가운데 그 날짜가 있는 것.
 * @param {string} dateStr @returns {{ from: string, to: string }}
 */
function liturgicalYearSpan(dateStr) {
  const y = liturgicalYearOf(dateStr);
  return { from: advent1Date(y - 1), to: /** @type {string} */ (addDays(advent1Date(y), -1)) };
}

/**
 * 지키는 날의 표(`table`)를 `to`까지 이어 센다(설계서 §7). 지키는 날의 뜻은 `firstKeptDayIn`과 같고, 공통 독서를 세지 않는 것도 같다
 * (색인에 없다, ADR-044 §2). 성탄 평일은 그날의 이름으로도 센다. 이 이름은 해마다 바뀌어 검색 색인에 없으므로, 검색이 이번
 * 전례년의 이름을 이 표에서 얻는다(`christmasNamesIn`, ADR-044 §3).
 * @param {LectionaryIndex} lix @param {CalendarIndex} cal @param {KeptDayTable} table @param {string} to
 */
function extendKeptDaysIn(lix, cal, table, to) {
  /** @param {Map<string, KeptDay[]>} map @param {string} key @param {KeptDay} day */
  const push = (map, key, day) => {
    const list = map.get(key);
    if (list) list.push(day);
    else map.set(key, [day]);
  };
  let year = 0;
  /** @type {TransferPass | null} */
  let pass = null;
  for (let d = /** @type {string | null} */ (table.to ? addDays(table.to, 1) : table.from); d && d <= to; d = addDays(d, 1)) {
    const y = Number(d.slice(0, 4));
    if (y !== year) {
      pass = transfersOf(cal, y);
      year = y;
    }
    const resolved = resolveDateIn(cal, d, /** @type {TransferPass} */ (pass));
    if (resolved) {
      for (const c of resolved.candidates) {
        if (c.status !== "proper" && c.status !== "transferred_in") continue;
        const o = c.observance;
        const colors = headerColors(resolved, c).colors;
        const ember = isEmber(o);
        // 격자 전례일(날마다 있는 평일)은 보조 주소와 검색이 전례일로 묻지 않으므로(`slugTargetsIn`) 전례일로는 넣지 않는다. 넣으면 표의
        // 3분의 1을 차지한다(코드 리뷰 2026-11-17). 그날의 독서 세트로는 넣는다
        if (!o.id.startsWith(GRID_PREFIX)) push(table.byId, o.id, { date: d, obs: o.id, setId: null, track: null, name: o.name, colors, ember });
        for (const g of findReadingsIn(lix, cal, resolved, c)) {
          if (g.common) continue;
          const day = { date: d, obs: o.id, setId: g.id, track: g.reading_track ?? null, name: o.name, colors, ember };
          push(table.byId, g.id, day);
          if (o.id.startsWith(CHRISTMAS_WEEKDAY_PREFIX)) push(table.byName, o.name, day);
        }
      }
    }
    table.to = d;
  }
  // 셀 날이 없으면(시작이 `to`보다 늦으면) `to`까지 센 것으로 둔다. 그래야 넓히는 쪽이 같은 자리를 되풀이하지 않는다
  if (table.to < to) table.to = to;
}

/**
 * `days`(날짜 차례) 가운데 `from`부터 `to`까지의 첫날.
 * @param {KeptDay[] | undefined} days @param {string} from @param {string} to @returns {KeptDay | null}
 */
function firstDayOf(days, from, to) {
  return (days && days.find((x) => x.date >= from && x.date <= to)) || null;
}

/**
 * 독서 세트나 전례일(`ids`) 가운데 `from`부터 `to`까지 가장 먼저 지키는 날. 없으면 null.
 * @param {KeptDayTable} table @param {string[]} ids @param {string} from @param {string} to @returns {KeptDay | null}
 */
function earliestIn(table, ids, from, to) {
  /** @type {KeptDay | null} */
  let best = null;
  for (const id of ids) {
    const day = firstDayOf(table.byId.get(id), from, to);
    if (day && (!best || day.date < best.date)) best = day;
  }
  return best;
}

/**
 * 찾는 끝(`last`)을 넘지 않게 자른다.
 * @param {string} date @param {string} last @returns {string}
 */
function capToLast(date, last) {
  return date < last ? date : last;
}

/**
 * 이번 전례년 가운데 표가 셀 수 있는 끝. 전례년이 표의 끝(`last`)을 넘으면 그날에서 자른다.
 * @param {{ from: string, to: string }} ly @param {string} last @returns {string}
 */
function lyEndOf(ly, last) {
  return capToLast(ly.to, last);
}

/**
 * 독서 세트나 전례일(`ids`)을 `from`부터 처음 지키는 날. 표가 아직 거기까지 세지 않아 모르면 undefined, 표의 끝(`table.last`)까지 없으면 null.
 * `from`은 표가 시작하는 날(이번 전례년의 첫날)과 같거나 늦다. 그보다 이른 날은 표 없이 찾는다(`findReadingDay`, 코드 리뷰 2026-11-17).
 * @param {KeptDayTable} table @param {string[]} ids @param {string} from @returns {KeptDay | null | undefined}
 */
function nextDayIn(table, ids, from) {
  return earliestIn(table, ids, from, table.to) || (table.to >= table.last ? null : undefined);
}

/**
 * 검색 결과의 줄이 여는 날(ADR-044 §1): 이번 전례년에 지키는 날이고, 지났어도 그날이다. 해에 따라 다른 독서도 해마다 같은 독서도 같다.
 * 이번 전례년에 여러 번 지키면(사계재, 몇 해의 성 안드레아 축일) 오늘이나 그 뒤의 첫날이고, 모두 지났으면 첫날이다. 이번 전례년에 없으면
 * 오늘부터 처음 지키는 날이다. 모르면 undefined, 없으면 null(`nextDayIn`과 같다).
 * @param {KeptDayTable} table @param {string[]} ids @param {string} today @returns {KeptDay | null | undefined}
 */
function openDayIn(table, ids, today) {
  const ly = liturgicalYearSpan(today);
  if (table.to < lyEndOf(ly, table.last)) return undefined;
  return earliestIn(table, ids, today, ly.to) || earliestIn(table, ids, ly.from, ly.to) || nextDayIn(table, ids, today);
}

/**
 * 이번 전례년의 성탄 평일의 화면 이름: 독서 세트의 `id` → 이름(「성탄 1주 수요일」). 검색 워커가 이 이름으로도 찾는다(ADR-044 §3).
 * 줄은 이번 전례년의 그날을 열므로(§1) 그 이름이 열리는 화면의 제목과 같다. 한 전례년에는 성탄 시기가 한 번이라 같은 이름이 두 번
 * 나오지 않는다. 표가 이번 전례년의 끝까지 세지 않았으면 null.
 * @param {KeptDayTable} table @param {string} today @returns {Map<string, string> | null}
 */
function christmasNamesIn(table, today) {
  const ly = liturgicalYearSpan(today);
  if (table.to < lyEndOf(ly, table.last)) return null;
  /** @type {Map<string, string>} */
  const names = new Map();
  for (const [name, days] of table.byName) {
    for (const day of days) if (day.setId && day.date >= ly.from && day.date <= ly.to) names.set(day.setId, name);
  }
  return names;
}

/**
 * 연도를 붙인 이름 검색(ADR-044 §4)이 찾는 그해의 날 하나. `kind`는 그날 지키면 `kept`, 다른 날에서 옮겨 와 지키면 `moved`(`from`은
 * 원래 날), 다른 전례일과 겹쳐 기념만 하면 `overlap`(`by`는 그날 지키는 전례일의 이름, `bySaint`는 그 전례일이 성인 축일인가)이다.
 * 성인 축일은 월별 축일 가운데 국가 명절(설날, 추석)이 아닌 것이다. 검색 결과가 이름 뒤에 「축일」을 붙인다. `colors`는 줄을 누르면 열리는 화면 머리의
 * 색이다. 지키는 날은 그 전례일을 고른 화면, 겹친 날은 그날의 기본 화면이다(`headerColors`). `ember`는 `KeptDay`와 같다.
 * @typedef {{ kind: "kept" | "moved" | "overlap", date: string, obs: string, setId: string | null, track: 1 | 2 | null,
 *   name: string, colors: string[], from: string | null, by: string | null, bySaint: boolean, ember: boolean }} YearDay
 */
/**
 * 양력 한 해의 표(`yearDaysIn`). `kept`는 독서 세트의 `id`와 전례일의 `id`마다 지키는 날(날짜 차례), `overlap`은 전례일의 `id`마다
 * 다른 전례일과 겹쳐 기념만 하는 첫날이다.
 * @typedef {{ kept: Map<string, YearDay[]>, overlap: Map<string, YearDay> }} YearDayTable
 */

/**
 * 양력 `y`년의 모든 날을 계산해 지키는 날과 겹친 날을 모은다(ADR-044 §4). 지키는 날의 뜻은 지키는 날의 표(`extendKeptDaysIn`)와 같고,
 * 공통 독서를 세지 않는 것도 같다. 생략하는 날(`omitted`)은 기념도 하지 않아 모으지 않는다. Node에서 한 해에 35-55ms다(2026-11-17).
 * @param {LectionaryIndex} lix @param {CalendarIndex} cal @param {number} y
 * @returns {YearDayTable}
 */
function yearDaysIn(lix, cal, y) {
  /** @type {YearDayTable} */
  const table = { kept: new Map(), overlap: new Map() };
  /** @param {string} key @param {YearDay} day */
  const keep = (key, day) => {
    const list = table.kept.get(key);
    if (list) list.push(day);
    else table.kept.set(key, [day]);
  };
  const pass = transfersOf(cal, y);
  const last = toKey(y, 12, 31);
  for (let d = /** @type {string | null} */ (toKey(y, 1, 1)); d && d <= last; d = addDays(d, 1)) {
    const resolved = resolveDateIn(cal, d, pass);
    if (!resolved) continue;
    for (const c of resolved.candidates) {
      const o = c.observance;
      const grid = o.id.startsWith(GRID_PREFIX);
      if (c.status === "proper" || c.status === "transferred_in") {
        const moved = c.status === "transferred_in";
        /** @type {YearDay} */
        const day = { kind: moved ? "moved" : "kept", date: d, obs: o.id, setId: null, track: null, name: o.name,
          colors: headerColors(resolved, c).colors, from: moved && c.from ? c.from : null, by: null, bySaint: false, ember: isEmber(o) };
        // 격자 전례일(날마다 있는 평일)은 검색이 전례일로 묻지 않는다(`extendKeptDaysIn`과 같다). 그날의 독서 세트로는 넣는다
        if (!grid) keep(o.id, day);
        for (const g of findReadingsIn(lix, cal, resolved, c)) {
          if (!g.common) keep(g.id, { ...day, setId: g.id, track: g.reading_track ?? null });
        }
      } else if (c.status === "commemorated" && !grid && !table.overlap.has(o.id)) {
        const by = resolved.candidates.find((x) => x.observance.id === c.displacedBy);
        const byObs = by ? by.observance : null;
        table.overlap.set(o.id, { kind: "overlap", date: d, obs: o.id, setId: null, track: null, name: o.name,
          colors: headerColors(resolved, null).colors, from: null, by: byObs ? byObs.name : null,
          bySaint: !!byObs && byObs.kind === "sanctoral" && byObs.sanctoral_class !== "national", ember: isEmber(o) });
      }
    }
  }
  return table;
}

/**
 * 독서 세트나 전례일(`ids`)을 그해에 처음 지키는 날. 없으면 전례일(`key`)이 다른 전례일과 겹쳐 기념만 하는 날, 그것도 없으면 null이다
 * (그해에 지키지 않는다, ADR-044 §4).
 * @param {YearDayTable} table @param {string[]} ids @param {string} key @returns {YearDay | null}
 */
function yearDayIn(table, ids, key) {
  /** @type {YearDay | null} */
  let best = null;
  for (const id of ids) {
    const day = (table.kept.get(id) || [])[0];
    if (day && (!best || day.date < best.date)) best = day;
  }
  return best || table.overlap.get(key) || null;
}

/**
 * 독서 표의 표기: 「독서 세트 id|독서 자리」 → 표기(「요한 3:14-21」, 「루가 1:68-79 (즈가리야 송가)」). 검색 결과의 줄이 쓴다(ADR-044 §1).
 * @param {LectionaryIndex} lix @returns {Map<string, string>}
 */
function readingLabelsIn(lix) {
  /** @type {Map<string, string>} */
  const labels = new Map();
  const { byDate, byLunar, byName, byCoord, named } = lix.readings;
  const rows = [...[byDate, byLunar, byName, byCoord].flatMap((map) => [...map.values()].flat()), ...named];
  for (const r of rows) for (const rd of r.readings || []) if (rd.label) labels.set(`${r.id}|${rd.slot}`, rd.label);
  return labels;
}
// ── END LITURGICAL_LOOKUP ──

// ── BEGIN LITURGICAL_PRELOAD ──
// 프리로드와 공개 래퍼(§3.4). 모듈 상태(`calendarIndex` 등)는 블록 밖에 있고 테스트가 prelude 로
// 재선언한다 — `fetch` 도 테스트가 주입한다(data-fetch.js DATA_FETCHING 블록 선례).

/** 캘린더 묶음(§3.5) — 소형 표 다섯, 캘린더 진입 · `resolveDate` 전에. */
const CALENDAR_FILES = ["sanctoral", "temporal-feasts", "periods", "ordinal-weeks", "kasi-lunar"];
/** 독서 묶음(§3.5) — 대형 표 셋, 독서 뷰 진입 · `findReadings`/`findCollects` 전에. */
const LECTIONARY_FILES = ["eucharist-readings", "eucharist-collects", "commons"];
/**
 * 독서 묶음과 함께 싣되, 받지 못해도 묶음을 막지 않는 표(§3.5). 업데이트 뒤 처음 오프라인으로 열면 데이터 캐시에 이
 * 표들만 없을 수 있다(PR #365 리뷰). 받지 못한 표는 빈 인덱스로 세운다 — 반절 경계 표가 없으면 반절 대신 절 전체를,
 * 본당 표가 없으면 축성일 줄 없이 그린다. 받은 표를 인덱스의 어느 자리에 세우는지는 `setOptionalTable`이 정한다.
 */
const OPTIONAL_FILES = ["half-verses", "local-observances"];

/** @param {string} name @returns {Promise<any>} */
function fetchLectionaryJson(name) {
  return fetch(`${DATA_DIR}/lectionary/${name}.json`).then((res) => {
    if (!res.ok) throw new Error(`Failed to load lectionary/${name}.json`);
    return res.json();
  });
}

/**
 * 캘린더 묶음을 싣는다. **promise 를 캐시**하므로 동시에 호출해도 fetch 는 파일당 한 번이고, 거부된
 * promise 는 비워 다음 호출이 다시 시도한다 — 오프라인에서 한 번 실패해도 달력이 영영 깨지지 않게(§3.4).
 * 인덱스가 새로 서면 옮김 계산 캐시를 비운다(옮김 계산은 표에 의존한다 — §4.9).
 * @returns {Promise<CalendarIndex>}
 */
function preloadCalendar() {
  return (calendarPromise ??= Promise.all(CALENDAR_FILES.map(fetchLectionaryJson))
    .then(([sanctoral, temporal, periods, ordinalWeeks, kasi]) => {
      transferCache.clear();
      return (calendarIndex = buildCalendarIndex({ sanctoral, temporal, periods, ordinalWeeks, kasi }));
    })
    .catch((e) => { calendarPromise = null; throw e; }));
}

/**
 * 독서 묶음을 싣는다. 캐시 규칙은 `preloadCalendar`와 같다(한쪽만 고치면 증상이 절반만 사라진다). 선택 표
 * (`OPTIONAL_FILES` — 반절 경계 표, 본당 표)는 함께 받되 실패를 받아들여, 인덱스를 빈 표로 세운다. 묶음 promise는
 * 그대로 캐시하고, 다음 진입마다 받지 못한 선택 표만 뒤에서 다시 받는다(`retryOptional`). 큰 표 셋을 다시 받지 않고,
 * 다시 그리기도 기다리게 하지 않는다(PR #365 리뷰 2회차).
 * @returns {Promise<LectionaryIndex>}
 */
function preloadLectionary() {
  if (lectionaryPromise) {
    if (lectionaryIndex) for (const file of optionalMissing) retryOptional(file);
    return lectionaryPromise;
  }
  return (lectionaryPromise = Promise.all([
    ...LECTIONARY_FILES.map(fetchLectionaryJson),
    ...OPTIONAL_FILES.map((file) => fetchLectionaryJson(file).catch(() => null)),
  ])
    .then((tables) => {
      const [readings, collects, commons] = tables;
      const lix = buildLectionaryIndex({ readings, collects, commons });
      optionalMissing.clear();
      OPTIONAL_FILES.forEach((file, i) => {
        const table = tables[LECTIONARY_FILES.length + i];
        if (table === null) optionalMissing.add(file);
        else setOptionalTable(lix, file, table);
      });
      return (lectionaryIndex = lix);
    })
    .catch((e) => { lectionaryPromise = null; throw e; }));
}

/** 받은 선택 표를 인덱스의 제자리에 세운다. @param {LectionaryIndex} lix @param {string} file @param {any} table */
function setOptionalTable(lix, file, table) {
  if (file === "half-verses") lix.halfVerses = buildHalfVerseIndex(table);
  else if (file === "local-observances") Object.assign(lix, localObservancesOf(table));
}

/**
 * 받지 못한 선택 표 하나를 뒤에서 다시 받는다. 받으면 그다음 그리기부터 쓴다(반절, 축성일 줄). 표마다 동시에는 한 번만 낸다.
 * @param {string} file
 */
function retryOptional(file) {
  if (optionalRetries.has(file)) return;
  optionalRetries.set(file, fetchLectionaryJson(file)
    .then((table) => {
      if (lectionaryIndex) setOptionalTable(lectionaryIndex, file, table);
      optionalMissing.delete(file);
    })
    .catch(() => {})
    .finally(() => { optionalRetries.delete(file); }));
}

/**
 * 그 날이 교회력에서 어떤 전례일인가(§5.5) — **동기 · 순수**. 프리로드 전에 호출하면 throw 한다: 조용히
 * 빈 값을 주면 뷰가 「아무 날도 아님」으로 잘못 그린다(§3.4). 잘못된 날짜 문자열과 교회력을 계산하는 연도
 * (`isComputableYear` — 1583~9999) 밖의 날짜는 null — 범위 밖은 옮김 계산(`transfersOf`)에 닿기 전에 돌려보낸다.
 * @param {string} dateStr "YYYY-MM-DD"
 * @returns {ResolvedDate | null}
 */
function resolveDate(dateStr) {
  if (!calendarIndex) throw new Error("preloadCalendar() must be awaited before resolveDate()");
  const p = parseDate(dateStr);
  if (!p || !isComputableYear(p.y)) return null;
  return resolveDateIn(calendarIndex, dateStr, transfersOf(calendarIndex, p.y));
}

/**
 * 고른 후보 하나의 독서 그룹(§5.6). 프리로드 전이면 throw — 「아직 안 불러옴」과 「빈 결과」(`[]`)를
 * 뷰가 구별할 수 있게(§2). 1:N 좁히기가 같은 날짜의 월별 축일 행을 보므로 캘린더 묶음도 필요하다.
 * @param {ResolvedDate} resolved @param {Candidate} candidate
 * @returns {ReadingGroup[]}
 */
function findReadings(resolved, candidate) {
  if (!lectionaryIndex) throw new Error("preloadLectionary() must be awaited before findReadings()");
  if (!calendarIndex) throw new Error("preloadCalendar() must be awaited before findReadings()");
  return findReadingsIn(lectionaryIndex, calendarIndex, resolved, candidate);
}

/**
 * 그날의 본기도 — 전례일별 원소(§5.6). 프리로드 규칙은 `findReadings` 와 같다.
 * @param {ResolvedDate} resolved
 * @returns {CandidateCollects[]}
 */
function findCollects(resolved) {
  if (!lectionaryIndex) throw new Error("preloadLectionary() must be awaited before findCollects()");
  if (!calendarIndex) throw new Error("preloadCalendar() must be awaited before findCollects()");
  return findCollectsIn(lectionaryIndex, calendarIndex, resolved);
}

/**
 * 반절 하나의 경계(표 행) — 표에 없으면 null(절 전체를 그린다). 프리로드 규칙은 `findReadings`와 같다.
 * @param {string} bookId @param {number} chapter @param {number} verse @param {"a" | "b"} half
 * @returns {HalfVerse | null}
 */
function findHalfVerse(bookId, chapter, verse, half) {
  if (!lectionaryIndex) throw new Error("preloadLectionary() must be awaited before findHalfVerse()");
  return lectionaryIndex.halfVerses.get(halfVerseKey(bookId, chapter, verse, half)) || null;
}

/**
 * 그날(양력 월일) 축성되거나 축복된 교회들 — 표의 차례 그대로, 없으면 빈 배열. 본당 표를 받지 못했으면 빈 배열이다
 * (선택 표 — §3.5). 프리로드 규칙은 `findReadings`와 같다. 「북.」 성당을 빼는 일은 화면이 한다(ADR-038 §3).
 * @param {string} dateStr "YYYY-MM-DD" @returns {ParishDedication[]}
 */
function findDedications(dateStr) {
  if (!lectionaryIndex) throw new Error("preloadLectionary() must be awaited before findDedications()");
  const p = parseDate(dateStr);
  if (!p) return [];
  const key = `${String(p.m).padStart(2, "0")}.${String(p.d).padStart(2, "0")}`;
  return (lectionaryIndex.dedications.get(key) || []).map((e) => ({ ...e }));
}

/**
 * 그날의 관구 설립일과 소속교회의 교구 설립일(`findFoundingsIn`). 본당 표를 받지 못했으면 빈 배열이다(선택 표, §3.5). 프리로드 규칙은
 * `findReadings`와 같다.
 * @param {string} dateStr "YYYY-MM-DD" @param {string} [parish]  소속교회의 교회 식별자, 빈 문자열은 선택 안 함
 * @returns {Founding[]}
 */
function findFoundings(dateStr, parish = "") {
  if (!lectionaryIndex) throw new Error("preloadLectionary() must be awaited before findFoundings()");
  const p = parseDate(dateStr);
  if (!p) return [];
  return findFoundingsIn(lectionaryIndex, `${String(p.m).padStart(2, "0")}.${String(p.d).padStart(2, "0")}`, parish);
}

/**
 * 세례명의 성인(성인 식별자, 빈 문자열은 선택 안 함)이 지키는 축일의 전례일 id(ADR-041 §5). 고르지 않았거나 목록에 없는 성인, 업데이트
 * 전의 표(성인 목록이 없다)면 빈 집합이다. 프리로드 규칙은 `resolveDate`와 같다.
 * @param {string} saintId @returns {Set<string>}
 */
function findSaintFeasts(saintId) {
  if (!calendarIndex) throw new Error("preloadCalendar() must be awaited before findSaintFeasts()");
  return new Set((saintId && calendarIndex.saintFeasts?.get(saintId)) || []);
}

/** `slugTargetsIn`의 값. 두 색인이 새로 서면 다시 만든다. @type {{ lix: LectionaryIndex, cal: CalendarIndex, ids: Set<string> } | null} */
let slugTargets = null;

/**
 * 보조 주소의 식별자 가운데 독서 세트나 표의 전례일인 것만(`slugTargetsIn`). 프리로드 규칙은 `findReadings`와 같다.
 * @param {string[]} ids @returns {string[]}
 */
function knownSlugIds(ids) {
  if (!lectionaryIndex) throw new Error("preloadLectionary() must be awaited before knownSlugIds()");
  if (!calendarIndex) throw new Error("preloadCalendar() must be awaited before knownSlugIds()");
  if (!slugTargets || slugTargets.lix !== lectionaryIndex || slugTargets.cal !== calendarIndex) {
    slugTargets = { lix: lectionaryIndex, cal: calendarIndex, ids: slugTargetsIn(lectionaryIndex, calendarIndex) };
  }
  const known = slugTargets.ids;
  return ids.filter((id) => known.has(id));
}

/**
 * 독서 세트나 전례일을 `from`부터 `to`까지 처음 지키는 날(`firstKeptDayIn`). 프리로드 규칙은 `findReadings`와 같다.
 * @param {string[]} ids @param {string} from @param {string} to
 */
function firstKeptDay(ids, from, to) {
  if (!lectionaryIndex) throw new Error("preloadLectionary() must be awaited before firstKeptDay()");
  if (!calendarIndex) throw new Error("preloadCalendar() must be awaited before firstKeptDay()");
  return firstKeptDayIn(lectionaryIndex, calendarIndex, new Set(ids), from, to);
}

/**
 * 지키는 날의 표(`extendKeptDaysIn`). 이번 전례년의 첫날부터 센다. 검색 결과의 줄과 보조 주소가 함께 쓴다(설계서 §7). 두 색인이 새로
 * 서거나 전례년이 바뀌면 처음부터 다시 센다.
 * @type {(KeptDayTable & { lix: LectionaryIndex, cal: CalendarIndex }) | null}
 */
let keptDayTable = null;
/** 표를 이어 세는 일은 한 번에 하나씩 한다. 앞의 일이 실패해도 다음 일은 한다. @type {Promise<unknown>} */
let keptDayWork = Promise.resolve();

/**
 * 지키는 날의 표를 `to`까지(표의 끝 `last`를 넘지 않게) 이어 세고 그 표를 돌려준다. 표의 끝은 표가 시작하는 해부터 `KEPT_DAYS_YEARS` 뒤다. 한 해씩 세고 해 사이마다 차례를 넘겨, 세는 동안
 * 입력이 밀리지 않게 한다(한 해에 컴퓨터에서 20-35ms). 프리로드 규칙은 `findReadings`와 같다.
 * @param {string} today "YYYY-MM-DD"  표가 시작하는 전례년을 정한다
 * @param {string} to
 * @returns {Promise<KeptDayTable>}
 */
function keptDaysThrough(today, to) {
  const run = keptDayWork.catch(() => {}).then(async () => {
    const lix = lectionaryIndex;
    const cal = calendarIndex;
    if (!lix) throw new Error("preloadLectionary() must be awaited before keptDaysThrough()");
    if (!cal) throw new Error("preloadCalendar() must be awaited before keptDaysThrough()");
    const from = liturgicalYearSpan(today).from;
    if (!keptDayTable || keptDayTable.lix !== lix || keptDayTable.cal !== cal || keptDayTable.from !== from) {
      keptDayTable = { lix, cal, from, to: "", last: keptLastFrom(from), byId: new Map(), byName: new Map() };
    }
    const table = keptDayTable;
    const end = capToLast(to, table.last);
    while (table.to < end) {
      const yearEnd = `${table.to ? Number(table.to.slice(0, 4)) + 1 : Number(table.from.slice(0, 4))}-12-31`;
      extendKeptDaysIn(lix, cal, table, yearEnd < end ? yearEnd : end);
      if (table.to < end) await new Promise((resolve) => setTimeout(resolve, 0));
    }
    return table;
  });
  keptDayWork = run;
  return run;
}

/**
 * `ask`가 답을 낼 때까지(undefined가 아닐 때까지) 표를 한 해씩 더 센다. 처음에는 `firstTo`까지 센다. 표의 끝(`table.last`)까지 셌는데도
 * 모르면 `none`이다. 표를 더 셀 수 없어 같은 물음을 되풀이하지 않게 하려는 것이다. 해 사이마다 `isStale`이 참이면(화면을 떠났으면)
 * 더 세지 않고 `none`이다. 표는 검색 결과의 줄과 함께 쓰므로, 떠난 화면의 물음이 다른 줄의 계산을 붙잡지 않게 한다(코드 리뷰 2026-11-16).
 * @template T
 * @param {string} today @param {string} firstTo @param {(table: KeptDayTable) => T | undefined} ask @param {T} none
 * @param {() => boolean} [isStale]
 * @returns {Promise<T>}
 */
async function askKeptDays(today, firstTo, ask, none, isStale = () => false) {
  let table = await keptDaysThrough(today, firstTo);
  for (;;) {
    const answer = ask(table);
    if (answer !== undefined) return answer;
    if (table.to >= table.last || isStale()) return none;
    table = await keptDaysThrough(today, `${Number(table.to.slice(0, 4)) + 1}-12-31`);
  }
}

/**
 * 검색 결과의 줄과 보조 주소가 여는 날(ADR-044 §1). 이번 전례년의 날이고(`openDayIn`), 없으면 오늘부터 처음 지키는 날이다. `from`을
 * 주면 그날부터 처음 지키는 날이다(`/lectionary/d/<slug>?from=`). 표는 이번 전례년의 첫날부터 그 해의 30년 뒤까지 센다. 그 밖의 `from`
 * (지난날, 연도를 붙인 검색이 여는 먼 해)은 표 없이 그해부터 30년 뒤까지 한 해씩 찾는다(`keptLastFrom`, ADR-044 §4). 표 안의 `from`도
 * 그해부터 30년을 찾는다. 표의 끝까지 없으면 그 뒤를 표 없이 이어 찾는다. 어느 쪽이든 해 사이마다 `isStale`이 참이면(화면을 떠났으면)
 * 그친다. 찾는 끝까지 없거나 그쳤으면 null.
 * @param {string[]} ids @param {string} today @param {string | null} [from] @param {() => boolean} [isStale]
 * @returns {Promise<KeptDay | null>}
 */
async function findReadingDay(ids, today, from = null, isStale = () => false) {
  const ly = liturgicalYearSpan(today);
  const tableLast = keptLastFrom(ly.from);
  if (from && (from < ly.from || from > tableLast)) return firstKeptDayByYear(ids, from, keptLastFrom(from), isStale);
  const ask = (/** @type {KeptDayTable} */ table) => (from ? nextDayIn(table, ids, from) : openDayIn(table, ids, today));
  const found = await askKeptDays(today, ly.to, ask, null, isStale);
  if (found || !from || isStale()) return found;
  // 표의 끝 가까이의 `from`(`?from=2055-12-01`)도 그해부터 30년을 찾는다. 표 밖의 `from`과 같은 끝이다
  const last = keptLastFrom(from);
  return last > tableLast ? firstKeptDayByYear(ids, `${Number(tableLast.slice(0, 4)) + 1}-01-01`, last, isStale) : null;
}

/**
 * 표 없이 `from`부터 `last`까지 한 해씩 처음 지키는 날을 찾는다(`firstKeptDay`). 해 사이마다 차례를 넘기고, `isStale`이 참이면 null.
 * @param {string[]} ids @param {string} from @param {string} last @param {() => boolean} isStale
 * @returns {Promise<KeptDay | null>}
 */
async function firstKeptDayByYear(ids, from, last, isStale) {
  for (let start = from; start <= last; start = `${Number(start.slice(0, 4)) + 1}-01-01`) {
    const found = firstKeptDay(ids, start, `${start.slice(0, 4)}-12-31`);
    // 표 없이 찾은 날(`firstKeptDay`)의 답에는 이름과 색이 없다. 보조 주소는 날짜, 전례일, 세트, 트랙만 쓴다
    if (found) return { ...found, name: "", colors: [] };
    await new Promise((resolve) => setTimeout(resolve, 0));
    if (isStale()) return null;
  }
  return null;
}

/**
 * 독서 세트나 전례일(`ids`)을 `from`부터 `to`까지(둘 다 포함) 지키는 날 모두(날짜 차례, 같은 날은 한 번). 해마다 같은 독서의 줄이
 * 다음 전례년에 지키는 날을 찾는다(ADR-044 §1). 표는 이번 전례년의 첫날부터 30년 뒤까지라 `from`은 그 안이어야 하고, 표의 끝을 넘는
 * 구간은 끝에서 자른다. 해 사이마다 `isStale`이 참이면(화면을 떠났으면) 그치고 빈 배열이다.
 * @param {string[]} ids @param {string} today @param {string} from @param {string} to @param {() => boolean} [isStale]
 * @returns {Promise<KeptDay[]>}
 */
async function findKeptDays(ids, today, from, to, isStale = () => false) {
  const ask = (/** @type {KeptDayTable} */ table) => {
    if (table.to < capToLast(to, table.last)) return undefined;
    /** @type {Map<string, KeptDay>} */
    const byDate = new Map();
    for (const id of ids) for (const d of table.byId.get(id) || []) if (d.date >= from && d.date <= to && !byDate.has(d.date)) byDate.set(d.date, d);
    return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
  };
  return askKeptDays(today, to, ask, /** @type {KeptDay[]} */ ([]), isStale);
}

/**
 * 이번 전례년의 성탄 평일의 화면 이름(`christmasNamesIn`). 표를 이번 전례년의 끝까지 센다.
 * @param {string} today @returns {Promise<Map<string, string>>}
 */
async function findChristmasNames(today) {
  const table = await keptDaysThrough(today, liturgicalYearSpan(today).to);
  return christmasNamesIn(table, today) || new Map();
}

/** 연도를 붙인 이름 검색의 해마다의 표(`yearDaysIn`). 범위를 다시 찾거나 같은 해를 다시 찾을 때 쓴다. 두 색인이 새로 서면 다시 센다. @type {Map<number, YearDayTable>} */
const yearDayTables = new Map();
/** 해마다의 표를 몇 해까지 남기는가. 연도의 범위(10년)를 한 번 더 찾아도 다시 세지 않는다 */
const YEAR_DAY_TABLES_KEPT = 12;
/** `yearDayTables`를 만든 색인. @type {{ lix: LectionaryIndex | null, cal: CalendarIndex | null }} */
const yearDayIndexes = { lix: null, cal: null };

/**
 * 연도를 붙인 이름 검색(ADR-044 §4): 줄마다(`ids`는 독서 세트나 전례일, `key`는 전례일) 양력 `year`년의 날(`yearDayIn`). 그해를 처음
 * 찾으면 그해의 모든 날을 계산한다(`yearDaysIn`). 프리로드 규칙은 `findReadings`와 같다.
 * @param {Array<{ ids: string[], key: string }>} rows @param {number} year
 * @returns {Array<YearDay | null>}
 */
function findYearDays(rows, year) {
  if (!lectionaryIndex) throw new Error("preloadLectionary() must be awaited before findYearDays()");
  if (!calendarIndex) throw new Error("preloadCalendar() must be awaited before findYearDays()");
  if (yearDayIndexes.lix !== lectionaryIndex || yearDayIndexes.cal !== calendarIndex) {
    yearDayTables.clear();
    yearDayIndexes.lix = lectionaryIndex;
    yearDayIndexes.cal = calendarIndex;
  }
  let table = yearDayTables.get(year);
  if (!table) {
    table = yearDaysIn(lectionaryIndex, calendarIndex, year);
    yearDayTables.set(year, table);
    // 가장 먼저 센 해부터 버린다(Map은 넣은 차례를 지킨다)
    for (const old of yearDayTables.keys()) {
      if (yearDayTables.size <= YEAR_DAY_TABLES_KEPT) break;
      yearDayTables.delete(old);
    }
  }
  const t = table;
  return rows.map(({ ids, key }) => yearDayIn(t, ids, key));
}

/**
 * 그해의 음력 날짜 자료(`kasi-lunar.json`)가 있는가. 없는 해에는 설날과 추석을 계산하지 못한다(2025-2050년만 있다). 연도를 붙인 이름
 * 검색이 그렇다고 알린다(ADR-044 §4). 프리로드 규칙은 `resolveDate`와 같다.
 * @param {number} year @returns {boolean}
 */
function hasLunarYear(year) {
  if (!calendarIndex) throw new Error("preloadCalendar() must be awaited before hasLunarYear()");
  const kasi = calendarIndex.kasi;
  return !!(kasi && kasi.years && kasi.years[String(year)]);
}

/**
 * 음력 날짜 자료(`kasi-lunar.json`)가 있는 첫 해와 마지막 해(지금은 2025-2050년). 연도를 붙인 이름 검색이 「설날과 추석은 2025-2050년만
 * 찾습니다」라고 알릴 때 쓴다(ADR-044 §4). 자료가 늘면 문장도 따라 바뀐다. 자료가 없으면 null. 프리로드 규칙은 `resolveDate`와 같다.
 * @returns {{ from: number, to: number } | null}
 */
function lunarYearSpan() {
  if (!calendarIndex) throw new Error("preloadCalendar() must be awaited before lunarYearSpan()");
  const kasi = calendarIndex.kasi;
  const years = kasi && kasi.years ? Object.keys(kasi.years).map(Number).filter(Number.isInteger) : [];
  return years.length ? { from: Math.min(...years), to: Math.max(...years) } : null;
}

/** `readingLabel`의 값: 독서 세트의 `id`와 독서 자리 → 표기. 독서 색인이 새로 서면 다시 만든다. @type {{ lix: LectionaryIndex, labels: Map<string, string> } | null} */
let readingLabels = null;

/**
 * 독서 세트 하나의 한 자리(`first`, `psalm`, `second`, `gospel`)에 적힌 표기(「요한 3:14-21」, 「루가 1:68-79 (즈가리야 송가)」). 검색
 * 결과의 줄이 쓴다(ADR-044 §1). 없으면 null. 프리로드 규칙은 `findReadings`와 같다.
 * @param {string} setId @param {string} slot @returns {string | null}
 */
function readingLabel(setId, slot) {
  if (!lectionaryIndex) throw new Error("preloadLectionary() must be awaited before readingLabel()");
  if (!readingLabels || readingLabels.lix !== lectionaryIndex) {
    readingLabels = { lix: lectionaryIndex, labels: readingLabelsIn(lectionaryIndex) };
  }
  return readingLabels.labels.get(`${setId}|${slot}`) ?? null;
}
// ── END LITURGICAL_PRELOAD ──

export {
  parseDate, toKey, addDays, dayOfWeek, dayOfYear,
  MIN_YEAR, MAX_YEAR, isComputableYear, isComputableDate,
  nearestSunday, firstSundayAfter, lastSundayBefore, nthSunday, sundayOfWeek,
  easterDate, advent1Date, baptismDate, liturgicalYearOf, liturgicalYearSpan, yearAnchors,
  seasonOf, sundayCycle, weekdayCycle, evalRule,
  buildOrdinalIndex, ordinalWeekOf, lunarDatesOf, spansOf, inSpan,
  preloadCalendar, preloadLectionary, resolveDate, findReadings, findCollects, findHalfVerse, findDedications, findFoundings, findSaintFeasts, fastOf,
  setActivatedOptionals,
  // 검색 결과의 줄과 보조 주소(`/lectionary/d/<slug>`, ADR-044 §1)가 여는 날과 다음에 읽는 날을 찾는다.
  knownSlugIds, firstKeptDay, findReadingDay, findKeptDays, findChristmasNames, readingLabel, headerColors,
  // 연도를 붙인 이름 검색(ADR-044 §4)이 그해의 날과 음력 날짜 자료가 있는지를 묻는다.
  findYearDays, hasLunarYear, lunarYearSpan,
  // 같은 유형의 성인 둘 이상을 공통 본기도 하나에 모은다(독서 뷰 — 사용자 결정 2026-11-03).
  joinNames, fillCommonName,
  // 사계재 후보인가 — 독서 뷰가 제목과 전례독서 목록에 본문의 제목을 쓴다(사용자 결정 2026-11-05).
  isEmber,
  // 선택 봉헌의 목적지 주일(§6.2) — 독서 뷰(ADR-038 §3)가 「오는/지난 주일(날짜)로 옮겨 지키는 경우」
  // 문구를 엔진과 같은 계산으로 만들기 위해 쓴다. 규칙은 그대로다 — 노출만 더했다.
  optionalDestOf,
};
