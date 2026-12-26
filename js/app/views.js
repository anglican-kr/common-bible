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
// The book list links each book to its reading place (ADR-069 §4).
import { bookListHref } from "./reading-progress.js";
// The copy citation — its verse part and translation label — shared with the lectionary view and the verse-select bar,
// and the verse instance keys a tapped verse is looked up by (verse-spec.js).
import { citationSource, halfVerseMark, selectionCitation, formatVerseRanges, verseInstanceKeys } from "./verse-spec.js";

const {
  _$, el, clearNode, chUnit, chUnitNoun, chapterTitle, chapterLabel, verseRefLabel, missingChapterText, hasBatchim, hangingQuoteClass,
  emptyState, wrapQuoteRuns, holdResponsoryMarks, LARGE_LAYOUT_QUERY, tabUnderlineSpot, slideTabUnderline,
} = window.appHelpers;
const { scrollUnderBar } = window.appBars;
const { createOverlay } = window.appOverlay;
const {
  loadBookOrder, loadStartupBehavior,
  loadReadingPosition, saveReadingPosition, clearReadingPosition,
} = window.appStorage;
const { dismissLaunchScreen } = window.appSettings;
const { readingContext } = window;

// DOM anchors. Redeclared locally so views.js is self-contained.
const $app = _$("app");
const $title = _$("page-title");
const $audioBar = _$("audio-bar");
const $resumeBannerSlot = _$("resume-banner-slot");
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
  document.title = text === "공동번역성서" ? text : `${text} — 공동번역성서`;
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
// Exercised by tests/unit/views.test.js. setTitleWithChapterPicker renders the title button; the chapter picker it
// toggles is one panel kept right after the top bar (ensureChapterPicker) and refilled from the current book on open.
// 장 고르기 패널(ADR-062 §6): 작은 화면에서는 상단 바 아래로 화면 폭의 패널이 내려오고 본문을 패널의 아래 끝까지 밀어 낸다. 내려오는 달력과 같이 뒤를
// 막지 않고, 제목을 다시 누르거나 Esc를 누르면 접혀 올라간다(drop-panel.js). 큰 화면에서는 제목 아래의 팝오버다. 패널은 제목 칸 밖에 둔다. 제목 칸은
// 고정 위치(position: fixed)의 기준이 되고(drop-panel.js 머리 주석), 장을 옮겨 제목을 다시 그려도 패널이 새 화면 위에서 접혀 올라가야 한다.

/** 작은 화면의 패널이 화면에서 차지하는 높이의 상한(창 높이에 대한 비율). 시편 150편의 패널이 본문을 모두 밀어 내지 않게 한다. */
const CHAPTER_DROP_MAX = 0.6;

/** The chapter number the picker gives a book's prologue (집회서 머리말), as the audio player does (`sir-0`). */
const PROLOGUE_CH = 0;

/**
 * @typedef {{ book: BookEntry, ch: number, btn: HTMLButtonElement }} ChapterPickerTarget
 * @typedef {{ panel: HTMLElement, overlay: { open: () => void, close: () => void, readonly isOpen: boolean },
 *   target: ChapterPickerTarget | null }} ChapterPicker
 */
/** @type {ChapterPicker | null} */
let chapterPicker = null;

/**
 * 패널의 칸을 그 책의 장으로 채운다. 지금 장에는 표시를 단다.
 * @param {HTMLElement} panel
 * @param {BookEntry} book
 * @param {number} currentCh  PROLOGUE_CH on the prologue screen
 */
function fillChapterPicker(panel, book, currentCh) {
  clearNode(panel);
  // 송가는 숫자 격자 대신 송가 이름의 목록이다(ADR-047 §2). 이름이 하나라도 있으면 이름 칸이고, 이름이 없는 번호는 숫자다.
  const named = Object.keys(book.titles ?? {}).length > 0;
  const grid = el("div", { className: named ? "popover-grid popover-names" : "popover-grid" });
  if (book.has_prologue) {
    const isCurrent = currentCh === PROLOGUE_CH;
    const item = el(
      "a",
      { className: isCurrent ? "popover-item popover-prologue current" : "popover-item popover-prologue", href: `/${book.id}/prologue` },
      "머리말"
    );
    if (isCurrent) item.setAttribute("aria-current", "true");
    grid.appendChild(item);
  }
  for (let i = 1; i <= book.chapter_count; i++) {
    const isCurrent = i === currentCh;
    const item = el(
      "a",
      { className: isCurrent ? "popover-item current" : "popover-item", href: `/${book.id}/${i}` },
      chapterTitle(book, i) ?? String(i)
    );
    if (isCurrent) item.setAttribute("aria-current", "true");
    grid.appendChild(item);
  }
  panel.appendChild(grid);
}

/** 장 고르기 패널을 한 번 만들어 상단 바 바로 뒤에 둔다. @returns {ChapterPicker} */
function ensureChapterPicker() {
  if (chapterPicker) return chapterPicker;
  const drop = window.appDropPanel;
  const panel = el("div", { className: "chapter-popover drop-panel", role: "listbox" });
  panel.hidden = true;
  drop.mount(panel);
  // 큰 화면 레이아웃이면 팝오버다. 내려오는 달력과 같은 조건이다(helpers.js, ADR-050 §2)
  const large = window.matchMedia(LARGE_LAYOUT_QUERY);
  const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
  let layoutSwitching = false;
  /** 접히는 중이면 멈추는 함수(drop-panel.js `foldUp`). 움직임 중에 다시 열면 부른다. @type {(() => void) | null} */
  let cancelFold = null;
  const place = () => {
    const t = picker.target;
    drop.place(panel, t?.btn.isConnected ? t.btn : null, window.innerHeight * CHAPTER_DROP_MAX);
  };
  // Overlay lifecycle (hidden toggle, focus-trap, outside-click, focus restore) is owned by the shared controller
  // (ADR-032). closeOnEsc stays off: app.js's central Escape coordinator routes Escape via window.closeChapterPopover.
  // aria-expanded is set on the current title button in onOpen/onClose. outsideIgnore is the toggle button itself.
  const overlay = createOverlay({
    panel,
    // 큰 화면의 팝오버만 Tab을 가두고 바깥을 누르면 닫힌다. 작은 화면의 패널은 밀려난 본문을 그대로 쓰게 두어 막지 않는다(ADR-062 §6)
    modal: () => large.matches,
    closeOnOutside: true,
    outsideIgnore: ".title-picker-btn",
    // 포커스는 onClose가 돌려준다. 작은 화면에서 패널이 열린 동안 본문으로 옮긴 포커스는 그 자리에 둔다
    returnFocus: false,
    onOpen: () => {
      cancelFold?.();
      cancelFold = null;
      const t = picker.target;
      if (t) {
        fillChapterPicker(panel, t.book, t.ch);
        panel.setAttribute("aria-label", `${chUnitNoun(t.book.id)} 선택`);
        t.btn.setAttribute("aria-expanded", "true");
      }
      place();
      // 큰 화면의 팝오버는 Tab을 가두므로 그 뒤의 주석 툴팁을 닫는다. 남겨 두면 Esc가 팝오버보다 가려진 툴팁을 먼저 닫는다(app.js). 작은 화면은 밀면서 닫는다
      if (!large.matches) drop.push(panel);
      else window.appCitations?.hideNoteTooltip();
      // Land on the currently-open chapter (the prologue cell on the prologue screen; falling back to the first link).
      // preventScroll keeps the browser from scrolling the page; we then center it within the grid's own scroll box —
      // the grid is the scroller (not the panel, whose bottom divider would scroll away with the content) and is
      // position:relative, so its items' offsetTop is relative to it and the page never moves.
      const current = /** @type {HTMLElement | null} */ (panel.querySelector(".popover-item.current"));
      const target = current || /** @type {HTMLElement | null} */ (panel.querySelector("a[href]"));
      if (target) target.focus({ preventScroll: true });
      const scroller = current?.parentElement;
      if (current && scroller) {
        scroller.scrollTop = current.offsetTop - (scroller.clientHeight - current.offsetHeight) / 2;
      }
    },
    onClose: () => {
      const btn = picker.target?.btn;
      btn?.setAttribute("aria-expanded", "false");
      const active = document.activeElement;
      if (btn?.isConnected && (!active || active === document.body || panel.contains(active))) btn.focus();
    },
    // 장을 고르면 패널이 새 장의 화면 위에서 접혀 올라가고, 새 화면은 밀려나지 않은 제자리에 바로 그린다(내려오는 달력과 같다, ADR-058 §3)
    onNavigateAway: drop.settle,
    // 작은 화면의 패널은 위로 접히며 닫힌다. 팝오버, 움직임을 줄인 설정, 작은 화면과 큰 화면의 경계를 넘을 때는 바로 닫는다
    closeTransition: (p, finalizeHide) => {
      if (layoutSwitching || large.matches || reduceMotion.matches) {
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
    if (t instanceof Element && t.tagName === "A") overlay.close();
  });
  // 창 크기가 바뀌면 자리를 다시 잡는다. 레이아웃의 경계를 넘으면 패널을 움직임 없이 닫는다. 패널의 모양과 막는 범위가 레이아웃마다 다르다
  window.addEventListener("resize", () => {
    if (overlay.isOpen) place();
  });
  large.addEventListener("change", () => {
    if (!overlay.isOpen) return;
    layoutSwitching = true;
    overlay.close();
    layoutSwitching = false;
  });
  /** @type {ChapterPicker} */
  const picker = { panel, overlay, target: null };
  chapterPicker = picker;
  // Exposed for app.js's Escape coordinator + route() nav dismissal (ADR-032).
  window.closeChapterPopover = () => overlay.close();
  return picker;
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
  // 머리말 화면의 제목도 장 고르기 패널을 연다(사용자 결정 2026-12-07, ADR-062 §6). 북마크는 장과 절에만 있어 북마크 단추는 두지 않는다
  const isPrologue = currentCh === PROLOGUE_CH;
  /** @param {string} name */
  const titleOf = (name) => (isPrologue ? `${name} 머리말` : chapterLabel(book, currentCh, name));
  const fullText = titleOf(book.name_ko);
  const mobileBookName = NT_MOBILE_NAME[book.id];
  const mobileText = mobileBookName ? titleOf(mobileBookName) : null;
  document.title = `${fullText} — 공동번역성서`;
  announce(fullText);

  // 단추의 이름은 보이는 제목으로 시작한다(「집회서 머리말, 장 선택」). 음성 제어가 보이는 글로 누를 수 있다(WCAG 2.5.3,
  // 달력 제목 단추와 같다). 신약의 줄인 이름은 휴대폰에서만 보여 이름에는 성서 목록의 책 링크처럼 정식 이름을 쓴다
  const btn = el(
    "button",
    { className: "title-picker-btn", "aria-label": `${fullText}, ${unit} 선택`, "aria-expanded": "false" }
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

  $title.appendChild(btn);
  if (!isPrologue) $title.appendChild(buildBookmarkHeaderBtn(book.id, currentCh));
  if (mobileText) $title.setAttribute("aria-label", fullText);
  // Measured with or without a short name: a phone title that still does not fit takes a smaller font.
  applyTitleCompactness();
}
// ── END POPOVER ──

// ── BEGIN DIVISION ──
// Exercised by tests/unit/views.test.js. Pure: loadBookOrder() is
// the only side-effect (provided as a stub by the loader prelude).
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

// Where 「성서 목록으로」 (the reading views' home button · the tab bar's home tab) lands: the book's own
// division tab. A book in no tab — 전례시편 · 송가 (`division: "liturgical"`, ADR-037 §3; reached from the
// lectionary, a bookmark or a shared link, never from the list) — lands on the list's first screen: `/liturgical`
// is no route — parsePath reads it as a book id and route() draws the 「없는 주소입니다」 failure screen.
/** @param {BookEntry} book @returns {string} */
function bookListPath(book) {
  const division = effectiveDivision(book);
  return divisionOrder().includes(division) ? `/${division}` : "/";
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
  const labels = divisionLabels();
  const nav = el("nav", { className: "top-tabs", "aria-label": "구분" });
  for (const div of divisionOrder()) {
    const active = div === activeDivision;
    // `data-focus-key`: route() clears this slot and redraws the list, so the router puts focus back on the
    // pressed tab once the list is drawn (routing.js — WCAG 2.4.3; the slot lives outside #app, sticky, so no
    // scroll restore).
    const a = el("a", { className: active ? "top-tab is-active" : "top-tab", href: `/${div}`, "data-focus-key": `div:${div}` }, labels[div] ?? div);
    if (active) a.setAttribute("aria-current", "page");
    nav.appendChild(a);
  }
  return nav;
}
// ── END DIVISION_TABS ──

// ── BEGIN BOOK_LIST_LINK ──
// Book-list buttons (/, /old_testament, /new_testament, /deuterocanon) show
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

// Returns the `<li>` for a book-list entry. When a NT mobile-shortened name
// exists, emits two spans (.book-name-full / .book-name-mobile) and sets the
// anchor's aria-label to the canonical name so screen readers always speak
// the formal title regardless of which span is visually shown.
// 책을 누르면 장 목록을 거치지 않고 1장으로 간다. 머리말이 있는 집회서도 1장이다(ADR-024 §1, 사용자 결정 2026-11-30).
// 책마다 이번 회독의 첫 안 읽은 장으로, 읽다 만 장이면 멈춘 절(`?at=`)로 간다. 읽은 기록이 없으면 1장이다(ADR-069 §4).
// 읽은 기록이 없는 책이 마지막에 읽은 책이면 이어 읽기 배너와 같은 주소로 읽던 장과 절에 간다(`bookListHref`).
/** @param {BookEntry} b @param {ReadingRecord} reading @param {ReadingPosition | null} lastRead @returns {HTMLLIElement} */
function buildBookListItem(b, reading, lastRead) {
  const mobile = NT_MOBILE_NAME[b.id];
  const href = bookListHref(reading, b, lastRead);
  if (!mobile) {
    return el("li", null, el("a", { href, "data-book-id": b.id }, b.name_ko));
  }
  const a = el("a", { href, "data-book-id": b.id, "aria-label": b.name_ko });
  a.appendChild(el("span", { className: "book-name-full" }, b.name_ko));
  a.appendChild(el("span", { className: "book-name-mobile" }, mobile));
  return el("li", null, a);
}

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
      const ul = entry.target;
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

    const cs = getComputedStyle(a);
    const padL = parseFloat(cs.paddingLeft) || 0;
    const padR = parseFloat(cs.paddingRight) || 0;
    const availableWidth = a.clientWidth - padL - padR;

    if (naturalWidth > availableWidth + 0.5) {
      a.classList.add("compact");
    }
  }
}

/** @param {ParentNode} root */
function observeBookListsIn(root) {
  const lists = root.querySelectorAll(".book-list");
  const obs = _getBookListResizeObserver();
  for (const ul of lists) {
    applyBookListCompactness(/** @type {HTMLElement} */ (ul));
    obs.observe(ul);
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
    for (const cell of [$title, document.getElementById("header-nav"), document.getElementById("header-actions")]) {
      if (cell) _titleResizeObs.observe(cell);
    }
    // On a phone the title row keeps its size when a web font arrives late, so the observer above does not see it — and
    // the first measure, made with the fallback font, can leave a chapter title too wide for its row. Measure again.
    document.fonts?.addEventListener?.("loadingdone", () => applyTitleCompactness());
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

/** Undo the phone chapter title's fit (smaller fonts, the ellipsis and the width it was cut to). */
function clearPhoneTitleFit() {
  $title.classList.remove(...TITLE_SHRINK_STEPS, TITLE_CLIP);
  const picker = /** @type {HTMLElement | null} */ ($title.querySelector(".title-picker-btn"));
  if (picker) picker.style.maxWidth = "";
}

function measureTitleCompactness() {
  if (!$title) return;
  // Desktop top bar (ADR-043): the title is the middle cell of a three-cell row — fitted as a whole (fitTopBar).
  const bar = $title.parentElement ?? null;
  const barStyle = bar && typeof getComputedStyle === "function" ? getComputedStyle(bar) : null;
  if (bar && barStyle && barStyle.display === "grid") {
    clearPhoneTitleFit();   // the phone's smaller fonts and ellipsis (below) — the desktop bar has its own steps
    fitTopBar(bar, barStyle);
    return;
  }
  bar?.classList.remove("tight");
  $title.classList.remove("compact");
  clearPhoneTitleFit();

  // The calendar's and the lectionary's bar (ADR-062 §2): its month or date takes the longest length that fits the cell left of the
  // buttons.
  const dateCell = $title.querySelector(":scope > .lect-bar-title");
  if (dateCell instanceof HTMLElement) {
    fitDateCell(dateCell);
    return;
  }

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
  for (const b of $title.querySelectorAll(".title-back-btn, .title-bookmark-btn")) {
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
    if (naturalWidth + chevronAllowance > room - 0.8 * rem + 0.5) $title.classList.add("compact");
  }

  // 짧은 명칭으로 바꿔도, 또는 짧은 명칭이 없어 장 제목과 꺾쇠가 양옆 단추와 겹치면 들어갈 때까지 제목 글씨를 한 단계씩
  // 줄인다(사용자 결정 2026-11-19, architecture.md §4.5). 말줄임은 장 번호를 자르고 두 줄은 상단 바를 높인다. The
  // button's own width (label + chevron) is measured as drawn — the short name on a phone, the long one otherwise.
  // The calendar's and the lectionary's date button shares the class (helpers.js datePickerTrigger) but sits in a row
  // with ‹ › and 「오늘」, which this does not measure — only the chapter picker is fitted here.
  const picker = /** @type {HTMLElement | null} */ ($title.querySelector(".title-picker-btn"));
  if (!picker || picker.classList.contains("cal-title-btn")) return;
  const fits = () => pickerNaturalWidth(picker) <= room + 0.5;
  if (fits()) return;
  for (const step of TITLE_SHRINK_STEPS) {
    $title.classList.remove(...TITLE_SHRINK_STEPS);
    $title.classList.add(step);
    if (fits()) return;
  }
  // 두 단계를 줄여도 들어가지 않으면 제목 끝을 말줄임표로 자르고 꺾쇠는 남긴다(사용자 결정 2026-11-19). 320px보다 좁은
  // 화면이나 앞으로 더 긴 이름에서다. 전체 제목은 단추를 누르기 전에도 문서 제목과 화면 전환 안내로 전한다.
  $title.classList.add(TITLE_CLIP);
  picker.style.maxWidth = `${Math.max(0, room)}px`;
}

// ── 상단 바의 날짜와 달(ADR-062 §4) ──

/**
 * A month or a date of the calendar's and the lectionary's bar in its three lengths (lectionary.js `titleDateLengths`: 「2027년 1월 2일」,
 * 「27년 1월 2일」, 「1월 2일」). All three are drawn, hidden from screen readers (`sr` is what they read, when the holder is not inside a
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
    // The open calendar's head without lengths — the month picker's year (「2027년 ⌄」) and the year picker's range (「2016-2027년」) —
    // has one form only; when it is wider than the cell the font steps down too, or it runs under ‹ ›.
    for (const head of cell.querySelectorAll(":scope > .cal-picker-title")) {
      if (head.querySelector(".fit-text") || !head.getClientRects().length) continue;
      if (head.getBoundingClientRect().width > room + 0.5) fits = false;
    }
    return fits;
  };
  if (fitAll()) return;
  // Even the shortest length does not fit (「12월 28일」 at the largest font size on a 320px screen): the title's font steps down as a long
  // chapter title's does (title-shrink-1, -2, 사용자 결정 2026-11-19), and the length is chosen again at the smaller size.
  for (const step of TITLE_SHRINK_STEPS) {
    $title.classList.remove(...TITLE_SHRINK_STEPS);
    $title.classList.add(step);
    if (fitAll()) return;
  }
}

/**
 * Set the large layout's date row to one length, its date cell as wide as that length's longest date — on the calendar as well, so ‹ › stand
 * where they stand on the lectionary.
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
  const width = picker.offsetWidth;
  picker.style.cssText = prev;
  return width;
}

/**
 * Fit the desktop top bar (ADR-043 §1, §8). The title cell is as wide as its content and both side cells take the
 * wider one's width, which keeps the title at the centre of the window; whatever is in the title cell — a chapter
 * title with its buttons, the date steps of the calendar and the lectionary, a search title — has the room that
 * is left. When it does not fit, the title takes its short form (`.compact` on the title — the short book name;
 * the calendar's month and the lectionary's date step through their lengths instead, ADR-062 §4). When that is not enough the bar gets tighter (`.tight` on the bar — the tabs keep
 * only their icons and the search field narrows), and the title goes back to its full form if the tighter bar
 * has room for it. A title with no short form that still does not fit is cut with an ellipsis by CSS. Measured from the laid-out bar, so every button, gap and margin is counted as drawn.
 * @param {HTMLElement} bar  #app-header @param {CSSStyleDeclaration} barStyle
 */
function fitTopBar(bar, barStyle) {
  const widthOf = (/** @type {string} */ id) => document.getElementById(id)?.getBoundingClientRect().width ?? 0;
  const gap = parseFloat(barStyle.columnGap) || 0;
  const inner = bar.clientWidth - (parseFloat(barStyle.paddingLeft) || 0) - (parseFloat(barStyle.paddingRight) || 0);
  // The content's own width, whether or not the cell has been squeezed below it. scrollWidth is that for a line
  // of text; the date row is a centred flex row, which overflows to both sides while scrollWidth counts only
  // the end side — so its width is taken from its first and last cells.
  const contentWidth = () => {
    const cells = Array.from($title.children).filter((c) => c.getBoundingClientRect().width > 0);
    const span = cells.length
      ? cells[cells.length - 1].getBoundingClientRect().right - cells[0].getBoundingClientRect().left : 0;
    return Math.max($title.scrollWidth, span);
  };
  const fits = () =>
    contentWidth() <= inner - 2 * Math.max(widthOf("header-nav"), widthOf("header-actions")) - 2 * gap + 0.5;
  bar.classList.remove("tight");
  $title.classList.remove("compact");
  // The calendar's and the lectionary's row steps through the lengths of its month or date (ADR-062 §4) — the tighter bar first gets the
  // full date back, as below.
  const dateText = $title.querySelector(".lect-date .fit-text");
  if (dateText instanceof HTMLElement) {
    for (const [tight, len] of /** @type {Array<[boolean, number]>} */ ([[false, 0], [false, 1], [true, 0], [true, 1], [true, 2]])) {
      bar.classList.toggle("tight", tight);
      setDateRowLength(dateText, len);
      if (fits()) break;
    }
  } else if (!fits()) {
    $title.classList.add("compact");
    if (!fits()) {
      bar.classList.add("tight");
      // The tighter bar may have room for the full title after all — icons for tabs lose less than a short title.
      $title.classList.remove("compact");
      if (!fits()) $title.classList.add("compact");
    }
  }
  // A tab whose label is hidden shows its name on hover; one whose label is visible needs no second copy of it.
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

// The unified book-list page. The first page (/) and the per-division routes
// (/old_testament · /deuterocanon · /new_testament) all render here, differing
// only by which tab is active — replacing the former separate landing +
// division pages. `activeDivision` falls back to the first tab when missing or
// invalid (e.g. /deuterocanon while in vulgate mode, which the router also
// redirects to /old_testament).
// When the reading-view home button sends us back to the book list, it stashes
// the book we were reading here so renderBookList can move focus onto its list
// item (keyboard users land in context instead of at the top). One-shot: it is
// cleared the moment it is consumed, so a plain tab/back navigation to the list
// never inherits a stale focus target.
/** @type {string | null} */
let _pendingBookFocus = null;

/** @param {string} bookId */
function setPendingBookFocus(bookId) {
  _pendingBookFocus = bookId;
}

/**
 * 성서 목록의 머리를 그린다. 제목 「공동번역성서」를 두고 오디오 바는 내린다. 성서 목록과, 책을 모르는 성서 화면의
 * 실패 화면이 같이 쓴다(ADR-024 §6).
 */
function commitBookListTitle() {
  setTitle("공동번역성서");
  hideAudioBar();
}

/**
 * @param {BooksData} books @param {string} activeDivision
 * @param {{ keepTitle?: boolean }} [opts]  `keepTitle`: 큰 화면의 설정이나 북마크 창 뒤에서 목록만 다시 그린다. 문서 제목(「설정」, 「북마크」)을 그대로
 *   두고, 창에서 글을 쓰는 동안 화면 제목을 스크린 리더에 다시 알리지 않는다(routing.js `redrawIfSyncedSettingsChanged`)
 */
function renderBookList(books, activeDivision, { keepTitle = false } = {}) {
  const labels = divisionLabels();
  const order = divisionOrder();
  const active = order.includes(activeDivision) ? activeDivision : order[0];

  if (!keepTitle) commitBookListTitle();
  clearNode($app);

  renderResumeBanner(books);

  // Tabs live in the sticky group (after the resume banner) so they stay pinned
  // below the header — and below the banner whenever one is shown. route()
  // clears this slot on every navigation, noting first where the underline was (`holdDivisionUnderline`); a redraw
  // without a route (a setting changed) still finds the old row here.
  const underlineFrom = tabUnderlineSpot($divisionTabsSlot) ?? _divisionUnderlineFrom;
  _divisionUnderlineFrom = null;
  clearNode($divisionTabsSlot);
  const tabRow = buildDivisionTabs(active);
  $divisionTabsSlot.appendChild(tabRow);
  slideTabUnderline(tabRow.querySelector(".top-tab.is-active"), underlineFrom);

  const panel = el("div", { className: "division-panel", role: "region", "aria-label": labels[active] });
  const list = books.filter((b) => effectiveDivision(b) === active);

  // Flat list for every division — OT is no longer split into 오경/역사서/etc.
  // subcategories, so all three tabs share one consistent layout.
  const ul = el("ul", { className: "book-list", role: "list" });
  const reading = window.syncStoreV2?.loadReading() ?? {};
  const lastRead = loadReadingPosition();
  for (const b of list) {
    ul.appendChild(buildBookListItem(b, reading, lastRead));
  }
  panel.appendChild(ul);
  $app.appendChild(panel);
  observeBookListsIn($app);
  focusPendingBook();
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

/** @param {BooksData} books */
function renderResumeBanner(books) {
  clearNode($resumeBannerSlot);   // a redraw without a route still has the old banner here
  const pos = loadReadingPosition();
  if (!pos) return;
  const lastBook = books.find((b) => b.id === pos.bookId);
  if (!lastBook) return;
  const isPrologue = pos.chapter === "prologue";
  const href = `/${pos.bookId}/${pos.chapter}?resume=1`;
  // 송가는 송가 이름이다(「이어읽기: 이사야 셋째 송가」, ADR-047 §2)
  /** @param {string} bookName */
  const where = (bookName) => (isPrologue ? `${bookName} 머리말` : chapterLabel(lastBook, pos.chapter, bookName));
  const fullLabel = `이어읽기: ${where(lastBook.name_ko)}`;
  const mobileBookName = NT_MOBILE_NAME[lastBook.id];
  const mobileLabel = mobileBookName ? `이어읽기: ${where(mobileBookName)}` : null;
  // 짧은 이름으로도 들어가지 않으면 머리 「이어읽기:」를 빼고 이름만 보인다(사용자 결정 2026-11-28, ADR-030 「적용 확장」). 폭 320px에 글자 20-24px의
  // 작은 화면 알약이다. 그래도 넘치면 말줄임표다. 스크린 리더는 늘 전체 이름을 읽는다
  const bareLabel = where(mobileBookName ?? lastBook.name_ko);

  const wrapper = el("div", { className: "resume-banner" });
  const link = el("a", { className: "resume-banner-link", href, "aria-label": fullLabel });
  link.appendChild(el("span", { className: "resume-text-full", "aria-hidden": "true" }, fullLabel));
  if (mobileLabel) link.appendChild(el("span", { className: "resume-text-mobile", "aria-hidden": "true" }, mobileLabel));
  link.appendChild(el("span", { className: "resume-text-bare", "aria-hidden": "true" }, bareLabel));
  wrapper.appendChild(link);

  const closeBtn = el("button", {
    className: "resume-banner-close",
    type: "button",
    "aria-label": "이어읽기 기록 삭제",
  }, "\u00d7");
  closeBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    clearReadingPosition();
    wrapper.remove();
  });
  wrapper.appendChild(closeBtn);

  $resumeBannerSlot.appendChild(wrapper);
  applyResumeBannerCompactness(wrapper);
  _observeResumeBanner(wrapper);
}

// Resume banner compactness — same measurement idea as book-list / title.
// Banner is a flex row: .resume-banner-link (flex:1) + .resume-banner-close
// (2.2rem). When the full text natural width exceeds the link's available
// inner width, swap to the mobile-shortened label.
/** @type {ResizeObserver | null} */
let _resumeBannerObs = null;
/** @type {HTMLElement | null} */
let _observedResumeBanner = null;

/**
 * The resume label in three lengths: 「이어읽기: 데살로니카인들에게 보낸 둘째 편지 3장」, the short book name 「이어읽기: 2데살로니카 3장」 (New
 * Testament books only), and the name alone 「2데살로니카 3장」 when even the short one does not fit (사용자 결정 2026-11-28). `.compact` picks
 * the short one (a phone in the small layout always shows it, CSS), `.bare` the name alone. Each is measured on one line against the link's
 * inner width.
 * @param {HTMLElement} wrapper
 */
function applyResumeBannerCompactness(wrapper) {
  const link = /** @type {HTMLElement | null} */ (wrapper.querySelector(".resume-banner-link"));
  const full = /** @type {HTMLElement | null} */ (wrapper.querySelector(".resume-text-full"));
  const mobile = /** @type {HTMLElement | null} */ (wrapper.querySelector(".resume-text-mobile"));
  wrapper.classList.remove("compact", "bare");
  if (!link || !full) return;

  /** @param {HTMLElement} span */
  const naturalWidth = (span) => {
    const prev = span.style.cssText;
    span.style.whiteSpace = "nowrap";
    span.style.display = "inline-block";
    const width = span.offsetWidth;
    span.style.cssText = prev;
    return width;
  };
  const cs = getComputedStyle(link);
  const availableWidth = link.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);

  if (mobile && naturalWidth(full) > availableWidth + 0.5) wrapper.classList.add("compact");
  // The label on show now: the short one when compact or when the phone media query forces it, else the full one
  const shown = mobile && getComputedStyle(mobile).display !== "none" ? mobile : full;
  if (naturalWidth(shown) > availableWidth + 0.5) wrapper.classList.add("bare");
}

/** @param {HTMLElement} wrapper */
function _observeResumeBanner(wrapper) {
  if (typeof ResizeObserver === "undefined") return;
  if (!_resumeBannerObs) {
    /** @type {Map<Element, ReturnType<typeof setTimeout>>} */
    const debounce = new Map();
    _resumeBannerObs = new ResizeObserver((entries) => {
      for (const entry of entries) {
        // The title row stands in for the font size: the pill of the small layout keeps its size when the text size changes (fixed
        // height, ends fixed to the dock), so it is not seen to resize — the title row's height follows the root font size.
        const target = entry.target.classList.contains("resume-banner") ? entry.target : $resumeBannerSlot.querySelector(".resume-banner");
        if (!target) continue;
        const prev = debounce.get(target);
        if (prev) clearTimeout(prev);
        debounce.set(target, setTimeout(() => {
          debounce.delete(target);
          if (target.isConnected) applyResumeBannerCompactness(/** @type {HTMLElement} */ (target));
          else if (target === _observedResumeBanner) {
            // route() dropped it (other views have no banner): stop watching it now, not at the next render
            _resumeBannerObs?.unobserve(target);
            _observedResumeBanner = null;
          }
        }, 50));
      }
    });
  }
  // Each render builds a new banner and route() drops the old one; stop watching it so the observer does not keep
  // every detached banner alive.
  if (_observedResumeBanner && _observedResumeBanner !== wrapper) _resumeBannerObs.unobserve(_observedResumeBanner);
  _observedResumeBanner = wrapper;
  _resumeBannerObs.observe(wrapper);
  if ($title) _resumeBannerObs.observe($title);
}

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

  renderResumeBanner(books);

  const grid = el("div", { className: "chapter-grid" });

  if (book.has_prologue) {
    grid.appendChild(
      el("a", { className: "prologue-link", href: `/${book.id}/prologue` }, "머리말")
    );
  }

  // 송가는 숫자 격자 대신 송가 이름의 목록이다(ADR-047 §2). 고르기 목록(setTitleWithChapterPicker)과 같은 조건이다.
  if (Object.keys(book.titles ?? {}).length > 0) grid.classList.add("chapter-names");
  for (let i = 1; i <= book.chapter_count; i++) {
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
 * @param {HTMLElement} article
 * @param {ReadonlyArray<BibleVerse>} verses
 * @param {VerseDrawOptions & { parallels?: ChapterParallel[]|null, chapter?: number, hideCites?: boolean }} [opts]
 */
function appendVerses(article, verses, opts = {}) {
  // `chapter` has no null default: findParallelsStartingAt skips its chapter guard only for `undefined` — a null
  // would fail every range's chapter check and drop all ※ markers (no caller passes parallels without a chapter today).
  const { hlQuery = null, hlVerse = null, hlVerseEnd = null, hlSegments = null, parallels = null, chapter, hideCites = false, instanceKeys: keysOverride = null, idPrefix = "" } = opts;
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
        const isHighlightedSpan = hlSegments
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
          span.id = verseId;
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

        span.setAttribute("data-vref", vref);
        // The verse-select key — unique per span where `data-vref` is not (verse-spec.js selectionCitation).
        span.setAttribute("data-vkey", `${instanceKeys[vIdx]}/${vref}`);
        // A verse moved in from another chapter is cited by that chapter when it is all that was copied (이사 40 의 41:6-7).
        if (v.chapter_ref != null) span.setAttribute("data-chapter-ref", String(v.chapter_ref));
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
 * @param {{ highlightQuery?: string | null, highlightVerse?: number | null, highlightVerseEnd?: number | null, highlightVerseSpec?: string | null, resumeVerse?: number | null, keepScroll?: boolean }} [opts]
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
  if (superscription) $app.appendChild(superscription);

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
    { alsoFrom: [dualNote, superscription].filter((n) => n !== null) });

  $app.appendChild(article);
  $app.appendChild(buildChapterNav(book, ch));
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

  const nav = el("nav", { className: "chapter-nav", "aria-label": "장 이동" });
  nav.appendChild(el("span", { className: "placeholder" }));
  nav.appendChild(el("a", { href: `/${book.id}/1` }, `1${chUnit(book.id)} →`));
  $app.appendChild(nav);
  showAudioPlayer(book.id, 0);
  window.scrollTo({ top: 0, behavior: "instant" });   // as renderChapter (known-issues §128)
}

/** @param {BookEntry} book @param {number} currentCh @returns {HTMLElement} */
function buildChapterNav(book, currentCh) {
  const unit = chUnit(book.id);
  const nav = el("nav", { className: "chapter-nav", "aria-label": `${chUnitNoun(book.id)} 이동` });
  // 송가는 가는 송가의 이름이다(「← 이사야 둘째 송가」, ADR-047 §2)
  /** @param {number} ch */
  const target = (ch) => chapterTitle(book, ch) ?? `${ch}${unit}`;

  if (currentCh > 1) {
    nav.appendChild(el("a", { href: `/${book.id}/${currentCh - 1}` }, `← ${target(currentCh - 1)}`));
  } else if (book.has_prologue) {
    nav.appendChild(el("a", { href: `/${book.id}/prologue` }, "← 머리말"));
  } else {
    nav.appendChild(el("span", { className: "placeholder" }));
  }

  if (currentCh < book.chapter_count) {
    nav.appendChild(el("a", { href: `/${book.id}/${currentCh + 1}` }, `${target(currentCh + 1)} →`));
  } else {
    nav.appendChild(el("span", { className: "placeholder" }));
  }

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
      link: { label: BOOK_LIST_LABEL, href: "/" },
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
  commitFailure(book ? book.name_ko : "공동번역성서", {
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
window.setTitleWithChapterPicker = setTitleWithChapterPicker;
window.buildDivisionTabs = buildDivisionTabs;
window.divisionLabels = divisionLabels;
window.divisionOrder = divisionOrder;
window.effectiveDivision = effectiveDivision;
window.bookListPath = bookListPath;   // tabbar.js — the home tab and the desktop 성서 tab land on the book's division
window.initScrollElevation = initScrollElevation;
window.setPendingBookFocus = setPendingBookFocus;
// The search view's failure screen (ADR-048 §6) draws with commitFailure here; search.js calls it as a bare global.
window.renderSearchFailure = renderSearchFailure;

// ESM exports. The first group is the long-standing public surface; the second
// is the view-renderer entry points routing.js imports (route() dispatch); the
// last is the liturgical view shell calendar.js · lectionary.js · routing.js share.
export {
  setTitle, setTitleWithChapterPicker,
  buildDivisionTabs, bindCopyAttribution, absentVerseNumbers, divisionLabels, divisionOrder, effectiveDivision,
  bookListPath,
  initScrollElevation,
  _verseSelectionUnit, _verseRangeKeys,
  DIVISION_LABELS,
  renderBookList, holdDivisionUnderline, renderChapterList, renderChapter, findVerseAnchor, renderPrologue,
  renderLoading, renderBibleFailure,
  appendVerses, appendVersesWithAids, RESPONSORY_MARK,
  LITURGICAL_VIEWS, THIS_MONTH_LABEL, commitLiturgicalTitle, applyTitleCompactness, buildFitText, renderLiturgicalFailure, renderLiturgicalLoadFailure,
  // 전례독서의 성무일과 탭이 그 탭만 받지 못했을 때 같은 부제와 같은 단추를 쓴다(ADR-060 §1)
  RELOAD_SUBTITLE, buildReloadButton,
};
