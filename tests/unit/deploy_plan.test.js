// ── scripts/deploy_plan.sh: dev에 들어온 push가 빌드 커밋을 담았는지 정한다 ──
// Run with: node --test tests/unit/deploy_plan.test.js
//
// Each test builds a throwaway git repository with empty commits and runs the script inside it. The repository
// sets its own identity and turns signing off, so the developer's global config (signed commits) is never asked.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const SCRIPT = path.join(ROOT, "scripts/deploy_plan.sh");
const ZEROS = "0".repeat(40);

function git(dir, ...args) {
  const r = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr}`);
  return r.stdout.trim();
}

/** A repository with one empty commit per subject; returns the directory and each commit's 40-char hash. */
function repo(t, subjects) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "deploy-plan-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  git(dir, "init", "-q", "-b", "dev");
  git(dir, "config", "user.name", "test");
  git(dir, "config", "user.email", "test@example.com");
  git(dir, "config", "commit.gpgsign", "false");
  const commits = subjects.map((s) => {
    git(dir, "commit", "-q", "--allow-empty", "-m", s);
    return git(dir, "rev-parse", "HEAD");
  });
  return { dir, commits };
}

function plan(dir, before, buildCommit) {
  const r = spawnSync("bash", [SCRIPT, before, buildCommit.slice(0, 7)], { cwd: dir, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
}

// ── 판정 ──

test("빌드 커밋이 이번 push에 있으면 배포한다", (t) => {
  const { dir, commits: [base, build] } = repo(t, ["base", "feat: 앱"]);
  assert.equal(plan(dir, base, build), "deploy=true\n");
});

test("빌드 커밋이 before보다 앞이면 배포하지 않는다", (t) => {
  const { dir, commits: [build, before] } = repo(t, ["feat: 앱", "docs: 문서"]);
  git(dir, "commit", "-q", "--allow-empty", "-m", "data: 포인터");
  assert.equal(plan(dir, before, build), "deploy=false\n");
});

test("빌드 커밋이 before와 같으면 배포하지 않는다", (t) => {
  const { dir, commits: [, build] } = repo(t, ["base", "feat: 앱"]);
  git(dir, "commit", "-q", "--allow-empty", "-m", "docs: 문서");
  assert.equal(plan(dir, build, build), "deploy=false\n");
});

test("커밋이 여럿인 push에 빌드 커밋이 섞여 있으면 배포한다", (t) => {
  const { dir, commits: [before, , build] } = repo(t, ["base", "docs: 문서", "feat: 앱", "data: 포인터"]);
  assert.equal(plan(dir, before, build), "deploy=true\n");
});

test("before가 0 40개면 배포한다", (t) => {
  const { dir, commits: [build] } = repo(t, ["feat: 앱", "docs: 문서"]);
  assert.equal(plan(dir, ZEROS, build), "deploy=true\n");
});

test("before가 기록에 없으면 배포한다", (t) => {
  const { dir, commits: [build] } = repo(t, ["feat: 앱", "docs: 문서"]);
  assert.equal(plan(dir, "1234567".repeat(5) + "89abc", build), "deploy=true\n");
});
