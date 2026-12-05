// ── .github/workflows/*.yml: 배포 키와 서버 저장소를 다루는 규칙 ──
// Run with: node --test tests/unit/workflows.test.js
//
// The workflows are read as text (no YAML library: the unit tests need no dependency). The reader knows only what
// these files use: jobs at two spaces under `jobs:`, block sequences of steps, `run:` as one line or a `|`/`>`
// block, and anchors (`&name`) with aliases (`*name`). A job that reuses steps or an environment through an alias
// is checked against the anchored text, so `retry: steps: *deploy-steps` is held to the same rules as `deploy`.

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DIR = path.join(ROOT, ".github/workflows");
const FILES = fs.readdirSync(DIR).filter((f) => /\.ya?ml$/.test(f)).sort();
const read = (f) => fs.readFileSync(path.join(DIR, f), "utf8").split("\n");

// 배포 키와 그 키를 꺼낼 수 있는 환경(머지로 시작하는 배포의 설계 §8의 1).
const KEY_ENV = { DEV_DEPLOY_SSH_KEY: "dev", PROD_DEPLOY_SSH_KEY: "prod", DATA_PROD_DEPLOY_SSH_KEY: "data-prod" };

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

/** A job-level value: `key: value` on the job, or `key:` with `sub: value` under it (sub given), or null. */
function jobValue(job, key, sub) {
  const re = new RegExp(`^ {4}${key}:`);
  const i = job.lines.findIndex((l) => re.test(l));
  if (i < 0) return null;
  const inline = job.lines[i].replace(re, "").replace(/^\s*&[\w-]+/, "").trim();
  if (inline || !sub) return inline;
  const subRe = new RegExp(`^\\s*${sub}:\\s*`);
  const line = job.lines.slice(i + 1, blockEnd(job.lines, i)).find((l) => subRe.test(l));
  return line ? line.replace(subRe, "").trim() : null;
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
  const inline = lines[i].replace(/^permissions:/, "").trim();
  if (inline) return norm(inline);
  const line = lines.slice(i + 1, blockEnd(lines, i)).find((l) => /^\s+contents:/.test(l));
  return line ? norm(line.replace(/^\s+contents:\s*/, "").trim()) : null;
}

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
    "scripts/release_notes.py",
    "package.json",
    "package-lock.json",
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
  // toJSON(secrets) and `secrets: inherit` hand every secret over without naming it, past the checks below.
  const bad = [];
  for (const f of FILES) {
    read(f).forEach((line, i) => {
      if (/toJSON\s*\(\s*secrets\s*\)/i.test(line) || /^\s*secrets:\s*inherit\b/.test(line)) bad.push(`${f}:${i + 1} ${line.trim()}`);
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

test("배포 키를 쓰는 잡은 npm과 node를 실행하지 않는다", async (t) => {
  await perFile(t, (f, lines) => {
    const bad = [];
    for (const job of jobs(lines).filter(isKeyJob)) {
      for (const word of npmWords(job)) bad.push(`${job.name}: ${word}`);
      if (setsUpNode(job)) bad.push(`${job.name}: actions/setup-node`);
    }
    assert.deepEqual(bad, []);
  });
});

test("쓰기 권한이 있는 잡은 npm이나 앱과 데이터 코드를 실행한 잡의 출력에서 정한 이름만 읽는다", async (t) => {
  // A tool run by npm, or a script of the app or data checkout, can tamper with the runner and so with that job's outputs. A job
  // with a write token must not take a tag name or a commit from there: only flags that can merely suppress its work.
  const ALLOWED = new Set(["released"]);
  await perFile(t, (f, lines) => {
    const all = jobs(lines);
    const untrusted = new Set(
      all.filter((job) => npmWords(job).length || setsUpNode(job) || checkoutCodeUses(job).length).map((job) => job.name),
    );
    const bad = [];
    for (const job of all.filter((j) => contentsPermission(lines, j) === "write")) {
      for (const l of job.lines) {
        if (/toJSON\s*\(\s*needs\b/.test(l)) bad.push(`${job.name}: ${l.trim()}`);
        for (const m of l.matchAll(/\bneeds\s*\.\s*([\w-]+)\s*\.\s*outputs\b(?:\s*\.\s*([\w-]+))?/g)) {
          if (untrusted.has(m[1]) && !ALLOWED.has(m[2])) bad.push(`${job.name}: needs.${m[1]}.outputs.${m[2] ?? "?"}`);
        }
      }
    }
    assert.deepEqual(bad, []);
  });
});

test("배포 키를 쓰는 잡은 앱과 데이터 checkout의 파일을 실행하지 않는다", async (t) => {
  // The app and data checkouts are read as git data and files only (checkoutCodeUses).
  await perFile(t, (f, lines) => {
    const bad = [];
    for (const job of jobs(lines).filter(isKeyJob)) {
      for (const use of checkoutCodeUses(job)) bad.push(`${job.name}: ${use}`);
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

test("배포 키를 쓰는 잡은 배포할 때만 같은 동시 실행 묶음에 들어간다", async (t) => {
  // GitHub keeps one pending job per group and cancels the older one, so a job that will not deploy must never hold the
  // shared name: the group is `${{ <needs condition> && '<name>' || <a name unique to the run> }}`. A job chosen by a
  // dispatch input (rollback.yml) may use `inputs.` instead of `needs.`, and then the condition must be the job's `if:`.
  const shared = /^\$\{\{\s*(.*\b(?:needs|inputs)\.[^|]*?)\s*&&\s*'([\w-]+)'\s*\|\|\s*(.*\bgithub\.run_id\b.*?)\s*\}\}$/;
  await perFile(t, (f, lines) => {
    const bad = [];
    const keyJobs = jobs(lines).filter(isKeyJob);
    if (keyJobs.length && lines.some((l) => /^concurrency:/.test(l))) bad.push("워크플로 전체에 동시 실행 묶음이 있다");
    for (const job of keyJobs) {
      const group = jobValue(job, "concurrency", "group");
      const m = group?.match(shared);
      if (!m) bad.push(`${job.name}: ${group}`);
      else if (!/\bneeds\./.test(m[1]) && m[1] !== (jobValue(job, "if") ?? "").replace(/^\$\{\{\s*|\s*\}\}$/g, "")) {
        bad.push(`${job.name}: 묶음의 조건(${m[1]})이 잡의 if와 다르다`);
      }
    }
    assert.deepEqual(bad, []);
  });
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
