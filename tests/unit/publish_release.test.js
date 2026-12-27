// ── scripts/publish_release.sh: 배포가 끝난 커밋에 태그와 GitHub Release를 만든다 ──
// Run with: node --test tests/unit/publish_release.test.js
//
// The script talks to GitHub only through `gh api`. Each test puts a stub `gh` at the front of PATH: it answers
// "METHOD endpoint" from a JSON table (status and body; 404 prints GitHub's body and gh's error line and exits 1,
// as the real gh does) and appends every call's arguments and stdin to a log, which the tests read back.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SCRIPT = path.join(ROOT, "scripts/publish_release.sh");
const REPO = "anglican-kr/common-bible";
const COMMIT = "a".repeat(40);
const OTHER = "b".repeat(40);
const TAG_OBJ = "c".repeat(40);

const STUB = `#!/usr/bin/env node
const fs = require("node:fs");
const dir = process.env.GH_STUB_DIR;
const args = process.argv.slice(2);
let method = "GET", endpoint = null, readStdin = false;
for (let i = 1; i < args.length; i++) {
  const a = args[i];
  if (a === "--method" || a === "-X") method = args[++i];
  else if (a === "--input") readStdin = args[++i] === "-";
  else if (["-f", "-F", "--raw-field", "--field", "-H", "--header", "-q", "--jq"].includes(a)) i++;
  else if (!a.startsWith("-") && endpoint === null) endpoint = a;
}
const stdin = readStdin ? fs.readFileSync(0, "utf8") : null;
fs.appendFileSync(dir + "/calls.jsonl", JSON.stringify({ args, method, endpoint, stdin }) + "\\n");
const table = JSON.parse(fs.readFileSync(dir + "/responses.json", "utf8"));
const key = method + " " + endpoint;
const r = table[key];
if (!r) { process.stderr.write("stub: unexpected call " + key + "\\n"); process.exit(1); }
process.stdout.write(JSON.stringify(r.body ?? {}));
if (r.status >= 400) {
  process.stderr.write("gh: " + (r.body?.message ?? "error") + " (HTTP " + r.status + ")\\n");
  process.exit(1);
}
`;

const NOTES = "전례독서 화면에서 밤기도를 드릴 수 있습니다.\n둘째 줄입니다.\n\n### 새 기능\n\n- 밤기도 탭 $(touch PWNED) `id`\n";

const notFound = { status: 404, body: { message: "Not Found", status: "404" } };
const refTo = (sha) => ({ status: 200, body: { ref: "refs/tags/x", object: { type: "tag", sha } } });
const tagObjTo = (sha) => ({ status: 200, body: { sha: TAG_OBJ, object: { type: "commit", sha } } });
const created = { status: 201, body: { sha: TAG_OBJ } };

/** Runs the script with a stub gh answering `responses`; returns exit code, output and the recorded calls. */
function run(args, responses, { notes = NOTES, env = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "publish-release-"));
  try {
    const bin = path.join(dir, "bin");
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "gh"), STUB, { mode: 0o755 });
    fs.writeFileSync(path.join(dir, "responses.json"), JSON.stringify(responses));
    const notesFile = path.join(dir, "notes.md");
    fs.writeFileSync(notesFile, notes);
    const argv = args.map((a) => (a === "@NOTES" ? notesFile : a));
    const r = spawnSync("bash", [SCRIPT, ...argv], {
      cwd: dir,
      encoding: "utf8",
      env: {
        PATH: `${bin}:${process.env.PATH}`,
        HOME: dir,
        GH_STUB_DIR: dir,
        GH_TOKEN: "test-token",
        GITHUB_REPOSITORY: REPO,
        ...env,
      },
    });
    const log = path.join(dir, "calls.jsonl");
    const calls = fs.existsSync(log)
      ? fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l))
      : [];
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, calls, pwned: fs.existsSync(path.join(dir, "PWNED")) };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const writes = (calls) => calls.filter((c) => c.method !== "GET").map((c) => `${c.method} ${c.endpoint}`);
const payload = (calls, endpoint) => {
  const c = calls.find((x) => x.method === "POST" && x.endpoint === endpoint);
  assert.ok(c, `POST ${endpoint} 호출이 없다`);
  return JSON.parse(c.stdin);
};

const R = `repos/${REPO}`;
const absent = (tag) => ({
  [`GET ${R}/git/ref/tags/${tag}`]: notFound,
  [`GET ${R}/releases/tags/${tag}`]: notFound,
  [`POST ${R}/git/tags`]: created,
  [`POST ${R}/git/refs`]: { status: 201, body: { ref: `refs/tags/${tag}` } },
  [`POST ${R}/releases`]: { status: 201, body: { html_url: "https://example.invalid/r" } },
});

// ── 태그와 Release를 새로 만든다 ──

test("태그와 Release가 없으면 둘 다 만든다", () => {
  const r = run(["2.3.13", COMMIT, "final", "@NOTES", "제목"], absent("2.3.13"));
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(writes(r.calls), [`POST ${R}/git/tags`, `POST ${R}/git/refs`, `POST ${R}/releases`]);
  const tag = payload(r.calls, `${R}/git/tags`);
  assert.equal(tag.tag, "2.3.13");
  assert.equal(tag.object, COMMIT);
  assert.equal(tag.type, "commit");
  assert.equal(tag.tagger, undefined);
  assert.deepEqual(payload(r.calls, `${R}/git/refs`), { ref: "refs/tags/2.3.13", sha: TAG_OBJ });
  const rel = payload(r.calls, `${R}/releases`);
  assert.equal(rel.tag_name, "2.3.13");
  assert.equal(rel.name, "2.3.13");
  assert.equal(rel.body, NOTES);
  assert.equal(r.pwned, false);
});

test("pre는 prerelease로 만든다", () => {
  const r = run(["2.3.13.1", COMMIT, "pre", "@NOTES"], absent("2.3.13.1"));
  assert.equal(r.status, 0, r.stderr);
  const tag = payload(r.calls, `${R}/git/tags`);
  assert.equal(
    tag.message,
    "2.3.13.1 pre-release\n\n전례독서 화면에서 밤기도를 드릴 수 있습니다.\n둘째 줄입니다.\n",
  );
  const rel = payload(r.calls, `${R}/releases`);
  assert.equal(rel.prerelease, true);
  assert.equal(rel.name, "2.3.13.1");
  assert.notEqual(rel.make_latest, "true");
});

test("pre는 노트의 비교 링크를 이 빌드의 태그로 바꾸고, final은 그대로 둔다", () => {
  // 정식 태그 2.3.13은 운영 배포가 끝나야 생긴다. pre-release의 링크는 이 빌드의 태그를 가리켜야 열린다(PR #952 리뷰).
  const base = `https://github.com/${REPO}/compare/2.3.12...`;
  const notes = [
    "요약입니다.",
    "",
    `**전체 변경 내역**: ${base}2.3.13`,
    `- 괄호 안 (${base}2.3.13) 끝`,
    `- 이미 빌드 태그 ${base}2.3.13.1`,
    `- 다른 버전 ${base}2.3.130`,
    `- 링크가 아닌 2.3.12...2.3.13`,
    "",
  ].join("\n");
  const pre = run(["2.3.13.4", COMMIT, "pre", "@NOTES"], absent("2.3.13.4"), { notes });
  assert.equal(pre.status, 0, pre.stderr);
  assert.equal(
    payload(pre.calls, `${R}/releases`).body,
    notes.replace(`: ${base}2.3.13\n`, `: ${base}2.3.13.4\n`).replace(`(${base}2.3.13)`, `(${base}2.3.13.4)`),
  );
  assert.equal(payload(pre.calls, `${R}/git/tags`).message, "2.3.13.4 pre-release\n\n요약입니다.\n", "태그 메시지는 그대로");
  const final = run(["2.3.13", COMMIT, "final", "@NOTES", "제목"], absent("2.3.13"), { notes });
  assert.equal(final.status, 0, final.stderr);
  assert.equal(payload(final.calls, `${R}/releases`).body, notes);
});

test("final은 최신으로 만든다", () => {
  const r = run(["2.3.13", COMMIT, "final", "@NOTES", "제목"], absent("2.3.13"));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(payload(r.calls, `${R}/git/tags`).message.split("\n")[0], "2.3.13 — 제목");
  const rel = payload(r.calls, `${R}/releases`);
  assert.equal(rel.prerelease, false);
  assert.equal(rel.make_latest, "true");
});

test("MAKE_LATEST=false면 final을 최신으로 만들지 않는다", () => {
  // 2.4.x(bible.anglican.kr)의 정식 Release를 손으로 만들 때 3.x의 Release가 「Latest」로 남게 한다(ADR-114 §5).
  const r = run(["2.4.4", COMMIT, "final", "@NOTES", "제목"], absent("2.4.4"), { env: { MAKE_LATEST: "false" } });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(writes(r.calls), [`POST ${R}/git/tags`, `POST ${R}/git/refs`, `POST ${R}/releases`]);
  assert.equal(payload(r.calls, `${R}/git/tags`).message.split("\n")[0], "2.4.4 — 제목");
  const rel = payload(r.calls, `${R}/releases`);
  assert.equal(rel.prerelease, false);
  assert.equal(rel.make_latest, "false");
  const explicit = run(["2.3.13", COMMIT, "final", "@NOTES"], absent("2.3.13"), { env: { MAKE_LATEST: "true" } });
  assert.equal(explicit.status, 0, explicit.stderr);
  assert.equal(payload(explicit.calls, `${R}/releases`).make_latest, "true");
  const pre = run(["2.4.4.1", COMMIT, "pre", "@NOTES"], absent("2.4.4.1"), { env: { MAKE_LATEST: "false" } });
  assert.equal(pre.status, 0, pre.stderr);
  assert.equal(payload(pre.calls, `${R}/releases`).make_latest, "false");
});

test("final에 제목이 없으면 태그 메시지의 첫 줄은 태그뿐이다", () => {
  const r = run(["2.3.13", COMMIT, "final", "@NOTES"], absent("2.3.13"));
  assert.equal(r.status, 0, r.stderr);
  assert.equal(payload(r.calls, `${R}/git/tags`).message.split("\n")[0], "2.3.13");
});

// ── 태그가 이미 있을 때 ──

test("태그가 같은 커밋에 있으면 Release만 만든다", () => {
  const responses = {
    ...absent("2.3.13"),
    [`GET ${R}/git/ref/tags/2.3.13`]: refTo(TAG_OBJ),
    [`GET ${R}/git/tags/${TAG_OBJ}`]: tagObjTo(COMMIT),
  };
  const r = run(["2.3.13", COMMIT, "final", "@NOTES", "제목"], responses);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(writes(r.calls), [`POST ${R}/releases`]);
});

test("final의 태그가 다른 커밋에 있으면 멈춘다", () => {
  const responses = {
    ...absent("2.3.13"),
    [`GET ${R}/git/ref/tags/2.3.13`]: refTo(TAG_OBJ),
    [`GET ${R}/git/tags/${TAG_OBJ}`]: tagObjTo(OTHER),
  };
  const r = run(["2.3.13", COMMIT, "final", "@NOTES", "제목"], responses);
  assert.equal(r.status, 1);
  assert.deepEqual(writes(r.calls), []);
  assert.match(r.stderr, new RegExp(OTHER));
});

test("pre의 태그가 다른 커밋에 있으면 넘어간다", () => {
  const responses = {
    ...absent("2.3.13.1"),
    [`GET ${R}/git/ref/tags/2.3.13.1`]: refTo(TAG_OBJ),
    [`GET ${R}/git/tags/${TAG_OBJ}`]: tagObjTo(OTHER),
  };
  const r = run(["2.3.13.1", COMMIT, "pre", "@NOTES"], responses);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(writes(r.calls), []);
});

test("태그와 Release가 다 있으면 아무것도 하지 않는다", () => {
  const responses = {
    ...absent("2.3.13"),
    [`GET ${R}/git/ref/tags/2.3.13`]: refTo(TAG_OBJ),
    [`GET ${R}/git/tags/${TAG_OBJ}`]: tagObjTo(COMMIT),
    [`GET ${R}/releases/tags/2.3.13`]: { status: 200, body: { id: 1, tag_name: "2.3.13" } },
  };
  const r = run(["2.3.13", COMMIT, "final", "@NOTES", "제목"], responses);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(writes(r.calls), []);
});

test("가벼운 태그(커밋을 바로 가리키는 태그)도 같은 커밋이면 Release만 만든다", () => {
  const responses = {
    ...absent("2.3.13"),
    [`GET ${R}/git/ref/tags/2.3.13`]: { status: 200, body: { object: { type: "commit", sha: COMMIT } } },
  };
  const r = run(["2.3.13", COMMIT, "final", "@NOTES"], responses);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(writes(r.calls), [`POST ${R}/releases`]);
});

// ── 실패를 「없음」으로 읽지 않는다 ──

test("태그를 읽다가 404가 아닌 오류가 나면 아무것도 만들지 않고 멈춘다", () => {
  for (const status of [500, 401]) {
    const responses = {
      ...absent("2.3.13"),
      [`GET ${R}/git/ref/tags/2.3.13`]: { status, body: { message: "Server Error" } },
    };
    const r = run(["2.3.13", COMMIT, "final", "@NOTES"], responses);
    assert.notEqual(r.status, 0, `HTTP ${status}`);
    assert.deepEqual(writes(r.calls), [], `HTTP ${status}`);
  }
});

test("Release를 읽다가 404가 아닌 오류가 나면 만들지 않고 멈춘다", () => {
  const responses = {
    ...absent("2.3.13"),
    [`GET ${R}/git/ref/tags/2.3.13`]: refTo(TAG_OBJ),
    [`GET ${R}/git/tags/${TAG_OBJ}`]: tagObjTo(COMMIT),
    [`GET ${R}/releases/tags/2.3.13`]: { status: 502, body: { message: "Bad Gateway" } },
  };
  const r = run(["2.3.13", COMMIT, "final", "@NOTES"], responses);
  assert.notEqual(r.status, 0);
  assert.deepEqual(writes(r.calls), []);
});

// ── 인자 검사 ──

test("잘못된 인자는 gh를 부르지 않고 2로 멈춘다", () => {
  const cases = [
    ["2.3.13.1", COMMIT, "final", "@NOTES"], // final에 빌드 식별자
    ["2.3.13", COMMIT, "pre", "@NOTES"], // pre에 정식 버전
    ["v2.3.13", COMMIT, "final", "@NOTES"],
    ["2.3.13", COMMIT.slice(0, 39), "final", "@NOTES"],
    ["2.3.13", "A".repeat(40), "final", "@NOTES"],
    ["2.3.13", COMMIT, "draft", "@NOTES"],
    ["2.3.13", COMMIT, "final", "/nonexistent/notes.md"],
    ["2.3.13", COMMIT, "final", "@NOTES", "두 줄\n제목"],
    ["2.3.13", COMMIT, "final"],
  ];
  for (const args of cases) {
    const r = run(args, absent("2.3.13"));
    assert.equal(r.status, 2, JSON.stringify(args));
    assert.deepEqual(r.calls, [], JSON.stringify(args));
    assert.notEqual(r.stderr, "", JSON.stringify(args));
  }
  // MAKE_LATEST is true, false or unset; a pre-release is never the latest.
  for (const [args, env] of [
    [["2.3.13", COMMIT, "final", "@NOTES"], { MAKE_LATEST: "no" }],
    [["2.3.13", COMMIT, "final", "@NOTES"], { MAKE_LATEST: "FALSE" }],
    [["2.3.13", COMMIT, "final", "@NOTES"], { MAKE_LATEST: "legacy" }],
    [["2.3.13.1", COMMIT, "pre", "@NOTES"], { MAKE_LATEST: "true" }],
  ]) {
    const r = run(args, absent(args[0]), { env });
    assert.equal(r.status, 2, JSON.stringify(env));
    assert.deepEqual(r.calls, [], JSON.stringify(env));
  }
  for (const env of [{ GITHUB_REPOSITORY: "" }, { GH_TOKEN: "" }]) {
    const r = run(["2.3.13", COMMIT, "final", "@NOTES"], absent("2.3.13"), { env });
    assert.equal(r.status, 2, JSON.stringify(env));
    assert.deepEqual(r.calls, [], JSON.stringify(env));
  }
});
