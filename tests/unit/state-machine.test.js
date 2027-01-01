// ── state-machine.js unit tests ─────────────────────────────────────────────
// Run with: node --test tests/unit/state-machine.test.js
//
// Phase 2h 단계 4 이후 — 단일 PKCE 경로. GIS / Implicit Flow / FedCM 의존이
// 사라졌으므로 INITIALIZING / IDENTIFYING / AUTHENTICATING 분기 테스트도 함께
// 사라졌다. 남은 시나리오는 모두 데스크탑/Android/iOS 동일하게 동작한다.
//
// Each test loads a fresh state machine via loadMachine() so closures
// (_state, _ctx, _token) don't bleed between cases. Async _syncCycle settles
// after `drain()` (one setImmediate). Timer-driven tests use useRealTimers:
// false + fireAllTimers().
//
// 2단계(작업 6)부터 동기화 한 번의 차례는 cycle.js(syncCycle.run)가 맡는다. 1-107의 기계는 사이클을 하네스의 가짜
// (makeCycleStub)로 바꿔, 그 결과(done, fail, ended)가 어떤 상태와 이벤트가 되는지, 잠금과 계정 판단을 본다. 사이클의 안쪽
// (목록, 받기, 병합, 올리기)은 tests/unit/cycle.test.js가 본다. 108부터는 실제 모듈을 페이지마다 싣는 하네스(loadAccountPage)다.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  loadMachine,
  REDIRECT_ATTEMPTS_KEY,
  SYNC_ENABLED_KEY,
  MAX_REDIRECT_ATTEMPTS,
  SYNC_LOCK_NAME,
  DONE,
  FAIL,
  ENDED,
  heldCycle,
  makeCycleStub,
  makeFakeLocks,
  makeAccountWorld,
  loadAccountPage,
  startAccountPage,
} from "./harness.js";

// ── Group 1: 초기 상태 + ENABLE 분기 ─────────────────────────────────────────

test("1. 초기 상태는 DISABLED", () => {
  const { machine } = loadMachine();
  assert.equal(machine.getState(), "DISABLED");
  assert.equal(machine.isEnabled(), false);
  assert.equal(machine.isAuthenticated(), false);
});

test("2. enable() + IDB 비어있음 → 비동기로 NEEDS_CONSENT 진입", async () => {
  // Phase 2h 단계 4: GIS 폴백이 사라졌으므로 cold start에 refresh token이 없으면
  // 다른 경로 없이 곧장 NEEDS_CONSENT로 정착해 사용자 제스처를 대기한다.
  const { machine, drain } = loadMachine({ initialRefreshToken: null });
  machine.enable();
  // enable()은 silent refresh를 fire-and-forget로 시작 → IDB 비어있으면 false 반환 →
  // NEEDS_CONSENT 전이는 microtask 이후 발생.
  assert.equal(machine.getState(), "DISABLED", "동기 시점엔 아직 DISABLED");
  await drain(3);
  assert.equal(machine.getState(), "NEEDS_CONSENT");
});

test("3. enable() + IDB에 refresh token 있음 → 백그라운드 갱신 → IDLE/SYNCING", async () => {
  const { machine, drain } = loadMachine({
    initialRefreshToken: "rt-stored",
  });
  machine.enable();
  await drain(5);
  const finalState = machine.getState();
  assert.ok(
    finalState === "IDLE" || finalState === "SYNCING",
    `silent refresh 성공 후 IDLE/SYNCING이어야 함, got ${finalState}`,
  );
  assert.equal(machine.isAuthenticated(), true);
});

test("4. enable() 중 disable() → DISABLED 유지 (silent refresh 결과 폐기)", async () => {
  // refreshAccessToken을 hold한 채로 disable()을 호출 → race window
  let resolveRefresh;
  const refreshPromise = new Promise((r) => { resolveRefresh = r; });
  const { machine, drain } = loadMachine({
    initialRefreshToken: "rt-pending",
    overrideStubs: {
      T: { refreshAccessToken: () => refreshPromise },
    },
  });
  machine.enable();
  machine.disable();
  assert.equal(machine.getState(), "DISABLED");
  resolveRefresh({ ok: true, access_token: "at-x", refresh_token: null, expires_in: 3600 });
  await drain(3);
  assert.equal(machine.getState(), "DISABLED", "silent refresh 결과 폐기");
  assert.equal(machine.isAuthenticated(), false);
});

// ── Group 2: silent refresh 결과 분기 ────────────────────────────────────────

test("5. silent refresh 성공 + rotation 토큰 → IDB 새 값으로 갱신", async () => {
  const { machine, drain, stubs } = loadMachine({
    initialRefreshToken: "rt-old",
    refreshResult: {
      ok: true, access_token: "at-new", refresh_token: "rt-rotated", expires_in: 3600,
    },
  });
  machine.enable();
  await drain(5);
  assert.equal(stubs.refreshStore._peek(), "rt-rotated", "rotation 결과가 IDB에 반영");
  assert.equal(stubs.refreshStore._calls.save, 1);
  assert.equal(JSON.stringify(stubs.refreshStore._calls.saveOpts), JSON.stringify([{ replacing: "rt-old" }]), "바꾸는 토큰을 알려 그 토큰의 지움 표시를 잇는다");
  assert.ok(stubs.L.entries.some((e) => e.event === "REFRESH_TOKEN_ROTATED"));
});

test("5-1. rotation 저장을 지움 표시가 막으면(그사이 연결 해제) 저장했다고 기록하지 않는다", async () => {
  const { machine, drain, stubs } = loadMachine({
    overrideStubs: {
      refreshStore: {
        saveRefreshToken: async () => false,
        loadRefreshToken: async () => "rt-old",
        clearRefreshToken: async () => {},
      },
    },
    refreshResult: {
      ok: true, access_token: "at-new", refresh_token: "rt-rotated", expires_in: 3600,
    },
  });
  machine.enable();
  await drain(5);
  const events = stubs.L.entries.map((e) => e.event);
  assert.ok(events.includes("ROTATION_SAVE_SKIPPED"));
  assert.ok(!events.includes("REFRESH_TOKEN_ROTATED"));
});

test("6. silent refresh 성공 + rotation 없음 → 기존 IDB 값 보존", async () => {
  const { machine, drain, stubs } = loadMachine({
    initialRefreshToken: "rt-keep",
    refreshResult: {
      ok: true, access_token: "at-new", refresh_token: null, expires_in: 3600,
    },
  });
  machine.enable();
  await drain(5);
  assert.equal(stubs.refreshStore._peek(), "rt-keep", "rotation 없으면 기존 값 유지");
  assert.equal(stubs.refreshStore._calls.save, 0, "save 미호출 (덮어쓰기 방지)");
});

test("7. silent refresh invalid_grant → IDB clear + NEEDS_CONSENT (스낵바 없음)", async () => {
  let snackbarCalls = 0;
  const { machine, drain, stubs, ctx } = loadMachine({
    initialRefreshToken: "rt-expired",
    refreshResult: { ok: false, status: 400, error: "invalid_grant" },
  });
  ctx._showSyncSnackbar = () => { snackbarCalls++; };
  machine.enable();
  await drain(3);
  assert.equal(machine.getState(), "NEEDS_CONSENT");
  assert.equal(stubs.refreshStore._peek(), null, "IDB clear 됨");
  assert.equal(stubs.refreshStore._calls.clear, 1);
  assert.equal(JSON.stringify(stubs.refreshStore._calls.clearOpts), JSON.stringify([{ failed: "rt-expired" }]), "거절된 그 토큰만 지운다");
  assert.equal(snackbarCalls, 0, "백그라운드 silent 실패는 사용자에 알리지 않음");
});

test("8. silent refresh 5xx → OFFLINE + IDB 보존 (NET_RECOVERED 재시도 대비)", async () => {
  const { machine, drain, stubs } = loadMachine({
    initialRefreshToken: "rt-keep",
    refreshResult: { ok: false, status: 503, error: "http_error" },
  });
  machine.enable();
  await drain(3);
  assert.equal(machine.getState(), "OFFLINE");
  assert.equal(stubs.refreshStore._peek(), "rt-keep", "5xx에는 IDB 보존");
  assert.equal(stubs.refreshStore._calls.clear, 0);
});

// ── Group 3: USER_CONSENT_REQUEST → PKCE redirect ────────────────────────────

test("9. NEEDS_CONSENT + USER_CONSENT_REQUEST → beginRedirectAuth 호출", async () => {
  const beginCalls = [];
  const { machine, drain } = loadMachine({
    initialRefreshToken: null,
    overrideStubs: {
      T: { beginRedirectAuth: async (_clientId, _scope, opts) => { beginCalls.push(opts); } },
    },
  });
  machine.enable();
  await drain(3);
  assert.equal(machine.getState(), "NEEDS_CONSENT");
  machine.dispatch({ type: "USER_CONSENT_REQUEST" });
  assert.equal(beginCalls.length, 1, "리디렉션 1회 호출");
  assert.equal(beginCalls[0]?.prompt, "consent");
});

test("10. USER_CONSENT_REQUEST + attempts ≥ MAX → ERROR + redirect 차단", () => {
  let beginCalls = 0;
  const { machine } = loadMachine({
    initialStorage: { [REDIRECT_ATTEMPTS_KEY]: String(MAX_REDIRECT_ATTEMPTS) },
    overrideStubs: {
      T: { beginRedirectAuth: async () => { beginCalls++; } },
    },
  });
  // ERROR 상태로 부팅한 셈 — NEEDS_CONSENT보다 직접적인 cap 검증 케이스.
  // USER_CONSENT_REQUEST는 모든 비-IDLE/SYNCING 상태에서 _beginRedirect를 호출.
  machine.dispatch({ type: "USER_CONSENT_REQUEST" });
  assert.equal(beginCalls, 0, "cap 초과 시 리디렉션 호출 차단");
  assert.equal(machine.getState(), "ERROR");
});

test("11. IDLE 상태에서 USER_CONSENT_REQUEST → no-op (이미 인증됨)", async () => {
  let beginCalls = 0;
  const { machine, drain } = loadMachine({
    initialRefreshToken: "rt-x",
    overrideStubs: {
      T: { beginRedirectAuth: async () => { beginCalls++; } },
    },
  });
  machine.enable();
  await drain(5);
  // IDLE 도달 후 USER_CONSENT_REQUEST는 무시
  machine.dispatch({ type: "USER_CONSENT_REQUEST" });
  assert.equal(beginCalls, 0, "IDLE에서는 redirect 안 함");
});

// ── Group 4: SYNC_DONE + redirect-attempts 카운터 ────────────────────────────

test("12. SYNC_DONE 시 redirect-attempts 카운터 0으로 리셋", async () => {
  const initial = { [REDIRECT_ATTEMPTS_KEY]: "2" };
  const { machine, localStorage, drain } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: initial,
  });
  machine.enable();
  await drain(5);
  assert.equal(localStorage.getItem(REDIRECT_ATTEMPTS_KEY), "0", "SYNC_DONE 후 리셋");
});

// ── Group 5: 401 → silent refresh 회복 ───────────────────────────────────────

test("13. SYNCING 중 401 + IDB 토큰 있음 → silent refresh → 새 token으로 회복", async () => {
  // 첫 사이클 401, 두 번째 사이클 성공 — production에선 새 access token이 Drive에
  // 받아들여지는 상황을 시뮬레이션. 무한 루프가 안 나는지도 함께 검증.
  const { machine, drain, cycle } = loadMachine({ initialRefreshToken: "rt-stored", cycle: [FAIL("401"), DONE] });
  machine.enable();
  await drain(10);
  assert.equal(machine.getState(), "IDLE", "두 번째 사이클 후 IDLE 정착");
  assert.equal(cycle.calls.length, 2, "첫 401 + 두 번째 성공, 무한 루프 없음");
});

test("14. 401 반복 + silent refresh 매번 성공해도 reAuthFails MAX_REAUTH로 ERROR", async () => {
  // 만성 401 (Drive가 새 token도 거절) — refresh가 성공해도 cap에 걸려야 함.
  const { machine, drain, cycle } = loadMachine({ initialRefreshToken: "rt-x", cycle: Array(10).fill(FAIL("401")) });
  machine.enable();
  await drain(20);
  // MAX_REAUTH=3 → 4번째 401에서 ERROR
  assert.equal(machine.getState(), "ERROR");
  assert.ok(cycle.calls.length <= 5, `cap 작동 검증: 사이클 ${cycle.calls.length}회 (≤ MAX_REAUTH+2)`);
});

test("15. SYNCING 중 401 + IDB 비어있음 → NEEDS_CONSENT", async () => {
  // refresh token이 없으면 fallback PKCE redirect도 자동으로 안 함
  // (페이지 이탈은 사용자 액션이므로 NEEDS_CONSENT에 정착).
  // 401은 acceptRedirectCode에서 강제로 IDLE→SYNCING 진입한 후 시뮬레이션.
  const { machine, drain } = loadMachine({
    initialRefreshToken: null,
    cycle: [FAIL("401")],
    exchangeResult: {
      ok: true, access_token: "at-x", refresh_token: "",
      expires_in: 3600, scope: "drive.appdata",
    },
  });
  // PKCE callback으로 token 주입 → IDLE → SYNCING (refresh token은 빈 문자열이라
  // IDB 저장 안 됨, refreshStore 비어있음 유지)
  await machine.acceptRedirectCode("c", "v");
  await drain(8);
  assert.equal(machine.getState(), "NEEDS_CONSENT", "IDB 비어있음 → NEEDS_CONSENT 폴백");
});

test("16. SYNCING 중 401 + silent refresh invalid → NEEDS_CONSENT", async () => {
  const { machine, drain, stubs } = loadMachine({
    initialRefreshToken: "rt-expired",
    refreshResult: { ok: false, status: 400, error: "invalid_grant" },
    cycle: [FAIL("401")],
  });
  machine.enable();
  await drain(8);
  assert.equal(machine.getState(), "NEEDS_CONSENT");
  assert.equal(stubs.refreshStore._calls.clear, 1, "IDB clear 호출됨");
});

test("17. 401 reauth 진행 중 disable() → DISABLED 유지 (Bugbot PR #54 경쟁 상태 검사)", async () => {
  // 시나리오: SYNCING에서 401 발생 → _kickoff401Reauth가 _attemptSilentRefresh
  // await 중 사용자가 disable() 호출 → silent 경로가 false 반환했을 때
  // NEEDS_CONSENT로 전이하면 안 됨 (사용자 의도 무시).
  let resolveLoad;
  const loadPromise = new Promise((r) => { resolveLoad = r; });
  const refreshStore = {
    saveRefreshToken: async () => {},
    loadRefreshToken: () => loadPromise,
    clearRefreshToken: async () => {},
    _peek: () => null,
    _calls: { save: 0, load: 0, clear: 0 },
  };
  const { machine, drain } = loadMachine({
    cycle: [FAIL("401")],
    exchangeResult: {
      ok: true, access_token: "at", refresh_token: "",
      expires_in: 3600, scope: "drive.appdata",
    },
    overrideStubs: { refreshStore },
  });
  await machine.acceptRedirectCode("c", "v");
  await drain(3);
  // 첫 sync cycle이 401로 _kickoff401Reauth 진입 → loadRefreshToken에서 hold
  machine.disable();
  assert.equal(machine.getState(), "DISABLED", "disable() 즉시 DISABLED");
  resolveLoad(null);
  await drain(5);
  assert.equal(machine.getState(), "DISABLED", "경쟁 상태 검사: DISABLED 유지");
});

// ── Group 6: OFFLINE + NET_RECOVERED ─────────────────────────────────────────

test("18. OFFLINE → NET_RECOVERED + IDB 토큰 있음 → silent refresh → IDLE", async () => {
  // 5xx 한 번으로 OFFLINE 진입 (onlineFlag=false라 cap 우회). 두 번째 사이클 (NET_RECOVERED 후)은 성공한다.
  const { machine, drain } = loadMachine({ initialRefreshToken: "rt-x", onlineFlag: false, cycle: [FAIL("http_500"), DONE] });
  machine.enable();
  await drain(8);
  assert.equal(machine.getState(), "OFFLINE");
  machine.dispatch({ type: "NET_RECOVERED" });
  await drain(8);
  assert.equal(machine.getState(), "IDLE", "복귀 후 silent refresh 성공 → IDLE");
});

test("19. OFFLINE → NET_RECOVERED + IDB 비어있음 → NEEDS_CONSENT", async () => {
  // 토큰이 없는 OFFLINE 상태에서 net 복구되면 NEEDS_CONSENT로 정착
  const { machine, drain, ctx } = loadMachine({
    initialRefreshToken: null,
    onlineFlag: false,
  });
  // OFFLINE에 직접 진입시키기 위해 dispatch SYNC_FAIL이 가능하려면 SYNCING이어야 하므로,
  // 대신 _attemptSilentRefresh를 5xx로 OFFLINE 진입시키는 우회를 사용한 후 IDB를 비움.
  // 더 단순한 방법: refreshStore.loadRefreshToken을 매번 다른 값으로 stub.
  const refreshStore = {
    saveRefreshToken: async () => {},
    loadRefreshToken: async () => "rt-once", // 처음 enable() 때만 사용
    clearRefreshToken: async () => {},
    _peek: () => null,
    _calls: { save: 0, load: 0, clear: 0 },
  };
  const { machine: m2, drain: d2 } = loadMachine({
    onlineFlag: false,
    refreshResult: { ok: false, status: 503, error: "http_error" },
    overrideStubs: {
      refreshStore: {
        ...refreshStore,
        loadRefreshToken: async () => {
          // 첫 호출 시 토큰 반환 (OFFLINE 진입), 그 후엔 null (NET_RECOVERED 시 NEEDS_CONSENT)
          if (refreshStore._calls.load === 0) {
            refreshStore._calls.load++;
            return "rt-x";
          }
          refreshStore._calls.load++;
          return null;
        },
      },
    },
  });
  m2.enable();
  await d2(5);
  assert.equal(m2.getState(), "OFFLINE");
  m2.dispatch({ type: "NET_RECOVERED" });
  await d2(5);
  assert.equal(m2.getState(), "NEEDS_CONSENT", "토큰 없으면 NEEDS_CONSENT 폴백");
});

// ── Group 7: acceptRedirectCode (PKCE callback 진입점) ───────────────────────

test("20. acceptRedirectCode(code, verifier) 정상 → IDLE + IDB 저장", async () => {
  const { machine, drain, stubs } = loadMachine({
    exchangeResult: {
      ok: true, access_token: "at-new", refresh_token: "rt-new",
      expires_in: 3600, scope: "drive.appdata email",
    },
  });
  await machine.acceptRedirectCode("auth-code-x", "verifier-y");
  await drain(3);
  const state = machine.getState();
  assert.ok(
    state === "IDLE" || state === "SYNCING",
    `code 교환 성공 후 settled, got ${state}`,
  );
  assert.equal(machine.isAuthenticated(), true);
  assert.equal(stubs.refreshStore._peek(), "rt-new", "refresh token IDB에 저장");
  assert.equal(stubs.refreshStore._calls.save, 1);
});

test("21. acceptRedirectCode 빈 인자 → no-op", async () => {
  const { machine, stubs } = loadMachine();
  await machine.acceptRedirectCode("", "verifier");
  await machine.acceptRedirectCode("code", "");
  assert.equal(machine.getState(), "DISABLED");
  assert.equal(stubs.refreshStore._calls.save, 0);
});

test("22. acceptRedirectCode 교환 실패 → NEEDS_CONSENT + 스낵바", async () => {
  let snackbarCalls = 0;
  const { machine, ctx } = loadMachine({
    exchangeResult: { ok: false, status: 400, error: "invalid_grant" },
  });
  ctx._showSyncSnackbar = () => { snackbarCalls++; };
  await machine.acceptRedirectCode("bad-code", "verifier");
  assert.equal(machine.getState(), "NEEDS_CONSENT");
  assert.equal(snackbarCalls, 1, "사용자가 직접 시작한 흐름이라 실패는 알림");
});

test("23. acceptRedirectCode 진행 중 signOut() → DISABLED 유지 (Bugbot #54)", async () => {
  // Production에선 signOut()이 localStorage["bible-drive-sync"]를 "0"으로 설정한 뒤
  // _machine.disable()을 호출함. acceptRedirectCode는 state=DISABLED에서 시작하므로
  // 검사는 _state가 아니라 localStorage flag로 사용자 의도를 판별한다.
  let resolveExchange;
  const exchangePromise = new Promise((r) => { resolveExchange = r; });
  const { machine, drain, refreshStore, localStorage } = loadMachine({
    initialStorage: { [SYNC_ENABLED_KEY]: "1" },
    overrideStubs: {
      T: { exchangeCodeForToken: () => exchangePromise },
    },
  });
  void machine.acceptRedirectCode("code-x", "verifier-y");
  localStorage.setItem(SYNC_ENABLED_KEY, "0");
  resolveExchange({
    ok: true, access_token: "at", refresh_token: "rt",
    expires_in: 3600, scope: "drive.appdata",
  });
  await drain(3);
  assert.equal(machine.getState(), "DISABLED", "DISABLED 유지 — code 교환 결과 폐기");
  assert.equal(refreshStore._calls.save, 0, "IDB에 refresh token 저장 안 됨");
});

// ── Group 8: ERROR 상태 복구 ─────────────────────────────────────────────────

test("24. ERROR 상태에서 ENABLE → cap 리셋 + redirect 시도", () => {
  const beginCalls = [];
  const { machine } = loadMachine({
    initialStorage: { [REDIRECT_ATTEMPTS_KEY]: String(MAX_REDIRECT_ATTEMPTS) },
    overrideStubs: {
      T: { beginRedirectAuth: async (_c, _s, opts) => { beginCalls.push(opts); } },
    },
  });
  // 강제로 ERROR 진입: cap 초과 USER_CONSENT_REQUEST가 가장 빠른 경로
  machine.dispatch({ type: "USER_CONSENT_REQUEST" });
  assert.equal(machine.getState(), "ERROR");
  // 사용자가 다시 "연결" 클릭 → ENABLE 재진입 → cap 리셋 후 redirect
  machine.dispatch({ type: "ENABLE" });
  assert.equal(beginCalls.length, 1);
  assert.equal(beginCalls[0]?.prompt, "consent");
});

// ── Group 9: 경쟁에서 밀린 흐름의 검사 ──────────────────────────────────────────────────

test("25. silent refresh race lost (이미 IDLE) → 결과 폐기", async () => {
  // 시나리오: enable() → silent refresh fire (네트워크 hold) → 그 사이
  // acceptRedirectCode로 IDLE 도달 → silent refresh 결과 도착 시 폐기.
  let resolveRefresh;
  const refreshPromise = new Promise((r) => { resolveRefresh = r; });
  const { machine, drain } = loadMachine({
    initialRefreshToken: "rt-pending",
    overrideStubs: {
      T: { refreshAccessToken: () => refreshPromise },
    },
  });
  machine.enable();
  // PKCE callback으로 IDLE 진입
  await machine.acceptRedirectCode("c", "v");
  await drain(2);
  resolveRefresh({ ok: false, status: 400, error: "invalid_grant" });
  await drain(5);
  const finalState = machine.getState();
  assert.ok(
    finalState === "IDLE" || finalState === "SYNCING",
    `race lost 시 IDLE/SYNCING 유지, got ${finalState}`,
  );
});

// ── Bugbot PR #57: IDB await 갭의 SYNC_ENABLED_KEY 재확인 ───────────────────
// race guard 통과 후 IDB rotation save / clear 동안 disable() 도착 시 후속
// _transition이 IDLE/NEEDS_CONSENT로 전이하면서 SYNC_ENABLED_KEY를 "1"로
// 덮어쓰는 회귀를 방어. 단계 4 후 enable()이 동기적으로 DISABLED를 빠져나가지
// 않으므로 state-based race guard만으로는 cold-start 경로 보호 불가.

test("26a. silent refresh 성공 + rotation IDB save 중 disable() → DISABLED 유지", async () => {
  let resolveSave;
  const savePromise = new Promise((r) => { resolveSave = r; });
  const refreshStore = {
    saveRefreshToken: () => savePromise, // hold
    loadRefreshToken: async () => "rt-stored",
    clearRefreshToken: async () => {},
    _peek: () => "rt-stored",
    _calls: { save: 0, load: 0, clear: 0 },
  };
  const { machine, drain, localStorage } = loadMachine({
    refreshResult: {
      ok: true, access_token: "at-new", refresh_token: "rt-rotated", expires_in: 3600,
    },
    overrideStubs: { refreshStore },
  });
  machine.enable();
  // refreshAccessToken은 즉시 resolve (200 OK + rotation 토큰) → saveRefreshToken에서 hold
  await drain(2);
  // 사용자가 disconnect 클릭 — disable()이 SYNC_ENABLED_KEY를 "0"으로 설정
  machine.disable();
  assert.equal(machine.getState(), "DISABLED");
  // 이제 IDB save resolve → 검사가 SYNC_ENABLED_KEY="0"을 잡아야 함
  resolveSave();
  await drain(3);
  assert.equal(machine.getState(), "DISABLED", "IDB save 갭 경쟁 상태 검사: DISABLED 유지");
  assert.equal(localStorage.getItem(SYNC_ENABLED_KEY), "0", "사용자 의도 보존");
});

test("26b. silent refresh invalid_grant + IDB clear 중 disable() → DISABLED 유지", async () => {
  let resolveClear;
  const clearPromise = new Promise((r) => { resolveClear = r; });
  const refreshStore = {
    saveRefreshToken: async () => {},
    loadRefreshToken: async () => "rt-expired",
    clearRefreshToken: () => clearPromise, // hold
    _peek: () => "rt-expired",
    _calls: { save: 0, load: 0, clear: 0 },
  };
  const { machine, drain, localStorage } = loadMachine({
    refreshResult: { ok: false, status: 400, error: "invalid_grant" },
    overrideStubs: { refreshStore },
  });
  machine.enable();
  await drain(2);
  machine.disable();
  assert.equal(machine.getState(), "DISABLED");
  resolveClear();
  await drain(3);
  assert.equal(machine.getState(), "DISABLED", "IDB clear 갭 경쟁 상태 검사: DISABLED 유지");
  assert.equal(localStorage.getItem(SYNC_ENABLED_KEY), "0");
});

test("26c. acceptRedirectCode 성공 후 IDB save 중 disable() → DISABLED 유지", async () => {
  let resolveSave;
  const savePromise = new Promise((r) => { resolveSave = r; });
  const refreshStore = {
    saveRefreshToken: () => savePromise, // hold
    loadRefreshToken: async () => null,
    clearRefreshToken: async () => {},
    _peek: () => null,
    _calls: { save: 0, load: 0, clear: 0 },
  };
  const { machine, drain, localStorage } = loadMachine({
    initialStorage: { [SYNC_ENABLED_KEY]: "1" },
    exchangeResult: {
      ok: true, access_token: "at", refresh_token: "rt-new",
      expires_in: 3600, scope: "drive.appdata",
    },
    overrideStubs: { refreshStore },
  });
  void machine.acceptRedirectCode("c", "v");
  // exchangeCodeForToken이 resolve된 다음 saveRefreshToken에서 hold
  await drain(2);
  machine.disable();
  assert.equal(machine.getState(), "DISABLED");
  resolveSave();
  await drain(3);
  assert.equal(machine.getState(), "DISABLED", "code exchange + IDB save 갭 경쟁 상태 검사");
  assert.equal(localStorage.getItem(SYNC_ENABLED_KEY), "0");
});

test("26. 401 reauth 경로의 silent refresh는 SYNCING에서도 override (fromReauth=true)", async () => {
  // 시나리오: SYNCING에서 401 도달 → _kickoff401Reauth → silent refresh
  //   → SYNCING에서 SYNCING으로 다시 들어가는 흐름을 검사가 막으면 갇힘.
  const { machine, drain, cycle } = loadMachine({ initialRefreshToken: "rt-stored", cycle: [FAIL("401"), DONE] });
  machine.enable();
  await drain(10);
  assert.equal(machine.getState(), "IDLE", "fromReauth=true 덕분에 SYNCING 검사 우회, 회복 성공");
  assert.equal(cycle.calls.length, 2, "두 번째 사이클에서 성공, 무한 루프 없음");
});


// ── Group 13: requestSync 폴 throttle ────────────────────────────────────────
// visibilitychange 트리거 폴이 1.1s 다운로드 round-trip을 4번 연속 쓰는 패턴이
// 디버그 로그에서 관찰됐다(+103/+105/+108/+110s). throttleMs 옵션으로 마지막
// 사이클 종료 후 N ms 이내 폴은 silent drop. 사용자 액션(scheduleUpload 후
// 업로드, pull-to-refresh)은 throttle 미지정 → 항상 진행.

test("40. requestSync({throttleMs}) — 첫 사이클이 막 끝났으면 그 window 안의 폴은 drop", async () => {
  const { machine, drain, cycle } = loadMachine({ initialRefreshToken: "rt-x" });
  machine.enable();
  await drain(8);
  assert.equal(cycle.calls.length, 1);
  // 1차 사이클 완료. 직후의 throttled 요청은 _lastSyncEndAt이 방금 채워졌으므로 throttle window 안 → drop.
  machine.requestSync({ throttleMs: 30_000 });
  await drain(2);
  assert.equal(cycle.calls.length, 1, "throttle window 안의 두 번째 폴은 drop");
});

test("41. requestSync({throttleMs}) — 마지막 사이클 종료 후 throttle window 안이면 drop", async () => {
  const log = [];
  const { machine, drain, stubs, cycle } = loadMachine({ initialRefreshToken: "rt-x" });
  stubs.L.log = (e) => log.push(e);
  machine.enable();
  await drain(8);
  machine.requestSync({ throttleMs: 30_000 });
  machine.requestSync({ throttleMs: 30_000 });
  machine.requestSync({ throttleMs: 30_000 });
  await drain(2);
  assert.equal(cycle.calls.length, 1, "초기 사이클 1회만, 후속 폴 3건 모두 drop");
  const throttled = log.filter((e) => e.event === "SYNC_THROTTLED");
  assert.equal(throttled.length, 3, "drop된 폴 3건 모두 SYNC_THROTTLED 로그");
});

test("42. requestSync() (throttle 미지정) — 사용자 액션은 window 안에서도 항상 진행", async () => {
  const { machine, drain, cycle } = loadMachine({ initialRefreshToken: "rt-x" });
  machine.enable();
  await drain(8);
  machine.requestSync();   // pull-to-refresh 모사 (throttleMs 없음)
  await drain(8);
  assert.equal(cycle.calls.length, 2, "사용자 액션은 throttle 영향 없이 진행");
});

test("43. requestSync({throttleMs}) — SYNCING 중 폴은 throttle 분기 전에 IDLE 검사로 drop", async () => {
  // throttle 로직에 도달하기 전에 _state !== IDLE 검사에서 끊긴다. SYNC_THROTTLED 로그가 찍히지 않는 것으로 분기 순서를 확인.
  const log = [];
  const held = heldCycle();
  const { machine, drain, stubs } = loadMachine({ initialRefreshToken: "rt-x", cycle: [held.outcome] });
  stubs.L.log = (e) => log.push(e);
  machine.enable();
  await held.reached;
  assert.equal(machine.getState(), "SYNCING", "사이클 hold 중 SYNCING");
  machine.requestSync({ throttleMs: 30_000 });
  assert.equal(log.filter((e) => e.event === "SYNC_THROTTLED").length, 0, "SYNCING 중 폴은 IDLE 검사에서 drop, throttle 진입 없음");
  held.release(DONE);
  await drain(5);
});

// ── Group 14: 사이클 도중 로그아웃 — 대기 뒤에는 Drive · 로컬을 건드리지 않는다 ──
// signOut()(→ disable → DISABLE)이 사이클의 네트워크 대기 중에 오면, 대기 뒤의 올리기가 로그아웃 뒤에 더한 편집까지 담아
// 나갔다(known-issues §11). 사이클은 대기마다 상태 기계가 넘긴 isLive(지금도 SYNCING인지, _leftSyncing)를 보고 끝난다
// (cycle.js, 그 자리들은 cycle.test.js 20). 여기서는 isLive가 로그아웃 뒤 거짓이 되는지와, 멈춘 사이클이 아무것도 내지
// 않는지를 본다.

test("44. 사이클 도중 disable() → 사이클의 isLive가 거짓이 되고, 멈춘 사이클(ended)은 SYNC_DONE을 내지 않는다", async () => {
  const held = heldCycle();
  const { machine, drain, logEntries } = loadMachine({ initialRefreshToken: "rt-x", cycle: [held.outcome] });
  machine.enable();
  await held.reached;
  assert.equal(held.deps().isLive("download"), true, "도는 동안은 참");
  machine.disable();
  assert.equal(machine.getState(), "DISABLED");
  assert.equal(held.deps().isLive("download"), false, "로그아웃 뒤에는 거짓");
  assert.ok(logEntries.some((e) => e.event === "SYNC_ABORTED" && e.at === "download"), "SYNC_ABORTED(download) 로그");
  const mark = logEntries.length;
  held.release(ENDED);
  await drain(5);
  const after = logEntries.slice(mark);
  assert.ok(!after.some((e) => e.kind === "ACTION" && (e.event === "SYNC_DONE" || e.event === "SYNC_FAIL")), "아무것도 내지 않는다");
  assert.equal(machine.getState(), "DISABLED");
});

test("50. 대기 중 disable() 뒤 사이클이 예외로 끝나면 — 사유는 SYNC_EXCEPTION으로 남기되 SYNC_FAIL은 내지 않는다", async () => {
  // 지금의 transport.js와 cycle.js는 예외를 던지지 않는다 — 그 계약이 바뀌어도 멈춘 사이클은 조용해야 한다.
  /** @type {(e: Error) => void} */
  let fail = () => {};
  const failed = new Promise((_, rej) => { fail = rej; });
  const { machine, drain, logEntries } = loadMachine({ initialRefreshToken: "rt-x", cycle: [() => failed] });
  machine.enable();
  await drain(3);
  assert.equal(machine.getState(), "SYNCING", "사이클 hold 중 SYNCING");
  machine.disable();
  const mark = logEntries.length;
  fail(new Error("network down"));
  await drain(5);
  const after = logEntries.slice(mark);
  assert.ok(after.some((e) => e.event === "SYNC_EXCEPTION" && e.reason === "network down"), "사유는 진단에 남는다");
  assert.ok(after.some((e) => e.event === "SYNC_ABORTED" && e.at === "exception"), "SYNC_ABORTED(exception) 로그");
  assert.ok(!after.some((e) => e.kind === "ACTION" && e.event === "SYNC_FAIL"), "멈춘 사이클은 SYNC_FAIL을 내지 않는다");
  assert.equal(machine.getState(), "DISABLED");
});

// ── Group 15: 실패를 성공으로 치지 않는다 · 「파일도 삭제」 ─────────────────────
// 사이클의 실패(목록, 받기의 401, 올리기, 기록 저장)는 SYNC_FAIL로 간다. 401 밖의 까닭은 백오프로 다시 시도한다.
// 「파일도 삭제」는 동기화를 먼저 멈추고 잠금을 기다린 뒤, 잠금 안에서 사이클을 한 번 돌리고 그 결과로 마무리한다(2단계 계획
// 해석 11). 마무리(표시를 쓸지, 이 기기의 파일을 지울지)는 cycle.test.js 29-35가 본다.

test("53. 실패한 사이클(http_403, book_save, book_full) → SYNC_DONE이 아니라 SYNC_FAIL — 백오프로 다시 시도, redirect 시도 횟수는 그대로", async () => {
  for (const reason of ["http_403", "book_save", "book_full"]) {
    const { machine, drain, logEntries, localStorage } = loadMachine({
      initialRefreshToken: "rt-x",
      useRealTimers: false,
      initialStorage: { [REDIRECT_ATTEMPTS_KEY]: "2" },
      cycle: [FAIL(reason)],
    });
    machine.enable();
    await drain(6);
    assert.ok(!logEntries.some((e) => e.kind === "ACTION" && e.event === "SYNC_DONE"), `${reason}: SYNC_DONE 없음`);
    assert.ok(logEntries.some((e) => e.kind === "ACTION" && e.event === "SYNC_FAIL"), `${reason}: SYNC_FAIL`);
    assert.ok(logEntries.some((e) => e.event === "RETRY_SCHEDULED"), `${reason}: 백오프 재시도 예약`);
    assert.equal(machine.getState(), "IDLE");
    assert.equal(localStorage.getItem(REDIRECT_ATTEMPTS_KEY), "2", `${reason}: 성공이 아니므로 redirect 시도 횟수를 0으로 돌리지 않음`);
  }
});

test("55. deleteRemoteFile — 진행 중 사이클이 잠금을 놓은 뒤 사이클을 한 번 돌리고 finishDelete를 부른다 · 토큰은 곧바로 내려놓고 구글에서 취소하지 않는다", async () => {
  const held = heldCycle();
  const { machine, drain, cycle, locks } = loadMachine({
    initialRefreshToken: "rt-x",
    locks: true,
    cycle: [held.outcome],
  });
  machine.enable();
  await held.reached;
  assert.equal(machine.getState(), "SYNCING", "사이클 hold");
  const token = machine.getToken();
  const done = machine.deleteRemoteFile();
  assert.equal(machine.getState(), "DISABLED", "지우기 전에 동기화를 멈춘다");
  assert.equal(machine.isAuthenticated(), false, "토큰을 곧바로 내려놓는다 — 설정은 「연결」");
  await drain(3);
  assert.equal(cycle.calls.length, 1, "지우기의 사이클은 잠금을 기다린다");
  assert.equal(locks.held(SYNC_LOCK_NAME), true);
  held.release(ENDED);
  assert.equal(await done, true, "표시를 썼거나 지웠다");
  assert.equal(cycle.calls.length, 2);
  const deps = cycle.calls[1];
  assert.equal(deps.token, token, "멈추기 전에 읽어 둔 토큰");
  assert.equal(deps.pull, false);
  assert.equal(deps.account, "h:test-sub", "판단한 계정");
  assert.equal(deps.isLive("upload"), true, "상태 기계는 멈췄지만 이 사이클은 살아 있다");
  assert.equal(deps.accountMoved("upload"), false);
  assert.equal(cycle.finishCalls.length, 1);
  assert.deepEqual(cycle.finishCalls[0].done, DONE, "그 사이클의 결과로 마무리한다");
  assert.equal(cycle.finishCalls[0].deps.token, token);
  assert.equal(locks.held(SYNC_LOCK_NAME), false, "끝나면 잠금을 놓는다");
  assert.deepEqual(locks.granted, [SYNC_LOCK_NAME, SYNC_LOCK_NAME]);
  assert.equal(machine.getToken(), null, "끝난 뒤에도 토큰을 다시 쥐지 않는다");
  assert.equal(machine.isAuthenticated(), false);
  assert.equal(machine.getState(), "DISABLED", "다시 동기화하지 않는다");
});

test("56. deleteRemoteFile — 사이클이 실패하거나 마무리가 확인하지 못하면 false, 연결되어 있지 않으면 null(요청 없음)", async () => {
  const { machine, drain, cycle, logEntries } = loadMachine({ initialRefreshToken: "rt-x" });
  machine.enable();
  await drain(6);
  assert.equal(machine.getState(), "IDLE", "첫 사이클 끝");
  cycle.queue.push(FAIL("http_503"));
  assert.equal(await machine.deleteRemoteFile(), false, "올리지 않은 변경을 올렸는지 알 수 없다");
  assert.equal(cycle.finishCalls.length, 0, "마무리하지 않는다");
  assert.ok(logEntries.some((e) => e.kind === "ERROR" && e.event === "DELETE_UNCONFIRMED" && e.reason === "cycle_http_503"),
    "진단의 오류 칸에 남는다");
  assert.equal(machine.getState(), "DISABLED");
  const calls = cycle.calls.length;
  assert.equal(await machine.deleteRemoteFile(), null, "토큰이 없으면 할 일이 없다(실패가 아니다)");
  assert.equal(cycle.calls.length, calls, "토큰 없이 사이클을 돌리지 않는다");

  const p = loadMachine({ initialRefreshToken: "rt-x" });
  p.machine.enable();
  await p.drain(6);
  p.cycle.finishes.push({ ok: false, reason: "pending" });
  assert.equal(await p.machine.deleteRemoteFile(), false);
  assert.ok(p.logEntries.some((e) => e.event === "DELETE_UNCONFIRMED" && e.reason === "pending"));
  // A cycle that throws confirms nothing either, and the error is in the log.
  const q = loadMachine({ initialRefreshToken: "rt-x", locks: true });
  q.machine.enable();
  await q.drain(6);
  q.cycle.queue.push(() => { throw new Error("boom"); });
  assert.equal(await q.machine.deleteRemoteFile(), false);
  assert.ok(q.logEntries.some((e) => e.event === "DELETE_UNCONFIRMED" && e.reason === "exception: boom"));
  assert.equal(q.locks.held(SYNC_LOCK_NAME), false, "예외가 나도 잠금을 놓는다");
});

test("57. 「파일도 삭제」는 시작하자마자 설정을 다시 그린다 · 이어지는 signOut의 disable()도 다시 그린다(Copilot 1회차)", async () => {
  // 지우는 동안 토큰을 쥐고 있던 때는 그사이 연 설정이 「해제」(연결됨)를 그렸다. 이제 토큰을 곧바로 내려놓고
  // 다시 그리고, 이미 DISABLED인 뒤의 disable()도 다시 그린다(DISABLE은 상태와 상관없이 _stopSync 하나로 간다).
  let rebuilds = 0;
  const { machine, drain, ctx } = loadMachine({ initialRefreshToken: "rt-x" });
  ctx.rebuildDriveSyncSection = () => { rebuilds++; };
  machine.enable();
  await drain(6);
  assert.equal(machine.getState(), "IDLE");
  const atStart = rebuilds;
  const done = machine.deleteRemoteFile();
  assert.equal(rebuilds, atStart + 1, "시작하자마자 다시 그린다");
  assert.equal(machine.isAuthenticated(), false, "그 화면은 「연결」");
  assert.equal(await done, true);
  const before = rebuilds;
  machine.disable();
  assert.equal(rebuilds, before + 1, "이미 DISABLED 여도 다시 그린다");
});

test("66. 「파일도 삭제」 — 401이면 넘겨받은 refresh token으로 한 번 갱신해 사이클을 다시 돌린다 · 마무리의 401도 같다", async () => {
  const refreshes = [];
  let deleting = false;
  const { machine, drain, cycle } = loadMachine({
    initialRefreshToken: "rt-x",
    overrideStubs: {
      T: {
        refreshAccessToken: async (rt) => {
          refreshes.push(rt);
          return { ok: true, access_token: deleting ? "fresh" : "boot", refresh_token: null, expires_in: 3600 };
        },
      },
    },
  });
  machine.enable();
  await drain(6);
  assert.equal(machine.getToken(), "boot");
  deleting = true;   // 그 뒤 한 시간쯤 사이클이 없어 액세스 토큰이 만료됐다
  cycle.queue.push((deps) => (deps.token === "fresh" ? DONE : FAIL("401")));
  cycle.queue.push((deps) => (deps.token === "fresh" ? DONE : FAIL("401")));
  const before = cycle.calls.length;
  assert.equal(await machine.deleteRemoteFile({ refreshToken: "rt-mem" }), true, "갱신한 토큰으로 마쳤다");
  assert.deepEqual(cycle.calls.slice(before).map((d) => d.token), ["boot", "fresh"], "401 뒤 갱신한 토큰으로 다시 돌린다");
  assert.deepEqual(refreshes.slice(1), ["rt-mem"], "넘겨받은 refresh token으로 한 번만");
  assert.equal(cycle.finishCalls[0].deps.token, "fresh");
  assert.equal(machine.getToken(), null, "갱신한 토큰을 상태 기계에 남기지 않는다");

  // The 401 comes at the delete itself: one refresh, then finishDelete again with the new token.
  let deleting2 = false;
  const p = loadMachine({ initialRefreshToken: "rt-x", overrideStubs: { T: {
    refreshAccessToken: async () => ({ ok: true, access_token: deleting2 ? "fresh2" : "boot2", refresh_token: null, expires_in: 3600 }),
  } } });
  p.machine.enable();
  await p.drain(6);
  deleting2 = true;
  p.cycle.finishes.push({ ok: false, reason: "401" }, (deps) => (deps.token === "fresh2" ? { ok: true } : { ok: false, reason: "401" }));
  assert.equal(await p.machine.deleteRemoteFile({ refreshToken: "rt-mem" }), true);
  assert.deepEqual(p.cycle.finishCalls.map((c) => c.deps.token), ["boot2", "fresh2"]);
  // Without a refresh token the 401 stands.
  const q = loadMachine({ initialRefreshToken: "rt-x" });
  q.machine.enable();
  await q.drain(6);
  q.cycle.queue.push(FAIL("401"));
  assert.equal(await q.machine.deleteRemoteFile(), false);
  assert.ok(q.logEntries.some((e) => e.event === "DELETE_UNCONFIRMED" && e.reason === "cycle_401"));
});

test("delete runs the cycle again after a new device id", async () => {
  const rerun = { ...DONE, hasOthers: true, rerun: true };
  const second = { ...DONE, hasOthers: true, ownIds: ["f-new"] };
  const { machine, drain, cycle } = loadMachine({ initialRefreshToken: "rt-x" });
  machine.enable();
  await drain(6);
  const before = cycle.calls.length;
  cycle.queue.push(rerun, second);
  assert.equal(await machine.deleteRemoteFile(), true);
  assert.equal(cycle.calls.length - before, 2, "새 식별자로 모두 올리는 사이클을 한 번 더 돌린다");
  assert.deepEqual(cycle.finishCalls.map((c) => c.done), [second], "두 번째 사이클의 결과로 마무리한다");
  // Twice in a row is not run a third time.
  const p = loadMachine({ initialRefreshToken: "rt-x" });
  p.machine.enable();
  await p.drain(6);
  const pBefore = p.cycle.calls.length;
  p.cycle.queue.push(rerun, rerun, DONE);
  p.cycle.finishes.push((_deps, done) => (done.rerun ? { ok: false, reason: "rerun" } : { ok: true }));
  assert.equal(await p.machine.deleteRemoteFile(), false);
  assert.equal(p.cycle.calls.length - pBefore, 2, "한 번만 더 돌린다");
});

test("delete that cannot get the lock within CYCLE_WAIT_MS is unconfirmed", async () => {
  // Another tab of this device holds the lock (its request hangs), and tab 2's next cycle waits for it. The wait outlasts
  // one Drive request (transport DRIVE_TIMEOUT_MS, 30 s) by 5 s: a holder's request still in time ends first.
  const locks = makeFakeLocks();
  const held = heldCycle();
  const tab1 = loadMachine({ initialRefreshToken: "rt-x", locks, cycle: [DONE, held.outcome] });
  const tab2 = loadMachine({ initialRefreshToken: "rt-x", locks, useRealTimers: false });
  tab1.machine.enable();
  tab2.machine.enable();
  await tab1.drain(8);
  await tab2.drain(8);
  assert.equal(tab2.cycle.calls.length, 1, "탭 2도 계정을 판단했다");
  tab1.machine.requestSync();
  await held.reached;
  tab2.machine.requestSync();
  await tab2.drain(6);
  assert.equal(tab2.machine.getState(), "SYNCING", "탭 2의 사이클은 잠금을 기다린다");
  const done = tab2.machine.deleteRemoteFile();
  await tab2.drain(3);
  assert.ok([...tab2.pendingTimers.values()].some((t) => t.delay === 35_000), "기다림 상한은 드라이브 요청의 시간 제한에 5초를 더한 35초");
  tab2.fireAllTimers();
  assert.equal(await done, false, "확인하지 못했다");
  assert.ok(tab2.logEntries.some((e) => e.event === "DELETE_UNCONFIRMED" && e.reason === "lock_timeout"));
  held.release(DONE);
  await tab2.drain(10);
  assert.equal(tab2.cycle.finishCalls.length, 0, "늦게 잠금이 풀려도 지우지 않는다");
  assert.equal(tab2.cycle.calls.length, 1, "로그아웃이 멈춘 탭 2의 사이클도, 포기한 지우기의 사이클도 돌지 않는다");
  assert.equal(locks.held(SYNC_LOCK_NAME), false, "포기한 요청은 잠금을 붙잡지 않는다");

  // Without Web Locks: this page's running cycle must end within the limit.
  const bare = loadMachine({ initialRefreshToken: "rt-x", useRealTimers: false, cycle: [heldCycle().outcome] });
  bare.machine.enable();
  await bare.drain(4);
  assert.equal(bare.machine.getState(), "SYNCING");
  const bareDone = bare.machine.deleteRemoteFile();
  await bare.drain(3);
  assert.ok([...bare.pendingTimers.values()].some((t) => t.delay === 35_000), "Web Locks가 없어도 같은 35초");
  bare.fireAllTimers();
  assert.equal(await bareDone, false);
  assert.ok(bare.logEntries.some((e) => e.event === "DELETE_UNCONFIRMED" && e.reason === "cycle_still_running"));
  assert.equal(bare.cycle.calls.length, 1, "지우기의 사이클을 돌리지 않는다");
});

test("delete without Web Locks waits for this page's cycle, then runs its own", async () => {
  const held = heldCycle();
  const { machine, drain, cycle } = loadMachine({ initialRefreshToken: "rt-x", cycle: [held.outcome] });
  machine.enable();
  await held.reached;
  const done = machine.deleteRemoteFile();
  await drain(3);
  assert.equal(cycle.calls.length, 1, "도는 사이클이 끝나기를 기다린다");
  held.release(ENDED);
  assert.equal(await done, true);
  assert.equal(cycle.calls.length, 2);
  assert.equal(cycle.finishCalls.length, 1);
});

// ── Group 16: 사이클 도중의 요청 — 버리지 않는다 ────────────────────────────────
// 도는 동안 들어온 사용자 요청(scheduleUpload → requestSync)은 사이클이 끝나면 한 번 더 돈다(폴은 쌓지 않는다). 기다린
// 뒤에 로컬을 읽는 것은 cycle.js가 맡는다(cycle.test.js 23).

test("60. 사이클 도중의 사용자 요청(requestSync)은 버리지 않고 끝난 뒤 한 번 더 돈다", async () => {
  const held = heldCycle();
  const { machine, drain, cycle } = loadMachine({ initialRefreshToken: "rt-x", cycle: [held.outcome] });
  machine.enable();
  await held.reached;
  assert.equal(machine.getState(), "SYNCING");
  machine.requestSync();   // scheduleUpload의 300ms 뒤 — 도는 중이라 예전엔 버려졌다
  held.release(DONE);
  await drain(8);
  assert.equal(cycle.calls.length, 2, "한 번 더 돈다");
  assert.equal(machine.getState(), "IDLE");
});

test("61. 사이클 도중의 폴(requestSync({throttleMs}))은 쌓지 않는다 — 도는 사이클이 그 폴이다", async () => {
  const held = heldCycle();
  const { machine, drain, cycle } = loadMachine({ initialRefreshToken: "rt-x", cycle: [held.outcome] });
  machine.enable();
  await held.reached;
  machine.requestSync({ throttleMs: 30_000 });
  held.release(DONE);
  await drain(8);
  assert.equal(cycle.calls.length, 1, "폴은 다시 돌지 않는다");
});

// ── Group 17: 다시 시도가 끝난 뒤 — 연결된 기기에서 동기화가 멈추지 않는다 ────
// HTTP 실패(429 · 403 rate limit · 5xx)가 다섯 번 넘게 이어지면 IDLE로 돌아가 다음 요청이 다시 돌고, 네트워크 실패로
// OFFLINE이 된 뒤에도 기기가 온라인이면 다음 요청이 다시 시도한다(NET_RECOVERED).

/** 가짜 타이머로 백오프를 끝까지 돈다 — 첫 사이클 + 재시도 다섯 번. */
async function exhaustRetries(drain, fireAllTimers) {
  await drain(6);
  for (let i = 0; i < 6; i++) { fireAllTimers(); await drain(6); }
}

test("62. HTTP 실패(429)가 다섯 번 넘게 이어지면 OFFLINE이 아니라 IDLE — 다음 요청이 다시 돈다", async () => {
  const { machine, drain, fireAllTimers, logEntries, cycle } = loadMachine({
    initialRefreshToken: "rt-x", useRealTimers: false, cycle: makeCycleStub([], FAIL("http_429")),
  });
  machine.enable();
  await exhaustRetries(drain, fireAllTimers);
  assert.equal(machine.getState(), "IDLE", "OFFLINE에 갇히지 않는다");
  assert.ok(logEntries.some((e) => e.event === "RETRIES_EXHAUSTED"), "재시도를 다 썼다는 로그");
  const before = cycle.calls.length;
  machine.requestSync();
  await drain(6);
  assert.equal(cycle.calls.length, before + 1, "다음 요청이 다시 돈다");
});

test("63. 네트워크 실패(status 0)로 OFFLINE이 된 뒤에도 온라인이면 다음 요청이 다시 시도한다", async () => {
  const { machine, drain, fireAllTimers, cycle } = loadMachine({
    initialRefreshToken: "rt-x", useRealTimers: false, cycle: makeCycleStub([], FAIL("http_0")),
  });
  machine.enable();
  await exhaustRetries(drain, fireAllTimers);
  assert.equal(machine.getState(), "OFFLINE", "네트워크 실패는 OFFLINE");
  const before = cycle.calls.length;
  machine.requestSync();   // 기기는 온라인이라 `online` 이벤트가 오지 않는다
  await drain(8);
  assert.equal(cycle.calls.length, before + 1, "NET_RECOVERED로 다시 시도한다");
});

test("69. 사이클이 도는 사이 다시 SYNCING이 되면 두 번째 사이클을 띄우지 않는다 — 돌던 사이클이 마무리한다", async () => {
  // 같은 페이지에서 disable() 뒤 다시 켜지는 길은 실제로는 없다(켬 표지 "0"이 조용한 갱신을 물린다) — 표지를
  // 직접 "1"로 돌려 그 경우를 만든다. _startCycle의 검사가 없으면 사이클 둘이 겹쳐 돈다.
  const held = heldCycle();
  const { machine, drain, localStorage, cycle } = loadMachine({ initialRefreshToken: "rt-x", cycle: [held.outcome] });
  machine.enable();
  await held.reached;
  assert.equal(machine.getState(), "SYNCING", "첫 사이클이 멈춰 있다");
  machine.disable();
  localStorage.setItem(SYNC_ENABLED_KEY, "1");
  machine.enable();   // 조용한 갱신 → IDLE → SYNC_REQUEST → SYNCING
  await drain(6);
  assert.equal(machine.getState(), "SYNCING");
  assert.equal(cycle.calls.length, 1, "두 번째 사이클을 띄우지 않았다");
  held.release(DONE);
  await drain(6);
  assert.equal(machine.getState(), "IDLE", "돌던 사이클이 다시 SYNCING이 된 상태를 마무리했다");
});

// ── Group 18: 병합 결과의 저장 (_applyMergedDoc, 사이클의 deps.apply) ─────────────
// 사이클은 병합 결과를 상태 기계가 넘긴 apply로 저장한다. 그 함수는 옛 절 범위를 옮기고, 저장하고, 옛 키에 쓰고, 화면을
// 다시 그리고, 저장하지 못하면 알린다. 여기서는 가짜 사이클이 apply를 부른다.

/** 하네스 기본 문서 형식에 꼬리표를 단 로컬 문서. */
function localDoc(tag) {
  return {
    tag,
    bookmarks: { items: {}, tombstones: {} },
    settings: {
      fontSize: { v: null, _u: 0 }, seasonBg: { v: null, _u: 0 },
      theme: { v: null, _u: 0 }, bookOrder: { v: null, _u: 0 },
      startupBehavior: { v: null, _u: 0 },
    },
    lastRead: { v: null, _u: 0 },
  };
}

function remoteChangeMerge() {
  const merged = localDoc("merged");
  merged.bookmarks.items.a = { id: "a", type: "bookmark", parentId: null, _order: 0, _u: 7 };
  return merged;
}

/**
 * A cycle outcome that saves a merge through deps.apply, as cycle.js does, and records what apply said.
 * @param {{ merged?: () => any, had?: boolean, before?: any, seen?: string[] }} [o]
 */
const applying = ({ merged = remoteChangeMerge, had = true, before = localDoc("local").settings, seen = [] } = {}) =>
  (deps) => { seen.push(deps.apply(merged(), had, before)); return DONE; };

function mergeSaveMachine({ outcome = "saved", v2 = {}, applyToLegacyKeys, had = true, merged, before } = {}) {
  const snackbar = [];
  const legacy = [];
  const applied = [];
  const rerenders = { count: 0 };
  const h = loadMachine({
    initialRefreshToken: "rt-x",
    cycle: makeCycleStub([], applying({ had, merged, before, seen: applied })),
    overrideStubs: {
      V2: {
        saveLocal: () => outcome,
        applyToLegacyKeys: applyToLegacyKeys ?? ((doc) => { legacy.push(doc); return []; }),
        ...v2,
      },
    },
  });
  h.ctx._showSyncSnackbar = (msg) => { snackbar.push(msg); };
  h.ctx.renderBookmarkTree = () => { rerenders.count++; };
  return { ...h, snackbar, legacy, rerenders, applied };
}

test("70. 병합 결과는 옛 버전의 절 범위를 옮긴 뒤 저장되고, 옛 키에도 그대로 쓰인다", async () => {
  const saved = [];
  const legacyApplied = [];
  const order = [];
  const merged = () => {
    const m = localDoc("merged");
    m.bookmarks.items.a = { id: "a", type: "bookmark", verseSpec: "16aa", parentId: null, _order: 0, _u: 7 };
    return m;
  };
  const { machine, drain, ctx } = loadMachine({
    initialRefreshToken: "rt-x",
    cycle: [applying({ merged })],
    overrideStubs: {
      V2: {
        saveLocal: (doc) => { order.push("save"); saved.push(JSON.parse(JSON.stringify(doc))); return "saved"; },
        applyToLegacyKeys: (doc) => { legacyApplied.push(doc.bookmarks.items.a.verseSpec); return []; },
      },
    },
  });
  ctx.migrateLegacyBookmarkDoc = (doc) => {
    order.push("migrate");
    doc.bookmarks.items.a.verseSpec = "16";
  };
  machine.enable();
  await drain(8);
  assert.deepEqual(order.slice(0, 2), ["migrate", "save"], "옮긴 뒤 저장한다");
  assert.equal(saved[0].bookmarks.items.a.verseSpec, "16");
  assert.equal(saved[0].bookmarks.items.a._u, 7, "수정 시각은 그대로");
  assert.deepEqual(legacyApplied, ["16"]);
});

test("71. 옮기는 함수가 없어도(유닛 하네스 · 북마크 모듈 전) 병합 결과는 저장된다", async () => {
  let saves = 0;
  const seen = [];
  const { machine, drain } = loadMachine({
    initialRefreshToken: "rt-x",
    cycle: [applying({ seen })],
    overrideStubs: { V2: { saveLocal: () => { saves++; return "saved"; } } },
  });
  machine.enable();
  await drain(8);
  assert.equal(saves, 1);
  assert.deepEqual(seen, ["saved"], "사이클은 저장했다는 답을 받는다");
});

// 병합 결과를 이 기기에 저장하지 못하면 사이클은 올리지도 적지도 않는다(cycle.test.js 12). 상태 기계는 알리기를 맡는다: 저장
// 공간이 차서 거절됐으면 다른 기기의 변경이 없어도 알린다. 병합 결과를 저장한 뒤 옛 키 쓰기가 거절되면 그 키만 기록하고
// 사이클을 멈추지 않는다(ADR-015 D7).

test("73. 다른 기기의 변경을 저장 공간이 차서 저장하지 못하면 사이클에 full을 돌려주고 실패를 알린다", async () => {
  const h = mergeSaveMachine({ outcome: "full" });
  h.machine.enable();
  await h.drain(8);
  assert.deepEqual(h.applied, ["full"], "사이클은 저장하지 못했다는 답을 받는다(그래서 올리지 않는다)");
  assert.deepEqual(h.legacy, [], "옛 키에도 쓰지 않는다");
  assert.equal(h.rerenders.count, 0, "바뀐 것이 없으니 다시 그리지 않는다");
  assert.deepEqual(h.snackbar, ["저장 공간이 부족합니다. 불필요한 북마크를 지워야 동기화할 수 있습니다."]);
  assert.equal(h.machine.getState(), "IDLE", "다시 연결하라는 오류 상태로 가지 않는다");
  // `reason` is the field a copied diagnostic log prints (debug-log.js _format).
  assert.ok(h.logEntries.some((e) => e.kind === "ERROR" && e.event === "MERGE_SAVE_FAIL" && e.reason === "full"));
});

test("74. 저장 공간이 아닌 다른 까닭으로 저장하지 못하면 불러오지 못했다고만 알린다 — 실패할 때마다", async () => {
  const h = mergeSaveMachine({ outcome: "failed" });
  h.machine.enable();
  await h.drain(8);
  h.machine.requestSync();
  await h.drain(8);
  assert.deepEqual(h.applied, ["failed", "failed"]);
  assert.deepEqual(h.snackbar, ["다른 기기에서 변경된 데이터를 불러오지 못했습니다.", "다른 기기에서 변경된 데이터를 불러오지 못했습니다."],
    "저장 공간 안내와 달리 한 번만 띄우지 않는다");
  assert.equal(h.machine.getState(), "IDLE");
});

test("74a. 저장 공간이 아닌 다른 까닭으로 저장하지 못하고 다른 기기의 변경도 없으면 알리지 않는다 — 저장 공간이 찼으면 알린다", async () => {
  const quiet = mergeSaveMachine({ outcome: "failed", had: false });
  quiet.machine.enable();
  await quiet.drain(8);
  assert.deepEqual(quiet.snackbar, []);
  assert.equal(quiet.machine.getState(), "IDLE");
  // 다른 기기의 변경이 없어도 저장 공간이 차서 거절됐으면 동기화가 멈췄다고 알린다(사용자 결정 2026-10-31).
  const full = mergeSaveMachine({ outcome: "full", had: false });
  full.machine.enable();
  await full.drain(8);
  assert.deepEqual(full.snackbar, ["저장 공간이 부족합니다. 불필요한 북마크를 지워야 동기화할 수 있습니다."]);
});

// 저장 공간이 찬 동안은 동기화할 때마다 저장이 거절되고, 동기화는 스크롤을 멈추거나 장을 옮길 때도 실행된다. 그때마다
// 안내가 떴다(PR #456 리뷰에서 실행해 확인). 저장하지 못하는 상태가 처음 생길 때 한 번만 띄우고, 병합 결과를 저장하면
// 다시 띄울 수 있다(사용자 결정 2026-10-31).
test("75c. 저장 공간 안내는 저장하지 못하는 동안 한 번만 뜨고, 병합 결과를 저장한 뒤 다시 거절되면 다시 뜬다", async () => {
  const outcomes = ["full", "full", "saved", "full"];
  const h = mergeSaveMachine({ v2: { saveLocal: () => outcomes.shift() } });
  h.machine.enable();
  await h.drain(8);
  for (let i = 0; i < 3; i++) {
    h.machine.requestSync();
    await h.drain(8);
  }
  assert.equal(outcomes.length, 0, "네 번 동기화했다");
  assert.deepEqual(h.snackbar, [
    "저장 공간이 부족합니다. 불필요한 북마크를 지워야 동기화할 수 있습니다.",
    "저장 공간이 부족합니다. 불필요한 북마크를 지워야 동기화할 수 있습니다.",
  ]);

  // 다시 띄울 수 있게 되는 것은 병합 결과를 저장했을 때뿐이다. 다른 까닭의 실패가 끼어도 다시 띄우지 않는다.
  const mixed = ["full", "failed", "full"];
  const m = mergeSaveMachine({ v2: { saveLocal: () => mixed.shift() } });
  m.machine.enable();
  await m.drain(8);
  for (let i = 0; i < 2; i++) {
    m.machine.requestSync();
    await m.drain(8);
  }
  assert.equal(mixed.length, 0);
  assert.deepEqual(m.snackbar, ["저장 공간이 부족합니다. 불필요한 북마크를 지워야 동기화할 수 있습니다.", "다른 기기에서 변경된 데이터를 불러오지 못했습니다."]);
});

// 올리기 전에 보낼 것을 적는 기록(bible-drive-files)이 저장 공간이 차서 거절되면 사이클은 book_full로 끝난다(cycle.test.js 24).
// 알리지 않으면 이 기기의 편집이 말없이 올라가지 않는다. 같은 안내를 같은 규칙으로 한 번만 띄운다. 이 안내를 다시 띄울 수 있게
// 되는 것은 동기화를 마쳤을 때다: 기록을 다시 받는 사이클은 같은 병합 결과를 저장할 수 있어, 병합 결과의 저장만으로 풀면
// 사이클마다 다시 뜬다.
test("75d. 올리기 전 기록이 저장 공간이 차서 거절되면 같은 안내를 한 번만 띄우고, 동기화를 마친 뒤 다시 거절되면 다시 띄운다", async () => {
  const FULL_NOTICE = "저장 공간이 부족합니다. 불필요한 북마크를 지워야 동기화할 수 있습니다.";
  const saves = [];
  const mergeThen = (saveOutcome, outcome) => (deps) => { saves.push(saveOutcome); deps.apply(remoteChangeMerge(), false, localDoc("local").settings); return outcome; };
  const steps = [
    [FAIL("book_full"), 1],                              // 처음 거절: 띄운다
    [FAIL("book_full"), 1],                              // 거절이 이어지는 동안: 띄우지 않는다
    [mergeThen("saved", FAIL("book_full")), 1],          // 병합 결과는 저장했지만 기록은 여전히 거절: 띄우지 않는다
    [mergeThen("full", DONE), 1],                        // 병합 결과도 거절: 같은 안내이므로 띄우지 않는다
    [mergeThen("saved", DONE), 1],                       // 저장하고 동기화를 마쳤다
    [FAIL("book_full"), 2],                              // 다시 거절: 다시 띄운다
  ];
  const h = loadMachine({
    initialRefreshToken: "rt-x",
    useRealTimers: false,
    cycle: steps.map(([outcome]) => outcome),
    overrideStubs: { V2: { saveLocal: () => saves.shift() ?? "saved", applyToLegacyKeys: () => [] } },
  });
  const snackbar = [];
  h.ctx._showSyncSnackbar = (msg) => { snackbar.push(msg); };
  h.machine.enable();
  await h.drain(8);
  for (let i = 0; i < steps.length; i++) {
    if (i > 0) { h.machine.requestSync(); await h.drain(8); }
    assert.equal(h.cycle.calls.length, i + 1, `${i + 1}번째 사이클이 돌았다`);
    assert.deepEqual(snackbar, Array(steps[i][1]).fill(FULL_NOTICE), `${i + 1}번째 사이클 뒤의 안내`);
  }
  assert.equal(h.machine.getState(), "IDLE", "다시 연결하라는 오류 상태로 가지 않는다");
});

test("76. 병합 결과를 저장한 뒤 옛 키 쓰기에서 예외가 나도 사이클을 마친다 — 다시 연결하라는 오류로 가지 않는다", async () => {
  const h = mergeSaveMachine({
    applyToLegacyKeys: () => { throw Object.assign(new Error("The quota has been exceeded."), { name: "QuotaExceededError" }); },
  });
  h.machine.enable();
  await h.drain(8);
  assert.deepEqual(h.applied, ["saved"], "저장했으니 사이클은 이어 올린다");
  assert.equal(h.rerenders.count, 1);
  assert.deepEqual(h.snackbar, []);
  assert.equal(h.machine.getState(), "IDLE");
  assert.ok(h.logEntries.some((e) => e.event === "LEGACY_KEYS_FAIL" && e.reason === "The quota has been exceeded."));
});

test("77. 병합 결과를 저장한 뒤 브라우저가 옛 키 몇 개의 쓰기를 거절하면 그 키를 기록하고 사이클을 마친다", async () => {
  const h = mergeSaveMachine({ applyToLegacyKeys: () => ["bible-theme", "bible-bookmarks"] });
  h.machine.enable();
  await h.drain(8);
  assert.deepEqual(h.applied, ["saved"]);
  assert.ok(h.logEntries.some((e) => e.event === "LEGACY_KEYS_FAIL" && e.reason === "bible-theme, bible-bookmarks"));
  assert.deepEqual(h.snackbar, []);
  assert.equal(h.machine.getState(), "IDLE");
});

test("77b. 병합 결과를 저장하면 옛 키를 쓴 뒤 열린 화면을 다시 그릴지 판단하게 한다. 수정 시각이 늦어지지 않아도 같은 시각의 사본이 값을 바꿀 수 있어 판단하고, 저장하지 못하면 하지 않는다(ADR-041 §8)", async () => {
  const run = async (opts) => {
    const h = mergeSaveMachine(opts);
    const calls = [];
    h.ctx.redrawIfSyncedSettingsChanged = () => { calls.push(h.legacy.length); };
    h.machine.enable();
    await h.drain(8);
    return calls;
  };
  assert.deepEqual(await run({}), [1], "옛 키를 쓴 뒤에 호출한다 — 설정을 다시 읽어 견주기 때문이다");
  assert.deepEqual(await run({ outcome: "full" }), []);
  assert.deepEqual(await run({ had: false }), [1], "다른 기기의 변경으로 세지 않는 병합도 판단하게 한다");
});

test("88. 다른 기기의 변경을 병합해 저장해도 알리지 않는다 — 설정은 적용하고, 다시 그릴지 판단한다", async () => {
  // 성공 알림은 없앴다(ADR-079 §2). 받은 설정의 적용과 열린 화면을 다시 그릴지의 판단(ADR-041 §8)은 그대로다.
  // 읽기 기록만 들어오면 다른 기기의 변경으로 세지 않는다(ADR-069 §6, 판단은 store-v2.js remoteChanges).
  const cases = [
    ["bookmark", (doc) => { doc.bookmarks.items.b1 = { id: "b1", type: "bookmark", parentId: null, _order: 0, _u: 9 }; }, true],
    ["fontSize", (doc) => { doc.settings.fontSize = { v: 22, _u: 9 }; }, true],
    ["lastRead", (doc) => { doc.lastRead = { v: { bookId: "exo", chapter: 3, verse: 4 }, _u: 9 }; }, true],
    ["reading", (doc) => { doc.reading = { counts: { B: { gen: [2] } }, cheered: 1 }; }, false],
  ];
  for (const [name, change, had] of cases) {
    const merged = () => { const d = localDoc("merged"); change(d); return d; };
    const h = mergeSaveMachine({ had, merged });
    const fonts = [];
    let redraws = 0;
    h.ctx.applyFontSize = (v) => { fonts.push(v); };
    h.ctx.redrawIfSyncedSettingsChanged = () => { redraws++; };
    h.machine.enable();
    await h.drain(8);
    assert.deepEqual(h.snackbar, [], name);
    assert.deepEqual(fonts, name === "fontSize" ? [22] : [], name);
    assert.equal(redraws, 1, name);
  }
});

test("88b. 병합이 설정을 바꾸면 열린 설정 화면을 한 번 다시 그린다. 설정이 그대로면 그리지 않는다", async () => {
  // 설정 화면은 그린 때의 값을 보이므로, 다시 그리지 않으면 테마는 다크인데 「라이트」가 고른 채로 보인다
  const count = async (change) => {
    const h = mergeSaveMachine({ had: true, merged: () => { const d = localDoc("merged"); change(d); return d; } });
    /** @type {string[]} */
    const calls = [];
    h.ctx.applyTheme = (v) => { calls.push(`theme ${v}`); };
    h.ctx.applySeasonBg = (v) => { calls.push(`season ${v}`); };
    h.ctx.rebuildDriveSyncSection = () => { calls.push("redraw"); };
    h.machine.enable();
    await h.drain(8);
    // enable() and the end of the cycle redraw it too (auth state): count the redraws right after the applied values
    return calls;
  };
  const base = (await count((d) => { d.lastRead = { v: { bookId: "exo", chapter: 3, verse: 4 }, _u: 9 }; })).length;
  const both = await count((d) => { d.settings.theme = { v: "dark", _u: 9 }; d.settings.seasonBg = { v: false, _u: 9 }; });
  assert.equal(both.length, base + 3);
  assert.deepEqual(both.slice(both.indexOf("theme dark"), both.indexOf("theme dark") + 3), ["theme dark", "season false", "redraw"]);
  const plainKey = await count((d) => { d.settings.startPage = { v: "lectionary", _u: 9 }; });
  assert.equal(plainKey.length, base + 1, "적용할 함수가 없는 설정도 화면에는 보인다");
});

test("88c. 받은 자동 업데이트는 업데이트 알림에 적용하고, 값이 같은 위치는 바뀐 것으로 세지 않는다(ADR-112 §1)", async () => {
  const place = () => ({ lat: 37.6, lon: 127, zone: "Asia/Seoul" });
  const count = async (change, before) => {
    const h = mergeSaveMachine({ had: true, before, merged: () => { const d = localDoc("merged"); change(d); return d; } });
    const calls = [];
    h.ctx.applyAutoUpdateSetting = () => { calls.push("auto"); };
    h.ctx.rebuildDriveSyncSection = () => { calls.push("redraw"); };
    h.machine.enable();
    await h.drain(8);
    return calls;
  };
  const base = (await count(() => {})).length;
  const auto = await count((d) => { d.settings.autoUpdate = { v: false, _u: 9 }; });
  assert.equal(auto.filter((c) => c === "auto").length, 1);
  assert.equal(auto.length, base + 2);
  // 위치는 객체라, 받은 사본과 기기의 사본은 내용이 같아도 다른 객체다
  const held = { ...localDoc("x").settings, sunsetPlace: { v: place(), _u: 5 } };
  assert.equal((await count((d) => { d.settings.sunsetPlace = { v: place(), _u: 5 }; }, held)).length, base);
  assert.equal((await count((d) => { d.settings.sunsetPlace = { v: false, _u: 9 }; }, held)).length, base + 1);
});

test("88d. 더 늦은 시각이 없어도(시각 0으로 옮긴 값) 바뀐 자동 업데이트를 적용한다(ADR-112 §2)", async () => {
  const h = mergeSaveMachine({ had: false, merged: () => { const d = localDoc("merged"); d.settings.autoUpdate = { v: 0, _u: 0 }; return d; } });
  let applied = 0;
  h.ctx.applyAutoUpdateSetting = () => { applied++; };
  h.machine.enable();
  await h.drain(8);
  assert.equal(applied, 1);
});

test("88e. 켬과 끔이 그대로면(값이 없던 켬, 시각 0으로 옮긴 끔 0) 받은 자동 업데이트를 업데이트 알림에 다시 적용하지 않는다", async () => {
  const count = async (was, v) => {
    const before = { ...localDoc("x").settings, autoUpdate: was };
    const h = mergeSaveMachine({ had: true, before, merged: () => { const d = localDoc("merged"); d.settings.autoUpdate = { v, _u: 9 }; return d; } });
    let applied = 0;
    h.ctx.applyAutoUpdateSetting = () => { applied++; };
    h.machine.enable();
    await h.drain(8);
    return applied;
  };
  assert.equal(await count({ v: null, _u: 0 }, true), 0, "처음부터 켬: 직접 확인해 연 알림을 닫지 않는다");
  assert.equal(await count({ v: 0, _u: 0 }, false), 0, "옮긴 끔: 「나중에」로 닫은 알림을 다시 띄우지 않는다");
  assert.equal(await count({ v: null, _u: 0 }, false), 1);
  assert.equal(await count({ v: 0, _u: 0 }, true), 1);
});

test("89. 병합 결과를 저장하면 readingProgress.cheerIfDue를 한 번 호출하고, 저장이 거절되면 호출하지 않는다", async () => {
  for (const [outcome, calls] of [["saved", 1], ["full", 0], ["failed", 0]]) {
    let called = 0;
    const h = mergeSaveMachine({ outcome });
    h.ctx.readingProgress = { cheerIfDue: () => { called++; } };
    h.machine.enable();
    await h.drain(8);
    assert.equal(called, calls, outcome);
  }
});

test("100. 병합한 설정은 값이 바뀐 것만 적용한다 — 다른 기기의 읽던 위치만 오면 오디오북 바와 글자 크기를 다시 그리지 않는다", async () => {
  // applyAudioShow는 화면의 장으로 바를 다시 그려, 화면이 사용자를 기다리는 동안 다음 장으로 넘어간 소리를 멈춘다(ADR-073 §3).
  // pull은 30-40초마다 오므로(ADR-079 §1), 다른 기기의 변경이 있을 때마다 다시 적용하면 그때마다 멈춘다.
  const settings = { fontSize: { v: 22, _u: 5 }, audioShow: { v: true, _u: 5 } };
  const withSettings = (s, lastRead) => () => ({ ...localDoc("merged"), settings: { ...localDoc("x").settings, ...s }, ...(lastRead ? { lastRead } : {}) });
  const before = { ...localDoc("x").settings, ...settings };
  const applied = [];
  const { machine, drain, ctx } = loadMachine({
    initialRefreshToken: "rt-x",
    cycle: [
      (deps) => { deps.apply(withSettings(settings, { v: { bookId: "exo", chapter: 3, verse: 4 }, _u: 9 })(), true, before); return DONE; },
      (deps) => { deps.apply(withSettings({ ...settings, fontSize: { v: 24, _u: 9 } })(), true, before); return DONE; },
    ],
  });
  ctx.applyFontSize = (v) => { applied.push(["fontSize", v]); };
  ctx.applyAudioShow = (v) => { applied.push(["audioShow", v]); };
  machine.enable();
  await drain(8);
  assert.deepEqual(applied, [], "바뀐 설정이 없다");
  machine.requestSync();
  await drain(8);
  assert.deepEqual(applied, [["fontSize", 24]], "바뀐 글자 크기만 적용한다");
});

// ── 받기만 하는 동기화(pull, ADR-079 §1) ──────────────────────────────────────
// 앱이 보이는 동안 30초쯤마다(drive-sync.js) 다른 기기의 변경을 받아 온다. 받기만 하고 이 기기의 변경은 올리지 않는다
// (사이클의 deps.pull, cycle.test.js 7, 17). 이 기기의 변경은 정한 때의 보통 동기화가 올린다.

test("94. pull은 도는 사이클이나 기다리는 다시 시도가 있으면 하지 않고, 편집의 요청과 달리 다음 사이클을 남기지 않는다", async () => {
  const held = heldCycle();
  const { machine, drain, fireAllTimers, logEntries, cycle } = loadMachine({
    initialRefreshToken: "rt-x",
    useRealTimers: false,
    cycle: [FAIL("http_500"), DONE, held.outcome, DONE],
  });
  machine.enable();
  await drain(6);
  assert.equal(cycle.calls.length, 1);
  assert.equal(machine.getState(), "IDLE");
  // 실패한 사이클의 다시 시도가 기다린다: pull은 하지 않는다(그 타이머를 지우지도 않는다)
  machine.requestSync({ pull: true });
  await drain(6);
  assert.equal(cycle.calls.length, 1, "pull은 하지 않았다");
  fireAllTimers();
  await drain(6);
  assert.equal(cycle.calls.length, 2, "다시 시도는 그대로 돈다");
  assert.equal(cycle.calls[1].pull, false, "다시 시도는 보통 동기화다");
  assert.ok(!logEntries.some((e) => e.event === "PULL"));

  // 도는 사이클 중의 pull은 버린다. 편집의 요청은 한 사이클을 더 남긴다.
  machine.requestSync();
  await drain(4);
  assert.equal(machine.getState(), "SYNCING");
  machine.requestSync({ pull: true });
  held.release(DONE);
  await drain(8);
  assert.equal(cycle.calls.length, 3, "사이클 중의 pull은 다음 사이클을 남기지 않는다");
  assert.equal(machine.getState(), "IDLE");
  assert.ok(!logEntries.some((e) => e.event === "SYNC_THROTTLED"), "pull의 건너뜀은 기록하지 않는다");
});

test("95. pull은 앱으로 돌아올 때의 동기화(throttle 폴)를 대신하지 않는다 — 바로 뒤의 폴도, 도는 pull 중의 폴도 보통 동기화로 돈다", async () => {
  const held = heldCycle();
  const { machine, drain, logEntries, cycle } = loadMachine({
    initialRefreshToken: "rt-x",
    cycle: [DONE, DONE, DONE, held.outcome, DONE],
  });
  machine.enable();
  await drain(8);
  // 보통 동기화가 끝난 지 1ms 넘게 지난 뒤 pull이 끝났다. 앱으로 돌아올 때의 폴은 보통 동기화로부터의 시간만 센다.
  await new Promise((r) => setTimeout(r, 5));
  machine.requestSync({ pull: true });
  await drain(8);
  assert.equal(cycle.calls[1].pull, true);
  machine.requestSync({ throttleMs: 2 });
  await drain(8);
  assert.equal(cycle.calls.length, 3, "pull 바로 뒤의 폴도 돈다");
  assert.equal(cycle.calls[2].pull, false);
  assert.ok(!logEntries.some((e) => e.event === "SYNC_THROTTLED"));

  // 도는 pull 중에 온 폴은 끝난 뒤 보통 사이클을 한 번 더 남긴다
  await new Promise((r) => setTimeout(r, 5));
  machine.requestSync({ pull: true });
  await held.reached;
  assert.equal(machine.getState(), "SYNCING");
  machine.requestSync({ throttleMs: 15_000 });
  held.release(DONE);
  await drain(10);
  assert.equal(cycle.calls.length, 5, "pull 뒤에 보통 사이클이 돈다");
  assert.equal(cycle.calls[4].pull, false);
  assert.equal(machine.getState(), "IDLE");
});

test("97. OFFLINE에서 pull은 30초 창마다 한 번만 다시 연결한다 — 10초마다 토큰을 갱신하지 않는다", async () => {
  let refreshes = 0;
  const { machine, drain, ctx } = loadMachine({
    initialRefreshToken: "rt-x",
    onlineFlag: false,
    cycle: [FAIL("http_500")],
    overrideStubs: { T: {
      refreshAccessToken: async () => { refreshes++; return refreshes === 1
        ? { ok: true, status: 200, access_token: "at-1" }
        : { ok: false, status: 0 }; },
    } },
  });
  machine.enable();
  await drain(8);
  assert.equal(machine.getState(), "OFFLINE");
  // 인터넷이 막힌 와이파이: 기기는 온라인으로 보인다
  ctx.navigator.onLine = true;
  const before = refreshes;
  for (let i = 0; i < 3; i++) {
    machine.requestSync({ pull: true, throttleMs: 30_000 });
    await drain(8);
  }
  assert.equal(machine.getState(), "OFFLINE");
  assert.equal(refreshes, before + 1, "30초 안의 pull 셋은 한 번만 다시 연결한다");
  // 사용자가 시작한 요청은 그대로 다시 연결한다
  machine.requestSync();
  await drain(8);
  assert.equal(refreshes, before + 2);
});

test("124. lastFullSync는 올릴 수 있는 사이클이 시작하고 끝난 때만 담는다 — 받기만 하는 사이클은 바꾸지 않는다(읽던 위치의 동기화가 본다, ADR-079 §1)", async () => {
  const held = heldCycle();
  const { machine, drain, cycle } = loadMachine({ initialRefreshToken: "rt-x", cycle: [DONE, held.outcome, DONE] });
  assert.deepEqual({ ...machine.lastFullSync() }, { startedAt: 0, endedAt: 0, okStartedAt: 0 }, "아직 사이클이 없다");
  const t0 = Date.now();
  machine.enable();
  await drain(8);
  assert.equal(cycle.calls.length, 1);
  const first = { ...machine.lastFullSync() };
  assert.ok(first.startedAt >= t0 && first.endedAt >= first.startedAt, JSON.stringify(first));

  // 도는 보통 사이클: 시작한 때는 바로 바뀌고, 끝난 때는 끝난 뒤에 바뀐다
  await new Promise((r) => setTimeout(r, 5));
  machine.requestSync();
  await held.reached;
  const running = { ...machine.lastFullSync() };
  assert.ok(running.startedAt > first.endedAt, "시작한 때는 사이클을 시작할 때 적는다");
  assert.equal(running.endedAt, first.endedAt, "끝난 때는 아직 앞 사이클의 것이다");
  held.release(DONE);
  await drain(8);
  const second = { ...machine.lastFullSync() };
  assert.ok(second.endedAt >= second.startedAt && second.startedAt === running.startedAt);

  // 받기만 하는 사이클은 바꾸지 않는다
  await new Promise((r) => setTimeout(r, 5));
  machine.requestSync({ pull: true });
  await drain(8);
  assert.equal(cycle.calls[2].pull, true);
  assert.deepEqual({ ...machine.lastFullSync() }, second);
});

test("97a. OFFLINE에서 3초 건너뛰기의 받기도 30초에 한 번만 다시 연결한다 — 기기를 다시 볼 때의 받기가 토큰 갱신을 늘리지 않는다", async () => {
  let refreshes = 0;
  const { machine, drain, ctx } = loadMachine({
    initialRefreshToken: "rt-x",
    onlineFlag: false,
    cycle: [FAIL("http_500")],
    overrideStubs: { T: {
      refreshAccessToken: async () => { refreshes++; return refreshes === 1
        ? { ok: true, status: 200, access_token: "at-1" }
        : { ok: false, status: 0 }; },
    } },
  });
  machine.enable();
  await drain(8);
  assert.equal(machine.getState(), "OFFLINE");
  ctx.navigator.onLine = true;
  const before = refreshes;
  machine.requestSync({ pull: true, throttleMs: 3_000 });
  await drain(8);
  assert.equal(refreshes, before + 1);
  // 4초 뒤의 받기: 3초 창은 지났지만 30초는 아니다. The machine reads the context's Date at each call.
  let shift = 4_000;
  ctx.Date = class extends Date { static now() { return super.now() + shift; } };
  machine.requestSync({ pull: true, throttleMs: 3_000 });
  await drain(8);
  assert.equal(refreshes, before + 1, "4초 간격의 받기 둘은 한 번만 다시 연결한다");
  shift = 31_000;
  machine.requestSync({ pull: true, throttleMs: 3_000 });
  await drain(8);
  assert.equal(refreshes, before + 2, "30초가 지나면 다시 연결한다");
});

test("125. 앱으로 돌아올 때(drive-sync.js pollSync): 보통 동기화 요청 바로 뒤의 받기는 보통 동기화가 시작하면 버려지고, 15초 건너뛰기에 걸리면 돈다", async () => {
  const { machine, drain, cycle } = loadMachine({ initialRefreshToken: "rt-x" });
  machine.enable();
  await drain(8);
  assert.equal(cycle.calls.length, 1);
  // 보통 동기화가 방금 끝났다: 보통 동기화는 건너뛰고 받기가 돈다(3초 건너뛰기는 지나게 한다)
  await new Promise((r) => setTimeout(r, 5));
  machine.requestSync({ throttleMs: 15_000 });
  machine.requestSync({ pull: true, throttleMs: 2 });
  await drain(8);
  assert.equal(cycle.calls.length, 2);
  assert.equal(cycle.calls[1].pull, true, "보통 동기화를 건너뛰어 받기가 돈다");
  // 보통 동기화가 돌면 받기는 겹치지 않는다
  await new Promise((r) => setTimeout(r, 5));
  machine.requestSync({ throttleMs: 1 });
  machine.requestSync({ pull: true, throttleMs: 1 });
  await drain(8);
  assert.equal(cycle.calls.length, 3, "사이클은 하나만 돈다");
  assert.equal(cycle.calls[2].pull, false);
  assert.equal(machine.getState(), "IDLE");
});

test("126. lastFullSync의 okStartedAt은 성공한 보통 사이클이 시작한 때다 — 실패한 사이클과 받기만 하는 사이클은 바꾸지 않는다", async () => {
  const { machine, drain, cycle } = loadMachine({
    initialRefreshToken: "rt-x",
    useRealTimers: false,
    cycle: [DONE, FAIL("http_500"), DONE],
  });
  machine.enable();
  await drain(8);
  const first = { ...machine.lastFullSync() };
  assert.ok(first.okStartedAt > 0 && first.okStartedAt === first.startedAt, JSON.stringify(first));
  await new Promise((r) => setImmediate(r));
  const before = Date.now();
  while (Date.now() === before) { /* the next ms, so the failed cycle starts later */ }
  machine.requestSync();
  await drain(8);
  assert.equal(cycle.calls.length, 2);
  const failed = { ...machine.lastFullSync() };
  assert.ok(failed.startedAt > first.startedAt, "실패한 사이클도 시작한 때는 적는다");
  assert.equal(failed.okStartedAt, first.okStartedAt, "실패한 사이클은 성공한 때를 바꾸지 않는다");
  machine.dispatch({ type: "SYNC_REQUEST", pull: true });
  await drain(8);
  assert.equal(cycle.calls[2].pull, true);
  assert.equal(machine.lastFullSync().okStartedAt, first.okStartedAt, "받기만 하는 사이클도 바꾸지 않는다");
});

test("98. pull이 다른 기기의 변경을 저장하지 못하면 알리지 않는다 — 저장 공간 안내는 한 번, 「불러오지 못했습니다」는 정한 때의 동기화가 띄운다", async () => {
  // 저장 공간 안내는 앱을 연 때의 동기화가 이미 한 번 띄웠다(저장할 때까지 다시 띄우지 않는다).
  for (const outcome of ["failed", "full"]) {
    const h = mergeSaveMachine({ outcome });
    h.machine.enable();
    await h.drain(8);
    h.snackbar.length = 0;
    const saveFails = () => h.logEntries.filter((e) => e.kind === "ERROR" && e.event === "MERGE_SAVE_FAIL").length;
    const before = saveFails();
    for (let i = 0; i < 3; i++) { h.machine.requestSync({ pull: true }); await h.drain(8); }
    assert.deepEqual(h.snackbar, [], `${outcome}: 받기만 하는 동안`);
    // 저장하지 못하면 아무것도 적지 않아 pull마다 다시 거절된다. 오류 기록(20줄)을 채우지 않게 pull은 한 번만 적는다.
    assert.equal(saveFails(), before + 1, `${outcome}: pull의 저장 실패 기록은 한 번`);
    h.machine.requestSync();
    await h.drain(8);
    assert.deepEqual(h.snackbar, outcome === "full" ? [] : ["다른 기기에서 변경된 데이터를 불러오지 못했습니다."], `${outcome}: 정한 때`);
    assert.equal(saveFails(), before + 2, `${outcome}: 보통 사이클은 그대로 적는다`);
  }
});

test("99. 실패한 pull은 다시 시도하지 않는다 — 다음 pull이 다시 시도이고, 오프라인이면 OFFLINE에서 기다린다. 401은 재인증한다", async () => {
  const h = loadMachine({ initialRefreshToken: "rt-x", useRealTimers: false, cycle: [DONE, FAIL("http_429"), FAIL("http_429"), FAIL("http_429")] });
  h.machine.enable();
  await h.drain(8);
  assert.equal(h.machine.getState(), "IDLE");
  // 드라이브가 요청 제한(429)을 계속 돌려준다: pull마다 한 번만 묻고, 다시 시도를 잡지 않는다
  for (let i = 0; i < 3; i++) {
    h.machine.requestSync({ pull: true });
    await h.drain(8);
    h.fireAllTimers();
    await h.drain(8);
  }
  assert.equal(h.cycle.calls.length, 4, "pull 세 번에 사이클 세 번");
  assert.equal(h.machine.getState(), "IDLE");
  assert.ok(h.logEntries.some((e) => e.event === "PULL_FAIL"), "PULL_FAIL");
  assert.ok(!h.logEntries.some((e) => e.event === "RETRY_SCHEDULED"), "다시 시도를 잡지 않는다");
  assert.ok(!h.logEntries.some((e) => e.kind === "ERROR"), "오류 기록을 채우지 않는다");
  // 기기가 오프라인이 되면 OFFLINE에서 `online` 이벤트를 기다리고, 그동안 pull은 묻지 않는다
  h.cycle.queue.push(FAIL("http_0"));
  h.ctx.navigator.onLine = false;
  h.machine.requestSync({ pull: true });
  await h.drain(8);
  assert.equal(h.machine.getState(), "OFFLINE");
  const offline = h.cycle.calls.length;
  h.machine.requestSync({ pull: true });
  await h.drain(8);
  assert.equal(h.cycle.calls.length, offline);

  // 받기만 하는 사이클의 401도 재인증한다(SYNC_FAIL "401").
  const r = loadMachine({ initialRefreshToken: "rt-x", cycle: [DONE, FAIL("401"), DONE] });
  r.machine.enable();
  await r.drain(8);
  r.machine.requestSync({ pull: true });
  await r.drain(10);
  assert.ok(r.logEntries.some((e) => e.event === "REAUTH"), "재인증");
  assert.equal(r.cycle.calls.length, 3);
});

// ── Group 24: 사이클과 그 잠금 (2단계 계획 해석 4, 6, 12) ───────────────────────────────────────
// 사이클 전체가 Web Lock `bible-drive-sync` 안에서 돈다. 잠금에 들어가면 쓸 수 있는지를 한 번 보고, 계정을 판단한 뒤
// cycle.js를 부른다. 받기만 하는 사이클은 기다리지 않는다.

test("the cycle gets the token, the settled account, pull, the app version and the machine's apply", async () => {
  const { machine, drain, cycle, ctx } = loadMachine({ initialRefreshToken: "rt-x" });
  ctx.appVersion = "2.4.0";
  machine.enable();
  await drain(8);
  machine.requestSync({ pull: true });
  await drain(8);
  assert.equal(cycle.calls.length, 2);
  const [full, pull] = cycle.calls;
  assert.equal(full.token, machine.getToken());
  assert.equal(full.account, "h:test-sub", "판단한 계정의 해시");
  assert.equal(full.pull, false);
  assert.equal(pull.pull, true);
  assert.equal(full.appVersion, "2.4.0");
  assert.equal(full.isLive("x"), false, "끝난 뒤의 사이클은 살아 있지 않다");
  assert.equal(typeof full.apply, "function");
  assert.equal(full.accountMoved("upload"), false, "계정이 그대로면 거짓");
  // version.json이 아직 오지 않았으면 빈 글자다.
  const early = loadMachine({ initialRefreshToken: "rt-x" });
  early.machine.enable();
  await early.drain(8);
  assert.equal(early.cycle.calls[0].appVersion, "");
});

test("a cycle that made a new device id (rerun) is followed by one more full cycle at once", async () => {
  const { machine, drain, cycle } = loadMachine({ initialRefreshToken: "rt-x", cycle: [{ ...DONE, rerun: true }, DONE] });
  machine.enable();
  await drain(10);
  assert.equal(cycle.calls.length, 2, "다음 사이클이 새 식별자로 올린다");
  assert.equal(cycle.calls[1].pull, false);
  assert.equal(machine.getState(), "IDLE");
  // 받기만 하는 사이클이 새 식별자를 만들어도 다음은 보통 사이클이다.
  const p = loadMachine({ initialRefreshToken: "rt-x", cycle: [DONE, { ...DONE, rerun: true }, DONE] });
  p.machine.enable();
  await p.drain(8);
  p.machine.requestSync({ pull: true });
  await p.drain(10);
  assert.equal(p.cycle.calls.length, 3);
  assert.equal(p.cycle.calls[2].pull, false);
});

test("a cycle the account move ended (accountMoved) reloads and settles nothing", async () => {
  const h = loadMachine({
    initialRefreshToken: "rt-x",
    cycle: [(deps) => { h.stubs.A.state.hash = "h:other"; return deps.accountMoved("upload") ? ENDED : DONE; }],
  });
  h.machine.enable();
  await h.drain(10);
  assert.equal(h.reloads.count, 1);
  assert.ok(h.logEntries.some((e) => e.event === "ACCOUNT_MISMATCH" && e.at === "upload"));
  assert.ok(!h.logEntries.some((e) => e.kind === "ACTION" && e.event === "SYNC_DONE"));
  assert.equal(h.machine.getState(), "IDLE");
});

test("a pull while another tab holds the sync lock starts nothing and returns to IDLE", async () => {
  const locks = makeFakeLocks();
  const held = heldCycle();
  const tab1 = loadMachine({ initialRefreshToken: "rt-x", locks, cycle: [DONE, held.outcome] });
  const tab2 = loadMachine({ initialRefreshToken: "rt-x", locks, useRealTimers: false, initialStorage: { [REDIRECT_ATTEMPTS_KEY]: "1" } });
  tab1.machine.enable();
  tab2.machine.enable();
  await tab1.drain(8);
  await tab2.drain(8);
  assert.equal(tab2.cycle.calls.length, 1);
  tab2.localStorage.setItem(REDIRECT_ATTEMPTS_KEY, "1");
  tab1.machine.requestSync();
  await held.reached;
  assert.equal(locks.held(SYNC_LOCK_NAME), true, "탭 1이 잠금을 쥐고 있다");
  const settles = tab2.stubs.A.calls.settle.length;
  tab2.machine.requestSync({ pull: true });
  await tab2.drain(8);
  assert.equal(tab2.cycle.calls.length, 1, "받기만 하는 사이클은 기다리지 않고 아무것도 하지 않는다");
  assert.equal(tab2.machine.getState(), "IDLE");
  assert.ok(tab2.logEntries.some((e) => e.kind === "TRANSITION" && e.event === "SYNC_SKIPPED" && e.to === "IDLE"));
  assert.equal(tab2.stubs.A.calls.settle.length, settles, "계정도 판단하지 않는다");
  assert.equal(tab2.localStorage.getItem(REDIRECT_ATTEMPTS_KEY), "1", "시도 횟수를 건드리지 않는다");
  assert.ok(!tab2.logEntries.some((e) => e.event === "RETRY_SCHEDULED" || e.event === "PULL_FAIL"), "다시 시도를 잡지 않는다");
  held.release(DONE);
  await tab1.drain(8);
  tab2.machine.requestSync({ pull: true, throttleMs: 0 });
  await tab2.drain(8);
  assert.equal(tab2.cycle.calls.length, 2, "잠금이 풀리면 다음 pull이 돈다");
});

test("a pull skipped for the lock keeps a request that came meanwhile and runs it after", async () => {
  const locks = makeFakeLocks();
  const held = heldCycle();
  const tab1 = loadMachine({ initialRefreshToken: "rt-x", locks, cycle: [held.outcome] });
  tab1.machine.enable();
  await held.reached;
  // 탭 2의 pull이 잠금을 묻는 사이 편집의 요청이 온다.
  const tab2 = loadMachine({ initialRefreshToken: "rt-x", locks });
  tab2.machine.enable();
  await tab2.drain(8);
  assert.equal(tab2.cycle.calls.length, 0, "탭 2의 보통 사이클은 잠금을 기다린다");
  held.release(DONE);
  await tab2.drain(8);
  assert.equal(tab2.cycle.calls.length, 1);
  const held2 = heldCycle();
  tab1.cycle.queue.push(held2.outcome);
  tab1.machine.requestSync();
  await held2.reached;
  tab2.machine.requestSync({ pull: true });
  tab2.machine.requestSync();   // pull이 도는 중의 편집 요청
  await tab2.drain(8);
  assert.equal(tab2.cycle.calls.length, 1, "pull은 건너뛰었다");
  assert.equal(tab2.machine.getState(), "SYNCING", "남은 요청의 보통 사이클이 잠금을 기다린다");
  held2.release(DONE);
  await tab2.drain(10);
  assert.equal(tab2.cycle.calls.length, 2, "남은 요청이 돈다");
  assert.equal(tab2.cycle.calls[1].pull, false);
  assert.equal(tab2.machine.getState(), "IDLE");
});

test("a full cycle waits for the lock, then checks the account once inside it", async () => {
  const locks = makeFakeLocks();
  const held = heldCycle();
  const tab1 = loadMachine({ initialRefreshToken: "rt-x", locks, cycle: [held.outcome] });
  tab1.machine.enable();
  await held.reached;
  let writableAsked = 0;
  const tab2 = loadMachine({ initialRefreshToken: "rt-x", locks });
  const writable = tab2.stubs.A.writable;
  tab2.stubs.A.writable = () => { writableAsked++; return writable(); };
  tab2.machine.enable();
  await tab2.drain(8);
  assert.equal(tab2.machine.getState(), "SYNCING", "보통 사이클은 잠금을 기다린다");
  assert.equal(writableAsked, 0, "기다리는 동안은 계정을 보지 않는다");
  assert.equal(tab2.stubs.A.calls.settle.length, 0);
  assert.equal(tab2.cycle.calls.length, 0);
  // 탭 1이 잠금을 쥔 동안 다른 계정을 기억했다: 탭 2는 잠금에 들어가 한 번 보고 다시 불러온다.
  tab2.stubs.A.state.writable = false;
  held.release(DONE);
  await tab2.drain(8);
  assert.ok(writableAsked >= 1, "잠금 안에서 본다");
  assert.ok(tab2.logEntries.some((e) => e.event === "ACCOUNT_MISMATCH" && e.at === "lock"));
  assert.equal(tab2.reloads.count, 1);
  assert.equal(tab2.stubs.A.calls.settle.length, 0, "판단하지 않는다");
  assert.equal(tab2.cycle.calls.length, 0, "드라이브에 요청하지 않는다");
  assert.equal(tab2.machine.getState(), "IDLE");
});

test("the account is settled inside the sync lock", async () => {
  const { machine, drain, stubs, locks } = loadMachine({ initialRefreshToken: "rt-x", locks: true });
  machine.enable();
  await drain(10);
  assert.deepEqual(stubs.A.calls.settle, ["h:test-sub"]);
  assert.deepEqual(stubs.A.calls.settleLocked, [true], "잠금을 쥔 채 판단한다");
  assert.deepEqual(locks.granted, [SYNC_LOCK_NAME]);
  assert.equal(locks.held(SYNC_LOCK_NAME), false, "사이클이 끝나면 놓는다");
  // Web Locks가 없는 브라우저(iOS 15.4 전)는 잠그지 않고 돈다.
  const bare = loadMachine({ initialRefreshToken: "rt-x" });
  bare.machine.enable();
  await bare.drain(10);
  assert.deepEqual(bare.stubs.A.calls.settleLocked, [null]);
  assert.equal(bare.cycle.calls.length, 1);
});

test("a queued full cycle stopped by sign-out frees the lock", async () => {
  const locks = makeFakeLocks();
  const held = heldCycle();
  const tab1 = loadMachine({ initialRefreshToken: "rt-x", locks, cycle: [held.outcome] });
  tab1.machine.enable();
  await held.reached;
  const tab2 = loadMachine({ initialRefreshToken: "rt-x", locks });
  tab2.machine.enable();
  await tab2.drain(8);
  assert.equal(tab2.machine.getState(), "SYNCING", "탭 2의 보통 사이클이 잠금을 기다린다");
  tab2.machine.disable();   // 기다리는 사이 로그아웃
  held.release(DONE);
  await tab2.drain(8);
  assert.equal(tab2.cycle.calls.length, 0, "잠금을 받아도 사이클을 돌리지 않는다");
  assert.equal(locks.held(SYNC_LOCK_NAME), false, "잠금을 곧바로 놓는다");
  assert.ok(!tab2.logEntries.some((e) => e.kind === "ACTION" && (e.event === "SYNC_DONE" || e.event === "SYNC_FAIL")));
  tab1.machine.requestSync();
  await tab1.drain(8);
  assert.equal(tab1.cycle.calls.length, 2, "다음 사이클이 잠금을 받는다");
  assert.equal(tab1.machine.getState(), "IDLE");
});

test("an exception inside the lock releases it", async () => {
  const { machine, drain, locks, logEntries, cycle } = loadMachine({
    initialRefreshToken: "rt-x", locks: true, cycle: [() => { throw new Error("boom"); }],
  });
  machine.enable();
  await drain(8);
  assert.ok(logEntries.some((e) => e.event === "SYNC_EXCEPTION" && e.reason === "boom"));
  assert.equal(machine.getState(), "ERROR", "예외는 지금처럼 오류로 끝난다");
  assert.equal(locks.held(SYNC_LOCK_NAME), false, "잠금을 놓는다");
  // Another request (another tab of this device) gets it.
  let ran = false;
  await locks.request(SYNC_LOCK_NAME, () => { ran = true; });
  assert.equal(ran, true);
  assert.equal(cycle.calls.length, 1);
});

test("a receive-only cycle logs PULL only once it holds the lock", async () => {
  const locks = makeFakeLocks();
  const held = heldCycle();
  const tab1 = loadMachine({ initialRefreshToken: "rt-x", locks, cycle: [DONE, held.outcome] });
  const tab2 = loadMachine({ initialRefreshToken: "rt-x", locks });
  tab1.machine.enable();
  tab2.machine.enable();
  await tab1.drain(8);
  await tab2.drain(8);
  tab1.machine.requestSync();
  await held.reached;
  tab2.machine.requestSync({ pull: true });
  await tab2.drain(8);
  assert.ok(tab2.logEntries.some((e) => e.event === "SYNC_SKIPPED"));
  assert.ok(!tab2.logEntries.some((e) => e.event === "PULL"), "잠금을 받지 못한 pull은 PULL을 남기지 않는다");
  held.release(DONE);
  await tab1.drain(8);
  tab2.machine.requestSync({ pull: true, throttleMs: 0 });
  await tab2.drain(8);
  assert.equal(tab2.logEntries.filter((e) => e.event === "PULL").length, 1, "잠금을 받은 pull은 남긴다");
});

test("isHeld is true after no_sub and false after a new page", async () => {
  const noSub = { fetchUserInfo: async () => ({ ok: true, status: 200, email: "test@example.com", sub: null }) };
  const h = loadMachine({ initialRefreshToken: "rt-x", overrideStubs: { T: noSub } });
  assert.equal(h.machine.isHeld(), false);
  h.machine.enable();
  await h.drain(10);
  assert.equal(h.machine.isHeld(), true, "sub이 없어 멈췄다");
  assert.equal(h.machine.getState(), "IDLE", "상태는 IDLE이라 설정은 isHeld로 멈춤을 안다");
  const next = loadMachine({ initialRefreshToken: "rt-x" });
  assert.equal(next.machine.isHeld(), false, "새 페이지");
  next.machine.enable();
  await next.drain(10);
  assert.equal(next.machine.isHeld(), false);
  // 다시 불러올 페이지(reloading)는 멈춤으로 보이지 않는다.
  const moving = loadMachine({ initialRefreshToken: "rt-x", accounts: { writable: false } });
  moving.machine.enable();
  await moving.drain(10);
  assert.equal(moving.reloads.count, 1);
  assert.equal(moving.machine.isHeld(), false);
});

// ── Group 25: 로그인한 계정에 합친다 — 계정을 판단한 뒤에 동기화한다 (ADR-082) ─────────────────────────────
// 토큰을 받으면 userinfo로 그 토큰의 계정을 판단하고, 판단을 마친 뒤에만 사이클이 드라이브에 요청한다. 다른 계정(또는 처음
// 계정)이면 새 계정을 기억한 뒤 묻지 않고 합친다. 101-107은 하네스의 syncAccounts 가짜(makeAccountsStub, 계정 해시는
// "h:" + sub)와 가짜 사이클로, 108부터는 실제 모듈을 페이지마다 싣는 하네스(loadAccountPage)로 본다.

// fetchUserInfo held until the test releases it.
function heldUserInfo(result = { ok: true, status: 200, email: "test@example.com", sub: "test-sub" }) {
  const held = { calls: 0, release: () => {} };
  const fetchUserInfo = () => {
    held.calls++;
    return new Promise((r) => { held.release = () => r(result); });
  };
  return { held, fetchUserInfo };
}

// ADR-077 §5: the log says what was settled, never whose account.
function assertNoAccountInLog(logEntries, subs = ["test-sub"]) {
  const text = JSON.stringify(logEntries);
  for (const sub of subs) assert.ok(!text.includes(sub), `기록에 sub이나 해시(${sub})가 없다`);
  assert.ok(!text.includes("@example.com"), "기록에 이메일이 없다");
}

const accountEvents = (logEntries) => logEntries.filter((e) => String(e.event).startsWith("ACCOUNT_"));

test("101. 계정을 판단하기 전에는 사이클이 드라이브에 요청하지 않는다 — 편집의 동기화, 받기, 돌아올 때의 동기화 모두", async () => {
  const { held, fetchUserInfo } = heldUserInfo();
  const { machine, drain, stubs, cycle } = loadMachine({ initialRefreshToken: "rt-x", overrideStubs: { T: { fetchUserInfo } } });
  machine.enable();
  await drain(5);
  assert.equal(held.calls, 1, "토큰을 받으면 userinfo를 요청한다");
  assert.equal(machine.getState(), "SYNCING", "사이클이 판단을 기다린다");
  machine.requestSync();                                    // 편집의 동기화(scheduleUpload)
  machine.requestSync({ pull: true, throttleMs: 30_000 });  // 30초 받기
  machine.requestSync({ throttleMs: 15_000 });              // 앱으로 돌아올 때
  await drain(5);
  assert.equal(cycle.calls.length, 0, "판단 전에는 사이클(드라이브 요청)이 없다");
  assert.equal(stubs.A.calls.settle.length, 0);
  held.release();
  await drain(12);
  assert.ok(cycle.calls.length >= 1, "판단을 마치면 사이클이 돈다");
  assert.equal(machine.getState(), "IDLE");
  assert.equal(held.calls, 1, "같은 토큰의 다음 사이클은 userinfo를 다시 요청하지 않는다");
  assert.equal(stubs.A.calls.settle.length, 1, "같은 토큰의 다음 사이클은 다시 판단하지 않는다");
});

test("102. 기억한 계정이 없거나 다른 계정이면 묻지 않고 기억한 뒤 합친다 — 기억은 드라이브 요청 전, 잠금 안에서", async () => {
  for (const [name, hash] of [["처음 로그인", null], ["다른 계정", "h:other"]]) {
    const order = [];
    const h = loadMachine({
      accounts: { hash }, locks: true,
      cycle: [(deps) => { order.push(`cycle:${h.stubs.A.state.hash}:${deps.account}:${h.stubs.V2.calls.dropReminderGroup}`); return DONE; }],
    });
    await h.machine.acceptRedirectCode("code", "verifier");
    await h.drain(10);
    assert.deepEqual(h.stubs.A.calls.settle, ["h:test-sub"], name);
    assert.deepEqual(h.stubs.A.calls.settleLocked, [true], `${name}: 잠금 안에서 판단한다`);
    assert.equal(h.stubs.A.state.hash, "h:test-sub", `${name}: 새 계정을 기억한다`);
    assert.deepEqual(order, ["cycle:h:test-sub:h:test-sub:1"], `${name}: 기억하고 앞의 계정의 그룹 비밀값을 뺀 뒤에 그 계정으로 사이클이 돈다`);
    assert.equal(h.reloads.count, 0, `${name}: 다시 불러오지 않는다`);
    assert.equal(h.machine.getState(), "IDLE");
    assert.deepEqual(accountEvents(h.logEntries).map((e) => e.event), ["ACCOUNT_ADOPT"], name);
    assertNoAccountInLog(h.logEntries, ["test-sub", "h:other"]);
  }
});

test("103. 같은 계정의 토큰은 그대로 동기화한다", async () => {
  const { machine, drain, stubs, logEntries, reloads, cycle } = loadMachine({ initialRefreshToken: "rt-x" });
  machine.enable();
  await drain(10);
  assert.deepEqual(stubs.A.calls.settle, ["h:test-sub"]);
  assert.equal(reloads.count, 0);
  assert.equal(cycle.calls.length, 1);
  assert.deepEqual(accountEvents(logEntries).map((e) => e.event), ["ACCOUNT_SAME"]);
  assert.equal(stubs.V2.calls.dropReminderGroup, 0, "그룹 비밀값도 그대로다");
  assertNoAccountInLog(logEntries);
});

test("104. 새 계정을 기억하지 못하면 그 세션은 동기화하지 않는다", async () => {
  const { machine, drain, logEntries, reloads, cycle } = loadMachine({
    initialRefreshToken: "rt-x",
    accounts: { hash: "h:other", settleFails: true },
  });
  machine.enable();
  await drain(10);
  assert.ok(logEntries.some((e) => e.kind === "ERROR" && e.event === "ACCOUNT_FAIL" && e.reason === "adopt"));
  assert.ok(!logEntries.some((e) => e.event === "SYNC_DONE"));
  machine.requestSync();
  await drain(5);
  assert.equal(cycle.calls.length, 0, "동기화하지 않는다");
  assert.equal(reloads.count, 0);
  assert.equal(machine.isHeld(), true);
  assertNoAccountInLog(logEntries, ["test-sub", "h:other"]);
});

test("105. userinfo 실패 — 401은 재인증, 503과 시간 초과는 다시 시도해 다시 요청, sub이 없으면 멈춘다. 병합하지 않고 이메일을 덮지 않는다", async () => {
  // 401: 지금의 재인증 경로(SYNC_FAIL "401" → 조용한 갱신 → 새 토큰)로 가고, 새 토큰의 userinfo로 판단한다.
  {
    const tokens = [];
    const results = [{ ok: false, status: 401, email: null, sub: null }, { ok: true, status: 200, email: "test@example.com", sub: "test-sub" }];
    const { machine, drain, logEntries, refreshStore, cycle } = loadMachine({
      initialRefreshToken: "rt-x",
      overrideStubs: { T: { fetchUserInfo: async (t) => { tokens.push(t); return results.shift(); } } },
    });
    machine.enable();
    await drain(15);
    assert.ok(logEntries.some((e) => e.event === "ACCOUNT_FAIL" && e.reason === "userinfo_401"));
    assert.ok(logEntries.some((e) => e.event === "REAUTH"), "재인증 경로");
    assert.equal(refreshStore._calls.load, 2, "조용한 갱신을 한 번 더 했다");
    assert.equal(tokens.length, 2, "새 토큰의 userinfo를 요청한다");
    assert.equal(cycle.calls.length, 1, "새 토큰으로 판단한 뒤 동기화한다");
  }

  // 503과 시간 초과(status 0): 네트워크 실패처럼 다시 시도하고, 다음 사이클이 userinfo를 다시 요청한다.
  for (const status of [503, 0]) {
    const results = [{ ok: false, status, email: null, sub: null }, { ok: true, status: 200, email: "test@example.com", sub: "test-sub" }];
    let calls = 0;
    const { machine, drain, fireAllTimers, logEntries, localStorage, stubs, cycle } = loadMachine({
      initialRefreshToken: "rt-x",
      useRealTimers: false,
      initialStorage: { "bible-drive-sync-email": "keep@example.com" },
      overrideStubs: { T: { fetchUserInfo: async () => { calls++; return results.shift(); } } },
    });
    machine.enable();
    await drain(10);
    assert.ok(logEntries.some((e) => e.event === "ACCOUNT_FAIL" && e.reason === `userinfo_${status}`), `ACCOUNT_FAIL userinfo_${status}`);
    assert.ok(logEntries.some((e) => e.event === "RETRY_SCHEDULED"), `${status}: 다시 시도를 예약한다`);
    assert.equal(cycle.calls.length, 0, `${status}: 사이클이 없다(병합도 없다)`);
    assert.equal(stubs.A.calls.settle.length, 0, `${status}: 판단하지 않는다`);
    assert.equal(localStorage.getItem("bible-drive-sync-email"), "keep@example.com", "실패하면 이메일을 덮지 않는다");
    fireAllTimers();
    await drain(10);
    assert.equal(calls, 2, `${status}: 다음 사이클이 userinfo를 다시 요청한다`);
    assert.equal(cycle.calls.length, 1, `${status}: 받으면 동기화한다`);
    assert.equal(localStorage.getItem("bible-drive-sync-email"), "test@example.com", "받았을 때만 이메일을 쓴다");
  }

  // 200에 sub이 없다: 그 세션은 동기화하지 않고 다시 요청하지도 않는다.
  {
    let calls = 0;
    const { machine, drain, fireAllTimers, logEntries, stubs, cycle } = loadMachine({
      initialRefreshToken: "rt-x",
      useRealTimers: false,
      overrideStubs: { T: { fetchUserInfo: async () => { calls++; return { ok: true, status: 200, email: "test@example.com", sub: null }; } } },
    });
    machine.enable();
    await drain(10);
    assert.ok(logEntries.some((e) => e.kind === "ERROR" && e.event === "ACCOUNT_FAIL" && e.reason === "no_sub"));
    fireAllTimers();
    machine.requestSync();
    await drain(10);
    assert.equal(calls, 1, "다시 요청하지 않는다");
    assert.equal(cycle.calls.length, 0);
    assert.equal(stubs.A.calls.settle.length, 0);
    assert.ok(!logEntries.some((e) => e.event === "SYNC_DONE"));
  }
});

test("106. 사이클 중 다른 탭이 계정을 바꾸면 올리지 않고 다시 불러온다 — 올리기 직전과 사이클을 시작할 때 본다", async () => {
  // 올리기 직전: 사이클이 내려받는 사이 다른 탭이 다른 계정으로 로그인했다. 사이클은 올리기 앞에서 accountMoved를 본다.
  {
    const h = loadMachine({
      initialRefreshToken: "rt-x",
      cycle: [(deps) => {
        h.stubs.A.state.hash = "h:other";
        return deps.accountMoved("upload") ? ENDED : DONE;
      }],
    });
    h.machine.enable();
    await h.drain(10);
    assert.equal(h.reloads.count, 1, "다시 불러온다");
    assert.ok(h.logEntries.some((e) => e.event === "ACCOUNT_MISMATCH" && e.at === "upload"));
    assert.ok(!h.logEntries.some((e) => e.event === "SYNC_DONE"));
  }

  // 판단을 마친 토큰의 다음 사이클: 시작할 때 계정이 다르면(또는 이 페이지가 쓸 수 없으면) 드라이브에 요청하지 않는다.
  for (const change of ["active", "writable"]) {
    const h = loadMachine({ initialRefreshToken: "rt-x" });
    h.machine.enable();
    await h.drain(10);
    assert.equal(h.cycle.calls.length, 1, "첫 사이클은 동기화한다");
    if (change === "active") h.stubs.A.state.hash = "h:other";
    else h.stubs.A.state.writable = false;
    h.machine.requestSync();
    await h.drain(10);
    assert.equal(h.cycle.calls.length, 1, `${change}: 사이클이 없다`);
    assert.equal(h.reloads.count, 1, `${change}: 다시 불러온다`);
    assert.equal(h.stubs.A.calls.settle.length, 1, "다시 판단하지 않는다");
    assertNoAccountInLog(h.logEntries, ["test-sub", "h:other"]);
  }
});

test("107. 판단을 기다리는 동안 로그아웃하면 사이클이 멈춘다", async () => {
  const { held, fetchUserInfo } = heldUserInfo();
  const { machine, drain, stubs, logEntries, cycle } = loadMachine({ initialRefreshToken: "rt-x", overrideStubs: { T: { fetchUserInfo } } });
  machine.enable();
  await drain(5);
  assert.equal(machine.getState(), "SYNCING");
  machine.disable();
  held.release();
  await drain(10);
  assert.equal(cycle.calls.length, 0);
  assert.equal(stubs.A.calls.settle.length, 0, "판단하지 않는다");
  assert.equal(machine.getState(), "DISABLED");
  assert.ok(logEntries.some((e) => e.event === "SYNC_ABORTED" && e.at === "userinfo"));
});

test("117. 받기가 사용자 정보를 기다리는 사이 편집의 요청이 오고 사용자 정보가 실패해도 SYNCING에 멈추지 않는다 — 남은 요청은 사이클이 끝난 뒤 돈다", async () => {
  // PR #936 리뷰(Copilot): PULL_FAIL이 사이클 안의 함수(_settleAccount)에서 나가면, 남은 요청의 다시 실행이 사이클의
  // 마무리(_syncPending = false)보다 먼저 돌아 SYNCING으로만 바뀌고 사이클은 시작하지 않았다.
  let calls = 0;
  let release = () => {};
  const fetchUserInfo = () => {
    calls++;
    if (calls <= 6) return Promise.resolve({ ok: false, status: 503, email: null, sub: null });
    if (calls === 7) return new Promise((r) => { release = () => r({ ok: false, status: 503, email: null, sub: null }); });
    return Promise.resolve({ ok: true, status: 200, email: "test@example.com", sub: "test-sub" });
  };
  const { machine, drain, fireAllTimers, logEntries, cycle } = loadMachine({
    initialRefreshToken: "rt-x", useRealTimers: false, overrideStubs: { T: { fetchUserInfo } },
  });
  machine.enable();
  await drain(10);
  for (let i = 0; i < 6; i++) { fireAllTimers(); await drain(10); }
  assert.ok(logEntries.some((e) => e.event === "RETRIES_EXHAUSTED"), "보통 동기화가 다시 시도를 다 썼다");
  assert.equal(machine.getState(), "IDLE");
  machine.requestSync({ pull: true, throttleMs: 0 });
  await drain(5);
  assert.equal(machine.getState(), "SYNCING", "받기가 사용자 정보를 기다린다");
  assert.equal(calls, 7);
  machine.requestSync();   // 편집의 요청: 받기가 끝난 뒤 한 번 더 돈다
  release();
  await drain(15);
  assert.equal(calls, 8, "남은 요청의 사이클이 사용자 정보를 다시 요청한다");
  assert.equal(cycle.calls.length, 1, "남은 요청의 사이클이 동기화한다");
  assert.equal(cycle.calls[0].pull, false);
  assert.equal(machine.getState(), "IDLE", "SYNCING에 멈추지 않는다");
  machine.requestSync();
  await drain(10);
  assert.equal(cycle.calls.length, 2, "그 뒤의 요청도 사이클을 시작한다");
  assert.equal(machine.getState(), "IDLE");
});

// ── 108-120: 실제 모듈로(ADR-082 §1-§3) ─────────────────────────────────────────────────────────────
// 페이지마다 실제 store-v2.js, drive-files.js, drive-book.js, accounts.js, transport.js, cycle.js, state-machine.js를 싣고,
// 계정마다 가짜 드라이브 하나를 둔다(makeAccountWorld). 앞 계정의 드라이브에 적어 둔 것(bible-drive-files)은 계정을 함께
// 적어 다른 계정에서는 읽지 않으므로, 계정이 바뀌어도 지우지 않는다(2단계 계획 해석 3).

const OLD_DOC_KEY = "bible-bookmarks-v2";
const ACCOUNT_KEY = "bible-sync-account";
const BOOK_KEY = "bible-drive-files";
const DEVICE = "0f8fad5b-d9cb-469f-a165-70867728950e";
// 옛 버전의 기기: 이 기기의 데이터. 로그인해 있었으면 동기화 켜짐과 그 계정의 이메일이 있다.
const oldDevice = ({ signedIn }) => ({
  ...(signedIn ? { [SYNC_ENABLED_KEY]: "1", "bible-drive-sync-email": "A@example.com" } : { [SYNC_ENABLED_KEY]: "0" }),
  "bible-sync-meta": JSON.stringify({ schemaVersion: 2, deviceId: DEVICE }),
  "bible-drive-base-ids": "{}",
  [OLD_DOC_KEY]: JSON.stringify({
    schemaVersion: 2,
    bookmarks: { items: { "bm-old": { id: "bm-old", type: "bookmark", label: "OLD", _u: 5 } }, tombstones: {} },
    settings: {}, lastRead: { v: null, _u: 0 },
    reading: { counts: { [DEVICE]: { gen: [1] }, "dev-0": { exo: [1] } } },
  }),
});
const hashOf = (sub) => createHash("sha256").update(sub).digest("hex").slice(0, 32);
const deviceIdOf = (p) => JSON.parse(p.localStorage.getItem("bible-sync-meta")).deviceId;
const bookOf = (p) => JSON.parse(p.localStorage.getItem(BOOK_KEY) ?? "null");

// 그 계정의 sync.json(옛 버전의 기기가 쓴 파일): 그 계정의 북마크.
/** @param {ReturnType<typeof makeAccountWorld>} world @param {string} sub @param {Record<string, any>} items */
const legacyFile = (world, sub, items) => world.drive(sub).put(world.legacy, {
  schemaVersion: 2, deviceId: `dev-${sub}`,
  bookmarks: { items, tombstones: {} }, settings: {}, lastRead: { v: null, _u: 0 },
});
const bookmarkItem = (id, _u) => ({ [id]: { id, type: "bookmark", label: id, _u, parentId: null, _order: 0 } });
const bm = (id) => [{ type: "bookmark", id, bookId: "gen", chapter: 1, verse: 1, label: id }];
/** The text of every file of that account, to tell it did not change. */
const driveText = (world, sub) => JSON.stringify([...world.drive(sub).files.values()].map((f) => [f.name, f.text]));
const sinceMark = (world, mark) => world.requests.slice(mark);

test("108. 처음 로그인하는 기기와 옛 버전의 기기는 묻지 않고 합치고 계정을 기억한다 — 기기 식별자는 그대로", async () => {
  // 옛 버전에서 A로 로그인해 있었다: 갱신 토큰으로 조용히 받은 토큰이 A다.
  {
    const world = makeAccountWorld();
    world.refresh.token = "rt:A";
    const p = loadAccountPage({ world, initialStorage: oldDevice({ signedIn: true }) });
    startAccountPage(p);
    p.machine.enable();
    await p.settle();
    assert.ok(world.bookmarks("A").includes("bm-old"), "이 기기의 데이터를 A에 올린다");
    assert.deepEqual(JSON.parse(p.localStorage.getItem(ACCOUNT_KEY)), { hash: hashOf("A") });
    assert.equal(deviceIdOf(p), DEVICE, "기기 식별자를 이어 간다");
    assert.equal(p.reloads.count, 0);
    assert.equal(p.machine.getState(), "IDLE");
  }
  // 옛 버전에서 로그아웃한 기기, 로그인한 적 없는 기기: 처음 로그인한 계정에 합친다(지금 운영과 같다).
  for (const initialStorage of [oldDevice({ signedIn: false }), {}]) {
    const world = makeAccountWorld();
    legacyFile(world, "B", bookmarkItem("bm-B", 9));
    const p = loadAccountPage({ world, initialStorage });
    startAccountPage(p);
    p.store.saveBookmarks(bm("bm-new"));
    p.localStorage.setItem(SYNC_ENABLED_KEY, "1");
    await p.machine.acceptRedirectCode("code:B", "v");
    await p.settle();
    assert.deepEqual(world.bookmarks("B").filter((id) => id !== "bm-old"), ["bm-B", "bm-new"], "B의 것과 이 기기의 것이 모두 있다");
    assert.equal(JSON.parse(p.localStorage.getItem(ACCOUNT_KEY)).hash, hashOf("B"));
    assert.equal(p.reloads.count, 0);
  }
});

// A와 동기화한 기기를 세 가지 길로 B의 로그인 앞에 둔다: 연결 해제, 로그인 만료(갱신 토큰이 죽었다), 저장한 갱신 토큰이
// 없어졌다. 어느 길이든 A의 드라이브에 대해 적어 둔 것(bible-drive-files)은 남는다(연결 해제도 지우지 않는다, ADR-081 §5).
/** @param {ReturnType<typeof makeAccountWorld>} world @param {"연결 해제" | "로그인 만료" | "갱신 토큰 없음"} after */
async function syncedWithA(world, after) {
  let p = loadAccountPage({ world, initialStorage: { [SYNC_ENABLED_KEY]: "1" } });
  startAccountPage(p);
  p.store.saveBookmarks(bm("bm-A"));
  await p.machine.acceptRedirectCode("code:A", "v");
  await p.settle();
  assert.equal(bookOf(p).account, hashOf("A"), "A의 파일을 적었다");
  if (after === "연결 해제") {
    p.machine.signOut();   // 「파일 유지」
    assert.equal(p.machine.getToken(), null, "연결 해제는 A의 토큰을 버린다");
    assert.equal(world.refresh.token, null, "저장한 갱신 토큰도 지운다");
  } else {
    // 다음에 앱을 열면 A의 갱신 토큰이 죽어 있거나 없다(NEEDS_CONSENT).
    if (after === "로그인 만료") {
      world.net.hook = async (kind, rt) => (kind === "refresh" && rt === "rt:A" ? { ok: false, status: 400, error: "invalid_grant" } : null);
    } else {
      world.refresh.token = null;
    }
    p = loadAccountPage({ world, shareWith: p });
    startAccountPage(p);
    p.machine.enable();
    await p.settle();
    assert.equal(p.machine.getState(), "NEEDS_CONSENT");
  }
  assert.equal(JSON.parse(p.localStorage.getItem(ACCOUNT_KEY)).hash, hashOf("A"), "기억한 계정은 A 그대로");
  assert.equal(bookOf(p).account, hashOf("A"), "A의 파일에 대해 적어 둔 것이 남아 있다");
  return p;
}

test("109. A를 기억한 기기에서 B로 로그인: 묻지 않고 B를 기억한 뒤 B에 합친다 — A의 파일 기록은 B에서 읽지 않는다", async () => {
  for (const after of /** @type {const} */ (["연결 해제", "로그인 만료", "갱신 토큰 없음"])) {
    const world = makeAccountWorld();
    legacyFile(world, "A", bookmarkItem("bm-A0", 5));
    legacyFile(world, "B", bookmarkItem("bm-B", 9));
    const p = await syncedWithA(world, after);
    const deviceId = deviceIdOf(p);
    const aBefore = driveText(world, "A");
    const mark = world.requests.length;
    // 구글 화면에서 B를 고른다(돌아오면 새 페이지다).
    const pb = loadAccountPage({ world, shareWith: p });
    startAccountPage(pb);
    pb.localStorage.setItem(SYNC_ENABLED_KEY, "1");
    await pb.machine.acceptRedirectCode("code:B", "v");
    await pb.settle();
    const requests = sinceMark(world, mark);
    assert.ok(requests.length > 0 && requests.every((r) => r.sub === "B"), `${after}: B의 드라이브에만 요청한다`);
    assert.equal(requests[0].kind, "list", `${after}: 목록부터 읽는다`);
    assert.deepEqual(world.bookmarks("B"), ["bm-A", "bm-A0", "bm-B"], `${after}: B의 것은 남고 이 기기의 것이 더해진다`);
    assert.equal(driveText(world, "A"), aBefore, `${after}: A의 드라이브는 그대로`);
    assert.deepEqual(JSON.parse(pb.localStorage.getItem(ACCOUNT_KEY)), { hash: hashOf("B") });
    assert.equal(deviceIdOf(pb), deviceId, `${after}: 기기 식별자는 그대로`);
    assert.equal(bookOf(pb).account, hashOf("B"), `${after}: 파일의 기록은 이제 B의 것이다`);
    const local = Object.keys(JSON.parse(pb.localStorage.getItem(OLD_DOC_KEY)).bookmarks.items).sort();
    assert.deepEqual(local, ["bm-A", "bm-A0", "bm-B"], `${after}: 이 기기에도 모두`);
    assert.equal(pb.reloads.count, 0);
    assert.deepEqual(accountEvents(pb.logEntries).map((e) => e.event), ["ACCOUNT_ADOPT"]);
    assertNoAccountInLog([...p.logEntries, ...pb.logEntries], ["rt:", hashOf("A"), hashOf("B")]);
  }
});

test("109-2. 전례독서 알림의 그룹 비밀값은 계정을 따라가지 않는다 — A의 것은 B의 드라이브에 가지 않고 B의 것을 쓴다(ADR-109 §2)", async () => {
  for (const after of /** @type {const} */ (["연결 해제", "로그인 만료"])) {
    const world = makeAccountWorld();
    world.drive("B").put(world.legacy, {
      schemaVersion: 2, deviceId: "dev-B", bookmarks: { items: {}, tombstones: {} }, settings: { reminderGroup: { v: "OF-B", _u: 3 } }, lastRead: { v: null, _u: 0 },
    });
    const p = await syncedWithA(world, after);
    p.localStorage.setItem("bible-reminder-group", "OF-A");   // A의 것이 나중에 만든 것이다
    assert.equal(p.store.saveSetting("reminderGroup", "OF-A"), "saved");
    const pb = loadAccountPage({ world, shareWith: p });
    startAccountPage(pb);
    pb.localStorage.setItem(SYNC_ENABLED_KEY, "1");
    await pb.machine.acceptRedirectCode("code:B", "v");
    await pb.settle();
    assert.ok(world.bookmarks("B").includes("bm-A"), `${after}: 다른 데이터는 합친다`);
    assert.equal(driveText(world, "B").includes("OF-A"), false, `${after}: A의 것은 올리지 않는다`);
    assert.equal(pb.localStorage.getItem("bible-reminder-group"), "OF-B", `${after}: B의 것을 쓴다`);
  }
});

test("110. A로 다시 로그인하면 아무것도 지우지 않는다 — 적어 둔 것을 그대로 써 목록 한 번으로 끝난다", async () => {
  for (const after of /** @type {const} */ (["연결 해제", "갱신 토큰 없음"])) {
    const world = makeAccountWorld();
    legacyFile(world, "A", bookmarkItem("bm-A0", 5));
    const p = await syncedWithA(world, after);
    const kept = Object.fromEntries([BOOK_KEY, ACCOUNT_KEY, OLD_DOC_KEY].map((k) => [k, p.localStorage.getItem(k)]));
    const mark = world.requests.length;
    const p2 = loadAccountPage({ world, shareWith: p });
    startAccountPage(p2);
    p2.localStorage.setItem(SYNC_ENABLED_KEY, "1");
    await p2.machine.acceptRedirectCode("code:A", "v");
    await p2.settle();
    assert.deepEqual(accountEvents(p2.logEntries).map((e) => e.event), ["ACCOUNT_SAME"], after);
    assert.equal(p2.localStorage.getItem(ACCOUNT_KEY), kept[ACCOUNT_KEY]);
    assert.equal(p2.localStorage.getItem(OLD_DOC_KEY), kept[OLD_DOC_KEY], `${after}: 데이터는 그대로`);
    assert.equal(bookOf(p2).gen, JSON.parse(kept[BOOK_KEY]).gen, `${after}: 파일의 기록을 그대로 쓴다`);
    assert.deepEqual(sinceMark(world, mark).map((r) => r.kind), ["list"], `${after}: 바뀐 것이 없어 목록만 읽는다`);
    assert.deepEqual(world.bookmarks("A"), ["bm-A", "bm-A0"]);
  }
});

// 다른 탭이 다른 계정을 기억한 뒤에는 이 페이지가 쓰지 않는다(ADR-082 §2). 잠금이 있으면 계정의 판단이 사이클과 차례를
// 지키므로 이 경우가 생기지 않는다. Web Locks가 없는 브라우저(iOS 15.4 전)에서 본다.
test("111. no write after another tab adopted another account: a late upload's cycle does not write the record over B's", async () => {
  const world = makeAccountWorld();
  const t1 = loadAccountPage({ world, initialStorage: { [SYNC_ENABLED_KEY]: "1" }, locks: false });
  startAccountPage(t1);
  t1.store.saveBookmarks(bm("bm-A"));
  await t1.machine.acceptRedirectCode("code:A", "v");
  await t1.settle();
  // 둘째 탭도 A와 동기화했고, 다음 올리기의 응답이 늦는다.
  const t2 = loadAccountPage({ world, shareWith: t1 });
  startAccountPage(t2);
  t2.machine.enable();
  await t2.settle();
  const held = world.drive("A").holdUpload(t2.ctx.syncDriveFiles.ownName("bookmarks", deviceIdOf(t2)));
  t2.store.saveBookmarks([...bm("bm-A"), ...bm("bm-A2")]);
  t2.machine.requestSync();
  await held.reached;
  // 첫 탭에서 로그아웃하고 B로 로그인한다.
  t1.machine.signOut();
  const t1b = loadAccountPage({ world, shareWith: t1 });
  t1b.localStorage.setItem(SYNC_ENABLED_KEY, "1");
  startAccountPage(t1b);
  await t1b.machine.acceptRedirectCode("code:B", "v");
  await t1b.settle();
  const bookB = t1b.localStorage.getItem(BOOK_KEY);
  assert.equal(JSON.parse(bookB).account, hashOf("B"), "B와 동기화했다");
  const mark = world.requests.length;
  held.release();
  await t2.settle();
  assert.equal(t1b.localStorage.getItem(BOOK_KEY), bookB, "B의 기록이 A의 파일을 가리키지 않는다");
  assert.equal(t2.accounts.writable(), false, "탭 2는 쓸 수 없다(다시 불러오기는 drive-sync.js의 storage 이벤트가 한다)");
  assert.ok(!sinceMark(world, mark).some((r) => r.sub === "A" && (r.kind === "update" || r.kind === "create")), "A에 더 올리지 않는다");
  assert.ok(t2.logEntries.some((e) => e.event === "BOOK_SAVE_FAIL"), "기록을 쓰지 못했다고 남긴다");
});

test("112. 새 계정을 적지 못하면 그 세션은 B의 드라이브에 요청하지 않고, 다음에 앱을 열면 다시 판단해 합친다", async () => {
  const world = makeAccountWorld();
  const p1 = loadAccountPage({ world, initialStorage: {
    ...oldDevice({ signedIn: true }), [ACCOUNT_KEY]: JSON.stringify({ hash: hashOf("A") }),
  } });
  startAccountPage(p1);
  // 저장 공간이 꽉 차 기억한 계정을 적지 못한다.
  const setItem = p1.localStorage.setItem;
  p1.localStorage.setItem = (k, v) => { if (k === ACCOUNT_KEY) throw new Error("QuotaExceededError"); setItem(k, v); };
  p1.localStorage.setItem(SYNC_ENABLED_KEY, "1");
  await p1.machine.acceptRedirectCode("code:B", "v");
  await p1.settle();
  assert.ok(p1.logEntries.some((e) => e.event === "ACCOUNT_FAIL" && e.reason === "adopt"));
  assert.equal(JSON.parse(p1.localStorage.getItem(ACCOUNT_KEY)).hash, hashOf("A"), "기억한 계정은 A 그대로");
  assert.equal(p1.machine.isHeld(), true, "설정은 멈췄다고 보인다");
  assert.deepEqual(world.requests, []);
  p1.localStorage.setItem = setItem;
  // 다음에 앱을 열면 B의 갱신 토큰으로 다시 판단하고 합친다.
  const p2 = loadAccountPage({ world, shareWith: p1 });
  startAccountPage(p2);
  p2.machine.enable();
  await p2.settle();
  assert.equal(JSON.parse(p2.localStorage.getItem(ACCOUNT_KEY)).hash, hashOf("B"));
  assert.ok(world.bookmarks("B").includes("bm-old"), "이 기기의 데이터를 B에 합친다");
  assert.equal(p2.machine.isHeld(), false);
});

test("113. 「파일도 삭제」는 토큰의 계정을 기억한 계정으로 판단하기 전에는 드라이브에 요청하지 않는다 — 설정에는 A가 보이고 토큰은 B다", async () => {
  const world = makeAccountWorld();
  legacyFile(world, "B", bookmarkItem("bm-B", 9));
  // A와 동기화한 기기. A의 갱신 토큰이 죽어(NEEDS_CONSENT) 이메일만 남았다.
  const p = loadAccountPage({ world, initialStorage: {
    [ACCOUNT_KEY]: JSON.stringify({ hash: hashOf("A") }),
    "bible-drive-sync-email": "A@example.com",
    [SYNC_ENABLED_KEY]: "1",
  } });
  startAccountPage(p);
  // userinfo가 답하지 않아(503) 계정을 판단하지 못했다.
  world.userinfo.hook = async () => ({ ok: false, status: 503, email: null, sub: null });
  await p.machine.acceptRedirectCode("code:B", "v");   // 구글 계정 선택 화면에서 B를 골랐다
  await p.settle();
  assert.equal(p.machine.isAuthenticated(), true);
  assert.equal(p.machine.getEmail(), "A@example.com", "설정에는 「계정: A@example.com」");
  const mark = world.requests.length;
  assert.equal(await p.machine.deleteRemoteFile({ refreshToken: world.refresh.token }), false, "지웠는지 알 수 없다(안내가 남는다)");
  assert.deepEqual(sinceMark(world, mark), [], "드라이브에 요청하지 않는다");
  assert.equal(world.drive("B").byName(world.legacy).length, 1);
  assert.equal(p.machine.isAuthenticated(), false, "동기화는 멈춘다");
  assert.equal(p.machine.getToken(), null, "연결 해제는 이 페이지의 토큰을 버린다(뒤따르는 signOut에는 토큰이 없다)");
  assert.ok(p.logEntries.some((e) => e.event === "DELETE_UNCONFIRMED" && e.reason === "account_unsettled"));
});

test("114. 「파일도 삭제」의 401 갱신은 다른 계정의 갱신 토큰(다른 탭의 B 로그인)을 쓰지 않는다", async () => {
  const world = makeAccountWorld();
  legacyFile(world, "A", bookmarkItem("bm-A", 5));
  legacyFile(world, "B", bookmarkItem("bm-B", 9));
  // 탭 1: A와 동기화했다.
  const t1 = loadAccountPage({ world, initialStorage: { [SYNC_ENABLED_KEY]: "1" } });
  startAccountPage(t1);
  await t1.machine.acceptRedirectCode("code:A", "v");
  await t1.settle();
  assert.equal(t1.accounts.rememberedHash(), hashOf("A"));
  // 그 뒤 A의 액세스 토큰이 만료됐다(401).
  const T = t1.ctx.syncTransport;
  const list = T.listAppFiles;
  T.listAppFiles = async (token) => (world.subOf(token) === "A" ? { status: 401, files: [] } : list(token));
  // 탭 2에서 B로 로그인해 B의 갱신 토큰을 저장했고, 그 토큰의 계정을 아직 판단하지 못했다(userinfo가 실패했다). 사용자
  // 정보를 기다리는 사이클은 잠금을 쥐므로, 답하지 않는 대신 실패하게 하고 탭 2를 멈춰 다시 시도하지 않게 한다.
  let holdB = true;
  world.userinfo.hook = async (token) => (holdB && world.subOf(token) === "B" ? { ok: false, status: 503, email: null, sub: null } : null);
  const t2 = loadAccountPage({ world, shareWith: t1 });
  startAccountPage(t2);
  await t2.machine.acceptRedirectCode("code:B", "v");
  await t2.settle();
  t2.machine.disable();
  holdB = false;
  assert.equal(world.refresh.token, "rt:B");
  assert.equal(t1.accounts.writable(), true, "기억한 계정은 아직 A다");
  // 탭 1은 아직 A로 연결되어 있다. 「파일도 삭제」(drive-sync.js가 IndexedDB의 갱신 토큰을 넘긴다).
  const bBefore = driveText(world, "B");
  const mark = world.requests.length;
  assert.equal(await t1.machine.deleteRemoteFile({ refreshToken: world.refresh.token }), false, "401 — 지웠는지 알 수 없다");
  assert.ok(sinceMark(world, mark).every((r) => r.sub !== "B"), "B의 드라이브에 요청하지 않는다");
  assert.equal(driveText(world, "B"), bBefore);
  assert.equal(world.refresh.token, "rt:B", "다른 탭의 B 로그인(저장한 갱신 토큰)은 그대로다");
  assert.ok(t1.logEntries.some((e) => e.event === "DELETE_TOKEN_ACCOUNT" && e.reason === "other_account"));
  assert.ok(t1.logEntries.some((e) => e.event === "DELETE_UNCONFIRMED" && e.reason === "cycle_401"));
});

test("delete uploads an edit made just before it", async () => {
  // Another device's file and an old device's sync.json are on Drive: the delete leaves the request and keeps this
  // device's files and sync.json.
  const world = makeAccountWorld();
  legacyFile(world, "A", bookmarkItem("bm-A0", 5));
  const otherId = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
  world.drive("A").put(`dev-device-${otherId}.json`, {
    schemaVersion: 1, deviceId: otherId,
    data: { platform: { os: "android", browser: "chrome", standalone: false }, firstConnected: "2026-11-01", appVersion: "2.4.0" },
  });
  const p = loadAccountPage({ world, initialStorage: { [SYNC_ENABLED_KEY]: "1" } });
  startAccountPage(p);
  await p.machine.acceptRedirectCode("code:A", "v");
  await p.settle();
  const legacy = world.drive("A").byName(world.legacy)[0];
  const legacyBefore = { text: legacy.text, version: legacy.version };
  // Saved just before 「파일도 삭제」: the 300 ms upload timer (drive-sync.js) has not fired.
  p.store.saveBookmarks(bm("bm-last"));
  const mark = world.requests.length;
  assert.equal(await p.machine.deleteRemoteFile({ refreshToken: world.refresh.token }), true);
  assert.ok(world.bookmarks("A").includes("bm-last"), "표시를 쓰기 전에 그 편집을 올렸다");
  const names = (/** @type {string} */ kind) => p.ctx.syncDriveFiles.ownName(kind, deviceIdOf(p));
  const writes = sinceMark(world, mark).filter((r) => r.kind === "update" || r.kind === "create" || r.kind === "delete");
  assert.deepEqual(writes.map((r) => r.kind), ["update", "update"], "북마크 파일을 올린 뒤 기기 정보 파일에 표시를 쓴다");
  assert.equal(world.drive("A").body(names("device")).data.deleteRequested, true);
  assert.equal(world.drive("A").byName(names("bookmarks")).length, 1, "이 기기의 파일은 남는다");
  assert.deepEqual({ text: legacy.text, version: legacy.version }, legacyBefore, "sync.json은 그대로");
  assert.equal(p.machine.getToken(), null, "끝난 뒤 토큰을 다시 쥐지 않는다");
  assert.equal(p.machine.getState(), "DISABLED");

  // Nothing but this device's files and sync.json: they all go, the edit's upload first (사용자 결정 2026-12-15).
  const world2 = makeAccountWorld();
  legacyFile(world2, "A", bookmarkItem("bm-A0", 5));
  const p2 = loadAccountPage({ world: world2, initialStorage: { [SYNC_ENABLED_KEY]: "1" } });
  startAccountPage(p2);
  await p2.machine.acceptRedirectCode("code:A", "v");
  await p2.settle();
  assert.ok(world2.drive("A").names().length > 0);
  p2.store.saveBookmarks(bm("bm-last"));
  const mark2 = world2.requests.length;
  assert.equal(await p2.machine.deleteRemoteFile(), true);
  assert.deepEqual(world2.drive("A").names(), [], "sync.json과 이 기기의 파일을 모두 지웠다");
  assert.equal(sinceMark(world2, mark2).find((r) => r.kind !== "list" && r.kind !== "download")?.kind, "update", "지우기 전에 편집을 올렸다");
});

test("115. the account is settled inside the sync lock: tab 1's sign-in with B waits until tab 2's cycle for A ends, then B gets this device's data", async () => {
  const world = makeAccountWorld();
  legacyFile(world, "A", bookmarkItem("bm-A0", 5));
  legacyFile(world, "B", bookmarkItem("bm-B", 9));
  const t1 = loadAccountPage({ world, initialStorage: { [SYNC_ENABLED_KEY]: "1" } });
  startAccountPage(t1);
  await t1.machine.acceptRedirectCode("code:A", "v");
  await t1.settle();
  const t2 = loadAccountPage({ world, shareWith: t1 });
  startAccountPage(t2);
  t2.machine.enable();
  await t2.settle();
  // 탭 2: 이 기기의 편집을 올리는 사이클이 잠금을 쥔 채 올리기를 기다린다.
  const held = world.drive("A").holdUpload(t2.ctx.syncDriveFiles.ownName("bookmarks", deviceIdOf(t2)));
  t2.store.saveBookmarks([...bm("bm-A0"), ...bm("bm-A1")]);
  t2.machine.requestSync();
  await held.reached;
  // 탭 1: 로그아웃하고 B로 로그인한다. 판단은 잠금을 기다린다.
  t1.machine.signOut();
  const t1b = loadAccountPage({ world, shareWith: t1 });
  t1b.localStorage.setItem(SYNC_ENABLED_KEY, "1");
  startAccountPage(t1b);
  const mark = world.requests.length;
  await t1b.machine.acceptRedirectCode("code:B", "v");
  await t1b.settle();
  assert.equal(t1b.machine.getState(), "SYNCING", "B의 사이클은 잠금을 기다린다");
  assert.equal(t1b.accounts.rememberedHash(), hashOf("A"), "B는 아직 기억하지 않았다");
  assert.ok(!sinceMark(world, mark).some((r) => r.sub === "B"), "B의 드라이브에 요청하지 않았다");
  held.release();
  await t2.settle();
  await t1b.settle();
  assert.deepEqual(world.bookmarks("A"), ["bm-A0", "bm-A1"], "탭 2의 사이클은 A에서 끝났다");
  assert.equal(t1b.accounts.rememberedHash(), hashOf("B"));
  assert.deepEqual(world.bookmarks("B"), ["bm-A0", "bm-A1", "bm-B"], "이 기기의 데이터가 B에 합쳐졌다");
  assert.equal(t1b.machine.getState(), "IDLE");
  assert.equal(t2.accounts.writable(), false, "탭 2는 쓸 수 없다(다시 불러오기는 drive-sync.js의 storage 이벤트가 한다)");
  // 탭 2의 다음 사이클은 잠금에 들어가 한 번 보고 다시 불러온다.
  const before = world.requests.length;
  t2.machine.requestSync();
  await t2.settle();
  assert.equal(t2.reloads.count, 1);
  assert.equal(world.requests.length, before, "드라이브에 요청하지 않는다");
});

test("116. 탭 2가 A의 사용자 정보를 기다리는 사이 탭 1이 B로 로그인하면, 탭 2는 기억한 계정을 A로 되돌리지 않고 드라이브에 요청하지 않으며 다시 불러온다(Web Locks가 없을 때)", async () => {
  // PR #936 리뷰(Copilot): 다시 불러오기가 끝나기 전에 탭 2의 판단이 이어지면 settle이 기억한 계정을 A로 되돌리고,
  // 그 뒤의 검사도 통과해 B에서 받은 데이터까지 A에 올렸다. 잠금이 있으면 탭 1의 판단이 탭 2의 사이클을 기다린다(115).
  const world = makeAccountWorld();
  legacyFile(world, "A", bookmarkItem("bm-A0", 5));
  legacyFile(world, "B", bookmarkItem("bm-B", 9));
  const t1 = loadAccountPage({ world, initialStorage: { [SYNC_ENABLED_KEY]: "1" }, locks: false });
  startAccountPage(t1);
  await t1.machine.acceptRedirectCode("code:A", "v");
  await t1.settle();
  const hashA = t1.accounts.rememberedHash();
  // 탭 2: A의 갱신 토큰으로 조용히 로그인하는데, 사용자 정보가 늦다.
  let releaseInfo = () => {};
  let holdA = true;
  world.userinfo.hook = (token) => (holdA && world.subOf(token) === "A"
    ? new Promise((r) => { releaseInfo = () => r(null); })
    : null);
  const t2 = loadAccountPage({ world, shareWith: t1 });
  startAccountPage(t2);
  t2.machine.enable();
  await t2.settle();
  // 탭 1: 로그아웃하고 B로 로그인한다. B의 데이터가 이 기기에 합쳐진다.
  t1.machine.signOut();
  const t1b = loadAccountPage({ world, shareWith: t1 });
  t1b.localStorage.setItem(SYNC_ENABLED_KEY, "1");
  startAccountPage(t1b);
  await t1b.machine.acceptRedirectCode("code:B", "v");
  await t1b.settle();
  const hashB = t1b.accounts.rememberedHash();
  assert.notEqual(hashB, hashA);
  const aBefore = driveText(world, "A");
  const mark = world.requests.length;
  // 탭 2의 사용자 정보가 이제 온다.
  holdA = false;
  releaseInfo();
  await t2.settle();
  assert.equal(t2.accounts.rememberedHash(), hashB, "기억한 계정은 B 그대로");
  assert.deepEqual(sinceMark(world, mark), [], "탭 2는 드라이브에 요청하지 않는다");
  assert.equal(driveText(world, "A"), aBefore, "A의 드라이브는 그대로");
  assert.equal(t2.reloads.count, 1, "탭 2는 다시 불러온다");
});

test("119. 탭 2의 A 사용자 정보가 탭 1이 B로 로그인한 뒤에 와도 저장한 이메일은 B 그대로다(Web Locks가 없을 때)", async () => {
  // PR #936 리뷰(Copilot): 사용자 정보가 오면 계정을 판단하기 전에 이메일을 적어, 늦게 온 A의 답이 B의 이메일을 덮었다.
  // 설정 화면과 다음 로그인의 login_hint가 A를 가리켰다.
  const world = makeAccountWorld();
  legacyFile(world, "A", bookmarkItem("bm-A0", 5));
  legacyFile(world, "B", bookmarkItem("bm-B", 9));
  const t1 = loadAccountPage({ world, initialStorage: { [SYNC_ENABLED_KEY]: "1" }, locks: false });
  startAccountPage(t1);
  await t1.machine.acceptRedirectCode("code:A", "v");
  await t1.settle();
  let releaseInfo = () => {};
  let holdA = true;
  world.userinfo.hook = (token) => (holdA && world.subOf(token) === "A"
    ? new Promise((r) => { releaseInfo = () => r(null); })
    : null);
  const t2 = loadAccountPage({ world, shareWith: t1 });
  startAccountPage(t2);
  t2.machine.enable();
  await t2.settle();
  t1.machine.signOut();
  const t1b = loadAccountPage({ world, shareWith: t1 });
  t1b.localStorage.setItem(SYNC_ENABLED_KEY, "1");
  startAccountPage(t1b);
  await t1b.machine.acceptRedirectCode("code:B", "v");
  await t1b.settle();
  assert.equal(t1b.localStorage.getItem("bible-drive-sync-email"), "B@example.com");
  holdA = false;
  releaseInfo();
  await t2.settle();
  assert.equal(t2.reloads.count, 1, "탭 2는 다시 불러온다");
  assert.equal(t1b.localStorage.getItem("bible-drive-sync-email"), "B@example.com", "A의 답이 B의 이메일을 덮지 않는다");
  assert.equal(t2.machine.getEmail(), "B@example.com", "탭 2도 A의 이메일을 보이지 않는다");
});

test("120. 판단을 마친 계정의 사용자 정보에 이메일이 없으면 앞 계정의 이메일을 지운다", async () => {
  // PR #936 리뷰(Copilot): 이메일이 없는 B의 답은 저장한 A의 이메일을 그대로 두었다.
  const world = makeAccountWorld();
  world.refresh.token = "rt:B";
  world.userinfo.hook = async (token) => (world.subOf(token) === "B" ? { ok: true, status: 200, email: null, sub: "B" } : null);
  const t = loadAccountPage({ world, initialStorage: {
    [SYNC_ENABLED_KEY]: "1",
    "bible-drive-sync-email": "A@example.com",
    [ACCOUNT_KEY]: JSON.stringify({ hash: hashOf("A") }),
  } });
  startAccountPage(t);
  t.machine.enable();
  await t.settle();
  assert.equal(t.accounts.rememberedHash(), hashOf("B"), "B를 기억한다");
  assert.equal(t.localStorage.getItem("bible-drive-sync-email"), null, "A의 이메일을 지운다");
  assert.equal(t.machine.getEmail(), null);
  assert.equal(t.machine.getState(), "IDLE");
});

// 2단계 계획 「검토할 곳」 3: 잠금은 사이클 내내 쥔다. 잠금을 쥔 탭의 드라이브 요청이 답하지 않으면 시간 제한(30초, 이
// 시험에서는 짧게)이 지난 뒤 그 사이클이 실패로 끝나 잠금을 놓고, 기다리던 다른 탭이 동기화한다.
test("a stuck request in one tab ends and the other tab syncs", async () => {
  const world = makeAccountWorld();
  world.refresh.token = "rt:A";
  const t1 = loadAccountPage({ world, initialStorage: { [SYNC_ENABLED_KEY]: "1" }, driveTimeoutMs: 40 });
  startAccountPage(t1);
  t1.store.saveBookmarks(bm("bm-1"));
  // 탭 1의 북마크 파일 만들기가 답하지 않는다(풀어 주지 않는다).
  const stuck = world.drive("A").holdUpload(t1.ctx.syncDriveFiles.ownName("bookmarks", deviceIdOf(t1)));
  t1.machine.enable();
  await stuck.reached;
  assert.equal(t1.locks.held(SYNC_LOCK_NAME), true, "탭 1이 잠금을 쥐고 있다");
  const t2 = loadAccountPage({ world, shareWith: t1, driveTimeoutMs: 40 });
  startAccountPage(t2);
  t2.machine.enable();
  await t2.settle();
  assert.ok(t1.logEntries.some((e) => e.event === "UPLOAD" && e.status === 0), "시간 제한이 그 요청을 status 0으로 끝냈다");
  assert.ok(t1.logEntries.some((e) => e.kind === "ACTION" && e.event === "SYNC_FAIL"), "탭 1의 사이클은 실패로 끝났다");
  assert.equal(t2.machine.getState(), "IDLE", "탭 2가 동기화했다");
  assert.ok(t2.logEntries.some((e) => e.kind === "ACTION" && e.event === "SYNC_DONE"));
  assert.deepEqual(world.bookmarks("A"), ["bm-1"], "탭 2가 이 기기의 북마크를 올렸다");
  t1.machine.disable();
  t2.machine.disable();
});

// ── 받기만 하는 동기화는 먼저 변경 목록에 묻는다(ADR-081 §2) ─────────────────────────────────────────
// 페이지마다 페이지 토큰 하나를 메모리에 두고(`_session.changes`) 받기만 하는 사이클에만 넘긴다. 토큰을 쓰고 바꾸는 일은
// cycle.js가 한다(cycle.test.js 37-45). 계정이 바뀌거나 토큰을 새로 받거나 동기화를 멈추면 비운다.

/** A pull that leaves `token` in its holder after a listing (`relist`), noting the holder it was given. */
const pullLeaving = (token, seen = []) => (deps) => {
  seen.push(deps.changes?.token);
  assert.equal(deps.changes.relist, deps.changes.token !== null, "a holder starts empty, the flag with the token");
  deps.changes.token = token;
  deps.changes.relist = true;
  return DONE;
};

test("121. the change-list holder goes to pulls only, stays across them, and a quiet pull ends with SYNC_DONE", async () => {
  const seen = [];
  const { machine, drain, cycle, logEntries } = loadMachine({
    initialRefreshToken: "rt-x",
    cycle: [DONE, pullLeaving("t1", seen), pullLeaving("t1", seen), DONE, pullLeaving("t2", seen)],
  });
  machine.enable();
  await drain(8);
  for (const opts of [{ pull: true }, { pull: true }, undefined, { pull: true }]) {
    machine.requestSync(opts);
    await drain(8);
    assert.equal(machine.getState(), "IDLE");
  }
  assert.equal(cycle.calls.length, 5);
  assert.equal(cycle.calls[0].changes, undefined, "보통 사이클에는 넘기지 않는다");
  assert.equal(cycle.calls[3].changes, undefined);
  assert.deepEqual(seen, [null, "t1", "t1"], "앞 받기가 남긴 토큰을 다음 받기가 받는다");
  assert.equal(cycle.calls[1].changes, cycle.calls[2].changes, "같은 보관 자리");
  assert.equal(logEntries.filter((e) => e.kind === "ACTION" && e.event === "SYNC_DONE").length, 5, "묻기만 한 받기도 SYNC_DONE");
});

test("122. the page token is dropped on sign-out, on a new access token (a 401's re-auth, another account) and on hold", async () => {
  // Sign-out (disable), then sync again.
  {
    const seen = [];
    const { machine, drain, cycle, localStorage } = loadMachine({ initialRefreshToken: "rt-x", cycle: [DONE, pullLeaving("t1"), DONE, pullLeaving("t2", seen)] });
    machine.enable();
    await drain(8);
    machine.requestSync({ pull: true });
    await drain(8);
    const holder = cycle.calls[1].changes;
    assert.deepEqual({ ...holder }, { token: "t1", relist: true, gen: null, listedAt: null });
    machine.disable();
    assert.deepEqual({ ...holder }, { token: null, relist: false, gen: null, listedAt: null }, "로그아웃하면 비운다");
    localStorage.setItem(SYNC_ENABLED_KEY, "1");   // what drive-sync.js does before it connects again
    machine.enable();
    await drain(8);
    machine.requestSync({ pull: true });
    await drain(8);
    assert.deepEqual(seen, [null]);
  }
  // A 401 re-authenticates; the new token's account is another one.
  {
    const seen = [];
    let sub = "test-sub";
    let n = 0;
    const T = {
      fetchUserInfo: async () => ({ ok: true, status: 200, email: "x@example.com", sub }),
      refreshAccessToken: async () => ({ ok: true, access_token: `access-${++n}`, refresh_token: null, expires_in: 3600 }),
    };
    const { machine, drain, cycle, stubs } = loadMachine({
      initialRefreshToken: "rt-x",
      overrideStubs: { T },
      cycle: [DONE, pullLeaving("t1"), () => { sub = "other-sub"; return FAIL("401"); }, DONE, pullLeaving("t2", seen)],
    });
    machine.enable();
    await drain(8);
    machine.requestSync({ pull: true });
    await drain(8);
    const holder = cycle.calls[1].changes;
    machine.requestSync({ pull: true });
    await drain(20);
    assert.deepEqual({ ...holder }, { token: null, relist: false, gen: null, listedAt: null }, "새 토큰을 받으면 비운다");
    assert.equal(stubs.A.state.hash, "h:other-sub", "다른 계정을 기억했다");
    machine.requestSync({ pull: true });
    await drain(8);
    assert.equal(cycle.calls.length, 5);
    assert.deepEqual(seen, [null], "다른 계정의 첫 받기는 목록부터");
  }
  // A 401's re-auth with the same account: a new access token drops it too.
  {
    let n = 0;
    const T = { refreshAccessToken: async () => ({ ok: true, access_token: `access-${++n}`, refresh_token: null, expires_in: 3600 }) };
    const { machine, drain, cycle, stubs } = loadMachine({ initialRefreshToken: "rt-x", overrideStubs: { T }, cycle: [DONE, pullLeaving("t1"), FAIL("401")] });
    machine.enable();
    await drain(8);
    machine.requestSync({ pull: true });
    await drain(8);
    const holder = cycle.calls[1].changes;
    machine.requestSync({ pull: true });
    await drain(20);
    assert.equal(stubs.A.calls.settle.at(-1), "h:test-sub", "같은 계정");
    assert.deepEqual({ ...holder }, { token: null, relist: false, gen: null, listedAt: null }, "새 토큰을 받으면 비운다");
  }
  // Held: another tab remembered another account, this page reloads.
  {
    const h = loadMachine({ initialRefreshToken: "rt-x", cycle: [DONE, pullLeaving("t1")] });
    h.machine.enable();
    await h.drain(8);
    h.machine.requestSync({ pull: true });
    await h.drain(8);
    const holder = h.cycle.calls[1].changes;
    assert.equal(holder.token, "t1");
    h.stubs.A.state.hash = "h:other";
    h.machine.requestSync({ pull: true });
    await h.drain(8);
    assert.equal(h.reloads.count, 1);
    assert.deepEqual({ ...holder }, { token: null, relist: false, gen: null, listedAt: null }, "멈추면 비운다");
  }
});

test("123. a pull Drive answers with a rate limit or a server error is one request and PULL_FAIL: no listing, no retry", async () => {
  const world = makeAccountWorld();
  const p = loadAccountPage({ world, initialStorage: { [SYNC_ENABLED_KEY]: "1" } });
  startAccountPage(p);
  await p.machine.acceptRedirectCode("code:A", "v");
  await p.settle();
  for (let i = 0; i < 2; i++) { p.machine.requestSync({ pull: true }); await p.settle(); }   // a page token, then its confirming listing
  const rateLimit = JSON.stringify({ error: { code: 403, errors: [{ domain: "usageLimits", reason: "rateLimitExceeded" }] } });
  for (const [status, body] of [[429, "{}"], [503, "{}"], [403, rateLimit]]) {
    world.drive("A").failChanges(status, body);
    const before = world.requests.length;
    const fails = p.logEntries.filter((e) => e.kind === "ACTION" && e.event === "PULL_FAIL").length;
    p.machine.requestSync({ pull: true });
    await p.settle();
    assert.deepEqual(world.requests.slice(before).map((r) => r.kind), ["changes"], `${status}: 요청 하나`);
    assert.equal(p.logEntries.filter((e) => e.kind === "ACTION" && e.event === "PULL_FAIL").length, fails + 1, `${status}: PULL_FAIL`);
    assert.equal(p.machine.getState(), "IDLE");
    assert.ok(!p.logEntries.slice(-5).some((e) => e.event === "RETRY_SCHEDULED"), "다시 시도를 잡지 않는다");
  }
  world.drive("A").failChanges(null);
  const before = world.requests.length;
  p.machine.requestSync({ pull: true });
  await p.settle();
  assert.deepEqual(world.requests.slice(before).map((r) => r.kind), ["changes"], "페이지 토큰이 남아 다음 받기는 묻기만 한다");
});

// ── 프로필에 넘기는 계정 정보(ADR-094 §1, §2, #1026) ──
// 계정을 정하면 사용자 정보의 이름과 사진 주소, 그 토큰을 받은 응답의 범위를 프로필(window.appProfile)에 넘긴다. 프로필은 범위로
// `profile`을 받았는지 정한다. 사용자 정보는 `profile` 없이도 사진 주소를 줄 수 있기 때문이다.

test("P1. 계정을 정하면 사용자 정보와 토큰 응답의 범위를 프로필에 넘긴다 — 갱신 토큰으로 받은 토큰도, 범위가 없는 응답은 null", async () => {
  const info = { ok: true, status: 200, email: "test@example.com", sub: "test-sub", name: null, picture: "https://lh3.googleusercontent.com/a/x=s96-c" };
  for (const [scope, want] of [
    ["https://www.googleapis.com/auth/drive.appdata https://www.googleapis.com/auth/userinfo.email", "https://www.googleapis.com/auth/drive.appdata https://www.googleapis.com/auth/userinfo.email"],
    ["", null],
    [undefined, null],
  ]) {
    const refreshResult = { ok: true, access_token: "test-access-2", refresh_token: null, expires_in: 3600, ...(scope === undefined ? {} : { scope }) };
    const { machine, drain, ctx } = loadMachine({ initialRefreshToken: "rt-x", refreshResult, overrideStubs: { T: { fetchUserInfo: async () => info } } });
    /** @type {any[]} */
    const seen = [];
    ctx.appProfile = { onAccountInfo: (a) => seen.push(JSON.parse(JSON.stringify(a))), refresh: () => {}, forgetAccount: async () => {} };
    machine.enable();
    await drain(10);
    assert.equal(seen.length, 1, String(scope));
    assert.equal(seen[0].scope, want, String(scope));
    assert.equal(seen[0].picture, info.picture);
    assert.equal(seen[0].name, null);
    assert.equal(seen[0].email, "test@example.com");
    assert.equal(typeof seen[0].hash, "string");
  }
});

test("P2. 프로필 모듈이 아직 없으면 window._pendingAccountInfo에 둔다", async () => {
  const { machine, drain, ctx } = loadMachine({ initialRefreshToken: "rt-x" });
  delete ctx.appProfile;
  machine.enable();
  await drain(10);
  assert.equal(ctx._pendingAccountInfo?.email, "test@example.com");
  assert.equal(ctx._pendingAccountInfo?.scope, null);
});

test("P3. 동의 화면에서 돌아와 코드를 바꾼 토큰도 그 응답의 범위를 프로필에 넘긴다", async () => {
  const scope = "https://www.googleapis.com/auth/drive.appdata https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile";
  const { machine, drain, ctx } = loadMachine({
    exchangeResult: { ok: true, access_token: "at", refresh_token: "rt", expires_in: 3600, scope },
  });
  /** @type {any[]} */
  const seen = [];
  ctx.appProfile = { onAccountInfo: (a) => seen.push(JSON.parse(JSON.stringify(a))), refresh: () => {}, forgetAccount: async () => {} };
  await machine.acceptRedirectCode("c", "v");
  await drain(10);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].scope, scope);
});

// ── 동기화 한 번을 기다리는 함수(syncOnce, 설계 reading-grid §6 「동기화를 기다리는 함수」) ────────────────────────────
// 통계 화면이 그림을 정하기 전과 정한 기록을 올린 뒤에 호출한다. 다음에 시작하는 전체 동기화 한 번의 결과만 본다.

test("syncOnce: 쉬는 동안 부르면 전체 동기화를 한 번 요청하고, 그 사이클이 done이면 true다", async () => {
  const { machine, drain, cycle } = loadMachine({ initialRefreshToken: "rt-x" });
  machine.enable();
  await drain(8);
  assert.equal(machine.getState(), "IDLE");
  const before = cycle.calls.length;
  const ok = machine.syncOnce();
  await drain(8);
  assert.equal(await ok, true);
  assert.equal(cycle.calls.length, before + 1);
  assert.equal(cycle.calls.at(-1).pull, false, "받기만 하는 동기화가 아니다");
});

test("syncOnce: 사이클이 도는 중에 부르면 그 사이클이 아니라 그 뒤의 한 번을 기다린다", async () => {
  const held = heldCycle();
  const second = heldCycle();
  const { machine, drain, cycle } = loadMachine({ initialRefreshToken: "rt-x", cycle: [held.outcome, second.outcome] });
  machine.enable();
  await held.reached;
  let settled = null;
  const ok = machine.syncOnce().then((v) => { settled = v; return v; });
  held.release(DONE);
  await drain(8);
  assert.equal(settled, null, "돌던 사이클로는 끝나지 않는다");
  await second.reached;
  second.release(DONE);
  await drain(8);
  assert.equal(await ok, true);
  assert.equal(cycle.calls.length, 2);
});

test("syncOnce: 사이클이 실패하면 false다(다시 시도를 기다리는 실패도)", async () => {
  const { machine, drain } = loadMachine({ initialRefreshToken: "rt-x", cycle: [DONE, FAIL("http_500")], useRealTimers: false });
  machine.enable();
  await drain(8);
  const ok = machine.syncOnce();
  await drain(8);
  assert.equal(await ok, false);
});

test("syncOnce: 병합한 결과를 기기에 저장하지 못한 사이클은 done이어도 false다", async () => {
  const seen = [];
  const { machine, drain } = loadMachine({
    initialRefreshToken: "rt-x",
    cycle: makeCycleStub([DONE], (deps) => { seen.push(deps.apply({ bookmarks: { items: {}, tombstones: {} }, settings: {} }, false, {})); return DONE; }),
    overrideStubs: { V2: { saveLocal: () => "failed" } },
  });
  machine.enable();
  await drain(8);
  const ok = machine.syncOnce();
  await drain(8);
  assert.equal(await ok, false);
  assert.deepEqual(seen, ["failed"]);
});

test("syncOnce: 연결하지 않았거나(꺼짐) Google의 동의가 필요하면 바로 false다", async () => {
  const off = loadMachine({});
  assert.equal(await off.machine.syncOnce(), false);
  const consent = loadMachine({ initialRefreshToken: null });
  consent.machine.enable();
  await consent.drain(8);
  assert.equal(consent.machine.getState(), "NEEDS_CONSENT");
  assert.equal(await consent.machine.syncOnce(), false);
});

test("syncOnce: 켜지는 중(저장한 로그인을 갱신하는 중)이면 첫 사이클을 기다린다", async () => {
  const { machine, drain, localStorage } = loadMachine({ initialRefreshToken: "rt-x" });
  localStorage.setItem(SYNC_ENABLED_KEY, "1");
  const ok = machine.syncOnce();
  machine.enable();
  await drain(10);
  assert.equal(await ok, true);
});

test("syncOnce: 한도 안에 끝나는 사이클이 없으면 false다", async () => {
  const held = heldCycle();
  const { machine, drain, fireAllTimers } = loadMachine({ initialRefreshToken: "rt-x", cycle: [held.outcome], useRealTimers: false });
  machine.enable();
  await held.reached;
  const ok = machine.syncOnce(20_000);
  fireAllTimers();
  assert.equal(await ok, false);
  held.release(DONE);
  await drain(4);
});

test("syncOnce: 기다리는 동안 연결을 끊으면 false다", async () => {
  const held = heldCycle();
  const { machine, drain } = loadMachine({ initialRefreshToken: "rt-x", cycle: [held.outcome] });
  machine.enable();
  await held.reached;
  const ok = machine.syncOnce();
  machine.disable();
  assert.equal(await ok, false);
  held.release(ENDED);
  await drain(4);
});

test("페이지의 첫 사이클을 시작하기 전에 한 번 오래된 고르기 표시를 거둔다(dropStalePick, 설계 §6의 11)", async () => {
  const calls = [];
  const { machine, drain } = loadMachine({ initialRefreshToken: "rt-x", overrideStubs: { V2: { dropStalePick: (now) => { calls.push(now); } } } });
  machine.enable();
  await drain(8);
  machine.requestSync();
  await drain(8);
  assert.equal(calls.length, 1, "첫 사이클 전에만");
  assert.equal(typeof calls[0], "number");
});

test("병합한 결과를 저장한 뒤 통계 화면과 캘린더 목록의 읽은 표시를 다시 그린다(readingStats.refresh, 설계 §12, calendarMarks.refresh, ADR-103 §8)", async () => {
  const order = [];
  const h = loadMachine({
    initialRefreshToken: "rt-x",
    cycle: makeCycleStub([], (deps) => { deps.apply({ bookmarks: { items: {}, tombstones: {} }, settings: {} }, false, {}); return DONE; }),
  });
  h.ctx.readingProgress = { cheerIfDue: () => order.push("cheer") };
  h.ctx.readingStats = { refresh: () => order.push("stats") };
  h.ctx.calendarMarks = { refresh: () => order.push("calendar") };
  h.machine.enable();
  await h.drain(8);
  assert.deepEqual(order.slice(0, 3), ["cheer", "stats", "calendar"]);
});

test("syncOnce: 새 기기 식별자를 만든 사이클(rerun)은 올린 것이 없어 그다음 사이클의 결과를 기다린다", async () => {
  const third = heldCycle();
  const { machine, drain, cycle } = loadMachine({ initialRefreshToken: "rt-x", cycle: [DONE, { ...DONE, rerun: true }, third.outcome] });
  machine.enable();
  await drain(8);
  let settled = null;
  const ok = machine.syncOnce().then((v) => { settled = v; return v; });
  await third.reached;
  assert.equal(settled, null, "rerun 사이클로는 끝나지 않는다");
  third.release(FAIL("http_500"));
  await drain(8);
  assert.equal(await ok, false, "올린 사이클이 실패하면 false");
  assert.equal(cycle.calls.length, 3);
});

test("syncOnce: 이미 OFFLINE이고 기기도 오프라인이면 바로 false다", async () => {
  const { machine, drain, ctx } = loadMachine({ initialRefreshToken: "rt-x", cycle: [DONE] });
  machine.enable();
  await drain(8);
  ctx.navigator.onLine = false;
  // 받기만 하는 동기화가 기기가 오프라인일 때 실패하면 OFFLINE이다(PULL_FAIL)
  const held = heldCycle();
  ctx.syncCycle.run = held.outcome;
  machine.requestSync({ pull: true });
  await held.reached;
  held.release(FAIL("net"));
  await drain(8);
  assert.equal(machine.getState(), "OFFLINE");
  let settled = null;
  machine.syncOnce(60_000).then((v) => { settled = v; });
  await drain(2);
  assert.equal(settled, false, "한도를 기다리지 않는다");
});

// ── dev 주소의 시험 기록(ADR-110 §3): 표시가 있는 동안 아무것도 드라이브로 보내지 않는다 ──

test("시험 기록의 표시가 있으면 로그인 정보가 있어도 사이클을 시작하지 않고, 막은 것을 한 번 적는다", async () => {
  const { machine, drain, cycle, logEntries } = loadMachine({ initialRefreshToken: "rt-x", initialStorage: { "bible-dev-seed": "1" } });
  machine.enable();
  await drain(6);
  assert.equal(machine.getState(), "IDLE");
  machine.requestSync();
  machine.requestSync({ pull: true });
  await drain(6);
  assert.equal(cycle.calls.length, 0, "사이클을 돌리지 않는다");
  assert.equal(logEntries.filter((e) => e.event === "SYNC_HELD_DEV_SEED").length, 1);
  assert.ok(!logEntries.some((e) => e.kind === "TRANSITION" && e.to === "SYNCING"), "SYNCING으로 들어가지도 않는다");
});

test("시험 기록을 사이클을 요청한 뒤 잠금을 얻기 전에 심으면 그 사이클은 아무것도 하지 않고 끝난다", async () => {
  const { machine, drain, cycle, localStorage } = loadMachine({ initialRefreshToken: "rt-x", locks: true });
  machine.enable();
  await drain(8);
  assert.equal(machine.getState(), "IDLE", "첫 사이클 끝");
  const calls = cycle.calls.length;
  machine.requestSync();
  assert.equal(machine.getState(), "SYNCING");
  localStorage.setItem("bible-dev-seed", "1");   // 다른 탭이 심었다
  await drain(8);
  assert.equal(cycle.calls.length, calls, "잠금을 얻은 뒤 읽지도 보내지도 않는다");
  assert.equal(machine.getState(), "IDLE");
});

test("시험 기록의 표시가 있으면 「파일도 삭제」도 마지막 사이클을 돌리지 않고 확인하지 못한 것으로 끝난다", async () => {
  const { machine, drain, cycle, localStorage, logEntries } = loadMachine({ initialRefreshToken: "rt-x" });
  machine.enable();
  await drain(6);
  const calls = cycle.calls.length;
  localStorage.setItem("bible-dev-seed", "1");
  assert.equal(await machine.deleteRemoteFile(), false);
  assert.equal(cycle.calls.length, calls);
  assert.equal(cycle.finishCalls.length, 0);
  assert.ok(logEntries.some((e) => e.event === "DELETE_UNCONFIRMED" && e.reason === "dev_seed"));
});
