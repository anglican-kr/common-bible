"""E2E: 자동 업데이트와 업데이트 뒤 되살리기(ADR-067).

- 설정 「자동 업데이트」가 켜져 있으면(기본값) 새 버전이 기다려도 업데이트 알림이 없고, 앱 화면이 가려질 때 하던 일이 없으면
  기다리는 서비스 워커에 `SKIP_WAITING_IF_IDLE`을 보낸다. 서비스 워커가 묻는 `UPDATE_IDLE_QUERY`에는 가려져 있고 하던 일이
  없을 때만 `{ idle: true }`로 답한다(§1, §2). 데이터 형식 때문에 하는 업데이트는 설정과 상관없다(§5).
- 업데이트로 화면을 다시 불러오면 보던 화면, 그 스크롤, 탭마다 마지막 화면을 되살린다(§4). 다시 불러오기 직전에
  `controllerchange` 처리기가 `window.tabHistory.saveForUpdate()`로 sessionStorage에 적고, 다시 불러온 화면이 읽고 지운다.

e2e의 컨텍스트는 서비스 워커를 막는다(conftest.py `browser`). 그래서 `navigator.serviceWorker.register`를 가짜로 바꿔
등록을 흉내 낸다(test_update_toast.py와 같다). 진짜 서비스 워커로 바뀌는 것은 원장에 적은 따로 돌린 확인이 본다.
"""

import pytest

from conftest import CLEAR_APP_STORAGE, IPHONE_UA, MOBILE_VIEWPORT

BASE = "http://localhost:8080"
LONG_CHAPTER = "/ps/119"

# 새 서비스 워커가 없는 등록. registerServiceWorker()가 등록을 마치면 window.checkForUpdates가 생기므로 처리기가 붙었는지 그것으로 안다.
_SW_NONE_STUB = """
navigator.serviceWorker.register = async function() {
    return { waiting: null, installing: null, active: null, addEventListener: function() {}, update: async function() {} };
};
"""

# 기다리는 새 서비스 워커가 있는 등록. 워커에 보낸 메시지의 종류를 window.__swMessages에 적는다. GET_VERSION에는 답하지 않는다.
_SW_WAITING_STUB = """
window.__swMessages = [];
navigator.serviceWorker.register = async function() {
    const fakeSW = { postMessage: function(msg) { window.__swMessages.push(msg && msg.type); } };
    return { waiting: fakeSW, installing: null, active: null, addEventListener: function() {}, update: async function() {} };
};
"""

# 앱 화면이 가려진 것을 흉내 낸다. window.__vis를 바꾸고 visibilitychange를 보낸다(_hide).
_VISIBILITY_STUB = """
window.__vis = 'visible';
Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get() { return window.__vis; } });
Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get() { return window.__vis === 'hidden'; } });
"""

AUTO_OFF = "localStorage.setItem('bible-auto-update', '0');"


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


# ── 자동 업데이트 켬(기본값): 알림 없이 가려질 때 바꾼다 (ADR-067 §1, §2) ──

def _hide(page):
    page.evaluate("() => { window.__vis = 'hidden'; document.dispatchEvent(new Event('visibilitychange')); }")


def _show(page):
    page.evaluate("() => { window.__vis = 'visible'; document.dispatchEvent(new Event('visibilitychange')); }")


def _sent(page):
    return page.evaluate("() => window.__swMessages.slice()")


def _ask_idle(page):
    """서비스 워커처럼 UPDATE_IDLE_QUERY를 포트와 함께 보내고 답을 받는다."""
    return page.evaluate("""() => new Promise((resolve) => {
        const ch = new MessageChannel();
        ch.port1.onmessage = (e) => resolve(e.data);
        navigator.serviceWorker.dispatchEvent(new MessageEvent('message', { data: { type: 'UPDATE_IDLE_QUERY' }, ports: [ch.port2] }));
        setTimeout(() => resolve('no reply'), 1000);
    })""")


def _waiting_page(browser, *scripts, path="/john/3"):
    ctx = _mobile(browser, _VISIBILITY_STUB, _SW_WAITING_STUB, *scripts)
    page = ctx.new_page()
    _open_chapter(page, path)
    page.wait_for_function("() => typeof window.checkForUpdates === 'function'")
    return ctx, page


def test_auto_update_shows_no_toast_and_switches_when_hidden(browser):
    """새 버전이 기다려도 알림이 없고, 보이는 동안에는 바꾸지 않는다. 가려지면 바꿔 달라고 한다."""
    ctx, page = _waiting_page(browser)
    try:
        page.wait_for_timeout(2_500)
        assert page.locator("#sw-update-toast").count() == 0
        assert _sent(page) == []
        assert _ask_idle(page) == {"idle": False}
        announced = page.evaluate("() => document.getElementById('a11y-announce').textContent")
        _hide(page)
        assert _sent(page) == ["SKIP_WAITING_IF_IDLE"]
        assert _ask_idle(page) == {"idle": True}
        # 알리지 않는다: 알림도, 화면 읽기 프로그램에 새로 알리는 말도 없다
        page.wait_for_timeout(300)
        assert page.locator("#sw-update-toast").count() == 0
        assert page.evaluate("() => document.getElementById('a11y-announce').textContent") == announced
    finally:
        ctx.close()


def test_auto_update_switches_at_once_when_found_while_hidden(browser):
    """가려진 동안 새 버전을 찾으면 그때 바꿔 달라고 한다."""
    ctx, page = _waiting_page(browser)
    try:
        page.evaluate("() => { window.__vis = 'hidden'; }")
        page.evaluate("() => window.checkForUpdates()")
        assert _sent(page) == ["SKIP_WAITING_IF_IDLE"]
    finally:
        ctx.close()


def _select_verse(page):
    page.evaluate("() => enterVerseSelectMode('john', 3)")
    page.wait_for_selector("#verse-select-bar:not([hidden])")
    page.click("#v16")
    page.wait_for_selector("article.chapter-text .verse-selected")


def _open_save_dialog(page):
    page.locator(".title-bookmark-btn").click()
    page.wait_for_selector("#bm-save-modal:not([hidden])")


def _open_chapter_picker(page):
    # 작은 화면의 장 고르기 판은 뒤를 막지 않는 판이다. 이것도 열린 창으로 센다
    page.locator(".title-picker-btn").click()
    page.wait_for_selector(".chapter-popover:not([hidden])")


def _audio_in_progress(page):
    # 오디오 바의 가짜 재생 대신 앱이 읽는 창구를 바꾼다. 판정 자체는 유닛(app.test.js)이 본다
    page.evaluate("() => { window.getCurrentAudio = () => ({ paused: true, currentTime: 42, ended: false }); }")


@pytest.mark.parametrize("busy", [_select_verse, _open_save_dialog, _open_chapter_picker, _audio_in_progress],
                         ids=["verse-selected", "dialog-open", "drop-panel-open", "audio"])
def test_auto_update_waits_while_something_is_in_progress(browser, busy):
    """절을 골라 두었거나, 창이 열려 있거나, 오디오를 듣던 중이면 가려져도 바꿔 달라고 하지 않고, 묻는 서비스 워커에도
    바꾸면 안 된다고 답한다."""
    ctx, page = _waiting_page(browser)
    try:
        busy(page)
        _hide(page)
        assert _sent(page) == []
        assert _ask_idle(page) == {"idle": False}
    finally:
        ctx.close()


@pytest.mark.parametrize("auto", ["on", "off"])
def test_required_update_switches_regardless_of_the_setting(browser, auto):
    """서버 데이터의 형식을 읽지 못하는 앱은 스위치와 상관없이 바로 SKIP_WAITING을 보낸다(ADR-063 §5, ADR-067 §5)."""
    ctx, page = _waiting_page(browser, AUTO_OFF if auto == "off" else "")
    try:
        page.evaluate("() => window.requireAppUpdate()")
        assert "SKIP_WAITING" in _sent(page)
    finally:
        ctx.close()
