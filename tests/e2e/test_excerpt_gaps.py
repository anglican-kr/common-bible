"""E2E: 발췌가 건너뛴 자리의 다음 절은 새 단락으로 시작한다(ADR-038 §3 「독서 렌더」, 사용자 결정 2026-12-24, 이슈 #1097).

화면은 장 데이터의 단락 표시(¶)로만 단락을 나누므로, 장 전체가 한 단락인 말라 3장에서 「말라 3:1-4, 23-24」의 4절과 23절이 한 단락으로
이어졌다. 건너뛴 자리(복사 출처가 쉼표로 적는 자리)의 다음 절 앞에 줄글은 단락 사이의 간격(`.paragraph-break`), 운문 줄은 연 사이의
간격(`.stanza-break`)을 둔다. 장을 넘는 발췌는 다음 장의 글 위에 같은 간격을 둔다(`.lect-gap-before`). 날짜마다 실데이터에서 보는 것은
다음과 같다(2026-12-24 확인).

  2026-12-23 제1독서 말라 3:1-4, 23-24(줄글): 23절 앞에 단락 간격. 4절 끝 「”」와 23절 앞 「“」(덧붙인 따옴표)는 그대로. 예식문(`?rite=1`)도 같다
  2026-12-01 시편 72:1-4, 18-19(전례시편, 운문): 18절 앞에 연 간격
  2026-12-13 제1독서 이사 61:1-4, 8-11(운문): 8절 앞에 연 간격
  2026-12-27 아침기도 제1독서 이사 62:6-7, 10-12(운문): 10절 앞에 연 간격. 성무일과 탭도 같다
  2027-05-13 제1독서 사도 22:30, 23:6-11(줄글, 장을 넘는다): 23장의 글 위에 단락 간격
  2027-05-16 시편 104:24-34, 35하(반절): 35상을 버리므로 35하 앞에 연 간격
  2027-06-18 제1독서 2고린 11:18, 21하-30(줄글, 반절): 21하 앞에 단락 간격
  2026-12-14 제1독서 민수 24:2-7, 15-17: 운문 뒤의 줄글(15절) 앞에 단락 간격
  2027-09-25 제1독서 즈가 2:5-9, 14-15: 줄글 뒤의 운문(14절) 앞의 단락 간격을 연 간격으로 바꾼다
  2027-05-16 복음 요한 15:26-27, 16:4하-15(장을 넘고 반절): 16장의 글 위에 단락 간격
  2027-12-08 저녁기도 서신 묵시 1:17-2:7: 1장 끝에서 2장 1절로 이어지므로 간격이 없다


번역이 절의 자리를 옮겨 실은 장을 지나는 독서는 성서 본문 화면과 같은 차례다(사용자 결정 2026-12-27, 이슈 #1103):

  2027-01-11 아침기도 구약 이사 40:12-23: 19절 뒤에 41:6-7. 2027-01-13의 이사 41:1-16에는 6-7절이 없다
  2027-03-05 제1독서 호세 14:2-10: 5절 뒤에 13:14
  2026-09-10, 11 아침기도 구약 욥 31장: 38, 39, 40ㄱ은 31:1-23의 8절 뒤에 있고 31:24-40은 24절부터다
  2027-10-10 제1독서 아모 5:6-7, 10-15(둘째 트랙): 6, 9, 8, 7, 10. 건너뛴 자리가 없다

실데이터(data/ 서브모듈)가 필요하다. 로컬 전용이다(CLAUDE.md 「테스트」).
"""
import pytest

pytestmark = pytest.mark.usefixtures("frozen_today")

BASE = "http://localhost:8080"

# 한 독서 칸의 줄마다 그 앞의 간격. 줄글 절 앞의 병행 ※는 건너뛰고, 글의 첫 줄이면 글에 붙은 간격(`lect-gap-before`)을 읽는다.
# 운문의 행 구분(`hemistich`)만 있는 줄과 간격이 없는 줄은 빼고, 「장:절=간격」을 문서 차례로 돌려준다.
_BREAKS = """
(slot) => {
  const sec = [...document.querySelectorAll(`.lect-reading[data-slot='${slot}']`)].find((s) => s.getClientRects().length);
  const out = [];
  for (const art of sec.querySelectorAll('article.chapter-text')) {
    [...art.querySelectorAll('.verse[data-vkey]')].forEach((line, i) => {
      let n = line.previousElementSibling;
      while (n && n.matches('.parallel-anchor')) n = n.previousElementSibling;
      const marks = [];
      for (; n && n.matches('.hemistich-break, .paragraph-break, .stanza-break'); n = n.previousElementSibling) marks.push(n.className.replace('-break', ''));
      let b = marks.join('+');
      if (i === 0) b = [...art.classList].filter((c) => c.startsWith('lect-gap')).join(',');
      if (b && b !== 'hemistich') out.push(`${art.dataset.chapter}:${line.getAttribute('data-vkey').split('/')[0]}=${b}`);
    });
  }
  return out;
}
"""

# 칸의 절 줄의 `data-vkey` 차례(인스턴스 키만)
_KEYS = """
(slot) => [...[...document.querySelectorAll(`.lect-reading[data-slot='${slot}']`)].find((s) => s.getClientRects().length)
  .querySelectorAll('.verse[data-vkey]')].map((l) => l.getAttribute('data-vkey').split('/')[0])
"""


def _open(page, path):
    page.goto(f"{BASE}/{path}")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    page.wait_for_timeout(100)


def test_prose_gap_starts_a_paragraph(page):
    """말라 3:1-4, 23-24는 23절 앞에서 단락이 나뉜다. ¶로 시작하는 1절 앞에는 더하지 않고, 절의 줄과 그 차례, 덧붙인 따옴표는 그대로다."""
    _open(page, "lectionary/2026-12-23")
    assert page.evaluate(_BREAKS, "first") == ["3:23=paragraph"]
    keys = page.evaluate(_KEYS, "first")
    assert [k.split("~")[0] for k in keys] == ["1", "2", "3", "4", "23", "24"]
    assert page.locator(".lect-reading[data-slot='first'] #first-mal-3-v23").count() == 1
    # 간격은 글자가 없고 스크린 리더가 읽지 않는 요소다
    gap = page.evaluate("""() => { const g = document.querySelector(".lect-reading[data-slot='first'] .paragraph-break");
        return { text: g.textContent, role: g.getAttribute('role'), next: g.nextElementSibling.getAttribute('data-vkey').split('/')[0] }; }""")
    assert gap == {"text": "", "role": "presentation", "next": "23"}
    added = page.evaluate("""() => [...document.querySelectorAll(".lect-reading[data-slot='first'] .quote-added")]
        .map((n) => n.textContent + n.closest('.verse').getAttribute('data-vkey').split('/')[0])""")
    assert added == ["”4", "“23"]
    # 위아래로 떨어져 보인다: 23절의 첫 줄은 4절의 마지막 줄 아래에 단락 간격만큼 떨어져 있다
    drop = page.evaluate("""() => { const s = document.querySelector(".lect-reading[data-slot='first']");
        const r4 = [...s.querySelector('[data-vkey^="4/"]').getClientRects()].pop();
        const r23 = s.querySelector('[data-vkey^="23/"]').getClientRects()[0];
        return r23.top - r4.bottom; }""")
    assert drop > 8


def test_rite_form_breaks_the_same(page):
    """감사성찬례 예식문 안의 독서(`bare`)도 같은 함수로 그려 23절 앞에서 단락이 나뉜다."""
    _open(page, "lectionary/2026-12-23?rite=1")
    assert page.evaluate(_BREAKS, "first") == ["3:23=paragraph"]


@pytest.mark.parametrize("path, slot, expected", [
    ("lectionary/2026-12-01", "psalm", ["72:18=stanza"]),
    ("lectionary/2026-12-13", "first", ["61:8=stanza"]),
    ("lectionary/2026-12-27?office=morning", "first", ["62:10=stanza"]),
], ids=["psalm-72", "isaiah-61", "office-isaiah-62"])
def test_poetry_gap_starts_a_stanza(page, path, slot, expected):
    """운문 줄에서 건너뛴 자리는 연 사이의 간격이다. 감사성찬례 탭의 전례시편과 예언서, 성무일과 탭이 같다."""
    _open(page, path)
    assert page.evaluate(_BREAKS, slot) == expected


def test_half_verse_gap_starts_a_stanza(page):
    """시편 104:24-34, 35하는 35상을 버리므로 35하 앞이 건너뛴 자리다. 복사 출처가 「34, 35하」로 나누는 자리와 같다."""
    _open(page, "lectionary/2027-05-16")
    assert page.evaluate(_BREAKS, "psalm") == ["104:35=stanza"]


@pytest.mark.parametrize("path, slot, expected", [
    ("lectionary/2027-06-18", "first", ["11:21=paragraph", "11:30=paragraph"]),   # 30절은 데이터의 ¶ 단락
    ("lectionary/2026-12-14", "first", ["24:3=paragraph", "24:15=paragraph", "24:15=paragraph"]),   # 3절과 15절 둘째 줄은 줄글에서 운문으로 바뀌는 자리
    ("lectionary/2027-09-25", "first", ["2:14=stanza"]),
], ids=["2cor-11-half", "num-24-poetry-to-prose", "zech-2-prose-to-poetry"])
def test_gap_between_prose_and_poetry(page, path, slot, expected):
    """줄글의 반절(2고린 11:21하), 운문 뒤의 줄글(민수 24:15), 줄글 뒤의 운문(즈가 2:14)도 같다. 줄글에서 운문으로 바뀌는 자리에 원래 있던
    단락 간격은 연 간격으로 바뀌고 겹치지 않는다."""
    _open(page, path)
    assert page.evaluate(_BREAKS, slot) == expected


@pytest.mark.parametrize("path, slot, expected", [
    ("lectionary/2027-05-13", "first", ["23:6=lect-gap-before", "23:11=paragraph"]),
    ("lectionary/2027-05-16", "gospel", ["16:4=lect-gap-before", "16:12=paragraph"]),
], ids=["acts-22-23", "john-15-16"])
def test_cross_chapter_gap_puts_space_above_the_next_chapter(page, path, slot, expected):
    """장을 넘는 발췌는 다음 장의 글 위에 단락 간격을 둔다(23:11과 16:12는 데이터의 ¶ 단락이다). 간격만큼 위가 떨어진다."""
    _open(page, path)
    assert page.evaluate(_BREAKS, slot) == expected
    margin = page.evaluate("""(slot) => parseFloat(getComputedStyle(document.querySelector(`.lect-reading[data-slot='${slot}'] .lect-gap-before`)).marginTop)""", slot)
    assert margin > 8


def test_chapters_that_run_on_get_no_space(page):
    """1장의 마지막 절에서 2장 1절로 이어지는 묵시 1:17-2:7은 건너뛴 자리가 없어 2장의 글 위에 간격이 없다."""
    _open(page, "lectionary/2027-12-08?office=evening")
    assert page.locator(".lect-reading[data-slot='second'] .lect-gap-before").count() == 0
    assert page.locator(".lect-reading[data-slot='second'] article.chapter-text").count() == 2


def test_copy_across_the_gap_keeps_the_paragraph_and_the_citation(page):
    """건너뛴 자리를 지나도록 고른 글을 복사하면 ¶ 단락처럼 그 자리에 빈 줄이 들어가고, 출처는 그대로 「3:1-4, 23-24」다."""
    _open(page, "lectionary/2026-12-23")
    copied = page.evaluate("""() => {
      const article = document.querySelector(".lect-reading[data-slot='first'] article.chapter-text");
      const verses = [...article.querySelectorAll('.verse')];
      const r = document.createRange();
      r.setStartBefore(verses[0]);
      r.setEndAfter(verses[verses.length - 1]);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
      const dt = new DataTransfer();
      article.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: dt }));
      return dt.getData('text/plain');
    }""")
    assert "나에게 기쁨이 되리라.”\n\n“이 야훼가 나타날 날" in copied
    assert "3:1-4, 23-24" in copied


def test_no_doubled_breaks_in_gapped_readings(page):
    """간격을 더한 자리에 이미 있던 간격이 겹치지 않는다. 단락이나 연 간격 둘이 맞닿은 곳이 없다."""
    for path in ("lectionary/2026-12-23", "lectionary/2027-05-16", "lectionary/2027-05-13", "lectionary/2026-12-23?office=evening"):
        _open(page, path)
        doubled = page.evaluate("""() => [...document.querySelectorAll('.lect-reading :is(.paragraph-break, .stanza-break)')]
            .filter((n) => n.previousElementSibling?.matches('.paragraph-break, .stanza-break')).length""")
        assert doubled == 0, path


# 장마다 절의 차례(인스턴스 키, 줄이 여럿인 절은 한 번). 독서 칸과 성서 본문 화면을 같은 함수로 읽는다
_ORDER = """
(sel) => { const root = [...document.querySelectorAll(sel)].find((s) => s.getClientRects().length); const out = {};
  for (const art of root.matches('article') ? [root] : root.querySelectorAll('article.chapter-text')) {
    out[art.dataset.chapter ?? ''] = [...art.querySelectorAll('.verse[data-vkey]')].map((l) => l.getAttribute('data-vkey').split('/')[0]).filter((k, i, a) => k !== a[i - 1]);
  }
  return out; }
"""


@pytest.mark.parametrize("path, slot, chapter, expected", [
    ("lectionary/2027-01-11?office=morning", "first", "isa/40", [*range(12, 20), "6_c41", "7_c41", *range(20, 24)]),
    ("lectionary/2027-01-13?office=morning", "first", "isa/41", [*range(1, 6), *range(8, 17)]),
    ("lectionary/2027-10-10?track=2", "first", "amos/5", [6, 9, 8, 7, *range(10, 16)]),
    ("lectionary/2027-03-05", "first", "hos/14", [2, 3, 4, 5, "14_c13", 6, 7, 8, 9, 10]),
    ("lectionary/2026-09-10?office=morning", "first", "job/31", [*range(1, 9), 38, 39, "40a", *range(9, 24)]),
    ("lectionary/2026-09-11?office=morning", "first", "job/31", [*range(24, 38), "40b"]),
], ids=["isaiah-40", "isaiah-41", "amos-5", "hosea-14", "job-31-first", "job-31-second"])
def test_readings_follow_the_order_of_the_chapter_view(page, path, slot, chapter, expected):
    """번역이 자리를 옮겨 실은 절이 있는 독서는 성서 본문 화면의 그 장에서 이어진 한 토막과 같다(#1103)."""
    _open(page, path)
    num = chapter.split("/")[1]
    got = page.evaluate(_ORDER, f".lect-reading[data-slot='{slot}']")[num]
    assert got == [str(k) for k in expected]
    if "6_c41" in got:   # 옮겨 실린 절의 번호는 본래 장과 함께 보인다
        assert page.locator(".lect-reading [data-chapter-ref='41'] .verse-num").first.get_attribute("data-v") == "41:6"
    page.goto(f"{BASE}/{chapter}")
    page.wait_for_selector("#app article .verse[data-vkey]", timeout=20_000)
    whole = list(page.evaluate(_ORDER, "#app article.chapter-text").values())[0]
    start = whole.index(got[0])
    if chapter == "job/31" and got[-1] == "40b" or chapter == "isa/41":
        assert [k for k in whole if k in got] == got
    else:
        assert whole[start:start + len(got)] == got


# 고른 줄만 끌어 선택해 복사하고, 복사된 글을 돌려준다
_COPY = """
(keys) => {
  const lines = [...document.querySelectorAll(".lect-reading[data-slot='first'] .verse[data-vkey]")]
    .filter((l) => keys.includes(l.getAttribute('data-vkey').split('/')[0]));
  const range = document.createRange();
  range.setStart(lines[0], 0);
  range.setEnd(lines.at(-1), lines.at(-1).childNodes.length);
  const sel = getSelection(); sel.removeAllRanges(); sel.addRange(range);
  const dt = new DataTransfer();
  lines[0].dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: dt }));
  return dt.getData('text/plain');
}
"""


def test_copying_only_moved_in_verses_cites_their_own_chapter(page):
    """독서에서 다른 장에서 옮겨 실린 절만 복사하면 출처는 본래 장이다. 이 장의 절과 함께 복사하면 이 장의 절만 적는다(ADR-038 §3)."""
    _open(page, "lectionary/2027-01-11?office=morning")
    assert page.evaluate(_COPY, ["6_c41", "7_c41"]).endswith("— 이사야 41:6-7 (공동번역성서)")
    assert page.evaluate(_COPY, ["19", "20"]).endswith("— 이사야 40:19-20 (공동번역성서)")


def test_copying_a_reading_that_shows_one_half_verse_cites_the_half(page):
    """욥 31:24-40에는 40ㄴ만 있다. 37절부터 끝까지 복사하면 출처는 40절 전체가 아니라 그 반쪽이다."""
    _open(page, "lectionary/2026-09-11?office=morning")
    assert page.evaluate(_COPY, ["37", "40b"]).endswith("— 욥기 31:37, 40ㄴ (공동번역성서)")
