// shell_revisions.mjs — add the shell revision map to the deployed sw-version.js.
//
//   node scripts/shell_revisions.mjs <sw.js> <deploy tree>
//
// Reads the SHELL_FILES list from <sw.js> (the app checkout's source), hashes each listed file as it
// sits in <deploy tree> — the deploy zip's final contents: JS and CSS already stripped, version.json
// already carrying app_commit — and appends one line to <deploy tree>/sw-version.js:
//
//   self.SHELL_REVISIONS = {"/css/style.css":"3f2a1c…", …};
//
// The service worker fetches a listed file with `?v=<revision>` and copies it from an older shell
// cache instead when the copy's stored revision is the same (sw.js SHELL_INSTALL, app ADR-021 §5).
// The server repo's build-deploy.sh runs this last, on the unzipped build, and zips the new
// sw-version.js back. An app commit without this script builds without a map, and sw.js then
// fetches every shell file with `?v=<APP_VERSION>` as before.
//
// Left out of the map: /sw-version.js (it holds the map, so it cannot hold its own hash; it changes
// with every build anyway) and /data/* (the data is deployed separately, app ADR-061, so the app
// build does not have it). A listed app file missing from the tree stops the build: the worker's
// install would fail on it.
//
// The output is deterministic — paths in code-unit order, JSON without spaces — so a rebuild of the
// same commit (promote, app ADR-052 §4) writes the same bytes.

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

const IS_MAIN = !!process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

/** Hex digits of SHA-256 kept as the revision (64 bits). sw.js `contentRevision` keeps the same. */
export const REVISION_HEX_LENGTH = 16;
export const MAP_GLOBAL = "SHELL_REVISIONS";
const SELF = "/sw-version.js";

/**
 * The string literals of sw.js's `const SHELL_FILES = [ … ];` (tests/unit/shell_revisions.test.js checks this against
 * the array the worker itself builds).
 * @param {string} swSource
 * @returns {string[]}
 */
export function shellFiles(swSource) {
  const block = swSource.match(/const\s+SHELL_FILES\s*=\s*\[([\s\S]*?)\];/);
  if (!block) throw new Error("SHELL_FILES array not found in sw.js");
  const files = [...block[1].replace(/\/\/[^\n]*/g, "").matchAll(/"([^"]+)"/g)].map((m) => m[1]);
  if (!files.length) throw new Error("SHELL_FILES is empty in sw.js");
  return files;
}

/** @param {Uint8Array} bytes @returns {string} */
export function revisionOf(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex").slice(0, REVISION_HEX_LENGTH);
}

/** @param {string} url */
export function inMap(url) {
  return url !== SELF && !url.startsWith("/data/");
}

/**
 * @param {string[]} files  SHELL_FILES
 * @param {string} tree     the deploy tree
 * @returns {Record<string, string>} path → revision, keys sorted
 */
export function revisionMap(files, tree) {
  const missing = [];
  /** @type {Record<string, string>} */
  const map = {};
  for (const url of [...files].filter(inMap).sort()) {
    const file = path.join(tree, url.slice(1));
    if (!fs.existsSync(file)) { missing.push(url); continue; }
    map[url] = revisionOf(fs.readFileSync(file));
  }
  if (missing.length) throw new Error(`shell files missing from the deploy tree: ${missing.join(", ")}`);
  return map;
}

/** @param {Record<string, string>} map */
export function mapLine(map) {
  return `self.${MAP_GLOBAL} = ${JSON.stringify(map)};\n`;
}

/**
 * sw-version.js with the map line appended.
 * @param {string} text  the deploy tree's sw-version.js
 * @param {Record<string, string>} map
 */
export function withMap(text, map) {
  if (text.includes(MAP_GLOBAL)) throw new Error(`sw-version.js already sets ${MAP_GLOBAL}`);
  return (text.endsWith("\n") ? text : text + "\n") + mapLine(map);
}

function main([swPath, tree]) {
  if (!swPath || !tree) {
    console.error("usage: node scripts/shell_revisions.mjs <sw.js> <deploy tree>");
    return 2;
  }
  const map = revisionMap(shellFiles(fs.readFileSync(swPath, "utf8")), tree);
  const target = path.join(tree, SELF.slice(1));
  fs.writeFileSync(target, withMap(fs.readFileSync(target, "utf8"), map));
  console.log(`Shell revisions: ${Object.keys(map).length} files in sw-version.js`);
  return 0;
}

if (IS_MAIN) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (err) {
    console.error(`ERROR: ${err instanceof Error ? err.message : err}`);
    process.exitCode = 1;
  }
}
