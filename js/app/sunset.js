// @ts-check
"use strict";

// 해 지는 시각과 저녁기도를 여는 시각(ADR-074 §2, §3). Pure functions: the device's location comes in as an argument and
// nothing here reads storage, the network or the clock on its own, so the location never leaves this module's callers
// (ADR-074 §4). Leaf module: no imports.

/** @typedef {import("../types.js").SunsetPlace} SunsetPlace */
/** @typedef {import("../types.js").EveningStart} EveningStart */

// ── BEGIN SUNSET ──
// 위치가 없거나 계산한 일몰을 쓸 수 없을 때 저녁기도를 여는 시각(17시, 자정부터의 분. ADR-074 §2)
const EVENING_FALLBACK = 17 * 60;
// 일몰을 쓰는 구간. 14시 전이면 낮기도(11-14시)와, 21시부터면 밤기도(21시부터)와 겹친다(ADR-074 §2)
const SUNSET_EARLIEST = 14 * 60;
const SUNSET_LATEST = 21 * 60;

/**
 * 그날 일몰의 기기 시각(자정부터의 분, 반올림). 일몰은 해의 윗가장자리가 지평선 아래로 내려가는 때다(대기의 굴절을 넣은 천정각
 * 90.833°). NOAA의 간단한 천문 계산식이다(ADR-074 §2). 해가 지지 않거나 뜨지 않는 날은 `null`이다.
 * @param {string} dateKey  "YYYY-MM-DD"
 * @param {number} lat  위도(북쪽이 +) @param {number} lon  경도(동쪽이 +)
 * @param {number} offset  그날 기기 시각이 UTC보다 앞선 분(서울 540, 일광 절약 시간의 런던 60)
 * @returns {number | null}
 */
function sunsetMinutes(dateKey, lat, lon, offset) {
  const [y, m, d] = dateKey.split("-").map(Number);
  // Day of the year from 1; Date.UTC keeps the count free of the device's time zone and daylight saving.
  const n = Math.round((Date.UTC(y, m - 1, d) - Date.UTC(y, 0, 1)) / 86400000) + 1;
  const g = (2 * Math.PI / 365) * (n - 1);
  const eqt = 229.18 * (0.000075 + 0.001868 * Math.cos(g) - 0.032077 * Math.sin(g)
    - 0.014615 * Math.cos(2 * g) - 0.040849 * Math.sin(2 * g));
  const decl = 0.006918 - 0.399912 * Math.cos(g) + 0.070257 * Math.sin(g) - 0.006758 * Math.cos(2 * g)
    + 0.000907 * Math.sin(2 * g) - 0.002697 * Math.cos(3 * g) + 0.00148 * Math.sin(3 * g);
  const rad = Math.PI / 180;
  const x = Math.cos(90.833 * rad) / (Math.cos(lat * rad) * Math.cos(decl)) - Math.tan(lat * rad) * Math.tan(decl);
  if (x > 1 || x < -1) return null;   // polar night (x > 1) or midnight sun (x < -1)
  return Math.round(720 - 4 * (lon - Math.acos(x) / rad) - eqt + offset);
}

/**
 * 오늘(`now`의 기기 날짜) 저녁기도를 여는 시각과 그 까닭. 다른 날짜를 열어도 오늘의 일몰이다(ADR-074 §2). 시차는 그날 정오의 것이라
 * 일광 절약 시간을 쓰는 곳에서도 그날의 시각이다. 저장한 시간대 이름과 지금의 이름이 다르면 저장한 곳의 일몰을 지금 있는 곳의 시각으로
 * 잘못 읽으므로 17시다. 시차가 아니라 이름으로 견준다(시차로 견주면 일광 절약 시간을 쓰는 곳에서 해마다 반년씩 17시가 된다).
 * @param {SunsetPlace | null} place  설정 「해 질 때 저녁기도」가 저장한 위치. 꺼져 있으면 null
 * @param {Date} now
 * @param {string} zone  지금 기기의 시간대 이름(`Intl.DateTimeFormat().resolvedOptions().timeZone`)
 * @returns {EveningStart}
 */
function eveningStartOf(place, now, zone) {
  if (!place) return { minutes: EVENING_FALLBACK, why: "off" };
  if (place.zone !== zone) return { minutes: EVENING_FALLBACK, why: "zone" };
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  const d = now.getDate();
  const offset = -new Date(y, m - 1, d, 12).getTimezoneOffset();
  const key = `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
  const sunset = sunsetMinutes(key, place.lat, place.lon, offset);
  if (sunset === null || sunset < SUNSET_EARLIEST || sunset >= SUNSET_LATEST) return { minutes: EVENING_FALLBACK, why: "range" };
  return { minutes: sunset, why: "sunset" };
}

/** 「오후 5시」, 「오후 5시 14분」. 저녁기도를 여는 시각은 늘 14시부터 21시 전이라 오후다. @param {number} minutes @returns {string} */
function afternoonTime(minutes) {
  const h = Math.floor(minutes / 60) - 12;
  const min = minutes % 60;
  return min ? `오후 ${h}시 ${min}분` : `오후 ${h}시`;
}

/**
 * 설정 줄 아래의 글(ADR-074 §3). 꺼져 있으면 시각만, 켜져 있으면 「오늘」과 그날의 시각, 켰지만 17시를 쓰면 그 까닭을 붙인다.
 * @param {EveningStart} start
 * @returns {string}
 */
function eveningCaption(start) {
  if (start.why === "off") return `${afternoonTime(start.minutes)}부터`;
  const today = `오늘 ${afternoonTime(start.minutes)}부터`;
  if (start.why === "zone") return `${today}. 시간대가 바뀌었습니다`;
  if (start.why === "range") return `${today}. 오늘은 해 지는 시각을 쓸 수 없습니다`;
  return today;
}
// ── END SUNSET ──

export { EVENING_FALLBACK, sunsetMinutes, eveningStartOf, eveningCaption };
