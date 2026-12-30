"use strict";

// Phase 7a of the app.js modularization (ADR-018). Owns:
//  - Rendering helpers (setTitle / chapter picker / division tabs) + division
//    constants and book-order resolution (canonical vs vulgate ordering).
//
// Views and Routing join this module in Phase 7b; the file name reflects that
// destination. (Data fetching → data-fetch.js, Audio Player → audio-player.js,
// page-level Pull-to-refresh removed — all ADR-034.)

/** @typedef {import("../types.js").BooksData} BooksData */
/** @typedef {import("../types.js").BookEntry} BookEntry */
/** @typedef {import("../types.js").ReadingRecord} ReadingRecord */
/** @typedef {import("../types.js").BibleChapter} BibleChapter */
/** @typedef {import("../types.js").BiblePrologue} BiblePrologue */
/** @typedef {import("../types.js").BibleVerse} BibleVerse */
/** @typedef {import("../types.js").ReadingPosition} ReadingPosition */
/** @typedef {import("../types.js").ChapterParallel} ChapterParallel */

// Audio Player lives in its own module (ADR-034 PR1). Explicit ESM import —
// the in-module callers (renderChapter / renderPrologue) bind these directly
// instead of through the window facade. applyAudioShow stays facade-only
// (settings-ui / state-machine read it) so it is not imported here.
import { showAudioPlayer, hideAudioBar } from "./audio-player.js";
// The chapter screen's ‹ › step through the reading line: the Bible in continuous playback's order, then the psalter and the canticles (ADR-099 §2).
import { readingStep, spotPath, chapterOrder } from "./audio-engine.js";
import { getBooksCache } from "./data-fetch.js";
// The book list links each book to its reading place (ADR-069 §4).
import { bookListHref, bookProgress } from "./reading-progress.js";
import { buildTypeButton } from "./type-panel.js";
import { buildShareButton, chapterShareOf } from "./share.js";
import { settleBodyFont } from "./fonts.js";
// The copy citation — its verse part and translation label — shared with the lectionary view and the verse-select bar,
// and the verse instance keys a tapped verse is looked up by (verse-spec.js).
import { citationSource, halfVerseMark, selectionCitation, formatVerseRanges, verseInstanceKeys } from "./verse-spec.js";

const {
  _$, el, clearNode, chUnit, chUnitNoun, chapterTitle, chapterSource, chapterLabel, verseRefLabel, missingChapterText, hasBatchim, hangingQuoteClass,
  emptyState, wrapQuoteRuns, holdResponsoryMarks, LARGE_LAYOUT_QUERY, tabUnderlineSpot, slideTabUnderline, APP_NAME,
  headerIcon, ICON_PATHS, HEADER_ICON_PATHS, isLargeLayout,
} = window.appHelpers;
const { scrollUnderBar } = window.appBars;
const { createOverlay } = window.appOverlay;
const {
  loadBookOrder,
  loadReadingPosition, saveReadingPosition, clearReadingPosition,
} = window.appStorage;
const { dismissLaunchScreen } = window.appSettings;
const { readingContext } = window;

// DOM anchors. Redeclared locally so views.js is self-contained.
const $app = _$("app");
const $title = _$("page-title");
const $audioBar = _$("audio-bar");
const $divisionTabsSlot = _$("division-tabs-slot");
const $lectTabsSlot = _$("lect-tabs-slot");
const $searchInput = /** @type {HTMLInputElement} */ (_$("search-input"));
const $searchClear = _$("search-clear");
const $searchBar = _$("search-bar");

// ── Rendering helpers ──

// ── BEGIN TITLE ──
// Exercised by tests/unit/views.test.js with a tiny $title stub
// + el / clearNode / announce shims provided by the loader prelude.
/**
 * @param {string} text  full (canonical) title text
 * @param {string} [mobileText]  shortened variant to swap to when the full
 *   text would overflow `#page-title` (back/bookmark buttons reserve space
 *   on either side). Omit to render plain text only.
 */
function setTitle(text, mobileText) {
  clearNode($title);
  // A plain title is no chapter screen (a chapter that failed to load draws one too): no ribbon (ADR-096 §1)
  window.setRibbonChapter?.(null);
  document.title = text === APP_NAME ? text : `${text} — ${APP_NAME}`;
  announce(text);
  if (mobileText && mobileText !== text) {
    // Canonical name stays the accessible name; both visible spans are
    // aria-hidden so AT speaks aria-label regardless of which is shown.
    $title.setAttribute("aria-label", text);
    $title.appendChild(el("span", { className: "title-text-full", "aria-hidden": "true" }, text));
    $title.appendChild(el("span", { className: "title-text-mobile", "aria-hidden": "true" }, mobileText));
    applyTitleCompactness();
  } else {
    $title.removeAttribute("aria-label");
    $title.classList.remove("compact");
    $title.appendChild(document.createTextNode(text));
    // A plain title has no short form, but the desktop top bar is fitted around it all the same (fitTopBar).
    applyTitleCompactness();
  }
}
// ── END TITLE ──

// ── BEGIN POPOVER ──
// Exercised by tests/unit/views.test.js. setTitleWithChapterPicker renders the chapter screen's title: the title button,
// the previous and next chapter (‹ ›), and the two buttons the title becomes while the picker is open. The picker it
// toggles is one panel kept right after the top bar (ensureChapterPicker) and refilled on open.
// 장 고르기 패널(ADR-099 §3, ADR-062 §6을 대체한다). 휴대폰은 제목 표시줄 아래로 창 전체 폭의 패널이 내려오고 본문을 패널의 아래 끝까지
// 밀어 낸다. 내려오는 달력과 같이 뒤를 막지 않고, 제목을 다시 누르거나 Esc를 누르면 접혀 올라간다(drop-panel.js). 열린 동안 제목은 책과 장의
// 두 단추가 된다. 큰 화면(태블릿과 PC)은 제목 단추 아래에 떠 있는 팝오버다(이슈 #1142). 날짜 고르기의 팝오버와 같은 자리(drop-panel.js `place`)와
// 면(패널과 같은 면, ADR-088 §1)이고, 본문을 밀지 않으며, 두 단추와 「닫기」는 팝오버의 머리에 선다. 바깥을 누르면 닫히고, 장을 고르면 움직임 없이 바로 닫힌다. 두 화면 모두 책의
// 격자에서 다른 책도 고른다. 패널은 제목 칸 밖에 둔다. 제목 칸은 고정 위치(position: fixed)의 기준이 되고(drop-panel.js 머리 주석), 장을
// 옮겨 제목을 다시 그려도 패널이 새 화면 위에서 닫혀야 한다.

/** 휴대폰의 패널이 화면에서 차지하는 높이의 상한(창 높이에 대한 비율). 시편 150편의 패널이 본문을 모두 밀어 내지 않게 한다. 큰 화면의 팝오버는 창의 아래 끝까지다. */
const CHAPTER_DROP_MAX = 0.6;

/** The chapter number the picker gives a book's prologue (집회서 머리말), as the audio player does (`sir-0`). */
const PROLOGUE_CH = 0;

/** 패널을 닫는 단추의 그림: 위로 향한 꺾쇠(Phosphor caret-up). 열린 제목 단추의 꺾쇠와 같은 방향이다. */
const PICK_CLOSE_ICON = ICON_PATHS.caretUp;

/** 성서 목록과 장 고르기의 「성시」 구분(전례시편과 송가, ADR-099 §5). books.json의 `division`과 같은 이름이다. */
const LITURGICAL_DIVISION = "liturgical";

/**
 * @typedef {{ book: BookEntry, ch: number, btn: HTMLButtonElement }} ChapterPickerTarget
 * @typedef {{ panel: HTMLElement, overlay: { open: () => void, close: () => void, readonly isOpen: boolean },
 *   target: ChapterPickerTarget | null, mode: "chapter" | "book", shown: BookEntry | null, tab: string | null,
 *   show: (mode: "chapter" | "book", book?: BookEntry) => void }} ChapterPicker
 */
/** @type {ChapterPicker | null} */
let chapterPicker = null;

/**
 * 패널의 격자를 비운다. 큰 화면의 팝오버의 머리(`.picker-head`, 두 단추)는 남긴다.
 * @param {HTMLElement} panel
 */
function clearPickerBody(panel) {
  for (const child of [...panel.children]) if (!child.classList.contains("picker-head")) child.remove();
}

/**
 * 패널의 칸을 그 책의 장으로 채운다. 지금 장에는 표시를 단다. 다른 책의 장 격자(책을 고른 뒤)에는 지금 장이 없다.
 * 장의 칸은 제목 단추와 같은 포커스 자리(`data-focus-key`)를 단다. 장을 고르면 패널과 제목이 새 장으로 바뀌어 누른 칸이 사라지므로, 라우터가 포커스를
 * 새 제목 단추로 돌려준다(helpers.js `restoreFocusSpot`, 이슈 #1142).
 * @param {HTMLElement} panel
 * @param {BookEntry} book
 * @param {number | null} currentCh  PROLOGUE_CH on the prologue screen, null for a book other than the one on the screen
 */
function fillChapterPicker(panel, book, currentCh) {
  clearPickerBody(panel);
  // 송가는 숫자 격자 대신 송가 이름의 목록이다(ADR-047 §2). 이름이 하나라도 있으면 이름 칸이고, 이름이 없는 번호는 숫자다.
  const named = Object.keys(book.titles ?? {}).length > 0;
  const grid = el("div", { className: named ? "popover-grid popover-names" : "popover-grid" });
  if (book.has_prologue) {
    const isCurrent = currentCh === PROLOGUE_CH;
    const item = el(
      "a",
      { className: isCurrent ? "popover-item popover-prologue current" : "popover-item popover-prologue", href: `/${book.id}/prologue`, "data-focus-key": "picker" },
      "머리말"
    );
    if (isCurrent) item.setAttribute("aria-current", "true");
    grid.appendChild(item);
  }
  // 장은 목록에 보이는 차례다(송가는 성모 마리아 송가가 맨 앞, ADR-047 §6)
  for (const i of chapterOrder(book)) {
    const isCurrent = i === currentCh;
    const item = el(
      "a",
      { className: isCurrent ? "popover-item current" : "popover-item", href: `/${book.id}/${i}`, "data-focus-key": "picker" },
      chapterTitle(book, i) ?? String(i)
    );
    if (isCurrent) item.setAttribute("aria-current", "true");
    grid.appendChild(item);
  }
  panel.appendChild(grid);
}

/**
 * 책의 격자가 보이는 묶음(ADR-099 §3): 성서 목록의 구분 탭과 같은 차례(설정 「외경」을 따른다)에 맨 끝의 성시다.
 * @param {readonly BookEntry[]} books
 * @returns {Array<{ div: string, label: string, books: BookEntry[] }>}
 */
function pickerGroups(books) {
  /** @type {Record<string, string | undefined>} */
  const labels = { ...divisionLabels(), [LITURGICAL_DIVISION]: "성시" };
  return [...divisionOrder(), LITURGICAL_DIVISION]
    .map((div) => ({ div, label: labels[div] ?? div, books: books.filter((b) => effectiveDivision(b) === div) }))
    .filter((g) => g.books.length > 0);
}

/**
 * 책의 격자의 칸 하나. 짧은 이름이고 전체 이름은 마우스를 올리면 보인다. 지금 읽는 책은 채운다. 구약에 들어간 외경은 이름의 색을 달리하고 스크린
 * 리더는 이름 뒤에 「외경」을 읽는다(ADR-099 §5, WCAG 1.4.1. 검색의 책 선택과 같다, ADR-091 §2).
 * @param {BookEntry} b @param {string} div  the group it is drawn in @param {string} currentId
 */
function buildPickerBook(b, div, currentId) {
  const name = b.short_name_ko || b.name_ko;
  // 「전례시편」처럼 넉 자 이상인 이름은 칸 둘을 쓴다(CSS `.is-wide`)
  const cell = el("button", { type: "button", className: name.length > 3 ? "picker-book is-wide" : "picker-book", title: b.name_ko });
  cell.dataset.bookId = b.id;
  cell.appendChild(document.createTextNode(name));
  if (b.id === currentId) {
    cell.classList.add("current");
    cell.setAttribute("aria-current", "true");
  }
  if (b.division === "deuterocanon" && div !== "deuterocanon") {
    cell.classList.add("is-deutero");
    cell.appendChild(el("span", { className: "sr-only" }, " 외경"));
  }
  return cell;
}

/**
 * 패널을 책의 격자로 채운다. 휴대폰은 구분 탭과 고른 구분의 칸이고, 큰 화면은 탭 없이 모든 묶음이다(ADR-099 §3). 탭을 누르면 `onTab`이 그 구분으로 다시 채운다.
 * @param {HTMLElement} panel @param {readonly BookEntry[]} books @param {string} currentId  the book on the screen
 * @param {boolean} large @param {string | null} tab  the phone's chosen tab; null for the tab of `currentId`
 * @param {(div: string) => void} onTab
 */
function fillBookPicker(panel, books, currentId, large, tab, onTab) {
  clearPickerBody(panel);
  const groups = pickerGroups(books);
  const body = el("div", { className: "picker-books" });
  if (large) {
    for (const g of groups) {
      const count = g.div === LITURGICAL_DIVISION ? "전례시편과 성무일과 송가" : `${g.books.length}권`;
      const head = el("p", { className: "picker-group-head" }, el("span", { className: "picker-group-name" }, g.label), el("span", { className: "picker-group-count" }, count));
      const cells = el("div", { className: "picker-cells", role: "group", "aria-label": g.label });
      for (const b of g.books) cells.appendChild(buildPickerBook(b, g.div, currentId));
      body.appendChild(el("div", { className: "picker-group" }, head, cells));
    }
    panel.appendChild(body);
    return;
  }
  const shown = groups.find((g) => g.div === tab) ?? groups.find((g) => g.books.some((b) => b.id === currentId)) ?? groups[0];
  if (!shown) return;
  // 성서 목록의 구분 탭과 같은 모양(.top-tabs)이되 주소를 바꾸지 않고 패널 안에서 바꾸는 단추다(검색의 책 선택 시트와 같다)
  const tabs = el("div", { className: "top-tabs picker-tabs", role: "tablist", "aria-label": "구분" });
  for (const g of groups) {
    const active = g === shown;
    const t = el("button", {
      type: "button", className: active ? "top-tab is-active" : "top-tab", role: "tab",
      "aria-selected": String(active), tabindex: active ? "0" : "-1",
    }, g.label);
    t.dataset.div = g.div;
    t.addEventListener("click", () => onTab(g.div));
    tabs.appendChild(t);
  }
  // 왼쪽과 오른쪽 화살표 키로 탭을 옮긴다(WAI-ARIA 탭 패턴)
  tabs.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const i = groups.indexOf(shown) + (e.key === "ArrowRight" ? 1 : -1);
    const next = groups[(i + groups.length) % groups.length];
    onTab(next.div);
  });
  const cells = el("div", { className: "picker-cells", role: "tabpanel", "aria-label": shown.label });
  for (const b of shown.books) cells.appendChild(buildPickerBook(b, shown.div, currentId));
  body.appendChild(cells);
  panel.append(tabs, body);
}

/**
 * 장 화면의 이전 장과 다음 장(ADR-099 §1, §2). 성서는 연속 재생과 같은 차례이고 그 뒤에 전례시편과 송가가 이어진다(audio-engine.js `readingStep`). 책의 목록을 아직 받지 못했거나 갈 곳이
 * 없으면 null이다.
 * @param {BookEntry} book @param {number} ch  PROLOGUE_CH on the prologue screen @param {1 | -1} step
 * @returns {{ href: string, book: BookEntry, chapter: number } | null}
 */
function chapterStepTarget(book, ch, step) {
  const books = getBooksCache();
  if (!books) return null;
  const spot = readingStep(books, loadBookOrder(), { bookId: book.id, chapter: ch }, step);
  const to = spot ? books.find((b) => b.id === spot.bookId) : null;
  return spot && to ? { href: spotPath(spot), book: to, chapter: spot.chapter } : null;
}

/** 장 하나의 이름(「출애굽기 1장」, 「집회서 머리말」, 송가는 송가 이름). @param {BookEntry} book @param {number} ch @param {string} [name] */
function spotLabel(book, ch, name = book.name_ko) {
  return ch === PROLOGUE_CH ? `${name} 머리말` : chapterLabel(book, ch, name);
}

/**
 * 제목의 ‹ › 하나. 갈 곳이 없으면 자리만 지켜 다른 단추가 움직이지 않는다(전례독서의 ‹ ›와 같다, lectionary.js `buildDateStep`). 이름은 갈 곳을
 * 담는다(「다음 장, 출애굽기 1장」). 다시 그린 뒤 라우터가 같은 단추로 포커스를 돌려준다(`data-focus-key`). 끝에 다다라 새 화면에 그 단추가 없으면
 * 제목 단추가 받는다(`data-focus-fallback`).
 * @param {"prev" | "next"} dir @param {BookEntry} book @param {number} ch
 */
function buildChapterStep(dir, book, ch) {
  const to = chapterStepTarget(book, ch, dir === "prev" ? -1 : 1);
  if (!to) return el("span", { className: "title-step", "data-dir": dir, "aria-hidden": "true" });
  const label = `${dir === "prev" ? "이전" : "다음"} ${chUnitNoun(to.book.id)}, ${spotLabel(to.book, to.chapter)}`;
  return el("a", {
    className: "title-step", href: to.href, "data-dir": dir, "aria-label": label, title: label,
    "data-focus-key": `step-${dir}`, "data-focus-fallback": "picker",
  }, headerIcon(dir === "prev" ? HEADER_ICON_PATHS.stepPrev : HEADER_ICON_PATHS.stepNext));
}

/**
 * 휴대폰은 장 이름, ‹, ›의 차례이고 큰 화면은 ‹, 장 이름, ›다(ADR-099 §1). 스크린 리더와 Tab의 차례도 보이는 차례를 따르도록 ‹의 자리를 옮긴다.
 * 레이아웃이 바뀌면 다시 부른다. 옮기는 단추에 포커스가 있으면 옮긴 뒤 돌려준다.
 */
function placeChapterSteps() {
  const picker = $title.querySelector(":scope > .title-picker-btn");
  const prev = $title.querySelector(':scope > .title-step[data-dir="prev"]');
  const chips = $title.querySelector(":scope > .title-pick-chips");
  if (!picker || !prev || !chips) return;
  const large = window.matchMedia(LARGE_LAYOUT_QUERY).matches;
  const focused = document.activeElement === prev;
  if (large && prev.nextElementSibling !== picker) picker.before(prev);
  else if (!large && prev.previousElementSibling !== chips) chips.after(prev);
  if (focused && prev instanceof HTMLElement) prev.focus({ preventScroll: true });
}

/**
 * 열린 동안의 두 단추를 패널에 맞춘다. 휴대폰은 제목 줄의 두 단추, 큰 화면은 팝오버의 머리의 두 단추다(둘 다 고친다, CSS가 한쪽만 보인다).
 * 보이는 격자의 단추가 채워진다(날짜 고르기의 해와 달 단추와 같다, ADR-093 §5). 장의 단추는 화면의 책이면 지금 장(「12장」), 고른 다른 책이면
 * 「장 고르기」(시편 「편 고르기」)다.
 * @param {ChapterPicker} picker
 */
function syncPickerChips(picker) {
  const t = picker.target;
  const shown = picker.shown;
  if (!t || !shown) return;
  for (const chips of [$title.querySelector(":scope > .title-pick-chips"), picker.panel.querySelector(".picker-head")]) {
    const bookChip = chips?.querySelector('[data-pick="book"]');
    const chapterChip = chips?.querySelector('[data-pick="chapter"]');
    if (!bookChip || !chapterChip) continue;
    // 휴대폰은 제목처럼 짧은 이름이다(신약은 「1고린토」, 송가는 「송가」). 큰 화면은 정식 이름이다. 그래도 넘치면 말줄임표로 자른다(CSS)
    const shortName = NT_MOBILE_NAME[shown.id] ?? (shown.division === LITURGICAL_DIVISION ? shown.short_name_ko : null);
    clearNode(bookChip);
    if (shortName && shortName !== shown.name_ko) {
      bookChip.append(
        el("span", { className: "title-text-full", "aria-hidden": "true" }, shown.name_ko),
        el("span", { className: "title-text-mobile", "aria-hidden": "true" }, shortName));
    } else {
      bookChip.append(el("span", { "aria-hidden": "true" }, shown.name_ko));
    }
    bookChip.setAttribute("aria-label", `${shown.name_ko}, 책 선택`);
    bookChip.setAttribute("aria-pressed", String(picker.mode === "book"));
    const unit = chUnitNoun(shown.id);
    const here = shown.id === t.book.id;
    const chText = here
      ? (t.ch === PROLOGUE_CH ? "머리말" : chapterTitle(shown, t.ch) ?? `${t.ch}${chUnit(shown.id)}`)
      : `${unit} 고르기`;
    chapterChip.textContent = chText;
    chapterChip.setAttribute("aria-label", here ? `${chText}, ${unit} 선택` : chText);
    chapterChip.setAttribute("aria-pressed", String(picker.mode === "chapter"));
  }
}

/** 장 고르기 패널을 한 번 만들어 상단 바 바로 뒤에 둔다. @returns {ChapterPicker} */
function ensureChapterPicker() {
  if (chapterPicker) return chapterPicker;
  const drop = window.appDropPanel;
  // 뒤를 막지 않으므로 대화상자가 아니라 이름 있는 영역이다(ADR-099 §3, ADR-097 §9)
  const panel = el("div", { className: "chapter-popover drop-panel", role: "region" });
  panel.hidden = true;
  drop.mount(panel);
  // 휴대폰과 큰 화면은 책의 격자(탭과 묶음)와 패널(내려오는 패널과 팝오버)이 다르다. 경계를 넘으면 패널을 닫는다(아래)
  const large = window.matchMedia(LARGE_LAYOUT_QUERY);
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  /** 다음 닫기는 움직임 없이 바로 한다: 경계를 넘을 때, 큰 화면에서 장을 고를 때(이슈 #1142) */
  let instantClose = false;
  /** 접히는 중이면 멈추는 함수(drop-panel.js `foldUp`). 움직임 중에 다시 열면 부른다. @type {(() => void) | null} */
  let cancelFold = null;
  // 휴대폰은 상단 바 바로 아래의 창 폭 패널, 큰 화면은 제목 단추 아래 가운데의 팝오버다. 팝오버는 창 밖으로 나가지 않고 창의 아래 끝까지다
  const place = () => {
    const t = picker.target;
    drop.place(panel, t?.btn.isConnected ? t.btn : null, large.matches ? Infinity : window.innerHeight * CHAPTER_DROP_MAX);
  };
  /** 패널 안의 처음 포커스: 지금 장이나 지금 책의 칸, 없으면 첫 칸. 그 칸을 스크롤 상자의 가운데에 둔다. */
  const focusCurrent = () => {
    // preventScroll keeps the browser from scrolling the page; we then center it within the grid's own scroll box —
    // the grid is the scroller (not the panel, whose bottom divider would scroll away with the content) and is
    // position:relative, so its items' offsetTop is relative to it and the page never moves.
    const current = /** @type {HTMLElement | null} */ (panel.querySelector(".popover-item.current, .picker-book.current"));
    const target = current || /** @type {HTMLElement | null} */ (panel.querySelector(".popover-item, .picker-book"));
    if (target) target.focus({ preventScroll: true });
    const scroller = current?.closest(".popover-grid, .picker-books");
    if (current && scroller instanceof HTMLElement) {
      const top = current.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
      scroller.scrollTop = top - (scroller.clientHeight - current.offsetHeight) / 2;
    }
  };
  /**
   * 패널을 장의 격자나 책의 격자로 채운다. `book`을 주면 그 책의 장 격자다(책의 격자에서 고른 책).
   * @param {"chapter" | "book"} mode @param {BookEntry} [book]
   */
  const show = (mode, book) => {
    const t = picker.target;
    if (!t) return;
    picker.mode = mode;
    if (book) picker.shown = book;
    const shown = picker.shown ?? t.book;
    if (mode === "chapter") {
      fillChapterPicker(panel, shown, shown.id === t.book.id ? t.ch : null);
      panel.setAttribute("aria-label", `${chUnitNoun(shown.id)} 선택`);
    } else {
      const fillBooks = () => fillBookPicker(panel, getBooksCache() ?? [t.book], t.book.id, large.matches, picker.tab, (div) => {
        picker.tab = div;
        fillBooks();
        /** @type {HTMLElement | null} */ (panel.querySelector('.picker-tabs [aria-selected="true"]'))?.focus({ preventScroll: true });
      });
      fillBooks();
      panel.setAttribute("aria-label", "책 선택");
    }
    syncPickerChips(picker);
    // 휴대폰의 두 단추는 고른 책에 따라 글이 바뀌어 폭도 바뀐다
    if (overlay.isOpen && !large.matches) measureTitleCompactness();
    // 큰 화면의 팝오버는 격자의 높이가 바뀐다(장의 격자와 책의 격자). 아래 끝이 창 밖으로 나가지 않게 높이의 상한을 다시 잰다
    if (overlay.isOpen) place();
  };
  // Overlay lifecycle (hidden toggle, outside press, focus restore) is owned by the shared controller (ADR-032).
  // closeOnEsc stays off: app.js's central Escape coordinator routes Escape via window.closeChapterPopover.
  // aria-expanded is set on the current title button in onOpen/onClose. outsideIgnore is the title's buttons.
  const overlay = createOverlay({
    panel,
    // 모든 화면에서 Tab을 가두지 않는다. 휴대폰은 밀려난 본문을 그대로 쓰고(ADR-099 §3), 큰 화면의 팝오버는 글자 팝오버처럼 뒤를 막지 않는다
    modal: false,
    // 큰 화면의 팝오버는 바깥을 누르면 닫힌다(글자 팝오버와 같다, ADR-097 §9). 휴대폰의 패널은 밀려난 본문을 눌러도 닫지 않는다
    popover: () => large.matches,
    // 제목 단추는 스스로 여닫는다. 휴대폰의 두 단추는 제목 줄에 있다
    outsideIgnore: ".title-picker-btn, .title-pick-chips",
    // 포커스는 onClose가 돌려준다. 패널이 열린 동안 본문으로 옮긴 포커스는 그 자리에 둔다
    returnFocus: false,
    onOpen: () => {
      cancelFold?.();
      cancelFold = null;
      // 큰 화면에서는 글자 팝오버와 함께 열리지 않는다. 둘 다 제목 줄에 매달린다(ADR-101 §6). 태블릿의 북마크 팝오버는 overlay.js가 닫는다(`popover`)
      if (large.matches) window.closeTypePanel?.();
      const t = picker.target;
      picker.tab = null;
      picker.shown = t?.book ?? null;
      if (t) {
        // Before `show`, which fits the two buttons standing where the title was (phone)
        t.btn.setAttribute("aria-expanded", "true");
        show("chapter");
      }
      place();
      // 휴대폰은 열면 본문을 밀어 낸다. 밀면서 주석 툴팁을 닫는다(drop-panel.js `push`). 큰 화면의 팝오버는 밀지 않는다
      if (!large.matches) drop.push(panel);
      focusCurrent();
    },
    onClose: () => {
      const btn = picker.target?.btn;
      btn?.setAttribute("aria-expanded", "false");
      // 열린 동안에는 제목 대신 두 단추의 폭을 쟀다(fitPickerChips). 제목과 ‹ ›가 다시 보이므로 잰다
      applyTitleCompactness();
      const active = document.activeElement;
      const chips = $title.querySelector(":scope > .title-pick-chips");
      if (btn?.isConnected && (!active || active === document.body || panel.contains(active) || chips?.contains(active))) btn.focus();
    },
    // 장을 고르면 패널이 새 장의 화면 위에서 닫히고, 새 화면은 밀려나지 않은 제자리에 바로 그린다(내려오는 달력과 같다, ADR-058 §3)
    onNavigateAway: drop.settle,
    // 휴대폰의 패널은 위로 접히며, 큰 화면의 팝오버는 흐려지며 닫힌다. 움직임을 줄인 설정, 작은 화면과 큰 화면의 경계를 넘을 때, 큰 화면에서 장을
    // 고를 때는 바로 닫는다
    closeTransition: (p, finalizeHide) => {
      const instant = instantClose || reduceMotion.matches;
      instantClose = false;
      if (instant) {
        finalizeHide();
        drop.clearPlace(p);
        return;
      }
      cancelFold = drop.foldUp(p, "drop-closing", () => {
        cancelFold = null;
        finalizeHide();
      });
    },
  });
  // 패널이 열린 채 상단 바의 크기만 바뀌면(다른 기기에서 받은 글자 크기, 상태 표시줄의 높이) 자리와 밀어 낸 길이를 다시 잡는다(known-issues §98)
  drop.track(panel, () => overlay.isOpen, place);
  panel.addEventListener("click", (e) => {
    const t = e.target;
    if (!(t instanceof Element)) return;
    if (t.tagName === "A") {
      // 큰 화면에서 장을 고르면 팝오버가 흐려지는 동안 남지 않고 바로 닫힌다(사용자 결정 2026-12-24, 이슈 #1142). 휴대폰은 지금처럼 접혀 올라간다
      instantClose = large.matches;
      overlay.close();
      return;
    }
    // 책의 칸을 누르면 그 책의 장 격자를 보인다. 장을 눌러야 간다(ADR-099 §3)
    const cell = t.closest(".picker-book");
    const book = cell instanceof HTMLElement ? (getBooksCache() ?? []).find((b) => b.id === cell.dataset.bookId) : null;
    if (book) {
      show("chapter", book);
      focusCurrent();
    }
  });
  // 창 크기가 바뀌면 자리를 다시 잡는다. 레이아웃의 경계를 넘으면 패널을 움직임 없이 닫는다. 책의 격자와 패널의 모양이 레이아웃마다 다르다
  window.addEventListener("resize", () => {
    if (overlay.isOpen) place();
  });
  large.addEventListener("change", () => {
    placeChapterSteps();
    if (!overlay.isOpen) return;
    instantClose = true;
    overlay.close();
  });
  // 큰 화면의 팝오버는 초점이 위 막대(검색 창, 탭, 프로필 단추)로 가면 닫고 초점은 그 자리에 둔다. 「/」와 「?」로 연 검색 도우미와 프로필 메뉴가
  // 제목 아래에 뜬 팝오버와 겹친다(글자 팝오버와 같다, ADR-101 §6). 휴대폰의 패널은 위 막대와 함께 쓴다(ADR-091 §8)
  for (const id of ["header-nav", "header-actions"]) {
    document.getElementById(id)?.addEventListener("focusin", () => {
      if (large.matches && overlay.isOpen) overlay.close({ fromOutside: true });
    });
  }
  /** @type {ChapterPicker} */
  const picker = { panel, overlay, target: null, mode: "chapter", shown: null, tab: null, show };
  chapterPicker = picker;
  // 큰 화면의 팝오버의 머리: 왼쪽에 책과 장의 두 단추, 오른쪽 끝에 「닫기」(머리가 있는 팝오버의 규칙, 사용자 결정 2026-12-24). 휴대폰에서는
  // CSS가 숨긴다(휴대폰의 두 단추와 닫기 단추는 제목 줄에 있다)
  const headClose = el("button", { type: "button", className: "sheet-close picker-close" }, "닫기");
  headClose.addEventListener("click", () => overlay.close());
  panel.prepend(el("div", { className: "picker-head" }, ...buildPickChipPair(picker), headClose));
  // Exposed for app.js's Escape coordinator + route() nav dismissal (ADR-032).
  window.closeChapterPopover = () => overlay.close();
  return picker;
}

/**
 * 책과 장의 두 단추(ADR-099 §3). 채워진 책 단추를 다시 누르면 장의 격자로 돌아오고, 채워진 장 단추를 다시 누르면 닫는다.
 * @param {ChapterPicker} picker
 * @returns {[HTMLButtonElement, HTMLButtonElement]}
 */
function buildPickChipPair(picker) {
  const bookChip = /** @type {HTMLButtonElement} */ (el("button", { type: "button", className: "title-pick-chip", "aria-pressed": "false" }));
  bookChip.dataset.pick = "book";
  const chapterChip = /** @type {HTMLButtonElement} */ (el("button", { type: "button", className: "title-pick-chip", "aria-pressed": "false" }));
  chapterChip.dataset.pick = "chapter";
  bookChip.addEventListener("click", () => {
    picker.show(picker.mode === "book" ? "chapter" : "book");
    bookChip.focus({ preventScroll: true });
  });
  chapterChip.addEventListener("click", () => {
    if (picker.mode === "chapter") picker.overlay.close();
    else {
      picker.show("chapter");
      chapterChip.focus({ preventScroll: true });
    }
  });
  return [bookChip, chapterChip];
}

/**
 * 휴대폰에서 열린 동안의 제목: 책과 장의 두 단추와 닫기 단추(ADR-099 §3). 닫혀 있는 동안과 큰 화면에서는 CSS가 숨긴다
 * (`#page-title:has(... [aria-expanded="true"])`). 큰 화면의 두 단추는 팝오버의 머리에 있다.
 * @param {ChapterPicker} picker
 */
function buildPickerChips(picker) {
  const close = el("button", { type: "button", className: "title-pick-close", "aria-label": "고르기 닫기", title: "닫기" }, headerIcon(PICK_CLOSE_ICON));
  close.addEventListener("click", () => picker.overlay.close());
  return el("span", { className: "title-pick-chips" }, ...buildPickChipPair(picker), close);
}

/**
 * @param {BookEntry} book
 * @param {number} currentCh  PROLOGUE_CH on the prologue screen
 */
function setTitleWithChapterPicker(book, currentCh) {
  clearNode($title);
  $title.removeAttribute("aria-label");
  $title.classList.remove("compact");
  // 송가는 번호 대신 송가 이름이고, 단위를 이름으로 쓰는 자리는 「송가 선택」이다(ADR-047 §2, §3)
  const unit = chUnitNoun(book.id);
  // 머리말 화면의 제목도 장 고르기 패널을 연다(사용자 결정 2026-12-07, ADR-062 §6). 북마크 목록 단추는 성서 탭의 모든 화면에 두지만,
  // 리본은 장 화면에만 둔다. 북마크는 장과 절을 담는 형식이라 머리말을 저장할 수 없다(ADR-096 §1, §5)
  const isPrologue = currentCh === PROLOGUE_CH;
  /** @param {string} name */
  const titleOf = (name) => spotLabel(book, currentCh, name);
  const fullText = titleOf(book.name_ko);
  const mobileBookName = NT_MOBILE_NAME[book.id];
  const mobileText = mobileBookName ? titleOf(mobileBookName) : null;
  document.title = `${fullText} — ${APP_NAME}`;
  announce(fullText);

  // 단추의 이름은 보이는 제목으로 시작한다(「집회서 머리말, 장 선택」). 음성 제어가 보이는 글로 누를 수 있다(WCAG 2.5.3,
  // 달력 제목 단추와 같다). 신약의 줄인 이름은 휴대폰에서만 보여 이름에는 성서 목록의 책 링크처럼 정식 이름을 쓴다
  const btn = el(
    "button",
    { className: "title-picker-btn", "aria-label": `${fullText}, ${unit} 선택`, "aria-expanded": "false", "data-focus-key": "picker" }
  );
  // 글자를 감싸 둔다. 휴대폰에서 두 단계를 줄여도 들어가지 않는 제목은 이 글자만 말줄임표로 자르고 꺾쇠(::after)는 남긴다
  // (measureTitleCompactness, architecture.md §4.5).
  const label = el("span", { className: "title-picker-label" });
  if (mobileText) {
    label.appendChild(el("span", { className: "title-text-full", "aria-hidden": "true" }, fullText));
    label.appendChild(el("span", { className: "title-text-mobile", "aria-hidden": "true" }, mobileText));
  } else {
    label.appendChild(document.createTextNode(fullText));
  }
  btn.appendChild(label);

  const picker = ensureChapterPicker();
  // 패널이 열린 채(키보드로 연 패널에서 Tab으로 본문의 링크를 눌러) 다른 장으로 오면 라우터가 패널을 닫는다. 패널은 다음에 열 때 이 장으로 다시 채운다
  picker.target = { book, ch: currentCh, btn: /** @type {HTMLButtonElement} */ (btn) };
  // 같은 주소를 다시 그리면 뒤를 막지 않는 패널은 열려 있다(overlay.js `closeAllOverlays`의 keepNonBlocking). 새 단추도 열린 상태를 알린다
  if (picker.overlay.isOpen) btn.setAttribute("aria-expanded", "true");
  btn.addEventListener("click", () => {
    if (picker.overlay.isOpen) picker.overlay.close(); else picker.overlay.open();
  });

  // 휴대폰은 장 이름, 열린 동안의 두 단추, ‹, ›이고, 큰 화면은 ‹가 장 이름 앞이다(placeChapterSteps). 제목 줄 왼쪽 끝은 오디오 단추(#1012)의 자리다
  $title.append(btn, buildPickerChips(picker), buildChapterStep("prev", book, currentCh), buildChapterStep("next", book, currentCh));
  placeChapterSteps();
  if (picker.overlay.isOpen) syncPickerChips(picker);
  // 제목 줄의 오른쪽 끝은 글자 단추, 공유 단추, 북마크 목록 단추의 차례다(ADR-101 §6, ADR-116 §5)
  $title.appendChild(buildTypeButton());
  $title.appendChild(buildShareButton("title-share-btn", () => chapterShareOf(book, isPrologue ? "prologue" : currentCh, window.parsePath())));
  $title.appendChild(buildBookmarkHeaderBtn(isPrologue ? null : book.id, isPrologue ? null : currentCh));
  window.setRibbonChapter?.(isPrologue ? null : { bookId: book.id, chapter: currentCh });
  if (mobileText) $title.setAttribute("aria-label", fullText);
  // Measured with or without a short name: a phone title that still does not fit takes a smaller font.
  applyTitleCompactness();
}

/**
 * 제목의 ‹ ›를 지금의 외경 설정으로 다시 만든다(ADR-099 §2). 다른 기기에서 받은 외경 설정이 책의 끝에서 넘어가는 책을 바꾼다. 본문은 다시 그리지
 * 않는다. 바꾸는 단추에 포커스가 있었으면 새 단추로 옮긴다.
 */
function refreshChapterSteps() {
  const t = chapterPicker?.target;
  if (!t || !t.btn.isConnected) return;
  for (const dir of /** @type {const} */ (["prev", "next"])) {
    const old = $title.querySelector(`:scope > .title-step[data-dir="${dir}"]`);
    if (!old) continue;
    const focused = document.activeElement === old;
    const fresh = buildChapterStep(dir, t.book, t.ch);
    old.replaceWith(fresh);
    if (focused && fresh instanceof HTMLElement) fresh.focus({ preventScroll: true });
  }
  applyTitleCompactness();
}

// 왼쪽과 오른쪽 화살표 키는 제목의 ‹ ›와 같다(ADR-099 §1). 글을 쓰는 칸, 화살표 키를 쓰는 위젯, 패널과 대화상자, 절 선택 모드, 다른 키와 함께
// 누른 때는 듣지 않는다. 본문과 상단 바에서 누른 키만 듣는다. 시트나 떠 있는 패널 안의 키는 그 화면의 것이다.
/** @param {KeyboardEvent} e */
function onChapterArrowKey(e) {
  if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
  if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
  const t = e.target;
  const inPage = t === document.body || t === document.documentElement
    || (t instanceof Element && !!t.closest("#app, #app-header") && !t.closest(
      'input, textarea, select, [contenteditable]:not([contenteditable="false"]), audio, video, #search-bar, '
      + '[role="tablist"], [role="listbox"], [role="slider"], [role="radiogroup"], [role="menu"], [role="menubar"], [role="grid"], [role="tree"]'));
  if (!inPage) return;
  if (chapterPicker?.overlay.isOpen || readingContext.verseSelectMode || window.appOverlay?.anyOverlayOpen?.()) return;
  const link = $title.querySelector(`:scope > a.title-step[data-dir="${e.key === "ArrowLeft" ? "prev" : "next"}"]`);
  const href = link?.getAttribute("href");
  if (!href) return;
  e.preventDefault();
  window.navigate(href);
}
// ── END POPOVER ──
document.addEventListener("keydown", onChapterArrowKey);

// ── BEGIN DIVISION ──
// Exercised by tests/unit/views.test.js. Pure: loadBookOrder() and
// isLargeLayout() are the only side-effects (stubs from the loader).
// Partial: routing.js looks it up with a URL segment, which can miss — the type says so instead of promising a string.
/** @type {Readonly<Partial<Record<string, string>>>} */
const DIVISION_LABELS = {
  old_testament: "구약",
  deuterocanon: "외경",
  new_testament: "신약",
};

const DIVISION_ORDER = ["old_testament", "deuterocanon", "new_testament"];

/** @type {Readonly<Partial<Record<string, string>>>} */
const VULGATE_DIVISION_LABELS = {
  old_testament: "구약",
  new_testament: "신약",
};

const VULGATE_DIVISION_ORDER = ["old_testament", "new_testament"];

// Returns the appropriate labels/order for the current book-order setting
/** @returns {Readonly<Partial<Record<string, string>>>} */
function divisionLabels() {
  return loadBookOrder() === "vulgate" ? VULGATE_DIVISION_LABELS : DIVISION_LABELS;
}
/** @returns {string[]} */
function divisionOrder() {
  return loadBookOrder() === "vulgate" ? VULGATE_DIVISION_ORDER : DIVISION_ORDER;
}

// In vulgate mode, deuterocanon books are grouped under old_testament
/** @param {BookEntry} book @returns {string} */
function effectiveDivision(book) {
  if (loadBookOrder() === "vulgate" && book.division === "deuterocanon") return "old_testament";
  return book.division;
}

// 성서 목록의 탭(ADR-099 §5): 성서의 구분(설정 「외경」을 따른다) 뒤 맨 끝에 「성시」(전례시편과 송가, `/liturgical`)다. 성서의 구분만 쓰는 곳
// (읽던 위치 폴더, 검색의 책 선택, 연속 재생의 차례)은 divisionOrder를 그대로 쓴다.
const LIST_LITURGICAL = "liturgical";
/** @returns {string[]} */
function listTabOrder() {
  return [...divisionOrder(), LIST_LITURGICAL];
}
/** 탭과 묶음의 이름. 모르는 이름이면 null이다. @param {string} division @returns {string | null} */
function listTabLabel(division) {
  return division === LIST_LITURGICAL ? "성시" : (Object.hasOwn(DIVISION_LABELS, division) ? DIVISION_LABELS[division] ?? null : null);
}

// Where 「성서 목록으로」 (the tab bar's 성서 tab, ADR-090 §3) lands: `/bible` on the large layout, on the phone the book's own tab — 전례시편 · 송가
// (`division: "liturgical"`) land on 「성시」(ADR-099 §5). `/` is the home screen, not the list (ADR-090 §2).
/** @param {BookEntry} book @returns {string} */
function bookListPath(book) {
  // The large layout shows every division on one screen, so the list needs no division in its address.
  if (isLargeLayout()) return bibleListPath();
  const division = effectiveDivision(book);
  return listTabOrder().includes(division) ? `/${division}` : bibleListPath();
}

/** The book list's own address, where the 성서 tab goes with no Bible screen seen yet (ADR-090 §2, §3). @returns {string} */
function bibleListPath() {
  return "/bible";
}
// ── END DIVISION ──

// ── BEGIN DIVISION_TABS ──
// Exercised by tests/unit/views.test.js. The book-list page is a
// single tabbed view (구약 / 외경 / 신약); the tab set follows the active
// book-order setting (vulgate drops the 외경 tab). Tabs are anchors to the
// per-division routes (/old_testament etc.) so deep links, the back button,
// and SEO indexing (ADR-009) keep working.
// 탭의 모양은 전례독서의 탭 줄(lectionary.js `commitTabs`)과 같다(ADR-024 §1, 사용자 결정 2026-12-02). 두 줄이 같은
// 클래스(style.css `.top-tabs`, `.top-tab`)를 쓰고, 고른 탭은 `is-active`와 `aria-current`로 알린다.

// 구분 탭을 누르면 밑줄이 누른 탭으로 미끄러진다(ADR-024 §1, 사용자 결정 2026-12-02). route()가 새 목록을 받기 전에 탭 줄을
// 비우므로, 비우기 전에 밑줄의 자리를 적어 두고(`holdDivisionUnderline`) 새 목록의 탭 줄이 그 자리에서 옮겨 온다(`renderBookList`).
/** @type {import("../types.js").TabUnderlineSpot | null} */
let _divisionUnderlineFrom = null;

/**
 * route()가 구분 탭 줄을 비우기 직전에 부른다. 성서 목록 안에서 옮기면(구분 탭, 뒤로 가기) 밑줄의 자리를 적고, 다른 화면으로 가면
 * 잊는다. 줄이 비어 있으면(다른 화면이나 실패 화면에서 온다) 적을 자리가 없다. 성서 목록을 한 번 그렸으면 `books.json`을 다시 받지 않아,
 * 앞 목록을 그리기 전에 다음 탭을 누를 수는 없다.
 * @param {boolean} withinBookList
 */
function holdDivisionUnderline(withinBookList) {
  _divisionUnderlineFrom = withinBookList ? tabUnderlineSpot($divisionTabsSlot) : null;
}

/** @param {string} activeDivision @returns {HTMLElement} */
function buildDivisionTabs(activeDivision) {
  /** @type {Readonly<Partial<Record<string, string>>>} */
  const labels = { ...divisionLabels(), [LIST_LITURGICAL]: "성시" };
  const nav = el("nav", { className: "top-tabs", "aria-label": "구분" });
  for (const div of listTabOrder()) {
    const active = div === activeDivision;
    // `data-focus-key`: route() clears this slot and redraws the list, so the router puts focus back on the
    // pressed tab once the list is drawn (routing.js — WCAG 2.4.3; the slot lives outside #app, sticky, so no
    // scroll restore).
    // At `/bible` the selected tab links to `/bible` itself: its division address would add a history entry for the same list.
    const href = active && location.pathname === bibleListPath() ? bibleListPath() : `/${div}`;
    const a = el("a", { className: active ? "top-tab is-active" : "top-tab", href, "data-focus-key": `div:${div}` }, labels[div] ?? div);
    if (active) a.setAttribute("aria-current", "page");
    nav.appendChild(a);
  }
  return nav;
}
// ── END DIVISION_TABS ──

// ── BEGIN BOOK_LIST_LINK ──
// Book-list buttons (/bible, /old_testament, /new_testament, /deuterocanon) show
// `name_ko` by default. NT names are long enough that buttons can wrap to two
// lines, especially on narrow viewports or with enlarged text. For NT books we
// also emit a shortened name and let CSS swap to it on touch devices, or JS
// swap to it (.compact class) when the full name would wrap inside the button.
// 복음서 4권은 "~의 복음서" 접미사를 떼어 표시(마태오/마르코/루가/요한). 사도행전은
// 명칭 변경 없음.
// Partial: looked up by any book id, and only NT books have an entry.
/** @type {Readonly<Partial<Record<string, string>>>} */
const NT_MOBILE_NAME = {
  matt:   "마태오",
  mark:   "마르코",
  luke:   "루가",
  john:   "요한",
  rom:    "로마서",
  "1cor": "1고린토",
  "2cor": "2고린토",
  gal:    "갈라디아",
  eph:    "에페소",
  phil:   "필립비",
  col:    "골로사이",
  "1thess": "1데살로니카",
  "2thess": "2데살로니카",
  "1tim": "1디모테오",
  "2tim": "2디모테오",
  titus:  "디도서",
  phlm:   "필레몬서",
  heb:    "히브리서",
  jas:    "야고보서",
  "1pet": "1베드로",
  "2pet": "2베드로",
  "1john": "요한1서",
  "2john": "요한2서",
  "3john": "요한3서",
  jude:   "유다서",
  rev:    "요한묵시록",
};

// Returns the `<li>` for a book-list entry: a row (ADR-099 §5) with the name (`.book-row-main`) and at the end the chapter
// it opens when that is not chapter 1. A book with a chapter read whole instead ends with its reading rate and draws over
// the row's line the ink of the chapters read (`.book-row-gauge`, 이슈 #1134).
// When a NT mobile-shortened name exists, the name is two spans (.book-name-full / .book-name-mobile) and the
// anchor's aria-label carries the canonical name so screen readers always speak the formal title regardless of which
// span is visually shown.
// 책을 누르면 장 목록을 거치지 않고 1장으로 간다. 머리말이 있는 집회서도 1장이다(ADR-024 §1, 사용자 결정 2026-11-30).
// 책마다 이번 회독의 첫 안 읽은 장으로, 읽다 만 장이면 멈춘 절(`?at=`)로 간다. 읽은 기록이 없으면 1장이다(ADR-069 §4).
// 읽은 기록이 없는 책이 마지막에 읽은 책이면 이어 읽기 배너와 같은 주소로 읽던 장과 절에 간다(`bookListHref`).
// 구약에 들어간 외경(설정 「외경」이 「구약에 포함」)은 이름의 색을 달리하고 스크린 리더는 이름 뒤에 「외경」을 읽는다(ADR-099 §5, WCAG 1.4.1).
// 1장이 아닌 곳으로 가는 책은 줄의 오른쪽 끝에 그 장을 적고, 스크린 리더는 「창세기, 읽던 곳 12장」으로 읽는다(ADR-099 §5).
/** @param {BookEntry} b @param {ReadingRecord} reading @param {ReadingPosition | null} lastRead @returns {HTMLLIElement} */
function buildBookListItem(b, reading, lastRead) {
  const mobile = NT_MOBILE_NAME[b.id];
  const href = bookListHref(reading, b, lastRead);
  const progress = bookProgress(reading, b);
  // 읽기 시작한 책(다 읽은 장이 있는 책)은 줄 끝에 읽던 장 대신 독서율을 적는다(ADR-099 §5, 이슈 #1134)
  const place = progress ? null : bookListPlace(b, href);
  const rate = progress ? bookRateText(b, progress) : null;
  const a = el("a", { className: "book-row", href, "data-book-id": b.id });
  const name = el("span", { className: "book-row-name" });
  if (mobile) {
    a.setAttribute("aria-label", rate ? `${b.name_ko}, 독서율 ${rate.shown}, ${rate.spoken}`
      : place ? `${b.name_ko}, 읽던 곳 ${place}` : b.name_ko);
    name.appendChild(el("span", { className: "book-name-full" }, b.name_ko));
    name.appendChild(el("span", { className: "book-name-mobile" }, mobile));
  } else {
    name.appendChild(document.createTextNode(b.name_ko));
    if (b.division === "deuterocanon" && effectiveDivision(b) !== "deuterocanon") {
      a.classList.add("is-deutero");
      name.appendChild(el("span", { className: "sr-only" }, " 외경"));
    }
  }
  a.appendChild(el("span", { className: "book-row-main" }, name));
  if (place) {
    // With an aria-label (NT) the label already says it; the visible text is then left out of the name.
    const mark = el("span", { className: "book-row-place" });
    if (!mobile) mark.appendChild(el("span", { className: "sr-only" }, ", 읽던 곳 "));
    mark.appendChild(document.createTextNode(place));
    a.appendChild(mark);
  }
  if (progress && rate) {
    // The rate takes the place mark's slot and style, so the name's room (applyBookListCompactness) counts it the same.
    const mark = el("span", { className: "book-row-place book-row-rate" });
    if (!mobile) mark.appendChild(el("span", { className: "sr-only" }, ", 독서율 "));
    mark.appendChild(document.createTextNode(rate.shown));
    if (!mobile) mark.appendChild(el("span", { className: "sr-only" }, `, ${rate.spoken}`));
    a.appendChild(mark);
    // The ink over the row's line is one element with one background (bookGaugeImage), 1px like the line (style.css).
    // Custom properties, so forced colors can take the hard-edged image instead.
    // Set through CSSOM: the CSP has no 'unsafe-inline' for style attributes.
    const gauge = el("span", { className: "book-row-gauge", "aria-hidden": "true" });
    const image = bookGaugeImage(progress.flags);
    gauge.style.setProperty("--book-gauge-ink", image.soft);
    gauge.style.setProperty("--book-gauge-hard", image.hard);
    a.classList.add("has-progress");
    a.appendChild(gauge);
  }
  return el("li", null, a);
}

// ── BEGIN BOOK_GAUGE ──
// Exercised by tests/unit/views.test.js.
/**
 * The reading rate a book-list row shows and what a screen reader hears after it (ADR-099 §5): 「24%」 and
 * 「50장 가운데 12장 읽음」 (psalms 「150편 가운데 3편 읽음」).
 * @param {BookEntry} b @param {{ read: number, total: number, rate: number }} progress
 * @returns {{ shown: string, spoken: string }}
 */
function bookRateText(b, progress) {
  const unit = chUnit(b.id) || "장";
  return { shown: `${progress.rate}%`, spoken: `${progress.total}${unit} 가운데 ${progress.read}${unit} 읽음` };
}

/** How wide the ink's fade is at a run's end at most, in percent of the line, centred on the run's end (ADR-099 §5). */
const BOOK_GAUGE_FADE = 3;

/**
 * The ink of a book's reading line (ADR-099 §5): the read colour over each run of chapters read in a row, and nothing
 * between runs (사용자 결정 2026-12-27: 읽은 장만, so the line is as long as the reading rate). Each end fades linearly
 * across the run's end, as far out as in (사용자 결정 2026-12-25, 이슈 #1195), so the ink is half strength where the run
 * ends and the ink laid down equals the run's share of the line. Each side of the fade is at most `fade` / 2, half the
 * run, half the gap to the neighbouring run (so two fades never overlap), and the distance to the row's end (so no ink
 * falls outside); an end at the row's end does not fade. Returns the soft image and a hard-edged one (forced colors,
 * style.css).
 * @param {ReadonlyArray<boolean>} flags  per chapter, read whole
 * @param {number} [fade]  percent of the line
 * @returns {{ soft: string, hard: string }}
 */
function bookGaugeImage(flags, fade = BOOK_GAUGE_FADE) {
  const n = flags.length;
  const num = (/** @type {number} */ x) => `${Number(x.toFixed(4))}%`;
  /** @type {Array<[number, number]>} */
  const runs = [];
  for (let i = 0; i < n; i++) {
    if (!flags[i] || (i > 0 && flags[i - 1])) continue;
    let j = i;
    while (j < n && flags[j]) j++;
    runs.push([(i / n) * 100, (j / n) * 100]);
  }
  if (!runs.length) return { soft: "none", hard: "none" };
  const ink = "var(--book-gauge-read)";
  /** @type {string[]} */
  const soft = [];
  /** @type {string[]} */
  const hard = [];
  runs.forEach(([s, e], k) => {
    const prev = k > 0 ? runs[k - 1][1] : null, next = k + 1 < runs.length ? runs[k + 1][0] : null;
    const most = Math.min(fade / 2, (e - s) / 2);
    // How far the ink fades on each side of the run's start (a) and end (b)
    const a = Math.min(most, prev === null ? s : (s - prev) / 2);
    const b = Math.min(most, next === null ? 100 - e : (next - e) / 2);
    if (a > 0) soft.push(`transparent ${num(s - a)}`);
    soft.push(`${ink} ${num(s + a)} ${num(e - b)}`);
    if (b > 0) soft.push(`transparent ${num(e + b)}`);
    hard.push(`transparent ${num(s)}`, `${ink} ${num(s)} ${num(e)}`, `transparent ${num(e)}`);
  });
  return { soft: `linear-gradient(to right, ${soft.join(", ")})`, hard: `linear-gradient(to right, ${hard.join(", ")})` };
}
// ── END BOOK_GAUGE ──

// ── BEGIN BOOK_LIST_PLACE ──
// Exercised by tests/unit/views.test.js.
/**
 * The chapter a book-list row names at its end (ADR-099 §5): the one its link opens, when that is not chapter 1 —
 * 「12장」, 「23편」 for the psalms, 「머리말」. Read from the link so the row never names a chapter it does not open.
 * @param {BookEntry} b @param {string} href  `bookListHref`
 * @returns {string | null}
 */
function bookListPlace(b, href) {
  const m = /^\/[^/?#]+\/([^/?#]+)/.exec(href);
  if (!m || m[1] === "1") return null;
  if (m[1] === "prologue") return "머리말";
  return /^\d+$/.test(m[1]) ? `${m[1]}${chUnit(b.id)}` : null;
}
// ── END BOOK_LIST_PLACE ──

// Compactness fallback: on devices where the touch-device media query does
// not apply (desktop/laptop), the full NT name may still wrap when the user
// enlarges text (browser zoom, OS-level scaling, or the app's font-size
// setting). For each book-list anchor with a mobile-shortened span, measure
// the single-line natural width of `.book-name-full`; if it exceeds the
// anchor's available inner width, add the `.compact` class so CSS swaps to
// the shortened name. Re-runs on container resize via ResizeObserver, which
// also fires when root font-size changes (since item heights reflow).
/** @type {ResizeObserver | null} */
let _bookListResizeObs = null;
/** @type {Map<Element, ReturnType<typeof setTimeout>>} */
const _bookListDebounce = new Map();

function _getBookListResizeObserver() {
  if (_bookListResizeObs) return _bookListResizeObs;
  _bookListResizeObs = new ResizeObserver((entries) => {
    for (const entry of entries) {
      // A name box (below) stands for its list: the list is measured as a whole.
      const ul = entry.target.closest(".book-list") ?? entry.target;
      const prev = _bookListDebounce.get(ul);
      if (prev) clearTimeout(prev);
      _bookListDebounce.set(ul, setTimeout(() => {
        _bookListDebounce.delete(ul);
        if (ul.isConnected) applyBookListCompactness(/** @type {HTMLElement} */ (ul));
      }, 50));
    }
  });
  return _bookListResizeObs;
}

/** @param {HTMLElement} ul */
function applyBookListCompactness(ul) {
  const anchors = /** @type {NodeListOf<HTMLAnchorElement>} */ (
    ul.querySelectorAll("a")
  );
  for (const a of anchors) {
    const full = /** @type {HTMLElement | null} */ (a.querySelector(".book-name-full"));
    const mobile = a.querySelector(".book-name-mobile");
    if (!full || !mobile) continue;

    // Reset to measure the natural (non-compact) state.
    a.classList.remove("compact");

    const prevWs = full.style.whiteSpace;
    const prevDisplay = full.style.display;
    full.style.whiteSpace = "nowrap";
    full.style.display = "inline-block";
    const naturalWidth = full.offsetWidth;
    full.style.whiteSpace = prevWs;
    full.style.display = prevDisplay;

    // The name has the row less its padding and, after a gap, the chapter mark at the end (ADR-099 §5).
    const cs = getComputedStyle(a);
    const padL = parseFloat(cs.paddingLeft) || 0;
    const padR = parseFloat(cs.paddingRight) || 0;
    const mark = /** @type {HTMLElement | null} */ (a.querySelector(":scope > .book-row-place"));
    const markRoom = mark && mark.offsetWidth ? mark.offsetWidth + (parseFloat(cs.columnGap) || 0) : 0;
    const availableWidth = a.clientWidth - padL - padR - markRoom;

    if (naturalWidth > availableWidth + 0.5) {
      a.classList.add("compact");
    }
  }
}

/** @param {ParentNode} root */
function observeBookListsIn(root) {
  const lists = root.querySelectorAll(".book-list");
  const obs = _getBookListResizeObserver();
  // Book lists live only in #app, which every render clears: let go of the lists (and names) of the render before.
  obs.disconnect();
  for (const ul of lists) {
    applyBookListCompactness(/** @type {HTMLElement} */ (ul));
    obs.observe(ul);
    // A row keeps its 48px when the font grows, so the list's box does not change; the name box's height does (its line
    // height follows the font). Watch the names that can swap to the short one.
    for (const name of ul.querySelectorAll(".book-row-name:has(> .book-name-mobile)")) obs.observe(name);
  }
}

// Same idea as book-list compactness, but for the page-title header.
// `setTitle` / `setTitleWithChapterPicker` emit .title-text-full and
// .title-text-mobile spans when an NT mobile-shortened variant exists; this
// function measures whether the full text would overflow the room remaining
// in #page-title once the absolute-positioned back and bookmark buttons
// (~2.2rem each + breathing) are reserved. ResizeObserver on $title keeps
// the choice fresh across viewport resizes and root font-size changes.
/** @type {ResizeObserver | null} */
let _titleResizeObs = null;

function applyTitleCompactness() {
  // Lazy ResizeObserver setup on first call: keeps the title decision fresh
  // across viewport resize and root font-size changes without coupling to
  // the bootstrap path. (Tests load this module via vm with no $title — the
  // function early-returns there and the observer is never created.)
  if (!_titleResizeObs && typeof ResizeObserver !== "undefined" && $title) {
    /** @type {ReturnType<typeof setTimeout> | null} */
    let timer = null;
    _titleResizeObs = new ResizeObserver(() => {
      if (timer !== null) clearTimeout(timer);
      timer = setTimeout(() => { timer = null; applyTitleCompactness(); }, 50);
    });
    // Watch the bar, not the title: on desktop the title cell is as wide as its text (ADR-043), so it does not
    // change when the window does — and the side cells change with it (the tab labels at 900px, the search field).
    _titleResizeObs.observe($title.parentElement ?? $title);
    // The cells themselves change width without the window changing: a web font arriving after the first
    // measure, the font-size setting, a tab's weight when the destination changes.
    for (const cell of [$title, document.getElementById("header-start"), document.getElementById("header-end")]) {
      if (cell) _titleResizeObs.observe(cell);
    }
    // On a phone the title row keeps its size when a web font arrives late, so the observer above does not see it — and
    // the first measure, made with the fallback font, can leave a chapter title too wide for its row. Measure again.
    document.fonts?.addEventListener?.("loadingdone", () => applyTitleCompactness());
    // A font chosen in settings or the 글자 panel (fonts.js) may already be loaded, or be the device's: no `loadingdone`.
    window.addEventListener("font-size:change", () => applyTitleCompactness());
  }

  // The date bar's month or date (ADR-062 §4) is fitted right away as well: drawn at its longest, it would overflow its cell for a frame.
  if ($title && $title.querySelector(".fit-text")) measureTitleCompactness();
  // Defer the actual measurement to the next frame. Some render paths append
  // the bookmark button *after* calling setTitle, and that button is part of
  // the right-side reservation — measuring before it lands would undercount
  // the reserved space. rAF also lets layout and web
  // fonts settle so offsetWidth reflects the final rendered title.
  if (typeof requestAnimationFrame === "function") {
    requestAnimationFrame(measureTitleCompactness);
  } else {
    measureTitleCompactness();
  }
}

// The smaller fonts a phone chapter title steps down through (css: #page-title.title-shrink-1, -2), and the last resort
// when even the smallest does not fit: the label cut with an ellipsis, the chevron kept (css: #page-title.title-clip).
const TITLE_SHRINK_STEPS = ["title-shrink-1", "title-shrink-2"];
const TITLE_CLIP = "title-clip";
// The phone lectionary's date row hides 「오늘」 when even its shortest date at the smallest font does not fit (css: #page-title.title-no-today,
// `fitDateCell`).
const TITLE_NO_TODAY = "title-no-today";
// The chapter screen hides the share button rather than cut a title at the smallest font (phone) or run it under the buttons (large layout):
// the ellipsis would take the chapter number. The phone lectionary hides it after 「오늘」 when its date row, or the open calendar's head in it,
// still does not fit (`fitDateCell`) (css: #page-title.title-no-share, ADR-116 §1, §5).
const TITLE_NO_SHARE = "title-no-share";

/** Undo the phone chapter title's fit (smaller fonts, the ellipsis and the width it was cut to, the hidden share button) and the date row's hidden 「오늘」. */
function clearPhoneTitleFit() {
  $title.classList.remove(...TITLE_SHRINK_STEPS, TITLE_CLIP, TITLE_NO_TODAY, TITLE_NO_SHARE);
  const picker = /** @type {HTMLElement | null} */ ($title.querySelector(".title-picker-btn"));
  if (picker) picker.style.maxWidth = "";
}

function measureTitleCompactness() {
  if (!$title) return;
  // Large layout (ADR-097 §1, §2): the top bar and the title row under it — fitted together (fitTopBar).
  const bar = $title.parentElement ?? null;
  const barStyle = bar && typeof getComputedStyle === "function" ? getComputedStyle(bar) : null;
  if (bar && barStyle && barStyle.display === "grid") {
    clearPhoneTitleFit();   // the phone's smaller fonts and ellipsis (below) — the desktop bar has its own steps
    fitTopBar(bar, barStyle);
    return;
  }
  bar?.classList.remove("tight");
  $title.classList.remove("compact");
  $title.style.removeProperty("--title-side");
  const shareHidden = $title.classList.contains(TITLE_NO_SHARE);
  clearPhoneTitleFit();

  // The calendar's and the lectionary's bar (ADR-062 §2): its month or date takes the longest length that fits the cell left of the
  // buttons.
  const dateCell = $title.querySelector(":scope > .lect-bar-title");
  if (dateCell instanceof HTMLElement) {
    fitDateCell(dateCell);
    return;
  }
  // While the chapter picker is open the title and its ‹ › are hidden and the two buttons stand there: the title is measured again on close.
  if ($title.querySelector('.title-picker-btn:not(.cal-title-btn)[aria-expanded="true"]')) {
    if (shareHidden) $title.classList.add(TITLE_NO_SHARE);
    fitPickerChips();
    return;
  }
  measureChapterTitle();
}

/**
 * Fit the open chapter picker's book and chapter buttons as the title is fitted: the short name, smaller fonts, then the hidden share button
 * (ADR-116 §5). A share button hidden for the title stays hidden while the picker is open, so the buttons beside it do not move. What still
 * does not fit is cut by CSS.
 */
function fitPickerChips() {
  const chips = Array.from($title.querySelectorAll(":scope > .title-pick-chips > .title-pick-chip"));
  const fits = () => !chips.some((c) => c.scrollWidth > c.clientWidth);
  if (fits()) return;
  $title.classList.add("compact");
  if (fits()) return;
  for (const step of TITLE_SHRINK_STEPS) {
    $title.classList.remove(...TITLE_SHRINK_STEPS);
    $title.classList.add(step);
    if (fits()) return;
  }
  if (hideShareButton()) fitPickerChips();
}

/** Hide the title row's share button and undo the short name and the smaller fonts. @returns {boolean} false when there is none to hide */
function hideShareButton() {
  const share = /** @type {HTMLElement | null} */ ($title.querySelector(".title-share-btn"));
  if (!share || $title.classList.contains(TITLE_NO_SHARE)) return false;
  if (share === document.activeElement) /** @type {HTMLElement | null} */ ($title.querySelector(".title-bookmark-btn, .cal-picker-trigger"))?.focus({ preventScroll: true });
  $title.classList.remove(...TITLE_SHRINK_STEPS, "compact");
  $title.classList.add(TITLE_NO_SHARE);
  return true;
}

/** The phone's chapter title: its short name, smaller fonts, and last the hidden share button or the ellipsis. */
function measureChapterTitle() {
  // The title text starts at the left (ADR-062 §1) while the back and bookmark
  // buttons are absolute-positioned at the edges, so the room for the text is
  // what they leave between them: clientWidth − left reservation − right
  // reservation. Measure the real buttons from the live DOM rather than
  // hardcoding, because which buttons the row has differs by view.
  //
  // Use getBoundingClientRect, not getComputedStyle left/right: for an
  // abs-positioned element the browser resolves *both* insets to used pixels
  // even when only one was authored, so a left-anchored button would report a
  // right inset of ~full width and bogusly inflate the opposite side. Geometry
  // sidesteps that — classify each button by whichever container edge it sits
  // closer to, then take only that side's inward intrusion.
  const titleRect = $title.getBoundingClientRect();
  let leftReserve = 0;
  let rightReserve = 0;
  for (const b of $title.querySelectorAll(".title-back-btn, .title-type-btn, .title-bookmark-btn, .title-share-btn")) {
    const r = b.getBoundingClientRect();
    if (r.width === 0) continue; // hidden at this breakpoint (e.g. the mobile bookmark on a bookmarked chapter)
    if (r.left - titleRect.left <= titleRect.right - r.right) {
      leftReserve = Math.max(leftReserve, r.right - titleRect.left);
    } else {
      rightReserve = Math.max(rightReserve, titleRect.right - r.left);
    }
  }
  // The text wraps at the content box, which the CSS padding keeps clear of the buttons; never count more room than that.
  const titleStyle = getComputedStyle($title);
  const contentBox = $title.clientWidth - (parseFloat(titleStyle.paddingLeft) || 0) - (parseFloat(titleStyle.paddingRight) || 0);
  const room = Math.min($title.clientWidth - leftReserve - rightReserve, contentBox);
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;

  const full = /** @type {HTMLElement | null} */ ($title.querySelector(".title-text-full"));
  const mobile = $title.querySelector(".title-text-mobile");
  if (full && mobile) {
    const prevWs = full.style.whiteSpace;
    const prevDisplay = full.style.display;
    full.style.whiteSpace = "nowrap";
    full.style.display = "inline-block";
    const naturalWidth = full.offsetWidth;
    full.style.whiteSpace = prevWs;
    full.style.display = prevDisplay;
    // Picker button has a ~0.4em chevron after the label — allow for it. Plus some breathing room before the buttons on the right.
    const chevronAllowance = full.closest(".title-picker-btn") ? 0.8 * rem : 0;
    // The chapter screen's ‹ › stand right after the name (ADR-099 §1), in the same room.
    const steps = Array.from($title.querySelectorAll(":scope > .title-step")).reduce((w, n) => w + n.getBoundingClientRect().width, 0);
    if (naturalWidth + chevronAllowance + steps > room - 0.8 * rem + 0.5) $title.classList.add("compact");
  }

  // 짧은 명칭으로 바꿔도, 또는 짧은 명칭이 없어 장 제목과 꺾쇠가 양옆 단추와 겹치면 들어갈 때까지 제목 글씨를 한 단계씩
  // 줄인다(사용자 결정 2026-11-19, architecture.md §4.5). 말줄임은 장 번호를 자르고 두 줄은 상단 바를 높인다. The
  // button's own width (label + chevron) is measured as drawn — the short name on a phone, the long one otherwise.
  // The calendar's and the lectionary's date button shares the class (helpers.js datePickerTrigger) but sits in a row
  // with ‹ › and 「오늘」, which this does not measure — only the chapter picker is fitted here.
  const picker = /** @type {HTMLElement | null} */ ($title.querySelector(".title-picker-btn"));
  if (!picker || picker.classList.contains("cal-title-btn")) return;
  // The ‹ › right after the chapter name (ADR-099 §1) share its room, at their drawn width and the overlap they are pulled in by.
  const stepsWidth = Array.from($title.querySelectorAll(":scope > .title-step")).reduce((w, n) => {
    const r = n.getBoundingClientRect();
    return w + r.width + (parseFloat(getComputedStyle(n).marginInlineStart) || 0);
  }, 0);
  const pickerRoom = room - stepsWidth;
  const fits = () => pickerNaturalWidth(picker) <= pickerRoom + 0.5;
  if (fits()) return;
  for (const step of TITLE_SHRINK_STEPS) {
    $title.classList.remove(...TITLE_SHRINK_STEPS);
    $title.classList.add(step);
    if (fits()) return;
  }
  // 두 단계를 줄여도 들어가지 않으면 공유 단추를 숨기고 처음 크기부터 다시 잰다(ADR-116 §5). 전례독서의 「오늘」과 같다(fitDateCell)
  if (hideShareButton()) {
    measureChapterTitle();
    return;
  }
  // 그래도 들어가지 않으면 제목 끝을 말줄임표로 자르고 꺾쇠는 남긴다(사용자 결정 2026-11-19). 320px보다 좁은
  // 화면이나 앞으로 더 긴 이름에서다. 전체 제목은 단추를 누르기 전에도 문서 제목과 화면 전환 안내로 전한다.
  $title.classList.add(TITLE_CLIP);
  picker.style.maxWidth = `${Math.max(0, pickerRoom)}px`;
}

// ── 상단 바의 날짜와 달(ADR-062 §4) ──

/**
 * A month or a date of the calendar's and the lectionary's bar in its lengths (lectionary.js `titleDateLengths`: 「2027년 1월 2일」,
 * 「27년 1월 2일」, 「1월 2일」, 「2일」; a month has the first three). All are drawn, hidden from screen readers (`sr` is what they read, when the holder is not inside a
 * named button); the bar shows the one in `data-len` (CSS `.fit-text`). Which one is chosen from `probes`, the longest text of each length
 * (two-digit month and day), so stepping a day keeps the length (ADR-062 §4). `widthProbes` — the date's probes on a month screen — set the
 * width of the large layout's date cell, which keeps ‹ › in one place between the calendar and the lectionary (fitTopBar).
 * @param {string[]} lengths @param {string[]} probes @param {string} [sr] @param {string[]} [widthProbes]
 * @returns {HTMLElement}
 */
function buildFitText(lengths, probes, sr, widthProbes) {
  const holder = el("span", { className: "fit-text", "data-len": "0" });
  holder.dataset.probes = JSON.stringify(probes);
  holder.dataset.widthProbes = JSON.stringify(widthProbes ?? probes);
  lengths.forEach((text, i) => holder.appendChild(el("span", { className: `fit-len fit-len-${i}`, "aria-hidden": "true" }, text)));
  if (sr) holder.appendChild(el("span", { className: "sr-only" }, sr));
  return holder;
}

/** The one-line width of `text` in the holder's font, measured in a hidden span inside it. @param {HTMLElement} holder @param {string} text */
function fitProbeWidth(holder, text) {
  let probe = holder.querySelector(":scope > .fit-probe");
  if (!probe) {
    probe = el("span", { className: "fit-probe", "aria-hidden": "true" });
    holder.appendChild(probe);
  }
  probe.textContent = text;
  const width = probe.getBoundingClientRect().width;
  // Empty it again: a hidden absolute span still widens its containing block's scrollable overflow, and its text would sit in the
  // date button's text content.
  probe.textContent = "";
  return width;
}

/**
 * The longest length whose probe fits `room` px (the shortest when none does).
 * @param {HTMLElement} holder @param {number} room
 * @returns {boolean} whether the chosen length fits
 */
function fitTextIn(holder, room) {
  /** @type {string[]} */
  const probes = JSON.parse(holder.dataset.probes || "[]");
  let len = 0;
  while (len < probes.length - 1 && fitProbeWidth(holder, probes[len]) > room + 0.5) len++;
  holder.dataset.len = String(len);
  return !probes.length || fitProbeWidth(holder, probes[len]) <= room + 0.5;
}

/**
 * The small layout's date bar: the cell left of the buttons takes the leftover width (CSS flex), and each month or date shown in it gets
 * the longest length that fits beside the ‹ › that follow it (ADR-085 §1). While the drop-down calendar is open its title button and
 * steps stand there instead (calendar.js `mountPickerHead`); the title's chevron and gap take room too. A holder that is not shown (the
 * bar's own date then) is fitted when it shows. The chosen length is held at the width of its longest text (its probe), the open
 * calendar's title with its chevron, so ‹ › stay put from date to date (ADR-085 §2).
 * @param {HTMLElement} cell
 */
function fitDateCell(cell) {
  let steps = 0;
  for (const b of cell.querySelectorAll(":scope > .lect-datenav-btn, :scope > .cal-picker-step")) {
    if (!(b instanceof HTMLElement) || !b.getClientRects().length) continue;
    const cs = getComputedStyle(b);
    steps += b.getBoundingClientRect().width + (parseFloat(cs.marginInlineStart) || 0) + (parseFloat(cs.marginInlineEnd) || 0);
  }
  // The cell's exact width: `clientWidth` rounds it down, and at 320px with 24px letters 「12월 28일」 needs that fraction (ADR-062 §4).
  // On today's lectionary CSS keeps the hidden 「오늘」's room beside the cell (ADR-084 §1), so the cell is as wide as on other days.
  const room = cell.getBoundingClientRect().width - steps;
  const fitAll = () => {
    let fits = true;
    // A width held by the last fit (or the last font step) would count as the chevron's room below (`extra`): measure from the natural widths.
    for (const node of cell.querySelectorAll(".fit-text, :scope > .cal-picker-title")) if (node instanceof HTMLElement) node.style.minWidth = "";
    for (const holder of cell.querySelectorAll(".fit-text")) {
      if (!(holder instanceof HTMLElement) || !holder.getClientRects().length) continue;
      const box = holder.closest("button");
      const inBox = !!box && cell.contains(box);
      const extra = inBox && box ? box.getBoundingClientRect().width - holder.getBoundingClientRect().width : 0;
      fits = fitTextIn(holder, room - extra) && fits;
      /** @type {string[]} */
      const probes = JSON.parse(holder.dataset.probes || "[]");
      const longest = probes[Number(holder.dataset.len) || 0];
      if (longest) (inBox && box ? box : holder).style.minWidth = `${Math.ceil(fitProbeWidth(holder, longest) + extra)}px`;
    }
    // The open calendar's head is the year and month buttons (ADR-093 §5): the year shortens to two digits (「27년」) when the pair is wider
    // than the cell; when even that does not fit the font steps down too, or it runs under ‹ ›.
    for (const head of cell.querySelectorAll(":scope > .cal-picker-title")) {
      if (head.querySelector(".fit-text") || !head.getClientRects().length) continue;
      head.classList.remove("is-short");
      if (head.getBoundingClientRect().width > room + 0.5) head.classList.add("is-short");
      if (head.getBoundingClientRect().width > room + 0.5) fits = false;
    }
    return fits;
  };
  if (fitAll()) return;
  // Even the shortest length does not fit (「28일」 on a 320px screen, or at the largest font size under 342px): the title's font steps down as a long
  // chapter title's does (title-shrink-1, -2, 사용자 결정 2026-11-19), and the length is chosen again at the smaller size.
  for (const step of TITLE_SHRINK_STEPS) {
    $title.classList.remove(...TITLE_SHRINK_STEPS);
    $title.classList.add(step);
    if (fitAll()) return;
  }
  // The phone lectionary's row also has the 글자 button (ADR-101 §6). When even the smallest font does not fit (「28일」 at 24px on a 320px
  // screen) the date is not cut: 「오늘」 is hidden and the lengths are chosen again from the full size (사용자 결정 2026-12-23). The month
  // button stays — on a phone it is the only date picker of the screen — and today is a day in its calendar. Viewing today, 「오늘」 is
  // hidden anyway (ADR-084 §1); the row is fitted the same, so it looks the same on every day.
  const today = $title.querySelector(":scope > .lect-bar-end:has(> .title-type-btn) > .lect-today");
  if (today instanceof HTMLElement && !$title.classList.contains(TITLE_NO_TODAY)) {
    const focused = today.contains(document.activeElement);
    $title.classList.remove(...TITLE_SHRINK_STEPS);
    $title.classList.add(TITLE_NO_TODAY);
    if (focused) /** @type {HTMLElement | null} */ ($title.querySelector(".cal-picker-trigger"))?.focus({ preventScroll: true });
    fitDateCell(cell);
    return;
  }
  // Then the share button goes too (ADR-116 §1), as on the chapter screen.
  if (hideShareButton()) fitDateCell(cell);
}

/**
 * The width a hidden 「오늘」 of today's lectionary (ADR-084 §1, CSS `span.lect-today`) would take in the large layout's right-hand cell, its
 * gap included. `fitTopBar` counts it, so the middle keeps its room and the date its length when the day changes and 「오늘」 shows or
 * hides. (The phone row keeps that room in CSS, `.lect-bar-title`'s end margin.) 「오늘」 is `--touch-target` wide with no inline margin
 * (style.css `.lect-today`); change both together. 0 where 「오늘」 would not show either (`title-no-today`, the narrowest phone row).
 */
function hiddenTodayWidth() {
  const slot = $title.querySelector(":scope > .lect-bar-end > span.lect-today");
  if (!(slot instanceof HTMLElement) || $title.classList.contains(TITLE_NO_TODAY) || !slot.parentElement) return 0;
  const root = getComputedStyle(document.documentElement);
  const target = parseFloat(root.getPropertyValue("--touch-target")) || 44;
  const gap = parseFloat(getComputedStyle(slot.parentElement).columnGap) || 0;
  return target + gap;
}

/**
 * Set the large layout's date row to one length, its date cell as wide as that length's longest date — on the calendar as well, so ‹ › stand
 * where they stand on the lectionary. In a narrow window (under 800px at the default font size) the lectionary, with more buttons, takes a
 * shorter length than the calendar, and ‹ › differ there.
 * @param {HTMLElement} holder @param {number} len
 */
function setDateRowLength(holder, len) {
  holder.dataset.len = String(len);
  /** @type {string[]} */
  const probes = JSON.parse(holder.dataset.widthProbes || "[]");
  const cell = holder.closest(".lect-date");
  if (cell instanceof HTMLElement && probes[len]) cell.style.minWidth = `${Math.ceil(fitProbeWidth(holder, probes[len]))}px`;
}

/** The chapter picker button's one-line width, its chevron included. @param {HTMLElement} picker */
function pickerNaturalWidth(picker) {
  const prev = picker.style.cssText;
  picker.style.whiteSpace = "nowrap";
  picker.style.display = "inline-block";
  picker.style.width = "max-content";
  // The phone's chapter title is a flex item that shrinks to make room for the ‹ › beside it (ADR-099 §1): measure it unshrunk.
  picker.style.flexShrink = "0";
  const width = picker.offsetWidth;
  picker.style.cssText = prev;
  return width;
}

/** The title row's ends (ADR-097 §2): what stands at its left and right edges, out of the middle's flow. */
const TITLE_START_BASE = [".title-back-btn", ".title-start"];
const TITLE_END_BASE = [".title-type-btn", ".title-bookmark-btn", ".title-share-btn", ".title-actions", ".lect-bar-end", ".bm-select-allbtn", ".title-end"];
/**
 * The title row's two ends. A panel placed on the left takes its opening button to the left end (ADR-104 §5,
 * `appOverlay.dockButtons`). @param {"start" | "end"} end @returns {string}
 */
function titleEndSelector(end) {
  const left = window.appOverlay?.dockButtons?.("left") ?? [];
  // The headphone button (`.title-start`) stands at the right end while the PC's player is docked there (#1158).
  const headRight = document.documentElement.classList.contains("player-dock-right");
  const list = end === "start" ? [...TITLE_START_BASE.filter((s) => !(headRight && s === ".title-start")), ...left]
    : [...TITLE_END_BASE.filter((s) => !left.includes(s)), ...(headRight ? [".title-start"] : [])];
  return `:scope > :is(${list.join(", ")})`;
}

/**
 * Fit the large layout's top bar and title row (ADR-097 §1, §2, ADR-043 §8).
 * - Top bar: the tabs, the centred search field and the right end share one row; when the tabs do not fit in their side
 *   (the larger font sizes), the bar gets tighter (`.tight` — the tabs keep only their icons and the field narrows).
 * - Title row: its two ends stand at its edges, and the middle is kept clear of the wider one on both sides
 *   (`--title-side`), so it sits at the window's centre. When the middle does not fit, the title takes its short form
 *   (`.compact` — the short book name; the calendar's month and the lectionary's date step through their lengths, ADR-062
 *   §4). A title with no short form that still does not fit is cut with an ellipsis by CSS.
 * Measured from the laid-out bar, so every button, gap and margin is counted as drawn.
 * @param {HTMLElement} bar  #app-header @param {CSSStyleDeclaration} barStyle
 */
function fitTopBar(bar, barStyle) {
  const widthOf = (/** @type {string} */ id) => document.getElementById(id)?.getBoundingClientRect().width ?? 0;
  const gap = parseFloat(barStyle.columnGap) || 0;
  // The top bar: each side cell gets half of what the search field leaves.
  bar.classList.remove("tight");
  const side = () => (bar.clientWidth - widthOf("search-bar")) / 2 - gap;
  if (Math.max(widthOf("header-start"), widthOf("header-end")) > side() + 0.5) bar.classList.add("tight");
  syncTabTitles(bar);
  $title.classList.remove("compact");
  // The home and the book list have no title row (ADR-097 §2): their heading is only for screen readers, not fitted.
  const rootClasses = document.documentElement.classList;
  if (rootClasses.contains("home-view") || rootClasses.contains("book-list-view")) return;
  // The title row's ends, at their drawn widths.
  // An end may hold more than one control (the 글자 and the bookmark list buttons, ADR-101 §6): what they take is from
  // the farthest one's inner edge to the nearest one's outer edge.
  const rowBox = $title.getBoundingClientRect();
  const endWidth = (/** @type {string} */ sel, /** @type {boolean} */ atEnd) => {
    let far = 0;
    let near = Infinity;
    for (const n of $title.querySelectorAll(sel)) {
      const r = n.getBoundingClientRect();
      if (!r.width) continue;
      far = Math.max(far, atEnd ? rowBox.right - r.left : r.right - rowBox.left);
      near = Math.min(near, atEnd ? rowBox.right - r.right : r.left - rowBox.left);
    }
    return far ? far - near : 0;
  };
  // A hidden 「오늘」 (ADR-084 §1) is counted as drawn, so the middle keeps its room and length on every day.
  const TITLE_START = titleEndSelector("start");
  const TITLE_END = titleEndSelector("end");
  const titleSide = Math.max(endWidth(TITLE_START, false), endWidth(TITLE_END, true) + hiddenTodayWidth());
  const sideGap = titleSide ? parseFloat(getComputedStyle(document.documentElement).fontSize) * 0.5 : 0;
  $title.style.setProperty("--title-side", `${Math.ceil(titleSide + sideGap)}px`);
  const titleStyle = getComputedStyle($title);
  const inner = $title.clientWidth - (parseFloat(titleStyle.paddingLeft) || 0) - (parseFloat(titleStyle.paddingRight) || 0);
  // The middle's own width, whether or not it has been squeezed below it. scrollWidth is that for a line of text; the
  // date row is a centred flex row, which overflows to both sides while scrollWidth counts only the end side — so its
  // width is taken from its first and last cells. The ends stand out of the flow and are not counted.
  const middle = () => Array.from($title.children).filter((c) =>
    !c.matches(`${TITLE_START.replace(":scope > ", "")}, ${TITLE_END.replace(":scope > ", "")}`) && c.getBoundingClientRect().width > 0);
  const contentWidth = () => {
    const cells = middle();
    const span = cells.length
      ? cells[cells.length - 1].getBoundingClientRect().right - cells[0].getBoundingClientRect().left : 0;
    const text = Array.from($title.childNodes).some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? "").trim());
    return text ? Math.max($title.scrollWidth - (parseFloat(titleStyle.paddingLeft) || 0) - (parseFloat(titleStyle.paddingRight) || 0), span) : span;
  };
  const fits = () => contentWidth() <= inner + 0.5;
  const dateText = $title.querySelector(".lect-date .fit-text");
  if (dateText instanceof HTMLElement) {
    const lengths = dateText.querySelectorAll(":scope > .fit-len").length;
    for (let len = 0; len < lengths; len++) {
      setDateRowLength(dateText, len);
      if (fits()) break;
    }
  } else if (!fits()) {
    $title.classList.add("compact");
    // Not even the short name fits (a 700px window at the largest font size): the share button gives up its place, as on a phone (ADR-116 §5)
    if (!fits() && hideShareButton()) fitTopBar(bar, barStyle);
  }
}

/** A tab whose label is hidden shows its name on hover; one whose label is visible needs no second copy of it. @param {HTMLElement} bar */
function syncTabTitles(bar) {
  for (const tab of bar.querySelectorAll(".header-nav-link")) {
    const label = tab.querySelector(".header-nav-label");
    if (!label) continue;
    if (label.getBoundingClientRect().width <= 1) tab.setAttribute("title", label.textContent ?? "");
    else tab.removeAttribute("title");
  }
}
// ── END BOOK_LIST_LINK ──

// ── BEGIN SCROLL_ELEVATION ──
// ADR-025: toggle `.scrolled` on #sticky-group based on whether the
// zero-height #scroll-sentinel at the top of <body> is in the viewport.
// IntersectionObserver fires only on visibility flips (cheaper than a
// scroll listener + throttle) and route() resets to scroll-top, which
// naturally puts the sentinel back in view → `.scrolled` clears on its own.
function initScrollElevation() {
  const sentinel = document.getElementById("scroll-sentinel");
  const stickyGroup = _$("sticky-group");
  if (!sentinel || typeof IntersectionObserver === "undefined") return;
  const obs = new IntersectionObserver(([entry]) => {
    stickyGroup.classList.toggle("scrolled", !entry.isIntersecting);
  });
  obs.observe(sentinel);
}
// ── END SCROLL_ELEVATION ──


// ── Views ──
// Routing (parsePath / route / navigate + listeners + scroll tracker) moved to
// routing.js (ADR-034 PR5a); the Audio Player to audio-player.js (PR1, still
// imported above for renderChapter / renderPrologue). This module owns the view
// renderers + render helpers; route() imports the entry points it dispatches to.

// The unified book-list page. The list's own address (/bible) and the per-division routes
// (/old_testament · /deuterocanon · /new_testament) all render here, differing
// only by which tab is active — replacing the former separate landing +
// division pages. `activeDivision` falls back to the first tab when missing (/bible) or
// invalid (e.g. /deuterocanon while in vulgate mode, which the router also
// redirects to /old_testament).
// When the reading-view home button sends us back to the book list, it stashes
// the book we were reading here so renderBookList can move focus onto its list
// item (keyboard users land in context instead of at the top). One-shot: it is
// cleared the moment it is consumed, so a plain tab/back navigation to the list
// never inherits a stale focus target.
/** @type {string | null} */
let _pendingBookFocus = null;

/** 성서 목록의 제목(사용자 결정 2026-12-24, ADR-099 §5). 탭의 이름 「성서」와 실패 화면의 링크 「성서 목록」은 따로다. */
const BOOK_LIST_TITLE = "성서 & 성시";

/** @param {string} bookId */
function setPendingBookFocus(bookId) {
  _pendingBookFocus = bookId;
}

/**
 * 성서 목록의 머리를 그린다. 제목 「성서 & 성시」(ADR-099 §5)를 두고 오디오 바는 내린다. 성서 목록과, 책을 모르는 성서 화면의
 * 실패 화면이 같이 쓴다(ADR-024 §6).
 */
function commitBookListTitle() {
  setTitle(BOOK_LIST_TITLE);
  // 북마크 목록 단추는 성서 탭의 모든 화면에 둔다(ADR-096 §5). 큰 화면의 성서 목록에는 제목 줄이 없어 상단 바의 프로필 단추 왼쪽에 둔다
  // (ADR-097 §2). 두 자리에 하나씩 그리고, 보이지 않는 쪽은 CSS가 감춘다(창의 크기가 바뀌어도 다시 그리지 않는다). 라우터가 화면을 옮길 때
  // 상단 바의 것과 `book-list-view`를 거둔다(routing.js)
  $title.appendChild(buildBookmarkHeaderBtn());
  document.getElementById("header-list-slot")?.replaceChildren(buildBookmarkHeaderBtn());
  // 북마크 패널을 왼쪽에 두면 상단 바 왼쪽 칸(주 내비게이션 뒤)의 것이 보인다(ADR-104 §5). CSS가 둘 가운데 하나를 감춘다
  document.getElementById("header-list-slot-start")?.replaceChildren(buildBookmarkHeaderBtn());
  document.documentElement.classList.add("book-list-view");
  hideAudioBar();
}

/** 그린 성서 목록의 구분. 레이아웃이 바뀌면 그 구분으로 다시 그린다(아래). @type {string | null} */
let _bookListActive = null;

/**
 * 성서 목록(ADR-024, ADR-099 §5). 휴대폰은 탭으로 고른 구분의 묶음만 그리고, 큰 화면은 탭 없이 모든 구분의 묶음을 그린다. 작은 화면과 큰 화면의
 * 경계를 넘으면 다시 그린다. 책은 줄이다(`buildBookListItem`). 「성시」 묶음은 전례시편 한 줄과 송가 열셋의 이름이다. 큰 화면은 두 목록을
 * 한 격자에 놓는다(style.css).
 * @param {BooksData} books @param {string | null} activeDivision  `null`은 대표 주소 `/bible`이고 첫 구분이다
 */
function renderBookList(books, activeDivision) {
  const order = listTabOrder();
  const active = activeDivision !== null && order.includes(activeDivision) ? activeDivision : order[0];
  _bookListActive = active;
  const large = window.matchMedia(LARGE_LAYOUT_QUERY).matches;

  commitBookListTitle();
  clearNode($app);

  // Tabs live in the sticky group so they stay pinned below the header. route()
  // clears this slot on every navigation, noting first where the underline was (`holdDivisionUnderline`); a redraw
  // without a route (a setting changed) still finds the old row here.
  const underlineFrom = tabUnderlineSpot($divisionTabsSlot) ?? _divisionUnderlineFrom;
  _divisionUnderlineFrom = null;
  clearNode($divisionTabsSlot);
  const tabRow = buildDivisionTabs(active);
  $divisionTabsSlot.appendChild(tabRow);
  slideTabUnderline(tabRow.querySelector(".top-tab.is-active"), underlineFrom);

  const panel = el("div", { className: "division-panel" });
  const reading = window.syncStoreV2?.loadReading() ?? {};
  const lastRead = loadReadingPosition();
  for (const div of order) {
    if (!large && div !== active) continue;
    const list = books.filter((b) => effectiveDivision(b) === div);
    if (!list.length) continue;
    const label = listTabLabel(div) ?? div;
    const headId = `book-group-${div}`;
    const group = el("section", {
      className: div === active ? "book-group is-active" : "book-group", "data-div": div, "aria-labelledby": headId,
    });
    // 성시의 수는 송가의 수다(이슈 #1087의 그림 「전례시편과 성무일과 송가 13」)
    const songs = list.reduce((n, b) => n + (Object.keys(b.titles ?? {}).length ? b.chapter_count : 0), 0);
    // 외경이 구약에 들어 있으면 권수 뒤 괄호에 그 권수를 적어 한 줄이다(「구약 46권 (외경 7권 포함)」, ADR-099 §5, 사용자 결정 2026-12-24).
    // 머리는 제목이라 화면 읽기 프로그램도 이 한 줄을 한 번 읽는다
    const deutero = list.filter((b) => b.division === "deuterocanon" && div !== "deuterocanon").length;
    const count = div === LIST_LITURGICAL ? `전례시편과 성무일과 송가${songs ? ` ${songs}` : ""}`
      : `${list.length}권${deutero ? ` (외경 ${deutero}권 포함)` : ""}`;
    group.appendChild(el("h2", { className: "book-group-head", id: headId },
      el("span", { className: "book-group-name" }, label), " ", el("span", { className: "book-group-count" }, count)));
    // Every division is one flat list — OT is no longer split into 오경/역사서/etc. 「성시」도 한 목록이다: 전례시편이 첫 칸이고 이어서
    // 이름이 있는 장(송가, ADR-047 §2)마다 한 칸이다(ADR-099 §5, 휴대폰은 사용자 결정 2026-12-24). 이름이 있는 장의 책을 뒤에 둔다
    const named = (/** @type {BookEntry} */ b) => Object.keys(b.titles ?? {}).length > 0;
    const ul = el("ul", { className: "book-list", role: "list" });
    group.appendChild(ul);
    for (const b of [...list.filter((b) => !named(b)), ...list.filter(named)]) {
      if (!named(b)) {
        ul.appendChild(buildBookListItem(b, reading, lastRead));
        continue;
      }
      // 송가는 목록에 보이는 차례다(성모 마리아 송가가 맨 앞, ADR-047 §6)
      for (const ch of chapterOrder(b)) {
        ul.appendChild(el("li", null, el("a", { className: "book-row", href: `/${b.id}/${ch}`, "data-book-id": b.id },
          el("span", { className: "book-row-main" }, el("span", { className: "book-row-name" }, chapterLabel(b, ch))))));
      }
    }
    panel.appendChild(group);
  }
  $app.appendChild(panel);
  observeBookListsIn($app);
  focusPendingBook();
}

// 성서 목록이 열린 채 작은 화면과 큰 화면의 경계를 넘으면 그 구분으로 다시 그린다. 스크롤은 맨 위다.
if (typeof window.matchMedia === "function") {
  window.matchMedia(LARGE_LAYOUT_QUERY).addEventListener("change", () => {
    const books = getBooksCache();
    // 성서 목록의 주소일 때만이다. 큰 화면의 설정과 프로필 편집도 성서 목록을 그리지만 그 화면은 라우터가 레이아웃에 맞춰 다시 그린다
    if (books && _bookListActive && window.parsePath?.().view === "division" && $app.querySelector(":scope > .division-panel")) {
      renderBookList(books, _bookListActive);
    }
  });
}

// Consume a pending "focus the book I was just reading" request left by the
// reading-view home button. We only act when the book is in the division that
// is actually rendered (the home button targets the book's own division, so it
// will be); scrollIntoView keeps it clear of the sticky header.
function focusPendingBook() {
  const id = _pendingBookFocus;
  _pendingBookFocus = null;
  if (!id) return;
  const target = /** @type {HTMLAnchorElement | null} */ (
    $app.querySelector(`.book-list a[data-book-id="${CSS.escape(id)}"]`)
  );
  if (!target) return;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: "center" });
  // Programmatic focus() does not trigger :focus-visible (the browser reserves
  // that pseudo-class for keyboard/AT focus), so the card would carry DOM focus
  // with no visible highlight. Add an explicit one-shot marker class so the book
  // we were just reading is unmistakably highlighted on the list. It clears on
  // the first user interaction (pointer/key) — at which point :focus-visible
  // takes over for keyboard users — and is gone anyway on the next render.
  target.classList.add("is-last-read");
  const clear = () => {
    target.classList.remove("is-last-read");
    document.removeEventListener("pointerdown", clear, true);
    document.removeEventListener("keydown", clear, true);
  };
  document.addEventListener("pointerdown", clear, true);
  document.addEventListener("keydown", clear, true);
}

// `clearReadingPosition` was extracted to js/app/storage.js (ADR-018 Phase 2).

/**
 * 장 목록의 머리를 그린다. 책 이름, 성서 목록 집 단추, 북마크 단추, 설정 단추를 두고 오디오 바는 내린다. 장 목록과 그 책의 실패
 * 화면이 같이 쓴다(ADR-024 §6).
 * @param {BookEntry} book
 */
function commitBookTitle(book) {
  setTitle(book.name_ko, NT_MOBILE_NAME[book.id]);
  $title.appendChild(buildBookmarkHeaderBtn(book.id, null));
  hideAudioBar();
}

/** @param {BookEntry} book @param {BooksData} books */
function renderChapterList(book, books) {
  commitBookTitle(book);
  clearNode($app);

  const grid = el("div", { className: "chapter-grid" });

  if (book.has_prologue) {
    grid.appendChild(
      el("a", { className: "prologue-link", href: `/${book.id}/prologue` }, "머리말")
    );
  }

  // 송가는 숫자 격자 대신 송가 이름의 목록이다(ADR-047 §2). 고르기 목록(setTitleWithChapterPicker)과 같은 조건이다.
  if (Object.keys(book.titles ?? {}).length > 0) grid.classList.add("chapter-names");
  for (const i of chapterOrder(book)) {
    const title = chapterTitle(book, i);
    grid.appendChild(
      title
        ? el("a", { href: `/${book.id}/${i}` }, title)
        : el("a", { href: `/${book.id}/${i}`, "aria-label": chapterLabel(book, i) }, String(i))
    );
  }

  $app.appendChild(grid);
}

// ── BEGIN VERSE_NUMBER ──
// Exercised by tests/unit/views.test.js. Pure: derives the displayed and the
// spoken verse label/number from a verse object — no DOM, no global state.

// `mark` writes a data half verse's part letter — as is for `data-vref` (「8a」, the letter of the address and stored
// grammar), the printed letter for the verse number on screen (「8ㄱ」 — formatVerseNumber).
/** @param {BibleVerse} v @param {(part: string) => string} [mark] @returns {string} */
function formatVerseLabel(v, mark = (part) => part) {
  let label = String(v.number);
  if (v.part) label += mark(v.part);
  if (v.range_end) label += `-${v.range_end}`;
  return label;
}

// Display string for the verse-number marker (rendered via CSS ::before).
// LXX-only verses ([_N]) show the LXX number in parens; dual-numbered verses
// ([N_M]) append the LXX number in parens; cross-chapter refs prefix the
// original chapter number; a data half verse shows the printed letter (「8ㄱ」 — 사용자 결정 2026-10-22).
/** @param {BibleVerse} v @returns {string} */
function formatVerseNumber(v) {
  const label = formatVerseLabel(v, halfVerseMark);
  if (v.lxx_only) return `(${label})`;
  let dataV = v.chapter_ref ? `${v.chapter_ref}:${label}` : label;
  if (v.alt_ref != null) dataV += `(${v.alt_ref})`;
  return dataV;
}

// What a screen reader says when a verse is tapped (renderChapter): the verse that formatVerseNumber shows, in words.
// The number on screen is aria-hidden, so this is the only way such a user hears it (docs/topics/routing.md 「확정
// 사실」). Built like formatVerseNumber so the two name the same verse; the number alone named another verse of the
// same chapter (known-issues §17.1).
// 사용자 결정 2026-11-07: 쌍점과 괄호를 뜻으로 읽는다. 옮겨 실린 절은 「41장 6절」, 그리스어 추가 본문은 「그리스어 추가
// 본문 24절」, 다니 3장의 히브리 본문은 「24절, 그리스어 번호 91」, 에스델 추가 본문은 「17절 추가 본문 1」이다. 그 밖의
// 절은 화면의 번호에 「절」을 붙인다. 줄 글자 없이 「3절」이고(「3a절」이 아니다), 데이터의 반쪽 절은 화면의 번호처럼
// 「8ㄱ절」이다(사용자 결정 2026-10-22).
// `alt_ref` is the Greek (LXX) number in both books that have it (data ADR-003, pattern 4), but it marks two kinds of
// verse: 다니 3:24-33 are Hebrew verses whose Greek numbers are 91-100, while an Esther `alt_ref` verse is a Greek
// addition set at the Hebrew verse whose number it carries (4:17 and 4:17(1)-(30) are 31 verses). The data writes both
// as [N_M] and has no field that tells them apart, so the book does. Any other book reads as Daniel does, the meaning
// data ADR-003 gives `alt_ref`.
/** @param {BibleVerse} v @param {string} bookId @returns {string} */
function spokenVerseNumber(v, bookId) {
  const label = formatVerseLabel(v, halfVerseMark);
  if (v.lxx_only) return `그리스어 추가 본문 ${label}절`;
  const verse = v.chapter_ref ? `${v.chapter_ref}장 ${label}절` : `${label}절`;
  if (v.alt_ref == null) return verse;
  return bookId === "esth" ? `${verse} 추가 본문 ${v.alt_ref}` : `${verse}, 그리스어 번호 ${v.alt_ref}`;
}
// 괄호 번호가 있는 장(`has_dual_numbering`)의 본문 위 안내. 괄호 번호는 두 책 모두 70인역 그리스어 사본의 절 번호다.
// 에스델에서는 괄호가 붙은 절이 추가 본문이라는 것도 밝혀, 절을 누를 때의 안내(「17절 추가 본문 1」)와 같은 낱말을
// 쓴다(사용자 결정 2026-11-07, 데이터 저장소 ADR-003 패턴 4). The book tells the two apart, as in spokenVerseNumber.
/** @param {string} bookId @returns {string} */
function dualNumberingNote(bookId) {
  return bookId === "esth"
    ? "※ 괄호 안 번호는 70인역 그리스어 사본에 있는 추가 본문의 절 번호입니다."
    : "※ 괄호 안 번호는 70인역 그리스어 사본의 절 번호입니다.";
}
// The element a verse deep-link should scroll to. The exact id wins; otherwise
// the first rendered span whose number matches. The fallback is what makes
// `/dan/3/24`, `/job/27/24`, `/hos/14/14` work: those verses render under an
// instance-qualified id (`v24_lxx`, `v24_c26`) because the number alone does not
// identify them, so `getElementById("v24")` finds nothing.
/**
 * @param {Document | Element} root
 * @param {number | string} n
 * @returns {Element | null}
 */
function findVerseAnchor(root, n) {
  const exact = /** @type {Document} */ (root).getElementById
    ? /** @type {Document} */ (root).getElementById(`v${n}`)
    : root.querySelector(`[id="v${n}"]`);
  if (exact) return exact;
  for (const span of root.querySelectorAll(".verse[data-vref]")) {
    if (parseInt(span.getAttribute("data-vref") ?? "", 10) === Number(n)) return span;
  }
  return null;
}
// ── END VERSE_NUMBER ──

// ── BEGIN VERSE_SELECTION ──
// Exercised by tests/unit/views.test.js. DOM-pure: reads classList +
// data-vkey from a passed article node, no global state, no event bindings.
//
// Selection is keyed by `data-vkey` — "<instance key>/<data-vref>" (appendVerses), one per span — because `data-vref`
// repeats wherever two verses share a number (다니 3 의 그리스어 (24) 와 히브리 24, 이사 40 의 41:6 과 40:6).

// The unit a span belongs to, for grouping its lines: the instance key before "/" (verse-spec.js verseInstanceKey)
// less its ¶ mark — a ¶ clause (전례시편) carries on the verse whose number it inherits. A data half verse keeps its
// part letter: 이사 7 의 8a 와 8b 는 9a 를 사이에 두고 따로 실리고 인쇄본도 「8ㄱ」 「8ㄴ」으로 따로 적으므로, 따로 고른다
// (사용자 결정 2026-10-22 — 둘을 한 단위로 묶었을 때는 나훔 1:2ㄱ 까지의 범위가 9절 뒤의 2ㄴ 까지 늘어났다).
/** @param {string} key @returns {string} */
function _verseOfKey(key) {
  const slash = key.indexOf("/");
  return (slash === -1 ? key : key.slice(0, slash)).replace(/_v(?=$|[_~])/, "");
}

// The selection unit is a whole verse: tapping any line of a multi-line verse — poetry, prose, or both — selects or
// deselects every line of it (사용자 결정 2026-10-22). The lines of a prose verse are mostly a screen artifact — a cite
// chip's place splits it (258 of the 380 prose-only multi-line verses), 마태 10:35 mid-sentence — and a line letter
// (「35b」) is not a printed citation. Until then only pure-poetry verses were one unit (#122, 2026-05-12). Desktop drag
// copy still takes any lines.
//
// Returns the array of data-vkey values that should be toggled together with `key`, in document order.
/**
 * @param {ParentNode | null | undefined} article
 * @param {string} key
 * @returns {string[]}
 */
function _verseSelectionUnit(article, key) {
  if (!article) return [key];
  const verse = _verseOfKey(key);
  const unit = [...article.querySelectorAll(".verse[data-vkey]")]
    .map((v) => v.getAttribute("data-vkey") ?? "")
    .filter((k) => _verseOfKey(k) === verse);
  return unit.length ? unit : [key];
}

// Inclusive list of data-vkey strings spanning anchor→target (in either
// direction) given the document-order array `allKeys`. Used by anchored range
// selection (desktop Shift+click, mobile hold-and-tap). Each endpoint is
// expanded to its whole verse via `unitFn` so a range edge that lands on one
// line of a multi-line verse still pulls in the rest.
/**
 * @param {string[]} allKeys
 * @param {string} anchorKey
 * @param {string} targetKey
 * @param {(key: string) => string[]} [unitFn]
 * @returns {string[]}
 */
function _verseRangeKeys(allKeys, anchorKey, targetKey, unitFn) {
  const ai = allKeys.indexOf(anchorKey);
  const ti = allKeys.indexOf(targetKey);
  if (ai === -1 || ti === -1) return [];
  let lo = ai <= ti ? ai : ti;
  let hi = ai <= ti ? ti : ai;
  if (unitFn) {
    const loUnit = unitFn(allKeys[lo]);
    if (loUnit.length > 1) {
      const f = allKeys.indexOf(loUnit[0]);
      if (f !== -1 && f < lo) lo = f;
    }
    const hiUnit = unitFn(allKeys[hi]);
    if (hiUnit.length > 1) {
      const l = allKeys.indexOf(hiUnit[hiUnit.length - 1]);
      if (l !== -1 && l > hi) hi = l;
    }
  }
  return allKeys.slice(lo, hi + 1);
}
// ── END VERSE_SELECTION ──

// ── BEGIN PIECE_SPACE ──
// The chapter view draws a verse as several pieces (around a `<cite>`, one per line of a poem). Each piece
// is its own inline element, so a space after it keeps the words apart. These pieces get none:
//   - a prose cite piece that the next piece of the same verse continues (citePieceSpace "glue");
//   - a piece of punctuation only — it glues to the next piece in Korean prose (a stray opening quote split
//     off when a cite begins mid-quote: `“<cite>…</cite>`);
//   - a piece that ends with an opening quote — the quoted text sits against it (`“너로`, not `“ 너로`).
// The search index joins a verse's pieces the same way (common-bible-data src/search_indexer.py segments_text).
const PIECE_PUNCT_ONLY_RE = /^[\s'"“”‘’«»‹›()…,.;:!?¶·]+$/;

/**
 * The text drawn after a piece: one space, or "" where the next piece must sit against it.
 * @param {string} text  the piece, without its leading ¶
 * @param {boolean} [noTrailingSpace]  the caller places the gap itself (citePieceSpace)
 * @returns {string}
 */
function pieceTrailingSpace(text, noTrailingSpace) {
  if (noTrailingSpace || PIECE_PUNCT_ONLY_RE.test(text) || /[“‘]$/.test(text)) return "";
  return " ";
}

/**
 * Where the space after a prose cite piece (the last line of a `<cite>` segment) goes. The answer does not hang on
 * whether a chip is drawn there, because a chip can be hidden (setting 「인용·주석 표시」 off) or dropped from a copy,
 * and the gap must stay right without it.
 *   - "glue": the next prose piece of the same verse continues it, chip or not. The data keeps a leading space where
 *     the source had one; otherwise a closing quote, punctuation or a particle follows (`받으리라.”는`, `말라는`).
 *     Count 2026-11-09: 183 closing marks, 29 leading spaces, 14 particles.
 *   - "after-chip": a chip follows and nothing in the verse continues the piece on its line (the verse ends, or a
 *     paragraph or poem starts) — the space goes after the chip, so hiding or dropping the chip leaves
 *     `없었습니다. 그분은`, not `없었습니다.그분은` (79 verse ends, 2026-11-09).
 *   - "normal": no chip and nothing continues — the usual space after a piece (pieceTrailingSpace).
 * Poetry pieces are lines of their own and are always "normal".
 * @param {{ type?: string, cite?: string | null }} seg
 * @param {{ type?: string, paragraph_break?: boolean } | undefined} next  the next segment of the same verse
 * @param {boolean} chipShows  a chip is drawn right after this segment
 * @returns {"glue" | "after-chip" | "normal"}
 */
function citePieceSpace(seg, next, chipShows) {
  if (!seg.cite || seg.type === "poetry") return "normal";
  if (next && next.type === "prose" && !next.paragraph_break) return "glue";
  return chipShows ? "after-chip" : "normal";
}

/**
 * A verse's text on one line, its pieces joined with the spaces appendVerses draws between them and without the ¶ — the
 * home's bookmark line (home.js).
 * @param {ReadonlyArray<{ type?: string, text?: string, cite?: string | null, paragraph_break?: boolean }>} segs
 * @returns {string}
 */
function verseText(segs) {
  let out = "";
  segs.forEach((seg, i) => {
    const lines = (seg.text ?? "").split("\n").filter((line) => line !== "").map((line) => line.replace(/^¶\s*/, ""));
    lines.forEach((line, li) => {
      out += line + pieceTrailingSpace(line, li === lines.length - 1 && citePieceSpace(seg, segs[i + 1], false) === "glue");
    });
  });
  return out.replace(/¶/g, "").replace(/\s+/g, " ").trim();   // a ¶ inside a piece too (2역대 10:16)
}
// ── END PIECE_SPACE ──

/**
 * The ◯ that closes a cantor's half-line (ADR-039 계응), as drawn by the psalm and the lectionary's 영광송.
 * The U+2060 word joiner in front was meant to keep ◯ on the line of the word right before it where no space comes
 * between (영광송): a poetry line breaks only at spaces (ADR-053 §2). Since ◯ is drawn as an inline-block circle
 * (css/style.css .responsory-mark, 2026-11-30) the joiner sits inside that atomic box and no longer joins it to the
 * letter before, so the box that does not wrap (helpers.js holdResponsoryMarks) is what keeps the two together.
 * The psalm's space before ◯ is made a no-break space where the mark is drawn (appendVerses), which still forbids a
 * break before the box. Copies drop U+2060 (verse-spec.js serializeVerseRange, lectionary.js gloriaCopyText).
 */
const RESPONSORY_MARK = "\u2060◯";

/**
 * The drawing options appendVerses and appendVersesWithAids share: address highlights, DOM ids.
 * @typedef {{ hlQuery?: string|null, hlVerse?: number|null, hlVerseEnd?: number|null, hlSegments?: Array<{start:number,end:number,part?:string}>|null, instanceKeys?: ReadonlyArray<string>|null, idPrefix?: string }} VerseDrawOptions
 */

// Render a list of verses into `article` as inline verse spans + inter-verse
// break markers + cite chips. Extracted from renderChapter so the bookmark
// reading view (ADR-035) can render verse subsets through the same logic. Does
// NOT wrap note anchors or run highlight-join post-processing. A full reading
// surface (chapter view, lectionary) draws through appendVersesWithAids, which
// adds the parallel ※ markers and note anchors in one fixed order.
/**
 * `quoted`: the verses are shown over another screen (the cite sheet), so they carry no DOM id and none of the `data-*` keys
 * by which the page finds its own verses (the reading position, verse selection, copy).
 * `cited`: the verses to highlight, as the objects themselves — two verses of a chapter may share a number (`chapter_ref`).
 * @param {HTMLElement} article
 * @param {ReadonlyArray<BibleVerse>} verses
 * @param {VerseDrawOptions & { parallels?: ChapterParallel[]|null, chapter?: number, hideCites?: boolean, quoted?: boolean, cited?: ReadonlySet<BibleVerse>|null }} [opts]
 * @returns {HTMLElement[][]} each verse's lines, in the order of `verses`
 */
function appendVerses(article, verses, opts = {}) {
  // `chapter` has no null default: findParallelsStartingAt skips its chapter guard only for `undefined` — a null
  // would fail every range's chapter check and drop all ※ markers (no caller passes parallels without a chapter today).
  const { hlQuery = null, hlVerse = null, hlVerseEnd = null, hlSegments = null, parallels = null, chapter, hideCites = false, instanceKeys: keysOverride = null, idPrefix = "", quoted = false, cited = null } = opts;
  /** @type {HTMLElement[][]} */
  const linesOf = [];
  let isFirst = true;
  let prevVerseEndType = null;
  // Several verses in one chapter can share a number (전례시편의 ¶ 구절, 에스델
  // 추가 본문) — DOM ids must come from the instance identity, not the number.
  // The `~N` ordinal in that identity depends on which verses precede it, so
  // subset callers (bookmark reading view) pass keys sliced from the FULL
  // chapter list; recomputing from the excerpt could drift the ordinal on a
  // duplicate-marker chapter.
  // A malformed override (length mismatch) falls back to recomputing — a
  // drifted ordinal id is better than a mid-render crash on undefined.
  const instanceKeys = (keysOverride && keysOverride.length === verses.length)
    ? keysOverride
    : (window.verseInstanceKeys
      ? window.verseInstanceKeys(verses)
      : verses.map((v) => String(v.number)));
  // ADR-039 부(部): 원문이 나눈 편에서 봉독 토막의 첫 절 앞에 "(N)" 소제목.
  let prevSection = null;

  // ADR-022: precompute which (verse, segment) cite chips actually render
  // (dedup of consecutive same-cite groups; only LAST in group renders).
  // `hideCites` (ADR-035 bookmark reading view) suppresses inline cite chips for
  // a clean reading surface — an empty set means no position ever shows a chip.
  const _citeShowAt = (!hideCites && window.appCitations)
    ? window.appCitations._computeCiteShowPositions(verses)
    : new Set();

  for (let vIdx = 0; vIdx < verses.length; vIdx++) {
    const v = verses[vIdx];
    const segs = v.segments || [{ type: "prose", text: v.text || "" }];
    /** @type {HTMLElement[]} */
    const verseLines = [];
    linesOf.push(verseLines);

    // Inter-verse break
    // hemistich-break (no gap): only when both prev and current are poetry (stanza continuation)
    // paragraph-break (gap): prose→poetry transition, or ¶ marker
    const startsWithPoetry = segs[0]?.type === "poetry";
    if (!isFirst) {
      if (v.stanza_break) {
        article.appendChild(el("span", { className: "stanza-break", role: "presentation" }));
      } else if (startsWithPoetry && prevVerseEndType === "poetry") {
        article.appendChild(el("span", { className: "hemistich-break", role: "presentation" }));
      } else if (startsWithPoetry || segs[0]?.paragraph_break) {
        article.appendChild(el("span", { className: "paragraph-break", role: "presentation" }));
      }
    }

    // ADR-027 (개정 2026-05-31): section-level parallel-passage anchor(s) —
    // render a ※ marker right before the verse whose number matches a
    // parallel's range start. Plural — range 중첩 허용 (§2 검증 규칙 개정)
    // 이라 한 절에서 여러 marker 가 시작할 수 있고, 각자 자기 anchor 가
    // 나란히 렌더됨 (각 tooltip 독립). 클릭 시 footnote-style tooltip 이
    // 열리고 본문 안 sourceLink 가 cite-sheet 로 위임. 토글은 `body.cites-shown`.
    // 운문 절에서 시작하는 단락의 ※는 절 앞이 아니라 첫 행 안, 절 번호 뒤에 둔다(ADR-027 §2 「화면」, 사용자 결정
    // 2026-12-09). 운문의 행은 줄을 따로 잡으므로 절 앞에 두면 ※만 있는 줄이 생긴다. 들여 쓴 자리에 그리는 것은 CSS다.
    /** @type {HTMLElement[]} */
    const lineAnchors = [];
    if (window.appParallels && parallels && parallels.length) {
      // Pass chapter so a range whose chapter prefix belongs elsewhere (rare —
      // parser cross-check normally catches it) cannot stray-render here.
      const matched = window.appParallels.findParallelsStartingAt(
        parallels, v.number, chapter,
      );
      for (const p of matched) {
        const anchor = window.appParallels.buildParallelAnchor(p);
        if (startsWithPoetry) {
          anchor.classList.add("parallel-anchor--hang");
          lineAnchors.push(anchor);
        } else {
          article.appendChild(anchor);
        }
      }
    }

    // ADR-039 부(部): "(N)" centred sub-heading before the section's first verse.
    // Every verse of a section carries `section`, so a partial excerpt that does
    // not include the section's first verse still labels the toma correctly.
    if (v.section != null && v.section !== prevSection) {
      article.appendChild(el("div", { className: "psalm-section" }, `(${v.section})`));
    }
    if (v.section != null) prevSection = v.section;

    const verseLabel = formatVerseLabel(v);
    // Instance key, not the bare number: an LXX-only verse can share a number
    // with a Hebrew one (Daniel 3), a ¶ clause inherits the previous number
    // (전례시편), and Greek Esther stacks its additions under one number.
    // `~` (the duplicate-marker fallback) is not id-safe, so it becomes `-`.
    // `idPrefix` keeps ids unique when one page renders several chapters (lectionary slots — Copilot review round 7)
    const verseId = `${idPrefix}v${instanceKeys[vIdx].replace(/~/g, "-")}`;
    // `verse-cross-ref` (moved in from another chapter) and `verse-lxx` (Greek-only addition, Daniel 3) mark the spans whose
    // numbers are not this chapter's numbering — the copy citation leaves them out (bindCopyAttribution).
    const baseClasses = v.chapter_ref ? "verse verse-cross-ref" : v.lxx_only ? "verse verse-lxx" : "verse";

    const vn = v.number;

    // Verse number (rendered via CSS ::before to exclude from clipboard)
    const dataV = formatVerseNumber(v);

    // Text nodes of this verse, in reading order — highlighted together after the verse is drawn.
    /** @type {Text[]} */
    const verseTextNodes = [];

    /** @param {HTMLElement} target @param {string} raw @param {{ noTrailingSpace?: boolean }} [opts] */
    function appendSegText(target, raw, opts) {
      const hasPilcrow = raw.startsWith("¶");
      if (hasPilcrow) {
        target.appendChild(el("span", { className: "pilcrow", "aria-hidden": "true" }, "¶"));
      }
      const textContent = hasPilcrow ? raw.replace(/^¶\s*/, "") : raw;
      // The space after the piece, or none where the next piece sits against it (pieceTrailingSpace).
      const suffix = pieceTrailingSpace(textContent, opts && opts.noTrailingSpace);
      const node = document.createTextNode(textContent + suffix);
      target.appendChild(node);
      if (hlQuery) verseTextNodes.push(node);
    }

    // Count total lines across all segments to determine if multi-part
    const totalLines = segs.reduce((n, s) => n + s.text.split("\n").filter(l => l !== "").length, 0);
    const isMultiPart = totalLines > 1;
    const partLetters = "bcdefghijklmnop";
    let partIdx = 0;
    let isFirstLine = true;
    let prevSegType = null;
    /** @type {HTMLElement|null} */
    let lastSpan = null;

    for (let segIdx = 0; segIdx < segs.length; segIdx++) {
      const seg = segs[segIdx];
      const isPoetry = seg.type === "poetry";
      const isSegChange = prevSegType !== null && prevSegType !== seg.type;
      const lines = seg.text.split("\n");
      // ADR-022: a chip after this segment (dedup keeps only the last of a run), and where the gap after its last
      // line goes (citePieceSpace) — the text of that line is kept for the "after-chip" space.
      const chipShows = !!(seg.cite && _citeShowAt.has(`${vIdx}:${segIdx}`));
      const citeSpace = citePieceSpace(seg, segs[segIdx + 1], chipShows);
      let lastPieceText = "";

      for (let li = 0; li < lines.length; li++) {
        const line = lines[li];

        if (line === "") {
          // Empty line from \n\n = mid-verse stanza break
          article.appendChild(el("span", { className: "stanza-break", role: "presentation" }));
          continue;
        }

        // Break before non-first lines:
        // - explicit paragraph break (¶ or segment-type change) → paragraph-break
        // - poetry continuation → hemistich-break
        // - prose continuation (e.g. ADR-022 cite-split prose) → no break, text flows inline
        if (!isFirstLine) {
          let breakClass = null;
          if ((seg.paragraph_break || isSegChange) && li === 0) {
            breakClass = "paragraph-break";
          } else if (isPoetry) {
            breakClass = "hemistich-break";
          }
          if (breakClass) {
            article.appendChild(el("span", {
              className: breakClass,
              role: "presentation"
            }));
          }
        }

        // Compute vref before classes so per-span highlight can use it.
        let vref;
        if (isFirstLine && !isMultiPart) {
          vref = verseLabel;
        } else if (isFirstLine) {
          vref = `${verseLabel}a`;
        } else {
          vref = `${verseLabel}${partLetters[partIdx]}`;
          partIdx++;
        }

        // Per-span highlight: alpha-part segments match only the specific span;
        // integer-range segments match all spans of that verse.
        const isHighlightedSpan = cited ? cited.has(v) : hlSegments
          ? hlSegments.some(s => s.part ? vref === `${s.start}${s.part}` : (vn >= s.start && vn <= s.end))
          : (hlVerse && vn >= hlVerse && vn <= (hlVerseEnd || hlVerse));

        let classes = baseClasses;
        if (isPoetry) classes += " verse-poetry";
        if (isHighlightedSpan) classes += " verse-highlight";
        // ADR-039 \uacc4\uc751: the response half-line is visually distinct from the
        // cantor's half-line the congregation answers.
        if (seg.response) classes += " verse-response";

        const span = el("span", { className: classes });
        if (isFirstLine) {
          if (!quoted) span.id = verseId;
          if (v.versicle) {
            // ADR-039 \ubb34\ubc88\ud638 \ud6c4\uc18d \uad6c\uc808: printed as \u00b6, not as a verse number (it
            // inherits the previous verse's number and has none of its own).
            span.appendChild(el("span", { className: "versicle-mark", "aria-hidden": "true" }, "\u00b6"));
          } else {
            const sup = el("sup", { className: "verse-num", "aria-hidden": "true", "data-v": dataV });
            span.appendChild(sup);
          }
          span.appendChild(document.createTextNode("\u2060"));
          for (const anchor of lineAnchors) span.appendChild(anchor);
        }

        if (!quoted) {
          span.setAttribute("data-vref", vref);
          // The verse-select key — unique per span where `data-vref` is not (verse-spec.js selectionCitation).
          span.setAttribute("data-vkey", `${instanceKeys[vIdx]}/${vref}`);
          // A verse moved in from another chapter is cited by that chapter when it is all that was copied (이사 40의 41:6-7).
          if (v.chapter_ref != null) span.setAttribute("data-chapter-ref", String(v.chapter_ref));
        }
        // The last line of a prose cite segment: no space of its own when the next piece glues to it, or when the
        // space goes after the chip (citePieceSpace).
        const isLastSegLine = li === lines.length - 1;
        const segTextOpts = (isLastSegLine && citeSpace !== "normal") ? { noTrailingSpace: true } : undefined;
        if (isLastSegLine) lastPieceText = line.replace(/^¶\s*/, "");
        // Hanging punctuation: pull leading quote outside the indent.
        const hqCls = isPoetry ? hangingQuoteClass(line[0]) : "";
        if (hqCls) {
          span.appendChild(el("span", { className: hqCls }, line[0]));
          appendSegText(span, line.slice(1), segTextOpts);
        } else {
          appendSegText(span, line, segTextOpts);
        }
        article.appendChild(span);
        verseLines.push(span);
        lastSpan = span;
        isFirstLine = false;
      }
      // ADR-039 계응: ◯ closes the cantor's half-line to cue the response. Only
      // where a response actually follows — a trailing cantor line with nothing
      // answering it gets no cue ("마지막 아닌 홀수 줄").
      if (!seg.response && segIdx < segs.length - 1 && segs[segIdx + 1]?.response && lastSpan) {
        // ◯ stays on the line of the half-line's last word (ADR-053 §2): a poetry line breaks at spaces, so the space
        // before ◯ would let it go to the next line alone — Chrome breaks there even with U+2060 after the space. It
        // becomes a no-break space of the same length, so search highlighting and half-verse cutting count the same;
        // copies turn it back into a space (verse-spec.js serializeVerseRange).
        const tail = lastSpan.lastChild;
        if (tail?.nodeType === Node.TEXT_NODE) {
          const text = /** @type {Text} */ (tail);
          if (text.data.endsWith(" ")) text.data = `${text.data.slice(0, -1)}\u00a0`;
        }
        lastSpan.appendChild(el("span", {
          className: "responsory-mark", "aria-hidden": "true",
        }, RESPONSORY_MARK));
      }
      // ADR-022: append cite chip after this segment if it carries one and
      // dedup decided this position should render (not suppressed).
      if (chipShows && seg.cite && window.appCitations) {
        article.appendChild(window.appCitations.buildCiteChip(
          seg.cite, seg.parallels || null, seg.tradition || null, seg.type,
        ));
        // The gap between verses (or before a new paragraph) sits after the chip, so a hidden chip or a copy that
        // drops it keeps the words apart. The chip's own padding is the gap in front of it.
        if (citeSpace === "after-chip" && pieceTrailingSpace(lastPieceText) === " ") {
          article.appendChild(document.createTextNode(" "));
        }
      }

      prevSegType = seg.type;
    }

    // Search highlight: a match can run across this verse's pieces (a `<cite>` splits
    // a verse; each line of a poem is a piece), so they are searched together.
    if (hlQuery) window.highlightTextNodes(verseTextNodes, hlQuery);

    prevVerseEndType = segs[segs.length - 1]?.type;
    isFirst = false;
  }
  return linesOf;
}

/**
 * Draw one chapter's verses with the reading aids — cite chips (ADR-022), parallel-passage ※ markers (ADR-027) and
 * note anchors (ADR-022) — the one way the chapter view and the lectionary draw them. The aids are drawn whatever the
 * setting 「인용·주석 표시」; `body.cites-shown` shows or hides them without a redraw (settings-ui.js applyCiteShow).
 *
 * `chapter` is the chapter JSON the verses come from. Its ranges (`parallels`) and number (`chapter`) go to
 * appendVerses together: findParallelsStartingAt skips its chapter check only when the number is `undefined`, and a
 * `null` would drop every ※ marker — a caller passing them one by one could get that wrong.
 *
 * Note anchors are wrapped right after the verses are drawn, on whole verses: a note's `anchor_occurrence` counts
 * the word in the whole verse, so a caller that cuts half verses (lectionary trimHalfVerses) cuts after this. They
 * pair with verses by number, so `article` holds this one chapter's verses only.
 *
 * @param {HTMLElement} article
 * @param {ReadonlyArray<BibleVerse>} verses  the verses to draw — all of `chapter.verses` or an excerpt of them
 * @param {BibleChapter} chapter
 * @param {VerseDrawOptions} [opts]
 */
function appendVersesWithAids(article, verses, chapter, opts = {}) {
  appendVerses(article, verses, { ...opts, parallels: chapter.parallels, chapter: chapter.chapter });
  window.appCitations?.wrapNoteAnchorsInArticle(article, verses);
  wrapQuoteRuns(article);   // after the note anchors: it splits text nodes (helpers.js)
  holdResponsoryMarks(article);   // after the quote runs, for the same reason
}

/**
 * Copy handler shared by the chapter view and the lectionary view: serialize the
 * selection ourselves so that stanza breaks become blank lines, and append a plain
 * verse-number reference (no line-part letters like "1a" — ADR-022 · the original
 * chapter-view contract). Shared serializer: verse-spec.js `serializeVerseRange`.
 *
 * A verse counts only when the selection overlaps at least one character of it — a
 * range that merely touches the next line's offset 0 (triple-click) or starts at the
 * previous verse's end does not drag that verse in. Selected verses expand to whole
 * rendered spans, as before.
 *
 * `root` may hold several citation units (`unitSelector` — the lectionary's reading
 * sections), each possibly spanning several `<article>`s (a reading that crosses a
 * chapter): every unit becomes its own block 「text — reference」, articles inside a
 * unit are joined by a blank line, and blocks are joined by a blank line too. When
 * the selection also covers other text (`bailoutSelector` — collects, cards, header),
 * or leaves `root` with `strictRoot`, the browser's own copy runs instead so nothing
 * the user selected is dropped (self-review 2026-10-13).
 *
 * Reference numbers are the verses actually selected, as the verse-select bar cites them: the spans whose text the
 * selection overlaps go to verse-spec.js `selectionCitation` as the picked spans (사용자 결정 2026-11-07, known-issues
 * §16.1 — the two copies had cited one selection three ways apart). So merged verses keep both ends (「7-8」), excerpt
 * gaps stay gaps (「2, 14」), numbers this translation does not have do not break a run (「9:43-48」 — 사용자 결정
 * 2026-10-14), a data half verse one half of which was touched is that half (「7:7, 8ㄱ」 — 사용자 결정 2026-11-07),
 * and spans moved in from another chapter or Greek-only additions count only when nothing else was selected — then
 * `chapterRef` is the chapter moved-in verses come from (「이사야 41:6-7」 — 사용자 결정 2026-10-21).
 * `tail` (the lectionary's 영광송 after a psalm) is extra text inside a unit that is not a verse: when the selection
 * covers it, its text goes where it stands among the unit's verses, before the reference. A unit can hold several —
 * the office rite's psalms put one after each psalm (ADR-059 §3).
 * `alsoFrom` are elements outside `root` where a selection may start: the browser fires `copy` at the element the
 * selection starts in, so a selection starting there would skip the handler on `root`. Their text is not copied —
 * only `root`'s verses and the reference, as when the selection starts at verse 1 (장 화면의 괄호 번호 안내와 시편 표제,
 * 사용자 결정 2026-12-07). Not on touch input: there the chapter's verses cannot be selected (a long press picks verses
 * instead, style.css), so a selection that starts in such an element and is dragged on past them covers their nodes
 * though none was picked — the browser's own copy runs, as before (PR #844 review).
 * @param {HTMLElement} root
 * @param {(unit: HTMLElement, runs: Array<{ article: HTMLElement, ranges: import("../types.js").VerseRun[], atStart: boolean, atEnd: boolean, chapterRef: number | null }>) => string} citeOf
 *   the text after 「— 」 for one unit; `runs` = per article in document order — `ranges` the selected verses as runs
 *   (selectionCitation — formatVerseRanges writes them), `atStart`/`atEnd` whether the selection reached the article's
 *   first/last numbered verse, `chapterRef` the chapter the numbers belong to when it is not the article's (only
 *   moved-in verses selected)
 * @param {{ unitSelector?: string, bailoutSelector?: string, strictRoot?: boolean, tail?: { selector: string, text: (el: Element) => string }, alsoFrom?: HTMLElement[] }} [opts]
 */
function bindCopyAttribution(root, citeOf, opts = {}) {
  /** @param {ClipboardEvent} e */
  const onCopy = (e) => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return;
    const range = sel.getRangeAt(0);
    if (opts.strictRoot && !root.contains(range.commonAncestorContainer)) return;
    if (opts.bailoutSelector && [...root.querySelectorAll(opts.bailoutSelector)].some((n) => overlapsText(range, n))) return;
    const tail = opts.tail;
    // Document order: querySelectorAll returns matches in tree order whatever the selector list order.
    const items = [...root.querySelectorAll(tail ? `.verse[data-vref], ${tail.selector}` : ".verse[data-vref]")]
      .filter((n) => range.intersectsNode(n) && overlapsText(range, n));
    if (!items.some((n) => n.matches(".verse[data-vref]"))) return;
    /** @typedef {{ article: HTMLElement, spans: Element[] }} ArticlePick */
    /** @type {Array<{ unit: HTMLElement, articles: ArticlePick[], parts: Array<ArticlePick | Element> }>} */
    const units = [];
    for (const v of items) {
      const unit = /** @type {HTMLElement} */ ((opts.unitSelector && v.closest(opts.unitSelector)) || root);
      let u = units[units.length - 1];
      if (!u || u.unit !== unit) units.push(u = { unit, articles: [], parts: [] });
      // The tail keeps its place in document order: after a psalm, before the next one
      if (tail && v.matches(tail.selector)) { u.parts.push(v); continue; }
      const article = /** @type {HTMLElement} */ (v.closest("article") || unit);
      let a = u.articles[u.articles.length - 1];
      if (!a || a.article !== article) {
        u.articles.push(a = { article, spans: [] });
        u.parts.push(a);
      }
      a.spans.push(v);
    }
    const blocks = units.map(({ unit, articles, parts }) => {
      const text = parts.map((p) => ("spans" in p
        ? window.serializeVerseRange(p.spans[0], p.spans[p.spans.length - 1])
        : tail ? tail.text(p) : "")).join("\n\n");
      if (!articles.length) return text;   // 영광송만 걸친 단위 — 본문 절이 없으니 출처도 없다
      const runs = articles.map(({ article, spans }) => {
        const picked = new Set(spans.map((s) => s.getAttribute("data-vkey") ?? ""));
        const { chapter, runs: ranges } = selectionCitation(picked, article);
        const numbered = article.querySelectorAll(".verse[data-vref]");
        return {
          article, ranges,
          atStart: numbered[0] === spans[0], atEnd: numbered[numbered.length - 1] === spans[spans.length - 1],
          chapterRef: chapter,
        };
      });
      return `${text}\n\n— ${citeOf(unit, runs)}`;
    });
    if (!e.clipboardData) return;
    e.clipboardData.setData("text/plain", blocks.join("\n\n"));
    e.preventDefault();
  };
  root.addEventListener("copy", onCopy);
  for (const n of opts.alsoFrom ?? []) n.addEventListener("copy", (e) => { if (!window.appHelpers.isTouchInput()) onCopy(e); });
}

/** 선택이 그 노드의 글자(공백 · U+2060 제외)와 한 글자 이상 겹치나 — 경계에 닿기만 한 것은 아니다. */
function overlapsText(/** @type {Range} */ range, /** @type {Node} */ node) {
  const r = document.createRange();
  r.selectNodeContents(node);
  if (range.compareBoundaryPoints(Range.START_TO_START, r) > 0) r.setStart(range.startContainer, range.startOffset);
  if (range.compareBoundaryPoints(Range.END_TO_END, r) < 0) r.setEnd(range.endContainer, range.endOffset);
  return /[^\s\u2060]/.test(r.toString());
}

/**
 * 이 장에서 이 번역에 없는 절 번호 — 1 부터 장의 마지막 절까지 가운데 어느 절도 덮지 않는 번호(병합 절은 끝까지 덮는다).
 * 다른 장에서 옮겨 실린 절(`chapter_ref`)과 그리스어 추가 본문(`lxx_only`)은 이 장의 번호 체계가 아니라 세지 않는다.
 * 장 본문과 전례독서의 `<article data-absent>`가 되어, 복사 출처와 절 선택 막대가 읽는다(마르 9장은 [44, 46],
 * verse-spec.js selectionCitation).
 * @param {import("../types.js").BibleVerse[]} verses @returns {number[]}
 */
function absentVerseNumbers(verses) {
  /** @type {Set<number>} */
  const have = new Set();
  let last = 0;
  for (const v of verses) {
    if (v.lxx_only || v.chapter_ref != null) continue;
    const end = Number(v.range_end) || v.number;
    for (let n = v.number; n <= end; n++) have.add(n);
    if (end > last) last = end;
  }
  /** @type {number[]} */
  const out = [];
  for (let n = 1; n <= last; n++) if (!have.has(n)) out.push(n);
  return out;
}

/**
 * @param {BibleChapter} data
 * @param {BookEntry} book
 * @param {{ highlightQuery?: string | null, highlightVerse?: number | null, highlightVerseEnd?: number | null, highlightVerseSpec?: string | null, resumeVerse?: number | null, keepScroll?: boolean, redraw?: boolean }} [opts]
 *   keepScroll: tab history restores this address's scroll right after (routing.js), so no verse is scrolled to.
 */
function renderChapter(data, book, opts) {
  const ch = data.chapter;
  const hlQuery = opts && opts.highlightQuery;
  const hlVerse = opts && opts.highlightVerse;
  let hlVerseEnd = opts && opts.highlightVerseEnd;
  const hlVerseSpec = opts && opts.highlightVerseSpec;
  let hlSegments = hlVerseSpec ? parseVerseSpec(hlVerseSpec) : null;

  // Compute max verse number once; used by both clipping paths below.
  let _maxVerse = 0;
  for (const v of data.verses) {
    const vn = v.range_end != null ? v.range_end : v.number;
    if (vn > _maxVerse) _maxVerse = vn;
  }

  // ── Single simple range: clip hlVerseEnd to chapter max ──
  // e.g. "창세 3:1-100" → "창세 3:1-24"
  if (hlVerseEnd && !hlSegments) {
    if (hlVerseEnd > _maxVerse) {
      hlVerseEnd = _maxVerse;
      // The new address comes from the parsed bounds, which parsePath already put in ascending order — not from the
      // typed text, where 「요한 3:40-10」 became 「40-36」 and reopened as verse 36 alone (PR #362 리뷰). A start past the
      // chapter is dropped just below.
      const base = location.pathname.match(/^(\/[^/]+\/\d+)\//)?.[1];
      if (base && hlVerse != null && hlVerse <= _maxVerse) {
        const range = hlVerse === _maxVerse ? `${hlVerse}` : `${hlVerse}-${_maxVerse}`;
        history.replaceState(null, "", `${base}/${range}${location.search}`);
      }
    }
  }
  // Drop a single verse that is entirely out of range (works for both simple and range URLs).
  if (!hlSegments && hlVerse != null && hlVerse > _maxVerse) {
    const pathMatch = location.pathname.match(/^(\/[^/]+\/\d+)\/\d+.*$/);
    if (pathMatch) history.replaceState(null, "", pathMatch[1] + location.search);
  }

  // ── Multi-segment: clamp integer segments to chapter max; drop out-of-range.
  // Alpha-part segments (e.g. {start:3,end:3,part:"a"}) are kept as-is since
  // they don't extend beyond a single verse.
  if (hlSegments) {
    const clamped = hlSegments
      .map(s => s.part ? s : { start: s.start, end: Math.min(s.end, _maxVerse) })
      .filter(s => s.start <= _maxVerse);
    const pathBase = location.pathname.match(/^(\/[^/]+\/\d+)/)?.[1];
    if (clamped.length === 0) {
      hlSegments = null;
      if (pathBase) history.replaceState(null, "", pathBase + location.search);
    } else {
      const serializeSeg = /** @param {{ start: number, end: number, part?: string }} s */ (s) =>
        s.part ? `${s.start}${s.part}` : s.start === s.end ? `${s.start}` : `${s.start}-${s.end}`;
      const newSpec = clamped.map(serializeSeg).join(",");
      const needsRewrite = newSpec !== hlSegments.map(serializeSeg).join(",");
      hlSegments = clamped;
      if (needsRewrite && pathBase) {
        history.replaceState(null, "", `${pathBase}/${newSpec}${location.search}`);
      }
    }
  }

  setTitleWithChapterPicker(book, ch);
  clearNode($app);

  const dualNote = data.has_dual_numbering
    ? el("p", { className: "dual-numbering-note" }, dualNumberingNote(book.id))
    : null;
  if (dualNote) $app.appendChild(dualNote);

  // 시편 표제(데이터 ADR-006 v2.5)는 1절 위, 장 본문(article) 밖에 둔다. 절이 아니므로 절 고르기, 복사한 글과 출처,
  // 읽은 위치에서 빠진다. 전례독서, 북마크 읽기, 인용 시트는 이 함수를 지나지 않으므로 표제가 없다(구현하며 정함 2026-12-07).
  const superscription = data.superscription
    ? el("p", { className: "psalm-superscription", lang: "ko" }, data.superscription)
    : null;
  if (superscription) {
    wrapQuoteRuns(superscription, ".psalm-superscription");   // a quote stays on the line of the letters beside it (ADR-053 §2)
    $app.appendChild(superscription);
  }

  // 송가의 출처(기도서가 제목 옆에 인쇄한 「루가 1:46-55」)는 제목 아래, 1절 위의 작은 글이다(사용자 결정 2026-12-24, ADR-047 §6).
  // 표제처럼 장 본문(article) 밖이라 절 고르기, 복사한 글과 출처, 읽은 위치에서 빠진다. 성서의 장으로 가는 링크는 두지 않는다
  const source = chapterSource(book, ch);
  const canticleSource = source
    ? el("p", { className: "canticle-source", lang: "ko" }, el("span", { className: "sr-only" }, "출처 "), source)
    : null;
  if (canticleSource) $app.appendChild(canticleSource);

  const article = el("article", { className: "chapter-text", lang: "ko" });
  // 이 번역에 없는 절 번호 — 복사 출처가 그 자리에서 구간을 끊지 않게(사용자 결정 2026-10-14, bindCopyAttribution)
  const absent = absentVerseNumbers(data.verses);
  if (absent.length) article.setAttribute("data-absent", absent.join(","));
  // Cite chips, parallel ※ markers and note anchors (tooltip on click — no chapter-end section; ADR-022 §6 개정
  // 2026-05-24), drawn whatever the setting 「인용·주석 표시」 (appendVersesWithAids).
  appendVersesWithAids(article, data.verses, data, { hlQuery, hlVerse, hlVerseEnd, hlSegments });

  // Flatten inner corners between adjacent highlighted verses so a run from
  // a search/bookmark deep link renders as a single block.
  {
    const verses = [...article.querySelectorAll(".verse[data-vref]")];
    for (let i = 0; i < verses.length; i++) {
      const v = verses[i];
      if (!v.classList.contains("verse-highlight")) continue;
      if (i > 0 && verses[i - 1].classList.contains("verse-highlight")) {
        v.classList.add("verse-highlight-join-prev");
      }
      if (i < verses.length - 1 && verses[i + 1].classList.contains("verse-highlight")) {
        v.classList.add("verse-highlight-join-next");
      }
    }
  }

  // Track current chapter context for verse selection mode
  readingContext.bookId = book.id;
  readingContext.chapter = ch;

  // Announce verse number on click/tap for screen reader users,
  // or toggle verse selection when in select mode.
  // The words come from the tapped line's verse (spokenVerseNumber), found by the instance key that starts its
  // `data-vkey` — the same keys appendVerses drew the lines with. `data-vref` holds the number alone, which two verses
  // of one chapter can share (이사 40장의 41:6과 40:6, known-issues §17.1).
  const verseOfKey = new Map(verseInstanceKeys(data.verses).map((key, i) => [key, data.verses[i]]));
  article.addEventListener("click", (e) => {
    const t = e.target;
    if (!(t instanceof Element)) return;
    const vs = t.closest(".verse[data-vref]");
    if (!vs) return;
    if (readingContext.verseSelectMode) {
      e.stopPropagation(); // selection is handled by pointer events
      return;
    }
    const vkey = vs.getAttribute("data-vkey") ?? "";
    const verse = verseOfKey.get(vkey.slice(0, vkey.indexOf("/")));
    if (verse) announce(spokenVerseNumber(verse, book.id));
  });

  // ── Verse selection gestures ──
  // Outside select mode: a 500ms long-press on a verse enters select mode and
  // selects that verse (pointermove only cancels after >10px to tolerate
  // natural finger drift). 500ms — not a snappier value — is deliberate: this
  // is the false-positive-prone path, so a finger merely *resting* on the text
  // while reading (or pausing before a scroll) must clear the platform-standard
  // long-press window rather than tripping the mode on a brief 300ms touch.
  //
  // Inside select mode, range selection is anchored on the last individually
  // tapped verse (readingContext.selectAnchor):
  //   • A plain tap/click toggles a single verse and moves the anchor there —
  //     repeated taps build a non-contiguous selection.
  //   • To fill a range, extend from the anchor to another verse. The page
  //     stays scrollable, so the two endpoints need not share a screen:
  //       – Desktop: Shift+click the far verse.
  //       – Mobile:  long-press the far verse (the mobile equivalent of Shift).
  //     A held finger is NOT required across the range — the anchor is
  //     remembered — so the user can tap the start, scroll any distance, then
  //     long-press the end.
  /** @type {ReturnType<typeof setTimeout> | null} */
  let _longPressTimer = null;
  let _longPressStartX = 0;
  let _longPressStartY = 0;

  // Entering select mode is the false-positive-prone path (a finger merely
  // resting on the text while reading must NOT arm it), so it uses the longer,
  // platform-standard 500ms threshold. Range extension *inside* select mode is
  // a deliberate gesture by an already-engaged user, so it stays snappier.
  const ENTER_SELECT_MS = 500;
  const RANGE_EXTEND_MS = 300;
  // In-flight touches in select mode: pointerId → per-pointer gesture state.
  // `timer` fires the long-press range extension; `longPressed`/`moved` decide
  // whether the pointerup should still toggle (a plain tap) or do nothing.
  /** @type {Map<number, { key: string, x: number, y: number, timer: ReturnType<typeof setTimeout> | null, longPressed: boolean, moved: boolean }>} */
  const _activePointers = new Map();

  // Refresh verse-highlight classes + dock after mutating selectedVerses.
  const refreshSelection = () => {
    article.querySelectorAll(".verse[data-vkey]").forEach((v) => {
      v.classList.toggle("verse-selected", readingContext.selectedVerses.has(v.getAttribute("data-vkey") ?? ""));
    });
    updateVerseSelectionBoundaries(article);
    updateVerseSelectBar();
  };

  // Additively select every verse from `anchorKey` to `targetKey` inclusive,
  // then move the anchor to the target. Returns false if the range is empty.
  /** @param {string} anchorKey @param {string} targetKey */
  const selectRange = (anchorKey, targetKey) => {
    const allKeys = [...article.querySelectorAll(".verse[data-vkey]")]
      .map((v) => v.getAttribute("data-vkey") ?? "");
    const range = _verseRangeKeys(allKeys, anchorKey, targetKey,
      (key) => _verseSelectionUnit(article, key));
    if (!range.length) return false;
    for (const k of range) readingContext.selectedVerses.add(k);
    readingContext.selectAnchor = targetKey;
    refreshSelection();
    return true;
  };

  // Toggle a single verse's selection unit; the anchor follows a selection and
  // clears on a deselection.
  /** @param {string} key */
  const toggleVerse = (key) => {
    const unit = _verseSelectionUnit(article, key);
    const wasSelected = unit.some((k) => readingContext.selectedVerses.has(k));
    if (wasSelected) unit.forEach((k) => readingContext.selectedVerses.delete(k));
    else unit.forEach((k) => readingContext.selectedVerses.add(k));
    readingContext.selectAnchor = wasSelected ? null : key;
    refreshSelection();
  };

  article.addEventListener("pointerdown", (e) => {
    const t = e.target;
    if (!(t instanceof Element)) return;
    if (readingContext.verseSelectMode) {
      const vs = t.closest(".verse[data-vkey]");
      if (!vs) return;
      const key = vs.getAttribute("data-vkey") ?? "";
      // Desktop: Shift+click extends from the anchor (or, with no anchor yet,
      // acts as a plain toggle that sets the anchor). Handled fully here and
      // returns, so it never also arms the tap/long-press path below — that
      // would leave a spurious toggle queued for the matching pointerup.
      if (e.shiftKey) {
        if (readingContext.selectAnchor) selectRange(readingContext.selectAnchor, key);
        else toggleVerse(key);
        return;
      }
      // Otherwise arm a long-press: holding in place extends the range from the
      // anchor; a quick lift (handled in pointerup) toggles the single verse. We
      // do NOT preventDefault — that would block the page scroll the user needs
      // to reach a far range endpoint (text selection is already suppressed by
      // body.verse-select-active { user-select: none }).
      const entry = { key, x: e.clientX, y: e.clientY, timer: /** @type {ReturnType<typeof setTimeout> | null} */ (null), longPressed: false, moved: false };
      entry.timer = setTimeout(() => {
        entry.timer = null;
        // Guard against firing after the user left select mode or navigated
        // away while the finger was still down (the pointerup that would have
        // cleared this timer never arrived in the same view).
        if (!readingContext.verseSelectMode || !article.isConnected) return;
        entry.longPressed = true;
        if (readingContext.selectAnchor) selectRange(readingContext.selectAnchor, key);
        else toggleVerse(key); // no anchor yet → behave like a tap (select + set anchor)
      }, RANGE_EXTEND_MS);
      _activePointers.set(e.pointerId, entry);
      // Capture the pointer so the matching pointermove/up/cancel always reach
      // this article — even if the finger lifts or drifts outside it — so the
      // timer and entry are reliably cleared. Capture does NOT block scrolling:
      // when a pan begins the browser fires pointercancel (releasing capture),
      // which our handler treats as an abort.
      try { article.setPointerCapture(e.pointerId); } catch { /* pointer already released */ }
      return;
    }
    const vs = t.closest(".verse[data-vkey]");
    if (!vs) return;
    _longPressStartX = e.clientX;
    _longPressStartY = e.clientY;
    _longPressTimer = setTimeout(() => {
      _longPressTimer = null;
      if (!article.isConnected) return; // view was replaced before the press matured
      enterVerseSelectMode(book.id, ch);
      const key = vs.getAttribute("data-vkey");
      if (key) {
        for (const k of _verseSelectionUnit(article, key)) {
          readingContext.selectedVerses.add(k);
        }
        readingContext.selectAnchor = key;
        refreshSelection();
      }
    }, ENTER_SELECT_MS);
  });

  /** @param {PointerEvent} e */
  const cancelLongPress = (e) => {
    if (!_longPressTimer) return;
    if (e && e.type === "pointermove") {
      const dx = e.clientX - _longPressStartX;
      const dy = e.clientY - _longPressStartY;
      if (dx * dx + dy * dy < 100) return; // ignore drift < 10px
    }
    clearTimeout(_longPressTimer);
    _longPressTimer = null;
  };

  article.addEventListener("pointermove", (e) => {
    // Cancel a pending in-mode long-press once the finger drifts >10px — the
    // user is scrolling (to reach a far verse), not pressing-and-holding.
    const entry = _activePointers.get(e.pointerId);
    if (entry && !entry.longPressed) {
      const dx = e.clientX - entry.x;
      const dy = e.clientY - entry.y;
      if (dx * dx + dy * dy >= 100) {
        entry.moved = true;
        if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; }
      }
    }
    cancelLongPress(e);
  });

  article.addEventListener("pointerup", (e) => {
    const entry = _activePointers.get(e.pointerId);
    if (entry) {
      if (entry.timer) { clearTimeout(entry.timer); entry.timer = null; }
      _activePointers.delete(e.pointerId);
      // A quick tap (no long-press, no scroll-drift) toggles the verse. A
      // long-press already extended the range; a drifted pointer was a scroll.
      // Guard verseSelectMode: if the mode ended while the finger was down
      // (cancel / copy / navigation), a late pointerup must not re-toggle.
      if (!entry.longPressed && !entry.moved && readingContext.verseSelectMode) toggleVerse(entry.key);
      return;
    }
    cancelLongPress(e);
  });

  article.addEventListener("pointercancel", (e) => {
    const entry = _activePointers.get(e.pointerId);
    if (entry) {
      if (entry.timer) clearTimeout(entry.timer);
      _activePointers.delete(e.pointerId);
      return;
    }
    cancelLongPress(e);
  });

  // one article — one chapter. The liturgical books (전례시편 · 송가) are the prayer-book translation, not 공동번역
  // (ADR-037 §1 · §3), so they are credited to 「(대한성공회 기도서)」 (사용자 결정 2026-10-13 — verse-spec.js citationSource).
  // 송가는 송가 이름과 절이다(「이사야 셋째 송가 1-3」, ADR-047 §2) — 전례독서 화면의 송가 출처와 같다.
  bindCopyAttribution(article, (_unit, runs) =>
    `${verseRefLabel(book, runs[0].chapterRef ?? ch, formatVerseRanges(runs[0].ranges), book.name_ko)} ${citationSource(book.division === "liturgical")}`,
    // 괄호 번호 안내나 표제부터 끌어 고른 복사도 1절부터 고른 것과 같다 — 안내와 표제는 빼고 절과 출처(사용자 결정 2026-12-07)
    { alsoFrom: [dualNote, superscription, canticleSource].filter((n) => n !== null) });

  $app.appendChild(article);
  $app.appendChild(buildLastRead(book.id, ch, opts?.redraw === true));
  $app.appendChild(buildChapterNav(book, ch));
  // 본문의 글꼴이 오기까지 보이지 않게 둔다(최대 0.8초, ADR-101 §7)
  settleBodyFont();
  showAudioPlayer(book.id, ch);
  // ADR-022: one-time hint pointing out the cite chips (no-op after first show
  // or chip click, and when toggle is OFF or chapter has no chips).
  window.appCitations?.maybeShowCoachmark();

  // Scroll to highlighted verse, resumed position, or top. A highlighted verse goes to the middle of the screen. The
  // verse being read goes right under the top bar — where the reading-position tracker (routing.js) reads it back —
  // not to the top of the screen, which the bar covers; on desktop again once the bar's top row has collapsed.
  const scrollVerse = hlVerse || (opts && opts.resumeVerse) || null;
  if (opts && opts.keepScroll) return;
  if (scrollVerse) {
    const target = findVerseAnchor(document, scrollVerse);
    if (target) {
      requestAnimationFrame(() => {
        if (hlVerse) target.scrollIntoView({ behavior: "smooth", block: "center" });
        else scrollUnderBar(target);
      });
    } else {
      window.scrollTo({ top: 0, behavior: "instant" });   // a verse the chapter lacks (?at=999) shows the chapter top
    }
  } else {
    // `instant`: the root's `scroll-behavior: smooth` would slide a new chapter up from the last screen's scroll
    // position for ~400ms (known-issues §128).
    window.scrollTo({ top: 0, behavior: "instant" });
  }
}

/** @param {BiblePrologue} data @param {BookEntry} book */
function renderPrologue(data, book) {
  setTitleWithChapterPicker(book, PROLOGUE_CH);
  clearNode($app);

  const article = el("article", { className: "prologue-text", lang: "ko" });
  for (const p of data.paragraphs) {
    article.appendChild(el("p", null, p));
  }

  $app.appendChild(article);

  $app.appendChild(buildChapterNav(book, PROLOGUE_CH));
  settleBodyFont();   // as renderChapter (ADR-101 §7)
  showAudioPlayer(book.id, 0);
  window.scrollTo({ top: 0, behavior: "instant" });   // as renderChapter (known-issues §128)
}

// ── BEGIN LAST_READ ──
// Exercised by tests/unit/views.test.js. 마지막으로 읽은 때(ADR-099 §4): 장 본문 아래 오른쪽의 옅은 글. 값은 읽은 때의 기록(ADR-069 §2)에서
// 그 장의 가장 늦은 건이고, 장을 그릴 때 한 번 읽는다. 이번에 읽어 새로 센 건은 다음에 열 때 보인다.

/**
 * 그 장을 마지막으로 읽은 때(UTC 초). `before`보다 늦은 건(장을 연 뒤에 센 것)은 보지 않는다. 기록이 없으면 null이다(읽은 때를 남기기 전에 센 장,
 * 머리말, 전례시편과 송가).
 * @param {readonly unknown[]} log  read-log entries: the sync doc's old field and the user-data DB's (ADR-078 §6)
 * @param {string} bookId @param {number} chapter @param {number} [before]  UTC seconds
 * @returns {number | null}
 */
function lastReadAt(log, bookId, chapter, before = Infinity) {
  let at = null;
  for (const e of log) {
    if (!Array.isArray(e) || e[1] !== bookId || e[2] !== chapter || typeof e[0] !== "number" || !Number.isFinite(e[0])) continue;
    if (e[0] > before) continue;
    if (at === null || e[0] > at) at = e[0];
  }
  return at;
}

/**
 * 「12월 22일 오후 9시 14분」. 올해가 아니면 연도를 붙인다. 기기의 시간대로 보인다. 정각은 분을 적지 않는다(저녁기도의 시각과 같다, sunset.js).
 * @param {number} sec  UTC seconds @param {Date} now
 */
function lastReadText(sec, now) {
  const d = new Date(sec * 1000);
  const h = d.getHours();
  const m = d.getMinutes();
  const hour = `${h < 12 ? "오전" : "오후"} ${h % 12 === 0 ? 12 : h % 12}시${m ? ` ${m}분` : ""}`;
  const year = d.getFullYear() === now.getFullYear() ? "" : `${d.getFullYear()}년 `;
  return `${year}${d.getMonth() + 1}월 ${d.getDate()}일 ${hour}`;
}
// ── END LAST_READ ──

/** 마지막으로 연 장과 연 때(UTC 초). 받은 설정으로 같은 주소를 다시 그릴 때만 연 때를 지켜 이번에 센 건이 보이지 않게 한다. 다른 화면에 다녀와
 * 같은 장을 다시 열면 새로 연 것이다. */
/** @type {{ bookId: string, chapter: number, at: number } | null} */
let _lastReadOpened = null;

/**
 * 본문 아래의 「마지막으로 읽은 때」 줄(ADR-099 §4). 읽은 때의 기록은 동기화 문서의 옛 필드와 사용자 데이터 DB에 나뉘어 있다(센 건은 먼저 옛
 * 필드에 저장되고 곧 DB로 옮겨진다, js/sync/reading-log.js). 옛 필드로 바로 그리고, DB를 읽으면 고쳐 그린다. 기록이 없으면 줄이 숨은 채다.
 * @param {string} bookId @param {number} chapter
 * @param {boolean} redraw  the same address drawn again for a synced setting (routing.js `redrawIfSyncedSettingsChanged`)
 * @returns {HTMLElement}
 */
function buildLastRead(bookId, chapter, redraw) {
  const same = redraw && _lastReadOpened && _lastReadOpened.bookId === bookId && _lastReadOpened.chapter === chapter;
  const opened = same && _lastReadOpened ? _lastReadOpened.at : Date.now() / 1000;
  _lastReadOpened = { bookId, chapter, at: opened };
  const line = el("p", { className: "chapter-last-read" });
  line.hidden = true;
  const legacy = window.syncStoreV2?.loadReading().log ?? [];
  /** @param {readonly unknown[]} log */
  const draw = (log) => {
    const at = lastReadAt(log, bookId, chapter, opened);
    if (at === null) return;
    clearNode(line);
    line.append("마지막으로 읽은 때 ", el("time", { datetime: new Date(at * 1000).toISOString() }, lastReadText(at, new Date())));
    line.hidden = false;
  };
  draw(legacy);
  const log = window.readingLog;
  if (log?.hasIndexedDB()) {
    log.all().then((entries) => { if (line.isConnected) draw([...legacy, ...entries]); }, () => {});
  }
  return line;
}

/**
 * 장 끝의 링크(← 앞 장, 뒤 장 →). 휴대폰에만 보인다(ADR-099 §1, 큰 화면은 CSS가 숨긴다). 제목의 ‹ ›와 같은 곳으로 가서 책의 끝에서는 앞뒤 책으로
 * 넘어간다(§2). 같은 책이면 장만(「← 2장」, 송가는 송가 이름), 다른 책이면 책 이름과 장이다(「출애굽기 1장 →」, 신약은 휴대폰의 짧은 이름).
 * @param {BookEntry} book @param {number} currentCh  PROLOGUE_CH on the prologue screen @returns {HTMLElement}
 */
function buildChapterNav(book, currentCh) {
  const nav = el("nav", { className: "chapter-nav", "aria-label": `${chUnitNoun(book.id)} 이동` });
  /** @param {{ book: BookEntry, chapter: number }} to */
  const text = (to) => {
    if (to.book.id !== book.id) return spotLabel(to.book, to.chapter, NT_MOBILE_NAME[to.book.id] ?? to.book.name_ko);
    if (to.chapter === PROLOGUE_CH) return "머리말";
    // 송가는 가는 송가의 이름이다(「← 이사야 둘째 송가」, ADR-047 §2)
    return chapterTitle(book, to.chapter) ?? `${to.chapter}${chUnit(book.id)}`;
  };
  const prev = chapterStepTarget(book, currentCh, -1);
  const next = chapterStepTarget(book, currentCh, 1);
  nav.appendChild(prev ? el("a", { href: prev.href }, `← ${text(prev)}`) : el("span", { className: "placeholder" }));
  nav.appendChild(next ? el("a", { href: next.href }, `${text(next)} →`) : el("span", { className: "placeholder" }));
  return nav;
}

function renderLoading() {
  clearNode($app);
  $app.appendChild(el("div", { className: "loading", "aria-live": "polite" }, "불러오는 중…"));
}

// ── Full-screen failure (DESIGN.md §6 「전체 화면 실패」) ──
// 캘린더, 전례독서, 성서 화면이 주소의 화면을 통째로 그리지 못했을 때와, 검색이 결과를 받지 못했을 때 쓴다. 머리는 그 화면의 머리를
// 그리는 함수가 그리고(`commitLiturgicalTitle`, `commitBookTitle`, `commitBookListTitle`, 검색은 `search.js`의 `renderSearchResults`),
// 본문은 `commitFailure` 하나가 그린다. 화면마다 따로 그리면 서로 달라지기 때문이다(PR #355 리뷰 2026-10-18, 성서 화면은 ADR-024 §6,
// 2026-11-07, 검색 화면은 ADR-048 §6, 2026-11-23).

// ── BEGIN FAILURE_TEXT ──
// Exercised by tests/unit/views.test.js with helpers.js's naming rules (chUnitNoun, missingChapterText, hasBatchim). Pure: the
// copy of the failure screens, no DOM.
// 다음 행동의 이름. 부제가 이 이름으로 할 일을 가리킨다(coding-pitfalls §29).
const RELOAD_LABEL = "다시 불러오기";
const BOOK_LIST_LABEL = "성서 목록";
// 자료나 화면 모듈을 받지 못했을 때의 부제. 캘린더, 전례독서, 성서 화면이 같다.
const RELOAD_SUBTITLE = `네트워크 연결을 확인한 뒤 ‘${RELOAD_LABEL}’를 눌러 주세요.`;

/** @typedef {"no-page" | "no-chapter" | "load"} BibleFailureKind */

/**
 * 성서 화면의 실패 화면에 쓸 글과 다음 행동을 정한다(ADR-024 §6).
 * - `"no-chapter"`: 장 번호가 그 책의 장 수를 넘는다(`/john/99`). 「요한의 복음서에는 99장이 없습니다」와 링크 「장 목록」이다
 *   (사용자 결정 2026-11-07).
 * - `"no-page"`: 없는 주소다. 책을 모르면(`/xyz`) 링크 「성서 목록」이다(사용자 결정 2026-11-07). 책은 있고 그 뒤가 없으면
 *   (`/john/abc`, 머리말이 없는 책의 머리말) 링크 「장 목록」이다. 「요한의 복음서에는 abc장이 없습니다」는 어색하기 때문이다
 *   (구현하며 정함).
 * - `"load"`: 자료를 받지 못했다. 그 자리에서 다시 하므로 링크가 아니라 「다시 불러오기」 단추다(`link`는 `null`). 캘린더와 같은
 *   화면은 사용자 결정 2026-11-07이고, 제목의 「성서 자료」는 구현하며 정했다.
 * 장 단위는 단위 낱말(`chUnitNoun`)과 없는 장의 안내(`missingChapterText`)를 따라 시편과 전례시편은 「시편에는 151편이
 * 없습니다」다. 링크와 부제의 「편」(「편 목록」)은 장 선택 단추의 이름 「편 선택」에 맞춰 구현하며 정했다. 송가는 「성무일과
 * 송가에는 14번 송가가 없습니다」와 「송가 목록」이다(ADR-047 §3).
 * @param {BibleFailureKind} kind
 * @param {BookEntry | null} book  머리의 책. `null`이면 성서 목록의 머리다
 * @param {number} [chapter]  `"no-chapter"`의 장 번호
 * @returns {{ message: string, subtitle: string, link: { label: string, href: string } | null }}
 */
function bibleFailureText(kind, book, chapter) {
  if (kind === "load") return { message: "성서 자료를 불러오지 못했습니다", subtitle: RELOAD_SUBTITLE, link: null };
  if (!book) {
    return {
      message: "없는 주소입니다",
      subtitle: `‘${BOOK_LIST_LABEL}’을 눌러 책을 골라 주세요.`,
      // 「/」는 홈이라 성서 목록의 주소 `/bible`로 간다(ADR-090 §2)
      link: { label: BOOK_LIST_LABEL, href: bibleListPath() },
    };
  }
  // 송가는 「송가 목록」, 「다른 송가를」이다(ADR-047 §3)
  const unit = chUnitNoun(book.id);
  const unitObject = `${unit}${hasBatchim(unit) ? "을" : "를"}`;
  const link = { label: `${unit} 목록`, href: `/${book.id}` };
  if (kind === "no-chapter") {
    return {
      message: missingChapterText(book.id, book.name_ko, chapter ?? 0),
      subtitle: `‘${link.label}’을 눌러 다른 ${unitObject} 골라 주세요.`,
      link,
    };
  }
  return { message: "없는 주소입니다", subtitle: `‘${link.label}’을 눌러 ${unitObject} 골라 주세요.`, link };
}

// 검색이 결과를 받지 못했을 때의 글(ADR-048 §6). 제목은 「성서 자료」, 「교회력 자료」와 같은 틀이고, 부제와 다음 행동 「다시 불러오기」는
// 캘린더, 전례독서, 성서 화면과 같다(사용자 결정 2026-11-23).
const SEARCH_FAILURE_TEXT = Object.freeze({ message: "검색 자료를 불러오지 못했습니다", subtitle: RELOAD_SUBTITLE });
// ── END FAILURE_TEXT ──

/**
 * 「다시 불러오기」 — 페이지를 새로 고친다. 화면 모듈을 받지 못했을 때 브라우저는 그 실패를 새로 고칠 때까지 기억해서(그것을
 * 바꾼 HTML 표준 변경이 2026-07 — 엔진마다 반영 중) 화면을 다시 여는 것만으로는 풀리지 않을 수 있다(사용자 결정 2026-10-17).
 * 교회력 자료를 받지 못했을 때도 같은 단추다 — 같은 모양의 화면에 같은 행동이고, 실패한 그 달 · 그날이 다시 열린다(리뷰
 * 2026-10-18 — 그전의 「이번 달 캘린더」는 /calendar/2027-03에서 실패한 3월이 아니라 이번 달로 갔다). 성서 화면도 같은 단추이고,
 * 받지 못한 그 장이 다시 열린다(2026-11-07).
 */
function buildReloadButton() {
  const button = el("button", { type: "button" }, RELOAD_LABEL);
  button.addEventListener("click", () => location.reload());
  return button;
}

/**
 * 전체 화면 실패의 본문을 그린다. 머리는 호출하는 쪽이 그 화면의 것으로 먼저 그린다. 앞 화면의 헤더, 제목, 오디오 바를 남기지
 * 않는다(ADR-038 §3 「실패 · 범위」, ADR-024 §6). 본문은 아이콘 없는 빈 상태(제목은 안 된 것, 부제는 다음 할 일을 단추 이름으로)와
 * 다음 행동 하나다. 라이브 영역에는 머리의 제목과 안 된 것을 함께 읽힌다. `setTitle`만으로는 제목만 들려 성공한 화면과 귀로 구별되지
 * 않았다(리뷰 2026-10-18). 포커스는 옮기지 않는다.
 * @param {string} title  머리의 제목
 * @param {{ message: string, subtitle: string, action: HTMLElement, panel?: string, target?: HTMLElement }} failure  `action`은
 *   다음 행동이다(다른 화면으로 가면 링크, 그 자리에서 다시 하면 단추). `panel`은 바깥 상자의 클래스다(그 화면의 글꼴과 여백).
 *   `target`은 본문을 그릴 자리이고, 없으면 본문 자리(`#app`) 전체다. 검색 화면은 결과 자리만 넘겨, 휴대폰의 위쪽 입력창과 책 알약을
 *   남긴다(ADR-048 §6).
 */
function commitFailure(title, { message, subtitle, action, panel, target = $app }) {
  clearNode(target);
  const box = el("div", panel ? { className: panel } : null);
  box.appendChild(emptyState({ icon: null, title: message, subtitle }));
  box.appendChild(el("p", { className: "state-action" }, action));
  target.appendChild(box);
  announce(`${title} — ${message}`);
}

/**
 * 성서 화면(성서 목록, 장 목록, 장, 머리말)의 전체 화면 실패를 그린다(ADR-024 §6). 없는 장, 없는 주소, 받지 못한 자료가 그렇다.
 * 머리는 그 책의 장 목록 머리이고, 책을 모르면 성서 목록의 머리다(없는 장과 없는 경로는 사용자 결정 2026-11-07, 받지 못한
 * 자료는 구현하며 정함). 그전에는 본문만 바꾸는 `.error` 한 줄이라 앞 화면의 머리, 장 선택, 오디오 바가 남았다(known-issues §13.1).
 * @param {BibleFailureKind} kind
 * @param {BookEntry | null} book
 * @param {number} [chapter]  `"no-chapter"`의 장 번호
 * @returns {string | undefined} 페이지 메타의 제목. 성서 목록의 머리면 없다(사이트 이름만 쓴다)
 */
function renderBibleFailure(kind, book, chapter) {
  const { message, subtitle, link } = bibleFailureText(kind, book, chapter);
  if (book) commitBookTitle(book); else commitBookListTitle();
  commitFailure(book ? book.name_ko : BOOK_LIST_TITLE, {
    message, subtitle,
    action: link ? el("a", { href: link.href }, link.label) : buildReloadButton(),
  });
  return book?.name_ko;
}

/**
 * 검색이 결과를 받지 못했을 때의 전체 화면 실패를 그린다(ADR-048 §6, 사용자 결정 2026-11-23). 검색 화면이 머리(제목 「"사랑" 검색」,
 * 휴대폰의 위쪽 입력창, 책 알약)를 그린 뒤 결과 자리를 넘긴다. 본문만 그 자리에 그리므로, 레이아웃이 작은 화면과 큰 화면을 넘나들 때
 * 위쪽 입력창만 넣고 빼는 처리(`search.js`의 `onLayoutTierChange`)도 실패 화면을 그대로 둔다. 다음 행동은 페이지를 새로 고치는
 * 「다시 불러오기」라 같은 주소의 검색을 다시 한다.
 * @param {string} title  머리의 제목
 * @param {HTMLElement} target  결과를 그릴 자리
 */
function renderSearchFailure(title, target) {
  commitFailure(title, { ...SEARCH_FAILURE_TEXT, action: buildReloadButton(), target });
}

// ── Liturgical view shell (ADR-038) ──
// 캘린더 탭 · 전례독서 화면의 껍데기 — 이름 · 바깥 상자 · 머리 · 전체 화면 실패. 두 화면의 모듈(calendar.js · lectionary.js)은
// 처음 갈 때 받고(routing.js), 그 모듈을 받지 못하면 모듈 안의 것을 쓸 수 없으므로 라우터와 두 모듈이 같이 쓰는 것은 부팅
// 모듈인 여기 둔다. 한 곳이라 머리 컨트롤 · 문구가 화면마다 갈라지지 않는다(PR #355 리뷰, 2026-10-18 — 그전엔 세 벌이었고,
// 전례독서 모듈을 받지 못한 화면만 휴대폰에서 머리에 누를 단추가 없었다).

/** @typedef {"calendar" | "lectionary"} LiturgicalView */

/**
 * 두 화면의 이름 · 바깥 상자 클래스 · 자료(또는 화면 모듈)를 받지 못했을 때의 제목.
 * @type {Readonly<Record<LiturgicalView, { title: string, panel: string, loadFailure: string }>>}
 */
const LITURGICAL_VIEWS = Object.freeze({
  calendar: { title: "캘린더", panel: "calendar", loadFailure: "교회력 자료를 불러오지 못했습니다" },
  lectionary: { title: "전례독서", panel: "lectionary", loadFailure: "전례독서 자료를 불러오지 못했습니다" },
});

// 날짜를 다시 고르러 가는 다음 행동의 이름. 부제가 이 이름으로 할 일을 가리킨다(coding-pitfalls §29).
const THIS_MONTH_LABEL = "이번 달 캘린더";

/**
 * 머리 — 제목과 머리 컨트롤, 오디오 바는 내린다(성공 화면 · 실패 화면이 같이 쓴다). 캘린더는 성서 목록 집 단추(데스크톱 —
 * 모바일은 탭 바가 대신해 CSS가 숨긴다; 설정 · 북마크 탭 화면과 같다). 전례독서는 머리 컨트롤이 없다 — 성공 화면은 이 제목
 * 자리에 날짜 이동 줄을 그리고(lectionary.js), 캘린더로는 탭 바의 캘린더 탭(데스크톱은 헤더의 캘린더 단추)으로 간다(사용자 결정
 * 2026-11-03 — 그전엔 그 날짜가 있는 달로 가는 꺾쇠였다, ADR-038 §2 「구현」).
 * @param {LiturgicalView} view
 */
function commitLiturgicalTitle(view) {
  setTitle(LITURGICAL_VIEWS[view].title);
  hideAudioBar();
  // 전례독서의 탭 줄(ADR-060 §1)은 그 화면이 이 뒤에 다시 그린다. 실패 화면과 캘린더에는 탭이 없다
  clearNode($lectTabsSlot);
}

/**
 * 캘린더와 전례독서를 통째로 그리지 못했을 때의 전체 화면 실패를 그린다. 머리는 그 뷰의 것(`commitLiturgicalTitle`)이고 본문은
 * 위의 `commitFailure`다(ADR-038 §3 「실패 · 범위」).
 * @param {LiturgicalView} view
 * @param {{ message: string, subtitle: string, action: "reload" | "this-month" }} failure  action — 「다시 불러오기」(그 자리에서
 *   다시 — 단추) 또는 「이번 달 캘린더」(날짜를 다시 고르러 — 링크)
 * @returns {string} 페이지 메타의 제목
 */
function renderLiturgicalFailure(view, { message, subtitle, action }) {
  const { title, panel } = LITURGICAL_VIEWS[view];
  commitLiturgicalTitle(view);
  commitFailure(title, {
    message, subtitle, panel,
    action: action === "reload" ? buildReloadButton() : el("a", { href: "/calendar" }, THIS_MONTH_LABEL),
  });
  return title;
}

/**
 * 자료나 화면 모듈을 받지 못했을 때(연결이 끊김 · 캐시 없음 · 배포 사이의 어긋남)의 실패 화면 — 사용자에게는 같은 일이라
 * 화면도 같다.
 * @param {LiturgicalView} view
 * @returns {string} 페이지 메타의 제목
 */
function renderLiturgicalLoadFailure(view) {
  return renderLiturgicalFailure(view, {
    message: LITURGICAL_VIEWS[view].loadFailure,
    subtitle: RELOAD_SUBTITLE,
    action: "reload",
  });
}

// ── Window facade ──
// `appViewsRouting` aggregate + per-name globals so other modules (app.js
// bootstrap, settings-ui / search / bookmark) call setTitle / divisionLabels /
// renderSearchFailure etc. as bare globals. The view renderers route() needs are ESM-
// exported below for routing.js to import (one-directional). Routing's facade
// (parsePath / route / navigate / routeSeq) moved to routing.js (ADR-034 PR5a);
// data fetching's to data-fetch.js (PR2); audio's to audio-player.js (PR1).

const appViewsRouting = {
  setTitle, setTitleWithChapterPicker,
  buildDivisionTabs, divisionLabels, divisionOrder, effectiveDivision,
  initScrollElevation,
  renderSearchFailure,
  _verseSelectionUnit,
  _verseRangeKeys,
};
window.appViewsRouting = appViewsRouting;

window.setTitle = setTitle;
// A panel placed on the other side takes its opening button there (ADR-104 §5): the title row measures its ends again, and
// focus on the book list's button that just hid goes to the one now shown.
window.addEventListener("panel-side:change", () => {
  applyTitleCompactness();
  const active = document.activeElement;
  if (active instanceof HTMLElement && active.classList.contains("title-bookmark-btn") && !active.getClientRects().length) {
    window.visibleBookmarkListBtn?.()?.focus();
  }
});
window.applyTitleCompactness = applyTitleCompactness;   // audio-player.js — the headphone button joins the title row's left end
window.setTitleWithChapterPicker = setTitleWithChapterPicker;
window.refreshChapterSteps = refreshChapterSteps;   // routing.js — a synced 외경 setting changes the ‹ › targets (ADR-099 §2)
window.buildDivisionTabs = buildDivisionTabs;
window.divisionLabels = divisionLabels;
window.divisionOrder = divisionOrder;
window.effectiveDivision = effectiveDivision;
window.bookListPath = bookListPath;   // tabbar.js — the 성서 tab from a book: its division's tab, or `/bible` on the large layout
window.bibleListPath = bibleListPath;   // tabbar.js — the 성서 tab with no Bible screen remembered
window.initScrollElevation = initScrollElevation;
window.appendVerses = appendVerses;   // citations.js — the cite sheet's verses
window.setPendingBookFocus = setPendingBookFocus;
// The search view's failure screen (ADR-048 §6) draws with commitFailure here; search.js calls it as a bare global.
window.renderSearchFailure = renderSearchFailure;

// ESM exports. The first group is the long-standing public surface; the second
// is the view-renderer entry points routing.js imports (route() dispatch); the
// last is the liturgical view shell calendar.js · lectionary.js · routing.js share.
export {
  setTitle, setTitleWithChapterPicker,
  buildDivisionTabs, bindCopyAttribution, absentVerseNumbers, divisionLabels, divisionOrder, effectiveDivision,
  BOOK_LIST_TITLE, bookListPath, bibleListPath, listTabOrder, listTabLabel,
  initScrollElevation,
  _verseSelectionUnit, _verseRangeKeys,
  DIVISION_LABELS,
  renderBookList, holdDivisionUnderline, renderChapterList, renderChapter, findVerseAnchor, renderPrologue,
  renderLoading, renderBibleFailure,
  appendVerses, appendVersesWithAids, RESPONSORY_MARK,
  // 독서 여정의 격자가 칸의 절 번호와 칸을 누른 한 줄을 장 화면과 같게 쓴다(stats.js, ADR-102 §8)
  formatVerseNumber, spokenVerseNumber, verseText,
  LITURGICAL_VIEWS, THIS_MONTH_LABEL, commitLiturgicalTitle, applyTitleCompactness, buildFitText, renderLiturgicalFailure, renderLiturgicalLoadFailure,
  // 전례독서의 성무일과 탭이 그 탭만 받지 못했을 때 같은 부제와 같은 단추를 쓴다(ADR-060 §1)
  RELOAD_SUBTITLE, buildReloadButton,
};
