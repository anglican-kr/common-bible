// @ts-check
"use strict";

// Dates and the seasons of the church year: date arithmetic, the date of Easter, and where Advent, Christmas, Lent,
// Easter and Ordinary Time begin (design docs/design/liturgical-engine.md §4.1, §4.2, §4.4, §4.5, §4.9). Leaf module:
// no imports, no DOM, no data tables.
//
// The liturgical engine (liturgical-engine.js) builds on these and is only loaded with the calendar or the lectionary.
// The page's background follows the season on every screen (ADR-088 §1), so settings-ui.js needs the season at start-up
// without the engine. The calculation lives here once; the engine imports and re-exports it.
//
// 모든 날짜는 로컬 `new Date(y, m - 1, d)` 와 "YYYY-MM-DD" 문자열로 다룬다. `toISOString()` 은 쓰지 않는다(엔진의 머리 주석).

/**
 * @typedef {{
 *   year: number, easter: string, advent1: string, baptism: string,
 *   ash: string, pentecost: string
 * }} YearAnchors
 */
/** @typedef {import("../types.js").LiturgicalSeason} LiturgicalSeason */

// 연도 캐시(§4.9) — 순수 파생값이라 무효화가 필요 없다. 블록 밖에 두어 테스트가 prelude 로 재선언한다(설계서 §3.3).
/** @type {Map<number, YearAnchors>} */
const anchorCache = new Map();

// ── BEGIN SEASON_CORE ──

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

// ── §4.4 대림 앵커 ──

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

/**
 * Where the seasons begin, from the one `today` is in to the end of the next calendar year: `[first day, season]` in date
 * order. The last pair is January 1 after that with a null season: past it the list says nothing. The page stores the list
 * so the next launch can color its first paint before any module runs (ADR-088 §8, js/pre-fetch.js).
 * @param {string} today "YYYY-MM-DD"
 * @returns {Array<[string, LiturgicalSeason | null]>} empty when `today` is not a date
 */
function seasonStarts(today) {
  const p = parseDate(today);
  if (!p) return [];
  /** @type {Array<[string, LiturgicalSeason | null]>} */
  const all = [[toKey(p.y - 1, 12, 25), "christmas"]];
  for (const y of [p.y, p.y + 1]) {
    const a = yearAnchors(y);
    all.push([a.baptism, "ordinary"], [a.ash, "lent"], [a.easter, "easter"], [shift(a.pentecost, 1), "ordinary"],
      [a.advent1, "advent"], [toKey(y, 12, 25), "christmas"]);
  }
  all.push([toKey(p.y + 2, 1, 1), null]);
  let current = 0;
  while (current + 1 < all.length && all[current + 1][0] <= today) current++;
  return all.slice(current);
}

// ── END SEASON_CORE ──

export {
  parseDate, toKey, addDays, dayOfWeek, nearestSunday, firstSundayAfter, shift,
  easterDate, advent1Date, baptismDate, yearAnchors, seasonOf, seasonStarts,
};
