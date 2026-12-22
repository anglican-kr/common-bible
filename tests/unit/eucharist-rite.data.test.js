// ── Real-data tests for js/app/eucharist-rite.js — 특정문 id와 데이터 ─────────────
// Run with: node --test tests/unit/eucharist-rite.data.test.js
//
// `properSetOf`가 낼 수 있는 특정문 id가 데이터 lectionary/eucharist-rite.json에 모두 있는지, 특정문을 정하는 성모 축일 id가
// sanctoral.json에 있는지 본다. data/가 없으면 건너뛴다(공개 CI).

import test from "node:test";
import assert from "node:assert";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SEASON_BLOCK } from "./harness.js";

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
vm.runInContext(SEASON_BLOCK, ctx, { filename: "season.js" });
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

/** `properSetOf`가 낼 수 있는 id — 전례일 id로 정하는 특정문, 축일의 특정문, 다섯 해의 날마다의 날짜 구간. */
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
  assert.strictEqual(ids.size, 19, [...ids].join(", "));
  for (const id of ids) assert.ok(sets.has(id), `propers.sets에 ${id}가 없다`);
});

test("feasts without a sanctoral class are all decided", { skip: SKIP }, () => {
  // 분류가 없는 축일은 성인축일 특정문인지 아닌지 데이터로 알 수 없다. 새로 생기면 이 시험이 실패해 그날의 특정문을 정하게 한다
  const none = read("sanctoral.json").entries
    .filter((e) => (e.rank === "major_feast" || e.rank === "minor_feast") && e.sanctoral_class == null).map((e) => e.id).sort();
  const byId = vm.runInContext("PROPER_SET_BY_ID", ctx);
  const saints = vm.runInContext("SAINTS_WITHOUT_CLASS", ctx);
  const season = ["d0101-세계평화를-위한-기도일", "d0929-대한성공회-설립기념일"];
  for (const id of none) assert.ok(id in byId || saints.has(id) || season.includes(id), `${id}의 특정문이 정해지지 않았다`);
  assert.deepStrictEqual(none, [...Object.keys(byId).filter((id) => none.includes(id)), ...saints, ...season].sort());
});

test("mary ids exist", { skip: SKIP }, () => {
  const ids = new Set(read("sanctoral.json").entries.map((e) => e.id));
  for (const id of [...MARY, "d0325-성모수태고지"]) assert.ok(ids.has(id), `sanctoral.json에 ${id}가 없다`);
  // 특정문 표의 성모 축일은 이 넷이다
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
/** 소제목 하나의 블록. 제목은 열쇠(`key`)로 견준다 */
const sectionBlocks = (blocks, title) => {
  const at = blocks.findIndex((b) => b.kind === "section" && key(b.title) === key(title));
  if (at < 0) return [];
  const end = blocks.findIndex((b, i) => i > at && (b.kind === "section" || b.kind === "part"));
  return blocks.slice(at + 1, end < 0 ? blocks.length : end);
};
const PROPER = ["exhort", "alleluia", "peace", "offertory", "preface", "postcomm", "blessing"];
/** 제목을 한자, 괄호, 영어 이름, 띄어쓰기와 상관없이 견주는 열쇠(앱의 `eucharistKey`). 데이터가 「성지聖枝축복」을 「성지(聖枝) 축복」으로 바꿔도 같다 */
const key = (title) => ctx.eucharistKey(title);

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

// 1형식에 인쇄된 기본 글(244-245쪽 권고문, 256쪽 평화의 인사 서문과 예물기도, 271쪽 영성체후기도와 축복문)은 늘 보이고 특정문이 저절로
// 대신하지 않는다(사용자 결정 2026-12-16, 282쪽 「성찬례 특정문은 절기나 축일에 따라 선택하여 사용한다」). 글이 인쇄되지 않은 자리(복음환호송,
// 감사서문 특송)만 그날의 특정문으로 채운다
const PRINTED = {
  exhortation: ["형제자매 여러분,", "우리는 이 거룩한 성찬례를 합당하게 드리기 위하여"],
  peace: "우리는 다 함께 그리스도의 몸을 이루고 있으며",
  offertory: ["기도합시다.", "모든 것은 하느님께서 주신 것이기에"],
  postcommunion: "전능하신 하느님, 주님께서는 그리스도의 성체와 보혈을",
  blessing: "하느님의 무한하신 평화가 교우들과 함께 하시어,",
};
const assertPrinted = (blocks, label) => {
  const exhort = sectionBlocks(blocks, "죄의 고백").find((b) => b.kind === "line");
  assert.deepStrictEqual([exhort.mark, exhort.lines.slice(0, 2)], ["†", PRINTED.exhortation], `${label} 권고문`);
  assert.deepStrictEqual(sectionBlocks(blocks, "봉헌 준비").find((b) => b.kind === "line").lines.slice(0, 2), PRINTED.offertory, `${label} 예물기도`);
  for (const part of ["peace", "postcommunion", "blessing"]) assert.ok(texts(blocks).includes(PRINTED[part]), `${label} ${part}`);
  assert.ok(sectionBlocks(blocks, "영성체후기도").some((b) => b.kind === "line" && b.lines[0] === PRINTED.postcommunion), `${label} 271쪽`);
  for (const param of ["exhort", "peace", "offertory", "postcomm", "blessing"]) assert.strictEqual(choiceOf(blocks, param), undefined, `${label} ${param}`);
};

test("printed defaults show on every day; slots take the day's propers", { skip: SKIP }, () => {
  // 연중 평일(2026-09-01): 인쇄된 기본 글, 복음환호송과 감사서문 특송은 연중 특정문의 칩
  const ordinary = build(dayOf("2026-09-01"), {}, WEEKDAY);
  assertPrinted(ordinary, "2026-09-01");
  assert.deepStrictEqual(ordinary.filter((b) => b.kind === "choice" && PROPER.includes(b.param)).map((b) => [b.param, b.titles.length]),
    [["alleluia", 5], ["preface", 3]]);
  // 대림 4주일(2026-12-20): 인쇄된 기본 글, 복음환호송은 대림 특정문의 글
  const advent = build(dayOf("2026-12-20"));
  assertPrinted(advent, "2026-12-20");
  assert.ok(texts(sectionBlocks(advent, "복음환호송")).includes("주님의 길을 예비하고 그의 길을 곧게 하라."));
  assert.ok(texts(advent).some((x) => x.startsWith("주님께서 이 세상에 오시어 죄와 죽음에서")), "대림 감사서문 특송");
  assert.deepStrictEqual(advent.filter((b) => b.kind === "choice" && PROPER.includes(b.param)), []);
  assert.ok(!texts(advent).some((x) => x.startsWith("주님께서 오시면 어둠 속에")), "대림 권고문이 인쇄된 권고문을 대신했다");
  // 대림 1주일: 우리에게 오시어(칩 없이 제목을 소제목으로)와 니케아신경
  const blocks = build(dayOf("2026-11-29"));
  assert.strictEqual(choiceOf(blocks, "kyrie"), undefined);
  const kyrie = sectionBlocks(blocks, "기원송가");
  assert.deepStrictEqual(kyrie.map((b) => b.kind), ["rubric"]);
  const at = blocks.findIndex((b) => b.kind === "section" && b.title === "기원송가");
  assert.strictEqual(key(blocks[at + 2].title), "우리에게오시어");
  assert.ok(blocks[at + 3].lines[0].startsWith("주여, 우리에게 오시어"), blocks[at + 3].lines[0]);
  assert.strictEqual(choiceOf(blocks, "creed").selected, 0);
  // 주소의 옛 특정문 번호는 읽지 않는다
  assert.deepStrictEqual(build(dayOf("2026-09-01"), { postcomm: 3, exhort: 2, peace: 2, offertory: 2, blessing: 2 }, WEEKDAY), ordinary);
  // 그리스도의 성체일(영성체후기도 둘)에도 칩이 없다
  const corpus = build(dayOf("2027-05-27", "t-그리스도의-성체일")).filter((b) => b.kind === "choice" && PROPER.includes(b.param));
  assert.deepStrictEqual(corpus, []);
  assert.strictEqual(choiceOf(build(dayOf("2027-07-11")), "postcomm"), undefined);
});

test("lent acclamation response", { skip: SKIP }, () => {
  // 성 요셉(2027-03-19, 사순절): 인쇄된 기본 글, 자리는 성인축일 특정문의 글이고 복음환호송 응답은 사순절의 것
  const joseph = dayOf("2027-03-19", "d0319-성-요셉", { kind: "sanctoral", rank: "major_feast" });
  const ordinary = build(joseph, { litany: 1 }, WEEKDAY);
  assertPrinted(ordinary, "2027-03-19");
  assert.ok(!texts(ordinary).some((x) => x.startsWith("죽기까지 충성하고")), "성인축일 권고문이 인쇄된 권고문을 대신했다");
  const acclamation = sectionBlocks(ordinary, "복음환호송").filter((b) => b.kind === "line");
  assert.strictEqual(acclamation.at(-1).lines[0], "그리스도여, 찬미와 영광 받으소서.");
  assert.strictEqual(acclamation[0].lines[0], "그리스도여, 찬미와 영광 받으소서.");
  assert.ok(acclamation[0].lines[1].startsWith("이제 나는 너희를 친구라고 부르겠으니"), "성인축일 복음환호송");
  assert.ok(!texts(ordinary).some((x) => x.includes("(또는")), "괄호의 「또는」이 남았다");
  // 기원송가 처음 값 기리에, 십계명 칩(Review Focus 4). 사순절의 처음 값은 대연도라 「통상」(`litany=1`)에서 본다
  assert.ok(build(joseph, {}, WEEKDAY).some((b) => b.kind === "section" && key(b.title) === "기리에"));
  assert.ok(choiceOf(ordinary, "decalogue"));
  // 사순절 밖의 같은 특정문은 알렐루야 하나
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
  const titles = sectionTitles(maundy);
  assert.ok(!titles.includes(key("평화의 인사")) && !titles.includes(key("축복기도")), titles.join(", "));
  const easter = sectionBlocks(build(dayOf("2027-04-04", "t-부활대축일", { sunday: true })), "파 송 Dismissal");
  assert.deepStrictEqual(texts(easter), ["나가서 주님의 부활을 전합시다. 알렐루야, 알렐루야.", "그리스도의 이름으로. 알렐루야, 알렐루야."]);
  const two = build(dayOf("2026-12-20"), { form: 2 });
  const ep = choiceOf(two, "ep");
  assert.deepStrictEqual([ep.titles, ep.values, ep.selected, ep.initial], [["1양식", "2양식", "3양식", "4양식", "5양식"], [1, 2, 3, 4, 5], 4, 4]);
  // 2형식에는 기원송가와 거룩하시다가 없다(278쪽 5양식에 그 자리가 인쇄되지 않았다, 사용자 결정 2026-12-16)
  for (const gone of ["kyrie", "sanctus"]) assert.strictEqual(choiceOf(two, gone), undefined, gone);
  assert.ok(!two.some((b) => b.kind === "section" && (key(b.title) === "기원송가" || key(b.title) === "거룩하시다")));
  assert.ok(!texts(two).some((x) => x.startsWith("거룩하시다. 거룩하시다")), "5양식에 거룩하시다");
  assert.ok(rubrics(two).includes("감사성찬례 2형식의 성찬기도는 5양식이 기본입니다."));
  assert.ok(!rubrics(two).some((x) => x.startsWith("다음의 성찬기도 대신")));
  // 1양식을 고르면 그 양식에 인쇄된 거룩하시다는 그대로다
  assert.ok(texts(build(dayOf("2026-12-20"), { form: 2, ep: 1 })).some((x) => x.startsWith("거룩하시다. 거룩하시다")));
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
  // 그날의 값이 같은 날은 한 번만 본다(특정문, 처음 값, 예식문이 있는 날인가)
  const days = [];
  for (let d = "2026-01-01"; d <= "2028-12-31"; d = ctx.addDays(d, 1)) days.push(dayOf(d));
  const byId = vm.runInContext("PROPER_SET_BY_ID", ctx);
  for (const id of Object.keys(byId)) days.push(dayOf("2027-07-13", id), dayOf("2027-03-03", id));
  for (const cls of ["apostle", "evangelist", "saint", null]) {
    for (const date of ["2027-03-19", "2027-07-13", "2027-12-07", "2027-04-07"]) {
      days.push(dayOf(date, "d-feast", { kind: "sanctoral", rank: "major_feast", sanctoralClass: cls }));
    }
  }
  // 특별절기 예식이 있는 날(설계 §6-2). 성지주일은 해마다 복음이 다르다
  const special = [
    ["2027-02-02", "d0202-주의-봉헌"], ["2027-02-10", "t-재의-수요일"], ["2026-03-29", "t-성지주일"], ["2027-03-21", "t-성지주일"],
    ["2028-04-09", "t-성지주일"], ["2027-03-25", "t-성-목요일"], ["2027-03-26", "t-성-금요일"], ["2027-03-27", "t-부활밤"],
  ];
  for (const [date, id] of special) days.push(dayOf(date, id));
  const seen = new Set();
  const visited = new Set();
  let built = 0;
  for (const d of days) {
    const own = special.some(([date, id]) => d.date === date && d.observanceId === id) ? d.date : null;
    const key = JSON.stringify([ctx.properSetOf(d), plain(ctx.eucharistDefaults(d)), ctx.riteAvailable(d), own]);
    if (seen.has(key)) continue;
    seen.add(key);
    for (const readings of [SUNDAY, WEEKDAY]) {
      for (const form of [1, 2]) {
        const base = { form };
        const first = build(d, base, readings);
        visited.add(d.observanceId);
        check(first);
        built++;
        const params = new Set(first.filter((b) => b.kind === "choice").map((b) => b.param));
        // 칩마다 모든 값. 고른 값이 새 칩을 내면(성찬기도 3, 4양식의 기념환호송, 2형식의 거룩하시다) 그 칩의 값도 모두
        for (const b of first.filter((x) => x.kind === "choice" && x.param !== "form")) {
          const values = b.values || b.titles.map((_, k) => k + 1);
          for (const v of values) {
            const picks = { ...base, [b.param]: v };
            visited.add(`${b.param}=${v}`);
            const blocks = build(d, picks, readings);
            check(blocks);
            built++;
            for (const inner of blocks.filter((x) => x.kind === "choice" && !params.has(x.param))) {
              for (const w of inner.values || inner.titles.map((_, k) => k + 1)) {
                visited.add(`${inner.param}=${w}`);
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
  // 특별절기 예식의 날(수난복음의 두 날 포함)과 새 칩의 값을 모두 돌았다
  const want = ["d0202-주의-봉헌", "t-재의-수요일", "t-성지주일", "t-성-목요일", "t-성-금요일", "t-부활밤", "veneration=1", "veneration=2",
    "litany=1", "litany=2", "decalogue=3", ...[1, 2, 3, 4, 5, 6, 7].map((n) => `vigil=${n}`)];
  assert.deepStrictEqual(want.filter((x) => !visited.has(x)), [], "안내 검사가 돌지 않은 날과 칩 값");
  assert.deepStrictEqual([...missing], [], "EUCHARIST_RUBRIC_TEXT에 없는 안내");
});

// ── 특별절기 예식(설계 §6-2), 연도, 부활밤 구약 독서 칩(§8.1) — 실제 데이터 ─────────────

const CANDLEMAS = dayOf("2027-02-02", "d0202-주의-봉헌", { kind: "sanctoral", rank: "major_feast", sanctoralClass: "lord" });
const ASH = dayOf("2027-02-10", "t-재의-수요일");
const PALM = dayOf("2027-03-21", "t-성지주일", { sunday: true });   // 나해(2027년 대림부터의 해는 2026-11-29에 시작한 나해)
const PALM_A = dayOf("2026-03-29", "t-성지주일", { sunday: true });   // 가해
const MAUNDY = dayOf("2027-03-25", "t-성-목요일");
const GOOD_FRIDAY = dayOf("2027-03-26", "t-성-금요일");
const VIGIL = dayOf("2027-03-27", "t-부활밤");
const LENT_WEEKDAY = dayOf("2027-02-17");
const VIGIL_READINGS = { first: slotOf("first", "rom"), psalm: slotOf("psalm", "ps"), gospel: slotOf("gospel", "mark") };
/** 소제목의 열쇠(`key`) 차례. 데이터가 「파 송 Dismissal」을 「파송(Dismissal)」으로 바꿔도 같다 */
const sectionTitles = (blocks) => blocks.filter((b) => b.kind === "section").map((b) => key(b.title));
const keys = (titles) => titles.map(key);
const partTitles = (blocks) => blocks.filter((b) => b.kind === "part").map((b) => b.title);
const indexOf = (blocks, kind, title) => blocks.findIndex((b) => b.kind === kind && key(b.title) === key(title));
const rubrics = (blocks) => blocks.filter((b) => b.kind === "rubric").map((b) => b.text);
/** 소제목 하나부터 그 부의 끝까지(소제목 줄은 빼고) */
const untilPart = (blocks, title) => {
  const at = blocks.findIndex((b) => b.kind === "section" && key(b.title) === key(title));
  const end = blocks.findIndex((b, i) => i > at && b.kind === "part");
  return blocks.slice(at + 1, end < 0 ? blocks.length : end);
};
/** 소제목 하나부터 다른 소제목 앞까지 */
const untilSection = (blocks, from, to) => blocks.slice(indexOf(blocks, "section", from) + 1, indexOf(blocks, "section", to));

test("candlemas precedes opening", { skip: SKIP }, () => {
  const blocks = build(CANDLEMAS);
  const rite = indexOf(blocks, "part", "주의 봉헌일 양초축복 예식");
  const opening = indexOf(blocks, "part", "개회예식");
  assert.ok(rite > 0 && rite < opening, partTitles(blocks).join(", "));
  assert.ok(indexOf(blocks, "section", "성 시므온송가 Nunc dimittis") < opening);
  assert.ok(indexOf(blocks, "section", "입당") > opening);
  // 시므온송가의 절은 절 블록으로 묶는다
  assert.ok(blocks.some((b) => b.kind === "verses" && b.verses.length === 3));
  // 2형식도 양초축복 예식이 먼저이고, 2형식 머리의 안내는 개회예식 부의 맨 앞이다(양초축복 예식 부의 끝에 붙어 함께 접히지 않게)
  const two = build(CANDLEMAS, { form: 2 });
  assert.ok(indexOf(two, "part", "주의 봉헌일 양초축복 예식") < indexOf(two, "part", "개회예식"));
  const intro = two.findIndex((b) => b.kind === "rubric" && b.text.startsWith("집전자와 예식 진행자들이 입당할 때에"));
  assert.strictEqual(intro, indexOf(two, "part", "개회예식") + 1);
});

test("ash wednesday omits confession and creed", { skip: SKIP }, () => {
  for (const form of [1, 2]) {
    const blocks = build(ASH, { form });
    const titles = sectionTitles(blocks);
    for (const gone of ["죄의 고백", "신앙고백", "교회와 세상을 위한 기도 Prayers of Intercession", "본기도"]) {
      assert.ok(!titles.includes(key(gone)), `${form}형식: ${gone}`);
    }
    const order = ["설교", "재 축복", "참회연도", "평화의 인사"].map((t) => titles.indexOf(key(t)));
    assert.deepStrictEqual([...order].sort((a, b) => a - b), order, titles.join(", "));
    assert.ok(order[0] >= 0);
    // 재의 예식의 참회연도(114-115쪽)이고 연도 장의 것(225쪽)이 아니다
    const litany = sectionBlocks(blocks, "참회연도").find((b) => b.kind === "line").lines.join(" ");
    assert.ok(litany.includes("모든 성인 앞에서"), litany);
    // 성서독서 표는 다시 싣지 않는다
    assert.ok(!titles.includes(key("성서독서")));
    assert.strictEqual(choiceOf(blocks, "creed"), undefined);
  }
  // 2형식에는 기원송가가 없다(사용자 결정 2026-12-16)
  assert.strictEqual(choiceOf(build(ASH, { form: 2 }), "kyrie"), undefined);
});

test("palm sunday starts with palm blessing", { skip: SKIP }, () => {
  for (const [d, mine, others, evangelist] of [
    [PALM, { bookId: "mark", chapter: 11, verseSpec: "1-11" }, ["마태 21:1-11", "마르 11:1-11", "루가 19:28-40"], "성 마르코가 전한 거룩한 복음입니다"],
    [PALM_A, { bookId: "matt", chapter: 21, verseSpec: "1-11" }, ["마태 21:1-11", "마르 11:1-11", "루가 19:28-40"], "성 마태오가 전한 거룩한 복음입니다"],
    [dayOf("2028-04-09", "t-성지주일", { sunday: true }), { bookId: "luke", chapter: 19, verseSpec: "28-40" }, ["마태 21:1-11", "마르 11:1-11", "루가 19:28-40"],
      "성 루가가 전한 거룩한 복음입니다"],
  ]) {
    const blocks = build(d);
    assert.strictEqual(blocks[0].param, "form");
    assert.deepStrictEqual(blocks[1], { kind: "part", title: "고난주일 성지축복 및 순행 예식" });
    assert.strictEqual(sectionTitles(blocks)[0], key("성지(聖枝) 축복"));
    assert.ok(!partTitles(blocks).includes("개회예식"), partTitles(blocks).join(", "));
    // 그해 장절의 성경 본문을 전례독서의 독서처럼 싣고(`eulesson`), 인쇄된 본문과 해 안내와 장절 줄은 싣지 않는다(사용자 결정 2026-12-16)
    const section = sectionBlocks(blocks, "복음");
    const gospel = texts(section);
    const lesson = section.filter((b) => b.kind === "eulesson");
    assert.strictEqual(lesson.length, 1);
    assert.deepStrictEqual([lesson[0].reading.bookId, lesson[0].reading.refs], [mine.bookId, [{ chapter: mine.chapter, verseSpec: mine.verseSpec }]]);
    assert.strictEqual(lesson[0].reading.slot, "gospel");
    for (const o of others) assert.ok(!gospel.some((x) => x.startsWith(o)), o);
    assert.ok(!gospel.some((x) => x.includes("벳파게")), "인쇄된 본문이 남았다");
    assert.ok(gospel.includes(evangelist), gospel.join(" / "));
    assert.ok(gospel.includes("주님의 복음입니다."), "복음 뒤의 응답");
    // 차례: 알리는 계응, 본문, 응답
    const at = section.indexOf(lesson[0]);
    assert.strictEqual(section[at - 1].lines.join(""), "주님께 영광을 드립니다.");
    assert.strictEqual(section[at + 1].lines.join(""), "주님의 복음입니다.");
    assert.ok(!rubrics(blocks).some((x) => /^[가나다]해$/.test(x)), "해 라벨이 남았다");
    // 일반 예식문은 말씀의 전례의 본기도부터, 순행의 수난복음 표는 싣지 않는다
    const word = indexOf(blocks, "part", "말씀의 전례");
    assert.strictEqual(blocks[word + 1].title, "오늘의 본기도");
    assert.ok(!JSON.stringify(blocks).includes("일어선다)"));
  }
  // 2형식도 같다
  const two = build(PALM, { form: 2 });
  assert.ok(!partTitles(two).includes("개회예식"));
  assert.ok(!two.some((b) => b.kind === "rubric" && b.text.startsWith("집전자와 예식 진행자들이 입당할 때에")));
});

test("maundy thursday ends after stripping of the altar", { skip: SKIP }, () => {
  for (const form of [1, 2]) {
    const blocks = build(MAUNDY, { form });
    const titles = sectionTitles(blocks);
    for (const gone of ["신앙고백", "평화의 인사", "축복기도", "파 송 Dismissal", "파송", "본기도"]) {
      assert.ok(!titles.includes(key(gone)), `${form}형식: ${gone}`);
    }
    assert.ok(!partTitles(blocks).includes("파송예식"));
    assert.strictEqual(titles.at(-1), key("성체보존"));
    assert.strictEqual(titles[titles.indexOf(key("설교")) + 1], key("세족례(洗足禮)"));
    const after = titles.indexOf(key("영성체후기도"));
    assert.deepStrictEqual(titles.slice(after + 1), keys(["제대보 걷음", "시편 22편", "성체보존"]));
    assert.strictEqual(choiceOf(blocks, "creed"), undefined);
  }
});

test("good friday is the passion rite only", { skip: SKIP }, () => {
  const blocks = build(GOOD_FRIDAY);
  assert.strictEqual(choiceOf(blocks, "form"), undefined);
  assert.deepStrictEqual(partTitles(blocks), ["성 금요일(주의 수난) 예식"]);
  const titles = sectionTitles(blocks);
  assert.ok(titles.includes(key("장엄기도")));
  assert.ok(!titles.includes(key("입당")) && !titles.includes(key("평화의 인사")));
  // 본기도는 그날의 본기도로, 성서독서는 그날의 독서로
  const collect = sectionBlocks(blocks, "본기도");
  assert.deepStrictEqual(collect.map((b) => b.kind), ["line", "collect"]);
  assert.deepStrictEqual(collect[0].lines, ["기도합시다."]);
  const lessons = untilSection(blocks, "성서독서", "장엄기도");
  assert.deepStrictEqual(lessons.filter((b) => b.kind === "eureading" || b.kind === "eupsalm").map((b) => b.slot || b.kind),
    ["first", "eupsalm", "second", "gospel"]);
  // 수난복음은 통상적인 응답 없이
  assert.ok(!texts(lessons).includes("주님의 복음입니다"));
  // 십자가 경배는 책망가와 십자가 찬가를 칩으로
  const veneration = choiceOf(blocks, "veneration");
  assert.deepStrictEqual([veneration.titles, veneration.selected], [["책망가", "십자가 찬가"], 0]);
  const hymn = build(GOOD_FRIDAY, { veneration: 2 });
  assert.ok(texts(hymn).some((x) => x.startsWith("주여, 주님의 십자가를 경배하오며")));
  assert.ok(!texts(hymn).some((x) => x.startsWith("아! 내 백성들아")));
  // 2형식을 골라도 같다
  assert.deepStrictEqual(build(GOOD_FRIDAY, { form: 2 }), blocks);
});

test("easter vigil continues at the peace", { skip: SKIP }, () => {
  for (const form of [1, 2]) {
    const blocks = build(VIGIL, { form, ...(form === 2 ? { ep: 1 } : {}) }, VIGIL_READINGS);
    assert.deepStrictEqual(partTitles(blocks), ["빛의 예식", "말씀의 전례", "세례언약 갱신", "성찬의 전례", "파송예식"]);
    const renewal = indexOf(blocks, "part", "세례언약 갱신");
    const table = indexOf(blocks, "part", "성찬의 전례");
    assert.ok(renewal < table);
    assert.strictEqual(blocks[table + 1].title, "평화의 인사");
    // 감사서문 특송 자리에 부활밤의 글
    assert.ok(texts(blocks).some((x) => x.startsWith("성부의 외아들 예수 그리스도께서는 과월절 참 어린 양으로서")), `${form}형식`);
    // 문답의 문과 답
    assert.ok(blocks.some((b) => b.kind === "line" && b.qa === "문"));
  }
  const one = build(VIGIL, {}, VIGIL_READINGS);
  assert.ok(texts(sectionBlocks(one, "평화의 인사")).some((x) => x.startsWith("부활하신 예수께서 제자들 가운데 나타나셔서")));
  assert.ok(texts(one).some((x) => x.startsWith("구주 예수 그리스도를 부활하게 하시고")), "부활밤의 축복문");
  // 부활절기의 파송(1형식. 2형식의 파송은 한 가지다)
  assert.deepStrictEqual(texts(sectionBlocks(one, "파 송 Dismissal")), ["나가서 주님의 부활을 전합시다. 알렐루야, 알렐루야.", "그리스도의 이름으로. 알렐루야, 알렐루야."]);
  // 본기도와 서신과 복음은 그날의 본기도와 독서로
  assert.ok(sectionBlocks(one, "본기도").some((b) => b.kind === "collect"));
  const lessons = sectionBlocks(one, "서신과 복음");
  assert.deepStrictEqual(lessons.filter((b) => b.kind === "eureading" || b.kind === "eupsalm").map((b) => b.slot || b.kind),
    ["first", "eupsalm", "gospel"]);
  assert.ok(texts(lessons).includes("성 마르코가 전한 거룩한 복음입니다."));
  // 서신은 번호를 붙여 알리지 않고(구약 독서 일곱 뒤다) 응답은 통상대로
  assert.strictEqual(lessons.find((b) => b.kind === "eureading" && b.slot === "first").announce, null);
  assert.ok(!JSON.stringify(lessons).includes("독서는 ("), "부활밤 서신의 알리는 말");
  assert.ok(texts(lessons).includes("주님의 말씀입니다") && texts(lessons).includes("하느님께 감사합니다."));
  assert.ok(texts(lessons).includes("주님의 복음입니다"), "복음의 응답은 통상대로");
  // 영광송 소제목 아래에 영광송의 글
  assert.ok(texts(sectionBlocks(one, "영광송")).some((x) => x.startsWith("하늘 높은 곳에는 하느님께 영광")));
  // 2형식: 부활밤의 성찬의 전례(145-146쪽)를 2형식의 자리(277-281쪽)에 넣는다. 처음 값 5양식과 고른 1양식
  const PREFACE = "성부의 외아들 예수 그리스도께서는 과월절 참 어린 양으로서";
  for (const picks of [{ form: 2 }, { form: 2, ep: 1 }]) {
    const two = build(VIGIL, picks, VIGIL_READINGS);
    const label = JSON.stringify(picks);
    const lead = (title) => sectionBlocks(two, title).filter((b) => b.kind === "line").map((b) => [b.mark, b.lines[0], b.lines.at(-1)]);
    assert.deepStrictEqual(lead("평화의 인사"), [
      ["†", "부활하신 예수께서 제자들 가운데 나타나셔서", "제자들은 크게 기뻐했습니다. (요한 20:19-20)."],
      ["†", "주님의 평화가 여러분과 함께", "주님의 평화가 여러분과 함께"],
      ["⦿", "또한 사제와 함께 하소서.", "또한 사제와 함께 하소서."],
      ["†", "서로 평화의 축복을 나눕시다.", "서로 평화의 축복을 나눕시다."],
    ], label);
    assert.deepStrictEqual(sectionBlocks(two, "봉헌 준비").find((b) => b.kind === "line").lines.slice(0, 2),
      ["기도합시다.", "이곳에 오소서. 이곳에 임하소서."], label);
    const post = sectionBlocks(two, "영성체후기도").find((b) => b.kind === "line");
    assert.deepStrictEqual([post.mark, post.lines[0], post.lines[1], post.lines.at(-1)],
      ["†", "기도합시다.", "자비로우신 하느님,", "그 사랑 속에 한마음이 되게 하시어 부활의 기쁨을 항상 누리게 하소서. 아멘"], label);
    assert.deepStrictEqual(lead("축복기도"), [
      ["†", "주님께서 여러분과 함께", "주님께서 여러분과 함께"],
      ["⦿", "또한 사제와 함께 하소서.", "또한 사제와 함께 하소서."],
      ["†", "구주 예수 그리스도를 부활하게 하시고,", "전능하신 하느님 ✠ 성부와 성자와 성령은 여러분에게 강복하소서."],
      ["⦿", "아멘", "아멘"],
    ], label);
    for (const printed of ["그리스도는 우리의 평화이시니, 십자가로 우리를 하나 되게 하시고", "주님의 은혜로 우리가 이 땅에서 거둔 모든 것에 감사를 드리며",
      "주님께서는 그리스도의 성체와 보혈을 신령한 양식으로", "하느님의 무한하신 평화가 교우들과 함께 하시어"]) {
      assert.ok(!texts(two).includes(printed), `${label} ${printed}`);
    }
    // 감사서문 특송은 1-3양식의 자리에만. 5양식은 제 감사 그대로다. 파송은 2형식에 인쇄된 한 가지
    assert.strictEqual(texts(two).some((x) => x.startsWith(PREFACE)), picks.ep === 1, label);
    assert.deepStrictEqual(texts(sectionBlocks(two, "파송")), ["나가서 주님의 복음을 전합시다.", "그리스도의 이름으로. 아멘"], label);
    // 2형식에는 특정문 칩이 없다
    assert.ok(!two.some((b) => b.kind === "choice" && PROPER.includes(b.param)), label);
  }
});

test("easter vigil offertory prayer leaves the amen to the people", { skip: SKIP }, () => {
  // 145쪽 예물기도는 「…보게 하소서. 아멘」으로 끝난다. 1형식(256쪽)과 2형식(277쪽)은 회중의 ⦿ 아멘을 따로 인쇄하므로
  // 기도 끝의 「아멘」을 뺀다(사용자 결정 2026-12-16)
  for (const picks of [{}, { form: 2 }, { form: 2, ep: 1 }]) {
    const label = JSON.stringify(picks);
    const lines = sectionBlocks(build(VIGIL, picks, VIGIL_READINGS), "봉헌 준비").filter((b) => b.kind === "line");
    const i = lines.findIndex((b) => b.lines.includes("이곳에 오소서. 이곳에 임하소서."));
    assert.ok(i >= 0, label);
    assert.deepStrictEqual([lines[i].mark, lines[i].lines.at(-1)], ["†", "우리가 이 예물을 바치며 이 빵을 나눌 때에 주님을 보게 하소서."], label);
    assert.strictEqual(lines[i + 1].mark, "⦿", label);
    assert.match(lines[i + 1].lines.join(" "), /^아멘\.?$/, label);
  }
});

test("ordinary form 2 keeps its printed eucharist texts", { skip: SKIP }, () => {
  // 부활밤 밖의 날은 2형식에 특정문을 넣지 않는다(설계 §6). 부활절기 주일과 연중 주일
  for (const date of ["2027-04-04", "2026-12-20"]) {
    const two = build(dayOf(date), { form: 2 });
    assert.strictEqual(texts(sectionBlocks(two, "평화의 인사"))[0], "그리스도는 우리의 평화이시니, 십자가로 우리를 하나 되게 하시고", date);
    assert.deepStrictEqual(sectionBlocks(two, "봉헌 준비").find((b) => b.kind === "line").lines.slice(0, 2),
      ["기도합시다.", "주님의 은혜로 우리가 이 땅에서 거둔 모든 것에 감사를 드리며"], date);
    assert.strictEqual(sectionBlocks(two, "영성체후기도").find((b) => b.kind === "line").lines.at(-1), "우리 주 예수 그리스도의 이름으로 기도하나이다. 아멘", date);
    assert.ok(texts(sectionBlocks(two, "축복기도")).includes("하느님의 무한하신 평화가 교우들과 함께 하시어"), date);
  }
});

test("lent confession choice has three", { skip: SKIP }, () => {
  // 대연도(처음 값)를 고르면 죄의 고백이 없다. 「통상」(`litany=1`)에서 본다
  assert.strictEqual(choiceOf(build(LENT_WEEKDAY, {}, WEEKDAY), "decalogue"), undefined);
  const blocks = build(LENT_WEEKDAY, { litany: 1 }, WEEKDAY);
  assert.deepStrictEqual(choiceOf(blocks, "decalogue").titles, ["죄의 고백", "십계명", "참회연도"]);
  const litany = sectionBlocks(build(LENT_WEEKDAY, { litany: 1, decalogue: 3 }, WEEKDAY), "죄의 고백");
  assert.strictEqual(litany[0].selected, 2);
  // 「여러 가지 연도」의 참회연도(225쪽)
  const first = litany.find((b) => b.kind === "line").lines.join(" ");
  assert.ok(first.includes("모든 성인들 앞에서"), first);
  assert.strictEqual(texts(litany).at(-1), "아멘");
});

test("great litany replaces opening in lent", { skip: SKIP }, () => {
  // 처음 값은 「대연도」다(사용자 결정 2026-12-16). 처음 값은 주소에 적지 않으므로 「통상」이 `litany=1`이다
  const blocks = build(LENT_WEEKDAY, {}, WEEKDAY);
  const chip = choiceOf(blocks, "litany");
  assert.deepStrictEqual([chip.titles, chip.selected, chip.initial, chip.values], [["통상", "대연도"], 1, 1, undefined]);
  assert.strictEqual(blocks[blocks.indexOf(blocks.find((b) => b.kind === "part" && b.title === "개회예식")) + 1].param, "litany");
  assert.deepStrictEqual(build(LENT_WEEKDAY, { litany: 2 }, WEEKDAY), blocks);
  const plainLent = build(LENT_WEEKDAY, { litany: 1 }, WEEKDAY);
  assert.strictEqual(choiceOf(plainLent, "litany").selected, 0);
  assert.ok(sectionTitles(plainLent).includes(key("죄의 고백")));
  // 성주간과 재의 수요일도 같다
  for (const d of [MAUNDY, ASH, dayOf("2027-03-22")]) assert.strictEqual(choiceOf(build(d, {}, WEEKDAY), "litany").selected, 1, d.observanceId);
  const titles = sectionTitles(blocks);
  for (const gone of ["정심(淨心)기도", "죄의 고백", "교회와 세상을 위한 기도 Prayers of Intercession"]) assert.ok(!titles.includes(key(gone)), gone);
  assert.deepStrictEqual(titles.slice(0, 3), keys(["입당", "대연도(Great Litany)", "기원송가"]));
  const litany = sectionBlocks(blocks, "대연도(Great Litany)");
  assert.deepStrictEqual(litany.at(-1).lines, ["아멘"]);
  assert.ok(!texts(litany).some((x) => x.startsWith("하느님의 어린 양")), "연도만 드릴 때의 글");
  assert.strictEqual(choiceOf(blocks, "decalogue"), undefined);
  // 연중 평일과 2형식에는 없다
  assert.strictEqual(choiceOf(build(dayOf("2027-07-13"), {}, WEEKDAY), "litany"), undefined);
  assert.strictEqual(choiceOf(build(LENT_WEEKDAY, { form: 2 }, WEEKDAY), "litany"), undefined);
  // 성지주일은 개회예식을 싣지 않아 칩도 없다. 주소에 남은 대연도의 값으로 교회와 세상을 위한 기도를 빼지 않는다
  for (const picks of [{}, { litany: 2 }]) {
    const palm = build(PALM, picks);
    assert.strictEqual(choiceOf(palm, "litany"), undefined);
    assert.ok(sectionTitles(palm).includes(key("교회와 세상을 위한 기도(Prayers of Intercession)")), sectionTitles(palm).join(", "));
  }
});

test("vigil lessons are chips", { skip: SKIP }, () => {
  const blocks = build(VIGIL, {}, VIGIL_READINGS);
  const chip = choiceOf(blocks, "vigil");
  assert.deepStrictEqual([chip.titles, chip.selected, chip.initial], [["1", "2", "3", "4", "5", "6", "7"], 0, 0]);
  assert.strictEqual(chip.labels[0], "1) 천지창조");
  assert.strictEqual(chip.labels.length, 7);
  const four = build(VIGIL, { vigil: 4 }, VIGIL_READINGS);
  const at = four.findIndex((b) => b.kind === "section" && b.title === "4) 홍해를 건넘");
  assert.ok(at > 0, sectionTitles(four).join(", "));
  assert.strictEqual(four[at].source, "출애굽기 14:10-31, 15:20-21");
  assert.strictEqual(four[at - 1].param, "vigil");
  assert.strictEqual(four[at + 1].kind, "eulesson");
  assert.strictEqual(four[at + 1].reading.bookId, "exod");
  assert.deepStrictEqual(four[at + 2].lines.slice(0, 2), ["기도합시다.", "살아계신 하느님, 일찍이 택하신 백성들을"]);
  assert.ok(!sectionTitles(four).includes(key("1) 천지창조")));
});

test("vigil chip carries every lesson's chapters", { skip: SKIP }, () => {
  // 화면이 고르지 않은 독서의 장도 미리 받는다(riteSlots가 칩의 `slots`를 읽는다). 고른 독서와 상관없이 일곱 모두다
  for (const vigil of [undefined, 4]) {
    const chip = choiceOf(build(VIGIL, vigil ? { vigil } : {}, VIGIL_READINGS), "vigil");
    assert.deepStrictEqual(chip.slots.map((x) => x.bookId), ["gen", "gen", "gen", "exod", "isa", "ezek", "zeph"]);
    assert.deepStrictEqual(chip.slots[1].refs.map((r) => r.chapter), [7, 8, 9]);
    assert.strictEqual(chip.slots[3].label, "출애굽기 14:10-31, 15:20-21");
  }
  // 고른 독서의 본문 칸은 칩의 그 칸과 같다
  const four = build(VIGIL, { vigil: 4 }, VIGIL_READINGS);
  assert.deepStrictEqual(four.find((b) => b.kind === "eulesson").reading, choiceOf(four, "vigil").slots[3]);
});

test("psalm gloria omitted from maundy thursday until the vigil", { skip: SKIP }, () => {
  // 120쪽 「이제부터 부활밤 예식 전까지 시편 끝에 하는 송영은 생략한다」
  for (const form of [1, 2]) {
    for (const [d, readings] of [[MAUNDY, SUNDAY], [GOOD_FRIDAY, SUNDAY]]) {
      const psalms = build(d, { form }, readings).filter((b) => b.kind === "eupsalm");
      assert.ok(psalms.length > 0, d.observanceId);
      assert.ok(psalms.every((b) => b.gloria === false), `${d.observanceId} ${form}형식`);
    }
    for (const [d, readings] of [[VIGIL, VIGIL_READINGS], [PALM, SUNDAY], [LENT_WEEKDAY, WEEKDAY]]) {
      const psalms = build(d, { form }, readings).filter((b) => b.kind === "eupsalm");
      assert.ok(psalms.length > 0, d.observanceId);
      assert.ok(psalms.every((b) => !("gloria" in b)), `${d.observanceId} ${form}형식`);
    }
  }
  // 성 목요일 제대보 걷음의 시편 22편과 성 금요일의 책망가는 송영이 인쇄되지 않았다(지울 것이 없다)
  for (const d of [MAUNDY, GOOD_FRIDAY]) {
    const verses = build(d).filter((b) => b.kind === "verses").flatMap((b) => b.verses.flatMap((v) => v.lines));
    assert.ok(verses.length > 0 && !verses.some((x) => x.startsWith("영광이 성부와")), d.observanceId);
  }
});

test("vigil lesson refs cover the printed sources", { skip: SKIP }, () => {
  const books = new Map(JSON.parse(fs.readFileSync(path.join(ROOT, "data", "books.json"), "utf8")).map((b) => [b.name_ko, b.id]));
  const lastVerse = (bookId, chapter) => {
    const ch = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "bible", `${bookId}-${chapter}.json`), "utf8"));
    return Math.max(...ch.verses.map((v) => v.number));
  };
  /** 인쇄된 출처(「창세기 1:1-2:4상」, 「창세기 7:1-5, 11-18; 8:6-18」)가 덮는 절 — 「상」, 「하」는 그 절의 반이다 */
  const printed = (source) => {
    const m = /^(\S+) (.+)$/.exec(source);
    const bookId = books.get(m[1]);
    const out = new Set();
    let chapter = 0;
    const point = (s) => {
      const p = /^(?:(\d+):)?(\d+)(상|하)?$/.exec(s.trim());
      if (p[1]) chapter = Number(p[1]);
      return { chapter, verse: Number(p[2]), half: p[3] === "상" ? "a" : p[3] === "하" ? "b" : "" };
    };
    for (const seg of m[2].split(/[;,]/)) {
      const [a, b] = seg.split("-");
      const from = point(a);
      const to = b ? point(b) : from;
      for (let c = from.chapter; c <= to.chapter; c++) {
        const first = c === from.chapter ? from.verse : 1;
        const last = c === to.chapter ? to.verse : lastVerse(bookId, c);
        for (let v = first; v <= last; v++) {
          const half = c === from.chapter && v === from.verse ? from.half : c === to.chapter && v === to.verse ? to.half : "";
          out.add(`${c}:${v}${half}`);
        }
      }
    }
    return { bookId, verses: [...out].sort() };
  };
  const covered = (reading) => {
    const out = [];
    for (const r of reading.refs) {
      for (const seg of r.verseSpec.split(",")) {
        const p = /^(\d+)(?:-(\d+))?([ab])?$/.exec(seg);
        for (let v = Number(p[1]); v <= Number(p[2] || p[1]); v++) out.push(`${r.chapter}:${v}${p[3] || ""}`);
      }
    }
    return out.sort();
  };
  const lessons = doc().special.find((r) => r.id === "easter-vigil").parts.flatMap((p) => p.sections.flatMap((s) => s.items))
    .filter((it) => it.type === "lesson");
  assert.strictEqual(lessons.length, 7);
  for (const lesson of lessons) {
    const blocks = build(VIGIL, { vigil: lesson.n }, VIGIL_READINGS);
    const reading = blocks.find((b) => b.kind === "eulesson").reading;
    const want = printed(lesson.source);
    assert.deepStrictEqual([reading.bookId, covered(reading)], [want.bookId, want.verses], lesson.source);
    assert.strictEqual(reading.label, lesson.source);
  }
});

test("palm gospel refs match the printed refs", { skip: SKIP }, () => {
  // 앱의 표(`PALM_GOSPEL_REFS`)가 성지 축복 예식에 인쇄된 해마다의 장절(117-118쪽 「마태 21:1-11」 등)과 같다
  const short = new Map(JSON.parse(fs.readFileSync(path.join(ROOT, "data", "books.json"), "utf8")).map((b) => [b.short_name_ko, b.id]));
  const palm = doc().special.find((r) => r.id === "palm-sunday");
  const section = palm.parts.flatMap((p) => p.sections).find((s) => key(s.title) === "복음");
  const printed = [];
  section.items.forEach((it, k) => {
    const label = it.type === "rubric" ? it.text || (it.lines || []).join(" ") : "";
    if (!["가해", "나해", "다해"].includes(label)) return;
    const next = section.items[k + 1];
    const m = /^(\S+) (\d+):(\S+)$/.exec(next.lines[0]);
    printed.push({ slot: "gospel", label: next.lines[0], bookId: short.get(m[1]), refs: [{ chapter: Number(m[2]), verseSpec: m[3] }] });
  });
  assert.strictEqual(printed.length, 3);
  const table = vm.runInContext("PALM_GOSPEL_REFS", ctx);
  assert.deepStrictEqual(plain(table), printed);
  // 해의 차례(가, 나, 다)는 주일 주기 A, B, C다. 2027-03-21은 나해
  assert.strictEqual(ctx.sundayCycle("2027-03-21"), "B");
});

test("form 2 fills the proper preface of a form 1 prayer", { skip: SKIP }, () => {
  const advent = build(dayOf("2026-11-29"), { form: 2, ep: 1 });
  const prayer = untilPart(advent, "성찬기도 Eucharistic Prayer");
  const at = prayer.findIndex((b) => b.kind === "rubric" && b.text === "여기에서 절기에 따른 특송을 드립니다.");
  assert.ok(at >= 0);
  assert.strictEqual(prayer[at + 1].kind, "line", "특송 자리가 비었다");
  // 연중 주일은 감사서문 특송 칩도
  assert.ok(choiceOf(build(dayOf("2027-07-11"), { form: 2, ep: 2 }), "preface"));
  assert.strictEqual(choiceOf(build(dayOf("2027-07-11"), { form: 2 }), "preface"), undefined);
});

test("passion gospel omits the ordinary greeting and responses", { skip: SKIP }, () => {
  const PASSION = "우리 주 예수 그리스도의 수난복음입니다.";
  // 성지주일 119쪽: 일반 예식문의 복음서 소제목
  for (const form of [1, 2]) {
    for (const d of [PALM, PALM_A]) {
      const gospel = sectionBlocks(build(d, { form }), "복음서");
      assert.deepStrictEqual(gospel.slice(0, 2).map((b) => b.kind), ["line", "eureading"], `${form}형식 ${d.date}`);
      assert.deepStrictEqual([gospel[0].role, gospel[0].mark, gospel[0].lines], ["celebrant", "†", [PASSION]]);
      assert.deepStrictEqual(texts(gospel), [PASSION], `${form}형식: 인사, 알리는 말, 응답이 남았다`);
      assert.ok(!rubrics(gospel).includes("복음 낭독 후 다음과 같이 말합니다."));
    }
  }
  // 1형식의 복음 뒤 묵상 안내는 남는다
  assert.deepStrictEqual(rubrics(sectionBlocks(build(PALM), "복음서")), ["모두 앉고 복음 말씀을 잠시 묵상합니다."]);
  // 다른 주일의 복음서는 그대로
  assert.ok(texts(sectionBlocks(build(dayOf("2027-03-14"), {}), "복음서")).includes("주님께서 여러분과 함께"));
  // 성 금요일 125쪽: 성서독서 표 자리의 복음(두 형식 모두 같은 예식)
  for (const form of [1, 2]) {
    const lessons = untilSection(build(GOOD_FRIDAY, { form }), "성서독서", "장엄기도");
    const at = lessons.findIndex((b) => b.kind === "eureading" && b.slot === "gospel");
    assert.deepStrictEqual([lessons[at - 1].kind, lessons[at - 1].lines], ["line", [PASSION]]);
    assert.ok(!texts(lessons).some((x) => x.startsWith("주님의 복음입니다") || x.startsWith("주님께서 여러분과 함께") || x.includes("전한 거룩한 복음")));
  }
});

test("memorial acclamation gaps on the real rite", { skip: SKIP }, () => {
  // 앞 단락과 띄우고 † 줄과 ⦿ 응답은 붙인다(사용자 결정 2026-12-16). 데이터는 259쪽의 빈 줄대로 ⦿ 앞에 blank_before가 있다
  const line = (blocks, start) => blocks.find((b) => b.kind === "line" && b.lines[0].startsWith(start));
  for (const picks of [{}, { form: 2, ep: 1 }]) {
    const blocks = build(dayOf("2026-09-01"), picks, WEEKDAY);
    assert.strictEqual(line(blocks, "우리는 신앙의 신비를 선포합니다").gap, true, JSON.stringify(picks));
    assert.strictEqual(line(blocks, "그리스도는 죽으셨고").gap, false, JSON.stringify(picks));
    assert.strictEqual(line(blocks, "그러므로 우리는 예수 그리스도의 수난과 죽으심").gap, true, "응답 뒤는 그대로 띄운다");
  }
  for (const acclamation of [1, 2]) {
    const blocks = build(dayOf("2026-09-01"), { ep: 3, acclamation }, WEEKDAY);
    const at = blocks.findIndex((b) => b.kind === "choice" && b.param === "acclamation");
    const lines = blocks.slice(at + 1).filter((b, k, all) => b.kind === "line" && all.slice(0, k).every((x) => x.kind === "line"));
    assert.ok(lines.length >= 1);
    assert.strictEqual(lines[0].gap, false, `acclamation ${acclamation}`);
    if (acclamation === 1) assert.strictEqual(lines[1].gap, false);
  }
});

// ── 「절기에 맞는 다른 …」 시트(ADR-086 §9) — 실제 데이터 ─────────────

const SHEET_PARTS = ["exhortation", "peace", "offertory", "preface", "postcommunion", "blessing"];
/** 특정문 하나를 맨 위(「이 날의 특정문」)에 둔 시트 */
const sheetOf = (part, id) => plain(ctx.eucharistPropersSheet(doc(), part, [{ id, label: "이 날의 특정문" }]));

test("propers sheet: every set builds a sheet for each of the six parts", { skip: SKIP }, () => {
  const sets = doc().propers.sets;
  const season = sets.filter((s) => s.group === "season").map((s) => s.id);
  assert.strictEqual(sets.length, 24);
  assert.deepStrictEqual(season, ["advent", "christmas", "epiphany", "lent-early", "lent-late", "maundy-thursday", "easter", "ascension",
    "pentecost", "trinity", "corpus-christi", "all-saints", "ordinary"]);
  const table = vm.runInContext("EUCHARIST_RUBRIC_TEXT", ctx);
  const shown = new Set([...table.values()].filter((v) => v !== null));
  const hasText = (s, part) => !!s.parts[part] && !!((s.parts[part].items || []).length || (s.parts[part].options || []).length);
  for (const part of SHEET_PARTS) {
    const want = sets.filter((s) => hasText(s, part)).map((s) => s.id);
    // 맨 위는 절기 특정문만이 아니라 축일의 것(성인축일, 성당축성일 …)도 된다
    for (const top of sets.map((s) => s.id)) {
      const sheet = sheetOf(part, top);
      const all = [...sheet.days, ...sheet.groups.flatMap((g) => g.entries)];
      assert.deepStrictEqual(sheet.days.map((e) => e.id), want.includes(top) ? [top] : [], `${part} ${top}`);
      // 맨 위와 두 묶음에 그 부분의 글이 있는 특정문이 하나씩, 묶음 안은 기도서의 차례다
      assert.deepStrictEqual(all.map((e) => e.id).sort(), [...want].sort(), `${part} ${top}`);
      for (const g of sheet.groups) {
        const order = g.entries.map((e) => sets.findIndex((s) => s.id === e.id));
        assert.deepStrictEqual(order, [...order].sort((a, b) => a - b), `${part} ${top} ${g.name}`);
      }
      for (const e of all) {
        assert.ok(e.title && e.blocks.some((b) => b.kind === "line"), `${part} ${e.id}`);
        // 시트에 싣는 안내는 모두 경어체 표에 있다
        for (const b of e.blocks) if (b.kind === "rubric") assert.ok(shown.has(b.text), `${part} ${e.id}: ${b.text}`);
      }
    }
  }
  // 성찬제정일의 평화의 인사 서문과 축복문은 안내뿐이라 빠진다
  for (const part of ["peace", "blessing"]) {
    const sheet = sheetOf(part, "advent");
    assert.ok(!sheet.groups[0].entries.some((e) => e.id === "maundy-thursday"), part);
  }
  // 선택지가 여럿인 부분의 개수(연중 권고문 3, 평화의 인사 서문 7, 예물기도 5, 감사서문 특송 3, 영성체후기도 10, 축복문 6, 성체일 영성체후기도 2)
  const count = (part, id) => {
    const sheet = sheetOf(part, "advent");
    return sheet.groups.flatMap((g) => g.entries).find((e) => e.id === id).count;
  };
  const ordinary = { exhortation: 3, peace: 7, offertory: 5, preface: 3, postcommunion: 10, blessing: 6 };
  for (const [part, n] of Object.entries(ordinary)) assert.strictEqual(count(part, "ordinary"), n, part);
  assert.strictEqual(count("postcommunion", "corpus-christi"), 2);
  assert.strictEqual(count("postcommunion", "christmas"), null);
  // 연중 영성체후기도는 번호와 이름, 권고문은 번호만
  const post = sheetOf("postcommunion", "ordinary").days[0];
  assert.strictEqual(post.blocks.filter((b) => b.kind === "title")[0].text, "1) 영적 전투");
  const exhort = sheetOf("exhortation", "ordinary").days[0];
  assert.deepStrictEqual(exhort.blocks.filter((b) => b.kind === "title").map((b) => b.text), ["1)", "2)", "3)"]);
});

test("propers links: the six rubrics on the real rite carry the phrase", { skip: SKIP }, () => {
  /** 예식문에 보이는 안내에서 찾은 부분과 말 */
  const found = new Map();
  for (const picks of [{}, { ep: 2 }, { ep: 3 }, { ep: 4 }]) {
    for (const b of build(dayOf("2027-07-11", "grid:2027-07-11", { sunday: true }), picks)) {
      if (b.kind !== "rubric") continue;
      const link = ctx.eucharistPropersLink(b.text);
      if (link) found.set(link.phrase, link.part);
    }
  }
  assert.deepStrictEqual(Object.fromEntries(found), {
    "다른 절기에 맞는 권고문": "exhortation",
    "절기에 맞는 다른 서문": "peace",
    "절기에 맞는 다른 예물준비기도": "offertory",
    "절기에 따른 특송": "preface",
    "절기에 따른 다른 특송": "preface",
    "절기에 맞는 다른 영성체후기도": "postcommunion",
    "절기에 맞는 다른 축복문": "blessing",
  });
  // 시트를 여는 안내는 1형식의 그 여섯 자리뿐이다(2형식 5양식에는 없다)
  const form2 = build(dayOf("2027-07-11", "grid:2027-07-11", { sunday: true }), { form: 2 }).filter((b) => b.kind === "rubric");
  assert.deepStrictEqual(form2.filter((b) => ctx.eucharistPropersLink(b.text)).map((b) => b.text), []);
});
