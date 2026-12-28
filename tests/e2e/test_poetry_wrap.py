"""E2E: 운문의 행은 첫 줄을 반 글자 들여 쓰고 띄어쓰기 자리에서 줄을 바꾸며, 화면 끝에서 넘어간 줄은 들여 쓰지 않는다(ADR-053, ADR-054).

줄마다 첫 글자의 자리를 글자 하나씩 재어(`Range.getClientRects`) 같은 높이의 글자를 한 줄로 묶는다.
자리는 운문 행 상자의 왼쪽 끝에서 잰 값이다. 절 번호 자리는 2rem, 반 글자는 본문 글자 크기의 절반(0.5em)이다.
"""
import base64
import json
from pathlib import Path

import pytest

from .conftest import BASE_URL, CLEAR_APP_STORAGE, IPHONE_UA

# Rendered lines of each matched element: [{text, x}], x from the element's box left. Characters inside the verse
# number, ¶ and ◯ are text but sit in the gutter or after the line, so they do not set where a line starts.
LINES = r"""(sel) => [...document.querySelectorAll(sel)].map(span => {
  const chars = [];
  const walker = document.createTreeWalker(span, NodeFilter.SHOW_TEXT);
  let n;
  while ((n = walker.nextNode())) {
    const mark = !!n.parentElement.closest('.verse-num, .versicle-mark, .responsory-mark');
    for (let i = 0; i < n.data.length; i++) {
      if (n.data[i] === '\u2060') continue;
      const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1);
      // A space where the line breaks has no width but still sits at the end of its line.
      const rects = [...r.getClientRects()];
      const rect = rects.find(x => x.width > 0) || rects[0];
      if (rect) chars.push({ c: n.data[i], x: rect.left, y: rect.top + rect.height / 2, mark });
    }
  }
  // The text makes the lines. A mark (¶, ℟) is raised and drawn in the screen font, whose box may sit off the text's middle
  // by more than the tolerance on a device font (ADR-101 §3), so it joins the nearest line and never starts one.
  const lines = [];
  for (const ch of chars) {
    if (!ch.mark && !lines.find(l => Math.abs(l.y - ch.y) < 6)) lines.push({ y: ch.y, text: '', x: null });
  }
  for (const ch of chars) {
    const line = ch.mark
      ? lines.reduce((a, l) => (!a || Math.abs(l.y - ch.y) < Math.abs(a.y - ch.y) ? l : a), null)
      : lines.find(l => Math.abs(l.y - ch.y) < 6);
    if (!line) continue;
    line.text += ch.c;
    if (!ch.mark && ch.c.trim() && line.x === null) line.x = ch.x;
  }
  const box = span.getBoundingClientRect();
  const num = span.querySelector('.verse-num, .versicle-mark');
  // The glyph inside the gutter box: an inline box that inherits the first line's -1em draws it a letter further left.
  // The verse number is generated text (::before) a Range cannot reach, so its own first-line indent stands in for it.
  let glyphLeft = null;
  if (num && num.matches('.versicle-mark')) {
    const g = document.createRange(); g.selectNodeContents(num);
    glyphLeft = g.getClientRects()[0].left - box.left;
  }
  return {
    glyphLeft, numIndent: num ? getComputedStyle(num).textIndent : null,
    em: parseFloat(getComputedStyle(span).fontSize),
    rem: parseFloat(getComputedStyle(document.documentElement).fontSize),
    numLeft: num ? num.getBoundingClientRect().left - box.left : null,
    overflow: span.scrollWidth > span.clientWidth + 0.5,
    lines: lines.map(l => ({ text: l.text, x: l.x === null ? null : l.x - box.left })),
  };
})"""


def _phone(browser, width=390, font=18):
    ctx = browser.new_context(viewport={"width": width, "height": 844}, is_mobile=True, has_touch=True,
                              user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE + f"localStorage.setItem('bible-font-size', '{font}');")
    return ctx


def _open(ctx, path, ready):
    page = ctx.new_page()
    page.goto(f"{BASE_URL}{path}")
    page.wait_for_selector(ready, timeout=20_000)
    page.evaluate("document.fonts.ready")
    return page


def _assert_breaks_at_spaces(span, where):
    """Every line break falls on a space. The space is counted on the line it was measured on: after a `.quote-run`
    box it may sit at the start of the next line, where it takes no width."""
    for prev, line in zip(span["lines"], span["lines"][1:]):
        assert prev["text"].endswith(" ") or line["text"].startswith(" "), ("a line broke inside a word", where, span)


def _assert_first_line_indented(span, where):
    """The line's first line starts half a letter in from the text edge (2rem + 0.5em) — ADR-054."""
    assert span["lines"][0]["x"] == pytest.approx(2 * span["rem"] + 0.5 * span["em"], abs=0.6), (where, span)


def _assert_wrapped_lines_at_text_edge(span, where):
    """Every line wrapped by the screen starts at the text edge, right after the verse-number gutter (2rem)."""
    want = 2 * span["rem"]
    for line in span["lines"][1:]:
        assert line["x"] == pytest.approx(want, abs=0.6), (where, span)
    assert not span["overflow"], (where, span)


def test_wrapped_psalm_line_keeps_the_word(browser):
    """시편 23:4의 첫 행은 휴대폰에서 "지날지라도"가 통째로 다음 줄로 간다. 행의 첫 줄은 반 글자 들여 쓰고, 넘어간 줄은
    들여 쓰지 않아 새 행과 구별된다(ADR-054). 절 번호는 왼쪽 끝 그대로다.

    글자 단위로 줄을 바꿀 때는 "도" 한 글자만 넘어가 따로 된 행처럼 보였다.
    """
    ctx = _phone(browser)
    try:
        page = _open(ctx, "/ps/23", ".verse-poetry[data-vref='4a']")
        [span] = page.evaluate(LINES, ".verse-poetry[data-vref='4a']")
    finally:
        ctx.close()
    texts = [line["text"].strip() for line in span["lines"]]
    assert texts == ["나 비록 음산한 죽음의 골짜기를", "지날지라도"], span
    assert span["numLeft"] == pytest.approx(0, abs=0.6), span
    assert span["numIndent"] == "0px", span
    _assert_first_line_indented(span, "first line")
    _assert_wrapped_lines_at_text_edge(span, "ps 23:4a")


def test_long_liturgical_psalm_lines_wrap_at_spaces_without_overflow(browser):
    """가장 긴 전례시편의 행(20:6)도 폭 320px, 글자 24px에서 띄어쓰기 자리에서만 줄을 바꾸고 화면을 넘지 않는다."""
    ctx = _phone(browser, width=320, font=24)
    try:
        page = _open(ctx, "/lps/20", ".chapter-text .verse-poetry")
        spans = page.evaluate(LINES, ".chapter-text .verse-poetry")
        width_ok = page.evaluate("() => document.documentElement.scrollWidth <= innerWidth")
    finally:
        ctx.close()
    assert width_ok
    wrapped = [s for s in spans if len(s["lines"]) > 1]
    assert len(wrapped) >= 5, len(wrapped)
    for span in spans:
        _assert_wrapped_lines_at_text_edge(span, "lps 20")
        _assert_breaks_at_spaces(span, "lps 20")


@pytest.mark.parametrize("path, vref, width, font, word", [
    ("/isa/1", "26c", 390, 18, "마을’이라"),        # 그제야 너는 ‘정의의 도시, 성실한 마을’이라 불릴 것이다.
    ("/isa/61", "3e", 390, 18, "숲’이라"),
    ("/wis/18", "24c", 390, 18, "하느님’이라는"),
    ("/isa/61", "6b", 320, 24, "봉사자’라"),
])
def test_quote_stays_with_its_particle(browser, path, vref, width, font, word):
    """따옴표가 두 글자 사이에 있으면 그 두 글자와 같은 줄에 있다(ADR-053 §2). 브라우저는 한국어 사이의 따옴표 앞뒤에서 줄을
    바꿀 수 있어, 띄어쓰기 자리에서만 줄을 바꿔도 "‘구원’" / "이라"처럼 낱말이 나뉘었다. 따옴표와 양옆 글자를 줄바꿈하지 않는
    상자(`.quote-run`)로 묶는다(helpers.js wrapQuoteRuns). 고른 행과 폭은 묶기 전에 이 기기의 글꼴로 따옴표 옆에서 줄이 바뀌던 곳이다."""
    ctx = _phone(browser, width=width, font=font)
    sel = f".chapter-text .verse-poetry[data-vref='{vref}']"
    try:
        page = _open(ctx, path, sel)
        [span] = page.evaluate(LINES, sel)
    finally:
        ctx.close()
    assert len(span["lines"]) >= 2, span   # the line still wraps here
    assert any(word in line["text"] for line in span["lines"]), (word, span)
    _assert_breaks_at_spaces(span, f"{path} {vref}")
    _assert_wrapped_lines_at_text_edge(span, f"{path} {vref}")


# 선창 끝의 ◯ 가 마지막 낱말과 같은 줄에 있는가 — ◯ 마다 그 행에서 ◯ 앞의 마지막 글자와 세로 가운데를 견준다. 행 전체에서
# 찾으므로 ◯ 상자(`.responsory-hold`)가 글자를 담지 못해도 상자 밖의 글자와 견준다. 글자가 없으면 실패로 돌려준다.
MARK_ON_WORD_LINE = r"""(sel) => [...document.querySelectorAll(sel)].map(m => {
  const line = m.closest('.verse, .lect-gloria-line');
  const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
  let n, last = null;
  while ((n = walker.nextNode()) && !m.contains(n)) {
    if (n.parentElement.closest('.verse-num, .versicle-mark')) continue;
    for (let i = n.data.length - 1; i >= 0; i--) if (n.data[i].trim() && n.data[i] !== '\u2060') { last = [n, i]; break; }
  }
  const key = line.dataset.vkey || 'gloria';
  if (!last) return { key, same: false };
  const r = document.createRange(); r.setStart(last[0], last[1]); r.setEnd(last[0], last[1] + 1);
  const a = r.getClientRects()[0], b = m.getBoundingClientRect();
  return { key, same: Math.abs((a.top + a.height / 2) - (b.top + b.height / 2)) < 6 };
})"""


@pytest.mark.parametrize("path,width,font", [("/lps/20", 390, 18), ("/lps/104", 390, 18), ("/lps/99", 320, 24)])
def test_responsory_mark_stays_with_the_last_word(browser, path, width, font):
    """선창 끝의 ◯는 마지막 낱말과 같은 줄에 있다(ADR-053 §2). 띄어쓰기 자리에서만 줄을 바꾸면 ◯ 앞의 공백에서
    줄이 바뀌어 ◯만 다음 줄로 넘어갈 수 있다(기본 글자 크기의 휴대폰에서 20:5와 104:24). 그 공백은 줄바꿈 없는 공백으로
    그리고, 복사하면 보통 공백이다(`test_copy.py`의 「… ◯」). 99:8의 "대답해주셨습니다. ◯"는 폭 320px에 글자 24px에서 한 줄보다
    길어, ◯ 혼자가 아니라 마지막 글자와 함께 넘어간다(◯ 상자, 2026-11-24)."""
    ctx = _phone(browser, width=width, font=font)
    try:
        page = _open(ctx, path, ".chapter-text .responsory-mark")
        marks = page.evaluate(MARK_ON_WORD_LINE, ".chapter-text .responsory-mark")
    finally:
        ctx.close()
    assert marks
    assert [m["key"] for m in marks if not m["same"]] == []


def test_gloria_mark_stays_with_the_last_word(browser):
    """영광송의 ◯도 "성령께"와 같은 줄에 있다. 영광송은 ◯ 앞에 공백이 없는데, ◯는 기호라 브라우저가 그 앞에서 줄을 바꿀 수
    있다(글자 24px의 폭 390px 휴대폰). ◯ 앞의 낱말 잇기 문자(U+2060)가 막는다."""
    ctx = _phone(browser, width=390, font=24)
    try:
        page = _open(ctx, "/lectionary/2026-06-14", ".lect-gloria .responsory-mark")
        marks = page.evaluate(MARK_ON_WORD_LINE, ".lect-gloria .responsory-mark")
    finally:
        ctx.close()
    assert len(marks) == 1 and marks[0]["same"], marks


# 운문의 행이 어느 글자 옆에서나 줄을 바꿀 수 있게 한다(`line-break: anywhere`). 줄바꿈 없는 공백(U+00A0)과 낱말 잇기
# 문자(U+2060)도 막지 못하는 줄바꿈이다. 앱의 CSP는 끼워 넣은 스타일을 막으므로 컨텍스트가 CSP를 건너뛴다.
_BREAK_ANYWHERE = ".verse-poetry, .lect-gloria-line { line-break: anywhere; }"
_MARK_HELD = r"""() => [...document.querySelectorAll('.responsory-mark')].map(m => {
  const hold = m.parentElement;
  return hold.classList.contains('responsory-hold') && getComputedStyle(hold).whiteSpace === 'nowrap'
    ? hold.textContent.replace(/⁠/g, '') : null;
})"""


@pytest.mark.parametrize("width", [310, 358, 406])
def test_responsory_mark_is_held_even_where_the_browser_breaks_anywhere(browser, width):
    """◯와 그 앞의 마지막 글자는 줄바꿈하지 않는 상자(`.responsory-hold`)에 함께 들어 있어(helpers.js holdResponsoryMarks),
    브라우저가 어느 자리에서 줄을 바꾸든 ◯가 혼자 다음 줄로 가지 않는다(ADR-053 §2). 아이폰의 Safari는 "경배하여라."와 그 뒤의
    줄바꿈 없는 공백 사이에서 줄을 바꿔 ◯만 넘겼다(2026-11-24, 전례시편 96:9와 11). Chromium에서는 그 공백이 막아 재현되지
    않으므로, 어느 글자 옆에서나 줄을 바꾸게 해서 시험한다. 상자가 없으면 고른 폭마다 ◯가 혼자 넘어간다(310px에서 영광송 포함
    다섯 곳). 2026-11-24 전례독서는 시편 96편과 영광송이다."""
    ctx = browser.new_context(viewport={"width": width, "height": 844}, is_mobile=True, has_touch=True,
                              user_agent=IPHONE_UA, bypass_csp=True)
    ctx.add_init_script(CLEAR_APP_STORAGE + "localStorage.setItem('bible-font-size', '18');")
    try:
        page = _open(ctx, "/lectionary/2026-11-24", ".lect-gloria .responsory-mark")
        page.add_style_tag(content=_BREAK_ANYWHERE)
        held = page.evaluate(_MARK_HELD)
        marks = page.evaluate(MARK_ON_WORD_LINE, ".chapter-text .responsory-mark, .lect-gloria .responsory-mark")
    finally:
        ctx.close()
    assert len(held) == 14 and None not in held, held   # 시편 96편 13곳과 영광송
    assert "라.\u00a0◯" in held and "께◯" in held, held   # 96:9 "경배하여라.", 영광송 "성령께"
    assert len(marks) == 14 and all(m["same"] for m in marks), marks


# 운문 행의 따옴표마다, 공백이 아닌 옆 글자가 다른 줄에 있는 곳 — [행의 열쇠, 따옴표 둘레의 글자]. 절 번호, ¶, ◯는 줄 밖이라 뺀다.
_QUOTE_SPLITS = r"""() => {
  const out = [];
  for (const span of document.querySelectorAll('.lect-reading .verse-poetry')) {
    const chars = [];
    const walker = document.createTreeWalker(span, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.parentElement.closest('.verse-num, .versicle-mark, .pilcrow, .responsory-mark')) continue;
      for (let i = 0; i < n.data.length; i++) {
        const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1);
        const rects = [...r.getClientRects()];
        const rect = rects.find(x => x.width > 0) || rects[0];
        // A character with no box keeps its place, so the ones on either side of it are not taken for neighbours.
        chars.push({ c: n.data[i], y: rect ? rect.top + rect.height / 2 : null });
      }
    }
    chars.forEach((q, i) => {
      if (!'‘’“”\'"'.includes(q.c) || q.y === null) return;
      for (const nb of [chars[i - 1], chars[i + 1]]) {
        if (nb && nb.y !== null && /\S/.test(nb.c) && Math.abs(nb.y - q.y) > 6) {
          out.push([span.dataset.vkey, chars.slice(Math.max(0, i - 4), i + 4).map(c => c.c).join('')]);
        }
      }
    });
  }
  return out;
}"""


@pytest.mark.parametrize("width", [360, 366, 374])
def test_quote_after_a_space_is_held_even_where_the_browser_breaks_anywhere(browser, width):
    """공백이 한쪽에 있는 따옴표도 다른 쪽 글자와 줄바꿈하지 않는 상자(`.quote-run`)에 함께 들어 있어(helpers.js quoteRuns),
    브라우저가 어느 자리에서 줄을 바꾸든 따옴표가 그 글자와 다른 줄로 가지 않는다(ADR-053 §2). 아이폰의 Safari는 전례시편
    96:10의 "주 앞에서 “주님이"를 여는 따옴표 뒤에서 나눠 따옴표를 줄 끝에 남겼다(2026-11-24, known-issues §79). Chromium에서는
    재현되지 않으므로, 어느 글자 옆에서나 줄을 바꾸게 해서 시험한다. 상자가 없으면 고른 폭마다 "“"와 "주"가 다른 줄에 있다."""
    ctx = browser.new_context(viewport={"width": width, "height": 844}, is_mobile=True, has_touch=True,
                              user_agent=IPHONE_UA, bypass_csp=True)
    ctx.add_init_script(CLEAR_APP_STORAGE + "localStorage.setItem('bible-font-size', '18');")
    try:
        page = _open(ctx, "/lectionary/2026-11-24", ".lect-gloria .responsory-mark")
        page.add_style_tag(content=_BREAK_ANYWHERE)
        runs = page.evaluate("""() => [...document.querySelectorAll('.lect-reading .verse-poetry .quote-run')]
          .filter(r => getComputedStyle(r).whiteSpace === 'nowrap').map(r => r.textContent)""")
        splits = page.evaluate(_QUOTE_SPLITS)
    finally:
        ctx.close()
    assert "“주" in runs and ".”고" in runs, runs   # 96:10 "주 앞에서 “주님이 왕이시다.”고"
    assert splits == [], splits


# 전례시편 99:8 선창 줄의 검색 강조와 ◯ 상자 — [강조 글자, 왼쪽 안쪽 여백, 오른쪽 안쪽 여백, 상자 안인가], 줄이 칸을 넘는가.
_HIGHLIGHT_HELD = r"""() => {
  const span = document.querySelector(".chapter-text .verse-poetry[data-vref='8a']");
  const marks = [...span.querySelectorAll('mark.search-highlight')].map(m => {
    const cs = getComputedStyle(m);
    return [m.textContent, cs.paddingLeft, cs.paddingRight, !!m.closest('.responsory-hold')];
  });
  return { marks, over: span.scrollWidth > span.clientWidth + 0.5 };
}"""


def test_search_highlight_before_the_mark_is_cut_so_the_box_holds_one_letter(browser):
    """◯ 바로 앞의 낱말을 검색어로 강조해 열면, 강조를 둘로 나눠 ◯ 상자는 강조의 마지막 글자만 담는다(helpers.js
    holdResponsoryMarks). 강조를 통째로 담으면 폭 320px에 글자 24px에서 "대답해주셨습니다. ◯"가 줄바꿈하지 않는 상자째
    본문 칸을 2px 넘었다(2026-11-24 리뷰). 나뉜 두 강조는 맞닿는 쪽의 안쪽 여백이 없어 하나로 보인다."""
    ctx = _phone(browser, width=320, font=24)
    try:
        page = _open(ctx, "/lps/99?hl=%EB%8C%80%EB%8B%B5%ED%95%B4%EC%A3%BC%EC%85%A8%EC%8A%B5%EB%8B%88%EB%8B%A4",
                     ".chapter-text mark.search-highlight")
        got = page.evaluate(_HIGHLIGHT_HELD)
        marks = page.evaluate(MARK_ON_WORD_LINE, ".chapter-text .verse-poetry[data-vref='8a'] .responsory-mark")
    finally:
        ctx.close()
    assert got["marks"] == [["대답해주셨습니", "1px", "0px", False], ["다", "0px", "1px", True]], got
    assert not got["over"], got
    assert len(marks) == 1 and marks[0]["same"], marks


def test_search_highlight_split_by_a_quote_run_is_cut_too(browser):
    """강조한 낱말 안에 따옴표가 있어 따옴표 묶음이 강조를 여러 조각으로 나눠도, 강조를 둘로 나눠 ◯ 상자는 마지막 글자만 담는다
    (helpers.js holdResponsoryMarks, 2026-11-24 리뷰). 강조를 통째로 담으면 폭 320px에 글자 24px에서 줄이 본문 칸을 넘을 수 있다.
    실데이터에는 ◯ 앞의 낱말 안에 따옴표가 있는 줄이 없어, 99:8의 선창을 "… 대답해‘주’셨습니다."로 바꿔 그린다."""
    root = Path(__file__).resolve().parents[2] / "data"
    chapter = json.loads((root / "bible" / "lps-99.json").read_text(encoding="utf-8"))
    [v8] = [v for v in chapter["verses"] if v["number"] == 8]
    assert v8["segments"][0]["text"] == "주, 우리 하느님, 그들에게 대답해주셨습니다.", v8
    v8["segments"][0]["text"] = "주, 우리 하느님, 그들에게 대답해‘주’셨습니다."
    ctx = _phone(browser, width=320, font=24)
    try:
        ctx.route("**/data/bible/lps-99.json", lambda route: route.fulfill(json=chapter))
        page = _open(ctx, "/lps/99?hl=%EB%8C%80%EB%8B%B5%ED%95%B4%E2%80%98%EC%A3%BC%E2%80%99%EC%85%A8%EC%8A%B5%EB%8B%88%EB%8B%A4",
                     ".chapter-text mark.search-highlight")
        got = page.evaluate(_HIGHLIGHT_HELD)
        marks = page.evaluate(MARK_ON_WORD_LINE, ".chapter-text .verse-poetry[data-vref='8a'] .responsory-mark")
    finally:
        ctx.close()
    assert [m[0] for m in got["marks"]] == ["대답해‘주’셨습니", "다"] and got["marks"][-1][3], got
    assert not got["over"], got
    assert len(marks) == 1 and marks[0]["same"], marks


# 전례독서 시편 슬롯의 104:35 줄들 — [보이는 글자, ◯나 ◯ 상자가 있는가].
_PSALM_104_35 = """() => [...document.querySelectorAll(".lect-reading[data-slot='psalm'] .verse[data-vkey^='35/']")]
  .map((s) => [s.textContent, !!s.querySelector('.responsory-mark, .responsory-hold')])"""


def test_half_verse_cut_gives_back_the_space_before_a_dropped_mark(browser):
    """반절의 뒷줄을 버려 선창 줄이 마지막 줄로 남으면 ◯는 지워지고(lectionary.js trimHalfVerses), ◯를 붙잡던 줄바꿈 없는 공백도
    보통 공백으로 돌아간다. 줄 끝의 줄바꿈 없는 공백은 보통 공백과 달리 폭을 차지해 마지막 낱말을 다음 줄로 밀 수 있다.
    ◯와 마지막 글자를 함께 넣은 상자(`.responsory-hold`)도 풀려 글자만 남는다.
    실데이터의 전례시편 반절은 앞줄을 버리는 104:35하 하나뿐이라, 반절 표와 독서 표를 104:35상으로 바꿔 그린다(2025-06-08)."""
    root = Path(__file__).resolve().parents[2] / "data" / "lectionary"
    halves = json.loads((root / "half-verses.json").read_text(encoding="utf-8"))
    [entry] = [e for e in halves["entries"] if (e["bookId"], e["chapter"], e["verse"]) == ("lps", 104, 35)]
    entry.update(half="a", line=1, text=None)   # 상: 첫 줄(선창)까지
    readings = (root / "eucharist-readings.json").read_text(encoding="utf-8")
    assert '"verseSpec": "24-34,35b"' in readings
    readings = readings.replace('"verseSpec": "24-34,35b"', '"verseSpec": "24-34,35a"').replace(
        '"verseSpec": "1-9,24,35b"', '"verseSpec": "1-9,24,35a"')
    ctx = browser.new_context(service_workers="block")
    ctx.add_init_script(CLEAR_APP_STORAGE)
    try:
        ctx.route("**/data/lectionary/half-verses.json", lambda route: route.fulfill(json=halves))
        ctx.route("**/data/lectionary/eucharist-readings.json",
                  lambda route: route.fulfill(body=readings, content_type="application/json"))
        page = _open(ctx, "/lectionary/2025-06-08", ".lect-reading[data-slot='psalm'] .chapter-text .verse")
        lines = page.evaluate(_PSALM_104_35)
    finally:
        ctx.close()
    assert [text.replace("\u2060", "").strip() for text, _ in lines] == ["악인들아, 이 세상에서 영원히 사라져 버려라."], lines
    [(text, has_mark)] = lines
    assert not has_mark and text.endswith(" ") and "\u00a0" not in text, lines


def test_half_verse_cut_inside_a_note_anchor_split_by_a_quote_run(browser):
    """따옴표 묶음 상자(`.quote-run`)가 어절 주석의 글자를 여러 조각으로 나눠도, 반절 경계가 주석 안의 조각 첫머리에 떨어지면
    주석을 풀고 경계에서 자른다(lectionary.js cutLineText). 조각 첫머리를 주석의 시작으로 보면 버릴 쪽 글자가 주석째 남았다.
    실데이터에는 없는 경우라 104:35의 첫 줄에 따옴표와 주석을 넣고, 경계 문구를 그 묶음 첫 글자부터로 바꿔 그린다(2025-06-08)."""
    root = Path(__file__).resolve().parents[2] / "data"
    halves = json.loads((root / "lectionary" / "half-verses.json").read_text(encoding="utf-8"))
    [entry] = [e for e in halves["entries"] if (e["bookId"], e["chapter"], e["verse"]) == ("lps", 104, 35)]
    entry.update(half="b", line=1, text="원’히 사라져 버려라.")   # 하: 첫 줄의 이 문구부터
    chapter = json.loads((root / "bible" / "lps-104.json").read_text(encoding="utf-8"))
    [v35] = [v for v in chapter["verses"] if v["number"] == 35]
    v35["segments"][0]["text"] = "악인들아, 이 세상에서 ‘영원’히 사라져 버려라."
    v35["notes"] = [{"anchor": "‘영원’히 사라져", "body": "꾸민 주석"}]
    ctx = browser.new_context(service_workers="block")
    ctx.add_init_script(CLEAR_APP_STORAGE)
    try:
        ctx.route("**/data/lectionary/half-verses.json", lambda route: route.fulfill(json=halves))
        ctx.route("**/data/bible/lps-104.json", lambda route: route.fulfill(json=chapter))
        page = _open(ctx, "/lectionary/2025-06-08", ".lect-reading[data-slot='psalm'] .chapter-text .verse")
        lines = page.evaluate(_PSALM_104_35)
        notes = page.evaluate("""() => [...document.querySelectorAll(
          ".lect-reading[data-slot='psalm'] .verse[data-vkey^='35/'] .note-anchor")].length""")
    finally:
        ctx.close()
    assert [text.replace("⁠", "").replace(" ", " ").strip() for text, _ in lines] == [
        "원’히 사라져 버려라. ◯", "내 영혼아, 주님을 찬미하여라. 알렐루야!"], lines
    assert notes == 0, lines   # 반쪽 어절에 온전한 어절의 주석 단추가 남지 않는다


def test_half_verse_cut_at_a_piece_inside_the_mark_box_keeps_the_last_word(browser):
    """반절 경계가 ◯ 상자(`.responsory-hold`) 안의 두 번째 글자 조각 첫머리에 떨어지면, 그 조각 앞에서 자른다(lectionary.js
    cutLineText). 상자 전체 앞에서 자르면 상자에 든 마지막 낱말까지 지웠다(2026-11-24 리뷰). 마지막 낱말에 따옴표가 있으면 따옴표
    묶음이 상자의 첫 조각이 되므로, 104:35의 첫 줄을 "… 버‘려’라."로 바꾸고 상(上)의 경계 문구를 "버‘려’라"로 그린다(2025-06-08)."""
    root = Path(__file__).resolve().parents[2] / "data"
    halves = json.loads((root / "lectionary" / "half-verses.json").read_text(encoding="utf-8"))
    [entry] = [e for e in halves["entries"] if (e["bookId"], e["chapter"], e["verse"]) == ("lps", 104, 35)]
    entry.update(half="a", line=1, text="버‘려’라")   # 상: 첫 줄의 이 문구까지
    readings = (root / "lectionary" / "eucharist-readings.json").read_text(encoding="utf-8")
    readings = readings.replace('"verseSpec": "24-34,35b"', '"verseSpec": "24-34,35a"').replace(
        '"verseSpec": "1-9,24,35b"', '"verseSpec": "1-9,24,35a"')
    chapter = json.loads((root / "bible" / "lps-104.json").read_text(encoding="utf-8"))
    [v35] = [v for v in chapter["verses"] if v["number"] == 35]
    v35["segments"][0]["text"] = "악인들아, 이 세상에서 영원히 사라져 버‘려’라."
    ctx = browser.new_context(service_workers="block")
    ctx.add_init_script(CLEAR_APP_STORAGE)
    try:
        ctx.route("**/data/lectionary/half-verses.json", lambda route: route.fulfill(json=halves))
        ctx.route("**/data/lectionary/eucharist-readings.json",
                  lambda route: route.fulfill(body=readings, content_type="application/json"))
        ctx.route("**/data/bible/lps-104.json", lambda route: route.fulfill(json=chapter))
        page = _open(ctx, "/lectionary/2025-06-08", ".lect-reading[data-slot='psalm'] .chapter-text .verse")
        lines = page.evaluate(_PSALM_104_35)
    finally:
        ctx.close()
    assert [text.replace("\u2060", "").strip() for text, _ in lines] == ["악인들아, 이 세상에서 영원히 사라져 버‘려’라"], lines
    [(_, has_mark)] = lines
    assert not has_mark, lines   # ◯를 잘라 낸 상자도 풀린다


# 복음 슬롯의 마태 5:3 줄들. 첫 줄의 [※가 있는가, 그 ※ 앞 두 마디가 U+2060과 절 번호인가, 절 번호, ※와 절 번호를 뺀 글자]와
# 슬롯 안의 5:3-12 병행 ※ 수.
_MATT_5_3 = r"""() => {
  const slot = document.querySelector(".lect-reading[data-slot='gospel']");
  const spans = [...slot.querySelectorAll(".verse[data-vkey^='3/']")];
  const first = spans[0];
  const a = first.querySelector('.parallel-anchor');
  const copy = first.cloneNode(true);
  copy.querySelectorAll('.verse-num, .parallel-anchor').forEach((n) => n.remove());
  return {
    lines: spans.length, anchorInFirst: !!a,
    afterNumber: !!a && a.previousSibling?.textContent === '⁠' && !!a.previousSibling.previousSibling?.matches?.('.verse-num'),
    number: first.querySelector('.verse-num')?.getAttribute('data-v'),
    text: copy.textContent.replace(/⁠/g, '').trim(),
    anchors: slot.querySelectorAll(".parallel-anchor[data-parallel-range='5:3-12']").length,
  };
}"""


@pytest.mark.parametrize("line, text, first_text", [(2, None, "행복하다."), (1, "가난한", "가난한 사람은")])
def test_half_verse_keeps_the_parallel_anchor(browser, line, text, first_text):
    """운문 절 첫 행의 ※(ADR-027 §2 「화면」)는 반절 하(下)를 잘라도 남는다. 첫 행을 버리면 절 번호와 함께 남는 첫 행으로 옮겨
    가고(줄 경계), 첫 행 안에서 자르면 글자만 잘리고 ※는 절 번호 뒤에 남는다(문구 경계). 실데이터에는 ※가 있는 절의 반절이
    없어, 반절 표와 독서 표를 마태 5:3하로 바꿔 그린다(2026-11-01 모든 성인의 날 복음 마태 5:1-12)."""
    root = Path(__file__).resolve().parents[2] / "data" / "lectionary"
    halves = json.loads((root / "half-verses.json").read_text(encoding="utf-8"))
    halves["entries"].append({"bookId": "matt", "chapter": 5, "verse": 3, "half": "b", "line": line, "text": text})
    readings = json.loads((root / "eucharist-readings.json").read_text(encoding="utf-8"))
    swapped = 0
    for entry in readings["entries"]:
        for reading in entry["readings"]:
            for ref in reading.get("refs") or []:
                if reading.get("bookId") == "matt" and ref.get("chapter") == 5 and ref.get("verseSpec") == "1-12":
                    ref["verseSpec"] = "1-2,3b,4-12"
                    swapped += 1
    assert swapped
    ctx = browser.new_context(service_workers="block")
    ctx.add_init_script(CLEAR_APP_STORAGE)
    try:
        ctx.route("**/data/lectionary/half-verses.json", lambda route: route.fulfill(json=halves))
        ctx.route("**/data/lectionary/eucharist-readings.json", lambda route: route.fulfill(json=readings))
        page = _open(ctx, "/lectionary/2026-11-01", ".lect-reading[data-slot='gospel'] .chapter-text .verse")
        got = page.evaluate(_MATT_5_3)
    finally:
        ctx.close()
    assert got["anchors"] == 1, got
    assert got["anchorInFirst"] and got["afterNumber"], got
    assert got["number"] == "3하", got
    assert got["text"].startswith(first_text), got


# 전례독서 운문의 〔(`.lect-bracket--hang`)마다 [절 번호 글자의 오른쪽 끝, 〔 글자 칸의 왼쪽 끝]. 절 번호는 가장 긴 「150」으로
# 바꿔 잰다(시편의 가장 큰 절 번호). 절 번호는 생성 글자(::before)라 같은 글꼴로 캔버스에서 폭을 잰다.
_BRACKET_CLEARS_NUMBER = r"""() => [...document.querySelectorAll('.verse-poetry .lect-bracket--hang')].map(b => {
  const num = b.closest('.verse-poetry').querySelector('.verse-num');
  num.setAttribute('data-v', '150');
  const cs = getComputedStyle(num);
  const ctx = document.createElement('canvas').getContext('2d');
  ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  const r = document.createRange(); r.selectNodeContents(b);
  return { numRight: num.getBoundingClientRect().left + ctx.measureText('150').width, bracketLeft: r.getClientRects()[0].left };
})"""


@pytest.mark.parametrize("width, font", [(390, 18), (320, 24)])
def test_optional_bracket_clears_the_verse_number(browser, width, font):
    """전례독서의 〔는 첫 글자 바로 앞에 내어 쓰고(ADR-054), 반 글자 들여쓰기에서는 그 칸이 절 번호 자리에 걸친다. 세 자리 절
    번호와도 겹치지 않는다(2026-05-06의 운문 〔 두 곳)."""
    ctx = _phone(browser, width=width, font=font)
    try:
        page = _open(ctx, "/lectionary/2026-05-06", ".verse-poetry .lect-bracket--hang")
        spots = page.evaluate(_BRACKET_CLEARS_NUMBER)
    finally:
        ctx.close()
    assert len(spots) == 2, spots   # 2026-05-06의 운문 〔 두 곳
    assert all(s["bracketLeft"] >= s["numRight"] for s in spots), spots


# 운문 절에서 시작하는 병행 단락의 ※(ADR-027 §2 「화면」). 장마다 그 ※의 `data-parallel-range`다(2026-12-09 데이터의 6곳).
_POETRY_PARALLELS = {
    "/1chr/16": ["16:8-22", "16:23-33", "16:35-36"],
    "/2sam/22": ["22:2-51"],
    "/matt/5": ["5:3-12"],
    "/matt/23": ["23:37-39"],
}

# ※마다 그 자리. 첫 글자는 절 번호, ※, U+2060을 뺀 첫 글자(여백에 그리는 따옴표면 그 따옴표)이고, `letter`는 따옴표를 건너뛴
# 첫 글자다. 견줄 자리는 같은 장에서 ※가 없는 다음 운문 첫 행의 `letter`다. x는 모두 그 행 상자의 왼쪽 끝에서 잰다.
# 절 번호는 생성 글자(::before)라 가장 긴 「150」으로 바꾸고 같은 글꼴로 캔버스에서 폭을 잰다(〔 시험과 같다).
_PARALLEL_SPOTS = r"""(ranges) => ranges.map(range => {
  const a = document.querySelector(`.chapter-text .parallel-anchor[data-parallel-range='${range}']`);
  const line = a && a.closest('.verse-poetry');
  if (!line) return { range, inLine: false };
  const box = line.getBoundingClientRect();
  const QUOTES = '“”‘’"\'';
  const chars = (span) => {
    const out = [];
    const walker = document.createTreeWalker(span, NodeFilter.SHOW_TEXT);
    let n;
    while ((n = walker.nextNode())) {
      if (n.parentElement.closest('.verse-num, .parallel-anchor')) continue;
      for (let i = 0; i < n.data.length; i++) {
        if (!n.data[i].trim() || n.data[i] === '⁠') continue;
        const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1);
        const rect = [...r.getClientRects()].find(x => x.width > 0);
        if (rect) out.push({ c: n.data[i], left: rect.left - box.left, top: rect.top, bottom: rect.bottom });
      }
    }
    return out;
  };
  const own = chars(line);
  const firstLetter = (cs) => cs.find(ch => !QUOTES.includes(ch.c));
  const next = [...document.querySelectorAll('.chapter-text .verse-poetry[id]')]
    .find(s => (s.compareDocumentPosition(line) & Node.DOCUMENT_POSITION_PRECEDING) && !s.querySelector('.parallel-anchor'));
  const g = document.createRange(); g.selectNodeContents(a);
  const glyph = [...g.getClientRects()].find(x => x.width > 0);
  const num = line.querySelector('.verse-num');
  num.setAttribute('data-v', '150');
  const cs = getComputedStyle(num);
  const ctx = document.createElement('canvas').getContext('2d');
  ctx.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`;
  return {
    range, inLine: true, firstLine: line.id !== '',
    glyphLeft: glyph.left - box.left, glyphRight: glyph.right - box.left, glyphMid: (glyph.top + glyph.bottom) / 2,
    first: own[0], letter: firstLetter(own), nextLetter: next ? firstLetter(chars(next)) : null,
    numRight: num.getBoundingClientRect().left - box.left + ctx.measureText('150').width,
  };
})"""


@pytest.mark.parametrize("path", list(_POETRY_PARALLELS))
@pytest.mark.parametrize("width, font", [(390, 18), (320, 24)])
def test_poetry_parallel_anchor_sits_in_the_first_line(browser, path, width, font):
    """운문 절에서 시작하는 병행 단락의 ※는 그 절 첫 행 안, 절 번호 뒤의 들여 쓴 자리에 있다(ADR-027 §2 「화면」).
    ※만 있는 줄이 생기지 않고, 첫 글자(따옴표로 시작하면 따옴표 다음 글자)는 다른 운문 행의 첫 글자와 같은 자리에 있으며, ※는 세 자리 절 번호와도, 첫 행이
    여백에 그리는 따옴표와도 겹치지 않는다."""
    ctx = _phone(browser, width=width, font=font)
    try:
        page = _open(ctx, path, ".chapter-text .verse-poetry")   # ※는 높이가 0인 상자라 「보이는」 요소로 기다릴 수 없다
        spots = page.evaluate(_PARALLEL_SPOTS, _POETRY_PARALLELS[path])
    finally:
        ctx.close()
    for s in spots:
        assert s["inLine"] and s["firstLine"], s
        assert s["first"]["top"] <= s["glyphMid"] <= s["first"]["bottom"], s   # 첫 글자와 같은 줄
        assert s["letter"]["left"] == pytest.approx(s["nextLetter"]["left"], abs=0.6), s
        assert s["glyphRight"] <= s["first"]["left"] + 0.5, s
        assert s["numRight"] <= s["glyphLeft"], s


# 1역대 16:35 첫 행의 절 번호 뒤에 전례독서의 〔(`.lect-bracket--hang`)를 넣고 〔, ※, 따옴표 글자의 [왼쪽 끝, 오른쪽 끝]을 잰다.
_BRACKET_ANCHOR_QUOTE = r"""() => {
  const line = document.querySelector('.chapter-text .verse-poetry[id$="v35"]');
  const num = line.querySelector('.verse-num');
  const open = document.createElement('span');
  open.className = 'lect-bracket lect-bracket--hang';
  open.textContent = '〔';
  num.after(open);
  const rect = (n) => { const r = document.createRange(); r.selectNodeContents(n); const x = r.getClientRects()[0]; return [x.left, x.right]; };
  return { bracket: rect(open), anchor: rect(line.querySelector('.parallel-anchor')), quote: rect(line.querySelector('.hanging-quote')),
           numRight: num.getBoundingClientRect().right };
}"""


def test_hidden_parallel_anchor_leaves_the_quote_in_the_indent(browser):
    """설정 「인용·주석」을 끄면 ※는 보이지 않고, 첫 행의 따옴표는 ※가 없는 절처럼 여백에 그린다(1역대 16:35)."""
    ctx = _phone(browser)
    ctx.add_init_script("localStorage.setItem('bible-cite-show', '0');")
    try:
        page = _open(ctx, "/1chr/16", ".chapter-text .verse-poetry")
        assert not page.evaluate("document.body.classList.contains('cites-shown')")
        anchor_rects = page.evaluate("document.querySelector(\".parallel-anchor[data-parallel-range='16:35-36']\").getClientRects().length")
        quote_left, letter_left, next_left = page.evaluate(r"""() => {
          const line = document.querySelector('.chapter-text .verse-poetry[id$="v35"]');
          const next = document.querySelector('.chapter-text .verse-poetry[id$="v36"]');
          const left = (n, i) => { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); return r.getClientRects()[0].left; };
          const q = line.querySelector('.hanging-quote').firstChild;
          const t = q.parentElement.nextSibling;
          const w = document.createTreeWalker(next, NodeFilter.SHOW_TEXT);
          let n; while ((n = w.nextNode()) && (n.parentElement.closest('.verse-num') || !n.data.replace('⁠', '').trim())) {}
          return [left(q, 0), left(t, 0), left(n, n.data.indexOf(n.data.replace('⁠', '').trim()[0]))];
        }""")
    finally:
        ctx.close()
    assert anchor_rects == 0
    assert letter_left == pytest.approx(next_left, abs=0.6), (quote_left, letter_left, next_left)
    assert quote_left < letter_left


def test_parallel_anchor_after_bracket_stays_in_the_text(browser):
    """전례독서에서 ※가 있는 운문 절에 선택 구절의 〔가 오면 〔만 여백에 그리고 ※와 따옴표는 본문 안에 둔다(ADR-027 §2 「화면」).
    셋이 〔, ※, 따옴표 차례로 겹치지 않고 놓인다. 지금 데이터에는 이런 절이 없어 장 화면에 〔를 넣어 잰다."""
    ctx = _phone(browser)
    try:
        page = _open(ctx, "/1chr/16", ".chapter-text .verse-poetry")
        s = page.evaluate(_BRACKET_ANCHOR_QUOTE)
    finally:
        ctx.close()
    assert s["bracket"][1] <= s["anchor"][0] + 0.5, s
    assert s["anchor"][1] <= s["quote"][0] + 0.5, s


def test_versicle_mark_stays_in_the_gutter(browser):
    """전례시편의 ¶ 표시(무번호 후속 구절)는 상자와 글자 모두 절 번호 자리의 왼쪽 끝에 있다.

    운문 행에 첫 줄 들여쓰기(`text-indent`)를 주면 안쪽 상자가 물려받아 ¶ 글자가 절 번호 자리의 왼쪽 끝에서 밀린다(ADR-053을 구현하며 겪었다).
    """
    ctx = _phone(browser, width=320, font=24)
    try:
        page = _open(ctx, "/lps/10", ".chapter-text .versicle-mark")
        spans = page.evaluate(LINES, ".chapter-text .verse-poetry:has(> .versicle-mark)")
    finally:
        ctx.close()
    assert spans
    for span in spans:
        assert span["numLeft"] == pytest.approx(0, abs=0.6), span
        assert span["glyphLeft"] == pytest.approx(0, abs=0.6), span
        _assert_first_line_indented(span, "first line")
        _assert_wrapped_lines_at_text_edge(span, "lps 10 ¶")


def test_gloria_lines_wrap_like_the_psalm(browser):
    """전례독서의 영광송 두 줄도 시편의 행처럼 첫 줄을 반 글자 들여 쓰고 띄어쓰기 자리에서 줄을 바꾸며, 넘어간 줄은 들여 쓰지 않는다."""
    ctx = _phone(browser, width=320, font=24)
    try:
        page = _open(ctx, "/lectionary/2026-06-14", ".lect-gloria-line")
        lines = page.evaluate(LINES, ".lect-gloria-line")
    finally:
        ctx.close()
    assert len(lines) == 2
    for span in lines:
        assert len(span["lines"]) >= 2, span
        _assert_first_line_indented(span, "first line")
        _assert_wrapped_lines_at_text_edge(span, "gloria")
        _assert_breaks_at_spaces(span, "gloria")


# 운문 아래 인용 칩마다 [칩의 출처, 칩의 첫 글자, 칩 바로 앞 운문 행의 첫 글자]. 자리는 화면 왼쪽에서 잰다. 행의 첫 글자는 절 번호,
# 내어 쓴 따옴표와 〔, 화면에 없는 글을 건너뛴다.
_CHIP_AND_LINE_STARTS = r"""() => [...document.querySelectorAll('.cite-chip--poetry')].map(chip => {
  const firstLetterLeft = (el) => {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (n.parentElement.closest('.verse-num, .versicle-mark, .pilcrow, .hanging-quote, .lect-bracket, .sr-only')) continue;
      const i = [...n.data].findIndex(c => c.trim() && c !== '⁠');
      if (i < 0) continue;
      const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1);
      return r.getBoundingClientRect().left;
    }
    return null;
  };
  return [chip.dataset.citeSrc, firstLetterLeft(chip), firstLetterLeft(chip.previousElementSibling)];
})"""


@pytest.mark.parametrize("path, width, font, office_body, ready", [
    ("/matt/1", 390, 18, None, ".cite-chip--poetry"),                          # 23절 「(칠십인역 이사 7:14)」, 사용자 보고
    ("/heb/1", 320, 24, None, ".cite-chip--poetry"),                           # 운문 인용 칩 7개
    ("/lectionary/2026-12-16?office=evening&rite=1", 390, 18, "rite",         # 예식문 안의 마르 1:2-3, 앞 칸 1.6rem
     ".rite-section .lect-reading .cite-chip--poetry"),
])
def test_poetry_cite_chip_starts_where_the_line_starts(browser, path, width, font, office_body, ready):
    """운문 아래 인용 칩은 행의 첫 글자와 같은 자리에서 시작한다(ADR-022 §6). 행의 첫 줄은 반 글자 들여 쓰므로(ADR-054), 칩이
    절 번호 자리에서 시작하면 행보다 반 글자 왼쪽으로 나와 보였다(사용자 보고 2026-12-10, 마태 1:23). 칩의 글자는 본문보다 작아
    반 글자를 칩의 글자로 다시 셈한다. 예식문 안에서는 절 번호 자리가 예식문의 앞 칸이다."""
    ctx = _phone(browser, width=width, font=font)
    if office_body:
        ctx.add_init_script(f"localStorage.setItem('bible-office-body', '{office_body}');")
    try:
        page = _open(ctx, path, ready)
        chips = page.evaluate(_CHIP_AND_LINE_STARTS)
    finally:
        ctx.close()
    assert chips
    for src, chip_left, line_left in chips:
        assert chip_left == pytest.approx(line_left, abs=0.6), (path, src, chip_left, line_left)


def test_prose_still_breaks_by_letter(browser):
    """산문은 지금처럼 글자 단위로 줄을 바꾸고 들여 쓰지 않는다(ADR-053 §2)."""
    ctx = _phone(browser)
    try:
        page = _open(ctx, "/gen/1", ".chapter-text .verse")
        style = page.evaluate("""() => {
          const v = document.querySelector('.chapter-text .verse:not(.verse-poetry)');
          const cs = getComputedStyle(v);
          return { wordBreak: cs.wordBreak, textIndent: cs.textIndent };
        }""")
    finally:
        ctx.close()
    assert style == {"wordBreak": "normal", "textIndent": "0px"}, style


# ── 절 번호의 세로 자리(ADR-054 §3) ──
# Each marked line's verse number (or ¶) box and the box of its first line's Hangul glyphs, in CSS px. The number's
# box spans its own box and the glyph's height, so a raised number's ink is not cut off. The verse
# number is generated text a Range cannot reach, so its ink is read from a screenshot (`_INK_CENTRES`).
_MARK_AND_LINE_BOXES = r"""([sel, onlyMark]) => [...document.querySelectorAll(sel)].filter(v => {
  const r = v.getBoundingClientRect();
  return r.top > 80 && r.top < innerHeight - 180 && (!onlyMark || v.querySelector(':scope > .versicle-mark'));
}).map(v => {
  const num = v.querySelector(onlyMark ? ':scope > .versicle-mark' : '.verse-num, .versicle-mark');
  if (!num) return null;
  const w = document.createTreeWalker(v, NodeFilter.SHOW_TEXT);
  let t;
  while ((t = w.nextNode())) {
    if (t.parentElement.closest('.verse-num, .versicle-mark, .hanging-quote, .lect-bracket, .sr-only, .parallel-anchor')) continue;
    const i = [...t.data].findIndex(c => /[가-힣]/.test(c));
    if (i < 0) continue;
    const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + 1);
    const ch = r.getClientRects()[0], n = num.getBoundingClientRect(), box = v.getBoundingClientRect();
    return { v: num.getAttribute('data-v') || '¶', em: parseFloat(getComputedStyle(v).fontSize),
             mark: [n.left, Math.min(n.top, ch.top), Math.min(n.right, ch.left - 1), Math.max(n.bottom, ch.bottom)], line: [ch.left, ch.top, box.right, ch.bottom] };
  }
  return null;
}).filter(Boolean)"""

# The vertical middle of the ink in each box of a screenshot. The commonest colour of a box is its background; a row
# counts for a line of text when it holds at least an eighth of the busiest row's ink, so a comma's tail does not
# lower the Hangul's bottom.
_INK_CENTRES = r"""async ({ png, scale, items }) => {
  const img = new Image();
  img.src = 'data:image/png;base64,' + png;
  await img.decode();
  const c = document.createElement('canvas');
  c.width = img.width; c.height = img.height;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(img, 0, 0);
  const centre = ([x0, y0, x1, y1], frac) => {
    const X = Math.round(x0 * scale), Y = Math.round(y0 * scale);
    const W = Math.max(1, Math.round((x1 - x0) * scale)), H = Math.max(1, Math.round((y1 - y0) * scale));
    const d = g.getImageData(X, Y, W, H).data;
    const freq = new Map();
    for (let i = 0; i < d.length; i += 4) { const k = (d[i] << 16) | (d[i + 1] << 8) | d[i + 2]; freq.set(k, (freq.get(k) || 0) + 1); }
    const bg = [...freq].sort((a, b) => b[1] - a[1])[0][0];
    const br = bg >> 16, bgG = (bg >> 8) & 255, bb = bg & 255;
    const rows = [];
    for (let y = 0; y < H; y++) {
      let n = 0;
      for (let x = 0; x < W; x++) {
        const i = (y * W + x) * 4;
        if (Math.abs(d[i] - br) + Math.abs(d[i + 1] - bgG) + Math.abs(d[i + 2] - bb) > 120) n++;
      }
      rows.push(n);
    }
    const max = Math.max(...rows);
    const ink = rows.map((n, y) => (n > 0 && n >= max * frac ? y : -1)).filter(y => y >= 0);
    return ink.length ? Y / scale + (ink[0] + ink[ink.length - 1] + 1) / 2 / scale : null;
  };
  return items.map(it => ({ v: it.v, em: it.em, mark: centre(it.mark, 0), line: centre(it.line, 0.125) }));
}"""


def _mark_offsets(page, sel, only_mark=False, scale=2):
    """How far each verse number's ink middle sits below its first line's Hangul ink middle, in CSS px."""
    page.wait_for_selector("#launch-screen", state="detached", timeout=20_000)   # 시작 화면이 덮은 동안은 글자가 찍히지 않는다
    items = page.evaluate(_MARK_AND_LINE_BOXES, [sel, only_mark])
    png = base64.b64encode(page.screenshot()).decode()
    got = page.evaluate(_INK_CENTRES, {"png": png, "scale": scale, "items": items})
    return [(g["v"], g["em"], round(g["mark"] - g["line"], 2)) for g in got if g["mark"] is not None and g["line"] is not None]


def _phone_hi(browser, width=390, font=18, extra=""):
    ctx = browser.new_context(viewport={"width": width, "height": 844}, is_mobile=True, has_touch=True,
                              user_agent=IPHONE_UA, device_scale_factor=2)
    ctx.add_init_script(CLEAR_APP_STORAGE + f"localStorage.setItem('bible-font-size', '{font}');" + extra)
    return ctx


def _scroll_to(page, sel):
    page.evaluate("""(sel) => { document.querySelector(sel).scrollIntoView({ block: 'start', behavior: 'instant' });
                                window.scrollBy({ top: -160, behavior: 'instant' }); }""", sel)
    page.wait_for_timeout(300)


@pytest.mark.parametrize("path, width, font, extra, ready, scroll, sel, only_mark", [
    ("/ps/23", 390, 18, "", ".verse.verse-poetry", None, ".chapter-text .verse.verse-poetry", False),
    ("/ps/23", 390, 16, "localStorage.setItem('bible-body-font', 'system');", ".verse.verse-poetry", None,
     ".chapter-text .verse.verse-poetry", False),
    ("/ps/119", 320, 24, "", ".verse.verse-poetry", ".verse[data-vref='174a']", ".chapter-text .verse.verse-poetry", False),  # 세 자리
    ("/lps/10", 320, 24, "", ".chapter-text .versicle-mark", ".chapter-text .verse-poetry:has(> .versicle-mark)",
     ".chapter-text .verse.verse-poetry", True),                                                       # ¶ 표시
    ("/lectionary/2026-12-16?office=evening&rite=1", 390, 18, "localStorage.setItem('bible-office-body', 'rite');",
     ".rite-section .verse.verse-poetry", ".rite-section .verse.verse-poetry .verse-num",
     ".rite-section .verse.verse-poetry", False),                                                      # 예식문 안의 시편, 앞 칸 1.6rem
])
def test_poetry_verse_number_centres_on_the_first_line(browser, path, width, font, extra, ready, scroll, sel, only_mark):
    """운문의 절 번호와 ¶ 표시는 위 첨자가 아니라 그 절 첫 줄 한글 글자의 세로 가운데에 선다(ADR-054 §3, #1324).

    위 첨자일 때는 첫 줄 글자의 가운데보다 0.27em쯤 위에 서서 각주 번호처럼 보였다(기본 글자 크기에서 4.8px). 화면을 찍어 숫자와
    한글의 잉크 높이를 비교하므로, Chromium이 세로 자리를 화소에 맞춰 반올림하는 만큼(1px 안팎)은 허용한다.
    """
    ctx = _phone_hi(browser, width=width, font=font, extra=extra)
    try:
        page = _open(ctx, path, ready)
        if scroll:
            _scroll_to(page, scroll)
        got = _mark_offsets(page, sel, only_mark)
    finally:
        ctx.close()
    assert got, (path, "no marked poetry line on screen")
    for v, em, dy in got:
        assert abs(dy) <= 1.6, (path, v, dy, em)


def test_cite_sheet_poetry_verse_number_centres_on_the_first_line(browser):
    """인용 시트가 그리는 운문(히브 1:5의 인용 칩이 여는 시편 2:7)의 절 번호도 첫 줄 글자의 가운데에 선다(ADR-054 §3)."""
    ctx = _phone_hi(browser)
    try:
        page = _open(ctx, "/heb/1", ".cite-chip--poetry")
        page.evaluate("document.querySelector('.cite-chip--poetry').scrollIntoView({ block: 'center', behavior: 'instant' })")
        page.locator(".cite-chip--poetry").first.dispatch_event("click")
        page.wait_for_selector("#cite-sheet:not([hidden]) .verse.verse-poetry .verse-num")
        page.wait_for_timeout(600)   # the sheet slides in
        got = _mark_offsets(page, "#cite-sheet .verse.verse-poetry")
    finally:
        ctx.close()
    assert got
    for v, em, dy in got:
        assert abs(dy) <= 1.6, (v, dy, em)


def test_prose_verse_number_stays_superscript(browser):
    """산문의 절 번호는 위 첨자 그대로다(ADR-054 §3). 첫 줄 글자의 가운데보다 확실히 위에 있다."""
    ctx = _phone_hi(browser)
    try:
        page = _open(ctx, "/gen/1", ".chapter-text .verse")
        align = page.evaluate("""() => [...document.querySelectorAll('.chapter-text .verse:not(.verse-poetry) .verse-num')]
          .slice(0, 5).map(n => getComputedStyle(n).verticalAlign)""")
        got = _mark_offsets(page, ".chapter-text .verse:not(.verse-poetry)")
    finally:
        ctx.close()
    assert align and set(align) == {"super"}, align
    assert got
    for v, em, dy in got:
        assert dy < -3, (v, dy, em)


@pytest.mark.parametrize("path, width, font", [("/ps/119", 390, 18), ("/ps/23", 320, 24), ("/lps/10", 390, 16)])
def test_poetry_verse_number_keeps_the_line_height(browser, path, width, font):
    """절 번호를 올려도 운문 행의 높이는 줄 높이의 정수 배 그대로다. 절 번호 상자가 첫 줄을 키우면 절 사이 간격과 읽기 기록(ADR-069)이 잰 절의 자리가 바뀐다."""
    ctx = _phone(browser, width=width, font=font)
    try:
        page = _open(ctx, path, ".chapter-text .verse.verse-poetry")
        rows = page.evaluate("""() => [...document.querySelectorAll('.chapter-text .verse.verse-poetry')]
          .filter(v => v.querySelector('.verse-num, .versicle-mark') && !v.querySelector('.stanza-break, .paragraph-break, .psalm-section'))
          .map(v => [v.getAttribute('data-vref'), v.getBoundingClientRect().height, parseFloat(getComputedStyle(v).lineHeight)])""")
    finally:
        ctx.close()
    assert rows
    for vref, height, line in rows:
        assert height / line == pytest.approx(round(height / line), abs=0.02), (path, vref, height, line)


@pytest.mark.parametrize("v, poetry", [("54", False), ("55", True)])
def test_mixed_verse_number_follows_its_first_line(browser, v, poetry):
    """한 절에 산문과 운문이 함께 있으면 절 번호가 붙은 첫 줄이 모양을 정한다(ADR-054 §3, 사용자 요청 2026-12-28).

    1고린 15:54는 산문으로 시작해 운문("승리가 죽음을 삼켜버렸다.")이 이어지므로 위 첨자이고, 15:55는 운문으로 시작해 산문("한 성서
    말씀이 이루어질 것입니다.")이 이어지므로 첫 줄의 세로 가운데다. 절 번호는 첫 줄의 요소 안에 있고 그 요소의 `verse-poetry`가 그 줄의
    것이다(`views.js` `appendVerses`).
    """
    first = f".chapter-text .verse:has(> .verse-num[data-v='{v}'])"
    ctx = _phone_hi(browser)
    try:
        page = _open(ctx, "/1cor/15", ".chapter-text .verse")
        _scroll_to(page, first)
        shape = page.evaluate("""(sel) => {
          const span = document.querySelector(sel);
          const lines = [...document.querySelectorAll(`.chapter-text .verse[data-vref^="${span.dataset.vref.replace(/[a-z]$/, '')}"]`)];
          return { first: span.classList.contains('verse-poetry'), kinds: lines.map(l => l.classList.contains('verse-poetry')),
                   align: getComputedStyle(span.querySelector('.verse-num')).verticalAlign };
        }""", first)
        got = _mark_offsets(page, first)
    finally:
        ctx.close()
    assert shape["first"] is poetry, shape
    assert (not poetry) in shape["kinds"], ("the verse mixes prose and poetry", shape)
    assert len(got) == 1, got
    dy = got[0][2]
    if poetry:
        assert abs(dy) <= 1.6, (v, dy)
    else:
        assert shape["align"] == "super" and dy < -3, (v, shape, dy)
