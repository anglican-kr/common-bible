"""E2E: 작은 화면의 상단 바 — 제목은 왼쪽, 단추는 오른쪽 (ADR-062, ADR-085).

  ① 모든 화면에서 제목은 왼쪽에서 시작하고 단추는 오른쪽 끝이다. 맨 오른쪽 그림은 제목과 같은 여백에서 끝난다(§1)
  ② 캘린더와 전례독서: 왼쪽에 달이나 날짜와 ‹ ›, 오른쪽 끝에 「오늘」 월간 달력 단추(ADR-085 §1). 날을 옮겨도 ‹ ›가 움직이지 않고(ADR-085 §2),
     맨 오른쪽 그림이 끝나는 자리가 두 화면에서 같다. 전례독서는 그 앞에 글자 단추와 공유 단추가 있다(ADR-116 §1)
  ③ 달과 날짜의 표기 — 폭에 따라 「2027년 1월 2일」, 「27년 1월 2일」, 「1월 2일」, 「2일」. 가장 긴 날짜로 정해 날을 옮겨도 같다. 가장 큰 글자에
     320px보다 좁은 화면에서는 제목 글씨를 줄인다(§4)
  ④ 달력을 내리면 달력의 머리가 상단 바의 글자와 ‹ › 자리에 들어가고(달력의 ‹ ›는 머리의 제목 바로 오른쪽, ADR-085 §3), ‹ ›는 달력만
     옮기며, 닫으면 돌아온다(§3)
  ⑤ 「오늘」은 오늘의 날을 적은 캘린더 아이콘이고 월간 달력 단추와 크기가 같다(§5). ‹ ›의 그림도 같은 크기다. 큰 화면의 ‹ ›는 캘린더와
     전례독서에서 같은 자리다. 오늘의 전례독서에서는 「오늘」을 숨기고 그 왼쪽의 글자 단추가 오른쪽으로 붙으며, 「오늘」이 나타나고 사라질
     때 단추가 옮겨 간다(ADR-084 §1)
  ⑥ 호버할 수 없는 기기에서는 제목 표시줄 단추의 모서리가 없어 누를 때의 탭 강조가 모두 정사각형이다. 호버할 수 있는 기기의 원 바탕은
     그대로다(이슈 #1322)

실데이터(data/ 서브모듈)가 필요하다 — 로컬 전용(CLAUDE.md 「테스트」).
"""
import datetime
import re

import pytest

from .conftest import CLEAR_APP_STORAGE, IPHONE_UA, press_center, pseudo_session, style_in_state


# 고정한 날짜를 「오늘이 아닌 날」로 여는 시험이 있어 브라우저의 오늘을 고정한다(conftest.py `frozen_today`, 이슈 #1063)
pytestmark = pytest.mark.usefixtures("frozen_today")

BASE = "http://localhost:8080"

# 상단 바 안의 보이는 글의 왼쪽 끝 — 위치가 정해진 단추(position: absolute)와 숨긴 글(sr-only, 접근성 이름만)은 뺀다.
TITLE_TEXT_LEFT = """() => {
  const title = document.getElementById('page-title');
  const walker = document.createTreeWalker(title, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.textContent.trim()) continue;
    const parent = n.parentElement;
    if (parent.closest('.sr-only, .fit-probe, .title-actions, .title-bookmark-btn, .title-back-btn')) continue;
    const range = document.createRange();
    range.selectNodeContents(n);
    const r = range.getBoundingClientRect();
    if (r.width > 0) return r.left;
  }
  return null;
}"""

# 단추 안에서 보이는 마지막 그림의 오른쪽 끝. Phosphor 그림은 채운 도형이라 선 굵기를 더하지 않는다(ADR-108)
GLYPH_RIGHT = """(sel) => {
  const svgs = [...document.querySelector(sel).querySelectorAll('svg')].filter((g) => g.getClientRects().length);
  const g = svgs[svgs.length - 1];
  const box = g.getBBox();
  const m = g.getScreenCTM();
  return m.a * (box.x + box.width) + m.e;
}"""

# 단추(‹ 등) 안의 그림의 왼쪽 끝
GLYPH_LEFT = """(sel) => {
  const g = document.querySelector(sel).querySelector('svg');
  return g.getScreenCTM().a * g.getBBox().x + g.getScreenCTM().e;
}"""

# 날짜 이동 줄의 보이는 달이나 날짜 — 표기 가운데 보이는 것
SHOWN_DATE = """() => {
  // 달력이 열린 동안의 머리는 해와 달의 두 단추다(ADR-093 §5). 보이는 표기를 빈칸으로 잇는다
  const chips = document.querySelector('#page-title .cal-picker-ym');
  if (chips) return [...chips.querySelectorAll('.cal-picker-chip > span')].filter((e) => e.getClientRects().length).map((e) => e.textContent).join(' ');
  const len = [...document.querySelectorAll('#page-title .fit-len')].find((e) => e.getClientRects().length);
  return len ? len.textContent : null;
}"""
HEAD = "#page-title > .lect-bar-title > .cal-picker-ym"
YEAR_CHIP = f"{HEAD} .cal-picker-chip[data-step=year]"
MONTH_CHIP = f"{HEAD} .cal-picker-chip[data-step=month]"


def _context(browser, width=390, height=844, font=None):
    ctx = browser.new_context(viewport={"width": width, "height": height}, user_agent=IPHONE_UA)
    script = CLEAR_APP_STORAGE
    if font:
        script += f"try {{ localStorage.setItem('bible-font-size', '{font}'); }} catch (_) {{}}"
    ctx.add_init_script(script)
    return ctx


def _box(page, selector):
    return page.evaluate(
        """(sel) => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect();
            return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width }; }""",
        selector,
    )


def _content_edges(page):
    """상단 바의 글이 들어가는 왼쪽 끝과 오른쪽 끝(#page-title의 테두리 상자)."""
    return page.evaluate(
        """() => { const r = document.getElementById('page-title').getBoundingClientRect(); return [r.left, r.right]; }"""
    )


def _open(page, path, ready):
    page.goto(f"{BASE}{path}")
    page.wait_for_selector(ready, timeout=20_000)
    page.wait_for_timeout(150)


@pytest.mark.parametrize("path, ready, button", [
    ("/old_testament", ".book-list", ".title-bookmark-btn"),
    ("/gen/1", ".chapter-text .verse", ".title-bookmark-btn"),
    ("/search?q=%EC%82%AC%EB%9E%91", "#search-inpage-bar", None),
])
def test_title_starts_at_the_left_and_buttons_stand_at_the_right(browser, path, ready, button):
    """① 제목의 첫 글자가 상단 바의 왼쪽 끝에 있고, 단추는 오른쪽 끝에 있다(ADR-062 §1)."""
    ctx = _context(browser)
    page = ctx.new_page()
    _open(page, path, ready)
    left, right = _content_edges(page)
    assert abs(page.evaluate(TITLE_TEXT_LEFT) - left) <= 1
    if button:
        # 그림의 오른쪽 끝이 상단 바의 글이 끝나는 자리에 있다. 왼쪽의 제목과 같은 여백이다
        assert abs(page.evaluate(GLYPH_RIGHT, f"#page-title > {button}") - right) <= 1.5
    ctx.close()


def test_long_title_does_not_run_under_the_list_button(browser):
    """① 오른쪽 단추가 있는 줄은 그만큼 안쪽 여백을 두어 긴 제목이 북마크 목록 단추 밑으로 들어가지 않는다."""
    ctx = _context(browser, width=320, height=568)
    page = ctx.new_page()
    _open(page, "/1thess/5", ".chapter-text .verse")
    actions = _box(page, "#page-title > .title-bookmark-btn")
    content_right = page.evaluate(
        """() => { const t = document.getElementById('page-title'); const r = t.getBoundingClientRect();
            return r.right - parseFloat(getComputedStyle(t).paddingRight); }"""
    )
    assert content_right <= actions["left"] + 0.5
    ctx.close()


BARS = [("/calendar/list/2027-01-15", ".cal-list .cal-row"), ("/lectionary/2027-01-02", ".lect-day")]


# 상단 바의 단추: 글자 칸의 ‹ ›(ADR-085 §1)와 오른쪽 칸의 단추를 문서의 차례로
BAR_CONTROLS = "#page-title > .lect-bar-title > .lect-datenav-btn, #page-title > .lect-bar-end > *"


def _bar_controls(page):
    return page.evaluate(
        """(sel) => [...document.querySelectorAll(sel)]
            .filter((e) => e.getClientRects().length)
            .map((e) => { const r = e.getBoundingClientRect();
              return { kind: e.matches('.lect-today') ? 'today' : e.matches('.cal-picker-trigger') ? 'calendar' : e.matches('.title-type-btn') ? 'type' : e.dataset.focusKey,
                       left: Math.round(r.left * 10) / 10, right: Math.round(r.right * 10) / 10 }; })""",
        BAR_CONTROLS,
    )


def test_date_bar_has_the_text_at_the_left_and_the_buttons_at_the_right(browser):
    """② 왼쪽에 달이나 날짜와 ‹ ›, 오른쪽 끝에 「오늘」 월간 달력 단추가 화면의 차례와 문서의 차례로 같다(ADR-085 §1). 전례독서는 「오늘」 앞에
    글자 단추와 공유 단추가 있다(ADR-101 §6, ADR-116 §1). 「오늘」과 월간 달력 단추의 자리는 두 화면이 같다."""
    ctx = _context(browser)
    page = ctx.new_page()
    seen = []
    for path, ready in BARS:
        _open(page, path, ready)
        left, right = _content_edges(page)
        assert abs(page.evaluate(TITLE_TEXT_LEFT) - left) <= 1, path
        controls = _bar_controls(page)
        end = ["type", "share", "today", "calendar"] if "lectionary" in path else ["today", "calendar"]
        assert [c["kind"] for c in controls] == ["prev", "next", *end], path
        assert all(a["right"] <= b["left"] + 0.5 for a, b in zip(controls, controls[1:])), path
        assert abs(page.evaluate(GLYPH_RIGHT, "#page-title > .lect-bar-end > :last-child") - right) <= 1.5, path
        # ‹의 누르는 영역은 글자 칸과 8px 겹치고(큰 화면과 같다), 보이는 글은 ‹ 그림보다 8px 넘게 앞에서 끝난다(ADR-085 §2)
        cell = _box(page, "#page-title > .lect-bar-title > .lect-date")["right"]
        assert abs(cell - 8 - controls[0]["left"]) <= 0.5, path
        text = page.evaluate("""() => [...document.querySelectorAll('#page-title .fit-len')].find((e) => e.getClientRects().length)
            .getBoundingClientRect().right""")
        assert text + 8 <= page.evaluate(GLYPH_LEFT, "#page-title > .lect-bar-title > a.lect-datenav-btn"), path
        # › 와 오른쪽 칸 사이는 비어 있다(전례독서는 글자 단추와 공유 단추만큼 좁다)
        assert controls[2]["left"] - controls[1]["right"] > (4 if "lectionary" in path else 20), path
        seen.append(controls[-2:])
    assert seen[0] == seen[1]
    ctx.close()


@pytest.mark.parametrize("width, dates", [
    (390, [("/lectionary/2027-01-02", ".lect-day"), ("/lectionary/2027-12-28", ".lect-day"), ("/lectionary/2027-09-09", ".lect-day")]),
    (390, [("/calendar/list/2027-01-15", ".cal-list .cal-row"), ("/calendar/list/2027-12-15", ".cal-list .cal-row")]),
    (320, [("/lectionary/2027-01-02", ".lect-day"), ("/lectionary/2027-12-28", ".lect-day")]),
], ids=["390px-lectionary", "390px-calendar", "320px-lectionary"])
def test_steps_stay_put_from_date_to_date(browser, width, dates):
    """② 글자 칸이 고른 표기의 가장 긴 글의 폭이라 1월 2일에서 12월 28일로 옮겨도 ‹ ›가 움직이지 않는다(ADR-085 §2)."""
    ctx = _context(browser, width=width)
    page = ctx.new_page()
    seen = []
    for path, ready in dates:
        _open(page, path, ready)
        seen.append([_box(page, f"#page-title a.lect-datenav-btn[data-focus-key='{k}']")["left"] for k in ("prev", "next")])
    assert all(abs(a[0] - seen[0][0]) <= 0.5 and abs(a[1] - seen[0][1]) <= 0.5 for a in seen), seen
    ctx.close()


# 전례독서의 줄에는 글자 단추와 공유 단추가 있어(ADR-101 §6, ADR-116 §1) 캘린더보다 먼저 줄어든다. 연도를 먼저, 그다음 월을 숨긴다(ADR-062 §4)
@pytest.mark.parametrize("width, path, ready, shown", [
    (430, "/lectionary/2027-01-02", ".lect-day", "27년 1월 2일"),
    (402, "/lectionary/2027-01-02", ".lect-day", "1월 2일"),
    (390, "/lectionary/2027-01-02", ".lect-day", "1월 2일"),
    (320, "/lectionary/2027-01-02", ".lect-day", "2일"),
    (390, "/calendar/list/2027-01-15", ".cal-list .cal-row", "2027년 1월"),
    (320, "/calendar/list/2027-01-15", ".cal-list .cal-row", "2027년 1월"),
])
def test_date_length_follows_the_width(browser, width, path, ready, shown):
    """③ 들어가는 가장 긴 표기를 보인다. 스크린 리더는 전체를 읽는다(ADR-062 §4)."""
    ctx = _context(browser, width=width)
    page = ctx.new_page()
    _open(page, path, ready)
    assert page.evaluate(SHOWN_DATE) == shown
    full = "2027년 1월 2일 (토)" if "lectionary" in path else "2027년 1월"
    assert page.locator("#page-title .lect-date .sr-only").text_content() == full
    assert page.locator("#page-title .cal-picker-trigger").get_attribute("aria-label").startswith(full)
    # 한 줄이고 날짜 칸 안에서 끝난다. 글은 ‹ 그림 앞에서 끝난다(`test_date_bar_has_the_text_at_the_left_and_the_buttons_at_the_right`)
    text = page.evaluate(
        """() => { const e = [...document.querySelectorAll('#page-title .fit-len')].find((x) => x.getClientRects().length);
            return { rects: e.getClientRects().length, right: e.getBoundingClientRect().right }; }"""
    )
    assert text["rects"] == 1
    assert text["right"] <= _box(page, "#page-title > .lect-bar-title")["right"] + 0.5
    ctx.close()


def test_date_length_is_chosen_by_the_longest_date(browser):
    """③ 폭 432px의 전례독서(글자 단추와 공유 단추가 있다, ADR-101 §6, ADR-116 §1)는 날이 짧아도 길어도 두 자리 연도이고, 402px은 연도가,
    360px은 월까지 없다. 「1월 2일」이 들어가는 폭이어도 「12월 28일」이 들어가지 않으면 날을 옮겨도 같게 「2일」이다."""
    ctx = _context(browser, width=432)
    page = ctx.new_page()
    for width, short, long in ((432, "27년 1월 2일", "27년 12월 28일"), (402, "1월 2일", "12월 28일"), (360, "2일", "28일")):
        page.set_viewport_size({"width": width, "height": 844})
        for path, shown in (("/lectionary/2027-01-02", short), ("/lectionary/2027-12-28", long)):
            _open(page, path, ".lect-day")
            assert page.evaluate(SHOWN_DATE) == shown, (width, path)
    ctx.close()


# 보이는 날짜와 단계, 「오늘」과 공유 단추. 폭을 바꾸면 제목 줄은 몇 프레임 뒤에 다시 맞춰지므로, 날짜가 칸 안에 들어올 때까지는 null이다. 0.5px은 앱이 폭을
# 견줄 때의 여유다(views.js `fitTextIn`)
FITTED_DATE = """() => { const title = document.getElementById('page-title');
  const e = [...title.querySelectorAll('.fit-len')].find((x) => x.getClientRects().length);
  if (e.getBoundingClientRect().right > e.closest('.lect-date').getBoundingClientRect().right + 0.5) return null;
  return { text: e.textContent, step: [...title.classList].find((c) => c.startsWith('title-shrink')) ?? null,
    today: !title.classList.contains('title-no-today'), share: !title.classList.contains('title-no-share') }; }"""


def test_date_shrinks_its_font_when_even_the_shortest_length_does_not_fit(browser):
    """③ 글자 24px에서 가장 짧은 「28일」도 들어가지 않으면 장 제목처럼 제목 글씨를 한 단계씩 줄인다. 그래도 들어가지 않으면 「오늘」을 숨기고
    처음 크기부터 다시 고른다(ADR-101 §6, 사용자 결정 2026-12-23). 글자 단추, ‹ ›, 월간 달력 단추, 공유 단추는 남는다. 날짜는 어느 폭에서도 잘리지
    않는다. 단계가 바뀌는 폭은 글꼴에 따라 1-2px 달라 폭을 짚지 않고, 1px씩 좁히며 단계의 차례를 본다. 시험의 본고딕(tests/e2e/fonts.conf)으로는
    339px, 331px, 327px, 294px, 287px에서 바뀐다(2026-12-30에 잼)."""
    ctx = _context(browser, width=360, height=568, font=24)
    page = ctx.new_page()
    _open(page, "/lectionary/2027-12-28", ".lect-day")
    seen = []
    for width in range(360, 275, -1):
        page.set_viewport_size({"width": width, "height": 568})
        state = page.wait_for_function(FITTED_DATE, timeout=3_000).json_value()   # 날짜가 잘린 채 남으면 시간 초과다
        if not state["share"]:   # 그보다 좁으면 공유 단추까지 숨긴다(ADR-116 §1)
            break
        assert state["text"] == "28일", (width, state)
        if (state["step"], state["today"]) in seen:
            continue
        seen.append((state["step"], state["today"]))
        assert page.locator("#page-title .lect-today").is_visible() == state["today"], (width, state)
        kinds = [c["kind"] for c in _bar_controls(page)]
        assert kinds == ["prev", "next", "type", "share", *(["today"] if state["today"] else []), "calendar"], (width, kinds)
    assert seen == [(None, True), ("title-shrink-1", True), ("title-shrink-2", True),
                    (None, False), ("title-shrink-1", False), ("title-shrink-2", False)], seen
    ctx.close()


# 전례독서는 글자 단추와 공유 단추가 있어(ADR-101 §6, ADR-116 §1) 달력 머리의 「2027년」이 줄지 않고 「오늘」도 남는 480px에서 연다
@pytest.mark.parametrize("width, path, ready, title", [
    (480, "/lectionary/2027-01-02", ".lect-day", "2027년 1월 2일"),
    (390, "/calendar/list/2027-01-15", ".cal-list .cal-row", "2027년 1월"),
])
def test_open_calendar_puts_its_head_in_the_bar(browser, width, path, ready, title):
    """④ 달력을 내리면 머리가 상단 바로 올라오고(달력의 ‹ ›는 머리 제목 바로 오른쪽, ADR-085 §3), ‹ ›는 달력만 옮기며, 닫으면 상단 바가
    돌아온다(ADR-062 §3)."""
    ctx = _context(browser, width=width)
    page = ctx.new_page()
    _open(page, path, ready)
    before = _bar_controls(page)
    # 좌표로 누른다. Playwright의 click은 상단 바 안의 단추에서도 목록을 스크롤해 맨 위 줄과 주소를 바꾼다(conftest.py `press_center`)
    press_center(page, "#page-title .cal-picker-trigger")
    page.wait_for_selector(".cal-picker:not([hidden]) .cal-picker-day")
    page.wait_for_timeout(400)
    head = page.locator(HEAD)
    assert head.is_visible()
    assert page.evaluate(SHOWN_DATE) == "2027년 1월"
    # 머리는 해와 달의 두 단추이고, 날 판에서는 둘 다 눌리지 않았다(ADR-093 §5)
    assert page.get_attribute(YEAR_CHIP, "aria-label") == "2027년, 해 고르기"
    assert page.get_attribute(MONTH_CHIP, "aria-label") == "1월, 달 고르기"
    assert [page.get_attribute(c, "aria-pressed") for c in (YEAR_CHIP, MONTH_CHIP)] == ["false", "false"]
    # 상단 바의 글자와 ‹ ›는 숨고, 달력의 ‹ ›가 그 자리에 있다. 판 안의 머리 줄은 보이지 않는다
    assert not page.locator("#page-title .lect-date").is_visible()
    assert page.locator("#page-title a.lect-datenav-btn").count() == 2
    assert all(not a.is_visible() for a in page.locator("#page-title a.lect-datenav-btn").all())
    steps = page.locator("#page-title > .lect-bar-title > .cal-picker-step")
    assert steps.count() == 2
    # 달력의 ‹ ›는 머리 제목과 8px 겹쳐 그 바로 오른쪽이다. 「오늘」, 월간 달력, 공유 단추는 그대로이고 글자 단추는 숨는다(ADR-116 §1)
    assert abs(_box(page, "#page-title > .lect-bar-title > .cal-picker-step")["left"] - (_box(page, HEAD)["right"] - 8)) <= 0.5
    opened = page.evaluate(
        """() => [...document.querySelectorAll('#page-title > .lect-bar-end > *')].filter((e) => e.getClientRects().length)
            .map((e) => Math.round(e.getBoundingClientRect().left * 10) / 10)"""
    )
    assert opened == [c["left"] for c in before[2:] if c["kind"] != "type"]
    assert not page.locator(".cal-picker .cal-picker-head").is_visible()
    # 달력의 머리 줄이 없어 요일 머리가 달력의 맨 위다
    assert _box(page, ".cal-picker-days thead")["top"] - _box(page, ".cal-picker")["top"] < 16

    # ‹ ›는 달력만 옮긴다 — 아래 화면과 주소는 그대로다
    url = page.url
    press_center(page, "#page-title > .lect-bar-title > .cal-picker-step >> nth=1")
    page.wait_for_timeout(200)
    assert page.evaluate(SHOWN_DATE) == "2027년 2월"
    assert page.url == url
    # 달 단추를 누르면 달 판이고 그 단추가 눌린다. 다시 누르면 날 판이다
    press_center(page, MONTH_CHIP)
    page.wait_for_selector(".cal-picker .cal-picker-grid")
    assert page.get_attribute(MONTH_CHIP, "aria-pressed") == "true"
    assert page.get_attribute(YEAR_CHIP, "aria-label") == "2027년, 해 고르기"
    press_center(page, MONTH_CHIP)
    page.wait_for_selector(".cal-picker .cal-picker-day")
    assert page.get_attribute(MONTH_CHIP, "aria-pressed") == "false"

    # 닫으면 상단 바가 돌아오고 머리는 판으로 돌아간다
    press_center(page, "#page-title .cal-picker-trigger")
    page.wait_for_timeout(500)
    assert page.evaluate(SHOWN_DATE) == title
    assert page.locator("#page-title .lect-date").is_visible()
    assert page.locator("#page-title .cal-picker-title").count() == 0
    assert page.locator(".cal-picker-head > .cal-picker-ym").count() == 1
    assert _bar_controls(page) == before
    ctx.close()


# 414px은 캘린더 목록이다. 전례독서의 줄에는 글자 단추가 더 있어(ADR-101 §6) 414px에서도 「27년」이다
@pytest.mark.parametrize("width, path, ready, shown", [
    (414, "/calendar/list/2027-01-15", ".cal-list .cal-row", "2027년"), (320, "/lectionary/2027-01-02", ".lect-day", "27년"),
], ids=["414px", "320px"])
def test_year_picker_head_in_the_bar_stays_left_of_the_steps(browser, width, path, ready, shown):
    """④ 글자 24px에서 해 판의 머리(해와 달의 두 단추, ADR-093 §5)도 한 줄로 ‹ › 앞에 들어간다. 폭이 모자라면 해를 두 자리(「27년」)로 줄이고, 그래도
    넓으면 글씨를 줄인다(ADR-062 §4). 단추의 이름은 늘 전체 해다. 달 단추가 늘 「12월」의 폭이라 390px에서도 1월에 「27년」이다
    (사용자 결정 2026-12-23)."""
    ctx = _context(browser, width=width, height=568, font=24)
    page = ctx.new_page()
    _open(page, path, ready)
    press_center(page, "#page-title .cal-picker-trigger")
    page.wait_for_selector(".cal-picker:not([hidden]) .cal-picker-day")
    page.wait_for_timeout(400)
    press_center(page, YEAR_CHIP)   # 해 판
    page.wait_for_selector(".cal-picker .cal-picker-grid")
    page.wait_for_timeout(200)
    state = page.evaluate(
        """() => { const h = document.querySelector('#page-title > .lect-bar-title > .cal-picker-ym');
            const step = document.querySelector('#page-title > .lect-bar-title > .cal-picker-step').getBoundingClientRect();
            const year = h.querySelector('.cal-picker-chip[data-step=year]');
            const len = [...year.querySelectorAll('span')].find((e) => e.getClientRects().length);
            const r = h.getBoundingClientRect();
            return { text: len.textContent, label: year.getAttribute('aria-label'), pressed: year.getAttribute('aria-pressed'),
                     right: r.right, step: step.left, lines: Math.round(r.height / parseFloat(getComputedStyle(year).minHeight)) }; }"""
    )
    assert state["text"] == shown, state
    assert state["label"] == "2027년, 해 고르기", state   # 이름은 늘 전체 해
    assert state["pressed"] == "true", state
    assert state["lines"] <= 1, state
    assert state["right"] <= state["step"] + 8.5, state   # ‹의 누르는 영역은 머리와 8px 겹친다(ADR-085 §2)
    ctx.close()


def test_closing_the_calendar_from_its_head_gives_focus_to_the_button(browser):
    """④ 상단 바에 올라온 머리에 포커스가 있을 때 Esc로 닫으면 포커스는 달력을 연 단추로 간다."""
    ctx = _context(browser)
    page = ctx.new_page()
    _open(page, "/lectionary/2027-01-02", ".lect-day")
    page.locator("#page-title .cal-picker-trigger").click()
    page.wait_for_selector(".cal-picker:not([hidden]) .cal-picker-day")
    page.locator("#page-title > .lect-bar-title > .cal-picker-step").first.focus()
    page.keyboard.press("Escape")
    page.wait_for_timeout(400)
    assert page.evaluate("() => document.activeElement.matches('#page-title .cal-picker-trigger')")
    ctx.close()


def test_today_icon_shows_the_day(browser):
    """⑤ 「오늘」은 캘린더 아이콘 안에 오늘의 날을 적고, 이름에 그 숫자가 있다(WCAG 2.5.3). 전례독서에서는 오늘의 전례독서로, 캘린더 목록에서는
    오늘 줄로 간다."""
    ctx = _context(browser)
    page = ctx.new_page()
    for path, ready in BARS:
        _open(page, path, ready)
        m, d = page.evaluate("() => { const n = new Date(); return [n.getMonth() + 1, n.getDate()]; }")
        today = page.locator("#page-title .lect-today")
        assert today.get_attribute("aria-label") == f"오늘, {m}월 {d}일"
        assert today.locator(".lect-today-num").text_content() == str(d)
        # 전례독서의 「오늘」은 시각으로 탭을 고르고(ADR-084 §2), 캘린더 목록의 「오늘」은 오늘 줄이다(ADR-038 §2)
        assert today.get_attribute("href") == ("/calendar/list" if path.startswith("/calendar") else "/lectionary?office=auto")
        # 탭 바의 캘린더 아이콘과 같은 그림이다(Phosphor calendar-blank, ADR-108)
        assert page.evaluate("() => document.querySelector('#page-title .lect-today path').getAttribute('d')"
                             " === window.appHelpers.ICON_PATHS.calendarBlank")
        box = _box(page, "#page-title .lect-today")
        assert box["width"] >= 44
        # 그림의 상자와 축척(곧 선 굵기)이 옆의 월간 달력 단추와 같다(사용자 결정 2026-11-28)
        sizes = page.evaluate(
            """() => ['.lect-today', '.cal-picker-trigger'].map((sel) => {
                const g = document.querySelector('#page-title ' + sel + ' svg'); const r = g.getBoundingClientRect();
                return { svg: [Math.round(r.width * 10) / 10, Math.round(r.height * 10) / 10], scale: g.getScreenCTM().a }; })"""
        )
        assert sizes[0]["svg"] == sizes[1]["svg"]
        assert abs(sizes[0]["scale"] - sizes[1]["scale"]) <= 0.001
    ctx.close()


# 오른쪽 칸의 단추가 옮겨 가는 움직임(lectionary.js `moveDateBarEnd`). 누른 자리에 남은 호버의 투명도 전환(CSS transition)은 세지 않는다
MOVES = "(n) => n.getAnimations().filter((a) => !(a instanceof CSSTransition))"
# 전례독서 줄의 오른쪽 칸(ADR-084 §1): 글자 단추와 「오늘」, 보기 단추의 자리, 움직이는 단추, 사라지는 「오늘」의 그림, 날짜와 ‹ ›
END_STATE = f"""() => {{ const moves = {MOVES};
  const box = (s) => {{ const n = document.querySelector(s); if (!n || !n.getClientRects().length) return null; const r = n.getBoundingClientRect();
    return {{ left: Math.round(r.left * 10) / 10, right: Math.round(r.right * 10) / 10 }}; }};
  const title = document.getElementById('page-title');
  const shown = [...title.querySelectorAll('.lect-date-label .fit-len')].find((e) => e.getClientRects().length);
  const type = title.querySelector('.lect-bar-end > .title-type-btn');
  return {{ type: box('#page-title .lect-bar-end > .title-type-btn'), today: box('#page-title a.lect-today'),
           ghost: box('#page-title .lect-today-ghost'), view: box('#page-title .lect-bar-end > .title-view-btn'), share: box('#page-title .lect-bar-end > .title-share-btn'),
           next: box("#page-title a[data-focus-key='next']"), dateCell: box('#page-title .lect-date'),
           date: shown ? shown.textContent : null, noToday: title.classList.contains('title-no-today'),
           gap: parseFloat(getComputedStyle(title.querySelector('.lect-bar-end')).columnGap) || 0,
           moving: type ? moves(type).map((a) => a.effect.getKeyframes()[0].transform) : [] }};
}}"""
# 오른쪽 칸의 움직임이 모두 끝났다(사라지는 「오늘」의 그림도 지워졌다)
END_SETTLED = f"""() => !document.querySelector('#page-title .lect-today-ghost')
  && [...document.querySelectorAll('#page-title .lect-bar-end > *')].every((n) => !({MOVES})(n).length)"""


def _step_day(page, key, date):
    page.locator(f"#page-title a[data-focus-key='{key}']").click()
    page.wait_for_selector(f"#page-title time[datetime='{date}']")


@pytest.mark.parametrize("width", [390, 1280])
def test_today_is_hidden_on_todays_lectionary_and_the_buttons_close_up(browser, width):
    """⑤ 전례독서가 오늘이면 어느 탭이든 「오늘」을 숨기고, 숨긴 「오늘」은 자리를 차지하지 않아 글자 단추와 공유 단추가 오른쪽으로 붙는다(빈 자리 없음).
    숨긴 「오늘」은 눌리지 않고 포커스를 받지 않으며 읽히지 않는다. 다른 날에는 「오늘」이 공유 단추와 보기 단추 사이에 선다. 큰 화면의 제목 줄도
    같다. 캘린더의 「오늘」은 그대로다(ADR-084 §1)."""
    ctx = _context(browser, width=width)
    page = ctx.new_page()
    page.clock.set_fixed_time(datetime.datetime(2027, 1, 2, 12))
    _open(page, "/lectionary", ".lect-day")
    assert page.locator("#page-title a.lect-today").count() == 0
    slot = page.locator("#page-title > .lect-bar-end > span.lect-today")
    assert slot.get_attribute("aria-hidden") == "true" and slot.get_attribute("data-focus-key") is None
    assert slot.is_hidden()
    today = page.evaluate(END_STATE)
    assert today["today"] is None and abs(today["view"]["left"] - today["share"]["right"] - today["gap"]) <= 0.5, today
    assert abs(today["share"]["left"] - today["type"]["right"] - today["gap"]) <= 0.5, today
    for tab in ("?office=morning", "?office=evening"):
        _open(page, f"/lectionary/2027-01-02{tab}", ".lect-reading .verse")
        assert page.locator("#page-title a.lect-today").count() == 0, tab
        assert page.evaluate(END_STATE)["type"] == today["type"], tab
    _open(page, "/lectionary/2027-01-03", ".lect-day")
    other = page.evaluate(END_STATE)
    assert other["today"] is not None and other["view"] == today["view"], other
    assert abs(other["today"]["left"] - other["share"]["right"] - other["gap"]) <= 0.5, other
    assert abs(other["view"]["left"] - other["today"]["right"] - other["gap"]) <= 0.5, other
    _open(page, "/calendar/list", ".cal-list .cal-row")
    assert page.locator("#page-title a.lect-today").count() == 1
    ctx.close()


@pytest.mark.parametrize("width", [390, 1280])
def test_type_button_moves_when_today_shows_and_hides(browser, width):
    """⑤ 다른 날로 옮기면 「오늘」이 서서히 나타나며 글자 단추가 왼쪽으로, 오늘로 돌아오면 「오늘」이 서서히 사라지며 글자 단추가 오른쪽으로 옮겨
    간다. 사라지는 「오늘」의 그림은 눌리지 않고 읽히지 않으며 움직임이 끝나면 지워진다. 날짜와 ‹ ›, 보기 단추는 움직이지 않는다(ADR-084 §1)."""
    ctx = _context(browser, width=width)
    page = ctx.new_page()
    page.clock.set_fixed_time(datetime.datetime(2027, 1, 2, 12))
    _open(page, "/lectionary/2027-01-02", ".lect-day")
    start = page.evaluate(END_STATE)
    _step_day(page, "next", "2027-01-03")
    shift = page.locator("#page-title .title-type-btn").bounding_box()["width"] + start["gap"]
    moving = page.evaluate(END_STATE)
    # 새 줄은 제자리에 그려지고, 글자 단추는 앞의 자리(오른쪽으로 「오늘」 하나만큼)에서 옮겨 온다. 「오늘」은 투명한 데서 나타난다
    assert len(moving["moving"]) == 1 and abs(float(moving["moving"][0][len("translateX("):-3]) - shift) <= 0.5, moving
    assert page.evaluate(f"() => ({MOVES})(document.querySelector('#page-title a.lect-today'))[0].effect.getKeyframes()[0].opacity") == "0"
    page.wait_for_function(END_SETTLED)
    other = page.evaluate(END_STATE)
    assert abs(start["type"]["left"] - other["type"]["left"] - shift) <= 0.5, (start, other)
    for key in ("view", "next", "dateCell"):
        assert other[key] == start[key], (key, start, other)
    _step_day(page, "prev", "2027-01-02")
    back = page.evaluate(END_STATE)
    assert len(back["moving"]) == 1 and abs(float(back["moving"][0][len("translateX("):-3]) + shift) <= 0.5, back
    ghost = page.locator("#page-title .lect-today-ghost")
    assert ghost.get_attribute("aria-hidden") == "true" and ghost.locator("a, button, [tabindex]").count() == 0
    assert ghost.evaluate("(n) => getComputedStyle(n).pointerEvents") == "none"
    assert back["ghost"] == other["today"], back
    page.wait_for_function(END_SETTLED)
    assert page.evaluate(END_STATE) == start
    ctx.close()


def test_today_buttons_are_in_place_when_the_row_is_first_drawn(browser):
    """⑤ 다른 화면에서 들어올 때, 새로 고칠 때, 창이 작은 화면과 큰 화면의 경계를 넘어 줄을 다시 그릴 때는 움직이지 않고 제자리에 그린다. 같은
    날의 다른 탭으로 옮겨도 움직이지 않는다(ADR-084 §1)."""
    ctx = _context(browser)
    page = ctx.new_page()
    page.clock.set_fixed_time(datetime.datetime(2027, 1, 2, 12))
    still = f"() => [...document.querySelectorAll('#page-title .lect-bar-end > *')].every((n) => !({MOVES})(n).length)"
    _open(page, "/calendar/list", ".cal-list .cal-row")
    page.locator(".cal-list li[data-date='2027-01-02'] a.cal-row").click()   # 캘린더 목록의 오늘 줄로 오늘의 전례독서에 들어온다
    page.wait_for_selector("#page-title > .lect-bar-end > span.lect-today", state="attached")
    assert page.evaluate(still)
    page.locator("#lect-tabs-slot a.lect-tab").nth(1).click()
    page.wait_for_function("() => document.querySelectorAll('#lect-tabs-slot a.lect-tab')[1].getAttribute('aria-current') === 'page'")
    page.wait_for_selector(".lect-reading .verse")
    assert page.evaluate(still)
    _open(page, "/lectionary/2027-01-03", ".lect-day")   # 새로 고침
    assert page.evaluate(still)
    page.set_viewport_size({"width": 1280, "height": 844})
    page.wait_for_selector("#page-title > .lect-bar-mid + .lect-bar-end > a.lect-today")
    assert page.evaluate(still)
    ctx.close()


def test_today_buttons_move_at_once_with_reduced_motion(browser):
    """⑤ 움직임을 줄인 설정이면 「오늘」이 나타나고 사라질 때 단추가 바로 제자리에 선다(ADR-084 §1)."""
    ctx = _context(browser)
    page = ctx.new_page()
    page.emulate_media(reduced_motion="reduce")
    page.clock.set_fixed_time(datetime.datetime(2027, 1, 2, 12))
    _open(page, "/lectionary/2027-01-02", ".lect-day")
    start = page.evaluate(END_STATE)
    _step_day(page, "next", "2027-01-03")
    assert page.evaluate(END_STATE)["moving"] == []
    assert page.evaluate(f"() => ({MOVES})(document.querySelector('#page-title a.lect-today')).length") == 0
    _step_day(page, "prev", "2027-01-02")
    assert page.locator("#page-title .lect-today-ghost").count() == 0
    assert page.evaluate(END_STATE) == start
    ctx.close()


def test_today_buttons_end_in_place_after_quick_steps(browser):
    """⑤ ‹ ›를 빠르게 거듭 눌러 오늘을 지나가면(나타남과 사라짐이 겹치면) 움직이던 자리에서 이어 가고, 끝나면 그날의 자리에 선다. 사라지는
    「오늘」의 그림은 남지 않는다(ADR-084 §1)."""
    ctx = _context(browser)
    page = ctx.new_page()
    page.clock.set_fixed_time(datetime.datetime(2027, 1, 2, 12))
    _open(page, "/lectionary/2027-01-02", ".lect-day")
    start = page.evaluate(END_STATE)
    # 글자 단추의 자리를 프레임마다 적어 건너뛴 자리가 없는지 본다(움직임이 그 중간의 자리에서 이어 간다)
    page.evaluate("""() => { window.__typeLefts = []; const tick = () => { const n = document.querySelector('#page-title .title-type-btn');
      if (n) window.__typeLefts.push(n.getBoundingClientRect().left); window.__typeTick = requestAnimationFrame(tick); }; tick(); }""")
    for key in ("next", "prev", "next", "next", "prev", "prev"):
        page.locator(f"#page-title a[data-focus-key='{key}']").click()
        page.wait_for_timeout(60)
    page.wait_for_selector("#page-title time[datetime='2027-01-02']")
    page.wait_for_function(END_SETTLED)
    lefts = page.evaluate("() => { cancelAnimationFrame(window.__typeTick); return window.__typeLefts; }")
    assert max(abs(b - a) for a, b in zip(lefts, lefts[1:])) < 44, lefts
    assert page.evaluate(END_STATE) == start
    _step_day(page, "next", "2027-01-03")
    _step_day(page, "next", "2027-01-04")   # 「오늘」이 있는 날에서 다른 날로: 움직이지 않는다
    page.wait_for_function(END_SETTLED)
    assert page.evaluate(END_STATE)["type"]["left"] < start["type"]["left"]
    ctx.close()


@pytest.mark.parametrize("width, font", [(320, None), (320, "24"), (402, None), (430, "22"), (720, "24")])
def test_date_keeps_its_length_when_today_shows_and_hides(browser, width, font):
    """⑤ 날짜의 표기(ADR-062 §4)는 「오늘」이 있다고 치고 고르므로, 오늘과 다른 날의 표기, 날짜 칸, ‹ ›의 자리가 같다. 가장 큰 글자의 320px처럼
    「오늘」을 숨기는 줄(ADR-101 §6)은 어느 날이든 숨긴다. 큰 화면(720px)도 가운데 덩어리의 자리를 「오늘」이 있을 때의 폭으로 잰다(ADR-084 §1)."""
    ctx = _context(browser, width=width, font=font)
    page = ctx.new_page()
    page.clock.set_fixed_time(datetime.datetime(2027, 12, 22, 12))
    _open(page, "/lectionary/2027-12-22", ".lect-day")
    today = page.evaluate(END_STATE)
    _step_day(page, "next", "2027-12-23")
    page.wait_for_function(END_SETTLED)
    other = page.evaluate(END_STATE)
    assert today["date"].replace("22일", "23일") == other["date"], (today, other)
    assert (today["next"], today["dateCell"], today["view"], today["noToday"]) == (other["next"], other["dateCell"], other["view"], other["noToday"])
    if font == "24" and width == 320:
        assert other["noToday"] and other["today"] is None and other["type"] == today["type"], other
    ctx.close()


def test_today_follows_the_date_after_midnight(browser):
    """⑤ 앱을 켜 둔 채 날이 바뀌면 다시 볼 때 그린 날과 오늘을 견주어, 어제를 보던 화면에는 「오늘」이 나타나고 내일을 보던 화면에서는 숨는다
    (ADR-084 §1). 숨는 「오늘」에 포커스가 있었으면 날짜 고르기 단추로 옮긴다."""
    ctx = _context(browser)
    page = ctx.new_page()
    page.clock.set_fixed_time(datetime.datetime(2027, 1, 2, 23, 50))
    _open(page, "/lectionary", ".lect-day")
    assert page.locator("#page-title a.lect-today").count() == 0
    page.clock.set_fixed_time(datetime.datetime(2027, 1, 3, 0, 10))
    page.evaluate("() => document.dispatchEvent(new Event('visibilitychange'))")
    today = page.locator("#page-title a.lect-today")
    assert today.count() == 1
    assert today.get_attribute("aria-label") == "오늘, 1월 3일"
    assert today.get_attribute("href") == "/lectionary?office=auto"
    # 내일(1월 3일)을 보던 화면은 자정을 넘기면 오늘이라 숨는다
    page.clock.set_fixed_time(datetime.datetime(2027, 1, 2, 23, 50))
    _open(page, "/lectionary/2027-01-03", ".lect-day")
    page.locator("#page-title a.lect-today").focus()
    page.clock.set_fixed_time(datetime.datetime(2027, 1, 3, 0, 10))
    page.evaluate("() => document.dispatchEvent(new Event('visibilitychange'))")
    assert page.locator("#page-title a.lect-today").count() == 0
    assert page.evaluate("() => document.activeElement.matches('#page-title .cal-picker-trigger')")
    ctx.close()


# 화면에서의 선 굵기(px) — Phosphor Regular의 선은 256칸 그림의 16칸이다(ADR-108)
SCREEN_STROKE = """(g) => Math.round(g.getScreenCTM().a * 16 * 100) / 100"""
# 상단 바의 ‹ ›(ADR-085 §1)와 오른쪽 칸의 보이는 그림마다 상자 크기와 화면에서의 선 굵기
BAR_ICON_SIZES = f"""() => {{ const stroke = {SCREEN_STROKE};
  return [...document.querySelectorAll('#page-title > .lect-bar-title > :is(.lect-datenav-btn, .cal-picker-step) svg, #page-title > .lect-bar-end svg')]
    .filter((g) => g.getClientRects().length)
    .map((g) => {{ const r = g.getBoundingClientRect();
      return {{ svg: [Math.round(r.width * 10) / 10, Math.round(r.height * 10) / 10], stroke: stroke(g) }}; }}); }}"""


@pytest.mark.parametrize("path, ready", BARS)
def test_steps_are_the_same_size_as_the_other_bar_icons(browser, path, ready):
    """⑤ ‹ ›의 그림은 「오늘」, 월간 달력, 공유 단추와 크기와 선 굵기가 같다. 달력이 열려 그 ‹ ›가 들어와도 같다. 선은 탭 바 아이콘과 같은 굵기이고,
    그림은 탭 바 아이콘보다 작다(사용자 결정 2026-11-29)."""
    ctx = _context(browser)
    page = ctx.new_page()
    _open(page, path, ready)
    closed = page.evaluate(BAR_ICON_SIZES)
    assert len(closed) == (5 if "lectionary" in path else 4)
    assert all(s == closed[-1] for s in closed), closed
    tab = page.evaluate(f"() => ({SCREEN_STROKE})(document.querySelector('#tab-bar .tab-icon'))")
    assert abs(closed[0]["stroke"] - tab) <= 0.15, (closed[0], tab)
    # 탭 바의 달력 그림이 상단 바의 달력 그림보다 크다(같은 256칸 그림의 192칸)
    widths = page.evaluate(
        """() => ['#tab-bar .tab-item[data-tab="calendar"] .tab-icon', '#page-title .lect-today-icon']
            .map((sel) => { const g = document.querySelector(sel); return g.getScreenCTM().a * 192; })"""
    )
    assert widths[1] < widths[0], widths
    press_center(page, "#page-title .cal-picker-trigger")
    page.wait_for_selector("#page-title > .lect-bar-title > .cal-picker-step")
    page.wait_for_timeout(400)
    opened = page.evaluate(BAR_ICON_SIZES)
    assert len(opened) >= 4 and all(s == closed[0] for s in opened), opened   # 전례독서는 달력의 머리가 넓어 「오늘」이 숨을 수 있다
    ctx.close()


def test_large_layout_keeps_the_steps_in_place_between_calendar_and_lectionary(desktop_context):
    """⑤ 큰 화면은 가운데 줄 그대로이고, 글자 칸이 가장 긴 날짜의 폭이라 캘린더와 전례독서에서 ‹ ›의 자리가 같다."""
    page = desktop_context.new_page()
    seen = []
    for path, ready, shown in (("/calendar/2027-01", ".cal-grid", "2027년 1월"), ("/lectionary/2027-01-02", ".lect-day", "2027년 1월 2일")):
        _open(page, path, ready)
        assert page.evaluate(SHOWN_DATE) == shown
        seen.append([_box(page, f'#page-title a[data-focus-key="{k}"]')["left"] for k in ("prev", "next")])
        assert page.locator("#page-title .lect-today .lect-today-num").count() == 1
    assert abs(seen[0][0] - seen[1][0]) <= 1 and abs(seen[0][1] - seen[1][1]) <= 1


def test_closing_the_calendar_fits_the_date_again_after_the_width_changed(browser):
    """④ 달력이 열린 동안 상단 바의 날짜는 숨어 있어 표기를 고르지 않는다. 그사이 폭이 줄었으면 닫을 때 다시 골라, 옛 표기가 잘린 채 남지 않는다
    (코드 리뷰 2026-11-28)."""
    ctx = _context(browser, width=480)   # 글자 단추와 공유 단추가 있는 전례독서의 줄에서 「2027년」이 들어가는 폭(ADR-101 §6, ADR-116 §1)
    page = ctx.new_page()
    _open(page, "/lectionary/2027-01-02", ".lect-day")
    assert page.evaluate(SHOWN_DATE) == "2027년 1월 2일"
    page.locator("#page-title .cal-picker-trigger").click()
    page.wait_for_selector(".cal-picker:not([hidden]) .cal-picker-day")
    page.wait_for_timeout(400)
    page.set_viewport_size({"width": 320, "height": 844})
    page.wait_for_timeout(300)
    page.locator("#page-title .cal-picker-trigger").click()
    page.wait_for_timeout(500)
    assert page.evaluate(SHOWN_DATE) == "2일"
    ctx.close()


@pytest.mark.parametrize("path, ready", BARS)
def test_redrawing_the_bar_keeps_the_focus_on_the_calendar_head(browser, path, ready):
    """④ 달력이 열린 채 다른 기기에서 받은 설정으로 같은 화면을 다시 그려도, 상단 바에 올라온 달력의 ›에 있던 포커스는 새 줄의 ›에 남는다.
    머리는 상단 바와 함께 문서에서 빠졌다가 다시 들어온다(코드 리뷰 2026-11-29)."""
    ctx = _context(browser)
    page = ctx.new_page()
    _open(page, path, ready)
    page.locator("#page-title .cal-picker-trigger").click()
    page.wait_for_selector(".cal-picker:not([hidden]) .cal-picker-day")
    page.wait_for_timeout(400)
    step = "#page-title > .lect-bar-title > .cal-picker-step >> nth=1"
    page.locator(step).focus()
    page.evaluate("() => { window.__cell = document.querySelector('#page-title > .lect-bar-title'); }")
    page.evaluate("() => { localStorage.setItem('bible-lectionary-alt-show', '1'); window.redrawIfSyncedSettingsChanged(); }")
    page.wait_for_function("() => !window.__cell.isConnected && document.querySelector('#page-title > .lect-bar-title > .cal-picker-step')")
    page.wait_for_timeout(300)
    assert page.evaluate("""() => { const a = document.activeElement;
        return a.matches('#page-title > .lect-bar-title > .cal-picker-step') && a.getAttribute('aria-label') === '다음 달'; }""")
    ctx.close()


@pytest.mark.parametrize("width, font", [(390, None), (300, 24)], ids=["390px", "300px-24px"])
def test_calendar_keeps_its_head_when_the_bar_stops_being_a_date_bar(browser, width, font):
    """④ 달력이 열린 채 상단 바가 날짜 줄이 아닌 제목으로 바뀌면(받은 설정으로 다시 그린 화면이 실패 화면일 때) 머리는 판 안으로 돌아와 보인다.
    달과 ‹ ›가 사라지지 않는다. 상단 바에서 줄였던 표기(「1월」)도 판 안에서는 전체 표기다(코드 리뷰 2026-11-29)."""
    ctx = _context(browser, width=width, font=font)
    page = ctx.new_page()
    _open(page, "/lectionary/2027-01-02", ".lect-day")
    page.locator("#page-title .cal-picker-trigger").click()
    page.wait_for_selector(".cal-picker:not([hidden]) .cal-picker-day")
    page.wait_for_timeout(400)
    page.evaluate("() => window.setTitle('전례독서')")   # 실패 화면의 머리와 같다(제목만 있는 상단 바)
    page.wait_for_function("() => document.querySelector('.cal-picker .cal-picker-head .cal-picker-ym')")
    head = page.locator(".cal-picker .cal-picker-head")
    assert head.is_visible()
    shown = page.evaluate("""() => [...document.querySelectorAll('.cal-picker-head .cal-picker-chip > span')].filter((e) => e.getClientRects().length)
        .map((e) => e.textContent).join(' ')""")
    assert shown == "2027년 1월"
    assert page.locator(".cal-picker .cal-picker-head .cal-picker-ym").is_visible()
    steps = page.locator(".cal-picker .cal-picker-head .cal-picker-step")
    assert steps.count() == 2 and steps.nth(1).is_visible()
    steps.nth(1).click()
    page.wait_for_timeout(200)
    assert page.locator(".cal-picker .cal-picker-head .cal-picker-chip[data-step=month]").get_attribute("aria-label") == "2월, 달 고르기"
    ctx.close()


# 보이는 ‹ ›의 왼쪽 끝과 달 단추의 상자. 작은 화면에서는 상단 바에 있고(ADR-062 §3), 큰 화면에서는 팝오버의 머리에 있다
PICKER_HEAD_STATE = """() => {
  const steps = [...document.querySelectorAll('.cal-picker-step')].filter((e) => e.getClientRects().length);
  const chips = [...document.querySelectorAll('.cal-picker-ym')].find((e) => e.getClientRects().length);
  const month = chips.querySelector('.cal-picker-chip[data-step=month]');
  const year = chips.querySelector('.cal-picker-chip[data-step=year]');
  const r = month.getBoundingClientRect();
  return { steps: steps.map((e) => e.getBoundingClientRect().left), width: r.width,
           text: [...chips.querySelectorAll('.cal-picker-chip > span')].filter((e) => e.getClientRects().length).map((e) => e.textContent).join(' '),
           clipped: month.scrollWidth > month.clientWidth + 0.5 || year.scrollWidth > year.clientWidth + 0.5,
           tops: [...steps, month, year].map((e) => { const b = e.getBoundingClientRect(); return b.top + b.height / 2; }) };
}"""


@pytest.mark.parametrize("width, font", [(390, None), (320, 24), (1280, None)], ids=["390px", "320px-24px", "large"])
def test_month_button_has_a_fixed_width_so_the_steps_stay_put(browser, width, font):
    """④ 달 단추는 「12월」의 폭이다. 12월에서 1월로, 9월에서 10월로 넘겨도 ‹ ›가 제자리에 있다(사용자 결정 2026-12-23). 해 단추도 해가 바뀌어
    폭이 그대로다. 320px에 글자 24px에서도 머리는 한 줄이고 단추의 글이 잘리지 않는다. 큰 화면의 팝오버도 같다."""
    ctx = _context(browser, width=width, height=720 if width > 1000 else 568, font=font)
    page = ctx.new_page()
    _open(page, "/lectionary/2026-12-15", ".lect-day")
    press_center(page, "#page-title .cal-picker-trigger")
    page.wait_for_selector(".cal-picker:not([hidden]) .cal-picker-day")
    page.wait_for_timeout(400)
    seen = [page.evaluate(PICKER_HEAD_STATE)]
    for _ in range(10):   # 2027년 1월부터 10월까지
        page.locator(".cal-picker-step:visible").nth(1).click()
        page.wait_for_timeout(350)
        seen.append(page.evaluate(PICKER_HEAD_STATE))
    texts = [s["text"] for s in seen]
    assert texts[0].endswith("12월") and texts[1].endswith("1월") and texts[9].endswith("9월") and texts[10].endswith("10월"), texts
    for s in seen:
        assert s["steps"] == pytest.approx(seen[0]["steps"], abs=0.5), (texts, [x["steps"] for x in seen])
        assert s["width"] == pytest.approx(seen[0]["width"], abs=0.5), s
        assert not s["clipped"], s
        # 한 줄: ‹ ›와 두 단추의 세로 가운데가 같은 높이다
        assert max(s["tops"]) - min(s["tops"]) <= 2, s
    ctx.close()


# 아이패드 Safari의 데스크톱 표시 UA(test_bookmark_swipe.py와 같다)
IPAD_UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 "
            "(KHTML, like Gecko) Version/18.0 Safari/605.1.15")

# 제목 표시줄에서 둥근 바탕을 그리던 단추들(이슈 #1322). 터치 기기에서는 글자 단추, 월간 달력 단추처럼 모서리가 없다
ROUND_BAR_BUTTONS = """(sels) => sels.map((sel) => {
  const e = document.querySelector(sel);
  return e ? [sel, getComputedStyle(e).borderTopLeftRadius] : [sel, null];
})"""


def test_bar_buttons_are_square_on_touch_devices(browser):
    """⑥ 호버할 수 없는 기기(아이폰)에서는 제목 표시줄의 ‹ ›, 「오늘」, 내려온 달력의 ‹ ›, 장 화면의 ‹ ›와 「닫기」의 모서리가 글자 단추와 월간
    달력 단추처럼 없다. 누를 때 Safari의 탭 강조가 요소의 모서리를 따라 그려져 단추마다 정사각형과 원으로 달랐다(이슈 #1322). Chromium은
    그 강조를 그리지 않아 계산된 모서리로 본다."""
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, user_agent=IPHONE_UA, is_mobile=True, has_touch=True)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    _open(page, "/lectionary/2027-01-02", ".lect-day")
    assert page.evaluate("() => matchMedia('(hover: none)').matches")
    sels = ["#page-title .title-type-btn", "#page-title .title-view-btn", "#page-title .title-share-btn", "#page-title a.lect-datenav-btn", "#page-title a.lect-today"]
    assert page.evaluate(ROUND_BAR_BUTTONS, sels) == [[s, "0px"] for s in sels]
    press_center(page, "#page-title .cal-picker-trigger")
    page.wait_for_selector("#page-title > .lect-bar-title > .cal-picker-step")
    assert page.evaluate(ROUND_BAR_BUTTONS, ["#page-title .cal-picker-step"]) == [["#page-title .cal-picker-step", "0px"]]
    _open(page, "/gen/2", ".chapter-text .verse")
    assert page.evaluate(ROUND_BAR_BUTTONS, ["#page-title a.title-step"]) == [["#page-title a.title-step", "0px"]]
    press_center(page, "#page-title .title-picker-btn")
    page.wait_for_selector("#page-title .title-pick-close", state="visible")
    assert page.evaluate(ROUND_BAR_BUTTONS, ["#page-title .title-pick-close"]) == [["#page-title .title-pick-close", "0px"]]
    ctx.close()
    # 큰 화면(아이패드)의 제목 줄 왼쪽 끝 헤드폰 단추도 같다
    ctx = browser.new_context(viewport={"width": 1180, "height": 820}, user_agent=IPAD_UA, is_mobile=True, has_touch=True)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    _open(page, "/gen/2", ".chapter-text .verse")
    # 헤드폰 단추는 그 장의 녹음이 있을 때만 생긴다(audio-player.js `_ensureHeadphone`). 시험 서버에는 녹음이 없어 같은 클래스의 단추를 넣어 CSS만 본다
    page.evaluate("() => { const b = document.createElement('button'); b.className = 'title-start title-audio-btn';"
                  " document.getElementById('page-title').prepend(b); }")
    assert page.evaluate("() => matchMedia('(hover: none)').matches")
    assert page.evaluate(ROUND_BAR_BUTTONS, ["#page-title .title-audio-btn", "#page-title a.title-step"]) == [
        ["#page-title .title-audio-btn", "0px"], ["#page-title a.title-step", "0px"]]
    ctx.close()


def test_bar_buttons_keep_the_round_hover_where_the_pointer_can_hover(browser):
    """⑥ 마우스처럼 호버할 수 있는 기기에서는 ‹ ›, 「오늘」, 장 화면의 ‹ ›의 호버 바탕이 그대로 원이다(이슈 #1322, PM의 기본값)."""
    ctx = _context(browser)
    page = ctx.new_page()
    _open(page, "/lectionary/2027-01-02", ".lect-day")
    assert page.evaluate("() => matchMedia('(hover: hover)').matches")
    for sel in ("#page-title a.lect-datenav-btn", "#page-title a.lect-today"):
        assert page.evaluate(ROUND_BAR_BUTTONS, [sel]) == [[sel, "999px"]]
    cdp = pseudo_session(page)
    card = page.evaluate(
        "() => { const p = document.createElement('i'); p.style.background = 'var(--bg-card)'; document.body.append(p);"
        " const c = getComputedStyle(p).backgroundColor; p.remove(); return c; }"
    )
    hovered = style_in_state(cdp, "document.querySelector('#page-title a.lect-today')", "backgroundColor")
    assert hovered == card
    _open(page, "/gen/2", ".chapter-text .verse")
    assert page.evaluate(ROUND_BAR_BUTTONS, ["#page-title a.title-step"]) == [["#page-title a.title-step", "999px"]]
    ctx.close()


@pytest.mark.parametrize("font", [None, "16", "22", "24"])
def test_the_lectionary_bar_fits_its_buttons_at_every_width(browser, font):
    """⑦ 전례독서의 줄은 폭 280-430px과 어느 글자 크기에서도 단추가 겹치지 않고, 280px의 가장 큰 글자만 빼고 공유 단추가 보인다(‹와 날짜의 8px은 빼고, ADR-085 §2). 달력을 열었다 닫으면
    앞의 줄로 돌아온다(ADR-116 §1). 달력이 열린 동안에는 해와 달의 두 단추가 넓어 글자 단추가 숨고,
    좁으면 「오늘」도 숨는다. 연 자리를 다시 누르면 닫히게 월간 달력 단추는 움직이지 않는다."""
    ctx = _context(browser, width=430, font=font)
    page = ctx.new_page()
    row = """() => [...document.querySelectorAll('#page-title :is(.lect-date, .cal-picker-chip, .lect-datenav-btn, .cal-picker-step), #page-title > .lect-bar-end > *')]
      .filter((e) => e.getClientRects().length).map((e) => { const r = e.getBoundingClientRect(); return { name: e.className, l: r.left, r: r.right }; })"""
    for width in (430, 402, 390, 375, 360, 344, 330, 320, 300, 280):
        page.set_viewport_size({"width": width, "height": 844})
        _open(page, "/lectionary/2027-12-28", ".lect-day")
        closed = page.evaluate(row)
        assert closed[-1]["r"] <= width, (width, closed)
        assert any("title-share-btn" in b["name"] for b in closed) != ((width, font) == (280, "24")), (width, closed)
        assert closed[1]["l"] >= closed[0]["r"] - 8.5, (width, closed)
        for a, b in zip(closed[1:], closed[2:]):
            assert a["r"] <= b["l"] + 0.5, (width, a, b)
        press_center(page, "#page-title .cal-picker-trigger")
        page.wait_for_selector("#page-title > .lect-bar-title > .cal-picker-step")
        page.wait_for_timeout(350)
        opened = page.evaluate(row)
        for a, b in zip(opened, opened[1:]):
            assert a["r"] <= b["l"] + 0.5, (width, a, b)
        at = [next(b["l"] for b in r if "cal-picker-trigger" in b["name"]) for r in (closed, opened)]
        assert abs(at[0] - at[1]) <= 0.5, (width, at)
        press_center(page, "#page-title .cal-picker-trigger")
        page.wait_for_selector(".cal-picker", state="hidden")
        assert page.evaluate(row) == closed, width
    ctx.close()


@pytest.mark.parametrize("key", [False, True], ids=["tap", "keyboard"])
def test_the_calendar_and_the_type_sheet_are_not_open_together(browser, key):
    """⑦ 달력을 내린 동안 글자 단추는 숨고 390px에서도 「오늘」이 남는다. 글자 시트를 연 채 달력을 내리면 시트가 닫힌다. 함께 열리면 달력이 시트의
    「닫기」를 덮는다(ADR-116 §1)."""
    ctx = _context(browser, width=390)
    page = ctx.new_page()
    _open(page, "/lectionary/2027-12-28", ".lect-day")
    press_center(page, "#page-title .title-type-btn")
    page.wait_for_selector("#type-sheet:not([hidden])")
    if key:
        # 시트는 열린 다음 프레임에 포커스를 자기 안으로 옮긴다(overlay.js). 그 전에 단추로 보낸 포커스는 시트로 돌아가고 Enter가 시트의 「닫기」를 누른다
        page.wait_for_function("() => document.querySelector('#type-sheet').contains(document.activeElement)")
        page.locator("#page-title .cal-picker-trigger").focus()
        page.keyboard.press("Enter")
    else:
        press_center(page, "#page-title .cal-picker-trigger")
    page.wait_for_selector(".cal-picker:not([hidden]) .cal-picker-day")
    page.wait_for_selector("#type-sheet", state="hidden")
    page.wait_for_function("() => document.querySelector('.cal-picker').contains(document.activeElement)")
    assert page.locator("#page-title .title-type-btn").is_hidden()
    assert page.locator("#page-title a.lect-today").is_visible()
    press_center(page, "#page-title .cal-picker-trigger")
    page.wait_for_selector(".cal-picker", state="hidden")
    assert page.locator("#page-title .title-type-btn").is_visible()
    ctx.close()
