// ── Unit tests for js/app/move-notice.js (ADR-113) ──────────────────────────
// Run with: node --test tests/unit/move-notice.test.js
//
// The MOVE_NOTICE block: when the notice is due, which text it shows, and maybeShow — the one automatic show per page
// load, and the notice that cannot be closed (ADR-113 §7). The dialog itself (buttons, link, focus, sizes) is covered by
// tests/e2e/test_move_notice.py.

import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../js/app/move-notice.js"), "utf8");
const BLOCK = SOURCE.slice(SOURCE.indexOf("// ── BEGIN MOVE_NOTICE ──"), SOURCE.indexOf("// ── END MOVE_NOTICE ──"));

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;
const KEY = "bible-move-notice-at";

function load(opts = {}) {
  const {
    movedTo = "https://viamedia.anglican.kr", stored = {}, onLine = true, visibilityState = "visible", reopened = false,
    platform = "ios-safari", busy = false, playerSheet = false, searching = false, updateOpen = false, setThrows = false, kinds = ["connect"], loadVersion = async () => "2.4.3",
    closesAt = null, answers = true, playing = false, windowOpen = false,
    reread = true, closesAtNow = closesAt,
  } = opts;
  const items = { ...stored };
  const state = { now: NOW, opened: 0, locked: 0, unlocked: 0, refreshed: 0, asked: [], timers: [], whenClear: [], updateOpen, busy, items, visibilityState, windowOpen, playing, answers };
  const ctx = {
    Number, String, Date: class extends Date { static now() { return state.now; } }, Promise, TypeError,
    navigator: { onLine },
    localStorage: {
      getItem: (k) => (k in items ? items[k] : null),
      setItem: (k, v) => { if (setThrows) throw new Error("full"); items[k] = String(v); },
      removeItem: (k) => { delete items[k]; },
    },
    document: {
      get visibilityState() { return state.visibilityState; },
      getElementById: (id) => (id === "update-modal" ? { hidden: !state.updateOpen } : null),
      querySelector: (sel) => (searching && sel === ".search-view-results > .loading" ? {} : null),
    },
    window: {
      loadVersion,
      tabHistory: { reopenedForUpdate: () => reopened },
      install: { detectPlatform: () => platform },
      userBusy: () => state.busy || state.updateOpen,
      appOverlay: { whenNoOverlayOpen: (fn) => { state.whenClear.push(fn); }, anyOverlayShown: () => playerSheet, anyOverlayOpen: () => state.windowOpen || state.updateOpen },
      getCurrentAudio: () => ({ paused: !state.playing }),
    },
    fetch: async (url, init) => {
      state.asked.push([url, init?.method, init?.cache]);
      const answer = typeof state.answers === "function" ? await state.answers() : state.answers;
      if (answer === "throw") throw new TypeError("network");
      return { ok: answer };
    },
    setTimeout: (fn, ms) => { state.timers.push({ fn, ms }); },
    unlock: () => { state.unlocked++; },
    refresh: () => { state.refreshed++; },
    open: (lock) => { if (lock) state.locked++; else state.opened++; },
    // The kinds the sync goes through, one per look; the last one stays.
    currentKind: () => (kinds.length > 1 ? kinds.shift() : kinds[0]),
  };
  // loadVersion() decides whether the notice is on.
  const real = ctx.window.loadVersion;
  ctx.window.loadVersion = async () => { const v = await real(); Object.assign(ctx.window, { appVersion: v, appMovedTo: movedTo, appClosesAt: closesAt }); return v; };
  // What the server's data says now, which may differ from what the page read when it loaded.
  ctx.window.rereadMove = async () => { if (reread) ctx.window.appClosesAt = closesAtNow; return reread; };
  vm.createContext(ctx);
  vm.runInContext(`${BLOCK}\nglobalThis.api = { moveNoticeDue, moveNoticeKind, newAddressUrl, maybeShow, active, closed, closingLine, lockOnReturn, unlockOnReturn, remindOnReturn };`, ctx, { filename: "move-notice.js" });
  return {
    ...ctx.api, state, ctx,
    /** Run the timers waiting now, and what they await. */
    async tick() {
      const running = state.timers.splice(0).map((t) => t.fn());
      let done = false;
      Promise.all(running).then(() => { done = true; });
      // The waits for the first sync: each step moves the clock and runs the next one.
      for (let i = 0; i < 200 && !done; i++) {
        await new Promise((r) => { setImmediate(r); });
        if (state.waits) for (const t of state.timers.splice(0)) { state.now += t.ms; t.fn(); }
      }
    },
  };
}

test("due: 적힌 때가 없거나 7일이 지났거나 미래면 연다", () => {
  const { moveNoticeDue } = load();
  assert.equal(moveNoticeDue(NOW, null), true);
  assert.equal(moveNoticeDue(NOW, "abc"), true);
  assert.equal(moveNoticeDue(NOW, String(NOW)), false);
  assert.equal(moveNoticeDue(NOW, String(NOW - 7 * DAY + 1)), false);
  assert.equal(moveNoticeDue(NOW, String(NOW - 7 * DAY)), true);
  assert.equal(moveNoticeDue(NOW, String(NOW + 1)), true, "기기의 시각이 뒤로 갔다");
});

test("kind: 로그인에서 막 돌아온 화면도 연결된 것으로 본다", () => {
  const { moveNoticeKind } = load();
  for (const s of ["DISABLED", "IDLE", "SYNCING", "OFFLINE"]) {
    assert.equal(moveNoticeKind(true, s, true), "connected", s);
    assert.equal(moveNoticeKind(true, s, false), "pending", `${s}: 아직 올리지 않은 것이 이어진다고 하지 않는다`);
  }
  for (const s of ["NEEDS_CONSENT", "ERROR"]) assert.equal(moveNoticeKind(true, s, true), "connect", s);
  assert.equal(moveNoticeKind(false, "DISABLED", true), "connect");
});

test("newAddressUrl: 아이폰의 홈 화면 앱에서는 Safari로 연다. 앱 안의 화면에서는 홈 화면에 추가할 수 없다", () => {
  const { newAddressUrl } = load();
  const web = "https://viamedia.anglican.kr/?from=bible";
  const safari = "x-safari-https://viamedia.anglican.kr/?from=bible";
  assert.equal(newAddressUrl(web, true, 17), safari);
  assert.equal(newAddressUrl(web, true, 26), safari);
  assert.equal(newAddressUrl(web, true, 16), "https://viamedia.anglican.kr/", "iOS 16은 Safari로 넘기지 못한다. 앱 안의 화면에서는 설치할 수 없으므로 설치 안내를 부르는 표시도 뺀다");
  assert.equal(newAddressUrl(web, false, 17), web, "브라우저 탭에서는 새 탭이 열린다");
  assert.equal(newAddressUrl(web, true, 0), web, "안드로이드와 데스크톱");
});

test("maybeShow: 1.5초 뒤, 데이터 버전을 받은 다음에 연다", async () => {
  let answer = () => {};
  const h = load({ loadVersion: () => new Promise((r) => { answer = r; }) });
  h.maybeShow();
  assert.deepEqual(h.state.timers.map((t) => t.ms), [1500]);
  const done = h.tick();
  await Promise.resolve();
  assert.equal(h.state.opened, 0, "아직 켜졌는지 모른다");
  answer("2.4.3");
  await done;
  assert.equal(h.state.opened, 1);
});

for (const [why, opts] of [
  ["안내가 꺼져 있다", { movedTo: null }],
  ["닫은 지 7일이 되지 않았다", { stored: { [KEY]: String(NOW - DAY) } }],
  ["연결이 없다", { onLine: false }],
  ["화면이 가려졌다", { visibilityState: "hidden" }],
  ["업데이트로 다시 불러온 화면이다", { reopened: true }],
  ["인앱브라우저다", { platform: "in-app" }],
  ["다른 창이 열려 있거나 하던 일이 있다", { busy: true }],
  ["플레이어 시트가 열려 있다(userBusy는 세지 않는다)", { playerSheet: true }],
  ["검색 결과를 기다리는 중이다(구절이면 곧 그 장으로 옮겨 안내를 닫는다)", { searching: true }],
  ["닫은 때를 저장할 수 없다", { setThrows: true }],
]) {
  test(`maybeShow: 열지 않는다 — ${why}`, async () => {
    const h = load(opts);
    h.maybeShow();
    await h.tick();
    assert.equal(h.state.opened, 0);
    assert.equal(h.state.timers.length + h.state.whenClear.length, 0, "다음에 앱을 열 때 다시 본다");
  });
}

test("maybeShow: 저장할 수 있는지 본 흔적을 남기지 않는다", async () => {
  const fresh = load();
  fresh.maybeShow();
  await fresh.tick();
  assert.deepEqual(fresh.state.items, {});
  const old = String(NOW - 8 * DAY);
  const again = load({ stored: { [KEY]: old } });
  again.maybeShow();
  await again.tick();
  assert.deepEqual(again.state.items, { [KEY]: old });
});

test("maybeShow: 업데이트 모달이 열려 있으면 닫힌 뒤 1.5초 뒤에 다시 판단한다", async () => {
  const h = load({ updateOpen: true });
  h.maybeShow();
  await h.tick();
  assert.equal(h.state.opened, 0);
  assert.equal(h.state.whenClear.length, 1);
  h.state.updateOpen = false;
  h.state.whenClear.splice(0)[0]();
  assert.equal(h.state.opened, 0, "「업데이트」를 눌렀으면 곧 다시 불러온다");
  assert.deepEqual(h.state.timers.map((t) => t.ms), [1500]);
  await h.tick();
  assert.equal(h.state.opened, 1);
});

test("maybeShow: 업데이트 모달을 닫고 다른 일을 시작했으면 열지 않는다", async () => {
  const h = load({ updateOpen: true });
  h.maybeShow();
  await h.tick();
  h.state.updateOpen = false;
  h.state.busy = true;
  h.state.whenClear.splice(0)[0]();
  await h.tick();
  assert.equal(h.state.opened, 0);
});

test("maybeShow: 첫 동기화가 끝나기를 잠깐 기다린다", async () => {
  const h = load({ kinds: ["pending", "pending", "connected"] });
  h.state.waits = true;
  h.maybeShow();
  await h.tick();
  assert.equal(h.state.opened, 1);
  assert.equal(h.state.now - NOW, 500, "끝나자마자 연다");
});

test("maybeShow: 첫 동기화가 끝나지 않으면 4초만 기다리고 연다", async () => {
  const h = load({ kinds: ["pending"] });
  h.state.waits = true;
  h.maybeShow();
  await h.tick();
  assert.equal(h.state.opened, 1);
  assert.equal(h.state.now - NOW, 4000);
});

test("maybeShow: 데이터 버전이 10초 넘게 걸리면 읽는 도중이므로 다음에 앱을 열 때로 미룬다", async () => {
  for (const [late, opened] of [[10_000, 1], [10_001, 0]]) {
    const h = load({ loadVersion: async () => { h.state.now += late; return "2.4.3"; } });
    h.maybeShow();
    await h.tick();
    assert.equal(h.state.opened, opened, String(late));
  }
});

test("maybeShow: loadVersion이 실패하면 열지 않는다", async () => {
  const h = load({ loadVersion: async () => { throw new Error("network"); } });
  h.maybeShow();
  await h.tick();
  assert.equal(h.state.opened, 0);
});

// ── 닫을 수 없는 안내(ADR-113 §7) ──

const CLOSED = { closesAt: NOW };

test("closed: 적은 때부터 닫힌 것으로 본다. 안내가 꺼져 있거나 날짜가 없으면 아니다", async () => {
  for (const [opts, want] of [
    [{ closesAt: NOW }, true], [{ closesAt: NOW - DAY }, true], [{ closesAt: NOW + 1 }, false], [{ closesAt: null }, false],
    [{ closesAt: NOW, movedTo: null }, false],
  ]) {
    const h = load(opts);
    await vm.runInContext("window.loadVersion()", h.ctx);
    assert.equal(h.closed(NOW), want, JSON.stringify(opts));
  }
});

test("closingLine: 정한 날 전에만 한국 날짜로 미리 알린다", () => {
  const { closingLine } = load();
  const at = Date.parse("2027-01-25T00:00:00+09:00");
  assert.equal(closingLine(at - 1, at), "1월 25일부터는 새 주소에서만 쓸 수 있습니다.");
  assert.equal(closingLine(at, at), "");
  assert.equal(closingLine(at, null), "");
});

// 닫는 날 전 일주일(사용자 결정 2026-12-31)
const CLOSES = Date.parse("2027-01-08T00:00:00+09:00");
const kst = (s) => Date.parse(`${s}+09:00`);

test("due: 닫는 날 전 일주일은 한국 날짜로 하루에 한 번이다. 그 전에는 7일을 기다린다", () => {
  const { moveNoticeDue } = load();
  const due = (now, at) => moveNoticeDue(kst(now), String(kst(at)), CLOSES);
  assert.equal(due("2027-01-01T00:00", "2026-12-31T23:59"), true, "일주일 전 0시부터");
  assert.equal(due("2026-12-31T23:59", "2026-12-30T12:00"), false, "그 전에는 7일");
  assert.equal(due("2027-01-05T23:59", "2027-01-05T00:00"), false, "오늘 이미 닫았다");
  assert.equal(due("2027-01-06T00:00", "2027-01-05T23:59"), true, "24시간이 아니라 날짜로 센다");
  assert.equal(due("2027-01-05T08:00", "2027-01-05T09:00"), true, "기기의 시각이 뒤로 갔다");
  assert.equal(moveNoticeDue(kst("2027-01-05T08:00"), null, CLOSES), true);
  assert.equal(moveNoticeDue(NOW, String(NOW - DAY), null), false, "날짜가 없으면 7일");
});

test("remindOnReturn: 닫는 날 전 일주일에는 앱으로 돌아올 때도 그날 처음이면 연다. 홈 화면 앱은 며칠씩 다시 불러오지 않는다", async () => {
  const back = async (opts = {}, { isOpen = false, now = "2027-01-05T08:00", busy = false } = {}) => {
    const h = load({ closesAt: CLOSES, stored: { [KEY]: String(kst("2027-01-04T21:00")) }, ...opts });
    h.state.now = kst(now);
    h.state.busy = busy;
    h.state.waits = true;   // the wait before asking the server again
    await vm.runInContext("window.loadVersion()", h.ctx);
    h.state.timers.push({ fn: () => h.remindOnReturn(isOpen), ms: 0 });
    await h.tick();
    return h.state.opened;
  };
  assert.equal(await back(), 1);
  assert.equal(await back({ reopened: true }), 1, "가려진 동안 업데이트로 다시 불러왔어도 돌아왔을 때 연다");
  assert.equal(await back({ stored: { [KEY]: String(kst("2027-01-05T07:00")) } }), 0, "오늘 이미 닫았다");
  assert.equal(await back({ stored: { [KEY]: String(kst("2026-12-20T08:00")) } }, { now: "2026-12-31T08:00" }), 0, "일주일 전에는 앱을 열 때만 본다");
  assert.equal(await back({}, { now: "2027-01-08T00:00" }), 0, "닫는 날부터는 lockOnReturn이 맡는다");
  assert.equal(await back({}, { isOpen: true }), 0, "이미 열려 있다");
  assert.equal(await back({ visibilityState: "hidden" }), 0);
  assert.equal(await back({ playing: true }), 0, "소리를 재생하고 있다");
  assert.equal(await back({}, { busy: true }), 0, "하던 일이 있다");
  assert.equal(await back({ platform: "in-app" }), 0);
  assert.equal(await back({ onLine: false }), 0);
  assert.equal(await back({ answers: "throw" }), 0, "날짜는 저장된 사본에서 읽었고 서버는 답하지 않는다");
  let asks = 0;
  assert.equal(await back({ answers: () => (++asks === 1 ? "throw" : true) }), 1, "막 깨어난 네트워크는 한 번 실패할 수 있다");
  assert.equal(asks, 2);
  assert.equal(await back({ reread: false }), 0, "날짜를 다시 읽지 못했다");
  assert.equal(await back({ closesAtNow: kst("2027-02-08T00:00") }), 0, "그사이 날짜를 한 달 미뤘다");
  assert.equal(await back({ movedTo: null }), 0, "안내가 꺼져 있다");
});

test("remindOnReturn: 앱을 연 뒤에 데이터에 날짜가 생겼으면 돌아올 때 알고 연다. 이미 닫는 날이면 막는다", async () => {
  const back = async (closesAtNow, stored = {}) => {
    const h = load({ closesAt: null, closesAtNow, stored });
    h.state.now = kst("2027-01-05T08:00");
    await vm.runInContext("window.loadVersion()", h.ctx);
    await h.remindOnReturn(false);
    return [h.state.opened, h.state.locked];
  };
  const yesterday = { [KEY]: String(kst("2027-01-04T21:00")) };
  assert.deepEqual(await back(CLOSES, yesterday), [1, 0]);
  assert.deepEqual(await back(kst("2027-01-05T00:00"), yesterday), [0, 1]);
  assert.deepEqual(await back(null, yesterday), [0, 0], "아직 날짜가 없다");
  assert.deepEqual(await back(kst("2027-02-08T00:00"), yesterday), [0, 0], "일주일보다 많이 남았다");
  assert.deepEqual(await back(CLOSES, { [KEY]: String(kst("2027-01-05T07:00")) }), [0, 0], "오늘 이미 닫았다");
});

test("remindOnReturn: 앱을 열 때 버전을 읽지 못했으면 돌아올 때 다시 읽는다. 읽는 중이면 묻지 않는다", async () => {
  const back = async ({ version = "", now = "2027-01-05T08:00", late = 0, ...opts } = {}) => {
    const h = load({ closesAt: CLOSES, loadVersion: async () => { h.state.now += late; return "2.4.4"; }, ...opts });
    h.state.now = kst(now);
    h.ctx.window.appVersion = version;
    await h.remindOnReturn(false);
    return [h.state.opened, h.state.locked];
  };
  assert.deepEqual(await back(), [1, 0]);
  assert.deepEqual(await back({ now: "2027-01-08T00:00" }), [0, 1], "이미 닫는 날이다");
  assert.deepEqual(await back({ now: "2026-12-31T08:00" }), [0, 0], "일주일 전에는 앱을 열 때만 본다");
  assert.deepEqual(await back({ late: 5001 }), [0, 0], "답이 늦어 읽는 도중이다");
  assert.deepEqual(await back({ visibilityState: "hidden" }), [0, 0]);
  assert.deepEqual(await back({ version: null }), [0, 0], "아직 읽는 중이면 maybeShow가 맡는다");
});

test("remindOnReturn: 앱을 열 때 버전만 읽고 데이터를 읽지 못했으면 돌아올 때 데이터를 다시 읽는다", async () => {
  const back = async ({ now = "2027-01-05T08:00", on = true } = {}) => {
    const h = load({ closesAt: CLOSES });
    h.state.now = kst(now);
    Object.assign(h.ctx.window, { appVersion: "2.4.4", appMovedTo: null, appClosesAt: null });
    h.ctx.window.rereadMove = async () => {
      if (on) Object.assign(h.ctx.window, { appMovedTo: "https://viamedia.anglican.kr", appClosesAt: CLOSES });
      return true;
    };
    await h.remindOnReturn(false);
    return [h.state.opened, h.state.locked];
  };
  assert.deepEqual(await back(), [1, 0]);
  assert.deepEqual(await back({ now: "2027-01-08T00:00" }), [0, 1], "이미 닫는 날이다");
  assert.deepEqual(await back({ now: "2026-12-31T08:00" }), [0, 0], "일주일 전에는 앱을 열 때만 본다");
  assert.deepEqual(await back({ on: false }), [0, 0], "안내가 꺼져 있다");
});

test("remindOnReturn: 날짜 없이 열어 둔 안내에는 돌아올 때 날짜를 넣고, 이미 닫는 날이면 닫은 뒤에 막는다", async () => {
  const back = async (closesAtNow, opts = {}) => {
    const h = load({ closesAt: null, closesAtNow, windowOpen: true, ...opts });
    h.state.now = kst("2027-01-05T08:00");
    await vm.runInContext("window.loadVersion()", h.ctx);
    await h.remindOnReturn(true);
    return [h.state.refreshed, h.state.whenClear.length, h.state.opened];
  };
  assert.deepEqual(await back(CLOSES), [1, 0, 0]);
  assert.deepEqual(await back(kst("2027-01-05T00:00")), [1, 1, 0]);
  assert.deepEqual(await back(CLOSES, { closesAt: CLOSES }), [0, 0, 0], "날짜가 이미 들어 있다");
  assert.deepEqual(await back(CLOSES, { reread: false }), [0, 0, 0]);
  assert.deepEqual(await back(CLOSES, { visibilityState: "hidden" }), [0, 0, 0]);
});

test("remindOnReturn: 막 깨어난 네트워크에서 저장된 사본에 날짜가 없어도 다시 물어 날짜를 읽는다", async () => {
  const back = async ({ isOpen = false, version = "2.4.4", closesAtNow = CLOSES } = {}) => {
    let up = false;
    const h = load({ closesAt: null, windowOpen: isOpen, answers: () => { if (up) return true; up = true; return "throw"; } });
    h.state.now = kst("2027-01-05T08:00");
    h.state.waits = true;
    Object.assign(h.ctx.window, { appVersion: version, appMovedTo: version && "https://viamedia.anglican.kr", appClosesAt: null });
    const read = async () => {
      if (!up && !version) return "";
      Object.assign(h.ctx.window, { appVersion: "2.4.4", appMovedTo: "https://viamedia.anglican.kr", appClosesAt: up ? closesAtNow : null });
      return "2.4.4";
    };
    h.ctx.window.loadVersion = read;
    h.ctx.window.rereadMove = async () => !!(await read());
    h.state.timers.push({ fn: () => h.remindOnReturn(isOpen), ms: 0 });
    await h.tick();
    return [h.state.opened, h.state.locked, h.state.refreshed];
  };
  assert.deepEqual(await back(), [1, 0, 0]);
  assert.deepEqual(await back({ closesAtNow: kst("2027-01-05T00:00") }), [0, 1, 0], "이미 닫는 날이다");
  assert.deepEqual(await back({ version: "" }), [1, 0, 0], "앱을 열 때 버전을 읽지 못했다");
  assert.deepEqual(await back({ isOpen: true }), [0, 0, 1], "날짜 없이 열어 둔 안내");
});

test("remindOnReturn: 앱을 열 때 읽던 버전이 돌아온 뒤에 실패하면 다시 읽는다", async () => {
  const h = load({ closesAt: CLOSES });
  h.state.now = kst("2027-01-05T08:00");
  const read = h.ctx.window.loadVersion;
  let reads = 0;
  h.ctx.window.loadVersion = async () => {
    if (++reads > 1) return read();
    h.ctx.window.appVersion = "";
    return "";
  };
  await h.remindOnReturn(false);
  assert.deepEqual([h.state.opened, reads], [1, 2]);
  const old = load({ closesAt: null, closesAtNow: CLOSES });
  old.state.now = kst("2027-01-05T08:00");
  await old.remindOnReturn(false);
  assert.equal(old.state.opened, 1, "버전은 읽었지만 데이터는 날짜 없는 사본이다");
});

test("lockOnReturn: 막 깨어난 네트워크가 한 번 실패해도 막는다", async () => {
  let asks = 0;
  const h = load({ ...CLOSED, answers: () => (++asks === 1 ? "throw" : true) });
  h.state.waits = true;
  await vm.runInContext("window.loadVersion()", h.ctx);
  h.state.timers.push({ fn: () => h.lockOnReturn(), ms: 0 });
  await h.tick();
  assert.deepEqual([h.state.locked, asks], [1, 2]);
});

test("remindOnReturn: 돌아와 시작한 동기화가 끝나기를 잠깐 기다린다", async () => {
  const h = load({ closesAt: CLOSES, kinds: ["pending", "pending", "connected"] });
  h.state.now = kst("2027-01-05T08:00");
  h.state.waits = true;
  await vm.runInContext("window.loadVersion()", h.ctx);
  h.state.timers.push({ fn: () => h.remindOnReturn(false), ms: 0 });
  await h.tick();
  assert.equal(h.state.opened, 1);
  assert.equal(h.state.now - kst("2027-01-05T08:00"), 500, "끝나자마자 연다");
});

test("maybeShow: 업데이트로 다시 불러온 화면도 마지막 일주일에는 연다 — iOS는 돌아온 뒤에 다시 불러온다", async () => {
  const start = async ({ now = "2027-01-05T08:00", away = 0, ...opts } = {}) => {
    const h = load({ closesAt: CLOSES, reopened: true, ...opts });
    h.state.now = kst(now) - away;
    h.maybeShow();
    h.state.now += away;
    if (away) await h.remindOnReturn(false);
    assert.equal(h.state.opened, 0, "아직 켜졌는지 모른다");
    await h.tick();
    return h.state.opened;
  };
  assert.equal(await start(), 1, "보이는 채로 다시 불러왔다");
  assert.equal(await start({ away: 60 * 60 * 1000 }), 1, "가려진 동안 iOS가 화면을 멈춰 두었고, 날짜를 읽기 전에 돌아왔다");
  assert.equal(await start({ visibilityState: "hidden" }), 0, "돌아올 때 연다");
  assert.equal(await start({ stored: { [KEY]: String(kst("2027-01-05T07:00")) } }), 0, "오늘 이미 닫았다");
  assert.equal(await start({ now: "2026-12-31T23:00" }), 0, "일주일 전에는 업데이트로 다시 불러온 화면에 열지 않는다");
});

test("maybeShow: 정한 날부터는 닫을 수 없는 안내를 연다. 서버가 답하는지 저장된 사본 없이 묻는다", async () => {
  const h = load(CLOSED);
  h.maybeShow();
  await h.tick();
  assert.deepEqual([h.state.opened, h.state.locked], [0, 1]);
  assert.deepEqual(h.state.asked, [["/version.json", "HEAD", "no-store"]]);
});

for (const [why, opts] of [
  ["닫은 지 7일이 되지 않았다", { stored: { [KEY]: String(NOW - DAY) } }],
  ["업데이트로 다시 불러온 화면이다", { reopened: true }],
  ["인앱브라우저다", { platform: "in-app" }],
  ["하던 일이 있다", { busy: true }],
  ["닫은 때를 저장할 수 없다", { setThrows: true }],
]) {
  test(`maybeShow: 정한 날부터는 그래도 연다 — ${why}`, async () => {
    const h = load({ ...CLOSED, ...opts });
    h.maybeShow();
    await h.tick();
    assert.equal(h.state.locked, 1);
  });
}

for (const [why, opts] of [
  ["연결이 없다", { onLine: false }],
  ["연결됐다고 하지만 서버가 답하지 않는다", { answers: "throw" }],
  ["서버가 오류를 준다", { answers: false }],
  ["화면이 가려졌다", { visibilityState: "hidden" }],
  ["소리를 재생하고 있다", { playing: true }],
  ["그사이 데이터에서 날짜를 미뤘다", { closesAtNow: NOW + DAY }],
  ["그사이 데이터에서 날짜를 뺐다", { closesAtNow: null }],
  ["데이터를 다시 읽지 못했다", { reread: false }],
]) {
  test(`maybeShow: 정한 날이 지나도 막지 않는다 — ${why}`, async () => {
    const h = load({ ...CLOSED, ...opts });
    h.maybeShow();
    await h.tick();
    assert.deepEqual([h.state.opened, h.state.locked], [0, 0]);
  });
}

test("maybeShow: 정한 날부터, 다른 창이 열려 있으면 닫힌 뒤에 다시 본다", async () => {
  const h = load({ ...CLOSED, updateOpen: true });
  h.maybeShow();
  await h.tick();
  assert.equal(h.state.locked, 0);
  h.state.updateOpen = false;
  h.state.whenClear.splice(0)[0]();
  await h.tick();
  assert.equal(h.state.locked, 1);
});

test("maybeShow: 서버의 답이 5초 넘게 걸리면 읽는 도중이므로 막지 않는다", async () => {
  for (const [late, locked] of [[5000, 1], [5001, 0]]) {
    const h = load({ ...CLOSED, answers: async () => { h.state.now += late; return true; } });
    h.maybeShow();
    await h.tick();
    assert.equal(h.state.locked, locked, String(late));
  }
});

test("maybeShow: 서버의 답을 기다리는 사이 화면이 가려지거나 창이 열리면 바로 막지 않는다", async () => {
  const away = load({ ...CLOSED, answers: async () => { away.state.visibilityState = "hidden"; return true; } });
  away.maybeShow();
  await away.tick();
  assert.equal(away.state.locked, 0);
  const busy = load({ ...CLOSED, answers: async () => { busy.state.windowOpen = true; return true; } });
  busy.maybeShow();
  await busy.tick();
  assert.equal(busy.state.locked, 0);
  assert.equal(busy.state.whenClear.length, 1, "그 창이 닫힌 뒤에 다시 본다");
});

test("lockOnReturn: 앱으로 돌아왔을 때도 본다. 정한 날 전이거나 화면이 가려지는 때면 아무것도 하지 않는다", async () => {
  const back = async (opts) => {
    const h = load(opts);
    await vm.runInContext("window.loadVersion()", h.ctx);
    await h.lockOnReturn();
    return [h.state.locked, h.state.asked.length];
  };
  assert.deepEqual(await back(CLOSED), [1, 1]);
  assert.deepEqual(await back({ ...CLOSED, closesAtNow: NOW + DAY }), [0, 1], "불러온 뒤에 날짜를 미뤘다");
  assert.deepEqual(await back({ closesAt: NOW + 1 }), [0, 0]);
  assert.deepEqual(await back({ ...CLOSED, visibilityState: "hidden" }), [0, 0]);
});

test("lockOnReturn: 정한 날 전에 연 안내가 열린 채면 그것을 닫은 뒤에 막는다", async () => {
  const h = load({ ...CLOSED, windowOpen: true });
  await vm.runInContext("window.loadVersion()", h.ctx);
  await h.lockOnReturn();
  assert.deepEqual([h.state.locked, h.state.whenClear.length], [0, 1]);
  h.state.windowOpen = false;
  h.state.whenClear.splice(0)[0]();
  await h.tick();
  assert.equal(h.state.locked, 1);
});

test("unlockOnReturn: 막힌 채 돌아왔을 때 연결이 없거나 날짜를 미뤘으면 푼다. 서버에는 두 번까지 묻는다", async () => {
  const back = async (opts) => {
    const h = load({ ...CLOSED, ...opts });
    await vm.runInContext("window.loadVersion()", h.ctx);
    const done = h.unlockOnReturn();
    for (let i = 0; i < 10; i++) await new Promise((resolve) => { setImmediate(resolve); });
    h.state.timers.filter((t) => t.ms === 1500).forEach((t) => t.fn());   // the pause before the second question
    await done;
    return [h.state.unlocked, h.state.asked.length];
  };
  assert.deepEqual(await back({}), [0, 1]);
  assert.deepEqual(await back({ onLine: false }), [1, 0]);
  assert.deepEqual(await back({ answers: "throw" }), [1, 2]);
  let asked = 0;
  assert.deepEqual(await back({ answers: async () => (asked++ ? true : "throw") }), [0, 2], "막 깨어난 네트워크");
  assert.deepEqual(await back({ closesAtNow: NOW + DAY }), [1, 1]);
  assert.deepEqual(await back({ visibilityState: "hidden" }), [0, 0]);
});

test("unlockOnReturn: 답을 기다리는 사이 앱을 떠났다가 돌아오면 앞의 물음은 풀지 않는다", async () => {
  const flush = async () => { for (let i = 0; i < 10; i++) await new Promise((resolve) => { setImmediate(resolve); }); };
  const h = load({ ...CLOSED, answers: "throw" });
  await vm.runInContext("window.loadVersion()", h.ctx);
  const first = h.unlockOnReturn();
  await flush();
  const pause = h.state.timers.splice(0).filter((t) => t.ms === 1500);
  h.state.visibilityState = "hidden";
  await h.unlockOnReturn();
  h.state.visibilityState = "visible";
  h.state.answers = true;
  await h.unlockOnReturn();
  h.state.answers = "throw";   // 앞의 물음만 실패한다
  pause.forEach((t) => t.fn());
  await first;
  assert.equal(h.state.unlocked, 0);
});

test("lockOnReturn: 그사이 다른 물음이 이미 막았으면 다시 볼 일을 남기지 않는다", async () => {
  const h = load({ ...CLOSED, windowOpen: true });
  h.ctx.window.moveNotice = { locked: () => true };
  await vm.runInContext("window.loadVersion()", h.ctx);
  await h.lockOnReturn();
  assert.deepEqual([h.state.locked, h.state.whenClear.length], [0, 0]);
});
