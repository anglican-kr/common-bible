"""E2E: 따옴표는 따옴표 안의 글과 같은 줄에 남는다(ADR-053 §2, #1221).

아이폰의 Safari는 공백 뒤의 여는 따옴표 다음에서 줄을 바꿔 따옴표를 줄 끝에 남겼다(2026-12-25, 감사성찬례 예식문의 「기원송가」 안내).
Chromium은 이 자리에서 줄을 바꾸지 않아 같은 현상을 재현할 수 없다. 그래서 이 시험은 묶음의 구조(따옴표와 옆 글자가 줄바꿈하지 않는
상자 `.quote-run` 하나에 함께 들어 있는지)를 보고, 여러 폭에서 따옴표와 옆 글자가 같은 줄인지를 좌표로 함께 잰다. 묶음은 글자 조각만
나누므로 화면의 글, 복사한 글, 스크린 리더가 읽는 글은 그대로여야 한다.

실데이터(data/ 서브모듈)가 필요하다 — 로컬 전용(CLAUDE.md 「테스트」).
"""
import pytest

from .conftest import BASE_URL, CLEAR_APP_STORAGE, IPHONE_UA

CHRISTMAS = "/lectionary/2026-12-25?rite=1"   # 성탄대축일 감사성찬례를 예식문으로
OPENERS = "‘“"
CLOSERS = "’”"


# 「기원송가」 안내(사용자가 본 문단). 화면은 안내 표의 경어체 글을 그리므로(eucharist-rite.js) 그 가운데 바뀌지 않는 문구로 찾는다
KYRIE = "‘우리에게 오시어’는 대림절에, ‘영광송’은 성탄과"


# Every quote in `sel` with a letter beside it (not a space): is the pair inside one `.quote-run`, and on one line?
# The text of the element is read across its text nodes, highlights included, as quoteRunPlan does.
PAIRS = r"""([sel, openers, closers]) => {
  const out = [];
  for (const root of document.querySelectorAll(sel)) {
    const chars = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (n.parentElement.closest('.verse-num, .versicle-mark, .responsory-mark, .sr-only')) continue;
      for (let i = 0; i < n.data.length; i++) chars.push([n, i]);
    }
    const ch = (k) => (k >= 0 && k < chars.length ? chars[k][0].data[chars[k][1]] : ' ');
    const rect = (k) => {
      const r = document.createRange(); r.setStart(chars[k][0], chars[k][1]); r.setEnd(chars[k][0], chars[k][1] + 1);
      const rs = [...r.getClientRects()].filter((x) => x.width > 0);
      return rs.length ? rs[rs.length - 1] : null;
    };
    for (let k = 0; k < chars.length; k++) {
      const c = ch(k);
      const side = openers.includes(c) ? 1 : closers.includes(c) ? -1 : 0;
      if (!side || !/\S/.test(ch(k + side)) || ch(k + side) === '\u2060') continue;
      const run = chars[k][0].parentElement.closest('.quote-run');
      const other = chars[k + side][0].parentElement.closest('.quote-run');
      const a = rect(k), b = rect(k + side);
      out.push({
        pair: side > 0 ? c + ch(k + 1) : ch(k - 1) + c,
        bound: !!run && run === other,
        sameLine: !a || !b || Math.abs(a.top - b.top) < 2,
      });
    }
  }
  return out;
}"""


def _ctx(browser, width, font_size=None):
    ctx = browser.new_context(viewport={"width": width, "height": 800}, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    if font_size:
        ctx.add_init_script(f"localStorage.setItem('bible-font-size', '{font_size}')")
    return ctx


def _pairs(page, sel):
    return page.evaluate(PAIRS, [sel, OPENERS, CLOSERS])


def _kyrie_index(page):
    page.wait_for_selector(".rite-rubric", timeout=20_000)
    index = page.evaluate("(t) => [...document.querySelectorAll('.rite-rubric')].findIndex(p => p.textContent.includes(t))", KYRIE)
    assert index >= 0, "기원송가 안내를 찾지 못했다"
    return index


def test_rite_rubric_quotes_stay_with_the_quoted_words(browser):
    """「기원송가」 안내의 따옴표마다 옆 글자와 한 묶음이고, 폭을 바꿔 가며 그려도 따옴표와 옆 글자가 같은 줄이다(#1221)."""
    ctx = _ctx(browser, 390, font_size=24)
    try:
        page = ctx.new_page()
        page.goto(f"{BASE_URL}{CHRISTMAS}")
        index = _kyrie_index(page)
        page.evaluate("(i) => document.querySelectorAll('.rite-rubric')[i].setAttribute('data-test-rubric', '')", index)
        pairs = _pairs(page, "[data-test-rubric]")
        assert {p["pair"] for p in pairs} >= {"‘영", "송’", "‘기", "에’", "‘우", "어’"}
        assert all(p["bound"] for p in pairs), [p for p in pairs if not p["bound"]]
        # 묶음 상자는 줄바꿈하지 않는다 — 어느 폭에서도 따옴표가 옆 글자와 다른 줄로 가지 않는다
        assert page.evaluate("() => getComputedStyle(document.querySelector('[data-test-rubric] .quote-run')).whiteSpace") == "nowrap"
        for w in range(150, 361, 3):
            page.evaluate("(w) => { document.querySelector('[data-test-rubric]').style.width = w + 'px'; }", w)
            assert all(p["sameLine"] for p in _pairs(page, "[data-test-rubric]")), w
    finally:
        ctx.close()


def test_rubric_copy_and_screen_reader_text_unchanged(browser):
    """묶음은 글자를 더하지 않는다: 안내를 골라 복사하는 글과 접근성 트리의 글이 화면의 글 그대로이고, 보이지 않는 글자가 없다."""
    ctx = _ctx(browser, 390)
    try:
        page = ctx.new_page()
        page.goto(f"{BASE_URL}{CHRISTMAS}")
        index = _kyrie_index(page)
        rubric = page.locator(".rite-rubric").nth(index)
        assert rubric.locator(".quote-run").count() > 0
        text = rubric.text_content()
        assert KYRIE in text
        picked = page.evaluate("""(i) => {
          const p = document.querySelectorAll('.rite-rubric')[i];
          const r = document.createRange(); r.selectNodeContents(p);
          const s = getSelection(); s.removeAllRanges(); s.addRange(r);
          return s.toString();
        }""", index)
        assert picked == text
        assert "\u2060" not in picked and "\u200b" not in picked
        snapshot = page.locator(".rite-rubric").nth(index).aria_snapshot()
        assert text in snapshot.replace("\n", " ")
    finally:
        ctx.close()


def test_prose_quote_holds_across_a_search_highlight(browser):
    """산문 절에서도 따옴표가 묶이고, 검색 강조가 따옴표 안쪽에서 시작하고 끝나도 강조의 첫 글자와 마지막 글자를 담는다(known-issues §81).
    강조는 둘로 나뉘어도 글자와 복사한 글은 그대로다."""
    ctx = _ctx(browser, 390)
    try:
        page = ctx.new_page()
        page.goto(f"{BASE_URL}/acts/1?hl=%EC%95%84%EA%B2%94%EB%8B%A4%EB%A7%88")   # 아겔다마
        page.wait_for_selector("#v19 mark.search-highlight", timeout=20_000)
        verse = "#v19"
        pairs = _pairs(page, verse)
        assert {"‘아", "마’"} <= {p["pair"] for p in pairs}
        assert all(p["bound"] for p in pairs), [p for p in pairs if not p["bound"]]
        marks = page.evaluate(f"""() => [...document.querySelectorAll('{verse} mark.search-highlight')]
          .map(m => ({{ text: m.textContent, cls: m.className, inRun: !!m.closest('.quote-run') }}))""")
        assert "".join(m["text"] for m in marks) == "아겔다마"
        # 강조는 세 조각: 「아」(여는 따옴표의 묶음, 끝이 잘림), 「겔다」(양쪽이 잘림), 「마」(닫는 따옴표의 묶음, 앞이 잘림)
        assert [m["text"] for m in marks] == ["아", "겔다", "마"]
        assert marks[0]["inRun"] and "search-highlight--cut-end" in marks[0]["cls"]
        assert not marks[1]["inRun"] and {"search-highlight--cut-start", "search-highlight--cut-end"} <= set(marks[1]["cls"].split())
        assert marks[2]["inRun"] and "search-highlight--cut-start" in marks[2]["cls"]
        # 장 화면의 복사(views.js bindCopyAttribution)도 같은 글이다
        copied = page.evaluate(f"""() => {{
          const v = document.querySelector('{verse}');
          const r = document.createRange(); r.selectNodeContents(v);
          const s = getSelection(); s.removeAllRanges(); s.addRange(r);
          const dt = new DataTransfer();
          v.dispatchEvent(new ClipboardEvent('copy', {{ bubbles: true, cancelable: true, clipboardData: dt }}));
          return dt.getData('text/plain');
        }}""")
        assert "그 밭을 그들 말로 ‘아겔다마’라고 불렀습니다. ‘피의 밭’이란 뜻입니다." in copied
        assert "\u2060" not in copied
    finally:
        ctx.close()


def test_search_snippet_holds_quotes_across_the_highlight(browser):
    """검색 결과의 글에서도 따옴표가 강조의 첫 글자, 마지막 글자와 한 묶음이다. 결과의 글은 그대로다."""
    ctx = _ctx(browser, 390)
    try:
        page = ctx.new_page()
        page.goto(f"{BASE_URL}/search?q=%EC%95%84%EA%B2%94%EB%8B%A4%EB%A7%88")   # 아겔다마
        page.wait_for_selector(".search-result-text mark.search-highlight", timeout=30_000)
        sel = ".search-result-text"
        pairs = [p for p in _pairs(page, sel) if p["pair"] in ("‘아", "마’")]
        assert pairs and all(p["bound"] for p in pairs), pairs
        texts = page.eval_on_selector_all(sel, "els => els.map(e => e.textContent)")
        assert any("‘아겔다마’라고" in t for t in texts)
    finally:
        ctx.close()


@pytest.mark.parametrize("path, ready", [
    (CHRISTMAS, ".rite-rubric"),
    ("/acts/1", "article.chapter-text .verse"),
])
def test_runs_do_not_overflow_at_320_largest_font(browser, path, ready):
    """묶음은 따옴표와 옆 글자만 담아, 폭 320px에 가장 큰 글자(24px)에서도 화면 밖으로 넘치지 않는다."""
    ctx = _ctx(browser, 320, font_size=24)
    try:
        page = ctx.new_page()
        page.goto(f"{BASE_URL}{path}")
        page.wait_for_selector(ready, timeout=20_000)
        page.wait_for_timeout(300)
        assert page.locator(".quote-run").count() > 0
        over = page.evaluate("""() => [...document.querySelectorAll('.quote-run')]
          .filter(r => r.getClientRects().length && r.getBoundingClientRect().right > document.documentElement.clientWidth + 0.5)
          .map(r => r.textContent)""")
        assert over == []
        assert page.evaluate("() => document.documentElement.scrollWidth <= document.documentElement.clientWidth")
    finally:
        ctx.close()


def test_highlight_on_a_note_anchor_leaves_no_empty_highlight(browser):
    """강조가 어절 주석 하나를 감싸고 그 앞에 여는 따옴표가 있으면 묶음이 강조를 통째로 담는다. 빈 강조(폭 2px의 띠)가 남지 않는다
    (유다 1:14 "“주님께서", PR 전 리뷰)."""
    ctx = _ctx(browser, 390)
    try:
        page = ctx.new_page()
        page.goto(f"{BASE_URL}/jude/1?hl=%EC%A3%BC%EB%8B%98%EA%BB%98%EC%84%9C")   # 주님께서
        page.wait_for_selector("#v14 mark.search-highlight", timeout=20_000)
        info = page.evaluate("""() => {
          const v = document.querySelector('#v14');
          const marks = [...v.querySelectorAll('mark.search-highlight')];
          return { empty: marks.filter(m => !m.textContent).length, texts: marks.map(m => m.textContent),
                   cut: marks.filter(m => /cut-/.test(m.className)).length };
        }""")
        assert info["empty"] == 0
        assert info["texts"] == ["주님께서"] and info["cut"] == 0
        pairs = [p for p in _pairs(page, "#v14") if p["pair"] == "“주"]
        assert pairs and all(p["bound"] for p in pairs), pairs
    finally:
        ctx.close()


def test_quote_beside_a_note_anchor_with_spaces_is_held(browser):
    """공백이 든 어절 주석 바로 앞의 여는 따옴표도 주석과 한 묶음이다(요한 2:4). 주석은 묶음 안에서도 줄을 바꿀 수 있다."""
    ctx = _ctx(browser, 390)
    try:
        page = ctx.new_page()
        page.goto(f"{BASE_URL}/john/2")
        page.wait_for_selector("#v4 .note-anchor", timeout=20_000)
        info = page.evaluate("""() => {
          const a = [...document.querySelectorAll('#v4 .note-anchor:not(.note-anchor--variant)')].find(n => /\\s/.test(n.textContent));
          const run = a && a.closest('.quote-run');
          return { run: run ? run.textContent.slice(0, 3) : null, ws: a ? getComputedStyle(a).whiteSpace : null };
        }""")
        assert info["run"] and info["run"].startswith("“"), info
        assert info["ws"] == "normal"
    finally:
        ctx.close()
