// @ts-check
"use strict";

// 전례독서 알림의 종 단추와 화면(ADR-109 §7, 설계 docs/design/prayer-reminders.md §6). 종은 프로필 단추의 왼쪽이다: 휴대폰은 홈의 인사말 줄(home.js),
// 큰 화면은 상단 바(settings-ui.js). 화면은 휴대폰에서 `/settings/reminders`, 큰 화면에서 프로필 메뉴 자리의 팝오버다(프로필 편집과 같다,
// ADR-105 §5). 구독과 시간표는 reminders.js가 맡고, 여기서는 그 값을 그리고 누름을 넘긴다.
// Cross-module dependencies: window.appHelpers, window.appOverlay (createOverlay), window.install and window.openInstallModal
// (install.js), window.driveSync and window._showSyncSnackbar (drive-sync.js), window.appStorage (the place of 「해 질 때 저녁기도」),
// window.appSettings (detectOS), window.appBookmark (openNoticeModal), window.setTitle, window.hideAudioBar.

import { OFFICE_NAMES } from "./office-log.js";
import { isConnected, onProfileChange } from "./profile.js";
import { makeBackButton, reopenProfileMenu, hangUnderProfileButton, dialogOver, outsidePressCloser, enterScreen } from "./profile-menu.js";
import { reminders, canPush, samePlan, zoneNow, sunsetAt, REMINDER_KINDS, WEEKDAYS, planItems, planSummary, nextReminder, nextText, clockText } from "./reminders.js";
import { placeFailNotice } from "./sunset.js";

/** @typedef {import("../types.js").ReminderRows} ReminderRows */
/** @typedef {import("../types.js").ReminderKind} ReminderKind */

const { _$, el, clearNode, icon, ICON_PATHS, isSmallLayout } = window.appHelpers;

const TITLE = "전례독서 알림";
const PATH = "/settings/reminders";
// 시각을 돌려 고르는 동안에는 값이 거듭 바뀐다. 멈춘 뒤에 보낸다
const TIME_SETTLE_MS = 700;
// 앱으로 돌아올 때마다의 확인 사이. 그날 확인했으면 보내는 것이 없지만, 확인이 실패하면 돌아올 때마다 다시 보내게 된다
const CHECK_EVERY_MS = 10 * 60_000;

/**
 * 알림을 켤 수 있는 곳인지(설계 §6.6). 설치한 앱에서만 켠다.
 * - "ok"  - "install" 설치하면 켤 수 있다  - "none" 이 브라우저는 받을 수 없다
 * @returns {"ok" | "install" | "none"}
 */
function place() {
  const platform = window.install?.detectPlatform() ?? "unsupported";
  if (platform === "installed") return canPush() ? "ok" : "none";
  return platform === "unsupported" ? "none" : "install";
}
const denied = () => canPush() && Notification.permission === "denied";

const CANNOT = "이 브라우저에서는 알림을 받을 수 없습니다.";
const INSTALL_LEAD = "앱을 설치하면 전례독서 알림을 받을 수 있습니다.";

/** @param {string} text @param {boolean | { label: string, run: () => void }} [button]  참이면 「시각 정하기」 단추를 함께 보인다 */
function say(text, button = false) {
  window._showSyncSnackbar?.(text, button === true ? { label: "시각 정하기", run: openTimes } : button || undefined);
}

/** 시각을 정하는 화면을 연다. 휴대폰의 ‹ 단추는 보던 화면으로 돌아간다. */
function openTimes() {
  if (!isSmallLayout()) openReminders();
  else if (location.pathname !== PATH) enterScreen(PATH, false);
}

// 위치를 묻는 중인 차례(0이면 묻지 않는다). 화면을 닫았다 열어도 하나다. 그사이 끄거나 위치를 지우면 바뀌고, 늦게 온 위치는 버린다
let _placeTurn = 0, _placeAsking = 0;
const dropPlace = () => { _placeTurn++; _placeAsking = 0; };

const NOT_CHANGED = "변경하지 못했습니다. 다시 시도해 주세요.";
// 「알림 시각을 모든 기기에 적용」을 바꾸는 도중에 보이는 것과, 그 스위치를 누른 쪽. 화면을 닫았다 열어도, 「되돌리기」를 눌러도 하나다
/** @type {"" | "connect" | "moving"} */
let _step = "";
let _toAll = false;

/**
 * 「모든 기기」와 「이 기기만」을 바꾸는 일 하나. 도는 동안 화면이 잠긴다.
 * @param {boolean} all @param {() => Promise<import("../types.js").ReminderResult>} run
 */
async function moveScope(all, run) {
  _step = "moving";
  _toAll = all;
  redraw();
  const result = await run().catch(() => /** @type {const} */ ("later"));
  _step = "";
  redraw();
  return result;
}

/** 「모든 기기」를 고르기 전의 시각으로 이 기기만의 시간표를 다시 만든다. @param {ReminderRows} before */
async function undoShare(before) {
  if (_step === "moving") { sayReplaced(before); return; }   // the switch is under way: the button comes back
  const result = await moveScope(false, async () => {
    await Promise.all([_view?.flush(), _popover?.flush()]);   // a time chosen just now belongs to the devices' timetable
    return reminders.unshare(before);
  });
  if (result !== "ok") say(NOT_CHANGED, undoButton(before));   // the times from before are kept only here
}
/** @param {ReminderRows} before */
const undoButton = (before) => ({ label: "되돌리기", run: () => { void undoShare(before); } });
/** @param {ReminderRows} before @param {string} [lead] */
const sayReplaced = (before, lead = "") => say(`${lead}다른 기기의 시각을 적용했습니다.`, undoButton(before));
let _told = 0;   // how many times it was told
/**
 * 이 기기에서 정한 시각이 다른 기기의 것으로 바뀌었으면 되돌릴 수 있게 한 번 알린다. 앱이 보이지 않으면 기기에 둔 채 돌아왔을 때 알린다.
 * @param {string} [lead] @returns {boolean}
 */
function tellReplaced(lead) {
  const before = document.visibilityState === "visible" && reminders.takeReplaced();
  if (!before) return false;
  _told++;
  sayReplaced(before, lead);
  return true;
}

/** 켜는 중이다. 권한을 묻는 창과 서버의 답을 기다린다. */
let turningOn = false;

/** 알림을 켜고 결과를 알린다. 누른 처리 안에서 호출한다(WebKit은 그때만 권한을 묻는다). */
async function turnOn() {
  if (turningOn) return;
  turningOn = true;
  redraw();
  const result = await reminders.turnOn().catch(() => /** @type {const} */ ("refused"));
  turningOn = false;
  redraw();
  if (result === "ok" && tellReplaced("알림을 켰습니다.\n")) return;
  if (result === "ok") {
    const next = nextReminder(reminders.state().rows, new Date(), sunsetAt);
    say(next ? `알림을 켰습니다.\n다음: ${nextText(next)}` : "알림을 켰습니다.", !screenShown());
  } else if (result === "denied") openTimes();   // the screen says how to allow it
  else if (result === "later") say("알림을 켜지 못했습니다. 인터넷 연결을 확인한 뒤 다시 켜 주세요.");
  else if (result !== "dismissed") say("지금은 알림을 켤 수 없습니다. 나중에 다시 켜 주세요.");
}

function turnOff() {
  void reminders.turnOff().catch(() => {});
  say("이 기기의 알림을 껐습니다.", !screenShown());
}

// ── 종 ──

/** 종 단추. 홈은 그릴 때마다 새로 만들므로 단추는 클래스로 찾는다(프로필 단추와 같다). @returns {HTMLButtonElement} */
function makeBellButton() {
  const btn = /** @type {HTMLButtonElement} */ (el("button", { className: "bell-btn", type: "button" }));
  drawBell(btn);
  btn.addEventListener("click", onBell);
  return btn;
}

/** @param {HTMLElement} btn */
function drawBell(btn) {
  const { on, lost } = reminders.state(), shown = on || turningOn;
  btn.replaceChildren(icon(shown ? ICON_PATHS.bell : ICON_PATHS.bellSlash, "bell-icon"));
  btn.classList.toggle("is-off", !shown);
  btn.classList.toggle("is-lost", lost && !shown);
  btn.setAttribute("aria-pressed", String(shown));
  btn.setAttribute("aria-label", lost && !shown ? `${TITLE}, 다시 켜야 합니다` : TITLE);
}

function onBell() {
  if (turningOn) return;
  const { on, rows, group } = reminders.state();
  if (on) { turnOff(); return; }
  if (_step === "moving") return;
  const where = place();
  if (where === "install") window.openInstallModal?.(INSTALL_LEAD);
  else if (where === "none") say(CANNOT);
  else if (denied() || (!group && !planItems(rows).length)) openTimes();   // a group has its times on the server
  else void turnOn();
}

// ── 화면 ──

/** @param {{ label: string, describedBy?: string }} o @returns {{ node: HTMLElement, input: HTMLInputElement }} */
function makeSwitch({ label, describedBy }) {
  const input = /** @type {HTMLInputElement} */ (el("input", {
    type: "checkbox", role: "switch", className: "switch-input", "aria-label": label, ...(describedBy ? { "aria-describedby": describedBy } : {}),
  }));
  // role="switch" toggles on Enter as well as Space (settings-ui.js `makeToggleRow`).
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); input.click(); } });
  const node = el("span", { className: "switch" }, input,
    el("span", { className: "switch-track", "aria-hidden": "true" }, el("span", { className: "switch-thumb" })));
  return { node, input };
}

/**
 * 둘 가운데 하나를 고르는 단추 묶음.
 * @param {string} label @param {[string, string]} names @param {(second: boolean) => void} onPick
 * @returns {{ node: HTMLElement, set: (second: boolean) => void }}
 */
function makePair(label, names, onPick) {
  const buttons = names.map((name, i) => {
    const btn = el("button", { type: "button", className: "toolbar-btn" }, name);
    btn.addEventListener("click", () => onPick(i === 1));
    return btn;
  });
  return {
    node: el("div", { className: "btn-group reminder-pair", role: "group", "aria-label": label }, ...buttons),
    set: (second) => buttons.forEach((btn, i) => btn.setAttribute("aria-pressed", String(second === (i === 1)))),
  };
}

const toValue = (/** @type {number} */ minute) => `${String(Math.floor(minute / 60)).padStart(2, "0")}:${String(minute % 60).padStart(2, "0")}`;
/** @param {string} value @returns {number | null} */
const toMinute = (value) => { const m = /^(\d\d):(\d\d)/.exec(value); return m ? Number(m[1]) * 60 + Number(m[2]) : null; };

/**
 * 화면의 내용을 `target`에 그린다. 휴대폰의 화면과 큰 화면의 팝오버가 함께 쓴다. 돌려준 함수는 지금 값으로 다시 맞춘다. 요소를 새로 만들지 않아
 * 포커스와 펼친 줄이 남는다.
 * @param {HTMLElement} target @param {string} idPrefix
 * @returns {{ sync: () => void, flush: () => Promise<boolean> }}  `flush`: 아직 보내지 않은 시각을 바로 보낸다. 저장하지 못했으면 false다
 */
function buildScreen(target, idPrefix) {
  clearNode(target);
  // 고르고 아직 적지 않은 시간표. 서버가 받아들이기 전에도 고른 대로 보인다
  /** @type {ReminderRows | null} */
  let draft = null;
  let base = reminders.state(), told = _told;   // what the draft was made from
  let timer = 0;
  let posted = Promise.resolve(true);
  const rows = () => draft ?? reminders.state().rows;

  /** @param {number} [wait] */
  function send(wait = 0) {
    clearTimeout(timer);
    timer = window.setTimeout(flush, wait);
  }
  function flush() {
    if (timer) { clearTimeout(timer); timer = 0; posted = post(); }
    return draft ? posted : Promise.resolve(true);
  }
  async function post() {
    const mine = draft;
    if (!mine) return true;
    const result = await reminders.setRows(mine, base);
    base = reminders.state();
    tellReplaced();
    const undo = told !== _told;   // told here or by what ran before this: no other note takes the button away
    told = _told;
    // Rows chosen while this one was on its way are still waiting for their own timer.
    if (draft === mine || result !== "ok") draft = null;
    redraw();
    if (undo) return result === "ok";
    if (result === "changed") say("다른 기기에서 알림 시각을 변경했습니다.\n다시 설정해 주세요.");
    else if (result !== "ok") say("저장하지 못했습니다. 다시 시도해 주세요.");
    return result === "ok";
  }
  /** @param {ReminderKind} kind @param {Partial<ReminderRows[ReminderKind]>} patch @param {number} [wait] */
  function change(kind, patch, wait) {
    const now = rows();
    if (!draft) { base = reminders.state(); told = _told; }
    draft = { ...now, [kind]: { ...now[kind], ...patch } };
    sync();
    send(wait);
  }

  // 맨 위의 안내: 설치, 거절, 꺼진 알림
  const notice = el("div", { className: "reminder-notice", role: "status" });

  const nextId = `${idPrefix}-next`;
  const master = makeSwitch({ label: "이 기기에서 알림 받기", describedBy: nextId });
  master.input.addEventListener("change", () => { if (master.input.checked) void turnOn(); else turnOff(); sync(); });
  const masterSet = el("fieldset", { className: "reminder-set" }, el("div", { className: "settings-row settings-toggle-row" },
    el("label", { className: "settings-toggle-label" }, el("span", { className: "settings-label" }, "이 기기에서 알림 받기"), master.node)));
  const next = el("p", { className: "reminder-hint", id: nextId });

  /**
   * 저녁기도의 「해 지는 시각에 맞추기」(설계 §5.1). 위치가 없어도 시간대의 대표 도시를 기준으로 쓸 수 있다. 켤 때와 「내 위치로」를 누를 때 위치를
   * 한 번 묻고, 허용하면 설정 「해 질 때 저녁기도」의 위치로 저장한다(ADR-074 §3, §4).
   * @returns {{ node: HTMLElement, set: (on: boolean, atSunset: boolean) => void }}
   */
  function makeSunset() {
    const label = "해 지는 시각에 맞추기", hintId = `${idPrefix}-sunset`;
    const sw = makeSwitch({ label, describedBy: hintId });
    const hint = el("p", { className: "reminder-sunset-text", role: "status", id: hintId });
    const here = el("button", { type: "button", className: "settings-action-btn" }, "내 위치로");
    const more = el("div", { className: "reminder-sunset-more" }, hint, here);
    const node = el("div", { className: "reminder-sunset" },
      el("div", { className: "reminder-day" }, el("span", {}, label), el("label", { className: "reminder-switch" }, sw.node)), more);
    const known = () => window.appStorage.loadSunsetPlace()?.zone === zoneNow();
    /** @param {boolean} pressed  「내 위치로」를 눌렀다. 켤 때 받지 못한 것은 아래의 글이 말한다 */
    function ask(pressed) {
      if (!navigator.geolocation) return;
      const mine = _placeAsking = ++_placeTurn;
      sync();
      navigator.geolocation.getCurrentPosition(async (pos) => {
        // The switch may still be on its way to the server, and goes back when it is not saved.
        if (_placeTurn === mine) await flush();
        if (_placeTurn !== mine) return;
        dropPlace();
        if (!reminders.state().rows.evening.sunset) { redraw(); return; }
        const had = !!window.appStorage.loadSunsetPlace();
        window.appStorage.saveSunsetPlace({ lat: pos.coords.latitude, lon: pos.coords.longitude, zone: zoneNow() });   // `onPlace` tells the server
        redraw();
        if (!had) say("설정의 ‘해 질 때 저녁기도’도 켰습니다.");
      }, (err) => {
        if (_placeTurn !== mine) return;
        dropPlace();
        redraw();
        // Only on the screen it was asked from (settings-ui.js `askPlace`).
        if (!pressed || !node.isConnected || !node.getClientRects().length) return;
        const notice = placeFailNotice(err.code, window.appSettings.detectOS(), "다시 눌러 주세요.", "그때까지 시간대의 대표 도시를 기준으로 알립니다.");
        if (window.appBookmark?.openNoticeModal) window.appBookmark.openNoticeModal({ ...notice, returnTo: () => (here.isConnected ? here : null) });
        else say(notice.title);
      }, { enableHighAccuracy: false, timeout: 15000, maximumAge: 600000 });
    }
    sw.input.addEventListener("change", () => {
      dropPlace();
      change("evening", { sunset: sw.input.checked || undefined });
      if (sw.input.checked && !known()) ask(false);
    });
    here.addEventListener("click", () => ask(true));
    return {
      node,
      set(on, atSunset) {
        sw.input.checked = on;
        more.hidden = !on;
        hint.textContent = !on ? "" : _placeAsking ? "위치를 확인하는 중…" : !atSunset ? "해 지는 시각이 없어 정한 시각에 알립니다."
          : known() ? "위치로 계산하며 날마다 달라집니다." : "시간대의 대표 도시를 기준으로 합니다.";
        here.hidden = !atSunset || _placeAsking > 0 || known() || !navigator.geolocation;
      },
    };
  }

  const lines = REMINDER_KINDS.map((kind) => {
    const name = OFFICE_NAMES[kind], bodyId = `${idPrefix}-${kind}`;
    const summary = el("span", { className: "reminder-summary" });
    const caret = icon(ICON_PATHS.caretUp, "reminder-caret");   // turned down while the row is closed (style.css)
    const open = el("button", { type: "button", className: "reminder-name", "aria-expanded": "false", "aria-controls": bodyId },
      el("span", { className: "reminder-title" }, name, caret), summary);
    const sw = makeSwitch({ label: `${name} 알림` });
    sw.input.addEventListener("change", () => onPrayer(kind, sw.input.checked));

    const pair = makePair(`${name} 알리는 날`, ["모든 날", "요일별"], (weekly) => {
      const row = rows()[kind];
      if (row.weekly === weekly) return;
      // 요일마다 정한 적이 없으면 모든 날의 시각에서 시작한다
      const untouched = weekly && row.days === 127 && row.week.every((m) => m === row.week[0]);
      change(kind, { weekly, ...(untouched ? { week: row.week.map(() => row.minute) } : {}) });
    });
    /** @param {string} label @param {(minute: number) => void} onTime */
    const makeTime = (label, onTime) => {
      const input = /** @type {HTMLInputElement} */ (el("input", { type: "time", className: "reminder-time", "aria-label": label, required: "" }));
      input.addEventListener("change", () => {
        const minute = toMinute(input.value);
        if (minute === null) sync(); else onTime(minute);   // cleared: the time it had comes back
      });
      return input;
    };
    const daily = makeTime(`${name} 시각`, (minute) => change(kind, { minute }, TIME_SETTLE_MS));
    const dailyAt = el("span", { className: "reminder-at" });
    const dailyLine = el("div", { className: "reminder-day" }, el("span", {}, "시각"), daily, dailyAt);
    const days = WEEKDAYS.map((day, d) => {
      const time = makeTime(`${name} ${day} 시각`, (minute) => change(kind, { week: rows()[kind].week.map((m, i) => (i === d ? minute : m)) }, TIME_SETTLE_MS));
      const none = el("span", { className: "reminder-none" }, "알리지 않음"), at = el("span", { className: "reminder-at" });
      const onDay = makeSwitch({ label: `${name} ${day}` });
      onDay.input.addEventListener("change", () => change(kind, { days: rows()[kind].days ^ (1 << d) }));
      return { node: el("div", { className: "reminder-day" }, el("span", {}, day), time, at, none, el("label", { className: "reminder-switch" }, onDay.node)), time, at, none, onDay };
    });
    const weeklyLines = el("div", { className: "reminder-days" }, ...days.map((x) => x.node));
    const sun = kind === "evening" ? makeSunset() : null;
    const body = el("div", { className: "reminder-body", id: bodyId }, pair.node, ...(sun ? [sun.node] : []), dailyLine, weeklyLines);
    body.hidden = true;
    open.addEventListener("click", () => {
      body.hidden = !body.hidden;
      open.setAttribute("aria-expanded", String(!body.hidden));
    });
    return {
      node: el("div", { className: "settings-row reminder-row" }, el("div", { className: "reminder-head" }, open, el("label", { className: "reminder-switch" }, sw.node)), body),
      set() {
        const row = rows()[kind];
        sw.input.checked = row.on;
        // `null`: no sunset today or in this time zone, so it comes at the one set time, on every day that is on.
        const now = new Date(), sunset = row.sunset ? sunsetAt() : null, atSunset = !!row.sunset && sunset !== null;
        // Each 「평일 오전 7:00」 stays on one line; a long summary breaks between them, and before 「(오늘 …)」.
        summary.replaceChildren(...planSummary(row, now.getDay(), sunset).split(/, | (?=\()/).flatMap((part, i) => [!i ? "" : atSunset ? " " : ", ", el("span", {}, part)]));
        sun?.set(!!row.sunset, atSunset);
        pair.set(row.weekly);
        dailyLine.hidden = row.weekly && (!row.sunset || atSunset);
        weeklyLines.hidden = !row.weekly;
        setTime(daily, row.minute);
        daily.hidden = atSunset;
        dailyAt.hidden = !atSunset;
        dailyAt.textContent = typeof sunset === "number" ? `오늘 ${clockText(sunset)}` : "해 질 때";
        days.forEach((x, d) => {
          const on = !!(row.days & (1 << d));
          x.onDay.input.checked = on;
          x.time.hidden = !on || !!row.sunset;
          x.at.hidden = !on || !row.sunset;
          x.at.textContent = atSunset ? "해 질 때" : clockText(row.minute);
          x.none.hidden = on;
          setTime(x.time, row.week[d]);
        });
      },
    };
  });
  const listId = `${idPrefix}-list`;
  const list = el("fieldset", { className: "settings-card reminder-set", "aria-labelledby": listId }, ...lines.map((line) => line.node));
  const offline = el("p", { className: "reminder-hint" }, "인터넷에 연결되면 고칠 수 있습니다.");
  const offShared = el("p", { className: "reminder-hint" }, "알림을 켜면 변경할 수 있습니다.");

  // 「알림 시각을 모든 기기에 적용」(설계 §6.2의 2). 끄면 이 기기만이다
  if (_step === "connect") _step = "";   // asked again by another press
  const scopeId = `${idPrefix}-scope`;
  const scope = makeSwitch({ label: "알림 시각을 모든 기기에 적용", describedBy: scopeId });
  scope.input.addEventListener("change", () => { void onScope(scope.input.checked, scope.input.matches(":focus-visible")); sync(); });
  const scopeText = el("p", { className: "reminder-scope-text", role: "status", id: scopeId });
  const connect = el("button", { type: "button", className: "profile-connect-btn" }, "Google 계정 연결");
  connect.addEventListener("click", () => window.driveSync?.signIn());
  const scopeSet = el("fieldset", { className: "reminder-set reminder-scope" }, el("div", { className: "settings-row settings-toggle-row" },
    el("label", { className: "settings-toggle-label" }, el("span", { className: "settings-label" }, "알림 시각을 모든 기기에 적용"), scope.node)), scopeText, connect);

  /** @param {boolean} all @param {boolean} byKeyboard */
  async function onScope(all, byKeyboard) {
    // Under way, or waiting to be connected: a press changes nothing.
    if (_step || all === !!reminders.state().group) return;
    if (all && !isConnected()) { _step = "connect"; return; }
    let saved = true;
    const result = await moveScope(all, async () => {
      // A time chosen just before belongs to the timetable it was chosen in. Not saved, it is gone from the screen too.
      saved = await flush();
      return !saved ? "later" : all ? reminders.share() : reminders.unshare();
    });
    // The switch was disabled meanwhile, which drops the focus it had.
    if (byKeyboard && document.activeElement === document.body) scope.input.focus({ preventScroll: true });
    if (result === "ok") tellReplaced();
    else if (saved) say(NOT_CHANGED);   // not saved: that was said
  }
  const foot = el("p", { className: "reminder-hint" }, "정한 시각에 기기가 꺼져 있거나 인터넷에 연결되어 있지 않으면 알림이 오지 않습니다."
    + (chromeApp() ? " Chrome을 종료했을 때도 마찬가지입니다." : ""));
  const privacy = el("p", { className: "reminder-hint" }, "알림을 켜면 정한 시각이 서버에 저장됩니다. ",
    el("a", { href: "/privacy.html#reminders", target: "_blank", rel: "noopener noreferrer" }, "개인정보처리방침"));

  /** @param {HTMLInputElement} input @param {number} minute */
  function setTime(input, minute) {
    // Writing the value while the person is turning the picker would move it under their finger.
    if (toMinute(input.value) !== minute) input.value = toValue(minute);
  }

  /**
   * 기도의 스위치. 켠 기도가 없던 사람이 처음 켜면 이 기기의 알림도 함께 켠다(설계 §6.1).
   * @param {ReminderKind} kind @param {boolean} on
   */
  function onPrayer(kind, on) {
    const now = rows();
    if (!on || planItems(now).length || reminders.state().on) { change(kind, { on }); return; }
    // The notifications are off, so the rows are only written on this device. The permission must be asked inside this
    // press: turnOn asks before anything it waits for, and reads the rows after the answer.
    const first = draft = { ...now, [kind]: { ...now[kind], on } };
    void reminders.setRows(first).then(() => { if (draft === first) draft = null; redraw(); });
    void turnOn();
  }

  function sync() {
    if (_step === "connect" && isConnected()) _step = "";
    const { on, lost, group } = reminders.state(), where = place(), blocked = where === "ok" && denied(), online = navigator.onLine;
    // A browser tab shares what the installed app stored: notifications already on can be changed and turned off there too.
    const usable = on || (where === "ok" && !blocked), moving = _step === "moving";
    drawNotice(notice, on ? "ok" : where, blocked && !on, lost && !on && !turningOn);
    master.input.checked = on || turningOn;
    // Turning off works anywhere, also without a connection (설계 §9.4).
    masterSet.disabled = turningOn || !usable || (moving && !on);
    // The shared times are on the server, and only a device that is registered there can read and change them.
    list.disabled = !usable || !online || turningOn || (!!group && !on) || moving;
    offline.hidden = online || !usable;
    offShared.hidden = !usable || !online || !group || on || turningOn;
    scopeSet.disabled = !usable || !online || turningOn || moving;
    // Under way it shows what was pressed; not saved, it goes back.
    const shared = moving ? _toAll : !!group;
    scope.input.checked = shared;
    connect.hidden = _step !== "connect";
    scopeText.textContent = _step === "connect" ? "Google 계정을 연결해야 합니다."
      : moving ? "처리하는 중입니다."
      : shared ? "알림을 켠 모든 기기에 적용됩니다." : "이 기기에만 적용됩니다.";
    const coming = nextReminder(rows(), new Date(), sunsetAt);
    next.textContent = !usable ? "" : !coming && !(group && !on) ? "알림을 받을 기도를 켜고 시각을 정해 주세요."
      : on && coming ? `다음 알림은 ${nextText(coming)}입니다.` : lost || turningOn ? "" : "이 기기의 알림이 꺼져 있습니다.";   // lost: the notice above says it
    next.hidden = !next.textContent;
    for (const line of lines) line.set();
  }
  sync();   // before it is on the page, so a screen reader does not hear the lines it fills in as news
  target.append(notice,
    el("section", { className: "settings-section" }, el("div", { className: "settings-card reminder-devices" }, masterSet, scopeSet), next),
    el("section", { className: "settings-section" }, el("h2", { className: "settings-section-title", id: listId }, "알림 시각"), list, offline, offShared, foot, privacy));
  void reminders.refresh().then(() => tellReplaced()).catch(() => {});   // what another device changed
  return { sync, flush };
}

/** Chrome으로 설치한 컴퓨터의 앱인지. Chrome을 종료하면 푸시를 받지 못한다(설계 §3.4, §3.5). Edge는 종료한 뒤에도 받는다. */
function chromeApp() {
  const ua = navigator.userAgent;
  return window.install?.detectPlatform() === "installed" && /Chrome\//.test(ua) && !/Android|Edg\//.test(ua);
}

/** 거절한 알림을 다시 허용하는 길(설계 §6.5). */
function allowHow() {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) {
    return "기기의 ‘설정’ 앱에서 ‘알림’을 열고 이 앱의 알림을 허용한 뒤, 여기로 돌아와 다시 켜 주세요.";
  }
  return /Android/.test(ua) ? "기기의 설정에서 이 앱의 알림을 허용한 뒤 다시 켜 주세요." : "앱 창의 사이트 설정에서 알림을 허용한 뒤 다시 켜 주세요.";
}

/**
 * @param {HTMLElement} notice @param {ReturnType<typeof place>} where @param {boolean} blocked @param {boolean} lost
 */
function drawNotice(notice, where, blocked, lost) {
  const [title, text] = where === "install" ? [INSTALL_LEAD, ""] : where === "none" ? [CANNOT, ""]
    : blocked ? ["이 기기에서 알림이 꺼져 있습니다.", allowHow()] : lost ? ["이 기기의 알림이 꺼졌습니다.", "다시 켜 주세요."] : ["", ""];
  notice.hidden = !title;
  // Drawn again only when it changes, so a screen reader hears it once.
  if (notice.dataset.shown === title) return;
  notice.dataset.shown = title;
  notice.replaceChildren();
  if (!title) return;
  notice.append(el("p", { className: "reminder-notice-title" }, title));
  if (text) notice.append(el("p", {}, text));
  if (where === "install") {
    const btn = el("button", { type: "button", className: "profile-connect-btn", "aria-haspopup": "dialog" }, "앱 설치");
    btn.addEventListener("click", () => window.openInstallModal?.(INSTALL_LEAD));
    notice.append(btn);
  }
}

// ── 휴대폰의 `/settings/reminders` 화면 ──

/** @type {{ panel: HTMLElement, sync: () => void, flush: () => void } | null} */
let _view = null;

function renderRemindersView() {
  const $app = _$("app");
  window.setTitle(TITLE);
  _$("page-title").appendChild(makeBackButton(PATH));
  window.hideAudioBar();
  clearNode($app);
  const panel = el("div", { className: "settings-view reminders-view", role: "region", "aria-label": TITLE, tabindex: "-1" });
  $app.appendChild(panel);
  _view = { panel, ...buildScreen(panel, "reminders-view") };
}

// ── 큰 화면의 팝오버(profile-edit.js `openProfileEdit`과 같은 구조) ──

/** @type {{ panel: HTMLElement, body: HTMLElement, overlay: ReturnType<typeof window.appOverlay.createOverlay>, sync: () => void, flush: () => void } | null} */
let _popover = null;

/** 상단 바의 프로필 단추. 팝오버가 그 아래에 열린다. @returns {HTMLButtonElement | null} */
const barButton = () => document.querySelector("#settings-anchor .profile-btn");

/** @param {HTMLButtonElement} btn */
function buildPopover(btn) {
  const { panel, head, body } = window.appHelpers.buildSidePanel({
    className: "settings-popover reminders-popover", title: TITLE, id: "reminders-panel", onClose: () => overlay.close(),
  });
  panel.classList.remove("side-panel");   // a popover: no `.side-panel` rule applies to it
  panel.setAttribute("aria-modal", "true");
  const back = el("button", { type: "button", className: "settings-popover-back", "aria-label": "프로필 메뉴로 돌아가기" },
    window.appHelpers.headerIcon(window.appHelpers.HEADER_ICON_PATHS.back));
  // Closed first, so the menu takes the profile button as where its own focus returns
  back.addEventListener("click", () => { overlay.close(); reopenProfileMenu(btn, PATH); });
  head.prepend(back);
  body.tabIndex = -1;
  panel.addEventListener("click", (e) => e.stopPropagation());
  document.body.appendChild(panel);
  /** The address it was opened at: a redraw of the same address keeps it. @type {string | null} */
  let openedAt = null;
  const outside = outsidePressCloser(panel, () => overlay.close({ fromOutside: true }), "#notice-stack");
  const onResize = () => {
    if (!overlay.isOpen) return;
    // Became the small layout: the screen takes its place
    if (isSmallLayout() || btn.getClientRects().length === 0) { overlay.close(); window.navigate?.(PATH); return; }
    hangUnderProfileButton(panel, btn);
  };
  const overlay = window.appOverlay.createOverlay({
    panel,
    returnFocus: btn,
    staysOnNavigate: () => openedAt === location.pathname + location.search,
    onOpen: () => { openedAt = location.pathname + location.search; window.addEventListener("resize", onResize); outside.attach(); },
    onClose: () => { openedAt = null; window.removeEventListener("resize", onResize); outside.detach(); },
  });
  window.addEventListener("font-size:change", () => { if (overlay.isOpen) hangUnderProfileButton(panel, btn); });
  return { panel, body, overlay, sync: () => {}, flush: () => {} };
}

/** @param {boolean} [focusFirst] */
function openReminders(focusFirst = false) {
  const btn = barButton();
  if (!btn) return;
  _popover ??= buildPopover(btn);
  const { panel, body, overlay } = _popover;
  if (overlay.isOpen) return;
  window.closeProfileMenu?.();
  window.closeProfileEdit?.();
  window.closeSettings?.();
  window.closeChapterPopover?.();
  window.closeCalendarPicker?.();
  if (document.getElementById("bookmark-drawer")?.dataset.sideMode === "popover") window.closeBookmarkDrawer?.();
  Object.assign(_popover, buildScreen(body, "reminders-popover"));
  body.scrollTop = 0;
  hangUnderProfileButton(panel, btn);
  const opener = document.activeElement;
  overlay.open(opener instanceof HTMLElement && opener.matches("#settings-anchor .bell-btn") ? opener : btn);
  const first = focusFirst ? /** @type {HTMLElement | null} */ (body.querySelector("input, button")) : null;
  (first ?? panel).focus({ preventScroll: true });
}

/** 팝오버를 닫는다. 열려 있지 않거나 그 위에 다른 창이 있으면 false다(app.js의 Esc). */
function closeReminders() {
  if (!_popover?.overlay.isOpen || dialogOver(_popover.panel)) return false;
  _popover.overlay.close();
  return true;
}

// ── 함께 다시 그리기 ──

const screenShown = () => !!_view?.panel.isConnected || !!_popover?.overlay.isOpen;

/** 보이는 종과 화면을 지금 값으로 맞춘다. */
function redraw() {
  for (const btn of document.querySelectorAll(".bell-btn")) drawBell(/** @type {HTMLElement} */ (btn));
  if (_view?.panel.isConnected) _view.sync(); else _view = null;
  if (_popover?.overlay.isOpen) _popover.sync();
}

reminders.onChange(redraw);
// 로그인과 로그아웃, 다른 기기에서 받은 설정. 그룹을 그것에 맞춘다
onProfileChange(() => {
  redraw();
  onPlace();
  if (canPush() && (reminders.state().group || reminders.state().pending)) void reminders.settle().then(() => tellReplaced()).catch(() => {});
});
const placeText = () => JSON.stringify(window.appStorage.loadSunsetPlace());
let _place = placeText();
/**
 * 설정 「해 질 때 저녁기도」의 위치가 바뀌었거나 지워졌으면 서버의 차이도 고친다. 이 기기에서 바꾼 것은 이벤트 `sunset-place`(storage.js
 * `saveSunsetPlace`)로, 다른 기기에서 바꾼 것은 동기화가 끝난 뒤에 안다.
 * @param {boolean} [tell]  다른 창이 바꾼 것은 그 창이 서버에 알린다
 */
function onPlace(tell = true) {
  const before = _place;
  _place = placeText();
  if (_place === before) return;
  dropPlace();
  redraw();
  if (tell && canPush()) void reminders.placeChanged().then(() => { redraw(); tellReplaced(); }).catch(() => {});
}
window.addEventListener("sunset-place", () => onPlace());
window.addEventListener("storage", (e) => { if (e.key === "bible-sunset-place" || e.key === null) onPlace(false); });
window.addEventListener("online", redraw);
window.addEventListener("offline", redraw);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    redraw();   // the next one may have come
    tellReplaced();
    checkReminders();
  } else {
    _view?.flush();
    _popover?.flush();
  }
});

let _checkedAt = -Infinity;
/**
 * 이 기기의 구독을 확인한다(설계 §9.2). 앱을 열 때와 앱으로 돌아올 때다. 설치한 앱은 며칠씩 열린 채 남아, 열 때만으로는 하루 한 번이 되지 않는다.
 * 기기의 설정에서 권한을 거두고 돌아왔으면 바로 끄고 서버에서 지운다.
 */
function checkReminders() {
  if (!canPush()) return;
  const revoked = reminders.state().on && Notification.permission !== "granted";
  if (!revoked && Date.now() - _checkedAt < CHECK_EVERY_MS) return;
  _checkedAt = Date.now();
  // The worker is waited for before the lock is taken: after 「캐시 초기화」 it takes a while, and it may never come.
  void navigator.serviceWorker.ready.then(() => reminders.open()).then(() => tellReplaced()).catch(() => {});
}
// 설치할 수 있는 브라우저인지가 늦게 정해진다(`beforeinstallprompt`). 처음 한 번은 지금 값으로 바로 불러 아직 그린 것이 없다
window.install?.subscribe(redraw);

window.openReminders = openReminders;
window.closeReminders = closeReminders;
window.remindersOpen = () => !!_popover?.overlay.isOpen;
window.renderRemindersView = renderRemindersView;
window.checkReminders = checkReminders;

export { makeBellButton };
