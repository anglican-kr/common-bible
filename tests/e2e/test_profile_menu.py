"""E2E: 프로필 단추와 메뉴, 설정으로 가는 길(ADR-092 §1-§3).

휴대폰은 홈의 인사말 줄 끝, 큰 화면은 상단 바의 오른쪽 끝에 프로필 단추가 있다. 메뉴는 그 아래에 열리고, 휴대폰에서는 뒤를 덮는다.
연결한 상태는 동기화 모듈의 두 함수(`isAuthenticated`, `getUserEmail`)를 바꾸고 로그인 상태가 바뀔 때 부르는 함수
(`rebuildDriveSyncSection`)를 불러 흉내 낸다. 실제 로그인은 test_drive_sync.py가 본다.
"""

from .conftest import BASE_URL, CLEAR_APP_STORAGE, IPHONE_UA, MOBILE_VIEWPORT, wait_app_ready

MENU = "#profile-menu"
HOME_BTN = ".home-greeting .profile-btn"
BAR_BTN = "#settings-anchor .profile-btn"

# 연결한 상태로 바꾼다(동기화 모듈의 두 함수만, 로그인은 하지 않는다).
SIGN_IN = """(email) => {
  window.driveSync.isAuthenticated = () => true;
  window.driveSync.getUserEmail = () => email;
  window.rebuildDriveSyncSection();
}"""

# 눌러서 포커스를 받는 메뉴의 줄과 단추의 높이. 44px 이상이어야 한다(DESIGN.md §8). 메뉴가 커지며 나타나는 동안은 작게 재므로
# 그 움직임이 끝난 뒤에 잰다.
TARGETS = f"""async () => {{ await Promise.all(document.querySelector('{MENU}').getAnimations().map((a) => a.finished));
  return [...document.querySelectorAll('{MENU} :is(button, .profile-menu-item)')]
    .map((e) => [e.textContent.trim(), Math.round(e.getBoundingClientRect().height)]); }}"""


def _phone(browser, *, size=None, script=""):
    ctx = browser.new_context(viewport=size or MOBILE_VIEWPORT, user_agent=IPHONE_UA, has_touch=True, is_mobile=True)
    ctx.add_init_script(CLEAR_APP_STORAGE + script)
    page = ctx.new_page()
    page.goto(f"{BASE_URL}/")
    wait_app_ready(page)
    page.wait_for_selector(HOME_BTN)
    return ctx, page


def _desktop(browser):
    ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    page.goto(f"{BASE_URL}/")
    wait_app_ready(page)
    page.wait_for_selector(BAR_BTN)
    return ctx, page


def _box(page, selector):
    return page.locator(selector).bounding_box()


def test_menu_for_someone_not_connected(browser):
    """연결하지 않은 사람의 메뉴는 「Google 계정 연결」 단추와 설명, 「설정」, 맨 아래의 저작권과 버전이다. 기능이 없는 줄(독서 통계,
    알림, 편집)은 없다. 휴대폰에서는 뒤를 덮고, 메뉴는 단추 바로 아래에서 단추의 오른쪽 끝에 맞춘다(ADR-092 §2)."""
    ctx, page = _phone(browser)
    try:
        btn = page.locator(HOME_BTN)
        assert btn.locator("svg.profile-person").count() == 1   # 사람 아이콘
        assert btn.get_attribute("aria-expanded") == "false"
        btn.click()
        menu = page.locator(MENU)
        menu.wait_for(state="visible")
        assert btn.get_attribute("aria-expanded") == "true"
        assert menu.get_attribute("role") == "dialog"
        assert menu.get_by_role("button", name="Google 계정 연결").is_visible()
        assert menu.locator(".profile-connect-note").inner_text() == "북마크와 읽기 기록을 여러 기기에서 이어 봅니다"
        assert menu.locator(".profile-menu-item").all_inner_texts() == ["설정"]
        for gone in ("독서 통계", "알림", "편집"):
            assert menu.get_by_text(gone, exact=True).count() == 0, gone
        assert menu.locator(".profile-menu-about").inner_text().startswith("© 대한성공회, Via Media")
        assert page.locator(".profile-menu-scrim").is_visible()
        for name, height in page.evaluate(TARGETS):
            assert height >= 44, (name, height)
        page.evaluate(f"() => Promise.all(document.querySelector('{MENU}').getAnimations().map((a) => a.finished))")
        b, m = _box(page, HOME_BTN), _box(page, MENU)
        assert b["y"] + b["height"] <= m["y"] <= b["y"] + b["height"] + 12, (b, m)
        assert abs((b["x"] + b["width"]) - (m["x"] + m["width"])) <= 1, (b, m)
    finally:
        ctx.close()


def test_menu_closes_on_escape_or_outside_and_gives_focus_back(browser):
    """키보드로 열면 첫 단추에 포커스가 가고, Esc를 누르면 닫혀 포커스가 프로필 단추로 돌아간다. 뒤를 누르면 닫힌다(ADR-092 §2)."""
    ctx, page = _phone(browser)
    try:
        page.locator(HOME_BTN).focus()
        page.keyboard.press("Enter")
        page.locator(MENU).wait_for(state="visible")
        assert page.evaluate("() => document.activeElement.textContent") == "Google 계정 연결"
        page.keyboard.press("Escape")
        page.locator(MENU).wait_for(state="hidden")
        assert page.evaluate("() => document.activeElement.matches('.home-greeting .profile-btn')")
        assert page.locator(HOME_BTN).get_attribute("aria-expanded") == "false"
        page.locator(HOME_BTN).click()
        page.locator(MENU).wait_for(state="visible")
        page.mouse.click(30, 700)   # 뒤를 덮은 곳
        page.locator(MENU).wait_for(state="hidden")
        assert page.locator(".profile-menu-scrim").is_hidden()
        assert page.evaluate("() => location.pathname") == "/"
    finally:
        ctx.close()


def test_connect_button_starts_the_sign_in(browser):
    """「Google 계정 연결」은 설정의 「연결」과 같이 로그인을 시작하고, 메뉴는 먼저 닫힌다(ADR-092 §2)."""
    ctx, page = _phone(browser)
    try:
        page.evaluate("() => { window.__signIns = 0; window.driveSync.signIn = () => { window.__signIns++; }; }")
        page.locator(HOME_BTN).click()
        page.locator(MENU).get_by_role("button", name="Google 계정 연결").click()
        page.locator(MENU).wait_for(state="hidden")
        assert page.evaluate("() => window.__signIns") == 1
    finally:
        ctx.close()


def test_connected_account_shows_its_first_letter_and_email(browser):
    """연결하면 단추가 이메일의 첫 글자가 되고, 메뉴의 머리 줄은 이메일이다. 열어 둔 메뉴도 바로 바뀐다(ADR-092 §1, §2)."""
    ctx, page = _phone(browser)
    try:
        page.locator(HOME_BTN).click()
        page.locator(MENU).wait_for(state="visible")
        page.evaluate(SIGN_IN, "joseph.kim@example.com")
        menu = page.locator(MENU)
        assert menu.locator(".profile-menu-email").inner_text() == "joseph.kim@example.com"
        assert menu.get_by_role("button", name="Google 계정 연결").count() == 0
        assert page.locator(f"{HOME_BTN} .profile-avatar").inner_text() == "J"
        assert page.locator(HOME_BTN).get_attribute("aria-label") == "프로필 메뉴"
        page.keyboard.press("Escape")
        page.evaluate("""() => { window.driveSync.isAuthenticated = () => false; window.rebuildDriveSyncSection(); }""")
        assert page.locator(f"{HOME_BTN} svg.profile-person").count() == 1
    finally:
        ctx.close()


def test_settings_back_button_goes_home(browser):
    """휴대폰의 설정 화면은 제목 표시줄 왼쪽의 ‹ 단추로 홈에 돌아간다. 주소로 바로 열어도 같다(ADR-092 §3)."""
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA, has_touch=True, is_mobile=True)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE_URL}/settings")
        wait_app_ready(page)
        back = page.locator("#page-title .settings-back-btn")
        back.wait_for()
        assert back.get_attribute("href") == "/" and back.get_attribute("aria-label") == "홈"
        assert back.bounding_box()["width"] >= 40
        back.click()
        page.wait_for_selector("#app > .home")
        assert page.evaluate("() => location.pathname") == "/"
        assert page.locator("#page-title .settings-back-btn").count() == 0
    finally:
        ctx.close()


def test_large_screen_menu_opens_the_settings_popover_below_the_profile_button(browser):
    """큰 화면의 프로필 단추는 상단 바의 오른쪽 끝이고, 메뉴는 뒤를 덮지 않는다. 메뉴의 「설정」은 그 단추 아래에 설정 팝오버를 열고,
    주소는 그대로다. Esc로 닫으면 포커스는 프로필 단추로 돌아간다(ADR-092 §1-§3)."""
    ctx, page = _desktop(browser)
    try:
        assert page.locator(HOME_BTN).is_hidden()
        page.locator(BAR_BTN).click()
        page.locator(MENU).wait_for(state="visible")
        assert page.locator(".profile-menu-scrim").is_hidden()
        page.locator(f"{MENU} .profile-menu-item").click()
        pop = page.locator(".settings-popover")
        pop.wait_for(state="visible")
        assert page.locator(MENU).is_hidden()
        assert page.evaluate("() => location.pathname") == "/"
        b, p = _box(page, BAR_BTN), _box(page, ".settings-popover")
        assert p["y"] >= b["y"] + b["height"] - 1, (b, p)
        page.keyboard.press("Escape")
        pop.wait_for(state="hidden")
        assert page.evaluate("() => document.activeElement.matches('#settings-anchor .profile-btn')")
    finally:
        ctx.close()


def test_settings_address_on_a_large_screen_opens_the_popover(browser):
    """큰 화면에서 `/settings`로 열면 성서 목록 위에 설정 팝오버가 열린다(ADR-090 §2, ADR-092 §3)."""
    ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE_URL}/settings")
        wait_app_ready(page)
        page.locator(".settings-popover").wait_for(state="visible")
        assert page.locator(".book-list").count() == 1
    finally:
        ctx.close()


def test_menu_fits_a_320px_screen_with_large_text(browser):
    """폭 320px에 글자 24px에서도 메뉴는 화면 안에 있고 가로로 넘치지 않으며, 줄은 44px 이상이다. 긴 이메일도 같다."""
    ctx, page = _phone(browser, size={"width": 320, "height": 568}, script="localStorage.setItem('bible-font-size', '24');")
    try:
        for signed_in in (False, True):
            if signed_in:
                page.evaluate(SIGN_IN, "a.very.long.address.for.a.parish@example.com")
            page.locator(HOME_BTN).click()
            page.locator(MENU).wait_for(state="visible")
            page.evaluate(f"() => Promise.all(document.querySelector('{MENU}').getAnimations().map((a) => a.finished))")
            facts = page.evaluate(f"""() => {{ const m = document.querySelector('{MENU}'); const r = m.getBoundingClientRect();
              return {{ left: r.left, right: r.right, over: m.scrollWidth - m.clientWidth, page: document.documentElement.scrollWidth }}; }}""")
            assert facts["left"] >= 0 and facts["right"] <= 320 and facts["over"] <= 0 and facts["page"] <= 320, (signed_in, facts)
            for name, height in page.evaluate(TARGETS):
                assert height >= 44, (signed_in, name, height)
            page.keyboard.press("Escape")
            page.locator(MENU).wait_for(state="hidden")
    finally:
        ctx.close()


def test_menu_closes_when_its_button_hides_in_the_large_layout(browser):
    """홈의 단추로 연 메뉴는 창이 큰 화면이 되어 그 단추가 숨으면 닫힌다. 화면 밖에 열린 채 포커스를 가두지 않는다(ADR-092 §2)."""
    ctx, page = _phone(browser, size={"width": 600, "height": 900})
    try:
        page.locator(HOME_BTN).click()
        page.locator(MENU).wait_for(state="visible")
        page.set_viewport_size({"width": 1100, "height": 900})
        page.locator(MENU).wait_for(state="hidden")
        assert page.locator(".profile-menu-scrim").is_hidden()
    finally:
        ctx.close()
