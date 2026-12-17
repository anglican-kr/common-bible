// ── scripts/prune_prereleases.sh: 정식 Release를 만든 뒤 그 버전 이하의 pre-release를 지운다 ──
// Run with: node --test tests/unit/prune_prereleases.test.js
//
// The script talks to GitHub only through `gh api`. Each test puts a stub `gh` at the front of PATH: it answers
// "METHOD endpoint" from a JSON table (status and body; an error status prints gh's error line and exits 1, as the real
// gh does) and appends every call to a log, which the tests read back. `--paginate` is passed through: the stub answers
// with one page, or with a list of pages printed one after another as the real gh does.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SCRIPT = path.join(ROOT, "scripts/prune_prereleases.sh");
const REPO = "anglican-kr/common-bible";
const R = `repos/${REPO}`;
const LIST = `GET ${R}/releases?per_page=100`;

const STUB = `#!/usr/bin/env node
const fs = require("node:fs");
const dir = process.env.GH_STUB_DIR;
const args = process.argv.slice(2);
let method = "GET", endpoint = null;
for (let i = 1; i < args.length; i++) {
  const a = args[i];
  if (a === "--method" || a === "-X") method = args[++i];
  else if (["-f", "-F", "--raw-field", "--field", "-H", "--header", "-q", "--jq", "--input"].includes(a)) i++;
  else if (!a.startsWith("-") && endpoint === null) endpoint = a;
}
fs.appendFileSync(dir + "/calls.jsonl", JSON.stringify({ args, method, endpoint }) + "\\n");
const table = JSON.parse(fs.readFileSync(dir + "/responses.json", "utf8"));
const key = method + " " + endpoint;
const r = table[key];
if (!r) { process.stderr.write("stub: unexpected call " + key + "\\n"); process.exit(1); }
const pages = r.pages ?? [r.body ?? {}];
process.stdout.write(pages.map((p) => JSON.stringify(p)).join(""));
if (r.status >= 400) {
  process.stderr.write("gh: " + (r.body?.message ?? "error") + " (HTTP " + r.status + ")\\n");
  process.exit(1);
}
`;

/** Runs the script with a stub gh answering `responses`; returns exit code, output and the recorded calls. */
function run(args, responses, { env = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "prune-prereleases-"));
  try {
    const bin = path.join(dir, "bin");
    fs.mkdirSync(bin);
    fs.writeFileSync(path.join(bin, "gh"), STUB, { mode: 0o755 });
    fs.writeFileSync(path.join(dir, "responses.json"), JSON.stringify(responses));
    const r = spawnSync("bash", [SCRIPT, ...args], {
      cwd: dir,
      encoding: "utf8",
      env: { PATH: `${bin}:${process.env.PATH}`, HOME: dir, GH_STUB_DIR: dir, GH_TOKEN: "test-token", GITHUB_REPOSITORY: REPO, ...env },
    });
    const log = path.join(dir, "calls.jsonl");
    const calls = fs.existsSync(log) ? fs.readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l)) : [];
    return { status: r.status, stdout: r.stdout, stderr: r.stderr, calls };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

const deletes = (calls) => calls.filter((c) => c.method === "DELETE").map((c) => c.endpoint);
const official = (tag) => ({ status: 200, body: { id: 1, tag_name: tag, prerelease: false, draft: false } });
const rel = (id, tag, extra = {}) => ({ id, tag_name: tag, prerelease: true, draft: false, ...extra });
const gone = (...ids) => Object.fromEntries(ids.map((id) => [`DELETE ${R}/releases/${id}`, { status: 204, body: {} }]));

// What the release list held on 2026-12-17, before the first prune, plus a higher version and a draft.
const RELEASES = [
  { id: 1, tag_name: "2.4.1", prerelease: false, draft: false },
  rel(10, "2.4.2.1"),
  rel(11, "2.4.1.1"),
  rel(12, "2.4.0.1"),
  rel(13, "2.3.23.1"),
  rel(14, "2.3.12.5"),
  rel(15, "2.3.10-31d5af3"),
  rel(16, "2.3.5-0d51fd2"),
  rel(17, "v0.1.0"),
  rel(18, "2.4.1.2", { draft: true }),
  { id: 2, tag_name: "2.4.0", prerelease: false, draft: false },
];

test("그 버전 이하의 빌드 태그 pre-release만 지운다", () => {
  const r = run(["2.4.1"], {
    [`GET ${R}/releases/tags/2.4.1`]: official("2.4.1"),
    [LIST]: { status: 200, body: RELEASES },
    ...gone(11, 12, 13, 14, 15, 16),
  });
  assert.equal(r.status, 0, r.stderr);
  // Higher version (2.4.2.1), another name (v0.1.0), the draft and the official releases stay.
  assert.deepEqual(deletes(r.calls), [11, 12, 13, 14, 15, 16].map((id) => `${R}/releases/${id}`));
  assert.match(r.stdout, /pre-release 2\.4\.1\.1 를 지웠습니다/);
  assert.match(r.stdout, /6 개를 지웠습니다/);
  // Only the releases are deleted: no call touches git refs.
  assert.deepEqual(r.calls.filter((c) => /git\/refs|git\/ref\//.test(c.endpoint)), []);
});

test("버전은 숫자로 비교한다(2.10.0은 2.9.0보다 높다)", () => {
  const releases = [rel(20, "2.9.0.3"), rel(21, "2.10.0.1"), rel(22, "2.10.1.1"), rel(23, "10.0.0.1"), rel(24, "2.1.0.1")];
  const r = run(["2.10.0"], {
    [`GET ${R}/releases/tags/2.10.0`]: official("2.10.0"),
    [LIST]: { status: 200, body: releases },
    ...gone(20, 21, 24),
  });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(deletes(r.calls), [20, 21, 24].map((id) => `${R}/releases/${id}`));
});

test("목록의 여러 페이지를 모두 읽는다", () => {
  const r = run(["2.4.1"], {
    [`GET ${R}/releases/tags/2.4.1`]: official("2.4.1"),
    [LIST]: { status: 200, pages: [[rel(11, "2.4.1.1")], [rel(16, "2.3.5-0d51fd2")]] },
    ...gone(11, 16),
  });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(deletes(r.calls), [`${R}/releases/11`, `${R}/releases/16`]);
  assert.ok(r.calls.find((c) => c.endpoint === `${R}/releases?per_page=100`).args.includes("--paginate"));
});

test("지울 것이 없으면 아무것도 지우지 않고 0으로 끝난다", () => {
  const r = run(["2.4.1"], {
    [`GET ${R}/releases/tags/2.4.1`]: official("2.4.1"),
    [LIST]: { status: 200, body: [{ id: 1, tag_name: "2.4.1", prerelease: false, draft: false }, rel(17, "v0.1.0")] },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(deletes(r.calls), []);
  assert.match(r.stdout, /0 개를 지웠습니다/);
});

test("정식 Release가 없거나 pre-release나 초안이면 아무것도 지우지 않고 멈춘다", () => {
  for (const [name, answer] of [
    ["없음", { status: 404, body: { message: "Not Found" } }],
    ["pre-release", { status: 200, body: { id: 1, tag_name: "2.4.1", prerelease: true, draft: false } }],
    ["초안", { status: 200, body: { id: 1, tag_name: "2.4.1", prerelease: false, draft: true } }],
    ["서버 오류", { status: 502, body: { message: "Bad Gateway" } }],
  ]) {
    const r = run(["2.4.1"], { [`GET ${R}/releases/tags/2.4.1`]: answer, [LIST]: { status: 200, body: RELEASES } });
    assert.equal(r.status, 1, name);
    assert.deepEqual(r.calls.map((c) => c.endpoint), [`${R}/releases/tags/2.4.1`], name);
  }
});

test("목록을 읽지 못하면 아무것도 지우지 않고 멈춘다", () => {
  const r = run(["2.4.1"], {
    [`GET ${R}/releases/tags/2.4.1`]: official("2.4.1"),
    [LIST]: { status: 500, body: { message: "Server Error" } },
  });
  assert.equal(r.status, 1);
  assert.deepEqual(deletes(r.calls), []);
});

test("하나를 지우지 못해도 나머지는 지우고 1로 끝난다", () => {
  const r = run(["2.4.1"], {
    [`GET ${R}/releases/tags/2.4.1`]: official("2.4.1"),
    [LIST]: { status: 200, body: [rel(11, "2.4.1.1"), rel(12, "2.4.0.1"), rel(13, "2.3.23.1")] },
    ...gone(11, 13),
    [`DELETE ${R}/releases/12`]: { status: 403, body: { message: "Forbidden" } },
  });
  assert.equal(r.status, 1);
  assert.deepEqual(deletes(r.calls), [11, 12, 13].map((id) => `${R}/releases/${id}`));
  assert.match(r.stdout, /::warning::pre-release 2\.4\.0\.1 를 지우지 못했습니다/);
});

test("이름이 빌드 태그가 아니거나 id가 숫자가 아니면 지우지 않는다", () => {
  const releases = [
    rel(30, "2.4.1.1x"),
    rel(31, "2.4.1-abc"),
    rel(32, "2.4.1"),
    rel(33, "2.4.1.1; rm -rf /"),
    rel("34/../../x", "2.4.0.1"),
    rel(35, "2.4.0.2"),
  ];
  const r = run(["2.4.1"], {
    [`GET ${R}/releases/tags/2.4.1`]: official("2.4.1"),
    [LIST]: { status: 200, body: releases },
    ...gone(35),
  });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(deletes(r.calls), [`${R}/releases/35`]);
});

test("잘못된 인자는 gh를 부르지 않고 2로 멈춘다", () => {
  for (const args of [[], ["2.4"], ["2.4.1.1"], ["v2.4.1"], ["2.4.1", "x"]]) {
    const r = run(args, {});
    assert.equal(r.status, 2, JSON.stringify(args));
    assert.deepEqual(r.calls, [], JSON.stringify(args));
  }
  for (const env of [{ GITHUB_REPOSITORY: "x" }, { GH_TOKEN: "" }]) {
    const r = run(["2.4.1"], {}, { env });
    assert.equal(r.status, 2, JSON.stringify(env));
    assert.deepEqual(r.calls, []);
  }
});
