// ── debug-log.js unit tests ─────────────────────────────────────────────────
// Run with: node --test tests/unit/debug-log.test.js
//
// The copied 「동기화 진단 정보」 is dump()'s text. Fields the sync machine logs to explain a stopped cycle
// or a failed 「파일도 삭제」 must show up there — `at`, `ok`, and a status of 0 (network error) were
// dropped by _format, so the copy said where nothing stopped and why nothing failed (code review 15).

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";
import { stripEsmMarker } from "./harness.js";

const SOURCE = stripEsmMarker(fs.readFileSync(
  path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../js/sync/debug-log.js"), "utf8"));

function loadDebugLog({ hostname = "bible.anglican.kr", console: out = console } = {}) {
  const ctx = { console: out, Date, Math, JSON, String, Number, Object, Array, location: { hostname } };
  vm.createContext(ctx);
  ctx.window = ctx;
  vm.runInContext(SOURCE, ctx, { filename: "debug-log.js" });
  return ctx.syncDebugLog;
}

test("1. dump는 멈춘 자리(at) · 결과(ok) · status 0을 보여 준다", () => {
  const L = loadDebugLog();
  L.log({ kind: "ACTION", event: "SYNC_ABORTED", at: "find_file", state: "DISABLED" });
  L.log({ kind: "NETWORK", event: "DELETE_FIND_FILE", status: 0 });
  L.log({ kind: "NETWORK", event: "DELETE_FILE", ok: false, status: 503 });
  const out = L.dump();
  assert.match(out, /SYNC_ABORTED state:DISABLED at:find_file/);
  assert.match(out, /DELETE_FIND_FILE http:0/, "status 0도 찍는다");
  assert.match(out, /DELETE_FILE http:503 ok:false/);
});

test("2. 확인하지 못한 「파일도 삭제」는 오류 칸에 남는다", () => {
  const L = loadDebugLog();
  L.log({ kind: "ERROR", event: "DELETE_UNCONFIRMED", reason: "lookup_http_503" });
  const errors = L.dump().split("--- Errors ---")[1];
  assert.match(errors, /DELETE_UNCONFIRMED reason:lookup_http_503/);
});

test("3. 기기별 파일의 기록은 기능, 자기 파일인지, 목록과 병합한 파일 수를 찍고 파일 식별자는 찍지 않는다(ADR-077 §5)", () => {
  const L = loadDebugLog();
  L.log({ kind: "NETWORK", event: "LIST", status: 200, files: 0 });
  L.log({ kind: "NETWORK", event: "DOWNLOAD", file: "bookmarks", own: false, fileId: L.mask("fileId", "1AbCdEfGhIjKlMnOp"), status: 200 });
  L.log({ kind: "ACTION", event: "MERGE", sources: 3, hadRemoteChanges: true });
  L.log({ kind: "NETWORK", event: "UPLOAD", file: "device", ok: true, status: 200, fileId: L.mask("fileId", "1AbCdEfGhIjKlMnOp") });
  const dump = L.dump();
  assert.match(dump, /LIST http:200 files:0/);
  assert.match(dump, /DOWNLOAD http:200 file:bookmarks own:false/);
  assert.match(dump, /MERGE sources:3/);
  assert.match(dump, /UPLOAD http:200 ok:true file:device/);
  assert.ok(!dump.includes("KlMnOp"), "파일 식별자는 가린 것도 찍지 않는다");
});

test("4. 진단 정보에 담는 dump에는 계정 이메일, 토큰, Drive 파일 식별자가 나오지 않는다(ADR-077 §5)", () => {
  const L = loadDebugLog();
  L.log({ kind: "ACTION", event: "TOKEN_STORED", token: L.mask("token", "ya29.secret-access-token") });
  L.log({ kind: "ACTION", event: "EMAIL_FETCHED", ok: true, email: L.mask("email", "someone@anglican.kr") });
  L.log({ kind: "NETWORK", event: "FIND_FILE", status: 200, fileId: L.mask("fileId", "1AbCdEfGhIjKlMnOp") });
  const dump = L.dump();
  assert.match(dump, /TOKEN_STORED/);
  assert.match(dump, /EMAIL_FETCHED ok:true/);
  assert.match(dump, /FIND_FILE http:200/);
  for (const leaked of ["ya29", "token:", "someone", "anglican.kr", "@", "KlMnOp", "fileId"]) {
    assert.ok(!dump.includes(leaked), `dump must not contain ${leaked}`);
  }
});

test("5. 이메일은 첫 글자와 도메인도 남기지 않고 가린다(ADR-077 §5)", () => {
  const L = loadDebugLog();
  assert.equal(L.mask("email", "someone@anglican.kr"), "[email]");
  assert.equal(L.mask("email", null), null);
});

test("6. 잇따른 LOCAL_CHANGE는 요청한 까닭(reason)이 같을 때만 하나로 합친다(ADR-079 §1)", () => {
  const L = loadDebugLog();
  L.log({ kind: "ACTION", event: "LOCAL_CHANGE", reason: "edit" });
  L.log({ kind: "ACTION", event: "LOCAL_CHANGE", reason: "edit" });
  L.log({ kind: "ACTION", event: "LOCAL_CHANGE", reason: "leave-reading" });
  const lines = L.dump().split("\n").filter((l) => l.includes("LOCAL_CHANGE"));
  assert.equal(lines.length, 2);
  assert.match(lines[0], /LOCAL_CHANGE reason:edit \(×2 in/);
  assert.match(lines[1], /LOCAL_CHANGE reason:leave-reading$/);
});

test("7. 받기만 하는 동기화의 변경 목록 줄은 상태와 바뀐 것이 있는지를 찍는다(ADR-081 §2)", () => {
  const L = loadDebugLog();
  L.log({ kind: "NETWORK", event: "CHANGES", status: 200, changed: false, pages: 3 });
  L.log({ kind: "NETWORK", event: "CHANGES", status: 200, changed: true, pages: 1 });
  L.log({ kind: "NETWORK", event: "CHANGES", status: 0, changed: null, pages: 1 });
  L.log({ kind: "NETWORK", event: "CHANGES", status: 403, changed: null, pages: 1, reason: "rateLimitExceeded" });
  L.log({ kind: "NETWORK", event: "START_TOKEN", status: 200 });
  const dump = L.dump();
  assert.match(dump, /CHANGES http:200 changed:false pages:3\n/, "따라간 쪽 수");
  assert.match(dump, /CHANGES http:200 changed:true pages:1\n/);
  assert.match(dump, /CHANGES http:0 pages:1\n/, "답을 읽지 못했으면 상태만");
  assert.match(dump, /CHANGES reason:rateLimitExceeded http:403 pages:1\n/, "403의 까닭");
  assert.match(dump, /START_TOKEN http:200\n/);
});

test("8. 정리의 줄은 무엇을 지웠는지(what)도 찍는다(4단계 계획 해석 15)", () => {
  const L = loadDebugLog();
  L.log({ kind: "ACTION", event: "CLEANUP", what: "device", reason: "aged", files: 3 });
  L.log({ kind: "ACTION", event: "CLEANUP", what: "sync.json", reason: "aged", files: 1 });
  L.log({ kind: "ACTION", event: "CLEANUP_HELD", what: "device", reason: "unknown_field", fileId: L.mask("fileId", "1AbCdEfGhIjKlMnOp") });
  const dump = L.dump();
  assert.match(dump, /CLEANUP what:device reason:aged files:3\n/);
  assert.match(dump, /CLEANUP what:sync\.json reason:aged files:1\n/);
  assert.match(dump, /CLEANUP_HELD what:device reason:unknown_field\n/);
  assert.ok(!dump.includes("KlMnOp"), "파일 식별자는 찍지 않는다");
});

test("9. 운영 주소(bible, viamedia)는 콘솔에 찍지 않고, 다른 주소는 찍는다(#1245)", () => {
  const printed = (/** @type {string} */ hostname) => {
    let n = 0;
    const L = loadDebugLog({ hostname, console: /** @type {any} */ ({ debug: () => { n++; } }) });
    L.log({ kind: "ACTION", event: "CLEANUP", what: "device", files: 1 });
    assert.match(L.dump(), /CLEANUP/, `${hostname}: 메모리의 기록은 늘 남는다`);
    return n;
  };
  for (const host of ["bible.anglican.kr", "viamedia.anglican.kr"]) assert.equal(printed(host), 0, host);
  for (const host of ["dev.anglican.kr", "localhost"]) assert.equal(printed(host), 1, host);
});
