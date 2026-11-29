// 성무일과 엔진(js/app/office-engine.js, ADR-056)을 실데이터(data/ 서브모듈) 위에서 돌려 날짜별 아침기도와 저녁기도를 덤프한다.
// 사용: node tools/booklet/office-dump.mjs <from YYYY-MM-DD> <to YYYY-MM-DD> <out.json>   (저장소 루트에서)
// 두 모듈은 화면 없이 도는 모듈이라 그대로 불러온다. 앱이 `/data/…`로 받는 표만 data/ 폴더에서 읽어 준다.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const [from, to, out] = process.argv.slice(2);

globalThis.fetch = /** @type {any} */ (async (/** @type {string} */ url) => {
  const file = path.join(ROOT, String(url));
  if (!fs.existsSync(file)) return { ok: false, json: async () => null };
  const text = fs.readFileSync(file, "utf8");
  return { ok: true, json: async () => JSON.parse(text) };
});

const engine = await import(pathToFileURL(path.join(ROOT, "js/app/liturgical-engine.js")).href);
const office = await import(pathToFileURL(path.join(ROOT, "js/app/office-engine.js")).href);

// 인자는 엔진의 parseDate로 검사한다(engine-dump.mjs와 같다. 아래 루프가 날짜를 문자열로 비교한다)
if (!engine.parseDate(from) || !engine.parseDate(to) || from > to || !out) {
  console.error("사용: node tools/booklet/office-dump.mjs <from YYYY-MM-DD> <to YYYY-MM-DD> <out.json>   (from ≤ to, 저장소 루트에서)");
  process.exit(1);
}
await office.preloadOffice();

/** 한 칸의 표기들 — 앞의 것과 「또는」 뒤의 것. @param {any} r */
const cell = (r) => ({ slot: r.slot, label: r.label, or: (r.or || []).map((/** @type {any} */ o) => o.label) });
/** @param {any} p */
const prayer = (p) => ({ row: p.row ? p.row.id : null, title: p.row ? p.row.title : null, eve: !!(p.row && p.row.eve), readings: p.readings.map(cell) });

const result = [];
// 9999-12-31의 다음 날은 다섯 자리 해(「10000-01-01」)라 문자열로는 끝날보다 앞선다. 날짜가 아닌 값에서 멈춘다
for (let d = from; engine.parseDate(d) && d <= to; d = engine.addDays(d, 1)) {
  const o = office.findOffice(d);
  const r = engine.resolveDate(d);
  if (!o || !r) { result.push({ date: d, error: "unresolved" }); continue; }
  result.push({
    date: d, weekday: engine.dayOfWeek(d), cycle: o.cycle,
    official: r.official ? { id: r.official.observance.id, name: r.official.observance.name, status: r.official.status } : null,
    morning: prayer(o.morning), evening: prayer(o.evening),
  });
}
fs.writeFileSync(out, JSON.stringify(result, null, 1));
console.log(`${result.length}일 → ${out}`);
