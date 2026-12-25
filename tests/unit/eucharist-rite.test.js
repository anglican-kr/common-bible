// ── Unit tests for js/app/eucharist-rite.js — 감사성찬례 예식문의 그날 규칙 ─────────────
// Run with: node --test tests/unit/eucharist-rite.test.js
//
// 손으로 적은 그날(EucharistDay)만 쓴다(공개 CI에는 data/가 없다). 특정문 id가 데이터에 있는지는
// eucharist-rite.data.test.js가 본다. 엔진의 LITURGICAL_CORE 구간을 먼저 잘라 넣어 yearAnchors, seasonOf,
// addDays는 진짜 함수다.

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
// 예식문 조립은 성무일과의 단락 함수(`riteLineBlocks`)를 함께 쓴다
vm.runInContext(extractBlock("OFFICE_RITE", OFFICE), ctx, { filename: "office-engine.js#rite" });
vm.runInContext(extractBlock("EUCHARIST_RITE", SOURCE), ctx, { filename: "eucharist-rite.js#rite" });

const plain = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

/**
 * 그날 하나. 전례일을 적지 않으면 격자 칸(temporal)이다.
 * @param {string} date
 * @param {string} [observanceId]
 * @param {object} [extra]  kind, rank, sanctoralClass
 */
const day = (date, observanceId = `grid:${date}`, extra = {}) => ({
  date, season: ctx.seasonOf(date), sunday: ctx.dayOfWeek(date) === 0, observanceId,
  kind: "temporal", rank: "feria", sanctoralClass: null, ...extra,
});
const feast = (date, id, rank, sanctoralClass = null) => day(date, id, { kind: "sanctoral", rank, sanctoralClass });

test("properSetOf: 전례일 id, 축일, 날짜 구간의 차례로 특정문 하나", () => {
  const rows = [
    [day("2026-11-29"), "advent"],
    [feast("2026-12-25", "d1225-성탄-낮", "principal"), "christmas"],
    [feast("2027-01-06", "d0106-공현대축일", "principal"), "epiphany"],
    [day("2027-01-10"), "epiphany"],   // 주의 세례
    [day("2027-01-11"), "ordinary"],
    [day("2027-02-10"), "lent-early"],   // 재의 수요일
    [day("2027-03-06"), "lent-early"],   // 사순 4주일 전날
    [day("2027-03-07"), "lent-late"],   // 사순 4주일
    [day("2027-03-25", "t-성-목요일"), "maundy-thursday"],
    [day("2027-03-28", "t-부활대축일"), "easter"],
    [day("2027-05-05"), "easter"],   // 승천일 전날
    [day("2027-05-06", "t-승천대축일"), "ascension"],
    [day("2027-05-09"), "ascension"],   // 승천 후 주일
    [day("2027-05-10"), "pentecost"],
    [day("2027-05-16", "t-성령강림대축일"), "pentecost"],
    [day("2027-05-23", "t-성삼위일체대축일"), "trinity"],
    [day("2027-05-27", "t-그리스도의-성체일"), "corpus-christi"],
    [feast("2027-11-01", "d1101-모든-성인의-날", "principal"), "all-saints"],
    [feast("2027-05-14", "d0514-사도-성-마티아", "major_feast", "apostle"), "apostles"],
    [feast("2027-10-18", "d1018-성-루가", "major_feast", "evangelist"), "apostles"],
    [feast("2027-03-19", "d0319-성-요셉", "major_feast"), "saints"],   // 사순절이어도 성인축일
    [feast("2027-09-29", "d0929-성-미카엘과-모든-천사들", "major_feast"), "saints"],
    // 분류가 없는 그 밖의 축일: 내용이 맞는 특별기원 특정문이나 그 절기의 특정문(282쪽, 사용자 결정 2026-12-16)
    [feast("2026-11-02", "d1102-모든-별세자의-날", "minor_feast"), "burial"],
    [feast("2027-02-11", "d0211-병자를-위한-기도일", "minor_feast"), "healing"],   // 사순절이어도
    [feast("2027-01-01", "d0101-세계평화를-위한-기도일", "minor_feast"), "christmas"],
    [feast("2027-09-29", "d0929-대한성공회-설립기념일", "major_feast"), "ordinary"],
    [feast("2027-07-31", "d0731-성-아리마태아-요셉", "minor_feast", "saint"), "saints"],
    [feast("2027-04-05", "d0325-성모수태고지", "major_feast"), "christmas"],   // 옮겨 온 날도 id로
    [feast("2027-05-31", "d0531-성모-방문", "major_feast"), "mary"],
    [feast("2027-08-15", "d0815-성모안식", "major_feast"), "mary"],
    [feast("2027-09-08", "d0908-성모-탄신", "major_feast"), "mary"],
    [feast("2027-12-08", "d1208-성모시태", "minor_feast"), "mary"],
    [day("2027-09-12", "my-dedication", { kind: "sanctoral", rank: "major_feast" }), "dedication"],
    [feast("2027-08-06", "d0806-주의-변모", "major_feast", "lord"), "ordinary"],
    [feast("2027-03-01", "d0301-삼일절", "major_feast", "national"), "lent-early"],
    [feast("2027-12-07", "d1207-암브로스", "commemoration", "pastor"), "advent"],   // 기념일은 날짜 구간
    [day("2027-07-13"), "ordinary"],
    [day("2026-12-24"), "advent"],
    [day("2027-01-05"), "christmas"],   // 1월의 날은 그 해의 공현으로 센다
  ];
  for (const [d, want] of rows) assert.strictEqual(ctx.properSetOf(d), want, `${d.date} ${d.observanceId}`);
});

test("eucharistDefaults: 기원송가, 신경, 부활 파송, 사순절", () => {
  const rows = [
    [day("2026-11-29"), { kyrie: 3, creed: 1, easterDismissal: false, lent: false }],
    [feast("2027-03-19", "d0319-성-요셉", "major_feast"), { kyrie: 1, creed: 2, easterDismissal: false, lent: true }],
    [day("2027-04-04"), { kyrie: 4, creed: 1, easterDismissal: true, lent: false }],
    [day("2027-07-13"), { kyrie: 2, creed: 2, easterDismissal: false, lent: false }],
    [feast("2027-01-06", "d0106-공현대축일", "principal"), { kyrie: 4, creed: 1, easterDismissal: false, lent: false }],
    [feast("2027-11-01", "d1101-모든-성인의-날", "principal"), { kyrie: 4, creed: 1, easterDismissal: false, lent: false }],
    [day("2027-05-23", "t-성삼위일체대축일", { sunday: true }), { kyrie: 4, creed: 1, easterDismissal: false, lent: false }],
  ];
  for (const [d, want] of rows) assert.deepStrictEqual(plain(ctx.eucharistDefaults(d)), want, `${d.date} ${d.observanceId}`);
});

test("riteAvailable false only on holy saturday", () => {
  assert.strictEqual(ctx.riteAvailable(day("2027-03-27", "t-성-토요일")), false);
  assert.strictEqual(ctx.riteAvailable(day("2027-03-26", "t-성-금요일")), true);
  assert.strictEqual(ctx.riteAvailable(day("2027-03-27", "t-부활밤")), true);
  assert.strictEqual(ctx.riteAvailable(day("2027-03-25", "t-성-목요일")), true);
  assert.strictEqual(ctx.riteAvailable(day("2027-07-13")), true);
});

test("EUCHARIST_PRINCIPAL: 대축일 id", () => {
  const ids = [...vm.runInContext("EUCHARIST_PRINCIPAL", ctx)].sort();
  assert.deepStrictEqual(ids, [
    "d0106-공현대축일", "d1101-모든-성인의-날", "d1225-성탄-낮", "d1225-성탄-밤", "d1225-성탄-새벽",
    "t-부활대축일", "t-성령강림대축일", "t-성삼위일체대축일", "t-승천대축일",
  ].sort());
});

// ── 예식문 조립(buildEucharistRite) — 합성 문서 ─────────────
// 실제 데이터(lectionary/eucharist-rite.json)의 모양을 줄여 옮긴 문서다. 글은 실제 데이터의 첫 줄을 쓴다. 실제 데이터로 보는 것은
// eucharist-rite.data.test.js에 있다.

const t = (lines, extra = {}) => ({ type: "text", lines: [].concat(lines), ...extra });
const r = (text, extra = {}) => ({ type: "rubric", lines: [text], text, ...extra });
const slot = (name) => ({ type: "slot", name });
const C = { role: "celebrant", mark: "†" };
const L = { role: "leader", mark: "○" };
const P = { role: "people", mark: "⦿" };
const SANCTUS = { type: "heading", title: "거룩하시다 Sanctus" };
const SANCTUS_TEXT = t("거룩하시다. 거룩하시다. 거룩하시도다. 만군의 주 하느님,", P);
const PREFACE_RUBRIC = r("여기에서 절기에 따른 특송을 드린다.");
const ACCLAMATION_RUBRIC = r("기념환호송 1양식, 2양식 중 선택하여 사용할 수 있다.");

const FORM1 = {
  id: "form-1", title: "감사성찬례 1형식", intro: [], parts: [
    { title: "개회예식", sections: [
      { title: "입당", items: [r("집전자와 예식 진행자들이 입당할 때 성가를 부를 수 있다.")] },
      { title: "죄의 고백", items: [
        r("집전자는 아래의 권고문이나 다른 절기에 맞는 권고문을 선택한다. 경우에 따라 십계명으로 대신하거나 생략할 수 있다."),
        t(["형제자매 여러분,", "우리는 이 거룩한 성찬례를 합당하게 드리기 위하여"], { ...C, replace: "exhortation" }),
        r("잠시 묵상한다."),
        t("자비하신 하느님,", P),
      ] },
      { title: "기원송가", items: [
        r("집전자는 전례 의향에 따라 다음의 기원송가 중 하나를 사용할 수 있다."),
        { type: "group", group: "kyrie", options: [
          { title: "기리에 Kyrie Eleison", items: [t("주여, 우리를 불쌍히 여기소서. (기리에 엘레이손)", L)] },
          { title: "거룩하신 하느님 Trisagion", items: [t("거룩하신 하느님,", L)] },
          { title: "우리에게 오시어", items: [t("주여, 우리에게 오시어 주님의 은혜로 이끌어주소서.", L)] },
          { title: "영광송 Gloria in excelsis", items: [t("하늘 높은 곳에는 하느님께 영광,", L)] },
        ] },
      ] },
    ] },
    { title: "말씀의 전례", sections: [
      { title: "오늘의 본기도", items: [
        t("기도합시다.", C), r("이제 본기도를 드린다."), slot("collect"),
      ] },
      { title: "1 독서", items: [
        t("1독서는 (   )의 말씀입니다.", L), slot("first"), r("독서 후 다음과 같이 말한다."),
        t("주님의 말씀입니다", L), t("하느님께 감사합니다.", P), r("독서 후에 성가나 시편을 할 수 있다.", { replace: "psalm" }),
      ] },
      { title: "2독서", items: [
        t("2독서는 (   )의 말씀입니다.", L), slot("second"), r("독서 후 다음과 같이 말한다."),
        t("주님의 말씀입니다", L), t("하느님께 감사합니다.", P), r("독서 후에 성가나 시편을 할 수 있다."),
      ] },
      { title: "복음환호송", items: [r("복음 전에 복음환호송을 할 수 있다."), slot("gospel_acclamation")] },
      { title: "복음서", items: [
        t("성 (   )이/가 전한 거룩한 복음입니다.", C), t("주님께 영광을 드립니다.", P), slot("gospel"),
      ] },
      { title: "설교", items: [] },
      { title: "신앙고백", items: [
        r("니케아신경이나 사도신경 중에서 하나를 할 수 있다."),
        { type: "group", group: "creed", options: [
          { title: "니케아신경 Nicene Creed", items: [t("우리의 신앙을 고백합시다", C)] },
          { title: "사도신경 Apostles' Creed", items: [t("우리의 신앙을 고백합시다.", C)] },
        ] },
      ] },
      { title: "교회와 세상을 위한 기도 Prayers of Intercession", items: [
        { type: "group", group: "intercession", options: [
          { title: "1양식", items: [t("교회를 위하여 기도합시다.", L)] },
          { title: "2양식", items: [t("영광의 하느님,", L)] },
          { title: "3양식", items: [t("자비하신 하느님,", L)] },
        ] },
      ] },
    ] },
    { title: "성찬의 전례", sections: [
      { title: "평화의 인사", items: [
        r("집전자는 아래의 인사 서문이나 절기에 맞는 다른 서문을 선택할 수 있다."),
        t("우리는 다 함께 그리스도의 몸을 이루고 있으며", { ...C, replace: "peace" }),
        t("주님의 평화가 여러분과 함께", { ...C, blank_before: true }),
      ] },
      { title: "봉헌 준비", items: [
        r("성가를 부르며 봉헌준비를 한다."),
        t(["기도합시다.", "모든 것은 하느님께서 주신 것이기에"], { ...C, replace: "offertory" }),
        t("아멘.", P),
      ] },
      { title: "성찬기도 Eucharistic Prayer", items: [
        { type: "group", group: "prayer", options: [
          { title: "성찬기도 1양식", items: [
            t("주님께서 여러분과 함께", C), PREFACE_RUBRIC, slot("preface"), SANCTUS, SANCTUS_TEXT,
            t("우리는 신앙의 신비를 선포합니다.", { ...C, acclamation: 1 }),
            t("그리스도는 죽으셨고,", { ...P, acclamation: 1, blank_before: true }),
            r("269쪽 주의 기도로 계속한다."),
          ] },
          { title: "성찬기도 2양식", items: [
            t("주님께서 여러분과 함께", C), PREFACE_RUBRIC, slot("preface"), SANCTUS, SANCTUS_TEXT,
            t("그리스도의 죽음으로 죽음은 사라졌고,", { ...P, acclamation: 2, blank_before: true }),
          ] },
          { title: "성찬기도 3양식", items: [
            t("주님께서 여러분과 함께", C), PREFACE_RUBRIC, slot("preface"), SANCTUS, SANCTUS_TEXT,
            ACCLAMATION_RUBRIC, slot("acclamation"), t("주여, 피 흘림 없이", C),
          ] },
          { title: "성찬기도 4양식", items: [
            t("주님께서 여러분과 함께", C), r("아래의 감사서문 특송을 대신하여 절기에 따른 다른 특송을 사용할 수 있다."),
            t("주님은 태초부터"), SANCTUS, SANCTUS_TEXT, ACCLAMATION_RUBRIC, slot("acclamation"),
          ] },
        ] },
      ] },
      { title: "영성체후 기도", items: [
        t("기도합시다.", C), r("집전자는 아래의 기도나 절기에 맞는 다른 영성체후기도를 선택한다."),
        t("전능하신 하느님, 주님께서는 그리스도의 성체와 보혈을", { replace: "postcommunion" }), t("아멘", P),
      ] },
    ] },
    { title: "파송예식", sections: [
      { title: "축복기도", items: [
        r("집전자는 절기에 맞는 다른 축복문을 선택할 수 있다."),
        t("하느님의 무한하신 평화가 교우들과 함께 하시어,", { ...C, replace: "blessing" }), t("아멘", P),
      ] },
      { title: "파 송 Dismissal", items: [
        r("집전자는 다음 가운데 하나로 파송 선언을 한다."),
        { type: "option", n: 1, when: "not-easter", items: [t("나가서 주님의 복음을 전합시다.", C)] },
        { type: "option", n: 2, when: "not-easter", items: [t("나가서 주님의 평화를 이룹시다.", { role: "celebrant" })] },
        t("그리스도의 이름으로. 아멘", { ...P, when: "not-easter", blank_before: true }),
        r("부활절부터 성령강림주일까지는"),
        t("나가서 주님의 부활을 전합시다. 알렐루야, 알렐루야.", { ...C, when: "easter" }),
        t("그리스도의 이름으로. 알렐루야, 알렐루야.", { ...P, when: "easter" }),
        r("파송성가를 할 수 있다."),
      ] },
    ] },
  ],
};

const FORM2 = {
  id: "form-2", title: "감사성찬례 2형식",
  intro: [r("집전자와 예식 진행자들이 입당할 때에 입당성가를 할 수 있다. 기원송가, 신경, 거룩하시다를 필요한 곳에서 사용할 수 있다.")],
  parts: [
    { title: "개회예식", sections: [
      { title: "입당", items: [] },
      { title: "죄의 고백", items: [t("형제자매 여러분, 우리는 이 거룩한 성찬례를", C), t("아멘", P), slot("kyrie")] },
    ] },
    { title: "말씀의 전례", sections: [
      { title: "오늘의 본기도", items: [t("기도합시다.", C), r("이제 본기도를 드린다."), slot("collect")] },
      { title: "독서", items: [
        r("구약성서와 서신서 가운데 하나 또는 둘 다 읽을 수 있다."), t("1(2)독서는 (   )의 말씀입니다.", L), slot("readings"),
        r("독서 후 다음과 같이 말한다."), t("주님의 말씀입니다", L), t("하느님께 감사합니다.", P),
      ] },
      { title: "복음서", items: [t("성 (   )이/가 전한 거룩한 복음입니다.", C), t("주님께 영광을 드립니다.", P), slot("gospel")] },
      { title: "설교", items: [slot("creed")] },
      { title: "교회와 세상을 위한 기도 Prayers of Intercession", items: [
        r("그날의 상황에 맞는 다른 기도문을 사용할 수 있다."),
        { type: "group", group: "intercession", options: [{ title: "4양식", items: [t("교회와 세상을 위하여 기도합시다.", C)] }] },
      ] },
    ] },
    { title: "성찬의 전례", sections: [
      { title: "평화의 인사", items: [t("그리스도는 우리의 평화이시니,", C)] },
      { title: "성찬기도 Eucharistic Prayer", items: [
        r("다음의 성찬기도 대신 1형식의 다른 성찬기도를 사용할 수 있다."),
        { type: "group", group: "prayer", options: [{ title: "성찬기도 5양식", items: [
          t("주님께서 여러분과 함께", C), t("전능하신 하느님, 지극한 사랑으로 이 세상을 창조하시고,", { ...C, blank_before: true }),
          slot("sanctus"), t("이제 우리가 감사함으로 드리는 이 빵과 포도주를", { blank_before: true }),
        ] }] },
      ] },
    ] },
    { title: "파송예식", sections: [{ title: "파송", items: [t("나가서 주님의 복음을 전합시다.", C), r("파송성가를 할 수 있다.")] }] },
  ],
};

/** 한 부분이 글 하나인 특정문. 글은 「<특정문> <부분>」이다. */
const PART_IDS = ["exhortation", "gospel_acclamation", "peace", "offertory", "preface", "postcommunion", "blessing"];
const PART_TITLES = ["죄의 고백 권고문", "복음환호송", "평화의 인사 서문", "예물기도", "감사서문 특송", "영성체후기도", "축복문"];
const simpleSet = (id, overrides = {}) => ({
  id, title: id, group: "season", rubrics: [],
  parts: Object.fromEntries(PART_IDS.map((p, k) => [p, overrides[p] || { title: PART_TITLES[k], items: [t(`${id} ${p}`)] }])),
});
const alleluia = (verse) => ({ title: "복음환호송", items: [t(["알렐루야, 알렐루야.", verse]), t("알렐루야, 알렐루야.", P)] });
const ORDINARY_COUNTS = { exhortation: 3, gospel_acclamation: 5, peace: 7, offertory: 5, preface: 3, postcommunion: 10, blessing: 6 };
const POSTCOMM_LABELS = ["영적 전투", "교회", "정결한 마음", "천상의 잔치", "구원", "선한 행실", "성령의 은혜", "하느님의 보호를 구하며", "헌신예배", "사랑과 일치를 위하여"];

const DOC = {
  rites: [FORM1, FORM2],
  propers: { intro: [], sets: [
    simpleSet("advent", {
      exhortation: { title: "죄의 고백 권고문", items: [t(["주님께서 오시면 어둠 속에 감추어진 것을 밝혀내시고,", "사람의 마음속 생각을 드러내실 것입니다."])] },
      gospel_acclamation: alleluia("주님의 길을 예비하고 그의 길을 곧게 하라."),
      offertory: { title: "예물기도", items: [t("주여, 권능과 영광과 경이로움과 위엄이 주님의 것이며,")] },
    }),
    simpleSet("lent-early", {
      gospel_acclamation: { title: "복음환호송", items: [t(["그리스도여, 찬미와 영광 받으소서.", "주님은 높으신 임금님,"]), t("그리스도여, 찬미와 영광 받으소서.", P)] },
    }),
    simpleSet("lent-late"),
    simpleSet("maundy-thursday", {
      peace: { title: "평화의 인사 서문", rubrics: [r("성찬제정일 전례에서는 평화의 인사를 생략한다.")] },
      blessing: { title: "축복문", rubrics: [r("성찬제정일 전례에서는 축복기도가 없다.")] },
    }),
    simpleSet("easter", { gospel_acclamation: alleluia("나는 처음과 마지막이고") }),
    simpleSet("christmas", { gospel_acclamation: alleluia("말씀이 육신이 되어") }),
    simpleSet("corpus-christi", {
      postcommunion: { title: "영성체후기도", options: [{ n: 1, items: [t("전능하신 하느님,")] }, { n: 2, items: [t("자비하신 하느님,")] }] },
    }),
    {
      id: "ordinary", title: "연중주일", group: "season", rubrics: [r("그날 감사성찬례 의향에 맞는 특정문을 선택할 수 있다.")],
      parts: Object.fromEntries(PART_IDS.map((p, k) => [p, {
        title: PART_TITLES[k],
        options: Array.from({ length: ORDINARY_COUNTS[p] }, (_, i) => ({
          n: i + 1, ...(p === "postcommunion" ? { label: POSTCOMM_LABELS[i] } : {}),
          items: p === "gospel_acclamation" ? [t(["알렐루야, 알렐루야.", `연중 ${i + 1}`]), t("알렐루야, 알렐루야.", P)] : [t(`ordinary ${p} ${i + 1}`)],
        })),
      }])),
    },
    simpleSet("saints", {
      gospel_acclamation: {
        title: "복음환호송", lent_response: "그리스도여, 찬미와 영광 받으소서.",
        items: [
          t(["알렐루야, 알렐루야. (또는 그리스도여, 찬미와 영광 받으소서.)", "이제 나는 너희를 친구라고 부르겠으니"]),
          t("알렐루야, 알렐루야. (또는 그리스도여, 찬미와 영광 받으소서)", P),
        ],
      },
    }),
  ] },
  decalogue: { title: "십계명", items: [
    r("십계명은 사순절이나 참회의 절기에 죄의 고백을 대신하여 할 수 있다."),
    t("우리 주 예수 그리스도께서 다음과 같이 말씀하셨습니다.", C),
    t("1. 나는 너희 하느님이니", { n: 1, blank_before: true }), t("아멘", P),
  ] },
};

const slotOf = (s, bookId) => ({ slot: s, bookId, refs: [{ chapter: 1, verseSpec: "1-5" }], label: `${bookId} 1:1-5` });
/** 2독서가 있는 날(주일)의 독서 */
const SUNDAY = { first: slotOf("first", "isa"), psalm: slotOf("psalm", "ps"), second: slotOf("second", "rom"), gospel: slotOf("gospel", "matt") };
/** 2독서가 없는 날(주간)의 독서 */
const WEEKDAY = { first: slotOf("first", "isa"), psalm: slotOf("psalm", "ps"), gospel: slotOf("gospel", "john") };

const build = (d, picks = {}, readings = SUNDAY, doc = DOC) => plain(ctx.buildEucharistRite(doc, d, readings, picks));
const choices = (blocks) => blocks.filter((b) => b.kind === "choice");
const choiceOf = (blocks, param) => blocks.find((b) => b.kind === "choice" && b.param === param);
const sections = (blocks) => blocks.filter((b) => b.kind === "section").map((b) => b.title);
const texts = (blocks) => blocks.filter((b) => b.kind === "line").flatMap((b) => b.lines);
const rubrics = (blocks) => blocks.filter((b) => b.kind === "rubric").map((b) => b.text);
/** 소제목 하나의 블록(다음 소제목이나 부 앞까지) */
const sectionBlocks = (blocks, title) => {
  const at = blocks.findIndex((b) => b.kind === "section" && b.title === title);
  if (at < 0) return [];
  const end = blocks.findIndex((b, i) => i > at && (b.kind === "section" || b.kind === "part"));
  return blocks.slice(at + 1, end < 0 ? blocks.length : end);
};

/** 소제목 하나부터 그 부의 끝까지(소제목 줄은 빼고) */
const untilPart = (blocks, title) => {
  const at = blocks.findIndex((b) => b.kind === "section" && b.title === title);
  const end = blocks.findIndex((b, i) => i > at && b.kind === "part");
  return blocks.slice(at + 1, end < 0 ? blocks.length : end);
};

const ADVENT1 = day("2026-11-29");
const ORDINARY_SUNDAY = day("2027-07-11");
const ORDINARY_WEEKDAY = day("2027-07-13");

test("form 1 starts with form choice and parts in order", () => {
  const blocks = build(ADVENT1);
  assert.deepStrictEqual(blocks[0], {
    kind: "choice", param: "form", name: "형식", titles: ["1형식", "2형식"], selected: 0, refs: [null, null], initial: 0,
  });
  assert.deepStrictEqual(blocks.filter((b) => b.kind === "part").map((b) => b.title), ["개회예식", "말씀의 전례", "성찬의 전례", "파송예식"]);
  assert.strictEqual(blocks[1].kind, "part");
  // 1형식의 고르는 묶음: 칩의 글자는 인쇄된 제목에서 영어와 「성찬기도」를 뗀 것. 기원송가는 칩이 없다(사용자 결정 2026-12-16)
  assert.strictEqual(choiceOf(blocks, "kyrie"), undefined);
  assert.deepStrictEqual(choiceOf(blocks, "creed").titles, ["니케아신경", "사도신경"]);
  assert.deepStrictEqual(choiceOf(blocks, "intercession").titles, ["1양식", "2양식", "3양식"]);
  assert.deepStrictEqual(choiceOf(blocks, "ep").titles, ["1양식", "2양식", "3양식", "4양식"]);
  // 본기도 자리 앞의 안내는 인쇄된 대로 경어체로 싣는다. 생략하라는 안내가 없다(사용자 결정 2026-12-16)
  assert.deepStrictEqual(sectionBlocks(blocks, "오늘의 본기도").slice(-2), [{ kind: "rubric", text: "이제 본기도를 드립니다." }, { kind: "collect", rubric: null }]);
  assert.ok(!rubrics(blocks).includes("이제 본기도를 드린다."));
  assert.ok(rubrics(blocks).includes("잠시 묵상합니다."));
  // 성찬기도 1양식의 「거룩하시다」 소제목
  assert.ok(sections(blocks).includes("거룩하시다 Sanctus"));
  // 「269쪽 주의 기도로 계속한다」는 화면에서 바로 이어지므로 싣지 않는다
  assert.ok(!rubrics(blocks).some((x) => x.includes("269쪽")));
  // 받은 형식 칩이 2면 2형식
  assert.strictEqual(build(ADVENT1, { form: 2 })[0].selected, 1);
});

test("kyrie is the season's one, titled instead of chips", () => {
  // 칩 없이 그날의 기원송가 하나를 싣고, 칩 자리에 그 제목을 소제목으로 단다(사용자 결정 2026-12-16)
  /** 기원송가 소제목 아래: 안내, 그 기원송가의 소제목, 글 */
  const kyrie = (d, picks = {}) => {
    const bs = untilPart(build(d, picks), "기원송가");
    return { title: bs.find((b) => b.kind === "section")?.title, lines: texts(bs), chips: choices(bs).length, kinds: bs.map((b) => b.kind) };
  };
  assert.deepStrictEqual(kyrie(ADVENT1), {
    title: "우리에게 오시어", lines: ["주여, 우리에게 오시어 주님의 은혜로 이끌어주소서."], chips: 0, kinds: ["rubric", "section", "line"],
  });
  assert.strictEqual(kyrie(day("2027-02-17")).title, "기리에 Kyrie Eleison");   // 사순절
  assert.strictEqual(kyrie(day("2027-04-04")).title, "영광송 Gloria in excelsis");   // 부활절기
  assert.strictEqual(kyrie(ORDINARY_WEEKDAY).title, "거룩하신 하느님 Trisagion");   // 연중
  // 주소의 `kyrie`는 읽지 않는다
  assert.deepStrictEqual(kyrie(ADVENT1, { kyrie: 4 }), kyrie(ADVENT1));
  const blocks = build(ADVENT1);
  // 신경: 주일은 니케아(1), 평일은 사도신경(2)
  assert.strictEqual(choiceOf(blocks, "creed").selected, 0);
  assert.strictEqual(choiceOf(build(ORDINARY_WEEKDAY, {}, WEEKDAY), "creed").selected, 1);
});

test("buildEucharistRite omits second reading on weekdays", () => {
  const weekday = build(ORDINARY_WEEKDAY, {}, WEEKDAY);
  assert.ok(!sections(weekday).includes("2독서"));
  assert.ok(!weekday.some((b) => b.kind === "eureading" && b.slot === "second"));
  assert.ok(!JSON.stringify(weekday).includes("2독서는"));
  // 1독서, 시편, 복음은 있다. 시편이 1독서 자리의 안내 「독서 후에 성가나 시편을 할 수 있다」를 대신한다
  const first = sectionBlocks(weekday, "1 독서");
  assert.deepStrictEqual(first[0], { kind: "eureading", n: 1, slot: "first", announce: "1독서는 (   )의 말씀입니다." });
  assert.deepStrictEqual(first.at(-1), { kind: "eupsalm" });
  assert.ok(!rubrics(first).includes("독서 후에 성가나 시편을 할 수 있습니다."));
  // 주일에는 2독서가 있고 그 뒤의 같은 안내는 싣는다
  const sunday = sectionBlocks(build(ORDINARY_SUNDAY), "2독서");
  assert.deepStrictEqual(sunday[0], { kind: "eureading", n: 2, slot: "second", announce: "2독서는 (   )의 말씀입니다." });
  assert.strictEqual(rubrics(sunday).at(-1), "독서 후에 성가나 시편을 할 수 있습니다.");
  // 복음: 알리는 † 줄에 복음사가를 넣는다(받침으로 조사를 고른다)
  assert.ok(texts(weekday).includes("성 요한이 전한 거룩한 복음입니다."));
  assert.ok(texts(build(ORDINARY_SUNDAY)).includes("성 마태오가 전한 거룩한 복음입니다."));
  assert.deepStrictEqual(weekday.find((b) => b.kind === "eureading" && b.slot === "gospel"),
    { kind: "eureading", n: 0, slot: "gospel", announce: null, evangelist: "요한" });
});

test("form 2 numbers each reading", () => {
  const blocks = build(ORDINARY_SUNDAY, { form: 2 });
  const reading = sectionBlocks(blocks, "독서");
  assert.deepStrictEqual(reading.map((b) => b.kind), [
    "rubric", "eureading", "rubric", "line", "line", "eupsalm", "eureading", "rubric", "line", "line",
  ]);
  assert.strictEqual(reading[0].text, "구약성서와 서신서 가운데 하나 또는 둘 다 읽을 수 있습니다.");
  const lessons = reading.filter((b) => b.kind === "eureading");
  assert.deepStrictEqual(lessons.map((b) => [b.n, b.slot, b.announce]), [
    [1, "first", "1(2)독서는 (   )의 말씀입니다."], [2, "second", "1(2)독서는 (   )의 말씀입니다."],
  ]);
  // 2독서가 없는 날은 1독서와 시편만
  const weekday = sectionBlocks(build(ORDINARY_WEEKDAY, { form: 2 }, WEEKDAY), "독서");
  assert.deepStrictEqual(weekday.map((b) => b.kind), ["rubric", "eureading", "rubric", "line", "line", "eupsalm"]);
  // 2형식에는 특정문이 없다
  assert.ok(!choices(blocks).some((b) => ["exhort", "alleluia", "peace", "offertory", "preface", "postcomm", "blessing", "decalogue"].includes(b.param)));
  assert.ok(!texts(blocks).some((x) => x.startsWith("ordinary ")));
  assert.ok(texts(blocks).includes("성 마태오가 전한 거룩한 복음입니다."));
});

test("form 2 has creed chip only, ep chips 1-5 with 5 first by default", () => {
  const blocks = build(ORDINARY_SUNDAY, { form: 2 });
  // 2형식에는 기원송가와 거룩하시다를 싣지 않는다(칩도 글도, 사용자 결정 2026-12-16). 데이터의 자리(slot)는 남아 있다
  assert.strictEqual(choiceOf(blocks, "kyrie"), undefined);
  assert.strictEqual(choiceOf(blocks, "sanctus"), undefined);
  assert.ok(!sections(blocks).includes("기원송가"));
  assert.ok(!texts(blocks).some((x) => x.startsWith("주여, 우리") || x.startsWith("거룩하신 하느님") || x.startsWith("하늘 높은 곳")));
  assert.ok(!texts(blocks).includes(SANCTUS_TEXT.lines[0]));
  assert.ok(!blocks.some((b) => b.kind === "section" && b.title === "거룩하시다 Sanctus"));
  // 주소에 남은 값도 읽지 않는다
  assert.deepStrictEqual(build(ORDINARY_SUNDAY, { form: 2, kyrie: 1, sanctus: 1 }), blocks);
  // 신앙고백은 그대로 「하지 않음」과 1형식의 두 신경
  const creed = choiceOf(blocks, "creed");
  assert.deepStrictEqual([creed.titles, creed.selected, creed.values], [["하지 않음", "니케아신경", "사도신경"], 0, [0, 1, 2]]);
  assert.deepStrictEqual(sectionBlocks(blocks, "신앙고백").map((b) => b.kind), ["choice"]);
  // 성찬기도 칩은 1양식부터 5양식까지 차례로, 처음 값은 5양식. 주소의 값은 양식 번호(사용자 결정 2026-12-16)
  const ep = choiceOf(blocks, "ep");
  assert.deepStrictEqual([ep.titles, ep.selected, ep.initial, ep.values], [["1양식", "2양식", "3양식", "4양식", "5양식"], 4, 4, [1, 2, 3, 4, 5]]);
  // 277쪽 안내는 화면에서 사용자가 정한 글이다
  const ep5 = untilPart(blocks, "성찬기도 Eucharistic Prayer");
  const outline = (bs) => bs.map((b) => (b.kind === "line" ? b.lines[0] : b.kind === "section" ? b.title : b.kind));
  assert.deepStrictEqual(outline(ep5), [
    "rubric", "choice", "주님께서 여러분과 함께", "전능하신 하느님, 지극한 사랑으로 이 세상을 창조하시고,", "이제 우리가 감사함으로 드리는 이 빵과 포도주를",
  ]);
  assert.strictEqual(ep5[0].text, "감사성찬례 2형식의 성찬기도는 5양식이 기본입니다.");
  // 고르면 1형식에 인쇄된 신경
  assert.deepStrictEqual(texts(sectionBlocks(build(ORDINARY_SUNDAY, { form: 2, creed: 2 }), "신앙고백")), ["우리의 신앙을 고백합시다."]);
  // 성찬기도 1양식(ep=1)이면 1형식의 1양식이 그 자리에 인쇄된 거룩하시다와 함께 실린다
  const ep1 = build(ORDINARY_SUNDAY, { form: 2, ep: 1 });
  assert.strictEqual(choiceOf(ep1, "ep").selected, 0);
  assert.ok(texts(ep1).includes(SANCTUS_TEXT.lines[0]));
  assert.ok(sections(ep1).includes("거룩하시다 Sanctus"));
  assert.ok(!texts(ep1).includes("이제 우리가 감사함으로 드리는 이 빵과 포도주를"));
  // 2형식에서 고른 1형식 1-3양식의 감사서문 특송 자리는 그날의 특송이다(칩은 선택지가 여럿일 때). 다른 특정문은 넣지 않는다
  assert.ok(texts(ep1).includes("ordinary preface 1"));
  assert.strictEqual(choiceOf(ep1, "preface").titles.length, 3);
  assert.ok(!texts(ep1).some((x) => x.startsWith("ordinary peace")));
  assert.ok(!texts(blocks).some((x) => x.startsWith("ordinary preface")), "5양식에는 특송 자리가 없다");
  // 3양식이면 기념환호송 칩
  assert.ok(choiceOf(build(ORDINARY_SUNDAY, { form: 2, ep: 3 }), "acclamation"));
  assert.strictEqual(choiceOf(build(ORDINARY_SUNDAY, { form: 2, ep: 4 }), "ep").selected, 3);
  // 5는 처음 값과 같고, 범위 밖은 처음 값
  assert.strictEqual(choiceOf(build(ORDINARY_SUNDAY, { form: 2, ep: 5 }), "ep").selected, 4);
  assert.strictEqual(choiceOf(build(ORDINARY_SUNDAY, { form: 2, ep: 7 }), "ep").selected, 4);
});

test("printed defaults stay; only the slots take the day's propers", () => {
  // 1형식에 인쇄된 기본 글(권고문, 평화의 인사 서문, 예물기도, 영성체후기도, 축복문)은 늘 보인다. 특정문이 저절로 대신하지 않는다
  // (사용자 결정 2026-12-16, 282쪽 「선택하여 사용한다」). 글이 인쇄되지 않은 자리(복음환호송, 감사서문 특송)만 그날의 특정문으로 채운다
  const blocks = build(ADVENT1);
  const exhort = sectionBlocks(blocks, "죄의 고백").find((b) => b.kind === "line");
  assert.deepStrictEqual([exhort.role, exhort.mark, exhort.lines[0]], ["celebrant", "†", "형제자매 여러분,"]);
  const offertory = sectionBlocks(blocks, "봉헌 준비").find((b) => b.kind === "line");
  assert.deepStrictEqual(offertory.lines, ["기도합시다.", "모든 것은 하느님께서 주신 것이기에"]);
  for (const printed of ["우리는 다 함께 그리스도의 몸을 이루고 있으며", "전능하신 하느님, 주님께서는 그리스도의 성체와 보혈을", "하느님의 무한하신 평화가 교우들과 함께 하시어,"]) {
    assert.ok(texts(blocks).includes(printed), printed);
  }
  for (const p of ["exhortation", "peace", "offertory", "postcommunion", "blessing"]) assert.ok(!texts(blocks).includes(`advent ${p}`), p);
  // 복음환호송과 감사서문 특송은 자리(slot)에 그날의 특정문을 싣는다. 특송의 안내는 남긴다
  assert.deepStrictEqual(texts(sectionBlocks(blocks, "복음환호송")), ["알렐루야, 알렐루야.", "주님의 길을 예비하고 그의 길을 곧게 하라.", "알렐루야, 알렐루야."]);
  const ep = sectionBlocks(blocks, "성찬기도 Eucharistic Prayer");
  assert.ok(rubrics(ep).includes("여기에서 절기에 따른 특송을 드립니다."));
  assert.ok(texts(ep).includes("advent preface"));
  // 4양식은 제 감사서문을 그대로 둔다
  const ep4 = build(ADVENT1, { ep: 4 });
  assert.ok(!texts(ep4).includes("advent preface"));
  assert.ok(texts(ep4).includes("주님은 태초부터"));
  // 기념환호송: 3양식과 4양식의 자리에 칩과 고른 글(1양식의 글은 † 줄과 ⦿ 줄)
  const ep3 = build(ADVENT1, { ep: 3 });
  assert.deepStrictEqual(choiceOf(ep3, "acclamation").titles, ["1양식", "2양식"]);
  const at = ep3.findIndex((b) => b.kind === "choice" && b.param === "acclamation");
  assert.deepStrictEqual(ep3.slice(at + 1, at + 3).map((b) => b.lines[0]), ["우리는 신앙의 신비를 선포합니다.", "그리스도는 죽으셨고,"]);
  const ep3b = build(ADVENT1, { ep: 3, acclamation: 2 });
  const at2 = ep3b.findIndex((b) => b.kind === "choice" && b.param === "acclamation");
  assert.deepStrictEqual(ep3b[at2 + 1].lines, ["그리스도의 죽음으로 죽음은 사라졌고,"]);
  assert.strictEqual(choiceOf(build(ADVENT1), "acclamation"), undefined);
  // 특정문이 데이터에 없으면(합성 문서에 공현 특정문이 없다) 자리만 비고 인쇄된 글은 그대로다
  const epiphany = build(day("2027-01-08"));
  assert.ok(texts(epiphany).includes("형제자매 여러분,"));
  assert.ok(sections(epiphany).includes("평화의 인사"));
});

test("proper chips only on the slots", () => {
  const PROPER = ["exhort", "alleluia", "peace", "offertory", "preface", "postcomm", "blessing"];
  const sunday = build(ORDINARY_SUNDAY);
  // 연중 주일: 칩은 인쇄된 글이 없는 두 자리(복음환호송 5, 감사서문 특송 3)에만 있다
  assert.deepStrictEqual(choices(sunday).filter((b) => PROPER.includes(b.param)).map((b) => [b.param, b.titles.length]), [["alleluia", 5], ["preface", 3]]);
  assert.ok(texts(sunday).includes("전능하신 하느님, 주님께서는 그리스도의 성체와 보혈을"));
  assert.ok(!texts(sunday).some((x) => /^ordinary (exhortation|peace|offertory|postcommunion|blessing)/.test(x)));
  // 칩 바로 뒤에 고른 글. 주소의 다른 특정문 번호(postcomm 등)는 읽지 않는다
  const at = sunday.findIndex((b) => b.kind === "choice" && b.param === "preface");
  assert.deepStrictEqual(sunday[at + 1].lines, ["ordinary preface 1"]);
  assert.ok(texts(build(ORDINARY_SUNDAY, { preface: 3 })).includes("ordinary preface 3"));
  assert.deepStrictEqual(build(ORDINARY_SUNDAY, { postcomm: 3, offertory: 2, exhort: 2, peace: 2, blessing: 2 }), sunday);
  // 4양식이면 감사서문 특송의 자리가 없어 그 칩도 없다
  assert.strictEqual(choiceOf(build(ORDINARY_SUNDAY, { ep: 4 }), "preface"), undefined);
  // 대림절과 그리스도의 성체일(영성체후기도 둘)에는 특정문 칩이 없다
  assert.deepStrictEqual(choices(build(ADVENT1)).filter((b) => PROPER.includes(b.param)), []);
  assert.deepStrictEqual(choices(build(day("2027-05-27", "t-그리스도의-성체일"))).filter((b) => PROPER.includes(b.param)), []);
});

test("lent acclamation response", () => {
  const joseph = feast("2027-03-19", "d0319-성-요셉", "major_feast");
  const lent = texts(sectionBlocks(build(joseph), "복음환호송"));
  assert.deepStrictEqual(lent, ["그리스도여, 찬미와 영광 받으소서.", "이제 나는 너희를 친구라고 부르겠으니", "그리스도여, 찬미와 영광 받으소서."]);
  // 사순절 밖에는 괄호의 「또는」을 뺀다
  const summer = texts(sectionBlocks(build(feast("2027-07-22", "d0722-막달라-마리아", "major_feast", "saint")), "복음환호송"));
  assert.deepStrictEqual(summer, ["알렐루야, 알렐루야.", "이제 나는 너희를 친구라고 부르겠으니", "알렐루야, 알렐루야."]);
  // lent_response가 없는 특정문도 사순절이면 알렐루야를 바꾼다(성모수태고지의 성탄절 특정문)
  const annunciation = texts(sectionBlocks(build(feast("2027-03-25", "d0325-성모수태고지", "major_feast")), "복음환호송"));
  assert.deepStrictEqual(annunciation, ["그리스도여, 찬미와 영광 받으소서.", "말씀이 육신이 되어", "그리스도여, 찬미와 영광 받으소서."]);
});

test("maundy thursday drops peace and blessing", () => {
  // 성찬제정일 특정문의 평화의 인사와 축복기도는 생략을 명시한 안내뿐이다(290, 291쪽). 그 밖의 인쇄된 글은 그대로다
  const blocks = build(day("2027-03-25", "t-성-목요일"));
  assert.ok(!sections(blocks).includes("평화의 인사"));
  assert.ok(!sections(blocks).includes("축복기도"));
  assert.ok(!texts(blocks).includes("주님의 평화가 여러분과 함께"));
  assert.ok(sections(blocks).includes("봉헌 준비"));
  assert.ok(texts(blocks).includes("모든 것은 하느님께서 주신 것이기에"));
  assert.ok(!texts(blocks).includes("maundy-thursday offertory"));
});

test("easter dismissal only in easter season", () => {
  const dismissal = (d) => sectionBlocks(build(d), "파 송 Dismissal");
  const easter = dismissal(day("2027-04-04"));
  assert.deepStrictEqual(texts(easter), ["나가서 주님의 부활을 전합시다. 알렐루야, 알렐루야.", "그리스도의 이름으로. 알렐루야, 알렐루야."]);
  assert.ok(!rubrics(easter).includes("부활절부터 성령강림주일까지는"));
  const ordinary = dismissal(ORDINARY_SUNDAY);
  assert.deepStrictEqual(texts(ordinary), ["나가서 주님의 복음을 전합시다.", "나가서 주님의 평화를 이룹시다.", "그리스도의 이름으로. 아멘"]);
  assert.deepStrictEqual(rubrics(ordinary), ["집전자는 다음 가운데 하나로 파송 선언을 합니다.", "파송성가를 할 수 있습니다."]);
});

test("decalogue choice only in lent", () => {
  const lentDay = day("2027-02-17");
  const blocks = build(lentDay);
  const decalogue = choiceOf(blocks, "decalogue");
  assert.deepStrictEqual([decalogue.titles, decalogue.selected, decalogue.name], [["죄의 고백", "십계명"], 0, "죄의 고백"]);
  // 소제목 바로 아래
  const confession = sectionBlocks(blocks, "죄의 고백");
  assert.strictEqual(confession[0].kind, "choice");
  assert.ok(texts(confession).includes("자비하신 하느님,"));
  // 십계명을 고르면 소제목의 항목이 십계명이다
  // 「여러 가지 연도」가 있으면 셋째 칩 「참회연도」(115쪽)
  const litanyDoc = { ...DOC, litanies: [{ id: "penitential", title: "2. 참회연도", rubrics: [r("사순절이나 참회의 절기에 죄의 고백 대신에 할 수 있다.")],
    items: [t("지극히 거룩하시고 자비로우신 하느님,", C), t("아멘", P)] }] };
  const three = sectionBlocks(build(lentDay, { decalogue: 3 }, SUNDAY, litanyDoc), "죄의 고백");
  assert.deepStrictEqual([three[0].titles, three[0].selected], [["죄의 고백", "십계명", "참회연도"], 2]);
  assert.deepStrictEqual(texts(three), ["지극히 거룩하시고 자비로우신 하느님,", "아멘"]);
  const ten = sectionBlocks(build(lentDay, { decalogue: 2 }), "죄의 고백");
  assert.strictEqual(ten[0].selected, 1);
  assert.deepStrictEqual(texts(ten), ["우리 주 예수 그리스도께서 다음과 같이 말씀하셨습니다.", "1. 나는 너희 하느님이니", "아멘"]);
  assert.deepStrictEqual(rubrics(ten), ["십계명은 사순절이나 참회의 절기에 죄의 고백을 대신하여 할 수 있습니다."]);
  assert.strictEqual(choiceOf(build(ORDINARY_SUNDAY), "decalogue"), undefined);
  assert.strictEqual(choiceOf(build(lentDay, { form: 2 }), "decalogue"), undefined);
});

test("no rite on holy saturday", () => {
  assert.deepStrictEqual(build(day("2027-03-27", "t-성-토요일")), []);
  assert.ok(build(day("2027-03-27", "t-부활밤")).length > 0);
});

test("group initial is clamped like selected", () => {
  // 기원송가가 둘뿐인 문서에서 대림절의 처음 값(3, 우리에게 오시어)은 마지막 칩이다
  const two = structuredClone(DOC);
  const group = two.rites[0].parts[0].sections.find((x) => x.title === "기원송가").items.find((x) => x.type === "group");
  group.options = group.options.slice(0, 2);
  const title = untilPart(build(ADVENT1, {}, SUNDAY, two), "기원송가").find((b) => b.kind === "section").title;
  assert.strictEqual(title, "거룩하신 하느님 Trisagion");
});

test("titles compare without hanja, brackets and spaces", () => {
  // 데이터 저장소가 제목의 한자를 괄호에 넣고 띄어 쓴다(「성지聖枝축복」 → 「성지(聖枝) 축복」). 조립이 소제목을 찾는 열쇠와 칩의 글자는 같다
  for (const [before, after] of [["성지聖枝축복", "성지(聖枝) 축복"], ["세족례洗足禮", "세족례(洗足禮)"], ["영성체후 기도", "영성체후기도"], ["책망가責望歌", "책망가(責望歌)"]]) {
    assert.strictEqual(ctx.eucharistKey(before), ctx.eucharistKey(after), before);
  }
  assert.strictEqual(ctx.eucharistChipTitle("책망가責望歌"), "책망가");
  assert.strictEqual(ctx.eucharistChipTitle("책망가(責望歌)"), "책망가");
  assert.strictEqual(ctx.eucharistChipTitle("십자가 찬가"), "십자가 찬가");
  // 라틴어와 영어 이름도 괄호에 넣는다(데이터 2026-12-16). 칩과 열쇠는 같다
  for (const [before, after, chip] of [["기리에 Kyrie Eleison", "기리에(Kyrie Eleison)", "기리에"], ["파 송 Dismissal", "파송(Dismissal)", "파송"],
    ["사도신경 Apostles' Creed", "사도신경(Apostles' Creed)", "사도신경"], ["거룩하신 하느님 Trisagion", "거룩하신 하느님(Trisagion)", "거룩하신 하느님"]]) {
    assert.strictEqual(ctx.eucharistKey(before), ctx.eucharistKey(after), before);
    assert.strictEqual(ctx.eucharistChipTitle(after), chip, after);
  }
  // 한자가 아닌 괄호는 그대로다
  assert.strictEqual(ctx.eucharistChipTitle("참회연도(1)"), "참회연도(1)");
});

test("memorial acclamation reads as versicle and response", () => {
  // 기념환호송은 계응처럼 보인다. 앞 단락과는 띄우고 † 줄과 ⦿ 응답 사이는 띄우지 않는다. 인쇄된 빈 줄(259쪽 ⦿ 앞)과 일부러 다르다
  // (사용자 결정 2026-12-16). 데이터의 `blank_before`는 인쇄된 대로 두고 화면의 규칙으로 바꾼다
  const gaps = (blocks, from) => {
    const at = blocks.findIndex((b) => b.kind === "line" && b.lines[0] === from);
    return blocks.slice(at, at + 3).map((b) => (b.kind === "line" ? [b.lines[0], b.gap] : [b.kind]));
  };
  // 1양식: † 앞을 띄우고 ⦿ 앞은 붙인다
  const ep1 = build(ORDINARY_SUNDAY);
  assert.deepStrictEqual(gaps(ep1, "우리는 신앙의 신비를 선포합니다.").slice(0, 2),
    [["우리는 신앙의 신비를 선포합니다.", true], ["그리스도는 죽으셨고,", false]]);
  // 2양식: ⦿ 하나이고 앞을 띄운다
  assert.deepStrictEqual(gaps(build(ORDINARY_SUNDAY, { ep: 2 }), "그리스도의 죽음으로 죽음은 사라졌고,").slice(0, 1),
    [["그리스도의 죽음으로 죽음은 사라졌고,", true]]);
  // 3양식의 칩 아래에 넣은 환호송: 칩 바로 뒤라 띄우지 않고, † 뒤의 ⦿도 붙인다
  const ep3 = build(ORDINARY_SUNDAY, { ep: 3 });
  const at = ep3.findIndex((b) => b.kind === "choice" && b.param === "acclamation");
  assert.deepStrictEqual(ep3.slice(at + 1, at + 3).map((b) => [b.lines[0], b.gap]),
    [["우리는 신앙의 신비를 선포합니다.", false], ["그리스도는 죽으셨고,", false]]);
  const ep3b = build(ORDINARY_SUNDAY, { ep: 3, acclamation: 2 });
  const at2 = ep3b.findIndex((b) => b.kind === "choice" && b.param === "acclamation");
  assert.deepStrictEqual([ep3b[at2 + 1].lines[0], ep3b[at2 + 1].gap], ["그리스도의 죽음으로 죽음은 사라졌고,", false]);
  // 2형식에서 고른 1양식도 같다
  assert.deepStrictEqual(gaps(build(ORDINARY_SUNDAY, { form: 2, ep: 1 }), "우리는 신앙의 신비를 선포합니다.").slice(0, 2),
    [["우리는 신앙의 신비를 선포합니다.", true], ["그리스도는 죽으셨고,", false]]);
});

// ── 「절기에 맞는 다른 …」 시트(ADR-086 §9) ─────────────

test("eucharistSeasonSetOf: 화면에 열린 날짜의 절기 특정문", () => {
  const rows = [
    [day("2026-12-21"), "advent"],   // 대림 평일
    [day("2026-12-20", "grid:2026-12-20", { sunday: true }), "advent"],
    [day("2026-12-29"), "christmas"],   // 성탄절기
    [day("2027-01-05"), "christmas"],
    [day("2027-01-08"), "epiphany"],
    [day("2027-03-06"), "lent-early"],   // 사순 4주일 전날
    [day("2027-03-07"), "lent-late"],   // 사순 4주일
    [day("2027-03-25", "t-성-목요일"), "maundy-thursday"],
    [day("2027-03-26", "t-성-금요일"), "lent-late"],
    [day("2027-03-27", "t-성-토요일"), "lent-late"],
    [day("2027-03-27", "t-부활밤"), "easter"],
    [day("2027-03-28", "t-부활대축일"), "easter"],
    [day("2027-05-23", "t-성삼위일체대축일", { sunday: true }), "trinity"],
    [day("2027-05-27", "t-그리스도의-성체일"), "corpus-christi"],
    [feast("2027-11-01", "d1101-모든-성인의-날", "principal"), "all-saints"],
    [day("2027-07-13"), "ordinary"],   // 연중 평일
    // 축일이어도 그 날짜의 절기 특정문이다. 그날의 특정문(`properSetOf`)은 축일의 것
    [feast("2027-03-19", "d0319-성-요셉", "major_feast"), "lent-late"],
    [feast("2027-04-05", "d0325-성모수태고지", "major_feast"), "easter"],
    [feast("2027-07-25", "d0725-성-야고보", "major_feast", "apostle"), "ordinary"],
    [feast("2026-11-02", "d1102-모든-별세자의-날", "minor_feast"), "ordinary"],
    [day("2027-09-12", "my-dedication", { kind: "sanctoral", rank: "major_feast" }), "ordinary"],
  ];
  for (const [d, want] of rows) assert.strictEqual(ctx.eucharistSeasonSetOf(d), want, `${d.date} ${d.observanceId}`);
  // 축일의 그날 특정문은 그대로다
  assert.strictEqual(ctx.properSetOf(feast("2027-03-19", "d0319-성-요셉", "major_feast")), "saints");
  // 성 금요일과 성 토요일(낮)의 그날 특정문은 바뀌지 않는다(특별절기 예식이 맡는다)
  assert.strictEqual(ctx.properSetOf(day("2027-03-26", "t-성-금요일")), "ordinary");
});

/** 다른 후보 하나: 그날과 같은 날짜, 절기, 주일 여부에 전례일만 그 후보의 것 */
const other = (base, observanceId, name, extra = {}) => ({
  day: { ...base, observanceId, kind: "temporal", rank: "feria", sanctoralClass: null, ...extra }, name,
});
const pairs = (list) => plain(list).map((e) => [e.id, e.label]);

test("eucharistDayPropers: 그날의 특정문, 다른 후보의 특정문, 절기의 차례(ADR-086 §9)", () => {
  // 대림 4주일: 그날의 특정문이 곧 절기라 하나뿐이다
  const advent4 = day("2026-12-20", "grid:advent-4-sunday", { sunday: true, rank: "privileged_sunday" });
  assert.deepStrictEqual(pairs(ctx.eucharistDayPropers(advent4, [])), [["advent", "이 날의 특정문"]]);
  // 성 요셉: 맨 위는 성인축일, 목록의 사순 평일은 절기와 같은 특정문이라 「절기」로 한 번
  const joseph = feast("2027-03-19", "d0319-성-요셉", "major_feast");
  assert.deepStrictEqual(pairs(ctx.eucharistDayPropers(joseph, [other(joseph, "grid:lent-5-weekday-fri", "사순 5주 금요일")])),
    [["saints", "이 날의 특정문"], ["lent-late", "절기"]]);
  // 모든 별세자의 날: 별세성찬례, 그 아래 연중
  const souls = feast("2026-11-02", "d1102-모든-별세자의-날", "minor_feast");
  assert.deepStrictEqual(pairs(ctx.eucharistDayPropers(souls, [other(souls, "grid:ordinary-31-weekday-mon", "연중 31주 월요일")])),
    [["burial", "이 날의 특정문"], ["ordinary", "절기"]]);
  // 대림 평일을 고른 화면에 소속교회 축성일과 사계재가 목록에 있다: 축성일은 그 이름으로, 사계재는 맨 위와 같아 빠진다
  const wed = day("2026-12-16", "grid:advent-3-weekday-wed");
  assert.deepStrictEqual(pairs(ctx.eucharistDayPropers(wed, [
    other(wed, "t-동계재", "성직자의 성소를 위한 동계재"),
    other(wed, "my-dedication", "석포리성당 축성일", { kind: "sanctoral", rank: "major_feast", sanctoralClass: "dedication" }),
  ])), [["advent", "이 날의 특정문"], ["dedication", "석포리성당 축성일"]]);
  // 축성일을 고른 화면(소속교회의 처음 화면)은 축성일이 맨 위이고, 사계재와 평일은 절기 하나로
  const ded = { ...wed, observanceId: "my-dedication", kind: "sanctoral", rank: "major_feast", sanctoralClass: "dedication" };
  assert.deepStrictEqual(pairs(ctx.eucharistDayPropers(ded, [
    other(wed, "t-동계재", "성직자의 성소를 위한 동계재"), other(wed, "grid:advent-3-weekday-wed", "대림 3주 수요일"),
  ])), [["dedication", "이 날의 특정문"], ["advent", "절기"]]);
});

test("eucharistDayPropers: 다른 후보는 목록의 차례, 같은 특정문은 한 번, 예식이 없는 후보는 빠진다", () => {
  const weekday = day("2027-07-13");
  const apostle = { kind: "sanctoral", rank: "major_feast", sanctoralClass: "apostle" };
  const list = ctx.eucharistDayPropers(weekday, [
    other(weekday, "d-mary", "성모 축일", { kind: "sanctoral", rank: "major_feast", sanctoralClass: "mary" }),
    other(weekday, "d-apostle-1", "사도 갑", apostle),
    other(weekday, "d-apostle-2", "사도 을", apostle),   // 같은 특정문: 앞의 이름 하나만
    other(weekday, "my-dedication", "어느 성당 축성일"),
  ]);
  // 성모 분류(`mary`)는 성모 축일 id가 아니면 성인축일이다(properSetOf). 연중 절기는 맨 위와 같아 다시 없다
  assert.deepStrictEqual(pairs(list), [["ordinary", "이 날의 특정문"], ["saints", "성모 축일"], ["apostles", "사도 갑"], ["dedication", "어느 성당 축성일"]]);
  // 부활밤: 특별절기 예식이 그날의 특정문을 대신해 맨 위는 그날의 절기다. 예식이 없는 성 토요일(낮)은 두지 않는다
  const vigil = day("2027-03-27", "t-부활밤", { rank: "principal" });
  assert.deepStrictEqual(pairs(ctx.eucharistDayPropers(vigil, [other(vigil, "t-성-토요일", "성 토요일", { rank: "principal" })])),
    [["easter", "이 날의 특정문"]]);
  // 성 금요일도 그날의 절기다. 성찬제정일은 제 특정문이 곧 그날의 절기다
  assert.deepStrictEqual(pairs(ctx.eucharistDayPropers(day("2027-03-26", "t-성-금요일"), [])), [["lent-late", "이 날의 특정문"]]);
  assert.deepStrictEqual(pairs(ctx.eucharistDayPropers(day("2027-03-25", "t-성-목요일"), [])), [["maundy-thursday", "이 날의 특정문"]]);
});

/** 시트 시험의 특정문: 기도서 차례, 두 묶음, 안내뿐인 부분, 선택지 여럿인 부분 */
const sheetSet = (id, group, parts = {}) => ({
  id, title: `${id} 제목`, group, rubrics: [],
  parts: Object.fromEntries(PART_IDS.map((p, k) => [p, parts[p] || { title: PART_TITLES[k], items: [t(`${id} ${p}`)] }])),
});
const SHEET_DOC = { rites: [FORM1, FORM2], decalogue: DOC.decalogue, propers: { intro: [], sets: [
  sheetSet("advent", "season"),
  sheetSet("christmas", "season"),
  sheetSet("lent-early", "season"),
  sheetSet("lent-late", "season"),
  sheetSet("maundy-thursday", "season", {
    peace: { title: "평화의 인사 서문", rubrics: [r("성찬제정일 전례에서는 평화의 인사를 생략한다.")] },
    blessing: { title: "축복문", rubrics: [r("성찬제정일 전례에서는 축복기도가 없다.")] },
  }),
  sheetSet("easter", "season", { peace: { title: "평화의 인사 서문", items: [t("부활 서문"), t("알렐루야, 알렐루야.", P)] } }),
  sheetSet("corpus-christi", "season", {
    postcommunion: { title: "영성체후기도", options: [{ n: 1, items: [t("전능하신 하느님,")] }, { n: 2, items: [t("자비하신 하느님,")] }] },
  }),
  {
    id: "ordinary", title: "연중주일", group: "season", rubrics: [r("그날 감사성찬례 의향에 맞는 특정문을 선택할 수 있다.")],
    parts: Object.fromEntries(PART_IDS.map((p, k) => [p, {
      title: PART_TITLES[k],
      options: Array.from({ length: ORDINARY_COUNTS[p] }, (_, i) => ({
        n: i + 1, ...(p === "postcommunion" ? { label: POSTCOMM_LABELS[i] } : {}), items: [t(`ordinary ${p} ${i + 1}`)],
      })),
    }])),
  },
  sheetSet("saints", "feast", { blessing: { title: "축복문", items: [t(["전능하신 하느님께서 ✠", "강복하소서."], { role: "celebrant", mark: "†" })] } }),
  sheetSet("mary", "feast"),
  sheetSet("burial", "feast", {
    peace: { title: "평화의 인사 서문", rubrics: [r("장례성찬례에서는 평화의 인사를 생략한다.")], items: [t("주님께서는 죽음의 그늘 밑")] },
  }),
] } };
/** 시트. `days`가 문자열이면 그 특정문 하나를 「이 날의 특정문」으로 둔다 */
const sheet = (part, days) => plain(ctx.eucharistPropersSheet(SHEET_DOC, part,
  typeof days === "string" ? [{ id: days, label: "이 날의 특정문" }] : days));
const ids = (entries) => entries.map((e) => e.id);
const lineTexts = (blocks) => blocks.filter((b) => b.kind === "line").flatMap((b) => b.lines);

test("propers sheet: the day's propers on top, the rest in two groups in printed order", () => {
  const s = sheet("postcommunion", "advent");
  assert.strictEqual(s.title, "영성체후기도");
  assert.strictEqual(s.days[0].id, "advent");
  assert.strictEqual(s.days[0].title, "advent 제목");
  assert.deepStrictEqual(lineTexts(s.days[0].blocks), ["advent postcommunion"]);
  assert.deepStrictEqual(s.groups.map((g) => g.name), ["절기 특정문", "축일 및 특별기원 특정문"]);
  // 맨 위의 것은 묶음에 다시 없다
  assert.deepStrictEqual(ids(s.groups[0].entries), ["christmas", "lent-early", "lent-late", "maundy-thursday", "easter", "corpus-christi", "ordinary"]);
  assert.deepStrictEqual(ids(s.groups[1].entries), ["saints", "mary", "burial"]);
  // 맨 위가 바뀌면 그 자리가 묶음에서 빠진다
  const lent = sheet("postcommunion", "lent-late");
  assert.strictEqual(lent.days[0].id, "lent-late");
  assert.deepStrictEqual(ids(lent.groups[0].entries), ["advent", "christmas", "lent-early", "maundy-thursday", "easter", "corpus-christi", "ordinary"]);
  // 축일(성 요셉): 맨 위는 성인축일, 그 아래 절기. 둘 다 묶음에서 빠진다
  const joseph = sheet("postcommunion", ctx.eucharistDayPropers(feast("2027-03-19", "d0319-성-요셉", "major_feast"),
    [{ day: day("2027-03-19"), name: "사순 5주 금요일" }]));
  assert.deepStrictEqual(joseph.days.map((e) => [e.id, e.label]), [["saints", "이 날의 특정문"], ["lent-late", "절기"]]);
  assert.strictEqual(joseph.days[0].title, "saints 제목");
  assert.deepStrictEqual(ids(joseph.groups[0].entries), ["advent", "christmas", "lent-early", "maundy-thursday", "easter", "corpus-christi", "ordinary"]);
  assert.deepStrictEqual(ids(joseph.groups[1].entries), ["mary", "burial"]);
});

test("propers sheet: a listed set without the pressed part is left out, above and below", () => {
  // 성찬제정일의 평화의 인사 서문은 안내뿐이다. 위에 두지 않고 묶음에도 다시 넣지 않는다
  const s = sheet("peace", [{ id: "maundy-thursday", label: "이 날의 특정문" }, { id: "lent-late", label: "절기" }]);
  assert.deepStrictEqual(s.days.map((e) => [e.id, e.label]), [["lent-late", "절기"]]);
  assert.ok(!ids(s.groups[0].entries).includes("maundy-thursday"));
  assert.ok(!ids(s.groups[0].entries).includes("lent-late"));
  // 데이터에 없는 특정문 id는 건너뛴다
  assert.deepStrictEqual(sheet("postcommunion", [{ id: "nope", label: "x" }, { id: "advent", label: "절기" }]).days.map((e) => e.id), ["advent"]);
});

test("propers sheet: only the pressed part, and parts with only a rubric drop out", () => {
  const peace = sheet("peace", "advent");
  assert.strictEqual(peace.title, "평화의 인사 서문");
  // 성찬제정일의 평화의 인사 서문은 안내뿐이라 빠진다
  assert.ok(!ids(peace.groups[0].entries).includes("maundy-thursday"));
  assert.ok(ids(sheet("blessing", "advent").groups[0].entries).every((x) => x !== "maundy-thursday"));
  assert.ok(ids(sheet("postcommunion", "advent").groups[0].entries).includes("maundy-thursday"));
  // 누른 부분의 글만 있다. 다른 부분의 글이 섞이지 않는다
  for (const e of [...peace.days, ...peace.groups.flatMap((g) => g.entries)]) {
    for (const line of lineTexts(e.blocks)) assert.ok(!/ (exhortation|offertory|preface|postcommunion|blessing|gospel_acclamation)$/.test(line), `${e.id}: ${line}`);
  }
  // 안내는 앞에 경어체로, 회중의 줄은 기호와 함께(예식문과 같은 블록)
  const burial = peace.groups[1].entries.find((e) => e.id === "burial");
  assert.deepStrictEqual(burial.blocks[0], { kind: "rubric", text: "장례성찬례에서는 평화의 인사를 생략합니다." });
  const easter = peace.groups[0].entries.find((e) => e.id === "easter");
  assert.deepStrictEqual(easter.blocks.map((b) => [b.mark, b.lines[0]]), [[null, "부활 서문"], ["⦿", "알렐루야, 알렐루야."]]);
  const saints = sheet("blessing", "advent").groups[1].entries.find((e) => e.id === "saints");
  assert.deepStrictEqual([saints.blocks[0].role, saints.blocks[0].mark, saints.blocks[0].lines], ["celebrant", "†", ["전능하신 하느님께서 ✠", "강복하소서."]]);
  // 맨 위의 특정문에 그 부분의 글이 없으면 맨 위가 없다
  const thursday = sheet("peace", "maundy-thursday");
  assert.deepStrictEqual(thursday.days, []);
  assert.ok(!ids(thursday.groups[0].entries).includes("maundy-thursday"));
});

test("propers sheet: counts and numbered option titles", () => {
  const post = sheet("postcommunion", "ordinary");
  assert.strictEqual(post.days[0].id, "ordinary");
  assert.strictEqual(post.days[0].count, 10);
  const titles = post.days[0].blocks.filter((b) => b.kind === "title").map((b) => b.text);
  assert.deepStrictEqual(titles, POSTCOMM_LABELS.map((l, i) => `${i + 1}) ${l}`));
  // 선택지마다 번호 줄 바로 뒤에 그 글
  const at = post.days[0].blocks.findIndex((b) => b.kind === "title" && b.text === "2) 교회");
  assert.deepStrictEqual(post.days[0].blocks[at + 1].lines, ["ordinary postcommunion 2"]);
  // 이름이 없는 선택지는 번호만
  const exhort = sheet("exhortation", "ordinary");
  assert.strictEqual(exhort.days[0].count, 3);
  assert.deepStrictEqual(exhort.days[0].blocks.filter((b) => b.kind === "title").map((b) => b.text), ["1)", "2)", "3)"]);
  // 성체일 영성체후기도 2, 하나뿐인 특정문은 개수가 없다
  const advent = sheet("postcommunion", "advent");
  assert.strictEqual(advent.groups[0].entries.find((e) => e.id === "corpus-christi").count, 2);
  assert.strictEqual(advent.days[0].count, null);
  for (const [part, n] of Object.entries({ peace: 7, offertory: 5, preface: 3, blessing: 6 })) {
    assert.strictEqual(sheet(part, "advent").groups[0].entries.find((e) => e.id === "ordinary").count, n, part);
  }
});

test("propers links: the phrase in each of the six rubrics as shown", () => {
  const table = vm.runInContext("EUCHARIST_RUBRIC_TEXT", ctx);
  const shown = (printed) => {
    assert.ok(table.has(printed), printed);
    return table.get(printed);
  };
  const rows = [
    ["집전자는 아래의 권고문이나 다른 절기에 맞는 권고문을 선택한다. 경우에 따라 십계명으로 대신하거나 생략할 수 있다.", "exhortation", "다른 절기에 맞는 권고문"],
    ["집전자는 아래의 인사 서문이나 절기에 맞는 다른 서문을 선택할 수 있다.", "peace", "절기에 맞는 다른 서문"],
    ["성가를 부르며 봉헌준비를 한다. 예물이 준비되면 집전자는 아래의 기도나 절기에 맞는 다른 예물준비기도를 드린다.", "offertory", "절기에 맞는 다른 예물준비기도"],
    ["여기에서 절기에 따른 특송을 드린다.", "preface", "절기에 따른 특송"],
    ["아래의 감사서문 특송을 대신하여 절기에 따른 다른 특송을 사용할 수 있다.", "preface", "절기에 따른 다른 특송"],
    ["집전자는 아래의 기도나 절기에 맞는 다른 영성체후기도를 선택한다.", "postcommunion", "절기에 맞는 다른 영성체후기도"],
    ["집전자는 절기에 맞는 다른 축복문을 선택할 수 있다.", "blessing", "절기에 맞는 다른 축복문"],
  ];
  for (const [printed, part, phrase] of rows) {
    const text = shown(printed);
    const link = plain(ctx.eucharistPropersLink(text));
    assert.deepStrictEqual(link, { part, phrase, at: text.indexOf(phrase) }, printed);
    // 누른 말이 여는 시트의 머리는 그 부분의 이름이다
    assert.strictEqual(sheet(part, "advent").title,
      { exhortation: "죄의 고백 권고문", peace: "평화의 인사 서문", offertory: "예물기도", preface: "감사서문 특송", postcommunion: "영성체후기도", blessing: "축복문" }[part]);
  }
  // 다른 안내에는 없다
  for (const text of ["집전자는 빵을 떼어 들어 보이면서 말합니다.", "십계명은 사순절이나 참회의 절기에 죄의 고백을 대신하여 할 수 있습니다."]) {
    assert.strictEqual(ctx.eucharistPropersLink(text), null, text);
  }
});

test("eucharistPropersPartAt: 기준선을 마지막으로 지난 안내의 부분, 첫 안내 위는 첫 안내(이슈 #1234)", () => {
  const marks = [
    { part: "exhortation", top: 100 },
    { part: "peace", top: 900 },
    { part: "offertory", top: 1300 },
    { part: "preface", top: 1800 },
  ];
  const at = (line, list = marks) => ctx.eucharistPropersPartAt(list, line);
  // 첫 안내가 기준선보다 아래면 첫 안내
  assert.strictEqual(at(50), "exhortation");
  // 지난 것 가운데 마지막. 기준선에 걸친 것도 지난 것이다
  assert.strictEqual(at(100), "exhortation");
  assert.strictEqual(at(899), "exhortation");
  assert.strictEqual(at(900), "peace");
  assert.strictEqual(at(1500), "offertory");
  // 마지막 안내를 지나면 마지막 안내
  assert.strictEqual(at(5000), "preface");
  // 모두 기준선 위로 지나간 경우(top이 음수)
  assert.strictEqual(at(240, marks.map((m) => ({ ...m, top: m.top - 3000 }))), "preface");
  // 같은 부분이 이어 나와도 그 부분이다(성찬기도의 특송 안내가 둘인 경우)
  assert.strictEqual(at(1000, [{ part: "preface", top: 0 }, { part: "preface", top: 800 }, { part: "blessing", top: 1200 }]), "preface");
  // 안내가 없으면(2형식, 모두 접은 부 안) null이다
  assert.strictEqual(at(240, []), null);
});

test("eucharistPropersLine: 보이는 본문의 위에서 3분의 1, 문서 끝에 다가가면 창의 아래로(이슈 #1234)", () => {
  // 1280×720, 막대 154px: 154 + 566/3
  assert.strictEqual(Math.round(ctx.eucharistPropersLine(154, 720, 5000)), 343);
  // 남은 거리가 창 아래에서 3분의 1 선까지의 거리보다 작으면 창 아래에서 그만큼 올라온 자리
  assert.strictEqual(ctx.eucharistPropersLine(154, 720, 100), 620);
  // 끝에서는 창의 아래다
  assert.strictEqual(ctx.eucharistPropersLine(154, 720, 0), 720);
  assert.strictEqual(ctx.eucharistPropersLine(154, 720, -3), 720);
  // 높은 창(1830×2000): 끝에서 영성체후기도(955)와 축복문(1460)이 모두 선을 지난다
  const end = ctx.eucharistPropersLine(154, 2000, 0);
  assert.ok(end >= 1460, String(end));
  // 막대가 없거나 창보다 크면 잘라 쓴다
  assert.strictEqual(ctx.eucharistPropersLine(0, 900, 5000), 300);
  assert.strictEqual(ctx.eucharistPropersLine(2000, 900, 5000), 900);
});
