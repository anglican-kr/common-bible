// ── .github/workflows/*.yml: 배포 키와 서버 저장소를 다루는 규칙 ──
// Run with: node --test tests/unit/workflows.test.js
//
// The workflows are read as text (no YAML library: the unit tests need no dependency). The reader knows only what
// these files use: jobs at two spaces under `jobs:`, block sequences of steps, `run:` as one line or a `|`/`>`
// block, and anchors (`&name`) with aliases (`*name`). A job that reuses steps or an environment through an alias
// is checked against the anchored text, so `retry: steps: *deploy-steps` is held to the same rules as `deploy`.
//
// 알려진 한계(글로 읽는 시험이 막지 못하는 것):
//   - 거쳐 가는 잡. 배포 잡(환경 dev, prod, data-prod)이 빌드 잡의 출력을 자기 출력으로 옮겨 적으면, 쓰기 잡은 배포 잡의
//     출력만 읽으므로 규칙을 통과한다. 값이 잡 사이를 어떻게 흐르는지는 읽지 않는다.
//   - 서버 저장소의 고정 커밋. `git fetch origin "$sha" main`처럼 고정한 변수와 브랜치를 한 줄에서 함께 받으면 통과한다.
//     규칙은 fetch 줄에 그 변수가 있는지와 받은 HEAD가 그 값인지만 본다.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DIR = path.join(ROOT, ".github/workflows");
const FILES = fs.readdirSync(DIR).filter((f) => /\.ya?ml$/.test(f)).sort();
const read = (f) => fs.readFileSync(path.join(DIR, f), "utf8").split("\n");

// 배포 키와 그 키를 꺼낼 수 있는 환경(머지로 시작하는 배포의 설계 §8의 1).
const KEY_ENV = { DEV_DEPLOY_SSH_KEY: "dev", PROD_DEPLOY_SSH_KEY: "prod", DATA_PROD_DEPLOY_SSH_KEY: "data-prod" };
// 환경마다 그 사이트의 동시 실행 묶음. 배포 잡과 되돌리기 잡이 같은 이름을 써야 차례로 돈다(ADR-072 §7).
const ENV_GROUP = { dev: "deploy-dev", prod: "deploy-prod", "data-prod": "deploy-data-prod" };
// 배포 키가 있는 잡과 쓰기 토큰이 있는 잡이 쓸 수 있는 액션. 쓰기 잡은 저장소를 체크아웃하지 않는다.
const KEY_JOB_ACTIONS = ["actions/checkout", "actions/download-artifact"];
const WRITE_JOB_ACTIONS = ["actions/download-artifact"];

const indent = (line) => line.match(/^ */)[0].length;
const blank = (line) => /^\s*(#.*)?$/.test(line);

/** Index past the block under lines[i]: the following lines indented deeper than `base` (blank lines included). */
function blockEnd(lines, i, base = indent(lines[i])) {
  let j = i + 1;
  while (j < lines.length && (blank(lines[j]) || indent(lines[j]) > base)) j++;
  while (j > i + 1 && blank(lines[j - 1])) j--;
  return j;
}

/** Anchored nodes: name → lines (the rest of the anchored line, if any, then its block). */
function anchors(lines) {
  const out = new Map();
  lines.forEach((line, i) => {
    const m = line.match(/^(\s*(?:- )?(?:[\w-]+:\s*)?)&([\w-]+)\s*(.*)$/);
    if (!m) return;
    const base = indent(line);
    out.set(m[2], [...(m[3] ? [" ".repeat(base + 2) + m[3]] : []), ...lines.slice(i + 1, blockEnd(lines, i, base))]);
  });
  return out;
}

/** Lines with every `key: *name` / `- *name` replaced by the anchored lines, re-indented under the alias. */
function expand(lines, table, depth = 0) {
  assert.ok(depth < 10, "앵커가 너무 깊게 이어진다");
  const out = [];
  for (const line of lines) {
    const m = line.match(/^(\s*(?:- )?(?:[\w-]+:)?)\s*\*([\w-]+)\s*$/);
    if (!m) {
      out.push(line);
      continue;
    }
    const body = table.get(m[2]);
    assert.ok(body, `앵커 ${m[2]}가 없다`);
    out.push(m[1]);
    const first = body.find((l) => !blank(l));
    const shift = indent(line) + 2 - (first ? indent(first) : 0);
    const shifted = body.map((l) => (blank(l) ? l : shift >= 0 ? " ".repeat(shift) + l : l.slice(-shift)));
    out.push(...expand(shifted, table, depth + 1));
  }
  return out;
}

/** Jobs of a workflow: { name, start, end, lines }; [start, end) is the job's range in the file, `lines` its text
 * with aliases expanded. */
function jobs(lines) {
  const table = anchors(lines);
  const start = lines.findIndex((l) => /^jobs:\s*$/.test(l));
  if (start < 0) return [];
  const out = [];
  for (let i = start + 1; i < lines.length && (blank(lines[i]) || indent(lines[i]) > 0); i++) {
    const m = lines[i].match(/^ {2}([\w-]+):\s*$/);
    if (m) {
      const end = blockEnd(lines, i);
      out.push({ name: m[1], start: i, end, lines: expand(lines.slice(i, end), table) });
    }
  }
  return out;
}

/** The environment name of a job (`environment: dev` or `environment:` with `name: dev` under it), or null. */
function environmentOf(job) {
  const name = jobValue(job, "environment", "name");
  return name ? name.replace(/^["']|["']$/g, "") : null;
}

/** A YAML value without its end-of-line comment (` # …`). */
const uncomment = (value) => value.replace(/(^|\s)#.*$/, "").trim();

/** `sub`'s value in a flow mapping (`{ name: prod, url: … }`), quotes kept, or null. */
function flowValue(text, sub) {
  const m = text.match(new RegExp(String.raw`[{,]\s*["']?${sub}["']?\s*:\s*("[^"]*"|'[^']*'|[^,}]*)`));
  return m ? m[1].trim() || null : null;
}

/** A job-level value: `key: value` on the job, or `key:` with `sub: value` under it or `key: { sub: value }` (sub
 * given), or null. End-of-line comments are dropped, as YAML does. */
function jobValue(job, key, sub) {
  const re = new RegExp(`^ {4}${key}:`);
  const i = job.lines.findIndex((l) => re.test(l));
  if (i < 0) return null;
  const inline = uncomment(job.lines[i].replace(re, "").replace(/^\s*&[\w-]+/, ""));
  if (inline && sub && inline.startsWith("{")) return flowValue(inline, sub);
  if (inline || !sub) return inline;
  const subRe = new RegExp(`^\\s*${sub}:\\s*`);
  const line = job.lines.slice(i + 1, blockEnd(job.lines, i)).find((l) => subRe.test(l));
  return line ? uncomment(line.replace(subRe, "")) : null;
}

/** The shell text of every `run:` in the lines (one line, or the `|`/`>` block under it). */
function runs(lines) {
  const out = [];
  lines.forEach((line, i) => {
    const m = line.match(/^(\s*(?:- )?)run:\s*(.*)$/);
    if (!m) return;
    if (/^[|>][-+0-9]*\s*$/.test(m[2])) out.push(lines.slice(i + 1, blockEnd(lines, i, m[1].length)).join("\n"));
    else out.push(m[2]);
  });
  return out;
}

/** Steps (items of every `steps:` sequence) as text without whole-line comments, aliases left as written. */
function steps(lines) {
  const out = [];
  lines.forEach((line, i) => {
    if (!/^\s*steps:/.test(line)) return;
    const end = blockEnd(lines, i);
    let item = null;
    for (let j = i + 1; j < end; j++) {
      const l = lines[j];
      if (/^\s*- /.test(l) || /^\s*-$/.test(l)) {
        if (item && indent(l) <= item.indent) {
          out.push(item.lines.join("\n"));
          item = null;
        }
        if (!item) item = { indent: indent(l), lines: [] };
      }
      if (item && !/^\s*#/.test(l)) item.lines.push(l);
    }
    if (item) out.push(item.lines.join("\n"));
  });
  return out;
}

const secretRef = (name) => new RegExp(`secrets\\s*(?:\\.\\s*${name}\\b|\\[\\s*['"]${name}['"]\\s*\\])`);

/** A job that can read a deploy key: it names one, or it runs in an environment that holds one. */
const isKeyJob = (job) =>
  Object.keys(KEY_ENV).some((key) => job.lines.some((l) => secretRef(key).test(l))) || Object.values(KEY_ENV).includes(environmentOf(job));

/** A job that installs Node (`actions/setup-node`): it is there to run JS, even when only a server script calls `node`
 * (deploy-data-prod.yml's build job runs the app's data tests through `deploy-data.sh promote-build`). */
const setsUpNode = (job) => job.lines.some((l) => /^\s*(?:- )?uses:\s*["']?actions\/setup-node@/.test(l));

/** The words of npm-family commands a job's `run:` text names (npm, node, npx). */
const npmWords = (job) =>
  ["npm", "node", "npx"].filter((word) => runs(job.lines).some((r) => new RegExp(`(^|[^\\w./-])${word}\\s`, "m").test(r)));

// The app checkout (`common-bible/`, `$APP_ROOT`) and the data checkout (`data-repo/`, `$DATA_ROOT`, deploy-data-prod.yml)
// named as something to run. Cheap textual checks: an interpreter or a command position naming a path in one, a step
// working in one, a local action. `common-bible-server/` is the pinned server repo and is allowed.
const CHECKOUT_DIRS = String.raw`(?:common-bible|data-repo)`;
const CHECKOUT_PATH = String.raw`["']?(?:\$\{?(?:GITHUB_WORKSPACE|APP_ROOT)\}?["']?\/|\.\/)?${CHECKOUT_DIRS}\/|["']?\$\{?(?:APP_ROOT|DATA_ROOT)\}?["']?\/`;
const CHECKOUT_VIA_INTERPRETER = new RegExp(String.raw`(?:^|[\s;&|(\x60])(?:bash|sh|zsh|dash|python3?|node|perl|ruby|source|exec|\.)\s+(?:-\S+\s+)*(?:${CHECKOUT_PATH})`, "m");
const CHECKOUT_AT_COMMAND = new RegExp(String.raw`(?:^|[;&|]\s*)\s*(?:${CHECKOUT_PATH})`, "m");
const CHECKOUT_WORKDIR = new RegExp(String.raw`^\s*working-directory:\s*["']?(?:\$\{\{\s*github\.workspace\s*\}\}\/)?${CHECKOUT_DIRS}\/?["']?\s*$`);

/** Where a job runs files of the app or data checkout: one line per `run:`, `uses: ./…` or `working-directory:` that does. */
function checkoutCodeUses(job) {
  const out = [];
  for (const r of runs(job.lines)) {
    const hit = (l) => CHECKOUT_VIA_INTERPRETER.test(l) || CHECKOUT_AT_COMMAND.test(l);
    if (hit(r)) out.push(r.split("\n").find(hit)?.trim());
  }
  for (const l of job.lines) {
    if (/^\s*(?:- )?uses:\s*["']?\.\//.test(l)) out.push(l.trim());
    if (CHECKOUT_WORKDIR.test(l)) out.push(l.trim());
  }
  return out;
}

/** The `contents` permission of a job: its own `permissions:`, else the workflow's (`write-all` counts as write). */
function contentsPermission(lines, job) {
  const norm = (v) => (v === null ? null : v.replace(/^["']|["']$/g, "").replace(/^write-all$/, "write"));
  // A job's own `permissions:` replaces the workflow's whole block: without `contents` there, the job has none.
  if (job.lines.some((l) => /^ {4}permissions:/.test(l))) return norm(jobValue(job, "permissions", "contents")) ?? "none";
  const i = lines.findIndex((l) => /^permissions:/.test(l));
  if (i < 0) return null;
  const inline = uncomment(lines[i].replace(/^permissions:/, ""));
  if (inline.startsWith("{")) return norm(flowValue(inline, "contents")) ?? "none";
  if (inline) return norm(inline);
  const line = lines.slice(i + 1, blockEnd(lines, i)).find((l) => /^\s+contents:/.test(l));
  return line ? norm(uncomment(line.replace(/^\s+contents:\s*/, ""))) : null;
}

/** A job whose token can write to the repository (`contents: write`). */
const isWriteJob = (lines, job) => contentsPermission(lines, job) === "write";

/** A job that holds a deploy key or a write token. */
const isGuardedJob = (lines, job) => isKeyJob(job) || isWriteJob(lines, job);

/** The actions a job uses (`owner/repo` or `./path`, without the ref), the job-level `uses:` of a reusable workflow included. */
const actionsUsed = (job) => job.lines.map((l) => l.match(/^\s*(?:- )?uses:\s*["']?([^\s"'@#]+)/)?.[1]).filter(Boolean);

/** A job's `if:` without the `${{ }}` wrapper, or "" when it has none. */
const jobIf = (job) => (jobValue(job, "if") ?? "").replace(/^\$\{\{\s*|\s*\}\}$/g, "");

/** What starts a workflow that is not `push` to dev or main or `workflow_dispatch`: one line per other trigger. */
function otherTriggers(lines) {
  const i = lines.findIndex((l) => /^["']?on["']?:/.test(l));
  if (i < 0) return ["on:이 없다"];
  const inline = lines[i].replace(/^["']?on["']?:/, "").replace(/#.*$/, "").trim();
  if (inline) return inline === "workflow_dispatch" ? [] : [`on: ${inline}`];
  const block = lines.slice(i + 1, blockEnd(lines, i)).filter((l) => !blank(l));
  const bad = [];
  block.forEach((l, k) => {
    if (indent(l) !== 2) return;
    const m = l.match(/^ {2}([\w-]+):\s*(?:#.*)?$/);
    const next = block.findIndex((x, j) => j > k && indent(x) <= 2);
    const body = block.slice(k + 1, next < 0 ? block.length : next);
    if (m?.[1] === "workflow_dispatch") return;
    if (m?.[1] !== "push") {
      bad.push(l.trim());
      return;
    }
    // push: only `branches:` naming dev and/or main (inline `[dev, main]` or a block list).
    const keys = body.filter((x) => indent(x) === 4);
    const head = keys[0]?.match(/^ {4}branches:\s*(.*?)\s*(?:#.*)?$/);
    if (keys.length !== 1 || !head) {
      bad.push(`push: ${keys.map((x) => x.trim()).join(", ") || "브랜치 없음"}`);
      return;
    }
    const names = head[1]
      ? head[1].replace(/^\[|\]$/g, "").split(",").map((s) => s.trim())
      : body.filter((x) => indent(x) > 4).map((x) => x.replace(/^\s*-\s*/, "").replace(/\s*#.*$/, "").trim());
    const unq = names.map((s) => s.replace(/^["']|["']$/g, ""));
    if (!unq.length || unq.some((b) => b !== "dev" && b !== "main")) bad.push(`push: branches ${names.join(", ")}`);
  });
  return bad;
}

// The shared-group expression of a key job: `${{ <condition> && '<name>' || <a name unique to the run> }}`.
const SHARED_GROUP = /^\$\{\{\s*(.*\b(?:needs|inputs)\.[^|]*?)\s*&&\s*'([\w-]+)'\s*\|\|\s*(.*\bgithub\.run_id\b.*?)\s*\}\}$/;

/** Runs `check(file, lines)` as one subtest per workflow. */
async function perFile(t, check) {
  for (const f of FILES) {
    await t.test(f, () => check(f, read(f)));
  }
}

// ── 읽기 도구 ──

test("앵커로 다시 쓴 잡은 앵커의 단계와 환경으로 읽는다", () => {
  const lines = read("deploy-dev.yml");
  const byName = Object.fromEntries(jobs(lines).map((j) => [j.name, j]));
  assert.equal(environmentOf(byName.retry), "dev");
  assert.deepEqual(runs(byName.retry.lines), runs(byName.deploy.lines));
  assert.ok(runs(byName.retry.lines).some((r) => r.includes("deploy.sh dev-ci")), "retry의 단계가 펼쳐지지 않았다");
});

test("흐름 표기와 줄 끝 주석으로 적은 환경과 권한도 읽는다", () => {
  const job = (...body) => ({ lines: ["  x:", ...body] });
  assert.equal(environmentOf(job("    environment: { name: prod, url: https://bible.anglican.kr }")), "prod");
  assert.equal(environmentOf(job('    environment: {url: "https://dev.anglican.kr", name: "dev"}')), "dev");
  assert.equal(environmentOf(job("    environment: dev # 배포")), "dev");
  assert.equal(environmentOf(job("    environment:", "      name: prod # 운영")), "prod");
  const top = ["permissions:", "  contents: read", "jobs:"];
  assert.equal(contentsPermission(top, job("    permissions: { contents: write }")), "write");
  assert.equal(contentsPermission(top, job("    permissions: {actions: read, contents: 'write'}")), "write");
  assert.equal(contentsPermission(top, job("    permissions:", "      contents: write # 태그")), "write");
  assert.equal(contentsPermission(top, job("    permissions: write-all # 모두")), "write");
  assert.equal(contentsPermission(top, job("    permissions: { actions: write }")), "none");
  assert.equal(contentsPermission(top, job("    steps: []")), "read");
  assert.equal(contentsPermission(["permissions: { contents: write }", "jobs:"], job("    steps: []")), "write");
  assert.equal(contentsPermission(["permissions: # 모두", "  contents: write # 태그", "jobs:"], job("    steps: []")), "write");
});

test("앱과 데이터 checkout의 파일을 실행하는 곳을 찾고, 서버 저장소와 git 읽기는 넘긴다", () => {
  const job = (...body) => ({ lines: ["  x:", "    steps:", ...body.map((l) => `      ${l}`)] });
  const runIn = (r) => job(`- run: ${r}`);
  const hits = [
    "bash common-bible/scripts/x.sh",
    'python3 "$APP_ROOT/scripts/x.py"',
    "python3 -I data-repo/scripts/build_sitemap.py",
    'bash "$DATA_ROOT/scripts/x.sh"',
    "./data-repo/scripts/x.sh",
    "true && data-repo/run.sh",
    'source "${DATA_ROOT}/env.sh"',
  ];
  for (const r of hits) assert.equal(checkoutCodeUses(runIn(r)).length, 1, r);
  assert.equal(checkoutCodeUses(job("- run: make", "  working-directory: data-repo")).length, 1);
  assert.equal(checkoutCodeUses(job("- run: make", "  working-directory: ${{ github.workspace }}/common-bible")).length, 1);
  const passes = [
    "bash common-bible-server/scripts/deploy-data.sh promote-ci",
    "git -C data-repo checkout -q --detach x",
    'git -C common-bible fetch -q origin main',
    'cat common-bible/.github/server-commit',
    'git clone -q --no-checkout git@github-data:anglican-kr/common-bible-data.git data-repo',
  ];
  for (const r of passes) assert.deepEqual(checkoutCodeUses(runIn(r)), [], r);
});

// ── 규칙 ──

test("잡은 시험이 읽는 들여쓰기로 적는다", async (t) => {
  // The reader finds jobs at two spaces under `jobs:` and their keys at four. A job written otherwise (keys at six, a
  // comment after the job's name) would be read as no job, or a job without permissions and environment, and pass every
  // rule below unchecked.
  await perFile(t, (f, lines) => {
    const start = lines.findIndex((l) => /^jobs:/.test(l));
    if (start < 0) return;
    assert.ok(/^jobs:\s*$/.test(lines[start]), "jobs:는 한 줄에 이름만 적는다");
    const bad = [];
    const end = blockEnd(lines, start, 0);
    for (let i = start + 1; i < end; i++) {
      if (blank(lines[i]) || indent(lines[i]) >= 4) continue;
      if (!/^ {2}[\w-]+:\s*$/.test(lines[i])) {
        bad.push(`${f}:${i + 1} 잡 이름은 두 칸 들여 쓰고 줄에 이름만 적는다`);
        continue;
      }
      const next = lines.slice(i + 1, end).find((l) => !blank(l));
      if (!next || indent(next) !== 4) bad.push(`${f}:${i + 1} 잡의 키는 네 칸 들여 쓴다`);
    }
    assert.ok(jobs(lines).length > 0, "잡을 하나도 읽지 못했다");
    assert.deepEqual(bad, []);
  });
});

test("잡의 환경 이름은 정해 둔 이름을 글자 그대로 적는다", async (t) => {
  // A job's environment decides which keys it can read. A name the reader does not know (an expression, a misspelling of
  // the form) would leave a key job outside the rules for key jobs.
  const KNOWN = new Set(["build", "dev", "prod", "data-prod", "sync"]);
  await perFile(t, (f, lines) => {
    const bad = [];
    for (const job of jobs(lines)) {
      if (!job.lines.some((l) => /^ {4}environment:/.test(l))) continue;
      const name = environmentOf(job);
      if (!KNOWN.has(name)) bad.push(`${job.name}: 환경 ${name}`);
    }
    assert.deepEqual(bad, []);
  });
});

test("액션은 모두 40자 해시로 고정한다", async (t) => {
  await perFile(t, (f, lines) => {
    const bad = [];
    lines.forEach((line, i) => {
      const m = line.match(/^\s*(?:- )?uses:\s*["']?([^\s"'#]+)/);
      if (m && !m[1].startsWith("./") && !/@[0-9a-f]{40}$/.test(m[1])) bad.push(`${f}:${i + 1} ${m[1]}`);
    });
    assert.deepEqual(bad, []);
  });
});

test("배포 경로 표시는 pull_request로만 시작하고 시크릿을 읽지 않는다", () => {
  // Comments may name the forbidden trigger to explain it; only code lines count.
  const text = read("deploy-paths.yml").filter((l) => !/^\s*#/.test(l)).join("\n");
  assert.ok(/^ {2}pull_request:/m.test(text), "pull_request 트리거가 없다");
  assert.ok(!/pull_request_target/.test(text), "pull_request_target을 쓰면 안 된다");
  assert.ok(!/\bsecrets\s*(\.|\[)/.test(text), "secrets를 읽으면 안 된다(github.token은 된다)");
  // No action at all: a checkout of the PR's code could not be added unnoticed.
  assert.ok(!/^\s*(?:- )?uses:/m.test(text), "uses:가 있으면 안 된다");
  // Renamed files count under their old name too.
  assert.ok(/previous_filename/.test(text), "previous_filename을 읽지 않는다");
});

test("배포 경로 표시의 paths와 스크립트의 감시 목록이 같다", () => {
  const lines = read("deploy-paths.yml");
  const expected = [
    ".github/workflows/**",
    ".github/server-commit",
    "scripts/strip_deploy.mjs",
    "scripts/shell_revisions.mjs",
    "scripts/deploy_plan.sh",
    "scripts/publish_release.sh",
    "scripts/prune_prereleases.sh",
    "scripts/release_notes.py",
    "scripts/changelog.py",
    "package.json",
    "package-lock.json",
    "tests/unit/workflows.test.js",
  ];
  const start = lines.findIndex((l) => /^ {4}paths:/.test(l));
  assert.ok(start >= 0, "paths가 없다");
  const paths = lines.slice(start + 1, blockEnd(lines, start)).map((l) => l.replace(/^\s*-\s*["']?|["']?\s*$/g, ""));
  assert.deepEqual(paths, expected);
  // The script's `case` list is the same set, with `/**` written as `/*`.
  const caseLine = lines.find((l) => /^\s*\.github\/workflows\/\*\|/.test(l));
  assert.ok(caseLine, "스크립트의 case 목록이 없다");
  assert.deepEqual(caseLine.trim().replace(/\)$/, "").split("|"), expected.map((p) => p.replace(/\*\*$/, "*")));
});

test("시크릿을 통째로 넘기는 곳이 없다", () => {
  // toJSON(secrets) and `secrets: inherit` hand every secret over without naming it, past the checks below. So does an
  // index that is not a quoted name (`secrets[format(…)]`): the checks below look for keys by name.
  const bad = [];
  for (const f of FILES) {
    read(f).forEach((line, i) => {
      if (
        /toJSON\s*\(\s*secrets\s*\)/i.test(line) ||
        /^\s*secrets:\s*inherit\b/.test(line) ||
        /\bsecrets\s*\[(?!\s*(?:'[\w-]+'|"[\w-]+")\s*\])/.test(line)
      )
        bad.push(`${f}:${i + 1} ${line.trim()}`);
    });
  }
  assert.deepEqual(bad, []);
});

test("배포 키를 쓰는 워크플로는 셸 기본값을 bash로 둔다", async (t) => {
  // `shell: bash` runs `bash -eo pipefail`; the implicit default (`bash -e`) lets `script | tee` hide the script's failure.
  await perFile(t, (f, lines) => {
    if (!jobs(lines).some(isKeyJob)) return;
    const i = lines.findIndex((l) => /^defaults:\s*$/.test(l));
    const block = i < 0 ? [] : lines.slice(i + 1, blockEnd(lines, i));
    assert.ok(block.some((l) => /^\s+shell:\s*bash\s*$/.test(l)), "워크플로 전체의 defaults.run.shell이 bash가 아니다");
    const other = lines.filter((l) => /^\s*shell:/.test(l) && !/^\s*shell:\s*bash\s*$/.test(l));
    assert.deepEqual(other, [], "bash가 아닌 셸을 쓰는 단계가 있다");
  });
});

test("배포 키는 정해진 환경의 잡에서만 쓴다", () => {
  const bad = [];
  const seen = new Set();
  for (const f of FILES) {
    const lines = read(f);
    const inJobs = jobs(lines);
    for (const [key, env] of Object.entries(KEY_ENV)) {
      for (const job of inJobs) {
        if (!job.lines.some((l) => secretRef(key).test(l))) continue;
        seen.add(key);
        if (environmentOf(job) !== env) bad.push(`${f} ${job.name}: ${key}를 환경 ${environmentOf(job)}에서 쓴다(${env}여야 한다)`);
      }
      // A reference outside every job (workflow-level env, for one) would reach all jobs.
      lines.forEach((l, i) => {
        if (secretRef(key).test(l) && !inJobs.some((job) => job.start <= i && i < job.end)) bad.push(`${f}:${i + 1} ${key}를 잡 밖에서 쓴다`);
      });
    }
  }
  assert.deepEqual(bad, []);
  assert.ok(seen.has("DEV_DEPLOY_SSH_KEY"), "DEV_DEPLOY_SSH_KEY를 쓰는 잡을 찾지 못했다");
  assert.ok(seen.has("PROD_DEPLOY_SSH_KEY"), "PROD_DEPLOY_SSH_KEY를 쓰는 잡을 찾지 못했다");
  assert.ok(seen.has("DATA_PROD_DEPLOY_SSH_KEY"), "DATA_PROD_DEPLOY_SSH_KEY를 쓰는 잡을 찾지 못했다");
});

test("배포 키나 쓰기 토큰이 있는 잡은 npm과 node를 실행하지 않는다", async (t) => {
  await perFile(t, (f, lines) => {
    const bad = [];
    for (const job of jobs(lines).filter((j) => isGuardedJob(lines, j))) {
      for (const word of npmWords(job)) bad.push(`${job.name}: ${word}`);
      if (setsUpNode(job)) bad.push(`${job.name}: actions/setup-node`);
    }
    assert.deepEqual(bad, []);
  });
});

test("배포 키나 쓰기 토큰이 있는 잡은 정해 둔 액션만 쓴다", async (t) => {
  // Key jobs check out the app (read as git data) and take the build job's artifact; write jobs only take an artifact.
  await perFile(t, (f, lines) => {
    const bad = [];
    for (const job of jobs(lines)) {
      const allowed = isWriteJob(lines, job) ? WRITE_JOB_ACTIONS : isKeyJob(job) ? KEY_JOB_ACTIONS : null;
      if (!allowed) continue;
      for (const action of actionsUsed(job)) if (!allowed.includes(action)) bad.push(`${job.name}: ${action}`);
    }
    assert.deepEqual(bad, []);
  });
});

test("배포 키나 쓰기 토큰이 있는 잡의 run:에는 식(${{ }})이 없다", async (t) => {
  // Values reach the shell through `env:` only, so no expression is pasted into a command (a path under
  // `${{ github.workspace }}` included, which the checkout rule below would not recognise).
  await perFile(t, (f, lines) => {
    const bad = [];
    for (const job of jobs(lines).filter((j) => isGuardedJob(lines, j))) {
      for (const r of runs(job.lines)) if (r.includes("${{")) bad.push(`${job.name}: ${r.split("\n").find((l) => l.includes("${{")).trim()}`);
    }
    assert.deepEqual(bad, []);
  });
});

test("쓰기 권한이 있는 잡은 배포 잡의 출력과 정해 둔 표시만 읽는다", async (t) => {
  // Any job other than a deploy job (environment dev, prod or data-prod) may have run npm tools or repository code and so may
  // have tampered with its outputs. A job with a write token takes a tag name or a commit only from a deploy job, and from
  // the others only flags that can merely suppress its work.
  const ALLOWED = new Set(["released"]);
  await perFile(t, (f, lines) => {
    const all = jobs(lines);
    const deployJobs = new Set(all.filter((j) => Object.values(KEY_ENV).includes(environmentOf(j))).map((j) => j.name));
    const bad = [];
    for (const job of all.filter((j) => isWriteJob(lines, j))) {
      for (const l of job.lines) {
        if (/^\s*#/.test(l)) continue;
        if (/toJSON\s*\(\s*needs\b/.test(l)) bad.push(`${job.name}: ${l.trim()}`);
        if (/\bneeds\s*\[/.test(l)) bad.push(`${job.name}: 대괄호 표기 ${l.trim()}`);
        if (/\bneeds\s*\.\s*\*/.test(l)) bad.push(`${job.name}: 모든 잡 표기 ${l.trim()}`);
        for (const m of l.matchAll(/\bneeds\s*\.\s*([\w-]+)\s*\.\s*outputs\b(?:\s*\.\s*([\w-]+))?/g)) {
          if (!deployJobs.has(m[1]) && !ALLOWED.has(m[2])) bad.push(`${job.name}: needs.${m[1]}.outputs.${m[2] ?? "?"}`);
        }
      }
    }
    assert.deepEqual(bad, []);
  });
});

test("배포 키나 쓰기 토큰이 있는 잡은 앱과 데이터 checkout의 파일을 실행하지 않는다", async (t) => {
  // The app and data checkouts are read as git data and files only (checkoutCodeUses).
  await perFile(t, (f, lines) => {
    const bad = [];
    for (const job of jobs(lines).filter((j) => isGuardedJob(lines, j))) {
      for (const use of checkoutCodeUses(job)) bad.push(`${job.name}: ${use}`);
    }
    assert.deepEqual(bad, []);
  });
});

test("배포 키나 쓰기 토큰이 있는 워크플로는 dev나 main의 push와 실행 단추로만 시작한다", async (t) => {
  // An issue, a comment, another workflow, a schedule, a PR or a Release must never start a deploy: those run on the
  // default branch (dev) and would pass the environments' branch rules.
  await perFile(t, (f, lines) => {
    if (!jobs(lines).some((j) => isGuardedJob(lines, j))) return;
    assert.deepEqual(otherTriggers(lines), []);
  });
});

test("모든 워크플로는 맨 위에 permissions를 둔다", async (t) => {
  // Without it a job gets the repository's default token permissions, which may include write.
  await perFile(t, (f, lines) => {
    assert.ok(lines.some((l) => /^permissions:/.test(l)), "맨 위의 permissions가 없다");
  });
});

test("환경이나 시크릿이 있는 잡의 python3 -c는 격리 모드(-I)로 실행한다", async (t) => {
  // `python3 -c` puts the current directory first on the import path; a `json.py` there would run with the job's secrets.
  await perFile(t, (f, lines) => {
    const bad = [];
    for (const job of jobs(lines).filter((j) => environmentOf(j) || j.lines.some((l) => /\bsecrets\s*[.[]/.test(l)))) {
      for (const r of runs(job.lines)) {
        for (const m of r.matchAll(/\bpython3?((?:\s+-[A-Za-z]+)+)/g)) {
          const flags = m[1].trim().split(/\s+/);
          if (flags.some((x) => /^-[A-Za-z]*c$/.test(x)) && !flags.some((x) => /^-[A-Za-z]*I/.test(x))) bad.push(`${job.name}: ${m[0].trim()}`);
        }
      }
    }
    assert.deepEqual(bad, []);
  });
});

test("서버 저장소는 고정한 커밋으로만 받는다", async (t) => {
  // The step reads the hash from the file into a variable, fetches that variable (never a branch), and checks that HEAD
  // is it. Naming the file in a message, or reading it and then cloning or fetching a branch, does not pass.
  const readsPin = /\b(\w+)=\$\((?:cat\s+|<\s*)["']?[^\s"')]*\.github\/server-commit["']?\s*\)/;
  await perFile(t, (f, lines) => {
    const bad = [];
    for (const s of steps(lines).filter((s) => s.includes("common-bible-server.git"))) {
      const head = s.split("\n")[0].trim();
      const m = s.match(readsPin);
      if (!m) {
        bad.push(`${head}: .github/server-commit을 변수로 읽지 않는다`);
        continue;
      }
      const v = String.raw`\$\{?${m[1]}\b\}?`;
      const fetches = s.split("\n").filter((l) => /\bgit\b.*\bfetch\b/.test(l));
      if (/\bgit\b.*\bclone\b/.test(s)) bad.push(`${head}: clone으로 받는다`);
      if (!fetches.length || fetches.some((l) => !new RegExp(v).test(l))) bad.push(`${head}: ${m[1]} 말고 다른 것을 fetch한다`);
      if (!new RegExp(String.raw`rev-parse\s+HEAD.*${v}`).test(s)) bad.push(`${head}: 받은 HEAD가 ${m[1]}인지 보지 않는다`);
    }
    assert.deepEqual(bad, []);
  });
});

test("dev 배포 잡은 빌드가 늦지 않았을 때만 실행한다", () => {
  // build 잡이 dev 끝의 빌드 커밋을 다시 계산해 fresh를 적는다. 늦은 빌드의 잡이 배포 묶음에 들어오면 가장 새 배포를 취소한다.
  const deploy = jobs(read("deploy-dev.yml")).find((j) => j.name === "deploy");
  const cond = (jobValue(deploy, "if") ?? "").replace(/^\$\{\{\s*|\s*\}\}$/g, "");
  assert.match(cond, /needs\.build\.outputs\.fresh\s*==\s*'true'/);
  assert.doesNotMatch(cond, /\|\||!|always\(\)/, `조건이 fresh를 우회할 수 있다: ${cond}`);
});

test("dev 배포의 노트 단계는 release_notes.py가 실패해도 배포를 멈추지 않는다", async (t) => {
  // Runs the build job's notes step in a scratch repository whose release_notes.py exits with the given code.
  const build = jobs(read("deploy-dev.yml")).find((j) => j.name === "build");
  const step = runs(build.lines).find((r) => r.includes("scripts/release_notes.py"));
  assert.ok(step, "build 잡에 release_notes.py를 실행하는 단계가 없다");
  const run = (rc) => {
    const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "notes-step-"));
    try {
      fs.mkdirSync(path.join(dir, "scripts"));
      fs.writeFileSync(path.join(dir, "scripts/release_notes.py"), `import sys\nprint("원장 노트")\nsys.exit(${rc})\n`);
      fs.writeFileSync(path.join(dir, "scripts/changelog.py"), `print("변경 목록")\n`);
      // The user's git config (signing, hooks) stays out of the scratch repository.
      const gitEnv = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
      const git = (...a) => spawnSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8", env: gitEnv });
      git("init", "-q");
      git("commit", "-q", "--allow-empty", "-m", "x");
      git("tag", "2.3.12");
      const sha = git("rev-parse", "HEAD").stdout.trim();
      const notes = path.join(dir, "out/notes.md");
      const env = { ...process.env, VERSION: "2.3.13", NOTES: notes, GITHUB_SHA: sha, GITHUB_REPOSITORY: "o/r" };
      const r = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", step], { cwd: dir, env, encoding: "utf8" });
      return { status: r.status, notes: fs.existsSync(notes) ? fs.readFileSync(notes, "utf8") : "", out: r.stdout + r.stderr };
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
  await t.test("0이면 원장 노트", () => {
    const r = run(0);
    assert.equal(r.status, 0, r.out);
    assert.equal(r.notes, "원장 노트\n");
  });
  for (const rc of [3, 1, 2]) {
    await t.test(`${rc}이면 changelog.py`, () => {
      const r = run(rc);
      assert.equal(r.status, 0, r.out);
      assert.equal(r.notes, "변경 목록\n");
    });
  }
});

// ── deploy-dev.yml을 실행 단추로 시작해 브랜치를 골라 배포하기(ADR-089 §5) ──

test("dev 배포의 실행 단추는 서버 스크립트가 받는 브랜치만 고르게 한다", () => {
  const lines = read("deploy-dev.yml");
  const i = lines.findIndex((l) => /^ {8}options:/.test(l));
  assert.ok(i > 0, "options가 없다");
  const options = lines.slice(i + 1, blockEnd(lines, i)).map((l) => l.trim().replace(/^- ["']?|["']$/g, ""));
  assert.ok(options.includes("dev"), "dev로 돌아올 수 없다");
  // The server's deploy.sh accepts dev and release/X.Y only (DEV_BRANCH).
  for (const o of options) assert.match(o, /^(dev|release\/\d+\.\d+)$/);
  const def = lines.find((l) => /^ {8}default:/.test(l)).replace(/^\s*default:\s*["']?|["']$/g, "");
  assert.ok(options.includes(def), `처음 값 ${def}이 목록에 없다`);
});

test("dev 배포는 모든 잡이 같은 브랜치를 보고, 태그는 배포한 커밋에 만든다", () => {
  const lines = read("deploy-dev.yml");
  const checkouts = lines.filter((l) => /^\s*- uses: actions\/checkout@/.test(l)).length;
  // The input never names the ref itself: a value outside the list would run that commit's code in the build job. Each place
  // maps the listed release branch to a literal, and anything else to dev.
  const next = lines.map((l) => l.match(/^ {10}- "(release\/[\d.]+)"$/)?.[1]).filter(Boolean);
  assert.equal(next.length, 1, "release 브랜치가 하나가 아니면 아래 식을 함께 고친다");
  const pick = (other) => `\${{ inputs.branch == '${next[0]}' && '${next[0]}' || '${other}' }}`;
  assert.equal(lines.filter((l) => l.trim() === `ref: ${pick("")}`).length, checkouts, "ref가 없는 checkout은 dev의 커밋을 받는다");
  assert.ok(lines.includes(`  BRANCH: ${pick("dev")}`));
  assert.equal(lines.filter((l) => l.trim() === `DEV_BRANCH: ${pick("dev")}`).length, 1);
  const pre = jobs(lines).find((j) => j.name === "prerelease");
  const publish = runs(pre.lines).find((r) => r.includes("publish_release.sh"));
  // GITHUB_SHA is dev's tip even when the button deployed another branch.
  assert.match(publish, /bash "\$script" "\$BUILD_ID" "\$COMMIT" pre /);
  assert.ok(pre.lines.some((l) => /^\s*COMMIT: \$\{\{ needs\.deploy\.outputs\.commit \|\| needs\.retry\.outputs\.commit \}\}$/.test(l)));
});

test("dev 배포를 dev가 아닌 브랜치에서 시작하면 빌드하기 전에 멈춘다", () => {
  const plan = jobs(read("deploy-dev.yml")).find((j) => j.name === "plan");
  const step = runs(plan.lines)[0];
  const run = (ref, event = "push", input = "", branch = "dev") => spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", step],
    { env: { ...process.env, GITHUB_REF: ref, GITHUB_EVENT_NAME: event, INPUT_BRANCH: input, BRANCH: branch }, encoding: "utf8" }).status;
  assert.equal(run("refs/heads/dev"), 0);
  assert.equal(run("refs/heads/release/2.0"), 1);
  assert.equal(run("refs/heads/release/3.0"), 1);
  assert.equal(run("refs/heads/main"), 1);
  assert.equal(run("refs/heads/dev", "workflow_dispatch", "dev"), 0);
  assert.equal(run("refs/heads/dev", "workflow_dispatch", "release/2.0", "release/2.0"), 0);
  // BRANCH falls back to dev for a value outside the list: stop instead of deploying dev in its place.
  for (const x of ["feat/x", "refs/pull/1/head", "", "release/2.0 ", "release/3.0"]) assert.equal(run("refs/heads/dev", "workflow_dispatch", x), 1, x);
});

test("dev 배포는 고른 브랜치의 끝을 배포하고, 그사이 새 빌드가 머지되면 배포하지 않는다", async (t) => {
  // Runs the build and deploy jobs' tip checks in a scratch checkout. The stub deploy.sh names the build after APP_ROOT's HEAD.
  const all = jobs(read("deploy-dev.yml"));
  const tipCheck = (name) => runs(all.find((j) => j.name === name).lines).find((r) => r.includes("branch-tip"));
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "tip-check-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env0 = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const git = (cwd, ...a) => {
    const r = spawnSync("git", ["-C", cwd, "-c", "user.name=t", "-c", "user.email=t@t", ...a], { encoding: "utf8", env: env0 });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  const origin = path.join(dir, "origin");
  fs.mkdirSync(origin);
  git(origin, "init", "-q", "-b", "dev");
  git(origin, "commit", "-q", "--allow-empty", "-m", "dev");
  git(origin, "checkout", "-q", "-b", "release/2.0");
  git(origin, "commit", "-q", "--allow-empty", "-m", "next");
  const tip = { dev: git(origin, "rev-parse", "dev").slice(0, 7), "release/2.0": git(origin, "rev-parse", "release/2.0").slice(0, 7) };
  git(dir, "clone", "-q", origin, "common-bible");
  fs.mkdirSync(path.join(dir, "common-bible-server/scripts"), { recursive: true });
  fs.writeFileSync(path.join(dir, "common-bible-server/scripts/deploy.sh"), 'printf "build_commit=%s\\n" "$(git -C "$APP_ROOT" rev-parse HEAD | cut -c1-7)"\n');
  const run = (job, event, branch, planned) => {
    const out = path.join(dir, "output");
    fs.writeFileSync(out, "");
    const env = { ...env0, RUNNER_TEMP: dir, GITHUB_OUTPUT: out, GITHUB_EVENT_NAME: event, BRANCH: branch, PLAN_BUILD_COMMIT: planned };
    const r = spawnSync("bash", ["--noprofile", "--norc", "-eo", "pipefail", "-c", tipCheck(job)], { cwd: dir, env, encoding: "utf8" });
    return `${r.status} ${fs.readFileSync(out, "utf8").trim()}`.trim();
  };
  for (const branch of ["dev", "release/2.0"]) {
    await t.test(`${branch}의 끝이면 배포한다`, () => {
      assert.equal(run("build", "workflow_dispatch", branch, tip[branch]), "0 fresh=true");
      assert.equal(run("deploy", "workflow_dispatch", branch, tip[branch]), "0");
    });
  }
  await t.test("push로 시작했으면 늦은 실행에 맡기고 넘어간다", () => {
    assert.equal(run("build", "push", "dev", "0000000"), "0 fresh=false");
    assert.equal(run("deploy", "push", "dev", "0000000"), "0 skip=true");
  });
  await t.test("실행 단추로 시작했으면 멈춘다", () => {
    assert.equal(run("build", "workflow_dispatch", "release/2.0", tip.dev), "1");
    assert.equal(run("deploy", "workflow_dispatch", "release/2.0", tip.dev), "1");
  });
});

// ── ledger.yml: release/X.Y로 가는 PR(ADR-089, 전환한 뒤에는 2.4.x의 release/2.0, ADR-114) ──

test("원장 검사는 release/X.Y로 가는 PR에서도 dev와 같이 판정한다", async (t) => {
  // Runs the ledger job's step in a scratch checkout: dev has a.md, release/2.0 has a.md and b.md, then dev gains d.md.
  const step = runs(jobs(read("ledger.yml")).find((j) => j.name === "ledger").lines).find((r) => r.includes("docs/changes"));
  const dir = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "ledger-step-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const env = { ...process.env, GIT_CONFIG_GLOBAL: "/dev/null", GIT_CONFIG_NOSYSTEM: "1" };
  const git = (...args) => {
    const r = spawnSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { encoding: "utf8", env });
    assert.equal(r.status, 0, r.stdout + r.stderr);
  };
  const ledger = (name, text = "") => {
    fs.mkdirSync(path.join(dir, "docs/changes"), { recursive: true });
    fs.writeFileSync(path.join(dir, `docs/changes/${name}.md`), `---\ntitle: "${name}"\n---\n\n## 요약\n\n${name}${text}\n`);
  };
  const commit = (m) => { git("add", "-A"); git("commit", "-q", "-m", m); };
  git("init", "-q", "-b", "dev");
  ledger("a"); commit("a");
  git("checkout", "-q", "-b", "release/2.0"); ledger("b"); commit("b");
  git("checkout", "-q", "dev"); ledger("d"); commit("d");
  for (const b of ["dev", "release/2.0"]) git("update-ref", `refs/remotes/origin/${b}`, b);

  const check = (base, head) => {
    const e = { ...env, HEAD_REF: head, BASE_REF: base, HEAD_REPO: "o/r", REPO: "o/r" };
    return spawnSync("bash", ["-e", "-c", step], { cwd: dir, env: e, encoding: "utf8" }).status;
  };
  const topic = (name, from, make) => { git("checkout", "-q", "-B", name, from); make(); commit(name); };

  await t.test("새 원장이 있으면 통과", () => {
    topic("t1", "release/2.0", () => ledger("c"));
    assert.equal(check("release/2.0", "t1"), 0);
  });
  await t.test("원장이 없으면 막는다", () => {
    topic("t2", "release/2.0", () => fs.writeFileSync(path.join(dir, "x.txt"), "x"));
    assert.equal(check("release/2.0", "t2"), 1);
  });
  await t.test("release/2.0에 머지된 원장을 고치면 막는다", () => {
    topic("t3", "release/2.0", () => { ledger("b", " 고침"); ledger("c"); });
    assert.equal(check("release/2.0", "t3"), 1);
  });
  const mergeDev = (name, edit) => {
    git("checkout", "-q", "-B", name, "release/2.0");
    git("merge", "-q", "--no-ff", "--no-commit", "dev");
    edit(); commit(name);
  };
  await t.test("dev를 합치는 PR은 통과", () => {
    mergeDev("m1", () => ledger("m1"));
    assert.equal(check("release/2.0", "m1"), 0);
  });
  await t.test("dev를 합치면서 dev의 원장을 고치면 막는다", () => {
    mergeDev("m2", () => { ledger("m2"); ledger("d", " 고침"); });
    assert.equal(check("release/2.0", "m2"), 1);
  });
  await t.test("release/2.0을 dev로 앞당기는 PR은 통과", () => {
    mergeDev("m3", () => ledger("m3"));
    git("update-ref", "refs/remotes/origin/release/2.0", "m3");
    assert.equal(check("dev", "release/2.0"), 0);
  });
});

test("배포 키를 쓰는 잡은 배포할 때만 같은 동시 실행 묶음에 들어간다", async (t) => {
  // GitHub keeps one pending job per group and cancels the older one, so a job that will not deploy must never hold the
  // shared name: the group is `${{ <condition> && '<name>' || <a name unique to the run> }}` (SHARED_GROUP). The condition
  // is the job's `if:`, so a skipped job takes the unique name; a job without `if:` runs when the job it needs succeeded,
  // and the condition says exactly that (`needs.<job>.result == 'success'`).
  await perFile(t, (f, lines) => {
    const bad = [];
    const keyJobs = jobs(lines).filter(isKeyJob);
    if (keyJobs.length && lines.some((l) => /^concurrency:/.test(l))) bad.push("워크플로 전체에 동시 실행 묶음이 있다");
    for (const job of keyJobs) {
      const group = jobValue(job, "concurrency", "group");
      const m = group?.match(SHARED_GROUP);
      const cond = jobIf(job);
      if (!m) bad.push(`${job.name}: ${group}`);
      else if (cond && m[1] !== cond) bad.push(`${job.name}: 묶음의 조건(${m[1]})이 잡의 if(${cond})와 다르다`);
      else if (!cond && !/^needs\.[\w-]+\.result\s*==\s*'success'$/.test(m[1])) bad.push(`${job.name}: if가 없는데 묶음의 조건이 ${m[1]}이다`);
    }
    assert.deepEqual(bad, []);
  });
});

test("배포 키를 쓰는 잡의 묶음 이름은 환경이 정하고, 기다리는 잡을 취소하지 않는다", async (t) => {
  // The deploy and rollback jobs of one site queue in one group (dev → deploy-dev, prod → deploy-prod, data-prod →
  // deploy-data-prod). With cancel-in-progress a later job would stop a deploy or a rollback halfway.
  await perFile(t, (f, lines) => {
    const bad = [];
    for (const job of jobs(lines).filter(isKeyJob)) {
      const env = environmentOf(job);
      const name = jobValue(job, "concurrency", "group")?.match(SHARED_GROUP)?.[2];
      if (!ENV_GROUP[env] || name !== ENV_GROUP[env]) bad.push(`${job.name}: 환경 ${env}의 묶음이 ${name}이다(${ENV_GROUP[env]}여야 한다)`);
      if (jobValue(job, "concurrency", "cancel-in-progress") !== "false") bad.push(`${job.name}: cancel-in-progress가 false가 아니다`);
    }
    assert.deepEqual(bad, []);
  });
});

test("운영 배포 잡은 이 빌드로 이미 Release했으면 건너뛴다", () => {
  // released: 정식 태그 X.Y.Z가 같은 빌드 커밋의 다른 커밋에 있다. 운영을 되돌린 뒤라면 승인이 되돌린 빌드를 다시 배포하므로,
  // 승인 요청 없이 건너뛴다(되돌린 빌드로 돌아가는 것은 rollback.yml). retry와 release는 deploy를 따라 건너뛴다.
  const all = jobs(read("deploy-prod.yml"));
  const deploy = all.find((j) => j.name === "deploy");
  const cond = jobIf(deploy);
  assert.match(cond, /needs\.build\.outputs\.released\s*!=\s*'true'/);
  assert.doesNotMatch(cond, /\|\||always\(\)|cancelled\(\)|failure\(\)/, `조건이 released를 우회할 수 있다: ${cond}`);
  const retry = all.find((j) => j.name === "retry");
  assert.doesNotMatch(jobIf(retry), /always\(\)|cancelled\(\)|failure\(\)/, "retry가 건너뛴 deploy 없이 실행될 수 있다");
  assert.match(jobIf(all.find((j) => j.name === "release")), /needs\.build\.outputs\.released\s*!=\s*'true'/);
});

test("되돌리기 요약은 서버 스크립트의 보고 줄을 정한 형식일 때만 옮긴다", () => {
  // The report line carries text from the site's version.json; the summary is Markdown. Run the workflow's own pattern.
  const lines = read("rollback.yml");
  const def = lines.map((l) => l.match(/^\s*report_re='([^']+)'\s*$/)?.[1]).find(Boolean);
  assert.ok(def, "rollback.yml에 report_re='…'가 없다");
  const matches = (s) => spawnSync("bash", ["-c", '[[ $2 =~ $1 ]]', "-", def, s]).status === 0;
  for (const ok of ["==> Rolled back prod to 2.3.12.3 (app 270b16f)", "==> Rolled back dev to 2.3.11", "==> Rolled data on prod back to bd18d5e (format 1)"]) {
    assert.ok(matches(ok), ok);
  }
  for (const no of [
    "==> Rolled back prod to 2.3.12.3 <img src=x>",
    "==> Rolled back prod to [x](https://example.com)",
    "==> Rolled back prod to 2.3.12.3 | x |",
    "==> Rolled back staging to 2.3.12",
    "==> Rolled back prod to ",
  ]) {
    assert.ok(!matches(no), no);
  }
  const text = lines.join("\n");
  assert.match(text, /\[\[\s*\$report\s*=~\s*\$report_re\s*\]\]/, "보고 줄을 report_re로 확인하지 않는다");
  assert.doesNotMatch(text, /서버 스크립트의 보고: \$\{report:-없음\}/, "보고 줄을 확인 없이 요약에 적는다");
});

test("되돌리기는 대상마다 잡 하나이고, 연결 실패에도 다시 실행하지 않는다", () => {
  // A rollback is a swap: a second run swaps back. So no job runs after another (a retry job needs the first one's
  // outputs), and nothing sets the ssh tries (the server script tries once in rollback-ci whatever it says).
  const lines = read("rollback.yml");
  const all = jobs(lines);
  assert.deepEqual(all.map((j) => j.name).sort(), ["app-dev", "app-prod", "data-prod"]);
  const bad = [];
  for (const job of all) {
    if (jobValue(job, "if") !== `inputs.target == '${job.name}'`) bad.push(`${job.name}: if가 inputs.target == '${job.name}'이 아니다`);
    if (job.lines.some((l) => /^ {4}needs:/.test(l))) bad.push(`${job.name}: 다른 잡을 기다린다`);
  }
  const code = lines.filter((l) => !/^\s*#/.test(l));
  for (const word of ["CI_SSH_ATTEMPTS", "unreachable"]) if (code.some((l) => l.includes(word))) bad.push(`${word}를 쓴다`);
  assert.deepEqual(bad, []);
});

test("Release 이벤트로 시작하는 워크플로가 없다", () => {
  const bad = [];
  for (const f of FILES) {
    const lines = read(f);
    const i = lines.findIndex((l) => /^["']?on["']?:/.test(l));
    if (i < 0) continue;
    const on = [lines[i].replace(/^["']?on["']?:/, ""), ...lines.slice(i + 1, blockEnd(lines, i))].join("\n");
    if (/(^|[\s[,])release\b(?!-)/m.test(on.replace(/#.*$/gm, ""))) bad.push(f);
  }
  assert.deepEqual(bad, []);
});

// ── PR에서 데이터 키를 쓰는 워크플로(ADR-076 §2, §3) ──

/** Whether `pull_request` starts the workflow (`pull_request_target` is not this event). */
function startsOnPullRequest(lines) {
  const i = lines.findIndex((l) => /^["']?on["']?:/.test(l));
  if (i < 0) return false;
  const on = [lines[i].replace(/^["']?on["']?:/, ""), ...lines.slice(i + 1, blockEnd(lines, i))].join("\n").replace(/#.*$/gm, "");
  return /(^|[\s[,"'])pull_request(?![\w-])/m.test(on);
}

const FORK_GUARD = /github\.event\.pull_request\.head\.repo\.full_name\s*==\s*github\.repository\b/;

/** Problems of a workflow started by `pull_request` that reads secrets: one line each. Only DATA_DEPLOY_KEY may be
 * read, by jobs that skip fork PRs, in one step that removes the key file on exit before writing it. */
function pullRequestKeyProblems(lines) {
  if (!startsOnPullRequest(lines)) return [];
  const bad = [];
  lines.forEach((l, i) => {
    for (const m of l.replace(/(^|\s)#.*$/, "").matchAll(/\bsecrets\s*(?:\.\s*([\w-]+)|\[)/g)) {
      if (m[1] !== "DATA_DEPLOY_KEY") bad.push(`${i + 1}: DATA_DEPLOY_KEY 말고 시크릿을 읽는다`);
    }
  });
  const key = secretRef("DATA_DEPLOY_KEY");
  const keyLines = (ls) => ls.filter((l) => !/^\s*#/.test(l) && key.test(l.replace(/(^|\s)#.*$/, ""))).length;
  // The key given outside a step (workflow or job `env:`) reaches every step, the tests included. Top-level keys may
  // come in any order, so every line outside the jobs counts (a workflow `env:` written after `jobs:` too).
  const all = jobs(lines);
  if (keyLines(lines.filter((_, i) => !all.some((j) => i >= j.start && i < j.end)))) bad.push("워크플로 전체에 데이터 키를 준다");
  for (const job of all) {
    const keySteps = steps(job.lines).filter((s) => key.test(s));
    if (keyLines(job.lines) > keyLines(keySteps.join("\n").split("\n"))) bad.push(`${job.name}: 단계 밖(잡의 env 등)에서 키를 읽는다`);
    if (!keySteps.length) continue;
    // Every `||` alternative must itself skip fork PRs (or be the run button): `always() || <guard>` lets them in. A `!`
    // in an alternative may negate the guard (`!(<guard>)`), so it counts as open.
    const cond = jobIf(job);
    const open = cond
      .split("||")
      .some((alt) => /!/.test(alt) || (!FORK_GUARD.test(alt) && !/^\s*github\.event_name\s*==\s*'workflow_dispatch'\s*$/.test(alt)));
    if (!FORK_GUARD.test(cond) || open) bad.push(`${job.name}: 포크 PR을 거르는 조건이 없다`);
    if (keySteps.length > 1) bad.push(`${job.name}: 키를 읽는 단계가 둘 이상이다`);
    for (const s of keySteps) {
      const code = runs(s.split("\n")).join("\n");
      const trap = code.search(/^\s*trap\s+['"][^'"]*\brm\s+-f\s+[^'"]*~\/\.ssh\/data_key\b[^'"]*['"]\s+EXIT\b/m);
      // Any mention of the key file before the trap (`>`, `tee`, `cp`, …) may write it before removal is set up.
      const write = code.search(/(?:~|\$\{?HOME\}?)\/\.ssh\/data_key\b/);
      if (trap < 0) bad.push(`${job.name}: 단계가 끝날 때 키 파일을 지우지 않는다(trap … EXIT)`);
      else if (write >= 0 && write < trap) bad.push(`${job.name}: 키 파일을 지우는 trap보다 먼저 키를 쓴다`);
    }
  }
  return bad;
}

test("PR에서 데이터 키를 쓰는 잡은 포크 PR을 거르고, 키를 읽은 단계에서 키 파일을 지운다", async (t) => {
  await perFile(t, (f, lines) => assert.deepEqual(pullRequestKeyProblems(lines), []));
});

test("PR 데이터 키 규칙은 빠진 조건과 다른 시크릿을 찾는다", () => {
  const wf = ({ guard = true, trap = true, other = false } = {}) => [
    "on:",
    "  pull_request:",
    "jobs:",
    "  e2e:",
    ...(guard ? ["    if: github.event.pull_request.head.repo.full_name == github.repository"] : []),
    "    steps:",
    "      - name: 받기",
    "        env:",
    "          DATA_DEPLOY_KEY: ${{ secrets.DATA_DEPLOY_KEY }}",
    ...(other ? ["          X: ${{ secrets.DEV_DEPLOY_SSH_KEY }}"] : []),
    "        run: |",
    ...(trap ? ["          trap 'rm -f ~/.ssh/data_key ~/.ssh/config' EXIT"] : []),
    "          printf '%s\\n' \"$DATA_DEPLOY_KEY\" > ~/.ssh/data_key",
    "      - run: python -m pytest",
  ];
  assert.deepEqual(pullRequestKeyProblems(wf()), []);
  assert.equal(pullRequestKeyProblems(wf({ guard: false })).length, 1);
  assert.equal(pullRequestKeyProblems(wf({ trap: false })).length, 1);
  assert.equal(pullRequestKeyProblems(wf({ other: true })).length, 1);
  const E = "${{ secrets.DATA_DEPLOY_KEY }}";
  const jobEnv = ["on:", "  pull_request:", "jobs:", "  e2e:", "    if: github.event.pull_request.head.repo.full_name == github.repository",
    "    env:", `      DATA_DEPLOY_KEY: ${E}`, "    steps:", "      - run: python -m pytest"];
  assert.equal(pullRequestKeyProblems(jobEnv).length, 1, "잡의 env로 준 키를 찾지 못했다");
  const wfEnv = ["on:", "  pull_request:", "env:", `  DATA_DEPLOY_KEY: ${E}`, "jobs:", "  e2e:", "    steps:", "      - run: python -m pytest"];
  assert.equal(pullRequestKeyProblems(wfEnv).length, 1, "워크플로의 env로 준 키를 찾지 못했다");
  const orGuard = wf().map((l) => l.replace("if: github", "if: always() || github"));
  assert.equal(pullRequestKeyProblems(orGuard).length, 1, "|| 로 연 포크 조건을 찾지 못했다");
  const dispatch = wf().map((l) => l.replace("if: github", "if: github.event_name == 'workflow_dispatch' || github"));
  assert.deepEqual(pullRequestKeyProblems(dispatch), []);
  const teeFirst = wf().flatMap((l) => (l.includes("trap 'rm") ? ["          printf x | tee ~/.ssh/data_key", l] : [l]));
  assert.equal(pullRequestKeyProblems(teeFirst).length, 1, "trap 앞에서 tee로 쓴 키를 찾지 못했다");
  const wfEnvLast = ["on:", "  pull_request:", "jobs:", "  e2e:", "    steps:", "      - run: python -m pytest", "env:", `  DATA_DEPLOY_KEY: ${E}`];
  assert.equal(pullRequestKeyProblems(wfEnvLast).length, 1, "jobs 뒤에 둔 워크플로의 env를 찾지 못했다");
  const quoted = wf().map((l) => (l === "  pull_request:" ? '  "pull_request":' : l));
  assert.equal(pullRequestKeyProblems(quoted.map((l) => (l.startsWith("    if:") ? "    if: always()" : l))).length, 1, "따옴표로 쓴 pull_request를 읽지 못했다");
  const negated = wf().map((l) => l.replace("if: github.event.pull_request.head.repo.full_name == github.repository", "if: !(github.event.pull_request.head.repo.full_name == github.repository)"));
  assert.equal(pullRequestKeyProblems(negated).length, 1, "부정한 포크 조건을 찾지 못했다");
  const homeFirst = wf().flatMap((l) => (l.includes("trap 'rm") ? ['          printf x > "$HOME/.ssh/data_key"', l] : [l]));
  assert.equal(pullRequestKeyProblems(homeFirst).length, 1, "trap 앞에서 $HOME 경로로 쓴 키를 찾지 못했다");
  assert.deepEqual(pullRequestKeyProblems(["on:", "  push:", "jobs:"]), []);
  assert.ok(startsOnPullRequest(read("e2e.yml")), "e2e.yml이 pull_request로 시작하지 않는다");
});
