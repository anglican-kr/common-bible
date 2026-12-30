// @ts-check
"use strict";

// ADR-022 citation + annotation chip rendering helpers.
//
// Phase 2 C2 scope (this file):
//   - _computeCiteShowPositions: dedup consecutive same-cite verses → only
//     the LAST emits a chip (ADR-022 §6 dedup rule).
//   - buildCiteChip: build a clickable chip showing src + optional parallels
//     + optional tradition.
//   - buildNoteElement: build a verse-attached annotation paragraph.
//
// Click wiring (cite chip → bottom sheet) lives in C3 (cite-sheet logic),
// also added to this module. C2 only renders chips with data-* attrs that
// C3's delegated click listener will read.
//
// Cross-module dependencies:
//   - window.appHelpers: el (DOM builder)

/** @typedef {import("../types.js").AppCitations} AppCitations */

// The return type is declared so a member missing from `AppCitations` (types.d.ts) fails typecheck here, not
// later in whichever module destructures it (helpers.js does the same for `AppHelpers`).
window.appCitations = (/** @returns {AppCitations} */ () => {
  /** @typedef {import("../types.js").BibleVerseSegment} BibleVerseSegment */
  /** @typedef {import("../types.js").BibleVerse} BibleVerse */
  /** @typedef {import("../types.js").BibleVerseNote} BibleVerseNote */
  /** @typedef {import("../types.js").CitePart} CitePart */
  /** @typedef {import("../types.js").BibleChapter} BibleChapter */
  /** @typedef {import("../types.js").BooksData} BooksData */
  /** @typedef {import("../types.js").CiteParallelRef} CiteParallelRef */

  // ADR-022 §2: a parallel entry's inline `[전통]` suffix. Same regex shape
  // as parser.py's _PARALLEL_TRADITION_RE — round-trips data-cite-parallels
  // through the source markdown's own notation.
  const _PARALLEL_TRADITION_RE = /^(.+?)\s*\[([^\[\]]+)\]\s*$/;

  /**
   * Round-trip parse a `data-cite-parallels` attribute back into structured refs.
   * Format mirrors the source markdown: `"ref [전통]; ref2; ref3 [vulgata]"`.
   *
   * @param {string | null} raw
   * @returns {Array<CiteParallelRef> | null}
   */
  function _parseParallelsAttr(raw) {
    if (!raw) return null;
    const out = [];
    for (const part of raw.split(";")) {
      const s = part.trim();
      if (!s) continue;
      const m = _PARALLEL_TRADITION_RE.exec(s);
      if (m) {
        out.push({ ref: m[1].trim(), tradition: m[2].trim() });
      } else {
        out.push({ ref: s });
      }
    }
    return out.length ? out : null;
  }

  /**
   * Inverse of `_parseParallelsAttr` — serialize back to the `[전통]` shape.
   *
   * @param {ReadonlyArray<CiteParallelRef>} parallels
   * @returns {string}
   */
  function _serializeParallelsAttr(parallels) {
    return parallels
      .map((p) => (p.tradition ? `${p.ref} [${p.tradition}]` : p.ref))
      .join(";");
  }

  const { el, clearNode, hangingQuoteClass, wrapQuoteRuns, verseRuns, fillMissingQuotes, headerIcon, HEADER_ICON_PATHS, isSmallLayout, roomBesidePanels } = window.appHelpers;
  const { barBottom, onBarResize } = window.appBars;
  const { createOverlay, attachSheetDrag, attachSheetResize } = window.appOverlay;

  /**
   * For each `(verseIndex, segmentIndex)` whose segment has a `cite`, decide
   * whether that segment should render a chip. Per ADR-022 §6: when consecutive
   * cite segments share `(src, tradition, parallels)`, only the LAST emits a
   * chip — earlier ones suppress (visually merged into one citation unit).
   *
   * Adjacency rule: a "consecutive" group means cite segments either in the
   * same verse or in immediately neighboring verses (no gap verse in between).
   *
   * @param {ReadonlyArray<BibleVerse>} verses
   * @returns {Set<string>} keys of the form `"<vi>:<si>"` that SHOULD render
   */
  function _computeCiteShowPositions(verses) {
    /** @type {Array<{ vi: number, si: number, src: string, tr: string | null, par: string, vNum: number }>} */
    const flat = [];
    verses.forEach((v, vi) => {
      const segs = v.segments || [];
      segs.forEach((s, si) => {
        if (s.cite) {
          flat.push({
            vi, si,
            src: s.cite,
            tr: s.tradition || null,
            // ADR-022 §6 dedup: each parallel's (ref, tradition) tuple is part
            // of the equality key — a parallel that shifts from MT-default to
            // [칠십인역] should break the dedup group even if `ref` is identical.
            par: s.parallels
              ? s.parallels.map((p) => `${p.tradition || ""}~${p.ref}`).join("|")
              : "",
            vNum: v.number,
          });
        }
      });
    });

    const showAt = new Set();
    for (let i = 0; i < flat.length; i++) {
      const cur = flat[i];
      const next = flat[i + 1];
      const sameGroup = next
        && cur.src === next.src
        && cur.tr  === next.tr
        && cur.par === next.par
        && (next.vNum === cur.vNum || next.vNum === cur.vNum + 1);
      if (!sameGroup) showAt.add(`${cur.vi}:${cur.si}`);
    }
    return showAt;
  }

  /**
   * Compose the chip text "(src · parallel1 · parallel2 …)".
   * Each ref (primary or parallel) is prefixed with its own tradition label
   * when present, e.g. `(칠십인역 이사 40:3 · 신명 5:17 · 칠십인역 시편 16:8)`.
   *
   * @param {string} src
   * @param {ReadonlyArray<CiteParallelRef> | null | undefined} parallels
   * @param {string | null | undefined} tradition
   * @returns {string}
   */
  function chipText(src, parallels, tradition) {
    const primary = (tradition ? `${tradition} ` : "") + src;
    const parts = [primary];
    if (parallels && parallels.length) {
      for (const p of parallels) {
        parts.push((p.tradition ? `${p.tradition} ` : "") + p.ref);
      }
    }
    return `(${parts.join(" · ")})`;
  }

  /**
   * Build a chip element. Render style depends on segment type:
   *   - "poetry" → block-style chip on its own line (ADR-022 §6 운문 예외)
   *   - "prose"  → inline chip following the segment text
   *
   * Rendered as `<span role="button">` rather than a native `<button>`: the
   * browser forces `<button>` to display:inline-block, so a long chip label
   * (tradition + src + several parallels) can never break across lines — it
   * wraps as one atomic box and drops wholesale to the next line. A span flows
   * inline like the surrounding text, so a long label wraps mid-label at the
   * ` · ` separators. Keyboard activation (Enter/Space) is wired manually in
   * `initCiteSheet` since a span gets none for free. Data attributes carry
   * src/tradition/parallels for the click delegation.
   *
   * The small label is an inner span: an inline box paints its background to its
   * own font's height, so the outer box keeps the verse's font and a selected
   * verse's background runs through the chip without a step on any font.
   *
   * @param {string} src
   * @param {ReadonlyArray<CiteParallelRef> | null | undefined} parallels
   * @param {string | null | undefined} tradition
   * @param {"prose" | "poetry"} segmentType
   * @returns {HTMLElement}
   */
  function buildCiteChip(src, parallels, tradition, segmentType) {
    const label = chipText(src, parallels, tradition);
    const cls = segmentType === "poetry" ? "cite-chip cite-chip--poetry" : "cite-chip";
    /** @type {Record<string, string>} */
    const attrs = {
      role: "button",
      tabindex: "0",
      className: cls,
      "data-cite-src": src,
      "aria-label": `인용 출처 ${label} — 본문 보기`,
    };
    if (tradition) attrs["data-cite-tradition"] = tradition;
    if (parallels && parallels.length) {
      // Serialize per-parallel tradition using the same `[전통]` inline
      // notation as source markdown so `_parseParallelsAttr` can round-trip.
      attrs["data-cite-parallels"] = _serializeParallelsAttr(parallels);
    }
    return el("span", attrs, el("span", { className: "cite-chip-label" }, label));
  }

  // Variant-style marker used when a note has no text anchor (typical case:
  // "이 구절에 어떤 사본은 다음을 추가" — author wraps whitespace or empty
  // in <note>...</note>). Rendered as a small ※ button at the verse end.
  const VARIANT_MARKER = "※";

  // ── Setting 「인용·주석 표시」 (ADR-022) ──
  // The setting lives on <body> as `cites-shown` (settings-ui.js applyCiteShow sets it at boot, before the first view
  // draws, and on every change — the settings switch and a value synced from another device). Every view draws chips,
  // ※ markers and note anchors whatever the setting; this class shows or hides them. CSS hides chips and ※ markers
  // (display:none takes them out of the tab order too). A word note anchor stays in the text either way, so CSS alone
  // would leave it an invisible keyboard stop that still opens the tooltip: it is a control only while the setting is
  // on (`_setWordAnchorActive`).

  // Word note anchors — the `.note-anchor` spans that wrap a word of the text. The ※ variant marker is a <button>
  // CSS hides, like the chips.
  const WORD_ANCHOR_SELECTOR = ".note-anchor:not(.note-anchor--variant)";

  function _citesShown() {
    return document.body.classList.contains("cites-shown");
  }

  /**
   * The attributes that make a word note anchor a control: a button with a name of its own.
   * @param {string} anchorWord
   * @returns {Record<string, string>}
   */
  function _wordAnchorControlAttrs(anchorWord) {
    return { role: "button", tabindex: "0", "aria-label": `${anchorWord} 주석 보기` };
  }

  /**
   * Make one word note anchor a control (on) or plain text (off). Off drops the name too: an aria-label left on a
   * role-less span would have a screen reader read the word of the text under another name. `inert` is not used —
   * it would hide the word itself from assistive technology.
   *
   * @param {Element} anchorEl
   * @param {boolean} on
   */
  function _setWordAnchorActive(anchorEl, on) {
    const attrs = _wordAnchorControlAttrs(anchorEl.getAttribute("data-note-anchor") || anchorEl.textContent || "");
    for (const [k, v] of Object.entries(attrs)) {
      if (on) anchorEl.setAttribute(k, v);
      else anchorEl.removeAttribute(k);
    }
    _exposePilcrow(anchorEl, on);
  }

  /**
   * A note can sit on the paragraph mark itself (`<note>¶</note>[^id]`). The mark is drawn `aria-hidden` (views.js
   * `appendSegText`), and a control inside a hidden element takes focus but does not exist for assistive technology,
   * so the mark is exposed while its anchor is a control and hidden again when the anchor is plain text.
   *
   * @param {Element} anchorEl
   * @param {boolean} on
   */
  function _exposePilcrow(anchorEl, on) {
    const mark = anchorEl.closest(".pilcrow");
    if (!mark) return;
    if (on) mark.removeAttribute("aria-hidden");
    else mark.setAttribute("aria-hidden", "true");
  }

  /**
   * The reading aid keyboard focus is on, if turning the setting off takes it away: a word anchor (loses its tab
   * stop), a chip or ※ marker (CSS hides it), or a control inside the note tooltip (the tooltip closes) — then the
   * anchor that opened the tooltip stands for it. Anything else (the settings switch) keeps its focus.
   * @returns {HTMLElement | null}
   */
  function _focusedAid() {
    const a = /** @type {HTMLElement | null} */ (document.activeElement);
    if (!a || typeof a.matches !== "function") return null;   // nothing focused (or a test stub without focus)
    const tt = document.getElementById("note-tooltip");
    if (tt && tt.contains(a)) return _currentNoteAnchor;
    return a.matches(".note-anchor, .cite-chip, .parallel-anchor") ? a : null;
  }

  /**
   * The verse an aid belongs to: the verse span around a word anchor, ※ variant marker or a poetry verse's ※ parallel
   * marker (ADR-027 §2 「화면」), the verse a chip follows, the verse a prose ※ parallel marker stands before.
   * @param {HTMLElement} aid
   * @returns {HTMLElement | null}
   */
  function _verseOfAid(aid) {
    const inside = /** @type {HTMLElement | null} */ (aid.closest(".verse"));
    if (inside) return inside;
    const step = aid.classList.contains("parallel-anchor") ? "nextElementSibling" : "previousElementSibling";
    for (let n = aid[step]; n; n = n[step]) if (n.classList.contains("verse")) return /** @type {HTMLElement} */ (n);
    return null;
  }

  /**
   * Make the word note anchors already drawn follow the setting (settings-ui.js applyCiteShow calls this right after
   * it sets `body.cites-shown`). Turning it off also closes an open note tooltip: what it points at — a word anchor,
   * a ※ variant or parallel marker — is no longer a control or no longer shown. Focus stays where it is (the
   * settings switch, or wherever the user was when a synced value came), unless it was on a reading aid that goes
   * away: then it moves to that aid's verse, so a keyboard or screen reader user keeps the place instead of falling
   * back to the page (코드 리뷰 2026-11-09, 구현하며 정함).
   *
   * @param {boolean} on
   * @param {ParentNode} [root]  where to look — the whole document by default
   */
  function setNoteAnchorsActive(on, root = document) {
    const lost = on ? null : _focusedAid();
    for (const a of root.querySelectorAll(WORD_ANCHOR_SELECTOR)) _setWordAnchorActive(a, on);
    if (!on) hideNoteTooltip();
    const verse = lost && _verseOfAid(lost);
    if (verse) {
      // Focusable from script only, and only until focus leaves it.
      verse.setAttribute("tabindex", "-1");
      verse.addEventListener("blur", () => verse.removeAttribute("tabindex"), { once: true });
      verse.focus({ preventScroll: true });
    }
  }

  /**
   * Walk an already-rendered chapter article and wrap each note's anchor
   * occurrence with a clickable button. The note body is stashed in a data
   * attribute so the delegated click handler can show it in a tooltip
   * (ADR-022 §6 — anchor click → 툴팁). A word anchor is a button only while
   * the setting 「인용·주석 표시」 is on; drawn with it off, it starts as
   * plain text (setNoteAnchorsActive).
   *
   * @param {HTMLElement} article  the `.chapter-text` article element
   * @param {ReadonlyArray<BibleVerse>} verses
   */
  function wrapNoteAnchorsInArticle(article, verses) {
    for (const v of verses) {
      if (!v.notes || !v.notes.length) continue;
      const vrefRoot = `${v.number}`;
      const spans = Array.from(article.querySelectorAll(".verse[data-vref]"))
        .filter((sp) => {
          const ref = sp.getAttribute("data-vref") || "";
          const m = /^\d+/.exec(ref);
          return m ? m[0] === vrefRoot : false;
        });
      if (!spans.length) continue;
      for (const note of v.notes) {
        const occurrence = note.anchor_occurrence || 1;
        const trimmed = (note.anchor || "").trim();
        if (!trimmed) {
          // No text anchor — append a ※ marker at the last span's end so the
          // reader sees a clickable cue at the verse's end position.
          _appendVariantMarker(spans, note.body);
        } else {
          _wrapAnchor(spans, note.anchor, occurrence, note.body);
        }
      }
    }
  }

  /**
   * Append a clickable variant-marker (※) at the end of the verse's last
   * span. Rendered as a superscript glued to the preceding text — strip any
   * trailing whitespace before the marker, then re-add one trailing space
   * after so inter-verse spacing stays intact.
   *
   * @param {ReadonlyArray<Element>} spans
   * @param {string} noteBody
   */
  function _appendVariantMarker(spans, noteBody) {
    const lastSpan = spans[spans.length - 1];
    if (!lastSpan) return;
    // Strip trailing whitespace from the span's last text node so the
    // superscript marker glues directly to the previous character.
    let hadSpace = false;
    for (let i = lastSpan.childNodes.length - 1; i >= 0; i--) {
      const n = lastSpan.childNodes[i];
      if (n.nodeType === 3 /* Node.TEXT_NODE */) {
        hadSpace = /\s$/.test(n.nodeValue || "");
        n.nodeValue = (n.nodeValue || "").replace(/\s+$/, "");
        break;
      }
    }
    const btn = el("button", {
      type: "button",
      className: "note-anchor note-anchor--variant",
      "data-note-anchor": VARIANT_MARKER,
      "data-note-body": noteBody,
      "aria-label": "본문 변형 주석 보기",
    }, VARIANT_MARKER);
    lastSpan.appendChild(btn);
    // Put back the trailing space it stood in front of, so the next verse still has visible word separation in inline
    // flow. A verse ending in a cite chip has none here — its gap comes after the chip (views.js citePieceSpace), and a
    // second one would double it (사도 28:28, 코드 리뷰 2026-11-09).
    if (hadSpace) lastSpan.appendChild(document.createTextNode(" "));
  }

  /**
   * Internal: search `spans` text nodes in order for the Nth occurrence of
   * `anchorWord` and wrap it in a clickable button carrying the note body.
   * No-op when occurrence not found.
   *
   * @param {ReadonlyArray<Element>} spans
   * @param {string} anchorWord
   * @param {number} occurrence  1-indexed
   * @param {string} noteBody
   */
  function _wrapAnchor(spans, anchorWord, occurrence, noteBody) {
    if (!anchorWord) return;
    let count = 0;
    for (const span of spans) {
      /** @type {Text[]} */
      const textNodes = [];
      const walker = document.createTreeWalker(span, NodeFilter.SHOW_TEXT);
      let n = walker.nextNode();
      while (n) {
        textNodes.push(/** @type {Text} */ (n));
        n = walker.nextNode();
      }
      for (const tn of textNodes) {
        const text = tn.nodeValue || "";
        let idx = text.indexOf(anchorWord);
        while (idx !== -1) {
          count++;
          if (count === occurrence) {
            const parent = tn.parentNode;
            if (!parent) return;
            const before = text.slice(0, idx);
            const after  = text.slice(idx + anchorWord.length);
            // <span role="button"> instead of <button>: the browser forces
            // <button> to display:inline-block + text-align:center, which
            // makes a long anchor (e.g. a full sentence) sit on its own line
            // and centered. A span flows inline like surrounding text.
            // A control only while the setting is on — off, the span is plain text (setNoteAnchorsActive).
            const btn = el("span", {
              className: "note-anchor",
              "data-note-anchor": anchorWord,
              "data-note-body": noteBody,
              ...(_citesShown() ? _wordAnchorControlAttrs(anchorWord) : {}),
            }, anchorWord);
            if (before) parent.insertBefore(document.createTextNode(before), tn);
            parent.insertBefore(btn, tn);
            if (after) parent.insertBefore(document.createTextNode(after), tn);
            parent.removeChild(tn);
            _exposePilcrow(btn, _citesShown());
            return;
          }
          idx = text.indexOf(anchorWord, idx + anchorWord.length);
        }
      }
    }
  }

  // ── Note tooltip (anchored popover) ────────────────────────────────────

  /** @type {HTMLElement | null} */
  let _currentNoteAnchor = null;
  /** @type {(() => void) | null} */
  let _tooltipReposListener = null;
  /** @type {ResizeObserver | null} */
  let _tooltipSizeObserver = null;
  /** Stops following the top bar's size (bars.js `onBarResize`). @type {(() => void) | null} */
  let _stopFollowingBar = null;
  /** Follows the reading column's move (`layout:change`, #1143). @type {(() => void) | null} */
  let _tooltipLayoutListener = null;
  // Truncate the tooltip's label if it exceeds this many characters.
  const TOOLTIP_ANCHOR_MAX = 18;

  function _ensureNoteTooltip() {
    let tt = /** @type {HTMLElement | null} */ (document.getElementById("note-tooltip"));
    if (tt) return tt;
    tt = el("div", {
      id: "note-tooltip",
      role: "tooltip",
    });
    tt.hidden = true;
    document.body.appendChild(tt);
    return tt;
  }

  /**
   * Position the tooltip just above the anchor element; if not enough room
   * above, flip below. Clamp horizontally to the reading column (#1143): the
   * screen (`main#app`) the anchor is in, or the viewport for an anchor outside
   * it, cut by any open side panel beside or over it. A side panel (ADR-097,
   * ADR-104) paints over the tooltip, so a tooltip past the column's edge or
   * the panel's would open under it. The
   * column's edges are read on every call: they move with the two columns, and
   * during that move (a transform, overlay.js `shiftFrom`) the anchor and the
   * column move together. The tooltip is never wider than the column.
   *
   * "Room above" ends at the bottom of the sticky header (#sticky-group), not
   * at the viewport top: the header paints over the tooltip (z-index 20 > 15),
   * so a tooltip placed in that band would open half hidden. The header's
   * bottom is read on every call — the header differs by view, and an iOS home-screen app
   * adds the status bar's safe area to it. The scroll/resize follower calls
   * this too; once the anchor itself scrolls under the header the tooltip
   * slides under with it (the z-index order is meant for that — css/style.css
   * #note-tooltip).
   *
   * The small layout's drop-down panels (calendar, chapter picker; drop-panel.js, ADR-058 §3, ADR-062 §6) hang from
   * the header and paints over the tooltip too (z-index 71 > 15) while the
   * screen it pushed down stays usable, so while it is open, room above ends at
   * its bottom edge instead.
   *
   * @param {HTMLElement} tt
   * @param {HTMLElement} anchorEl
   */
  function _positionNoteTooltip(tt, anchorEl) {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const GAP = 8;
    const aRect  = anchorEl.getBoundingClientRect();
    const col = anchorEl.closest("main#app")?.getBoundingClientRect();
    // An open side panel that leaves the screen usable bounds it too (helpers.js `roomBesidePanels`).
    const { left: colLeft, right: colRight } = roomBesidePanels(aRect.left + aRect.width / 2,
      Math.max(0, col ? col.left : 0) + GAP, Math.min(vw, col ? col.right : vw) - GAP, GAP);
    tt.style.position = "fixed";
    tt.style.left = "0px";
    tt.style.top  = "0px";
    tt.style.maxWidth = `min(90vw, 22rem, ${Math.max(0, Math.floor(colRight - colLeft))}px)`;
    const ttRect = tt.getBoundingClientRect();
    const drop = isSmallLayout() ? document.querySelector(".drop-panel:not([hidden]):not(.drop-closing)") : null;
    // The lectionary's tab row is pushed down under the calendar with the screen (ADR-058 §3), so it is the lower edge there.
    const dropBottom = drop
      ? Math.max(drop.getBoundingClientRect().bottom, document.getElementById("lect-tabs-slot")?.getBoundingClientRect().bottom ?? 0)
      : 0;
    const minTop = Math.max(0, barBottom(), dropBottom) + GAP;   // bars.js — measured on every call
    let top = aRect.top - ttRect.height - GAP;
    let placedAbove = true;
    if (top < minTop) {
      top = aRect.bottom + GAP;
      placedAbove = false;
    }
    // If even below overflows, clamp to viewport bottom.
    if (top + ttRect.height + GAP > vh) {
      top = Math.max(minTop, vh - ttRect.height - GAP);
    }
    let left = aRect.left + aRect.width / 2 - ttRect.width / 2;
    left = Math.max(colLeft, Math.min(left, colRight - ttRect.width));
    tt.style.top  = `${top}px`;
    tt.style.left = `${left}px`;
    tt.setAttribute("data-placement", placedAbove ? "above" : "below");
  }

  /**
   * Open the note tooltip anchored to `anchorEl`. Renders the note body and
   * positions itself. Followers the anchor on scroll/resize until closed by
   * ESC or outside-click (wired by initCiteSheet) or a route change
   * (routing.js route() → hideNoteTooltip).
   *
   * A non-empty `label` goes before the body in bold, then " — ". Only the
   * parallel ※ passes one (its range, parallels.js): it says what the tapped
   * mark does not. A note passes "" and shows its body alone — the word it is
   * on is right there in the text (사용자 결정 2026-12-21, #1001). A long label
   * is truncated with an ellipsis so the tooltip stays readable.
   *
   * `body` may be a plain string OR an array of strings/DOM nodes so callers
   * (e.g. parallels.js) can inject inline link elements into the tooltip.
   * Array items are appended verbatim (no further punctuation).
   *
   * @param {HTMLElement} anchorEl
   * @param {string} label
   * @param {string | ReadonlyArray<string | HTMLElement>} body
   */
  function openNoteTooltip(anchorEl, label, body) {
    const tt = _ensureNoteTooltip();
    clearNode(tt);
    if (label) {
      const labelText = label.length > TOOLTIP_ANCHOR_MAX
        ? label.slice(0, TOOLTIP_ANCHOR_MAX - 1) + "…"
        : label;
      tt.appendChild(el("strong", { className: "note-tooltip-anchor" }, labelText));
      tt.appendChild(document.createTextNode(" — "));
    }
    if (typeof body === "string") {
      tt.appendChild(document.createTextNode(body));
    } else {
      for (const part of body) {
        if (typeof part === "string") tt.appendChild(document.createTextNode(part));
        else if (part) tt.appendChild(part);
      }
    }
    wrapQuoteRuns(tt, "#note-tooltip");   // a quote stays on the line of the letters beside it (ADR-053 §2)
    tt.hidden = false;
    _syncTooltipTabOrder(tt, anchorEl);   // known-issues §74
    _positionNoteTooltip(tt, anchorEl);
    _currentNoteAnchor = anchorEl;

    // Follow anchor on scroll/resize so the tooltip stays glued to its anchor.
    _stopFollowingNoteAnchor();
    const reposition = () => {
      if (_currentNoteAnchor && !tt.hidden) {
        _positionNoteTooltip(tt, _currentNoteAnchor);
      }
    };
    _tooltipReposListener = reposition;
    window.addEventListener("scroll", reposition, true);
    window.addEventListener("resize", reposition);
    // Follow two sizes too, which change with no scroll or resize event:
    //  - the top bar (#sticky-group, through bars.js `onBarResize`): the resume
    //    banner or the division tabs appear, and iOS can change the status-bar
    //    inset, which is the bar's padding-top (the one observer there watches the
    //    border box, which counts it). That moves the anchor (the bar is in flow)
    //    and the edge the tooltip stays below.
    //  - the tooltip itself: a web font that arrives after it opened can rewrap
    //    its text, and a taller or shorter tooltip placed above the anchor would
    //    cover the anchor or drift away from it.
    // Repositioning moves the tooltip without resizing it — its left edge is
    // clamped so its width fits — so this cannot loop.
    _stopFollowingBar = onBarResize(reposition);
    // And the reading column, which moves with no scroll or resize event when a side panel docks beside it or leaves
    // (overlay.js `syncDockedColumns`, `layout:change`): the new place is set at once, then the screen slides there with a
    // transform. Follow it frame by frame until the slide ends (#1143).
    _tooltipLayoutListener = () => {
      reposition();
      const app = document.querySelector("main#app");
      const until = performance.now() + 1000;
      const step = () => {
        if (!_currentNoteAnchor || tt.hidden) return;
        reposition();
        if (app?.getAnimations?.().some((a) => a.playState === "running") && performance.now() < until) requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    };
    window.addEventListener("layout:change", _tooltipLayoutListener);
    if (typeof ResizeObserver !== "undefined") {
      _tooltipSizeObserver = new ResizeObserver(reposition);
      _tooltipSizeObserver.observe(tt, { box: "border-box" });
    }
  }

  function _stopFollowingNoteAnchor() {
    if (_tooltipReposListener) {
      window.removeEventListener("scroll", _tooltipReposListener, true);
      window.removeEventListener("resize", _tooltipReposListener);
      _tooltipReposListener = null;
    }
    if (_tooltipSizeObserver) {
      _tooltipSizeObserver.disconnect();
      _tooltipSizeObserver = null;
    }
    _stopFollowingBar?.();
    _stopFollowingBar = null;
    if (_tooltipLayoutListener) {
      window.removeEventListener("layout:change", _tooltipLayoutListener);
      _tooltipLayoutListener = null;
    }
  }

  // Hide the tooltip and stop following its anchor, leaving focus where it is. Also the route change's close
  // (routing.js route()): the anchor closeNoteTooltip would focus belongs to the screen being left, so focus goes
  // wherever any route sends it — the clicked control for a same-screen redraw link (ADR-031 §5), else the page start.
  // `ifAnchorGone`: only once the anchor has left the document — the close at the end of a route, for a tooltip opened
  // on the old screen while the route still waited to replace it. One opened on the new screen keeps its anchor.
  /** @param {{ ifAnchorGone?: boolean }} [opts] */
  function hideNoteTooltip({ ifAnchorGone = false } = {}) {
    if (ifAnchorGone && (!_currentNoteAnchor || _currentNoteAnchor.isConnected)) return;
    const tt = /** @type {HTMLElement | null} */ (document.getElementById("note-tooltip"));
    if (tt) tt.hidden = true;
    _stopFollowingNoteAnchor();
    _currentNoteAnchor = null;
  }

  // Close and return focus to the anchor that opened the tooltip (Escape, a click outside it).
  function closeNoteTooltip() {
    const anchor = _currentNoteAnchor;
    hideNoteTooltip();
    if (anchor && typeof anchor.focus === "function") anchor.focus();
  }

  // ── Tab order around the tooltip (known-issues §74) ──
  // The tooltip is one element at the end of <body>, so its controls (the parallel ※ tooltip's reference buttons)
  // would come last in the page's Tab order — after the chapter links and the tab bar. While it is open, Tab moves
  // as if it sat right after its anchor: Tab on the anchor enters it, steps through its controls, then goes on to
  // what follows the anchor; Shift+Tab walks the same way back. For that the controls leave the page's Tab order
  // (tabindex -1): left in it they would also be reached from the page's last stop, and Tab from there would jump
  // back to the anchor's place. When the anchor itself is the page's last stop, the document order already is
  // 「right after the anchor」 — the controls stay in it and the browser walks them, coming back into the page with
  // Shift+Tab too. Which case holds is read again on every Tab (the page can change while the tooltip is open), and
  // the attribute is set before the browser's own move. The tooltip stays open when Tab leaves it, as it does when
  // Tab leaves the anchor.

  const TABBABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';
  const TOOLTIP_CONTROLS = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])';
  // Controls a click chooses (known-issues §73, _outsideClickReturnsFocus).
  const INTERACTIVE = 'a[href], button, input, select, textarea, summary, [role="button"], [role="link"], [role="menuitem"], [role="tab"], [role="option"], [role="checkbox"], [role="radio"], [role="switch"]';

  /**
   * Elements under `root` matching `selector` that can take focus — rendered, visible, not inert — in document
   * order (the app sets no positive tabindex).
   * @param {ParentNode} root
   * @param {string} selector
   * @returns {HTMLElement[]}
   */
  function _focusable(root, selector) {
    return /** @type {HTMLElement[]} */ (Array.from(root.querySelectorAll(selector)).filter((n) =>
      n instanceof HTMLElement && n.getClientRects().length > 0 && !n.closest("[inert]")
      && getComputedStyle(n).visibility === "visible"));
  }

  /**
   * The page's tab stops (the tooltip left out) that follow `anchor`, or null when the anchor is not one of them.
   * @param {HTMLElement} tt
   * @param {HTMLElement} anchor
   * @returns {HTMLElement[] | null}
   */
  function _stopsAfterAnchor(tt, anchor) {
    const page = _focusable(document, TABBABLE).filter((n) => n.tabIndex >= 0 && !tt.contains(n));
    const at = page.indexOf(anchor);
    return at < 0 ? null : page.slice(at + 1);
  }

  /**
   * Take the tooltip's controls out of the page's Tab order, unless nothing follows the anchor (see above).
   * @param {HTMLElement} tt
   * @param {HTMLElement} anchor
   * @returns {HTMLElement[] | null}  the stops after the anchor, as _stopsAfterAnchor
   */
  function _syncTooltipTabOrder(tt, anchor) {
    const after = _stopsAfterAnchor(tt, anchor);
    const out = !!after && after.length > 0;
    for (const c of tt.querySelectorAll(TOOLTIP_CONTROLS)) {
      if (out) c.setAttribute("tabindex", "-1");
      else c.removeAttribute("tabindex");
    }
    return after;
  }

  /**
   * Where a Tab press should move focus around an open tooltip, or null to leave it to the browser.
   * `inside`: the tooltip's controls in order; `after`: the page's tab stop that follows the anchor — null when there
   * is none, and then the browser's own order is the right one.
   * @template T
   * @param {{ shift: boolean, active: T | null, anchor: T, inside: ReadonlyArray<T>, after: T | null }} at
   * @returns {T | null}
   */
  function _noteTooltipTabTarget({ shift, active, anchor, inside, after }) {
    if (!inside.length || !active || !after) return null;
    const i = inside.indexOf(active);
    if (!shift) {
      if (active === anchor) return inside[0];
      if (i >= 0) return i < inside.length - 1 ? inside[i + 1] : after;
      return null;
    }
    if (i > 0) return inside[i - 1];
    if (i === 0) return anchor;
    if (active === after) return inside[inside.length - 1];
    return null;
  }

  /** @param {KeyboardEvent} e */
  function _tabAroundNoteTooltip(e) {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const tt = document.getElementById("note-tooltip");
    const anchor = _currentNoteAnchor;
    if (!tt || tt.hidden || !anchor || !anchor.isConnected) return;
    const after = _syncTooltipTabOrder(tt, anchor);
    if (!after) return;
    const inside = _focusable(tt, TOOLTIP_CONTROLS);
    const active = /** @type {HTMLElement | null} */ (document.activeElement);
    const to = _noteTooltipTabTarget({ shift: e.shiftKey, active, anchor, inside, after: after[0] ?? null });
    if (!to) return;
    // Leaving the tooltip forward, try the stops after the anchor in turn: one that will not take focus (hidden in a
    // way the filter above misses) must not hold Tab on the last control. If none takes it, the browser moves on.
    for (const c of to === after[0] ? after : [to]) {
      c.focus();
      if (document.activeElement === c) {
        e.preventDefault();
        return;
      }
    }
  }

  /**
   * Whether closing the tooltip on a click outside it should return focus to its anchor (known-issues §73). Yes when
   * the click left focus nowhere (the body), on the anchor, or in the tooltip being hidden, and when it landed in a
   * container that took focus only because it holds the pressed spot (Chromium focuses a tabindex="-1" ancestor —
   * `main#app` once the skip link has been used). No when the click focused a control, or opened a panel that took
   * focus (the settings popover focuses itself in the gear's click handler, before the outside-click handler runs).
   * @param {{ active: Element | null, body: Element, anchor: Element | null, tooltip: Element, target: Element }} at
   * @returns {boolean}
   */
  function _outsideClickReturnsFocus({ active, body, anchor, tooltip, target }) {
    if (!active || active === body || active === anchor || tooltip.contains(active)) return true;
    return active.contains(target) && !active.matches(INTERACTIVE);
  }

  // ── ADR-022 cite sheet (bottom sheet, modal) ──────────────────────────

  /** @type {Map<string, string> | null} */
  let _booksByShort = null;
  // Sheet lifecycle (hidden toggle, rootClass, focus-trap, focus-restore) now
  // lives in the overlay controller (ADR-032), created in initCiteSheet.
  /** @type {ReturnType<typeof createOverlay> | null} */
  let _citeSheetOverlay = null;
  /** @type {ReturnType<typeof setTimeout> | null} */
  let _citeSheetCloseTimer = null;
  /** The pending close's end handler, taken off when a reopen cancels that exit. @type {(() => void) | null} */
  let _citeSheetCloseDone = null;
  // Monotonic render token: a slow fetch from an older cite-sheet context must
  // not append into the body after the user opened another citation.
  let _sheetRenderSeq = 0;
  /**
   * `listPlace`: where the list stood when a ref was expanded — that ref's index and how far its header sat below the top
   * of the body — so going back to the list puts it there again (`backToList`).
   * @type {{ src: string, parallels: ReadonlyArray<CiteParallelRef> | null, tradition: string | null, expandedRefIndex: number | null,
   *   listPlace: { index: number, offset: number } | null } | null}
   */
  let _sheetState = null;

  const COACHMARK_KEY = "bible-cite-coachmark-seen";
  const COACHMARK_AUTO_DISMISS_MS = 12000;
  /** @type {number | null} */
  let _coachmarkTimer = null;

  /**
   * Lazily build short_name_ko → book_id map from books.json.
   * Uses window.booksPromise (pre-fetched at boot) when available.
   *
   * @returns {Promise<Map<string, string>>}
   */
  async function _ensureBooksByShort() {
    if (_booksByShort) return _booksByShort;
    /** @type {BooksData} */
    const books = await (window.booksPromise || fetch("/data/books.json").then((r) => r.json()));
    const map = new Map();
    for (const b of books) {
      if (b.short_name_ko) map.set(b.short_name_ko, b.id);
    }
    _booksByShort = map;
    return map;
  }

  /**
   * Parse a cite src string into structured parts.
   * Returns null when format is invalid (caller renders error message).
   *
   * @param {string} src
   * @returns {{ abbr: string, parts: Array<{ startCh: number, startV: number, endCh: number | null, endV: number | null }> } | null}
   */
  function _parseCiteSrc(src) {
    const top = src.match(/^([^\s]+)\s+(\d+):(.+)$/);
    if (!top) return null;
    const abbr = top[1];
    const defaultCh = parseInt(top[2], 10);
    const spec = top[3];
    const parts = [];
    // Each comma-separated part: optional "<chap>:" prefix (multi-chapter
    // commas), then verse, then optional "-<chap>:<v>" or "-<v>" range.
    const partRe = /^(?:(\d+):)?(\d+)(?:-(?:(\d+):)?(\d+))?$/;
    for (const raw of spec.split(",")) {
      const token = raw.trim();
      const m = token.match(partRe);
      if (!m) return null;
      parts.push({
        startCh: m[1] ? parseInt(m[1], 10) : defaultCh,
        startV: parseInt(m[2], 10),
        endCh:  m[3] ? parseInt(m[3], 10) : null,
        endV:   m[4] ? parseInt(m[4], 10) : null,
      });
    }
    return { abbr, parts };
  }

  /**
   * The chapters a cite takes verses from, in order: those between the first and the last too (2열왕 18:13-20:19).
   * @param {ReadonlyArray<CitePart>} parts
   */
  function _citedChapters(parts) {
    /** @type {Set<number>} */
    const chapters = new Set();
    for (const p of parts) {
      for (let ch = p.startCh; ch <= (p.endCh ?? p.startCh); ch++) chapters.add(ch);
    }
    return [...chapters].sort((a, b) => a - b);
  }

  /**
   * The verses of a fetched chapter file that any of the cite parts covers, in the file's (the printed) order. A verse printed
   * here from another chapter (`chapter_ref`, ADR-003) counts by its own chapter: 이사 40 holds 41:6-7, which 「40:6-8」 does not
   * cover and 「40:19-41:10」 does. Only a part that reaches this chapter counts: in 「40:31, 41:6」 the 41:6 is left to
   * `_findRelocated`, or it would be drawn twice.
   *
   * @param {ReadonlyArray<BibleVerse>} allVerses
   * @param {ReadonlyArray<CitePart>} parts
   * @param {number} currentCh
   */
  function _selectVerses(allVerses, parts, currentCh) {
    return allVerses.filter((v) => {
      const ch = v.chapter_ref ?? currentCh;
      return parts.some((p) => {
        const endCh = p.endCh ?? p.startCh;
        const endV = p.endV ?? p.startV;
        if (currentCh < p.startCh || currentCh > endCh) return false;
        return (ch > p.startCh || (ch === p.startCh && v.number >= p.startV))
          && (ch < endCh || (ch === endCh && v.number <= endV));
      });
    });
  }

  // How far the printed text moves a verse from its own chapter (ADR-003). The farthest in the data today is
  // 욥기 27 holding 24:18-24 — three chapters; tests/unit/citations.data.test.js finds every relocated verse in
  // the data within this distance, so a farther one fails there, not silently here. Past it the scan stops: a cite
  // whose verse is nowhere (a numbering gap) used to fetch every chapter of the book one by one — 149 for the
  // Psalms (PR #353 리뷰, 2026-10-17).
  const RELOCATION_MAX_DISTANCE = 3;

  /**
   * ADR-003 cross-chapter relocation lookup. When a cite names (ch, v) but
   * ch's own chapter file has no such v, the verse physically lives in a
   * neighboring chapter file marked with `chapter_ref === ch` (e.g.
   * 호세 13:14 sits inside hos-14.json between 14:5 and 14:6 because that
   * is where the printed text places it). Scan outward (±1, ±2, ±3 —
   * `RELOCATION_MAX_DISTANCE`) until a home chapter is found.
   *
   * Returns both the matching verses *and* the physical chapter data so
   * the caller can render the printed reading position when the user
   * expands the cite sheet — ADR-003's whole point is to preserve that
   * physical order, so we honour it here rather than re-sorting into the
   * scholarly chapter.
   *
   * @param {string} bookId
   * @param {number} ch academic chapter as named by cite src
   * @param {ReadonlyArray<CitePart>} parts
   * @returns {Promise<{ verses: Array<BibleVerse>, fromChapter: number, chapterData: BibleChapter } | null>}
   */
  async function _findRelocated(bookId, ch, parts) {
    const wanted = new Set();
    for (const p of parts) {
      const partEndCh = p.endCh ?? p.startCh;
      if (p.startCh !== ch && partEndCh !== ch) continue;
      if (p.endV === null) {
        wanted.add(p.startV);
      } else if (p.startCh === partEndCh) {
        for (let v = p.startV; v <= p.endV; v++) wanted.add(v);
      }
    }
    if (wanted.size === 0) return null;

    /** @type {BooksData} */
    const books = await (window.booksPromise || fetch("/data/books.json").then((r) => r.json()));
    const book = books.find((b) => b.id === bookId);
    const chapterCount = book?.chapter_count ?? 0;
    if (chapterCount === 0) return null;

    for (let d = 1; d <= RELOCATION_MAX_DISTANCE; d++) {
      for (const other of [ch + d, ch - d]) {
        if (other < 1 || other > chapterCount) continue;
        /** @type {BibleChapter} */
        let data;
        try {
          const r = await fetch(`/data/bible/${bookId}-${other}.json`);
          if (!r.ok) continue;
          data = await r.json();
        } catch (_) {
          continue;
        }
        const verses = (data.verses || []).filter(
          (v) => v.chapter_ref === ch && wanted.has(v.number),
        );
        if (verses.length > 0) {
          return { verses, fromChapter: other, chapterData: data };
        }
      }
    }
    return null;
  }

  /**
   * Render a set of verses in the sheet using the SAME structure as the
   * main reading view (`.verse` / `.verse-poetry` / break spans / sup
   * `.verse-num`). The sheet's article carries `.chapter-text` so it
   * inherits the body serif font + line-height + poetry indents from the
   * shared verse stylesheet — visual parity with the main view.
   *
   * Per ADR-022 §6 the sheet body deliberately skips cite chips and note
   * anchors (those are part of the main view only). This is a simpler
   * mirror of views.js's render loop minus those features.
   *
   * @param {HTMLElement} container
   * @param {ReadonlyArray<BibleVerse>} verses
   * @param {ReadonlySet<BibleVerse> | null} [cited] the verses to mark as the originally-cited slice (full-chapter expanded
   *   view). Not their numbers: a chapter may hold two verses of one number (`chapter_ref`).
   * @returns {HTMLElement[][]} each verse's lines, in the order of `verses` — the cited slice fills in the quotes it lost
   *   (`fillMissingQuotes`, ADR-022 §6 「기본 본문」)
   */
  function _renderVerses(container, verses, cited) {
    const article = el("article", { className: "chapter-text cite-sheet-article", lang: "ko" });
    let isFirst = true;
    let prevVerseEndType = null;
    /** @type {HTMLElement[][]} */
    const linesOf = [];

    for (const v of verses) {
      /** @type {HTMLElement[]} */
      const verseLines = [];
      linesOf.push(verseLines);
      const segs = v.segments || [{ type: "prose", text: v.text || "" }];
      const startsWithPoetry = segs[0]?.type === "poetry";
      const isCited = !!cited?.has(v);

      // Inter-verse break (mirror views.js logic).
      if (!isFirst) {
        if (v.stanza_break) {
          article.appendChild(el("span", { className: "stanza-break", role: "presentation" }));
        } else if (startsWithPoetry && prevVerseEndType === "poetry") {
          article.appendChild(el("span", { className: "hemistich-break", role: "presentation" }));
        } else if (startsWithPoetry || segs[0]?.paragraph_break) {
          article.appendChild(el("span", { className: "paragraph-break", role: "presentation" }));
        }
      }

      let isFirstLine = true;
      let prevSegType = null;

      for (let segIdx = 0; segIdx < segs.length; segIdx++) {
        const seg = segs[segIdx];
        const isPoetry = seg.type === "poetry";
        const isSegChange = prevSegType !== null && prevSegType !== seg.type;
        const lines = seg.text.split("\n");

        for (let li = 0; li < lines.length; li++) {
          const line = lines[li];
          if (line === "") {
            article.appendChild(el("span", { className: "stanza-break", role: "presentation" }));
            continue;
          }

          if (!isFirstLine) {
            let breakClass = null;
            if ((seg.paragraph_break || isSegChange) && li === 0) {
              breakClass = "paragraph-break";
            } else if (isPoetry) {
              breakClass = "hemistich-break";
            }
            if (breakClass) {
              article.appendChild(el("span", { className: breakClass, role: "presentation" }));
            }
          }

          let classes = "verse";
          if (isPoetry) classes += " verse-poetry";
          if (isCited)  classes += " verse-highlight";

          const span = el("span", { className: classes });
          if (isFirstLine) {
            span.appendChild(el("sup", {
              className: "verse-num",
              "aria-hidden": "true",
              "data-v": String(v.number),
            }));
            span.appendChild(document.createTextNode("⁠"));
          }

          // Hanging punctuation for poetry quote lines (parity with main render).
          const hqCls = isPoetry ? hangingQuoteClass(line[0]) : "";
          if (hqCls) {
            span.appendChild(el("span", { className: hqCls }, line[0]));
            _appendLineText(span, line.slice(1));
          } else {
            _appendLineText(span, line);
          }
          article.appendChild(span);
          verseLines.push(span);
          isFirstLine = false;
        }
        prevSegType = seg.type;
      }

      prevVerseEndType = segs[segs.length - 1]?.type;
      isFirst = false;
    }

    wrapQuoteRuns(article);   // a quote stays on the line of the letters beside it (ADR-053 §2)
    container.appendChild(article);
    return linesOf;
  }

  /**
   * Append line text to `span`, splitting out a leading pilcrow (¶) as the
   * same `<span class="pilcrow">` the main render uses. Trailing space keeps
   * inter-verse spacing.
   * @param {HTMLElement} span
   * @param {string} raw
   */
  function _appendLineText(span, raw) {
    if (raw.startsWith("¶")) {
      span.appendChild(el("span", { className: "pilcrow", "aria-hidden": "true" }, "¶"));
      const rest = raw.replace(/^¶\s*/, "");
      span.appendChild(document.createTextNode(rest + " "));
    } else {
      span.appendChild(document.createTextNode(raw + " "));
    }
  }

  /**
   * Fetch + render one cite reference (primary or parallel) in the sheet body.
   *
   * @param {HTMLElement} container
   * @param {string} src
   * @param {string | null} tradition  null when not the primary reference
   * @param {boolean} expanded  true → render full chapters, mark cited verses
   * @param {((e: Event) => void) | null} onExpand  click handler for the per-ref
   *   "더 보기" button. Pass null in expanded mode (button is hidden).
   */
  async function _renderRef(container, src, tradition, expanded, onExpand) {
    const parsed = _parseCiteSrc(src);
    if (!parsed) {
      container.appendChild(el("p", { className: "cite-sheet-error" },
        `잘못된 인용 형식: ${src}`));
      return;
    }
    const booksByShort = await _ensureBooksByShort();
    const bookId = booksByShort.get(parsed.abbr);
    if (!bookId) {
      container.appendChild(el("p", { className: "cite-sheet-error" },
        `알 수 없는 책 약어: ${parsed.abbr}`));
      return;
    }
    const refTitle = (tradition ? `${tradition} ` : "") + src;
    const headerEl = el("div", { className: "cite-sheet-ref-header" });
    headerEl.appendChild(el("h3", { className: "cite-sheet-ref-title" }, refTitle));
    if (onExpand) {
      // 단추마다 글이 같아, 이름에 인용을 붙여 스크린 리더가 어느 인용인지 알게 한다. 목록에 돌아오면 포커스가 이 단추로 온다(#1062)
      const expandBtn = el("button", {
        type: "button",
        className: "cite-sheet-ref-expand",
        "aria-label": `${refTitle} 더 보기`,
      }, "› 더 보기");
      expandBtn.addEventListener("click", onExpand);
      headerEl.appendChild(expandBtn);
    }
    container.appendChild(headerEl);

    const sortedChapters = _citedChapters(parsed.parts);
    // The cited slice's verses in order, with the chapter file each comes from and its lines — the runs that follow each other
    // in the text get back the quotes the slice cut off (ADR-022 §6 「기본 본문」). The whole chapter (expanded) gets none.
    /** @type {Array<{ chapter: number, verses: ReadonlyArray<BibleVerse>, verse: BibleVerse, lines: HTMLElement[] }>} */
    const picks = [];

    for (let ci = 0; ci < sortedChapters.length; ci++) {
      const ch = sortedChapters[ci];
      if (ci > 0) container.appendChild(el("hr", { className: "cite-sheet-chapter-divider" }));
      try {
        /** @type {BibleChapter} */
        const data = await fetch(`/data/bible/${bookId}-${ch}.json`).then((r) => {
          if (!r.ok) throw new Error("HTTP " + r.status);
          return r.json();
        });
        const slice = _selectVerses(data.verses, parsed.parts, ch);
        // ADR-022 §2 + ADR-003: when the chapter file lacks the cited
        // verse, the verse physically lives in a neighboring chapter file
        // with chapter_ref === ch (e.g. 호세 13:14 in hos-14 — every such
        // verse in the data: tests/unit/citations.data.test.js).
        // Expanded view shows the *physical* home chapter so the reader
        // sees the printed reading position ADR-003 preserves.
        const relocated = slice.length === 0
          ? await _findRelocated(bookId, ch, parsed.parts)
          : null;
        if (expanded) {
          _renderVerses(container, (relocated?.chapterData ?? data).verses, new Set(relocated?.verses ?? slice));
        } else {
          const shown = slice.length > 0 || !relocated ? slice : relocated.verses;
          const home = slice.length > 0 || !relocated ? { chapter: ch, verses: data.verses }
            : { chapter: relocated.fromChapter, verses: relocated.chapterData.verses };
          _renderVerses(container, shown, null).forEach((lines, i) => picks.push({ ...home, verse: shown[i], lines }));
        }
      } catch (_) {
        container.appendChild(el("p", { className: "cite-sheet-error" },
          `${parsed.abbr} ${ch}장을 불러오지 못했습니다.`));
      }
    }
    if (!expanded) fillMissingQuotes(verseRuns(picks).map((run) => run.flatMap((i) => picks[i].lines)));
  }

  /**
   * Re-render the sheet body using the current `_sheetState`.
   *
   * When `expandedRefIndex === null` (default), all refs are rendered in
   * compact slice mode with a "› 더 보기" button beside each header.
   * When set to an index, only that ref is rendered with full chapters and
   * the first cited verse is scrolled into the middle of the body so the
   * user lands on the passage with its surrounding context already visible.
   */
  async function _renderSheetBody() {
    const renderSeq = ++_sheetRenderSeq;
    const bodyEl = /** @type {HTMLElement | null} */ (document.getElementById("cite-sheet-body"));
    if (!bodyEl || !_sheetState) return;
    clearNode(bodyEl);
    bodyEl.appendChild(el("p", { className: "cite-sheet-loading" }, "불러오는 중…"));
    try {
      const renderTarget = document.createElement("div");
      const { src, parallels, tradition, expandedRefIndex } = _sheetState;
      // Flatten primary + parallels into a single {ref, tradition} sequence
      // so per-entry tradition (ADR-022 §2 개정) flows through one code path.
      /** @type {Array<{ref: string, tradition: string | null}>} */
      const refs = [
        { ref: src, tradition: tradition || null },
        ...((parallels || []).map((p) => ({ ref: p.ref, tradition: p.tradition || null }))),
      ];
      if (expandedRefIndex !== null) {
        const idx = expandedRefIndex;
        const r = refs[idx];
        await _renderRef(renderTarget, r.ref, r.tradition, true, null);
        if (renderSeq !== _sheetRenderSeq) return;
        clearNode(bodyEl);
        while (renderTarget.firstChild) bodyEl.appendChild(renderTarget.firstChild);
        _scrollFirstHighlightIntoView(bodyEl);
      } else {
        for (let i = 0; i < refs.length; i++) {
          if (i > 0) renderTarget.appendChild(el("hr", { className: "cite-sheet-divider" }));
          const idx = i;
          const r = refs[i];
          await _renderRef(renderTarget, r.ref, r.tradition, false, (/** @type {Event} */ e) => {
            if (!_sheetState) return;
            // 펼치기 전 목록의 자리: 이 인용의 머리가 본문 위 끝에서 떨어진 거리(ADR-092 §3의 원칙, #1062)
            const header = /** @type {HTMLElement} */ (e.currentTarget).closest(".cite-sheet-ref-header");
            _sheetState.listPlace = { index: idx, offset: header ? header.getBoundingClientRect().top - bodyEl.getBoundingClientRect().top : 0 };
            _sheetState.expandedRefIndex = idx;
            _updateSheetHeader();
            void _renderSheetBody();
          });
          if (renderSeq !== _sheetRenderSeq) return;
          // Tag the ref's 「더 보기」 so going back can find it by index: a ref that failed to load has none, so the
          // buttons' order alone does not give the index.
          const expands = renderTarget.querySelectorAll(".cite-sheet-ref-expand");
          const last = /** @type {HTMLElement | undefined} */ (expands[expands.length - 1]);
          if (last && last.dataset.refIndex === undefined) last.dataset.refIndex = String(idx);
        }
        clearNode(bodyEl);
        while (renderTarget.firstChild) bodyEl.appendChild(renderTarget.firstChild);
        const place = _sheetState?.listPlace ?? null;
        if (place && _sheetState) {
          _sheetState.listPlace = null;
          _restoreListPlace(bodyEl, place);
        }
      }
    } catch (_) {
      if (renderSeq !== _sheetRenderSeq) return;
      clearNode(bodyEl);
      bodyEl.appendChild(el("p", { className: "cite-sheet-error" }, "불러오는 데 실패했습니다."));
    }
  }

  /**
   * Going back from an expanded ref to the list (the back button, Escape): the list is drawn again, its expanded ref's
   * header at the same distance below the top of the body as when it was expanded, and focus on that ref's 「더 보기」.
   * The distance, not the scroll value, is kept, so a list laid out again at another width (the window resized
   * meanwhile) still opens at that ref. If that ref drew no 「더 보기」 this time (its chapter failed to load), focus goes
   * to the nearest ref before it, then after it, and else to the sheet's 「닫기」 (ADR-092 §3의 원칙, #1062).
   * @param {HTMLElement} bodyEl @param {{ index: number, offset: number }} place
   */
  function _restoreListPlace(bodyEl, place) {
    /** @type {HTMLElement[]} */
    const expands = [...bodyEl.querySelectorAll(".cite-sheet-ref-expand")].map((b) => /** @type {HTMLElement} */ (b));
    const indexOf = (/** @type {HTMLElement} */ b) => Number(b.dataset.refIndex);
    const target = expands.find((b) => indexOf(b) === place.index)
      ?? [...expands].reverse().find((b) => indexOf(b) < place.index)
      ?? expands.find((b) => indexOf(b) > place.index)
      ?? null;
    const header = target?.closest(".cite-sheet-ref-header");
    if (header && target && indexOf(target) === place.index) {
      bodyEl.scrollTop += header.getBoundingClientRect().top - bodyEl.getBoundingClientRect().top - place.offset;
    }
    const focusEl = target ?? /** @type {HTMLElement | null} */ (document.getElementById("cite-sheet-close"));
    focusEl?.focus({ preventScroll: true });
  }

  /** The back button and Escape in an expanded ref: back to the list as it was (`_restoreListPlace`). */
  function backToList() {
    if (!_sheetState || _sheetState.expandedRefIndex === null) return;
    _sheetState.expandedRefIndex = null;
    _updateSheetHeader();
    void _renderSheetBody();
  }

  /**
   * Center the first cited verse in the sheet body so at least one verse
   * before and after is visible as context (request: "인용된 절을 중심으로
   * 1절, +1절에 포커스"). The body itself is the scroll container; the
   * sheet shell does not scroll.
   *
   * @param {HTMLElement} bodyEl
   */
  function _scrollFirstHighlightIntoView(bodyEl) {
    const first = bodyEl.querySelector(".verse-highlight");
    if (first && typeof first.scrollIntoView === "function") {
      first.scrollIntoView({ block: "center", behavior: "auto" });
    }
  }

  /**
   * Toggle the header back-button visibility based on whether the sheet is
   * currently showing an expanded ref view.
   */
  function _updateSheetHeader() {
    const backBtn = /** @type {HTMLElement | null} */ (document.getElementById("cite-sheet-back"));
    if (!backBtn) return;
    backBtn.hidden = !(_sheetState && _sheetState.expandedRefIndex !== null);
  }

  // Drag (mobile, top handle) + width-resize (desktop, left edge) share the
  // overlay factory with the bookmark drawer (ADR-032 §2). The factory owns the
  // pointer batching + dragReleaseAction wiring; we just supply the handle,
  // sheet, and the close callback.
  function _initSheetDrag() {
    const handle = document.getElementById("cite-sheet-handle");
    const sheet = /** @type {HTMLElement | null} */ (document.getElementById("cite-sheet"));
    if (!handle || !sheet) return;
    attachSheetDrag(handle, sheet, { onClose: closeCiteSheet });
  }

  function _initSheetResize() {
    const handle = document.getElementById("cite-sheet-resize");
    const sheet = /** @type {HTMLElement | null} */ (document.getElementById("cite-sheet"));
    if (!handle || !sheet) return;
    attachSheetResize(handle, sheet);
  }

  // ── The sheet's name (ADR-027, #1170) ──
  // Opened from a parallel passage's ※ (parallels.js) the sheet shows a parallel passage, not a citation: its title, the
  // name the dialog reads (aria-labelledby points at the title) and the panel handle's name say 「병행 본문」. A cite chip,
  // the parallel refs written on it included (they are citations, ADR-022 §2), keeps 「인용된 구절」.
  const SHEET_TITLES = { cite: "인용된 구절", parallel: "병행 본문" };
  /** The sheet's name now: the dock registration reads it for the handle's menu and its announcements. */
  let _sheetTitle = SHEET_TITLES.cite;

  /**
   * @param {HTMLElement} sheet
   * @param {HTMLElement} titleEl
   * @param {"cite" | "parallel"} kind
   */
  function _setSheetTitle(sheet, titleEl, kind) {
    _sheetTitle = SHEET_TITLES[kind] ?? SHEET_TITLES.cite;
    titleEl.textContent = _sheetTitle;
    // The handle is made at the first open as a panel, named then (overlay.js makeDockHandle): a later open from the other
    // kind renames it here.
    sheet.querySelector(".dock-handle")?.setAttribute("aria-label", `${_sheetTitle} 패널 자리`);
  }

  /**
   * Open the cite sheet showing the cited passage(s). Primary src first, then
   * each parallel divided by a horizontal rule (ADR-022 §6).
   *
   * @param {string} src
   * @param {ReadonlyArray<CiteParallelRef> | null} parallels
   * @param {string | null} tradition
   * @param {HTMLElement | null} returnFocusEl
   * @param {"cite" | "parallel"} [kind]  where it was opened from: a cite chip, or a parallel passage's ※ (ADR-027, #1170)
   */
  async function openCiteSheet(src, parallels, tradition, returnFocusEl, kind = "cite") {
    const sheet  = /** @type {HTMLElement | null} */ (document.getElementById("cite-sheet"));
    const titleEl = /** @type {HTMLElement | null} */ (document.getElementById("cite-sheet-title"));
    const bodyEl = /** @type {HTMLElement | null} */ (document.getElementById("cite-sheet-body"));
    if (!sheet || !titleEl || !bodyEl || !_citeSheetOverlay) return;

    _sheetState = { src, parallels: parallels || null, tradition: tradition || null, expandedRefIndex: null, listPlace: null };
    _setSheetTitle(sheet, titleEl, kind);
    // Reset any drag-resize from a previous open. The body stays interactive
    // while the sheet is open (only a focus trap, no scrim) so cite chips
    // visible in the unobscured portion can re-trigger openCiteSheet without
    // a closeCiteSheet in between — the previous inline height/width would leak in.
    // Re-trigger while open: open() is a no-op by the controller's idempotency
    // guard, so the sheet stays open and we just refresh state + body. This also
    // fixes a focus-trap listener leak the old hand-rolled path had on re-trigger;
    // return-focus stays the first opener (ADR-032).
    sheet.style.height = "";
    sheet.style.width = "";
    // One sheet at a time: close the eucharist rite's propers sheet (ADR-086 §9) through its own close path first. Both
    // sheets share z-index 60 and the propers sheet comes later in the DOM, so this one would open unseen under it. On a
    // window two columns wide both are docked panels: the overlay closes the propers panel when it stands on this one's
    // side, and leaves it open on the other where both fit (ADR-104 §2).
    if (!window.appHelpers.isLargeLayout() || !window.appHelpers.isTwoColumn()) window.closePropersSheet?.();
    _citeSheetOverlay.open(returnFocusEl);
    document.getElementById("cite-sheet-move")?.setAttribute("aria-label", `${titleEl.textContent} 옮기기`);
    _placeFloat(sheet, returnFocusEl);
    _revealChip(sheet, returnFocusEl);
    _updateSheetHeader();

    await _renderSheetBody();
  }

  // ── The sheet leaves the chip it was opened from in view (ADR-022 §6, #1168) ──
  // Shown as a bottom sheet (the phone, the large layout below two columns), the sheet would cover a chip pressed under
  // its top edge. While it is open the chapter gets room below it as tall as the sheet (css/style.css
  // `--cite-sheet-room`), so even a chip on the chapter's last line can come up, and the page scrolls the chip to just
  // above the sheet. A chip already in view stays put. Beside the text (a panel, 1180px and wider) neither applies.

  /** The gap left between the chip and the sheet's top edge. */
  const CHIP_GAP = 12;
  /** The least height the floating panel is of use at (its head and a few lines): a place that leaves less is not taken. */
  const FLOAT_MIN_H = 120;

  /** Whether the sheet stands as the bottom sheet now, not as a panel beside the text. @param {HTMLElement} sheet */
  function _shownAsSheet(sheet) {
    return !sheet.hidden && !sheet.dataset.sideMode;
  }

  /**
   * The room below the chapter runs from the window's bottom to the sheet's top: the phone's sheet height (a drag changes
   * it), or the large layout's floating panel with its bottom gap and the floating player bar under it (ADR-105 §5, #1169).
   * The bar's height goes first, since the panel stands on it (css/style.css `--cite-float-lift`). `offsetTop` is the top
   * where the sheet stands, without the transform it slides or fades in with.
   * @param {HTMLElement} sheet
   */
  function _syncSheetRoom(sheet) {
    const root = document.documentElement;
    const bar = document.getElementById("audio-sheet");
    root.style.setProperty("--player-float-h", `${bar && !bar.hidden ? bar.offsetHeight : 0}px`);
    if (sheet.hidden) return;
    root.style.setProperty("--cite-sheet-room", `${Math.max(0, window.innerHeight - _sheetTopOnScreen(sheet))}px`);
  }

  /**
   * The sheet's top edge on the visible page once it is open. `offsetTop` rather than the box, which the opening motion moves.
   * While the layout viewport is taller than the window (iOS home screen app, known-issues §93) CSS moves the sheet up by the
   * difference (`--vv-bottom-shift` less `--vv-shift`), which `offsetTop` leaves out. `--vv-shift` itself is not added: iOS
   * measures boxes from the top of the visual viewport, so it only undoes the slide.
   * @param {HTMLElement} sheet
   */
  function _sheetTopOnScreen(sheet) {
    const bars = window.appBars;
    return sheet.offsetTop + (bars?.bottomBarShift?.() ?? 0) - (bars?.barShift?.() ?? 0);
  }

  /**
   * Scroll a chip the sheet covers to just above it. Measured against where the sheet stands (`offsetTop`, not its box
   * while it slides or fades in), after the room is in place so the page can scroll that far.
   * @param {HTMLElement} sheet
   * @param {HTMLElement | null} chip
   */
  function _revealChip(sheet, chip) {
    // The phone's sheet only (사용자 결정 2026-12-24): the large layout's floating panel opens over the text instead
    if (!chip || !chip.isConnected || !_shownAsSheet(sheet) || window.appHelpers.isLargeLayout()) return;
    _syncSheetRoom(sheet);
    const sheetTop = _sheetTopOnScreen(sheet);
    const over = chip.getBoundingClientRect().bottom - (sheetTop - CHIP_GAP);
    if (over <= 0) return;
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    window.scrollBy({ top: over, behavior: reduce ? "instant" : "smooth" });
  }

  // ── The large layout's floating panel goes where it leaves the chip in view (ADR-105 §5, #1169) ──
  // Below two columns the citations float at the bottom (css/style.css). A chip the panel would cover there opens it at the
  // top, under the title row, instead (사용자 결정 2026-12-24): no room below the chapter and no scroll there. The handle at
  // the head's start drags it up or down (it lands on the nearer half), a press sends it to the other side, and the arrow
  // keys move it. The PM's defaults, awaiting the user (#1169): the place holds while it is open and the next open goes by
  // the chip again; a chip pressed while open that the panel covers sends it across; where it covers the chip on both
  // sides (a low window, a chip in the middle) it stands where it covers less.

  /** Whether the citations stand as the large layout's floating panel now. @param {HTMLElement} sheet */
  function _floating(sheet) {
    // Not while it fades out after a close: a drag let go or a press then moves nothing and says nothing
    return window.appHelpers.isLargeLayout() && _shownAsSheet(sheet) && !sheet.classList.contains("cite-sheet-closing");
  }

  /** Put the panel at the top or the bottom and return its top there. @param {HTMLElement} sheet @param {"top" | null} at */
  function _floatTopAt(sheet, at) {
    if (at) sheet.dataset.at = at;
    else delete sheet.dataset.at;
    return sheet.offsetTop;
  }

  /**
   * Place the floating panel for the chip it was opened from: where it is now (the bottom on a fresh open) unless it covers
   * the chip there, then across if that covers it less.
   * @param {HTMLElement} sheet
   * @param {HTMLElement | null} chip
   */
  function _placeFloat(sheet, chip) {
    if (!_floating(sheet)) return;
    _syncSheetRoom(sheet);   // the floating player bar's height: the panel stands clear of it
    const now = sheet.dataset.at === "top" ? "top" : null;
    if (!chip || !chip.isConnected) return;
    const r = chip.getBoundingClientRect();
    /** How much of the chip (and the gap around it) the panel covers there. @param {"top" | null} at */
    const covered = (at) => {
      // Where iOS moved the panel with the visible area (html.vv-shifted, known-issues §88): the top panel moves with the
      // top bar, the bottom one with the bars at the bottom, as drop-panel.js measures its place.
      const bars = window.appBars;
      const top = _floatTopAt(sheet, at) + (at ? bars?.barShift?.() ?? 0 : bars?.bottomBarShift?.() ?? 0);
      // Its height there: at the top, under a bar or a docked player, it is shorter (css/style.css), down to nothing in a
      // low window under a tall docked player: a place too short to read in is never the one that covers less.
      const h = sheet.offsetHeight;
      if (h < FLOAT_MIN_H) return Infinity;
      return Math.max(0, Math.min(r.bottom + CHIP_GAP, top + h) - Math.max(r.top - CHIP_GAP, top));
    };
    const here = covered(now);
    const other = now ? null : "top";
    _floatTopAt(sheet, here > 0 && covered(other) < here ? other : now);
  }

  /** Move the floating panel to the top or the bottom and say so. @param {HTMLElement} sheet @param {"top" | null} at */
  function _moveFloat(sheet, at) {
    const was = sheet.dataset.at === "top" ? "top" : null;
    _floatTopAt(sheet, at);
    if (was === at) return;
    if (sheet.offsetHeight < FLOAT_MIN_H) {   // no room there (under a tall docked player in a low window): stay
      _floatTopAt(sheet, was);
      return;
    }
    const name = document.getElementById("cite-sheet-title")?.textContent || "인용된 구절";
    window.announce?.(`${name}을 ${at ? "위로" : "아래로"} 옮겼습니다.`);
  }

  /** The handle: drag, press and the arrow keys (as the floating player bar's, ADR-100 §5). @param {HTMLElement} sheet */
  function _initFloatMove(sheet) {
    const move = document.getElementById("cite-sheet-move");
    if (!move) return;
    // The click a touch fires after a drag (iOS sends it a task or more later) is not a press (helpers.js dragClickGuard)
    const afterDrag = window.appHelpers.dragClickGuard();
    move.addEventListener("pointerdown", (e) => {
      if (!_floating(sheet) || e.button !== 0) return;
      afterDrag.down();
      const startY = e.clientY;
      // The inline translate replaces the html.vv-shifted one (iOS, known-issues §88): carry that shift along
      const bars = window.appBars;
      const shift = sheet.dataset.at === "top" ? bars?.barShift?.() ?? 0 : bars?.bottomBarShift?.() ?? 0;
      let dragging = false;
      move.setPointerCapture?.(e.pointerId);
      /** @param {PointerEvent} ev */
      const onMove = (ev) => {
        const dy = ev.clientY - startY;
        if (!dragging && Math.abs(dy) < 6) return;
        dragging = true;
        sheet.classList.add("cite-sheet-dragging");
        sheet.style.translate = `0 ${shift + dy}px`;
      };
      const onEnd = () => {
        move.removeEventListener("pointermove", onMove);
        move.removeEventListener("pointerup", onEnd);
        move.removeEventListener("pointercancel", onEnd);
        move.removeEventListener("lostpointercapture", onEnd);
        if (!dragging) return;
        if (!_floating(sheet)) {   // closed (Escape) or turned into another shape mid-drag: just let go
          sheet.classList.remove("cite-sheet-dragging");
          sheet.style.translate = "";
          return;
        }
        // The click this pointerup fires is not a press.
        afterDrag.dragged();
        const box = sheet.getBoundingClientRect();
        sheet.classList.remove("cite-sheet-dragging");
        sheet.style.translate = "";
        _moveFloat(sheet, box.top + box.height / 2 < window.innerHeight / 2 ? "top" : null);
      };
      move.addEventListener("pointermove", onMove);
      move.addEventListener("pointerup", onEnd);
      move.addEventListener("pointercancel", onEnd);
      move.addEventListener("lostpointercapture", onEnd);
    });
    move.addEventListener("click", () => {
      if (afterDrag.afterDrag() || !_floating(sheet)) return;
      _moveFloat(sheet, sheet.dataset.at === "top" ? null : "top");
    });
    move.addEventListener("keydown", (e) => {
      if (!_floating(sheet) || (e.key !== "ArrowUp" && e.key !== "ArrowDown")) return;
      e.preventDefault();
      _moveFloat(sheet, e.key === "ArrowUp" ? "top" : null);
    });
  }

  // Lifecycle (hidden toggle, rootClass remove, focus-trap cleanup, focus
  // restore) is owned by the controller; its onClose resets the drag-resize
  // inline styles (so the next open starts from the CSS default) + clears state.
  function closeCiteSheet() {
    _citeSheetOverlay?.close();
  }

  /** Wire up close button, back button, drag handle, ESC key, and `.cite-chip` click delegation. */
  function initCiteSheet() {
    const sheet = /** @type {HTMLElement | null} */ (document.getElementById("cite-sheet"));
    if (sheet) {
      // No scrim (body stays interactive); closeOnEsc off — the custom 2-step
      // Escape below steps expanded→list before closing (ADR-032). closeTransition
      // gives the sheet the same animated slide-out as the drawer: cleanup is
      // immediate, the panel hides after `.cite-sheet-closing` plays (500ms
      // fallback), and the drag-resized inline size resets *after* the slide so
      // the exit animates from wherever the user left it.
      _citeSheetOverlay = createOverlay({
        panel: sheet,
        rootClass: "cite-sheet-open",
        closeOnEsc: false,
        // The large layout's right panel beside the text without dimming it, so the reader goes on reading the verse it
        // was cited from. Below two columns (1180px) the bottom sheet instead, whatever the device or the way it is held:
        // the panel would cover the reading column (ADR-097 §5, ADR-105 §5; 사용자 2026-12-24 "화면 가로폭에 따라").
        // On a window two columns wide it can stand on the left too (ADR-104 §1): the handle leads its head.
        sidePanel: {
          cover: false,
          asSheet: () => !window.appHelpers.isTwoColumn(),
          dock: { id: "citations", get name() { return _sheetTitle; }, head: () => document.getElementById("cite-sheet-header") },
        },
        initialFocus: () => document.getElementById("cite-sheet-close"),
        onOpen: () => {
          if (_citeSheetCloseTimer) { clearTimeout(_citeSheetCloseTimer); _citeSheetCloseTimer = null; }
          // A cancelled exit sends no animationend: its listener would otherwise fire at the end of a later animation and
          // undo this open's place (#1169) or swallow the next close's end.
          if (_citeSheetCloseDone) { sheet.removeEventListener("animationend", _citeSheetCloseDone); _citeSheetCloseDone = null; }
          sheet.classList.remove("cite-sheet-closing"); // cancel any in-flight close anim
        },
        onClose: () => { _sheetState = null; _sheetRenderSeq++; },
        closeTransition: (panel, finalizeHide) => {
          panel.classList.add("cite-sheet-closing");
          if (_citeSheetCloseDone) panel.removeEventListener("animationend", _citeSheetCloseDone);
          const done = () => {
            if (_citeSheetCloseTimer) { clearTimeout(_citeSheetCloseTimer); _citeSheetCloseTimer = null; }
            panel.removeEventListener("animationend", done);
            if (_citeSheetCloseDone === done) _citeSheetCloseDone = null;
            finalizeHide(); // no-op if reopened (seq guard)
            panel.classList.remove("cite-sheet-closing", "cite-sheet-dragging");
            panel.style.height = "";
            panel.style.width = "";
            panel.style.translate = "";
            delete panel.dataset.at;   // the next open places the floating panel by its chip again (#1169)
          };
          _citeSheetCloseDone = done;
          panel.addEventListener("animationend", done, { once: true });
          _citeSheetCloseTimer = setTimeout(done, 500); // fallback, past the large layout's 0.4s slide
        },
      });
    }
    // The sheet's size (a drag, a window resize) and the floating player bar's (shown, hidden, another height) move its top
    if (sheet && typeof ResizeObserver === "function") {
      const ro = new ResizeObserver(() => {
        _syncSheetRoom(sheet);
        // A player docked (or grown) while the panel stands at the top can leave it too short there: it goes down
        if (_floating(sheet) && sheet.dataset.at === "top" && sheet.offsetHeight < FLOAT_MIN_H) _moveFloat(sheet, null);
      });
      ro.observe(sheet);
      const bar = document.getElementById("audio-sheet");
      if (bar) ro.observe(bar);
    }
    document.getElementById("cite-sheet-close")?.addEventListener("click", closeCiteSheet);
    const backBtn = document.getElementById("cite-sheet-back");
    // The chevron comes from the header icon spec (helpers.js headerIcon) — index.html keeps no static copy of it.
    backBtn?.appendChild(headerIcon(HEADER_ICON_PATHS.back));
    backBtn?.addEventListener("click", backToList);
    _initSheetDrag();
    _initSheetResize();
    if (sheet) _initFloatMove(sheet);

    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        // The 글자, settings and profile-editor popovers hang over the sheet's panel: app.js closes them first, the sheet on the next
        // Escape (ADR-101 §6, ADR-092 §3)
        if (window.typePopoverOpen?.() || window.settingsPopoverOpen?.() || window.profileEditOpen?.()) return;
        const sheet = document.getElementById("cite-sheet");
        // With a panel on each side open, one Escape closes one: the one focus is in, else the one opened last (ADR-104 §10)
        if (sheet && !sheet.hidden && window.appOverlay.escClaims(sheet)) {
          e.stopPropagation();
          // In expanded ref view, Esc steps back to the compact list first
          // before closing — mirrors the visual nav stack the back button
          // exposes.
          if (_sheetState && _sheetState.expandedRefIndex !== null) {
            backToList();
            return;
          }
          closeCiteSheet();
          return;
        }
        const tt = document.getElementById("note-tooltip");
        if (tt && !tt.hidden) {
          e.stopPropagation();
          closeNoteTooltip();
        }
        return;
      }
      if (e.key === "Tab") {
        _tabAroundNoteTooltip(e);
        return;
      }
      // Enter / Space activates a focused cite chip or note anchor (both are
      // span role=button and need manual key handling; a native <button> would
      // do this for us). With the setting off a note anchor is plain text and
      // takes no focus; the check below is a guard should one keep it anyway.
      if (e.key === "Enter" || e.key === " ") {
        const target = e.target;
        if (!(target instanceof HTMLElement)) return;
        if (target.classList.contains("cite-chip")) {
          e.preventDefault();
          const src = target.getAttribute("data-cite-src");
          if (!src) return;
          const parallels = _parseParallelsAttr(target.getAttribute("data-cite-parallels"));
          const tradition = target.getAttribute("data-cite-tradition") || null;
          _markCoachmarkSeen();
          openCiteSheet(src, parallels, tradition, target);
        } else if (target.classList.contains("note-anchor") && _citesShown()) {
          e.preventDefault();
          openNoteTooltip(target, "", target.getAttribute("data-note-body") || "");
        }
      }
    });

    // Delegated click: cite chips → sheet, note anchors → tooltip, outside → close.
    document.body.addEventListener("click", (e) => {
      const target = e.target;
      // Element, not HTMLElement: a click on an icon lands on its <svg> or <path> (SVGElement), and is still a click
      // outside the tooltip (known-issues §73).
      if (!(target instanceof Element)) return;

      // Cite chip
      const chip = target.closest(".cite-chip");
      if (chip instanceof HTMLElement) {
        const src = chip.getAttribute("data-cite-src");
        if (!src) return;
        const parallels = _parseParallelsAttr(chip.getAttribute("data-cite-parallels"));
        const tradition = chip.getAttribute("data-cite-tradition") || null;
        _markCoachmarkSeen();
        openCiteSheet(src, parallels, tradition, chip);
        return;
      }

      // Note anchor — only while the setting is on. Off, a word anchor is plain text (setNoteAnchorsActive): a click
      // on it is a click on the text and falls through to the outside-click close below.
      const noteBtn = target.closest(".note-anchor");
      if (noteBtn instanceof HTMLElement && _citesShown()) {
        openNoteTooltip(noteBtn, "", noteBtn.getAttribute("data-note-body") || "");
        return;
      }

      // Click outside any open tooltip → close it. Focus goes back to the anchor unless the click focused a control or
      // a panel it opened took focus (_outsideClickReturnsFocus, known-issues §73).
      const tt = document.getElementById("note-tooltip");
      if (tt && !tt.hidden && !tt.contains(target)) {
        const back = _outsideClickReturnsFocus({
          active: document.activeElement, body: document.body, anchor: _currentNoteAnchor, tooltip: tt, target,
        });
        if (back) closeNoteTooltip();
        else hideNoteTooltip();
      }
    });
  }

  // ── First-use coachmark ────────────────────────────────────────────────

  function _markCoachmarkSeen() {
    try { localStorage.setItem(COACHMARK_KEY, "1"); } catch (_) {}
    const existing = document.getElementById("cite-coachmark");
    if (existing) existing.remove();
    if (_coachmarkTimer !== null) {
      clearTimeout(_coachmarkTimer);
      _coachmarkTimer = null;
    }
  }

  /**
   * Show a one-time floating banner pointing out the cite chips.
   * No-op if: coachmark already seen, cites toggle is OFF, no chip in DOM,
   * banner is already showing.
   */
  function maybeShowCoachmark() {
    try {
      if (localStorage.getItem(COACHMARK_KEY) === "1") return;
    } catch (_) { /* localStorage unavailable → skip silently */ return; }
    if (!_citesShown()) return;
    if (!document.querySelector(".cite-chip")) return;
    if (document.getElementById("cite-coachmark")) return;

    const banner = el("div", {
      id: "cite-coachmark",
      role: "status",
      "aria-live": "polite",
    });
    banner.appendChild(el("span", { className: "cite-coachmark-text" },
      "회색 인용 출처 버튼을 누르면 인용 본문이 시트로 열려요."));
    const closeBtn = el("button", {
      type: "button",
      className: "cite-coachmark-close",
      "aria-label": "안내 닫기",
    }, "×");
    closeBtn.addEventListener("click", _markCoachmarkSeen);
    banner.appendChild(closeBtn);
    document.body.appendChild(banner);

    _coachmarkTimer = /** @type {any} */ (setTimeout(_markCoachmarkSeen, COACHMARK_AUTO_DISMISS_MS));
  }

  return {
    _computeCiteShowPositions,
    _citedChapters,   // test seam — tests/unit/citations.test.js
    _selectVerses,   // test seam — tests/unit/citations.test.js
    _findRelocated,   // test seam — tests/unit/citations{,.data}.test.js
    _noteTooltipTabTarget,   // test seam — tests/unit/citations.test.js
    _outsideClickReturnsFocus,   // test seam — tests/unit/citations.test.js
    chipText,
    buildCiteChip,
    wrapNoteAnchorsInArticle,
    setNoteAnchorsActive,
    openCiteSheet,
    closeCiteSheet,
    openNoteTooltip,
    closeNoteTooltip,
    hideNoteTooltip,
    initCiteSheet,
    maybeShowCoachmark,
  };
})();

// ESM module marker (ADR-019)
export {};
