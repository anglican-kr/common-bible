// @ts-check
"use strict";

// 통독 회차 기록(ADR-102 §4, 설계 docs/design/reading-grid.md §5, §6). 읽기 기록(`reading`)의 `rounds`는 통독 회차의 번호를 키로,
// 그 회차의 그림 식별자 `p`, 그림을 정한 시각 `t`(UTC 초), Google 계정을 연결한 채 정했는지 `c`(1), 그 회차를 마친 시각 `done`(UTC 초)을
// 담는다(`{ "2": { "p": "3f9c1a7e5b2d4c80", "t": 1766550000, "c": 1, "done": 1798000000 } }`). 이 모듈은 그 값을 읽고 쓰는 순수 함수를
// 둔다. 병합은 js/sync/store-v2.js의 `_mergeRounds`가 맡는다(그 파일은 앱의 모듈을 가져올 수 없어 형식 검사를 따로 둔다. 둘을 함께 고친다).
// `done`을 적는 일(reading-progress.js의 `cheerIfDue`)과 통계 화면(js/app/stats.js)이 이 모듈을 호출한다. 통계 화면은 그림 파일의 형식 검사
// (`parseArtList`, `parseArtPicture`), 정하기의 차례(`choosePicture`, 블록 `ROUNDS_FLOW`), 기기의 저장(`readStoredPicture` 등)을 쓴다.
// Leaf module: no imports (reading-progress.js imports this one). The pure block reads no storage, DOM or clock; times
// come in as UTC seconds and the read-through count as a number (reading-progress.js readThroughs). ROUNDS_FLOW gets every
// effect through its `deps`. Only the storage functions at the end read window.readingLog and globalThis.bibleIdb.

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

// ── 그림 파일의 형식(설계 §8 「데이터 저장소」) ──
// `art.json`과 `art/<식별자>.json`의 형식 번호.
const ART_FORMAT = 1;
const HEX_RGB_RE = /^#[0-9a-fA-F]{6}$/;
// 그림 한 장의 칸 수의 위. 157칸 × 4,096줄이면 충분하다(장마다 절 항목이 많아야 4,096개, reading-grid.js `UNIT_MAX`). 손상된 파일의
// 큰 `width`, `height`가 큰 배열을 만들지 않게 막는다.
const ART_MAX_CELLS = 157 * 4096;

/**
 * 받은 `art.json`(그림의 목록, 설계 §8)을 검사한다. `format`이 1이고 `first`가 그림 식별자의 형식이고 `pictures`가 배열이면 그 둘을
 * 돌려준다. 목록의 항목 하나하나는 보지 않는다(`pickPicture`가 형식이 틀린 항목을 건너뛴다). 아니면 null이고 「받기 실패」다(설계 §6의 5).
 * @param {unknown} json
 * @returns {{ first: string, pictures: ReadonlyArray<{ id?: unknown }> } | null}
 */
function parseArtList(json) {
  if (!isPlainRecord(json) || json.format !== ART_FORMAT) return null;
  const { first, pictures } = json;
  if (typeof first !== "string" || !PICTURE_ID_RE.test(first) || !Array.isArray(pictures)) return null;
  return { first, pictures: /** @type {ReadonlyArray<{ id?: unknown }>} */ (pictures) };
}

/**
 * 받은 `art/<식별자>.json`(157칸으로 줄인 그림 한 장, 설계 §8)을 검사하고 `rgb`를 바이트 배열로 푼다. 다음 가운데 하나라도 어긋나면
 * null이고 「받기 실패」다.
 * - `format`이 1이고, `width`와 `height`가 1 이상의 정수이고 칸 수가 `ART_MAX_CELLS` 이하다.
 * - `rgb`가 base64이고 풀면 `width × height × 3`바이트다.
 * - `cover`는 없거나 null이거나 `{ light?, dark? }`이고, 있는 값은 `#rrggbb`다.
 * 제목, 작가, 연도는 문자열이 아니면 빈 글자로 읽는다(완독한 뒤의 그림 아래 줄만 비고 그림은 보인다).
 * @param {unknown} json
 * @param {(base64: string) => string} decode `atob`(시험에서도 같다). 예외를 던지면 형식이 틀린 것이다
 * @returns {{ width: number, height: number, rgb: Uint8Array, title: string, artist: string, year: string,
 *   cover: { light?: string, dark?: string } | null } | null}
 */
function parseArtPicture(json, decode) {
  if (!isPlainRecord(json) || json.format !== ART_FORMAT) return null;
  const { width, height, rgb } = json;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)) return null;
  const w = /** @type {number} */ (width), h = /** @type {number} */ (height);
  if (w < 1 || h < 1 || w * h > ART_MAX_CELLS || typeof rgb !== "string") return null;
  /** @type {string} */
  let bin;
  try { bin = decode(rgb); } catch { return null; }
  if (typeof bin !== "string" || bin.length !== w * h * 3) return null;
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  /** @type {{ light?: string, dark?: string } | null} */
  let cover = null;
  if (json.cover !== undefined && json.cover !== null) {
    if (!isPlainRecord(json.cover)) return null;
    cover = {};
    for (const theme of /** @type {const} */ (["light", "dark"])) {
      if (!Object.hasOwn(json.cover, theme)) continue;
      const v = json.cover[theme];
      if (typeof v !== "string" || !HEX_RGB_RE.test(v)) return null;
      cover[theme] = v;
    }
  }
  const text = (/** @type {unknown} */ v) => (typeof v === "string" ? v : "");
  return { width: w, height: h, rgb: bytes, title: text(json.title), artist: text(json.artist), year: text(json.year), cover };
}

/**
 * 완독 직후인가(설계 §6의 2, §12): 바로 앞 회차(`round - 1`)가 그림 기록이고 `done`이 있으며, 읽은 때의 기록(`logs`의 건마다 첫 값이 센
 * 시각, UTC 초)에 그 `done`보다 늦은 건이 없으면 그 회차의 그림 기록과 `done`이다. 아니면 null이다. 앞 회차에 더 읽어 둔 장은 읽은 때의
 * 기록에 그 시각으로 남아 있으므로 이 판단에 들어가지 않는다. `done`이 없는 회차(옛 버전 기기가 마치고 아직 적지 않았다)는 건너뛴다.
 * @param {ReadingRecord | undefined} reading
 * @param {number} round 이번 통독 회차
 * @param {Iterable<unknown>} logs 사용자 자료 DB의 건과 동기화 문서의 옛 필드 `reading.log`의 건
 * @returns {{ round: number, picture: RoundPicture, done: number } | null}
 */
function justFinished(reading, round, logs) {
  if (!Number.isSafeInteger(round) || round < 2) return null;
  const picture = roundPicture(reading, round - 1);
  const done = roundDone(reading, round - 1);
  if (!picture || done === null) return null;
  for (const e of logs) {
    const t = Array.isArray(e) ? e[0] : undefined;
    if (typeof t === "number" && t > done) return null;
  }
  return { round: round - 1, picture, done };
}

// ── 올리지 않은 고르기 표시(설계 §6의 1, 7, 10, 11) ──
// 연결한 기기가 그림을 정해 저장한 뒤 동기화로 올린 것을 확인할 때까지 `localStorage`에 두는 표시 `{ R, p, t, at }`이다. 키와 읽고 쓰는
// 함수는 js/sync/store-v2.js(`loadPickMarker`, `withdrawPick`, `dropStalePick`)에 있다. 그 파일이 같은 한도(`_PICK_WAIT_MS`)로 거둔다.
// 표시를 남긴 탭이 동기화를 기다리는 한도(20초)에 여유를 둔 값. 이보다 오래된 표시는 그 탭이 닫혔다고 본다.
const PICK_WAIT_MS = 30_000;
// 동기화 한 번을 기다리는 한도(설계 §6 「동기화를 기다리는 함수」).
const SYNC_WAIT_MS = 20_000;

/**
 * 이번 회차의 그림 기록과 표시의 관계(설계 §6의 1). 표시가 이번 회차의 그 그림 기록(`p`, `t`가 같다)이면 고른 탭이 아직 올린 것을 확인하지
 * 않은 것이다. 표시를 남긴 지 `PICK_WAIT_MS`가 지났거나 표시의 시각이 지금보다 늦으면(기기 시계를 되돌렸다) 그 탭이 닫힌 것이다.
 * @param {unknown} marker `loadPickMarker()`
 * @param {number} round 이번 회차
 * @param {RoundPicture | null} picture 이번 회차의 그림 기록
 * @param {number} nowMs 지금, 밀리초
 * @returns {"none" | "waiting" | "stale"} "none": 표시와 상관없다(그림을 보인다). "waiting": 「그림을 받는 중」으로 기다린다.
 *   "stale": 「동기화 실패」와 「다시 시도」
 */
function pickMarkerState(marker, round, picture, nowMs) {
  if (!picture || !isPlainRecord(marker)) return "none";
  if (marker.R !== round || marker.p !== picture.p || marker.t !== picture.t) return "none";
  const at = marker.at;
  if (typeof at !== "number" || !Number.isFinite(at) || at > nowMs || nowMs - at > PICK_WAIT_MS) return "stale";
  return "waiting";
}

/**
 * 기기에 저장한 그림(`meta` 저장소의 `art:<식별자>`, 설계 §8)을 읽은 값. `width`, `height`가 1 이상의 정수이고 `rgb`가 `width × height × 3`
 * 바이트의 `Uint8Array`일 때만 그림이고, 아니면 null이라 다시 받는다.
 * @param {unknown} x
 * @returns {{ width: number, height: number, rgb: Uint8Array, title: string, artist: string, year: string,
 *   cover: { light?: string, dark?: string } | null } | null}
 */
function storedPicture(x) {
  if (!isPlainRecord(x)) return null;
  const { width, height, rgb } = x;
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height)) return null;
  const w = /** @type {number} */ (width), h = /** @type {number} */ (height);
  if (w < 1 || h < 1 || w * h > ART_MAX_CELLS || !(rgb instanceof Uint8Array) || rgb.length !== w * h * 3) return null;
  const text = (/** @type {unknown} */ v) => (typeof v === "string" ? v : "");
  const cover = isPlainRecord(x.cover) ? /** @type {{ light?: string, dark?: string }} */ (x.cover) : null;
  return { width: w, height: h, rgb, title: text(x.title), artist: text(x.artist), year: text(x.year), cover };
}

/**
 * 한 회차의 읽은 때의 기록(설계 §21 「세는 규칙」, §13 「누른 칸의 읽은 날」). 완독한 그림의 독서 기간과 읽은 시간(art-export.js
 * `roundSpan`)과 누른 칸의 읽은 날(reading-grid.js `cellReadTimes`)이 같은 규칙으로 회차의 건을 정한다.
 * - 그 회차의 읽기는 앞 회차를 마친 시각(`prevDone`)보다 늦고 이 회차를 마친 시각(`done`) 이하에 센 건이다. 건이 어느 회차의 칸을
 *   칠했는지는 묻지 않는다. 그래서 모든 건이 한 회차에만 들어가고, 앞 회차 동안 더 읽어 둔 장은 앞 회차의 건이다.
 * - 아직 마치지 않은 회차(`done`이 null)는 끝의 경계가 없다. 1회차는 시작의 경계가 없다.
 * - 2회차부터 앞 회차를 마친 시각이 없으면(이 기능 전에 마친 회차, 옛 버전 기기가 마치고 아직 적지 않은 회차) 그 회차의 건을 정할 수
 *   없어 `null`이다.
 * - 같은 건이 둘(DB와 옛 필드)이면 한 번만 넣는다. 시각, 책, 장, 걸린 시간의 형식이 틀린 건은 건너뛴다.
 * @param {{ round: number, done: number | null, prevDone: number | null, logs: Iterable<unknown> }} a
 * @returns {Array<[number, string, number, number, ...unknown[]]> | null} 그 회차의 건, 받은 차례대로
 */
function roundLogEntries({ round, done, prevDone, logs }) {
  if (!Number.isSafeInteger(round) || round < 1) return null;
  if (done !== null && !isRoundTime(done)) return null;
  if (round >= 2 && !isRoundTime(prevDone)) return null;
  const lower = round >= 2 ? /** @type {number} */ (prevDone) : -1;
  const upper = done === null ? Infinity : done;
  /** @type {Set<string>} */
  const seen = new Set();
  /** @type {Array<[number, string, number, number, ...unknown[]]>} */
  const out = [];
  for (const e of logs) {
    if (!Array.isArray(e) || e.length < 4) continue;
    const [t, bookId, chapter, d] = e;
    if (!isRoundTime(t) || typeof bookId !== "string" || bookId === "" || !Number.isSafeInteger(chapter) || chapter < 1 || !isRoundTime(d)) continue;
    if (t <= lower || t > upper) continue;
    const key = JSON.stringify(e);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(/** @type {[number, string, number, number, ...unknown[]]} */ (e));
  }
  return out;
}
// ── END ROUNDS_CALC ──

// ── BEGIN ROUNDS_FLOW ──
// 그림 정하기의 차례(설계 §6 「차례」의 1-10). 저장, 동기화, 받기, 시각은 모두 `deps`로 받으므로 유닛 시험이 node:vm에서 가짜로 실행한다
// (tests/unit/reading-rounds.test.js). 통계 화면(js/app/stats.js)이 실제 함수를 넘기고, 결과에 따라 화면의 상태를 정하고 그림을 받는다.
// 11(앱을 열 때 오래된 표시를 거두기)은 동기화 쪽(store-v2.js `dropStalePick`)이 한다.

// 7단계에서 기록이 바뀌어 1로 돌아가는 횟수의 한도. 실제로는 한두 번이다. 손상된 저장이 같은 일을 되풀이하지 않게 막는다.
const PICK_LOOP_MAX = 4;

/**
 * @typedef {{
 *   loadReading: () => ReadingRecord,
 *   saveReading: (reading: ReadingRecord) => string,
 *   throughs: (reading: ReadingRecord) => number,
 *   logs: () => Promise<Iterable<unknown>>,
 *   online: () => boolean,
 *   connected: () => boolean,
 *   syncOnce: () => Promise<boolean>,
 *   fetchList: () => Promise<unknown>,
 *   random: () => number,
 *   nowMs: () => number,
 *   loadMarker: () => unknown,
 *   saveMarker: (marker: { R: number, p: string, t: number, at: number }) => boolean,
 *   clearMarker: () => void,
 *   withdraw: (marker: unknown) => void,
 *   alive: () => boolean,
 *   busy: () => void,
 * }} PickDeps
 */
/**
 * @typedef {{ kind: "picture", id: string, round: number }
 *   | { kind: "finished", id: string, round: number }
 *   | { kind: "waiting", marker: Record<string, unknown> }
 *   | { kind: "stale", marker: Record<string, unknown> }
 *   | { kind: "offline" } | { kind: "sync-failed" } | { kind: "fetch-failed" } | { kind: "no-pictures" } | { kind: "gone" }} PickOutcome
 */

/**
 * 이번 회차에 보일 그림을 정한다(설계 §6). 그림 기록이 이미 있으면 그 그림이고, 완독 직후면 앞 회차의 그림이다. 없으면 정해서 저장하고,
 * 연결한 기기는 동기화로 올린 것을 확인한 뒤에야 그 그림을 돌려준다. 확인하지 못하면 그 기록을 거둔다. 그림 파일을 받는 일은 하지 않는다.
 * 기다리는 동안(동기화, 목록 받기) `deps.busy()`를 호출한다. 기다린 뒤 화면이 닫혔으면(`deps.alive()`가 거짓) "gone"이다.
 * @param {PickDeps} deps
 * @param {{ synced: boolean }} attempt 이번 시도(화면을 열 때나 「다시 시도」마다 새로). 정하기 전 동기화를 한 번 마쳤으면 참이다
 * @returns {Promise<PickOutcome>}
 */
async function choosePicture(deps, attempt) {
  for (let loop = 0; loop < PICK_LOOP_MAX; loop++) {
    // 1. 이번 회차에 그림 기록이 있으면 그 그림이다. 고른 탭이 아직 올린 것을 확인하지 않았으면 기다린다.
    const reading = deps.loadReading();
    const round = currentRound(deps.throughs(reading));
    const picture = roundPicture(reading, round);
    if (picture) {
      const marker = deps.loadMarker();
      const state = pickMarkerState(marker, round, picture, deps.nowMs());
      if (state !== "none") return { kind: state, marker: /** @type {Record<string, unknown>} */ (marker) };
      return { kind: "picture", id: picture.p, round };
    }
    // 2. 완독 직후: 앞 회차의 그림을 다 드러낸 채로.
    const logs = await deps.logs();
    if (!deps.alive()) return { kind: "gone" };
    const again = deps.loadReading();
    if (currentRound(deps.throughs(again)) !== round || roundPicture(again, round)) continue;
    const legacy = isPlainRecord(again) && Array.isArray(again.log) ? again.log : [];
    const finished = justFinished(again, round, [...logs, ...legacy]);
    if (finished) return { kind: "finished", id: finished.picture.p, round: finished.round };
    // 3. 인터넷에 연결되지 않았으면 정하지 않는다.
    if (!deps.online()) return { kind: "offline" };
    const connected = deps.connected();
    // 4. 연결했으면 다른 기기가 이미 정했는지 받아 본다. 이번 시도에서 한 번만.
    if (connected && !attempt.synced) {
      deps.busy();
      const ok = await deps.syncOnce();
      if (!deps.alive()) return { kind: "gone" };
      if (!ok) return { kind: "sync-failed" };
      attempt.synced = true;
      continue;
    }
    // 5. 목록.
    deps.busy();
    /** @type {unknown} */
    let json = null;
    try { json = await deps.fetchList(); } catch { json = null; }
    if (!deps.alive()) return { kind: "gone" };
    const list = parseArtList(json);
    if (!list) return { kind: "fetch-failed" };
    // 6. 정하는 함수. 7. 쓰기 직전에 기록을 다시 읽는다.
    const now = deps.loadReading();
    const nowRound = currentRound(deps.throughs(now));
    if (nowRound !== round || roundPicture(now, nowRound)) continue;
    const rounds = roundsOf(now);
    const id = pickPicture(list.pictures, list.first, rounds, deps.random);
    if (!id) return { kind: "no-pictures" };
    const t = Math.floor(deps.nowMs() / 1000);
    const key = String(round);
    const prev = Object.hasOwn(rounds, key) && isPlainRecord(rounds[key]) ? rounds[key] : {};
    const { c: _c, ...rest } = /** @type {Record<string, unknown>} */ (prev);
    const rec = { ...rest, p: id, t, ...(connected ? { c: 1 } : {}) };
    const marker = connected ? { R: round, p: id, t, at: deps.nowMs() } : null;
    // 8. 표시나 기록을 저장하지 못하면 받지 않는다.
    if (marker && !deps.saveMarker(marker)) return { kind: "fetch-failed" };
    const nextRounds = /** @type {Record<string, ReadingRound>} */ ({ ...rounds, [key]: rec });
    if (deps.saveReading({ ...now, rounds: nextRounds }) !== "saved") {
      if (marker) deps.clearMarker();
      return { kind: "fetch-failed" };
    }
    // 9. 연결하지 않았으면 바로 그 그림이다.
    if (!marker) return { kind: "picture", id, round };
    // 10. 연결했으면 올린 것을 확인한다. 실패하면 그 기록을 거둔다.
    const ok = await deps.syncOnce();
    if (!ok) {
      deps.withdraw(marker);
      deps.clearMarker();
      return deps.alive() ? { kind: "sync-failed" } : { kind: "gone" };
    }
    deps.clearMarker();
    if (!deps.alive()) return { kind: "gone" };
    const after = deps.loadReading();
    const kept = roundPicture(after, round);
    if (kept && kept.p === id && kept.t === t && currentRound(deps.throughs(after)) === round) return { kind: "picture", id, round };
    // 그사이 기록이 바뀌었다(병합이 다른 그림을 남겼거나 회차가 올랐다): 1부터.
  }
  return { kind: "fetch-failed" };
}
// ── END ROUNDS_FLOW ──

// ── 기기의 저장(설계 §8 「앱: 기기의 저장」) ──
// 받은 그림은 사용자 자료 DB(`bible-user-data`, reading-log.js `USER_DATA_DB`)의 `meta` 저장소에 `art:<식별자>`로 둔다. 새 저장소를 만들면
// DB의 버전을 올려야 하고, 올리면 앞 버전으로 되돌릴 때 DB를 열지 못한다(reading-log.js 머리 주석). 계정 사진(profile.js)과 같은 저장소다.
// IndexedDB를 쓸 수 없는 기기는 이 페이지의 메모리에만 둔다. 로그아웃해도 지우지 않는다(그림은 개인정보가 아니다).

const ART_KEY_PREFIX = "art:";
const META_STORE = "meta";
/** @typedef {NonNullable<ReturnType<typeof storedPicture>>} ArtPicture */
/** Pictures this page has read or fetched, by id: the device without IndexedDB keeps them only here. @type {Map<string, ArtPicture>} */
const _memory = new Map();

/** The user-data DB, or null without the sync layer or IndexedDB (profile.js `dbSpec`). */
function artDb() {
  const RL = window.readingLog;
  return RL && RL.hasIndexedDB() && globalThis.bibleIdb ? RL.USER_DATA_DB : null;
}

/**
 * The picture kept on this device, or null (none, unreadable, or the DB failed).
 * @param {string} id @returns {Promise<ArtPicture | null>}
 */
async function readStoredPicture(id) {
  const kept = _memory.get(id);
  if (kept) return kept;
  const spec = artDb();
  if (!spec) return null;
  const I = globalThis.bibleIdb;
  try {
    const pic = storedPicture(await I.withStore(spec, META_STORE, "readonly", (store) => I.request(store.get(ART_KEY_PREFIX + id))));
    if (pic) _memory.set(id, pic);
    return pic;
  } catch { return null; }
}

/**
 * Keep a fetched picture: in this page's memory, and in the user-data DB when there is one. A refused write keeps it in
 * memory; the next page fetches it again.
 * @param {string} id @param {ArtPicture} pic @returns {Promise<void>}
 */
async function storePicture(id, pic) {
  _memory.set(id, pic);
  const spec = artDb();
  if (!spec) return;
  const I = globalThis.bibleIdb;
  try {
    await I.withStore(spec, META_STORE, "readwrite", async (store) => {
      store.put({ ...pic, savedAt: Math.floor(Date.now() / 1000) }, ART_KEY_PREFIX + id);
    });
  } catch { /* kept in memory for this page */ }
}

/**
 * Delete every kept picture but those of `keep` (설계 §8 「지우는 때」: this round's and the round before's).
 * @param {ReadonlyArray<string>} keep @returns {Promise<void>}
 */
async function dropOtherPictures(keep) {
  for (const id of [..._memory.keys()]) if (!keep.includes(id)) _memory.delete(id);
  const spec = artDb();
  if (!spec) return;
  const I = globalThis.bibleIdb;
  try {
    await I.withStore(spec, META_STORE, "readwrite", async (store) => {
      const keys = /** @type {IDBValidKey[]} */ (await I.request(store.getAllKeys()));
      for (const key of keys) {
        if (typeof key === "string" && key.startsWith(ART_KEY_PREFIX) && !keep.includes(key.slice(ART_KEY_PREFIX.length))) store.delete(key);
      }
    });
  } catch { /* tried again at the next open */ }
}

export {
  ROUND_KEY_RE, PICTURE_ID_RE, ROUND_DONE_MAX, ART_FORMAT, ART_MAX_CELLS, PICK_WAIT_MS, SYNC_WAIT_MS, currentRound, roundPicture, roundDone,
  roundsToFinish, withRoundDone, pickPicture, parseArtList, parseArtPicture, justFinished, pickMarkerState, storedPicture, choosePicture,
  readStoredPicture, storePicture, dropOtherPictures, roundLogEntries,
};
