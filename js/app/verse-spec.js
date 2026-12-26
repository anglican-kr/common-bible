// @ts-check
"use strict";

// Verse-spec utilities — extracted from bookmark.js (ADR-034 후속 PR1). Verse
// spec parsing/serialization shared across modules: bookmark.js (save/copy),
// views.js and lectionary.js (system-copy serializer and citation), routing.js
// (parsePath verse deep-links).
// No bookmark/app state — operates on strings, arrays, and passed-in DOM nodes;
// serializeVerseRange uses the global `document` for a self-contained range→text
// transform. Leaf module: no imports.

/** @typedef {import("../types.js").VerseRun} VerseRun */

// ── Verse spec utilities ──
// ── BEGIN VERSE_SPEC ──
// Exercised by tests/unit/bookmark.test.js · verse-spec.test.js. The functions below operate on plain strings and
// arrays; the ones that read the chapter article (selectedSpanVrefs · selectionCitation) take it as a parameter so the
// test loader provides a minimal DOM stub.

// "1-5,10-15,3a,3b" → [{start:1,end:5},{start:10,end:15},{start:3,end:3,part:"a"},...]
/**
 * @param {string} spec
 * @returns {Array<{start: number, end: number, part?: string}>}
 */
function parseVerseSpec(spec) {
  if (!spec || spec === "all") return [];
  /** @type {Array<{start: number, end: number, part?: string}>} */
  const init = [];
  return spec.split(",").reduce((acc, seg) => {
    const trimmed = seg.trim();
    const alphaMatch = trimmed.match(/^(\d+)([a-z])$/);
    if (alphaMatch) {
      const n = parseInt(alphaMatch[1], 10);
      if (n > 0) acc.push({ start: n, end: n, part: alphaMatch[2] });
      return acc;
    }
    const m = trimmed.match(/^(\d+)(?:-(\d+))?$/);
    if (m) {
      const s = parseInt(m[1], 10);
      const e = m[2] ? parseInt(m[2], 10) : s;
      if (s > 0) acc.push({ start: Math.min(s, e), end: Math.max(s, e) });
    }
    return acc;
  }, init);
}

// A verse-spec segment: "16", "1-5" as a bookmark stores them (verseNumberSpec), "3a" for one span of a verse — an
// address can still name it (routing.js parsePath highlights that span) — and two forms the app wrote before 2026-06-06
// (#205) for one line of a half verse or of a merged verse, "16aa" and "16-17a". Bookmarks saved before #205 carry the
// part letters; the import takes them and moves them to today's form (wholeVerseSpec — 사용자 결정 2026-10-19 · 10-22).
// Numbers 1-999 without a leading 0 (the highest verse number is 176), part letters a-p (views.js appendVerses).
const SPEC_SEGMENT = /^([1-9]\d{0,2})(?:-([1-9]\d{0,2})([a-p])?|([a-p]{1,2}))?$/;
// More segments than any chapter can yield — Psalm 119 renders 357 selectable units. A flood of segments froze every
// scroll for seconds on its page (the tab bar parses the address on every scroll frame — tabbar.js `collapseEnabled`).
const SPEC_MAX_SEGMENTS = 1000;

/**
 * "all", or segments in the order the app writes them: ascending, a range runs forward, an integer segment never
 * repeats or overlaps the one before, the part segments of a verse ascend by letter. The pre-#205 forms only have to
 * be distinct — that serializer did not sort them. Checked against 34,003 specs today's app writes over every chapter
 * of the real data, 60,384 the pre-#205 app wrote over its chapters with parts, and the fixtures — all pass (the unit
 * test does the same over synthetic chapters).
 *
 * Two of the three ways a spec comes in from outside check it here: a bookmark file (bookmark-import.js
 * `_isWellFormedBookmark` — ADR-040) and an address (routing.js `parsePath` — a shared or typed link, after trimming
 * commas at either end). A bookmark stored without this check — imported in 1.6.4 or earlier, kept on that device or
 * synced to another — is not checked again (known-issues §15). What got through before (PR #359 review ·
 * known-issues §15): a huge number hung 합치기, a huge range threw while routing (on a cold load the splash never
 * cleared; an ascending one crashed the tab), whitespace stayed in the link so nothing was highlighted, and "5-0" lost
 * verses on 합치기.
 * @param {string} spec
 * @returns {boolean}
 */
function isWellFormedSpec(spec) {
  if (spec === "all") return true;
  // Split no further than the limit — parsePath runs this on every scroll frame, whatever the address holds.
  const segs = spec.split(",", SPEC_MAX_SEGMENTS + 1);
  if (spec === "" || segs.length > SPEC_MAX_SEGMENTS) return false;
  let prevStart = 0;
  let prevIntEnd = 0;
  /** @type {[number, string] | null} */
  let prevPart = null;
  /** @type {Set<string>} */
  const legacy = new Set();
  for (const seg of segs) {
    const m = SPEC_SEGMENT.exec(seg);
    if (!m) return false;
    const start = Number(m[1]);
    const end = m[2] ? Number(m[2]) : start;
    if ((m[2] && end <= start) || start < prevStart) return false;
    if (m[3] || (m[4] && m[4].length === 2)) {               // pre-#205 "16-17a" · "16aa"
      if ((start < prevIntEnd && start !== prevStart) || legacy.has(seg)) return false;
      legacy.add(seg);
    } else if (m[4]) {                                        // "3a"
      if (start < prevIntEnd && start !== prevStart) return false;
      if (prevPart && (start < prevPart[0] || (start === prevPart[0] && m[4] <= prevPart[1]))) return false;
      prevPart = [start, m[4]];
    } else {                                                  // "16" · "1-5"
      if (start <= prevIntEnd) return false;
      prevIntEnd = end;
    }
    prevStart = start;
  }
  return true;
}

// The verse-select bar keys its selection by `data-vkey` (views.js appendVerses — instance key "/" data-vref), not by
// `data-vref`: a number does not identify a verse (verseInstanceKey below), so selecting by `data-vref` lit up every
// span that shared it — 이사 40 의 41:6 을 누르면 40:6 도, 에스델 4:17(5) 하나에 추가 본문 25 절이(main 부터,
// known-issues §5).

/**
 * Is this span numbered in another numbering than the open chapter's own? A verse moved in from another chapter
 * (`verse-cross-ref`, 이사 40의 41:6-7) and a Greek-only addition (`verse-lxx`, 다니 3의 (24)-(90)) are. The citation
 * (selectionCitation) and the bookmark save (selectedSpanVrefs) leave such spans out whenever the selection has any of
 * the chapter's own verses, as the drag-copy citation does (views.js bindCopyAttribution).
 * @param {Element} span
 * @returns {boolean}
 */
function isOtherNumbering(span) {
  return span.classList.contains("verse-cross-ref") || span.classList.contains("verse-lxx");
}

/**
 * `data-vref` of the spans a bookmark saves, document order (ADR-010: the stored spec stays number-based). The spans are
 * the ones the citation counts (selectionCitation): with any of the chapter's own verses selected, spans in another
 * numbering are left out. Their numbers would name the chapter's own verses of that number. 이사 40:19-20을 고르면
 * 사이의 41:6-7도 선택되지만 저장값은 「19-20」이다. 종전 「6-7,19-20」은 40장 자신의 6-7절을 가리켰다(사용자 결정
 * 2026-11-07, known-issues §16.2). Such spans alone still store their own numbers (41:6-7만이면 「6-7」) until a
 * sub-verse notation exists.
 * @param {ReadonlySet<string>} selected `data-vkey` values
 * @param {ParentNode | null | undefined} article
 * @returns {string[]}
 */
function selectedSpanVrefs(selected, article) {
  if (!article) return [];
  const picked = [...article.querySelectorAll(".verse[data-vkey]")]
    .filter((s) => selected.has(s.getAttribute("data-vkey") ?? ""));
  const own = picked.filter((s) => !isOtherNumbering(s));
  return (own.length ? own : picked).map((s) => s.getAttribute("data-vref") ?? "");
}

/**
 * What a citation names — the verse-select bar's 「…절 선택됨」 and 복사, and the copy of a drag selection (views.js
 * bindCopyAttribution — the chapter view and the lectionary). Both copies write their verse part with this function and
 * formatVerseRanges (사용자 결정 2026-11-07, known-issues §16.1 — till then they wrote one selection three ways apart).
 * `selected` holds the `data-vkey` of the spans picked: verse-select picks whole verses (views.js `_verseSelectionUnit`
 * — 사용자 결정 2026-10-22), a drag copy the spans whose text the selection overlaps.
 *
 * A run counts verses, never lines: a multi-line verse runs as its number ("3a,3b" → [3, 3]), a merged verse with both
 * ends ("7-8a,7-8b" → [7, 8]), and verses in a row join ("6,7-8a,…,9" → [6, 9]). The one unit smaller than a verse is a
 * data half verse (이사 7장의 8a와 8b는 9a를 사이에 두고 나뉘어 실린다): the spans of one half cite that half —
 * [8, 8, "a"], 「8ㄱ」 — and spans of both halves the verse (사용자 결정 2026-11-07); a drag copy picks a half with any
 * line of it. A lectionary excerpt can show one half only (욥 31:24-40 has 40ㄴ, #1103): that is the half too. A half stands alone — no run starts or ends on one (나훔 1장에서 1절부터 2ㄱ까지는 「1, 2ㄱ」, 사용자 결정
 * 2026-10-22). Numbers this translation does not have (the article's `data-absent`, 마르 9장의 44절과 46절) do not
 * break a run (「9:43-48」 — 사용자 결정 2026-10-14, verse-select since 2026-11-07).
 *
 * The numbers follow the chapter's own numbering (pre-merge review 2026-10-14): spans moved in from another chapter
 * (`verse-cross-ref`, 이사 40장의 41:6-7) and Greek-only additions (`verse-lxx`, 다니 3장의 (24)-(90)) are left out
 * unless nothing else is picked — then their numbers alone, which `data-absent` (the chapter's own numbering) does not
 * bridge, and moved-in verses under their own chapter (`data-chapter-ref` → 「41:6-7」, 사용자 결정 2026-10-21 —
 * 「40:6-7」 named chapter 40's own verses). And where two verses of that numbering share a number (에스델 4:17과 그
 * 추가 본문, a ¶ clause and its verse — 전례시편, a duplicated source marker — 토비 11:15), any pick there cites the
 * number. Verses are told apart by the instance key less its part letter: the two halves of a data half verse are parts
 * of one verse, not two verses. `chapter` is null for the open chapter's own numbering.
 * @param {ReadonlySet<string>} selected `data-vkey` values
 * @param {Element | null | undefined} article
 * @returns {{ chapter: number | null, runs: VerseRun[] }}
 */
function selectionCitation(selected, article) {
  if (!article) return { chapter: null, runs: [] };
  const spans = [...article.querySelectorAll(".verse[data-vkey]")];
  /** @param {Element} s */
  const foreign = (s) => isOtherNumbering(s);
  /** @param {Element} s */
  const isSelected = (s) => selected.has(s.getAttribute("data-vkey") ?? "");
  const picked = spans.filter(isSelected);
  if (!picked.length) return { chapter: null, runs: [] };
  const ownNumbering = picked.some((s) => !foreign(s));
  const fromChapters = new Set(picked.map((s) => s.getAttribute("data-chapter-ref")));
  const fromChapter = !ownNumbering && fromChapters.size === 1 ? [...fromChapters][0] : null;
  /** @type {Map<number, { halves: Set<string>, sel: string[], selHalves: Set<string>, verses: Set<string> }>} */
  const byNumber = new Map();
  for (const s of spans) {
    if (foreign(s) === ownNumbering) continue;
    const ref = s.getAttribute("data-vref") ?? "";
    const key = s.getAttribute("data-vkey") ?? "";
    const instance = key.slice(0, key.indexOf("/"));
    const n = parseInt(ref, 10);
    let g = byNumber.get(n);
    if (!g) byNumber.set(n, g = { halves: new Set(), sel: [], selHalves: new Set(), verses: new Set() });
    const half = /^\d+([a-p])/.exec(instance)?.[1] ?? "";   // "" — a line of a whole verse
    g.halves.add(half);
    g.verses.add(instance.replace(/^(\d+)[a-p]/, "$1"));
    if (isSelected(s)) {
      g.sel.push(ref);
      g.selHalves.add(half);
    }
  }
  /** @type {VerseRun[]} */
  const items = [];
  for (const [n, { halves, sel, selHalves, verses }] of byNumber) {
    if (!sel.length) continue;
    // 반쪽 하나만 실은 독서(욥 31:24-40의 40ㄴ)도 그 반쪽이다. 장 전체에는 반쪽 하나만 있는 절이 없다
    if (verses.size === 1 && !selHalves.has("") && (selHalves.size < halves.size || halves.size === 1)) {
      for (const part of selHalves) items.push([n, n, part]);
    } else {
      // 글자를 모두 뗀다 — 병합 절 「7-8a」「7-8b」는 「7-8」(끝 번호를 잃지 않게, Copilot 리뷰 9회차), 데이터의
      // 반쪽 절이 다시 두 줄인 「8aa」…「8bb」는 「8」(줄 글자 하나만 떼면 「8a」가 됐다 — 자체 리뷰 2026-10-13)
      for (const r of new Set(sel.map((x) => x.replace(/[a-z]+$/, "")))) {
        const [a, b = a] = r.split("-").map(Number);
        items.push([a, b]);
      }
    }
  }
  items.sort((x, y) => x[0] - y[0] || (x[2] ?? "").localeCompare(y[2] ?? ""));
  const absent = new Set(ownNumbering
    ? (article.getAttribute("data-absent") ?? "").split(",").filter(Boolean).map(Number) : []);
  /** @type {VerseRun[]} */
  const runs = [];
  for (const [a, b, part] of items) {
    const last = runs[runs.length - 1];
    if (!part && last && !last[2] && onlyAbsentBetween(last[1], a, absent)) last[1] = Math.max(last[1], b);
    else runs.push(part ? [a, b, part] : [a, b]);
  }
  return { chapter: fromChapter ? Number(fromChapter) : null, runs };
}

/**
 * Are the numbers strictly between `a` and `b` all ones this translation does not have — true when none lie between.
 * 없는 절은 건너뛴 절이 아니다(마르 9:43-48 — 사용자 결정 2026-10-14).
 * @param {number} a @param {number} b @param {ReadonlySet<number>} absent @returns {boolean}
 */
function onlyAbsentBetween(a, b, absent) {
  for (let k = a + 1; k < b; k++) if (!absent.has(k)) return false;
  return true;
}

/**
 * A citation's verse runs (selectionCitation) as a person reads them — 「1-3, 5, 8ㄱ」. Runs part with a comma and a
 * space (사용자 결정 2026-11-07 — the verse-select citation had none, 「7-8,9ㄱ」), and a data half verse takes the
 * printed letter (halfVerseMark). The verse-select bar, both copies and the lectionary's canticle citation write with it.
 * @param {ReadonlyArray<VerseRun>} runs
 * @returns {string}
 */
function formatVerseRanges(runs) {
  return runs.map(([a, b, part]) => (part ? `${a}${halfVerseMark(part)}` : a === b ? `${a}` : `${a}-${b}`)).join(", ");
}

// 데이터의 반쪽 절(`part`)을 사람이 읽는 표기로 — 인쇄본은 「이사 7:8ㄱ」 「8ㄴ」이다(사용자 결정 2026-10-22). 화면의 절
// 번호와 복사 출처가 쓴다. 주소의 반쪽 절 글자는 「a」 · 「b」 그대로다(ADR-040). 북마크는 반쪽 절도 번호로 저장한다
// (ADR-010). 데이터의 `part`는 a · b뿐이다.
/** @param {string} part @returns {string} */
function halfVerseMark(part) {
  return "ㄱㄴㄷㄹㅁㅂㅅㅇㅈㅊㅋㅌㅍㅎ".charAt(part.charCodeAt(0) - 97) || part;
}

/**
 * The spec a bookmark stores (ADR-010 「북마크 저장」) — verse numbers only. Every part letter goes: a line of a verse
 * drawn in lines, a data half verse and a line of a merged verse all store the number they belong to ("23a,23c" → "23",
 * "8aa,8ab" → "8", "7-8a" → "7-8"), and the numbers join into runs ("6,7-8a,…,7-8g,9" → "6-9" — the verse-select bar's
 * 「6-9절」, citationVerseSpec). 합치기 reads both specs the same way (mergeVerseSpecs), and so does the move of the
 * pre-#205 forms (wholeVerseSpec). A range stays a range — one from an unchecked import (known-issues §15) is never
 * walked verse by verse.
 * @param {string[]} refs `data-vref` values or spec segments
 * @returns {string} "all" when none names a verse
 */
function verseNumberSpec(refs) {
  /** @type {Array<[number, number]>} */
  const ranges = [];
  for (const ref of refs) {
    const m = /^(\d+)(?:-(\d+))?[a-z]*$/.exec(ref.trim());
    if (!m) continue;
    const s = parseInt(m[1], 10);
    const e = m[2] ? parseInt(m[2], 10) : s;
    if (s > 0) ranges.push([Math.min(s, e), Math.max(s, e)]);
  }
  if (!ranges.length) return "all";
  ranges.sort((a, b) => a[0] - b[0]);
  const out = [];
  let [start, end] = ranges[0];
  for (const [s, e] of ranges) {
    if (s <= end + 1) { end = Math.max(end, e); continue; }
    out.push(start === end ? `${start}` : `${start}-${end}`);
    [start, end] = [s, e];
  }
  out.push(start === end ? `${start}` : `${start}-${end}`);
  return out.join(",");
}

// 옛 버전(2026-04-25부터 06-06 #205까지)이 저장한 줄 글자를 떼어 지금 저장 표기로 옮긴다(사용자 결정 2026-10-22,
// coding-pitfalls §38): 「16aa」 → 「16」, 「7-8a」 → 「7-8」, 「20a,20c」 → 「20」, 「3a,5-7」 → 「3,5-7」. 줄 단위 범위는
// 절 전체가 된다. 글자가 없는 범위와 「all」, 앱이 쓴 적 없는 표기(검사 없이 들어온 것 — known-issues §15)는 그대로 둔다.
/** @param {string} spec @returns {string} */
function wholeVerseSpec(spec) {
  if (spec === "all" || !/[a-z]/.test(spec) || !isWellFormedSpec(spec)) return spec;
  return verseNumberSpec(spec.split(","));
}

// Compare verse refs: "3" < "3a" < "3b" < "4"
/** @param {string} a @param {string} b */
function _compareRefs(a, b) {
  const na = parseInt(a, 10), nb = parseInt(b, 10);
  if (na !== nb) return na - nb;
  const pa = a.match(/[a-z]$/)?.[0] || "";
  const pb = b.match(/[a-z]$/)?.[0] || "";
  return pa.localeCompare(pb);
}

// Array of data-vref strings (e.g. ["3a","3b","5","6","7"]) → "3a,3b,5-7"
// Consecutive integer-only refs are compressed into ranges; alpha refs kept individually.
/** @param {string[]} refs @returns {string} */
function selectedVersesToSpec(refs) {
  if (!refs.length) return "all";
  const unique = [...new Set(refs)].sort(_compareRefs);
  const result = [];
  /** @type {number[]} */
  let intRun = [];

  function flushRun() {
    if (!intRun.length) return;
    let s = intRun[0], e = intRun[0];
    for (let i = 1; i < intRun.length; i++) {
      if (intRun[i] === e + 1) { e = intRun[i]; }
      else { result.push(s === e ? `${s}` : `${s}-${e}`); s = e = intRun[i]; }
    }
    result.push(s === e ? `${s}` : `${s}-${e}`);
    intRun = [];
  }

  for (const ref of unique) {
    if (/^\d+$/.test(ref)) {
      intRun.push(parseInt(ref, 10));
    } else {
      flushRun();
      result.push(ref);
    }
  }
  flushRun();
  return result.join(",");
}

// Is verse number `n` covered by a verse spec? "all" covers everything; a
// hemistich part ("4a") promotes to the whole verse 4 — continuous reading reads
// whole verses (same spirit as ADR-010's prose-verse collapse).
// Moved here from bookmark-read.js (ADR-038 §3) so the lectionary view shares
// one implementation instead of copying the filter.
/** @param {string} spec @param {number} n @returns {boolean} */
function specCoversVerse(spec, n) {
  if (spec === "all") return true;
  for (const seg of parseVerseSpec(spec)) {
    if (n >= seg.start && n <= seg.end) return true;
  }
  return false;
}

// Highest verse number in a chapter (counting a merged verse's range_end).
/** @param {{ verses?: ReadonlyArray<{ number: number, range_end?: number|null }> } | null | undefined} data @returns {number} */
function chapterMaxVerse(data) {
  let m = 0;
  for (const v of (data && data.verses) || []) {
    const n = v.range_end != null ? v.range_end : v.number;
    if (n > m) m = n;
  }
  return m;
}

// ── Verse instance identity ──
// A verse number does NOT identify a verse: several verses in one chapter can
// share a number and still be different verses —
//   · `versicle` — 전례시편's unnumbered ¶ clause inherits the previous number (ADR-039)
//   · `alt_ref`  — Greek Esther's additions all sit under one number (ADR-003)
//   · `lxx_only` / `part` / `chapter_ref` — LXX-only, hemistich part, displaced verse
// Keying by number alone therefore *drops* verses: the subset renderer deduped
// on number+part+lxx_only and silently lost 130 verses across 77 chapters
// (전례시편 69편의 ¶ 구절, 에스델 4장 31절 — 실측 2026-07-13).

/**
 * Content-derived identity of one verse instance.
 * @param {{ number: number, part?: string|null, alt_ref?: number|null, lxx_only?: boolean, versicle?: boolean, chapter_ref?: number|null }} v
 * @returns {string}
 */
function verseInstanceKey(v) {
  let k = String(v.number);
  if (v.part) k += v.part;
  if (v.alt_ref != null) k += `_${v.alt_ref}`;
  if (v.lxx_only) k += "_lxx";
  if (v.versicle) k += "_v";
  if (v.chapter_ref != null) k += `_c${v.chapter_ref}`;
  return k;
}

/**
 * Keys for a verse list, guaranteed unique within it.
 *
 * The content key above separates every legitimate instance, but a duplicated
 * verse marker in the source text (5 chapters as of 2026-07-27 — job 32:9,
 * 1chr 6:33, sir 29:15, lam 1:10, tob 11:15) can still collide. Rather than
 * dropping the second one, an ordinal is appended so a data defect degrades to
 * an odd id instead of a missing verse.
 * @param {ReadonlyArray<Parameters<typeof verseInstanceKey>[0]>} verses
 * @returns {string[]}
 */
function verseInstanceKeys(verses) {
  /** @type {Record<string, number>} */
  const seen = {};
  return (verses || []).map((v) => {
    const base = verseInstanceKey(v);
    seen[base] = (seen[base] ?? 0) + 1;
    return seen[base] === 1 ? base : `${base}~${seen[base]}`;
  });
}

// Union of two verse spec strings, in verse numbers as a bookmark stores them (verseNumberSpec). A part letter goes
// with the rest. Before 2026-10-22 a part of one letter after a number stayed ("23a,23c" + "1" → "1,23a,23c"), and the
// pre-#205 forms parseVerseSpec does not read ("16aa", "7-8a") were dropped with their verses ("16aa" + "1" → "1" —
// 16절이 빠졌다).
/** @param {string} specA @param {string} specB @returns {string} */
function mergeVerseSpecs(specA, specB) {
  if (specA === "all" || specB === "all") return "all";
  return verseNumberSpec([...specA.split(","), ...specB.split(",")]);
}
// ── END VERSE_SPEC ──

// ── BEGIN VERSE_SERIALIZE ──
// Exercised by the e2e copy tests (tests/e2e/test_copy.py · test_lectionary_view.py — the transform needs a real
// DOM Range). Pure DOM transform: clone the range bounded by [firstNode, lastNode] (inclusive), strip aria-hidden
// verse-number glyphs, drop citation chips and ※ variant-note markers, expand stanza/paragraph/pilcrow markers to
// blank lines and hemistich markers to single line breaks, then normalize whitespace.
//
// Shared by the article-level system-copy handler (views.js, fires on
// Cmd/Ctrl+C of a drag-selection) and the verse-select bar's 복사 button
// (copySelectedVerses below). Keeping a single source ensures both paths emit
// identical citation-ready text.

/**
 * @param {Node} firstNode
 * @param {Node} lastNode
 * @returns {string}
 */
function serializeVerseRange(firstNode, lastNode) {
  const range = document.createRange();
  // ADR-039 부(部): the 「(N)」 sub-heading sits right before its section's first verse (views.js appendVerses), outside
  // the verse spans — a copy that starts at that verse carries it too (사용자 결정 2026-10-13 — before this only the
  // headings *inside* the range came along, so a whole-psalm copy had 「(2)」 but not 「(1)」).
  const prev = firstNode instanceof Element ? firstNode.previousElementSibling : null;
  range.setStartBefore(prev && prev.classList.contains("psalm-section") ? prev : firstNode);
  range.setEndAfter(lastNode);
  const work = document.createElement("div");
  work.appendChild(range.cloneContents());
  work.querySelectorAll(".verse-num").forEach((n) => n.remove());
  // Drop citation chips and the appended ※ variant-note markers entirely —
  // they are reading aids, not scripture text. Text-anchored `.note-anchor`
  // wraps real verse words, so it stays (its textContent flows through).
  // Presentation-only markers that the UI makes unselectable must not leak into copied scripture
  // either: opt-out `data-copy-omit` (lectionary 〔 〕 optional-verse brackets) and the ※ parallel-passage
  // anchor — a reading aid like the variant-note ※ above (self-review 2026-10-13).
  work.querySelectorAll(".cite-chip, .note-anchor--variant, [data-copy-omit], .parallel-anchor").forEach((n) => n.remove());
  // The liturgical marks stay — they are what a bulletin needs (사용자 결정 2026-10-13, docs/known-issues.md §4): ◯ already
  // ends the cantor's half-line after a space; ¶ (unnumbered versicle) stands where a verse number would, so it takes a
  // space; 「(N)」 gets a line of its own so it does not read as a verse number glued to the next line.
  work.querySelectorAll(".versicle-mark").forEach((n) => { n.textContent = "¶ "; });
  work.querySelectorAll(".psalm-section").forEach((n) => { n.textContent = `\n\n${(n.textContent ?? "").trim()}\n`; });
  work.querySelectorAll(".stanza-break, .paragraph-break, .pilcrow")
    .forEach((n) => { n.textContent = "\n\n"; });
  work.querySelectorAll(".hemistich-break").forEach((n) => { n.textContent = "\n"; });
  return (work.textContent ?? "")
    .replace(/\u2060/g, "")
    // The space before a responsory ◯ is drawn as a no-break space so ◯ does not wrap alone (views.js appendVerses).
    .replace(/\u00a0/g, " ")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
// ── END VERSE_SERIALIZE ──

// ── BEGIN CITATION_SOURCE ──
/**
 * 복사 출처 줄 끝의 번역 표기 — 전례시편 · 송가(`division: "liturgical"`)는 대한성공회 기도서의 번역이라(ADR-037 §1 · §3)
 * 「(대한성공회 기도서)」, 성서 본문은 「(공동번역성서)」(사용자 결정 2026-10-13). 장 본문 복사(views.js) · 전례독서 복사
 * (lectionary.js) · 절 선택 복사 버튼(bookmark-verse-select.js)이 함께 쓴다.
 * @param {boolean} liturgical
 * @returns {string}
 */
function citationSource(liturgical) {
  return liturgical ? "(대한성공회 기도서)" : "(공동번역성서)";
}
// ── END CITATION_SOURCE ──

// ── Window facade ──
// External callers (views.js system-copy, routing.js parsePath) call these as
// bare globals; bookmark.js receives them as ESM imports.
window.parseVerseSpec = parseVerseSpec;
window.selectedVersesToSpec = selectedVersesToSpec;
window.mergeVerseSpecs = mergeVerseSpecs;
window.serializeVerseRange = serializeVerseRange;
window.verseInstanceKeys = verseInstanceKeys;

export {
  parseVerseSpec, isWellFormedSpec, selectedSpanVrefs, selectionCitation, formatVerseRanges, halfVerseMark,
  verseNumberSpec, wholeVerseSpec, selectedVersesToSpec, mergeVerseSpecs, serializeVerseRange, citationSource,
  specCoversVerse, chapterMaxVerse, verseInstanceKey, verseInstanceKeys,
};
