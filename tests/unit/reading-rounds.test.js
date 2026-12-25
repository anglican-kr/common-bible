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

const ctx = vm.createContext({ Object, Array, Number, String, Math, Map, Set, Uint8Array, Promise });
vm.runInContext(
  `${extractBlock("ROUNDS_CALC", SOURCE)}
   ${extractBlock("ROUNDS_FLOW", SOURCE)}
   this.fns = { ROUND_KEY_RE, PICTURE_ID_RE, ROUND_DONE_MAX, currentRound, roundPicture, roundDone, roundsToFinish, withRoundDone,
     pickPicture, parseArtList, parseArtPicture, justFinished, pickMarkerState, storedPicture, choosePicture, PICK_WAIT_MS, SYNC_WAIT_MS,
     ART_MAX_CELLS, roundLogEntries };`,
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


// ── 그림 파일의 형식 검사(설계 §8, 5단계) ──

const b64 = (bytes) => Buffer.from(bytes).toString("base64");
const atob = (s) => Buffer.from(s, "base64").toString("latin1");
const strictAtob = (s) => { if (!/^[A-Za-z0-9+/]*={0,2}$/.test(s)) throw new Error("bad"); return atob(s); };

test("parseArtList: format 1, 형식에 맞는 first, 배열인 pictures만 받는다", () => {
  assert.deepEqual(plain(fns.parseArtList({ format: 1, first: FIRST, pictures: [{ id: FIRST }, { id: "x" }] })),
    { first: FIRST, pictures: [{ id: FIRST }, { id: "x" }] });
  assert.deepEqual(plain(fns.parseArtList({ format: 1, first: FIRST, pictures: [] })), { first: FIRST, pictures: [] });
  for (const bad of [null, [], "x", { format: 2, first: FIRST, pictures: [] }, { format: 1, first: "ABC", pictures: [] },
    { format: 1, first: FIRST }, { format: 1, first: FIRST, pictures: {} }, { first: FIRST, pictures: [] }]) {
    assert.equal(fns.parseArtList(bad), null, JSON.stringify(bad));
  }
});

test("parseArtPicture: 크기와 rgb의 길이가 맞으면 바이트 배열로 풀고, 제목이 문자열이 아니면 빈 글자다", () => {
  const rgb = b64([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  const pic = fns.parseArtPicture({ format: 1, width: 2, height: 2, rgb, title: "띠", artist: "작가", year: 7, cover: null }, atob);
  assert.equal(pic.width, 2);
  assert.equal(pic.height, 2);
  assert.deepEqual([...pic.rgb], [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  assert.equal(pic.rgb instanceof Uint8Array, true);
  assert.deepEqual([pic.title, pic.artist, pic.year, pic.cover], ["띠", "작가", "", null]);
  const covered = fns.parseArtPicture({ format: 1, width: 2, height: 2, rgb, cover: { dark: "#101010" } }, atob);
  assert.deepEqual(plain(covered.cover), { dark: "#101010" });
});

test("parseArtPicture: 형식이 틀리면 null이다(크기, rgb의 길이, base64, cover, format)", () => {
  const rgb = b64(new Array(12).fill(9));
  const base = { format: 1, width: 2, height: 2, rgb };
  for (const [why, json] of [
    ["format", { ...base, format: 2 }], ["width 0", { ...base, width: 0 }], ["height 소수", { ...base, height: 1.5 }],
    ["길이", { ...base, width: 3 }], ["rgb 없음", { ...base, rgb: undefined }], ["base64가 아님", { ...base, rgb: "!!!" }],
    ["cover 문자열", { ...base, cover: "#000000" }], ["cover 색", { ...base, cover: { light: "white" } }],
    ["너무 큼", { ...base, width: 157, height: 5000 }], ["객체가 아님", [base]],
  ]) assert.equal(fns.parseArtPicture(json, strictAtob), null, why);
});

test("storedPicture: 기기에 저장한 그림은 rgb가 Uint8Array이고 크기와 맞을 때만이다", () => {
  const rgb = new Uint8Array(12);
  assert.equal(fns.storedPicture({ width: 2, height: 2, rgb, title: "t" }).title, "t");
  assert.equal(fns.storedPicture({ width: 2, height: 2, rgb: [...rgb] }), null);
  assert.equal(fns.storedPicture({ width: 2, height: 3, rgb }), null);
  assert.equal(fns.storedPicture(null), null);
});

// ── 완독 직후와 올리지 않은 고르기 표시(설계 §6의 1, 2) ──

test("justFinished: 앞 회차가 그림 기록이고 done이 있으며 그보다 늦은 읽은 때의 기록이 없을 때만이다", () => {
  const reading = { rounds: { "1": { p: FIRST, t: 10, done: 500 } } };
  assert.deepEqual(plain(fns.justFinished(reading, 2, [[400, "gen", 1, 60], [500, "rev", 22, 30]])),
    { round: 1, picture: { p: FIRST, t: 10, c: false }, done: 500 });
  assert.equal(fns.justFinished(reading, 2, [[501, "gen", 1, 60]]), null, "마친 뒤에 센 장이 있다");
  assert.equal(fns.justFinished(reading, 1, []), null, "1회차의 앞 회차는 없다");
  assert.equal(fns.justFinished({ rounds: { "1": { p: FIRST, t: 10 } } }, 2, []), null, "done이 없으면 건너뛴다");
  assert.equal(fns.justFinished({ rounds: { "1": { done: 500 } } }, 2, []), null, "그림 기록이 아니다");
  assert.notEqual(fns.justFinished(reading, 2, ["x", null, [undefined]]), null, "형식이 틀린 건은 보지 않는다");
});

test("pickMarkerState: 표시가 이번 회차의 그 그림 기록이면 30초 동안 기다리고, 그 뒤나 시계를 되돌렸으면 stale이다", () => {
  const pic = { p: FIRST, t: 100, c: true };
  const m = { R: 2, p: FIRST, t: 100, at: 10_000 };
  assert.equal(fns.pickMarkerState(m, 2, pic, 10_000 + fns.PICK_WAIT_MS), "waiting");
  assert.equal(fns.pickMarkerState(m, 2, pic, 10_001 + fns.PICK_WAIT_MS), "stale");
  assert.equal(fns.pickMarkerState(m, 2, pic, 9_999), "stale");
  assert.equal(fns.pickMarkerState(m, 3, pic, 10_000), "none", "다른 회차");
  assert.equal(fns.pickMarkerState({ ...m, t: 101 }, 2, pic, 10_000), "none", "다른 기록(병합이 다른 그림을 남겼다)");
  assert.equal(fns.pickMarkerState(null, 2, pic, 10_000), "none");
  assert.equal(fns.pickMarkerState(m, 2, null, 10_000), "none");
  assert.equal(fns.SYNC_WAIT_MS < fns.PICK_WAIT_MS, true, "고른 탭이 기다리는 한도보다 길다");
});

// ── 정하기의 차례(choosePicture, 설계 §6, §7) ──
// 장 횟수 대신 `th`(통독 횟수)를 기록에 두고 `throughs`가 그것을 읽는다. 동기화와 목록은 시험마다 정한다.

const LIST_JSON = { format: 1, first: FIRST, pictures: [{ id: FIRST }, { id: PB }, { id: PC }] };

function world({ reading = {}, connected = false, online = true, sync = [], list = LIST_JSON, logs = [], random = () => 0, save = "saved",
  markerSave = true, now = 1_000_000_000 } = {}) {
  const w = {
    reading: JSON.parse(JSON.stringify(reading)), marker: null, events: [], syncs: [...sync], now, alive: true,
  };
  w.deps = {
    loadReading: () => JSON.parse(JSON.stringify(w.reading)),
    saveReading: (r) => { w.events.push("save"); if (save === "saved") w.reading = JSON.parse(JSON.stringify(r)); return save; },
    throughs: (r) => r.th ?? 0,
    logs: async () => logs,
    online: () => online,
    connected: () => connected,
    syncOnce: async () => {
      w.events.push("sync");
      const step = w.syncs.shift();
      if (typeof step === "function") return step(w);
      return step ?? false;
    },
    fetchList: async () => { w.events.push("list"); if (list instanceof Error) throw list; return list; },
    random,
    nowMs: () => w.now,
    loadMarker: () => w.marker,
    saveMarker: (m) => { w.events.push("marker"); if (markerSave) w.marker = { ...m }; return markerSave; },
    clearMarker: () => { w.events.push("clear"); w.marker = null; },
    withdraw: (m) => {
      w.events.push("withdraw");
      const rec = w.reading.rounds?.[String(m.R)];
      if (rec && rec.p === m.p && rec.t === m.t && rec.c === 1) { delete rec.p; delete rec.t; delete rec.c; }
    },
    alive: () => w.alive,
    busy: () => w.events.push("busy"),
  };
  return w;
}

test("choosePicture: 연결하지 않은 사람이 처음 열면 first를 정해 저장하고 그 그림이다(통독 횟수가 2여도)", async () => {
  const w = world({ reading: { th: 2 } });
  const o = await fns.choosePicture(w.deps, { synced: false });
  assert.deepEqual(plain(o), { kind: "picture", id: FIRST, round: 3 });
  assert.deepEqual(plain(w.reading.rounds), { "3": { p: FIRST, t: 1_000_000 } }, "c 없이 정한 시각(초)");
  assert.equal(w.events.includes("sync"), false);
  assert.equal(w.marker, null);
});

test("choosePicture: 이번 회차에 그림 기록이 있으면 받거나 정하지 않고 그 그림이다", async () => {
  const w = world({ reading: { th: 1, rounds: { "2": { p: PB, t: 5 } } }, connected: true });
  assert.deepEqual(plain(await fns.choosePicture(w.deps, { synced: false })), { kind: "picture", id: PB, round: 2 });
  assert.deepEqual(w.events, []);
});

test("choosePicture: 연결한 기기는 정하기 전에 동기화하고, 다른 기기가 그사이 정했으면 그 그림이다(경우 3, 7-1)", async () => {
  const w = world({ reading: { th: 0 }, connected: true, sync: [(x) => { x.reading.rounds = { "1": { p: PC, t: 9, c: 1 } }; return true; }] });
  const attempt = { synced: false };
  assert.deepEqual(plain(await fns.choosePicture(w.deps, attempt)), { kind: "picture", id: PC, round: 1 });
  assert.equal(attempt.synced, true);
  assert.deepEqual(w.events, ["busy", "sync"]);
});

test("choosePicture: 정하기 전 동기화가 실패하면 정하지 않는다", async () => {
  const w = world({ reading: { th: 0 }, connected: true, sync: [false] });
  assert.deepEqual(plain(await fns.choosePicture(w.deps, { synced: false })), { kind: "sync-failed" });
  assert.equal(w.reading.rounds, undefined);
});

test("choosePicture: 연결한 기기는 표시를 남기고 c: 1로 저장한 뒤 올린 것을 확인하고서야 그 그림이다", async () => {
  const w = world({ reading: { th: 1, rounds: { "1": { p: FIRST, t: 3, c: 1, done: 50 } } }, connected: true, sync: [true, true], random: () => 0.99,
    logs: [[60, "gen", 1, 30]] });
  assert.deepEqual(plain(await fns.choosePicture(w.deps, { synced: false })), { kind: "picture", id: PC, round: 2 });
  assert.deepEqual(w.events, ["busy", "sync", "busy", "list", "marker", "save", "sync", "clear"]);
  assert.deepEqual(plain(w.reading.rounds["2"]), { p: PC, t: 1_000_000, c: 1 });
  assert.equal(w.marker, null);
});

test("choosePicture: 올리지 못하면 그 기록을 거두고(done은 남긴다) 표시를 지운 뒤 동기화 실패다(경우 2-2)", async () => {
  const w = world({ reading: { th: 1, rounds: { "1": { p: FIRST, t: 3, c: 1, done: 50 }, "2": { done: 77 } } }, connected: true, sync: [true, false],
    logs: [[60, "gen", 1, 30]] });
  assert.deepEqual(plain(await fns.choosePicture(w.deps, { synced: false })), { kind: "sync-failed" });
  assert.deepEqual(w.events.slice(-3), ["sync", "withdraw", "clear"]);
  assert.deepEqual(plain(w.reading.rounds["2"]), { done: 77 });
  assert.equal(w.marker, null);
});

test("choosePicture: 올린 동기화의 병합이 다른 그림을 남겼으면 1부터 다시 해 그 그림이다(경우 2)", async () => {
  const w = world({ reading: { th: 1, rounds: { "1": { p: FIRST, t: 3 } } }, connected: true, sync: [true,
    (x) => { x.reading.rounds["2"] = { p: PB, t: 1, c: 1 }; return true; }], random: () => 0.99 });
  assert.deepEqual(plain(await fns.choosePicture(w.deps, { synced: false })), { kind: "picture", id: PB, round: 2 });
});

test("choosePicture: 목록을 받는 사이 다른 탭이나 동기화가 이번 회차를 정했으면 다시 1부터다(7단계, 경우 8)", async () => {
  const w = world({ reading: { th: 0 } });
  w.deps.fetchList = async () => { w.reading.rounds = { "1": { p: PB, t: 2 } }; return LIST_JSON; };
  assert.deepEqual(plain(await fns.choosePicture(w.deps, { synced: false })), { kind: "picture", id: PB, round: 1 });
  assert.equal(w.events.includes("save"), false);
});

test("choosePicture: 목록을 받는 사이 회차가 올랐으면(다른 기기의 기록을 합쳤다) 새 회차로 다시 정한다", async () => {
  const w = world({ reading: { th: 0 } });
  let first = true;
  w.deps.fetchList = async () => { if (first) { first = false; w.reading.th = 1; w.reading.rounds = { "1": { p: FIRST, t: 2 } }; } return LIST_JSON; };
  const o = await fns.choosePicture(w.deps, { synced: false });
  assert.equal(o.kind, "picture");
  assert.equal(o.round, 2);
  assert.notEqual(o.id, FIRST, "그림 기록이 있으니 first가 아닌 그림");
});

test("choosePicture: 완독 직후에는 정하지 않고 앞 회차의 그림이고, 마친 뒤에 장을 세었으면 새로 정한다", async () => {
  const done = { th: 1, rounds: { "1": { p: FIRST, t: 3, done: 900 } } };
  const a = world({ reading: done, logs: [[800, "gen", 1, 60]] });
  assert.deepEqual(plain(await fns.choosePicture(a.deps, { synced: false })), { kind: "finished", id: FIRST, round: 1 });
  assert.deepEqual(a.events, []);
  const b = world({ reading: { ...done, log: [[901, "gen", 1, 60]] } });
  const o = await fns.choosePicture(b.deps, { synced: false });
  assert.equal(o.kind, "picture", "옛 필드 reading.log의 건도 본다");
  assert.notEqual(o.id, FIRST);
});

test("choosePicture: 오프라인, 목록 받기 실패, 형식이 틀린 목록, 빈 목록, 저장 실패", async () => {
  assert.deepEqual(plain(await fns.choosePicture(world({ online: false }).deps, { synced: false })), { kind: "offline" });
  assert.deepEqual(plain(await fns.choosePicture(world({ list: new Error("x") }).deps, { synced: false })), { kind: "fetch-failed" });
  assert.deepEqual(plain(await fns.choosePicture(world({ list: { format: 9 } }).deps, { synced: false })), { kind: "fetch-failed" });
  assert.deepEqual(plain(await fns.choosePicture(world({ list: { format: 1, first: FIRST, pictures: [] } }).deps, { synced: false })),
    { kind: "no-pictures" });
  const refused = world({ save: "full", connected: true, sync: [true] });
  assert.deepEqual(plain(await fns.choosePicture(refused.deps, { synced: false })), { kind: "fetch-failed" });
  assert.equal(refused.marker, null, "저장하지 못하면 표시도 지운다");
  assert.equal(refused.events.includes("sync") && refused.events.lastIndexOf("sync") < refused.events.indexOf("save"), true, "올리기를 기다리지 않는다");
});

test("choosePicture: 다른 탭이 정하고 올리기를 기다리는 중이면 기다리고, 30초가 지났으면 stale이다(§6의 1)", async () => {
  const reading = { th: 0, rounds: { "1": { p: PB, t: 100, c: 1 } } };
  const w = world({ reading, now: 50_000 });
  w.marker = { R: 1, p: PB, t: 100, at: 40_000 };
  assert.equal((await fns.choosePicture(w.deps, { synced: false })).kind, "waiting");
  w.now = 80_000;
  assert.equal((await fns.choosePicture(w.deps, { synced: false })).kind, "stale");
});

test("choosePicture: 기다린 뒤 화면이 닫혔으면 gone이고, 정한 기록을 올리지 못했으면 닫혔어도 거둔다", async () => {
  const a = world({ connected: true, sync: [(x) => { x.alive = false; return true; }] });
  assert.deepEqual(plain(await fns.choosePicture(a.deps, { synced: false })), { kind: "gone" });
  assert.equal(a.reading.rounds, undefined);
  const b = world({ connected: true, sync: [true, (x) => { x.alive = false; return false; }] });
  assert.deepEqual(plain(await fns.choosePicture(b.deps, { synced: false })), { kind: "gone" });
  assert.deepEqual(b.events.slice(-2), ["withdraw", "clear"]);
  assert.equal(b.reading.rounds["1"].p, undefined);
});

test("choosePicture: 이미 동기화한 시도(synced)는 다시 동기화하지 않는다", async () => {
  const w = world({ connected: true, sync: [true] });
  const o = await fns.choosePicture(w.deps, { synced: true });
  assert.equal(o.kind, "picture");
  assert.deepEqual(w.events.filter((e) => e === "sync").length, 1, "올리기의 한 번만");
});

// ── 한 회차의 읽은 때의 기록(설계 §21, §13, 이슈 #1235) ──

test("roundLogEntries: 앞 회차를 마친 시각보다 늦고 이 회차를 마친 시각 이하인 건, 같은 건은 하나, 형식이 틀린 건은 뺀다", () => {
  const logs = [
    [100, "gen", 1, 60],
    [200, "gen", 2, 60, 0, "0-3", 31],
    [200, "gen", 2, 60, 0, "0-3", 31],
    [300, "gen", 3, 60],
    [400, "gen", 4, 60],
    ["x", "gen", 5, 60], [500, "", 5, 60], [500, "gen", 0, 60], [500, "gen", 5, -1], [500, "gen", 5], null, "e",
  ];
  const keys = (r) => plain(r).map((e) => e[0]);
  assert.deepEqual(keys(fns.roundLogEntries({ round: 2, done: 300, prevDone: 100, logs })), [200, 300], "100 < t <= 300, 같은 건은 한 번");
  assert.deepEqual(keys(fns.roundLogEntries({ round: 2, done: null, prevDone: 100, logs })), [200, 300, 400], "아직 마치지 않은 회차는 끝이 없다");
  assert.deepEqual(keys(fns.roundLogEntries({ round: 1, done: 200, prevDone: null, logs })), [100, 200], "1회차는 시작이 없다");
  assert.deepEqual(keys(fns.roundLogEntries({ round: 1, done: null, prevDone: null, logs })), [100, 200, 300, 400]);
  assert.equal(fns.roundLogEntries({ round: 2, done: null, prevDone: null, logs }), null, "앞 회차를 마친 시각이 없으면 정할 수 없다");
  assert.equal(fns.roundLogEntries({ round: 0, done: null, prevDone: null, logs }), null);
  assert.equal(fns.roundLogEntries({ round: 1, done: -5, prevDone: null, logs }), null);
});
