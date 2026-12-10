"""E2E: 해 질 때 저녁기도(ADR-074). 시각으로 연 전례독서(`/lectionary?office=auto`)가 고르는 탭과 고쳐 쓴 주소를 본다.
  ① 시각표: 자정부터 5시 전의 밤기도(「예식문 전체」), 해 질 때부터의 저녁기도, 위치가 없거나 시간대가 다를 때의 17시
  ② 저녁 전례: 해 질 때부터 성탄 밤과 부활밤을 감사성찬례 탭에서 먼저 연다
브라우저의 시간대는 서울로 두고 시계를 서울 시각으로 고정한다. 위치는 설정을 켠 기기처럼 저장소에 넣는다.
실데이터(data/ 서브모듈)가 필요하다 — 로컬 전용(CLAUDE.md 「테스트」).
"""
import datetime
import json
from zoneinfo import ZoneInfo

import pytest

from .conftest import CLEAR_APP_STORAGE, IPHONE_UA, MOBILE_VIEWPORT

BASE = "http://localhost:8080"
SEOUL_TZ = ZoneInfo("Asia/Seoul")
TABS = "#lect-tabs-slot .lect-tab"
OFFICE_BODY_KEY = "bible-office-body"
PLACE_KEY = "bible-sunset-place"
# 서울. 소수 첫째 자리로 줄인 값이다(ADR-074 §4)
SEOUL_PLACE = {"lat": 37.6, "lon": 127, "zone": "Asia/Seoul"}


@pytest.fixture
def seoul_context(browser):
    """휴대폰 폭, 서울 시간대, 앱 저장소를 비운 맥락."""
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA, timezone_id="Asia/Seoul")
    ctx.add_init_script(CLEAR_APP_STORAGE)
    yield ctx
    ctx.close()


def _at(page, *when):
    """시계를 서울 시각 `when`(연, 월, 일, 시, 분)으로 고정한다."""
    page.clock.set_fixed_time(datetime.datetime(*when, tzinfo=SEOUL_TZ))


def _set_rite(page):
    """설정 「성무일과」를 「예식문 전체」로 둔다. 문서를 열 때마다 적어, 앱 저장소를 지우는 맥락에서도 남는다."""
    page.add_init_script(f"try {{ localStorage.setItem('{OFFICE_BODY_KEY}', 'rite') }} catch (e) {{}}")


def _set_place(page, place=None):
    """설정 「해 질 때 저녁기도」를 켜고 허용한 기기처럼 위치를 저장해 둔다."""
    value = json.dumps(place or SEOUL_PLACE)
    page.add_init_script(f"try {{ localStorage.setItem('{PLACE_KEY}', {json.dumps(value)}) }} catch (e) {{}}")


def _open_by_the_hour(page, address):
    """시각으로 고르는 주소를 열고, 고쳐 쓴 주소가 `address`가 되어 본문이 그려질 때까지 기다린다."""
    page.goto(f"{BASE}/lectionary?office=auto")
    page.wait_for_url(f"{BASE}{address}", timeout=20_000)
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)


def _current_tab(page):
    return page.locator(f"{TABS}[aria-current=page]").inner_text()


# ── ① 시각표 ──

@pytest.mark.parametrize(("hour", "minute", "rite", "address", "current"), [
    pytest.param(0, 30, True, "/lectionary?office=compline", "밤기도", id="0030-rite"),
    pytest.param(4, 59, True, "/lectionary?office=compline", "밤기도", id="0459-rite"),
    pytest.param(5, 0, True, "/lectionary?office=morning&rite=1", "아침기도", id="0500-rite"),
    pytest.param(0, 30, False, "/lectionary?office=morning", "아침기도", id="0030-readings"),
])
def test_자정부터_5시_전까지는_밤기도(seoul_context, hour, minute, rite, address, current):
    """「예식문 전체」이면 자정부터 5시 전까지 밤기도이고 5시부터 아침기도다. 「독서만」에는 밤기도 탭이 없어 아침기도다(ADR-074 §1)."""
    page = seoul_context.new_page()
    if rite:
        _set_rite(page)
    _at(page, 2026, 12, 3, hour, minute)
    _open_by_the_hour(page, address)
    assert _current_tab(page) == current


@pytest.mark.parametrize(("minute", "address", "current"), [
    pytest.param(56, "/lectionary", "감사성찬례", id="1956"),
    pytest.param(57, "/lectionary?office=evening", "저녁기도", id="1957"),
])
def test_위치가_있으면_해_질_때부터_저녁기도(seoul_context, minute, address, current):
    """설정을 켠 기기는 저장한 위치로 그날 해 지는 시각을 계산해 그때부터 저녁기도를 연다. 2026-06-22 서울은 19시 57분이다(ADR-074 §2)."""
    page = seoul_context.new_page()
    _set_place(page)
    _at(page, 2026, 6, 22, 19, minute)
    _open_by_the_hour(page, address)
    assert _current_tab(page) == current


def test_위치가_없으면_17시부터_저녁기도(seoul_context):
    page = seoul_context.new_page()
    _at(page, 2026, 6, 22, 17, 0)
    _open_by_the_hour(page, "/lectionary?office=evening")
    assert _current_tab(page) == "저녁기도"


def test_시간대가_다르면_17시부터_저녁기도(seoul_context):
    """위치를 저장할 때와 시간대 이름이 다르면 저장한 곳의 일몰을 쓰지 않고 17시다. 시차가 같은 일본이어도 그렇다(ADR-074 §2)."""
    page = seoul_context.new_page()
    _set_place(page, {**SEOUL_PLACE, "zone": "Asia/Tokyo"})
    _at(page, 2026, 6, 22, 17, 0)
    _open_by_the_hour(page, "/lectionary?office=evening")
    assert _current_tab(page) == "저녁기도"


# ── ② 저녁 전례 ──

CHRISTMAS_NIGHT = "d1225-성탄-밤"
EASTER_VIGIL = "t-부활밤"


def _obs(page):
    return page.evaluate("() => new URL(location.href).searchParams.get('obs')")


def _wait_obs(page, obs):
    """시각으로 고른 저녁 전례가 주소에 적히고 본문이 그려질 때까지 기다린다."""
    page.wait_for_function("(o) => new URL(location.href).searchParams.get('obs') === o", arg=obs, timeout=20_000)
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)


@pytest.mark.parametrize(("minute", "obs", "title"), [
    pytest.param(17, None, "성탄 1일 전", id="1717"),
    pytest.param(18, CHRISTMAS_NIGHT, "성탄 밤", id="1718"),
])
def test_해_질_때부터_성탄_밤(seoul_context, minute, obs, title):
    """12월 24일에는 해 질 때부터 감사성찬례 탭을 성탄 밤으로 연다. 2026-12-24 서울은 17시 18분이다(ADR-074 §5)."""
    page = seoul_context.new_page()
    _set_place(page)
    _at(page, 2026, 12, 24, 17, minute)
    if obs:
        page.goto(f"{BASE}/lectionary?office=auto")
        _wait_obs(page, obs)
    else:
        _open_by_the_hour(page, "/lectionary")
    assert _obs(page) == obs
    assert _current_tab(page) == "감사성찬례"
    assert title in page.title()


def test_예식문_전체여도_성탄_밤(seoul_context):
    """저녁 전례는 설정 「성무일과」와 상관없이 저녁기도와 밤기도보다 앞선다(ADR-074 §5)."""
    page = seoul_context.new_page()
    _set_rite(page)
    _at(page, 2026, 12, 24, 21, 30)
    page.goto(f"{BASE}/lectionary?office=auto")
    _wait_obs(page, CHRISTMAS_NIGHT)
    assert _current_tab(page) == "감사성찬례"


def test_성탄_다음_날_새벽은_밤기도(seoul_context):
    page = seoul_context.new_page()
    _set_rite(page)
    _at(page, 2026, 12, 25, 0, 30)
    _open_by_the_hour(page, "/lectionary?office=compline")
    assert _current_tab(page) == "밤기도"


def test_해_질_때부터_부활밤(seoul_context):
    """성 토요일에는 해 질 때부터 부활밤이다. 2027-03-27 서울은 18시 49분이다."""
    page = seoul_context.new_page()
    _set_place(page)
    _at(page, 2027, 3, 27, 18, 49)
    page.goto(f"{BASE}/lectionary?office=auto")
    _wait_obs(page, EASTER_VIGIL)
    assert _current_tab(page) == "감사성찬례"
    assert "부활밤" in page.title()


def test_다른_날짜도_해_진_뒤면_저녁_전례(seoul_context):
    """캘린더에서 다른 날짜의 줄을 눌러도 지금 해가 졌는지로 고른다. 위치가 없으면 17시다(ADR-074 §2, §5)."""
    page = seoul_context.new_page()
    _at(page, 2026, 12, 10, 18, 0)
    page.goto(f"{BASE}/lectionary/2026-12-24?office=auto")
    _wait_obs(page, CHRISTMAS_NIGHT)
    assert page.evaluate("() => location.pathname") == "/lectionary/2026-12-24"


def test_저녁_전례_주소를_다시_열면_같은_화면(seoul_context):
    """고른 저녁 전례는 주소에 남아, 다른 탭에 다녀오거나 새로 고침해도 같은 화면이다(ADR-074 §5, ADR-066 §3)."""
    page = seoul_context.new_page()
    _at(page, 2026, 12, 10, 18, 0)
    page.goto(f"{BASE}/lectionary/2026-12-24?office=auto")
    _wait_obs(page, CHRISTMAS_NIGHT)
    page.locator(f"{TABS}[data-focus-key='tab:morning']").click()
    page.wait_for_function("() => new URL(location.href).searchParams.get('office') === 'morning'", timeout=20_000)
    page.go_back()
    _wait_obs(page, CHRISTMAS_NIGHT)
    assert _current_tab(page) == "감사성찬례"
    page.reload()
    _wait_obs(page, CHRISTMAS_NIGHT)
    assert "성탄 밤" in page.title()


def test_교회력을_받지_못하면_실패_화면(browser):
    """해 진 뒤 저녁 전례를 찾으려다 교회력 자료를 받지 못해도 지금과 같은 실패 화면이다. 서비스 워커를 막아야 `page.route`가 요청을 본다."""
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA, timezone_id="Asia/Seoul", service_workers="block")
    ctx.add_init_script(CLEAR_APP_STORAGE)
    try:
        page = ctx.new_page()
        page.route("**/lectionary/sanctoral.json", lambda route: route.abort())
        _at(page, 2026, 12, 24, 18, 0)
        page.goto(f"{BASE}/lectionary?office=auto")
        page.wait_for_selector("#app .empty-state-title", timeout=20_000)
        assert page.locator("#app .state-action > button").inner_text() == "다시 불러오기"
    finally:
        ctx.close()
