"""E2E: 낮기도 탭 — 전례독서 화면의 셋째 탭(ADR-071 §1-§3).

날마다 같은 예식문의 엔진(js/app/office-engine.js `findFixedRite`)이 조립한 낮기도를 전례독서 화면(js/app/lectionary.js)이 어떻게 그리는지,
주소가 고른 것을 어떻게 적는지 본다. 밤기도와 같은 규칙은 test_office_compline.py가 보고, 여기서는 낮기도에서 달라지는 것을 본다.

  ① 주소, 탭 줄, 소제목의 차례, 문서 제목
  ② 시편과 성서소구의 칩, 본기도의 번호 단추와 「오늘」(오늘의 본기도와 그 대체안)
  ③ 범위 밖이나 다른 탭의 주소 값, 그날의 본기도가 없을 때
  ④ 시각으로 고르는 낮기도와 열 때의 밑줄, 날짜 이동, 좁은 화면

실데이터(data/ 서브모듈)가 필요하다 — 로컬 전용(CLAUDE.md 「테스트」).
"""
import datetime
import json

import pytest

from .conftest import CLEAR_APP_STORAGE, IPHONE_UA, press_center
from .test_navigation import CENTRE, TRACE_UNDERLINE, _assert_slides
from .test_office_compline import NUMBERS_SPOT


# 고정한 날짜를 「오늘이 아닌 날」로 여는 시험이 있어 브라우저의 오늘을 고정한다(conftest.py `frozen_today`, 이슈 #1063)
pytestmark = pytest.mark.usefixtures("frozen_today")

BASE = "http://localhost:8080"
DAY = "lectionary/2026-12-03"
MIDDAY = f"/{DAY}?office=midday"
COLLECTS_FILE = "**/lectionary/eucharist-collects.json"
OFFICE_BODY_KEY = "bible-office-body"
TABS = "#lect-tabs-slot .lect-tab"
FIVE = ["감사성찬례", "아침기도", "낮기도", "저녁기도", "밤기도"]
NUMS = ".rite-pick .rite-nums .lect-collect-num"


def _open(page, path):
    page.goto(f"{BASE}{path}")
    page.wait_for_selector(".lectionary", timeout=20_000)
    page.wait_for_timeout(100)


def _open_midday(page, path=MIDDAY):
    _open(page, path)
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)


def _set_rite(page):
    """설정 「성무일과」를 「예식문 전체」로 둔다. 문서를 열 때마다 적어, 앱 저장소를 지우는 맥락에서도 남는다."""
    page.add_init_script(f"try {{ localStorage.setItem('{OFFICE_BODY_KEY}', 'rite') }} catch (e) {{}}")


def _here(page):
    return page.evaluate("() => location.pathname + location.search")


def _tab_names(page):
    return page.locator(TABS).all_inner_texts()


def _current_tab(page):
    return page.locator(f"{TABS}[aria-current=page]").inner_text()


def _section(page, title):
    return page.locator(".rite-section", has=page.locator(".rite-h", has_text=title))


def _psalm_chapters(page):
    return _section(page, "시작송가").locator("article[data-chapter]").evaluate_all("els => els.map(e => e.dataset.chapter)")


# 「○ 주님을 찬미합시다.」 줄과 그 앞 요소 사이의 간격
PRAISE_GAP = """() => {
  const praise = [...document.querySelectorAll('.rite-line')].find(l => l.textContent.includes('주님을 찬미합시다'));
  return Math.round(praise.getBoundingClientRect().top - praise.previousElementSibling.getBoundingClientRect().bottom);
}"""


# ── ① 주소, 탭 줄, 차례 ──

def test_midday_address_opens_the_third_tab_in_the_printed_order(mobile_context):
    """「예식문 전체」에서 ?office=midday는 다섯 탭 가운데 셋째 「낮기도」를 고르고, 소제목은 기도서 158-162쪽의 차례다. 첫 안내는 경어체다.
    문서 제목은 「(그날의 이름) 낮기도」다(ADR-071 §1, §3)."""
    page = mobile_context.new_page()
    _set_rite(page)
    _open_midday(page)
    tabs = page.locator(TABS)
    assert tabs.all_inner_texts() == FIVE
    assert tabs.nth(2).get_attribute("aria-current") == "page"
    assert tabs.nth(2).get_attribute("href") == MIDDAY
    assert page.eval_on_selector_all(".rite-section > .rite-head > .rite-h", "els => els.map(e => e.textContent)") == [
        "시작송가", "성서소구", "주의 기도", "본기도",
    ]
    assert page.locator(".rite-rubric").first.inner_text() == "낮기도는 아침 저녁기도 사이 정오를 전후하여 드리는 기도입니다."
    assert page.title().split(" — ")[0].endswith("낮기도")
    # 머리의 제목은 「낮기도」이고 그 아래 줄이 그날의 이름과 색이다. 성무일과의 해와 전야의 이름은 없다(ADR-057 §3)
    assert page.inner_text(".lect-head .lect-day") == "낮기도"
    assert page.locator(".lect-head .lect-meta-day").count() == 1
    assert page.locator(".lect-head .lect-meta-item").count() == 0
    assert page.locator(".lect-head .lect-day-note").count() == 0


def test_reading_only_shows_four_tabs_on_a_midday_link(mobile_context):
    """설정이 「독서만」이어도 낮기도 주소를 열면 낮기도가 보이고, 탭 줄은 밤기도 없이 네 탭이다(ADR-071 §1)."""
    page = mobile_context.new_page()
    _open_midday(page)
    assert _tab_names(page) == ["감사성찬례", "아침기도", "낮기도", "저녁기도"]
    assert _current_tab(page) == "낮기도"
    press_center(page, f"{TABS}[data-focus-key='tab:evening']")
    page.wait_for_url(f"{BASE}/{DAY}?office=evening")
    page.wait_for_selector(".lect-reading[data-slot='gospel'] .verse", timeout=20_000)
    assert _tab_names(page) == ["감사성찬례", "아침기도", "저녁기도"]


# ── ② 칩과 번호 단추 ──

def test_psalm_and_lesson_chips_switch_in_place(mobile_context):
    """시편과 성서소구는 칩으로 하나를 골라 싣는다. 칩을 누르면 주소에 고른 차례가 적히고 본문이 바뀐다. 성서소구의 칩은 인쇄된 출처이고,
    본문에는 그 괄호 출처를 싣지 않는다(ADR-071 §3)."""
    page = mobile_context.new_page()
    _open_midday(page)
    psalms = page.locator(".rite-choice[aria-label='시편'] .lect-collect-num")
    assert psalms.evaluate_all("els => els.map(a => a.getAttribute('aria-label'))") == ["시편 119:105-112", "시편 121편", "시편 126편"]
    assert _psalm_chapters(page) == ["119"]
    psalms.nth(1).click()
    page.wait_for_url(f"{BASE}{MIDDAY}&psalm=2")
    page.wait_for_function("() => document.querySelector('.rite-section article[data-chapter]')?.dataset.chapter === '121'")
    lessons = page.locator(".rite-choice[aria-label='성서소구'] .lect-collect-num")
    assert lessons.all_inner_texts() == ["로마 5:3하-5", "2고린 5:17-18", "말라 1:11"]
    assert "(로마" not in _section(page, "성서소구").inner_text()
    lessons.nth(2).click()
    page.wait_for_url(f"{BASE}{MIDDAY}&psalm=2&lesson=3")
    page.wait_for_selector(".rite-choice[aria-label='성서소구'] .lect-collect-num.active[aria-label='말라 1:11']")
    assert "(말라 1:11)" not in _section(page, "성서소구").inner_text()
    assert _psalm_chapters(page) == ["121"]


def test_prayer_numbers_end_with_today(mobile_context):
    """본기도의 번호 단추는 안내 아래 줄의 「1 2 3 오늘」이다. 「오늘」은 그날의 본기도를 싣고(같은 날 아침기도 예식문의 본기도와 같다), 그 뒤에 「⦿ 아멘」
    줄을 따로 두지 않는다. 「○ 주님을 찬미합시다.」 앞은 인쇄된 기도를 골랐을 때와 같이 띄운다(ADR-071 §3)."""
    page = mobile_context.new_page()
    _set_rite(page)
    _open(page, f"/{DAY}?office=morning&rite=1")
    page.wait_for_selector(".rite-section .lect-collect-text", timeout=20_000)
    morning_collect = page.inner_text(".rite-section .lect-collect-text")
    _open_midday(page)
    nums = page.locator(NUMS)
    assert nums.all_inner_texts() == ["1", "2", "3", "오늘"]
    assert nums.evaluate_all("els => els.map(a => a.getAttribute('aria-label'))") == ["기도 1", "기도 2", "기도 3", "오늘의 본기도"]
    assert page.locator(".rite-pick .rite-rubric").inner_text() == "인도자는 다음 기도 중 하나를 하며, 필요하다면 오늘의 본기도를 합니다."
    # 번호 단추는 안내 아래 줄의 왼쪽이다(ADR-068 §3 「번호 단추의 자리」)
    assert page.eval_on_selector_all(".rite-pick", NUMBERS_SPOT) == [{"below": True, "start": True}]
    printed_gap = page.evaluate(PRAISE_GAP)
    assert printed_gap > 0
    page.locator(f"{NUMS}[aria-label='오늘의 본기도']").click()
    page.wait_for_url(f"{BASE}{MIDDAY}&prayer=4")
    page.wait_for_selector(".rite-section .lect-collect-text")
    assert page.inner_text(".rite-section .lect-collect-text") == morning_collect
    assert page.evaluate("() => document.activeElement && document.activeElement.dataset.focusKey") == "prayer:4"
    lines = _section(page, "본기도").locator(".rite-line").all_inner_texts()
    assert not [t for t in lines if "아멘" in t], lines
    assert page.evaluate(PRAISE_GAP) == printed_gap


def test_today_collect_alternates_write_collect_only_with_today(mobile_context):
    """그날의 본기도에 대체안이 있으면(2026-12-24) 「오늘」 아래에 번호가 있고, 둘째를 고르면 주소에 `collect=2`가 적힌다. 인쇄된 기도를 고른
    주소의 `collect`는 읽지 않고 뺀다(ADR-071 §3)."""
    page = mobile_context.new_page()
    here = "/lectionary/2026-12-24?office=midday"
    _open_midday(page, f"{here}&prayer=4")
    alts = ".rite-section .lect-collects .lect-collect-num"
    assert page.eval_on_selector_all(alts, "els => els.map(a => a.getAttribute('href'))") == [f"{here}&prayer=4", f"{here}&prayer=4&collect=2"]
    first = page.inner_text(".rite-section .lect-collect-text")
    page.locator(f"{alts}[href$='collect=2']").click()
    page.wait_for_url(f"{BASE}{here}&prayer=4&collect=2")
    page.wait_for_function("(t) => document.querySelector('.rite-section .lect-collect-text')?.textContent !== t", arg=first)
    # 인쇄된 기도의 번호는 「오늘」의 대체안을 이어 가지 않는다. 고른 「오늘」은 이 화면의 주소라, 다시 눌러도 고른 대체안이 그대로다
    assert page.get_attribute(f"{NUMS}[aria-label='기도 2']", "href") == f"{here}&prayer=2"
    assert page.get_attribute(f"{NUMS}[aria-label='오늘의 본기도']", "href") == f"{here}&prayer=4&collect=2"
    _open_midday(page, f"{here}&prayer=2&collect=2")
    assert _here(page) == f"{here}&prayer=2"
    assert page.locator(".rite-section .lect-collects").count() == 0


# ── ③ 주소의 값과 그날의 본기도가 없을 때 ──

def test_foreign_and_out_of_range_values_are_dropped(mobile_context):
    """다른 탭의 값(rite, invitatory, gospel)과 범위 밖의 값은 주소에서 빼고 모두 첫째를 보인다(ADR-071 §1, §3)."""
    page = mobile_context.new_page()
    _open_midday(page, f"{MIDDAY}&rite=1&invitatory=2&gospel=2&psalm=9&prayer=5")
    assert _here(page) == MIDDAY
    assert _psalm_chapters(page) == ["119"]
    assert page.get_attribute(f"{NUMS}.active", "aria-label") == "기도 1"


def test_today_is_hidden_when_no_collect_is_found(mobile_context):
    """그날의 본기도를 찾지 못하면 「오늘」 단추를 두지 않고, 「오늘」을 고른 주소(`prayer=4`)는 범위 밖이라 빼고 첫째 기도를 보인다(ADR-071 §3)."""
    page = mobile_context.new_page()

    def without_entries(route):
        data = route.fetch().json()
        data["entries"] = []
        route.fulfill(status=200, content_type="application/json", body=json.dumps(data))

    page.route(COLLECTS_FILE, without_entries)
    _open_midday(page, f"{MIDDAY}&prayer=4&collect=2")
    assert page.locator(NUMS).all_inner_texts() == ["1", "2", "3"]
    assert _here(page) == MIDDAY
    assert page.get_attribute(f"{NUMS}.active", "aria-label") == "기도 1"
    assert page.locator(".rite-section .lect-collects").count() == 0


# ── ④ 시각, 밑줄, 날짜 이동, 좁은 화면 ──

@pytest.mark.parametrize(("hour", "minute", "rite", "address", "current"), [
    # 설정이 예식문 전체면 감사성찬례 탭도 예식문이다(ADR-086 §1, 2026-12-16)
    pytest.param(10, 59, True, "/lectionary?rite=1", "감사성찬례", id="1059-rite"),
    pytest.param(11, 0, True, "/lectionary?office=midday", "낮기도", id="1100-rite"),
    pytest.param(13, 59, True, "/lectionary?office=midday", "낮기도", id="1359-rite"),
    pytest.param(14, 0, True, "/lectionary?rite=1", "감사성찬례", id="1400-rite"),
    pytest.param(12, 0, False, "/lectionary", "감사성찬례", id="1200-readings"),
])
def test_by_the_hour_opens_midday_from_eleven(mobile_context, hour, minute, rite, address, current):
    """시각으로 고르면 「예식문 전체」일 때 11시부터 13시 59분까지 낮기도이고, 주소의 `office=auto`를 그 탭으로 고쳐 쓴다. 「독서만」이면
    그대로 감사성찬례다(ADR-071 §2)."""
    page = mobile_context.new_page()
    if rite:
        _set_rite(page)
    page.clock.set_fixed_time(datetime.datetime(2026, 12, 3, hour, minute))
    page.goto(f"{BASE}/lectionary?office=auto")
    page.wait_for_url(f"{BASE}{address}", timeout=20_000)
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    assert _current_tab(page) == current


@pytest.mark.parametrize(("hour", "tab", "before"), [
    pytest.param(12, "midday", "eucharist", id="midday-from-eucharist"),
    pytest.param(15, "eucharist", "midday", id="eucharist-from-midday"),
    pytest.param(10, "eucharist", "morning", id="eucharist-at-ten-from-morning"),
])
def test_opening_underline_comes_from_the_hour_before_with_midday(mobile_context, hour, tab, before):
    """「예식문 전체」에서 시각으로 열면 낮기도의 밑줄은 감사성찬례에서 오고, 14시부터의 감사성찬례는 낮기도에서 온다. 10시대의 감사성찬례는
    그대로 아침기도에서 온다(ADR-071 §2, ADR-066 §4)."""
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


def test_date_steps_stay_on_midday_without_picks(mobile_context):
    """‹ ›와 내려오는 달력은 그날의 낮기도로 간다. 고른 것은 기억하지 않아 다시 첫째다(ADR-071 §1). 「오늘」은 시각으로 고른다(ADR-084 §2).
    설정이 「독서만」이면 12시의 「오늘」은 감사성찬례다."""
    page = mobile_context.new_page()
    page.clock.set_fixed_time(datetime.datetime(2026, 12, 3, 12))
    _open_midday(page, f"{MIDDAY}&psalm=3&prayer=4")
    press_center(page, "#page-title a.lect-datenav-btn[aria-label='다음날']")
    page.wait_for_url(f"{BASE}/lectionary/2026-12-04?office=midday")
    page.wait_for_selector("#page-title .lect-date time[datetime='2026-12-04']")
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
    assert _psalm_chapters(page) == ["119"]
    page.locator(".title-view-btn, .cal-title-btn").first.click()
    page.wait_for_selector(".cal-picker a[data-date='2026-12-10']")
    assert page.get_attribute(".cal-picker a[data-date='2026-12-10']", "href") == "/lectionary/2026-12-10?office=midday"
    press_center(page, "#page-title a.lect-today")
    page.wait_for_url(f"{BASE}/lectionary")
    page.wait_for_selector("#page-title .lect-date time[datetime='2026-12-03']")


def test_midday_fits_a_320px_screen(browser):
    """폭 320px에서도 낮기도 본문은 화면 옆으로 넘치지 않는다. 「오늘」이 있는 번호 단추도 안내 아래 줄의 왼쪽이다."""
    ctx = browser.new_context(viewport={"width": 320, "height": 640}, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    try:
        page = ctx.new_page()
        _open_midday(page, f"{MIDDAY}&prayer=4")
        assert page.evaluate("() => document.documentElement.scrollWidth <= innerWidth")
        assert page.eval_on_selector_all(".rite-pick", NUMBERS_SPOT) == [{"below": True, "start": True}]
    finally:
        ctx.close()
