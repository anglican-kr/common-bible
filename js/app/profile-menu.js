// @ts-check
"use strict";

// 프로필 단추와 메뉴(ADR-092 §1, §2, §4, ADR-094 §3). 휴대폰은 홈의 인사말 줄 끝(home.js), 큰 화면은 상단 바의 `#settings-anchor`
// (settings-ui.js `initSettings`)에 같은 단추를 둔다. 메뉴는 하나이고 누른 단추 바로 아래에 연다. 휴대폰에서는 뒤를 옅게 덮고, 큰
// 화면에서는 덮지 않는다. 메뉴의 「설정」과 「편집」(연결하지 않았으면 「프로필 편집」)은 휴대폰에서 그 화면(`/settings`, `/profile`)으로
// 가는 링크이고, 큰 화면에서는 프로필 단추 아래에 팝오버를 연다(`window.openSettings`, `window.openProfileEdit`). 원의 사진과 머리
// 줄의 이름은 profile.js `currentView`가 정한다. 「설정」 바로 위의 「독서 통계」는 휴대폰과 큰 화면 모두 화면(`/stats`)으로 간다(ADR-102 §1).
// 배지와 알림은 그 기능을 만들 때 「독서 통계」 위에 넣는다(#1015).
// Cross-module dependencies: window.appHelpers (el, clearNode, versionFooter, isSmallLayout, isModifiedClick),
// window.appBars (barShift), window.appOverlay (createOverlay), window.driveSync (sign-in state), window.openSettings,
// window.openProfileEdit.

import { currentView, isConnected, onProfileChange } from "./profile.js";
// The editor the menu's 「편집」 opens (window.openProfileEdit, window.renderProfileView).
import "./profile-edit.js";

const { el, clearNode, versionFooter, isSmallLayout, isModifiedClick, headerIcon, HEADER_ICON_PATHS } = window.appHelpers;

// ── BEGIN PROFILE_MODEL ──
// Pure: tests/unit/profile-menu.test.js slices this block.

/**
 * 프로필 단추의 원에 적는 글자: 이메일의 첫 글자를 대문자로(ADR-092 §1). 이메일이 없으면 빈 글자이고, 단추는 사람 아이콘이다.
 * @param {string | null | undefined} email
 * @returns {string}
 */
function profileInitial(email) {
  const first = typeof email === "string" ? [...email.trim()][0] : undefined;
  return first ? first.toLocaleUpperCase("en-US") : "";
}

/**
 * 메뉴 맨 아래의 줄(ADR-092 §4). 앱 줄(`versionFooter`의 첫 줄)만 링크이고, 그 앞에 서비스의 저작권, 다음 줄에 성서의 저작권, 그다음에
 * 데이터 줄이 온다.
 * @param {{ lines: string[], href: string }} footer  helpers.js `versionFooter`
 * @returns {{ app: { lead: string, text: string, href: string }, bible: string, data: string[] }}
 */
function aboutLines(footer) {
  return {
    app: { lead: "© 대한성공회, ", text: footer.lines[0], href: footer.href },
    bible: "© 대한성서공회, 공동번역성서 개정판",
    data: footer.lines.slice(1),
  };
}

/**
 * 메뉴의 줄 묶음, 위에서부터(ADR-092 §2, ADR-102 §1): 연결하지 않았으면 「프로필 편집」(머리 줄의 「편집」이 없다), 그다음 「독서 통계」,
 * 「설정」. 배지와 알림(#1015)은 「독서 통계」 위에 들어온다.
 * @param {boolean} connected
 * @returns {Array<{ href: string, label: string }>}
 */
function menuRows(connected) {
  return [
    ...(connected ? [] : [{ href: "/profile", label: "프로필 편집" }]),
    { href: "/stats", label: "독서 통계" },
    { href: "/settings", label: "설정" },
  ];
}
// ── END PROFILE_MODEL ──

const SVG_NS = "http://www.w3.org/2000/svg";

/** @param {string[]} paths @param {string} cls @returns {SVGSVGElement} */
function strokeIcon(paths, cls) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  svg.setAttribute("class", cls);
  svg.setAttribute("fill", "none");
  svg.setAttribute("stroke", "currentColor");
  svg.setAttribute("stroke-width", "1.6");
  svg.setAttribute("stroke-linecap", "round");
  svg.setAttribute("stroke-linejoin", "round");
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
  }
  return svg;
}

/** 사람: 연결하지 않은 사람의 프로필 단추. */
const PERSON_PATHS = ["M12 12.5a4 4 0 1 0 0-8 4 4 0 0 0 0 8z", "M4.5 20c1.2-3.4 4-5 7.5-5s6.3 1.6 7.5 5"];
/** 톱니: 메뉴의 「설정」. 없앤 설정 탭과 같은 그림이다. */
const GEAR_PATHS = [
  "M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z",
  "M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 0 1 0 2.83 2 2 0 0 1-2.83 0l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-2 2 2 2 0 0 1-2-2v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 0 1-2.83 0 2 2 0 0 1 0-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1-2-2 2 2 0 0 1 2-2h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 0 1 0-2.83 2 2 0 0 1 2.83 0l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 2-2 2 2 0 0 1 2 2v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 0 1 2.83 0 2 2 0 0 1 0 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 2 2 2 2 0 0 1-2 2h-.09a1.65 1.65 0 0 0-1.51 1z",
];

/** 막대 셋: 메뉴의 「독서 통계」(ADR-102 §1). */
const STATS_PATHS = ["M4 20h16", "M7 16.5v-5", "M12 16.5v-10", "M17 16.5v-7"];

/** 연필: 연결하지 않은 사람의 「프로필 편집」. */
const PENCIL_PATHS = ["M4 20h4L19 9a2.8 2.8 0 0 0-4-4L4 16v4z", "M13.5 6.5l4 4"];

/** The connected account's email, or null when not connected (or no sync layer). Connected as the profile reads it
 *  (profile.js `isConnected`, ADR-094 §3): offline with sync on still counts. */
function connectedEmail() {
  if (!isConnected()) return null;
  return window.driveSync?.getUserEmail() ?? "";
}

/**
 * Fill a profile circle (ADR-094 §3): the photo when connected and there is one, else the first letter of the name (or
 * of the email), else the person icon.
 * @param {HTMLElement} circle
 * @param {ReturnType<typeof currentView>} [view]
 */
function fillAvatar(circle, view = currentView()) {
  clearNode(circle);
  const letter = view.photo ? "" : profileInitial(view.initialFrom);
  circle.classList.toggle("has-initial", !!letter);
  circle.classList.toggle("has-photo", !!view.photo);
  if (view.photo) circle.appendChild(el("img", { className: "profile-photo", src: view.photo, alt: "" }));
  else if (letter) circle.textContent = letter;
  else circle.appendChild(strokeIcon(PERSON_PATHS, "profile-person"));
}

/**
 * A profile button. Each one opens the same menu below itself. The home screen draws a new one with each render, so the
 * buttons are found by class, not kept in a list.
 * @returns {HTMLButtonElement}
 */
function makeProfileButton() {
  const btn = /** @type {HTMLButtonElement} */ (el("button", {
    className: "profile-btn", type: "button", "aria-label": "프로필 메뉴", "aria-haspopup": "dialog", "aria-expanded": String(isOpen()),
  }));
  const circle = el("span", { className: "profile-avatar", "aria-hidden": "true" });
  fillAvatar(circle);
  btn.appendChild(circle);
  btn.addEventListener("click", (e) => {
    if (isOpen() && _trigger === btn) { closeProfileMenu(); return; }
    openProfileMenu(btn, /** @type {MouseEvent} */ (e).detail === 0);
  });
  return btn;
}

/** What the open menu shows of the profile, to tell whether a refresh changes it. */
function shownKey() {
  const v = currentView();
  return JSON.stringify([connectedEmail(), v.title, v.subtitle, v.photo.length, v.photo.slice(-32), v.initialFrom]);
}

/** Redraw every profile button and the open menu: the sign-in state or the profile changed. */
// The sync layer calls this on every UI refresh (a merge of synced settings, going offline), not only on sign-in changes,
// so the open menu is redrawn only when what it shows changed: a redraw drops the keyboard focus inside it.
function refreshProfile() {
  const view = currentView();
  for (const circle of document.querySelectorAll(".profile-btn .profile-avatar")) fillAvatar(/** @type {HTMLElement} */ (circle), view);
  if (_panel && isOpen() && _shownAccount !== shownKey()) fillMenu(_panel);
}
onProfileChange(refreshProfile);

/**
 * A menu item that opens a screen (ADR-092 §3, #1053): on the phone the screen at `path`, entered with the mark its ‹
 * button goes back by (`enterScreen`); on the large layout the popover `openPanel` opens in the menu's place. A new menu
 * item is wired with this, and its screen's title bar gets `makeBackButton(path)`.
 * @param {HTMLElement} link  the item, an `<a href={path}>`
 * @param {string} path
 * @param {(byKeyboard: boolean) => void} openPanel
 */
function wireMenuScreen(link, path, openPanel) {
  link.addEventListener("click", (e) => {
    if (e.defaultPrevented || isModifiedClick(e)) return;
    e.preventDefault();
    if (isSmallLayout()) { enterScreen(path, true); return; }
    closeProfileMenu();
    openPanel(/** @type {MouseEvent} */ (e).detail === 0);
  });
}

/**
 * The statistics' entry (ADR-102 §1): a screen on the phone and on the large layout alike. On the large layout the menu
 * closes and the screen opens as one entered from the screen the user was on (`viaMenu` false), so its ‹ goes back there
 * without opening the menu, as the large layout's settings popover does not reopen it either (ADR-092 §3).
 * @param {HTMLElement} link
 */
function wireStats(link) {
  // On the large layout the top bar's button is there on the statistics screen too: choosing it there only closes the
  // menu, so ‹ does not first go back to the same screen.
  wireMenuScreen(link, "/stats", () => { if (location.pathname !== "/stats") enterScreen("/stats", false); });
}

/**
 * The profile editor's entry (ADR-094 §4): the `/profile` screen on the phone, a popover in the menu's place on the large
 * layout (ADR-105 §5).
 * @param {HTMLElement} link
 */
function wireProfileEdit(link) {
  wireMenuScreen(link, "/profile", (byKeyboard) => window.openProfileEdit?.(byKeyboard));
}

// ── The menu ──

/** @type {HTMLElement | null} */
let _panel = null;
/** @type {HTMLElement | null} */
let _scrim = null;
/** @type {{ open: (returnFocusEl?: HTMLElement | null) => void, close: () => void, readonly isOpen: boolean } | null} */
let _overlay = null;
/** The button the open menu belongs to. @type {HTMLButtonElement | null} */
let _trigger = null;
/** What the menu was last drawn for (`shownKey()`). @type {string | null} */
let _shownAccount = null;
/** The page's scroll position when the menu opened (`onScroll`). */
let _openScrollY = 0;

function isOpen() {
  return !!_overlay?.isOpen;
}

/**
 * The menu's rows (ADR-092 §2): the head (the account, or 「Google 계정 연결」), 「설정」, and the about lines (§4).
 * @param {HTMLElement} panel
 */
function fillMenu(panel) {
  clearNode(panel);
  const email = connectedEmail();
  _shownAccount = shownKey();
  if (email !== null) {
    // 머리 줄(ADR-094 §3): 사진, 이름과 이메일 두 줄(이름이 없으면 이메일 한 줄), 오른쪽의 「편집」.
    const view = currentView();
    const circle = el("span", { className: "profile-avatar profile-avatar--large", "aria-hidden": "true" });
    fillAvatar(circle, view);
    const names = el("span", { className: "profile-menu-names" },
      el("span", { className: "profile-menu-email" }, view.title || "Google 계정에 연결됨"));
    if (view.subtitle) names.appendChild(el("span", { className: "profile-menu-sub" }, view.subtitle));
    const edit = el("a", { className: "profile-menu-edit", href: "/profile", "aria-label": "프로필 편집" }, "편집");
    wireProfileEdit(edit);
    panel.appendChild(el("div", { className: "profile-menu-head" }, circle, names, edit));
  } else if (window.driveSync) {
    const connect = el("button", { className: "profile-connect-btn", type: "button" }, "Google 계정 연결");
    // 설정 「백업 & 동기화」의 「연결」과 같다(ADR-092 §2). 로그인 화면으로 가므로 메뉴를 먼저 닫는다.
    connect.addEventListener("click", () => { closeProfileMenu(); window.driveSync?.signIn(); });
    panel.appendChild(el("div", { className: "profile-menu-connect" }, connect,
      el("p", { className: "profile-connect-note" }, "북마크와 읽기 기록을 여러 기기에서 이어 봅니다")));
  }
  // 줄의 차례는 `menuRows`가 정한다. 연결하지 않아도 이름은 정하므로(ADR-094 §3) 머리 줄의 「편집」 대신 「프로필 편집」 줄을 둔다.
  // 「독서 통계」(ADR-102 §1)는 휴대폰과 큰 화면 모두 화면이다(`wireStats`). 큰 화면의 설정은 메뉴 자리의 팝오버다(ADR-092 §3). 휴대폰은
  // 설정 화면으로 가고, 화면을 옮기는 route()가 메뉴를 닫는다. 메뉴에서 들어왔다는 표시를 방문 기록에 남겨 그 화면의 ‹ 단추가 메뉴가
  // 열린 홈으로 돌아온다(`enterScreen`, #1053)
  /** @type {Record<string, { icon: string[], wire: (link: HTMLElement) => void }>} */
  const rowKinds = {
    "/profile": { icon: PENCIL_PATHS, wire: wireProfileEdit },
    "/stats": { icon: STATS_PATHS, wire: wireStats },
    "/settings": { icon: GEAR_PATHS, wire: (link) => wireMenuScreen(link, "/settings", (byKeyboard) => window.openSettings?.(byKeyboard)) },
  };
  const rows = menuRows(email !== null).map(({ href, label }) => {
    const kind = rowKinds[href];
    const row = el("a", { className: "profile-menu-item", href }, strokeIcon(kind.icon, "profile-menu-icon"), el("span", { className: "profile-menu-label" }, label));
    kind.wire(row);
    return row;
  });
  panel.appendChild(el("div", { className: "profile-menu-items" }, ...rows));

  panel.appendChild(buildAbout());
}

/** The about lines at the bottom (ADR-092 §4). Drawn again once the version arrives (`loadVersion`). */
function buildAbout() {
  const about = el("div", { className: "profile-menu-about" });
  const draw = () => {
    const lines = aboutLines(versionFooter(window.appVersion, window.appBuild, location.hostname));
    const appLink = el("a", { href: lines.app.href, target: "_blank", rel: "noopener noreferrer", "aria-label": `${lines.app.text}, GitHub에서 릴리스 보기` }, lines.app.text);
    about.replaceChildren(
      el("p", {}, lines.app.lead, appLink),
      el("p", {}, lines.bible),
      ...lines.data.map((line) => el("p", {}, line)),
      el("a", { className: "profile-menu-privacy", href: "/privacy.html", target: "_blank", rel: "noopener noreferrer" }, "개인정보처리방침"));
  };
  draw();
  // The app was opened or reloaded with the menu's first open before loadVersion() finished.
  if (window.appVersion == null) loadVersion().then(() => { if (about.isConnected) draw(); });
  return about;
}

/**
 * Whether the button stays where it is while the page scrolls: one in the top bar, or the phone home's greeting row,
 * which is pinned under the status bar (css/style.css `.home-greeting`, #1067). On the large layout the greeting row
 * scrolls with the page, but its button is hidden there.
 * @param {Element} trigger
 */
function isPinned(trigger) {
  if (trigger.closest("#sticky-group")) return true;
  const row = trigger.closest(".home-greeting");
  return !!row && getComputedStyle(row).position === "sticky";
}

/** Put the menu just below its button, its right edge on the button's (inside the window). */
function positionMenu() {
  if (!_panel || !_trigger) return;
  // The window crossed into the other layout (a tablet turned): the home's button is hidden on the large one, so the
  // menu has nothing to hang from. Close it rather than leave it off screen with the focus trapped inside.
  if (isOpen() && _trigger.getClientRects().length === 0) { closeProfileMenu(); return; }
  const rect = _trigger.getBoundingClientRect();
  // A pinned button (the top bar, the phone home's greeting row) is moved down while iOS has slid the visible page
  // (known-issues §88); CSS moves the menu by the same `--vv-shift`, as the settings popover.
  const fromBar = isPinned(_trigger);
  _panel.classList.toggle("from-bar", fromBar);
  const shift = fromBar ? window.appBars.barShift() : 0;
  _panel.style.top = `${Math.round(rect.bottom - shift + 6)}px`;
  const right = Math.max(8, Math.round(window.innerWidth - rect.right));
  _panel.style.right = `${right}px`;
  // The menu ends at the button's right edge, so it may be only that wide less a margin on the left (320px, large text).
  _panel.style.maxWidth = `${window.innerWidth - right - 8}px`;
}

/**
 * @param {HTMLButtonElement} trigger
 * @param {boolean} byKeyboard  focus the first control (keyboard), or the menu itself (pointer: no stray focus ring)
 */
function openProfileMenu(trigger, byKeyboard) {
  if (!_panel || !_overlay) return;
  // The menu's 「프로필 편집」 and 「설정」 turn into the profile-editor and settings popovers in the menu's place (ADR-105
  // §5, ADR-092 §3). A press on this button closes an open popover first (a press outside it).
  _trigger = trigger;
  _openScrollY = window.scrollY;
  fillMenu(_panel);
  positionMenu();
  _overlay.open(trigger);
  if (byKeyboard) {
    /** @type {HTMLElement | null} */ (_panel.querySelector("button, a[href]"))?.focus();
  } else {
    _panel.focus({ preventScroll: true });
  }
}

function closeProfileMenu() {
  _overlay?.close();
}

// ── The popovers in the menu's place (ADR-092 §3, ADR-105 §5) ──
// The large layout's settings and profile editor turn into a popover where the menu stood: under the profile button, its
// right edge on the button's, a dialog that a press outside closes. Both use these two.

/**
 * Hang `panel` under the top bar's profile button as the menu does (`positionMenu`): `--profile-pop-top` and
 * `--profile-pop-right` for its CSS (css/style.css `:is(#settings-panel, #profile-edit-panel)`).
 * @param {HTMLElement} panel @param {HTMLElement} btn
 */
function hangUnderProfileButton(panel, btn) {
  const rect = btn.getBoundingClientRect();
  // The button sits in the top bar, which is moved down while iOS has slid the visible page (known-issues §88). Leave that
  // out here: CSS moves the popover by the same `--vv-shift`, so it keeps following the bar as the shift changes.
  panel.style.setProperty("--profile-pop-top", `${Math.round(rect.bottom - window.appBars.barShift() + 6)}px`);
  panel.style.setProperty("--profile-pop-right", `${Math.max(12, Math.round(window.innerWidth - rect.right))}px`);
}

/** Whether a dialog other than `panel` is shown over it (anything modal: the 「해 질 때 저녁기도」 notice, the crop dialog). */
function dialogOver(/** @type {HTMLElement} */ panel) {
  return [...document.querySelectorAll("[aria-modal='true']")].some((d) =>
    d !== panel && d instanceof HTMLElement && !d.hidden && d.getClientRects().length > 0);
}

/**
 * A press outside `panel` closes it: a pointer pressed and let go outside it, read in the capture phase as the 글자
 * popover's (overlay.js `attachOutside`), since iOS sends no click for a tap on the page's plain text. A press that began
 * inside it, on a dialog shown over it, or on an element matching `ignore` (a menu it opened) is not one. The profile
 * button's press is: it closes the popover and opens the menu.
 * @param {HTMLElement} panel
 * @param {() => void} close  closes it as a press outside does (focus the press moved elsewhere stays there)
 * @param {string} [ignore]
 * @returns {{ attach: () => void, detach: () => void }}
 */
function outsidePressCloser(panel, close, ignore) {
  let downIgnored = false;
  /** @param {Event} e */
  const skip = (e) => e.composedPath().includes(panel) || dialogOver(panel)
    || (!!ignore && e.target instanceof Element && !!e.target.closest(ignore));
  /** @param {Event} e */
  const onDown = (e) => { downIgnored = skip(e); };
  /** @param {Event} e */
  const onUp = (e) => {
    const began = downIgnored;
    downIgnored = false;
    if (!began && !skip(e)) close();
  };
  return {
    attach() {
      document.addEventListener("pointerdown", onDown, true);
      document.addEventListener("pointerup", onUp, true);
    },
    detach() {
      document.removeEventListener("pointerdown", onDown, true);
      document.removeEventListener("pointerup", onUp, true);
      downIgnored = false;
    },
  };
}

/**
 * The ‹ of a popover in the menu's place (the settings, the profile editor): the menu opens again under `trigger`, focus on the item at
 * `itemHref`, so a screen reader hears the menu's name and then the item the popover was opened from.
 * @param {HTMLButtonElement} trigger  the top bar's profile button
 * @param {string} itemHref
 */
function reopenProfileMenu(trigger, itemHref) {
  if (!_panel || trigger.getClientRects().length === 0) return;
  openProfileMenu(trigger, false);
  /** @type {HTMLElement | null} */ (_panel.querySelector(`a[href="${itemHref}"]`))?.focus();
}

// ── Screens with a back button (ADR-092 §3, 사용자 결정 2026-12-23, #1053) ──
//
// A screen with the title bar's ‹ button goes back to the screen it was opened from, as that screen was left: its scroll
// and what was open on it. The profile menu's screens (settings, the profile editor, and any item the menu gains) go
// back to the home with the menu open. To give a new screen this behaviour:
//   1. open it with `enterScreen(path, viaMenu)` instead of a plain link or `navigate` — a profile-menu item does this
//      through `wireMenuScreen(link, path, openPanel)`, a link on another screen calls `enterScreen(path, false)`;
//   2. put `makeBackButton(itemHref)` in its title bar, `itemHref` being the address of the menu item that opens it.
// `enterScreen` marks the new history entry with where it came from. The ‹ button then goes back one entry
// (`history.back()`): the router redraws that screen and the tab history restores its scroll (ADR-031), as the system
// back does, and no entry is added, so the system back never returns to the screen just left. A screen not entered so
// (its address opened, a redirect after signing in, the large layout narrowed to the phone's) has no such entry: its
// ‹ button puts the home in its place, with the menu open. A reload keeps the mark (`history.state` survives it), and
// the entry before it is still there.

/** The mark `enterScreen` leaves in `history.state`. */
const BACK_MARK = "backTo";

/**
 * Open a screen that has a ‹ button, as a new history entry marked with the screen it came from.
 * @param {string} path
 * @param {boolean} viaMenu  opened from the profile menu on the home: the ‹ button reopens the menu there
 * @param {string | null} [returnFocus]  the `data-focus-key` of the control that opened it on the screen it came from.
 *   The ‹ button gives that control the focus again once it is back (not from the menu: the menu item takes it then).
 *   What else that screen had open it keeps itself, in its own history entry (lectionary.js `buildTabInfo`).
 */
function enterScreen(path, viaMenu, returnFocus = null) {
  history.pushState({ [BACK_MARK]: location.pathname + location.search, viaMenu, returnFocus }, "", path);
  window.route();
}

/** @returns {{ from: string, viaMenu: boolean, returnFocus: string | null } | null} the mark of this history entry, if `enterScreen` opened it */
function backMark() {
  const st = history.state;
  if (!st || typeof st !== "object" || typeof st[BACK_MARK] !== "string") return null;
  return { from: st[BACK_MARK], viaMenu: st.viaMenu === true, returnFocus: typeof st.returnFocus === "string" ? st.returnFocus : null };
}

/** @param {number} n @returns {Promise<void>} after `n` animation frames */
function frames(n) {
  return new Promise((resolve) => {
    const step = () => (--n <= 0 ? resolve() : requestAnimationFrame(step));
    requestAnimationFrame(step);
  });
}

/**
 * Go back one history entry and wait until the router has drawn it. False if no popstate came (the browser kept the
 * page): the caller then draws the home itself.
 * @returns {Promise<boolean>}
 */
function goBackOne() {
  return new Promise((resolve) => {
    // The router's own popstate listener was added first (routing.js), so its route has started when this one runs.
    const onPop = () => { clearTimeout(timer); resolve(window.poppedRoute().then(() => true)); };
    const timer = setTimeout(() => { window.removeEventListener("popstate", onPop); resolve(false); }, 1000);
    window.addEventListener("popstate", onPop, { once: true });
    history.back();
  });
}

let _goingBack = false;

/**
 * The ‹ button's action. A screen entered by `enterScreen` goes back to that entry; a profile-menu screen then opens the
 * menu with focus on its item. Any other screen puts the home in place of its entry and opens the menu.
 * @param {string} itemHref  the menu item that opens this screen ("/settings", "/profile")
 */
async function goBack(itemHref) {
  if (_goingBack) return;
  _goingBack = true;
  try {
    const mark = backMark();
    const here = location.pathname + location.search;
    let menu = true;
    if (mark && await goBackOne()) {
      menu = mark.viaMenu;
      if (!menu && mark.returnFocus) {
        // After the restored scroll's second frame (below), so focusing does not move the page.
        await frames(2);
        /** @type {HTMLElement | null} */ (document.querySelector(`[data-focus-key="${CSS.escape(mark.returnFocus)}"]`))?.focus({ preventScroll: true });
      }
    } else if (location.pathname + location.search !== here) {
      // The popstate came after the wait: the page has already gone back, and the router draws that screen. Putting the
      // home in place of it would overwrite the screen gone back to.
      return;
    } else {
      history.replaceState(null, "", "/");
      await window.route();
    }
    if (!menu) return;
    // The restored scroll is applied again on the next frame (tab-history.js `onRouteEnd`), and each scroll fires its
    // event a frame later. Open the menu after both, so the menu does not take that late event for the user scrolling
    // the page (`onScroll`) and is placed under the button where it rests.
    await frames(2);
    openMenuOnHome(itemHref);
  } finally {
    _goingBack = false;
  }
}

/**
 * Open the menu on the home's profile button, focus on the item at `itemHref`: a screen reader hears the menu's name,
 * then the item that opened the screen just left. Nothing opens if another route took the screen meanwhile.
 * @param {string} itemHref
 */
function openMenuOnHome(itemHref) {
  if (window.parsePath().view !== "home" || !_panel) return;
  // The phone's home has its own profile button; the large layout's is in the top bar (a `/stats` opened by its address
  // there goes back to the home with the menu open, ADR-102 §1).
  const btn = /** @type {HTMLButtonElement | undefined} */ ([...document.querySelectorAll("#app .profile-btn, #settings-anchor .profile-btn")]
    .find((b) => b.getClientRects().length > 0));
  if (!btn) return;
  openProfileMenu(btn, false);
  /** @type {HTMLElement | null} */ (_panel.querySelector(`a[href="${itemHref}"]`))?.focus();
}

/**
 * The title bar's ‹ button of a screen opened from the profile menu (see above). A link to the home, so a press that
 * opens a new tab still opens it there; any other press goes back (`goBack`). Its name says where it goes: 「홈」 when
 * it goes to the home (from the menu, or no screen before), 「뒤로」 when it goes back to another screen.
 * @param {string} itemHref  the menu item that opens this screen
 * @returns {HTMLAnchorElement}
 */
function makeBackButton(itemHref) {
  const mark = backMark();
  const name = mark && !mark.viaMenu ? "뒤로" : "홈";
  const back = /** @type {HTMLAnchorElement} */ (el("a", { className: "title-back-btn settings-back-btn", href: "/", "aria-label": name },
    headerIcon(HEADER_ICON_PATHS.back)));
  back.addEventListener("click", (e) => {
    if (e.defaultPrevented || isModifiedClick(e)) return;
    e.preventDefault();
    goBack(itemHref);
  });
  return back;
}

/** Build the one menu panel and its scrim (settings-ui.js `initSettings` calls this once). */
function initProfileMenu() {
  if (_panel) return;
  _scrim = el("div", { className: "profile-menu-scrim", "aria-hidden": "true" });
  _scrim.hidden = true;
  _panel = el("div", { id: "profile-menu", className: "profile-menu", role: "dialog", "aria-label": "프로필 메뉴", tabindex: "-1" });
  _panel.hidden = true;
  document.body.append(_scrim, _panel);
  _overlay = window.appOverlay.createOverlay({
    panel: _panel,
    scrim: _scrim,
    closeOnOutside: true,
    outsideIgnore: ".profile-btn",
    ariaExpanded: ".profile-btn",
    // open(trigger) names the button focus goes back to.
    returnFocus: true,
    onClose: () => {
      window.removeEventListener("resize", positionMenu);
      window.removeEventListener("scroll", onScroll);
    },
    onOpen: () => {
      window.addEventListener("resize", positionMenu);
      window.addEventListener("scroll", onScroll, { passive: true });
    },
  });
}

// The menu is fixed under its button. A button that scrolls with the page would leave the menu behind, so the page
// scrolling closes it, as the browser's own pop-up menus do; a pinned button (`isPinned`) stays under its menu, and the
// menu stays open.
// A scroll event that reports no move is a late one from before the menu opened: the home drawn by a ‹ button scrolls to
// its place, and that event can arrive after the menu is open (`goBack`). Every button there is now is pinned (the top
// bar, and since #1067 the phone home's greeting row), so neither check closes the menu today; they are kept for a
// button that scrolls with the page.
function onScroll() {
  if (Math.abs(window.scrollY - _openScrollY) < 1) return;
  if (_trigger && !isPinned(_trigger)) closeProfileMenu();
}

window.closeProfileMenu = () => { if (!isOpen()) return false; closeProfileMenu(); return true; };

// lectionary.js opens the settings screen from its ⓘ link with this, without importing the menu.
window.enterScreen = enterScreen;

export {
  makeProfileButton, initProfileMenu, refreshProfile, closeProfileMenu, reopenProfileMenu, hangUnderProfileButton, dialogOver, outsidePressCloser,
  enterScreen, makeBackButton, profileInitial, aboutLines, menuRows,
};
