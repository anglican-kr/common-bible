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
const OFFICE = fs.readFileSync(path.join(ROOT, "js/app/office-engine.js"), "utf8");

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
vm.runInContext(extractBlock("OFFICE_RITE", OFFICE), ctx, { filename: "office-engine.js#rite" });
vm.runInContext(extractBlock("EUCHARIST_RITE", SOURCE), ctx, { filename: "eucharist-rite.js#rite" });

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

// ── 예식문 조립(buildEucharistRite) — 실제 데이터 ─────────────

const plain = (v) => JSON.parse(JSON.stringify(v));
/** 그날 하나. 전례일을 적지 않으면 격자 칸이다. */
const dayOf = (date, observanceId = `grid:${date}`, extra = {}) => ({
  date, season: ctx.seasonOf(date), sunday: ctx.dayOfWeek(date) === 0, observanceId,
  kind: "temporal", rank: "feria", sanctoralClass: null, ...extra,
});
const slotOf = (s, bookId) => ({ slot: s, bookId, refs: [{ chapter: 1, verseSpec: "1-5" }], label: `${bookId} 1:1-5` });
const SUNDAY = { first: slotOf("first", "isa"), psalm: slotOf("psalm", "ps"), second: slotOf("second", "rom"), gospel: slotOf("gospel", "luke") };
const WEEKDAY = { first: slotOf("first", "isa"), psalm: slotOf("psalm", "ps"), gospel: slotOf("gospel", "luke") };
let DOC = null;
const doc = () => (DOC ??= read("eucharist-rite.json"));
const build = (d, picks = {}, readings = SUNDAY) => plain(ctx.buildEucharistRite(doc(), d, readings, picks));
const choiceOf = (blocks, param) => blocks.find((b) => b.kind === "choice" && b.param === param);
const texts = (blocks) => blocks.filter((b) => b.kind === "line").flatMap((b) => b.lines);
const sectionBlocks = (blocks, title) => {
  const at = blocks.findIndex((b) => b.kind === "section" && b.title === title);
  if (at < 0) return [];
  const end = blocks.findIndex((b, i) => i > at && (b.kind === "section" || b.kind === "part"));
  return blocks.slice(at + 1, end < 0 ? blocks.length : end);
};
const PROPER = ["exhort", "alleluia", "peace", "offertory", "preface", "postcomm", "blessing"];

test("real rite has every slot and replace the assembly reads", { skip: SKIP }, () => {
  const rites = new Map(doc().rites.map((r) => [r.id, r]));
  /** 소제목 안(묶음과 선택지 안까지)의 자리와 바꾸는 단락 */
  const walk = (items, out) => {
    for (const it of items) {
      if (it.type === "slot") out.slots.push(it.name);
      if (it.replace) out.replace.push(it.replace);
      if (it.type === "group") { out.groups.push(it.group); for (const o of it.options) walk(o.items, out); }
      if (it.type === "option") walk(it.items, out);
    }
    return out;
  };
  const of = (id) => walk(rites.get(id).parts.flatMap((p) => p.sections.flatMap((s) => s.items)), { slots: [], replace: [], groups: [] });
  const f1 = of("form-1");
  assert.deepStrictEqual(f1.slots, ["collect", "first", "second", "gospel_acclamation", "gospel", "preface", "preface", "preface", "acclamation", "acclamation"]);
  assert.deepStrictEqual(f1.replace, ["exhortation", "psalm", "peace", "offertory", "postcommunion", "blessing"]);
  assert.deepStrictEqual(f1.groups, ["kyrie", "creed", "intercession", "prayer"]);
  const f2 = of("form-2");
  assert.deepStrictEqual(f2.slots, ["kyrie", "collect", "readings", "gospel", "creed", "sanctus"]);
  assert.deepStrictEqual(f2.groups, ["intercession", "prayer"]);
  assert.deepStrictEqual(rites.get("form-1").parts.map((p) => p.title), ["개회예식", "말씀의 전례", "성찬의 전례", "파송예식"]);
});

test("proper set replaces defaults", { skip: SKIP }, () => {
  const blocks = build(dayOf("2026-11-29"));
  const exhort = sectionBlocks(blocks, "죄의 고백").find((b) => b.kind === "line");
  assert.ok(exhort.lines[0].startsWith("주님께서 오시면 어둠 속에"), exhort.lines[0]);
  assert.deepStrictEqual([exhort.role, exhort.mark], ["celebrant", "†"]);
  assert.ok(!texts(blocks).includes("형제자매 여러분,"));
  const offertory = sectionBlocks(blocks, "봉헌 준비").find((b) => b.kind === "line");
  assert.deepStrictEqual(offertory.lines.slice(0, 2), ["기도합시다.", "주여, 권능과 영광과 경이로움과 위엄이 주님의 것이며,"]);
  assert.deepStrictEqual(choiceOf(blocks, "kyrie").selected, 2);
  // 대림 1주일: 우리에게 오시어와 니케아신경
  assert.deepStrictEqual(choiceOf(blocks, "kyrie").titles, ["기리에", "거룩하신 하느님", "우리에게 오시어", "영광송"]);
  assert.strictEqual(choiceOf(blocks, "creed").selected, 0);
});

test("proper chips only when several", { skip: SKIP }, () => {
  const sunday = build(dayOf("2027-07-11"));
  const chips = sunday.filter((b) => b.kind === "choice" && PROPER.includes(b.param));
  assert.deepStrictEqual(chips.map((b) => [b.param, b.titles.length]), [
    ["exhort", 3], ["alleluia", 5], ["peace", 7], ["offertory", 5], ["preface", 3], ["postcomm", 10], ["blessing", 6],
  ]);
  const postcomm = choiceOf(sunday, "postcomm");
  assert.strictEqual(postcomm.titles[0], "영적 전투");
  assert.strictEqual(postcomm.titles.at(-1), "사랑과 일치를 위하여");
  assert.deepStrictEqual(build(dayOf("2026-11-29")).filter((b) => b.kind === "choice" && PROPER.includes(b.param)), []);
  const corpus = build(dayOf("2027-05-27", "t-그리스도의-성체일")).filter((b) => b.kind === "choice" && PROPER.includes(b.param));
  assert.deepStrictEqual(corpus.map((b) => [b.param, b.titles]), [["postcomm", ["1", "2"]]]);
});

test("lent acclamation response", { skip: SKIP }, () => {
  const joseph = dayOf("2027-03-19", "d0319-성-요셉", { kind: "sanctoral", rank: "major_feast" });
  const blocks = build(joseph, {}, WEEKDAY);
  const acclamation = sectionBlocks(blocks, "복음환호송").filter((b) => b.kind === "line");
  assert.strictEqual(acclamation.at(-1).lines[0], "그리스도여, 찬미와 영광 받으소서.");
  assert.strictEqual(acclamation[0].lines[0], "그리스도여, 찬미와 영광 받으소서.");
  assert.ok(!texts(blocks).some((x) => x.includes("(또는")), "괄호의 「또는」이 남았다");
  // 성인축일 벌, 기원송가 처음 값 기리에, 십계명 칩(Review Focus 4)
  assert.strictEqual(choiceOf(blocks, "kyrie").selected, 0);
  assert.ok(choiceOf(blocks, "decalogue"));
  assert.ok(texts(blocks).some((x) => x.startsWith("죽기까지 충성하고")), "성인축일 권고문");
  // 사순절 밖의 같은 벌은 알렐루야 하나
  const summer = sectionBlocks(build(dayOf("2027-07-22", "d0722-막달라-마리아", { kind: "sanctoral", rank: "major_feast", sanctoralClass: "saint" })), "복음환호송");
  assert.strictEqual(summer.filter((b) => b.kind === "line").at(-1).lines[0], "알렐루야, 알렐루야.");
});

test("실데이터: 2026-12-21 주간의 독서 차례(Review Focus 1)", { skip: SKIP }, () => {
  const d = dayOf("2026-12-21");
  const one = build(d, {}, WEEKDAY);
  assert.ok(!one.some((b) => b.kind === "section" && b.title === "2독서"));
  assert.ok(!JSON.stringify(one).includes("2독서는"));
  const first = sectionBlocks(one, "1 독서");
  assert.deepStrictEqual(first.map((b) => b.kind), ["eureading", "rubric", "line", "line", "eupsalm"]);
  assert.ok(texts(one).includes("성 루가가 전한 거룩한 복음입니다."));
  const two = sectionBlocks(build(d, { form: 2 }, WEEKDAY), "독서");
  assert.deepStrictEqual(two.map((b) => b.kind), ["rubric", "eureading", "rubric", "line", "line", "eupsalm"]);
  const sunday = sectionBlocks(build(dayOf("2026-12-20"), { form: 2 }), "독서");
  assert.deepStrictEqual(sunday.filter((b) => b.kind === "eureading").map((b) => b.n), [1, 2]);
});

test("실데이터: 성찬제정일, 부활절기 파송, 2형식 성찬기도", { skip: SKIP }, () => {
  const maundy = build(dayOf("2027-03-25", "t-성-목요일"));
  const titles = maundy.filter((b) => b.kind === "section").map((b) => b.title);
  assert.ok(!titles.includes("평화의 인사") && !titles.includes("축복기도"), titles.join(", "));
  const easter = sectionBlocks(build(dayOf("2027-04-04", "t-부활대축일", { sunday: true })), "파 송 Dismissal");
  assert.deepStrictEqual(texts(easter), ["나가서 주님의 부활을 전합시다. 알렐루야, 알렐루야.", "그리스도의 이름으로. 알렐루야, 알렐루야."]);
  const ep = choiceOf(build(dayOf("2026-12-20"), { form: 2 }), "ep");
  assert.deepStrictEqual([ep.titles, ep.values], [["5양식", "1양식", "2양식", "3양식", "4양식"], [5, 1, 2, 3, 4]]);
  assert.ok(choiceOf(build(dayOf("2026-12-20"), { form: 2 }), "sanctus"));
  assert.strictEqual(choiceOf(build(dayOf("2026-12-20"), { form: 2, ep: 1 }), "sanctus"), undefined);
});

test("every shown rubric is in EUCHARIST_RUBRIC_TEXT", { skip: SKIP }, () => {
  const table = vm.runInContext("EUCHARIST_RUBRIC_TEXT", ctx);
  const shown = new Set([...table.values()].filter((v) => v !== null));
  const missing = new Set();
  /** @param {object[]} blocks */
  const check = (blocks) => {
    for (const b of blocks) {
      const text = b.kind === "rubric" ? b.text : b.kind === "collect" ? b.rubric : null;
      if (text && !shown.has(text)) missing.add(text);
    }
  };
  // 그날의 값이 같은 날은 한 번만 본다(벌, 처음 값, 예식문이 있는 날인가)
  const days = [];
  for (let d = "2026-01-01"; d <= "2028-12-31"; d = ctx.addDays(d, 1)) days.push(dayOf(d));
  const byId = vm.runInContext("PROPER_SET_BY_ID", ctx);
  for (const id of Object.keys(byId)) days.push(dayOf("2027-07-13", id), dayOf("2027-03-03", id));
  for (const cls of ["apostle", "evangelist", "saint", null]) {
    for (const date of ["2027-03-19", "2027-07-13", "2027-12-07", "2027-04-07"]) {
      days.push(dayOf(date, "d-feast", { kind: "sanctoral", rank: "major_feast", sanctoralClass: cls }));
    }
  }
  const seen = new Set();
  let built = 0;
  for (const d of days) {
    const key = JSON.stringify([ctx.properSetOf(d), plain(ctx.eucharistDefaults(d)), ctx.riteAvailable(d)]);
    if (seen.has(key)) continue;
    seen.add(key);
    for (const readings of [SUNDAY, WEEKDAY]) {
      for (const form of [1, 2]) {
        const base = { form };
        const first = build(d, base, readings);
        check(first);
        built++;
        const params = new Set(first.filter((b) => b.kind === "choice").map((b) => b.param));
        // 칩마다 모든 값. 고른 값이 새 칩을 내면(성찬기도 3, 4양식의 기념환호송, 2형식의 거룩하시다) 그 칩의 값도 모두
        for (const b of first.filter((x) => x.kind === "choice" && x.param !== "form")) {
          const values = b.values || b.titles.map((_, k) => k + 1);
          for (const v of values) {
            const picks = { ...base, [b.param]: v };
            const blocks = build(d, picks, readings);
            check(blocks);
            built++;
            for (const inner of blocks.filter((x) => x.kind === "choice" && !params.has(x.param))) {
              for (const w of inner.values || inner.titles.map((_, k) => k + 1)) {
                check(build(d, { ...picks, [inner.param]: w }, readings));
                built++;
              }
            }
          }
        }
      }
    }
  }
  assert.ok(built > 100, `built ${built}`);
  assert.deepStrictEqual([...missing], [], "EUCHARIST_RUBRIC_TEXT에 없는 안내");
});
