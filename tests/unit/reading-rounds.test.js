// ── Unit tests for js/app/reading-rounds.js ─────────────────────────────────
// Run with: node --test tests/unit/reading-rounds.test.js
//
// Runs the ROUNDS_CALC block in node:vm (same approach as office-log.test.js). ADR-102 §4, 설계 reading-grid §5, §6, §15.

import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = fs.readFileSync(path.resolve(__dirname, "../../js/app/reading-rounds.js"), "utf8");

function extractBlock(name, source) {
  const begin = `// ── BEGIN ${name} ──`;
  const end = `// ── END ${name} ──`;
  const startIdx = source.indexOf(begin);
  const endIdx = source.indexOf(end);
  if (startIdx < 0 || endIdx < 0) throw new Error(`marker block ${name} not found`);
  return source.slice(startIdx, endIdx + end.length);
}

const ctx = vm.createContext({ Object, Array, Number, String, Math, Map, Set });
vm.runInContext(
  `${extractBlock("ROUNDS_CALC", SOURCE)}
   this.fns = { ROUND_KEY_RE, PICTURE_ID_RE, ROUND_DONE_MAX, currentRound, roundPicture, roundDone, roundsToFinish, withRoundDone,
     pickPicture };`,
  ctx,
  { filename: "reading-rounds.js" },
);
const fns = ctx.fns;
// Cross-realm values have the vm's prototypes, which trips assert.deepEqual.
const plain = (v) => JSON.parse(JSON.stringify(v));

const FIRST = "3f9c1a7e5b2d4c80", PB = "a41d0c9e77b25f13", PC = "0b7e5d2c9a184f36", PD = "ffffffffffffffff";
const LIST = [{ id: FIRST }, { id: PB }, { id: PC }];
const never = () => { throw new Error("random을 부르지 않아야 한다"); };

// ── currentRound ──

test("currentRound: 통독 횟수에 1을 더한 값이고, 횟수가 형식에 맞지 않으면 1회차다(설계 §4)", () => {
  assert.equal(fns.currentRound(0), 1);
  assert.equal(fns.currentRound(3), 4);
  for (const bad of [-1, 1.5, NaN, "2", undefined]) assert.equal(fns.currentRound(bad), 1, String(bad));
});

// ── roundPicture, roundDone ──

test("roundPicture: p와 t가 모두 형식에 맞을 때만 그림 기록이고, c는 1일 때만 참이다(설계 §5)", () => {
  const reading = { rounds: {
    "1": { done: 5 }, "2": { p: FIRST, t: 100, c: 1, done: 9 }, "3": { p: PB, t: 0 }, "4": { p: PB, t: 7, c: true },
    "5": { p: PB }, "6": { p: PB.toUpperCase(), t: 1 }, "7": { p: PB, t: -1 }, "8": [FIRST, 1], "9": { p: PB, t: 1.5 },
  } };
  assert.equal(fns.roundPicture(reading, 1), null);
  assert.deepEqual(plain(fns.roundPicture(reading, 2)), { p: FIRST, t: 100, c: true });
  assert.deepEqual(plain(fns.roundPicture(reading, 3)), { p: PB, t: 0, c: false });
  assert.deepEqual(plain(fns.roundPicture(reading, 4)), { p: PB, t: 7, c: false });
  for (const k of [5, 6, 7, 8, 9, 10, 0, -1]) assert.equal(fns.roundPicture(reading, k), null, String(k));
  // rounds가 없는 옛 형식의 기록, 형식이 틀린 rounds
  for (const r of [{}, { counts: {} }, { rounds: null }, { rounds: [] }, { rounds: "x" }, undefined]) {
    assert.equal(fns.roundPicture(r, 1), null, JSON.stringify(r));
    assert.equal(fns.roundDone(r, 1), null, JSON.stringify(r));
  }
});

test("roundDone: 0 이상의 정수일 때만 그 값이고, 그림 기록이 없어도 읽는다(설계 §5, §9)", () => {
  const reading = { rounds: { "1": { done: 1765432100 }, "2": { p: FIRST, t: 1, done: 0 }, "3": { done: -5 }, "4": { done: "9" }, "5": { p: FIRST, t: 1 } } };
  assert.equal(fns.roundDone(reading, 1), 1765432100);
  assert.equal(fns.roundDone(reading, 2), 0);
  for (const k of [3, 4, 5, 6]) assert.equal(fns.roundDone(reading, k), null, String(k));
});

test("roundPicture, roundDone: __proto__와 내장 속성 이름은 회차가 아니다", () => {
  const reading = JSON.parse(`{"rounds": {"__proto__": {"p": "${FIRST}", "t": 1, "done": 3}}}`);
  assert.equal(fns.roundPicture(reading, /** @type {any} */ ("__proto__")), null);
  assert.equal(fns.roundDone({ rounds: {} }, /** @type {any} */ ("constructor")), null);
  assert.equal(fns.roundDone({ rounds: {} }, /** @type {any} */ ("toString")), null);
});

// ── roundsToFinish ──

test("roundsToFinish: 새로 마친 회차(cheered < k <= 통독 횟수)마다 done이 없으면 적는다(설계 §5 「쓰는 때」 둘째 줄)", () => {
  assert.deepEqual(plain(fns.roundsToFinish({ cheered: 1, rounds: { "2": { p: FIRST, t: 1 } } }, 2)), { late: [], fresh: [2] });
  // 동기화로 여러 회차를 한꺼번에 마쳤다: 그림 기록이 없는 회차에도 적는다
  assert.deepEqual(plain(fns.roundsToFinish({ cheered: 1 }, 4)), { late: [], fresh: [2, 3, 4] });
  // 이미 done이 있는 회차(다른 기기가 적었다)는 그대로 둔다
  assert.deepEqual(plain(fns.roundsToFinish({ cheered: 0, rounds: { "1": { done: 9 } } }, 2)), { late: [], fresh: [2] });
  // 형식이 틀린 done은 없는 것이다
  assert.deepEqual(plain(fns.roundsToFinish({ cheered: 0, rounds: { "1": { done: "9" } } }, 1)), { late: [], fresh: [1] });
  // 통독 횟수가 cheered 이하면 새로 마친 회차가 없다
  assert.deepEqual(plain(fns.roundsToFinish({ cheered: 3 }, 3)), { late: [], fresh: [] });
  assert.deepEqual(plain(fns.roundsToFinish({ cheered: 3 }, 2)), { late: [], fresh: [] });
  // cheered가 없거나 형식이 틀리면 0으로 본다
  assert.deepEqual(plain(fns.roundsToFinish({}, 1)), { late: [], fresh: [1] });
  assert.deepEqual(plain(fns.roundsToFinish({ cheered: "2" }, 1)), { late: [], fresh: [1] });
  assert.deepEqual(plain(fns.roundsToFinish(undefined, 0)), { late: [], fresh: [] });
});

test("roundsToFinish: 이 기능 전에 마친 회차에는 적지 않는다 — 날을 지어내지 않는다(설계 §5)", () => {
  assert.deepEqual(plain(fns.roundsToFinish({ cheered: 2, counts: {} }, 2)), { late: [], fresh: [] });
  assert.deepEqual(plain(fns.roundsToFinish({ cheered: 2, rounds: { "3": { p: FIRST, t: 1 } } }, 2)), { late: [], fresh: [] });
});

test("roundsToFinish: 그림 기록이 있는 회차가 cheered와 통독 횟수 이하인데 done이 없으면 늦게 적는다(설계 §5 셋째 줄, 경우 5-1)", () => {
  // 옛 버전 기기가 3회차를 마치고 축하했다: 새 버전은 받은 뒤 통독 횟수가 cheered와 같아 축하하지 않는다
  const reading = { cheered: 3, rounds: { "1": { done: 1 }, "2": { p: FIRST, t: 5, done: 6 }, "3": { p: PB, t: 7, c: 1 } } };
  assert.deepEqual(plain(fns.roundsToFinish(reading, 3)), { late: [3], fresh: [] });
  // 그림 기록이 없는 회차는 늦게 적지 않는다(그 회차를 언제 마쳤는지 알 수 없다)
  assert.deepEqual(plain(fns.roundsToFinish({ cheered: 3, rounds: { "3": { c: 1 } } }, 3)), { late: [], fresh: [] });
  // 통독 횟수가 그 회차보다 작으면(데이터가 바뀌어 다시 이번 회차가 되었다) 적지 않는다
  assert.deepEqual(plain(fns.roundsToFinish(reading, 2)), { late: [], fresh: [] });
  // cheered가 그 회차보다 작으면 늦게 적지 않고 새로 마친 회차로 적는다
  assert.deepEqual(plain(fns.roundsToFinish({ cheered: 2, rounds: { "3": { p: PB, t: 7 } } }, 3)), { late: [], fresh: [3] });
  // 둘이 함께: 늦게 적을 회차와 새로 마친 회차
  assert.deepEqual(plain(fns.roundsToFinish({ cheered: 2, rounds: { "2": { p: FIRST, t: 1 }, "10": { p: PB, t: 2 } } }, 4)),
    { late: [2], fresh: [3, 4] });
  // 회차는 작은 것부터
  assert.deepEqual(plain(fns.roundsToFinish({ cheered: 12, rounds: { "10": { p: PB, t: 2 }, "9": { p: PC, t: 1 }, "2": { p: FIRST, t: 0 } } }, 12)).late,
    [2, 9, 10]);
});

test("roundsToFinish: 한 번에 새로 적는 회차는 가장 늦은 ROUND_DONE_MAX개까지다 — 손상된 큰 횟수", () => {
  const max = fns.ROUND_DONE_MAX;
  const { fresh } = plain(fns.roundsToFinish({ cheered: 0 }, 1e12));
  assert.equal(fresh.length, max);
  assert.equal(fresh[0], 1e12 - max + 1);
  assert.equal(fresh.at(-1), 1e12);
  assert.equal(plain(fns.roundsToFinish({ cheered: 5 }, 5 + max)).fresh.length, max);
  assert.equal(plain(fns.roundsToFinish({ cheered: 5 }, 5 + max)).fresh[0], 6);
});

// ── withRoundDone ──

test("withRoundDone: 회차마다 done을 적고 다른 필드는 그대로 두며, 받은 기록은 바꾸지 않는다(설계 §5)", () => {
  const reading = { rounds: { "2": { p: FIRST, t: 5, c: 1, x: [1] }, "3": "bad", "4": { done: 1 } } };
  const before = JSON.stringify(reading);
  const out = plain(fns.withRoundDone(reading, [2, 3, 5], 1798000000));
  assert.deepEqual(out, {
    "2": { p: FIRST, t: 5, c: 1, x: [1], done: 1798000000 }, "3": { done: 1798000000 }, "4": { done: 1 }, "5": { done: 1798000000 },
  });
  assert.equal(JSON.stringify(reading), before);
  // rounds가 없는 옛 형식의 기록
  assert.deepEqual(plain(fns.withRoundDone({}, [1], 7)), { "1": { done: 7 } });
  // 시각이 형식에 맞지 않으면 적지 않는다
  for (const bad of [-1, 1.5, NaN]) assert.deepEqual(plain(fns.withRoundDone({}, [1], bad)), {}, String(bad));
  // 회차 번호가 형식에 맞지 않으면 적지 않는다
  assert.deepEqual(plain(fns.withRoundDone({}, [0, -1, 1.5], 7)), {});
});

// ── pickPicture ──

test("pickPicture: 처음 받는 그림은 통독 횟수와 회차 번호와 상관없이 first다(설계 §6 정하는 함수 1)", () => {
  assert.equal(fns.pickPicture(LIST, FIRST, undefined, never), FIRST);
  assert.equal(fns.pickPicture(LIST, FIRST, {}, never), FIRST);
  // 이미 완독한 적이 있어도(done만 있는 회차) 그림 기록이 아니므로 처음이다
  assert.equal(fns.pickPicture(LIST, FIRST, { "1": { done: 5 }, "2": { done: 9 } }, never), FIRST);
  // 형식이 틀린 기록도 그림 기록이 아니다
  assert.equal(fns.pickPicture(LIST, FIRST, { "1": { p: PB }, "2": { p: "x", t: 1 } }, never), FIRST);
  // first가 목록에 없어도 first다
  assert.equal(fns.pickPicture([{ id: PB }], FIRST, {}, never), FIRST);
});

test("pickPicture: 그림 기록이 있으면 first와 쓴 그림을 뺀 목록의 그림에서 random으로 고른다(설계 §6 정하는 함수 2-3)", () => {
  // first는 기록에 없어도(다른 기기의 기록을 아직 받지 않았다) 쓴 그림이다
  const rounds = { "2": { p: PB, t: 1 } };
  assert.equal(fns.pickPicture(LIST, FIRST, rounds, () => 0), PC);
  assert.equal(fns.pickPicture(LIST, FIRST, rounds, () => 0.999), PC);
  const four = [...LIST, { id: PD }];
  assert.equal(fns.pickPicture(four, FIRST, { "1": { p: FIRST, t: 1 } }, () => 0), PB);
  assert.equal(fns.pickPicture(four, FIRST, { "1": { p: FIRST, t: 1 } }, () => 0.34), PC);
  assert.equal(fns.pickPicture(four, FIRST, { "1": { p: FIRST, t: 1 } }, () => 0.99), PD);
  // random이 범위를 벗어나면 0으로 본다
  assert.equal(fns.pickPicture(four, FIRST, { "1": { p: FIRST, t: 1 } }, () => 1), PB);
  assert.equal(fns.pickPicture(four, FIRST, { "1": { p: FIRST, t: 1 } }, () => NaN), PB);
});

test("pickPicture: 쓰지 않은 그림이 없으면 마지막으로 쓴 회차가 가장 오래된 그림이고, 같으면 목록의 차례가 앞이다(설계 §6 정하는 함수 4)", () => {
  // first를 쓴 적이 없으면 0회차로 보아 first가 먼저다
  assert.equal(fns.pickPicture(LIST, FIRST, { "1": { p: PB, t: 1 }, "2": { p: PC, t: 2 } }, never), FIRST);
  assert.equal(fns.pickPicture(LIST, FIRST, { "1": { p: FIRST, t: 1 }, "2": { p: PB, t: 2 }, "3": { p: PC, t: 3 } }, never), FIRST);
  assert.equal(fns.pickPicture(LIST, FIRST, { "1": { p: FIRST, t: 1 }, "2": { p: PB, t: 2 }, "3": { p: PC, t: 3 }, "4": { p: FIRST, t: 4 } }, never), PB);
  // 같은 그림을 여러 회차에 썼으면 마지막 회차로 본다
  assert.equal(fns.pickPicture(LIST, FIRST, { "1": { p: PB, t: 1 }, "2": { p: FIRST, t: 2 }, "3": { p: PC, t: 3 }, "4": { p: PB, t: 4 } }, never), FIRST);
  // 회차 번호를 숫자로 비교한다("10" > "9")
  assert.equal(fns.pickPicture(LIST, FIRST, { "9": { p: FIRST, t: 9 }, "10": { p: PB, t: 1 }, "11": { p: PC, t: 0 } }, never), FIRST);
  // 그림이 한 장뿐이면 둘째 그림부터 그 그림을 다시 받는다
  assert.equal(fns.pickPicture([{ id: FIRST }], FIRST, { "1": { p: FIRST, t: 1 } }, never), FIRST);
});

test("pickPicture: 회차 번호로 비교하므로 기기 시각(t)과 상관없다", () => {
  const a = { "1": { p: FIRST, t: 9e9 }, "2": { p: PB, t: 1 }, "3": { p: PC, t: 5 } };
  assert.equal(fns.pickPicture(LIST, FIRST, a, never), FIRST);
});

test("pickPicture: 목록에 형식에 맞는 그림이 없거나 first가 형식에 맞지 않으면 null이다(설계 §6 정하는 함수 5)", () => {
  assert.equal(fns.pickPicture([], FIRST, {}, never), null);
  assert.equal(fns.pickPicture([{ id: "x" }, { id: 3 }, null, "abc"], FIRST, {}, never), null);
  assert.equal(fns.pickPicture(/** @type {any} */ (null), FIRST, {}, never), null);
  assert.equal(fns.pickPicture(LIST, "x", {}, never), null);
  assert.equal(fns.pickPicture(LIST, FIRST.toUpperCase(), {}, never), null);
});

test("pickPicture: 목록의 같은 그림은 한 번만 세고, 형식이 틀린 항목은 건너뛴다", () => {
  const list = [{ id: FIRST }, { id: PB }, { id: PB }, { id: "bad" }, { id: PC }];
  assert.equal(fns.pickPicture(list, FIRST, { "1": { p: FIRST, t: 1 } }, () => 0.5), PC);
});

// ── 병합과 같은 형식 ──

test("store-v2.js의 병합과 같은 형식 검사를 쓴다", () => {
  const store = fs.readFileSync(path.resolve(__dirname, "../../js/sync/store-v2.js"), "utf8");
  const pat = (src, name) => src.match(new RegExp(`const ${name} = (/.+/);`))?.[1];
  assert.ok(pat(SOURCE, "ROUND_KEY_RE"));
  assert.equal(pat(store, "_ROUND_KEY_RE"), pat(SOURCE, "ROUND_KEY_RE"));
  assert.equal(pat(store, "_ROUND_PICTURE_RE"), pat(SOURCE, "PICTURE_ID_RE"));
});
