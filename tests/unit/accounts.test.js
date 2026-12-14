// ── Unit tests for js/sync/accounts.js ───────────────────────────────────────
// Account-scoped data on this device (ADR-080, 구현 계획 drive-sync-redesign-stage1-plan.md 작업 2-4). The harness
// loads idb.js, the real store-v2.js and accounts.js in one vm context (loadAccounts); a new load on the same storage
// is a reload or a second tab.

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import { loadAccounts } from "./harness.js";

const ACCOUNTS_KEY = "bible-sync-accounts";
const META_KEY = "bible-sync-meta";
const DOC_KEY = "bible-bookmarks-v2";
const BASE_KEY = "bible-drive-base-ids";
const SYNC_KEY = "bible-drive-sync";
const EMAIL_KEY = "bible-drive-sync-email";
const ATTEMPTS_KEY = "bible-drive-redirect-attempts";

const meta = (deviceId) => JSON.stringify({ schemaVersion: 2, deviceId });
const docWithCounts = (devices) => JSON.stringify({
  bookmarks: { items: {}, tombstones: {} }, settings: {}, lastRead: { v: null, _u: 0 },
  reading: { counts: Object.fromEntries(devices.map((d) => [d, { gen: [1] }])) },
});
const accountsOf = (ls) => JSON.parse(ls.getItem(ACCOUNTS_KEY));
// A value from the module's vm context as a plain value of this one (deepEqual compares prototypes).
const plain = (x) => JSON.parse(JSON.stringify(x));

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

// ── 계정 목록 ────────────────────────────────────────────────────────────────

test("readAccounts: 망가진 값은 null, writeAccounts는 저장 결과를 돌려준다", () => {
  const { accounts, localStorage } = loadAccounts();
  assert.equal(accounts.readAccounts(), null);
  for (const bad of ["{", "[]", '"x"', JSON.stringify({ active: 3, devices: {} }), JSON.stringify({ active: null, devices: { a: 1 } })]) {
    localStorage.setItem(ACCOUNTS_KEY, bad);
    assert.equal(accounts.readAccounts(), null, bad);
  }
  assert.equal(accounts.writeAccounts({ active: "a", devices: { a: "d1" } }), true);
  assert.deepEqual(plain(accounts.readAccounts()), { active: "a", devices: { a: "d1" } });
  localStorage.setItem = () => { throw Object.assign(new Error("full"), { name: "QuotaExceededError" }); };
  assert.equal(accounts.writeAccounts({ active: "b", devices: {} }), false);
});

// ── 업데이트 전의 흔적 ───────────────────────────────────────────────────────

test("snapshotLegacy: 흔적을 처음 한 번만 적는다", async () => {
  const traces = {
    "동기화 켜짐": { [SYNC_KEY]: "1" },
    "시도 횟수 키": { [ATTEMPTS_KEY]: "0" },
    "기준 목록": { [BASE_KEY]: "{}" },
    "다른 기기의 장 횟수": { [META_KEY]: meta("me"), [DOC_KEY]: docWithCounts(["me", "other"]) },
  };
  for (const [name, storage] of Object.entries(traces)) {
    const { accounts, localStorage } = loadAccounts({ initialStorage: { ...storage, [EMAIL_KEY]: "a@example.com" } });
    accounts.snapshotLegacy({ redirectReturn: false });
    const { legacy } = accountsOf(localStorage);
    assert.equal(legacy.trace, true, name);
    assert.equal(legacy.email, "a@example.com", name);
    assert.equal(legacy.signedIn, name === "동기화 켜짐", name);
  }
  // 이 기기의 장 횟수만 있으면 흔적이 아니다.
  {
    const { accounts, localStorage } = loadAccounts({ initialStorage: { [META_KEY]: meta("me"), [DOC_KEY]: docWithCounts(["me"]) } });
    accounts.snapshotLegacy({ redirectReturn: false });
    assert.deepEqual(accountsOf(localStorage), { active: null, devices: {}, legacy: { email: "", trace: false, signedIn: false } });
  }
  // 이미 있으면 바꾸지 않는다.
  {
    const kept = JSON.stringify({ active: "h", devices: { h: "d" } });
    const { accounts, localStorage } = loadAccounts({ initialStorage: { [ACCOUNTS_KEY]: kept, [SYNC_KEY]: "1" } });
    accounts.snapshotLegacy({ redirectReturn: false });
    assert.equal(localStorage.getItem(ACCOUNTS_KEY), kept);
  }
  // 저장소가 쓰기를 거절해도 그 세션은 메모리의 값으로 판단한다.
  {
    const { accounts, localStorage } = loadAccounts({ initialStorage: { [BASE_KEY]: "{}", [EMAIL_KEY]: "a@example.com" } });
    const setItem = localStorage.setItem;
    localStorage.setItem = (k, v) => { if (k === ACCOUNTS_KEY) throw new Error("refused"); setItem(k, v); };
    accounts.snapshotLegacy({ redirectReturn: false });
    assert.equal(localStorage.getItem(ACCOUNTS_KEY), null);
    const hash = await accounts.accountHash("b");
    assert.equal(accounts.decide({ hash, email: "b@example.com", source: "redirect" }), "ask");
    assert.equal(accounts.decide({ hash, email: "a@example.com", source: "redirect" }), "adopt");
  }
});

test("snapshotLegacy: 로그인에서 돌아온 페이지에서는 켜짐과 시도 횟수를 세지 않는다", () => {
  {
    const { accounts, localStorage } = loadAccounts({ initialStorage: { [SYNC_KEY]: "1", [ATTEMPTS_KEY]: "1" } });
    accounts.snapshotLegacy({ redirectReturn: true });
    const { legacy } = accountsOf(localStorage);
    assert.equal(legacy.trace, false);
    assert.equal(legacy.signedIn, false);
  }
  {
    const { accounts, localStorage } = loadAccounts({ initialStorage: { [SYNC_KEY]: "1", [ATTEMPTS_KEY]: "1", [BASE_KEY]: "{}" } });
    accounts.snapshotLegacy({ redirectReturn: true });
    const { legacy } = accountsOf(localStorage);
    assert.equal(legacy.trace, true);
    assert.equal(legacy.signedIn, false);
  }
});

// ── 판단 ─────────────────────────────────────────────────────────────────────

test("decide: 표대로 판단한다", async () => {
  const A = await (loadAccounts().accounts.accountHash("a"));
  const B = await (loadAccounts().accounts.accountHash("b"));
  /** @param {Record<string, string>} storage @param {any} args @param {boolean} [snapshot] */
  const decide = (storage, args, snapshot = true) => {
    const { accounts } = loadAccounts({ initialStorage: storage });
    if (snapshot) accounts.snapshotLegacy({ redirectReturn: false });
    return accounts.decide(args);
  };
  const withActive = (active) => ({ [ACCOUNTS_KEY]: JSON.stringify({ active, devices: { [active]: "d" } }), [META_KEY]: meta("d") });
  assert.equal(decide(withActive(A), { hash: A, email: "a@example.com", source: "redirect" }), "same");
  assert.equal(decide(withActive(A), { hash: B, email: "b@example.com", source: "refresh" }), "switch");

  const legacy = (l) => ({ [ACCOUNTS_KEY]: JSON.stringify({ active: null, devices: {}, legacy: l }) });
  assert.equal(decide(legacy({ email: "", trace: true, signedIn: true }), { hash: A, email: "a@example.com", source: "refresh" }), "adopt");
  assert.equal(decide(legacy({ email: "a@example.com", trace: true, signedIn: false }), { hash: A, email: "a@example.com", source: "redirect" }), "adopt");
  assert.equal(decide(legacy({ email: "x@example.com", trace: true, signedIn: false }), { hash: A, email: "a@example.com", source: "redirect" }), "ask");
  assert.equal(decide(legacy({ email: "", trace: true, signedIn: false }), { hash: A, email: "a@example.com", source: "redirect" }), "ask");
  assert.equal(decide(legacy({ email: "x@example.com", trace: false, signedIn: false }), { hash: A, email: "a@example.com", source: "redirect" }), "adopt");
  // 로그인한 채 업데이트한 기기라도 로그인 단추로 받은 토큰이면 이메일과 흔적으로 판단한다.
  assert.equal(decide(legacy({ email: "x@example.com", trace: true, signedIn: true }), { hash: A, email: "a@example.com", source: "redirect" }), "ask");

  // legacy를 읽지 못하면 기준 목록과 다른 기기의 장 횟수만 본다.
  const broken = { [ACCOUNTS_KEY]: "{" };
  assert.equal(decide({ ...broken, [BASE_KEY]: "{}" }, { hash: A, email: "a@example.com", source: "refresh" }), "ask");
  assert.equal(decide({ ...broken, [META_KEY]: meta("me"), [DOC_KEY]: docWithCounts(["other"]) }, { hash: A, email: "a@example.com", source: "redirect" }), "ask");
  assert.equal(decide({ ...broken, [SYNC_KEY]: "1", [ATTEMPTS_KEY]: "1" }, { hash: A, email: "a@example.com", source: "refresh" }), "adopt");
});

test("decide: 같은 계정의 식별자가 다르면 bible-sync-meta의 것을 적는다", async () => {
  const { accounts, localStorage } = loadAccounts({
    initialStorage: {
      [ACCOUNTS_KEY]: JSON.stringify({ active: "h1", devices: { h1: "old", h2: "other" } }),
      [META_KEY]: meta("rolled-back"),
    },
  });
  assert.equal(accounts.decide({ hash: "h1", email: "a@example.com", source: "refresh" }), "same");
  assert.deepEqual(accountsOf(localStorage).devices, { h1: "rolled-back", h2: "other" });
});

// ── 보관함 ───────────────────────────────────────────────────────────────────

const SEARCH_KEY = "bible-search-history";
const accountStorage = {
  [DOC_KEY]: JSON.stringify({ bookmarks: { items: { b1: { id: "b1", _u: 1 } }, tombstones: {} }, settings: {}, lastRead: { v: null, _u: 0 } }),
  "bible-bookmarks": JSON.stringify([{ id: "b1" }]),
  "bible-font-size": "20",
  "bible-theme": "dark",
  "bible-last-read": JSON.stringify({ bookId: "gen", chapter: 3 }),
};

test("ACCOUNT_KEYS: 동기화 문서, 옛 트리, 설정 14개, 읽던 위치, 기준 목록", () => {
  const { accounts, store } = loadAccounts();
  assert.deepEqual([...accounts.ACCOUNT_KEYS], [
    DOC_KEY, "bible-bookmarks", ...store.storageKeys.settings, "bible-last-read", BASE_KEY,
  ]);
  assert.equal(store.storageKeys.settings.length, 14);
});

test("archive와 restoreKeys: 보관한 키가 그대로 돌아온다", async () => {
  const page = loadAccounts({ initialStorage: { ...accountStorage, [SEARCH_KEY]: '["창세기"]' } });
  const { accounts, localStorage } = page;
  await accounts.archive("h1", "s1");
  const rec = page.archived("h1");
  assert.equal(rec.switchId, "s1");
  assert.equal(typeof rec.at, "number");
  assert.equal(rec.keys["bible-color-scheme"], null);
  for (const k of accounts.ACCOUNT_KEYS) localStorage.removeItem(k);
  const back = await accounts.readArchive("h1");
  assert.equal(accounts.restoreKeys(back), true);
  for (const [k, v] of Object.entries(accountStorage)) assert.equal(localStorage.getItem(k), v, k);
  for (const k of accounts.ACCOUNT_KEYS) if (!(k in accountStorage)) assert.equal(localStorage.getItem(k), null, k);
  assert.equal(localStorage.getItem(SEARCH_KEY), '["창세기"]');
  assert.equal(await accounts.readArchive("nobody"), null);
});

test("archive: 트랜잭션이 취소되면 거절한다", async () => {
  const page = loadAccounts({ initialStorage: accountStorage });
  await page.accounts.archive("h1", "old");
  page.failNextCommit();
  await assert.rejects(page.accounts.archive("h1", "new"), (e) => e.name === "QuotaExceededError");
  assert.equal(page.archived("h1").switchId, "old");
  for (const [k, v] of Object.entries(accountStorage)) assert.equal(page.localStorage.getItem(k), v, k);
});

test("restoreKeys: 기록이 없으면 계정 키를 지운다", () => {
  const { accounts, localStorage } = loadAccounts({
    initialStorage: { ...accountStorage, [BASE_KEY]: "{}", [SEARCH_KEY]: "[]", [META_KEY]: meta("d") },
  });
  assert.equal(accounts.restoreKeys(null), true);
  for (const k of accounts.ACCOUNT_KEYS) assert.equal(localStorage.getItem(k), null, k);
  assert.equal(localStorage.getItem(SEARCH_KEY), "[]");
  assert.equal(localStorage.getItem(META_KEY), meta("d"));
});

test("restoreKeys: 쓰기가 거절되면 앞 계정의 키가 남지 않는다", () => {
  const { accounts, localStorage } = loadAccounts({ initialStorage: accountStorage });
  const setItem = localStorage.setItem;
  localStorage.setItem = (k, v) => {
    if (k === "bible-bookmarks") throw Object.assign(new Error("full"), { name: "QuotaExceededError" });
    setItem(k, v);
  };
  const other = { switchId: "s", at: 1, keys: { [DOC_KEY]: "{}", "bible-bookmarks": "[]", "bible-font-size": "16" } };
  assert.equal(accounts.restoreKeys(other), false);
  assert.equal(localStorage.getItem("bible-bookmarks"), null);
  assert.equal(localStorage.getItem("bible-theme"), null);
});
