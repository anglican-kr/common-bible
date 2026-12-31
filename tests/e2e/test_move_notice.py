"""E2E: 앱의 새 주소 안내(ADR-113). 데이터의 data-version.json에 `moved_to`가 있으면 켜진다.

다른 시험의 컨텍스트에서는 conftest가 안내를 끈다(`PIN_NOT_MOVED`). 여기서는 `real_move_notice` 표시로 그 고정을 끄고, `_ctx`가 데이터 버전 파일을 흉내 낸다.
연결된 사용자의 경우는 test_drive_sync.py의 가짜 Google로 로그인한다.
"""

import datetime
import json

import pytest

from .conftest import CLEAR_APP_STORAGE, IPHONE_UA, MOBILE_VIEWPORT, open_settings
from .test_auto_update import _SW_WAITING_STUB, _VISIBILITY_STUB, _ask_idle, _hide, _show
from .test_drive_sync import _enable_sync, _wire, fake_drive, fake_oauth  # noqa: F401  (픽스처)
from .test_install_guide import _ANDROID_WEBVIEW_UA
from .test_update_dialog import AUTO_OFF, _responding, _route_notes

pytestmark = pytest.mark.real_move_notice

BASE = "http://localhost:8080"
NEW = "https://viamedia.anglican.kr"
KEY = "bible-move-notice-at"
DIALOG = "#move-modal:not([hidden])"
BUTTONS = "#move-modal-actions > :not([hidden])"
ROW = ".settings-row:has(button[aria-label='새 주소 안내 열기'])"
DAY = 24 * 60 * 60 * 1000
CLOSED = "2026-01-01"   # 옛 주소를 이미 닫은 날(ADR-113 §7)
CLOSED_TITLE = "앱의 주소가 바뀌었습니다"


def _ctx(browser, moved_to=NEW, held=None, closes_on=None, **opts):
    """`held`에 목록을 주면 데이터 버전의 요청을 답하지 않고 거기에 모은다."""
    ctx = browser.new_context(**opts)
    info = {"format": 1, **({"moved_to": moved_to} if moved_to else {}), **({"closes_on": closes_on} if closes_on else {})}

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
        assert page.locator("#move-modal p:not([hidden])").all_text_contents() == ["북마크와 기록을 옮기려면 Google 계정을 연결해 주세요."]
        assert page.locator(BUTTONS).all_text_contents() == ["이동", "Google 계정 연결"]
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
        # 「Google 계정 연결」을 누르고 로그인하지 않은 채 돌아온 화면은 스위치만 켜져 있다. 연결된 사용자의 글을 보이지 않는다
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


# ── 닫을 수 없는 안내(ADR-113 §7) ──

MARKS = [{"type": "bookmark", "id": "b1", "bookId": "john", "chapter": 3, "verseSpec": "16", "label": "요한 3:16"}]
EXPORT = "#move-modal-export"


def _lines(page):
    return [t for t in page.locator("#move-modal p:not([hidden])").all_text_contents() if t]


def test_정한_날_전에는_날짜를_미리_알리고_닫을_수_있다(browser):
    ctx = _ctx(browser, closes_on="2099-01-25")
    page = ctx.new_page()
    try:
        page.goto(BASE)
        page.wait_for_selector(DIALOG)
        assert page.locator("#move-modal-title").text_content() == "새 버전은 새 주소에서"
        assert _lines(page) == ["1월 25일부터는 새 주소에서만 쓸 수 있습니다.", "북마크와 기록을 옮기려면 Google 계정을 연결해 주세요."]
        assert page.locator(EXPORT).is_hidden()
        page.click("#move-modal-close")
        assert page.locator("#move-modal").is_hidden()
        assert _closed_at(page) is not None
    finally:
        ctx.close()


def test_닫는_날_전_일주일은_하루에_한_번_앱을_열거나_돌아올_때_뜬다(browser):
    """홈 화면 앱은 며칠씩 다시 불러오지 않을 수 있어 돌아올 때도 본다. 페이지의 시계만 옮긴다."""
    ctx = _ctx(browser, closes_on="2027-01-08", timezone_id="Asia/Seoul")
    ctx.add_init_script(_VISIBILITY_STUB)
    page = ctx.new_page()
    page.clock.install(time=datetime.datetime.fromisoformat("2027-01-04T21:00+09:00"))
    try:
        page.goto(f"{BASE}/john/3")
        page.wait_for_selector(DIALOG)
        assert _lines(page)[0] == "1월 8일부터는 새 주소에서만 쓸 수 있습니다."
        page.click("#move-modal-close")
        _hide(page)
        _show(page)
        page.wait_for_timeout(700)
        assert page.locator("#move-modal").is_hidden(), "그날은 다시 뜨지 않는다"
        _hide(page)
        page.clock.set_system_time(datetime.datetime.fromisoformat("2027-01-05T07:00+09:00"))
        _show(page)
        page.wait_for_selector(DIALOG)
        assert page.locator("#move-modal-close").is_visible()
        page.click("#move-modal-close")
        page.reload()
        page.wait_for_function("() => window.appVersion")
        page.wait_for_timeout(2500)
        assert page.locator("#move-modal").is_hidden(), "그날은 앱을 다시 열어도 뜨지 않는다"
    finally:
        ctx.close()


def test_닫는_날_전_일주일은_업데이트로_다시_불러온_화면에도_뜬다(browser):
    """iOS는 사용자가 돌아온 뒤에 다시 불러온다. 그 화면은 처음부터 보이는 채라 돌아왔다는 신호가 없다."""
    ctx = _ctx(browser, closes_on="2027-01-08", timezone_id="Asia/Seoul")
    page = ctx.new_page()
    page.clock.install(time=datetime.datetime.fromisoformat("2027-01-05T08:00+09:00"))
    try:
        page.goto(f"{BASE}/john/3")
        page.wait_for_selector(DIALOG)
        page.click("#move-modal-close")
        page.clock.set_system_time(datetime.datetime.fromisoformat("2027-01-06T08:00+09:00"))
        page.evaluate("() => { window.tabHistory.saveForUpdate(); location.reload(); }")
        page.wait_for_function("() => window.tabHistory?.reopenedForUpdate()")
        page.wait_for_selector(DIALOG)
    finally:
        ctx.close()


def test_닫는_날_전에_열어_둔_안내는_그날_돌아와_닫으면_막힌다(browser):
    ctx = _ctx(browser, closes_on="2027-01-08", timezone_id="Asia/Seoul")
    ctx.add_init_script(_VISIBILITY_STUB)
    page = ctx.new_page()
    page.clock.install(time=datetime.datetime.fromisoformat("2027-01-07T21:00+09:00"))
    try:
        page.goto(f"{BASE}/john/3")
        page.wait_for_selector(DIALOG)
        _hide(page)
        page.clock.set_system_time(datetime.datetime.fromisoformat("2027-01-08T07:00+09:00"))
        _show(page)
        page.wait_for_timeout(700)
        page.click("#move-modal-close")
        assert page.locator("#move-modal").is_hidden()
        page.wait_for_selector(DIALOG)
        assert page.locator("#move-modal-title").text_content() == CLOSED_TITLE
        assert page.locator("#move-modal-close").is_hidden()
    finally:
        ctx.close()


def test_정한_날부터는_어떤_방법으로도_닫히지_않는다(browser):
    ctx = _ctx(browser, closes_on=CLOSED)
    ctx.route(f"{NEW}/**", lambda r: r.fulfill(status=200, content_type="text/html", body="<title>새 주소</title>"))
    ctx.add_init_script(f"localStorage.setItem('{KEY}', String(Date.now()));")   # 방금 닫았어도 7일을 기다리지 않는다
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/calendar")
        page.wait_for_selector("#app > *")
        page.evaluate("() => window.navigate('/')")
        page.wait_for_selector(DIALOG)
        assert page.locator("#move-modal-title").text_content() == CLOSED_TITLE
        assert _lines(page) == ["북마크와 기록을 옮기려면 Google 계정을 연결해 주세요."]
        assert page.locator(BUTTONS).all_text_contents() == ["이동", "Google 계정 연결"]
        assert page.locator("#move-modal-close").is_hidden()
        assert page.locator(EXPORT).is_hidden(), "저장할 북마크가 없다"
        page.keyboard.press("Escape")
        page.mouse.click(5, 5)
        assert page.locator("#move-modal").is_visible()
        with ctx.expect_page() as opened:
            page.click("#move-modal-open")
        assert opened.value.url == f"{NEW}/?from=bible"
        assert page.locator("#move-modal").is_visible()
        page.go_back()
        page.wait_for_url("**/calendar**")
        page.wait_for_timeout(1000)
        assert page.locator("#move-modal").is_visible(), "안드로이드의 뒤로 가기"
        assert page.evaluate("() => document.querySelector('main#app').inert && !document.getElementById('move-scrim').hidden")
        for _ in range(5):   # 뒤 화면을 다시 그려도 초점이 안내 안에 남는다
            page.keyboard.press("Tab")
            assert page.evaluate("() => !!document.activeElement.closest('#move-modal')")
        page.reload()
        page.wait_for_selector(DIALOG)
    finally:
        ctx.close()


def test_정한_날부터_북마크를_파일로_저장할_수_있다(browser):
    ctx = _ctx(browser, closes_on=CLOSED, accept_downloads=True)
    page = ctx.new_page()
    try:
        page.goto(BASE)
        page.wait_for_function("() => window.appStorage")
        page.evaluate("(m) => window.appStorage.saveBookmarks(m)", MARKS)
        page.reload()
        page.wait_for_selector(DIALOG)
        with page.expect_download() as saved:
            page.click(EXPORT)
        with open(saved.value.path(), encoding="utf-8") as f:
            data = json.load(f)
        assert data["_version"] == 1 and [b["label"] for b in data["bookmarks"]] == ["요한 3:16"]
        page.wait_for_function("() => document.getElementById('move-modal-exported').textContent")   # 다음 프레임에 쓴다
        assert _lines(page)[-1] == "저장한 파일은 새 앱의 북마크 목록에서 ‘가져오기’로 불러올 수 있습니다."
        assert page.locator("#move-modal").is_visible()
    finally:
        ctx.close()


def test_안내의_모듈이_북마크_저장을_막지_않는다(browser):
    """이 안내가 북마크 모듈을 불러온다. 스크립트의 순서가 틀리면 저장 창이 열리지 않는다."""
    ctx = _ctx(browser, moved_to=None, viewport=MOBILE_VIEWPORT)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/john/3")
        page.click(".title-bookmark-btn")
        page.wait_for_selector("#bm-save-modal:not([hidden])", timeout=5000)
    finally:
        ctx.close()


def test_정한_날부터_연결하고_돌아오면_이동만_남는다(browser, fake_drive, fake_oauth):  # noqa: F811
    ctx = _ctx(browser, closes_on=CLOSED)
    page = _wire(ctx.new_page(), fake_drive, fake_oauth)
    try:
        page.goto(BASE)
        page.wait_for_function("() => window.appStorage")
        page.evaluate("(m) => window.appStorage.saveBookmarks(m)", MARKS)
        page.wait_for_selector(DIALOG)
        page.click("#move-modal-connect")
        page.wait_for_function("() => window.driveSync?.isAuthenticated() === true", timeout=15_000)
        page.wait_for_selector(DIALOG)
        page.wait_for_selector("#move-modal[data-kind='connected']")
        assert page.locator("#move-modal-title").text_content() == CLOSED_TITLE
        assert _lines(page) == ["같은 Google 계정으로 로그인하면 북마크와 기록이 이어집니다."]
        assert page.locator(BUTTONS).all_text_contents() == ["이동"]
        assert page.locator(EXPORT).is_hidden()
    finally:
        ctx.close()


@pytest.mark.parametrize("font", [16, 24])   # 24px에서는 두 단추가 한 줄에 들어가지 않아 연결 단추의 글이 두 줄이 된다
def test_정한_날부터_올리지_못한_사용자도_다시_연결할_수_있다(browser, fake_drive, fake_oauth, font):  # noqa: F811
    """막힌 앱에서는 설정을 열 수 없다. 연결했지만 업로드가 실패하면 이 단추로만 다시 연결할 수 있다. 다 올리면 단추가 사라진다.
    첫 업로드가 느릴 뿐인 사용자에게는 보이지 않는다. 방금 연결하고 돌아왔는데 또 연결하라는 뜻으로 읽힌다."""
    fake_drive.hold_list = True
    ctx = _ctx(browser, closes_on=CLOSED, viewport={"width": 320, "height": 568})
    ctx.add_init_script(f"localStorage.setItem('bible-font-size', '{font}');")
    page = _wire(ctx.new_page(), fake_drive, fake_oauth)
    try:
        page.goto(BASE)
        page.wait_for_selector(DIALOG)
        page.click("#move-modal-connect")
        page.wait_for_function("() => window.driveSync?.isAuthenticated() === true", timeout=15_000)
        page.wait_for_selector("#move-modal[data-kind='pending']:not([hidden])")
        assert _lines(page) == ["북마크와 기록을 옮기려면 동기화가 필요합니다."]
        assert page.locator(BUTTONS).all_text_contents() == ["이동"], "아직 올리는 중이다"
        place = page.locator("#move-modal-open").bounding_box()
        fake_drive.fail_list = 500
        fake_drive.release_held()
        page.wait_for_selector("#move-modal-connect", state="visible")
        assert _lines(page) == ["북마크와 기록을 옮기려면 동기화가 필요합니다."]
        assert page.locator(BUTTONS).all_text_contents() == ["이동", "Google 계정 연결"]
        assert page.evaluate("() => getComputedStyle(document.documentElement).fontSize") == f"{font}px"
        now = page.locator("#move-modal-open").bounding_box()
        assert abs(now["x"] - place["x"]) < 1 and now["y"] <= place["y"] + 1 and now["y"] + now["height"] >= place["y"] + place["height"] - 1, \
            f"누르려던 「이동」의 자리에 다른 단추가 오지 않는다: {place} {now}"
        # 다시 연결하면 Google에 다녀와 같은 안내가 뜬다
        with page.expect_navigation():
            page.click("#move-modal-connect")
        page.wait_for_function("() => window.driveSync?.isAuthenticated() === true", timeout=15_000)
        page.wait_for_selector("#move-modal[data-kind='pending']:not([hidden])")
        fake_drive.fail_list = None
        page.evaluate("() => window.driveSync.requestSync()")
        page.wait_for_selector("#move-modal[data-kind='connected']", timeout=15_000)
        assert page.locator(BUTTONS).all_text_contents() == ["이동"]
    finally:
        ctx.close()


def test_정한_날부터_연결을_취소하면_안내의_단추_이름으로_알린다(browser, fake_drive, fake_oauth):  # noqa: F811
    """막힌 앱에서는 설정을 열 수 없다. 알림이 설정이나 화면에 없는 단추를 가리키면 안 된다."""
    fake_oauth.mode = "error"
    ctx = _ctx(browser, closes_on=CLOSED, viewport={"width": 320, "height": 568})
    page = _wire(ctx.new_page(), fake_drive, fake_oauth)
    try:
        page.goto(BASE)
        page.wait_for_selector(DIALOG)
        page.click("#move-modal-connect")
        note = page.locator("#notice-stack > .snackbar", has_text="Google 인증이 취소되었습니다. Google 계정을 다시 연결해 주세요.")
        note.wait_for(state="visible", timeout=10_000)
        page.wait_for_selector(DIALOG)
        assert page.locator(BUTTONS).all_text_contents() == ["이동", "Google 계정 연결"]
    finally:
        ctx.close()


@pytest.mark.parametrize("why", ["기기가 연결이 없다고 한다", "연결됐다고 하지만 서버가 답하지 않는다"])
def test_연결이_없으면_막지_않고_다시_연결해_돌아오면_막는다(browser, why):
    ctx = _ctx(browser, closes_on=CLOSED)
    ctx.add_init_script(_VISIBILITY_STUB)
    down = {"on": True}
    if why.startswith("기기"):
        ctx.add_init_script("window.__line = false; Object.defineProperty(navigator, 'onLine', { get: () => window.__line });")
    else:
        ctx.route("**/version.json", lambda r: r.abort() if down["on"] and r.request.method == "HEAD" else r.continue_())
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/john/3")
        page.wait_for_function("() => window.appVersion")
        page.wait_for_timeout(2500)
        assert page.locator("#move-modal").is_hidden()
        # 설정의 「새 주소」로 연 안내는 닫을 수 있다. 막히지 않은 앱에서 나갈 수 없게 되면 안 된다
        page.evaluate("() => window.moveNotice.open()")
        page.click("#move-modal-close")
        assert page.locator("#move-modal").is_hidden()
        down["on"] = False
        page.evaluate("() => { window.__line = true; }")
        _hide(page)
        page.wait_for_timeout(300)
        assert page.locator("#move-modal").is_hidden()
        _show(page)
        page.wait_for_selector(DIALOG)
        assert page.locator("#move-modal-title").text_content() == CLOSED_TITLE
    finally:
        ctx.close()


def test_인앱브라우저에서는_이동만_보인다(browser):
    """이름을 모르는 웹뷰는 기기의 브라우저로 넘길 방법이 없어 첫 방문에도 설치 안내가 뜬다. 정한 날부터는 그 대신 새 주소 안내가 뜬다."""
    ctx = _ctx(browser, closes_on=CLOSED, viewport=MOBILE_VIEWPORT, user_agent=_ANDROID_WEBVIEW_UA)
    page = ctx.new_page()
    try:
        page.goto(BASE)
        page.wait_for_selector(DIALOG)
        assert page.evaluate("() => window.install.detectPlatform()") == "in-app"
        assert page.locator("#install-modal").is_hidden()
        assert page.locator(BUTTONS).all_text_contents() == ["이동"]
        assert _lines(page) == []
        assert page.locator(EXPORT).is_hidden()
    finally:
        ctx.close()


def test_닫을_수_없는_동안에도_자동_업데이트는_새_버전으로_바꾼다(browser):
    ctx = _ctx(browser, closes_on=CLOSED)
    ctx.add_init_script(_VISIBILITY_STUB + _SW_WAITING_STUB)
    page = ctx.new_page()
    try:
        page.goto(BASE)
        page.wait_for_selector(DIALOG)
        assert _ask_idle(page) == {"idle": False}
        _hide(page)
        assert _ask_idle(page) == {"idle": True}
    finally:
        ctx.close()


def test_고른_절을_둔_채_막혀도_자동_업데이트를_미루지_않는다(browser):
    """안내 뒤의 절 선택은 사용자가 풀 수 없다. 선택이 업데이트를 막으면 안내를 고친 앱도 받지 못한다. 스페이스 키도 뒤의 소리를 틀지 않는다."""
    ctx = _ctx(browser, closes_on=CLOSED)
    ctx.add_init_script(_VISIBILITY_STUB + _SW_WAITING_STUB + "window.__line = false; Object.defineProperty(navigator, 'onLine', { get: () => window.__line });")
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/john/3")
        page.wait_for_function("() => window.appVersion && document.querySelector('.verse')")
        page.evaluate("() => document.querySelector('.verse').classList.add('verse-selected')")
        _hide(page)
        assert _ask_idle(page) == {"idle": False}
        page.evaluate("() => { window.__line = true; }")
        _show(page)
        page.wait_for_selector(DIALOG)
        page.evaluate("() => { window.__toggled = 0; window.toggleAudio = () => { window.__toggled++; }; window.getCurrentAudio = () => ({ paused: true }); }")
        page.mouse.click(5, 5)
        page.keyboard.press("Space")
        assert page.evaluate("() => window.__toggled") == 0
        _hide(page)
        assert _ask_idle(page) == {"idle": True}
    finally:
        ctx.close()


def test_불러온_뒤에_날짜를_미루면_돌아와도_막지_않는다(browser):
    ctx = _ctx(browser, closes_on=CLOSED)
    ctx.add_init_script(_VISIBILITY_STUB + "window.__line = false; Object.defineProperty(navigator, 'onLine', { get: () => window.__line });")
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/john/3")
        page.wait_for_function("() => window.appVersion")
        page.wait_for_timeout(2000)
        assert page.evaluate("() => window.moveNotice.closed()")
        ctx.route("**/data/data-version.json", lambda r: r.fulfill(json={"format": 1, "moved_to": NEW, "closes_on": "2099-01-25"}))
        page.evaluate("() => { window.__line = true; }")
        _hide(page)
        _show(page)
        page.wait_for_function("() => !window.moveNotice.closed()")
        page.wait_for_timeout(300)
        assert page.locator("#move-modal").is_hidden()
    finally:
        ctx.close()


def test_막힌_뒤에_날짜를_며칠_미루면_돌아왔을_때_새_날짜를_알린다(browser):
    ctx = _ctx(browser, closes_on="2027-01-08", timezone_id="Asia/Seoul")
    ctx.add_init_script(_VISIBILITY_STUB)
    page = ctx.new_page()
    page.clock.install(time=datetime.datetime.fromisoformat("2027-01-08T08:00+09:00"))
    try:
        page.goto(f"{BASE}/john/3")
        page.wait_for_selector(DIALOG)
        assert page.locator("#move-modal-close").is_hidden()
        ctx.route("**/data/data-version.json", lambda r: r.fulfill(json={"format": 1, "moved_to": NEW, "closes_on": "2027-01-11"}))
        _hide(page)
        _show(page)
        page.wait_for_selector("#move-modal-close", state="visible")
        assert _lines(page)[0] == "1월 11일부터는 새 주소에서만 쓸 수 있습니다."
    finally:
        ctx.close()


def test_막힌_뒤에_연결이_끊기면_돌아올_때_풀린다(browser):
    """집에서 막힌 앱을 연결이 없는 곳에서 다시 본다. 옮길 수 없는 때이므로 저장된 장을 읽게 둔다."""
    ctx = _ctx(browser, closes_on=CLOSED)
    ctx.add_init_script(_VISIBILITY_STUB + "window.__line = true; Object.defineProperty(navigator, 'onLine', { get: () => window.__line });")
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/john/3")
        page.wait_for_selector(DIALOG)
        _hide(page)
        _show(page)
        page.wait_for_timeout(700)
        assert page.locator("#move-modal").is_visible(), "연결이 있으면 그대로 막는다"
        page.evaluate("() => { window.__line = false; }")
        _hide(page)
        _show(page)
        page.wait_for_selector("#move-modal", state="hidden", timeout=5000)
        assert not page.evaluate("() => document.querySelector('main#app').inert")
        page.evaluate("() => { window.__line = true; }")
        _hide(page)
        _show(page)
        page.wait_for_selector(DIALOG)
        assert page.locator("#move-modal-title").text_content() == CLOSED_TITLE
    finally:
        ctx.close()


@pytest.mark.parametrize("path,window_", [("/bookmarks", "#bookmark-drawer"), ("/settings", ".settings-popover")])
def test_막힌_동안_뒤로_가도_다른_창이_열리지_않는다(browser, path, window_):
    """큰 화면에서 /bookmarks와 /settings는 창을 여는 주소다. 막힌 안내 위에 열리고, 그 창을 닫으면 뒤 화면을 쓸 수 있게 되었다."""
    ctx = _ctx(browser, closes_on=CLOSED)
    ctx.add_init_script(_VISIBILITY_STUB + "window.__line = false; Object.defineProperty(navigator, 'onLine', { get: () => window.__line });")
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}{path}")
        page.wait_for_selector(window_ + ":not([hidden])")
        page.evaluate("() => window.navigate('/john/3')")
        page.wait_for_selector(".verse")
        page.wait_for_timeout(2000)
        page.evaluate("() => { window.__line = true; }")
        _hide(page)
        _show(page)
        page.wait_for_selector(DIALOG)
        page.go_back()
        page.wait_for_url(f"**{path}")
        page.wait_for_timeout(1000)
        assert page.locator(window_).first.is_hidden()
        assert page.evaluate("() => document.querySelector('main#app').inert")
    finally:
        ctx.close()


def test_막힌_안내_뒤의_장은_읽은_것으로_세지_않는다(browser):
    ctx = _ctx(browser, closes_on=CLOSED)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/ps/117")
        page.wait_for_selector(DIALOG)
        page.wait_for_timeout(13_000)   # 화면에 다 보이는 장은 10초 보이면 센다(ADR-069 §1)
        assert page.evaluate("() => window.readingProgress.chapterCount(window.syncStoreV2.loadReading(), 'ps', 117)") == 0
    finally:
        ctx.close()


def test_자동_업데이트를_껐으면_업데이트_모달이_먼저_뜬다(browser):
    ctx = _ctx(browser, closes_on=CLOSED)
    _route_notes(ctx, {})
    ctx.add_init_script(AUTO_OFF + _responding("2.4.5"))
    page = ctx.new_page()
    try:
        page.goto(BASE)
        page.wait_for_selector("#update-modal:not([hidden])")
        page.wait_for_timeout(2500)
        assert page.locator("#move-modal").is_hidden()
        page.click("#update-modal-later")
        page.wait_for_selector(DIALOG)
        assert page.locator("#move-modal-title").text_content() == CLOSED_TITLE
    finally:
        ctx.close()


@pytest.mark.parametrize("closes_on", ["2099-12-25", CLOSED])
@pytest.mark.parametrize("size", [(320, 568), (568, 320)])
def test_날짜와_저장_단추가_있어도_작은_화면_안에_있다(browser, size, closes_on):
    ctx = _ctx(browser, closes_on=closes_on, viewport={"width": size[0], "height": size[1]}, user_agent=IPHONE_UA, has_touch=True)
    page = ctx.new_page()
    try:
        page.goto(BASE)
        page.wait_for_function("() => window.appStorage")
        page.evaluate("(m) => { localStorage.setItem('bible-font-size', String(Math.max(...window.appStorage.FONT_SIZES))); window.appStorage.saveBookmarks(m); }", MARKS)
        page.reload()
        page.wait_for_selector(DIALOG)
        targets = [page.locator(BUTTONS).nth(0), page.locator(BUTTONS).nth(1)]
        if closes_on == CLOSED:
            page.click(EXPORT)   # 저장한 뒤의 글까지 보인 높이
            targets.append(page.locator(EXPORT))
        box = page.locator("#move-modal").bounding_box()
        assert box["x"] >= 0 and box["y"] >= 0 and box["x"] + box["width"] <= size[0] and box["y"] + box["height"] <= size[1], json.dumps(box)
        assert page.evaluate("() => { const m = document.getElementById('move-modal'); return m.scrollWidth <= m.clientWidth; }")
        for target in targets:
            target.click(trial=True)
            assert target.bounding_box()["height"] >= 44
    finally:
        ctx.close()
