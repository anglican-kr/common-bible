// ── js/app/reminders.js: 전례독서 알림의 시간표와 구독의 판단(ADR-109) ──
// Run with: node --test tests/unit/reminders.test.js
//
// 설계 docs/design/prayer-reminders.md §5(처음 값), §6.3(글), §8.3(API의 값과 오류), §9.2(앱을 열 때).
// sunset.test.js와 같이 `// ── BEGIN/END REMINDERS ──` 블록을 vm으로 실행한다.

import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

process.env.TZ = "Asia/Seoul";   // 해 지는 시각은 기기의 시차로 계산한다. CI는 UTC다
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = fs.readFileSync(path.resolve(__dirname, "../../js/app/reminders.js"), "utf8");

function extractBlock(name, source) {
  const begin = `// ── BEGIN ${name} ──`;
  const end = `// ── END ${name} ──`;
  const startIdx = source.indexOf(begin);
  const endIdx = source.indexOf(end);
  if (startIdx < 0 || endIdx < 0) throw new Error(`marker block ${name} not found`);
  return source.slice(startIdx, endIdx + end.length);
}

// 기도의 이름은 office-log.js의 것을 쓴다. 그 줄을 그대로 읽어 온다.
const NAMES = fs.readFileSync(path.resolve(__dirname, "../../js/app/office-log.js"), "utf8").match(/^const OFFICE_NAMES = .*$/m)[0];
// 해 지는 시각의 계산은 sunset.js의 것을 쓴다
const SUNSET = extractBlock("SUNSET", fs.readFileSync(path.resolve(__dirname, "../../js/app/sunset.js"), "utf8"));
const ctx = vm.createContext({ JSON, atob, Uint8Array });
vm.runInContext(NAMES + "\n" + SUNSET + "\n" + extractBlock("REMINDERS", SOURCE)
  + "\nglobalThis.__r = { defaultRows, planItems, readItems, applyItems, readRows, clockText, nextReminder, nextText, offsetText, replyKind, openSteps, planSummary, readState, sameKey, createReminders, sunsetOn, sunsetToSend, readSunset, samePlan };", ctx);
const r = ctx.__r;
const plain = (v) => JSON.parse(JSON.stringify(v));
/** 처음 값에서 몇 줄만 바꾼 시간표. */
const rowsWith = (over) => { const rows = plain(r.defaultRows()); for (const k of Object.keys(over)) Object.assign(rows[k], over[k]); return rows; };
/** 기기 시각. 2027-01-03이 일요일이다. */
const at = (day, h, m = 0, s = 0) => new Date(2027, 0, day, h, m, s);

// ── 처음 값과 API의 값 ──

test("defaultRows: 모두 꺼져 있고 시각은 설계 §5의 처음 값이다", () => {
  const rows = plain(r.defaultRows());
  assert.deepEqual(Object.keys(rows), ["eucharist", "morning", "midday", "evening", "compline"]);
  assert.deepEqual(Object.values(rows).map((x) => x.on), [false, false, false, false, false]);
  assert.deepEqual(["morning", "midday", "evening", "compline"].map((k) => [rows[k].weekly, rows[k].minute]),
    [[false, 390], [false, 720], [false, 1080], [false, 1290]]);
  // 감사성찬례만 「요일별」이고 일요일 11시만 알린다
  assert.deepEqual([rows.eucharist.weekly, rows.eucharist.days, rows.eucharist.week[0]], [true, 1, 660]);
});

test("defaultRows: 부를 때마다 새 값이다", () => {
  const rows = r.defaultRows();
  rows.morning.on = true; rows.morning.week[0] = 1;
  assert.deepEqual([r.defaultRows().morning.on, r.defaultRows().morning.week[0]], [false, 390]);
});

test("planItems: 켠 줄만 보낸다. 모든 날은 한 줄이다", () => {
  assert.deepEqual(plain(r.planItems(r.defaultRows())), []);
  assert.deepEqual(plain(r.planItems(rowsWith({ evening: { on: true }, morning: { on: true, minute: 400 } }))),
    [{ kind: "morning", minute: 400, days: 127 }, { kind: "evening", minute: 1080, days: 127 }]);
});

test("planItems: 요일별은 같은 시각의 요일을 묶는다", () => {
  const week = [660, 420, 420, 420, 420, 420, 500];
  assert.deepEqual(plain(r.planItems(rowsWith({ eucharist: { on: true, days: 0b0111111, week } }))),
    [{ kind: "eucharist", minute: 420, days: 0b0111110 }, { kind: "eucharist", minute: 660, days: 1 }]);
  assert.deepEqual(plain(r.planItems(rowsWith({ eucharist: { on: true, days: 0, week } }))), []);
});

test("applyItems: 서버의 시간표를 줄로 옮기고, 거기 없는 기도는 끄되 시각은 남긴다", () => {
  const before = rowsWith({ morning: { on: true, minute: 400 }, evening: { on: true, minute: 1100 } });
  const after = plain(r.applyItems(before, [{ kind: "morning", minute: 375, days: 127 }]));
  assert.deepEqual([after.morning.on, after.morning.minute, after.evening.on, after.evening.minute], [true, 375, false, 1100]);
  assert.deepEqual(before.morning.minute, 400);   // 받은 값을 고치지 않는다
});

test("applyItems: 요일이 나뉜 줄은 요일별이 되고, 알리지 않는 요일의 시각은 남는다", () => {
  const before = rowsWith({ morning: { week: [1, 2, 3, 4, 5, 6, 7] } });
  const after = plain(r.applyItems(before, [{ kind: "morning", minute: 420, days: 0b0111110 }]));
  assert.deepEqual(after.morning, { on: true, weekly: true, minute: 390, days: 0b0111110, week: [1, 420, 420, 420, 420, 420, 7] });
});

test("applyItems: 값이 같으면 요일별로 둔 줄을 모든 날로 바꾸지 않는다", () => {
  const week = [420, 420, 420, 420, 420, 420, 420];
  const rows = rowsWith({ morning: { on: true, weekly: true, days: 127, week } });
  assert.deepEqual(plain(r.applyItems(rows, r.planItems(rows))), rows);
});

test("planItems와 applyItems: 옮겼다가 다시 보내면 같은 값이다", () => {
  const items = [{ kind: "eucharist", minute: 420, days: 0b0111110 }, { kind: "eucharist", minute: 660, days: 1 }, { kind: "compline", minute: 30, days: 127 }];
  assert.deepEqual(plain(r.planItems(r.applyItems(r.defaultRows(), items))), items);
});

test("readItems: 서버의 응답이 약속과 다르면 null이다", () => {
  const ok = { kind: "morning", minute: 390, days: 127 };
  assert.deepEqual(plain(r.readItems([ok])), [ok]);
  assert.deepEqual(plain(r.readItems([])), []);
  for (const bad of [null, {}, "x", [null], [{ ...ok, kind: "lauds" }], [{ ...ok, kind: "toString" }], [{ ...ok, minute: 1440 }], [{ ...ok, minute: -1 }],
    [{ ...ok, minute: 1.5 }], [{ ...ok, minute: "390" }], [{ ...ok, days: 0 }], [{ ...ok, days: 128 }], [ok, { ...ok, minute: 400 }]]) {
    assert.equal(r.readItems(bad), null, JSON.stringify(bad));
  }
});

test("readRows: 저장한 줄이 깨졌으면 그 줄만 처음 값으로 읽는다", () => {
  const rows = rowsWith({ morning: { on: true, minute: 400 }, evening: { on: true } });
  assert.deepEqual(plain(r.readRows(rows)), rows);
  for (const broken of [{ minute: 1440 }, { minute: "6" }, { days: 128 }, { week: [1, 2] }, { week: [1, 2, 3, 4, 5, 6, null] }, { on: 1 }, { weekly: null }]) {
    const read = plain(r.readRows({ ...rows, evening: { ...rows.evening, ...broken } }));
    assert.deepEqual([read.morning.minute, read.evening], [400, plain(r.defaultRows()).evening], JSON.stringify(broken));
  }
  for (const none of [null, undefined, 5, "x", []]) assert.deepEqual(plain(r.readRows(none)), plain(r.defaultRows()));
});

// ── 글 ──

test("clockText: 서버의 알림 제목과 같은 표기다", () => {
  assert.deepEqual([0, 30, 390, 720, 725, 1080, 1439].map(r.clockText),
    ["오전 12:00", "오전 12:30", "오전 6:30", "오후 12:00", "오후 12:05", "오후 6:00", "오후 11:59"]);
});

test("nextReminder: 오늘 남은 것, 내일 것의 차례로 찾는다", () => {
  const rows = rowsWith({ morning: { on: true }, evening: { on: true } });
  assert.deepEqual(plain(r.nextReminder(rows, at(3, 5))), { kind: "morning", minute: 390, ahead: 0, weekday: 0 });
  assert.deepEqual(plain(r.nextReminder(rows, at(3, 12))), { kind: "evening", minute: 1080, ahead: 0, weekday: 0 });
  assert.deepEqual(plain(r.nextReminder(rows, at(3, 20))), { kind: "morning", minute: 390, ahead: 1, weekday: 1 });
  assert.equal(r.nextReminder(r.defaultRows(), at(3, 5)), null);
});

test("nextReminder: 정한 시각의 그 분에는 그다음 것을 알린다", () => {
  const rows = rowsWith({ morning: { on: true } });
  assert.equal(r.nextReminder(rows, at(3, 6, 29, 59)).ahead, 0);
  assert.equal(r.nextReminder(rows, at(3, 6, 30)).ahead, 1);
});

test("nextReminder: 같은 시각이면 탭의 차례로 앞의 기도다", () => {
  const rows = rowsWith({ morning: { on: true, minute: 660 }, eucharist: { on: true } });
  assert.equal(r.nextReminder(rows, at(3, 9)).kind, "eucharist");
});

test("nextReminder: 일주일에 한 번인 알림은 다음 주의 것까지 찾는다", () => {
  const rows = rowsWith({ eucharist: { on: true } });
  assert.deepEqual(plain(r.nextReminder(rows, at(3, 11))), { kind: "eucharist", minute: 660, ahead: 7, weekday: 0 });
  assert.deepEqual(plain(r.nextReminder(rows, at(4, 11))), { kind: "eucharist", minute: 660, ahead: 6, weekday: 0 });
});

test("nextReminder: 5시 전의 밤기도는 전날의 요일로 센다", () => {
  // 토요일의 밤기도를 0시 30분으로 정하면 일요일 0시 30분에 온다(설계 §5)
  const rows = rowsWith({ compline: { on: true, weekly: true, days: 1 << 6, week: [30, 30, 30, 30, 30, 30, 30] } });
  assert.deepEqual(plain(r.nextReminder(rows, at(2, 12))), { kind: "compline", minute: 30, ahead: 1, weekday: 0 });
  // 5시부터는 그날의 것이다
  const five = rowsWith({ compline: { on: true, weekly: true, days: 1 << 6, week: [300, 300, 300, 300, 300, 300, 300] } });
  assert.deepEqual(plain(r.nextReminder(five, at(1, 12))), { kind: "compline", minute: 300, ahead: 1, weekday: 6 });
});

test("nextText: 오늘, 내일, 요일, 다음 주 요일로 적는다", () => {
  const text = (ahead, weekday, kind = "evening", minute = 1080) => r.nextText({ kind, minute, ahead, weekday });
  assert.equal(text(0, 0), "오늘 오후 6:00 저녁기도");
  assert.equal(text(1, 1, "morning", 390), "내일 오전 6:30 아침기도");
  assert.equal(text(6, 0, "eucharist", 660), "일요일 오전 11:00 감사성찬례");
  assert.equal(text(7, 3, "midday", 720), "다음 주 수요일 오후 12:00 낮기도");
  assert.equal(text(2, 5, "compline", 1290), "금요일 오후 9:30 밤기도");
});

// ── 구독의 판단 ──

test("offsetText: getTimezoneOffset의 값을 서버가 받는 시차로 쓴다", () => {
  assert.deepEqual([-540, 0, 210, -345, 300, -840].map(r.offsetText), ["+09:00", "+00:00", "-03:30", "+05:45", "-05:00", "+14:00"]);
});

test("replyKind: 응답을 앱이 할 일로 나눈다(설계 §8.3의 오류 표)", () => {
  const json = "application/json";
  const cases = [
    [200, json, { rev: 1, items: [] }, "ok"], [204, "", null, "ok"],
    // 본문을 읽지 못한 성공은 성공으로 치지 않는다. 지우기의 성공은 204뿐이다
    [200, json, null, "later"], [200, "text/plain", null, "later"],
    [200, "text/html; charset=utf-8", null, "absent"], [404, "text/html", null, "absent"], [200, "Text/HTML", null, "absent"],
    [400, json, { error: "tz" }, "tz"], [400, json, { error: "items" }, "refused"],
    [403, json, {}, "refused"], [404, json, { key: "B" }, "gone"],
    [409, json, { error: "token" }, "token"], [409, json, { rev: 3, items: [] }, "changed"],
    [409, json, null, "refused"], [409, json, { rev: 3, items: "x" }, "refused"], [409, json, { rev: -1, items: [] }, "refused"],
    [422, json, { error: "confirm" }, "refused"],
    [408, "text/html", null, "later"], [429, "text/html", null, "later"], [502, "text/html", null, "later"], [503, json, { error: "busy" }, "later"], [0, "", null, "later"],
  ];
  for (const [status, type, body, want] of cases) assert.equal(r.replyKind(status, type, body), want, `${status} ${type}`);
});

const ON = { on: true, endpoint: "https://push/a", tz: "Asia/Seoul", checked: "2027-01-03", gone: null };
const HERE = { endpoint: "https://push/a", granted: true, tz: "Asia/Seoul", offset: "+09:00", today: "2027-01-03" };
const steps = (state, here) => plain(r.openSteps(state, here));

test("openSteps: 켜져 있고 달라진 것이 없으면 하루에 한 번 확인한다", () => {
  assert.deepEqual(steps(ON, HERE), []);
  assert.deepEqual(steps({ ...ON, checked: "2027-01-02" }, HERE), ["check"]);
  assert.deepEqual(steps({ ...ON, checked: "2027-01-09" }, HERE), ["check"]);   // 시계를 되돌린 기기
  assert.deepEqual(steps({ ...ON, checked: null }, HERE), ["check"]);
});

test("openSteps: 구독의 주소나 시간대가 달라졌으면 그날 확인했어도 다시 등록한다", () => {
  assert.deepEqual(steps(ON, { ...HERE, endpoint: "https://push/b" }), ["register"]);
  assert.deepEqual(steps(ON, { ...HERE, tz: "America/New_York", offset: "-05:00" }), ["register"]);
  // 서버가 모르는 시간대라 시차로 등록했으면 시차로 견준다
  assert.deepEqual(steps({ ...ON, tz: "+09:00" }, HERE), []);
  assert.deepEqual(steps({ ...ON, tz: "+09:00" }, { ...HERE, offset: "+10:00" }), ["register"]);
});

test("openSteps: 구독이 없으면 다시 구독하고, 권한이 없으면 끈다", () => {
  assert.deepEqual(steps(ON, { ...HERE, endpoint: null }), ["subscribe"]);
  assert.deepEqual(steps(ON, { ...HERE, granted: false }), ["off"]);
  assert.deepEqual(steps(ON, { ...HERE, granted: false, endpoint: null }), ["off"]);
});

test("openSteps: 꺼져 있으면 남은 구독을 해지하고, 서버에서 지우지 못한 것은 하루에 한 번 다시 지운다", () => {
  const off = { ...ON, on: false, checked: null };
  const gone = { endpoint: "https://push/a", token: "T", tried: "2027-01-02" };
  const none = { ...HERE, endpoint: null };
  assert.deepEqual(steps(off, none), []);
  assert.deepEqual(steps(off, HERE), ["release"]);
  assert.deepEqual(steps({ ...off, gone }, none), ["delete"]);
  assert.deepEqual(steps({ ...off, gone: { ...gone, tried: HERE.today } }, none), []);
  // 해지가 거듭 실패해도 서버에서 지우는 일은 막지 않는다. 그래야 알림이 멈춘다
  assert.deepEqual(steps({ ...off, gone }, HERE), ["release", "delete"]);
});

test("openSteps: 다시 켠 뒤에도 지우지 못한 옛 구독을 지운다. 지금 쓰는 구독은 지우지 않는다", () => {
  const gone = { endpoint: "https://push/old", token: "T", tried: "2027-01-02" };
  assert.deepEqual(steps({ ...ON, gone }, HERE), ["delete"]);
  assert.deepEqual(steps({ ...ON, gone, checked: null }, HERE), ["check", "delete"]);
  assert.deepEqual(steps({ ...ON, gone: { ...gone, endpoint: "https://push/a" } }, HERE), []);
});

// ── 줄의 요약 ──

test("planSummary: 시각이 같은 요일을 묶어 적는다. 꺼 둔 줄도 정해 둔 시각을 보인다", () => {
  const { eucharist, morning } = plain(r.defaultRows());
  assert.equal(r.planSummary(morning), "모든 날 오전 6:30");
  assert.equal(r.planSummary(eucharist), "일요일 오전 11:00");
  const week = (days, minutes) => r.planSummary({ ...eucharist, days, week: minutes });
  assert.equal(week(0b0111111, [660, 420, 420, 420, 420, 420, 0]), "평일 오전 7:00, 일요일 오전 11:00");
  assert.equal(week(0b1000001, [660, 0, 0, 0, 0, 0, 660]), "주말 오전 11:00");
  assert.equal(week(0b0101010, [0, 420, 0, 420, 0, 420, 0]), "월·수·금요일 오전 7:00");
  assert.equal(week(127, [420, 420, 420, 420, 420, 420, 420]), "모든 날 오전 7:00");
  assert.equal(week(0, [0, 0, 0, 0, 0, 0, 0]), "알리지 않음");
});

// ── 저장한 값 ──

test("readState: 없거나 깨진 값은 꺼진 처음 값이다", () => {
  const first = { on: false, lost: false, rows: plain(r.defaultRows()), rev: 0, token: "", endpoint: null, tz: "", checked: null, gone: null, group: "", owner: "", pending: false };
  for (const text of [null, "", "x", "null", "5", "[]", "{}", '{"on":1,"rev":-1,"token":5,"endpoint":{},"gone":{"endpoint":"a"},"group":5}']) {
    assert.deepEqual(plain(r.readState(text)), first, String(text));
  }
  const kept = { ...first, on: true, rev: 3, token: "T", endpoint: "https://push/a", tz: "Asia/Seoul", checked: "2027-01-03", gone: { endpoint: "https://push/o", token: "O", tried: "" }, group: "G", owner: "A", pending: true };
  assert.deepEqual(plain(r.readState(JSON.stringify(kept))), kept);
});

test("sameKey: 구독의 공개 키와 서버의 공개 키를 견준다", () => {
  const bytes = (...b) => new Uint8Array(b).buffer;
  assert.equal(r.sameKey(bytes(251, 255, 1), "-_8B"), true);
  assert.equal(r.sameKey(bytes(251, 255, 2), "-_8B"), false);
  assert.equal(r.sameKey(bytes(251, 255), "-_8B"), false);
  assert.equal(r.sameKey(null, "-_8B"), true);   // 브라우저가 알려 주지 않으면 바꾸지 않는다
});

// ── 켜기, 고치기, 끄기, 앱을 열 때 ──
// 가짜 브라우저와 가짜 서버. 서버는 요청의 차례를 적고, `answer`로 응답을 바꾼다.

const KEY = "-_8B";
function world({ state = null, permission = "granted", answers = {}, endpoint = null, subscribeFails = "", unsubscribeFails = false, askFirst = "granted", noWorker = false } = {}) {
  const w = { text: state && JSON.stringify(state), sent: [], kept: [], made: 0, signedOut: false, account: "A", synced: true, shared: "", permission, answers, subscribeFails, unsubscribeFails, noWorker, endpoint, today: "2027-01-03", tz: "Asia/Seoul", offset: "+09:00", key: new Uint8Array([251, 255, 1]).buffer };
  const sub = (url) => ({
    endpoint: url, options: { applicationServerKey: w.key },
    toJSON: () => ({ endpoint: url, expirationTime: null, keys: { p256dh: "P", auth: "A" } }),
    unsubscribe: async () => { if (w.unsubscribeFails) throw new Error("unsubscribe"); w.endpoint = null; return true; },
  });
  let queue = Promise.resolve();
  const ok = { "GET key": { key: KEY }, "PUT subscription": (b) => ({ token: "T" + ++w.made, rev: 1, items: b.items }), "PUT plan": (b) => ({ rev: b.rev + 1 }),
    "POST check": () => ({ key: KEY, rev: 1, items: [{ kind: "morning", minute: 400, days: 127 }] }), "DELETE subscription": null };
  w.app = r.createReminders({
    load: () => w.text, save: (t) => { if (!w.full) w.text = t; }, clear: () => { w.text = null; },
    fetch: async (url, init) => {
      const name = `${init.method} ${url.replace("/api/push/", "")}`, body = init.body ? JSON.parse(init.body) : undefined;
      w.sent.push([name, body]); if (init.keepalive) w.kept.push(name);
      let a = w.answers[name]; if (Array.isArray(a) && typeof a[0] !== "number") a = a.shift();   // 응답의 목록이면 하나씩, 다 쓰면 기본 응답
      if (a instanceof Error) throw a;
      if (typeof a === "function") a = await a(body);
      const [status, type, out] = a ?? [ok[name] === null ? 204 : 200, "application/json", typeof ok[name] === "function" ? ok[name](body) : ok[name]];
      return { status, headers: { get: () => type }, json: async () => { if (out === undefined) throw new Error("no body"); return plain(out); } };
    },
    registration: async () => w.noWorker ? new Promise(() => {}) : ({ pushManager: {
      getSubscription: async () => (w.endpoint ? sub(w.endpoint) : null),
      subscribe: async () => { if (w.subscribeFails) throw Object.assign(new Error("subscribe"), { name: w.subscribeFails }); w.endpoint = `https://push/${++w.made}`; return sub(w.endpoint); } } }),
    permission: () => w.permission, requestPermission: async () => { if (w.permission === "default") w.permission = askFirst; return w.permission; },
    signedOut: () => w.signedOut, account: () => w.account, syncNow: async () => (typeof w.synced === "function" ? w.synced() : w.synced), newGroup: () => w.newGroup?.() ?? "NEW",
    groupId: async (group, owner) => `${group}:${owner}`,
    readGroup: async () => { const { shared } = w; w.onRead?.(); return shared; }, writeGroup: async (id) => { w.shared = id; },
    // 먼저 온 일이 끝나야 다음 일을 한다(Web Locks)
    lock: (fn) => { if (w.lockFails) return Promise.reject(new Error("lock")); const mine = queue.then(fn); queue = mine.catch(() => {}); return mine; }, today: () => w.today, tz: () => w.tz, offset: () => w.offset, signal: () => undefined,
    place: () => w.place ?? null,
  });
  w.state = () => plain(w.app.state());
  w.names = () => w.sent.map(([name]) => name);
  return w;
}
const MORNING = rowsWith({ morning: { on: true } });
const LIVE = { on: true, lost: false, rows: MORNING, rev: 4, token: "T", endpoint: "https://push/a", tz: "Asia/Seoul", checked: "2027-01-03", gone: null, group: "", owner: "", pending: false };
const json = (status, body) => [status, "application/json", body];

test("turnOn: 구독을 만들어 등록하고, 서버가 준 토큰과 시간표를 적는다", async () => {
  const w = world({ state: { rows: MORNING }, permission: "default" });
  assert.equal(await w.app.turnOn(), "ok");
  assert.deepEqual(w.sent, [["GET key", undefined], ["PUT subscription", { endpoint: "https://push/1", keys: { p256dh: "P", auth: "A" }, tz: "Asia/Seoul", items: [{ kind: "morning", minute: 390, days: 127 }] }]]);
  assert.deepEqual(w.state(), { ...LIVE, endpoint: "https://push/1", token: "T2", rev: 1 });
});

test("turnOn: 권한을 거절했거나 창을 닫았으면 아무것도 등록하지 않는다", async () => {
  for (const [permission, askFirst, want] of [["denied", "denied", "denied"], ["default", "denied", "denied"], ["default", "default", "dismissed"]]) {
    const w = world({ permission, askFirst });
    assert.equal(await w.app.turnOn(), want);
    assert.deepEqual([w.names().includes("PUT subscription"), w.endpoint, w.state().on], [false, null, false]);
  }
});

test("turnOn: 등록하지 못하면 브라우저의 구독도 남기지 않는다", async () => {
  for (const [answer, want] of [[new Error("offline"), "later"], [json(503, { error: "full" }), "later"], [json(422, { error: "confirm" }), "refused"], [[200, "text/html", undefined], "absent"], [json(200, { rev: 1, items: [] }), "later"]]) {
    const w = world({ answers: { "PUT subscription": answer } });
    assert.equal(await w.app.turnOn(), want);
    assert.deepEqual([w.endpoint, w.state().on], [null, false]);
  }
  const none = world({ answers: { "GET key": [200, "text/html", undefined] } });
  assert.equal(await none.app.turnOn(), "absent");
  const cannot = world({ subscribeFails: "NotAllowedError" });
  assert.equal(await cannot.app.turnOn(), "refused");
  // 푸시 서비스에 연결하지 못했다
  const offline = world({ subscribeFails: "AbortError" });
  assert.equal(await offline.app.turnOn(), "later");
});

test("turnOn: 서버가 시간대의 이름을 모르면 시차로, 토큰이 어긋나면 새 구독으로 다시 등록한다", async () => {
  const tz = world({ answers: { "PUT subscription": [json(400, { error: "tz" })] } });
  assert.equal(await tz.app.turnOn(), "ok");
  assert.deepEqual([tz.sent.slice(1).map(([, b]) => b.tz), tz.state().tz], [["Asia/Seoul", "+09:00"], "+09:00"]);
  const token = world({ answers: { "PUT subscription": [json(409, { error: "token" })] } });
  assert.equal(await token.app.turnOn(), "ok");
  assert.deepEqual(token.sent.slice(1).map(([name, b]) => [name, b.endpoint]), [["PUT subscription", "https://push/1"], ["PUT subscription", "https://push/2"]]);
});

test("turnOn: 서버에서 지우지 못한 옛 구독을 함께 지운다", async () => {
  const gone = { endpoint: "https://push/old", token: "O", tried: "2027-01-02" };
  const w = world({ state: { rows: MORNING, gone } });
  assert.equal(await w.app.turnOn(), "ok");
  assert.deepEqual([w.sent[1][1].replaces, w.state().gone], [{ endpoint: "https://push/old", token: "O" }, null]);
});

test("turnOff: 브라우저의 구독을 해지하고 서버에서 지운다", async () => {
  const w = world({ state: LIVE, endpoint: "https://push/a" });
  await w.app.turnOff();
  assert.deepEqual(w.sent, [["DELETE subscription", { endpoint: "https://push/a", token: "T" }]]);
  assert.deepEqual([w.endpoint, w.state()], [null, { ...LIVE, on: false, token: "", endpoint: null, checked: null }]);
});

test("turnOff: 서버에 닿지 못하거나 해지하지 못해도 끄고, 남은 일을 적어 둔다", async () => {
  const w = world({ state: LIVE, endpoint: "https://push/a", unsubscribeFails: true, answers: { "DELETE subscription": new Error("offline") } });
  await w.app.turnOff();
  assert.deepEqual([w.state().on, w.state().gone], [false, { endpoint: "https://push/a", token: "T", tried: "2027-01-03" }]);
  // 다음 날 연결되면 해지와 지우기를 다시 한다
  w.unsubscribeFails = false; w.answers = {}; w.today = "2027-01-04"; w.sent.length = 0;
  await w.app.open();
  assert.deepEqual([w.endpoint, w.names(), w.state().gone], [null, ["DELETE subscription"], null]);
});

test("setRows: 켜져 있으면 서버가 받아들인 뒤에 적는다", async () => {
  const w = world({ state: LIVE, endpoint: "https://push/a" });
  const rows = rowsWith({ morning: { on: true, minute: 420 } });
  const done = w.app.setRows(rows);
  assert.equal(w.state().rows.morning.minute, 390);
  assert.equal(await done, "ok");
  assert.deepEqual(w.sent, [["PUT plan", { endpoint: "https://push/a", token: "T", rev: 4, items: [{ kind: "morning", minute: 420, days: 127 }] }]]);
  assert.deepEqual([w.state().rows.morning.minute, w.state().rev], [420, 5]);
});

test("setRows: 꺼져 있거나 알림이 달라지지 않으면 기기에만 적는다", async () => {
  const off = world({ state: { rows: MORNING } });
  assert.equal(await off.app.setRows(rowsWith({ morning: { on: true, minute: 420 } })), "ok");
  const same = world({ state: LIVE });
  assert.equal(await same.app.setRows(rowsWith({ morning: { on: true }, evening: { minute: 1000 } })), "ok");
  assert.deepEqual([off.sent, off.state().rows.morning.minute, same.sent, same.state().rows.evening.minute], [[], 420, [], 1000]);
});

test("setRows: 보내는 동안 또 고치면 마지막 것만 이어서 보낸다", async () => {
  let open; const gate = new Promise((res) => { open = res; });
  const w = world({ state: LIVE, answers: { "PUT plan": [async (b) => { await gate; return json(200, { rev: b.rev + 1 }); }] } });
  const all = [400, 410, 420, 390].map((minute) => w.app.setRows(rowsWith({ morning: { on: true, minute } })));
  open();
  assert.deepEqual(await Promise.all(all), ["ok", "ok", "ok", "ok"]);
  assert.deepEqual(w.sent.map(([, b]) => [b.rev, b.items[0].minute]), [[4, 400], [5, 390]]);
  assert.equal(w.state().rows.morning.minute, 390);
});

test("setRows: 다른 기기가 먼저 고쳤으면 그 시간표를 적고 알린다", async () => {
  const w = world({ state: LIVE, answers: { "PUT plan": json(409, { rev: 9, items: [{ kind: "evening", minute: 1100, days: 127 }] }) } });
  assert.equal(await w.app.setRows(rowsWith({ morning: { on: true, minute: 420 } })), "changed");
  const s = w.state();
  assert.deepEqual([s.rev, s.rows.morning.on, s.rows.morning.minute, s.rows.evening.on, s.rows.evening.minute], [9, false, 390, true, 1100]);
});

test("setRows: 보내지 못하면 적지 않는다. 서버에 구독이 없으면 고친 시각으로 다시 등록한다", async () => {
  const fail = world({ state: LIVE, answers: { "PUT plan": new Error("offline") } });
  assert.equal(await fail.app.setRows(rowsWith({ morning: { on: true, minute: 420 } })), "later");
  assert.equal(fail.state().rows.morning.minute, 390);
  const gone = world({ state: LIVE, endpoint: "https://push/a", answers: { "PUT plan": json(404, { key: KEY }) } });
  assert.equal(await gone.app.setRows(rowsWith({ morning: { on: true, minute: 420 } })), "ok");
  assert.deepEqual([gone.names(), gone.sent[2][1].endpoint, gone.sent[2][1].items[0].minute], [["PUT plan", "GET key", "PUT subscription"], "https://push/a", 420]);
});

// ── 저녁기도를 해 지는 시각에 맞추기(설계 §5.1) ──

const SEOUL = { zone: "Asia/Seoul", city: [37.55, 126.97], sun: 0 };   // 서버가 알리는 기준. 2027-01-04 서울의 일몰은 17시 26분이다
const BUSAN = { lat: 35.2, lon: 129.1, zone: "Asia/Seoul" };           // 저장한 위치. 그날 17시 23분이다
const SUNSET_ROWS = rowsWith({ evening: { on: true, sunset: true } });
const SUNSET_ITEM = { kind: "evening", minute: 1080, days: 127, sunset: true };
/** 기기의 시각(서울)을 UTC의 분으로. */
const utc = (text) => Date.parse(`${text}+09:00`) / 60_000;

test("sunsetOn: 서버가 쓰는 대표 도시와 차이로 계산한다", () => {
  assert.equal(r.sunsetOn("2027-01-04", SEOUL, null, "Asia/Seoul"), 1046);
  assert.equal(r.sunsetOn("2027-01-04", { ...SEOUL, sun: -12 }, BUSAN, "Asia/Seoul"), 1034);
  assert.equal(r.sunsetOn("2027-06-21", SEOUL, null, "Asia/Seoul"), 1196);
  // 대표 도시가 없는 시간대와 해가 지지 않는 날에는 정해 둔 시각이다
  assert.equal(r.sunsetOn("2027-01-04", { ...SEOUL, city: null }, BUSAN, "Asia/Seoul"), null);
  assert.equal(r.sunsetOn("2027-06-21", { ...SEOUL, city: [78, 16] }, null, "Asia/Seoul"), null);
  // 그날을 벗어나는 시각도 정해 둔 시각이다(6월의 알래스카 서쪽은 자정을 넘긴다). 서버와 같다
  assert.deepEqual([500, -1100].map((sun) => r.sunsetOn("2027-01-04", { ...SEOUL, sun }, null, "Asia/Seoul")), [null, null]);
  // 서버의 기준을 받기 전이거나 시간대가 바뀌었으면 저장한 위치로, 그것도 없으면 모른다
  assert.equal(r.sunsetOn("2027-01-04", undefined, BUSAN, "Asia/Seoul"), 1043);
  assert.equal(r.sunsetOn("2027-01-04", SEOUL, null, "America/New_York"), undefined);
  assert.equal(r.sunsetOn("2027-01-04", undefined, BUSAN, "America/New_York"), undefined);
});

test("sunsetToSend: 저장한 위치의 오늘 해 지는 시각만 UTC의 분으로 보낸다", () => {
  const send = (rows, place, zone = "Asia/Seoul") => plain(r.sunsetToSend(rows, place, "2027-01-04", zone));
  assert.deepEqual(send(SUNSET_ROWS, BUSAN), { sunset: utc("2027-01-04T17:23:00") });
  assert.deepEqual(send(SUNSET_ROWS, null), { sunset: null });                    // 위치를 쓰지 않는다. 서버가 차이를 지운다
  assert.deepEqual(send(SUNSET_ROWS, { ...BUSAN, lat: 89 }), { sunset: null });   // 그곳에서는 해가 지지 않는다
  assert.deepEqual(send(SUNSET_ROWS, BUSAN, "America/New_York"), {});             // 다른 시간대에서 저장한 위치다. 서버의 차이를 그대로 둔다
  // 맞추지 않았거나 저녁기도를 껐으면 아무것도 보내지 않는다
  assert.deepEqual([send(MORNING, BUSAN), send(rowsWith({ evening: { sunset: true } }), BUSAN)], [{}, {}]);
});

test("readSunset: 약속과 다른 기준은 쓰지 않는다", () => {
  assert.deepEqual(plain(r.readSunset({ city: [37.55, 126.97], sun: -3 }, "Asia/Seoul")), { ...SEOUL, sun: -3 });
  assert.deepEqual(plain(r.readSunset({ city: null, sun: 0 }, "UTC")), { zone: "UTC", city: null, sun: 0 });
  for (const v of [undefined, null, {}, { city: [1, 2] }, { city: "x", sun: 1 }, { city: [1], sun: 1 }, { city: [91, 0], sun: 1 }, { city: [1, null], sun: 1 }, { city: null, sun: "1" }, { city: null, sun: 1440 }]) {
    assert.equal(r.readSunset(v, "Asia/Seoul"), undefined, JSON.stringify(v));
  }
});

test("planItems와 readItems: 해 지는 시각에 맞춘 저녁기도는 한 줄이고 정해 둔 시각도 보낸다", () => {
  assert.deepEqual(plain(r.planItems(SUNSET_ROWS)), [SUNSET_ITEM]);
  const week = [1, 2, 3, 4, 5, 6, 7].map((n) => 1000 + n);
  assert.deepEqual(plain(r.planItems(rowsWith({ evening: { on: true, sunset: true, weekly: true, days: 62, week } }))), [{ ...SUNSET_ITEM, days: 62 }]);
  assert.deepEqual(plain(r.planItems(rowsWith({ evening: { on: true, sunset: true, weekly: true, days: 0 } }))), []);
  assert.deepEqual(plain(r.readItems([SUNSET_ITEM])), [SUNSET_ITEM]);
  for (const bad of [{ ...SUNSET_ITEM, sunset: false }, { ...SUNSET_ITEM, sunset: 1 }, { ...SUNSET_ITEM, kind: "morning" }]) assert.equal(r.readItems([bad]), null, JSON.stringify(bad));
  assert.equal(r.readItems([{ ...SUNSET_ITEM, days: 1 }, { kind: "evening", minute: 1000, days: 2 }]), null);
});

test("applyItems: 다른 기기가 맞추거나 시각을 정한 것을 옮긴다", () => {
  const on = plain(r.applyItems(rowsWith({ evening: { on: true, minute: 1100 } }), [SUNSET_ITEM])).evening;
  assert.deepEqual([on.sunset, on.weekly, on.minute], [true, false, 1080]);
  const days = plain(r.applyItems(r.defaultRows(), [{ ...SUNSET_ITEM, days: 62 }])).evening;
  assert.deepEqual([days.on, days.sunset, days.weekly, days.days], [true, true, true, 62]);
  const off = plain(r.applyItems(SUNSET_ROWS, [{ kind: "evening", minute: 1090, days: 127 }])).evening;
  assert.deepEqual(["sunset" in off, off.minute], [false, 1090]);
  assert.equal(r.applyItems(SUNSET_ROWS, []).evening.sunset, true);   // 꺼 둔 줄은 맞춘 것을 기억한다
});

test("readRows: 저녁기도만 맞출 수 있다", () => {
  assert.equal(r.readRows(SUNSET_ROWS).evening.sunset, true);
  for (const sunset of [false, 1, null, "true"]) assert.equal("sunset" in r.readRows(rowsWith({ evening: { sunset } })).evening, false, String(sunset));
  assert.equal("sunset" in r.readRows(rowsWith({ morning: { sunset: true } })).morning, false);
});

test("nextReminder와 planSummary: 그날의 해 지는 시각을 보인다", () => {
  const { evening } = SUNSET_ROWS, on = (day) => r.sunsetOn(day, SEOUL, null, "Asia/Seoul");
  assert.deepEqual(plain(r.nextReminder(SUNSET_ROWS, at(4, 9), on)), { kind: "evening", minute: 1046, ahead: 0, weekday: 1 });
  assert.deepEqual(plain(r.nextReminder(SUNSET_ROWS, at(4, 17, 26), on)), { kind: "evening", minute: 1047, ahead: 1, weekday: 2 });
  assert.equal(r.nextReminder(SUNSET_ROWS, at(4, 9), () => null).minute, 1080);
  assert.equal(r.planSummary(evening, 1, 1046), "모든 날 해 질 때 (오늘 오후 5:26)");
  const weekdays = { ...evening, weekly: true, days: 62 };
  assert.equal(r.planSummary(weekdays, 1, 1046), "평일 해 질 때 (오늘 오후 5:26)");
  assert.equal(r.planSummary(weekdays, 0, 1046), "평일 해 질 때");   // 일요일에는 알리지 않는다
  assert.equal(r.planSummary({ ...weekdays, days: 0 }, 1, 1046), "알리지 않음");
  assert.equal(r.planSummary(evening, 1, undefined), "모든 날 해 질 때");   // 아직 모른다
  assert.equal(r.planSummary(weekdays, 1, null), "평일 오후 6:00");   // 오늘은 정해 둔 시각이다
});

test("맞춘 시간표는 등록, 고치기, 확인 때 오늘의 시각을 함께 보내고 서버의 기준을 적는다", async () => {
  const sunset = { city: [37.55, 126.97], sun: -3 }, kept = { ...SEOUL, sun: -3 }, at23 = Date.parse("2027-01-03T17:23:00+09:00") / 60_000;
  const on = world({ state: { rows: SUNSET_ROWS }, answers: { "PUT subscription": json(200, { token: "T2", rev: 1, items: [SUNSET_ITEM], sunset }) } });
  on.place = BUSAN;
  assert.equal(await on.app.turnOn(), "ok");
  assert.deepEqual([on.sent[1][1].sunset, on.state().sunset], [at23, kept]);
  const plan = world({ state: LIVE, endpoint: "https://push/a", answers: { "PUT plan": json(200, { rev: 5, sunset }) } });
  plan.place = BUSAN;
  assert.equal(await plan.app.setRows(SUNSET_ROWS), "ok");
  assert.deepEqual([plan.sent[0][1].sunset, plan.sent[0][1].items, plan.state().sunset], [at23, [SUNSET_ITEM], kept]);
  const check = world({ state: { ...LIVE, rows: SUNSET_ROWS, checked: "2027-01-02" }, endpoint: "https://push/a", answers: { "POST check": json(200, { key: KEY, rev: 4, items: [SUNSET_ITEM], sunset }) } });
  await check.app.open();
  assert.deepEqual([check.sent[0][1].sunset, check.state().sunset, check.state().rows.evening.sunset], [null, kept, true]);
  // 정한 시각으로 돌리면 보내지도 적지도 않는다
  assert.equal(await plan.app.setRows(rowsWith({ evening: { on: true } })).then(() => "sunset" in plan.sent[1][1]), false);
  // 위도와 경도는 어느 요청에도 없다
  assert.doesNotMatch(JSON.stringify([on.sent, plan.sent, check.sent]), /35\.2|129\.1|"lat|"lon/);
});

test("placeChanged: 위치가 바뀌거나 지워지면 바로 확인하고, 실패하면 다음에 앱을 열 때 한다", async () => {
  const follow = { ...LIVE, rows: SUNSET_ROWS }, reply = json(200, { key: KEY, rev: 4, items: [SUNSET_ITEM], sunset: { city: SEOUL.city, sun: 0 } });
  const w = world({ state: follow, endpoint: "https://push/a", answers: { "POST check": [new Error("offline"), reply] } });
  await w.app.placeChanged();
  assert.deepEqual([w.names(), w.sent[0][1].sunset, w.state().checked, w.state().rows.evening.sunset], [["POST check"], null, null, true]);
  await w.app.open();
  assert.deepEqual([w.names(), w.state().checked], [["POST check", "POST check"], "2027-01-03"]);
  // 맞추지 않았거나 꺼 둔 기기에서는 아무것도 보내지 않는다
  for (const state of [LIVE, { rows: SUNSET_ROWS }, { ...follow, rows: rowsWith({ morning: { on: true }, evening: { sunset: true } }) }]) {
    const quiet = world({ state, endpoint: state.endpoint ?? null });
    await quiet.app.placeChanged();
    assert.deepEqual(quiet.sent, []);
  }
});

test("placeChanged: 맞추는 요청이 가는 동안 위치를 받았으면 그 뒤에 이어서 알린다", async () => {
  let open; const gate = new Promise((res) => { open = res; });
  const sunset = { city: SEOUL.city, sun: 0 };
  const w = world({ state: LIVE, endpoint: "https://push/a", answers: { "PUT plan": [async () => { await gate; return json(200, { rev: 5, sunset }); }], "POST check": json(200, { key: KEY, rev: 5, items: [SUNSET_ITEM], sunset: { ...sunset, sun: -3 } }) } });
  const saving = w.app.setRows(SUNSET_ROWS);
  await new Promise((res) => { setImmediate(res); });
  w.place = BUSAN;
  const told = w.app.placeChanged();
  open();
  await Promise.all([saving, told]);
  assert.deepEqual(w.sent.map(([name, b]) => [name, typeof b.sunset]), [["PUT plan", "object"], ["POST check", "number"]]);
  assert.equal(w.state().sunset.sun, -3);
});

test("placeChanged: 켜는 동안 위치를 받았으면 켠 뒤에 이어서 알린다", async () => {
  let open; const gate = new Promise((res) => { open = res; });
  const sunset = { city: SEOUL.city, sun: 0 }, items = [SUNSET_ITEM];
  const w = world({ state: { rows: SUNSET_ROWS }, answers: { "PUT subscription": [async () => { await gate; return json(200, { token: "T2", rev: 1, items, sunset }); }], "POST check": json(200, { key: KEY, rev: 1, items, sunset: { ...sunset, sun: -3 } }) } });
  const on = w.app.turnOn();
  while (!w.names().includes("PUT subscription")) await new Promise((res) => { setImmediate(res); });
  w.place = BUSAN;
  const told = w.app.placeChanged();
  open();
  await Promise.all([on, told]);
  assert.deepEqual([w.names().at(-1), w.state().sunset.sun], ["POST check", -3]);
});

test("시간대가 바뀐 뒤 아직 등록하지 않았으면, 확인하거나 고치기 전에 새 시간대로 등록한다", async () => {
  // 옛 시간대와 새 곳의 해 지는 시각이 섞이면 서버가 몇 시간 어긋난 차이를 적는다
  const sunset = { city: [37.55, 126.97], sun: -3 }, answers = () => ({ "PUT subscription": json(200, { token: "T", rev: 6, items: [SUNSET_ITEM], sunset }), "PUT plan": json(200, { rev: 7, sunset }) });
  const state = { ...LIVE, rows: SUNSET_ROWS, tz: "America/New_York", sunset: { zone: "America/New_York", city: [40.71, -74.01], sun: 0 } };
  const moved = world({ state, endpoint: "https://push/a", answers: answers() });
  moved.place = BUSAN;
  await moved.app.placeChanged();
  assert.deepEqual([moved.names(), moved.sent[1][1].tz, moved.state().tz, moved.state().sunset.zone], [["GET key", "PUT subscription"], "Asia/Seoul", "Asia/Seoul", "Asia/Seoul"]);
  const edit = world({ state, endpoint: "https://push/a", answers: answers() });
  edit.place = BUSAN;
  assert.equal(await edit.app.setRows({ ...SUNSET_ROWS, morning: { ...SUNSET_ROWS.morning, on: true } }), "ok");
  assert.deepEqual([edit.names(), edit.sent[2][1].rev, edit.sent[2][1].items.length], [["GET key", "PUT subscription", "PUT plan"], 6, 2]);
  const offline = world({ state, endpoint: "https://push/a", answers: { "PUT subscription": new Error("offline") } });
  assert.equal(await offline.app.setRows(MORNING), "later");
  assert.deepEqual(offline.names(), ["GET key", "PUT subscription"]);
});

test("시간대가 바뀐 뒤 맞추기나 저녁기도를 끄면, 다시 등록하는 요청에도 새 곳의 시각을 싣지 않는다", async () => {
  const sunset = { city: [37.55, 126.97], sun: 0 };
  for (const [group, rows] of [["", rowsWith({ evening: { on: true } })], ["", MORNING], ["G", rowsWith({ evening: { on: true } })]]) {
    const w = world({ state: { ...LIVE, rows: SUNSET_ROWS, tz: "America/New_York", group, owner: group && "A" }, endpoint: "https://push/a",
      answers: { "PUT subscription": json(200, { token: "T", rev: 6, items: [SUNSET_ITEM], sunset }) } });
    w.place = BUSAN; w.shared = group;
    assert.equal(await w.app.setRows(rows), "ok");
    assert.deepEqual(w.names(), ["GET key", "PUT subscription", "PUT plan"]);
    assert.ok(w.sent.every(([, b]) => !b || !("sunset" in b)), group);
    assert.equal(w.state().rows.evening.sunset, undefined);
  }
});

test("맞추기나 저녁기도를 끄는 저장이 앞서 미룬 일을 이어서 해도 해 지는 시각을 싣지 않는다", async () => {
  const sunset = { city: SEOUL.city, sun: 0 }, join = json(200, { token: "T", rev: 6, items: [SUNSET_ITEM], sunset });
  const late = { pending: [{ pending: true }, {}], "signed out": [{ group: "G", owner: "A" }, { signedOut: true }], "another group": [{ group: "G", owner: "A" }, { shared: "H" }],
    "pending and moved": [{ pending: true, tz: "America/New_York" }, {}] };
  for (const [name, [state, here]] of Object.entries(late)) {
    for (const rows of [rowsWith({ evening: { on: true } }), MORNING]) {
      const w = world({ state: { ...LIVE, rows: SUNSET_ROWS, ...state }, endpoint: "https://push/a", answers: { "PUT subscription": join } });
      Object.assign(w, { place: BUSAN, ...here });
      assert.equal(await w.app.setRows(rows), "ok", name);
      assert.ok(w.names().includes("PUT subscription") && w.names().at(-1) === "PUT plan", name);
      assert.ok(w.sent.every(([, b]) => !b || !("sunset" in b)), name);
    }
    // 맞춘 채로 다른 기도를 고치면 보낸다
    const on = world({ state: { ...LIVE, rows: SUNSET_ROWS, ...state }, endpoint: "https://push/a", answers: { "PUT subscription": join } });
    Object.assign(on, { place: BUSAN, ...here });
    await on.app.setRows({ ...SUNSET_ROWS, morning: { ...SUNSET_ROWS.morning, on: true } });
    assert.ok(on.sent.some(([, b]) => typeof b?.sunset === "number"), name);
  }
  // 끄는 것을 저장하지 못했으면 맞춘 채이고, 다음에 앱을 열 때 이 기기의 시각을 알린다
  const w = world({ state: { ...LIVE, rows: SUNSET_ROWS, pending: true }, endpoint: "https://push/a", answers: { "PUT subscription": join, "PUT plan": [new Error("offline")], "POST check": json(200, { key: KEY, rev: 6, items: [SUNSET_ITEM], sunset: { ...sunset, sun: -3 } }) } });
  w.place = BUSAN;
  assert.equal(await w.app.setRows(MORNING), "later");
  await w.app.open();
  assert.deepEqual([w.names().at(-1), typeof w.sent.at(-1)[1].sunset, w.state().sunset.sun], ["POST check", "number", -3]);
});

test("맞추지 않은 기기가 다른 기도를 고치다가 맞춘 시간표를 받으면 이 기기의 시각을 알린다", async () => {
  const sunset = { city: SEOUL.city, sun: 0 }, got = { rev: 6, items: [SUNSET_ITEM], sunset };
  for (const state of [{ pending: true }, { tz: "America/New_York" }]) {
    const w = world({ state: { ...LIVE, group: "G", owner: "A", ...state }, endpoint: "https://push/a",
      answers: { "PUT subscription": json(200, { token: "T", ...got }), "POST check": json(200, { key: KEY, ...got, sunset: { ...sunset, sun: -3 } }) } });
    w.place = BUSAN; w.shared = "G";
    assert.equal(await w.app.setRows(rowsWith({ morning: { on: true, minute: 420 } })), "changed");
    assert.deepEqual([w.names().at(-1), typeof w.sent.at(-1)[1].sunset, w.state().sunset.sun], ["POST check", "number", -3]);
  }
});

test("시각을 실은 저장이 부딪혀 거절되면 서버가 받지 않은 것이므로 다시 알린다", async () => {
  const sunset = { city: SEOUL.city, sun: -15 }, got = { rev: 9, items: [SUNSET_ITEM], sunset };   // 서버에 남은 옛 차이
  for (const [place, kind] of [[BUSAN, "number"], [null, "object"]]) {
    for (const rows of [SUNSET_ROWS, { ...SUNSET_ROWS, morning: { ...SUNSET_ROWS.morning, on: true } }]) {
      const w = world({ state: LIVE, endpoint: "https://push/a", answers: { "PUT plan": json(409, got), "POST check": json(200, { key: KEY, ...got, sunset: { ...sunset, sun: -3 } }) } });
      w.place = place;
      assert.equal(await w.app.setRows(rows), "changed");
      assert.deepEqual([w.names(), typeof w.sent[1][1].sunset, w.state().sunset.sun], [["PUT plan", "POST check"], kind, -3]);
    }
  }
});

test("끄는 저장이 부딪혀 맞춘 채로 남으면 그 자리에서 보내지 않고, 다음에 앱을 열 때 알린다", async () => {
  const sunset = { city: SEOUL.city, sun: 0 }, got = { rev: 9, items: [SUNSET_ITEM], sunset };
  for (const clash of [json(409, got), json(404, { key: KEY }), json(403, { error: "group" })]) {
    const w = world({ state: { ...LIVE, rows: SUNSET_ROWS, group: "G", owner: "A" }, endpoint: "https://push/a",
      answers: { "PUT plan": clash, "PUT subscription": json(200, { token: "T", ...got }), "POST check": json(200, { key: KEY, ...got }) } });
    w.place = BUSAN; w.shared = "G";
    assert.equal(await w.app.setRows(rowsWith({ evening: { on: true } })), "changed");
    assert.ok(w.sent.every(([, b]) => !b || !("sunset" in b)));
    assert.deepEqual([w.state().rows.evening.sunset, w.state().checked], [true, null]);
    await w.app.open();
    assert.deepEqual([w.names().at(-1), typeof w.sent.at(-1)[1].sunset], ["POST check", "number"]);
  }
});

test("확인하는 동안 껐으면 해 지는 시각을 보내지도, 꺼진 기기에 적지도 않는다", async () => {
  const sunset = { city: SEOUL.city, sun: 0 }, got = json(200, { key: KEY, rev: 9, items: [SUNSET_ITEM], sunset });
  // 답을 기다리는 동안 껐다. 답에는 다른 기기가 맞춘 시간표가 있다
  let open; const gate = new Promise((res) => { open = res; });
  const late = world({ state: { ...LIVE, checked: "2027-01-02" }, endpoint: "https://push/a", answers: { "POST check": async () => { await gate; return got; } } });
  late.place = BUSAN;
  const opening = late.app.open();
  while (!late.names().includes("POST check")) await new Promise((res) => { setImmediate(res); });
  const leaving = late.app.turnOff();
  open();
  await Promise.all([opening, leaving]);
  assert.deepEqual([late.names().filter((n) => n === "POST check").length, late.state().on, late.state().checked, late.state().rows.evening.on], [1, false, null, false]);
  // 위치가 바뀐 것을 알리기 전에 껐다
  const before = world({ state: { ...LIVE, rows: SUNSET_ROWS, group: "G", owner: "A" }, endpoint: "https://push/a" });
  before.place = BUSAN; before.shared = "G";
  const told = before.app.placeChanged();
  await Promise.resolve(); await Promise.resolve();
  await Promise.all([before.app.turnOff(), told]);
  assert.deepEqual(before.names(), ["DELETE subscription"]);
});

test("다른 기기가 맞춘 시간표를 처음 받으면 이 기기의 시각을 이어서 알린다", async () => {
  const sunset = { city: SEOUL.city, sun: 0 }, got = { rev: 9, items: [SUNSET_ITEM], sunset }, told = json(200, { key: KEY, ...got, sunset: { ...sunset, sun: -3 } });
  const check = world({ state: { ...LIVE, checked: "2027-01-02" }, endpoint: "https://push/a", answers: { "POST check": [json(200, { key: KEY, ...got }), told] } });
  const join = world({ state: { rows: MORNING }, answers: { "PUT subscription": json(200, { token: "T2", ...got }), "POST check": told } });
  const clash = world({ state: LIVE, endpoint: "https://push/a", answers: { "PUT plan": json(409, got), "POST check": told } });
  for (const w of [check, join, clash]) w.place = BUSAN;
  await check.app.open();
  await join.app.turnOn();
  assert.equal(await clash.app.setRows(rowsWith({ morning: { on: true, minute: 420 } })), "changed");
  for (const w of [check, join, clash]) {
    const [name, body] = w.sent.at(-1);
    assert.deepEqual([name, typeof body.sunset, w.state().sunset.sun, w.names().filter((n) => n === name).length], ["POST check", "number", -3, w === check ? 2 : 1]);
  }
  // 위치를 지운 기기면 서버에 남은 옛 차이를 지운다
  const none = world({ state: { ...LIVE, checked: "2027-01-02" }, endpoint: "https://push/a", answers: { "POST check": [json(200, { key: KEY, ...got, sunset: { ...sunset, sun: -9 } }), json(200, { key: KEY, ...got })] } });
  await none.app.open();
  assert.deepEqual([none.sent.map(([, b]) => b.sunset), none.state().sunset.sun], [[undefined, null], 0]);
});

test("open: 쓴 적이 없으면 아무것도 보내지 않는다", async () => {
  const w = world();
  await w.app.open();
  assert.deepEqual([w.sent, w.text], [[], null]);
});

test("open: 하루에 한 번 확인하고 서버의 시간표를 적는다", async () => {
  const w = world({ state: LIVE, endpoint: "https://push/a" });
  await w.app.open();
  assert.deepEqual(w.sent, []);
  w.today = "2027-01-04";
  await w.app.open();
  assert.deepEqual(w.sent, [["POST check", { endpoint: "https://push/a", token: "T", tz: "Asia/Seoul" }]]);
  assert.deepEqual([w.state().checked, w.state().rows.morning.minute, w.state().rev], ["2027-01-04", 400, 1]);
});

test("open: 확인이 실패하면 다음에 열 때 다시 한다", async () => {
  const w = world({ state: { ...LIVE, checked: "2027-01-02" }, endpoint: "https://push/a", answers: { "POST check": new Error("offline") } });
  await w.app.open();
  assert.deepEqual([w.state().on, w.state().checked], [true, "2027-01-02"]);
});

test("open: 서버에 구독이 없거나 공개 키가 바뀌었거나 구독의 주소가 달라졌으면 다시 등록한다", async () => {
  const gone = world({ state: { ...LIVE, checked: null }, endpoint: "https://push/a", answers: { "POST check": json(404, { key: KEY }) } });
  await gone.app.open();
  assert.deepEqual([gone.names(), gone.state().endpoint, gone.state().on], [["POST check", "GET key", "PUT subscription"], "https://push/a", true]);
  const key = world({ state: { ...LIVE, checked: null }, endpoint: "https://push/a", answers: { "POST check": json(200, { key: "AAAA", rev: 4, items: [] }), "GET key": json(200, { key: "AAAA" }) } });
  await key.app.open();
  assert.deepEqual([key.state().endpoint, key.sent[2][1].replaces], ["https://push/1", { endpoint: "https://push/a", token: "T" }]);
  const moved = world({ state: LIVE, endpoint: "https://push/b" });
  await moved.app.open();
  assert.deepEqual([moved.names(), moved.sent[1][1].endpoint, moved.sent[1][1].replaces, moved.sent[1][1].token], [["GET key", "PUT subscription"], "https://push/b", { endpoint: "https://push/a", token: "T" }, undefined]);
});

test("open: 구독이 없어졌으면 다시 구독하고, 하지 못하면 끄고 다시 켜야 한다고 적는다", async () => {
  const back = world({ state: LIVE });
  await back.app.open();
  assert.deepEqual([back.state().on, back.state().endpoint, back.state().lost], [true, "https://push/1", false]);
  const no = world({ state: LIVE, subscribeFails: "NotAllowedError" });
  await no.app.open();
  assert.deepEqual([no.state().on, no.state().lost, no.names()], [false, true, ["GET key", "DELETE subscription"]]);
  // 잠깐의 실패면 켜진 채 두고 다음에 다시 한다
  for (const how of [{ answers: { "GET key": new Error("offline") } }, { subscribeFails: "AbortError" }, { answers: { "PUT subscription": json(503, { error: "busy" }) } }]) {
    const later = world({ state: LIVE, ...how });
    await later.app.open();
    assert.deepEqual([later.state().on, later.state().lost], [true, false]);
  }
});

test("open: 권한이 없어졌으면 끌 때와 같이 해지하고 서버에서 지운다", async () => {
  const w = world({ state: LIVE, endpoint: "https://push/a", permission: "denied" });
  await w.app.open();
  assert.deepEqual([w.state().on, w.state().lost, w.endpoint, w.names()], [false, true, null, ["DELETE subscription"]]);
});

test("turnOn: 다시 켜면 다시 켜야 한다는 표시를 지운다", async () => {
  const w = world({ state: { rows: MORNING, lost: true } });
  await w.app.turnOn();
  assert.equal(w.state().lost, false);
  const off = world({ state: { rows: MORNING, lost: true } });
  await off.app.turnOff();
  assert.equal(off.state().lost, false);
});

test("onChange: 값이 바뀔 때마다 알린다", async () => {
  const w = world({ state: LIVE, endpoint: "https://push/a" });
  let n = 0; w.app.onChange(() => { n++; });
  await w.app.turnOff();
  assert.ok(n >= 1);
});

// ── 끼어드는 일 (보안 리뷰 2027-01-01) ──

/** 열어 줄 때까지 답하지 않는 응답. */
function held(answer) { let open; const gate = new Promise((res) => { open = res; }); return { open, answer: async () => { await gate; return answer; } }; }
const tick = () => new Promise((res) => setImmediate(res));

test("turnOff: 앞선 요청을 기다리지 않고 바로 끄고 지운다. 늦게 끝난 확인이 다시 켜지 않는다", async () => {
  const h = held(json(404, { key: KEY }));
  const w = world({ state: { ...LIVE, checked: null }, endpoint: "https://push/a", answers: { "POST check": h.answer } });
  const opening = w.app.open();
  await tick();
  const off = w.app.turnOff();
  assert.equal(w.state().on, false);
  await tick();
  assert.deepEqual([w.endpoint, w.names()], [null, ["POST check", "DELETE subscription"]]);
  h.open(); await off; await opening;
  assert.deepEqual([w.state().on, w.endpoint, w.names().length], [false, null, 2]);
});

test("turnOff: 다시 등록하는 중에 껐으면 새로 등록된 구독도 지운다", async () => {
  const h = held(json(200, { token: "NEW", rev: 1, items: [] }));
  const w = world({ state: LIVE, endpoint: "https://push/b", answers: { "PUT subscription": h.answer } });
  const opening = w.app.open();
  await tick();
  await w.app.turnOff();
  h.open(); await opening;
  assert.deepEqual([w.state().on, w.endpoint, w.state().gone], [false, null, null]);
  assert.deepEqual(w.sent.filter(([n]) => n === "DELETE subscription").map(([, b]) => b), [{ endpoint: "https://push/a", token: "T" }, { endpoint: "https://push/b", token: "NEW" }]);
});

test("turnOff: 브라우저의 해지가 끝나지 않아도 서버에서 지우는 요청을 보낸다", async () => {
  const w = world({ state: LIVE, endpoint: "https://push/a", noWorker: true });
  void w.app.turnOff();
  await tick();
  assert.deepEqual(w.names(), ["DELETE subscription"]);
});

test("지우는 요청만 화면을 닫은 뒤에도 이어서 보낸다. 등록은 토큰을 받을 화면이 없으면 끝내지 않는다", async () => {
  const w = world({ state: { rows: MORNING } });
  await w.app.turnOn(); await w.app.setRows(rowsWith({ morning: { on: true, minute: 420 } })); await w.app.turnOff();
  assert.deepEqual([w.names(), w.kept], [["GET key", "PUT subscription", "PUT plan", "DELETE subscription"], ["DELETE subscription"]]);
});

test("저장소가 가득 차도 끈 것은 꺼진다. 켤 때는 적지 못하면 켜지 않는다", async () => {
  const off = world({ state: LIVE, endpoint: "https://push/a" });
  off.full = true;
  await off.app.turnOff();
  assert.deepEqual([off.names(), off.endpoint, off.state().on], [["DELETE subscription"], null, false]);
  const on = world({ state: { rows: MORNING } });
  on.full = true;
  assert.equal(await on.app.turnOn(), "later");
  assert.deepEqual([on.state().on, on.endpoint, on.sent.at(-1)], [false, null, ["DELETE subscription", { endpoint: "https://push/1", token: "T2" }]]);
});

test("open: 적어 둔 것이 없는데 구독이 있으면 해지한다(등록하는 중에 앱을 닫았다)", async () => {
  const w = world({ endpoint: "https://push/a" });
  await w.app.open();
  assert.deepEqual([w.endpoint, w.sent], [null, []]);
});

test("open: 다시 등록하는 것을 서버나 브라우저가 거절하면 끄고 다시 켜야 한다고 적는다", async () => {
  const no = json(422, { error: "confirm" });
  const register = world({ state: LIVE, endpoint: "https://push/b", answers: { "PUT subscription": no } });
  const gone = world({ state: { ...LIVE, checked: null }, endpoint: "https://push/a", answers: { "POST check": json(404, { key: KEY }), "PUT subscription": no } });
  const key = world({ state: { ...LIVE, checked: null }, endpoint: "https://push/a", subscribeFails: "NotAllowedError", answers: { "POST check": json(200, { key: "AAAA", rev: 4, items: [] }), "GET key": json(200, { key: "AAAA" }) } });
  for (const w of [register, gone, key]) {
    await w.app.open();
    assert.deepEqual([w.state().on, w.state().lost, w.endpoint], [false, true, null]);
  }
});

test("setRows: 뜻밖의 오류가 나도 다음에 고치는 것은 된다", async () => {
  const w = world({ state: LIVE });
  w.lockFails = true;
  assert.equal(await w.app.setRows(rowsWith({ morning: { on: true, minute: 420 } })), "later");
  w.lockFails = false;
  assert.equal(await w.app.setRows(rowsWith({ morning: { on: true, minute: 430 } })), "ok");
  assert.equal(w.state().rows.morning.minute, 430);
});

test("turnOn: 다른 창이 먼저 켰으면 그 구독을 그대로 둔다", async () => {
  const w = world({ state: LIVE, endpoint: "https://push/a" });
  assert.equal(await w.app.turnOn(), "ok");
  assert.deepEqual([w.endpoint, w.names()], ["https://push/a", ["GET key"]]);
});

// ── 모든 기기(설계 §6.2, §8.2, §9.2) ──
// `shared`는 Drive로 동기화한 그룹 식별자다. 지금 계정에서 만든 것이 아니면 빈 글, 계정을 모르면 null이다.

const TOGETHER = { ...LIVE, group: "G", owner: "A" };
const EVENING = [{ kind: "evening", minute: 1100, days: 127 }];

test("share: 처음 고른 기기는 식별자를 만들고 지금의 시각으로 시간표를 만든다", async () => {
  const w = world({ state: LIVE, endpoint: "https://push/a" });
  assert.equal(await w.app.share(), "ok");
  assert.deepEqual(w.sent[1], ["PUT subscription", { endpoint: "https://push/a", keys: { p256dh: "P", auth: "A" }, tz: "Asia/Seoul", items: plain(r.planItems(MORNING)), token: "T", group: "NEW:A" }]);
  assert.deepEqual([w.state().group, w.state().owner, w.shared], ["NEW", "A", "NEW"]);
});

test("share: 다른 기기가 만든 것이 있으면 그 시각을 쓰고, 되돌리면 앞의 시각으로 이 기기만의 시간표를 만든다", async () => {
  const w = world({ state: LIVE, endpoint: "https://push/a", answers: { "PUT subscription": [json(200, { token: "T", rev: 7, items: EVENING })] } });
  w.shared = "G";
  const before = w.app.state().rows;
  assert.equal(await w.app.share(), "ok");
  assert.deepEqual([w.state().group, w.state().rev, w.state().rows.evening.minute, w.state().rows.morning.on], ["G", 7, 1100, false]);
  assert.equal(r.samePlan(before, w.app.state().rows), false);
  assert.equal(await w.app.unshare(before), "ok");
  assert.deepEqual([w.sent.at(-1)[1].group, w.sent.at(-1)[1].items, w.state().group], [undefined, plain(r.planItems(MORNING)), ""]);
  assert.equal(r.samePlan(before, w.app.state().rows), true);
  // 그사이 알림을 껐으면 적기만 한다
  const off = world({ state: { rows: rowsWith({ evening: { on: true } }), group: "G", owner: "A" } });
  assert.equal(await off.app.unshare(before), "ok");
  assert.deepEqual([off.sent, off.state().group, r.samePlan(before, off.app.state().rows)], [[], "", true]);
  // 되돌리지 못하면 함께 쓰는 시각 그대로다
  const no = world({ state: { ...TOGETHER, rows: rowsWith({ evening: { on: true } }) }, endpoint: "https://push/a", answers: { "PUT subscription": new Error("offline") } });
  assert.equal(await no.app.unshare(before), "later");
  assert.deepEqual([no.state().group, r.samePlan(before, no.app.state().rows)], ["G", false]);
});

test("takeReplaced: 앞의 시각은 바뀐 것을 알릴 때까지 기기에 남는다", async () => {
  const answers = { "PUT subscription": json(200, { token: "T", rev: 7, items: EVENING }) };
  const mine = (w) => { const rows = w.app.takeReplaced(); return rows && plain(r.planItems(rows)); }, own = plain(r.planItems(MORNING));
  // 켜 둔 기기는 고른 때 바뀐다. 한 번만 알린다
  const on = world({ state: LIVE, endpoint: "https://push/a", answers });
  on.shared = "G";
  await on.app.share();
  assert.deepEqual([mine(on), mine(on)], [own, null]);
  // 꺼 둔 기기는 켤 때 바뀐다. 그때까지는 알리지 않는다
  const off = world({ state: { rows: MORNING }, answers });
  off.shared = "G";
  await off.app.share();
  assert.equal(mine(off), null);
  await off.app.turnOn();
  assert.deepEqual(mine(off), own);
  // 꺼 둔 채 처음 만든 그룹의 시간표를, 켜기 전에 다른 기기가 먼저 만들었다. 그룹이 병합으로 바뀐 것도 같다
  for (const merged of ["NEW", "H"]) {
    const late = world({ state: { rows: MORNING }, answers });
    await late.app.share();
    late.shared = merged;
    await late.app.settle();
    await late.app.turnOn();
    assert.deepEqual(mine(late), own, merged);
  }
  // 답을 받지 못했으면 이어서 옮긴 뒤에 알린다
  const lost = world({ state: { ...TOGETHER, group: "", owner: "" }, endpoint: "https://push/a", answers: { "PUT subscription": [new Error("offline")] } });
  lost.shared = "G";
  assert.equal(await lost.app.share(), "later");
  assert.equal(mine(lost), null);
});

test("takeReplaced: 시각이 그대로이거나, 정한 시각이 없거나, 되돌렸으면 알릴 것이 없다", async () => {
  const same = world({ state: LIVE, endpoint: "https://push/a", answers: { "PUT subscription": json(200, { token: "T", rev: 7, items: plain(r.planItems(MORNING)) }) } });
  const empty = world({ state: { ...LIVE, rows: plain(r.defaultRows()) }, endpoint: "https://push/a", answers: { "PUT subscription": json(200, { token: "T", rev: 7, items: EVENING }) } });
  const back = world({ state: { rows: MORNING } });
  for (const w of [same, empty, back]) { w.shared = "G"; await w.app.share(); }
  await back.app.unshare();
  await back.app.turnOn();
  for (const w of [same, empty, back]) assert.equal(w.app.takeReplaced(), null);
  assert.equal(JSON.stringify(back.state()).includes("mine"), false);
});

test("takeReplaced: 켜 둔 두 기기가 따로 만든 그룹이 합쳐져 시각이 바뀌어도 알린다", async () => {
  const w = world({ state: LIVE, endpoint: "https://push/a", answers: { "PUT subscription": [json(200, { token: "T", rev: 1, items: plain(r.planItems(MORNING)) }), json(200, { token: "T", rev: 7, items: EVENING })] } });
  assert.equal(await w.app.share(), "ok");
  assert.equal(w.app.takeReplaced(), null);   // 이 기기가 만든 것이라 그대로다
  w.shared = "H";   // 동기화가 다른 기기의 것을 남겼다
  await w.app.settle();
  assert.deepEqual([w.state().group, plain(r.planItems(w.app.takeReplaced()))], ["H", plain(r.planItems(MORNING))]);
});

test("unshare: 되돌리는 답을 받기 전에 앱을 닫아도 앞의 시각으로 이어서 등록한다", async () => {
  let asked; const gone = new Promise((res) => { asked = res; });
  const w = world({ state: { ...TOGETHER, rows: rowsWith({ evening: { on: true, minute: 1100 } }) }, endpoint: "https://push/a", answers: { "PUT subscription": [() => { asked(); return new Promise(() => {}); }] } });
  void w.app.unshare(r.readRows(MORNING));
  await gone;
  const next = world({ state: JSON.parse(w.text), endpoint: "https://push/a" });   // 다시 연 앱
  await next.app.open();
  assert.deepEqual([next.sent.at(-1)[1].items, next.sent.at(-1)[1].group, next.state().pending], [plain(r.planItems(MORNING)), undefined, false]);
});

test("takeReplaced: 바뀌지 않은 시각을 이 기기에서 고친 것은 바뀐 것이 아니다", async () => {
  const w = world({ state: { ...LIVE, group: "G", owner: "A", pending: true, mine: MORNING }, endpoint: "https://push/a", answers: { "PUT subscription": [json(200, { token: "T", rev: 1, items: plain(r.planItems(MORNING)) })] } });
  const later = rowsWith({ morning: { on: true, minute: 430 } });
  assert.equal(await w.app.setRows(later), "ok");   // 이어서 옮긴 뒤에 저장한다
  assert.deepEqual([w.state().rows.morning.minute, w.app.takeReplaced()], [430, null]);
});

test("takeReplaced: 꺼 둔 동안 고친 시각이 앞의 시각이다", async () => {
  const w = world({ state: { ...LIVE, on: false, token: "", endpoint: null, group: "G", owner: "A", mine: MORNING }, answers: { "PUT subscription": [json(200, { token: "T", rev: 7, items: EVENING })] } });
  const later = rowsWith({ morning: { on: true, minute: 430 } });
  assert.equal(await w.app.setRows(later), "ok");
  assert.equal(await w.app.turnOn(), "ok");
  assert.equal(w.app.takeReplaced().morning.minute, 430);
});

test("unshare: 바뀐 것을 알리기 전에 이 기기만으로 바꾸면 앞의 시각으로 돌아가고, 알린 뒤에는 쓰던 시각이다", async () => {
  const shared = rowsWith({ evening: { on: true, minute: 1100 } });
  for (const [mine, want] of [[MORNING, MORNING], [undefined, shared]]) {
    const w = world({ state: { ...TOGETHER, rows: shared, mine }, endpoint: "https://push/a" });
    assert.equal(await w.app.unshare(), "ok");
    assert.deepEqual([w.sent.at(-1)[1].items, w.state().mine], [plain(r.planItems(want)), undefined]);
  }
});

test("setRows: 고친 것을 보내기 전에 알림을 껐으면 다시 켤 때 바뀐 것을 알린다", async () => {
  const w = world({ state: { ...TOGETHER }, endpoint: "https://push/a", answers: { "PUT subscription": [json(200, { token: "T", rev: 7, items: plain(r.planItems(MORNING)) })] } });
  const seen = w.app.state(), later = rowsWith({ morning: { on: true, minute: 430 } });
  await w.app.turnOff();
  assert.equal(await w.app.setRows(later, seen), "ok");
  assert.equal(await w.app.turnOn(), "ok");
  assert.deepEqual([w.state().rows.morning.minute, w.app.takeReplaced()?.morning.minute], [390, 430]);
});

test("settle: 바뀐 것을 알리기 전에 로그아웃하면 앞의 시각으로 돌아간다", async () => {
  for (const on of [true, false]) {
    const w = world({ state: { ...TOGETHER, on, rows: rowsWith({ evening: { on: true, minute: 1100 } }), mine: MORNING }, endpoint: on ? "https://push/a" : null });
    w.signedOut = true;
    await w.app.settle();
    assert.deepEqual([w.state().group, plain(r.planItems(r.readRows(w.state().rows))), w.state().mine], ["", plain(r.planItems(MORNING)), undefined]);
    if (on) assert.deepEqual(w.sent.at(-1)[1].items, plain(r.planItems(MORNING)));
  }
});

test("share: 등록하기 직전에 로그아웃했거나 계정이 바뀌었으면 앞의 계정의 시간표에 등록하지 않는다", async () => {
  for (const how of [{ signedOut: true }, { account: "B" }]) {
    const w = world({ state: LIVE, endpoint: "https://push/a", answers: { "GET key": [() => { Object.assign(w, how); return json(200, { key: "-_8B" }); }] } });
    w.shared = "G";
    assert.equal(await w.app.share(), "later");
    assert.deepEqual([w.names().includes("PUT subscription"), w.state().group], [false, ""]);
  }
});

test("share: 앞의 창이 옮기다 닫혔으면 이어서 옮긴 뒤에 됐다고 한다", async () => {
  const half = { ...LIVE, group: "G", owner: "A", pending: true };
  const ok = world({ state: half, endpoint: "https://push/a" });
  assert.equal(await ok.app.share(), "ok");
  assert.deepEqual([ok.names(), ok.state().pending, ok.shared], [["GET key", "PUT subscription"], false, "G"]);
  const no = world({ state: half, endpoint: "https://push/a", answers: { "PUT subscription": new Error("offline") } });
  assert.equal(await no.app.share(), "later");
});

test("share: 두 창이 함께 골라도 그룹은 하나다", async () => {
  const w = world({ state: LIVE, endpoint: "https://push/a" });
  let n = 0; w.newGroup = () => `N${++n}`;
  assert.deepEqual(await Promise.all([w.app.share(), w.app.share()]), ["ok", "ok"]);
  assert.deepEqual([w.state().group, w.shared, w.names().filter((name) => name === "PUT subscription").length], ["N1", "N1", 1]);
});

test("모든 기기: 등록하는 요청에는 해 지는 시각을 싣지 않는다. 함께 쓰는 시간표가 맞춘 것이면 이어서 알린다", async () => {
  const sunset = { city: SEOUL.city, sun: 0 };
  for (const [items, want] of [[EVENING, ["GET key", "PUT subscription"]], [[SUNSET_ITEM], ["GET key", "PUT subscription", "POST check"]]]) {
    const w = world({ state: { ...LIVE, rows: SUNSET_ROWS }, endpoint: "https://push/a", answers: { "PUT subscription": json(200, { token: "T", rev: 7, items, sunset }), "POST check": json(200, { key: KEY, rev: 7, items, sunset: { ...sunset, sun: -3 } }) } });
    w.place = BUSAN; w.shared = "G";
    assert.equal(await w.app.share(), "ok");
    assert.deepEqual([w.names(), "sunset" in w.sent[1][1]], [want, false]);
  }
});

test("share: 동기화하지 못하거나 서버에 닿지 못하면 바꾸지 않는다", async () => {
  const sync = world({ state: LIVE, endpoint: "https://push/a" });
  sync.synced = false;
  assert.equal(await sync.app.share(), "later");
  const server = world({ state: LIVE, endpoint: "https://push/a", answers: { "PUT subscription": new Error("offline") } });
  assert.equal(await server.app.share(), "later");
  for (const w of [sync, server]) assert.deepEqual([w.state().group, w.state().on, w.shared], ["", true, ""]);
});

test("share와 unshare: 답을 받지 못했으면 서버는 받아들였을 수 있다. 다음에 열 때 화면에 보이는 쪽으로 맞춘다", async () => {
  for (const [state, go] of [[LIVE, (app) => app.share()], [TOGETHER, (app) => app.unshare()]]) {
    const w = world({ state, endpoint: "https://push/a", answers: { "PUT subscription": [new Error("the reply was lost")] } });
    w.shared = "G";
    assert.equal(await go(w.app), "later");
    assert.deepEqual([w.state().group, w.state().pending], [state.group, true]);
    await w.app.open();
    assert.deepEqual([w.sent.at(-1)[0], w.sent.at(-1)[1].group, w.state().group, w.state().pending], ["PUT subscription", state.group ? "G:A" : undefined, state.group, false]);
  }
  // 서버가 거절했으면 옮기지 않은 것이 분명하다
  const refused = world({ state: LIVE, endpoint: "https://push/a", answers: { "PUT subscription": json(400, { error: "items" }) } });
  assert.equal(await refused.app.share(), "refused");
  assert.deepEqual([refused.state().group, refused.state().pending], ["", false]);
});

test("share: 동기화하는 동안 로그아웃했거나 계정이 바뀌었으면 앞의 계정의 시간표를 받지 않는다", async () => {
  for (const how of [{ signedOut: true }, { account: "B" }]) {
    const w = world({ state: LIVE, endpoint: "https://push/a" });
    w.shared = "G";
    w.onRead = () => Object.assign(w, how);
    assert.equal(await w.app.share(), "later");
    assert.deepEqual([w.sent, w.state().group], [[], ""]);
  }
});

test("share와 unshare: 알림이 꺼져 있으면 서버에 보내지 않고 적기만 한다", async () => {
  const w = world({ state: { rows: MORNING } });
  assert.equal(await w.app.share(), "ok");
  assert.deepEqual([w.sent, w.state().group, w.shared], [[], "NEW", "NEW"]);
  assert.equal(await w.app.unshare(), "ok");
  assert.deepEqual([w.sent, w.state().group, w.state().owner, w.shared], [[], "", "", "NEW"]);
});

test("unshare: 지금의 시각으로 이 기기의 시간표를 만든다", async () => {
  const w = world({ state: TOGETHER, endpoint: "https://push/a" });
  assert.equal(await w.app.unshare(), "ok");
  const body = w.sent[1][1];
  assert.deepEqual([body.group, body.token, body.items[0].minute, w.state().group], [undefined, "T", 390, ""]);
  const no = world({ state: TOGETHER, endpoint: "https://push/a", answers: { "PUT subscription": new Error("offline") } });
  assert.equal(await no.app.unshare(), "later");
  assert.deepEqual([no.state().group, no.state().owner], ["G", "A"]);
});

test("turnOn: 모든 기기이면 식별자를 함께 보내고 서버의 시간표를 쓴다", async () => {
  const w = world({ state: { rows: MORNING, group: "G", owner: "A" }, answers: { "PUT subscription": json(200, { token: "T9", rev: 7, items: EVENING }) } });
  w.shared = "G";
  assert.equal(await w.app.turnOn(), "ok");
  assert.deepEqual([w.sent[1][1].group, w.state().rows.evening.minute, w.state().rows.morning.on], ["G:A", 1100, false]);
});

test("turnOn: 로그아웃했거나 다른 계정이면 앞의 계정의 시간표에 들어가지 않는다", async () => {
  for (const how of [{ signedOut: true }, { account: "B" }]) {
    const w = world({ state: { rows: MORNING, group: "G", owner: "A" } });
    Object.assign(w, { shared: "G" }, how);
    assert.equal(await w.app.turnOn(), "ok");
    assert.deepEqual([w.sent[1][0], w.sent[1][1].group, w.state().group], ["PUT subscription", undefined, ""]);
  }
});

test("setRows와 확인: 식별자를 함께 보낸다", async () => {
  const w = world({ state: { ...TOGETHER, checked: null }, endpoint: "https://push/a" });
  w.shared = "G";
  await w.app.setRows(rowsWith({ morning: { on: true, minute: 420 } }));
  await w.app.open();
  await w.app.refresh();
  assert.deepEqual(w.sent.map(([n, b]) => [n, b.group]), [["PUT plan", "G:A"], ["POST check", "G:A"], ["POST check", "G:A"]]);
  const alone = world({ state: LIVE, endpoint: "https://push/a" });
  await alone.app.refresh();
  assert.deepEqual(alone.sent, []);   // 이 기기만 고치는 시간표는 화면을 열 때 다시 받을 것이 없다
});

test("setRows: 다시 등록했더니 다른 시간표면 고친 것이 적용되지 않았다고 알린다", async () => {
  for (const answer of [json(404, { key: KEY }), json(403, { error: "group" })]) {
    const w = world({ state: TOGETHER, endpoint: "https://push/a", answers: { "PUT plan": answer, "PUT subscription": json(200, { token: "T", rev: 7, items: EVENING }) } });
    w.shared = "G";
    assert.equal(await w.app.setRows(rowsWith({ morning: { on: true, minute: 420 } })), "changed");
    assert.deepEqual([w.state().rows.evening.minute, w.state().rev], [1100, 7]);
  }
});

test("setRows: 보고 고친 시간표가 그사이 다른 것으로 바뀌었으면 덮지 않고 알린다", async () => {
  const LATE = rowsWith({ morning: { on: true, minute: 420 } });
  // 두 기기가 따로 만든 식별자 가운데 남은 것으로 옮겼다
  const moved = world({ state: TOGETHER, endpoint: "https://push/a", answers: { "PUT subscription": json(200, { token: "T", rev: 7, items: EVENING }) } });
  moved.shared = "WON";
  assert.equal(await moved.app.setRows(LATE), "changed");
  assert.deepEqual([moved.names().includes("PUT plan"), moved.state().rows.evening.minute], [false, 1100]);
  // 화면을 열 때의 확인이 다른 기기가 고친 시각을 받아 오는 중이었다
  const gate = held(json(200, { key: KEY, rev: 9, items: EVENING }));
  const late = world({ state: TOGETHER, endpoint: "https://push/a", answers: { "POST check": gate.answer } });
  late.shared = "G";
  const refreshed = late.app.refresh();
  await tick();
  const saved = late.app.setRows(LATE);
  gate.open();
  await refreshed;
  assert.equal(await saved, "changed");
  assert.deepEqual([late.names(), late.state().rows.evening.minute, late.state().rev], [["POST check"], 1100, 9]);
  // 고르기 시작할 때 본 시간표를 화면이 알려 준다. 그 뒤에 바뀐 것도 알아챈다
  const seen = world({ state: { ...TOGETHER, rows: rowsWith({ evening: { on: true } }) }, endpoint: "https://push/a" });
  seen.shared = "G";
  assert.equal(await seen.app.setRows(LATE, r.readState(JSON.stringify(TOGETHER))), "changed");
  assert.deepEqual(seen.sent, []);
});

test("setRows: 이 기기만으로 바꾸는 중에 고친 시각은, 바꾸지 못했으면 다른 기기에 적용하지 않는다", async () => {
  const gate = held(json(503, null));
  const w = world({ state: TOGETHER, endpoint: "https://push/a", answers: { "PUT subscription": [gate.answer] } });
  w.shared = "G";
  const moved = w.app.unshare();
  for (let i = 0; i < 5; i++) await tick();
  const saved = w.app.setRows(rowsWith({ morning: { on: true, minute: 420 } }));
  gate.open();
  assert.deepEqual([await moved, await saved], ["later", "later"]);
  assert.deepEqual([w.names().includes("PUT plan"), w.state().group, w.state().rows.morning.minute], [false, "G", 390]);
});

test("open: Drive의 식별자가 달라졌으면 그 시간표로 옮기고, 없어졌으면 이 기기의 것을 다시 적는다", async () => {
  const moved = world({ state: TOGETHER, endpoint: "https://push/a", answers: { "PUT subscription": json(200, { token: "T", rev: 7, items: EVENING }) } });
  moved.shared = "WON";
  await moved.app.open();
  assert.deepEqual([moved.sent[1][1].group, moved.state().group, moved.state().rows.evening.minute], ["WON:A", "WON", 1100]);
  const lost = world({ state: TOGETHER, endpoint: "https://push/a" });
  await lost.app.open();
  assert.deepEqual([lost.shared, lost.sent], ["G", []]);
  const unknown = world({ state: TOGETHER, endpoint: "https://push/a" });
  unknown.shared = null;
  await unknown.app.open();
  assert.deepEqual([unknown.shared, unknown.sent, unknown.state().group], [null, [], "G"]);
});

test("settle: 로그아웃했거나 다른 계정으로 로그인했으면 쓰던 시각으로 이 기기만의 시간표를 만든다", async () => {
  for (const how of [{ signedOut: true }, { account: "B" }, { account: "" }]) {
    const w = world({ state: TOGETHER, endpoint: "https://push/a" });
    Object.assign(w, { shared: "G" }, how);
    await w.app.settle();
    assert.deepEqual([w.sent[1][1].group, w.state().group, w.state().on, w.state().rows.morning.minute], [undefined, "", true, 390]);
  }
});

test("setRows: 로그아웃한 뒤 이 기기만으로 바꾸지 못했으면 다른 기기의 시각을 고치지 않는다", async () => {
  const w = world({ state: TOGETHER, endpoint: "https://push/a", answers: { "PUT subscription": new Error("offline") } });
  w.signedOut = true;
  assert.equal(await w.app.setRows(rowsWith({ morning: { on: true, minute: 420 } })), "later");
  assert.equal(w.names().includes("PUT plan"), false);
});

test("옮기는 중에 앱을 닫았으면 다음에 열 때 이어서 옮긴다", async () => {
  for (const go of [(app) => app.unshare(), (app) => app.share()]) {
    const w = world({ state: go.toString().includes("unshare") ? TOGETHER : LIVE, endpoint: "https://push/a", answers: { "PUT subscription": () => new Promise(() => {}) } });
    w.shared = "G";
    void go(w.app);
    for (let i = 0; i < 5; i++) await tick();
    const want = w.state().group;
    // 앱을 다시 연다. 서버가 어느 쪽인지 알 수 없다
    const again = world({ state: w.state(), endpoint: "https://push/a", answers: { "PUT subscription": [new Error("offline")] } });
    again.shared = "G";
    await again.app.open();
    assert.equal(again.state().pending, true);
    await again.app.open();
    const last = again.sent.at(-1);
    assert.deepEqual([last[0], last[1].group ?? "", again.state().group, again.state().pending], ["PUT subscription", want && `${want}:A`, want, false]);
  }
});

test("로그아웃을 서버에 알리지 못했으면 화면은 이 기기만이고, 다른 기기의 시각을 받지도 고치지도 않는다", async () => {
  const w = world({ state: { ...TOGETHER, checked: null }, endpoint: "https://push/a", answers: { "PUT subscription": new Error("offline"), "POST check": json(200, { key: KEY, rev: 9, items: EVENING }) } });
  w.signedOut = true;
  await w.app.settle();
  assert.deepEqual([w.state().group, w.state().pending], ["", true]);
  await w.app.open();
  assert.equal(await w.app.setRows(rowsWith({ morning: { on: true, minute: 420 } })), "later");
  assert.deepEqual([w.names().filter((n) => n === "POST check" || n === "PUT plan"), w.state().rows.morning.minute], [[], 390]);
  w.answers = {};
  await w.app.open();
  assert.deepEqual([w.state().pending, w.state().rows.morning.minute, w.state().on], [false, 390, true]);
});

test("옮기던 일을 이어서 할 때도 식별자를 Drive에 적고, 그사이 남은 것이 있으면 그 시간표로 옮긴다", async () => {
  // 처음 고른 기기가 Drive에 적기 전에 앱을 닫았다. 적지 않으면 다음 기기가 따로 만들어, 이 기기의 시각이 묻지 않고 바뀐다
  const first = world({ state: { ...TOGETHER, pending: true }, endpoint: "https://push/a" });
  await first.app.open();
  assert.deepEqual([first.shared, first.state().pending, first.names()], ["G", false, ["GET key", "PUT subscription"]]);
  const moved = world({ state: { ...TOGETHER, pending: true }, endpoint: "https://push/a" });
  moved.shared = "WON";
  await moved.app.open();
  assert.deepEqual([moved.sent.map(([, b]) => b?.group), moved.state().group, moved.shared], [[undefined, "WON:A"], "WON", "WON"]);
  const offline = world({ state: { ...TOGETHER, pending: true }, endpoint: "https://push/a", answers: { "PUT subscription": new Error("offline") } });
  await offline.app.open();
  assert.deepEqual([offline.shared, offline.state().pending], ["", true]);   // 서버에 만들지 못한 것을 다른 기기에 알리지 않는다
});

test("옮기는 중에 끄면 고르기 전으로 돌아간다. 다시 켤 때 묻지 않고 시각이 바뀌지 않는다", async () => {
  for (const [state, go] of [[LIVE, (app) => app.share()], [TOGETHER, (app) => app.unshare()]]) {
    const gate = held(json(200, { token: "T", rev: 7, items: EVENING }));
    const w = world({ state, endpoint: "https://push/a", answers: { "PUT subscription": [gate.answer] } });
    w.shared = "G";
    const moved = go(w.app);
    for (let i = 0; i < 8; i++) await tick();
    await w.app.turnOff();
    gate.open();
    assert.equal(await moved, "later");
    assert.deepEqual([w.state().on, w.state().group, w.state().pending, w.state().rows.morning.minute], [false, state.group, false, 390]);
  }
});

test("share: 처음 로그인해 동기화가 계정을 막 알아냈어도 된다", async () => {
  const w = world({ state: LIVE, endpoint: "https://push/a" });
  w.account = "";
  w.synced = () => { w.account = "A"; return true; };
  assert.equal(await w.app.share(), "ok");
  assert.deepEqual([w.state().owner, w.shared], ["A", "NEW"]);
});

test("setRows: 두 기기가 따로 만든 것을 하나로 합쳤어도 시각이 같으면 고친 것을 보낸다", async () => {
  const w = world({ state: TOGETHER, endpoint: "https://push/a" });
  w.shared = "WON";
  assert.equal(await w.app.setRows(rowsWith({ morning: { on: true, minute: 420 } })), "ok");
  assert.deepEqual([w.sent.at(-1)[0], w.sent.at(-1)[1].group, w.state().rows.morning.minute], ["PUT plan", "WON:A", 420]);
});

test("끄면 옮기던 일도 끝난다", async () => {
  const w = world({ state: { ...LIVE, pending: true }, endpoint: "https://push/a" });
  await w.app.turnOff();
  assert.equal(w.state().pending, false);
});

test("끄기: 옮기거나 다시 등록하려고 공개 키를 받는 동안 껐으면 다시 켜지지 않는다", async () => {
  const ways = {
    share: (w) => w.app.share(), unshare: (w) => w.app.unshare(), open: (w) => w.app.open(),
  };
  for (const [name, go] of Object.entries(ways)) {
    const key = held(json(200, { key: KEY }));
    const w = world({ state: { ...LIVE, ...(name === "unshare" ? { group: "G", owner: "A" } : {}) }, endpoint: name === "open" ? null : "https://push/a", answers: { "GET key": key.answer } });
    const moving = go(w);
    while (!w.names().includes("GET key")) await tick();
    await w.app.turnOff();
    key.open();
    await moving;
    assert.deepEqual([name, w.state().on, w.endpoint, w.names().includes("PUT subscription")], [name, false, null, false]);
  }
});

test("끄기: 토큰이 어긋나 새 구독으로 다시 등록하는 동안 껐어도 다시 켜지지 않는다", async () => {
  const first = held(json(409, { error: "token" }));
  const w = world({ state: LIVE, endpoint: "https://push/a", answers: { "PUT subscription": [first.answer] } });
  const moving = w.app.share();
  while (!w.names().includes("PUT subscription")) await tick();
  await w.app.turnOff();
  first.open();
  await moving;
  assert.deepEqual([w.state().on, w.endpoint, w.names().filter((n) => n === "PUT subscription").length], [false, null, 1]);
});

test("share와 settle: 서버의 답을 기다리는 동안 계정이 바뀌었으면 새 계정의 Drive에 적지 않는다", async () => {
  for (const [state, go] of [[LIVE, (w) => w.app.share()], [{ ...LIVE, group: "G", owner: "A", pending: true }, (w) => w.app.settle()]]) {
    const put = held(undefined);
    const w = world({ state, endpoint: "https://push/a", answers: { "PUT subscription": async (b) => { await put.answer(); return json(200, { token: "T9", rev: 1, items: b.items }); } } });
    const moving = go(w);
    while (!w.names().includes("PUT subscription")) await tick();
    w.account = "B";
    put.open();
    await moving;
    assert.equal(w.shared, "");
  }
});
