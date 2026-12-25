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
   this.fns = { LOG_ENTRY_MAX_SEC, EXPORT_SCALE, EXPORT_WIDTH, EXPORT_HEIGHT, EXPORT_NAME_MAX, roundSpan, periodLabel, durationLabel, exportTexts,
     exportName, exportLayout, exportFileName, deliverPng, CROSS_INK, CROSS_TONE, crossTone };`,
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

test("exportTexts: 제목, 작가와 연도, 이름, N번째 성서 완독, 기간, 시간", () => {
  const span = { round: 1, done: at(2026, 12, 24), start: at(2026, 3, 1), seconds: 86 * 3600 };
  assert.deepEqual(plain(fns.exportTexts({ span, title: " 돌아온 탕자 ", artist: "렘브란트", year: "1668년경", name: "  요한 " })), {
    title: "돌아온 탕자", by: "렘브란트, 1668년경", name: "요한", round: "첫 번째 성서 완독", period: "2026.3.1 – 2026.12.24 · 299일",
    time: "읽은 시간 약 86시간",
  });
  const later = fns.exportTexts({ span: { round: 3, done: at(2026, 12, 24), start: null, seconds: null }, title: "", artist: "", year: "1600년" });
  assert.deepEqual(plain(later), { title: "", by: "1600년", name: "", round: "3번째 성서 완독", period: "2026.12.24", time: "" });
});

test("exportName: 앞뒤 빈칸을 빼고 30자까지(프로필의 이름과 같다), 글이 아니면 빈 글", () => {
  assert.equal(fns.EXPORT_NAME_MAX, 30);
  assert.equal(fns.exportName("  홍길동 "), "홍길동");
  assert.equal(fns.exportName("가".repeat(40)), "가".repeat(30));
  assert.equal(fns.exportName("👨‍👩‍👧".repeat(2) + "a".repeat(40)).length > 0, true);
  assert.equal([...fns.exportName("😀".repeat(35))].length, 30, "글자(코드 포인트)로 센다");
  assert.equal(fns.exportName(null), "");
  assert.equal(fns.exportName("   "), "");
});

test("exportLayout: 한 장은 피드 4:5(2160×2700)이고 칸 8배의 그림이 가로 가운데, 글은 그 아래에 그림의 왼쪽 끝부터", () => {
  const full = { title: "a", by: "b", name: "c", round: "d", period: "e", time: "f" };
  const L = fns.exportLayout(157, 226, full);
  assert.equal(fns.EXPORT_SCALE, 8);
  assert.deepEqual([L.width, L.height], [fns.EXPORT_WIDTH, fns.EXPORT_HEIGHT]);
  assert.deepEqual([fns.EXPORT_WIDTH, fns.EXPORT_HEIGHT], [2160, 2700]);
  assert.equal(L.width * 5, L.height * 4, "4:5");
  assert.deepEqual([L.picWidth, L.picHeight, L.picX, L.picY], [1256, 1808, 452, 116]);
  assert.deepEqual(plain(L.lines.map((l) => l.key)), ["title", "by", "name", "round", "period", "time"]);
  for (let i = 1; i < L.lines.length; i++) assert.ok(L.lines[i].y > L.lines[i - 1].y);
  assert.ok(L.lines[0].y - 128 > L.picY + L.picHeight, "제목이 그림과 겹치지 않는다");
  assert.ok(L.lines.at(-1).y + 60 < L.height, "마지막 줄이 한 장 안에 있다");
  // 가장 작은 줄은 사진 앱(한 장을 390px로)에서도 피드(가로 1080px)에서도 11px 이상이다
  const smallest = Math.min(...L.lines.map((l) => l.size));
  assert.ok((smallest * 390) / L.width >= 11, `390px에서 ${((smallest * 390) / L.width).toFixed(1)}px`);
  assert.ok((smallest * 1080) / L.width >= 30.5, `1080px에서 ${((smallest * 1080) / L.width).toFixed(1)}px`);
  // iOS의 canvas 넓이 한도(16,777,216px)보다 작다
  assert.ok(L.width * L.height < 16_777_216);
  const integers = [L.picX, L.picY, L.width, L.height, ...L.lines.flatMap((l) => [l.y, l.size]), L.cross.x, L.cross.y, L.cross.w, L.cross.h];
  assert.ok(integers.every(Number.isInteger));
});

test("exportLayout: 이름이 없으면 그 줄을 두지 않고 완독 줄이 그 간격을 쓰며, 줄이 적으면 그림이 내려온다. 한 장의 크기는 그대로다", () => {
  const full = { title: "a", by: "b", name: "c", round: "d", period: "e", time: "f" };
  const L = fns.exportLayout(157, 226, full);
  const noName = fns.exportLayout(157, 226, { ...full, name: "" });
  assert.deepEqual(plain(noName.lines.map((l) => l.key)), ["title", "by", "round", "period", "time"]);
  const gapOf = (layout, key) => { const i = layout.lines.findIndex((l) => l.key === key); return layout.lines[i].y - layout.lines[i - 1].y; };
  assert.equal(gapOf(noName, "round"), gapOf(L, "name"));
  const short = fns.exportLayout(157, 226, { ...full, name: "", by: "", time: "" });
  assert.ok(short.picY > L.picY);
  assert.deepEqual([short.width, short.height], [2160, 2700]);
  // 칸이 아주 많으면 위 여백을 지키고 한 장을 늘린다(4:5보다 길어진다)
  const tall = fns.exportLayout(157, 300, full);
  assert.equal(tall.picY, 96);
  assert.ok(tall.height > 2700 && tall.lines.at(-1).y < tall.height);
});

test("exportLayout: 십자가는 그림 안의 오른쪽 아래 구석이고 높이는 그림의 8%, 잉크의 오른쪽 끝과 아래 끝에서 그림 폭의 2.5%", () => {
  const L = fns.exportLayout(157, 226, { title: "a", by: "", name: "", round: "d", period: "e", time: "" });
  const C = L.cross;
  assert.equal(C.h, Math.round(1808 * 0.08));
  assert.ok(Math.abs(C.w / C.h - fns.CROSS_INK.w / fns.CROSS_INK.h) < 0.01);
  const m = Math.round(1256 * 0.025);
  assert.equal(C.x + C.w, L.picX + L.picWidth - m, "잉크의 오른쪽 끝");
  assert.equal(C.y + C.h, L.picY + L.picHeight - m, "잉크의 아래 끝");
  assert.ok(C.x > L.picX && C.y > L.picY, "그림 안");
  // 밝기를 잴 칸: 잉크의 상자에 여백을 더한 구석
  assert.deepEqual(plain(C.cells), { x: Math.floor((C.x - m - L.picX) / 8), y: Math.floor((C.y - m - L.picY) / 8) });
  assert.ok(C.cells.x > 100 && C.cells.y > 180 && C.cells.x < 157 && C.cells.y < 226);
});

test("crossTone: 구석의 밝기 평균이 0.5 미만이면 밝게, 0.5 이상이면 어둡게(가운데는 어둡게), 투명한 칸은 세지 않는다", () => {
  const W = 10, H = 10;
  const fill = (rgb, alpha = 255) => { const a = new Uint8ClampedArray(W * H * 4); for (let i = 0; i < W * H; i++) a.set([...rgb, alpha], i * 4); return a; };
  const dark = fns.crossTone(fill([25, 20, 15]), W, H, { x: 6, y: 6 });
  assert.equal(dark.light, true);
  assert.ok(dark.lum < 0.1);
  assert.equal(fns.crossTone(fill([240, 235, 220]), W, H, { x: 6, y: 6 }).light, false);
  // 경계: 회색 128은 0.502라 어둡게, 127은 0.498이라 밝게
  assert.equal(fns.crossTone(fill([128, 128, 128]), W, H, { x: 0, y: 0 }).light, false);
  assert.equal(fns.crossTone(fill([127, 127, 127]), W, H, { x: 0, y: 0 }).light, true);
  // 구석만 본다: 왼쪽 위가 밝아도 오른쪽 아래가 어두우면 밝게
  const split = fill([250, 250, 250]);
  for (let y = 6; y < H; y++) for (let x = 6; x < W; x++) split.set([10, 10, 10, 255], (y * W + x) * 4);
  assert.equal(fns.crossTone(split, W, H, { x: 6, y: 6 }).light, true);
  // 얼룩덜룩한 구석은 평균으로: 검은 칸과 흰 칸이 반반이면 0.5라 어둡게
  const mottled = fill([0, 0, 0]);
  for (let i = 0; i < W * H; i += 2) mottled.set([255, 255, 255, 255], i * 4);
  assert.equal(fns.crossTone(mottled, W, H, { x: 0, y: 0 }).light, false);
  // 투명한 칸만이면 종이 위라 어둡게, 밝기는 없다
  assert.deepEqual(plain(fns.crossTone(fill([0, 0, 0], 0), W, H, { x: 0, y: 0 })), { lum: null, light: false });
  assert.deepEqual(plain(fns.CROSS_TONE), { light: "#f5f5f5", dark: "#141414", alpha: 0.7, threshold: 0.5 });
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

// ── 시작 화면의 십자가 ──

test("십자가의 경로는 시작 화면(index.html #launch-screen)의 SVG와 같다", () => {
  const html = fs.readFileSync(path.resolve(__dirname, "../../index.html"), "utf8");
  const svg = html.match(/<div id="launch-screen"[^>]*>\s*(<svg\b[\s\S]*?<\/svg>)/)?.[1] ?? "";
  const launch = [...svg.matchAll(/\sd="([^"]+)"/g)].map((m) => m[1]);
  const code = JSON.parse(SOURCE.match(/const CROSS_PATHS = Object\.freeze\((\[[\s\S]*?\])\);/)?.[1] ?? "[]");
  assert.equal(launch.length, 2);
  // 시작 화면의 십자가가 바뀌면 경로를 옮기고 잉크 상자 CROSS_INK도 다시 잰다(「대한성공회」의 폭이 그 폭이다)
  assert.deepEqual(code, launch, "index.html의 십자가가 바뀌었다: CROSS_PATHS를 옮기고 CROSS_INK를 다시 잰다");
});
