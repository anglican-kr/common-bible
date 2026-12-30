// @ts-check
"use strict";

// Lectionary reading view (ADR-038 §3 — A3). Renders one day's eucharistic
// propers at /lectionary[/YYYY-MM-DD]: collect(s) → first reading → psalm →
// second reading → gospel, with the observance switcher (every candidate with
// text of its own as a link row under the title — `official` is only the initial pick) and the reading cards
// (every day with an 「또는」 alternative or a track — they fold into pills or numbers). The engine decides what the day IS
// (resolveDate · findReadings · findCollects — ADR-037 §6, design §5); this
// module only decides what to SHOW and draws it. Rendering follows
// bookmark-read.js (ADR-035): load every chapter JSON first → staleness check →
// synchronous DOM commit through views.js `appendVersesWithAids` (the chapter view's own drawing).
//
// State rides in the URL (ADR-038 §3): `/lectionary/<date>?obs=&track=&set=&collect=`.
// Every control is a link, so the global <a> interceptor (routing.js) does the
// navigation and the back button / deep links / keyboard all work unchanged.
//
// 뷰가 처음 부딪힌 설계서 §9 미결 — 사용자가 하나씩 확정했다(2026-10-12, coding-pitfalls §21 · 원장
// docs/changes/2026-10-12-lectionary-view.md):
//   미결25 고유 독서 없는 축일의 초기 독서 = 격자(그날의 주일 · 평일) 독서 — 책자대로. 헤더 제목은 고른 전례일, 색은 고른
//          본문의 색 하나(headerColors — 격자면 그날의 대표색 + 대체색, 2026-12-01), 본기도는 고른 전례일의 것. (닫힘)
//   미결20 성 토요일 · 성탄 밤: 저녁 전례 — 엔진이 부활밤(성 토요일 저녁)을 그날의 대표에서 빼고 후보 끝에 `evening` 으로
//          싣는다(사용자 결정 2026-10-15, 닫힘). 전례독서 목록의 상태 표시 「· 저녁」, 헤더 색은 「고른 본문의 색」 — 성 토요일(그날의
//          대표)은 홍, 부활밤을 누르면 백. 성탄 밤은 12.24 저녁이었다가 12.25 그날의 전례일이 되었다(ADR-083 §1, 2026-12-14).
//   미결38 대안 세트: 「또는」 대안과 트랙은 달라지는 항목 수와 상관없이 독서 카드로 통째로 고른다(사용자 결정 2026-11-05), 조건부는
//          「…로 지킬 때」가 카드 이름, 괄호 선택 구절 세트는 바탕 세트에 합쳐 긴 본문 + 〔 〕 표시. (닫힘)
//   미결42 전례독서 목록의 이름은 괄호 설명을 뗀 이름이고, 전체 이름은 title 속성. 주기와 독서 N은 붙이지 않는다 — 제목 아래 줄과
//          독서 카드에 있다(2026-11-04). (닫힘)

/** @typedef {import("../types.js").ResolvedDate} ResolvedDate */
/** @typedef {import("../types.js").EucharistDay} EucharistDay */
/** @typedef {import("../types.js").Candidate} Candidate */
/** @typedef {import("../types.js").ReadingGroup} ReadingGroup */
/** @typedef {import("../types.js").ReadingSlot} ReadingSlot */
/** @typedef {import("../types.js").CollectOption} CollectOption */
/** @typedef {import("../types.js").CandidateCollects} CandidateCollects */
/** @typedef {import("../types.js").BibleChapter} BibleChapter */
/** @typedef {import("../types.js").OfficeDay} OfficeDay */
/** @typedef {import("../types.js").OfficeReading} OfficeReading */
/** @typedef {OfficeReading | NonNullable<OfficeReading["or"]>[number]} OfficePiece  성무일과 칸의 앞의 것이나 「또는」 뒤의 것 */
/** @typedef {import("../types.js").RiteBlock} RiteBlock */
/** @typedef {import("../types.js").RitePickParam} RitePickParam */
/** @typedef {import("../types.js").RitePicks} RitePicks */
/** @typedef {import("../types.js").EucharistPicks} EucharistPicks */
/** @typedef {import("../types.js").EucharistReadings} EucharistReadings */
/** @typedef {(param: RitePickParam | import("../types.js").EucharistPickParam, k: number) => string} RitePickHref  예식문의 칩과 번호 단추의 주소(`k`는 0부터) */
/**
 * 감사성찬례 예식문을 그릴 때 더 넘기는 것(`buildRiteBody`). `readings`는 그날의 독서 칸, `shortOf`는 괄호 선택 구절 세트의 짧은 바탕(감사성찬례
 * 탭의 `buildReading`과 같다), `folded`는 접은 부의 제목이다. `propers`는 안내의 「절기에 맞는 다른 …」을 눌렀을 때 시트를 여는 일이다(ADR-086 §9).
 * @typedef {{ readings: Partial<Record<ReadingSlot["slot"], ReadingSlot>>, shortOf: (slot: ReadingSlot) => ReadingSlot | null, folded: Set<string>,
 *   propers: PropersOpener | null }} EucharistRiteView
 */
/** @typedef {(part: import("../types.js").EucharistProperPartId, opener: HTMLElement) => void} PropersOpener */

import { loadChapter, loadBooks, getBooksCache } from "./data-fetch.js";
import {
  appendVersesWithAids, bindCopyAttribution, absentVerseNumbers, RESPONSORY_MARK,
  LITURGICAL_VIEWS, THIS_MONTH_LABEL, commitLiturgicalTitle, renderLiturgicalFailure, renderLiturgicalLoadFailure,
  applyTitleCompactness, buildFitText, RELOAD_SUBTITLE, buildReloadButton,
} from "./views.js";
import { specCoversVerse, parseVerseSpec, verseInstanceKeys, citationSource, formatVerseRanges, halfVerseMark } from "./verse-spec.js";
import {
  parseDate, toKey, addDays, dayOfWeek, isComputableDate, joinNames, fillCommonName,
  preloadCalendar, preloadLectionary, resolveDate, findReadings, findCollects, findHalfVerse, findDedications, findFoundings, findSaintFeasts, fastOf, isEmber,
  optionalDestOf, knownSlugIds, findReadingDay, headerColors,
} from "./liturgical-engine.js";
import { preloadOffice, findOffice, preloadRite, findRite, findFixedRite, riteAnnounce } from "./office-engine.js";
import {
  riteAvailable, buildEucharistRite, preloadEucharistRite, eucharistDayPropers, eucharistPropersLink, eucharistPropersSheet, eucharistPropersPartAt, eucharistPropersLine,
} from "./eucharist-rite.js";
import { eveningStartOf, officeTabAt } from "./sunset.js";
import { buildTypeButton, closeTypePanel } from "./type-panel.js";
import { buildLectionaryShareButton, drawnSearch } from "./lectionary-share.js";
import { settleBodyFont } from "./fonts.js";
import { noteLectionaryDrawn } from "./reading-progress.js";
import { officeDayOf } from "./office-log.js";

const {
  _$, el, clearNode, emptyState, isModifiedClick, icon, headerIcon, ICON_PATHS, HEADER_ICON_PATHS, isFormerNorthChurch,
  LARGE_LAYOUT_QUERY, isLargeLayout, datePickerTrigger, calendarDropTrigger, DATE_PICKER_FOCUS_KEY, chapterTitle, holdResponsoryMarks, wrapQuoteRuns,
  tabUnderlineSpot, slideTabUnderline, revealTopTab, verseRuns, fillMissingQuotes,
} = window.appHelpers;
const {
  loadLectionaryTrack, saveLectionaryTrack, loadLectionaryCardsFolded, saveLectionaryCardsFolded, loadLectionaryAltShow, loadParish, loadBaptismalSaint,
  loadOfficeBody, loadOfficeCanticles, loadSunsetPlace, loadEucharistBodyOn, isRiteAlwaysDay,
} = window.appStorage;

const $app = _$("app");
// 머리의 제목(<h1>) — 이 화면은 그 자리에 날짜 이동 줄을 그린다(commitTitleDateNav).
const $title = _$("page-title");
// 상단 바 둘째 줄의 탭 자리(ADR-060 §1). 다른 화면으로 가면 라우터가 비운다(routing.js).
const $tabs = _$("lect-tabs-slot");
/** 마지막으로 그린 날짜 — 날짜가 바뀐 다시 그리기만 맨 위에서 시작한다(commit). @type {string | null} */
let committedDate = null;
/** 마지막으로 그린 탭. 탭을 바꾸면 새 탭도 맨 위에서 시작한다(`startsFromTop`). @type {LectionaryTabKey | null} */
let committedTab = null;
/** 마지막으로 그린 성무일과 탭이 예식문 전체였는가. 형식을 바꾸면 본문이 통째로 바뀌어 맨 위에서 시작한다(`startsFromTop`, ADR-059 §1). */
let committedRite = false;
/**
 * 「오늘」을 눌러 가는 주소와 그 누름이 여는 라우트의 순번. 그 라우트의 그리기는 같은 날이어도 맨 위에서 시작한다(commit, 사용자 결정 2026-11-28).
 * 같은 시간대의 읽던 화면으로 가면 그 자리다(`resumeOnNextDraw`, ADR-084 §3).
 * 순번이 다르면 그 라우트가 그리지 못하고 끝난 것이라(실패, 다른 화면으로 감) 뒤의 다시 그리기에 남기지 않는다.
 * @type {{ path: string, seq: number | null } | null}
 */
let topOnNextDraw = null;
/**
 * 오늘의 시간대 탭을 마지막으로 그린 화면(ADR-084 §3, `noteSlotReading`). 「오늘」은 지금의 시간대가 이 시간대(같은 날, 같은 칸의 시작, 같은 탭과
 * 시각으로 여는 전례, 같은 「성무일과」 설정)이면 이 주소로 가서 이 화면을 떠날 때의 스크롤로 돌아간다(tab-history.js `scrollOf`). 앱을 쓰는 동안만 둔다.
 * 감사성찬례 탭이면 `eucharist`가 그 기록이 설정을 따라 연 기록일 때의 감사성찬례 설정이고 아니면 null이다(`eucharistBodyOf`). 아침기도와 저녁기도
 * 탭이면 `form`이 같은 뜻이다(`officeBodyOf`). 스위치로 바꾸거나 받은 링크로 연 화면에는 돌아가지 않고, 「오늘」이 설정의 형식으로 연다(ADR-086 §2).
 * @type {{ date: string, start: number, tab: LectionaryTabKey, obs: string | null, form: OfficeForm | null, eucharist: EucharistBody | null, path: string } | null}
 */
let slotReading = null;
/**
 * 「오늘」이 읽던 자리로 연 라우트의 순번과 그 스크롤(ADR-084 §3). 그 라우트의 그리기는 맨 위가 아니라 이 자리에서 시작한다(`scrollAfterDraw`).
 * 그날의 스위치(감사성찬례, 아침기도, 저녁기도 탭)를 누른 라우트도 누를 때의 스크롤을 여기에 둔다(ADR-086 §2, `switchRite`). 순번이 다르면 그 라우트가 그리지 못하고 끝난 것이라 쓰지 않는다.
 * @type {{ y: number, seq: number | null } | null}
 */
let resumeOnNextDraw = null;
/**
 * 그날의 스위치(감사성찬례, 아침기도, 저녁기도 탭)를 누른 라우트의 순번과 그때 ⓘ 안내가 열려 있었는가(`switchRite`). 그 라우트의 그리기는 안내를 연 채 그린다.
 * 스위치를 누른 그리기의 스크롤은 `resumeOnNextDraw`가 보던 자리로 돌려놓는다. 형식이 바뀌어 맨 위부터일 그리기여도 그렇다.
 * @type {{ open: boolean, seq: number | null } | null}
 */
let infoOpenOnNextDraw = null;
/**
 * 설정을 바꿔 이 화면을 다시 그리는 라우트의 순번과 그때 보던 스크롤(settings-ui.js `redrawThenAnnounce`). 라우터는 그리기 전에 「불러오는 중」을
 * 그려 페이지가 짧아지므로 스크롤이 맨 위로 간다. 맨 위부터 그리지 않는 그리기(`startsFromTop`)는 이 자리로 돌아간다. 순번이 다르면(다른 화면으로
 * 갔거나 그리지 못했으면) 쓰지 않는다.
 * @type {{ y: number, seq: number | null } | null}
 */
let placeOnNextDraw = null;
// Fired just before route() starts the redraw, so routeSeq() + 1 is the number of the route that draws it
window.addEventListener("settings:before-redraw", () => {
  const seq = window.routeSeq?.();
  placeOnNextDraw = { y: window.scrollY, seq: seq === undefined ? null : seq + 1 };
});
/**
 * 시각으로 고른 화면을 처음 그릴 때 밑줄이 출발하는 탭, 곧 앞 시간대의 탭(ADR-066 §4). 라우트를 시작할 때 정하고 탭 줄을 그리면 비운다(`commitTabs`).
 * @type {LectionaryTabKey | null}
 */
let openingFrom = null;
// 시작 화면이 사라지기를 기다리는 가장 긴 시간(ms). 사라지는 움직임은 2초이고 글꼴을 받은 뒤에 시작한다(settings-ui.js)
const LAUNCH_WAIT_MS = 4000;
// 이름은 views.js에 있다 — 이 모듈을 받지 못했을 때 라우터가 같은 제목으로 실패 화면을 그린다.
const PAGE_TITLE = LITURGICAL_VIEWS.lectionary.title;
// 성무일과 독서 표만 받지 못했을 때 그 탭에 적는 제목(ADR-060 §1). 「교회력 자료」, 「전례독서 자료」와 같은 틀이고, 부제와 다음 행동은 다른 실패
// 화면의 것을 그대로 쓴다(views.js `RELOAD_SUBTITLE`, `buildReloadButton`)
const OFFICE_LOAD_FAILURE = "성무일과 독서를 불러오지 못했습니다";
// 이 화면의 링크(날짜 이동 · 전례독서 목록 · 독서 카드)는 #app을 통째로 다시 그린다 — 그 링크들은 `data-focus-key`만 달고, 라우터가
// 누른 자리를 재 두었다가 새 화면의 같은 컨트롤로 포커스를 돌려준다(WCAG 2.4.3 — routing.js, 캘린더 · 구분 탭 · 검색과 같다).

/** @typedef {import("../types.js").ViewTitle} ViewTitle */
/** parsePath가 /lectionary에서 내는 서술자(routing.js PARSE_PATH — 정의는 types.d.ts `Route`). @typedef {import("../types.js").LectionaryRoute} LectionaryRoute */
/**
 * URL 쿼리에서 온 상태 — 넷 다 없을 수 있다. 감사성찬례 예식문 주소면 `rite`와 고른 값(`eucharistPicks`)도 있다(ADR-086 §1). 이 화면의 링크가 그 둘을 지킨다.
 * @typedef {{ obs: string | null, track: 1 | 2 | null, set: number | null, collect: number | null, rite?: true,
 *   eucharistPicks?: import("../types.js").EucharistPicks }} LectionaryQuery
 */
/** 전례독서 화면의 탭(ADR-060 §1, ADR-068 §1, ADR-071 §1). @typedef {"eucharist" | "morning" | "midday" | "evening" | "compline"} LectionaryTabKey */
/** 날마다 같은 예식문의 탭. 늘 예식문이고, 설정이 「예식문 전체」이거나 그 탭을 볼 때만 탭 줄에 있다(ADR-071 §1, ADR-068 §1). @typedef {"midday" | "compline"} FixedRiteTab */
/** 아침기도와 저녁기도 탭의 형식(ADR-059 §1). @typedef {import("../types.js").OfficeForm} OfficeForm */
/** 감사성찬례 탭의 형식(ADR-086 §1). @typedef {import("../types.js").EucharistBody} EucharistBody */
/** 탭 줄의 탭 하나. 탭은 링크라 방문 기록에 남고 뒤로 가기가 앞의 탭으로 돌아간다. @typedef {{ key: LectionaryTabKey, name: string, href: string, active: boolean }} LectionaryTab */
/** 날짜 이동 줄이 읽는 것. 감사성찬례 탭의 모델과 성무일과 탭의 모델이 모두 이 칸을 갖는다. @typedef {{ date: string, hrefs: { prev: string | null, next: string | null, today: string } }} DateNavModel */
/**
 * 아침기도나 저녁기도 탭이 그리는 것 — 순수 함수 `buildOfficeTabModel`의 반환(ADR-060 §1, ADR-057 §3). `cycle`은 성무일과의 해이고 그 기도에 쓴 줄의
 * 해가 정해져 있을 때만 있다. `eveName`은 저녁이 전일이나 전야의 줄일 때 그 이름이다. `loaded`가 거짓이면 성무일과 독서 표를 받지 못한 것이다.
 * `rite`는 예식문 전체로 보는가이고(주소의 `rite=1`, ADR-059 §1), 날짜 이동은 설정의 형식으로 간다(ADR-086 §2).
 * @typedef {{
 *   date: string, tab: "morning" | "midday" | "evening" | "compline", dayName: string,
 *   colors: string[], colorAlt: string[], ownColor: boolean, colorsOr: boolean,
 *   cycle: string | null, eveName: string | null, loaded: boolean, readings: OfficeReading[], rite: boolean,
 *   hrefs: { prev: string | null, next: string | null, today: string },
 * }} OfficeTabModel
 */
/** 제목 아래 전례독서 목록의 줄 하나(후보 하나, 세트와 본기도가 짝지어진 후보는 세트 하나) — `name`은 괄호 설명을 뗀 이름, `suffix`는 상태 표시. @typedef {{ candidate: Candidate, name: string, suffix: string, title: string, href: string, active: boolean }} LectionaryChoice */
/** 감사성찬례를 고르는 한 줄의 자리 하나(ADR-083 §3) — `short`는 줄에 보이는 짧은 이름(「밤」), `name`은 온전한 이름(「성탄 밤」). @typedef {{ id: string, short: string, name: string, href: string, active: boolean }} FeastEucharist */
/** 화면의 「독서」 선택지 하나 — `short` 는 괄호 선택 구절 세트에 합쳐진 짧은 바탕 세트(〔 〕 표시의 기준). @typedef {{ group: ReadingGroup, short: ReadingGroup | null, label: string }} ReadingOption */
/**
 * 독서 카드 한 장 — 고를 수 있는 독서 한 벌(ADR-038 §3 「대안 세트·트랙 전환」). `refs`는 그 독서의 모든 항목이고, `differs`는 다른
 * 카드와 성구가 다른 항목이다. `focusKey`는 다시 그린 뒤 포커스를 돌려줄 자리(`track:N`, `set:N`)다. 트랙이 없는 날은 `track`이 null이다.
 * @typedef {{ name: string, refs: Array<{ label: string, differs: boolean }>, href: string, active: boolean, focusKey: string, track: 1 | 2 | null }} ReadingCard
 */
/**
 * 뷰가 그리는 것 전부 — 순수 함수 `buildLectionaryModel` 의 반환. DOM 은 이것만 읽는다.
 * @typedef {{
 *   date: string, resolved: ResolvedDate, selected: Candidate, initial: Candidate, publicInitial: Candidate, dayName: string,
 *   groups: ReadingGroup[], tracks: Array<1 | 2>, track: 1 | 2 | null, cards: ReadingCard[] | null,
 *   options: ReadingOption[], setIndex: number, group: ReadingGroup | null, shortGroup: ReadingGroup | null, slots: ReadingSlot[],
 *   choices: LectionaryChoice[], selectedNote: string | null,
 *   collects: CollectOption[], collectLabels: string[], collectIndex: number, collectsLinked: boolean, ending: "A" | "B" | "C",
 *   memorialCollects: CollectOption[], memorialSaints: Candidate[], passiveDays: Candidate[], commemorations: Candidate[], textlessDays: Candidate[],
 *   foundingLines: string[], dedicationLines: string[], transferNotes: string[], mySaint: Candidate | null, privateSelection: boolean,
 *   colors: string[], colorAlt: string[], ownColor: boolean, colorsOr: boolean,
 *   fast: "major" | "minor" | null, cycle: string | null, empty: boolean,
 *   hrefs: { prev: string | null, next: string | null, today: string, tracks: Array<{ track: 1 | 2, href: string, active: boolean }>, options: string[], collects: string[] },
 * }} LectionaryModel
 */

// ── BEGIN LECTIONARY_MODEL ──
// Exercised by tests/unit/lectionary.test.js (vm slice — no DOM) and, against
// the real tables, by tests/unit/lectionary.data.test.js. Pure decisions only:
// which candidate to show first, which track / set / collect, what the choice rows
// say, which colours the header wears, and how a
// state round-trips through the URL. The test loaders slice the engine's
// LITURGICAL_CORE + LITURGICAL_LOOKUP blocks and verse-spec's VERSE_SPEC block
// alongside, so parseDate / toKey / addDays / dayOfWeek /
// fastOf / specCoversVerse / verseInstanceKeys are the real functions here.

const SLOT_ORDER = ["first", "psalm", "second", "gospel"];
/** @type {Record<string, string>} */
const SLOT_LABEL = { first: "제1독서", psalm: "성시", second: "제2독서", gospel: "복음" };
// 한글 라벨은 데이터 `_vocab` 그대로 — lectionary.data.test.js 가 표와 대조한다(ADR-036 §4 단일 출처).
/** @type {Record<string, string>} */
const CYCLE_LABEL = { A: "가해", B: "나해", C: "다해", I: "홀수해", II: "짝수해" };
/** @type {Record<string, string>} */
const COLOR_LABEL = { white: "백색", red: "적색", green: "녹색", violet: "자색", rose: "장미색", blue: "청색" };
/** @type {Record<string, string>} */
const FAST_LABEL = { major: "대재일", minor: "소재일" };
// 축성일 줄의 꼬리 — 데이터 local-observances.json `_vocab.dedication_kind`(「축성」 · 「축복」)에 「일」을 붙인 것이다
// (lectionary.data.test.js가 대조한다). 키의 차례가 줄의 차례다 — 축성일(주요축일)이 축복일(기념일)보다 먼저.
/** @type {Record<"consecration" | "blessing", string>} */
const DEDICATION_LABEL = { consecration: "축성일", blessing: "축복일" };
const WEEKDAY_KO = ["일", "월", "화", "수", "목", "금", "토"];
const GRID_ID_PREFIX = "grid:";
/** 파서가 괄호 선택 확장(「9:35-10:8(9-23)」)으로 만든 세트의 표지(ADR-037 §1 「대안 세트 explode」). */
const BRACKET_NOTE = "괄호 선택 구절 포함";
// 연중 주일 트랙의 이름 — 앞쪽은 구약 연속 독서, 뒤쪽은 복음 주제에 따른 독서다(2024 책자 일러두기, 기도서 471쪽, 사용자 결정 2026-11-05).
/** @type {Record<1 | 2, string>} */
const TRACK_NAME = { 1: "연속 독서", 2: "복음 주제" };
// 전례독서 화면의 탭(ADR-060 §1, ADR-068 §1, ADR-071 §1). 주소의 `?office=` 값이 아침기도, 낮기도, 저녁기도, 밤기도의 키이고, 감사성찬례는 그
// 값이 없다. 캘린더 목록의 줄도 같은 이름을 쓴다(낮기도와 밤기도는 적지 않는다. ADR-068 §4, ADR-071 §4).
const EUCHARIST_NAME = "감사성찬례";
/** @type {Record<"morning" | "midday" | "evening" | "compline", string>} */
const OFFICE_NAME = { morning: "아침기도", midday: "낮기도", evening: "저녁기도", compline: "밤기도" };
// 성무일과 탭의 독서 이름. 기도서 508쪽 「1독서 구약, 2독서 서신, 그리고 복음」을 따른다(ADR-057 §2). 예식문의 자리(1독서, 2독서)는 아침기도와
// 저녁기도가 달라(ADR-056 §3) 여기에 쓰지 않는다.
/** @type {Record<string, string>} */
const OFFICE_SLOT_LABEL = { psalm: "성시", first: "구약", second: "서신", gospel: "복음" };
// 낮기도 본기도의 「오늘」 단추(ADR-071 §3). 보이는 글자와 접근 가능한 이름. 이름이 보이는 글자를 품는다(WCAG 2.5.3)
const RITE_TODAY_LABEL = "오늘";
const RITE_TODAY_COLLECT = "오늘의 본기도";
// 「또는」이 있는 칸에서 고른 것을 적는 주소의 이름(ADR-060 §1). 칸의 이름과 같고, 이 차례로 적는다(routing.js `parsePath`가 읽는다)
const OFFICE_PICK_SLOTS = /** @type {const} */ (["psalm", "first", "second", "gospel"]);
// 낮기도와 밤기도에서 고른 것을 적는 주소의 이름(ADR-071 §3, ADR-068 §3). 이 차례로 적는다(routing.js `parsePath`가 읽는다). 낮기도의 `collect`는
// 「오늘」의 본기도 대체안이라 여기에 없다
/** @type {Record<FixedRiteTab, ReadonlyArray<"psalm" | "lesson" | "collect" | "prayer">>} */
const FIXED_PICK_PARAMS = { midday: ["psalm", "lesson", "prayer"], compline: ["psalm", "lesson", "collect", "prayer"] };
/**
 * 밤기도와 낮기도에서 고른 것을 적는 이름인가(`RitePicks`). 예식문의 칩은 초대 시편과 감사성찬례의 이름도 받는다.
 * @param {string} param @returns {param is keyof RitePicks}
 */
const isFixedPick = (param) => param === "psalm" || param === "lesson" || param === "collect" || param === "prayer";
/** @typedef {{ of: Partial<Record<OfficeReading["slot"], number>>, href: (slot: OfficeReading["slot"], k: number) => string }} OfficePicks
 *  「또는」이 있는 칸에서 고른 것(칸마다 0부터의 차례)과 칩의 주소 */
/** @type {OfficePicks} */
const NO_PICKS = { of: {}, href: () => "" };
// 성무일과의 해(ADR-056 §1). 해 1은 홀수해, 해 2는 짝수해로 적는다. 해 1의 전례년은 대림 1주일이 짝수 해에 있어 연중이 모두 홀수 해에 있으므로,
// 감사성찬례 평일의 해와 이름이 같다(사용자 결정 2026-12-02). 감사성찬례의 해(가해 등)는 한 머리에 함께 적지 않는다(ADR-057 §3).
/** @type {Record<1 | 2, string>} */
const OFFICE_CYCLE_LABEL = { 1: "홀수해", 2: "짝수해" };
/**
 * 「오늘」이 가는 주소(ADR-084 §2, ADR-066 §2). 전례독서의 「오늘」이고(캘린더의 「오늘」은 목록과 월간 표에 머문다, ADR-038 §2, ADR-093 §1), 탭은 전례독서 화면이 기기의 시각으로 고른다. 오늘은 날짜 없이
 * `/lectionary`라 다음 날 다시 열면 그날이다.
 */
const LECTIONARY_TODAY_BY_TIME = "/lectionary?office=auto";

/**
 * 앞 시간대의 탭(ADR-066 §4). 시각으로 고른 화면을 열 때 밑줄이 여기서 온다. 밤기도는 저녁기도에서, 낮기도는 감사성찬례에서 온다. 아침기도의 앞은
 * 전날 밤이라, 탭 줄에 밤기도가 있으면 밤기도이고 없으면 저녁기도다(ADR-068 §2). 감사성찬례의 앞은 10시대면 아침기도이고, 탭 줄에 낮기도가 있는
 * 14시부터는 낮기도다(ADR-071 §2).
 * @param {LectionaryTabKey} tab @param {boolean} hasCompline  탭 줄에 밤기도가 있는가
 * @param {boolean} [afterMidday]  탭 줄에 낮기도가 있고 낮기도 시간이 지났는가(14시부터)
 * @returns {LectionaryTabKey}
 */
function hourBefore(tab, hasCompline, afterMidday = false) {
  if (tab === "compline") return "evening";
  if (tab === "evening") return "eucharist";
  if (tab === "midday") return "eucharist";
  if (tab === "eucharist") return afterMidday ? "midday" : "morning";
  return hasCompline ? "compline" : "evening";
}
// 생략할 수 있는 시편과 절의 안내. 기도서 표의 `[ ]`와 `( )`다(ADR-042 §3). 기도서가 뜻을 적지 않아, 표가 따온 미국 성공회 1979년 기도서를 따라
// 「생략할 수 있는」 것으로 보이고 본문은 모두 싣는다(935쪽 "to indicate Psalms and verses of Psalms which may be omitted", 사용자 결정 2026-11-29).
const OFFICE_OPTIONAL_LABEL = "생략할 수 있음";
// 칸의 머리에 적는 안내. 시편의 괄호는 그 기도서대로 「생략할 수 있음」이다. 독서의 괄호는 그 기도서가 「길게 읽을 수 있는 권장 구절」로, 「전례독서」 책자의
// 일러두기가 「포함하거나 생략할 수 있는」 것으로 적어 같은 말이 아니다. 어느 쪽으로도 읽히게 감사성찬례 탭의 낱말 「선택 구절」을 쓴다(ADR-060 §1).
/** @type {Record<string, string>} */
const OFFICE_OPTIONAL_NOTE = { psalm: `〔 〕 안은 ${OFFICE_OPTIONAL_LABEL}`, reading: "〔 〕 안은 선택 구절" };
// 〔 〕는 스크린 리더에 숨기고 묶음의 처음과 끝을 글로 알린다(`markOptionalVerses`). 시편 칸에서는 보이는 안내와 같은 말로 알린다
const OFFICE_PSALM_OPTIONAL_NOUN = "생략할 수 있는 절";
// 예식문(ADR-059). 아침기도와 저녁기도 탭의 주소에 `rite=1`이 있으면 예식문 전체이고, 없으면 독서만이다(§1)
const RITE_LOAD_FAILURE = "예식문을 불러오지 못했습니다";
// 인쇄된 기호(○, ⦿, ●)는 스크린 리더에 숨기고 누구의 말인지를 읽힌다(§5)
/** @type {Record<"celebrant" | "leader" | "people", string>} */
const RITE_ROLE = { celebrant: "집전자", leader: "인도자", people: "회중" };
// 인쇄된 기호마다 CSS가 그리는 원의 모양. 글꼴마다 크기가 달라 글자로 그리지 않는다(css/style.css `.rite-mark--ring`).
// 감사성찬례의 † 집전자(ADR-086 §5, §8)도 원처럼 CSS가 그린다(`.rite-mark--dagger`, 2026-12-16). 글자는 투명하게 남는다
/** @type {Record<string, string>} */
const RITE_MARK_SHAPE = { "○": "rite-mark--ring", "⦿": "rite-mark--dot", "●": "rite-mark--fill", "†": "rite-mark--dagger" };
// 본문 안의 ✠는 글자로 보이고 스크린 리더에는 이 말로 읽힌다(ADR-086 §5, 설계 docs/design/eucharist-rite.md §5의 ⓘ 기호 뜻과 같다)
const RITE_CROSS = "✠";
const RITE_CROSS_NAME = "십자 성호";
// 감사성찬례 예식문의 부를 접고 펼치는 단추의 이름 끝(「말씀의 전례 접기」, ADR-086 §6)
const RITE_PART_FOLD = "접기";
const RITE_PART_UNFOLD = "펼치기";
// 세례언약 갱신(부활밤 142-143쪽)의 문답은 줄 앞에 「문)」, 「답)」을 붙인다(기도서의 표기)
/** @type {Record<"문" | "답", string>} */
const RITE_QA = { 문: "문) ", 답: "답) " };
/** @param {string | null} mark @returns {string} */
const riteMarkClass = (mark) => (mark && RITE_MARK_SHAPE[mark] ? `rite-mark ${RITE_MARK_SHAPE[mark]}` : "rite-mark");
// 두 탭의 ⓘ 단추가 여는 안내(§2, 사용자 결정 2026-11-30)
const OFFICE_INFO_LABEL = "아침기도와 저녁기도 안내";
// 2026-12-27부터 그날 머리에 「예식문」 스위치가 있어(ADR-059 §1, ADR-086 §2, 이슈 #1293) 감사성찬례 탭의 안내와 같은 틀이다. 끈 형식의 이름만
// 이 탭의 독서만인 「시편과 독서」다. 뒤 문장은 지금의 설정과 반대로 바꾸는 방법이다(켜져 있으면 끄는 법, 꺼져 있으면 켜는 법. 사용자 결정 2026-12-16).
// `on`은 사용자가 글자 그대로 정한 문장이고(사용자 결정 2026-12-27), `off`는 PM이 같은 틀로 맞췄다. 이 탭은 주일에도 설정을 따르므로 `always`가
// 없다(ADR-093 §6)
const OFFICE_INFO_TEXT = {
  on: "이 스위치는 이 날에만 적용됩니다. 늘 시편과 독서만 보려면 설정에서 ‘전례/예식문 보기’를 끄세요.",
  off: "이 스위치는 이 날에만 적용됩니다. 늘 예식문으로 보려면 설정에서 ‘전례/예식문 보기’를 켜세요.",
};
// 낮기도와 밤기도 탭은 스위치가 없어 2026-12-27 전의 글 그대로다. 그 탭의 ⓘ 안내는 글을 바꾸지 않는다(ADR-068 §4, ADR-071 §4). 두 문구 가운데
// 사용자가 골랐다(2026-11-30), 뒤 문장은 설정을 하나로 합치며 바꿨다(사용자 결정 2026-12-16). 뒤 문장의 「설정에서 …를 끄세요/켜세요」는 세 탭과 같다(2026-12-27, PM이 같은 틀로 적용)
const FIXED_RITE_INFO_TEXT = {
  on: "아침기도와 저녁기도는 그날의 시편과 독서만 보거나, 기도서의 예식문 전체로 볼 수 있습니다. 늘 시편과 독서만 보려면 설정에서 ‘전례/예식문 보기’를 끄세요.",
  off: "아침기도와 저녁기도는 그날의 시편과 독서만 보거나, 기도서의 예식문 전체로 볼 수 있습니다. 늘 예식문 전체로 보려면 설정에서 ‘전례/예식문 보기’를 켜세요.",
};
const OFFICE_INFO_LINK = "설정 열기";
// 예식문의 ⓘ 안내에 적는 기호의 뜻(ADR-059 §2, 사용자 결정 2026-11-30). 기도서를 옮겨 적은 데이터의 안내를 따른다.
// ◯(반절 표시)는 인도자의 ○와 같은 원으로 그려 비슷해 보이므로 적지 않는다. 기호 앞에 무엇의 설명인지 알리는 문장을 둔다
const OFFICE_INFO_MARKS_LEAD = "예식문의 줄 앞 기호는 누가 읽는지 알려 줍니다.";
const OFFICE_INFO_MARKS = /** @type {const} */ ([
  { marks: ["○"], name: "인도자" },
  { marks: ["⦿", "●"], name: "회중" },
]);
// 감사성찬례 탭과 아침기도, 저녁기도 탭 제목 줄의 그날 스위치와 ⓘ(ADR-086 §2, 설계 docs/design/eucharist-rite.md §5). 스위치의 이름은 라벨과 같다.
// 감사성찬례의 ⓘ 문구는 세 안 가운데 사용자가 고른 1안이고, 설정을 하나로 합치며 뒤 문장을 지금의 설정과 반대로 바꾸는 방법으로 했다(사용자 결정 2026-12-16).
// 2026-12-27에 「이 스위치는」, 「설정에서」, 「끄세요/켜세요」로 바꿨다. 성무일과 탭에 사용자가 정한 문장과 같은 틀이라 PM이 세 문장(`always` 포함)에 적용했다
const RITE_SWITCH_LABEL = "예식문";
// 세 탭이 같은 자리에 하나씩 그리므로 id 하나다. 다시 그린 뒤 포커스를 이 id로 돌려준다(`switchRite`)
const RITE_SWITCH_ID = "lect-rite-switch";
const EUCHARIST_INFO_LABEL = "감사성찬례 안내";
const EUCHARIST_INFO_TEXT = {
  on: "이 스위치는 이 날에만 적용됩니다. 늘 본기도와 독서만 보려면 설정에서 ‘전례/예식문 보기’를 끄세요.",
  off: "이 스위치는 이 날에만 적용됩니다. 늘 예식문으로 보려면 설정에서 ‘전례/예식문 보기’를 켜세요.",
  // 주일과 성탄대축일은 설정과 상관없이 예식문으로 연다(ADR-093 §6). 설정을 바꾸는 문장은 이 날에 맞지 않는다. 문구는 사용자가 정했다(2026-12-23)
  always: "주일과 성탄대축일은 설정과 상관없이 예식문으로 엽니다. 이 스위치는 이 날에만 적용됩니다.",
};
// 감사성찬례 예식문의 기호(ADR-086 §5). 집전자의 †를 더하고, ✠는 줄 앞 기호가 아니라 본문 안의 표시라 따로 한 줄로 적는다
const EUCHARIST_INFO_MARKS = /** @type {const} */ ([
  { marks: ["†"], name: RITE_ROLE.celebrant },
  { marks: ["○"], name: RITE_ROLE.leader },
  { marks: ["⦿", "●"], name: RITE_ROLE.people },
]);
const EUCHARIST_INFO_CROSS = "십자 성호를 긋는 곳";
/**
 * 탭의 ⓘ 안내 하나(`buildTabInfo`). `text`는 설정 「전례/예식문 보기」가 켜졌을 때(`on`)와 꺼졌을 때(`off`)의 글이고, 감사성찬례 탭은 설정과
 * 상관없이 예식문으로 여는 날(주일과 성탄대축일, ADR-093 §6)의 글(`always`)이 더 있다. `marks`는 예식문을
 * 그릴 때 안내 아래에 적는 기호의 뜻이고, `cross`가 있으면 그 아래에 ✠의 뜻을 한 줄 더 적는다.
 * @typedef {{ id: string, label: string, text: { on: string, off: string, always?: string }, focusKey: string,
 *   marks: ReadonlyArray<{ marks: ReadonlyArray<string>, name: string }>, cross: string | null }} TabInfo
 */
/** @type {TabInfo} */
const OFFICE_INFO = {
  id: "lect-office-info", label: OFFICE_INFO_LABEL, text: OFFICE_INFO_TEXT, focusKey: "office-info", marks: OFFICE_INFO_MARKS, cross: null,
};
/** 낮기도와 밤기도 탭의 ⓘ. 아침기도와 저녁기도 탭과 같은 자리와 부품이고 글만 다르다(`FIXED_RITE_INFO_TEXT`). @type {TabInfo} */
const FIXED_RITE_INFO = { ...OFFICE_INFO, text: FIXED_RITE_INFO_TEXT };
/** @type {TabInfo} */
const EUCHARIST_INFO = {
  id: "lect-eucharist-info", label: EUCHARIST_INFO_LABEL, text: EUCHARIST_INFO_TEXT, focusKey: "eucharist-info", marks: EUCHARIST_INFO_MARKS,
  cross: EUCHARIST_INFO_CROSS,
};

// 송영 3종 — 고른 본기도(대체안은 번호로 택1) 끝에 **1회**, 그 본기도의 `ending` 코드로(ADR-036 §3 ·
// ADR-038 §3 「구현」 — 다른 전례일의 본기도는 열거하지 않는다). 데이터 eucharist-collects.json
// `_meta.endings` 와 글자까지 같아야 한다(실데이터 테스트가 대조). A · B 의 선택 규정은 설계서
// 미결37 — 데이터가 B 를 배정하지 않으므로 레코드의 코드를 그대로 받고, 코드가 없으면 A 다.
/** @type {Record<"A" | "B" | "C", string>} */
const ENDINGS = {
  A: "성부와 성령과 함께 한 분 하느님이신 우리 주 예수 그리스도의 이름으로 기도하나이다. 아멘",
  B: "성부 하느님께서는 성령 안에서 성자 예수 그리스도를 통하여 이제와 영원토록 찬양받으시나이다. 아멘",
  C: "성자께서는 성부와 성령과 함께 영원히 사시며 다스리시나이다. 아멘",
};
// 영광송(Gloria Patri) — 시편 끝에 1회 붙이는 앱 상수(ADR-037 §3 · ADR-038 §3 — 본기도 끝의
// 송영과 별개 용어). 원문은 데이터 저장소 liturgical/psalter/TEMPLATE.md 의 참고 원문
// 「영광이 성부와 성자와 성령께 ◯ 처음과 같이 지금도 그리고 영원히, 아멘.」 — 계응(선창 ◯ 응답)으로
// 그린다. 문구는 사용자 확인 2026-10-12(coding-pitfalls §21).
const GLORIA = { versicle: "영광이 성부와 성자와 성령께", response: "처음과 같이 지금도 그리고 영원히, 아멘." };

/** 로컬 날짜의 "YYYY-MM-DD" — `toISOString` 은 UTC 라 KST 에서 하루 어긋난다(엔진 머리 주석). */
function todayKey(/** @type {Date} */ now) {
  return toKey(now.getFullYear(), now.getMonth() + 1, now.getDate());
}

/** "2026-04-05" → "2026년 4월 5일 (일)". 날짜가 깨졌으면 그대로 돌려준다. */
function dateLabel(/** @type {string} */ dateStr) {
  const p = parseDate(dateStr);
  if (!p) return dateStr;
  return `${p.y}년 ${p.m}월 ${p.d}일 (${WEEKDAY_KO[dayOfWeek(dateStr)]})`;
}

/**
 * 상단 바의 날짜와 달의 표기(ADR-062 §4) — 기본, 두 자리 연도, 연도 없음, 날짜는 월도 없음. 날을 주면 전례독서의 날짜(「2027년 1월 2일」,
 * 「27년 1월 2일」, 「1월 2일」, 「2일」), 주지 않으면 캘린더의 달(「2027년 1월」, 「27년 1월」, 「1월」)이다. 달과 날 앞에는 0을 붙이지 않고 두 자리
 * 연도는 붙인다(「07년」).
 * @param {number} y @param {number} m @param {number} [d]
 * @returns {string[]}
 */
function titleDateLengths(y, m, d) {
  const tail = d === undefined ? `${m}월` : `${m}월 ${d}일`;
  return [`${y}년 ${tail}`, `${String(y % 100).padStart(2, "0")}년 ${tail}`, tail, ...(d === undefined ? [] : [`${d}일`])];
}

/**
 * 표기마다 가장 긴 글 — 두 자리 달과 두 자리 날(숫자는 폭이 같다, `tabular-nums`). 상단 바는 이 글이 들어가는 표기를 써서, 날을 옮겨도 같은 폭이면
 * 표기가 바뀌지 않는다(ADR-062 §4).
 * @param {number} y @param {boolean} withDay
 */
function titleDateProbes(y, withDay) {
  return titleDateLengths(y, 12, withDay ? 28 : undefined);
}

/** "2026-08-09" → "8월 9일" — 문구 속 날짜. */
function monthDayLabel(/** @type {string} */ dateStr) {
  const p = parseDate(dateStr);
  return p ? `${p.m}월 ${p.d}일` : dateStr;
}

/** 격자 합성 전례일인가(설계서 §5.5 예약 접두사). URL 쿼리 → 상태는 routing.js `parsePath` 가 맡는다. */
function isGrid(/** @type {Candidate} */ c) {
  return c.observance.id.startsWith(GRID_ID_PREFIX);
}

/**
 * 전례독서 목록과 캘린더의 짧은 이름(미결42 닫힘 — 사용자 확정 2026-10-12) — 괄호 설명 전부를 뗀다: 「바실(주교, 379년)과 나지안조의
 * 그레고리(주교, 389년)」 → 「바실과 나지안조의 그레고리」. 떼고 나서 비면 원래 이름.
 * @param {string | null | undefined} name
 */
function shortName(name) {
  const full = String(name || "");
  const stripped = full.replace(/\s*\([^()]*\)/g, "").replace(/\s{2,}/g, " ").trim();
  return stripped || full;
}

/**
 * 후보의 상태를 이름 뒤 상태 표시로 — 옮긴 · 선택 봉헌 · 생략 · 기념일 · 저녁 전례. 지정 전례일(그날 지키는 고유 후보)과 기념만 하는 후보는 상태 표시가 없다(「· 기념만」 문구를 뺐다, 사용자 결정 2026-11-04).
 * @param {Candidate} c
 */
function statusSuffix(c) {
  // 저녁 전례(부활밤 — 성 토요일 저녁): 그날의 대표가 아니라 그날 저녁의 감사성찬례(설계서 R-6.1-evening)
  if (c.evening) return " · 저녁";
  if (c.observance.rank === "commemoration") return " · 기념일";
  switch (c.status) {
    case "transferred_in": return c.from ? ` · ${monthDayLabel(c.from)}에서 옮겨 옴` : " · 옮겨 옴";
    case "transferred_out": return c.to ? ` · → ${monthDayLabel(c.to)}` : " · 옮겨 감";   // 전례독서 목록에는 없다 — 캘린더 모델(`nameOfCandidate`)이 쓴다
    case "optional": return c.from ? ` · ${monthDayLabel(c.from)}에서 옮겨 지킬 수 있음` : " · 옮겨 지킬 수 있음";
    case "omitted": return " · 생략";
    default: return "";
  }
}

/**
 * 안내 속 축일 이름 — 짧은 이름 뒤에 「축일」을 붙인다(「성 니콜라 축일」). 이름이 「날」로 끝나면(성 십자가의 날, 모든 별세자의 날,
 * 모든 성인의 날) 「날 축일」이 되지 않게, 「축일」로 끝나면(승천대축일) 「대축일 축일」이 되지 않게, 재의 수요일(설과 겹친 2032-02-11)은
 * 축일이 아니므로 붙이지 않는다. 검색 결과의 「…과 겹침」(search.js `overlapName`)이 같은 규칙으로 이름을 쓴다. 한쪽을 고치면 다른
 * 쪽도 고친다.
 * @param {string | null | undefined} name
 */
function feastPhraseOf(name) {
  const short = shortName(name);
  return short.endsWith("날") || short.endsWith("축일") || short === "재의 수요일" ? short : `${short} 축일`;
}

/**
 * 원래 날짜에서 옮겨 간 축일을 알리는 제목 아래 안내 — 「성 니콜라 축일을 12월 7일로 옮김」(사용자 결정 2026-11-04, 문구는 2026-11-06).
 * 이름은 모두 받침으로 끝나(「축일」, 「날」, 「수요일」) 「을」이다.
 * @param {string | null | undefined} name @param {string} to  옮겨 가는 날짜
 */
function transferOutNote(name, to) {
  return `${feastPhraseOf(name)}을 ${monthDayLabel(to)}로 옮김`;
}

/**
 * 기본 독서가 옮겨 지킬 수 있는 축일(공현, 주의 봉헌, 주의 변모, 모든 성인, 승천)이면 그 축일을 옮겨 지킬 수 있는 주일, 아니면 null.
 * 그 주일을 고르면 이날은 평일 독서를 읽는다(사용자 결정 2026-11-06, ADR-041 §4). 엔진이 그 주일에 `optional` 후보를 넣는 것과
 * 같은 계산(`optionalDestOf`)이다. 축일이 주일에 온 해는 옮길 곳이 없어 null이다. 설과 겹쳐 다음날로 옮겨 온 축일(2049-02-03
 * 주의 봉헌)은 원래 날짜로 구한다. 옮겨 지키기로 해서 주일에 온 축일(엔진 `activated`)은 그날이 곧 그 주일이라 null이다.
 * @param {Candidate} initial  그날의 기본 독서 후보 @param {string} date @returns {string | null}
 */
function optionalSundayOf(initial, date) {
  if (isGrid(initial) || (initial.status !== "proper" && initial.status !== "transferred_in")) return null;
  const origin = initial.status === "transferred_in" && initial.from ? initial.from : date;
  const p = parseDate(origin);
  const sunday = p ? optionalDestOf(initial.observance.transfer_to, origin, p.y) : null;
  return sunday && sunday !== origin && sunday !== date ? sunday : null;
}

/**
 * 옮겨 지킬 수 있는 축일의 원래 날짜에 그 축일 줄의 상태 표시 — 「· 1월 31일로 옮겨 지킬 수 있음」. 목적지 주일의 「· 2월 2일에서 옮겨 지킬 수 있음」과
 * 짝이다(사용자 결정 2026-11-06). 축일을 고르면 같은 말을 제목 아래에 보인다(`optionalOriginNote`).
 * @param {string} sunday  옮겨 지킬 수 있는 주일
 */
function optionalOriginSuffix(sunday) {
  return ` · ${monthDayLabel(sunday)}로 옮겨 지킬 수 있음`;
}

/**
 * 옮겨 지킬 수 있는 축일의 원래 날짜에 축일을 고르면 제목 아래에 보이는 안내 — 「1월 31일로 옮겨 지킬 수 있음」. 목적지 주일의 「2월 2일에서 옮겨 지킬 수 있음」과
 * 같은 형식이다(사용자 결정 2026-11-06).
 * @param {string} sunday
 */
function optionalOriginNote(sunday) {
  return `${monthDayLabel(sunday)}로 옮겨 지킬 수 있음`;
}

/**
 * 옮겨 지킬 수 있는 축일이 평일에 온 날의 평일 독서 — 「주의 봉헌 축일 대체 독서」. 전례독서 목록에서는 줄 이름 뒤의 상태 표시이고, 그 줄을 누르면
 * 이름이 제목으로 올라가므로 같은 말을 제목 아래에 보인다(`selectedNoteOf`와 같다, 사용자 결정 2026-11-06).
 * @param {string | null | undefined} name  축일 이름
 */
function alternateLabelOf(name) {
  return `${feastPhraseOf(name)} 대체 독서`;
}

/**
 * 제목의 전례일이 어떤 상태인지 알리는 제목 아래 안내(사용자 결정 2026-11-04). 전례독서 목록에서 이름 뒤에 있던 상태 표시(`statusSuffix`)는
 * 그 줄을 누르면 이름이 제목으로 올라가 자리가 없으므로 제목 아래로 옮긴다. 상태가 없으면 null.
 * 안내는 상태 표시와 같은 말을 마침표 없이 쓴다 — 「12월 6일에서 옮겨 옴」, 「8월 6일에서 옮겨 지킬 수 있음」. 상태 표시 「저녁」만은 홀로 짧아
 * 「저녁 전례」다(사용자 결정 2026-11-06: 원래 날짜와 옮겨 간 날의 안내를 같은 형식으로, 간결하게).
 * 기념만 하거나 생략하는 후보는 안내가 없다 — 대개 누를 수 없고(`buildLectionaryModel`의 `isPassive`), 예외인 지역 축일(삼일절, 광복절)도 안내를 달지 않는다.
 * @param {Candidate} c @returns {string | null}
 */
function selectedNoteOf(c) {
  if (c.evening) return "저녁 전례";
  switch (c.status) {
    case "transferred_in": return c.from ? `${monthDayLabel(c.from)}에서 옮겨 옴` : "옮겨 옴";
    case "optional": return c.from ? `${monthDayLabel(c.from)}에서 옮겨 지킬 수 있음` : "옮겨 지킬 수 있음";
    default: return null;
  }
}

/** 고유 독서가 하나라도 있는가 — 공통(`common` 표지) 그룹만 있으면 거짓. */
function hasProperReadings(/** @type {ReadingGroup[]} */ groups) {
  return groups.some((g) => !g.common);
}

/**
 * 성인 공통 독서를 당분간 보이지 않는다(사용자 결정 2026-11-03). 켜져 있으면 고유 독서 없이 공통 독서만 있는 후보는 전례독서
 * 목록에 없고, `?obs=`로 가리켜도 기본 독서를 보인다(`isHiddenCandidate`). 그 성인의 본기도는 기본 독서의 본기도 뒤에 이어진다
 * (`memorialOf`). 공통 독서가 그날의 기본 독서인 날(평일 독서가 없는 날 — `initialCandidate`)은 그대로 보인다.
 */
const HIDE_COMMON_READINGS = true;

/** 공통 독서만 있어 전례독서 목록에서 감추는 후보인가(`HIDE_COMMON_READINGS`). 기본 독서 후보는 감추지 않는다. */
function isHiddenCandidate(/** @type {Candidate} */ c, /** @type {Candidate} */ initial, /** @type {ReadingGroup[]} */ groups) {
  return HIDE_COMMON_READINGS && c !== initial && !isGrid(c) && groups.length > 0 && !hasProperReadings(groups);
}

/**
 * 후보가 그리는 본문의 열쇠 — 독서 그룹과 본기도의 id를 정렬해 잇는다. 열쇠가 같은 두 후보는 어느 쪽을 눌러도 같은 본문이 보인다
 * (`buildLectionaryModel`의 줄 감추기 — 대림1주일과 대림 1주일 격자).
 * @param {ReadingGroup[]} groups @param {CollectOption[]} collects
 */
function textKeyOf(groups, collects) {
  return groups.map((g) => g.id).sort().join(",") + "|" + collects.map((k) => String(k.id)).sort().join(",");
}

/**
 * 초기 선택(ADR-038 §3 — `official` 이 초기 선택). 단 하나의 예외가 미결25(사용자 확정 2026-10-12, 닫힘)다: 지정 전례일의 독서가
 * 공통뿐이면(고유 독서 없는 축일) 책자대로 그날의 격자 독서를 먼저 보인다 — 헤더 제목과 본기도는 고른 전례일의 것이고 색은 고른
 * 본문의 색 하나(`headerColors` — 격자면 그날의 대표색 `color` + 대체색, 2026-12-01)이다. 고유 독서가 대체 독서인 축일(`alternate_readings` — 2.11 병자를
 * 위한 기도일, 사용자 결정 2026-11-07)도 격자를 먼저 보이고, 그 독서는 전례독서 목록의 줄로 고른다.
 * @param {ResolvedDate} resolved @param {(c: Candidate) => ReadingGroup[]} groupsOf
 * @returns {Candidate | null}
 */
function initialCandidate(resolved, groupsOf) {
  const official = resolved.official || resolved.candidates[0] || null;
  if (!official) return null;
  if (!official.observance.alternate_readings && hasProperReadings(groupsOf(official))) return official;
  const grid = resolved.candidates.find((c) => isGrid(c) && c.status === "proper" && groupsOf(c).length > 0);
  return grid || official;
}

/**
 * `?obs=`가 가리키는 후보, 없거나 틀리면 그날 처음 여는 후보(`initial`). 소속교회의 축성일 주소(`?obs=my-dedication`)를 그 교회가 없는
 * 사람이 열어도 기본 독서다(ADR-041 §6).
 * @param {Candidate[]} candidates @param {string | null} obsParam @param {Candidate} initial
 */
function selectCandidate(candidates, obsParam, initial) {
  if (obsParam) {
    const hit = candidates.find((c) => c.observance.id === obsParam);
    if (hit) return hit;
  }
  return initial;
}

/** 그룹에 실린 트랙들 — 연중 주일만 [1, 2], 그 밖은 []. @returns {Array<1 | 2>} */
function tracksOf(/** @type {ReadingGroup[]} */ groups) {
  /** @type {Array<1 | 2>} */
  const out = [];
  for (const g of groups) {
    if ((g.reading_track === 1 || g.reading_track === 2) && !out.includes(g.reading_track)) out.push(g.reading_track);
  }
  return out.sort();
}

/**
 * 트랙 선택 — URL 이 먼저, 다음은 기억된 것(마지막으로 고른 트랙 — 사용자 결정 2026-10-13), 그다음 첫 트랙. 트랙이 없는 날은 null.
 * @param {ReadingGroup[]} groups @param {1 | 2 | null} param @param {1 | 2 | null} stored
 * @returns {1 | 2 | null}
 */
function pickTrack(groups, param, stored) {
  const ts = tracksOf(groups);
  if (!ts.length) return null;
  if (param && ts.includes(param)) return param;
  if (stored && ts.includes(stored)) return stored;
  return ts[0];
}

/** 고른 트랙의 세트들 — 엔진 순서(트랙 → 세트 번호 → id) 그대로. */
function setsOf(/** @type {ReadingGroup[]} */ groups, /** @type {1 | 2 | null} */ track) {
  return track === null ? groups : groups.filter((g) => g.reading_track === track);
}

/** `?set=` 은 보이는 선택지 가운데 몇 번째인가(1부터). 범위 밖이면 첫 선택지. */
function pickSet(/** @type {ReadingOption[]} */ options, /** @type {number | null} */ param) {
  if (!options.length) return -1;
  if (param && param >= 1 && param <= options.length) return param - 1;
  return 0;
}

/**
 * 세트의 조건 문구 — 「…로 지킬 때」라는 문구로 통일(사용자 결정 2026-10-12; 데이터는 「…로 지키는 경우」와 섞여 있다).
 * 조건이 아닌 파서 표지(「원본 세트 N」 · 괄호 선택 구절)는 null.
 */
function setCondition(/** @type {ReadingGroup} */ group) {
  const n = group.set_note;
  if (!n || /^원본 세트/.test(n) || n === BRACKET_NOTE) return null;
  return n.replace(/로 지키는 경우$/, "로 지킬 때");
}

/**
 * 두 세트의 슬롯 구성이 같고 **한 슬롯만** 라벨이 다르면 그 슬롯의 쌍(`a`는 세트 `a`의 것, `b`는 세트 `b`의 것), 아니면 null.
 * 괄호 세트의 바탕 찾기(`bracketBaseOf`)와 「또는」 뒤의 짧은 본문 찾기(`findLongBase`)가 같은 비교를 쓴다.
 * @param {ReadingGroup} a @param {ReadingGroup} b
 * @returns {{ a: ReadingSlot, b: ReadingSlot } | null}
 */
function soleDiff(a, b) {
  if (a.readings.length !== b.readings.length) return null;
  /** @type {{ a: ReadingSlot, b: ReadingSlot } | null} */
  let found = null;
  // A set that carries a slot name twice is never merged — the view looks a slot up by its name (`buildReading`).
  const names = new Set(b.readings.map((r) => r && r.slot));
  if (names.size !== b.readings.length) return null;
  for (const r of b.readings) {
    const s = a.readings.find((x) => x && x.slot === r.slot);
    if (!s) return null;
    if (s.label === r.label) continue;
    if (found) return null;
    found = { a: s, b: r };
  }
  return found;
}

/**
 * 슬롯의 절 범위 조각 — 장마다 `verseSpec`을 쉼표로 나눈 것(1장의 `39-45,46-55`는 `1:39-45`와 `1:46-55`). 괄호 세트의
 * 범위는 바탕의 조각에 괄호 안의 조각을 더한 것이다. 화면용 라벨이 아니라 파서가 만든 범위를 읽는다.
 * @param {ReadingSlot} slot @returns {string[]}
 */
function refPieces(slot) {
  return (slot.refs || []).flatMap((r) => String(r.verseSpec).split(",").map((p) => `${r.chapter}:${p.trim()}`));
}

/**
 * 괄호 선택 구절 세트 `sets[at]`의 바탕 — 그 앞의 괄호 세트가 아닌 세트 가운데 슬롯 구성이 같고 **한 슬롯만** 라벨이 다른 것.
 * 실데이터의 괄호 세트 38건이 전부 이 형식이다(2026-10-12 실측, 2026-11-05에 넷 더함). 없으면 null.
 * 후보가 여럿이면 ① 절 범위 조각이 모두 괄호 세트에 있는 것(책자의 「27:11-54(55-60)」에서 괄호 밖이 바탕이다. 실데이터
 * 38건이 모두 여기에 든다), ② 그 슬롯의 절이 모두 괄호 세트에 들어 있는 것(반절이 있으면 절 번호로 알 수 없어 뺀다),
 * ③ 나머지의 차례로 고르고, 같은 단계에서는 가장 가까운 것이다. 선택지를 합치기 전의 세트 목록에서 정하므로 합치는
 * 순서에 따라 달라지지 않는다(리뷰 2026-11-14).
 * @param {ReadingGroup[]} sets @param {number} at
 * @returns {ReadingGroup | null}
 */
function bracketBaseOf(sets, at) {
  const g = sets[at];
  /** @type {Array<ReadingGroup | null>} */
  const tier = [null, null, null];
  for (let i = at - 1; i >= 0; i--) {
    const c = sets[i];
    if (c.set_note === BRACKET_NOTE) continue;
    const d = soleDiff(c, g);
    if (!d || d.a.bookId !== d.b.bookId) continue;
    const pieces = refPieces(d.b);
    const own = refPieces(d.a);
    if (!own.length) continue;   // no verse ranges to tell a base by — such a set is never a base
    const rank = own.every((p) => pieces.includes(p)) ? 0
      : !hasHalfVerse(d.a) && !hasHalfVerse(d.b) && slotWithin(d.a, d.b) ? 1 : 2;
    if (!tier[rank]) tier[rank] = c;
  }
  return tier[0] || tier[1] || tier[2];
}

/**
 * 슬롯 `short`의 절이 모두 슬롯 `long`에 들어 있는가 — 같은 책이고, `short`의 장마다 `long`이 그 장 전체(`all`)이거나
 * `short`가 적은 절이 모두 `long`에 있다. `short`가 장 전체이면 `long`도 그 장 전체여야 한다.
 * @param {ReadingSlot} short @param {ReadingSlot} long
 */
function slotWithin(short, long) {
  if (short.bookId !== long.bookId || !(short.refs || []).length) return false;
  return (short.refs || []).every((r) => {
    if (r.verseSpec === "all") return (long.refs || []).some((q) => q.chapter === r.chapter && q.verseSpec === "all");
    const segs = parseVerseSpec(r.verseSpec);
    if (!segs.length) return false;
    for (const seg of segs) {
      for (let n = seg.start; n <= seg.end; n++) if (!slotCovers(long, r.chapter, n)) return false;
    }
    return true;
  });
}

/** 슬롯이 그 장의 그 절을 싣는가 — 절 포함 판정(`slotWithin`)과 선택 구절 판정(`optionalVerseTest`)이 함께 쓴다. */
function slotCovers(/** @type {ReadingSlot} */ slot, /** @type {number} */ chapter, /** @type {number} */ n) {
  return (slot.refs || []).some((r) => r.chapter === chapter && specCoversVerse(r.verseSpec, n));
}

/**
 * 「또는」 뒤 세트 `g`가 **바로 앞** 선택지의 짧은 본문인가 — 제목과 슬롯 구성이 같고 한 슬롯만 다르며, `g`의 그 슬롯 절이
 * 모두 앞 선택지에 들어 있다(기도서 「시편 116 또는 116:1-9」). 그러면 앞 선택지의 자리 번호, 아니면 -1.
 * 다른 독서가 아니라 같은 본문을 짧게 읽는 방법이라 카드로 가르지 않는다(사용자 결정 2026-11-14, ADR-038 §3 「독서 카드」).
 * 성인 공통 독서와 고유 독서에 모두 적용한다. 조건부 세트(「…로 지킬 때」)와 이미 짧은 본문이 있는 선택지에는 합치지 않는다.
 * 시편과 복음을 가리지 않는다 — 성지주일 가해와 다해의 긴 수난 복음과 짧은 수난 복음도 합친다. 나해는 짧은 수난에 괄호
 * 세트가 따로 있어(길이가 셋) `readingOptions`가 합치지 않는다.
 * @param {ReadingOption[]} options @param {ReadingGroup} g
 */
function findLongBase(options, g) {
  const i = options.length - 1;
  if (i < 0 || options[i].short || g.set_note === BRACKET_NOTE || setCondition(g) !== null) return -1;
  const base = options[i].group;
  if (base.set_note === BRACKET_NOTE || base.title !== g.title || base.common !== g.common || setCondition(base) !== null) return -1;
  const d = soleDiff(base, g);
  if (!d || hasHalfVerse(d.a) || hasHalfVerse(d.b)) return -1;
  // Strictly shorter: the same verses under another label are not a short form.
  return slotWithin(d.b, d.a) && !slotWithin(d.a, d.b) ? i : -1;
}

/** 반절(「6a」, 「6b」)이 있는 슬롯인가 — 절 포함 판정(`slotWithin`)은 반절을 절 전체로 읽으므로 합치지 않는다. */
function hasHalfVerse(/** @type {ReadingSlot} */ slot) {
  return (slot.refs || []).some((r) => /\d[a-z]/i.test(String(r.verseSpec)));
}

/**
 * 고른 트랙의 세트들 → 화면의 「독서」 선택지(사용자 결정 2026-10-12 — ADR-038 §3 「구현」).
 * - 괄호 선택 구절 세트(`BRACKET_NOTE`)는 자기 바탕 세트에 **합친다** — 긴 본문을 그리고 짧은 본문과의 차이를
 *   〔 〕 로 표시한다(`short`가 그 바탕). 카드에 오르지 않는다.
 * - 바로 앞 세트의 일부인 세트(`findLongBase`, 「또는」 뒤가 앞 본문의 일부)도 같은 방식으로 앞 세트에 합친다. 여기서는 긴 본문이
 *   앞에 있으므로 뒤 세트가 `short`가 된다.
 * - 남는 선택지가 둘 이상이면 「또는」 대안이다 — 대안이 있는 슬롯만 바꾼 **완전한 세트**를 통째로 고른다(ADR-037
 *   §1): 「독서 1」「독서 2」. 조건부 세트는 조건(「…로 지킬 때」)이 라벨이고 그 바탕 세트는 전례일 이름이다.
 * - 제목이 갈리는 세트들(미결12 — 좁히기에 실패해 남은 것 전부가 온 날)은 제목으로 가른다.
 * @param {ReadingGroup[]} sets @param {string} baseName
 * @returns {ReadingOption[]}
 */
function readingOptions(sets, baseName) {
  /** @type {ReadingOption[]} */
  const out = [];
  // Bracket bases are settled on the raw set list first, so merging below cannot change or lose them.
  /** @type {Map<ReadingGroup, ReadingGroup>} */
  const baseOf = new Map();
  sets.forEach((g, i) => {
    const base = g.set_note === BRACKET_NOTE ? bracketBaseOf(sets, i) : null;
    if (base) baseOf.set(g, base);
  });
  const bases = new Set(baseOf.values());
  for (const g of sets) {
    if (g.set_note === BRACKET_NOTE) {
      const base = baseOf.get(g) || null;
      // A base is never merged with a 「또는」 set (`bases` below), so its option has no short form yet.
      const i = base ? out.findIndex((o) => o.group === base) : -1;
      // A second bracket set on the same base is its own option at its own place in the set order; the base stays the
      // short form of both.
      if (i >= 0) out[i] = { group: g, short: base, label: "" };
      else out.push({ group: g, short: base, label: "" });
      continue;
    }
    // One option shows only one shorter form: a set that a bracket set builds on is neither merged nor merged into.
    const longBase = bases.has(g) ? -1 : findLongBase(out, g);
    if (longBase >= 0 && !bases.has(out[longBase].group)) { out[longBase] = { ...out[longBase], short: g }; continue; }
    out.push({ group: g, short: null, label: "" });
  }
  const titles = new Set(out.map((o) => o.group.title));
  // 제목이 갈리면(한 날짜에 둘 — 5.1 사도 성 필립보와 성 야고보 ∧ 노동자의 날) 고른 전례일의 제목을 앞세운다 — 엔진은
  // id 순이라 「노」가 먼저 와 사도 축일의 기본 독서가 노동자의 날 것이었다(자체 리뷰 2026-10-13). 안정 정렬.
  if (titles.size > 1) out.sort((a, b) => Number(!sameName(a.group.title, baseName)) - Number(!sameName(b.group.title, baseName)));
  const conditional = out.some((o) => setCondition(o.group) !== null);
  out.forEach((o, i) => {
    const cond = setCondition(o.group);
    if (titles.size > 1) {
      // Numbered by place among the options of that title — merged sets leave gaps in `set_no`.
      const same = out.filter((x) => x.group.title === o.group.title);
      o.label = same.length > 1 ? `${o.group.title} 독서 ${same.indexOf(o) + 1}` : o.group.title;
    } else if (cond) {
      o.label = cond;
    } else if (conditional) {
      o.label = baseName;
    } else {
      o.label = `독서 ${i + 1}`;
    }
  });
  return out;
}

/**
 * 괄호 선택 구절 판정 — 긴 본문(`slot`)에는 있고 짧은 바탕(`shortSlot`)에는 없는 절. 책자가 「(9-23)」 로
 * 적는 선택 구절을 〔 〕 로 표시하기 위한 것(사용자 결정 2026-10-12 — 긴 본문을 싣고 짧은 본문이 어디까지인지 표시).
 * @param {ReadingSlot} slot @param {ReadingSlot | null} shortSlot
 * @returns {(chapter: number, n: number) => boolean}
 */
function optionalVerseTest(slot, shortSlot) {
  if (!shortSlot) return () => false;
  return (chapter, n) => slotCovers(slot, chapter, n) && !slotCovers(shortSlot, chapter, n);
}

/**
 * 병합 절까지 본 선택 구절 판정 — 병합 절(`range_end`)은 첫 번호로 그려진다. 짧은 본문이 그 절의 번호 가운데 하나라도 읽으면
 * 그 절은 짧은 본문에 남으므로, 긴 본문이 싣는 번호를 짧은 본문이 하나도 읽지 않을 때만 선택 구절이다(리뷰 2026-11-14).
 * 같은 번호의 항목이 여럿이면 가장 먼 끝 번호를 쓴다.
 * @param {(chapter: number, n: number) => boolean} isOptional  `optionalVerseTest`의 판정
 * @param {ReadingSlot} slot  긴 본문
 * @param {ReadonlyArray<{ number: number, range_end?: number | null }>} verses  그 장에서 그리는 절
 * @returns {(chapter: number, n: number) => boolean}
 */
function mergedVerseTest(isOptional, slot, verses) {
  /** @type {Map<number, number>} */
  const ends = new Map();
  for (const v of verses) ends.set(v.number, Math.max(ends.get(v.number) || v.number, Number(v.range_end) || v.number));
  return (chapter, n) => {
    let any = false;
    for (let k = n; k <= (ends.get(n) || n); k++) {
      if (isOptional(chapter, k)) any = true;
      else if (slotCovers(slot, chapter, k)) return false;
    }
    return any;
  };
}

/**
 * 독서 카드 — 「또는」이 있는 날은 달라지는 항목 수와 상관없이 모두 카드로 고른다(사용자 결정 2026-11-05, ADR-038 §3). 트랙이 있는 날은
 * 트랙마다, 그 밖에는 세트마다 한 장이다. 앞쪽끼리, 뒤쪽끼리 묶인 독서이므로 항목을 따로 고르지 않는다(사용자 확정 2026-11-05).
 * 세트와 본기도가 짝지어진 날(5.1, 사계재 금요일)은 전례일이 갈리는 날이라 카드가 아니라 전례독서 목록의 줄이다. 고를 것이 없으면 null.
 * @param {{ groups: ReadingGroup[], baseName: string, options: ReadingOption[], setIndex: number, linked: boolean,
 *   trackHrefs: Array<{ track: 1 | 2, href: string, active: boolean }>, optionHrefs: string[] }} a
 * @returns {ReadingCard[] | null}
 */
function readingCards({ groups, baseName, options, setIndex, linked, trackHrefs, optionHrefs }) {
  /** @type {Array<{ name: string, group: ReadingGroup, href: string, active: boolean, focusKey: string, track: 1 | 2 | null }>} */
  const picks = [];
  if (trackHrefs.length > 1) {
    for (const t of trackHrefs) {
      // 트랙마다 선택지는 하나다(괄호 선택 구절 세트는 바탕에 합쳐진다) — 실데이터 테스트가 지킨다(lectionary.data.test.js).
      const { group } = readingOptions(setsOf(groups, t.track), baseName)[0];
      picks.push({ name: TRACK_NAME[t.track], group, href: t.href, active: t.active, focusKey: `track:${t.track}`, track: t.track });
    }
  } else if (options.length > 1 && !linked) {
    options.forEach((o, i) => {
      picks.push({ name: o.label, group: o.group, href: optionHrefs[i], active: i === setIndex, focusKey: `set:${i + 1}`, track: null });
    });
  } else {
    return null;
  }
  const labelOf = (/** @type {ReadingGroup} */ g, /** @type {string} */ slot) => (slotsInOrder(g).find((s) => s.slot === slot) || { label: null }).label;
  return picks.map(({ group, ...card }) => ({
    ...card,
    refs: slotsInOrder(group).map((s) => ({ label: s.label || "", differs: picks.some((p) => labelOf(p.group, s.slot) !== s.label) })),
  }));
}

/**
 * 조건부 세트를 고르면 제목이 그 조건의 이름이다 — 사순 2주일에 「주의 변모 주일로 지킬 때」를 고르면 「주의 변모 주일」이다. 색과 본기도는
 * 고른 전례일 그대로다(사용자 결정 2026-11-05 — 2025, 2026 책자가 이날을 자색으로 적고 복음만 「또는」으로 싣는다). 조건이 없으면 null.
 * @param {ReadingGroup | null} group @returns {string | null}
 */
function conditionTitle(group) {
  const cond = group ? setCondition(group) : null;
  return cond ? cond.replace(/로 지킬 때$/, "") : null;
}

/** 슬롯을 **이름**으로 고른 순서 — 위치로 우기지 않는다(ADR-037 §1 「슬롯 배정」). 없는 슬롯은 건너뛴다. */
function slotsInOrder(/** @type {ReadingGroup | null} */ group) {
  if (!group) return [];
  /** @type {ReadingSlot[]} */
  const out = [];
  for (const s of SLOT_ORDER) {
    const slot = group.readings.find((r) => r && r.slot === s);
    if (slot) out.push(slot);
  }
  return out;
}

/**
 * 본기도 — **고른 전례일의 것만**(사용자 결정 2026-10-12, pitfalls §21 · ADR-038 §3 「구현」). 같은 날의 다른
 * 전례일 본기도는 그 전례일을 눌러야 보인다. 재조회 없이 `findCollects` 반환(전례일별 키잉)에서 고른 후보의 원소를
 * 찾는다 — 본기도가 없는 후보(기념일 · 이름 줄)는 빈 배열.
 * @param {CandidateCollects[]} entries @param {Candidate} selected
 * @returns {CollectOption[]}
 */
function collectsFor(entries, selected) {
  const sel = entries.find((e) => e.candidate === selected)
    || entries.find((e) => e.candidate.observance.id === selected.observance.id) || null;
  if (!sel) return [];
  // 같은 날짜에 정의된 다른 전례일의 본기도가 섞여 오면(5.1 노동자의 날 — 미결18 · 35) 고른 전례일 이름의 것을 앞세운다(안정 정렬)
  const name = selected.observance.name;
  return [...sel.collects].sort((a, b) => Number(!sameName(a.title, name)) - Number(!sameName(b.title, name)));
}

/**
 * 그날 축성되거나 축복된 교회(엔진 `findDedications`) → 제목 아래 줄(사용자 결정 2026-11-04). 종류마다 한 줄이고, 교회
 * 이름을 쉼표로 이은 뒤 「축성일」 · 「축복일」을 한 번만 붙인다(「일산성당, 초지성당, 행신성당 축성일」). 축성일 줄이
 * 먼저다(`DEDICATION_LABEL`의 차례). 「북.」으로 시작하는 성당(북한에 있던 성당, `isFormerNorthChurch`)은 싣지 않고, 주보성인도 보이지 않는다(같은 결정).
 * 소속교회의 축성일이 제목이거나 전례독서 목록의 줄이면 그 교회(`shown`, 교회 식별자)의 축성일은 뺀다. 같은 글이 두 번 보이지 않게 한다(제목일 때는
 * 사용자 결정 2026-11-09, 줄일 때는 PR #542 리뷰에서 같은 까닭으로 넓혔다, ADR-041 §6).
 * @param {import("../types.js").ParishDedication[]} entries @param {string | null} [shown]
 * @returns {string[]}
 */
function dedicationLines(entries, shown = null) {
  return /** @type {Array<keyof typeof DEDICATION_LABEL>} */ (Object.keys(DEDICATION_LABEL)).flatMap((kind) => {
    const names = entries.filter((e) => e.kind === kind && !isFormerNorthChurch(e.name)
      && !(shown && kind === "consecration" && e.church_id === shown)).map((e) => e.name);
    return names.length ? [`${names.join(", ")} ${DEDICATION_LABEL[kind]}`] : [];
  });
}

/** 소속교회 축성일의 전례일 식별자이자 주소의 값(`?obs=my-dedication`). 교회 이름과 식별자를 주소와 방문 기록에 싣지 않는다(ADR-041 §8). */
const MY_DEDICATION_ID = "my-dedication";
/** 세례명 줄의 주소 값(`?obs=my-saint`). 성인 이름과 식별자를 주소와 방문 기록에 싣지 않는다(ADR-041 §8). */
const MY_SAINT_ID = "my-saint";

/** 그날의 소속교회 축성일. 전례일 후보와 그 교회의 식별자를 담는다. @typedef {{ candidate: Candidate, churchId: string }} MyDedication */

/**
 * 그날이 소속교회(`parish`, 교회 식별자. 빈 문자열은 선택 안 함)의 축성일이면 그 축성일, 아니면 null이다(ADR-041 §6).
 * 축복일에는 없다. 등급, 우선순위, 묶음, 색, 공통 분류는 본당 표의 그 교회 행에서 읽는다(엔진 `findDedications`). 지금 표는 주요축일 C(ADR-036 §6),
 * 백색, 성인 공통의 「성당 축성일」(`commons.json`의 `dedication`, 독서 2세트와 본기도)이다. 공통 분류가 없으면 독서와 본기도를 찾을 수 없어 null이다.
 * 날짜를 두지 않아 엔진이 그날의 다른 전례일의 고유 본문을 이 후보의 것으로 찾지 않는다.
 * 공개 래퍼(`lectionaryModelOf`)가 한 번 만들어 본기도 조회와 화면 모델에 같은 후보를 넘긴다.
 * @param {import("../types.js").ParishDedication[]} entries  그날 축성되거나 축복된 교회(엔진 `findDedications`)
 * @param {string} parish
 * @returns {MyDedication | null}
 */
function myDedicationOf(entries, parish) {
  const e = parish ? entries.find((x) => x.kind === "consecration" && x.church_id === parish) : null;
  if (!e || !e.common) return null;
  return {
    candidate: {
      observance: {
        id: MY_DEDICATION_ID, kind: "sanctoral", name: `${e.name} ${DEDICATION_LABEL.consecration}`, aliases: null,
        sanctoral_class: e.common, has_proper: false,
        rank: e.rank, precedence: e.precedence, priority_group: e.priority_group, transferable: e.transferable, transfer_to: e.transfer_to,
        color: e.color, color_alt: null,
      },
      status: "proper",
    },
    churchId: parish,
  };
}

/**
 * 소속교회의 축성일을 그날 처음 여는가. 소속교회와 무관한 그날의 기본 독서(`publicInitial`)가 주일, 대축일, 주요축일, 명절이 아니면
 * 참이다(ADR-041 §6, 명절은 사용자 결정 2026-11-09). 주일에는 기본 독서가 언제나 주일이거나 그보다 선순위라 요일로 본다.
 * @param {Candidate} publicInitial @param {string} date
 */
function dedicationFirst(publicInitial, date) {
  const rank = publicInitial.observance.rank;
  return dayOfWeek(date) !== 0 && rank !== "principal" && rank !== "major_feast" && rank !== "regional_festival";
}

/**
 * 설립일(엔진 `findFoundings`)마다 제목 아래 줄 하나다. 관구는 「1992년 9월 29일 관구설립일」(사용자 결정 2026-11-07), 교구는 같은 형식으로
 * 「1965년 5월 27일 서울교구설립일」이다(사용자 결정 2026-11-09). 설립연도가 없으면 「9월 29일 관구설립일」이다.
 * @param {import("../types.js").Founding[]} entries @returns {string[]}
 */
function foundingLines(entries) {
  return entries.map((f) => {
    const [m, d] = f.date.split(".").map(Number);
    return `${f.year ? `${f.year}년 ` : ""}${m}월 ${d}일 ${f.label}설립일`;
  });
}

/**
 * 기리는 성인의 본기도를 잇는 차례 — 공통 본기도의 유형을 정의한 차례(`commons.json`의 `classes`)와 같다: 순교자, 성직자,
 * 선교사, 신학자·교육자, 수도자, 성인 일반(사용자 결정 2026-11-03). 유형이 없는 성인은 그 뒤에 후보 차례로.
 * `lectionary.data.test.js`가 데이터의 차례와 대조한다.
 */
const MEMORIAL_CLASS_ORDER = ["martyr", "pastor", "missionary", "teacher", "monastic", "saint", "dedication", "anniversary"];

/**
 * 기리는 성인 — 그날의 기본 독서(`initial`)를 기준으로 정한다. 성인 축일은 머리 제목 아래에 이름을 한 줄씩
 * 보이며(`saints`, 사용자 결정 2026-11-03. 기념만 하는 성인은 고유 독서가 있어도 이 줄뿐이다, 2026-11-04), 기본 독서를 볼 때 그 본기도 뒤에 성인의 본기도를 잇고(`collects`), 송영은
 * 그 뒤에 한 번 단다(사용자 결정 2026-11-03). 잇는 성인은 성인 유형(`sanctoral_class`가 `MEMORIAL_CLASS_ORDER`의 하나)인
 * 월별 축일 후보다 — 3.1 사순 2주일에 함께 밀린 삼일절(`national`)은 잇지 않는다.
 * - 기본 독서가 평일(격자)이면 — 지정 전례일(성인 축일)에 고유 독서가 없어서다(설계서 미결25) — 그날 지키는 성인 축일
 *   (`proper`)을 모두 잇는다(11.6 레오나드, 2.14 발렌틴과 키릴과 메토디우스).
 * - 밀려서 그날 기념만 하는 축일(`commemorated` — 옮겨 온 축일과 겹친 12.29 토마스 베켓)은 기본 독서가 무엇이든 잇는다.
 * - 다만 주일에는 성인의 본기도를 잇지 않는다(사용자 확인 2026-11-04). 주일과 겹쳐 기념만 하는 성인(7.26 안나와 요아킴)은
 *   이름 줄에만 보인다. 책자도 그 주일에 이름만 적는다(설계서 미결47).
 * 유형이 같고 공통 본기도를 쓰는 성인은 그 본기도 하나에 이름을 모으고(「A와 B를」), 다르면 `MEMORIAL_CLASS_ORDER` 차례로
 * 잇는다. 이름도 같은 차례다. 대체안이 여럿이면 첫째를 쓴다.
 * `colors`는 그날 지키는 성인 축일(`proper`)들의 색을 같은 차례로 겹치지 않게 모은 것 — 둘 이상이면 머리가 「적색 또는
 * 백색」으로 보인다(buildLectionaryModel). 기념만 하는 축일은 그날의 색을 바꾸지 않아 넣지 않는다.
 * @param {ResolvedDate} resolved @param {Candidate} initial @param {CandidateCollects[]} entries
 * @returns {{ collects: CollectOption[], colors: string[], saints: Candidate[] }}
 */
function memorialOf(resolved, initial, entries) {
  /** @type {Array<{ cls: string, collect: CollectOption, names: string[] | null, at: number, colors: string[], kept: boolean, saints: Candidate[] }>} */
  const items = [];
  resolved.candidates.forEach((c, at) => {
    // 성인은 공통 본기도의 유형(MEMORIAL_CLASS_ORDER)이 있는 행이다 — 삼일절의 `national` 같은 유형은 성인이 아니다
    const cls = c.observance.sanctoral_class;
    if (c === initial || isGrid(c) || c.observance.kind !== "sanctoral" || typeof cls !== "string"
      || !MEMORIAL_CLASS_ORDER.includes(cls) || c.evening) return;
    const kept = c.status === "proper" && isGrid(initial);
    if (!kept && c.status !== "commemorated") return;
    const collect = collectsFor(entries, c)[0];
    if (!collect) return;
    const color = typeof c.observance.color === "string" ? [c.observance.color] : [];
    const same = collect.common && collect.template && collect.names
      ? items.find((x) => x.names && x.collect.common === collect.common) : null;
    if (same && same.names && collect.names) {
      same.names.push(...collect.names);
      same.saints.push(c);
      if (kept) { same.colors.push(...color); same.kept = true; }
    } else {
      items.push({ cls, collect, names: collect.common && collect.template && collect.names ? [...collect.names] : null, at,
        colors: kept ? color : [], kept, saints: [c] });
    }
  });
  const rank = (/** @type {string} */ cls) => {
    const i = MEMORIAL_CLASS_ORDER.indexOf(cls);
    return i < 0 ? MEMORIAL_CLASS_ORDER.length : i;
  };
  items.sort((a, b) => rank(a.cls) - rank(b.cls) || a.at - b.at);
  const collects = items.map((x) => (x.names && x.collect.names && x.names.length > x.collect.names.length && x.collect.template
    ? { ...x.collect, text: fillCommonName(x.collect.template, joinNames(x.names)), names: x.names }
    : x.collect));
  /** @type {string[]} */
  const colors = [];
  for (const x of items) for (const c of x.colors) if (!colors.includes(c)) colors.push(c);
  return { collects: dayOfWeek(resolved.date) === 0 ? [] : collects, colors, saints: items.flatMap((x) => x.saints) };
}

/** 괄호 설명을 뗀 이름이 같은가 — 세트 · 본기도의 제목과 전례일 이름 대조. */
function sameName(/** @type {string | null | undefined} */ a, /** @type {string | null | undefined} */ b) {
  return !!a && !!b && shortName(a) === shortName(b);
}

/**
 * `?collect=` 는 본기도 목록의 몇 번째인가(1부터 — `?set=` 과 같은 규칙). 종전에는 `collect_no` 였는데, 한 전례일에
 * 서로 다른 레코드 둘이 모두 `collect_no: 1` 인 날(사계재 금요일 성직후보자 · 수도자, 5.1)에 둘째에 닿을 수 없었다
 * (자체 리뷰 2026-10-13). 범위 밖이면 첫 대체안.
 */
function pickCollect(/** @type {CollectOption[]} */ options, /** @type {number | null} */ param) {
  if (!options.length) return -1;
  if (param && param >= 1 && param <= options.length) return param - 1;
  return 0;
}

/**
 * 본기도 대체안의 이름 — 「본기도 N」. 번호가 겹치면(데이터에 없는 경우다) 위치로 매긴다. 번호가 겹치던 5.1과 사계재 금요일은
 * 전례독서 목록의 줄로 고른다(2026-11-05, 줄에서 고르므로 번호를 그리지 않는다).
 * @param {CollectOption[]} options @returns {string[]}
 */
function collectLabels(options) {
  const nos = options.map((o) => o.collect_no);
  const distinct = new Set(nos).size === nos.length;
  return options.map((o, i) => `본기도 ${distinct ? o.collect_no : i + 1}`);
}

/**
 * 독서 세트와 본기도가 같은 제목으로 1:1 짝지어지는 날 — 세트마다 짝 본기도의 위치, 아니면 null. 그런 날은
 * 전례독서 목록의 한 줄로 둘을 함께 고른다 — 「대안 독서와 본기도가 교차해서 쓰이는 경우(대안 독서는 사도 축일, 본기도는 노동자의 날)는 없다」
 * (사용자 결정 2026-10-13). 실데이터에서는 5.1(사도 성 필립보와 성 야고보 ∧ 노동자의 날)과 사계재 금요일 넷(성직후보자 ∧
 * 수도자)뿐이다(2025~2028 전수 — lectionary.data.test.js). 「또는」 독서 1 · 2 와 본기도 1 · 2 · 3 처럼 제목으로 갈리지
 * 않는 대안은 짝이 아니라 따로 고른다(Copilot 리뷰 1회차 — 독립된 축).
 * @param {ReadingOption[]} options @param {CollectOption[]} collects @returns {number[] | null}
 */
function linkCollects(options, collects) {
  if (options.length < 2 || options.length !== collects.length) return null;
  if (new Set(options.map((o) => shortName(o.group.title || ""))).size !== options.length) return null;
  /** @type {number[]} */
  const out = [];
  for (const o of options) {
    const j = collects.findIndex((c, k) => !out.includes(k) && sameName(c.title, o.group.title));
    if (j < 0) return null;
    out.push(j);
  }
  return out;
}

/**
 * 제목과 전례독서 목록에 보이는 이름 — 사계재는 표의 이름(「동계재」)이 아니라 그날 본문의 제목이다(「수도자의 성소를 위한 동계재」).
 * 세트가 제목으로 갈리는 날(5.1)은 그 세트의 제목이다(사용자 결정 2026-11-05). 그 밖과 본문이 없는 때는 전례일 이름이다.
 * @param {Candidate} c @param {ReadingGroup | null} group @param {boolean} linked  세트와 본기도가 짝지어졌는가(`linkCollects`)
 */
function choiceNameOf(c, group, linked) {
  return (linked || isEmber(c.observance)) && group && group.title ? group.title : String(c.observance.name || "");
}

/** 고른 본기도의 송영 코드 — 코드가 없으면 A(ADR-036 §3 기본). @returns {"A" | "B" | "C"} */
function endingCodeOf(/** @type {CollectOption | null | undefined} */ last) {
  const e = last && last.ending;
  return e === "A" || e === "B" || e === "C" ? e : "A";
}

// 헤더 색(`headerColors`)은 검색 결과의 색 점과 함께 쓰므로 엔진에 있다(ADR-044 §1, 코드 리뷰 2026-11-16).

/**
 * 전날 · 다음날 링크 — 교회력을 계산하는 날짜(엔진 `isComputableDate` — 1583~9999) 밖이면 null 이라 단추가 자리만 남는다
 * (캘린더의 이전 · 다음 달과 같다). 범위 끝에서 누르면 「계산할 수 없는 날짜」 화면이었고, 다시 그린 뒤 포커스를 돌려줄
 * 같은 단추도 「오늘」도 없었다.
 * 아침기도와 저녁기도 탭에서는 옮겨도 같은 탭이다(ADR-060 §1).
 * 아침기도와 저녁기도 탭은 `form`의 형식으로 간다. 그 형식은 보던 형식이 아니라 설정의 형식이다(ADR-059 §1, ADR-086 §2). 낮기도와 밤기도는 그 탭으로 간다(ADR-071 §1, ADR-068 §1).
 * 감사성찬례 탭(`office`가 null)은 `form`이 감사성찬례 설정의 형식이다. 예식문(`rite`)이면 `?rite=1`이고, 보던 형식과 고른 값은 넘기지 않는다(ADR-086 §2).
 * @param {string} date @param {number} n @param {"morning" | "midday" | "evening" | "compline" | null} [office] @param {OfficeForm} [form]
 * @returns {string | null}
 */
function stepHref(date, n, office = null, form = "readings") {
  const d = addDays(date, n);
  return d && isComputableDate(d) ? `/lectionary/${d}${office ? officeQuery(office, form) : eucharistTabQuery(form)}` : null;
}

/**
 * 감사성찬례 탭을 새로 여는 링크의 쿼리(ADR-086 §1, §2). 감사성찬례 설정이 예식문 전체(`rite`)이면 `?rite=1`이고, 아니면 빈 문자열이다. 고른 값은 적지
 * 않아 처음 값으로 연다.
 * @param {OfficeForm} form @returns {string}
 */
function eucharistTabQuery(form) {
  return form === "rite" ? "?rite=1" : "";
}

/**
 * 앱 안에서 감사성찬례 탭으로 가는 날짜 주소(`/lectionary`, `/lectionary/<날짜>`)에 그날의 설정 형식을 싣는다(ADR-086 §1, ADR-093 §6). 주소의
 * 날짜가 주일이나 성탄대축일이면 `form`과 상관없이 예식문이다. 예식문 전체(`rite`)이면
 * `withPick`의 키 차례로 `rite=1`을 적는다. 보조 주소(`/lectionary/d/…`)와 다른 화면의 주소는 그대로다. 검색 결과가 쓰는 같은 이름의 도우미
 * (search.js `withEucharistForm`)와 같은 결과를 낸다. search.js는 처음 불러오는 모듈이라 이 화면 모듈을 불러오지 않는다(두 도우미를 둔다, 2026-12-16).
 * 두 결과가 같은지는 tests/unit/lectionary.test.js가 본다.
 * @param {string} href @param {EucharistBody} form @returns {string}
 */
function withEucharistForm(href, form) {
  const date = /^\/lectionary(?:\/(\d{4})-(\d{2})-(\d{2}))?(?:\?|$)/.exec(href);
  if (!date) return href;
  // 주소의 날짜가 주일이나 성탄대축일이면 설정과 상관없이 예식문이다(ADR-093 §6, storage.js `isRiteAlwaysDay`와 같은 규칙). 날짜가 없는 주소(오늘)는
  // 부르는 쪽이 그날의 형식(`loadEucharistBodyOn`)을 넘긴다
  const always = !!date[1] && ((date[2] === "12" && date[3] === "25") || new Date(Date.UTC(+date[1], +date[2] - 1, +date[3])).getUTCDay() === 0);
  if (form !== "rite" && !always) return href;
  const at = href.indexOf("?");
  return at < 0 ? `${href}${withPick("", "rite", "1")}` : `${href.slice(0, at)}${withPick(href.slice(at), "rite", "1")}`;
}

/**
 * 그릴 형식과, 이 기록이 설정을 따라 연 기록인지(ADR-059 §1, ADR-086 §1). `prev`는 이 기록의 `history.state`이고 `key`는 그 안의 이름이다
 * (`officeBody`, `eucharistBody`). 값이 그때의 설정이면 설정을 따라 연 기록이고, null이면 받은 링크나 그날의 스위치로 정한 기록이다.
 * - 처음 그리는 기록(`key`가 없다)은 주소의 형식이 지금 설정과 같을 때만 설정을 따라 연 기록이다. 앱 안의 링크는 설정의 형식을 싣는다.
 * - 설정을 따라 연 기록(값이 주소의 형식과 같다)은 설정이 바뀌었으면 새 설정의 형식으로 그리고, 새 설정을 적는다.
 * - 그 밖(null, 주소를 손으로 고친 기록)은 주소의 형식이고 null이다. 나중에 설정이 그 형식과 같아져도 설정을 따라 연 기록이 되지 않는다.
 * @template {string} F
 * @param {Record<string, unknown>} prev @param {string} key @param {F} urlForm  주소의 형식 @param {F} setting  지금 설정의 형식
 * @returns {{ form: F, followed: F | null }}
 */
function followSetting(prev, key, urlForm, setting) {
  const was = prev[key];
  const follows = was === urlForm;
  const form = follows ? setting : urlForm;
  const followed = Object.hasOwn(prev, key) ? (follows ? setting : null) : urlForm === setting ? setting : null;
  return { form, followed };
}

/**
 * 감사성찬례 탭의 날짜 이동 링크를 그날의 설정 형식으로 고쳐 쓴 화면 모델(ADR-086 §2, ADR-093 §6). 화면 모델(`buildLectionaryModel`)은 설정을 읽지
 * 않아 독서만의 링크이고, 그리기 전에 이것을 거친다. 옮겨 갈 날마다 형식을 묻는다(`formOn`). 주일과 성탄대축일은 설정이 꺼져 있어도 예식문이다.
 * @param {LectionaryModel} m @param {(date: string) => OfficeForm} formOn  그날의 설정 형식(`loadEucharistBodyOn`) @returns {LectionaryModel}
 */
function withEucharistSteps(m, formOn) {
  /** @param {-1 | 1} n */
  const step = (n) => {
    const d = addDays(m.date, n);
    return d && formOn(d) === "rite" ? stepHref(m.date, n, null, "rite") : n < 0 ? m.hrefs.prev : m.hrefs.next;
  };
  return { ...m, hrefs: { ...m.hrefs, prev: step(-1), next: step(1) } };
}

/**
 * 성무일과 탭의 쿼리(ADR-060 §1, ADR-059 §1). 예식문은 `rite=1`, 요일별 송가는 거기에 `canticles=1`이다. 낮기도와 밤기도는 늘 예식문이라 형식을
 * 적지 않는다(ADR-071 §1, ADR-068 §1). 감사성찬례 탭(null)은 빈 문자열이다.
 * @param {"morning" | "midday" | "evening" | "compline" | null} office @param {OfficeForm} [form] @returns {string}
 */
function officeQuery(office, form = "readings") {
  if (office === "midday" || office === "compline") return `?office=${office}`;
  return office ? `?office=${office}${form === "readings" ? "" : "&rite=1"}${form === "weekly" ? "&canticles=1" : ""}` : "";
}

/**
 * 아침기도나 저녁기도 탭의 그날 스위치가 바꿔 쓰는 쿼리(ADR-086 §2, ADR-059 §1, 이슈 #1293). 탭과 형식은 `officeQuery`로 앞에 적고, 나머지는 차례
 * 그대로 뒤에 남긴다. 독서만(`readings`)으로 끄면 예식문에서만 읽는 값(`invitatory`, `collect`)도 뺀다. 「또는」의 칸에서 고른 것(`psalm` 등)은 두
 * 형식이 함께 쓰므로 남는다. 값의 차례는 화면이 그리며 고쳐 쓴다.
 * @param {string} search `location.search` @param {"morning" | "evening"} office @param {OfficeForm} form  바꿀 형식 @returns {string}
 */
function officeSwitchSearch(search, office, form) {
  // Same filtering as `otherQuery`, which sits outside this block: the unit tests load only LECTIONARY_MODEL
  const drop = ["office", "rite", "canticles", ...(form === "readings" ? ["invitatory", "collect"] : [])];
  const rest = [...new URLSearchParams(search)].filter(([k]) => !drop.includes(k));
  return `${officeQuery(office, form)}${rest.length ? `&${new URLSearchParams(rest).toString()}` : ""}`;
}

/**
 * 탭의 링크(ADR-060 §1). `path`는 그날의 전례독서 주소이고 오늘은 날짜 없이 `/lectionary`다. 감사성찬례는 그 주소 그대로라 이미 공유된 주소가
 * 감사성찬례를 연다. 탭을 바꾸면 감사성찬례 탭에서 고른 전례일과 독서 세트는 주소에 남기지 않고, 뒤로 가기가 그 화면으로 돌아간다.
 * 고른 탭은 `here`(이 화면의 주소, 고른 전례일과 독서 세트가 든 쿼리까지)로 가서, 다시 눌러도 고른 것이 그대로다.
 * 아침기도와 저녁기도 탭은 `form`의 형식으로 연다(ADR-059 §1). 어느 탭에서든 설정의 형식이다. 그날의 스위치로 바꾼 형식은 그날 그 탭에만 쓴다
 * (ADR-086 §2). `fixed`에 든 낮기도와 밤기도를 기도하는 때의 차례로 둔다. 낮기도는 아침기도와 저녁기도 사이, 밤기도는 끝이다(ADR-071 §1,
 * ADR-068 §1).
 * @param {string} path @param {"morning" | "midday" | "evening" | "compline" | null} active @param {string | null} [here]  없으면 고른 탭의 기본 주소다
 * 감사성찬례 탭은 고른 탭이 아니면 `eucharistForm`(감사성찬례 설정의 형식)으로 열고, 고른 형식과 값은 넘기지 않는다(ADR-086 §1).
 * @param {OfficeForm} [form] @param {ReadonlyArray<FixedRiteTab>} [fixed]  보이는 낮기도와 밤기도 탭(`showsFixed`)
 * @param {OfficeForm} [eucharistForm]  설정 「전례/예식문 보기」의 형식(`loadOfficeBody`)
 * @returns {LectionaryTab[]}
 */
function lectionaryTabs(path, active, here = null, form = "readings", fixed = [], eucharistForm = "readings") {
  const chosen = here ?? `${path}${officeQuery(active, form)}`;
  /** @type {Array<"morning" | "midday" | "evening" | "compline">} */
  const offices = /** @type {const} */ (["morning", "midday", "evening", "compline"])
    .filter((key) => (key !== "midday" && key !== "compline") || fixed.includes(key));
  return [
    { key: "eucharist", name: EUCHARIST_NAME, href: active === null ? chosen : `${path}${eucharistTabQuery(eucharistForm)}`, active: active === null },
    ...offices.map((key) => ({
      key, name: OFFICE_NAME[key], href: active === key ? chosen : `${path}${officeQuery(key, form)}`, active: active === key,
    })),
  ];
}

/**
 * 아침기도나 저녁기도 탭의 모델(ADR-060 §1). 머리는 그날의 이름과 전례색, 성무일과의 해다(ADR-057 §3). 이름과 색은 소속교회와 세례명을 넣지 않은
 * 그날의 기본 독서의 것이다(`day`). 12월 25일의 이름은 감사성찬례(성탄 낮)가 아니라 축일의 이름 「성탄대축일」이다(`dayTitleOf`, ADR-083 §3). 해는 그 기도에 쓴 줄의 해이고, 해가 정해지지 않은 줄(주요축일, 12월 26-28일, 부활주일, 전일과 전야)에는 없다.
 * 아침과 저녁이 탭으로 나뉘어, 아침은 해 1의 줄이고 저녁은 성탄 전일인 12월 24일도 탭마다 제 줄의 해를 보인다. 저녁이 전일이나 전야의 줄이면 그
 * 이름을 적는다. 그날의 줄과 다른 독서가 나오는 까닭을 알리려는 것이다. 날짜 이동과 「오늘」은 같은 탭으로 간다.
 * 낮기도와 밤기도(ADR-071 §1, ADR-068 §1)는 독서 표를 쓰지 않아 머리가 그날의 이름과 전례색뿐이고(해와 전야의 이름이 없다), 표를 받지 못했어도
 * 실패가 아니다. 늘 예식문이다.
 * @param {LectionaryModel} day  그날의 기본 독서의 모델(전례일도 독서 세트도 고르지 않은 것)
 * @param {"morning" | "midday" | "evening" | "compline"} tab
 * @param {OfficeDay | null} office  그날의 아침기도와 저녁기도. 성무일과 독서 표를 받지 못했으면 null
 * @param {boolean} loaded  성무일과 독서 표를 받았는가
 * @param {OfficeForm} [form]  보이는 형식(ADR-059 §1). 독서만이 아니면 예식문이다
 * @param {OfficeForm} [stepForm]  날짜 이동(‹ ›)이 여는 형식. 아침기도와 저녁기도 탭은 설정의 형식이다(`settingForm`, ADR-086 §2)
 * @returns {OfficeTabModel}
 */
function buildOfficeTabModel(day, tab, office, loaded, form = "readings", stepForm = form) {
  const fixed = tab === "midday" || tab === "compline";
  const prayer = office && !fixed ? office[tab] : null;
  const row = prayer ? prayer.row : null;
  return {
    date: day.date, tab, dayName: dayTitleOf(day),
    colors: day.colors, colorAlt: day.colorAlt, ownColor: day.ownColor, colorsOr: day.colorsOr,
    cycle: row && row.cycle ? OFFICE_CYCLE_LABEL[row.cycle] : null,
    eveName: row && row.eve ? row.title : null,
    loaded: fixed || loaded,
    readings: prayer ? prayer.readings : [],
    rite: fixed || form !== "readings",
    hrefs: { prev: stepHref(day.date, -1, tab, stepForm), next: stepHref(day.date, 1, tab, stepForm), today: LECTIONARY_TODAY_BY_TIME },
  };
}

/**
 * 성무일과 칸에서 생략할 수 있는 절의 판정(데이터 `refs[].optional`, ADR-042 §3). 절 구간(「8-13」)이면 그 절들이고, 시편이 아닌 칸의 「all」은 그 조각
 * 전체다(「마태 (1:1-17)3:1-6」의 1장). 생략할 수 있는 시편 한 편(「[133]」)은 절마다 묶지 않고 시편 제목에 적는다(`officePsalmHeads`). 생략할 수 있는
 * 절이 없으면 null이다.
 * @param {OfficeReading | NonNullable<OfficeReading["or"]>[number]} reading @param {string} slot
 * @returns {((chapter: number, n: number) => boolean) | null}
 */
function officeOptionalTest(reading, slot) {
  const marks = (reading.refs || []).filter((r) => r.optional && !(slot === "psalm" && r.optional === "all"));
  if (!marks.length) return null;
  return (chapter, n) => marks.some((r) => r.chapter === chapter && specCoversVerse(r.optional === "all" ? r.verseSpec : String(r.optional), n));
}

/**
 * 시편 칸에서 시편마다 다는 제목(「시편 131」)과 생략할 수 있는 시편의 표시. 칸의 조각(`refs`)마다 하나다. 시편이 하나뿐이고 생략할 수 있는 시편이
 * 아니면 칸의 표기(「시편 100」)가 곧 제목이라 달지 않는다(null). 절은 칸의 표기에 있으므로 제목에는 적지 않는다.
 * @param {OfficeReading | NonNullable<OfficeReading["or"]>[number]} reading @param {string} slot
 * @returns {Array<{ text: string, optional: boolean }> | null}
 */
function officePsalmHeads(reading, slot) {
  const refs = reading.refs || [];
  if (slot !== "psalm" || reading.bookId !== "lps") return null;
  if (new Set(refs.map((r) => r.chapter)).size < 2 && !refs.some((r) => r.optional === "all")) return null;
  return refs.map((r) => ({ text: `시편 ${r.chapter}`, optional: r.optional === "all" }));
}

/**
 * 상태 → URL. 기본값과 같은 키는 쓰지 않아 「/lectionary/2026-04-05」가 그날의 초기 화면이다 — 다만 **트랙은 트랙이 있는
 * 날이면 언제나 적는다**(`defaults.track` 은 null): 기본 트랙이 보는 사람의 기억(마지막 선택)에 달려 있어, 빼면 같은 주소가
 * 사람마다 · 기억이 바뀐 뒤마다 다른 화면이 된다(공유 링크 · 뒤로 가기 — 자체 리뷰 2026-10-13). 기억에서 온 트랙은
 * 렌더할 때 지금 주소에 적어 둔다(`renderLectionaryView` — `withTrack`).
 * 감사성찬례 예식문(`state.rite`)이면 그 뒤에 `rite=1`과 고른 값(`eucharistQuery`)을 적는다. 같은 날 안에서 전례일, 독서 카드, 본기도 번호를 바꿔도
 * 예식문과 고른 형식이 남는다(ADR-086 §2).
 * @param {string} date @param {LectionaryQuery} state @param {{ obs: string | null, track: 1 | 2 | null }} defaults
 */
function hrefFor(date, state, defaults) {
  const q = new URLSearchParams();
  if (state.obs && state.obs !== defaults.obs) q.set("obs", state.obs);
  if (state.track && state.track !== defaults.track) q.set("track", String(state.track));
  if (state.set && state.set !== 1) q.set("set", String(state.set));
  if (state.collect && state.collect !== 1) q.set("collect", String(state.collect));
  const s = q.toString() + (state.rite ? `&rite=1${eucharistQuery(state.eucharistPicks ?? {})}` : "");
  return `/lectionary/${date}${s ? "?" + s.replace(/^&/, "") : ""}`;
}

/**
 * 감사성찬례 예식문에서 고르는 값의 이름(ADR-086 §1). 주소에는 이 차례로 적는다. routing.js `parsePath`가 읽는 이름과 같다.
 * @type {ReadonlyArray<import("../types.js").EucharistPickParam>}
 */
// 기원송가(`kyrie`)와 2형식의 거룩하시다(`sanctus`), 인쇄된 기본 글이 있는 특정문의 번호(`exhort`, `peace`, `offertory`, `postcomm`, `blessing`)는
// 2026-12-16에 칩을 없애 읽지 않는다(ADR-086 §1, §3, §5)
const EUCHARIST_PICK_PARAMS = Object.freeze(/** @type {const} */ (["form", "creed", "intercession", "ep", "acclamation", "decalogue",
  "veneration", "litany", "vigil", "alleluia", "preface"]));

/**
 * 감사성찬례 예식문에서 고른 값의 쿼리 꼬리(`&form=2&ep=3`). 이름은 `EUCHARIST_PICK_PARAMS`의 차례이고, 값이 없거나 0이면 적지 않는다. 처음 값은
 * 날마다 달라(기원송가, 2형식의 성찬기도) 부르는 쪽이 빼고 넘긴다. 1형식은 늘 처음 값이라 여기서도 뺀다.
 * @param {import("../types.js").EucharistPicks} picks @returns {string}
 */
function eucharistQuery(picks) {
  return EUCHARIST_PICK_PARAMS.map((k) => {
    const v = picks[k];
    return v && !(k === "form" && v === 1) ? `&${k}=${v}` : "";
  }).join("");
}

/**
 * 감사성찬례 예식문의 고르는 값의 이름인가(`EUCHARIST_PICK_PARAMS`). 예식문 블록의 칩은 성무일과의 이름(`RitePickParam`)도 받는다.
 * @param {string} param @returns {param is import("../types.js").EucharistPickParam}
 */
function isEucharistPick(param) {
  return /** @type {ReadonlyArray<string>} */ (EUCHARIST_PICK_PARAMS).includes(param);
}

/**
 * 칩 `b`에서 `k`째(0부터)를 고르면 주소에 적는 값. `values`가 있으면 그 값이고(2형식의 성찬기도는 양식 번호, 「하지 않음」은 0), 없으면 차례 + 1이다.
 * 그날의 처음 값인 칩(`initial`)이면 null이라 적지 않는다(ADR-086 §1).
 * @param {Extract<RiteBlock, { kind: "choice" }>} b @param {number} k @returns {number | null}
 */
function eucharistPickValue(b, k) {
  if (k === (b.initial ?? 0)) return null;
  const v = b.values ? b.values[k] : k + 1;
  return v ?? null;
}

/**
 * 그린 예식문에서 고른 값(주소에 적을 것). 블록에 있는 감사성찬례 칩마다 고른 칩의 값이고(`eucharistPickValue`), 처음 값은 적지 않는다. 주소의 값이
 * 범위 밖이었거나 블록에 없는 칩의 값(다른 형식이나 다른 성찬기도에서 고른 것)은 남지 않는다.
 * @param {RiteBlock[]} blocks @returns {import("../types.js").EucharistPicks}
 */
function eucharistPicksOf(blocks) {
  /** @type {import("../types.js").EucharistPicks} */
  const out = {};
  for (const b of blocks) {
    if (b.kind !== "choice" || !isEucharistPick(b.param)) continue;
    const v = eucharistPickValue(b, b.selected);
    if (v) out[b.param] = v;
  }
  return out;
}

/**
 * 예식문의 칩 하나를 누른 뒤의 고른 값. 다른 칩에서 고른 것은 이어 간다. 형식 칩은 예식문을 통째로 바꾸므로 다른 고른 값을 모두 버린다(1형식과
 * 2형식은 칩이 다르다).
 * @param {import("../types.js").EucharistPicks} picks  지금 고른 값(`eucharistPicksOf`)
 * @param {Extract<RiteBlock, { kind: "choice" }>} b @param {number} k
 * @returns {import("../types.js").EucharistPicks}
 */
function eucharistPickAfter(picks, b, k) {
  if (!isEucharistPick(b.param)) return picks;
  const v = eucharistPickValue(b, k);
  if (b.param === "form") return v ? { form: v } : {};
  /** @type {import("../types.js").EucharistPicks} */
  const next = { ...picks };
  if (v) next[b.param] = v;
  else delete next[b.param];
  return next;
}

/**
 * 쿼리의 감사성찬례 고른 값을 `picks`로 바꾸고 `rite=1`을 적은 문자열. 키의 차례는 `withPick`과 같고, 이 화면이 쓰지 않는 쿼리는 뒤에 남는다.
 * @param {string} search `location.search` @param {import("../types.js").EucharistPicks} picks @returns {string}
 */
function withEucharistPicks(search, picks) {
  const q = new URLSearchParams(search);
  for (const k of EUCHARIST_PICK_PARAMS) q.delete(k);
  for (const [k, v] of new URLSearchParams(eucharistQuery(picks).slice(1))) q.set(k, v);
  const s = q.toString();
  return withPick(s ? `?${s}` : "", "rite", "1");
}

/**
 * 쿼리에 고르는 값 하나(`obs`, `track` 등)를 적은 문자열. `hrefFor`와 같은 키 순서(`obs`, `track`, `set`, `collect`, 감사성찬례 예식문의 `rite`와
 * 고른 값)를 지켜 같은 상태가 같은 주소가 되게 하고, 이 화면이 쓰지 않는 쿼리(캠페인 표지 등)는 차례 그대로 뒤에 남긴다.
 * @param {string} search `location.search` @param {"obs" | "track" | "rite"} key @param {string} value @returns {string}
 */
function withPick(search, key, value) {
  const cur = new URLSearchParams(search);
  const q = new URLSearchParams();
  for (const k of ["obs", "track", "set", "collect", "rite", ...EUCHARIST_PICK_PARAMS]) {
    const v = k === key ? value : cur.get(k);
    if (v) q.set(k, v);
  }
  for (const [k, v] of cur) if (!q.has(k)) q.append(k, v);
  const s = q.toString();
  return s ? `?${s}` : "";
}

/** 쿼리에 고른 전례일을 적은 문자열(`withPick`). 해 진 뒤 시각으로 고른 저녁 전례를 주소에 적는다(ADR-074 §5). @param {string} search @param {string} obs */
function withObs(search, obs) {
  return withPick(search, "obs", obs);
}

/**
 * 그날의 저녁 전례(교회력 계산이 후보에 「저녁」으로 싣는 전례일, 설계서 R-6.1-evening)의 식별자. 지금은 성 토요일의 부활밤이다. 날짜를
 * 따로 적지 않고 교회력 계산을 따른다(ADR-074 §5). 없으면 `null`.
 * @param {Candidate[]} candidates @returns {string | null}
 */
function eveningLiturgyId(candidates) {
  return candidates.find((c) => c.evening)?.observance.id ?? null;
}

/**
 * 시각으로 여는 성탄 감사성찬례(ADR-083 §2). 시각으로 연 화면이 그날 그 시간이면 설정 「성무일과」와 상관없이 감사성찬례 탭을 그 전례로 연다.
 * 성탄 밤은 성탄일 0시에 시작하는 것이 원칙이라 0시부터 5시 전까지(시각표의 밤기도 시간), 성탄 새벽은 동틀 녘이라 7시부터 10시 전까지다
 * (아침기도를 대신한다). 5시부터 7시 전은 아침기도이고, 10시부터는 그날의 감사성찬례(성탄 낮)다. `monthDay`는 정의 표의 날짜(12.25)다.
 * 시각표에 든 날에만 탭을 고르기 전에 교회력 자료를 기다리려고 둔다. `from`과 `to`는 자정부터의 분이다.
 * @type {ReadonlyArray<Readonly<{ id: string, monthDay: string, from: number, to: number }>>}
 */
const TIMED_EUCHARISTS = Object.freeze([
  Object.freeze({ id: "d1225-성탄-밤", monthDay: "12-25", from: 0, to: 5 * 60 }),
  Object.freeze({ id: "d1225-성탄-새벽", monthDay: "12-25", from: 7 * 60, to: 10 * 60 }),
]);

/**
 * 시각으로 연 화면이 감사성찬례 탭에서 먼저 고르는 전례일(ADR-074 §5, ADR-083 §2). 해 질 때부터 자정 전이면 그날의 저녁 전례(부활밤),
 * 아니면 그 시각의 성탄 감사성찬례(`TIMED_EUCHARISTS`) 가운데 그날 지키는 것이다. 없으면 `null`이라 시각표대로 연다.
 * @param {Candidate[]} candidates @param {number} minutes  기기 시각(자정부터의 분) @param {number} eveningStart  저녁기도를 여는 시각(`officeTabAt`과 같다)
 * @returns {string | null}
 */
function timedLiturgyId(candidates, minutes, eveningStart) {
  if (minutes >= eveningStart) return eveningLiturgyId(candidates);
  const timed = TIMED_EUCHARISTS.find((t) => minutes >= t.from && minutes < t.to);
  return timed && candidates.some((c) => c.observance.id === timed.id && c.status === "proper") ? timed.id : null;
}

/**
 * 시각으로 탭을 고르는 표에서 그 시각이 든 칸(시간대)이 시작하는 분(ADR-084 §3). 같은 날 두 시각의 시작이 같으면 같은 시간대다. 칸은 `officeTabAt`이
 * 고르는 탭이 바뀌는 때와 그날 시각으로 여는 성탄 감사성찬례(`TIMED_EUCHARISTS`)의 처음과 끝에서 나뉜다. 그래서 「예식문 전체」의 10시대 감사성찬례와
 * 14시부터의 감사성찬례, 자정부터의 밤기도와 21시부터의 밤기도는 탭이 같아도 다른 칸이다. 성 토요일의 저녁 전례(ADR-074 §5)는 해 질 때 시작해 이미
 * 칸의 경계다.
 * @param {number} minutes  기기 시각(자정부터의 분) @param {boolean} rite  설정 「성무일과」가 예식문 전체인가
 * @param {number} eveningStart  저녁기도를 여는 시각(`officeTabAt`과 같다) @param {string} monthDay  그날의 "MM-DD"
 * @returns {number}
 */
function slotStartAt(minutes, rite, eveningStart, monthDay) {
  const starts = [0, 10 * 60, eveningStart];
  if (rite) starts.push(5 * 60, 11 * 60, 14 * 60, 21 * 60);
  for (const t of TIMED_EUCHARISTS) if (t.monthDay === monthDay) starts.push(t.from, t.to);
  return Math.max(...starts.filter((s) => s <= minutes));
}

/**
 * 장이 실은 차례에서 제 번호의 자리에 있는 절(ADR-003의 「물리적 장 순서」): 번호가 줄지 않고 이어지는 가장 긴 줄기다. 나머지는 번역이 자리를
 * 옮겨 실은 절이다. 줄기가 여럿이면(아모 5장의 6, 9, 8, 7, 10은 9, 8, 7 가운데 어느 것도 된다) 고른 절이 많은 쪽이다. 다른 장에서 옮겨 실린
 * 절은 줄기에 들지 않는다.
 * @param {ReadonlyArray<import("../types.js").BibleVerse>} all @param {(i: number) => boolean} isPicked
 * @returns {Set<number>} `all`의 차례
 */
function versesInPlace(all, isPicked) {
  const at = (/** @type {number} */ i) => all[i].number + (all[i].part ? /** @type {string} */ (all[i].part).charCodeAt(0) / 1000 : 0);
  /** @type {number[]} */
  const best = [];
  /** @type {number[]} */
  const before = [];
  let last = -1;
  all.forEach((v, i) => {
    best[i] = 0;
    before[i] = -1;
    if (v.chapter_ref != null) return;
    for (let k = 0; k < i; k++) if (best[k] > best[i] && at(k) <= at(i)) { best[i] = best[k]; before[i] = k; }
    best[i] += isPicked(i) ? 1.001 : 1;
    if (last < 0 || best[i] > best[last]) last = i;
  });
  /** @type {Set<number>} */
  const place = new Set();
  for (let i = last; i >= 0; i = before[i]) place.add(i);
  return place;
}

/**
 * 구간 하나(「15-21」)에서 그릴 절 — 장이 실은 차례로 그 구간을 이어 읽는 것과 같게 한다(ADR-038 §3 「독서 렌더」, 사용자 결정 2026-12-27).
 * - 구간의 절 사이에 옮겨 실린 절도 그 자리에 싣는다: 이사 40:12-23의 19절 뒤 41:6-7, 예레 15:15-21의 19절 뒤 12절.
 * - 구간의 절이라도 구간 밖의 절을 사이에 두고 떨어져 실린 절은 뺀다: 욥 31:24-40의 38, 39, 40ㄱ은 8절 뒤에 실려 31:1-23의 글이다.
 * @param {ReadonlyArray<import("../types.js").BibleVerse>} all @param {number[]} picked  구간이 덮는 절의 차례(`all`), 오름차순
 * @returns {number[]}
 */
function printedRange(all, picked) {
  if (picked.length < 2) return picked;
  const own = new Set(picked);
  const place = versesInPlace(all, (i) => own.has(i));
  /** @type {number[][]} */
  const groups = [[picked[0]]];
  for (let k = 1; k < picked.length; k++) {
    let split = false;
    for (let i = picked[k - 1] + 1; i < picked[k] && !split; i++) split = place.has(i);
    if (split) groups.push([picked[k]]);
    else groups[groups.length - 1].push(picked[k]);
  }
  const lowest = (/** @type {number[]} */ g) => Math.min(...g.map((i) => all[i].number));
  const [main] = groups.sort((a, b) => b.length - a.length || lowest(a) - lowest(b));
  return Array.from({ length: main[main.length - 1] - main[0] + 1 }, (_, i) => main[0] + i);
}

/**
 * 장 JSON 에서 `verseSpec` 이 덮는 절만 — 병합 절(`range_end`)은 범위 안 어느 번호든 걸리면 포함.
 * 인스턴스 키는 **장 전체**에서 계산해 발췌에서도 같은 절이 같은 id 를 받게 한다(ADR-035 개정 2026-07-27).
 *
 * 번호만으로 고르면 안 되는 절 둘(2026-10-13 자체 리뷰):
 * - **번역이 자리를 옮겨 실은 절**(이사 40의 19절 뒤 41:6-7, 예레 15의 19절 뒤 12절)은 성서 본문 화면의 차례를 따른다(`printedRange`). 다른 장에서
 *   옮겨 실린 절(`chapter_ref`)의 번호는 이 장의 번호가 아니다 — 「이사 40:1-11」이 41:6-7을 달고 있었다.
 * - **번호 체계가 둘인 장**(다니 3 — 그리스어 추가 본문 `lxx_only` 24~90 ∧ 히브리 뒷부분 24~33 · `alt_ref` 91~100).
 *   spec 이 그리스어에만 있는 번호(히브리 최대 번호보다 큰 `lxx_only` 번호)를 덮으면 그리스어 체계 — `lxx_only` 는
 *   제 번호로, 히브리 절은 `alt_ref`(불가타 번호)로 고른다. 아니면 히브리 체계 — `lxx_only` 를 뺀다. 「다니 3:25, 34-43」
 *   (사순 3주 화)은 아자리야의 기도, 「다니 3:14-20, 24-25, 28」(사순 5주 수)은 히브리 본문이다 — 로마 성서정과의
 *   Dn 3:25, 34-43 · Dn 3:14-20, 91-92, 95 와 같고, RCL(NRSV 번호) 계열 독서표 — 잉글랜드 CW 「Song of the Three 2, 11-20」 ·
 *   「Dan 3.14-20, 24-25, 28」 — 와도 같은 본문이라 이 규칙으로 완결이다(사용자 결정 2026-10-13; 새 다니 3 참조는
 *   lectionary.data.test.js 가 막는다). 에스델의 `alt_ref`(추가 본문 하위 절 — 미결39)는 `lxx_only` 가
 *   없는 장이라 이 규칙에 걸리지 않는다.
 * @param {BibleChapter} chapter @param {string} verseSpec
 * @returns {{ verses: import("../types.js").BibleVerse[], keys: string[] }}
 */
function selectVerses(chapter, verseSpec) {
  const all = chapter.verses || [];
  const keys = verseInstanceKeys(all);
  const hasLxx = all.some((v) => v.lxx_only);
  const hebrewMax = hasLxx ? all.reduce((mx, v) => (v.lxx_only ? mx : Math.max(mx, v.range_end || v.number)), 0) : 0;
  const greek = hasLxx && all.some((v) => v.lxx_only && v.number > hebrewMax && specCoversVerse(verseSpec, v.number));
  /** @param {string} spec @returns {number[]} */
  const covered = (spec) => all.flatMap((v, i) => {
    if (v.chapter_ref != null) return [];
    if (v.lxx_only && !greek) return [];
    const start = greek && !v.lxx_only && v.alt_ref != null ? v.alt_ref : v.number;
    const end = start === v.number && v.range_end != null ? v.range_end : start;
    for (let x = start; x <= end; x++) if (specCoversVerse(spec, x)) return [i];
    return [];
  });
  // 자리를 옮겨 실은 절이 없는 장(대부분)과 번호 체계가 둘인 장은 번호로 고른 그대로다
  const moved = !hasLxx && all.some((v, i) => v.chapter_ref != null || (i > 0 && v.number < all[i - 1].number));
  const at = !moved ? covered(verseSpec) : verseSpec === "all" ? all.map((_, i) => i)
    : [...new Set(verseSpec.split(",").flatMap((range) => printedRange(all, covered(range))))].sort((x, y) => x - y);
  return { verses: at.map((i) => all[i]), keys: at.map((i) => keys[i]) };
}

/**
 * 슬롯의 ref 들 → ref 마다 그릴 절. 같은 장의 ref 둘이 겹치면 한 번만 그리되, 중복 키는 **장 + 절 인스턴스**다 —
 * 인스턴스 키(`verseInstanceKeys`)는 장 안에서만 유일해서 「요나 1:1-2:2」처럼 장을 넘는 독서(실데이터 32건 —
 * 시편 42, 43 · 창세 6:9-22, 7:24, 8:14-19 …)에서 2장 1절이 1장 1절과 같은 키로 떨어져 조용히 빠졌다(Copilot
 * 리뷰 1회차). DOM id 는 그대로 인스턴스 키다(`appendVerses` 의 `instanceKeys`).
 * @param {ReadingSlot} slot @param {(chapter: number) => BibleChapter | null | undefined} chapterOf
 * @returns {Array<{ chapter: number, spec: string, data: BibleChapter | null, verses: import("../types.js").BibleVerse[], keys: string[] }>}
 */
function slotVerseRuns(slot, chapterOf) {
  /** @type {Set<string>} */
  const seen = new Set();
  return (slot.refs || []).map((ref) => {
    const data = chapterOf(ref.chapter) || null;
    if (!data) return { chapter: ref.chapter, spec: ref.verseSpec, data: null, verses: [], keys: [] };
    const picked = selectVerses(data, ref.verseSpec);
    /** @type {import("../types.js").BibleVerse[]} */
    const verses = [];
    /** @type {string[]} */
    const keys = [];
    picked.verses.forEach((v, i) => {
      const k = `${ref.chapter}:${picked.keys[i]}`;
      if (seen.has(k)) return;
      seen.add(k);
      verses.push(v);
      keys.push(picked.keys[i]);
    });
    return { chapter: ref.chapter, spec: ref.verseSpec, data, verses, keys };
  });
}

/**
 * @typedef {{ chapter: number, verses: ReadonlyArray<import("../types.js").BibleVerse>, verse: import("../types.js").BibleVerse,
 *   key: string, lines: HTMLElement[], article: HTMLElement }} DrawnPick
 */

/**
 * 발췌가 건너뛴 자리에서 나눈 토막(ADR-038 §3 「독서 렌더」, 사용자 결정 2026-12-24). 따옴표의 토막(`verseRuns`)과 같은 판정에, 반절로 잘라
 * 버린 글에서 한 번 더 나눈다.
 * - 같은 장에서는 장 데이터의 절 차례로 본다. 두 절 사이에 이 장의 절이 하나라도 있는데 고르지 않았으면 건너뛴 자리다. 이 번역에 없는 절
 *   번호(마르 9:44, 46)는 장 데이터에 절이 없으므로 건너뛴 절이 아니고, 다른 장에서 옮겨 실린 절(`chapter_ref`)만 사이에 있어도 이어진다.
 *   번역이 절의 자리를 옮겨 적은 장은 그 차례를 따른다. 「이사 38:1-6, 21-22, 7-8」은 장 데이터의 차례(6, 21, 22, 7)와 같아 나누지 않고,
 *   「아모 5:6-7, 10-15」는 6절과 7절 사이에 적힌 9, 8절을 버렸으므로 7절 앞에서 나눈다.
 * - 장의 마지막 절에서 다음 장의 첫 절로 넘어가면 이어진다(요나 1:1-2:2).
 * - 「하」로 그린 절(앞의 상을 버렸다)은 토막의 첫 절이고 「상」으로 그린 절(뒤의 하를 버렸다)은 끝 절이다(「시편 104:24-34, 35하」, 복사
 *   출처의 `halfVerseRanges`). 실제로 잘라 그린 반절만 본다(글의 `data-halves`, `trimHalfVerses`). `trimHalfVerses`는 그 번호의 본절만
 *   자르므로(인스턴스 키가 번호 그대로인 절) 같은 번호의 ¶ 구절(「35_v」)은 보지 않는다.
 * @param {ReadonlyArray<DrawnPick>} picks  in reading order
 * @returns {number[][]} indices into `picks`
 */
function excerptGapRuns(picks) {
  const halfOf = (/** @type {DrawnPick} */ p) => {
    if (p.key !== String(p.verse.number)) return "";
    const halves = (p.article.dataset.halves || "").split(",");
    return halves.includes(`${p.key}a`) ? "a" : halves.includes(`${p.key}b`) ? "b" : "";
  };
  /** @type {number[][]} */
  const runs = [];
  for (const run of verseRuns(picks)) {
    /** @type {number[]} */
    let part = [];
    for (const i of run) {
      if (part.length && halfOf(picks[i]) === "b") { runs.push(part); part = []; }
      part.push(i);
      if (halfOf(picks[i]) === "a") { runs.push(part); part = []; }
    }
    if (part.length) runs.push(part);
  }
  return runs;
}

/**
 * 반절 경계 표 한 행(엔진 `findHalfVerse`) → 그 절의 줄 가운데 남길 줄(0부터, 양 끝 포함)과 줄 안에서 자를 줄.
 * 상은 처음부터 경계까지, 하는 경계부터 끝까지다(사용자 결정 2026-10-22 — 데이터 `liturgical/half-verses.md`).
 * 나누지 않으면 null이다. 표에 없거나 「전체」인 반절(로마 3:22하), 표의 줄이 그려진 줄 수를 넘는 절이 그렇다 —
 * 데이터가 어긋나면 반절 대신 절 전체를 그리는 편이 낫다.
 * @param {number} lineCount @param {import("../types.js").HalfVerse | null | undefined} entry
 * @returns {{ first: number, last: number, cut: number | null, text: string | null } | null}
 */
function halfVerseLines(lineCount, entry) {
  if (!entry || entry.whole || !entry.line || entry.line > lineCount) return null;
  const i = entry.line - 1;
  const text = entry.text || null;
  const [first, last] = entry.half === "a" ? [0, i] : [i, lineCount - 1];
  if (!text && first === 0 && last === lineCount - 1) return null;
  return { first, last, cut: text ? i : null, text };
}

/**
 * 복사 출처의 연속 구간을 반절에서 나눈다. 하로 자른 절은 구간의 첫 절로만, 상으로 자른 절은 끝 절로만 이어진다 —
 * 「24-34, 35하」 · 「12하-20상」 · 「14상, 22-32」. 성령강림 「시편 104:24-34, 35하」를 복사하면 출처가
 * 「104:24-35」로 35절 전체를 가리켰다(2026-10-22 발견). 데이터의 반쪽 절 구간(「8ㄱ」인 `[8, 8, "a"]`, verse-spec.js
 * selectionCitation)은 `part`를 달아 그대로 둔다. 전례독서의 상, 하와 한 절에서 만나지 않는다(pitfalls §21).
 * @param {import("../types.js").VerseRun[]} ranges @param {ReadonlyMap<number, string>} halves 절 번호 → "a"(상) | "b"(하)
 * @returns {Array<{ a: number, b: number, aHalf: string, bHalf: string, part?: string }>}
 */
function halfVerseRanges(ranges, halves) {
  const piece = (/** @type {number} */ a, /** @type {number} */ b) =>
    ({ a, b, aHalf: halves.get(a) === "b" ? "하" : "", bHalf: halves.get(b) === "a" ? "상" : "" });
  /** @type {Array<{ a: number, b: number, aHalf: string, bHalf: string, part?: string }>} */
  const out = [];
  for (const [a, b, part] of ranges) {
    if (part) { out.push({ a, b, aHalf: "", bHalf: "", part }); continue; }
    let start = a;
    for (const [n, h] of [...halves].sort((x, y) => x[0] - y[0])) {
      if (n < start || n > b) continue;
      if (h === "b" && n > start) { out.push(piece(start, n - 1)); start = n; }
      else if (h === "a" && n < b) { out.push(piece(start, n)); start = n + 1; }
    }
    out.push(piece(start, b));
  }
  return out;
}

/**
 * 시편 슬롯 끝에 영광송을 붙이나 — 전례시편(`lps`)은 장을 불러왔으면 언제나, 송가(`cant`)는 장 JSON 의 `gloria` 가
 * `false` 가 아닐 때(창조송가 · 참회송가 · 찬양송가는 붙이지 않는다). 시편 자리의 일반 성서 본문(다니엘 · 요나 ·
 * 토비트)은 없다. 마지막 장을 못 불러왔으면 어느 쪽도 붙이지 않는다 — 「본문을 불러오지 못했습니다」 뒤에 영광송만
 * 홀로 남지 않게(Copilot 리뷰 3회차).
 * @param {ReadingSlot} slot @param {BibleChapter | null | undefined} lastChapter  슬롯 마지막 ref 의 장
 */
function wantsGloria(slot, lastChapter) {
  if (slot.slot !== "psalm" || !lastChapter) return false;
  if (slot.bookId === "lps") return true;
  if (slot.bookId === "cant") return lastChapter.gloria !== false;
  return false;
}

/**
 * 한 축일에 감사성찬례를 여럿 드리는 날의 차례(ADR-083 §3, ADR-060 §2). 성탄은 밤, 새벽, 낮이고 셋 다 12.25의 감사성찬례다(ADR-083 §1).
 * 전례독서 화면의 목록과 캘린더 목록의 장절이 이 차례다. 그날 처음 여는 독서는 이 차례와 상관없이 지정 전례일(성탄 낮)이다.
 */
const EUCHARIST_ORDER = ["d1225-성탄-밤", "d1225-성탄-새벽", "d1225-성탄-낮"];
/**
 * 그 감사성찬례들을 드리는 축일의 이름 — 그날의 이름이다(ADR-083 §3, 사용자 결정 2026-12-25). 캘린더(월간 칸과 목록 줄의 제목)와 전례독서
 * 화면의 다섯 탭의 제목은 그날을 감사성찬례 이름(성탄 낮, 밤, 새벽) 대신 이 이름 하나로 적는다(`dayTitleOf`). 고른 감사성찬례는 감사성찬례 탭의
 * 한 줄(`feastEucharistsOf`)과 문서 제목이 보인다.
 */
const EUCHARIST_FEAST_NAME = "성탄대축일";
/** 감사성찬례를 고르는 한 줄(「밤 · 새벽 · 낮」)에 적는 짧은 이름(ADR-083 §3). 축일의 이름이 제목에 있어 줄에서는 뺀다. */
const EUCHARIST_SHORT_NAME = Object.freeze({ "d1225-성탄-밤": "밤", "d1225-성탄-새벽": "새벽", "d1225-성탄-낮": "낮" });

/**
 * 그날의 이름 — 전례독서 화면의 제목(ADR-083 §3, 사용자 결정 2026-12-25). 한 축일에 드리는 감사성찬례(`EUCHARIST_ORDER`)를 고른 화면은 축일의
 * 이름(「성탄대축일」)이고, 그 밖에는 고른 전례일의 이름(`dayName`)이다. 문서 제목과 화면 읽기 프로그램의 알림은 고른 감사성찬례의 이름(`dayName`)을
 * 그대로 쓴다. 방문 기록에서 어느 감사성찬례를 읽었는지 구별한다.
 * @param {LectionaryModel} m @returns {string}
 */
function dayTitleOf(m) {
  // 고른 감사성찬례를 보일 한 줄이 없으면(그날 그 감사성찬례만 보이면) 제목이 그 이름이어야 무엇을 보는지 안다
  return EUCHARIST_ORDER.includes(m.selected.observance.id) && feastEucharistsOf(m) ? EUCHARIST_FEAST_NAME : m.dayName;
}

/**
 * 감사성찬례를 고르는 한 줄의 자리(ADR-083 §3, 사용자 결정 2026-12-25). 전례독서 목록에 한 축일의 감사성찬례(`EUCHARIST_ORDER`)가 둘 이상
 * 있으면 그것들을 드리는 차례로 낸다. 이 줄이 목록에서 그 줄들을 대신하고(`buildChoices`), 그 밖의 후보는 목록의 줄로 남는다. 없으면 null이다.
 * @param {LectionaryModel} m @returns {FeastEucharist[] | null}
 */
function feastEucharistsOf(m) {
  const rows = m.choices.filter((c) => EUCHARIST_ORDER.includes(c.candidate.observance.id));
  if (rows.length < 2) return null;
  // 짧은 이름은 제목이 축일의 이름일 때만이다. 그 밖의 후보(소속교회의 축성일 등)를 고른 화면은 제목이 그 후보라 줄에 온전한 이름을 적는다
  const short = rows.some((c) => c.active);
  return rows.map((c) => {
    const id = c.candidate.observance.id;
    const brief = EUCHARIST_SHORT_NAME[/** @type {keyof typeof EUCHARIST_SHORT_NAME} */ (id)];
    return { id, short: short && brief ? brief : c.name, name: c.name, href: c.href, active: c.active };
  });
}

/**
 * 한 축일에 감사성찬례가 여럿인 날, 기도마다 본기도를 가져오는 감사성찬례(ADR-059 §4, ADR-083 §4, 사용자 결정 2026-12-25). 12월 25일의 아침기도는
 * 동틀 녘의 성탄 새벽이고, 낮기도의 「오늘」과 저녁기도는 그날의 지정 전례일인 성탄 낮이다. 날짜가 아니라 그날의 후보로 고른다(`officeEucharistOf`).
 */
const OFFICE_EUCHARIST = Object.freeze({
  morning: Object.freeze(["d1225-성탄-새벽"]), midday: Object.freeze(["d1225-성탄-낮"]), evening: Object.freeze(["d1225-성탄-낮"]),
});

/**
 * 그 기도가 본기도를 가져올 감사성찬례(`OFFICE_EUCHARIST`)의 식별자. 그날 그 감사성찬례가 후보에 없으면(다른 날) null이라 지정 전례일의 본기도다.
 * @param {ResolvedDate} resolved @param {"morning" | "midday" | "evening"} tab @returns {string | null}
 */
function officeEucharistOf(resolved, tab) {
  return OFFICE_EUCHARIST[tab].find((id) => resolved.candidates.some((c) => c.observance.id === id)) ?? null;
}

/**
 * 목록에서 `EUCHARIST_ORDER`에 든 것끼리만 그 차례로 바꿔 놓는다. 다른 것의 자리는 그대로다(성탄 평일 격자는 맨 끝 그대로).
 * @template T @param {T[]} items @param {(x: T) => string} idOf @returns {T[]}
 */
function inEucharistOrder(items, idOf) {
  const at = items.flatMap((x, i) => (EUCHARIST_ORDER.includes(idOf(x)) ? [i] : []));
  const sorted = at.map((i) => items[i]).sort((a, b) => EUCHARIST_ORDER.indexOf(idOf(a)) - EUCHARIST_ORDER.indexOf(idOf(b)));
  const out = [...items];
  at.forEach((i, k) => { out[i] = sorted[k]; });
  return out;
}

/**
 * 대체 독서인가 — 기본 독서가 대축일, 주요축일, 고유 독서가 있는 축일인 날에 그날의 평일, 주일 독서다. 설정 「대체 독서 표시」를 끄면 전례독서 목록에서
 * 숨긴다(사용자 결정 2026-11-05, 2026-11-06, ADR-041 §4). 격자만 드니 사계재, 옮겨 지킬 수 있는 축일, 저녁 전례, 추수감사주일처럼 이름 있는 줄은 늘 보이고,
 * 삼일절과 명절(설날, 추석)의 평일 줄도 남는다. 공통 독서만 있는 축일은 격자가 기본 독서라 여기 들지 않으므로(`initialCandidate`), 등급이 축일인 기본 독서는 고유 독서가 있다.
 * 옮겨 지킬 수 있는 축일이 평일에 온 날의 평일 줄은 대체 독서이지만 숨기지 않는다(`optionalSundayOf`, 사용자 결정 2026-11-06).
 * @param {Candidate} c @param {Candidate} initial  그날의 기본 독서 후보
 */
function isAlternateReading(c, initial) {
  if (!isGrid(c) || c === initial) return false;
  const { rank, sanctoral_class: cls } = initial.observance;
  return rank === "principal" || rank === "major_feast" || (rank === "minor_feast" && cls !== "national");
}

/**
 * 뷰 모델 전부(순수). `groupsOf` 는 `findReadings(resolved, c)` 를 감싼 것 — 후보마다 한 번 호출한다.
 * @param {ResolvedDate} resolved @param {LectionaryQuery} query
 * @param {(c: Candidate) => ReadingGroup[]} groupsOf @param {CandidateCollects[]} collectEntries
 * @param {1 | 2 | null} storedTrack  기억된 트랙 — 마지막으로 고른 것(해를 넘어 유지)
 * @param {import("../types.js").ParishDedication[] | undefined} dedications  그날 축성되거나 축복된 교회(엔진 `findDedications`)
 * @param {boolean} showAlternates  대체 독서의 줄을 전례독서 목록에 보이는가(설정 「대체 독서 표시」). 기본값을 두지 않는다 — 값은 설정에서 받는다
 * @param {import("../types.js").Founding[]} [foundings]  그날의 관구 설립일과 소속교회의 교구 설립일(엔진 `findFoundings`)
 * @param {MyDedication | null} [mine]  그날의 소속교회 축성일(`myDedicationOf`). `collectEntries`에는 그 후보의 본기도도 들어 있어야 한다(공개 래퍼가 같은 후보로 찾는다)
 * @param {Set<string>} [saintFeasts]  세례명의 성인이 지키는 축일의 전례일 id(엔진 `findSaintFeasts`). 비면 세례명을 고르지 않은 것이다
 * @returns {LectionaryModel | null}  후보가 하나도 없으면 null(유효한 날짜에는 격자가 언제나 있어 생기지 않는다)
 */
function buildLectionaryModel(resolved, query, groupsOf, collectEntries, storedTrack, dedications = [], showAlternates, foundings = [], mine = null, saintFeasts = new Set()) {
  const date = resolved.date;
  // 소속교회와 무관한 그날의 기본 독서. 기리는 성인, 대체 독서, 옮겨 지킬 수 있는 축일의 안내는 이것으로 정한다(ADR-041 §6)
  const publicInitial = initialCandidate(resolved, groupsOf);
  if (!publicInitial) return null;
  // 소속교회의 축성일은 그날 처음 여는 화면이거나(`dedicationFirst`) 전례독서 목록의 맨 앞 줄이다(ADR-041 §6). 엔진의 후보와 지정 전례일은 그대로다
  // 본문(독서나 본기도)이 없는 축성일은 열지 않는다. 본당 표의 공통 분류가 `commons.json`에 없으면 빈 화면이 그날의 독서를 밀어낸다(PR #542 리뷰)
  const dedication = mine && (groupsOf(mine.candidate).length || collectsFor(collectEntries, mine.candidate).length) ? mine.candidate : null;
  const initial = dedication && dedicationFirst(publicInitial, date) ? dedication : publicInitial;
  const candidates = dedication ? [dedication, ...resolved.candidates] : resolved.candidates;
  // 기리는 성인은 전례독서 목록에 없다 — 이름 줄에 보이고, 주소로 가리켜도 기본 독서다(사용자 결정 2026-11-03, 11-04, memorialOf)
  const memorial = memorialOf(resolved, publicInitial, collectEntries);
  // 기념일도 전례독서 목록이 아니라 이름 줄에 「… 기념일」로 보인다 — 고유 본기도와 독서가 없어 눌러도 본문 없는 화면뿐이었다(사용자
  // 결정 2026-11-03). 그날 지키는 기념일(`proper`)만 이름 줄에 들고, 성주간에 생략된 기념일은 어느 줄에도 없다.
  // 감추는 판정은 모두 소속교회와 무관한 기본 독서(`publicInitial`)와 견준다. 축성일이 먼저 열려도 기본 독서의 줄은 감추지 않는다(ADR-041 §6)
  const isCommemoration = (/** @type {Candidate} */ c) => c !== publicInitial && c.observance.rank === "commemoration";
  const commemorations = resolved.candidates.filter((c) => isCommemoration(c) && c.status === "proper" && !c.evening);
  // 공통 독서 감추기를 끄면(HIDE_COMMON_READINGS) 공통 독서만 있는 기리는 성인도 전례독서 목록으로 돌아와 그 독서를 고를 수 있다(PR #463 리뷰)
  // 독서도 본기도도 없는 후보는 전례독서 목록에 넣지 않는다 — 눌러도 빈 화면뿐이다(사용자 결정 2026-11-04). 본문이 이동 축일 쪽에만
  // 있는 격자(왕이신 그리스도 주일의 연중 34주일, 성지주일의 사순 주일, 부활대축일의 부활 1주일 …)와 본문 없는 날(가정주일,
  // 평화통일주일, 세계평화를 위한 기도일 — 제목 아래 이름 줄에 보인다, `textlessDays`)이 그렇다. 엔진은
  // 후보를 그대로 둔다(설계서 §5.5 「후보를 버리지 않는다」 — 옮김 계산이 격자를 쓴다). 기본 독서 후보는 감추지 않는다.
  // 자기 독서가 없이 같은 날 이름 있는 다른 전례일의 독서 레코드를 그대로 받는 후보도 본문 없는 날로 본다 — 본기도가 없고 독서는 남의
  // 것이라 눌러도 그 전례일과 같은 화면이다. 9.29 대한성공회 설립기념일(주요축일C)이 성 미카엘의 독서를 받던 경우다(날짜 조인, 설계서 §5.4
  // 미결12, 사용자 결정 2026-11-07, ADR-041 §6). 2026-11-15부터 데이터가 9.29의 레코드를 기도서대로 미카엘의 것으로 읽어 설립기념일은
  // 처음부터 독서가 없고, 2025-2050 실데이터에는 이 경우가 없다. 데이터가 다시 그런 레코드를 만들 때를 위해 남긴다.
  // 빌려 준 쪽은 그날 지키고(`proper`) 자기 본기도가 있는 후보여야 한다 — 그래야 그 독서가 화면에 남는다. 옮겨 갔거나 생략된 후보와 같다고
  // 감추면 그 독서를 고를 곳이 없어지고, 본기도 없는 두 후보가 서로를 근거로 함께 사라질 수 있다(PR #510 리뷰).
  const readingIds = (/** @type {Candidate} */ c) => groupsOf(c).map((g) => g.id).join();
  const borrowsReadings = (/** @type {Candidate} */ c) => !isGrid(c) && !!readingIds(c)
    && resolved.candidates.some((o) => o !== c && !isGrid(o) && o.status === "proper" && !o.evening
      && collectsFor(collectEntries, o).length > 0 && readingIds(o) === readingIds(c));
  const textless = (/** @type {Candidate} */ c) => c !== publicInitial && (!groupsOf(c).length || borrowsReadings(c))
    && !collectsFor(collectEntries, c).length;
  // 기념만 하거나 생략하는 후보는 누를 수 없는 글이다 — 고유 독서가 있어도 그날 화면을 옮기지 않는다(사용자 결정 2026-11-04). 기리는
  // 성인은 이름 줄의 「이름 축일」이고, 그 밖(성 십자가 발견, 사도 성 베드로의 탈옥 …)은 이름 줄에 이름만 보인다(`passiveDays`). 지역 축일
  // (`national` — 기념만 하는 날이 있는 것은 삼일절, 광복절)은 예외로 전례독서 목록에 둔다 — 주일에 지키지 않더라도 그날 독서를 볼 수 있게 한다(같은 날 사용자 결정).
  // 대체 독서인 축일(2.11 병자를 위한 기도일)도 그렇다 — 2.11이면 어느 해든 읽을 수 있게 넣은 독서다(사용자 결정 2026-11-07).
  const isPassive = (/** @type {Candidate} */ c) => c !== publicInitial && c.observance.sanctoral_class !== "national" && !c.observance.alternate_readings
    && (c.status === "commemorated" || c.status === "omitted");
  // 옮겨 간 축일도 전례독서 목록에 넣지 않는다 — 제목 아래 안내로 알리고(`transferNotes`), 그 독서는 옮겨 간 날에 있다(사용자 결정 2026-11-04)
  const hiddenForAll = (/** @type {Candidate} */ c) => c.status === "transferred_out" || isCommemoration(c) || textless(c) || isPassive(c)
    || (HIDE_COMMON_READINGS && memorial.saints.includes(c) && !hasProperReadings(groupsOf(c)))
    || isHiddenCandidate(c, publicInitial, groupsOf(c));
  // 세례명 줄 — 세례명 성인의 축일인데 다른 사람에게는 목록에 없는 후보(ADR-041 §5). 공통 독서만 있거나 주일과 겹쳐 기념만 하는 날이다.
  // 성주간에 생략되거나 옮겨 간 날, 기본 독서로 이미 제목인 날은 없다. 누구에게나 보이는 줄은 그대로 두어 보통 주소를 쓴다
  const mySaint = saintFeasts.size ? resolved.candidates.find((c) => saintFeasts.has(c.observance.id) && c !== publicInitial
    && !c.evening && c.status !== "omitted" && c.status !== "transferred_out" && hiddenForAll(c) && !textless(c)) || null : null;
  // 소속교회의 축성일은 공통 독서뿐이어도 감추지 않는다. 공통 독서를 감추는 규칙의 예외다(ADR-041 §6). 세례명 줄도 같다(§5)
  const hiddenOwn = (/** @type {Candidate} */ c) => c !== dedication && c !== mySaint && hiddenForAll(c);
  // 전례독서 목록에 있는 이름 있는 후보와 독서 · 본기도가 똑같은 격자도 넣지 않는다 — 눌러도 같은 화면이다(사용자 결정 2026-11-04).
  // 대림1주일이 그렇다: 그날 기본 독서가 그해(가해 · 나해 · 다해)의 대림 1주일 독서라 「대림 1주일 (나해)」 격자가 같은 본문이다.
  // 후보가 하나만 남으면 전례독서 목록이 없다(buildChoices). 견줄 짝은 그날 지키는 이름 있는 후보뿐이다 — 생략된 후보나
  // 옮겨 간 후보와 본문이 같다고 격자를 감추면 그날 지키는 쪽이 목록에서 사라진다(PR #467 리뷰).
  const textKey = (/** @type {Candidate} */ c) => textKeyOf(groupsOf(c), collectsFor(collectEntries, c));
  const namedKeys = new Set(resolved.candidates
    .filter((c) => !isGrid(c) && !hiddenOwn(c) && !c.evening).map(textKey));
  const hidden = (/** @type {Candidate} */ c) => hiddenOwn(c) || (isGrid(c) && c !== publicInitial && namedKeys.has(textKey(c)));
  // 본문 없는 날 — 기념일 줄 아래에 이름만 한 줄씩(사용자 결정 2026-11-04). 그날 지키거나 기념만 하는 것만 싣는다.
  const textlessDays = resolved.candidates.filter((c) => !isGrid(c) && !c.evening && !isCommemoration(c) && textless(c)
    && (c.status === "proper" || c.status === "commemorated"));
  // 공통 독서만 있어 감춘 후보는 넣지 않는다 — 성주간 평일에 생략되는 성인(2035-03-21 토마스 크랜머 등)은 화면에 보인 적이 없다.
  const passiveDays = resolved.candidates.filter((c) => isPassive(c) && !isCommemoration(c) && !textless(c) && !memorial.saints.includes(c)
    && !isHiddenCandidate(c, publicInitial, groupsOf(c)));
  const transferNotes = resolved.candidates.flatMap((c) => (c.status === "transferred_out" && c.to
    ? [transferOutNote(c.observance.name, c.to)] : []));
  // 세례명 줄은 고정된 값(`my-saint`)으로만 연다. 그날 세례명 줄이 없는 사람이 열면 기본 독서다(ADR-041 §8). 성인의 전례일 id로 가리키면
  // 다른 사람에게처럼 기본 독서다. 같은 주소가 받는 사람의 설정에 따라 다른 본문이 되지 않게 한다(ADR-041 §4, PR #545 리뷰)
  const picked = query.obs === MY_SAINT_ID ? (mySaint || initial) : selectCandidate(candidates, query.obs, initial);
  const selected = hidden(picked) || (picked === mySaint && query.obs !== MY_SAINT_ID) ? initial : picked;
  const obsOf = (/** @type {Candidate} */ c) => (c === mySaint ? MY_SAINT_ID : c.observance.id);

  const groups = groupsOf(selected);
  const tracks = tracksOf(groups);
  const track = pickTrack(groups, query.track, storedTrack);
  const defaults = { obs: initial.observance.id, track: null };   // 트랙은 언제나 적는다(hrefFor)
  const options = readingOptions(setsOf(groups, track), shortName(selected.observance.name));
  const setIndex = pickSet(options, query.set);
  const option = setIndex >= 0 ? options[setIndex] : null;
  const group = option ? option.group : null;
  const shortGroup = option ? option.short : null;
  const slots = slotsInOrder(group);

  const collects = collectsFor(collectEntries, selected);
  // 세트와 본기도가 같은 제목으로 짝지어지는 날은 세트가 본기도까지 정한다 — `?collect=` 는 읽지도 쓰지도 않고(사용자 결정
  // 2026-10-13 — `linkCollects`), 세트마다 전례독서 목록의 한 줄이다(아래 `choices`, 사용자 결정 2026-11-05).
  const linked = linkCollects(options, collects);
  const collectIndex = linked && setIndex >= 0 ? linked[setIndex] : pickCollect(collects, query.collect);
  const chosenCollect = collectIndex >= 0 ? collects[collectIndex] : null;
  // 관구 설립일과 소속교회의 교구 설립일에는 고른 전례일의 본기도 뒤에 설립 본기도를 잇는다. 기리는 성인과
  // 달리 주일에도, 전례독서 목록에서 다른 전례일을 골라도 잇는다(사용자 결정 2026-11-05, ADR-041 §6). 송영은 그 뒤에 한 번이다.
  const foundingCollects = foundings.flatMap((f) => (f.collect ? [f.collect] : []));
  // 기리는 성인의 본기도는 그날의 기본 독서를 볼 때만 잇는다. 소속교회의 축성일 화면에는 잇지 않는다(사용자 결정 2026-11-09, ADR-041 §6)
  const memorialCollects = [...(selected === publicInitial ? memorial.collects : []), ...foundingCollects];

  // 감사성찬례 예식문과 고른 값은 같은 날 안의 링크가 지킨다(ADR-086 §2). 범위는 예식문을 그릴 때 본다
  const rite = query.rite ? { rite: /** @type {const} */ (true), eucharistPicks: query.eucharistPicks ?? {} } : {};
  const base = { obs: obsOf(selected), track, set: setIndex + 1, collect: !linked && chosenCollect ? collectIndex + 1 : null, ...rite };
  // 후보마다 그 화면의 트랙 — 고른 후보는 지금 트랙, 다른 후보는 기억(없으면 첫 트랙). 트랙은 주소에 언제나 적으므로(hrefFor),
  // 전례독서 목록의 링크도 이것을 적는다(머지 전 검토 2026-10-14).
  const trackOf = (/** @type {Candidate} */ c) => (c === selected ? track : pickTrack(groupsOf(c), null, storedTrack));
  // 본기도 선택(`collect`)은 독서와 독립된 축이라 트랙 · 세트를 바꿔도 유지한다(Copilot 리뷰 1회차) — 세트와 본기도가
  // 제목으로 짝지어진 날만 예외로, 세트가 본기도를 정한다(`linked`).
  // 트랙이 바뀌면 세트는 그 트랙의 첫 세트로 돌아간다(세트는 트랙에 딸린 것).
  const trackHrefs = tracks.map((t) => ({ track: t, href: hrefFor(date, { ...base, track: t, set: null }, defaults), active: t === track }));
  const optionHrefs = options.map((_, i) => hrefFor(date, { ...base, set: i + 1 }, defaults));
  // 목록의 줄은 후보마다 하나이고, 세트와 본기도가 짝지어진 후보(5.1, 사계재 금요일)는 세트마다 하나다 — 이름이 곧 그 세트의
  // 제목이고 누르면 제목으로 올라간다(사용자 결정 2026-11-05. 전에는 「독서 · 본기도」 단추였다).
  // 설정이 감추는 것은 줄뿐이다 — `hidden`과 달리 주소로 가리키면 그 독서를 보인다. 공유한 링크가 받는 사람의 설정에 따라 다른 본문이 되지 않게 한다.
  // 옮겨 지킬 수 있는 축일이 평일에 온 날은 평일 줄을 설정과 상관없이 보이고, 이름 뒤에 「· 주의 봉헌 축일 대체 독서」를 붙인다 — 그 축일을
  // 주일로 옮겨 지키면 이날 읽는 독서다. 축일 줄에는 「· 1월 31일로 옮겨 지킬 수 있음」을 붙인다(사용자 결정 2026-11-06, ADR-041 §4).
  const optionalSunday = optionalSundayOf(publicInitial, date);
  const originSuffix = (/** @type {Candidate} */ c) => (optionalSunday && c === publicInitial ? optionalOriginSuffix(optionalSunday) : "");
  // 대체 독서인 축일(2.11 병자를 위한 기도일)은 줄 이름이 곧 축일 이름이라 「대체 독서」만 붙인다(사용자 결정 2026-11-07, ADR-038 §3).
  const alternateNote = (/** @type {Candidate} */ c) => (c.observance.alternate_readings ? "대체 독서"
    : optionalSunday && isGrid(c) ? alternateLabelOf(publicInitial.observance.name) : null);
  const alternateSuffix = (/** @type {Candidate} */ c) => { const note = alternateNote(c); return note ? ` · ${note}` : ""; };
  // 대체 독서는 소속교회와 무관한 기본 독서로 정한다. 기본 독서가 평일인 날에 축성일이 먼저 열려도 평일 줄은 늘 보인다(ADR-041 §6)
  // 같은 축일의 감사성찬례는 드리는 차례다(12.25는 성탄 밤, 새벽, 낮, ADR-083 §3). 교회력 계산은 같은 순위를 식별자 차례로 내 낮, 밤, 새벽이다
  const choices = inEucharistOrder(candidates, (c) => c.observance.id).filter((c) => !hidden(c)
    && (showAlternates || optionalSunday || c === selected || !isAlternateReading(c, publicInitial))).flatMap((c) => {
    const own = c === selected;
    const sets = own ? options : readingOptions(setsOf(groupsOf(c), trackOf(c)), shortName(c.observance.name));
    const pair = own ? !!linked : !!linkCollects(sets, collectsFor(collectEntries, c));
    const rows = pair ? sets.map((o) => o.group) : [sets.length ? sets[0].group : null];
    // 설과 겹쳐 옮겨 온 축일(2049-02-03)은 줄에 「· 2월 2일에서 옮겨 옴」만 둔다 — 둘을 이으면 41자라 폭 320px에서 두 줄을 넘는다. 제목 아래 안내는 둘 다 알린다.
    // 세례명 줄은 다른 사람이 보는 이름 줄의 글 그대로다. 기리는 성인은 긴 이름이 링크이고 「축일」이 꼬리 글이다(「레오나드(은수자, 6세기) 축일」).
    // 고유 독서가 있어 기념만 하는 축일(`passiveDays` — 「사도 성 베드로의 탈옥」)은 이름 줄처럼 짧은 이름뿐이다(사용자 결정 2026-11-10, ADR-041 §5)
    const saintLine = c === mySaint && !passiveDays.includes(c);
    const suffix = saintLine ? " 축일" : (statusSuffix(c) || originSuffix(c)) + alternateSuffix(c);
    return rows.map((g, i) => {
      const name = saintLine ? String(c.observance.name || "") : choiceNameOf(c, g, pair);
      return {
        candidate: c,
        name: saintLine ? name : shortName(name),
        suffix,
        title: name + suffix,
        href: hrefFor(date, { obs: obsOf(c), track: trackOf(c), set: pair ? i + 1 : null, collect: null, ...rite }, defaults),
        active: own && (!pair || i === setIndex),
      };
    });
  });
  // 성인 축일이 둘 이상이고 색이 다르면 본기도 차례대로 「적색 또는 백색」(사용자 결정 2026-11-03 — memorialOf)
  const colorsOr = selected === publicInitial && memorial.colors.length > 1;
  const { colors, colorAlt, ownColor } = colorsOr
    ? { colors: memorial.colors, colorAlt: /** @type {string[]} */ ([]), ownColor: false }
    : headerColors(resolved, selected);
  const empty = !groups.length && !collects.length;

  return {
    date, resolved, selected, initial, publicInitial, dayName: conditionTitle(group) || choiceNameOf(selected, group, !!linked),
    groups, tracks, track, options, setIndex, group, shortGroup, slots,
    cards: readingCards({ groups, baseName: shortName(selected.observance.name), options, setIndex, linked: !!linked, trackHrefs, optionHrefs }),
    choices,
    // 설과 겹쳐 옮겨 온 해(2049-02-03)는 상태 표시처럼 이어 「2월 2일에서 옮겨 옴 · 1월 31일로 옮겨 지킬 수 있음」이다
    selectedNote: [
      selectedNoteOf(selected),
      originSuffix(selected) && optionalSunday ? optionalOriginNote(optionalSunday) : null,
      alternateNote(selected),
    ].filter(Boolean).join(" · ") || null,
    collects, collectLabels: collectLabels(collects), collectIndex, collectsLinked: !!linked,
    ending: endingCodeOf(memorialCollects[memorialCollects.length - 1] || chosenCollect), memorialCollects,
    // 세례명 줄이 있으면 그 성인의 이름 줄은 목록의 줄로 옮겨 간다. 글은 같고, 같은 글이 두 번 보이지 않는다(사용자 결정 2026-11-10, ADR-041 §5)
    memorialSaints: memorial.saints.filter((c) => c !== mySaint), passiveDays: passiveDays.filter((c) => c !== mySaint),
    commemorations, textlessDays, foundingLines: foundingLines(foundings), mySaint,
    // 고른 화면이 소속교회나 세례명 때문에 생긴 것인가 — 문서 제목에 교회 이름과 세례명을 싣지 않는다(ADR-041 §8)
    privateSelection: (!!dedication && selected === dedication) || (!!mySaint && selected === mySaint),
    // 소속교회의 축성일이 제목이거나 전례독서 목록의 줄이면 축성일 줄에서 그 교회를 뺀다. 같은 글이 두 번 보이지 않게 한다(`dedicationLines`)
    dedicationLines: dedicationLines(dedications, mine && dedication ? mine.churchId : null), transferNotes,
    colors, colorAlt, ownColor, colorsOr, fast: fastOf(resolved),
    cycle: resolved.coord.year && CYCLE_LABEL[resolved.coord.year] ? CYCLE_LABEL[resolved.coord.year] : null,
    empty,
    hrefs: {
      prev: stepHref(date, -1),
      next: stepHref(date, 1),
      today: LECTIONARY_TODAY_BY_TIME,
      tracks: trackHrefs,
      options: optionHrefs,
      collects: collects.map((_, j) => hrefFor(date, { ...base, collect: j + 1 }, defaults)),
    },
  };
}

/**
 * 감사성찬례 예식문이 읽는 그날(eucharist-rite.js) — 고른 전례일과 그날의 절기 위치.
 * @param {LectionaryModel} m
 * @returns {EucharistDay}
 */
function eucharistDayOf(m) {
  return eucharistDayWith(m, m.selected.observance);
}

/**
 * 그날의 날짜와 절기 위치에 전례일 `o`를 둔 그날(`eucharistDayOf`와 `eucharistOtherDaysOf`가 함께 쓴다).
 * @param {LectionaryModel} m @param {Candidate["observance"]} o
 * @returns {EucharistDay}
 */
function eucharistDayWith(m, o) {
  return {
    date: m.date,
    season: m.resolved.coord.season,
    sunday: m.resolved.coord.type === "sunday",
    observanceId: o.id,
    kind: o.kind,
    rank: o.rank ?? "",
    sanctoralClass: o.sanctoral_class ?? null,
  };
}

/**
 * 「절기에 맞는 다른 …」 시트가 그날 대신 쓸 수 있는 특정문을 찾는 다른 후보(ADR-086 §9, eucharist-rite.js `eucharistDayPropers`). 전례독서 목록의
 * 고르지 않은 줄(`m.choices`, 축일, 기념일, 소속교회 축성일, 사계재)의 전례일마다 그날과 그 전례일의 짧은 이름(`shortName`)이다. 그날은 날짜, 절기, 주일 여부가 같고
 * 전례일만 그 후보의 것이다. 목록의 차례다.
 * @param {LectionaryModel} m
 * @returns {Array<{ day: EucharistDay, name: string }>}
 */
function eucharistOtherDaysOf(m) {
  // 세트마다 한 줄인 전례일(5.1, 사계재 금요일)은 하나로 모으고, 이름은 줄의 세트 제목이 아니라 전례일의 짧은 이름이다(PR #987 리뷰)
  const seen = new Set(m.choices.filter((c) => c.active).map((c) => c.candidate.observance.id));
  /** @type {Array<{ day: EucharistDay, name: string }>} */
  const out = [];
  for (const c of m.choices) {
    const o = c.candidate.observance;
    if (seen.has(o.id)) continue;
    seen.add(o.id);
    out.push({ day: eucharistDayWith(m, o), name: shortName(o.name) });
  }
  return out;
}

/**
 * 제목 영역의 글 — 전례독서의 제목 영역(`buildHeader`)과 캘린더의 목록 줄(calendar.js `listRowOf`)이 같이 쓴다. 줄과 누른 화면의 글이
 * 어긋나지 않게 하려는 것이다(사용자 결정 2026-11-07, ADR-038 §2 「목록 보기」).
 * @param {LectionaryModel} m
 * @returns {{ title: string, meta: { text: string, kind: "cycle" | "fast" | "period" }[], notes: string[], names: string[], embers: string[], others: string[] }}
 */
function headLinesOf(m) {
  // 전례독서 목록의 다른 후보 — 고른 후보는 제목이라 없다(buildChoices). 사계재는 따로 낸다. 캘린더의 목록 줄이 제목 바로 아래에 둔다
  // (사용자 결정 2026-12-02, ADR-060 §2). 이름이 아니라 규칙 종류로 가린다(`isEmber`)
  const away = m.choices.filter((c) => !c.active);
  const text = (/** @type {LectionaryChoice} */ c) => c.name + c.suffix;
  return {
    title: m.dayName || "—",
    // 해(가해 … , 짝수해 · 홀수해), 대재일과 소재일, 기도 주간의 차례(사용자 결정 2026-11-03)
    meta: [
      ...(m.cycle ? [{ text: m.cycle, kind: /** @type {const} */ ("cycle") }] : []),
      ...(m.fast ? [{ text: FAST_LABEL[m.fast], kind: /** @type {const} */ ("fast") }] : []),
      ...(m.resolved.periods || []).map((p) => ({ text: p.name, kind: /** @type {const} */ ("period") })),
    ],
    // 제목의 전례일을 설명하므로 기리는 성인 줄보다 먼저(2026-11-03, selectedNoteOf). 그날에서 옮겨 간 축일도 같은 자리의 안내다(2026-11-04, transferOutNote).
    notes: [...(m.selectedNote ? [m.selectedNote] : []), ...m.transferNotes],
    // 그날 기리는 성인과 기념일 — 제목 아래에 한 줄씩, 이름 뒤에 「축일」 · 「기념일」(사용자 결정 2026-11-03,
    // memorialOf). 다른 전례일을 눌러도 그대로다. 성인 줄 다음은 기념만 하거나 생략하는 그 밖의 후보다 — 「성 십자가 발견」(2026-11-04).
    // 그 아래에 본문 없는 날(가정주일, 세계평화를 위한 기도일 …)을 이름만
    // 한 줄씩 — 이름이 이미 「주일」 · 「기도일」로 끝나 꼬리를 붙이지 않는다(사용자 결정 2026-11-04). 맨 아래에 그날 축성되거나
    // 축복된 교회를 종류마다 한 줄씩(같은 날 사용자 결정 — dedicationLines).
    names: [
      ...m.memorialSaints.map((c) => `${c.observance.name || ""} 축일`),
      ...m.passiveDays.map((c) => shortName(c.observance.name) + statusSuffix(c)),
      // 관구 설립일과 소속교회의 교구 설립일. 9.29에는 같은 날의 「대한성공회 설립기념일」 줄보다 먼저다(사용자 결정 2026-11-07, foundingLines)
      ...m.foundingLines,
      ...m.commemorations.map((c) => `${c.observance.name || ""} 기념일`),
      ...m.textlessDays.map((c) => String(c.observance.name || "")),
      ...m.dedicationLines,
    ],
    embers: away.filter((c) => isEmber(c.candidate.observance)).map(text),
    others: away.filter((c) => !isEmber(c.candidate.observance)).map(text),
  };
}

/**
 * 감사성찬례 예식문에서 접은 부(ADR-086 §6). 기억하지 않고 주소에도 적지 않는다. 같은 날 같은 형식을 다시 그리면(칩, 본기도 번호, 전례일, 독서 카드)
 * 남고, 날짜나 형식이 바뀌거나 그 탭을 독서만으로 그리면 비운다(`riteFoldsFor`). `key`는 「날짜|형식」이다.
 * @type {{ key: string, folded: Set<string> } | null}
 */
let riteFolds = null;

/** 성 토요일(낮)의 감사성찬례 탭에서 독서 위에 두는 붉은 안내 글(ADR-086 §7, 설계 §1). 문구는 사용자 결정 2026-12-16 */
const EUCHARIST_NO_RITE_NOTE = "성 토요일은 감사성찬례를 드리지 않습니다.";

/**
 * 감사성찬례 탭의 독서 위에 둘 안내. 그린 전례일이 성 토요일(낮, `t-성-토요일`)이면 독서만으로 열었든 예식문으로 열었든 시각과 상관없이 그 한 줄이고,
 * 아니면 `null`이다(ADR-086 §7, 사용자 결정 2026-12-16). 같은 날 저녁의 부활밤(`t-부활밤`)에는 없다. 예식문이 없는 날(`riteAvailable`)과 같은 날이다.
 * @param {string} observanceId  그린 전례일
 * @returns {string | null}
 */
function eucharistNoRiteNote(observanceId) {
  return observanceId === "t-성-토요일" ? EUCHARIST_NO_RITE_NOTE : null;
}

/**
 * 이 날 이 형식의 접은 부(`riteFolds`). 날짜나 형식이 다르면 새로 비운 것이다(ADR-086 §6).
 * @param {string} date @param {number} form @returns {Set<string>}
 */
function riteFoldsFor(date, form) {
  const key = `${date}|${form}`;
  if (!riteFolds || riteFolds.key !== key) riteFolds = { key, folded: new Set() };
  return riteFolds.folded;
}

/**
 * 감사성찬례 예식문에 넣는 그날의 독서 칸(ADR-086 §3). 시편이나 복음이 없는 전례일(독서 없이 본기도만 있는 날)은 예식문을 조립하지 않고 null이다.
 * @param {LectionaryModel} m @returns {EucharistReadings | null}
 */
function eucharistReadingsOf(m) {
  if (!m.group) return null;
  /** @type {Partial<Record<ReadingSlot["slot"], ReadingSlot>>} */
  const by = Object.fromEntries(m.slots.map((x) => [x.slot, x]));
  const { first, psalm, second, gospel } = by;
  return psalm && gospel ? { first, psalm, second, gospel } : null;
}

/**
 * 예식문의 본문을 읽으려고 받을 장들(ADR-059 §3): 오늘의 시편과 독서(「또는」 뒤의 칸까지), 전례시편이나 송가에서 읽는 시편과 송가.
 * 초대 시편과 낮기도, 밤기도 시편 칩의 고르지 않은 시편도 받아, 연결이 끊긴 뒤에 칩을 눌러도 본문이 보인다(ADR-068 §3, ADR-071 §3).
 * 감사성찬례 예식문은 그날의 독서 칸(`eureading`, `eupsalm`, `readings`에서)과 부활밤의 구약 독서, 성지 축복의 복음(`eulesson`)을 받는다. 구약 독서는 고르지 않은 것까지
 * 일곱 모두다(칩의 `slots`).
 * @param {RiteBlock[]} blocks @param {Partial<Record<ReadingSlot["slot"], ReadingSlot>>} [readings]  감사성찬례 예식문의 그날 독서 칸
 * @returns {ReadingSlot[]}
 */
function riteSlots(blocks, readings = {}) {
  /** @type {ReadingSlot[]} */
  const out = [];
  for (const b of blocks) {
    if (b.kind === "eureading" || b.kind === "eupsalm") {
      const slot = readings[b.kind === "eupsalm" ? "psalm" : b.slot];
      if (slot) out.push(slot);
    } else if (b.kind === "eulesson") {
      out.push(b.reading);
    } else if (b.kind === "psalms" || b.kind === "reading") {
      for (const p of [b.reading, ...(b.reading.or || [])]) out.push({ slot: b.reading.slot, bookId: p.bookId, label: p.label, refs: p.refs });
    } else if (b.kind === "song") {
      out.push({ slot: "psalm", bookId: b.ref.bookId, label: b.label, refs: [{ chapter: b.ref.chapter, verseSpec: b.ref.verseSpec }] });
    } else if (b.kind === "choice") {
      b.refs.forEach((ref, k) => {
        if (ref) out.push({ slot: "psalm", bookId: ref.bookId, label: b.titles[k], refs: [{ chapter: ref.chapter, verseSpec: ref.verseSpec }] });
      });
      out.push(...(b.slots || []));
    }
  }
  return out;
}

// ── END LECTIONARY_MODEL ──

// ── Chapter JSON cache ──
// Choice-row / segment changes re-run route(), and most of them re-use the chapters
// the previous render already fetched (the psalm, a shared gospel). A small
// bounded map keeps those renders instant without re-hitting the SW cache.
const CHAPTER_CACHE_MAX = 64;
/** @type {Map<string, BibleChapter>} */
const chapterCache = new Map();

/** @param {string} bookId @param {number} chapter @returns {Promise<BibleChapter | null>} */
async function cachedChapter(bookId, chapter) {
  const key = `${bookId}:${chapter}`;
  const hit = chapterCache.get(key);
  if (hit) return hit;
  try {
    const data = await loadChapter(bookId, chapter);
    if (chapterCache.size >= CHAPTER_CACHE_MAX) {
      const oldest = chapterCache.keys().next().value;
      if (oldest !== undefined) chapterCache.delete(oldest);
    }
    chapterCache.set(key, data);
    return data;
  } catch {
    return null;   // missing chapter — the slot shows a notice, the view still renders
  }
}

/**
 * Load every chapter the shown slots reference (deduped, in parallel).
 * @param {Array<{ bookId: string, refs: Array<{ chapter: number }> }>} slots  감사성찬례의 독서 자리나 성무일과의 칸
 * @returns {Promise<Map<string, BibleChapter | null>>}
 */
async function loadSlotChapters(slots) {
  /** @type {Map<string, { bookId: string, chapter: number }>} */
  const needed = new Map();
  for (const s of slots) for (const r of s.refs || []) needed.set(`${s.bookId}:${r.chapter}`, { bookId: s.bookId, chapter: r.chapter });
  /** @type {Map<string, BibleChapter | null>} */
  const out = new Map();
  // 송가 이름은 책 목록에서 읽으므로(ADR-047 §5) 송가 슬롯이 있으면 책 목록도 함께 받아 둔다. 받지 못하면 이름만 없다
  const books = slots.some((s) => s.bookId === "cant") ? loadBooks().catch(() => null) : null;
  await Promise.all([
    ...[...needed.entries()].map(async ([key, { bookId, chapter }]) => {
      out.set(key, await cachedChapter(bookId, chapter));
    }),
    books,
  ]);
  return out;
}

// ── DOM ──

/**
 * 날짜를 다시 골라야 하는 실패(깨진 · 범위 밖 날짜 · 교회력에 없는 날) — 전체 화면 실패(DESIGN.md §6, views.js)의 다음 행동은
 * 「이번 달 캘린더」다. 머리의 위 단계도 이번 달의 캘린더로 간다(깨진 날짜에는 그 달이 없다).
 * @param {string} message  안 된 것
 * @returns {string} 페이지 메타의 제목
 */
function pickAnotherDate(message) {
  return renderLiturgicalFailure("lectionary", {
    message, subtitle: `‘${THIS_MONTH_LABEL}’를 눌러 다른 날짜를 골라 주세요.`, action: "this-month",
  });
}

/**
 * 날짜 이동 줄의 원형 단추 하나. 링크가 없으면(계산 범위 끝) 자리만 지켜 단추가 흔들리지 않게 한다. 방향이 글리프(‹ ›)와
 * 다시 그린 뒤 포커스를 돌려줄 자리(`data-focus-key` — `prev` · `next`, 라우터가 돌려준다 — helpers.js focusSpotOf)를 정한다.
 * 범위 끝으로 가 새 화면에 같은 단추가 없으면 「오늘」이 넘겨받는다(`data-focus-fallback`). 작은 화면의 ‹ ›는 내려오는 달력의 ‹ ›(calendar.js
 * `ensurePicker`)와 같은 그림이다. 달력이 열리면 그 단추가 이 자리에 들어오므로(ADR-062 §3) 모양이 같아야 한다.
 * @param {"prev" | "next"} dir @param {string | null} href @param {string} label @param {boolean} small
 */
function buildDateStep(dir, href, label, small) {
  const glyph = small ? headerIcon(dir === "prev" ? HEADER_ICON_PATHS.stepPrev : HEADER_ICON_PATHS.stepNext) : dir === "prev" ? "‹" : "›";
  if (!href) return el("span", { className: "lect-datenav-btn", "aria-hidden": "true" });
  return el("a", {
    className: "lect-datenav-btn", href, "aria-label": label, "data-focus-key": dir, "data-focus-fallback": "today",
  }, glyph);
}

/** 「오늘」 아이콘의 이름 — 보이는 숫자(오늘의 날)가 이름 안에 있다(WCAG 2.5.3). @param {Date} now */
function todayIconLabel(now) {
  return `오늘, ${now.getMonth() + 1}월 ${now.getDate()}일`;
}

/**
 * 「오늘」 — 탭 바의 캘린더 아이콘과 같은 그림(Phosphor calendar-blank, index.html의 `#ph-calendarBlank`, ADR-108)의 머리 줄 아래 네모 안에 오늘의
 * 날을 적는다(ADR-062 §5). 크기는 옆의 월간 달력 단추와 같다(`--bar-icon`, 사용자 결정 2026-11-28). 머리 줄 아래 네모가 256칸의 x 48-208,
 * y 96-208이라 숫자의 가운데를 (128, 152)에 둔다.
 * @param {string} href
 */
function buildTodayIcon(href) {
  const now = new Date();
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  svg.setAttribute("viewBox", "0 0 256 256");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", "lect-today-icon");
  const g = document.createElementNS(ns, "path");
  g.setAttribute("d", ICON_PATHS.calendarBlank);
  g.setAttribute("fill", "currentColor");
  const num = document.createElementNS(ns, "text");
  num.setAttribute("class", "lect-today-num");
  num.setAttribute("x", "128");
  num.setAttribute("y", "152");
  num.setAttribute("text-anchor", "middle");
  num.setAttribute("dominant-baseline", "central");
  num.textContent = String(now.getDate());
  svg.append(g, num);
  return el("a", {
    className: "lect-today", href, "aria-label": todayIconLabel(now), title: "오늘", "data-focus-key": "today",
  }, svg);
}

/**
 * 「오늘」(`/lectionary?office=auto`)이 지금 여는 날(ADR-084 §1). 기기의 날짜이고, 「예식문 전체」에서 0시부터 5시 전에는 밤기도를 고르므로
 * 전날이다(ADR-074 §1, 이슈 #1187). 12월 25일의 그 시간은 성탄 밤(그날의 감사성찬례)이 밤기도보다 앞서 기기의 날짜다(ADR-083 §2).
 * @param {Date} now @returns {string}
 */
function todaySlotDay(now) {
  const today = todayKey(now);
  const minutes = now.getHours() * 60 + now.getMinutes();
  if (settingForm() === "readings" || TIMED_EUCHARISTS.some((t) => today.slice(5) === t.monthDay && minutes >= t.from && minutes < t.to)) return today;
  return officeDayOf("compline", today, minutes);
}

/**
 * 날짜 이동 줄의 「오늘」 자리(ADR-084 §1). 전례독서가 그린 날(`shownDate`)이 기기의 오늘이면 그리지 않는 빈 요소라(CSS `span.lect-today`) 그
 * 왼쪽의 글자 단추와 공유 단추가 오른쪽으로 붙는다. 날짜의 표기는 이 자리에 「오늘」이 있다고 치고 고른다(휴대폰은 CSS의 글자 칸 여백, 큰 화면은 views.js `hiddenTodayWidth`). 캘린더는 그린 날을
 * 주지 않아 늘 단추다. 빈 요소는 스크린 리더에 숨기고 포커스 열쇠가 없어, 다른 날에서 누른 「오늘」의 포커스는 날짜 고르기 단추가
 * 넘겨받는다(`data-focus-fallback`, 라우터의 `restoreFocusSpot`). 그린 날과 가는 곳을 적어 두어 날이 바뀌면 바꿔 그린다(아래 `visibilitychange`).
 * 오늘은 「오늘」이 여는 날이다(`todaySlotDay`, ADR-084 §1). 새벽 1시에 전날의 밤기도를 보면 숨는다.
 * @param {string} href @param {string | null} shownDate  "YYYY-MM-DD"
 * @returns {HTMLElement}
 */
function buildTodaySlot(href, shownDate) {
  if (shownDate && shownDate === todaySlotDay(new Date())) {
    return el("span", { className: "lect-today", "aria-hidden": "true", "data-date": shownDate, "data-href": href });
  }
  const today = buildTodayIcon(href);
  today.dataset.focusFallback = DATE_PICKER_FOCUS_KEY;
  if (shownDate) today.dataset.date = shownDate;
  // 「오늘」로 가는 전례독서는 맨 위부터 그린다(commit). 새 탭으로 여는 클릭은 이 화면을 바꾸지 않으므로 남기지 않는다
  today.addEventListener("click", (e) => {
    // 이 처리기가 라우터(문서의 클릭 처리)보다 먼저 돌므로 이 누름의 라우트는 다음 순번이다
    const seq = window.routeSeq?.();
    if (!isModifiedClick(e)) topOnNextDraw = { path: new URL(href, location.origin).pathname, seq: seq === undefined ? null : seq + 1 };
  });
  return today;
}

/**
 * @typedef {{ small: boolean, lefts: Map<string, number>, icon: { node: HTMLElement, rect: DOMRect, opacity: number } | null }} DateBarEndSpot
 * Where the lectionary date bar's right-hand buttons were drawn before a redraw (in which layout), and the 「오늘」 icon that was showing
 * (or fading out).
 */

/**
 * 다시 그리기 전의 오른쪽 칸(ADR-084 §1). 전례독서의 그리기(`commit`, `commitOffice`)가 머리를 비우기 전에(`commitLiturgicalTitle`) 잰다. 머리가
 * 전례독서의 줄이 아니면(다른 화면에서 들어올 때, 새로 고칠 때) 없고, 그때는 움직이지 않고 제자리에 그린다. 단추의 자리는 화면에 그려진 자리라
 * 움직이는 중이면 그 중간의 자리다.
 * @returns {DateBarEndSpot | null}
 */
function dateBarEndSpot() {
  const end = $title.querySelector(":scope > :is(.lect-bar-title, .lect-bar-mid) + .lect-bar-end");
  // 그린 날(`data-date`)이 있는 「오늘」 자리는 전례독서의 줄에만 있다(캘린더는 그린 날을 주지 않는다)
  if (!(end instanceof HTMLElement) || !end.querySelector(":scope > .lect-today[data-date]")) return null;
  /** @type {Map<string, number>} */
  const lefts = new Map();
  for (const [key, node] of endButtons(end)) lefts.set(key, node.getBoundingClientRect().left);
  // 보이던 「오늘」, 또는 사라지는 중인 그림(`lect-today-ghost`). 둘 다 없으면 「오늘」은 보이지 않았다
  const icon = end.querySelector(":scope > a.lect-today, :scope > .lect-today-ghost");
  const shown = icon instanceof HTMLElement && icon.getClientRects().length ? icon : null;
  return {
    small: !!$title.querySelector(":scope > .lect-bar-title"),
    lefts,
    icon: shown ? { node: shown, rect: shown.getBoundingClientRect(), opacity: parseFloat(getComputedStyle(shown).opacity) || 0 } : null,
  };
}

/**
 * The right-hand cell's buttons other than 「오늘」, keyed by their first class and order (the two view buttons share it). Only the first
 * class: a state class added later would otherwise break the match and the button would jump instead of moving.
 * @param {HTMLElement} end
 * @returns {Array<[string, HTMLElement]>}
 */
function endButtons(end) {
  /** @type {Map<string, number>} */
  const seen = new Map();
  /** @type {Array<[string, HTMLElement]>} */
  const out = [];
  for (const node of end.children) {
    if (!(node instanceof HTMLElement) || node.matches(".lect-today, .lect-today-ghost") || !node.getClientRects().length) continue;
    const kind = node.classList[0] ?? node.tagName;
    const n = seen.get(kind) ?? 0;
    seen.set(kind, n + 1);
    out.push([`${kind}#${n}`, node]);
  }
  return out;
}

/**
 * 「오늘」이 나타나거나 사라질 때 오른쪽 칸의 움직임(ADR-084 §1, 사용자 결정 2026-12-24). 새 줄은 이미 제자리에 그려져 있고, 단추마다 앞의 자리에서
 * 새 자리로 옮겨 간다(`transform`). 앞의 줄이 다른 레이아웃이었으면(창의 크기가 경계를 넘었으면) 움직이지 않는다. 나타나는 「오늘」은 서서히 보이고, 사라지는 「오늘」은 그 그림을 잠시 남겨(`lect-today-ghost`, 누를 수 없고 읽히지
 * 않는다) 서서히 지운다. 움직이는 중에 다시 그리면 그 중간의 자리와 투명도에서 이어 간다. 움직임을 줄인 설정이면 움직이지 않는다.
 * @param {DateBarEndSpot | null | undefined} before @param {boolean} small @param {HTMLElement} end @param {HTMLElement} today
 */
function moveDateBarEnd(before, small, end, today) {
  if (!before || before.small !== small || typeof end.animate !== "function") return;
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
  const root = getComputedStyle(document.documentElement);
  const v = root.getPropertyValue("--duration-base").trim();
  const ms = parseFloat(v) * (v.endsWith("ms") ? 1 : 1000);
  /** @type {KeyframeAnimationOptions} */
  const timing = { duration: ms >= 0 ? ms : 250, easing: root.getPropertyValue("--ease-standard").trim() || "ease" };
  /** @type {Animation[]} */
  const moves = [];
  for (const [key, node] of endButtons(end)) {
    const from = before.lefts.get(key);
    const dx = from === undefined ? 0 : from - node.getBoundingClientRect().left;
    if (Math.abs(dx) > 0.5) moves.push(node.animate([{ transform: `translateX(${dx}px)` }, { transform: "none" }], timing));
  }
  const shown = today instanceof HTMLAnchorElement && today.getClientRects().length > 0;
  const opacity = before.icon?.opacity ?? 0;
  if (shown && opacity < 1) moves.push(today.animate([{ opacity }, { opacity: 1 }], timing));
  if (!shown && before.icon && opacity > 0) moves.push(fadeOutToday(before.icon, opacity, end, timing));
  // The rest of the screen is drawn in the same task and the frames after it can be long (a whole day's readings): held at the start
  // until two frames have passed, the move is seen from its beginning instead of jumping into its middle.
  for (const move of moves) move.pause();
  requestAnimationFrame(() => requestAnimationFrame(() => { for (const move of moves) if (move.playState === "paused") move.play(); }));
}

/**
 * The 「오늘」 icon that was showing, left where it was drawn and faded out while the buttons beside it move over (ADR-084 §1).
 * @param {{ node: HTMLElement, rect: DOMRect }} icon @param {number} opacity @param {HTMLElement} end
 * @param {KeyframeAnimationOptions} timing
 * @returns {Animation}
 */
function fadeOutToday(icon, opacity, end, timing) {
  // 사라지는 「오늘」: 그림만 옮겨 두어 이름, 주소, 포커스 열쇠가 없다. 옆 단추 아래에 그리려고 칸의 맨 앞에 둔다
  const svg = icon.node.querySelector("svg");
  const ghost = el("span", { className: "lect-today-ghost", "aria-hidden": "true" });
  if (svg) ghost.appendChild(svg.cloneNode(true));
  end.prepend(ghost);
  const box = end.getBoundingClientRect();
  ghost.style.left = `${icon.rect.left - box.left}px`;
  ghost.style.top = `${icon.rect.top - box.top}px`;
  ghost.style.width = `${icon.rect.width}px`;
  ghost.style.height = `${icon.rect.height}px`;
  const fade = ghost.animate([{ opacity }, { opacity: 0 }], { ...timing, fill: "forwards" });
  fade.onfinish = () => ghost.remove();
  fade.oncancel = () => ghost.remove();
  return fade;
}

// 앱을 켜 둔 채 날이 바뀌면 다시 볼 때 「오늘」의 숫자와 이름을 그날로 고친다(ADR-062 §5). 가는 곳(`/lectionary?office=auto`)은 늘 그날이다.
// 전례독서는 그린 날을 다시 오늘과 견주어, 어제를 보던 화면에는 「오늘」을 보이고 내일을 보던 화면에서는 숨긴다(ADR-084 §1). 숨는 「오늘」에 포커스가
// 있었으면 날짜 고르기 단추로 옮긴다
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "visible") return;
  const now = new Date();
  for (const slot of document.querySelectorAll("#page-title .lect-today")) {
    if (!(slot instanceof HTMLElement)) continue;
    const date = slot.dataset.date ?? null;
    const link = slot instanceof HTMLAnchorElement;
    if (date && link === (date === todaySlotDay(now))) {
      const focused = slot === document.activeElement;
      slot.replaceWith(buildTodaySlot(slot.dataset.href ?? slot.getAttribute("href") ?? LECTIONARY_TODAY_BY_TIME, date));
      const picker = focused ? $title.querySelector(".cal-picker-trigger") : null;
      if (picker instanceof HTMLElement) picker.focus({ preventScroll: true });
      continue;
    }
    if (!link) continue;
    const num = slot.querySelector(".lect-today-num");
    if (num) num.textContent = String(now.getDate());
    slot.setAttribute("aria-label", todayIconLabel(now));
  }
});

/**
 * 캘린더와 전례독서의 머리(DESIGN.md §6 「날짜 이동 줄」). 화면마다 다른 것은 글자(날짜 `<time>` · 달)와 라벨, 단추가 가는 곳뿐이다. 모두 문장 안
 * 요소(`<a>` · `<span>` · `<button>`)라 머리의 `<h1>` 안에 넣을 수 있다. 「오늘」의 `data-focus-key`는 `today` — 앞뒤 단추가 자리만 남는 범위
 * 끝에서 포커스가 돌아갈 대체 자리다.
 * - 작은 화면(ADR-062 §2, ADR-085 §1): 왼쪽 칸(`.lect-bar-title`)에 글자와 ‹ ›, 오른쪽 칸(`.lect-bar-end`)에 「오늘」 월간 달력 단추(전례독서는 앞에 글자와 공유 단추). 왼쪽 칸이
 *   남는 폭을 다 쓰고 그 안의 글자와 ‹ ›는 왼쪽에 붙어, 그 사이가 비어 보인다. 글자 묶음의 폭은 고른 표기의 가장 긴 글에 맞춰(views.js
 *   `fitDateCell`, ADR-085 §2) 날을 옮겨도 ‹ ›가 움직이지 않는다. 내려오는 달력이 열리면 calendar.js `mountPickerHead`가 달력의 머리를 왼쪽 칸에 넣는다.
 * - 큰 화면(ADR-097 §2, ADR-093 §7): ‹ 글자 ›는 제목 줄의 가운데, 「오늘」과 보기 단추(월간, 목록)는 제목 줄의 오른쪽 끝(`.lect-bar-end`)이다. 전례독서의 글자와 공유 단추는 작은 화면과 같다.
 *   지금 보는 보기의 단추는 두지 않아, 월간 표는 목록, 목록은 월간, 전례독서는 둘 다다. 성서 목록으로 가는 길은 상단 바의 「성서」 탭이다(ADR-043 §3).
 * 레이아웃이 바뀌면 다시 그린다(캘린더는 화면을, 전례독서는 이 줄을, 아래 `LARGE_LAYOUT_QUERY` 처리).
 * @param {{ title: HTMLElement, todayHref: string, shownDate?: string,
 *   prev: { href: string | null, label: string }, next: { href: string | null, label: string },
 *   view?: { href: string, label: string, icon: string } | { trigger: HTMLElement } | Array<{ href: string, label: string, icon: string }>,
 *   typeButton?: boolean, share?: HTMLElement, endFrom?: DateBarEndSpot | null }} o
 *   `view`가 여럿이면 그 차례로 둔다(전례독서의 월간과 목록). 같은 `data-focus-key`(view)라, 다른 보기로 가면 그 화면에 남은 보기 단추가 포커스를 받는다
 *   `shownDate`는 전례독서가 그린 날이다. 오늘이면 「오늘」을 숨겨 그 왼쪽의 단추가 오른쪽으로 붙는다(ADR-084 §1, `buildTodaySlot`).
 *   `endFrom`은 전례독서의 줄을 다시 그리기 전의 오른쪽 칸이다. 「오늘」이 나타나거나 사라지면 단추가 그 자리에서 옮겨 간다(`moveDateBarEnd`)
 *   `typeButton`이면 오른쪽 칸의 맨 앞에 글자 단추를 둔다(전례독서, ADR-101 §6).
 *   `share`는 글자 단추 바로 오른쪽에 두는 공유 단추다(전례독서, ADR-116 §1). 장 화면과 같다
 */
function commitDateBar(o) {
  const small = !isLargeLayout();
  const today = buildTodaySlot(o.todayHref, o.shownDate ?? null);
  const prev = buildDateStep("prev", o.prev.href, o.prev.label, small);
  const next = buildDateStep("next", o.next.href, o.next.label, small);
  const date = el("span", { className: "lect-date" }, o.title);
  const end = el("span", { className: "lect-bar-end" });
  /** @type {HTMLElement[]} */
  const views = [];
  if (o.view && "trigger" in o.view) views.push(o.view.trigger);   // 작은 화면: 월간 달력을 내리는 단추(ADR-058 §3)
  else if (o.view) {
    for (const v of Array.isArray(o.view) ? o.view : [o.view]) {
      views.push(el("a", {
        className: "title-view-btn", href: v.href, "aria-label": v.label, title: v.label, "data-focus-key": "view",
      }, headerIcon(v.icon)));
    }
  }
  clearNode($title);
  if (o.typeButton) end.appendChild(buildTypeButton());
  if (o.share) end.appendChild(o.share);
  end.append(today, ...views);
  if (small) $title.append(el("span", { className: "lect-bar-title" }, date, prev, next), end);
  else $title.append(el("span", { className: "lect-bar-mid" }, prev, date, next), end);
  applyTitleCompactness();   // 글자 칸에 들어가는 표기를 고르고(ADR-062 §4), 데스크톱에서는 상단 바에 이 줄이 들어가는지 다시 잰다(views.js fitTopBar)
  moveDateBarEnd(o.endFrom, small, end, today);   // 「오늘」이 나타나거나 사라지면 옆 단추가 옮겨 간다(ADR-084 §1)
}

// 앱 화면의 크기가 작은 화면과 큰 화면의 경계를 넘으면(ADR-050 §2) 전례독서의 줄을 그 레이아웃으로 다시 그린다. 본문은 다시 그리지 않으므로 스크롤이
// 그대로다. 캘린더는 화면째 다시 그린다(calendar.js 끝의 `LARGE_LAYOUT_QUERY` 처리).
if (typeof window.matchMedia === "function") {
  window.matchMedia(LARGE_LAYOUT_QUERY).addEventListener("change", () => {
    if (titleModel && $title.querySelector(".lect-date-label") && window.parsePath?.().view === "lectionary") {
      const active = document.activeElement;
      const key = active instanceof HTMLElement && $title.contains(active) ? active.dataset.focusKey : null;
      // 누르거나 탭한 단추에는 포커스 테두리가 없었으므로 새 단추에도 그리지 않는다
      const ring = active instanceof HTMLElement && active.matches(":focus-visible");
      commitTitleDateNav(titleModel.nav, titleModel.shareOf, null, titleModel.searchOf);
      // 작은 화면에는 보기 전환 단추가 없어 날짜 고르기 단추가 포커스를 넘겨받는다
      const twin = key ? $title.querySelector(`[data-focus-key="${key}"]`) ?? $title.querySelector(".cal-picker-trigger") : null;
      if (twin instanceof HTMLElement) twin.focus(ring ? { preventScroll: true } : { preventScroll: true, focusVisible: false });
    }
  });
}

/**
 * 날짜 이동 줄에 그린 전례독서와 그 화면에서 공유할 것. 레이아웃이 바뀌면 같은 줄을 다시 그린다.
 * @type {{ nav: DateNavModel, shareOf: () => import("./lectionary-share.js").LectionaryShare, searchOf: () => string } | null}
 */
let titleModel = null;

/**
 * 전례독서의 머리 — 제목 자리에 날짜 이동 줄을 그린다(사용자 결정 2026-11-03: 스크롤해도 날짜와 「오늘」이 보이고 하루씩 옮길
 * 수 있게. 그전엔 본문 맨 위 줄이었고, 머리에는 「전례독서」가 있었다). 「전례독서」는 문서 제목(setTitle)에 남는다. 날짜는 「2027년 1월 2일」이고
 * 폭이 모자라면 「27년 1월 2일」, 「1월 2일」, 「2일」로 줄인다(ADR-062 §4, `titleDateLengths`). 스크린 리더는 늘 요일까지 전체 날짜를 읽는다(작은 화면은
 * 숨긴 글, 큰 화면은 날짜 단추의 이름). 큰 화면의 월간과 목록 단추는 각각 그 날짜가 있는 달과 그 날짜의 줄로 간다(ADR-093 §7).
 * 큰 화면의 날짜는 날짜 고르기 패널을 여는 단추다(ADR-038 §2 「날짜 고르기」, 사용자 결정 2026-11-18). 캘린더의 달 제목과 같은 단추이고 펼침 표시는 없다.
 * 세 탭의 줄이 같다(ADR-060 §1). 성무일과 탭에서는 ‹ ›가 같은 탭으로 가고, 「오늘」은 어느 탭에서나 시각으로 고르는 주소로 간다(모델의 `hrefs`,
 * ADR-084 §2). 그린 날이 오늘이면 「오늘」을 숨긴다(ADR-084 §1).
 * @param {DateNavModel} m @param {() => import("./lectionary-share.js").LectionaryShare} shareOf  공유 단추를 누를 때 부른다(ADR-116 §2)
 * @param {DateBarEndSpot | null} [endFrom]  다시 그리기 전의 오른쪽 칸(`dateBarEndSpot`). 없으면 움직이지 않고 그린다
 * @param {() => string} [searchOf]  공유할 쿼리(`drawnSearch`). 레이아웃이 바뀌어 줄만 다시 그릴 때는 앞에 그린 화면의 것을 넘긴다
 */
function commitTitleDateNav(m, shareOf, endFrom = null, searchOf = drawnSearch()) {
  const p = /** @type {{ y: number, m: number, d: number }} */ (parseDate(m.date));
  const full = dateLabel(m.date);
  const label = el("time", { className: "lect-date-label", datetime: m.date },
    buildFitText(titleDateLengths(p.y, p.m, p.d), titleDateProbes(p.y, true)));
  titleModel = { nav: m, shareOf, searchOf };
  if (!isLargeLayout()) {
    // 작은 화면의 날짜는 글자이고, 오른쪽 단추가 월간 달력을 내린다(ADR-058 §3). 스크린 리더는 날짜 글자 뒤에 숨긴 전체 날짜를 읽는다
    const drop = calendarDropTrigger(`${full}, 날짜 고르기`);
    drop.dataset.date = m.date;
    drop.addEventListener("click", (e) => openDatePicker(drop, e.detail > 0));
    label.appendChild(el("span", { className: "sr-only" }, full));
    commitDateBar({
      title: label,
      todayHref: m.hrefs.today,
      shownDate: m.date,
      endFrom,
      prev: { href: m.hrefs.prev, label: "전날" },
      next: { href: m.hrefs.next, label: "다음날" },
      view: { trigger: drop },
      typeButton: true,
      share: buildLectionaryShareButton(shareOf, searchOf),
    });
    // 달력이 열린 채 같은 화면을 다시 그리면(다른 기기에서 받은 설정) 새 단추가 패널의 단추다(calendar.js `adoptPickerTrigger`)
    window.adoptCalendarPickerTrigger?.(drop, "lectionary");
    return;
  }
  // 캘린더의 달 제목과 같은 단추다(helpers.js `datePickerTrigger`). 패널에서 날을 고르면 새 화면의 이 단추로 포커스가 돌아온다. 단추의 이름은
  // 전체 날짜로 시작해, 보이는 표기(「2027년 1월 2일」, 「27년 1월 2일」, 「1월 2일」, 「2일」)가 모두 그 안에 있다. 음성으로 조작하는 사용자가 보이는 글을
  // 말해도 누를 수 있어야 한다(WCAG 2.5.3, 코드 리뷰 2026-11-18). 스크린 리더는 이 이름으로 전체 날짜를 읽는다
  const trigger = datePickerTrigger(label, `${full}, 날짜 고르기`);
  trigger.dataset.date = m.date;
  trigger.addEventListener("click", (e) => openDatePicker(trigger, e.detail > 0));
  // 제목 줄의 오른쪽 끝에 「오늘」, 월간, 목록의 세 단추를 두고 그 앞에 글자 단추를 둔다(ADR-093 §7, ADR-101 §6). 목록과 월간은 그날이 있는 곳으로 간다
  commitDateBar({
    title: trigger,
    todayHref: m.hrefs.today,
    shownDate: m.date,
    endFrom,
    prev: { href: m.hrefs.prev, label: "전날" },
    next: { href: m.hrefs.next, label: "다음날" },
    view: [
      { href: `/calendar/${m.date.slice(0, 7)}`, label: "월간으로 보기", icon: HEADER_ICON_PATHS.viewMonth },
      { href: `/calendar/list/${m.date}`, label: "목록으로 보기", icon: HEADER_ICON_PATHS.viewList },
    ],
    typeButton: true,
    share: buildLectionaryShareButton(shareOf, searchOf),
  });
}

/** 날짜 고르기 패널의 모듈을 불러오는 중이다(`openDatePicker`). */
let datePickerLoading = false;

/**
 * 날짜 고르기 패널을 연다. 패널은 캘린더 모듈(calendar.js)에 있어 날짜를 누를 때 불러온다. 전례독서 화면을 여는 데는 그 모듈이 필요 없어 부팅과
 * 첫 화면은 그대로이고, 서비스 워커가 설치 때 미리 받아 두므로 오프라인에서도 열린다.
 * @param {HTMLElement} trigger @param {boolean} pointer  손가락이나 마우스로 눌렀다
 */
async function openDatePicker(trigger, pointer) {
  // 작은 화면의 달력은 뒤를 막지 않아 열린 동안에도 아이콘을 누를 수 있다. 다시 누르면 닫는다(ADR-058 §3). 패널을 불러오는 동안 다시 누른 것은 지나친다.
  // 불러온 뒤에 차례로 열고 닫으면 패널이 열리자마자 닫힌다
  if (datePickerLoading || window.closeCalendarPicker?.()) return;
  datePickerLoading = true;
  try {
    const mod = await import("./calendar.js");
    // 불러오는 사이에 다른 화면으로 갔거나 다른 창(설정 등)을 열었으면 열지 않는다. 패널이 그 위에 겹치면 막는 범위와 Esc의 차례가 꼬인다(코드 리뷰 2026-11-18)
    if (trigger.isConnected && !window.appOverlay.anyOverlayOpen()) {
      // 휴대폰의 글자 시트는 뒤를 막지 않아 연 채로 이 단추를 누를 수 있다. 달력이 시트의 「닫기」를 덮고 글자 단추도 숨으므로 먼저 닫는다(ADR-116 §1)
      if (!isLargeLayout()) closeTypePanel();
      mod.openCalendarPicker(trigger, "lectionary", pointer);
    }
  } catch (err) {
    // 단추를 눌렀는데 아무 일도 없으면 고장 난 것처럼 보인다. 알림은 라이브 영역에도 들어간다(drive-sync.js `_showSyncSnackbar`, 코드 리뷰 2026-11-18).
    // 브라우저는 불러오지 못한 모듈을 그 페이지가 열린 동안 기억해(HTML 표준의 module map) 다시 눌러도 실패하므로, 앱을 다시 열라고 안내한다
    console.error("날짜 고르기를 열지 못했습니다", err);
    const msg = "날짜 고르기를 열지 못했습니다. 네트워크 연결을 확인한 뒤 앱을 다시 열어 주세요.";
    if (window._showSyncSnackbar) window._showSyncSnackbar(msg);
    else window.announce?.(msg);
  } finally {
    datePickerLoading = false;
  }
}

/** 색 점 + 라벨 하나. */
function buildColorMark(/** @type {string} */ color, /** @type {boolean} */ alt) {
  const wrap = el("span", { className: alt ? "lect-color-item lect-color-item--alt" : "lect-color-item" });
  wrap.appendChild(el("span", { className: `lect-color lit-swatch lit-swatch--${color}`, "aria-hidden": "true" }));
  wrap.appendChild(document.createTextNode((alt ? "대체 " : "") + (COLOR_LABEL[color] || color)));
  return wrap;
}

/**
 * 탭 줄을 그린다(ADR-060 §1). 상단 바의 둘째 줄이고 탭은 글자만 있는 링크다. 고른 탭은 `aria-current`로 알리고 아래에 짧은 밑줄을 둔다
 * (style.css `.top-tab`. 성서 목록의 구분 탭과 같은 모양이다, ADR-024 §1). `lect-tabs`와 `lect-tab`은 이 줄을 찾는 이름이다(`markTab`, e2e).
 * 다시 그린 뒤 포커스는 누른 탭으로 돌아온다(`data-focus-key`, 라우터). 밑줄은 앞 탭 줄에서 잰 자리(`underlineFrom`)에서 미끄러진다.
 * 누른 탭으로 미끄러지는 중이면(`markTab`) 그 움직임을 이어 간다(helpers.js `slideTabUnderline`, ADR-024 §1).
 * 탭 줄이 화면보다 넓으면 앞 줄이 밀려 있던 자리에서 시작해, 밑줄과 함께 고른 탭이 보이는 자리로 옮겨 간다(helpers.js `revealTopTab`, ADR-068 §1).
 * @param {LectionaryTab[]} tabs
 * @param {import("../types.js").TabUnderlineSpot | null} underlineFrom  `commitLiturgicalTitle`이 탭 줄을 비우기 전에 잰 밑줄의 자리
 * @param {number} rowScroll  같은 때에 잰 앞 탭 줄의 `scrollLeft`
 */
function commitTabs(tabs, underlineFrom, rowScroll) {
  const nav = el("nav", { className: "top-tabs lect-tabs", "aria-label": "전례" });
  /** @type {HTMLElement | null} */
  let active = null;
  for (const t of tabs) {
    const a = el("a", { className: t.active ? "top-tab lect-tab is-active" : "top-tab lect-tab", href: t.href, "data-focus-key": `tab:${t.key}` }, t.name);
    if (t.active) {
      a.setAttribute("aria-current", "page");
      active = a;
    }
    nav.appendChild(a);
  }
  clearNode($tabs);
  $tabs.appendChild(nav);
  // 시각으로 고른 화면을 처음 그리면 밑줄이 앞 시간대의 탭에서 온다(ADR-066 §4)
  const previousHour = !underlineFrom && openingFrom ? nav.querySelector(`.lect-tab[data-focus-key="tab:${openingFrom}"]`) : null;
  openingFrom = null;
  if (previousHour) {
    // 탭 줄은 왼쪽 끝에서 시작한다. 앞 시간대의 탭이 가려져 있으면(아침기도를 여는 밤기도) 그 탭이 보이는 자리에서 시작한다(ADR-068 §2).
    // 밑줄의 출발점은 그 자리에서 잰다
    revealTopTab(nav, previousHour, { from: 0 });
    slideOpening(active, tabUnderlineSpot(nav, previousHour));
  } else {
    // 다시 그린 줄은 앞 줄이 밀려 있던 자리에서 시작한다. 날짜를 옮길 때 왼쪽 끝으로 돌아갔다 오지 않는다. 밑줄의 출발점(`underlineFrom`)도
    // 그 자리에서 잰 것이다
    nav.scrollLeft = rowScroll;
    revealTopTab(nav, active, { slide: slideTabUnderline(active, underlineFrom) });
  }
}

/**
 * 시각으로 고른 전례독서를 열 때 밑줄이 앞 시간대의 탭에서 천천히 온다(ADR-066 §4). 시작 화면이 덮고 있으면(시작 화면 「전례독서」로 앱을 열 때)
 * 그것이 사라진 뒤에 움직인다. 시작 화면은 사라지는 움직임이 끝나면 빠진다(settings-ui.js). 그 끝을 알 수 없을 때를 위해 `LAUNCH_WAIT_MS` 뒤에는
 * 그냥 움직인다.
 * @param {HTMLElement | null} tab @param {import("../types.js").TabUnderlineSpot | null} from
 */
function slideOpening(tab, from) {
  const anim = slideTabUnderline(tab, from, true);
  // 탭 줄이 화면보다 넓으면 밑줄과 함께 옮겨 가고, 시작 화면 아래에서는 밑줄과 함께 멈춰 있다(ADR-068 §1). 움직임의 진행을 밑줄에서 읽는다.
  // 끝나는 자리는 그 탭의 주소를 직접 연 화면과 같다. 자정 뒤에 열면 밤기도가 보이는 자리에서 아침기도 쪽으로 옮겨 간다(ADR-068 §2)
  if (tab?.parentElement) revealTopTab(tab.parentElement, tab, { slide: anim, asLoaded: true });
  const launch = document.getElementById("launch-screen");
  if (!anim || !launch) return;
  anim.pause();
  const play = () => {
    if (anim.playState === "paused") anim.play();
  };
  launch.addEventListener("animationend", (e) => {
    if (e.target === launch) play();
  });
  setTimeout(play, LAUNCH_WAIT_MS);
}

/**
 * 누른 탭을 바로 고른 탭으로 보인다. 전례독서 화면 안에서 옮기는 동안 탭 줄은 앞 화면의 것이 남아 있다(라우터가 비우지 않는다. 비우면 상단 바의
 * 높이가 흔들린다). 그대로 두면 느린 통신에서 누른 탭이 본문을 받을 때까지 고른 표시를 받지 못한다(코드 리뷰 2026-11-29). 탭의 주소(날짜)는 새
 * 화면을 그릴 때 바뀐다(`commitTabs`). 탭 줄이 아직 없으면 아무 일도 없다.
 * @param {LectionaryTabKey} key
 */
function markTab(key) {
  // 밑줄은 앞 탭에서 누른 탭으로 미끄러진다(ADR-024 §1, 사용자 결정 2026-12-02)
  const from = tabUnderlineSpot($tabs);
  /** @type {Element | null} */
  let pressed = null;
  for (const a of $tabs.querySelectorAll(".lect-tab")) {
    const on = a.getAttribute("data-focus-key") === `tab:${key}`;
    a.classList.toggle("is-active", on);
    if (on) {
      a.setAttribute("aria-current", "page");
      pressed = a;
    } else a.removeAttribute("aria-current");
  }
  // 탭 줄이 화면보다 넓으면 밑줄이 미끄러지는 동안 함께 옮겨 가 누른 탭을 보인다(ADR-068 §1)
  const slide = slideTabUnderline(pressed, from);
  const row = $tabs.querySelector(".lect-tabs");
  if (row instanceof HTMLElement) revealTopTab(row, pressed, { slide });
}

/**
 * 머리의 전례색. 감사성찬례 탭과 성무일과 탭이 같이 쓴다.
 * @param {{ colors: string[], colorAlt: string[], ownColor: boolean, colorsOr: boolean }} m
 */
function buildColors(m) {
  const colors = el("span", { className: m.ownColor ? "lect-colors lect-colors--own" : "lect-colors", role: "group", "aria-label": "전례색" });
  // 성인 축일이 둘 이상이고 색이 다르면 「적색 또는 백색」(colorsOr). 그 밖에는 고른 본문의 색 하나다(headerColors, 2026-12-01)
  m.colors.forEach((c, i) => {
    if (i > 0 && m.colorsOr) colors.appendChild(el("span", { className: "lect-color-or" }, "또는"));
    colors.appendChild(buildColorMark(c, false));
  });
  for (const c of m.colorAlt) colors.appendChild(buildColorMark(c, true));
  return colors;
}

/**
 * 감사성찬례 탭에서 공유할 것(ADR-116 §2, §3). 소속교회의 축성일이나 세례명 줄을 고른 화면이면 그 둘 없이 여는 그날의 것이다. 받은 사람이 소속교회나
 * 세례명을 짐작하지 않게 한다.
 * @param {LectionaryModel} m @returns {import("./lectionary-share.js").LectionaryShare}
 */
function eucharistShareOf(m) {
  const open = m.privateSelection ? lectionaryModelOf(m.resolved, { obs: null, track: null, set: null, collect: null }, false) : m;
  return {
    date: m.date, title: open ? shortName(dayTitleOf(open)) : PAGE_TITLE,
    // 누구에게나 먼저 열리는 전례일이면 주소에 적지 않는다. 축성일이 먼저 열리는 기기에서는 그 전례일에도 `obs`가 붙는다
    drop: m.privateSelection ? "picks" : m.selected.observance.id === m.publicInitial.observance.id ? "obs" : null,
  };
}

/**
 * 성무일과 탭에서 공유할 것(ADR-116 §2). 이름은 소속교회와 세례명을 넣지 않은 그날의 이름이다(`buildOfficeTabModel`). 이 탭은 전례일(`obs`)을
 * 읽지 않지만 주소에 있으면 남기므로(`otherQuery`), 공유할 때 뺀다. 축성일이나 세례명 줄의 값일 수 있다(§3).
 * @param {OfficeTabModel} o @returns {import("./lectionary-share.js").LectionaryShare}
 */
function officeShareOf(o) {
  return { date: o.date, title: `${shortName(o.dayName)} ${OFFICE_NAME[o.tab]}`, drop: "obs" };
}

/**
 * 아침기도와 저녁기도 탭의 머리(ADR-057 §3): 그날의 이름, 전례색, 성무일과의 해. 감사성찬례의 해와 본기도, 다른 전례일의 줄은 싣지 않는다.
 * 저녁이 전일이나 전야의 줄이면 그 이름을 한 줄 적는다. 그날의 이름 줄 오른쪽 끝에는 감사성찬례 탭과 같은 「예식문」 라벨, ⓘ, 그날의 스위치를
 * 둔다(ADR-086 §2, ADR-059 §1, 사용자 결정 2026-12-27). 낮기도와 밤기도는 늘 예식문이라 스위치 없이 ⓘ만 둔다.
 * @param {OfficeTabModel} o
 * @param {boolean} [marks]  안내(ⓘ)에 기호의 뜻을 적는가. 예식문을 그릴 때만이다(받지 못했으면 화면에 기호가 없다)
 * @param {boolean} [infoOpen]  안내(ⓘ)를 연 채 그리는가(스위치를 누르기 전에 열려 있었다, `switchRite`)
 */
function buildOfficeHeader(o, marks = false, infoOpen = false) {
  const head = el("header", { className: "lect-head" });
  const title = el("h2", { className: "lect-day" }, o.dayName || "—");
  const tab = o.tab;
  const info = buildTabInfo(tab === "morning" || tab === "evening" ? OFFICE_INFO : FIXED_RITE_INFO, marks, infoOpen);
  if (tab === "morning" || tab === "evening") {
    const row = el("div", { className: "lect-head-row lect-head-row--rite" });
    row.appendChild(title);
    row.appendChild(buildRiteSwitch(o.rite, info.button, {
      focusKey: "office-rite", info: OFFICE_INFO, stateKey: "officeBody",
      // 켜면 송가는 설정 「요일과 절기에 맞춘 송가」에 저장된 값이다. 「전례/예식문 보기」가 꺼져 그 줄이 숨어 있어도 저장된 값이다(PM의 기본값 2026-12-27)
      search: (on) => officeSwitchSearch(location.search, tab, on ? (loadOfficeCanticles() === "weekly" ? "weekly" : "rite") : "readings"),
    }));
    head.appendChild(row);
  } else {
    const row = el("div", { className: "lect-head-row" });
    row.appendChild(title);
    row.appendChild(info.button);
    head.appendChild(row);
  }
  const meta = el("p", { className: "lect-meta" });
  meta.appendChild(buildColors(o));
  if (o.cycle) meta.appendChild(el("span", { className: "lect-meta-item" }, o.cycle));
  head.appendChild(meta);
  if (o.eveName) head.appendChild(el("p", { className: "lect-day-note" }, o.eveName));
  head.appendChild(info.panel);
  return head;
}

/**
 * 탭의 ⓘ 단추와 그 안내(ADR-059 §2, ADR-086 §2). 감사성찬례 탭과 아침기도, 저녁기도 탭은 단추가 「예식문」 라벨과 스위치 사이이고, 낮기도와
 * 밤기도 탭은 그날 머리의 오른쪽 끝이다. 누르면 머리 아래에 안내가 열린다. 안내는 형식을 설정에서 바꿀 수 있다고 알리고 「설정 열기」를 둔다. 작은 화면은 설정 화면으로 가고, 큰
 * 화면은 설정이 팝오버라 보던 탭을 떠나지 않고 그 자리에서 연다. 모양과 동작은 설정 화면의 ⓘ와 같다(ADR-041 §7). 예식문으로 볼 때는 안내 아래에
 * 기호의 뜻을 적는다(`info.marks`, ADR-059 §2).
 * @param {TabInfo} info @param {boolean} [rite]  예식문 전체로 보는가 @param {boolean} [open]  처음부터 연다
 * @param {boolean} [always]  설정과 상관없이 예식문으로 여는 날이다(주일과 성탄대축일, ADR-093 §6)
 * @returns {{ button: HTMLButtonElement, panel: HTMLElement }}
 */
function buildTabInfo(info, rite = false, open = false, always = false) {
  const panelId = info.id;
  // 이 안내의 설정 링크로 설정 화면에 갔다가 ‹ 단추로 돌아온 그리기는 안내를 연 채 그린다. 표시는 한 번만 쓰고 지워, 그 뒤에 이 기록을 다시
  // 그릴 때(동기화, 화면 크기)는 닫힌 처음 모습이다
  const st = currentState();
  if (st[REOPEN_INFO] === info.id) {
    open = true;
    const { [REOPEN_INFO]: _, ...rest } = st;
    history.replaceState(rest, "");
  }
  const button = /** @type {HTMLButtonElement} */ (el("button", {
    className: "lect-info-btn", type: "button", "aria-label": info.label, "aria-expanded": String(open), "aria-controls": panelId,
    "data-focus-key": info.focusKey,
  }));
  button.appendChild(icon(ICON_PATHS.info));
  const panel = el("div", { className: "lect-info", id: panelId });
  panel.hidden = !open;
  const desc = el("p", { className: "lect-info-desc" }, `${always && info.text.always ? info.text.always : loadOfficeBody() === "rite" ? info.text.on : info.text.off} `);
  const link = el("a", { className: "lect-info-link", href: "/settings", "data-focus-key": `${info.focusKey}-settings` }, OFFICE_INFO_LINK);
  link.addEventListener("click", (e) => {
    if (e.defaultPrevented || isModifiedClick(e)) return;
    // 휴대폰은 설정 화면이다. 그 화면의 ‹ 단추가 보던 탭으로 돌아오게 들어온 곳을 방문 기록에 남긴다(ADR-092 §3, #1053)
    if (!isLargeLayout()) {
      if (!window.enterScreen) return;
      e.preventDefault();
      // 돌아오면 이 안내를 연 채 그리고(`buildTabInfo`), 포커스는 이 링크로 돌아온다(#1053: 앞 화면으로 그대로 돌아간다)
      history.replaceState({ ...currentState(), [REOPEN_INFO]: info.id }, "");
      window.enterScreen("/settings", false, `${info.focusKey}-settings`);
      return;
    }
    // 큰 화면의 설정은 상단 바의 프로필 단추 아래에 여는 팝오버다(ADR-092 §3). 주소로 가면 성서 목록을 그리고 팝오버를 열어 보던 탭을 떠난다
    if (!window.openSettings) return;
    e.preventDefault();
    window.openSettings(/** @type {MouseEvent} */ (e).detail === 0, link);
  });
  desc.appendChild(link);
  const body = el("div", { className: "lect-info-body" });
  body.appendChild(desc);
  if (rite) {
    // 기호는 본문과 같은 원으로 그린다(`riteMarkClass`). 스크린 리더는 기호 대신 「인도자」, 「회중」을 들으므로(ADR-059 §5) 이 설명은 숨긴다
    const legend = el("div", { className: "lect-info-legend", "aria-hidden": "true" });
    legend.appendChild(el("p", { className: "lect-info-legend-lead" }, OFFICE_INFO_MARKS_LEAD));
    const list = el("ul", { className: "lect-info-marks" });
    for (const row of info.marks) {
      const glyphs = el("span", { className: "lect-info-mark-glyphs" });
      for (const mark of row.marks) glyphs.appendChild(el("span", { className: riteMarkClass(mark) }, mark));
      list.appendChild(el("li", {}, glyphs, el("span", { className: "lect-info-mark-name" }, row.name)));
    }
    legend.appendChild(list);
    // 본문 안의 ✠(ADR-086 §5)는 누가 읽는지가 아니라 동작의 표시라 줄 앞 기호의 목록과 띄운 한 줄이다
    if (info.cross) {
      legend.appendChild(el("p", { className: "lect-info-marks lect-info-cross" },
        el("span", { className: "lect-info-mark-glyphs" }, el("span", { className: "rite-cross" }, RITE_CROSS)),
        el("span", { className: "lect-info-mark-name" }, info.cross)));
    }
    body.appendChild(legend);
  }
  panel.appendChild(body);
  // No close button: the ⓘ button closes what it opened, and so does Escape (사용자 결정 2026-12-23, #1048), as in the
  // settings ⓘ (settings-ui.js `makeInfoRow`). The button's `aria-expanded` is the one source of truth: the app-wide
  // Escape fallback (app.js) only resets that attribute, and the observer hides the panel with it.
  /** @param {boolean} open */
  const setOpen = (open) => button.setAttribute("aria-expanded", String(open));
  button.addEventListener("click", () => setOpen(button.getAttribute("aria-expanded") !== "true"));
  new MutationObserver(() => { panel.hidden = button.getAttribute("aria-expanded") !== "true"; })
    .observe(button, { attributes: true, attributeFilter: ["aria-expanded"] });
  return { button, panel };
}

/**
 * 감사성찬례 탭의 머리. 예식문이 있는 날(`eu`)은 제목 줄의 오른쪽 끝에 「예식문」 라벨, ⓘ, 그날의 스위치를 둔다(ADR-086 §2, 사용자 결정
 * 2026-12-16). ⓘ 안내는 전례색 줄 아래, 전례독서 목록 위에 열린다.
 * @param {LectionaryModel} m @param {EucharistSwitch | null} [eu]
 */
function buildHeader(m, eu = null) {
  const head = el("header", { className: "lect-head" });

  // 이름은 고른 전례일의 것이다(사용자 결정 2026-11-04 — 그전엔 다른 전례일을 골라도 기본 독서의 이름이라 제목과 본문이 어긋났다).
  // 처음에는 그날의 기본 독서(initialCandidate)를 고른 것이라, 고유 독서가 없는 축일의 날은 평일 이름이다(11.6 레오나드 날은
  // 「연중 31주 금요일」, 2026-11-03). 조건부 세트를 고르면 그 조건의 이름이다(conditionTitle). 색은 그대로 headerColors.
  // 한 축일에 드리는 감사성찬례(12.25의 밤, 새벽, 낮)를 고른 화면은 축일의 이름이고, 고른 감사성찬례는 전례색 줄 아래의 한 줄이다(ADR-083 §3,
  // 사용자 결정 2026-12-25)
  const lines = headLinesOf(m);
  const title = el("h2", { className: "lect-day" }, dayTitleOf(m) || lines.title);
  const info = eu ? buildTabInfo(EUCHARIST_INFO, eu.marks, eu.infoOpen, isRiteAlwaysDay(m.date)) : null;
  if (eu && info) {
    const row = el("div", { className: "lect-head-row lect-head-row--rite" });
    row.appendChild(title);
    row.appendChild(buildRiteSwitch(eu.on, info.button, EUCHARIST_SWITCH));
    head.appendChild(row);
  } else {
    head.appendChild(title);
  }

  // 전례색과 해(가해 … , 짝수해 · 홀수해)는 제목 바로 아래, 회색 설명 줄들보다 먼저(사용자 결정 2026-11-03)
  const meta = el("p", { className: "lect-meta" });
  meta.appendChild(buildColors(m));
  for (const item of lines.meta) {
    meta.appendChild(el("span", { className: item.kind === "cycle" ? "lect-meta-item" : `lect-meta-item lect-${item.kind}` }, item.text));
  }
  head.appendChild(meta);
  const feast = feastEucharistsOf(m);
  if (feast) head.appendChild(buildFeastEucharists(feast));

  for (const note of lines.notes) head.appendChild(el("p", { className: "lect-day-note" }, note));
  if (lines.names.length) {
    const saints = el("p", { className: "lect-day-saints" });
    for (const line of lines.names) saints.appendChild(el("span", { className: "lect-day-saint" }, line));
    head.appendChild(saints);
  }
  if (info) head.appendChild(info.panel);
  const choices = buildChoices(m);
  if (choices) head.appendChild(choices);
  return head;
}

/**
 * 그날의 스위치가 탭마다 다른 것(ADR-086 §2). `focusKey`는 스위치의 포커스 키, `info`는 스위치 옆 ⓘ의 안내, `stateKey`는 이 기록이 설정을 따라 연
 * 기록인지를 적는 `history.state`의 이름(`eucharistBodyOf`, `officeBodyOf`), `search`는 켜고(`true`) 끈 주소의 쿼리다.
 * @typedef {{ focusKey: string, info: TabInfo, stateKey: "eucharistBody" | "officeBody", search: (on: boolean) => string }} RiteSwitchSpec
 */
/**
 * 감사성찬례 탭의 스위치. 켜면 고른 값 없이 `rite=1`이고, 끄면 `rite`와 고른 값을 뺀다(ADR-086 §1, §2).
 * @type {RiteSwitchSpec}
 */
const EUCHARIST_SWITCH = {
  focusKey: "eucharist-rite", info: EUCHARIST_INFO, stateKey: "eucharistBody",
  search: (on) => (on ? withEucharistPicks(location.search, {}) : withoutQuery(location.search, ["rite", ...EUCHARIST_PICK_PARAMS])),
};

/**
 * 감사성찬례 탭과 아침기도, 저녁기도 탭 제목 줄의 「예식문」 라벨, ⓘ, 스위치(ADR-086 §2, 사용자 결정 2026-12-16, 2026-12-27). 세 탭이 같은 부품이다.
 * 스위치는 설정 화면의 켜고 끄는 줄과 같은 부품이고(settings-ui.js `makeToggleRow`), Enter로도 켜고 끈다. 라벨과 스위치는 따로 누르는 자리이고 둘 다
 * 높이가 44px이다. 켜고 끄면 그날 이 기록의 주소만 바꾼다(`switchRite`).
 * @param {boolean} on @param {HTMLButtonElement} infoButton @param {RiteSwitchSpec} spec @returns {HTMLElement}
 */
function buildRiteSwitch(on, infoButton, spec) {
  const id = RITE_SWITCH_ID;
  const box = el("div", { className: "lect-rite-ctl" });
  box.appendChild(el("label", { className: "lect-rite-label", for: id }, RITE_SWITCH_LABEL));
  box.appendChild(infoButton);
  const wrap = el("label", { className: "lect-rite-switch" });
  const sw = el("span", { className: "switch" });
  const input = /** @type {HTMLInputElement} */ (el("input", {
    type: "checkbox", role: "switch", className: "switch-input", id, "aria-label": RITE_SWITCH_LABEL, "data-focus-key": spec.focusKey,
  }));
  input.checked = on;
  const track = el("span", { className: "switch-track", "aria-hidden": "true" });
  track.appendChild(el("span", { className: "switch-thumb" }));
  sw.appendChild(input);
  sw.appendChild(track);
  wrap.appendChild(sw);
  box.appendChild(wrap);
  input.addEventListener("change", () => { switchRite(spec, input.checked); });
  // role="switch" toggles on Enter as well as Space (a native checkbox only handles Space), as in the settings rows
  input.addEventListener("keydown", (e) => {
    if (e.key !== "Enter") return;
    e.preventDefault();
    input.checked = !input.checked;
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  return box;
}

/**
 * 그날의 스위치를 켜고 끈다(ADR-086 §2). 주소의 형식을 바꿔 쓰고(`spec.search`) 방문 기록을 늘리지 않는다. 이 기록은 스위치로 정한 형식이라
 * 설정을 따라 연 기록이 아니다(`eucharistBody: null`, `officeBody: null`). 다시 그리면 보던 자리이고, 열려 있던 ⓘ 안내는 열린 채이며, 포커스는
 * 새 스위치다. 날짜나 탭을 옮기면 설정의 형식으로 연다(`stepHref`, `lectionaryTabs`, calendar.js `pickerTabOf`).
 * @param {RiteSwitchSpec} spec @param {boolean} on
 */
async function switchRite(spec, on) {
  history.replaceState({ ...currentState(), [spec.stateKey]: null }, "", location.pathname + spec.search(on));
  const seq = window.routeSeq?.();
  const next = seq === undefined ? null : seq + 1;
  resumeOnNextDraw = { y: window.scrollY, seq: next };
  infoOpenOnNextDraw = { open: document.getElementById(spec.info.id)?.hidden === false, seq: next };
  // 같은 화면을 다시 그린다. 방문으로 세지 않는다(주소를 바꿔 써도 방문이 늘지 않는 것과 같다, ADR-038 §2)
  await window.redrawHere?.({ whenBlocked: "close", beforeEvent: false, pageView: false });
  if (next !== null && window.routeSeq?.() !== next) return;
  const active = document.activeElement;
  if (active && active !== document.body && active !== document.documentElement) return;
  document.getElementById(RITE_SWITCH_ID)?.focus({ preventScroll: true });
}

/**
 * 감사성찬례를 고르는 한 줄(ADR-083 §3, 사용자 결정 2026-12-25): 「밤 · 새벽 · 낮」. 테두리와 바탕이 없는 글 링크이고, 고른 것만 본문 색의 굵은
 * 글이다. 아래의 1형식, 2형식 칩과 달리 칩처럼 보이지 않게 한다. 누르는 자리는 높이와 폭이 44px 이상이다(css `.lect-eucharist`). 화면 읽기 프로그램에는 온전한 이름(「성탄 밤」)과 고른
 * 것(`aria-current`)을 알린다. 누르면 같은 자리의 링크로 포커스가 돌아온다(`data-focus-key`).
 * @param {FeastEucharist[]} picks @returns {HTMLElement}
 */
function buildFeastEucharists(picks) {
  const nav = el("nav", { className: "lect-eucharists", "aria-label": `${EUCHARIST_FEAST_NAME} 감사성찬례` });
  picks.forEach((p, i) => {
    if (i) nav.appendChild(el("span", { className: "lect-eucharist-sep", "aria-hidden": "true" }, "·"));
    const a = el("a", { className: "lect-eucharist", href: p.href, "aria-label": p.name, "data-focus-key": `eucharist:${p.id}` }, p.short);
    if (p.active) a.setAttribute("aria-current", "page");
    nav.appendChild(a);
  });
  return nav;
}

/**
 * 전례독서 목록 — 다른 후보를 제목 아래에 한 줄씩 링크로 그린다(사용자 결정 2026-11-04, ADR-038 §3 「전례일 스위처」).
 * 기념만 하거나 생략하는 후보는 링크가 아니라 이름 줄의 글이다. 고른 후보는 제목이라 줄이 없고(12.25의 감사성찬례는 이 목록 대신 `buildFeastEucharists`의 한 줄이다, ADR-083 §3), 후보가 하나뿐이면 고를 것이 없어 그리지 않는다. 이름은 밑줄 링크이고 뒤에 상태 표시(「· 저녁」)가 온다.
 * 누른 줄은 제목으로 올라가 사라지므로 포커스는 후보가 아니라 줄의 자리로 돌려준다(WCAG 2.4.3). 후보가 둘이면 Enter를 거듭 눌러 오갈 수 있다.
 * @param {LectionaryModel} m @returns {HTMLElement | null}
 */
function buildChoices(m) {
  // 감사성찬례를 고르는 한 줄이 있으면 그 감사성찬례들은 목록에 다시 적지 않는다(ADR-083 §3)
  const inLine = !!feastEucharistsOf(m);
  const others = m.choices.filter((c) => !c.active && !(inLine && EUCHARIST_ORDER.includes(c.candidate.observance.id)));
  if (!others.length) return null;
  const nav = el("nav", { className: "lect-choices", "aria-label": "이날의 다른 전례" });
  others.forEach((c, i) => {
    nav.appendChild(el("a", { className: "lect-choice", href: c.href, title: c.title, "data-focus-key": `choice:${i}` },
      el("span", { className: "lect-choice-text" }, el("span", { className: "lect-choice-name" }, c.name), c.suffix)));
  });
  return nav;
}

/**
 * 트랙을 고르면 기억한다 — 연중 주일의 트랙만이다. 마지막 트랙이 날짜와 해를 가리지 않고 기본값이다(사용자 결정 2026-10-13, ADR-038 §3).
 * 부활주일 같은 날의 카드는 뜻이 달라 기억하지 않는다(사용자 결정 2026-11-05). 전역 <a> 가로채기는 이 리스너 뒤에 이동한다.
 * @param {HTMLElement} a @param {1 | 2 | null} track
 */
function rememberTrackOnClick(a, track) {
  if (!track) return;
  a.addEventListener("click", (e) => {
    // 라우터(routing.js)가 가로채는 기본 클릭일 때만 — Ctrl/Cmd · Shift · 가운데 버튼은 새 탭 · 창으로 가는
    // 표준 링크 동작이라 지금 탭의 URL과 기억을 건드리지 않는다(Copilot 리뷰 3회차; 조건은 라우터와 같은
    // helpers.js isModifiedClick 하나 — PR #348 리뷰).
    if (e.defaultPrevented || isModifiedClick(e)) return;
    // 지금 항목의 주소에는 렌더할 때 이미 트랙이 적혀 있어(renderLectionaryView — withTrack) 기억을 바꿔도 뒤로 가기가
    // 이 화면으로 돌아온다(Copilot 리뷰 1 · 5회차의 클릭 때 보정을 렌더 때로 옮겼다 — 자체 리뷰 2026-10-13).
    saveLectionaryTrack(track);
  });
}

/**
 * 독서 카드 — 고를 수 있는 독서마다 모든 항목의 성구를 적은 카드다. 두 독서를 누르지 않고 견주고, 주보의 성구로 찾을 수 있다. 접으면 카드 대신
 * 제목 옆에 이름 알약이나 번호가 남아 그 자리에서 바꿀 수 있다(사용자 결정 2026-11-05, ADR-038 §3). 접기는 화면 안의 동작이라 주소에 적지 않고
 * 다시 그리지 않는다. 포커스는 누른 단추에 그대로 있다.
 * @param {LectionaryModel} m @returns {HTMLElement | null}
 */
function buildReadingCards(m) {
  if (!m.cards) return null;
  const section = el("section", { className: "lect-section lect-cards" });
  const head = el("div", { className: "lect-section-head lect-collect-head" });
  head.appendChild(el("h3", { className: "lect-slot" }, "독서"));

  // 접은 모양 — 이름이 「독서 N」이면 본기도 번호와 같은 번호이고, 이름이 있으면 알약이다. 포커스 자리를 카드와 나눈다(같은 화면에 함께 있다).
  const numbered = m.cards.every((c) => /^독서 \d+$/.test(c.name));
  const pills = el("nav", { className: numbered ? "lect-collect-nums" : "lect-collect-nums lect-cards-pills", "aria-label": "독서 선택" });
  for (const c of m.cards) {
    const a = el("a", {
      className: c.active ? "lect-collect-num active" : "lect-collect-num",
      href: c.href,
      "aria-label": c.name,
      "data-focus-key": `folded:${c.focusKey}`,
    });
    if (c.active) a.setAttribute("aria-current", "page");
    a.appendChild(el("span", { className: "lect-collect-num-mark" }, numbered ? c.name.replace(/^독서 /, "") : c.name));
    rememberTrackOnClick(a, c.track);
    pills.appendChild(a);
  }
  head.appendChild(pills);

  const button = el("button", { type: "button", className: "lect-cards-fold", "aria-controls": "lect-cards-list" });
  const buttonText = el("span", {}, "접기");
  button.appendChild(buttonText);
  head.appendChild(button);
  section.appendChild(head);

  // 펼친 모양 — 카드 두 장을 나란히, 같은 항목끼리 줄을 맞춘다(한 장의 줄 수는 항목 수 + 이름 줄)
  const list = el("nav", { className: "lect-cards-list", id: "lect-cards-list", "aria-label": "독서 선택" });
  const rows = Math.max(...m.cards.map((c) => c.refs.length)) + 1;
  list.style.setProperty("--lect-card-rows", String(rows));
  for (const c of m.cards) {
    const a = el("a", { className: c.active ? "lect-card active" : "lect-card", href: c.href, "data-focus-key": c.focusKey });
    if (c.active) a.setAttribute("aria-current", "page");
    a.appendChild(el("span", { className: "lect-card-name" }, c.name));
    for (const r of c.refs) {
      a.appendChild(el("span", { className: r.differs ? "lect-card-ref lect-card-ref--differs" : "lect-card-ref" }, r.label));
    }
    rememberTrackOnClick(a, c.track);
    list.appendChild(a);
  }
  section.appendChild(list);

  const applyFolded = (/** @type {boolean} */ folded) => {
    pills.hidden = !folded;
    list.hidden = folded;
    buttonText.hidden = folded;
    button.setAttribute("aria-expanded", String(!folded));
    button.setAttribute("aria-label", folded ? "독서 목록 펼치기" : "독서 목록 접기");
  };
  applyFolded(loadLectionaryCardsFolded());
  button.addEventListener("click", () => {
    const folded = !list.hidden;
    applyFolded(folded);
    saveLectionaryCardsFolded(folded);
  });
  return section;
}

/**
 * 본기도 대체안 번호 — 제목 옆 같은 줄의 작은 번호(「본기도 ❶ 2」, 사용자 결정 2026-11-05). 세그먼트는 기도문 한 문단을 바꾸는
 * 선택에 한 줄을 통째로 썼다. 보이는 글자는 이름에서 「본기도 」를 뗀 것이고 접근 가능한 이름은 이름 전체라, 보이는 글자가
 * 이름 안에 있다(WCAG 2.5.3).
 * @param {LectionaryModel} m
 */
function buildCollectNumbers(m) {
  const nav = el("nav", { className: "lect-collect-nums", "aria-label": "본기도 대체안" });
  m.collects.forEach((_, i) => {
    const label = m.collectLabels[i];
    const active = i === m.collectIndex;
    const a = el("a", {
      className: active ? "lect-collect-num active" : "lect-collect-num",
      href: m.hrefs.collects[i],
      "aria-label": label,
      "data-focus-key": `collect:${i + 1}`,
    });
    if (active) a.setAttribute("aria-current", "page");
    a.appendChild(el("span", { className: "lect-collect-num-mark" }, label.replace(/^본기도 /, "")));
    nav.appendChild(a);
  });
  return nav;
}

/**
 * @param {LectionaryModel} m
 * @param {boolean} [bare]  예식문 안의 본기도(ADR-059 §4). 「오늘의 본기도」 소제목이 있어 「본기도」를 적지 않고, 대체안의 번호만 둔다
 */
function buildCollects(m, bare = false) {
  if (!m.collects.length) return null;
  const section = el("section", { className: "lect-section lect-collects", "data-slot": "collect" });
  const head = el("div", { className: "lect-section-head lect-collect-head" });
  if (!bare) head.appendChild(el("h3", { className: "lect-slot" }, "본기도"));
  // 세트와 짝지어진 날은 전례독서 목록의 줄이 고른다 — 따로 번호를 두지 않는다(사용자 결정 2026-10-13, 2026-11-05).
  if (m.collects.length > 1 && !m.collectsLinked) head.appendChild(buildCollectNumbers(m));
  if (head.childNodes.length) section.appendChild(head);
  const o = m.collects[Math.max(m.collectIndex, 0)];
  const art = el("article", { className: "lect-collect chapter-text", lang: "ko" });
  art.appendChild(el("p", { className: "lect-collect-text" }, o.text));
  // 기리는 성인의 본기도와 설립 본기도(관구, 소속교회의 교구)는 고른 본기도 다음, 송영 앞이다(memorialOf, buildLectionaryModel의 foundingCollects).
  for (const mc of m.memorialCollects) art.appendChild(el("p", { className: "lect-collect-text" }, mc.text));
  wrapQuoteRuns(art, ".lect-collect-text");   // 따옴표를 옆 글자와 한 줄에(ADR-053 §2)
  section.appendChild(art);
  // 송영 — 고른 본기도(기리는 성인의 본기도가 있으면 마지막 것) 뒤에 1회(ADR-036 §3).
  section.appendChild(el("p", { className: "lect-ending chapter-text", lang: "ko" }, ENDINGS[m.ending]));
  return section;
}

/** 영광송 — 선창 ◯ 응답, 계응 시편과 같은 표지(`responsory-mark` · `verse-response`). */
/**
 * 영광송 블록의 복사 글자 — 줄마다 한 줄, 선창 줄 끝에 「 ◯」(시편 본문 복사와 같은 방식). ◯는 앞 글자와 함께 줄바꿈하지 않는
 * 상자에 들어 있어(helpers.js holdResponsoryMarks), 줄의 글자를 이은 뒤 ◯ 앞에 공백을 넣는다.
 * @param {Element} box @returns {string}
 */
function gloriaCopyText(box) {
  return [...box.querySelectorAll(".lect-gloria-line")].map((line) => {
    const copy = /** @type {Element} */ (line.cloneNode(true));
    copy.querySelectorAll(".responsory-mark").forEach((m) => { m.textContent = " ◯"; });
    return (copy.textContent || "").replace(/\u2060/g, "").replace(/ +/g, " ").trim();
  }).join("\n");
}

/**
 * @param {{ role: "leader" | "people" | null, mark: string | null } | null} [printed]  예식문의 오늘의 시편에서는 기도서에 인쇄된 송영의 기호와 말하는
 *   사람(⦿ 회중, 151, 164쪽)을 줄 앞에 보인다. 예식문의 다른 단락과 같다(ADR-059 §5). 복사한 글(`gloriaCopyText`)은 행만 읽어 그대로다
 */
function buildGloria(printed = null) {
  const box = el("div", { className: printed && printed.mark ? "lect-gloria rite-gloria" : "lect-gloria", lang: "ko", role: "group", "aria-label": "영광송" });
  if (printed && printed.mark) {
    box.appendChild(el("span", { className: riteMarkClass(printed.mark), "aria-hidden": "true" }, printed.mark));
    if (printed.role) box.appendChild(el("span", { className: "sr-only rite-role" }, `${RITE_ROLE[printed.role]}: `));
  }
  const v = el("span", { className: "lect-gloria-line" }, GLORIA.versicle);
  v.appendChild(el("span", { className: "responsory-mark", "aria-hidden": "true" }, RESPONSORY_MARK));
  box.appendChild(v);
  box.appendChild(el("span", { className: "lect-gloria-line verse-response" }, GLORIA.response));
  holdResponsoryMarks(box);   // 「께」와 ◯ 를 한 줄에(ADR-053 §2)
  return box;
}

/**
 * 괄호 선택 구절 표시 — 선택 구절인 절 `span`에 `lect-optional`을 달고, 이어진 묶음의 앞뒤에 〔 〕를 넣는다
 * (책자의 「(9-23)」 표기 — 사용자 결정 2026-10-12). `appendVerses`가 그린 뒤에 돈다.
 * 인용 칩과 병행 본문 ※는 절 `span`의 형제라서, 괄호를 `span` 안에만 넣으면 묶음 마지막 절의 칩이 〕 밖에, 첫 절 앞의 ※가
 * 〔 밖에 선다. 그래서 〕는 그 칩 뒤에, 〔는 그 ※ 앞에 둔다. 줄글 칩 뒤에는 절 사이 공백이 있으므로(views.js
 * `citePieceSpace`) 〕는 그 공백 뒤에 둔다. 칩을 감추면(설정 끔) 칩이 없는 묶음과 같은 「…. 〕」가 된다. 운문 칩은 제 줄에
 * 서는 블록이라 〕를 그 줄 끝에 CSS 생성 글자로 그리고(`.lect-chip-closes`), 칩을 감출 때 보일 〕를 절 끝에 둔다
 * (`.lect-bracket--chips-off`). 그래서 〕 요소는 묶음마다 하나다. 운문 절은 블록이라 그 앞의 ※는 절과 다른 줄에 서므로
 * 〔는 절 안에 남긴다. 모두 구현하며 정함(2026-11-08, 2026-11-09).
 * 운문 절의 〔는 절 번호(¶ 절은 ¶) 뒤에 두고 왼쪽 여백에 그린다(`.lect-bracket--hang`, 사용자 결정 2026-11-14). 절 번호 앞에
 * 두면 번호가 〔의 폭만큼 밀린다.
 * 운문 칩 줄의 〕는 칩의 일부라 마우스를 올리면 칩 배경에 들고 누르면 인용 시트가 열린다. 운문 칩은 줄 전체가 칩이라
 * 그 줄의 다른 빈자리도 같다.
 * @param {HTMLElement} article @param {number} chapter @param {(chapter: number, n: number) => boolean} isOptional
 * @param {string} [noun]  스크린 리더에 알리는 묶음의 이름. 칸의 머리에 보이는 안내와 같은 말이다(감사성찬례와 성무일과의 독서는 「선택 구절」,
 *   성무일과의 시편은 「생략할 수 있는 절」)
 */
function markOptionalVerses(article, chapter, isOptional, noun = "선택 구절") {
  const spans = /** @type {HTMLElement[]} */ ([...article.querySelectorAll(".verse[data-vref]")]);
  const optAt = (/** @type {number} */ i) => {
    const n = parseInt(spans[i].getAttribute("data-vref") || "", 10);
    return Number.isFinite(n) && isOptional(chapter, n);
  };
  // 표시 전용이다. `aria-hidden`과 `user-select: none`에 더해 복사 본문에서도 뺀다(`data-copy-omit`, verse-spec.js 직렬화, Copilot 리뷰 10회차)
  const bracket = (/** @type {string} */ glyph, extra = "") =>
    el("span", { className: `lect-bracket${extra}`, "aria-hidden": "true", "data-copy-omit": "" }, glyph);
  // 〔 〕는 화면 낭독기에 숨기므로 묶음의 처음과 끝을 글로 알린다(리뷰 2026-11-14). 화면에는 보이지 않고 복사에서도 뺀다.
  // 절 `span` 밖에 둔다(절의 글을 읽는 코드에 섞이지 않게): 시작은 첫 절과 그 앞의 ※ 앞에, 끝은 마지막 절과 그 인용 칩 뒤에.
  // 묶음 안의 ※와 인용 칩도 두 글 사이에서 읽힌다.
  const spoken = (/** @type {string} */ text) => el("span", { className: "sr-only lect-optional-sr", "data-copy-omit": "" }, text);
  spans.forEach((span, i) => {
    if (!optAt(i)) return;
    span.classList.add("lect-optional");
    if (i === 0 || !optAt(i - 1)) {
      /** @type {Element} */
      let lead = span;
      while (lead.previousElementSibling?.classList.contains("parallel-anchor")) lead = lead.previousElementSibling;
      // 운문의 절 번호(와 ¶)는 제자리에서 왼쪽 여백으로 옮겨 그리므로(style.css `.verse-poetry .verse-num`) 〔를 그 앞에 두면
      // 번호가 〔의 폭만큼 밀린다. 〔는 번호 뒤에 두고, 본문의 첫 글자가 다른 줄과 맞도록 여백에 그린다
      // (`.lect-bracket--hang`, 사용자 결정 2026-11-14).
      const mark = span.firstElementChild;
      const hang = span.classList.contains("verse-poetry") && mark === span.firstChild && !!mark?.matches(".verse-num, .versicle-mark");
      const open = bracket("〔", hang ? " lect-bracket--hang" : "");
      if (lead !== span && !span.classList.contains("verse-poetry")) lead.before(open);
      else if (hang && mark) mark.after(open);
      else span.insertBefore(open, span.firstChild);
      (open.parentNode === span ? lead : open).before(spoken(`${noun} 시작. `));
    }
    if (i === spans.length - 1 || !optAt(i + 1)) {
      const chip = span.nextElementSibling;
      const close = bracket("〕");
      if (!chip || !chip.classList.contains("cite-chip")) { span.appendChild(close); span.after(spoken(` ${noun} 끝.`)); }
      else if (chip.classList.contains("cite-chip--poetry")) {
        span.appendChild(bracket("〕", " lect-bracket--chips-off"));
        chip.classList.add("lect-chip-closes");
        chip.after(spoken(` ${noun} 끝.`));
      } else {
        const gap = chip.nextSibling;
        (gap && gap.nodeType === Node.TEXT_NODE && /^\s+$/.test(gap.textContent || "") ? gap : chip).after(close);
        close.after(spoken(` ${noun} 끝.`));
      }
    }
  });
}

/**
 * 글(`article`)을 넘어 이어지는 선택 구절 묶음의 낭독기 안내를 하나로 잇는다 — 앞 글의 마지막 절과 바로 다음 글의 첫 절이
 * 모두 선택 구절이고 본문이 실제로 이어지면 그 사이의 「선택 구절 끝」과 「선택 구절 시작」을 지운다(리뷰 2026-11-14).
 * 이어지는 경우는 둘이다: 앞 장의 마지막 절(`data-chapter-last`) 뒤에 다음 장의 1절이 오거나, 같은 장에서 절 번호가 하나
 * 늘어난다(한 장을 발췌 둘로 그린 경우). 사이에 다른 요소(읽지 못한 장의 안내)가 있거나 경계의 절이 반절로 잘렸으면
 * (`data-halves`) 그대로 둔다. 절 `span`의 `data-vref`는 줄마다 글자가 붙으므로(「66b」) 번호만 읽는다. 장의 마지막이 병합
 * 절이면 번호가 달라 잇지 않는다. 화면의 〔 〕는 글마다 따로 둔다.
 * @param {HTMLElement} section
 */
function joinOptionalRuns(section) {
  const articles = /** @type {HTMLElement[]} */ ([...section.querySelectorAll("article.chapter-text")]);
  const num = (/** @type {Element} */ v) => parseInt(v.getAttribute("data-vref") || "", 10);
  const halved = (/** @type {HTMLElement} */ article, /** @type {number} */ n) =>
    (article.dataset.halves || "").split(",").some((h) => parseInt(h, 10) === n);
  for (let i = 0; i + 1 < articles.length; i++) {
    const a = articles[i];
    const b = articles[i + 1];
    if (a.nextElementSibling !== b) continue;
    const before = [...a.querySelectorAll(".verse[data-vref]")];
    const last = before[before.length - 1];
    const first = b.querySelector(".verse[data-vref]");
    if (!last || !first || !last.classList.contains("lect-optional") || !first.classList.contains("lect-optional")) continue;
    const chapterA = Number(a.dataset.chapter);
    const chapterB = Number(b.dataset.chapter);
    const contiguous = chapterB === chapterA + 1 ? num(last) === Number(a.dataset.chapterLast) && num(first) === 1
      : chapterB === chapterA && num(first) === num(last) + 1;
    if (!contiguous || halved(a, num(last)) || halved(b, num(first))) continue;
    const ends = a.querySelectorAll(".lect-optional-sr");
    const starts = b.querySelectorAll(".lect-optional-sr");
    if (ends.length) ends[ends.length - 1].remove();
    if (starts.length) starts[0].remove();
  }
}

/**
 * 반절(상 → `a` · 하 → `b`, ADR-037 §1)을 경계 표대로 그린다(엔진 `findHalfVerse` — 데이터
 * `lectionary/half-verses.json`, 사용자 결정 2026-10-22). 표는 줄 경계를 주거나(상은 그 줄까지, 하는 그 줄부터) 줄
 * 안의 경계 문구를 준다(상은 문구까지, 하는 문구부터 — 한 줄 절도 나눈다). 표에 없거나 「전체」인 반절, 표와 줄이
 * 맞지 않는 절은 절 전체를 그대로 둔다(`halfVerseLines`).
 * 남은 첫 줄로 절 번호(`sup.verse-num` · U+2060)와 id 를 옮기고, 번호를 「35하」처럼 적는다(사용자 결정
 * 2026-10-22 — 독서 제목과 복사 출처, 게시글과 같게). 뒷줄을 버리면 선창 끝 ◯ 도 뗀다. 자른 절은 article 의
 * `data-halves`(「35b」)에 적어 복사 출처가 읽는다(`copyCitation`).
 * @param {HTMLElement} article @param {string} verseSpec @param {string} bookId @param {number} chapter
 */
function trimHalfVerses(article, verseSpec, bookId, chapter) {
  /** @type {string[]} */
  const trimmed = [];
  for (const tok of String(verseSpec || "").split(",")) {
    const m = /^(\d+)([ab])$/.exec(tok.trim());
    if (!m) continue;
    const half = m[2] === "a" ? "a" : "b";
    // 그 번호의 본절만 — 같은 번호의 ¶ 구절(「35_v」) · 그리스어 · 옮겨 실린 절은 인스턴스 키가 「35_」로 시작한다
    const spans = /** @type {HTMLElement[]} */ ([...article.querySelectorAll(`.verse[data-vkey^="${m[1]}/"]`)]);
    const keep = halfVerseLines(spans.length, findHalfVerse(bookId, chapter, Number(m[1]), half));
    if (!keep) continue;
    const first = spans[keep.first], last = spans[keep.last];
    if (keep.cut !== null && keep.text && !cutLineText(spans[keep.cut], keep.text, half === "b")) continue;
    if (first !== spans[0]) {
      // 절 번호 · id 를 남는 첫 줄로 — sup 뒤의 U+2060 과 병행 ※ 도 함께(`lineLead`)
      for (const n of lineLead(spans[0]).reverse()) first.insertBefore(n, first.firstChild);
      first.id = spans[0].id;
      dropSiblings(spans[0], /** @type {Element} */ (first.previousElementSibling));
    }
    if (last !== spans[spans.length - 1]) {
      last.querySelectorAll(".responsory-mark").forEach((n) => {
        // The no-break space that held ◯ to the last word (views.js appendVerses) goes back to a space: a line-end
        // no-break space does not hang past the edge like a space does, so it could push that word to a line of its own.
        // The text right before ◯ in the line — inside the ◯ box it can sit in a cut search highlight, not beside ◯.
        const walker = document.createTreeWalker(last, NodeFilter.SHOW_TEXT);
        /** @type {Text | null} */
        let before = null;
        for (let t = walker.nextNode(); t && !n.contains(t); t = walker.nextNode()) before = /** @type {Text} */ (t);
        if (before?.data.endsWith("\u00a0")) before.data = `${before.data.slice(0, -1)} `;
        // The box that held ◯ to the letter before it (helpers.js holdResponsoryMarks) goes too, its letters left in place.
        const hold = n.parentElement?.classList.contains("responsory-hold") ? n.parentElement : null;
        n.remove();
        hold?.replaceWith(...hold.childNodes);
      });
      dropSiblings(/** @type {Element} */ (last.nextElementSibling), spans[spans.length - 1]);
    }
    const num = first.querySelector(".verse-num");
    if (num) num.setAttribute("data-v", `${num.getAttribute("data-v") || m[1]}${half === "a" ? "상" : "하"}`);
    trimmed.push(`${m[1]}${half}`);
  }
  if (trimmed.length) article.setAttribute("data-halves", trimmed.join(","));
}

/**
 * 잘린 따옴표를 채울 토막(helpers.js `fillMissingQuotes`, ADR-038 §3 「독서 렌더」). 그린 장마다 고른 절의 줄을 모으고, 본문에서
 * 이어지는 절끼리(`verseRuns`) 줄을 잇는다. 장의 마지막 절에서 다음 장 1절로 넘어가도 이어진다. 줄은 `data-vkey`의 「/」 앞(인스턴스
 * 키)으로 고른 절에 맞춘다. 줄이 남지 않은 절(지운 화자 줄만이던 절)은 건너뛴다.
 * @param {ReadonlyArray<{ article: HTMLElement, run: ReturnType<typeof slotVerseRuns>[number] }>} drawn
 * @returns {HTMLElement[][]}
 */
function quoteGroups(drawn) {
  const picks = drawnPicks(drawn);
  return verseRuns(picks).map((g) => g.flatMap((i) => picks[i].lines));
}

/**
 * 그린 장마다 고른 절과 그 절의 줄(`quoteGroups`, `breakAtExcerptGaps`). 줄은 `data-vkey`의 「/」 앞(인스턴스 키)으로 고른 절에 맞추고,
 * 줄이 남지 않은 절(지운 화자 줄만이던 절)은 뺀다.
 * @param {ReadonlyArray<{ article: HTMLElement, run: ReturnType<typeof slotVerseRuns>[number] }>} drawn
 * @returns {DrawnPick[]}
 */
function drawnPicks(drawn) {
  /** @type {DrawnPick[]} */
  const picks = [];
  for (const { article, run } of drawn) {
    if (!run.data) continue;
    /** @type {Map<string, HTMLElement[]>} */
    const linesOf = new Map();
    for (const line of /** @type {NodeListOf<HTMLElement>} */ (article.querySelectorAll(".verse[data-vkey]"))) {
      const key = (line.getAttribute("data-vkey") || "").split("/")[0];
      linesOf.set(key, [...(linesOf.get(key) || []), line]);
    }
    const verses = run.data.verses;
    run.verses.forEach((verse, i) => {
      const lines = linesOf.get(run.keys[i]);
      if (lines?.length) picks.push({ chapter: run.chapter, verses, verse, key: run.keys[i], lines, article });
    });
  }
  return picks;
}

/**
 * 발췌가 건너뛴 자리의 다음 절을 새 단락으로 시작한다(ADR-038 §3 「독서 렌더」, 사용자 결정 2026-12-24). 줄글이면 단락 사이의 간격
 * (`.paragraph-break`), 운문 줄이면 연 사이의 간격(`.stanza-break`)이다. 그 자리에 같거나 더 큰 간격이 이미 있으면(¶ 단락, 연 구분)
 * 그대로 두고, 더 작은 간격(운문의 행 구분)이면 바꾼다. 줄 요소와 그 차례, `data-vkey`는 건드리지 않는다(읽은 절을 재는 줄 요소, #1092).
 * 다음 토막이 다른 글(`article`, 장을 넘는 발췌)에서 시작하면 그 글이 바로 앞 글에 이어 그려졌을 때만 글의 위에 같은 간격을 둔다
 * (`.lect-gap-before`). 사이에 시편 제목이나 영광송이 있으면 이미 떨어져 있다. 반절을 자르고 화자 줄을 지운 뒤에 실행한다.
 * @param {ReadonlyArray<{ article: HTMLElement, run: ReturnType<typeof slotVerseRuns>[number] }>} drawn
 */
function breakAtExcerptGaps(drawn) {
  const picks = drawnPicks(drawn);
  const runs = excerptGapRuns(picks);
  for (let r = 1; r < runs.length; r++) {
    const pick = picks[runs[r][0]];
    const before = picks[runs[r - 1][runs[r - 1].length - 1]];
    const line = pick.lines[0];
    const stanza = line.classList.contains("verse-poetry");
    if (pick.article !== before.article) {
      if (pick.article.previousElementSibling === before.article) pick.article.classList.add("lect-gap-before", ...(stanza ? ["lect-gap-before--stanza"] : []));
      continue;
    }
    // 줄글 절 앞의 병행 ※는 절 밖, 절 바로 앞에 있다(views.js appendVerses). 간격은 그 앞이다
    /** @type {Element} */
    let at = line;
    while (at.previousElementSibling?.classList.contains("parallel-anchor")) at = at.previousElementSibling;
    /** @type {Element[]} */
    const marks = [];
    for (let n = at.previousElementSibling; breakRank(n) >= 0; n = /** @type {Element} */ (n).previousElementSibling) marks.push(/** @type {Element} */ (n));
    const want = stanza ? "stanza-break" : "paragraph-break";
    if (marks.some((m) => breakRank(m) >= BREAK_RANK[want])) continue;
    marks.forEach((m) => m.remove());
    at.before(el("span", { className: want, role: "presentation" }));
  }
}

// 아가의 화자 줄 — 데이터에서 시행 한 줄을 차지한다(「(신부)」 「(신랑)」 「(합창단)」 「(신부와 신랑)」).
const SPEAKER_LINE = /^\([^()]+\)$/;
// 줄 사이 구분 표지의 세기 — 화자 줄을 지운 자리에 둘이 맞닿으면 센 쪽을 남긴다.
const BREAK_RANK = { "hemistich-break": 0, "paragraph-break": 1, "stanza-break": 2 };

/** @param {Element | null} n @returns {number} 구분 표지가 아니면 -1 */
function breakRank(n) {
  if (!n) return -1;
  for (const [cls, rank] of Object.entries(BREAK_RANK)) if (n.classList.contains(cls)) return rank;
  return -1;
}

/**
 * 읽은 것을 세는 표지(ADR-078 §5, 설계 verse-reading-progress §8). 글에 책의 식별자(`data-book-id`)와 그 장 파일의 단위 수(`data-units`)를,
 * 줄마다 그 장 파일의 단위 번호(`data-unit`, `verses`의 차례)를 단다. 단위 번호는 장 전체의 인스턴스 키(`verseInstanceKeys`)로 찾는다.
 * 발췌의 키로 찾으면 같은 번호의 절이 여럿인 장에서 차례가 어긋난다. 전례시편이면 시편의 단위로 바꾸는 대조표도 단다(데이터 ADR-039 v2.2).
 * 반절 자르기(`trimHalfVerses`)와 화자 줄 지우기 앞에 돌아, 남은 줄이 제 단위를 지닌다. 화면에 실린 반쪽의 줄이 모두 읽히면 그 단위를
 * 센다(사용자 결정 2026-12-24).
 * @param {HTMLElement} article @param {string} bookId @param {BibleChapter} data
 */
function markReadingUnits(article, bookId, data) {
  const verses = data.verses || [];
  article.setAttribute("data-book-id", bookId);
  article.setAttribute("data-units", String(verses.length));
  if (bookId === "lps" && Array.isArray(data.psalm_units) && Number.isSafeInteger(data.psalm_unit_count)) {
    article.setAttribute("data-psalm-units", JSON.stringify(data.psalm_units));
    article.setAttribute("data-psalm-unit-count", String(data.psalm_unit_count));
  }
  const index = new Map(verseInstanceKeys(verses).map((key, i) => [key, i]));
  for (const line of article.querySelectorAll(".verse[data-vkey]")) {
    const vkey = line.getAttribute("data-vkey") || "";
    const unit = index.get(vkey.slice(0, vkey.indexOf("/")));
    if (unit !== undefined && vkey.includes("/")) line.setAttribute("data-unit", String(unit));
  }
}

/**
 * 봉독면에서 장 본문의 읽기 표지를 뺀다(사용자 결정 2026-11-08). 긴 시편의 부(部) 소제목 「(N)」(`.psalm-section`)과
 * 아가의 화자 줄이다. 둘 다 장 본문(/lps, /song)에는 그대로 있다. 반절 자르기(`trimHalfVerses`)가 데이터의 줄 수를
 * 세므로 그 뒤에, 선택 구절 괄호(`markOptionalVerses`)가 이웃 줄을 보므로 그 앞에 돈다. 화자 줄이 절의 첫 줄이면
 * 절 번호와 id 를 그 절의 다음 줄로 옮긴다(지금 데이터에는 없다). 화자 줄 앞뒤의 구분 표지는 센 쪽 하나만 남긴다.
 * @param {HTMLElement} article @param {string} bookId
 */
function dropReadingMarks(article, bookId) {
  article.querySelectorAll(".psalm-section").forEach((n) => n.remove());
  if (bookId !== "song") return;
  for (const span of /** @type {HTMLElement[]} */ ([...article.querySelectorAll(".verse[data-vkey]")])) {
    const text = [...span.childNodes]
      // 어절 없는 주석의 ※(`.note-anchor--variant`)는 절 마지막 줄 끝에 붙는다. 그 줄이 화자 줄이어도 화자 줄로 알아보게 글자로 세지
      // 않는다(코드 리뷰 2026-11-09, 구현하며 정함). 화자 줄과 함께 지워질 주석은 실데이터 유닛 테스트가 막는다(지금은 없다).
      .filter((n) => n.nodeType === Node.TEXT_NODE || !(n instanceof HTMLElement && n.matches(".verse-num, .versicle-mark, .pilcrow, .note-anchor--variant, .parallel-anchor")))
      .map((n) => n.textContent).join("").replace(/\u2060/g, "").trim();
    if (!SPEAKER_LINE.test(text)) continue;
    if (span.id) {
      const key = (span.getAttribute("data-vkey") || "").split("/")[0];
      const heir = /** @type {HTMLElement[]} */ ([...article.querySelectorAll(".verse[data-vkey]")])
        .find((s) => (s.getAttribute("data-vkey") || "").startsWith(`${key}/`)
          && !!(span.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING));
      if (!heir) continue;
      for (const n of lineLead(span).reverse()) heir.insertBefore(n, heir.firstChild);
      heir.id = span.id;
    }
    // 빈 줄(연 구분) 뒤의 줄 앞에는 연 구분과 시행 구분이 함께 온다 — 양옆의 연속한 표지를 모두 모은다
    /** @type {Element[]} */
    const before = [], after = [];
    let n = span.previousElementSibling;
    for (; breakRank(n) >= 0; n = /** @type {Element} */ (n).previousElementSibling) before.push(/** @type {Element} */ (n));
    const head = n;
    n = span.nextElementSibling;
    for (; breakRank(n) >= 0; n = /** @type {Element} */ (n).nextElementSibling) after.push(/** @type {Element} */ (n));
    const tail = n;
    span.remove();
    const marks = [...before, ...after];
    if (!head || !tail) marks.forEach((m) => m.remove());
    else if (before.length && after.length) {
      const keep = marks.reduce((a, b) => (breakRank(b) > breakRank(a) ? b : a));
      marks.forEach((m) => { if (m !== keep) m.remove(); });
    }
  }
}

/**
 * 줄머리 — 절 번호(`sup.verse-num`)나 ¶ 표시(`.versicle-mark`), 그 뒤의 U+2060, 운문 절 첫 행의 병행 ※(`.parallel-anchor`,
 * 절 번호 뒤에 있다. ADR-027 §2 「화면」). 반절이나 화자 줄을 지워 첫 줄을 버리면 남는 첫 줄로 함께 옮기고, 줄 안에서 앞을 자르면
 * 그 뒤부터 지운다. 줄의 글자로 세지 않는다.
 * @param {Element} span @returns {ChildNode[]} 문서 차례
 */
function lineLead(span) {
  return [...span.childNodes].filter((n) => n instanceof HTMLElement
    ? n.matches(".verse-num, .versicle-mark, .parallel-anchor")
    : n.nodeType === Node.TEXT_NODE && n.textContent === "\u2060");
}

/** 형제 요소 `from`부터 `to`까지(둘 다 포함, 문서 순서) 지운다 — 버리는 줄과 그 사이의 시행 · 단락 · 연 구분 표지. */
function dropSiblings(/** @type {Element} */ from, /** @type {Element} */ to) {
  for (let n = /** @type {Element | null} */ (from); n; ) {
    const next = n.nextElementSibling;
    n.remove();
    if (n === to) break;
    n = next;
  }
}

/**
 * 한 줄 span 안에서 경계 문구를 찾아 앞(하) 또는 뒤(상)를 지운다. 본문 글자만 센다 — 절 번호(CSS 로 그린다) ·
 * U+2060 · ¶ · ◯ · 어절 없는 주석의 ※(`.note-anchor--variant`) · 병행 ※(`lineLead`)는 문구에 들지 않는다(표의 문구는 데이터의 본문
 * 글자다). 문구가 그 줄에 꼭 한 번 나오지 않으면 false — 절 전체가 남는다. 상을 자르면 줄 끝 공백도 잘리므로 한 칸을
 * 되돌려 다음 절과 띄운다(`appendVerses`의 줄 끝 공백).
 * 주석은 이보다 먼저 감싼다(`buildReading`). 경계가 어절 주석 안에 떨어지면 그 주석을 풀어 보통 글자로 두고 자른다.
 * 어절의 반쪽에 온전한 어절을 가리키는 주석 단추(`data-note-anchor`, `aria-label`)를 남기지 않으려는 것이고, 본문은
 * 경계 표대로 그린다(사용자 결정 2026-10-22). 자르기를 포기하면 독서에 없는 글이 보인다. 지금 데이터에는 그런 절이 없고
 * 실데이터 유닛 테스트가 막는다(구현하며 정함 2026-11-08).
 * @param {HTMLElement} span @param {string} text @param {boolean} keepTail 하(문구부터 남긴다)
 */
function cutLineText(span, text, keepTail) {
  /** @type {Array<[Text, number]>} */
  const nodes = [];
  let joined = "";
  const walker = document.createTreeWalker(span, NodeFilter.SHOW_TEXT);
  for (let n = /** @type {Text | null} */ (walker.nextNode()); n; n = /** @type {Text | null} */ (walker.nextNode())) {
    if (n.textContent === "\u2060" || n.parentElement?.closest(".verse-num, .pilcrow, .versicle-mark, .responsory-mark, .note-anchor--variant, .parallel-anchor")) continue;
    nodes.push([n, joined.length]);
    joined += n.textContent;
  }
  const at = joined.indexOf(text);
  if (at < 0 || joined.indexOf(text, at + 1) >= 0) return false;
  const pos = keepTail ? at : at + text.length;
  const hit = nodes.filter(([, s]) => s <= pos).pop();
  if (!hit) return false;
  const [node, offset] = hit;
  const cut = pos - offset;
  const anchor = node.parentElement?.closest(".note-anchor");
  if (anchor) {
    // The anchor's text can be several nodes (helpers.js wrapQuoteRuns splits it), so a boundary at the start of one of
    // them is still inside the anchor: compare with where the anchor's whole text starts and ends.
    const inside = nodes.filter(([n]) => anchor.contains(n));
    const [lastNode, lastStart] = inside[inside.length - 1];
    if (pos > inside[0][1] && pos < lastStart + lastNode.length) anchor.replaceWith(...anchor.childNodes);
  }
  // At offset 0 the range stops before the line's child that holds the node, so a note anchor that begins right at the
  // boundary goes whole to its side instead of leaving an empty button behind. It does not climb out of a ◯ box
  // (helpers.js holdResponsoryMarks) the node does not begin: the box can hold the last word's quote run before the node,
  // and cutting before the whole box took that word to the wrong side (review 2026-11-24).
  /** @type {Node} */
  let top = node;
  while (top.parentNode && top.parentNode !== span) {
    const parent = top.parentNode;
    // Nor out of a quote run (helpers.js wrapQuoteRuns) the node does not begin: a run can be several nodes, and cutting
    // before the whole run would take its head to the wrong side (「‘구원」 of 「‘구원’이라」 cut at 「’이라」).
    if (parent instanceof Element && parent.matches(".responsory-hold, .quote-run") && parent.firstChild !== top) break;
    top = parent;
  }
  const range = document.createRange();
  if (keepTail) {
    // 줄머리(절 번호 · U+2060 · 병행 ※) 뒤부터 문구 앞까지 — 줄 머리의 ¶ 도 버리는 앞부분에 든다
    const lead = lineLead(span).pop();
    if (lead) range.setStartAfter(lead); else range.setStart(span, 0);
    if (cut === 0) range.setEndBefore(top); else range.setEnd(node, cut);
  } else {
    if (cut === 0) range.setStartBefore(top); else range.setStart(node, cut);
    range.setEndAfter(/** @type {Node} */ (span.lastChild));
  }
  range.deleteContents();
  // A ◯ box whose ◯ was cut off holds nothing to the line any more: its letters go back to the line.
  span.querySelectorAll(".responsory-hold").forEach((h) => {
    if (!h.querySelector(".responsory-mark")) h.replaceWith(...h.childNodes);
  });
  if (!keepTail) span.appendChild(document.createTextNode(" "));
  return true;
}

/**
 * 감사성찬례 탭의 독서 한 자리. 괄호 선택 구절 세트에 합쳐진 자리는 긴 본문을 싣고 짧은 본문이 어디까지인지 적는다.
 * @param {LectionaryModel} m @param {ReadingSlot} slot @param {Map<string, BibleChapter | null>} chapters
 */
function buildReading(m, slot, chapters) {
  return buildReadingSection(slot, chapters, { shortSlot: shortSlotOf(m, slot), target: true });
}

/**
 * 괄호 선택 구절 세트에 합쳐진 자리의 짧은 바탕(표기가 같으면 null). 감사성찬례 탭의 독서와 예식문의 독서가 같이 쓴다.
 * @param {LectionaryModel} m @param {ReadingSlot} slot @returns {ReadingSlot | null}
 */
function shortSlotOf(m, slot) {
  const shortRaw = m.shortGroup ? m.shortGroup.readings.find((r) => r && r.slot === slot.slot) || null : null;
  return shortRaw && shortRaw.label !== slot.label ? shortRaw : null;
}

/**
 * 성무일과 탭의 한 칸(ADR-060 §1). 본문은 감사성찬례 독서와 같은 방식으로 그린다(`buildReadingSection`). 이름은 구약, 서신, 복음이고
 * (`OFFICE_SLOT_LABEL`), 생략할 수 있는 절은 〔 〕로 묶고, 시편이 여럿이면 시편마다 제목을 단다. 「또는」이 있는 칸은 칩으로 하나를 골라
 * 싣는다(사용자 결정 2026-12-01). 칩은 칸의 이름 바로 아래에 두고(예식문에서는 소제목 아래, 독서를 알리는 말 앞), 처음에는 앞의 것이다.
 * 칩의 글자는 표의 표기이고(「루가 24:13-35」), 주소는 `o.pickHref`가 낸다. 주소를 주지 않으면 칩 없이 고른 것만 싣는다.
 * 성무일과의 시편은 독서만 보든 예식문으로 보든 한 편마다 영광송을 붙인다(`o.gloriaEach`, ADR-060 §1). 예식문 안에서는(`o.bare`) 자리 이름을
 * 적지 않고, 본문 앞에 `o.lead`가 낸 줄(독서를 알리는 말)을 둔다(ADR-059 §3).
 * @param {OfficeReading} reading @param {Map<string, BibleChapter | null>} chapters
 * @param {{
 *   bare?: boolean, gloriaEach?: boolean, gloriaPrinted?: { role: "leader" | "people" | null, mark: string | null } | null,
 *   lead?: (piece: OfficePiece) => HTMLElement | null, idTag?: string,
 *   pick?: number, pickHref?: (k: number) => string,
 * }} [o]  `pick`은 「또는」이 있는 칸에서 고른 것의 차례(0부터)다. 범위 밖이면 앞의 것이다
 * @returns {HTMLElement[]}
 */
function buildOfficeReading(reading, chapters, o = {}) {
  const pieces = [reading, ...(reading.or || [])];
  const at = o.pick && o.pick > 0 && o.pick < pieces.length ? o.pick : 0;
  const piece = pieces[at];
  const pickHref = o.pickHref;
  const nav = pieces.length > 1 && pickHref
    ? buildChoiceNav(OFFICE_SLOT_LABEL[reading.slot] || reading.slot, pieces.map((x) => x.label), at, pickHref, `pick-${reading.slot}`,
      o.bare ? "rite-choice office-choice" : "office-choice")
    : null;
  /** @type {HTMLElement[]} */
  const out = [];
  if (nav && o.bare) out.push(nav);
  const lead = o.lead ? o.lead(piece) : null;
  if (lead) out.push(lead);
  /** @type {ReadingSlot} */
  const slot = { slot: reading.slot, bookId: piece.bookId, label: piece.label, refs: piece.refs };
  const isOptional = officeOptionalTest(piece, reading.slot);
  out.push(buildReadingSection(slot, chapters, {
    bare: o.bare, gloriaEach: o.gloriaEach, gloriaPrinted: o.gloriaPrinted,
    slotLabel: OFFICE_SLOT_LABEL[reading.slot] || reading.slot,
    isOptional, optionalNote: isOptional ? OFFICE_OPTIONAL_NOTE[reading.slot === "psalm" ? "psalm" : "reading"] : null,
    optionalNoun: reading.slot === "psalm" ? OFFICE_PSALM_OPTIONAL_NOUN : undefined,
    psalmHeads: officePsalmHeads(piece, reading.slot),
    choice: o.bare ? null : nav,
    idTag: o.idTag || reading.slot,
    target: true,
  }));
  return out;
}

/**
 * 고르는 칩의 줄(예식문의 초대 시편 ADR-059 §3, 「또는」이 있는 칸 ADR-060 §1). 감사성찬례 탭의 독서 목록을 접었을 때 남는 이름 칩과 같은
 * 부품이다. 보이는 글자가 이름 전체라 접근 가능한 이름과 같다(WCAG 2.5.3). 누르면 이 화면을 다시 그리고 포커스를 같은 칩에 돌려준다
 * (`data-focus-key`). 칩의 글자가 번호뿐인 줄(부활밤 구약 독서 「1」)은 `labels`가 스크린 리더의 이름이고(「1) 천지창조」), 보이는 글자가 그 이름의
 * 앞에 있다(WCAG 2.5.3).
 * @param {string} name  줄의 이름(스크린 리더) @param {string[]} titles @param {number} selected  고른 칩(0부터)
 * @param {(k: number) => string} hrefOf @param {string} focusKey @param {string} className
 * @param {string[]} [labels]  칩마다 스크린 리더에 들리는 이름(없으면 `titles`)
 */
function buildChoiceNav(name, titles, selected, hrefOf, focusKey, className, labels) {
  const nav = el("nav", { className: `lect-collect-nums lect-cards-pills ${className}`, "aria-label": name });
  titles.forEach((title, k) => {
    const active = k === selected;
    const a = el("a", {
      className: active ? "lect-collect-num active" : "lect-collect-num",
      href: hrefOf(k),
      "aria-label": labels?.[k] || title,
      "data-focus-key": `${focusKey}:${k + 1}`,
    });
    if (active) a.setAttribute("aria-current", "page");
    a.appendChild(el("span", { className: "lect-collect-num-mark" }, title));
    nav.appendChild(a);
  });
  return nav;
}

/**
 * 독서 한 자리의 구역: 이름과 표기, 본문. 감사성찬례 탭과 성무일과 탭이 같이 쓴다.
 * @param {ReadingSlot} slot @param {Map<string, BibleChapter | null>} chapters
 * @param {{
 *   slotLabel?: string, shortSlot?: ReadingSlot | null,
 *   isOptional?: ((chapter: number, n: number) => boolean) | null, optionalNote?: string | null,
 *   psalmHeads?: Array<{ text: string, optional: boolean }> | null, idTag?: string, optionalNoun?: string,
 *   bare?: boolean, gloriaEach?: boolean, gloriaPrinted?: { role: "leader" | "people" | null, mark: string | null } | null,
 *   choice?: HTMLElement | null, gloriaEnd?: boolean, target?: boolean,
 * }} [o]  `shortSlot`은 괄호 선택 구절 세트의 짧은 바탕이고(감사성찬례), `isOptional`과 `optionalNote`는 데이터가 적은 생략할 수 있는 절과 그 안내다
 *   (성무일과). `psalmHeads`는 조각(`refs`)마다 다는 시편 제목이다. `idTag`는 절 `id`의 접두에 쓰는 자리 이름이다.
 *   `bare`는 예식문 안의 본문이다(ADR-059 §3). 자리 이름, 표기, 송가 이름을 머리에 적지 않고(예식문의 소제목 줄과 제목이 맡는다. ADR-059 §5)
 *   머리에 적을 것이 없으면 머리를 두지 않으며, 영광송을 붙이지 않는다. `choice`는 「또는」이 있는 칸의 칩이고 머리 아래에 둔다(ADR-060 §1).
 *   `gloriaEach`는 성무일과의 시편처럼 시편 한 편이 끝날 때마다 영광송을 붙인다. `gloriaEnd`는 예식문 안에서도(`bare`) 감사성찬례 탭의 시편처럼
 *   끝에 한 번 붙인다(감사성찬례 예식문의 시편, 설계 docs/design/eucharist-rite.md §6). `target`은 그 탭이 그날 읽는 시편과 독서의 칸이다. 이번 주
 *   줄의 판정이 이 칸의 줄을 모두 읽었는지 본다(`data-office-target`, ADR-103 설계 §5 「재는 줄과 판정의 대상」).
 */
function buildReadingSection(slot, chapters, o = {}) {
  const section = el("section", { className: "lect-section lect-reading", "data-slot": slot.slot });
  if (o.target) section.setAttribute("data-office-target", slot.slot);
  // 복사 출처(copyCitation)가 읽는 표지 — 전례시편 · 송가는 기도서 번역이라 「(대한성공회 기도서)」로 적는다(ADR-037 §1 · §3 · 사용자 결정 2026-10-13)
  if (slot.bookId === "lps" || slot.bookId === "cant") section.setAttribute("data-liturgical", "");
  const head = el("div", { className: "lect-section-head" });
  if (!o.bare) head.appendChild(el("h3", { className: "lect-slot" }, o.slotLabel || SLOT_LABEL[slot.slot] || slot.slot));
  if (!o.bare && !o.choice) head.appendChild(el("span", { className: "lect-ref" }, slot.label || ""));
  const refs = slot.refs || [];
  const lastRef = refs.length ? refs[refs.length - 1] : null;
  const lastChapter = lastRef ? chapters.get(`${slot.bookId}:${lastRef.chapter}`) : null;
  if (slot.bookId === "cant") {
    // 송가 이름은 책 목록(books.json)에서만 읽는다(ADR-047 §5) — 장 화면, 검색과 같은 이름이다
    const cantBook = (getBooksCache() ?? []).find((b) => b.id === "cant");
    const title = lastRef ? chapterTitle(cantBook, lastRef.chapter) : null;
    if (title && !o.bare && !(slot.label || "").includes(title)) head.appendChild(el("span", { className: "lect-canticle" }, title));
    // 송가는 장 번호가 성서의 장이 아니다 — 출처는 송가 이름 + 고른 절(「즈가리야 송가 1-3」)
    if (title) section.setAttribute("data-canticle", title);
  }
  // 괄호 선택 구절 세트에 합쳐진 슬롯 — 긴 본문을 싣고 짧은 본문이 어디까지인지 적는다.
  const shortSlot = o.shortSlot || null;
  const note = shortSlot ? `〔 〕 안은 선택 구절 — 짧게 읽으면 ${shortSlot.label}` : o.optionalNote || null;
  if (note) head.appendChild(el("span", { className: "lect-caption lect-optional-note" }, note));
  const isOptional = o.isOptional || optionalVerseTest(slot, shortSlot);
  const marksOptional = !!shortSlot || !!o.isOptional;
  if (head.childNodes.length) section.appendChild(head);
  // 「또는」이 있는 칸의 칩(ADR-060 §1). 칩이 장절을 보이므로 머리에는 장절을 적지 않는다
  if (o.choice) section.appendChild(o.choice);

  // ref 마다 한 <article> — 같은 장의 ref 둘이 겹치면 한 번만(키는 장 + 절 인스턴스, `slotVerseRuns`).
  /** @type {Array<{ article: HTMLElement, run: ReturnType<typeof slotVerseRuns>[number] }>} */
  const drawn = [];
  slotVerseRuns(slot, (ch) => chapters.get(`${slot.bookId}:${ch}`)).forEach((run, i, runs) => {
    const psalm = o.psalmHeads ? o.psalmHeads[i] : null;
    if (psalm) {
      const title = el("h4", { className: "lect-psalm" }, psalm.text);
      if (psalm.optional) title.appendChild(el("span", { className: "lect-psalm-optional" }, OFFICE_OPTIONAL_LABEL));
      section.appendChild(title);
    }
    if (!run.data) {
      // 안쪽 책 id 대신 독서 라벨, 화면을 그릴 때 함께 나오는 정적 문구라 live region 이 아니다(자체 리뷰 2026-10-13)
      // 예식문의 송가 칸은 표기가 없다(이름은 위의 제목이 맡는다). 그때는 줄표 없이 적는다
      section.appendChild(el("p", { className: "lect-missing" }, `본문을 불러오지 못했습니다${slot.label ? ` — ${slot.label}` : ""}`));
      return;
    }
    if (!run.verses.length) return;
    // `data-chapter-last` = 그 장의 실제 마지막 절(병합 절은 끝 번호) — 복사 참조가 장 경계에서 정말 이어지는지 가리는 기준
    const chapterLast = run.data.verses.reduce((mx, v) => Math.max(mx, Number(v.range_end) || v.number), 0);
    const article = el("article", { className: "chapter-text", lang: "ko", "data-chapter": String(run.chapter), "data-chapter-last": String(chapterLast), "data-book": run.data.book_name_ko || slot.bookId });
    // 생략할 수 있는 시편 한 편은 판정의 대상에서 뺀다. 줄에는 표시가 없어 그 시편의 글에 표시를 둔다(ADR-103 설계 §5)
    if (psalm?.optional) article.setAttribute("data-optional-psalm", "");
    // 이 번역에 없는 절 번호(장 전체 기준 — 발췌가 건너뛴 절과 다르다) — 복사 출처가 그 자리에서 구간을 끊지 않게(사용자 결정 2026-10-14)
    const absent = absentVerseNumbers(run.data.verses);
    if (absent.length) article.setAttribute("data-absent", absent.join(","));
    // 인용 칩, 병행 본문 ※, 주석은 장 화면과 같은 함수로 늘 그리고, 설정 「인용·주석 표시」(`body.cites-shown`)가 보이고
    // 감춘다(ADR-038 §3). 설정을 바꿔도 다시 그리지 않는다(settings-ui.js applyCiteShow).
    // 주석은 반절 자르기 앞에 감싼다 — 같은 절의 같은 말이 여럿일 때 몇 번째인지(`anchor_occurrence`)가 절 전체의 글 기준이다.
    // 이 `article`은 한 장의 절만 담는다(주석은 절 번호로 짝짓는다).
    // 한 화면에 슬롯과 장이 여럿이라 절 `id`에 슬롯, 책, 장의 접두를 붙여 문서 안에서 유일하게 한다(Copilot 리뷰 7회차).
    appendVersesWithAids(article, run.verses, run.data, {
      instanceKeys: run.keys, idPrefix: `${o.idTag || slot.slot}-${slot.bookId}-${run.chapter}-`,
    });
    markReadingUnits(article, slot.bookId, run.data);
    trimHalfVerses(article, run.spec, slot.bookId, run.chapter);
    dropReadingMarks(article, slot.bookId);
    drawn.push({ article, run });
    section.appendChild(article);
    // 같은 시편의 조각 둘(「68:1-20, 24-34」)은 한 편이라 끝에 한 번이다. 붙이는 책은 칸 끝의 영광송과 같다(`wantsGloria`)
    if (o.gloriaEach && (i === runs.length - 1 || runs[i + 1].chapter !== run.chapter) && wantsGloria(slot, run.data)) section.appendChild(buildGloria(o.gloriaPrinted || null));
  });
  // 잘려서 짝을 잃은 따옴표를 채운다(ADR-038 §3 「독서 렌더」). 줄이 정해진 뒤(반절 자르기, 화자 줄 지우기)이고, 장을 넘어 이어지는
  // 토막이 있어 모든 장을 그린 뒤다. 괄호 선택 구절보다 먼저다. 운문의 〔는 내어 쓴 따옴표를 보고 그 자리를 정한다.
  fillMissingQuotes(quoteGroups(drawn));
  // 발췌가 건너뛴 자리의 다음 절은 새 단락이다(ADR-038 §3 「독서 렌더」). 괄호 선택 구절의 〔는 그 줄 앞에 둔 간격 뒤에 온다
  breakAtExcerptGaps(drawn);
  if (marksOptional) {
    for (const { article, run } of drawn) markOptionalVerses(article, run.chapter, mergedVerseTest(isOptional, slot, run.verses), o.optionalNoun);
    joinOptionalRuns(section);
  }
  // 생략할 수 있는 절을 하나도 묶지 못했으면(읽지 못한 장) 안내도 두지 않는다
  if (o.optionalNote && !section.querySelector(".lect-optional")) section.querySelector(".lect-optional-note")?.remove();
  // 표기만 다르고 절이 같은 짧은 본문(장 전체와 그 장의 모든 절)은 빼는 절이 없다. 그때는 주석을 두지 않는다. 짧은 본문이
  // 긴 본문의 일부가 아니거나, 반절이 있어 절 번호로 가릴 수 없거나, 읽지 못한 장이 있으면 주석을 남긴다(리뷰 2026-11-14).
  if (shortSlot && slotWithin(shortSlot, slot) && !hasHalfVerse(slot) && !hasHalfVerse(shortSlot) && !section.querySelector(".lect-optional, .lect-missing")) {
    section.querySelector(".lect-optional-note")?.remove();
  }
  if ((!o.bare || o.gloriaEnd) && !o.gloriaEach && wantsGloria(slot, lastChapter)) section.appendChild(buildGloria());
  return section;
}

/**
 * 독서 섹션 하나의 복사 출처(`bindCopyAttribution` 의 citeOf — `commit` 이 뷰 루트에 한 번 묶는다). 고른 절을 장마다
 * 연속 구간으로 적고, 앞 장이 **그 장의 실제 마지막 절**(`data-chapter-last`)에서 끝나 다음 장이 1절에서 이어질 때만
 * 「42:11-43:1」로 합친다 — 창세 6:9-22, 7:24 · 지혜 18:14-16, 19:1-6 처럼 발췌가 끊긴 것은 「18:16, 19:1」. 송가는
 * 「송가 이름 + 절」이다(자체 리뷰 2026-10-13). 반절로 그린 절은 「35하」 「21상」으로 적고 그 자리에서 구간을 나눈다
 * (「24-34, 35하」 — `halfVerseRanges`, 2026-10-22). 고른 절과 그 구간은 장 본문 복사, 절 선택 복사와 같은 함수
 * (verse-spec.js selectionCitation)가 정한다. 데이터의 반쪽 절 하나는 「7:7, 8ㄱ」처럼 적는다(사용자 결정 2026-11-07).
 * 다른 장에서 옮겨 실린 절만 골랐으면 본래 장으로 적는다(「이사야 41:6-7」, `chapterRef`). 장 본문 복사와 같다.
 * 번역 표기는 성서가 「(공동번역성서)」, 전례시편 · 송가가 「(대한성공회 기도서)」(사용자 결정 2026-10-13 — `citationSource`).
 * @param {HTMLElement} unit @param {Array<{ article: HTMLElement, ranges: import("../types.js").VerseRun[], atStart: boolean, atEnd: boolean, chapterRef: number | null }>} runs
 */
function copyCitation(unit, runs) {
  const canticle = unit.getAttribute("data-canticle");
  const liturgical = unit.hasAttribute("data-liturgical");
  if (canticle) return `${canticle} ${formatVerseRanges(runs.flatMap((r) => r.ranges))} ${citationSource(true)}`;
  const book = runs[0].article.getAttribute("data-book") || "";
  /** @type {Array<{ ch: string, a: number, b: number, aHalf: string, bHalf: string, part: string, chEnd: string | null }>} */
  const pieces = [];
  runs.forEach((r, i) => {
    const ch = r.chapterRef != null ? String(r.chapterRef) : r.article.getAttribute("data-chapter") || "";
    const prevRun = runs[i - 1];
    // 반절로 그린 절(`trimHalfVerses`가 `data-halves`에 적은 「35b」)은 「35하」로 적고, 그 자리에서 구간을 나눈다
    const halves = new Map((r.article.getAttribute("data-halves") || "").split(",").filter(Boolean)
      .map((t) => [parseInt(t, 10), t.slice(-1)]));
    halfVerseRanges(r.ranges, halves).forEach(({ a, b, aHalf, bHalf, part = "" }, j) => {
      const prev = pieces[pieces.length - 1];
      // 데이터의 반쪽 절에서는 장을 넘어 잇지 않는다. 구간은 반쪽 절에서 시작하거나 끝나지 않는다(「1, 2ㄱ」).
      const continues = !!prevRun && r.chapterRef == null && prevRun.chapterRef == null && j === 0 && !!prev && prevRun.atEnd && r.atStart && a === 1 && !prev.bHalf && !aHalf
        && !prev.part && !part && prev.b === Number(prevRun.article.getAttribute("data-chapter-last"));
      if (continues && prev) { prev.b = b; prev.bHalf = bHalf; prev.chEnd = ch; } else pieces.push({ ch, a, b, aHalf, bHalf, part, chEnd: null });
    });
  });
  let out = "";
  /** @type {string | null} */
  let lastCh = null;
  for (const p of pieces) {
    const [a, b] = [`${p.a}${p.aHalf}`, `${p.b}${p.bHalf}`];
    const body = p.part ? `${p.a}${halfVerseMark(p.part)}`
      : p.chEnd ? `${a}-${p.chEnd}:${b}` : p.a === p.b ? `${p.a}${p.aHalf}${p.bHalf}` : `${a}-${b}`;
    out += (out ? ", " : "") + (p.ch !== lastCh ? `${p.ch}:` : "") + body;
    lastCh = p.chEnd || p.ch;
  }
  return `${book} ${out} ${citationSource(liturgical)}`;
}

/**
 * 쿼리에 `track`을 적은 문자열(`withPick`).
 * @param {string} search `location.search` @param {1 | 2} track @returns {string}
 */
function withTrack(search, track) {
  return withPick(search, "track", String(track));
}

/**
 * 쿼리에서 `keys`를 뺀 쿼리(`?`로 시작하거나 빈 문자열).
 * @param {string} search `location.search` @param {string[]} keys @returns {string}
 */
function withoutQuery(search, keys) {
  const rest = otherQuery(search, keys);
  return rest ? `?${rest.slice(1)}` : "";
}

/**
 * 쿼리에서 `keys`를 뺀 나머지를 `&`로 이은 꼬리. 아침기도와 저녁기도 탭이 주소를 고쳐 쓸 때 이 화면이 쓰지 않는 쿼리를 차례 그대로 남긴다.
 * @param {string} search `location.search` @param {string[]} keys @returns {string}
 */
function otherQuery(search, keys) {
  const rest = [...new URLSearchParams(search)].filter(([k]) => !keys.includes(k));
  return rest.length ? `&${new URLSearchParams(rest).toString()}` : "";
}

/**
 * 화면 안에서 날짜 · 전례일이 바뀌면 고정 문구 「전례독서」(setTitle) 대신 그날을 읽힌다 — 장 이동이 「창세기 2장」을
 * 읽는 것과 같은 몫(자체 리뷰 2026-10-13).
 * @param {LectionaryModel} m
 */
function announceDay(m) {
  announce(`${dateLabel(m.date)} — ${shortName(m.dayName)} ${PAGE_TITLE}`);
}

/**
 * 이번 그리기를 맨 위에서 시작하는가. 그린 날짜와 탭을 기억한다.
 * 날짜가 바뀌면 새 날은 맨 위부터 — 날짜 이동은 스크롤해도 보이는 머리에 있어 읽던 자리에서 누른다. 자료가 이미 있으면
 * 스켈레톤이 그려지기 전에 이 화면이 들어와 스크롤이 그대로 남았다. 같은 날의 전례독서 목록 · 독서 카드는 누른 자리로 돌아오고(라우터),
 * 뒤로 가기는 이 뒤에 떠날 때의 스크롤을 되살린다(tab-history.js onRouteEnd). 「오늘」은 같은 날을 전에 그렸어도 맨 위부터다(`topOnNextDraw`).
 * 같은 날이면 위의 규칙으로는 스크롤이 남는다. 다만 같은 시간대의 읽던 화면으로 가는 「오늘」은 그 자리다(`scrollAfterDraw`, ADR-084 §3).
 * 탭도 스크롤해도 보이는 머리에 있어 읽던 자리에서 누른다. 탭을 바꾸면 본문이 통째로 바뀌므로 새 탭도 맨 위부터다(ADR-060 §1).
 * 아침기도와 저녁기도 탭의 형식(독서만, 예식문 전체)이 바뀌어도 본문이 통째로 바뀌므로 맨 위부터다(ADR-059 §1). 예식문 안에서 요일별 송가만
 * 켜고 끄면 독서 후 송가의 자리만 바뀌므로 보던 자리에서 다시 그린다. 초대 시편 칩과 같다(ADR-059 §1 「요일과 절기에 맞춘 송가」, 2026-11-30).
 * @param {string} date @param {LectionaryTabKey} tab @param {boolean} [rite]  예식문 전체로 그리는가
 */
function startsFromTop(date, tab, rite = false) {
  const fromTop = date !== committedDate || tab !== committedTab || rite !== committedRite
    || (topOnNextDraw?.path === location.pathname && (topOnNextDraw.seq === null || topOnNextDraw.seq === window.routeSeq?.()));
  committedDate = date;
  committedTab = tab;
  committedRite = rite;
  topOnNextDraw = null;
  return fromTop;
}

/**
 * 그린 뒤의 스크롤. 맨 위부터 그리면 0이고, 설정을 바꿔 다시 그린 것이면 보던 자리다(`placeOnNextDraw`). 설정을 바꿔도 본문이 통째로 바뀌는
 * 그리기(형식을 바꾼 아침기도와 저녁기도 탭, ADR-059 §1)는 맨 위부터다. 요일별 송가만 바꾼 예식문과 탭 줄만 바뀐 낮기도, 밤기도, 감사성찬례 탭(ADR-068
 * §1)은 보던 자리다. 그 밖에는 null이라 스크롤을 건드리지 않는다.
 * @param {boolean} fromTop  `startsFromTop`의 판단 @returns {number | null}
 */
function scrollAfterDraw(fromTop) {
  const place = placeOnNextDraw;
  placeOnNextDraw = null;
  // 「오늘」이 같은 시간대의 읽던 화면을 연 그리기는 그 자리다(ADR-084 §3). 날짜나 탭이 바뀌어 맨 위부터일 그리기도 그렇다
  const resume = resumeOnNextDraw;
  resumeOnNextDraw = null;
  if (resume && (resume.seq === null || resume.seq === window.routeSeq?.())) return resume.y;
  if (fromTop) return 0;
  return place && (place.seq === null || place.seq === window.routeSeq?.()) ? place.y : null;
}

/**
 * 예식문의 인쇄된 단락 하나(ADR-059 §5). 인쇄된 기호는 앞에 그대로 보이고 스크린 리더에는 숨기며, 대신 누구의 말인지를 읽힌다. 앞 단락과
 * 같은 사람이 잇는 연은 기호도 말하는 사람도 다시 적지 않는다. 행은 인쇄된 대로 나눈다. 기도서가 앞에 빈 줄을 찍은 단락(`gap`)은 예식의
 * 다음 부분이 시작하는 곳이라 앞 단락과 띄운다(`.rite-line--gap`, 사용자 결정 2026-12-04). 끝 송영으로 시작하는 단락(`gloria`)은 앞에 무엇이
 * 있든 띄운다(`.rite-line--gloria`, 사용자 요청 2026-12-04).
 * @param {Extract<RiteBlock, { kind: "line" }>} b
 */
function buildRiteLine(b) {
  const marks = [b.continues ? "rite-line--continues" : "", b.gap ? "rite-line--gap" : "", b.gloria ? "rite-line--gloria" : ""];
  const p = el("p", { className: ["rite-line", ...marks].filter(Boolean).join(" ") });
  p.appendChild(el("span", { className: riteMarkClass(b.mark), "aria-hidden": "true" }, b.mark || ""));
  const text = el("span", { className: "rite-text" });
  // 화면에 없는 글이라 복사한 글에도 넣지 않는다(`.rite-role`의 `user-select: none`, 생략할 수 있는 절의 `lect-optional-sr`와 같다)
  if (b.role && !b.continues) text.appendChild(el("span", { className: "sr-only rite-role" }, `${RITE_ROLE[b.role]}: `));
  b.lines.forEach((line, i) => {
    const row = buildRiteRow(line);
    // 문답의 표지는 첫 행 앞에 글자로 둔다. 기도서에 인쇄된 글이라 복사한 글에도 남는다
    if (i === 0 && b.qa) row.prepend(el("span", { className: "rite-qa" }, RITE_QA[b.qa]));
    text.appendChild(row);
  });
  p.appendChild(text);
  wrapQuoteRuns(p, ".rite-row");   // 따옴표를 옆 글자와 한 줄에(ADR-053 §2). ◯ 상자보다 먼저 묶는다
  holdResponsoryMarks(p);
  return p;
}

/**
 * 예식문의 인쇄된 행 하나. 데이터는 계응 표지 ◯를 글자로 적는다. 전례시편의 ◯와 같은 표지로 그려(`responsory-mark`, views.js
 * `appendVerses`) 절 번호 색이고 스크린 리더에 숨기며, 앞 공백을 줄바꿈 없는 공백으로 바꿔 `holdResponsoryMarks`가 앞 낱말과 한 줄에 둔다(ADR-053 §2).
 * 예식문의 글은 브라우저가 복사한다(`commitOffice`의 `bailoutSelector`). 복사한 글에 ◯가 남게 이 표지는 고를 수 있고(`.rite-row .responsory-mark`),
 * 보이지 않는 문자(U+2060) 없이 ◯만 적는다. 전례시편의 복사가 ◯를 남기는 것과 같다(사용자 결정 2026-10-13).
 * 감사성찬례 본문 안의 ✠(십자 성호를 긋는 자리, ADR-086 §5)는 글자로 보이고 스크린 리더에 숨기며, 대신 「십자 성호」를 읽힌다. 복사한 글에는
 * ✠가 남고 「십자 성호」는 남지 않는다(`.rite-role`과 같다). 「십자 성호」는 앞뒤에 공백을 두어 이웃 낱말과 붙여 읽히지 않는다.
 * @param {string} line
 */
function buildRiteRow(line) {
  const row = el("span", { className: "rite-row" });
  const parts = line.split(/([◯✠])/);
  parts.forEach((part, i) => {
    if (part === "◯") {
      row.appendChild(el("span", { className: "responsory-mark", "aria-hidden": "true" }, "◯"));
    } else if (part === RITE_CROSS) {
      row.appendChild(el("span", { className: "rite-cross", "aria-hidden": "true" }, RITE_CROSS));
      // 앞뒤의 공백은 스크린 리더가 이웃 낱말과 붙여 읽지 않게 한다. 고를 수 없는 글이라(`.rite-role`) 복사한 글에는 남지 않는다
      row.appendChild(el("span", { className: "sr-only rite-role" }, ` ${RITE_CROSS_NAME} `));
    } else {
      const text = parts[i + 1] === "◯" && part.endsWith(" ") ? `${part.slice(0, -1)}\u00a0` : part;
      if (text) row.appendChild(document.createTextNode(text));
    }
  });
  return row;
}

/**
 * 성무일과 칸의 한 조각(앞의 것이나 「또는」 뒤의 것)이 읽는 책의 온 이름. 독서를 알리는 말이 쓴다(「2독서는 루가의 복음서의 말씀입니다.」).
 * 장의 데이터에 적힌 이름이고, 장을 받지 못했으면 책 목록의 이름이다.
 * @param {OfficePiece} piece @param {Map<string, BibleChapter | null>} chapters
 */
function officeBookName(piece, chapters) {
  const ref = piece.refs[0];
  return (ref && chapters.get(`${piece.bookId}:${ref.chapter}`)?.book_name_ko)
    || (getBooksCache() ?? []).find((x) => x.id === piece.bookId)?.name_ko || piece.bookId;
}

/**
 * 밤기도와 낮기도 본기도 묶음의 번호 단추(ADR-068 §3, ADR-071 §3). 오늘의 본기도 대체안 번호(`buildCollectNumbers`)와 같은 부품이고, 안내 아래 줄에
 * 있어 색이 안내와 같다(`.rite-nums`). 보이는 글자는 번호이고 접근 가능한 이름은 묶음의 이름을 붙인 「본기도 1」, 「이어지는 기도 1」, 「기도 1」이라, 보이는
 * 글자가 이름 안에 있다(WCAG 2.5.3). 낮기도는 인쇄된 기도 뒤에 「오늘」 단추가 있고 이름은 「오늘의 본기도」다.
 * @param {Extract<RiteBlock, { kind: "numbers" }>} b @param {RitePickHref} pickHref
 */
function buildRiteNumbers(b, pickHref) {
  const nav = el("nav", { className: "lect-collect-nums rite-nums", "aria-label": b.name });
  for (let k = 0; k < b.count + (b.today ? 1 : 0); k++) {
    const active = k === b.selected;
    const today = k === b.count;
    const a = el("a", {
      className: active ? "lect-collect-num active" : "lect-collect-num",
      href: pickHref(b.param, k),
      "aria-label": today ? RITE_TODAY_COLLECT : `${b.name} ${k + 1}`,
      "data-focus-key": `${b.param}:${k + 1}`,
    });
    if (active) a.setAttribute("aria-current", "page");
    a.appendChild(el("span", { className: "lect-collect-num-mark" }, today ? RITE_TODAY_LABEL : String(k + 1)));
    nav.appendChild(a);
  }
  return nav;
}

/**
 * 예식문의 붉은 안내 하나(ADR-059 §5). 감사성찬례 예식문에서 안내에 「절기에 맞는 다른 …」(`eucharistPropersLink`)이 있으면 그 말을 단추로
 * 그리고, 누르면 그 자리의 특정문을 모은 시트가 열린다(ADR-086 §9). 단추는 글 안에 있어 안내의 문장이 그대로 읽히고 복사된다.
 * @param {string} text @param {PropersOpener | null} propers  감사성찬례 예식문이 아니면 null
 */
function buildRiteRubric(text, propers) {
  const p = el("p", { className: "rite-rubric" });
  const link = propers ? eucharistPropersLink(text) : null;
  if (!propers || !link) {
    p.textContent = text;
    wrapQuoteRuns(p, ".rite-rubric");   // 따옴표를 옆 글자와 한 줄에(ADR-053 §2)
    return p;
  }
  // 글과 함께 줄바꿈하는 인라인 요소다. <button>은 inline-block이라 말이 통째로 다음 줄로 내려가고 앞 줄이 일찍 끊겼다(PR #981 리뷰).
  // 그래서 Enter와 Space를 직접 받는다. 문서의 keydown(app.js의 Space 재생, citations.js의 칩)까지 올라가지 않게 막는다
  // `data-propers-part`는 큰 화면의 패널이 본문을 따라갈 때 찾는 표시이고, `aria-expanded`는 패널이 지금 이 부분을 보이는지다(이슈 #1234)
  const trigger = el("span", {
    className: "rite-propers-link", role: "button", tabindex: "0", "aria-haspopup": "dialog",
    "aria-expanded": String(propersShown?.part === link.part), "data-propers-part": link.part,
  }, link.phrase);
  trigger.addEventListener("click", () => propers(link.part, trigger));
  trigger.addEventListener("keydown", (e) => {
    if (e.key !== "Enter" && e.key !== " ") return;
    e.preventDefault();
    e.stopPropagation();
    propers(link.part, trigger);
  });
  p.append(text.slice(0, link.at), trigger, text.slice(link.at + link.phrase.length));
  wrapQuoteRuns(p, ".rite-rubric");
  return p;
}

// ── 「절기에 맞는 다른 …」 시트(ADR-086 §9) ─────────────
// 모양과 동작은 인용 시트(citations.js, ADR-022)와 같다: 작은 화면은 아래 시트(끌어서 높이), 큰 화면은 오른쪽 패널(왼쪽 끝을 끌어 폭). 닫는 움직임이
// 끝난 뒤에 숨긴다. 본문은 열 때마다 새로 그려, 다시 열면 처음 상태(그날의 특정문들만 펼침)다.
// 시트는 한 번에 하나다(두 열의 창에서는 한쪽에 하나, ADR-104 §2). 이 시트를 열면 인용 시트를 닫고, 인용 시트를 열면 이 시트를 닫는다(`closePropersSheet`). 둘 다 z-index가 같아 나중에
// 연 인용 시트가 이 시트 밑에 열렸다(PR #981 리뷰). Esc는 이 시트의 틀이 받지 않고 app.js의 Esc 차례가 `window.closePropersSheet`로 닫는다.
// 위에 열린 층(설정 팝오버, 날짜 고르기 판, 업데이트 창)을 닫은 같은 Esc가 이 시트까지 닫지 않게 한다

/** @type {ReturnType<import("../types.js").AppOverlay["createOverlay"]> | null} */
let propersOverlay = null;
/**
 * 열린 시트가 보이는 것(닫으면 null): 예식문 데이터, 그날의 특정문들, 지금 보이는 부분, 처음 누른 단추. `seen`은 본문을 따라가는 패널이
 * 마지막으로 잰 부분이다. 잰 부분이 바뀔 때만 패널을 바꾼다(이슈 #1234).
 * @type {{ doc: import("../types.js").EucharistRiteDoc, days: ReadonlyArray<{ id: import("../types.js").ProperSetId, label: string }>,
 *   part: import("../types.js").EucharistProperPartId, opener: HTMLElement, seen: import("../types.js").EucharistProperPartId | null } | null}
 */
let propersShown = null;
/** 닫을 때 포커스가 돌아갈 곳. `onClose`가 정하고 `returnFocusTo`가 가져간다. @type {HTMLElement | null} */
let propersReturn = null;
/** @type {ReturnType<typeof setTimeout> | null} */
let propersCloseTimer = null;

/** 시트의 틀을 처음 열 때 한 번 잇는다. 시트(`index.html`의 `#propers-sheet`)가 없으면 null. */
function propersSheetOverlay() {
  if (propersOverlay) return propersOverlay;
  const sheet = document.getElementById("propers-sheet");
  const handle = document.getElementById("propers-sheet-handle");
  const resize = document.getElementById("propers-sheet-resize");
  if (!sheet || !window.appOverlay) return null;
  const { createOverlay, attachSheetDrag, attachSheetResize } = window.appOverlay;
  const overlay = createOverlay({
    panel: sheet,
    closeOnEsc: false,
    // 큰 화면에서는 떠 있는 오른쪽 패널이고 뒤를 덮지 않는다. 고른 특정문을 예식문과 나란히 본다(ADR-097 §5)
    // 큰 화면에서는 왼쪽에도 둘 수 있다(ADR-104 §1). 손잡이는 머리의 맨 앞이다
    sidePanel: { cover: false, dock: { id: "propers", name: "절기에 맞는 다른 글", head: () => document.getElementById("propers-sheet-header") } },
    initialFocus: () => document.getElementById("propers-sheet-close"),
    // 닫을 때 포커스가 갈 곳은 `propersReturnTarget`이 정한다(지금 부분의 창 안의 안내, 없으면 누른 단추, 숨었으면 그 부의 접기 단추). 화면은 옮기지 않는다(이슈 #1234)
    // 오버레이는 `onClose` 뒤에 이것을 묻는다. 보이던 것을 비우기 전에 `onClose`에서 정해 둔다
    returnFocusTo: () => { const t = propersReturn; propersReturn = null; return t; },
    onClose: () => {
      propersReturn = propersReturnTarget();
      propersShown = null;
      stopPropersFollow();
      markPropersLinks();
    },
    onOpen: () => {
      if (propersCloseTimer) { clearTimeout(propersCloseTimer); propersCloseTimer = null; }
      sheet.classList.remove("propers-sheet-closing");
    },
    closeTransition: (panel, finalizeHide) => {
      panel.classList.add("propers-sheet-closing");
      const done = () => {
        if (propersCloseTimer) { clearTimeout(propersCloseTimer); propersCloseTimer = null; }
        finalizeHide();
        panel.classList.remove("propers-sheet-closing");
        panel.style.height = "";
        panel.style.width = "";
      };
      panel.addEventListener("animationend", done, { once: true });
      propersCloseTimer = setTimeout(done, 500);   // fallback, past the large layout's 0.4s slide
    },
  });
  propersOverlay = overlay;
  document.getElementById("propers-sheet-close")?.addEventListener("click", () => overlay.close());
  if (handle) attachSheetDrag(handle, sheet, { onClose: () => overlay.close() });
  if (resize) attachSheetResize(resize, sheet);
  return overlay;
}

/**
 * 열린 시트를 닫는다. 닫는 길은 닫기 단추와 같아(`overlay.close`) 포커스가 누른 말로 돌아간다. 열려 있지 않으면 false다. app.js의 Esc 차례와
 * 인용 시트를 여는 `openCiteSheet`가 부른다.
 * @returns {boolean}
 */
function closePropersSheet() {
  if (!propersOverlay?.isOpen) return false;
  propersOverlay.close();
  return true;
}
window.closePropersSheet = closePropersSheet;

/**
 * 시트의 특정문 하나: 제목 줄 단추와 그 아래의 글. 단추를 누르면 그 자리에서 글이 펼쳐지고 다시 누르면 접힌다(`aria-expanded`). 꺾쇠는 부마다
 * 접기 단추와 같은 모양이다. 선택지가 여럿이면 제목 뒤에 그 수를 적는다(「연중주일 (10)」). 글은 예식문과 같은 함수로 그린다(`buildRiteLine`,
 * `buildRiteRubric`). 선택지의 번호와 이름 줄은 제목보다 한 단계 아래 제목이다.
 * 그날의 특정문(위의 묶음 밖, `label`이 있다)은 펼친 채로 그리고 제목 뒤에 그 표시(「이 날의 특정문」, 후보의 이름, 「절기」)를 단다. 맨 위 하나는
 * `propers-entry--today`다.
 * @param {ReturnType<typeof eucharistPropersSheet>["groups"][number]["entries"][number]} entry
 * @param {number} n  시트 안의 차례(id) @param {string | null} label  그날의 특정문의 표시. 묶음의 특정문은 null(접어 그린다)
 * @param {"h3" | "h4"} tag  제목의 단계. 선택지의 줄은 한 단계 아래다
 * @param {boolean} [top]  맨 위의 특정문인가
 */
function buildPropersEntry(entry, n, label, tag, top = false) {
  const id = `propers-entry-${n}`;
  const open = label !== null;
  const section = el("section", { className: `propers-entry${open ? " propers-entry--day" : ""}${top ? " propers-entry--today" : ""}` });
  const h = el(tag, { className: "propers-entry-h" });
  const button = el("button", { type: "button", className: "propers-toggle", "aria-controls": `${id}-body`, "aria-expanded": String(open) });
  button.appendChild(el("span", { className: "propers-toggle-title" }, entry.count ? `${entry.title} (${entry.count})` : entry.title));
  if (label !== null) button.appendChild(el("span", { className: "propers-today" }, label));
  h.appendChild(button);
  const body = el("div", { className: "propers-entry-body", id: `${id}-body` });
  body.hidden = !open;
  for (const b of entry.blocks) {
    if (b.kind === "rubric") body.appendChild(buildRiteRubric(b.text, null));
    else if (b.kind === "line") body.appendChild(buildRiteLine(b));
    else if (b.kind === "title") body.appendChild(el(tag === "h3" ? "h4" : "h5", { className: "propers-option" }, b.text));
  }
  button.addEventListener("click", () => {
    const open = body.hidden;
    body.hidden = !open;
    button.setAttribute("aria-expanded", String(open));
  });
  section.append(h, body);
  return section;
}

/**
 * 「절기에 맞는 다른 …」 시트를 연다(ADR-086 §9). 누른 자리의 부분(`part`)만 모으고, 위에 그날의 특정문들(`days`, eucharist-rite.js
 * `eucharistDayPropers`)을 펼쳐 둔다. 닫을 때 포커스가 갈 곳은 `propersReturnTarget`이 정한다.
 * @param {import("../types.js").EucharistRiteDoc} doc
 * @param {ReadonlyArray<{ id: import("../types.js").ProperSetId, label: string }>} days
 * @param {import("../types.js").EucharistProperPartId} part @param {HTMLElement} opener
 */
function openPropersSheet(doc, days, part, opener) {
  const overlay = propersSheetOverlay();
  const sheet = document.getElementById("propers-sheet");
  const body = document.getElementById("propers-sheet-body");
  if (!overlay || !sheet || !body) return;
  fillPropersSheet(doc, days, part, false);
  sheet.style.height = "";
  sheet.style.width = "";
  // 시트는 한 번에 하나: 인용 시트를 그 닫는 길로 먼저 닫는다(포커스 되돌림과 상태 정리가 돈다). 두 열의 창에서는 둘 다 붙인 패널이라,
  // 같은 쪽이거나 양쪽이 들어가지 않을 때만 오버레이가 닫는다(ADR-104 §2)
  if (!window.appHelpers.isLargeLayout() || !window.appHelpers.isTwoColumn()) window.appCitations?.closeCiteSheet();
  // 이미 열린 시트를 다른 안내에서 다시 열면 오버레이는 그대로이고 내용만 바뀐다. 누른 단추는 나중에 누른 안내다(`propersReturnTarget`)
  propersShown = { doc, days, part, opener, seen: null };
  overlay.open(opener);
  propersShown.seen = eucharistPropersPartAt(propersMarks(), propersFollowLine());
  markPropersLinks();
  startPropersFollow();
  // 시트는 읽던 자리를 기억하지 않고 늘 맨 위(이 날의 특정문)부터 보인다(사용자 요청 2026-12-16). 숨긴 동안(display: none)에는 scrollTop을
  // 바꿀 수 없고 다시 보이면 앞의 자리가 남아 있으므로, 연 뒤에 맞추고 다음 프레임에 한 번 더 맞춘다
  body.scrollTop = 0;
  requestAnimationFrame(() => { body.scrollTop = 0; });
}

/**
 * 시트의 머리와 본문을 부분 `part`로 채운다. 누른 자리의 부분만 모으고, 위에 그날의 특정문들(`days`, eucharist-rite.js `eucharistDayPropers`)을
 * 펼쳐 둔다. `follow`는 본문을 따라 바꾸는 것이다: 아주 짧게 흐려졌다 보인다(움직임을 줄이는 설정이면 없다).
 * @param {import("../types.js").EucharistRiteDoc} doc
 * @param {ReadonlyArray<{ id: import("../types.js").ProperSetId, label: string }>} days
 * @param {import("../types.js").EucharistProperPartId} part @param {boolean} follow
 */
function fillPropersSheet(doc, days, part, follow) {
  const title = document.getElementById("propers-sheet-title");
  const body = document.getElementById("propers-sheet-body");
  if (!title || !body) return;
  const view = eucharistPropersSheet(doc, part, days);
  title.textContent = view.title;
  clearNode(body);
  const article = el("div", { className: `propers-sheet-list${follow ? " propers-sheet-list--follow" : ""}`, lang: "ko" });
  let n = 0;
  // 맨 위(`propers-entry--today`)는 그날의 특정문뿐이다. 그 부분의 글이 없어 빠졌으면 다음 것(「절기」 등)에 붙이지 않는다
  for (const entry of view.days) article.appendChild(buildPropersEntry(entry, n++, entry.label, "h3", entry.id === days[0]?.id));
  for (const g of view.groups) {
    if (!g.entries.length) continue;
    const group = el("section", { className: "propers-group" });
    group.appendChild(el("h3", { className: "propers-group-h" }, g.name));
    for (const entry of g.entries) group.appendChild(buildPropersEntry(entry, n++, null, "h4"));
    article.appendChild(group);
  }
  body.appendChild(article);
}

// ── 본문을 따라가는 특정문 패널(ADR-086 §9, 이슈 #1234) ─────────────
// 큰 화면에서 패널이 본문 곁에 붙어 있으면(두 열의 "dock") 본문을 위아래로 옮길 때 기준선(보이는 본문의 위에서 3분의 1, 문서 끝에서는 창의 아래)을 가장 마지막에 지난 안내의 부분으로
// 패널을 바꾼다(`eucharistPropersPartAt`). 휴대폰의 시트와 본문 위에 뜬 패널("float")에서는 바꾸지 않는다.
// 창의 스크롤을 프레임마다 한 번 재고, 잴 때마다 문서에서 안내를 다시 찾는다. 그래서 날짜, 형식, 칩으로 본문을 다시 그리거나 부를 접어도 다시
// 이을 것이 없다. 안내는 7개를 넘지 않아 재는 값이 작다. 접은 부 안의 안내는 그려지지 않아(`getClientRects`가 비었다) 세지 않는다.
// 잰 부분이 바뀔 때만 바꾼다. 화면 아래쪽의 안내를 눌러 연 패널이 여는 순간 기준선 위의 다른 부분으로 바뀌지 않는다.
// 주소와 방문 기록은 바꾸지 않고(WebKit은 `replaceState`를 많이 부르면 던진다), 포커스를 패널로 옮기지 않으며, 화면 읽기 프로그램에 알리지 않는다.

/** 스크롤 한 번에 잴 프레임. 0이면 기다리는 것이 없다. */
let propersFollowFrame = 0;

/** 기준선(창 위에서의 거리, px): 보이는 본문의 위에서 3분의 1이고, 문서의 끝에 다가가면 창의 아래로 내려간다(`eucharistPropersLine`). */
function propersFollowLine() {
  const bar = document.getElementById("sticky-group")?.getBoundingClientRect().bottom ?? 0;
  const rest = document.documentElement.scrollHeight - window.innerHeight - window.scrollY;
  return eucharistPropersLine(bar, window.innerHeight, rest);
}

/**
 * 화면에 그려진 「절기에 맞는 다른 …」 안내 단추들(문서의 차례, 곧 위에서 아래의 차례). 시트 안의 안내는 단추가 없다(`buildRiteRubric`의 null).
 * @returns {HTMLElement[]}
 */
function propersLinks() {
  return /** @type {HTMLElement[]} */ ([...document.querySelectorAll("#app .rite-propers-link[data-propers-part]")])
    .filter((e) => e.getClientRects().length > 0);
}

/** @returns {Array<{ part: import("../types.js").EucharistProperPartId, top: number }>} */
function propersMarks() {
  return propersLinks().map((e) => ({
    part: /** @type {import("../types.js").EucharistProperPartId} */ (e.dataset.propersPart),
    top: e.getBoundingClientRect().top,
  }));
}

/** 패널이 지금 보이는 부분의 안내 단추에 `aria-expanded="true"`를, 나머지에 "false"를 둔다. 패널이 닫혔으면 모두 "false"다. */
function markPropersLinks() {
  const part = propersShown?.part ?? null;
  for (const e of document.querySelectorAll(".rite-propers-link[data-propers-part]")) {
    e.setAttribute("aria-expanded", String(/** @type {HTMLElement} */ (e).dataset.propersPart === part));
  }
}

/**
 * 닫을 때 포커스가 돌아갈 곳(`returnFocusTo`). 패널이 누른 단추의 부분을 보이면 그 단추다(열린 패널을 다른 안내에서 다시 열었으면 나중에 누른 것).
 * 본문을 따라 다른 부분으로 바뀌었으면 창 안에 보이는 그 부분의 안내 단추 가운데 기준선에 가장 가까운 것이고, 창 안에 없으면 누른 단추다.
 * 오버레이는 이것이 고른 곳으로 화면을 옮기지 않고 포커스한다. 누른 단추가 접은 부 안에 숨었으면 그 부의 접기 단추다(숨은 요소에는 포커스가 가지
 * 않아 문서 맨 앞으로 빠졌다, PR 전 리뷰). 누른 단추가 문서에서 빠졌으면 null(오버레이가 정한 곳)이다.
 * @returns {HTMLElement | null}
 */
function propersReturnTarget() {
  const s = propersShown;
  if (!s) return null;
  const connected = s.opener.isConnected ? s.opener : null;
  const opener = connected && !connected.getClientRects().length
    ? /** @type {HTMLElement | null} */ (connected.closest(".rite-part")?.querySelector(".rite-part-fold") ?? null)
    : connected;
  if (opener && opener === connected && opener.dataset.propersPart === s.part) return opener;
  const line = propersFollowLine();
  let best = /** @type {HTMLElement | null} */ (null);
  let dist = Infinity;
  for (const e of propersLinks()) {
    if (e.dataset.propersPart !== s.part) continue;
    const r = e.getBoundingClientRect();
    if (r.bottom <= 0 || r.top >= window.innerHeight) continue;
    const d = Math.abs(r.top - line);
    if (d < dist) { best = e; dist = d; }
  }
  return best ?? opener;
}

function startPropersFollow() {
  window.addEventListener("scroll", schedulePropersFollow, { passive: true });
}

function stopPropersFollow() {
  window.removeEventListener("scroll", schedulePropersFollow);
  if (propersFollowFrame) cancelAnimationFrame(propersFollowFrame);
  propersFollowFrame = 0;
}

/** 다음 프레임에 한 번 잰다. 부를 접고 펼칠 때도 부른다(스크롤 없이 안내의 자리가 바뀐다). */
function schedulePropersFollow() {
  if (!propersShown || propersFollowFrame) return;
  propersFollowFrame = requestAnimationFrame(() => {
    propersFollowFrame = 0;
    followPropers();
  });
}

/** 기준선의 부분을 재어, 잰 부분이 바뀌었고 패널이 본문 곁에 붙어 있으면 패널을 그 부분으로 바꾼다. */
function followPropers() {
  const s = propersShown;
  // 붙어 있지 않은 동안(창이 좁아져 뜬 패널이나 시트가 됨)에는 재지도 않는다. 잰 값이 그동안 앞서 가면, 다시 붙은 뒤 같은 구간 안의 스크롤이
  // 「바뀌지 않음」으로 보여 다음 안내를 넘을 때까지 따라가지 않았다(PR 전 리뷰)
  if (!s || !propersOverlay?.isOpen || propersOverlay.sideMode !== "dock") return;
  const part = eucharistPropersPartAt(propersMarks(), propersFollowLine());
  if (part === null || part === s.seen) return;
  s.seen = part;
  if (part === s.part) return;
  const body = document.getElementById("propers-sheet-body");
  // 펼친 제목에 포커스가 있었으면 그 단추가 없어지므로, 패널 머리의 닫기 단추에 둔다(포커스가 문서 맨 앞으로 빠지지 않게)
  const focusInBody = !!body && body.contains(document.activeElement);
  s.part = part;
  fillPropersSheet(s.doc, s.days, part, true);
  if (body) body.scrollTop = 0;
  if (focusInBody) document.getElementById("propers-sheet-close")?.focus({ preventScroll: true });
  markPropersLinks();
}

/**
 * 감사성찬례 예식문의 부(ADR-086 §6): 붉은 큰 제목 줄과 그 부의 글. 제목 줄의 오른쪽 끝 단추가 부를 접고 펼친다. 접은 부는 제목 줄만 남고, 글은
 * `hidden`이라 화면에도 스크린 리더에도 없고 복사되지도 않는다. 단추의 이름은 「말씀의 전례 접기」, 「말씀의 전례 펼치기」이고 펼침 상태를
 * 알린다(`aria-expanded`). 접은 상태는 `folded`(같은 날 같은 형식에서 다시 그려도 남는 모듈 변수, `riteFoldsFor`)에 둔다. 단추를 눌러도 다시
 * 그리지 않아 포커스가 단추에 그대로 있다.
 * @param {string} title @param {string} key  `folded`의 키(같은 제목의 부가 둘이면 차례를 붙인다) @param {number} n  이 화면 안의 차례(id)
 * @param {Set<string>} folded
 * @returns {{ part: HTMLElement, body: HTMLElement }}
 */
function buildRitePart(title, key, n, folded) {
  const id = `rite-part-${n}`;
  const part = el("section", { className: "rite-part" });
  const head = el("div", { className: "rite-part-head" });
  head.appendChild(el("h3", { className: "rite-part-h" }, title));
  const button = el("button", { type: "button", className: "rite-part-fold", "aria-controls": `${id}-body` });
  head.appendChild(button);
  const body = el("div", { className: "rite-part-body", id: `${id}-body` });
  const apply = (/** @type {boolean} */ shut) => {
    body.hidden = shut;
    part.classList.toggle("rite-part--folded", shut);
    button.setAttribute("aria-expanded", String(!shut));
    button.setAttribute("aria-label", `${title} ${shut ? RITE_PART_UNFOLD : RITE_PART_FOLD}`);
  };
  apply(folded.has(key));
  button.addEventListener("click", () => {
    const shut = !body.hidden;
    apply(shut);
    if (shut) folded.add(key);
    else folded.delete(key);
    schedulePropersFollow();   // 접고 펼치면 아래 안내의 자리가 바뀐다(이슈 #1234)
  });
  part.append(head, body);
  return { part, body };
}

/**
 * 예식문 전체(ADR-059 §3, §5). 조각(`buildRite`)을 차례대로 그린다. 소제목마다 구역 하나이고, 시편과 독서와 송가의 본문은 독서 탭과 같은 방식으로
 * 그린다(`buildReadingSection`의 `bare`). 오늘의 시편과 성서독서는 소제목 줄에 그날의 장절을, 독서 후 송가는 송가의 이름과 출처를 적는다(`riteHeadRef`,
 * 소제목 바로 뒤의 `title`). 오늘의 시편은 한 편마다 영광송을 붙이고, 독서마다 그 앞에 독서를 알리는 말을 둔다. 본기도는 감사성찬례 탭과 같은
 * 부품이고(`buildCollects`), 찾지 못하면 안내를 보인다.
 * 고르는 시편이나 성서소구의 칩(`choice`)과 「또는」이 있는 칸의 칩(`picks`, 그 칸의 소제목 줄에는 장절이 없다)은 감사성찬례 탭의 독서 목록을 접었을
 * 때 남는 이름 칩과 같은 부품이다(`buildChoiceNav`, ADR-059 §3). 밤기도와 낮기도 본기도 묶음의 번호 단추(`numbers`)는 안내 아래 줄의 왼쪽에 둔다(ADR-068 §3, ADR-071 §3). 낮기도에서 「오늘」을 고르면 그 뒤의
 * 오늘의 본기도 자리(`collect`)에 그날의 본기도를 싣는다.
 * 감사성찬례 예식문(`eu`, ADR-086)은 부(`part`)마다 접는 구역이고(`buildRitePart`), 그 안의 소제목은 한 단계 아래 제목이다. 그날의 독서(`eureading`)는
 * 알리는 말(○, 복음은 앞의 † 줄이 맡는다) 뒤에 감사성찬례 탭과 같은 본문이고, 시편(`eupsalm`)은 끝에 영광송을 한 번 붙인다. 장절은 소제목 줄에
 * 적고, 그 소제목 줄에 이미 장절이 있으면(1형식의 1독서 뒤 시편, 2형식의 독서) 본문 위의 작은 제목 줄에 적는다. 부활밤의 구약 독서(`eulesson`)는
 * 앞의 소제목 줄이 제목과 출처를 적는다.
 * @param {RiteBlock[]} blocks @param {Map<string, BibleChapter | null>} chapters
 * @param {LectionaryModel | null} collects  본기도를 찾은 모델. 대체안 번호의 주소는 이 탭의 주소다
 * @param {RitePickHref} pickHref  칩과 번호 단추의 주소(`k`는 0부터). 다른 자리에서 고른 것은 이어 간다
 * @param {OfficePicks} [picks]  고른 것(「또는」이 있는 칸, ADR-060 §1)과 칩의 주소
 * @param {EucharistRiteView | null} [eu]  감사성찬례 예식문의 그날 독서 칸과 접은 부
 * @returns {HTMLElement[]}
 */
function buildRiteBody(blocks, chapters, collects, pickHref, picks = NO_PICKS, eu = null) {
  /** @type {HTMLElement[]} */
  const out = [];
  /** @type {HTMLElement | null} */
  let section = null;
  /** @type {HTMLElement | null} */
  let head = null;
  /** 지금 부의 글(감사성찬례 예식문). 소제목 앞의 글과 소제목은 여기에 붙는다 @type {HTMLElement | null} */
  let container = null;
  /** @type {Map<string, number>} */
  const partSeen = new Map();
  // 낮기도와 밤기도의 고른 시편(시편 칩 바로 뒤의 송가 블록)과 고른 성서소구(성서소구 칩 뒤의 줄, 다음 소제목 전까지)는 판정의 대상이다
  // (ADR-103 설계 §5). 초대 시편과 시므온송가는 칩이 없거나 다른 칩 뒤라 대상이 아니다
  /** @type {"psalm" | "lesson" | null} */
  let picked = null;
  /** @param {HTMLElement} node */
  const add = (node) => {
    const target = section || container;
    if (target) target.appendChild(node);
    else out.push(node);
  };
  // 감사성찬례 예식문의 그날 독서의 장절. 소제목 줄에 아직 장절이 없으면 거기에, 있으면 본문 위의 작은 제목 줄에 적는다
  /** @param {string} label */
  const addSlotRef = (label) => {
    if (!label) return;
    if (head && !head.querySelector(".lect-ref")) head.appendChild(el("span", { className: "lect-ref" }, label));
    else add(el(container ? "h5" : "h4", { className: "lect-psalm rite-title" }, label));
  };
  // 소제목 옆의 장절. 감사성찬례 탭의 「제1독서  이사 2:1-5」와 같은 모양이고, 표의 표기 그대로 줄인 이름이다(사용자 결정 2026-12-01).
  // 한 소제목에 칸이 둘이면 쉼표로 잇는다(실행 중에는 없다). 「또는」이 있는 칸은 소제목 줄에 장절을 적지 않고 소제목 아래의 칩이 보인다(ADR-059 §3, §5)
  /** @param {OfficeReading} reading */
  const riteHeadRef = (reading) => (reading.or && reading.or.length ? "" : reading.label);
  /** @param {OfficeReading} reading */
  const pickOf = (reading) => ({
    pick: picks.of[reading.slot] ?? 0,
    pickHref: picks === NO_PICKS ? undefined : (/** @type {number} */ k) => picks.href(reading.slot, k),
  });
  /** @param {string} text */
  const addHeadRef = (text) => {
    if (!head || !text) return;
    const ref = head.querySelector(".lect-ref");
    if (ref) ref.textContent = `${ref.textContent}, ${text}`;
    else head.appendChild(el("span", { className: "lect-ref" }, text));
  };
  blocks.forEach((b, i) => {
    if (b.kind === "part") {
      const seen = partSeen.get(b.title) ?? 0;
      partSeen.set(b.title, seen + 1);
      const { part, body } = buildRitePart(b.title, seen ? `${b.title}#${seen + 1}` : b.title, i, eu ? eu.folded : new Set());
      out.push(part);
      container = body;
      section = null;
      head = null;
      picked = null;
    } else if (b.kind === "section") {
      picked = null;
      section = el("section", { className: "rite-section" });
      head = el("div", { className: "lect-section-head rite-head" });
      head.appendChild(el(container ? "h4" : "h3", { className: "lect-slot rite-h" }, b.title));
      // 송가 하나뿐인 소제목(밤기도의 시므온송가)은 소제목 줄에 인쇄된 출처를 적는다(「시므온송가  루가 2:29-32」, ADR-068 §3)
      if (b.source) {
        const ref = el("span", { className: "lect-ref" });
        ref.appendChild(el("span", { className: "rite-source" }, b.source));
        head.appendChild(ref);
      }
      section.appendChild(head);
      if (container) container.appendChild(section);
      else out.push(section);
    } else if (b.kind === "rubric") {
      add(buildRiteRubric(b.text, eu ? eu.propers : null));
    } else if (b.kind === "line") {
      const line = buildRiteLine(b);
      if (picked === "lesson") line.setAttribute("data-office-target", "lesson");
      add(line);
    } else if (b.kind === "title" && head && section && section.lastElementChild === head) {
      // 소제목 바로 뒤의 송가(독서 후 송가)는 소제목 줄에 이름과 기도서에 인쇄된 출처를 적는다(「독서 후 송가  즈가리야송가 루가 1:68-79」.
      // ADR-059 §5, 사용자 결정 2026-12-01)
      const ref = el("span", { className: "lect-ref" }, b.text);
      if (b.source) ref.append(" ", el("span", { className: "rite-source" }, b.source));
      head.appendChild(ref);
    } else if (b.kind === "title") {
      const title = el("h4", { className: "lect-psalm rite-title" }, b.text);
      if (b.source) title.appendChild(el("span", { className: "rite-source" }, b.source));
      add(title);
    } else if (b.kind === "song") {
      /** @type {ReadingSlot} */
      const slot = { slot: "psalm", bookId: b.ref.bookId, label: "", refs: [{ chapter: b.ref.chapter, verseSpec: b.ref.verseSpec }] };
      add(buildReadingSection(slot, chapters, { bare: true, idTag: `rite${i}`, target: picked === "psalm" }));
      if (picked === "psalm") picked = null;
    } else if (b.kind === "verses") {
      const box = el("div", { className: "rite-verses chapter-text", lang: "ko" });
      for (const v of b.verses) {
        const p = el("p", { className: "rite-line" });
        p.appendChild(el("span", { className: "rite-mark rite-vnum", "aria-hidden": "true" }, String(v.n)));
        const text = el("span", { className: "rite-text" });
        for (const line of v.lines) text.appendChild(buildRiteRow(line));
        p.appendChild(text);
        wrapQuoteRuns(p, ".rite-row");
        holdResponsoryMarks(p);
        box.appendChild(p);
      }
      add(box);
    } else if (b.kind === "choice") {
      add(buildChoiceNav(b.name, b.titles, b.selected, (k) => pickHref(b.param, k), b.param, "rite-choice", b.labels));
      picked = b.param === "psalm" || b.param === "lesson" ? b.param : null;
    } else if (b.kind === "numbers") {
      // 번호 단추는 화면의 폭과 상관없이 늘 안내 아래 줄의 왼쪽이다(ADR-068 §3 「번호 단추의 자리」, 사용자 결정 2026-12-06)
      const row = el("div", { className: "rite-pick" });
      if (b.rubric) row.appendChild(buildRiteRubric(b.rubric, null));
      row.appendChild(buildRiteNumbers(b, pickHref));
      add(row);
    } else if (b.kind === "psalms") {
      addHeadRef(riteHeadRef(b.reading));
      const o = { bare: true, gloriaEach: true, gloriaPrinted: b.gloria, idTag: `rite${i}`, ...pickOf(b.reading) };
      for (const node of buildOfficeReading(b.reading, chapters, o)) add(node);
    } else if (b.kind === "reading") {
      addHeadRef(riteHeadRef(b.reading));
      const lead = (/** @type {OfficePiece} */ piece) => buildRiteLine({
        kind: "line", role: "leader", mark: "○", lines: [riteAnnounce(b.announce || "", b.n, officeBookName(piece, chapters))], continues: false, gap: false, gloria: false,
      });
      for (const node of buildOfficeReading(b.reading, chapters, { bare: true, lead, idTag: `rite${i}`, ...pickOf(b.reading) })) add(node);
    } else if (b.kind === "collect") {
      const node = collects ? buildCollects(collects, true) : null;
      if (node) add(node);
      else if (b.rubric) add(buildRiteRubric(b.rubric, null));
    } else if (b.kind === "eureading" && eu) {
      // 복음(`n` 0)의 알리는 † 줄은 조립이 앞의 단락에 이미 실었다. 부활밤의 서신은 알리는 말이 없다(`announce` null)
      const slot = eu.readings[b.slot];
      if (!slot) return;
      addSlotRef(slot.label);
      if (b.announce) {
        add(buildRiteLine({
          kind: "line", role: "leader", mark: "○", lines: [riteAnnounce(b.announce, b.n, officeBookName(slot, chapters))], continues: false, gap: false, gloria: false,
        }));
      }
      add(buildReadingSection(slot, chapters, { bare: true, idTag: `rite${i}`, shortSlot: eu.shortOf(slot), target: true }));
    } else if (b.kind === "eupsalm" && eu) {
      const slot = eu.readings.psalm;
      if (!slot) return;
      addSlotRef(slot.label);
      // 성 목요일과 성 금요일은 시편 끝의 송영을 생략한다(`gloria: false`, 120쪽)
      add(buildReadingSection(slot, chapters, { bare: true, gloriaEnd: b.gloria !== false, idTag: `rite${i}`, shortSlot: eu.shortOf(slot), target: true }));
    } else if (b.kind === "eulesson") {
      add(buildReadingSection(b.reading, chapters, { bare: true, idTag: `rite${i}` }));
    }
  });
  return out;
}

/**
 * 성무일과 탭을 그린다(ADR-060 §1) — 동기. `commit`처럼 받을 것을 모두 받고 이 라우트가 아직 지금 것일 때만 부른다.
 * 머리 아래에 그 기도의 시편과 독서를 차례로 싣는다. 본기도는 싣지 않는다(ADR-057 §3). 예식문 전체로 보면(`o.rite`, 낮기도와 밤기도는 늘) 머리 아래가
 * 예식문이다(ADR-059, ADR-068 §3). 성무일과 독서 표나 예식문을 받지 못했거나 그날의 독서가 없으면 그 사실을 적고, 탭 줄은 그대로 둔다. 탭이
 * 날마다 나타났다 사라지면 자리가 흔들린다.
 * @param {OfficeTabModel} o @param {LectionaryTab[]} tabs @param {Map<string, BibleChapter | null>} chapters
 * @param {{ blocks: RiteBlock[] | null, collects: LectionaryModel | null, pickHref: RitePickHref, picks?: OfficePicks }} [rite]
 *   예식문의 조각(받지 못했으면 null)과 본기도, 칩과 번호 단추의 주소, 「또는」이 있는 칸에서 고른 것(두 형식이 함께 쓴다)
 */
function commitOffice(o, tabs, chapters, rite) {
  const picks = rite?.picks ?? NO_PICKS;
  const underlineFrom = tabUnderlineSpot($tabs);   // 탭 줄을 비우기 전에(`commitLiturgicalTitle`)
  const rowScroll = $tabs.querySelector(".lect-tabs")?.scrollLeft ?? 0;
  const endFrom = dateBarEndSpot();   // 머리를 비우기 전에. 「오늘」이 나타나거나 사라지면 옆 단추가 이 자리에서 옮겨 간다(ADR-084 §1)
  commitLiturgicalTitle("lectionary");
  commitTitleDateNav(o, () => officeShareOf(o), endFrom);
  commitTabs(tabs, underlineFrom, rowScroll);
  clearNode($app);
  const scrollTop = scrollAfterDraw(startsFromTop(o.date, o.tab, o.rite));
  const root = el("div", { className: "lectionary" });
  const failure = !o.loaded ? OFFICE_LOAD_FAILURE : o.rite && !(rite && rite.blocks) ? RITE_LOAD_FAILURE : null;
  // 스위치를 누른 그리기는 열려 있던 ⓘ 안내를 연 채 그린다(`switchRite`, 감사성찬례 탭의 `commit`과 같다)
  const info = infoOpenOnNextDraw;
  infoOpenOnNextDraw = null;
  const infoOpen = !!info && info.open && (info.seq === null || info.seq === window.routeSeq?.());
  root.appendChild(buildOfficeHeader(o, o.rite && !failure, infoOpen));
  if (failure) {
    // 이 탭만 그리지 못했다. 감사성찬례 탭은 그대로 열린다(ADR-056 §5). 다음 행동은 다른 실패 화면과 같은 「다시 불러오기」다
    root.appendChild(emptyState({ icon: null, title: failure, subtitle: RELOAD_SUBTITLE }));
    root.appendChild(el("p", { className: "state-action" }, buildReloadButton()));
  } else if (o.rite && rite && rite.blocks) {
    root.append(...buildRiteBody(rite.blocks, chapters, rite.collects, rite.pickHref, picks));
    bindCopyAttribution(root, copyCitation, {
      unitSelector: ".lect-reading",
      bailoutSelector: ".lect-head, .rite-head, .rite-rubric, .rite-line, .rite-title, .rite-verses, .rite-choice, .rite-pick, .lect-collects",
      strictRoot: true, tail: { selector: ".lect-gloria", text: gloriaCopyText },
    });
  } else if (!o.readings.length) {
    root.appendChild(emptyState({ icon: null, title: "독서 없음", subtitle: `이날 ${OFFICE_NAME[o.tab]}에 정한 독서가 없습니다.` }));
  } else {
    // 영광송은 시편 한 편이 끝날 때마다다. 예식문의 오늘의 시편과 같다(ADR-060 §1, 사용자 결정 2026-11-30)
    // 「또는」이 있는 칸은 칩으로 하나를 고른다(ADR-060 §1). 칩의 글자는 이 탭의 머리처럼 표의 표기다
    for (const reading of o.readings) {
      root.append(...buildOfficeReading(reading, chapters, {
        gloriaEach: true, pick: picks.of[reading.slot] ?? 0,
        // Without picks there is no address for a chip, so show the first one without chips rather than links to ""
        pickHref: picks === NO_PICKS ? undefined : (k) => picks.href(reading.slot, k),
      }));
    }
    bindCopyAttribution(root, copyCitation, {
      unitSelector: ".lect-reading", bailoutSelector: ".lect-head, .office-choice", strictRoot: true,
      tail: { selector: ".lect-gloria", text: gloriaCopyText },
    });
  }
  $app.appendChild(root);
  settleBodyFont();   // 본문의 글꼴이 오기까지 보이지 않게 둔다(최대 0.8초, ADR-101 §7)
  if (scrollTop !== null && window.scrollY !== scrollTop) window.scrollTo({ top: scrollTop, behavior: "instant" });
  // 받지 못했으면 안 된 것도 함께 읽힌다. 제목만 들리면 성공한 화면과 귀로 구별되지 않는다(views.js `commitFailure`와 같다)
  announce(`${dateLabel(o.date)} — ${shortName(o.dayName)} ${OFFICE_NAME[o.tab]}${failure ? ` — ${failure}` : ""}`);
  // 여기서 캘린더 탭을 누르면 이 날로 간다(ADR-038 §1, tab-history.js `pickCalendarTabDest`). 화면을 다 그린 뒤에 적는다. 그리다 던지면 실패
  // 화면이라 오늘이고, 크기가 바뀌어 상단 바만 다시 그릴 때(`commitTitleDateNav`)는 이 라우트가 그린 것으로 치지 않는다
  window.tabHistory?.rememberReadingDate(o.date);
}

/**
 * 감사성찬례 탭의 예식문(ADR-086). `blocks`가 null이면 예식문 데이터를 받지 못했다. `pickHref`는 칩의 주소다. `propers`는 안내의 「절기에 맞는 다른 …」이
 * 여는 시트이고(ADR-086 §9), 맨 위는 이 화면에 열린 날짜의 절기 특정문이다.
 * @typedef {{ blocks: RiteBlock[] | null, pickHref: RitePickHref, propers: PropersOpener | null }} EucharistRiteDraw
 */
/**
 * 감사성찬례 탭 제목 줄의 그날 스위치(ADR-086 §2). `on`은 예식문을 그리는가, `marks`는 ⓘ 안내에 기호의 뜻을 적는가(예식문을 받았을 때),
 * `infoOpen`은 ⓘ 안내를 연 채 그리는가(스위치를 누르기 전에 열려 있었다).
 * @typedef {{ on: boolean, marks: boolean, infoOpen: boolean }} EucharistSwitch
 */

/**
 * Commit the whole view — synchronous, called only after every await resolved
 * and the route is still current.
 * 예식문(`rite`, ADR-086)이면 제목 영역과 전례독서 목록, 독서 카드는 그대로 두고, 그 아래 본기도와 독서 자리에 예식문을 그린다. 예식문 데이터를 받지
 * 못했으면 그 자리에 안내와 「다시 불러오기」를 둔다(성무일과 탭과 같다).
 * @param {LectionaryModel} m @param {LectionaryTab[]} tabs @param {Map<string, BibleChapter | null>} chapters
 * @param {EucharistRiteDraw | null} [rite]
 * @param {boolean} [switchable]  그날 예식문이 있어 제목 줄에 스위치와 ⓘ를 두는가(성 토요일 낮은 없다, `riteAvailable`)
 * @param {string | null} [note]  독서만 그리는 화면의 본기도 위에 둘 붉은 안내 글(성 토요일, `eucharistNoRiteNote`)
 */
function commit(m, tabs, chapters, rite = null, switchable = false, note = null) {
  // 문서 제목 「전례독서」 · 오디오 바(views.js), 머리의 제목 자리에는 날짜 이동 줄(사용자 결정 2026-11-03).
  const underlineFrom = tabUnderlineSpot($tabs);   // 탭 줄을 비우기 전에(`commitLiturgicalTitle`)
  const rowScroll = $tabs.querySelector(".lect-tabs")?.scrollLeft ?? 0;
  const endFrom = dateBarEndSpot();   // 머리를 비우기 전에(위 `commitOffice`와 같다)
  commitLiturgicalTitle("lectionary");
  commitTitleDateNav(m, () => eucharistShareOf(m), endFrom);
  commitTabs(tabs, underlineFrom, rowScroll);
  clearNode($app);
  const scrollTop = scrollAfterDraw(startsFromTop(m.date, "eucharist", !!rite));
  // 독서만으로 그리면 접은 부를 비운다. 스위치로 예식문을 다시 열면 모두 펼쳐 있다(ADR-086 §6)
  if (!rite) riteFolds = null;

  const root = el("div", { className: "lectionary" });
  // 붙이기 · 알리기 — 빈 전례일 화면도 같은 끝이다. 누른 컨트롤로 포커스를 돌려주는 것은 그 뒤 라우터의 몫이다(routing.js).
  const finish = () => {
    $app.appendChild(root);
    settleBodyFont();   // 본문의 글꼴이 오기까지 보이지 않게 둔다(최대 0.8초, ADR-101 §7)
    if (scrollTop !== null && window.scrollY !== scrollTop) window.scrollTo({ top: scrollTop, behavior: "instant" });
    announceDay(m);
  };
  // 스위치를 누른 그리기는 열려 있던 ⓘ 안내를 연 채 그린다(`switchRite`)
  const info = infoOpenOnNextDraw;
  infoOpenOnNextDraw = null;
  const infoOpen = !!info && info.open && (info.seq === null || info.seq === window.routeSeq?.());
  root.appendChild(buildHeader(m, switchable ? { on: !!rite, marks: !!rite && !!rite.blocks, infoOpen } : null));

  if (m.empty) {
    const rank = m.selected.observance.rank;
    const isCommemoration = rank === "commemoration";
    root.appendChild(emptyState({
      icon: null,
      title: isCommemoration ? "기념일 — 본문 없음" : "고유 본문 없음",
      // 본문 없는 후보는 2026-11-04부터 전례독서 목록에 없고 주소로 가리켜도 기본 독서다. 그래서 이 화면은 기본 독서 후보 자신이 비었을
      // 때만 나온다(실데이터 2025-2027에는 없다 — lectionary.data.test.js). 본문 없는 축일(세계평화 — 기도서에
      // 본기도가 없다, 설계서 미결51)의 문구가 따로다. 화면 글에 「관측일」을 쓰지 않는다(사용자 결정 2026-10-24). 고를 후보가
      // 없으면(전례독서 목록이 없는 날) 「다른 독서를 선택하세요」를 붙이지 않는다 — 고를 것이 없다(PR #467 리뷰)
      subtitle: (isCommemoration
        ? "기념일은 고유 본기도와 독서를 두지 않습니다."
        : rank === "minor_feast"
          ? "독서 본문 없이 기념하는 축일입니다."
          : "따로 정한 독서가 없습니다.") + (m.choices.length > 1 ? " 다른 독서를 선택하세요." : ""),
    }));
    finish();
    return;
  }

  if (rite) {
    const cards = buildReadingCards(m);
    if (cards) root.appendChild(cards);
    if (!rite.blocks) {
      root.appendChild(emptyState({ icon: null, title: RITE_LOAD_FAILURE, subtitle: RELOAD_SUBTITLE }));
      root.appendChild(el("p", { className: "state-action" }, buildReloadButton()));
      finish();
      return;
    }
    const form = rite.blocks.find((b) => b.kind === "choice" && b.param === "form");
    const readings = Object.fromEntries(m.slots.map((x) => [x.slot, x]));
    root.append(...buildRiteBody(rite.blocks, chapters, m, rite.pickHref, NO_PICKS, {
      readings, shortOf: (slot) => shortSlotOf(m, slot), folded: riteFoldsFor(m.date, form && form.kind === "choice" ? form.selected + 1 : 1),
      propers: rite.propers,
    }));
    // 예식문의 글은 브라우저가 복사한다. 독서 본문만 출처를 붙인다(성무일과 탭의 예식문과 같다)
    bindCopyAttribution(root, copyCitation, {
      unitSelector: ".lect-reading",
      bailoutSelector: ".lect-head, .lect-cards, .rite-part-head, .rite-head, .rite-rubric, .rite-line, .rite-title, .rite-verses, .rite-choice, .rite-pick, .lect-collects",
      strictRoot: true, tail: { selector: ".lect-gloria", text: gloriaCopyText },
    });
    finish();
    return;
  }

  if (note) root.appendChild(el("p", { className: "lect-rite-note rite-rubric" }, note));
  const collects = buildCollects(m);
  if (collects) root.appendChild(collects);
  // 독서 카드는 독서만 바꾸므로 본기도 아래, 제1독서 바로 위에 둔다(사용자 결정 2026-11-05)
  const cards = buildReadingCards(m);
  if (cards) root.appendChild(cards);

  if (m.group) {
    // 「모든 별세자의 날 독서」 같은 본문 제목은 두지 않는다 — 머리의 제목이 같은 이름이다(사용자 결정 2026-11-03).
    for (const slot of m.slots) root.appendChild(buildReading(m, slot, chapters));
    // 복사 — 루트에 한 번(섹션마다가 아니라): 여러 독서에 걸친 선택도 섹션마다 「본문 — 출처」로 다 싣는다. 본기도 · 전례독서 목록 ·
    // 헤더 글자까지 고르면 브라우저 기본 복사(고른 것을 빠뜨리지 않게 — 자체 리뷰 2026-10-13)
    // 시편 끝 영광송까지 고르면 그 시편 블록에 함께 싣는다 — 출처 줄 앞(머지 전 검토 2026-10-14; 전례 표기를 남기는 것과 같은
    // 이유 — 주보 등 전례 용도, 사용자 결정 2026-10-13).
    bindCopyAttribution(root, copyCitation, {
      unitSelector: ".lect-reading", bailoutSelector: ".lect-head, .lect-collects, .lect-cards", strictRoot: true,
      tail: { selector: ".lect-gloria", text: gloriaCopyText },
    });
  } else {
    root.appendChild(emptyState({ icon: null, title: "독서 없음", subtitle: "독서는 없고 본기도만 있습니다." }));
  }
  finish();
}

/**
 * 그날의 모델 — 두 묶음을 받은 뒤에 동기로 만든다. 전례독서 화면과 캘린더의 목록 줄이 같이 쓴다.
 * @param {ResolvedDate} resolved
 * @param {LectionaryQuery} query
 * @param {boolean} [personal]  소속교회와 세례명을 넣는가. 성무일과 탭의 머리는 넣지 않은 그날의 이름과 색을 쓴다. 성무일과는 표에 없는 축일의 날에
 *   그날의 줄을 읽으므로(ADR-056 §2) 소속교회의 축성일이 머리의 이름이 되지 않는다
 * @returns {LectionaryModel | null}
 */
function lectionaryModelOf(resolved, query, personal = true) {
  const date = resolved.date;
  /** @type {Map<string, ReadingGroup[]>} */
  const groupsCache = new Map();
  const groupsOf = (/** @type {Candidate} */ c) => {
    const key = c.observance.id;
    let g = groupsCache.get(key);
    if (!g) { g = findReadings(resolved, c); groupsCache.set(key, g); }
    return g;
  };
  const dedications = findDedications(date);
  // 소속교회는 늘 기기에 저장된 값으로 읽는다(ADR-041 §8). 그날이 그 교회의 축성일이면 후보를 한 번 만들어, 본기도(공통 「성당 축성일」)를
  // 엔진에서 받고 화면 모델에도 같은 후보를 넘긴다
  const parish = personal ? loadParish() : "";
  const mine = personal ? myDedicationOf(dedications, parish) : null;
  const collectEntries = findCollects(mine ? { ...resolved, candidates: [mine.candidate, ...resolved.candidates] } : resolved);
  // 세례명도 기기에 저장된 값으로 읽는다(ADR-041 §5, §8)
  return buildLectionaryModel(resolved, query, groupsOf, collectEntries, loadLectionaryTrack(), dedications, loadLectionaryAltShow(), findFoundings(date, parish), mine,
    findSaintFeasts(personal ? loadBaptismalSaint() : ""));
}

/**
 * 설정이 정하는 형식(ADR-059 §1). 「성무일과」가 예식문 전체이면 설정 「요일과 절기에 맞춘 송가」에 따라 예식문이나 요일별 송가의 예식문이다.
 * @returns {OfficeForm}
 */
function settingForm() {
  return loadOfficeBody() !== "rite" ? "readings" : loadOfficeCanticles() === "weekly" ? "weekly" : "rite";
}

/**
 * 탭 줄에 두는 낮기도와 밤기도 탭(ADR-071 §1, ADR-068 §1). 설정 「성무일과」가 예식문 전체이면 둘 다다. 독서만이어도 그 탭을 보고 있으면(받은
 * 링크, 보던 중에 설정을 바꾼 화면) 고른 탭이 탭 줄에 있어야 하므로 그 탭만 둔다.
 * @param {LectionaryTabKey | null} active  고른 탭. 감사성찬례는 null도 받는다
 * @returns {FixedRiteTab[]}
 */
function showsFixed(active) {
  const rite = settingForm() !== "readings";
  return /** @type {FixedRiteTab[]} */ (["midday", "compline"]).filter((t) => rite || active === t);
}

/**
 * 아침기도나 저녁기도 탭을 어느 형식으로 그릴지(ADR-059 §1). 주소가 정한다(`rite=1`이면 예식문, `canticles=1`도 있으면 요일별 송가의 예식문). 다만
 * 설정을 따라 연 기록(그 기록의 `officeBody`가 그때 설정의 형식)이면, 설정이 바뀐 뒤 다시 보일 때 새 설정을 따른다. 설정 화면에서 바꾸고 뒤로
 * 왔을 때, 큰 화면에서 팝오버로 바꿨을 때가 그렇다. 설정과 다른 형식으로 연 주소(받은 링크)는 설정을 바꿔도 그대로다. `state`는 이 기록에 남길
 * 값이다. 「성무일과」와 「요일과 절기에 맞춘 송가」를 한 값(`settingForm`)으로 비교하므로, 요일별 송가만 바꿔도 설정을 따라 연 예식문이 따라간다.
 * 설정을 따라 연 기록인지는 그 기록을 처음 그릴 때 정한다. 받은 링크의 기록(`officeBody: null`)은 나중에 설정이 그 형식과 같아진 채 다시 그려도
 * 설정을 따라 연 기록이 되지 않는다. 그러면 설정을 다시 바꿀 때 받은 링크의 형식이 바뀐다.
 * @param {OfficeForm} urlForm  주소의 형식
 * @returns {{ form: OfficeForm, state: Record<string, unknown> }}
 */
function officeBodyOf(urlForm) {
  const prev = currentState();
  const { form, followed } = followSetting(prev, "officeBody", urlForm, settingForm());
  return { form, state: { ...prev, officeBody: followed } };
}

/**
 * 감사성찬례 탭을 어느 형식으로 그릴지(ADR-086 §1, §2). 규칙은 `officeBodyOf`와 같다. 주소가 정하고(`rite=1`이면 예식문), 설정을 따라 연 기록은
 * 설정이 바뀐 뒤 다시 보일 때 새 설정을 따른다. 받은 링크와 그날의 스위치로 바꾼 기록(`eucharistBody: null`)은 설정을 바꿔도 그대로다.
 * 설정은 그날의 설정 형식이다(`loadEucharistBodyOn`, ADR-093 §6). 주일을 앱 안에서 열었으면 설정을 꺼도 예식문이다.
 * @param {EucharistBody} urlForm  주소의 형식 @param {string} date  "YYYY-MM-DD" @returns {{ form: EucharistBody, state: Record<string, unknown> }}
 */
function eucharistBodyOf(urlForm, date) {
  const prev = currentState();
  const { form, followed } = followSetting(prev, "eucharistBody", urlForm, loadEucharistBodyOn(date));
  return { form, state: { ...prev, eucharistBody: followed } };
}

/** 이 기록에서 다시 열 ⓘ 안내의 id(`buildTabInfo`). 설정 링크를 누를 때 적는다(#1053). */
const REOPEN_INFO = "reopenInfo";

/** 이 기록의 `history.state`(객체가 아니면 빈 객체). @returns {Record<string, unknown>} */
function currentState() {
  return history.state && typeof history.state === "object" ? /** @type {Record<string, unknown>} */ (history.state) : {};
}

/**
 * 예식문의 오늘의 본기도(ADR-059 §4). 그날 지정 전례일의 본기도이고 감사성찬례 탭과 같은 조회다. 전일이나 전야의 줄을 쓰는 저녁은 다음 날 지키는
 * 축일의 본기도다(사용자 결정 2026-11-30). 한 축일에 감사성찬례가 여럿인 날(12월 25일)은 기도마다 정한 감사성찬례의 본기도다(`officeEucharistOf`,
 * 사용자 결정 2026-12-25). 전일의 저녁(12월 24일)은 그 표를 쓰지 않고 다음 날 지정 전례일(성탄 낮)의 본기도다. 소속교회와 세례명은 넣지 않는다. 대체안 번호는 이 탭의 주소에 `collect`를 붙인 주소로 간다.
 * 낮기도 본기도의 「오늘」도 이 조회다(ADR-071 §3). 낮기도는 독서 표를 쓰지 않아 `officeDay`가 없고 그날의 본기도다.
 * @param {ResolvedDate} resolved @param {string} date @param {OfficeDay | null} officeDay @param {"morning" | "midday" | "evening"} tab
 * @param {number | null} collect  주소의 `collect` @param {string} here  이 탭의 주소
 * @returns {LectionaryModel | null}
 */
function riteCollectsOf(resolved, date, officeDay, tab, collect, here) {
  const eve = tab === "evening" && !!officeDay && !!officeDay.evening.row && officeDay.evening.row.eve;
  const next = eve ? addDays(date, 1) : null;
  const source = next && isComputableDate(next) ? resolveDate(next) : eve ? null : resolved;
  const obs = source && !eve ? officeEucharistOf(source, tab) : null;
  const m = source ? lectionaryModelOf(source, { obs, track: null, set: null, collect }, false) : null;
  if (!m || !m.collects.length) return null;
  return { ...m, hrefs: { ...m.hrefs, collects: m.collects.map((_, i) => (i === 0 ? here : `${here}&collect=${i + 1}`)) } };
}

/**
 * 낮기도와 밤기도 탭(ADR-071 §1, §3, ADR-068 §1, §3). 성무일과 독서 표를 쓰지 않아 기다리지 않고, 예식문만 받는다. 고른 것은 주소에 적고(첫째는
 * 적지 않는다), 범위 밖의 값이나 다른 탭의 값은 뺀다. 예식문을 받지 못했으면 주소의 고른 것을 그대로 둔다. 「다시 불러오기」가 같은 주소를 다시 열어
 * 고른 것으로 돌아온다. 형식이 없어 설정을 따라 연 기록인지(`officeBody`)를 남기지 않는다.
 * 낮기도 본기도의 「오늘」은 그날의 본기도다(`riteCollectsOf`, 아침기도와 같은 조회). 그날의 본기도가 없으면 「오늘」 단추를 두지 않는다.
 * 대체안(`collect`)은 「오늘」을 골랐을 때만 주소에 적는다.
 * @param {FixedRiteTab} id @param {ResolvedDate} resolved @param {string} date @param {string} base  그날의 전례독서 주소
 * @param {LectionaryRoute} parsed  주소의 고른 것(`ritePicks`)과 낮기도의 대체안(`collect`)
 * @param {Promise<boolean>} riteReady  예식문을 받았는가 @param {() => boolean} isStale
 * @returns {Promise<string>}
 */
async function renderFixedRite(id, resolved, date, base, parsed, riteReady, isStale) {
  const riteLoaded = await riteReady;
  if (isStale()) return PAGE_TITLE;
  const day = lectionaryModelOf(resolved, { obs: null, track: null, set: null, collect: null }, false);
  if (!day) return pickAnotherDate("이 날짜는 교회력에 없습니다");
  const tab = buildOfficeTabModel(day, id, null, true);
  const parsedPicks = parsed.ritePicks ?? {};
  const params = FIXED_PICK_PARAMS[id];
  const here = `${base}${officeQuery(id)}`;
  // 낮기도의 「오늘」(ADR-071 §3). 대체안의 주소는 고른 것을 안 뒤에 다시 적는다
  const found = id === "midday" && riteLoaded ? riteCollectsOf(resolved, date, null, "midday", parsed.collect ?? null, here) : null;
  // 받은 데이터에 그 예식이 없으면(옛 데이터) null이라 받지 못한 것과 같이 적는다
  const blocks = riteLoaded ? findFixedRite(id, parsedPicks, found !== null) : null;
  // 고르지 않은 시편의 본문도 받는다. 연결이 끊긴 뒤에 칩을 눌러도 본문이 보인다(ADR-068 §3)
  const chapters = await loadSlotChapters(blocks ? riteSlots(blocks) : []);
  if (isStale()) return PAGE_TITLE;
  /** @type {RitePicks} */
  const picked = {};
  if (blocks) {
    for (const b of blocks) {
      if ((b.kind === "choice" || b.kind === "numbers") && isFixedPick(b.param) && b.selected > 0) picked[b.param] = b.selected + 1;
    }
  } else Object.assign(picked, parsedPicks);
  /** @param {RitePicks} of  1부터의 차례 */
  const pickQueryOf = (of) => params.map((k) => (of[k] && of[k] > 1 ? `&${k}=${of[k]}` : "")).join("");
  const pickQuery = pickQueryOf(picked);
  const todayPicked = !!blocks && blocks.some((b) => b.kind === "numbers" && b.today && b.selected === b.count);
  // 「오늘」의 본기도와 대체안의 주소. 세트와 짝지어진 본기도(`collectsLinked`)는 `collect`를 읽지 않으므로 적지 않는다(아침기도와 같다)
  const collects = todayPicked && found
    ? { ...found, hrefs: { ...found.hrefs, collects: found.collects.map((_, i) => `${here}${pickQuery}${i === 0 ? "" : `&collect=${i + 1}`}`) } } : null;
  const collectQuery = id !== "midday" ? ""
    : !blocks ? (parsed.collect ? `&collect=${parsed.collect}` : "")
      : collects && !collects.collectsLinked && collects.collectIndex > 0 ? `&collect=${collects.collectIndex + 1}` : "";
  // 이 화면이 쓰지 않는 쿼리(캠페인 표지 등)는 남기고, 다른 탭의 값(형식, 초대 시편, 「또는」의 칸)과 고르는 값은 뺀다
  const address = `${here}${pickQuery}${collectQuery}`
    + otherQuery(location.search, ["office", "rite", "canticles", "invitatory", ...OFFICE_PICK_SLOTS, ...FIXED_PICK_PARAMS.compline]);
  // 칩과 번호 단추의 주소는 다른 자리에서 고른 것을 이어 간다. 본기도의 번호를 바꾸면 「오늘」의 대체안은 버린다. 고른 번호는 이 화면의
  // 주소라, 고른 「오늘」을 다시 눌러도 대체안이 그대로다(다른 탭의 고른 칩과 같다)
  /** @type {RitePickHref} */
  const pickHref = (param, k) => (!isFixedPick(param) ? ""
    : `${here}${pickQueryOf({ ...picked, [param]: k + 1 })}${param === "prayer" && k + 1 !== (picked.prayer ?? 1) ? "" : collectQuery}`);
  // Only when something changed (WebKit throws past its replaceState budget, see the office branch). The entry's state stays as it is
  if (address !== location.pathname + location.search) history.replaceState(history.state, "", address);
  // 아침기도와 저녁기도 탭은 설정의 형식으로 연다. 낮기도와 밤기도에는 이어 갈 형식이 없다(ADR-068 §1)
  commitOffice(tab, lectionaryTabs(base, id, address, settingForm(), showsFixed(id), loadEucharistBodyOn(date)), chapters, { blocks, collects, pickHref });
  noteSlotReading(date, resolved, id, null);
  noteDrawnTab(date, id);
  return `${shortName(tab.dayName)} ${OFFICE_NAME[id]}`;
}

/**
 * 그린 화면이 오늘의 시간대 탭이면 그 주소와 시간대를 기억한다(ADR-084 §3, `slotReading`). 시간대 탭은 지금 시각으로 고르는 탭이고, 시각으로 여는
 * 전례(부활밤, 성탄 밤과 새벽)가 있으면 그 전례를 고른 감사성찬례 탭이다. 어떻게 들어왔든(「오늘」, 캘린더, 탭, ‹ ›) 같다. 시간대 탭이 아닌 화면은
 * 기억을 바꾸지 않는다. 주소를 고쳐 쓴 뒤에 부른다.
 * @param {string} date  그린 날 @param {ResolvedDate} resolved  그날의 교회력 @param {LectionaryTabKey} tab  그린 탭
 * @param {string | null} obs  감사성찬례 탭에서 고른 전례일(성무일과 탭은 null)
 * @param {EucharistBody | null} [eucharist]  감사성찬례 탭이 설정을 따라 연 기록이면 그 설정(`eucharistBodyOf`)
 * @param {OfficeForm | null} [form]  돌아갈 수 있는 설정의 형식. 아침기도와 저녁기도 탭은 설정을 따라 연 기록일 때의 설정(`officeBodyOf`)이고 아니면
 *   null이라 「오늘」이 돌아가지 않는다. 다른 탭은 지금 설정의 형식이다
 */
function noteSlotReading(date, resolved, tab, obs, eucharist = null, form = settingForm()) {
  const now = new Date();
  const minutes = now.getHours() * 60 + now.getMinutes();
  // 그날은 지금 시간대가 여는 날이다. 5시 전의 밤기도는 전날이다(ADR-074 §1, 이슈 #1187)
  if (date !== officeDayOf(tab, todayKey(now), minutes)) return;
  const rite = settingForm() !== "readings";
  const eveningStart = eveningStartOf(loadSunsetPlace(), now, Intl.DateTimeFormat().resolvedOptions().timeZone).minutes;
  // 시각으로 여는 전례는 기기 날짜의 교회력으로 본다. 전날의 밤기도(위에서 date가 전날)를 그린 때에는 그 전례가 없다. 12월 26일 새벽에 그린
  // 12월 25일의 밤기도를 25일의 성탄 밤으로 보아 기억하지 않던 것을 막는다
  const timed = date === todayKey(now) ? timedLiturgyId(resolved.candidates, minutes, eveningStart) : null;
  const slotTab = timed ? "eucharist" : officeTabAt(minutes, rite, eveningStart) ?? "eucharist";
  if (tab !== slotTab || (timed && obs !== timed)) return;
  slotReading = { date, start: slotStartAt(minutes, rite, eveningStart, date.slice(5)), tab, obs: timed, form, eucharist, path: location.pathname + location.search };
}

/**
 * 그리기를 마친 탭의 날짜와 탭, 그때 그 탭의 기도의 날(기기의 날짜, 5시 전의 밤기도는 전날, `officeDayOf`)을 읽기 기록의 추적기에 남긴다(ADR-078 §5, ADR-103 설계 §5 「재는 방문」). 라우터가 그린 뒤
 * 추적기를 시작하고, 전례독서 탭의 건은 이 날짜를 여덟째 값으로 적는다. 그리기를 시작할 때 비우므로 실패 화면에는 남지 않는다.
 * @param {string} date  그린 날 @param {LectionaryTabKey} tab
 */
function noteDrawnTab(date, tab) {
  const now = new Date();
  noteLectionaryDrawn({ date, tab, openedDay: officeDayOf(tab, todayKey(now), now.getHours() * 60 + now.getMinutes()) });
}

/**
 * Full-screen lectionary view for /lectionary[/<date>] (ADR-038 §3). Returns the
 * page title for the router's page meta. Data-first: nothing touches #app until
 * every load finished and the route is still the current one (ADR-031 guard).
 * @param {LectionaryRoute} parsed
 * @returns {Promise<string | ViewTitle>}  세례명 줄과 축성일 화면은 방문 기록의 제목을 함께 돌려준다(ADR-041 §8)
 */
async function renderLectionaryView(parsed) {
  const routeSeq = window.routeSeq;   // 한 번 잡아 둔다 — 클로저 안에서도 타입이 좁혀지게
  const entrySeq = typeof routeSeq === "function" ? routeSeq() : null;
  const isStale = () => entrySeq !== null && typeof routeSeq === "function" && routeSeq() !== entrySeq;

  openingFrom = null;
  noteLectionaryDrawn(null);
  if (parsed.slug != null) return openNextReading(parsed.slug, isStale, parsed.from ?? null);
  let date = parsed.date || todayKey(new Date());
  if (!parseDate(date)) return pickAnotherDate("잘못된 날짜입니다");
  // 교회력을 계산하는 연도(엔진 — 1583-9999) 밖이면 자료를 받기 전에 알린다. 엔진의 `resolveDate`도 범위 밖에 null을
  // 낸다(그전엔 0100년대에서 날짜 이동이 같은 날을 돌려줘 탭이 멈췄다 — 자체 리뷰 2026-10-13).
  if (!isComputableDate(date)) return pickAnotherDate("교회력을 계산할 수 없는 날짜입니다");
  // 탭(ADR-060 §1). 주소에 `office`가 없으면 감사성찬례다. `office=auto`면 기기의 시각으로 고르고(ADR-066), 아래에서 주소를 그 탭의 주소로
  // 고쳐 쓴다
  // 예식문 전체이면 11시부터 낮기도, 21시부터 밤기도다(ADR-071 §2, ADR-068 §2). 주소는 그 탭의 주소로 고쳐 쓴다(`renderFixedRite`)
  // 해 지는 시각은 설정 「해 질 때 저녁기도」를 켠 기기에서만 저장한 위치로 계산하고, 아니면 17시다(ADR-074 §2). 위치는 동기화를 켠 사용자의 Drive에만 보낸다(ADR-112 §3)
  const now = new Date();
  const minutes = now.getHours() * 60 + now.getMinutes();
  const eveningStart = parsed.byTime ? eveningStartOf(loadSunsetPlace(), now, Intl.DateTimeFormat().resolvedOptions().timeZone).minutes : 0;
  let office = parsed.byTime ? officeTabAt(minutes, settingForm() !== "readings", eveningStart) : parsed.office ?? null;
  // 시각으로 고르는 전례(ADR-074 §5, ADR-083 §2). 시각으로 연 화면이 해 질 때부터 자정 전이고 그날에 저녁 전례(부활밤)가 있거나, 12월 25일의
  // 성탄 밤(0시부터 5시 전)이나 성탄 새벽(7시부터 10시 전)의 시간이면, 설정 「성무일과」와 상관없이 감사성찬례 탭을 그 전례로 연다. 후보는 교회력
  // 계산이 정하므로 탭을 고르기 전에 교회력 자료를 기다린다. 받지 못하면 그 전례가 없는 것으로 두고, 아래에서 같은 자료를 기다리는 곳이 실패
  // 화면을 낸다. 다른 날 아침에는 기다리지 않는다
  /** @type {string | null} */
  let timedObs = null;
  const isEvening = minutes >= eveningStart;
  const timedSlot = TIMED_EUCHARISTS.find((t) => date.slice(5) === t.monthDay && minutes >= t.from && minutes < t.to);
  if (parsed.byTime && (isEvening || timedSlot)) {
    // Start the other tables now: waiting for the calendar alone would put them one round trip later on a cold load.
    // Their failures are reported where they are awaited below.
    preloadLectionary().catch(() => {});
    preloadOffice().catch(() => {});
    try {
      await preloadCalendar();
      timedObs = timedLiturgyId(resolveDate(date)?.candidates ?? [], minutes, eveningStart);
    } catch { /* the Promise.all below draws the failure screen */ }
    if (isStale()) return PAGE_TITLE;
    if (timedObs) office = null;
  }
  // 날짜 없는 밤기도의 주소는 5시 전이면 전날의 밤기도다(ADR-074 §1, 사용자 결정 2026-12-25, 이슈 #1187). 시각으로 고른 밤기도도, 21시부터
  // 홈의 단추나 오늘의 탭 줄이 만든 `?office=compline`을 자정 뒤에 다시 그린 것(다른 탭에 다녀옴, 새로 고침)도 같다. 아래 `base`가 주소에 그
  // 날짜를 적는다. 날짜를 적은 주소(캘린더 목록의 줄)는 그 날짜를 연다. 성탄 밤은 위에서 감사성찬례 탭이 되어 여기에 오지 않는다
  const nightBefore = !parsed.date && office === "compline" ? officeDayOf("compline", date, minutes) : date;
  const shiftedNight = nightBefore !== date;
  date = nightBefore;
  // 캘린더나 시작 화면에서 열면 탭 줄이 아직 없다. 그 줄의 밑줄은 앞 시간대의 탭에서 온다(ADR-066 §4). 탭 줄이 있으면 누른 탭처럼 앞 탭에서 온다
  if (parsed.byTime && !$tabs.querySelector(".lect-tab")) {
    const tab = office ?? "eucharist";
    const fixed = showsFixed(tab);
    // 저녁 전례의 앞 시간대도 그날 낮의 감사성찬례라 밑줄이 움직이지 않는다(ADR-074 §5). 성탄 밤의 앞 시간대는 전날 밤이라 아침기도처럼 밤기도(탭
    // 줄에 없으면 저녁기도)에서 오고, 성탄 새벽의 앞 시간대는 그날 아침기도다(ADR-083 §2)
    const before = timedObs && !isEvening && timedSlot && timedSlot.from > 0
      ? officeTabAt(timedSlot.from - 1, settingForm() !== "readings", eveningStart) ?? "eucharist" : null;
    openingFrom = timedObs ? (isEvening ? "eucharist" : before ?? hourBefore("morning", fixed.includes("compline")))
      : hourBefore(tab, fixed.includes("compline"), fixed.includes("midday") && minutes >= 14 * 60);
  }
  // 「오늘」(날짜 없는 시각의 주소)이고 지금의 시간대가 오늘 읽던 시간대와 같으면 그 화면을 읽던 자리로 연다(ADR-084 §3). 주소를 그 화면의 주소로
  // 고쳐 쓰고 그 주소로 그린다. 고른 칩, 본기도 번호, 독서 세트가 그대로다. 캘린더 목록의 줄(날짜가 있는 시각의 주소)과 시작 화면은 앱을 쓰는 동안 이
  // 기억이 없거나 이 규칙을 쓰지 않는다
  const kept = slotReading;
  if (parsed.byTime && !parsed.date && kept && kept.date === date && kept.tab === (office ?? "eucharist") && kept.obs === timedObs
    && kept.form === settingForm() && (kept.tab !== "eucharist" || kept.eucharist === loadEucharistBodyOn(date))
    && kept.start === slotStartAt(minutes, settingForm() !== "readings", eveningStart, date.slice(5))) {
    const y = window.tabHistory?.scrollOf(kept.path) ?? null;
    history.replaceState(history.state, "", kept.path);
    parsed = /** @type {LectionaryRoute} */ (window.parsePath());
    office = parsed.office ?? null;
    timedObs = null;   // 그 화면의 주소가 고른 전례(`?obs=`)를 싣고 있다
    if (y !== null) resumeOnNextDraw = { y, seq: entrySeq };
  }
  markTab(office ?? "eucharist");
  // 형식(ADR-059 §1). 주소가 정하고, 설정을 따라 연 기록은 설정이 바뀌었으면 새 설정을 따른다(`officeBodyOf`). 시각으로 고른 성무일과 탭은
  // 설정의 형식이다(탭 링크와 같다)
  // 낮기도와 밤기도는 늘 예식문이라 형식이 없다(ADR-071 §1, ADR-068 §1)
  const fixedRite = office === "midday" || office === "compline";
  const body = office && !fixedRite
    ? officeBodyOf(parsed.byTime ? settingForm() : parsed.rite ? (parsed.canticles ? "weekly" : "rite") : "readings") : null;
  const rite = fixedRite || (!!body && body.form !== "readings");
  const riteReady = rite ? preloadRite().then(() => true, (err) => { console.error(err); return false; }) : null;
  // 성무일과 독서 표는 감사성찬례 독서 묶음과 따로 받는다(ADR-056 §5). 그 탭을 열었으면 기다리고, 받지 못하면 그 탭에 받지 못했다고 적는다.
  // 감사성찬례 탭에서는 기다리지 않고 미리 받아 두어, 탭을 바꿀 때 바로 그린다
  // 받지 못한 까닭(통신, 전례일 id가 없는 옛 표)은 콘솔에 남긴다. 화면은 그 탭에 받지 못했다고만 적는다
  const officeReady = preloadOffice().then(() => true, (err) => { console.error(err); return false; });
  try {
    await Promise.all([preloadCalendar(), preloadLectionary()]);
  } catch (err) {
    // 교회력 자료를 받지 못했다(오프라인 · 캐시 없음) — 이 뷰의 헤더 · 제목으로 실패 화면을 낸다. 낡은 요청이면 조용히
    // 끝낸다(route() 가 새 화면을 그리고 있다). 본문만 바꾸던 공용 오류 한 줄(renderError, 2026-11-24에 지웠다)로 넘기면 앞 화면의
    // 헤더 · 제목이 남았다(자체 리뷰 2026-10-13).
    // 화면 모듈을 받지 못했을 때와 같은 실패 화면이다 — 「다시 불러오기」가 그날을 다시 연다.
    if (isStale()) return PAGE_TITLE;
    console.error(err);
    return renderLiturgicalLoadFailure("lectionary");
  }
  if (isStale()) return PAGE_TITLE;

  const resolved = resolveDate(date);
  if (!resolved) return pickAnotherDate("이 날짜는 교회력에 없습니다");
  // 오늘의 주소에는 날짜가 없다. 탭도 그 주소에 붙여, 다음 날 다시 열면 그날의 같은 탭이다
  // 시각으로 고른 전례(저녁 전례, 자정 전례)와 전날의 밤기도는 날짜를 넣은 주소에 적는다. 날짜 없는 주소는 늘 기기의 오늘로 읽혀, 자정을 넘겨 새로 고치면
  // 다음 날이 되어 그 저녁 전례를 찾지 못한다(코드 리뷰 2026-12-11)
  const base = parsed.date || timedObs || shiftedNight ? `/lectionary/${date}` : "/lectionary";
  if (office === "midday" || office === "compline") {
    return renderFixedRite(office, resolved, date, base, parsed, /** @type {Promise<boolean>} */ (riteReady), isStale);
  }
  if (office && body) {
    const loaded = await officeReady;
    const riteLoaded = riteReady ? await riteReady : false;
    if (isStale()) return PAGE_TITLE;
    const day = lectionaryModelOf(resolved, { obs: null, track: null, set: null, collect: null }, false);
    if (!day) return pickAnotherDate("이 날짜는 교회력에 없습니다");
    const officeDay = loaded ? findOffice(date) : null;
    // 날짜 이동과 다른 성무일과 탭은 설정의 형식이다. 스위치로 바꾼 형식은 그날 이 탭에만 쓴다(ADR-086 §2, 사용자 결정 2026-12-27)
    const moveForm = settingForm();
    const tab = buildOfficeTabModel(day, office, officeDay, loaded, body.form, moveForm);
    const here = `${base}${officeQuery(office, body.form)}`;
    const blocks = rite && loaded && riteLoaded ? findRite(date, office, parsed.invitatory ?? null, body.form === "weekly") : null;
    // 「또는」 뒤의 칸도 함께 받는다. 화면은 칩으로 하나만 싣지만(`buildOfficeReading`), 연결이 끊긴 뒤에 칩을 눌러도 본문이 보인다. 예식문은 전례시편과 송가에서 읽는 시편과 송가도 받는다
    const pieces = blocks ? riteSlots(blocks) : tab.readings.flatMap((r) => [r, ...(r.or || [])]);
    const officeChapters = await loadSlotChapters(pieces);
    if (isStale()) return PAGE_TITLE;
    // 초대 시편(ADR-059 §3). 고른 차례는 첫째가 아닐 때만 적고, 고르는 묶음이 없는 날(부활절기)이나 범위 밖의 값은 뺀다.
    // 예식문을 받지 못했으면 본기도처럼 주소의 값을 그대로 둔다. 본기도 번호의 주소도 고른 시편을 이어 간다
    const choice = blocks ? blocks.find((b) => b.kind === "choice") : null;
    const invitatoryQuery = !blocks ? (rite && parsed.invitatory ? `&invitatory=${parsed.invitatory}` : "")
      : choice && choice.kind === "choice" && choice.selected > 0 ? `&invitatory=${choice.selected + 1}` : "";
    // 「또는」이 있는 칸에서 고른 것(ADR-060 §1). 첫째가 아닐 때만 적고, 「또는」이 없는 칸의 값이나 범위 밖의 값은 뺀다. 성무일과 독서 표를
    // 받지 못했으면 주소의 값을 그대로 둔다. 「다시 불러오기」가 같은 주소를 다시 열어 고른 것으로 돌아온다
    /** @type {Partial<Record<OfficeReading["slot"], number>>} */
    const picked = {};
    for (const r of officeDay ? officeDay[office].readings : []) {
      const v = parsed.picks?.[r.slot];
      if (v && r.or && v <= r.or.length + 1) picked[r.slot] = v - 1;
    }
    /** @param {Partial<Record<OfficeReading["slot"], number>>} of  0부터의 차례 */
    const pickQueryOf = (of) => OFFICE_PICK_SLOTS.map((k) => (of[k] ? `&${k}=${(of[k] ?? 0) + 1}` : "")).join("");
    const pickQuery = officeDay ? pickQueryOf(picked)
      : OFFICE_PICK_SLOTS.map((k) => (parsed.picks?.[k] ? `&${k}=${parsed.picks[k]}` : "")).join("");
    const collects = blocks ? riteCollectsOf(resolved, date, officeDay, office, parsed.collect ?? null, `${here}${invitatoryQuery}${pickQuery}`) : null;
    // 바뀐 형식은 주소에 적고, 설정을 따라 연 기록인지를 이 기록에 남긴다(ADR-059 §1)
    // 세트와 짝지어진 본기도(`collectsLinked`)는 주소의 `collect`를 읽지 않으므로 적지 않는다
    // 예식문을 받지 못해 본기도를 고르지 못했으면 주소의 대체안을 그대로 둔다. 「다시 불러오기」가 같은 주소를 다시 열어 고른 본기도로 돌아온다
    const collectQuery = !blocks ? (rite && parsed.collect ? `&collect=${parsed.collect}` : "")
      : collects && !collects.collectsLinked && collects.collectIndex > 0 ? `&collect=${collects.collectIndex + 1}` : "";
    // 이 화면이 쓰지 않는 쿼리(캠페인 표지 등)는 남긴다. 감사성찬례 탭이 주소를 고쳐 쓸 때와 같다(`withTrack`)
    const address = `${here}${invitatoryQuery}${pickQuery}${collectQuery}`
      + otherQuery(location.search, ["office", "rite", "canticles", "invitatory", ...OFFICE_PICK_SLOTS, "collect"]);
    // 초대 시편 칩, 「또는」의 칩, 본기도 번호의 주소는 서로 고른 것을 이어 간다
    // 아침기도와 저녁기도의 예식문에서 고르는 자리는 초대 시편뿐이다(ADR-059 §3)
    /** @type {RitePickHref} */
    const pickHref = (param, k) => (param === "invitatory" ? `${here}${k > 0 ? `&invitatory=${k + 1}` : ""}${pickQuery}${collectQuery}` : "");
    /** @type {OfficePicks} */
    const picks = { of: picked, href: (slot, k) => `${here}${invitatoryQuery}${pickQueryOf({ ...picked, [slot]: k })}${collectQuery}` };
    // Only when something changed: every date step already pushes an entry, and WebKit throws (Chrome silently drops the
    // call) once a page passes its pushState/replaceState budget, which would leave this render unfinished.
    const current = history.state && typeof history.state === "object" ? history.state : null;
    if (address !== location.pathname + location.search || !current || !Object.hasOwn(current, "officeBody")
      || current.officeBody !== body.state.officeBody) {
      history.replaceState(body.state, "", address);
    }
    // 고른 탭은 이 화면의 주소(본기도 대체안까지)다. 다시 눌러도 고른 대체안이 그대로이고 방문 기록이 늘지 않는다
    commitOffice(tab, lectionaryTabs(base, office, address, moveForm, showsFixed(office), loadEucharistBodyOn(date)), officeChapters,
      { blocks, collects, pickHref, picks });
    // 「오늘」은 스위치로 바꾸거나 받은 링크로 연 화면(`officeBody: null`)에 돌아가지 않고 설정의 형식으로 연다(감사성찬례 탭과 같다, ADR-086 §2)
    noteSlotReading(date, resolved, office, null, null, /** @type {OfficeForm | null} */ (body.state.officeBody ?? null));
    noteDrawnTab(date, office);
    return `${shortName(tab.dayName)} ${OFFICE_NAME[office]}`;
  }
  // 형식(ADR-086 §1). 주소가 정하고, 설정을 따라 연 기록은 설정이 바뀌었으면 새 설정을 따른다(`eucharistBodyOf`). 시각으로 고른 감사성찬례 탭(「오늘」,
  // 시작 화면)은 감사성찬례 설정의 형식이고 고른 값은 없다(ADR-086 §1, §2). 형식이 주소와 다르면 아래에서 주소의 `rite`를 고쳐 쓴다
  // 그날의 설정 형식이다. 주일과 성탄대축일은 설정과 상관없이 예식문이다(ADR-093 §6)
  const eucharistForm = loadEucharistBodyOn(date);
  const euBody = eucharistBodyOf(parsed.byTime ? eucharistForm : parsed.rite ? "rite" : "readings", date);
  const riteOn = euBody.form === "rite";
  /** @type {LectionaryQuery} */
  const query = { ...parsed, ...(timedObs ? { obs: timedObs } : {}) };
  delete query.rite;
  delete query.eucharistPicks;
  if (riteOn) {
    query.rite = true;
    if (parsed.rite && parsed.eucharistPicks) query.eucharistPicks = parsed.eucharistPicks;
  }
  const found = lectionaryModelOf(resolved, query);
  if (!found) return pickAnotherDate("이 날짜는 교회력에 없습니다");
  // 날짜 이동(‹ ›)은 감사성찬례 설정의 형식으로 연다. 보던 형식과 고른 값은 넘기지 않는다(ADR-086 §2)
  let model = withEucharistSteps(found, loadEucharistBodyOn);
  // 예식문(ADR-086). 예식문이 없는 날(성 토요일 낮)과 독서가 없는 전례일은 주소에 `rite=1`이 있어도 독서만이고, 제목 줄에 스위치와 ⓘ가 없다.
  // 예식문 데이터는 예식문을 그릴 때만 받는다
  const euReadings = !found.empty ? eucharistReadingsOf(found) : null;
  const day = euReadings ? eucharistDayOf(found) : null;
  const switchable = !!day && riteAvailable(day);
  const wantsRite = riteOn && switchable;
  const readings = wantsRite ? euReadings : null;
  const [slotChapters, riteDoc] = await Promise.all([
    loadSlotChapters(model.slots),
    wantsRite ? preloadEucharistRite().catch((err) => { console.error(err); return null; }) : Promise.resolve(null),
  ]);
  if (isStale()) return PAGE_TITLE;
  let chapters = slotChapters;
  const blocks = riteDoc && day && readings ? buildEucharistRite(riteDoc, day, readings, query.eucharistPicks ?? {}) : null;
  // 그린 칩에서 고른 값(범위 밖이나 그 형식에 없는 값은 빠진다). 주소, 칩의 주소, 전례독서 목록과 독서 카드와 본기도 번호의 주소가 이 값을 쓴다
  const picks = blocks ? eucharistPicksOf(blocks) : null;
  if (blocks && readings) {
    // 부활밤의 구약 독서는 그날의 독서 칸에 없어 따로 받는다
    chapters = new Map([...slotChapters, ...await loadSlotChapters(riteSlots(blocks, readings))]);
    if (isStale()) return PAGE_TITLE;
    if (picks && eucharistQuery(picks) !== eucharistQuery(query.eucharistPicks ?? {})) {
      model = withEucharistSteps(lectionaryModelOf(resolved, { ...query, eucharistPicks: picks }) ?? found, loadEucharistBodyOn);
    }
  }
  // 트랙이 있는 날은 고른 트랙(URL > 기억 > 1)을 지금 history 항목에 적는다 — 이 항목의 화면이 나중에 기억이 바뀌어도
  // 그대로 돌아오고(뒤로 가기), 공유한 주소가 받는 사람의 기억과 무관하게 같은 화면이며, 스크롤 기억(ADR-031 — 경로
  // 키)도 이 주소로 잡힌다. route() 의 onRouteEnd 가 이 뒤에 지금 경로를 읽는다(자체 리뷰 2026-10-13).
  // 시각으로 고른 감사성찬례 탭은 주소에서 `office=auto`를 뺀다(ADR-066 §3). 다시 열어도 감사성찬례다
  // 시각으로 고른 전례는 주소에 적는다. 새로 고침, 뒤로 가기, 공유한 링크가 같은 화면을 연다(ADR-074 §5, ADR-083 §2)
  const byTimeSearch = parsed.byTime ? withoutQuery(location.search, ["office"]) : location.search;
  const timedSearch = timedObs ? withObs(byTimeSearch, timedObs) : byTimeSearch;
  // 형식이 주소와 다르면(시각으로 연 탭, 설정을 따라 연 기록의 설정이 바뀜) `rite`를 고쳐 쓴다. 독서만이면 고른 값도 뺀다
  const own = riteOn ? (parsed.rite ? timedSearch : withPick(timedSearch, "rite", "1"))
    : parsed.rite ? withoutQuery(timedSearch, ["rite", ...EUCHARIST_PICK_PARAMS]) : timedSearch;
  const tracked = model.tracks.length > 1 && model.track ? withTrack(own, model.track) : own;
  // 예식문의 고른 값은 그린 칩의 값으로 고쳐 쓴다. 예식문 데이터를 받지 못했으면 주소의 값을 그대로 둔다. 「다시 불러오기」가 같은 주소를 다시 연다
  const search = picks ? withEucharistPicks(tracked, picks) : tracked;
  // 고른 감사성찬례 탭은 이 화면의 주소다. 다시 눌러도 고른 전례일과 독서 세트, 트랙이 그대로이고 방문 기록이 늘지 않는다(코드 리뷰 2026-11-30)
  const path = timedObs ? base : location.pathname;
  /** @type {EucharistRiteDraw | null} */
  const euRite = !wantsRite ? null : {
    blocks,
    // 칩의 주소는 다른 칩에서 고른 것을 이어 간다. 형식 칩은 다른 고른 값을 버린다(`eucharistPickAfter`)
    pickHref: (param, k) => {
      const b = blocks && picks ? blocks.find((x) => x.kind === "choice" && x.param === param) : null;
      return b && b.kind === "choice" && picks ? path + withEucharistPicks(search, eucharistPickAfter(picks, b, k)) : "";
    },
    // 시계의 오늘이 아니라 이 화면의 날짜와 전례일이다. 맨 위는 그날의 특정문, 그 아래 목록의 다른 후보와 절기의 특정문이다(ADR-086 §9)
    propers: riteDoc && day ? (part, opener) => openPropersSheet(riteDoc, eucharistDayPropers(day, eucharistOtherDaysOf(found)), part, opener) : null,
  };
  commit(model, lectionaryTabs(base, null, path + search, settingForm(), showsFixed(null), eucharistForm), chapters, euRite, switchable,
    eucharistNoRiteNote(model.selected.observance.id));
  // 설정을 따라 연 기록인지를 이 기록에 남긴다(ADR-086 §1). 바뀐 것이 있을 때만 쓴다(성무일과 탭과 같은 까닭, WebKit의 기록 예산)
  const current = history.state && typeof history.state === "object" ? history.state : null;
  if (path + search !== location.pathname + location.search || !current || !Object.hasOwn(current, "eucharistBody")
    || current.eucharistBody !== euBody.state.eucharistBody) {
    // `euBody.state` was taken before the draw, so it may still carry the ⓘ reopen mark the draw has just used
    // (`buildTabInfo`): leave it out, or the next redraw of this entry opens the note again.
    const { [REOPEN_INFO]: _used, ...state } = euBody.state;
    history.replaceState(state, "", path + search);
  }
  // 여기서 캘린더 탭을 누르면 이 날로 간다(ADR-038 §1, `commitOffice`의 끝과 같다). 주소를 고쳐 쓴 뒤에 적는다. WebKit은 기록 예산을 넘기면
  // `replaceState`에서 던져 실패 화면이 되는데, 그 앞에서 적으면 실패 화면에서도 이 날로 간다
  window.tabHistory?.rememberReadingDate(model.date);
  noteSlotReading(model.date, resolved, "eucharist", model.selected.observance.id,
    /** @type {EucharistBody | null} */ (euBody.state.eucharistBody ?? null));
  noteDrawnTab(model.date, "eucharist");
  // 문서 제목도 머리처럼 고른 전례일의 이름이다(2026-11-04, buildHeader). 12.25는 머리의 제목이 축일의 이름이고 문서 제목은 고른 감사성찬례의
  // 이름이다(ADR-083 §3, 사용자 결정 2026-12-25). 다만 소속교회의 축성일과 세례명 줄이면 「전례독서」뿐이다(ADR-041 §8).
  // 방문 기록의 제목은 그날을 소속교회와 세례명 없이 열 때의 제목이라, 이 화면의 방문은 그날 다른 사람의 방문과 같다(ADR-041 §8)
  if (model.privateSelection) {
    const open = lectionaryModelOf(resolved, { obs: null, track: null, set: null, collect: null }, false);
    return { title: PAGE_TITLE, pageViewTitle: open ? `${shortName(open.dayName)} ${PAGE_TITLE}` : PAGE_TITLE };
  }
  return `${shortName(model.dayName)} ${PAGE_TITLE}`;
}

/**
 * 검색 결과가 여는 보조 주소 `/lectionary/d/<slug>`(ADR-044 §1). 슬러그의 독서 세트나 전례일을 이번 전례년에 지키는 날을 찾는다
 * (없으면 오늘부터 처음 지키는 날). 해에 따라 다른 독서도 해마다 같은 독서도 같다. `?from=`이 있으면 그날부터
 * 처음 지키는 날이다(검색 결과의 「다음」 링크). 주소를 그날의 주소로 바꿔 쓰고(`replaceState`) 그날을 그린다. 그래서 뒤로 가기와
 * 공유는 날짜 주소를 쓴다. 날짜는 엔진의 지키는 날의 표로 찾는다(`findReadingDay`). 표는 검색 결과의 줄과 함께 쓰고, 한 해씩 더 세며 해 사이마다 차례를 넘겨 화면이 멈추지 않는다.
 * @param {string} slug
 * @param {() => boolean} isStale
 * @param {string | null} [from]  "YYYY-MM-DD"
 * @returns {Promise<string | ViewTitle>}
 */
async function openNextReading(slug, isStale, from = null) {
  try {
    await Promise.all([preloadCalendar(), preloadLectionary()]);
  } catch (err) {
    if (isStale()) return PAGE_TITLE;
    console.error(err);
    return renderLiturgicalLoadFailure("lectionary");
  }
  if (isStale()) return PAGE_TITLE;
  const ids = knownSlugIds(slug.split(",").map((id) => id.trim()).filter(Boolean));
  if (!ids.length || (from && !isComputableDate(from))) return pickAnotherDate("잘못된 주소입니다");
  const found = await findReadingDay(ids, todayKey(new Date()), from, isStale);
  if (isStale()) return PAGE_TITLE;
  if (!found) return pickAnotherDate("이 독서를 읽는 날을 찾지 못했습니다");
  // 감사성찬례 탭이라 그날의 설정 형식으로 연다(ADR-086 §1, ADR-093 §6). 검색 결과의 줄은 앱 안의 링크다
  history.replaceState(history.state, "", withEucharistForm(nextReadingHref(found), loadEucharistBodyOn(found.date)));
  return renderLectionaryView(/** @type {LectionaryRoute} */ (window.parsePath()));
}

/**
 * 보조 주소가 찾은 날의 정식 주소. 그날의 화면 모델이 만드는 주소를 쓴다. 세트의 차례(`?set=`)는 괄호 세트를 합치고 제목으로 늘어놓은
 * 선택지의 차례라 데이터의 세트 번호와 다르고, 기본 전례일이면 `?obs=`를 적지 않는다. 찾은 세트가 든 선택지, 그 전례일의 전례독서
 * 목록 줄, 날짜만의 주소 차례로 고른다. 화면이 감추는 전례일(공통 독서만 있는 성인)은 그날의 기본 화면이다.
 * @param {{ date: string, obs: string, setId: string | null, track: 1 | 2 | null }} found
 * @returns {string}
 */
function nextReadingHref(found) {
  const resolved = resolveDate(found.date);
  const model = resolved && lectionaryModelOf(resolved, { obs: found.obs, track: found.track, set: null, collect: null });
  if (model && model.selected.observance.id === found.obs && found.setId) {
    const i = model.options.findIndex((o) => o.group.id === found.setId || (o.short && o.short.id === found.setId));
    if (i >= 0 && model.hrefs.options[i]) return model.hrefs.options[i];
  }
  const choice = model && model.selected !== model.initial ? model.choices.find((c) => c.candidate.observance.id === found.obs) : null;
  return choice ? choice.href : `/lectionary/${found.date}`;
}

// 캘린더 탭(calendar.js — ADR-038 §2 A2)이 같은 이름 · 날짜 · 색 규칙을 쓴다(복제 금지 — 칸 · 줄의 이름이 전례독서 목록과 같아야 한다).
export {
  renderLectionaryView, buildLectionaryModel, eucharistDayOf,
  shortName, statusSuffix, isGrid, todayKey, commitDateBar, headLinesOf, lectionaryModelOf, titleDateLengths, titleDateProbes,
  CYCLE_LABEL, COLOR_LABEL, WEEKDAY_KO, TRACK_NAME, OFFICE_NAME, MEMORIAL_CLASS_ORDER, EUCHARIST_ORDER, EUCHARIST_FEAST_NAME, settingForm,
};
