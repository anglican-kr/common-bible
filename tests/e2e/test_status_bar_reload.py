"""E2E: 상태 표시줄 자리가 흐린 방식으로 열린 홈 화면 앱은 dev에서 한 번 다시 불러온다(known-issues §126, ADR-087).

아이폰 홈 화면 앱이 페이지를 상태 표시줄 밑까지 그리면(위쪽 안전 영역 62, 창이 화면 높이) iOS가 그 자리를 흐리게 하고, 앱을 끄고 다시 열면
사라진다. 흐린 방식을 알아보면 앱을 연 1.5초 뒤에 재고 1초 뒤 한 번 더 재어 페이지를 한 번 다시 불러오고, 앱을 끄기 전까지(sessionStorage) 다시 하지 않는다.
`navigator.standalone`은 iOS에만 있어 초기화 스크립트로 참으로 둔다. 안전 영역은 CDP로 62px로 정한다(`emulate_status_bar`, Chromium만).
"""

import json

import pytest

from .conftest import emulate_status_bar, wait_app_ready

BASE = "http://localhost:8080"
STANDALONE = "Object.defineProperty(navigator, 'standalone', { configurable: true, get: () => true });"


def _count_loads(page):
    loads = []
    page.on("load", lambda: loads.append(1))
    return loads


@pytest.mark.only_browser("chromium")
def test_page_drawn_under_the_status_bar_reloads_once_and_notes_it(mobile_context):
    """흐린 방식(홈 화면 앱, 세로, 안전 영역 62, 창이 화면 높이)이면 한 번만 다시 불러오고, 기록은 다시 불러온 화면의 진단에 실린다."""
    mobile_context.add_init_script(STANDALONE)
    page = mobile_context.new_page()
    emulate_status_bar(page, 62)
    loads = _count_loads(page)
    page.goto(f"{BASE}/settings")
    wait_app_ready(page)
    page.wait_for_function("() => sessionStorage.getItem('bible-statusbar-reload') !== null", timeout=8000)
    page.wait_for_function("() => performance.getEntriesByType('navigation')[0].type === 'reload'", timeout=8000)
    wait_app_ready(page)
    page.wait_for_timeout(4000)   # 다시 불러온 화면도 흐린 방식이지만(시뮬레이션이 그대로다) 두 번째 다시 불러오기는 없다
    assert len(loads) == 2, loads
    note = json.loads(page.evaluate("() => sessionStorage.getItem('bible-statusbar-reload')"))
    assert note["safeTop"] == 62 and note["inner"] >= note["screen"], note
    assert page.evaluate("() => window.appBars.statusBarReloadNote()") is not None


@pytest.mark.only_browser("chromium")
def test_not_the_home_screen_app_never_reloads(mobile_context):
    """브라우저 탭(`navigator.standalone`이 없다)은 안전 영역이 62여도 다시 불러오지 않는다."""
    page = mobile_context.new_page()
    emulate_status_bar(page, 62)
    loads = _count_loads(page)
    page.goto(f"{BASE}/settings")
    wait_app_ready(page)
    page.wait_for_timeout(4000)
    assert len(loads) == 1, loads
    assert page.evaluate("() => sessionStorage.getItem('bible-statusbar-reload')") is None


@pytest.mark.only_browser("chromium")
def test_status_bar_apart_from_the_page_never_reloads(mobile_context):
    """안전 영역이 0인(흐리지 않은) 홈 화면 앱은 다시 불러오지 않는다."""
    mobile_context.add_init_script(STANDALONE)
    page = mobile_context.new_page()
    loads = _count_loads(page)
    page.goto(f"{BASE}/settings")
    wait_app_ready(page)
    page.wait_for_timeout(4000)
    assert len(loads) == 1, loads
    assert page.evaluate("() => sessionStorage.getItem('bible-statusbar-reload')") is None
