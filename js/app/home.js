// @ts-check
"use strict";

// 홈(ADR-090 §5, §6, ADR-088 §2). 앱을 새로 열면 보이는 첫 화면이고, 홈 탭의 맨 아래 화면이다. 인사말, 히어로(날짜, 전례일, 지금 드릴 기도의
// 단추), 읽던 위치, 최근 북마크의 차례다. 전례일의 이름은 교회력 모듈이 정하므로 화면을 그린 뒤에 받는다(`renderHome`의 `loadCalendar`).
// 라우터(routing.js)만 이 모듈을 부르고, 이 모듈은 route, navigate, parsePath를 부르지 않는다(ADR-034 원칙 1). 링크는 보통의 링크다.

/** @typedef {import("../types.js").BooksData} BooksData */
/** @typedef {import("../types.js").BookEntry} BookEntry */
/** @typedef {import("../types.js").ReadingRecord} ReadingRecord */
/** @typedef {import("../types.js").ReadingPosition} ReadingPosition */
/** @typedef {import("../types.js").BookmarkTreeNode} BookmarkTreeNode */
/** @typedef {import("../types.js").BookmarkTreeBookmark} BookmarkTreeBookmark */
/** @typedef {"eucharist" | "morning" | "midday" | "evening" | "compline"} PrayerTab */
/** @typedef {{ book: BookEntry, chapter: number | "prologue", href: string, read: number }} PlaceCard */
/** @typedef {{ name: string, colors: Array<{ code: string, name: string }> } | null} HeroDay */

import { eveningStartOf, homePrayersAt } from "./sunset.js";
import { seasonOf, toKey } from "./season.js";
import { chapterCount, bookRounds, readingPlace, bookListHref } from "./reading-progress.js";
import { _bookmarkHref, _walkBookmarks, defaultBookmarkLabel } from "./bookmark-core.js";
import { loadChapter } from "./data-fetch.js";
import { hideAudioBar } from "./audio-player.js";
import { makeProfileButton, enterScreen } from "./profile-menu.js";
import { makeBellButton } from "./reminders-ui.js";
import { weekDays, weekLabel, weekMarksKey, officeDayOf } from "./office-log.js";
import { currentGreetingName, onProfileChange } from "./profile.js";
import { verseText } from "./views.js";

const { _$, el, clearNode, chUnit, isModifiedClick, APP_NAME, icon, ICON_PATHS, isLargeLayout, LARGE_LAYOUT_QUERY } = window.appHelpers;
const { loadBaptismalSaint, loadReadingPosition, loadOfficeBody, loadOfficeCanticles, loadSunsetPlace, loadBookmarks, loadEucharistBodyOn } = window.appStorage;

const $app = _$("app");

// ── BEGIN HOME_MODEL ──
// Pure: tests/unit/home.test.js slices this block.

/** 요일(일요일이 0). */
const HOME_WEEKDAY = ["일요일", "월요일", "화요일", "수요일", "목요일", "금요일", "토요일"];

/** 기도 단추의 글(ADR-090 §6). 감사성찬례는 설정이 예식문 전체일 때의 이름이고, 독서만이면 `prayerLabel`이 「독서」를 붙인다. */
const PRAYER_NAME = { eucharist: "감사성찬례", morning: "아침기도", midday: "낮기도", evening: "저녁기도", compline: "밤기도" };

/** 최근 북마크의 수(ADR-090 §5). */
const RECENT_BOOKMARKS = 3;

/**
 * 히어로의 날짜 줄. 「12월 23일 수요일」.
 * @param {Date} now @returns {string}
 */
function homeDateLabel(now) {
  return `${now.getMonth() + 1}월 ${now.getDate()}일 ${HOME_WEEKDAY[now.getDay()]}`;
}

// 숫자를 한국어로 읽은 끝소리의 조사: 0 영, 1 일, 2 이, 3 삼, 4 사, 5 오, 6 육, 7 칠, 8 팔, 9 구
const DIGIT_JOSA = "과과와과와와과과과와";

/**
 * 이름 뒤의 조사 「과」나 「와」(ADR-090 §5, 사용자 결정 2026-12-25). 끝 글자가 한글 음절이면 받침으로, 로마자면 끝소리를 짐작해서(l, m, n,
 * ng와 소리 나지 않는 e 앞의 l, m, n은 「과」, 그 밖은 「와」), 숫자면 한국어로 읽은 소리로 고른다. 끝의 문장 부호, 기호, 그림 문자는 건너뛴다.
 * 다른 문자 체계의 글자이거나 남는 글자가 없으면 「와」다(PM이 정한 처음 값).
 * @param {string} name @returns {"과" | "와"}
 */
function josaOf(name) {
  // NFKC turns full-width letters and digits (Ｊｏｈｎ, ２) into the plain ones.
  const chars = [...name.normalize("NFKC")];
  let end = chars.length;
  while (end > 0 && !/[\p{L}\p{N}]/u.test(chars[end - 1])) end -= 1;
  if (end === 0) return "와";
  const last = chars[end - 1];
  const code = last.codePointAt(0) ?? 0;
  // A precomposed syllable is 0xAC00 + (initial × 21 + medial) × 28 + final; final 0 is no final consonant.
  if (code >= 0xac00 && code <= 0xd7a3) return (code - 0xac00) % 28 === 0 ? "와" : "과";
  if (/[0-9]/.test(last)) return /** @type {"과" | "와"} */ (DIGIT_JOSA[Number(last)]);
  if (!/\p{Script=Latin}/u.test(last)) return "와";
  // The trailing run of Latin letters, without diacritics (José → jose), in lower case.
  let start = end;
  while (start > 0 && /\p{Script=Latin}/u.test(chars[start - 1])) start -= 1;
  const word = chars.slice(start, end).join("").normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();
  return /(?:[lmn]|ng|[lmn]e)$/.test(word) ? "과" : "와";
}

/**
 * 인사말(ADR-090 §5, ADR-094 §7). 세례명이 있으면 세례명, 없으면 앱 안의 이름(정하지 않았으면 계정의 이름)으로 「주님께서 요한과 함께」다.
 * 이름 뒤에 「님」을 붙이지 않고 조사는 이름의 끝소리로 고르며, 문장 부호는 붙이지 않는다(사용자 결정 2026-12-23, 12-25). 둘 다 없으면 앱의 이름이다.
 * @param {string} name  세례명으로 고른 성인의 이름. 없으면 빈 문자열
 * @param {string} appName
 * @param {string} [profileName]  앱 안의 이름(없으면 계정의 이름). 없으면 빈 문자열
 * @returns {string}
 */
function greetingOf(name, appName, profileName = "") {
  const who = name.trim() || profileName.trim();
  return who ? `주님께서 ${who}${josaOf(who)} 함께` : appName;
}

/**
 * 세례명으로 고른 성인의 이름. 월별 축일 표(`sanctoral.json`)의 `saints`에서 식별자로 찾고, 이름(`name`)이 비었으면 호칭(`title`)의 괄호 앞이다.
 * 없으면 빈 문자열이다.
 * @param {unknown} table @param {string} id @returns {string}
 */
function saintNameOf(table, id) {
  if (!id || !table || typeof table !== "object") return "";
  const saints = /** @type {{ saints?: unknown }} */ (table).saints;
  if (!Array.isArray(saints)) return "";
  const saint = saints.find((s) => s && typeof s === "object" && s.id === id);
  if (!saint) return "";
  if (typeof saint.name === "string" && saint.name.trim()) return saint.name.trim();
  return typeof saint.title === "string" ? saint.title.replace(/\(.*$/, "").trim() : "";
}

/**
 * 기도 단추의 글. 감사성찬례는 설정 「전례/예식문 보기」가 독서만이면 「감사성찬례 독서」다(ADR-090 §6).
 * @param {PrayerTab} tab @param {boolean} rite @returns {string}
 */
function prayerLabel(tab, rite) {
  return tab === "eucharist" && !rite ? "감사성찬례 독서" : PRAYER_NAME[tab];
}

/**
 * 기도 단추가 여는 오늘의 전례독서 주소. 쿼리는 calendar.js `lectionaryPathOf`와 같다(오늘이라 날짜를 적지 않는다). 낮기도와 밤기도는 늘
 * 예식문이라 형식을 적지 않는다. 감사성찬례와 아침기도, 저녁기도는 설정 「전례/예식문 보기」의 형식이고, 예식문이면 요일별 송가도 설정을 따른다.
 * `date`를 주면 그날의 주소다. 5시 전의 밤기도는 전날의 밤기도라 날짜를 적는다(`prayerHref`, ADR-090 §6, 이슈 #1187).
 * @param {PrayerTab} tab @param {"readings" | "rite" | "weekly"} form @param {string | null} [date]  "YYYY-MM-DD"
 * @returns {string}
 */
function prayerPath(tab, form, date = null) {
  const base = date ? `/lectionary/${date}` : "/lectionary";
  if (tab === "eucharist") return form === "readings" ? base : `${base}?rite=1`;
  if (tab === "midday" || tab === "compline") return `${base}?office=${tab}`;
  return `${base}?office=${tab}${form === "readings" ? "" : "&rite=1"}${form === "weekly" ? "&canticles=1" : ""}`;
}

/**
 * 그 시각에 기도 단추가 여는 주소. 기도의 날(office-log.js `officeDayOf`)이 오늘이면 날짜 없는 오늘의 주소이고, 0시부터 5시 전의 밤기도는
 * 전날의 날짜를 적은 주소다(ADR-074 §1, 사용자 결정 2026-12-25, 이슈 #1187). 날짜 없는 주소는 늘 기기의 오늘로 읽히기 때문이다.
 * @param {PrayerTab} tab @param {"readings" | "rite" | "weekly"} form @param {Date} now
 * @returns {string}
 */
function prayerHref(tab, form, now) {
  const today = toKey(now.getFullYear(), now.getMonth() + 1, now.getDate());
  const day = officeDayOf(tab, today, now.getHours() * 60 + now.getMinutes());
  return prayerPath(tab, form, day === today ? null : day);
}

/**
 * 책마다 마지막으로 읽은 때(UTC 초). 읽은 기록(`reading.log`)의 가장 늦은 때이고, 기록이 없으면 그 책이 없다.
 * @param {ReadingRecord} reading @returns {Map<string, number>}
 */
function lastReadTimes(reading) {
  /** @type {Map<string, number>} */
  const times = new Map();
  const log = reading && Array.isArray(reading.log) ? reading.log : [];
  for (const entry of log) {
    if (!Array.isArray(entry)) continue;
    const [t, bookId] = entry;
    if (typeof t !== "number" || !Number.isFinite(t) || typeof bookId !== "string") continue;
    if (t > (times.get(bookId) ?? -Infinity)) times.set(bookId, t);
  }
  return times;
}

/**
 * 홈의 읽던 위치(ADR-090 §5): 읽기 기록이 있는 책마다 카드 하나. 가는 곳은 성서 목록의 책과 같다(`bookListHref`, ADR-069 §4). 마지막에 읽은 책
 * (`lastRead`)이 먼저이고, 그다음은 마지막으로 읽은 때가 늦은 책부터, 때의 기록이 없는 책은 `books`의 차례(성서의 차례)로 뒤에 둔다. 읽기 기록이 없어도
 * 마지막에 읽은 책이면 카드가 있다(이 기능 전부터 쓰던 사람, ADR-069 §4). `read`는 이번 회차에 읽은 장의 비율(0부터 1)이다. 전례시편과 송가는 통독의
 * 책이 아니라 넣지 않는다.
 * @param {ReadonlyArray<BookEntry>} books @param {ReadingRecord} reading @param {ReadingPosition | null} lastRead
 * @returns {PlaceCard[]}
 */
function placeCards(books, reading, lastRead) {
  const times = lastReadTimes(reading);
  /** @type {Array<{ card: PlaceCard, first: boolean, time: number, order: number }>} */
  const rows = [];
  books.forEach((book, order) => {
    if (book.division === "liturgical") return;
    const place = readingPlace(reading, book);
    const first = lastRead?.bookId === book.id;
    if (!place.started && !first) return;
    const n = Number.isSafeInteger(book.chapter_count) && book.chapter_count > 0 ? book.chapter_count : 0;
    let done = 0;
    if (place.started) {
      const rounds = bookRounds(reading, book);
      for (let c = 1; c <= n; c++) if (chapterCount(reading, book.id, c) > rounds) done++;
    }
    const href = bookListHref(reading, book, lastRead);
    // 기록이 없는 마지막 책은 이어읽기의 장(머리말도)을 보인다. 링크가 그리 간다(`bookListHref`)
    const chapter = !place.started && lastRead && lastRead.bookId === book.id ? lastRead.chapter : place.chapter;
    rows.push({ card: { book, chapter, href, read: n ? done / n : 0 }, first, time: times.get(book.id) ?? -Infinity, order });
  });
  rows.sort((a, b) => Number(b.first) - Number(a.first) || b.time - a.time || a.order - b.order);
  return rows.map((r) => r.card);
}

/**
 * 최근 북마크(ADR-090 §5): 저장한 때(`createdAt`)가 늦은 것부터 `n`개. 폴더 안의 북마크도 센다. 때가 같으면 목록의 차례다.
 * @param {BookmarkTreeNode[]} tree @param {(tree: BookmarkTreeNode[], fn: (item: BookmarkTreeNode) => void) => void} walk
 * @param {number} n
 * @returns {BookmarkTreeBookmark[]}
 */
function recentBookmarks(tree, walk, n) {
  /** @type {Array<{ bm: BookmarkTreeBookmark, i: number }>} */
  const found = [];
  walk(tree, (item) => {
    if (item.type === "bookmark" && typeof item.bookId === "string" && Number.isSafeInteger(item.chapter)) found.push({ bm: item, i: found.length });
  });
  found.sort((a, b) => (b.bm.createdAt || 0) - (a.bm.createdAt || 0) || a.i - b.i);
  return found.slice(0, n).map((f) => f.bm);
}

/**
 * 북마크 줄에 보이는 본문 한 줄: 그 북마크의 첫 절의 글. 단락 기호(¶)는 뺀다. 그 절이 없으면 빈 문자열이다.
 * 번호가 같으면 그 장의 절이 다른 장에서 옮겨 실린 절(`chapter_ref`)과 그리스어 추가 본문(`lxx_only`)보다 먼저다. 잠언 5:22의 줄에
 * 앞에 실린 6:22가 나왔다(2026-12-30까지). 그 번호의 제 절이 없을 때만 그런 절의 글이다. 저장값이 번호뿐이라
 * 이사 40장에서 41:6만 골라 저장해도 40:6의 글이 나온다(known-issues §16.2).
 * @param {{ verses?: unknown }} data  장 자료 @param {string | undefined} verseSpec
 * @returns {string}
 */
function bookmarkSnippet(data, verseSpec) {
  const first = verseSpec === "all" || !verseSpec ? 1 : parseInt(verseSpec, 10);
  if (!Number.isSafeInteger(first) || !Array.isArray(data?.verses)) return "";
  const named = data.verses.filter((v) => v && v.number === first);
  const verse = named.find((v) => v.chapter_ref == null && !v.lxx_only) ?? named[0];
  if (!verse || !Array.isArray(verse.segments)) return "";
  return verseText(verse.segments);
}
/**
 * 읽던 위치의 카드가 보이는 값을 모은 열쇠. 홈을 보는 동안 다시 계산해 같으면 그 묶음을 건드리지 않는다(#1223).
 * @param {PlaceCard[]} cards @returns {string}
 */
function placesKey(cards) {
  return JSON.stringify(cards.map((c) => [c.book.id, c.chapter, c.href, c.read]));
}

/**
 * 최근 북마크의 줄이 보이는 값을 모은 열쇠(#1223). 줄마다 북마크의 id, 이름, 가는 곳, 장, 절의 범위다. 본문 한 줄은 장과 절의 범위가 정한다.
 * @param {ReadonlyArray<{ bm: BookmarkTreeBookmark, label: string, href: string }>} rows @returns {string}
 */
function bookmarksKey(rows) {
  return JSON.stringify(rows.map((r) => [r.bm.id, r.label, r.href, r.bm.bookId, r.bm.chapter, r.bm.verseSpec ?? null]));
}
// ── END HOME_MODEL ──

/** 지금 홈을 보이는 동안 기도 단추를 고치는 타이머. 홈이 아닌 화면을 그리면 다음 틱에서 멈춘다. @type {ReturnType<typeof setInterval> | null} */
let _prayerTimer = null;
/** 세례명 목록(`sanctoral.json`)을 받는 중이거나 받은 것. 실패하면 비워 다음에 다시 받는다. @type {Promise<unknown> | null} */
let _saints = null;

function loadSaints() {
  return (_saints ??= fetch("/data/lectionary/sanctoral.json")
    .then((res) => {
      if (!res.ok) throw new Error(`sanctoral.json: ${res.status}`);
      return res.json();
    })
    .catch((e) => { _saints = null; throw e; }));
}

/** 설정 「전례/예식문 보기」의 형식. lectionary.js `settingForm`과 같다. @returns {"readings" | "rite" | "weekly"} */
function settingForm() {
  return loadOfficeBody() !== "rite" ? "readings" : loadOfficeCanticles() === "weekly" ? "weekly" : "rite";
}

/** 지금 시각에 보일 기도 단추(ADR-090 §6). @param {Date} now @returns {PrayerTab[]} */
function prayersNow(now) {
  const minutes = now.getHours() * 60 + now.getMinutes();
  const evening = eveningStartOf(loadSunsetPlace(), now, Intl.DateTimeFormat().resolvedOptions().timeZone).minutes;
  return homePrayersAt(minutes, loadOfficeBody() === "rite", evening);
}

/** 인사말 앞의 비둘기(ADR-088 §9). 사용자가 준 선 그림의 세 획이다. @returns {SVGSVGElement} */
function buildDove() {
  const ns = "http://www.w3.org/2000/svg";
  const svg = /** @type {SVGSVGElement} */ (document.createElementNS(ns, "svg"));
  svg.setAttribute("class", "home-dove");
  svg.setAttribute("viewBox", "114 119 270 270");
  svg.setAttribute("aria-hidden", "true");
  const g = document.createElementNS(ns, "g");
  for (const d of [
    "M238 188C236 160 244 138 258 125C262 145 268 165 278 180C288 195 292 215 290 235",
    "M290 235C305 215 322 205 338 210C348 213 352 222 355 228L366 232L354 237C345 248 338 265 334 285C326 318 295 342 255 345C225 346 190 356 160 370C150 374 141 369 147 361C166 345 188 324 205 302C220 290 232 276 238 266",
    "M238 266C205 270 168 260 152 236C140 218 134 184 132 145C155 162 188 180 225 190C248 196 268 212 280 232",
  ]) {
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    g.appendChild(path);
  }
  svg.appendChild(g);
  return svg;
}

// 이번 주 줄의 오늘 비둘기(ADR-088 §9, ADR-103 §5): 내려오는 정면 모습, 면. 디자인 작업 폴더 genvisual.py의 DOVE_FRONT 네 패스(몸, 꼬리, 두 날개)다
const TODAY_DOVE = [
  "M16 25.6 C14 24 12.4 20.8 12.4 16.8 C12.4 12.6 14 9.4 16 9.4 C18 9.4 19.6 12.6 19.6 16.8 C19.6 20.8 18 24 16 25.6 Z",
  "M14.4 11.4 L12.9 5.8 Q16 7.2 19.1 5.8 L17.6 11.4 Z",
  "M13.6 19.8 C9 19.4 4.2 15.8 1.2 9.8 C5.4 9.8 10.2 10.6 13.6 12 Z",
  "M18.4 19.8 C23 19.4 27.8 15.8 30.8 9.8 C26.6 9.8 21.8 10.6 18.4 12 Z",
];

/** @param {string} name @param {Record<string, string>} attrs @returns {SVGElement} */
function svgEl(name, attrs) {
  const node = /** @type {SVGElement} */ (document.createElementNS("http://www.w3.org/2000/svg", name));
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  return node;
}

/** 오늘의 요일 글자 위의 작은 비둘기(설계 office-days-week-line §9). @returns {SVGElement} */
function buildTodayDove() {
  const svg = svgEl("svg", { class: "home-week-dove", viewBox: "0 0 32 32", "aria-hidden": "true" });
  for (const d of TODAY_DOVE) svg.appendChild(svgEl("path", { d }));
  return svg;
}

/**
 * 낮기도와 밤기도의 덤 표시: 별표(여섯 갈래, 둥근 끝의 선). 사용자가 고른 안 B다(2026-12-24, 설계 §9 「덤 표시의 모양」).
 * @param {string} office @returns {SVGElement}
 */
function buildBonusMark(office) {
  const svg = svgEl("svg", {
    class: "home-week-bonus-mark", viewBox: "0 0 16 16", "aria-hidden": "true", fill: "none", stroke: "currentColor",
    "stroke-width": "2.2", "stroke-linecap": "round", "data-office": office,
  });
  for (const [x1, y1, x2, y2] of [["8", "2", "8", "14"], ["2.8", "5", "13.2", "11"], ["2.8", "11", "13.2", "5"]]) {
    svg.appendChild(svgEl("line", { x1, y1, x2, y2 }));
  }
  return svg;
}

/**
 * 이번 주 줄(ADR-103 §5, 설계 §9). 일요일부터 토요일까지 요일 글자와 그 아래 날짜 숫자(이슈 #1157), 기록이 있는 날에만 점(감사성찬례, 아침기도,
 * 저녁기도)과 그 아래 덤 표시(낮기도, 밤기도), 오늘은 요일 글자 위의 비둘기다. 줄 전체가 하나의 이름으로 읽히는 그림이다(`role="img"`). 통계 화면이 생기기 전이라 누르는 것이 아니다.
 * @param {import("../types.js").ReadingRecord} reading @param {string} today "YYYY-MM-DD"
 * @returns {HTMLElement}
 */
function buildWeekLine(reading, today) {
  const days = weekDays(reading, today);
  const line = el("div", { className: "home-week", role: "img", "aria-label": weekLabel(days) });
  line.dataset.week = weekMarksKey(reading, today);
  for (const day of days) {
    const cell = el("div", { className: "home-week-day", "aria-hidden": "true", "data-date": day.date });
    const letter = el("span", { className: "home-week-letter" }, day.weekday);
    if (day.today) {
      cell.classList.add("home-week-day--today");
      letter.appendChild(buildTodayDove());
    }
    const num = el("span", { className: "home-week-num" }, String(day.day));
    const dots = el("span", { className: "home-week-dots" });
    for (const office of day.dots) dots.appendChild(el("span", { className: "home-week-dot", "data-office": office }));
    const bonus = el("span", { className: "home-week-bonus" });
    for (const office of day.bonus) bonus.appendChild(buildBonusMark(office));
    cell.append(letter, num, dots, bonus);
    line.appendChild(cell);
  }
  return line;
}

/**
 * 비둘기가 있을 때 인사말이 한 줄에 들어가지 않으면 비둘기를 숨긴다(ADR-090 §5, 사용자 결정 2026-12-24). 판정은 비둘기가 있을 때의
 * 줄 수로만 한다. 숨긴 뒤 넓어진 자리에 한 줄로 들어가도 숨긴 채 둔다.
 * @param {HTMLElement} text  `.home-greeting-text`
 */
function fitDove(text) {
  const row = text.closest(".home-greeting");
  if (!row || !text.isConnected) return;
  // Judge with the dove shown: hiding it widens the text, and judging that layout would bring the dove back. Both class
  // changes land before the next paint, so the dove does not flicker.
  row.classList.remove("home-greeting--no-dove");
  const style = getComputedStyle(text);
  const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.3;
  row.classList.toggle("home-greeting--no-dove", text.getBoundingClientRect().height > line * 1.5);
}

// Re-judges when the text's box changes size: the window's width, the font size setting, or a name that wraps differently.
// Judging restores the size the observer last reported, so it does not start another round.
const doveObserver = typeof ResizeObserver === "function"
  ? new ResizeObserver((entries) => {
    for (const { target } of entries) {
      if (target.isConnected) fitDove(/** @type {HTMLElement} */ (target));
      else doveObserver?.unobserve(target);
    }
  })
  : null;
// A web font that arrives late can change the wrap without changing the text's box (one line before and after, dove hidden).
document.fonts?.addEventListener?.("loadingdone", () => {
  for (const text of document.querySelectorAll(".home-greeting-text")) fitDove(/** @type {HTMLElement} */ (text));
});

/** @param {HTMLElement} text @param {string} greeting */
function setGreeting(text, greeting) {
  text.textContent = greeting;
  fitDove(text);
}

/**
 * 인사말 줄. 세례명이 있으면 목록을 받은 뒤 이름을 적고, 그동안 글은 비어 있다(줄의 높이는 그대로다). 받지 못하면 앱의 이름이다.
 * @returns {HTMLElement}
 */
function buildGreeting() {
  const text = el("p", { className: "home-greeting-text" });
  const row = el("div", { className: "home-greeting" });
  // 인사말 줄 끝의 종(ADR-109 §7)과 프로필 단추(ADR-092 §1). 큰 화면은 상단 바에 같은 단추가 있어 CSS가 숨긴다
  row.append(buildDove(), text, makeBellButton(), makeProfileButton());
  // The first judgment comes from the observer once the row is on the page and has a size.
  doveObserver?.observe(text);
  const saint = loadBaptismalSaint();
  if (!saint) {
    text.dataset.saint = "";
    setGreeting(text, greetingOf("", APP_NAME, currentGreetingName()));
  } else {
    loadSaints().then((table) => saintNameOf(table, saint), () => "")
      .then((name) => {
        text.dataset.saint = name;
        setGreeting(text, greetingOf(name, APP_NAME, currentGreetingName()));
      });
  }
  return row;
}

// 앱 안의 이름이나 계정의 이름이 바뀌면(편집, 다른 기기에서 받은 것, 로그아웃) 보이는 인사말을 고친다. 세례명은 그린 때의 것이다.
onProfileChange(() => {
  for (const text of document.querySelectorAll(".home-greeting-text")) {
    const saint = /** @type {HTMLElement} */ (text).dataset.saint;
    if (saint === undefined) continue;   // 세례명 목록을 받는 중
    setGreeting(/** @type {HTMLElement} */ (text), greetingOf(saint, APP_NAME, currentGreetingName()));
  }
});

/**
 * 기도 단추를 다시 채운다. 단추가 둘이면 크기가 같다(CSS). 글과 주소가 그대로면 건드리지 않아 포커스가 남는다.
 * @param {HTMLElement} box @param {Date} now
 */
function fillPrayers(box, now) {
  const rite = loadOfficeBody() === "rite";
  const form = settingForm();
  // 감사성찬례는 그날의 설정 형식이다. 주일과 성탄대축일은 설정과 상관없이 예식문이라 「감사성찬례」다(ADR-093 §6)
  const euRite = loadEucharistBodyOn(toKey(now.getFullYear(), now.getMonth() + 1, now.getDate())) === "rite";
  const want = prayersNow(now).map((tab) => (tab === "eucharist"
    ? { tab, label: prayerLabel(tab, euRite), href: prayerHref(tab, euRite ? "rite" : "readings", now) }
    : { tab, label: prayerLabel(tab, rite), href: prayerHref(tab, form, now) }));
  const key = JSON.stringify(want);
  if (box.dataset.prayers === key) return;
  box.dataset.prayers = key;
  clearNode(box);
  for (const p of want) box.appendChild(el("a", { className: "home-prayer", href: p.href, "data-prayer": p.tab }, p.label));
}

// 「가까운 교회 찾기」 단추의 이름(ADR-111 §8). 평소에는 아이콘만 보이고, 그때도 읽는 이름은 이것이다
const CHURCH_BUTTON_LABEL = "가까운 교회 찾기";
// 누른 뒤 화면을 옮기기까지. 늘어나는 시간(style.css `.home-church-label`, --duration-base)과 글을 보는 짧은 틈이다
const CHURCH_OPEN_MS = 320;

/** 늘어나는 중인 단추와 타이머. 홈이 그사이 다시 그려져도 하나다. @type {{ btn: HTMLElement, timer: number } | null} */
let _churchOpening = null;
const CHURCH_LEAVE = /** @type {const} */ (["click", "popstate", "pagehide"]);

/** 늘어나는 동안 다른 일이 생겼다: 다른 것을 눌렀거나, 뒤로 갔거나, 앱을 내렸다. 옮기지 않는다. */
function cancelChurchOpening() {
  if (!_churchOpening) return;
  clearTimeout(_churchOpening.timer);
  _churchOpening.btn.classList.remove("home-church-btn--opening");
  _churchOpening.btn.closest(".home-hero-head")?.classList.remove("home-hero-head--over");
  endChurchOpening();
}
function endChurchOpening() {
  _churchOpening = null;
  for (const type of CHURCH_LEAVE) window.removeEventListener(type, onChurchLeave, true);
  document.removeEventListener("visibilitychange", onChurchLeave);
}
/** @param {Event} e */
function onChurchLeave(e) {
  if (e.type === "visibilitychange" && document.visibilityState !== "hidden") return;
  if (e.type === "click" && e.target instanceof Element && e.target.closest(".home-church-btn")) return;   // the same press again
  cancelChurchOpening();
}

/**
 * 히어로 오른쪽 위의 「가까운 교회 찾기」 단추(ADR-111 §8, 설계 church-finder §9.1). 핀 아이콘만 있는 원이고, 누르면 왼쪽으로 늘어나 이름을 보인 뒤
 * 찾기 화면을 연다(사용자 결정 2027-01-02). 앞 화면의 표시와 함께 열어(profile-menu.js `enterScreen`) 그 화면의 ‹ 단추가 홈으로 돌아간다. 홈을 그릴
 * 때 교회의 자료를 받지 않는다.
 * @returns {HTMLElement}
 */
function buildChurchButton() {
  const a = el("a", { className: "home-church-btn", href: "/churches", "aria-label": CHURCH_BUTTON_LABEL },
    icon(ICON_PATHS.mapPin, "home-church-icon"), el("span", { className: "home-church-label", "aria-hidden": "true" }, el("span", {}, CHURCH_BUTTON_LABEL)));
  a.addEventListener("click", (e) => {
    if (e.defaultPrevented || isModifiedClick(e)) return;
    e.preventDefault();
    // Pressed again while it grows, or while the finder is on its way: the address changes before the home is gone.
    if (_churchOpening || location.pathname === "/churches") return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { enterScreen("/churches", false); return; }
    hideDateUnder(a);
    a.classList.add("home-church-btn--opening");
    const from = location.href;
    _churchOpening = { btn: a, timer: window.setTimeout(() => {
      if (location.href !== from) { cancelChurchOpening(); return; }   // another screen was opened by something else than a press
      endChurchOpening();   // it stays grown until the finder takes its place
      enterScreen("/churches", false);
    }, CHURCH_OPEN_MS) };
    for (const type of CHURCH_LEAVE) window.addEventListener(type, onChurchLeave, true);
    document.addEventListener("visibilitychange", onChurchLeave);
  });
  return a;
}

/** 늘어난 단추에 날짜의 자리도 필요하면 날짜를 숨긴다. 큰 화면의 단추는 날짜의 줄에 있지 않다. @param {HTMLElement} btn */
function hideDateUnder(btn) {
  const head = btn.closest(".home-hero-head");
  if (!head) return;
  const label = /** @type {HTMLElement} */ (btn.querySelector(".home-church-label > span")), date = /** @type {HTMLElement} */ (head.firstElementChild);
  head.classList.toggle("home-hero-head--over", date.offsetWidth + btn.offsetWidth - label.offsetWidth + label.scrollWidth + 8 > head.clientWidth);
}

/**
 * 「가까운 교회 찾기」 단추를 화면에 맞는 줄의 끝에 둔다. 휴대폰은 날짜의 줄이고, 인사말까지 카드 안에 있는 큰 화면은 인사말의 줄이다(사용자 지시
 * 2027-01-02). CSS로만 옮기지 않는 것은 키보드로 옮겨 가는 차례도 보이는 차례와 같아야 하기 때문이다.
 * @param {Element} home
 */
function placeChurchButton(home) {
  const btn = /** @type {HTMLElement | null} */ (home.querySelector(".home-church-btn"));
  const row = home.querySelector(isLargeLayout() ? ".home-greeting" : ".home-hero-head");
  if (!btn || !row || btn.parentElement === row) return;
  const focused = document.activeElement === btn;
  // Pressed already, it goes on growing and opens the finder all the same.
  btn.closest(".home-hero-head")?.classList.remove("home-hero-head--over");
  row.appendChild(btn);
  if (btn.classList.contains("home-church-btn--opening")) hideDateUnder(btn);
  if (focused) btn.focus({ preventScroll: true });
}
window.matchMedia?.(LARGE_LAYOUT_QUERY).addEventListener?.("change", () => placeChurchButton($app));

/**
 * 히어로(ADR-090 §5, ADR-088 §2). 색은 감싸는 `.home-top`의 `data-hero`가 정한다. 큰 화면에서는 인사말까지 그 그라디언트 안에 있다.
 * @param {Date} now @param {() => Promise<HeroDay>} heroDay
 * @returns {HTMLElement}
 */
function buildHero(now, heroDay) {
  const hero = el("section", { className: "home-hero", "aria-label": "오늘" });
  const date = el("a", { className: "home-date", href: "/calendar" }, homeDateLabel(now));
  date.appendChild(el("span", { className: "home-date-chevron", "aria-hidden": "true" }, "»"));
  const head = el("div", { className: "home-hero-head" }, date, buildChurchButton());
  const dot = el("span", { className: "home-day-dot lit-swatch", hidden: "" });
  const name = el("span", { className: "home-day-name" });
  const day = el("p", { className: "home-day" });
  day.append(dot, name);
  const prayers = el("div", { className: "home-prayers" });
  fillPrayers(prayers, now);
  // 밤기도 단추의 날은 누르는 때의 시각으로 다시 정한다. 1분마다 고치므로 자정을 넘긴 직후 그 틈에 누르면 날짜 없는 주소가 새 날의 밤기도를 연다.
  // 누르기 시작할 때(가운데 단추, 길게 눌러 새 탭) 고치고, 키보드로 누를 때는 click에서 고친다. 이 처리기는 문서의 라우터보다 먼저 돌고, 라우터는
  // 누른 때의 `href`를 읽는다(이슈 #1187)
  /** @param {Event} e */
  const refreshCompline = (e) => {
    const a = e.target instanceof Element ? e.target.closest("a.home-prayer[data-prayer='compline']") : null;
    if (a) a.setAttribute("href", prayerHref("compline", settingForm(), new Date()));
  };
  prayers.addEventListener("pointerdown", refreshCompline);
  prayers.addEventListener("click", refreshCompline);
  // 기도 단추와 이번 주 줄 사이의 가는 선(사용자 결정 2026-12-21). 넓은 히어로의 상자에서는 두지 않는다(CSS)
  const rule = el("div", { className: "home-week-rule", "aria-hidden": "true" });
  const today = toKey(now.getFullYear(), now.getMonth() + 1, now.getDate());
  hero.append(head, day, prayers, rule, buildWeekLine(window.syncStoreV2?.loadReading() ?? {}, today));
  heroDay().then((d) => {
    if (!d || !hero.isConnected) return;
    name.textContent = d.name;
    const color = d.colors[0];
    if (color) {
      dot.className = `home-day-dot lit-swatch lit-swatch--${color.code}`;
      dot.hidden = false;
      // 색은 점으로만 보이므로 이름을 읽어 준다(DESIGN.md §2 「전례색」)
      name.setAttribute("aria-label", `${d.name}, ${d.colors.map((c) => c.name).join(" · ")}`);
    }
  }, (e) => console.error(e));
  return hero;
}

/** @param {BooksData} books @returns {PlaceCard[]} 저장된 읽기 기록과 읽던 곳으로 만든 지금의 카드 */
function placesNow(books) {
  return placeCards(books, window.syncStoreV2?.loadReading() ?? {}, loadReadingPosition());
}

/**
 * 읽던 위치(ADR-090 §5). 휴대폰은 옆으로 넘기는 한 줄이다(CSS).
 * @param {BooksData} books @param {PlaceCard[]} [cards] @returns {HTMLElement}
 */
function buildPlaces(books, cards = placesNow(books)) {
  const section = el("section", { className: "home-section home-places", "aria-labelledby": "home-places-title" });
  section.dataset.key = placesKey(cards);
  section.appendChild(el("h2", { className: "home-section-title", id: "home-places-title" }, "읽던 위치"));
  if (!cards.length) {
    section.appendChild(el("p", { className: "home-empty" }, "성서를 읽으면 책마다 읽던 곳이 여기에 보입니다"));
    return section;
  }
  const list = el("ul", { className: "home-place-list", role: "list" });
  for (const c of cards) {
    const place = c.chapter === "prologue" ? "머리말" : `${c.chapter}${chUnit(c.book.id)}`;
    const percent = Math.round(c.read * 100);
    const a = el("a", { className: "home-place", href: c.href, "aria-label": `${c.book.name_ko} ${place}, 이번 회차 ${percent}% 읽음` });
    a.dataset.focusKey = c.book.id;
    a.append(
      el("span", { className: "home-place-book", "aria-hidden": "true" }, c.book.name_ko),
      el("span", { className: "home-place-chapter", "aria-hidden": "true" }, place),
    );
    const bar = el("span", { className: "home-place-bar", "aria-hidden": "true" });
    // 읽은 장이 없으면 채운 막대를 두지 않는다. 있으면 아주 적어도 보이게 CSS가 최소 폭을 준다
    if (c.read > 0) {
      const fill = el("span", { className: "home-place-fill" });
      fill.style.setProperty("--read", String(c.read));
      bar.appendChild(fill);
    }
    a.appendChild(bar);
    const li = el("li");
    li.appendChild(a);
    list.appendChild(li);
  }
  section.appendChild(list);
  return section;
}

/**
 * 지금 저장된 북마크로 만든 최근 북마크의 줄.
 * @param {BooksData} books @returns {Array<{ bm: BookmarkTreeBookmark, label: string, href: string }>}
 */
function bookmarkRowsNow(books) {
  return recentBookmarks(loadBookmarks(), _walkBookmarks, RECENT_BOOKMARKS)
    .map((bm) => ({ bm, label: bm.label || defaultBookmarkLabel(bm, books), href: _bookmarkHref(bm) }));
}

/**
 * 최근 북마크(ADR-090 §5). 본문 한 줄은 장 자료를 받은 뒤 채운다. 「모두 보기」는 다른 화면으로 가지 않고 홈 위에 북마크 목록을 연다
 * (ADR-096 §5). 주소(`/bookmarks`)는 새 탭으로 열 때 쓰인다. 다시 그릴 때 `all`로 앞의 「모두 보기」를 넘기면 그 단추를 그대로 옮겨 쓴다: 그
 * 단추에서 연 목록은 닫힐 때 그 단추로 포커스를 돌려주고, 팝오버는 그 단추 아래에 떠 있다(#1223).
 * 남는 줄의 본문 한 줄은 `texts`(앞 묶음의 글, `snippetKey`로 찾는다)에서 바로 채워 비었다가 다시 채워지지 않게 한다.
 * @param {BooksData} books @param {ReturnType<typeof bookmarkRowsNow>} [rows] @param {HTMLElement | null} [all]
 * @param {Map<string, string>} [texts]
 * @returns {HTMLElement}
 */
function buildBookmarks(books, rows = bookmarkRowsNow(books), all = null, texts = new Map()) {
  const section = el("section", { className: "home-section home-bookmarks", "aria-labelledby": "home-bookmarks-title" });
  section.dataset.key = bookmarksKey(rows);
  const head = el("div", { className: "home-section-head" });
  head.appendChild(el("h2", { className: "home-section-title", id: "home-bookmarks-title" }, "최근 북마크"));
  if (rows.length) head.appendChild(all ?? buildSeeAll());
  section.appendChild(head);
  if (!rows.length) {
    section.appendChild(el("p", { className: "home-empty" }, "저장한 북마크가 여기에 보입니다"));
    return section;
  }
  const list = el("ul", { className: "home-bookmark-list", role: "list" });
  for (const { bm, label, href } of rows) {
    const a = el("a", { className: "home-bookmark", href });
    a.dataset.focusKey = bm.id;
    const text = el("span", { className: "home-bookmark-text" });
    a.dataset.snippet = snippetKey(bm);
    a.append(el("span", { className: "home-bookmark-ref" }, label), text);
    const kept = texts.get(a.dataset.snippet);
    if (kept) text.textContent = kept;
    else {
      loadChapter(/** @type {string} */ (bm.bookId), /** @type {number} */ (bm.chapter))
        .then((data) => { text.textContent = bookmarkSnippet(data, bm.verseSpec); }, () => {});
    }
    const li = el("li");
    li.appendChild(a);
    list.appendChild(li);
  }
  section.appendChild(list);
  return section;
}

/** 본문 한 줄을 정하는 값: 장과 절의 범위. @param {BookmarkTreeBookmark} bm @returns {string} */
function snippetKey(bm) {
  return `${bm.bookId}|${bm.chapter}|${bm.verseSpec ?? ""}`;
}

/** 그려진 최근 북마크의 본문 한 줄, `snippetKey`마다. 아직 받지 못한 줄은 넣지 않는다. @param {Element} section @returns {Map<string, string>} */
function shownSnippets(section) {
  /** @type {Map<string, string>} */
  const texts = new Map();
  for (const a of section.querySelectorAll("a.home-bookmark")) {
    const text = a.querySelector(".home-bookmark-text")?.textContent;
    const key = /** @type {HTMLElement} */ (a).dataset.snippet;
    if (key && text) texts.set(key, text);
  }
  return texts;
}

/** 「모두 보기」. @returns {HTMLElement} */
function buildSeeAll() {
  const all = el("a", { className: "home-all", href: "/bookmarks" }, "모두 보기");
  all.addEventListener("click", (e) => {
    if (isModifiedClick(e)) return;
    e.preventDefault();
    window.openBookmarkDrawer?.(null, null, all);
  });
  return all;
}

/**
 * 홈을 보는 동안 북마크나 읽기 기록이 바뀌면 읽던 위치와 최근 북마크 가운데 보이는 값이 달라진 묶음만 바꾼다(#1223). 홈 전체를 다시 그리지
 * 않아 스크롤과 히어로가 그대로이고, 달라진 것이 없으면 DOM을 건드리지 않는다(본문 한 줄을 다시 받지 않는다). 목록의 다시 그리기
 * (bookmark-tree.js `_rerenderActiveBookmarkTree`: 목록에서 한 모든 저장과 동기화의 병합 뒤)와 다른 탭의 저장(storage 이벤트)이 부른다.
 */
function refreshHomeLists() {
  const books = _homeBooks;
  const home = $app.querySelector(":scope > .home");
  if (!books || !home) return;
  const places = /** @type {HTMLElement | null} */ (home.querySelector(".home-places"));
  if (places) {
    const cards = placesNow(books);
    if (places.dataset.key !== placesKey(cards)) swapSection(places, () => buildPlaces(books, cards));
  }
  const marks = /** @type {HTMLElement | null} */ (home.querySelector(".home-bookmarks"));
  if (marks) {
    const rows = bookmarkRowsNow(books);
    if (marks.dataset.key !== bookmarksKey(rows)) {
      const all = /** @type {HTMLElement | null} */ (marks.querySelector(".home-all"));
      const texts = shownSnippets(marks);
      swapSection(marks, () => buildBookmarks(books, rows, rows.length ? all : null, texts));
    }
  }
}

/**
 * 묶음을 바꾸고, 옆으로 넘긴 자리를 이어 두고, 포커스가 그 안에 있었으면 새 묶음의 같은 줄(없으면 같은 자리의 줄, 「모두 보기」, 묶음의 제목)로 옮긴다. 새 묶음은
 * 포커스를 읽은 뒤에 만든다: 만들면서 옮겨 오는 「모두 보기」는 그때 포커스를 잃는다.
 * @param {HTMLElement} old @param {() => HTMLElement} build
 */
function swapSection(old, build) {
  const active = document.activeElement;
  const had = active instanceof HTMLElement && old.contains(active);
  /** @type {HTMLElement[]} */
  const before = had ? Array.from(old.querySelectorAll("[data-focus-key]")) : [];
  const index = had ? before.findIndex((n) => n.contains(active)) : -1;
  const key = had ? (/** @type {HTMLElement | null} */ (active.closest("[data-focus-key]"))?.dataset.focusKey ?? null) : null;
  // The phone's 읽던 위치 is one row scrolled sideways (CSS): the new row starts where the reader left it.
  const left = old.querySelector("ul")?.scrollLeft ?? 0;
  const next = build();
  old.replaceWith(next);
  const list = next.querySelector("ul");
  if (list && left) list.scrollLeft = left;
  if (!had) return;
  // A moved node loses focus (it left the document for a moment); 「모두 보기」 carried over is focused again.
  if (next.contains(active)) { active.focus({ preventScroll: true }); return; }
  /** @type {HTMLElement[]} */
  const after = Array.from(next.querySelectorAll("[data-focus-key]"));
  const target = (key && after.find((n) => n.dataset.focusKey === key))
    || (index >= 0 && after.length ? after[Math.min(index, after.length - 1)] : null)
    || /** @type {HTMLElement | null} */ (next.querySelector(".home-all"))
    || focusableTitle(next);
  target?.focus({ preventScroll: true });
}

/** 묶음의 제목을 포커스를 받을 수 있게 해 돌려준다. 탭 키의 차례에는 넣지 않는다. @param {Element} section @returns {HTMLElement | null} */
function focusableTitle(section) {
  const title = /** @type {HTMLElement | null} */ (section.querySelector(".home-section-title"));
  if (title) title.tabIndex = -1;
  return title;
}

/**
 * 「모두 보기」에서 연 북마크 목록이 닫힐 때 그 단추가 없어졌으면(모두 지웠으면) 포커스를 받을 곳: 최근 북마크의 제목이다(#1223).
 * bookmark.js의 `returnFocusFallback`이 부른다. 홈이 아니면 null이다.
 * @returns {HTMLElement | null}
 */
function seeAllFallback() {
  const section = $app.querySelector(":scope > .home .home-bookmarks");
  if (!section) return null;
  return /** @type {HTMLElement | null} */ (section.querySelector(".home-all")) || focusableTitle(section);
}

/**
 * 홈을 그린다(ADR-090 §5). 휴대폰에서는 제목 표시줄을 숨긴다(CSS `html.home-view`).
 * @param {BooksData} books
 * @param {{ loadCalendar: () => Promise<{ heroDayOf: (date: string) => Promise<HeroDay> }>, keepScroll?: boolean }} deps  교회력 모듈을 받는
 *   함수(routing.js)와, 같은 주소를 다시 그리는가
 */
function renderHome(books, deps) {
  // 제목 표시줄의 제목은 「홈」이다. 휴대폰에서는 숨고(스크린 리더에는 남는다) 큰 화면에서는 상단 바 가운데에 보인다. 인사말에 앱의 이름이 있다
  window.setTitle("홈");
  hideAudioBar();
  clearNode($app);
  _homeBooks = books;
  const now = new Date();
  const today = toKey(now.getFullYear(), now.getMonth() + 1, now.getDate());
  // 히어로의 색은 오늘의 절기이고 설정 「절기에 맞춰 바탕색 적용」과 상관없다(ADR-088 §3). 큰 화면에서는 인사말도 그 색 안에 있어 감싸는 칸에 둔다
  const top = el("div", { className: "home-top", "data-hero": seasonOf(today) });
  top.append(buildGreeting(), buildHero(now, () => deps.loadCalendar().then((mod) => mod.heroDayOf(today))));
  const below = el("div", { className: "home-below" });
  below.append(buildPlaces(books), buildBookmarks(books));
  const home = el("div", { className: "home" });
  home.append(top, below);
  placeChurchButton(home);
  $app.appendChild(home);
  // 홈은 맨 위에서 시작한다. 뒤로 가기로 돌아왔으면 그 뒤에 탭 기억이 떠날 때의 스크롤을 되살린다(tab-history.js `onRouteEnd`). 같은 주소를
  // 다시 그릴 때(동기화로 받은 값)는 보던 자리에 둔다
  if (!deps.keepScroll) window.scrollTo({ top: 0, behavior: "instant" });
  watchPrayers(today);
}

/**
 * 홈을 보는 동안 1분마다, 그리고 앱을 다시 볼 때 기도 단추를 지금 시각으로 고친다(ADR-090 §6). 날이 바뀌었으면 홈을 다시 그리고, 뒤를
 * 막는 창이 열려 있으면 닫힌 뒤에 그린다. 홈이 화면에서 내려가면 멈춘다.
 * @param {string} day  그린 날 "YYYY-MM-DD"
 */
function watchPrayers(day) {
  if (_prayerTimer !== null) clearInterval(_prayerTimer);
  const tick = () => {
    if (_onShown !== onShown) return;   // 창이 닫히기를 기다리는 사이 홈을 새로 그렸다
    const box = /** @type {HTMLElement | null} */ ($app.querySelector(".home-prayers"));
    if (!box) {
      if (_prayerTimer !== null) clearInterval(_prayerTimer);
      _prayerTimer = null;
      document.removeEventListener("visibilitychange", onShown);
      return;
    }
    const now = new Date();
    if (toKey(now.getFullYear(), now.getMonth() + 1, now.getDate()) !== day) {
      // 창이 닫히기를 기다리는 동안 홈은 통째로 어제의 것이다. 히어로와 기도 단추의 날이 어긋나지 않게 단추만 먼저 고치지 않는다
      window.redrawHere?.({ whenBlocked: tick, beforeEvent: false, pageView: false });
      return;
    }
    fillPrayers(box, now);
    // 같은 기기의 다른 탭이 기도를 마쳐 기록이 바뀌었으면 줄만 다시 그린다(설계 §9 「그 밖의 상태」)
    const line = /** @type {HTMLElement | null} */ ($app.querySelector(".home-week"));
    const reading = window.syncStoreV2?.loadReading() ?? {};
    if (line && line.dataset.week !== weekMarksKey(reading, day)) line.replaceWith(buildWeekLine(reading, day));
  };
  // 다시 볼 때 두 묶음도 지금 저장소와 맞춘다. 놓친 storage 이벤트가 있어도 바뀐 것이 없으면 아무것도 하지 않는다(#1223)
  const onShown = () => { if (document.visibilityState === "visible") { tick(); refreshHomeLists(); } };
  document.removeEventListener("visibilitychange", _onShown);
  _onShown = onShown;
  document.addEventListener("visibilitychange", onShown);
  _prayerTimer = setInterval(tick, 60 * 1000);
}
/** The visibility listener of the home screen shown last, removed before the next is added. @type {() => void} */
let _onShown = () => {};
/** The book list the home was drawn with, for refreshHomeLists. @type {BooksData | null} */
let _homeBooks = null;

// 같은 기기의 다른 탭이 북마크, 읽기 기록(둘 다 동기화 문서 `bible-bookmarks-v2`), 읽던 곳(`bible-last-read`)을 저장했다(#1223). 키가 null이면
// 저장소를 비운 것이다. 옛 북마크 키(`bible-bookmarks`)는 동기화 문서가 없는 기기의 저장소다
const HOME_STORAGE_KEYS = new Set(["bible-bookmarks-v2", "bible-bookmarks", "bible-last-read"]);
window.addEventListener("storage", (e) => {
  if (e.key === null || HOME_STORAGE_KEYS.has(e.key)) refreshHomeLists();
});

// 뒤로-앞으로 캐시에서 되살린 페이지는 그동안의 storage 이벤트를 받지 못했다
window.addEventListener("pageshow", (e) => { if (e.persisted) refreshHomeLists(); });

window.homeScreen = { refresh: refreshHomeLists, seeAllFallback };

/**
 * 세례명으로 고른 성인의 이름(인사말과 같은 규칙). 고르지 않았거나 목록을 받지 못하면 빈 문자열이다. 통계 화면이 그림에 넣을 이름의 처음 값에
 * 쓴다(stats.js, 이슈 #1228).
 * @returns {Promise<string>}
 */
async function baptismalName() {
  const saint = loadBaptismalSaint();
  if (!saint) return "";
  try { return saintNameOf(await loadSaints(), saint); } catch { return ""; }
}

export { renderHome, greetingOf, josaOf, prayerPath, placeCards, recentBookmarks, bookmarkSnippet, placesKey, bookmarksKey, baptismalName };
