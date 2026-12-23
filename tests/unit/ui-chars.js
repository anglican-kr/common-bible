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

/**
 * The text of an HTML document outside comments, tags and the content of <script> and <style>, each tag read as a space.
 * One pass from left to right: what is skipped is never put back together into a comment or a tag, as a replace that
 * runs once could (「<scr<script>…</script>ipt>」 left a script behind, CodeQL js/incomplete-multi-character-sanitization).
 * An unclosed comment, tag or block runs to the end.
 * @param {string} html @returns {string}
 */
export function htmlText(html) {
  let out = "";
  let i = 0;
  const lower = html.toLowerCase();
  while (i < html.length) {
    if (html[i] !== "<") {
      out += html[i++];
      continue;
    }
    if (html.startsWith("<!--", i)) {
      const end = html.indexOf("-->", i + 4);
      i = end < 0 ? html.length : end + 3;
      continue;
    }
    const block = /^<(script|style)(?=[\s>/])/.exec(lower.slice(i, i + 8));
    const close = html.indexOf(">", i + 1);
    i = close < 0 ? html.length : close + 1;
    if (block) {
      const end = lower.indexOf(`</${block[1]}`, i);
      const after = end < 0 ? -1 : html.indexOf(">", end);
      i = after < 0 ? html.length : after + 1;
    }
    out += " ";
  }
  return out;
}

/** @returns {string} the sorted Hangul syllables of the app's screen text */
export function uiChars() {
  let text = "";
  for (const f of jsFiles(path.join(ROOT, "js"))) {
    text += literalText(fs.readFileSync(f, "utf8"));
  }
  text += htmlText(fs.readFileSync(path.join(ROOT, "index.html"), "utf8"));
  return [...new Set(text.match(HANGUL) ?? [])].sort().join("");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) process.stdout.write(uiChars());
