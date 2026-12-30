// Unit tests for tools/perf/measure.py: it opens the production site, so it must cut off the same Google Analytics
// addresses as the e2e suite (tests/e2e/conftest.py), or every measurement is counted as a visit.
// Run with: node --test tests/unit/measure.test.js
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), "utf8");

/** The strings of a Python tuple assigned at the top level, comments aside. @param {string} source @param {string} name */
function tuple(source, name) {
  const body = source.replace(/#.*$/gm, "").match(new RegExp(`^${name} = \\(([^)]*)\\)`, "m"))?.[1] ?? "";
  return [...body.matchAll(/"([^"]+)"/g)].map((m) => m[1]);
}

test("measure.py는 e2e와 같은 구글 애널리틱스 주소를 막고, 같은 주소로 막히는지 본다", () => {
  const [tool, suite] = [read("tools/perf/measure.py"), read("tests/e2e/conftest.py")];
  const hosts = tuple(suite, "ANALYTICS_HOSTS");
  assert.ok(hosts.length >= 5, `conftest.py의 목록을 읽지 못했다: ${hosts}`);
  assert.deepEqual(tuple(tool, "ANALYTICS_HOSTS"), hosts);
  const probe = /^ANALYTICS_PROBE_URL = "([^"]+)"/m;
  assert.equal(tool.match(probe)?.[1], suite.match(probe)?.[1]);
});
