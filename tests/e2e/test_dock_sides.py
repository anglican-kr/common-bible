"""E2E: 큰 화면의 패널을 왼쪽이나 오른쪽에 둔다(ADR-104, 이슈 #1112 1단계. 한쪽에 둘은 ADR-106, test_dock_cells.py).

  ① 1920px: 북마크 머리의 손잡이 메뉴(네 줄)로 왼쪽 위에 둔다. 혼자라 열 전체에 서고, 읽기 칸에서 16px 떨어지고, 목록 단추가 제목 줄 왼쪽
     끝으로 간다. 기기에 칸으로 기억한다
  ② 1920px: 왼쪽 북마크와 오른쪽 인용된 구절을 함께 연다. 읽기 칸은 그 자리이고, 장 고르기 패널은 두 열 사이에서 끝난다
  ③ 1440px: 양쪽이 들어가지 않는 창에서 반대쪽 패널을 열면 먼저 연 패널의 열에 위아래로 모이고 읽기 칸은 그 자리다(ADR-106 §15.4의 16)
  ④ 1180px: 묶음도 들어가지 않으면 왼쪽 패널은 창 가장자리 12px, 읽기 칸은 남는 폭
  ⑤ 양쪽에 하나씩 열린 채 창이 좁아지면 둘 다 남아 먼저 연 패널의 열에 모인다(45). 셋일 때 닫히는 것은 test_dock_cells.py
  ⑥ 패널이 둘이면 Esc 한 번은 하나만 닫는다
  ⑦ 1180px 아래에서는 모두 오른쪽, 넓어지면 다시 왼쪽
  ⑧ 손잡이 메뉴는 키보드로 쓴다. 메뉴의 Esc는 메뉴만 닫는다
  ⑨ 태블릿의 북마크 팝오버는 왼쪽 목록 단추의 왼쪽 끝에 맞추고, 핀을 누르면 왼쪽 열의 패널이 된다
  ⑩ PC에 붙인 플레이어가 있고 양쪽이 들어가지 않으면 왼쪽에 둔 북마크도 플레이어 아래 오른쪽이다. 손잡이는 보이고 왼쪽 줄은 흐리다
  ⑪ 성서 목록에서는 상단 바의 목록 단추가 주 내비게이션 뒤로 간다
  ⑫ 「절기에 맞는 다른 글」도 같은 틀로 왼쪽에 선다
"""

import json

import pytest
from playwright.sync_api import expect

from .conftest import CLEAR_APP_STORAGE
from .test_audio import _STUB_AUDIO

BASE = "http://localhost:8080"
DRAWER = "#bookmark-drawer"
CITE = "#cite-sheet"
LIST_BTN = "#page-title .title-bookmark-btn"
HANDLE = "#bookmark-drawer .dock-handle"
MENU = ".dock-menu"
COACHMARK_SEEN = "try { localStorage.setItem('bible-cite-coachmark-seen','1'); } catch(_) {}"
PANEL_W = 400.5
GAP = 16


def _ctx(browser, width, height=1000, *, touch=False, sides=None, audio=False):
    kw = {"viewport": {"width": width, "height": height}, "service_workers": "block"}
    if touch:
        kw.update(has_touch=True, is_mobile=True)
    ctx = browser.new_context(**kw)
    init = CLEAR_APP_STORAGE + COACHMARK_SEEN
    if sides is not None:
        init += f"try {{ if (!sessionStorage.getItem('e2e-sides')) {{ localStorage.setItem('bible-panel-sides', {json.dumps(json.dumps(sides))}); sessionStorage.setItem('e2e-sides', '1'); }} }} catch(_) {{}}"
    ctx.add_init_script(init)
    if audio:
        ctx.add_init_script(_STUB_AUDIO)
    return ctx


def _page(ctx, path="matt/16"):
    page = ctx.new_page()
    page.route("**/data/audio/**", lambda route: route.fulfill(status=404))
    page.goto(f"{BASE}/{path}")
    page.wait_for_selector(".chapter-text .verse", timeout=20_000)
    page.wait_for_timeout(200)
    return page


def _box(page, selector):
    return page.evaluate("""(s) => { const e = document.querySelector(s); if (!e || e.hidden) return null;
        const r = e.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width }; }""", selector)


def _open_list(page):
    page.click(LIST_BTN)
    page.wait_for_selector(f"{DRAWER}:not([hidden])")
    page.wait_for_timeout(450)


def _open_cite(page):
    page.click(".cite-chip")
    page.wait_for_selector(f"{CITE}:not([hidden])")
    page.wait_for_timeout(450)


def _menu_rows(page):
    """The open menu's rows: (`data-row`, words, dimmed)."""
    return page.evaluate("""() => [...document.querySelectorAll('.dock-menu:not([hidden]) .dock-menu-item')].map((i) =>
      [i.dataset.row, i.textContent, i.getAttribute('aria-disabled') === 'true'])""")


def _open_now(page, selector):
    return page.evaluate("(s) => { const e = document.querySelector(s); return !!e && !e.hidden && !/closing/.test(e.className); }", selector)


def test_1920px에서_손잡이_메뉴로_북마크를_왼쪽에_둔다(browser):
    """① 읽기 칸은 그 자리이고 패널은 그 왼쪽 16px. 목록 단추가 왼쪽 끝으로 가고 포커스는 손잡이에 남는다. 새로 불러와도 왼쪽이다."""
    ctx = _ctx(browser, 1920)
    page = _page(ctx)
    before = _box(page, "main#app")
    _open_list(page)
    assert page.locator(HANDLE).is_visible()
    expect(page.locator(HANDLE)).to_have_attribute("aria-label", "북마크 패널 자리")
    page.click(HANDLE)
    expect(page.locator(MENU)).to_be_visible()
    expect(page.locator(HANDLE)).to_have_attribute("aria-expanded", "true")
    # Four rows in a fixed order (ADR-106 §6). Alone in the right column, both right rows would change nothing seen: they
    # are there but cannot be pressed, and focus starts on the first row that can (design §15.5).
    assert _menu_rows(page) == [["left-top", "왼쪽 위로 이동", False], ["left-bottom", "왼쪽 아래로 이동", False],
                                ["right-top", "오른쪽 위로 이동", True], ["right-bottom", "오른쪽 아래로 이동", True]]
    assert page.evaluate("() => document.activeElement.dataset.row") == "left-top"
    assert page.evaluate("() => [...document.querySelectorAll('.dock-menu-item')].every((i) => i.getAttribute('role') === 'menuitem')")
    page.click(".dock-menu-item[data-row='left-top']")
    page.wait_for_timeout(450)
    app = _box(page, "main#app")
    panel = _box(page, DRAWER)
    assert abs(app["left"] - before["left"]) < 0.5, "the reading column stays where it was"
    assert abs(app["left"] - GAP - panel["right"]) < 1, (app, panel)
    assert abs(panel["left"] - 147.5) < 1, panel
    btn = _box(page, LIST_BTN)
    assert btn["left"] < 100, btn
    assert page.evaluate("() => document.activeElement.classList.contains('dock-handle')")
    expect(page.locator("#a11y-announce")).to_contain_text("북마크 패널을 왼쪽 위로 옮겼습니다")
    assert page.evaluate("() => document.querySelector('#bookmark-drawer').dataset.dockCell") == "full", "alone: the whole column"
    assert abs(panel["top"] - 125) < 1 and abs(panel["bottom"] - (1000 - 12)) < 1, panel
    assert page.evaluate("() => JSON.parse(localStorage.getItem('bible-panel-sides'))") == {"bookmarks": "left-top"}
    page.reload()
    page.wait_for_selector(".chapter-text .verse")
    page.wait_for_timeout(200)
    assert _box(page, LIST_BTN)["left"] < 100, "the button is on the left with the panel closed"
    _open_list(page)
    assert abs(_box(page, DRAWER)["left"] - 147.5) < 1
    ctx.close()


def test_1920px에서는_양쪽에_하나씩_열고_장_고르기는_제목_아래에_뜬다(browser):
    """② 왼쪽 북마크와 오른쪽 인용된 구절. 읽기 칸은 움직이지 않는다. 장 고르기는 두 패널 때문에 좁아지지 않고 제목 단추 아래 가운데에 뜬다
    (ADR-099 §3, 이슈 #1142. 그전에는 560px에서 1360px까지의 패널이었다, ADR-104 §9)."""
    ctx = _ctx(browser, 1920, sides={"bookmarks": "left"})
    page = _page(ctx)
    before = _box(page, "main#app")
    _open_list(page)
    _open_cite(page)
    assert _open_now(page, DRAWER) and _open_now(page, CITE)
    app = _box(page, "main#app")
    assert abs(app["left"] - before["left"]) < 0.5
    assert abs(_box(page, CITE)["left"] - (app["right"] + GAP)) < 1
    page.click("#page-title .title-picker-btn")
    page.wait_for_selector(".chapter-popover:not([hidden])")
    page.wait_for_timeout(500)
    picker, title = _box(page, ".chapter-popover"), _box(page, "#page-title .title-picker-btn")
    assert abs((picker["left"] + picker["right"]) / 2 - (title["left"] + title["right"]) / 2) < 1.5, (picker, title)
    assert 560 < picker["left"] and picker["right"] < 1360, picker
    assert _open_now(page, DRAWER) and _open_now(page, CITE)
    ctx.close()


def test_1440px에서는_반대쪽을_열면_한_열에_모인다(browser):
    """③ 왼쪽 북마크의 묶음(읽기 칸 왼쪽 끝 532.25px)에서 인용 칩을 누르면 오른쪽을 기억한 인용된 구절이 왼쪽 열의 아래 칸에 모인다
    (ADR-106 §5, 설계 §15.4의 16). 북마크는 닫히지 않고 위 칸, 읽기 칸은 그 자리, 목록 단추는 왼쪽 끝이다."""
    ctx = _ctx(browser, 1440, sides={"bookmarks": "left"})
    page = _page(ctx)
    _open_list(page)
    assert abs(_box(page, "main#app")["left"] - 532.25) < 1
    _open_cite(page)
    page.wait_for_timeout(200)
    assert _open_now(page, DRAWER) and _open_now(page, CITE)
    assert abs(_box(page, "main#app")["left"] - 532.25) < 1
    drawer, cite = _box(page, DRAWER), _box(page, CITE)
    assert abs(cite["left"] - drawer["left"]) < 1 and abs(cite["top"] - (drawer["bottom"] + 12)) < 1, (drawer, cite)
    cells = page.evaluate("() => [document.querySelector('#bookmark-drawer').dataset.dockCell, document.querySelector('#cite-sheet').dataset.dockCell, document.documentElement.dataset.dockSplitLeft]")
    assert cells == ["top", "bottom", "half"], cells
    assert _box(page, LIST_BTN)["left"] < 100
    assert page.evaluate("() => document.querySelector('#cite-sheet').contains(document.activeElement)")
    ctx.close()


def test_1180px에서는_왼쪽_패널_옆에_남는_폭이다(browser):
    """④ 묶음이 들어가지 않는 폭: 패널은 창 가장자리 12px, 읽기 칸은 남는 폭(751.5px)."""
    ctx = _ctx(browser, 1180, 820, sides={"bookmarks": "left"})
    page = _page(ctx)
    _open_list(page)
    assert abs(_box(page, DRAWER)["left"] - 12) < 1
    app = _box(page, "main#app")
    assert abs(app["width"] - 751.5) < 1 and abs(app["right"] - 1180) < 1, app
    assert page.evaluate("() => document.documentElement.dataset.twoCol") == "beside"
    ctx.close()


@pytest.mark.parametrize("focus_in", ["main", DRAWER])
def test_창이_좁아지면_양쪽의_둘이_한_열에_모인다(browser, focus_in):
    """⑤ 1700px의 양쪽(왼쪽 북마크를 먼저, 오른쪽 인용된 구절)에서 1500px로: 포커스가 어디 있든 둘 다 남는다(설계 §15.4의 45). 모으는 쪽은
    먼저 연 북마크의 왼쪽이고, 북마크가 위, 인용된 구절이 아래다. 셋이 열려 하나가 닫히는 경우(47)는 test_dock_cells.py에서 본다."""
    ctx = _ctx(browser, 1700, sides={"bookmarks": "left"})
    page = _page(ctx)
    _open_list(page)
    _open_cite(page)
    if focus_in == "main":
        page.evaluate("() => { document.activeElement.blur(); }")
    else:
        page.focus("#bookmark-drawer-close")
    page.set_viewport_size({"width": 1500, "height": 1000})
    page.wait_for_timeout(600)
    assert _open_now(page, DRAWER) and _open_now(page, CITE)
    drawer, cite = _box(page, DRAWER), _box(page, CITE)
    assert abs(drawer["left"] - cite["left"]) < 1 and drawer["right"] < 750, ("one column, on the left", drawer, cite)
    assert abs(drawer["top"] - 125) < 1 and abs(cite["top"] - (drawer["bottom"] + 12)) < 1 and abs(cite["bottom"] - 988) < 1, (drawer, cite)
    ctx.close()


def test_패널이_둘이면_Esc는_하나만_닫는다(browser):
    """⑥ 포커스가 북마크 안이면 북마크만, 본문에 있으면 나중에 연 인용된 구절만 닫힌다."""
    ctx = _ctx(browser, 1920, sides={"bookmarks": "left"})
    page = _page(ctx)
    _open_list(page)
    _open_cite(page)
    page.evaluate("() => document.activeElement.blur()")
    page.keyboard.press("Escape")
    page.wait_for_timeout(500)
    assert _open_now(page, DRAWER) and not _open_now(page, CITE), "focus on nothing: the one opened last"
    _open_cite(page)
    page.focus("#bookmark-drawer-close")
    page.keyboard.press("Escape")
    page.wait_for_timeout(500)
    assert not _open_now(page, DRAWER) and _open_now(page, CITE), "the one focus is in"
    ctx.close()


def test_1180px_아래에서는_오른쪽이고_넓어지면_다시_왼쪽이다(browser):
    """⑦ 1000px에서는 떠 있는 오른쪽 패널이고 목록 단추도 오른쪽. 1920px로 돌아오면 패널과 단추가 왼쪽이다."""
    ctx = _ctx(browser, 1920, sides={"bookmarks": "left"})
    page = _page(ctx)
    _open_list(page)
    page.set_viewport_size({"width": 1000, "height": 1000})
    page.wait_for_timeout(300)
    assert page.evaluate("() => document.querySelector('#bookmark-drawer').dataset.sideMode") == "float"
    assert _box(page, DRAWER)["right"] > 980
    assert _box(page, LIST_BTN)["left"] > 900
    assert page.locator(HANDLE).is_hidden()
    page.set_viewport_size({"width": 1920, "height": 1000})
    page.wait_for_timeout(300)
    assert abs(_box(page, DRAWER)["left"] - 147.5) < 1
    assert _box(page, LIST_BTN)["left"] < 100
    ctx.close()


def test_손잡이_메뉴는_키보드로_쓰고_Esc는_메뉴만_닫는다(browser):
    """⑧ Enter로 열면 누를 수 있는 첫 줄(「왼쪽 위로 이동」)에 포커스. 흐린 줄(혼자 선 오른쪽 열의 두 줄)은 화살표로 가도 Enter가 아무것도
    하지 않는다. 메뉴의 Esc는 메뉴만 닫고 손잡이로 돌아간다."""
    ctx = _ctx(browser, 1920)
    page = _page(ctx)
    _open_list(page)
    page.focus(HANDLE)
    page.keyboard.press("Enter")
    page.wait_for_selector(f"{MENU}:not([hidden])")
    assert page.evaluate("() => document.activeElement.dataset.row") == "left-top"
    page.keyboard.press("ArrowDown")
    assert page.evaluate("() => document.activeElement.dataset.row") == "left-bottom"
    page.keyboard.press("ArrowDown")
    assert page.evaluate("() => document.activeElement.dataset.row") == "right-top"
    page.keyboard.press("Enter")
    page.wait_for_timeout(200)
    assert page.locator(MENU).is_visible(), "the row of the side it stands on does nothing"
    assert abs(_box(page, DRAWER)["right"] - 1772.5) < 1
    # Focused, the dimmed row still shows the focus background: only its words are dimmed.
    seen = page.evaluate("""() => { const i = document.activeElement; return { row: getComputedStyle(i).opacity,
        label: getComputedStyle(i.querySelector('.title-action-menu-label')).opacity, bg: getComputedStyle(i).backgroundColor }; }""")
    assert seen["row"] == "1" and seen["label"] == "0.4" and seen["bg"] not in ("rgba(0, 0, 0, 0)", "transparent"), seen
    page.click(".dock-menu-item[data-row='right-bottom']", force=True)   # Playwright waits on an aria-disabled element otherwise
    page.wait_for_timeout(200)
    assert page.locator(MENU).is_visible(), "a press on the row of the side it stands on does nothing either"
    page.keyboard.press("Escape")
    page.wait_for_timeout(200)
    assert page.locator(MENU).is_hidden()
    assert _open_now(page, DRAWER), "the menu's Escape leaves the panel open"
    assert page.evaluate("() => document.activeElement.classList.contains('dock-handle')")
    page.keyboard.press("Enter")
    page.wait_for_selector(f"{MENU}:not([hidden])")
    assert page.evaluate("() => document.activeElement.dataset.row") == "left-top"
    page.keyboard.press("Enter")
    page.wait_for_timeout(450)
    assert abs(_box(page, DRAWER)["left"] - 147.5) < 1
    ctx.close()


def test_태블릿의_팝오버는_왼쪽_단추에_맞추고_핀은_왼쪽_열이다(browser):
    """⑨ 1366px 터치 기기: 북마크를 왼쪽에 두면 팝오버의 왼쪽 끝이 목록 단추의 왼쪽 끝이다. 핀을 누르면 왼쪽 열의 패널이 된다."""
    ctx = _ctx(browser, 1366, 1024, touch=True, sides={"bookmarks": "left"})
    page = _page(ctx)
    if not page.evaluate("() => window.appHelpers.isTouchInput()"):
        ctx.close()
        pytest.skip("this Chromium does not report a coarse, non-hovering pointer")
    _open_list(page)
    assert page.evaluate("() => document.querySelector('#bookmark-drawer').dataset.sideMode") == "popover"
    btn = _box(page, LIST_BTN)
    pop = _box(page, DRAWER)
    assert abs(pop["left"] - max(12, btn["left"])) < 1.5, (btn, pop)
    page.click("#bm-pin-btn")
    page.wait_for_timeout(600)
    assert page.evaluate("() => document.querySelector('#bookmark-drawer').dataset.sideMode") == "dock"
    assert abs(_box(page, DRAWER)["left"] - 78.75) < 1
    ctx.close()


def test_붙인_플레이어가_있으면_좁은_창에서는_왼쪽_북마크도_오른쪽이다(browser):
    """⑩ 1440px에서 플레이어를 붙이면 왼쪽에 둔 북마크가 플레이어 아래 오른쪽에 서고, 목록 단추가 오른쪽이다. 손잡이는 보이고(위아래를
    고를 수 있다), 메뉴의 왼쪽 두 줄은 흐리다(플레이어가 열을 정한다, 설계 §15.4의 36, §15.5). 1920px이면 왼쪽에 서고 위 끝은 플레이어만큼
    내려가지 않는다."""
    ctx = _ctx(browser, 1440, 900, sides={"bookmarks": "left"}, audio=True)
    page = _page(ctx, "gen/1")
    page.wait_for_selector("#audio-sheet:not([hidden])")
    page.wait_for_timeout(400)
    page.click("#audio-sheet-move")
    page.click(".dock-menu-item[data-side='right']")
    expect(page.locator("#audio-sheet")).to_have_attribute("data-place", "dock")
    page.wait_for_timeout(400)
    assert _box(page, LIST_BTN)["left"] > 1300, "the list button is on the right while the player holds that column"
    _open_list(page)
    player = _box(page, "#audio-sheet")
    drawer = _box(page, DRAWER)
    assert abs(drawer["right"] - player["right"]) < 1 and drawer["top"] > player["bottom"], (player, drawer)
    assert page.locator(HANDLE).is_visible()
    page.click(HANDLE)
    page.wait_for_selector(f"{MENU}:not([hidden])")
    assert [r[2] for r in _menu_rows(page)] == [True, True, False, True], _menu_rows(page)
    page.keyboard.press("Escape")
    page.set_viewport_size({"width": 1920, "height": 900})
    page.wait_for_timeout(400)
    drawer = _box(page, DRAWER)
    bar = page.evaluate("() => document.getElementById('sticky-group').getBoundingClientRect().bottom")
    assert abs(drawer["left"] - 147.5) < 1 and abs(drawer["top"] - (bar + 12)) < 2, drawer
    assert page.locator(HANDLE).is_visible()
    ctx.close()


def test_성서_목록의_목록_단추는_주_내비게이션_뒤로_간다(browser):
    """⑪ 북마크가 왼쪽이면 성서 목록의 상단 바에서 목록 단추가 탭 「캘린더」 뒤에 보이고, 프로필 단추 옆의 것은 숨는다."""
    ctx = _ctx(browser, 1440, sides={"bookmarks": "left"})
    page = ctx.new_page()
    page.goto(f"{BASE}/old_testament")
    page.wait_for_selector("#header-list-slot-start .title-bookmark-btn", state="attached", timeout=20_000)
    page.wait_for_timeout(200)
    start = _box(page, "#header-list-slot-start .title-bookmark-btn")
    tabs = _box(page, "#header-nav")
    assert start and start["left"] >= tabs["right"] - 1, (start, tabs)
    assert page.locator("#header-list-slot .title-bookmark-btn").is_hidden()
    assert page.evaluate("() => !document.getElementById('header-nav').contains(document.querySelector('#header-list-slot-start'))")
    ctx.close()


def test_절기에_맞는_다른_글도_같은_틀로_왼쪽에_선다(browser):
    """⑫ 등록한 다른 패널(「절기에 맞는 다른 글」)도 머리의 손잡이로 왼쪽에 두면 1920px에서 읽기 칸의 왼쪽 16px에 선다."""
    from .test_eucharist_rite import DAY, SHEET, _open_sheet
    ctx = _ctx(browser, 1920)
    page = ctx.new_page()
    page.goto(f"{BASE}/{DAY}?rite=1")
    page.wait_for_selector(".rite-part .lect-reading .verse", timeout=20_000)
    _open_sheet(page, "절기에 맞는 다른 축복문")
    page.wait_for_timeout(450)
    handle = f"{SHEET} .dock-handle"
    expect(page.locator(handle)).to_have_attribute("aria-label", "절기에 맞는 다른 글 패널 자리")
    page.click(handle)
    page.click(".dock-menu-item[data-row='left-top']")
    page.wait_for_timeout(450)
    app = _box(page, "main#app")
    sheet = _box(page, SHEET)
    assert abs(app["left"] - GAP - sheet["right"]) < 1, (app, sheet)
    assert page.evaluate("() => JSON.parse(localStorage.getItem('bible-panel-sides'))") == {"propers": "left-top"}
    ctx.close()


def test_태블릿의_팝오버에서_손잡이_메뉴로_왼쪽에_둔다(browser):
    """⑨-2 1366px 터치 기기: 팝오버 머리의 손잡이 메뉴는 팝오버 밖에 뜨지만, 그 메뉴를 누른 것은 바깥 누름이 아니다. 고르면 팝오버가
    열린 채 왼쪽 목록 단추 아래로 가고 고른 칸을 기억한다(팝오버는 열에 서지 않으므로 지금 쪽의 두 줄만 흐리다)."""
    ctx = _ctx(browser, 1366, 1024, touch=True)
    page = _page(ctx)
    if not page.evaluate("() => window.appHelpers.isTouchInput()"):
        ctx.close()
        pytest.skip("this Chromium does not report a coarse, non-hovering pointer")
    _open_list(page)
    assert page.evaluate("() => document.querySelector('#bookmark-drawer').dataset.sideMode") == "popover"
    page.tap(HANDLE)
    page.wait_for_selector(f"{MENU}:not([hidden])")
    assert [r[2] for r in _menu_rows(page)] == [False, False, True, True], _menu_rows(page)
    page.tap(".dock-menu-item[data-row='left-top']")
    page.wait_for_timeout(450)
    assert _open_now(page, DRAWER), "picking a side is not a press outside the popover"
    assert page.evaluate("() => JSON.parse(localStorage.getItem('bible-panel-sides'))") == {"bookmarks": "left-top"}
    btn = _box(page, LIST_BTN)
    assert btn["left"] < 100 and abs(_box(page, DRAWER)["left"] - max(12, btn["left"])) < 1.5
    ctx.close()


def test_메뉴의_Tab은_손잡이_다음으로_간다(browser):
    """⑧-2 메뉴에서 Tab을 누르면 메뉴가 닫히고 포커스는 손잡이 다음의 요소(패널 머리의 다음 단추)로 간다. 문서의 처음으로 가지 않는다."""
    ctx = _ctx(browser, 1920)
    page = _page(ctx)
    _open_list(page)
    page.focus(HANDLE)
    page.keyboard.press("Enter")
    page.wait_for_selector(f"{MENU}:not([hidden])")
    page.keyboard.press("Tab")
    page.wait_for_timeout(300)   # the menu fades out in 0.15s
    assert page.locator(MENU).is_hidden()
    assert page.evaluate("() => document.querySelector('#bookmark-drawer').contains(document.activeElement) && !document.activeElement.classList.contains('dock-handle')")
    ctx.close()


def test_본문에_포커스가_있으면_Esc는_북마크를_빼고_나중에_연_패널을_닫는다(browser):
    """⑥-2 인용된 구절을 먼저, 북마크를 나중에 열고 본문의 단추에 포커스: 북마크는 포커스가 밖에 있으면 Esc에 닫히지 않으므로(ADR-097 §9)
    나중에 연 북마크를 건너뛰고 인용된 구절이 닫힌다. 인용된 구절을 다시 열고 북마크에 포커스를 두면 북마크만 닫힌다."""
    ctx = _ctx(browser, 1920, sides={"bookmarks": "left"})
    page = _page(ctx)
    _open_cite(page)
    _open_list(page)
    page.focus("#page-title .title-picker-btn")
    page.keyboard.press("Escape")
    page.wait_for_timeout(500)
    assert _open_now(page, DRAWER) and not _open_now(page, CITE)
    _open_cite(page)
    assert _open_now(page, DRAWER)
    page.focus("#bookmark-drawer-close")
    page.keyboard.press("Escape")
    page.wait_for_timeout(500)
    assert not _open_now(page, DRAWER) and _open_now(page, CITE)
    ctx.close()


_ITEMS = [{"type": "bookmark", "id": f"bm-{i}", "bookId": "gen", "chapter": i, "label": f"창세 {i}장", "verseSpec": "all"} for i in range(1, 4)]


def test_홈의_모두_보기에서_연_왼쪽_팝오버는_창_안이다(browser):
    """⑨-3 1366px 터치 기기, 북마크가 왼쪽: 홈 오른쪽의 「모두 보기」에서 연 팝오버도 창의 오른쪽 가장자리에서 12px 안에 선다."""
    ctx = _ctx(browser, 1366, 1024, touch=True, sides={"bookmarks": "left"})
    ctx.add_init_script(f"try {{ localStorage.setItem('bible-bookmarks', {json.dumps(json.dumps(_ITEMS, ensure_ascii=False))}); }} catch(_) {{}}")
    page = ctx.new_page()
    page.goto(f"{BASE}/")
    page.wait_for_selector(".home-all", timeout=20_000)
    page.wait_for_timeout(300)
    if not page.evaluate("() => window.appHelpers.isTouchInput()"):
        ctx.close()
        pytest.skip("this Chromium does not report a coarse, non-hovering pointer")
    page.tap(".home-all")
    page.wait_for_selector(f"{DRAWER}:not([hidden])")
    page.wait_for_timeout(450)
    pop = _box(page, DRAWER)
    assert pop["left"] >= 12 - 0.5 and pop["right"] <= 1366 - 12 + 0.5, pop
    ctx.close()


def test_Esc가_고른_패널은_그_키가_끝나면_잊는다(browser):
    """⑥-3 왼쪽 북마크와 오른쪽 인용된 구절에서 북마크 안의 Esc로 북마크를 닫으면, 그 키가 끝난 뒤에는 Esc의 고름(`escClaims`)이 남지 않는다.
    다음 Esc는 남은 인용된 구절을 닫는다."""
    ctx = _ctx(browser, 1920, sides={"bookmarks": "left"})
    page = _page(ctx)
    _open_list(page)
    _open_cite(page)
    page.focus("#bookmark-drawer-close")
    page.keyboard.press("Escape")
    page.wait_for_timeout(500)
    assert not _open_now(page, DRAWER) and _open_now(page, CITE)
    assert page.evaluate("() => window.appOverlay.escClaims(document.getElementById('cite-sheet'))") is True
    page.keyboard.press("Escape")
    page.wait_for_timeout(500)
    assert not _open_now(page, CITE)
    ctx.close()


def test_손잡이_메뉴의_글자는_화면_글꼴이다(browser):
    """⑬ 메뉴는 문서의 `body` 끝에 붙어 본문 글꼴(기본은 명조)을 물려받았다. 메뉴의 줄은 패널 머리의 제목과 같은 화면 글꼴이고 본문
    글꼴이 아니다."""
    ctx = _ctx(browser, 1920)
    page = _page(ctx)
    _open_list(page)
    page.click(HANDLE)
    page.wait_for_selector(f"{MENU}:not([hidden])")
    fonts = page.evaluate("""() => ({ item: getComputedStyle(document.querySelector('.dock-menu-item')).fontFamily,
        head: getComputedStyle(document.getElementById('bookmark-drawer-title')).fontFamily,
        body: getComputedStyle(document.body).fontFamily })""")
    assert fonts["item"] == fonts["head"] and fonts["item"] != fonts["body"], fonts
    ctx.close()
