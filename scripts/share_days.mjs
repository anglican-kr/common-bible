#!/usr/bin/env node
// 링크 미리보기에 쓸 날마다의 전례일 이름, 독서 목록, 절기를 만든다(ADR-115 §2).
//   node scripts/share_days.mjs <데이터 저장소> <출력 JSON> [첫 해] [끝 해]
// 데이터 저장소의 build.yml이 실행해 share-days.json으로 커밋한다. 이름과 독서는 앱의 엔진과 전례독서 화면 모델이 정한다. 규칙을 따로
// 옮겨 적으면 화면과 미리보기가 달라질 수 있다. 소속교회, 세례명, 기억한 트랙은 넣지 않는다(누구에게나 같은 미리보기).
//
// 절기는 그림의 바탕을 정한다(ADR-115 §4). 홈 히어로가 쓰는 seasonOf()의 값이다.
// 출력: { "2026-12-29": { "name": "죄 없는 아기들의 순교", "season": "christmas", "readings": ["예레 31:15-17", …] }, … }
// Same data and years, same bytes: keys go in date order, one day per line, so a rerun commits nothing.

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
/** 설과 추석의 양력 표(kasi-lunar.json)가 시작하는 해. */
const FIRST_YEAR = 2025;
/** 올해 뒤로 몇 해를 싣는가. 이보다 먼 날의 링크는 앱 이름으로 나간다. */
const YEARS_AHEAD = 4;

/** 모듈의 표시한 구간만 읽는다. 유닛 테스트와 같은 방식이다(ADR-013). @param {string} file @param {string} name */
function block(file, name) {
  const source = fs.readFileSync(path.join(ROOT, "js/app", file), "utf8");
  const begin = source.indexOf(`// ── BEGIN ${name} ──`);
  const end = source.indexOf(`// ── END ${name} ──`);
  if (begin < 0 || end < 0) throw new Error(`${file}: marker block ${name} not found`);
  return source.slice(begin, end);
}

/** @param {string} dataRoot @returns {(date: string) => { name: string, season: string, readings: string[] } | null} */
export function shareDayReader(dataRoot) {
  /** @type {any} */
  const ctx = {
    console, URLSearchParams,
    // helpers.js의 것은 DOM 모듈 안에 있다. 교회의 축성일 줄에만 쓰고 여기서는 축성일을 넣지 않는다
    isFormerNorthChurch: () => false,
  };
  vm.createContext(ctx);
  vm.runInContext("const anchorCache = new Map(); const spansCache = new Map(); const transferCache = new Map(); const activatedOptionals = new Set();", ctx);
  for (const [file, name] of [
    ["season.js", "SEASON_CORE"], ["liturgical-engine.js", "LITURGICAL_CORE"], ["liturgical-engine.js", "LITURGICAL_LOOKUP"],
    ["verse-spec.js", "VERSE_SPEC"], ["lectionary.js", "LECTIONARY_MODEL"],
  ]) vm.runInContext(block(file, name), ctx, { filename: `${file}#${name}` });

  const read = (/** @type {string} */ f) => JSON.parse(fs.readFileSync(path.join(dataRoot, "lectionary", f), "utf8"));
  const cal = ctx.buildCalendarIndex({
    sanctoral: read("sanctoral.json"), temporal: read("temporal-feasts.json"), periods: read("periods.json"),
    ordinalWeeks: read("ordinal-weeks.json"), kasi: read("kasi-lunar.json"),
  });
  const lec = ctx.buildLectionaryIndex({
    readings: read("eucharist-readings.json"), collects: read("eucharist-collects.json"),
    commons: read("commons.json"), localObservances: read("local-observances.json"),
  });
  return (date) => {
    const resolved = ctx.resolveDateIn(cal, date, ctx.transfersOf(cal, Number(date.slice(0, 4))));
    if (!resolved) return null;
    const m = ctx.buildLectionaryModel(resolved, { obs: null, track: null, set: null, collect: null },
      (/** @type {any} */ c) => ctx.findReadingsIn(lec, cal, resolved, c), ctx.findCollectsIn(lec, cal, resolved), null, [], false);
    if (!m) return null;
    return { name: ctx.shortName(ctx.dayTitleOf(m)), season: ctx.seasonOf(date), readings: m.slots.map((/** @type {any} */ s) => s.label).filter(Boolean) };
  };
}

/** @param {string} dataRoot @param {number} from @param {number} to @returns {string} */
export function shareDaysJson(dataRoot, from, to) {
  const day = shareDayReader(dataRoot);
  /** @type {string[]} */
  const lines = [];
  for (let t = Date.UTC(from, 0, 1); t < Date.UTC(to + 1, 0, 1); t += 86_400_000) {
    const date = new Date(t).toISOString().slice(0, 10);
    const found = day(date);
    if (!found) throw new Error(`${date}: 전례일을 찾지 못했습니다`);
    lines.push(`${JSON.stringify(date)}: ${JSON.stringify(found)}`);
  }
  return `{\n${lines.join(",\n")}\n}\n`;
}

if (process.argv[1] && import.meta.url === pathToFileURL(fs.realpathSync(process.argv[1])).href) {
  const [dataRoot, out, from, to] = process.argv.slice(2);
  if (!dataRoot || !out) {
    console.error("사용법: node scripts/share_days.mjs <데이터 저장소> <출력 JSON> [첫 해] [끝 해]");
    process.exit(2);
  }
  // The year in Korea: a build late on 12-31 UTC already belongs to the next year
  const thisYear = Number(new Date(Date.now() + 9 * 3_600_000).toISOString().slice(0, 4));
  const json = shareDaysJson(dataRoot, Number(from) || FIRST_YEAR, Number(to) || thisYear + YEARS_AHEAD);
  fs.writeFileSync(out, json);
  console.log(`${out}: ${json.split("\n").length - 3}일`);
}
