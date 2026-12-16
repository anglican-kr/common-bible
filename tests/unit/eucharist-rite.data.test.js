// ── Real-data tests for js/app/eucharist-rite.js — 특정문 벌 id와 데이터 ─────────────
// Run with: node --test tests/unit/eucharist-rite.data.test.js
//
// `properSetOf`가 낼 수 있는 벌 id가 데이터 lectionary/eucharist-rite.json에 모두 있는지, 벌을 정하는 성모 축일 id가
// sanctoral.json에 있는지 본다. data/가 없으면 건너뛴다(공개 CI).

import test from "node:test";
import assert from "node:assert";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "../..");
const ENGINE = fs.readFileSync(path.join(ROOT, "js/app/liturgical-engine.js"), "utf8");
const SOURCE = fs.readFileSync(path.join(ROOT, "js/app/eucharist-rite.js"), "utf8");

function extractBlock(name, source) {
  const begin = `// ── BEGIN ${name} ──`;
  const end = `// ── END ${name} ──`;
  const startIdx = source.indexOf(begin);
  const endIdx = source.indexOf(end);
  if (startIdx < 0 || endIdx < 0) throw new Error(`marker block ${name} not found`);
  return source.slice(startIdx, endIdx + end.length);
}

const ctx = { Object, Array, Set, Map, String, Number, Boolean, Math, JSON, console, Error, parseInt, isNaN, Date, NaN };
vm.createContext(ctx);
vm.runInContext("const anchorCache = new Map(); const spansCache = new Map(); const transferCache = new Map(); const activatedOptionals = new Set();",
  ctx, { filename: "prelude" });
vm.runInContext(extractBlock("LITURGICAL_CORE", ENGINE), ctx, { filename: "liturgical-engine.js" });
vm.runInContext(extractBlock("EUCHARIST_DAY", SOURCE), ctx, { filename: "eucharist-rite.js" });

const LECTIONARY = path.join(ROOT, "data", "lectionary");
// 체크아웃 여부만 본다(office-engine.data.test.js와 같은 이유). 파일 누락은 읽기 실패로 드러나게 둔다.
const haveData = fs.existsSync(LECTIONARY);
const SKIP = haveData ? false : "data/ 서브모듈 미체크아웃 — 로컬과 engine-data.yml·sync-data.yml 에서 돈다";
const read = (p) => JSON.parse(fs.readFileSync(path.join(LECTIONARY, p), "utf8"));

const MARY = ["d0531-성모-방문", "d0815-성모안식", "d0908-성모-탄신", "d1208-성모시태"];

/** `properSetOf`가 낼 수 있는 id — 전례일 id로 정하는 벌, 축일의 벌, 다섯 해의 날마다의 날짜 구간. */
function producibleSets() {
  const out = new Set();
  const day = (date, observanceId, extra = {}) => ({
    date, season: ctx.seasonOf(date), sunday: ctx.dayOfWeek(date) === 0, observanceId,
    kind: "temporal", rank: "feria", sanctoralClass: null, ...extra,
  });
  const byId = vm.runInContext("PROPER_SET_BY_ID", ctx);
  for (const id of Object.keys(byId)) out.add(ctx.properSetOf(day("2027-07-13", id)));
  for (const cls of ["apostle", "evangelist", "saint", "martyr", null]) {
    out.add(ctx.properSetOf(day("2027-07-13", "d-feast", { kind: "sanctoral", rank: "major_feast", sanctoralClass: cls })));
  }
  for (let d = "2026-01-01"; d <= "2030-12-31"; d = ctx.addDays(d, 1)) out.add(ctx.properSetOf(day(d, `grid:${d}`)));
  return out;
}

test("every proper set id exists in data", { skip: SKIP }, () => {
  const sets = new Set(read("eucharist-rite.json").propers.sets.map((s) => s.id));
  const ids = producibleSets();
  assert.strictEqual(ids.size, 17, [...ids].join(", "));
  for (const id of ids) assert.ok(sets.has(id), `propers.sets에 ${id}가 없다`);
});

test("mary ids exist", { skip: SKIP }, () => {
  const ids = new Set(read("sanctoral.json").entries.map((e) => e.id));
  for (const id of [...MARY, "d0325-성모수태고지"]) assert.ok(ids.has(id), `sanctoral.json에 ${id}가 없다`);
  // 벌 표의 성모 축일은 이 넷이다
  const byId = vm.runInContext("PROPER_SET_BY_ID", ctx);
  assert.deepStrictEqual(Object.keys(byId).filter((k) => byId[k] === "mary").sort(), [...MARY].sort());
});
