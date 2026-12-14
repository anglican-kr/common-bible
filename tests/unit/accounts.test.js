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
const CACHE_KEYS = ["bible-drive-cache-file-id", "bible-drive-cache-etag", "bible-drive-cache-synced-hash", "bible-drive-cache-file-name"];

const A = "a".repeat(32);
const B = "b".repeat(32);

const meta = (deviceId) => JSON.stringify({ schemaVersion: 2, deviceId });
const recordOf = (ls) => JSON.parse(ls.getItem(ACCOUNT_KEY));
const record = (hash, email) => JSON.stringify({ hash, email });
const deviceIdOf = (page) => JSON.parse(page.localStorage.getItem(META_KEY)).deviceId;
// A value from the module's vm context as a plain value of this one (deepEqual compares prototypes).
const plain = (x) => JSON.parse(JSON.stringify(x));

// The data of one account on this device, every kind of key.
const accountData = {
  [DOC_KEY]: JSON.stringify({ schemaVersion: 2, bookmarks: { items: { x: { id: "x" } }, tombstones: {} } }),
  "bible-bookmarks": "[]",
  "bible-theme": "dark",
  "bible-font-size": "20",
  "bible-last-read": JSON.stringify({ bookId: "gen", chapter: 3 }),
  [BASE_KEY]: "{}",
};

/** @param {ReturnType<typeof loadAccounts>["localStorage"]} ls @param {(k: string) => boolean} refuse */
function refuseWrites(ls, refuse) {
  const setItem = ls.setItem;
  ls.setItem = (k, v) => { if (refuse(k)) throw new Error("QuotaExceededError"); setItem(k, v); };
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

test("read: 없거나 망가진 값은 기억한 계정이 없는 것이다", () => {
  for (const raw of [undefined, "{", "[]", record("", "a@x"), JSON.stringify({ hash: A }), JSON.stringify({ hash: 1, email: "" })]) {
    const { accounts } = loadAccounts({ initialStorage: raw === undefined ? {} : { [ACCOUNT_KEY]: raw } });
    assert.deepEqual(plain(accounts.read()), { hash: null, email: "" }, String(raw));
  }
  const { accounts } = loadAccounts({ initialStorage: { [ACCOUNT_KEY]: record(A, "a@x") } });
  assert.deepEqual(plain(accounts.read()), { hash: A, email: "a@x" });
});

test("ensureRecord: 처음 실행하면 옛 버전이 남긴 이메일을 마지막 계정의 이메일로 적고, 그 뒤로는 그대로 둔다", () => {
  const updated = loadAccounts({ initialStorage: { [EMAIL_KEY]: "a@example.com", [SYNC_KEY]: "1" } });
  updated.accounts.ensureRecord();
  assert.deepEqual(recordOf(updated.localStorage), { hash: null, email: "a@example.com" });

  const signedOut = loadAccounts({ initialStorage: { [SYNC_KEY]: "0" } });
  signedOut.accounts.ensureRecord();
  assert.deepEqual(recordOf(signedOut.localStorage), { hash: null, email: "" }, "로그아웃한 옛 버전은 이메일이 없다");

  const kept = loadAccounts({ initialStorage: { [ACCOUNT_KEY]: record(A, "a@x"), [EMAIL_KEY]: "b@x" } });
  kept.accounts.ensureRecord();
  assert.deepEqual(recordOf(kept.localStorage), { hash: A, email: "a@x" }, "이미 있으면 고치지 않는다");
});

test("ensureRecord: 쓰기가 거절되어도 그 페이지는 적으려던 계정으로 판단한다", () => {
  const page = loadAccounts({ initialStorage: { [EMAIL_KEY]: "a@example.com" } });
  refuseWrites(page.localStorage, (k) => k === ACCOUNT_KEY);
  page.accounts.ensureRecord();
  assert.equal(page.localStorage.getItem(ACCOUNT_KEY), null);
  // 그 뒤 옛 버전의 이메일이 지워져도(다른 계정의 로그인이 덮어도) 메모리의 것으로 판단한다.
  page.localStorage.removeItem(EMAIL_KEY);
  assert.deepEqual(plain(page.accounts.read()), { hash: null, email: "a@example.com" });
  assert.equal(page.accounts.decide({ hash: B, email: "b@example.com" }), "other");
  assert.equal(page.accounts.decide({ hash: A, email: "A@example.com" }), "adopt");
});

// ── 판단 ─────────────────────────────────────────────────────────────────────

test("decide: 표대로 판단한다", () => {
  /** @type {[string, Record<string, string>, { hash: string, email: string | null }, string][]} */
  const rows = [
    ["기억한 계정과 같다", { [ACCOUNT_KEY]: record(A, "a@x") }, { hash: A, email: "a@x" }, "same"],
    ["기억한 계정과 같고 이메일이 없다", { [ACCOUNT_KEY]: record(A, "a@x") }, { hash: A, email: null }, "same"],
    ["기억한 계정과 다르다", { [ACCOUNT_KEY]: record(A, "a@x") }, { hash: B, email: "a@x" }, "other"],
    ["기억한 계정이 있고 이메일이 없다", { [ACCOUNT_KEY]: record(A, "") }, { hash: B, email: "b@x" }, "other"],
    ["옛 버전의 이메일과 같다(대소문자, 공백)", { [ACCOUNT_KEY]: record(null, "A@Example.com ") }, { hash: A, email: " a@example.COM" }, "adopt"],
    ["옛 버전의 이메일과 다르다", { [ACCOUNT_KEY]: record(null, "a@example.com") }, { hash: B, email: "b@example.com" }, "other"],
    ["옛 버전의 이메일이 있고 userinfo의 이메일이 없다(판단하지 못한다)", { [ACCOUNT_KEY]: record(null, "a@example.com") }, { hash: A, email: null }, "unknown"],
    ["옛 버전의 이메일이 있고 userinfo의 이메일이 비었다", { [ACCOUNT_KEY]: record(null, "a@example.com") }, { hash: A, email: "" }, "unknown"],
    ["옛 버전의 이메일도 없다", { [ACCOUNT_KEY]: record(null, "") }, { hash: A, email: "a@x" }, "adopt"],
    ["기록이 없다", {}, { hash: A, email: null }, "adopt"],
  ];
  for (const [name, initialStorage, args, expected] of rows) {
    const { accounts } = loadAccounts({ initialStorage });
    assert.equal(accounts.decide(args), expected, name);
  }
});

test("decide: 로그인한 적 없는 기기와 옛 버전에서 로그아웃한 기기는 흔적이 있어도 묻지 않고 합친다", () => {
  const traces = {
    [SYNC_KEY]: "0", [ATTEMPTS_KEY]: "2", [BASE_KEY]: "{}", [META_KEY]: meta("dev-1"),
    [DOC_KEY]: JSON.stringify({ bookmarks: { items: {}, tombstones: {} }, reading: { counts: { "dev-0": { gen: [1] }, "dev-1": { gen: [2] } } } }),
  };
  for (const initialStorage of [{}, traces]) {
    const page = loadAccounts({ initialStorage });
    page.accounts.ensureRecord();
    assert.equal(page.accounts.decide({ hash: A, email: "a@x" }), "adopt");
  }
});

test("decide: 같은 계정의 이메일이 바뀌면 기억한 이메일만 조용히 고친다", () => {
  const page = loadAccounts({ initialStorage: { [ACCOUNT_KEY]: record(A, "old@x") } });
  assert.equal(page.accounts.decide({ hash: A, email: "new@x" }), "same");
  assert.deepEqual(recordOf(page.localStorage), { hash: A, email: "new@x" });
  assert.equal(page.accounts.decide({ hash: A, email: null }), "same");
  assert.deepEqual(recordOf(page.localStorage), { hash: A, email: "new@x" }, "이메일이 없으면 그대로");
  assert.equal(page.accounts.decide({ hash: B, email: "b@x" }), "other");
  assert.deepEqual(recordOf(page.localStorage), { hash: A, email: "new@x" }, "다른 계정이면 고치지 않는다");
  assert.equal(page.accounts.writable(), true, "해시가 그대로라 이 페이지는 계속 쓴다");
});

// ── 합치기와 바꾸기 ──────────────────────────────────────────────────────────

test("adopt: 계정을 기억하고 기기 식별자와 데이터를 그대로 둔다, 저장하지 못하면 거짓", () => {
  const page = loadAccounts({ initialStorage: { ...accountData, [META_KEY]: meta("dev-1"), [ACCOUNT_KEY]: record(null, "") } });
  const otherTab = loadAccounts({ shareWith: page });
  assert.equal(page.accounts.adopt(A, "a@x"), true);
  assert.deepEqual(recordOf(page.localStorage), { hash: A, email: "a@x" });
  assert.equal(deviceIdOf(page), "dev-1", "기기 식별자를 이어 간다");
  for (const [k, v] of Object.entries(accountData)) assert.equal(page.localStorage.getItem(k), v, k);
  assert.equal(page.accounts.writable(), true, "합친 페이지는 계속 쓴다");
  assert.equal(otherTab.accounts.writable(), false, "다른 탭은 다시 불러올 때까지 쓰지 않는다");

  const refused = loadAccounts({ initialStorage: { [META_KEY]: meta("dev-1") } });
  refuseWrites(refused.localStorage, (k) => k === ACCOUNT_KEY);
  assert.equal(refused.accounts.adopt(A, "a@x"), false);
  assert.equal(refused.accounts.writable(), true, "이 페이지가 아는 계정도 그대로다");
  assert.equal(refused.accounts.decide({ hash: B, email: "b@x" }), "adopt", "기억하지 못했으니 아직 정해진 계정이 없다");
});

test("ACCOUNT_KEYS: 동기화 문서, 옛 트리, 설정 14개, 읽던 위치, 기준 목록", () => {
  const { accounts, store } = loadAccounts();
  assert.deepEqual([...accounts.ACCOUNT_KEYS], [
    DOC_KEY, "bible-bookmarks", ...store.storageKeys.settings, "bible-last-read", BASE_KEY,
  ]);
  assert.equal(store.storageKeys.settings.length, 14);
});

test("replaceWith: 계정 데이터와 동기화 캐시만 지우고, 새 식별자를 만들고, 새 계정을 기억한다", () => {
  const others = { [SEARCH_KEY]: "[]", [ATTEMPTS_KEY]: "1", [SYNC_KEY]: "1", [EMAIL_KEY]: "b@x", "bible-audio-time": "{}" };
  const page = loadAccounts({ initialStorage: {
    ...accountData, ...others, [META_KEY]: meta("dev-A"), [ACCOUNT_KEY]: record(A, "a@x"),
    ...Object.fromEntries(CACHE_KEYS.map((k) => [k, "x"])),
  } });
  for (const k of page.accounts.ACCOUNT_KEYS) page.localStorage.setItem(k, page.localStorage.getItem(k) ?? "v");
  assert.equal(page.accounts.replaceWith(B, "b@x"), true);
  for (const k of [...page.accounts.ACCOUNT_KEYS, ...CACHE_KEYS]) assert.equal(page.localStorage.getItem(k), null, k);
  for (const [k, v] of Object.entries(others)) assert.equal(page.localStorage.getItem(k), v, k);
  const id = deviceIdOf(page);
  assert.notEqual(id, "dev-A", "새 기기 식별자");
  assert.ok(id.length > 0);
  assert.deepEqual(recordOf(page.localStorage), { hash: B, email: "b@x" });
  assert.equal(page.accounts.writable(), false, "바꾼 페이지는 다시 불러오기 전까지 쓰지 않는다(메모리는 앞 계정의 것)");
  const reloaded = loadAccounts({ shareWith: page });
  assert.equal(reloaded.accounts.writable(), true, "다시 불러온 페이지는 쓴다");
  assert.equal(reloaded.accounts.decide({ hash: B, email: "b@x" }), "same");
});

test("replaceWith: 지운 뒤에 계정을 적는다 — 그 사이에 멈추면 다음 로그인이 다시 확인한다", () => {
  // 순서: 계정 키와 캐시를 지우기 → 새 기기 식별자 → 기억한 계정.
  {
    const page = loadAccounts({ initialStorage: { ...accountData, [META_KEY]: meta("dev-A"), [ACCOUNT_KEY]: record(A, "a@x"), [CACHE_KEYS[0]]: "f" } });
    /** @type {string[]} */
    const order = [];
    const { setItem, removeItem } = page.localStorage;
    page.localStorage.removeItem = (k) => { order.push(`remove ${k}`); removeItem(k); };
    page.localStorage.setItem = (k, v) => { order.push(`set ${k}`); setItem(k, v); };
    page.accounts.replaceWith(B, "b@x");
    const last = order.lastIndexOf.bind(order);
    const lastRemove = Math.max(...order.map((o, i) => (o.startsWith("remove") ? i : -1)));
    assert.ok(lastRemove < order.indexOf(`set ${META_KEY}`), "지운 뒤에 식별자");
    assert.ok(order.indexOf(`set ${META_KEY}`) < last(`set ${ACCOUNT_KEY}`), "식별자 뒤에 계정");
    assert.equal(order.at(-1), `set ${ACCOUNT_KEY}`);
  }
  // 멈춘 곳마다(식별자를 쓰지 못함, 계정을 쓰지 못함): 데이터는 지워졌고 기억한 계정은 앞 계정 그대로다.
  for (const stopAt of [META_KEY, ACCOUNT_KEY]) {
    const page = loadAccounts({ initialStorage: { ...accountData, [META_KEY]: meta("dev-A"), [ACCOUNT_KEY]: record(A, "a@x") } });
    refuseWrites(page.localStorage, (k) => k === stopAt);
    assert.equal(page.accounts.replaceWith(B, "b@x"), false, stopAt);
    for (const k of page.accounts.ACCOUNT_KEYS) assert.equal(page.localStorage.getItem(k), null, `${stopAt}: ${k}`);
    assert.deepEqual(recordOf(page.localStorage), { hash: A, email: "a@x" }, stopAt);
    const next = loadAccounts({ shareWith: page });
    assert.equal(next.accounts.decide({ hash: B, email: "b@x" }), "other", `${stopAt}: 다음 로그인이 다시 확인한다`);
    assert.equal(next.accounts.decide({ hash: A, email: "a@x" }), "same", `${stopAt}: 앞 계정은 그대로 그 계정의 것으로 받는다`);
    assert.equal(page.accounts.writable(), true, `${stopAt}: 기억한 계정이 그대로라 이 페이지의 메모리(앞 계정)도 그 계정의 것`);
  }
});

// ── 쓰기와 다른 탭 ───────────────────────────────────────────────────────────

test("writable: 기억한 계정이 이 페이지가 아는 계정일 때만", () => {
  const page = loadAccounts({ initialStorage: { [ACCOUNT_KEY]: record(A, "a@x") } });
  assert.equal(page.accounts.writable(), true);
  const otherTab = loadAccounts({ shareWith: page });
  otherTab.localStorage.setItem(ACCOUNT_KEY, record(A, "new@x"));
  assert.equal(page.accounts.writable(), true, "이메일만 바뀌면 그대로");
  otherTab.accounts.replaceWith(B, "b@x");
  assert.equal(page.accounts.writable(), false, "다른 탭이 바꿨다");
  page.localStorage.setItem(ACCOUNT_KEY, "{");
  assert.equal(page.accounts.writable(), false, "망가진 값은 계정 없음이다");

  const fresh = loadAccounts();
  assert.equal(fresh.accounts.writable(), true, "기록이 없는 페이지");
  fresh.accounts.ensureRecord();
  assert.equal(fresh.accounts.writable(), true, "시작의 기록은 해시가 없어 그대로");
});

test("reloadsOnStorage: 기억한 계정의 해시가 바뀔 때만 다시 불러온다", () => {
  const { accounts } = loadAccounts();
  const ev = (key, oldValue, newValue) => accounts.reloadsOnStorage({ key, oldValue, newValue });
  assert.equal(ev(ACCOUNT_KEY, null, record(null, "a@x")), false, "시작의 기록");
  assert.equal(ev(ACCOUNT_KEY, record(null, "a@x"), record(A, "a@x")), true, "다른 탭이 합쳤다");
  assert.equal(ev(ACCOUNT_KEY, record(A, "a@x"), record(B, "b@x")), true, "다른 탭이 바꿨다");
  assert.equal(ev(ACCOUNT_KEY, record(A, "a@x"), record(A, "new@x")), false, "이메일만");
  assert.equal(ev(ACCOUNT_KEY, record(A, "a@x"), null), true, "지워졌다");
  assert.equal(ev(ACCOUNT_KEY, record(A, "a@x"), "{"), true, "망가졌다");
  assert.equal(ev(ACCOUNT_KEY, "{", null), false, "둘 다 계정 없음");
  assert.equal(ev("bible-sync-accounts", null, JSON.stringify({ active: A })), false, "다른 키");
  assert.equal(ev(null, null, null), false, "clear()");
});

test("withSwitchLock: 잠금이 있으면 하나씩, 없으면 그냥 실행한다", async () => {
  const first = loadAccounts({ locks: true });
  const second = loadAccounts({ shareWith: first });   // 같은 기기의 다른 탭
  const order = [];
  const run = (page, name) => page.accounts.withSwitchLock(async () => {
    order.push(`${name} 시작`);
    await new Promise((r) => setTimeout(r, 5));
    order.push(`${name} 끝`);
    return name;
  });
  assert.deepEqual(await Promise.all([run(first, "1"), run(second, "2")]), ["1", "2"]);
  assert.deepEqual(order, ["1 시작", "1 끝", "2 시작", "2 끝"]);
  assert.deepEqual(first.locks.granted, ["bible-account-switch", "bible-account-switch"]);
  const bare = loadAccounts();
  assert.equal(await bare.accounts.withSwitchLock(async () => 7), 7);
});
