"""E2E: 앱의 새 주소 안내(ADR-113). 데이터의 data-version.json에 `moved_to`가 있으면 켜진다.

다른 시험의 컨텍스트에서는 conftest가 안내를 끈다(`PIN_NOT_MOVED`). 여기서는 `real_move_notice` 표시로 그 고정을 끄고, `_ctx`가 데이터 버전 파일을 흉내 낸다.
연결된 사용자의 경우는 test_drive_sync.py의 가짜 Google로 로그인한다.
"""

import json

import pytest

from .conftest import CLEAR_APP_STORAGE, IPHONE_UA, MOBILE_VIEWPORT, open_settings
from .test_drive_sync import _enable_sync, _wire, fake_drive, fake_oauth  # noqa: F401  (픽스처)
from .test_update_dialog import AUTO_OFF, _responding, _route_notes

pytestmark = pytest.mark.real_move_notice

BASE = "http://localhost:8080"
NEW = "https://viamedia.anglican.kr"
KEY = "bible-move-notice-at"
DIALOG = "#move-modal:not([hidden])"
BUTTONS = "#move-modal-actions > :not([hidden])"
ROW = ".settings-row:has(button[aria-label='새 주소 안내 열기'])"
DAY = 24 * 60 * 60 * 1000


def _ctx(browser, moved_to=NEW, held=None, **opts):
    """`held`에 목록을 주면 데이터 버전의 요청을 답하지 않고 거기에 모은다."""
    ctx = browser.new_context(**opts)
    info = {"format": 1, **({"moved_to": moved_to} if moved_to else {})}

    def answer(route):
        if held is None:
            route.fulfill(json=info)
        else:
            held.append(route)
    ctx.route("**/data/data-version.json", answer)
    return ctx


def _closed_at(page):
    return page.evaluate("(k) => localStorage.getItem(k)", KEY)


def test_꺼져_있으면_뜨지_않고_설정에_줄도_없다(browser):
    ctx = _ctx(browser, moved_to=None)
    page = ctx.new_page()
    try:
        page.goto(BASE)
        page.wait_for_function("() => window.appVersion")
        page.wait_for_timeout(2500)
        assert page.locator("#move-modal").is_hidden()
        popover = open_settings(page)
        assert popover.locator(ROW).is_hidden()
    finally:
        ctx.close()


def test_연결하지_않은_사용자의_글과_단추(browser):
    ctx = _ctx(browser, viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA)
    page = ctx.new_page()
    try:
        page.goto(BASE)
        page.wait_for_selector(DIALOG)
        assert page.locator("#move-modal-title").text_content() == "새 버전은 새 주소에서"
        assert page.locator("#move-modal p").all_text_contents() == ["북마크와 기록을 옮기려면 동기화가 필요합니다."]
        assert page.locator(BUTTONS).all_text_contents() == ["이동", "동기화 연결"]
        for link in ("#move-modal-link", "#move-modal-open"):
            assert page.locator(link).get_attribute("href") == f"{NEW}/?from=bible"   # 3.0이 이 표시로 설치 안내를 바로 연다
            assert page.locator(link).get_attribute("target") == "_blank"
        assert page.evaluate("() => document.activeElement.id") == "move-modal-title"
        assert page.locator("#install-modal").is_hidden()
    finally:
        ctx.close()


def test_아이폰_홈_화면_앱에서는_Safari로_연다(browser):
    """앱 안에서 열리는 화면에는 「홈 화면에 추가」가 없다(사용자 확인 2026-12-26). 실제로 열리는지는 아이폰에서 본다."""
    ctx = _ctx(browser, viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA)
    ctx.add_init_script("Object.defineProperty(navigator, 'standalone', { get: () => true });")
    page = ctx.new_page()
    try:
        page.goto(BASE)
        page.wait_for_selector(DIALOG)
        for link in ("#move-modal-link", "#move-modal-open"):
            # 길게 눌러 복사하면 어디서나 열리는 주소다. Safari로 넘기는 것은 누를 때다
            assert page.locator(link).get_attribute("href") == f"{NEW}/?from=bible"
            page.evaluate("""() => { window.moveNotice.open(); window.__to = [];
              navigation.addEventListener('navigate', (e) => { window.__to.push(e.destination.url); e.preventDefault(); }, { once: true }); }""")
            page.click(link)
            page.wait_for_function("() => window.__to.length === 1")
            assert page.evaluate("() => window.__to") == ["x-safari-https://viamedia.anglican.kr/?from=bible"]
            assert len(ctx.pages) == 1, "앱 안의 화면을 따로 열지 않는다"
            assert page.locator("#move-modal").is_hidden()
    finally:
        ctx.close()


def test_연결하고_돌아오면_연결된_사용자의_안내가_이어서_뜬다(browser, fake_drive, fake_oauth):  # noqa: F811
    ctx = _ctx(browser)
    page = _wire(ctx.new_page(), fake_drive, fake_oauth)
    try:
        page.goto(BASE)
        page.wait_for_selector(DIALOG)
        page.click("#move-modal-connect")
        page.wait_for_function("() => window.driveSync?.isAuthenticated() === true", timeout=15_000)
        page.wait_for_selector(DIALOG)
        assert page.locator(BUTTONS).all_text_contents() == ["나중에", "이동"]
        assert page.locator("#move-modal-data").text_content() == "같은 Google 계정으로 로그인하면 북마크와 기록이 이어집니다."
        assert _closed_at(page) is None
        page.click("#move-modal-later")
        assert page.locator("#move-modal").is_hidden()
        assert _closed_at(page) is not None
    finally:
        ctx.close()


def test_올린_것이_없으면_이어진다고_하지_않는다(browser, fake_drive, fake_oauth):  # noqa: F811
    """연결했지만 Drive가 계속 거절하면 옮겨도 북마크와 기록이 없다. 올리는 동기화가 끝나면 열린 채로 글이 바뀐다."""
    fake_drive.fail_list = 500
    ctx = _ctx(browser)
    page = _wire(ctx.new_page(), fake_drive, fake_oauth)
    try:
        page.goto(BASE)
        page.wait_for_selector(DIALOG)
        page.click("#move-modal-connect")
        page.wait_for_function("() => window.driveSync?.isAuthenticated() === true", timeout=15_000)
        page.wait_for_selector(DIALOG)
        assert page.locator("#move-modal-data").text_content() == "북마크와 기록을 옮기려면 동기화가 필요합니다."
        assert page.locator(BUTTONS).all_text_contents() == ["나중에", "이동"]
        fake_drive.fail_list = None
        page.evaluate("() => window.driveSync.requestSync()")
        page.wait_for_function(
            "() => document.getElementById('move-modal-data').textContent === '같은 Google 계정으로 로그인하면 북마크와 기록이 이어집니다.'",
            timeout=15_000)
    finally:
        ctx.close()


def test_설정에서_연결해도_돌아오면_이어서_뜬다(browser, fake_drive, fake_oauth):  # noqa: F811
    """닫은 지 7일이 되지 않았어도, 안내에서 연결했으면 연결된 사용자의 안내가 새 주소로 잇는다(ADR-113 §3)."""
    ctx = _ctx(browser)
    page = _wire(ctx.new_page(), fake_drive, fake_oauth)
    try:
        page.goto(BASE)
        page.wait_for_selector(DIALOG)
        page.click("#move-modal-close")
        open_settings(page).locator(f"{ROW} button").click()
        page.click("#move-modal-connect")
        page.wait_for_function("() => window.driveSync?.isAuthenticated() === true", timeout=15_000)
        page.wait_for_selector(DIALOG)
        assert page.locator(BUTTONS).count() == 2 and page.locator("#move-modal").get_attribute("data-kind") == "connected"
        # 계정을 확인하지 못해 동기화를 멈춘 페이지는 연결된 것으로 보지 않는다
        kinds = page.evaluate("""() => {
          const real = window.driveSync.isHeld, kind = () => { window.moveNotice.refresh(); return document.getElementById('move-modal').dataset.kind; };
          window.driveSync.isHeld = () => true;
          const held = kind();
          window.driveSync.isHeld = real;
          return [held, kind()];
        }""")
        assert kinds == ["connect", "connected"]
        # 열린 채 연결이 끊기면 글과 단추가 따라 바뀌고, 사라진 단추의 초점은 제목으로 간다
        page.focus("#move-modal-later")
        page.evaluate("() => window.driveSync.signOut()")
        page.wait_for_selector("#move-modal-connect", state="visible")
        assert page.locator("#move-modal-later").is_hidden()
        assert page.evaluate("() => document.activeElement.id") == "move-modal-title"
        # 「동기화 연결」을 누르고 로그인하지 않은 채 돌아온 화면은 스위치만 켜져 있다. 연결된 사용자의 글을 보이지 않는다
        page.evaluate("() => { window.syncTransport.beginRedirectAuth = async () => {}; }")
        page.click("#move-modal-connect")
        assert page.evaluate("() => localStorage.getItem('bible-drive-sync')") == "1"
        page.evaluate("() => window.moveNotice.open()")
        assert page.locator("#move-modal").get_attribute("data-kind") == "connect"
    finally:
        ctx.close()


def test_동기화로_화면을_다시_그려도_안내가_닫히지_않는다(browser):
    """다른 기기에서 받은 설정이나 읽던 위치가 화면을 바꾸면 라우터가 다시 그리면서 열린 창을 닫는다. 안내가 열려 있으면 닫힌 뒤에 그린다."""
    ctx = _ctx(browser)
    page = ctx.new_page()
    try:
        page.goto(BASE)
        page.wait_for_selector(DIALOG)
        page.evaluate("""() => {
          window.__redraws = 0;
          window.addEventListener('route:before-redraw', () => { window.__redraws++; });
          localStorage.setItem('bible-book-order', 'vulgate');
          window.redrawIfSyncedSettingsChanged();
          window.redrawIfSyncedSettingsChanged();
          // 완독 축하나 업데이트 모달처럼 안내가 닫히기를 기다리는 창. 다시 그리기가 이 창을 닫으면 안 된다
          window.appOverlay.whenNoOverlayOpen(() => window.openInstallModal());
        }""")
        page.wait_for_timeout(500)
        assert page.locator("#move-modal").is_visible()
        assert _closed_at(page) is None
        page.click("#move-modal-close")
        page.wait_for_selector("#install-modal:not([hidden])")
        page.wait_for_timeout(500)
        assert page.locator("#install-modal").is_visible()
        assert page.evaluate("() => window.__redraws") == 0
        page.click("#install-modal-close")
        page.wait_for_function("() => window.__redraws === 1")
    finally:
        ctx.close()


@pytest.mark.parametrize("how", ["#move-modal-close", "Escape", "back", "#move-modal-open"])
def test_닫으면_7일_동안_뜨지_않는다(browser, how):
    ctx = _ctx(browser)
    ctx.route(f"{NEW}/**", lambda r: r.fulfill(status=200, content_type="text/html", body="<title>새 주소</title>"))
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/calendar")
        page.wait_for_selector("#app > *")
        page.evaluate("() => window.navigate('/')")
        page.wait_for_selector(DIALOG)
        if how == "Escape":
            page.keyboard.press("Escape")
        elif how == "back":
            page.go_back()
        elif how == "#move-modal-open":
            with ctx.expect_page() as opened:
                page.click(how)
            assert opened.value.url == f"{NEW}/?from=bible"
        else:
            page.click(how)
        page.wait_for_selector("#move-modal", state="hidden")
        closed = int(_closed_at(page))
        page.goto(BASE)
        page.wait_for_function("() => window.appVersion")
        page.wait_for_timeout(2500)
        assert page.locator("#move-modal").is_hidden()
        page.evaluate("([k, v]) => localStorage.setItem(k, v)", [KEY, str(closed - 7 * DAY)])
        page.goto(BASE)
        page.wait_for_selector(DIALOG)
    finally:
        ctx.close()


def test_업데이트_모달이_닫힌_뒤에_뜬다(browser):
    ctx = _ctx(browser)
    _route_notes(ctx, {})
    ctx.add_init_script(AUTO_OFF + _responding("2.4.4"))
    page = ctx.new_page()
    try:
        page.goto(BASE)
        page.wait_for_selector("#update-modal:not([hidden])")
        page.wait_for_timeout(2500)
        assert page.locator("#move-modal").is_hidden()
        page.click("#update-modal-later")
        page.wait_for_selector(DIALOG)
        assert page.locator("#update-modal").is_hidden()
    finally:
        ctx.close()


@pytest.mark.parametrize("size", [(320, 568), (568, 320)])
def test_작은_화면과_가장_큰_글자에서_화면_안에_있다(browser, size):
    ctx = _ctx(browser, viewport={"width": size[0], "height": size[1]}, user_agent=IPHONE_UA, has_touch=True)
    page = ctx.new_page()
    try:
        page.goto(BASE)
        biggest = page.evaluate("() => Math.max(...window.appStorage.FONT_SIZES)")
        page.evaluate("(s) => localStorage.setItem('bible-font-size', String(s))", biggest)
        page.reload()
        page.wait_for_selector(DIALOG)
        assert page.evaluate("() => getComputedStyle(document.documentElement).fontSize") == f"{biggest}px"
        box = page.locator("#move-modal").bounding_box()
        assert box["x"] >= 0 and box["y"] >= 0
        assert box["x"] + box["width"] <= size[0] and box["y"] + box["height"] <= size[1], json.dumps(box)
        assert page.evaluate("() => { const m = document.getElementById('move-modal'); return m.scrollWidth <= m.clientWidth; }")
        for i in range(2):   # 스크롤해 두 단추를 모두 누를 수 있다
            page.locator(BUTTONS).nth(i).click(trial=True)
            assert page.locator(BUTTONS).nth(i).bounding_box()["height"] >= 44
    finally:
        ctx.close()


def test_설정의_줄은_시스템_절의_맨_위이고_7일을_기다리지_않는다(browser):
    ctx = _ctx(browser, viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE + f"localStorage.setItem('{KEY}', String(Date.now()));")
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/settings")
        row = page.locator(f".settings-view {ROW}")
        row.wait_for(state="visible")
        assert row.locator(".settings-label").text_content() == "새 주소"
        assert row.evaluate("(r) => r.previousElementSibling.textContent") == "시스템"
        row.locator("button").click()
        page.wait_for_selector(DIALOG)
    finally:
        ctx.close()


def test_설정_팝오버의_줄은_설정을_닫고_연다(browser):
    ctx = _ctx(browser)
    ctx.add_init_script(CLEAR_APP_STORAGE + f"localStorage.setItem('{KEY}', String(Date.now()));")
    page = ctx.new_page()
    try:
        page.goto(BASE)
        page.wait_for_function("() => window.appVersion")
        popover = open_settings(page)
        popover.locator(f"{ROW} button").click()
        page.wait_for_selector(DIALOG)
        assert popover.is_hidden()
        page.keyboard.press("Escape")
        assert page.locator("#move-modal").is_hidden()
        assert page.evaluate("() => !document.querySelector('main#app').inert"), "뒤 화면을 다시 쓸 수 있다"
    finally:
        ctx.close()


def test_데이터가_늦게_와도_설정에_줄이_생긴다(browser):
    held = []
    ctx = _ctx(browser, held=held, viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/settings")
        page.wait_for_selector(".settings-view")
        row = page.locator(f".settings-view {ROW}")
        page.wait_for_timeout(500)
        assert held and row.is_hidden()
        for route in held:
            route.fulfill(json={"format": 1, "moved_to": NEW})
        row.wait_for(state="visible", timeout=5000)
    finally:
        ctx.close()


def test_앱을_열_때_버전을_받지_못했으면_설정을_열_때_다시_받는다(browser):
    """받지 못한 버전은 빈 글자로 남는다. 설정을 그릴 때 다시 받아 줄을 보인다."""
    ctx = _ctx(browser)
    ctx.add_init_script(CLEAR_APP_STORAGE + f"localStorage.setItem('{KEY}', String(Date.now()));")
    ctx.route("**/version.json", lambda r: r.abort())
    page = ctx.new_page()
    try:
        page.goto(BASE)
        page.wait_for_function("() => window.appVersion === ''")
        page.wait_for_timeout(2500)   # 안내와 설치 안내가 저절로 다시 받는 때가 지난 뒤
        ctx.unroute("**/version.json")
        open_settings(page).locator(ROW).wait_for(state="visible", timeout=5000)
    finally:
        ctx.close()


def test_켜져_있으면_설치_안내가_저절로_뜨지_않는다(browser):
    ctx = _ctx(browser, viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA)
    ctx.add_init_script(f"localStorage.setItem('{KEY}', String(Date.now()));"
                        "localStorage.setItem('bible-install-nudge', JSON.stringify({visits: 5, nextShow: 2, neverShow: false}));")
    page = ctx.new_page()
    try:
        page.goto(BASE)
        page.wait_for_function("() => window.appVersion")
        page.wait_for_timeout(2500)
        assert page.locator("#install-modal").is_hidden()
    finally:
        ctx.close()
