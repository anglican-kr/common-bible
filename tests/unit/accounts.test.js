// ── Unit tests for js/sync/accounts.js ───────────────────────────────────────
// The account this device syncs with (ADR-082). The harness loads the real store-v2.js and accounts.js in one vm
// context (loadAccounts); a new load on the same storage is a reload or a second tab.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import { loadAccounts } from "./harness.js";

const ACCOUNT_KEY = "bible-sync-account";
const META_KEY = "bible-sync-meta";
const DOC_KEY = "bible-bookmarks-v2";
const BASE_KEY = "bible-drive-base-ids";
const SYNC_KEY = "bible-drive-sync";
const EMAIL_KEY = "bible-drive-sync-email";
const ATTEMPTS_KEY = "bible-drive-redirect-attempts";
const SEARCH_KEY = "bible-search-history";
const CACHE_KEYS = [
  "bible-drive-cache-file-id", "bible-drive-cache-etag", "bible-drive-cache-synced-hash", "bible-drive-cache-file-name",
  "bible-drive-cache-synced-u",
];

const A = "a".repeat(32);
const B = "b".repeat(32);

const meta = (deviceId) => JSON.stringify({ schemaVersion: 2, deviceId });
const recordOf = (ls) => JSON.parse(ls.getItem(ACCOUNT_KEY));
const record = (hash) => JSON.stringify({ hash });

// The previous account's file bookkeeping: the sync cache and the base id list.
const bookkeeping = {
  ...Object.fromEntries(CACHE_KEYS.map((k) => [k, `${k}-A`])),
  [BASE_KEY]: JSON.stringify({ fileId: "file-A", at: 1, days: { 1: ["x"] } }),
};
// What stays whatever account signs in: the data, the device id, the sign-in flags, everything else.
const kept = {
  [DOC_KEY]: JSON.stringify({ schemaVersion: 2, bookmarks: { items: { x: { id: "x" } }, tombstones: {} } }),
  "bible-bookmarks": "[]",
  "bible-theme": "dark",
  "bible-font-size": "20",
  "bible-last-read": JSON.stringify({ bookId: "gen", chapter: 3 }),
  [META_KEY]: meta("dev-1"),
  [SYNC_KEY]: "1",
  [EMAIL_KEY]: "a@example.com",
  [ATTEMPTS_KEY]: "1",
  [SEARCH_KEY]: "[]",
};

/** @param {ReturnType<typeof loadAccounts>["localStorage"]} ls @param {(k: string) => boolean} refuse */
function refuseWrites(ls, refuse) {
  const setItem = ls.setItem;
  ls.setItem = (k, v) => { if (refuse(k)) throw new Error("QuotaExceededError"); setItem(k, v); };
}

/** @param {ReturnType<typeof loadAccounts>} page @param {string} name */
function assertKept(page, name) {
  for (const [k, v] of Object.entries(kept)) assert.equal(page.localStorage.getItem(k), v, `${name}: ${k}`);
}

// ── 계정 해시 ────────────────────────────────────────────────────────────────

test("accountHash: 같은 sub은 같은 32자, 다른 sub은 다르다", async () => {
  const { accounts } = loadAccounts();
  const h = await accounts.accountHash("123");
  assert.equal(h, createHash("sha256").update("123").digest("hex").slice(0, 32));
  assert.equal(await accounts.accountHash("123"), h);
  assert.notEqual(await accounts.accountHash("124"), h);
  await assert.rejects(accounts.accountHash(""));
  await assert.rejects(accounts.accountHash(/** @type {any} */ (null)));
});

// ── 기억한 계정 ──────────────────────────────────────────────────────────────

test("rememberedHash: 없거나 망가진 값은 기억한 계정이 없는 것이고, 해시 밖의 칸은 보지 않는다", () => {
  for (const raw of [undefined, "{", "[]", "null", record(""), record(null), JSON.stringify({ hash: 1 }), JSON.stringify({ email: "a@x" })]) {
    const { accounts } = loadAccounts({ initialStorage: raw === undefined ? {} : { [ACCOUNT_KEY]: raw } });
    assert.equal(accounts.rememberedHash(), null, String(raw));
  }
  assert.equal(loadAccounts({ initialStorage: { [ACCOUNT_KEY]: record(A) } }).accounts.rememberedHash(), A);
  // 이 브랜치의 앞 빌드가 쓴 { hash, email }도 읽는다.
  const older = loadAccounts({ initialStorage: { [ACCOUNT_KEY]: JSON.stringify({ hash: A, email: "a@x" }) } });
  assert.equal(older.accounts.rememberedHash(), A);
  assert.equal(older.accounts.settle(A), "same");
});

// ── 계정 판단 ────────────────────────────────────────────────────────────────

test("settle: 같은 계정이면 아무것도 지우거나 쓰지 않는다", () => {
  const page = loadAccounts({ initialStorage: { ...kept, ...bookkeeping, [ACCOUNT_KEY]: record(A) } });
  const otherTab = loadAccounts({ shareWith: page });
  assert.equal(page.accounts.settle(A), "same");
  for (const [k, v] of Object.entries(bookkeeping)) assert.equal(page.localStorage.getItem(k), v, k);
  assertKept(page, "같은 계정");
  assert.equal(page.localStorage.getItem(ACCOUNT_KEY), record(A));
  assert.equal(otherTab.accounts.writable(), true, "다른 탭도 그대로 쓴다");
});

test("settle: 다른 계정이면 앞 파일의 기록(동기화 캐시, 기준 목록)만 지우고, 기억한 계정이 없으면 지우지 않고 새 계정을 기억한다 — 데이터와 기기 식별자는 그대로", () => {
  // 기억한 계정이 없으면(처음 로그인, 이 버전을 처음 실행한 로그인한 기기) 캐시는 대개 이 계정의 것이다. 지우면 기준 목록의 첫 발견 날짜가 다시 시작된다.
  for (const [name, before, cleared] of [["처음 로그인", {}, false], ["다른 계정", { [ACCOUNT_KEY]: record(A) }, true], ["망가진 값", { [ACCOUNT_KEY]: "{" }, false]]) {
    const page = loadAccounts({ initialStorage: { ...kept, ...bookkeeping, ...before } });
    const otherTab = loadAccounts({ shareWith: page });
    assert.equal(page.accounts.settle(B), "adopted", name);
    for (const [k, v] of Object.entries(bookkeeping)) assert.equal(page.localStorage.getItem(k), cleared ? null : v, `${name}: ${k}`);
    assertKept(page, name);
    assert.deepEqual(recordOf(page.localStorage), { hash: B }, `${name}: 해시만 적는다`);
    assert.equal(page.accounts.rememberedHash(), B);
    assert.equal(page.accounts.writable(), true, `${name}: 판단한 페이지는 계속 쓴다`);
    assert.equal(otherTab.accounts.writable(), false, `${name}: 다른 탭은 다시 불러올 때까지 쓰지 않는다`);
    assert.equal(page.accounts.settle(B), "same", `${name}: 다음 판단은 같은 계정`);
  }
});

test("settle: 지운 뒤에 계정을 적는다 — 적지 못하면 failed, 기억한 계정은 앞 계정 그대로라 다음 로그인이 다시 지운다", () => {
  const page = loadAccounts({ initialStorage: { ...kept, ...bookkeeping, [ACCOUNT_KEY]: record(A) } });
  refuseWrites(page.localStorage, (k) => k === ACCOUNT_KEY);
  assert.equal(page.accounts.settle(B), "failed");
  for (const k of Object.keys(bookkeeping)) assert.equal(page.localStorage.getItem(k), null, `지우기까지는 했다: ${k}`);
  assert.equal(page.accounts.rememberedHash(), A, "기억한 계정은 A 그대로");
  assert.equal(page.accounts.writable(), true, "이 페이지가 아는 계정도 A 그대로");
  assertKept(page, "적지 못함");

  // 지우기가 거절되면 적지도 않는다.
  const refusedRemove = loadAccounts({ initialStorage: { ...bookkeeping, [ACCOUNT_KEY]: record(A) } });
  refusedRemove.localStorage.removeItem = () => { throw new Error("SecurityError"); };
  assert.equal(refusedRemove.accounts.settle(B), "failed");
  assert.equal(refusedRemove.accounts.rememberedHash(), A);
});

// ── 쓰기와 다른 탭 ───────────────────────────────────────────────────────────

test("writable: 기억한 계정이 이 페이지가 아는 계정일 때만", () => {
  const page = loadAccounts({ initialStorage: { [ACCOUNT_KEY]: record(A) } });
  assert.equal(page.accounts.writable(), true);
  const otherTab = loadAccounts({ shareWith: page });
  otherTab.localStorage.setItem(ACCOUNT_KEY, JSON.stringify({ hash: A, email: "new@x" }));
  assert.equal(page.accounts.writable(), true, "해시 밖의 칸만 바뀌면 그대로");
  otherTab.accounts.settle(B);
  assert.equal(page.accounts.writable(), false, "다른 탭이 다른 계정으로 로그인했다");
  assert.equal(otherTab.accounts.writable(), true);
  page.localStorage.setItem(ACCOUNT_KEY, "{");
  assert.equal(otherTab.accounts.writable(), false, "망가진 값은 계정 없음이다");

  const fresh = loadAccounts();
  assert.equal(fresh.accounts.writable(), true, "기억한 계정이 없는 페이지");
  loadAccounts({ shareWith: fresh }).accounts.settle(A);
  assert.equal(fresh.accounts.writable(), false, "다른 탭이 처음 로그인해 합쳤다");
});

test("reloadsOnStorage: 기억한 계정의 해시가 바뀔 때만 다시 불러온다", () => {
  const { accounts } = loadAccounts();
  const ev = (key, oldValue, newValue) => accounts.reloadsOnStorage({ key, oldValue, newValue });
  assert.equal(ev(ACCOUNT_KEY, null, record(A)), true, "다른 탭이 처음 로그인해 합쳤다");
  assert.equal(ev(ACCOUNT_KEY, record(A), record(B)), true, "다른 탭이 다른 계정으로 로그인했다");
  assert.equal(ev(ACCOUNT_KEY, record(A), JSON.stringify({ hash: A, email: "x" })), false, "해시 밖의 칸만");
  assert.equal(ev(ACCOUNT_KEY, record(A), null), true, "지워졌다");
  assert.equal(ev(ACCOUNT_KEY, record(A), "{"), true, "망가졌다");
  assert.equal(ev(ACCOUNT_KEY, "{", null), false, "둘 다 계정 없음");
  assert.equal(ev("bible-sync-accounts", null, JSON.stringify({ active: A })), false, "다른 키");
  assert.equal(ev(null, null, null), false, "clear()");
});

test("withAccountLock: 잠금이 있으면 하나씩, 없으면 그냥 실행한다", async () => {
  const first = loadAccounts({ locks: true });
  const second = loadAccounts({ shareWith: first });   // 같은 기기의 다른 탭
  const order = [];
  const run = (page, name) => page.accounts.withAccountLock(async () => {
    order.push(`${name} 시작`);
    await new Promise((r) => setTimeout(r, 5));
    order.push(`${name} 끝`);
    return name;
  });
  assert.deepEqual(await Promise.all([run(first, "1"), run(second, "2")]), ["1", "2"]);
  assert.deepEqual(order, ["1 시작", "1 끝", "2 시작", "2 끝"]);
  assert.deepEqual(first.locks.granted, ["bible-sync-account", "bible-sync-account"]);
  const bare = loadAccounts();
  assert.equal(await bare.accounts.withAccountLock(async () => 7), 7);
});
