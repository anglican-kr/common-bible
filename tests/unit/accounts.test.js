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

test("snapshotLegacy: 업데이트 전에 남은 이메일은 흔적이다 — 로그인에서 돌아온 페이지여도", async () => {
  // 옛 버전은 로그아웃할 때만 이메일을 지운다. 남은 이메일은 그 계정으로 쓰던 기기라는 뜻이다(기준 목록이 저장 공간 부족으로
  // 지워진 한 기기 사용자, 옛 버전에서 연결을 누른 뒤 업데이트가 끼어 돌아온 경우).
  const { accounts, localStorage } = loadAccounts({ initialStorage: {
    [SYNC_KEY]: "1", [EMAIL_KEY]: "a@example.com", [ATTEMPTS_KEY]: "0",
    [META_KEY]: meta("dev-1"), [DOC_KEY]: docWithCounts(["dev-1"]),
  } });
  accounts.snapshotLegacy({ redirectReturn: true });
  assert.deepEqual(accountsOf(localStorage).legacy, { email: "a@example.com", trace: true, signedIn: false });
  const B = await accounts.accountHash("b");
  assert.equal(accounts.decide({ hash: B, email: "b@example.com", source: "redirect" }), "ask");
  // 같은 계정이면 묻지 않는다: 이메일 비교가 흔적보다 먼저다.
  assert.equal(accounts.decide({ hash: B, email: "A@Example.com", source: "redirect" }), "adopt");
});

test("forgetSignedIn: 계정이 정해지기 전에만 업데이트 전의 로그인을 지운다", async () => {
  const { accounts, localStorage } = loadAccounts({ initialStorage: { [SYNC_KEY]: "1", [EMAIL_KEY]: "a@example.com" } });
  accounts.snapshotLegacy({ redirectReturn: false });
  const B = await accounts.accountHash("b");
  accounts.forgetSignedIn();
  assert.deepEqual(accountsOf(localStorage).legacy, { email: "a@example.com", trace: true, signedIn: false });
  assert.equal(accounts.decide({ hash: B, email: "b@example.com", source: "refresh" }), "ask");
  // 목록을 저장하지 못한 세션도 메모리의 값을 지운다.
  {
    const page = loadAccounts({ initialStorage: { [SYNC_KEY]: "1", [EMAIL_KEY]: "a@example.com" } });
    const setItem = page.localStorage.setItem;
    page.localStorage.setItem = (k, v) => { if (k === ACCOUNTS_KEY) throw new Error("refused"); setItem(k, v); };
    page.accounts.snapshotLegacy({ redirectReturn: false });
    page.accounts.forgetSignedIn();
    assert.equal(page.accounts.decide({ hash: B, email: "b@example.com", source: "refresh" }), "ask");
  }
  // 계정이 정해졌으면 목록을 바꾸지 않는다.
  {
    const kept = JSON.stringify({ active: "h", devices: { h: "d" } });
    const page = loadAccounts({ initialStorage: { [ACCOUNTS_KEY]: kept } });
    page.accounts.forgetSignedIn();
    assert.equal(page.localStorage.getItem(ACCOUNTS_KEY), kept);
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
  // 갱신 토큰도 업데이트 전의 이메일이 다른 계정이면 이메일과 흔적으로 판단한다. 이메일이 같거나 없으면 받아들인다.
  assert.equal(decide(legacy({ email: "x@example.com", trace: true, signedIn: true }), { hash: A, email: "a@example.com", source: "refresh" }), "ask");
  assert.equal(decide(legacy({ email: "x@example.com", trace: true, signedIn: true }), { hash: A, email: null, source: "refresh" }), "ask");
  assert.equal(decide(legacy({ email: "A@Example.com", trace: true, signedIn: true }), { hash: A, email: "a@example.com", source: "refresh" }), "adopt");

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

test("archive: 보관 트랜잭션은 디스크에 쓴 뒤에 끝난다(durability strict)", async () => {
  // 기본(relaxed)이면 끝난 뒤 디스크에 쓰기 전에 전원이 꺼질 때 보관 기록을 잃을 수 있다. 그때 localStorage는 이미 다음
  // 계정의 키를 담는다.
  const page = loadAccounts({ initialStorage: accountStorage });
  await page.accounts.archive("h1", "s1");
  const writes = page.transactions.filter((t) => t.db === "bible-user-data" && t.mode === "readwrite");
  assert.equal(writes.length, 1);
  assert.equal(writes[0].options?.durability, "strict");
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

// ── 계정 바꾸기와 이어 하기 ──────────────────────────────────────────────────

const SWITCHING_KEY = "bible-drive-switching";
const CACHE_KEYS = ["bible-drive-cache-file-id", "bible-drive-cache-etag", "bible-drive-cache-synced-hash"];
const A = "a".repeat(32);
const B = "b".repeat(32);

/** An account's data: a sync document with one bookmark and its device's chapter counts, a setting, the reading position. */
function accountData(name, deviceId) {
  return {
    [DOC_KEY]: JSON.stringify({
      bookmarks: { items: { [`bm-${name}`]: { id: `bm-${name}`, type: "bookmark", label: name, _u: 1 } }, tombstones: {} },
      settings: { fontSize: { v: name === "A" ? 20 : 16, _u: 1 } }, lastRead: { v: null, _u: 0 },
      reading: { counts: { [deviceId]: { gen: [1] } } },
    }),
    "bible-bookmarks": JSON.stringify([{ id: `bm-${name}` }]),
    "bible-font-size": name === "A" ? "20" : "16",
    "bible-last-read": JSON.stringify({ bookId: name === "A" ? "gen" : "exo", chapter: 1 }),
  };
}
const dataA = accountData("A", "dev-A");
const dataB = accountData("B", "dev-B");

/** The account keys as stored, null for a missing one. */
const accountKeysOf = (page) => Object.fromEntries(page.accounts.ACCOUNT_KEYS.map((k) => [k, page.localStorage.getItem(k)]));
const expectKeys = (page, data, msg) => {
  for (const k of page.accounts.ACCOUNT_KEYS) assert.equal(page.localStorage.getItem(k), data[k] ?? null, `${msg}: ${k}`);
};
const deviceIdOf = (page) => JSON.parse(page.localStorage.getItem(META_KEY)).deviceId;

/** A device using A, with B's data archived from earlier. Cache keys and device-only keys are set. */
async function deviceOnA({ withB = true, locks = false } = {}) {
  const page = loadAccounts({
    locks,
    initialStorage: {
      ...(withB ? dataB : {}), [META_KEY]: meta("dev-B"), [SEARCH_KEY]: "[]", [ATTEMPTS_KEY]: "0",
      ...Object.fromEntries(CACHE_KEYS.map((k) => [k, "x"])),
    },
  });
  if (withB) {
    await page.accounts.archive(B, "earlier");
    page.accounts.writeAccounts({ active: B, devices: { B: "dev-B" } });
  }
  for (const k of page.accounts.ACCOUNT_KEYS) page.localStorage.removeItem(k);
  for (const [k, v] of Object.entries(dataA)) page.localStorage.setItem(k, v);
  page.localStorage.setItem(META_KEY, meta("dev-A"));
  page.accounts.writeAccounts({ active: A, devices: withB ? { [B]: "dev-B", [A]: "dev-A" } : { [A]: "dev-A" } });
  return loadAccounts({ shareWith: page });
}

/** The state an uninterrupted switch from A to B leaves. */
function expectSwitchedToB(page, msg) {
  expectKeys(page, dataB, msg);
  assert.equal(page.localStorage.getItem(SWITCHING_KEY), null, msg);
  assert.deepEqual(accountsOf(page.localStorage), { active: B, devices: { [A]: "dev-A", [B]: "dev-B" } }, msg);
  assert.equal(deviceIdOf(page), "dev-B", msg);
  for (const k of CACHE_KEYS) assert.equal(page.localStorage.getItem(k), null, `${msg}: ${k}`);
  assert.deepEqual(plain(page.archived(A).keys), plain(Object.fromEntries(page.accounts.ACCOUNT_KEYS.map((k) => [k, dataA[k] ?? null]))), msg);
  assert.equal(page.localStorage.getItem(SEARCH_KEY), "[]", msg);
}

test("switchAccount: A에서 B로, 다시 A로", async () => {
  const onA = await deviceOnA({ withB: false });
  assert.equal(await onA.accounts.switchAccount(B), "switched");
  const onB = loadAccounts({ shareWith: onA });   // 바꾼 뒤 다시 불러온다
  const bDevice = deviceIdOf(onB);
  const docB = JSON.parse(dataB[DOC_KEY]);
  assert.equal(onB.store.saveLocal(docB), "saved");
  assert.equal(await onB.accounts.switchAccount(A), "switched");
  const back = loadAccounts({ shareWith: onB });
  expectKeys(back, dataA, "A의 데이터");
  assert.deepEqual(plain(back.store.loadReading().counts), { "dev-A": { gen: [1] } });
  assert.equal(deviceIdOf(back), "dev-A");
  assert.equal(back.store.getDeviceId(), "dev-A");
  assert.equal(back.archived(B).keys[DOC_KEY], JSON.stringify(docB));
  assert.deepEqual(accountsOf(back.localStorage), { active: A, devices: { [A]: "dev-A", [B]: bDevice } });
});

test("switchAccount: 처음 보는 계정은 빈 상태와 새 식별자", async () => {
  const onA = await deviceOnA({ withB: false });
  assert.equal(await onA.accounts.switchAccount(B), "switched");
  for (const k of onA.accounts.ACCOUNT_KEYS) assert.equal(onA.localStorage.getItem(k), null, k);
  for (const k of CACHE_KEYS) assert.equal(onA.localStorage.getItem(k), null, k);
  const { active, devices } = accountsOf(onA.localStorage);
  assert.equal(active, B);
  assert.equal(typeof devices[B], "string");
  assert.notEqual(devices[B], "dev-A");
  assert.equal(devices[A], "dev-A");
  assert.equal(deviceIdOf(onA), devices[B]);
  assert.equal(onA.localStorage.getItem(SEARCH_KEY), "[]");
  assert.equal(onA.localStorage.getItem(ATTEMPTS_KEY), "0");
});

test("switchAccount: 바꾼 결과는 이어 하기의 기준과 같다", async () => {
  const onA = await deviceOnA();
  assert.equal(await onA.accounts.switchAccount(B), "switched");
  expectSwitchedToB(onA, "멈추지 않은 바꾸기");
});

test("resumeSwitch: 단계마다 멈췄다 다시 연다", async () => {
  const marker = JSON.stringify({ from: A, to: B, id: "s1" });
  /** @type {Record<string, (page: any) => Promise<void>>} */
  const stops = {
    "표시만 쓴 뒤": async (p) => { p.localStorage.setItem(SWITCHING_KEY, marker); },
    "보관 트랜잭션이 취소된 뒤": async (p) => {
      p.localStorage.setItem(SWITCHING_KEY, marker);
      p.failNextCommit();
      await assert.rejects(p.accounts.archive(A, "s1"));
    },
    "보관한 뒤": async (p) => {
      p.localStorage.setItem(SWITCHING_KEY, marker);
      await p.accounts.archive(A, "s1");
    },
    "키 일부를 바꾼 뒤": async (p) => {
      p.localStorage.setItem(SWITCHING_KEY, marker);
      await p.accounts.archive(A, "s1");
      for (const k of p.accounts.ACCOUNT_KEYS) p.localStorage.removeItem(k);
      p.localStorage.setItem(DOC_KEY, dataB[DOC_KEY]);
    },
    "active를 바꾼 뒤": async (p) => {
      p.localStorage.setItem(SWITCHING_KEY, marker);
      await p.accounts.archive(A, "s1");
      assert.equal(p.accounts.restoreKeys(await p.accounts.readArchive(B)), true);
      p.accounts.writeAccounts({ active: B, devices: { [A]: "dev-A", [B]: "dev-B" } });
    },
  };
  for (const [name, stop] of Object.entries(stops)) {
    const onA = await deviceOnA();
    await stop(onA);
    const reopened = loadAccounts({ shareWith: onA });
    assert.equal(reopened.accounts.writable(), false, `${name}: 표시가 있는 동안 쓰지 않는다`);
    assert.equal(await reopened.accounts.resumeSwitch(), "resumed", name);
    expectSwitchedToB(reopened, name);
    assert.equal(await reopened.accounts.resumeSwitch(), "none", `${name}: 두 번째`);
  }
});

test("resumeSwitch: 지난 바꾸기의 보관 기록을 마친 것으로 보지 않는다", async () => {
  const onA = await deviceOnA();
  const stale = { ...dataA, "bible-font-size": "12" };
  for (const [k, v] of Object.entries(stale)) onA.localStorage.setItem(k, v);
  await onA.accounts.archive(A, "earlier");   // A의 옛 기록
  for (const [k, v] of Object.entries(dataA)) onA.localStorage.setItem(k, v);
  onA.localStorage.setItem(SWITCHING_KEY, JSON.stringify({ from: A, to: B, id: "s2" }));
  const reopened = loadAccounts({ shareWith: onA });
  assert.equal(await reopened.accounts.resumeSwitch(), "resumed");
  expectSwitchedToB(reopened, "처음부터");
  assert.equal(reopened.archived(A).switchId, "s2");
});

test("switchAccount: 표시가 남아 있으면 다시 보관하지 않는다", async () => {
  const onA = await deviceOnA();
  onA.localStorage.setItem(SWITCHING_KEY, JSON.stringify({ from: A, to: B, id: "s1" }));
  await onA.accounts.archive(A, "s1");
  assert.equal(onA.accounts.restoreKeys(await onA.accounts.readArchive(B)), true);
  // active를 바꾸기 전에 멈췄다. 다시 연 페이지가 같은 계정으로 다시 바꾼다.
  const reopened = loadAccounts({ shareWith: onA });
  assert.equal(await reopened.accounts.switchAccount(B), "switched");
  expectSwitchedToB(reopened, "이어 했다");
  assert.equal(reopened.archived(A).keys[DOC_KEY], dataA[DOC_KEY]);
});

test("switchAccount: 복원이 거절되면 A로 되돌린다", async () => {
  const onA = await deviceOnA();
  const setItem = onA.localStorage.setItem;
  onA.localStorage.setItem = (k, v) => {
    if (k === "bible-bookmarks" && v === dataB["bible-bookmarks"]) throw Object.assign(new Error("full"), { name: "QuotaExceededError" });
    setItem(k, v);
  };
  assert.equal(await onA.accounts.switchAccount(B), "failed");
  expectKeys(onA, dataA, "A의 키");
  assert.equal(accountsOf(onA.localStorage).active, A);
  assert.equal(onA.localStorage.getItem(SWITCHING_KEY), null);
  assert.equal(deviceIdOf(onA), "dev-A");
  assert.equal(onA.accounts.writable(), true);
});

test("switchAccount: 되돌리기도 거절되면 표시를 남기고 다음에 이어 한다", async () => {
  const onA = await deviceOnA();
  const setItem = onA.localStorage.setItem;
  onA.localStorage.setItem = (k, v) => {
    if (k === "bible-bookmarks") throw Object.assign(new Error("full"), { name: "QuotaExceededError" });
    setItem(k, v);
  };
  assert.equal(await onA.accounts.switchAccount(B), "failed");
  assert.notEqual(onA.localStorage.getItem(SWITCHING_KEY), null);
  assert.equal(onA.archived(A).keys[DOC_KEY], dataA[DOC_KEY]);
  assert.equal(onA.accounts.writable(), false);
  onA.localStorage.setItem = setItem;   // 저장 공간이 생겼다
  const reopened = loadAccounts({ shareWith: onA });
  assert.equal(await reopened.accounts.resumeSwitch(), "resumed");
  expectSwitchedToB(reopened, "다음에 연 앱");
});

test("switchAccount: 보관하지 못하면 바꾸지 않는다", async () => {
  const onA = await deviceOnA();
  onA.failNextCommit();
  assert.equal(await onA.accounts.switchAccount(B), "failed");
  expectKeys(onA, dataA, "A의 키");
  assert.equal(accountsOf(onA.localStorage).active, A);
  assert.equal(onA.localStorage.getItem(SWITCHING_KEY), null);
  assert.equal(onA.archived(A), undefined);
  assert.equal(onA.accounts.writable(), true);
});

test("discardAndAdopt: 계정 데이터만 지운다", async () => {
  const page = loadAccounts({
    initialStorage: {
      ...dataA, [BASE_KEY]: "{}", [META_KEY]: meta("dev-old"), [SEARCH_KEY]: "[]", [ATTEMPTS_KEY]: "1",
      ...Object.fromEntries(CACHE_KEYS.map((k) => [k, "x"])),
    },
  });
  page.accounts.snapshotLegacy({ redirectReturn: false });
  assert.equal(page.accounts.discardAndAdopt(A), true);
  for (const k of [...page.accounts.ACCOUNT_KEYS, ...CACHE_KEYS]) assert.equal(page.localStorage.getItem(k), null, k);
  assert.equal(page.localStorage.getItem(SEARCH_KEY), "[]");
  assert.equal(page.localStorage.getItem(ATTEMPTS_KEY), "1");
  const id = deviceIdOf(page);
  assert.notEqual(id, "dev-old");
  assert.deepEqual(accountsOf(page.localStorage), { active: A, devices: { [A]: id } });
  assert.equal(page.accounts.writable(), true);
});

test("adopt: 지금 식별자를 이어받고 흔적을 지운다, 저장하지 못하면 거짓", () => {
  const page = loadAccounts({ initialStorage: { [META_KEY]: meta("dev-1"), [SYNC_KEY]: "1" } });
  page.accounts.snapshotLegacy({ redirectReturn: false });
  assert.equal(page.accounts.adopt(A), true);
  assert.deepEqual(accountsOf(page.localStorage), { active: A, devices: { [A]: "dev-1" } });
  const other = loadAccounts({ initialStorage: { [META_KEY]: meta("dev-1") } });
  const setItem = other.localStorage.setItem;
  other.localStorage.setItem = (k, v) => { if (k === ACCOUNTS_KEY) throw new Error("refused"); setItem(k, v); };
  assert.equal(other.accounts.adopt(A), false);
  assert.equal(other.accounts.writable(), true, "이 페이지가 아는 계정도 그대로다");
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
  const onA = await deviceOnA({ locks: true });
  await onA.accounts.switchAccount(B);
  assert.ok(onA.locks.granted.includes("bible-account-switch"));
  const bare = loadAccounts();
  assert.equal(await bare.accounts.withSwitchLock(async () => 7), 7);
});

test("switchAccount: 앞 버전으로 되돌렸던 기기는 bible-sync-meta의 식별자를 앞 계정의 것으로 적는다", async () => {
  const onA = await deviceOnA();
  onA.accounts.writeAccounts({ active: A, devices: { [A]: "before-rollback", [B]: "dev-B" } });
  assert.equal(await onA.accounts.switchAccount(B), "switched");
  assert.equal(accountsOf(onA.localStorage).devices[A], "dev-A");
});

// ── 다른 탭의 바꾸기 ─────────────────────────────────────────────────────────

test("reloadsOnStorage: 바꾸기 표시가 생기거나 active가 바뀔 때만 다시 불러온다", () => {
  const { accounts } = loadAccounts();
  const SWITCHING_KEY = "bible-drive-switching";
  const list = (active, extra = {}) => JSON.stringify({ active, devices: {}, ...extra });
  const marker = JSON.stringify({ from: A, to: B, id: "s1" });
  const cases = [
    // [이름, key, oldValue, newValue, 다시 불러오는가]
    ["표시가 생긴다", SWITCHING_KEY, null, marker, true],
    ["망가진 표시가 생겨도", SWITCHING_KEY, null, "{", true],
    ["표시가 지워진다(바꾸기를 마쳤다. active가 바뀐 때 이미 다시 불렀다)", SWITCHING_KEY, marker, null, false],
    ["표시가 다시 쓰인다", SWITCHING_KEY, marker, marker, false],
    ["다른 계정으로 바뀐다", ACCOUNTS_KEY, list(A), list(B), true],
    ["처음 로그인에서 합쳤다(없음에서 계정으로)", ACCOUNTS_KEY, list(null), list(A), true],
    ["목록이 지워진다", ACCOUNTS_KEY, list(A), null, true],
    ["망가진 값에서 계정으로", ACCOUNTS_KEY, "{", list(A), true],
    ["흔적을 처음 적는다(active: null)", ACCOUNTS_KEY, null, list(null, { legacy: { email: "", trace: false, signedIn: false } }), false],
    ["기기 식별자만 바뀐다", ACCOUNTS_KEY, list(A), JSON.stringify({ active: A, devices: { [A]: "dev-2" } }), false],
    ["망가진 값끼리", ACCOUNTS_KEY, "{", "[]", false],
    ["다른 키", "bible-bookmarks-v2", null, "{}", false],
    ["모두 지웠다(clear)", null, null, null, false],
  ];
  for (const [name, key, oldValue, newValue, want] of cases) {
    assert.equal(accounts.reloadsOnStorage({ key, oldValue, newValue }), want, name);
  }
});

test("ready: 앱이 시작에서 놓기 전에는 이어 할 것이 없다", async () => {
  const { accounts } = loadAccounts();
  assert.equal(await accounts.ready, "none");
});
