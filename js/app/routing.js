// @ts-check
"use strict";

// Routing — extracted from views.js (ADR-034 PR5a). Owns URL parsing
// (parsePath), SPA navigation (navigate), the route() orchestrator + page meta
// / analytics, the reading-position scroll tracker (startScrollTracking), and
// the global link-click + popstate listeners. The chapter-reading tracker lives
// in reading-progress.js; route() starts and stops it.
//
// route() dispatches to view renderers IMPORTED from views.js — the
// dependency is one-directional (views never call route/navigate/parsePath,
// verified). Search / bookmark / settings / citations view + overlay functions
// are reached through the window facade because those modules call route /
// navigate / parsePath back; that cycle stays on the facade per ADR-034
// (registry inversion is a later step, PR5b).

/** @typedef {import("../types.js").BooksData} BooksData */
/** @typedef {import("../types.js").BookEntry} BookEntry */
/** @typedef {import("../types.js").Route} Route */
/** @typedef {import("../types.js").ViewTitle} ViewTitle */
/** @typedef {import("./views.js").BibleFailureKind} BibleFailureKind */

import { loadBooks, loadChapter, loadPrologue } from "./data-fetch.js";
import { isWellFormedSpec } from "./verse-spec.js";
import { pageViewAddress } from "./masked-address.js";
import { startReadingTracker, stopReadingTracker, startLectionaryTracker, startPsalterTracker, placeRecord } from "./reading-progress.js";
import {
  renderBookList, holdDivisionUnderline, renderChapterList, renderChapter, findVerseAnchor, renderPrologue,
  renderLoading, renderBibleFailure, divisionOrder, bibleListPath, BOOK_LIST_TITLE, DIVISION_LABELS, listTabLabel, renderLiturgicalLoadFailure,
} from "./views.js";
import { renderHome } from "./home.js";
import { weekMarksKey } from "./office-log.js";
import { toKey } from "./season.js";
import { prefetchBodySlices } from "./fonts.js";
import { chapterOrder } from "./audio-engine.js";
// 독서 여정 화면(ADR-102 §1, 설계 reading-grid §12)
import { renderStats } from "./stats.js";
// 가까운 교회 찾기(ADR-111 §8). 교회의 자료는 그 화면을 처음 열 때 받는다
import { renderChurches, forgetChurchPosition, FINDER_TITLE } from "./churches.js";
// The calendar tab and the lectionary view (ADR-038 §1-§3) are not imported
// here: route() loads them with import() the first time one of their routes
// opens (openLazyView), so a session that only reads the Bible never loads the
// liturgical engine, the lectionary view or the calendar (about 210KB of
// source, 70KB gzipped). The measured gain is the cold first visit's boot path
// (Slow 4G DOMContentLoaded −390 ms, 2026-10-17); a warm start was within noise
// either way, since the browser compiles function bodies lazily. A deep link
// to either view also loads them only once route() runs — a cold first visit
// draws the view later than when they were boot tags (Slow 4G +160-198 ms,
// accepted 2026-10-18: a modulepreload from <head> closed that gap, but WebKit
// kept a failed preload for the tab, so 「다시 불러오기」 could not recover —
// ADR-038 「검토한 대안 — 모듈 로드」 E). The seam stays one-directional —
// neither calls route / navigate / parsePath, their controls are plain links
// (ADR-034 principle 1), and the shell they share with this module (title,
// header control, failure screen) lives in views.js. sw.js still precaches all
// three for offline, and tests/unit/sw.test.js follows these import() calls.

const { _$, clearNode, chapterLabel, isModifiedClick, focusSpotOf, restoreFocusSpot, APP_NAME } = window.appHelpers;
const { barBottom } = window.appBars;
const {
  loadReadingPosition, saveReadingPosition, loadBookOrder,
  loadLectionaryAltShow, loadParish, loadBaptismalSaint, loadOfficeBody, loadOfficeCanticles,
} = window.appStorage;
const { dismissLaunchScreen, updateThemeMetaColor } = window.appSettings;
const { readingContext } = window;

// DOM anchors. Redeclared locally so routing.js is self-contained.
const $app = _$("app");
const $divisionTabsSlot = _$("division-tabs-slot");
const $lectTabsSlot = _$("lect-tabs-slot");
const $searchInput = /** @type {HTMLInputElement} */ (_$("search-input"));
const $searchClear = _$("search-clear");
const $searchBar = _$("search-bar");

// ── Reading-position scroll tracker + route state ──
/** Stops the chapter's scroll tracker; `flush` first runs a scroll-stop still waiting on its timer. @type {((flush?: boolean) => void) | null} */
let _scrollTrackCleanup = null;
/** Runs a scroll-stop still waiting on its timer now, and keeps tracking. @type {(() => void) | null} */
let _scrollTrackFlush = null;
/** Whether `<html>` carries `home-view` (setHomeView). */
let _homeShown = false;
/** Whether the first screen's time is noted (the end of route()). */
let _firstScreenNoted = false;

/**
 * 홈의 모습(`<html class="home-view">`, ADR-090 §5)을 켜고 끈다. 바뀔 때만 `theme-color`를 다시 맞춘다.
 * @param {boolean} on
 */
function setHomeView(on) {
  if (on === _homeShown) return;
  _homeShown = on;
  document.documentElement.classList.toggle("home-view", on);
  updateThemeMetaColor();
}
// ADR-031: route() 호출마다 증가. 리다이렉트(books→resume 등)로 route 가 재진입하면
// 바깥 호출의 finally(onRouteEnd 스크롤 복원)가 이미 낡았음을 알도록 시퀀스로 검사한다.
let _routeSeq = 0;
/** The view the last route() started drawing; `null` before the first (leavesReading, ADR-079 §1). @type {string | null} */
let _shownView = null;
// 같은 화면을 다시 그리는 링크(`data-focus-key` — 전례독서의 날짜 이동 · 전례독서 목록 · 세그먼트, 캘린더의 달 이동, 구분 탭,
// 검색의 페이지 이동)를 누른 자리(WCAG 2.4.3, ADR-031 §5). 아래 클릭 인터셉터가 이동 직전에 재고(helpers.js focusSpotOf),
// route() 가 시작하자마자 꺼내 비운다 — 그래서 자리는 그것을 남긴 누름의 route() 에만 쓰인다(뒤로 가기 · 탭 전환 ·
// 리다이렉트는 자리 없이 시작한다). 새 화면이 커밋된 뒤 finally 에서 그 route 가 여전히 최신이면 돌려준다.
/** @type {import("../types.js").FocusSpot | null} */
let _pendingFocusSpot = null;
/**
 * The verse being read is the last one that starts at or above this far below the top bar. A verse whose first
 * line starts just under the bar is already in view, while the one before it ends under the bar or on that line.
 * The bar's height is measured (bars.js barBottom) — it was 80 from the top of the screen, that bottom plus
 * this margin at the default font size, so under a 62px status-bar inset it could save a verse the bar covered whole.
 */
const READING_LINE_BELOW_BAR_PX = 20;
/**
 * The last of `items` (document order) that starts at or above the reading line: the verse being read
 * (`startScrollTracking`) and the place a font-size change holds (`holdReadingPlace`).
 * @param {Iterable<Element>} items
 * @param {(item: Element) => boolean} [accept]  items that fail are skipped
 * @returns {Element | null}
 */
function itemAtReadingLine(items, accept = () => true) {
  const readingLine = barBottom() + READING_LINE_BELOW_BAR_PX;
  /** @type {Element | null} */
  let found = null;
  for (const item of items) {
    if (!accept(item)) continue;
    if (item.getBoundingClientRect().top > readingLine) break;
    found = item;
  }
  return found;
}

/** 지금 화면이 글자 크기 변화에서 읽던 자리를 지키는 동안의 이벤트 구독. 화면을 옮기면(`route`) 끊는다. @type {AbortController | null} */
let _placeHold = null;
/**
 * 글자 크기만 바뀌어도(다른 기기에서 동기화한 글자 크기, settings-ui.js `applyFontSize`) 읽던 자리를 지킨다. 루트 글자 크기가 바뀌면 rem 값의
 * 변화가 브라우저의 스크롤 고정을 꺼서 스크롤 값이 그대로 남고, 위쪽 글이 커진 만큼 읽던 곳이 아래로 밀린다(캘린더 목록의 `holdTopRow`와 같다).
 * 바뀌기 전에 읽는 줄(`itemAtReadingLine`)의 요소와 상단 바 아래 끝 사이의 거리를 재고, 바뀐 뒤 같은 거리가 되게 스크롤한다. 요소가 상단 바 밑에서
 * 시작했으면 가린 길이를 요소 높이에 대한 비율로 지킨다.
 * @param {string} selector  자리를 재는 요소. 문서 차례로 위에서 아래로 놓인다
 */
function holdReadingPlace(selector) {
  _placeHold?.abort();
  const hold = new AbortController();
  _placeHold = hold;
  /** @type {(() => void) | null} */
  let restore = null;
  const before = () => {
    const item = itemAtReadingLine(document.querySelectorAll(selector), (n) => n.getClientRects().length > 0);
    if (!item) {
      restore = null;
      return;
    }
    const box = item.getBoundingClientRect();
    const offset = box.top - barBottom();
    restore = () => {
      if (!item.isConnected) return;
      const now = item.getBoundingClientRect();
      // 상단 바 밑에서 시작한 절은 가린 몫(높이에 대한 비율)을 지킨다. 같은 px를 지키면 작아진 절의 끝을 지나 다음 절이 읽는 줄에 온다
      const want = offset < 0 && box.height > 0 ? offset * (now.height / box.height) : offset;
      const moved = now.top - barBottom() - want;
      if (moved) window.scrollBy({ top: moved, behavior: "instant" });
    };
  };
  const after = () => {
    const back = restore;
    restore = null;
    back?.();
  };
  // The font size, and the reading column's width when a right panel comes to stand beside it (overlay.js `syncDockedRoot`).
  for (const [start, end] of [["font-size:before-change", "font-size:change"], ["layout:before-change", "layout:change"]]) {
    window.addEventListener(start, before, { signal: hold.signal });
    window.addEventListener(end, after, { signal: hold.signal });
  }
}

// ── BEGIN SYNC_MOMENTS ──
// 읽는 동안에는 읽던 화면에서 다른 화면으로 옮길 때와 장의 맨 아래에 이르렀을 때만 동기화한다(ADR-079 §1).
// 장에서 다른 장이나 머리말로 옮기는 것은 떠나는 것이 아니다. 다음 장으로 넘어가기 전에는 대개 맨 아래 동기화가 이미 있었다.

/**
 * Chapter and prologue are the reading views.
 * @param {string | null} view
 * @returns {boolean}
 */
function isReadingView(view) {
  return view === "chapter" || view === "prologue";
}

/**
 * True when a route moves from a reading view to a view that is not one.
 * @param {string | null} fromView  the view the last route() drew, `null` before the first
 * @param {string} toView
 * @returns {boolean}
 */
function leavesReading(fromView, toView) {
  return isReadingView(fromView) && !isReadingView(toView);
}

/** Slack for iOS's fractional scroll offsets, which can stop just short of the true bottom. */
const BOTTOM_SLACK_PX = 8;

/**
 * True when a page taller than the viewport is scrolled to within BOTTOM_SLACK_PX of its bottom. A page that fits the
 * viewport is not: iOS's bounce and toolbar scroll events alone must not sync a short chapter. Any non-finite input is
 * false.
 * @param {number} scrollTop
 * @param {number} viewportHeight
 * @param {number} pageHeight
 * @returns {boolean}
 */
function atPageBottom(scrollTop, viewportHeight, pageHeight) {
  if (!Number.isFinite(scrollTop) || !Number.isFinite(viewportHeight) || !Number.isFinite(pageHeight)) return false;
  if (pageHeight <= viewportHeight) return false;
  return scrollTop + viewportHeight >= pageHeight - BOTTOM_SLACK_PX;
}
// ── END SYNC_MOMENTS ──

/** @param {string} bookId @param {number} chapter */
function startScrollTracking(bookId, chapter) {
  if (_scrollTrackCleanup) _scrollTrackCleanup();
  /** @type {ReturnType<typeof setTimeout> | null} */
  let timer = null;
  // 장의 맨 아래 동기화는 장을 열 때마다 한 번이다. 올렸다가 다시 내려와도 하지 않는다(ADR-079 §1)
  let bottomSynced = false;
  const settle = () => {
    timer = null;
    /** @param {Element} v */
    const verseNumber = (v) => parseInt(v.getAttribute("data-vref") ?? "", 10);
    const verse = itemAtReadingLine(document.querySelectorAll(".verse[data-vref]"), (v) => Number.isFinite(verseNumber(v)));
    if (verse) saveReadingPosition(bookId, chapter, verseNumber(verse));
    if (!bottomSynced && atPageBottom(window.scrollY, window.innerHeight, document.documentElement.scrollHeight)) {
      bottomSynced = true;
      window.driveSync?.scheduleUpload("reading-bottom");
    }
  };
  const handler = () => {
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(settle, 500);
  };
  window.addEventListener("scroll", handler, { passive: true });
  _scrollTrackFlush = () => {
    if (timer === null) return;
    clearTimeout(timer);
    settle();
  };
  _scrollTrackCleanup = (flush = false) => {
    // 떠나는 장에서 멈춘 지 0.5초가 안 된 스크롤도 위치를 저장하고 맨 아래를 확인한다. 떠날 때의 동기화가 그 위치를 올린다(ADR-079 §1).
    // Only route() flushes, before it draws the next view: the DOM still shows this chapter.
    if (flush) _scrollTrackFlush?.();
    else if (timer !== null) clearTimeout(timer);
    window.removeEventListener("scroll", handler);
    _scrollTrackCleanup = null;
    _scrollTrackFlush = null;
  };
}


// ── Routing ──

// ── BEGIN PARSE_PATH ──
// Pure URL → route descriptor. Reads location.pathname/search and the
// DIVISION_LABELS / parseVerseSpec / selectedVersesToSpec / isWellFormedSpec deps;
// no DOM, no history side effects — sliced + unit-tested in tests/unit/routing.test.js.
/** @returns {Route} */
function parsePath() {
  const pathname = location.pathname.replace(/^\//, "");
  // 「/」는 홈이다(ADR-090 §2). 성서 목록은 `/bible`이고, 휴대폰의 구분 탭은 구분 주소(`/old_testament` 등)다
  if (!pathname) return { view: "home" };

  const query = new URLSearchParams(location.search || "");

  // 깨진 퍼센트 이스케이프(`%E0%A4%A`)는 decodeURIComponent 가 throw 한다 — parsePath 는 route() 의 try 밖에서
  // 돌므로 원문을 그대로 넘겨 뷰가 거부하게 한다: 교회력 · 전례독서는 「잘못된 날짜」, 북마크 읽기는 없는 폴더라
  // 「읽을 북마크가 없습니다」(Copilot 리뷰 3회차; /read 갈래는 PR #348 리뷰 — 이 정의보다 위에 있어 맨
  // decodeURIComponent 로 남아 있었다).
  /** @param {string} s */
  const decodeOrRaw = (s) => { try { return decodeURIComponent(s); } catch { return s; } };

  // Search route: /search?q=...&page=...&in=<bookId>&group=psalter|lectionary&book=<bookId> (ADR-033, ADR-044 §1,
  // ADR-046 §3, ADR-049 §2). `in` (book-picker scope, repeatable) lives in the URL so it survives
  // history/back-forward and tab restore (ADR-031), and so paginated/filtered
  // links stay shareable. `group` is the chosen result pill; 성서 본문 when absent. `book` is the chosen book pill
  // within the scope; 「전체」 when absent.
  if (pathname === "search") {
    return {
      view: "search",
      query: query.get("q") || "",
      page: parseInt(query.get("page") ?? "", 10) || 1,
      filterBooks: query.getAll("in").filter(Boolean),
      group: query.get("group") === "psalter" || query.get("group") === "lectionary"
        ? /** @type {"psalter" | "lectionary"} */ (query.get("group")) : null,
      book: query.get("book") || null,
    };
  }

  // Tab-bar destinations (ADR-029 / P2). On mobile these render full-screen
  // views; on desktop route() falls back to the existing overlays.
  // Bookmark reading view (ADR-035): a folder's passages in one continuous
  // screen (/read/<folderId>), or all bookmarks (/read). Lives under the home
  // (reading) tab — not /bookmarks — so launching it from a folder switches the
  // tab bar to 홈, matching its "sit and read" nature (ADR-035 개정 2026-06-09).
  // Resolved here, ahead of the generic single-segment book/division split, so
  // "read" is never mistaken for a book id.
  if (pathname === "read") return { view: "bookmark-read", folderId: null };
  if (pathname.startsWith("read/")) {
    return { view: "bookmark-read", folderId: decodeOrRaw(pathname.slice("read/".length)) };
  }
  if (pathname === "bible") return { view: "division", division: null };
  if (pathname === "bookmarks") return { view: "bookmarks" };
  if (pathname === "settings") return { view: "settings" };
  if (pathname === "settings/reminders") return { view: "reminders" };
  if (pathname === "profile") return { view: "profile" };
  if (pathname === "stats") return { view: "stats" };
  // 가까운 교회 찾기(ADR-111 §8): /churches와 /churches/<식별자>. 홈 탭에 속한다. 식별자 뒤에 경로가 더 있으면 찾기 화면이다
  if (pathname === "churches") return { view: "churches", churchId: null };
  if (pathname.startsWith("churches/")) {
    const rest = pathname.slice("churches/".length);
    return { view: "churches", churchId: rest && !rest.includes("/") ? decodeOrRaw(rest) : null };
  }

  // Calendar tab (ADR-038 §1 · §2 A2): /calendar (this month) · /calendar/YYYY-MM · /calendar/list[/YYYY-MM-DD].
  // Resolved ahead of the generic single-segment split so "calendar" is never
  // read as a book id. The month itself is validated by the view (like the
  // lectionary's date) — anything else under /calendar/ reaches it as `month`
  // and gets the view's invalid-date notice.
  if (pathname === "calendar/list" || pathname.startsWith("calendar/list/")) {
    const rest = pathname === "calendar/list" ? "" : pathname.slice("calendar/list/".length);
    return { view: "calendar", mode: "list", date: rest ? decodeOrRaw(rest) : null };
  }
  if (pathname === "calendar" || pathname.startsWith("calendar/")) {
    const rest = pathname === "calendar" ? "" : pathname.slice("calendar/".length);
    return { view: "calendar", mode: "month", month: rest ? decodeOrRaw(rest) : null };
  }

  // Lectionary reading view (ADR-038 §3): /lectionary (today) · /lectionary/YYYY-MM-DD.
  // View state rides in the query (?obs=<observance id>&track=1|2&set=N&collect=N) so
  // a shared link, the back button and tab restore (ADR-031) all land on the same
  // screen; out-of-range values read as absent so a mangled link never throws.
  // Resolved ahead of the generic single-segment split so "lectionary" is never
  // read as a book id. The date itself is validated by the view (engine
  // parseDate) — anything else under /lectionary/ gets the view's invalid-date notice.
  // /lectionary/d/<slug> is the landing of a search result (ADR-044 §1): the view opens the day of this liturgical year it is
  // read on, past or not, else the next one. ?from=YYYY-MM-DD (the row's link to the next day) opens the first day from that date.
  if (pathname === "lectionary" || pathname.startsWith("lectionary/")) {
    const rest = pathname === "lectionary" ? "" : pathname.slice("lectionary/".length);
    const slug = rest.startsWith("d/") ? decodeOrRaw(rest.slice(2)) : null;
    // 값 전체가 양의 정수일 때만 — parseInt 는 「2junk」 「1.5」 같은 머리만 숫자인 값도 받아 라우트 계약
    // (범위 밖 · 깨진 값은 null)을 어긴다(Copilot 리뷰 3회차).
    /** @param {string} k */
    const positive = (k) => {
      const v = query.get(k) ?? "";
      if (!/^[1-9]\d*$/.test(v)) return null;
      const n = Number(v);
      return Number.isSafeInteger(n) ? n : null;   // 자릿수가 넘쳐 Infinity · 근사값이 되는 것도 계약 밖(Copilot 리뷰 10회차)
    };
    const track = positive("track");
    // 탭(ADR-060 §1). 없거나 다른 값이면 감사성찬례라, 이미 공유된 주소가 그대로 감사성찬례를 연다
    const office = query.get("office");
    const officeTab = slug === null
      && (office === "morning" || office === "midday" || office === "evening" || office === "compline") ? office : null;
    // 낮기도와 밤기도(ADR-071 §1, ADR-068 §1)는 날마다 같은 예식문이라 `rite`가 없고, 예식문의 다른 값(`canticles`, `invitatory`)과 「또는」의 칸도
    // 읽지 않는다
    const fixed = officeTab === "midday" || officeTab === "compline";
    // 시각으로 고르는 탭(ADR-066 §2). 캘린더 목록의 줄, 전례독서의 「오늘」이 붙인다. 화면이 탭을 고른 뒤 그 탭의 주소로 고쳐 쓴다
    const byTime = slug === null && office === "auto";
    // 보조 주소의 시작 날짜(ADR-044 §1). 날짜의 모양만 보고, 없는 날짜(2026-02-31)는 화면이 엔진으로 거른다
    const from = query.get("from") ?? "";
    const officeRite = officeTab !== null && !fixed && query.get("rite") === "1";
    // 감사성찬례 탭의 예식문(ADR-086 §1). 보조 주소와 시각으로 고르는 탭은 읽지 않는다. 시각으로 고른 감사성찬례 탭은 설정의 형식이다
    const eucharistRite = slug === null && officeTab === null && !byTime && query.get("rite") === "1";
    const rite = officeRite || eucharistRite;
    const canticles = officeRite && query.get("canticles") === "1";
    const invitatory = officeRite ? positive("invitatory") : null;
    // 감사성찬례 예식문에서 고른 형식, 양식, 특정문의 번호(ADR-086 §1). 1부터이고 범위는 화면이 본다. 예식문 주소에서만 읽는다
    /** @type {import("../types.js").EucharistPicks} */
    const eucharistPicks = {};
    if (eucharistRite) {
      for (const k of /** @type {const} */ (["form", "creed", "intercession", "ep", "acclamation", "decalogue", "veneration",
        "litany", "vigil", "alleluia", "preface"])) {
        const v = positive(k);
        if (v !== null) eucharistPicks[k] = v;
      }
    }
    // 「또는」이 있는 칸에서 고른 것(ADR-060 §1). 칸의 이름이 키이고 값은 고른 차례(1부터)다. 아침기도나 저녁기도 탭에서만 읽고, 범위는 화면이 본다
    /** @type {Partial<Record<"psalm" | "first" | "second" | "gospel", number>>} */
    const picks = {};
    if (officeTab !== null && !fixed) {
      for (const k of /** @type {const} */ (["psalm", "first", "second", "gospel"])) {
        const v = positive(k);
        if (v !== null) picks[k] = v;
      }
    }
    // 낮기도와 밤기도에서 고른 것(ADR-071 §3, ADR-068 §3). 고른 차례(1부터)이고, 범위는 화면이 본다. 밤기도는 시편, 성서소구, 본기도의 두 묶음이고,
    // 낮기도는 시편, 성서소구, 기도다. 낮기도의 `collect`는 「오늘」의 본기도 대체안이라(아침기도와 같다) 아래의 `collect`로 읽는다
    /** @type {import("../types.js").RitePicks} */
    const ritePicks = {};
    if (fixed) {
      const keys = officeTab === "compline" ? /** @type {const} */ (["psalm", "lesson", "collect", "prayer"]) : /** @type {const} */ (["psalm", "lesson", "prayer"]);
      for (const k of keys) {
        const v = positive(k);
        if (v !== null) ritePicks[k] = v;
      }
    }
    return {
      view: "lectionary",
      date: rest && slug === null ? decodeOrRaw(rest) : null,
      slug,
      from: slug !== null && /^\d{4}-\d{2}-\d{2}$/.test(from) ? from : null,
      obs: query.get("obs") || null,
      track: track === 1 || track === 2 ? track : null,
      set: positive("set"),
      collect: positive("collect"),
      office: officeTab,
      ...(byTime ? { byTime: /** @type {const} */ (true) } : {}),
      // 예식문(ADR-059 §1, ADR-086 §1). 아침기도나 저녁기도 탭, 또는 감사성찬례 탭의 주소에 `rite=1`이 있을 때만이고, 없으면 독서만이다
      ...(rite ? { rite: /** @type {const} */ (true) } : {}),
      ...(Object.keys(eucharistPicks).length ? { eucharistPicks } : {}),
      // 요일별 송가(ADR-059 §1, §3). 예식문 주소에 `canticles=1`이 있을 때만이다
      ...(canticles ? { canticles: /** @type {const} */ (true) } : {}),
      // 예식문의 초대 시편(ADR-059 §3). 고른 시편의 차례이고, 예식문이 아니면 읽지 않는다
      ...(invitatory !== null ? { invitatory } : {}),
      ...(Object.keys(picks).length ? { picks } : {}),
      ...(Object.keys(ritePicks).length ? { ritePicks } : {}),
    };
  }

  const parts = pathname.split("/");
  if (parts.length === 1) {
    // Own keys only: a plain object also answers its inherited names (`/constructor` · `/toString` · `/__proto__`),
    // which rendered the first tab under a page title like 「function Object() { [native code] }」(PR #353 리뷰).
    // 「성시」(`/liturgical`)도 성서 목록의 탭이다(ADR-099 §5)
    if (Object.hasOwn(DIVISION_LABELS, parts[0]) || parts[0] === "liturgical") return { view: "division", division: parts[0] };
    return { view: "chapters", bookId: parts[0] };
  }
  if (parts[1] === "prologue") return { view: "prologue", bookId: parts[0] };

  // Chapter view with optional verse deep-link: /john/3/16 or /john/3/16-20.
  // Multi-segment: /john/3/1-5,10-15  ?hl=... carries search-term highlight.
  const highlightQuery = query.get("hl") || null;
  let highlightVerse = null;
  let highlightVerseEnd = null;
  let highlightVerseSpec = null;

  if (parts[2]) {
    // 앞뒤 쉼표는 걷고 본다 — 링크 바로 뒤에 친 쉼표를 메신저가 링크에 넣을 수 있다(main은 parseVerseSpec이 빈 구간을
    // 건너뛰어 그런 링크도 강조했다). 주소에서만 걷고, 가져오기 검사는 그대로 엄격하다(사용자 결정 2026-10-21, PR #362 리뷰).
    // Trimmed with a loop, not /^,+|,+$/ — that regex backtracks quadratically on a long run of commas followed by
    // another character (40,000 commas took about a second), and this runs on every scroll frame.
    const raw = parts[2];
    let from = 0;
    let to = raw.length;
    while (from < to && raw[from] === ",") from++;
    while (to > from && raw[to - 1] === ",") to--;
    const spec = raw.slice(from, to);
    // A single verse or range never expands — renderChapter clips its end to the chapter. The multi-segment form
    // expands verse by verse below, so it takes only the forms the app writes (isWellFormedSpec — the bookmark import's
    // check, ADR-040): a huge range (`1-4294967296,5`) threw before the first screen, and a flood of segments stalled
    // every scroll frame, which re-reads the address (tabbar.js `collapseEnabled`) — known-issues §15. Any other spec
    // opens the chapter without a highlight.
    const simpleMatch = spec.match(/^(\d+)(?:-(\d+))?$/);
    if (simpleMatch) {
      const v1 = parseInt(simpleMatch[1], 10);
      const v2 = simpleMatch[2] ? parseInt(simpleMatch[2], 10) : null;
      if (v1 > 0) {
        if (v2 && v2 > 0 && v2 !== v1) {
          highlightVerse = Math.min(v1, v2);
          highlightVerseEnd = Math.max(v1, v2);
        } else {
          highlightVerse = v1;
        }
      }
    } else if (isWellFormedSpec(spec)) {
      const segs = parseVerseSpec(spec);
      if (segs.length > 0) {
        // Sort ascending (by start, then part letter) and re-serialize for canonical URLs.
        segs.sort((a, b) => a.start !== b.start ? a.start - b.start : (a.part || "").localeCompare(b.part || ""));
        highlightVerseSpec = selectedVersesToSpec(
          segs.flatMap(s => s.part ? [`${s.start}${s.part}`] : Array.from({ length: s.end - s.start + 1 }, (_, i) => `${s.start + i}`))
        );
        highlightVerse = segs[0].start;
        highlightVerseEnd = segs[segs.length - 1].end;
      }
    }
  }

  return {
    view: "chapter",
    bookId: parts[0],
    chapter: parseInt(parts[1], 10),
    highlightQuery,
    highlightVerse,
    highlightVerseEnd,
    highlightVerseSpec,
    resume: query.has("resume"),
    // 성서 목록이 가리키는 절(ADR-069 §4). 1 이상의 정수만 받고 나머지는 없는 것으로 읽는다
    at: /^\d+$/.test(query.get("at") ?? "") && Number.isSafeInteger(Number(query.get("at"))) && Number(query.get("at")) >= 1
      ? Number(query.get("at")) : null,
  };
}
// ── END PARSE_PATH ──

/** @param {string} path */
function navigate(path) {
  history.pushState(null, "", path);
  route();
}

/**
 * Draw `path` in place of the current address, adding no history entry. The audio engine moves the screen to the chapter
 * playing next with it, so that back does not walk through every chapter heard (ADR-073 §3). 듣는 분이 연 화면이 아니라
 * 방문(page_view)으로 세지 않는다. 잠든 동안 장마다 방문이 쌓이지 않는다(`route`의 `pageView`, ADR-038 §2의 원칙). 이어읽기 위치는
 * 들은 곳까지 옮긴다.
 * @param {string} path
 */
function replaceRoute(path) {
  history.replaceState(null, "", path);
  route({ pageView: false, followsAudio: true });
}

/** @param {{ title?: string, description?: string }} [opts] */
function updatePageMeta(opts = {}) {
  const { title, description } = opts;
  const fullTitle = fullTitleOf(title);
  document.title = fullTitle;
  document.querySelector('meta[name="description"]')?.setAttribute("content", description ?? "비아 메디아. 대한성공회 교우들을 위한 앱. 공동번역성서와 성무일과를 제공합니다.");
  document.querySelector('meta[property="og:title"]')?.setAttribute("content", fullTitle);
  document.querySelector('meta[property="og:description"]')?.setAttribute("content", description ?? "비아 메디아. 대한성공회 교우들을 위한 앱. 공동번역성서와 성무일과를 제공합니다.");
  document.querySelector('meta[property="og:url"]')?.setAttribute("content", `https://viamedia.anglican.kr${location.pathname}`);
  document.querySelector('link[rel="canonical"]')?.setAttribute("href", `https://viamedia.anglican.kr${location.pathname}`);
}

// ── BEGIN PAGE_VIEW ──
/** 문서 제목: 화면의 제목 뒤에 앱 이름을 붙인다. 제목이 없으면 앱 이름이다. @param {string} [title] @returns {string} */
function fullTitleOf(title) {
  return title ? `${title} — ${APP_NAME}` : APP_NAME;
}

// Visits drawn but not yet handed to the tag: `trackPageView` waits for an idle callback, `flushPageViews` sends them at
// once.
/** @type {Set<{ page_title: string, page_location: string, page_path: string }>} */
const _pendingPageViews = new Set();

// The title and address are read now, when the screen has just been drawn, not when the idle callback runs: by then
// the user may have moved on, and the earlier screen's visit would go out under the next screen's title and address
// (known-issues §76 — iOS Safari has no requestIdleCallback, so the send waits 200 ms there).
/**
 * 화면을 다 그린 뒤 태그에 이 화면의 주소와 제목을 정해 두고, `send`면 방문 기록을 하나 보낸다. 주소는 방문 기록에 싣는 주소다(`pageViewAddress`,
 * ADR-041 §8). 방문으로 세지 않는 화면(오디오가 넘긴 장, 업데이트로 다시 연 화면, 창 크기가 바뀌어 다시 그린 캘린더)도 주소와 제목은 정한다. 정하지 않으면
 * 태그가 스스로 보내는 기록(스크롤, 머문 시간)이 앞 화면의 주소와 제목을 싣고, 업데이트로 다시 연 세례명 줄과 축성일 화면에서는 문서 제목 「전례독서」를 싣는다.
 * @param {boolean} [send]  방문 기록을 보내는가(`route`의 `pageView`)
 * @param {string} [title]  방문 기록의 제목. 주지 않으면 문서 제목이다. 세례명 줄과 축성일 화면은 그날을 소속교회와 세례명 없이 열 때의 제목을 준다(ADR-041 §8)
 */
function trackPageView(send = true, title) {
  // A screen reopened by an app update was drawn, and counted, before the reload: the user did not open it again
  // (ADR-067 §4). Asked before anything else on a screen that would send, so the answer is used up by the first such
  // screen either way.
  const reopened = send && window.tabHistory?.takeUpdateReopen();
  if (typeof gtag !== "function") return;
  const href = pageViewAddress(location.href);
  const url = new URL(href);
  const params = {
    page_title: title === undefined ? document.title : fullTitleOf(title),
    page_location: href,
    page_path: url.pathname + url.search,
  };
  // Set now, not with the idle send below: a later screen drawn before that callback runs must not be overwritten by
  // this one. The page_view carries its own title and address, so it does not need these.
  gtag("set", { page_title: params.page_title, page_location: params.page_location });
  if (!send || reopened) return;
  const idle = window.requestIdleCallback ?? ((cb) => setTimeout(cb, 200));
  _pendingPageViews.add(params);
  idle(() => {
    if (_pendingPageViews.delete(params)) sendPageView(params);
  });
}

// An update reloads the page right away (app.js `reloadOnControllerChange`), and the idle callback above may never run.
// The reloaded page sends no visit for a screen drawn before it (ADR-067 §4), so a waiting visit goes out now.
function flushPageViews() {
  if (typeof gtag !== "function") return;
  for (const params of _pendingPageViews) sendPageView(params);
  _pendingPageViews.clear();
}

/** 방문 기록을 태그에 넘긴다. @param {{ page_title: string, page_location: string, page_path: string }} params */
function sendPageView(params) {
  gtag("event", "page_view", params);
}
// ── END PAGE_VIEW ──

/**
 * 성서 화면의 전체 화면 실패를 그린다(ADR-024 §6). 페이지 메타와 방문 기록은 캘린더의 실패 화면과 같다. 페이지 제목은 머리의
 * 제목이고 방문 기록도 다른 화면처럼 `route`의 `pageView`를 따른다. 오디오가 넘긴 장(`replaceRoute`)을 그리지 못해 이 화면이 되어도
 * 사용자가 연 화면이 아니라 방문으로 세지 않는다(ADR-038 §2의 원칙). 읽던 위치는 저장하지 않고 스크롤도 추적하지 않는다. `route()`가
 * 시작할 때 추적을 멈췄고, 저장은 장을 그린 뒤에만 하기 때문이다. 그래서 「이어읽기」가 없는 장을 가리키지 않는다.
 * @param {BibleFailureKind} kind
 * @param {BookEntry | null} book  머리의 책. `null`이면 성서 목록의 머리다
 * @param {boolean} pageView  방문 기록을 보내는가(`route`의 `pageView`)
 * @param {number} [chapter]  `"no-chapter"`의 장 번호
 */
function showBibleFailure(kind, book, pageView, chapter) {
  // 홈을 그리지 못했을 때(성서 목록을 받지 못함)의 실패 화면에는 제목 표시줄이 있어야 한다
  setHomeView(false);
  updatePageMeta({ title: renderBibleFailure(kind, book, chapter) });
  dismissLaunchScreen();
  trackPageView(pageView);
}

// ── Views loaded on first visit (ADR-038 §2 「구현」) ──

/**
 * Loads a view module the first time its route opens. Resolves null when the module can't be fetched or linked
 * (offline with nothing cached, or a deploy that landed between the page load and this import and broke a link) —
 * the view's own failure screen lives inside the module that just failed, so the caller draws views.js
 * `renderLiturgicalLoadFailure` instead.
 * @template T
 * @param {() => Promise<T>} load
 * @returns {Promise<T | null>}
 */
async function loadViewModule(load) {
  try {
    return await load();
  } catch (err) {
    console.error(err);
    return null;
  }
}

// What the calendar tab and the lectionary view load on their first visit: the view module and everything it
// imports, requested at once. Awaiting calendar.js before the browser discovers its own imports costs one more round
// trip on a cold first visit (measured 2026-10-17 in Chromium, Slow 4G: tab → grid +676 ms sequential, +527 ms at
// once). Chromium's module map then fetches each URL once; WebKit fetches the dependencies a second time when
// calendar.js's own imports resolve (5 requests instead of 3 — PR #355 2nd review, known-issues §13), so there the
// group saves nothing. tests/unit/sw.test.js reads these lists — each must be exactly the first module's static
// imports minus the boot graph, and every specifier a string literal (it follows them to check the offline precache).
const loadCalendarModule = () => Promise.all([
  import("./calendar.js"), import("./lectionary.js"), import("./lectionary-share.js"), import("./liturgical-engine.js"), import("./office-engine.js"), import("./eucharist-rite.js"),
]).then(([mod]) => mod);
const loadCalendarView = () => loadCalendarModule().then((mod) => mod.renderCalendarView);
const loadLectionaryView = () => Promise.all([
  import("./lectionary.js"), import("./lectionary-share.js"), import("./liturgical-engine.js"), import("./office-engine.js"), import("./eucharist-rite.js"),
]).then(([mod]) => mod.renderLectionaryView);

/** @type {Record<"calendar" | "lectionary", string>} */
const LAZY_VIEW_DESCRIPTIONS = {
  calendar: "대한성공회 캘린더 — 교회력 · 전례독서",
  lectionary: "대한성공회 전례독서 — 감사성찬례의 본기도와 독서, 아침기도와 저녁기도의 시편과 독서",
};

// The render function of each view module already loaded, kept so a redraw (the calendar's month steps, the
// lectionary's chips · segments · date steps) renders without awaiting import() again. Even for a module already in
// the module map, import() settles a task later, so the renderLoading() skeleton painted for a frame on every redraw
// (PR #355 review: 40 of 40 month steps in Chromium, main 0). Only a success is kept — a failure is tried again on the
// next visit.
/** @type {Map<string, unknown>} */
const loadedViews = new Map();

/**
 * Opens the calendar tab or the lectionary view: loads its module on the first visit, then renders. A view that
 * throws while rendering — a bug, or a deploy that landed between the page load and the import and linked a new module
 * to an old helper it calls — gets the same failure screen as a module that couldn't load: its own title · header and
 * 「다시 불러오기」, not the shared one-line error that kept the previous screen's header (review 2026-10-18).
 * @template P
 * @param {"calendar" | "lectionary"} view
 * @param {() => Promise<(parsed: P) => Promise<string | ViewTitle>>} load
 * @param {P} parsed
 * @param {() => boolean} isStale  route()'s guard — true once a newer route took over
 * @returns {Promise<string | ViewTitle | null>} the page title (with the visit's own title when they differ), or null when a newer route took over
 */
async function openLazyView(view, load, parsed, isStale) {
  let render = /** @type {((parsed: P) => Promise<string | ViewTitle>) | undefined} */ (loadedViews.get(view));
  if (!render) {
    const loaded = await loadViewModule(load);
    if (loaded) loadedViews.set(view, loaded);
    if (isStale()) return null;
    if (!loaded) return renderLiturgicalLoadFailure(view);
    render = loaded;
  }
  try {
    const title = await render(parsed);
    return isStale() ? null : title;
  } catch (err) {
    console.error(err);
    return isStale() ? null : renderLiturgicalLoadFailure(view);
  }
}

// 지금 화면을 그릴 때 읽은 설정. 동기화로 받은 값이 화면을 바꾸는지 redrawIfSyncedSettingsChanged가 이 값과 견준다.
const shownSettings = () => ({
  altShow: loadLectionaryAltShow(), parish: loadParish(), saint: loadBaptismalSaint(), bookOrder: loadBookOrder(), officeBody: loadOfficeBody(),
  officeCanticles: loadOfficeCanticles(),
});
// The reading record is kept as the object (loadReading parses a fresh copy) and compared with sameReading, which
// ignores key order: a merge rebuilds the record's keys in its own order. Only the part the book list's links depend
// on is kept (placeRecord): 읽은 시각과 걸린 시간만 바뀐 기록으로는 성서 목록을 다시 그리지 않는다(ADR-069 §2).
const drawnSettings = () => ({ ...shownSettings(), reading: placeRecord(window.syncStoreV2?.loadReading() ?? {}) });
/**
 * 지금 기록으로 그릴 이번 주 줄의 키(ADR-103 §5). 홈에 그려진 줄의 키(`data-week`)와 다르면 동기화로 받은 기록이 이번 주의 점을 바꾼 것이다.
 * 그린 때의 값이 아니라 그려진 줄과 비교한다. 홈의 1분 틱이 줄만 다시 그린 뒤에도 맞는다.
 */
function drawnWeek() {
  const now = new Date();
  return weekMarksKey(window.syncStoreV2?.loadReading() ?? {}, toKey(now.getFullYear(), now.getMonth() + 1, now.getDate()));
}
let _drawnWith = drawnSettings();

/** 홈에 그려진 이번 주 줄이 지금 기록과 다른가. 줄이 없으면(그리는 중) 거짓. @returns {boolean} */
function weekLineStale() {
  const drawn = /** @type {HTMLElement | null} */ ($app.querySelector(".home-week"))?.dataset.week;
  return drawn !== undefined && drawn !== drawnWeek();
}

// ── BEGIN REDRAW_CHECK ──
/** @typedef {ReturnType<typeof shownSettings>} ShownSettings */
/**
 * 그린 뒤에 바뀐 값이 그 화면의 내용을 바꾸는가(ADR-041 §8). 순수 함수. `screen`의 두 함수는 읽기 기록을 읽으므로 그 값을 쓰는 화면에서만
 * 호출한다.
 * @param {Route} here
 * @param {ShownSettings} drawn  화면을 그릴 때 읽은 설정
 * @param {ShownSettings} now  지금 설정
 * @param {{ bookList: boolean, weekStale: () => boolean, placesMoved: () => boolean }} screen  성서 목록이 화면에 있는가, 홈의 이번 주 줄이
 *   기록과 다른가, 성서 목록의 링크가 따르는 읽던 위치가 바뀌었는가
 * @returns {boolean}
 */
function screenIsStale(here, drawn, now, screen) {
  /** @param {(keyof ShownSettings)[]} keys */
  const changed = (...keys) => keys.some((k) => now[k] !== drawn[k]);
  if (here.view === "lectionary") {
    // 설정 「전례/예식문 보기」와 요일별 송가는 전례독서 화면의 탭 링크와 날짜 이동, 설정을 따라 연 탭(감사성찬례와 성무일과)이 쓴다
    // (ADR-059 §1, ADR-086 §1). 요일별 송가는 예식문 전체일 때만 쓴다
    return changed("altShow", "parish", "saint", "officeBody") || (now.officeBody === "rite" && changed("officeCanticles"));
  }
  // 목록 줄도 전례독서 목록의 글을 싣는다
  if (here.view === "calendar" && here.mode === "list") return changed("altShow", "parish", "saint");
  // 홈은 세례명(인사말), 설정 「전례/예식문 보기」(기도 단추), 읽기 기록의 이번 주 줄을 쓴다(ADR-090 §5, §6, ADR-103 §5). 읽던 위치와
  // 최근 북마크는 동기화가 이보다 먼저 부르는 목록의 다시 그리기가 그 묶음만 바꾼다(home.js `refreshHomeLists`, #1223)
  if (here.view === "home") return changed("saint", "officeBody", "officeCanticles") || screen.weekStale();
  // 검색 결과는 소속교회의 축성일과 교구 설립일을 찾는다(ADR-044 §3)
  // 전례일 줄의 날짜 링크는 설정 「전례/예식문 보기」의 형식을 싣는다(ADR-086 §1)
  if (here.view === "search" && here.query !== "" && changed("parish", "officeBody")) return true;
  // 책마다 읽던 장과 절의 링크가 읽기 기록을 따른다(ADR-069 §4)
  return screen.bookList && (changed("bookOrder") || screen.placesMoved());
}
// ── END REDRAW_CHECK ──

/** 뒤를 막는 창이 닫히기를 기다리는 함수(`redrawHere`). 기다리는 동안 다시 호출해도 한 번만 기다린다. @type {Set<() => void>} */
const _waitingRedraws = new Set();

/**
 * 지금 주소의 화면을 다시 그린다. 뒤를 막지 않는 패널과 같은 주소를 다시 그려도 닫히지 않는 창(`staysOnNavigate`)은 열린 채로 남는다. 세 가지를
 * 호출하는 쪽이 모두 정한다.
 * @param {object} how
 * @param {"close" | (() => void)} how.whenBlocked  뒤를 막는 창이 열려 있을 때. `"close"`면 바로 그려 그 창을 닫는다. 함수면 그리지 않고, 창이
 *   모두 닫힌 뒤 그 함수를 호출해 처음부터 다시 판단하게 한다. 사용자가 누르지 않았는데 그리는 쪽은 창에 쓰던 글이 사라지지 않게 함수를
 *   준다(ADR-041 §8)
 * @param {boolean} how.beforeEvent  그리기 전에 `route:before-redraw`를 보내는가. 캘린더 목록이 맨 위 줄을 주소에 적는다. `route()`가 순번을
 *   올리면 낡은 화면이라 적지 못한다(ADR-038 §2)
 * @param {boolean} how.pageView  방문 기록을 보내는가(known-issues §77)
 * @returns {Promise<void> | undefined} 다 그린 때를 알리는 약속. 창이 닫히기를 기다리면 undefined
 */
function redrawHere({ whenBlocked, beforeEvent, pageView }) {
  const { anyOverlayOpen, whenNoOverlayOpen } = window.appOverlay;
  // A blocking window the redraw keeps open (the large layout's settings popover) is no reason to wait.
  const opts = { exceptStaying: true };
  if (whenBlocked !== "close" && anyOverlayOpen(opts)) {
    if (_waitingRedraws.has(whenBlocked)) return undefined;
    _waitingRedraws.add(whenBlocked);
    // Asked again after the timeout: another window waiting for this one to close (the 완독 congratulation, the update
    // dialog) opens at that same moment, and the redraw would close it.
    whenNoOverlayOpen(() => {
      setTimeout(() => whenNoOverlayOpen(() => { _waitingRedraws.delete(whenBlocked); whenBlocked(); }, opts), 0);
    }, opts);
    return undefined;
  }
  if (beforeEvent) window.dispatchEvent(new Event("route:before-redraw"));
  return route({ redraw: true, pageView });
}

/**
 * 동기화로 받은 값이나 설정 팝오버에서 바꾼 값이 열려 있는 화면의 내용을 바꾸면 다시 그린다(ADR-041 §8). 병합 결과를 저장할 때마다,
 * 그리고 설정 팝오버가 닫힐 때 호출되지만, 값이 그대로이거나 그 값을 쓰지 않는 화면이면 다시 그리지 않아 읽던 위치와 열린 창이 그대로 남는다.
 * 대체 독서 표시, 소속교회, 세례명은 전례독서 화면과 캘린더 목록이 쓰고, 검색 결과는 소속교회를 쓴다. 소속교회와 세례명은 바뀌는 일이 드물어 그린 날의 축성일이나 축일과
 * 견주지 않고, 바뀌면 다시 그린다(PR #542 리뷰 3회차. 견주던 판정이 그린 뒤에 더한 목록 줄과 어긋났다). 외경은 화면에 성서 목록이 있는지로 본다. 데스크톱의 설정, 북마크, 빈 검색 주소도 성서 목록을 그리기 때문이다.
 * @returns {Promise<void> | undefined} 다시 그릴 때 그 끝을 알리는 약속
 */
function redrawIfSyncedSettingsChanged() {
  const here = parsePath();
  // 장 화면의 ‹ ›는 외경의 차례를 따른다(ADR-099 §2). 본문은 그대로이니 다시 그리지 않고 제목의 두 단추만 고친다
  if ((here.view === "chapter" || here.view === "prologue") && loadBookOrder() !== _drawnWith.bookOrder) {
    _drawnWith = { ..._drawnWith, bookOrder: loadBookOrder() };
    window.refreshChapterSteps?.();
  }
  const stale = screenIsStale(here, _drawnWith, shownSettings(), {
    bookList: $app.querySelector(".book-list") !== null,
    weekStale: weekLineStale,
    placesMoved: () => !(window.syncStoreV2?.sameReading({ reading: placeRecord(window.syncStoreV2.loadReading()) }, _drawnWith) ?? true),
  });
  if (!stale) return undefined;
  // Emptying the list shortens the page, which drops the scroll to the top. 읽던 위치를 받을 때마다 다시 그리므로 보던 자리로 돌려놓는다.
  const listTop = $app.querySelector(".book-list") !== null ? window.scrollY : null;
  const { pathname } = location;
  const inPageField = () => /** @type {HTMLInputElement | null} */ (document.getElementById("search-inpage-input"));
  const oldField = inPageField();
  const typing = oldField !== null && document.activeElement === oldField;
  // 북마크 이름을 쓰는 창이 열려 있으면 닫힌 뒤에 값을 다시 비교하므로, 받은 횟수와 상관없이 한 번 그린다(ADR-041 §8)
  const drawing = redrawHere({ whenBlocked: redrawIfSyncedSettingsChanged, beforeEvent: true, pageView: true });
  if (!drawing) return undefined;
  const seq = _routeSeq;
  // 작은 화면의 검색 결과는 입력창까지 새로 그린다. 쓰던 검색어와 포커스를 새 입력창으로 옮긴다.
  // As soon as the new bar is in the page, not after `drawing`: the results may take seconds, and what the user types
  // meanwhile must not be overwritten. The bar itself waits for the network when the book list had failed to load.
  if (oldField !== null) {
    const rebuilt = new MutationObserver(() => {
      const field = inPageField();
      if (field === oldField || field === null) return;   // null: the old one is gone, the new one is on its way
      rebuilt.disconnect();
      if (_routeSeq !== seq) return;
      // The same as a layout change does (search.js `onLayoutTierChange`): its ⊗ and key hint follow the text. No input
      // event, which would open the panel's suggestions.
      field.value = oldField.value;
      const clear = document.getElementById("search-inpage-clear");
      const hint = document.querySelector("#search-inpage-bar .search-key-hint");
      if (clear) clear.hidden = !field.value.trim();
      if (hint instanceof HTMLElement) hint.hidden = !!field.value.trim();
      if (typing) field.focus({ preventScroll: true });
    });
    rebuilt.observe($app, { childList: true, subtree: true });
    void drawing.then(() => rebuilt.disconnect());
  }
  // Not when another route took over, nor when this one moved on (/deuterocanon → /old_testament). The list may have been
  // the previous screen's, still up while a chapter loads.
  return drawing.then(() => {
    if (_routeSeq !== seq || location.pathname !== pathname) return;
    if (listTop !== null && window.scrollY !== listTop && $app.querySelector(".book-list")) window.scrollTo({ top: listTop, behavior: "instant" });
  });
}

/** 본문의 출처. 전례시편과 송가는 기도서의 번역이다(ADR-115 §3의 설명과 같다). @param {string} division @returns {string} */
function textSource(division) {
  return division === "liturgical" ? "대한성공회 기도서" : "공동번역성서";
}

/**
 * 성서 목록의 문서 제목과 설명. 대표 주소(`/bible`)는 화면의 제목 「성서 & 성시」이고, 구분 주소는 그 구분의 이름이다(ADR-090 §2).
 * @param {string | null} division
 */
function bookListMeta(division) {
  const title = division === null ? BOOK_LIST_TITLE : listTabLabel(division) ?? division;
  return { title, description: division === null ? "공동번역성서와 전례시편, 송가 목록" : `${textSource(division)} ${title} 목록` };
}

/**
 * 주소의 화면을 그린다.
 * @param {{ pageView?: boolean, redraw?: boolean, followsAudio?: boolean }} [opts]  `pageView: false`면 방문(page_view)을 보내지 않는다. 읽는 분이 화면을 연 것이
 *   아니라 창 크기가 바뀌어 다시 그릴 때 쓴다(calendar.js `redrawForLayout`). 주소를 바꿔도 방문이 늘지 않는 것과 같은 원칙이다(ADR-038 §2, 사용자 결정
 *   2026-11-23). `redraw: true`면 같은 주소를 다시 그리는 것이다(`redrawHere`가 준다). 뒤를 막지 않고 열린 패널(작은 화면의 달력)을 닫지 않고(overlay.js `closeAllOverlays`), 홈과 교회 찾기는 보던 자리에 둔다.
 *   상단 바의 검색 입력창에 쓰던 글도 지우지 않는다.
 *   `followsAudio: true`면 `followsAudio` 시트(플레이어 시트)를 닫지 않는다. 재생 모듈이 소리를 따라 화면을 옮길 때(`replaceRoute`)만 쓴다(ADR-073 §3).
 */
async function route(opts) {
  const pageView = opts?.pageView !== false;
  // In vulgate mode, deuterocanon has no separate tab — redirect to old_testament. Ahead of the sequence number below,
  // so a caller of route() holds the number of the route that draws the view (settings-ui.js redrawThenAnnounce).
  const target = parsePath();
  if (target.view === "division" && target.division === "deuterocanon" && loadBookOrder() === "vulgate") {
    // Replaced, not pushed: Back would return to /deuterocanon and be sent here again.
    history.replaceState(history.state, "", "/old_testament");
    return route(opts);
  }
  const leaving = leavesReading(_shownView, target.view);
  _shownView = target.view;
  // 이 route 를 시작한 누름의 자리(위 `_pendingFocusSpot`) — await 앞에서 꺼내 비운다.
  const focusSpot = _pendingFocusSpot;
  _pendingFocusSpot = null;
  // ADR-031: 떠나는 경로의 스크롤을 기억(DOM 변경 전) + 재진입 검사용 시퀀스 발급.
  const routeSeq = ++_routeSeq;
  // route() 는 재진입형 async 함수다. 아래의 모든 await 뒤 continuation 은 공유 상태
  // (#app 렌더 · updatePageMeta · trackPageView · 오버레이 · 이어읽기 위치)를 만지기
  // 전에 이 검사로 자신이 여전히 최신 route() 호출인지 확인한다. 리다이렉트(navigate)나
  // 사용자의 다른 네비게이션이 그 사이 _routeSeq 를 올렸으면, 늦게 끝난 fetch 가 이미
  // 떠 있는 새 뷰를 덮어쓰지 않도록 곧장 빠져나간다. (검색 분기는 예전엔 parsePath().view
  // 로 확인했으나 같은 축이라 이 검사로 통일했다 — auto-nav의 inner route()가 _routeSeq를
  // 동기적으로 올리므로 동치이고, 진행 중 다른 검색어로 이동한 경우까지 더 넓게 잡는다.)
  const isStale = () => routeSeq !== _routeSeq;
  window.tabHistory?.onRouteStart();
  // Tab-bar active state + sliding indicator moved to tabbar.js (ADR-034 PR3).
  // Facade call: tabbar ↔ views is a cycle, so this stays on window.
  window.syncTabBarActive?.();
  if (_scrollTrackCleanup) _scrollTrackCleanup(true);
  // 떠나는 장의 읽기 재기를 멈춘다. 그 장의 시간은 더 쌓이지 않는다(설계 reading-progress §5)
  stopReadingTracker();
  // 읽던 화면을 떠나면 동기화한다. 떠나는 장의 멈춘 곳을 저장한 뒤이므로 그 기록도 함께 올라간다(ADR-079 §1)
  if (leaving) window.driveSync?.scheduleUpload("leave-reading");
  // After the tracker's flush: a waiting partial it saves is part of the screen this route draws, not a change to
  // redraw for at the next merge.
  _drawnWith = drawnSettings();
  _placeHold?.abort();
  _placeHold = null;
  // 성서 목록 안에서 옮기면(구분 탭, 뒤로 가기) 새 탭 줄의 밑줄이 앞 탭의 자리에서 미끄러진다(ADR-024 §1). 비우기 전에 그 자리를 적는다
  holdDivisionUnderline(target.view === "division");
  // 홈은 제목 표시줄과 바탕, `theme-color`가 다르다(ADR-090 §5, ADR-088 §2, §8). 그리기를 기다리지 않고 바로 바꾼다
  setHomeView(target.view === "home");
  // 교회 찾기에서 받은 위치는 그 화면들(찾기 화면과 교회 화면)을 떠나면 버린다(ADR-111 §1)
  if (target.view !== "churches") forgetChurchPosition();
  // 성서 목록의 모습(제목 줄 없음, 상단 바의 북마크 목록 단추, ADR-097 §2)은 그 화면이 그릴 때 다시 붙인다(views.js `commitBookListTitle`)
  document.documentElement.classList.remove("book-list-view");
  document.getElementById("header-list-slot")?.replaceChildren();
  document.getElementById("header-list-slot-start")?.replaceChildren();
  clearNode($divisionTabsSlot);
  // 전례독서의 탭 줄은 그 화면 안에서 옮기는 동안(날짜, 탭) 그대로 둔다. 여기서 비우면 새 화면을 그릴 때까지 상단 바가 탭 줄만큼 낮아졌다가
  // 다시 높아진다. 새 화면이 탭을 다시 그리고, 실패 화면은 비운다(views.js `commitLiturgicalTitle`)
  if (target.view !== "lectionary") clearNode($lectTabsSlot);
  if (readingContext.verseSelectMode) exitVerseSelectMode();
  // The list's select mode ends with the list, which the overlay sweep below closes (self-guards when not in it). A redraw
  // of the same address leaves the large layout's list open, so its picks stay; a list it does close ends the mode itself
  // (bookmark.js `onClose`).
  if (opts?.redraw !== true) window.exitBookmarkSelectMode?.();
  // 리본은 장 화면에만 있다(ADR-096 §1). 다른 장으로 가는 동안은 그 장을 그릴 때 바꾸므로 깜박이지 않게 그대로 둔다
  if (target.view !== "chapter") window.setRibbonChapter?.(null);
  // Route changes dismiss every open overlay through its controller (ADR-034
  // PR5b / ADR-032): scrims, focus traps, body scroll locks and focus
  // restoration all unwind consistently, and animated-dismiss panels (cite
  // sheet / drawer) are force-hidden so they don't linger over the incoming
  // view — except one made to fold away over it (the small layout's drop-down
  // calendar, overlay.js `onNavigateAway`). The overlay controller owns the registry, so the router no longer
  // hardcodes each overlay's id + close fn (was 12 closeIfOpen calls + the
  // settings / chapter popovers). Closing the chapter picker / settings popover
  // on nav also makes the /settings desktop fallback's gear.click() always OPEN.
  window.appOverlay.closeAllOverlays(opts?.followsAudio === true ? { keepFollowsAudio: true } : { keepNonBlocking: opts?.redraw === true });
  // The note tooltip is not an overlay (no scrim, focus trap or focus restore), so it closes here on its own. Without
  // this a route its outside-click close did not see — back · forward, a redraw of the same address, a tab bar icon
  // (an SVG target, which that close skips) — left it open over the new screen, its anchor gone, under the header, and
  // its scroll/resize followers and size observer running (known-issues §50). It leaves focus where it is: the anchor
  // closeNoteTooltip would focus is on the screen being left.
  window.appCitations?.hideNoteTooltip();
  const parsed = parsePath();
  // Narrowing on the destructured `view` narrows `parsed` too — each branch reads its own fields off it.
  const { view } = parsed;

  // Sync the desktop header search input with the current route. On mobile the
  // header bar is hidden and /search renders its own in-page input, so skip it.
  // A redraw of the same address leaves it: it already shows this address's query, or what the user is typing.
  if (opts?.redraw !== true) {
    const query = view === "search" && !isMobile() ? parsed.query ?? "" : "";
    $searchInput.value = query;
    $searchClear.hidden = !query;
    $searchBar.dataset.clearHidden = String(!query);
  }
  // Refresh in-field search tokens (book scope) for the new route
  // (ADR-033 개정 B) — keeps the persistent header field in sync with the
  // URL filters across back/forward, pagination and tab restore.
  window.syncSearchFields?.();

  // 주소의 책. 자료를 받지 못했을 때 실패 화면의 머리가 이 책의 것이 된다(아래 `catch`). 책을 찾기 전에 실패하면 `null`이라
  // 성서 목록의 머리다.
  /** @type {BookEntry | null} */
  let book = null;
  try {
    if (view === "search") {
      if (parsed.query) {
        const autoNav = consumeSearchAutoNavigate();
        // ADR-031: search 탭의 마지막 경로를 미리 기록한다. verse-ref 검색이면
        // renderSearchResults 가 챕터로 auto-nav(replaceState+route 재진입)하며 바깥
        // onRouteEnd가 _routeSeq 검사로 건너뛰어, 안 하면 lastPathForTab.search가
        // 이전 검색에 머문다. 복원 시엔 autoNavigate=false 라 refMatch 가 클릭 카드로
        // 떠 바운스 없이 마지막 검색이 그대로 복원된다.
        window.tabHistory?.recordPath(location.pathname + location.search);
        await renderSearchResults(parsed.query, parsed.page, autoNav, {
          filterBooks: parsed.filterBooks, group: parsed.group, book: parsed.book,
        });
        // renderSearchResults 가 verse-ref auto-nav 으로 inner route() 를 호출했으면
        // _routeSeq가 올라가므로 이 검사로 알 수 있다 — inner route()가 챕터의 meta·분석을 이미
        // 처리했으니 여기서 덮어쓰지 않는다. (예전 parsePath().view 체크와 동치.)
        if (isStale()) return;
        // 쪽 번호를 문서 제목에 넣는다(설계서 §9, GOV.UK 쪽 나누기 요소). 전례일 묶음은 쪽이 없다
        updatePageMeta({
          title: `"${parsed.query}" 검색${parsed.page > 1 && parsed.group !== "lectionary" ? `, ${parsed.page}쪽` : ""}`,
          description: `${APP_NAME}에서 "${parsed.query}" 검색 결과`,
        });
      } else if (isMobile() || parsed.filterBooks.length) {
        // Empty-query /search: recent searches + the book-filter bar (ADR-033).
        // Mobile always shows this full-screen view. Desktop normally falls back
        // to the book list, but when the URL carries an active filter (in=)
        // we render the search view so the scope is visible/removable instead of
        // silently applied by a later header search (ADR-033, Bugbot).
        await renderSearchView({ filterBooks: parsed.filterBooks });
        // renderSearchView 가 ensureBookMap await 중 _routeSeq 변경으로 일찍 빠져나갔거나
        // 그 사이 다른 뷰로 이동했으면 "검색" 제목·분석을 덮어쓰지 않는다 (ADR-033, Bugbot).
        if (isStale()) return;
        dismissLaunchScreen();
        updatePageMeta({ title: "검색", description: `${APP_NAME} 검색` });
      } else {
        const books = await loadBooks();
        if (isStale()) return;
        renderBookList(books, divisionOrder()[0]);
        dismissLaunchScreen();
        updatePageMeta();
      }
      trackPageView(pageView);
      return;
    }

    // `/bookmarks` (ADR-096 §6): the bookmark list is no screen of its own any more but the sheet of the 성서 tab. The
    // address — shared or saved before — draws the book list and opens the list over it. The address
    // becomes the book list's (`/bible`), so the 성서 tab's memory and a reload do not open the list again.
    if (view === "bookmarks") {
      const books = await loadBooks();
      if (isStale()) return;
      history.replaceState(history.state, "", bibleListPath());
      renderBookList(books, null);
      dismissLaunchScreen();
      // The address is the book list's now, so the title and the visit are the book list's too (as when it is opened).
      updatePageMeta(bookListMeta(null));
      // Closing the list gives focus to the book list's list button (commitBookListTitle has just drawn it).
      // The large layout's book list shows its button in the top bar (ADR-097 §2), the phone's in the title.
      openBookmarkDrawer(null, null, window.visibleBookmarkListBtn?.() ?? null);
      trackPageView(pageView);
      return;
    }

    // Bookmark reading view (ADR-035). Renders on both mobile and desktop — it
    // is just a reading page built from localStorage bookmarks (its entry point
    // is the per-folder 읽기 button, but a deep link must still land). Classified
    // as a home-tab route (/read), so the tab bar reads 홈 while reading. Needs
    // the books cache so refs resolve to the Korean short name.
    if (view === "bookmark-read") {
      await loadBooks();
      if (isStale()) return;
      // Show the loading skeleton before awaiting chapter loads so #app reflects
      // the new route immediately (the renderer is data-first and won't touch
      // #app until its loads finish — without this the prior view would linger
      // while the URL already reads /read). Mirrors the chapter branch.
      renderLoading();
      dismissLaunchScreen();
      const readTitle = await window.renderBookmarkReadView(parsed.folderId);
      if (isStale()) return;
      updatePageMeta({ title: readTitle || "북마크 읽기", description: "북마크한 본문 모아 읽기" });
      trackPageView(pageView);
      return;
    }

    // Calendar tab (ADR-038 §1 · §2 A2) and lectionary view (§3 A3). Full pages on mobile and desktop alike (ADR-035
    // /read precedent — no drawer fallback); the lectionary view is classified under the calendar tab (tab-history
    // tabOf). Each view preloads its engine bundle(s) itself and commits the DOM data-first, so show the skeleton here
    // so #app reflects the new route immediately (mirrors the bookmark-read branch above) — a redraw whose data is
    // cached commits before it paints (loadedViews). Their modules load on the first visit (see the note at the imports).
    if (view === "calendar" || view === "lectionary") {
      renderLoading();
      dismissLaunchScreen();
      const shown = view === "calendar"
        ? await openLazyView("calendar", loadCalendarView, parsed, isStale)
        : await openLazyView("lectionary", loadLectionaryView, parsed, isStale);
      if (shown === null) return;
      // 전례독서는 독서의 절 말고도 제목, 본기도, 독서 이름이 있다. 캘린더 목록은 스스로 맨 위 줄을 지킨다(calendar.js `holdTopRow`)
      if (view === "lectionary") {
        holdReadingPlace("#app :is(h2, h3, p, .verse[data-vref])");
        // 독서 칸에서 읽은 성서 본문도 센다(ADR-078 §5). 그린 화면의 날짜와 탭이 없으면(실패 화면) 재지 않는다
        startLectionaryTracker();
      }
      const { title, pageViewTitle } = typeof shown === "string" ? { title: shown, pageViewTitle: undefined } : shown;
      updatePageMeta({ title, description: LAZY_VIEW_DESCRIPTIONS[view] });
      trackPageView(pageView, pageViewTitle);
      return;
    }

    // 프로필 편집(ADR-094 §4): 휴대폰은 화면, 큰 화면은 설정처럼 성서 목록 위에 프로필 단추 아래의 팝오버를 연다.
    if (view === "profile") {
      if (isMobile()) {
        window.renderProfileView?.();
        dismissLaunchScreen();
        updatePageMeta({ title: "프로필 편집", description: `${APP_NAME} 프로필 편집` });
        trackPageView(pageView);
        return;
      }
      const books = await loadBooks();
      if (isStale()) return;
      renderBookList(books, divisionOrder()[0]);
      dismissLaunchScreen();
      updatePageMeta({ title: "프로필 편집", description: `${APP_NAME} 프로필 편집` });
      window.openProfileEdit?.();
      trackPageView(pageView);
      return;
    }

    // 전례독서 알림(ADR-109 §7): 프로필 편집과 같이 휴대폰은 화면, 큰 화면은 프로필 단추 아래의 팝오버다.
    if (view === "reminders") {
      const meta = { title: "전례독서 알림", description: `${APP_NAME} 전례독서 알림` };
      if (isMobile()) {
        window.renderRemindersView?.();
        dismissLaunchScreen();
        updatePageMeta(meta);
        trackPageView(pageView);
        return;
      }
      const books = await loadBooks();
      if (isStale()) return;
      renderBookList(books, divisionOrder()[0]);
      dismissLaunchScreen();
      updatePageMeta(meta);
      window.openReminders?.();
      trackPageView(pageView);
      return;
    }

    // 독서 여정(ADR-102 §1): 휴대폰과 큰 화면 모두 화면이다. 큰 화면에서도 설정처럼 팝오버를 열지 않는다
    if (view === "stats") {
      renderStats();
      dismissLaunchScreen();
      updatePageMeta({ title: "독서 여정", description: `${APP_NAME} 독서 여정` });
      trackPageView(pageView);
      return;
    }

    // 가까운 교회 찾기(ADR-111 §8, §9): 휴대폰과 큰 화면 모두 화면이다. 교회 화면도 방문 기록의 제목이 「가까운 교회 찾기」다
    // (주소는 masked-address.js `pageViewAddress`가 `/churches`로 줄인다)
    if (parsed.view === "churches") {
      const drawn = renderChurches(parsed.churchId, opts?.redraw === true);
      dismissLaunchScreen();
      updatePageMeta({ title: FINDER_TITLE, description: "가까운 성공회 교회 찾기" });
      // A page an update reloaded has the list only once its data is in: the scroll is put back after that (`onRouteEnd`).
      // Any other route ends now: leaving while the data loads must not record this screen's scroll as the last one's.
      // The visit is sent once drawn: an update reloading the page before that would send it again (`saveForUpdate`'s `seen`).
      if (window.tabHistory?.restoresScroll()) {
        await drawn;
        if (isStale()) return;
      }
      trackPageView(pageView, FINDER_TITLE);
      return;
    }

    if (view === "settings") {
      if (isMobile()) {
        window.renderSettingsView();
        dismissLaunchScreen();
        updatePageMeta({ title: "설정", description: `${APP_NAME} 설정` });
        trackPageView(pageView);
        return;
      }
      // Desktop fallback: settings is a popover below the top bar's profile button, not a routable page (ADR-092 §3).
      // Show the book list and open the popover so a deep-link / resize-down still lands somewhere.
      const books = await loadBooks();
      if (isStale()) return;
      renderBookList(books, divisionOrder()[0]);
      dismissLaunchScreen();
      updatePageMeta({ title: "설정", description: `${APP_NAME} 설정` });
      window.openSettings?.();
      trackPageView(pageView);
      return;
    }

    const books = await loadBooks();
    if (isStale()) return;

    // 홈(ADR-090 §5). 앱을 새로 열면 늘 이 화면이다. 전례일의 이름은 교회력 모듈을 받은 뒤 채운다
    if (view === "home") {
      dismissLaunchScreen();
      renderHome(books, { loadCalendar: loadCalendarModule, keepScroll: opts?.redraw === true });
      updatePageMeta();
      trackPageView(pageView);
      return;
    }

    if (view === "division") {
      const { division } = parsed;
      dismissLaunchScreen(); // Start fade-out immediately
      renderBookList(books, division);
      updatePageMeta(bookListMeta(division));
      trackPageView(pageView);
      return;
    }

    const { bookId } = parsed;
    book = books.find((b) => b.id === bookId) ?? null;
    if (!book) {
      // 없는 책이나 경로(`/xyz`)는 성서 목록의 머리에 「없는 주소입니다」와 「성서 목록」이다(사용자 결정 2026-11-07).
      showBibleFailure("no-page", null, pageView);
      return;
    }

    if (view === "chapters") {
      dismissLaunchScreen(); // Start fade-out immediately
      renderChapterList(book, books);
      updatePageMeta({
        title: book.name_ko,
        description: `${book.name_ko} — ${textSource(book.division)} 전문 읽기`,
      });
      trackPageView(pageView);
      return;
    }

    // 책은 있고 그 뒤가 없는 주소는 그 책의 머리에 「없는 주소입니다」와 「장 목록」이다(ADR-024 §6, 구현하며 정함).
    // A missing prologue is told from books.json instead of fetching `<book>-prologue.json`, whose failure read as a load
    // error. parsePath's parseInt gives NaN for a segment that isn't a number (`/john/` · `/john/abc`), and NaN fails
    // both range comparisons — without the integer check it would fetch `john-NaN.json` (PR #353 리뷰, 2026-10-17).
    // Safe integers only, so a long run of digits never reads 「…에는 1e+21장이 없습니다」.
    if (view === "prologue" && !book.has_prologue) {
      showBibleFailure("no-page", book, pageView);
      return;
    }
    if (view === "chapter") {
      const { chapter } = parsed;
      if (!Number.isSafeInteger(chapter) || chapter < 1) {
        showBibleFailure("no-page", book, pageView);
        return;
      }
      if (chapter > book.chapter_count) {
        // 「요한의 복음서에는 99장이 없습니다」와 「장 목록」이다(사용자 결정 2026-11-07).
        showBibleFailure("no-chapter", book, pageView, chapter);
        return;
      }
    }

    // For chapter/prologue: dismiss as soon as the loading placeholder appears,
    // so the user sees the skeleton instead of the launch screen while data loads.
    renderLoading();
    dismissLaunchScreen();

    if (view === "prologue") {
      const data = await loadPrologue(bookId);
      if (isStale()) return;
      renderPrologue(data, book);
      saveReadingPosition(bookId, "prologue");
      updatePageMeta({
        title: `${book.name_ko} 머리말`,
        description: `${book.name_ko} 머리말 — 공동번역성서`,
      });
      trackPageView(pageView);
      return;
    }

    if (view === "chapter") {
      const { chapter } = parsed;   // checked above — a whole number within the book
      const data = await loadChapter(bookId, chapter);
      if (isStale()) return;
      const savedPos = loadReadingPosition();
      // The verse 이어읽기 saved, if it was saved in this chapter
      const savedVerse = savedPos && savedPos.bookId === bookId && savedPos.chapter === chapter ? savedPos.verse : null;
      // A chapter an app update reopened keeps the verse 이어읽기 remembers: the scroll about to be restored is that
      // verse's place, and a page reloaded while hidden gets no scroll event to save it again (ADR-067 §4). It wins over
      // `?at=` below.
      const keptVerse = window.tabHistory?.restoresForUpdate() ? savedVerse : null;
      // When tab history is about to restore this address's scroll (back, tab switch, update reload; ADR-031, ADR-067
      // §4), no verse is scrolled to: the address keeps the `?at=`, `?resume=1` or highlighted verse it was opened with,
      // and scrolling to that verse would undo the restore — scrollUnderBar places the verse again a frame after it.
      const restoring = window.tabHistory?.restoresScroll() ?? false;
      // `?at=` is the verse the book list points to (ADR-069 §4); it wins over the verse 이어읽기 saved here, which
      // `?resume=1` scrolls to. A chapter address alone opens the chapter top, at launch too (ADR-090 §4).
      const resumeVerse = restoring ? null : parsed.at ?? (parsed.resume && savedVerse ? savedVerse : null);
      renderChapter(data, book, {
        highlightQuery: parsed.highlightQuery,
        highlightVerse: parsed.highlightVerse,
        highlightVerseEnd: parsed.highlightVerseEnd,
        highlightVerseSpec: parsed.highlightVerseSpec,
        resumeVerse,
        keepScroll: restoring,
        // 받은 설정으로 같은 주소를 다시 그린다(ADR-041 §8). 마지막으로 읽은 때는 처음 연 때의 기록을 지킨다(ADR-099 §4)
        redraw: opts?.redraw === true,
      });
      // Any other chapter opened without a verse to keep or resume starts at its top, so the verse is cleared. A restored
      // scroll (back, tab switch) saves its verse with the scroll event that follows. A verse the chapter lacks
      // (`?at=999`) opened the chapter top (renderChapter, same lookup), so it is not saved either.
      const resumeShown = resumeVerse != null && findVerseAnchor(document, resumeVerse) != null;
      saveReadingPosition(bookId, chapter, keptVerse ?? (resumeShown ? resumeVerse : null));
      startScrollTracking(bookId, chapter);
      // 73권의 장은 장 화면의 추적기로 잰다. 전례시편은 대조표로 시편의 단위로 바꿔 세고 멈춘 곳은 쓰지 않는다(ADR-078 §5). 송가는
      // 통독의 장이 아니라 재지 않는다(ADR-069 §1). 머리말 갈래는 위에서 끝났다
      if (book.division !== "liturgical") startReadingTracker(bookId, chapter, data.verses);
      else if (bookId === "lps") startPsalterTracker(chapter, data);
      holdReadingPlace("#app .verse[data-vref]");
      // 조각으로 받는 본문 글꼴이면 다음 장의 글에 드는 조각을 쉬는 때에 미리 받는다(ADR-101 §7). 책의 마지막 장에서는 하지 않는다.
      // 다음 장은 목록의 차례다(송가는 성모 마리아 송가 다음이 모세송가, ADR-047 §6)
      const order = chapterOrder(book);
      const nextCh = order[order.indexOf(chapter) + 1];
      if (nextCh !== undefined) prefetchBodySlices(() => loadChapter(bookId, nextCh));
      // 송가는 송가 이름이다(「이사야 셋째 송가」, ADR-047 §2)
      const label = chapterLabel(book, chapter);
      updatePageMeta({ title: label, description: `${label} — ${textSource(book.division)}` });
      trackPageView(pageView);
    }
  } catch (err) {
    console.error(err);
    // A route a newer one already replaced fails quietly — its late rejection (a chapter fetch that failed after the
    // user moved on to the calendar) must not paint the failure screen over the screen now showing. Same guard as after
    // every await above (review 2026-10-18 — main had the gap too).
    if (isStale()) return;
    // 자료를 받지 못했거나(오프라인에서 받아 두지 않은 장, 성서 목록) 그리다 오류가 났다. 캘린더와 같은 「다시 불러오기」 화면이다
    // (사용자 결정 2026-11-07). 머리는 책을 찾았으면 그 책의 것, 아니면 성서 목록의 것이다(구현하며 정함). 검색, 북마크, 설정
    // 화면이 성서 목록을 받지 못해 여기 오면 그 화면들도 성서 목록의 머리다.
    showBibleFailure("load", book, pageView);
  } finally {
    dismissLaunchScreen(); // safety fallback (already a no-op if called above)
    // ADR-031: 이 호출이 여전히 최신 라우트일 때만 새 경로 기록 + 스크롤 복원.
    // 내부 navigate()(리다이렉트)가 _routeSeq 를 올렸으면 낡은 바깥 호출이라 건너뛴다.
    if (routeSeq === _routeSeq) {
      // 앱을 열고 처음 그린 화면의 때: 진단 정보의 시작 시간(diagnostics.js `startupTimes`). 그리기 전에 다른 화면으로 옮긴 호출은 세지 않는다
      if (!_firstScreenNoted) {
        _firstScreenNoted = true;
        performance.mark("app-first-screen");
      }
      window.tabHistory?.onRouteEnd();
      // The close at the start came too early for a tooltip opened on the old screen while this route still waited to
      // replace it (books.json not yet in when leaving the lectionary for a chapter): its anchor left with the old screen,
      // and it stayed over the new one (known-issues §50). Only such a tooltip closes; one opened on the new screen stays.
      window.appCitations?.hideNoteTooltip({ ifAnchorGone: true });
      // 누른 링크가 옛 화면과 함께 사라져 body 로 빠진 포커스를 새 화면의 같은 컨트롤로(ADR-031 §5). 오류 화면 ·
      // 다른 뷰에는 같은 키가 없어 아무것도 하지 않는다.
      restoreFocusSpot(focusSpot, $app);
    }
  }
}

// ── BEGIN IN_PAGE_LINK ──
/**
 * 링크가 이 페이지 안에서 가리키는 요소의 id — 「본문 바로가기」(`#app`) — 를, 다른 경로 · 쿼리로 가거나 조각(#)이 없으면
 * null 을 낸다. 순수 함수 — 두 인자만 읽는다.
 * @param {{ pathname: string, search: string, hash: string }} url  링크의 href 를 푼 것
 * @param {{ pathname: string, search: string }} loc  지금 주소
 * @returns {string | null}
 */
function inPageTargetId(url, loc) {
  if (!url.hash || url.hash === "#") return null;
  if (url.pathname !== loc.pathname || url.search !== loc.search) return null;
  const raw = url.hash.slice(1);
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;   // 깨진 퍼센트 이스케이프 — 원문 그대로 id 로 찾는다(parsePath 의 decodeOrRaw 와 같은 처리)
  }
}
// ── END IN_PAGE_LINK ──

/**
 * 페이지 안 링크의 대상으로 포커스를 옮긴다. 대화형이 아닌 대상(`<main>` 랜드마크)은 `tabindex="-1"` 이 있어야 포커스를
 * 받으므로 처음 쓸 때 단다. 화면 밖이면 브라우저가 보이게 스크롤한다(focus 의 기본 동작).
 * @param {string} id
 */
function focusInPageTarget(id) {
  const target = document.getElementById(id);
  if (!(target instanceof HTMLElement)) return;
  if (!target.hasAttribute("tabindex")) target.setAttribute("tabindex", "-1");
  target.focus();
}

document.addEventListener("click", (e) => {
  const t = e.target;
  if (!(t instanceof Element)) return;
  const a = /** @type {HTMLAnchorElement | null} */ (t.closest("a[href]"));
  if (!a) return;
  if (e.defaultPrevented) return;
  if (a.href.startsWith("blob:")) return;
  const url = new URL(a.href, location.origin);
  if (url.origin !== location.origin) return;
  if (a.target === "_blank") return;
  if (isModifiedClick(e)) return;   // 새 탭 · 새 창 — 브라우저에 맡긴다(helpers.js)
  e.preventDefault();
  // 페이지 안 링크는 라우트가 아니다 — 대상으로 포커스를 옮긴다(known-issues §5). 그전엔 여기서 route() 를 호출해 같은 화면을
  // 다시 그리기만 하고 포커스는 본문으로 가지 않았다. 브라우저에 맡기면 주소에 「#app」이 붙어 기록 항목이 하나 더 생긴다.
  const targetId = inPageTargetId(url, location);
  if (targetId !== null) {
    focusInPageTarget(targetId);
    return;
  }
  const path = url.pathname + url.search;
  // 같은 화면을 다시 그리는 링크면 그 자리 — route() 가 시작하자마자 꺼내 간다(위 `_pendingFocusSpot`).
  _pendingFocusSpot = focusSpotOf(a, e, $app);
  try {
    if (path === location.pathname + location.search) {
      route();
    } else {
      navigate(path);
    }
  } finally {
    _pendingFocusSpot = null;   // route() 앞에서 던졌으면(pushState) 다음 route — 뒤로 가기 · 탭 전환 — 로 새지 않게
  }
});

// popstate stays here (route is module-local). The DOMContentLoaded
// bootstrap handler stayed in app.js (Phase 8 territory) — it kicks off
// route() and the deferred init chain (initScrollElevation /
// initBookmarkSheetDrag / registerServiceWorker / maybeShowInstallNudge /
// driveSync.initDriveSync), several of which still live in app.js.
// ADR-031: 뒤로/앞으로(POP)는 떠날 때의 스크롤로 복원(scrollRestoration=manual 이라
// 브라우저가 안 하므로 직접). 일반 링크 이동(PUSH)은 요청하지 않아 복원하지 않는다.
// The route a popstate started, so a caller that went back (profile-menu.js `goBack`) can wait until it has drawn.
/** @type {Promise<void>} */
let _poppedRoute = Promise.resolve();
window.addEventListener("popstate", () => {
  window.tabHistory?.requestRestore();
  _poppedRoute = route();
});
window.poppedRoute = () => _poppedRoute;

// ── Window facade ──
// route / navigate / parsePath are called as bare globals by app.js bootstrap,
// search.js, bookmark.js, settings-ui.js, and audio-player.js (parsePath).
window.parsePath = parsePath;
window.route = route;
window.navigate = navigate;
// The audio engine reaches it through window: importing routing.js would close an import cycle (routing → views →
// audio-player → audio-engine).
window.replaceRoute = replaceRoute;
window.redrawHere = redrawHere;
window.redrawIfSyncedSettingsChanged = redrawIfSyncedSettingsChanged;
// 본문을 고정하는 창(북마크 패널, 설치 안내)은 고정하기 전에 이것을 호출한다. 고정한 동안에는 스크롤 위치가 0으로 읽혀, 기다리던
// 위치 저장과 맨 아래 판단이 틀린 값을 본다(ADR-079 §1, PR #929 Copilot 리뷰).
window.flushReadingScroll = () => { _scrollTrackFlush?.(); };
// Monotonic route counter (ADR-031): async view renderers (search.js) read this
// before awaiting and bail if it changed, so a late completion never overwrites
// a newer view (ADR-033).
window.routeSeq = () => _routeSeq;
window.flushPageViews = flushPageViews;

export {};
