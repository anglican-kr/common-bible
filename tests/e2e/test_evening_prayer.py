"""E2E: 해 질 때 저녁기도(ADR-074). 시각으로 연 전례독서(`/lectionary?office=auto`)가 고르는 탭과 고쳐 쓴 주소를 본다.
  ① 시각표: 자정부터 5시 전의 밤기도(「예식문 전체」), 해 질 때부터의 저녁기도, 위치가 없거나 시간대가 다를 때의 17시
  ② 저녁 전례와 성탄 감사성찬례: 해 질 때부터 부활밤을, 12월 25일 0시부터 5시 전까지 성탄 밤을, 7시부터 10시 전까지 성탄 새벽을 감사성찬례
     탭에서 먼저 연다(ADR-074 §5, ADR-083 §2)
  ③ 설정 줄 「해 질 때 저녁기도」: 켜고 끌 때 위치를 받고 지우는 일, 이름 옆의 글, 알림, 받지 못한 까닭마다의 글과 ⓘ 안내의 허용 방법,
     위치를 방문 기록으로 보내지 않는지, 다른 기기에서 끈 것을 받은 뒤 늦게 온 위치를 버리는지(ADR-112 §3)
브라우저의 시간대는 서울로 두고 시계를 서울 시각으로 고정한다. 위치는 설정을 켠 기기처럼 저장소에 넣는다.
실데이터(data/ 서브모듈)가 필요해 로컬에서만 돈다(CLAUDE.md 「테스트」).
"""
import datetime
import json
from zoneinfo import ZoneInfo

import pytest

from .conftest import CLEAR_APP_STORAGE, IPHONE_UA, MOBILE_VIEWPORT, RECORD_ANNOUNCEMENTS, open_settings_view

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
    # 5시 전의 밤기도는 전날(12월 2일)의 밤기도이고 주소에 그 날짜를 적는다(ADR-074 §1, 이슈 #1187)
    pytest.param(0, 30, True, "/lectionary/2026-12-02?office=compline", "밤기도", id="0030-rite"),
    pytest.param(4, 59, True, "/lectionary/2026-12-02?office=compline", "밤기도", id="0459-rite"),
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
    """설정을 켠 기기는 저장한 위치로 그날 해 지는 시각을 계산해 그때부터 저녁기도를 연다. 2026-06-22 서울은 19시 57분이다(ADR-074 §2).
    「독서만」이면 설정 줄은 숨지만 저장한 위치는 그대로 쓴다(ADR-074 §3, 사용자 결정 2026-12-11). 이 시험은 독서만이다."""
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


# ── ② 저녁 전례와 자정 전례 ──

CHRISTMAS_NIGHT = "d1225-성탄-밤"
CHRISTMAS_DAWN = "d1225-성탄-새벽"
EASTER_VIGIL = "t-부활밤"


def _obs(page):
    return page.evaluate("() => new URL(location.href).searchParams.get('obs')")


def _wait_obs(page, obs):
    """시각으로 고른 저녁 전례가 주소에 적히고 본문이 그려질 때까지 기다린다."""
    page.wait_for_function("(o) => new URL(location.href).searchParams.get('obs') === o", arg=obs, timeout=20_000)
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)


@pytest.mark.parametrize(("minute", "address", "current"), [
    pytest.param(17, "/lectionary", "감사성찬례", id="1717"),
    pytest.param(18, "/lectionary?office=evening", "저녁기도", id="1718"),
])
def test_12월_24일_해_진_뒤는_저녁기도(seoul_context, minute, address, current):
    """12월 24일 해 진 뒤는 다른 날처럼 저녁기도다. 성탄 밤은 12월 25일 0시의 감사성찬례다(ADR-083 §2). 2026-12-24 서울은 17시 18분이다."""
    page = seoul_context.new_page()
    _set_place(page)
    _at(page, 2026, 12, 24, 17, minute)
    _open_by_the_hour(page, address)
    assert _obs(page) is None
    assert _current_tab(page) == current


@pytest.mark.parametrize(("when", "rite"), [
    pytest.param((2026, 12, 25, 0, 0), False, id="0000-readings"),
    pytest.param((2026, 12, 25, 0, 30), True, id="0030-rite"),
    pytest.param((2026, 12, 25, 4, 59), True, id="0459-rite"),
])
def test_12월_25일_0시부터_성탄_밤(seoul_context, when, rite):
    """12월 25일 0시부터 5시 전까지는 설정 「성무일과」와 상관없이 감사성찬례 탭을 성탄 밤으로 연다. 날짜를 넣은 주소에 적는다(ADR-083 §2)."""
    page = seoul_context.new_page()
    if rite:
        _set_rite(page)
    _at(page, *when)
    page.goto(f"{BASE}/lectionary?office=auto")
    _wait_obs(page, CHRISTMAS_NIGHT)
    assert _current_tab(page) == "감사성찬례"
    assert page.evaluate("() => location.pathname") == "/lectionary/2026-12-25"
    assert "성탄 밤" in page.title()


@pytest.mark.parametrize(("when", "rite"), [
    pytest.param((2026, 12, 25, 7, 0), False, id="0700-readings"),
    pytest.param((2026, 12, 25, 9, 59), True, id="0959-rite"),
])
def test_12월_25일_7시부터_성탄_새벽(seoul_context, when, rite):
    """12월 25일 7시부터 10시 전까지는 아침기도 대신 감사성찬례 탭을 성탄 새벽으로 연다. 날짜를 넣은 주소에 적는다(ADR-083 §2)."""
    page = seoul_context.new_page()
    if rite:
        _set_rite(page)
    _at(page, *when)
    page.goto(f"{BASE}/lectionary?office=auto")
    _wait_obs(page, CHRISTMAS_DAWN)
    assert _current_tab(page) == "감사성찬례"
    assert page.evaluate("() => location.pathname") == "/lectionary/2026-12-25"
    assert "성탄 새벽" in page.title()


def test_5시_전에_캘린더에서_오늘의_줄을_누르면_그날의_밤기도이고_오늘이_보인다(seoul_context):
    """날짜를 적은 시각의 주소(캘린더 목록의 줄)는 그 날짜를 연다. 「오늘」은 전날의 밤기도를 열므로 이 화면에서는 보인다(ADR-074 §1, ADR-084 §1,
    이슈 #1187의 PM 기본값)."""
    page = seoul_context.new_page()
    _set_rite(page)
    _at(page, 2026, 12, 3, 1, 0)
    page.goto(f"{BASE}/lectionary/2026-12-03?office=auto")
    page.wait_for_url(f"{BASE}/lectionary/2026-12-03?office=compline", timeout=20_000)
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    assert page.locator("#page-title a.lect-today").count() == 1
    page.locator("#page-title a.lect-today").click()
    page.wait_for_url(f"{BASE}/lectionary/2026-12-02?office=compline", timeout=20_000)
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    assert page.locator("#page-title a.lect-today").count() == 0


@pytest.mark.parametrize(("when", "address", "current"), [
    pytest.param((2026, 12, 25, 5, 0), "/lectionary?office=morning&rite=1", "아침기도", id="1225-0500"),
    pytest.param((2026, 12, 25, 6, 59), "/lectionary?office=morning&rite=1", "아침기도", id="1225-0659"),
    # 감사성찬례 탭도 설정 「전례/예식문 보기」를 따른다(ADR-086 §1, 2026-12-16에 한 설정이 되었다)
    pytest.param((2026, 12, 25, 10, 0), "/lectionary?rite=1", "감사성찬례", id="1225-1000"),
    pytest.param((2026, 12, 26, 0, 30), "/lectionary/2026-12-25?office=compline", "밤기도", id="1226-0030"),
    pytest.param((2026, 12, 26, 7, 0), "/lectionary?office=morning&rite=1", "아침기도", id="1226-0700"),
])
def test_성탄_감사성찬례_밖의_시간은_시각표대로(seoul_context, when, address, current):
    """12월 25일 5시부터 7시 전은 아침기도이고 10시부터는 그날의 감사성찬례(성탄 낮)다. 다른 날은 시각표대로다(ADR-083 §2, ADR-074 §1)."""
    page = seoul_context.new_page()
    _set_rite(page)
    _at(page, *when)
    _open_by_the_hour(page, address)
    assert _current_tab(page) == current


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
    page.goto(f"{BASE}/lectionary/2027-03-27?office=auto")
    _wait_obs(page, EASTER_VIGIL)
    assert page.evaluate("() => location.pathname") == "/lectionary/2027-03-27"


def test_다른_날짜도_0시대면_성탄_밤(seoul_context):
    """캘린더에서 12월 25일 줄을 누르면 다른 날이어도 지금 0시부터 5시 전인지로 성탄 밤을 고른다(ADR-083 §2, ADR-066 §1)."""
    page = seoul_context.new_page()
    _at(page, 2026, 12, 10, 0, 30)
    page.goto(f"{BASE}/lectionary/2026-12-25?office=auto")
    _wait_obs(page, CHRISTMAS_NIGHT)
    assert page.evaluate("() => location.pathname") == "/lectionary/2026-12-25"


def test_시각이_지나_새로_고침해도_고른_전례(seoul_context):
    """오늘의 주소에 시각으로 고른 전례를 적으면 날짜도 함께 적는다. 날짜 없는 주소는 늘 기기의 오늘로 읽혀, 부활밤 예식 중 자정을 넘겨
    새로 고침하면 다음 날이 되어 그 전례를 찾지 못했다(코드 리뷰 2026-12-11). 성탄 밤도 5시를 넘겨 새로 고치면 주소대로 성탄 밤이다(ADR-083 §2)."""
    page = seoul_context.new_page()
    _at(page, 2027, 3, 27, 23, 30)
    page.goto(f"{BASE}/lectionary?office=auto")
    _wait_obs(page, EASTER_VIGIL)
    assert page.evaluate("() => location.pathname") == "/lectionary/2027-03-27"
    _at(page, 2027, 3, 28, 0, 20)
    page.reload()
    _wait_obs(page, EASTER_VIGIL)
    assert "부활밤" in page.title()

    _at(page, 2026, 12, 25, 4, 50)
    page.goto(f"{BASE}/lectionary?office=auto")
    _wait_obs(page, CHRISTMAS_NIGHT)
    _at(page, 2026, 12, 25, 5, 10)
    page.reload()
    _wait_obs(page, CHRISTMAS_NIGHT)
    assert "성탄 밤" in page.title()


def test_해_진_뒤에도_독서_자료를_교회력과_함께_받기_시작한다(seoul_context):
    """저녁 전례를 찾으려고 교회력 자료를 기다리는 동안에도 독서 자료는 함께 받기 시작한다. 차례로 받으면 해 진 뒤 처음 여는 화면이
    한 번 더 기다린다(코드 리뷰 2026-12-11)."""
    page = seoul_context.new_page()
    page.add_init_script(r"""
      window.__asked = {};
      const original = window.fetch;
      window.fetch = async (input, init) => {
        const url = String(input instanceof Request ? input.url : input);
        const name = (url.match(/lectionary\/([a-z-]+)\.json/) || [])[1];
        if (name && !(name in window.__asked)) window.__asked[name] = performance.now();
        if (name === "sanctoral") await new Promise((r) => setTimeout(r, 1500));
        return original(input, init);
      };""")
    _at(page, 2026, 12, 10, 18, 0)
    _open_by_the_hour(page, "/lectionary?office=evening")
    asked = page.evaluate("() => window.__asked")
    assert "eucharist-readings" in asked and "sanctoral" in asked, asked
    assert asked["eucharist-readings"] - asked["sanctoral"] < 1000, asked


def test_저녁_전례_주소를_다시_열면_같은_화면(seoul_context):
    """고른 저녁 전례는 주소에 남아, 다른 탭에 다녀오거나 새로 고침해도 같은 화면이다(ADR-074 §5, ADR-066 §3)."""
    page = seoul_context.new_page()
    _at(page, 2026, 12, 10, 18, 0)
    page.goto(f"{BASE}/lectionary/2027-03-27?office=auto")
    _wait_obs(page, EASTER_VIGIL)
    page.locator(f"{TABS}[data-focus-key='tab:morning']").click()
    page.wait_for_function("() => new URL(location.href).searchParams.get('office') === 'morning'", timeout=20_000)
    page.go_back()
    _wait_obs(page, EASTER_VIGIL)
    assert _current_tab(page) == "감사성찬례"
    page.reload()
    _wait_obs(page, EASTER_VIGIL)
    assert "부활밤" in page.title()


def test_교회력을_받지_못하면_실패_화면(browser):
    """해 진 뒤 저녁 전례를 찾으려다 교회력 자료를 받지 못해도 지금과 같은 실패 화면이다. 서비스 워커를 막아야 `page.route`가 요청을 본다.
    0시부터 5시 전의 자정 전례(성탄 밤)를 찾을 때도 같다."""
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA, timezone_id="Asia/Seoul", service_workers="block")
    ctx.add_init_script(CLEAR_APP_STORAGE)
    try:
        page = ctx.new_page()
        page.route("**/lectionary/sanctoral.json", lambda route: route.abort())
        for when in [(2027, 3, 27, 19, 0), (2026, 12, 25, 0, 30)]:
            _at(page, *when)
            page.goto(f"{BASE}/lectionary?office=auto")
            page.wait_for_selector("#app .empty-state-title", timeout=20_000)
            assert page.locator("#app .state-action > button").inner_text() == "다시 불러오기", when
    finally:
        ctx.close()


# ── ③ 설정 줄 ──

SWITCH = ".settings-view input[data-setting='sunset']"
CAPTION = ".settings-view .sunset-caption"
# 서울시청. 저장할 때 소수 첫째 자리로 줄인다(ADR-074 §4)
SEOUL_CITY_HALL = {"latitude": 37.5665, "longitude": 126.978}


def _place_context(browser, allow=True, viewport=MOBILE_VIEWPORT, **options):
    """서울 시간대의 휴대폰 맥락. `allow`면 위치 권한을 허용하고 서울시청에 둔다. 아니면 권한 창에 답하지 않는다(거절).
    `options`는 `new_context`에 넘긴다(다른 기기의 UA와 터치)."""
    options.setdefault("user_agent", IPHONE_UA)
    ctx = browser.new_context(viewport=viewport, timezone_id="Asia/Seoul", **options)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    if allow:
        ctx.grant_permissions(["geolocation"], origin=BASE)
        ctx.set_geolocation(SEOUL_CITY_HALL)
    return ctx


def _open_settings(page):
    """설정 화면을 열고 「전례/예식문 보기」를 켠다. 이 줄은 켰을 때만 보인다(ADR-074 §3, 사용자 결정 2026-12-11. 「성무일과」 줄은 2026-12-16에
    이 스위치가 되었다, ADR-086 §1)."""
    _at(page, 2026, 12, 10, 12, 0)
    page.goto(f"{BASE}/settings")
    page.wait_for_selector(SWITCH, state="attached", timeout=20_000)
    assert page.locator(".settings-view .sunset-row").is_hidden()
    page.locator(".settings-view").get_by_role("switch", name="전례/예식문 보기").click()
    page.locator(".settings-view .sunset-row").wait_for(state="visible")
    page.evaluate(RECORD_ANNOUNCEMENTS)


def _choose_readings_only(page):
    switch = page.locator(".settings-view").get_by_role("switch", name="전례/예식문 보기")
    if switch.is_checked():
        switch.click()


def _toggle(page):
    page.locator(".settings-view .sunset-row .switch").click()


def _stored(page):
    return page.evaluate(f"() => localStorage.getItem('{PLACE_KEY}')")


def _caption(page):
    return page.locator(CAPTION).inner_text()


def _said(page, text):
    page.wait_for_function("(t) => (window.__said || []).includes(t)", arg=text, timeout=20_000)


def test_설정_줄은_요일과_절기에_맞춘_송가_아래에_끈_채로_있다(browser):
    """전례독서 섹션의 「요일과 절기에 맞춘 송가」 아래, 「소속교회」 위의 스위치 줄이다. 처음에는 꺼져 있고 이름 옆의 글은 「오후 5시부터」다
    (ADR-074 §3, #1048). 가장 좁은 폭(320px)에서 가장 긴 글로도 줄이 넘치지 않는다."""
    ctx = _place_context(browser, viewport={"width": 320, "height": 700})
    try:
        page = ctx.new_page()
        _open_settings(page)
        lectionary = page.locator(".settings-view .settings-section", has=page.locator("h2", has_text="전례독서"))
        labels = lectionary.locator(".settings-label").all_inner_texts()
        i = labels.index("요일과 절기에 맞춘 송가")
        assert labels[i + 1].startswith("해 질 때 저녁기도"), labels
        assert labels[i + 2].startswith("소속교회"), labels
        assert page.locator(SWITCH).is_checked() is False
        assert _caption(page) == "오후 5시부터"
        assert page.get_by_role("switch", name="해 질 때 저녁기도").count() == 1
        page.evaluate("() => { document.querySelector('.sunset-caption').textContent = '오후 5시부터. 해 지는 시각을 쓸 수 없는 날입니다'; }")
        assert page.locator(".settings-view .sunset-row").evaluate("(r) => r.scrollWidth <= r.clientWidth")
        assert page.evaluate("() => document.documentElement.scrollWidth <= innerWidth")
    finally:
        ctx.close()


@pytest.mark.parametrize("width", [320, 402])
def test_시각은_이름_옆에_있고_스위치는_이름_줄에_있다(browser, width):
    """시각은 이름과 ⓘ 옆 같은 줄이다(사용자 결정 2026-12-23, #1048). 폭 402px에서는 켠 때의 「오후 5시 14분부터」도 한 줄에 들어간다.
    스위치가 63px로 넓어져(#1070) 폭 390px에서는 시각이 이름 아래로 내려간다.
    폭 320px에서는 이름 아래로 넘어가고, 긴 까닭 글로 칸이 높아져도 스위치는 이름 줄의 가운데에 있다."""
    ctx = _place_context(browser, viewport={"width": width, "height": 700})
    try:
        page = ctx.new_page()
        _open_settings(page)
        page.evaluate("() => { document.querySelector('.settings-view .sunset-caption').textContent = '오후 5시 14분부터'; }")
        geometry = """() => { const row = document.querySelector('.settings-view .sunset-row');
            const label = row.querySelector('label').getBoundingClientRect(), cap = row.querySelector('.sunset-caption').getBoundingClientRect();
            const sw = row.querySelector('.switch').getBoundingClientRect();
            return { beside: cap.top < label.bottom - 2 && cap.left > label.right, mid: (sw.top + sw.bottom) / 2 - (label.top + label.bottom) / 2 }; }"""
        facts = page.evaluate(geometry)
        assert facts["beside"] is (width == 402), facts
        assert abs(facts["mid"]) <= 2, facts
        page.evaluate("() => { document.querySelector('.settings-view .sunset-caption').textContent = '오후 5시부터. 해 지는 시각을 쓸 수 없는 날입니다'; }")
        facts = page.evaluate(geometry)
        assert abs(facts["mid"]) <= 2, facts
    finally:
        ctx.close()


# 스위치가 있는 줄마다 스위치의 세로 가운데와 이름(글자)의 세로 가운데의 차이, 줄의 높이
_SWITCH_ROWS = """() => [...document.querySelectorAll('.settings-view .settings-row')].filter((r) => r.querySelector('.switch') && r.getClientRects().length)
  .map((r) => { const sw = r.querySelector('.switch').getBoundingClientRect();
    const name = r.querySelector('.settings-label label') || r.querySelector('.settings-label');
    const range = document.createRange(); range.selectNodeContents(name); const t = range.getClientRects()[0];
    return { name: name.textContent.trim(), sunset: r.matches('.sunset-row'), offline: r.matches('.offline-row'),
             caption: r.querySelector('.settings-toggle-caption')?.textContent ?? '', h: r.getBoundingClientRect().height,
             off: (sw.top + sw.bottom) / 2 - (t.top + t.bottom) / 2 }; })"""


@pytest.mark.parametrize(("width", "font", "on"), [
    (402, 16, True), (402, 16, False), (402, 24, True), (402, 24, False),
    (320, 16, True), (320, 16, False), (320, 24, True), (320, 24, False),
], ids=lambda v: str(v))
def test_저녁기도_줄의_스위치는_다른_줄처럼_이름과_세로_가운데가_맞다(browser, width, font, on):
    """「해 질 때 저녁기도」와 「오프라인 저장」 줄(이름 아래에 글이 올 수 있는 줄. 저녁기도의 시각은 이름 칸 안에서 넘어가고, 오프라인 저장의 글은 늘 이름 아래의 따로 된 칸이다, #1294)의 스위치는 다른 스위치 줄과 같이 이름의
    세로 가운데에 있다. 시각이 이름 아래로 내려가도 스위치는 이름 줄에 있다. 한 줄일 때 줄의 높이는 다른 줄과 같다(2026-12-24 아이폰 보고, #1105)."""
    ctx = _place_context(browser, viewport={"width": width, "height": 900})
    try:
        page = ctx.new_page()
        page.add_init_script(f"try {{ localStorage.setItem('bible-font-size', '{font}') }} catch (e) {{}}")
        if on:
            _set_place(page)
        _open_settings(page)
        assert page.locator(SWITCH).is_checked() is on
        rows = page.evaluate(_SWITCH_ROWS)
        sunset = next(r for r in rows if r["sunset"])
        offline = next(r for r in rows if r["offline"])
        plain = [r for r in rows if not r["sunset"] and not r["offline"]]
        reference = sorted(r["off"] for r in plain)[len(plain) // 2]
        for row in (sunset, offline):
            assert abs(row["off"] - reference) <= 0.6, (row, reference)
        # 시각이 이름 옆 한 줄이면 줄의 높이도 같은 글자 크기의 다른 한 줄짜리 줄과 같다
        single = [r["h"] for r in plain if r["h"] <= min(p["h"] for p in plain) + 1]
        if sunset["h"] <= max(single) + 1:
            assert abs(sunset["h"] - min(single)) <= 1, (sunset, single)
    finally:
        ctx.close()


def test_켜면_그날_해_지는_시각을_보인다(browser):
    ctx = _place_context(browser)
    try:
        page = ctx.new_page()
        _open_settings(page)
        _toggle(page)
        page.wait_for_function(f"() => document.querySelector(\"{CAPTION}\").textContent === '오후 5시 14분부터'", timeout=20_000)
        assert page.locator(SWITCH).is_checked() is True
        assert json.loads(_stored(page)) == {"lat": 37.6, "lon": 127, "zone": "Asia/Seoul"}
        _said(page, "해 질 때 저녁기도 켜기")
    finally:
        ctx.close()


# 받지 못한 까닭마다의 알림 창(ADR-074 §3, 사용자 결정 2026-12-24, #1105). 확인 창의 「하나뿐인 알림」이다(ADR-095 §1)
NOTICE = "#bm-confirm-modal"
UNTIL = "그때까지 저녁기도는 오후 5시부터 엽니다."
DENIED = ("위치가 허용되지 않았습니다",
          "기기의 설정에서 위치 서비스가 켜져 있는지, Safari(또는 쓰는 브라우저)와 이 사이트에 위치 접근이 허용되어 있는지 확인한 뒤 다시 켜 주세요. " + UNTIL)
DENIED_ANDROID = ("위치가 허용되지 않았습니다",
                  "기기의 설정에서 위치가 켜져 있는지, 브라우저의 사이트 설정에서 이 사이트의 위치가 허용되어 있는지 확인한 뒤 다시 켜 주세요. " + UNTIL)
DENIED_PC = ("위치가 허용되지 않았습니다",
             "브라우저의 사이트 설정에서 이 사이트의 위치를 허용하고 컴퓨터의 위치 서비스가 켜져 있는지 확인한 뒤 다시 켜 주세요. " + UNTIL)
UNAVAILABLE = ("위치를 확인하지 못했습니다", "잠시 뒤 다시 켜 주세요. " + UNTIL)
UNSUPPORTED = ("위치를 받을 수 없습니다", "이 기기에서는 위치를 받을 수 없어 저녁기도를 오후 5시부터 엽니다.")


def _fail_with(code, delay=100):
    """위치를 받는 함수가 브라우저의 오류(`GeolocationPositionError`의 번호)로 끝나게 바꿔 끼운다."""
    return f"""navigator.geolocation.getCurrentPosition = (ok, fail) => {{
      setTimeout(() => fail({{ code: {code}, PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3, message: '' }}), {delay});
    }};"""


def _assert_notice(page, notice):
    """스위치는 끈 채이고 이름 옆의 글은 꺼진 때의 글로 돌아간다. 까닭은 알림 창(「확인」 하나, 포커스가 「확인」)이 알린다(ADR-074 §3)."""
    title, message = notice
    page.locator(NOTICE).wait_for(state="visible", timeout=20_000)
    assert page.locator("#bm-confirm-title").inner_text() == title
    assert page.locator("#bm-confirm-body").inner_text() == message
    assert page.locator(NOTICE).get_attribute("role") == "alertdialog"
    buttons = page.locator(f"{NOTICE} button:visible")
    assert buttons.all_inner_texts() == ["확인"]
    page.wait_for_function("() => document.activeElement?.id === 'bm-confirm-ok'")
    assert page.locator(SWITCH).is_checked() is False
    assert _caption(page) == "오후 5시부터"
    assert _stored(page) is None


def _close_notice(page):
    """「확인」을 누르면 창이 닫히고 포커스가 그 스위치로 돌아온다."""
    page.locator("#bm-confirm-ok").click()
    page.locator(NOTICE).wait_for(state="hidden")
    page.wait_for_function(f"() => document.activeElement === document.querySelector(\"{SWITCH}\")")


def test_허용하지_않으면_꺼진_채로_기기의_설정을_알린다(browser):
    """권한 창에서 허용하지 않거나 기기가 묻지 않고 거부하면, 알림 창이 기기의 설정에서 위치를 허용하는 방법을 알린다(#1105)."""
    ctx = _place_context(browser, allow=False)
    try:
        page = ctx.new_page()
        _open_settings(page)
        _toggle(page)
        _assert_notice(page, DENIED)
        _close_notice(page)
        assert _caption(page) == "오후 5시부터"
    finally:
        ctx.close()


@pytest.mark.parametrize("code", [2, 3], ids=["unavailable", "timeout"])
def test_위치를_확인하지_못하면_다시_켜_달라고_알리고_다시_실패하면_다시_알린다(browser, code):
    """위치를 알 수 없거나(`POSITION_UNAVAILABLE`) 15초 안에 받지 못하면(`TIMEOUT`) 잠시 뒤 다시 켜 달라고 알린다. 다시 켜서 또
    받지 못하면 창이 다시 뜬다. 받는 동안은 「위치를 확인하는 중…」이다(#1105)."""
    ctx = _place_context(browser)
    try:
        page = ctx.new_page()
        page.add_init_script(_fail_with(code, delay=400))
        _open_settings(page)
        for _ in range(2):
            _toggle(page)
            assert _caption(page) == "위치를 확인하는 중…"
            _assert_notice(page, UNAVAILABLE)
            _close_notice(page)
    finally:
        ctx.close()


def test_위치_기능이_없는_기기는_받을_수_없다고_알린다(browser):
    ctx = _place_context(browser)
    try:
        page = ctx.new_page()
        page.add_init_script("Object.defineProperty(Navigator.prototype, 'geolocation', { get: () => undefined, configurable: true });")
        _open_settings(page)
        _toggle(page)
        _assert_notice(page, UNSUPPORTED)
    finally:
        ctx.close()


def test_거부한_뒤에_허용하고_다시_켜면_켜진다(browser):
    """거부해 꺼진 뒤 기기에서 위치를 허용하고 다시 켜면 위치를 받아 켜진다. 끄고 다시 켜도 된다(2026-12-24 보고, #1088)."""
    ctx = _place_context(browser, allow=False)
    try:
        page = ctx.new_page()
        _open_settings(page)
        _toggle(page)
        _assert_notice(page, DENIED)
        _close_notice(page)
        ctx.grant_permissions(["geolocation"], origin=BASE)
        ctx.set_geolocation(SEOUL_CITY_HALL)
        for _ in range(2):
            _toggle(page)
            page.wait_for_function(f"() => document.querySelector(\"{CAPTION}\").textContent === '오후 5시 14분부터'", timeout=20_000)
            assert page.locator(SWITCH).is_checked() is True
            assert json.loads(_stored(page)) == {"lat": 37.6, "lon": 127, "zone": "Asia/Seoul"}
            assert page.locator(NOTICE).is_hidden()
            _toggle(page)
            assert page.locator(SWITCH).is_checked() is False
            assert _stored(page) is None
    finally:
        ctx.close()


ANDROID_UA = ("Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) "
              "Chrome/131.0.0.0 Mobile Safari/537.36")


@pytest.mark.parametrize(("options", "notice"), [
    pytest.param({"has_touch": True, "is_mobile": True}, DENIED, id="ios"),
    pytest.param({"user_agent": ANDROID_UA, "has_touch": True, "is_mobile": True}, DENIED_ANDROID, id="android"),
    pytest.param({"user_agent": ANDROID_UA.replace("Linux; Android 14; Pixel 8", "Windows NT 10.0; Win64; x64").replace(" Mobile", "")},
                 DENIED_PC, id="desktop"),
])
def test_거부의_글은_허용하는_방법을_운영체제에_맞게_알린다(browser, options, notice):
    """거부의 알림은 허용하는 곳을 앱이 판별한 운영체제에 맞게 알린다(아이폰은 기기의 설정, Android와 PC는 브라우저의 사이트 설정).
    ⓘ 안내에는 허용하는 방법을 두지 않는다(#1105가 #1088의 둘째 문단을 뺐다)."""
    ctx = _place_context(browser, allow=False, **options)
    try:
        page = ctx.new_page()
        _open_settings(page)
        _toggle(page)
        _assert_notice(page, notice)
        _close_notice(page)
        page.get_by_role("button", name="해 질 때 저녁기도 안내").click()
        paragraphs = page.locator(".settings-view .sunset-row + .settings-drive-info-row .settings-drive-info-desc").all_inner_texts()
        assert len(paragraphs) == 1 and paragraphs[0].startswith("켜면 이 기기의 위치로"), paragraphs
    finally:
        ctx.close()


@pytest.mark.parametrize("font", [16, 24])
def test_알림_창은_가장_좁은_폭과_큰_글자에서도_화면_안에_있다(browser, font):
    """폭 320px, 높이 568px에서 가장 긴 알림(거부)이 화면 안에 있고, 글이 넘치면 창 안에서 스크롤해 「확인」까지 닿는다(#1105)."""
    ctx = _place_context(browser, allow=False, viewport={"width": 320, "height": 568})
    try:
        page = ctx.new_page()
        page.add_init_script(f"try {{ localStorage.setItem('bible-font-size', '{font}') }} catch (e) {{}}")
        _open_settings(page)
        _toggle(page)
        _assert_notice(page, DENIED)
        facts = page.evaluate(f"""() => {{ const m = document.querySelector('{NOTICE}').getBoundingClientRect();
            const s = getComputedStyle(document.querySelector('{NOTICE}'));
            return {{ inside: m.top >= 0 && m.left >= 0 && m.bottom <= innerHeight && m.right <= innerWidth,
                     scrolls: document.querySelector('{NOTICE}').scrollHeight <= document.querySelector('{NOTICE}').clientHeight
                              || ['auto', 'scroll'].includes(s.overflowY) }}; }}""")
        assert facts["inside"] and facts["scrolls"], facts
        page.locator("#bm-confirm-ok").scroll_into_view_if_needed()
        _close_notice(page)
    finally:
        ctx.close()


def test_큰_화면의_설정_팝오버에서도_알림_창이_뜬다(browser):
    """큰 화면의 설정 팝오버(프로필 단추 아래, ADR-092 §3) 위에도 같은 알림 창이 뜨고, 닫으면 팝오버의 스위치로 돌아온다(#1105, #1131)."""
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, timezone_id="Asia/Seoul")
    ctx.add_init_script(CLEAR_APP_STORAGE)
    try:
        page = ctx.new_page()
        page.add_init_script(_fail_with(3))
        _at(page, 2026, 12, 10, 12, 0)
        page.goto(f"{BASE}/")
        page.wait_for_selector("#settings-anchor .profile-btn")
        page.locator("#settings-anchor .profile-btn").click()
        page.locator("#profile-menu .profile-menu-item[href='/settings']").click()
        panel = page.locator(".settings-popover:not(.profile-edit-popover)")
        panel.wait_for(state="visible")
        panel.get_by_role("switch", name="전례/예식문 보기").click()
        switch = panel.locator("input[data-setting='sunset']")
        panel.locator(".sunset-row").wait_for(state="visible")
        panel.locator(".sunset-row .switch").click()
        page.locator(NOTICE).wait_for(state="visible", timeout=20_000)
        assert page.locator("#bm-confirm-title").inner_text() == UNAVAILABLE[0]
        assert panel.is_visible()
        page.locator("#bm-confirm-ok").click()
        page.locator(NOTICE).wait_for(state="hidden")
        assert switch.evaluate("(e) => e === document.activeElement")
        assert switch.is_checked() is False
        # Esc 한 번은 알림 창만 닫는다. 설정 팝오버는 열린 채이고 포커스는 스위치로 돌아온다
        panel.locator(".sunset-row .switch").click()
        page.locator(NOTICE).wait_for(state="visible", timeout=20_000)
        page.keyboard.press("Escape")
        page.locator(NOTICE).wait_for(state="hidden")
        page.wait_for_timeout(300)
        assert panel.is_visible()
        assert switch.evaluate("(e) => e === document.activeElement")
    finally:
        ctx.close()


def test_끄면_위치를_지운다(browser):
    ctx = _place_context(browser)
    try:
        page = ctx.new_page()
        _open_settings(page)
        _toggle(page)
        page.wait_for_function(f"() => localStorage.getItem('{PLACE_KEY}') !== null", timeout=20_000)
        _toggle(page)
        assert page.locator(SWITCH).is_checked() is False
        assert _stored(page) is None
        assert _caption(page) == "오후 5시부터"
        _said(page, "해 질 때 저녁기도 끄기")
    finally:
        ctx.close()


def test_위치를_받는_동안_끄면_저장하지_않는다(browser):
    """위치가 늦게 와도, 그사이 사용자가 껐으면 저장하지 않는다."""
    ctx = _place_context(browser)
    try:
        page = ctx.new_page()
        page.add_init_script("""
          navigator.geolocation.getCurrentPosition = (ok) => {
            setTimeout(() => ok({ coords: { latitude: 37.5665, longitude: 126.978 } }), 1000);
          };""")
        _open_settings(page)
        _toggle(page)
        assert _caption(page) == "위치를 확인하는 중…"
        _toggle(page)
        page.wait_for_timeout(2000)
        assert _stored(page) is None
        assert page.locator(SWITCH).is_checked() is False
        assert _caption(page) == "오후 5시부터"
    finally:
        ctx.close()


def test_위치를_받는_동안_설정_화면을_다시_열어도_맞게_보인다(browser):
    """위치를 받는 동안 설정 화면을 떠났다 돌아오면 새로 그린 줄은 꺼짐으로 시작한다. 늦게 온 위치를 저장하면 그 줄도 켬으로 바뀌어야
    한다. 화면은 꺼짐인데 위치는 저장된 채로 남으면 안 된다(코드 리뷰 2026-12-11)."""
    ctx = _place_context(browser)
    try:
        page = ctx.new_page()
        page.add_init_script("""
          navigator.geolocation.getCurrentPosition = (ok) => {
            setTimeout(() => ok({ coords: { latitude: 37.5665, longitude: 126.978 } }), 1500);
          };""")
        _open_settings(page)
        _toggle(page)
        page.locator("#tab-bar [data-tab='home']").click()
        page.wait_for_function("() => location.pathname === '/'")
        open_settings_view(page)   # 설정은 홈의 프로필 메뉴로 연다(ADR-092 §3)
        page.wait_for_selector(SWITCH, state="attached")
        page.wait_for_function(f"() => localStorage.getItem('{PLACE_KEY}') !== null", timeout=5_000)
        page.wait_for_timeout(200)
        assert page.locator(SWITCH).is_checked() is True
        assert _caption(page) == "오후 5시 14분부터"
    finally:
        ctx.close()


def test_위치를_받는_동안_설정_화면을_다시_열면_새_줄에서_알린다(browser):
    """받는 동안 설정 화면을 떠났다 돌아온 뒤 받지 못하면, 지금 보이는 줄에서 알림 창이 뜨고 닫으면 그 줄의 스위치로 돌아온다(#1105)."""
    ctx = _place_context(browser)
    try:
        page = ctx.new_page()
        page.add_init_script("""
          navigator.geolocation.getCurrentPosition = (ok, fail) => { window.__failGeo = () => fail({ code: 3, message: '' }); };""")
        _open_settings(page)
        _toggle(page)
        page.locator("#tab-bar [data-tab='home']").click()
        page.wait_for_function("() => location.pathname === '/'")
        open_settings_view(page)
        page.wait_for_selector(SWITCH, state="attached")
        page.evaluate("() => window.__failGeo()")
        _assert_notice(page, UNAVAILABLE)
        _close_notice(page)
    finally:
        ctx.close()


def test_알림_창이_열린_동안_줄을_다시_그려도_닫으면_새_스위치로_돌아온다(browser):
    """알림 창이 열린 동안 설정을 다시 그리면(동기화가 바꾼 설정) 창을 연 스위치는 문서에서 빠진다. 닫으면 지금 보이는 줄의 스위치로
    포커스가 간다(#1105 리뷰)."""
    ctx = _place_context(browser)
    try:
        page = ctx.new_page()
        page.add_init_script(_fail_with(3))
        _open_settings(page)
        _toggle(page)
        _assert_notice(page, UNAVAILABLE)
        old = page.locator(SWITCH).evaluate_handle("(e) => e")
        page.evaluate("() => window.rebuildDriveSyncSection()")
        page.wait_for_function("(e) => !e.isConnected", arg=old, timeout=5_000)
        page.locator("#bm-confirm-ok").click()
        page.locator(NOTICE).wait_for(state="hidden")
        page.wait_for_function(f"() => document.activeElement === document.querySelector(\"{SWITCH}\")")
    finally:
        ctx.close()


def test_설정_화면을_떠난_뒤에_받지_못하면_창을_띄우지_않는다(browser):
    """위치를 받는 데 15초까지 걸린다. 그사이 설정 화면을 떠났으면 창을 띄우지 않고 제목만 알린다. 돌아오면 스위치가 꺼져 있고
    이름 옆은 「오후 5시부터」다(ADR-074 §3, #1105)."""
    ctx = _place_context(browser)
    try:
        page = ctx.new_page()
        page.add_init_script("""
          navigator.geolocation.getCurrentPosition = (ok, fail) => { window.__failGeo = () => fail({ code: 3, message: '' }); };""")
        _open_settings(page)
        _toggle(page)
        page.locator("#tab-bar [data-tab='home']").click()
        page.wait_for_function("() => location.pathname === '/'")
        page.evaluate("() => window.__failGeo()")
        _said(page, UNAVAILABLE[0])
        page.wait_for_timeout(300)
        assert page.locator(NOTICE).is_hidden()
        open_settings_view(page)
        page.wait_for_selector(SWITCH, state="attached")
        assert page.locator(SWITCH).is_checked() is False
        assert _caption(page) == "오후 5시부터"
        assert page.locator(NOTICE).is_hidden()
    finally:
        ctx.close()


def test_큰_화면에서_설정_패널을_닫은_뒤에_받지_못하면_창을_띄우지_않는다(browser):
    """큰 화면의 설정 팝오버는 닫아도 문서에 남는다. 닫은 뒤에 받지 못하면 그 줄이 화면에 없으므로 창을 띄우지 않는다(#1105)."""
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, timezone_id="Asia/Seoul")
    ctx.add_init_script(CLEAR_APP_STORAGE)
    try:
        page = ctx.new_page()
        page.add_init_script("""
          navigator.geolocation.getCurrentPosition = (ok, fail) => { window.__failGeo = () => fail({ code: 3, message: '' }); };""")
        _at(page, 2026, 12, 10, 12, 0)
        page.goto(f"{BASE}/")
        page.wait_for_selector("#settings-anchor .profile-btn")
        page.evaluate(RECORD_ANNOUNCEMENTS)
        page.locator("#settings-anchor .profile-btn").click()
        page.locator("#profile-menu .profile-menu-item[href='/settings']").click()
        panel = page.locator(".settings-popover:not(.profile-edit-popover)")
        panel.wait_for(state="visible")
        panel.get_by_role("switch", name="전례/예식문 보기").click()
        panel.locator(".sunset-row").wait_for(state="visible")
        panel.locator(".sunset-row .switch").click()
        page.keyboard.press("Escape")
        panel.wait_for(state="hidden")
        assert page.locator(".settings-popover .sunset-row").count() == 1
        page.evaluate("() => window.__failGeo()")
        _said(page, UNAVAILABLE[0])
        page.wait_for_timeout(300)
        assert page.locator(NOTICE).is_hidden()
    finally:
        ctx.close()


def test_다른_창이_열려_있으면_덮어쓰지_않는다(browser):
    """받는 동안 같은 확인 창을 쓰는 다른 창(캐시 초기화 확인)을 열었으면, 그 창의 글을 바꾸지 않고 제목만 알린다(#1105)."""
    ctx = _place_context(browser)
    try:
        page = ctx.new_page()
        page.add_init_script("""
          navigator.geolocation.getCurrentPosition = (ok, fail) => { window.__failGeo = () => fail({ code: 3, message: '' }); };""")
        _open_settings(page)
        _toggle(page)
        page.locator(".settings-view").get_by_role("button", name="캐시 초기화").click()
        page.locator(NOTICE).wait_for(state="visible")
        title = page.locator("#bm-confirm-title").inner_text()
        page.evaluate("() => window.__failGeo()")
        _said(page, UNAVAILABLE[0])
        assert page.locator("#bm-confirm-title").inner_text() == title
        assert page.locator("#bm-confirm-cancel").is_visible()
        assert page.locator(SWITCH).is_checked() is False
    finally:
        ctx.close()


# ── 위치 다시 확인 (ADR-074 §3, 사용자 결정 2026-12-24, #1118) ──

REFRESH = "위치 다시 확인"
# 부산시청. 저장할 때 소수 첫째 자리로 줄인다. 2026-12-10 일몰은 서울(17시 14분)보다 늦다
BUSAN_CITY_HALL = {"latitude": 35.1798, "longitude": 129.0750}
KEPT = "앞서 확인한 위치를 그대로 씁니다."


def _refresh_btn(page):
    """시각 뒤의 「위치 다시 확인」 아이콘 단추. 이름은 `aria-label`이다."""
    return page.locator(".settings-view .sunset-row").get_by_role("button", name=REFRESH)


def _refresh_state(page):
    return page.locator(".settings-view .sunset-refresh").get_attribute("data-state")


@pytest.mark.parametrize("width", [320, 402])
def test_위치_다시_확인은_켜_둔_동안_시각_뒤의_아이콘이다(browser, width):
    """「위치 다시 확인」은 켜 둔 동안 시각 뒤에 있는 아이콘 단추다(이름은 `aria-label`). 꺼져 있으면 없고, ⓘ 안내 안에는 없다. 시각과 한
    줄에 있고, 누르는 영역은 줄 안에 있으며 줄의 높이를 바꾸지 않는다(#1118. ⓘ 안내 안에 두면 한 번 더 눌러야 하고 있는 줄 모른다, 사용자 결정)."""
    ctx = _place_context(browser, viewport={"width": width, "height": 900})
    try:
        page = ctx.new_page()
        _open_settings(page)
        assert page.locator(".settings-view .sunset-refresh").is_hidden()
        _toggle(page)
        page.wait_for_function(f"() => document.querySelector(\"{CAPTION}\").textContent === '오후 5시 14분부터'", timeout=20_000)
        assert _refresh_btn(page).is_visible()
        facts = page.evaluate("""() => { const r = document.querySelector('.settings-view .sunset-row'), b = r.querySelector('.sunset-refresh');
            const c = r.querySelector('.sunset-caption').getBoundingClientRect(), bb = b.getBoundingClientRect(), rb = r.getBoundingClientRect();
            const hh = parseFloat(getComputedStyle(b, '::after').height), cy = (bb.top + bb.bottom) / 2;
            return { sameLine: Math.abs(cy - (c.top + c.bottom) / 2) < 3, after: bb.left >= c.right,
                     inRow: cy - hh / 2 >= rb.top - 0.5 && cy + hh / 2 <= rb.bottom + 0.5, hitW: parseFloat(getComputedStyle(b, '::after').width) }; }""")
        assert facts["sameLine"] and facts["after"] and facts["inRow"], facts
        assert facts["hitW"] == 44, facts
        page.get_by_role("button", name="해 질 때 저녁기도 안내").click()
        assert page.locator(".settings-view .sunset-row + .settings-drive-info-row button").count() == 0
        _toggle(page)
        assert page.locator(".settings-view .sunset-refresh").is_hidden()
    finally:
        ctx.close()


def test_받는_동안_아이콘은_돌고_움직임_줄이기면_돌지_않는다(browser):
    """받는 동안 아이콘이 돈다. 기기의 움직임 줄이기 설정이면 돌지 않고 흐리게 보인다(#1118)."""
    for motion, turning in (("no-preference", True), ("reduce", False)):
        ctx = _place_context(browser, reduced_motion=motion)
        try:
            page = ctx.new_page()
            _set_place(page)
            _open_settings(page)
            page.evaluate("() => { navigator.geolocation.getCurrentPosition = () => {}; }")
            _refresh_btn(page).click()
            assert _refresh_state(page) == "asking"
            name = page.locator(".settings-view .sunset-refresh-icon--refresh").evaluate("(e) => getComputedStyle(e).animationName")
            assert (name == "sunset-refresh-turn") is turning, (motion, name)
        finally:
            ctx.close()


def test_위치_다시_확인은_새_위치로_바꾸고_끝났다고_알린다(browser):
    """누르면 위치를 한 번 받아 저장한 위치를 바꾸고 시각을 새로 계산한다. 받는 동안은 「위치를 확인하는 중…」이고 단추를 누를 수 없다.
    받으면 아이콘이 2.5초 동안 체크 표시가 되고 「위치를 새로 확인했습니다」와 시각을 알린다. 같은 곳이어도 끝났다는 것이 보인다(#1118)."""
    ctx = _place_context(browser)
    try:
        page = ctx.new_page()
        _set_place(page)
        _open_settings(page)
        assert page.locator(SWITCH).is_checked() is True
        page.evaluate("""() => {
          const real = navigator.geolocation.getCurrentPosition.bind(navigator.geolocation);
          window.__geoCalls = 0;
          navigator.geolocation.getCurrentPosition = (ok, fail, opts) => {
            window.__geoCalls++;
            window.__geoOpts = opts;
            window.__releaseGeo = () => real(ok, fail, opts);
          };
        }""")
        ctx.set_geolocation(BUSAN_CITY_HALL)
        page.evaluate(RECORD_ANNOUNCEMENTS)
        _refresh_btn(page).click()
        assert _caption(page) == "위치를 확인하는 중…"
        _said(page, "위치를 확인하는 중…")
        # 누를 수 없다는 표시만 하고 포커스는 단추에 그대로다(disabled는 포커스를 잃게 한다)
        assert _refresh_btn(page).get_attribute("aria-disabled") == "true"
        assert page.evaluate("() => document.activeElement === document.querySelector('.settings-view .sunset-refresh')")
        _refresh_btn(page).click(force=True)
        # 다시 확인할 때는 기기에 남은 앞의 위치를 쓰지 않는다
        assert page.evaluate("() => window.__geoOpts.maximumAge") == 0
        assert page.evaluate("() => window.__geoCalls") == 1, "받는 동안 다시 눌러도 한 번만 받는다"
        page.evaluate("() => window.__releaseGeo()")
        page.wait_for_function(f"() => localStorage.getItem('{PLACE_KEY}')?.includes('35.2')", timeout=20_000)
        assert json.loads(_stored(page)) == {"lat": 35.2, "lon": 129.1, "zone": "Asia/Seoul"}
        busan = _caption(page)
        assert busan.startswith("오후 5시") and busan != "오후 5시 14분부터", busan
        assert _refresh_state(page) == "done"
        assert page.locator(".settings-view .sunset-refresh").get_attribute("aria-disabled") == "false"
        _said(page, f"위치를 새로 확인했습니다. {busan}")
        page.wait_for_function("() => document.querySelector('.settings-view .sunset-refresh').dataset.state === ''", timeout=5_000)
        assert page.locator(SWITCH).is_checked() is True

        # 같은 곳을 다시 확인해도 시각은 그대로이고, 끝났다는 것이 보인다
        page.evaluate("() => { window.__said = []; }")
        _refresh_btn(page).click()
        page.evaluate("() => window.__releaseGeo()")
        page.wait_for_function("() => document.querySelector('.settings-view .sunset-refresh').dataset.state === 'done'", timeout=20_000)
        _said(page, f"위치를 새로 확인했습니다. {busan}")
        assert _caption(page) == busan
    finally:
        ctx.close()


@pytest.mark.parametrize(("code", "message"), [
    (1, "기기의 설정에서 위치 서비스가 켜져 있는지, Safari(또는 쓰는 브라우저)와 이 사이트에 위치 접근이 허용되어 있는지 확인한 뒤 다시 확인해 주세요. " + KEPT),
    (3, "잠시 뒤 다시 확인해 주세요. " + KEPT),
], ids=["denied", "timeout"])
def test_위치_다시_확인에서_받지_못하면_앞의_위치를_그대로_두고_알린다(browser, code, message):
    """다시 받지 못하면 저장해 둔 앞의 위치와 켜진 스위치를 그대로 두고, 알림 창으로 까닭을 알린다. 글의 끝은 「앞서 확인한 위치를 그대로
    씁니다」다. 닫으면 포커스가 시각 뒤의 「위치 다시 확인」으로 돌아온다(#1118)."""
    ctx = _place_context(browser)
    try:
        page = ctx.new_page()
        _set_place(page)
        _open_settings(page)
        page.evaluate(f"() => {{ {_fail_with(code)} }}")
        before = _stored(page)
        _refresh_btn(page).click()
        page.locator(NOTICE).wait_for(state="visible", timeout=20_000)
        assert page.locator("#bm-confirm-title").inner_text() == (DENIED[0] if code == 1 else UNAVAILABLE[0])
        assert page.locator("#bm-confirm-body").inner_text() == message
        assert page.locator(SWITCH).is_checked() is True
        assert _stored(page) == before
        assert _caption(page) == "오후 5시 14분부터"
        page.locator("#bm-confirm-ok").click()
        page.locator(NOTICE).wait_for(state="hidden")
        page.wait_for_function("() => document.activeElement === document.querySelector('.settings-view .sunset-refresh')")
    finally:
        ctx.close()


def test_큰_화면의_설정_팝오버에서_위치_다시_확인이_실패하면_알림_창이_팝오버_위에_뜬다(browser):
    """큰 화면의 설정 팝오버(ADR-092 §3, #1131) 안에서도 「위치 다시 확인」이 받지 못하면 알림 창이 팝오버 위에 뜬다. 「확인」을 눌러도 팝오버는
    열린 채이고, 포커스는 팝오버 안의 「위치 다시 확인」으로 돌아온다(#1118)."""
    ctx = _place_context(browser, viewport={"width": 1280, "height": 800}, user_agent=None)
    try:
        page = ctx.new_page()
        _set_place(page)
        page.add_init_script("localStorage.setItem('bible-office-body', 'rite');")
        _at(page, 2026, 12, 10, 12, 0)
        page.goto(f"{BASE}/")
        page.wait_for_selector("#settings-anchor .profile-btn")
        page.locator("#settings-anchor .profile-btn").click()
        page.locator("#profile-menu .profile-menu-item[href='/settings']").click()
        panel = page.locator("#settings-panel")
        panel.wait_for(state="visible")
        page.evaluate(f"() => {{ {_fail_with(3)} }}")
        refresh = panel.locator(".sunset-row").get_by_role("button", name=REFRESH)
        refresh.click()
        page.locator(NOTICE).wait_for(state="visible", timeout=20_000)
        assert page.locator("#bm-confirm-body").inner_text().endswith(KEPT)
        assert panel.is_visible()
        page.locator("#bm-confirm-ok").click()
        page.locator(NOTICE).wait_for(state="hidden")
        assert panel.is_visible()
        page.wait_for_function("() => document.activeElement === document.querySelector('#settings-panel .sunset-refresh')")
    finally:
        ctx.close()


def test_받은_뒤의_체크_표시는_곧바로_다시_눌러도_다음_결과에서_2초_넘게_보인다(browser):
    """받은 뒤의 체크 표시가 보이는 동안 다시 누르면 받는 동안의 모습으로 돌아가고, 다음 결과의 체크 표시는 앞의 타이머에 잘리지 않고
    2.5초 보인다(#1118 리뷰)."""
    ctx = _place_context(browser)
    try:
        page = ctx.new_page()
        _set_place(page)
        _open_settings(page)
        page.evaluate("""() => { navigator.geolocation.getCurrentPosition = (ok) => {
            window.__releaseGeo = () => ok({ coords: { latitude: 37.5665, longitude: 126.978 } }); }; }""")
        btn = page.locator(".settings-view .sunset-refresh")
        btn.click()
        page.evaluate("() => window.__releaseGeo()")
        page.wait_for_function("() => document.querySelector('.settings-view .sunset-refresh').dataset.state === 'done'")
        page.wait_for_timeout(1500)
        btn.click()
        assert _refresh_state(page) == "asking"
        assert _caption(page) == "위치를 확인하는 중…"
        page.wait_for_timeout(900)   # 앞의 타이머(2.5초)가 이때 끝난다
        page.evaluate("() => window.__releaseGeo()")
        page.wait_for_function("() => document.querySelector('.settings-view .sunset-refresh').dataset.state === 'done'")
        page.wait_for_timeout(1500)
        assert _refresh_state(page) == "done"
        page.wait_for_function("() => document.querySelector('.settings-view .sunset-refresh').dataset.state === ''", timeout=3_000)
    finally:
        ctx.close()


def test_위치를_다시_확인하는_동안_설정_화면을_다시_그려도_받는_중으로_보인다(browser):
    """받는 동안 설정 화면을 다시 그리면(동기화가 바꾼 설정) 새 줄도 「위치를 확인하는 중…」이고 단추를 누를 수 없다. 받으면 새 줄이
    체크 표시를 보인다(#1118)."""
    ctx = _place_context(browser)
    try:
        page = ctx.new_page()
        _set_place(page)
        _open_settings(page)
        page.evaluate("""() => { navigator.geolocation.getCurrentPosition = (ok) => {
            window.__releaseGeo = () => ok({ coords: { latitude: 35.1798, longitude: 129.075 } }); }; }""")
        _refresh_btn(page).click()
        old = page.locator(".settings-view .sunset-refresh").evaluate_handle("(e) => e")
        page.evaluate("() => window.rebuildDriveSyncSection()")
        page.wait_for_function("(e) => !e.isConnected", arg=old, timeout=5_000)
        assert _caption(page) == "위치를 확인하는 중…"
        assert page.locator(".settings-view .sunset-refresh").get_attribute("aria-disabled") == "true"
        page.evaluate("() => window.__releaseGeo()")
        page.wait_for_function("() => document.querySelector('.settings-view .sunset-refresh').dataset.state === 'done'", timeout=5_000)
        assert json.loads(_stored(page))["lat"] == 35.2
    finally:
        ctx.close()


def test_위치를_다시_확인하는_동안_끄면_늦게_온_위치를_버린다(browser):
    ctx = _place_context(browser)
    try:
        page = ctx.new_page()
        _set_place(page)
        _open_settings(page)
        page.evaluate("""() => { navigator.geolocation.getCurrentPosition = (ok) => {
            window.__releaseGeo = () => ok({ coords: { latitude: 35.1798, longitude: 129.075 } }); }; }""")
        _refresh_btn(page).click()
        _toggle(page)
        page.evaluate("() => window.__releaseGeo()")
        page.wait_for_timeout(300)
        assert _stored(page) is None
        assert page.locator(SWITCH).is_checked() is False
        assert _caption(page) == "오후 5시부터"
        assert page.locator(NOTICE).is_hidden()
    finally:
        ctx.close()


def test_위치를_다시_확인하는_동안_다른_기기에서_끄면_늦게_온_위치를_버린다(browser):
    """다시 확인하는 동안 동기화가 다른 기기의 끔을 받으면 늦게 온 위치를 저장하지 않는다. 저장하면 끔보다 늦은 시각이 붙어 모든 기기에서 다시
    켜진다(ADR-112 §3)."""
    ctx = _place_context(browser)
    try:
        page = ctx.new_page()
        page.goto(f"{BASE}/gen/1")
        page.evaluate(f"""(place) => {{ localStorage.setItem('{PLACE_KEY}', JSON.stringify(place)); }}""", SEOUL_PLACE)
        _open_settings(page)
        assert page.locator(SWITCH).is_checked() is True
        page.evaluate("""() => {
          navigator.geolocation.getCurrentPosition = (ok) => { window.__giveGeo = () => ok({ coords: { latitude: 35.18, longitude: 129.08 } }); };
        }""")
        _refresh_btn(page).click()
        page.evaluate("""() => {
          const store = window.syncStoreV2, doc = store.loadLocal();
          doc.settings.sunsetPlace = { v: false, _u: Date.now() };
          store.saveLocal(doc);
          store.applyToLegacyKeys(doc);
          window.__giveGeo();
        }""")
        assert _stored(page) == "false"
        assert page.evaluate("() => window.syncStoreV2.loadLocal().settings.sunsetPlace.v") is False
        assert page.locator(SWITCH).is_checked() is False
    finally:
        ctx.close()


def test_위치를_다시_확인하는_동안_다른_기기에서_끄면_실패를_알리지_않는다(browser):
    """다른 기기의 끔을 받은 뒤 다시 확인이 실패하면 「앞서 확인한 위치를 그대로 씁니다」를 띄우지 않는다. 그 위치는 이미 지워졌다(ADR-112 §3)."""
    ctx = _place_context(browser)
    try:
        page = ctx.new_page()
        _set_place(page)
        _open_settings(page)
        page.evaluate("""() => {
          navigator.geolocation.getCurrentPosition = (_ok, fail) => { window.__failGeo = () => fail({ code: 3 }); };
        }""")
        _refresh_btn(page).click()
        page.evaluate("""() => {
          const store = window.syncStoreV2, doc = store.loadLocal();
          doc.settings.sunsetPlace = { v: false, _u: Date.now() };
          store.saveLocal(doc);
          store.applyToLegacyKeys(doc);
          window.__failGeo();
        }""")
        page.wait_for_timeout(300)
        assert page.locator(NOTICE).is_hidden()
        assert page.locator(SWITCH).is_checked() is False
        assert _caption(page) == "오후 5시부터"
    finally:
        ctx.close()


def test_켜는_동안_다른_기기의_위치를_받으면_실패를_알리지_않는다(browser):
    """켜려고 위치를 기다리는 동안 동기화가 다른 기기의 위치를 받으면 스위치는 이미 켜져 있다. 그 뒤 위치를 받지 못해도 「다시 켜 주세요」를 띄우지
    않는다(ADR-112 §3)."""
    ctx = _place_context(browser)
    try:
        page = ctx.new_page()
        page.goto(f"{BASE}/gen/1")
        _open_settings(page)
        page.evaluate("""() => {
          navigator.geolocation.getCurrentPosition = (_ok, fail) => { window.__failGeo = () => fail({ code: 3 }); };
        }""")
        page.locator(SWITCH).focus()
        page.keyboard.press("Space")
        page.wait_for_function("() => typeof window.__failGeo === 'function'")
        page.evaluate("""(place) => {
          const store = window.syncStoreV2, doc = store.loadLocal();
          doc.settings.sunsetPlace = { v: place, _u: Date.now() };
          store.saveLocal(doc);
          store.applyToLegacyKeys(doc);
          window.__failGeo();
        }""", SEOUL_PLACE)
        page.wait_for_timeout(300)
        assert page.locator(NOTICE).is_hidden()
        assert page.locator(SWITCH).is_checked() is True
        assert _caption(page) == "오후 5시 14분부터"
    finally:
        ctx.close()


def test_시간대가_바뀌었으면_위치_다시_확인으로_지금_시간대가_된다(browser):
    """시간대가 바뀌어 「오후 5시부터. 시간대가 바뀌었습니다」가 보일 때 「위치 다시 확인」을 누르면 지금 시간대로 저장해 그날의 시각이
    된다(ADR-074 §2, #1118)."""
    ctx = _place_context(browser)
    try:
        page = ctx.new_page()
        _set_place(page, {**SEOUL_PLACE, "zone": "Asia/Tokyo"})
        _open_settings(page)
        assert _caption(page) == "오후 5시부터. 시간대가 바뀌었습니다"
        _refresh_btn(page).click()
        page.wait_for_function(f"() => document.querySelector(\"{CAPTION}\").textContent === '오후 5시 14분부터'", timeout=20_000)
        assert json.loads(_stored(page))["zone"] == "Asia/Seoul"
    finally:
        ctx.close()


def test_시간대가_다르면_까닭을_보인다(browser):
    ctx = _place_context(browser)
    try:
        page = ctx.new_page()
        _set_place(page, {**SEOUL_PLACE, "zone": "Asia/Tokyo"})
        _open_settings(page)
        assert page.locator(SWITCH).is_checked() is True
        assert _caption(page) == "오후 5시부터. 시간대가 바뀌었습니다"
    finally:
        ctx.close()


def test_위치를_방문_기록으로_보내지_않는다(browser):
    """켠 뒤 전례독서를 열어도 위치, 시간대, 해 지는 시각이 구글 애널리틱스의 대기열에 없다(ADR-074 §4)."""
    ctx = _place_context(browser)
    try:
        page = ctx.new_page()
        _open_settings(page)
        _toggle(page)
        page.wait_for_function(f"() => localStorage.getItem('{PLACE_KEY}') !== null", timeout=20_000)
        # 독서만으로 돌아가 줄을 숨겨도 위치는 남는다. 12시에 연 전례독서는 감사성찬례 탭이다
        _choose_readings_only(page)
        page.locator(".settings-view .sunset-row").wait_for(state="hidden")
        assert _stored(page) is not None
        page.goto(f"{BASE}/lectionary?office=auto")
        page.wait_for_selector(".lect-reading .verse", timeout=20_000)
        page.wait_for_timeout(1000)
        queued = page.evaluate("() => JSON.stringify((window.dataLayer || []).map((a) => Array.from(a)))")
        assert "page_view" in queued
        for leak in ["37.6", "127", "Asia/Seoul", "17:14", "1034"]:
            assert leak not in queued, leak
    finally:
        ctx.close()

