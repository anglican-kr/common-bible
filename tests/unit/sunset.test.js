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
  assert.equal(ctx.eveningCaption({ minutes: 1034, why: "sunset" }), "오늘 오후 5시 14분부터");
  assert.equal(ctx.eveningCaption({ minutes: 1080, why: "sunset" }), "오늘 오후 6시부터");
  assert.equal(ctx.eveningCaption({ minutes: 1020, why: "zone" }), "오늘 오후 5시부터. 시간대가 바뀌었습니다");
  assert.equal(ctx.eveningCaption({ minutes: 1020, why: "range" }), "오늘 오후 5시부터. 오늘은 해 지는 시각을 쓸 수 없습니다");
});
