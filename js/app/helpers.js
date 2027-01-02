// @ts-check
"use strict";

// Common DOM helpers used by all app modules. Anchored to `window.appHelpers`
// so other modules can `const { el } = window.appHelpers;` after defer load.
//
// Module pattern: IIFE + window namespace, mirrors the sync layer
// (`window.driveSync`/`window.syncTransport`). See ADR-018 + design doc
// `docs/archive/design/app-modularization.md`.
//
// Note: `announce(msg)` stays in app.js (Phase 8 owner) because it depends
// on the `$announce` anchor; that anchor will move once app.js anchor
// declarations are themselves modularized.

/** @typedef {import("../types.js").AppHelpers} AppHelpers */
/** @typedef {import("../types.js").FocusSpot} FocusSpot */
/** @typedef {import("../types.js").TabUnderlineSpot} TabUnderlineSpot */
/** @typedef {import("../types.js").BibleVerse} BibleVerse */

// The return type is declared so a helper missing from `AppHelpers` (types.d.ts) fails typecheck here, not
// later in whichever module destructures it.
window.appHelpers = (/** @returns {AppHelpers} */ () => {
  /**
   * Get the element by ID. Casts to HTMLElement non-null on the assumption
   * that the id is required by index.html. Anchors that are <input>/<button>
   * elements still require explicit narrowing at the call site (.value /
   * .disabled).
   * @param {string} id
   * @returns {HTMLElement}
   */
  function _$(id) {
    return /** @type {HTMLElement} */ (document.getElementById(id));
  }

  // Psalms use "편" instead of "장" as the chapter unit.
  // 전례시편(`lps`)도 시편이라 「편」이다(「전례시편 23편」, 사용자 결정 2026-11-18, ADR-046 §4).
  // 송가(`cant`)에는 단위가 없다. 번호가 아니라 송가 이름으로 보인다(`chapterLabel`, ADR-047 §1).
  /** @param {string} bookId */
  function chUnit(bookId) {
    if (bookId === "cant") return "";
    return bookId === "ps" || bookId === "lps" ? "편" : "장";
  }

  /**
   * 단위를 이름으로 쓰는 자리의 낱말이다(「장 선택」, 「편 목록」). 송가는 「송가」다(「송가 이동」, ADR-047 §3).
   * @param {string} bookId
   */
  function chUnitNoun(bookId) {
    return bookId === "cant" ? "송가" : chUnit(bookId);
  }

  /**
   * 송가 이름이다. books.json 송가 항목의 `titles`에서 읽는다(데이터 ADR-039 「`books.json` · 송가」, ADR-047 §5).
   * 다른 책이거나 이름이 없으면 null이다.
   * @param {{ titles?: { [chapter: string]: string } } | null | undefined} book
   * @param {number | string | null | undefined} chapter
   * @returns {string | null}
   */
  function chapterTitle(book, chapter) {
    const titles = book?.titles;
    if (!titles || chapter == null || !Object.hasOwn(titles, String(chapter))) return null;
    const title = titles[String(chapter)];
    return typeof title === "string" && title ? title : null;
  }

  /**
   * 송가의 출처다. 기도서가 송가 제목 옆에 인쇄한 글(「루가 1:46-55」, 「다니 3:57-90 비교」)이고 books.json 송가 항목의 `sources`에서
   * 읽는다(데이터 ADR-039 「`books.json` · 송가」, ADR-047 §6). 다른 책이거나 출처가 인쇄되지 않은 송가면 null이다.
   * @param {{ sources?: { [chapter: string]: string } } | null | undefined} book
   * @param {number | string | null | undefined} chapter
   * @returns {string | null}
   */
  function chapterSource(book, chapter) {
    const sources = book?.sources;
    if (!sources || typeof sources !== "object" || chapter == null || !Object.hasOwn(sources, String(chapter))) return null;
    const source = sources[String(chapter)];
    return typeof source === "string" && source ? source : null;
  }

  /**
   * 장 하나를 가리키는 이름이다. 「요한의 복음서 3장」, 「시편 23편」이고, 송가는 책 이름 없이 송가 이름만이다(「이사야 셋째 송가」,
   * ADR-047 §1). `bookName`은 책 이름 자리에 쓸 이름이다(휴대폰의 짧은 이름 「마르코」). 송가 이름이 없으면 「성무일과 송가 6」이다.
   * @param {{ id: string, name_ko: string, titles?: { [chapter: string]: string } }} book
   * @param {number | string} chapter
   * @param {string} [bookName]
   */
  function chapterLabel(book, chapter, bookName = book.name_ko) {
    return chapterTitle(book, chapter) ?? `${bookName} ${chapter}${chUnit(book.id)}`;
  }

  /**
   * 절 범위의 위치다. 「요한의 복음서 3:16」이고, 송가는 책 이름과 번호 없이 송가 이름과 절이다(「이사야 셋째 송가 1-3」,
   * ADR-047 §1). 복사한 글의 출처와 북마크 기본 이름이 쓴다. `bookName`은 책 이름 자리에 쓸 이름이다(줄인 이름 「이사」).
   * @param {{ titles?: { [chapter: string]: string } } | null | undefined} book  없으면 언제나 「책 장:절」이다
   * @param {number | string} chapter @param {string} spec  「1-3」 @param {string} bookName
   */
  function verseRefLabel(book, chapter, spec, bookName) {
    const title = chapterTitle(book, chapter);
    return title ? `${title} ${spec}` : `${bookName} ${chapter}:${spec}`;
  }

  /**
   * 끝 글자에 받침이 있는가. 한글 음절이 아니면 없다고 본다. 조사를 고를 때 쓴다(「장을」, 「송가를」).
   * @param {string} word
   */
  function hasBatchim(word) {
    const code = word.charCodeAt(word.length - 1) - 0xac00;
    return code >= 0 && code < 11172 && code % 28 !== 0;
  }

  /**
   * 없는 장의 안내다. 「요한의 복음서에는 99장이 없습니다」, 「시편에는 151편이 없습니다」, 「성무일과 송가에는 14번 송가가 없습니다」
   * (ADR-047 §3). 장 화면(views.js)과 검색의 구절 바로가기(search.js)가 같은 문장을 쓴다.
   * @param {string} bookId @param {string} bookName @param {number} chapter
   */
  function missingChapterText(bookId, bookName, chapter) {
    return bookId === "cant"
      ? `${bookName}에는 ${chapter}번 송가가 없습니다`
      : `${bookName}에는 ${chapter}${chUnit(bookId)}이 없습니다`;
  }

  /**
   * Generic narrow: el("button", ...) returns HTMLButtonElement,
   * el("input", ...) returns HTMLInputElement, etc. — so call sites can read
   * .value/.disabled/.files without per-call casts. `attrs` accepts mixed
   * values (booleans for readOnly, strings for aria-*, numbers for rows)
   * since the DOM coerces in setAttribute.
   * @template {keyof HTMLElementTagNameMap} K
   * @param {K} tag
   * @param {Record<string, any> | null} [attrs]
   * @param {...(Node | string | null | undefined)} children
   * @returns {HTMLElementTagNameMap[K]}
   */
  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    if (attrs) {
      for (const [k, v] of Object.entries(attrs)) {
        if (k === "className") node.className = v;
        else if (k === "textContent") node.textContent = v;
        else node.setAttribute(k, v);
      }
    }
    for (const child of children) {
      if (typeof child === "string") node.appendChild(document.createTextNode(child));
      else if (child) node.appendChild(child);
    }
    return node;
  }

  /** `<html>` carries this while the calendar's list or month table is in #app: CSS scroll padding under the week labels. */
  const CAL_SCROLL_CLASS = "cal-scroll-view";

  /**
   * Remove every child. Every screen empties #app through here before it draws, so this is also where the calendar's
   * class comes off `<html>`: in the same step as the list itself, as a `:has(.cal-list)` rule would, without that
   * rule's cost (pitfalls §47).
   * @param {Node} node
   */
  function clearNode(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
    if (/** @type {Partial<Element>} */ (node).id === "app") document.documentElement.classList.remove(CAL_SCROLL_CLASS);
  }

  /**
   * Hanging punctuation (ADR-006): a poetry line that opens with a quote
   * pulls that quote into the indent gutter so the first letter stays on
   * the baseline. Straight and curly forms both qualify — bible source is
   * typeset with " / ', the liturgical psalter with “ / ‘ (ADR-039) — and
   * both directions hang, since a line may begin with a closing quote.
   * Each modifier carries the offset for that glyph's advance width; curly
   * doubles are wider than straight ones, singles narrower than both.
   * Returns "" when the character does not open or close a quote.
   * @param {string | undefined} ch
   * @returns {string}
   */
  function hangingQuoteClass(ch) {
    if (ch === '"') return "hanging-quote";
    if (ch === "“" || ch === "”") return "hanging-quote hanging-quote--curly";
    if (ch === "'" || ch === "‘" || ch === "’") {
      return "hanging-quote hanging-quote--single";
    }
    return "";
  }

  const QUOTE_MARKS = "‘’“”'\"";

  /**
   * Where a poetry line must not break around a quotation mark (ADR-053 §2): the runs [start, end) of `text` made of
   * a quote and the character right beside it on each side that is not a space, runs that touch joined. A poetry line
   * breaks only at spaces, but a browser may break on either side of a quote that sits between two Korean letters
   * (Unicode line breaking, LB19a), so 「‘구원’이라」 could end a line at 「‘구원’」 and start the next with 「이라」.
   * A quote with a space on one side goes with the character on its other side: Unicode forbids a break after an
   * opening quote that follows a space and before a closing one that a space follows (LB15a, LB15b), yet Safari on an
   * iPhone broke after the 「“」 of 「주 앞에서 “주님이」 and left it at the end of the line (2026-11-24, 전례시편 96:10).
   * A quote at either end of `text` goes with its one neighbour; one with spaces on both sides makes no run.
   * @param {string} text
   * @returns {Array<[number, number]>}
   */
  function quoteRuns(text) {
    /** @type {Array<[number, number]>} */
    const runs = [];
    const solid = (/** @type {string | undefined} */ c) => !!c && /\S/.test(c);
    for (let i = 0; i < text.length; i++) {
      if (!QUOTE_MARKS.includes(text[i])) continue;
      const before = solid(text[i - 1]);
      const after = solid(text[i + 1]);
      if (!before && !after) continue;
      const start = before ? i - 1 : i;
      const end = after ? i + 2 : i + 1;
      const last = runs[runs.length - 1];
      if (last && last[1] >= start) last[1] = Math.max(last[1], end);
      else runs.push([start, end]);
    }
    return runs;
  }

  // Text pieces a quote run may join across (quoteRunPlan): a search highlight is cut like text; a word note anchor
  // goes in whole (cut, it would become two note buttons), and inside the run it still wraps (css/style.css
  // `.quote-run .note-anchor`), so only the quote and the anchor's first or last letter are held together. Every
  // other element ends a piece of text, and its own text is looked at as a line of its own.
  const QUOTE_RUN_SKIP = ".verse-num, .versicle-mark, .responsory-mark, .quote-run, .hanging-quote, .quote-added, .pilcrow, .rite-mark, svg";
  const QUOTE_RUN_ATOM = ".note-anchor:not(.note-anchor--variant)";
  // Stands for a box taken whole: a letter that is no space and no quote.
  const QUOTE_RUN_ATOM_CHAR = "\uE000";

  /**
   * Where the quote runs (quoteRuns) of one line fall on its pieces of text. A piece is a string of text, a box taken
   * whole (`null`: one letter, never cut), or a break (`""`: no run joins across it — another element, or the U+2060
   * of a line head). Each run is [first piece, offset in it, last piece, offset after the run in it]; a box's offsets
   * are 0 and 1.
   * @param {ReadonlyArray<string | null>} pieces
   * @returns {Array<[number, number, number, number]>}
   */
  function quoteRunPlan(pieces) {
    let joined = "";
    /** @type {Array<[number, number]>} */
    const at = [];
    pieces.forEach((piece, i) => {
      const text = piece === null ? QUOTE_RUN_ATOM_CHAR : piece === "" ? " " : piece;
      for (let k = 0; k < text.length; k++) at.push(piece === "" ? [-1, 0] : [i, k]);
      joined += text;
    });
    return quoteRuns(joined).map(([s, e]) => {
      const [p0, o0] = at[s];
      const [p1, o1] = at[e - 1];
      return [p0, o0, p1, o1 + 1];
    });
  }

  /**
   * The pieces of `line` for quoteRunPlan and the nodes they stand for, and the elements whose text is looked at as
   * lines of their own.
   * @param {Element} line
   */
  function quoteRunPieces(line) {
    /** @type {Array<Text | Element | null>} */
    const nodes = [];
    /** @type {Array<string | null>} */
    const pieces = [];
    /** @type {Element[]} */
    const inner = [];
    const cut = () => { if (pieces[pieces.length - 1] !== "") { pieces.push(""); nodes.push(null); } };
    const walk = (/** @type {Node} */ parent) => {
      for (const n of parent.childNodes) {
        if (n.nodeType === Node.TEXT_NODE) {
          const text = /** @type {Text} */ (n);
          if (text.data === "\u2060") cut();
          else if (text.data) { pieces.push(text.data); nodes.push(text); }
        } else if (n instanceof Element) {
          if (n.matches(QUOTE_RUN_SKIP)) cut();
          else if (n.matches("mark.search-highlight")) walk(n);
          else if (n.matches(QUOTE_RUN_ATOM)) { pieces.push(null); nodes.push(n); inner.push(n); }
          else { cut(); inner.push(n); cut(); }
        }
      }
    };
    walk(line);
    return { nodes, pieces, inner };
  }

  /**
   * Draw each quote run of `line` (quoteRuns) in a span that does not wrap (`.quote-run`), so a quote stays on the line
   * of the letters beside it, and do the same in the elements inside it (quoteRunPieces). A run may cross the edge of a
   * search highlight: the highlight is cut there (Range.extractContents clones the part inside the run) and the two
   * parts lose their padding and rounding where they meet (`search-highlight--cut-*`), as at a ◯ box. Only text nodes
   * and highlights are split — the text, and so copies, search and what a screen reader reads, stay the same.
   * @param {Element} line
   */
  function wrapQuoteRunsInLine(line) {
    const { nodes, pieces, inner } = quoteRunPieces(line);
    const plan = quoteRunPlan(pieces);
    const markOf = (/** @type {Node | null} */ n) => n?.parentElement?.closest("mark.search-highlight") ?? null;
    // From the last run back: splitting a text node keeps its head in the node, so the places of earlier runs hold.
    for (let r = plan.length - 1; r >= 0; r--) {
      const [p0, o0, p1, o1] = plan[r];
      const a = nodes[p0], b = nodes[p1];
      if (!a || !b) continue;
      const range = document.createRange();
      if (a instanceof Text) range.setStart(a, o0); else range.setStartBefore(a);
      if (b instanceof Text) range.setEnd(b, o1); else range.setEndAfter(b);
      const startMark = markOf(a), endMark = markOf(b);
      const sameMark = !!startMark && startMark === endMark;
      // A run that starts at a highlight's first letter (or ends at its last) and leaves it takes the whole highlight:
      // started inside it, the range would clone it and leave the highlight empty behind (a 2px band, jude 1:14).
      const atHead = !!startMark && startMark.firstChild === a && (!(a instanceof Text) || o0 === 0);
      const atTail = !!endMark && endMark.lastChild === b && (!(b instanceof Text) || o1 === b.length);
      if (!sameMark && startMark && atHead) range.setStartBefore(startMark);
      if (!sameMark && endMark && atTail) range.setEndAfter(endMark);
      const cutStart = !sameMark && !!startMark && !atHead;
      const cutEnd = !sameMark && !!endMark && !atTail;
      const run = el("span", { className: "quote-run" });
      run.appendChild(range.extractContents());
      range.insertNode(run);
      const marks = run.querySelectorAll("mark.search-highlight");
      if (cutStart && startMark && marks.length) {
        startMark.classList.add("search-highlight--cut-end");
        marks[0].classList.add("search-highlight--cut-start");
      }
      if (cutEnd && endMark && marks.length) {
        endMark.classList.add("search-highlight--cut-start");
        marks[marks.length - 1].classList.add("search-highlight--cut-end");
      }
    }
    for (const n of inner) if (n.isConnected) wrapQuoteRunsInLine(n);
  }

  /**
   * Hold quotes to the letters beside them (ADR-053 §2): wrap the quote runs of each line under `root` that matches
   * `lines`, and of `root` itself when it matches (wrapQuoteRunsInLine). The lines are the verse lines by default,
   * prose and poetry (the chapter, the lectionary, the bookmark reader and the citation sheet); the other places that
   * draw quoted text pass their own (the rite's rubrics and lines, a search snippet, a note).
   * Call it after note anchors are wrapped (an anchor word is looked for inside one text node, citations.js
   * _wrapAnchor) and after search highlighting, and before holdResponsoryMarks and fillMissingQuotes.
   * @param {ParentNode} root
   * @param {string} [lines]
   */
  function wrapQuoteRuns(root, lines = ".verse") {
    const all = /** @type {Element[]} */ ([...root.querySelectorAll(lines)]);
    if (root instanceof Element && root.matches(lines)) all.unshift(root);
    for (const line of all) {
      if (line.parentElement?.closest(".quote-run")) continue;
      wrapQuoteRunsInLine(line);
    }
  }

  // Curly quotes only: the text has no straight quotes (data repository tests/test_quotes.py), and a straight quote
  // does not say which way it faces.
  /** @type {Record<string, string>} */
  const QUOTE_CLOSER = { "“": "”", "‘": "’" };
  /** @type {Record<string, string>} */
  const QUOTE_OPENER = { "”": "“", "’": "‘" };

  /**
   * The quotes an excerpt lost to the verses left out (ADR-038 §3 「독서 렌더」): the openers a closing quote with no
   * opener asks for in front, outermost first, and the closers an opener left open asks for behind, innermost first.
   * A later unmatched closer belongs to an outer quote, so it goes further out. The text has its pairs right in every
   * book (data repository scripts/check_quotes.py), so a closer that meets an opener of the other kind only comes from
   * pieces that do not follow each other; nothing is added then rather than a guess.
   * @param {string} text
   * @returns {{ open: string, close: string }}
   */
  function missingQuotes(text) {
    /** @type {string[]} */
    const stack = [];
    let open = "";
    for (const ch of text) {
      if (QUOTE_CLOSER[ch]) stack.push(ch);
      else if (QUOTE_OPENER[ch]) {
        if (!stack.length) open = QUOTE_OPENER[ch] + open;
        else if (stack[stack.length - 1] === QUOTE_OPENER[ch]) stack.pop();
        else return { open: "", close: "" };
      }
    }
    return { open, close: stack.reverse().map((ch) => QUOTE_CLOSER[ch]).join("") };
  }

  /**
   * Group an excerpt's verses into runs that follow each other in the text (ADR-038 §3 「독서 렌더」). Two picks of one
   * chapter follow each other when only verses moved in from another chapter (`chapter_ref`, ADR-003) stand between
   * them; a pick runs on into the next chapter when it is that chapter's last verse of its own and the next pick is the
   * first of its own in the chapter after. `verses` is the whole verse list of the pick's chapter file (one array for
   * one chapter) and `verse` an element of it.
   * @param {ReadonlyArray<{ chapter: number, verses: ReadonlyArray<BibleVerse>, verse: BibleVerse }>} picks  in reading order
   * @returns {number[][]} indices into `picks`
   */
  function verseRuns(picks) {
    /** @type {number[][]} */
    const runs = [];
    const own = (/** @type {BibleVerse} */ v) => v.chapter_ref == null;
    const follows = (/** @type {typeof picks[number]} */ a, /** @type {typeof picks[number]} */ b) => {
      if (a.verses === b.verses) {
        const i = a.verses.indexOf(a.verse), j = b.verses.indexOf(b.verse);
        return i >= 0 && j > i && a.verses.slice(i + 1, j).every((v) => !own(v));
      }
      if (b.chapter !== a.chapter + 1) return false;
      const lastOwn = [...a.verses].reverse().find(own);
      return a.verse === lastOwn && b.verse === b.verses.find(own);
    };
    picks.forEach((p, i) => {
      if (i > 0 && follows(picks[i - 1], p)) runs[runs.length - 1].push(i);
      else runs.push([i]);
    });
    return runs;
  }

  // The gaps drawn between lines (views.js appendVerses), by strength.
  const BREAK_RANK = { "hemistich-break": 0, "paragraph-break": 1, "stanza-break": 2 };

  /** @param {Element | null} n @returns {number} -1 when it is not a gap between lines */
  function breakRank(n) {
    if (!n) return -1;
    for (const [cls, rank] of Object.entries(BREAK_RANK)) if (n.classList.contains(cls)) return rank;
    return -1;
  }

  /**
   * Start a verse after a skipped one on a new paragraph: the gap of a paragraph before a prose line, of a stanza before a line
   * of poetry (ADR-038 §3 「독서 렌더」, ADR-022 §6 「기본 본문」). A gap as large that is there already stays, a smaller one
   * (between the lines of a poem) is replaced. The lines themselves are not touched.
   * @param {HTMLElement} line  the verse's first line
   */
  function breakBefore(line) {
    // The parallel ※ of a prose verse stands outside the verse, right before it (views.js appendVerses): the gap goes before it.
    /** @type {Element} */
    let at = line;
    while (at.previousElementSibling?.classList.contains("parallel-anchor")) at = at.previousElementSibling;
    /** @type {Element[]} */
    const marks = [];
    for (let n = at.previousElementSibling; breakRank(n) >= 0; n = /** @type {Element} */ (n).previousElementSibling) marks.push(/** @type {Element} */ (n));
    const want = line.classList.contains("verse-poetry") ? "stanza-break" : "paragraph-break";
    if (marks.some((m) => breakRank(m) >= BREAK_RANK[want])) return;
    marks.forEach((m) => m.remove());
    at.before(el("span", { className: want, role: "presentation" }));
  }

  // What starts a line before its first letter (views.js appendVerses): the verse number or
  // the ¶ of a verse with no number, the parallel ※, and a ¶ that opens a paragraph. U+2060 is a text node of its own.
  const LINE_LEAD = ".verse-num, .versicle-mark, .parallel-anchor, .pilcrow";
  // Marks at a line's end that are not its letters.
  const LINE_END_MARKS = ".responsory-mark, .note-anchor--variant";

  /**
   * Put back, muted, the quotes an excerpt lost to the verses left out (`.quote-added`, ADR-038 §3 「독서 렌더」). Each
   * group is the lines of one run of verses that follow each other in the text (verseRuns), in order; the quotes are
   * counted on the lines' text. An opener goes before the first letter of the run's first line, after the line lead and
   * a ¶; on a poetry line with no ¶ the first of them hangs into the gutter like a printed leading quote (hangingQuoteClass),
   * and otherwise they join the first letter in a `.quote-run`. A closer goes after the last letter of the run's last
   * line, before the line-end space, and joins the letter before it in a `.quote-run` so the line cannot break between
   * them (ADR-053 §2; prose lines too since #1221). One element per quote. Copies
   * keep them: verse-spec.js serializeVerseRange removes no such class.
   * Call it once the lines are final — half verses cut, quote runs wrapped (wrapQuoteRuns).
   * @param {ReadonlyArray<ReadonlyArray<Element>>} groups
   */
  function fillMissingQuotes(groups) {
    for (const lines of groups) {
      if (!lines.length) continue;
      const { open, close } = missingQuotes(lines.map((line) => line.textContent || "").join(""));
      if (open) addOpeners(lines[0], open);
      if (close) addClosers(lines[lines.length - 1], close);
    }
  }

  /** @param {Element} line @param {string} chars  outermost first */
  function addOpeners(line, chars) {
    let at = line.firstChild;
    let pilcrow = false;
    for (; at; at = at.nextSibling) {
      if (at instanceof Element && at.matches(LINE_LEAD)) pilcrow ||= at.matches(".pilcrow");
      else if (!(at.nodeType === Node.TEXT_NODE && at.textContent === "⁠")) break;
    }
    // Only the line's first glyph hangs, as a printed line opening with 「“‘」 does (views.js appendVerses): inline negative
    // margins do not add up, so a second hanging quote was pulled back onto the first (에제 17:22, 리뷰 2026-12-16). A
    // printed leading quote after the added ones stops hanging for the same reason.
    const hang = line.classList.contains("verse-poetry") && !pilcrow;
    if (hang && at instanceof Element && at.classList.contains("hanging-quote")) {
      const glyph = at.firstChild;
      at.replaceWith(...at.childNodes);
      at = glyph;
    }
    const added = [...chars].map((ch, i) => el("span", { className: hang && i === 0 ? `quote-added ${hangingQuoteClass(ch)}` : "quote-added" }, ch));
    // Where the opener does not hang (a prose line, or after ¶) it joins the first letter in a `.quote-run`, as a printed
    // opener does (wrapQuoteRuns): the line could otherwise end with it (#1221). A hanging one starts the line.
    if (!hang && at instanceof Text && /\S/u.test(at.data[0] || "")) {
      if (at.data.length > 1) at.splitText(1);
      const run = el("span", { className: "quote-run" });
      line.insertBefore(run, at);
      run.append(...added, at);
    } else if (!hang && at instanceof Element && at.classList.contains("quote-run")) at.prepend(...added);
    else if (!hang && at instanceof Element && at.matches(QUOTE_RUN_ATOM)) {
      const run = el("span", { className: "quote-run" });
      line.insertBefore(run, at);
      run.append(...added, at);
    } else for (const n of added) line.insertBefore(n, at);
  }

  /** @param {Element} line @param {string} chars  innermost first */
  function addClosers(line, chars) {
    const kids = [...line.childNodes];
    let k = kids.length - 1;
    for (; k >= 0; k--) {
      const kid = kids[k];
      if (kid instanceof Element && kid.matches(LINE_END_MARKS)) continue;
      if (/\S/u.test((kid.textContent || "").replace(/⁠/g, ""))) break;
    }
    if (k < 0) return;
    const last = kids[k];
    const added = [...chars].map((ch) => el("span", { className: "quote-added" }, ch));
    if (last.nodeType === Node.TEXT_NODE) {
      const text = /** @type {Text} */ (last);
      const end = text.data.replace(/\s+$/u, "").length;   // \s takes the no-break space before ◯ too
      if (end < text.data.length) text.splitText(end);
      const letter = end > 1 ? text.splitText(end - 1) : text;
      const run = el("span", { className: "quote-run" });
      line.insertBefore(run, letter);
      run.append(letter, ...added);
    } else if (last instanceof Element && last.classList.contains("quote-run")) last.append(...added);
    else if (last instanceof Element && last.matches(QUOTE_RUN_ATOM)) {
      const run = el("span", { className: "quote-run" });
      line.insertBefore(run, last);
      run.append(last, ...added);
    } else last.after(...added);
  }

  const HOLD_LETTER = /[\p{L}\p{N}]/u;
  const HOLD_SPACE = /[ \t\n\r\f]/;   // a space a line may break at — not the no-break space before ◯

  /**
   * Where the box that holds a responsory ◯ on its line starts in `text`, the text right before ◯ (ADR-053 §2): at the
   * last letter, so the box holds that letter, the punctuation after it, the space and ◯ (「경배하여라. ◯」 → 「라. ◯」).
   * The box starts after a space when only punctuation follows the space, and -1 means the text holds no letter or
   * space, so all of it goes in the box and the text before it is looked at next.
   * @param {string} text
   * @returns {number}
   */
  function holdStart(text) {
    for (let i = text.length - 1; i >= 0; i--) {
      if (HOLD_LETTER.test(text[i])) return i;
      if (HOLD_SPACE.test(text[i])) return i + 1;
    }
    return -1;
  }

  /**
   * Cut a search highlight where the ◯ box starts in it (holdResponsoryMarks): its children are looked at from the end
   * as text is (holdStart), so the box takes only the last letter even when a quote run splits the highlight into several
   * pieces. A child box (a quote run) goes whole. The part after the cut goes in a second mark of the same kind; the two
   * drop their padding and rounding where they meet, so the word keeps its width and reads as one highlight (css/style.css).
   * @param {Element} mark
   * @returns {{ found: boolean, part: ChildNode | null }}  `found`: the box starts in this highlight; `part`: what the box
   *   takes from it (the whole mark, the cut-off tail, or nothing when the highlight ends in a space)
   */
  function cutHighlightForHold(mark) {
    const kids = [...mark.childNodes];
    for (let k = kids.length - 1; k >= 0; k--) {
      const kid = kids[k];
      const text = kid.textContent || "";
      let at = -1;
      if (kid.nodeType === Node.TEXT_NODE) at = holdStart(text);
      else if (HOLD_SPACE.test(text)) at = text.length;
      else if (HOLD_LETTER.test(text)) at = 0;
      if (at < 0) continue;
      // The box starts at child `from`, `at` letters in (a cut after the whole child moves to the next one).
      const from = at === text.length ? k + 1 : k;
      const offset = at === text.length ? 0 : at;
      if (from >= kids.length) return { found: true, part: null };
      if (from === 0 && offset === 0) return { found: true, part: mark };
      const tail = /** @type {Element} */ (mark.cloneNode(false));
      if (offset > 0) tail.append(/** @type {Text} */ (kids[from]).splitText(offset), ...kids.slice(from + 1));
      else tail.append(...kids.slice(from));
      mark.classList.add("search-highlight--cut-end");
      tail.classList.add("search-highlight--cut-start");
      mark.after(tail);
      return { found: true, part: tail };
    }
    return { found: false, part: mark };
  }

  /**
   * Hold each responsory ◯ under `root` on the line of the letter before it (ADR-053 §2): the letter, what follows it
   * and ◯ go in a span that does not wrap (`.responsory-hold`). A no-break space before ◯ is not enough everywhere —
   * Safari on an iPhone broke between 「경배하여라.」 and the no-break space and took ◯ to the next line (2026-11-24).
   * The box holds only the last letter of the word, so a word longer than the line can still break inside it.
   * Only text nodes and search highlights are split — the text, and so copies, stay the same.
   * Call it after wrapQuoteRuns: a quote run is looked for inside one text node, and the box would split one. A search
   * highlight (`mark.search-highlight`) is cut in two like text (cutHighlightForHold), so the box holds only its last
   * letter: held whole, a long highlighted word and ◯ could run past the line (/lps/99?hl=대답해주셨습니다 at 320px, 24px).
   * Another box the walk meets on its way back (a quote run, a note anchor) goes in whole when it holds no space; one
   * that holds a space stays out, so the box never takes a word that cannot wrap.
   * @param {ParentNode} root
   */
  function holdResponsoryMarks(root) {
    for (const mark of root.querySelectorAll(".responsory-mark")) {
      if (mark.parentElement?.classList.contains("responsory-hold")) continue;
      /** @type {ChildNode[]} */
      const run = [mark];
      let found = false;
      for (let n = mark.previousSibling; n && !found; n = n.previousSibling) {
        if (n.nodeType === Node.TEXT_NODE) {
          const text = /** @type {Text} */ (n);
          const at = holdStart(text.data);
          if (at < 0) { run.unshift(text); continue; }
          found = true;
          if (at < text.data.length) run.unshift(at > 0 ? text.splitText(at) : text);
        } else if (n instanceof Element && n.matches("mark.search-highlight")) {
          const { found: inMark, part } = cutHighlightForHold(n);
          if (part) run.unshift(part);
          found = inMark;
        } else if (n instanceof Element && !n.matches(".verse-num, .versicle-mark, .pilcrow, .lect-bracket, .hanging-quote")) {
          const text = n.textContent || "";
          if (HOLD_SPACE.test(text)) { found = true; break; }
          run.unshift(n);
          found = HOLD_LETTER.test(text);
        } else {
          break;   // the head of the line: the verse number, ¶, 〔 or a hanging quote
        }
      }
      if (!found || run.length < 2) continue;
      const hold = el("span", { className: "responsory-hold" });
      run[0].before(hold);
      hold.append(...run);
    }
  }

  /**
   * Toggle background `inert` + `aria-hidden` for elements outside the
   * currently active modal/drawer. Selectors should match the elements
   * that need to be excluded from focus and screen reader output.
   * @param {boolean} on
   * @param {string} selectors
   */
  function setInert(on, selectors) {
    document.querySelectorAll(selectors).forEach((n) => {
      const node = /** @type {HTMLElement} */ (n);
      if (on) {
        node.inert = true;
        node.setAttribute("aria-hidden", "true");
      } else {
        node.inert = false;
        node.removeAttribute("aria-hidden");
      }
    });
  }

  /**
   * Focus trap: keeps Tab cycling within a container while it is open.
   * Returns a cleanup function to remove the listener.
   * @param {HTMLElement} container
   * @returns {() => void}
   */
  function trapFocus(container) {
    /** @param {KeyboardEvent} e */
    function handler(e) {
      if (e.key !== "Tab") return;
      // Skip elements that are not rendered (display: none on them or an ancestor — the date picker's desktop
      // popover once hid its close button this way) or sit in an inert subtree (the date picker's months kept beside
      // the shown one for the slide, calendar.js `putPickerBeside`): they cannot take focus, so treating one as the
      // first/last stop lets Tab leave the dialog or makes the wrap-around focus() a no-op.
      const focusable = Array.from(/** @type {NodeListOf<HTMLElement>} */ (
        container.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])')
      // A `hidden` overlay fading out on the large layout is still drawn for a moment (ADR-097 §11): not a stop either.
      )).filter((node) => node.getClientRects().length > 0 && !node.closest("[inert], [hidden]"));
      if (!focusable.length) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (e.shiftKey && (document.activeElement === first || document.activeElement === container)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    }
    container.addEventListener("keydown", handler);
    return () => container.removeEventListener("keydown", handler);
  }

  /**
   * Decide what should happen when a drag-resizable bottom sheet finishes
   * a drag (pointerup). Pure function so the threshold semantics stay
   * unit-testable independently of the DOM/pointer plumbing — Cursor Bugbot
   * caught a regression where the move handler clamped at 30vh while
   * onPointerUp checked close at 20vh, making snap-close unreachable. This
   * helper pins the relationship between the three thresholds so the bug
   * class can't reappear in any sheet.
   *
   * Threshold semantics (using viewport-height ratios):
   *   - h < 20vh  → close
   *   - 20vh ≤ h < minH → snap-min (animate back to the rest min)
   *   - h ≥ minH → stay where released
   * The rest min `minH` is 30vh unless the sheet passes a taller one: the
   * book-filter sheet's fixed rows (head, tabs, 적용) leave no chips visible at
   * 30vh, so it rests where two rows of chips show (ADR-033).
   *
   * Callers' onMove handlers MUST allow the visual height to drop below the
   * 30vh rest min (clamp at 0, not 30vh) — otherwise the close branch is
   * structurally unreachable.
   *
   * @param {number} h    final sheet height in px (post-drag)
   * @param {number} vh   viewport innerHeight in px
   * @param {number} [minH]  rest min in px (default 30vh)
   * @returns {"close" | "snap-min" | "stay"}
   */
  function dragReleaseAction(h, vh, minH = vh * 0.30) {
    if (h < vh * 0.20) return "close";
    if (h < minH) return "snap-min";
    return "stay";
  }

  /**
   * Build a centered empty-state placeholder — icon + title + subtitle, the
   * shared "nothing here yet" surface for the bookmark list and search
   * (ADR-032; DESIGN.md §6 상태 컴포넌트). Icon-agnostic: pass a built SVG/icon
   * NODE (not markup — keeps the shared builder XSS-free); the
   * `.empty-state-icon` slot normalizes its size/opacity via CSS, so both
   * contexts render identically while keeping their own glyph. `tag`/`role` let
   * the bookmark list mount it as a presentational <li> inside its <ul>.
   * @param {{ icon: Node | null, title: string, subtitle: string, tag?: keyof HTMLElementTagNameMap, role?: string }} opts
   * @returns {HTMLElement}
   */
  function emptyState({ icon, title, subtitle, tag = "div", role }) {
    const box = el(tag, role ? { className: "empty-state", role } : { className: "empty-state" });
    const iconWrap = el("div", { className: "empty-state-icon", "aria-hidden": "true" });
    if (icon) iconWrap.appendChild(icon);
    box.appendChild(iconWrap);
    box.appendChild(el("p", { className: "empty-state-title" }, title));
    box.appendChild(el("p", { className: "empty-state-subtitle" }, subtitle));
    return box;
  }

  /**
   * Path data of the app's icons, one entry per glyph: Phosphor Icons (`@phosphor-icons/core` 2.1.1, the notice below and
   * THIRD-PARTY-NOTICES.md)
   * on its 256-unit grid (ADR-108). Regular, except the keys ending in `Fill` (the chosen tab of the tab bar and the top bar,
   * ADR-088 §6, the saved bookmark's row, ADR-088 §9, and the player's transport, ADR-108 §2) and in `Bold` (the selection circle's check, the handles' dots).
   * Every glyph is one filled path, so a control colours it with `color` alone and no stroke width applies. `icon` draws one. index.html's tab bar, top bar and static buttons carry
   * copies of some of these (helpers.test.js holds them equal); the chapter ribbon, the letter button's 「가」 and the doves
   * are drawn by hand and are not here (ADR-108 §3).
   */
  /*! Phosphor Icons, @phosphor-icons/core 2.1.1. The deployed copy keeps this notice (scripts/strip_deploy.mjs, `!`).
   * MIT License
   *
   * Copyright (c) 2023 Phosphor Icons
   *
   * Permission is hereby granted, free of charge, to any person obtaining a copy
   * of this software and associated documentation files (the "Software"), to deal
   * in the Software without restriction, including without limitation the rights
   * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
   * copies of the Software, and to permit persons to whom the Software is
   * furnished to do so, subject to the following conditions:
   *
   * The above copyright notice and this permission notice shall be included in all
   * copies or substantial portions of the Software.
   *
   * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
   * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
   * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
   * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
   * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
   * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
   * SOFTWARE.
   */
  const ICON_PATHS = Object.freeze({
    bell: "M221.8,175.94C216.25,166.38,208,139.33,208,104a80,80,0,1,0-160,0c0,35.34-8.26,62.38-13.81,71.94A16,16,0,0,0,48,200H88.81a40,40,0,0,0,78.38,0H208a16,16,0,0,0,13.8-24.06ZM128,216a24,24,0,0,1-22.62-16h45.24A24,24,0,0,1,128,216ZM48,184c7.7-13.24,16-43.92,16-80a64,64,0,1,1,128,0c0,36.05,8.28,66.73,16,80Z",
    bellSlash: "M53.92,34.62A8,8,0,1,0,42.08,45.38L58.82,63.8A79.59,79.59,0,0,0,48,104c0,35.34-8.26,62.38-13.81,71.94A16,16,0,0,0,48,200H88.8a40,40,0,0,0,78.4,0h15.44l19.44,21.38a8,8,0,1,0,11.84-10.76ZM128,216a24,24,0,0,1-22.62-16h45.24A24,24,0,0,1,128,216ZM48,184c7.7-13.24,16-43.92,16-80a63.65,63.65,0,0,1,6.26-27.62L168.09,184Zm166-4.73a8.13,8.13,0,0,1-2.93.55,8,8,0,0,1-7.44-5.08C196.35,156.19,192,129.75,192,104A64,64,0,0,0,96.43,48.31a8,8,0,0,1-7.9-13.91A80,80,0,0,1,208,104c0,35.35,8.05,58.59,10.52,64.88A8,8,0,0,1,214,179.25Z",
    alarm: "M128,40a96,96,0,1,0,96,96A96.11,96.11,0,0,0,128,40Zm0,176a80,80,0,1,1,80-80A80.09,80.09,0,0,1,128,216ZM61.66,37.66l-32,32A8,8,0,0,1,18.34,58.34l32-32A8,8,0,0,1,61.66,37.66Zm176,32a8,8,0,0,1-11.32,0l-32-32a8,8,0,0,1,11.32-11.32l32,32A8,8,0,0,1,237.66,69.66ZM184,128a8,8,0,0,1,0,16H128a8,8,0,0,1-8-8V80a8,8,0,0,1,16,0v48Z",
    house: "M219.31,108.68l-80-80a16,16,0,0,0-22.62,0l-80,80A15.87,15.87,0,0,0,32,120v96a8,8,0,0,0,8,8h64a8,8,0,0,0,8-8V160h32v56a8,8,0,0,0,8,8h64a8,8,0,0,0,8-8V120A15.87,15.87,0,0,0,219.31,108.68ZM208,208H160V152a8,8,0,0,0-8-8H104a8,8,0,0,0-8,8v56H48V120l80-80,80,80Z",
    houseFill: "M224,120v96a8,8,0,0,1-8,8H160a8,8,0,0,1-8-8V164a4,4,0,0,0-4-4H108a4,4,0,0,0-4,4v52a8,8,0,0,1-8,8H40a8,8,0,0,1-8-8V120a16,16,0,0,1,4.69-11.31l80-80a16,16,0,0,1,22.62,0l80,80A16,16,0,0,1,224,120Z",
    bookOpen: "M232,48H160a40,40,0,0,0-32,16A40,40,0,0,0,96,48H24a8,8,0,0,0-8,8V200a8,8,0,0,0,8,8H96a24,24,0,0,1,24,24,8,8,0,0,0,16,0,24,24,0,0,1,24-24h72a8,8,0,0,0,8-8V56A8,8,0,0,0,232,48ZM96,192H32V64H96a24,24,0,0,1,24,24V200A39.81,39.81,0,0,0,96,192Zm128,0H160a39.81,39.81,0,0,0-24,8V88a24,24,0,0,1,24-24h64Z",
    bookOpenFill: "M240,56V200a8,8,0,0,1-8,8H160a24,24,0,0,0-24,23.94,7.9,7.9,0,0,1-5.12,7.55A8,8,0,0,1,120,232a24,24,0,0,0-24-24H24a8,8,0,0,1-8-8V56a8,8,0,0,1,8-8H88a32,32,0,0,1,32,32v87.73a8.17,8.17,0,0,0,7.47,8.25,8,8,0,0,0,8.53-8V80a32,32,0,0,1,32-32h64A8,8,0,0,1,240,56Z",
    calendarBlank: "M208,32H184V24a8,8,0,0,0-16,0v8H88V24a8,8,0,0,0-16,0v8H48A16,16,0,0,0,32,48V208a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V48A16,16,0,0,0,208,32ZM72,48v8a8,8,0,0,0,16,0V48h80v8a8,8,0,0,0,16,0V48h24V80H48V48ZM208,208H48V96H208V208Z",
    calendarBlankFill: "M208,32H184V24a8,8,0,0,0-16,0v8H88V24a8,8,0,0,0-16,0v8H48A16,16,0,0,0,32,48V208a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V48A16,16,0,0,0,208,32Zm0,48H48V48H72v8a8,8,0,0,0,16,0V48h80v8a8,8,0,0,0,16,0V48h24Z",
    calendarDots: "M208,32H184V24a8,8,0,0,0-16,0v8H88V24a8,8,0,0,0-16,0v8H48A16,16,0,0,0,32,48V208a16,16,0,0,0,16,16H208a16,16,0,0,0,16-16V48A16,16,0,0,0,208,32ZM72,48v8a8,8,0,0,0,16,0V48h80v8a8,8,0,0,0,16,0V48h24V80H48V48ZM208,208H48V96H208V208Zm-68-76a12,12,0,1,1-12-12A12,12,0,0,1,140,132Zm44,0a12,12,0,1,1-12-12A12,12,0,0,1,184,132ZM96,172a12,12,0,1,1-12-12A12,12,0,0,1,96,172Zm44,0a12,12,0,1,1-12-12A12,12,0,0,1,140,172Zm44,0a12,12,0,1,1-12-12A12,12,0,0,1,184,172Z",
    notepad: "M168,128a8,8,0,0,1-8,8H96a8,8,0,0,1,0-16h64A8,8,0,0,1,168,128Zm-8,24H96a8,8,0,0,0,0,16h64a8,8,0,0,0,0-16ZM216,40V200a32,32,0,0,1-32,32H72a32,32,0,0,1-32-32V40a8,8,0,0,1,8-8H72V24a8,8,0,0,1,16,0v8h32V24a8,8,0,0,1,16,0v8h32V24a8,8,0,0,1,16,0v8h24A8,8,0,0,1,216,40Zm-16,8H184v8a8,8,0,0,1-16,0V48H136v8a8,8,0,0,1-16,0V48H88v8a8,8,0,0,1-16,0V48H56V200a16,16,0,0,0,16,16H184a16,16,0,0,0,16-16Z",
    notepadFill: "M208,32H184V24a8,8,0,0,0-16,0v8H136V24a8,8,0,0,0-16,0v8H88V24a8,8,0,0,0-16,0v8H48a8,8,0,0,0-8,8V200a32,32,0,0,0,32,32H184a32,32,0,0,0,32-32V40A8,8,0,0,0,208,32ZM120,56a8,8,0,0,1,16,0v8a8,8,0,0,1-16,0ZM80,72a8,8,0,0,1-8-8V56a8,8,0,0,1,16,0v8A8,8,0,0,1,80,72Zm80,96H96a8,8,0,0,1,0-16h64a8,8,0,0,1,0,16Zm0-32H96a8,8,0,0,1,0-16h64a8,8,0,0,1,0,16Zm24-72a8,8,0,0,1-16,0V56a8,8,0,0,1,16,0Z",
    magnifyingGlass: "M229.66,218.34l-50.07-50.06a88.11,88.11,0,1,0-11.31,11.31l50.06,50.07a8,8,0,0,0,11.32-11.32ZM40,112a72,72,0,1,1,72,72A72.08,72.08,0,0,1,40,112Z",
    magnifyingGlassFill: "M168,112a56,56,0,1,1-56-56A56,56,0,0,1,168,112Zm61.66,117.66a8,8,0,0,1-11.32,0l-50.06-50.07a88,88,0,1,1,11.32-11.31l50.06,50.06A8,8,0,0,1,229.66,229.66ZM112,184a72,72,0,1,0-72-72A72.08,72.08,0,0,0,112,184Z",
    // The statistics grid's zoom buttons: zoom in, zoom out, the whole picture (ADR-102 §8, 설계 reading-grid §13).
    magnifyingGlassPlus: "M152,112a8,8,0,0,1-8,8H120v24a8,8,0,0,1-16,0V120H80a8,8,0,0,1,0-16h24V80a8,8,0,0,1,16,0v24h24A8,8,0,0,1,152,112Zm77.66,117.66a8,8,0,0,1-11.32,0l-50.06-50.07a88.11,88.11,0,1,1,11.31-11.31l50.07,50.06A8,8,0,0,1,229.66,229.66ZM112,184a72,72,0,1,0-72-72A72.08,72.08,0,0,0,112,184Z",
    magnifyingGlassMinus: "M152,112a8,8,0,0,1-8,8H80a8,8,0,0,1,0-16h64A8,8,0,0,1,152,112Zm77.66,117.66a8,8,0,0,1-11.32,0l-50.06-50.07a88.11,88.11,0,1,1,11.31-11.31l50.07,50.06A8,8,0,0,1,229.66,229.66ZM112,184a72,72,0,1,0-72-72A72.08,72.08,0,0,0,112,184Z",
    cornersIn: "M152,96V48a8,8,0,0,1,16,0V88h40a8,8,0,0,1,0,16H160A8,8,0,0,1,152,96ZM96,152H48a8,8,0,0,0,0,16H88v40a8,8,0,0,0,16,0V160A8,8,0,0,0,96,152Zm112,0H160a8,8,0,0,0-8,8v48a8,8,0,0,0,16,0V168h40a8,8,0,0,0,0-16ZM96,40a8,8,0,0,0-8,8V88H48a8,8,0,0,0,0,16H96a8,8,0,0,0,8-8V48A8,8,0,0,0,96,40Z",
    caretLeft: "M165.66,202.34a8,8,0,0,1-11.32,11.32l-80-80a8,8,0,0,1,0-11.32l80-80a8,8,0,0,1,11.32,11.32L91.31,128Z",
    caretRight: "M181.66,133.66l-80,80a8,8,0,0,1-11.32-11.32L164.69,128,90.34,53.66a8,8,0,0,1,11.32-11.32l80,80A8,8,0,0,1,181.66,133.66Z",
    caretUp: "M213.66,165.66a8,8,0,0,1-11.32,0L128,91.31,53.66,165.66a8,8,0,0,1-11.32-11.32l80-80a8,8,0,0,1,11.32,0l80,80A8,8,0,0,1,213.66,165.66Z",
    listBullets: "M80,64a8,8,0,0,1,8-8H216a8,8,0,0,1,0,16H88A8,8,0,0,1,80,64Zm136,56H88a8,8,0,0,0,0,16H216a8,8,0,0,0,0-16Zm0,64H88a8,8,0,0,0,0,16H216a8,8,0,0,0,0-16ZM44,52A12,12,0,1,0,56,64,12,12,0,0,0,44,52Zm0,64a12,12,0,1,0,12,12A12,12,0,0,0,44,116Zm0,64a12,12,0,1,0,12,12A12,12,0,0,0,44,180Z",
    // The player's transport: Fill, one weight across the four (user decision 2026-12-27, ADR-108 §2).
    playFill: "M240,128a15.74,15.74,0,0,1-7.6,13.51L88.32,229.65a16,16,0,0,1-16.2.3A15.86,15.86,0,0,1,64,216.13V39.87a15.86,15.86,0,0,1,8.12-13.82,16,16,0,0,1,16.2.3L232.4,114.49A15.74,15.74,0,0,1,240,128Z",
    pauseFill: "M216,48V208a16,16,0,0,1-16,16H160a16,16,0,0,1-16-16V48a16,16,0,0,1,16-16h40A16,16,0,0,1,216,48ZM96,32H56A16,16,0,0,0,40,48V208a16,16,0,0,0,16,16H96a16,16,0,0,0,16-16V48A16,16,0,0,0,96,32Z",
    skipBackFill: "M208,47.88V208.12a16,16,0,0,1-24.43,13.43L64,146.77V216a8,8,0,0,1-16,0V40a8,8,0,0,1,16,0v69.23L183.57,34.45A15.95,15.95,0,0,1,208,47.88Z",
    skipForwardFill: "M208,40V216a8,8,0,0,1-16,0V146.77L72.43,221.55A15.95,15.95,0,0,1,48,208.12V47.88A15.95,15.95,0,0,1,72.43,34.45L192,109.23V40a8,8,0,0,1,16,0Z",
    timer: "M128,40a96,96,0,1,0,96,96A96.11,96.11,0,0,0,128,40Zm0,176a80,80,0,1,1,80-80A80.09,80.09,0,0,1,128,216ZM173.66,90.34a8,8,0,0,1,0,11.32l-40,40a8,8,0,0,1-11.32-11.32l40-40A8,8,0,0,1,173.66,90.34ZM96,16a8,8,0,0,1,8-8h48a8,8,0,0,1,0,16H104A8,8,0,0,1,96,16Z",
    headphones: "M201.89,54.66A103.43,103.43,0,0,0,128.79,24H128A104,104,0,0,0,24,128v56a24,24,0,0,0,24,24H64a24,24,0,0,0,24-24V144a24,24,0,0,0-24-24H40.36A88,88,0,0,1,128,40h.67a87.71,87.71,0,0,1,87,80H192a24,24,0,0,0-24,24v40a24,24,0,0,0,24,24h16a24,24,0,0,0,24-24V128A103.41,103.41,0,0,0,201.89,54.66ZM64,136a8,8,0,0,1,8,8v40a8,8,0,0,1-8,8H48a8,8,0,0,1-8-8V136Zm152,48a8,8,0,0,1-8,8H192a8,8,0,0,1-8-8V144a8,8,0,0,1,8-8h24Z",
    funnel: "M230.6,49.53A15.81,15.81,0,0,0,216,40H40A16,16,0,0,0,28.19,66.76l.08.09L96,139.17V216a16,16,0,0,0,24.87,13.32l32-21.34A16,16,0,0,0,160,194.66V139.17l67.74-72.32.08-.09A15.8,15.8,0,0,0,230.6,49.53ZM40,56h0Zm106.18,74.58A8,8,0,0,0,144,136v58.66L112,216V136a8,8,0,0,0-2.16-5.47L40,56H216Z",
    book: "M208,24H72A32,32,0,0,0,40,56V224a8,8,0,0,0,8,8H192a8,8,0,0,0,0-16H56a16,16,0,0,1,16-16H208a8,8,0,0,0,8-8V32A8,8,0,0,0,208,24Zm-8,160H72a31.82,31.82,0,0,0-16,4.29V56A16,16,0,0,1,72,40H200Z",
    clockCounterClockwise: "M136,80v43.47l36.12,21.67a8,8,0,0,1-8.24,13.72l-40-24A8,8,0,0,1,120,128V80a8,8,0,0,1,16,0Zm-8-48A95.44,95.44,0,0,0,60.08,60.15C52.81,67.51,46.35,74.59,40,82V64a8,8,0,0,0-16,0v40a8,8,0,0,0,8,8H72a8,8,0,0,0,0-16H49c7.15-8.42,14.27-16.35,22.39-24.57a80,80,0,1,1,1.66,114.75,8,8,0,1,0-11,11.64A96,96,0,1,0,128,32Z",
    bookmarks: "M192,24H96A16,16,0,0,0,80,40V56H64A16,16,0,0,0,48,72V224a8,8,0,0,0,12.65,6.51L112,193.83l51.36,36.68A8,8,0,0,0,176,224V184.69l19.35,13.82A8,8,0,0,0,208,192V40A16,16,0,0,0,192,24ZM160,208.46l-43.36-31a8,8,0,0,0-9.3,0L64,208.45V72h96Zm32-32L176,165V72a16,16,0,0,0-16-16H96V40h96Z",
    bookmarkSimple: "M184,32H72A16,16,0,0,0,56,48V224a8,8,0,0,0,12.24,6.78L128,193.43l59.77,37.35A8,8,0,0,0,200,224V48A16,16,0,0,0,184,32Zm0,177.57-51.77-32.35a8,8,0,0,0-8.48,0L72,209.57V48H184Z",
    bookmarkSimpleFill: "M184,32H72A16,16,0,0,0,56,48V224a8,8,0,0,0,12.24,6.78L128,193.43l59.77,37.35A8,8,0,0,0,200,224V48A16,16,0,0,0,184,32Z",
    folder: "M216,72H131.31L104,44.69A15.86,15.86,0,0,0,92.69,40H40A16,16,0,0,0,24,56V200.62A15.4,15.4,0,0,0,39.38,216H216.89A15.13,15.13,0,0,0,232,200.89V88A16,16,0,0,0,216,72ZM40,56H92.69l16,16H40ZM216,200H40V88H216Z",
    folderOpen: "M245,110.64A16,16,0,0,0,232,104H216V88a16,16,0,0,0-16-16H130.67L102.94,51.2a16.14,16.14,0,0,0-9.6-3.2H40A16,16,0,0,0,24,64V208h0a8,8,0,0,0,8,8H211.1a8,8,0,0,0,7.59-5.47l28.49-85.47A16.05,16.05,0,0,0,245,110.64ZM93.34,64,123.2,86.4A8,8,0,0,0,128,88h72v16H69.77a16,16,0,0,0-15.18,10.94L40,158.7V64Zm112,136H43.1l26.67-80H232Z",
    folderPlus: "M216,72H131.31L104,44.69A15.86,15.86,0,0,0,92.69,40H40A16,16,0,0,0,24,56V200.62A15.4,15.4,0,0,0,39.38,216H216.89A15.13,15.13,0,0,0,232,200.89V88A16,16,0,0,0,216,72ZM92.69,56l16,16H40V56ZM216,200H40V88H216Zm-88-88a8,8,0,0,1,8,8v16h16a8,8,0,0,1,0,16H136v16a8,8,0,0,1-16,0V152H104a8,8,0,0,1,0-16h16V120A8,8,0,0,1,128,112Z",
    bookOpenText: "M232,48H160a40,40,0,0,0-32,16A40,40,0,0,0,96,48H24a8,8,0,0,0-8,8V200a8,8,0,0,0,8,8H96a24,24,0,0,1,24,24,8,8,0,0,0,16,0,24,24,0,0,1,24-24h72a8,8,0,0,0,8-8V56A8,8,0,0,0,232,48ZM96,192H32V64H96a24,24,0,0,1,24,24V200A39.81,39.81,0,0,0,96,192Zm128,0H160a39.81,39.81,0,0,0-24,8V88a24,24,0,0,1,24-24h64ZM160,88h40a8,8,0,0,1,0,16H160a8,8,0,0,1,0-16Zm48,40a8,8,0,0,1-8,8H160a8,8,0,0,1,0-16h40A8,8,0,0,1,208,128Zm0,32a8,8,0,0,1-8,8H160a8,8,0,0,1,0-16h40A8,8,0,0,1,208,160Z",
    list: "M224,128a8,8,0,0,1-8,8H40a8,8,0,0,1,0-16H216A8,8,0,0,1,224,128ZM40,72H216a8,8,0,0,0,0-16H40a8,8,0,0,0,0,16ZM216,184H40a8,8,0,0,0,0,16H216a8,8,0,0,0,0-16Z",
    dotsThree: "M140,128a12,12,0,1,1-12-12A12,12,0,0,1,140,128Zm56-12a12,12,0,1,0,12,12A12,12,0,0,0,196,116ZM60,116a12,12,0,1,0,12,12A12,12,0,0,0,60,116Z",
    // The handles of the panels, the sheets and the verse-select bar: Bold, so the six dots weigh what the hand-drawn ones did
    // and still read as something to drag (Regular's dots are 1.9px across at 1.25rem, ADR-108 §2).
    dotsSixVerticalBold: "M108,60A16,16,0,1,1,92,44,16,16,0,0,1,108,60Zm56,16a16,16,0,1,0-16-16A16,16,0,0,0,164,76ZM92,112a16,16,0,1,0,16,16A16,16,0,0,0,92,112Zm72,0a16,16,0,1,0,16,16A16,16,0,0,0,164,112ZM92,180a16,16,0,1,0,16,16A16,16,0,0,0,92,180Zm72,0a16,16,0,1,0,16,16A16,16,0,0,0,164,180Z",
    check: "M229.66,77.66l-128,128a8,8,0,0,1-11.32,0l-56-56a8,8,0,0,1,11.32-11.32L96,188.69,218.34,66.34a8,8,0,0,1,11.32,11.32Z",
    checkBold: "M232.49,80.49l-128,128a12,12,0,0,1-17,0l-56-56a12,12,0,1,1,17-17L96,183,215.51,63.51a12,12,0,0,1,17,17Z",
    checkCircle: "M173.66,98.34a8,8,0,0,1,0,11.32l-56,56a8,8,0,0,1-11.32,0l-24-24a8,8,0,0,1,11.32-11.32L112,148.69l50.34-50.35A8,8,0,0,1,173.66,98.34ZM232,128A104,104,0,1,1,128,24,104.11,104.11,0,0,1,232,128Zm-16,0a88,88,0,1,0-88,88A88.1,88.1,0,0,0,216,128Z",
    listChecks: "M224,128a8,8,0,0,1-8,8H128a8,8,0,0,1,0-16h88A8,8,0,0,1,224,128ZM128,72h88a8,8,0,0,0,0-16H128a8,8,0,0,0,0,16Zm88,112H128a8,8,0,0,0,0,16h88a8,8,0,0,0,0-16ZM82.34,42.34,56,68.69,45.66,58.34A8,8,0,0,0,34.34,69.66l16,16a8,8,0,0,0,11.32,0l32-32A8,8,0,0,0,82.34,42.34Zm0,64L56,132.69,45.66,122.34a8,8,0,0,0-11.32,11.32l16,16a8,8,0,0,0,11.32,0l32-32a8,8,0,0,0-11.32-11.32Zm0,64L56,196.69,45.66,186.34a8,8,0,0,0-11.32,11.32l16,16a8,8,0,0,0,11.32,0l32-32a8,8,0,0,0-11.32-11.32Z",
    uploadSimple: "M224,144v64a8,8,0,0,1-8,8H40a8,8,0,0,1-8-8V144a8,8,0,0,1,16,0v56H208V144a8,8,0,0,1,16,0ZM93.66,77.66,120,51.31V144a8,8,0,0,0,16,0V51.31l26.34,26.35a8,8,0,0,0,11.32-11.32l-40-40a8,8,0,0,0-11.32,0l-40,40A8,8,0,0,0,93.66,77.66Z",
    downloadSimple: "M224,144v64a8,8,0,0,1-8,8H40a8,8,0,0,1-8-8V144a8,8,0,0,1,16,0v56H208V144a8,8,0,0,1,16,0Zm-101.66,5.66a8,8,0,0,0,11.32,0l40-40a8,8,0,0,0-11.32-11.32L136,124.69V32a8,8,0,0,0-16,0v92.69L93.66,98.34a8,8,0,0,0-11.32,11.32Z",
    share: "M229.66,109.66l-48,48a8,8,0,0,1-11.32-11.32L204.69,112H165a88,88,0,0,0-85.23,66,8,8,0,0,1-15.5-4A103.94,103.94,0,0,1,165,96h39.71L170.34,61.66a8,8,0,0,1,11.32-11.32l48,48A8,8,0,0,1,229.66,109.66ZM192,208H40V88a8,8,0,0,0-16,0V216a8,8,0,0,0,8,8H192a8,8,0,0,0,0-16Z",
    trash: "M216,48H176V40a24,24,0,0,0-24-24H104A24,24,0,0,0,80,40v8H40a8,8,0,0,0,0,16h8V208a16,16,0,0,0,16,16H192a16,16,0,0,0,16-16V64h8a8,8,0,0,0,0-16ZM96,40a8,8,0,0,1,8-8h48a8,8,0,0,1,8,8v8H96Zm96,168H64V64H192ZM112,104v64a8,8,0,0,1-16,0V104a8,8,0,0,1,16,0Zm48,0v64a8,8,0,0,1-16,0V104a8,8,0,0,1,16,0Z",
    x: "M205.66,194.34a8,8,0,0,1-11.32,11.32L128,139.31,61.66,205.66a8,8,0,0,1-11.32-11.32L116.69,128,50.34,61.66A8,8,0,0,1,61.66,50.34L128,116.69l66.34-66.35a8,8,0,0,1,11.32,11.32L139.31,128Z",
    copy: "M216,32H88a8,8,0,0,0-8,8V80H40a8,8,0,0,0-8,8V216a8,8,0,0,0,8,8H168a8,8,0,0,0,8-8V176h40a8,8,0,0,0,8-8V40A8,8,0,0,0,216,32ZM160,208H48V96H160Zm48-48H176V88a8,8,0,0,0-8-8H96V48H208Z",
    notePencil: "M229.66,58.34l-32-32a8,8,0,0,0-11.32,0l-96,96A8,8,0,0,0,88,128v32a8,8,0,0,0,8,8h32a8,8,0,0,0,5.66-2.34l96-96A8,8,0,0,0,229.66,58.34ZM124.69,152H104V131.31l64-64L188.69,88ZM200,76.69,179.31,56,192,43.31,212.69,64ZM224,128v80a16,16,0,0,1-16,16H48a16,16,0,0,1-16-16V48A16,16,0,0,1,48,32h80a8,8,0,0,1,0,16H48V208H208V128a8,8,0,0,1,16,0Z",
    user: "M230.92,212c-15.23-26.33-38.7-45.21-66.09-54.16a72,72,0,1,0-73.66,0C63.78,166.78,40.31,185.66,25.08,212a8,8,0,1,0,13.85,8c18.84-32.56,52.14-52,89.07-52s70.23,19.44,89.07,52a8,8,0,1,0,13.85-8ZM72,96a56,56,0,1,1,56,56A56.06,56.06,0,0,1,72,96Z",
    chartBar: "M224,200h-8V40a8,8,0,0,0-8-8H152a8,8,0,0,0-8,8V80H96a8,8,0,0,0-8,8v40H48a8,8,0,0,0-8,8v64H32a8,8,0,0,0,0,16H224a8,8,0,0,0,0-16ZM160,48h40V200H160ZM104,96h40V200H104ZM56,144H88v56H56Z",
    gear: "M128,80a48,48,0,1,0,48,48A48.05,48.05,0,0,0,128,80Zm0,80a32,32,0,1,1,32-32A32,32,0,0,1,128,160Zm88-29.84q.06-2.16,0-4.32l14.92-18.64a8,8,0,0,0,1.48-7.06,107.21,107.21,0,0,0-10.88-26.25,8,8,0,0,0-6-3.93l-23.72-2.64q-1.48-1.56-3-3L186,40.54a8,8,0,0,0-3.94-6,107.71,107.71,0,0,0-26.25-10.87,8,8,0,0,0-7.06,1.49L130.16,40Q128,40,125.84,40L107.2,25.11a8,8,0,0,0-7.06-1.48A107.6,107.6,0,0,0,73.89,34.51a8,8,0,0,0-3.93,6L67.32,64.27q-1.56,1.49-3,3L40.54,70a8,8,0,0,0-6,3.94,107.71,107.71,0,0,0-10.87,26.25,8,8,0,0,0,1.49,7.06L40,125.84Q40,128,40,130.16L25.11,148.8a8,8,0,0,0-1.48,7.06,107.21,107.21,0,0,0,10.88,26.25,8,8,0,0,0,6,3.93l23.72,2.64q1.49,1.56,3,3L70,215.46a8,8,0,0,0,3.94,6,107.71,107.71,0,0,0,26.25,10.87,8,8,0,0,0,7.06-1.49L125.84,216q2.16.06,4.32,0l18.64,14.92a8,8,0,0,0,7.06,1.48,107.21,107.21,0,0,0,26.25-10.88,8,8,0,0,0,3.93-6l2.64-23.72q1.56-1.48,3-3L215.46,186a8,8,0,0,0,6-3.94,107.71,107.71,0,0,0,10.87-26.25,8,8,0,0,0-1.49-7.06Zm-16.1-6.5a73.93,73.93,0,0,1,0,8.68,8,8,0,0,0,1.74,5.48l14.19,17.73a91.57,91.57,0,0,1-6.23,15L187,173.11a8,8,0,0,0-5.1,2.64,74.11,74.11,0,0,1-6.14,6.14,8,8,0,0,0-2.64,5.1l-2.51,22.58a91.32,91.32,0,0,1-15,6.23l-17.74-14.19a8,8,0,0,0-5-1.75h-.48a73.93,73.93,0,0,1-8.68,0,8,8,0,0,0-5.48,1.74L100.45,215.8a91.57,91.57,0,0,1-15-6.23L82.89,187a8,8,0,0,0-2.64-5.1,74.11,74.11,0,0,1-6.14-6.14,8,8,0,0,0-5.1-2.64L46.43,170.6a91.32,91.32,0,0,1-6.23-15l14.19-17.74a8,8,0,0,0,1.74-5.48,73.93,73.93,0,0,1,0-8.68,8,8,0,0,0-1.74-5.48L40.2,100.45a91.57,91.57,0,0,1,6.23-15L69,82.89a8,8,0,0,0,5.1-2.64,74.11,74.11,0,0,1,6.14-6.14A8,8,0,0,0,82.89,69L85.4,46.43a91.32,91.32,0,0,1,15-6.23l17.74,14.19a8,8,0,0,0,5.48,1.74,73.93,73.93,0,0,1,8.68,0,8,8,0,0,0,5.48-1.74L155.55,40.2a91.57,91.57,0,0,1,15,6.23L173.11,69a8,8,0,0,0,2.64,5.1,74.11,74.11,0,0,1,6.14,6.14,8,8,0,0,0,5.1,2.64l22.58,2.51a91.32,91.32,0,0,1,6.23,15l-14.19,17.74A8,8,0,0,0,199.87,123.66Z",
    pencilSimple: "M227.31,73.37,182.63,28.68a16,16,0,0,0-22.63,0L36.69,152A15.86,15.86,0,0,0,32,163.31V208a16,16,0,0,0,16,16H92.69A15.86,15.86,0,0,0,104,219.31L227.31,96a16,16,0,0,0,0-22.63ZM92.69,208H48V163.31l88-88L180.69,120ZM192,108.68,147.31,64l24-24L216,84.68Z",
    camera: "M208,56H180.28L166.65,35.56A8,8,0,0,0,160,32H96a8,8,0,0,0-6.65,3.56L75.71,56H48A24,24,0,0,0,24,80V192a24,24,0,0,0,24,24H208a24,24,0,0,0,24-24V80A24,24,0,0,0,208,56Zm8,136a8,8,0,0,1-8,8H48a8,8,0,0,1-8-8V80a8,8,0,0,1,8-8H80a8,8,0,0,0,6.66-3.56L100.28,48h55.43l13.63,20.44A8,8,0,0,0,176,72h32a8,8,0,0,1,8,8ZM128,88a44,44,0,1,0,44,44A44.05,44.05,0,0,0,128,88Zm0,72a28,28,0,1,1,28-28A28,28,0,0,1,128,160Z",
    image: "M216,40H40A16,16,0,0,0,24,56V200a16,16,0,0,0,16,16H216a16,16,0,0,0,16-16V56A16,16,0,0,0,216,40Zm0,16V158.75l-26.07-26.06a16,16,0,0,0-22.63,0l-20,20-44-44a16,16,0,0,0-22.62,0L40,149.37V56ZM40,172l52-52,80,80H40Zm176,28H194.63l-36-36,20-20L216,181.38V200ZM144,100a12,12,0,1,1,12,12A12,12,0,0,1,144,100Z",
    info: "M128,24A104,104,0,1,0,232,128,104.11,104.11,0,0,0,128,24Zm0,192a88,88,0,1,1,88-88A88.1,88.1,0,0,1,128,216Zm16-40a8,8,0,0,1-8,8,16,16,0,0,1-16-16V128a8,8,0,0,1,0-16,16,16,0,0,1,16,16v40A8,8,0,0,1,144,176ZM112,84a12,12,0,1,1,12,12A12,12,0,0,1,112,84Z",
    // 가까운 교회 찾기(ADR-111 §8): 홈 히어로의 단추와 교회 화면의 주소 줄, 「지금 위치에서 가까운 순」(핀), 전화, 홈페이지(지구), 「지도 보기」(지도).
    mapPin: "M128,64a40,40,0,1,0,40,40A40,40,0,0,0,128,64Zm0,64a24,24,0,1,1,24-24A24,24,0,0,1,128,128Zm0-112a88.1,88.1,0,0,0-88,88c0,31.4,14.51,64.68,42,96.25a254.19,254.19,0,0,0,41.45,38.3,8,8,0,0,0,9.18,0A254.19,254.19,0,0,0,174,200.25c27.45-31.57,42-64.85,42-96.25A88.1,88.1,0,0,0,128,16Zm0,206c-16.53-13-72-60.75-72-118a72,72,0,0,1,144,0C200,161.23,144.53,209,128,222Z",
    phone: "M222.37,158.46l-47.11-21.11-.13-.06a16,16,0,0,0-15.17,1.4,8.12,8.12,0,0,0-.75.56L134.87,160c-15.42-7.49-31.34-23.29-38.83-38.51l20.78-24.71c.2-.25.39-.5.57-.77a16,16,0,0,0,1.32-15.06l0-.12L97.54,33.64a16,16,0,0,0-16.62-9.52A56.26,56.26,0,0,0,32,80c0,79.4,64.6,144,144,144a56.26,56.26,0,0,0,55.88-48.92A16,16,0,0,0,222.37,158.46ZM176,208A128.14,128.14,0,0,1,48,80,40.2,40.2,0,0,1,82.87,40a.61.61,0,0,0,0,.12l21,47L83.2,111.86a6.13,6.13,0,0,0-.57.77,16,16,0,0,0-1,15.7c9.06,18.53,27.73,37.06,46.46,46.11a16,16,0,0,0,15.75-1.14,8.44,8.44,0,0,0,.74-.56L168.89,152l47,21.05h0s.08,0,.11,0A40.21,40.21,0,0,1,176,208Z",
    globe: "M128,24h0A104,104,0,1,0,232,128,104.12,104.12,0,0,0,128,24Zm88,104a87.61,87.61,0,0,1-3.33,24H174.16a157.44,157.44,0,0,0,0-48h38.51A87.61,87.61,0,0,1,216,128ZM102,168H154a115.11,115.11,0,0,1-26,45A115.27,115.27,0,0,1,102,168Zm-3.9-16a140.84,140.84,0,0,1,0-48h59.88a140.84,140.84,0,0,1,0,48ZM40,128a87.61,87.61,0,0,1,3.33-24H81.84a157.44,157.44,0,0,0,0,48H43.33A87.61,87.61,0,0,1,40,128ZM154,88H102a115.11,115.11,0,0,1,26-45A115.27,115.27,0,0,1,154,88Zm52.33,0H170.71a135.28,135.28,0,0,0-22.3-45.6A88.29,88.29,0,0,1,206.37,88ZM107.59,42.4A135.28,135.28,0,0,0,85.29,88H49.63A88.29,88.29,0,0,1,107.59,42.4ZM49.63,168H85.29a135.28,135.28,0,0,0,22.3,45.6A88.29,88.29,0,0,1,49.63,168Zm98.78,45.6a135.28,135.28,0,0,0,22.3-45.6h35.66A88.29,88.29,0,0,1,148.41,213.6Z",
    mapTrifold: "M228.92,49.69a8,8,0,0,0-6.86-1.45L160.93,63.52,99.58,32.84a8,8,0,0,0-5.52-.6l-64,16A8,8,0,0,0,24,56V200a8,8,0,0,0,9.94,7.76l61.13-15.28,61.35,30.68A8.15,8.15,0,0,0,160,224a8,8,0,0,0,1.94-.24l64-16A8,8,0,0,0,232,200V56A8,8,0,0,0,228.92,49.69ZM104,52.94l48,24V203.06l-48-24ZM40,62.25l48-12v127.5l-48,12Zm176,131.5-48,12V78.25l48-12Z",
    arrowClockwise: "M240,56v48a8,8,0,0,1-8,8H184a8,8,0,0,1,0-16H211.4L184.81,71.64l-.25-.24a80,80,0,1,0-1.67,114.78,8,8,0,0,1,11,11.63A95.44,95.44,0,0,1,128,224h-1.32A96,96,0,1,1,195.75,60L224,85.8V56a8,8,0,1,1,16,0Z",
  });

  /**
   * Which glyph each page-title control draws (a role → an `ICON_PATHS` entry), so every control with the same role
   * passes the same entry to `headerIcon`.
   */
  const HEADER_ICON_PATHS = Object.freeze({
    // Up a level / back (lectionary → its calendar month, the cite sheet's back button, the phone's settings and profile editor)
    back: ICON_PATHS.caretLeft,
    // House — the way home
    home: ICON_PATHS.house,
    // A calendar with dots — the calendar's month view (the head's view switch shows where it goes, ADR-038 §2). The
    // user chose it over the earlier nine cells (2026-12-27): the dots set it apart from the tab bar's blank calendar.
    viewMonth: ICON_PATHS.calendarDots,
    // Bulleted lines — the calendar's list view. The bullets keep it from reading as a menu (three plain lines).
    viewList: ICON_PATHS.listBullets,
    // ‹ › of the small layout's date bar, the chapter title's steps and the date picker. The picker's own steps take the
    // bar's place while the drop-down calendar is open (ADR-062 §3), so both draw the same carets.
    stepPrev: ICON_PATHS.caretLeft,
    stepNext: ICON_PATHS.caretRight,
    // The player sheet's previous and next chapter: a bar and a triangle pointing past it (설계 continuous-audio §4).
    chapterPrev: ICON_PATHS.skipBackFill,
    chapterNext: ICON_PATHS.skipForwardFill,
    // A stopwatch — the player's timer tile (the sheet, and the pill of the large layout's floating player). The user
    // chose it over the earlier crescent moon (2026-12-27).
    timer: ICON_PATHS.timer,
    // Headphones — the large layout's title row button that shows and hides the player (ADR-100 §2).
    headphones: ICON_PATHS.headphones,
  });

  /**
   * One icon (`ICON_PATHS`) as an inline SVG: the 256-unit viewBox, filled with `currentColor`, hidden from assistive
   * technology (the control it sits in carries the name). No width / height: CSS sizes it in rem (DESIGN.md §3), so it
   * scales with the font size.
   * @param {string} d  the icon's path data (an `ICON_PATHS` entry)
   * @param {string} [className]
   * @returns {SVGSVGElement}
   */
  function icon(d, className) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = /** @type {SVGSVGElement} */ (document.createElementNS(ns, "svg"));
    svg.setAttribute("viewBox", "0 0 256 256");
    svg.setAttribute("fill", "currentColor");
    svg.setAttribute("aria-hidden", "true");
    if (className) svg.setAttribute("class", className);
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    svg.appendChild(path);
    return svg;
  }

  /**
   * The glyph of a page-title icon control (home → book list, up a level → the calendar month, the cite sheet's back
   * button): `icon` with the `title-back-icon` class, whose rem rule in style.css sizes it. The caller owns the element
   * (a `<button>` or an `<a>`) and what it does.
   * @param {string} d  the icon's path data (a `HEADER_ICON_PATHS` entry)
   * @returns {SVGSVGElement}
   */
  function headerIcon(d) {
    return icon(d, "title-back-icon");
  }

  /**
   * A click the browser should handle itself — modifier keys or a non-primary
   * button mean "open in a new tab / window", so nothing should happen in this
   * page. The global <a> interceptor (routing.js) bails on exactly this; any
   * other click handler on a link (tab bar entries, a view remembering which
   * control was pressed) must bail on the same condition, or it acts on a
   * navigation that never happens here (PR #348 review).
   * @param {Event} e  a click — typed as Event so listeners on a plain Element can pass theirs as is
   * @returns {boolean}
   */
  function isModifiedClick(e) {
    const m = /** @type {MouseEvent} */ (e);
    return m.ctrlKey || m.metaKey || m.shiftKey || m.altKey || m.button !== 0;
  }

  /**
   * Scroll the page to `y` at once. The root's `scroll-behavior: smooth`
   * (style.css) is for gestures and in-page jumps, not for putting a redrawn
   * screen back where it was. `behavior: "instant"` overrides it — every engine
   * that takes scroll options has the value (views.js renderChapter's resume
   * scroll uses it too). An inline `scroll-behavior: auto` around a two-argument
   * scrollTo is not equivalent: Chromium skips the style update for a scroll to
   * (0, 0), so that one still animated.
   * @param {number} y
   */
  function scrollToInstantly(y) {
    if (Math.abs(window.scrollY - y) < 1) return;
    window.scrollTo({ top: y, behavior: "instant" });
  }

  // Whether the browser holds the visible content still when something above it changes size (CSS scroll
  // anchoring — Chrome · Edge · Firefox, Safari 27+). restoreFocusSpot and the calendar list depend on it.
  const SCROLL_ANCHORING = typeof CSS !== "undefined" && typeof CSS.supports === "function"
    && CSS.supports("overflow-anchor", "auto");

  // ── Small or large layout (ADR-050 §2) ──
  // The large layout (top bar, side panels) shows when the app's own area is at least 700px wide AND 600px tall;
  // every other size is the small layout (bottom tab bar, bottom sheets). Neither the kind of device nor the mouse is
  // looked at: an iPad's Safari reports itself as a Mac, and a window shared with another app has its own size. CSS
  // writes the same condition, `@media (min-width: 700px) and (min-height: 600px)` for the large layout and
  // `@media not all and (min-width: 700px) and (min-height: 600px)` for the small one, so exactly one of the two holds
  // at every size (helpers.test.js checks that the stylesheet writes no other layout condition).
  const LARGE_LAYOUT_QUERY = "(min-width: 700px) and (min-height: 600px)";

  /** @returns {boolean} whether the large layout (top bar, side panels) is showing right now */
  function isLargeLayout() {
    return typeof window.matchMedia === "function" && window.matchMedia(LARGE_LAYOUT_QUERY).matches;
  }

  /** @returns {boolean} whether the small layout (tab bar, bottom sheets) is showing right now — the exact complement */
  function isSmallLayout() {
    return !isLargeLayout();
  }

  // Two columns (ADR-097 §4): inside the large layout, a window at least 1180px wide (an 11-inch iPad held sideways) lays
  // the screen out in what is left beside an open right panel instead of covering it. Asked only together with
  // isLargeLayout: the query alone also holds for a short, wide window that shows the small layout.
  const TWO_COLUMN_QUERY = "(min-width: 1180px)";

  /** @returns {boolean} whether an open right panel stands beside the screen as a second column right now */
  function isTwoColumn() {
    return isLargeLayout() && window.matchMedia(TWO_COLUMN_QUERY).matches;
  }

  // A window placed beside what it explains (the note tooltip, citations.js; the month table's preview, calendar.js) stays out
  // of an open side panel that leaves the screen usable (ADR-104, #1143, #1153). Under two columns (700-1179px) a floating
  // panel or the bookmark popover stands over the screen, whose box is then the window's width (ADR-097 §5). A covering one
  // blocks the screen, so nothing there can be hovered or pressed.
  // The PC's docked player stands in a panel's column too (ADR-100 §6), on the left or the right (#1158).
  const OPEN_SIDE_PANELS = ":is([data-side-mode='dock'], [data-side-mode='float'], [data-side-mode='popover'], #audio-sheet[data-place='dock']):not([hidden])";

  /**
   * Narrow the span [left, right] across the window to what the open side panels leave around `x`, each kept `gap` away:
   * a panel whose left edge is at or right of `x` ends the span, one whose right edge is at or left of `x` starts it.
   * A panel across `x` (it covers the thing explained) and one with no width are left out.
   * @param {number} x  the middle of the thing explained, in px from the window's left
   * @param {number} left @param {number} right  the span before the panels
   * @param {number} gap
   * @param {ReadonlyArray<{ left: number, right: number, width: number }>} [panels]  defaults to the open panels' boxes now
   * @returns {{ left: number, right: number }}
   */
  function roomBesidePanels(x, left, right, gap, panels) {
    const boxes = panels ?? Array.from(document.querySelectorAll(OPEN_SIDE_PANELS), (p) => p.getBoundingClientRect());
    for (const r of boxes) {
      if (!r.width) continue;
      if (r.left >= x) right = Math.min(right, r.left - gap);
      else if (r.right <= x) left = Math.max(left, r.right + gap);
    }
    return { left, right };
  }

  // Touch input (ADR-050 §3): the primary pointer is a finger and cannot hover. What is made for fingers follows this
  // as well as the layout, so an iPad keeps it in the large layout (the bookmark swipe: small layout OR touch).
  const TOUCH_INPUT_QUERY = "(hover: none) and (pointer: coarse)";

  /** @returns {boolean} whether the primary input is touch right now */
  function isTouchInput() {
    return typeof window.matchMedia === "function" && window.matchMedia(TOUCH_INPUT_QUERY).matches;
  }

  /**
   * For a handle that both drags and presses (the floating player bar's, the citations' floating panel): a drag let go is
   * followed by a click, which is not a press. A touch sends that click a task or more after the pointerup (iOS
   * synthesizes it once its tap recognizer has the tap), so a flag cleared on a 0ms timer misses it: the click a short
   * drag leaves within `ms` of its end is told apart instead (#1169, #1191). `down()` on each pointerdown forgets an old
   * drag, `dragged()` when a drag ends, `afterDrag()` in the click handler.
   * @param {number} [ms]
   */
  function dragClickGuard(ms = 400) {
    let endedAt = -Infinity;
    return {
      down() { endedAt = -Infinity; },
      dragged() { endedAt = Date.now(); },
      afterDrag() { return Date.now() - endedAt < ms; },
    };
  }

  /**
   * The large layout's floating right panel built in script (ADR-097 §3): a head with the title and 「닫기」, and the body
   * that scrolls under it. The settings and the profile editor use it; the sheets in index.html carry their own head.
   * Hidden; the caller adds it to the page and opens it with an overlay whose `sidePanel` sets its mode and role.
   * @param {{ className: string, title: string, id: string, onClose: () => void }} o
   * @returns {{ panel: HTMLElement, head: HTMLElement, body: HTMLElement, close: HTMLButtonElement }}
   */
  function buildSidePanel({ className, title, id, onClose }) {
    const titleId = `${id}-title`;
    const close = /** @type {HTMLButtonElement} */ (el("button", { type: "button", className: "sheet-close side-panel-close" }, "닫기"));
    close.addEventListener("click", onClose);
    const head = el("div", { className: "side-panel-head" }, el("h2", { id: titleId, className: "side-panel-title" }, title), close);
    const body = el("div", { className: "side-panel-body" });
    const panel = el("div", { id, className: `${className} side-panel`, role: "dialog", "aria-labelledby": titleId, tabindex: "-1" }, head, body);
    panel.hidden = true;
    return { panel, head, body, close };
  }

  // What a bottom sheet over the current screen blocks (inert) while it is open: the top bar, the screen, the tab dock
  // and the docked bars. The book-filter sheet (search.js) and the calendar date picker (calendar.js) share it, so a
  // new fixed bar only needs adding here.
  const SHEET_INERT_SELECTORS = "#sticky-group, main#app, #app-header, #audio-bar, #launch-screen, #tab-dock, #verse-select-bar";

  // The date picker (ADR-038 §2 「날짜 고르기」) opens from a title button in the top bar: the calendar's month and the lectionary's date.
  // The button and the picker's links share one focus key, so after a pick the router gives focus back to the new screen's title button
  // (restoreFocusSpot). Both views build the button here, so its classes (no chevron, touch-safe hover) and ARIA stay the same.
  const DATE_PICKER_FOCUS_KEY = "date-picker-title";

  /**
   * The title button that opens the date picker. `label` is its accessible name (「2027년 5월, 날짜 고르기」); the calendar sets it later
   * when the month changes (calendar.js `setPickerTrigger`).
   * @param {Node} content @param {string} [label]
   * @returns {HTMLButtonElement}
   */
  function datePickerTrigger(content, label) {
    const button = /** @type {HTMLButtonElement} */ (el("button", {
      type: "button", className: "title-picker-btn cal-title-btn cal-picker-trigger", "aria-haspopup": "dialog", "aria-expanded": "false",
      "data-focus-key": DATE_PICKER_FOCUS_KEY,
    }, content));
    if (label) button.setAttribute("aria-label", label);
    return button;
  }

  /**
   * The small layout's calendar button at the right end of the top bar (ADR-058 §3): it drops the month calendar down from under the
   * bar. It stands where the large layout has the view link, so it takes that link's look, and it shares the title button's focus key.
   * @param {string} label  its accessible name (「2026년 11월, 날짜 고르기」)
   * @returns {HTMLButtonElement}
   */
  function calendarDropTrigger(label) {
    return /** @type {HTMLButtonElement} */ (el("button", {
      type: "button", className: "title-view-btn cal-picker-trigger", "aria-haspopup": "dialog", "aria-expanded": "false",
      "aria-label": label, "data-focus-key": DATE_PICKER_FOCUS_KEY,
    }, headerIcon(HEADER_ICON_PATHS.viewMonth)));
  }

  /**
   * Where the pressed control of a same-view redraw sat (WCAG 2.4.3). A link
   * tagged `data-focus-key` redraws the view it belongs to — the router measures
   * it right before routing and, once the new screen committed, puts focus back
   * on its twin with `restoreFocusSpot` (routing.js). `data-focus-fallback` names
   * the control that takes over when the new screen has no twin (the date step
   * at the end of the computable range → 「오늘」, the search page link on the
   * last page → the other one). `root` is the container a redraw replaces
   * (#app): the offset within it serves the browsers without scroll anchoring.
   * A control outside it (the division tabs in the sticky header) has none.
   * @param {Element} a  the pressed link
   * @param {Event} e  its click
   * @param {Element | null} root
   * @returns {FocusSpot | null}  null for a link without `data-focus-key`
   */
  function focusSpotOf(a, e, root) {
    if (!(a instanceof HTMLElement) || !a.dataset.focusKey) return null;
    const top = a.getBoundingClientRect().top;
    return {
      key: a.dataset.focusKey,
      fallback: a.dataset.focusFallback || null,
      y: window.scrollY,
      top,
      offset: root && root.contains(a) ? top - root.getBoundingClientRect().top : null,
      // A pointer press (mouse, tap — `detail` counts the clicks) vs. Enter on the link (a synthetic click, detail 0;
      // settings-ui.js tells the two apart the same way).
      pointer: /** @type {MouseEvent} */ (e).detail > 0,
    };
  }

  /**
   * Put focus back on the twin of the pressed control (`focusSpotOf`) once the
   * new screen committed, at the same place on screen. Acts only when focus was
   * really lost — the pressed link left with the old screen, so focus fell back
   * to <body>; anywhere else means the reader moved on while a slow redraw was
   * loading (the header search, a popover, the tab bar), or the view placed
   * focus itself, and focus and scroll stay where they are.
   * @param {FocusSpot | null} spot
   * @param {Element | null} root  the container the redraw replaced (#app)
   * @returns {HTMLElement | null}  the control that took focus, or null
   */
  function restoreFocusSpot(spot, root) {
    if (!spot) return null;
    const active = document.activeElement;
    if (active && active !== document.body && active !== document.documentElement) return null;
    // Compare dataset values rather than build a selector — keys are data (an observance id such as
    // `grid:lent-2-weekday-tue`), and a value comparison needs no escaping (a quoted selector would break
    // on a `"` or `\` in a key; colons and Hangul are fine either way).
    // Only rendered elements: a hidden overlay can carry the same key (the date picker's links share the title
    // button's key), and focus() on an element with no boxes does nothing — focus would stay on body.
    // A `hidden` one fading out on the large layout still has boxes for a moment (ADR-097 §11).
    const tagged = Array.from(document.querySelectorAll("[data-focus-key]")).filter((n) => n.getClientRects().length > 0 && !n.closest("[hidden]"));
    const find = (/** @type {string} */ key) =>
      tagged.find((n) => n instanceof HTMLElement && n.dataset.focusKey === key) || null;
    const target = find(spot.key) || (spot.fallback ? find(spot.fallback) : null);
    if (!(target instanceof HTMLElement)) return null;
    // Keep the control where it was on screen. A redraw that had to fetch
    // first painted the skeleton, which clamped the scroll to the top —
    // without this the pressed control jumps, and one far down (a segment
    // below the fold on a phone) comes back off-screen (2.4.7). With scroll
    // anchoring the browser holds the content still while the page above the
    // control changes height, so the control goes to its click-time viewport
    // top in today's layout; without it (Safari before 27) the control goes
    // back to its offset within the root. A control outside the root (sticky
    // — the division tabs, the lectionary's date steps in the title row)
    // keeps its place by itself, so the scroll is left to the view. A press at
    // the very top of the page stays at the top: when the redraw adds a line
    // above the control (the lectionary's note under the title), scrolling to
    // hold the control would push the title up under the header. A control
    // pushed out of view comes back further down.
    const r0 = target.getBoundingClientRect();
    const inRoot = !!root && root.contains(target) && spot.y > 0;
    if (inRoot && SCROLL_ANCHORING) {
      scrollToInstantly(window.scrollY + r0.top - spot.top);
    } else if (inRoot && spot.offset !== null && root) {
      scrollToInstantly(spot.y + (r0.top - root.getBoundingClientRect().top) - spot.offset);
    }
    // Focus goes back after every press — keyboard and VoiceOver users follow it — but a pointer press must not
    // leave a ring: WebKit (iOS) focuses nothing on a tap, so a script focus afterwards counts as focus-visible and
    // draws the accent outline (the book-list cards hit the same, 43db624). `focusVisible: false` (Safari 18.4+ ·
    // Chrome 145+ · Firefox 104+; older engines ignore the option) keeps the focus without the ring.
    target.focus(spot.pointer ? { preventScroll: true, focusVisible: false } : { preventScroll: true });
    // Still off-screen: the control was already out of view when it was activated (a keyboard user read on
    // with Space / Page Down, focus left on the link, then pressed Enter), or — without scroll anchoring —
    // the taller page above pushed it below the fold. Bring it to the middle. (A shorter page never does
    // this: the scroll clamp only moves an in-flow control toward the viewport.) Out of view above means
    // covered by the top bar; a control in the bar itself (the division tabs, the date steps) is in view.
    const r = target.getBoundingClientRect();
    const underBar = r.bottom <= window.appBars.barBottom() && !document.getElementById("sticky-group")?.contains(target);
    if (underBar || r.top > window.innerHeight) target.scrollIntoView({ block: "center", behavior: "instant" });
    return target;
  }

  // ── 탭 줄(.top-tabs)의 밑줄이 누른 탭으로 미끄러진다(ADR-024 §1, ADR-060 §1, ADR-033, 사용자 결정 2026-12-02) ──
  // The underline is the active tab's `::after` (style.css `.top-tab.is-active::after`): centred in the tab at a fixed share
  // of its width, so CSS alone keeps it in place through resizes and font changes. A move is FLIP: before the active tab
  // changes, note where the underline is drawn (`tabUnderlineSpot`, mid-slide included); after, play a transform on the new
  // tab's underline from that spot to its own place (`slideTabUnderline`, Web Animations on the pseudo-element, Safari 14+).
  // The spot is in viewport x, so it also carries over to a row drawn anew in the same place: route() rebuilds the book-list
  // row and every lectionary commit rebuilds the lectionary row.

  /** The slide each tab is playing, so a row rebuilt mid-slide plays the rest of it (`slideTabUnderline`). */
  /** @type {WeakMap<Element, { dx: number, s: number, opening: boolean, anim: Animation }>} */
  const underlineSlides = new WeakMap();

  /** @param {Element} tab */
  function tabIndex(tab) {
    return tab.parentElement ? Array.from(tab.parentElement.querySelectorAll(".top-tab")).indexOf(tab) : -1;
  }

  /**
   * A time token of style.css in ms (`--duration-base: 0.25s`). `fallback` when it is missing or not a time.
   * @param {CSSStyleDeclaration} root @param {string} name @param {number} fallback
   */
  function durationToken(root, name, fallback) {
    const v = root.getPropertyValue(name).trim();
    const ms = parseFloat(v) * (v.endsWith("ms") ? 1 : 1000);
    return ms >= 0 ? ms : fallback;
  }

  /**
   * Where the row's underline is drawn now, to slide the next one from. Null without an active tab or when the row is
   * not laid out (the book sheet's row before the sheet opens). With `under`, where it would rest under that tab of the
   * row instead — the lectionary opens with the underline under the tab of the hour before (ADR-066 §4).
   * @param {ParentNode | null | undefined} row
   * @param {Element | null} [under]
   * @returns {TabUnderlineSpot | null}
   */
  function tabUnderlineSpot(row, under = null) {
    const tab = under ?? (row ? row.querySelector(".top-tab.is-active") : null);
    if (!(tab instanceof HTMLElement)) return null;
    const r = tab.getBoundingClientRect();
    if (!r.width) return null;
    // Mid-slide the running animation shifts and stretches the underline; its computed transform says by how much
    // (translateX(dx) scaleX(s) about the centre is matrix(s, 0, 0, 1, dx, 0)). A tab that is not active has no underline
    // and no transform, so the spot is its resting place.
    const t = getComputedStyle(tab, "::after").transform;
    const m = t && t !== "none" ? new DOMMatrixReadOnly(t) : null;
    const run = underlineSlides.get(tab);
    const time = run && run.anim.playState === "running" ? run.anim.currentTime : null;
    return {
      tab,
      index: tabIndex(tab),
      x: r.left + r.width / 2 + (m ? m.e : 0),
      w: r.width * (m ? m.a : 1),
      run: run && typeof time === "number" ? { dx: run.dx, s: run.s, opening: run.opening, t: time } : null,
    };
  }

  /**
   * Slide `tab`'s underline in from `from` (`tabUnderlineSpot` of its row before the change). `tab` is the row's active
   * tab, in the document. Nothing moves without a spot, when the same tab stays active, or under reduced motion. When
   * the row was drawn anew and its active tab is the one that was active before (same place in the row), the slide the
   * old row was playing carries on rather than starting over — the lectionary marks the pressed tab at once (`markTab`)
   * and redraws the row when the day is ready, maybe mid-slide.
   * A press moves as the bottom tab bar's indicator does (style.css `.tab-indicator`: `--duration-base`). `opening` is
   * the lectionary opening on the tab of the hour (ADR-066 §4): slower (`--duration-slow`), after resting at the start
   * for `--duration-fast` so the eye finds where it comes from.
   * @param {Element | null | undefined} tab
   * @param {TabUnderlineSpot | null} from
   * @param {boolean} [opening]
   * @returns {Animation | null}  the slide, or null when nothing moves
   */
  function slideTabUnderline(tab, from, opening = false) {
    if (!from || !(tab instanceof HTMLElement) || tab === from.tab || typeof tab.animate !== "function") return null;
    if (window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return null;
    const r = tab.getBoundingClientRect();
    if (!r.width) return null;
    let dx = from.x - (r.left + r.width / 2), s = from.w / r.width, t = 0;
    if (tabIndex(tab) === from.index) {
      if (!from.run) return null;
      ({ dx, s, opening, t } = from.run);
    }
    // A slide this tab played before (an opening one is longer, or paused under the launch screen) would show again once
    // the new one ends, as it sits below it in the composite order: drop it.
    underlineSlides.get(tab)?.anim.cancel();
    const root = getComputedStyle(document.documentElement);
    const anim = tab.animate([{ transform: `translateX(${dx}px) scaleX(${s})` }, { transform: "none" }], {
      duration: opening ? durationToken(root, "--duration-slow", 400) : durationToken(root, "--duration-base", 250),
      delay: opening ? durationToken(root, "--duration-fast", 150) : 0,
      fill: "backwards",   // the delay holds the underline at the start
      easing: root.getPropertyValue("--ease-standard").trim() || "ease",
      pseudoElement: "::after",
    });
    if (t) anim.currentTime = t;
    underlineSlides.set(tab, { dx, s, opening, anim });
    return anim;
  }

  // ── 화면보다 넓은 탭 줄이 고른 탭을 드러낸다(ADR-068 §1 「탭 줄이 화면보다 넓을 때」, §2) ──
  // The lectionary row (style.css `.lect-tabs`) scrolls sideways when four tabs do not fit. The row moves by real scrolling:
  // an rAF loop sets scrollLeft from the underline slide's own progress (`getComputedTiming().progress`, easing applied).
  // Chosen over a translate on the tabs with the slide's timing because (a) the tabs' boxes stay true mid-move, so
  // `tabUnderlineSpot` and taps land where the tabs are drawn, and a row rebuilt mid-move carries its scrollLeft over as is;
  // (b) reading the slide's clock follows its delay, easing and pause (the opening held under the launch screen) without a
  // second clock to keep in step; (c) a hand that scrolls the row mid-move shows as a scrollLeft the loop did not write, and
  // the loop lets go rather than fight it.

  /** The reveal moving each row, so a newer reveal (or a jump) on the same row stops it. */
  /** @type {WeakMap<Element, object>} */
  const rowReveals = new WeakMap();

  /**
   * The scrollLeft at which a tab spanning `left`..`right` of the row's scrolled content (inline padding already added)
   * is fully in view, moving as little as possible from `start`. `view` is the row's visible width, `max` its largest
   * scrollLeft. A tab wider than the row shows its start.
   * @param {number} start @param {number} left @param {number} right @param {number} view @param {number} max
   * @returns {number}
   */
  function revealScrollLeft(start, left, right, view, max) {
    const to = left < start ? left : right > start + view ? Math.min(left, right - view) : start;
    return Math.min(Math.max(to, 0), Math.max(max, 0));
  }

  /**
   * How far `anim` has come, easing applied: 0 in its delay, 1 once it is over, null once cancelled.
   * @param {Animation} anim @returns {number | null}
   */
  function slideProgress(anim) {
    if (anim.playState === "idle") return null;
    const t = anim.playState === "finished" || !anim.effect ? null : anim.effect.getComputedTiming();
    if (!t) return 1;
    if (typeof t.progress === "number") return t.progress;
    return Number(t.localTime) >= Number(t.endTime) ? 1 : 0;
  }

  /**
   * Bring `tab` into view inside its horizontally scrollable row. `from` is the row's scrollLeft to start from
   * (null = where it is). With `slide` (the Animation returned by slideTabUnderline for the same change) the row moves
   * over the same delay/duration/easing and pauses/plays with it; without it, or under reduced motion, it jumps.
   * No-op when the row does not overflow.
   * With `asLoaded` the row ends where a freshly drawn row would show `tab` (the least move from scrollLeft 0), not the
   * least move from where it starts: a by-time opening ends where loading that tab's address puts the row (ADR-068 §2).
   * The caller sets `from` before it measures the underline's start (`tabUnderlineSpot`, `slideTabUnderline`): the slide's
   * offset is taken against the tab where it is drawn when the slide starts, and the tab moves with the row from there.
   * @param {HTMLElement} row @param {Element | null} tab
   * @param {{ from?: number | null, slide?: Animation | null, asLoaded?: boolean }} [o]
   */
  function revealTopTab(row, tab, o = {}) {
    rowReveals.delete(row);
    if (!tab || !row.contains(tab) || row.scrollWidth <= row.clientWidth) return;
    if (typeof o.from === "number") row.scrollLeft = o.from;
    const start = row.scrollLeft;
    const box = row.getBoundingClientRect(), r = tab.getBoundingClientRect(), cs = getComputedStyle(row);
    const x = start - box.left - row.clientLeft;   // viewport x → x in the row's scrolled content
    const to = revealScrollLeft(o.asLoaded ? 0 : start, r.left + x - (parseFloat(cs.paddingLeft) || 0), r.right + x + (parseFloat(cs.paddingRight) || 0),
      row.clientWidth, row.scrollWidth - row.clientWidth);
    const slide = o.slide;
    const p0 = slide ? slideProgress(slide) : null;
    const reduce = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (!slide || p0 === null || p0 >= 1 || reduce || Math.abs(to - start) < 0.5) {
      row.scrollLeft = to;
      return;
    }
    const run = {};
    rowReveals.set(row, run);
    let written = start;
    const step = () => {
      if (rowReveals.get(row) !== run || !row.isConnected) return;
      // A hand scrolled the row since the last frame: it wins
      if (Math.abs(row.scrollLeft - written) > 1) return void rowReveals.delete(row);
      const p = slideProgress(slide);
      if (p === null || p >= 1) {
        row.scrollLeft = to;
        return void rowReveals.delete(row);
      }
      // From the progress the slide had when this reveal began, so a row rebuilt mid-slide carries on along the same path
      row.scrollLeft = to - (to - start) * (1 - p) / (1 - p0);
      written = row.scrollLeft;
      requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }

  // ── 본당 표 (데이터 local-observances.json) ──

  /**
   * 「북.」으로 시작하는 성당은 북한에 있던 성당이다. 전례독서의 축성일 줄(ADR-038 §3)에도, 소속교회 목록(ADR-041 §6)에도
   * 넣지 않는다. 두 곳이 이 함수 하나를 쓴다.
   * @param {string} name @returns {boolean}
   */
  function isFormerNorthChurch(name) {
    return name.startsWith("북.");
  }

  /**
   * 소속교회 목록, 검색 카드의 등록 단추(ADR-044 §3), 가까운 교회 찾기(ADR-111 §6)에 적는 이름 — 본당 표의 「용인성당」을 「용인교회」로 바꾼다(ADR-041 §6, 사용자 결정 2026-11-14). 소속교회는
   * 건물이 아니라 사람들의 모임이다. 주교좌성당과 성공회대학교성당, 「성당」으로 끝나지 않는 이름(기도소)은 그대로 두고,
   * 성가수도회성당은 「성가수도회」로 적는다(모두 사용자 결정 2026-11-14). 전례독서의 제목과 축성일 줄은 본당 표의 이름을
   * 그대로 쓴다(축성한 것은 성당이다).
   * @param {string} name
   */
  function churchName(name) {
    if (name in CHURCH_NAMES) return CHURCH_NAMES[name];
    return name.endsWith("성당") && !name.endsWith("주교좌성당") ? `${name.slice(0, -2)}교회` : name;
  }

  // 규칙(「성당」을 「교회」로)을 따르지 않는 이름. 본당 표의 이름이 키다.
  /** @type {Record<string, string>} */
  const CHURCH_NAMES = Object.assign(Object.create(null), {
    "성공회대학교성당": "성공회대학교성당",
    "성가수도회성당": "성가수도회",
  });

  // 소속교회 목록의 교구 묶음 차례. 표에 이 밖의 교구가 생기면 그 뒤에 이름순으로 둔다.
  const PARISH_DIOCESES = ["서울", "대전", "부산"];

  /**
   * 본당 표를 소속교회 목록(교구별 교회)으로 바꾼다(ADR-041 §6). 북한에 있던 성당, 교구나 식별자가 없는 줄은 넣지 않는다.
   * 한 교회는 표에 한 줄이고(데이터 파서가 두 줄을 오류로 낸다), 같은 식별자가 다시 나와도 한 항목이다. 이름은 목록에 적는 이름(`churchName`)이고, 묶음 안의 차례는 그 이름의 사전순이다(사용자 확인 2026-11-05).
   * @param {any} table @returns {import("../types.js").ParishGroup[]}
   */
  function parishGroups(table) {
    /** @type {Map<string, Map<string, string>>} */
    const byDiocese = new Map();
    for (const p of (table && Array.isArray(table.parishes) ? table.parishes : [])) {
      if (!p || typeof p.church_id !== "string" || !p.church_id || typeof p.name !== "string" || typeof p.diocese !== "string") continue;
      if (isFormerNorthChurch(p.name)) continue;
      let churches = byDiocese.get(p.diocese);
      if (!churches) byDiocese.set(p.diocese, (churches = new Map()));
      churches.set(p.church_id, churchName(p.name));
    }
    const rank = (/** @type {string} */ d) => (PARISH_DIOCESES.includes(d) ? PARISH_DIOCESES.indexOf(d) : PARISH_DIOCESES.length);
    return [...byDiocese.entries()]
      .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b, "ko"))
      .map(([diocese, churches]) => ({
        diocese,
        churches: [...churches.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "ko")),
      }));
  }

  // ── 설정 맨 아래의 버전 줄(ADR-063 §1, ADR-070 §4) ──
  // 빌드는 해시 대신 번호로 보인다(ADR-070). 배포한 빌드의 version.json 사본에는 build(앱 빌드 번호 N, 화면의 X.Y.Z.N)와
  // app_commit이 더 있다(서버 저장소의 빌드, ADR-052, ADR-070 §1). 데이터 커밋, 데이터 버전(그 커밋의 한국 시간 날짜,
  // ADR-063 §2), 데이터 빌드 번호(그날 몇 번째 커밋인지, ADR-070 §3)는 데이터 빌드의 /data/data-version.json에 있고,
  // 데이터를 따로 배포하기 전(ADR-061)의 빌드에만 version.json의 data_commit이 있다. 저장소의 version.json에는 셋 다 없다.
  // 해시는 화면에 보이지 않고 두 파일에 남는다. 다만 build가 없는 데이터 빌드(ADR-070 전에 만든 것, 되돌린 것)는 날짜와
  // 해시를 보인다. 운영의 데이터는 앱보다 늦게 바뀔 수 있어 이 경우가 실제로 생긴다. 데이터 빌드 번호는 dev와 운영 모두
  // 보인다: 데이터만 배포하면 version.json은 바뀌지 않으므로 기기의 version.json은 그 기기에서 돌고 있는 앱의 것이고,
  // data-version.json은 서비스 워커가 네트워크에서 먼저 받는다. 앱 빌드 번호는 dev에서만 보인다(`shownVersion`).
  // 링크도 다르다. dev는 그 빌드의 pre-release(`X.Y.Z.N`), 운영은 그 버전의 Release(`X.Y.Z`)다(`releaseUrl`, 업데이트
  // 알림도 같다). 호스트 목록은 sw.js의 IS_DEV와 같다(helpers.test.js가 비교한다).
  const DEV_HOSTS = ["dev.anglican.kr", "localhost", "127.0.0.1"];
  const COMMIT_RE = /^[0-9a-f]{7,40}$/;
  const DATA_VERSION_RE = /^\d{4}\.\d{2}\.\d{2}$/;
  const REPO_URL = "https://github.com/anglican-kr/common-bible";
  // 앱 안의 이름(ADR-090 §9). 브라우저 탭의 제목, 버전 줄, 잠금 화면의 오디오 정보가 쓴다. 성서 인용의 출처 「공동번역성서」는 번역의 이름이라 따로다
  const APP_NAME = "Via Media";

  /**
   * Whether `n` is a build number (ADR-070 §1, §3): a positive integer. Anything else counts as no number.
   * @param {unknown} n @returns {n is number}
   */
  function isBuildNumber(n) {
    // Same rule as `buildNumber` (js/app/data-fetch.js) and `versionReply` (sw.js): keep them in step.
    return typeof n === "number" && Number.isInteger(n) && n > 0;
  }

  /**
   * Whether `hostname` is a dev host: version links open the build's pre-release, the settings screen offers the
   * screen diagnostic (known-issues §93), and the temporary audio aids are on: the play log (audio-engine.js `_logOn`)
   * and the timer's 1분 choice (audio-sheet.js, `timerChoices`).
   * @param {string} hostname
   */
  function isDevHost(hostname) {
    return DEV_HOSTS.includes(hostname);
  }

  /**
   * 빌드 식별자(ADR-070 §1): `build`가 빌드 번호면 「2.3.12.3」, 아니면 버전만(「2.3.12」, 저장소의 version.json).
   * 버전이 비어 있으면 번호가 있어도 빈 문자열이다(「.3」을 만들지 않는다).
   * @param {string} version
   * @param {unknown} build
   */
  function versionLabel(version, build) {
    return version && isBuildNumber(build) ? `${version}.${build}` : version;
  }

  /**
   * 화면에 보이는 앱 버전(ADR-070 §4): dev 호스트는 빌드 식별자(「2.3.12.3」), 운영은 버전만(「2.3.12」). 운영에는 버전을 올린
   * 릴리스 PR의 커밋을 바로 배포해 번호가 1이고(2.3.13부터 2.4.1까지 모두), 넷째 자리가 구분하는 것이 없다(사용자 결정 2026-12-17).
   * 설정의 버전 줄과 업데이트 알림의 제목이 쓴다. 화면 진단 정보는 호스트와 상관없이 빌드 식별자다(`versionFooter`의 `label`).
   * @param {string} version
   * @param {unknown} build
   * @param {string} hostname
   */
  function shownVersion(version, build, hostname) {
    return isDevHost(hostname) ? versionLabel(version, build) : version;
  }

  /**
   * The release notes for a build (ADR-063 §1, ADR-070 §2). A dev host with the build number opens that build's
   * pre-release, whose tag is the build id `X.Y.Z.N`; otherwise the version's Release, or the release list when the
   * version is unknown. A build that is not a positive integer counts as missing.
   * @param {string | null | undefined} version
   * @param {unknown} build
   * @param {string} hostname
   */
  function releaseUrl(version, build, hostname) {
    if (!version) return `${REPO_URL}/releases`;
    const tag = isDevHost(hostname) ? versionLabel(version, build) : version;
    return `${REPO_URL}/releases/tag/${encodeURIComponent(tag)}`;
  }

  /**
   * 버전 줄의 글과 링크(ADR-070 §4). 설정 화면은 `lines`를 한 줄씩 보인다(사용자 결정 2026-12-05): 「Via Media 2.3.12.3」(dev
   * 호스트의 빌드 식별자, 운영과 앱 빌드 번호가 없는 빌드는 「Via Media 2.3.12」, `shownVersion`) 아래에 「데이터 2026.12.05.1」
   * (데이터 버전과 데이터 빌드 번호). 데이터 빌드 번호나 데이터 버전이 없는 데이터 빌드는 해시를 보인다(「데이터 2026.12.04-77a3d84」,
   * 데이터 버전도 없으면 「데이터 77a3d84」). 데이터 해시도 없으면 한 줄이다. `label`은 화면 진단 정보에서 시작 시간의 다음 줄이다. 그 줄들을
   * 「 · 」로 잇되, 앱은 운영에서도 빌드 식별자다(문제를 알려 올 때 어느 빌드인지 가리킨다).
   * 링크는 `releaseUrl`이다(dev 호스트에서 앱 빌드 번호가 있으면 그 빌드의 pre-release, 아니면 그 버전의 Release). 양의 정수가
   * 아닌 빌드 번호, 짧은 해시의 형식(16진수 7-40자)이 아닌 해시, 날짜의 형식(YYYY.MM.DD)이 아닌 데이터 버전은 없는 것으로 본다.
   * @param {string | null | undefined} version
   * @param {import("../types.js").AppBuild | null | undefined} build
   * @param {string} hostname
   * @returns {{ label: string, lines: string[], href: string }}
   */
  function versionFooter(version, build, hostname) {
    if (!version) return { label: APP_NAME, lines: [APP_NAME], href: `${REPO_URL}/releases` };
    const data = build && COMMIT_RE.test(build.data) ? build.data : "";
    const dataVersion = build && DATA_VERSION_RE.test(build.dataVersion ?? "") ? build.dataVersion : "";
    const dataBuild = build?.dataBuild;
    /** @type {string[]} */
    const dataLines = [];
    if (dataVersion && isBuildNumber(dataBuild)) dataLines.push(`데이터 ${dataVersion}.${dataBuild}`);
    else if (data) dataLines.push(`데이터 ${dataVersion ? `${dataVersion}-` : ""}${data}`);
    return {
      label: [`${APP_NAME} ${versionLabel(version, build?.build)}`, ...dataLines].join(" · "),
      lines: [`${APP_NAME} ${shownVersion(version, build?.build, hostname)}`, ...dataLines],
      href: releaseUrl(version, build?.build, hostname),
    };
  }

  return {
    _$, chUnit, chUnitNoun, chapterTitle, chapterSource, chapterLabel, verseRefLabel, missingChapterText, hasBatchim, el, clearNode, CAL_SCROLL_CLASS, hangingQuoteClass, quoteRuns, quoteRunPlan, wrapQuoteRuns, missingQuotes, verseRuns, breakRank, breakBefore, fillMissingQuotes, holdStart, holdResponsoryMarks, setInert, trapFocus, dragReleaseAction, emptyState, icon, headerIcon,
    ICON_PATHS, HEADER_ICON_PATHS, isModifiedClick, focusSpotOf, restoreFocusSpot, tabUnderlineSpot, slideTabUnderline, revealScrollLeft, revealTopTab, SCROLL_ANCHORING,
    isFormerNorthChurch, churchName, parishGroups, LARGE_LAYOUT_QUERY, isLargeLayout, isSmallLayout, TWO_COLUMN_QUERY, isTwoColumn, roomBesidePanels, buildSidePanel, TOUCH_INPUT_QUERY, isTouchInput, dragClickGuard,
    SHEET_INERT_SELECTORS, APP_NAME,
    DATE_PICKER_FOCUS_KEY, datePickerTrigger, calendarDropTrigger, versionFooter, versionLabel, shownVersion, isDevHost, releaseUrl,
  };
})();

// ESM module marker (ADR-019). No runtime effect; signals TypeScript that
// this file is module-scoped, isolating function/typedef names.
export {};
