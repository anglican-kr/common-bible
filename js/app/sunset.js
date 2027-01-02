// @ts-check
"use strict";

// 해 지는 시각과 저녁기도를 여는 시각(ADR-074 §2, §3), 그리고 그 시각으로 고르는 기도(전례독서 화면의 탭, ADR-074 §1, 홈의 기도 단추,
// ADR-090 §6). 둘 다 이 모듈에 두는 것은 홈이 교회력 모듈을 받기 전에 단추를 그리기 때문이다. Pure functions: the device's location comes in as an argument and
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
  // The clock against the sun. West of the date line (Kiribati, Samoa) a place has a western longitude and a clock ahead of UTC;
  // added as they are, the two would come out a whole day late.
  const ahead = (((offset - 4 * lon + 720) % 1440) + 1440) % 1440 - 720;
  return Math.round(720 + ahead + 4 * Math.acos(x) / rad - eqt);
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
 * 설정 줄 이름 옆의 글(ADR-074 §3). 그날의 시각이고, 켰지만 17시를 쓰면 그 까닭을 붙인다. 2026-12-23에 앞의 「오늘」을 뺐다(사용자 결정, #1048).
 * 꺼져 있을 때와 켜져 있을 때가 같은 표기여서, 켰는지는 스위치가 말한다.
 * @param {EveningStart} start
 * @returns {string}
 */
function eveningCaption(start) {
  const from = `${afternoonTime(start.minutes)}부터`;
  if (start.why === "zone") return `${from}. 시간대가 바뀌었습니다`;
  if (start.why === "range") return `${from}. 해 지는 시각을 쓸 수 없는 날입니다`;
  return from;
}
/**
 * 시각으로 고르는 탭(ADR-074 §1. ADR-066 §1, ADR-068 §2, ADR-071 §2의 시각표를 대체했다). 0시부터 아침기도, 10시부터 감사성찬례(null), 해 질 때부터
 * 저녁기도다. 설정이 예식문 전체이면 자정부터 5시 전까지 밤기도이고, 11시부터 13시 59분까지 낮기도, 21시부터 밤기도다. 「독서만」에는 밤기도 탭이
 * 없어 5시 전에도 아침기도다.
 * @param {number} minutes  기기 시각(자정부터의 분) @param {boolean} [rite]  설정 「성무일과」가 예식문 전체인가
 * @param {number} [eveningStart]  저녁기도를 여는 시각(자정부터의 분, `eveningStartOf`). 늘 14시부터 21시 전이고, 주지 않으면 17시다
 * @returns {"morning" | "midday" | "evening" | "compline" | null}
 */
function officeTabAt(minutes, rite = false, eveningStart = 17 * 60) {
  if (minutes < 5 * 60) return rite ? "compline" : "morning";
  if (minutes < 10 * 60) return "morning";
  if (minutes < eveningStart) return rite && minutes >= 11 * 60 && minutes < 14 * 60 ? "midday" : null;
  return rite && minutes >= 21 * 60 ? "compline" : "evening";
}

/**
 * 홈의 기도 단추(ADR-090 §6). 시각표는 `officeTabAt`과 같다. 5시부터 10시 전에는 감사성찬례와 아침기도를, 낮기도 시간에는 감사성찬례와 낮기도를
 * 나란히 두고, 그 밖에는 그 시각의 탭 하나다. `"eucharist"`는 감사성찬례 탭이다.
 * @param {number} minutes  기기 시각(자정부터의 분) @param {boolean} [rite]  설정 「전례/예식문 보기」가 예식문 전체인가
 * @param {number} [eveningStart]  저녁기도를 여는 시각(`officeTabAt`과 같다)
 * @returns {Array<"eucharist" | "morning" | "midday" | "evening" | "compline">}
 */
function homePrayersAt(minutes, rite = false, eveningStart = 17 * 60) {
  const tab = officeTabAt(minutes, rite, eveningStart);
  if (tab === "morning" && minutes >= 5 * 60) return ["eucharist", "morning"];
  if (tab === "midday") return ["eucharist", "midday"];
  return [tab ?? "eucharist"];
}
// ── END SUNSET ──

// 위치가 거부되었을 때 허용하는 방법(ADR-074 §3, #1105). 「해 질 때 저녁기도」(settings-ui.js)와 가까운 교회 찾기(churches.js, ADR-111 §2)가
// 함께 쓴다. 허용하는 곳이 운영체제마다 달라 고른다: 아이폰은 기기의 설정(위치 서비스, 브라우저의 위치 접근), Android와 PC는 권한 창에서 막으면
// 브라우저의 사이트 권한이다. 메뉴 이름은 판마다 달라 확인할 수 있는 이름만 쓴다. 글은 「…확인한 뒤」로 끝나 다음에 할 일을 이어 쓴다
/** @type {Readonly<Record<"ios" | "android" | "desktop", string>>} */
const LOCATION_DENIED_HOW = Object.freeze({
  ios: "기기의 설정에서 위치 서비스가 켜져 있는지, Safari(또는 쓰는 브라우저)와 이 사이트에 위치 접근이 허용되어 있는지 확인한 뒤",
  android: "기기의 설정에서 위치가 켜져 있는지, 브라우저의 사이트 설정에서 이 사이트의 위치가 허용되어 있는지 확인한 뒤",
  desktop: "브라우저의 사이트 설정에서 이 사이트의 위치를 허용하고 컴퓨터의 위치 서비스가 켜져 있는지 확인한 뒤",
});

/**
 * 위치를 받지 못한 까닭의 알림 창(ADR-074 §3). 거부(코드 1)와 그 밖의 실패를 가른다. 설정 「해 질 때 저녁기도」와 전례독서 알림이 함께 쓴다.
 * @param {number} code  `GeolocationPositionError.code` @param {"ios" | "android" | "desktop"} os
 * @param {string} again  「다시 켜 주세요.」 @param {string} tail  그때까지 어떻게 되는지
 * @returns {{ title: string, message: string }}
 */
function placeFailNotice(code, os, again, tail) {
  return code === 1 ? { title: "위치가 허용되지 않았습니다", message: `${LOCATION_DENIED_HOW[os]} ${again} ${tail}` }
    : { title: "위치를 확인하지 못했습니다", message: `잠시 뒤 ${again} ${tail}` };
}

export { placeFailNotice, EVENING_FALLBACK, sunsetMinutes, eveningStartOf, eveningCaption, officeTabAt, homePrayersAt, LOCATION_DENIED_HOW };
