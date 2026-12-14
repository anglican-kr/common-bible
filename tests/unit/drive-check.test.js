// ── Unit tests for js/app/drive-check.js ────────────────────────────────────
// Run with: node --test tests/unit/drive-check.test.js
//
// dev 호스트의 「드라이브 확인」(드라이브 동기화 재설계 「구현 전에 확인할 것」). The module is a leaf ES module that touches nothing at
// load, so it is imported as is; Drive is a fake behind `fetch` whose list can lag behind a create or an update, and the clock
// is fake (a request takes 100 ms, `sleep` moves the clock without waiting).
//
// Coverage:
//   - 처음부터 끝까지: sub의 형식, 목록의 md5Checksum과 version, 만들기와 고치기 응답의 칸, 목록에 보이기까지의 시간, 크기마다 올리는
//     시간(정확한 바이트 수), 지우기와 사라지기. 결과에 계정의 값, 토큰, 파일 식별자가 없다. 시험 파일이 남지 않는다
//   - 앞선 확인이 남긴 시험 파일만 지우고 동기화 파일은 건드리지 않는다. 최근에 고친 시험 파일은 다른 확인의 것일 수 있어 남긴다
//   - 목록이 늦게 보이면 그 시간을, WAIT_MS를 넘으면 보이지 않았다고 적고 이어 간다
//   - 401이면 멈추고, 만든 시험 파일은 지우려 한다. 목록을 읽지 못하면 파일을 만들지 않고 멈춘다
//   - payload: 정확히 그 바이트 수의 JSON

import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

const { runDriveCheck, payload, CHECK_PREFIX, UPLOAD_SIZES, UPLOAD_ROUNDS, WAIT_MS, LEFTOVER_MS } = await import("../../js/app/drive-check.js");

const TOKEN = "ya29.fake-token-value";
const SUB = "112233445566778899001";
const EMAIL = "someone@example.com";

/**
 * A fake appDataFolder. `createLag` / `updateLag`: ms before a create / an update shows in a list. `fail(req)` may answer a
 * request with a status (or "throw") before Drive does.
 * @param {{ createLag?: number, updateLag?: number, fail?: (req: { method: string, url: URL, n: number }) => number | "throw" | undefined, files?: any[] }} [opts]
 */
function fakeDrive({ createLag = 0, updateLag = 0, fail, files = [] } = {}) {
  let t = Date.UTC(2026, 11, 14, 12, 0, 0);
  let seq = 0;
  let n = 0;
  /** @type {Map<string, { name: string, history: { at: number, version: string, md5: string, size: number }[], deletedAt?: number }>} */
  const store = new Map();
  for (const f of files) store.set(f.id, { name: f.name, history: [{ at: f.at ?? -Infinity, version: f.version, md5: f.md5, size: f.size }] });
  /** @type {{ method: string, url: string, bytes?: number, auth: string }[]} */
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
    requests.push({ method, url: url.href, bytes, auth: headers.Authorization });
    t += 100;
    n++;
    const failed = fail?.({ method, url, n });
    if (failed === "throw") throw new TypeError("Failed to fetch");
    if (failed) return json(failed, { error: { code: failed } });

    if (url.pathname === "/oauth2/v3/userinfo") return json(200, { sub: SUB, email: EMAIL, email_verified: true, picture: "https://x" });
    if (url.pathname === "/drive/v3/files" && method === "GET") {
      const q = url.searchParams.get("q");
      const name = q?.match(/^name='(.*)'$/)?.[1];
      return json(200, { files: listed().filter((f) => name === undefined || f.name === name) });
    }
    if (url.pathname === "/upload/drive/v3/files" && method === "POST") {
      const form = /** @type {FormData} */ (init.body);
      const m = JSON.parse(await /** @type {Blob} */ (form.get("metadata")).text());
      const content = await /** @type {Blob} */ (form.get("file")).text();
      const id = `file-id-${++seq}`;
      store.set(id, { name: m.name, history: [{ at: t, version: "1", md5: md5(content), size: content.length }] });
      return json(200, meta(id, store.get(id)?.history[0]));
    }
    const upd = url.pathname.match(/^\/upload\/drive\/v3\/files\/(.+)$/);
    if (upd && method === "PATCH") {
      const f = store.get(upd[1]);
      if (!f) return json(404, {});
      const last = f.history[f.history.length - 1];
      const h = { at: t, version: String(Number(last.version) + 1), md5: md5(String(init.body)), size: Number(bytes) };
      f.history.push(h);
      const all = meta(upd[1], h);
      const fields = url.searchParams.get("fields")?.split(",") ?? ["id"];
      return json(200, Object.fromEntries(Object.entries(all).filter(([k]) => fields.includes(k))));
    }
    const del = url.pathname.match(/^\/drive\/v3\/files\/(.+)$/);
    if (del && method === "DELETE") {
      const f = store.get(del[1]);
      if (!f || f.deletedAt !== undefined) return json(404, {});
      f.deletedAt = t + createLag;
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
  const drive = fakeDrive({ createLag: 1200, updateLag: 600, files: [SYNC_FILE] });
  const steps = [];
  const report = await runDriveCheck(drive.env({ net: "4g", progress: (s) => steps.push(s) }));
  const lines = report.split("\n");

  assert.match(lines[0], /^시작 \d\d:\d\d:\d\d, 망 4g$/);
  assert.match(report, /^계정 정보 http:200 \d+ms sub:있음\(숫자 21자\) 칸:email,email_verified,picture,sub$/m);
  assert.match(report, /^목록 http:200 \d+ms 파일 1개$/m);
  assert.ok(lines.includes("- dev-sync.json 5123B md5:있음 version:57 modifiedTime:2026-12-13T12:00:00.200Z"), report);
  assert.match(report, /^만들기 http:200 \d+ms 응답 칸:id,md5Checksum,modifiedTime,name,size,version version:1 md5:있음 modifiedTime-기기시각:\+0\.0s$/m);
  // Shown 1.2 s after the create: the third list answers 1.3 s after the wait began (a list takes 100 ms, then 500 ms of
  // sleep), and the time counts the request it took to see it.
  assert.match(report, /^만든 파일이 목록에 보이기까지 1\.3s\(3번째 목록\), 만들기 응답과 version 같음, md5 같음$/m);
  assert.match(report, /^고치기 http:200 \d+ms 응답 칸:id,md5Checksum,modifiedTime,name,size,version version:1→2 md5:바뀜 modifiedTime:\+\d+\.\ds$/m);
  assert.match(report, /^고친 version이 목록에 보이기까지 0\.7s\(2번째 목록\), md5 같음$/m);
  for (const size of UPLOAD_SIZES) {
    assert.match(report, new RegExp(`^올리기 ${size / 1024}KB: ${Array(UPLOAD_ROUNDS).fill("\\d+ms").join(", ")}$`, "m"));
  }
  assert.match(report, new RegExp(`^올리기 ${UPLOAD_SIZES.length * UPLOAD_ROUNDS}번 뒤 version:2→${2 + UPLOAD_SIZES.length * UPLOAD_ROUNDS}$`, "m"));
  assert.match(report, /^지우기 http:204 \d+ms$/m);
  assert.match(report, /^지운 파일이 목록에서 사라지기까지 1\.3s\(3번째 목록\)$/m);
  assert.match(lines[lines.length - 1], /^끝 \d\d:\d\d:\d\d\(걸린 시간 \d+\.\ds\)$/);

  // The sync file is read, never written; the test file is gone.
  assert.deepEqual(drive.remaining(), [{ id: SYNC_FILE.id, name: "dev-sync.json" }]);
  assert.ok(!drive.requests.some((r) => r.method !== "GET" && r.url.includes(SYNC_FILE.id)));
  // Every request carries the token; uploads are exactly the sizes measured, in turns.
  assert.ok(drive.requests.every((r) => r.auth === `Bearer ${TOKEN}`));
  const timed = drive.requests.filter((r) => r.method === "PATCH" && r.url.endsWith("fields=version")).map((r) => r.bytes);
  assert.deepEqual(timed, [...UPLOAD_SIZES, ...UPLOAD_SIZES]);
  // Nothing that names the account, the token or a file (ADR-077 §5).
  for (const secret of [SUB, EMAIL, TOKEN, SYNC_FILE.id, "file-id-1"]) assert.ok(!report.includes(secret), secret);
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

test("payload: 정확히 그 바이트 수의 JSON이고, n마다 내용이 다르다", () => {
  for (const size of [1024, ...UPLOAD_SIZES]) {
    const body = payload(size, 3);
    assert.equal(Buffer.byteLength(body), size);
    assert.deepEqual(Object.keys(JSON.parse(body)), ["check", "n", "pad"]);
  }
  assert.notEqual(payload(1024, 1), payload(1024, 2));
});
