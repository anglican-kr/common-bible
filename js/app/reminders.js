// @ts-check
"use strict";

// 전례독서 알림(ADR-109, 설계 docs/design/prayer-reminders.md)의 시간표와 구독의 판단. 화면의 줄과 서버의 값(§8.3)을 서로 바꾸고,
// 다음 알림을 찾고(§6.3), 서버의 응답과 앱을 열 때 할 일을 고른다(§8.3, §9.2). Pure functions: nothing here reads storage, the
// network or the clock on its own.

import { OFFICE_NAMES } from "./office-log.js";

/** @typedef {import("../types.js").ReminderKind} ReminderKind */
/** @typedef {import("../types.js").ReminderRow} ReminderRow */
/** @typedef {import("../types.js").ReminderRows} ReminderRows */
/** @typedef {import("../types.js").ReminderItem} ReminderItem */
/** @typedef {import("../types.js").NextReminder} NextReminder */
/** @typedef {import("../types.js").ReminderState} ReminderState */

// ── BEGIN REMINDERS ──
// 차례는 전례독서 화면의 탭과 같다
/** @type {readonly ReminderKind[]} */
const REMINDER_KINDS = ["eucharist", "morning", "midday", "evening", "compline"];
const EVERY_DAY = 127;   // 비트 0이 일요일
// 5시 전의 밤기도는 전날의 것이다(설계 §5, #1187 이슈). 서버의 rules.py와 같다
const NIGHT_END = 300;
const WEEKDAYS = ["일요일", "월요일", "화요일", "수요일", "목요일", "금요일", "토요일"];

/** @param {number} minute @param {Partial<ReminderRow>} [over] @returns {ReminderRow} */
function _row(minute, over = {}) {
  return { on: false, weekly: false, minute, days: EVERY_DAY, week: Array(7).fill(minute), ...over };
}

/** 처음 값(설계 §5). 모두 꺼져 있다. @returns {ReminderRows} */
function defaultRows() {
  return { eucharist: _row(660, { weekly: true, days: 1 }), morning: _row(390), midday: _row(720), evening: _row(1080), compline: _row(1290) };
}

/** @param {unknown} v @param {number} low @param {number} high @returns {boolean} */
function _isInt(v, low, high) {
  return Number.isInteger(v) && Number(v) >= low && Number(v) <= high;
}

/** @param {ReminderKind} kind @param {ReminderRow} row @returns {ReminderItem[]} */
function _itemsOf(kind, row) {
  if (!row.on) return [];
  if (!row.weekly) return [{ kind, minute: row.minute, days: EVERY_DAY }];
  /** @type {Map<number, number>} */
  const days = new Map();
  row.week.forEach((minute, d) => { if (row.days & (1 << d)) days.set(minute, (days.get(minute) || 0) | (1 << d)); });
  return [...days].sort((a, b) => a[0] - b[0]).map(([minute, bits]) => ({ kind, minute, days: bits }));
}

/** 서버에 보내는 시간표. 켠 줄만 보내고, 꺼 둔 줄의 시각은 기기만 기억한다. @param {ReminderRows} rows @returns {ReminderItem[]} */
function planItems(rows) {
  return REMINDER_KINDS.flatMap((kind) => _itemsOf(kind, rows[kind]));
}

/**
 * 서버가 준 시간표. 약속(설계 §8.3)과 다르면 null이다.
 * @param {unknown} v @returns {ReminderItem[] | null}
 */
function readItems(v) {
  if (!Array.isArray(v)) return null;
  /** @type {Record<string, number>} */
  const used = {};
  /** @type {ReminderItem[]} */
  const items = [];
  for (const it of v) {
    if (!it || !REMINDER_KINDS.includes(it.kind) || !_isInt(it.minute, 0, 1439) || !_isInt(it.days, 1, EVERY_DAY)) return null;
    if ((used[it.kind] || 0) & it.days) return null;
    used[it.kind] = (used[it.kind] || 0) | it.days;
    items.push({ kind: it.kind, minute: it.minute, days: it.days });
  }
  return items;
}

/**
 * 서버의 시간표를 줄에 옮긴다. 거기 없는 기도는 끄고 시각은 남긴다. 값이 같은 줄은 그대로 두어, 「요일별」로 둔 줄이 요일마다 시각이
 * 같다고 「모든 날」로 바뀌지 않는다.
 * @param {ReminderRows} rows @param {ReminderItem[]} items @returns {ReminderRows}
 */
function applyItems(rows, items) {
  const next = { ...rows };
  for (const kind of REMINDER_KINDS) {
    const row = rows[kind], mine = items.filter((it) => it.kind === kind).sort((a, b) => a.minute - b.minute);
    if (!mine.length) next[kind] = { ...row, on: false };
    else if (JSON.stringify(_itemsOf(kind, row)) === JSON.stringify(mine)) next[kind] = row;
    else if (mine[0].days === EVERY_DAY) next[kind] = { ...row, on: true, weekly: false, minute: mine[0].minute };
    else {
      const week = row.week.map((minute, d) => mine.find((it) => it.days & (1 << d))?.minute ?? minute);
      next[kind] = { ...row, on: true, weekly: true, days: mine.reduce((bits, it) => bits | it.days, 0), week };
    }
  }
  return next;
}

/** 기기에 저장한 줄. 깨진 줄은 처음 값으로 읽는다. @param {any} v @returns {ReminderRows} */
function readRows(v) {
  const rows = defaultRows();
  for (const kind of REMINDER_KINDS) {
    const row = v && v[kind];
    if (!row || typeof row.on !== "boolean" || typeof row.weekly !== "boolean" || !_isInt(row.minute, 0, 1439) || !_isInt(row.days, 0, EVERY_DAY)) continue;
    if (!Array.isArray(row.week) || row.week.length !== 7 || !row.week.every((/** @type {unknown} */ m) => _isInt(m, 0, 1439))) continue;
    rows[kind] = { on: row.on, weekly: row.weekly, minute: row.minute, days: row.days, week: [...row.week] };
  }
  return rows;
}

/** 「오전 6:30」. 서버가 알림의 제목에 쓰는 표기와 같다(messages.py `clock_text`). @param {number} minute @returns {string} */
function clockText(minute) {
  const h = Math.floor(minute / 60);
  return `${h < 12 ? "오전" : "오후"} ${h % 12 || 12}:${String(minute % 60).padStart(2, "0")}`;
}

/**
 * 지금부터 처음 오는 알림. `ahead`는 며칠 뒤인지, `weekday`는 알림이 오는 날의 요일이다. 켠 줄이 없으면 null이다.
 * @param {ReminderRows} rows @param {Date} now  기기의 시각 @returns {NextReminder | null}
 */
function nextReminder(rows, now) {
  const items = planItems(rows), passed = now.getHours() * 60 + now.getMinutes();
  for (let ahead = 0; ahead <= 7; ahead++) {
    const weekday = (now.getDay() + ahead) % 7;
    const due = items.filter((it) => {
      const day = it.kind === "compline" && it.minute < NIGHT_END ? (weekday + 6) % 7 : weekday;
      return it.days & (1 << day) && (ahead > 0 || it.minute > passed);
    });
    if (!due.length) continue;
    // The sort is stable and the items are in tab order, so a tie goes to the earlier tab.
    const { kind, minute } = due.sort((a, b) => a.minute - b.minute)[0];
    return { kind, minute, ahead, weekday };
  }
  return null;
}

/** 「오늘 오후 6:00 저녁기도」(설계 §6.3). @param {NextReminder} next @returns {string} */
function nextText({ kind, minute, ahead, weekday }) {
  const day = ahead === 0 ? "오늘" : ahead === 1 ? "내일" : (ahead === 7 ? "다음 주 " : "") + WEEKDAYS[weekday];
  return `${day} ${clockText(minute)} ${OFFICE_NAMES[kind]}`;
}

/** `Date.getTimezoneOffset()`의 값을 서버가 받는 시차(「+09:00」)로. @param {number} behind  UTC보다 늦은 분 @returns {string} */
function offsetText(behind) {
  const m = Math.abs(behind);
  return `${behind > 0 ? "-" : "+"}${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/**
 * 서버의 응답에 따라 앱이 할 일(설계 §8.3의 오류 표).
 * - "ok" 받아들였다  - "absent" 알림 서비스가 없는 서버다(앱의 문서가 왔다)
 * - "tz" 시간대를 시차로 다시 보낸다  - "gone" 없는 구독이라 다시 등록한다  - "token" 구독을 해지하고 새로 구독한다
 * - "changed" 다른 기기가 시간표를 고쳤다  - "refused" 켜지 못한다  - "later" 잠깐의 실패다
 * @param {number} status  응답이 없으면 0 @param {string} type  Content-Type @param {any} body  JSON 본문이나 null
 * @returns {"ok" | "absent" | "tz" | "gone" | "token" | "changed" | "refused" | "later"}
 */
function replyKind(status, type, body) {
  if (status === 0 || status === 408 || status === 429 || status >= 500) return "later";
  if (/^\s*text\/html/i.test(type)) return "absent";
  if (status === 204) return "ok";
  // A success whose body cannot be read is no success: a deletion counted as done here would drop the token it needs.
  if (status >= 200 && status < 300) return body ? "ok" : "later";
  if (status === 404) return "gone";
  const error = body && body.error;
  if (status === 409 && error === "token") return "token";
  if (status === 409 && body && readItems(body.items) && _isInt(body.rev, 0, Number.MAX_SAFE_INTEGER)) return "changed";
  return status === 400 && error === "tz" ? "tz" : "refused";
}

/**
 * 앱을 열 때 할 일을 차례로(설계 §9.2). 없으면 빈 배열이다.
 * - 켜져 있을 때: "off" 권한이 없어 끈다(「끌 때」와 같이 해지하고 서버에서 지운다), "subscribe" 다시 구독한다, "register" 다시 등록한다,
 *   "check" 하루에 한 번 확인한다
 * - 꺼져 있을 때: "release" 해지하지 못한 구독을 해지한다
 * - 언제나: "delete" 서버에서 지우지 못한 구독을 하루에 한 번 다시 지운다. 앞의 일이 실패해도 한다
 * @param {Pick<ReminderState, "on" | "endpoint" | "tz" | "checked" | "gone">} state  기기에 저장한 값
 * @param {{ endpoint: string | null, granted: boolean, tz: string, offset: string, today: string }} here  지금 브라우저의 구독, 권한,
 *   시간대의 이름과 시차, 기기의 날짜
 * @returns {("off" | "subscribe" | "register" | "check" | "release" | "delete")[]}
 */
function openSteps(state, here) {
  /** @type {ReturnType<typeof openSteps>} */
  const steps = [];
  if (!state.on) {
    if (here.endpoint) steps.push("release");
  } else if (!here.granted) steps.push("off");
  else if (!here.endpoint) steps.push("subscribe");
  else if (here.endpoint !== state.endpoint || (state.tz !== here.tz && state.tz !== here.offset)) steps.push("register");
  else if (state.checked !== here.today) steps.push("check");
  const { gone } = state;
  if (gone && gone.tried !== here.today && !(state.on && gone.endpoint === here.endpoint)) steps.push("delete");
  return steps;
}
// ── END REMINDERS ──

export { REMINDER_KINDS, defaultRows, planItems, readItems, applyItems, readRows, clockText, nextReminder, nextText, offsetText, replyKind, openSteps };
