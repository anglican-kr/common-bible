// ── refresh-store.js unit tests ─────────────────────────────────────────────
// Run with: node --test tests/unit/refresh-store.test.js
//
// Each test loads a fresh refresh-store via loadRefreshStore() so the in-memory
// fake IDB is isolated. Real Node Web Crypto is used for AES-GCM so the
// extractable: false guarantee and round-trip semantics are genuinely
// exercised, not stubbed.

import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { loadRefreshStore } from "./harness.js";

const DB_NAME = "bible-drive-sync";
const KEYS_STORE = "keys";
const TOKENS_STORE = "tokens";
const KEY_ID = "aes";
const TOKEN_ID = "refresh";

// ── 기본 round-trip ──────────────────────────────────────────────────────────

test("1. save → load round-trip이 원문을 복원한다", async () => {
  const { store } = loadRefreshStore();
  await store.saveRefreshToken("rt-abc-123");
  const loaded = await store.loadRefreshToken();
  assert.equal(loaded, "rt-abc-123");
});

test("2. 토큰 미저장 상태에서 load → null", async () => {
  const { store } = loadRefreshStore();
  const loaded = await store.loadRefreshToken();
  assert.equal(loaded, null);
});

test("3. clear 후 load → null", async () => {
  const { store } = loadRefreshStore();
  await store.saveRefreshToken("rt-abc-123");
  await store.clearRefreshToken();
  const loaded = await store.loadRefreshToken();
  assert.equal(loaded, null);
});

test("4. save를 두 번 하면 두 번째 값이 우선", async () => {
  const { store } = loadRefreshStore();
  await store.saveRefreshToken("rt-old");
  await store.saveRefreshToken("rt-new");
  assert.equal(await store.loadRefreshToken(), "rt-new");
});

// ── 키 비추출성 (extractable: false) ─────────────────────────────────────────

test("5. 저장된 AES-GCM 키는 extractable === false (XSS 방어 모델 핵심)", async () => {
  const { store, peek } = loadRefreshStore();
  await store.saveRefreshToken("rt-anything");
  const keyMap = peek(DB_NAME, KEYS_STORE);
  const storedKey = keyMap.get(KEY_ID);
  assert.ok(storedKey, "키가 저장돼 있어야 함");
  assert.equal(storedKey.extractable, false, "키가 export 가능하면 보안 모델 무너짐");
});

test("6. 비추출 키는 subtle.exportKey 호출 시 거부된다", async () => {
  const { store, peek } = loadRefreshStore();
  await store.saveRefreshToken("rt-x");
  const storedKey = peek(DB_NAME, KEYS_STORE).get(KEY_ID);
  await assert.rejects(
    () => globalThis.crypto.subtle.exportKey("raw", storedKey),
    "extractable: false 키는 export 시 InvalidAccessError를 던져야 함",
  );
});

// ── IV 유일성 (AES-GCM nonce 재사용 방지) ────────────────────────────────────

test("7. 같은 평문을 두 번 암호화해도 ciphertext와 IV가 매번 달라진다", async () => {
  const { store, peek } = loadRefreshStore();
  await store.saveRefreshToken("rt-same");
  const tokensMap = peek(DB_NAME, TOKENS_STORE);
  const r1 = tokensMap.get(TOKEN_ID);
  // Snapshot before second save
  const iv1 = new Uint8Array(r1.iv);
  const ct1 = new Uint8Array(r1.ciphertext);

  await store.saveRefreshToken("rt-same");
  const r2 = tokensMap.get(TOKEN_ID);
  const iv2 = new Uint8Array(r2.iv);
  const ct2 = new Uint8Array(r2.ciphertext);

  assert.notDeepEqual(Array.from(iv1), Array.from(iv2), "IV가 매번 새로 생성돼야 함");
  assert.notDeepEqual(Array.from(ct1), Array.from(ct2), "ciphertext도 IV와 함께 달라져야 함");
});

test("8. IV 길이는 12바이트 (AES-GCM 표준)", async () => {
  const { store, peek } = loadRefreshStore();
  await store.saveRefreshToken("rt-x");
  const record = peek(DB_NAME, TOKENS_STORE).get(TOKEN_ID);
  const iv = new Uint8Array(record.iv);
  assert.equal(iv.length, 12);
});

// ── 손상 복구 (decrypt 실패 시 null + 레코드 삭제) ──────────────────────────

test("9. ciphertext 손상 → load는 null, 손상 레코드 자동 삭제", async () => {
  const { store, peek } = loadRefreshStore();
  await store.saveRefreshToken("rt-original");

  // Tamper directly with the IDB-backing map — simulates partial wipe / key
  // regeneration / cross-version corruption that Phase 2i guards against.
  const tokensMap = peek(DB_NAME, TOKENS_STORE);
  const record = tokensMap.get(TOKEN_ID);
  const tampered = new Uint8Array(record.ciphertext);
  tampered[0] ^= 0xff;
  tokensMap.set(TOKEN_ID, { iv: record.iv, ciphertext: tampered.buffer });

  const loaded = await store.loadRefreshToken();
  assert.equal(loaded, null, "복호화 실패 시 null 반환");
  assert.equal(tokensMap.has(TOKEN_ID), false, "손상 레코드는 자동 삭제 (재시도 루프 방지)");
});

test("10. 손상 → 삭제 후 다시 save 가능 (자가 복구 흐름)", async () => {
  const { store, peek } = loadRefreshStore();
  await store.saveRefreshToken("rt-original");
  const tokensMap = peek(DB_NAME, TOKENS_STORE);
  const record = tokensMap.get(TOKEN_ID);
  const tampered = new Uint8Array(record.ciphertext);
  tampered[0] ^= 0xff;
  tokensMap.set(TOKEN_ID, { iv: record.iv, ciphertext: tampered.buffer });

  // First load triggers cleanup
  assert.equal(await store.loadRefreshToken(), null);

  // After re-auth in production the new refresh token can be saved cleanly
  await store.saveRefreshToken("rt-fresh");
  assert.equal(await store.loadRefreshToken(), "rt-fresh");
});

// ── 키 영속성 (다중 호출 간 같은 키 재사용) ─────────────────────────────────

test("11. 동일 인스턴스에서 save 여러 번 호출해도 키는 한 번만 생성", async () => {
  const { store, peek } = loadRefreshStore();
  await store.saveRefreshToken("a");
  const keyAfter1 = peek(DB_NAME, KEYS_STORE).get(KEY_ID);
  await store.saveRefreshToken("b");
  const keyAfter2 = peek(DB_NAME, KEYS_STORE).get(KEY_ID);
  assert.strictEqual(keyAfter1, keyAfter2, "같은 키 객체가 재사용돼야 함");
});

// ── 빈 문자열 / 큰 페이로드 경계 ─────────────────────────────────────────────

test("12. 빈 문자열도 round-trip 정상", async () => {
  const { store } = loadRefreshStore();
  await store.saveRefreshToken("");
  assert.equal(await store.loadRefreshToken(), "");
});

test("13. 긴 토큰(2KB)도 round-trip 정상", async () => {
  const { store } = loadRefreshStore();
  const big = "x".repeat(2048);
  await store.saveRefreshToken(big);
  assert.equal(await store.loadRefreshToken(), big);
});

// ── 저장 확정과 공용 모듈 (js/idb.js, ADR-015 D3) ──────────────────────────

test("14. 저장 단계에서 중단되면(디스크가 가득 참) save는 거절하고 이전 토큰이 남는다", async () => {
  const { store, failNextCommit } = loadRefreshStore();
  await store.saveRefreshToken("rt-old"); // the key is created and stored here
  failNextCommit();
  await assert.rejects(store.saveRefreshToken("rt-new"), (e) => e.name === "QuotaExceededError");
  assert.equal(await store.loadRefreshToken(), "rt-old");
});

test("15. 처음 만든 키를 저장하다 중단되면 save는 거절하고 토큰도 저장하지 않는다", async () => {
  const { store, failNextCommit, peek } = loadRefreshStore();
  failNextCommit();
  await assert.rejects(store.saveRefreshToken("rt-abc"));
  assert.equal(peek(DB_NAME, TOKENS_STORE)?.get(TOKEN_ID), undefined, "키 없이 남은 암호문은 다음에 풀 수 없다");
});

test("16. js/idb.js를 불러오지 못했으면 load는 '토큰 없음'이 아니라 이유를 담아 거절한다", async () => {
  const { store, consoleErrors } = loadRefreshStore({ withIdb: false });
  await assert.rejects(store.loadRefreshToken(), /js\/idb\.js did not load/);
  await assert.rejects(store.saveRefreshToken("rt"), /js\/idb\.js did not load/);
  assert.equal(consoleErrors.length, 1, "콘솔에는 한 번만 남긴다");
});

test("17. DB 열기가 기다리다 포기하면(TimeoutError) load는 '토큰 없음'이 아니라 그 오류로 거절한다", async () => {
  const { store, ctx } = loadRefreshStore();
  await store.saveRefreshToken("rt-abc");
  ctx.bibleIdb = { ...ctx.bibleIdb, open: () => Promise.reject(new DOMException("bible-drive-sync v1: no answer", "TimeoutError")) };
  await assert.rejects(store.loadRefreshToken(), (e) => e.name === "TimeoutError");
});

test("18. 키를 읽으려고 다시 연 DB가 기다리다 포기해도 load는 '토큰 없음'이 아니라 그 오류로 거절한다", async () => {
  const { store, ctx } = loadRefreshStore();
  await store.saveRefreshToken("rt-abc");
  const idb = ctx.bibleIdb;
  let opens = 0;
  // The first open (the token record) is answered; the second (the key) gives up waiting.
  ctx.bibleIdb = {
    ...idb,
    open: (spec) => (++opens === 1 ? idb.open(spec) : Promise.reject(new DOMException("bible-drive-sync v1: no answer", "TimeoutError"))),
  };
  await assert.rejects(store.loadRefreshToken(), (e) => e.name === "TimeoutError");
});

// ── 지움 표시 (연결 해제가 DB 상태와 상관없이 지켜진다) ────────────────────────

const GENERATION_KEY = "bible-drive-token-generation";
const timeout = () => Promise.reject(new DOMException("bible-drive-sync v1: no answer", "TimeoutError"));

/** Makes the DB unreachable (an open that gives up), and returns a function that makes it reachable again. */
function blockDb(/** @type {any} */ ctx) {
  const idb = ctx.bibleIdb;
  ctx.bibleIdb = { ...idb, open: timeout };
  return () => { ctx.bibleIdb = idb; };
}

test("19. clear는 기다리기 전에 새 지움 표시를 쓰고 토큰을 지운다", async () => {
  const { store, localStorage, peek } = loadRefreshStore();
  await store.saveRefreshToken("rt-abc");
  const cleared = store.clearRefreshToken();   // signOut does not wait
  const first = localStorage.getItem(GENERATION_KEY);
  assert.notEqual(first, null, "기다리지 않는 호출자에게도 이미 토큰을 쓸 수 없다");
  await cleared;
  assert.equal(peek(DB_NAME, TOKENS_STORE)?.get(TOKEN_ID), undefined);
  await store.clearRefreshToken();
  assert.notEqual(localStorage.getItem(GENERATION_KEY), first, "해제할 때마다 새 값");
});

test("20. DB를 열지 못해 지우지 못해도 어느 탭도 남은 토큰을 쓰지 않고, 읽을 때 지운다", async () => {
  const tabA = loadRefreshStore();
  const tabB = loadRefreshStore({ shareWith: tabA });
  await tabA.store.saveRefreshToken("rt-signed-out");
  const unblock = blockDb(tabA.ctx);
  await tabA.store.clearRefreshToken();
  assert.ok(tabA.peek(DB_NAME, TOKENS_STORE)?.get(TOKEN_ID), "지우기는 실행되지 못했다");
  unblock();

  assert.equal(await tabB.store.loadRefreshToken(), null, "다른 탭도 남은 토큰을 쓰지 않는다");
  assert.equal(tabA.peek(DB_NAME, TOKENS_STORE)?.get(TOKEN_ID), undefined, "읽을 때 지운다");
});

test("21. 지움 표시가 생기기 전에 저장한 토큰(gen 없음)은 해제한 적이 없으면 그대로 쓴다", async () => {
  const { store, peek } = loadRefreshStore();
  await store.saveRefreshToken("rt-from-older-app");
  const record = peek(DB_NAME, TOKENS_STORE).get(TOKEN_ID);
  delete record.gen;   // as the app before the mark stored it
  assert.equal(await store.loadRefreshToken(), "rt-from-older-app", "이 배포로 로그인이 풀리지 않는다");
});

test("22. 지움 표시가 생기기 전에 저장한 토큰도 해제하면 지우지 못했어도 쓰지 않는다", async () => {
  const { store, ctx, peek } = loadRefreshStore();
  await store.saveRefreshToken("rt-from-older-app");
  delete peek(DB_NAME, TOKENS_STORE).get(TOKEN_ID).gen;
  const unblock = blockDb(ctx);
  await store.clearRefreshToken();
  unblock();
  assert.equal(await store.loadRefreshToken(), null);
});

test("23. 다시 연결해 새 토큰을 저장하면 그 토큰을 쓴다", async () => {
  const { store, ctx } = loadRefreshStore();
  await store.saveRefreshToken("rt-old");
  const unblock = blockDb(ctx);
  await store.clearRefreshToken();
  unblock();
  await store.saveRefreshToken("rt-new");
  assert.equal(await store.loadRefreshToken(), "rt-new");
});

test("24. 새 토큰 저장이 확정되지 않으면 해제한 이전 토큰이 되살아나지 않는다", async () => {
  const { store, ctx, failNextCommit } = loadRefreshStore();
  await store.saveRefreshToken("rt-old");
  const unblock = blockDb(ctx);
  await store.clearRefreshToken();
  unblock();
  failNextCommit();
  await assert.rejects(store.saveRefreshToken("rt-new"));
  assert.equal(await store.loadRefreshToken(), null, "남은 것은 연결을 해제한 이전 토큰이다");
});

test("25. 저장하는 사이에 연결을 해제하면 해제의 지우기 뒤에 쓴 토큰도 쓰지 않는다", async () => {
  const { store, peek } = loadRefreshStore();
  await store.saveRefreshToken("rt-old");
  const saving = store.saveRefreshToken("rt-rotated");   // a rotation save, started before the sign-out
  await store.clearRefreshToken();                       // its delete commits before the save writes
  await saving;
  assert.equal(peek(DB_NAME, TOKENS_STORE)?.get(TOKEN_ID), undefined, "해제 뒤에 끝난 저장은 토큰을 쓰지 않는다");
  assert.equal(await store.loadRefreshToken(), null);
});

// ── 키 생성 경쟁 ─────────────────────────────────────────────────────────────

/** Web Crypto with one tab's generateKey or encrypt held back by `ms`. */
function slowCrypto(/** @type {{ generateKey?: number, encrypt?: number }} */ ms) {
  const real = globalThis.crypto;
  const wait = (/** @type {number | undefined} */ d) => new Promise((r) => setTimeout(r, d ?? 0));
  return /** @type {any} */ ({
    getRandomValues: (/** @type {any} */ a) => real.getRandomValues(a),
    subtle: {
      generateKey: async (/** @type {any[]} */ ...a) => { await wait(ms.generateKey); return real.subtle.generateKey(...a); },
      encrypt: async (/** @type {any[]} */ ...a) => { await wait(ms.encrypt); return real.subtle.encrypt(...a); },
      decrypt: (/** @type {any[]} */ ...a) => real.subtle.decrypt(...a),
      digest: (/** @type {any[]} */ ...a) => real.subtle.digest(...a),
      exportKey: (/** @type {any[]} */ ...a) => real.subtle.exportKey(...a),
    },
  });
}

test("26. 두 탭이 처음 저장을 동시에 해도 키는 하나이고 마지막 토큰을 풀 수 있다", async () => {
  // Both tabs find no key and make one. A stores its key first and its token last; B makes its key later.
  const tabA = loadRefreshStore({ crypto: slowCrypto({ encrypt: 40 }) });
  const tabB = loadRefreshStore({ shareWith: tabA, crypto: slowCrypto({ generateKey: 15 }) });
  await Promise.all([tabA.store.saveRefreshToken("rt-a"), tabB.store.saveRefreshToken("rt-b")]);
  assert.equal(tabA.peek(DB_NAME, KEYS_STORE)?.size, 1);
  assert.equal(await tabB.store.loadRefreshToken(), "rt-a", "B가 A의 키를 덮어썼다면 A의 토큰을 풀지 못한다");
});

test("27. 옛 토큰을 읽고 지우기 전에 다른 탭이 다시 연결해 저장한 새 토큰은 지우지 않는다", async () => {
  const tabA = loadRefreshStore();
  const tabB = loadRefreshStore({ shareWith: tabA });
  await tabA.store.saveRefreshToken("rt-old");
  const unblock = blockDb(tabB.ctx);
  await tabB.store.clearRefreshToken();   // signed out in B; the old token is still stored
  unblock();

  // Hold A's read of the token record until B has connected again.
  const idb = tabA.ctx.bibleIdb;
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((/** @type {(v?: unknown) => void} */ r) => { release = r; });
  tabA.ctx.bibleIdb = {
    ...idb,
    request: (/** @type {any} */ req) => idb.request(req).then(async (/** @type {any} */ v) => {
      if (v && v.ciphertext) await gate;
      return v;
    }),
  };
  const loading = tabA.store.loadRefreshToken();   // reads the old record, then waits at the gate
  await tabB.store.saveRefreshToken("rt-new");      // B connects again: a current token
  release();
  assert.equal(await loading, null, "A가 읽은 것은 해제한 옛 토큰이다");
  assert.equal(await tabB.store.loadRefreshToken(), "rt-new", "A가 지우기 전에 다시 보고 새 토큰은 남긴다");
});

test("28. 해제 전에 시작한 저장이 늦게 끝나도, 해제 뒤 다시 연결해 저장한 토큰을 덮어쓰지 않는다", async () => {
  const tabA = loadRefreshStore({ crypto: slowCrypto({ encrypt: 40 }) });
  const tabB = loadRefreshStore({ shareWith: tabA });
  await tabB.store.saveRefreshToken("rt-old");
  const rotating = tabA.store.saveRefreshToken("rt-rotated");   // A's rotation save, slow to encrypt
  await tabB.store.clearRefreshToken();                         // B signs out
  await tabB.store.saveRefreshToken("rt-reconnected");          // and connects again
  await rotating;                                               // A's save ends last, without an error
  assert.equal(await tabB.store.loadRefreshToken(), "rt-reconnected");
});

// ── 읽은 토큰에 묶인 교체 저장과 거절된 토큰 지우기 ─────────────────────────────

test("29. 해제 직전에 읽은 토큰의 교체 저장은 해제 뒤에 끝나도 쓰지 않는다", async () => {
  const { store } = loadRefreshStore();
  await store.saveRefreshToken("rt-1");
  const rt = await store.loadRefreshToken();          // a silent refresh reads the token
  await store.clearRefreshToken();                    // the user signs out while the refresh is out
  assert.equal(await store.saveRefreshToken("rt-1-rotated", { replacing: rt ?? undefined }), false);
  assert.equal(await store.loadRefreshToken(), null, "해제 뒤에 쓸 수 있는 토큰이 남지 않는다");
});

test("30. 해제가 없으면 교체 저장은 그대로 저장하고 새 토큰을 쓴다", async () => {
  const { store } = loadRefreshStore();
  await store.saveRefreshToken("rt-1");
  const rt = await store.loadRefreshToken();
  assert.equal(await store.saveRefreshToken("rt-1-rotated", { replacing: rt ?? undefined }), true);
  assert.equal(await store.loadRefreshToken(), "rt-1-rotated");
});

test("31. 구글이 거절한 토큰을 지울 때, 그사이 다른 탭이 다시 연결해 저장한 토큰은 남긴다", async () => {
  const tabA = loadRefreshStore();
  const tabB = loadRefreshStore({ shareWith: tabA });
  await tabA.store.saveRefreshToken("rt-1");
  const rt = await tabA.store.loadRefreshToken();     // A's refresh with rt-1 is out
  await tabB.store.clearRefreshToken();               // B signs out
  await tabB.store.saveRefreshToken("rt-2");          // and connects again
  const mark = tabA.localStorage.getItem(GENERATION_KEY);
  await tabA.store.clearRefreshToken({ failed: rt ?? undefined });   // Google refused rt-1
  assert.equal(tabA.localStorage.getItem(GENERATION_KEY), mark, "새 지움 표시를 쓰지 않는다");
  assert.equal(await tabB.store.loadRefreshToken(), "rt-2");
});

test("32. 거절된 토큰이 아직 저장된 그 토큰이면 지운다", async () => {
  const { store, peek } = loadRefreshStore();
  await store.saveRefreshToken("rt-1");
  const rt = await store.loadRefreshToken();
  await store.clearRefreshToken({ failed: rt ?? undefined });
  assert.equal(peek(DB_NAME, TOKENS_STORE)?.get(TOKEN_ID), undefined);
  assert.equal(await store.loadRefreshToken(), null);
});

test("33. 복호화에 실패한 레코드를 지우기 전에 다른 탭이 저장한 새 토큰은 남긴다", async () => {
  const tabA = loadRefreshStore();
  const tabB = loadRefreshStore({ shareWith: tabA });
  await tabA.store.saveRefreshToken("rt-old");
  const record = tabA.peek(DB_NAME, TOKENS_STORE).get(TOKEN_ID);
  record.ciphertext = new Uint8Array(record.ciphertext.byteLength).buffer;   // unreadable
  const idb = tabA.ctx.bibleIdb;
  /** @type {() => void} */
  let release = () => {};
  const gate = new Promise((/** @type {(v?: unknown) => void} */ r) => { release = r; });
  tabA.ctx.bibleIdb = {
    ...idb,
    request: (/** @type {any} */ req) => idb.request(req).then(async (/** @type {any} */ v) => {
      if (v && v.ciphertext) await gate;
      return v;
    }),
  };
  const loading = tabA.store.loadRefreshToken();   // reads the unreadable record, then waits
  await tabB.store.saveRefreshToken("rt-new");
  release();
  assert.equal(await loading, null);
  assert.equal(await tabB.store.loadRefreshToken(), "rt-new");
});

test("34. 같은 토큰을 읽은 두 갱신 가운데 하나가 교체한 뒤 다른 하나가 거절되어도, 교체한 토큰은 남고 표시도 그대로다", async () => {
  const tabA = loadRefreshStore();
  const tabB = loadRefreshStore({ shareWith: tabA });
  await tabA.store.saveRefreshToken("rt-1");
  const first = await tabA.store.loadRefreshToken();    // two refreshes in flight read rt-1
  const second = await tabA.store.loadRefreshToken();
  assert.equal(await tabA.store.saveRefreshToken("rt-1-rotated", { replacing: first ?? undefined }), true);
  const mark = tabA.localStorage.getItem(GENERATION_KEY);
  await tabA.store.clearRefreshToken({ failed: second ?? undefined });   // Google refused rt-1 for the other one
  assert.equal(tabA.localStorage.getItem(GENERATION_KEY), mark, "연결 해제의 표시를 쓰지 않는다");
  assert.equal(await tabB.store.loadRefreshToken(), "rt-1-rotated");
});

test("35. 같은 토큰을 읽은 두 갱신이 모두 교체 저장해도, 그사이 해제했으면 어느 것도 쓰지 않는다", async () => {
  const { store } = loadRefreshStore();
  await store.saveRefreshToken("rt-1");
  const first = await store.loadRefreshToken();
  const second = await store.loadRefreshToken();
  assert.equal(await store.saveRefreshToken("rt-1-a", { replacing: first ?? undefined }), true);
  await store.clearRefreshToken();                     // the user signs out while the other refresh is out
  assert.equal(await store.saveRefreshToken("rt-1-b", { replacing: second ?? undefined }), false);
  assert.equal(await store.loadRefreshToken(), null, "해제 뒤에 쓸 수 있는 토큰이 남지 않는다");
});

test("36. 이 페이지가 읽지 않은 토큰을 거절된 토큰으로 지우라 하면 아무것도 하지 않는다", async () => {
  const { store, localStorage } = loadRefreshStore();
  await store.saveRefreshToken("rt-1");
  await store.clearRefreshToken({ failed: "rt-unknown" });
  assert.equal(localStorage.getItem(GENERATION_KEY), null, "연결 해제의 표시를 쓰지 않는다");
  assert.equal(await store.loadRefreshToken(), "rt-1");
});

test("37. 돌려준 토큰은 원문이 아니라 요약값(SHA-256)으로만 기억한다", async () => {
  const { store, ctx } = loadRefreshStore();
  await store.saveRefreshToken("rt-secret-1");
  assert.equal(await store.loadRefreshToken(), "rt-secret-1");
  await store.clearRefreshToken();   // signed out: the token must not stay in memory
  const kept = vm.runInContext("JSON.stringify([..._handedOut.keys()])", ctx);
  const keys = JSON.parse(kept);
  assert.equal(keys.length, 1);
  assert.match(keys[0], /^[0-9a-f]{64}$/);
  assert.ok(!kept.includes("rt-secret"), "원문이 기억의 키에 없다");
  const values = vm.runInContext("JSON.stringify([..._handedOut.values()])", ctx);
  assert.ok(!values.includes("rt-secret"), "원문이 기억의 값에도 없다");
});

test("38. 요약값으로 기억해도 연결 해제는 기다리기 전에 표시를 쓴다", async () => {
  const { store, localStorage } = loadRefreshStore();
  await store.saveRefreshToken("rt-1");
  await store.loadRefreshToken();
  const before = localStorage.getItem(GENERATION_KEY);
  const clearing = store.clearRefreshToken();
  assert.notEqual(localStorage.getItem(GENERATION_KEY), before, "첫 await 전에 쓴다");
  await clearing;
});
