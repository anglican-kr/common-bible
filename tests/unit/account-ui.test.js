// ── Unit tests for js/app/account-ui.js ──────────────────────────────────────
// Run with: node --test tests/unit/account-ui.test.js
//
// 계정마다 나누기(ADR-080 §2, 구현 계획 해석 4, 5)의 묻는 창과 다시 불러온 뒤의 알림. The module runs in a vm context over
// a small stub: elements by id, and an overlay controller (overlay.js has its own tests) that records its options and
// runs onClose on close like the real one. The dialog's look and focus run in the e2e tests.
//
// Sections:
//   - 묻는 창: 단추마다의 답, 닫기는 null이고 「합치지 않기」가 아니다, 본문의 이메일, 열린 동안 다시 물으면 같은 답
//   - 다시 불러온 뒤의 알림: 한 번만, 모르는 값은 지우기만

import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { stripEsmMarker } from "./harness.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = stripEsmMarker(fs.readFileSync(path.resolve(__dirname, "../../js/app/account-ui.js"), "utf8"));
const NOTICE_KEY = "bible-account-notice";

function makeElement(id) {
  const listeners = new Map();
  return {
    id,
    hidden: true,
    textContent: "",
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    click() { for (const fn of listeners.get("click") ?? []) fn({ type: "click" }); },
  };
}

/** @param {{ notice?: string, storageThrows?: boolean }} [opts] */
function load({ notice, storageThrows = false } = {}) {
  const ids = ["account-merge-scrim", "account-merge-modal", "account-merge-body", "account-merge-yes", "account-merge-no", "account-merge-later"];
  const els = Object.fromEntries(ids.map((id) => [id, makeElement(id)]));
  const store = new Map(notice === undefined ? [] : [[NOTICE_KEY, notice]]);
  const sessionStorage = {
    getItem: (k) => { if (storageThrows) throw new Error("SecurityError"); return store.has(k) ? store.get(k) : null; },
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: (k) => { store.delete(k); },
  };
  const snackbar = [];
  /** @type {any} */
  let overlayOpts = null;
  const overlay = {
    isOpen: false,
    opens: 0,
    open() {
      if (this.isOpen) return;
      this.isOpen = true;
      this.opens++;
      overlayOpts.panel.hidden = false;
      if (overlayOpts.scrim) overlayOpts.scrim.hidden = false;
    },
    // As overlay.js: onClose runs on every close — a button's, Escape (closeOnEsc), closeAllOverlays on a route change.
    close() {
      if (!this.isOpen) return;
      this.isOpen = false;
      overlayOpts.panel.hidden = true;
      if (overlayOpts.scrim) overlayOpts.scrim.hidden = true;
      overlayOpts.onClose?.();
    },
  };
  const ctx = {
    document: { getElementById: (id) => els[id] ?? null },
    sessionStorage,
    appOverlay: { createOverlay: (opts) => { overlayOpts = opts; return overlay; } },
    _showSyncSnackbar: (msg) => { snackbar.push(msg); },
    Object, Promise,
  };
  ctx.window = ctx;
  vm.createContext(ctx);
  vm.runInContext(SOURCE, ctx, { filename: "account-ui.js" });
  return { ui: ctx.appAccountUi, els, overlay, overlayOpts, store, snackbar };
}

/** Whether `p` has settled after the queued microtasks. */
async function settled(p) {
  let done = false;
  p.then(() => { done = true; });
  await new Promise((r) => setImmediate(r));
  return done;
}

// ── 묻는 창 ──────────────────────────────────────────────────────────────────

test("askMerge: 단추마다 답한다 — 합치기는 merge, 합치지 않기는 discard, 나중에는 null", async () => {
  for (const [button, want] of [["account-merge-yes", "merge"], ["account-merge-no", "discard"], ["account-merge-later", null]]) {
    const { ui, els, overlay } = load();
    const p = ui.askMerge({ email: "b@example.com" });
    assert.equal(overlay.isOpen, true, button);
    assert.equal(els["account-merge-modal"].hidden, false, button);
    assert.equal(await settled(p), false, `${button}: 누르기 전에는 답하지 않는다`);
    els[button].click();
    assert.equal(await p, want, button);
    assert.equal(overlay.isOpen, false, `${button}: 창을 닫는다`);
  }
});

test("askMerge: 닫기는 null이다 — Escape, 바깥 누르기, 화면 옮기기는 「합치지 않기」가 아니다", async () => {
  const { overlayOpts } = load();
  assert.equal(overlayOpts.closeOnEsc, true, "Escape로 닫힌다");
  assert.equal(overlayOpts.initialFocus().id, "account-merge-later", "처음 초점은 데이터를 바꾸지 않는 「나중에」");

  // Escape와 화면 옮기기(closeAllOverlays)는 컨트롤러의 close()로 온다.
  {
    const { ui, overlay } = load();
    const p = ui.askMerge({ email: "b@example.com" });
    overlay.close();
    assert.equal(await p, null);
  }
  {
    const { ui, els } = load();
    const p = ui.askMerge({ email: "b@example.com" });
    els["account-merge-scrim"].click();
    assert.equal(await p, null);
  }
  // 「합치지 않기」의 답은 닫기가 null로 덮지 않는다.
  {
    const { ui, els, overlay } = load();
    const p = ui.askMerge({});
    els["account-merge-no"].click();
    overlay.close();
    assert.equal(await p, "discard");
  }
});

test("askMerge: 본문은 그 계정의 이메일을 쓰고, 이메일이 없으면 「로그인한 계정」이라 쓴다", async () => {
  const { ui, els } = load();
  const body = () => els["account-merge-body"].textContent;
  let p = ui.askMerge({ email: "someone@example.com" });
  assert.match(body(), /^이 기기의 북마크, 설정, 읽기 기록을 someone@example\.com 계정에 합칩니다\. /);
  assert.match(body(), /합치지 않으면 이 기기의 데이터를 지우고 계정의 데이터를 받습니다\. 마지막 동기화 뒤 이 기기에서만 바꾼 것은 사라집니다\.$/);
  els["account-merge-later"].click();
  await p;
  for (const opts of [{ email: null }, { email: "" }, {}, undefined]) {
    p = ui.askMerge(opts);
    assert.match(body(), /읽기 기록을 로그인한 계정에 합칩니다\./, JSON.stringify(opts));
    assert.doesNotMatch(body(), /someone/);
    els["account-merge-later"].click();
    await p;
  }
});

test("askMerge: 열린 동안 다시 물으면 창을 하나만 열고 같은 답을 준다, 답한 뒤에는 새로 묻는다", async () => {
  const { ui, els, overlay } = load();
  const p1 = ui.askMerge({ email: "a@example.com" });
  const p2 = ui.askMerge({ email: "other@example.com" });
  assert.equal(overlay.opens, 1);
  assert.match(els["account-merge-body"].textContent, /a@example\.com/, "처음 물은 계정 그대로");
  els["account-merge-yes"].click();
  assert.deepEqual([await p1, await p2], ["merge", "merge"]);
  const p3 = ui.askMerge({ email: "a@example.com" });
  assert.equal(overlay.opens, 2);
  els["account-merge-no"].click();
  assert.equal(await p3, "discard");
});

// ── 다시 불러온 뒤의 알림 ────────────────────────────────────────────────────

test("noticeAfterReload: 바꾼 뒤와 합치지 않은 뒤에 알림을 한 번 띄우고 지운다", () => {
  const cases = [
    ["switched", "계정을 바꿨습니다. 앞 계정의 데이터는 그 계정으로 로그인하면 다시 보입니다."],
    ["discarded", "계정의 데이터로 바꿨습니다."],
  ];
  for (const [value, text] of cases) {
    const { ui, store, snackbar } = load({ notice: value });
    ui.noticeAfterReload();
    assert.deepEqual(snackbar, [text], value);
    assert.equal(store.has(NOTICE_KEY), false, `${value}: 지운다`);
    ui.noticeAfterReload();
    assert.deepEqual(snackbar, [text], `${value}: 두 번 띄우지 않는다`);
  }
});

test("noticeAfterReload: 표시가 없으면 아무것도 하지 않고, 모르는 값은 지우기만 한다", () => {
  {
    const { ui, snackbar } = load();
    ui.noticeAfterReload();
    assert.deepEqual(snackbar, []);
  }
  for (const value of ["", "other", "toString", "__proto__"]) {
    const { ui, store, snackbar } = load({ notice: value });
    ui.noticeAfterReload();
    assert.deepEqual(snackbar, [], value);
    assert.equal(store.has(NOTICE_KEY), false, value);
  }
  {
    const { ui, snackbar } = load({ notice: "switched", storageThrows: true });
    assert.doesNotThrow(() => ui.noticeAfterReload());
    assert.deepEqual(snackbar, []);
  }
});
