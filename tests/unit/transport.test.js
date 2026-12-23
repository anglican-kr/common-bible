// ── Unit tests for js/sync/transport.js ─────────────────────────────────────
// Run with: node --test tests/unit/transport.test.js
//
// Exercises the PKCE primitives, the `/token` endpoint helpers, user info and
// the Drive REST helpers (the per-device file requests of 2단계 계획 작업 3,
// their 30 s time limit, and the sync.json helpers task 6 removes), one
// `// ── <영역> ──` section each (ADR-013: one test file per source module).
//
// Loads transport.js into a vm context with location/sessionStorage/fetch
// stubs and Node's real Web Crypto. The RFC 7636 §4.2 verifier→challenge
// test vector is exercised end-to-end, plus all happy/error paths for the
// /token endpoint helpers.

import { test } from "node:test";
import assert from "node:assert/strict";
import { loadTransport } from "./harness.js";

// Objects returned from the vm context carry that context's Object prototype,
// which makes deepStrictEqual reject them as "structurally equal but not
// reference-equal". JSON round-trip strips the prototype back to the test
// realm's plain Object.
const norm = (v) => JSON.parse(JSON.stringify(v));

// ── PKCE primitives ──────────────────────────────────────────────────────────

test("1. generatePKCEPair: verifier는 43자 base64url 문자만", async () => {
  const { transport } = loadTransport();
  const { verifier, challenge } = await transport.generatePKCEPair();
  // RFC 7636 §4.1: verifier 길이 43-128, character set [A-Z][a-z][0-9]-._~
  assert.equal(verifier.length, 43, "32바이트 base64url-no-padding은 43자");
  assert.match(verifier, /^[A-Za-z0-9_-]+$/, "base64url 문자셋만");
  assert.match(challenge, /^[A-Za-z0-9_-]+$/, "challenge도 base64url 문자셋");
  assert.equal(challenge.length, 43, "SHA-256(32바이트) → 32바이트 → base64url 43자");
});

test("2. generatePKCEPair: 두 번 호출하면 매번 다른 verifier", async () => {
  const { transport } = loadTransport();
  const a = await transport.generatePKCEPair();
  const b = await transport.generatePKCEPair();
  assert.notEqual(a.verifier, b.verifier);
  assert.notEqual(a.challenge, b.challenge);
});

test("3. RFC 7636 §4.2 부록 B 테스트 벡터 일치", async () => {
  // RFC 7636 Appendix B: verifier "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
  // → SHA-256 → base64url → "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
  // 이 검증이 깨지면 Google이 모든 token 교환을 invalid_grant로 거절한다.
  const { transport, ctx } = loadTransport();
  const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
  // Use the internal _sha256Base64Url path indirectly: we generate a pair,
  // but to test the exact vector we re-derive challenge from a fixed verifier.
  // transport.js doesn't export _sha256Base64Url directly — so call subtle.digest
  // the same way generatePKCEPair does, then compare.
  const buf = await ctx.crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(verifier),
  );
  let s = "";
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  const challenge = btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  assert.equal(
    challenge,
    "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
    "RFC 7636 부록 B 벡터와 정확히 일치해야 Google이 검증 통과",
  );
});

// ── beginRedirectAuth ────────────────────────────────────────────────────

test("4. beginRedirectAuth: location.href에 올바른 OAuth URL 설정", async () => {
  const { transport, location, sessionStorage } = loadTransport({
    location: { pathname: "/gen/3", search: "" },
  });
  await transport.beginRedirectAuth("client-id-x", "scope-x", { prompt: "consent" });

  assert.equal(location._hrefAssignments.length, 1);
  const url = new URL(location._hrefAssignments[0]);
  assert.equal(url.origin + url.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assert.equal(url.searchParams.get("response_type"), "code");
  assert.equal(url.searchParams.get("client_id"), "client-id-x");
  assert.equal(url.searchParams.get("scope"), "scope-x");
  assert.equal(url.searchParams.get("code_challenge_method"), "S256");
  assert.equal(url.searchParams.get("redirect_uri"), "http://localhost:8080/");
  assert.equal(url.searchParams.get("prompt"), "consent");
  assert.equal(url.searchParams.get("access_type"), "offline");
  assert.match(url.searchParams.get("code_challenge") ?? "", /^[A-Za-z0-9_-]+$/);
  assert.match(url.searchParams.get("state") ?? "", /^[a-f0-9]{64}$/, "32바이트 hex nonce");

  // sessionStorage에 verifier+nonce+returnTo+flow 저장
  const saved = JSON.parse(sessionStorage.getItem("bible-drive-redirect-state-pkce"));
  assert.equal(saved.flow, "pkce-v1");
  assert.equal(saved.returnTo, "/gen/3");
  assert.equal(typeof saved.verifier, "string");
  assert.equal(saved.verifier.length, 43);
  assert.equal(saved.nonce, url.searchParams.get("state"));

  // 별도 키에 history.length snapshot 저장 — 콜백 단발 소비와 분리해서
  // state-machine의 back-nav guard가 점프 거리를 계산하는 데 사용.
  const backNav = JSON.parse(sessionStorage.getItem("bible-drive-back-nav-context"));
  assert.equal(backNav.historyLengthAtRedirect, 1);
  assert.equal(typeof backNav.ts, "number");
});

test("5. beginRedirectAuth: prompt 옵션이 없으면 URL에 prompt 파라미터 미포함", async () => {
  // Phase 2h 단계 4 이후 prompt=none silent re-auth는 더 이상 사용하지 않음
  // (refresh token으로 갱신). prompt 옵션을 안 주면 URL에도 안 들어가야 함.
  const { transport, location } = loadTransport();
  await transport.beginRedirectAuth("c", "s");
  const url = new URL(location._hrefAssignments[0]);
  assert.equal(url.searchParams.get("prompt"), null);
});

test("6. beginRedirectAuth: 저장된 email이 있으면 login_hint 추가", async () => {
  const { transport, location } = loadTransport({
    localStorageInit: { "bible-drive-sync-email": "user@example.com" },
  });
  await transport.beginRedirectAuth("c", "s");
  const url = new URL(location._hrefAssignments[0]);
  assert.equal(url.searchParams.get("login_hint"), "user@example.com");
});

test("7. beginRedirectAuth: code_challenge가 verifier의 SHA-256 base64url과 일치", async () => {
  const { transport, location, sessionStorage, ctx } = loadTransport();
  await transport.beginRedirectAuth("c", "s");
  const url = new URL(location._hrefAssignments[0]);
  const saved = JSON.parse(sessionStorage.getItem("bible-drive-redirect-state-pkce"));

  const buf = await ctx.crypto.subtle.digest("SHA-256", new TextEncoder().encode(saved.verifier));
  let s = "";
  for (const b of new Uint8Array(buf)) s += String.fromCharCode(b);
  const expected = btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  assert.equal(url.searchParams.get("code_challenge"), expected);
});

// ── consumeRedirectCallback ──────────────────────────────────────────────

test("8. consumeRedirectCallback: callback 없으면 null", () => {
  const { transport } = loadTransport({ location: { search: "" } });
  assert.equal(transport.consumeRedirectCallback(), null);
});

test("9. consumeRedirectCallback: 정상 callback → {ok:true, code, verifier}", async () => {
  // 먼저 begin으로 state 만들고, 같은 nonce로 callback URL 시뮬레이션
  const { transport, sessionStorage } = loadTransport();
  await transport.beginRedirectAuth("c", "s");
  const saved = JSON.parse(sessionStorage.getItem("bible-drive-redirect-state-pkce"));

  // location.search를 callback URL로 교체하고 다시 transport 인스턴스 만듦
  // (transport는 vm scope의 location 객체를 그대로 참조)
  const { transport: t2, sessionStorage: ss2 } = loadTransport({
    location: { search: `?code=auth-code-xyz&state=${saved.nonce}` },
    sessionStorageInit: { "bible-drive-redirect-state-pkce": JSON.stringify(saved) },
  });
  const result = t2.consumeRedirectCallback();

  assert.deepEqual(norm(result), {
    ok: true,
    code: "auth-code-xyz",
    verifier: saved.verifier,
    returnTo: saved.returnTo || "/",
  });
  // single-use: state should be cleared
  assert.equal(ss2.getItem("bible-drive-redirect-state-pkce"), null);
});

test("10. consumeRedirectCallback: nonce 불일치 → state_mismatch (state 보존)", () => {
  const saved = JSON.stringify({
    nonce: "real-nonce", verifier: "v".repeat(43), returnTo: "/",
    ts: Date.now(), flow: "pkce-v1", silent: false,
  });
  const { transport, sessionStorage } = loadTransport({
    location: { search: "?code=c&state=ATTACKER" },
    sessionStorageInit: { "bible-drive-redirect-state-pkce": saved },
  });
  const result = transport.consumeRedirectCallback();
  assert.equal(result.ok, false);
  assert.equal(result.reason, "state_mismatch");
  // state_mismatch는 sessionStorage 보존 (진짜 callback이 늦게 도착할 수 있음)
  assert.equal(sessionStorage.getItem("bible-drive-redirect-state-pkce"), saved);
});

test("11. consumeRedirectCallback: 다른 flow 버전의 state면 null (forward-compat)", () => {
  // 향후 새 flow 버전(예: pkce-v2)을 도입하더라도 v1 consumer가 그 state를
  // 잘못 소비하지 않도록 차단. flow 필드 검사 자체의 회귀 방어.
  const futureFlowState = JSON.stringify({
    nonce: "n", returnTo: "/", ts: Date.now(), flow: "pkce-v2", silent: false,
  });
  const { transport } = loadTransport({
    location: { search: "?code=c&state=n" },
    sessionStorageInit: { "bible-drive-redirect-state-pkce": futureFlowState },
  });
  assert.equal(transport.consumeRedirectCallback(), null);
});

test("12. consumeRedirectCallback: state 만료 (>10분) → state_expired", () => {
  const expired = JSON.stringify({
    nonce: "n", verifier: "v".repeat(43), returnTo: "/foo",
    ts: Date.now() - 11 * 60 * 1000, flow: "pkce-v1", silent: false,
  });
  const { transport } = loadTransport({
    location: { search: "?code=c&state=n" },
    sessionStorageInit: { "bible-drive-redirect-state-pkce": expired },
  });
  const result = transport.consumeRedirectCallback();
  assert.equal(result.ok, false);
  assert.equal(result.reason, "state_expired");
  assert.equal(result.returnTo, "/foo");
});

test("13. consumeRedirectCallback: error param → 해당 reason + returnTo 보존", () => {
  const saved = JSON.stringify({
    nonce: "n", verifier: "v".repeat(43), returnTo: "/gen/5",
    ts: Date.now(), flow: "pkce-v1",
  });
  const { transport } = loadTransport({
    location: { search: "?error=access_denied&state=n" },
    sessionStorageInit: { "bible-drive-redirect-state-pkce": saved },
  });
  const result = transport.consumeRedirectCallback();
  assert.deepEqual(norm(result), {
    ok: false,
    reason: "access_denied",
    returnTo: "/gen/5",
  });
});

test("14. consumeRedirectCallback: state 없음 → no_state", () => {
  const { transport } = loadTransport({
    location: { search: "?code=c&state=anything" },
  });
  const result = transport.consumeRedirectCallback();
  assert.equal(result.ok, false);
  assert.equal(result.reason, "no_state");
});

test("14b. beginRedirectAuth: 별도 키에 back-nav snapshot도 함께 저장", async () => {
  // history.length를 일부러 다르게 두고 snapshot에 그대로 반영되는지 확인.
  // state-machine의 back-nav guard가 점프 거리를 계산할 때 이 값을 쓴다.
  const { transport, history, sessionStorage } = loadTransport();
  history.length = 5;
  await transport.beginRedirectAuth("c", "s");
  const backNav = JSON.parse(sessionStorage.getItem("bible-drive-back-nav-context"));
  assert.equal(backNav.historyLengthAtRedirect, 5);
  assert.equal(typeof backNav.ts, "number");
});

test("14c. beginRedirectAuth: back-nav snapshot은 redirect-state 소비와 무관하게 유지", async () => {
  // consumeRedirectCallback이 redirect-state-pkce 키를 소비해도 back-nav 키는
  // 그대로 살아남아야 한다 (state-machine이 콜백 한참 뒤에 읽기 때문).
  const { transport, sessionStorage } = loadTransport();
  await transport.beginRedirectAuth("c", "s");
  const saved = JSON.parse(sessionStorage.getItem("bible-drive-redirect-state-pkce"));

  const { transport: t2, sessionStorage: ss2 } = loadTransport({
    location: { search: `?code=x&state=${saved.nonce}` },
    sessionStorageInit: {
      "bible-drive-redirect-state-pkce": JSON.stringify(saved),
      "bible-drive-back-nav-context": JSON.stringify({
        historyLengthAtRedirect: 3,
        ts: Date.now(),
      }),
    },
  });
  t2.consumeRedirectCallback();
  // redirect-state는 소비됐어도 back-nav 컨텍스트는 살아있음.
  assert.equal(ss2.getItem("bible-drive-redirect-state-pkce"), null);
  const backNav = JSON.parse(ss2.getItem("bible-drive-back-nav-context"));
  assert.equal(backNav.historyLengthAtRedirect, 3);
});

// ── exchangeCodeForToken ─────────────────────────────────────────────────────

test("15. exchangeCodeForToken: 성공 시 access+refresh+expires 반환", async () => {
  const { transport, fetchCalls } = loadTransport({
    fetch: async (_url, init) => ({
      ok: true, status: 200,
      headers: { get: () => null },
      json: async () => ({
        access_token: "at-1", refresh_token: "rt-1",
        expires_in: 3599, scope: "drive.appdata email", token_type: "Bearer",
      }),
    }),
  });
  const result = await transport.exchangeCodeForToken("code-x", "verifier-y", "client-z");
  assert.deepEqual(norm(result), {
    ok: true,
    access_token: "at-1",
    refresh_token: "rt-1",
    expires_in: 3599,
    scope: "drive.appdata email",
  });
  assert.equal(fetchCalls.length, 1);
  assert.equal(fetchCalls[0].url, "/oauth/token");
  assert.equal(fetchCalls[0].init.method, "POST");
  assert.equal(fetchCalls[0].init.headers["Content-Type"], "application/x-www-form-urlencoded");
  // body는 URLSearchParams 인스턴스 — string으로 변환해서 검증
  const body = fetchCalls[0].init.body.toString();
  assert.match(body, /grant_type=authorization_code/);
  assert.match(body, /code=code-x/);
  assert.match(body, /code_verifier=verifier-y/);
  assert.match(body, /client_id=client-z/);
  assert.match(body, /redirect_uri=http%3A%2F%2Flocalhost%3A8080%2F/);
  // client_secret은 nginx 프록시가 server-side에서 주입 — body에 없어야 함
  assert.doesNotMatch(body, /client_secret/);
});

test("16. exchangeCodeForToken: HTTP 400 + invalid_grant → 구조화된 실패", async () => {
  const { transport } = loadTransport({
    fetch: async () => ({
      ok: false, status: 400,
      headers: { get: () => null },
      json: async () => ({ error: "invalid_grant", error_description: "..." }),
    }),
  });
  const result = await transport.exchangeCodeForToken("c", "v", "id");
  assert.deepEqual(norm(result), { ok: false, status: 400, error: "invalid_grant" });
});

test("17. exchangeCodeForToken: 네트워크 실패 → {ok:false, status:0, error:'network'}", async () => {
  const { transport } = loadTransport({
    fetch: async () => { throw new Error("network down"); },
  });
  const result = await transport.exchangeCodeForToken("c", "v", "id");
  assert.deepEqual(norm(result), { ok: false, status: 0, error: "network" });
});

test("18. exchangeCodeForToken: 응답 JSON 파싱 실패해도 throw 안 함", async () => {
  const { transport } = loadTransport({
    fetch: async () => ({
      ok: true, status: 200,
      headers: { get: () => null },
      json: async () => { throw new Error("not json"); },
    }),
  });
  const result = await transport.exchangeCodeForToken("c", "v", "id");
  // ok:true이지만 빈 응답으로 처리
  assert.equal(result.ok, true);
  assert.equal(result.access_token, "");
  assert.equal(result.refresh_token, "");
});

// ── refreshAccessToken ───────────────────────────────────────────────────────

test("19. refreshAccessToken: 정상 갱신 (rotation 없음) → refresh_token=null", async () => {
  const { transport, fetchCalls } = loadTransport({
    fetch: async (_url, _init) => ({
      ok: true, status: 200,
      headers: { get: () => null },
      json: async () => ({ access_token: "at-2", expires_in: 3600 }),
    }),
  });
  const result = await transport.refreshAccessToken("rt-stored", "client-z");
  assert.deepEqual(norm(result), {
    ok: true,
    access_token: "at-2",
    refresh_token: null, // ← 응답에 없으면 null, 호출자는 기존 값 보존
    expires_in: 3600,
    scope: "", // 응답에 없으면 빈 글자(ADR-094 §1)
  });
  const body = fetchCalls[0].init.body.toString();
  assert.match(body, /grant_type=refresh_token/);
  assert.match(body, /refresh_token=rt-stored/);
  assert.match(body, /client_id=client-z/);
  // client_secret은 nginx 프록시가 server-side에서 주입 — body에 없어야 함
  assert.doesNotMatch(body, /client_secret/);
});

test("19b. refreshAccessToken: 응답의 범위를 돌려준다(`profile`을 받았는지, ADR-094 §1)", async () => {
  const scope = "https://www.googleapis.com/auth/drive.appdata https://www.googleapis.com/auth/userinfo.profile";
  const { transport } = loadTransport({
    fetch: async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => ({ access_token: "at-2", expires_in: 3600, scope }) }),
  });
  assert.equal((await transport.refreshAccessToken("rt", "c")).scope, scope);
  const odd = loadTransport({
    fetch: async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => ({ access_token: "at-2", scope: 3 }) }),
  });
  assert.equal((await odd.transport.refreshAccessToken("rt", "c")).scope, "", "글자가 아니면 빈 글자");
});

test("20. refreshAccessToken: rotation 있음 → 새 refresh_token 반환", async () => {
  const { transport } = loadTransport({
    fetch: async () => ({
      ok: true, status: 200,
      headers: { get: () => null },
      json: async () => ({
        access_token: "at-3",
        refresh_token: "rt-rotated",
        expires_in: 3600,
      }),
    }),
  });
  const result = await transport.refreshAccessToken("rt-old", "client");
  assert.equal(result.ok, true);
  assert.equal(result.refresh_token, "rt-rotated");
});

test("21. refreshAccessToken: invalid_grant (refresh token 만료) → 구조화된 실패", async () => {
  const { transport } = loadTransport({
    fetch: async () => ({
      ok: false, status: 400,
      headers: { get: () => null },
      json: async () => ({ error: "invalid_grant" }),
    }),
  });
  const result = await transport.refreshAccessToken("rt-expired", "client");
  assert.deepEqual(norm(result), { ok: false, status: 400, error: "invalid_grant" });
});

test("22. refreshAccessToken: 네트워크 실패 → {ok:false, status:0, error:'network'}", async () => {
  const { transport } = loadTransport({
    fetch: async () => { throw new Error("offline"); },
  });
  const result = await transport.refreshAccessToken("rt", "id");
  assert.deepEqual(norm(result), { ok: false, status: 0, error: "network" });
});

test("23. refreshAccessToken: refresh_token이 빈 문자열로 와도 null로 정규화", async () => {
  const { transport } = loadTransport({
    fetch: async () => ({
      ok: true, status: 200,
      headers: { get: () => null },
      json: async () => ({ access_token: "at", refresh_token: "", expires_in: 3600 }),
    }),
  });
  const result = await transport.refreshAccessToken("rt", "id");
  // 빈 문자열은 "rotation 없음"과 동일하게 처리 — 호출자는 기존 값 유지
  assert.equal(result.refresh_token, null);
});

// 「파일도 삭제」의 401 갱신은 동기화 잠금 안에서 이 요청을 기다린다. 답이 없으면 다른 탭이 모두 기다리므로, 드라이브
// 요청과 같이 30초가 지나면 중단하고 네트워크 실패와 같은 값으로 끝낸다(상태 기계는 그 값을 OFFLINE으로 읽는다).
test("23b. refreshAccessToken: 답이나 본문이 오지 않으면 30초 뒤 요청을 취소하고 네트워크 실패로 끝낸다", async () => {
  const never = () => new Promise(() => {});
  const cases = [
    ["no answer", (_url, init) => { signals.push(init.signal); return never(); }],
    ["no body", async (_url, init) => {
      signals.push(init.signal);
      return { ok: true, status: 200, headers: { get: () => null }, json: never };
    }],
  ];
  /** @type {AbortSignal[]} */
  const signals = [];
  for (const [name, fetch] of cases) {
    /** @type {(() => void)[]} */
    const timers = [];
    const { transport, ctx } = loadTransport({ fetch });
    ctx.setTimeout = (fn, delay) => { assert.equal(delay, 30_000, name); timers.push(fn); return timers.length; };
    ctx.clearTimeout = () => {};
    let settled = false;
    const pending = transport.refreshAccessToken("rt", "id").then((r) => { settled = true; return r; });
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
    assert.equal(settled, false, `${name}: 30초 전에는 기다린다`);
    assert.equal(timers.length, 1, name);
    timers[0]();
    assert.deepEqual(norm(await pending), { ok: false, status: 0, error: "network" }, name);
    assert.equal(signals.at(-1)?.aborted, true, `${name}: 보낸 요청은 취소한다`);
  }
});

// ── Drive REST — 실패를 「없음」 · 「성공」과 같은 값으로 돌려주지 않는다 ─────────
// coding-pitfalls §28. 파일 찾기는 「없음」(2xx · fileId null)과 「실패」(그 밖의 status, 0 = 네트워크 ·
// 읽지 못한 응답)를 가르고, 본문을 읽지 못한 2xx 내려받기는 status 0(실패)이다.

/** @param {number} status @param {() => Promise<unknown>} json */
const driveResponse = (status, json) => async () => ({
  ok: status >= 200 && status < 300, status,
  headers: { get: () => null },
  json,
});

// ── User info (ADR-082 §3) ───────────────────────────────────────────────────
// 동기화는 토큰의 계정(`sub`)을 판단한 뒤에 한다. 상태 기계가 결과를 기다리므로 예외를 내지 않고, 답이 없으면 15초에
// 끝난다.

test("28. fetchUserInfo는 sub과 email을 돌려주고 실패해도 예외를 내지 않는다", async () => {
  const ok = loadTransport({ fetch: driveResponse(200, async () => ({ sub: "1234", email: "a@example.com" })) });
  assert.deepEqual(norm(await ok.transport.fetchUserInfo("t")), { ok: true, status: 200, email: "a@example.com", sub: "1234", name: null, picture: null });
  assert.equal(ok.fetchCalls[0].init.headers.Authorization, "Bearer t");
  const noSub = loadTransport({ fetch: driveResponse(200, async () => ({ email: "a@example.com" })) });
  assert.deepEqual(norm(await noSub.transport.fetchUserInfo("t")), { ok: true, status: 200, email: "a@example.com", sub: null, name: null, picture: null },
    "sub이 없는 답도 성공이다 — 상태 기계가 그 세션의 동기화를 멈춘다");
  // The `profile` scope adds the name and the picture's address (ADR-094 §1, §2); a value that is no string reads as null.
  const withProfile = loadTransport({ fetch: driveResponse(200, async () => ({
    sub: "1234", email: "a@example.com", name: "홍길동", picture: "https://lh3.googleusercontent.com/a/x=s96-c",
  })) });
  assert.deepEqual(norm(await withProfile.transport.fetchUserInfo("t")), {
    ok: true, status: 200, email: "a@example.com", sub: "1234", name: "홍길동", picture: "https://lh3.googleusercontent.com/a/x=s96-c",
  });
  const odd = loadTransport({ fetch: driveResponse(200, async () => ({ sub: "1234", email: "a@example.com", name: 3, picture: "" })) });
  assert.deepEqual(norm(await odd.transport.fetchUserInfo("t")),
    { ok: true, status: 200, email: "a@example.com", sub: "1234", name: null, picture: null });
  for (const status of [401, 503]) {
    const failed = loadTransport({ fetch: driveResponse(status, async () => ({ error: "x" })) });
    assert.deepEqual(norm(await failed.transport.fetchUserInfo("t")), { ok: false, status, email: null, sub: null, name: null, picture: null });
  }
  const network = loadTransport({ fetch: async () => { throw new TypeError("Failed to fetch"); } });
  assert.deepEqual(norm(await network.transport.fetchUserInfo("t")), { ok: false, status: 0, email: null, sub: null, name: null, picture: null });
  const unreadable = loadTransport({ fetch: driveResponse(200, async () => { throw new SyntaxError("cut"); }) });
  assert.deepEqual(norm(await unreadable.transport.fetchUserInfo("t")), { ok: false, status: 0, email: null, sub: null, name: null, picture: null });
});

test("29. fetchUserInfo는 15초 안에 답이 없으면 status 0으로 끝내고 요청을 취소한다", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  /** @type {AbortSignal | undefined} */
  let signal;
  const { transport } = loadTransport({
    fetch: (_url, init) => { signal = init.signal; return new Promise(() => {}); },
  });
  let result = null;
  void transport.fetchUserInfo("t").then((r) => { result = r; });
  await new Promise((r) => setImmediate(r));
  t.mock.timers.tick(14_999);
  await new Promise((r) => setImmediate(r));
  assert.equal(result, null, "15초 전에는 기다린다");
  t.mock.timers.tick(1);
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(norm(result), { ok: false, status: 0, email: null, sub: null, name: null, picture: null });
  assert.equal(signal?.aborted, true, "보낸 요청은 취소한다");
});

// ── Drive files (2단계 계획 작업 3) ──────────────────────────────────────────
// 기기마다 기능별 파일: appDataFolder의 모든 파일을 쪽마다 읽고, 받고, 올리고, 지운다. 드라이브 요청은 모두
// DRIVE_TIMEOUT_MS(30초)가 지나면 중단하고 status 0으로 끝낸다.

/** A fetch that answers each call with the next of `pages` ([status, body]), recording URLs. */
const pagedFetch = (pages) => {
  let i = 0;
  return async () => {
    const [status, body] = pages[Math.min(i++, pages.length - 1)];
    return { ok: status >= 200 && status < 300, status, headers: { get: () => null }, json: async () => body };
  };
};

test("30. listAppFiles reads every page", async () => {
  const { transport, fetchCalls } = loadTransport({
    fetch: pagedFetch([
      [200, { nextPageToken: "p2", files: [
        { id: "A", name: "bookmarks-x.json", md5Checksum: "m1", version: "3", modifiedTime: "2026-12-15T00:00:00Z", createdTime: "2026-12-01T00:00:00Z" },
        { id: 7, name: "bad-id.json" },
        { id: "N" },
      ] }],
      [200, { files: [{ id: "B", name: "sync.json", md5Checksum: 5, version: "9" }] }],
    ]),
  });
  const res = norm(await transport.listAppFiles("t"));
  assert.equal(res.status, 200);
  assert.deepEqual(res.files, [
    { id: "A", name: "bookmarks-x.json", md5: "m1", version: "3", modifiedTime: "2026-12-15T00:00:00Z", createdTime: "2026-12-01T00:00:00Z" },
    { id: "B", name: "sync.json", md5: null, version: "9", modifiedTime: null, createdTime: null },
  ], "id와 이름이 문자열이 아닌 건은 건너뛰고, 형식이 틀린 칸은 null");
  assert.equal(fetchCalls.length, 2);
  assert.equal(new URL(fetchCalls[0].url).searchParams.get("pageToken"), null);
  assert.equal(new URL(fetchCalls[1].url).searchParams.get("pageToken"), "p2");
  assert.equal(fetchCalls[0].init.headers.Authorization, "Bearer t");
});

test("31. a failed second page fails the listing", async () => {
  const failed = loadTransport({ fetch: pagedFetch([[200, { nextPageToken: "p2", files: [{ id: "A", name: "a" }] }], [503, {}]]) });
  assert.deepEqual(norm(await failed.transport.listAppFiles("t")), { status: 503, files: [] });
  const unreadable = loadTransport({
    fetch: driveResponse(200, async () => { throw new SyntaxError("cut"); }),
  });
  assert.deepEqual(norm(await unreadable.transport.listAppFiles("t")), { status: 0, files: [] }, "읽지 못한 본문은 0");
  const network = loadTransport({ fetch: async () => { throw new TypeError("Failed to fetch"); } });
  assert.deepEqual(norm(await network.transport.listAppFiles("t")), { status: 0, files: [] });
});

test("32. the list asks for md5Checksum, version, modifiedTime and createdTime", async () => {
  const { transport, fetchCalls } = loadTransport({ fetch: pagedFetch([[200, { files: [] }]]) });
  assert.deepEqual(norm(await transport.listAppFiles("t")), { status: 200, files: [] });
  const url = new URL(fetchCalls[0].url);
  assert.equal(url.origin + url.pathname, "https://www.googleapis.com/drive/v3/files");
  assert.equal(url.searchParams.get("spaces"), "appDataFolder");
  assert.equal(url.searchParams.get("pageSize"), "1000");
  assert.equal(url.searchParams.get("fields"), "nextPageToken,files(id,name,md5Checksum,version,modifiedTime,createdTime)");
  assert.equal(url.searchParams.has("q"), false, "이름으로 거르지 않고 모두 읽는다");
});

test("33. downloadFile returns the body, a failure's status, and 0 for an unreadable 2xx", async () => {
  const ok = loadTransport({ fetch: driveResponse(200, async () => ({ schemaVersion: 1 })) });
  assert.deepEqual(norm(await ok.transport.downloadFile("t", "fid")), { status: 200, body: { schemaVersion: 1 } });
  assert.equal(ok.fetchCalls[0].url, "https://www.googleapis.com/drive/v3/files/fid?alt=media");
  const failed = loadTransport({ fetch: driveResponse(401, async () => ({})) });
  assert.deepEqual(norm(await failed.transport.downloadFile("t", "fid")), { status: 401, body: null });
  // A 2xx whose body is no JSON is marked, so the cycle can log it; it is still a failed download.
  const unreadable = loadTransport({ fetch: driveResponse(200, async () => { throw new SyntaxError("Unexpected token"); }) });
  assert.deepEqual(norm(await unreadable.transport.downloadFile("t", "fid")), { status: 0, body: null, unreadable: true });
  // A body cut while it was read is a network failure, not a damaged file.
  const cut = loadTransport({ fetch: driveResponse(200, async () => { throw new TypeError("network error"); }) });
  assert.deepEqual(norm(await cut.transport.downloadFile("t", "fid")), { status: 0, body: null });
});

test("34. uploadFile creates with name and parent and returns id, version and md5", async () => {
  const { transport, fetchCalls } = loadTransport({
    fetch: driveResponse(200, async () => ({ id: "fid-new", version: "1", md5Checksum: "abc" })),
  });
  const res = norm(await transport.uploadFile("t", { name: "bookmarks-x.json", text: '{"a":1}' }));
  assert.deepEqual(res, { ok: true, status: 200, file: { id: "fid-new", version: "1", md5: "abc" } });
  const call = fetchCalls[0];
  assert.equal(call.init.method, "POST");
  assert.equal(call.url, "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,version,md5Checksum");
  assert.equal(call.init.headers.Authorization, "Bearer t");
  assert.deepEqual(JSON.parse(await call.init.body.get("metadata").text()), { name: "bookmarks-x.json", parents: ["appDataFolder"] });
  assert.equal(await call.init.body.get("file").text(), '{"a":1}');
  const unreadable = loadTransport({ fetch: driveResponse(200, async () => { throw new SyntaxError("cut"); }) });
  assert.deepEqual(norm(await unreadable.transport.uploadFile("t", { name: "n", text: "{}" })), { ok: true, status: 200, file: null },
    "본문을 읽지 못해도 올리기는 됐다");
});

test("35. uploadFile updates by id and passes a 404 through", async () => {
  const { transport, fetchCalls } = loadTransport({
    fetch: driveResponse(200, async () => ({ id: "fid", version: "8", md5Checksum: "m8" })),
  });
  const res = norm(await transport.uploadFile("t", { id: "fid", name: "bookmarks-x.json", text: '{"b":2}' }));
  assert.deepEqual(res, { ok: true, status: 200, file: { id: "fid", version: "8", md5: "m8" } });
  const call = fetchCalls[0];
  assert.equal(call.init.method, "PATCH");
  assert.equal(call.url, "https://www.googleapis.com/upload/drive/v3/files/fid?uploadType=media&fields=id,version,md5Checksum");
  assert.equal(call.init.body, '{"b":2}');
  assert.equal(call.init.headers["Content-Type"], "application/json");
  const gone = loadTransport({ fetch: driveResponse(404, async () => ({ error: {} })) });
  assert.deepEqual(norm(await gone.transport.uploadFile("t", { id: "fid", name: "n", text: "{}" })), { ok: false, status: 404, file: null });
  const network = loadTransport({ fetch: async () => { throw new TypeError("Failed to fetch"); } });
  assert.deepEqual(norm(await network.transport.uploadFile("t", { name: "n", text: "{}" })), { ok: false, status: 0, file: null });
});

test("36. deleteFile deletes by id; the sync.json lookup and its delete are gone (2단계 작업 7)", async () => {
  const { transport, fetchCalls } = loadTransport({ fetch: driveResponse(204, async () => ({})) });
  assert.deepEqual(norm(await transport.deleteFile("t", "fid")), { ok: true, status: 204 });
  assert.equal(fetchCalls[0].init.method, "DELETE");
  assert.equal(fetchCalls[0].url, "https://www.googleapis.com/drive/v3/files/fid");
  assert.equal(transport.deleteSyncFile, undefined);
  assert.equal(transport.findSyncFileId, undefined);
});

test("37. a request that never answers ends with status 0 after DRIVE_TIMEOUT_MS", async () => {
  /** @type {{ delay: number }[]} */
  const timers = [];
  /** @type {AbortSignal[]} */
  const signals = [];
  const { transport, ctx } = loadTransport({
    fetch: (_url, init) => { signals.push(init.signal); return new Promise(() => {}); },
  });
  assert.equal(transport.DRIVE_TIMEOUT_MS, 30_000);
  // The time limit fires at once: every call below would otherwise wait forever.
  ctx.setTimeout = (fn, delay) => { timers.push({ delay }); fn(); return 0; };
  assert.deepEqual(norm(await transport.listAppFiles("t")), { status: 0, files: [] });
  assert.deepEqual(norm(await transport.downloadFile("t", "fid")), { status: 0, body: null });
  assert.deepEqual(norm(await transport.uploadFile("t", { name: "n", text: "{}" })), { ok: false, status: 0, file: null });
  assert.deepEqual(norm(await transport.uploadFile("t", { id: "fid", name: "n", text: "{}" })), { ok: false, status: 0, file: null });
  assert.deepEqual(norm(await transport.deleteFile("t", "fid")), { ok: false, status: 0 });
  assert.equal(timers.length, 5);
  assert.ok(timers.every((t) => t.delay === 30_000), "모두 30초");
  assert.equal(signals.length, 5);
  assert.ok(signals.every((s) => s?.aborted === true), "보낸 요청은 모두 취소한다");
});

// 2단계 계획 「검토할 곳」 3: the sync lock is held for the whole cycle, so a request whose answer starts and then stops
// must still end, or the other tabs would wait for ever. The headers arrive (fetch resolves) and the body never does.
test("38. a body that never finishes ends with status 0 after DRIVE_TIMEOUT_MS; driveFetch, which has no limit of its own, is not exported", async () => {
  /** @type {(() => void)[]} */
  const timers = [];
  const { transport, ctx } = loadTransport({
    fetch: async () => ({ ok: true, status: 200, headers: { get: () => null }, json: () => new Promise(() => {}) }),
  });
  ctx.setTimeout = (fn, delay) => { assert.equal(delay, 30_000); timers.push(fn); return timers.length; };
  ctx.clearTimeout = () => {};
  assert.equal(transport.driveFetch, undefined, "callers outside could not get the time limit");
  const calls = [
    ["listAppFiles", () => transport.listAppFiles("t"), { status: 0, files: [] }],
    ["downloadFile", () => transport.downloadFile("t", "fid"), { status: 0, body: null }],
    ["uploadFile create", () => transport.uploadFile("t", { name: "n", text: "{}" }), { ok: false, status: 0, file: null }],
    ["uploadFile update", () => transport.uploadFile("t", { id: "fid", name: "n", text: "{}" }), { ok: false, status: 0, file: null }],
  ];
  for (const [name, call, want] of calls) {
    timers.length = 0;
    let settled = false;
    const pending = call().then((r) => { settled = true; return r; });
    for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
    assert.equal(settled, false, `${name}: still reading the body`);
    assert.equal(timers.length, 1, name);
    timers[0]();
    assert.deepEqual(norm(await pending), want, name);
  }
});

// ── The change list (ADR-081 §2) ─────────────────────────────────────────────
// 받기만 하는 동기화가 목록을 받기 전에 바뀐 것이 있는지만 묻는다. 시작 페이지 토큰(`startPageToken`)과 변경 목록.

test("39. getStartPageToken asks changes/startPageToken and returns its startPageToken; a failure or a body without one has none", async () => {
  const ok = loadTransport({ fetch: driveResponse(200, async () => ({ kind: "drive#startPageToken", startPageToken: "1234" })) });
  assert.deepEqual(norm(await ok.transport.getStartPageToken("t")), { status: 200, token: "1234", reason: null });
  assert.equal(ok.fetchCalls[0].url, "https://www.googleapis.com/drive/v3/changes/startPageToken");
  assert.equal(ok.fetchCalls[0].init.headers.Authorization, "Bearer t");
  assert.equal(ok.fetchCalls[0].init.method, "GET");
  const failed = loadTransport({ fetch: driveResponse(401, async () => ({})) });
  assert.deepEqual(norm(await failed.transport.getStartPageToken("t")), { status: 401, token: null, reason: null });
  for (const body of [{ kind: "drive#startPageToken" }, { startPageToken: 5 }, { startPageToken: "" }, null, []]) {
    const malformed = loadTransport({ fetch: driveResponse(200, async () => body) });
    assert.deepEqual(norm(await malformed.transport.getStartPageToken("t")), { status: 200, token: null, reason: null }, JSON.stringify(body));
  }
  // No JSON is a malformed answer; a body cut while it was read is a network failure.
  const unreadable = loadTransport({ fetch: driveResponse(200, async () => { throw new SyntaxError("Unexpected token"); }) });
  assert.deepEqual(norm(await unreadable.transport.getStartPageToken("t")), { status: 200, token: null, reason: null });
  const cut = loadTransport({ fetch: driveResponse(200, async () => { throw new TypeError("network error"); }) });
  assert.deepEqual(norm(await cut.transport.getStartPageToken("t")), { status: 0, token: null, reason: null });
  const network = loadTransport({ fetch: async () => { throw new TypeError("Failed to fetch"); } });
  assert.deepEqual(norm(await network.transport.getStartPageToken("t")), { status: 0, token: null, reason: null });
});

test("40. checkChanges asks the change list from the page token: nothing changed gives newStartPageToken; a malformed 200 is a failure that keeps its status", async () => {
  const quiet = loadTransport({ fetch: driveResponse(200, async () => ({ kind: "drive#changeList", newStartPageToken: "1240", changes: [] })) });
  assert.deepEqual(norm(await quiet.transport.checkChanges("t", "12/34")), { status: 200, changed: false, next: "1240", pages: 1, reason: null });
  const url = new URL(quiet.fetchCalls[0].url);
  assert.equal(url.origin + url.pathname, "https://www.googleapis.com/drive/v3/changes");
  assert.deepEqual([...url.searchParams.keys()], ["pageToken", "spaces", "pageSize", "fields"]);
  assert.equal(url.searchParams.get("pageToken"), "12/34", "토큰은 인코딩해 보낸다");
  assert.equal(url.searchParams.get("spaces"), "appDataFolder");
  assert.equal(url.searchParams.get("pageSize"), "100");
  assert.equal(url.searchParams.get("fields"), "newStartPageToken,nextPageToken,changes(fileId)");
  assert.equal(quiet.fetchCalls[0].init.headers.Authorization, "Bearer t");

  for (const body of [
    { changes: [{ fileId: "f" }], newStartPageToken: "9" },
    { changes: [{ fileId: "f" }], nextPageToken: "8" },
  ]) {
    const changed = loadTransport({ fetch: driveResponse(200, async () => body) });
    assert.deepEqual(norm(await changed.transport.checkChanges("t", "1")), { status: 200, changed: true, next: null, pages: 1, reason: null }, JSON.stringify(body));
  }
  for (const status of [400, 401, 403, 404, 410, 429, 500]) {
    const failed = loadTransport({ fetch: driveResponse(status, async () => ({ error: {} })) });
    assert.deepEqual(norm(await failed.transport.checkChanges("t", "1")), { status, changed: null, next: null, pages: 1, reason: null }, String(status));
  }
  for (const body of [{ kind: "drive#changeList" }, { changes: [] }, { changes: [], newStartPageToken: "" }, { changes: {}, newStartPageToken: "9" }, null, "x"]) {
    const malformed = loadTransport({ fetch: driveResponse(200, async () => body) });
    assert.deepEqual(norm(await malformed.transport.checkChanges("t", "1")), { status: 200, changed: null, next: null, pages: 1, reason: null }, JSON.stringify(body));
  }
  // No JSON is a malformed answer; a body cut while it was read is a network failure.
  const unreadable = loadTransport({ fetch: driveResponse(200, async () => { throw new SyntaxError("Unexpected token"); }) });
  assert.deepEqual(norm(await unreadable.transport.checkChanges("t", "1")), { status: 200, changed: null, next: null, pages: 1, reason: null });
  const cut = loadTransport({ fetch: driveResponse(200, async () => { throw new TypeError("network error"); }) });
  assert.deepEqual(norm(await cut.transport.checkChanges("t", "1")), { status: 0, changed: null, next: null, pages: 1, reason: null });
  const network = loadTransport({ fetch: async () => { throw new TypeError("Failed to fetch"); } });
  assert.deepEqual(norm(await network.transport.checkChanges("t", "1")), { status: 0, changed: null, next: null, pages: 1, reason: null });
});

test("41. the change-list requests end with status 0 after DRIVE_TIMEOUT_MS, an answer or a body that never comes alike", async () => {
  for (const fetch of [
    () => new Promise(() => {}),
    async () => ({ ok: true, status: 200, headers: { get: () => null }, json: () => new Promise(() => {}) }),
  ]) {
    /** @type {AbortSignal[]} */
    const signals = [];
    const { transport, ctx } = loadTransport({ fetch: (_url, init) => { signals.push(init.signal); return fetch(); } });
    /** @type {(() => void)[]} */
    const timers = [];
    ctx.setTimeout = (fn, delay) => { assert.equal(delay, 30_000); timers.push(fn); return timers.length; };
    ctx.clearTimeout = () => {};
    for (const [call, want] of [
      [() => transport.getStartPageToken("t"), { status: 0, token: null, reason: null }],
      [() => transport.checkChanges("t", "1"), { status: 0, changed: null, next: null, pages: 1, reason: null }],
    ]) {
      timers.length = 0;
      let settled = false;
      const pending = call().then((r) => { settled = true; return r; });
      for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
      assert.equal(settled, false);
      assert.equal(timers.length, 1);
      timers[0]();
      assert.deepEqual(norm(await pending), want);
    }
    assert.ok(signals.every((s) => s?.aborted === true), "보낸 요청은 취소한다");
  }
});

// The change log is the account's: changes to its other Drive files leave pages that are empty after the appDataFolder
// filter yet carry nextPageToken (PR #959 리뷰). Within one check such pages are followed, at most CHANGE_PAGES_MAX.
test("42. checkChanges follows empty pages: newStartPageToken after them is nothing changed, a change on a later page or more than five pages is changed", async () => {
  const pages = (bodies) => {
    let i = 0;
    return async () => ({ ok: true, status: 200, headers: { get: () => null }, json: async () => bodies[Math.min(i++, bodies.length - 1)] });
  };
  const empty = (n) => ({ changes: [], nextPageToken: `p${n}` });

  const quiet = loadTransport({ fetch: pages([empty(2), empty(3), { changes: [], newStartPageToken: "9" }]) });
  assert.deepEqual(norm(await quiet.transport.checkChanges("t", "p1")), { status: 200, changed: false, next: "9", pages: 3, reason: null });
  assert.deepEqual(quiet.fetchCalls.map((c) => new URL(c.url).searchParams.get("pageToken")), ["p1", "p2", "p3"]);

  const second = loadTransport({ fetch: pages([empty(2), { changes: [{ fileId: "f" }], nextPageToken: "p3" }]) });
  assert.deepEqual(norm(await second.transport.checkChanges("t", "p1")), { status: 200, changed: true, next: null, pages: 2, reason: null });
  assert.equal(second.fetchCalls.length, 2, "변경을 보면 더 읽지 않는다");

  assert.equal(quiet.transport.CHANGE_PAGES_MAX, 5);
  const many = loadTransport({ fetch: pages([empty(2), empty(3), empty(4), empty(5), empty(6), empty(7)]) });
  assert.deepEqual(norm(await many.transport.checkChanges("t", "p1")), { status: 200, changed: true, next: null, pages: 5, reason: null },
    "다섯 쪽을 읽고도 다음 쪽이 있으면 바뀐 것으로 본다");
  assert.equal(many.fetchCalls.length, 5);

  // A later page that fails fails the check, with that page's status.
  let n = 0;
  const failing = loadTransport({ fetch: async () => (n++ === 0
    ? { ok: true, status: 200, headers: { get: () => null }, json: async () => empty(2) }
    : { ok: false, status: 503, headers: { get: () => null }, json: async () => ({}) }) });
  assert.deepEqual(norm(await failing.transport.checkChanges("t", "p1")), { status: 503, changed: null, next: null, pages: 2, reason: null });
});

test("43. a 403 carries Drive's error reason, and asksToWait tells a network failure, 429, 5xx and a 403 rate limit from the rest", async () => {
  const limited = { error: { code: 403, errors: [{ domain: "usageLimits", reason: "userRateLimitExceeded" }], status: "PERMISSION_DENIED" } };
  const check = loadTransport({ fetch: driveResponse(403, async () => limited) });
  assert.deepEqual(norm(await check.transport.checkChanges("t", "1")), { status: 403, changed: null, next: null, pages: 1, reason: "userRateLimitExceeded" });
  const start = loadTransport({ fetch: driveResponse(403, async () => limited) });
  assert.deepEqual(norm(await start.transport.getStartPageToken("t")), { status: 403, token: null, reason: "userRateLimitExceeded" });
  const other = loadTransport({ fetch: driveResponse(403, async () => ({ error: { errors: [{ reason: "insufficientPermissions" }] } })) });
  assert.equal((await other.transport.checkChanges("t", "1")).reason, "insufficientPermissions");
  const odd = loadTransport({ fetch: driveResponse(403, async () => ({ error: { errors: [{ reason: "not a word!" }] } })) });
  assert.equal((await odd.transport.checkChanges("t", "1")).reason, null, "낱말 하나가 아니면 적지 않는다");
  const noBody = loadTransport({ fetch: driveResponse(403, async () => { throw new SyntaxError("no body"); }) });
  assert.equal((await noBody.transport.checkChanges("t", "1")).reason, null);
  // A 403 whose body is cut while it is read may be a rate limit: a network failure (status 0), so the pull waits rather
  // than read it as another 403 and list (PR #959 리뷰).
  const cut = loadTransport({ fetch: driveResponse(403, async () => { throw new TypeError("network error"); }) });
  assert.deepEqual(norm(await cut.transport.checkChanges("t", "1")), { status: 0, changed: null, next: null, pages: 1, reason: null });
  const cutStart = loadTransport({ fetch: driveResponse(403, async () => { throw new TypeError("network error"); }) });
  assert.deepEqual(norm(await cutStart.transport.getStartPageToken("t")), { status: 0, token: null, reason: null });

  const T = check.transport;
  for (const [status, reason] of [[0, null], [429, null], [500, null], [503, null], [403, "rateLimitExceeded"], [403, "userRateLimitExceeded"]]) {
    assert.equal(T.asksToWait(status, reason), true, `${status} ${reason}`);
  }
  for (const [status, reason] of [[200, null], [400, null], [401, null], [403, null], [403, "insufficientPermissions"], [404, null], [410, null]]) {
    assert.equal(T.asksToWait(status, reason), false, `${status} ${reason}`);
  }
});
