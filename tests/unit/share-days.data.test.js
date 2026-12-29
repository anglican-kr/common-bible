// ── scripts/share_days.mjs ↔ 실데이터 — data/ 서브모듈이 있어야 돈다 ──────────
// Run with: node --test tests/unit/share-days.data.test.js

import test from "node:test";
import assert from "node:assert";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { shareDayReader, shareDaysJson } from "../../scripts/share_days.mjs";

const DATA = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../data");
const SKIP = fs.existsSync(path.join(DATA, "lectionary")) ? false : "data/ 서브모듈 미체크아웃";

test("전례독서 화면이 처음 여는 전례일의 이름과 독서다", { skip: SKIP }, () => {
  const day = shareDayReader(DATA);
  // 하루 옮겨 지키는 축일이다
  assert.deepEqual(day("2026-12-29"), {
    name: "죄 없는 아기들의 순교", season: "christmas", readings: ["예레 31:15-17", "시편 124", "1고린 1:26-29", "마태 2:13-18"],
  });
  // 감사성찬례가 여럿인 축일은 축일의 이름이다(ADR-083 §3)
  assert.equal(day("2026-12-25")?.name, "성탄대축일");
  // 이름의 괄호 설명은 뗀다
  assert.doesNotMatch(day("2027-01-02")?.name ?? "(", /\(/);
  assert.equal(day("2026-02-30"), null);
});

test("JSON은 해의 모든 날을 차례로 담고 날마다 독서가 있다", { skip: SKIP }, () => {
  const days = JSON.parse(shareDaysJson(DATA, 2027, 2028));
  const keys = Object.keys(days);
  assert.equal(keys.length, 365 + 366);
  assert.deepEqual(keys, [...keys].sort());
  assert.deepEqual(keys.filter((k) => !days[k].name || !days[k].readings.length), []);
  assert.deepEqual([...new Set(keys.map((k) => days[k].season))].sort(), ["advent", "christmas", "easter", "lent", "ordinary"]);
});
