// @ts-check
"use strict";

// 드라이브 확인(설계 `docs/design/drive-sync-redesign.md` 「구현 전에 확인할 것」, 계획 `drive-sync-redesign-plan.md` 「다음 단계」).
// dev 호스트의 설정 「디버그 모드」에서 「드라이브 확인」의 「시작」을 누르면, 로그인한 계정의 appDataFolder에 시험 파일 하나를 만들어 고치고
// 지우며 재설계가 기대는 드라이브의 동작을 잰다: `userinfo`의 `sub`, 목록과 올리기 응답의 `md5Checksum`과 `version`, 서버가 매기는
// `modifiedTime`, 만든 파일과 고친 내용이 목록에 보이기까지의 시간, 16KB, 70KB, 300KB를 올리는 시간. 결과는 진단 정보의 한 절이
// 되어 「보내기」로 받는다(settings-ui.js, diagnostics.js). 동기화 파일(dev-sync.json)은 목록에서 읽기만 한다.
// 결과에는 계정의 값(이메일, `sub`), 토큰, 파일 식별자를 적지 않는다(ADR-077 §5). `sub`은 있는지와 형식만 적는다.
// Leaf module: no imports, nothing runs at load; the token, fetch and the clock come in as arguments.

/** 시험 파일의 이름 앞부분. 동기화 파일과 겹치지 않고, 앞선 확인이 남긴 파일을 이 이름으로 찾아 지운다. */
export const CHECK_PREFIX = "dev-check-";

/** 올리는 시간을 재는 크기(바이트). 설계의 변경분 파일 기준(16KB)과 그 위의 두 크기다. */
export const UPLOAD_SIZES = [16 * 1024, 70 * 1024, 300 * 1024];

/** 크기마다 몇 번 재는지. 크기를 번갈아 재어 망의 흔들림이 한 크기에 몰리지 않게 한다. */
export const UPLOAD_ROUNDS = 2;

/** 목록에 보이기(또는 사라지기)를 기다리는 가장 긴 시간과, 그동안 목록을 다시 읽는 간격(ms). */
export const WAIT_MS = 30_000;
export const POLL_MS = 500;

/** 이보다 오래전에 고친 시험 파일만 남은 것으로 보고 지운다(ms). 한 번의 확인이 걸리는 시간보다 넉넉히 길다. */
export const LEFTOVER_MS = 30 * 60_000;

const DRIVE = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";
const USERINFO = "https://www.googleapis.com/oauth2/v3/userinfo";
const FILE_FIELDS = "id,name,md5Checksum,version,modifiedTime,size";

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
 */

/**
 * @typedef {{ status: number, ms: number, body: any }} CallResult
 *   status 0은 연결 실패이거나 응답의 본문을 읽지 못한 것이다.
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
 * 응답에 있는 칸의 이름(값은 적지 않는다).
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
    return { status: 0, ms: env.now() - started, body: null };
  }
  if (res.status === 401 && stopOn401) throw new Expired();
  let body = null;
  if (res.status !== 204) {
    try { body = await res.json(); } catch { /* no JSON body */ }
  }
  return { status: res.status, ms: env.now() - started, body };
}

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
 * `done`이 참이 될 때까지 목록을 다시 읽는다(`WAIT_MS`까지, `POLL_MS` 간격).
 * @param {CheckEnv} env
 * @param {string} name
 * @param {(file: any) => boolean} done  목록에서 찾은 파일(없으면 null)을 받는다
 * @returns {Promise<{ ok: boolean, waited: number, tries: number, file: any, status: number }>}
 */
async function waitList(env, name, done) {
  const started = env.now();
  for (let tries = 1; ; tries++) {
    const { status, file, listed } = await listByName(env, name);
    const waited = env.now() - started;
    if (listed && done(file)) return { ok: true, waited, tries, file, status };
    if (waited >= WAIT_MS) return { ok: false, waited, tries, file, status };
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
  // Every way out, an early stop included, ends with the same closing line.
  const finish = () => {
    out.push(`끝 ${clock(env.now())}(걸린 시간 ${sec(env.now() - t0)})`);
    return out.join("\n");
  };
  /** @type {string | null} */
  let fileId = null;
  let deleted = false;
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
    out.push(`계정 정보 http:${ui.status} ${ui.ms}ms sub:${subText} 칸:${keysOf(ui.body)}`);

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
    out.push(`만들기 http:200 ${made.ms}ms 응답 칸:${keysOf(made.body)} version:${v0 ?? "없음"} `
      + `md5:${made.body.md5Checksum ? "있음" : "없음"} modifiedTime-기기시각:${Number.isNaN(mt0) ? "읽을 수 없음" : signed(mt0 - madeAt)}`);

    // 4. 방금 만든 파일이 목록에 보이기까지.
    step("목록에 보이기 기다리기");
    const seen = await waitList(env, name, (f) => f !== null);
    if (seen.ok) {
      out.push(`만든 파일이 목록에 보이기까지 ${sec(seen.waited)}(${seen.tries}번째 목록), 만들기 응답과 `
        + `version ${seen.file.version === v0 ? "같음" : `다름(${seen.file.version})`}, `
        + `md5 ${seen.file.md5Checksum === made.body.md5Checksum ? "같음" : "다름"}`);
    } else {
      out.push(`만든 파일이 ${sec(WAIT_MS)} 안에 목록에 보이지 않음(http:${seen.status})`);
    }

    // 5. 고치기: version이 얼마나 오르고, md5와 modifiedTime이 바뀌는가.
    step("시험 파일 고치기");
    const upd = await call(env, `${UPLOAD}/files/${fileId}?uploadType=media&fields=${FILE_FIELDS}`,
      { method: "PATCH", headers: { "Content-Type": "application/json" }, body: payload(1024, 1) });
    const v1 = upd.body?.version;
    const mt1 = Date.parse(upd.body?.modifiedTime);
    out.push(`고치기 http:${upd.status} ${upd.ms}ms 응답 칸:${keysOf(upd.body)} version:${v0 ?? "?"}→${v1 ?? "없음"} `
      + `md5:${upd.body?.md5Checksum ? (upd.body.md5Checksum === made.body.md5Checksum ? "그대로" : "바뀜") : "없음"} `
      + `modifiedTime:${Number.isNaN(mt0) || Number.isNaN(mt1) ? "읽을 수 없음" : signed(mt1 - mt0)}`);

    // 6. 고친 내용이 목록에 보이기까지.
    if (upd.status === 200 && v1 !== undefined) {
      step("고친 내용이 목록에 보이기 기다리기");
      const fresh = await waitList(env, name, (f) => f?.version === v1);
      out.push(fresh.ok
        ? `고친 version이 목록에 보이기까지 ${sec(fresh.waited)}(${fresh.tries}번째 목록), `
          + `md5 ${fresh.file.md5Checksum === upd.body.md5Checksum ? "같음" : "다름"}`
        : `고친 version이 ${sec(WAIT_MS)} 안에 목록에 보이지 않음(목록 version:${fresh.file?.version ?? "?"})`);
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

    // 8. 지우기와, 지운 파일이 목록에서 사라지기까지.
    step("시험 파일 지우기");
    const del = await call(env, `${DRIVE}/files/${fileId}`, { method: "DELETE" });
    deleted = del.status === 204 || del.status === 200 || del.status === 404;
    out.push(`지우기 http:${del.status} ${del.ms}ms`);
    if (deleted) {
      step("지운 파일이 목록에서 사라지기 기다리기");
      const gone = await waitList(env, name, (f) => f === null);
      out.push(gone.ok
        ? `지운 파일이 목록에서 사라지기까지 ${sec(gone.waited)}(${gone.tries}번째 목록)`
        : `지운 파일이 ${sec(WAIT_MS)} 뒤에도 목록에 보임`);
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
