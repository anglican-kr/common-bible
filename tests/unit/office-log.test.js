// ── Unit tests for js/app/office-log.js ─────────────────────────────────────
// Run with: node --test tests/unit/office-log.test.js
//
// Runs the OFFICE_LOG block in node:vm (same approach as sunset.test.js). ADR-103, 설계 office-days-week-line §4, §5, §8,
// §9.

import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = fs.readFileSync(path.resolve(__dirname, "../../js/app/office-log.js"), "utf8");

function extractBlock(name, source) {
  const begin = `// ── BEGIN ${name} ──`;
  const end = `// ── END ${name} ──`;
  const startIdx = source.indexOf(begin);
  const endIdx = source.indexOf(end);
  if (startIdx < 0 || endIdx < 0) throw new Error(`marker block ${name} not found`);
  return source.slice(startIdx, endIdx + end.length);
}

const BLOCK = extractBlock("OFFICE_LOG", SOURCE);

function load(DateImpl = Date) {
  const ctx = vm.createContext({ Object, Array, Number, String, Math, Map, Set, Date: DateImpl });
  vm.runInContext(
    `${BLOCK}
     this.fns = { OFFICE_MARK, ALL_OFFICES, DOT_OFFICES, BONUS_OFFICES, normalizeMarks, addOffice, officesOn, weekOf, weekDays,
       weekLabel, weekMarksKey, monthOffices, sameDay, officeDayOf, officeTargetNames, rememberTargets, pruneTargets };`,
    ctx,
    { filename: "office-log.js" },
  );
  return ctx.fns;
}

const fns = load();
// Cross-realm values have the vm's prototypes, which trips assert.deepEqual.
const plain = (v) => JSON.parse(JSON.stringify(v));

// ── addOffice ──

test("addOffice: 새 날짜에는 탭의 글자 하나를 쓰고 참을 돌려준다", () => {
  const reading = {};
  assert.equal(fns.addOffice(reading, "2026-12-24", "morning"), true);
  assert.deepEqual(plain(reading.offices), { "2026-12-24": "m" });
  assert.equal(fns.addOffice(reading, "2026-12-25", "eucharist"), true);
  assert.deepEqual(plain(reading.offices), { "2026-12-24": "m", "2026-12-25": "e" });
});

test("addOffice: 있는 날짜에 다른 글자를 더하면 코드 포인트 순으로 늘어놓는다", () => {
  const reading = { offices: { "2026-12-24": "vm" } };
  assert.equal(fns.addOffice(reading, "2026-12-24", "eucharist"), true);
  assert.equal(reading.offices["2026-12-24"], "emv");
  assert.equal(fns.addOffice(reading, "2026-12-24", "compline"), true);
  assert.equal(reading.offices["2026-12-24"], "cemv");
  assert.equal(fns.addOffice(reading, "2026-12-24", "midday"), true);
  assert.equal(reading.offices["2026-12-24"], "cdemv");
});

test("addOffice: 이미 있는 글자면 거짓이고 정리되지 않은 값도 고치지 않는다", () => {
  const reading = { offices: { "2026-12-24": "mm" } };
  assert.equal(fns.addOffice(reading, "2026-12-24", "morning"), false);
  assert.equal(reading.offices["2026-12-24"], "mm");
});

test("addOffice: 탭이나 날짜가 형식에 맞지 않으면 거짓이고 고치지 않는다", () => {
  const reading = { offices: { "2026-12-24": "m" } };
  const before = JSON.stringify(reading);
  for (const tab of ["office", "", null, undefined, "toString", "__proto__", "Morning", "e"]) {
    assert.equal(fns.addOffice(reading, "2026-12-24", tab), false, String(tab));
  }
  for (const date of ["2026-13-01", "2026-1-1", "20261224", "", null, 20261224, "__proto__", "2026-12-24T00:00"]) {
    assert.equal(fns.addOffice(reading, date, "evening"), false, String(date));
  }
  assert.equal(JSON.stringify(reading), before);
  assert.equal(fns.addOffice(null, "2026-12-24", "evening"), false);
});

test("addOffice: offices가 객체가 아니면 새 객체로 바꾸고, 그날의 값이 형식에 맞지 않으면 덮어쓴다", () => {
  for (const offices of [null, "x", 3, ["2026-12-24"], true]) {
    const reading = { offices };
    assert.equal(fns.addOffice(reading, "2026-12-24", "evening"), true, JSON.stringify(offices));
    assert.deepEqual(plain(reading.offices), { "2026-12-24": "v" });
  }
  for (const value of ["", "M", "m1", 3, ["m"], { m: 1 }, null, "a".repeat(27)]) {
    const reading = { offices: { "2026-12-24": value, "2026-12-23": "e" } };
    assert.equal(fns.addOffice(reading, "2026-12-24", "morning"), true, JSON.stringify(value));
    assert.deepEqual(plain(reading.offices), { "2026-12-24": "m", "2026-12-23": "e" });
  }
});

test("addOffice: 이 버전이 모르는 소문자 글자는 남긴다", () => {
  const reading = { offices: { "2026-12-24": "zx" } };
  assert.equal(fns.addOffice(reading, "2026-12-24", "morning"), true);
  assert.equal(reading.offices["2026-12-24"], "mxz");
});

test("addOffice: 상속된 키(constructor)를 그날의 값으로 읽지 않는다", () => {
  const reading = { offices: {} };
  assert.equal(fns.addOffice(reading, "2026-12-24", "morning"), true);
  assert.deepEqual(Object.keys(reading.offices), ["2026-12-24"]);
});

// ── officesOn ──

test("officesOn: 형식에 맞는 글자를 하루의 차례(감사성찬례, 아침, 낮, 저녁, 밤)의 탭 이름으로 돌려주고 모르는 글자는 뺀다", () => {
  const reading = { offices: { "2026-12-24": "cdemvxz", "2026-12-23": "vm", "2026-12-22": "M", "2026-12-21": 3 } };
  assert.deepEqual(plain(fns.officesOn(reading, "2026-12-24")), ["eucharist", "morning", "midday", "evening", "compline"]);
  assert.deepEqual(plain(fns.officesOn(reading, "2026-12-23")), ["morning", "evening"]);
  assert.deepEqual(plain(fns.officesOn(reading, "2026-12-22")), []);
  assert.deepEqual(plain(fns.officesOn(reading, "2026-12-21")), []);
  assert.deepEqual(plain(fns.officesOn(reading, "2026-12-20")), []);
  assert.deepEqual(plain(fns.officesOn({ offices: { "2026-12-24": "xz" } }, "2026-12-24")), []);
  for (const r of [undefined, null, {}, { offices: null }, { offices: ["m"] }, { offices: "m" }]) {
    assert.deepEqual(plain(fns.officesOn(r, "2026-12-24")), [], JSON.stringify(r));
  }
  assert.deepEqual(plain(fns.officesOn({ offices: {} }, "constructor")), []);
});

// ── weekOf ──

test("weekOf: 오늘이 있는 주의 일요일부터 토요일까지다 — 일요일과 토요일이 오늘이어도", () => {
  const week = ["2026-12-20", "2026-12-21", "2026-12-22", "2026-12-23", "2026-12-24", "2026-12-25", "2026-12-26"];
  for (const today of week) assert.deepEqual(plain(fns.weekOf(today)), week, today);
});

test("weekOf: 달과 해의 경계, 윤년의 2월을 넘는다", () => {
  assert.deepEqual(plain(fns.weekOf("2027-01-01")),
    ["2026-12-27", "2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02"]);
  assert.deepEqual(plain(fns.weekOf("2028-03-01")),
    ["2028-02-27", "2028-02-28", "2028-02-29", "2028-03-01", "2028-03-02", "2028-03-03", "2028-03-04"]);
  assert.deepEqual(plain(fns.weekOf("2026-03-01")),
    ["2026-03-01", "2026-03-02", "2026-03-03", "2026-03-04", "2026-03-05", "2026-03-06", "2026-03-07"]);
});

test("weekOf: 기기의 시간대와 일광 절약 시간에 상관없이 일곱 날이 이어진다", () => {
  // A Date whose local clock is New York's: the week of 2026-03-08 (spring forward) and 2026-11-01 (fall back). The block
  // must not read the local clock at all; a Date that throws on local getters proves it.
  class NoLocalDate extends Date {
    getDate() { throw new Error("local getter"); }
    getDay() { throw new Error("local getter"); }
    getFullYear() { throw new Error("local getter"); }
    getMonth() { throw new Error("local getter"); }
    getTimezoneOffset() { throw new Error("local getter"); }
  }
  const f = load(NoLocalDate);
  assert.deepEqual(plain(f.weekOf("2026-03-10")),
    ["2026-03-08", "2026-03-09", "2026-03-10", "2026-03-11", "2026-03-12", "2026-03-13", "2026-03-14"]);
  assert.deepEqual(plain(f.weekOf("2026-11-01")),
    ["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06", "2026-11-07"]);
  assert.deepEqual(plain(f.weekOf("2026-10-31")),
    ["2026-10-25", "2026-10-26", "2026-10-27", "2026-10-28", "2026-10-29", "2026-10-30", "2026-10-31"]);
});

test("weekOf: 1970년 전과 0-99년의 날짜도 그날이 든 주다. 주가 9999년 밖으로 넘어가면 빈 배열", () => {
  assert.deepEqual(plain(fns.weekOf("1969-12-20")),
    ["1969-12-14", "1969-12-15", "1969-12-16", "1969-12-17", "1969-12-18", "1969-12-19", "1969-12-20"]);
  assert.deepEqual(plain(fns.weekOf("1900-01-01")),
    ["1899-12-31", "1900-01-01", "1900-01-02", "1900-01-03", "1900-01-04", "1900-01-05", "1900-01-06"]);
  const w = plain(fns.weekOf("0099-06-15"));
  assert.equal(w.length, 7);
  assert.ok(w.includes("0099-06-15"), w.join());
  assert.deepEqual(plain(fns.weekOf("9999-12-31")), []);
  assert.deepEqual(plain([...fns.monthOffices({ offices: { "0050-01-05": "m" } }, 50, 1)]), [["0050-01-05", ["morning"]]]);
});

test("weekOf: 형식에 맞지 않거나 달력에 없는 날이면 빈 배열", () => {
  for (const today of ["2026-02-30", "2026-13-01", "2026-1-1", "", null, undefined, "2027-02-29"]) {
    assert.deepEqual(plain(fns.weekOf(today)), [], String(today));
  }
});

// ── weekDays ──

test("weekDays: 점은 감사성찬례, 아침기도, 저녁기도의 차례이고 낮기도와 밤기도는 점이 아니라 덤 표시다", () => {
  const reading = { offices: {
    "2026-12-20": "e",
    "2026-12-21": "cmv",
    "2026-12-22": "dc",
    "2026-12-24": "cdemv",
    "2026-12-27": "e", // 다음 주
    "2026-12-19": "m", // 지난 주
  } };
  const days = plain(fns.weekDays(reading, "2026-12-24"));
  assert.deepEqual(days, [
    { date: "2026-12-20", weekday: "일", day: 20, today: false, dots: ["eucharist"], bonus: [] },
    { date: "2026-12-21", weekday: "월", day: 21, today: false, dots: ["morning", "evening"], bonus: ["compline"] },
    { date: "2026-12-22", weekday: "화", day: 22, today: false, dots: [], bonus: ["midday", "compline"] },
    { date: "2026-12-23", weekday: "수", day: 23, today: false, dots: [], bonus: [] },
    { date: "2026-12-24", weekday: "목", day: 24, today: true, dots: ["eucharist", "morning", "evening"], bonus: ["midday", "compline"] },
    { date: "2026-12-25", weekday: "금", day: 25, today: false, dots: [], bonus: [] },
    { date: "2026-12-26", weekday: "토", day: 26, today: false, dots: [], bonus: [] },
  ]);
});

test("weekDays: 기록이 없으면 일곱 칸 모두 비어 있고 오늘만 표시된다", () => {
  const days = plain(fns.weekDays(undefined, "2026-12-26"));
  assert.equal(days.length, 7);
  assert.deepEqual(days.map((d) => d.today), [false, false, false, false, false, false, true]);
  assert.ok(days.every((d) => d.dots.length === 0 && d.bonus.length === 0));
  assert.deepEqual(plain(fns.weekDays({}, "bad")), []);
});

// ── weekLabel ──

const label = (offices, today) => fns.weekLabel(fns.weekDays({ offices }, today));

test("weekLabel: 기록이 없는 주", () => {
  assert.equal(label({}, "2026-12-24"), "이번 주 기록 없음, 오늘은 12월 24일 목요일");
  assert.equal(label({ "2026-12-19": "m" }, "2026-12-20"), "이번 주 기록 없음, 오늘은 12월 20일 일요일");
  assert.equal(fns.weekLabel([]), "이번 주 기록 없음");
});

test("weekLabel: 기도 하나, 둘, 셋과 덤 표시 — 설계 §9의 예. 달은 처음 말하는 날짜에만 붙인다", () => {
  assert.equal(
    label({ "2026-12-20": "e", "2026-12-21": "cmv", "2026-12-24": "demv" }, "2026-12-24"),
    "이번 주 기록: 12월 20일 일요일 감사성찬례, 21일 월요일 아침기도와 저녁기도, 덤으로 밤기도, "
      + "24일 목요일(오늘) 감사성찬례, 아침기도와 저녁기도, 덤으로 낮기도",
  );
});

test("weekLabel: 덤 표시만 있는 날과 덤 표시 둘", () => {
  assert.equal(label({ "2026-12-22": "cd" }, "2026-12-22"), "이번 주 기록: 12월 22일 화요일(오늘) 덤으로 낮기도와 밤기도");
});

test("weekLabel: 기록이 있지만 오늘은 없으면 끝에 오늘의 날짜와 요일을 붙인다", () => {
  assert.equal(label({ "2026-12-20": "e" }, "2026-12-25"), "이번 주 기록: 12월 20일 일요일 감사성찬례, 오늘은 25일 금요일");
  assert.equal(label({ "2026-12-26": "m" }, "2026-12-25"), "이번 주 기록: 12월 26일 토요일 아침기도, 오늘은 25일 금요일");
});

test("weekLabel: 달이 바뀌는 주는 달이 바뀐 날짜에 다시 달을 붙인다", () => {
  const offices = { "2026-12-27": "e", "2026-12-31": "m", "2027-01-01": "v" };
  assert.equal(label(offices, "2026-12-31"),
    "이번 주 기록: 12월 27일 일요일 감사성찬례, 31일 목요일(오늘) 아침기도, 1월 1일 금요일 저녁기도");
  // 끝의 오늘도 같은 규칙이다: 앞에서 말한 날짜와 달이 다르면 달을 붙이고, 같으면 뺀다
  assert.equal(label({ "2026-12-28": "e" }, "2027-01-01"), "이번 주 기록: 12월 28일 월요일 감사성찬례, 오늘은 1월 1일 금요일");
  assert.equal(label({ "2027-01-02": "e" }, "2027-01-01"), "이번 주 기록: 1월 2일 토요일 감사성찬례, 오늘은 1일 금요일");
  assert.equal(label({}, "2027-01-01"), "이번 주 기록 없음, 오늘은 1월 1일 금요일");
});

test("weekDays: 날짜 숫자는 그날의 일이고 달이 바뀌면 1부터 다시 센다", () => {
  assert.deepEqual(fns.weekDays({}, "2026-12-31").map((d) => d.day), [27, 28, 29, 30, 31, 1, 2]);
  assert.deepEqual(fns.weekDays({}, "2028-03-01").map((d) => d.day), [27, 28, 29, 1, 2, 3, 4]); // 윤년의 2월 29일
});

// ── monthOffices ──

test("monthOffices: 그 달의 기록이 있는 날만 날짜의 차례로, 다섯 기도를 모두 돌려준다", () => {
  const reading = { offices: {
    "2026-12-31": "c",
    "2026-12-01": "dmv",
    "2026-11-30": "e",
    "2027-01-01": "e",
    "2026-12-15": "xz",
    "2026-12-16": "",
    "2026-12-32": "e",
    "2026-02-30": "e",
  } };
  const m = fns.monthOffices(reading, 2026, 12);
  assert.deepEqual(plain([...m]), [
    ["2026-12-01", ["morning", "midday", "evening"]],
    ["2026-12-31", ["compline"]],
  ]);
  assert.deepEqual(plain([...fns.monthOffices(reading, 2026, 2)]), []);
  assert.deepEqual(plain([...fns.monthOffices(reading, 2026, 11)]), [["2026-11-30", ["eucharist"]]]);
  for (const [y, mo] of [[2026, 0], [2026, 13], [2026.5, 1], ["2026", 12]]) {
    assert.equal(fns.monthOffices(reading, y, mo).size, 0, `${y}-${mo}`);
  }
  assert.equal(fns.monthOffices(undefined, 2026, 12).size, 0);
});

// ── sameDay ──

test("sameDay: 화면의 날짜가 연 때의 기기 날짜와 같을 때만 참 — 설계 §5의 경우들", () => {
  const cases = [
    ["오늘 아침기도", "2026-12-24", "2026-12-24", true],
    ["어제 놓친 저녁기도를 오늘 읽음", "2026-12-23", "2026-12-24", false],
    ["토요일에 주일의 독서를 미리 읽음", "2026-12-27", "2026-12-26", false],
    ["12월 24일 밤에 25일의 성탄 밤", "2026-12-25", "2026-12-24", false],
    ["성 토요일에 연 부활밤을 자정 뒤에 끝냄", "2027-03-27", "2027-03-27", true],
    ["23시 30분에 연 밤기도를 다음 날 다시 열어 끝냄", "2026-12-23", "2026-12-24", false],
    ["지난 6월의 오순절 독서", "2026-05-24", "2026-12-24", false],
  ];
  for (const [name, date, opened, want] of cases) assert.equal(fns.sameDay(date, opened), want, name);
  assert.equal(fns.sameDay("bad", "bad"), false);
  assert.equal(fns.sameDay("", ""), false);
  assert.equal(fns.sameDay(undefined, undefined), false);
});

// ── officeDayOf ──

test("officeDayOf: 밤기도만 5시 전이면 전날이고, 다른 기도는 기기의 날짜 — 이슈 #1187", () => {
  const cases = [
    ["0시 정각의 밤기도", "compline", "2026-12-25", 0, "2026-12-24"],
    ["1시 6분의 밤기도", "compline", "2026-12-25", 66, "2026-12-24"],
    ["4시 59분의 밤기도", "compline", "2026-12-25", 4 * 60 + 59, "2026-12-24"],
    ["5시 정각의 밤기도", "compline", "2026-12-25", 5 * 60, "2026-12-25"],
    ["21시의 밤기도", "compline", "2026-12-25", 21 * 60, "2026-12-25"],
    ["23시 59분의 밤기도", "compline", "2026-12-25", 23 * 60 + 59, "2026-12-25"],
    ["0시 30분의 아침기도", "morning", "2026-12-25", 30, "2026-12-25"],
    ["0시 30분의 감사성찬례(성탄 밤)", "eucharist", "2026-12-25", 30, "2026-12-25"],
    ["1시의 저녁기도", "evening", "2026-12-25", 60, "2026-12-25"],
    ["1시의 낮기도", "midday", "2026-12-25", 60, "2026-12-25"],
    ["달이 바뀜", "compline", "2027-01-01", 60, "2026-12-31"],
    ["해가 바뀜", "compline", "2027-01-01", 0, "2026-12-31"],
    ["3월 1일(평년)", "compline", "2027-03-01", 60, "2027-02-28"],
    ["3월 1일(윤년)", "compline", "2028-03-01", 60, "2028-02-29"],
    ["일요일 새벽은 토요일", "compline", "2026-12-27", 60, "2026-12-26"],
  ];
  for (const [name, tab, today, minutes, want] of cases) assert.equal(fns.officeDayOf(tab, today, minutes), want, name);
  // 형식에 맞지 않는 날짜와 0000-01-01은 하루 당기지 못해 그대로다
  assert.equal(fns.officeDayOf("compline", "bad", 60), "bad");
  assert.equal(fns.officeDayOf("compline", "0000-01-01", 60), "0000-01-01");
  assert.equal(fns.officeDayOf("compline", "2026-12-25", -1), "2026-12-25");
  assert.equal(fns.officeDayOf("compline", "2026-12-25", Number.NaN), "2026-12-25");
});

// ── 상수 ──

test("글자와 점, 덤 표시의 기도", () => {
  assert.deepEqual(plain(fns.OFFICE_MARK), { eucharist: "e", morning: "m", midday: "d", evening: "v", compline: "c" });
  assert.deepEqual(plain(fns.DOT_OFFICES), ["eucharist", "morning", "evening"]);
  assert.deepEqual(plain(fns.BONUS_OFFICES), ["midday", "compline"]);
  assert.equal(fns.normalizeMarks("vmvm"), "mv");
  assert.equal(fns.normalizeMarks("V"), "");
});

test("store-v2.js의 병합과 같은 형식 검사를 쓴다", () => {
  const store = fs.readFileSync(path.resolve(__dirname, "../../js/sync/store-v2.js"), "utf8");
  const pat = (src, name) => src.match(new RegExp(`const ${name} = (/.+/);`))?.[1];
  assert.equal(pat(store, "_OFFICE_DATE_RE"), pat(SOURCE, "OFFICE_DATE_RE"));
  assert.equal(pat(store, "_OFFICE_VALUE_RE"), pat(SOURCE, "OFFICE_VALUE_RE"));
  assert.ok(pat(SOURCE, "OFFICE_DATE_RE"));
});

// ── 판정의 대상과 읽은 줄의 기억(설계 §5) ──

const verse = (target, book, chapter, vkey, optional = false) => ({ target, optional, verse: true, book, chapter, vkey, text: "" });
const rite = (target, text, optional = false) => ({ target, optional, verse: false, book: "", chapter: "", vkey: "", text });

test("officeTargetNames: 대상 칸의 줄만 이름을 받고, 생략할 수 있는 줄과 대상 밖의 줄은 null이다", () => {
  const names = plain(fns.officeTargetNames([
    rite(null, "○ 주님, 제 입술을 열어 주소서."),
    verse(null, "lps", "95", "1/0"),           // 초대 시편(대상 밖)
    verse("psalm", "lps", "121", "1/0"),
    verse("psalm", "lps", "121", "2/0"),
    verse("psalm", "lps", "126", "1/0", true),  // 생략할 수 있는 시편
    verse("first", "isa", "35", "3/0", true),   // 〔 〕 선택 구절
    verse("first", "isa", "35", "4/0"),
    rite("lesson", "주님의 말씀"),
    rite("lesson", "하느님, 감사합니다."),
  ]));
  assert.deepEqual(names, [
    null, null, "psalm|lps:121|1/0", "psalm|lps:121|2/0", null, null, "first|isa:35|4/0", "lesson|0|주님의 말씀", "lesson|1|하느님, 감사합니다.",
  ]);
});

test("officeTargetNames: 같은 줄을 다시 그려도 같은 이름이고, 고른 독서가 바뀌면 이름이 달라진다", () => {
  const a = fns.officeTargetNames([verse("second", "rom", "8", "1/0"), rite("lesson", "가")]);
  const again = fns.officeTargetNames([verse("second", "rom", "8", "1/0"), rite("lesson", "가")]);
  const other = fns.officeTargetNames([verse("second", "heb", "8", "1/0"), rite("lesson", "나")]);
  assert.deepEqual(plain(a), plain(again));
  assert.notEqual(a[0], other[0]);
  assert.notEqual(a[1], other[1]);
});

test("rememberTargets: 대상을 모두 읽어야 참이고, 다시 그린 방문에서도 읽은 줄을 이어 간다", () => {
  const memory = new Map();
  const key = "2026-12-24|evening";
  const names = ["psalm|a", "psalm|b", null, "second|c"];
  assert.equal(fns.rememberTargets(memory, key, names, [true, false, true, false]), false);
  assert.equal(fns.rememberTargets(memory, key, names, [false, true, false, false]), false, "앞에서 읽은 줄을 기억한다");
  // 서신의 「또는」을 골라 다시 그림: 서신의 이름이 바뀌고 시편은 그대로다
  const redrawn = ["psalm|a", "psalm|b", null, "second|d"];
  assert.equal(fns.rememberTargets(memory, key, redrawn, [false, false, false, true]), true);
  // 대상 밖의 줄(null)은 읽었어도 기억에 넣지 않는다
  assert.deepEqual([...memory.get(key)].sort(), ["psalm|a", "psalm|b", "second|d"]);
});

test("rememberTargets: 대상이 없으면 거짓이고 기억을 만들지 않는다. 날짜와 탭이 다르면 따로 기억한다", () => {
  const memory = new Map();
  assert.equal(fns.rememberTargets(memory, "2026-12-24|morning", [null, null], [true, true]), false);
  assert.equal(memory.size, 0);
  assert.equal(fns.rememberTargets(memory, "2026-12-24|morning", ["x"], [true]), true);
  assert.equal(fns.rememberTargets(memory, "2026-12-24|eucharist", ["x"], [false]), false);
  assert.equal(fns.rememberTargets(memory, "2026-12-23|morning", ["x"], [false]), false);
});

test("pruneTargets: 오늘보다 이틀 넘게 앞선 날짜와 읽을 수 없는 키를 지운다", () => {
  const memory = new Map([
    ["2026-12-24|morning", new Set(["a"])],
    ["2026-12-22|evening", new Set(["a"])],
    ["2026-12-21|evening", new Set(["a"])],
    ["2026-12-25|eucharist", new Set(["a"])],
    ["bad|morning", new Set(["a"])],
  ]);
  fns.pruneTargets(memory, "2026-12-24");
  assert.deepEqual([...memory.keys()].sort(), ["2026-12-22|evening", "2026-12-24|morning", "2026-12-25|eucharist"]);
  fns.pruneTargets(memory, "bad");
  assert.equal(memory.size, 3, "오늘을 읽지 못하면 지우지 않는다");
});

test("weekMarksKey: 이번 주가 보이는 것이 같으면 같은 키, 이번 주의 점이나 주가 바뀌면 다른 키다", () => {
  const a = fns.weekMarksKey({ offices: { "2026-12-24": "mv", "2026-12-19": "e" } }, "2026-12-24");
  assert.equal(fns.weekMarksKey({ offices: { "2026-12-24": "vmz" } }, "2026-12-24"), a, "순서, 모르는 글자, 지난 주의 기록은 키를 바꾸지 않는다");
  assert.notEqual(fns.weekMarksKey({ offices: { "2026-12-24": "emv" } }, "2026-12-24"), a);
  assert.notEqual(fns.weekMarksKey({ offices: { "2026-12-24": "mv" } }, "2026-12-27"), a, "새 주");
  assert.equal(fns.weekMarksKey(undefined, "2026-12-24"), fns.weekMarksKey({ offices: { "2026-12-27": "m" } }, "2026-12-24"));
});
