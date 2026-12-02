// ── scripts/shell_revisions.mjs: 배포한 sw-version.js에 셸 파일의 해시 목록을 더한다(ADR-021 §5) ──
// Run with: node --test tests/unit/shell_revisions.test.js
//
// The server repo's build-deploy.sh runs the script on the unzipped build, last. sw.js copies a shell file from an
// older shell cache only when the copy's revision equals the map's, so the map must name exactly the files sw.js
// precaches, hash the deployed bytes, and come out the same on every rebuild of a commit (promote compares).

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import crypto from "node:crypto";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { MAP_GLOBAL, inMap, mapLine, revisionMap, revisionOf, shellFiles, withMap } from "../../scripts/shell_revisions.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "../..");
const SCRIPT = path.join(REPO_ROOT, "scripts", "shell_revisions.mjs");
const SW_SOURCE = fs.readFileSync(path.join(REPO_ROOT, "sw.js"), "utf8");

/** SHELL_FILES as sw.js itself builds it (the whole worker run in a vm). */
function evaluatedShellFiles() {
  const ctx = {
    importScripts: (url) => { if (url === "/sw-version.js") ctx.APP_VERSION = "0.0.0"; },
    location: { hostname: "bible.anglican.kr" },
    navigator: { onLine: true },
    addEventListener: () => {},
    URL, Set,
  };
  ctx.self = ctx;
  vm.createContext(ctx);
  vm.runInContext(SW_SOURCE + "\nglobalThis.__files = SHELL_FILES;", ctx);
  return [...ctx.__files];
}

const TREES = [];
test.after(() => { for (const t of TREES) fs.rmSync(t, { recursive: true, force: true }); });

/** A deploy tree holding this repo's app shell files (the data is not in the app build). */
function makeTree() {
  const tree = fs.mkdtempSync(path.join(os.tmpdir(), "shell-rev-"));
  TREES.push(tree);
  for (const url of shellFiles(SW_SOURCE)) {
    if (url.startsWith("/data/")) continue;
    const dst = path.join(tree, url.slice(1));
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(path.join(REPO_ROOT, url.slice(1)), dst);
  }
  return tree;
}

test("shellFiles: sw.js의 SHELL_FILES를 워커가 만드는 배열 그대로 읽는다", () => {
  assert.deepEqual(shellFiles(SW_SOURCE), evaluatedShellFiles());
  assert.throws(() => shellFiles("const OTHER = [];"), /SHELL_FILES array not found/);
});

test("revisionOf: SHA-256의 앞 16자리", () => {
  const bytes = Buffer.from("self.APP_VERSION = \"2.4.0\";\n");
  assert.equal(revisionOf(bytes), crypto.createHash("sha256").update(bytes).digest("hex").slice(0, 16));
  assert.match(revisionOf(bytes), /^[0-9a-f]{16}$/);
});

test("revisionMap: 앱 셸 파일만, 경로 차례로 담는다. sw-version.js와 데이터는 뺀다", () => {
  const tree = makeTree();
  const map = revisionMap(shellFiles(SW_SOURCE), tree);
  const want = shellFiles(SW_SOURCE).filter((u) => u !== "/sw-version.js" && !u.startsWith("/data/")).sort();
  assert.deepEqual(Object.keys(map), want);
  assert.ok(!inMap("/sw-version.js") && !inMap("/data/books.json") && inMap("/index.html"));
  assert.equal(map["/index.html"], revisionOf(fs.readFileSync(path.join(tree, "index.html"))));
  // A listed app file missing from the build stops it: the worker's install would fail on it.
  fs.rmSync(path.join(tree, "js", "app.js"));
  assert.throws(() => revisionMap(shellFiles(SW_SOURCE), tree), /missing from the deploy tree: \/js\/app\.js/);
});

test("withMap: sw-version.js에 한 줄을 더하고, 실행하면 버전과 목록이 함께 선다", () => {
  const map = { "/js/app.js": "0123456789abcdef", "/css/style.css": "fedcba9876543210" };
  const out = withMap('self.APP_VERSION = "2.4.0-aaaaaaa";', map);
  assert.equal(out, 'self.APP_VERSION = "2.4.0-aaaaaaa";\n' + mapLine(map));
  const ctx = vm.createContext({});
  ctx.self = ctx;
  vm.runInContext(out, ctx);
  assert.equal(ctx.APP_VERSION, "2.4.0-aaaaaaa");
  assert.deepEqual(JSON.parse(JSON.stringify(ctx[MAP_GLOBAL])), map);
  assert.throws(() => withMap(out, map), /already sets SHELL_REVISIONS/);
  // The deploy check reads APP_VERSION with this pattern (server deploy.sh); the extra line must not break it.
  assert.equal(out.match(/self\.APP_VERSION\s*=\s*"([^"]*)"/)[1], "2.4.0-aaaaaaa");
});

test("스크립트: 같은 트리에 두 번 실행하면 같은 바이트가 나온다", () => {
  const outputs = [];
  for (let i = 0; i < 2; i++) {
    const tree = makeTree();
    fs.writeFileSync(path.join(tree, "sw-version.js"), 'self.APP_VERSION = "2.4.0-aaaaaaa";\n');
    execFileSync(process.execPath, [SCRIPT, path.join(REPO_ROOT, "sw.js"), tree], { stdio: "pipe" });
    outputs.push(fs.readFileSync(path.join(tree, "sw-version.js"), "utf8"));
  }
  assert.equal(outputs[0], outputs[1]);
  assert.match(outputs[0], /^self\.APP_VERSION = "2\.4\.0-aaaaaaa";\nself\.SHELL_REVISIONS = \{"\/assets\//);
});
