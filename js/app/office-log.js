// @ts-check
"use strict";

// 그날의 전례독서를 그날 읽은 기록(ADR-103, 설계 docs/design/office-days-week-line.md). 읽기 기록(`reading`)의 `offices`는
// 날짜마다 그날 읽은 기도의 글자를 담는다(`{ "2026-12-24": "emv" }`, 설계 §4). 이 모듈은 그 값을 쓰고 읽는 순수 함수를 둔다.
// 병합은 js/sync/store-v2.js의 `_mergeOffices`가 맡는다(그 파일은 앱의 모듈을 가져올 수 없어 형식 검사를 따로 둔다. 둘을 함께 고친다).
// 판정(설계 §5): 전례독서 화면의 한 탭에서 그 탭의 그날 시편과 독서(판정의 대상 줄)를 모두 읽으면, 그날의 전례독서를 그날 연 화면일 때만 그날의
// 글자를 저장한다. reading-progress.js의 측정이 측정마다 `judgeOffice`를 부른다(재는 루프는 그 모듈의 것 하나다).
// Leaf module: no imports (reading-progress.js imports this one). The pure block reads no storage, DOM or clock; dates
// come in as "YYYY-MM-DD" keys.

/** @typedef {import("../types.js").ReadingRecord} ReadingRecord */
/** @typedef {"eucharist" | "morning" | "midday" | "evening" | "compline"} OfficeTab */
/** @typedef {"eucharist" | "morning" | "evening"} DotOffice */
/** @typedef {"midday" | "compline"} BonusOffice */
/**
 * One day of the week line (설계 §8): its date, weekday letter, day of the month (1-31), whether it is today, the offices
 * shown as dots (in DOT_OFFICES' order) and those shown as the bonus mark (in BONUS_OFFICES' order).
 * @typedef {{ date: string, weekday: string, day: number, today: boolean, dots: DotOffice[], bonus: BonusOffice[] }} WeekDay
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
      day: Number(date.slice(8)),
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
 * 이번 주 줄의 접근성 이름(설계 §9 「접근성」). 기록이 있는 날을 차례로 「날짜 요일 기도」로 잇고, 덤 표시의 기도는 「덤으로」를 붙여 뒤에
 * 둔다. 날짜는 화면의 날짜 숫자와 같은 날이고(이슈 #1157), 처음 말하는 날짜와 앞에서 말한 날짜와 달이 다른 날짜에만 달을 붙인다(「12월 20일」,
 * 「22일」, 「1월 1일」). 오늘이면 요일 뒤에 「(오늘)」. 기록이 있지만 오늘은 없으면 끝에 「, 오늘은 D일 X요일」, 기록이 없으면
 * 「이번 주 기록 없음, 오늘은 M월 D일 X요일」.
 * @param {WeekDay[]} days @returns {string}
 */
function weekLabel(days) {
  let saidMonth = 0;
  /** @param {WeekDay} d @returns {string} */
  const dayName = (d) => {
    const month = Number(d.date.slice(5, 7));
    const name = `${month === saidMonth ? "" : `${month}월 `}${d.day}일 ${d.weekday}요일`;
    saidMonth = month;
    return name;
  };
  /** @type {string[]} */
  const parts = [];
  for (const day of days) {
    if (!day.dots.length && !day.bonus.length) continue;
    /** @type {string[]} */
    const said = [];
    if (day.dots.length) said.push(_joinNames(day.dots.map((tab) => OFFICE_NAMES[tab])));
    if (day.bonus.length) said.push("덤으로 " + _joinNames(day.bonus.map((tab) => OFFICE_NAMES[tab])));
    parts.push(`${dayName(day)}${day.today ? "(오늘)" : ""} ${said.join(", ")}`);
  }
  const todayDay = days.find((d) => d.today);
  const hasToday = !!todayDay && (todayDay.dots.length > 0 || todayDay.bonus.length > 0);
  // The tail comes after the parts so that its month follows the same rule (said only when it differs from the last date)
  const todayName = todayDay && !hasToday ? `오늘은 ${dayName(todayDay)}` : "";
  if (!parts.length) return todayName ? `이번 주 기록 없음, ${todayName}` : "이번 주 기록 없음";
  return `이번 주 기록: ${parts.join(", ")}${todayName ? `, ${todayName}` : ""}`;
}

/**
 * 이번 주 줄이 보이는 것의 키: 일곱 날의 날짜, 점, 덤 표시. 홈이 그린 뒤 기록이 바뀌었는지(다른 탭, 동기화) 비교하는 데 쓴다(설계 §9 「그 밖의 상태」).
 * @param {ReadingRecord | undefined | null} reading @param {string} today "YYYY-MM-DD" @returns {string}
 */
function weekMarksKey(reading, today) {
  return JSON.stringify(weekDays(reading, today).map((d) => [d.date, d.dots, d.bonus]));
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
 * 화면의 날짜가 그 화면을 연 때의 그 기도의 날(`officeDayOf`)과 같으면 참(설계 §5 「기록하는 날」). 둘 다 "YYYY-MM-DD"이고, 형식에 맞지 않으면 거짓.
 * @param {string} date @param {string} openedDay @returns {boolean}
 */
function sameDay(date, openedDay) {
  return isOfficeDate(date) && date === openedDay;
}

// 밤기도가 전날의 것인 때의 끝(자정부터의 분). 아침기도를 여는 5시와 같다(sunset.js `officeTabAt`, ADR-074 §1)
const COMPLINE_NIGHT_END = 5 * 60;

/**
 * 그 탭의 기도의 날(ADR-103 §3, ADR-074 §1). 기기의 날짜이고, 밤기도는 기기 시각이 5시 전이면 전날이다. 아침기도가 그날의 시작이라 밤기도만
 * 다음 날 새벽 4시 59분까지 전날의 것으로 본다(사용자 결정 2026-12-25, 이슈 #1187). 날짜가 형식에 맞지 않으면 그대로 돌려준다.
 * @param {string} tab  전례독서 탭("eucharist"나 성무일과 탭) @param {string} today  기기의 날짜 "YYYY-MM-DD"
 * @param {number} minutes  기기 시각(자정부터의 분) @returns {string}
 */
function officeDayOf(tab, today, minutes) {
  if (tab !== "compline" || !(minutes >= 0 && minutes < COMPLINE_NIGHT_END)) return today;
  const n = _dayNumber(today);
  return n === null ? today : _dayKey(n - 1) || today;
}

/**
 * A line of the lectionary screen as the judgement sees it (설계 §5 「재는 줄과 판정의 대상」): `target` the mark of the
 * section or line it belongs to (`data-office-target`), null when it is no target; `optional` an optional verse or a line
 * of an optional psalm; `verse` a Bible line (`.verse[data-vkey]`) with its book, chapter and key, else a rite line with
 * its text.
 * @typedef {{ target: string | null, optional: boolean, verse: boolean, book: string, chapter: string, vkey: string, text: string }} OfficeLine
 */

/**
 * 줄마다 판정의 대상 이름. 대상이 아니거나 생략할 수 있는 줄은 null이다. 이름은 칸의 표시, 책과 장, 줄의 `data-vkey`를 잇고, 예식문의 줄(성서소구)은
 * 칸의 표시, 그 칸 안의 차례, 글을 잇는다. 같은 날짜와 탭을 다시 그려도 같은 줄은 같은 이름이고, 고른 독서가 바뀌면 이름이 달라진다(설계 §5
 * 「읽은 대상 줄의 기억」).
 * @param {ReadonlyArray<OfficeLine>} lines @returns {Array<string | null>}
 */
function officeTargetNames(lines) {
  /** @type {Map<string, number>} */
  const seen = new Map();
  return lines.map((line) => {
    if (line.target === null) return null;
    if (line.verse) return line.optional ? null : `${line.target}|${line.book}:${line.chapter}|${line.vkey}`;
    const k = seen.get(line.target) ?? 0;
    seen.set(line.target, k + 1);
    return line.optional ? null : `${line.target}|${k}|${line.text}`;
  });
}

/**
 * 이번 측정에서 읽은 대상 줄을 그 날짜와 탭의 기억에 더한다(`memory`를 고친다). 대상이 모두 기억에 있으면 참이다. 대상이 없으면 거짓이다.
 * @param {Map<string, Set<string>>} memory  "날짜|탭|화면을 연 날" → 읽은 대상 줄의 이름
 * @param {string} key @param {ReadonlyArray<string | null>} names @param {ReadonlyArray<boolean>} read
 * @returns {boolean}
 */
function rememberTargets(memory, key, names, read) {
  const targets = names.filter((n) => n !== null);
  if (!targets.length) return false;
  let got = memory.get(key);
  names.forEach((name, i) => {
    if (name === null || !read[i]) return;
    if (!got) memory.set(key, (got = new Set()));
    got.add(name);
  });
  return !!got && targets.every((n) => /** @type {Set<string>} */ (got).has(n));
}

/**
 * 오늘보다 이틀 넘게 앞선 날짜의 기억을 지운다(설계 §5). 키의 날짜를 읽지 못하면 지운다.
 * @param {Map<string, Set<string>>} memory @param {string} today "YYYY-MM-DD"
 */
function pruneTargets(memory, today) {
  const t = _dayNumber(today);
  if (t === null) return;
  for (const key of [...memory.keys()]) {
    const n = _dayNumber(key.split("|")[0]);
    if (n === null || n < t - 2) memory.delete(key);
  }
}
// ── END OFFICE_LOG ──

// ── Judgement (DOM) ──

/** 읽은 대상 줄의 기억. 앱을 쓰는 동안만 둔다(저장하지 않는다). @type {Map<string, Set<string>>} */
const _targetsRead = new Map();
/**
 * 판정을 마친 방문("추적기 번호|화면을 연 날"). 같은 방문에서는 다시 판정하지 않는다. 화면을 연 날을 함께 두는 까닭: 가려진 동안 날이 바뀌어
 * `openedDay`가 오늘로 바뀐 화면(reading-progress.js `reopenedDay`)은 그날 새로 연 화면이라, 전날 판정을 마쳤어도 다시 판정한다(설계 §5 「기록하는 날」).
 */
let _judgedVisit = "";

/** The device's date. Same as lectionary.js `todayKey` (this leaf module imports nothing) — keep them in step. @param {Date} now @returns {string} */
function _todayKey(now) {
  return String(now.getFullYear()).padStart(4, "0") + "-" + String(now.getMonth() + 1).padStart(2, "0") + "-" +
    String(now.getDate()).padStart(2, "0");
}

/** @param {Element} el @returns {OfficeLine} */
function _officeLine(el) {
  const mark = el.closest("[data-office-target]");
  const article = el.closest("article.chapter-text");
  return {
    target: mark ? mark.getAttribute("data-office-target") : null,
    optional: !!el.closest(".lect-optional, [data-optional-psalm]"),
    verse: el.matches(".verse[data-vkey]"),
    book: article?.getAttribute("data-book-id") ?? article?.getAttribute("data-book") ?? "",
    chapter: article?.getAttribute("data-chapter") ?? "",
    vkey: el.getAttribute("data-vkey") ?? "",
    text: el.textContent ?? "",
  };
}

/**
 * 전례독서 화면의 한 측정을 판정한다(설계 §5 「판정」). reading-progress.js의 측정이 측정마다 부른다. 대상 줄을 모두 읽었으면 그 방문의 판정을 마치고,
 * 그날의 전례독서를 그날 연 화면이면 그날의 글자를 새로 읽은 읽기 기록에 더해 저장하고 동기화를 요청한다. 화면에는 아무것도 보이지 않는다(설계 §10).
 * @param {{ id: number, date: string, tab: string, openedDay: string, lines: Element[], read: boolean[] } | null} visit
 * @returns {void}
 */
function judgeOffice(visit) {
  if (!visit || !Object.hasOwn(OFFICE_MARK, visit.tab)) return;
  const judgedKey = `${visit.id}|${visit.openedDay}`;
  if (judgedKey === _judgedVisit) return;
  // 받지 못한 본문이 있는 탭은 기록하지 않는다. 실패 문구를 그린 탭은 대상 칸이 없다(설계 §5 「기록하지 않는 화면」)
  if (document.querySelector("#app .lect-missing")) {
    _judgedVisit = judgedKey;
    return;
  }
  const names = officeTargetNames(visit.lines.map(_officeLine));
  if (!names.some((n) => n !== null)) {
    _judgedVisit = judgedKey;
    return;
  }
  pruneTargets(_targetsRead, _todayKey(new Date()));
  // 화면을 연 날도 키에 넣는다. 전날 미리 끝까지 읽은 줄이 그날 연 화면의 첫 측정에서 곧바로 판정을 채우지 않게 한다(ADR-103 §2 「그날 읽으면」)
  if (!rememberTargets(_targetsRead, `${visit.date}|${visit.tab}|${visit.openedDay}`, names, visit.read)) return;
  _judgedVisit = judgedKey;
  if (!sameDay(visit.date, visit.openedDay)) return;
  const store = window.syncStoreV2;
  if (!store) return;
  // 저장 직전에 새로 읽고, 사이에 await 없이 저장한다. 같은 기기의 다른 탭이 그사이 저장한 것을 덮지 않는다(설계 §5의 3-5)
  const reading = store.loadReading();
  if (!addOffice(reading, visit.date, visit.tab)) return;
  if (store.saveReading(reading) !== "saved") return;
  window.driveSync?.scheduleUpload("office");
}

export {
  OFFICE_MARK, ALL_OFFICES, DOT_OFFICES, BONUS_OFFICES, normalizeMarks,
  addOffice, officesOn, weekOf, weekDays, weekLabel, weekMarksKey, monthOffices, sameDay, officeDayOf, officeTargetNames, rememberTargets, pruneTargets,
  judgeOffice,
};
