"""E2E: 해 질 때 저녁기도(ADR-074). 시각으로 연 전례독서(`/lectionary?office=auto`)가 고르는 탭과 고쳐 쓴 주소를 본다.
  ① 시각표: 자정부터 5시 전의 밤기도(「예식문 전체」), 해 질 때부터의 저녁기도, 위치가 없거나 시간대가 다를 때의 17시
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
