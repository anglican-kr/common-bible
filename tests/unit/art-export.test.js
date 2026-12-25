// ── Unit tests for js/app/art-export.js ─────────────────────────────────
// Run with: node --test tests/unit/art-export.test.js
//
// Runs the EXPORT_CALC block, with reading-rounds.js ROUNDS_CALC before it, in node:vm (same approach as reading-rounds.test.js). 이슈 #1228, 설계 reading-grid §21.
// Times are built from the local calendar (new Date(y, m, d, h)) so the date labels hold in any time zone.

import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = fs.readFileSync(path.resolve(__dirname, "../../js/app/art-export.js"), "utf8");
// roundSpan takes the round's entries from reading-rounds.js roundLogEntries (one rule with the grid's read dates).
const ROUNDS_SOURCE = fs.readFileSync(path.resolve(__dirname, "../../js/app/reading-rounds.js"), "utf8");

function extractBlock(name, source) {
  const begin = `// ── BEGIN ${name} ──`;
  const end = `// ── END ${name} ──`;
  const startIdx = source.indexOf(begin);
  const endIdx = source.indexOf(end);
  if (startIdx < 0 || endIdx < 0) throw new Error(`marker block ${name} not found`);
  return source.slice(startIdx, endIdx + end.length);
}

const ctx = vm.createContext({ Object, Array, Number, String, Math, Map, Set, Date, JSON, Infinity, Promise });
vm.runInContext(
  `${extractBlock("ROUNDS_CALC", ROUNDS_SOURCE)}
   ${extractBlock("EXPORT_CALC", SOURCE)}
   this.fns = { LOG_ENTRY_MAX_SEC, EXPORT_SCALE, roundSpan, periodLabel, durationLabel, exportTexts, exportLayout, exportFileName, deliverPng,
     EMBLEM_TEXT, EMBLEM_TEXT_SIZE, CROSS_INK, justifyPositions };`,
  ctx,
  { filename: "art-export.js" },
);
const fns = ctx.fns;
const plain = (v) => JSON.parse(JSON.stringify(v));

/** Local time in UTC seconds. */
const at = (y, m, d, h = 12) => Math.floor(new Date(y, m - 1, d, h).getTime() / 1000);

// A canon of two books and a liturgical one, so the first round's coverage check is small.
const BOOKS = [
  { id: "gen", division: "old_testament", chapter_count: 2 },
  { id: "jhn", division: "new_testament", chapter_count: 1 },
  { id: "ps151", division: "liturgical", chapter_count: 1 },
];
const ALL_CHAPTERS = (t, d = 600) => [[t, "gen", 1, d, 0, "0-30", 31], [t + 10, "gen", 2, d, 1], [t + 20, "jhn", 1, d]];

// ── roundSpan(설계 §21 「세는 규칙」) ──

test("roundSpan: 2회차는 앞 회차를 마친 때보다 늦고 이 회차를 마친 때 이하의 건만 센다", () => {
  const prevDone = at(2026, 3, 1, 8), done = at(2026, 12, 24, 21);
  const logs = [
    [prevDone - 50, "gen", 1, 900],  // 앞 회차 동안 더 읽어 둔 장: 앞 회차의 시간
    [prevDone, "gen", 2, 900],       // 마친 그 시각의 건은 앞 회차
    [at(2026, 3, 2), "gen", 1, 600, 0, "0-30", 31],
    [at(2026, 6, 1), "jhn", 1, 1200, 1],
    [done, "gen", 2, 300, 2, "0-5", 25, "2026-12-24"],
    [done + 1, "gen", 1, 900],       // 마친 뒤의 건은 다음 회차
  ];
  assert.deepEqual(plain(fns.roundSpan({ round: 2, done, prevDone, logs, books: BOOKS })),
    { round: 2, done, start: at(2026, 3, 2), seconds: 2100 });
});

test("roundSpan: 2회차부터 앞 회차를 마친 때가 없으면 시작과 시간을 알 수 없다", () => {
  const done = at(2026, 12, 24);
  assert.deepEqual(plain(fns.roundSpan({ round: 3, done, prevDone: null, logs: ALL_CHAPTERS(at(2026, 5, 1)), books: BOOKS })),
    { round: 3, done, start: null, seconds: null });
});

test("roundSpan: 그 회차를 마친 때가 없거나 회차 번호가 틀리면 null", () => {
  assert.equal(fns.roundSpan({ round: 1, done: null, prevDone: null, logs: [], books: BOOKS }), null);
  assert.equal(fns.roundSpan({ round: 0, done: 5, prevDone: null, logs: [], books: BOOKS }), null);
  assert.equal(fns.roundSpan({ round: 1.5, done: 5, prevDone: null, logs: [], books: BOOKS }), null);
  assert.equal(fns.roundSpan({ round: 1, done: -1, prevDone: null, logs: [], books: BOOKS }), null);
});

test("roundSpan: 1회차는 통독에 드는 모든 장에 건이 있을 때만 센다(전례 구분은 보지 않는다)", () => {
  const done = at(2026, 12, 24);
  const logs = ALL_CHAPTERS(at(2026, 1, 5));
  assert.deepEqual(plain(fns.roundSpan({ round: 1, done, prevDone: null, logs, books: BOOKS })),
    { round: 1, done, start: at(2026, 1, 5), seconds: 1800 });
  // 한 장(창세기 2장)의 건이 없다: 읽은 기록이 생기기 전에 읽은 장이 있다
  const missing = logs.filter((e) => !(e[1] === "gen" && e[2] === 2));
  assert.deepEqual(plain(fns.roundSpan({ round: 1, done, prevDone: null, logs: missing, books: BOOKS })),
    { round: 1, done, start: null, seconds: null });
  // 그 장의 건이 마친 뒤에만 있으면 그 회차의 건이 아니다
  const late = [...missing, [done + 5, "gen", 2, 100]];
  assert.equal(fns.roundSpan({ round: 1, done, prevDone: null, logs: late, books: BOOKS }).start, null);
});

test("roundSpan: 같은 건(DB와 옛 필드)은 한 번, 형식이 틀린 건은 건너뛴다", () => {
  const prevDone = at(2026, 1, 1), done = at(2026, 2, 1);
  const e = [at(2026, 1, 10), "gen", 1, 600, 0, "0-30", 31];
  const logs = [e, [...e], null, "x", [at(2026, 1, 11), "gen"], [at(2026, 1, 12), "", 1, 60], [at(2026, 1, 12), "gen", 0, 60],
    [at(2026, 1, 12), "gen", 1, -5], [at(2026, 1, 12), "gen", 1, 1.5], [-3, "gen", 1, 60], [at(2026, 1, 20), "jhn", 1, 120]];
  assert.deepEqual(plain(fns.roundSpan({ round: 2, done, prevDone, logs, books: BOOKS })),
    { round: 2, done, start: at(2026, 1, 10), seconds: 720 });
});

test("roundSpan: 건마다 한 시간까지 더하고, 합이 0이면 시간을 알 수 없다", () => {
  const prevDone = at(2026, 1, 1), done = at(2026, 2, 1);
  const long = [[at(2026, 1, 2), "gen", 1, 8 * 3600], [at(2026, 1, 3), "gen", 2, 1000]];
  assert.equal(fns.roundSpan({ round: 2, done, prevDone, logs: long, books: BOOKS }).seconds, fns.LOG_ENTRY_MAX_SEC + 1000);
  const zero = [[at(2026, 1, 2), "gen", 1, 0], [at(2026, 1, 3), "gen", 2, 0]];
  assert.deepEqual(plain(fns.roundSpan({ round: 2, done, prevDone, logs: zero, books: BOOKS })),
    { round: 2, done, start: at(2026, 1, 2), seconds: null });
});

test("roundSpan: 그 회차의 건이 하나도 없으면(앞 회차에 모두 더 읽어 두었다) 시작과 시간을 알 수 없다", () => {
  const prevDone = at(2026, 1, 1), done = at(2026, 1, 1, 13);
  assert.deepEqual(plain(fns.roundSpan({ round: 2, done, prevDone, logs: [[prevDone - 10, "gen", 1, 60]], books: BOOKS })),
    { round: 2, done, start: null, seconds: null });
});

// ── 글 ──

test("periodLabel: 날짜 둘과 두 날을 모두 센 날수, 같은 날, 모르는 시작", () => {
  assert.equal(fns.periodLabel(at(2026, 3, 1, 7), at(2026, 12, 24, 21)), "2026.3.1 – 2026.12.24 · 299일");
  assert.equal(fns.periodLabel(at(2026, 12, 23, 23), at(2026, 12, 24, 1)), "2026.12.23 – 2026.12.24 · 2일");
  assert.equal(fns.periodLabel(at(2026, 12, 24, 1), at(2026, 12, 24, 23)), "2026.12.24 · 1일");
  assert.equal(fns.periodLabel(null, at(2026, 12, 24)), "2026.12.24");
  assert.equal(fns.periodLabel(at(2026, 12, 25), at(2026, 12, 24)), "2026.12.24", "시작이 마친 날보다 늦으면(기기 시계) 마친 날만");
  assert.equal(fns.periodLabel(at(2022, 1, 1), at(2026, 12, 24)), "2022.1.1 – 2026.12.24 · 1,819일");
});

test("durationLabel: 한 시간 이상은 시간, 그 아래는 분, 모르면 빈 글자", () => {
  assert.equal(fns.durationLabel(86 * 3600 + 1200), "읽은 시간 약 86시간");
  assert.equal(fns.durationLabel(5400), "읽은 시간 약 2시간");
  assert.equal(fns.durationLabel(3600), "읽은 시간 약 1시간");
  assert.equal(fns.durationLabel(3580), "읽은 시간 약 1시간", "반올림해 60분이면 1시간");
  assert.equal(fns.durationLabel(1500), "읽은 시간 약 25분");
  assert.equal(fns.durationLabel(10), "읽은 시간 약 1분");
  assert.equal(fns.durationLabel(1234 * 3600), "읽은 시간 약 1,234시간");
  assert.equal(fns.durationLabel(null), "");
  assert.equal(fns.durationLabel(0), "");
});

test("exportTexts: 제목, 작가와 연도, N번째 완독, 기간, 시간", () => {
  const span = { round: 1, done: at(2026, 12, 24), start: at(2026, 3, 1), seconds: 86 * 3600 };
  assert.deepEqual(plain(fns.exportTexts({ span, title: " 돌아온 탕자 ", artist: "렘브란트", year: "1668년경" })), {
    title: "돌아온 탕자", by: "렘브란트, 1668년경", round: "첫 번째 완독", period: "2026.3.1 – 2026.12.24 · 299일", time: "읽은 시간 약 86시간",
  });
  const later = fns.exportTexts({ span: { round: 3, done: at(2026, 12, 24), start: null, seconds: null }, title: "", artist: "", year: "1600년" });
  assert.deepEqual(plain(later), { title: "", by: "1600년", round: "3번째 완독", period: "2026.12.24", time: "" });
});

test("exportLayout: 칸 하나를 8배로, 빈 글의 줄은 두지 않는다", () => {
  const full = { title: "a", by: "b", round: "c", period: "d", time: "e" };
  const L = fns.exportLayout(157, 226, full);
  assert.equal(fns.EXPORT_SCALE, 8);
  assert.deepEqual([L.picWidth, L.picHeight, L.margin, L.width, L.bandTop], [1256, 1808, 96, 1448, 1904]);
  assert.deepEqual(plain(L.lines.map((l) => l.key)), ["title", "by", "round", "period", "time"]);
  for (let i = 1; i < L.lines.length; i++) assert.ok(L.lines[i].y > L.lines[i - 1].y);
  assert.ok(L.height > L.lines.at(-1).y && L.height < 2900);
  // 한 장 전체를 휴대폰 화면의 폭(390px)으로 줄여 보아도 가장 작은 줄이 11px 이상이다(PM 지적 2026-12-25)
  const smallest = Math.min(...L.lines.map((l) => l.size));
  assert.ok((smallest * 390) / L.width >= 11, `가장 작은 줄 ${smallest}px → ${((smallest * 390) / L.width).toFixed(1)}px`);
  // iOS의 canvas 넓이 한도(16,777,216px)보다 훨씬 작다
  assert.ok(L.width * L.height < 4_000_000);
  const short = fns.exportLayout(157, 226, { ...full, by: "", time: "" });
  assert.deepEqual(plain(short.lines.map((l) => l.key)), ["title", "round", "period"]);
  assert.ok(short.height < L.height);
  const integers = [L.margin, L.width, L.height, ...L.lines.flatMap((l) => [l.y, l.size])];
  assert.ok(integers.every(Number.isInteger));
});

test("exportFileName: 개인정보 없이 회차 번호만", () => {
  assert.equal(fns.exportFileName(1), "via-media-round-1.png");
  assert.equal(fns.exportFileName(12), "via-media-round-12.png");
});

// ── deliverPng(설계 §21 「단추와 넘기기」) ──

class FakeFile { constructor(parts, name, opts) { this.parts = parts; this.name = name; this.type = opts.type; } }
const domError = (name) => Object.assign(new Error(name), { name });
/** A share sheet that answers with `answer` (undefined: sent) and records what it was given. */
function env({ touch = true, share = true, canShare = true, answer, retry } = {}) {
  const log = { shared: [], downloaded: [] };
  const nav = {
    canShare: canShare ? (d) => !!(d && d.files && d.files.length) : undefined,
    share: share ? async (d) => { log.shared.push(d.files.map((f) => [f.name, f.type])); if (answer) throw answer; } : undefined,
  };
  return { log, env: { navigator: nav, File: FakeFile, touch, retry, download: (blob, name) => log.downloaded.push(name) } };
}

test("deliverPng: 터치 기기에서 공유할 수 있으면 공유 창에 PNG 파일 하나를 넘긴다", async () => {
  const { log, env: e } = env();
  assert.equal(await fns.deliverPng("png", "via-media-round-1.png", e), "shared");
  assert.deepEqual(plain(log), { shared: [[["via-media-round-1.png", "image/png"]]], downloaded: [] });
});

test("deliverPng: 공유 창을 닫으면 cancelled, 내려받지 않는다", async () => {
  const { log, env: e } = env({ answer: domError("AbortError") });
  assert.equal(await fns.deliverPng("png", "a.png", e), "cancelled");
  assert.deepEqual(plain(log.downloaded), []);
});

test("deliverPng: 누른 뒤 시간이 지나 거절되면 retry일 때 refused, 아니면 내려받는다", async () => {
  const a = env({ answer: domError("NotAllowedError"), retry: true });
  assert.equal(await fns.deliverPng("png", "a.png", a.env), "refused");
  assert.deepEqual(plain(a.log.downloaded), []);
  const b = env({ answer: domError("NotAllowedError"), retry: false });
  assert.equal(await fns.deliverPng("png", "a.png", b.env), "downloaded");
  assert.deepEqual(plain(b.log.downloaded), ["a.png"]);
  const c = env({ answer: domError("DataError"), retry: true });
  assert.equal(await fns.deliverPng("png", "a.png", c.env), "downloaded", "그 밖의 거절은 내려받는다");
});

test("deliverPng: 큰 화면(터치 기기가 아님)이나 공유 창이 없으면 내려받는다", async () => {
  for (const opts of [{ touch: false }, { share: false }, { canShare: false }]) {
    const { log, env: e } = env(opts);
    assert.equal(await fns.deliverPng("png", "a.png", e), "downloaded", JSON.stringify(opts));
    assert.deepEqual(plain(log), { shared: [], downloaded: ["a.png"] });
  }
  const { log, env: e } = env();
  assert.equal(await fns.deliverPng("png", "a.png", { ...e, File: undefined }), "downloaded", "File이 없는 브라우저");
  assert.deepEqual(plain(log.shared), []);
});

// ── 오른쪽 아래의 십자가와 「대한성공회」(사용자 결정 2026-12-25) ──

const FULL = { title: "돌아온 탕자", by: "렘브란트, 1668년경", round: "첫 번째 완독", period: "2026.3.1 – 2026.12.25 · 300일", time: "읽은 시간 약 80시간" };

test("exportLayout: 십자가의 폭은 「대한성공회」의 폭이고, 높이는 잉크의 비율이며, 오른쪽 끝은 그림의 오른쪽 끝이다", () => {
  const L = fns.exportLayout(157, 226, FULL);
  const E = L.emblem;
  assert.ok(E);
  assert.equal(E.right, L.margin + L.picWidth);
  assert.equal(E.textSize, 46);
  assert.ok(Math.abs(E.crossH / E.crossW - fns.CROSS_INK.h / fns.CROSS_INK.w) < 0.01);
  // 한 장을 390px로 줄여도 「대한성공회」가 11px 이상이다
  assert.ok((E.textSize * 390) / L.width >= 11, `${((E.textSize * 390) / L.width).toFixed(1)}px`);
  // 「대한성공회」의 아랫줄은 마지막 줄(읽은 시간)의 아랫줄이다
  assert.equal(E.textBaseline, L.lines.at(-1).y);
  // 십자가는 글 띠 안에 있고, 글자와 겹치지 않는다
  assert.ok(E.crossTop > L.bandTop);
  assert.ok(E.crossTop + E.crossH < E.textBaseline - E.textSize * 0.82);
  // 왼쪽의 글은 십자가 앞에서 끝난다
  assert.ok(L.margin + L.textMax < E.right - E.crossW);
  // 자리를 더해도 한 장의 크기는 그대로다
  assert.deepEqual([L.width, L.height], [1448, 2524]);
  assert.ok([E.right, E.crossW, E.crossH, E.crossTop, E.textSize, E.textBaseline, L.textMax].every(Number.isInteger));
});

test("exportLayout: 줄이 적어 십자가가 그림에 닿으면 글 띠를 늘리고, 십자가가 없으면 글은 그림의 폭까지다", () => {
  const short = fns.exportLayout(157, 226, { ...FULL, by: "", time: "" });
  const E = short.emblem;
  assert.ok(E.crossTop >= short.bandTop + 48);
  assert.ok(E.textBaseline > short.lines.at(-1).y, "마지막 줄보다 아래로 내려간다");
  assert.equal(short.height, E.textBaseline + 112);
  const none = fns.exportLayout(157, 226, FULL, 8, 0);
  assert.equal(none.emblem, null);
  assert.equal(none.textMax, none.picWidth);
  assert.ok(none.height <= fns.exportLayout(157, 226, FULL).height);
});

test("justifyPositions: 글자 사이를 고르게 띄워 마지막 글자의 끝이 정한 폭이다. 글자가 더 넓으면 사이를 두지 않는다", () => {
  assert.deepEqual(plain(fns.justifyPositions([10, 10, 10], 50)), [0, 20, 40]);
  const ws = [40, 38, 41, 39, 42];
  const xs = fns.justifyPositions(ws, 258);
  assert.equal(xs[0], 0);
  assert.ok(Math.abs(xs.at(-1) + ws.at(-1) - 258) < 1e-9);
  assert.deepEqual(plain(fns.justifyPositions([100, 100], 150)), [0, 100]);
  assert.deepEqual(plain(fns.justifyPositions([30], 100)), [0]);
  assert.equal(fns.EMBLEM_TEXT, "대한성공회");
});

test("십자가의 경로는 시작 화면(index.html #launch-screen)의 SVG와 같다", () => {
  const html = fs.readFileSync(path.resolve(__dirname, "../../index.html"), "utf8");
  const svg = html.match(/<div id="launch-screen"[^>]*>\s*(<svg\b[\s\S]*?<\/svg>)/)?.[1] ?? "";
  const launch = [...svg.matchAll(/\sd="([^"]+)"/g)].map((m) => m[1]);
  const code = JSON.parse(SOURCE.match(/const CROSS_PATHS = Object\.freeze\((\[[\s\S]*?\])\);/)?.[1] ?? "[]");
  assert.equal(launch.length, 2);
  // 시작 화면의 십자가가 바뀌면 경로를 옮기고 잉크 상자 CROSS_INK도 다시 잰다(「대한성공회」의 폭이 그 폭이다)
  assert.deepEqual(code, launch, "index.html의 십자가가 바뀌었다: CROSS_PATHS를 옮기고 CROSS_INK를 다시 잰다");
});
