// ── js/app/sunset.js: 해 지는 시각과 저녁기도를 여는 시각(ADR-074 §2, §3) ──
// Run with: node --test tests/unit/sunset.test.js
//
// Same vm + BEGIN/END marker slice approach as verse-spec.test.js. The expected sunsets come from the NOAA approximation
// the module implements; ADR-074 §2 compares that approximation with a precise ephemeris (Seoul, Busan, Jeju, 2026-2029:
// within 1 minute on average, 2 at most).

import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = fs.readFileSync(path.resolve(__dirname, "../../js/app/sunset.js"), "utf8");

function extractBlock(name, source) {
  const begin = `// ── BEGIN ${name} ──`;
  const end = `// ── END ${name} ──`;
  const startIdx = source.indexOf(begin);
  const endIdx = source.indexOf(end);
  if (startIdx < 0 || endIdx < 0) throw new Error(`marker block ${name} not found`);
  return source.slice(startIdx, endIdx + end.length);
}

const BLOCK = extractBlock("SUNSET", SOURCE);

/**
 * The block in a vm whose `Date` reports `offsetOf(date)` as the device's offset east of UTC, in minutes. The host's
 * time zone is not used (no process.env.TZ): a Date subclass fixes what `getTimezoneOffset` answers.
 * @param {(d: Date) => number} offsetOf
 */
function load(offsetOf) {
  class FixedZoneDate extends Date {
    getTimezoneOffset() { return -offsetOf(this); }
  }
  const ctx = vm.createContext({ Math, Number, String, Date: FixedZoneDate });
  vm.runInContext(BLOCK, ctx, { filename: "sunset.js" });
  return { ctx, Date: FixedZoneDate };
}

const seoul = load(() => 540);
const plain = (v) => JSON.parse(JSON.stringify(v));
const SEOUL = { lat: 37.6, lon: 127, zone: "Asia/Seoul" };

// ── sunsetMinutes ──

test("sunsetMinutes: 서울, 부산, 제주의 일몰", () => {
  const { ctx } = seoul;
  assert.equal(ctx.sunsetMinutes("2026-12-10", 37.6, 127.0, 540), 1034);   // 17:14
  assert.equal(ctx.sunsetMinutes("2026-06-21", 37.6, 127.0, 540), 1196);   // 19:56
  assert.equal(ctx.sunsetMinutes("2026-12-10", 35.2, 129.1, 540), 1032);   // 17:12
  assert.equal(ctx.sunsetMinutes("2026-06-21", 33.5, 126.5, 540), 1187);   // 19:47
  assert.equal(ctx.sunsetMinutes("2026-12-24", 37.6, 127.0, 540), 1038);   // 17:18
  assert.equal(ctx.sunsetMinutes("2027-03-27", 37.6, 127.0, 540), 1129);   // 18:49 부활밤
  assert.equal(ctx.sunsetMinutes("2028-12-31", 37.6, 127.0, 540), 1043);   // 윤년의 366번째 날
});

test("sunsetMinutes: 런던 여름은 시차 60분으로 21시 21분", () => {
  assert.equal(seoul.ctx.sunsetMinutes("2026-06-21", 51.5, -0.1, 60), 1281);
});

test("sunsetMinutes: 날짜변경선 서쪽의 나라에서도 그날의 시각이다", () => {
  // 서경에 있으면서 UTC보다 앞선다. 경도와 시차를 그대로 더하면 하루가 더해진다. 서버의 rules.py와 같은 값이다
  assert.equal(seoul.ctx.sunsetMinutes("2027-01-04", 1.87, -157.33, 840), 1114);     // 키리바시 18:34
  assert.equal(seoul.ctx.sunsetMinutes("2027-01-04", -13.83, -171.73, 780), 1139);   // 사모아 18:59
});

test("sunsetMinutes: 백야와 극야는 null, 북쪽의 겨울은 이른 오후", () => {
  const { ctx } = seoul;
  assert.equal(ctx.sunsetMinutes("2026-06-21", 69.6, 19.0, 120), null);
  assert.equal(ctx.sunsetMinutes("2026-12-21", 69.6, 19.0, 60), null);
  assert.equal(ctx.sunsetMinutes("2026-12-21", 66.5, 25.7, 120), 803);   // 13:23
  assert.equal(ctx.sunsetMinutes("2026-12-21", 64.1, -21.9, 0), 930);    // 15:30
});

// ── eveningStartOf ──

const DEC_10_NOON = () => new seoul.Date(2026, 11, 10, 12);

test("eveningStartOf: 위치가 없으면 17시", () => {
  assert.deepEqual(plain(seoul.ctx.eveningStartOf(null, DEC_10_NOON(), "Asia/Seoul")), { minutes: 1020, why: "off" });
});

test("eveningStartOf: 서울의 오늘 일몰", () => {
  assert.deepEqual(plain(seoul.ctx.eveningStartOf(SEOUL, DEC_10_NOON(), "Asia/Seoul")), { minutes: 1034, why: "sunset" });
});

test("eveningStartOf: 시간대 이름이 다르면 17시", () => {
  // 시차가 같은 일본에 가도 저장한 곳의 일몰을 그곳의 시각으로 잘못 읽는다(ADR-074 §2)
  assert.deepEqual(plain(seoul.ctx.eveningStartOf(SEOUL, DEC_10_NOON(), "Asia/Tokyo")), { minutes: 1020, why: "zone" });
});

test("eveningStartOf: 14시 전이나 21시 뒤의 일몰, 해가 지지 않는 날은 17시", () => {
  const helsinki = load(() => 120);   // 로바니에미(핀란드)는 12월에 시차 120분
  const rovaniemi = { lat: 66.5, lon: 25.7, zone: "Europe/Helsinki" };
  assert.deepEqual(plain(helsinki.ctx.eveningStartOf(rovaniemi, new helsinki.Date(2026, 11, 21, 12), "Europe/Helsinki")),
    { minutes: 1020, why: "range" });   // 13:23
  const summerLondon = load(() => 60);
  const london = { lat: 51.5, lon: -0.1, zone: "Europe/London" };
  assert.deepEqual(plain(summerLondon.ctx.eveningStartOf(london, new summerLondon.Date(2026, 5, 21, 12), "Europe/London")),
    { minutes: 1020, why: "range" });   // 21:21
  const oslo = load(() => 120);
  const tromso = { lat: 69.6, lon: 19.0, zone: "Europe/Oslo" };
  assert.deepEqual(plain(oslo.ctx.eveningStartOf(tromso, new oslo.Date(2026, 5, 21, 12), "Europe/Oslo")),
    { minutes: 1020, why: "range" });   // 백야
});

test("eveningStartOf: 시차는 그날의 것", () => {
  // 일광 절약 시간: 6월은 UTC+1, 12월은 UTC+0. 같은 위치라도 날짜마다 그날의 시차로 계산한다
  const london = load((d) => (d.getMonth() >= 3 && d.getMonth() <= 9 ? 60 : 0));
  const place = { lat: 51.5, lon: -0.1, zone: "Europe/London" };
  assert.deepEqual(plain(london.ctx.eveningStartOf(place, new london.Date(2026, 5, 21, 12), "Europe/London")),
    { minutes: 1020, why: "range" });   // 21:21
  const dec = plain(london.ctx.eveningStartOf(place, new london.Date(2026, 11, 10, 12), "Europe/London"));
  assert.equal(dec.why, "sunset");
  assert.ok(dec.minutes > 940 && dec.minutes < 980, `${dec.minutes}`);   // 15시 50분쯤
});

// ── eveningCaption ──

test("eveningCaption: 네 경우의 글", () => {
  const { ctx } = seoul;
  assert.equal(ctx.eveningCaption({ minutes: 1020, why: "off" }), "오후 5시부터");
  assert.equal(ctx.eveningCaption({ minutes: 1034, why: "sunset" }), "오후 5시 14분부터");
  assert.equal(ctx.eveningCaption({ minutes: 1080, why: "sunset" }), "오후 6시부터");
  assert.equal(ctx.eveningCaption({ minutes: 1020, why: "zone" }), "오후 5시부터. 시간대가 바뀌었습니다");
  assert.equal(ctx.eveningCaption({ minutes: 1020, why: "range" }), "오후 5시부터. 해 지는 시각을 쓸 수 없는 날입니다");
});

// ── officeTabAt, homePrayersAt(ADR-074 §1, ADR-090 §6) ──
// 시각은 자정부터의 분이다. 저녁기도를 여는 시각을 주지 않으면 17시다
const H = (h) => h * 60;
const same = (a, b) => assert.deepEqual(plain(a), b);


test("officeTabAt: 독서만이면 0시부터 아침기도, 10시부터 감사성찬례, 17시부터 저녁기도다(ADR-066 §1, ADR-074 §1)", () => {
  same([0, 9, 10, 16, 17, 23].map((h) => seoul.ctx.officeTabAt(H(h))), ["morning", "morning", null, null, "evening", "evening"]);
});

test("officeTabAt: 예식문 전체이면 21시부터 밤기도이고, 독서만이면 그대로 저녁기도다(ADR-068 §2)", () => {
  same([[20, true], [21, true], [23, true], [21, false], [23, false], [5, true], [9, true], [10, true], [16, true], [17, true]]
    .map(([h, rite]) => seoul.ctx.officeTabAt(H(h), rite)),
  ["evening", "compline", "compline", "evening", "evening", "morning", "morning", null, null, "evening"]);
});

test("officeTabAt: 예식문 전체이면 11시부터 13시 59분까지 낮기도이고, 독서만이면 감사성찬례다(ADR-071 §2)", () => {
  const hours = [9, 10, 11, 12, 13, 14, 16, 17];
  same(hours.map((h) => seoul.ctx.officeTabAt(H(h), true)), ["morning", null, "midday", "midday", "midday", null, null, "evening"]);
  same(hours.map((h) => seoul.ctx.officeTabAt(H(h), false)), ["morning", null, null, null, null, null, null, "evening"]);
  same([H(14) - 1, H(14)].map((m) => seoul.ctx.officeTabAt(m, true)), ["midday", null]);
});

test("officeTabAt: 자정부터 5시 전까지 예식문 전체이면 밤기도, 독서만이면 아침기도(ADR-074 §1)", () => {
  same([0, 299, 300].map((m) => seoul.ctx.officeTabAt(m, true)), ["compline", "compline", "morning"]);
  same([0, 299, 300].map((m) => seoul.ctx.officeTabAt(m, false)), ["morning", "morning", "morning"]);
});

test("officeTabAt: 해 질 때부터 저녁기도(ADR-074 §1)", () => {
  same([1195, 1196, 1259, 1260].map((m) => seoul.ctx.officeTabAt(m, true, 1196)), [null, "evening", "evening", "compline"]);
  same([1019, 1020].map((m) => seoul.ctx.officeTabAt(m, false)), [null, "evening"]);
  same([839, 840].map((m) => seoul.ctx.officeTabAt(m, true, 900)), ["midday", null]);
  same([1033, 1034].map((m) => seoul.ctx.officeTabAt(m, false, 1034)), [null, "evening"]);
});

test("homePrayersAt: 예식문 전체이면 0시부터 밤기도, 5시부터 감사성찬례와 아침기도, 11시부터 감사성찬례와 낮기도, 해 질 때부터 저녁기도, 21시부터 밤기도(ADR-090 §6)", () => {
  const at = (m) => seoul.ctx.homePrayersAt(m, true);
  same([0, H(5) - 1, H(5), H(10) - 1, H(10), H(11), H(14) - 1, H(14), H(17) - 1, H(17), H(21) - 1, H(21), H(24) - 1].map(at), [
    ["compline"], ["compline"], ["eucharist", "morning"], ["eucharist", "morning"], ["eucharist"], ["eucharist", "midday"], ["eucharist", "midday"],
    ["eucharist"], ["eucharist"], ["evening"], ["evening"], ["compline"], ["compline"],
  ]);
});

test("homePrayersAt: 독서만이면 0시부터 아침기도 하나, 5시부터 둘, 낮기도와 밤기도가 없다(ADR-090 §6)", () => {
  const at = (m) => seoul.ctx.homePrayersAt(m, false);
  same([0, H(5) - 1, H(5), H(10), H(12), H(17), H(21), H(23)].map(at), [
    ["morning"], ["morning"], ["eucharist", "morning"], ["eucharist"], ["eucharist"], ["evening"], ["evening"], ["evening"],
  ]);
});

test("homePrayersAt: 해 질 때부터 저녁기도다(ADR-074 §2)", () => {
  same([1195, 1196].map((m) => seoul.ctx.homePrayersAt(m, true, 1196)), [["eucharist"], ["evening"]]);
});
