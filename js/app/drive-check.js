// @ts-check
"use strict";

// 드라이브 확인(설계 `docs/design/drive-sync-redesign.md` 「구현 전에 확인할 것」, 계획 `drive-sync-redesign-plan.md` 「다음 단계」).
// dev 호스트의 설정 「디버그 모드」에서 「드라이브 확인」의 「시작」을 누르면, 로그인한 계정의 appDataFolder에 시험 파일 하나를 만들어 고치고
// 지우며 재설계가 기대는 드라이브의 동작을 잰다: `userinfo`의 `sub`, 목록과 올리기 응답의 `md5Checksum`과 `version`, 서버가 매기는
// `modifiedTime`, 만든 파일과 고친 내용이 목록에 보이기까지의 시간, 16KB, 70KB, 300KB를 올리는 시간. 동기화가 받는 파일 메타데이터로 읽은 목록의
// 본문 크기와, 목록 대신 쓸 수 있는지 보려는 변경 목록(Changes API)의 응답과 크기, 시험 파일의 변경이 변경 목록에 보이기까지의 시간도
// 잰다(계획 「다음 단계」의 「2단계 뒤의 차례」, ADR-081 「검토한 대안」). 바이트가 같은 내용을 다시 올렸을 때 `version`,
// `md5Checksum`, `modifiedTime`이 바뀌는지도 잰다(4단계 계획 PR #966 「먼저 확인할 것」). 결과는 진단 정보의 한 절이
// 되어 「보내기」로 받는다(settings-ui.js, diagnostics.js). 동기화 파일(dev-sync.json)은 목록에서 읽기만 한다.
// 결과에는 계정의 값(이메일, `sub`), 토큰, 파일 식별자, 변경 목록의 페이지 토큰(`pageToken`)을 적지 않는다(ADR-077 §5). `sub`은 있는지와
// 형식만 적는다.
// 드라이브를 쓰지 않는 확인도 하나 한다: 사이클이 목록을 받을 때마다 사용자 자료 DB의 모든 건을 읽는 시간(5단계 계획 「먼저 확인할 것」 1).
// 시험 DB(`bible-check-idb`)에 옛 형식의 건을 넣고 `readingLog.snapshot`과 같은 코드(`_snapshotIn`)의 시간을 잰 뒤 시험 DB를 지운다.
// 사용자 자료 DB(`bible-user-data`)는 열지 않는다.
// Leaf module: no imports, nothing runs at load; the token, fetch, the clock and the DB modules come in as arguments.

/** 시험 파일의 이름 앞부분. 동기화 파일과 겹치지 않고, 앞선 확인이 남긴 파일을 이 이름으로 찾아 지운다. */
export const CHECK_PREFIX = "dev-check-";

/** 올리는 시간을 재는 크기(바이트). 설계의 변경분 파일 기준(16KB)과 그 위의 두 크기다. */
export const UPLOAD_SIZES = [16 * 1024, 70 * 1024, 300 * 1024];

/** 크기마다 몇 번 재는지. 크기를 번갈아 재어 망의 흔들림이 한 크기에 몰리지 않게 한다. */
export const UPLOAD_ROUNDS = 2;

/** 목록에 보이기(또는 사라지기)를 기다리는 가장 긴 시간과, 그동안 목록을 다시 읽는 간격(ms). */
export const WAIT_MS = 30_000;
export const POLL_MS = 500;

/** 같은 내용을 두 번 올리는 사이에 쉬는 시간(ms). `modifiedTime`이 바뀌면 적어도 2초쯤의 차이로 보이게 한다. */
export const SAME_WAIT_MS = 2_000;

/** 이보다 오래전에 고친 시험 파일만 남은 것으로 보고 지운다(ms). 한 번의 확인이 걸리는 시간보다 넉넉히 길다. */
export const LEFTOVER_MS = 30 * 60_000;

/** 사용자 자료 DB를 읽는 시간을 재는 시험 DB의 이름. 이 이름의 DB만 지운다. */
export const CHECK_DB = "bible-check-idb";

/** 시험 DB에 넣는 건 수. 10,000건은 날마다 읽는 사람의 다섯 해다(5단계 계획 「먼저 확인할 것」 1). */
export const DB_SIZES = [2_000, 10_000, 20_000];

/** 건 수마다 snapshot을 몇 번 재는지. */
export const DB_ROUNDS = 3;

/** 판단하는 건 수와 기준(ms): 이 건 수의 가장 긴 시간이 기준 안이면 지금처럼 모든 건을 읽고, 넘으면 올릴 해의 건만 키 범위로 읽는다. */
export const DB_JUDGE_AT = 10_000;
export const DB_LIMIT_MS = 200;

/** 첫 번째 snapshot에 넘기는 옛 필드의 건 수. 시험 DB에 없는 건이라 넣는 길도 잰다. */
const DB_LEGACY = 5;

const DRIVE = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";
const USERINFO = "https://www.googleapis.com/oauth2/v3/userinfo";
const FILE_FIELDS = "id,name,md5Checksum,version,modifiedTime,size";
/** The fields the sync cycle lists with (`transport.js listAppFiles`, `_LIST_FIELDS`), and the smallest set it could do with. */
const SYNC_LIST_FIELDS = "nextPageToken,files(id,name,md5Checksum,version,modifiedTime,createdTime)";
const SLIM_LIST_FIELDS = "nextPageToken,files(id,name,md5Checksum)";
const CHANGE_FIELDS = "newStartPageToken,nextPageToken,changes(fileId,removed,time,file(name,md5Checksum,version))";
/** A poll of the change list follows `nextPageToken` at most this many pages; the rest waits for the next poll. */
const MAX_CHANGE_PAGES = 20;

/**
 * @typedef {object} CheckEnv
 * @property {string} token  지금의 접근 토큰
 * @property {typeof fetch} fetch
 * @property {() => number} now  기기 시각(ms, `Date.now`)
 * @property {(ms: number) => Promise<void>} sleep
 * @property {string} id  시험 파일 이름의 뒷부분(무작위)
 * @property {string} [net]  브라우저가 알려 주는 망의 종류와 속도 등급(`navigator.connection`의 `type`, `effectiveType`).
 *   iOS는 알려 주지 않는다
 * @property {(step: string) => void} [progress]  지금 하는 일을 화면에 보인다
 * @property {DbCheckEnv} [db]  DB 읽기 시간을 잴 때 쓰는 것. 없으면(IndexedDB가 없는 페이지) 재지 않았다고 적는다
 */

/**
 * @typedef {object} DbCheckEnv
 * @property {Pick<import("../types.js").ReadingLogApi, "USER_DATA_DB" | "_snapshotIn">} readingLog
 * @property {Pick<import("../types.js").BibleIdb, "withStore">} idb
 * @property {{ deleteDatabase: (name: string) => IDBOpenDBRequest }} indexedDB
 * @property {() => number} now  시간을 재는 시계(ms, `performance.now`)
 * @property {number[]} [sizes]  넣는 건 수(기본 DB_SIZES)
 * @property {number} [judgeAt]  판단하는 건 수(기본 DB_JUDGE_AT)
 * @property {(step: string) => void} [progress]
 */

/**
 * @typedef {{ n: number, ms: number[], id: string, kept: boolean, count: number }} DbResult
 *   `kept`: 재고 난 뒤의 snapshot이 첫 번째와 같은 식별자와 넣은 건 모두(`count`, N + 옛 필드의 건)를 돌려주었다
 */

/**
 * @typedef {{ status: number, ms: number, body: any, bytes: number }} CallResult
 *   status 0은 연결 실패이거나 응답의 본문을 읽지 못한 것이다. `bytes`는 응답 본문의 UTF-8 바이트 수다(본문이 없으면 0).
 */

/** 401을 받으면 확인을 멈춘다. 토큰이 만료되었고, 새 토큰은 동기화가 받아 둔다. */
class Expired extends Error {}

/** @param {number} n */
const pad = (n) => String(n).padStart(2, "0");

/** @param {number} t */
function clock(t) {
  const d = new Date(t);
  return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

/** @param {number} ms */
const sec = (ms) => `${(ms / 1000).toFixed(1)}s`;

/** @param {number} ms */
const signed = (ms) => `${ms >= 0 ? "+" : "-"}${sec(Math.abs(ms))}`;

/**
 * 응답에 있는 필드의 이름(값은 적지 않는다).
 * @param {unknown} body
 */
const keysOf = (body) => body && typeof body === "object" ? Object.keys(body).sort().join(",") : "(없음)";

/**
 * 시험 파일의 내용: 정확히 `bytes` 바이트인 JSON(모두 ASCII). 고칠 때마다 `n`이 달라 내용이 바뀐다.
 * @param {number} bytes
 * @param {number} n
 */
export function payload(bytes, n) {
  const head = `{"check":"dev","n":${n},"pad":"`;
  const tail = `"}`;
  return head + "x".repeat(Math.max(0, bytes - head.length - tail.length)) + tail;
}

/**
 * 목록의 파일 한 줄. 식별자는 적지 않는다.
 * @param {any} f
 */
function fileLine(f) {
  return `- ${String(f?.name ?? "(이름 없음)")} ${f?.size ?? "?"}B md5:${f?.md5Checksum ? "있음" : "없음"} `
    + `version:${f?.version ?? "없음"} modifiedTime:${f?.modifiedTime ?? "없음"}`;
}

/**
 * 요청 하나. 401이면 `Expired`를 던진다(`stopOn401`이 거짓이면 그 응답을 돌려준다). 본문은 JSON이면 읽고, 아니면 null이다.
 * `bytes` is the body as fetch hands it over, already decompressed: what crosses the network (gzip) is smaller and is not
 * measured here.
 * @param {CheckEnv} env
 * @param {string} url
 * @param {RequestInit & { headers?: Record<string, string> }} [init]
 * @param {{ stopOn401?: boolean }} [opts]
 * @returns {Promise<CallResult>}
 */
async function call(env, url, init = {}, { stopOn401 = true } = {}) {
  const started = env.now();
  /** @type {Response} */
  let res;
  try {
    res = await env.fetch(url, { ...init, headers: { Authorization: `Bearer ${env.token}`, ...(init.headers ?? {}) } });
  } catch {
    return { status: 0, ms: env.now() - started, body: null, bytes: 0 };
  }
  if (res.status === 401 && stopOn401) throw new Expired();
  let body = null;
  let bytes = 0;
  if (res.status !== 204) {
    let text = "";
    // The connection dropped after the headers: a failed request (status 0), not an empty answer of that status.
    try { text = await res.text(); } catch { return { status: 0, ms: env.now() - started, body: null, bytes: 0 }; }
    bytes = new TextEncoder().encode(text).length;
    try { body = JSON.parse(text); } catch { /* no JSON body */ }
  }
  return { status: res.status, ms: env.now() - started, body, bytes };
}

/**
 * 오류 응답의 까닭(`error.errors[0].reason`, 없으면 `error.status`). 낱말 하나일 때만 적는다.
 * @param {any} body
 */
function reasonOf(body) {
  const r = body?.error?.errors?.[0]?.reason ?? body?.error?.status;
  return typeof r === "string" && /^[A-Za-z_]{1,64}$/.test(r) ? r : null;
}

/**
 * @typedef {object} ChangesRead
 * @property {number} status  200이 아니면 그 쪽의 상태
 * @property {number} ms  쪽마다의 시간을 더한 것
 * @property {number} bytes  쪽마다의 본문 바이트 수를 더한 것
 * @property {number} pages
 * @property {any[]} changes
 * @property {string | null} next  다음에 읽기 시작할 페이지 토큰(`newStartPageToken`, 쪽을 다 읽지 못했으면 `nextPageToken`)
 * @property {string | null} reason
 */

/**
 * `token`부터의 변경 목록을 한 번 읽는다. `nextPageToken`이 있으면 이어 읽고, 마지막 쪽의 `newStartPageToken`을 돌려준다.
 * @param {CheckEnv} env
 * @param {string} token
 * @returns {Promise<ChangesRead>}
 */
async function readChanges(env, token) {
  /** @type {any[]} */
  const changes = [];
  let ms = 0;
  let bytes = 0;
  let pages = 0;
  let pageToken = token;
  for (;;) {
    const r = await call(env, `${DRIVE}/changes?pageToken=${encodeURIComponent(pageToken)}&spaces=appDataFolder&fields=${CHANGE_FIELDS}`);
    pages++;
    ms += r.ms;
    bytes += r.bytes;
    if (r.status !== 200) return { status: r.status, ms, bytes, pages, changes, next: null, reason: reasonOf(r.body) };
    if (Array.isArray(r.body?.changes)) changes.push(...r.body.changes);
    const nextPage = r.body?.nextPageToken;
    if (typeof nextPage === "string" && nextPage !== "") {
      if (pages < MAX_CHANGE_PAGES) { pageToken = nextPage; continue; }
      return { status: 200, ms, bytes, pages, changes, next: nextPage, reason: null };
    }
    const fresh = r.body?.newStartPageToken;
    return { status: 200, ms, bytes, pages, changes, next: typeof fresh === "string" && fresh !== "" ? fresh : null, reason: null };
  }
}

/** @param {{ pages: number }} r */
const pagesText = (r) => r.pages > 1 ? `, 쪽 ${r.pages}개` : "";

/**
 * 이름이 `name`인 파일을 목록에서 찾는다. 찾지 못했거나 목록을 읽지 못했으면 null이다.
 * @param {CheckEnv} env
 * @param {string} name
 */
async function listByName(env, name) {
  const q = encodeURIComponent(`name='${name}'`);
  const r = await call(env, `${DRIVE}/files?spaces=appDataFolder&q=${q}&fields=files(${FILE_FIELDS})`);
  const files = r.status === 200 && Array.isArray(r.body?.files) ? r.body.files : null;
  return { status: r.status, file: files?.[0] ?? null, listed: files !== null };
}

/**
 * 기다리기 하나: `poll`은 한 번 읽고 끝났는지 돌려준다. `waitAll`이 `tries`와 `waited`를 채운다.
 * @typedef {{ poll: () => Promise<boolean>, done?: boolean, tries: number, waited: number }} Waiter
 */

/**
 * 목록에서 `name`을 찾아 `done`이 참이 될 때까지 다시 읽는다.
 * @param {CheckEnv} env
 * @param {string} name
 * @param {(file: any) => boolean} done  목록에서 찾은 파일(없으면 null)을 받는다
 */
function listWaiter(env, name, done) {
  const w = {
    tries: 0, waited: 0, ok: false, status: 0, file: /** @type {any} */ (null),
    poll: async () => {
      const r = await listByName(env, name);
      w.status = r.status;
      w.file = r.file;
      w.ok = r.listed && done(r.file);
      return w.ok;
    },
  };
  return w;
}

/**
 * 변경 목록을 `chg.token`부터 읽어 `done`인 변경이 나올 때까지 다시 읽는다. 읽을 때마다 `chg.token`을 새 페이지 토큰으로 옮긴다.
 * 400이나 403이면 더 읽지 않는다(`refused`).
 * @param {CheckEnv} env
 * @param {{ token: string }} chg
 * @param {(change: any) => boolean} done
 * @param {(change: any) => boolean} mine  이 파일의 변경인가(마지막으로 본 것을 적는다)
 */
function changesWaiter(env, chg, done, mine) {
  const w = {
    tries: 0, waited: 0, ok: false, refused: false, status: 0, bytes: 0, pages: 0,
    reason: /** @type {string | null} */ (null), change: /** @type {any} */ (null), last: /** @type {any} */ (null),
    poll: async () => {
      const r = await readChanges(env, chg.token);
      w.status = r.status;
      if (r.status === 400 || r.status === 403) {
        w.refused = true;
        w.reason = r.reason;
        return true;
      }
      if (r.status !== 200) return false;
      if (r.next) chg.token = r.next;
      w.bytes = r.bytes;
      w.pages = r.pages;
      for (const c of r.changes) if (mine(c)) w.last = c;
      w.change = r.changes.find(done) ?? null;
      w.ok = w.change !== null;
      return w.ok;
    },
  };
  return w;
}

/**
 * 기다리기들을 함께 돌린다: 한 바퀴에 끝나지 않은 것마다 한 번 읽고, `POLL_MS` 쉰다. 모두 끝나거나 `WAIT_MS`가 지나면 돌아온다.
 * Waiting together keeps the list and the change list on the same clock, so their times compare; each time still includes the
 * other's request in the same round (about one request's worth).
 * @param {CheckEnv} env
 * @param {(Waiter | null)[]} waiters
 */
async function waitAll(env, waiters) {
  const started = env.now();
  const active = /** @type {Waiter[]} */ (waiters.filter(Boolean));
  for (let round = 1; ; round++) {
    for (const w of active) {
      if (w.done) continue;
      w.tries = round;
      w.done = await w.poll();
      w.waited = env.now() - started;
    }
    if (active.every((w) => w.done) || env.now() - started >= WAIT_MS) return;
    await env.sleep(POLL_MS);
  }
}

/**
 * 확인을 차례로 하고 결과를 글로 돌려준다. 어느 단계에서 멈춰도 그때까지의 결과와 멈춘 까닭을 담고, 만든 시험 파일은 지운다.
 * @param {CheckEnv} env
 * @returns {Promise<string>}
 */
export async function runDriveCheck(env) {
  /** @type {string[]} */
  const out = [];
  const t0 = env.now();
  out.push(`시작 ${clock(t0)}${env.net ? `, 망 ${env.net}` : ""}`);
  const step = (/** @type {string} */ s) => env.progress?.(s);
  // Every way out, an early stop included, ends with the DB timing and the same closing line. The DB part needs no token
  // and no Drive request: an expired token, a failed listing or a test file Drive would not make does not stop it.
  const finish = async () => {
    if (env.db) out.push(...(await runDbCheck({ ...env.db, progress: env.progress })).lines);
    else out.push("DB 읽기는 재지 않음(IndexedDB 없음)");
    out.push(`끝 ${clock(env.now())}(걸린 시간 ${sec(env.now() - t0)})`);
    return out.join("\n");
  };
  /** @type {string | null} */
  let fileId = null;
  let deleted = false;
  /** 변경 목록을 다음에 읽기 시작할 페이지 토큰. null이면 변경 목록은 재지 않는다(시작 페이지 토큰(`startPageToken`)을 받지 못했거나 400, 403). */
  /** @type {{ token: string } | null} */
  let chg = null;
  /** @param {{ status: number, reason: string | null }} r */
  const refusedText = (r) => `http:${r.status}${r.reason ? ` 까닭:${r.reason}` : ""}`;
  try {
    // 1. userinfo: 계정을 구별할 `sub`이 지금 범위(drive.appdata email)로 오는가.
    step("계정 정보");
    // A 401 here may be a scope userinfo does not accept, not an expired token: it is written down, and the list below
    // stops the check if the token has really expired.
    const ui = await call(env, USERINFO, {}, { stopOn401: false });
    const sub = ui.body?.sub;
    const subText = typeof sub === "string" && sub !== ""
      ? `있음(${/^\d+$/.test(sub) ? "숫자" : "숫자 아님"} ${sub.length}자)`
      : "없음";
    out.push(`계정 정보 http:${ui.status} ${ui.ms}ms sub:${subText} 필드:${keysOf(ui.body)}`);

    // 2. 목록: appDataFolder의 파일마다 md5Checksum과 version이 오는가.
    step("파일 목록");
    const listed = await call(env, `${DRIVE}/files?spaces=appDataFolder&pageSize=100&fields=nextPageToken,files(${FILE_FIELDS})`);
    /** @type {any[]} */
    const files = Array.isArray(listed.body?.files) ? listed.body.files : [];
    out.push(`목록 http:${listed.status} ${listed.ms}ms 파일 ${files.length}개${listed.body?.nextPageToken ? ", 다음 쪽 있음" : ""}`);
    for (const f of files) out.push(fileLine(f));

    // 앞선 확인이 멈추며 남긴 시험 파일을 지운다. 최근 `LEFTOVER_MS` 안에 고친 것은 다른 탭이나 기기가 지금 확인하는 파일일 수 있어 두고
    // 다음 확인에 맡긴다.
    const left = files.filter((f) => typeof f?.name === "string" && f.name.startsWith(CHECK_PREFIX) && typeof f?.id === "string"
      && !(t0 - Date.parse(f?.modifiedTime) < LEFTOVER_MS));
    if (left.length) {
      step("남은 시험 파일 지우기");
      /** @type {string[]} */
      const codes = [];
      for (const f of left) codes.push(`http:${(await call(env, `${DRIVE}/files/${f.id}`, { method: "DELETE" })).status}`);
      out.push(`남은 시험 파일 ${left.length}개 지움: ${codes.join(", ")}`);
    }
    if (listed.status !== 200) {
      out.push("멈춤: 목록을 읽지 못함");
      return finish();
    }

    // 2a. 동기화가 받는 파일 메타데이터로 읽은 목록의 본문 크기(`transport.js listAppFiles`)와, 바뀌었는지 보는 데 필요한 세 가지만 받은 크기.
    step("동기화 목록의 크기");
    const syncList = await call(env, `${DRIVE}/files?spaces=appDataFolder&pageSize=1000&fields=${SYNC_LIST_FIELDS}`);
    const syncFiles = Array.isArray(syncList.body?.files) ? syncList.body.files.length : 0;
    out.push(`동기화 목록 http:${syncList.status} ${syncList.ms}ms 파일 ${syncFiles}개 본문 ${syncList.bytes}B`
      + `${syncList.body?.nextPageToken ? ", 다음 쪽 있음" : ""}`);
    const slimList = await call(env, `${DRIVE}/files?spaces=appDataFolder&pageSize=1000&fields=${SLIM_LIST_FIELDS}`);
    out.push(`동기화 목록(id,name,md5Checksum만) http:${slimList.status} ${slimList.ms}ms 본문 ${slimList.bytes}B`);

    // 2b. 변경 목록(Changes API): 시작 페이지 토큰과, 바뀐 것이 없을 때의 응답. 페이지 토큰의 값은 적지 않는다.
    step("변경 목록");
    const start = await call(env, `${DRIVE}/changes/startPageToken`);
    const startToken = start.body?.startPageToken;
    out.push(`변경 목록 시작 페이지 토큰 http:${start.status} ${start.ms}ms 필드:${keysOf(start.body)}`);
    if (start.status === 200 && typeof startToken === "string" && startToken !== "") {
      chg = { token: startToken };
      const quiet = await readChanges(env, chg.token);
      if (quiet.status === 200) {
        if (quiet.next) chg.token = quiet.next;
        out.push(`변경 목록(바뀐 것 없음) http:200 ${quiet.ms}ms 변경 ${quiet.changes.length}개 본문 ${quiet.bytes}B${pagesText(quiet)}`);
      } else if (quiet.status === 400 || quiet.status === 403) {
        out.push(`변경 목록 ${refusedText(quiet)} ${quiet.ms}ms, 변경 목록은 재지 않음`);
        chg = null;
      } else {
        // A failed connection or a 5xx/429 says nothing about whether the change list works; the waits below read it again.
        out.push(`변경 목록(바뀐 것 없음) ${refusedText(quiet)} ${quiet.ms}ms`);
      }
    } else {
      out.push(`변경 목록 시작 페이지 토큰을 받지 못함${start.status === 200 ? "" : `(${refusedText({ status: start.status, reason: reasonOf(start.body) })})`}, 변경 목록은 재지 않음`);
    }

    // 3. 만들기: 올리기 응답이 fields로 md5Checksum과 version을 주는가. modifiedTime을 보내지 않으면 서버가 매기는가.
    step("시험 파일 만들기");
    const name = `${CHECK_PREFIX}${env.id}.json`;
    const form = new FormData();
    form.append("metadata", new Blob([JSON.stringify({ name, parents: ["appDataFolder"] })], { type: "application/json" }));
    form.append("file", new Blob([payload(1024, 0)], { type: "application/json" }));
    const made = await call(env, `${UPLOAD}/files?uploadType=multipart&fields=${FILE_FIELDS}`, { method: "POST", body: form });
    const madeAt = env.now();
    if (made.status !== 200 || typeof made.body?.id !== "string") {
      out.push(`만들기 http:${made.status} ${made.ms}ms`, "멈춤: 시험 파일을 만들지 못함");
      return finish();
    }
    fileId = made.body.id;
    const v0 = made.body.version;
    const mt0 = Date.parse(made.body.modifiedTime);
    out.push(`만들기 http:200 ${made.ms}ms 응답 필드:${keysOf(made.body)} version:${v0 ?? "없음"} `
      + `md5:${made.body.md5Checksum ? "있음" : "없음"} modifiedTime-기기시각:${Number.isNaN(mt0) ? "읽을 수 없음" : signed(mt0 - madeAt)}`);

    // 4. 방금 만든 파일이 목록과 변경 목록에 보이기까지. 두 목록을 함께 기다린다.
    step("목록에 보이기 기다리기");
    const id0 = fileId;
    /** @param {any} c */
    const mine = (c) => c?.fileId === id0 || c?.file?.name === name;
    const seen = listWaiter(env, name, (f) => f !== null);
    const seenChg = chg && changesWaiter(env, chg, (c) => mine(c) && c.removed !== true && c.file != null, mine);
    await waitAll(env, [seen, seenChg]);
    if (seen.ok) {
      out.push(`만든 파일이 목록에 보이기까지 ${sec(seen.waited)}(${seen.tries}번째 목록), 만들기 응답과 `
        + `version ${seen.file.version === v0 ? "같음" : `다름(${seen.file.version})`}, `
        + `md5 ${seen.file.md5Checksum === made.body.md5Checksum ? "같음" : "다름"}`);
    } else {
      out.push(`만든 파일이 ${sec(WAIT_MS)} 안에 목록에 보이지 않음(http:${seen.status})`);
    }
    /**
     * 변경 목록 기다리기의 결과 줄. 400, 403이면 적고 이 뒤의 변경 목록은 재지 않는다.
     * @param {ReturnType<typeof changesWaiter> | null} w
     * @param {string} what  「만든 파일이」
     * @param {(c: any) => string} found  찾은 변경에서 적을 것
     * @param {(last: any) => string} missed  찾지 못했을 때 마지막으로 본 이 파일의 변경에서 적을 것
     */
    const changesLine = (w, what, found, missed) => {
      if (!w) return;
      if (w.refused) {
        out.push(`변경 목록 ${refusedText(w)}, 이 뒤의 변경 목록은 재지 않음`);
        chg = null;
      } else if (w.ok) {
        out.push(`${what} 변경 목록에 보이기까지 ${sec(w.waited)}(${w.tries}번째 변경 목록), ${found(w.change)}, 본문 ${w.bytes}B${pagesText(w)}`);
      } else {
        out.push(`${what} ${sec(WAIT_MS)} 안에 변경 목록에 보이지 않음(http:${w.status}${missed(w.last)})`);
      }
    };
    changesLine(seenChg, "만든 파일이",
      (c) => `md5:${c.file?.md5Checksum ? "있음" : "없음"} version:${c.file?.version !== undefined ? "있음" : "없음"}`,
      () => "");

    // 5. 고치기: version이 얼마나 오르고, md5와 modifiedTime이 바뀌는가.
    step("시험 파일 고치기");
    const upd = await call(env, `${UPLOAD}/files/${fileId}?uploadType=media&fields=${FILE_FIELDS}`,
      { method: "PATCH", headers: { "Content-Type": "application/json" }, body: payload(1024, 1) });
    const v1 = upd.body?.version;
    const mt1 = Date.parse(upd.body?.modifiedTime);
    out.push(`고치기 http:${upd.status} ${upd.ms}ms 응답 필드:${keysOf(upd.body)} version:${v0 ?? "?"}→${v1 ?? "없음"} `
      + `md5:${upd.body?.md5Checksum ? (upd.body.md5Checksum === made.body.md5Checksum ? "그대로" : "바뀜") : "없음"} `
      + `modifiedTime:${Number.isNaN(mt0) || Number.isNaN(mt1) ? "읽을 수 없음" : signed(mt1 - mt0)}`);

    // 6. 고친 내용이 목록과 변경 목록에 보이기까지.
    if (upd.status === 200 && v1 !== undefined) {
      step("고친 내용이 목록에 보이기 기다리기");
      const fresh = listWaiter(env, name, (f) => f?.version === v1);
      const freshChg = chg && changesWaiter(env, chg, (c) => mine(c) && c.file?.version === v1, mine);
      await waitAll(env, [fresh, freshChg]);
      out.push(fresh.ok
        ? `고친 version이 목록에 보이기까지 ${sec(fresh.waited)}(${fresh.tries}번째 목록), `
          + `md5 ${fresh.file.md5Checksum === upd.body.md5Checksum ? "같음" : "다름"}`
        : `고친 version이 ${sec(WAIT_MS)} 안에 목록에 보이지 않음(목록 version:${fresh.file?.version ?? "?"})`);
      changesLine(freshChg, "고친 version이",
        (c) => `md5 ${c.file?.md5Checksum === upd.body.md5Checksum ? "같음" : "다름"}`,
        (last) => `, 변경 목록 version:${last?.file?.version ?? "?"}`);
    }

    // 7. 크기마다 올리는 시간. 크기를 번갈아 UPLOAD_ROUNDS번 잰다.
    /** @type {Map<number, string[]>} */
    const times = new Map(UPLOAD_SIZES.map((s) => [s, []]));
    let vLast = v1;
    let n = 2;
    const total = UPLOAD_SIZES.length * UPLOAD_ROUNDS;
    for (let round = 0; round < UPLOAD_ROUNDS; round++) {
      for (const size of UPLOAD_SIZES) {
        step(`올리는 시간 재기 ${n - 1}/${total}`);
        const r = await call(env, `${UPLOAD}/files/${fileId}?uploadType=media&fields=version`,
          { method: "PATCH", headers: { "Content-Type": "application/json" }, body: payload(size, n++) });
        /** @type {string[]} */ (times.get(size)).push(r.status === 200 ? `${r.ms}ms` : `http:${r.status}`);
        if (r.status === 200 && r.body?.version !== undefined) vLast = r.body.version;
      }
    }
    for (const [size, list] of times) out.push(`올리기 ${size / 1024}KB: ${list.join(", ")}`);
    out.push(`올리기 ${total}번 뒤 version:${v1 ?? "?"}→${vLast ?? "?"}`);

    // 7a. 같은 내용 다시 올리기: 바이트가 같은 내용을 다시 올리면 version, md5Checksum, modifiedTime이 바뀌는가(4단계 계획 PR #966
    // 「먼저 확인할 것」). 4단계는 기기 정보 파일의 modifiedTime으로 90일 동안 쓰지 않은 기기를 가리는데, 그 파일은 날마다 같은 내용으로
    // 다시 쓴다. 동기화가 파일을 고치는 요청(`transport.js uploadFile`)과 같은 요청을 쓴다.
    step("같은 내용 다시 올리기");
    const same = payload(1024, n++);
    const upload = () => call(env, `${UPLOAD}/files/${fileId}?uploadType=media&fields=${FILE_FIELDS}`,
      { method: "PATCH", headers: { "Content-Type": "application/json" }, body: same });
    const sa = await upload();
    if (sa.status !== 200) {
      out.push(`같은 내용 올리기(첫 번째) http:${sa.status} ${sa.ms}ms, 다시 올리기는 재지 않음`);
    } else {
      await env.sleep(SAME_WAIT_MS);
      const sb = await upload();
      const va = sa.body?.version;
      const vb = sb.body?.version;
      const mta = Date.parse(sa.body?.modifiedTime);
      const mtb = Date.parse(sb.body?.modifiedTime);
      out.push(`같은 내용 다시 올리기 http:${sb.status} ${sb.ms}ms version:${va ?? "없음"}→${vb ?? "없음"} `
        + `md5:${sa.body?.md5Checksum && sb.body?.md5Checksum ? (sa.body.md5Checksum === sb.body.md5Checksum ? "그대로" : "바뀜") : "없음"} `
        + `modifiedTime:${Number.isNaN(mta) || Number.isNaN(mtb) ? "읽을 수 없음" : signed(mtb - mta)}`);
      if (sb.status === 200 && vb !== undefined) {
        // 정리하는 기기는 목록의 modifiedTime을 읽는다. 목록에 두 번째 응답의 version이 보이기를 기다린다. version이 그대로여도 기다린다:
        // 첫 번째 올리기는 내용을 바꿨으므로, 목록이 늦으면 그 앞의 version과 modifiedTime이 보인다.
        // version이 그대로면 변경 목록은 기다리지 않는다: 이 파일의 변경은 첫 번째 올리기의 것과 같은 version을 담아 둘을 구별할 수 없다.
        step("다시 올린 뒤 목록 읽기");
        const moved = vb !== va;
        const back = listWaiter(env, name, (f) => f?.version === vb);
        const backChg = moved && chg ? changesWaiter(env, chg, (c) => mine(c) && c.file?.version === vb, mine) : null;
        await waitAll(env, [back, backChg]);
        if (back.ok) {
          const mtl = Date.parse(back.file.modifiedTime);
          out.push(`같은 내용을 다시 올린 뒤 목록 ${sec(back.waited)}(${back.tries}번째 목록) `
            + `modifiedTime-첫 응답:${Number.isNaN(mta) || Number.isNaN(mtl) ? "읽을 수 없음" : signed(mtl - mta)}, `
            + `두 번째 응답과 version ${back.file.version === vb ? "같음" : `다름(${back.file.version ?? "없음"})`}, `
            + `md5 ${back.file.md5Checksum && sb.body.md5Checksum ? (back.file.md5Checksum === sb.body.md5Checksum ? "같음" : "다름") : "없음"}`);
        } else {
          out.push(`다시 올린 version이 ${sec(WAIT_MS)} 안에 목록에 보이지 않음(http:${back.status}, 목록 version:${back.file?.version ?? "?"})`);
        }
        if (moved) {
          changesLine(backChg, "다시 올린 version이",
            (c) => `md5 ${c.file?.md5Checksum === sb.body.md5Checksum ? "같음" : "다름"}`,
            (last) => `, 변경 목록 version:${last?.file?.version ?? "?"}`);
        } else if (chg) {
          out.push("다시 올린 내용은 version이 그대로라 변경 목록에서 기다리지 않음");
        }
      } else if (sb.status === 200) {
        out.push("다시 올린 응답에 version이 없어 목록은 읽지 않음");
      }
    }

    // 8. 지우기와, 지운 파일이 목록에서 사라지기까지.
    step("시험 파일 지우기");
    const del = await call(env, `${DRIVE}/files/${fileId}`, { method: "DELETE" });
    deleted = del.status === 204 || del.status === 200 || del.status === 404;
    out.push(`지우기 http:${del.status} ${del.ms}ms`);
    if (deleted) {
      step("지운 파일이 목록에서 사라지기 기다리기");
      const gone = listWaiter(env, name, (f) => f === null);
      // A deleted file's change is expected to say `removed: true`; one that keeps `file` but drops the version is taken too,
      // and the line writes down what it carried.
      const goneChg = chg && changesWaiter(env, chg,
        (c) => mine(c) && (c.removed === true || c.file == null || c.file.version === undefined), mine);
      await waitAll(env, [gone, goneChg]);
      out.push(gone.ok
        ? `지운 파일이 목록에서 사라지기까지 ${sec(gone.waited)}(${gone.tries}번째 목록)`
        : `지운 파일이 ${sec(WAIT_MS)} 뒤에도 목록에 보임`);
      /** @param {any} c */
      const what = (c) => `removed:${c?.removed ?? "없음"} file:${c?.file ? `있음(필드:${keysOf(c.file)})` : "없음"}`;
      changesLine(goneChg, "지운 파일이", what, (last) => last ? `, 마지막 변경 ${what(last)}` : "");
    }

    // 9. 다 지운 뒤 바뀐 것이 없을 때의 변경 목록.
    if (chg) {
      step("변경 목록");
      const end = await readChanges(env, chg.token);
      out.push(end.status === 200
        ? `변경 목록(마지막, 바뀐 것 없음) http:200 ${end.ms}ms 변경 ${end.changes.length}개 본문 ${end.bytes}B${pagesText(end)}`
        : `변경 목록(마지막) ${refusedText(end)} ${end.ms}ms`);
    }
  } catch (e) {
    out.push(e instanceof Expired
      ? "멈춤: http:401 로그인이 만료됨. 앱을 다시 열고 누른다"
      : `멈춤: ${e instanceof Error ? e.name : "오류"}`);
  } finally {
    // 중간에 멈췄으면 만든 시험 파일을 지운다. 지우지 못하면 다음 확인이 이름으로 찾아 지운다.
    if (fileId && !deleted) {
      try {
        const r = await call(env, `${DRIVE}/files/${fileId}`, { method: "DELETE" });
        out.push(`시험 파일 지움 http:${r.status}`);
      } catch {
        out.push("시험 파일을 지우지 못함. 다음 확인이 지운다");
      }
    }
  }
  return finish();
}

/**
 * Deletes the scratch DB. Safe: CHECK_DB is this check's own DB, never `bible-user-data`; nothing else in the app deletes
 * a DB. `blocked` (another tab holds a connection) is reported, not waited out: the delete goes on once that closes.
 * @param {DbCheckEnv["indexedDB"]} factory
 * @returns {Promise<"deleted" | "blocked">}
 */
function deleteCheckDb(factory) {
  return new Promise((resolve, reject) => {
    const req = factory.deleteDatabase(CHECK_DB);
    req.onsuccess = () => resolve("deleted");
    req.onerror = () => reject(req.error);
    req.onblocked = () => resolve("blocked");
  });
}

/**
 * 사용자 자료 DB를 읽는 시간(5단계 계획 「먼저 확인할 것」 1). 건 수마다 시험 DB를 새로 만들어 옛 형식의 건을 한 트랜잭션으로 넣고,
 * `readingLog.snapshot`과 같은 코드를 DB_ROUNDS번 잰다. 회마다 옛 필드로 시험 DB와 같은 N건을 넘긴다. 업데이트한 기기는 5단계 전의
 * 건이 옛 필드에 그대로 있어 사이클마다 그 전부를 넘기기 때문이다. 첫 번째는 DB 식별자를 만들고 옛 필드에만 있는 건 DB_LEGACY개를
 * 더 넣는다. 잰 뒤의 snapshot으로 식별자와 넣은 건이 저장되었는지 본다. 끝나면(멈춰도) 시험 DB를 지운다.
 * @param {DbCheckEnv} env
 * @returns {Promise<{ results: DbResult[], deleted: boolean, lines: string[] }>}
 */
export async function runDbCheck(env) {
  const sizes = env.sizes ?? DB_SIZES;
  const judgeAt = env.judgeAt ?? DB_JUDGE_AT;
  const spec = { ...env.readingLog.USER_DATA_DB, name: CHECK_DB };
  /** @type {DbResult[]} */
  const results = [];
  /** @type {string[]} */
  const lines = [];
  try {
    for (const n of sizes) {
      env.progress?.(`DB 읽기 ${n}건`);
      // A fresh DB for each size, a previous check's leftover included.
      await deleteCheckDb(env.indexedDB);
      // Old-format entries [t, book, chapter, d] with distinct times (seconds, ten digits as in 2001-2286).
      const base = 1_700_000_000;
      const stored = Array.from({ length: n }, (_, i) => [base + i * 60, "gen", (i % 50) + 1, 0]);
      await env.idb.withStore(spec, "reading-log", "readwrite", async (store) => {
        for (const entry of stored) store.put(entry, JSON.stringify(entry));
      });
      // The old field of a device updated to stage 5 still holds every entry it had (the field is never emptied), and the
      // cycle hands all of it to snapshot each time: time that work too. Round 0 also carries DB_LEGACY entries the DB lacks.
      const fresh = Array.from({ length: DB_LEGACY }, (_, i) => [base + (n + i) * 60, "exo", i + 1, 0]);
      /** @type {number[]} */
      const ms = [];
      /** @type {string[]} */
      const ids = [];
      for (let r = 0; r < DB_ROUNDS; r++) {
        const t = env.now();
        const snap = await env.readingLog._snapshotIn(spec, r === 0 ? [...stored, ...fresh] : stored);
        ms.push(Math.round(env.now() - t));
        ids.push(snap.id);
      }
      const after = await env.readingLog._snapshotIn(spec, []);
      const count = after.entries.length;
      const kept = ids.every((id) => id === after.id) && count === n + DB_LEGACY;
      results.push({ n, ms, id: after.id, kept, count });
      lines.push(`DB 읽기 ${n}건: ${ms.map((x) => `${x}ms`).join(", ")} 저장 확인:${kept ? "예" : `아니오(건 ${count}개)`}`);
    }
  } catch (e) {
    lines.push(`DB 읽기 멈춤: ${e instanceof Error || e instanceof DOMException ? e.name : "오류"}`);
  }
  const judged = results.find((x) => x.n === judgeAt);
  if (judged) {
    const max = Math.max(...judged.ms);
    lines.push(`DB 읽기 판단: ${judgeAt}건 가장 긴 시간 ${max}ms, ${max <= DB_LIMIT_MS
      ? `${DB_LIMIT_MS}ms 안이라 그대로 둠`
      : `${DB_LIMIT_MS}ms 넘음, 키 범위로 읽기 필요`}`);
  } else {
    lines.push(`DB 읽기 판단: ${judgeAt}건을 재지 못함`);
  }
  let deleted = false;
  try {
    const how = await deleteCheckDb(env.indexedDB);
    deleted = how === "deleted";
    lines.push(deleted ? "시험 DB 지움" : "시험 DB 지우기 대기(다른 탭이 열고 있음)");
  } catch (e) {
    lines.push(`시험 DB를 지우지 못함: ${e instanceof Error || e instanceof DOMException ? e.name : "오류"}`);
  }
  return { results, deleted, lines };
}
