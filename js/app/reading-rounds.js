// @ts-check
"use strict";

// 통독 회차 기록(ADR-102 §4, 설계 docs/design/reading-grid.md §5, §6). 읽기 기록(`reading`)의 `rounds`는 통독 회차의 번호를 키로,
// 그 회차의 그림 식별자 `p`, 그림을 정한 시각 `t`(UTC 초), Google 계정을 연결한 채 정했는지 `c`(1), 그 회차를 마친 시각 `done`(UTC 초)을
// 담는다(`{ "2": { "p": "3f9c1a7e5b2d4c80", "t": 1766550000, "c": 1, "done": 1798000000 } }`). 이 모듈은 그 값을 읽고 쓰는 순수 함수를
// 둔다. 병합은 js/sync/store-v2.js의 `_mergeRounds`가 맡는다(그 파일은 앱의 모듈을 가져올 수 없어 형식 검사를 따로 둔다. 둘을 함께 고친다).
// 지금은 `done`을 적는 일(reading-progress.js의 `cheerIfDue`)만 이 모듈을 부른다. 그림을 정하고 받는 일과 통계 화면은 뒤 단계(설계 §17의 5)다.
// Leaf module: no imports (reading-progress.js imports this one). The pure block reads no storage, DOM or clock; times
// come in as UTC seconds and the read-through count as a number (reading-progress.js readThroughs).

/** @typedef {import("../types.js").ReadingRecord} ReadingRecord */
/** @typedef {import("../types.js").ReadingRound} ReadingRound */
/** A round's picture record as read (설계 §5): the picture id, the time it was picked, whether it was picked signed in. */
/** @typedef {{ p: string, t: number, c: boolean }} RoundPicture */

// ── BEGIN ROUNDS_CALC ──
// 키와 그림 식별자의 형식(설계 §5). store-v2.js의 `_ROUND_KEY_RE`, `_ROUND_PICTURE_RE`와 같아야 한다.
const ROUND_KEY_RE = /^[1-9]\d*$/;
const PICTURE_ID_RE = /^[0-9a-f]{16}$/;
// 한 번에 새로 마친 회차에 `done`을 적는 수의 한도(설계 §5 「쓰는 때」). 동기화로 여러 회차를 한꺼번에 받아도 실제로는 몇 회차다.
// 손상된 기록의 큰 횟수가 회차를 수백만 개 적지 않게 막는다.
const ROUND_DONE_MAX = 100;

/** @param {unknown} x @returns {x is number} */
function isRoundTime(x) { return typeof x === "number" && Number.isSafeInteger(x) && x >= 0; }

/** @param {unknown} x @returns {x is Record<string, unknown>} */
function isPlainRecord(x) { return x !== null && typeof x === "object" && !Array.isArray(x); }

/** @param {ReadingRecord | undefined} reading @returns {Record<string, unknown>} */
function roundsOf(reading) {
  const rounds = isPlainRecord(reading) && Object.hasOwn(reading, "rounds") ? reading.rounds : undefined;
  return isPlainRecord(rounds) ? rounds : {};
}

/** @param {Record<string, unknown>} rounds @param {number} k @returns {Record<string, unknown> | null} */
function roundEntry(rounds, k) {
  const key = String(k);
  if (!ROUND_KEY_RE.test(key) || !Object.hasOwn(rounds, key)) return null;
  const rec = rounds[key];
  return isPlainRecord(rec) ? rec : null;
}

/**
 * 이번 통독 회차(설계 §4): 통독 횟수에 1을 더한 값. 회차의 번호는 1부터다.
 * @param {number} throughs 통독 횟수(reading-progress.js `readThroughs`)
 * @returns {number}
 */
function currentRound(throughs) {
  return (isRoundTime(throughs) ? throughs : 0) + 1;
}

/**
 * 회차 `k`의 그림 기록(설계 §5): `p`(16자리 소문자 16진수)와 `t`(0 이상의 정수)가 모두 형식에 맞을 때만이다. `c`는 1일 때만 참이다.
 * @param {ReadingRecord | undefined} reading @param {number} k
 * @returns {RoundPicture | null}
 */
function roundPicture(reading, k) {
  const rec = roundEntry(roundsOf(reading), k);
  if (!rec || typeof rec.p !== "string" || !PICTURE_ID_RE.test(rec.p) || !isRoundTime(rec.t)) return null;
  return { p: rec.p, t: rec.t, c: rec.c === 1 };
}

/**
 * 회차 `k`를 마친 시각(UTC 초, 설계 §5). 없거나 형식에 맞지 않으면 null이다. 통계 화면의 「최근 완독일」은 통독 횟수와 같은 번호의 회차의
 * 이 값이고, 「완독 직후」의 판단은 이번 회차 바로 앞 회차의 이 값을 본다(설계 §6의 2, §12).
 * @param {ReadingRecord | undefined} reading @param {number} k
 * @returns {number | null}
 */
function roundDone(reading, k) {
  const rec = roundEntry(roundsOf(reading), k);
  return rec && isRoundTime(rec.done) ? rec.done : null;
}

/**
 * `done`을 적을 회차(설계 §5 「쓰는 때」). 회차 번호는 작은 것부터다.
 * - `late`: 그림 기록이 있고 축하한 횟수(`cheered`)와 통독 횟수 모두 그 번호 이상인데 `done`이 없는 회차. 옛 버전 기기가 그 회차를 마치고
 *   축하한 경우다. `cheerIfDue`가 축하의 판단보다 앞에서 따로 저장한다.
 * - `fresh`: 통독 횟수가 `cheered`보다 커져 새로 마친 회차(`cheered < k <= throughs`) 가운데 `done`이 없는 회차. 축하와 같은 저장에 넣는다.
 *   한 번에 `ROUND_DONE_MAX`개까지, 가장 늦은 회차부터 센다.
 * 이 기능 전에 마친 회차는 `cheered`가 이미 통독 횟수와 같고 그림 기록도 없어 어느 쪽에도 들지 않는다. 날을 알 수 없으므로 지어내지 않는다.
 * @param {ReadingRecord | undefined} reading @param {number} throughs 통독 횟수
 * @returns {{ late: number[], fresh: number[] }}
 */
function roundsToFinish(reading, throughs) {
  const n = isRoundTime(throughs) ? throughs : 0;
  const raw = isPlainRecord(reading) && Object.hasOwn(reading, "cheered") ? reading.cheered : undefined;
  const cheered = isRoundTime(raw) ? raw : 0;
  const rounds = roundsOf(reading);
  const limit = Math.min(cheered, n);
  const late = Object.keys(rounds)
    .filter((key) => ROUND_KEY_RE.test(key) && Number(key) <= limit)
    .map(Number)
    .filter((k) => roundPicture(reading, k) && roundDone(reading, k) === null)
    .sort((a, b) => a - b);
  /** @type {number[]} */
  const fresh = [];
  for (let k = Math.max(cheered, n - ROUND_DONE_MAX) + 1; k <= n; k++) if (roundDone(reading, k) === null) fresh.push(k);
  return { late, fresh };
}

/**
 * `rounds`의 새 사본에 회차 `ks`마다 `done`을 `now`로 적는다(설계 §5). 그 회차의 다른 필드는 그대로 두고, 기록이 객체가 아니면 `{ done }`으로
 * 바꾼다. 받은 기록은 바꾸지 않는다. `now`가 0 이상의 정수가 아니면 아무것도 적지 않은 사본이다.
 * @param {ReadingRecord | undefined} reading @param {ReadonlyArray<number>} ks @param {number} now UTC 초
 * @returns {Record<string, ReadingRound>}
 */
function withRoundDone(reading, ks, now) {
  const out = /** @type {Record<string, ReadingRound>} */ ({ ...roundsOf(reading) });
  if (!isRoundTime(now)) return out;
  for (const k of ks) {
    const key = String(k);
    if (!ROUND_KEY_RE.test(key)) continue;
    const rec = Object.hasOwn(out, key) ? out[key] : undefined;
    out[key] = { ...(isPlainRecord(rec) ? rec : {}), done: now };
  }
  return out;
}

/**
 * 이번 회차의 그림을 정한다(설계 §6 「정하는 함수」). 순수 함수이고, `random`은 0 이상 1 미만을 돌려준다(시험에서 고정한다).
 * 1. 목록에 형식에 맞는 그림이 없으면 null이다. `firstId`가 형식에 맞지 않아도 null이다.
 * 2. 처음 받는 그림: `rounds`에 그림 기록이 하나도 없으면 `firstId`다. 통독 횟수와 회차 번호를 보지 않고, `firstId`가 목록에 없어도 같다.
 * 3. 쓴 그림은 그림 기록마다의 `p`와 `firstId`다. 목록 가운데 쓰지 않은 그림이 있으면 그 가운데 `Math.floor(random() * 후보 수)`번째다.
 * 4. 없으면 목록의 그림마다 마지막으로 쓴 회차 번호(쓴 적이 없는 `firstId`는 0)가 가장 작은 그림이고, 같으면 목록의 차례가 앞인 그림이다.
 *    회차 번호로 비교하므로 기기 시각과 상관없이 모든 기기가 같은 답을 낸다.
 * @param {ReadonlyArray<{ id?: unknown }>} pictures 목록의 그림(art.json의 pictures, 목록의 차례)
 * @param {string} firstId 목록의 first(「돌아온 탕자」)
 * @param {unknown} rounds 병합된 회차 기록(`reading.rounds`)
 * @param {() => number} random
 * @returns {string | null}
 */
function pickPicture(pictures, firstId, rounds, random) {
  /** @type {string[]} */
  const ids = [];
  for (const pic of Array.isArray(pictures) ? pictures : []) {
    const id = isPlainRecord(pic) ? pic.id : undefined;
    if (typeof id === "string" && PICTURE_ID_RE.test(id) && !ids.includes(id)) ids.push(id);
  }
  if (!ids.length || typeof firstId !== "string" || !PICTURE_ID_RE.test(firstId)) return null;
  const reading = /** @type {ReadingRecord} */ ({ rounds });
  /** @type {Map<string, number>} the last round each picture was used in */
  const lastUsed = new Map();
  for (const key of Object.keys(roundsOf(reading))) {
    if (!ROUND_KEY_RE.test(key)) continue;
    const pic = roundPicture(reading, Number(key));
    if (pic) lastUsed.set(pic.p, Math.max(lastUsed.get(pic.p) ?? 0, Number(key)));
  }
  if (!lastUsed.size) return firstId;
  const candidates = ids.filter((id) => id !== firstId && !lastUsed.has(id));
  if (candidates.length) {
    const r = random();
    const i = Math.floor((typeof r === "number" && r >= 0 && r < 1 ? r : 0) * candidates.length);
    return candidates[i];
  }
  let best = ids[0], bestRound = lastUsed.get(best) ?? 0;
  for (const id of ids.slice(1)) {
    const k = lastUsed.get(id) ?? 0;
    if (k < bestRound) { best = id; bestRound = k; }
  }
  return best;
}
// ── END ROUNDS_CALC ──

export { ROUND_KEY_RE, PICTURE_ID_RE, ROUND_DONE_MAX, currentRound, roundPicture, roundDone, roundsToFinish, withRoundDone, pickPicture };
