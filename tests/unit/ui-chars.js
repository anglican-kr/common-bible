// The Hangul of the app's screen text: every string literal and template text in js/ (comments are not tokens) and the
// text of index.html outside comments, tags and <script>/<style>. js/app/fonts.js `UI_CHARS` must hold all of it
// (tests/unit/fonts.test.js); this module computes it for that test and for rewriting the constant.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as acorn from "acorn";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const HANGUL = /[\uAC00-\uD7A3]/gu;

/** @param {string} dir @returns {string[]} */
function jsFiles(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return jsFiles(p);
    return e.name.endsWith(".js") ? [p] : [];
  });
}

/** @param {string} src @returns {string} */
function literalText(src) {
  let out = "";
  const opts = { ecmaVersion: "latest", allowHashBang: true, onToken: (/** @type {any} */ t) => {
    if (t.type.label === "string" || t.type.label === "template") out += String(t.value ?? "");
  } };
  try {
    [...acorn.tokenizer(src, { ...opts, sourceType: "module" })];
  } catch {
    out = "";
    [...acorn.tokenizer(src, { ...opts, sourceType: "script" })];
  }
  return out;
}

/** @returns {string} the sorted Hangul syllables of the app's screen text */
export function uiChars() {
  let text = "";
  for (const f of jsFiles(path.join(ROOT, "js"))) {
    text += literalText(fs.readFileSync(f, "utf8"));
  }
  const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8")
    .replace(/<!--[\s\S]*?-->/g, "").replace(/<(script|style)[\s\S]*?<\/\1>/g, "").replace(/<[^>]+>/g, " ");
  text += html;
  return [...new Set(text.match(HANGUL) ?? [])].sort().join("");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.stdout.write(uiChars());
