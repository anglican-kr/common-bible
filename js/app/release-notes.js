// @ts-check
"use strict";

// 업데이트 모달의 릴리스 노트(ADR-075 §3, §4). GitHub API에서 그 버전의 Release 본문을 받고, 노트가 쓰는 마크다운의 일부만 읽어
// 요소로 그린다. 받은 글을 HTML로 넣지 않는다. app.js가 모달을 열 때 import()로 불러온다. Leaf module: no imports, nothing runs
// at load, and the network and the document come in as arguments.

/**
 * @typedef {{ text: string, bold?: true, code?: true, href?: string }} NoteInline
 * @typedef {{ inline: NoteInline[], children: NoteBlock[] }} NoteItem
 * @typedef {{ type: "p", inline: NoteInline[] } | { type: "h", inline: NoteInline[] } | { type: "ul", items: NoteItem[] }} NoteBlock
 */

/** The Release of a tag (public repository, read without signing in). The tag is appended URI-encoded. */
const RELEASES_API = "https://api.github.com/repos/anglican-kr/common-bible/releases/tags/";

/** 노트를 받는 시한(ADR-075 §3). 태그를 여럿 물어도 합해서 이 안이다. */
const NOTES_TIMEOUT_MS = 8000;

// ── BEGIN PARSE ──
// The compare-view line the release workflow appends (「**전체 변경 내역**: …」, the dev fallback's 「**Full Changelog**: …」):
// 코드를 견주는 화면의 주소라 보이지 않는다(ADR-075 §1).
const CHANGELOG_LINE = /^\s*\*\*(전체 변경 내역|Full Changelog)\*\*\s*:/;
const HEADING = /^ {0,3}#{1,6}\s+(.*?)\s*#*\s*$/;
const LIST_ITEM = /^(\s*)[-*+]\s+(.*)$/;
// Bold, code, [label](url) (one level of parentheses inside the url, as in a Wikipedia address), and a bare URL whose
// trailing punctuation (closing quotes and corner brackets too) stays outside it.
const INLINE = /\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))+)\)|(https?:\/\/[^\s<>()]*[^\s<>().,;:!?'"’”\u300d\u300f])/g;

/**
 * The URL as written when it is an absolute `https://` address, else null: only those become links (ADR-075 §4). The
 * two slashes are required: `https:example.org` parses as https too, but the browser resolves it against this page into
 * an address on this site.
 * @param {string} url
 */
function safeHref(url) {
  if (!/^https:\/\//i.test(url)) return null;
  try {
    return new URL(url).protocol === "https:" ? url : null;
  } catch {
    return null;
  }
}

/**
 * @param {NoteInline[]} out
 * @param {string} text
 */
function pushText(out, text) {
  if (!text) return;
  const last = out[out.length - 1];
  if (last && Object.keys(last).length === 1) last.text += text;
  else out.push({ text });
}

/**
 * The inline marks of one block's text. Anything else stays as written.
 * @param {string} text
 * @returns {NoteInline[]}
 */
function parseInline(text) {
  /** @type {NoteInline[]} */
  const out = [];
  let last = 0;
  for (const m of text.matchAll(INLINE)) {
    const at = m.index ?? 0;
    pushText(out, text.slice(last, at));
    last = at + m[0].length;
    if (m[1] !== undefined) out.push({ text: m[1], bold: true });
    else if (m[2] !== undefined) out.push({ text: m[2], code: true });
    else if (m[3] !== undefined) {
      const href = safeHref(m[4]);
      if (href) out.push({ text: m[3], href });
      else pushText(out, m[3]);
    } else {
      const href = safeHref(m[5]);
      if (href) out.push({ text: m[5], href });
      else pushText(out, m[5]);
    }
  }
  pushText(out, text.slice(last));
  return out;
}

/**
 * The blocks of a release note: paragraphs (lines joined by a space), headings, and lists nested by indentation. A line
 * indented under a list item continues it.
 * @param {string} markdown
 * @returns {NoteBlock[]}
 */
function parseReleaseNotes(markdown) {
  /** @type {NoteBlock[]} */
  const blocks = [];
  /** @type {string[]} */
  let para = [];
  // Open lists, outermost first, each with the indentation of its items and its last item.
  /** @type {{ indent: number, ul: { items: NoteItem[] } }[]} */
  let lists = [];
  // Every item of the open lists with its text so far: continuation lines add to the text, read when the lists close.
  /** @type {{ text: string, item: NoteItem }[]} */
  let entries = [];

  const flushPara = () => {
    if (para.length) blocks.push({ type: "p", inline: parseInline(para.join(" ")) });
    para = [];
  };
  const closeLists = () => {
    for (const entry of entries) entry.item.inline = parseInline(entry.text);
    lists = [];
    entries = [];
  };

  for (const raw of markdown.replace(/\r\n?/g, "\n").split("\n")) {
    if (CHANGELOG_LINE.test(raw)) continue;
    if (!raw.trim()) {
      flushPara();
      continue;
    }
    const heading = HEADING.exec(raw);
    if (heading) {
      flushPara();
      closeLists();
      blocks.push({ type: "h", inline: parseInline(heading[1]) });
      continue;
    }
    const li = LIST_ITEM.exec(raw);
    if (li) {
      flushPara();
      const indent = li[1].replace(/\t/g, "    ").length;
      while (lists.length && indent < lists[lists.length - 1].indent) lists.pop();
      /** @type {NoteItem} */
      const item = { inline: [], children: [] };
      entries.push({ text: li[2].trim(), item });
      const top = lists[lists.length - 1];
      if (top && indent === top.indent) {
        top.ul.items.push(item);
        continue;
      }
      /** @type {{ type: "ul", items: NoteItem[] }} */
      const ul = { type: "ul", items: [item] };
      if (top) top.ul.items[top.ul.items.length - 1].children.push(ul);
      else blocks.push(ul);
      lists.push({ indent, ul });
      continue;
    }
    if (lists.length && /^\s/.test(raw) && !para.length) {
      entries[entries.length - 1].text += ` ${raw.trim()}`;
      continue;
    }
    closeLists();
    para.push(raw.trim());
  }
  flushPara();
  closeLists();
  return blocks;
}
// ── END PARSE ──

/**
 * The note as elements: headings `h3` (the dialog's own title is the `h2`), lists, paragraphs, `strong`, `code`, and
 * links that open in a new window. Text goes in as text nodes only (ADR-075 §4).
 * @param {NoteBlock[]} blocks
 * @param {Pick<Document, "createDocumentFragment" | "createElement" | "createTextNode">} [doc]
 * @returns {DocumentFragment}
 */
function renderReleaseNotes(blocks, doc = document) {
  /** @param {NoteInline[]} inline @returns {Node[]} */
  const inlineNodes = (inline) => inline.map((part) => {
    if (part.bold || part.code || part.href) {
      const el = doc.createElement(part.bold ? "strong" : part.code ? "code" : "a");
      if (part.href) {
        el.setAttribute("href", part.href);
        el.setAttribute("target", "_blank");
        el.setAttribute("rel", "noopener noreferrer");
      }
      el.append(doc.createTextNode(part.text));
      return el;
    }
    return doc.createTextNode(part.text);
  });
  /** @param {NoteBlock} block @returns {HTMLElement} */
  const blockNode = (block) => {
    if (block.type === "ul") {
      const ul = doc.createElement("ul");
      for (const item of block.items) {
        const li = doc.createElement("li");
        li.append(...inlineNodes(item.inline), ...item.children.map(blockNode));
        ul.append(li);
      }
      return ul;
    }
    const el = doc.createElement(block.type === "h" ? "h3" : "p");
    el.append(...inlineNodes(block.inline));
    return el;
  };
  const frag = doc.createDocumentFragment();
  frag.append(...blocks.map(blockNode));
  return frag;
}

/**
 * The tags to read, in order (ADR-075 §3). A dev host reads the build's pre-release `X.Y.Z.N` first, like its link
 * (ADR-070 §4). Elsewhere the version's Release comes first and the build's pre-release covers the minutes after a
 * production deploy, before the workflow makes the Release (ADR-072). A build that is not a positive integer counts as
 * missing.
 * @param {string} version
 * @param {unknown} build
 * @param {boolean} devHost
 * @returns {string[]}
 */
function releaseNotesTags(version, build, devHost) {
  if (!version) return [];
  if (!(typeof build === "number" && Number.isInteger(build) && build > 0)) return [version];
  const pre = `${version}.${build}`;
  return devHost ? [pre, version] : [version, pre];
}

/**
 * The first non-empty Release body among the tags, or null when none could be read within the time limit (offline, not
 * found, the API's rate limit). No cookies and no referrer go with the request (ADR-075 §3).
 * @param {string[]} tags
 * @param {{ fetch?: typeof globalThis.fetch, timeoutMs?: number }} [opts]
 * @returns {Promise<string | null>}
 */
async function fetchReleaseNotes(tags, { fetch = globalThis.fetch, timeoutMs = NOTES_TIMEOUT_MS } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    for (const tag of tags) {
      if (controller.signal.aborted) return null;
      try {
        const res = await fetch(RELEASES_API + encodeURIComponent(tag), {
          signal: controller.signal,
          credentials: "omit",
          referrerPolicy: "no-referrer",
          headers: { Accept: "application/vnd.github+json" },
        });
        if (!res.ok) continue;
        const data = await res.json();
        const body = data && typeof data.body === "string" ? data.body : "";
        if (body.trim()) return body;
      } catch {
        // Offline, aborted, or not JSON: try the next tag while time remains.
      }
    }
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export { RELEASES_API, NOTES_TIMEOUT_MS, parseReleaseNotes, renderReleaseNotes, releaseNotesTags, fetchReleaseNotes };
