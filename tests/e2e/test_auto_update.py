"""E2E: 자동 업데이트와 업데이트 뒤 되살리기(ADR-067).

- 설정 「자동 업데이트」가 켜져 있으면(기본값) 새 버전이 기다려도 업데이트 알림이 없고, 앱 화면이 가려질 때 하던 일이 없으면
  기다리는 서비스 워커에 `SKIP_WAITING_IF_IDLE`을 보낸다. 서비스 워커가 묻는 `UPDATE_IDLE_QUERY`에는 가려져 있고 하던 일이
  없을 때만 `{ idle: true }`로 답한다(§1, §2). 데이터 형식 때문에 하는 업데이트는 설정과 상관없다(§5).
- 설정 「시스템」의 스위치 「자동 업데이트」. 끄면 기기에 "0"을 두고 업데이트 알림이 돌아온다. 그 아래 「업데이트」 줄은 켜도 꺼도 보이고,
  켠 채 「지금 확인」으로 찾은 새 버전은 알림으로 알린다(§3).
- 업데이트로 화면을 다시 불러오면 보던 화면, 그 스크롤, 탭마다 마지막 화면을 되살린다(§4). 다시 불러오기 직전에
  `controllerchange` 처리기가 `window.tabHistory.saveForUpdate()`로 sessionStorage에 적고, 다시 불러온 화면이 읽고 지운다.

e2e의 컨텍스트는 서비스 워커를 막는다(conftest.py `browser`). 그래서 `navigator.serviceWorker.register`를 가짜로 바꿔
등록을 흉내 낸다(test_update_dialog.py와 같다). 진짜 서비스 워커로 바뀌는 것은 원장에 적은 따로 돌린 확인이 본다.
"""

import json

import pytest

from .conftest import CLEAR_APP_STORAGE, IPHONE_UA, MOBILE_VIEWPORT, open_settings, open_settings_view

BASE = "http://localhost:8080"
LONG_CHAPTER = "/ps/119"

# 아래 가짜 등록에는 동작 중인 서비스 워커(active)가 있다. 그래야 기다리거나 설치 중인 것이 첫 설치가 아니라 새 버전이다. 앱을 처음 연
# 때를 흉내 내려면 `window.__firstInstall = true;`를 앞에 둔다(active가 없다).
# 새 서비스 워커가 없는 등록. registerServiceWorker()가 등록을 마치면 window.checkForUpdates가 생기므로 처리기가 붙었는지 그것으로 안다.
_SW_NONE_STUB = """
navigator.serviceWorker.register = async function() {
    return { waiting: null, installing: null, active: {}, addEventListener: function() {}, update: async function() {} };
};
"""

# 기다리는 새 서비스 워커가 있는 등록. 워커에 보낸 메시지의 종류를 window.__swMessages에 적는다. GET_VERSION에는 답하지 않는다.
_SW_WAITING_STUB = """
window.__swMessages = [];
navigator.serviceWorker.register = async function() {
    const fakeSW = { postMessage: function(msg) { window.__swMessages.push(msg && msg.type); } };
    return { waiting: fakeSW, installing: null, active: window.__firstInstall ? null : {}, addEventListener: function() {}, update: async function() {} };
};
"""

# 앱 화면이 가려진 것을 흉내 낸다. window.__vis를 바꾸고 visibilitychange를 보낸다(_hide).
_VISIBILITY_STUB = """
window.__vis = 'visible';
Object.defineProperty(Document.prototype, 'visibilityState', { configurable: true, get() { return window.__vis; } });
Object.defineProperty(Document.prototype, 'hidden', { configurable: true, get() { return window.__vis === 'hidden'; } });
"""

# 설치 중인 새 서비스 워커가 있는 등록. window.__finishInstall()이 설치를 끝내 기다리는 상태로 바꾸고 statechange를 보낸다.
_SW_INSTALLING_STUB = """
window.__swMessages = [];
navigator.serviceWorker.register = async function() {
    const waiting = { postMessage: function(msg) { window.__swMessages.push(msg && msg.type); } };
    const listeners = [];
    const installing = { state: 'installing', addEventListener: function(type, f) { if (type === 'statechange') listeners.push(f); } };
    const reg = { waiting: null, installing: installing, active: window.__firstInstall ? null : {}, addEventListener: function() {}, update: async function() {} };
    window.__finishInstall = function() {
        reg.installing = null;
        reg.waiting = waiting;
        installing.state = 'installed';
        listeners.forEach(function(f) { f(new Event('statechange')); });
    };
    return reg;
};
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


def _open_settings_from_home(page):
    """설정 탭이 없으므로 홈 탭으로 가서 인사말 줄의 프로필 메뉴로 설정을 연다(ADR-092 §3). 설정 화면은 홈 탭에 속한다."""
    _tab(page, "home")
    page.wait_for_selector(".home .profile-btn")
    open_settings_view(page)
    page.wait_for_function("() => window.tabHistory.shownPath() === '/settings'")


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
    """긴 장을 1500px까지 읽고 캘린더 탭과 설정(홈 탭)에 갔다가 업데이트로 다시 불러오면, 설정 화면이 그대로이고 성서 탭으로 가면
    읽던 장의 그 자리다(ADR-090 §3). 캘린더 탭의 마지막 화면도 잇는다. 기억은 한 번 읽고 지운다(ADR-067 §4)."""
    ctx = _mobile(browser)
    page = ctx.new_page()
    try:
        _open_chapter(page)
        _scroll_to(page, 1500)
        _tab(page, "calendar")
        page.wait_for_function("() => window.tabHistory.shownPath().startsWith('/calendar')")
        calendar_path = _path(page)
        _open_settings_from_home(page)
        page.wait_for_selector(".settings-view")
        with page.expect_navigation():
            page.evaluate("() => { window.tabHistory.saveForUpdate(); location.reload(); }")
        page.wait_for_selector(".settings-view")
        assert _path(page) == "/settings"
        assert _restore_key(page) is None
        assert page.evaluate("() => window.tabHistory.lastPath('calendar')") == calendar_path
        _tab(page, "bible")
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


def test_restore_takes_the_scroll_under_an_open_drawer(browser):
    """북마크 서랍이 열려 있으면 뒤의 스크롤을 막느라 `window.scrollY`가 0이다. 알림의 단추나 다른 탭이 서비스 워커를 바꿔 그때
    다시 불러와도, 되살리는 자리는 서랍을 열기 전의 자리다."""
    ctx = _mobile(browser, _SW_NONE_STUB)
    page = ctx.new_page()
    try:
        _open_chapter(page)
        page.wait_for_function("() => typeof window.checkForUpdates === 'function'")
        _scroll_to(page, 1500)
        page.evaluate("() => window.openBookmarkDrawer(null, null)")
        page.wait_for_function("() => document.body.style.position === 'fixed' && window.scrollY === 0")
        with page.expect_navigation():
            page.evaluate("() => navigator.serviceWorker.dispatchEvent(new Event('controllerchange'))")
        page.wait_for_selector("article.chapter-text .verse")
        _wait_scroll_near(page, 1500)
    finally:
        ctx.close()


def test_leaving_under_an_open_drawer_remembers_the_scroll_before_it(browser):
    """서랍이 열린 채 뒤로 가도 떠나는 화면의 기억은 서랍을 열기 전의 자리다(`onRouteStart`). 앞으로 가면 그 자리로 돌아온다."""
    ctx = _mobile(browser)
    page = ctx.new_page()
    try:
        _open_chapter(page, "/john/3")
        _navigate(page, LONG_CHAPTER)
        page.wait_for_selector("article.chapter-text .verse")
        _scroll_to(page, 1500)
        page.evaluate("() => window.openBookmarkDrawer(null, null)")
        page.wait_for_function("() => document.body.style.position === 'fixed' && window.scrollY === 0")
        page.evaluate("() => history.back()")
        page.wait_for_function("() => window.tabHistory.shownPath() === '/john/3'")
        page.evaluate("() => history.forward()")
        page.wait_for_function(f"() => window.tabHistory.shownPath() === '{LONG_CHAPTER}'")
        page.wait_for_selector("article.chapter-text .verse")
        _wait_scroll_near(page, 1500)
    finally:
        ctx.close()


# 가려진 화면을 흉내 낸다(다시 불러온 뒤에만, `sessionStorage`의 표시로 켠다). 가려진 페이지에서는 브라우저가 그리기를 멈춰
# `requestAnimationFrame` 콜백을 실행하지 않고 스크롤 사건도 보내지 않는다.
_HIDDEN_AFTER_RELOAD_STUB = """
try {
    if (sessionStorage.getItem('__hidden_reload')) {
        window.requestAnimationFrame = function() { return 0; };
        window.addEventListener('scroll', function(e) { e.stopImmediatePropagation(); }, true);
    }
} catch (_) {}
"""
# 설치 안내만 막는다. `CLEAR_APP_STORAGE`는 불러올 때마다 읽던 위치와 설치 안내의 방문 수도 지워, 그 값을 보는 시험에는 쓰지 않는다.
_NO_NUDGE = ("try { localStorage.setItem('bible-install-nudge', "
             "JSON.stringify({ visits: 0, nextShow: 9999, neverShow: true })); } catch (_) {}")


def _update_reload(page, hidden=False):
    with page.expect_navigation():
        page.evaluate("""(hidden) => {
            if (hidden) sessionStorage.setItem('__hidden_reload', '1');
            window.tabHistory.saveForUpdate();
            location.reload();
        }""", hidden)


def _wait_hidden(page, expression, timeout=10_000):
    """가려진 것을 흉내 낸 화면에서 기다린다. Playwright는 따로 정하지 않으면 `requestAnimationFrame`마다 조건을 보는데,
    그 화면에서는 콜백이 실행되지 않아 0.1초마다 보게 한다."""
    page.wait_for_function(expression, polling=100, timeout=timeout)


def test_update_reload_drops_the_launch_screen_without_its_fade(browser):
    """업데이트로 다시 불러온 화면은 런치 스크린을 옅어지는 2초 없이 바로 없앤다(ADR-067 §1). 가려진 채 다시 불러온 화면은
    그리기가 멈춰 있어, 옅어지기를 기다리면 사용자가 돌아온 뒤에야 런치 스크린이 사라진다."""
    ctx = _mobile(browser, _HIDDEN_AFTER_RELOAD_STUB)
    page = ctx.new_page()
    try:
        _open_chapter(page)
        _update_reload(page, hidden=True)
        _wait_hidden(page, "() => !!document.querySelector('article.chapter-text .verse')")
        _wait_hidden(page, "() => !document.getElementById('launch-screen')", timeout=3_000)
        assert page.evaluate("() => document.documentElement.classList.contains('launch-done')")
    finally:
        ctx.close()


def test_plain_reload_keeps_the_launch_screens_fade(browser):
    """손으로 한 새로 고침은 전과 같이 런치 스크린이 옅어지며 사라진다."""
    ctx = _mobile(browser)
    page = ctx.new_page()
    try:
        _open_chapter(page)
        page.add_init_script("""
            new MutationObserver(function() {
                const el = document.getElementById('launch-screen');
                if (el && el.classList.contains('fade-out')) window.__faded = true;
            }).observe(document, { subtree: true, attributes: true, attributeFilter: ['class'] });
        """)
        page.reload()
        page.wait_for_selector("article.chapter-text .verse")
        page.wait_for_selector("#launch-screen", state="detached", timeout=5_000)
        assert page.evaluate("() => window.__faded === true")
    finally:
        ctx.close()


def test_update_reload_keeps_the_verse_being_read(browser):
    """장을 읽다 업데이트로 다시 불러와도 이어읽기가 기억한 절이 남는다(장 주소로 열면 그 장의 맨 위다, ADR-090 §4). 가려진 채
    다시 불러온 화면에는 스크롤 사건이 오지 않아, 장을 열 때 절을 지우면 돌아오기 전에 앱이 종료됐을 때 이어읽기가 장의 맨 위로 간다."""
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA)
    ctx.add_init_script(_NO_NUDGE + _HIDDEN_AFTER_RELOAD_STUB)
    page = ctx.new_page()
    read = "() => JSON.parse(localStorage.getItem('bible-last-read') || 'null')"
    try:
        page.goto(f"{BASE}/")
        page.evaluate("() => localStorage.removeItem('bible-last-read')")
        _open_chapter(page)
        _scroll_to(page, 1500)
        page.wait_for_function("() => (JSON.parse(localStorage.getItem('bible-last-read') || 'null') || {}).verse > 1")
        before = page.evaluate(read)
        _update_reload(page, hidden=True)
        _wait_hidden(page, "() => !!document.querySelector('article.chapter-text .verse')")
        _wait_hidden(page, "() => window.tabHistory.shownPath() === '/ps/119' && Math.abs(window.scrollY - 1500) <= 50")
        page.wait_for_timeout(800)   # 스크롤을 따라 절을 적는 처리(0.5초 뒤)가 실행됐다면 지났을 시간
        assert page.evaluate(read) == before
    finally:
        ctx.close()


def test_plain_reload_forgets_the_verse_being_read(browser):
    """손으로 한 새로 고침은 장의 맨 위로 열리므로(ADR-090 §4) 절을 지운다."""
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA)
    ctx.add_init_script(_NO_NUDGE)
    page = ctx.new_page()
    try:
        _open_chapter(page)
        _scroll_to(page, 1500)
        page.wait_for_function("() => (JSON.parse(localStorage.getItem('bible-last-read') || 'null') || {}).verse > 1")
        page.reload()
        page.wait_for_selector("article.chapter-text .verse")
        page.wait_for_function("() => window.tabHistory.shownPath() === '/ps/119'")
        assert page.evaluate("() => JSON.parse(localStorage.getItem('bible-last-read')).verse") is None
    finally:
        ctx.close()


def test_update_reload_is_not_a_visit_for_the_install_guide(browser):
    """업데이트로 다시 불러온 화면은 설치 안내의 방문으로 세지 않고, 안내 창도 열지 않는다. 사용자가 없는 사이에 열리지 않게 한다."""
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA)
    page = ctx.new_page()
    state = "() => JSON.parse(localStorage.getItem('bible-install-nudge') || 'null')"
    try:
        page.goto(f"{BASE}/settings")
        page.wait_for_selector(".settings-view .settings-section")
        # 첫 방문을 센 뒤에 다시 불러온다. 안내는 두 번째 방문에 열린다
        page.wait_for_function(f"() => {{ const s = ({state})(); return !!s && s.visits === 1 && s.nextShow === 2; }}")
        _update_reload(page)
        page.wait_for_selector(".settings-view .settings-section")
        page.wait_for_timeout(2_500)   # 방문은 첫 화면을 그린 뒤 한가할 때 세고, 안내는 그 1.5초 뒤에 열린다
        assert page.evaluate(state)["visits"] == 1
        assert page.locator("#install-modal").is_hidden()
        # 손으로 한 새로 고침은 방문이다
        page.reload()
        page.wait_for_selector(".settings-view .settings-section")
        page.wait_for_function(f"() => ({state})().visits === 2")
        page.locator("#install-modal").wait_for(state="visible", timeout=4_000)
    finally:
        ctx.close()


# 이 페이지를 서비스 워커가 이미 맡고 있는 것으로 보이게 한다. e2e의 컨텍스트는 서비스 워커를 막아 `controller`가 늘 `null`이다.
_SW_CONTROLLED_STUB = """
Object.defineProperty(navigator.serviceWorker, 'controller', { configurable: true, get() { return {}; } });
"""


@pytest.mark.parametrize("controlled", [True, False])
def test_first_takeover_reload_is_not_an_update_reopen(browser, controlled):
    """서비스 워커가 페이지를 처음 맡을 때(첫 방문) 그 빌드를 알 수 없으면(여기서는 `controller`가 없다) 앱은 화면을 다시 불러오고 보던 자리를
    되살린다. 같은 빌드면 다시 불러오지 않는 것은 test_first_visit.py가 본다. 다시 연 화면은 사용자가 방금 연 화면이라 업데이트로 다시 연 화면으로 다루지 않는다: 런치 스크린이 전처럼 옅어지고 설치 안내의 방문으로 센다. 이미 맡고 있던
    서비스 워커가 바뀔 때만 업데이트다."""
    ctx = _mobile(browser, _SW_NONE_STUB, _SW_CONTROLLED_STUB if controlled else "")
    page = ctx.new_page()
    try:
        _open_chapter(page)
        page.wait_for_function("() => typeof window.checkForUpdates === 'function'")
        _scroll_to(page, 1500)
        with page.expect_navigation():
            page.evaluate("() => navigator.serviceWorker.dispatchEvent(new Event('controllerchange'))")
        page.wait_for_selector("article.chapter-text .verse")
        assert page.evaluate("() => window.tabHistory.reopenedForUpdate()") is controlled
        _wait_scroll_near(page, 1500)
    finally:
        ctx.close()


# 이 페이지를 불러온 횟수를 sessionStorage의 '__loads'에 센다. 다시 불러왔는지 본다. 업데이트가 적은 기억은 탭 기억이 읽고 지우므로,
# 그 전에 '__restore'로 옮겨 둔다.
_COUNT_LOADS = """
(() => {
    sessionStorage.setItem('__loads', String(+(sessionStorage.getItem('__loads') || 0) + 1));
    const saved = sessionStorage.getItem('bible-update-restore');
    if (saved) sessionStorage.setItem('__restore', saved);
})();
"""


def _loads(page):
    return page.evaluate("() => +sessionStorage.getItem('__loads')")


def _written(page):
    """다시 불러오기 직전에 적은 기억의 갈래: 되살리는가, 방문을 보냈는가, 사용자가 방금 연 페이지인가."""
    data = json.loads(page.evaluate("() => sessionStorage.getItem('__restore')"))
    return {k: data[k] for k in ("restore", "seen", "first")}


def test_switch_while_the_first_screen_opens_reloads(browser):
    """첫 화면을 받는 중에 서비스 워커가 바뀌어도(다른 탭에서 알림의 단추를 누름) 이 탭은 다시 불러온다. 그러지 않으면 옛 앱이 새
    서비스 워커 아래에 남아, 나중에 여는 화면의 모듈을 새 빌드로 받는다. 이 화면은 사용자가 방금 연 화면이라 업데이트로 다시 연 화면으로
    다루지 않는다(ADR-067 §4)."""
    ctx = _mobile(browser, _SW_NONE_STUB, _SW_CONTROLLED_STUB, _SLOW_CHAPTER, _COUNT_LOADS)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/john/4")
        page.wait_for_selector("article.chapter-text .verse")
        page.evaluate("() => sessionStorage.setItem('__slow', 'john-3')")
        page.goto(f"{BASE}/john/3", wait_until="domcontentloaded")
        page.wait_for_function("() => typeof window.routeSeq === 'function' && window.routeSeq() >= 1")
        assert page.locator("article.chapter-text .verse").count() == 0     # 아직 받는 중
        with page.expect_navigation(timeout=5_000):
            page.evaluate("() => navigator.serviceWorker.dispatchEvent(new Event('controllerchange'))")
        page.wait_for_selector("article.chapter-text .verse", timeout=10_000)
        assert _path(page) == "/john/3"
        assert _loads(page) == 3
        assert _written(page) == {"restore": False, "seen": False, "first": True}
        assert page.evaluate("() => window.tabHistory.reopenedForUpdate()") is False
    finally:
        ctx.close()


def test_switch_while_a_reopened_screen_opens_keeps_its_restore(browser):
    """업데이트로 다시 연 화면을 받는 중에 서비스 워커가 또 바뀌면 다시 불러오고, 처음 업데이트 전의 자리를 되살린다. 업데이트로 다시 연
    화면이라는 것도 잇는다."""
    ctx = _mobile(browser, _SW_NONE_STUB, _SW_CONTROLLED_STUB, _SLOW_CHAPTER, _COUNT_LOADS)
    page = ctx.new_page()
    try:
        _open_chapter(page, "/john/3")
        page.wait_for_function("() => typeof window.checkForUpdates === 'function'")
        _scroll_to(page, 2500)
        page.evaluate("() => sessionStorage.setItem('__slow', 'john-3')")
        with page.expect_navigation():
            page.evaluate("() => navigator.serviceWorker.dispatchEvent(new Event('controllerchange'))")
        page.wait_for_function("() => typeof window.routeSeq === 'function' && window.routeSeq() >= 1")
        assert page.locator("article.chapter-text .verse").count() == 0     # 아직 받는 중
        with page.expect_navigation(timeout=5_000):
            page.evaluate("() => navigator.serviceWorker.dispatchEvent(new Event('controllerchange'))")
        page.wait_for_selector("article.chapter-text .verse", timeout=10_000)
        assert _loads(page) == 3
        assert _written(page) == {"restore": True, "seen": True, "first": False}
        assert page.evaluate("() => window.tabHistory.reopenedForUpdate()") is True
        _wait_scroll_near(page, 2500)
    finally:
        ctx.close()


# sessionStorage에 '__switch_early'가 있으면 서비스 워커가 바뀐 것을 그 페이지에서 한 번 흉내 낸다. "before-app"은 문서를 다 읽고 모듈
# 스크립트를 실행하기 전이다(`readystatechange`로 `interactive`가 될 때. app.js가 처리기를 등록하기 전이고, pre-fetch.js가 적어 둔다).
# "before-route"는 app.js가 실행된 뒤 첫 라우트가 시작하기 전이다(DOMContentLoaded. 이 스크립트의 처리기가 app.js의 것보다 먼저 등록된다).
def _switch_early(moment):
    hook = ("document.addEventListener('readystatechange', () => { if (document.readyState === 'interactive') fire(); });"
            if moment == "before-app" else "document.addEventListener('DOMContentLoaded', fire);")
    return """
(() => {
    const fire = () => {
        if (sessionStorage.getItem('__switch_early') !== '1') return;
        sessionStorage.removeItem('__switch_early');
        navigator.serviceWorker.dispatchEvent(new Event('controllerchange'));
    };
    %s
})();
""" % hook


def test_switch_before_the_app_runs_reloads(browser):
    """app.js가 실행되기 전(앞의 모듈을 받는 동안)에 서비스 워커가 바뀌어도 다시 불러온다. 처리기를 등록하기 전이라 사건을 놓치므로
    pre-fetch.js가 적어 둔 것을 app.js가 보고 바로 다시 불러온다. 사용자가 방금 연 화면이다."""
    ctx = _mobile(browser, _SW_NONE_STUB, _SW_CONTROLLED_STUB, _switch_early("before-app"), _COUNT_LOADS)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/john/4")
        page.wait_for_selector("article.chapter-text .verse")
        page.evaluate("() => sessionStorage.setItem('__switch_early', '1')")
        page.goto(f"{BASE}/john/3")
        page.wait_for_function("() => +sessionStorage.getItem('__loads') === 3 && !!window.tabHistory", timeout=10_000)
        page.wait_for_selector("article.chapter-text .verse")
        assert _path(page) == "/john/3"
        assert _written(page) == {"restore": False, "seen": False, "first": True}
        assert page.evaluate("() => window.tabHistory.reopenedForUpdate()") is False
    finally:
        ctx.close()


@pytest.mark.parametrize("moment", ["before-app", "before-route"])
def test_switch_before_a_reopened_screen_starts_keeps_its_scroll(browser, moment):
    """업데이트로 다시 연 페이지에서 첫 화면을 그리기 시작하기도 전에 서비스 워커가 또 바뀌어도, 이어 온 스크롤 기억을 아직 그리지 않은
    화면의 스크롤(0)로 덮지 않는다."""
    ctx = _mobile(browser, _SW_NONE_STUB, _SW_CONTROLLED_STUB, _switch_early(moment), _COUNT_LOADS)
    page = ctx.new_page()
    try:
        _open_chapter(page, "/john/3")
        page.wait_for_function("() => typeof window.checkForUpdates === 'function'")
        _scroll_to(page, 2500)
        page.evaluate("() => sessionStorage.setItem('__switch_early', '1')")
        with page.expect_navigation():
            page.evaluate("() => navigator.serviceWorker.dispatchEvent(new Event('controllerchange'))")
        page.wait_for_function("() => +sessionStorage.getItem('__loads') === 3 && !!window.tabHistory", timeout=10_000)
        page.wait_for_selector("article.chapter-text .verse")
        assert _written(page) == {"restore": True, "seen": True, "first": False}
        assert page.evaluate("() => window.tabHistory.reopenedForUpdate()") is True
        _wait_scroll_near(page, 2500)
    finally:
        ctx.close()


def test_app_opens_where_reading_the_service_worker_throws(browser):
    """`navigator.serviceWorker`를 읽으면 예외가 나는 문서(샌드박스 문서 등)에서도 첫 화면을 그리고, 첫 화면 뒤의 시작 작업도 이어 간다.
    서비스 워커가 바뀌는 것을 듣는 처리기는 첫 라우트보다 먼저 등록하므로, 그 예외가 앱의 시작을 막으면 안 된다. 시작 작업에서는 서비스
    워커 등록 뒤의 일(매니페스트 확인 등)을 건너뛰면 안 된다."""
    ctx = _mobile(browser, """
        Object.defineProperty(Navigator.prototype, 'serviceWorker', { configurable: true, get() { throw new DOMException('blocked', 'SecurityError'); } });
    """)
    page = ctx.new_page()
    try:
        with page.expect_request(lambda r: "/data/bible-manifest" in r.url, timeout=10_000):
            _open_chapter(page, "/john/3")
        assert _path(page) == "/john/3"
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


def _navigate(page, path):
    """앱 안의 링크처럼 옮기고(PUSH) 그 화면을 다 그릴 때까지 기다린다."""
    page.evaluate("(p) => window.navigate(p)", path)
    page.wait_for_function("(p) => window.tabHistory.shownPath() === p", arg=path)


def test_restore_keeps_each_tabs_screen_after_many_other_screens(browser):
    """성서 탭의 긴 장을 1500px까지 읽고 캘린더 탭에서 전례독서 55곳을 본 뒤 업데이트해도, 성서 탭으로 가면 그 자리다. 기억은 50개까지만
    적지만 탭마다의 마지막 화면은 늘 남긴다(ADR-031 §6, 코드 리뷰 2026-12-03)."""
    ctx = _mobile(browser)
    page = ctx.new_page()
    try:
        _open_chapter(page)
        _scroll_to(page, 1500)
        _tab(page, "calendar")
        page.wait_for_function("() => window.tabHistory.shownPath().startsWith('/calendar')")
        for i in range(55):
            day = f"2027-{1 + i // 28:02d}-{1 + i % 28:02d}"
            page.evaluate("(p) => window.navigate(p)", f"/lectionary/{day}")
            page.wait_for_function("(d) => window.tabHistory.shownPath().startsWith('/lectionary/' + d)", arg=day)
        _open_settings_from_home(page)
        with page.expect_navigation():
            page.evaluate("() => { window.tabHistory.saveForUpdate(); location.reload(); }")
        page.wait_for_selector(".settings-view")
        _tab(page, "bible")
        page.wait_for_function(f"() => location.pathname === '{LONG_CHAPTER}'")
        page.wait_for_selector("article.chapter-text .verse")
        _wait_scroll_near(page, 1500)
    finally:
        ctx.close()


def test_restore_keeps_the_most_recently_used_screens(browser):
    """50개를 넘으면 가장 최근에 쓴 화면을 남긴다. 다시 찾은 화면은 처음 본 때가 아니라 다시 본 때로 센다(떠날 때 `onRouteStart`가,
    업데이트 때 보이는 화면은 `saveForUpdate`가 다시 넣는다)."""
    ctx = _mobile(browser)
    page = ctx.new_page()
    try:
        _open_chapter(page, "/john/1")
        for c in range(1, 50):
            _navigate(page, f"/gen/{c}")
        _navigate(page, "/john/1")
        _scroll_to(page, 600)
        _navigate(page, "/gen/50")
        _navigate(page, "/exo/1")      # 성서 탭의 마지막 화면. /john/1은 탭의 마지막 화면이 아니다
        page.evaluate("() => window.tabHistory.saveForUpdate()")
        snap = page.evaluate("() => JSON.parse(sessionStorage.getItem('bible-update-restore'))")
        keys = [k for k, _ in snap["scroll"]]
        assert len(keys) == 50, keys
        assert "/john/1" in keys, keys
        assert "/gen/1" not in keys and "/gen/2" not in keys, keys
        # 보이는 화면은 가장 최근에 쓴 것으로 적는다. 다시 불러온 화면은 이 차례로 기억을 이어 받아 다음 업데이트 때도 최근 것을 남긴다
        _navigate(page, "/gen/50")
        page.evaluate("() => window.tabHistory.saveForUpdate()")
        snap = page.evaluate("() => JSON.parse(sessionStorage.getItem('bible-update-restore'))")
        assert [k for k, _ in snap["scroll"]][-2:] == ["/exo/1", "/gen/50"], snap["scroll"][-3:]
    finally:
        ctx.close()


# 장 JSON을 늦게 내는 기기. sessionStorage에 '__slow'로 적은 장을 2.5초 늦게 받는다.
_SLOW_CHAPTER = """
(() => {
    const plain = window.fetch.bind(window);
    window.fetch = function(input, init) {
        const url = String((input && input.url) || input);
        const slow = sessionStorage.getItem('__slow');
        if (slow && url.endsWith('/bible/' + slow + '.json')) return new Promise((r) => setTimeout(r, 2500)).then(() => plain(input, init));
        return plain(input, init);
    };
})();
"""


def test_restore_is_dropped_when_a_link_is_followed_before_the_screen_opens(browser):
    """업데이트로 다시 불러온 화면을 받는 동안 다른 장으로 가는 링크를 누르면, 그 장은 링크로 간 것이라 기억한 스크롤을 되살리지
    않는다(ADR-031 §1). 되살리기는 다시 연 주소의 첫 화면에만 쓴다."""
    ctx = _mobile(browser, _SLOW_CHAPTER)
    page = ctx.new_page()
    try:
        _open_chapter(page, "/john/4")
        _scroll_to(page, 2500)
        _navigate(page, "/john/3")
        page.evaluate("() => sessionStorage.setItem('__slow', 'john-3')")
        with page.expect_navigation():
            page.evaluate("() => { window.tabHistory.saveForUpdate(); location.reload(); }")
        page.wait_for_function("() => typeof window.navigate === 'function' && window.routeSeq() >= 1")
        page.evaluate("() => window.navigate('/john/4')")
        page.wait_for_function("() => window.tabHistory.shownPath() === '/john/4'")
        page.wait_for_selector("article.chapter-text .verse")
        page.wait_for_timeout(3_000)     # 늦게 끝난 /john/3이 무엇도 바꾸지 않는지
        assert _path(page) == "/john/4"
        assert page.evaluate("() => window.scrollY") < 50
    finally:
        ctx.close()


def test_restore_keeps_the_reopened_screens_memory_when_another_tab_is_opened_first(browser):
    """업데이트로 다시 불러온 화면을 받는 동안 다른 화면으로 가도, 다시 연 주소의 이어 온 스크롤 기억은 남는다. 아직 아무것도 그리지
    않은 화면의 스크롤(0)로 덮지 않는다(ADR-067 §4, 코드 리뷰 2026-12-03)."""
    ctx = _mobile(browser, _SLOW_CHAPTER)
    page = ctx.new_page()
    try:
        _open_chapter(page, "/john/3")
        _scroll_to(page, 2500)
        page.evaluate("() => sessionStorage.setItem('__slow', 'john-3')")
        with page.expect_navigation():
            page.evaluate("() => { window.tabHistory.saveForUpdate(); location.reload(); }")
        page.wait_for_function("() => typeof window.navigate === 'function' && window.routeSeq() >= 1")
        page.evaluate("() => window.navigate('/settings')")
        page.wait_for_function("() => window.tabHistory.shownPath() === '/settings'")
        assert page.evaluate("() => window.tabHistory._scrollMemory.get('/john/3')") == pytest.approx(2500, abs=2)
        assert page.evaluate("() => window.tabHistory.lastPath('bible')") == "/john/3"
    finally:
        ctx.close()


def test_update_while_the_same_screen_redraws_still_restores(browser):
    """같은 주소를 다시 그리는 중에(동기화로 받은 설정, 화면 크기) 새 버전으로 바뀌어도 보던 자리를 되살린다. 링크로 간 곳이
    아니다(코드 리뷰 2026-12-03)."""
    ctx = _mobile(browser, _SW_NONE_STUB, _SLOW_CHAPTER)
    page = ctx.new_page()
    try:
        _open_chapter(page, "/john/3")
        page.wait_for_function("() => typeof window.checkForUpdates === 'function'")
        _scroll_to(page, 2500)
        with page.expect_navigation():
            page.evaluate("""() => {
                const seq = window.routeSeq();
                window.route();                      // 같은 주소를 다시 그리기 시작한다
                if (window.routeSeq() === seq) throw new Error('route did not start');
                navigator.serviceWorker.dispatchEvent(new Event('controllerchange'));
            }""")
        page.wait_for_selector("article.chapter-text .verse", timeout=10_000)
        _wait_scroll_near(page, 2500)
    finally:
        ctx.close()


def test_restore_survives_a_redraw_of_the_reopened_screen(browser):
    """업데이트로 다시 연 화면을 받는 동안 같은 주소를 다시 그리는 라우트가 시작해도(화면 크기가 바뀜) 보던 자리를 되살린다. 링크로 간
    것이 아니다(코드 리뷰 2026-12-03)."""
    ctx = _mobile(browser, _SLOW_CHAPTER)
    page = ctx.new_page()
    try:
        _open_chapter(page, "/john/3")
        _scroll_to(page, 2500)
        page.evaluate("() => sessionStorage.setItem('__slow', 'john-3')")
        with page.expect_navigation():
            page.evaluate("() => { window.tabHistory.saveForUpdate(); location.reload(); }")
        page.wait_for_function("() => typeof window.route === 'function' && window.routeSeq() >= 1")
        assert page.locator("article.chapter-text .verse").count() == 0     # 아직 받는 중
        page.evaluate("() => { window.route(); }")
        page.wait_for_selector("article.chapter-text .verse", timeout=10_000)
        _wait_scroll_near(page, 2500)
    finally:
        ctx.close()


def test_update_while_a_link_opens_does_not_restore_the_new_address(browser):
    """링크로 다른 장을 받는 동안 새 버전으로 바뀌면, 다시 연 그 장은 링크로 간 곳이라 전에 기억한 스크롤을 되살리지 않는다. 탭 기억과
    스크롤 기억은 잇는다."""
    ctx = _mobile(browser, _SW_NONE_STUB, _SLOW_CHAPTER)
    page = ctx.new_page()
    try:
        _open_chapter(page, "/john/4")
        page.wait_for_function("() => typeof window.checkForUpdates === 'function'")
        _scroll_to(page, 2500)
        _navigate(page, "/john/3")
        _scroll_to(page, 800)
        page.evaluate("() => sessionStorage.setItem('__slow', 'john-4')")
        page.evaluate("() => window.navigate('/john/4')")
        page.wait_for_function("() => location.pathname === '/john/4'")
        with page.expect_navigation():
            page.evaluate("() => navigator.serviceWorker.dispatchEvent(new Event('controllerchange'))")
        page.wait_for_function("() => window.tabHistory && window.tabHistory.shownPath() === '/john/4'", timeout=10_000)
        page.wait_for_selector("article.chapter-text .verse")
        page.wait_for_timeout(800)
        assert page.evaluate("() => window.scrollY") < 50
        # 기억은 이었다: 떠난 /john/3의 자리가 있다
        assert page.evaluate("() => window.tabHistory._scrollMemory.get('/john/3')") == pytest.approx(800, abs=2)
    finally:
        ctx.close()


def test_update_while_going_back_restores_the_screen_gone_back_to(browser):
    """뒤로 가기로 앞 장을 받는 동안 새 버전으로 바뀌면, 다시 연 그 장은 뒤로 가서 온 곳이라 기억한 스크롤을 되살린다. 링크로 간 곳과
    다르다(ADR-031 §1, 코드 리뷰 2026-12-03)."""
    ctx = _mobile(browser, _SW_NONE_STUB, _SLOW_CHAPTER)
    page = ctx.new_page()
    try:
        _open_chapter(page, "/john/4")
        page.wait_for_function("() => typeof window.checkForUpdates === 'function'")
        _scroll_to(page, 2500)
        _navigate(page, "/john/3")
        page.evaluate("() => sessionStorage.setItem('__slow', 'john-4')")
        page.evaluate("() => history.back()")
        page.wait_for_function("() => location.pathname === '/john/4' && window.tabHistory.shownPath() === '/john/3'")
        with page.expect_navigation():
            page.evaluate("() => navigator.serviceWorker.dispatchEvent(new Event('controllerchange'))")
        page.wait_for_function("() => window.tabHistory && window.tabHistory.shownPath() === '/john/4'", timeout=10_000)
        page.wait_for_selector("article.chapter-text .verse")
        _wait_scroll_near(page, 2500)
    finally:
        ctx.close()


_TOP_ROW_DATE = """() => {
    const head = document.querySelector('.cal-week');
    const t = getComputedStyle(document.querySelector('main#app')).transform;
    const push = t && t !== 'none' ? new DOMMatrixReadOnly(t).m42 : 0;
    const line = parseFloat(getComputedStyle(head).top) + push + head.getBoundingClientRect().height;
    const row = [...document.querySelectorAll('li[data-date]')].find((li) => li.getBoundingClientRect().bottom > line + 8);
    return row && row.dataset.date;
}"""


def test_update_reload_opens_the_calendar_list_at_its_top_row(browser):
    """캘린더 목록은 자리를 스크롤 값이 아니라 주소(맨 위 줄의 날짜)로 잇는다. 스크롤한 뒤 주소에 적기 전에 새 버전으로 바뀌어도(알림의
    단추, 돌아와 스크롤한 뒤) 다시 연 목록의 맨 위 줄은 그 줄이다(ADR-067 §4, ADR-038 §2)."""
    ctx = _mobile(browser, _SW_NONE_STUB)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/calendar/list")
        page.wait_for_selector("li[data-date]")
        page.wait_for_function("() => typeof window.checkForUpdates === 'function'")
        page.wait_for_timeout(500)
        start = page.evaluate(_TOP_ROW_DATE)
        # 스크롤이 멈추면 목록이 맨 위 줄을 주소에 적는다. 그 전에(같은 태스크 안에서) 새 버전으로 바뀐다
        with page.expect_navigation():
            before = page.evaluate(f"""() => {{
                window.scrollBy({{ top: 4000, behavior: 'instant' }});
                const top = ({_TOP_ROW_DATE})();
                const path = location.pathname;
                navigator.serviceWorker.dispatchEvent(new Event('controllerchange'));
                return {{ top, path }};
            }}""")
        top = before["top"]
        assert top and top > start, (start, before)
        assert before["path"] == "/calendar/list", before       # 주소에 아직 적지 않았다
        page.wait_for_selector("li[data-date]")
        page.wait_for_timeout(800)
        assert _path(page) == f"/calendar/list/{top}"
        assert page.evaluate(_TOP_ROW_DATE) == top
        assert page.evaluate("() => window.tabHistory.lastPath('calendar')") == f"/calendar/list/{top}"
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


def test_auto_update_shows_no_dialog_and_switches_when_hidden(browser):
    """새 버전이 기다려도 알림이 없고, 보이는 동안에는 바꾸지 않는다. 가려지면 바꿔 달라고 한다."""
    ctx, page = _waiting_page(browser)
    try:
        page.wait_for_timeout(2_500)
        assert page.locator("#update-modal:not([hidden])").count() == 0
        assert _sent(page) == []
        assert _ask_idle(page) == {"idle": False}
        announced = page.evaluate("() => document.getElementById('a11y-announce').textContent")
        _hide(page)
        assert _sent(page) == ["SKIP_WAITING_IF_IDLE"]
        assert _ask_idle(page) == {"idle": True}
        # 알리지 않는다: 알림도, 화면 읽기 프로그램에 새로 알리는 말도 없다
        page.wait_for_timeout(300)
        assert page.locator("#update-modal:not([hidden])").count() == 0
        assert page.evaluate("() => document.getElementById('a11y-announce').textContent") == announced
    finally:
        ctx.close()


def test_auto_update_switches_at_once_when_found_while_hidden(browser):
    """가려진 동안 새 버전을 찾으면 그때 바꿔 달라고 한다. 직접 확인한 것이라 알림도 준비한다(새 버전을 묻는 GET_VERSION)."""
    ctx, page = _waiting_page(browser)
    try:
        page.evaluate("() => { window.__vis = 'hidden'; }")
        page.evaluate("() => window.checkForUpdates()")
        assert _sent(page) == ["SKIP_WAITING_IF_IDLE", "GET_VERSION"]
    finally:
        ctx.close()


def _select_verse(page):
    page.evaluate("() => enterVerseSelectMode('john', 3)")
    page.wait_for_selector("#verse-select-bar:not([hidden])")
    page.click("#v16")
    page.wait_for_selector("article.chapter-text .verse-selected")


def _open_bookmark_list(page):
    # 제목 줄의 목록 단추가 여는 북마크 목록도 열린 창이다(ADR-096 §5)
    page.locator(".title-bookmark-btn").click()
    page.wait_for_selector("#bookmark-drawer", state="visible")


def _open_chapter_picker(page):
    # 작은 화면의 장 고르기 판은 뒤를 막지 않는 판이다. 이것도 열린 창으로 센다
    page.locator(".title-picker-btn").click()
    page.wait_for_selector(".chapter-popover:not([hidden])")


def _audio_playing(page):
    # 오디오 바의 가짜 재생 대신 앱이 읽는 창구를 바꾼다. 판정 자체는 유닛(app.test.js)이 본다
    page.evaluate("() => { window.getCurrentAudio = () => ({ paused: false, currentTime: 42, ended: false }); }")


def _type_search(page):
    # 작은 화면의 검색 화면 위쪽 입력칸에 쓰고 찾지 않았다
    page.evaluate("() => window.navigate('/search')")
    page.wait_for_selector("#search-inpage-input")
    page.fill("#search-inpage-input", "사랑")


def _open_note_tooltip(page):
    page.evaluate("() => window.navigate('/1kgs/5')")
    page.wait_for_selector(".note-anchor:not(.note-anchor--variant)")
    page.locator(".note-anchor:not(.note-anchor--variant)").first.click()
    page.wait_for_selector("#note-tooltip:not([hidden])")


_BOOKMARK = {"type": "bookmark", "id": "bm-root", "bookId": "gen", "chapter": 1, "label": "창세기 1장", "verseSpec": "all"}


def _open_list_menu(page):
    page.evaluate("() => window.openBookmarkDrawer(null, null)")
    page.wait_for_selector("#bookmark-drawer", state="visible")
    page.locator("#bookmark-drawer-actions .title-action-btn[aria-label='더 보기']").click()


def _select_bookmark(page):
    # 북마크 목록의 선택 모드에서 하나를 골랐다
    page.evaluate(f"() => window.syncStoreV2.saveBookmarks({json.dumps([_BOOKMARK])})")
    _open_list_menu(page)
    page.wait_for_selector(".title-action-menu:not([hidden])")
    page.get_by_role("menuitem", name="선택", exact=True).click()
    page.wait_for_selector("#bm-select-bar:not([hidden])")
    page.locator("li.bm-bookmark[data-id='bm-root'] .bm-bookmark-row").click()
    page.wait_for_selector("li.bm-bookmark[data-id='bm-root'] .bm-select-circle.is-selected")


def _open_file_picker(page):
    """북마크 「⋯」 메뉴의 「가져오기」로 파일 고르는 창을 연다. 창은 Playwright가 붙잡아 둔다(고르거나 취소하기 전). 스크립트로 입력을
    누르면 브라우저가 창을 열지 않고 곧 `cancel`을 보내, 열려 있는 동안을 볼 수 없다."""
    _open_list_menu(page)
    page.wait_for_selector(".title-action-menu:not([hidden])")
    with page.expect_file_chooser() as chooser:
        page.get_by_role("menuitem", name="가져오기", exact=True).click()
    page.wait_for_selector(".title-action-menu", state="hidden")
    return chooser.value


@pytest.mark.parametrize("busy", [_select_verse, _open_bookmark_list, _open_chapter_picker, _audio_playing, _type_search,
                                  _open_note_tooltip, _select_bookmark, _open_file_picker],
                         ids=["verse-selected", "dialog-open", "drop-panel-open", "audio-playing", "search-typed",
                              "note-tooltip", "bookmark-select-mode", "file-picker"])
def test_auto_update_waits_while_something_is_in_progress(browser, busy):
    """절을 골라 두었거나, 창(노트 풍선 포함)이 열려 있거나, 오디오가 재생 중이거나, 검색칸에 찾지 않은 글이 있거나, 북마크를 고르는
    중이면 가려져도 바꿔 달라고 하지 않고, 묻는 서비스 워커에도 바꾸면 안 된다고 답한다(ADR-067 §2)."""
    ctx, page = _waiting_page(browser)
    try:
        busy(page)
        _hide(page)
        assert _sent(page) == []
        assert _ask_idle(page) == {"idle": False}
    finally:
        ctx.close()


@pytest.mark.parametrize("ending", ["cancel", "change", "pointerdown"])
def test_auto_update_goes_on_after_the_file_picker_closes(browser, ending):
    """파일 고르는 창이 닫히면(고름, 취소, 취소 사건이 없는 브라우저에서는 그 뒤의 첫 누름) 다시 가려질 때 바꿔 달라고 한다."""
    ctx, page = _waiting_page(browser)
    try:
        chooser = _open_file_picker(page)
        _hide(page)
        assert _sent(page) == []
        _show(page)
        if ending == "pointerdown":
            page.evaluate("() => window.dispatchEvent(new Event('pointerdown'))")
        elif ending == "cancel":
            page.evaluate("() => document.getElementById('bm-import-input').dispatchEvent(new Event('cancel'))")
        else:
            chooser.set_files({"name": "bookmarks.json", "mimeType": "application/json", "buffer": b"not json"})
        page.wait_for_function("() => !document.body.classList.contains('file-picker-open')")
        if ending != "change":      # 고른 파일은 가져오기 창이나 안내를 띄운다. 그것은 따로 막는다
            page.evaluate("() => window.closeBookmarkDrawer()")   # 창을 연 북마크 목록도 열린 창이라 막는다
            page.wait_for_selector("#bookmark-drawer", state="hidden")
            _hide(page)
            assert _sent(page) == ["SKIP_WAITING_IF_IDLE"]
    finally:
        ctx.close()


def test_auto_update_paused_audio_does_not_wait(browser):
    """중간에 멈춘 오디오는 막지 않는다. 그 자리는 기기에 저장되어 다시 불러온 뒤에도 그 자리다(ADR-067 §2)."""
    ctx, page = _waiting_page(browser)
    try:
        page.evaluate("() => { window.getCurrentAudio = () => ({ paused: true, currentTime: 42, ended: false }); }")
        _hide(page)
        assert _sent(page) == ["SKIP_WAITING_IF_IDLE"]
        assert _ask_idle(page) == {"idle": True}
    finally:
        ctx.close()


def test_auto_update_search_typed_then_searched_does_not_wait(browser):
    """검색칸에 쓴 글을 찾았으면 더는 막지 않는다. 찾은 글은 주소에 있다."""
    ctx, page = _waiting_page(browser)
    try:
        _type_search(page)
        page.press("#search-inpage-input", "Enter")
        page.wait_for_function("() => window.tabHistory.shownPath().startsWith('/search?q=')")
        _hide(page)
        assert _ask_idle(page) == {"idle": True}
    finally:
        ctx.close()


def test_auto_update_closed_settings_popover_does_not_wait(browser):
    """큰 화면의 설정 팝오버에서 ⓘ 설명을 펼친 채 Esc로 팝오버를 닫으면, 그 설명은 다음에 열 때까지 문서에 남지만 보이지 않으므로
    막지 않는다. 보이는 것만 막는다(ADR-092 §3)."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE + _VISIBILITY_STUB + _SW_WAITING_STUB)
    page = ctx.new_page()
    try:
        _open_chapter(page, "/john/3")
        page.wait_for_function("() => typeof window.checkForUpdates === 'function'")
        pop = open_settings(page)
        pop.get_by_role("button", name="자동 업데이트 안내").click()
        page.wait_for_selector(".settings-popover .settings-drive-info-row:not([hidden])")
        page.keyboard.press("Escape")
        page.wait_for_selector(".settings-popover", state="hidden")
        assert page.locator(".settings-drive-info-row:not([hidden])").count() >= 1   # 문서에는 남아 있다
        _hide(page)
        assert _sent(page) == ["SKIP_WAITING_IF_IDLE"]
        assert _ask_idle(page) == {"idle": True}
    finally:
        ctx.close()


@pytest.mark.parametrize("auto", ["on", "off"])
def test_install_finishing_while_open_follows_the_setting(browser, auto):
    """앱을 쓰는 동안 설치가 끝나 새 버전이 기다리게 되면(statechange) 켬은 알리지 않고, 이미 가려져 있으면 그때 바꿔 달라고 한다.
    끔은 업데이트 알림을 띄운다."""
    ctx = _mobile(browser, _VISIBILITY_STUB, _SW_INSTALLING_STUB, AUTO_OFF if auto == "off" else "")
    page = ctx.new_page()
    try:
        _open_chapter(page, "/john/3")
        page.wait_for_function("() => typeof window.__finishInstall === 'function' && typeof window.checkForUpdates === 'function'")
        if auto == "on":
            page.evaluate("() => window.__finishInstall()")
            page.wait_for_timeout(2_000)
            assert page.locator("#update-modal:not([hidden])").count() == 0
            assert _sent(page) == []
            _hide(page)
            assert _sent(page) == ["SKIP_WAITING_IF_IDLE"]
        else:
            page.evaluate("() => window.__finishInstall()")
            page.wait_for_selector("#update-modal:not([hidden])", timeout=5_000)
            _hide(page)
            assert "SKIP_WAITING_IF_IDLE" not in _sent(page)
    finally:
        ctx.close()


def test_install_finishing_while_hidden_asks_at_once(browser):
    """가려진 동안 설치가 끝나면 그때 바꿔 달라고 한다. 버전을 묻지 않는다(알림을 띄우지 않는다)."""
    ctx = _mobile(browser, _VISIBILITY_STUB, _SW_INSTALLING_STUB)
    page = ctx.new_page()
    try:
        _open_chapter(page, "/john/3")
        page.wait_for_function("() => typeof window.__finishInstall === 'function' && typeof window.checkForUpdates === 'function'")
        _hide(page)
        assert _sent(page) == []
        page.evaluate("() => window.__finishInstall()")
        assert _sent(page) == ["SKIP_WAITING_IF_IDLE"]
    finally:
        ctx.close()


def test_required_update_applies_a_worker_that_finishes_installing_later(browser):
    """데이터 형식 때문에 업데이트해야 하는데 새 서비스 워커가 아직 설치 중이면, 설치가 끝나 기다리게 되는 때 자동 업데이트가 켜져
    있어도 바로 SKIP_WAITING을 보낸다(ADR-063 §5, ADR-067 §5). 화면이 보이는 동안이다."""
    ctx = _mobile(browser, _VISIBILITY_STUB, _SW_INSTALLING_STUB)
    page = ctx.new_page()
    try:
        _open_chapter(page, "/john/3")
        page.wait_for_function("() => typeof window.__finishInstall === 'function' && typeof window.checkForUpdates === 'function'")
        page.evaluate("() => window.requireAppUpdate()")
        assert _sent(page) == []
        page.evaluate("() => window.__finishInstall()")
        assert _sent(page) == ["SKIP_WAITING"]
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


# ── 설정 「자동 업데이트」 (ADR-067 §3) ──

INFO_TEXT = "앱을 쓰지 않는 동안 새 버전으로 업데이트합니다. 끄면 새 버전을 알려 줍니다."


def _system(page):
    return page.locator(".settings-view .settings-section", has=page.locator("h2", has_text="시스템"))


def _settings_page(browser, *scripts, width=390):
    ctx = browser.new_context(viewport={"width": width, "height": 800}, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE + "\n".join(scripts))
    page = ctx.new_page()
    page.goto(f"{BASE}/settings")
    page.wait_for_selector(".settings-view .settings-section")
    return ctx, page


def test_auto_update_switch_defaults_on_and_shows_the_manual_check(browser):
    """스위치는 「백업 & 동기화」 다음에 있고 처음에는 켜져 있다. 켜져 있어도 그 아래에 「업데이트」 줄(「지금 확인」)이 보이고(사용자 결정
    2026-12-05), 그다음이 「캐시」다. ⓘ가 설명을 연다."""
    ctx, page = _settings_page(browser, _SW_NONE_STUB)
    try:
        system = _system(page)
        labels = system.locator(".settings-label:visible").all_inner_texts()
        at = labels.index("자동 업데이트")
        assert at == labels.index("백업 & 동기화") + 1
        assert labels[at + 1:at + 3] == ["업데이트", "캐시"]
        switch = system.get_by_role("switch", name="자동 업데이트")
        assert switch.is_checked() is True
        assert system.get_by_role("button", name="업데이트 지금 확인").is_visible()
        assert page.evaluate("() => localStorage.getItem('bible-auto-update')") is None
        system.get_by_role("button", name="자동 업데이트 안내").click()
        assert system.get_by_text(INFO_TEXT, exact=True).is_visible()
    finally:
        ctx.close()


def test_auto_update_switch_off_saves_and_keeps_the_manual_check(browser):
    """끄면 기기에 "0"을 두고, 스위치 줄 아래의 「지금 확인」이 전처럼 확인한다. 다시 켜면 키가 없고 줄은 그대로 보이며, 켠 채로도 확인한다."""
    ctx, page = _settings_page(browser, _SW_NONE_STUB)
    try:
        page.wait_for_function("() => typeof window.checkForUpdates === 'function'")
        system = _system(page)
        switch = system.get_by_role("switch", name="자동 업데이트")
        switch.click()
        assert switch.is_checked() is False
        assert page.evaluate("() => localStorage.getItem('bible-auto-update')") == "0"
        check = system.get_by_role("button", name="업데이트 지금 확인")
        check.wait_for(state="visible")
        check.click()
        page.wait_for_function("() => document.querySelector(\".settings-view button[aria-label='업데이트 지금 확인']\").textContent === '최신 버전'")
        switch.click()
        assert switch.is_checked() is True
        assert check.is_visible()
        assert page.evaluate("() => localStorage.getItem('bible-auto-update')") is None
        # 단추의 글이 「지금 확인」으로 돌아온 뒤(2.5초) 켠 채로 다시 확인한다. 새 버전이 없으면 알림도 없다
        page.wait_for_function("() => document.querySelector(\".settings-view button[aria-label='업데이트 지금 확인']\").textContent === '지금 확인'")
        check.click()
        page.wait_for_function("() => document.querySelector(\".settings-view button[aria-label='업데이트 지금 확인']\").textContent === '최신 버전'")
        assert page.locator("#update-modal:not([hidden])").count() == 0
    finally:
        ctx.close()


def test_auto_update_switch_off_is_kept_on_this_device(browser):
    """끈 값은 이 기기에 남아, 다시 열어도 꺼져 있고 「지금 확인」 줄도 그대로 보인다. 비우기 스크립트(`CLEAR_APP_STORAGE`)는 불러올 때마다
    이 키도 지우므로 쓰지 않고, 설치 안내만 막는다."""
    ctx = browser.new_context(viewport={"width": 390, "height": 800}, user_agent=IPHONE_UA)
    ctx.add_init_script(_SW_NONE_STUB + "try { localStorage.setItem('bible-install-nudge', "
                        "JSON.stringify({ visits: 0, nextShow: 9999, neverShow: true })); } catch (_) {}")
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/settings")
        page.wait_for_selector(".settings-view .settings-section")
        switch = _system(page).get_by_role("switch", name="자동 업데이트")
        assert switch.is_checked() is True
        switch.click()
        page.reload()
        page.wait_for_selector(".settings-view .settings-section")
        assert _system(page).get_by_role("switch", name="자동 업데이트").is_checked() is False
        assert _system(page).get_by_role("button", name="업데이트 지금 확인").is_visible()
    finally:
        ctx.close()


def test_auto_update_switch_with_a_waiting_version_toggles_the_dialog(browser):
    """새 버전이 기다리는 동안 끄면 업데이트 알림이 뜨고, 다시 켜면 알림이 사라지고 다음에 가려질 때 바꿔 달라고 한다."""
    ctx, page = _settings_page(browser, _VISIBILITY_STUB, _SW_WAITING_STUB)
    try:
        page.wait_for_function("() => typeof window.checkForUpdates === 'function'")
        assert page.locator("#update-modal:not([hidden])").count() == 0
        switch = _system(page).get_by_role("switch", name="자동 업데이트")
        switch.click()
        page.wait_for_selector("#update-modal:not([hidden])", timeout=5_000)
        _hide(page)
        assert "SKIP_WAITING_IF_IDLE" not in _sent(page)     # 끈 동안에는 가려져도 바꾸지 않는다(GET_VERSION은 알림이 보낸 것)
        _show(page)
        # 모달이 열린 동안 사람은 뒤의 스위치를 누르지 못한다(다른 탭에서 켠 경우와 같다). DOM으로 누른다
        page.evaluate("() => document.querySelector('.settings-view [data-setting=\"auto-update\"]').click()")
        page.wait_for_selector("#update-modal:not([hidden])", state="detached")
        assert page.evaluate("() => localStorage.getItem('bible-auto-update')") is None
        _hide(page)
        assert [m for m in _sent(page) if m != "GET_VERSION"] == ["SKIP_WAITING_IF_IDLE"]
    finally:
        ctx.close()


def test_auto_update_off_on_during_the_version_question_shows_no_dialog(browser):
    """끈 뒤 알림이 새 버전을 묻는 동안(답하지 않는 가짜 워커는 1.5초) 다시 켜면 알림을 띄우지 않는다."""
    ctx, page = _settings_page(browser, _VISIBILITY_STUB, _SW_WAITING_STUB)
    try:
        page.wait_for_function("() => typeof window.checkForUpdates === 'function'")
        switch = _system(page).get_by_role("switch", name="자동 업데이트")
        switch.click()
        switch.click()
        page.wait_for_timeout(2_500)
        assert page.locator("#update-modal:not([hidden])").count() == 0
    finally:
        ctx.close()


def test_auto_update_desktop_popover_matches(browser):
    """데스크톱의 설정 팝오버도 같다. 켜도 꺼도 「지금 확인」이 보인다."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE + _SW_NONE_STUB)
    page = ctx.new_page()
    try:
        page.goto(BASE)
        page.wait_for_selector("#search-input")
        pop = open_settings(page)
        system = pop.locator(".settings-section", has=page.locator("h2", has_text="시스템"))
        switch = system.get_by_role("switch", name="자동 업데이트")
        assert switch.is_checked() is True
        assert system.get_by_role("button", name="업데이트 지금 확인").is_visible()
        switch.click()
        assert system.get_by_role("button", name="업데이트 지금 확인").is_visible()
    finally:
        ctx.close()


_CHECK_BTN = ".settings-view button[aria-label='업데이트 지금 확인']"


def _check_now(page, expect):
    """「지금 확인」을 누르고 단추의 글이 `expect`가 되기를 기다린다."""
    _system(page).get_by_role("button", name="업데이트 지금 확인").click()
    page.wait_for_function(f"() => document.querySelector(\"{_CHECK_BTN}\").textContent === '{expect}'")


def test_manual_check_with_auto_update_on_shows_the_dialog_for_a_waiting_version(browser):
    """켠 채로는 기다리는 새 버전을 알리지 않는다. 「지금 확인」을 누르면 끈 때와 같은 업데이트 알림이 하나 뜨고(사용자 결정 2026-12-05),
    알림의 단추는 바로 바꿔 달라고 한다. 스위치는 켜진 그대로다."""
    ctx, page = _settings_page(browser, _VISIBILITY_STUB, _SW_WAITING_STUB)
    try:
        page.wait_for_function("() => typeof window.checkForUpdates === 'function'")
        page.wait_for_timeout(2_000)
        assert page.locator("#update-modal:not([hidden])").count() == 0
        _check_now(page, "업데이트 발견")
        page.wait_for_selector("#update-modal:not([hidden])", timeout=5_000)
        assert page.locator("#update-modal:not([hidden])").count() == 1
        # 모달이 뒤 화면을 막아(inert) 역할로는 찾지 못한다. DOM으로 읽는다
        assert page.evaluate("() => document.querySelector('.settings-view [data-setting=\"auto-update\"]').checked") is True
        assert page.evaluate("() => localStorage.getItem('bible-auto-update')") is None
        page.locator("#update-modal-update").click()
        assert _sent(page)[-1] == "SKIP_WAITING"
        assert page.locator("#update-modal:not([hidden])").count() == 0
    finally:
        ctx.close()


def test_manual_check_dialog_with_auto_update_on_still_switches_when_hidden(browser):
    """직접 확인해 알림이 떠 있어도 자동 업데이트는 그대로다. 단추를 누르지 않고 앱 화면이 가려지면 바꿔 달라고 한다."""
    ctx, page = _settings_page(browser, _VISIBILITY_STUB, _SW_WAITING_STUB)
    try:
        page.wait_for_function("() => typeof window.checkForUpdates === 'function'")
        _check_now(page, "업데이트 발견")
        page.wait_for_selector("#update-modal:not([hidden])", timeout=5_000)
        assert "SKIP_WAITING_IF_IDLE" not in _sent(page)
        _hide(page)
        assert _sent(page)[-1] == "SKIP_WAITING_IF_IDLE"
    finally:
        ctx.close()


def test_manual_check_with_auto_update_on_shows_the_dialog_when_the_install_finishes(browser):
    """직접 확인했을 때 새 버전이 아직 설치 중이면 단추는 「업데이트 발견」이고, 설치가 끝나 기다리게 될 때 알림이 뜬다."""
    ctx, page = _settings_page(browser, _VISIBILITY_STUB, _SW_INSTALLING_STUB)
    try:
        page.wait_for_function("() => typeof window.__finishInstall === 'function' && typeof window.checkForUpdates === 'function'")
        _check_now(page, "업데이트 발견")
        page.wait_for_timeout(300)
        assert page.locator("#update-modal:not([hidden])").count() == 0
        page.evaluate("() => window.__finishInstall()")
        page.wait_for_selector("#update-modal:not([hidden])", timeout=5_000)
    finally:
        ctx.close()


def test_switching_auto_update_on_again_withdraws_the_manual_check(browser):
    """직접 확인한 뒤 스위치를 껐다 다시 켜면 알려 달라는 요청도 거둔다. 그 뒤 설치가 끝나도 알림은 뜨지 않고, 가려질 때 바꿔 달라고 한다."""
    ctx, page = _settings_page(browser, _VISIBILITY_STUB, _SW_INSTALLING_STUB)
    try:
        page.wait_for_function("() => typeof window.__finishInstall === 'function' && typeof window.checkForUpdates === 'function'")
        _check_now(page, "업데이트 발견")
        switch = _system(page).get_by_role("switch", name="자동 업데이트")
        switch.click()
        switch.click()
        assert switch.is_checked() is True
        page.evaluate("() => window.__finishInstall()")
        page.wait_for_timeout(2_500)
        assert page.locator("#update-modal:not([hidden])").count() == 0
        assert _sent(page) == []
        _hide(page)
        assert _sent(page) == ["SKIP_WAITING_IF_IDLE"]
    finally:
        ctx.close()


def test_switching_auto_update_on_closes_the_manual_check_dialog(browser):
    """직접 확인해 뜬 알림도 스위치를 껐다 켜면 닫힌다(§3: 알림이 떠 있을 때 켜면 알림을 지운다. ADR-075 §2). 끄는 동안에는 하나 그대로다.
    모달이 열린 동안 사람은 뒤의 스위치를 누르지 못하므로(다른 탭에서 바꾼 경우와 같다) DOM으로 누른다."""
    ctx, page = _settings_page(browser, _VISIBILITY_STUB, _SW_WAITING_STUB)
    try:
        page.wait_for_function("() => typeof window.checkForUpdates === 'function'")
        _check_now(page, "업데이트 발견")
        page.wait_for_selector("#update-modal:not([hidden])", timeout=5_000)
        click_switch = "() => document.querySelector('.settings-view [data-setting=\"auto-update\"]').click()"
        page.evaluate(click_switch)
        page.wait_for_timeout(2_000)
        assert page.locator("#update-modal:not([hidden])").count() == 1
        page.evaluate(click_switch)
        page.wait_for_selector("#update-modal:not([hidden])", state="detached")
        page.wait_for_timeout(2_000)
        assert page.locator("#update-modal:not([hidden])").count() == 0
    finally:
        ctx.close()


def test_manual_check_does_not_take_the_first_install_for_a_new_version(browser):
    """앱을 처음 연 직후에는 동작 중인 서비스 워커가 없고 첫 서비스 워커가 설치 중이다. 그때 「지금 확인」을 눌러도 새 버전이 아니므로
    단추는 「최신 버전」이고, 그 설치가 끝나도 알림은 뜨지 않는다(코드 리뷰 2026-12-05, 사용자 지시)."""
    ctx, page = _settings_page(browser, _VISIBILITY_STUB, "window.__firstInstall = true;", _SW_INSTALLING_STUB)
    try:
        page.wait_for_function("() => typeof window.__finishInstall === 'function' && typeof window.checkForUpdates === 'function'")
        _check_now(page, "최신 버전")
        page.evaluate("() => window.__finishInstall()")
        page.wait_for_timeout(2_500)
        assert page.locator("#update-modal:not([hidden])").count() == 0
        assert _sent(page) == []
    finally:
        ctx.close()


def test_first_install_shows_no_update_dialog_with_auto_update_off(browser):
    """자동 업데이트를 끈 기기에서 앱을 처음 열 때(캐시를 비운 뒤), 첫 서비스 워커가 설치를 마치고 잠깐 기다리는 것을 새 버전으로 알리지
    않는다(코드 리뷰 2026-12-05). 진짜 브라우저에서는 알림이 떴다가 곧 화면이 다시 불러와졌다. 바꿔 달라고 하지도 않는다."""
    ctx, page = _settings_page(browser, _VISIBILITY_STUB, AUTO_OFF, "window.__firstInstall = true;", _SW_INSTALLING_STUB)
    try:
        page.wait_for_function("() => typeof window.__finishInstall === 'function' && typeof window.checkForUpdates === 'function'")
        page.evaluate("() => window.__finishInstall()")
        page.wait_for_timeout(2_500)
        assert page.locator("#update-modal:not([hidden])").count() == 0
        assert _sent(page) == []
    finally:
        ctx.close()


@pytest.mark.parametrize("auto", ["on", "off"])
def test_auto_update_rows_fit_320px(browser, auto):
    """폭 320px에서 「자동 업데이트」 줄과 「업데이트」 줄이 넘치지 않는다. 큰 글자(24px)도 본다."""
    ctx, page = _settings_page(browser, _SW_NONE_STUB, AUTO_OFF if auto == "off" else "", "localStorage.setItem('bible-font-size', '24');", width=320)
    try:
        row = page.locator(".settings-view .auto-update-row")
        row.wait_for()
        facts = page.evaluate("""() => {
            const r = document.querySelector('.settings-view .auto-update-row');
            const sw = r.querySelector('.switch').getBoundingClientRect();
            const box = r.getBoundingClientRect();
            return { page: document.documentElement.scrollWidth, row: r.scrollWidth - r.clientWidth, swRight: sw.right, rowRight: box.right };
        }""")
        assert facts["page"] <= 320, facts
        assert facts["row"] <= 0, facts
        assert facts["swRight"] <= facts["rowRight"] + 0.5, facts
        assert _system(page).get_by_role("button", name="업데이트 지금 확인").is_visible()
        check = page.evaluate("""() => { const r = document.querySelector(".settings-view button[aria-label='업데이트 지금 확인']").closest('.settings-row');
            return r.scrollWidth - r.clientWidth; }""")
        assert check <= 0, check
    finally:
        ctx.close()


def test_auto_update_switch_follows_another_tab(browser):
    """다른 탭에서 스위치를 바꾸면 이 탭의 스위치와 업데이트 알림도 따라 바뀐다(코드 리뷰 2026-12-03). 「지금 확인」 줄은 어느 쪽에서나 보인다."""
    ctx = browser.new_context(viewport={"width": 390, "height": 800}, user_agent=IPHONE_UA)
    # 두 번째 탭은 두 번째 방문이라 설치 안내가 저절로 열린다. 업데이트 모달은 열린 창이 닫힌 뒤에 뜨므로(ADR-075 §2) 안내를 끈다
    ctx.add_init_script(_NO_NUDGE + _SW_WAITING_STUB)
    try:
        a, b = ctx.new_page(), ctx.new_page()
        for page in (a, b):
            page.goto(f"{BASE}/settings")
            page.wait_for_selector(".settings-view .settings-section")
            page.wait_for_function("() => typeof window.checkForUpdates === 'function'")
        # 뒤에 있는 탭은 화면을 그리지 않아 역할이나 보임으로 찾지 못한다. 두 탭 모두 DOM으로 누르고 본다
        switch = "document.querySelector('.settings-view [data-setting=\"auto-update\"]')"
        check_row_hidden = "document.querySelector('.settings-view button[aria-label=\"업데이트 지금 확인\"]').closest('.settings-row').hidden"
        assert a.evaluate(f"() => {switch}.checked") is True
        assert b.evaluate(f"() => {switch}.checked") is True
        a.evaluate(f"() => {switch}.click()")                # 끈다
        assert a.evaluate("() => localStorage.getItem('bible-auto-update')") == "0"
        b.wait_for_function(f"() => !{switch}.checked")
        assert b.evaluate(f"() => {check_row_hidden}") is False
        b.wait_for_selector("#update-modal:not([hidden])", state="attached")    # 기다리는 새 버전의 알림이 이 탭에도 뜬다
        a.evaluate(f"() => {switch}.click()")                # 다시 켠다
        b.wait_for_function(f"() => {switch}.checked")
        b.wait_for_selector("#update-modal:not([hidden])", state="detached")
        assert b.evaluate(f"() => {check_row_hidden}") is False
    finally:
        ctx.close()


def test_sync_in_another_tab_that_keeps_auto_update_on_leaves_the_manual_check_dialog(browser):
    """다른 탭의 동기화가 켬을 `true`로 적으면 이 탭에 storage 이벤트가 오지만, 켬 그대로이므로 직접 확인해 연 업데이트 알림을 닫지 않는다
    (ADR-112 §1)."""
    ctx = browser.new_context(viewport={"width": 390, "height": 800}, user_agent=IPHONE_UA)
    ctx.add_init_script(_NO_NUDGE + _SW_WAITING_STUB)
    try:
        a, b = ctx.new_page(), ctx.new_page()
        for page in (a, b):
            page.goto(f"{BASE}/settings")
            page.wait_for_selector(".settings-view .settings-section")
            page.wait_for_function("() => typeof window.checkForUpdates === 'function'")
        _check_now(b, "업데이트 발견")
        b.wait_for_selector("#update-modal:not([hidden])", timeout=5_000)
        b.evaluate("() => { window.addEventListener('storage', (e) => { if (e.key === 'bible-auto-update') window.__heard = e.newValue; }); }")
        a.evaluate("""() => {
          const doc = window.syncStoreV2.loadLocal();
          doc.settings.autoUpdate = { v: true, _u: 1 };
          window.syncStoreV2.applyToLegacyKeys(doc);
        }""")
        b.wait_for_function("() => window.__heard === 'true'")
        assert b.locator("#update-modal:not([hidden])").count() == 1
    finally:
        ctx.close()
