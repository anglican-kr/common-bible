// ── Unit tests for js/app/lectionary-share.js — LECTIONARY_SHARE block ───────
// Run with: node --test tests/unit/lectionary-share.test.js
//
// 공유하는 주소(ADR-116 §2, §3)만 본다. 단추와 공유 창은 e2e(tests/e2e/test_lectionary_share.py)가 본다.

import test from "node:test";
import assert from "node:assert";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PICK_KEYS } from "../../js/app/masked-address.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");
function block(file, name) {
  const s = read(file);
  const a = s.indexOf(`// ── BEGIN ${name} ──`), b = s.indexOf(`// ── END ${name} ──`);
  assert.ok(a >= 0 && b > a, `${file}: ${name}`);
  return s.slice(a, b);
}
const ctx = vm.createContext({ URLSearchParams, Set, PICK_KEYS });
vm.runInContext(block("js/app/lectionary-share.js", "LECTIONARY_SHARE"), ctx);
const url = (search, drop = null) => ctx.shareUrl({ date: "2026-12-30", title: "", drop }, search);
const BASE = "https://viamedia.anglican.kr/lectionary/2026-12-30";

test("날짜를 늘 적고, 탭과 예식문, 고른 독서는 그대로다", () => {
  assert.equal(url(""), BASE);
  assert.equal(url("?rite=1"), `${BASE}?rite=1`);
  assert.equal(url("?office=evening&rite=1&canticles=1"), `${BASE}?office=evening&rite=1&canticles=1`);
  assert.equal(url("?track=2&set=2"), `${BASE}?track=2&set=2`);
});

test("앱이 쓰지 않는 값(다른 앱이 붙인 추적용 값)은 뺀다", () => {
  assert.equal(url("?fbclid=abc&rite=1&utm_source=x"), `${BASE}?rite=1`);
});

test("소속교회나 세례명 줄을 고른 화면은 고른 값을 모두 빼고, 먼저 열리는 전례일은 전례일만 뺀다", () => {
  assert.equal(url("?obs=my-dedication&collect=2&rite=1&form=2", "picks"), `${BASE}?rite=1`);
  assert.equal(url("?obs=grid%3Ax&track=1", "obs"), `${BASE}?track=1`);
  assert.equal(url("?obs=grid%3Ax&track=1"), `${BASE}?obs=grid%3Ax&track=1`);
});

test("parsePath가 전례독서 주소에서 읽는 이름을 모두 공유한다", () => {
  // `from`은 보조 주소(/lectionary/d/…)의 것이고, 화면이 날짜 주소로 고쳐 쓴다
  const src = block("js/app/routing.js", "PARSE_PATH");
  const part = src.slice(src.indexOf('if (pathname === "lectionary"'), src.indexOf("const parts = pathname.split"));
  const names = new Set([...part.matchAll(/(?:query\.get|positive)\("(\w+)"\)/g)].map((m) => m[1]));
  for (const m of part.matchAll(/@type \{const\} \*\/ \(\[([^\]]+)\]\)/g)) for (const n of m[1].matchAll(/"(\w+)"/g)) names.add(n[1]);
  names.delete("from");
  assert.ok(names.size >= 20, [...names].join());
  const keys = vm.runInContext("SHARE_KEYS", ctx);
  assert.deepEqual([...names].filter((n) => !keys.has(n)), []);
});

test("공유하는 주소의 출처가 북마크 공유와 같다", () => {
  assert.equal(vm.runInContext("SHARE_BASE", ctx), read("js/app/bookmark-core.js").match(/const SITE_BASE = "([^"]+)"/)?.[1]);
});
