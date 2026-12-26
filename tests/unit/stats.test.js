// ── Unit tests for js/app/stats.js ──────────────────────────────────────────
// Run with: node --test tests/unit/stats.test.js
//
// Runs the STATS_MODEL block in node:vm (same approach as profile-menu.test.js). ADR-102 §8, §9, 설계 reading-grid §12, §13.

import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SOURCE = fs.readFileSync(path.resolve(__dirname, "../../js/app/stats.js"), "utf8");

function extractBlock(name, source) {
  const begin = `// ── BEGIN ${name} ──`;
  const end = `// ── END ${name} ──`;
  const startIdx = source.indexOf(begin);
  const endIdx = source.indexOf(end);
  if (startIdx < 0 || endIdx < 0) throw new Error(`marker block ${name} not found`);
  return source.slice(startIdx, endIdx + end.length);
}

const ctx = vm.createContext({ Object, Array, Number, String, Math, Date });
vm.runInContext(
  `${extractBlock("STATS_MODEL", SOURCE)}
   this.fns = { STATUS_TEXT, RETRY_TEXT, groupDigits, percentLabel, doneDateLabel, ordinal, finishedLine, canvasLabel, numberRows, bookLines,
     decideAgain, CELL_STATE, ZOOM_TEXT, cellPlace, cellLine, cellSpoken, readDateLabel, readState };`,
  ctx,
  { filename: "stats.js" },
);
const fns = ctx.fns;
const plain = (v) => JSON.parse(JSON.stringify(v));

test("percentLabel: 소수점 아래 한 자리. 한 칸이라도 읽었으면 0.1% 아래로, 다 읽기 전에는 100.0%로 보이지 않는다", () => {
  assert.equal(fns.percentLabel(12134, 35482), "34.2%");
  assert.equal(fns.percentLabel(0, 35482), "0.0%");
  assert.equal(fns.percentLabel(1, 35482), "0.1%");
  assert.equal(fns.percentLabel(35481, 35482), "99.9%");
  assert.equal(fns.percentLabel(35482, 35482), "100.0%");
  assert.equal(fns.percentLabel(5, 0), "0.0%");
});

test("groupDigits: 세 자리마다 쉼표", () => {
  assert.equal(fns.groupDigits(35482), "35,482");
  assert.equal(fns.groupDigits(999), "999");
  assert.equal(fns.groupDigits(1234567), "1,234,567");
});

test("doneDateLabel: 보는 기기의 날짜로 「YYYY년 M월 D일」", () => {
  const sec = Math.floor(new Date(2026, 11, 24, 12, 0, 0).getTime() / 1000);
  assert.equal(fns.doneDateLabel(sec), "2026년 12월 24일");
});

test("finishedLine: 「N번째 완독 그림입니다.」, 1은 「첫 번째」", () => {
  assert.equal(fns.finishedLine(1), "첫 번째 완독 그림입니다. 다음 회차를 읽기 시작하면 새 그림이 나옵니다.");
  assert.equal(fns.finishedLine(3), "3번째 완독 그림입니다. 다음 회차를 읽기 시작하면 새 그림이 나옵니다.");
});

test("canvasLabel: 이번 회차의 칸 수와 비율, 그림이 없으면 그 사실, 완독 직후면 그 회차의 그림 전체", () => {
  assert.equal(fns.canvasLabel({ read: 12134, total: 35482, picture: true }),
    "성서 읽기 그림. 이번 회차 35,482칸 가운데 12,134칸(34.2%)을 읽었습니다.");
  assert.equal(fns.canvasLabel({ read: 0, total: 35482, picture: false }),
    "성서 읽기 그림. 이번 회차 35,482칸 가운데 0칸(0.0%)을 읽었습니다. 아직 그림을 받지 않았습니다.");
  assert.equal(fns.canvasLabel({ read: 0, total: 35482, picture: true, finished: 2 }),
    "성서 읽기 그림. 2번째 완독 그림 전체입니다. 이번 회차 35,482칸 가운데 0칸(0.0%)을 읽었습니다.");
});

test("numberRows: 완독 횟수, 최근 완독일(있을 때만), 이번 회차", () => {
  const sec = Math.floor(new Date(2026, 11, 24, 12).getTime() / 1000);
  assert.deepEqual(plain(fns.numberRows({ throughs: 2, done: sec, read: 1, total: 4 })), [
    { label: "완독", value: "2회" }, { label: "최근 완독", value: "2026년 12월 24일" }, { label: "이번 회차", value: "25.0%" },
  ]);
  assert.deepEqual(plain(fns.numberRows({ throughs: 1, done: null, read: 0, total: 4 })).map((r) => r.label), ["완독", "이번 회차"],
    "이 기능 전에 마친 회차는 날을 모른다");
  assert.deepEqual(plain(fns.numberRows({ throughs: 0, done: sec, read: 0, total: 4 })).map((r) => r.label), ["완독", "이번 회차"]);
});

test("bookLines: 책 이름과 이번 회차의 비율", () => {
  const names = { gen: "창세기", exod: "출애굽기" };
  assert.deepEqual(plain(fns.bookLines([{ id: "gen", read: 1533, total: 1533 }, { id: "exod", read: 0, total: 1213 }], (id) => names[id])),
    ["창세기 100.0%", "출애굽기 0.0%"]);
});

test("STATUS_TEXT: 설계 §12 「상태마다 보이는 것」의 글", () => {
  assert.equal(fns.STATUS_TEXT.loading, "그림을 받고 있습니다.");
  assert.equal(fns.STATUS_TEXT.offline, "인터넷에 연결되면 이번 회차의 그림을 받습니다.");
  assert.equal(fns.STATUS_TEXT["sync-failed"], "동기화한 뒤에 그림을 받습니다.");
  assert.equal(fns.STATUS_TEXT["fetch-failed"], "그림을 받지 못했습니다.");
  assert.equal(fns.STATUS_TEXT["no-pictures"], "준비된 그림이 없습니다.");
  assert.equal(fns.STATUS_TEXT["units-failed"], "독서 여정을 불러오지 못했습니다.");
  assert.equal(fns.STATUS_TEXT.empty, "성서를 읽으면 그림이 드러납니다.");
  assert.equal(fns.RETRY_TEXT, "다시 시도");
});

test("decideAgain: 정하는 동안 미룬 다시 그리기는 실패 뒤에는 되풀이하지 않고, 그림 기록이 생겼거나 다른 화면이면 다시 정한다", () => {
  const again = (o) => fns.decideAgain(o);
  assert.equal(again({ sameScreen: true, kind: "picture", roundHasPicture: true }), true);
  assert.equal(again({ sameScreen: true, kind: "finished", roundHasPicture: false }), true, "합친 기록이 회차를 마쳤을 수 있다");
  assert.equal(again({ sameScreen: true, kind: "waiting", roundHasPicture: true }), true);
  for (const kind of ["sync-failed", "fetch-failed", "no-pictures", "offline", "stale"]) {
    assert.equal(again({ sameScreen: true, kind, roundHasPicture: false }), false, kind);
  }
  assert.equal(again({ sameScreen: true, kind: "sync-failed", roundHasPicture: true }), true, "다른 기기의 그림이 남았다(설계 §7 경우 2)");
  assert.equal(again({ sameScreen: true, kind: null, roundHasPicture: false }), false, "예외로 끝났다");
  assert.equal(again({ sameScreen: false, kind: "sync-failed", roundHasPicture: false }), true, "그사이 열린 다른 화면");
});

// ── 칸을 누른 결과(6단계, ADR-102 §8, 설계 §13) ──

test("cellPlace: 장 화면이 찍는 절 번호로 「책 장:절」, 번호가 장을 담으면(옮겨 실린 절) 그대로, 장 파일 전에는 「책 N장」", () => {
  assert.equal(fns.cellPlace("시편", 97, { num: "8", hasChapter: false }), "시편 97:8");
  assert.equal(fns.cellPlace("사무엘상", 3, { num: "8ㄱ", hasChapter: false }), "사무엘상 3:8ㄱ", "반절");
  assert.equal(fns.cellPlace("마카베오하", 1, { num: "8-9", hasChapter: false }), "마카베오하 1:8-9", "병합 절");
  assert.equal(fns.cellPlace("에스델", 1, { num: "(3)", hasChapter: false }), "에스델 1:(3)", "그리스어 추가 본문");
  assert.equal(fns.cellPlace("이사야", 40, { num: "41:6", hasChapter: true }), "이사야 41:6", "옮겨 실린 절");
  assert.equal(fns.cellPlace("시편", 97, null), "시편 97장");
});

test("cellLine: 「· 읽음」, 「· 아직 읽지 않음」", () => {
  assert.equal(fns.cellLine("시편 97:8", true), "시편 97:8 · 읽음");
  assert.equal(fns.cellLine("창세기 1:1", false), "창세기 1:1 · 아직 읽지 않음");
  assert.deepEqual(plain(fns.CELL_STATE), { read: "읽음", unread: "아직 읽지 않음" });
});

test("cellSpoken: 스크린 리더에는 쌍점과 괄호를 뜻으로 읽은 같은 내용(spokenVerseNumber의 결과를 받는다)", () => {
  assert.equal(fns.cellSpoken("시편", 97, { spoken: "8절", hasChapter: false }, true), "시편 97장 8절, 읽음");
  assert.equal(fns.cellSpoken("이사야", 40, { spoken: "41장 6절", hasChapter: true }, false), "이사야 41장 6절, 아직 읽지 않음");
  assert.equal(fns.cellSpoken("시편", 97, null, false), "시편 97장, 아직 읽지 않음");
});

test("ZOOM_TEXT: 확대 단추 셋의 이름", () => {
  assert.deepEqual(plain(fns.ZOOM_TEXT), { in: "확대", out: "축소", fit: "전체 보기" });
});

// ── 누른 칸의 읽은 날(이슈 #1235, 설계 §13) ──
const local = (y, m, d, h = 12) => Math.floor(new Date(y, m - 1, d, h).getTime() / 1000);

test("readDateLabel: 보는 기기의 날짜, 앞에 0을 붙이지 않는다", () => {
  assert.equal(fns.readDateLabel(local(2026, 12, 24)), "2026.12.24");
  assert.equal(fns.readDateLabel(local(2027, 3, 1, 0)), "2027.3.1");
});

test("cellLine과 cellSpoken: 읽은 날을 알면 붙이고, 모르면 「읽음」, 읽지 않은 칸에는 붙이지 않는다", () => {
  const day = local(2026, 12, 24);
  assert.equal(fns.cellLine("시편 97:8", true, day), "시편 97:8 · 2026.12.24 읽음");
  assert.equal(fns.cellLine("시편 97:8", true, null), "시편 97:8 · 읽음");
  assert.equal(fns.cellLine("시편 97:8", false, day), "시편 97:8 · 아직 읽지 않음");
  assert.equal(fns.cellSpoken("시편", 97, { spoken: "8절", hasChapter: false }, true, day), "시편 97장 8절, 2026년 12월 24일에 읽음");
  assert.equal(fns.cellSpoken("시편", 97, null, true, null), "시편 97장, 읽음");
  assert.equal(fns.cellSpoken("시편", 97, null, false, day), "시편 97장, 아직 읽지 않음");
});
