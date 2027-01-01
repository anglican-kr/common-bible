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
const ctx = vm.createContext({});
vm.runInContext(NAMES + "\n" + extractBlock("REMINDERS", SOURCE)
  + "\nglobalThis.__r = { defaultRows, planItems, readItems, applyItems, readRows, clockText, nextReminder, nextText, offsetText, replyKind, openSteps };", ctx);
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
