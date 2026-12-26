"""E2E: 캘린더 목록은 그날 읽은 기도의 장절 앞에 표시를 둔다(ADR-103 §8, 이슈 #938).

Covers:
  - 읽은 기도의 이름 앞에만 점이 있고 색은 홈의 이번 주 줄과 같은 토큰이다. 읽지 않은 기도의 이름도 같은 자리에서 시작한다. 휴대폰, 폭 320px과
    가장 큰 글자, 세 칸으로 나란히 적는 큰 화면에서 넘치지 않는다. 낮기도와 밤기도의 기록은 목록에 줄이 없어 보이지 않는다
  - 링크 이름은 읽은 기도에 「읽음」을 붙인다
  - 감사성찬례가 여럿인 날(12.25)은 모든 감사성찬례에 표시한다
  - 캘린더를 보는 동안 다른 탭이나 동기화가 기록을 바꾸면 그 줄만 바뀌고 스크롤과 포커스는 그대로다
  - 월간 표의 칸에는 표시가 없고, 미리 보기에는 목록과 같은 표시가 있다
"""

import datetime
import json

import pytest

from .conftest import BASE_URL, CLEAR_APP_STORAGE

KST = datetime.timezone(datetime.timedelta(hours=9))
NOON = datetime.datetime(2026, 12, 23, 12, 0, tzinfo=KST)
OFFICES = {"2026-12-21": "mv", "2026-12-22": "cdm", "2026-12-25": "e"}
SEED = "(offices) => { const r = window.syncStoreV2.loadReading(); r.offices = offices; return window.syncStoreV2.saveReading(r); }"

# 그날의 줄: 기도마다 이름의 글자가 시작하는 자리, 장절의 자리, 점의 자리와 색(토큰의 색과 비교한다)
ROW = """(date) => {
  const li = document.querySelector(`li[data-date="${date}"]`);
  const probe = document.createElement('i'); document.body.append(probe);
  const token = (name) => { probe.style.color = `var(${name})`; return getComputedStyle(probe).color; };
  const left = (node) => { const r = document.createRange(); r.selectNodeContents(node); return r.getClientRects()[0].left; };
  const rows = [...li.querySelectorAll('.cal-row-reading')].map((row) => {
    const name = row.querySelector('.cal-row-office'), refs = row.querySelector('.cal-row-refs'), dot = row.querySelector('.cal-row-read');
    const text = [...name.childNodes].find((n) => n.nodeType === Node.TEXT_NODE);
    const range = document.createRange(); range.selectNodeContents(text); const line = range.getClientRects()[0];
    const d = dot?.getBoundingClientRect(), pad = name.getBoundingClientRect().left;
    return { name: text.textContent, indent: Math.round((line.left - pad) * 10) / 10, below: refs.getBoundingClientRect().top >= line.bottom - 1,
      refs: Math.round((left(refs.querySelector('.cal-row-ref')) - line.left) * 10) / 10,
      dot: d ? { gap: line.left - d.right, off: Math.abs((d.top + d.bottom) / 2 - (line.top + line.bottom) / 2), size: d.width,
        color: getComputedStyle(dot).backgroundColor === token(`--office-${dot.dataset.office}`) ? dot.dataset.office : 'other' } : null };
  });
  probe.remove();
  return { rows, label: li.querySelector('a.cal-row').getAttribute('aria-label'), wide: document.documentElement.scrollWidth > innerWidth };
}"""


def _context(browser, width, height=800, font=None):
    ctx = browser.new_context(viewport={"width": width, "height": height}, timezone_id="Asia/Seoul", has_touch=width < 700, is_mobile=width < 700)
    size = f"localStorage.setItem('bible-font-size', '{font}');" if font else ""
    ctx.add_init_script(f"if (!localStorage.getItem('e2e-seeded')) {{ {CLEAR_APP_STORAGE} {size} localStorage.setItem('e2e-seeded', '1'); }}")
    return ctx


def _open(page, path, offices=OFFICES):
    page.clock.set_fixed_time(NOON)
    page.goto(f"{BASE_URL}/")
    page.wait_for_function("() => window.syncStoreV2 && window.navigate")
    assert page.evaluate(SEED, offices) is not False
    page.goto(f"{BASE_URL}/{path}")
    page.wait_for_selector(".cal-row-refs, .cal-week-row")
    page.evaluate("() => document.fonts.ready")


@pytest.mark.parametrize("width,font,stacked", [(390, None, False), (320, 24, True), (1280, None, True)])
def test_read_offices_have_a_dot_and_every_name_starts_at_the_same_place(browser, width, font, stacked):
    ctx = _context(browser, width, font=font)
    try:
        page = ctx.new_page()
        _open(page, "calendar/list/2026-12-21")
        row = page.evaluate(ROW, "2026-12-21")
        assert [(r["name"], r["dot"] and r["dot"]["color"]) for r in row["rows"]] == [
            ("감사성찬례", None), ("아침기도", "morning"), ("저녁기도", "evening")], row
        # 낮기도와 밤기도를 읽은 날에도 줄이 있는 아침기도의 표시만 있다
        other = page.evaluate(ROW, "2026-12-22")
        assert [bool(r["dot"]) for r in other["rows"]] == [False, True, False], other
        none = page.evaluate(ROW, "2026-12-23")
        assert not any(r["dot"] for r in none["rows"]) and "읽음" not in none["label"], none
        every = row["rows"] + other["rows"] + none["rows"]
        assert len({r["indent"] for r in every}) == 1 and every[0]["indent"] > 12, every
        assert all(r["below"] is stacked for r in every), every
        if stacked:   # 장절이 이름 아래에 있으면 이름과 같은 자리에서 시작한다
            assert all(abs(r["refs"]) <= 1 for r in every), every
        for r in every:
            if r["dot"]:
                assert r["dot"]["size"] == 8 and r["dot"]["gap"] >= 4 and r["dot"]["off"] <= 2, r
        assert "아침기도 읽음 " in row["label"] and "저녁기도 읽음 " in row["label"] and "감사성찬례 읽음" not in row["label"], row["label"]
        assert not row["wide"]
        christmas = page.evaluate(ROW, "2026-12-25")
        assert [r["dot"]["color"] for r in christmas["rows"] if r["name"] == "감사성찬례"] == ["eucharist"] * 3, christmas
    finally:
        ctx.close()


@pytest.mark.parametrize("way", ["tab", "sync"])
def test_a_changed_record_redraws_only_its_row_in_place(browser, way):
    ctx = _context(browser, 390)
    try:
        page = ctx.new_page()
        _open(page, "calendar/list/2026-12-21")
        page.locator("li[data-date='2026-12-23'] a.cal-row").focus()
        before = page.evaluate("""() => {
          window.__rows = [...document.querySelectorAll('li[data-date] .cal-row-readings')];
          return { y: scrollY, h: document.querySelector("li[data-date='2026-12-23']").getBoundingClientRect().height };
        }""")
        offices = {**OFFICES, "2026-12-23": "e"}
        if way == "tab":
            other = ctx.new_page()
            other.goto(f"{BASE_URL}/version.json")
            other.evaluate("""(offices) => { const d = JSON.parse(localStorage.getItem('bible-bookmarks-v2'));
              d.reading.offices = offices; localStorage.setItem('bible-bookmarks-v2', JSON.stringify(d)); }""", offices)
        else:   # 동기화는 병합한 문서를 저장한 뒤 이것을 부른다(state-machine.js, 유닛 시험)
            page.evaluate(SEED, offices)
            page.evaluate("() => window.calendarMarks.refresh()")
        page.wait_for_selector("li[data-date='2026-12-23'] .cal-row-read[data-office='eucharist']")
        after = page.evaluate("""() => ({
          y: scrollY, h: document.querySelector("li[data-date='2026-12-23']").getBoundingClientRect().height,
          gone: window.__rows.filter((r) => !r.isConnected).length,
          focus: document.activeElement?.closest('li[data-date]')?.dataset.date, label: document.activeElement?.getAttribute('aria-label') })""")
        assert after["gone"] == 1 and after["focus"] == "2026-12-23" and "감사성찬례 읽음 " in after["label"], after
        assert after["y"] == before["y"] and after["h"] == before["h"], (before, after)
    finally:
        ctx.close()


def test_the_month_table_marks_only_the_preview(browser):
    ctx = _context(browser, 1280, 900)
    try:
        page = ctx.new_page()
        _open(page, "calendar/2026-12")
        cell = page.locator("a.cal-cell[data-date='2026-12-21']")
        assert page.locator(".cal-row-read").count() == 0 and "읽음" not in cell.get_attribute("aria-label")
        cell.focus()
        page.wait_for_selector("#cal-peek:not([hidden]) .cal-row-read")
        assert page.locator("#cal-peek .cal-row-read").evaluate_all("(els) => els.map((e) => [e.dataset.office, e.getAttribute('aria-label')])") == [
            ["morning", "읽음"], ["evening", "읽음"]]
        page.keyboard.press("Escape")
        # 표를 보는 동안 바뀐 기록은 다음에 여는 미리 보기에 있다
        page.evaluate(SEED, {**OFFICES, "2026-12-23": "e"})
        page.evaluate("() => window.calendarMarks.refresh()")
        page.locator("a.cal-cell[data-date='2026-12-23']").focus()
        page.wait_for_selector("#cal-peek:not([hidden]) .cal-row-read[data-office='eucharist']")
    finally:
        ctx.close()
