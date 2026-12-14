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

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  loadMachine,
  REDIRECT_ATTEMPTS_KEY,
  SYNC_ENABLED_KEY,
  MAX_REDIRECT_ATTEMPTS,
  CACHE_FILE_ID_KEY,
  CACHE_ETAG_KEY,
  CACHE_SYNCED_HASH_KEY,
  LEGACY_CACHE_SYNCED_U_KEY,
  loadStoreV2,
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
    findFileId: null,
    uploadResult: { ok: true, status: 200, etag: '"e1"' },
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
    findFileId: null,
    uploadResult: { ok: true, status: 200, etag: '"e1"' },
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
    findFileId: null,
    uploadResult: { ok: true, status: 200, etag: '"e1"' },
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
    findFileId: null,
    uploadResult: { ok: true, status: 200, etag: '"e1"' },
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
    findFileId: null,
    uploadResult: { ok: true, status: 200, etag: '"e1"' },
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
    findFileId: null,
    uploadResult: { ok: true, status: 200, etag: '"e1"' },
  });
  machine.enable();
  await drain(5);
  assert.equal(localStorage.getItem(REDIRECT_ATTEMPTS_KEY), "0", "SYNC_DONE 후 리셋");
});

// ── Group 5: 401 → silent refresh 회복 ───────────────────────────────────────

test("13. SYNCING 중 401 + IDB 토큰 있음 → silent refresh → 새 token으로 회복", async () => {
  // 첫 시도 401, 두 번째 시도 200 — production에선 새 access token이 Drive에
  // 받아들여지는 상황을 시뮬레이션. 무한 루프가 안 나는지도 함께 검증.
  let downloadCalls = 0;
  const { machine, drain } = loadMachine({
    initialRefreshToken: "rt-stored",
    findFileId: "fid",
    overrideStubs: {
      T: {
        downloadSyncFile: async () => {
          downloadCalls++;
          return downloadCalls === 1
            ? { doc: null, etag: null, status: 401 }
            : { doc: null, etag: null, status: 200 };
        },
      },
    },
  });
  machine.enable();
  await drain(10);
  assert.equal(machine.getState(), "IDLE", "두 번째 사이클 후 IDLE 정착");
  assert.equal(downloadCalls, 2, "첫 401 + 두 번째 200, 무한 루프 없음");
});

test("14. 401 반복 + silent refresh 매번 성공해도 reAuthFails MAX_REAUTH로 ERROR", async () => {
  // 만성 401 (Drive가 새 token도 거절) — refresh가 성공해도 cap에 걸려야 함.
  let downloadCalls = 0;
  const { machine, drain } = loadMachine({
    initialRefreshToken: "rt-x",
    findFileId: "fid",
    overrideStubs: {
      T: {
        downloadSyncFile: async () => {
          downloadCalls++;
          return { doc: null, etag: null, status: 401 };
        },
      },
    },
  });
  machine.enable();
  await drain(20);
  // MAX_REAUTH=3 → 4번째 401에서 ERROR
  assert.equal(machine.getState(), "ERROR");
  assert.ok(downloadCalls <= 5, `cap 작동 검증: download ${downloadCalls}회 (≤ MAX_REAUTH+2)`);
});

test("15. SYNCING 중 401 + IDB 비어있음 → NEEDS_CONSENT", async () => {
  // refresh token이 없으면 fallback PKCE redirect도 자동으로 안 함
  // (페이지 이탈은 사용자 액션이므로 NEEDS_CONSENT에 정착).
  // 401은 acceptRedirectCode에서 강제로 IDLE→SYNCING 진입한 후 시뮬레이션.
  const { machine, drain } = loadMachine({
    initialRefreshToken: null,
    findFileId: "fid",
    downloadResult: { doc: null, etag: null, status: 401 },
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
    findFileId: "fid",
    downloadResult: { doc: null, etag: null, status: 401 },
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
    findFileId: "fid",
    downloadResult: { doc: null, etag: null, status: 401 },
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
  // 5xx 한 번으로 OFFLINE 진입 (onlineFlag=false라 cap 우회)
  let downloadCalls = 0;
  const { machine, drain } = loadMachine({
    initialRefreshToken: "rt-x",
    onlineFlag: false,
    findFileId: "fid",
    overrideStubs: {
      T: {
        downloadSyncFile: async () => {
          downloadCalls++;
          // 첫 사이클: 5xx → OFFLINE / 두 번째 사이클 (NET_RECOVERED 후): 200
          return downloadCalls === 1
            ? { doc: null, etag: null, status: 500 }
            : { doc: null, etag: null, status: 200 };
        },
      },
    },
  });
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
    findFileId: null,
    uploadResult: { ok: true, status: 200, etag: '"e1"' },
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
    findFileId: null,
    uploadResult: { ok: true, status: 200, etag: '"e1"' },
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
  let downloadCalls = 0;
  const { machine, drain } = loadMachine({
    initialRefreshToken: "rt-stored",
    findFileId: "fid",
    overrideStubs: {
      T: {
        downloadSyncFile: async () => {
          downloadCalls++;
          return downloadCalls === 1
            ? { doc: null, etag: null, status: 401 }
            : { doc: null, etag: null, status: 200 };
        },
      },
    },
  });
  machine.enable();
  await drain(10);
  assert.equal(machine.getState(), "IDLE", "fromReauth=true 덕분에 SYNCING 검사 우회, 회복 성공");
  assert.equal(downloadCalls, 2, "두 번째 사이클에서 200, 무한 루프 없음");
});

// ── Group 10: Sync 캐시 (fileId / etag / 지문 라운드트립 단축) ─────────
// _syncCycle은 매 사이클 직렬로 3 round trip(findSyncFileId + download +
// upload)을 발생시켰다. 캐시는 (a) 안정적인 fileId를 재사용해 files.list를
// 생략, (b) If-None-Match로 304를 받아 다운로드 본문 전송을 차단, (c)
// 로컬 문서의 지문이 마지막 동기화의 지문과 같을 때 merge·upload 자체를 생략한다.

test("27. 첫 sync 후 fileId·etag·지문이 localStorage에 캐시됨", async () => {
  const findFileCalls = [];
  const remoteDoc = {
    schemaVersion: 2,
    bookmarks: { items: {}, tombstones: {} },
    settings: {
      fontSize: { v: null, _u: 0 }, colorScheme: { v: null, _u: 0 },
      theme: { v: null, _u: 0 }, bookOrder: { v: null, _u: 0 },
      startupBehavior: { v: null, _u: 0 },
    },
    lastRead: { v: null, _u: 0 },
    deviceId: "remote",
  };
  const { machine, drain, localStorage } = loadMachine({
    initialRefreshToken: "rt-x",
    overrideStubs: {
      T: {
        findSyncFileId: async () => { findFileCalls.push(1); return { fileId: "fid-1", status: 200 }; },
        downloadSyncFile: async () => ({ doc: remoteDoc, etag: '"e1"', status: 200 }),
      },
    },
  });
  machine.enable();
  await drain(8);
  assert.equal(machine.getState(), "IDLE");
  assert.equal(findFileCalls.length, 1, "첫 사이클은 findSyncFileId 1회");
  assert.equal(localStorage.getItem(CACHE_FILE_ID_KEY), "fid-1", "fileId 캐시됨");
  assert.equal(localStorage.getItem(CACHE_ETAG_KEY), '"e1"', "etag 캐시됨");
  assert.equal(localStorage.getItem(CACHE_SYNCED_HASH_KEY), "0", "지문 캐시됨");
});

test("28. 캐시 hit + 304 + 로컬 변화 없음 → upload·findSyncFileId 모두 생략", async () => {
  const findCalls = [];
  const downloadCalls = [];
  const uploadCalls = [];
  const { machine, drain } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-cached",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: "0",
    },
    overrideStubs: {
      T: {
        findSyncFileId: async () => { findCalls.push(1); return { fileId: "fid-cached", status: 200 }; },
        downloadSyncFile: async (_t, _id, opts) => {
          downloadCalls.push(opts ?? {});
          return { doc: null, etag: null, status: 304 };
        },
        uploadSyncFile: async () => { uploadCalls.push(1); return { ok: true, status: 200, etag: '"new"' }; },
      },
    },
  });
  machine.enable();
  await drain(8);
  assert.equal(machine.getState(), "IDLE");
  assert.equal(findCalls.length, 0, "캐시 hit이라 files.list 생략");
  assert.equal(downloadCalls.length, 1, "조건부 GET 1회");
  assert.equal(downloadCalls[0].ifNoneMatch, '"e-cached"', "캐시 etag로 If-None-Match");
  assert.equal(uploadCalls.length, 0, "변화 없음 → upload 생략");
});

test("29. 캐시 hit + 304 + 로컬만 변경 → merge 건너뛰고 upload-only", async () => {
  // V2.maxU stub만 20으로 바꿔(하네스의 지문은 maxU를 따른다) 로컬 지문이 캐시와 다른 시나리오를 만든다.
  const uploadCalls = [];
  const mergeCalls = [];
  const { machine, drain, localStorage } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-cached",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: "10",
    },
    overrideStubs: {
      V2: {
        maxU: () => 20, // local 변경됨
        mergeDocs: (l) => { mergeCalls.push(1); return l; },
      },
      T: {
        downloadSyncFile: async () => ({ doc: null, etag: null, status: 304 }),
        uploadSyncFile: async (_t, _b, opts) => {
          uploadCalls.push(opts);
          return { ok: true, status: 200, etag: '"e-after-upload"' };
        },
      },
    },
  });
  machine.enable();
  await drain(8);
  assert.equal(machine.getState(), "IDLE");
  assert.equal(mergeCalls.length, 0, "remote 미변경이라 merge 호출 안 됨");
  assert.equal(uploadCalls.length, 1, "upload 1회");
  assert.equal(uploadCalls[0].fileId, "fid-cached", "캐시된 fileId 사용");
  assert.equal(uploadCalls[0].ifMatch, '"e-cached"', "캐시 etag로 If-Match");
  assert.equal(localStorage.getItem(CACHE_ETAG_KEY), '"e-after-upload"', "새 etag 캐시 반영");
  assert.equal(localStorage.getItem(CACHE_SYNCED_HASH_KEY), "20", "지문 갱신");
});

// known-issues §38: 시계가 느린 기기에서 새로 만든 북마크는 수정 시각이 지난번 동기화의 가장 늦은 시각보다 이르다. 가장 늦은
// 시각만 보면 바뀐 것이 없어 보여, 드라이브가 그대로인(304) 동안 그 북마크가 올라가지 않았다. 지문은 내용으로 판단한다.
test("29b. 캐시 hit + 304 + 가장 늦은 수정 시각은 그대로이고 내용만 바뀐 로컬 → 올린다", async () => {
  const uploadCalls = [];
  const synced = { bookmarks: { items: { a: { id: "a", _u: 100 } }, tombstones: {} } };
  const local = { bookmarks: { items: { a: { id: "a", _u: 100 }, b: { id: "b", _u: 40 } }, tombstones: {} } };
  const fp = (/** @type {any} */ d) => JSON.stringify(d.bookmarks);
  const { machine, drain, localStorage } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-cached",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: fp(synced),
      [LEGACY_CACHE_SYNCED_U_KEY]: "100",   // 고치기 전 버전이 남긴 캐시(지난번 동기화의 가장 늦은 시각)
    },
    overrideStubs: {
      V2: { loadLocal: () => local, buildSyncPayload: () => local, maxU: () => 100, fingerprint: fp },
      T: {
        downloadSyncFile: async () => ({ doc: null, etag: null, status: 304 }),
        uploadSyncFile: async (_t, body) => { uploadCalls.push(body); return { ok: true, status: 200, etag: '"e-after"' }; },
      },
    },
  });
  machine.enable();
  await drain(8);
  assert.equal(machine.getState(), "IDLE");
  assert.equal(uploadCalls.length, 1, "내용이 바뀌었으니 올린다");
  assert.ok(uploadCalls[0].bookmarks.items.b, "시계가 느린 기기의 새 북마크가 올라간다");
  assert.equal(localStorage.getItem(CACHE_SYNCED_HASH_KEY), fp(local), "올린 문서의 지문을 캐시한다");
  assert.equal(localStorage.getItem(LEGACY_CACHE_SYNCED_U_KEY), null, "옛 캐시 키는 지운다");
});

// 올린 문서의 지문을 캐시해야 올리는 동안 고친 것이 다음 사이클에 올라간다. 올리기가 끝난 뒤의 문서로 지문을 만들면
// 그 편집을 맞춘 것으로 보고 영영 올리지 않는다(2026-10-31 리뷰).
test("29c. 304 + 올리는 동안 고친 것은 다음 사이클의 304에서 올라간다", async () => {
  const uploads = [];
  let local = { bookmarks: { items: { a: { id: "a", _u: 1 } }, tombstones: {} } };
  const fp = (/** @type {any} */ d) => JSON.stringify(d.bookmarks);
  const { machine, drain, localStorage } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-cached",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: "지난번",
    },
    overrideStubs: {
      V2: { loadLocal: () => local, buildSyncPayload: () => local, fingerprint: fp },
      T: {
        downloadSyncFile: async () => ({ doc: null, etag: null, status: 304 }),
        uploadSyncFile: async (_t, body) => {
          uploads.push(body);
          if (uploads.length === 1) local = { bookmarks: { items: { ...local.bookmarks.items, b: { id: "b", _u: 2 } }, tombstones: {} } };
          return { ok: true, status: 200, etag: '"e-cached"' };
        },
      },
    },
  });
  machine.enable();
  await drain(8);
  assert.equal(uploads.length, 1);
  assert.equal(localStorage.getItem(CACHE_SYNCED_HASH_KEY), fp(uploads[0]), "올린 문서의 지문을 캐시한다");
  machine.requestSync();
  await drain(8);
  assert.equal(uploads.length, 2, "올리는 동안 더한 b가 다음 사이클에 올라간다");
  assert.ok(uploads[1].bookmarks.items.b);
});

test("29d. 304 + 지문이 빈 값이면(계산하지 못한 문서) 올리고 오류 없이 마친다 — 캐시의 지문은 지운다", async () => {
  const uploads = [];
  const { machine, drain, localStorage } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-cached",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: "지난번",
    },
    overrideStubs: {
      V2: { fingerprint: () => "" },
      T: {
        downloadSyncFile: async () => ({ doc: null, etag: null, status: 304 }),
        uploadSyncFile: async (_t, body) => { uploads.push(body); return { ok: true, status: 200, etag: '"e-after"' }; },
      },
    },
  });
  machine.enable();
  await drain(8);
  assert.equal(machine.getState(), "IDLE");
  assert.equal(uploads.length, 1);
  assert.equal(localStorage.getItem(CACHE_SYNCED_HASH_KEY), null, "빈 지문은 저장하지 않고 지난번 지문도 지운다");
});

// 병합한 뒤 올리는 경로도 올린 문서의 지문을 캐시한다. 올린 뒤의 문서로 만들면, 올리는 동안 고친 것을 맞춘 것으로 보고
// 304가 이어지는 동안 올리지 않는다(2026-10-31 리뷰).
test("29e. 내려받아 병합한 뒤 올리면 올린 문서의 지문을 캐시한다 — 올리는 동안 고친 것은 다음 사이클의 304에서 올라간다", async () => {
  const uploads = [];
  let local = localDoc("local");
  local.bookmarks.items.a = { id: "a", type: "bookmark", parentId: null, _order: 0, _u: 5 };
  let downloads = 0;
  const fp = (/** @type {any} */ d) => JSON.stringify(d.bookmarks);
  const { machine, drain, localStorage } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-cached",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: "지난번",
    },
    overrideStubs: {
      V2: { loadLocal: () => local, buildSyncPayload: () => local, fingerprint: fp },
      T: {
        downloadSyncFile: async () => (++downloads === 1
          ? { doc: { ...localDoc("remote"), schemaVersion: 2, deviceId: "remote" }, etag: '"e-remote"', status: 200 }
          : { doc: null, etag: null, status: 304 }),
        uploadSyncFile: async (_t, body) => {
          uploads.push(body);
          if (uploads.length === 1) {
            local = { ...local, bookmarks: { items: { ...local.bookmarks.items, b: { id: "b", type: "bookmark", parentId: null, _order: 1, _u: 6 } }, tombstones: {} } };
          }
          return { ok: true, status: 200, etag: '"e-after"' };
        },
      },
    },
  });
  machine.enable();
  await drain(8);
  assert.equal(uploads.length, 1, "드라이브에 없는 북마크가 있어 올린다");
  assert.equal(localStorage.getItem(CACHE_SYNCED_HASH_KEY), fp(uploads[0]), "올린 문서의 지문을 캐시한다");
  machine.requestSync();
  await drain(8);
  assert.equal(downloads, 2);
  assert.equal(uploads.length, 2, "올리는 동안 더한 b가 다음 사이클에 올라간다");
  assert.ok(uploads[1].bookmarks.items.b);
});

test("30. 캐시 hit + 다운로드 404 → 캐시 무효화 + SYNC_FAIL", async () => {
  const { machine, drain, localStorage } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-stale",
      [CACHE_ETAG_KEY]: '"e-stale"',
      [CACHE_SYNCED_HASH_KEY]: "5",
    },
    overrideStubs: {
      T: {
        downloadSyncFile: async () => ({ doc: null, etag: null, status: 404 }),
      },
    },
  });
  machine.enable();
  await drain(8);
  assert.equal(localStorage.getItem(CACHE_FILE_ID_KEY), null, "fileId 캐시 클리어");
  assert.equal(localStorage.getItem(CACHE_ETAG_KEY), null, "etag 캐시 클리어");
  assert.equal(localStorage.getItem(CACHE_SYNCED_HASH_KEY), null, "지문 캐시 클리어");
});

test("31. 캐시 hit + 304 + upload 412 → 캐시 무효화 (다음 사이클 재머지)", async () => {
  const { machine, drain, localStorage } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-c",
      [CACHE_ETAG_KEY]: '"e-c"',
      [CACHE_SYNCED_HASH_KEY]: "1",
    },
    overrideStubs: {
      V2: { maxU: () => 2 },
      T: {
        downloadSyncFile: async () => ({ doc: null, etag: null, status: 304 }),
        uploadSyncFile: async () => ({ ok: false, status: 412, etag: null }),
      },
    },
  });
  machine.enable();
  await drain(8);
  assert.equal(localStorage.getItem(CACHE_FILE_ID_KEY), null, "412에 캐시 클리어");
  assert.equal(localStorage.getItem(CACHE_ETAG_KEY), null);
});

test("32. disable() → 캐시 클리어 (다른 계정 로그인 보호)", () => {
  const { machine, localStorage } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-c",
      [CACHE_ETAG_KEY]: '"e-c"',
      [CACHE_SYNCED_HASH_KEY]: "5",
      [LEGACY_CACHE_SYNCED_U_KEY]: "5",
    },
  });
  machine.disable();
  assert.equal(localStorage.getItem(CACHE_FILE_ID_KEY), null);
  assert.equal(localStorage.getItem(CACHE_ETAG_KEY), null);
  assert.equal(localStorage.getItem(CACHE_SYNCED_HASH_KEY), null);
  assert.equal(localStorage.getItem(LEGACY_CACHE_SYNCED_U_KEY), null, "옛 캐시 키도 지운다");
});

test("33. 캐시 hit + 200 (원격 변경됨) → 일반 merge 경로 + 새 etag 캐시", async () => {
  const remoteDoc = {
    schemaVersion: 2,
    bookmarks: { items: {}, tombstones: {} },
    settings: {
      fontSize: { v: null, _u: 0 }, colorScheme: { v: null, _u: 0 },
      theme: { v: null, _u: 0 }, bookOrder: { v: null, _u: 0 },
      startupBehavior: { v: null, _u: 0 },
    },
    lastRead: { v: null, _u: 0 },
  };
  const { machine, drain, localStorage } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-c",
      [CACHE_ETAG_KEY]: '"e-old"',
      [CACHE_SYNCED_HASH_KEY]: "0",
    },
    overrideStubs: {
      T: {
        // 200 returned because remote changed since cached etag
        downloadSyncFile: async () => ({ doc: remoteDoc, etag: '"e-new"', status: 200 }),
      },
    },
  });
  machine.enable();
  await drain(8);
  assert.equal(machine.getState(), "IDLE");
  assert.equal(localStorage.getItem(CACHE_ETAG_KEY), '"e-new"', "새 etag 캐시 반영");
  assert.equal(localStorage.getItem(CACHE_FILE_ID_KEY), "fid-c", "fileId 유지");
});

test("34. 캐시 비어있을 때 downloadSyncFile에 ifNoneMatch 미전달", async () => {
  const downloadCalls = [];
  const { machine, drain } = loadMachine({
    initialRefreshToken: "rt-x",
    findFileId: "fid-1",
    overrideStubs: {
      T: {
        downloadSyncFile: async (_t, _id, opts) => {
          downloadCalls.push(opts);
          return { doc: null, etag: '"e1"', status: 200 };
        },
      },
    },
  });
  machine.enable();
  await drain(8);
  assert.equal(downloadCalls.length, 1);
  assert.ok(
    !downloadCalls[0]?.ifNoneMatch,
    "캐시 미스 시 If-None-Match 헤더 안 보냄",
  );
});

// ── Group 11: PWA 스토리지 제약조건 (quota / SecurityError) 회복 ─────────────
// 캐시는 부수 최적화이므로 localStorage 작업 실패가 sync 자체를 망가뜨리면 안
// 된다. _saveCache의 throw가 _syncCycle catch까지 전파되면 사용자가 ERROR
// 상태로 떨어지는데, 이는 sync가 멀쩡한 상황에서 부적절하다.

test("35. _saveCache의 setItem이 quota error throw해도 sync는 IDLE 정착", async () => {
  // remote doc을 반환해 _syncCycle이 merge 후 _saveCache까지 도달하게 만든다.
  const remoteDoc = {
    schemaVersion: 2,
    bookmarks: { items: {}, tombstones: {} },
    settings: {
      fontSize: { v: null, _u: 0 }, colorScheme: { v: null, _u: 0 },
      theme: { v: null, _u: 0 }, bookOrder: { v: null, _u: 0 },
      startupBehavior: { v: null, _u: 0 },
    },
    lastRead: { v: null, _u: 0 },
  };
  const { machine, drain, localStorage, logEntries } = loadMachine({
    initialRefreshToken: "rt-x",
    findFileId: "fid-1",
    overrideStubs: {
      T: {
        downloadSyncFile: async () => ({ doc: remoteDoc, etag: '"e1"', status: 200 }),
      },
    },
  });
  // 캐시 키 setItem만 throw — SYNC_ENABLED_KEY 등 다른 키는 그대로 동작해야
  // 상태 머신이 정상 진행한다.
  const origSet = localStorage.setItem;
  localStorage.setItem = (k, v) => {
    if (k.startsWith("bible-drive-cache-")) {
      throw new Error("QuotaExceededError");
    }
    return origSet(k, v);
  };
  machine.enable();
  await drain(8);
  assert.equal(machine.getState(), "IDLE", "캐시 쓰기 실패해도 IDLE 정착");
  assert.equal(localStorage.getItem(CACHE_FILE_ID_KEY), null, "캐시 미저장");
  const cacheFail = logEntries.find((e) => e.event === "CACHE_SAVE_FAIL");
  assert.ok(cacheFail, "관찰 가능성을 위해 CACHE_SAVE_FAIL 로그 남김");
});

test("36. _loadCache의 getItem이 SecurityError throw → slow path graceful fallback", async () => {
  // 캐시는 분명히 채워져 있지만 getItem이 throw하는 환경(예: Safari ITP 차단)
  // → loadCache가 빈 캐시를 반환해야 하고 _syncCycle은 findSyncFileId로 폴백.
  const findCalls = [];
  const { machine, drain, localStorage } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-cached",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: "0",
    },
    overrideStubs: {
      T: {
        findSyncFileId: async () => { findCalls.push(1); return { fileId: null, status: 200 }; },
        uploadSyncFile: async () => ({ ok: true, status: 200, etag: '"e1"' }),
      },
    },
  });
  const origGet = localStorage.getItem;
  localStorage.getItem = (k) => {
    if (k.startsWith("bible-drive-cache-")) {
      throw new Error("SecurityError");
    }
    return origGet(k);
  };
  machine.enable();
  await drain(8);
  assert.equal(machine.getState(), "IDLE", "loadCache throw → slow path → IDLE");
  assert.equal(findCalls.length, 1, "캐시 무시하고 findSyncFileId 호출 (slow path)");
});

test("37. _clearCache의 removeItem throw해도 disable() 정상 진행", async () => {
  const { machine, drain, localStorage } = loadMachine({
    initialRefreshToken: "rt-x",
    findFileId: null,
    uploadResult: { ok: true, status: 200, etag: '"e1"' },
  });
  machine.enable();
  await drain(5);
  assert.equal(machine.getState(), "IDLE", "사전 조건: IDLE");
  const origRemove = localStorage.removeItem;
  localStorage.removeItem = (k) => {
    if (k.startsWith("bible-drive-cache-")) {
      throw new Error("storage disabled");
    }
    return origRemove(k);
  };
  // _clearCache가 throw를 흘리면 dispatch가 실행되지 않고 state도 안 바뀜.
  machine.disable();
  assert.equal(machine.getState(), "DISABLED", "removeItem 실패해도 DISABLED 정착");
});

// ── Group 12: 세션 종료 시 캐시 무효화 (계정 전환 보호) ─────────────────────
// 토큰 자체가 폐기되는 NEEDS_CONSENT 진입점에서 캐시도 함께 비운다. Drive
// appDataFolder는 사용자별 격리되므로 데이터 누출은 없지만, 다른 계정으로
// 재로그인 시 stale fileId로 인한 404 round trip 1회를 절약.

test("38. silent refresh invalid_grant → 캐시도 함께 클리어", async () => {
  const { machine, drain, localStorage, stubs } = loadMachine({
    initialRefreshToken: "rt-expired",
    refreshResult: { ok: false, status: 400, error: "invalid_grant" },
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-prev-user",
      [CACHE_ETAG_KEY]: '"e-prev"',
      [CACHE_SYNCED_HASH_KEY]: "5",
    },
  });
  machine.enable();
  await drain(3);
  assert.equal(machine.getState(), "NEEDS_CONSENT");
  assert.equal(stubs.refreshStore._calls.clear, 1, "refresh token IDB clear");
  assert.equal(localStorage.getItem(CACHE_FILE_ID_KEY), null, "fileId 캐시 클리어");
  assert.equal(localStorage.getItem(CACHE_ETAG_KEY), null, "etag 캐시 클리어");
  assert.equal(localStorage.getItem(CACHE_SYNCED_HASH_KEY), null, "지문 캐시 클리어");
});

// ── Group 13: requestSync 폴 throttle ────────────────────────────────────────
// visibilitychange 트리거 폴이 1.1s 다운로드 round-trip을 4번 연속 쓰는 패턴이
// 디버그 로그에서 관찰됐다(+103/+105/+108/+110s). throttleMs 옵션으로 마지막
// 사이클 종료 후 N ms 이내 폴은 silent drop. 사용자 액션(scheduleUpload 후
// 업로드, pull-to-refresh)은 throttle 미지정 → 항상 진행.

test("40. requestSync({throttleMs}) — 첫 호출은 _lastSyncEndAt=0이라 throttle 미적용", async () => {
  const downloadCalls = [];
  const { machine, drain } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-cached",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: "0",
    },
    overrideStubs: {
      T: {
        downloadSyncFile: async () => { downloadCalls.push(1); return { doc: null, etag: null, status: 304 }; },
      },
    },
  });
  machine.enable();
  await drain(8);
  // 1차 사이클 완료. 직후의 throttled 요청은 _lastSyncEndAt이 방금 채워졌으므로
  // throttle window 안 → drop.
  machine.requestSync({ throttleMs: 30_000 });
  await drain(2);
  assert.equal(downloadCalls.length, 1, "throttle window 안의 두 번째 폴은 drop");
});

test("41. requestSync({throttleMs}) — 마지막 사이클 종료 후 throttle window 안이면 drop", async () => {
  const downloadCalls = [];
  const log = [];
  const { machine, drain, stubs } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-cached",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: "0",
    },
    overrideStubs: {
      T: {
        downloadSyncFile: async () => { downloadCalls.push(1); return { doc: null, etag: null, status: 304 }; },
      },
    },
  });
  stubs.L.log = (e) => log.push(e);
  machine.enable();
  await drain(8);
  // 첫 사이클 끝 → 즉시 두 번째 폴 시도 (window 안)
  machine.requestSync({ throttleMs: 30_000 });
  machine.requestSync({ throttleMs: 30_000 });
  machine.requestSync({ throttleMs: 30_000 });
  await drain(2);
  assert.equal(downloadCalls.length, 1, "초기 사이클 1회만, 후속 폴 3건 모두 drop");
  const throttled = log.filter((e) => e.event === "SYNC_THROTTLED");
  assert.equal(throttled.length, 3, "drop된 폴 3건 모두 SYNC_THROTTLED 로그");
});

test("42. requestSync() (throttle 미지정) — 사용자 액션은 window 안에서도 항상 진행", async () => {
  const downloadCalls = [];
  const { machine, drain } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-cached",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: "0",
    },
    overrideStubs: {
      T: {
        downloadSyncFile: async () => { downloadCalls.push(1); return { doc: null, etag: null, status: 304 }; },
      },
    },
  });
  machine.enable();
  await drain(8);
  // 첫 사이클 끝 직후 → pull-to-refresh 모사 (throttleMs 없음)
  machine.requestSync();
  await drain(8);
  assert.equal(downloadCalls.length, 2, "사용자 액션은 throttle 영향 없이 진행");
});

test("43. requestSync({throttleMs}) — SYNCING 중 폴은 throttle 분기 전에 IDLE 검사로 drop", async () => {
  // throttle 로직에 도달하기 전에 _state !== IDLE 검사에서 끊긴다.
  // SYNC_THROTTLED 로그가 찍히지 않는 것으로 분기 순서를 확인.
  const log = [];
  let resolveDownload;
  const dlPromise = new Promise((r) => { resolveDownload = r; });
  const { machine, drain, stubs } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-cached",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: "0",
    },
    overrideStubs: {
      T: { downloadSyncFile: () => dlPromise },
    },
  });
  stubs.L.log = (e) => log.push(e);
  machine.enable();
  await drain(3);
  assert.equal(machine.getState(), "SYNCING", "다운로드 hold 중 SYNCING");
  machine.requestSync({ throttleMs: 30_000 });
  const throttled = log.filter((e) => e.event === "SYNC_THROTTLED");
  assert.equal(throttled.length, 0, "SYNCING 중 폴은 IDLE 검사에서 drop, throttle 진입 없음");
  resolveDownload({ doc: null, etag: null, status: 304 });
  await drain(5);
});

test("39. 401 + IDB 비어있음 → NEEDS_CONSENT + 캐시 클리어", async () => {
  // refresh token이 없는 상태에서 401 → _kickoff401Reauth는 silent refresh가
  // false를 반환받고 NEEDS_CONSENT 폴백 경로로 진입한다.
  const { machine, drain, localStorage } = loadMachine({
    initialRefreshToken: null,
    findFileId: "fid-prev",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-prev",
      [CACHE_ETAG_KEY]: '"e-prev"',
      [CACHE_SYNCED_HASH_KEY]: "5",
    },
    downloadResult: { doc: null, etag: null, status: 401 },
    exchangeResult: {
      ok: true, access_token: "at-x", refresh_token: "",
      expires_in: 3600, scope: "drive.appdata",
    },
  });
  // PKCE callback으로 token 주입 → IDLE → SYNCING → 401 → reauth 폴백
  await machine.acceptRedirectCode("c", "v");
  await drain(8);
  assert.equal(machine.getState(), "NEEDS_CONSENT");
  assert.equal(localStorage.getItem(CACHE_FILE_ID_KEY), null, "401 reauth no-token 폴백에서 캐시 클리어");
});

// ── Group 14: 사이클 도중 로그아웃 — 대기 뒤에는 Drive · 로컬을 건드리지 않는다 ──
// signOut()(→ disable → DISABLE)이 _syncCycle의 네트워크 대기 중에 오면, 대기 뒤의 업로드가
// 로그아웃 뒤에 더한 편집까지 담아 `_token`이 비워진 채(Bearer null)로 나갔다 — 실제 Drive는 401
// 로 거절하지만 e2e의 가짜 Drive는 받아 test_sign_out_clears_sync가 가끔 실패했다(known-issues §11).
// 대기마다 상태가 아직 SYNCING 인지 본다(_leftSyncing): 업로드 · 원격 자료 쓰기 · 캐시 다시 채우기 없음.
// 멈추는 자리 여섯(find_file · upload_new · download · upload_update · upload_upgrade · upload_merged)과
// catch(exception)를 하나씩 덮는다 — 대기 뒤 확인을 하나라도 빼면 그 자리의 테스트가 실패한다.

test("44. 파일 찾기 대기 중 disable() → 그 뒤 업로드하지 않는다", async () => {
  let resolveFind;
  const findPromise = new Promise((r) => { resolveFind = r; });
  const uploads = [];
  const { machine, drain, logEntries } = loadMachine({
    initialRefreshToken: "rt-x",
    overrideStubs: {
      T: {
        findSyncFileId: () => findPromise,
        uploadSyncFile: async (token) => { uploads.push(token); return { ok: true, status: 200, etag: '"e1"' }; },
      },
    },
  });
  machine.enable();
  await drain(3);
  assert.equal(machine.getState(), "SYNCING", "파일 찾기 hold 중 SYNCING");
  machine.disable();
  assert.equal(machine.getState(), "DISABLED");
  resolveFind({ fileId: null, status: 200 });   // Drive에 파일이 아직 없다 — 옛 코드는 여기서 새 파일을 올렸다(token null)
  await drain(5);
  assert.deepEqual(uploads, [], "로그아웃 뒤 업로드 없음");
  assert.equal(machine.getState(), "DISABLED");
  assert.ok(logEntries.some((e) => e.event === "SYNC_ABORTED" && e.at === "find_file"), "SYNC_ABORTED(find_file) 로그");
});

test("45. 내려받기 대기 중 disable() → 원격 자료를 로컬에 쓰지 않고 캐시도 다시 채우지 않는다", async () => {
  let resolveDownload;
  const dlPromise = new Promise((r) => { resolveDownload = r; });
  const saved = [];
  const remoteDoc = { ...localDoc("remote"), schemaVersion: 2, deviceId: "remote" };
  const { machine, drain, localStorage } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-cached",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: "0",
    },
    overrideStubs: {
      T: { downloadSyncFile: () => dlPromise },
      V2: { saveLocal: (doc) => { saved.push(doc); return "saved"; } },
    },
  });
  machine.enable();
  await drain(3);
  assert.equal(machine.getState(), "SYNCING", "내려받기 hold 중 SYNCING");
  machine.disable();   // 캐시를 비운다(테스트 32)
  resolveDownload({ doc: remoteDoc, etag: '"e-remote"', status: 200 });
  await drain(5);
  assert.equal(saved.length, 0, "로그아웃 뒤 원격 자료를 로컬에 쓰지 않음");
  assert.equal(localStorage.getItem(CACHE_FILE_ID_KEY), null, "fileId 캐시가 다시 차지 않음");
  assert.equal(localStorage.getItem(CACHE_ETAG_KEY), null, "etag 캐시가 다시 차지 않음");
  assert.equal(machine.getState(), "DISABLED");
});

test("46. 올리기 대기 중 disable() → 업로드가 끝나도 캐시를 다시 채우지 않는다", async () => {
  // 업로드는 이미 나갔다(로그아웃 전에 만든 본문 · 그때의 토큰) — 막을 수 있는 것은 그 뒤의 캐시 쓰기다.
  let resolveUpload;
  const upPromise = new Promise((r) => { resolveUpload = r; });
  let uploadCalls = 0;
  const { machine, drain, localStorage } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-cached",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: "0",
    },
    downloadResult: { doc: null, etag: null, status: 304 },
    overrideStubs: {
      T: { uploadSyncFile: () => { uploadCalls++; return upPromise; } },
      V2: { maxU: () => 5 },   // 로컬이 마지막 동기화(0) 뒤에 바뀌었다 → 304 + 올리기만
    },
  });
  machine.enable();
  await drain(4);
  assert.equal(uploadCalls, 1, "304 뒤 올리기 hold");
  assert.equal(machine.getState(), "SYNCING");
  machine.disable();
  resolveUpload({ ok: true, status: 200, etag: '"e-new"' });
  await drain(5);
  assert.equal(machine.getState(), "DISABLED");
  assert.equal(localStorage.getItem(CACHE_FILE_ID_KEY), null, "fileId 캐시가 다시 차지 않음");
  assert.equal(localStorage.getItem(CACHE_ETAG_KEY), null, "etag 캐시가 다시 차지 않음");
  assert.equal(localStorage.getItem(CACHE_SYNCED_HASH_KEY), null, "지문 캐시가 다시 차지 않음");
});

test("47. 새 파일 올리기 대기 중 disable() → 끝난 업로드로 SYNC_DONE을 내지 않는다", async () => {
  let resolveUpload;
  const upPromise = new Promise((r) => { resolveUpload = r; });
  let uploadCalls = 0;
  const { machine, drain, logEntries } = loadMachine({
    initialRefreshToken: "rt-x",
    findFileId: null,   // Drive에 파일이 없다 → 새 파일 올리기
    overrideStubs: {
      T: { uploadSyncFile: () => { uploadCalls++; return upPromise; } },
    },
  });
  machine.enable();
  await drain(4);
  assert.equal(uploadCalls, 1, "새 파일 올리기 hold");
  assert.equal(machine.getState(), "SYNCING");
  machine.disable();
  const mark = logEntries.length;
  resolveUpload({ ok: true, status: 200, etag: '"e1"' });
  await drain(5);
  const after = logEntries.slice(mark);
  assert.ok(after.some((e) => e.event === "SYNC_ABORTED" && e.at === "upload_new"), "SYNC_ABORTED(upload_new) 로그");
  assert.ok(!after.some((e) => e.kind === "ACTION" && e.event === "SYNC_DONE"), "로그아웃 뒤 SYNC_DONE 없음");
  assert.equal(machine.getState(), "DISABLED");
});

test("48. v1 문서 올리기 대기 중 disable() → 업로드가 끝나도 캐시를 다시 채우지 않는다", async () => {
  let resolveUpload;
  const upPromise = new Promise((r) => { resolveUpload = r; });
  let uploadCalls = 0;
  const { machine, drain, localStorage } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-cached",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: "0",
    },
    downloadResult: { doc: { schemaVersion: 1, bookmarks: [] }, etag: '"e-v1"', status: 200 },
    overrideStubs: {
      T: { uploadSyncFile: () => { uploadCalls++; return upPromise; } },
      V2: { validateRemote: () => false },   // 원격이 옛 v1 문서 → v2로 올린다
    },
  });
  machine.enable();
  await drain(4);
  assert.equal(uploadCalls, 1, "v1 → v2 올리기 hold");
  assert.equal(machine.getState(), "SYNCING");
  machine.disable();
  resolveUpload({ ok: true, status: 200, etag: '"e-new"' });
  await drain(5);
  assert.equal(machine.getState(), "DISABLED");
  assert.equal(localStorage.getItem(CACHE_FILE_ID_KEY), null, "fileId 캐시가 다시 차지 않음");
  assert.equal(localStorage.getItem(CACHE_ETAG_KEY), null, "etag 캐시가 다시 차지 않음");
  assert.equal(localStorage.getItem(CACHE_SYNCED_HASH_KEY), null, "지문 캐시가 다시 차지 않음");
});

test("49. 합친 뒤 올리기 대기 중 disable() → 업로드가 끝나도 캐시를 다시 채우지 않는다", async () => {
  let resolveUpload;
  const upPromise = new Promise((r) => { resolveUpload = r; });
  let uploadCalls = 0;
  const remoteDoc = { ...localDoc("remote"), schemaVersion: 2, deviceId: "remote" };
  const { machine, drain, localStorage } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-cached",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: "0",
    },
    downloadResult: { doc: remoteDoc, etag: '"e-remote"', status: 200 },
    overrideStubs: {
      T: { uploadSyncFile: () => { uploadCalls++; return upPromise; } },
      // 로컬(합친 결과)이 원격보다 새롭다 → 합친 뒤 올린다
      V2: { maxU: (doc) => (doc && doc.deviceId === "remote" ? 0 : 5) },
    },
  });
  machine.enable();
  await drain(4);
  assert.equal(uploadCalls, 1, "합친 뒤 올리기 hold");
  assert.equal(machine.getState(), "SYNCING");
  machine.disable();
  resolveUpload({ ok: true, status: 200, etag: '"e-new"' });
  await drain(5);
  assert.equal(machine.getState(), "DISABLED");
  assert.equal(localStorage.getItem(CACHE_FILE_ID_KEY), null, "fileId 캐시가 다시 차지 않음");
  assert.equal(localStorage.getItem(CACHE_ETAG_KEY), null, "etag 캐시가 다시 차지 않음");
  assert.equal(localStorage.getItem(CACHE_SYNCED_HASH_KEY), null, "지문 캐시가 다시 차지 않음");
});

test("50. 대기 중 disable() 뒤 그 대기가 예외로 끝나면 — 사유는 SYNC_EXCEPTION으로 남기되 SYNC_FAIL은 내지 않는다", async () => {
  // 지금의 transport.js는 예외를 던지지 않고 status 0을 돌려준다 — 그 계약이 바뀌어도 멈춘 사이클은 조용해야 한다.
  let rejectDownload;
  const dlPromise = new Promise((_, rej) => { rejectDownload = rej; });
  const { machine, drain, logEntries } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-cached",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: "0",
    },
    overrideStubs: { T: { downloadSyncFile: () => dlPromise } },
  });
  machine.enable();
  await drain(3);
  assert.equal(machine.getState(), "SYNCING", "내려받기 hold 중 SYNCING");
  machine.disable();
  const mark = logEntries.length;
  rejectDownload(new Error("network down"));
  await drain(5);
  const after = logEntries.slice(mark);
  assert.ok(after.some((e) => e.event === "SYNC_EXCEPTION" && e.reason === "network down"), "사유는 진단에 남는다");
  assert.ok(after.some((e) => e.event === "SYNC_ABORTED" && e.at === "exception"), "SYNC_ABORTED(exception) 로그");
  assert.ok(!after.some((e) => e.kind === "ACTION" && e.event === "SYNC_FAIL"), "멈춘 사이클은 SYNC_FAIL을 내지 않는다");
  assert.equal(machine.getState(), "DISABLED");
});

// ── Group 15: 실패를 성공으로 치지 않는다 · 「파일도 삭제」 ─────────────────────
// 머지 전 /code-review(2026-10-17) 1 · 3 · 4번. 파일 찾기는 「없음」(2xx · fileId null)과 「실패」를 가르고,
// 실패한 찾기 · 내려받기 · v1 올리기는 SYNC_FAIL(백오프)로 간다 — 「파일 없음」 · 「원격 없음」 · 「동기화됨」으로
// 읽으면 sync.json이 둘이 되거나 재시도 없이 끝났다. 「파일도 삭제」는 동기화를 먼저 멈추고, 진행 중 사이클이
// 이미 보낸 요청이 끝난 뒤에 찾아 지운다(그전엔 지운 뒤 도착한 새 파일 올리기가 파일을 되살렸다).

test("51. 파일 찾기가 실패(503)하면 새 파일을 올리지 않는다 — SYNC_FAIL로 다시 시도", async () => {
  let uploadCalls = 0;
  const { machine, drain, logEntries } = loadMachine({
    initialRefreshToken: "rt-x",
    useRealTimers: false,
    overrideStubs: {
      T: {
        findSyncFileId: async () => ({ fileId: null, status: 503 }),
        uploadSyncFile: async () => { uploadCalls++; return { ok: true, status: 200, etag: '"e1"' }; },
      },
    },
  });
  machine.enable();
  await drain(6);
  assert.equal(uploadCalls, 0, "실패한 찾기를 「파일 없음」으로 읽어 새 파일을 올리지 않음");
  assert.ok(logEntries.some((e) => e.kind === "ACTION" && e.event === "SYNC_FAIL"), "SYNC_FAIL");
  assert.ok(logEntries.some((e) => e.event === "RETRY_SCHEDULED"), "백오프 재시도 예약");
  assert.equal(machine.getState(), "IDLE", "백오프 대기");
});

test("52. 파일 찾기 401 → 새 파일을 올리지 않고 곧장 재인증", async () => {
  let uploadCalls = 0;
  const { machine, drain, logEntries } = loadMachine({
    initialRefreshToken: "rt-x",
    useRealTimers: false,
    overrideStubs: {
      T: {
        findSyncFileId: async () => ({ fileId: null, status: 401 }),
        uploadSyncFile: async () => { uploadCalls++; return { ok: false, status: 401, etag: null }; },
      },
    },
  });
  machine.enable();
  await drain(8);
  assert.equal(uploadCalls, 0, "401을 「파일 없음」으로 읽어 새 파일 올리기를 보내지 않음");
  assert.ok(logEntries.some((e) => e.event === "REAUTH"), "401 재인증 경로");
});

test("53. 내려받기 403 → SYNC_DONE이 아니라 SYNC_FAIL — 백오프로 다시 시도, redirect 시도 횟수는 그대로", async () => {
  const { machine, drain, logEntries, localStorage } = loadMachine({
    initialRefreshToken: "rt-x",
    useRealTimers: false,
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-cached",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: "0",
      [REDIRECT_ATTEMPTS_KEY]: "2",
    },
    downloadResult: { doc: null, etag: null, status: 403 },
  });
  machine.enable();
  await drain(6);
  assert.ok(!logEntries.some((e) => e.kind === "ACTION" && e.event === "SYNC_DONE"), "SYNC_DONE 없음");
  assert.ok(logEntries.some((e) => e.kind === "ACTION" && e.event === "SYNC_FAIL"), "SYNC_FAIL");
  assert.ok(logEntries.some((e) => e.event === "RETRY_SCHEDULED"), "백오프 재시도 예약");
  assert.equal(localStorage.getItem(REDIRECT_ATTEMPTS_KEY), "2", "성공이 아니므로 redirect 시도 횟수를 0으로 돌리지 않음");
});

test("54. v1 문서 올리기가 실패(503)하면 캐시를 「동기화됨」으로 쓰지 않고 SYNC_FAIL", async () => {
  const { machine, drain, logEntries, localStorage } = loadMachine({
    initialRefreshToken: "rt-x",
    useRealTimers: false,
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-cached",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: "0",
    },
    downloadResult: { doc: { schemaVersion: 1, bookmarks: [] }, etag: '"e-v1"', status: 200 },
    uploadResult: { ok: false, status: 503, etag: null },
    overrideStubs: {
      V2: { validateRemote: () => false, maxU: () => 7 },   // 원격이 옛 v1 · 로컬 maxU 7
    },
  });
  machine.enable();
  await drain(6);
  assert.equal(localStorage.getItem(CACHE_SYNCED_HASH_KEY), "0", "지문을 바꾸지 않음 — 다음 사이클이 다시 올린다");
  assert.ok(!logEntries.some((e) => e.kind === "ACTION" && e.event === "SYNC_DONE"), "SYNC_DONE 없음");
  assert.ok(logEntries.some((e) => e.kind === "ACTION" && e.event === "SYNC_FAIL"), "SYNC_FAIL");
});

test("55. deleteRemoteFile — 진행 중 사이클의 새 파일 올리기가 끝난 뒤에 찾아 지운다 · 토큰은 곧바로 내려놓고 지운 뒤 폐기한다", async () => {
  let resolveUpload;
  const upPromise = new Promise((r) => { resolveUpload = r; });
  let created = false;
  const finds = [];
  const deletes = [];
  const revoked = [];
  const { machine, drain } = loadMachine({
    initialRefreshToken: "rt-x",
    overrideStubs: {
      T: {
        findSyncFileId: async () => {
          finds.push(created);
          return created ? { fileId: "fid-new", fileIds: ["fid-new"], status: 200 } : { fileId: null, fileIds: [], status: 200 };
        },
        uploadSyncFile: () => upPromise.then((r) => { created = true; return r; }),
        deleteSyncFile: async (token, fileId) => { deletes.push({ token, fileId }); return { ok: true, status: 204 }; },
        revokeToken: (token) => { revoked.push(token); },
      },
    },
  });
  machine.enable();
  await drain(4);
  assert.equal(machine.getState(), "SYNCING", "새 파일 올리기 hold");
  const token = machine.getToken();
  const done = machine.deleteRemoteFile();
  assert.equal(machine.getState(), "DISABLED", "지우기 전에 동기화를 멈춘다");
  assert.equal(machine.isAuthenticated(), false, "토큰을 곧바로 내려놓는다 — 설정은 「연결」");
  await drain(3);
  assert.deepEqual(finds, [false], "사이클의 찾기만 — 지우기의 찾기는 올리기가 끝나기를 기다린다");
  resolveUpload({ ok: true, status: 200, etag: '"e1"', fileId: "fid-new" });
  assert.equal(await done, true, "지웠다");
  assert.deepEqual(finds, [false, true], "지우기의 찾기는 만들어진 파일을 본다");
  assert.deepEqual(deletes, [{ token, fileId: "fid-new" }], "그 파일을 한 번만 지운다(목록 · 만든 id가 겹친다)");
  assert.deepEqual(revoked, [token], "지운 뒤 그 토큰을 폐기한다");
});

test("56. deleteRemoteFile — 파일 찾기가 실패하면 false · 지우기를 보내지 않는다, 연결되어 있지 않으면 null(요청 없음)", async () => {
  let failFind = false;
  let finds = 0;
  const deletes = [];
  const { machine, drain, logEntries } = loadMachine({
    initialRefreshToken: "rt-x",
    overrideStubs: {
      T: {
        findSyncFileId: async () => {
          finds++;
          return failFind ? { fileId: null, fileIds: [], status: 503 } : { fileId: "fid-1", fileIds: ["fid-1"], status: 200 };
        },
        deleteSyncFile: async (_t, fileId) => { deletes.push(fileId); return { ok: true, status: 204 }; },
      },
    },
  });
  machine.enable();
  await drain(6);
  assert.equal(machine.getState(), "IDLE", "첫 사이클 끝");
  failFind = true;
  assert.equal(await machine.deleteRemoteFile(), false, "찾기 실패 — 지웠는지 알 수 없다");
  assert.deepEqual(deletes, [], "지우기를 보내지 않음");
  assert.ok(logEntries.some((e) => e.kind === "ERROR" && e.event === "DELETE_UNCONFIRMED" && e.reason === "lookup_http_503"),
    "진단의 오류 칸에 남는다");
  assert.equal(machine.getState(), "DISABLED");
  failFind = false;   // 찾기가 된다 해도 —
  const before = finds;
  assert.equal(await machine.deleteRemoteFile(), null, "토큰이 없으면 할 일이 없다(실패가 아니다)");
  assert.equal(finds, before, "토큰 없이 요청을 보내지 않는다(Bearer null)");
});

test("57. 「파일도 삭제」는 시작하자마자 설정을 다시 그린다 · 이어지는 signOut의 disable()도 다시 그린다(Copilot 1회차)", async () => {
  // 지우는 동안 토큰을 쥐고 있던 때는 그사이 연 설정이 「해제」(연결됨)를 그렸다. 이제 토큰을 곧바로 내려놓고
  // 다시 그리고, 이미 DISABLED인 뒤의 disable()도 다시 그린다(DISABLE은 상태와 상관없이 _stopSync 하나로 간다).
  let rebuilds = 0;
  const { machine, drain, ctx } = loadMachine({ initialRefreshToken: "rt-x", findFileId: "fid-1" });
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

test("64. 「파일도 삭제」는 목록의 모든 sync.json과 캐시된 파일을 지운다", async () => {
  const deletes = [];
  const { machine, drain } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-C",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: "0",
    },
    downloadResult: { doc: null, etag: null, status: 304 },
    overrideStubs: {
      T: {
        findSyncFileId: async () => ({ fileId: "fid-A", fileIds: ["fid-A", "fid-B"], status: 200 }),
        deleteSyncFile: async (_t, fileId) => { deletes.push(fileId); return { ok: true, status: 204 }; },
      },
    },
  });
  machine.enable();
  await drain(6);
  assert.equal(await machine.deleteRemoteFile(), true);
  assert.deepEqual([...deletes].sort(), ["fid-A", "fid-B", "fid-C"], "두 기기가 만든 둘과 캐시된 하나");
});

test("65. 「파일도 삭제」 — 지우기가 404면 이미 없어진 것이라 true", async () => {
  const { machine, drain } = loadMachine({
    initialRefreshToken: "rt-x",
    findFileId: "fid-1",
    overrideStubs: { T: { deleteSyncFile: async () => ({ ok: false, status: 404 }) } },
  });
  machine.enable();
  await drain(6);
  assert.equal(await machine.deleteRemoteFile(), true);
});

test("66. 「파일도 삭제」 — 401이면 넘겨받은 refresh token으로 한 번 갱신해 다시 시도한다", async () => {
  const findTokens = [];
  const refreshes = [];
  const revoked = [];
  let deleting = false;
  const { machine, drain } = loadMachine({
    initialRefreshToken: "rt-x",
    overrideStubs: {
      T: {
        refreshAccessToken: async (rt) => {
          refreshes.push(rt);
          return { ok: true, access_token: deleting ? "fresh" : "boot", refresh_token: null, expires_in: 3600 };
        },
        findSyncFileId: async (token) => {
          if (deleting) findTokens.push(token);
          if (deleting && token !== "fresh") return { fileId: null, fileIds: [], status: 401 };   // 만료된 토큰
          return { fileId: "fid-1", fileIds: ["fid-1"], status: 200 };
        },
        revokeToken: (token) => { revoked.push(token); },
      },
    },
  });
  machine.enable();
  await drain(6);
  assert.equal(machine.getToken(), "boot");
  deleting = true;   // 그 뒤 한 시간쯤 사이클이 없어 액세스 토큰이 만료됐다
  assert.equal(await machine.deleteRemoteFile({ refreshToken: "rt-mem" }), true, "갱신한 토큰으로 지웠다");
  assert.deepEqual(findTokens, ["boot", "fresh"], "401 뒤 갱신한 토큰으로 다시 찾는다");
  assert.deepEqual(refreshes.slice(1), ["rt-mem"], "넘겨받은 refresh token으로 한 번만");
  assert.deepEqual(revoked, ["boot", "fresh"], "만료된 토큰과 갱신한 토큰 모두 폐기");
});

/** 새 파일 올리기를 쥐고 있는 기계 — 「파일도 삭제」의 기다림 상한을 가짜 타이머로 본다. */
function heldCreateMachine() {
  let resolveUpload;
  const upPromise = new Promise((r) => { resolveUpload = r; });
  let created = false;
  const deletes = [];
  const loaded = loadMachine({
    initialRefreshToken: "rt-x",
    useRealTimers: false,
    overrideStubs: {
      T: {
        findSyncFileId: async () => (created
          ? { fileId: "fid-late", fileIds: ["fid-late"], status: 200 }
          : { fileId: null, fileIds: [], status: 200 }),
        uploadSyncFile: () => upPromise.then((r) => { created = true; return r; }),
        deleteSyncFile: async (_t, fileId) => { deletes.push(fileId); return { ok: true, status: 204 }; },
      },
    },
  });
  return { ...loaded, deletes, land: () => resolveUpload({ ok: true, status: 200, etag: '"e1"' }) };
}

test("67a. 「파일도 삭제」 — 진행 중 요청이 기다림 상한을 두 번 넘기면 false(안내가 남는다) · 로그아웃을 붙잡지 않는다", async () => {
  const { machine, drain, fireAllTimers, logEntries } = heldCreateMachine();
  machine.enable();
  await drain(4);
  assert.equal(machine.getState(), "SYNCING", "새 파일 올리기가 멈춰 있다");
  const done = machine.deleteRemoteFile();
  await drain(3);
  fireAllTimers();   // 첫 기다림(10초) 끝 — 찾아 보니 아직 없다
  await drain(3);
  fireAllTimers();   // 두 번째 기다림도 끝 — 그 요청이 뒤늦게 파일을 만들 수 있다
  assert.equal(await done, false, "지웠다고 말할 수 없다");
  assert.ok(logEntries.some((e) => e.event === "DELETE_UNCONFIRMED" && e.reason === "cycle_still_running"));
});

test("67b. 「파일도 삭제」 — 두 번째 기다림 안에 그 요청이 도착하면 다시 찾아 지운다", async () => {
  const { machine, drain, fireAllTimers, deletes, land } = heldCreateMachine();
  machine.enable();
  await drain(4);
  const done = machine.deleteRemoteFile();
  await drain(3);
  fireAllTimers();   // 첫 기다림 끝 — 아직 없다
  await drain(3);
  land();            // 늦게 도착한 새 파일 만들기
  assert.equal(await done, true, "다시 찾아 지웠다");
  assert.deepEqual(deletes, ["fid-late"]);
});

test("68. 「파일도 삭제」 — 지우는 사이 도착한 새 파일 만들기는, 목록이 아직 보여 주지 않아도 그 응답의 id로 지운다", async () => {
  // 지우기가 캐시를 비운 뒤에 도착한 만들기라 캐시에는 없다 — 멈춘 사이클은 캐시를 쓰지 않는다.
  let resolveUpload;
  const upPromise = new Promise((r) => { resolveUpload = r; });
  const deletes = [];
  const { machine, drain } = loadMachine({
    initialRefreshToken: "rt-x",
    overrideStubs: {
      T: {
        findSyncFileId: async () => ({ fileId: null, fileIds: [], status: 200 }),   // 목록은 늘 비어 있다(늦다)
        uploadSyncFile: () => upPromise,
        deleteSyncFile: async (_t, fileId) => { deletes.push(fileId); return { ok: true, status: 204 }; },
      },
    },
  });
  machine.enable();
  await drain(4);
  assert.equal(machine.getState(), "SYNCING", "새 파일 만들기 hold");
  const done = machine.deleteRemoteFile();
  await drain(3);
  resolveUpload({ ok: true, status: 200, etag: '"e1"', fileId: "fid-created" });
  assert.equal(await done, true);
  assert.deepEqual(deletes, ["fid-created"], "목록에 없어도 만든 id를 지운다");
});

// ── Group 16: 사이클 도중의 로컬 편집 — 덮지 않고, 버리지 않는다 ─────────────
// 머지 전 /code-review(2026-10-17, 사용자 실행) 1 · 7번. 사이클은 시작할 때 읽은 로컬 사본으로 병합한 뒤
// `_applyMergedDoc`가 로컬 문서 전체를 덮어써, 파일 찾기 · 내려받기를 기다리는 동안 저장한 북마크 · 설정 ·
// 읽던 위치가 사라졌다. 304 갈래도 그 사본의 maxU로 「변경 없음」을 판정했고, 도는 동안 들어온 사용자 요청
// (scheduleUpload → requestSync)은 버려져 다시 돌지 않았다. 이제 기다린 뒤에 로컬을 읽고, 사용자 요청은
// 사이클이 SYNC_DONE으로 끝나면 한 번 더 돈다(폴은 쌓지 않는다).

/** 하네스 기본 문서 형식에 꼬리표 · maxU 표지를 단 로컬 문서. */
function localDoc(tag, u = 0) {
  return {
    tag, u,
    bookmarks: { items: {}, tombstones: {} },
    settings: {
      fontSize: { v: null, _u: 0 }, colorScheme: { v: null, _u: 0 },
      theme: { v: null, _u: 0 }, bookOrder: { v: null, _u: 0 },
      startupBehavior: { v: null, _u: 0 },
    },
    lastRead: { v: null, _u: 0 },
  };
}

test("58. 내려받기 대기 중 저장한 편집이 병합에 들어간다 — 사이클 시작 때의 사본으로 덮지 않는다", async () => {
  let resolveDownload;
  const dlPromise = new Promise((r) => { resolveDownload = r; });
  let current = localDoc("before");
  const mergeInputs = [];
  const { machine, drain } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-cached",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: "0",
    },
    overrideStubs: {
      T: { downloadSyncFile: () => dlPromise },
      V2: {
        loadLocal: () => current,
        saveLocal: (doc) => { current = doc; return "saved"; },
        mergeDocs: (local) => { mergeInputs.push(local.tag); return local; },
      },
    },
  });
  machine.enable();
  await drain(3);
  assert.equal(machine.getState(), "SYNCING", "내려받기 hold 중 SYNCING");
  current = localDoc("added-during-download");   // 그사이 북마크를 저장했다
  resolveDownload({ doc: { ...localDoc("remote"), schemaVersion: 2, deviceId: "remote" }, etag: '"e-remote"', status: 200 });
  await drain(5);
  assert.deepEqual(mergeInputs, ["added-during-download"], "병합은 기다린 뒤의 로컬로");
  assert.equal(current.tag, "added-during-download", "저장한 편집이 남는다");
});

test("59. 304 — 내려받기 대기 중 편집이 있으면 올린다", async () => {
  let resolveDownload;
  const dlPromise = new Promise((r) => { resolveDownload = r; });
  let current = localDoc("v0", 0);
  let uploads = 0;
  const { machine, drain } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-cached",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: "0",
    },
    overrideStubs: {
      T: {
        downloadSyncFile: () => dlPromise,
        uploadSyncFile: async () => { uploads++; return { ok: true, status: 200, etag: '"e-new"' }; },
      },
      V2: { loadLocal: () => current, maxU: (doc) => doc.u ?? 0, buildSyncPayload: () => current },
    },
  });
  machine.enable();
  await drain(3);
  assert.equal(machine.getState(), "SYNCING");
  current = localDoc("v1", 5);   // 내려받기를 기다리는 동안 편집
  resolveDownload({ doc: null, etag: null, status: 304 });
  await drain(5);
  assert.equal(uploads, 1, "304 여도 기다린 뒤의 로컬이 캐시보다 새로우면 올린다");
});

test("60. 사이클 도중의 사용자 요청(requestSync)은 버리지 않고 끝난 뒤 한 번 더 돈다", async () => {
  let downloads = 0;
  let resolveFirst;
  const { machine, drain } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-cached",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: "0",
    },
    overrideStubs: {
      T: {
        downloadSyncFile: () => {
          downloads++;
          if (downloads === 1) return new Promise((r) => { resolveFirst = r; });
          return Promise.resolve({ doc: null, etag: null, status: 304 });
        },
      },
    },
  });
  machine.enable();
  await drain(3);
  assert.equal(machine.getState(), "SYNCING");
  machine.requestSync();   // scheduleUpload의 300ms 뒤 — 도는 중이라 예전엔 버려졌다
  resolveFirst({ doc: null, etag: null, status: 304 });
  await drain(8);
  assert.equal(downloads, 2, "한 번 더 돈다");
  assert.equal(machine.getState(), "IDLE");
});

test("61. 사이클 도중의 폴(requestSync({throttleMs}))은 쌓지 않는다 — 도는 사이클이 그 폴이다", async () => {
  let downloads = 0;
  let resolveFirst;
  const { machine, drain } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-cached",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: "0",
    },
    overrideStubs: {
      T: {
        downloadSyncFile: () => {
          downloads++;
          if (downloads === 1) return new Promise((r) => { resolveFirst = r; });
          return Promise.resolve({ doc: null, etag: null, status: 304 });
        },
      },
    },
  });
  machine.enable();
  await drain(3);
  machine.requestSync({ throttleMs: 30_000 });
  resolveFirst({ doc: null, etag: null, status: 304 });
  await drain(8);
  assert.equal(downloads, 1, "폴은 다시 돌지 않는다");
});

// ── Group 17: 다시 시도가 끝난 뒤 — 연결된 기기에서 동기화가 멈추지 않는다 ────
// 머지 전 /code-review(사용자 실행) 3번. HTTP 실패(429 · 403 rate limit · 5xx)가 다섯 번 넘게 이어지면 OFFLINE
// 으로 갔는데, OFFLINE은 `online` 이벤트로만 빠져나와 연결된 기기에서는 그 세션 내내 동기화가 멈췄다.
// 이제 HTTP 실패는 IDLE로 돌아가 다음 요청이 다시 돌고, 네트워크 실패로 OFFLINE이 된 뒤에도 기기가
// 온라인이면 다음 요청이 다시 시도한다(NET_RECOVERED).

/** 가짜 타이머로 백오프를 끝까지 돈다 — 첫 사이클 + 재시도 다섯 번. */
async function exhaustRetries(drain, fireAllTimers) {
  await drain(6);
  for (let i = 0; i < 6; i++) { fireAllTimers(); await drain(6); }
}

test("62. HTTP 실패(429)가 다섯 번 넘게 이어지면 OFFLINE이 아니라 IDLE — 다음 요청이 다시 돈다", async () => {
  let downloads = 0;
  const { machine, drain, fireAllTimers, logEntries } = loadMachine({
    initialRefreshToken: "rt-x",
    useRealTimers: false,
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-cached",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: "0",
    },
    overrideStubs: { T: { downloadSyncFile: async () => { downloads++; return { doc: null, etag: null, status: 429 }; } } },
  });
  machine.enable();
  await exhaustRetries(drain, fireAllTimers);
  assert.equal(machine.getState(), "IDLE", "OFFLINE에 갇히지 않는다");
  assert.ok(logEntries.some((e) => e.event === "RETRIES_EXHAUSTED"), "재시도를 다 썼다는 로그");
  const before = downloads;
  machine.requestSync();
  await drain(6);
  assert.equal(downloads, before + 1, "다음 요청이 다시 돈다");
});

test("63. 네트워크 실패(status 0)로 OFFLINE이 된 뒤에도 온라인이면 다음 요청이 다시 시도한다", async () => {
  let downloads = 0;
  const { machine, drain, fireAllTimers } = loadMachine({
    initialRefreshToken: "rt-x",
    useRealTimers: false,
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-cached",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: "0",
    },
    overrideStubs: { T: { downloadSyncFile: async () => { downloads++; return { doc: null, etag: null, status: 0 }; } } },
  });
  machine.enable();
  await exhaustRetries(drain, fireAllTimers);
  assert.equal(machine.getState(), "OFFLINE", "네트워크 실패는 OFFLINE");
  const before = downloads;
  machine.requestSync();   // 기기는 온라인이라 `online` 이벤트가 오지 않는다
  await drain(8);
  assert.equal(downloads, before + 1, "NET_RECOVERED로 다시 시도한다");
});

test("69. 사이클이 도는 사이 다시 SYNCING이 되면 두 번째 사이클을 띄우지 않는다 — 돌던 사이클이 마무리한다", async () => {
  // 같은 페이지에서 disable() 뒤 다시 켜지는 길은 실제로는 없다(켬 표지 "0"이 조용한 갱신을 물린다) — 표지를
  // 직접 "1"로 돌려 그 경우를 만든다. _startCycle의 검사가 없으면 사이클 둘이 겹쳐 돈다.
  let downloads = 0;
  let resolveFirst;
  const { machine, drain, localStorage } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-cached",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: "0",
    },
    overrideStubs: {
      T: {
        downloadSyncFile: () => {
          downloads++;
          if (downloads === 1) return new Promise((r) => { resolveFirst = r; });
          return Promise.resolve({ doc: null, etag: null, status: 304 });
        },
      },
    },
  });
  machine.enable();
  await drain(3);
  assert.equal(machine.getState(), "SYNCING", "첫 사이클이 내려받기에 멈춰 있다");
  machine.disable();
  localStorage.setItem(SYNC_ENABLED_KEY, "1");
  machine.enable();   // 조용한 갱신 → IDLE → SYNC_REQUEST → SYNCING
  await drain(6);
  assert.equal(machine.getState(), "SYNCING");
  assert.equal(downloads, 1, "두 번째 사이클을 띄우지 않았다");
  resolveFirst({ doc: null, etag: null, status: 304 });
  await drain(6);
  assert.equal(machine.getState(), "IDLE", "돌던 사이클이 다시 SYNCING이 된 상태를 마무리했다");
});


// ── Group 17: 옛 버전의 북마크 절 범위 — 병합 결과를 저장하기 전에 지금 표기로 옮긴다 ─────────────
// 옮기기는 수정 시각(_u)을 올리지 않는다(사용자 결정 2026-10-22, coding-pitfalls §38). 그래서 드라이브에 옛 표기가 남아
// 있으면, 같은 시각의 두 사본은 병합하면 한쪽이 남아(그때는 기기 id 순서, 지금은 드라이브의 사본) 옛 표기가 돌아왔다. 병합 결과를
// 저장하기 전에 옮긴다(bookmark-core.js migrateLegacyBookmarkDoc).

test("70. 병합 결과는 옛 버전의 절 범위를 옮긴 뒤 저장되고, 옛 키에도 그대로 쓰인다", async () => {
  const saved = [];
  const legacyApplied = [];
  const order = [];
  const { machine, drain, ctx } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-cached",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: "0",
    },
    overrideStubs: {
      T: {
        downloadSyncFile: async () => ({ doc: { ...localDoc("remote"), schemaVersion: 2, deviceId: "remote" }, etag: '"e-remote"', status: 200 }),
      },
      V2: {
        mergeDocs: () => {
          const merged = localDoc("merged");
          merged.bookmarks.items.a = { id: "a", type: "bookmark", verseSpec: "16aa", parentId: null, _order: 0, _u: 7 };
          return merged;
        },
        saveLocal: (doc) => { order.push("save"); saved.push(JSON.parse(JSON.stringify(doc))); return "saved"; },
        applyToLegacyKeys: (doc) => { legacyApplied.push(doc.bookmarks.items.a.verseSpec); },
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
  const { machine, drain } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-cached",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: "0",
    },
    overrideStubs: {
      T: {
        downloadSyncFile: async () => ({ doc: { ...localDoc("remote"), schemaVersion: 2, deviceId: "remote" }, etag: '"e-remote"', status: 200 }),
      },
      V2: { saveLocal: () => { saves++; return "saved"; } },
    },
  });
  machine.enable();
  await drain(8);
  assert.equal(saves, 1);
});

// ── Group 18: 기본 속성 이름의 북마크 id (known-issues §15.2) ─────────────────────
// 「다른 기기에서 바뀐 것이 있는가」는 로컬 문서를 id로 찾는다. 일반 객체는 toString 같은 이름에 물려받은 함수로
// 답해, 그 id의 삭제 기록만 새로 받은 병합을 바뀐 것이 없다고 보았다(안내가 뜨지 않았다).

test("72. 기본 속성 이름의 id라도, 이 기기에 보이는 북마크를 지운 삭제 기록은 다른 기기의 변경으로 친다", async () => {
  const local = localDoc("local");
  local.bookmarks.items.toString = { id: "toString", type: "bookmark", parentId: null, _order: 0, _u: 5 };
  const { machine, drain, logEntries } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-cached",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: "0",
    },
    overrideStubs: {
      T: {
        downloadSyncFile: async () => ({ doc: { ...localDoc("remote"), schemaVersion: 2, deviceId: "remote" }, etag: '"e-remote"', status: 200 }),
      },
      V2: { loadLocal: () => local, mergeDocs: (l) => ({ ...l, bookmarks: { items: {}, tombstones: { toString: 10 } } }) },
    },
  });
  machine.enable();
  await drain(8);
  const merge = logEntries.find((e) => e.kind === "ACTION" && e.event === "MERGE");
  assert.equal(merge?.hadRemoteChanges, true);
});

// 2026-10-31 전의 버전은 앱을 시작할 때 30일 지난 삭제 기록을 기기에서 지웠고(sweepTombstones), 첫 병합이 드라이브에서 그
// 기록을 다시 넣었다. 그 기록을 다른 기기의 변경으로 세어, 그런 기록이 있는 사용자는 앱을 열 때마다 안내를 보았다(2026-10-31
// 리뷰). 지금 버전은 북마크 삭제 기록을 지우지 않지만, 옛 버전이 지운 기록은 업데이트한 뒤 첫 병합에서 다시 들어온다.
test("72b. 이 기기에 없는 북마크의 삭제 기록은 다른 기기의 변경으로 치지 않는다 — 다시 들어온 옛 삭제 기록에 안내하지 않는다", async () => {
  const snackbar = [];
  const { machine, drain, logEntries, ctx } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-cached",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: "0",
    },
    overrideStubs: {
      T: {
        downloadSyncFile: async () => ({ doc: { ...localDoc("remote"), schemaVersion: 2, deviceId: "remote" }, etag: '"e-remote"', status: 200 }),
      },
      V2: { mergeDocs: (l) => ({ ...l, bookmarks: { items: {}, tombstones: { gone: 10 } } }) },
    },
  });
  ctx._showSyncSnackbar = (msg) => { snackbar.push(msg); };
  machine.enable();
  await drain(8);
  const merge = logEntries.find((e) => e.kind === "ACTION" && e.event === "MERGE");
  assert.equal(merge?.hadRemoteChanges, false);
  assert.deepEqual(snackbar, [], "안내가 뜨지 않는다");
});

// 옛 버전은 삭제 기록보다 이른 북마크를 문서에 남겼다. 그 북마크는 이 기기에서도 보이지 않으므로, 병합이 지워도 바뀐 것이
// 아니다.
test("72c. 이 기기에서 이미 삭제 기록에 가려진 북마크가 병합에서 빠져도 다른 기기의 변경으로 치지 않는다", async () => {
  const snackbar = [];
  const local = localDoc("local");
  local.bookmarks.items.hidden = { id: "hidden", type: "bookmark", parentId: null, _order: 0, _u: 5 };
  local.bookmarks.tombstones.hidden = 10;
  const { machine, drain, logEntries, ctx } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-cached",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: "0",
    },
    overrideStubs: {
      T: {
        downloadSyncFile: async () => ({ doc: { ...localDoc("remote"), schemaVersion: 2, deviceId: "remote" }, etag: '"e-remote"', status: 200 }),
      },
      V2: { loadLocal: () => local, mergeDocs: (l) => ({ ...l, bookmarks: { items: {}, tombstones: { hidden: 10 } } }) },
    },
  });
  ctx._showSyncSnackbar = (msg) => { snackbar.push(msg); };
  machine.enable();
  await drain(8);
  const merge = logEntries.find((e) => e.kind === "ACTION" && e.event === "MERGE");
  assert.equal(merge?.hadRemoteChanges, false);
  assert.deepEqual(snackbar, []);
});

// ── Group 19: 병합 결과를 이 기기에 저장하지 못할 때 (known-issues §15.4) ─────────────────────────
// 올릴 자료(buildSyncPayload)는 기기에 저장된 문서에서 만든다. 병합 결과를 저장하지 못했는데 올리면, 다른 기기에서 받은
// 변경이 빠진 옛 문서로 드라이브의 파일을 덮어쓴다. 그래서 병합 결과를 저장하지 못하면 다른 기기의 변경이 없어도 올리지도
// 캐시를 쓰지도 않고 사이클을 마친다. 저장 공간이 차서 거절됐으면 다른 기기의 변경이 없어도 알린다. 병합 결과를 저장한 뒤
// 옛 키 쓰기가 거절되면 그 키만 기록하고 사이클을 멈추지 않는다(ADR-015 D7).

function remoteChangeMerge() {
  const merged = localDoc("merged");
  merged.bookmarks.items.a = { id: "a", type: "bookmark", parentId: null, _order: 0, _u: 7 };
  return merged;
}

function mergeSaveMachine({ outcome = "saved", v2 = {}, applyToLegacyKeys } = {}) {
  const uploads = [];
  const snackbar = [];
  const legacy = [];
  const rerenders = { count: 0 };
  const h = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-cached",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: "0",
    },
    overrideStubs: {
      T: {
        downloadSyncFile: async () => ({ doc: { ...localDoc("remote"), schemaVersion: 2, deviceId: "remote" }, etag: '"e-remote"', status: 200 }),
        uploadSyncFile: async (_token, payload) => { uploads.push(payload); return { ok: true, status: 200, etag: '"e-new"' }; },
      },
      V2: {
        mergeDocs: remoteChangeMerge,
        saveLocal: () => outcome,
        applyToLegacyKeys: applyToLegacyKeys ?? ((doc) => { legacy.push(doc); }),
        ...v2,
      },
    },
  });
  h.ctx._showSyncSnackbar = (msg) => { snackbar.push(msg); };
  h.ctx.renderBookmarkTree = () => { rerenders.count++; };
  return { ...h, uploads, snackbar, legacy, rerenders };
}

test("73. 다른 기기의 변경을 저장 공간이 차서 저장하지 못하면 올리지 않고, 캐시도 쓰지 않고, 실패를 알린다", async () => {
  const h = mergeSaveMachine({ outcome: "full" });
  h.machine.enable();
  await h.drain(8);
  assert.deepEqual(h.uploads, [], "기기에 남은 옛 문서로 드라이브의 파일을 덮어쓰지 않는다");
  assert.equal(h.localStorage.getItem(CACHE_ETAG_KEY), '"e-cached"', "다음 사이클이 다시 내려받아 병합한다");
  assert.equal(h.localStorage.getItem(CACHE_SYNCED_HASH_KEY), "0");
  assert.deepEqual(h.legacy, [], "옛 키에도 쓰지 않는다");
  assert.equal(h.rerenders.count, 0, "바뀐 것이 없으니 다시 그리지 않는다");
  assert.deepEqual(h.snackbar, ["저장 공간이 부족합니다. 불필요한 북마크를 지워야 동기화할 수 있습니다."]);
  assert.equal(h.machine.getState(), "IDLE", "다시 연결하라는 오류 상태로 가지 않는다");
  // `reason` is the field a copied diagnostic log prints (debug-log.js _format).
  assert.ok(h.logEntries.some((e) => e.kind === "ERROR" && e.event === "MERGE_SAVE_FAIL" && e.reason === "full"));
});

test("74. 저장 공간이 아닌 다른 까닭으로 저장하지 못해도 올리지 않고, 불러오지 못했다고만 알린다 — 실패할 때마다", async () => {
  const h = mergeSaveMachine({ outcome: "failed" });
  h.machine.enable();
  await h.drain(8);
  h.machine.requestSync();
  await h.drain(8);
  assert.deepEqual(h.uploads, []);
  assert.deepEqual(h.snackbar, ["다른 기기에서 변경된 데이터를 불러오지 못했습니다.", "다른 기기에서 변경된 데이터를 불러오지 못했습니다."],
    "저장 공간 안내와 달리 한 번만 띄우지 않는다");
  assert.equal(h.machine.getState(), "IDLE");
});

test("75. 수정 시각이 같아 원격 사본이 남은 병합 결과도, 저장하지 못하면 올리지 않는다 — 다른 기기의 변경이 없어도 저장 공간이 찼으면 알린다", async () => {
  // 「다른 기기의 변경」은 수정 시각이 커졌는지로 판단한다. 같은 시각의 두 사본(옛 절 범위를 옮기면 시각을 올리지 않는다,
  // pitfalls §38)은 병합하면 드라이브의 사본이 남아, 기기에 저장된 문서가 병합 결과와 다르다. 그 문서를 올리면
  // 드라이브의 사본이 이 기기의 것으로 바뀐다(PR #445 리뷰). 다른 기기의 변경은 없지만, 저장 공간이 차서 거절됐으므로
  // 동기화가 멈췄다고 알린다(사용자 결정 2026-10-31. 그전에는 알리지 않았다).
  const local = localDoc("local");
  local.bookmarks.items.a = { id: "a", type: "bookmark", verseSpec: "16aa", parentId: null, _order: 0, _u: 5 };
  local.bookmarks.items.b = { id: "b", type: "bookmark", verseSpec: "1", parentId: null, _order: 1, _u: 6 };   // not on Drive yet
  const remote = { ...localDoc("remote"), schemaVersion: 2, deviceId: "remote" };
  remote.bookmarks.items.a = { ...local.bookmarks.items.a, verseSpec: "16" };
  const merged = localDoc("merged");
  merged.bookmarks.items = { a: remote.bookmarks.items.a, b: local.bookmarks.items.b };
  const h = mergeSaveMachine({
    outcome: "full",
    v2: { loadLocal: () => local, mergeDocs: () => merged, maxU: (d) => Math.max(0, ...Object.values(d.bookmarks.items).map((i) => i._u)) },
  });
  h.ctx.syncTransport.downloadSyncFile = async () => ({ doc: remote, etag: '"e-remote"', status: 200 });
  h.machine.enable();
  await h.drain(8);
  const merge = h.logEntries.find((e) => e.kind === "ACTION" && e.event === "MERGE");
  assert.equal(merge?.hadRemoteChanges, false, "no newer time came from Drive");
  assert.deepEqual(h.uploads, [], "the stored doc is not the merge — uploading it would change Drive's copy of a");
  assert.equal(h.localStorage.getItem(CACHE_ETAG_KEY), '"e-cached"');
  assert.deepEqual(h.snackbar, ["저장 공간이 부족합니다. 불필요한 북마크를 지워야 동기화할 수 있습니다."]);
  assert.equal(h.machine.getState(), "IDLE");
});

test("74a. 저장 공간이 아닌 다른 까닭으로 저장하지 못하고 다른 기기의 변경도 없으면 올리지도 알리지도 않는다", async () => {
  const h = mergeSaveMachine({ outcome: "failed", v2: { mergeDocs: (l) => l } });
  h.machine.enable();
  await h.drain(8);
  const merge = h.logEntries.find((e) => e.kind === "ACTION" && e.event === "MERGE");
  assert.equal(merge?.hadRemoteChanges, false);
  assert.deepEqual(h.uploads, []);
  assert.deepEqual(h.snackbar, []);
  assert.equal(h.machine.getState(), "IDLE");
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
  assert.equal(h.uploads.length, 1, "저장한 사이클만 올린다");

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

test("75a. 이 기기에 없던 항목이 들어오면 수정 시각이 0이어도 다른 기기의 변경으로 본다 — 저장하지 못하면 알린다", async () => {
  // 옛 버전의 목록에서 옮긴 항목은 수정 시각이 0이다(store-v2.js, known-issues §34). 그 목록을 처음 받는 기기에서 시각을
  // 0과 견주면 변경으로 보지 않아, 저장이 거절돼도 알리지 않았다(PR #451 리뷰).
  const oldItemMerge = () => {
    const merged = localDoc("merged");
    merged.bookmarks.items.old = { id: "old", type: "bookmark", parentId: null, _order: 0, _u: 0 };
    return merged;
  };
  for (const [outcome, said] of [
    ["full", "저장 공간이 부족합니다. 불필요한 북마크를 지워야 동기화할 수 있습니다."],
    ["saved", null],   // 저장하면 알리지 않는다(ADR-079 §2)
  ]) {
    const h = mergeSaveMachine({ outcome, v2: { mergeDocs: oldItemMerge } });
    h.machine.enable();
    await h.drain(8);
    const merge = h.logEntries.find((e) => e.kind === "ACTION" && e.event === "MERGE");
    assert.equal(merge?.hadRemoteChanges, true, outcome);
    assert.deepEqual(h.snackbar, said ? [said] : [], outcome);
  }
});

test("75b. 드라이브에 없거나 드라이브보다 새로운 기록이 병합 결과에 있으면 올린다 — 기록 수와 가장 큰 수정 시각이 그대로여도", async () => {
  // 되살린 북마크 a와 a의 옛 삭제 기록이 드라이브에 함께 있으면 병합에서 삭제 기록이 빠져 기록 수가 하나 준다. 같은 병합에
  // 옛 버전의 목록에서 옮긴 b(수정 시각 0)가 들어오면 기록 수도 가장 큰 수정 시각도 그대로라 b를 올리지 않았다(PR #451 리뷰).
  // 드라이브보다 새롭지만 드라이브의 가장 새 기록보다 오래된 설정도 올리지 않았다(main부터).
  const maxU = (d) => Math.max(0, ...Object.values(d.bookmarks.items).map((i) => i._u),
    ...Object.values(d.bookmarks.tombstones), ...Object.values(d.settings).map((s) => s._u));
  const cases = [];
  {
    const a = { id: "a", type: "bookmark", parentId: null, _order: 0, _u: 5 };
    const b = { id: "b", type: "bookmark", parentId: null, _order: 1, _u: 0 };
    const local = localDoc("local");
    local.bookmarks.items.b = b;
    const remote = { ...localDoc("remote"), schemaVersion: 2, deviceId: "remote" };
    remote.bookmarks.items.a = a;
    remote.bookmarks.tombstones.a = 3;
    const merged = localDoc("merged");
    merged.bookmarks.items = { a, b };
    cases.push(["old-list item", local, remote, merged]);
  }
  {
    const x = { id: "x", type: "bookmark", parentId: null, _order: 0, _u: 9 };
    const local = localDoc("local");
    local.settings.theme = { v: "dark", _u: 5 };
    const remote = { ...localDoc("remote"), schemaVersion: 2, deviceId: "remote" };
    remote.bookmarks.items.x = x;
    remote.settings.theme = { v: "light", _u: 1 };
    const merged = localDoc("merged");
    merged.bookmarks.items.x = x;
    merged.settings.theme = local.settings.theme;
    cases.push(["setting", local, remote, merged]);
  }
  for (const [name, local, remote, merged] of cases) {
    assert.equal(maxU(merged), maxU(remote), name);
    const h = mergeSaveMachine({ v2: { loadLocal: () => local, mergeDocs: () => merged, maxU } });
    h.ctx.syncTransport.downloadSyncFile = async () => ({ doc: remote, etag: '"e-remote"', status: 200 });
    h.machine.enable();
    await h.drain(8);
    assert.equal(h.uploads.length, 1, name);
  }
});

test("76. 병합 결과를 저장한 뒤 옛 키 쓰기에서 예외가 나도 사이클을 마치고 올린다 — 다시 연결하라는 오류로 가지 않는다", async () => {
  const h = mergeSaveMachine({
    applyToLegacyKeys: () => { throw Object.assign(new Error("The quota has been exceeded."), { name: "QuotaExceededError" }); },
  });
  h.machine.enable();
  await h.drain(8);
  assert.equal(h.uploads.length, 1);
  assert.equal(h.rerenders.count, 1);
  assert.deepEqual(h.snackbar, []);
  assert.equal(h.machine.getState(), "IDLE");
});

test("77. 병합 결과를 저장한 뒤 브라우저가 옛 키 몇 개의 쓰기를 거절하면 그 키를 기록하고 사이클을 마친다", async () => {
  const h = mergeSaveMachine({ applyToLegacyKeys: () => ["bible-theme", "bible-bookmarks"] });
  h.machine.enable();
  await h.drain(8);
  assert.equal(h.uploads.length, 1);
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
  assert.deepEqual(await run({ v2: { mergeDocs: (l) => l } }), [1], "다른 기기의 변경으로 세지 않는 병합도 판단하게 한다");
});

// ── Group 20: 기준 목록 1단계 (사용자 결정 2026-10-31) ─────────────────────────────────────────────
// 기준 목록은 마지막으로 내려받아 병합한 드라이브 파일에 살아 있던 북마크 id다(store-v2.js saveBaseIds). 병합 결과를 저장한
// 뒤, 올리기 전에 내려받은 파일로 쓴다. 올린 문서로 만들면, 쓰기 보호가 없어(known-issues §42) 그 파일을 덮어쓴 기기와 겹칠
// 때 이 기기만 올린 북마크가 목록에 들어간다. 1단계는 저장만 하고 병합 판단에는 쓰지 않으며, 2단계 규칙(처음 본 지 30일
// 규칙)이 지웠을 북마크 수만 병합 기록에 남긴다.

function baseMachine({ v2 = {}, t = {} } = {}) {
  const order = [];
  const baseWrites = [];
  const remoteDoc = { ...localDoc("remote"), schemaVersion: 2, deviceId: "remote" };
  const h = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-cached",
      [CACHE_ETAG_KEY]: '"e-cached"',
      [CACHE_SYNCED_HASH_KEY]: "0",
    },
    overrideStubs: {
      T: {
        downloadSyncFile: async () => ({ doc: remoteDoc, etag: '"e-remote"', status: 200 }),
        uploadSyncFile: async () => { order.push("upload"); return { ok: true, status: 200, etag: '"e-new"' }; },
        ...t,
      },
      V2: {
        mergeDocs: remoteChangeMerge,
        saveLocal: () => { order.push("save"); return "saved"; },
        applyToLegacyKeys: () => { order.push("legacy"); return []; },
        saveBaseIds: (fileId, doc) => { order.push("base"); baseWrites.push({ fileId, doc }); return "saved"; },
        ...v2,
      },
    },
  });
  const setItem = h.localStorage.setItem;
  h.localStorage.setItem = (k, v) => { if (k === CACHE_SYNCED_HASH_KEY) order.push("cache"); setItem(k, v); };
  return { ...h, order, baseWrites, remoteDoc };
}

test("78. 병합 결과를 저장한 뒤, 올리기 전에 내려받은 파일로 기준 목록을 쓴다 — 병합 결과, 옛 키, 목록, 올리기, 캐시의 차례로", async () => {
  const h = baseMachine();
  h.machine.enable();
  await h.drain(8);
  assert.deepEqual(h.order, ["save", "legacy", "base", "upload", "cache"]);
  assert.equal(h.baseWrites.length, 1);
  assert.equal(h.baseWrites[0].fileId, "fid-cached");
  assert.equal(h.baseWrites[0].doc, h.remoteDoc, "올린 문서가 아니라 내려받은 파일");
});

test("79. 올리기가 실패해도, 올릴 것이 없어도 기준 목록은 쓴다 — 목록은 내려받은 파일을 가리킨다", async () => {
  const failed = baseMachine({ t: { uploadSyncFile: async () => ({ ok: false, status: 503, etag: null }) } });
  failed.machine.enable();
  await failed.drain(8);
  assert.equal(failed.baseWrites.length, 1, "올리기 503");
  assert.equal(failed.localStorage.getItem(CACHE_SYNCED_HASH_KEY), "0", "캐시는 그대로다");

  const same = baseMachine({ v2: { mergeDocs: (l) => l } });
  same.machine.enable();
  await same.drain(8);
  assert.deepEqual(same.order, ["save", "legacy", "base", "cache"], "드라이브와 같아 올리지 않는다");
  assert.equal(same.baseWrites[0].doc, same.remoteDoc);
});

test("80. 304, 새 파일 만들기, v1 파일 올리기, 병합 결과 저장 거절, 사이클 중단에서는 기준 목록을 쓰지 않는다", async () => {
  const cases = {
    "304": { t: { downloadSyncFile: async () => ({ doc: null, etag: null, status: 304 }) }, v2: { maxU: () => 9 } },
    "v1 파일": { v2: { validateRemote: () => false } },
    "저장 거절": { v2: { saveLocal: () => "full" } },
  };
  for (const [name, opts] of Object.entries(cases)) {
    const h = baseMachine(opts);
    h.machine.enable();
    await h.drain(8);
    assert.equal(h.baseWrites.length, 0, name);
    assert.equal(h.machine.getState(), "IDLE", name);
  }

  // 새 파일 만들기: 드라이브에 파일이 없다. 구글은 만든 파일의 id를 돌려준다(운영 경로, 캐시에 쓴다).
  const writes = [];
  const created = loadMachine({
    initialRefreshToken: "rt-x",
    findFileId: null,
    uploadResult: { ok: true, status: 200, etag: null, fileId: "fid-new" },
    overrideStubs: { V2: { saveBaseIds: (...a) => { writes.push(a); return "saved"; } } },
  });
  created.machine.enable();
  await created.drain(8);
  assert.equal(created.machine.getState(), "IDLE");
  assert.equal(created.localStorage.getItem(CACHE_FILE_ID_KEY), "fid-new", "만든 파일의 id를 캐시에 썼다");
  assert.deepEqual(writes, [], "새 파일");

  // 사이클 중단: 내려받는 동안 로그아웃했다.
  let resolveDownload;
  const dlPromise = new Promise((r) => { resolveDownload = r; });
  const h = baseMachine({ t: { downloadSyncFile: () => dlPromise } });
  h.machine.enable();
  await h.drain(3);
  assert.equal(h.machine.getState(), "SYNCING");
  h.machine.disable();
  resolveDownload({ doc: h.remoteDoc, etag: '"e-remote"', status: 200 });
  await h.drain(5);
  assert.equal(h.baseWrites.length, 0, "사이클 중단");
});

// 저장 공간이 거의 찬 기기에서는 병합 결과를 저장할 때마다 목록이 저장되지 않는다. 그때마다 오류를 남기면 진단 정보의 오류
// 칸(20줄)에서 앞선 오류(DELETE_UNCONFIRMED 등)가 밀려났다(PR #460 리뷰). 처음 한 번만 남기고, 목록을 저장하면 다시 남길 수
// 있다(사용자 결정 2026-10-31). 기록은 64 KiB 여유 때문에 저장하지 않은 것(headroom)과 저장이 거절된 것(refused)을
// 구별한다(사용자 결정 2026-11-01). 저장하지 못하는 동안 까닭이 바뀌어도 처음 까닭 하나만 남긴다.
test("80a. 목록을 저장하지 못해도 올리고 IDLE로 끝나며, 오류는 그동안 한 번만 까닭과 함께 남긴다 — 목록을 저장한 뒤 다시 실패하면 다시 남긴다", async () => {
  const results = ["headroom", "refused", "headroom", "saved", "refused"];
  const h = baseMachine({ v2: { saveBaseIds: () => results.shift() } });
  const uploads = () => h.order.filter((o) => o === "upload").length;
  const fails = () => h.logEntries.filter((e) => e.kind === "ERROR" && e.event === "BASE_IDS_SAVE_FAIL");
  h.machine.enable();
  await h.drain(8);
  assert.equal(uploads(), 1);
  assert.equal(h.machine.getState(), "IDLE");
  assert.deepEqual(fails().map((e) => e.reason), ["headroom"]);
  for (let i = 0; i < 2; i++) {
    h.machine.requestSync();
    await h.drain(8);
  }
  assert.equal(uploads(), 3, "저장하지 못해도 올린다");
  assert.equal(h.machine.getState(), "IDLE");
  assert.deepEqual(fails().map((e) => e.reason), ["headroom"], "저장하지 못하는 동안 한 번만");
  for (let i = 0; i < 2; i++) {
    h.machine.requestSync();
    await h.drain(8);
  }
  assert.equal(results.length, 0, "다섯 번 동기화했다");
  assert.deepEqual(fails().map((e) => e.reason), ["headroom", "refused"], "목록을 저장한 뒤 다시 실패하면 그 까닭으로 다시 남긴다");
  assert.equal(h.machine.getState(), "IDLE");
});

test("81. 「파일도 삭제」가 확인되면 기준 목록을 지우고, 확인하지 못하거나 파일을 두고 끄면 남긴다", async () => {
  const run = async (finds) => {
    let clears = 0;
    const h = loadMachine({
      initialRefreshToken: "rt-x",
      overrideStubs: {
        T: { findSyncFileId: async () => finds.shift() ?? { fileId: "fid-1", fileIds: ["fid-1"], status: 200 } },
        V2: { clearBaseIds: () => { clears++; } },
      },
    });
    h.machine.enable();
    await h.drain(6);
    assert.equal(h.machine.getState(), "IDLE");
    return { h, clears: () => clears };
  };
  const ok = await run([]);
  assert.equal(await ok.h.machine.deleteRemoteFile(), true);
  assert.equal(ok.clears(), 1, "지운 파일을 가리키는 목록은 지운다");

  const unconfirmed = await run([{ fileId: "fid-1", fileIds: ["fid-1"], status: 200 }, { fileId: null, fileIds: [], status: 503 }]);
  assert.equal(await unconfirmed.h.machine.deleteRemoteFile(), false);
  assert.equal(unconfirmed.clears(), 0, "파일이 남았을 수 있다");

  const off = await run([]);
  off.h.machine.disable();
  assert.equal(off.clears(), 0, "「파일 유지」로 끄면 남긴다 — 다시 켜면 같은 파일을 읽는다");
});

test("82. 병합 기록에 30일 규칙이 지웠을 북마크 수를 남긴다 — 저장 공간이 차 병합 결과를 저장하지 못해도", async () => {
  for (const saveOutcome of ["saved", "full"]) {
    const seen = [];
    const h = baseMachine({
      v2: {
        saveLocal: () => saveOutcome,
        goneFromDrive: (fileId, local, remote) => { seen.push({ fileId, remote }); return ["x", "y"]; },
      },
    });
    h.machine.enable();
    await h.drain(8);
    const merge = h.logEntries.find((e) => e.kind === "ACTION" && e.event === "MERGE");
    assert.equal(merge?.baseWouldDrop, 2, saveOutcome);
    assert.equal(seen[0].fileId, "fid-cached");
    assert.equal(seen[0].remote, h.remoteDoc);
  }
});

// 실제 store-v2.js 두 벌(두 기기)과 가짜 드라이브 하나. 드라이브는 운영처럼 ETag를 주지 않고 올리기를 조건 없이 받는다.
function fakeDrive() {
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const drive = { id: null, doc: null };
  drive.T = {
    findSyncFileId: async () => ({ fileId: drive.id, fileIds: drive.id ? [drive.id] : [], status: 200 }),
    downloadSyncFile: async (_t, id) => (drive.doc && id === drive.id
      ? { doc: clone(drive.doc), etag: null, status: 200 }
      : { doc: null, etag: null, status: 404 }),
    uploadSyncFile: async (_t, payload, opts = {}) => {
      drive.doc = clone(payload);
      if (opts.fileId) return { ok: true, status: 200, etag: null };
      drive.id = "file-1";
      return { ok: true, status: 200, etag: null, fileId: drive.id };
    },
  };
  drive.alive = () => {
    const { items, tombstones } = drive.doc.bookmarks;
    return Object.keys(items).filter((id) => !((tombstones[id] ?? -Infinity) >= items[id]._u)).sort();
  };
  return drive;
}

/** One device: the real store on its own storage and clock. `open()` is an app start with sync on. */
function realDevice(drive, clock) {
  const { store, localStorage } = loadStoreV2({ clock });
  const dev = { store, localStorage, h: null };
  dev.open = async () => {
    store.migrateLegacyIfNeeded();
    store.sweepRetiredSettings();
    dev.h = loadMachine({ initialRefreshToken: "rt-x", overrideStubs: { T: drive.T, V2: store } });
    dev.h.machine.enable();
    await dev.h.drain(12);
  };
  dev.sync = async () => { dev.h.machine.requestSync(); await dev.h.drain(12); };
  dev.off = () => { dev.h.machine.disable(); dev.h = null; };
  dev.ids = () => {
    const walk = (ns) => ns.flatMap((n) => [n.id, ...walk(n.children ?? [])]);
    return walk(JSON.parse(JSON.stringify(store.loadBookmarks()))).sort();
  };
  return dev;
}

const DAY = 864e5;
const bmNode = (id) => ({ type: "bookmark", id, bookId: "gen", chapter: 1, verseSpec: "1", label: id });

test("83. 동기화를 40일 끈 동안 지운 북마크는 다시 켜도 돌아오지 않는다 — 다른 기기에서도 지워진다", async () => {
  const clock = { now: Date.UTC(2026, 9, 1) };
  const drive = fakeDrive();
  const A = realDevice(drive, clock), B = realDevice(drive, clock);
  A.store.saveBookmarks([bmNode("a1"), bmNode("a2")]);
  await A.open();
  await B.open();
  assert.deepEqual(B.ids(), ["a1", "a2"]);

  A.off();                                          // 「파일 유지」로 끈다
  clock.now += DAY;
  A.store.saveBookmarks([bmNode("a2")]);           // 끈 동안 지운다
  clock.now += 40 * DAY;
  await A.open();                                   // 앱을 열고 다시 켠다
  assert.deepEqual(A.ids(), ["a2"]);
  assert.deepEqual(drive.alive(), ["a2"]);
  await B.sync();
  assert.deepEqual(B.ids(), ["a2"]);
});

test("84. 30일 규칙의 조건이면 병합 기록에 세기만 하고, 북마크는 지우지 않고 드라이브에 다시 올린다", async () => {
  const clock = { now: Date.UTC(2026, 9, 1) };
  const drive = fakeDrive();
  const A = realDevice(drive, clock);
  A.store.saveBookmarks([bmNode("x"), bmNode("y")]);
  await A.open();
  await A.sync();                                   // 드라이브 파일을 내려받아 기준 목록을 쓴다
  const base = JSON.parse(A.localStorage.getItem("bible-drive-base-ids"));
  assert.equal(base.fileId, "file-1");
  assert.deepEqual(Object.values(base.days).flat().sort(), ["x", "y"]);

  delete drive.doc.bookmarks.items.x;               // 삭제 기록 없이 드라이브에서 사라졌다
  clock.now += 31 * DAY;
  await A.sync();
  const merge = A.h.logEntries.filter((e) => e.kind === "ACTION" && e.event === "MERGE").at(-1);
  assert.equal(merge.baseWouldDrop, 1);
  assert.deepEqual(A.ids(), ["x", "y"], "지우지 않는다");
  assert.deepEqual(drive.alive(), ["x", "y"], "지금처럼 드라이브에 다시 올린다");
});

// 부모 잃은 항목(known-issues §32, 사용자 결정 2026-11-07): 한 기기가 지운 폴더에 다른 기기가 넣은 북마크는 병합 결과에서
// 부모를 잃는다. 그 북마크는 맨 위 항목 뒤에 보이고, 어느 기기든 다음 저장에서 맨 위 항목으로 저장한다.
const folderNode = (id, children) => ({ type: "folder", id, name: id, children });
const lastMerge = (dev) => dev.h.logEntries.filter((e) => e.kind === "ACTION" && e.event === "MERGE").at(-1);

test("85. 한 기기가 지운 폴더에 다른 기기가 넣은 북마크는 두 기기 모두에 보이고, 한 기기가 저장하면 맨 위 항목으로 모든 기기에 남는다", async () => {
  const clock = { now: Date.UTC(2026, 10, 7) };
  const drive = fakeDrive();
  const A = realDevice(drive, clock), B = realDevice(drive, clock);
  A.store.saveBookmarks([bmNode("a"), folderNode("f", [bmNode("c")])]);
  await A.open();
  await B.open();
  assert.deepEqual(B.ids(), ["a", "c", "f"]);

  clock.now += 1000;
  A.store.saveBookmarks([bmNode("a")]);                                        // A가 폴더를 지운다
  await A.sync();
  clock.now += 1000;
  B.store.saveBookmarks([bmNode("a"), folderNode("f", [bmNode("c"), bmNode("x")])]);   // 그사이 B가 그 폴더에 넣는다
  await B.sync();
  assert.deepEqual(B.ids(), ["a", "x"], "B에는 넣은 북마크가 맨 위 항목 뒤에 보인다");
  assert.equal(lastMerge(B).hadRemoteChanges, true, "B에 보이던 폴더가 지워졌다");
  assert.deepEqual(drive.alive(), ["a", "x"]);
  assert.equal(drive.doc.bookmarks.items.x.parentId, "f");

  await A.sync();
  assert.deepEqual(A.ids(), ["a", "x"], "폴더를 지운 A에도 보인다");
  assert.equal(lastMerge(A).hadRemoteChanges, true, "A에 없던 북마크가 들어왔다");
  assert.equal(lastMerge(A).baseWouldDrop, 0);

  clock.now += 1000;
  A.store.saveBookmarks(A.store.loadBookmarks());     // A가 목록을 저장한다. 어느 북마크를 고치든 목록 전체를 저장한다
  await A.sync();
  assert.deepEqual(drive.alive(), ["a", "x"], "삭제 기록이 되지 않는다");
  assert.equal(drive.doc.bookmarks.items.x.parentId, null, "맨 위 항목으로 올라갔다");
  await B.sync();
  assert.deepEqual(JSON.parse(JSON.stringify(B.store.loadBookmarks())).map((n) => n.id), ["a", "x"]);
  assert.equal(B.store.loadLocal().bookmarks.items.x.parentId, null);
  assert.equal(lastMerge(B).hadRemoteChanges, true, "자리는 그대로지만 기록이 바뀌어 한 번 알린다");
  await B.sync();
  assert.equal(lastMerge(B).hadRemoteChanges, false);
});

// 읽기 기록(ADR-069 §6, 설계 §3): 병합한 reading이 드라이브의 것과 다르면 올리고, reading만 새로운 것은 다른 기기의 변경으로
// 세지 않는다. 옛 버전은 reading 칸을 모르므로 올린 문서에서 그 칸을 뺀다.
/** Records the uploads a drive receives (before a device opens: the machine keeps the transport it was given) and, once a device is open, the snackbar lines it shows. */
function watchDrive(drive) {
  const seen = { uploads: [], snackbar: [] };
  const upload = drive.T.uploadSyncFile;
  drive.T.uploadSyncFile = async (...args) => { seen.uploads.push(JSON.parse(JSON.stringify(args[1]))); return upload(...args); };
  return seen;
}
const watchSnackbar = (seen, dev) => { dev.h.ctx._showSyncSnackbar = (msg) => { seen.snackbar.push(msg); }; };

test("86. 드라이브 문서에 reading이 없고(옛 버전이 올린 문서) 이 기기에 있으면 → 병합 뒤 올린다", async () => {
  const clock = { now: Date.UTC(2026, 11, 4) };
  const drive = fakeDrive();
  const seen = watchDrive(drive);
  const A = realDevice(drive, clock);
  await A.open();
  await A.sync();
  const reading = { counts: { A: { gen: [1] } } };
  assert.equal(A.store.saveReading(reading), "saved");
  delete drive.doc.reading;                          // 옛 버전이 reading 칸을 뺀 문서를 올렸다
  seen.uploads.length = 0;
  await A.sync();
  assert.equal(seen.uploads.length, 1);
  assert.deepEqual(seen.uploads[0].reading, reading);
  assert.deepEqual(drive.doc.reading, reading);
});

test("87. reading이 같고 다른 것도 같으면 → 올리지 않는다", async () => {
  const clock = { now: Date.UTC(2026, 11, 4) };
  const drive = fakeDrive();
  const seen = watchDrive(drive);
  const A = realDevice(drive, clock);
  A.store.saveReading({ counts: { A: { gen: [1] } }, cheered: 1 });
  await A.open();
  await A.sync();
  seen.uploads.length = 0;
  await A.sync();
  assert.equal(seen.uploads.length, 0);
});

test("88. 다른 기기의 변경을 병합해 저장해도 알리지 않는다 — 설정은 적용하고, 다시 그릴지 판단한다", async () => {
  // 성공 알림은 없앴다(ADR-079 §2). 받은 설정의 적용과 열린 화면을 다시 그릴지의 판단(ADR-041 §8)은 그대로다.
  // 읽기 기록만 들어오면 다른 기기의 변경으로 세지 않는다(ADR-069 §6).
  const cases = [
    ["bookmark", (doc, u) => { doc.bookmarks.items.b1 = { ...bmNode("b1"), parentId: null, _order: 0, _u: u }; }, true],
    ["fontSize", (doc, u) => { doc.settings.fontSize = { v: 22, _u: u }; }, true],
    ["lastRead", (doc, u) => { doc.lastRead = { v: { bookId: "exo", chapter: 3, verse: 4 }, _u: u }; }, true],
    ["reading", (doc) => { doc.reading = { counts: { B: { gen: [2] } }, cheered: 1 }; }, false],
  ];
  for (const [name, change, remote] of cases) {
    const clock = { now: Date.UTC(2026, 11, 4) };
    const drive = fakeDrive();
    const seen = watchDrive(drive);
    const A = realDevice(drive, clock);
    await A.open();
    await A.sync();
    watchSnackbar(seen, A);
    const fonts = [];
    let redraws = 0;
    A.h.ctx.applyFontSize = (v) => { fonts.push(v); };
    A.h.ctx.redrawIfSyncedSettingsChanged = () => { redraws++; };
    change(drive.doc, clock.now + 1000);
    await A.sync();
    assert.equal(lastMerge(A).hadRemoteChanges, remote, name);
    assert.deepEqual(seen.snackbar, [], name);
    assert.deepEqual(fonts, name === "fontSize" ? [22] : [], name);
    assert.equal(redraws, 1, name);
    if (name === "reading") assert.deepEqual(A.store.loadReading(), drive.doc.reading, "받아서 저장했다");
  }
});

test("89. 병합 결과를 저장하면 readingProgress.cheerIfDue를 한 번 호출하고, 저장이 거절되면 호출하지 않는다", async () => {
  for (const [outcome, calls] of [["saved", 1], ["full", 0], ["error", 0]]) {
    let called = 0;
    const h = baseMachine({ v2: { saveLocal: () => outcome } });
    h.ctx.readingProgress = { cheerIfDue: () => { called++; } };
    h.machine.enable();
    await h.drain(8);
    assert.equal(called, calls, outcome);
  }
});

test("90. 운영 `sync.json`의 fileId를 캐시한 dev 기기 — 이름이 다른 캐시는 버리고 `dev-sync.json`을 찾으며, 「파일도 삭제」도 캐시된 운영 파일을 지우지 않는다", async () => {
  const finds = [];
  const downloads = [];
  const deletes = [];
  const { machine, drain, ctx, localStorage } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: {
      [CACHE_FILE_ID_KEY]: "fid-prod",
      [CACHE_ETAG_KEY]: '"e-prod"',
      [CACHE_SYNCED_HASH_KEY]: "0",
    },
    overrideStubs: {
      T: {
        findSyncFileId: async () => { finds.push(1); return { fileId: "fid-dev", fileIds: ["fid-dev"], status: 200 }; },
        downloadSyncFile: async (_t, id) => { downloads.push(id); return { doc: null, etag: null, status: 304 }; },
        deleteSyncFile: async (_t, id) => { deletes.push(id); return { ok: true, status: 204 }; },
      },
    },
  });
  ctx._syncFileName = "dev-sync.json";
  machine.enable();
  await drain(8);
  assert.equal(finds.length, 1, "캐시를 버리고 files.list로 찾는다");
  assert.deepEqual(downloads, ["fid-dev"], "운영 파일을 내려받지 않는다");
  assert.deepEqual(JSON.parse(localStorage.getItem("bible-drive-cache-file-name") ?? "null"),
    { name: "dev-sync.json", fileId: "fid-dev" }, "캐시에 이름을 그 식별자와 함께 적는다");
  assert.equal(await machine.deleteRemoteFile(), true);
  assert.ok(!deletes.includes("fid-prod"), "운영 파일은 지우지 않는다");
});

test("91. 캐시의 이름은 함께 적은 식별자에만 쓴다 — 옛 판이 다시 캐시한 운영 식별자는 `sync.json`으로 읽어 버리고, 맞는 캐시는 찾기를 건너뛴다", async () => {
  for (const [cachedId, findsWanted, label] of [
    ["fid-prod", 1, "이름 기록과 다른 식별자(옛 판이 sync.json을 찾아 적은 것)는 버린다"],
    ["fid-dev", 0, "이름 기록과 같은 식별자는 그대로 쓴다"],
  ]) {
    const finds = [];
    const downloads = [];
    const { machine, drain, ctx } = loadMachine({
      initialRefreshToken: "rt-x",
      initialStorage: {
        [CACHE_FILE_ID_KEY]: cachedId,
        "bible-drive-cache-file-name": JSON.stringify({ name: "dev-sync.json", fileId: "fid-dev" }),
        [CACHE_SYNCED_HASH_KEY]: "0",
      },
      overrideStubs: {
        T: {
          findSyncFileId: async () => { finds.push(1); return { fileId: "fid-dev", fileIds: ["fid-dev"], status: 200 }; },
          downloadSyncFile: async (_t, id) => { downloads.push(id); return { doc: null, etag: null, status: 304 }; },
        },
      },
    });
    ctx._syncFileName = "dev-sync.json";
    machine.enable();
    await drain(8);
    assert.equal(finds.length, findsWanted, label);
    assert.deepEqual(downloads, ["fid-dev"], label);
  }
});

// ── 받기만 하는 동기화(pull, ADR-079 §1) ──────────────────────────────────────
// 앱이 보이는 동안 30초쯤마다(drive-sync.js) 다른 기기의 변경을 받아 온다. 받기만 하고 이 기기의 변경은 올리지 않는다. 이 기기의
// 변경은 정한 때의 보통 동기화가 올린다.

/** fakeDrive with ETags: a download that names the current ETag gets 304. `touch()` is another device's write. */
function etagDrive() {
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const drive = fakeDrive();
  const seen = { downloads: [], uploads: [] };
  let n = 0;
  drive.etag = null;
  const upload = drive.T.uploadSyncFile;
  drive.T.uploadSyncFile = async (t, payload, opts = {}) => {
    seen.uploads.push(clone(payload));
    const r = await upload(t, payload, opts);
    drive.etag = `"e${++n}"`;
    return { ...r, etag: drive.etag };
  };
  drive.T.downloadSyncFile = async (_t, id, opts = {}) => {
    seen.downloads.push(opts.ifNoneMatch ?? null);
    if (!drive.doc || id !== drive.id) return { doc: null, etag: null, status: 404 };
    if (opts.ifNoneMatch && opts.ifNoneMatch === drive.etag) return { doc: null, etag: null, status: 304 };
    return { doc: clone(drive.doc), etag: drive.etag, status: 200 };
  };
  drive.touch = () => { drive.etag = `"e${++n}"`; };
  return { drive, seen };
}

const pull = async (dev) => { dev.h.machine.requestSync({ pull: true }); await dev.h.drain(12); };

test("92. pull은 다른 기기의 변경을 병합해 저장하고 올리지 않는다 — 이 기기의 변경은 다음 보통 동기화가 올린다", async () => {
  const clock = { now: Date.UTC(2026, 11, 14) };
  const { drive, seen } = etagDrive();
  const A = realDevice(drive, clock);
  await A.open();
  await A.sync();
  // A가 읽는 동안 저장한 위치는 정한 때에 올라간다. 그사이 다른 기기가 북마크를 더했다.
  clock.now += 1000;
  A.store.saveLastRead({ bookId: "mrk", chapter: 2, verse: 5 });
  drive.doc.bookmarks.items.b1 = { ...bmNode("b1"), parentId: null, _order: 0, _u: clock.now };
  drive.touch();
  seen.uploads.length = 0;

  await pull(A);
  assert.deepEqual(A.ids(), ["b1"], "받아서 저장했다");
  assert.equal(seen.uploads.length, 0, "올리지 않는다");
  assert.equal(drive.doc.lastRead?.v ?? null, null, "A의 위치는 드라이브에 없다");
  assert.ok(A.h.logEntries.some((e) => e.event === "PULL_KEPT_LOCAL"));

  // 드라이브가 그대로면 다음 pull은 받은 파일의 ETag로 304를 받는다
  await pull(A);
  assert.equal(seen.downloads.at(-1), drive.etag);
  assert.equal(seen.uploads.length, 0);

  // 보통 동기화(예: 장을 떠날 때)는 304에서도 A의 위치를 알아보고 올린다
  await A.sync();
  assert.equal(seen.uploads.length, 1);
  assert.deepEqual(drive.doc.lastRead.v, { bookId: "mrk", chapter: 2, verse: 5 });
  assert.deepEqual(drive.alive(), ["b1"]);
});

test("93. pull은 드라이브가 그대로(304)면 이 기기에 올리지 않은 변경이 있어도 올리지 않는다", async () => {
  const clock = { now: Date.UTC(2026, 11, 14) };
  const { drive, seen } = etagDrive();
  const A = realDevice(drive, clock);
  await A.open();
  await A.sync();
  clock.now += 1000;
  A.store.saveLastRead({ bookId: "gen", chapter: 3, verse: 1 });
  seen.uploads.length = 0;
  await pull(A);
  assert.equal(seen.downloads.at(-1), drive.etag, "조건부로 받았다");
  assert.equal(seen.uploads.length, 0);
  await A.sync();
  assert.equal(seen.uploads.length, 1);
  assert.deepEqual(drive.doc.lastRead.v, { bookId: "gen", chapter: 3, verse: 1 });
});

test("94. pull은 도는 사이클이나 기다리는 다시 시도가 있으면 하지 않고, 편집의 요청과 달리 다음 사이클을 남기지 않는다", async () => {
  let mode = "fail";
  let downloads = 0;
  /** @type {(v: any) => void} */
  let release = () => {};
  const { machine, drain, fireAllTimers, logEntries } = loadMachine({
    initialRefreshToken: "rt-x",
    useRealTimers: false,
    initialStorage: { [CACHE_FILE_ID_KEY]: "fid-cached", [CACHE_ETAG_KEY]: '"e-cached"', [CACHE_SYNCED_HASH_KEY]: "0" },
    overrideStubs: { T: { downloadSyncFile: () => {
      downloads++;
      if (mode === "hold") return new Promise((r) => { release = r; });
      return Promise.resolve({ doc: null, etag: null, status: mode === "fail" ? 500 : 304 });
    } } },
  });
  machine.enable();
  await drain(6);
  assert.equal(downloads, 1);
  assert.equal(machine.getState(), "IDLE");
  // 실패한 사이클의 다시 시도가 기다린다: pull은 하지 않는다(그 타이머를 지우지도 않는다)
  machine.requestSync({ pull: true });
  await drain(6);
  assert.equal(downloads, 1, "pull은 하지 않았다");
  mode = "ok";
  fireAllTimers();
  await drain(6);
  assert.equal(downloads, 2, "다시 시도는 그대로 돈다");
  assert.ok(!logEntries.some((e) => e.event === "PULL"), "다시 시도는 보통 동기화다");

  // 도는 사이클 중의 pull은 버린다. 편집의 요청은 한 사이클을 더 남긴다.
  mode = "hold";
  machine.requestSync();
  await drain(4);
  assert.equal(machine.getState(), "SYNCING");
  machine.requestSync({ pull: true });
  mode = "ok";
  release({ doc: null, etag: null, status: 304 });
  await drain(8);
  assert.equal(downloads, 3, "사이클 중의 pull은 다음 사이클을 남기지 않는다");
  assert.equal(machine.getState(), "IDLE");
  assert.ok(!logEntries.some((e) => e.event === "SYNC_THROTTLED"), "pull의 건너뜀은 기록하지 않는다");
});

test("95. pull은 앱으로 돌아올 때의 동기화(throttle 폴)를 대신하지 않는다 — 바로 뒤의 폴도, 도는 pull 중의 폴도 보통 동기화로 돈다", async () => {
  let mode = "ok";
  /** @type {(v: any) => void} */
  let release = () => {};
  const { machine, drain, logEntries } = loadMachine({
    initialRefreshToken: "rt-x",
    initialStorage: { [CACHE_FILE_ID_KEY]: "fid-cached", [CACHE_ETAG_KEY]: '"e-cached"', [CACHE_SYNCED_HASH_KEY]: "0" },
    overrideStubs: { T: { downloadSyncFile: () => {
      if (mode === "hold") return new Promise((r) => { release = r; });
      return Promise.resolve({ doc: null, etag: null, status: 304 });
    } } },
  });
  const downloads = () => logEntries.filter((e) => e.event === "DOWNLOAD").length;
  machine.enable();
  await drain(8);
  // 보통 동기화가 끝난 지 1ms 넘게 지난 뒤 pull이 끝났다. 앱으로 돌아올 때의 폴은 보통 동기화로부터의 시간만 센다.
  await new Promise((r) => setTimeout(r, 5));
  machine.requestSync({ pull: true });
  await drain(8);
  assert.ok(logEntries.some((e) => e.event === "PULL"));
  const before = downloads();
  machine.requestSync({ throttleMs: 2 });
  await drain(8);
  assert.equal(downloads(), before + 1, "pull 바로 뒤의 폴도 돈다");
  assert.ok(!logEntries.some((e) => e.event === "SYNC_THROTTLED"));

  // 도는 pull 중에 온 폴은 끝난 뒤 보통 사이클을 한 번 더 남긴다
  await new Promise((r) => setTimeout(r, 5));
  mode = "hold";
  machine.requestSync({ pull: true });
  await drain(4);
  assert.equal(machine.getState(), "SYNCING");
  machine.requestSync({ throttleMs: 15_000 });
  mode = "ok";
  release({ doc: null, etag: null, status: 304 });
  await drain(10);
  assert.equal(downloads(), before + 3, "pull 뒤에 보통 사이클이 돈다");
  assert.equal(machine.getState(), "IDLE");
});

test("96. pull이 드라이브에서 파일이 사라진 것(404)을 보면 만들지 않고 다시 시도도 남기지 않는다", async () => {
  let gone = false;
  const uploads = [];
  const { machine, drain, fireAllTimers } = loadMachine({
    initialRefreshToken: "rt-x",
    useRealTimers: false,
    initialStorage: { [CACHE_FILE_ID_KEY]: "fid-cached", [CACHE_ETAG_KEY]: '"e-cached"', [CACHE_SYNCED_HASH_KEY]: "0" },
    overrideStubs: { T: {
      findSyncFileId: async () => ({ status: 200, fileId: null }),
      downloadSyncFile: async () => ({ doc: null, etag: null, status: gone ? 404 : 304 }),
      uploadSyncFile: async () => { uploads.push(1); return { ok: true, status: 200, etag: '"e1"', fileId: "fid-new" }; },
    } },
  });
  machine.enable();
  await drain(8);
  assert.equal(machine.getState(), "IDLE");
  // 다른 기기가 「파일도 삭제」로 지운 뒤의 pull
  gone = true;
  machine.requestSync({ pull: true });
  await drain(8);
  fireAllTimers();
  await drain(8);
  assert.equal(machine.getState(), "IDLE");
  assert.equal(uploads.length, 0, "pull도, 그 뒤의 다시 시도도 파일을 만들지 않는다");
  // 다음 보통 동기화가 만든다
  machine.requestSync();
  await drain(8);
  assert.equal(uploads.length, 1);
});

test("97. OFFLINE에서 pull은 30초 창마다 한 번만 다시 연결한다 — 10초마다 토큰을 갱신하지 않는다", async () => {
  let refreshes = 0;
  const { machine, drain, ctx } = loadMachine({
    initialRefreshToken: "rt-x",
    onlineFlag: false,
    findFileId: "fid",
    overrideStubs: { T: {
      downloadSyncFile: async () => ({ doc: null, etag: null, status: 500 }),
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
    assert.deepEqual(h.uploads, [], outcome);
    assert.deepEqual(h.snackbar, [], `${outcome}: 받기만 하는 동안`);
    // 저장하지 못하면 캐시를 남기지 않아 pull마다 다시 거절된다. 오류 기록(20줄)을 채우지 않게 pull은 한 번만 적는다.
    assert.equal(saveFails(), before + 1, `${outcome}: pull의 저장 실패 기록은 한 번`);
    h.machine.requestSync();
    await h.drain(8);
    assert.deepEqual(h.snackbar, outcome === "full" ? [] : ["다른 기기에서 변경된 데이터를 불러오지 못했습니다."], `${outcome}: 정한 때`);
    assert.equal(saveFails(), before + 2, `${outcome}: 보통 사이클은 그대로 적는다`);
  }
});

test("99. 실패한 pull은 다시 시도하지 않는다 — 다음 pull이 다시 시도이고, 오프라인이면 OFFLINE에서 기다린다", async () => {
  let downloads = 0;
  let status = 200;
  const h = loadMachine({
    initialRefreshToken: "rt-x",
    useRealTimers: false,
    initialStorage: { [CACHE_FILE_ID_KEY]: "fid-cached", [CACHE_ETAG_KEY]: '"e-cached"', [CACHE_SYNCED_HASH_KEY]: "0" },
    overrideStubs: { T: { downloadSyncFile: async () => { downloads++; return { doc: null, etag: null, status }; } } },
  });
  h.machine.enable();
  await h.drain(8);
  assert.equal(h.machine.getState(), "IDLE");
  // 드라이브가 요청 제한(429)을 계속 돌려준다: pull마다 한 번만 묻고, 다시 시도를 잡지 않는다
  status = 429;
  const before = downloads;
  for (let i = 0; i < 3; i++) {
    h.machine.requestSync({ pull: true });
    await h.drain(8);
    h.fireAllTimers();
    await h.drain(8);
  }
  assert.equal(downloads, before + 3, "pull 세 번에 요청 세 번");
  assert.equal(h.machine.getState(), "IDLE");
  assert.ok(!h.logEntries.some((e) => e.event === "RETRY_SCHEDULED"), "다시 시도를 잡지 않는다");
  assert.ok(!h.logEntries.some((e) => e.kind === "ERROR"), "오류 기록을 채우지 않는다");
  // 기기가 오프라인이 되면 OFFLINE에서 `online` 이벤트를 기다리고, 그동안 pull은 묻지 않는다
  status = 0;
  h.ctx.navigator.onLine = false;
  h.machine.requestSync({ pull: true });
  await h.drain(8);
  assert.equal(h.machine.getState(), "OFFLINE");
  const offline = downloads;
  h.machine.requestSync({ pull: true });
  await h.drain(8);
  assert.equal(downloads, offline);
});

test("100. 병합한 설정은 값이 바뀐 것만 적용한다 — 다른 기기의 읽던 위치만 오면 오디오북 바와 글자 크기를 다시 그리지 않는다", async () => {
  // applyAudioShow는 화면의 장으로 바를 다시 그려, 화면이 사용자를 기다리는 동안 다음 장으로 넘어간 소리를 멈춘다(ADR-073 §3).
  // pull은 30-40초마다 오므로(ADR-079 §1), 다른 기기의 변경이 있을 때마다 다시 적용하면 그때마다 멈춘다.
  const clock = { now: Date.UTC(2026, 11, 14) };
  const drive = fakeDrive();
  const A = realDevice(drive, clock);
  await A.open();
  await A.sync();
  drive.doc.settings.fontSize = { v: 22, _u: clock.now + 500 };
  drive.doc.settings.audioShow = { v: true, _u: clock.now + 500 };
  await A.sync();
  const applied = [];
  A.h.ctx.applyFontSize = (v) => { applied.push(["fontSize", v]); };
  A.h.ctx.applyAudioShow = (v) => { applied.push(["audioShow", v]); };
  drive.doc.lastRead = { v: { bookId: "exo", chapter: 3, verse: 4 }, _u: clock.now + 1000 };
  await A.sync();
  assert.equal(lastMerge(A).hadRemoteChanges, true);
  assert.deepEqual(applied, [], "바뀐 설정이 없다");
  drive.doc.settings.fontSize = { v: 24, _u: clock.now + 2000 };
  await A.sync();
  assert.deepEqual(applied, [["fontSize", 24]], "바뀐 글자 크기만 적용한다");
});

// ── Group 25: 계정을 판단한 뒤에 동기화한다 (ADR-082 §3, §4, 구현 계획 해석 1, 10) ─────────────────────
// 토큰을 받으면 userinfo로 그 토큰의 계정을 판단하고, 판단과 확인을 마친 뒤에만 사이클이 드라이브에 요청한다. 기억한 계정과
// 바꾸기는 하네스의 syncAccounts 가짜(makeAccountsStub)가 맡는다. 계정 해시는 "h:" + sub이다. 화면 글은 pending-decisions
// 3-29의 권고안(①)이다.

const NOTICE_KEY = "bible-account-notice";
const SWITCH_FAILED_TEXT = "계정을 바꾸지 못했습니다. 앱을 다시 열어 주세요.";
const SWITCH_CANCELLED_TEXT = "로그인을 취소했습니다. 이 기기의 데이터는 그대로입니다.";

// The Drive requests a machine makes (find, download, upload), in order.
function countDrive({ fileId = null, download } = {}) {
  const requests = [];
  const T = {
    findSyncFileId: async () => { requests.push("find"); return { fileId, fileIds: fileId ? [fileId] : [], status: 200 }; },
    downloadSyncFile: async () => { requests.push("download"); return download ? download() : { doc: null, etag: null, status: 200 }; },
    uploadSyncFile: async () => { requests.push("upload"); return { ok: true, status: 200, etag: '"e1"' }; },
  };
  return { requests, T };
}

// fetchUserInfo held until the test releases it.
function heldUserInfo(result = { ok: true, status: 200, email: "test@example.com", sub: "test-sub" }) {
  const held = { calls: 0, release: () => {} };
  const fetchUserInfo = () => {
    held.calls++;
    return new Promise((r) => { held.release = () => r(result); });
  };
  return { held, fetchUserInfo };
}

// ADR-077 §5: the log says what was decided, never whose account.
function assertNoAccountInLog(logEntries, subs = ["test-sub"]) {
  const text = JSON.stringify(logEntries);
  for (const sub of subs) assert.ok(!text.includes(sub), `기록에 sub이나 해시(${sub})가 없다`);
  assert.ok(!text.includes("@example.com"), "기록에 이메일이 없다");
}

const accountEvents = (logEntries) => logEntries.filter((e) => String(e.event).startsWith("ACCOUNT_"));

// The dialog held open until the test answers it.
function heldAsk() {
  const asked = [];
  const ask = { asked, answer: (/** @type {"switch" | null} */ _a) => {} };
  const askAccountSwitch = (args) => {
    asked.push(JSON.parse(JSON.stringify(args)));
    return new Promise((r) => { ask.answer = r; });
  };
  return { ask, askAccountSwitch };
}

test("101. 계정을 판단하기 전에는 사이클이 드라이브에 요청하지 않는다 — 편집의 동기화, 받기, 돌아올 때의 동기화 모두", async () => {
  const { requests, T } = countDrive();
  const { held, fetchUserInfo } = heldUserInfo();
  const { machine, drain, stubs } = loadMachine({ initialRefreshToken: "rt-x", overrideStubs: { T: { ...T, fetchUserInfo } } });
  machine.enable();
  await drain(5);
  assert.equal(held.calls, 1, "토큰을 받으면 userinfo를 요청한다");
  assert.equal(machine.getState(), "SYNCING", "사이클이 판단을 기다린다");
  machine.requestSync();                                    // 편집의 동기화(scheduleUpload)
  machine.requestSync({ pull: true, throttleMs: 30_000 });  // 30초 받기
  machine.requestSync({ throttleMs: 15_000 });              // 앱으로 돌아올 때
  await drain(5);
  assert.deepEqual(requests, [], "판단 전에는 드라이브 요청이 없다");
  assert.equal(stubs.A.calls.decide.length, 0);
  held.release();
  await drain(12);
  assert.ok(requests.includes("upload"), "판단을 마치면 사이클이 돈다");
  assert.equal(machine.getState(), "IDLE");
  assert.equal(held.calls, 1, "같은 토큰의 다음 사이클은 userinfo를 다시 요청하지 않는다");
  assert.equal(stubs.A.calls.decide.length, 1, "같은 토큰의 다음 사이클은 다시 판단하지 않는다");
});

test("102. 로그인 직후 바꾸기는 갱신 토큰을 저장한 뒤에 한다 — 저장이 끝나기 전에는 판단도 다시 불러오기도 없다", async () => {
  const order = [];
  let releaseSave = () => {};
  let stored = null;
  const refreshStore = {
    saveRefreshToken: (t) => new Promise((r) => { releaseSave = () => { stored = t; order.push("saved"); r(true); }; }),
    loadRefreshToken: async () => stored,
    clearRefreshToken: async () => { stored = null; },
  };
  const { requests, T } = countDrive();
  const { machine, drain, stubs, sessionStorage, logEntries } = loadMachine({
    accounts: { hash: "h:other", email: "other@example.com" },
    overrideStubs: { T, refreshStore },
    machineOpts: { reloadApp: () => { order.push("reload"); }, askAccountSwitch: async () => "switch" },
  });
  void machine.acceptRedirectCode("code", "verifier");
  await drain(10);
  assert.equal(stubs.A.calls.decide.length, 0, "갱신 토큰을 저장하기 전에는 판단하지 않는다");
  assert.deepEqual(stubs.A.calls.replaceWith, []);
  assert.deepEqual(order, []);
  releaseSave();
  await drain(10);
  assert.deepEqual(order, ["saved", "reload"], "저장한 뒤에 바꾸고 다시 불러온다");
  assert.equal(stored, "test-refresh", "바꾼 뒤에도 로그인이 남는다");
  assert.deepEqual(stubs.A.calls.replaceWith, [["h:test-sub", "test@example.com"]]);
  assert.equal(sessionStorage.getItem(NOTICE_KEY), "switched", "다시 불러온 뒤의 알림 표시");
  assert.deepEqual(requests, [], "바꾸는 사이클은 드라이브에 요청하지 않는다");
  assertNoAccountInLog(logEntries, ["test-sub", "h:other"]);
});

test("103. 기억한 계정이 없으면 묻지 않고 합친다", async () => {
  let asks = 0;
  const { requests, T } = countDrive();
  const { machine, drain, stubs, logEntries, reloads } = loadMachine({
    accounts: { hash: null, email: "", firstDecision: "adopt" },
    overrideStubs: { T },
    machineOpts: { askAccountSwitch: async () => { asks++; return "switch"; } },
  });
  await machine.acceptRedirectCode("code", "verifier");
  await drain(10);
  assert.equal(asks, 0, "묻지 않는다");
  assert.deepEqual(stubs.A.calls.adopt, [["h:test-sub", "test@example.com"]]);
  assert.equal(stubs.A.state.hash, "h:test-sub");
  assert.deepEqual(requests, ["find", "upload"], "지금처럼 이 기기의 데이터를 올린다");
  assert.equal(reloads.count, 0);
  assert.deepEqual(accountEvents(logEntries).map((e) => e.event), ["ACCOUNT_ADOPT"]);
  assertNoAccountInLog(logEntries);
});

test("104. 다른 계정 → 바꾸기: 창이 떠 있는 동안 드라이브에 요청하지 않고, 바꾸고 다시 불러온다", async () => {
  const { requests, T } = countDrive();
  const { ask, askAccountSwitch } = heldAsk();
  const h = loadMachine({
    initialRefreshToken: "rt-x",
    accounts: { hash: "h:other", email: "other@example.com" },
    overrideStubs: { T },
    machineOpts: { askAccountSwitch },
  });
  h.machine.enable();
  await h.drain(10);
  assert.deepEqual(ask.asked, [{ fromEmail: "other@example.com", toEmail: "test@example.com" }], "앞 계정과 새 계정의 이메일");
  assert.equal(h.stubs.A.calls.lock, 1, "판단과 확인은 잠금 안에서 한다");
  h.machine.requestSync();
  h.machine.requestSync({ pull: true, throttleMs: 30_000 });
  h.machine.requestSync({ throttleMs: 15_000 });
  await h.drain(10);
  assert.deepEqual(requests, [], "창이 떠 있는 동안 드라이브에 요청하지 않는다");
  assert.deepEqual(h.stubs.A.calls.replaceWith, []);
  ask.answer("switch");
  await h.drain(10);
  assert.deepEqual(h.stubs.A.calls.replaceWith, [["h:test-sub", "test@example.com"]]);
  assert.equal(h.reloads.count, 1, "다시 불러온다");
  assert.equal(h.sessionStorage.getItem(NOTICE_KEY), "switched");
  h.machine.requestSync();
  await h.drain(5);
  assert.deepEqual(requests, [], "드라이브에 요청하지 않는다");
  assert.ok(!h.logEntries.some((e) => e.event === "SYNC_DONE"));
  assert.deepEqual(accountEvents(h.logEntries).map((e) => [e.event, e.answer]), [["ACCOUNT_ASK", "switch"]]);
  assertNoAccountInLog(h.logEntries, ["test-sub", "h:other"]);
});

test("105. 다른 계정 → 취소: 그 로그인을 버린다 — 「파일 유지」처럼 로그아웃하되 토큰 취소는 보내지 않고, 데이터와 기억한 계정은 그대로, 드라이브 요청 없음", async () => {
  for (const close of ["취소", "닫기"]) {
    const { requests, T } = countDrive();
    const revoked = [];
    const snackbar = [];
    const saves = { count: 0 };
    const { ask, askAccountSwitch } = heldAsk();
    const h = loadMachine({
      initialRefreshToken: "rt-x",
      initialStorage: { "bible-drive-sync-updated": "1" },
      accounts: { hash: "h:other", email: "" },
      overrideStubs: {
        T: { ...T, revokeToken: (t) => { revoked.push(t); } },
        V2: { saveLocal: () => { saves.count++; return "saved"; }, applyToLegacyKeys: () => { saves.count++; return []; } },
      },
      machineOpts: { askAccountSwitch },
    });
    h.ctx._showSyncSnackbar = (msg) => { snackbar.push(msg); };
    h.machine.enable();
    await h.drain(10);
    assert.deepEqual(ask.asked, [{ fromEmail: null, toEmail: "test@example.com" }], `${close}: 앞 계정의 이메일을 모르면 null`);
    const token = h.machine.getToken();
    ask.answer(null);   // 취소, 닫기, 바깥 누르기, Escape는 모두 null이다(account-ui.js)
    await h.drain(10);
    assert.equal(h.machine.getState(), "DISABLED", close);
    assert.equal(h.machine.isAuthenticated(), false, `${close}: 토큰을 버린다`);
    assert.equal(h.refreshStore._peek(), null, `${close}: 저장한 갱신 토큰도 지운다`);
    assert.deepEqual(revoked, [], `${close}: 구글에 토큰 취소를 보내지 않는다(그 계정의 다른 기기 로그인을 풀 수 있다)`);
    assert.notEqual(token, null);
    assert.equal(h.localStorage.getItem(SYNC_ENABLED_KEY), "0", `${close}: 동기화를 끈다`);
    assert.equal(h.localStorage.getItem("bible-drive-sync-email"), null);
    assert.equal(h.localStorage.getItem("bible-drive-sync-updated"), null);
    assert.deepEqual(h.stubs.A.state.hash, "h:other", `${close}: 기억한 계정은 그대로`);
    assert.deepEqual(h.stubs.A.calls.replaceWith, []);
    assert.deepEqual(h.stubs.A.calls.adopt, []);
    assert.equal(saves.count, 0, `${close}: 데이터를 쓰지 않는다`);
    assert.deepEqual(requests, [], `${close}: 드라이브에 요청하지 않는다`);
    assert.equal(h.reloads.count, 0);
    assert.deepEqual(snackbar, [SWITCH_CANCELLED_TEXT]);
    assert.ok(h.logEntries.some((e) => e.event === "SIGN_OUT"), "연결 해제와 같은 길");
    assert.deepEqual(accountEvents(h.logEntries).map((e) => [e.event, e.answer]), [["ACCOUNT_ASK", "cancel"]]);
    // 그 세션을 멈추지 않는다: 다시 로그인하면 다시 묻는다.
    h.localStorage.setItem(SYNC_ENABLED_KEY, "1");
    void h.machine.acceptRedirectCode("code", "verifier");
    await h.drain(10);
    assert.equal(ask.asked.length, 2, `${close}: 다시 로그인하면 다시 묻는다`);
    assertNoAccountInLog(h.logEntries, ["test-sub", "h:other"]);
  }
});

test("106. 바꾸지 못하면 그 세션은 동기화하지 않고 알린다", async () => {
  const { requests, T } = countDrive();
  const snackbar = [];
  const failed = loadMachine({
    initialRefreshToken: "rt-x",
    accounts: { hash: "h:other", replaceFails: true },
    overrideStubs: { T },
    machineOpts: { askAccountSwitch: async () => "switch" },
  });
  failed.ctx._showSyncSnackbar = (msg) => { snackbar.push(msg); };
  failed.machine.enable();
  await failed.drain(10);
  assert.equal(failed.reloads.count, 0);
  assert.equal(failed.sessionStorage.getItem(NOTICE_KEY), null);
  assert.deepEqual(snackbar, [SWITCH_FAILED_TEXT]);
  assert.ok(failed.logEntries.some((e) => e.kind === "ERROR" && e.event === "ACCOUNT_FAIL" && e.reason === "replace"));
  assert.ok(!failed.logEntries.some((e) => e.event === "SYNC_DONE"));
  failed.machine.requestSync();
  await failed.drain(5);
  assert.deepEqual(requests, [], "그 세션에서는 동기화하지 않는다");
  assert.deepEqual(failed.stubs.A.calls.replaceWith, [["h:test-sub", "test@example.com"]], "다시 바꾸지도 않는다");
  assertNoAccountInLog(failed.logEntries, ["test-sub", "h:other"]);
});

test("107. userinfo 실패 — 401은 재인증, 503과 시간 초과는 다시 시도해 다시 요청, sub이 없으면 멈춘다. 병합하지 않고 이메일을 덮지 않는다", async () => {
  const merges = { count: 0 };
  const V2 = { mergeDocs: (l) => { merges.count++; return l; }, saveLocal: () => { merges.count++; return "saved"; } };

  // 401: 지금의 재인증 경로(SYNC_FAIL "401" → 조용한 갱신 → 새 토큰)로 가고, 새 토큰의 userinfo로 판단한다.
  {
    const { requests, T } = countDrive();
    const tokens = [];
    const results = [{ ok: false, status: 401, email: null, sub: null }, { ok: true, status: 200, email: "test@example.com", sub: "test-sub" }];
    const { machine, drain, logEntries, refreshStore } = loadMachine({
      initialRefreshToken: "rt-x",
      overrideStubs: { T: { ...T, fetchUserInfo: async (t) => { tokens.push(t); return results.shift(); } }, V2 },
    });
    machine.enable();
    await drain(15);
    assert.ok(logEntries.some((e) => e.event === "ACCOUNT_FAIL" && e.reason === "userinfo_401"));
    assert.ok(logEntries.some((e) => e.event === "REAUTH"), "재인증 경로");
    assert.equal(refreshStore._calls.load, 2, "조용한 갱신을 한 번 더 했다");
    assert.equal(tokens.length, 2, "새 토큰의 userinfo를 요청한다");
    assert.ok(requests.includes("upload"), "새 토큰으로 판단한 뒤 동기화한다");
  }

  // 503과 시간 초과(status 0): 네트워크 실패처럼 다시 시도하고, 다음 사이클이 userinfo를 다시 요청한다.
  for (const status of [503, 0]) {
    const { requests, T } = countDrive();
    const results = [{ ok: false, status, email: null, sub: null }, { ok: true, status: 200, email: "test@example.com", sub: "test-sub" }];
    let calls = 0;
    merges.count = 0;
    const { machine, drain, fireAllTimers, logEntries, localStorage } = loadMachine({
      initialRefreshToken: "rt-x",
      useRealTimers: false,
      initialStorage: { "bible-drive-sync-email": "keep@example.com" },
      overrideStubs: { T: { ...T, fetchUserInfo: async () => { calls++; return results.shift(); } }, V2 },
    });
    machine.enable();
    await drain(10);
    assert.ok(logEntries.some((e) => e.event === "ACCOUNT_FAIL" && e.reason === `userinfo_${status}`), `ACCOUNT_FAIL userinfo_${status}`);
    assert.ok(logEntries.some((e) => e.event === "RETRY_SCHEDULED"), `${status}: 다시 시도를 예약한다`);
    assert.deepEqual(requests, []);
    assert.equal(merges.count, 0, "병합하지 않는다");
    assert.equal(localStorage.getItem("bible-drive-sync-email"), "keep@example.com", "실패하면 이메일을 덮지 않는다");
    fireAllTimers();
    await drain(10);
    assert.equal(calls, 2, `${status}: 다음 사이클이 userinfo를 다시 요청한다`);
    assert.ok(requests.includes("upload"), `${status}: 받으면 동기화한다`);
    assert.equal(localStorage.getItem("bible-drive-sync-email"), "test@example.com", "받았을 때만 이메일을 쓴다");
  }

  // 200에 sub이 없다: 그 세션은 동기화하지 않고 다시 요청하지도 않는다.
  {
    const { requests, T } = countDrive();
    let calls = 0;
    merges.count = 0;
    const { machine, drain, fireAllTimers, logEntries, stubs } = loadMachine({
      initialRefreshToken: "rt-x",
      useRealTimers: false,
      overrideStubs: { T: { ...T, fetchUserInfo: async () => { calls++; return { ok: true, status: 200, email: "test@example.com", sub: null }; } }, V2 },
    });
    machine.enable();
    await drain(10);
    assert.ok(logEntries.some((e) => e.kind === "ERROR" && e.event === "ACCOUNT_FAIL" && e.reason === "no_sub"));
    fireAllTimers();
    machine.requestSync();
    await drain(10);
    assert.equal(calls, 1, "다시 요청하지 않는다");
    assert.deepEqual(requests, []);
    assert.equal(stubs.A.calls.decide.length, 0);
    assert.equal(merges.count, 0);
    assert.ok(!logEntries.some((e) => e.event === "SYNC_DONE"));
  }
});

test("108. 사이클 중 계정이 바뀌면 올리지 않고 다시 불러온다 — 올리기 직전과 사이클을 시작할 때 본다", async () => {
  // 새 파일 만들기 직전: 파일 찾기를 기다리는 사이 다른 탭이 계정을 바꿨다.
  {
    const uploads = [];
    const h = loadMachine({
      initialRefreshToken: "rt-x",
      overrideStubs: {
        T: {
          findSyncFileId: async () => { h.stubs.A.state.hash = "h:other"; return { fileId: null, fileIds: [], status: 200 }; },
          uploadSyncFile: async () => { uploads.push(1); return { ok: true, status: 200, etag: '"e1"' }; },
        },
      },
    });
    h.machine.enable();
    await h.drain(10);
    assert.deepEqual(uploads, [], "올리지 않는다");
    assert.equal(h.reloads.count, 1, "다시 불러온다");
    assert.ok(h.logEntries.some((e) => e.event === "ACCOUNT_MISMATCH"));
    assert.ok(!h.logEntries.some((e) => e.event === "SYNC_DONE"));
  }

  // 병합 뒤 올리기 직전: 내려받는 사이 계정이 바뀌었다.
  {
    const uploads = [];
    const h = loadMachine({
      initialRefreshToken: "rt-x",
      initialStorage: { [CACHE_FILE_ID_KEY]: "fid-cached", [CACHE_ETAG_KEY]: '"e-cached"', [CACHE_SYNCED_HASH_KEY]: "0" },
      overrideStubs: {
        T: {
          downloadSyncFile: async () => {
            h.stubs.A.state.hash = "h:other";
            return { doc: { ...localDoc("remote"), schemaVersion: 2, deviceId: "remote" }, etag: '"e-remote"', status: 200 };
          },
          uploadSyncFile: async () => { uploads.push(1); return { ok: true, status: 200, etag: '"e-new"' }; },
        },
        V2: { mergeDocs: remoteChangeMerge },
      },
    });
    h.machine.enable();
    await h.drain(10);
    assert.ok(h.logEntries.some((e) => e.event === "MERGE"), "병합까지는 했다");
    assert.deepEqual(uploads, [], "올리지 않는다");
    assert.equal(h.reloads.count, 1);
  }

  // 판단을 마친 토큰의 다음 사이클: 시작할 때 계정이 다르면(또는 이 페이지가 쓸 수 없으면) 드라이브에 요청하지 않는다.
  for (const change of ["active", "writable"]) {
    const { requests, T } = countDrive();
    const h = loadMachine({ initialRefreshToken: "rt-x", overrideStubs: { T } });
    h.machine.enable();
    await h.drain(10);
    assert.ok(requests.includes("upload"), "첫 사이클은 동기화한다");
    requests.length = 0;
    if (change === "active") h.stubs.A.state.hash = "h:other";
    else h.stubs.A.state.writable = false;
    h.machine.requestSync();
    await h.drain(10);
    assert.deepEqual(requests, [], `${change}: 드라이브 요청이 없다`);
    assert.equal(h.reloads.count, 1, `${change}: 다시 불러온다`);
    assert.equal(h.stubs.A.calls.decide.length, 1, "다시 판단하지 않는다");
    assertNoAccountInLog(h.logEntries, ["test-sub", "h:other"]);
  }
});

test("109. 판단을 기다리는 동안 로그아웃하면 사이클이 멈춘다", async () => {
  const { requests, T } = countDrive();
  const { held, fetchUserInfo } = heldUserInfo();
  const { machine, drain, stubs, logEntries } = loadMachine({ initialRefreshToken: "rt-x", overrideStubs: { T: { ...T, fetchUserInfo } } });
  machine.enable();
  await drain(5);
  assert.equal(machine.getState(), "SYNCING");
  machine.disable();
  held.release();
  await drain(10);
  assert.deepEqual(requests, []);
  assert.equal(stubs.A.calls.decide.length, 0, "판단하지 않는다");
  assert.equal(machine.getState(), "DISABLED");
  assert.ok(logEntries.some((e) => e.event === "SYNC_ABORTED" && e.at === "userinfo"));
});

test("110. 같은 계정의 토큰은 묻지도 바꾸지도 않는다", async () => {
  let asks = 0;
  const { requests, T } = countDrive();
  const { machine, drain, stubs, logEntries, reloads } = loadMachine({
    initialRefreshToken: "rt-x",
    overrideStubs: { T },
    machineOpts: { askAccountSwitch: async () => { asks++; return "switch"; } },
  });
  machine.enable();
  await drain(10);
  assert.equal(asks, 0);
  assert.deepEqual(stubs.A.calls.replaceWith, []);
  assert.deepEqual(stubs.A.calls.adopt, []);
  assert.equal(reloads.count, 0);
  assert.deepEqual(requests, ["find", "upload"]);
  assert.deepEqual(accountEvents(logEntries).map((e) => e.event), ["ACCOUNT_SAME"]);
  assertNoAccountInLog(logEntries);
});

test("111. 합친 계정을 저장하지 못하면 그 세션은 동기화하지 않는다 — 다음 로그인이 다른 계정이어도 다시 합치지 않게", async () => {
  const { requests, T } = countDrive();
  const { machine, drain, logEntries } = loadMachine({
    initialRefreshToken: "rt-x",
    accounts: { hash: null, firstDecision: "adopt", adoptFails: true },
    overrideStubs: { T },
  });
  machine.enable();
  await drain(10);
  assert.ok(logEntries.some((e) => e.kind === "ERROR" && e.event === "ACCOUNT_FAIL" && e.reason === "adopt"));
  machine.requestSync();
  await drain(5);
  assert.deepEqual(requests, [], "동기화하지 않는다");
});

// ── 112-115: 업데이트 전의 로그인과 바꾼 뒤(ADR-082 §1-§3) ──────────────────────────────────────────
// 실제 store-v2.js, accounts.js, state-machine.js를 페이지마다 싣고 저장소를 함께 쓰는 하네스(loadAccountPage)로 본다.

const OLD_DOC_KEY = "bible-bookmarks-v2";
const ACCOUNT_KEY = "bible-sync-account";
// 옛 버전의 기기: A의 데이터. 로그인해 있었으면 동기화 켜짐과 A의 이메일이 있다.
const oldDevice = ({ signedIn }) => ({
  ...(signedIn ? { [SYNC_ENABLED_KEY]: "1", "bible-drive-sync-email": "A@example.com" } : { [SYNC_ENABLED_KEY]: "0" }),
  "bible-sync-meta": JSON.stringify({ schemaVersion: 2, deviceId: "dev-1" }),
  "bible-drive-base-ids": "{}",
  [OLD_DOC_KEY]: JSON.stringify({
    schemaVersion: 2,
    bookmarks: { items: { "bm-old": { id: "bm-old", type: "bookmark", label: "OLD-ACCOUNT", _u: 5 } }, tombstones: {} },
    settings: {}, lastRead: { v: null, _u: 0 },
    reading: { counts: { "dev-1": { gen: [1] }, "dev-0": { exo: [1] } } },
  }),
});
/** @param {ReturnType<typeof makeAccountWorld>} world @param {string} sub */
const oldDataIn = (world, sub) => world.uploads.filter((u) => u.sub === sub && Object.hasOwn(u.payload.bookmarks?.items ?? {}, "bm-old"));
const hashOf = (sub) => createHash("sha256").update(sub).digest("hex").slice(0, 32);

test("112. 옛 버전에서 로그인한 채 업데이트한 기기: 같은 계정이면 묻지 않고 합치고, 로그아웃한 기기는 어느 계정이든 합친다", async () => {
  // A로 로그인해 있었다: 갱신 토큰으로 조용히 받은 토큰의 userinfo 이메일이 같다.
  {
    const world = makeAccountWorld();
    world.refresh.token = "rt:A";
    world.userinfo.hook = async (token) => ({ ok: true, status: 200, email: "a@EXAMPLE.com", sub: world.subOf(token) });
    let asks = 0;
    const p = loadAccountPage({ world, initialStorage: oldDevice({ signedIn: true }), askAccountSwitch: async () => { asks++; return null; } });
    startAccountPage(p);
    assert.deepEqual(JSON.parse(p.localStorage.getItem(ACCOUNT_KEY)), { hash: null, email: "A@example.com" });
    p.machine.enable();
    await p.settle();
    assert.equal(asks, 0, "묻지 않는다");
    assert.equal(oldDataIn(world, "A").length, 1, "A의 데이터를 A에 올린다");
    assert.deepEqual(JSON.parse(p.localStorage.getItem(ACCOUNT_KEY)), { hash: hashOf("A"), email: "a@EXAMPLE.com" });
    assert.equal(JSON.parse(p.localStorage.getItem("bible-sync-meta")).deviceId, "dev-1", "기기 식별자를 이어 간다");
  }
  // 옛 버전에서 로그아웃한 기기(이메일이 없다): 흔적이 있어도 처음 로그인한 계정에 묻지 않고 합친다(지금 운영과 같다).
  {
    const world = makeAccountWorld();
    let asks = 0;
    const p = loadAccountPage({ world, initialStorage: oldDevice({ signedIn: false }), askAccountSwitch: async () => { asks++; return null; } });
    startAccountPage(p);
    p.localStorage.setItem(SYNC_ENABLED_KEY, "1");
    await p.machine.acceptRedirectCode("code:B", "v");
    await p.settle();
    assert.equal(asks, 0);
    assert.equal(oldDataIn(world, "B").length, 1);
    assert.equal(JSON.parse(p.localStorage.getItem(ACCOUNT_KEY)).hash, hashOf("B"));
  }
});

test("113. 옛 버전의 A 기기에서 B로 로그인: 묻고, 취소하면 아무것도 바뀌지 않고, 다시 로그인해 바꾸면 B의 데이터만 남는다", async () => {
  const world = makeAccountWorld();
  world.drive.set("B", { fileId: "file-B", v: 1, doc: {
    schemaVersion: 2, deviceId: "dev-B",
    bookmarks: { items: { "bm-B": { id: "bm-B", type: "bookmark", label: "B", _u: 9, parentId: null, _order: 0 } }, tombstones: {} },
    settings: {}, lastRead: { v: null, _u: 0 },
  } });
  const answers = [null, "switch"];
  const asked = [];
  const ask = async (args) => { asked.push(JSON.parse(JSON.stringify(args))); return answers.shift() ?? null; };
  const p1 = loadAccountPage({ world, initialStorage: oldDevice({ signedIn: true }), askAccountSwitch: ask });
  startAccountPage(p1);
  const before = p1.localStorage.getItem(OLD_DOC_KEY);
  p1.localStorage.setItem(SYNC_ENABLED_KEY, "1");
  await p1.machine.acceptRedirectCode("code:B", "v");
  await p1.settle();
  assert.deepEqual(asked, [{ fromEmail: "A@example.com", toEmail: "B@example.com" }]);
  // 취소: 그 로그인을 버린다.
  assert.equal(p1.machine.getState(), "DISABLED");
  assert.equal(world.refresh.token, null, "B의 갱신 토큰을 지운다");
  assert.deepEqual(world.revoked, [], "구글에 토큰 취소를 보내지 않는다");
  assert.deepEqual(world.requests, [], "드라이브에 요청하지 않는다");
  assert.equal(p1.localStorage.getItem(OLD_DOC_KEY), before, "데이터는 그대로");
  assert.deepEqual(JSON.parse(p1.localStorage.getItem(ACCOUNT_KEY)), { hash: null, email: "A@example.com" }, "기억한 계정도 그대로");
  assert.deepEqual(p1.snackbar, [SWITCH_CANCELLED_TEXT]);

  // 다시 B로 로그인해 바꾼다.
  p1.localStorage.setItem(SYNC_ENABLED_KEY, "1");
  const p2 = loadAccountPage({ world, shareWith: p1, askAccountSwitch: ask });
  startAccountPage(p2);
  await p2.machine.acceptRedirectCode("code:B", "v");
  await p2.settle();
  assert.equal(asked.length, 2);
  assert.equal(p2.reloads.count, 1);
  assert.deepEqual(world.requests, [], "바꾸는 사이클도 드라이브에 요청하지 않는다");
  assert.equal(p2.localStorage.getItem(OLD_DOC_KEY), null, "A의 데이터를 지웠다");
  assert.notEqual(JSON.parse(p2.localStorage.getItem("bible-sync-meta")).deviceId, "dev-1", "새 기기 식별자");
  assert.deepEqual(JSON.parse(p2.localStorage.getItem(ACCOUNT_KEY)), { hash: hashOf("B"), email: "B@example.com" });
  assert.equal(world.refresh.token, "rt:B", "로그인은 남는다");

  // 다시 불러온 페이지: B의 갱신 토큰으로 받고, 같은 계정이라 묻지 않고 B의 데이터를 받는다.
  const p3 = loadAccountPage({ world, shareWith: p1, askAccountSwitch: ask });
  startAccountPage(p3);
  p3.machine.enable();
  await p3.settle();
  assert.equal(asked.length, 2, "다시 묻지 않는다");
  assert.deepEqual(oldDataIn(world, "B"), [], "A의 옛 데이터가 B에 가지 않는다");
  const items = JSON.parse(p3.localStorage.getItem(OLD_DOC_KEY)).bookmarks.items;
  assert.deepEqual(Object.keys(items), ["bm-B"], "B의 데이터만 있다");
  assert.equal(p3.ctx.sessionStorage.getItem(NOTICE_KEY), "switched", "알림은 다시 불러온 페이지가 띄운다(account-ui.js)");
  assertNoAccountInLog([...p1.logEntries, ...p2.logEntries, ...p3.logEntries], ["rt:", hashOf("A"), hashOf("B")]);
});

test("114. 다른 탭에서 바꾸기 전에 보낸 올리기가 바꾼 뒤에 끝나도 동기화 캐시에 A의 파일을 적지 않는다", async () => {
  const world = makeAccountWorld();
  const bm = (id) => [{ type: "bookmark", id, bookId: "gen", chapter: 1, verse: 1, label: id }];
  let p = loadAccountPage({ world });
  startAccountPage(p);
  p.store.saveBookmarks(bm("bm-A"));
  // A로 로그인한다.
  p = loadAccountPage({ world, shareWith: p });
  p.localStorage.setItem(SYNC_ENABLED_KEY, "1");
  startAccountPage(p);
  await p.machine.acceptRedirectCode("code:A", "v");
  await p.settle();
  // 둘째 탭이 올리기를 보내고, 그 응답이 늦는다.
  const t2 = loadAccountPage({ world, shareWith: p });
  startAccountPage(t2);
  t2.machine.enable();
  await t2.settle();
  /** @type {() => void} */
  let release = () => {};
  const upload = t2.ctx.syncTransport.uploadSyncFile;
  t2.ctx.syncTransport.uploadSyncFile = (...args) => new Promise((r) => { release = () => r(upload(...args)); });
  t2.store.saveBookmarks(bm("bm-A2"));
  t2.machine.requestSync();
  await t2.settle();
  // 첫 탭에서 로그아웃하고 B로 로그인해 바꾼다.
  p.machine.signOut();
  const pb = loadAccountPage({ world, shareWith: p, askAccountSwitch: async () => "switch" });
  pb.localStorage.setItem(SYNC_ENABLED_KEY, "1");
  startAccountPage(pb);
  await pb.machine.acceptRedirectCode("code:B", "v");
  await pb.settle();
  assert.equal(pb.reloads.count, 1, "바꿨다");
  release();
  await t2.settle();
  assert.equal(pb.localStorage.getItem(CACHE_FILE_ID_KEY), null, "B의 캐시가 A의 파일을 가리키지 않는다");
  assert.equal(pb.localStorage.getItem(CACHE_ETAG_KEY), null);
});

test("115. 바꾸기가 지운 뒤 계정을 적지 못하면 알리고, 다음 로그인이 다시 확인해 섞이지 않는다", async () => {
  const world = makeAccountWorld();
  const p1 = loadAccountPage({ world, initialStorage: {
    ...oldDevice({ signedIn: true }), [ACCOUNT_KEY]: JSON.stringify({ hash: hashOf("A"), email: "A@example.com" }),
  }, askAccountSwitch: async () => "switch" });
  startAccountPage(p1);
  // 저장 공간이 꽉 차 기억한 계정을 적지 못한다(지우기는 된다).
  const setItem = p1.localStorage.setItem;
  p1.localStorage.setItem = (k, v) => { if (k === ACCOUNT_KEY) throw new Error("QuotaExceededError"); setItem(k, v); };
  p1.localStorage.setItem(SYNC_ENABLED_KEY, "1");
  await p1.machine.acceptRedirectCode("code:B", "v");
  await p1.settle();
  assert.deepEqual(p1.snackbar, [SWITCH_FAILED_TEXT]);
  assert.equal(p1.reloads.count, 0);
  assert.equal(p1.localStorage.getItem(OLD_DOC_KEY), null, "지우기까지는 했다");
  assert.equal(JSON.parse(p1.localStorage.getItem(ACCOUNT_KEY)).hash, hashOf("A"), "기억한 계정은 A 그대로");
  assert.deepEqual(world.requests, []);
  p1.localStorage.setItem = setItem;
  // 다음에 앱을 열면 B의 갱신 토큰이 남아 있지만 다시 확인한다.
  let asks = 0;
  const p2 = loadAccountPage({ world, shareWith: p1, askAccountSwitch: async () => { asks++; return null; } });
  startAccountPage(p2);
  p2.machine.enable();
  await p2.settle();
  assert.equal(asks, 1, "다시 확인한다");
  assert.deepEqual(world.requests, [], "확인 전에는 B의 드라이브에 요청하지 않는다");
});

// 드라이브 파일 하나: 그 계정의 책갈피 하나.
const fileOf = (sub, items) => ({ fileId: `file-${sub}`, v: 1, doc: {
  schemaVersion: 2, deviceId: `dev-${sub}`,
  bookmarks: { items, tombstones: {} }, settings: {}, lastRead: { v: null, _u: 0 },
} });
const bookmarkItem = (id, _u) => ({ [id]: { id, type: "bookmark", label: id, _u, parentId: null, _order: 0 } });

test("116. 「파일도 삭제」는 토큰의 계정을 기억한 계정으로 판단하기 전에는 드라이브에 요청하지 않는다 — 설정에는 A가 보이고 토큰은 B다", async () => {
  const world = makeAccountWorld();
  world.drive.set("B", fileOf("B", bookmarkItem("bm-B", 9)));
  // 이 버전에서 A와 동기화한 기기. A의 갱신 토큰이 죽어(NEEDS_CONSENT) 이메일만 남았다.
  const p = loadAccountPage({ world, initialStorage: {
    [ACCOUNT_KEY]: JSON.stringify({ hash: hashOf("A"), email: "A@example.com" }),
    "bible-drive-sync-email": "A@example.com",
    [SYNC_ENABLED_KEY]: "1",
  }, askAccountSwitch: async () => null });
  startAccountPage(p);
  const deleted = [];
  p.ctx.syncTransport.deleteSyncFile = async (token, id) => { deleted.push({ sub: world.subOf(token), id }); return { ok: true, status: 204 }; };
  // userinfo가 답하지 않아(503) 계정을 판단하지 못했다.
  world.userinfo.hook = async () => ({ ok: false, status: 503, email: null, sub: null });
  await p.machine.acceptRedirectCode("code:B", "v");   // 구글 계정 선택 화면에서 B를 골랐다
  await p.settle();
  assert.equal(p.machine.isAuthenticated(), true);
  assert.equal(p.machine.getEmail(), "A@example.com", "설정에는 「계정: A@example.com」");
  world.requests.length = 0;
  assert.equal(await p.machine.deleteRemoteFile({ refreshToken: world.refresh.token }), false, "지웠는지 알 수 없다(안내가 남는다)");
  assert.deepEqual(deleted, [], "B의 파일을 지우지 않는다");
  assert.deepEqual(world.requests, [], "드라이브에 요청하지 않는다");
  assert.ok(world.drive.has("B"));
  assert.equal(p.machine.isAuthenticated(), false, "동기화는 멈춘다");
  assert.deepEqual(world.revoked.map(world.subOf), ["B"], "연결 해제는 이 페이지의 로그인을 해제한다(뒤따르는 signOut에는 토큰이 없다)");
  assert.ok(p.logEntries.some((e) => e.event === "DELETE_UNCONFIRMED" && e.reason === "account_unsettled"));
});

test("117. 「파일도 삭제」의 401 갱신은 다른 계정의 갱신 토큰(다른 탭의 B 로그인)을 쓰지 않는다", async () => {
  const world = makeAccountWorld();
  world.drive.set("A", fileOf("A", bookmarkItem("bm-A", 5)));
  world.drive.set("B", fileOf("B", bookmarkItem("bm-B", 9)));
  // 탭 1: A와 동기화했다.
  const t1 = loadAccountPage({ world, initialStorage: { [SYNC_ENABLED_KEY]: "1" } });
  startAccountPage(t1);
  await t1.machine.acceptRedirectCode("code:A", "v");
  await t1.settle();
  assert.equal(t1.accounts.read().hash, hashOf("A"));
  // 그 뒤 A의 액세스 토큰이 만료됐다(401).
  const deleted = [];
  const T = t1.ctx.syncTransport;
  for (const k of ["findSyncFileId", "deleteSyncFile"]) {
    const orig = T[k];
    T[k] = async (token, ...rest) => {
      if (world.subOf(token) === "A") return { ok: false, status: 401, fileId: null, fileIds: [] };
      if (k === "deleteSyncFile") { deleted.push({ sub: world.subOf(token), id: rest[0] }); return { ok: true, status: 204 }; }
      return orig(token, ...rest);
    };
  }
  // 탭 2에서 B로 로그인해 B의 갱신 토큰을 저장했고, 바꿀지 묻는 창이 아직 떠 있다.
  let asked = false;
  const t2 = loadAccountPage({ world, shareWith: t1, askAccountSwitch: () => { asked = true; return new Promise(() => {}); } });
  startAccountPage(t2);
  await t2.machine.acceptRedirectCode("code:B", "v");
  await t2.settle();
  assert.ok(asked, "탭 2가 묻는다");
  assert.equal(world.refresh.token, "rt:B");
  // 탭 1은 아직 A로 연결되어 있다. 「파일도 삭제」(drive-sync.js가 IndexedDB의 갱신 토큰을 넘긴다).
  const revokedBefore = world.revoked.length;
  assert.equal(await t1.machine.deleteRemoteFile({ refreshToken: world.refresh.token }), false, "401 — 지웠는지 알 수 없다");
  assert.deepEqual(deleted, [], "B의 파일을 지우지 않는다");
  assert.ok(world.drive.has("B"));
  assert.ok(!world.revoked.slice(revokedBefore).some((t) => world.subOf(t) === "B"), "다른 탭의 B 로그인을 취소하지 않는다");
  assert.ok(t1.logEntries.some((e) => e.event === "DELETE_UNCONFIRMED" && e.reason === "lookup_http_401"));
});

test("118. 옛 버전에서 A로 로그인한 채 업데이트한 기기: userinfo에 이메일이 없으면 묻지 않고 그 세션은 동기화하지 않는다", async () => {
  const world = makeAccountWorld();
  world.refresh.token = "rt:A";
  world.userinfo.hook = async (token) => ({ ok: true, status: 200, email: null, sub: world.subOf(token) });
  const asked = [];
  const p = loadAccountPage({ world, initialStorage: oldDevice({ signedIn: true }), askAccountSwitch: async (a) => { asked.push(a); return null; } });
  startAccountPage(p);
  const before = p.localStorage.getItem(OLD_DOC_KEY);
  p.machine.enable();
  await p.settle();
  assert.deepEqual(asked, [], "같은 사람에게 데이터를 바꿀지 묻지 않는다");
  assert.deepEqual(world.requests, [], "드라이브에 요청하지 않는다");
  assert.equal(world.refresh.token, "rt:A", "로그인은 그대로");
  assert.equal(p.localStorage.getItem(OLD_DOC_KEY), before, "데이터는 그대로");
  assert.deepEqual(JSON.parse(p.localStorage.getItem(ACCOUNT_KEY)), { hash: null, email: "A@example.com" }, "기억한 계정도 그대로");
  assert.ok(p.logEntries.some((e) => e.event === "ACCOUNT_FAIL" && e.reason === "no_email"));
  p.machine.requestSync();
  await p.settle();
  assert.deepEqual(world.requests, [], "그 세션은 동기화하지 않는다");
});

test("119. 바꾼 뒤 다시 불러온 페이지는 B의 드라이브 데이터(책갈피, 폴더, 지운 표시, 설정, 읽던 위치)를 그대로 두고, A의 것은 B에 가지 않는다", async () => {
  const world = makeAccountWorld();
  world.drive.set("B", { fileId: "file-B", v: 1, doc: {
    schemaVersion: 2, deviceId: "dev-B",
    bookmarks: {
      items: {
        "f1": { id: "f1", type: "folder", name: "F", _u: 3, parentId: null, _order: 0 },
        "bm-B": { id: "bm-B", type: "bookmark", label: "B", bookId: "gen", chapter: 1, verse: 1, _u: 9, parentId: "f1", _order: 0 },
      },
      tombstones: { "bm-dead": 7 },
    },
    settings: { fontSize: { v: 22, _u: 100 }, theme: { v: "dark", _u: 0 } },
    lastRead: { v: { bookId: "exo", chapter: 3 }, _u: 50 },
    reading: { counts: { "dev-B": { gen: [2] } }, log: [[1000, "gen", 1, 60]] },
  } });
  const p1 = loadAccountPage({ world, initialStorage: {
    [ACCOUNT_KEY]: JSON.stringify({ hash: hashOf("A"), email: "A@example.com" }), [SYNC_ENABLED_KEY]: "1",
    "bible-font-size": "16", "bible-last-read": JSON.stringify({ bookId: "rev", chapter: 1 }),
  }, askAccountSwitch: async () => "switch" });
  startAccountPage(p1);
  p1.store.saveBookmarks([{ type: "bookmark", id: "bm-A", bookId: "rev", chapter: 1, verse: 1, label: "A" }]);
  await p1.machine.acceptRedirectCode("code:B", "v");
  await p1.settle();
  assert.equal(p1.reloads.count, 1);
  const p2 = loadAccountPage({ world, shareWith: p1 });
  startAccountPage(p2);
  p2.machine.enable();
  await p2.settle();
  const after = world.drive.get("B").doc;
  assert.deepEqual(Object.keys(after.bookmarks.items).sort(), ["bm-B", "f1"]);
  assert.equal(after.bookmarks.tombstones["bm-dead"], 7);
  assert.equal(after.settings.fontSize.v, 22);
  assert.deepEqual(after.lastRead.v, { bookId: "exo", chapter: 3 });
  const local = JSON.parse(p2.localStorage.getItem(OLD_DOC_KEY));
  assert.deepEqual(Object.keys(local.bookmarks.items).sort(), ["bm-B", "f1"]);
  assert.equal(p2.localStorage.getItem("bible-font-size"), "22");
  assert.ok(world.uploads.filter((u) => u.sub === "B").length <= 1);
  assert.ok(!world.uploads.some((u) => JSON.stringify(u.payload).includes("bm-A")), "A의 책갈피가 B에 가지 않는다");
});

test("120. 탭 2가 받기를 기다리는 사이 탭 1이 B로 바꾸면 탭 2는 아무것도 쓰지도 올리지도 않는다", async () => {
  const world = makeAccountWorld();
  world.drive.set("A", fileOf("A", bookmarkItem("bm-A0", 5)));
  world.drive.set("B", fileOf("B", bookmarkItem("bm-B", 9)));
  const t1 = loadAccountPage({ world, initialStorage: { [SYNC_ENABLED_KEY]: "1" } });
  startAccountPage(t1);
  await t1.machine.acceptRedirectCode("code:A", "v");
  await t1.settle();
  const t2 = loadAccountPage({ world, shareWith: t1 });
  startAccountPage(t2);
  t2.machine.enable();
  await t2.settle();
  // 탭 2: 이 기기의 편집을 올리는 사이클의 받기가 늦는다.
  let release = () => {};
  const dl = t2.ctx.syncTransport.downloadSyncFile;
  t2.ctx.syncTransport.downloadSyncFile = (...a) => new Promise((r) => { release = () => r(dl(...a)); });
  t2.store.saveBookmarks([{ type: "bookmark", id: "bm-A1", bookId: "gen", chapter: 1, verse: 1, label: "A1" }]);
  t2.localStorage.removeItem(CACHE_ETAG_KEY);
  t2.machine.requestSync();
  await t2.settle();
  // 탭 1: 로그아웃하고 B로 로그인해 바꾼다.
  t1.machine.signOut();
  const t1b = loadAccountPage({ world, shareWith: t1, askAccountSwitch: async () => "switch" });
  t1b.localStorage.setItem(SYNC_ENABLED_KEY, "1");
  startAccountPage(t1b);
  await t1b.machine.acceptRedirectCode("code:B", "v");
  await t1b.settle();
  assert.equal(t1b.reloads.count, 1);
  const uploadsBefore = world.uploads.length;
  release();
  await t2.settle();
  assert.equal(world.uploads.length, uploadsBefore, "탭 2는 올리지 않는다");
  assert.equal(t2.localStorage.getItem(OLD_DOC_KEY), null, "비운 기기에 탭 2가 문서를 쓰지 않는다");
  const t1c = loadAccountPage({ world, shareWith: t1 });
  startAccountPage(t1c);
  t1c.machine.enable();
  await t1c.settle();
  assert.deepEqual(Object.keys(world.drive.get("B").doc.bookmarks.items), ["bm-B"], "B의 데이터만 남는다");
});

test("121. 바꿀지 묻는 창의 취소는 구글 로그인을 해제하지 않는다 — 갱신 토큰은 지운다, 연결 해제의 「파일 유지」는 지금처럼 해제한다", async () => {
  const world = makeAccountWorld();
  const p = loadAccountPage({ world, initialStorage: {
    [ACCOUNT_KEY]: JSON.stringify({ hash: hashOf("A"), email: "A@example.com" }), [SYNC_ENABLED_KEY]: "1",
  }, askAccountSwitch: async () => null });
  startAccountPage(p);
  await p.machine.acceptRedirectCode("code:B", "v");
  await p.settle();
  assert.deepEqual(p.snackbar, [SWITCH_CANCELLED_TEXT]);
  assert.deepEqual(world.revoked, [], "취소는 토큰을 해제하지 않는다");
  assert.equal(world.refresh.token, null, "저장한 갱신 토큰은 지운다");
  assert.equal(p.machine.isAuthenticated(), false);
  assert.equal(p.machine.getState(), "DISABLED");
  // 같은 기기에서 A로 다시 로그인한 뒤 「파일 유지」로 연결을 해제하면 해제한다.
  p.localStorage.setItem(SYNC_ENABLED_KEY, "1");
  await p.machine.acceptRedirectCode("code:A", "v");
  await p.settle();
  const token = p.machine.getToken();
  assert.equal(world.subOf(token), "A");
  p.machine.signOut();
  assert.deepEqual(world.revoked, [token], "연결 해제는 해제한다");
  assert.equal(world.refresh.token, null);
});
