// ── Unit tests for js/app/diagnostics.js ────────────────────────────────────
// Run with: node --test tests/unit/diagnostics.test.js
//
// 설정 「디버그 모드」의 「보내기」가 만드는 진단 정보(ADR-077 §4, §5). The module is a leaf ES module that touches nothing at load,
// so it is imported as is; the browser's share sheet and clipboard come in as a fake navigator.
//
// Coverage:
//   - buildReport: 첫 줄(받는 쪽이 나누는 제목), 머리(빌드, 만든 때, 기기, 홈 화면 앱), 세 기록의 차례, 빈 기록은 「(없음)」,
//     드라이브 확인(dev 호스트)의 결과는 했을 때만 맨 끝 절
//   - scrubReport: 이메일 주소, Google의 접근 토큰과 갱신 토큰, Bearer 뒤의 값, 주소의 access_token= 같은 값을 가린다.
//     기록의 다른 글(장, 시각, 주소의 경로)은 그대로 둔다
//   - reportFileName, reportTime: 앱 이름과 기기 시각의 만든 때만
//   - sendReport: 공유 창으로 보냈다, 닫았다, 파일을 공유할 수 없어 복사했다, 공유가 거절되어 복사했다, 복사도 거절되었다

import test from "node:test";
import assert from "node:assert/strict";

const { buildReport, startupTimes, scrubReport, reportFileName, reportTime, sendReport, REPORT_TITLE, SHARE_TEXT, HELP_ADDRESS } =
  await import("../../js/app/diagnostics.js");

// Local components, so the cases read the same in any time zone.
const NOW = new Date(2026, 11, 11, 18, 5, 42);

const PARTS = {
  now: NOW,
  build: "Via Media 2.3.18.6 · 데이터 2026.12.09.1",
  device: "Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X)",
  standalone: true,
  play: "재생 기록 …\n17:42:15.004 [a1b2] 장 넣기 mat-2 | 0.0/412.3 멈춤 | 보임\n",
  sync: "=== Sync Debug Log ===\n[+  0.000s] INIT\n",
  screen: "화면 진단 …\ninner 402x874\n",
};

test("buildReport: 첫 줄은 받는 쪽이 나누는 제목이고, 머리 다음에 세 기록이 차례로 온다", () => {
  const lines = buildReport(PARTS).split("\n");
  assert.equal(lines[0], REPORT_TITLE);
  assert.equal(lines[0], "Via Media 진단 정보");
  assert.equal(lines[1], "빌드 Via Media 2.3.18.6 · 데이터 2026.12.09.1");
  assert.equal(lines[2], "만든 때 2026-12-11 18:05");
  assert.equal(lines[3], "기기 Mozilla/5.0 (iPhone; CPU iPhone OS 27_2 like Mac OS X), 홈 화면 앱");
  const at = (h) => lines.indexOf(h);
  assert.ok(at("== 재생 기록 ==") > 3);
  assert.ok(at("== 재생 기록 ==") < at("== 동기화 기록 =="));
  assert.ok(at("== 동기화 기록 ==") < at("== 화면 진단 정보 =="));
  assert.equal(lines[at("== 재생 기록 ==") + 2], "17:42:15.004 [a1b2] 장 넣기 mat-2 | 0.0/412.3 멈춤 | 보임");
});

test("buildReport: 홈 화면 앱이 아니면 기기 줄에 적지 않고, 빈 기록은 「(없음)」이다", () => {
  const text = buildReport({ ...PARTS, standalone: false, play: "", sync: "  \n", screen: "" });
  assert.match(text, /^기기 Mozilla\/5\.0 \(iPhone; CPU iPhone OS 27_2 like Mac OS X\)$/m);
  assert.equal(text.split("(없음)").length - 1, 3);
});

test("buildReport: 드라이브 확인을 했으면 그 결과가 맨 끝 절이고, 하지 않았으면 그 절이 없다", () => {
  const without = buildReport(PARTS);
  assert.ok(!without.includes("== 드라이브 확인 =="));
  assert.equal(buildReport({ ...PARTS, drive: " \n" }), without);
  const lines = buildReport({ ...PARTS, drive: "시작 21:05:00\n계정 정보 http:200 120ms sub:있음(숫자 21자)\n" }).split("\n");
  const at = lines.indexOf("== 드라이브 확인 ==");
  assert.ok(at > lines.indexOf("== 화면 진단 정보 =="));
  assert.deepEqual(lines.slice(at + 1), ["시작 21:05:00", "계정 정보 http:200 120ms sub:있음(숫자 21자)", ""]);
});

test("buildReport: 기록에 섞인 이메일 주소와 토큰을 가린다(ADR-077 §5)", () => {
  const text = buildReport({ ...PARTS, sync: "[+  1.0s] REFRESH_TOKEN_SAVE_FAIL reason:user someone@anglican.kr ya29.a0AfB_secret" });
  assert.ok(!text.includes("someone"));
  assert.ok(!text.includes("ya29"));
  assert.match(text, /reason:user \[이메일\] \[토큰\]/);
});

test("scrubReport: 이메일 주소, Google 토큰, Bearer 뒤의 값, 주소의 토큰 값을 가린다", () => {
  assert.equal(scrubReport("from a.b-c+d@mail.example.co.kr."), "from [이메일].");
  assert.equal(scrubReport("t ya29.a0AfB_x-y.z r 1//0gAbC-def_ghi"), "t [토큰] r [토큰]");
  assert.equal(scrubReport("Authorization: Bearer abc.DEF-123_~+/="), "Authorization: Bearer [토큰]");
  assert.equal(
    scrubReport("https://oauth2.googleapis.com/x?access_token=AAA&state=1#id_token=BBB&refresh_token=CCC"),
    "https://oauth2.googleapis.com/x?access_token=[토큰]&state=1#id_token=[토큰]&refresh_token=[토큰]",
  );
  assert.equal(scrubReport("/?code=4/0AXyz&scope=drive"), "/?code=[토큰]&scope=drive");
});

test("scrubReport: 기록의 다른 글은 그대로 둔다", () => {
  const kept = "17:49:07.311 [a1b2] 장 끝, 다음 장 mat-3 play() 됨 | 가려짐\n주소: /mat/3 safe 62 top header#app-header";
  assert.equal(scrubReport(kept), kept);
});

test("reportFileName, reportTime: 앱 이름과 기기 시각의 만든 때만 쓴다", () => {
  assert.equal(reportFileName(NOW), "Via-Media-진단-20261211-1805.txt");
  assert.equal(reportTime(new Date(2027, 0, 2, 3, 4)), "2027-01-02 03:04");
});

test("SHARE_TEXT: 제목으로 시작하고 받는 곳을 적는다", () => {
  assert.equal(HELP_ADDRESS, "help@anglican.kr");
  assert.ok(SHARE_TEXT.startsWith(REPORT_TITLE));
  assert.match(SHARE_TEXT, /help@anglican\.kr로 보내 주세요\.$/);
});

/** A File stand-in: what the share sheet receives. */
class FakeFile {
  constructor(parts, name, opts) {
    this.parts = parts;
    this.name = name;
    this.type = opts?.type;
  }
}

function fakeNavigator({ canShare = true, share = async () => {}, writeText = async () => {} } = {}) {
  const calls = { shared: [], copied: [] };
  return {
    calls,
    navigator: {
      canShare: () => canShare,
      share: async (data) => { calls.shared.push(data); return share(data); },
      clipboard: { writeText: async (t) => { calls.copied.push(t); return writeText(t); } },
    },
  };
}

test("sendReport: 공유 창에 파일과 글을 넘기고 보냈으면 shared", async () => {
  const f = fakeNavigator();
  const result = await sendReport("본문", "Via-Media-진단-20261211-1805.txt", { navigator: f.navigator, File: FakeFile });
  assert.equal(result, "shared");
  assert.equal(f.calls.shared.length, 1);
  const data = f.calls.shared[0];
  assert.equal(data.files[0].name, "Via-Media-진단-20261211-1805.txt");
  assert.equal(data.files[0].type, "text/plain");
  assert.deepEqual(data.files[0].parts, ["본문"]);
  assert.equal(data.text, SHARE_TEXT);
  assert.equal(f.calls.copied.length, 0);
});

test("sendReport: 공유 창을 닫으면 cancelled이고 복사하지 않는다", async () => {
  const abort = Object.assign(new Error("Share canceled"), { name: "AbortError" });
  const f = fakeNavigator({ share: async () => { throw abort; } });
  assert.equal(await sendReport("본문", "a.txt", { navigator: f.navigator, File: FakeFile }), "cancelled");
  assert.equal(f.calls.copied.length, 0);
});

test("sendReport: 파일을 공유할 수 없거나 공유가 거절되면 복사한다", async () => {
  const noFiles = fakeNavigator({ canShare: false });
  assert.equal(await sendReport("본문", "a.txt", { navigator: noFiles.navigator, File: FakeFile }), "copied");
  assert.deepEqual(noFiles.calls.copied, ["본문"]);
  assert.equal(noFiles.calls.shared.length, 0);

  const refused = Object.assign(new Error("gesture"), { name: "NotAllowedError" });
  const blocked = fakeNavigator({ share: async () => { throw refused; } });
  assert.equal(await sendReport("본문", "a.txt", { navigator: blocked.navigator, File: FakeFile }), "copied");

  const noShare = { navigator: { clipboard: { writeText: async () => {} } }, File: FakeFile };
  assert.equal(await sendReport("본문", "a.txt", noShare), "copied");
});

test("sendReport: 복사도 거절되면 manual", async () => {
  const f = fakeNavigator({ canShare: false, writeText: async () => { throw new Error("denied"); } });
  assert.equal(await sendReport("본문", "a.txt", { navigator: f.navigator, File: FakeFile }), "manual");
});

/** @param {Record<string, number>} marks @param {Array<[string, number]>} resources @param {string} [type] */
function perfStub(marks, resources, type) {
  return {
    getEntriesByName: (name) => (name in marks ? [{ name, startTime: marks[name] }] : []),
    getEntriesByType: (kind) => (kind === "navigation" ? (type ? [{ type }] : [])
      : resources.map(([name, startTime]) => ({ name, startTime }))),
  };
}

test("startupTimes: 첫 페인트, 첫 화면, 시작 화면 끝과, 첫 화면까지 받은 앱의 JS 파일 수를 한 줄에 적는다", () => {
  const perf = perfStub({ "first-contentful-paint": 180.4, "app-first-screen": 862.6, "app-launch-done": 901 }, [
    ["https://viamedia.anglican.kr/js/app.js", 30], ["https://viamedia.anglican.kr/js/app/home.js?v=1", 40],
    ["https://viamedia.anglican.kr/css/style.css", 20], ["https://www.googletagmanager.com/gtag/js?id=G-1", 25],
    ["https://viamedia.anglican.kr/js/app/diagnostics.js", 5000],
  ], "navigate");
  assert.equal(startupTimes(perf, true),
    "시작: 첫 페인트 180ms, 첫 화면 863ms, 시작 화면 끝 901ms, JS 파일 2개, navigate, 서비스 워커 있음");
});

test("startupTimes: 브라우저가 알려 주지 않는 값은 「?」이고, 읽던 주소는 담지 않는다", () => {
  const line = startupTimes(perfStub({}, [["https://viamedia.anglican.kr/data/bible/ps-119.json", 10], ["blob:x", 11]]), false);
  assert.equal(line, "시작: 첫 페인트 ?, 첫 화면 ?, 시작 화면 끝 ?, JS 파일 0개, ?, 서비스 워커 없음");
});
