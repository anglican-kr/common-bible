// ── js/app/profile-menu.js: 프로필 단추의 글자와 메뉴 맨 아래의 줄(ADR-092 §1, §4) ──
// Run with: node --test tests/unit/profile-menu.test.js
//
// Runs the PROFILE_MODEL block in node:vm, the same BEGIN/END marker slice approach as home.test.js.

import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const SRC = fs.readFileSync(path.resolve(__dirname, "../../js/app/profile-menu.js"), "utf8");

function extractBlock(name, source) {
  const begin = `// ── BEGIN ${name} ──`;
  const end = `// ── END ${name} ──`;
  const startIdx = source.indexOf(begin);
  const endIdx = source.indexOf(end);
  if (startIdx < 0 || endIdx < 0) throw new Error(`marker block ${name} not found`);
  return source.slice(startIdx, endIdx + end.length);
}

const ctx = {};
vm.createContext(ctx);
vm.runInContext(`${extractBlock("PROFILE_MODEL", SRC)}\nthis.fns = { profileInitial, aboutLines, menuRows };`, ctx, { filename: "profile-menu.js" });
const F = ctx.fns;
const plain = (v) => JSON.parse(JSON.stringify(v));

test("profileInitial: 이메일의 첫 글자를 대문자로, 없으면 빈 글자(사람 아이콘)다(ADR-092 §1)", () => {
  assert.equal(F.profileInitial("joseph@example.com"), "J");
  assert.equal(F.profileInitial("  maria@example.com"), "M");
  assert.equal(F.profileInitial("9lives@example.com"), "9");
  // 터키어 로캘에서도 i는 I다(로캘을 고정한다)
  assert.equal(F.profileInitial("ilyas@example.com"), "I");
  for (const none of [null, undefined, "", "   "]) assert.equal(F.profileInitial(none), "", String(none));
});

test("profileInitial: 첫 글자가 두 단위로 된 문자여도 한 글자다", () => {
  assert.equal(F.profileInitial("𝒜lice@example.com"), "𝒜");
});

test("aboutLines: 앱 줄만 링크이고, 서비스와 성서의 저작권, 데이터 줄의 차례다(ADR-092 §4)", () => {
  const footer = { lines: ["Via Media 3.0.0.4", "데이터 2026.12.23.1"], href: "https://github.com/anglican-kr/common-bible/releases/tag/3.0.0.4" };
  assert.deepEqual(plain(F.aboutLines(footer)), {
    app: { lead: "© 대한성공회, ", text: "Via Media 3.0.0.4", href: footer.href },
    bible: "© 대한성서공회, 공동번역성서 개정판",
    data: ["데이터 2026.12.23.1"],
  });
});

test("aboutLines: 데이터 버전을 모르면 데이터 줄이 없다", () => {
  const footer = { lines: ["Via Media"], href: "https://github.com/anglican-kr/common-bible/releases" };
  assert.deepEqual(plain(F.aboutLines(footer)).data, []);
});

test("menuRows: 「독서 여정」, 「전례독서 알림」, 「설정」의 차례이고 연결한 사람과 연결하지 않은 사람 모두에게 있다(ADR-102 §1, ADR-109 §7)", () => {
  const rows = (connected) => JSON.parse(JSON.stringify(F.menuRows(connected)));
  assert.deepEqual(rows(true), [{ href: "/stats", label: "독서 여정" }, { href: "/settings/reminders", label: "전례독서 알림" }, { href: "/settings", label: "설정" }]);
  assert.deepEqual(rows(false), [
    { href: "/profile", label: "프로필 편집" }, { href: "/stats", label: "독서 여정" }, { href: "/settings/reminders", label: "전례독서 알림" }, { href: "/settings", label: "설정" },
  ]);
});

test("menuRows: 설치할 수 있으면 「앱 설치」가 맨 위, 「프로필 편집」 위다(ADR-092 §2)", () => {
  const rows = (connected) => JSON.parse(JSON.stringify(F.menuRows(connected, true)));
  assert.deepEqual(rows(false)[0], { install: true, label: "앱 설치" });
  assert.deepEqual(rows(false).map((r) => r.label), ["앱 설치", "프로필 편집", "독서 여정", "전례독서 알림", "설정"]);
  assert.deepEqual(rows(true).map((r) => r.label), ["앱 설치", "독서 여정", "전례독서 알림", "설정"]);
});
