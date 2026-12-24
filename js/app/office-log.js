// @ts-check
"use strict";

// 그날의 전례독서를 그날 읽은 기록(ADR-103, 설계 docs/design/office-days-week-line.md). 읽기 기록(`reading`)의 `offices`는
// 날짜마다 그날 읽은 기도의 글자를 담는다(`{ "2026-12-24": "emv" }`, 설계 §4). 이 모듈은 그 값을 쓰고 읽는 순수 함수를 둔다.
// 병합은 js/sync/store-v2.js의 `_mergeOffices`가 맡는다(그 파일은 앱의 모듈을 가져올 수 없어 형식 검사를 따로 둔다. 둘을 함께 고친다).
// Leaf module: no imports. Nothing here reads storage or the clock on its own; dates come in as "YYYY-MM-DD" keys.

/** @typedef {import("../types.js").ReadingRecord} ReadingRecord */
/** @typedef {"eucharist" | "morning" | "midday" | "evening" | "compline"} OfficeTab */
/** @typedef {"eucharist" | "morning" | "evening"} DotOffice */
/** @typedef {"midday" | "compline"} BonusOffice */
/**
 * One day of the week line (설계 §8): its date, weekday letter, whether it is today, the offices shown as dots (in
 * DOT_OFFICES' order) and those shown as the bonus mark (in BONUS_OFFICES' order).
 * @typedef {{ date: string, weekday: string, today: boolean, dots: DotOffice[], bonus: BonusOffice[] }} WeekDay
 */

// ── BEGIN OFFICE_LOG ──
/** 탭과 글자(설계 §4). 감사성찬례 탭은 `"eucharist"`다. */
const OFFICE_MARK = Object.freeze({ eucharist: "e", morning: "m", midday: "d", evening: "v", compline: "c" });
/** 하루의 차례로 늘어놓은 다섯 기도. `officesOn`과 `monthOffices`가 이 차례로 돌려준다. */
const ALL_OFFICES = Object.freeze(/** @type {OfficeTab[]} */ (["eucharist", "morning", "midday", "evening", "compline"]));
/** 이번 주 줄과 통계가 점으로 보이는 기도와 그 차례(ADR-103 §1). */
const DOT_OFFICES = Object.freeze(/** @type {DotOffice[]} */ (["eucharist", "morning", "evening"]));
/** 점 아래에 덤 표시로 보이는 기도와 그 차례(ADR-103 §1). */
const BONUS_OFFICES = Object.freeze(/** @type {BonusOffice[]} */ (["midday", "compline"]));

// 키와 값의 형식(설계 §4). store-v2.js의 `_OFFICE_DATE_RE`, `_OFFICE_VALUE_RE`와 같아야 한다.
const OFFICE_DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const OFFICE_VALUE_RE = /^[a-z]{1,26}$/;

const WEEKDAY_LETTERS = Object.freeze(["일", "월", "화", "수", "목", "금", "토"]);
const OFFICE_NAMES = Object.freeze({ eucharist: "감사성찬례", morning: "아침기도", midday: "낮기도", evening: "저녁기도", compline: "밤기도" });

/** @param {unknown} key @returns {key is string} */
function isOfficeDate(key) { return typeof key === "string" && OFFICE_DATE_RE.test(key); }

/**
 * A day's value in its stored form: each letter once, in code point order. Anything that is not a string of 1-26
 * lowercase letters gives "" (설계 §4) — letters this build does not know stay, as a later build's offices.
 * @param {unknown} value @returns {string}
 */
function normalizeMarks(value) {
  if (typeof value !== "string" || !OFFICE_VALUE_RE.test(value)) return "";
  return [...new Set(value)].sort().join("");
}

/** @param {ReadingRecord | undefined | null} reading @param {string} date @returns {string} */
function _marksOn(reading, date) {
  const offices = reading && typeof reading === "object" ? reading.offices : undefined;
  if (!offices || typeof offices !== "object" || Array.isArray(offices) || !isOfficeDate(date)) return "";
  return Object.hasOwn(offices, date) ? normalizeMarks(/** @type {Record<string, unknown>} */ (offices)[date]) : "";
}

/**
 * 그날의 글자에 탭의 글자를 더한다. 바뀌었으면 참. 날짜나 탭이 형식에 맞지 않거나 그 글자가 이미 있으면 거짓이고 고치지 않는다.
 * `reading.offices`가 객체가 아니면 새 객체로 바꾸고, 그날의 값이 형식에 맞지 않으면 없는 것으로 보고 덮어쓴다(설계 §8. 병합도 그런 값을
 * 버리므로 잃는 것이 없다).
 * @param {ReadingRecord} reading @param {string} date "YYYY-MM-DD" @param {string} tab @returns {boolean}
 */
function addOffice(reading, date, tab) {
  if (!reading || typeof reading !== "object" || !isOfficeDate(date) || !Object.hasOwn(OFFICE_MARK, tab)) return false;
  const mark = OFFICE_MARK[/** @type {OfficeTab} */ (tab)];
  const before = _marksOn(reading, date);
  if (before.includes(mark)) return false;
  const current = reading.offices;
  /** @type {Record<string, string>} */
  const offices = current && typeof current === "object" && !Array.isArray(current) ? /** @type {Record<string, string>} */ (current) : {};
  offices[date] = normalizeMarks(before + mark);
  reading.offices = offices;
  return true;
}

/**
 * 그날 읽은 기도(형식에 맞는 글자만, 탭 이름으로, ALL_OFFICES의 차례). 없으면 빈 배열. 모르는 글자는 뺀다.
 * @param {ReadingRecord | undefined | null} reading @param {string} date @returns {OfficeTab[]}
 */
function officesOn(reading, date) {
  const marks = _marksOn(reading, date);
  return ALL_OFFICES.filter((tab) => marks.includes(OFFICE_MARK[tab]));
}

// Calendar arithmetic on the date's own year, month and day. Date.UTC serves only as a calendar here: the key is never
// a moment, so neither the device's time zone nor its daylight saving can shift a day (설계 §8).
/** @param {string} key @returns {number | null} days since 1970-01-01 */
function _dayNumber(key) {
  if (!isOfficeDate(key)) return null;
  const [y, m, d] = key.split("-").map(Number);
  // setUTCFullYear, not Date.UTC: Date.UTC reads the years 0-99 as 1900-1999.
  const back = new Date(0);
  back.setUTCFullYear(y, m - 1, d);
  const ms = back.getTime();
  // 2월 30일처럼 달력에 없는 날은 Date.UTC가 다음 달로 넘긴다. 형식 검사로 걸러지지 않으므로 여기서 거른다.
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d) return null;
  return Math.round(ms / 86400000);
}

/** @param {number} n days since 1970-01-01 @returns {string} the key, or "" past 9999-12-31 or before 0000-01-01 */
function _dayKey(n) {
  const t = new Date(n * 86400000);
  if (t.getUTCFullYear() > 9999 || t.getUTCFullYear() < 0) return "";
  return String(t.getUTCFullYear()).padStart(4, "0") + "-" + String(t.getUTCMonth() + 1).padStart(2, "0") + "-" +
    String(t.getUTCDate()).padStart(2, "0");
}

/**
 * 오늘이 있는 주의 일요일부터 토요일까지의 날짜 일곱. 교회력의 한 주가 주일에 시작하므로 지역 설정과 상관없이 일요일부터다(설계 §9).
 * 날짜가 형식에 맞지 않거나 그 주가 0000년이나 9999년 밖으로 넘어가면 빈 배열.
 * @param {string} today "YYYY-MM-DD" @returns {string[]}
 */
function weekOf(today) {
  const n = _dayNumber(today);
  if (n === null) return [];
  // 1970-01-01 was a Thursday (weekday 4). The double modulo keeps the weekday 0-6 for days before 1970 too.
  const sunday = n - (((n + 4) % 7) + 7) % 7;
  const week = Array.from({ length: 7 }, (_, i) => _dayKey(sunday + i));
  return week.includes("") ? [] : week;
}

/**
 * 이번 주 줄의 칸 일곱(설계 §8). 날짜가 형식에 맞지 않으면 빈 배열.
 * @param {ReadingRecord | undefined | null} reading @param {string} today "YYYY-MM-DD" @returns {WeekDay[]}
 */
function weekDays(reading, today) {
  return weekOf(today).map((date, i) => {
    const on = officesOn(reading, date);
    return {
      date,
      weekday: WEEKDAY_LETTERS[i],
      today: date === today,
      dots: DOT_OFFICES.filter((tab) => on.includes(tab)),
      bonus: BONUS_OFFICES.filter((tab) => on.includes(tab)),
    };
  });
}

/** "A", "A와 B", "A, B와 C". 기도의 이름은 모두 모음으로 끝나 「와」다. @param {string[]} names @returns {string} */
function _joinNames(names) {
  if (names.length <= 1) return names.join("");
  return names.slice(0, -1).join(", ") + "와 " + names[names.length - 1];
}

/**
 * 이번 주 줄의 접근성 이름(설계 §9 「접근성」). 기록이 있는 날을 차례로 「요일 기도」로 잇고, 덤 표시의 기도는 「덤으로」를 붙여 뒤에 둔다.
 * 오늘이면 요일 뒤에 「(오늘)」. 기록이 있지만 오늘은 없으면 끝에 「, 오늘은 X요일」, 기록이 없으면 「이번 주 기록 없음, 오늘은 X요일」.
 * @param {WeekDay[]} days @returns {string}
 */
function weekLabel(days) {
  const todayDay = days.find((d) => d.today);
  const todayName = todayDay ? `오늘은 ${todayDay.weekday}요일` : "";
  /** @type {string[]} */
  const parts = [];
  for (const day of days) {
    if (!day.dots.length && !day.bonus.length) continue;
    /** @type {string[]} */
    const said = [];
    if (day.dots.length) said.push(_joinNames(day.dots.map((tab) => OFFICE_NAMES[tab])));
    if (day.bonus.length) said.push("덤으로 " + _joinNames(day.bonus.map((tab) => OFFICE_NAMES[tab])));
    parts.push(`${day.weekday}요일${day.today ? "(오늘)" : ""} ${said.join(", ")}`);
  }
  if (!parts.length) return todayName ? `이번 주 기록 없음, ${todayName}` : "이번 주 기록 없음";
  const hasToday = days.some((d) => d.today && (d.dots.length || d.bonus.length));
  return `이번 주 기록: ${parts.join(", ")}${!hasToday && todayName ? `, ${todayName}` : ""}`;
}

/**
 * 그 달의 날짜마다 읽은 기도(다섯 기도 모두, ALL_OFFICES의 차례). 통계의 「기도와 독서」 달력이 쓴다. 기록이 없는 날은 넣지 않는다.
 * 날짜의 차례로 넣는다. 달이 형식에 맞지 않으면 빈 Map.
 * @param {ReadingRecord | undefined | null} reading @param {number} year @param {number} month 1-12
 * @returns {Map<string, OfficeTab[]>}
 */
function monthOffices(reading, year, month) {
  /** @type {Map<string, OfficeTab[]>} */
  const out = new Map();
  if (!Number.isInteger(year) || year < 0 || year > 9999 || !Number.isInteger(month) || month < 1 || month > 12) return out;
  const prefix = String(year).padStart(4, "0") + "-" + String(month).padStart(2, "0") + "-";
  const offices = reading && typeof reading === "object" ? reading.offices : undefined;
  if (!offices || typeof offices !== "object" || Array.isArray(offices)) return out;
  const dates = Object.keys(offices).filter((k) => k.startsWith(prefix) && _dayNumber(k) !== null).sort();
  for (const date of dates) {
    const on = officesOn(reading, date);
    if (on.length) out.set(date, on);
  }
  return out;
}

/**
 * 화면의 날짜가 그 화면을 연 때의 기기 날짜와 같으면 참(설계 §5 「기록하는 날」). 둘 다 "YYYY-MM-DD"이고, 형식에 맞지 않으면 거짓.
 * @param {string} date @param {string} openedDay @returns {boolean}
 */
function sameDay(date, openedDay) {
  return isOfficeDate(date) && date === openedDay;
}
// ── END OFFICE_LOG ──

export {
  OFFICE_MARK, ALL_OFFICES, DOT_OFFICES, BONUS_OFFICES, normalizeMarks,
  addOffice, officesOn, weekOf, weekDays, weekLabel, monthOffices, sameDay,
};
