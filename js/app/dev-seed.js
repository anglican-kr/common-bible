// @ts-check
"use strict";

// dev 주소의 시험 기록(이슈 #1236, ADR-110). 설정 「디버그 모드」의 dev 전용 줄이 동적 `import()`로만 불러온다(settings-ui.js
// `makeDevSeedRows`). 「완독 직후 상태로 만들기」는 이 기기의 읽기 기록을 「1회차를 마친 직후」로 바꾸고, 「원래 기록으로 되돌리기」는 바꾸기
// 전의 기록을 그대로 돌려놓는다. 완독 직후의 통계 화면, 「그림 저장」, 공유 창의 「이미지 저장」을 실제 기기에서 확인하려는 것이다.
// 지키는 것:
// - 운영 주소에서는 단추가 없고(settings-ui.js가 `isDevHost`로 줄을 만들지 않는다), 이 모듈의 함수도 주소를 다시 보고 거절한다.
// - Google 계정을 연결했거나 연결을 켜 둔 기기에서는 심지 않는다. 심은 기록이 드라이브로 올라가 다른 기기의 실제 기록을 바꾸기 때문이다.
//   심은 동안에는 `DEV_SEED_KEY` 표시가 남아 연결(drive-sync.js `signIn`)과 동기화 시작(state-machine.js의 `SYNC_REQUEST`)을 막는다.
// - 심기 전의 기록(동기화 문서의 읽기 기록, 사용자 자료 DB의 읽은 때의 기록과 그림)은 사용자 자료 DB의 `meta` 저장소에 보관한다. 보관본이
//   이미 있으면 덮어쓰지 않는다. 두 번 심어도 처음의 실제 기록이 남는다.
// The pure block (`SEED_CALC`) builds the seeded record and the refusal; the rest reads and writes the stores it is handed.

/** @typedef {import("../types.js").BookEntry} BookEntry */
/** @typedef {import("../types.js").ReadingRecord} ReadingRecord */
/** @typedef {import("../types.js").ReadingLogEntry} ReadingLogEntry */
/** @typedef {import("../types.js").IdbSpec} IdbSpec */

import { loadBooks, loadDataJson } from "./data-fetch.js";
import { isConnected } from "./profile.js";

// ── BEGIN SEED_CALC ──

// 심은 동안 남는 표시(localStorage). drive-sync.js `signIn`과 state-machine.js의 동기화 시작이 같은 이름을 읽는다(그 둘은 이 모듈을 가져올 수
// 없는 일반 스크립트라 이름을 따로 적는다. dev-seed.test.js가 세 곳이 같은지 본다).
const DEV_SEED_KEY = "bible-dev-seed";
// 보관본의 키(사용자 자료 DB의 `meta` 저장소).
const SEED_BACKUP_KEY = "dev-seed:backup";
// dev 호스트(helpers.js `DEV_HOSTS`, sw.js `IS_DEV`와 같다. dev-seed.test.js가 비교한다).
const SEED_HOSTS = ["dev.anglican.kr", "localhost", "127.0.0.1"];
// 심는 독서 기간과 읽은 시간(PM의 기본값 2026-12-25). 값을 정해 두어 시험이 늘 같은 글을 본다: 「… · 300일」, 「읽은 시간 약 80시간」.
const SEED_DAYS = 300;
const SEED_SECONDS = 80 * 3600;

const SEED_TEXT = Object.freeze({
  prod: "운영 주소에서는 시험 기록을 쓸 수 없습니다.",
  synced: "Google 계정을 연결한 기기에서는 시험 기록을 만들지 않습니다. 연결을 해제한 뒤 다시 시도해 주세요.",
  noDb: "이 브라우저에서는 시험 기록을 만들 수 없습니다.",
});

/**
 * 시험 기록을 심을 수 없는 까닭, 없으면 null. dev 호스트가 아니면 운영, 동기화를 켜 두었거나(`bible-drive-sync`가 "1", 연결 단추를 눌렀거나
 * 연결한 채 잠시 로그인이 끊긴 기기) 연결했으면 계정, IndexedDB가 없으면 보관할 곳이 없다.
 * @param {{ hostname: string, syncOn: boolean, connected: boolean, idb: boolean }} a
 * @returns {string | null}
 */
function seedRefusal({ hostname, syncOn, connected, idb }) {
  if (!SEED_HOSTS.includes(hostname)) return SEED_TEXT.prod;
  if (syncOn || connected) return SEED_TEXT.synced;
  if (!idb) return SEED_TEXT.noDb;
  return null;
}

/**
 * 「1회차를 마친 직후」의 읽기 기록(ADR-102 §4, 설계 reading-grid §5, §21).
 * - 장마다 읽은 횟수: 통독에 드는 모든 책(전례 구분을 뺀 책)의 모든 장을 이 기기에서 한 번(`counts[deviceId]`). 통독 횟수가 1이다.
 * - `cheered`는 1(축하는 띄우지 않는다), 회차 기록 `rounds["1"]`은 그림 `first`, 정한 때는 기간의 시작, 마친 때 `done`은 지금보다 1분 앞이다.
 *   지금 뒤에 센 장이 있으면 완독 직후가 아니므로(`justFinished`) 마친 때를 지금 앞에 둔다.
 * - 읽은 때의 기록(옛 필드 `log`): 통독에 드는 모든 장에 한 건씩, 정경 차례로 `SEED_DAYS`일 동안 고르게, 합이 `SEED_SECONDS`초가 되게.
 *   그래야 1회차의 기간과 시간을 세는 규칙(art-export.js `roundSpan`: 모든 장에 그 회차의 건이 있어야 한다)이 기간과 시간을 낸다.
 * @param {{ books: ReadonlyArray<BookEntry>, deviceId: string, first: string, now: number }} a `now`는 UTC 초
 * @returns {ReadingRecord}
 */
function seedReading({ books, deviceId, first, now }) {
  const done = now - 60;
  const start = done - (SEED_DAYS - 1) * 86_400;
  /** @type {Record<string, number[]>} */
  const counts = {};
  /** @type {Array<[string, number]>} */
  const chapters = [];
  for (const book of books) {
    if (book.division === "liturgical") continue;
    counts[book.id] = Array.from({ length: book.chapter_count }, () => 1);
    for (let c = 1; c <= book.chapter_count; c++) chapters.push([book.id, c]);
  }
  const n = chapters.length;
  const base = n ? Math.floor(SEED_SECONDS / n) : 0;
  const extra = n ? SEED_SECONDS - base * n : 0;
  /** @type {ReadingLogEntry[]} */
  const log = chapters.map(([bookId, chapter], i) => {
    const t = n > 1 ? start + Math.round((i * (done - start)) / (n - 1)) : done;
    return [t, bookId, chapter, base + (i < extra ? 1 : 0)];
  });
  return { counts: { [deviceId]: counts }, cheered: 1, log, rounds: { "1": { p: first, t: start, done } } };
}

// ── END SEED_CALC ──

// ── BEGIN SEED_FLOW ──

/**
 * What the module needs: `seedEnv()` below on the page, fakes in the unit test. (and fakes in the unit test).
 * @typedef {{
 *   hostname: string,
 *   storage: Pick<Storage, "getItem" | "setItem" | "removeItem">,
 *   connected: () => boolean,
 *   store: { loadReading: () => ReadingRecord, saveReading: (r: ReadingRecord) => string, getDeviceId: () => string },
 *   idb: { withStore: <T>(spec: IdbSpec, store: string, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => Promise<T>) => Promise<T>,
 *     request: <T>(req: IDBRequest<T>) => Promise<T> } | null,
 *   db: IdbSpec | null,
 *   loadBooks: () => Promise<ReadonlyArray<BookEntry>>,
 *   loadArtList: () => Promise<unknown>,
 *   now: () => number,
 * }} SeedEnv
 */
/**
 * 보관본: 심기 전의 읽기 기록, 사용자 자료 DB의 읽은 때의 기록(키는 건의 JSON)과 그림(`art:<식별자>`).
 * @typedef {{ reading: ReadingRecord, log: Array<[IDBValidKey, unknown]>, art: Array<[IDBValidKey, unknown]>, at: number }} SeedBackup
 */

const LOG_STORE = "reading-log";
const META_STORE = "meta";
const ART_PREFIX = "art:";

/** @param {SeedEnv} env */
function markerSet(env) {
  try { return env.storage.getItem(DEV_SEED_KEY) !== null; } catch { return false; }
}

/** The refusal for the device as it is now, or null. @param {SeedEnv} env @returns {string | null} */
function refusalNow(env) {
  let syncOn = false;
  try { syncOn = env.storage.getItem("bible-drive-sync") === "1"; } catch { /* none */ }
  return seedRefusal({ hostname: env.hostname, syncOn, connected: env.connected(), idb: !!(env.idb && env.db) });
}

/**
 * Every record of a store whose key passes `keep`, with its key.
 * @param {SeedEnv} env @param {string} name @param {(key: IDBValidKey) => boolean} keep
 * @returns {Promise<Array<[IDBValidKey, unknown]>>}
 */
async function readAll(env, name, keep) {
  const I = /** @type {NonNullable<SeedEnv["idb"]>} */ (env.idb);
  return I.withStore(/** @type {IdbSpec} */ (env.db), name, "readonly", async (store) => {
    const keys = /** @type {IDBValidKey[]} */ (await I.request(store.getAllKeys()));
    const values = /** @type {unknown[]} */ (await I.request(store.getAll()));
    // getAllKeys and getAll return the same records in the same (key) order within one transaction.
    return keys.map((k, i) => /** @type {[IDBValidKey, unknown]} */ ([k, values[i]])).filter(([k]) => keep(k));
  });
}

/** @param {SeedEnv} env @returns {Promise<SeedBackup | null>} */
async function readBackup(env) {
  const I = /** @type {NonNullable<SeedEnv["idb"]>} */ (env.idb);
  const v = await I.withStore(/** @type {IdbSpec} */ (env.db), META_STORE, "readonly", (store) => I.request(store.get(SEED_BACKUP_KEY)));
  return v && typeof v === "object" ? /** @type {SeedBackup} */ (v) : null;
}

/**
 * The art list's `first` (reading-rounds.js `parseArtList` reads the same field): the picture the seeded round shows.
 * @param {unknown} json @returns {string | null}
 */
function firstPicture(json) {
  const first = json && typeof json === "object" ? /** @type {{ first?: unknown }} */ (json).first : undefined;
  return typeof first === "string" && /^[0-9a-f]{16}$/.test(first) ? first : null;
}

/**
 * 「완독 직후 상태로 만들기」. 거절하면 그 까닭을, 심었으면 null을 돌려준다.
 * 차례: 까닭이 없는지 본다 → 책 목록과 그림 목록을 받는다 → 보관본이 없으면 지금의 기록을 보관한다(저장이 끝나야 다음으로) → 표시를 남긴다
 * (이때부터 동기화가 시작되지 않는다) → 사용자 자료 DB의 읽은 때의 기록을 비운다(그 기록이 심은 마친 때보다 늦으면 완독 직후가 아니고,
 * 기간과 시간이 정한 값과 달라진다) → 심은 읽기 기록을 저장한다. 중간에 실패하면 표시와 보관본이 남아 「되돌리기」로 돌아간다.
 * @param {SeedEnv} env @returns {Promise<string | null>}
 */
async function plantSeed(env) {
  const refusal = refusalNow(env);
  if (refusal) return refusal;
  const I = /** @type {NonNullable<SeedEnv["idb"]>} */ (env.idb);
  const db = /** @type {IdbSpec} */ (env.db);
  const [books, list] = await Promise.all([env.loadBooks(), env.loadArtList()]);
  const first = firstPicture(list);
  if (!first) throw new Error("art list");
  // 표시가 있으면 이미 심은 기기다: 보관본(처음의 실제 기록)을 지키고, 없으면 새로 만들지 않는다. 표시 없이 남은 보관본은 지금의 기록보다
  // 낡았다(보관한 뒤 표시를 남기지 못했다): 지금의 기록으로 바꾼다.
  const seeded = markerSet(env);
  /** @type {SeedBackup} */
  const backup = {
    reading: JSON.parse(JSON.stringify(env.store.loadReading())),
    log: await readAll(env, LOG_STORE, () => true),
    art: await readAll(env, META_STORE, (k) => typeof k === "string" && k.startsWith(ART_PREFIX)),
    at: env.now(),
  };
  // 표시만 있고 보관본이 없으면 지금의 기록은 이미 심은 것이라 보관하지 않는다(되돌리기는 「되돌릴 기록이 없습니다.」). 두 탭이 표시 없이
  // 함께 누르면 둘 다 실제 기록을 쓰므로 어느 쪽이 남아도 같다.
  if (!seeded) await I.withStore(db, META_STORE, "readwrite", async (store) => { store.put(backup, SEED_BACKUP_KEY); });
  env.storage.setItem(DEV_SEED_KEY, String(env.now()));
  // 받는 동안 다른 탭에서 연결했으면 심지 않는다. 아직 기록은 그대로이므로 표시와 이번 보관본만 거둔다.
  const late = refusalNow(env);
  if (late) {
    if (!seeded) {
      env.storage.removeItem(DEV_SEED_KEY);
      await I.withStore(db, META_STORE, "readwrite", async (store) => { store.delete(SEED_BACKUP_KEY); });
    }
    return late;
  }
  await I.withStore(db, LOG_STORE, "readwrite", async (store) => { store.clear(); });
  const reading = seedReading({ books, deviceId: env.store.getDeviceId(), first, now: env.now() });
  if (env.store.saveReading(reading) !== "saved") throw new Error("save");
  return null;
}

/**
 * 「원래 기록으로 되돌리기」. 보관본의 읽기 기록, 읽은 때의 기록, 그림을 그대로 돌려놓고 보관본과 표시를 지운다. 표시는 마지막에 지운다:
 * 중간에 실패하면 표시가 남아 동기화가 시작되지 않고, 다시 누르면 처음부터 돌려놓는다. 돌려놓았으면 "restored", 보관본이 없으면 "none"
 * (남은 표시는 지운다), 운영 주소면 거절의 글이다.
 * @param {SeedEnv} env @returns {Promise<"restored" | "none" | string>}
 */
async function restoreSeed(env) {
  if (!SEED_HOSTS.includes(env.hostname)) return SEED_TEXT.prod;
  if (!env.idb || !env.db) return SEED_TEXT.noDb;
  const I = env.idb, db = env.db;
  const backup = await readBackup(env);
  // 표시 없이 남은 보관본은 심기 전의 낡은 기록이다(심지 못하고 멈춘 경우). 지금의 실제 기록을 덮지 않고 보관본만 지운다.
  if (backup && !markerSet(env)) {
    await I.withStore(db, META_STORE, "readwrite", async (store) => { store.delete(SEED_BACKUP_KEY); });
    return "none";
  }
  if (!backup) {
    env.storage.removeItem(DEV_SEED_KEY);
    return "none";
  }
  if (env.store.saveReading(backup.reading) !== "saved") throw new Error("save");
  await I.withStore(db, LOG_STORE, "readwrite", async (store) => {
    store.clear();
    for (const [k, v] of backup.log) store.put(v, k);
  });
  await I.withStore(db, META_STORE, "readwrite", async (store) => {
    const keys = /** @type {IDBValidKey[]} */ (await I.request(store.getAllKeys()));
    for (const k of keys) if (typeof k === "string" && k.startsWith(ART_PREFIX)) store.delete(k);
    for (const [k, v] of backup.art) store.put(v, k);
    store.delete(SEED_BACKUP_KEY);
  });
  env.storage.removeItem(DEV_SEED_KEY);
  return "restored";
}

// ── END SEED_FLOW ──

/** The page's stores and data (settings-ui.js passes this). @returns {SeedEnv} */
function seedEnv() {
  const RL = window.readingLog;
  const hasDb = !!(RL && RL.hasIndexedDB() && globalThis.bibleIdb);
  return {
    hostname: location.hostname,
    storage: localStorage,
    connected: isConnected,
    store: window.syncStoreV2,
    idb: hasDb ? globalThis.bibleIdb : null,
    db: hasDb ? RL.USER_DATA_DB : null,
    loadBooks,
    loadArtList: () => loadDataJson("art.json"),
    now: () => Math.floor(Date.now() / 1000),
  };
}

export { seedEnv, DEV_SEED_KEY, SEED_BACKUP_KEY, SEED_HOSTS, SEED_DAYS, SEED_SECONDS, SEED_TEXT, seedRefusal, seedReading, plantSeed, restoreSeed };
