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

  /** @param {Node} node */
  function clearNode(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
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

  /**
   * Draw each quoteRuns run of the poetry lines under `root` in a span that does not wrap (`.quote-run`), so the
   * quote stays on the line of the letters beside it. Only the text nodes are split — the text, and so copies and
   * search highlighting, stay the same. Runs inside the verse number, ¶ and ◯ boxes are left alone.
   * Call it after note anchors are wrapped: an anchor word is looked for inside one text node (citations.js
   * _wrapAnchor), and a run would split it.
   * @param {ParentNode} root
   */
  function wrapQuoteRuns(root) {
    for (const line of root.querySelectorAll(".verse.verse-poetry")) {
      /** @type {Text[]} */
      const nodes = [];
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        if (!n.parentElement?.closest(".verse-num, .versicle-mark, .responsory-mark, .quote-run")) nodes.push(/** @type {Text} */ (n));
      }
      for (const node of nodes) {
        const text = node.data;
        const runs = quoteRuns(text);
        if (!runs.length) continue;
        const frag = document.createDocumentFragment();
        let at = 0;
        for (const [start, end] of runs) {
          if (start > at) frag.appendChild(document.createTextNode(text.slice(at, start)));
          frag.appendChild(el("span", { className: "quote-run" }, text.slice(start, end)));
          at = end;
        }
        if (at < text.length) frag.appendChild(document.createTextNode(text.slice(at)));
        node.replaceWith(frag);
      }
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

  // What starts a line before its first letter (views.js appendVerses, citations.js _renderVerses): the verse number or
  // the ¶ of a verse with no number, the parallel ※, and a ¶ that opens a paragraph. U+2060 is a text node of its own.
  const LINE_LEAD = ".verse-num, .versicle-mark, .parallel-anchor, .pilcrow";
  // Marks at a line's end that are not its letters.
  const LINE_END_MARKS = ".responsory-mark, .note-anchor--variant";

  /**
   * Put back, muted, the quotes an excerpt lost to the verses left out (`.quote-added`, ADR-038 §3 「독서 렌더」). Each
   * group is the lines of one run of verses that follow each other in the text (verseRuns), in order; the quotes are
   * counted on the lines' text. An opener goes before the first letter of the run's first line, after the line lead and
   * a ¶; on a poetry line with no ¶ the first of them hangs into the gutter like a printed leading quote (hangingQuoteClass).
   * A closer goes after the last letter of the run's last line, before the line-end space; on a poetry line it joins the
   * letter before it in a `.quote-run` so the line cannot break between them (ADR-053 §2). One element per quote. Copies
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
    [...chars].forEach((ch, i) => {
      line.insertBefore(el("span", { className: hang && i === 0 ? `quote-added ${hangingQuoteClass(ch)}` : "quote-added" }, ch), at);
    });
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
      if (line.classList.contains("verse-poetry")) {
        const letter = end > 1 ? text.splitText(end - 1) : text;
        const run = el("span", { className: "quote-run" });
        line.insertBefore(run, letter);
        run.append(letter, ...added);
      } else text.after(...added);
    } else if (last instanceof Element && last.classList.contains("quote-run")) last.append(...added);
    else last.after(...added);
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
   * Path data of the header icons, one entry per glyph — every control that
   * draws a glyph passes the same entry to `headerIcon`.
   */
  const HEADER_ICON_PATHS = Object.freeze({
    // Left chevron — up a level / back (lectionary → its calendar month, the cite sheet's back button)
    back: "M15.5 5 8.5 12l7 7",
    // House — the reading headers' way up to the book list
    home: "M3 11.5 12 4l9 7.5M5.5 9.8V19a1 1 0 0 0 1 1h11a1 1 0 0 0 1-1V9.8",
    // Nine cells — the calendar's month view (the head's view switch shows where it goes, ADR-038 §2). Not the tab
    // bar's calendar glyph: the tab means the whole tab, this means that one view.
    viewMonth: "M5.5 4.5h13a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1v-13a1 1 0 0 1 1-1zM4.5 9.5h15M4.5 14.5h15M9.5 4.5v15M14.5 4.5v15",
    // Bulleted lines — the calendar's list view. Dots at the start keep it from reading as a menu (three plain lines).
    viewList: "M9 6.5h11M9 12h11M9 17.5h11M4.5 6.5h.01M4.5 12h.01M4.5 17.5h.01",
    // ‹ › of the small layout's date bar and of the date picker. The picker's own steps take the bar's place while the drop-down calendar
    // is open (ADR-062 §3), so both draw the same chevrons.
    stepPrev: "m15 18-6-6 6-6",
    stepNext: "m9 18 6-6-6-6",
    // The player sheet's previous and next chapter: a bar and a triangle pointing past it (설계 continuous-audio §4).
    chapterPrev: "M6 5.5v13M18 5.5v13L8.5 12z",
    chapterNext: "M18 5.5v13M6 5.5v13L15.5 12z",
    // Crescent moon — the timer (the bar's badge and the sheet's timer tile).
    moon: "M20.5 13.2A8.5 8.5 0 1 1 10.8 3.5a6.6 6.6 0 0 0 9.7 9.7z",
    // Headphones — the large layout's title row button that shows and hides the player (ADR-100 §2).
    headphones: "M4 15.5V12a8 8 0 0 1 16 0v3.5M4 15.5a1.5 1.5 0 0 1 1.5-1.5H7a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H5.5A1.5 1.5 0 0 1 4 18.5zM20 15.5a1.5 1.5 0 0 0-1.5-1.5H17a1 1 0 0 0-1 1v4a1 1 0 0 0 1 1h1.5a1.5 1.5 0 0 0 1.5-1.5z",
  });

  /**
   * The glyph of a page-title icon control — the 24×24 stroked SVG every header
   * button / link draws (home → book list, up a level → the calendar month, the
   * cite sheet's back button). Only the path differs per icon
   * (`HEADER_ICON_PATHS`), so the header icon spec (viewBox, stroke, the
   * `title-back-icon` class) lives here once; the caller owns the element (a
   * `<button>` or an `<a>`) and what it does. No width / height: the
   * `.title-back-icon` rem rule in style.css sizes it (DESIGN.md).
   * @param {string} d  the icon's path data
   * @returns {SVGSVGElement}
   */
  function headerIcon(d) {
    const ns = "http://www.w3.org/2000/svg";
    const svg = document.createElementNS(ns, "svg");
    svg.setAttribute("viewBox", "0 0 24 24");
    svg.setAttribute("aria-hidden", "true");
    svg.setAttribute("class", "title-back-icon");
    const path = document.createElementNS(ns, "path");
    path.setAttribute("d", d);
    path.setAttribute("stroke", "currentColor");
    path.setAttribute("stroke-width", "2");
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    path.setAttribute("fill", "none");
    svg.appendChild(path);
    return svg;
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
   * 소속교회 목록에 적는 이름 — 본당 표의 「용인성당」을 「용인교회」로 바꾼다(ADR-041 §6, 사용자 결정 2026-11-14). 소속교회는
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
   * 데이터 버전도 없으면 「데이터 77a3d84」). 데이터 해시도 없으면 한 줄이다. `label`은 화면 진단 정보의 첫 줄이다. 그 줄들을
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
    _$, chUnit, chUnitNoun, chapterTitle, chapterSource, chapterLabel, verseRefLabel, missingChapterText, hasBatchim, el, clearNode, hangingQuoteClass, quoteRuns, wrapQuoteRuns, missingQuotes, verseRuns, fillMissingQuotes, holdStart, holdResponsoryMarks, setInert, trapFocus, dragReleaseAction, emptyState, headerIcon,
    HEADER_ICON_PATHS, isModifiedClick, focusSpotOf, restoreFocusSpot, tabUnderlineSpot, slideTabUnderline, revealScrollLeft, revealTopTab, SCROLL_ANCHORING,
    isFormerNorthChurch, churchName, parishGroups, LARGE_LAYOUT_QUERY, isLargeLayout, isSmallLayout, TWO_COLUMN_QUERY, isTwoColumn, roomBesidePanels, buildSidePanel, TOUCH_INPUT_QUERY, isTouchInput, dragClickGuard,
    SHEET_INERT_SELECTORS, APP_NAME,
    DATE_PICKER_FOCUS_KEY, datePickerTrigger, calendarDropTrigger, versionFooter, versionLabel, shownVersion, isDevHost, releaseUrl,
  };
})();

// ESM module marker (ADR-019). No runtime effect; signals TypeScript that
// this file is module-scoped, isolating function/typedef names.
export {};
