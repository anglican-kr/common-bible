// strip_deploy.mjs — remove comments and whitespace from the deployed copy of the app's JS and CSS.
//
//   node scripts/strip_deploy.mjs <src root> <out dir> <path>...
//
// Reads every *.js and *.css file under the given paths (files or directories, relative to
// <src root>), writes the stripped copy to <out dir>/<same path> and prints the sizes. Other files
// are not copied. The source tree is never modified: the repo keeps its comments, and only the
// deploy build (the server repo's build-deploy.sh, which zips <out dir> over the plain copy) loses
// them. ADR-001 「빌드 단계」, user decision 2026-12-02.
//
// What changes, and what does not:
//   - JS goes through terser with compress and mangle off. terser parses the file and prints the
//     same syntax tree without comments and without line breaks. Only `/*! … */` comments stay: the
//     licence notices of third-party work copied into the code (THIRD-PARTY-NOTICES.md). No identifier is renamed, nothing is
//     bundled, and no syntax is rewritten for older browsers. Its printer still picks its own spelling
//     for a few tokens (quotes, `{a: a}` as `{a}`, escapes in untagged templates); the checks below
//     accept those only when the tree is the same.
//   - CSS goes through stripCss below: comments go, whitespace runs become one space, and a space is
//     dropped only next to `{`, `}`, `;` and `,`. Nothing else in the file changes.
//   - sw-version.js is left alone: build-deploy.sh rewrites its APP_VERSION line by a regex and
//     deploy.sh reads it back the same way.
//
// Checks — any failure prints the file and exits 1, so the build stops:
//   - the pinned tool versions (package.json devDependencies, exact) are the installed ones, so the
//     dev build and the promote build of the same commit come out byte for byte the same (the server
//     compares them file by file before production moves, app ADR-052 §4);
//   - JS: the output parses as the same kind as the source (classic script or module) in acorn, a
//     parser independent of terser's, and its syntax tree equals the source's (positions, comments
//     and the spellings above ignored); the output also parses in V8 (vm.Script for classic scripts,
//     `node --check --input-type=module` for modules);
//   - CSS: the output has the same tokens as the source in the same order (whitespace and comments
//     aside), and every space it removed sat next to `{`, `}`, `;` or `,`.

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import vm from "node:vm";
import { spawnSync } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const IS_MAIN = !!process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

// Loaded here rather than by static imports so a checkout without `npm ci` gets one clear line.
/** @type {typeof import("terser").minify} */
let minify;
/** @type {typeof import("acorn")} */
let acorn;
try {
  ({ minify } = await import("terser"));
  acorn = await import("acorn");
} catch (e) {
  const msg = `terser or acorn is not installed in the app checkout. Run: cd ${REPO_ROOT} && npm ci (${e instanceof Error ? e.message : e})`;
  if (!IS_MAIN) throw new Error(msg);
  console.error(`ERROR: ${msg}`);
  process.exit(1);
}

/** Files left as they are (paths relative to the src root). */
export const KEEP_AS_IS = new Set(["sw-version.js"]);

/** The tools whose output must not drift between machines. */
const PINNED = ["terser", "acorn"];

// ── versions ────────────────────────────────────────────────────────────────

/** Throws unless node_modules holds exactly the versions package.json pins. */
export function checkToolVersions(root = REPO_ROOT) {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  for (const name of PINNED) {
    const want = pkg.devDependencies?.[name];
    if (!want || !/^\d+\.\d+\.\d+$/.test(want)) {
      throw new Error(`package.json must pin ${name} to an exact version (found ${JSON.stringify(want)})`);
    }
    const file = path.join(root, "node_modules", name, "package.json");
    if (!fs.existsSync(file)) throw new Error(`${name} is not installed in the app checkout. Run: cd ${root} && npm ci`);
    const have = JSON.parse(fs.readFileSync(file, "utf8")).version;
    if (have !== want) throw new Error(`${name} ${have} is installed, package.json pins ${want}. Run: cd ${root} && npm ci`);
  }
}

// ── JS ──────────────────────────────────────────────────────────────────────

/** @param {string} code @param {"script"|"module"} sourceType */
function parseAs(code, sourceType) {
  return acorn.parse(code, { ecmaVersion: "latest", sourceType });
}

/** @param {string} code @param {"script"|"module"} sourceType */
function parses(code, sourceType) {
  try {
    parseAs(code, sourceType);
    return true;
  } catch {
    return false;
  }
}

/**
 * "script" when the file parses as a classic script, else "module". The browser decides by how it
 * loads a file, not by its text, but a file that parses as a script has the same tree either way,
 * and a module with import or export does not parse as a script (tests/unit/tsconfig.test.js keeps
 * every module that way).
 * @param {string} code
 * @returns {"script"|"module"}
 */
export function jsKind(code) {
  if (parses(code, "script")) return "script";
  parseAs(code, "module"); // throws the module parse error
  return "module";
}

const TERSER_OPTIONS = {
  ecma: 2022, // tsconfig target; lets the printer keep modern syntax as it is
  compress: false,
  mangle: false,
  format: {
    comments: /^!/, // licence notices written `/*! … */` stay in the deployed copy (MIT asks for them, #1205)
    ascii_only: false, // keep Korean text as UTF-8, as in the source
    keep_numbers: true,
    keep_quoted_props: true,
    wrap_func_args: false,
  },
};

/**
 * @param {string} code
 * @returns {Promise<{code: string, kind: "script"|"module"}>}
 */
export async function stripJs(code) {
  const kind = jsKind(code);
  const r = await minify(code, { ...TERSER_OPTIONS, module: kind === "module" });
  if (typeof r.code !== "string") throw new Error("terser returned no code");
  return { code: r.code, kind };
}

const POSITION_KEYS = new Set(["start", "end", "loc", "range", "raw"]);

/** Node type → its key that holds a list of statements. */
const STATEMENT_LISTS = /** @type {Record<string, string>} */ ({
  Program: "body",
  BlockStatement: "body",
  StaticBlock: "body",
  SwitchCase: "consequent",
});

/**
 * The syntax tree as plain data, without what the printer may spell differently: positions, the raw
 * text of literals (the value stays), the spelling of a plain property key (its string stays), the
 * shorthand flag of `{a}` / `{a: a}`, the raw text of untagged template parts (the cooked string
 * stays; tagged templates keep raw, the tag can read it), and empty statements in a statement list
 * (`};` or `x;;` — a printer may drop the stray `;`, and it does nothing there). An empty statement
 * that is itself a body (`if (a);`, `for (;;);`) stays.
 */
function normalize(node, tagged = false) {
  if (Array.isArray(node)) return node.map((n) => normalize(n, tagged));
  if (!node || typeof node !== "object") return node;
  /** @type {Record<string, unknown>} */
  const out = {};
  for (const key of Object.keys(node)) {
    if (POSITION_KEYS.has(key)) continue;
    // `{__proto__}` makes an own property, `{__proto__: __proto__}` sets the prototype.
    if (key === "shorthand" && !(node.key?.name === "__proto__" || node.key?.value === "__proto__")) continue;
    const v = node[key];
    if (STATEMENT_LISTS[node.type] === key) {
      out[key] = v.filter((n) => n.type !== "EmptyStatement").map((n) => normalize(n, false));
    } else if (node.type === "TemplateElement" && key === "value") {
      out.cooked = v.cooked;
      if (tagged) out.rawText = v.raw;
    } else if (node.type === "TaggedTemplateExpression" && key === "quasi") {
      out.quasi = normalize(v, true);
    } else if (node.type === "TemplateLiteral" && key === "quasis") {
      out.quasis = v.map((q) => normalize(q, tagged));
    } else if (node.type === "Literal" && key === "value" && (node.regex || typeof v === "bigint")) {
      continue; // `regex` (pattern, flags) or `bigint` (digits) carries it
    } else if (key === "key" && !node.computed && v && (v.type === "Literal" || v.type === "Identifier")) {
      // A plain property key is its string: `"12.17"`, `12.17` and `"a"`, `a` are the same key.
      out.key = { keyName: String(v.type === "Identifier" ? v.name : v.value) };
    } else {
      out[key] = normalize(v, false);
    }
  }
  return out;
}

/**
 * Path of the first difference between two normalized trees, such as
 * `Program.body[12](FunctionDeclaration).body.body[3](ReturnStatement).argument`, with both values.
 * @param {unknown} a @param {unknown} b @param {string} at
 * @returns {string | null}
 */
function firstDiff(a, b, at = "Program") {
  if (a === b) return null;
  const short = (v) => {
    const t = JSON.stringify(v) ?? String(v);
    return t.length > 120 ? `${t.slice(0, 120)}…` : t;
  };
  const here = () => `${at}\n  source ${short(a)}\n  output ${short(b)}`;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return here();
  if (Array.isArray(a) !== Array.isArray(b)) return here();
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const type = /** @type {any} */ (a[i])?.type;
      const d = firstDiff(a[i], b[i], `${at}[${i}]${type ? `(${type})` : ""}`);
      if (d) return d;
    }
    return null;
  }
  const ra = /** @type {Record<string, unknown>} */ (a);
  const rb = /** @type {Record<string, unknown>} */ (b);
  for (const k of new Set([...Object.keys(ra), ...Object.keys(rb)])) {
    const d = firstDiff(ra[k], rb[k], `${at}.${k}`);
    if (d) return d;
  }
  return null;
}

/**
 * Throws unless `out` is the same program as `src`: same kind, same syntax tree, and it parses in
 * every mode the source parses in. `name` (the file) leads the message.
 * @param {string} src @param {string} out @param {"script"|"module"} kind @param {string} [name]
 */
export function checkJsTree(src, out, kind, name = "<input>") {
  for (const mode of /** @type {const} */ (["script", "module"])) {
    if (parses(src, mode) && !parses(out, mode)) throw new Error(`${name}: the output does not parse as a ${mode}`);
  }
  const a = normalize(parseAs(src, kind));
  const b = normalize(parseAs(out, kind));
  if (JSON.stringify(a) !== JSON.stringify(b)) {
    throw new Error(`${name}: the output's syntax tree differs from the source's at ${firstDiff(a, b)}`);
  }
}

/**
 * Throws unless V8 parses `code`: vm.Script for a classic script, `node --check` for a module.
 * @param {string} code @param {"script"|"module"} kind @param {string} name
 */
export function checkJsV8(code, kind, name) {
  if (kind === "script") {
    new vm.Script(code, { filename: name }); // compiles, does not run
    return;
  }
  const r = spawnSync(process.execPath, ["--input-type=module", "--check"], { input: code, encoding: "utf8" });
  if (r.status !== 0) throw new Error(`node --check failed:\n${(r.stderr || r.error?.message || "").trim()}`);
}

// ── CSS ─────────────────────────────────────────────────────────────────────

/**
 * @typedef {{ t: "ws" | "comment" | "str" | "url" | "esc" | "ch", v: string }} CssToken
 */

const HEX = /[0-9a-fA-F]/;
const WS = /[ \t\n\r\f]/;
const NAME = /[A-Za-z0-9_\-\u0080-￿]/;

/**
 * A CSS tokenizer just fine enough to strip: comments, strings, unquoted url(), escapes and
 * whitespace are tokens; every other character is a token of its own (CSS Syntax Level 3 §4).
 * Throws on an unterminated comment or string.
 * @param {string} src
 * @returns {CssToken[]}
 */
export function cssTokens(src) {
  /** @type {CssToken[]} */
  const toks = [];
  let i = 0;
  const n = src.length;
  while (i < n) {
    const c = src[i];
    if (c === "/" && src[i + 1] === "*") {
      const j = src.indexOf("*/", i + 2);
      if (j < 0) throw new Error(`unterminated comment at offset ${i}`);
      toks.push({ t: "comment", v: src.slice(i, j + 2) });
      i = j + 2;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < n && src[j] !== c) {
        if (src[j] === "\\") j += 2;
        else if (src[j] === "\n" || src[j] === "\r" || src[j] === "\f") throw new Error(`newline in a string at offset ${i}`);
        else j++;
      }
      if (j >= n) throw new Error(`unterminated string at offset ${i}`);
      toks.push({ t: "str", v: src.slice(i, j + 1) });
      i = j + 1;
    } else if (c === "\\") {
      let j = i + 1;
      if (j < n && HEX.test(src[j])) {
        let k = 0;
        while (j < n && k < 6 && HEX.test(src[j])) { j++; k++; }
        // One whitespace after a hex escape belongs to the escape (`\31 0` is "10").
        if (src[j] === "\r" && src[j + 1] === "\n") j += 2;
        else if (j < n && WS.test(src[j])) j++;
      } else {
        j = Math.min(n, j + 1);
      }
      toks.push({ t: "esc", v: src.slice(i, j) });
      i = j;
    } else if (WS.test(c)) {
      let j = i + 1;
      while (j < n && WS.test(src[j])) j++;
      toks.push({ t: "ws", v: src.slice(i, j) });
      i = j;
    } else if ((c === "u" || c === "U") && /^url\(/i.test(src.slice(i, i + 4)) && !(i > 0 && NAME.test(src[i - 1]))) {
      // url( followed by an unquoted address is one token up to ")" — a "/*" or space inside
      // belongs to the address. url("…") is an ordinary function with a string.
      let j = i + 4;
      while (j < n && WS.test(src[j])) j++;
      if (src[j] === '"' || src[j] === "'") {
        toks.push({ t: "ch", v: src.slice(i, i + 4) });
        i += 4;
      } else {
        const k = src.indexOf(")", j);
        if (k < 0) throw new Error(`unterminated url( at offset ${i}`);
        toks.push({ t: "url", v: src.slice(i, k + 1) });
        i = k + 1;
      }
    } else {
      toks.push({ t: "ch", v: c });
      i++;
    }
  }
  return toks;
}

/** A space next to one of these can go: it never separates two tokens that would merge. */
const SPACE_FREE = new Set(["{", "}", ";", ","]);

/**
 * May the space between `prev` and `next` (the neighbouring output texts) go?
 * Kept when it would leave an empty value — `--x: ;` and `var(--x, )` — which older engines read
 * differently from `--x:;`.
 * @param {string} prev @param {string} next
 */
function spaceCanGo(prev, next) {
  if (!prev || !next) return true; // start or end of the file
  const p = prev[prev.length - 1];
  const q = next[0];
  if ((p === ":" && (q === ";" || q === "}")) || (p === "," && q === ")")) return false;
  return SPACE_FREE.has(p) || SPACE_FREE.has(q);
}

/** Two tokens that would read as one if nothing stood between them. */
function wouldMerge(prev, next) {
  if (!prev || !next) return false;
  return !WS.test(prev[prev.length - 1]) && !WS.test(next[0]);
}

/**
 * Comments go; whitespace runs become one space; a space next to `{`, `}`, `;` or `,` goes. A
 * comment that stands alone between two tokens (`a/**​/b`) stays as an empty comment, since
 * removing it would join them.
 * @param {string} src
 */
export function stripCss(src) {
  const toks = cssTokens(src);
  /** @type {string[]} */
  const out = [];
  let pendingSpace = false;
  for (let i = 0; i < toks.length; i++) {
    const tok = toks[i];
    if (tok.t === "ws") {
      pendingSpace = true;
      continue;
    }
    if (tok.t === "comment") {
      const prev = out.length ? out[out.length - 1] : "";
      const next = toks[i + 1]?.v ?? "";
      if (!pendingSpace && wouldMerge(prev, next)) out.push("/**/");
      continue;
    }
    if (pendingSpace) {
      const prev = out.length ? out[out.length - 1] : "";
      if (!spaceCanGo(prev, tok.v)) out.push(" ");
      pendingSpace = false;
    }
    out.push(tok.v);
  }
  return out.join("");
}

/**
 * Throws unless `out` is `src` without comments and with whitespace only collapsed or removed where
 * stripCss may remove it: the same tokens in the same order, a space only where the source had
 * whitespace or a comment, and a gap closed only next to `{`, `}`, `;` or `,`.
 * @param {string} src @param {string} out
 */
export function checkCss(src, out) {
  /** @param {CssToken[]} toks */
  const significant = (toks) => {
    /** @type {{ v: string, gapBefore: boolean }[]} */
    const list = [];
    let gap = false;
    for (const t of toks) {
      if (t.t === "ws" || t.t === "comment") {
        gap = true;
        continue;
      }
      list.push({ v: t.v, gapBefore: gap });
      gap = false;
    }
    return list;
  };
  const a = significant(cssTokens(src));
  const outToks = cssTokens(out);
  const b = significant(outToks);
  if (a.length !== b.length) throw new Error(`token count ${a.length} → ${b.length}`);
  for (let i = 0; i < a.length; i++) {
    if (a[i].v !== b[i].v) throw new Error(`token ${i} changed: ${JSON.stringify(a[i].v)} → ${JSON.stringify(b[i].v)}`);
    if (b[i].gapBefore && !a[i].gapBefore) throw new Error(`a gap was added before token ${i} ${JSON.stringify(a[i].v)}`);
    if (a[i].gapBefore && !b[i].gapBefore && i > 0) {
      const p = a[i - 1].v[a[i - 1].v.length - 1];
      const q = a[i].v[0];
      if (!SPACE_FREE.has(p) && !SPACE_FREE.has(q)) {
        throw new Error(`a gap was removed between ${JSON.stringify(a[i - 1].v)} and ${JSON.stringify(a[i].v)}`);
      }
    }
  }
  if (outToks.some((t) => t.t === "comment" && t.v !== "/**/")) throw new Error("a comment is left");
}

// ── tree ────────────────────────────────────────────────────────────────────

/**
 * The *.js and *.css files under `paths` (relative to `root`), sorted, without KEEP_AS_IS.
 * @param {string} root @param {string[]} paths
 */
export function listFiles(root, paths) {
  /** @type {string[]} */
  const files = [];
  const visit = (rel) => {
    const abs = path.join(root, rel);
    const st = fs.statSync(abs);
    if (st.isDirectory()) {
      for (const name of fs.readdirSync(abs).sort()) visit(path.posix.join(rel, name));
    } else if (/\.(js|css)$/.test(rel) && !KEEP_AS_IS.has(rel)) {
      files.push(rel);
    }
  };
  for (const p of paths) visit(p.replace(/\/+$/, ""));
  return [...new Set(files)].sort();
}

/** @param {string} rel */
function group(rel) {
  return rel.endsWith(".css") ? "css" : "js";
}

/**
 * Strips and checks one file. Returns the output text.
 * @param {string} rel @param {string} src
 */
export async function stripFile(rel, src) {
  if (rel.endsWith(".css")) {
    const out = stripCss(src);
    checkCss(src, out);
    return out;
  }
  const { code, kind } = await stripJs(src);
  checkJsTree(src, code, kind, rel);
  checkJsV8(code, kind, rel);
  return code;
}

async function main(argv) {
  const [srcRoot, outDir, ...paths] = argv;
  if (!srcRoot || !outDir || paths.length === 0) {
    console.error("usage: node scripts/strip_deploy.mjs <src root> <out dir> <path>...");
    return 2;
  }
  checkToolVersions();
  const files = listFiles(srcRoot, paths);
  /** @type {Record<string, {n: number, raw: number, rawOut: number, gz: number, gzOut: number}>} */
  const sums = {};
  const errors = [];
  for (const rel of files) {
    const src = fs.readFileSync(path.join(srcRoot, rel), "utf8");
    let out;
    try {
      out = await stripFile(rel, src);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      errors.push(msg.startsWith(`${rel}: `) ? msg : `${rel}: ${msg}`);
      continue;
    }
    const dst = path.join(outDir, rel);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.writeFileSync(dst, out);
    const s = (sums[group(rel)] ??= { n: 0, raw: 0, rawOut: 0, gz: 0, gzOut: 0 });
    s.n++;
    s.raw += Buffer.byteLength(src);
    s.rawOut += Buffer.byteLength(out);
    s.gz += zlib.gzipSync(src, { level: 6 }).length;
    s.gzOut += zlib.gzipSync(out, { level: 6 }).length;
  }
  if (errors.length) {
    for (const e of errors) console.error(`ERROR: ${e}`);
    console.error(`ERROR: ${errors.length} file(s) could not be stripped; the build stops.`);
    return 1;
  }
  const kb = (b) => `${(b / 1000).toFixed(0)} KB`;
  for (const [g, s] of Object.entries(sums)) {
    console.log(`Stripped ${s.n} ${g} file(s): ${kb(s.raw)} → ${kb(s.rawOut)}, gzip ${kb(s.gz)} → ${kb(s.gzOut)}`);
  }
  return 0;
}

if (IS_MAIN) {
  main(process.argv.slice(2)).then(
    (code) => process.exit(code),
    (e) => {
      console.error(`ERROR: ${e instanceof Error ? e.message : e}`);
      process.exit(1);
    },
  );
}
