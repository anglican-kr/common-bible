"""E2E: 밤기도 탭 — 전례독서 화면의 넷째 탭(ADR-068 §1, §3).

밤기도 엔진(js/app/office-engine.js `findCompline`)이 조립한 예식문을 전례독서 화면(js/app/lectionary.js)이 어떻게 그리는지,
주소가 고른 것을 어떻게 적는지 본다. 유닛이 보지 못하는 것들이다.

  ① 주소, 탭 줄, 소제목의 차례, 문서 제목
  ② 시편과 성서소구의 칩, 본기도 두 묶음의 번호 단추(안내의 색)
  ③ 범위 밖이나 다른 탭의 주소 값, 예식문을 받지 못했을 때
  ④ 날짜 이동과 「오늘」, 어두운 화면, 좁은 화면
  ⑤ 설정 「성무일과」와 탭 줄, 시각으로 고르는 밤기도, 열 때의 밑줄

실데이터(data/ 서브모듈)가 필요하다 — 로컬 전용(CLAUDE.md 「테스트」).
"""
import datetime
import json

import pytest

from .conftest import CLEAR_APP_STORAGE, IPHONE_UA, MOBILE_VIEWPORT, press_center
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


def test_collect_numbers_sit_on_the_rubric_line_in_its_colour(mobile_context):
    """본기도의 두 묶음은 안내 줄의 번호 단추로 고른다. 번호는 안내와 같은 붉은색이고, 고른 번호는 붉은 바탕이다. 누르면 주소에 적히고 기도가
    바뀐다. 단추는 44px보다 작지 않다(ADR-068 §3 「번호 단추의 자리」)."""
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
    # 폭 390px에서는 안내 줄의 오른쪽 끝이다
    spots = page.eval_on_selector_all(".rite-pick", """els => els.map(e => {
      const r = e.querySelector('.rite-rubric').getBoundingClientRect(), n = e.querySelector('.rite-nums').getBoundingClientRect();
      return n.top < r.bottom && n.left >= r.right && Math.abs(n.right - e.getBoundingClientRect().right) < 1; })""")
    assert spots == [True, True], spots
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

def test_date_steps_and_today_stay_on_compline_without_picks(mobile_context):
    """‹ ›, 「오늘」, 내려오는 달력은 그날의 밤기도로 간다. 고른 것은 기억하지 않아 다시 첫째다(ADR-068 §1, §3)."""
    page = mobile_context.new_page()
    page.clock.set_fixed_time(datetime.datetime(2026, 12, 3, 22))
    _open_compline(page, f"{COMPLINE}&psalm=3&collect=2")
    press_center(page, "#page-title a.lect-datenav-btn[aria-label='다음날']")
    page.wait_for_url(f"{BASE}/lectionary/2026-12-04?office=compline")
    page.wait_for_selector("#page-title .lect-date time[datetime='2026-12-04']")
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
    assert _psalm_chapters(page) == ["4"]
    press_center(page, "#page-title a.lect-today")
    page.wait_for_url(f"{BASE}/lectionary?office=compline")
    page.wait_for_selector("#page-title .lect-date time[datetime='2026-12-03']")
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
    page.locator(".title-view-btn, .cal-title-btn").first.click()
    page.wait_for_selector(".cal-picker a[data-date='2026-12-10']")
    assert page.get_attribute(".cal-picker a[data-date='2026-12-10']", "href") == "/lectionary/2026-12-10?office=compline"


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
    """폭 320px에서도 밤기도 본문은 화면 옆으로 넘치지 않는다. 번호 단추가 안내 줄에 들어가지 않으면 안내 아래로 내려간다."""
    ctx = browser.new_context(viewport={"width": 320, "height": 640}, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    try:
        page = ctx.new_page()
        _open_compline(page)
        assert page.evaluate("() => document.documentElement.scrollWidth <= innerWidth")
        pick = page.locator(".rite-pick").first.evaluate("""e => {
          const r = e.querySelector('.rite-rubric').getBoundingClientRect(), n = e.querySelector('.rite-nums').getBoundingClientRect();
          const box = e.getBoundingClientRect();
          return { below: n.top >= r.bottom - 1, inside: n.right <= box.right + 1 && n.left >= box.left - 1 }; }""")
        assert pick == {"below": True, "inside": True}, pick
    finally:
        ctx.close()


# ── ⑤ 설정과 탭 줄, 시각, 밑줄 ──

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


def test_full_rite_shows_four_tabs_everywhere(mobile_context):
    """설정이 「예식문 전체」면 어느 탭에서든 네 탭이다. 밤기도 탭의 아침기도와 저녁기도 링크는 설정의 형식이다(ADR-068 §1)."""
    page = mobile_context.new_page()
    _set_rite(page)
    _open(page, f"/{DAY}")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    assert _tab_names(page) == FOUR
    for office in ("morning", "evening"):
        _open(page, f"/{DAY}?office={office}&rite=1")
        page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
        assert _tab_names(page) == FOUR, office
    _open_compline(page)
    assert _tab_names(page) == FOUR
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
    assert _tab_names(page) == FOUR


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


def test_setting_flipped_on_compline_keeps_the_tab_and_the_scroll(browser):
    """큰 화면에서 밤기도를 보다가 설정 팝오버에서 「성무일과」를 바꿔도 밤기도와 네 탭, 보던 자리가 그대로이고, 아침기도와 저녁기도 링크만 새
    설정의 형식이 된다(ADR-068 §1)."""
    ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    ctx.add_init_script(CLEAR_APP_STORAGE)
    try:
        page = ctx.new_page()
        _set_rite(page)   # 팝오버의 다시 그리기는 문서를 다시 열지 않아, 바꾼 설정이 그대로 남는다
        _open_compline(page)
        morning = f"{TABS}[data-focus-key='tab:morning']"
        assert page.get_attribute(morning, "href") == f"/{DAY}?office=morning&rite=1"
        page.evaluate("() => window.scrollTo(0, 400)")
        page.wait_for_function("() => Math.abs(scrollY - 400) < 1")
        for body, href in (("독서만", f"/{DAY}?office=morning"), ("예식문 전체", f"/{DAY}?office=morning&rite=1")):
            page.locator("#settings-anchor .settings-btn").click()
            pop = page.locator(".settings-popover")
            pop.wait_for(state="visible")
            pop.get_by_role("group", name="성무일과").get_by_role("button", name=body).click()
            page.wait_for_function(f"() => document.querySelector(\"{morning}\")?.getAttribute('href') === '{href}'")
            assert _here(page) == COMPLINE, body
            assert _current_tab(page) == "밤기도", body
            assert _tab_names(page) == FOUR, body
            assert abs(page.evaluate("() => scrollY") - 400) <= 2, body
            if pop.is_visible():
                page.keyboard.press("Escape")
                pop.wait_for(state="hidden")
    finally:
        ctx.close()
