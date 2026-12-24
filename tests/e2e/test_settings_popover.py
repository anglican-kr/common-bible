"""E2E: 큰 화면의 설정 팝오버(ADR-092 §3, 이슈 #1131). 프로필 메뉴의 「설정」을 누르면 메뉴가 있던 자리(프로필 단추 아래)의 팝오버가
설정으로 바뀌고, 머리의 ‹ 단추가 프로필 메뉴로 돌아간다. 닫기, 포커스, 크기, 다른 패널과 팝오버, 다시 그리기, 작은 화면으로의 전환을 본다."""
import pytest

from .conftest import CLEAR_APP_STORAGE, open_settings, wait_app_ready

BASE = "http://localhost:8080"
SETTINGS = "#settings-panel"

_STATE = """() => { const p = document.getElementById('settings-panel'), b = document.querySelector('#settings-anchor .profile-btn');
  const r = p.getBoundingClientRect(), br = b.getBoundingClientRect(), a = document.activeElement, root = document.documentElement;
  return { open: !p.hidden, role: p.getAttribute('role'), modal: p.getAttribute('aria-modal'), mode: p.dataset.sideMode ?? null,
    name: document.getElementById(p.getAttribute('aria-labelledby')).textContent,
    gap: Math.round(r.top - br.bottom), right: Math.round(r.right - br.right), left: Math.round(r.left), bottom: Math.round(r.bottom),
    w: Math.round(r.width), vw: innerWidth, vh: innerHeight, docked: root.classList.contains('side-docked'),
    focus: a ? (a.id || a.className || a.tagName) : null, menu: !document.getElementById('profile-menu').hidden }; }"""


def _open(page):
    """open_settings, then past the popover's 0.25s entry (it grows from 94%)."""
    open_settings(page)
    page.wait_for_timeout(350)


def _page(browser, viewport, path="/gen/1", store=""):
    ctx = browser.new_context(viewport=viewport)
    ctx.add_init_script(CLEAR_APP_STORAGE + "localStorage.setItem('bible-cite-coachmark-seen', '1');" + store)
    page = ctx.new_page()
    page.goto(f"{BASE}{path}")
    wait_app_ready(page)
    return ctx, page


@pytest.mark.parametrize("viewport", [{"width": 1280, "height": 800}, {"width": 1920, "height": 1080},
                                      {"width": 1180, "height": 820}, {"width": 820, "height": 1180}],
                         ids=["pc", "wide", "tablet-landscape", "tablet-upright"])
def test_메뉴의_설정은_그_자리의_팝오버로_바뀌고_창_안에_있다(browser, viewport):
    """메뉴의 「설정」을 누르면 메뉴가 닫히고 같은 자리(프로필 단추 아래 6px, 오른쪽 끝을 단추에 맞춤)에 설정 팝오버가 열린다. 이름 「설정」의
    대화 상자이고 오른쪽 패널이 아니다(두 열을 만들지 않는다). 폭은 400px이고 창 밖으로 나가지 않는다."""
    ctx, page = _page(browser, viewport)
    _open(page)
    st = page.evaluate(_STATE)
    assert st["open"] and not st["menu"], st
    assert st["role"] == "dialog" and st["name"] == "설정" and st["mode"] is None and not st["docked"], st
    assert st["gap"] == 6 and st["right"] == 0 and abs(st["w"] - 400) <= 1, st   # 22.25rem at the 18px root
    assert st["left"] >= 0 and st["bottom"] <= st["vh"] - 12, st
    ctx.close()


def test_머리의_뒤로_단추는_프로필_메뉴로_돌아가고_포커스는_메뉴의_설정에_간다(browser):
    """머리 왼쪽의 ‹(이름 「프로필 메뉴로 돌아가기」)를 누르면 팝오버가 닫히고 프로필 메뉴가 열리며 포커스는 메뉴의 「설정」에 간다. 메뉴를
    닫으면 포커스는 프로필 단추로 간다."""
    ctx, page = _page(browser, {"width": 1280, "height": 800})
    _open(page)
    back = page.get_by_role("button", name="프로필 메뉴로 돌아가기")
    box = back.bounding_box()
    assert box["width"] >= 44 and box["height"] >= 44, box
    back.click()
    page.locator(SETTINGS).wait_for(state="hidden")
    page.locator("#profile-menu").wait_for(state="visible")
    assert page.evaluate("() => document.activeElement.matches(\"#profile-menu a[href='/settings']\")")
    page.keyboard.press("Escape")
    page.locator("#profile-menu").wait_for(state="hidden")
    assert page.evaluate("() => document.activeElement.matches('#settings-anchor .profile-btn')")
    ctx.close()


@pytest.mark.parametrize("how", ["escape", "outside", "close"])
def test_Esc와_바깥_누르기와_닫기는_팝오버_전체를_닫고_포커스는_프로필_단추로_간다(browser, how):
    """Esc, 바깥 누르기, 「닫기」는 메뉴로 돌아가지 않고 팝오버 전체를 닫는다(PM의 기본값). 포커스는 프로필 단추로 돌아간다."""
    ctx, page = _page(browser, {"width": 1280, "height": 800})
    _open(page)
    if how == "escape":
        page.keyboard.press("Escape")
    elif how == "outside":
        page.mouse.click(300, 500)
    else:
        page.locator(f"{SETTINGS} .side-panel-close").click()
    page.locator(SETTINGS).wait_for(state="hidden")
    st = page.evaluate(_STATE)
    assert not st["menu"], st
    assert page.evaluate("() => document.activeElement.matches('#settings-anchor .profile-btn')")
    ctx.close()


def test_Tab은_팝오버_안에서_돈다(browser):
    """대화 상자라 Tab이 팝오버 안에서 돈다. 마지막 단추에서 Tab은 첫 단추(‹)로, ‹에서 Shift+Tab은 마지막 단추로 간다."""
    ctx, page = _page(browser, {"width": 1280, "height": 800})
    page.locator("#settings-anchor .profile-btn").focus()
    page.keyboard.press("Enter")
    page.locator("#profile-menu").wait_for(state="visible")
    page.locator("#profile-menu a[href='/settings']").focus()
    page.keyboard.press("Enter")
    page.locator(SETTINGS).wait_for(state="visible")
    first_is_back = "() => document.activeElement.matches('.settings-popover-back')"
    page.locator(".settings-popover-back").focus()
    page.keyboard.press("Shift+Tab")
    assert page.evaluate("() => document.getElementById('settings-panel').contains(document.activeElement)")
    assert not page.evaluate(first_is_back)
    page.keyboard.press("Tab")
    assert page.evaluate(first_is_back)
    ctx.close()


def test_가장_큰_글자에서도_줄이_팝오버_밖으로_넘치지_않는다(browser):
    ctx, page = _page(browser, {"width": 1280, "height": 800}, store="localStorage.setItem('bible-font-size', '24');")
    _open(page)
    over = page.evaluate("""() => [...document.querySelectorAll('#settings-panel .settings-row')].filter((r) => r.getClientRects().length)
      .filter((r) => r.scrollWidth > r.clientWidth + 1 || r.getBoundingClientRect().right > document.getElementById('settings-panel').getBoundingClientRect().right)
      .map((r) => r.textContent.slice(0, 12))""")
    assert over == [], over
    st = page.evaluate(_STATE)
    assert st["left"] >= 0 and st["bottom"] <= st["vh"] - 12, st
    ctx.close()


def test_붙인_북마크_패널은_그대로_두고_그_위에_뜨며_Esc는_팝오버만_닫는다(browser):
    """열린 오른쪽 패널은 닫지 않고 그 위에 뜬다(오른쪽 패널이 아니다). Esc 한 번은 팝오버만 닫는다."""
    ctx, page = _page(browser, {"width": 1280, "height": 800})
    page.click("#page-title .title-bookmark-btn")
    page.wait_for_selector("#bookmark-drawer[data-side-mode='dock']:not([hidden])")
    page.wait_for_timeout(450)
    _open(page)
    assert page.locator("#bookmark-drawer").is_visible()
    on_top = page.evaluate("""() => { const p = document.getElementById('settings-panel'), r = p.getBoundingClientRect();
      return p.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }""")
    assert on_top
    page.keyboard.press("Escape")
    page.locator(SETTINGS).wait_for(state="hidden")
    assert page.locator("#bookmark-drawer").is_visible()
    ctx.close()


def test_설정을_열면_글자_팝오버와_장_고르기_패널이_닫힌다(browser):
    """설정 팝오버는 다른 팝오버와 함께 열리지 않는다. 키보드로 열면 바깥 누르기가 없어도 글자 팝오버와 장 고르기 패널을 닫는다."""
    ctx, page = _page(browser, {"width": 1280, "height": 800})
    page.click("#page-title > .title-type-btn")
    page.wait_for_selector("#type-sheet:not([hidden])")
    page.evaluate("() => window.openSettings(true)")
    page.locator(SETTINGS).wait_for(state="visible")
    page.locator("#type-sheet").wait_for(state="hidden")
    page.keyboard.press("Escape")
    page.locator(SETTINGS).wait_for(state="hidden")
    page.click("#page-title .title-picker-btn")
    page.wait_for_selector(".chapter-popover:not([hidden]) .popover-item.current")
    page.evaluate("() => window.openSettings(true)")
    page.locator(SETTINGS).wait_for(state="visible")
    page.wait_for_function("() => { const p = document.querySelector('.chapter-popover'); return !p || p.hidden; }")
    ctx.close()


def test_동기화로_다시_그려도_스크롤_자리와_포커스가_남는다(browser):
    """설정이 열린 동안 받은 동기화로 줄이 다시 그려져도(`rebuildDriveSyncSection`) 팝오버 안의 스크롤 자리가 그대로이고 포커스는 팝오버에 남는다."""
    ctx, page = _page(browser, {"width": 1280, "height": 800})
    _open(page)
    page.locator("#settings-panel .side-panel-body button").last.focus()
    before = page.evaluate("() => document.querySelector('#settings-panel .side-panel-body').scrollTop")
    assert before > 100, before
    page.evaluate("() => window.rebuildDriveSyncSection()")
    st = page.evaluate("""() => ({ scroll: document.querySelector('#settings-panel .side-panel-body').scrollTop,
      inside: document.getElementById('settings-panel').contains(document.activeElement) })""")
    assert st["inside"] and abs(st["scroll"] - before) <= 1, (before, st)
    ctx.close()


def test_창이_작은_화면이_되면_설정_화면으로_간다(browser):
    ctx, page = _page(browser, {"width": 1280, "height": 800})
    _open(page)
    page.set_viewport_size({"width": 390, "height": 844})
    page.wait_for_selector(".settings-view")
    assert page.evaluate("() => location.pathname") == "/settings"
    assert page.locator(SETTINGS).is_hidden()
    ctx.close()


def test_주소로_열면_성서_목록_위에_설정_팝오버를_연다(browser):
    ctx, page = _page(browser, {"width": 1280, "height": 800}, path="/settings")
    page.locator(SETTINGS).wait_for(state="visible")
    st = page.evaluate(_STATE)
    assert st["gap"] == 6 and st["right"] == 0, st
    ctx.close()
