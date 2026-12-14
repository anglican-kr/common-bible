// ── Unit tests for js/app/account-ui.js ──────────────────────────────────────
// Run with: node --test tests/unit/account-ui.test.js
//
// 한 기기 한 계정(ADR-082 §3)의 확인 창과 바꾼 뒤의 알림. 화면 글은 pending-decisions 3-29의 권고안(①)이다. The module
// runs in a vm context over a small stub: elements by id, and an overlay controller (overlay.js has its own tests) that
// records its options and runs onClose on close like the real one. The dialog's look and focus run in the e2e tests.
//
// Sections:
//   - 확인 창: 단추마다의 답, 닫기는 null이고 「바꾸기」가 아니다, 본문의 이메일, 열린 동안 다시 물으면 같은 답
//   - 바꾼 뒤의 알림: 한 번만, 기억한 계정의 이메일, 모르는 값은 지우기만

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

/** @param {{ notice?: string, storageThrows?: boolean, record?: { hash: string | null, email: string } | null }} [opts] */
function load({ notice, storageThrows = false, record = null } = {}) {
  const ids = ["account-switch-scrim", "account-switch-modal", "account-switch-body", "account-switch-yes", "account-switch-cancel"];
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
    // The remembered account after the reload (accounts.js read()).
    syncAccounts: record ? { read: () => record } : undefined,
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

// ── 확인 창 ──────────────────────────────────────────────────────────────────

test("askSwitch: 단추마다 답한다 — 바꾸기는 switch, 취소는 null", async () => {
  for (const [button, want] of [["account-switch-yes", "switch"], ["account-switch-cancel", null]]) {
    const { ui, els, overlay } = load();
    const p = ui.askSwitch({ fromEmail: "a@example.com", toEmail: "b@example.com" });
    assert.equal(overlay.isOpen, true, button);
    assert.equal(els["account-switch-modal"].hidden, false, button);
    assert.equal(await settled(p), false, `${button}: 누르기 전에는 답하지 않는다`);
    els[button].click();
    assert.equal(await p, want, button);
    assert.equal(overlay.isOpen, false, `${button}: 창을 닫는다`);
  }
});

test("askSwitch: 닫기는 null이다 — Escape, 바깥 누르기, 화면 옮기기는 「바꾸기」가 아니다", async () => {
  const { overlayOpts } = load();
  assert.equal(overlayOpts.closeOnEsc, true, "Escape로 닫힌다");
  assert.equal(overlayOpts.initialFocus().id, "account-switch-cancel", "처음 초점은 데이터를 지우지 않는 「취소」");

  // Escape와 화면 옮기기(closeAllOverlays)는 컨트롤러의 close()로 온다.
  {
    const { ui, overlay } = load();
    const p = ui.askSwitch({ fromEmail: "a@example.com", toEmail: "b@example.com" });
    overlay.close();
    assert.equal(await p, null);
  }
  {
    const { ui, els } = load();
    const p = ui.askSwitch({ fromEmail: "a@example.com", toEmail: "b@example.com" });
    els["account-switch-scrim"].click();
    assert.equal(await p, null);
  }
  // 「바꾸기」의 답은 닫기가 null로 덮지 않는다.
  {
    const { ui, els, overlay } = load();
    const p = ui.askSwitch({});
    els["account-switch-yes"].click();
    overlay.close();
    assert.equal(await p, "switch");
  }
});

test("askSwitch: 본문은 두 계정의 이메일을 쓰고, 모르면 「이 기기의 계정」, 「로그인한 계정」이라 쓴다", async () => {
  const { ui, els } = load();
  const body = () => els["account-switch-body"].textContent;
  /** @param {any} args */
  const ask = async (args) => {
    const p = ui.askSwitch(args);
    const text = body();
    els["account-switch-cancel"].click();
    await p;
    return text;
  };
  assert.equal(await ask({ fromEmail: "a@example.com", toEmail: "b@example.com" }),
    "이 기기의 북마크, 설정, 읽기 기록은 a@example.com 계정의 것입니다. 바꾸면 이 기기의 데이터를 지우고 b@example.com 계정의 데이터를 받습니다. " +
    "a@example.com 계정에 동기화한 것은 그 계정에 남지만, 마지막 동기화 뒤 이 기기에서만 바꾼 것은 사라집니다.");
  for (const args of [{ fromEmail: null, toEmail: null }, { fromEmail: "", toEmail: "" }, {}, undefined]) {
    assert.equal(await ask(args),
      "이 기기의 북마크, 설정, 읽기 기록은 이 기기의 계정의 것입니다. 바꾸면 이 기기의 데이터를 지우고 로그인한 계정의 데이터를 받습니다. " +
      "이 기기의 계정에 동기화한 것은 그 계정에 남지만, 마지막 동기화 뒤 이 기기에서만 바꾼 것은 사라집니다.", JSON.stringify(args));
  }
  const onlyTo = await ask({ fromEmail: null, toEmail: "b@example.com" });
  assert.match(onlyTo, /^이 기기의 북마크, 설정, 읽기 기록은 이 기기의 계정의 것입니다\. 바꾸면 이 기기의 데이터를 지우고 b@example\.com 계정의 데이터를 받습니다\./);
  assert.doesNotMatch(onlyTo, /a@example/);
});

test("askSwitch: 열린 동안 다시 물으면 창을 하나만 열고 같은 답을 준다, 답한 뒤에는 새로 묻는다", async () => {
  const { ui, els, overlay } = load();
  const p1 = ui.askSwitch({ fromEmail: "a@example.com", toEmail: "b@example.com" });
  const p2 = ui.askSwitch({ fromEmail: "a@example.com", toEmail: "other@example.com" });
  assert.equal(overlay.opens, 1);
  assert.match(els["account-switch-body"].textContent, /b@example\.com/, "처음 물은 계정 그대로");
  els["account-switch-yes"].click();
  assert.deepEqual([await p1, await p2], ["switch", "switch"]);
  const p3 = ui.askSwitch({ fromEmail: "a@example.com", toEmail: "b@example.com" });
  assert.equal(overlay.opens, 2);
  els["account-switch-cancel"].click();
  assert.equal(await p3, null);
});

// ── 바꾼 뒤의 알림 ───────────────────────────────────────────────────────────

test("noticeAfterReload: 바꾼 뒤에 기억한 계정의 이메일로 알림을 한 번 띄우고 지운다", () => {
  const cases = [
    [{ hash: "h", email: "b@example.com" }, "b@example.com 계정의 데이터로 바꿨습니다."],
    [{ hash: "h", email: "" }, "로그인한 계정의 데이터로 바꿨습니다."],
    [null, "로그인한 계정의 데이터로 바꿨습니다."],
  ];
  for (const [record, text] of cases) {
    const { ui, store, snackbar } = load({ notice: "switched", record });
    ui.noticeAfterReload();
    assert.deepEqual(snackbar, [text], text);
    assert.equal(store.has(NOTICE_KEY), false, `${text}: 지운다`);
    ui.noticeAfterReload();
    assert.deepEqual(snackbar, [text], `${text}: 두 번 띄우지 않는다`);
  }
});

test("noticeAfterReload: 표시가 없으면 아무것도 하지 않고, 모르는 값은 지우기만 한다", () => {
  {
    const { ui, snackbar } = load({ record: { hash: "h", email: "b@example.com" } });
    ui.noticeAfterReload();
    assert.deepEqual(snackbar, []);
  }
  for (const value of ["", "discarded", "other", "toString", "__proto__"]) {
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
