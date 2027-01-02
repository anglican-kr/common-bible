"""E2E: 프로필 단추와 메뉴, 설정으로 가는 길(ADR-092 §1-§3), 프로필 편집(ADR-094 §3, §4).

휴대폰은 홈의 인사말 줄 끝, 큰 화면은 상단 바의 오른쪽 끝에 프로필 단추가 있다. 메뉴는 그 아래에 열리고, 뒤를 어둡게 덮지 않는다.
연결한 상태는 동기화 모듈의 두 함수(`isAuthenticated`, `getUserEmail`)를 바꾸고 로그인 상태가 바뀔 때 부르는 함수
(`rebuildDriveSyncSection`)를 불러 흉내 낸다. 실제 로그인은 test_drive_sync.py가 본다.
"""

import pytest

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


# 줄 묶음의 첫 줄과 끝 줄의 글자가 위아래 구분선에서 떨어진 거리(#1171). 머리 줄과 저작권 줄의 글자가 구분선에서 떨어진 거리(12px)보다
# 좁으면 그 줄만 구분선에 붙어 보인다. 메뉴가 커지며 나타나는 동안은 작게 재므로 그 움직임이 끝난 뒤에 잰다.
ITEM_GAPS = f"""async () => {{ const m = document.querySelector('{MENU}');
  await Promise.all(m.getAnimations().map((a) => a.finished));
  const labels = [...m.querySelectorAll('.profile-menu-items .profile-menu-label')].map((e) => e.getBoundingClientRect());
  const above = m.querySelector('.profile-menu-head, .profile-menu-connect').getBoundingClientRect().bottom;
  const below = m.querySelector('.profile-menu-about').getBoundingClientRect().top;
  return [Math.round(labels[0].top - above), Math.round(below - labels[labels.length - 1].bottom)]; }}"""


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
    """연결하지 않은 사람의 메뉴는 「Google 계정 연결」 단추와 설명, 「프로필 편집」, 「전례독서 알림」(ADR-109 §7), 「독서 여정」(ADR-102 §1), 「설정」, 맨 아래의
    저작권과 버전이다. 기능이 없는 줄(알림)과 머리 줄의 「편집」은 없다. 줄 묶음은 위아래 구분선에서 띄운다(#1171). 휴대폰에서도 뒤를 어둡게 하지 않고(막은 투명하다), 메뉴는 단추 바로 아래에서 단추의 오른쪽
    끝에 맞춘다(ADR-092 §2)."""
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
        # 브라우저 탭이라 「앱 설치」가 맨 위다(ADR-092 §2). 연결하지 않아도 이름은 정한다: 「설정」 위의 「프로필 편집」(ADR-094 §3). 「독서 여정」과 「전례독서 알림」은 「설정」 위(ADR-102 §1, ADR-109 §7).
        assert menu.locator(".profile-menu-item").all_inner_texts() == ["앱 설치", "프로필 편집", "전례독서 알림", "독서 여정", "설정"]
        for gone in ("알림", "편집"):
            assert menu.get_by_text(gone, exact=True).count() == 0, gone
        assert menu.locator(".profile-menu-about").inner_text().startswith("© 대한성공회, Via Media")
        assert page.locator(".profile-menu-scrim").evaluate("(e) => getComputedStyle(e).backgroundColor") == "rgba(0, 0, 0, 0)"
        for name, height in page.evaluate(TARGETS):
            assert height >= 44, (name, height)
        assert all(gap >= 12 for gap in page.evaluate(ITEM_GAPS)), page.evaluate(ITEM_GAPS)
        page.evaluate(f"() => Promise.all(document.querySelector('{MENU}').getAnimations().map((a) => a.finished))")
        b, m = _box(page, HOME_BTN), _box(page, MENU)
        assert b["y"] + b["height"] <= m["y"] <= b["y"] + b["height"] + 12, (b, m)
        assert abs((b["x"] + b["width"]) - (m["x"] + m["width"])) <= 1, (b, m)
    finally:
        ctx.close()


def test_앱_설치는_메뉴를_닫고_안내를_열며_닫으면_포커스가_프로필_단추로_온다(browser):
    """설정에서 옮긴 줄이다(사용자 지시 2026-12-26). 다른 줄과 같은 모양이고, 설치한 앱에는 없다."""
    ctx, page = _phone(browser)
    try:
        page.locator(HOME_BTN).click()
        row = page.locator(MENU).get_by_role("button", name="앱 설치", exact=True)
        same = "(e) => { const c = getComputedStyle(e), r = e.getBoundingClientRect(); return [c.fontSize, c.fontFamily, c.color, c.borderTopWidth, r.left, r.width]; }"
        page.evaluate(f"() => Promise.all(document.querySelector('{MENU}').getAnimations().map((a) => a.finished))")
        assert row.evaluate(same) == page.locator(f"{MENU} .profile-menu-item[href='/settings']").evaluate(same)
        row.click()
        page.wait_for_selector("#install-modal:not([hidden])")
        assert page.locator(MENU).is_hidden()
        page.keyboard.press("Escape")
        page.wait_for_selector("#install-modal", state="hidden")
        page.wait_for_function("() => document.activeElement?.classList.contains('profile-btn')")
    finally:
        ctx.close()
    ctx, page = _phone(browser, script="\nObject.defineProperty(navigator, 'standalone', { get: () => true });")
    try:
        page.locator(HOME_BTN).click()
        page.wait_for_selector(MENU)
        assert page.locator(f"{MENU} .profile-menu-item").all_inner_texts() == ["프로필 편집", "전례독서 알림", "독서 여정", "설정"]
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
        # 메뉴 밖에 보이는 홈의 「감사성찬례」 같은 링크를 눌러도 메뉴만 닫힌다(투명한 막이 누름을 받는다)
        spot = page.evaluate(f"""() => {{ const m = document.querySelector('{MENU}').getBoundingClientRect();
          for (const a of document.querySelectorAll('#app a[href], #tab-bar a[href]')) {{
            const r = a.getBoundingClientRect(), x = r.left + 12, y = r.top + r.height / 2;
            if (r.width && y > 0 && y < innerHeight && x > 0 && (x < m.left || y > m.bottom) && a.getAttribute('href') !== '/') return [x, y];
          }} return null; }}""")
        assert spot, "메뉴 밖에 보이는 링크가 없다"
        page.touchscreen.tap(*spot)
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


# 메뉴가 열렸고 포커스가 그 화면을 연 항목에 있는가. 홈의 스크롤과 방문 기록의 길이도 돌려준다.
MENU_FACTS = f"""(href) => ({{
  open: !document.querySelector('{MENU}').hidden, expanded: document.querySelector('{HOME_BTN}').getAttribute('aria-expanded'),
  focus: document.activeElement.matches(`{MENU} a[href="${{href}}"]`), y: Math.round(window.scrollY), length: history.length,
  path: location.pathname }})"""


def _back_to_menu(page):
    """‹ 단추를 누르고 메뉴가 열린 홈을 기다린다. 늦게 오는 스크롤에도 메뉴가 열려 있는지 보려고 조금 더 기다린다."""
    page.locator("#page-title .settings-back-btn").click()
    page.wait_for_selector("#app > .home")
    page.locator(MENU).wait_for(state="visible")
    page.wait_for_timeout(400)


def _scroll_home(page, y=12):
    """홈을 내린다(움직임 없이). 기본값은 프로필 단추가 화면 안에 남는 만큼이다. 메뉴를 열려면 단추를 눌러야 하기 때문이다.
    @returns 내린 자리"""
    page.evaluate("(y) => window.scrollTo({ top: y, behavior: 'instant' })", y)
    page.wait_for_timeout(100)
    return page.evaluate("() => Math.round(window.scrollY)")


def test_settings_back_button_returns_to_the_home_as_it_was_with_the_menu_open(browser):
    """프로필 메뉴의 「설정」으로 들어간 화면에서 ‹을 누르면 앞 화면인 홈으로 돌아간다. 홈은 내려 둔 자리 그대로이고 프로필 메뉴가 열려 있으며
    포커스는 메뉴의 「설정」이다. 방문 기록을 하나 되돌아가므로 새 기록이 쌓이지 않는다(사용자 결정 2026-12-23, #1053, ADR-092 §3).
    설정 화면을 내린 뒤에 눌러도 늦게 오는 스크롤에 메뉴가 닫히지 않는다(#1048. #1067부터 홈의 프로필 단추가 고정되어 스크롤로는 메뉴를
    닫지 않으므로, 이 확인은 늦은 스크롤을 거르는 장치가 아니라 결과를 본다). 메뉴를 닫으면 포커스는 홈의 프로필 단추다."""
    ctx, page = _phone(browser, size={"width": 390, "height": 320})
    try:
        y = _scroll_home(page)
        assert y == 12, y   # 홈이 화면보다 길다
        length = page.evaluate("() => history.length")
        page.locator(HOME_BTN).click()
        page.locator(MENU).locator("a[href='/settings']").click()
        page.wait_for_selector(".settings-view .btn-group")
        back = page.locator("#page-title .settings-back-btn")
        assert back.get_attribute("href") == "/" and back.get_attribute("aria-label") == "홈"
        assert back.bounding_box()["width"] >= 40
        page.evaluate("() => window.scrollTo(0, document.documentElement.scrollHeight)")
        page.wait_for_function("() => window.scrollY > 300")
        _back_to_menu(page)
        facts = page.evaluate(MENU_FACTS, "/settings")
        assert facts == {"open": True, "expanded": "true", "focus": True, "y": y, "length": length + 1, "path": "/"}, facts
        page.keyboard.press("Escape")
        assert page.locator(MENU).is_hidden()
        assert page.evaluate("(sel) => document.activeElement.matches(sel)", HOME_BTN)
        # 시스템의 뒤로 가기는 방금 떠난 설정으로 돌아오지 않는다. 앞으로 가기는 설정이다
        page.go_forward()
        page.wait_for_selector(".settings-view")
        page.go_back()
        page.wait_for_selector("#app > .home")
        assert page.evaluate("() => location.pathname") == "/"
    finally:
        ctx.close()


def test_profile_editor_back_button_returns_to_the_home_with_the_menu_open(browser):
    """「프로필 편집」도 같다. 홈은 내려 둔 자리 그대로, 메뉴가 열려 있고 포커스는 메뉴의 「프로필 편집」이다. 고친 이름은 ‹을 누르며 칸을
    떠날 때 저장된다(#1053, ADR-094 §4)."""
    ctx, page = _phone(browser, size={"width": 390, "height": 320})
    try:
        y = _scroll_home(page)
        length = page.evaluate("() => history.length")
        page.locator(HOME_BTN).click()
        page.locator(MENU).get_by_text("프로필 편집", exact=True).click()
        page.wait_for_selector(EDIT_VIEW)
        page.locator("#profile-view-name-input").fill("요셉")
        _back_to_menu(page)
        facts = page.evaluate(MENU_FACTS, "/profile")
        assert facts == {"open": True, "expanded": "true", "focus": True, "y": y, "length": length + 1, "path": "/"}, facts
        assert page.evaluate("() => window.syncStoreV2.loadProfile().name.v") == "요셉"
    finally:
        ctx.close()


def test_settings_opened_by_its_address_goes_back_to_the_home_with_the_menu_open(browser):
    """주소로 바로 연 설정 화면에는 앞 화면이 없다. ‹을 누르면 그 기록을 홈으로 바꾸고 메뉴를 연다. 기록이 늘지 않아 시스템의 뒤로 가기가
    설정으로 돌아오지 않는다(#1053). 새로 고친 설정 화면은 앞 화면(홈)이 그대로 있어 그리로 돌아간다."""
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA, has_touch=True, is_mobile=True)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE_URL}/settings")
        wait_app_ready(page)
        page.wait_for_selector(".settings-view .btn-group")
        length = page.evaluate("() => history.length")
        _back_to_menu(page)
        facts = page.evaluate(MENU_FACTS, "/settings")
        assert facts == {"open": True, "expanded": "true", "focus": True, "y": 0, "length": length, "path": "/"}, facts
        # 메뉴로 들어간 뒤 새로 고쳐도 ‹은 앞의 홈으로 돌아간다
        page.keyboard.press("Escape")
        page.locator(HOME_BTN).click()
        page.locator(MENU).locator("a[href='/settings']").click()
        page.wait_for_selector(".settings-view .btn-group")
        page.reload()
        page.wait_for_selector(".settings-view .btn-group")
        length = page.evaluate("() => history.length")
        page.evaluate("() => { window.__pops = 0; addEventListener('popstate', () => window.__pops++); }")
        _back_to_menu(page)
        facts = page.evaluate(MENU_FACTS, "/settings")
        assert facts["open"] and facts["focus"] and facts["length"] == length and facts["path"] == "/", facts
        assert page.evaluate("() => window.__pops") == 1   # 홈으로 바꾼 것이 아니라 방문 기록을 하나 되돌아갔다
    finally:
        ctx.close()


def test_settings_opened_from_the_lectionary_goes_back_to_it(browser):
    """전례독서 ⓘ 안내의 설정 링크로 들어간 설정 화면에서 ‹을 누르면 그 전례독서로 돌아간다. 내려 둔 자리 그대로이고, ⓘ 안내는 연 채이며
    포커스는 「설정 열기」 링크다. 메뉴는 열지 않는다(사용자 결정 2026-12-23, #1053: ‹이 있는 화면은 앞 화면으로 그대로 돌아간다)."""
    ctx = browser.new_context(viewport={"width": 390, "height": 400}, user_agent=IPHONE_UA, has_touch=True, is_mobile=True)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE_URL}/lectionary/2026-12-10?office=morning")
        wait_app_ready(page)
        page.wait_for_selector(".lect-info-btn")
        page.locator(".lect-info-btn").click()
        link = page.locator(".lect-info-link")
        link.evaluate("(a) => a.scrollIntoView({ block: 'center', behavior: 'instant' })")
        page.wait_for_timeout(100)
        y = page.evaluate("() => Math.round(window.scrollY)")
        assert y > 0, y   # 전례독서를 내린 자리다
        path = page.evaluate("() => location.pathname + location.search")
        length = page.evaluate("() => history.length")
        link.click()
        page.wait_for_selector(".settings-view .btn-group")
        back = page.locator("#page-title .settings-back-btn")
        assert back.get_attribute("aria-label") == "뒤로"   # 홈이 아니라 앞 화면으로 간다
        back.click()
        page.wait_for_selector(".lect-info-btn")
        page.wait_for_timeout(400)
        assert page.evaluate("() => location.pathname + location.search") == path
        assert abs(page.evaluate("() => window.scrollY") - y) <= 2
        assert page.evaluate("() => history.length") == length + 1
        assert page.locator(MENU).is_hidden()
        # 열어 둔 ⓘ 안내도 연 채이고, 포커스는 누른 「설정 열기」 링크다(사용자 결정 2026-12-23, #1053)
        assert page.locator(".lect-info").is_visible()
        assert page.locator(".lect-info-btn").get_attribute("aria-expanded") == "true"
        page.wait_for_function("() => document.activeElement?.matches('.lect-info-link')")
        assert abs(page.evaluate("() => window.scrollY") - y) <= 2   # 포커스를 옮겨도 자리는 그대로다
        # 표시는 한 번만 쓴다. 안내를 닫고 같은 기록을 다시 그리면 닫힌 채다
        page.locator(".lect-info-btn").click()
        page.evaluate("() => window.route()")
        page.wait_for_timeout(400)
        assert page.locator(".lect-info").is_hidden()
    finally:
        ctx.close()


def test_browser_back_from_settings_returns_to_the_previous_screen(browser):
    """시스템의 뒤로 가기(브라우저 기록)는 그대로 앞 화면으로 가고 프로필 메뉴를 열지 않는다. 화면의 ‹ 단추만 메뉴를 연다(#1048)."""
    ctx, page = _phone(browser)
    try:
        page.locator(HOME_BTN).click()
        page.locator(MENU).get_by_text("설정", exact=True).click()
        page.wait_for_selector(".settings-view")
        page.go_back()
        page.wait_for_selector("#app > .home")
        page.wait_for_timeout(300)
        assert page.locator(MENU).is_hidden()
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
        assert all(gap >= 12 for gap in page.evaluate(ITEM_GAPS)), page.evaluate(ITEM_GAPS)   # #1171
        page.locator(f"{MENU} .profile-menu-item[href='/settings']").click()
        pop = page.locator(".settings-popover")
        pop.wait_for(state="visible")
        page.locator(MENU).wait_for(state="hidden")   # it fades out on the large layout (ADR-097 §11)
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
        assert page.locator(".book-list").count() >= 1   # 큰 화면의 성서 목록은 구분마다 목록이다(ADR-099 §5)
    finally:
        ctx.close()


def test_menu_fits_a_320px_screen_with_large_text(browser):
    """폭 320px에 글자 24px에서도 메뉴는 화면 안에 있고 가로로 넘치지 않으며, 줄은 44px 이상이고 줄 묶음은 위아래 구분선에서 띄운다.
    긴 이메일도 같다."""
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
            assert all(gap >= 12 for gap in page.evaluate(ITEM_GAPS)), (signed_in, page.evaluate(ITEM_GAPS))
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


# ── 프로필 편집(ADR-094) ─────────────────────────────────────────────────────

import base64
import io
import pathlib
import struct
import zlib

EDIT_VIEW = ".profile-edit-view"
EDIT_POPOVER = ".profile-edit-popover"
PICTURE = "https://lh3.googleusercontent.com/a/e2e-photo=s96-c"


def _png(w, h, rgb=(40, 120, 80)):
    """A plain PNG of w×h, made without a library."""
    raw = b"".join(b"\x00" + bytes(rgb) * w for _ in range(h))
    def chunk(t, d):
        return struct.pack(">I", len(d)) + t + d + struct.pack(">I", zlib.crc32(t + d) & 0xffffffff)
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", w, h, 8, 2, 0, 0, 0))
            + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b""))


def _serve_picture(ctx, calls):
    """Google의 사진 호스트를 흉내 낸다. 받은 주소를 `calls`에 적는다."""
    def handle(route):
        calls.append(route.request.url)
        route.fulfill(status=200, content_type="image/png", body=_png(96, 96), headers={"access-control-allow-origin": "*"})
    ctx.route("https://lh3.googleusercontent.com/**", handle)


# 연결하고 계정의 이름과 사진 주소를 넘긴다(state-machine.js가 하는 일).
ACCOUNT = """([email, name, picture]) => {
  window.driveSync.isAuthenticated = () => true;
  window.driveSync.getUserEmail = () => email;
  window.appProfile.onAccountInfo({ hash: window.syncAccounts.rememberedHash() ?? 'e2e-hash', email, name, picture });
  window.rebuildDriveSyncSection();
}"""


def test_name_can_be_set_without_connecting_and_greets_on_the_home(browser):
    """연결하지 않아도 「프로필 편집」에서 이름을 정한다. 사진과 카메라 표시는 없고, 「Google 계정 연결」 줄이 있다. 정한 이름은 홈의
    인사말이 쓰고, 비우면 앱의 이름으로 돌아간다(ADR-094 §3, §7)."""
    ctx, page = _phone(browser)
    try:
        assert page.locator(".home-greeting-text").inner_text() == "Via Media"
        page.locator(HOME_BTN).click()
        page.locator(MENU).get_by_text("프로필 편집", exact=True).click()
        page.wait_for_url(f"{BASE_URL}/profile")
        view = page.locator(EDIT_VIEW)
        view.wait_for()
        assert page.locator("#page-title").inner_text().strip() == "프로필 편집"
        assert view.locator(".profile-edit-camera").count() == 0
        assert view.locator("svg.profile-person").count() == 1
        assert view.get_by_text("Google 계정 연결", exact=True).is_visible()
        assert view.get_by_text("로그아웃", exact=True).count() == 0
        name = view.locator("#profile-view-name-input")
        name.fill("  요셉 ")
        name.press("Enter")
        assert page.evaluate("() => window.syncStoreV2.loadProfile().name.v") == "요셉"
        assert name.input_value() == "요셉"
        page.locator(".settings-back-btn").click()
        page.wait_for_url(f"{BASE_URL}/")
        assert page.locator(".home-greeting-text").inner_text() == "주님께서 요셉과 함께"
        # 사람 아이콘은 그대로다: 단추로 연결하지 않은 것을 안다(ADR-092 §1).
        assert page.locator(f"{HOME_BTN} svg.profile-person").count() == 1
        page.evaluate("() => window.syncStoreV2.saveProfileEntry('name', null)")
        page.evaluate("() => window.appProfile.refresh()")
        assert page.locator(".home-greeting-text").inner_text() == "Via Media"
    finally:
        ctx.close()


def test_connected_menu_shows_the_account_name_photo_and_edit(browser):
    """연결하고 계정의 이름과 사진을 받으면 단추와 메뉴 머리가 사진이고, 머리 줄은 이름과 이메일 두 줄, 오른쪽에 「편집」이다. 사진은 한
    번만 256 크기로 받는다(ADR-094 §2, §3)."""
    calls = []
    ctx, page = _phone(browser)
    _serve_picture(ctx, calls)
    try:
        page.evaluate(ACCOUNT, ["joseph.kim@example.com", "김요셉", PICTURE])
        page.wait_for_selector(f"{HOME_BTN} img.profile-photo")
        assert calls == ["https://lh3.googleusercontent.com/a/e2e-photo=s256-c"]
        assert page.locator(f"{HOME_BTN} img.profile-photo").get_attribute("src").startswith("data:image/png;base64,")
        page.locator(HOME_BTN).click()
        menu = page.locator(MENU)
        assert menu.locator(".profile-menu-email").inner_text() == "김요셉"
        assert menu.locator(".profile-menu-sub").inner_text() == "joseph.kim@example.com"
        edit = menu.locator(".profile-menu-edit")
        assert edit.inner_text() == "편집"
        assert edit.bounding_box()["height"] >= 32
        # 같은 계정의 다음 알림에 사진 주소가 같으면 다시 받지 않는다.
        page.evaluate(ACCOUNT, ["joseph.kim@example.com", "김요셉", PICTURE])
        page.wait_for_timeout(300)
        assert len(calls) == 1
        edit.click()
        page.wait_for_url(f"{BASE_URL}/profile")
        view = page.locator(EDIT_VIEW)
        assert view.locator("#profile-view-name-input").input_value() == "김요셉"
        assert view.get_by_text("joseph.kim@example.com", exact=True).is_visible()
        assert view.get_by_role("button", name="가져오기").is_visible()
        logout = view.get_by_role("button", name="로그아웃")
        assert logout.is_visible()
        assert page.evaluate("() => getComputedStyle(document.querySelector('.profile-edit-logout')).borderTopColor") != \
            page.evaluate("() => getComputedStyle(document.querySelector('.settings-card')).borderTopColor")
    finally:
        ctx.close()


def test_before_consenting_to_profile_the_button_is_the_email_initial(browser):
    """`profile` 범위 없이 연결한 사람(이름과 사진이 오지 않는다)은 이메일의 첫 글자를 보이고, 재촉하는 표시는 없다(ADR-094 §1)."""
    ctx, page = _phone(browser)
    try:
        page.evaluate(ACCOUNT, ["joseph.kim@example.com", None, None])
        assert page.locator(f"{HOME_BTN} .profile-avatar").inner_text() == "J"
        page.locator(HOME_BTN).click()
        menu = page.locator(MENU)
        assert menu.locator(".profile-menu-email").inner_text() == "joseph.kim@example.com"
        assert menu.locator(".profile-menu-sub").count() == 0
        assert page.locator(".home-greeting-text").inner_text() == "Via Media", "이메일은 인사말에 쓰지 않는다"
    finally:
        ctx.close()


def test_logout_opens_the_logout_dialog(browser):
    """프로필 편집의 「로그아웃」과 설정 「백업 & 동기화」의 「로그아웃」이 같은 확인 창을 연다(ADR-094 §5)."""
    ctx, page = _phone(browser)
    try:
        page.evaluate(ACCOUNT, ["joseph.kim@example.com", None, None])
        page.goto(f"{BASE_URL}/profile")
        wait_app_ready(page)
        page.evaluate(ACCOUNT, ["joseph.kim@example.com", None, None])
        page.locator(EDIT_VIEW).get_by_role("button", name="로그아웃").click()
        modal = page.locator("#drive-disconnect-modal")
        modal.wait_for(state="visible")
        assert modal.locator("h2").inner_text() == "로그아웃"
        assert modal.locator("#drive-disconnect-body").inner_text() == \
            "이 기기에서 Google 계정 연결을 끊고 동기화를 멈춥니다. 이 기기의 북마크와 기록은 남습니다."
        assert modal.locator("#drive-disconnect-file-question").inner_text() == \
            "이 기기의 동기화 파일도 Drive에서 삭제할까요? 다른 기기의 파일은 남습니다."
        assert [b.strip() for b in modal.locator("button").all_inner_texts()] == ["파일 유지", "파일도 삭제", "취소"]
        page.locator("#drive-disconnect-cancel").click()
        page.goto(f"{BASE_URL}/settings")
        wait_app_ready(page)
        page.evaluate(ACCOUNT, ["joseph.kim@example.com", None, None])
        page.locator(".settings-view").get_by_role("button", name="로그아웃").click()
        modal.wait_for(state="visible")
    finally:
        ctx.close()


def test_a_picked_photo_is_cropped_to_a_256_jpeg(browser, tmp_path):
    """카메라 표시는 터치 화면에서 「사진 고르기」와 「사진 찍기」를 연다. 고른 사진은 「이동 및 크기 조절」에서 원에 맞춰 256×256 JPEG으로
    저장되고 단추에 보인다. Esc는 위의 창부터 닫는다(ADR-094 §3, §4)."""
    picked = tmp_path / "wide.png"
    picked.write_bytes(_png(400, 200, (200, 60, 50)))
    ctx, page = _phone(browser)
    try:
        page.evaluate(ACCOUNT, ["joseph.kim@example.com", None, None])
        page.goto(f"{BASE_URL}/profile")
        wait_app_ready(page)
        page.evaluate(ACCOUNT, ["joseph.kim@example.com", None, None])
        view = page.locator(EDIT_VIEW)
        view.locator(".profile-edit-camera").click()
        menu = page.locator(".profile-photo-menu")
        menu.wait_for(state="visible")
        assert menu.locator("button").all_inner_texts() == ["사진 고르기", "사진 찍기"]
        for h in menu.locator("button").evaluate_all("(bs) => bs.map((b) => b.getBoundingClientRect().height)"):
            assert h >= 44
        assert page.locator("input.profile-photo-input[capture='user']").count() == 1
        page.keyboard.press("Escape")
        menu.wait_for(state="hidden")
        assert page.locator(EDIT_VIEW).is_visible(), "Esc는 사진 메뉴만 닫는다"
        view.locator(".profile-edit-camera").click()
        with page.expect_file_chooser() as fc:
            menu.get_by_text("사진 고르기").click()
        fc.value.set_files(str(picked))
        crop = page.locator(".profile-crop")
        crop.wait_for(state="visible")
        assert crop.locator("h2").inner_text() == "이동 및 크기 조절"
        stage = crop.locator(".profile-crop-stage").bounding_box()
        page.mouse.move(stage["x"] + stage["width"] / 2, stage["y"] + stage["height"] / 2)
        page.mouse.down()
        page.mouse.move(stage["x"] + stage["width"] / 2 + 40, stage["y"] + stage["height"] / 2)
        page.mouse.up()
        crop.get_by_role("button", name="선택").click()
        crop.wait_for(state="detached")
        size = page.evaluate("""() => new Promise((res) => {
          const v = window.syncStoreV2.loadProfile().photo.v;
          const img = new Image();
          img.onload = () => res([v.slice(0, 23), img.naturalWidth, img.naturalHeight, v.length]);
          img.src = v;
        })""")
        assert size[:3] == ["data:image/jpeg;base64,", 256, 256]
        assert size[3] < 120_000
        assert view.locator("img.profile-photo").count() == 1
    finally:
        ctx.close()


EDIT_STATE = """() => { const p = document.querySelector('.profile-edit-popover'), b = document.querySelector('#settings-anchor .profile-btn');
  const r = p.getBoundingClientRect(), br = b.getBoundingClientRect();
  const head = [...p.querySelector('.side-panel-head').children].map((c) => c.getAttribute('aria-label') || c.textContent.trim());
  return { id: p.id, role: p.getAttribute('role'), modal: p.getAttribute('aria-modal'), mode: p.dataset.sideMode ?? null,
    sidePanel: p.classList.contains('side-panel'), name: document.getElementById(p.getAttribute('aria-labelledby')).textContent,
    gap: Math.round(r.top - br.bottom), right: Math.round(r.right - br.right), w: Math.round(r.width), head,
    onTop: p.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)),
    inert: document.querySelector('main#app').inert }; }"""


def _large_chapter(browser, *, connected=True):
    """1280px PC의 창세기 1장. 연결했으면 메뉴 머리의 「편집」이, 연결하지 않았으면 메뉴의 「프로필 편집」이 편집을 연다."""
    ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    page.goto(f"{BASE_URL}/gen/1")
    wait_app_ready(page)
    page.wait_for_selector(BAR_BTN)
    if connected:
        page.evaluate(ACCOUNT, ["joseph.kim@example.com", None, None])
    return ctx, page


def _open_edit_popover(page, *, connected=True):
    page.locator(BAR_BTN).click()
    item = ".profile-menu-edit" if connected else ".profile-menu-item[href='/profile']"
    page.locator(MENU).locator(item).click()
    page.locator(EDIT_POPOVER).wait_for(state="visible")
    page.wait_for_function("s => document.querySelector(s).getAnimations().every((a) => a.playState === 'finished')", arg=EDIT_POPOVER)


def test_large_screen_opens_the_profile_editor_as_a_popover_under_the_profile_button(browser):
    """큰 화면에서 메뉴의 「편집」은 메뉴가 있던 자리, 곧 프로필 단추 아래 6px에 오른쪽 끝을 단추에 맞춘 팝오버를 연다(ADR-105 §5, #1147).
    이름 「프로필 편집」의 대화 상자이고 오른쪽 패널이 아니다. 머리는 「‹ 프로필 편집 … 닫기」다. 뒤를 막지도 어둡게 하지도 않고, 붙인
    북마크 패널을 닫지 않고 그 위에 뜬다. 마우스 화면에서는 카메라 표시가 바로 사진 고르기 창을 열고 팝오버는 남는다. Esc로 닫으면 포커스는
    프로필 단추로 돌아가고 북마크 패널은 그대로다. `/profile` 주소로 열어도 팝오버다(ADR-094 §4)."""
    ctx, page = _large_chapter(browser)
    try:
        page.click("#page-title .title-bookmark-btn")
        page.wait_for_selector("#bookmark-drawer[data-side-mode='dock']:not([hidden])")
        page.wait_for_timeout(450)
        _open_edit_popover(page)
        st = page.evaluate(EDIT_STATE)
        assert st["id"] == "profile-edit-panel" and st["role"] == "dialog" and st["modal"] == "true", st
        assert st["name"] == "프로필 편집" and st["mode"] is None and not st["sidePanel"], st
        assert st["gap"] == 6 and st["right"] == 0 and abs(st["w"] - 400) <= 1, st   # 22.25rem at the 18px root
        assert st["head"] == ["프로필 메뉴로 돌아가기", "프로필 편집", "닫기"], st
        assert st["onTop"] and not st["inert"], st
        assert page.get_by_role("dialog", name="프로필 편집").is_visible()
        assert page.locator(MENU).is_hidden()
        assert page.locator("#bookmark-drawer").is_visible()
        assert page.evaluate("() => document.documentElement.classList.contains('side-docked')")
        pop = page.locator(EDIT_POPOVER)
        with page.expect_file_chooser():
            pop.locator(".profile-edit-camera").click()
        assert page.locator(".profile-photo-menu:not([hidden])").count() == 0
        assert pop.is_visible(), "사진 고르기 창을 열어도 팝오버는 남는다"
        page.keyboard.press("Escape")
        pop.wait_for(state="hidden")
        assert page.evaluate("() => document.activeElement.matches('#settings-anchor .profile-btn')")
        assert page.locator("#bookmark-drawer").is_visible()
        page.goto(f"{BASE_URL}/profile")
        wait_app_ready(page)
        pop.wait_for(state="visible")
        assert page.evaluate("() => document.querySelector('.profile-edit-popover').dataset.sideMode ?? null") is None
    finally:
        ctx.close()


@pytest.mark.parametrize("how", ["outside", "close"])
def test_a_press_outside_or_close_shuts_the_profile_editor_with_focus_on_the_profile_button(browser, how):
    """바깥 누르기와 「닫기」는 메뉴로 돌아가지 않고 팝오버를 닫는다. 포커스는 프로필 단추로 돌아간다(Esc는 위 시험이 본다)."""
    ctx, page = _large_chapter(browser)
    try:
        _open_edit_popover(page)
        if how == "outside":
            page.mouse.click(300, 500)
        else:
            page.locator(f"{EDIT_POPOVER} .side-panel-close").click()
        page.locator(EDIT_POPOVER).wait_for(state="hidden")
        assert page.locator(MENU).is_hidden()
        assert page.evaluate("() => document.activeElement.matches('#settings-anchor .profile-btn')")
    finally:
        ctx.close()


@pytest.mark.parametrize("connected", [False, True], ids=["menu-item", "head-edit"])
def test_profile_editor_back_button_reopens_the_menu_with_focus_on_its_item(browser, connected):
    """연결하지 않았으면 메뉴의 「프로필 편집」이, 연결했으면 머리의 「편집」이 팝오버를 연다. 머리 왼쪽의 ‹(이름 「프로필 메뉴로
    돌아가기」, 44px 이상)를 누르면 팝오버가 닫히고 프로필 메뉴가 다시 열리며 포커스는 편집을 연 `/profile` 항목에 간다. 메뉴를 Esc로
    닫으면 포커스는 프로필 단추로 간다."""
    ctx, page = _large_chapter(browser, connected=connected)
    try:
        _open_edit_popover(page, connected=connected)
        back = page.get_by_role("button", name="프로필 메뉴로 돌아가기")
        box = back.bounding_box()
        assert box["width"] >= 44 and box["height"] >= 44, box
        back.click()
        page.locator(EDIT_POPOVER).wait_for(state="hidden")
        page.locator(MENU).wait_for(state="visible")
        assert page.evaluate("() => document.activeElement.matches(\"#profile-menu a[href='/profile']\")")
        page.keyboard.press("Escape")
        page.locator(MENU).wait_for(state="hidden")
        assert page.evaluate("() => document.activeElement.matches('#settings-anchor .profile-btn')")
    finally:
        ctx.close()


def test_pressing_the_photo_menu_over_the_profile_editor_does_not_close_it(browser):
    """터치로 쓰는 태블릿(1180 × 820)의 큰 화면에서는 카메라 표시가 사진 메뉴를 연다. 사진 메뉴는 팝오버 밖에 있지만 그 위를 누르는 것은
    바깥 누르기가 아니다. 팝오버는 열린 채이고, 사진 메뉴를 닫으면 팝오버가 남는다. 사진 메뉴가 열린 채 바깥을 누르면 Esc처럼 사진 메뉴만
    닫히고, 다음 누르기가 팝오버를 닫는다. ‹와 「로그아웃」은 사진 메뉴를 함께 닫는다."""
    ctx = browser.new_context(viewport={"width": 1180, "height": 820}, has_touch=True, is_mobile=True)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE_URL}/gen/1")
        wait_app_ready(page)
        if not page.evaluate("() => window.appHelpers.isTouchInput() && matchMedia('(pointer: coarse)').matches"):
            pytest.skip("this Chromium does not report a coarse, non-hovering pointer")
        page.wait_for_selector(BAR_BTN)
        page.evaluate(ACCOUNT, ["joseph.kim@example.com", None, None])
        _open_edit_popover(page)
        pop = page.locator(EDIT_POPOVER)
        pop.locator(".profile-edit-camera").click()
        menu = page.locator(".profile-photo-menu")
        menu.wait_for(state="visible")
        box = menu.bounding_box()
        assert box["x"] + box["width"] <= 1180 and box["y"] + box["height"] <= 820, box
        # The menu's own edge, between its items: a press on the menu, not on an item
        x, y = box["x"] + box["width"] / 2, box["y"] + 2   # the menu's top padding, above its first item
        assert page.evaluate("([x, y]) => document.elementFromPoint(x, y)?.matches('.profile-photo-menu')", [x, y])
        page.mouse.click(x, y)
        page.wait_for_timeout(300)
        assert pop.is_visible(), "a press on the photo menu is not a press outside the popover"
        page.keyboard.press("Escape")
        menu.wait_for(state="hidden")
        assert pop.is_visible(), "Escape closes the photo menu first"
        # A press in the popover (the name field) closes the menu too: the popover stops its clicks short of the document
        pop.locator(".profile-edit-camera").click()
        menu.wait_for(state="visible")
        pop.locator(".profile-name-input").click()
        menu.wait_for(state="hidden", timeout=2000)
        assert pop.is_visible()
        # A press outside with the photo menu open closes only the menu, as Escape does: one layer a press
        pop.locator(".profile-edit-camera").click()
        menu.wait_for(state="visible")
        page.mouse.click(100, 600)
        menu.wait_for(state="hidden")
        page.wait_for_timeout(300)
        assert pop.is_visible(), "the first press outside closes the photo menu only"
        page.mouse.click(100, 600)
        pop.wait_for(state="hidden")
        # The head's ‹ and 「로그아웃」 with the photo menu open: the menu goes with the popover, never left over what comes next
        _open_edit_popover(page)
        pop.locator(".profile-edit-camera").click()
        menu.wait_for(state="visible")
        pop.locator(".settings-popover-back").click()
        page.locator(MENU).wait_for(state="visible")
        menu.wait_for(state="hidden", timeout=2000)   # ‹ closes the photo menu with the popover
        page.keyboard.press("Escape")
        page.locator(MENU).wait_for(state="hidden")
        _open_edit_popover(page)
        pop.locator(".profile-edit-camera").click()
        menu.wait_for(state="visible")
        pop.locator(".profile-edit-logout").click()
        page.locator("#drive-disconnect-modal").wait_for(state="visible")
        pop.wait_for(state="hidden")
        menu.wait_for(state="hidden", timeout=2000)   # 「로그아웃」 leaves the editor: the photo menu and the popover both close
    finally:
        ctx.close()


def test_profile_editor_fits_a_320px_screen(browser):
    """폭 320px에서 프로필 편집이 옆으로 넘치지 않고, 누르는 줄과 단추가 44px 이상이다."""
    ctx, page = _phone(browser, size={"width": 320, "height": 640})
    try:
        page.evaluate(ACCOUNT, ["a.very.long.email.address.for.testing@example-university.ac.kr", None, None])
        page.goto(f"{BASE_URL}/profile")
        wait_app_ready(page)
        page.evaluate(ACCOUNT, ["a.very.long.email.address.for.testing@example-university.ac.kr", None, None])
        page.locator(EDIT_VIEW).wait_for()
        assert page.evaluate("() => document.documentElement.scrollWidth") <= 320
        for sel in (".profile-edit-camera", ".profile-edit-logout"):
            assert page.locator(sel).bounding_box()["height"] >= 44, sel
        # 글자를 가장 크게 해도 사진 메뉴가 화면 안에 있다.
        page.evaluate("() => { document.documentElement.style.fontSize = '24px'; }")
        page.locator(".profile-edit-camera").click()
        box = page.locator(".profile-photo-menu").bounding_box()
        assert box["x"] >= 8 and box["x"] + box["width"] <= 320 - 8 + 0.5, box
        right = page.evaluate("() => Math.max(...[...document.querySelectorAll('.profile-edit-view *')].map((e) => e.getBoundingClientRect().right))")
        assert right <= 320, right
    finally:
        ctx.close()


def test_a_button_pressed_right_after_typing_a_name_still_works(browser):
    """이름을 고친 직후 편집 화면의 단추를 누르면 그 누름이 그대로 간다. 칸을 떠나며 저장한 이름은 편집 화면을 다시 만들지 않고 그
    자리에서 고친다(ADR-094 §4)."""
    ctx, page = _desktop(browser)
    try:
        page.evaluate(ACCOUNT, ["joseph.kim@example.com", None, None])
        page.locator(BAR_BTN).click()
        page.locator(MENU).locator(".profile-menu-edit").click()
        pop = page.locator(EDIT_POPOVER)
        pop.wait_for(state="visible")
        pop.locator(".profile-name-input").fill("요셉")
        pop.get_by_role("button", name="로그아웃").click()
        page.locator("#drive-disconnect-modal").wait_for(state="visible")
        assert page.evaluate("() => window.syncStoreV2.loadProfile().name.v") == "요셉"
        assert page.locator(f"{BAR_BTN} .profile-avatar").inner_text() == "요"
    finally:
        ctx.close()


def test_offline_start_still_shows_the_account(browser):
    """동기화를 켜 둔 기기는 토큰을 받기 전(오프라인으로 연 앱)에도 계정의 이름과 사진을 보인다(ADR-094 §2, §3)."""
    calls = []
    ctx, page = _phone(browser)
    _serve_picture(ctx, calls)
    try:
        page.evaluate(ACCOUNT, ["joseph.kim@example.com", "김요셉", PICTURE])
        page.wait_for_selector(f"{HOME_BTN} img.profile-photo")
        # 토큰이 없는 상태: 동기화는 켜져 있고 계정의 이메일을 기억한다.
        page.evaluate("""() => {
          localStorage.setItem('bible-drive-sync', '1');
          window.driveSync.isAuthenticated = () => false;
          window.rebuildDriveSyncSection();
        }""")
        assert page.locator(f"{HOME_BTN} img.profile-photo").count() == 1
        page.locator(HOME_BTN).click()
        assert page.locator(MENU).locator(".profile-menu-email").inner_text() == "김요셉"
        assert page.locator(MENU).get_by_role("button", name="Google 계정 연결").count() == 0
        page.keyboard.press("Escape")
        # 저장한 로그인을 Google이 더 받지 않으면(다시 동의해야 하면) 연결하지 않은 사람으로 보이고 메뉴가 연결을 권한다.
        page.evaluate("""() => {
          window.driveSync.getStatus = () => 'NEEDS_CONSENT';
          window.rebuildDriveSyncSection();
        }""")
        assert page.locator(f"{HOME_BTN} svg.profile-person").count() == 1
        page.locator(HOME_BTN).click()
        assert page.locator(MENU).get_by_role("button", name="Google 계정 연결").is_visible()
        page.keyboard.press("Escape")
        page.evaluate("() => { window.driveSync.getStatus = () => 'OFFLINE'; window.rebuildDriveSyncSection(); }")
        assert page.locator(f"{HOME_BTN} img.profile-photo").count() == 1
        # 로그아웃하면(동기화를 끄고 이메일을 잊는다) 사람 아이콘이다.
        page.evaluate("""() => {
          localStorage.setItem('bible-drive-sync', '0');
          window.driveSync.getUserEmail = () => null;
          window.rebuildDriveSyncSection();
        }""")
        assert page.locator(f"{HOME_BTN} svg.profile-person").count() == 1
    finally:
        ctx.close()


def test_a_record_from_3_0_0_6_with_only_a_photo_still_asks_for_consent(browser):
    """3.0.0.6은 사진만 받은 계정도 `profile`을 받은 것으로 적었다(#1026). 그 기록이 남은 기기에서도 「이름과 사진 가져오기」는
    동의 화면으로 간다. 이름이 있는 기록은 받은 것으로 읽는다(ADR-094 §1)."""
    put = """([hasName]) => new Promise((res, rej) => {
      const r = indexedDB.open('bible-user-data', 1);
      r.onupgradeneeded = () => { for (const n of ['reading-log', 'meta', 'uploaded']) r.result.createObjectStore(n); };
      r.onsuccess = () => {
        const tx = r.result.transaction('meta', 'readwrite');
        tx.objectStore('meta').put({ hash: 'old-hash', name: hasName ? '김요셉' : null,
          picture: 'https://lh3.googleusercontent.com/a/x=s96-c', photo: null, hasProfile: true }, 'google-profile');
        tx.oncomplete = () => { r.result.close(); res(); };
        tx.onerror = () => rej(tx.error);
      };
      r.onerror = () => rej(r.error);
    })"""
    for has_name, wants_sign_in in ((False, True), (True, False)):
        ctx, page = _phone(browser)
        try:
            page.route("https://lh3.googleusercontent.com/**", lambda route: route.abort())
            page.evaluate(put, [has_name])
            page.reload()
            wait_app_ready(page)
            page.evaluate("""() => {
              window.__signIns = 0;
              window.driveSync.signIn = () => { window.__signIns++; };
              window.driveSync.isAuthenticated = () => true;
              window.driveSync.getUserEmail = () => 'joseph.kim@example.com';
              window.rebuildDriveSyncSection();
            }""")
            page.goto(f"{BASE_URL}/profile")
            wait_app_ready(page)
            page.evaluate("""() => {
              window.__signIns = 0;
              window.driveSync.signIn = () => { window.__signIns++; };
              window.driveSync.isAuthenticated = () => true;
              window.driveSync.getUserEmail = () => 'joseph.kim@example.com';
              window.rebuildDriveSyncSection();
            }""")
            page.locator(EDIT_VIEW).get_by_role("button", name="가져오기").click()
            assert page.evaluate("() => window.__signIns") == (1 if wants_sign_in else 0), has_name
        finally:
            ctx.close()


def test_a_grant_survives_a_token_answer_without_scope(browser):
    """`profile`을 받은 계정은 범위가 없는 토큰 응답(갱신)을 받아도 받은 것으로 남는다. 이름이 없는 계정도 「가져오기」가 동의 화면으로
    가지 않는다(ADR-094 §1)."""
    ctx, page = _phone(browser)
    try:
        page.route("https://lh3.googleusercontent.com/**", lambda route: route.abort())
        info = """([scope]) => {
          window.__signIns = 0;
          window.driveSync.signIn = () => { window.__signIns++; };
          window.driveSync.isAuthenticated = () => true;
          window.driveSync.getUserEmail = () => 'joseph.kim@example.com';
          window.appProfile.onAccountInfo({ hash: window.syncAccounts.rememberedHash() ?? 'e2e-hash', email: 'joseph.kim@example.com',
            name: null, picture: null, scope });
          window.rebuildDriveSyncSection();
        }"""
        page.evaluate(info, ["https://www.googleapis.com/auth/drive.appdata https://www.googleapis.com/auth/userinfo.profile"])
        page.wait_for_timeout(200)
        page.evaluate(info, [None])
        page.wait_for_timeout(200)
        page.goto(f"{BASE_URL}/profile")
        wait_app_ready(page)
        page.evaluate("""() => {
          window.__signIns = 0;
          window.driveSync.signIn = () => { window.__signIns++; };
          window.driveSync.isAuthenticated = () => true;
          window.driveSync.getUserEmail = () => 'joseph.kim@example.com';
          window.rebuildDriveSyncSection();
        }""")
        page.locator(EDIT_VIEW).get_by_role("button", name="가져오기").click()
        assert page.evaluate("() => window.__signIns") == 0
    finally:
        ctx.close()


def test_camera_badge_is_the_solid_button_colour_in_both_themes(browser):
    """프로필 편집의 카메라 표시는 본문 색의 바탕에 종이 색 카메라다(ADR-088 §6의 채운 단추, 사용자 요청 2026-12-23, #1053). 다크에서는 밝은
    바탕에 짙은 카메라다. 바탕색 테두리가 원을 사진과 떼어 놓고, 카메라와 바탕의 대비는 3:1 이상이며 누르는 영역은 44px이다."""
    for theme in ("light", "dark"):
        ctx, page = _phone(browser, script=f"localStorage.setItem('bible-theme', '{theme}');")
        try:
            page.goto(f"{BASE_URL}/profile")
            page.wait_for_selector(EDIT_VIEW)
            page.evaluate(SIGN_IN, "joseph.kim@example.com")
            cam = page.locator(".profile-edit-camera")
            cam.wait_for()
            facts = page.evaluate("""() => {
              const c = document.querySelector('.profile-edit-camera'), b = getComputedStyle(c, '::before'), root = getComputedStyle(document.documentElement);
              const probe = (v) => { const s = document.createElement('span'); s.style.color = v; document.body.appendChild(s);
                const out = getComputedStyle(s).color; s.remove(); return out; };
              const lum = (rgb) => { const [r, g, bl] = rgb.match(/\\d+/g).slice(0, 3).map((x) => { x /= 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
                return 0.2126 * r + 0.7152 * g + 0.0722 * bl; };
              const icon = getComputedStyle(c).color, back = b.backgroundColor;
              const [hi, lo] = [lum(icon), lum(back)].sort((x, y) => y - x);
              return { icon, back, solid: probe(root.getPropertyValue('--solid')), onSolid: probe(root.getPropertyValue('--on-solid')),
                ring: b.borderTopColor, bg: probe(root.getPropertyValue('--bg')), ratio: (hi + 0.05) / (lo + 0.05),
                size: Math.round(c.getBoundingClientRect().width) };
            }""")
            assert facts["back"] == facts["solid"] and facts["icon"] == facts["onSolid"], (theme, facts)
            assert facts["ring"] == facts["bg"], (theme, facts)
            assert facts["ratio"] >= 3 and facts["size"] >= 44, (theme, facts)
        finally:
            ctx.close()


def test_eucharist_tab_reopens_its_note_once_after_the_back_button(browser):
    """감사성찬례 탭의 ⓘ 안내에서 설정으로 갔다가 ‹으로 돌아오면 안내가 연 채다. 설정에서 「전례/예식문 보기」를 바꿔 돌아온 그리기가 이 기록을
    고쳐 써도 다시 열 표시는 한 번만 쓰여, 안내를 닫은 뒤 같은 기록을 다시 그리면 닫힌 채다(#1053 코드 리뷰)."""
    ctx = browser.new_context(viewport={"width": 390, "height": 700}, user_agent=IPHONE_UA, has_touch=True, is_mobile=True)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE_URL}/lectionary/2026-12-21")
        wait_app_ready(page)
        btn = page.locator(".lect-rite-ctl .lect-info-btn")
        btn.wait_for()
        btn.click()
        page.locator(".lect-info-link").click()
        page.wait_for_selector(".settings-view .btn-group")
        page.locator(".settings-view").get_by_role("switch", name="전례/예식문 보기").click()
        page.locator("#page-title .settings-back-btn").click()
        btn.wait_for()
        page.wait_for_timeout(400)
        assert btn.get_attribute("aria-expanded") == "true"
        assert page.evaluate("() => !('reopenInfo' in (history.state || {}))"), page.evaluate("() => history.state")
        btn.click()
        assert btn.get_attribute("aria-expanded") == "false"
        page.evaluate("() => window.route()")
        page.wait_for_timeout(400)
        assert page.locator(".lect-rite-ctl .lect-info-btn").get_attribute("aria-expanded") == "false"
    finally:
        ctx.close()
