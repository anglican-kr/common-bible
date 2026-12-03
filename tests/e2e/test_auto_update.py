"""E2E: 자동 업데이트와 업데이트 뒤 되살리기(ADR-067).

- 업데이트로 화면을 다시 불러오면 보던 화면, 그 스크롤, 탭마다 마지막 화면을 되살린다(§4). 다시 불러오기 직전에
  `controllerchange` 처리기가 `window.tabHistory.saveForUpdate()`로 sessionStorage에 적고, 다시 불러온 화면이 읽고 지운다.

e2e의 컨텍스트는 서비스 워커를 막는다(conftest.py `browser`). 그래서 `navigator.serviceWorker.register`를 가짜로 바꿔
등록을 흉내 낸다(test_update_toast.py와 같다). 진짜 서비스 워커로 바뀌는 것은 원장에 적은 따로 돌린 확인이 본다.
"""

from conftest import CLEAR_APP_STORAGE, IPHONE_UA, MOBILE_VIEWPORT

BASE = "http://localhost:8080"
LONG_CHAPTER = "/ps/119"

# 새 서비스 워커가 없는 등록. registerServiceWorker()가 등록을 마치면 window.checkForUpdates가 생기므로 처리기가 붙었는지 그것으로 안다.
_SW_NONE_STUB = """
navigator.serviceWorker.register = async function() {
    return { waiting: null, installing: null, active: null, addEventListener: function() {}, update: async function() {} };
};
"""


def _mobile(browser, *scripts):
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE + "\n".join(scripts))
    return ctx


def _open_chapter(page, path=LONG_CHAPTER):
    page.goto(f"{BASE}{path}")
    page.wait_for_selector("article.chapter-text .verse")
    page.wait_for_function("() => document.fonts.status === 'loaded'")


def _scroll_to(page, y):
    page.evaluate(f"() => window.scrollTo({{ top: {y}, behavior: 'instant' }})")
    page.wait_for_function(f"() => Math.abs(window.scrollY - {y}) < 2")


def _tab(page, name):
    page.evaluate(f"() => document.querySelector(\"#tab-bar .tab-item[data-tab='{name}']\").click()")


def _path(page):
    return page.evaluate("() => location.pathname + location.search")


def _wait_scroll_near(page, y, tolerance=50):
    page.wait_for_function(f"() => Math.abs(window.scrollY - {y}) <= {tolerance}", timeout=5_000)
    # 글꼴과 늦게 그리는 것이 자리를 옮기지 않았는지, 잠시 뒤에도 그 자리인지 본다
    page.wait_for_timeout(800)
    now = page.evaluate("() => window.scrollY")
    assert abs(now - y) <= tolerance, now


def _restore_key(page):
    return page.evaluate("() => sessionStorage.getItem('bible-update-restore')")


def test_restore_after_update_reload(browser):
    """긴 장을 1500px까지 읽고 캘린더 탭과 설정 탭에 갔다가 업데이트로 다시 불러오면, 설정 화면이 그대로이고 홈 탭으로 가면
    읽던 장의 그 자리다. 캘린더 탭의 마지막 화면도 잇는다. 기억은 한 번 읽고 지운다(ADR-067 §4)."""
    ctx = _mobile(browser)
    page = ctx.new_page()
    try:
        _open_chapter(page)
        _scroll_to(page, 1500)
        _tab(page, "calendar")
        page.wait_for_function("() => window.tabHistory.shownPath().startsWith('/calendar')")
        calendar_path = _path(page)
        _tab(page, "settings")
        page.wait_for_function("() => window.tabHistory.shownPath() === '/settings'")
        page.wait_for_selector(".settings-view")
        with page.expect_navigation():
            page.evaluate("() => { window.tabHistory.saveForUpdate(); location.reload(); }")
        page.wait_for_selector(".settings-view")
        assert _path(page) == "/settings"
        assert _restore_key(page) is None
        assert page.evaluate("() => window.tabHistory.lastPath('calendar')") == calendar_path
        _tab(page, "home")
        page.wait_for_function(f"() => location.pathname === '{LONG_CHAPTER}'")
        page.wait_for_selector("article.chapter-text .verse")
        _wait_scroll_near(page, 1500)
    finally:
        ctx.close()


def test_restore_after_update_reload_on_the_chapter(browser):
    """장을 보던 중에 업데이트로 다시 불러오면 그 장의 스크롤을 되살린다."""
    ctx = _mobile(browser)
    page = ctx.new_page()
    try:
        _open_chapter(page)
        _scroll_to(page, 1500)
        with page.expect_navigation():
            page.evaluate("() => { window.tabHistory.saveForUpdate(); location.reload(); }")
        page.wait_for_selector("article.chapter-text .verse")
        assert _path(page) == LONG_CHAPTER
        _wait_scroll_near(page, 1500)
        assert _restore_key(page) is None
    finally:
        ctx.close()


def test_restore_takes_the_scroll_at_the_switch_not_at_the_request(browser):
    """iOS는 가려진 화면을 멈춰 두어, 바꾸기를 요청한 뒤 한참 지나 사용자가 돌아왔을 때 화면을 다시 불러올 수 있다. 되살리는
    자리는 다시 불러오는 때(`controllerchange` 처리기)의 자리다."""
    ctx = _mobile(browser, _SW_NONE_STUB)
    page = ctx.new_page()
    try:
        _open_chapter(page)
        page.wait_for_function("() => typeof window.checkForUpdates === 'function'")
        _scroll_to(page, 1500)
        _scroll_to(page, 3000)
        with page.expect_navigation():
            page.evaluate("() => navigator.serviceWorker.dispatchEvent(new Event('controllerchange'))")
        page.wait_for_selector("article.chapter-text .verse")
        _wait_scroll_near(page, 3000)
        assert _restore_key(page) is None
    finally:
        ctx.close()


def test_plain_reload_restores_nothing(browser):
    """기억 없이 손으로 새로 고치면 전처럼 장의 맨 위다."""
    ctx = _mobile(browser)
    page = ctx.new_page()
    try:
        _open_chapter(page)
        _scroll_to(page, 1500)
        page.reload()
        page.wait_for_selector("article.chapter-text .verse")
        page.wait_for_timeout(1_000)
        assert page.evaluate("() => window.scrollY") < 50
    finally:
        ctx.close()
