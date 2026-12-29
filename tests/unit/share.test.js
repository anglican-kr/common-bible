// ── Unit tests for js/app/share.js — SHARE block ─────────────────────────────
// Run with: node --test tests/unit/share.test.js
//
// 장 화면에서 공유하는 제목과 주소(ADR-116 §5). 단추와 공유 창은 e2e(tests/e2e/test_chapter_share.py, test_lectionary_share.py)가 본다.

import test from "node:test";
import assert from "node:assert";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadAppHelpers } from "./harness.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
const src = read("js/app/share.js");
const { chapterLabel, verseRefLabel } = loadAppHelpers();
const ctx = vm.createContext({ chapterLabel, verseRefLabel, String });
vm.runInContext(src.slice(src.indexOf("// ── BEGIN SHARE ──"), src.indexOf("// ── END SHARE ──")), ctx);

const PS = { id: "ps", name_ko: "시편" };
const JOHN = { id: "john", name_ko: "요한의 복음서" };
const CANT = { id: "cant", name_ko: "성무일과 송가", titles: { 1: "모세송가" } };
const route = (bookId, chapter, o = {}) => ({ view: "chapter", bookId, chapter, highlightVerse: null, highlightVerseEnd: null, highlightVerseSpec: null, ...o });
const share = (book, chapter, r) => { const { title, url } = ctx.chapterShareOf(book, chapter, r); return [title, url.replace("https://viamedia.anglican.kr", "")]; };

test("장과 머리말은 책과 장의 이름과 그 주소다", () => {
  assert.deepEqual(share(PS, 1, route("ps", 1)), ["시편 1편", "/ps/1"]);
  assert.deepEqual(share(CANT, 1, route("cant", 1)), ["모세송가", "/cant/1"]);
  assert.deepEqual(share({ id: "sir", name_ko: "집회서" }, "prologue", { view: "prologue", bookId: "sir" }), ["집회서 머리말", "/sir/prologue"]);
});

test("주소가 절을 가리키면 그 절까지 담는다", () => {
  assert.deepEqual(share(JOHN, 3, route("john", 3, { highlightVerse: 16 })), ["요한의 복음서 3:16", "/john/3/16"]);
  assert.deepEqual(share(JOHN, 3, route("john", 3, { highlightVerse: 16, highlightVerseEnd: 18 })), ["요한의 복음서 3:16-18", "/john/3/16-18"]);
  assert.deepEqual(share(JOHN, 3, route("john", 3, { highlightVerse: 1, highlightVerseEnd: 6, highlightVerseSpec: "1-3,5-6" })), ["요한의 복음서 3:1-3,5-6", "/john/3/1-3,5-6"]);
  assert.deepEqual(share(CANT, 1, route("cant", 1, { highlightVerse: 2 })), ["모세송가 2", "/cant/1/2"]);
});

test("지금 주소가 이 장이 아니면 장만이다", () => {
  assert.deepEqual(share(JOHN, 3, route("john", 4, { highlightVerse: 2 })), ["요한의 복음서 3장", "/john/3"]);
});

test("공유하는 주소의 출처가 북마크 공유와 같다", () => {
  assert.equal(vm.runInContext("SHARE_BASE", ctx), read("js/app/bookmark-core.js").match(/const SITE_BASE = "([^"]+)"/)?.[1]);
});
