// ── Unit tests for js/app/push-test.js ──────────────────────────────────────
// Run with: node --test tests/unit/push-test.test.js
//
// 전례독서 알림의 아이폰 시험(이슈 #1215)의 거절과 키. 시험이 끝나면 모듈과 함께 지운다.

import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const read = (rel) => fs.readFileSync(path.resolve(__dirname, "../..", rel), "utf8");
const block = read("js/app/push-test.js").match(/\/\/ ── BEGIN PUSH_TEST ──[\s\S]*\/\/ ── END PUSH_TEST ──/)?.[0];
const ctx = vm.createContext({ atob, Uint8Array });
vm.runInContext(`${block}\n this.fns = { PUSH_TEST_HOSTS, PUSH_TEST_KEY, keyBytes, pushTestRefusal };`, ctx);
const { PUSH_TEST_HOSTS, PUSH_TEST_KEY, keyBytes, pushTestRefusal } = ctx.fns;
const OK = { hostname: "dev.anglican.kr", standalone: true, supported: true, permission: "granted" };

test("PUSH_TEST_HOSTS는 helpers.js의 DEV_HOSTS와 같다", () => {
  assert.deepEqual([...PUSH_TEST_HOSTS], JSON.parse(String(read("js/app/helpers.js").match(/const DEV_HOSTS = (\[[^\]]*\]);/)?.[1])));
});

test("dev 주소의 설치한 앱에서 알림을 허용했을 때만 구독한다", () => {
  assert.equal(pushTestRefusal(OK), null);
  for (const host of ["viamedia.anglican.kr", "bible.anglican.kr"]) assert.match(pushTestRefusal({ ...OK, hostname: host }), /운영 주소/);
  assert.match(pushTestRefusal({ ...OK, standalone: false }), /홈 화면/);
  assert.match(pushTestRefusal({ ...OK, supported: false }), /받을 수 없습니다/);
  for (const permission of ["denied", "default"]) assert.match(pushTestRefusal({ ...OK, permission }), /허용되지 않았습니다/);
});

test("공개 키는 압축하지 않은 P-256 점 65바이트다", () => {
  const key = keyBytes(PUSH_TEST_KEY);
  assert.equal(key.length, 65);
  assert.equal(key[0], 4);
});
