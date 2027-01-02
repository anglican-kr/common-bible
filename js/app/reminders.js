// @ts-check
"use strict";

// 전례독서 알림(ADR-109, 설계 docs/design/prayer-reminders.md)의 시간표와 구독의 판단. 화면의 줄과 서버의 값(§8.3)을 서로 바꾸고,
// 다음 알림을 찾고(§6.3), 서버의 응답과 앱을 열 때 할 일을 고르고(§8.3, §9.2), 구독을 만들고 고치고 해지한다. 화면은 reminders-ui.js다.
// The REMINDERS block reads no storage, network or clock on its own; `createReminders` gets them as an argument, and the
// one the app uses is made at the end.

import { OFFICE_NAMES } from "./office-log.js";
import { sunsetMinutes } from "./sunset.js";

/** @typedef {import("../types.js").ReminderKind} ReminderKind */
/** @typedef {import("../types.js").ReminderRow} ReminderRow */
/** @typedef {import("../types.js").ReminderRows} ReminderRows */
/** @typedef {import("../types.js").ReminderItem} ReminderItem */
/** @typedef {import("../types.js").NextReminder} NextReminder */
/** @typedef {import("../types.js").ReminderState} ReminderState */
/** @typedef {import("../types.js").ReminderEnv} ReminderEnv */
/** @typedef {import("../types.js").ReminderSunset} ReminderSunset */
/** @typedef {import("../types.js").SunsetPlace} SunsetPlace */
/** @typedef {import("../types.js").ReminderResult} ReminderResult */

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

// ── 저녁기도를 해 지는 시각에 맞추기(설계 §5.1) ──
// 기준은 기기의 시간대의 대표 도시이고 서버가 정한다. 위치를 저장한 기기는 그곳의 오늘 해 지는 시각을 서버로 보내고, 서버는 대표 도시와의
// 차이만 적는다. 위치는 보내지 않는다. 화면의 시각은 서버가 쓰는 것(대표 도시와 차이)으로 똑같이 계산한다

/** @param {Date} d  기기의 시각 @returns {string} "YYYY-MM-DD" */
function dayKey(d) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** 그날 정오에 기기의 시각이 UTC보다 앞선 분. @param {string} day */
const _offsetOn = (day) => -new Date(`${day}T12:00:00`).getTimezoneOffset();

/** 그날 그곳에서 해 지는 기기의 시각. 지지 않으면 null이다. @param {string} day @param {number} lat @param {number} lon @returns {number | null} */
function _sunsetIn(day, lat, lon) {
  const minute = sunsetMinutes(day, lat, lon, _offsetOn(day));
  return minute !== null && _isInt(minute, 0, 1439) ? minute : null;
}

/**
 * 해 지는 시각에 맞춘 알림이 그날 가는 시각.
 * @param {string} day @param {ReminderSunset | undefined} used  서버가 쓰는 기준 @param {SunsetPlace | null} place  설정 「해 질 때 저녁기도」가
 *   저장한 위치 @param {string} zone  기기의 시간대
 * @returns {number | null | undefined}  null: 그날은 정해 둔 시각에 간다. undefined: 서버의 기준을 아직 받지 않았다
 */
function sunsetOn(day, used, place, zone) {
  if (used && used.zone === zone) {
    const base = used.city && _sunsetIn(day, ...used.city), minute = base === null ? null : base + used.sun;
    return _isInt(minute, 0, 1439) ? minute : null;   // past midnight in the west of a wide time zone: the server does the same
  }
  return (place && place.zone === zone ? _sunsetIn(day, place.lat, place.lon) : null) ?? undefined;
}

/** 해 지는 시각에 가는 알림이 있는지. 저녁기도를 꺼 두었으면 없다. @param {ReminderRows} rows */
const _follows = (rows) => planItems(rows).some((it) => it.sunset);

/**
 * 서버에 함께 보내는 이 기기의 오늘 해 지는 시각(UTC의 분). 위치가 없으면 null이고, 서버가 차이를 지운다. 다른 시간대에서 저장한 위치면 보내지
 * 않는다. 다른 기기가 여행한 곳에서 위치를 새로 확인했을 때, 집의 기기는 전의 차이를 그대로 쓴다.
 * @param {ReminderRows} rows @param {SunsetPlace | null} place @param {string} day @param {string} zone
 * @returns {{ sunset?: number | null }}
 */
function sunsetToSend(rows, place, day, zone) {
  if (!_follows(rows) || (place && place.zone !== zone)) return {};
  const minute = place && _sunsetIn(day, place.lat, place.lon);
  return { sunset: minute === null ? null : Date.parse(`${day}T00:00:00Z`) / 60_000 + minute - _offsetOn(day) };
}

/** 서버가 알린 기준. 맞추지 않은 시간표이거나 약속과 다르면 없다. @param {any} v @param {string} zone @returns {ReminderSunset | undefined} */
function readSunset(v, zone) {
  if (!v || !_isInt(v.sun, -1439, 1439)) return undefined;
  const { city, sun } = v;
  if (city === null) return { zone, city, sun };
  const ok = Array.isArray(city) && city.length === 2 && city.every(Number.isFinite) && Math.abs(city[0]) <= 90 && Math.abs(city[1]) <= 180;
  return ok ? { zone, city: [city[0], city[1]], sun } : undefined;
}

/** @param {ReminderKind} kind @param {ReminderRow} row @returns {ReminderItem[]} */
function _itemsOf(kind, row) {
  if (!row.on) return [];
  if (row.sunset) {
    const days = row.weekly ? row.days : EVERY_DAY;
    return days ? [{ kind, minute: row.minute, days, sunset: true }] : [];
  }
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
    if ("sunset" in it && (it.sunset !== true || it.kind !== "evening" || v.filter((other) => other?.kind === it.kind).length > 1)) return null;
    items.push({ kind: it.kind, minute: it.minute, days: it.days, ...(it.sunset ? { sunset: true } : {}) });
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
    const mine = items.filter((it) => it.kind === kind).sort((a, b) => a.minute - b.minute), sunset = mine[0]?.sunset;
    if (!mine.length) { next[kind] = { ...rows[kind], on: false }; continue; }
    const { sunset: _, ...row } = rows[kind];
    if (JSON.stringify(_itemsOf(kind, rows[kind])) === JSON.stringify(mine)) next[kind] = rows[kind];
    else if (sunset) next[kind] = { ...row, on: true, weekly: mine[0].days !== EVERY_DAY, minute: mine[0].minute, days: mine[0].days, sunset };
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
    rows[kind] = { on: row.on, weekly: row.weekly, minute: row.minute, days: row.days, week: [...row.week], ...(kind === "evening" && row.sunset === true ? { sunset: true } : {}) };
  }
  return rows;
}

/** 「오전 6:30」. 서버가 알림의 제목에 쓰는 표기와 같다(messages.py `clock_text`). @param {number} minute @returns {string} */
function clockText(minute) {
  const h = Math.floor(minute / 60);
  return `${h < 12 ? "오전" : "오후"} ${h % 12 || 12}:${String(minute % 60).padStart(2, "0")}`;
}

/** 알리는 요일의 이름: 「모든 날」, 「평일」, 「주말」, 「일요일」, 「월·수·금요일」. @param {number} days @returns {string} */
function _daysText(days) {
  if (days === EVERY_DAY) return "모든 날";
  if (days === 0b0111110) return "평일";
  if (days === 0b1000001) return "주말";
  const names = WEEKDAYS.filter((_, d) => days & (1 << d));
  return names.map((name, i) => (i < names.length - 1 ? name[0] : name)).join("·");
}

/**
 * 줄의 요약(설계 §6.2). 꺼 둔 줄도 켜면 쓸 시각을 보인다. 해 지는 시각에 맞춘 줄은 「모든 날 해 질 때 (오늘 오후 5:24)」다.
 * @param {ReminderRow} row @param {number} [weekday]  오늘의 요일 @param {number | null} [sunset]  오늘의 해 지는 시각(`sunsetOn`) @returns {string}
 */
function planSummary(row, weekday = 0, sunset) {
  const items = _itemsOf("evening", { ...row, on: true });
  if (row.sunset && sunset !== null && items.length) {
    return `${_daysText(items[0].days)} 해 질 때${sunset !== undefined && items[0].days & (1 << weekday) ? ` (오늘 ${clockText(sunset)})` : ""}`;
  }
  return items.map((it) => `${_daysText(it.days)} ${clockText(it.minute)}`).join(", ") || "알리지 않음";
}

/**
 * 지금부터 처음 오는 알림. `ahead`는 며칠 뒤인지, `weekday`는 알림이 오는 날의 요일이다. 켠 줄이 없으면 null이다.
 * @param {ReminderRows} rows @param {Date} now  기기의 시각 @param {(day: string) => number | null | undefined} [sunset]  그날의 해 지는 시각
 * @returns {NextReminder | null}
 */
function nextReminder(rows, now, sunset = () => null) {
  const plan = planItems(rows), passed = now.getHours() * 60 + now.getMinutes();
  for (let ahead = 0; ahead <= 7; ahead++) {
    const weekday = (now.getDay() + ahead) % 7;
    const day = dayKey(new Date(now.getFullYear(), now.getMonth(), now.getDate() + ahead));
    const items = plan.map((it) => (it.sunset ? { ...it, minute: sunset(day) ?? it.minute } : it));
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
/** 기기에 저장한 값(설계 §9.3). 없거나 깨진 칸은 처음 값으로 읽는다. @param {string | null} text @returns {ReminderState} */
function readState(text) {
  /** @type {any} */
  let v = null;
  try { v = JSON.parse(text || "null"); } catch { /* the first values */ }
  if (!v || typeof v !== "object") v = {};
  /** @param {unknown} s */
  const str = (s) => (typeof s === "string" ? s : "");
  const { gone } = v, sunset = v.sunset && readSunset(v.sunset, str(v.sunset.zone));
  return {
    on: v.on === true, lost: v.lost === true, rows: readRows(v.rows), rev: _isInt(v.rev, 0, Number.MAX_SAFE_INTEGER) ? v.rev : 0,
    token: str(v.token), endpoint: str(v.endpoint) || null, tz: str(v.tz), checked: str(v.checked) || null,
    gone: gone && str(gone.endpoint) && str(gone.token) ? { endpoint: gone.endpoint, token: gone.token, tried: str(gone.tried) } : null,
    group: str(v.group), owner: str(v.owner), pending: v.pending === true, ...(v.mine && typeof v.mine === "object" ? { mine: readRows(v.mine) } : {}),
    ...(sunset ? { sunset } : {}),
  };
}

/** base64url로 쓴 공개 키의 바이트. @param {string} key @returns {Uint8Array<ArrayBuffer>} */
function _keyBytes(key) {
  return Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
}

/**
 * 구독의 공개 키가 서버의 것과 같은지. 브라우저가 키를 알려 주지 않으면 같은 것으로 본다.
 * @param {ArrayBuffer | null | undefined} mine @param {string} key @returns {boolean}
 */
function sameKey(mine, key) {
  if (!mine) return true;
  const a = new Uint8Array(mine), b = _keyBytes(key);
  return a.length === b.length && a.every((byte, i) => byte === b[i]);
}

/**
 * 이 기기의 구독과 시간표를 관리한다(설계 §9.2). 값은 늘 저장소에서 다시 읽는다. 같은 기기의 다른 창이 고칠 수 있다.
 * @param {ReminderEnv} env
 */
function createReminders(env) {
  /** @type {Set<() => void>} */
  const listeners = new Set();
  const state = () => readState(env.load());
  /** @param {Partial<ReminderState>} patch */
  function put(patch) {
    env.save(JSON.stringify({ ...state(), ...patch }));
    changed();
  }
  const changed = () => { for (const fn of listeners) fn(); };

  /**
   * @param {string} method @param {string} path @param {object} [body]
   * @returns {Promise<{ kind: ReturnType<typeof replyKind>, body: any }>}
   */
  async function call(method, path, body) {
    try {
      const res = await env.fetch(`/api/push/${path}`, {
        method, cache: "no-store", signal: env.signal(),
        // Only a deletion goes on after the page closes. A registration must not: the token that can delete it would be lost.
        keepalive: method === "DELETE",
        ...(body ? { headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) } : {}),
      });
      const type = res.headers.get("content-type") || "";
      const out = type.includes("json") ? await res.json().catch(() => null) : null;
      return { kind: replyKind(res.status, type, out), body: out };
    } catch {
      return { kind: "later", body: null };   // no connection, or the time ran out
    }
  }

  /** 모든 기기의 시간표면 그룹 식별자를 함께 보낸다(설계 §8.2). @param {ReminderState} s */
  const withGroup = async (s) => (s.group ? { group: await env.groupId(s.group, s.owner) } : {});

  /** 해 지는 시각에 맞춘 시간표면 이 기기의 오늘 해 지는 시각을 함께 보낸다. @param {ReminderRows} rows */
  const withSunset = (rows) => (withheld ? {} : sunsetToSend(rows, env.place(), env.today(), env.tz()));
  let withheld = false;
  /** @param {any} body  서버의 답 */
  const sunsetOf = (body) => ({ sunset: readSunset(body.sunset, env.tz()) });
  /** 서버에 등록한 뒤 시간대가 바뀌었다. 그대로 해 지는 시각을 보내면 서버가 앞의 시간대의 도시와 견준다. @param {ReminderState} s */
  const moved = (s) => s.tz !== env.tz() && s.tz !== env.offset();
  /**
   * 다른 기기가 맞춘 시간표를 답으로 처음 받았으면, 보내지 못한 이 기기의 시각을 이어서 알린다. 없으면 서버에 남은 옛 차이를 지운다.
   * @param {object} sent  보낸 요청에 더한 것(`withSunset`)
   */
  async function catchUp(sent) {
    const { on, rows } = state();
    if (!on || !_follows(rows) || "sunset" in sent) return;
    if (!withheld && !("sunset" in withSunset(rows))) return;   // a place from another time zone
    put({ checked: null });
    if (withheld) return;   // told when the app opens next, if it still follows the sunset
    await check();
  }

  const manager = async () => (await env.registration()).pushManager;
  const current = async () => (await manager()).getSubscription();

  /** 브라우저의 구독을 해지한다. 하지 못하면 앱을 열 때 다시 한다(`openSteps`의 "release"). */
  async function release() {
    try { await (await current())?.unsubscribe(); } catch { /* tried again when the app opens */ }
  }

  /**
   * 서버에 남은 구독을 지운다. 연결하지 못했으면 적어 두고 하루에 한 번 다시 지운다.
   * @param {{ endpoint: string, token: string } | null} [target]
   */
  async function forget(target = state().gone) {
    if (!target) return;
    const { endpoint, token } = target, { kind } = await call("DELETE", "subscription", { endpoint, token });
    // "token": the server holds this endpoint with another token, so this one can never delete it.
    if (kind !== "ok" && kind !== "gone" && kind !== "token") put({ gone: { endpoint, token, tried: env.today() } });
    else if (state().gone?.token === token) put({ gone: null });
  }

  /**
   * 브라우저에서 구독하고 서버에 등록한다. 지금의 구독을 쓸 수 있으면 그대로 쓴다.
   * @param {ReminderRows} rows
   * @param {{ fresh?: boolean, retry?: boolean, keyReply?: ReturnType<typeof call>, wasOn?: boolean }} [how]  `fresh`: 지금의 구독을
   *   해지하고 새로 만든다. `retry`: 토큰이 어긋나면 새 구독으로 한 번 더 한다. `wasOn`: 시작할 때 켜져 있었다. 그사이 껐으면 등록하지 않는다
   * @returns {Promise<ReminderResult>}
   */
  async function join(rows, { fresh = false, retry = true, keyReply = call("GET", "key"), wasOn = state().on } = {}) {
    const turnedOff = () => wasOn && !state().on;
    const k = await keyReply, key = k.body && k.body.key;
    if (k.kind !== "ok") return k.kind === "later" || k.kind === "absent" ? k.kind : "refused";
    if (typeof key !== "string") return "later";
    /** @type {PushSubscription | null} */
    let sub;
    try {
      const pm = await manager();
      sub = await pm.getSubscription();
      if (sub && (fresh || !sameKey(sub.options.applicationServerKey, key))) { await sub.unsubscribe(); sub = null; }
      sub ??= await pm.subscribe({ userVisibleOnly: true, applicationServerKey: _keyBytes(key) });
    } catch (e) {
      // Anything but a refusal is the push service out of reach.
      return /** @type {Error} */ (e).name === "NotAllowedError" ? "refused" : "later";
    }
    if (turnedOff()) { await release(); return "later"; }   // while the key was on its way
    const { endpoint } = sub, { p256dh, auth } = /** @type {Record<string, string>} */ (sub.toJSON().keys);
    const s = state(), group = await withGroup(s);
    if (s.group && (env.signedOut() || env.account() !== s.owner)) return "later";   // signed out while the key was on its way
    // The devices' timetable may not follow the sunset, whatever this one's does: told once it is known (`catchUp`).
    const sunset = s.group ? {} : withSunset(rows);
    const mine = s.endpoint === endpoint && s.token;
    const old = mine ? null : s.endpoint && s.token ? { endpoint: s.endpoint, token: s.token } : s.gone && { endpoint: s.gone.endpoint, token: s.gone.token };
    /** @param {string} tz */
    const send = (tz) => call("PUT", "subscription", {
      endpoint, keys: { p256dh, auth }, tz, items: planItems(rows), ...sunset, ...group, ...(mine ? { token: s.token } : {}), ...(old ? { replaces: old } : {}),
    });
    let tz = env.tz(), reply = await send(tz);
    if (reply.kind === "tz") { tz = env.offset(); reply = await send(tz); }
    const { kind, body } = reply;
    if (kind === "token" && retry) return join(rows, { fresh: true, retry: false, keyReply: Promise.resolve(k), wasOn });
    if (kind !== "ok") return kind === "later" || kind === "absent" ? kind : "refused";
    const items = readItems(body.items);
    if (!items || typeof body.token !== "string" || !_isInt(body.rev, 0, Number.MAX_SAFE_INTEGER)) return "later";
    const off = turnedOff();   // while the server was answering
    const now = applyItems(rows, items), before = state().mine;
    if (!off) put({ on: true, lost: false, rows: now, mine: before && !samePlan(before, now) ? before : undefined, rev: body.rev, token: body.token, endpoint, tz, checked: env.today(), gone: null, pending: false, ...sunsetOf(body) });
    if (!off && state().token === body.token) { await catchUp(sunset); return "ok"; }
    // Turned off meanwhile, or the storage is full: the subscription just made must not stay.
    await Promise.all([release(), forget({ endpoint, token: body.token })]);
    return "later";
  }

  /**
   * 켜 둔 알림을 다시 등록한다. 브라우저나 서버가 거절하면 끄고 다시 켜야 한다고 적는다.
   * @param {ReminderRows} rows @param {{ fresh?: boolean }} [how] @returns {Promise<ReminderResult>}
   */
  async function rejoin(rows, how) {
    if (!state().on) return "later";   // turned off while the request before this one was under way
    const result = await join(rows, how);
    if (result === "refused") await leave(true);
    return result;
  }

  /**
   * 알림을 켠다. 사용자가 누른 처리 안에서 호출한다. WebKit은 그때만 권한을 묻는다(설계 §6.4).
   * - "denied" 거절했다  - "dismissed" 묻는 창을 그냥 닫았다  - 나머지는 `join`의 결과
   * @returns {Promise<ReminderResult | "denied" | "dismissed">}
   */
  async function turnOn() {
    if (env.permission() === "denied") return "denied";
    const asked = env.requestPermission(), keyReply = call("GET", "key");
    const answer = await asked;
    if (answer !== "granted") return answer === "denied" ? "denied" : "dismissed";
    return env.lock(async () => {
      await settled();   // signed out since 「모든 기기」 was chosen: not into that account's timetable
      const s = state();
      if (s.on && s.endpoint && (await current())?.endpoint === s.endpoint) return "ok";   // another window turned it on first
      const result = await join(s.rows, { fresh: true, keyReply });
      if (result !== "ok") await release();   // no subscription the server does not know of stays behind
      return result;
    });
  }

  /**
   * 끈다. 꺼진 것을 먼저 적고, 해지와 지우기를 함께 시작한다. 곧바로 앱을 닫아도 지우는 요청은 나간다. 앞선 요청을 기다리지 않으므로, 그 요청이
   * 끝난 뒤에 켜진 것으로 적지 않는지는 `join`과 `rejoin`이 본다.
   * @param {boolean} lost  사용자가 끈 것이 아니라 꺼진 것을 알았다
   */
  async function leave(lost) {
    const s = state(), target = s.endpoint && s.token ? { endpoint: s.endpoint, token: s.token } : s.gone;
    put({ on: false, lost, token: "", endpoint: null, checked: null, pending: false, gone: target && { ...target, tried: "" } });
    if (state().on) { env.clear(); changed(); }   // the storage is full: what it holds still says on
    await Promise.all([release(), forget(target)]);
  }

  /** @type {ReminderRows | null} */
  let wanted = null;
  /** @type {Promise<ReminderResult | "changed"> | null} */
  let sending = null;

  /**
   * 시간표를 서버에 저장한다. 맞추기나 저녁기도를 끄는 저장이면 끝날 때까지 해 지는 시각을 보내지 않는다. 기기에는 아직 맞춘 시간표가 적혀 있어,
   * 저장하기 전이나 부딪힌 뒤에 다시 등록하면 시각이 실린다. 모두 `env.lock` 안이라 다른 일과 겹치지 않는다.
   * @param {ReminderRows} rows @param {ReminderState} seen @returns {Promise<ReminderResult | "changed">}
   */
  async function sendPlan(rows, seen) {
    withheld = _follows(state().rows) && !_follows(rows);
    try { return await savePlan(rows, seen); } finally { withheld = false; }
  }

  /** @param {ReminderRows} rows @param {ReminderState} seen @returns {Promise<ReminderResult | "changed">} */
  async function savePlan(rows, seen) {
    if (!(await settled())) return "later";   // still on the other devices' timetable, which is not this one's to change
    const s = state();
    // `rows` is the whole timetable as the person saw it. Sent with the newer `rev`, it would undo what came in since.
    if (!samePlan(s.rows, seen.rows)) return "changed";
    if (s.group && !seen.group) return "later";   // meant for this device only, which is back with the others
    // Off, with the others' timetable still to come: what is chosen now is what it will replace.
    const own = !s.on && s.group && (!s.mine || samePlan(s.mine, s.rows)) && planItems(rows).length ? rows : s.mine;
    if (!s.on || samePlan(s.rows, rows)) { put({ rows, mine: own }); return "ok"; }
    if (moved(s)) {
      const result = await rejoin(s.rows);
      return result === "ok" ? savePlan(rows, seen) : result;
    }
    const { kind, body } = await call("PUT", "plan", { endpoint: s.endpoint, token: s.token, ...await withGroup(s), rev: s.rev, items: planItems(rows), ...withSunset(rows) });
    if (kind === "ok" && _isInt(body.rev, 0, Number.MAX_SAFE_INTEGER)) { put({ rows, rev: body.rev, ...sunsetOf(body) }); return "ok"; }
    if (kind === "changed") { put({ rows: applyItems(s.rows, readItems(body.items) || []), rev: body.rev, ...sunsetOf(body) }); await catchUp({}); return "changed"; }   // refused, so the sunset in it was not taken either
    // "group": the server has this subscription on another timetable. Registering again puts it on the right one.
    if (kind === "gone" || kind === "token" || (body && body.error === "group")) {
      const result = await rejoin(rows, { fresh: kind === "token" });
      // The other devices' timetable was there already, and it is used instead of what was just chosen.
      return result === "ok" && !samePlan(state().rows, rows) ? "changed" : result;
    }
    return kind === "absent" || kind === "refused" ? kind : "later";
  }

  /**
   * 시간표를 고친다. 켜져 있으면 서버가 받아들인 뒤에 기기에 적는다. 보내는 동안 또 고치면 마지막 것만 이어서 보낸다.
   * @param {ReminderRows} rows @param {ReminderState} [seen]  고치기 시작할 때의 값. 그 뒤에 시간표가 바뀌었으면 보내지 않고 "changed"다
   * @returns {Promise<ReminderResult | "changed">}
   */
  function setRows(rows, seen = state()) {
    wanted = rows;
    return sending ??= (async () => {
      /** @type {ReminderResult | "changed"} */
      let result = "ok";
      try {
        while (wanted && result === "ok") {
          const next = wanted;
          wanted = null;
          result = await env.lock(async () => {
            const sent = await sendPlan(next, seen);
            seen = state();   // what was chosen meanwhile started from the rows just sent
            return sent;
          });
        }
      } catch {
        result = "later";
      } finally {
        wanted = null;   // after a failure the screen shows the stored rows again, so what was chosen meanwhile goes too
        sending = null;
      }
      return result;
    })();
  }

  /** 하루에 한 번의 확인(설계 §9.2). */
  async function check() {
    const sub = await current(), group = await withGroup(state()), s = state(), sunset = withSunset(s.rows);
    if (!s.on) return;   // turned off meanwhile, which waits for nothing. Nothing is awaited from here to the request
    if (moved(s)) { await rejoin(s.rows); return; }
    const { kind, body } = await call("POST", "check", { endpoint: s.endpoint, token: s.token, tz: s.tz, ...sunset, ...group });
    if (!state().on) return;
    if (kind === "gone" || kind === "token") { await rejoin(s.rows, { fresh: kind === "token" }); return; }
    const items = kind === "ok" ? readItems(body.items) : null;
    if (!items || typeof body.key !== "string" || !_isInt(body.rev, 0, Number.MAX_SAFE_INTEGER)) return;
    if (sub && !sameKey(sub.options.applicationServerKey, body.key)) { await rejoin(s.rows); return; }
    put({ rows: applyItems(s.rows, items), rev: body.rev, checked: env.today(), ...sunsetOf(body) });
    await catchUp(sunset);
  }

  /** 앱을 열 때 할 일을 한다(`openSteps`). 쓴 적이 없는 기기에서는 아무것도 보내지 않는다. */
  async function open() {
    await env.lock(async () => {
      const apart = !(await settled());   // the server may still have this device on another timetable
      const s = state(), sub = await current();
      const here = { endpoint: sub ? sub.endpoint : null, granted: env.permission() === "granted", tz: env.tz(), offset: env.offset(), today: env.today() };
      for (const step of openSteps(s, here)) {
        if (step === "off") await leave(true);
        else if (step === "release") await release();
        else if (step === "delete") await forget();
        else if (step === "check") { if (!apart) await check(); }
        else await rejoin(s.rows);
      }
    });
  }

  // ── 모든 기기(설계 §6.2, §8.2, §9.2) ──
  // `group`은 기기들이 함께 가진 그룹 비밀값이다. Drive로 동기화한다. `owner`는 그것을 고를 때의 계정이다. 서버에는 둘에서 파생한 그룹
  // 식별자를 보내고(`env.groupId`), 같은 식별자를 보낸 기기들이 시간표 하나를 함께 쓴다.

  /**
   * 이 기기를 그 그룹의 시간표로, `group`이 빈 글이면 이 기기만의 시간표로 옮긴다. 그룹의 시간표가 이미 있으면 그것을 쓰고, 없으면 지금의
   * 시각으로 만든다. 옮기려는 것을 먼저 적는다(`pending`). 답을 받기 전에 앱을 닫으면 서버가 어느 쪽인지 알 수 없어, 다음에 이어서 옮긴다.
   * @param {string} group
   * @param {boolean} [keep]  옮기지 못해도 그대로 둔다. 사용자가 고른 것이면 고르기 전으로 되돌린다
   * @param {ReminderRows} [rows]  새 시간표를 만들 때의 시각. 주지 않으면 지금의 것이다
   * @returns {Promise<ReminderResult>}
   */
  async function move(group, keep = false, rows = state().rows) {
    const s = state(), own = s.group !== group && planItems(s.rows).length ? s.rows : undefined;
    // With the others' timetable the rows may be replaced. Alone again they are written first: closed before the reply, the next open goes on with them.
    put({ group, owner: group && (env.account() || s.owner), pending: s.on, mine: group ? s.mine ?? own : undefined, ...(s.on && group ? {} : { rows }) });
    if (!s.on) return "ok";   // the server hears of it when they are turned on
    const result = await join(rows);
    // "later": the reply may be all that was lost. `pending` has the next open put the server where the screen says.
    if (result !== "ok" && !keep) put({ group: s.group, owner: s.owner, mine: s.mine, rows: s.rows, pending: state().on && (s.pending || result === "later") });
    return result;
  }

  /**
   * 이 기기의 그룹을 Drive의 것과 맞춘다.
   * - 로그아웃했거나 다른 계정으로 로그인했으면 쓰던 시각으로 이 기기만의 시간표를 만든다. 두 사람이 한 시간표를 쓰게 되지 않는다. 시각이 다른
   *   기기의 것으로 바뀐 것을 아직 알리지 않았으면(`mine`) 앞의 시각으로 만든다.
   * - 두 기기가 따로 만든 식별자는 동기화가 하나만 남긴다. 그것으로 옮긴다.
   * @returns {Promise<boolean>}  지금의 그룹을 그대로 써도 되는지
   */
  async function settled() {
    const { group, owner, pending, mine } = state();
    if (group && (env.signedOut() || env.account() !== owner)) return await move("", true, mine) === "ok";
    const shared = group && await env.readGroup(), target = shared || group;
    if ((pending || target !== group) && await move(target, true) !== "ok") return false;
    if (group && shared === "" && env.account() === owner) await env.writeGroup(group);   // another account may have signed in meanwhile
    return true;
  }

  /**
   * 「모든 기기」를 고른다. 다른 기기가 만든 시간표가 있으면 이 기기의 시각이 그것으로 바뀐다. 있는지 알려면 Drive와 먼저 맞춰야 한다.
   * @returns {Promise<ReminderResult>}
   */
  async function share() {
    if (!(await env.syncNow())) return "later";
    const account = env.account();   // the first sign-in learns it from the sync
    return env.lock(async () => {
      const known = await env.readGroup();
      if (known === null || env.signedOut() || env.account() !== account) return "later";
      if (state().group) return await settled() ? "ok" : "later";   // another window was first, and may have been closed halfway
      const group = known || env.newGroup(), result = await move(group);
      if (result === "ok" && !known && env.account() === account) await env.writeGroup(group);
      return result;
    });
  }

  return {
    state, turnOn, setRows, open, changed, share,
    /**
     * 「이 기기만」을 고른다.
     * @param {ReminderRows} [rows]  되돌릴 시각. 주지 않으면 쓰던 시각이고, 바뀐 것을 아직 알리지 않았으면 바뀌기 전의 것이다
     * @returns {Promise<ReminderResult>}
     */
    unshare: (rows) => env.lock(() => move("", false, rows ?? state().mine)),
    settle: () => env.lock(settled),
    /** 「모든 기기」를 고르기 전의 시각이 다른 기기의 것으로 바뀌었으면 그것을 한 번 돌려준다. 바뀐 것을 알리고 되돌리는 데 쓴다. */
    takeReplaced() {
      const { on, group, pending, mine, rows } = state();
      if (!mine || !on || !group || pending) return null;   // not with the others yet
      put({ mine: undefined });
      return samePlan(mine, rows) ? null : mine;
    },
    /** 다른 기기가 고친 시각을 받는다. 시각을 정하는 화면을 열 때다. */
    async refresh() {
      const wanted = () => state().on && !!state().group;
      if (wanted()) await env.lock(async () => { if (await settled() && wanted()) await check(); });
    },
    turnOff: () => leave(false),
    /** 위치를 새로 확인했거나 지웠다. 해 지는 시각에 맞췄으면 바로 알리고, 알리지 못하면 다음에 앱을 열 때 알린다(`checked`). */
    async placeChanged() {
      await env.lock(async () => {
        // Asked in here: the request that turns it on may still be on its way, with the place from before.
        if (!state().on || !_follows(state().rows)) return;
        put({ checked: null });
        if (await settled()) await check();
      });
    },
    /** @param {() => void} fn @returns {() => void} 그만 듣는 함수 */
    onChange(fn) { listeners.add(fn); return () => { listeners.delete(fn); }; },
  };
}

/** 두 줄 묶음의 알림이 같은지. @param {ReminderRows} a @param {ReminderRows} b */
function samePlan(a, b) {
  return JSON.stringify(planItems(a)) === JSON.stringify(planItems(b));
}
// ── END REMINDERS ──

const KEY = "bible-reminders";
// The server asks the push service to accept a welcome notice before it answers a registration.
const WAIT_MS = 20_000;
const WORKER_WAIT_MS = 10_000;

/** 이 브라우저가 푸시를 받을 수 있는지. 아이폰은 홈 화면에 설치한 앱에서만 참이다. */
const canPush = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

const GROUP_KEY = "bible-reminder-group";
/** @param {Uint8Array} bytes @returns {string} base64url */
const _b64 = (bytes) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const _account = () => window.syncAccounts?.rememberedHash() ?? "";
/**
 * 그룹 비밀값과 계정에서 파생한 값(128비트). Drive에는 비밀값과 `tag`를 저장하고, 서버에는 `id`만 보낸다.
 * - `tag`: 비밀값을 만든 계정의 표시. 다른 계정의 Drive에 들어간 값을 쓰지 않게 한다(ADR-082 §1)
 * - `id`: 서버가 시간표를 찾는 그룹 식별자. 비밀값을 그대로 보내지 않아, 그것이 유출되어도 계정 해시를 모르면 시간표를 읽거나 고칠 수 없다
 * @param {"tag" | "id"} use @param {string} group @param {string} account
 */
async function _groupHash(use, group, account) {
  return _b64(new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${use}.${group}.${account}`))).slice(0, 16));
}

const zoneNow = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
/** 해 지는 시각에 맞춘 알림이 그날 가는 시각(`sunsetOn`). @param {string} [day] */
const sunsetAt = (day = dayKey(new Date())) => sunsetOn(day, reminders.state().sunset, window.appStorage.loadSunsetPlace(), zoneNow());

const reminders = createReminders({
  load: () => { try { return localStorage.getItem(KEY); } catch { return null; } },
  save: (text) => { try { localStorage.setItem(KEY, text); } catch { /* storage full or blocked: the next open registers again */ } },
  fetch: (url, init) => fetch(url, init),
  clear: () => { try { localStorage.removeItem(KEY); } catch { /* blocked */ } },
  // `ready` never settles where no worker could be registered, and the lock below would be held for good.
  registration: () => Promise.race([
    navigator.serviceWorker.ready,
    new Promise((_, reject) => setTimeout(() => reject(new Error("no service worker")), WORKER_WAIT_MS)),
  ]),
  permission: () => Notification.permission,
  requestPermission: () => Notification.requestPermission(),
  // Every browser with Web Push has Web Locks. It keeps two windows of the app from registering at once.
  lock: (fn) => navigator.locks.request(KEY, fn),
  today: () => dayKey(new Date()),
  tz: zoneNow,
  place: () => window.appStorage.loadSunsetPlace(),
  offset: () => offsetText(new Date().getTimezoneOffset()),
  signal: () => AbortSignal.timeout(WAIT_MS),
  // Signing out takes the email too. The flag alone also goes to "0" when sync stops on an error (state-machine.js).
  signedOut: () => { try { return localStorage.getItem("bible-drive-sync") !== "1" && !localStorage.getItem("bible-drive-sync-email"); } catch { return true; } },
  account: _account,
  syncNow: () => window.driveSync?.syncOnce(WAIT_MS) ?? Promise.resolve(false),
  newGroup: () => _b64(crypto.getRandomValues(new Uint8Array(16))),
  groupId: (group, owner) => _groupHash("id", group, owner),
  readGroup: async () => {
    const account = _account();
    if (!account) return null;
    // 128 bits in base64url: the last letter holds two of them, so it is one of four.
    const [, group, tag] = /^([\w-]{21}[AQgw])\.([\w-]{22})$/.exec(localStorage.getItem(GROUP_KEY) ?? "") ?? [];
    return group && tag === await _groupHash("tag", group, account) ? group : "";
  },
  writeGroup: async (group) => {
    const account = _account();
    if (!account) return;
    const value = `${group}.${await _groupHash("tag", group, account)}`;
    try { localStorage.setItem(GROUP_KEY, value); } catch { return; }
    window.syncStoreV2?.saveSetting("reminderGroup", value);
    window.driveSync?.scheduleUpload();
  },
});
// 같은 기기의 다른 창이 고쳤다
window.addEventListener("storage", (e) => { if (e.key === KEY || e.key === null) reminders.changed(); });

export { reminders, canPush, samePlan, zoneNow, sunsetAt, REMINDER_KINDS, WEEKDAYS, planItems, planSummary, nextReminder, nextText, clockText };
