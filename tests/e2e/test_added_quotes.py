"""E2E: 잘려서 짝을 잃은 따옴표의 빠진 짝을 흐린 색으로 채운다(ADR-038 §3 「독서 렌더」, ADR-022 §6 「기본 본문」).

독서와 인용 시트는 장의 중간부터 자르므로, 자른 바깥의 절에 있던 짝이 빠져 따옴표 한쪽만 남는다. 절이 이어지는 토막마다 보이는
따옴표의 짝을 맞춰 빠진 것을 `.quote-added`로 넣는다. 날짜마다 실데이터에서 넣는 따옴표는 다음과 같다(2026-12-16 확인).

  2026-12-16 제1독서 이사 45:6하-8, 18, 21하-25: 6하 앞 「“」, 18절 끝 「”」, 21하 앞 「“」. 6하는 반절로 자른 운문 절이다
  2026-12-20 대림4주 나해 제1독서 사무하 7:1-11, 16: 11절 끝 「’”」, 16절 앞 「“‘」. 제2독서 로마 16:25-27과 복음 루가 1:26-38은 없다
  2026-12-26 성 스테파노 제2독서 사도 7:51-60: 51절의 ¶ 뒤 「“」
  2027-05-16 성령강림대축일 제1독서 사도 2:1-21: 21절(운문) 끝 「’」 뒤 「”」
  2027-06-13 복음 주제(track=2) 제1독서 에제 17:22-24: 22절(운문) 앞 「“‘」. 첫째만 내어 쓴다
  2027-12-08 저녁기도 서신 묵시 1:17-2:7: 2:7 끝 「”」 하나. 1장 끝에서 2장으로 이어지는 말씀은 닫고 다시 열지 않는다
  마르 1장의 인용 시트: 「말라 3:1」(산문)과 「이사 40:3」(운문)은 끝에 「”」. 「› 더 보기」의 장 전체에는 넣지 않는다

실데이터(data/ 서브모듈)가 필요하다. 로컬 전용이다(CLAUDE.md 「테스트」).
"""
import json
from pathlib import Path

from .conftest import CLEAR_APP_STORAGE

BASE = "http://localhost:8080"

# 한 독서 칸에서 덧붙인 따옴표의 글을 문서 차례로
_ADDED = """
(slot) => [...document.querySelectorAll(`.lect-reading[data-slot='${slot}'] .quote-added`)].map((n) => n.textContent)
"""

# 덧붙인 따옴표마다 그 줄의 절 번호(`data-vkey`의 「/」 앞)와 줄 안의 자리(앞이면 줄머리 뒤 첫 글, 뒤면 마지막 글)
_PLACES = """
(slot) => [...document.querySelectorAll(`.lect-reading[data-slot='${slot}'] .quote-added`)].map((n) => {
  const line = n.closest('.verse');
  const text = line.textContent.replace(/\\u2060/g, '');
  const at = text.indexOf(n.textContent);
  return { key: line.getAttribute('data-vkey').split('/')[0], at: at === 0 ? 'start' : (text.trimEnd().endsWith(n.textContent) ? 'end' : 'middle') };
})
"""


def _open(page, path):
    page.goto(f"{BASE}/{path}")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    page.wait_for_timeout(100)


def test_lectionary_fills_quotes_at_each_run(page):
    """반절로 자른 6하 앞, 여는 따옴표만 남은 18절 끝, 다시 닫는 따옴표만 남는 21하 앞에 하나씩 넣는다."""
    _open(page, "lectionary/2026-12-16")
    assert page.evaluate(_ADDED, "first") == ["“", "”", "“"]
    assert page.evaluate(_PLACES, "first") == [
        {"key": "6", "at": "start"}, {"key": "18", "at": "end"}, {"key": "21", "at": "start"},
    ]
    # 6하의 첫 줄은 반절로 잘린 뒤의 글이다
    assert page.evaluate("""() => document.querySelector(".lect-reading[data-slot='first'] .quote-added")
      .closest('.verse').textContent.replace(/\\u2060/g, '').startsWith('“내가 야훼다.')""")


def test_lectionary_poetry_opener_hangs_like_a_printed_quote(page):
    """운문 줄 맨 앞에 넣은 여는 따옴표는 왼쪽 여백으로 내어 써서, 첫 글자가 다른 줄의 첫 글자와 같은 자리에 있다."""
    _open(page, "lectionary/2026-12-16")
    # 내어 쓰는 폭은 본문 글꼴마다의 값이다(--hang-curly, ADR-101 §5). 시험은 글꼴을 받지 않아 이 기계의 대체 글꼴로 그리므로, 그 글꼴의 따옴표
    # 폭을 재어 변수에 넣고 본다. 글꼴마다의 값은 pre-fetch.test.js가 CSS와 견준다
    page.evaluate("""() => {
      const q = document.querySelector(".lect-reading[data-slot='first'] .quote-added");
      const t = q.firstChild; const r = document.createRange(); r.setStart(t, 0); r.setEnd(t, 1);
      const em = parseFloat(getComputedStyle(q).fontSize);
      document.documentElement.style.setProperty('--hang-curly', `${r.getBoundingClientRect().width / em}em`);
    }""")
    got = page.evaluate("""() => {
      const s = document.querySelector(".lect-reading[data-slot='first']");
      const q = s.querySelector('.quote-added');
      const firstLetterX = (line) => {
        const w = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
        for (let t = w.nextNode(); t; t = w.nextNode()) {
          if (t.parentElement.closest('.quote-added, .verse-num')) continue;
          const i = t.data.search(/[^\\s\\u2060]/);
          if (i < 0) continue;
          const r = document.createRange(); r.setStart(t, i); r.setEnd(t, i + 1);
          return r.getBoundingClientRect().left;
        }
        return null;
      };
      return { cls: q.className, six: firstLetterX(q.closest('.verse')), seven: firstLetterX(s.querySelector('#first-isa-45-v7')) };
    }""")
    assert "hanging-quote--curly" in got["cls"]
    assert abs(got["six"] - got["seven"]) <= 1, got


def test_lectionary_nested_quotes_and_none_where_pairs_hold(page):
    """큰따옴표 안의 작은따옴표까지 빠지면 둘을 넣고(끝은 안쪽부터, 앞은 바깥부터), 짝이 맞는 독서에는 넣지 않는다."""
    _open(page, "lectionary/2026-12-20")
    # 따옴표 하나에 요소 하나다
    assert page.evaluate(_ADDED, "first") == ["’", "”", "“", "‘"]
    assert [p["key"] for p in page.evaluate(_PLACES, "first")] == ["11", "11", "16", "16"]
    assert page.evaluate(_ADDED, "second") == []
    assert page.evaluate(_ADDED, "gospel") == []


def test_lectionary_two_poetry_openers_do_not_overlap(page):
    """운문 줄 맨 앞에 따옴표 둘(「“‘」)을 넣으면 첫째만 왼쪽 여백으로 내어 쓰고 둘째는 그 뒤에 선다. 인쇄본의 「“‘」로 시작하는 줄과
    같다(views.js는 줄의 첫 글자만 내어 쓴다). 둘 다 내어 쓰면 같은 자리에 겹쳐 「‘」가 가려졌다(2027-06-13 복음 주제 에제 17:22-24,
    코드 리뷰 2026-12-16)."""
    _open(page, "lectionary/2027-06-13?track=2")
    got = page.evaluate("""() => {
      const qs = [...document.querySelectorAll(".lect-reading[data-slot='first'] .quote-added")].slice(0, 2);
      return qs.map((q) => { const r = q.getBoundingClientRect(); return { text: q.textContent, cls: q.className, left: r.left, right: r.right }; });
    }""")
    assert [g["text"] for g in got] == ["“", "‘"], got
    assert "hanging-quote" in got[0]["cls"] and "hanging-quote" not in got[1]["cls"], got
    assert got[1]["left"] >= got[0]["right"] - 0.5, got


def test_lectionary_printed_leading_quote_stops_hanging_behind_an_added_one(page):
    """운문 줄이 본래의 따옴표로 시작하는데 그 앞에 따옴표를 넣으면, 덧붙인 것만 내어 쓰고 본래의 것은 그 뒤에 선다. 실데이터에는
    이런 줄이 없어, 이사 45:6의 셋째 줄(6하)을 「‘내가 야훼다.’ 누가 또 있느냐?」로 바꿔 그린다."""
    data = json.loads((Path(__file__).resolve().parents[2] / "data" / "bible" / "isa-45.json").read_text(encoding="utf-8"))
    v6 = next(v for v in data["verses"] if v["number"] == 6)
    lines = v6["segments"][0]["text"].split("\n")
    assert lines[2] == "내가 야훼다. 누가 또 있느냐?"
    lines[2] = "‘내가 야훼다.’ 누가 또 있느냐?"
    v6["segments"][0]["text"] = "\n".join(lines)
    page.route("**/data/bible/isa-45.json", lambda route: route.fulfill(json=data))
    _open(page, "lectionary/2026-12-16")
    got = page.evaluate("""() => {
      const q = document.querySelector(".lect-reading[data-slot='first'] .quote-added");
      const line = q.closest('.verse');
      const w = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      let printed = null;
      for (let t = w.nextNode(); t; t = w.nextNode()) if (t.data.startsWith('‘')) { printed = t; break; }
      const r = document.createRange(); r.setStart(printed, 0); r.setEnd(printed, 1);
      return { text: q.textContent, cls: q.className, right: q.getBoundingClientRect().right, printedLeft: r.getBoundingClientRect().left,
        printedHangs: !!printed.parentElement.closest('.hanging-quote') };
    }""")
    assert got["text"] == "“" and "hanging-quote--curly" in got["cls"], got
    assert got["printedHangs"] is False, got
    assert got["printedLeft"] >= got["right"] - 0.5, got


def test_lectionary_added_quote_is_muted(page):
    """덧붙인 따옴표는 `--text-tertiary`로 그려 본문보다 흐리다."""
    _open(page, "lectionary/2026-12-16")
    got = page.evaluate("""() => {
      const q = document.querySelector(".lect-reading[data-slot='first'] .quote-added");
      const probe = document.createElement('span');
      probe.style.color = 'var(--text-tertiary)';
      q.closest('.verse').appendChild(probe);
      const want = getComputedStyle(probe).color;
      probe.remove();
      return { got: getComputedStyle(q).color, want, text: getComputedStyle(q.closest('.verse')).color };
    }""")
    assert got["got"] == got["want"]
    assert got["got"] != got["text"]


def test_lectionary_opener_after_pilcrow(page):
    """¶로 시작하는 절은 ¶ 뒤에 넣는다. 덧붙인 여는 따옴표는 첫 글자와 한 묶음(`.quote-run`)이라 줄 끝에 혼자 남지 않는다(#1221)."""
    _open(page, "lectionary/2026-12-26")
    assert page.evaluate(_ADDED, "second") == ["“"]
    at = page.evaluate("""() => {
      const q = document.querySelector(".lect-reading[data-slot='second'] .quote-added");
      const run = q.parentElement.closest('.quote-run');
      return { run: run ? run.textContent : null, before: (run || q).previousElementSibling?.className };
    }""")
    assert at["before"] == "pilcrow"
    assert at["run"] and at["run"].startswith("“") and len(at["run"]) == 2


def test_lectionary_poetry_closer_stays_with_the_quote_before_it(page):
    """운문 줄이 이미 따옴표로 끝나면 덧붙인 닫는 따옴표도 그 따옴표와 같은 묶음(`.quote-run`)에 넣어 줄이 그 사이에서 나뉘지 않는다."""
    _open(page, "lectionary/2027-05-16")
    assert page.evaluate(_ADDED, "first") == ["”"]
    run = page.evaluate("""() => {
      const q = document.querySelector(".lect-reading[data-slot='first'] .quote-added");
      return { parent: q.parentElement.className, text: q.parentElement.textContent };
    }""")
    assert run["parent"] == "quote-run"
    assert run["text"].endswith("’”")


def test_lectionary_copy_keeps_added_quotes(page):
    """복사한 글에도 덧붙인 따옴표가 들어간다. 화면과 복사한 글이 같다."""
    _open(page, "lectionary/2026-12-16")
    copied = page.evaluate("""() => {
      const articles = document.querySelectorAll(".lect-reading[data-slot='first'] article.chapter-text");
      const verses = [...articles].flatMap((a) => [...a.querySelectorAll('.verse')]);
      const r = document.createRange();
      r.setStartBefore(verses[0]);
      r.setEndAfter(verses[verses.length - 1]);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
      const dt = new DataTransfer();
      articles[0].dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: dt }));
      return dt.getData('text/plain');
    }""")
    # 18절도 「“내가 야훼다. 누가 또 있느냐?」로 끝나므로 6하는 복사한 글의 맨 앞으로 가린다
    assert copied.startswith("“내가 야훼다. 누가 또 있느냐?\n")
    assert "말씀하신다.\n“내가 야훼다. 누가 또 있느냐?”\n" in copied


def test_office_reading_runs_on_across_chapters(page):
    """장의 마지막 절에서 다음 장 1절로 이어지면 한 토막이라 장 경계에서 닫고 다시 열지 않는다."""
    _open(page, "lectionary/2027-12-08?office=evening")
    assert page.evaluate(_ADDED, "second") == ["”"]
    assert page.evaluate(_PLACES, "second") == [{"key": "7", "at": "end"}]


# ── 인용 시트 ─────────────────────────────────────────────────────────────

_COACHMARK_SEEN = "try { localStorage.setItem('bible-cite-coachmark-seen','1'); } catch(_) {}"


def _open_cite(browser, src):
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(_COACHMARK_SEEN)
    page = ctx.new_page()
    page.goto(f"{BASE}/mark/1")
    page.wait_for_selector(".cite-chip", timeout=10_000)
    page.evaluate("""(src) => [...document.querySelectorAll('.cite-chip')]
      .find((c) => c.textContent.includes(src)).click()""", src)
    page.wait_for_selector("#cite-sheet:not([hidden]) #cite-sheet-body .verse", timeout=8_000)
    page.wait_for_timeout(100)
    return ctx, page


_SHEET_ADDED = """() => [...document.querySelectorAll('#cite-sheet-body .quote-added')].map((n) => ({
  text: n.textContent, parent: n.parentElement.className, poetry: n.closest('.verse').classList.contains('verse-poetry'),
}))"""


def test_cite_sheet_fills_closer_in_prose(browser):
    """말라 3:1의 말씀은 2절로 이어지므로 시트의 끝에 닫는 따옴표를 넣는다."""
    ctx, page = _open_cite(browser, "말라 3:1")
    try:
        added = page.evaluate(_SHEET_ADDED)
        assert [a["text"] for a in added] == ["”"]
        assert added[0]["poetry"] is False
    finally:
        ctx.close()


def test_cite_sheet_fills_closer_in_poetry(browser):
    """이사 40:3의 운문 끝에 넣는 닫는 따옴표는 앞 글자와 한 묶음(`.quote-run`)이다."""
    ctx, page = _open_cite(browser, "이사 40:3")
    try:
        added = page.evaluate(_SHEET_ADDED)
        assert [a["text"] for a in added] == ["”"]
        assert added[0]["poetry"] is True
        assert added[0]["parent"] == "quote-run"
    finally:
        ctx.close()


def test_cite_sheet_whole_chapter_adds_none(browser):
    """「› 더 보기」로 넓힌 장 전체에는 넣지 않는다."""
    ctx, page = _open_cite(browser, "말라 3:1")
    try:
        page.click(".cite-sheet-ref-expand")
        page.wait_for_selector("#cite-sheet-body .verse-highlight", timeout=8_000)
        assert page.evaluate("() => document.querySelectorAll('#cite-sheet-body .quote-added').length") == 0
    finally:
        ctx.close()
