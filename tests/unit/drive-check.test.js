// ── Unit tests for js/app/drive-check.js ────────────────────────────────────
// Run with: node --test tests/unit/drive-check.test.js
//
// dev 호스트의 「드라이브 확인」(드라이브 동기화 재설계 「구현 전에 확인할 것」). The module is a leaf ES module that touches nothing at
// load, so it is imported as is; Drive is a fake behind `fetch` whose list can lag behind a create or an update, and the clock
// is fake (a request takes 100 ms, `sleep` moves the clock without waiting).
//
// Coverage:
//   - 처음부터 끝까지: sub의 형식, 목록의 md5Checksum과 version, 만들기와 고치기 응답의 필드, 목록에 보이기까지의 시간, 크기마다 올리는
//     시간(정확한 바이트 수), 지우기와 사라지기. 결과에 계정의 값, 토큰, 파일 식별자가 없다. 시험 파일이 남지 않는다
//   - 앞선 확인이 남긴 시험 파일만 지우고 동기화 파일은 건드리지 않는다. 최근에 고친 시험 파일은 다른 확인의 것일 수 있어 남긴다
//   - 목록이 늦게 보이면 그 시간을, WAIT_MS를 넘으면 보이지 않았다고 적고 이어 간다
//   - 401이면 멈추고, 만든 시험 파일은 지우려 한다. 목록을 읽지 못하면 파일을 만들지 않고 멈춘다
//   - 동기화가 받는 파일 메타데이터로 읽은 목록과 세 가지만 받은 목록의 본문 바이트 수, 변경 목록의 시작 페이지 토큰(필드 이름만)과 바뀐 것이 없을 때의
//     응답, 만들고 고치고 지운 것이 변경 목록에 보이기까지의 시간과 본문 크기. 결과에 페이지 토큰의 값이 없다
//   - 변경 목록이 403이나 400이면 상태와 까닭을 적고 변경 목록 없이 이어 가며, 시험 파일을 지운다(시작 페이지 토큰, 처음, 중간).
//     처음 읽기의 503은 거절이 아니라 적고 기다리는 동안 다시 읽는다
//   - 변경 목록이 WAIT_MS를 넘어 보이지 않으면 그렇게 적고 이어 간다
//   - 변경 목록을 한 번 읽을 때 nextPageToken을 따라가고, 다음 읽기는 newStartPageToken부터다
//   - 같은 내용을 다시 올리면: 드라이브가 version을 올리고 modifiedTime을 옮기는 경우와 셋 다 그대로 두는 경우를 적는다.
//     두 번 올린 본문은 바이트가 같고, 그 사이에 SAME_WAIT_MS를 쉰다
//   - payload: 정확히 그 바이트 수의 JSON
//   - runDbCheck: 시험 DB(bible-check-idb)에 건 N개를 넣고 snapshot과 같은 코드(_snapshotIn)의 시간을 세 번씩 잰다. 첫 번째는 식별자를
//     만들고 옛 필드의 건을 넣으며, 그 뒤의 snapshot이 같은 식별자와 모든 건을 돌려주는지 본다. 사용자 자료 DB는 건드리지 않고, 시험 DB는
//     지운다. 10,000건(여기서는 judgeAt)의 가장 긴 시간이 DB_LIMIT_MS 안인지 판단한다. runDriveCheck는 끝 줄 앞에 그 결과를 적는다

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const { runDriveCheck, runDbCheck, payload, CHECK_PREFIX, UPLOAD_SIZES, UPLOAD_ROUNDS, WAIT_MS, LEFTOVER_MS, SAME_WAIT_MS, CHECK_DB, DB_SIZES, DB_ROUNDS, DB_JUDGE_AT, DB_LIMIT_MS } = await import("../../js/app/drive-check.js");
const { loadReadingLog } = await import("./harness.js");

const TOKEN = "ya29.fake-token-value";
const SUB = "112233445566778899001";
const EMAIL = "someone@example.com";

/**
 * A fake appDataFolder. `createLag` / `updateLag`: ms before a create / an update shows in a list. `fail(req)` may answer a
 * request with a status (or "throw") before Drive does. Every create, update and delete is also a change: `changeLag` is the
 * ms before it shows in the change list, which shows changes in order (a late one holds back those after it), at most
 * `changePageSize` a page. Page tokens are `tok-<index>`, so the report can be searched for them. `sameBytes`: what an update
 * with the bytes the file already holds does: "bump" stores a new version like any update, "keep" changes nothing (same
 * version, md5Checksum and modifiedTime, no change) and answers with the file as it was.
 * @param {{ createLag?: number, updateLag?: number, changeLag?: number, changePageSize?: number, sameBytes?: "bump" | "keep", fail?: (req: { method: string, url: URL, n: number, body?: string }) => number | "throw" | undefined | { status: number, body: any }, files?: any[] }} [opts]
 */
function fakeDrive({ createLag = 0, updateLag = 0, changeLag = 0, changePageSize = 100, sameBytes = "bump", fail, files = [] } = {}) {
  let t = Date.UTC(2026, 11, 14, 12, 0, 0);
  let seq = 0;
  let n = 0;
  /** @type {Map<string, { name: string, history: { at: number, version: string, md5: string, size: number }[], deletedAt?: number }>} */
  const store = new Map();
  /** @type {{ at: number, id: string, removed: boolean, version?: string, md5?: string }[]} */
  const changeLog = [];
  /** How many changes the change list shows now: in order, up to the first still lagging. */
  const shownChanges = () => {
    const i = changeLog.findIndex((c) => t < c.at + changeLag);
    return i === -1 ? changeLog.length : i;
  };
  const tokenAt = (/** @type {string | null} */ s) => {
    const m = s?.match(/^tok-(\d+)$/);
    return m ? Number(m[1]) : NaN;
  };
  for (const f of files) store.set(f.id, { name: f.name, history: [{ at: f.at ?? -Infinity, version: f.version, md5: f.md5, size: f.size }] });
  /** @type {{ method: string, url: string, bytes?: number, body?: string, auth: string }[]} */
  const requests = [];
  const md5 = (/** @type {string} */ s) => createHash("md5").update(s).digest("hex");
  const meta = (/** @type {string} */ id, /** @type {any} */ h) => ({
    id, name: store.get(id)?.name, md5Checksum: h.md5, version: h.version, size: String(h.size),
    modifiedTime: new Date(h.at === -Infinity ? t - 86_400_000 : h.at).toISOString(),
  });
  /** What a list shows now: the latest entry old enough, for files not yet seen deleted. */
  const listed = () => {
    const out = [];
    for (const [id, f] of store) {
      if (f.deletedAt !== undefined && t >= f.deletedAt) continue;
      const shown = f.history.filter((h, i) => t >= h.at + (i === 0 ? createLag : updateLag));
      if (shown.length) out.push(meta(id, shown[shown.length - 1]));
    }
    return out;
  };
  const json = (/** @type {number} */ status, /** @type {any} */ body) =>
    new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

  /** @type {typeof fetch} */
  const fetchFn = async (input, init = {}) => {
    const url = new URL(String(input));
    const method = init.method ?? "GET";
    const headers = /** @type {Record<string, string>} */ (init.headers ?? {});
    let bytes;
    if (typeof init.body === "string") bytes = Buffer.byteLength(init.body);
    requests.push({ method, url: url.href, bytes, body: typeof init.body === "string" ? init.body : undefined, auth: headers.Authorization });
    t += 100;
    n++;
    const failed = fail?.({ method, url, n, body: typeof init.body === "string" ? init.body : undefined });
    if (failed === "throw") throw new TypeError("Failed to fetch");
    // Headers arrived, then the connection dropped while the body was read.
    if (failed === "cut") return /** @type {any} */ ({ status: 200, text: async () => { throw new TypeError("network error"); } });
    if (typeof failed === "object") return json(failed.status, failed.body);
    if (failed) return json(failed, { error: { code: failed } });

    if (url.pathname === "/oauth2/v3/userinfo") return json(200, { sub: SUB, email: EMAIL, email_verified: true, picture: "https://x" });
    if (url.pathname === "/drive/v3/changes/startPageToken" && method === "GET") {
      return json(200, { kind: "drive#startPageToken", startPageToken: `tok-${shownChanges()}` });
    }
    if (url.pathname === "/drive/v3/changes" && method === "GET") {
      const from = tokenAt(url.searchParams.get("pageToken"));
      if (Number.isNaN(from) || url.searchParams.get("spaces") !== "appDataFolder") return json(400, { error: { code: 400 } });
      const shown = shownChanges();
      const end = Math.min(shown, from + changePageSize);
      const changes = changeLog.slice(from, end).map((c) => ({
        fileId: c.id, removed: c.removed, time: new Date(c.at).toISOString(),
        ...(c.removed ? {} : { file: { name: store.get(c.id)?.name, md5Checksum: c.md5, version: c.version } }),
      }));
      return json(200, end < shown ? { nextPageToken: `tok-${end}`, changes } : { newStartPageToken: `tok-${shown}`, changes });
    }
    if (url.pathname === "/drive/v3/files" && method === "GET") {
      const q = url.searchParams.get("q");
      const name = q?.match(/^name='(.*)'$/)?.[1];
      // Only the fields asked for in `files(...)`, so listings with fewer fields are smaller.
      const want = url.searchParams.get("fields")?.match(/files\(([^)]*)\)/)?.[1].split(",");
      const pick = (/** @type {any} */ f) => want ? Object.fromEntries(Object.entries(f).filter(([k]) => want.includes(k))) : f;
      return json(200, { files: listed().filter((f) => name === undefined || f.name === name).map(pick) });
    }
    if (url.pathname === "/upload/drive/v3/files" && method === "POST") {
      const form = /** @type {FormData} */ (init.body);
      const m = JSON.parse(await /** @type {Blob} */ (form.get("metadata")).text());
      const content = await /** @type {Blob} */ (form.get("file")).text();
      const id = `file-id-${++seq}`;
      store.set(id, { name: m.name, history: [{ at: t, version: "1", md5: md5(content), size: content.length }] });
      changeLog.push({ at: t, id, removed: false, version: "1", md5: md5(content) });
      return json(200, meta(id, store.get(id)?.history[0]));
    }
    const upd = url.pathname.match(/^\/upload\/drive\/v3\/files\/(.+)$/);
    if (upd && method === "PATCH") {
      const f = store.get(upd[1]);
      if (!f) return json(404, {});
      const last = f.history[f.history.length - 1];
      const sum = md5(String(init.body));
      const keep = sameBytes === "keep" && sum === last.md5;
      const h = keep ? last : { at: t, version: String(Number(last.version) + 1), md5: sum, size: Number(bytes) };
      if (!keep) {
        f.history.push(h);
        changeLog.push({ at: t, id: upd[1], removed: false, version: h.version, md5: h.md5 });
      }
      const all = meta(upd[1], h);
      const fields = url.searchParams.get("fields")?.split(",") ?? ["id"];
      return json(200, Object.fromEntries(Object.entries(all).filter(([k]) => fields.includes(k))));
    }
    const del = url.pathname.match(/^\/drive\/v3\/files\/(.+)$/);
    if (del && method === "DELETE") {
      const f = store.get(del[1]);
      if (!f || f.deletedAt !== undefined) return json(404, {});
      f.deletedAt = t + createLag;
      changeLog.push({ at: t, id: del[1], removed: true });
      return new Response(null, { status: 204 });
    }
    return json(400, {});
  };

  return {
    requests,
    /** Files Drive still holds (deleted ones gone). */
    remaining: () => [...store].filter(([, f]) => f.deletedAt === undefined).map(([id, f]) => ({ id, name: f.name })),
    env: (/** @type {Partial<import("../../js/app/drive-check.js").CheckEnv>} */ extra = {}) => ({
      token: TOKEN,
      fetch: fetchFn,
      now: () => t,
      sleep: async (/** @type {number} */ ms) => { t += ms; },
      id: "abc123",
      ...extra,
    }),
  };
}

const SYNC_FILE = { id: "sync-file-0123456789", name: "dev-sync.json", version: "57", md5: "d41d8cd98f00b204e9800998ecf8427e", size: 5123 };

test("runDriveCheck: 처음부터 끝까지 재고, 시험 파일을 남기지 않는다", async () => {
  const drive = fakeDrive({ createLag: 1200, updateLag: 600, changeLag: 700, files: [SYNC_FILE] });
  const steps = [];
  const report = await runDriveCheck(drive.env({ net: "4g", progress: (s) => steps.push(s) }));
  const lines = report.split("\n");

  assert.match(lines[0], /^시작 \d\d:\d\d:\d\d, 망 4g$/);
  assert.match(report, /^계정 정보 http:200 \d+ms sub:있음\(숫자 21자\) 필드:email,email_verified,picture,sub$/m);
  assert.match(report, /^목록 http:200 \d+ms 파일 1개$/m);
  assert.ok(lines.includes("- dev-sync.json 5123B md5:있음 version:57 modifiedTime:2026-12-13T12:00:00.200Z"), report);
  // The listing the sync cycle makes, then the same with three fields: the body sizes are the fake's JSON, byte for byte.
  const syncBody = JSON.stringify({ files: [{ id: SYNC_FILE.id, name: "dev-sync.json", md5Checksum: SYNC_FILE.md5, version: "57", modifiedTime: "2026-12-13T12:00:00.200Z" }] });
  const slimBody = JSON.stringify({ files: [{ id: SYNC_FILE.id, name: "dev-sync.json", md5Checksum: SYNC_FILE.md5 }] });
  assert.ok(lines.includes(`동기화 목록 http:200 100ms 파일 1개 본문 ${Buffer.byteLength(syncBody)}B`), report);
  assert.ok(lines.includes(`동기화 목록(id,name,md5Checksum만) http:200 100ms 본문 ${Buffer.byteLength(slimBody)}B`), report);
  const listUrl = drive.requests.find((r) => r.url.includes("pageSize=1000"))?.url ?? "";
  // The fields are the sync's own (`transport.js _LIST_FIELDS`), so a change there does not leave the check measuring another list.
  const syncFields = readFileSync(new URL("../../js/sync/transport.js", import.meta.url), "utf8").match(/const _LIST_FIELDS = "([^"]+)";/)?.[1];
  assert.ok(syncFields, "transport.js _LIST_FIELDS");
  assert.equal(new URL(listUrl).searchParams.get("fields"), syncFields);
  // The change list before anything changed: field names only, never the token.
  const quiet = Buffer.byteLength(JSON.stringify({ newStartPageToken: "tok-0", changes: [] }));
  assert.ok(lines.includes("변경 목록 시작 페이지 토큰 http:200 100ms 필드:kind,startPageToken"), report);
  assert.ok(lines.includes(`변경 목록(바뀐 것 없음) http:200 100ms 변경 0개 본문 ${quiet}B`), report);
  assert.match(report, /^만들기 http:200 \d+ms 응답 필드:id,md5Checksum,modifiedTime,name,size,version version:1 md5:있음 modifiedTime-기기시각:\+0\.0s$/m);
  // The list and the change list are polled in turns from the create: a round is a list (100 ms), a change list (100 ms) and
  // 500 ms of sleep. The change shows 0.7 s after the create (second round, 0.9 s), the list 1.2 s after (third, 1.5 s:
  // that round has no change-list request left).
  assert.match(report, /^만든 파일이 목록에 보이기까지 1\.5s\(3번째 목록\), 만들기 응답과 version 같음, md5 같음$/m);
  assert.match(report, /^만든 파일이 변경 목록에 보이기까지 0\.9s\(2번째 변경 목록\), md5:있음 version:있음, 본문 \d+B$/m);
  assert.match(report, /^고치기 http:200 \d+ms 응답 필드:id,md5Checksum,modifiedTime,name,size,version version:1→2 md5:바뀜 modifiedTime:\+\d+\.\ds$/m);
  assert.match(report, /^고친 version이 목록에 보이기까지 0\.8s\(2번째 목록\), md5 같음$/m);
  assert.match(report, /^고친 version이 변경 목록에 보이기까지 0\.9s\(2번째 변경 목록\), md5 같음, 본문 \d+B$/m);
  for (const size of UPLOAD_SIZES) {
    assert.match(report, new RegExp(`^올리기 ${size / 1024}KB: ${Array(UPLOAD_ROUNDS).fill("\\d+ms").join(", ")}$`, "m"));
  }
  assert.match(report, new RegExp(`^올리기 ${UPLOAD_SIZES.length * UPLOAD_ROUNDS}번 뒤 version:2→${2 + UPLOAD_SIZES.length * UPLOAD_ROUNDS}$`, "m"));
  // An identical rewrite: this fake stores it as a new version, 2.1 s later (SAME_WAIT_MS and the request). The list and the
  // change list show it on the second round, as for the update.
  assert.ok(lines.includes("같은 내용 다시 올리기 http:200 100ms version:9→10 md5:그대로 modifiedTime:+2.1s"), report);
  assert.ok(lines.includes("같은 내용을 다시 올린 뒤 목록 0.8s(2번째 목록) modifiedTime-첫 응답:+2.1s, 두 번째 응답과 version 같음, md5 같음"), report);
  assert.match(report, /^다시 올린 version이 변경 목록에 보이기까지 0\.9s\(2번째 변경 목록\), md5 같음, 본문 \d+B$/m);
  assert.match(report, /^지우기 http:204 \d+ms$/m);
  assert.match(report, /^지운 파일이 목록에서 사라지기까지 1\.5s\(3번째 목록\)$/m);
  // The delete's poll also carries the six timed uploads, so its body is bigger.
  assert.match(report, /^지운 파일이 변경 목록에 보이기까지 0\.9s\(2번째 변경 목록\), removed:true file:없음, 본문 \d+B$/m);
  assert.ok(lines.includes(`변경 목록(마지막, 바뀐 것 없음) http:200 100ms 변경 0개 본문 ${Buffer.byteLength(JSON.stringify({ newStartPageToken: "tok-11", changes: [] }))}B`), report);
  // Every change-list request reads only appDataFolder with the fields asked for.
  const changeUrls = drive.requests.filter((r) => new URL(r.url).pathname === "/drive/v3/changes").map((r) => new URL(r.url));
  assert.ok(changeUrls.length >= 7);
  for (const u of changeUrls) {
    assert.equal(u.searchParams.get("spaces"), "appDataFolder");
    assert.equal(u.searchParams.get("fields"), "newStartPageToken,nextPageToken,changes(fileId,removed,time,file(name,md5Checksum,version))");
  }
  assert.match(lines[lines.length - 1], /^끝 \d\d:\d\d:\d\d\(걸린 시간 \d+\.\ds\)$/);

  // The sync file is read, never written; the test file is gone.
  assert.deepEqual(drive.remaining(), [{ id: SYNC_FILE.id, name: "dev-sync.json" }]);
  assert.ok(!drive.requests.some((r) => r.method !== "GET" && r.url.includes(SYNC_FILE.id)));
  // Every request carries the token; uploads are exactly the sizes measured, in turns.
  assert.ok(drive.requests.every((r) => r.auth === `Bearer ${TOKEN}`));
  const timed = drive.requests.filter((r) => r.method === "PATCH" && r.url.endsWith("fields=version")).map((r) => r.bytes);
  assert.deepEqual(timed, [...UPLOAD_SIZES, ...UPLOAD_SIZES]);
  // Nothing that names the account, the token or a file (ADR-077 §5).
  for (const secret of [SUB, EMAIL, TOKEN, SYNC_FILE.id, "file-id-1", "tok-"]) assert.ok(!report.includes(secret), secret);
  assert.ok(report.includes(`${CHECK_PREFIX}abc123.json`) === false, "the test file's name is not needed in the report");
  assert.ok(steps.length > 5 && steps[0] === "계정 정보");
});

test("runDriveCheck: 앞선 확인이 남긴 시험 파일만 지운다", async () => {
  const left = { id: "left-id-1", name: `${CHECK_PREFIX}old.json`, version: "9", md5: "x", size: 10 };
  const drive = fakeDrive({ files: [SYNC_FILE, left] });
  const report = await runDriveCheck(drive.env());
  assert.match(report, /^남은 시험 파일 1개 지움: http:204$/m);
  assert.deepEqual(drive.remaining(), [{ id: SYNC_FILE.id, name: "dev-sync.json" }]);
});

test("runDriveCheck: LEFTOVER_MS 안에 고친 시험 파일은 다른 확인의 것일 수 있어 남긴다", async () => {
  const now = Date.UTC(2026, 11, 14, 12, 0, 0);
  const busy = { id: "busy-id", name: `${CHECK_PREFIX}other.json`, version: "3", md5: "x", size: 10, at: now - LEFTOVER_MS + 60_000 };
  const drive = fakeDrive({ files: [SYNC_FILE, busy] });
  const report = await runDriveCheck(drive.env());
  assert.ok(!report.includes("남은 시험 파일"), report);
  assert.deepEqual(drive.remaining(), [{ id: SYNC_FILE.id, name: "dev-sync.json" }, { id: "busy-id", name: busy.name }]);
});

test("runDriveCheck: 목록이 WAIT_MS를 넘어도 보이지 않으면 그렇게 적고 이어 간다", async () => {
  const drive = fakeDrive({ createLag: WAIT_MS + 5_000, updateLag: WAIT_MS + 5_000 });
  const report = await runDriveCheck(drive.env());
  assert.match(report, /^만든 파일이 30\.0s 안에 목록에 보이지 않음\(http:200\)$/m);
  // By then the create shows, with the version before the update.
  assert.match(report, /^고친 version이 30\.0s 안에 목록에 보이지 않음\(목록 version:1\)$/m);
  assert.match(report, /^지운 파일이 30\.0s 뒤에도 목록에 보임$/m);
  assert.match(report, /^지우기 http:204/m);
  assert.deepEqual(drive.remaining(), []);
});

test("runDriveCheck: 401이면 멈추고, 만든 시험 파일은 지우려 한다", async () => {
  // The token runs out at the first timed upload: the delete that follows is refused too.
  const drive = fakeDrive({ fail: ({ method, url }) => method === "PATCH" && url.search.endsWith("fields=version") ? 401 : undefined });
  let report = await runDriveCheck(drive.env());
  assert.match(report, /^멈춤: http:401 로그인이 만료됨\. 앱을 다시 열고 누른다$/m);
  assert.ok(drive.requests.some((r) => r.method === "DELETE"), "it tried to delete the test file");

  // 401 on every request: userinfo's 401 is written down (it may be the scope), the list's stops the check. Nothing made.
  const first = fakeDrive({ fail: () => 401 });
  report = await runDriveCheck(first.env());
  assert.match(report, /^계정 정보 http:401 /m);
  assert.match(report, /^멈춤: http:401/m);
  assert.equal(first.requests.length, 2);
  assert.ok(!report.includes("시험 파일"));

  // Refused at the delete only: the file is left for the next check, which finds it by name.
  const atDelete = fakeDrive({ fail: ({ method }) => method === "DELETE" ? 401 : undefined });
  report = await runDriveCheck(atDelete.env());
  assert.match(report, /^시험 파일을 지우지 못함\. 다음 확인이 지운다$/m);
  assert.equal(atDelete.remaining().length, 1);
  assert.ok(atDelete.remaining()[0].name.startsWith(CHECK_PREFIX));
});

test("runDriveCheck: 목록을 읽지 못하면 시험 파일을 만들지 않고 멈춘다", async () => {
  const drive = fakeDrive({ fail: ({ method, url }) => method === "GET" && url.pathname === "/drive/v3/files" ? "throw" : undefined });
  const report = await runDriveCheck(drive.env());
  assert.match(report, /^목록 http:0 \d+ms 파일 0개$/m);
  assert.match(report, /^멈춤: 목록을 읽지 못함$/m);
  assert.ok(!drive.requests.some((r) => r.method === "POST"));
});

test("runDriveCheck: 변경 목록이 403이면 까닭을 적고, 변경 목록 없이 이어 가며 시험 파일을 지운다", async () => {
  const refused = { status: 403, body: { error: { code: 403, errors: [{ reason: "insufficientPermissions" }] } } };
  // The start token comes, the change list is refused.
  let drive = fakeDrive({ fail: ({ url }) => url.pathname === "/drive/v3/changes" ? refused : undefined });
  let report = await runDriveCheck(drive.env());
  assert.match(report, /^변경 목록 시작 페이지 토큰 http:200 \d+ms 필드:kind,startPageToken$/m);
  assert.match(report, /^변경 목록 http:403 까닭:insufficientPermissions \d+ms, 변경 목록은 재지 않음$/m);
  assert.equal(drive.requests.filter((r) => new URL(r.url).pathname === "/drive/v3/changes").length, 1, "no change list after a 403");
  assert.ok(!report.includes("변경 목록에 보이기까지") && !report.includes("변경 목록(마지막"), report);
  assert.match(report, /^지운 파일이 목록에서 사라지기까지 /m);
  assert.ok(!report.includes("멈춤"), report);
  assert.deepEqual(drive.remaining(), []);

  // The start token itself refused: written down, the rest goes on.
  drive = fakeDrive({ fail: ({ url }) => url.pathname === "/drive/v3/changes/startPageToken" ? refused : undefined });
  report = await runDriveCheck(drive.env());
  assert.match(report, /^변경 목록 시작 페이지 토큰 http:403 \d+ms 필드:error$/m);
  assert.match(report, /^변경 목록 시작 페이지 토큰을 받지 못함\(http:403 까닭:insufficientPermissions\), 변경 목록은 재지 않음$/m);
  assert.ok(!drive.requests.some((r) => new URL(r.url).pathname === "/drive/v3/changes"));
  assert.match(report, /^올리기 6번 뒤/m);
  assert.deepEqual(drive.remaining(), []);

  // Refused in the middle (from the update's wait on): written once, no later change-list request.
  let calls = 0;
  drive = fakeDrive({ fail: ({ url }) => url.pathname === "/drive/v3/changes" && ++calls >= 3 ? 400 : undefined });
  report = await runDriveCheck(drive.env());
  assert.match(report, /^만든 파일이 변경 목록에 보이기까지 /m);
  assert.match(report, /^변경 목록 http:400, 이 뒤의 변경 목록은 재지 않음$/m);
  assert.equal(calls, 3);
  assert.ok(!report.includes("지운 파일이 변경 목록"), report);
  assert.deepEqual(drive.remaining(), []);

  // A 503 on the first read is not a refusal: written down, and the waits read the change list again.
  calls = 0;
  drive = fakeDrive({ fail: ({ url }) => url.pathname === "/drive/v3/changes" && ++calls === 1 ? 503 : undefined });
  report = await runDriveCheck(drive.env());
  assert.match(report, /^변경 목록\(바뀐 것 없음\) http:503 \d+ms$/m);
  assert.match(report, /^만든 파일이 변경 목록에 보이기까지 /m);
  assert.match(report, /^지운 파일이 변경 목록에 보이기까지 /m);
  assert.deepEqual(drive.remaining(), []);
});

test("runDriveCheck: 변경 목록이 WAIT_MS를 넘어도 보이지 않으면 그렇게 적고 이어 간다", async () => {
  const drive = fakeDrive({ changeLag: WAIT_MS + 5_000 });
  const report = await runDriveCheck(drive.env());
  assert.match(report, /^만든 파일이 목록에 보이기까지 /m);
  assert.match(report, /^만든 파일이 30\.0s 안에 변경 목록에 보이지 않음\(http:200\)$/m);
  // The create's change shows during the update's wait; the update's, during the delete's.
  assert.match(report, /^고친 version이 30\.0s 안에 변경 목록에 보이지 않음\(http:200, 변경 목록 version:1\)$/m);
  assert.match(report, /^지운 파일이 30\.0s 안에 변경 목록에 보이지 않음\(http:200, 마지막 변경 removed:false file:있음\(필드:md5Checksum,name,version\)\)$/m);
  assert.match(report, /^지우기 http:204/m);
  assert.ok(!report.includes("멈춤"), report);
  assert.ok(!report.includes("tok-"), report);
  assert.deepEqual(drive.remaining(), []);
});

test("runDriveCheck: 변경 목록은 한 번 읽을 때 nextPageToken을 따라가고, 다음에는 newStartPageToken부터 읽는다", async () => {
  // Two changes a page: the identical rewrite's poll carries the six timed uploads and the two rewrites (8 changes, 4 pages).
  const drive = fakeDrive({ changePageSize: 2 });
  const report = await runDriveCheck(drive.env());
  assert.match(report, /^다시 올린 version이 변경 목록에 보이기까지 \d+\.\ds\(1번째 변경 목록\), md5 같음, 본문 \d+B, 쪽 4개$/m);
  assert.match(report, /^지운 파일이 변경 목록에 보이기까지 \d+\.\ds\(1번째 변경 목록\), removed:true file:없음, 본문 \d+B$/m);
  const tokens = drive.requests.filter((r) => new URL(r.url).pathname === "/drive/v3/changes")
    .map((r) => new URL(r.url).searchParams.get("pageToken"));
  // Before the create, the create, the update, the four pages of the identical rewrite, the delete, the last call: each starts
  // where the one before ended, and nothing is read twice.
  assert.deepEqual(tokens, ["tok-0", "tok-0", "tok-1", "tok-2", "tok-4", "tok-6", "tok-8", "tok-10", "tok-11"]);
  assert.match(report, /^변경 목록\(마지막, 바뀐 것 없음\) http:200 \d+ms 변경 0개 본문 \d+B$/m);
});

test("runDriveCheck: 본문을 읽다 끊긴 응답은 상태 0으로 적고, 빈 변경 목록으로 읽지 않는다", async () => {
  // 머리 정보까지 받은 뒤 끊기면 200과 0B로 적혀, 「바뀐 것 없음」의 크기를 0B로 잘못 남겼다(PR #957 리뷰).
  let cut = 0;
  const drive = fakeDrive({ fail: ({ method, url }) => method === "GET" && url.pathname === "/drive/v3/changes" && cut++ === 0 ? "cut" : undefined });
  const report = await runDriveCheck(drive.env());
  const lines = report.split("\n");
  assert.ok(lines.some((l) => l.startsWith("변경 목록(바뀐 것 없음) http:0 ")), report);
  assert.ok(!lines.some((l) => l.startsWith("변경 목록(바뀐 것 없음) http:200 ")), report);
  assert.ok(lines.some((l) => l.startsWith("만든 파일이 변경 목록에 보이기까지 ")), "끊긴 뒤에도 이어 잰다");
});

/**
 * The run's PATCH requests that ask for every field (the update and the two identical rewrites), and the sleeps by the number of
 * requests made before each.
 * @param {ReturnType<typeof fakeDrive>} drive
 */
async function runWithSleeps(drive) {
  /** @type {{ ms: number, after: number }[]} */
  const sleeps = [];
  const env = drive.env();
  const sleep = env.sleep;
  const report = await runDriveCheck({ ...env, sleep: async (ms) => { sleeps.push({ ms, after: drive.requests.length }); await sleep(ms); } });
  const full = drive.requests.map((r, i) => ({ ...r, i })).filter((r) => r.method === "PATCH" && !r.url.endsWith("fields=version"));
  return { report, sleeps, full };
}

test("runDriveCheck: 같은 내용을 다시 올리면 SAME_WAIT_MS 사이를 두고 바이트가 같은 본문을 두 번 보낸다", async () => {
  const drive = fakeDrive();
  const { full, sleeps } = await runWithSleeps(drive);
  assert.equal(full.length, 3, "the update and the two rewrites");
  const [, a, b] = full;
  assert.equal(a.body, b.body);
  assert.equal(a.bytes, 1024);
  // Different from every upload before, so the first rewrite is a real change.
  assert.ok(!drive.requests.slice(0, a.i).some((r) => r.body === a.body));
  for (const r of [a, b]) {
    const u = new URL(r.url);
    assert.equal(u.searchParams.get("uploadType"), "media");
    assert.equal(u.searchParams.get("fields"), "id,name,md5Checksum,version,modifiedTime,size");
  }
  // The one sleep between them is SAME_WAIT_MS.
  const between = sleeps.filter((s) => s.after > a.i && s.after <= b.i);
  assert.deepEqual(between.map((s) => s.ms), [SAME_WAIT_MS]);
});

test("runDriveCheck: 같은 내용을 다시 올려도 드라이브가 그대로 두면 version, md5, modifiedTime이 그대로라고 적는다", async () => {
  const drive = fakeDrive({ sameBytes: "keep" });
  const { report } = await runWithSleeps(drive);
  const lines = report.split("\n");
  assert.ok(lines.includes("같은 내용 다시 올리기 http:200 100ms version:9→9 md5:그대로 modifiedTime:+0.0s"), report);
  assert.ok(lines.includes("같은 내용을 다시 올린 뒤 목록 0.1s(1번째 목록) modifiedTime-첫 응답:+0.0s, 두 번째 응답과 version 같음, md5 같음"), report);
  assert.ok(lines.includes("다시 올린 내용은 version이 그대로라 변경 목록에서 기다리지 않음"), report);
  assert.ok(!report.includes("다시 올린 version이"), report);
  // The check goes on and cleans up.
  assert.match(report, /^지운 파일이 변경 목록에 보이기까지 /m);
  assert.deepEqual(drive.remaining(), []);
});

test("runDriveCheck: 드라이브가 version을 그대로 두어도 목록이 늦으면 두 번째 응답의 version이 보일 때까지 기다린다", async () => {
  // The first identical upload changes the content (the step before uploaded 300KB), so a list that lags past SAME_WAIT_MS
  // still shows the version before it. Reading that list once would report its older modifiedTime.
  const drive = fakeDrive({ sameBytes: "keep", updateLag: 3_000 });
  const { report } = await runWithSleeps(drive);
  const line = report.split("\n").find((l) => l.startsWith("같은 내용을 다시 올린 뒤 목록 "));
  assert.ok(line, report);
  assert.match(line, /^같은 내용을 다시 올린 뒤 목록 \d+\.\ds\((\d+)번째 목록\) modifiedTime-첫 응답:\+0\.0s, 두 번째 응답과 version 같음, md5 같음$/);
  assert.ok(Number(/\((\d+)번째 목록\)/.exec(line)?.[1]) > 1, line);
  assert.deepEqual(drive.remaining(), []);
});

test("runDriveCheck: 다시 올린 응답에 version이 없으면 목록을 읽지 않는다고 적는다", async () => {
  /** @type {string | undefined} */
  let prev;
  const drive = fakeDrive({
    fail: ({ method, body }) => {
      if (method !== "PATCH") return undefined;
      const again = body !== undefined && body === prev;
      prev = body;
      return again ? { status: 200, body: { id: "x", md5Checksum: "m" } } : undefined;
    },
  });
  const report = await runDriveCheck(drive.env());
  assert.match(report, /^같은 내용 다시 올리기 http:200 \d+ms version:9→없음 /m);
  assert.ok(report.split("\n").includes("다시 올린 응답에 version이 없어 목록은 읽지 않음"), report);
  assert.ok(!report.includes("같은 내용을 다시 올린 뒤 목록"), report);
  assert.deepEqual(drive.remaining(), []);
});

test("runDriveCheck: 같은 내용 다시 올리기가 실패하면 상태를 적고 이어 간다", async () => {
  // Fail only the PATCH whose body repeats the one before it: the second upload of the same content.
  /** @type {string | undefined} */
  let prev;
  const drive = fakeDrive({
    fail: ({ method, body }) => {
      if (method !== "PATCH") return undefined;
      const again = body !== undefined && body === prev;
      prev = body;
      return again ? 503 : undefined;
    },
  });
  const report = await runDriveCheck(drive.env());
  assert.match(report, /^같은 내용 다시 올리기 http:503 \d+ms version:9→없음 md5:없음 modifiedTime:읽을 수 없음$/m);
  assert.ok(!report.includes("같은 내용을 다시 올린 뒤 목록"), report);
  assert.match(report, /^지운 파일이 목록에서 사라지기까지 /m);
  assert.deepEqual(drive.remaining(), []);
});

test("payload: 정확히 그 바이트 수의 JSON이고, n마다 내용이 다르다", () => {
  for (const size of [1024, ...UPLOAD_SIZES]) {
    const body = payload(size, 3);
    assert.equal(Buffer.byteLength(body), size);
    assert.deepEqual(Object.keys(JSON.parse(body)), ["check", "n", "pad"]);
  }
  assert.notEqual(payload(1024, 1), payload(1024, 2));
});

/**
 * The DB part of the check on a fake IndexedDB, with the real idb.js, store-v2.js and reading-log.js. Each `now()` call moves
 * the clock by `step` ms, so every timed snapshot takes `step` ms.
 * @param {{ step?: number }} [opts]
 */
function dbWorld({ step = 40 } = {}) {
  const page = loadReadingLog();
  let t = 0;
  const env = (/** @type {Record<string, unknown>} */ extra = {}) => ({
    readingLog: page.readingLog, idb: page.idb, indexedDB: page.fakeDb.indexedDB, now: () => (t += step), ...extra,
  });
  return { ...page, env };
}

test("runDbCheck: 시험 DB에서 세 번씩 재고, 식별자와 넣은 건이 남는지 보고, 시험 DB를 지운다", async () => {
  assert.equal(CHECK_DB, "bible-check-idb");
  assert.deepEqual(DB_SIZES, [2_000, 10_000, 20_000]);
  assert.equal(DB_ROUNDS, 3);
  assert.equal(DB_JUDGE_AT, 10_000);
  assert.equal(DB_LIMIT_MS, 200);
  const w = dbWorld();
  await w.readingLog.putMany([[10, "gen", 1, 0]]);
  const steps = [];
  const r = await runDbCheck(w.env({ sizes: [3, 7], judgeAt: 7, progress: (/** @type {string} */ s) => steps.push(s) }));
  assert.deepEqual(r.results.map((x) => ({ n: x.n, ms: [...x.ms], kept: x.kept, count: x.count })), [
    { n: 3, ms: [40, 40, 40], kept: true, count: 3 + 5 },
    { n: 7, ms: [40, 40, 40], kept: true, count: 7 + 5 },
  ]);
  assert.equal(r.deleted, true);
  assert.deepEqual(w.fakeDb._names(), ["bible-user-data"], "시험 DB가 남지 않는다");
  // bible-user-data is as it was: one entry, no DB id.
  assert.deepEqual([...w.fakeDb._peek("bible-user-data", "reading-log").keys()], ['[10,"gen",1,0]']);
  assert.equal(w.fakeDb._peek("bible-user-data", "meta").size, 0);
  assert.deepEqual(r.lines, [
    "DB 읽기 3건: 40ms, 40ms, 40ms 저장 확인:예",
    "DB 읽기 7건: 40ms, 40ms, 40ms 저장 확인:예",
    "DB 읽기 판단: 7건 가장 긴 시간 40ms, 200ms 안이라 그대로 둠",
    "시험 DB 지움",
  ]);
  assert.ok(steps.includes("DB 읽기 7건"), steps.join());
});

test("runDbCheck: 회마다 옛 필드로 시험 DB와 같은 N건을 넘기고, 첫 회에만 DB에 없는 건 다섯을 더한다", async () => {
  // A device updated to stage 5 hands its whole old field to snapshot every cycle (the field is never emptied).
  const w = dbWorld();
  /** @type {number[]} */
  const handed = [];
  const readingLog = { ...w.readingLog, _snapshotIn: (/** @type {any} */ spec, /** @type {unknown[]} */ legacy) => {
    if (spec.name === CHECK_DB) handed.push(legacy.length);
    return w.readingLog._snapshotIn(spec, legacy);
  } };
  const r = await runDbCheck(w.env({ sizes: [4], judgeAt: 4, readingLog }));
  // three timed rounds, then the check snapshot with no old field
  assert.deepEqual(handed, [4 + 5, 4, 4, 0]);
  assert.equal(r.results[0].kept, true);
  assert.equal(r.results[0].count, 4 + 5);
});

test("runDbCheck: 판단 크기의 가장 긴 시간이 DB_LIMIT_MS를 넘으면 키 범위로 읽기가 필요하다고 적는다", async () => {
  const w = dbWorld({ step: DB_LIMIT_MS + 1 });
  const r = await runDbCheck(w.env({ sizes: [4], judgeAt: 4 }));
  assert.ok(r.lines.includes(`DB 읽기 판단: 4건 가장 긴 시간 ${DB_LIMIT_MS + 1}ms, 200ms 넘음, 키 범위로 읽기 필요`), r.lines.join("\n"));
  assert.deepEqual(w.fakeDb._names(), []);
});

test("runDbCheck: 앞선 확인이 남긴 시험 DB는 지우고 새로 잰다", async () => {
  const w = dbWorld();
  const spec = { ...w.readingLog.USER_DATA_DB, name: CHECK_DB };
  const left = await w.readingLog._snapshotIn(spec, [[1, "gen", 1, 0], [2, "gen", 2, 0]]);
  const r = await runDbCheck(w.env({ sizes: [3], judgeAt: 3 }));
  assert.equal(r.results[0].count, 3 + 5, "남은 건은 세지 않는다");
  assert.notEqual(r.results[0].id, left.id);
  assert.deepEqual(w.fakeDb._names(), []);
});

test("runDbCheck: 시험 DB를 열지 못하면 멈춘 까닭을 적고, 판단 크기를 재지 못했다고 적는다", async () => {
  const w = dbWorld();
  w.fakeDb._failOpens(CHECK_DB);
  const r = await runDbCheck(w.env({ sizes: [3], judgeAt: 3 }));
  assert.deepEqual(r.results, []);
  assert.deepEqual(r.lines, ["DB 읽기 멈춤: UnknownError", "DB 읽기 판단: 3건을 재지 못함", "시험 DB 지움"]);
});

test("runDriveCheck: 드라이브 확인 뒤, 끝 줄 앞에 DB 읽기 시간을 적고, DB가 없으면 재지 않았다고 적는다", async () => {
  const w = dbWorld();
  const drive = fakeDrive({ files: [SYNC_FILE] });
  let report = await runDriveCheck(drive.env({ db: w.env({ sizes: [3], judgeAt: 3 }) }));
  let lines = report.split("\n");
  const at = lines.indexOf("DB 읽기 3건: 40ms, 40ms, 40ms 저장 확인:예");
  assert.ok(at > 0, report);
  assert.equal(lines[at + 1], "DB 읽기 판단: 3건 가장 긴 시간 40ms, 200ms 안이라 그대로 둠");
  assert.equal(lines[at + 2], "시험 DB 지움");
  assert.match(lines[at + 3], /^끝 /);
  assert.deepEqual(w.fakeDb._names(), []);

  // A 401 stops the Drive part, not the DB part.
  const expired = fakeDrive({ fail: () => 401 });
  report = await runDriveCheck(expired.env({ db: w.env({ sizes: [3], judgeAt: 3 }) }));
  assert.match(report, /^멈춤: http:401/m);
  assert.ok(report.includes("DB 읽기 3건: "), report);

  // Nor does a Drive part that returns early: a listing Drive did not answer, a test file it would not make.
  for (const [failing, stop] of /** @type {const} */ ([
    [({ method, url }) => method === "GET" && url.pathname === "/drive/v3/files" ? 500 : undefined, "멈춤: 목록을 읽지 못함"],
    [({ method }) => method === "POST" ? 500 : undefined, "멈춤: 시험 파일을 만들지 못함"],
  ])) {
    report = await runDriveCheck(fakeDrive({ fail: failing }).env({ db: w.env({ sizes: [3], judgeAt: 3 }) }));
    lines = report.split("\n");
    const stopped = lines.indexOf(stop);
    assert.ok(stopped > 0, report);
    assert.match(lines[stopped + 1], /^DB 읽기 3건: /, report);
    assert.match(lines[lines.length - 1], /^끝 /);
  }
  assert.deepEqual(w.fakeDb._names(), []);

  report = await runDriveCheck(drive.env());
  lines = report.split("\n");
  assert.equal(lines[lines.length - 2], "DB 읽기는 재지 않음(IndexedDB 없음)");
});
