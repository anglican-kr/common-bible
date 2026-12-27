"""E2E: 밤기도 탭 — 전례독서 화면의 마지막 탭(ADR-068 §1, §3, ADR-071 §1).

날마다 같은 예식문의 엔진(js/app/office-engine.js `findFixedRite`)이 조립한 예식문을 전례독서 화면(js/app/lectionary.js)이 어떻게 그리는지,
주소가 고른 것을 어떻게 적는지 본다. 유닛이 보지 못하는 것들이다.

  ① 주소, 탭 줄, 소제목의 차례, 문서 제목
  ② 시편과 성서소구의 칩, 본기도 두 묶음의 번호 단추(안내의 색)
  ③ 범위 밖이나 다른 탭의 주소 값, 예식문을 받지 못했을 때
  ④ 날짜 이동과 「오늘」, 어두운 화면, 좁은 화면
  ⑤ 설정 「성무일과」와 탭 줄, 시각으로 고르는 밤기도, 열 때의 밑줄
  ⑥ 좁은 화면에서 옆으로 밀리는 탭 줄이 고른 탭을 드러내는 방식

실데이터(data/ 서브모듈)가 필요하다 — 로컬 전용(CLAUDE.md 「테스트」).
"""
import datetime
import json
import re

import pytest

from .conftest import CLEAR_APP_STORAGE, IPHONE_UA, MOBILE_VIEWPORT, RECORD_ANNOUNCEMENTS, open_settings, press_center
from .test_navigation import CENTRE, TRACE_UNDERLINE, _assert_slides

BASE = "http://localhost:8080"
RITE_FILE = "**/lectionary/daily-office.json"
DAY = "lectionary/2026-12-03"
COMPLINE = f"/{DAY}?office=compline"


def _open(page, path):
    page.goto(f"{BASE}{path}")
    page.wait_for_selector(".lectionary", timeout=20_000)
    page.wait_for_timeout(100)


def _open_compline(page, path=COMPLINE):
    _open(page, path)
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)


def _here(page):
    return page.evaluate("() => location.pathname + location.search")


OFFICE_BODY_KEY = "bible-office-body"
TABS = "#lect-tabs-slot .lect-tab"


def _set_rite(page):
    """설정 「성무일과」를 「예식문 전체」로 둔다. 문서를 열 때마다 적어, 앱 저장소를 지우는 맥락에서도 남는다."""
    page.add_init_script(f"try {{ localStorage.setItem('{OFFICE_BODY_KEY}', 'rite') }} catch (e) {{}}")


def _tab_names(page):
    return page.locator(TABS).all_inner_texts()


def _current_tab(page):
    return page.locator(f"{TABS}[aria-current=page]").inner_text()


def _section(page, title):
    return page.locator(".rite-section", has=page.locator(".rite-h", has_text=title))


def _psalm_chapters(page):
    return _section(page, "시편송가").locator("article[data-chapter]").evaluate_all("els => els.map(e => e.dataset.chapter)")


def _prayer_text(page, nums):
    """번호 단추 줄 바로 뒤에 실린 고른 기도의 글."""
    return page.locator(".rite-pick").nth(nums).evaluate("e => e.nextElementSibling.textContent")


# ── ① 주소, 탭 줄, 차례 ──

def test_compline_address_opens_the_fourth_tab_in_the_printed_order(mobile_context):
    """?office=compline은 넷째 탭 「밤기도」를 고르고, 소제목은 기도서 170-178쪽의 차례다. 시므온송가는 소제목 줄에 인쇄된 출처를 적는다.
    문서 제목은 「(그날의 이름) 밤기도」다."""
    page = mobile_context.new_page()
    _open_compline(page)
    tabs = page.locator("#lect-tabs-slot .lect-tab")
    assert tabs.all_inner_texts() == ["감사성찬례", "아침기도", "저녁기도", "밤기도"]
    assert tabs.nth(3).get_attribute("aria-current") == "page"
    assert tabs.nth(3).get_attribute("href") == COMPLINE
    assert page.eval_on_selector_all(".rite-section > .rite-head > .rite-h", "els => els.map(e => e.textContent)") == [
        "죄의 고백", "시편송가", "성서소구", "주의 기도", "본기도", "시므온송가", "마침기도",
    ]
    assert "루가 2:29-32" in _section(page, "시므온송가").locator(".rite-head").inner_text()
    assert "밤기도" in page.title()
    # 머리는 그날의 이름과 색이고, 성무일과의 해와 전야의 이름은 없다. ⓘ 단추는 예식문 탭과 같다
    assert page.locator(".lect-head .lect-meta-item").count() == 0
    assert page.locator(".lect-head .lect-day-note").count() == 0
    assert page.locator(".lect-head .lect-info-btn").count() == 1
    # 설정을 따라 연 기록인지를 남기지 않는다(밤기도에는 형식이 없다)
    assert page.evaluate("() => history.state && Object.hasOwn(history.state, 'officeBody')") in (False, None)


# ── ② 칩과 번호 단추 ──

def test_psalm_chips_switch_the_psalm_in_place(mobile_context):
    """시편은 칩 넷 가운데 하나만 싣는다. 처음에는 첫째(시편 4편)이고, 칩을 누르면 주소에 고른 차례가 적히고 보던 자리에서 본문만 바뀐다(ADR-068 §3)."""
    page = mobile_context.new_page()
    _open_compline(page)
    chips = page.locator(".rite-choice[aria-label='시편'] .lect-collect-num")
    assert chips.count() == 4
    assert chips.first.get_attribute("aria-current") == "page"
    assert "내 무죄함을 밝히시는 하느님" in _section(page, "시편송가").inner_text()
    assert _psalm_chapters(page) == ["4"]
    page.evaluate("""() => scrollTo({ top: scrollY + document.querySelector('.rite-choice').getBoundingClientRect().top - 300,
                                       behavior: 'instant' })""")
    before = page.evaluate("() => scrollY")
    assert before > 0
    page.locator(".rite-choice .lect-collect-num[aria-label='시편 91편']").click()
    page.wait_for_url(f"{BASE}{COMPLINE}&psalm=3")
    page.wait_for_function("() => document.querySelector('.rite-section article[data-chapter]')?.dataset.chapter === '91'")
    assert abs(page.evaluate("() => scrollY") - before) <= 2
    assert "지존하신 분의 거처에 몸을 숨기고" in _section(page, "시편송가").inner_text()
    assert _psalm_chapters(page) == ["91"]
    assert page.evaluate("() => document.activeElement && document.activeElement.dataset.focusKey") == "psalm:3"


def test_lesson_chips_name_the_printed_source_and_keep_the_psalm(mobile_context):
    """성서소구의 칩은 본문 끝에 인쇄된 출처이고, 본문에는 그 괄호 출처를 싣지 않는다. 칩의 주소는 고른 시편을 이어 간다(ADR-068 §3)."""
    page = mobile_context.new_page()
    _open_compline(page, f"{COMPLINE}&psalm=3")
    chips = page.locator(".rite-choice[aria-label='성서소구'] .lect-collect-num")
    assert chips.all_inner_texts() == ["예레 14:9하", "마태 11:28-30", "히브 13:20-21", "1베드 5:8-9상"]
    assert "(예레" not in _section(page, "성서소구").inner_text()
    chips.nth(1).click()
    page.wait_for_url(f"{BASE}{COMPLINE}&psalm=3&lesson=2")
    page.wait_for_selector(".rite-choice[aria-label='성서소구'] .lect-collect-num.active[aria-label='마태 11:28-30']")
    assert "(마태" not in _section(page, "성서소구").inner_text()
    assert _psalm_chapters(page) == ["91"]


# 안내 줄(`.rite-pick`)마다 번호 단추가 안내 아래 줄에 있는지(`below`), 첫 번호의 동그라미가 안내의 첫 글자와 같은 자리에서 시작하는지
# (`start`, 1px 안). 누르는 칸(44px)은 동그라미보다 넓어 그 왼쪽이 안내보다 바깥이다(ADR-068 §3 「번호 단추의 자리」)
NUMBERS_SPOT = """els => els.map(e => {
  const r = e.querySelector('.rite-rubric').getBoundingClientRect();
  const m = e.querySelector('.rite-nums .lect-collect-num-mark').getBoundingClientRect();
  return { below: m.top >= r.bottom - 1, start: Math.abs(m.left - r.left) < 1 }; })"""


def test_collect_numbers_sit_under_the_rubric_in_its_colour(mobile_context):
    """본기도의 두 묶음은 안내 아래 줄의 번호 단추로 고른다. 첫 번호의 동그라미는 안내의 첫 글자와 같은 자리에서 시작한다. 번호는 안내와 같은
    붉은색이고, 고른 번호는 붉은 바탕이다. 누르면 주소에 적히고 기도가 바뀐다. 단추는 44px보다 작지 않다(ADR-068 §3 「번호 단추의 자리」)."""
    page = mobile_context.new_page()
    _open_compline(page)
    navs = page.locator(".rite-pick .rite-nums")
    assert navs.count() == 2
    assert [navs.nth(i).locator(".lect-collect-num").count() for i in range(2)] == [3, 2]
    assert navs.nth(0).locator(".lect-collect-num").evaluate_all("els => els.map(a => a.getAttribute('aria-label'))") == [
        "본기도 1", "본기도 2", "본기도 3",
    ]
    assert navs.nth(1).locator(".lect-collect-num").evaluate_all("els => els.map(a => a.getAttribute('aria-label'))") == [
        "이어지는 기도 1", "이어지는 기도 2",
    ]
    assert page.locator(".rite-pick .rite-rubric").all_inner_texts() == [
        "다음에 인도자는 아래 본기도 중 하나를 선택합니다.", "이어서 다음 기도 중 하나를 선택합니다.",
    ]
    colours = page.evaluate("""() => ({
      rubric: getComputedStyle(document.querySelector('.rite-pick .rite-rubric')).color,
      number: getComputedStyle(document.querySelector('.rite-nums .lect-collect-num:not(.active)')).color,
      chosen: getComputedStyle(document.querySelector('.rite-nums .lect-collect-num.active .lect-collect-num-mark')).backgroundColor,
    })""")
    assert colours["number"] == colours["rubric"] and colours["chosen"] == colours["rubric"], colours
    # 안내가 한 줄에 들어가는 폭 390px에서도 안내 아래 줄의 왼쪽이다
    spots = page.eval_on_selector_all(".rite-pick", NUMBERS_SPOT)
    assert spots == [{"below": True, "start": True}] * 2, spots
    sizes = page.eval_on_selector_all(".rite-nums .lect-collect-num", "els => els.map(a => { const r = a.getBoundingClientRect(); return [r.width, r.height]; })")
    assert all(w >= 44 and h >= 44 for w, h in sizes), sizes
    prayer = _prayer_text(page, 1)
    page.locator(".rite-nums .lect-collect-num[aria-label='본기도 3']").click()
    page.wait_for_url(f"{BASE}{COMPLINE}&collect=3")
    page.locator(".rite-nums .lect-collect-num[aria-label='이어지는 기도 2']").click()
    page.wait_for_url(f"{BASE}{COMPLINE}&collect=3&prayer=2")
    page.wait_for_selector(".rite-nums .lect-collect-num.active[aria-label='이어지는 기도 2']")
    assert _prayer_text(page, 1) != prayer
    assert page.get_attribute(".rite-nums .lect-collect-num.active[aria-label^='본기도']", "aria-label") == "본기도 3"
    assert page.evaluate("() => document.activeElement && document.activeElement.dataset.focusKey") == "prayer:2"


# ── ③ 주소의 값과 받지 못했을 때 ──

def test_out_of_range_and_foreign_values_are_dropped_from_the_address(mobile_context):
    """범위 밖이거나 깨진 값, 다른 탭의 값(rite, invitatory)은 주소에서 빼고 모두 첫째를 보인다. 이 화면이 쓰지 않는 쿼리는 남긴다."""
    page = mobile_context.new_page()
    _open_compline(page, f"{COMPLINE}&psalm=9&lesson=0&collect=abc&rite=1&invitatory=2&utm_source=x")
    assert page.evaluate("() => location.search") == "?office=compline&utm_source=x"
    assert _psalm_chapters(page) == ["4"]
    assert page.get_attribute(".rite-nums .lect-collect-num.active[aria-label^='본기도']", "aria-label") == "본기도 1"


def test_compline_says_so_when_the_rite_fails(mobile_context):
    """예식문 데이터를 받지 못하면 그 탭에 받지 못했다고 적고 다시 불러오는 단추를 둔다. 고른 것은 주소에 그대로 남는다(ADR-068 §1)."""
    page = mobile_context.new_page()
    page.route(RITE_FILE, lambda route: route.abort())
    page.goto(f"{BASE}{COMPLINE}&psalm=2")
    page.wait_for_selector(".lectionary .empty-state", timeout=20_000)
    assert "예식문을 불러오지 못했습니다" in page.inner_text(".lectionary .empty-state")
    assert page.locator(".lectionary .state-action button").count() == 1
    assert _here(page) == f"{COMPLINE}&psalm=2"
    assert page.locator("#lect-tabs-slot .lect-tab").count() == 4
    page.wait_for_function("() => document.getElementById('a11y-announce').textContent.endsWith('밤기도 — 예식문을 불러오지 못했습니다')")


def test_compline_does_not_wait_for_the_office_readings_table(mobile_context):
    """성무일과 독서 표를 받지 못해도 밤기도는 보인다. 밤기도는 그 표를 쓰지 않는다(ADR-068 §1). 다른 성무일과 탭이라면 「성무일과 독서를
    불러오지 못했습니다」를 적는 경우다."""
    page = mobile_context.new_page()
    _set_rite(page)
    page.route("**/lectionary/office-readings.json", lambda route: route.abort())
    page.goto(f"{BASE}{COMPLINE}")
    page.wait_for_selector(".lectionary", timeout=20_000)
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
    assert "루가 2:29-32" in _section(page, "시므온송가").locator(".rite-head").inner_text()
    assert page.locator(".rite-pick").count() == 2
    assert _tab_names(page) == FIVE
    assert _current_tab(page) == "밤기도"
    assert page.locator(".lectionary .empty-state").count() == 0
    assert "성무일과 독서를 불러오지 못했습니다" not in page.inner_text(".lectionary")
    # 표를 정말 받지 못했다: 같은 문서에서 저녁기도 탭은 받지 못했다고 적는다
    press_center(page, f"{TABS}[data-focus-key='tab:evening']")
    page.wait_for_url(f"{BASE}/{DAY}?office=evening&rite=1")
    page.wait_for_selector(".lectionary .empty-state", timeout=20_000)
    assert "성무일과 독서를 불러오지 못했습니다" in page.inner_text(".lectionary .empty-state")


def test_rite_data_without_compline_counts_as_not_loaded(mobile_context):
    """밤기도가 없는 옛 예식문 데이터는 밤기도 탭에서 받지 못한 것으로 둔다. 아침기도와 저녁기도의 예식문은 그대로 열린다."""
    page = mobile_context.new_page()

    def without_compline(route):
        data = route.fetch().json()
        data["offices"] = [o for o in data["offices"] if o["id"] != "compline"]
        route.fulfill(status=200, content_type="application/json", body=json.dumps(data))

    page.route(RITE_FILE, without_compline)
    page.goto(f"{BASE}{COMPLINE}")
    page.wait_for_selector(".lectionary .empty-state", timeout=20_000)
    assert "예식문을 불러오지 못했습니다" in page.inner_text(".lectionary .empty-state")
    _open(page, f"/{DAY}?office=evening&rite=1")
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)


# ── ④ 날짜 이동, 어두운 화면, 좁은 화면 ──

def test_date_steps_stay_on_compline_without_picks(mobile_context):
    """‹ ›와 내려오는 달력은 그날의 밤기도로 간다. 고른 것은 기억하지 않아 다시 첫째다(ADR-068 §1, §3). 「오늘」은 시각으로 고른다(ADR-084 §2).
    설정이 「독서만」이면 22시의 「오늘」은 저녁기도다."""
    page = mobile_context.new_page()
    page.clock.set_fixed_time(datetime.datetime(2026, 12, 3, 22))
    _open_compline(page, f"{COMPLINE}&psalm=3&collect=2")
    press_center(page, "#page-title a.lect-datenav-btn[aria-label='다음날']")
    page.wait_for_url(f"{BASE}/lectionary/2026-12-04?office=compline")
    page.wait_for_selector("#page-title .lect-date time[datetime='2026-12-04']")
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
    assert _psalm_chapters(page) == ["4"]
    page.locator(".title-view-btn, .cal-title-btn").first.click()
    page.wait_for_selector(".cal-picker a[data-date='2026-12-10']")
    assert page.get_attribute(".cal-picker a[data-date='2026-12-10']", "href") == "/lectionary/2026-12-10?office=compline"
    press_center(page, "#page-title a.lect-today")
    page.wait_for_url(f"{BASE}/lectionary?office=evening")
    page.wait_for_selector("#page-title .lect-date time[datetime='2026-12-03']")


def test_numbers_wear_the_rubric_colour_in_the_dark(browser):
    """어두운 화면에서도 번호 단추는 안내와 같은 색이다."""
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA, color_scheme="dark")
    ctx.add_init_script(CLEAR_APP_STORAGE)
    try:
        page = ctx.new_page()
        _open_compline(page)
        assert page.evaluate("() => document.documentElement.getAttribute('data-theme')") == "dark"
        colours = page.evaluate("""() => ({
          rubric: getComputedStyle(document.querySelector('.rite-pick .rite-rubric')).color,
          number: getComputedStyle(document.querySelector('.rite-nums .lect-collect-num:not(.active)')).color,
          chosen: getComputedStyle(document.querySelector('.rite-nums .lect-collect-num.active .lect-collect-num-mark')).backgroundColor,
        })""")
        assert colours["rubric"] != "rgb(163, 64, 44)", "어두운 화면의 안내 색"
        assert colours["number"] == colours["rubric"] and colours["chosen"] == colours["rubric"], colours
    finally:
        ctx.close()


def test_compline_fits_a_320px_screen(browser):
    """폭 320px에서도 밤기도 본문은 화면 옆으로 넘치지 않는다. 번호 단추는 안내 아래 줄의 왼쪽이다."""
    ctx = browser.new_context(viewport={"width": 320, "height": 640}, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    try:
        page = ctx.new_page()
        _open_compline(page)
        assert page.evaluate("() => document.documentElement.scrollWidth <= innerWidth")
        spots = page.eval_on_selector_all(".rite-pick", NUMBERS_SPOT)
        assert spots == [{"below": True, "start": True}] * 2, spots
    finally:
        ctx.close()


# ── ⑤ 설정과 탭 줄, 시각, 밑줄 ──

FIVE = ["감사성찬례", "아침기도", "낮기도", "저녁기도", "밤기도"]
FOUR = ["감사성찬례", "아침기도", "저녁기도", "밤기도"]
THREE = ["감사성찬례", "아침기도", "저녁기도"]


def test_reading_only_shows_three_tabs_unless_compline_is_open(mobile_context):
    """설정이 「독서만」이면 세 탭이다. 받은 예식문 링크도 탭 줄은 설정을 따른다. 밤기도 주소를 열면 고른 탭이 있어야 하므로 네 탭이고,
    다른 탭으로 가면 설정대로 세 탭이다(ADR-068 §1)."""
    page = mobile_context.new_page()
    _open(page, f"/{DAY}")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    assert _tab_names(page) == THREE
    _open(page, f"/{DAY}?office=evening&rite=1")
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
    assert _tab_names(page) == THREE
    _open_compline(page)
    assert _tab_names(page) == FOUR
    press_center(page, f"{TABS}[data-focus-key='tab:evening']")
    page.wait_for_url(f"{BASE}/{DAY}?office=evening")
    page.wait_for_selector(".lect-reading[data-slot='gospel'] .verse", timeout=20_000)
    assert _tab_names(page) == THREE


def test_full_rite_shows_five_tabs_everywhere(mobile_context):
    """설정이 「예식문 전체」면 어느 탭에서든 낮기도와 밤기도까지 다섯 탭이다. 밤기도 탭의 아침기도와 저녁기도 링크는 설정의 형식이다
    (ADR-068 §1, ADR-071 §1)."""
    page = mobile_context.new_page()
    _set_rite(page)
    _open(page, f"/{DAY}")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    assert _tab_names(page) == FIVE
    for office in ("morning&rite=1", "midday", "evening&rite=1"):
        _open(page, f"/{DAY}?office={office}")
        page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
        assert _tab_names(page) == FIVE, office
    _open_compline(page)
    assert _tab_names(page) == FIVE
    assert page.get_attribute(f"{TABS}[data-focus-key='tab:morning']", "href") == f"/{DAY}?office=morning&rite=1"


@pytest.mark.parametrize(("hour", "minute", "rite", "address", "current"), [
    pytest.param(21, 30, True, "/lectionary?office=compline", "밤기도", id="2130-rite"),
    pytest.param(21, 30, False, "/lectionary?office=evening", "저녁기도", id="2130-readings"),
    pytest.param(20, 59, True, "/lectionary?office=evening&rite=1", "저녁기도", id="2059-rite"),
])
def test_by_the_hour_opens_compline_from_nine_when_the_setting_is_full_rite(mobile_context, hour, minute, rite, address, current):
    """시각으로 고르면 「예식문 전체」일 때 21시부터 밤기도이고, 주소의 `office=auto`를 그 탭으로 고쳐 쓴다. 「독서만」이면 그대로
    저녁기도다(ADR-068 §2, ADR-066 §3)."""
    page = mobile_context.new_page()
    if rite:
        _set_rite(page)
    page.clock.set_fixed_time(datetime.datetime(2026, 12, 3, hour, minute))
    page.goto(f"{BASE}/lectionary?office=auto")
    page.wait_for_url(f"{BASE}{address}", timeout=20_000)
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    assert _current_tab(page) == current


def test_calendar_row_at_night_opens_compline(mobile_context):
    """캘린더 목록의 줄을 21시 뒤에 누르면 「예식문 전체」에서는 그날의 밤기도로 간다(ADR-068 §2)."""
    page = mobile_context.new_page()
    _set_rite(page)
    page.clock.set_fixed_time(datetime.datetime(2026, 12, 3, 21, 30))
    page.goto(f"{BASE}/calendar/list/2026-12-10")
    page.wait_for_selector(".cal-rows", timeout=20_000)
    press_center(page, 'li[data-date="2026-12-10"] a.cal-row')
    page.wait_for_url(f"{BASE}/lectionary/2026-12-10?office=compline")
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
    assert _current_tab(page) == "밤기도"
    assert _tab_names(page) == FIVE


@pytest.mark.parametrize(("hour", "tab", "before"), [
    pytest.param(21, "compline", "evening", id="compline-from-evening"),
    pytest.param(7, "morning", "compline", id="morning-from-compline"),
])
def test_opening_underline_comes_from_the_hour_before_with_compline(mobile_context, hour, tab, before):
    """「예식문 전체」에서 시각으로 열면 밤기도의 밑줄은 저녁기도에서 오고, 아침기도의 밑줄은 탭 줄에 있는 밤기도에서 온다(ADR-068 §2,
    ADR-066 §4)."""
    page = mobile_context.new_page()
    _set_rite(page)
    page.clock.set_fixed_time(datetime.datetime(2026, 12, 3, hour, 30))
    page.goto(f"{BASE}/calendar/list/2026-12-10")
    page.wait_for_selector(".cal-rows", timeout=20_000)
    page.wait_for_selector("#launch-screen", state="detached", timeout=5_000)
    page.evaluate("document.documentElement.style.setProperty('--duration-slow', '1.2s')")   # 0.4초 → 프레임마다 보게
    page.evaluate(TRACE_UNDERLINE, "#lect-tabs-slot")
    page.locator('li[data-date="2026-12-10"] a.cal-row').click()
    page.wait_for_selector(f"{TABS}[data-focus-key='tab:{tab}'].is-active", timeout=20_000)
    old = page.eval_on_selector(f"{TABS}[data-focus-key='tab:{before}']", CENTRE)
    new = page.eval_on_selector(f"{TABS}[data-focus-key='tab:{tab}']", CENTRE)
    page.wait_for_timeout(1_800)
    _assert_slides(page.evaluate("() => { window.__ulOn = false; return window.__ul; }"), old, new)


@pytest.mark.parametrize(("address", "current", "rows"), [
    pytest.param(COMPLINE, "밤기도", (FOUR, FIVE), id="compline"),
    pytest.param(f"/{DAY}", "감사성찬례", (THREE, FIVE), id="eucharist"),
])
def test_setting_flipped_in_the_popover_keeps_the_tab_and_the_scroll(browser, address, current, rows):
    """큰 화면에서 밤기도를 보다가 설정 팝오버에서 「성무일과」를 바꿔도 밤기도와 보던 자리가 그대로이고, 아침기도와 저녁기도 링크만 새
    설정의 형식이 된다. 탭 줄은 설정을 따라 낮기도를 빼고 더한다. 감사성찬례 탭도 보던 자리가 그대로이고, 탭 줄은 설정을 따라 낮기도와
    밤기도를 빼고 더한다(ADR-068 §1, ADR-071 §1)."""
    ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    ctx.add_init_script(CLEAR_APP_STORAGE)
    try:
        page = ctx.new_page()
        _set_rite(page)   # 팝오버의 다시 그리기는 문서를 다시 열지 않아, 바꾼 설정이 그대로 남는다
        _open(page, address)
        page.wait_for_selector(".lect-reading .verse", timeout=20_000)
        assert _tab_names(page) == FIVE
        morning = f"{TABS}[data-focus-key='tab:morning']"
        assert page.get_attribute(morning, "href") == f"/{DAY}?office=morning&rite=1"
        page.evaluate(RECORD_ANNOUNCEMENTS)
        page.evaluate("() => scrollTo({ top: 400, behavior: 'instant' })")
        page.wait_for_function("() => Math.abs(scrollY - 400) < 1")
        for body, href, names in zip(("끄기", "켜기"), (f"/{DAY}?office=morning", f"/{DAY}?office=morning&rite=1"), rows):
            # 설정 「전례/예식문 보기」 스위치(ADR-086 §1, 2026-12-16에 「성무일과」 줄이 이 스위치가 되었다)를 끄고 다시 켠다
            open_settings(page).get_by_role("switch", name="전례/예식문 보기").click()
            # 다시 그린 뒤에 알린다(settings-ui.js `redrawThenAnnounce`). 스크롤은 그 전에 제자리로 돌아와 있다
            page.wait_for_function(f"() => window.__said.includes('전례/예식문 보기 {body}')")
            assert page.get_attribute(morning, "href") == href, body
            assert _here(page) == address, body
            assert _current_tab(page) == current, body
            assert _tab_names(page) == names, body
            assert abs(page.evaluate("() => scrollY") - 400) <= 2, body
    finally:
        ctx.close()


# ── ⑥ 좁은 화면의 탭 줄(ADR-068 §1 「탭 줄이 화면보다 넓을 때」, §2) ──

NARROW = {"width": 320, "height": 640}
LARGEST_FONT = 24   # storage.js `FONT_SIZES`의 끝. 폭 320px에 이 글자면 다섯 탭이 화면보다 넓다
ROW = "#lect-tabs-slot .lect-tabs"

# 탭 줄을 프레임마다 적는다(window.__row). 앱이 줄을 옮기는 requestAnimationFrame 콜백보다 뒤에 재려고, 다음 프레임의 콜백을 그 프레임이
# 끝난 뒤(setTimeout)에 등록한다. 콜백은 등록한 차례로 실행된다. 그래도 헤드리스 Chromium은 가끔 한 프레임의 콜백을 두 번에 나눠 실행해, 그때는
# 줄의 위치가 한 프레임 늦게 적힌다(아래 두 검사가 그만큼 둔다). 줄을 새로 그리면 `id`가 바뀐다. `tabs`는 탭마다 [왼쪽 끝 - 줄의 왼쪽, 줄의 오른쪽 - 오른쪽 끝,
# 가운데]라, 두 값이 0 이상이면 탭이 다 보인다. `x`는 밑줄의 가운데(TRACE_UNDERLINE과 같다), `p`는 밑줄 움직임의 진행이다(움직이지 않으면 None)
TRACE_ROW = """() => {
  window.__row = []; window.__rowOn = true; window.__rowIds = window.__rowIds || 0;
  const centre = (r) => r.left + r.width / 2;
  const sample = () => {
    const n = document.querySelector('#lect-tabs-slot .lect-tabs');
    if (n) {
      if (!n.__traceId) n.__traceId = ++window.__rowIds;
      const box = n.getBoundingClientRect(), tabs = {};
      for (const a of n.querySelectorAll('.lect-tab')) {
        const r = a.getBoundingClientRect();
        tabs[a.dataset.focusKey.slice(4)] = [r.left - box.left, box.right - r.right, centre(r)];
      }
      const on = n.querySelector('.lect-tab.is-active');
      let x = null, p = null;
      if (on) {
        const t = getComputedStyle(on, '::after').transform;
        x = centre(on.getBoundingClientRect()) + (t && t !== 'none' ? new DOMMatrixReadOnly(t).e : 0);
        const slide = on.getAnimations({ subtree: true })[0];
        p = slide ? slide.effect.getComputedTiming().progress : null;
      }
      window.__row.push({ id: n.__traceId, s: n.scrollLeft, sw: n.scrollWidth, cw: n.clientWidth, x, p, tabs,
                          anims: n.getAnimations({ subtree: true }).length });
    }
  };
  const loop = () => {
    if (!window.__rowOn) return;
    sample();
    setTimeout(() => requestAnimationFrame(loop), 0);
  };
  requestAnimationFrame(loop);
}"""


def _narrow_context(browser, reduced=False):
    """폭 320px, 가장 큰 글자, 「예식문 전체」(다섯 탭). 웹 글꼴(Noto Sans KR)은 받지 않는다. 시스템 글꼴(-apple-system)이 없는 기계(리눅스)에서는
    탭이 웹 글꼴로 그려지는데, 글꼴이 글자 묶음별로 나눠 들어오는 동안 탭의 너비가 몇 화소씩 줄어 탭 줄이 처음 몇 프레임에 움직인다. 이 시험들이
    보는 것은 앱이 탭 줄을 옮기는 일이다."""
    ctx = browser.new_context(viewport=NARROW, user_agent=IPHONE_UA, reduced_motion="reduce" if reduced else "no-preference")
    ctx.route(re.compile(r"^https://fonts\.(googleapis|gstatic)\.com/"), lambda route: route.abort())
    ctx.add_init_script(CLEAR_APP_STORAGE + f"""
try {{ localStorage.setItem('bible-font-size', '{LARGEST_FONT}'); localStorage.setItem('{OFFICE_BODY_KEY}', 'rite'); }} catch (e) {{}}""")
    return ctx


def _frames(page):
    return page.evaluate("() => { window.__rowOn = false; return window.__row; }")


def _wait_row_settled(page):
    """`TRACE_ROW`로 적는 밑줄의 움직임이 시작했다가 끝나고, 그 뒤의 프레임이 몇 장 쌓일 때까지 기다린다. 정한 시간만 기다리면 부하가 있는 PC에서
    늦게 시작한 움직임이 끝나기 전에 읽는다(#1063)."""
    page.wait_for_function("""() => { const r = window.__row; let last = -1; r.forEach((f, i) => { if (f.p !== null) last = i; });
      return last >= 0 && r.length - 1 - last >= 6; }""", timeout=15_000)


def _row_overflows(frame):
    """이 시험들의 전제다. 탭 줄이 화면에 다 들어가면 시험할 것이 없으니 크게 실패한다."""
    assert frame["sw"] > frame["cw"], f"폭 320px, 글자 {LARGEST_FONT}px에서 탭 줄이 넘치지 않는다: {frame['sw']} <= {frame['cw']}"


def _shows(frame, key):
    left, right, _ = frame["tabs"][key]
    return left >= -0.5 and right >= -0.5


def _press_visible_part(page, key):
    """탭의 보이는 부분을 좌표로 누른다. Playwright의 click은 누르기 전에 탭을 화면 안으로 스크롤해, 탭 줄이 스스로 옮기는지 볼 수 없다."""
    box = page.evaluate("""key => {
      const n = document.querySelector('#lect-tabs-slot .lect-tabs'), row = n.getBoundingClientRect();
      const r = n.querySelector(`.lect-tab[data-focus-key="tab:${key}"]`).getBoundingClientRect();
      return { x: (Math.max(r.left, row.left) + Math.min(r.right, row.right)) / 2, y: r.top + r.height / 2 };
    }""", key)
    page.mouse.click(box["x"], box["y"])


def _assert_row_moves_with_underline(frames):
    """탭 줄이 밑줄과 같은 시간에, 같은 진행으로 옮겨 갔다. 프레임마다 줄의 위치가 밑줄 움직임의 진행만큼 와 있고, 밑줄이 멈추면 줄도 멈춰 있다.
    `scrollLeft`는 화소 단위라 1px을 두고, 잰 때가 앱이 줄을 옮긴 때와 가끔 한 프레임 어긋나 앞 프레임의 진행까지 받는다."""
    s0, s1 = frames[0]["s"], frames[-1]["s"]
    assert abs(s1 - s0) > 10, (s0, s1)
    moving = [f for f in frames if f["p"] is not None]
    at = lambda p: s0 + (s1 - s0) * p   # noqa: E731
    off = [(round(f["p"], 3), f["s"]) for e, f in zip([moving[0]] + moving, moving)
           if not min(at(e["p"]), at(f["p"])) - 1 <= f["s"] <= max(at(e["p"]), at(f["p"])) + 1]
    assert not off, (s0, s1, off)
    between = [f for f in moving if min(s0, s1) + 1 < f["s"] < max(s0, s1) - 1]
    assert len(between) >= 10, [(f["p"], f["s"]) for f in frames]
    after = frames[frames.index(moving[-1]) + 1:]
    assert after and all(f["s"] == s1 for f in after), "밑줄이 멈춘 뒤에도 탭 줄이 움직였다"


def _assert_underline_glides(frames, old, new):
    """밑줄의 가운데가 탭 old에서 탭 new 쪽으로, 건너뛰지 않고 그 사이를 지나 움직였다(test_navigation.py `_assert_slides`). 탭 줄이 함께
    옮겨 가므로 화면의 좌표가 아니라 탭 줄 안의 좌표(화면의 좌표 + `scrollLeft`)로 잰다. 한 프레임에서 함께 잰 두 값이라, 줄의 위치가 한 프레임
    늦게 적혀도 어긋나지 않는다. 화면의 좌표로 재면 줄이 밑줄의 움직임을 거의 다 덮어(다섯 탭이면 밤기도와 저녁기도의 가운데가 화면에서
    10px쯤 떨어진다) 건너뛰었는지를 가릴 수 없다. `scrollLeft`가 화소 단위라 뒤로 가는 걸음을 1.5px까지 둔다."""
    trace = [f["x"] + f["s"] for f in frames]
    start, end = frames[0]["tabs"][old][2] + frames[0]["s"], frames[-1]["tabs"][new][2] + frames[-1]["s"]
    assert abs(trace[0] - start) < 1 and abs(trace[-1] - end) < 1, (start, end, trace[0], trace[-1])
    toward = 1 if end > start else -1
    steps = [(b - a) * toward for a, b in zip(trace, trace[1:])]
    assert min(steps) > -1.5 and max(abs(s) for s in steps) < abs(end - start) / 4, steps
    assert len([x for x in trace if min(start, end) + 2 < x < max(start, end) - 2]) >= 20, trace


def _open_by_the_hour(page, hour, minute=30, reduced=False):
    """캘린더 목록의 줄을 그 시각에 눌러 시각으로 고른 전례독서를 연다. 열 때의 움직임은 프레임마다 보게 1.2초로 늘린다. 시작 화면이 사라진
    뒤에 누른다(움직임 줄이기 설정이면 시작 화면은 사라지는 움직임 없이 투명해지고 남는다)."""
    page.clock.set_fixed_time(datetime.datetime(2026, 12, 3, hour, minute))
    page.goto(f"{BASE}/calendar/list/2026-12-10")
    page.wait_for_selector(".cal-rows", timeout=20_000)
    if reduced:
        page.wait_for_selector("html.launch-done", state="attached", timeout=5_000)
    else:
        page.wait_for_selector("#launch-screen", state="detached", timeout=5_000)
    page.evaluate("document.documentElement.style.setProperty('--duration-slow', '1.2s')")
    # 열 때의 밑줄은 `--duration-fast`(0.15초) 동안 처음 자리에 머문 뒤 움직인다. 부하가 있는 PC에서는 새 줄의 첫 프레임이 그보다 늦어 이미 움직인
    # 뒤를 찍으므로 길게 늘린다(#1063)
    page.evaluate("document.documentElement.style.setProperty('--duration-fast', '1s')")
    page.evaluate(TRACE_ROW)
    page.locator('li[data-date="2026-12-10"] a.cal-row').click()
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
    if reduced:
        page.wait_for_timeout(1_800)   # 움직임이 없는지 본다
    else:
        _wait_row_settled(page)


def test_narrow_row_opened_from_the_address_shows_the_tab_without_moving(browser):
    """밤기도 주소를 직접 열면(새로 고침, 받은 링크) 탭 줄은 처음 그린 프레임부터 밤기도가 다 보이는 자리이고 움직이지 않는다(ADR-068 §1)."""
    ctx = _narrow_context(browser)
    ctx.add_init_script(f"({TRACE_ROW})()")
    try:
        page = ctx.new_page()
        _open_compline(page)
        page.wait_for_timeout(600)
        frames = _frames(page)
        _row_overflows(frames[-1])
        assert all(_shows(f, "compline") for f in frames), [(f["s"], f["tabs"]["compline"]) for f in frames[:5]]
        assert {round(f["s"]) for f in frames} == {round(frames[-1]["s"])}, [f["s"] for f in frames]
        assert frames[-1]["s"] > 0
        assert not [f for f in frames if f["anims"]], "탭 줄에 움직임이 있었다"
    finally:
        ctx.close()


def test_narrow_row_opened_at_nine_moves_with_the_underline_to_compline(browser):
    """21시 뒤에 시각으로 열면 탭 줄은 저녁기도가 보이는 자리에서 시작하고(다섯 탭이라 왼쪽 끝에서는 저녁기도가 가려진다), 밑줄이 저녁기도
    아래에서 밤기도로 미끄러지는 동안 함께 옮겨 가 밤기도가 다 보인다(ADR-068 §1, §2, ADR-071 §1)."""
    ctx = _narrow_context(browser)
    try:
        page = ctx.new_page()
        _open_by_the_hour(page, 21)
        frames = _frames(page)
        first, last = frames[0], frames[-1]
        _row_overflows(first)
        assert _shows(first, "evening") and not _shows(first, "compline"), first
        assert abs(first["x"] - first["tabs"]["evening"][2]) < 1, first   # 밑줄은 저녁기도 아래에서 보이며 시작한다
        assert _shows(last, "compline") and last["s"] > 0, last
        assert abs(last["x"] - last["tabs"]["compline"][2]) < 1, last
        _assert_row_moves_with_underline(frames)
        _assert_underline_glides(frames, "evening", "compline")
    finally:
        ctx.close()


def test_narrow_row_opened_at_five_moves_from_compline_to_morning(browser):
    """5시부터 시각으로 열면 아침기도의 밑줄은 밤기도에서 오므로, 탭 줄은 밤기도가 보이는 자리에서 시작해 밑줄과 함께 아침기도 쪽으로 옮겨 간다.
    끝나는 자리는 아침기도 주소를 직접 연 화면과 같은 왼쪽 끝이다(ADR-068 §2). 자정부터 5시 전까지는 밤기도다(ADR-074 §1)."""
    ctx = _narrow_context(browser)
    try:
        page = ctx.new_page()
        _open_by_the_hour(page, 5)
        frames = _frames(page)
        first, last = frames[0], frames[-1]
        _row_overflows(first)
        assert _shows(first, "compline") and first["s"] > 0, first
        assert abs(first["x"] - first["tabs"]["compline"][2]) < 1, first   # 밑줄은 밤기도 아래에서 보이며 시작한다
        assert last["s"] == 0 and _shows(last, "morning") and _shows(last, "eucharist"), last
        assert abs(last["x"] - last["tabs"]["morning"][2]) < 1, last
        _assert_row_moves_with_underline(frames)
        _assert_underline_glides(frames, "compline", "morning")
    finally:
        ctx.close()


@pytest.mark.parametrize(("hour", "tab", "scrolled"), [
    pytest.param(21, "compline", True, id="compline"),
    pytest.param(5, "morning", False, id="morning-from-five"),
])
def test_narrow_row_opened_by_the_hour_with_reduced_motion_is_in_place_at_once(browser, hour, tab, scrolled):
    """움직임 줄이기 설정이면 시각으로 열어도 탭 줄은 처음부터 주소를 직접 연 화면과 같은 자리이고 아무것도 움직이지 않는다. 밤기도는 밤기도가
    보이는 자리, 아침기도는 왼쪽 끝이다(ADR-068 §1)."""
    ctx = _narrow_context(browser, reduced=True)
    try:
        page = ctx.new_page()
        _open_by_the_hour(page, hour, reduced=True)
        frames = _frames(page)
        _row_overflows(frames[0])
        assert all(_shows(f, tab) for f in frames), frames[0]
        assert {round(f["s"]) for f in frames} == {round(frames[-1]["s"])}, [f["s"] for f in frames]
        assert (frames[-1]["s"] > 0) == scrolled, frames[-1]
        assert not [f for f in frames if f["anims"]], "움직임이 있었다"
    finally:
        ctx.close()


def test_narrow_row_lets_a_hand_take_over_mid_move(browser):
    """탭 줄이 옮겨 가는 동안 손으로 밀면 줄은 그 자리에 멈추고 손을 따른다. 밑줄은 그대로 고른 탭 아래로 간다(ADR-068 §1). 시각으로 연
    화면으로 시험한다. 탭을 누르면 뒤이어 화면을 다시 그리며 고른 탭을 다시 드러낸다."""
    ctx = _narrow_context(browser)
    try:
        page = ctx.new_page()
        page.clock.set_fixed_time(datetime.datetime(2026, 12, 3, 21, 30))
        page.goto(f"{BASE}/calendar/list/2026-12-10")
        page.wait_for_selector(".cal-rows", timeout=20_000)
        page.wait_for_selector("#launch-screen", state="detached", timeout=5_000)
        page.evaluate("document.documentElement.style.setProperty('--duration-slow', '3s')")   # 손이 끼어들 틈
        page.evaluate(TRACE_ROW)
        page.locator('li[data-date="2026-12-10"] a.cal-row').click()
        page.wait_for_function("""() => window.__row.length > 0
          && (document.querySelector('#lect-tabs-slot .lect-tabs')?.scrollLeft ?? 0) >= window.__row[0].s + 20""", timeout=20_000)
        # 줄은 저녁기도가 보이는 자리에서 밤기도가 보이는 오른쪽 끝으로 옮겨 가는 중이다. 손은 왼쪽으로 민다
        page.evaluate("() => { document.querySelector('#lect-tabs-slot .lect-tabs').scrollLeft = 5; window.__handAt = window.__row.length; }")
        page.wait_for_timeout(3_500)
        hand_at = page.evaluate("window.__handAt")
        frames = _frames(page)
        _row_overflows(frames[0])
        assert frames[hand_at - 1]["p"] is not None and frames[hand_at - 1]["p"] < 0.9, frames[hand_at - 1]   # 움직이는 중에 밀었다
        assert all(abs(f["s"] - 5) <= 1 for f in frames[hand_at:]), [f["s"] for f in frames[hand_at:]]
        last = frames[-1]
        assert last["p"] is None and abs(last["x"] - last["tabs"]["compline"][2]) < 1, last
    finally:
        ctx.close()


def test_narrow_row_follows_the_pressed_tab(browser):
    """감사성찬례에서 탭 줄을 밀어 반쯤 가려진 저녁기도를 누르면 밑줄이 미끄러지는 동안 탭 줄도 옮겨 가 저녁기도가 다 보인다. 이어
    감사성찬례를 누르면 탭 줄이 돌아와 감사성찬례가 다 보인다(ADR-068 §1)."""
    ctx = _narrow_context(browser)
    try:
        page = ctx.new_page()
        _open(page, f"/{DAY}")
        page.wait_for_selector(".lect-reading .verse", timeout=20_000)
        page.evaluate("document.documentElement.style.setProperty('--duration-base', '1.2s')")   # 0.25초 → 프레임마다 보게
        # 저녁기도의 오른쪽 20px이 가려지는 자리로 민다
        push = page.eval_on_selector(ROW, """n => { const box = n.getBoundingClientRect();
          const r = n.querySelector('.lect-tab[data-focus-key="tab:evening"]').getBoundingClientRect();
          return Math.round(r.right - box.left + n.scrollLeft - n.clientWidth - 20); }""")
        assert push > 0, push
        page.eval_on_selector(ROW, f"n => {{ n.scrollLeft = {push}; }}")
        page.wait_for_timeout(100)
        before = page.eval_on_selector(ROW, "n => n.scrollLeft")
        assert before == push, f"탭 줄이 옆으로 밀리지 않는다: {before}"
        # 감사성찬례 탭도 설정 「전례/예식문 보기」를 따른다(ADR-086 §1, 2026-12-16)
        for key, url in (("evening", f"{BASE}/{DAY}?office=evening&rite=1"), ("eucharist", f"{BASE}/{DAY}?rite=1")):
            page.evaluate(TRACE_ROW)
            _press_visible_part(page, key)
            page.wait_for_url(url)
            _wait_row_settled(page)
            frames = _frames(page)
            _row_overflows(frames[0])
            assert not _shows(frames[0], key), (key, frames[0])   # 누를 때는 다 보이지 않았다
            assert _shows(frames[-1], key), (key, frames[-1])
            _assert_row_moves_with_underline(frames)
        assert page.eval_on_selector(ROW, "n => n.scrollLeft") == 0
    finally:
        ctx.close()


@pytest.mark.parametrize(("office", "pushed"), [
    pytest.param("compline", False, id="compline"),
    pytest.param("evening&rite=1", True, id="evening-pushed-by-hand"),
])
def test_narrow_row_keeps_its_place_through_a_date_step(browser, office, pushed):
    """날짜를 옮기면 탭 줄을 새로 그리지만, 탭 줄은 보던 자리 그대로이고 왼쪽 끝으로 돌아갔다 오지 않는다. 고른 탭이 다 보이는 한
    손으로 밀어 둔 자리도 그대로다(ADR-068 §1)."""
    ctx = _narrow_context(browser)
    try:
        page = ctx.new_page()
        _open(page, f"/{DAY}?office={office}")
        page.wait_for_selector(".lect-reading .verse", timeout=20_000)
        scroll = None
        if pushed:
            # 저녁기도가 줄의 여백 안쪽 왼쪽 끝에 오는 자리(넘치면 오른쪽 끝)까지 민다. 앱이 저녁기도를 드러내는 자리(오른쪽 여백 안쪽)보다 더 민 자리다
            at, scroll = page.eval_on_selector(ROW, """n => { const box = n.getBoundingClientRect();
              const r = n.querySelector('.lect-tab[data-focus-key="tab:evening"]').getBoundingClientRect();
              const left = r.left - box.left + n.scrollLeft - parseFloat(getComputedStyle(n).paddingLeft);
              return [n.scrollLeft, Math.floor(Math.min(left, n.scrollWidth - n.clientWidth))]; }""")
            assert scroll - at > 5, (at, scroll)
            page.eval_on_selector(ROW, f"n => {{ n.scrollLeft = {scroll}; }}")
            page.wait_for_timeout(100)
        page.evaluate(TRACE_ROW)
        page.wait_for_timeout(100)
        before = _frames(page)[-1]
        _row_overflows(before)
        key = office.split("&")[0]
        assert _shows(before, key), before
        if scroll is not None:
            assert before["s"] == scroll, f"탭 줄이 옆으로 밀리지 않는다: {before['s']}"
        page.evaluate(TRACE_ROW)
        page.wait_for_timeout(100)   # 앞 줄을 몇 프레임 적은 뒤에 옮긴다
        press_center(page, "#page-title a.lect-datenav-btn[aria-label='다음날']")
        page.wait_for_selector("#page-title .lect-date time[datetime='2026-12-04']")
        page.wait_for_selector(".lect-reading .verse", timeout=20_000)
        page.wait_for_timeout(300)
        frames = _frames(page)
        assert len({f["id"] for f in frames}) > 1, "탭 줄을 새로 그리지 않았다"
        assert all(abs(f["s"] - before["s"]) <= 1 for f in frames), [f["s"] for f in frames]
    finally:
        ctx.close()


def test_wide_enough_row_never_moves(mobile_context):
    """폭 390px, 기본 글자에서는 다섯 탭이 화면에 다 들어가 탭 줄이 옆으로 밀리지 않고, 탭을 눌러도 옮기지 않는다(ADR-068 §1, ADR-071 §1)."""
    page = mobile_context.new_page()
    _set_rite(page)
    _open(page, f"/{DAY}")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    width, room = page.eval_on_selector(ROW, "n => [n.scrollWidth, n.clientWidth]")
    assert width == room, (width, room)
    page.evaluate(TRACE_ROW)
    press_center(page, f"{TABS}[data-focus-key='tab:compline']")
    page.wait_for_url(f"{BASE}{COMPLINE}")
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
    page.wait_for_timeout(500)
    frames = _frames(page)
    assert frames and all(f["s"] == 0 and f["sw"] == f["cw"] for f in frames), frames[-1]
