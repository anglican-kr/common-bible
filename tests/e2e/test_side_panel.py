"""E2E: 큰 화면의 떠 있는 오른쪽 패널과 두 열, 상단 바와 제목 줄의 자리 (ADR-097).

유닛(overlay.test.js의 sidePanel)이 못 보는 배치, 배선, 포커스를 본다.

  ① 두 열(폭 1180px 이상) — 패널은 창의 가장자리에서 12px, 제목 줄 아래에서 시작하고, 화면은 왼쪽 칸에 다시 놓인다. 상단 바와 제목 줄은
     창 전체 폭이고 뒤는 덮지 않는다. 패널은 dialog가 아닌 영역이다(§4, §9)
  ② 두 열이 아닌 큰 화면 — 북마크는 목록 단추 아래의 팝오버로 덮지 않고, 인용된 구절은 아래의 시트이고, 책 선택은 덮는다(§5, ADR-105 §5). 설정과 프로필 편집은 프로필 단추 아래의 팝오버다
     (ADR-105 §5, test_settings_popover.py, test_profile_menu.py)
  ③ 한쪽에 둘 — 인용된 구절을 열면 같은 오른쪽의 북마크 패널 아래 칸에 선다(ADR-106 §2, 이전에는 닫혔다. ADR-104 §2)
  ④ 창의 크기가 바뀔 때 — 태블릿을 돌리면 패널이 열린 채 방식(패널과 팝오버)이 바뀌고, 덮게 되면 포커스가 패널로 간다. 작은 화면이 되면 설정은 설정 화면으로
     간다(§6)
  ⑤ 두 열의 북마크 패널 — 장을 넘겨도 열려 있고 홈으로 가면 닫힌다. 두 열이 아닌 창의 팝오버는 화면을 옮기면 닫힌다(§7)
  ⑥ 책 선택 — 두 열에서 결과 옆에 서면 「적용」 없이 고르는 즉시 결과에 반영한다(§8)
  ⑦ 인용된 구절 — 두 열이 아닌 창(1180px 아래)은 기기와 방향에 상관없이 아래의 시트, 두 열에서는 패널(§5, ADR-105 §5)
  ⑧ Esc — 덮지 않는 패널을 닫고 연 단추로 포커스를 돌려준다(§9)
  ⑨ 상단 바와 제목 줄 — 검색 창은 창의 가운데, 성서 목록에는 제목 줄이 없고 목록 단추가 상단 바에 있다. 검색 화면에서는 어느 탭도 표시하지
     않는다. 전례독서의 제목 줄 오른쪽 끝은 「오늘」, 월간, 목록이다(§1, §2, ADR-093 §7)

실데이터(data/ 서브모듈)가 필요하다 — 로컬 전용(CLAUDE.md 「테스트」).
"""
from urllib.parse import quote

import pytest
from playwright.sync_api import expect

from .conftest import CLEAR_APP_STORAGE
from .test_search import _show_book_tab


# 고정한 날짜를 「오늘이 아닌 날」로 여는 시험이 있어 브라우저의 오늘을 고정한다(conftest.py `frozen_today`, 이슈 #1063)
pytestmark = pytest.mark.usefixtures("frozen_today")

BASE = "http://localhost:8080"
DRAWER = "#bookmark-drawer"
SETTINGS = ".settings-popover:not(.profile-edit-popover)"
PROFILE = ".profile-edit-popover"
FILTER = "#book-filter-sheet"
CITE = "#cite-sheet"
COACHMARK_SEEN = "try { localStorage.setItem('bible-cite-coachmark-seen','1'); } catch(_) {}"


def _ctx(browser, width, height, touch=False):
    ctx = browser.new_context(viewport={"width": width, "height": height}, has_touch=touch)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(COACHMARK_SEEN)
    return ctx


def _box(page, selector):
    return page.evaluate(
        """(sel) => { const r = document.querySelector(sel).getBoundingClientRect();
            return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width }; }""",
        selector,
    )


def _open_chapter(page, path="gen/1"):
    page.goto(f"{BASE}/{path}")
    page.wait_for_selector(".chapter-text .verse", timeout=20_000)
    page.wait_for_timeout(100)


def _open_list(page):
    page.click("#page-title .title-bookmark-btn")
    page.wait_for_selector(f"{DRAWER}:not([hidden])")
    page.wait_for_timeout(400)


def _large(width, height):
    """The large layout (ADR-050 §2): at least 700 × 600."""
    return width >= 700 and height >= 600


def _citations_bottom(width, height):
    """Below two columns the citations stand at the bottom: the phone's sheet on the window's bottom edge, the large layout's
    floating panel 12px above it (ADR-105 §5, #1169)."""
    return height - 12 if _large(width, height) else height


def _chip_near_top(page):
    """Scroll the first chip to 150px from the top: a chip the bottom panel leaves in view."""
    page.evaluate("() => { const c = document.querySelector('.cite-chip'); window.scrollBy({ top: c.getBoundingClientRect().top - 150, behavior: 'instant' }); }")
    page.wait_for_timeout(200)


def _mode(page, selector):
    return page.evaluate("(s) => document.querySelector(s)?.dataset.sideMode ?? null", selector)


def _inert(page):
    return page.evaluate("() => document.querySelector('main#app').inert")


def _open_settings(page):
    page.click("#settings-anchor .profile-btn")
    page.click("#profile-menu .profile-menu-item:has-text('설정')")
    page.wait_for_selector(f"{SETTINGS}:not([hidden])")
    page.wait_for_timeout(400)


def _open_profile_edit(page):
    """The profile editor: a popover under the profile button since #1147, as the settings since #1131 (ADR-105 §5)."""
    page.click("#settings-anchor .profile-btn")
    page.click("#profile-menu .profile-menu-item:has-text('프로필 편집')")
    page.wait_for_selector(f"{PROFILE}:not([hidden])")
    page.wait_for_timeout(400)


def _open_cite(page):
    """The citations panel from the first citation chip of a chapter that has one (matt/16)."""
    page.click(".cite-chip")
    page.wait_for_selector(f"{CITE}:not([hidden])")
    page.wait_for_timeout(400)


def _open_filter(page, query="사랑"):
    """The search results' 「책 선택」: the only right panel that covers the screen below 1180px (ADR-097 §5)."""
    page.goto(f"{BASE}/search?q={quote(query)}")
    page.wait_for_selector(".search-pick-btn", timeout=20_000)
    page.click(".search-pick-btn")
    page.wait_for_selector(f"{FILTER}:not([hidden])")
    page.wait_for_timeout(400)


def _open_drawer_here(page):
    """The bookmark list on a screen with no list button in its title row (calendar, lectionary, home)."""
    page.evaluate("() => window.openBookmarkDrawer(null, null)")
    page.wait_for_selector(f"{DRAWER}:not([hidden])")
    page.wait_for_timeout(400)


def _close_drawer(page):
    page.click("#bookmark-drawer-close")
    page.locator(DRAWER).wait_for(state="hidden")   # slides out in 0.4s (ADR-097 §11)


# ── ① 두 열 ──

def test_two_columns_lay_the_screen_beside_the_panel(browser):
    """① 폭 1280px: 북마크 패널은 오른쪽 가장자리에서 12px, 제목 줄 아래 12px에서 시작한다. 화면(#app)은 패널 왼쪽에 다시 놓이고 상단 바는 창
    전체 폭이다. 뒤는 덮지 않고 패널은 영역이다."""
    ctx = _ctx(browser, 1280, 800)
    page = ctx.new_page()
    _open_chapter(page)
    before = _box(page, ".chapter-text")
    _open_list(page)
    assert _mode(page, DRAWER) == "dock"
    assert page.evaluate("() => document.documentElement.classList.contains('side-docked')")
    panel, bar, title = _box(page, DRAWER), _box(page, "#sticky-group"), _box(page, "#page-title")
    # 1280px: the column and the panel stand in the middle as one (§4): the screen's left margin is the panel's right one.
    assert abs((1280 - panel["right"]) - _box(page, "main#app")["left"]) <= 1
    assert abs(panel["top"] - (title["bottom"] + 12)) <= 2
    assert abs(bar["left"]) <= 0.5 and abs(bar["right"] - 1280) <= 0.5, "the top bar keeps the window's width"
    text = _box(page, ".chapter-text")
    assert text["right"] <= panel["left"] - 16 + 0.5, "the reading column stands left of the panel"
    assert text["left"] < before["left"]
    assert page.get_attribute(DRAWER, "role") == "region"
    assert page.get_attribute(DRAWER, "aria-modal") is None
    assert page.locator("#bookmark-scrim").is_hidden()
    assert not _inert(page)
    # The ribbon stays, at the right end of the moved reading column (ADR-096 §1).
    ribbon = _box(page, "#chapter-ribbon")
    assert page.locator("#chapter-ribbon").is_visible()
    assert ribbon["right"] <= panel["left"]
    # Closing gives the screen its width back.
    page.click("#bookmark-drawer-close")
    page.wait_for_timeout(400)
    assert not page.evaluate("() => document.documentElement.classList.contains('side-docked')")
    assert abs(_box(page, ".chapter-text")["left"] - before["left"]) <= 1
    ctx.close()


# ── ② 두 열이 아닌 큰 화면 ──

def test_without_two_columns_the_list_is_a_popover_over_a_usable_screen(browser):
    """② 마우스로 쓰는 폭 1024px: 북마크는 목록 단추 아래의 팝오버이고 뒤를 덮지 않는다(#1147). 화면은 제자리이고 누를 수 있다.
    (설정은 오른쪽 패널이 아니다, test_settings_popover.py)"""
    ctx = _ctx(browser, 1024, 768)
    page = ctx.new_page()
    _open_chapter(page)
    before = _box(page, ".chapter-text")
    _open_list(page)
    assert _mode(page, DRAWER) == "popover"
    btn = _box(page, "#page-title .title-bookmark-btn")
    assert abs(_box(page, DRAWER)["top"] - (btn["bottom"] + 8)) <= 1
    assert not page.evaluate("() => document.documentElement.classList.contains('side-docked')")
    assert page.get_attribute(DRAWER, "role") == "region"
    assert page.locator("#bookmark-scrim").is_hidden()
    assert not _inert(page)
    assert _box(page, ".chapter-text")["left"] == before["left"]
    ctx.close()


def test_book_filter_covers_an_upright_tablet_keeps_apply_and_a_press_outside_closes_it(browser):
    """② ⑥ 세로로 든 태블릿(820 × 1180)의 검색 결과: 책 선택은 뒤를 어둡게 덮는 모달이고 「적용」을 둔다. 상단 바까지 덮는다. 바깥을 누르면
    닫히고 포커스는 「책 선택」 단추로 돌아간다."""
    ctx = _ctx(browser, 820, 1180, touch=True)
    page = ctx.new_page()
    _open_filter(page)
    assert _mode(page, FILTER) == "cover"
    assert page.get_attribute(FILTER, "role") == "dialog"
    assert page.get_attribute(FILTER, "aria-modal") == "true"
    assert page.locator(".book-filter-scrim").is_visible()
    assert page.locator(f"{FILTER} .book-filter-apply").is_visible()
    assert _inert(page)
    assert _box(page, FILTER)["top"] <= 13, "a covering panel covers the top bar too"
    page.mouse.click(100, 600)
    page.locator(FILTER).wait_for(state="hidden")   # slides out in 0.4s (ADR-097 §11)
    assert not _inert(page)
    assert page.evaluate("() => document.activeElement.matches('.search-pick-btn')")
    ctx.close()


# ── ③ 한쪽에 둘 ──

def test_opening_the_citations_stacks_it_under_the_bookmark_panel_on_the_same_side(browser):
    """③ 한쪽에는 패널이 둘까지 위아래로 선다(ADR-106 §1, §2). 처음에는 둘 다 오른쪽이라 인용된 구절을 열면 먼저 연 북마크 패널이 위 칸에
    남고 인용된 구절이 아래 칸에 서며(설계 §15.4의 2), 화면은 두 열에 남는다."""
    ctx = _ctx(browser, 1280, 800)
    page = ctx.new_page()
    _open_chapter(page, "matt/16")
    _open_list(page)
    _open_cite(page)
    page.wait_for_timeout(200)
    assert page.locator(DRAWER).is_visible() and page.locator(CITE).is_visible()
    assert _mode(page, CITE) == "dock" and _mode(page, DRAWER) == "dock"
    cells = page.evaluate("() => [document.querySelector('#bookmark-drawer').dataset.dockCell, document.querySelector('#cite-sheet').dataset.dockCell]")
    assert cells == ["top", "bottom"], cells
    drawer, cite = _box(page, DRAWER), _box(page, CITE)
    assert abs(drawer["left"] - cite["left"]) < 1 and abs(cite["top"] - (drawer["bottom"] + 12)) < 1, (drawer, cite)
    assert page.evaluate("() => document.documentElement.classList.contains('side-docked')")
    ctx.close()


# ── ④ 창의 크기가 바뀔 때 ──

def test_turning_a_tablet_keeps_the_panel_open_in_the_new_mode(browser):
    """④ 가로(1180 × 820)에서 연 북마크 패널은 세로(820 × 1180)로 돌려도 열려 있고 덮지 않는 팝오버가 된다. 다시 돌리면 두 열이다."""
    ctx = _ctx(browser, 1180, 820)
    page = ctx.new_page()
    _open_chapter(page)
    _open_list(page)
    assert _mode(page, DRAWER) == "dock"
    page.set_viewport_size({"width": 820, "height": 1180})
    page.wait_for_timeout(300)
    assert page.locator(DRAWER).is_visible()
    assert _mode(page, DRAWER) == "popover"
    assert not page.evaluate("() => document.documentElement.classList.contains('side-docked')")
    page.set_viewport_size({"width": 1180, "height": 820})
    page.wait_for_timeout(300)
    assert _mode(page, DRAWER) == "dock"
    ctx.close()


def test_turning_a_tablet_with_the_book_filter_moves_focus_into_it(browser):
    """④ 두 열(1180 × 820)에서 연 책 선택을 세로로 돌리면 덮는 모달이 되고, 밖에 있던 포커스가 패널 안으로 간다."""
    ctx = _ctx(browser, 1180, 820)
    page = ctx.new_page()
    _open_filter(page)
    assert _mode(page, FILTER) == "dock"
    page.focus("#header-home")
    page.set_viewport_size({"width": 820, "height": 1180})
    page.wait_for_timeout(300)
    assert _mode(page, FILTER) == "cover"
    assert page.get_attribute(FILTER, "aria-modal") == "true"
    assert page.evaluate("(s) => document.querySelector(s).contains(document.activeElement)", FILTER)
    assert _inert(page)
    ctx.close()


def test_settings_become_the_settings_screen_on_the_small_layout(browser):
    """④ 설정 패널을 연 채 창이 작은 화면이 되면 설정 화면(/settings)으로 간다."""
    ctx = _ctx(browser, 1280, 800)
    page = ctx.new_page()
    _open_chapter(page)
    _open_settings(page)
    page.set_viewport_size({"width": 400, "height": 800})
    page.wait_for_url("**/settings", timeout=5_000)
    page.wait_for_selector(".settings-view", timeout=5_000)
    page.locator(SETTINGS).wait_for(state="hidden")   # slides out in 0.4s (ADR-097 §11)
    ctx.close()


# ── ⑤ PC의 북마크 패널 ──

def test_pc_bookmark_panel_stays_while_turning_chapters_and_closes_at_home(browser):
    """⑤ 마우스로 쓰는 PC: 성서 탭 안에서 장을 옮겨도 패널이 열려 있고, 홈으로 가면 닫힌다."""
    ctx = _ctx(browser, 1280, 800)
    page = ctx.new_page()
    _open_chapter(page)
    _open_list(page)
    page.evaluate("() => window.navigate('/gen/2')")
    page.wait_for_function("() => location.pathname === '/gen/2' && document.querySelector('.chapter-text .verse')")
    page.wait_for_timeout(300)
    assert page.locator(DRAWER).is_visible()
    assert page.evaluate("() => document.documentElement.classList.contains('side-docked')")
    page.click("#header-home")
    page.wait_for_selector(".home", timeout=10_000)
    page.wait_for_timeout(400)
    page.locator(DRAWER).wait_for(state="hidden")   # slides out in 0.4s (ADR-097 §11)
    assert not page.evaluate("() => document.documentElement.classList.contains('side-docked')")
    ctx.close()


def test_tablet_bookmark_popover_closes_on_a_new_screen(browser):
    """⑤ 두 열이 아닌 태블릿(가로로 든 아이패드 mini, 1133px)의 팝오버는 화면을 옮기면 닫는다(ADR-097 §7, test_bookmark_popover.py)."""
    ctx = browser.new_context(viewport={"width": 1133, "height": 744}, has_touch=True, is_mobile=True)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    _open_chapter(page)
    if not page.evaluate("() => window.appHelpers.isTouchInput()"):
        ctx.close()
        pytest.skip("this Chromium does not report a coarse, non-hovering pointer")
    _open_list(page)
    assert _mode(page, DRAWER) == "popover"
    page.evaluate("() => window.navigate('/gen/2')")
    page.wait_for_function("() => location.pathname === '/gen/2'")
    page.wait_for_timeout(400)
    page.locator(DRAWER).wait_for(state="hidden")   # slides out in 0.4s (ADR-097 §11)
    ctx.close()


# ── ⑥ 책 선택 ──

def test_book_filter_beside_the_results_applies_each_pick_at_once(browser):
    """⑥ 두 열의 검색 결과: 「적용」 없이 책을 누르는 즉시 주소와 결과가 바뀌고 패널은 열려 있다. 검색 창 아래의 「책 선택」 줄은 빠진다."""
    ctx = _ctx(browser, 1280, 800)
    page = ctx.new_page()
    page.goto(f"{BASE}/search?q=%EC%82%AC%EB%9E%91")
    page.wait_for_selector(".search-pick-btn", timeout=20_000)
    page.click(".search-pick-btn")
    page.wait_for_selector(f"{FILTER}:not([hidden])")
    page.wait_for_timeout(400)
    assert _mode(page, FILTER) == "dock"
    assert page.locator(f"{FILTER} .book-filter-apply").is_hidden()
    assert page.locator(".book-filter-scrim").is_hidden()
    page.click(f"{FILTER} .book-filter-option:has-text('창세')")
    page.wait_for_function("() => new URLSearchParams(location.search).get('in') === 'gen'", timeout=10_000)
    page.wait_for_timeout(400)
    assert page.locator(FILTER).is_visible()
    assert page.get_attribute(f"{FILTER} .book-filter-option:has-text('창세')", "aria-selected") == "true"
    page.focus("#search-input")
    page.wait_for_timeout(200)
    assert page.locator("#search-panel .search-book-row").count() == 0 or page.locator("#search-panel .search-book-row").is_hidden()
    ctx.close()

def test_books_picked_in_the_sheet_apply_at_once_on_widening_to_two_columns(browser):
    """⑥ 휴대폰 폭의 책 선택 시트에서 고른 채 1280px로 넓히면, 「적용」이 없는 두 열이 되므로 고른 책이 바로 주소(`in=`)와 결과에 반영되고
    패널은 열린 채다(§6, §8)."""
    ctx = _ctx(browser, 390, 844)
    page = ctx.new_page()
    page.goto(f"{BASE}/search?q={quote('사랑')}")
    page.wait_for_selector(".search-count", timeout=20_000)
    page.click(".search-pick-btn")
    _show_book_tab(page, "mark").click()
    assert page.evaluate("() => new URLSearchParams(location.search).getAll('in')") == []
    page.set_viewport_size({"width": 1280, "height": 800})
    page.wait_for_function("() => new URLSearchParams(location.search).getAll('in').join() === 'mark'", timeout=5_000)
    page.wait_for_function("""() => {
        const refs = [...document.querySelectorAll('.search-result-ref')].map((n) => n.textContent);
        return refs.length > 0 && refs.every((r) => r.startsWith('마르코의 복음서 '));
    }""", timeout=20_000)
    assert page.locator(FILTER).is_visible() and _mode(page, FILTER) == "dock"
    assert page.locator(f"{FILTER} .book-filter-apply").is_hidden()
    ctx.close()


# ── ⑦ 인용된 구절 ──

@pytest.mark.parametrize("width, height, mode", [
    (820, 1180, None),      # 세로로 든 태블릿
    (1024, 768, None),      # 가로로 든 창이어도 두 열이 아니면 시트(#1147)
    (1133, 744, None),      # 가로로 든 아이패드 mini
    (1180, 820, "dock"),    # 가로로 든 11인치 아이패드: 두 열
    (1280, 800, "dock"),
])
def test_citations_open_as_sheet_below_two_columns_and_as_panel_otherwise(browser, width, height, mode):
    """⑦ 두 열이 아닌 창(1180px 아래)은 방향에 상관없이 아래의 시트, 두 열에서는 덮지 않는 패널."""
    ctx = _ctx(browser, width, height)
    page = ctx.new_page()
    page.goto(f"{BASE}/matt/21")   # its first chip can scroll to the top (#1169)
    page.wait_for_selector(".cite-chip", timeout=10_000)
    _chip_near_top(page)   # the floating panel then stands at the bottom (#1169)
    page.click(".cite-chip")
    page.wait_for_selector(f"{CITE}:not([hidden])")
    page.wait_for_timeout(400)
    assert _mode(page, CITE) == mode
    box = _box(page, CITE)
    if mode is None:
        assert abs(box["bottom"] - _citations_bottom(width, height)) <= 1, "the sheet on the bottom edge, the floating panel 12px above it"
        assert page.get_attribute(CITE, "role") == "dialog"
    else:
        # Docked, the panel and the column stand in the middle as one (§4); with no room to spare ("beside", 1180px) the panel
        # is 12px from the window's edge.
        assert abs((width - box["right"]) - max(12, _box(page, "main#app")["left"])) <= 1
        assert page.get_attribute(CITE, "role") == "region"
    ctx.close()


def test_citations_opened_from_the_keyboard_close_the_bookmark_popover(browser):
    """⑦ 1180px 아래에서 북마크 팝오버를 연 채 키보드로 인용 칩을 열면, 인용 시트가 팝오버를 닫는다. 바깥 누르기가 없어도 패널이
    다른 패널을 닫던 것과 같다. 시트가 뒤를 막으므로 남은 팝오버에는 갈 수 없다(#1147)."""
    ctx = _ctx(browser, 1000, 800)
    page = ctx.new_page()
    page.goto(f"{BASE}/matt/16")
    page.wait_for_selector(".cite-chip", timeout=10_000)
    page.click("#page-title .title-bookmark-btn")
    page.wait_for_selector(f"{DRAWER}[data-side-mode='popover']:not([hidden])")
    page.wait_for_timeout(400)
    page.locator(".cite-chip").first.focus()
    page.keyboard.press("Enter")
    page.wait_for_selector(f"{CITE}:not([hidden])")
    page.locator(DRAWER).wait_for(state="hidden")
    assert _mode(page, CITE) is None
    ctx.close()


@pytest.mark.parametrize("width, height, touch, share", [
    (1133, 744, True, 0.45),    # 가로로 든 아이패드 mini
    (820, 1180, True, 0.45),    # 세로로 든 태블릿
    (1000, 800, False, 0.45),   # 좁힌 PC 창
    (390, 844, True, 0.65),     # 휴대폰은 그대로
])
def test_the_citations_sheet_is_lower_on_the_large_layout(browser, width, height, touch, share):
    """⑦ 1180px 아래의 큰 화면에서 인용 시트는 창 높이의 45%, 휴대폰은 65%다. 긴 인용(마태 21장의 이사 62:11과 즈가 9:9)은 시트
    안에서 스크롤된다(사용자 결정 2026-12-24, #1166)."""
    ctx = _ctx(browser, width, height, touch)
    page = ctx.new_page()
    page.goto(f"{BASE}/matt/21")
    page.wait_for_selector(".cite-chip", timeout=10_000)
    _chip_near_top(page)   # the floating panel then stands at the bottom (#1169)
    page.click(".cite-chip")
    page.wait_for_selector(f"{CITE}:not([hidden])")
    page.wait_for_timeout(500)
    assert _mode(page, CITE) is None
    box = _box(page, CITE)
    # The large layout's floating panel: 45% less the bottom gap, the reading column's width, rounded (#1169)
    want = height * share - (12 if _large(width, height) else 0)
    assert abs((box["bottom"] - box["top"]) - want) <= 2, (box, want)
    assert abs(box["bottom"] - _citations_bottom(width, height)) <= 1
    if _large(width, height):
        look = page.evaluate("""() => { const s = getComputedStyle(document.getElementById('cite-sheet'));
            return { radius: s.borderBottomLeftRadius, shadow: s.boxShadow !== 'none' }; }""")
        assert look == {"radius": "20px", "shadow": True}, look
        assert abs((box["right"] - box["left"]) - min(792, width - 24)) <= 1, box
    body = page.evaluate("""() => { const b = document.getElementById('cite-sheet-body');
        const tall = b.scrollHeight > b.clientHeight; b.scrollTop = 120; return { tall, moved: b.scrollTop > 0 }; }""")
    assert body == {"tall": True, "moved": True}, body
    ctx.close()


def test_open_citations_turn_into_the_sheet_below_two_columns_and_back(browser):
    """⑦ 인용된 구절을 연 채 가로 창을 1180px 아래로 좁히면 같은 내용의 아래 시트가 되고, 다시 넓히면 패널로 돌아온다. 든 방향은
    그대로이고 폭만 바뀐다(ADR-105 §5, 2026-12-24부터)."""
    ctx = _ctx(browser, 1280, 800)
    page = ctx.new_page()
    page.goto(f"{BASE}/matt/21")   # its first chip can scroll to the top (#1169)
    page.wait_for_selector(".cite-chip", timeout=10_000)
    _chip_near_top(page)   # the floating panel then stands at the bottom (#1169)
    page.click(".cite-chip")
    page.wait_for_selector(f"{CITE}:not([hidden])")
    page.wait_for_timeout(400)
    assert _mode(page, CITE) == "dock"
    text = page.inner_text(CITE)

    page.set_viewport_size({"width": 1000, "height": 800})
    page.wait_for_timeout(400)
    assert page.is_visible(CITE), "the citations stay open"
    assert _mode(page, CITE) is None
    assert page.get_attribute(CITE, "role") == "dialog"
    assert abs(_box(page, CITE)["bottom"] - (800 - 12)) <= 1, "the floating panel 12px above the window's bottom edge"
    assert page.inner_text(CITE) == text, "with what is in them"

    page.set_viewport_size({"width": 1280, "height": 800})
    page.wait_for_timeout(400)
    assert page.is_visible(CITE)
    assert _mode(page, CITE) == "dock"
    assert page.get_attribute(CITE, "role") == "region"
    ctx.close()


# ── ⑧ Esc ──

def test_escape_closes_a_floating_panel_and_gives_focus_back(browser):
    """⑧ 덮지 않는 패널도 Esc로 닫히고, 포커스는 연 단추로 돌아간다."""
    ctx = _ctx(browser, 1280, 800)
    page = ctx.new_page()
    _open_chapter(page)
    page.focus("#page-title .title-bookmark-btn")
    page.keyboard.press("Enter")
    page.wait_for_selector(f"{DRAWER}:not([hidden])")
    page.wait_for_timeout(400)
    assert page.evaluate("(s) => document.querySelector(s).contains(document.activeElement)", DRAWER)
    page.keyboard.press("Escape")
    page.wait_for_timeout(400)
    page.locator(DRAWER).wait_for(state="hidden")   # slides out in 0.4s (ADR-097 §11)
    assert page.evaluate("() => document.activeElement.matches('#page-title .title-bookmark-btn')")
    ctx.close()


# ── ⑨ 상단 바와 제목 줄 ──

@pytest.mark.parametrize("width", [700, 820, 1024, 1280, 1440])
def test_search_field_stands_at_the_centre_of_the_top_bar(browser, width):
    """⑨ 검색 창은 창의 가운데이고, 탭과 프로필 단추는 같은 줄의 양 끝이다. 제목 줄은 그 아래 창 전체 폭이다."""
    ctx = _ctx(browser, width, 800)
    page = ctx.new_page()
    _open_chapter(page)
    search, nav, end, title = (_box(page, s) for s in ("#search-bar", "#header-nav", "#header-end", "#page-title"))
    assert abs((search["left"] + search["right"]) / 2 - width / 2) <= 1
    assert nav["right"] <= search["left"] and search["right"] <= end["left"]
    assert max(nav["top"], search["top"], end["top"]) < min(nav["bottom"], search["bottom"], end["bottom"])
    assert title["top"] >= search["bottom"]
    assert abs(title["left"]) <= 0.5 and abs(title["right"] - width) <= 0.5
    assert page.evaluate("() => document.documentElement.scrollWidth") <= width
    ctx.close()


def test_book_list_has_no_title_row_and_its_list_button_is_in_the_top_bar(browser):
    """⑨ 성서 목록: 제목 줄이 없고(제목은 스크린 리더에 남는다), 북마크 목록 단추가 프로필 단추 왼쪽에 있다."""
    ctx = _ctx(browser, 1280, 800)
    page = ctx.new_page()
    page.goto(f"{BASE}/old_testament")
    page.wait_for_selector(".book-list", timeout=20_000)   # 큰 화면에는 구분 탭이 없다(ADR-099 §5)
    page.wait_for_timeout(200)
    assert _box(page, "#page-title")["width"] <= 1
    assert page.locator("#page-title").inner_text().strip().startswith("성서 & 성시")
    btn = page.locator("#header-list-slot .title-bookmark-btn")
    assert btn.is_visible()
    assert _box(page, "#header-list-slot .title-bookmark-btn")["right"] <= _box(page, "#settings-anchor .profile-btn")["left"]
    assert page.locator("#page-title .title-bookmark-btn").is_hidden()
    btn.click()
    page.wait_for_selector(f"{DRAWER}:not([hidden])")
    # Leaving the list takes the top bar's button away.
    page.evaluate("() => window.navigate('/gen/1')")
    page.wait_for_selector(".chapter-text .verse", timeout=20_000)
    assert page.locator("#header-list-slot .title-bookmark-btn").count() == 0
    assert page.locator("#page-title .title-bookmark-btn").is_visible()
    ctx.close()


def test_search_screen_marks_no_tab(browser):
    """⑨ 검색 화면에서는 어느 탭도 표시하지 않는다(ADR-097 §1)."""
    ctx = _ctx(browser, 1280, 800)
    page = ctx.new_page()
    page.goto(f"{BASE}/search?q=%EC%82%AC%EB%9E%91")
    page.wait_for_selector(".search-pick-btn", timeout=20_000)
    assert page.locator("#header-nav [aria-current]").count() == 0
    ctx.close()


def test_lectionary_title_row_ends_with_today_month_and_list(browser):
    """⑨ 전례독서의 제목 줄 오른쪽 끝은 「오늘」, 월간, 목록이고 그 앞에 글자 단추와 공유 단추가 있다(ADR-093 §7, ADR-101 §6, ADR-116 §1). 월간 표는 「오늘」과 목록이다."""
    ctx = _ctx(browser, 1280, 800)
    page = ctx.new_page()
    page.goto(f"{BASE}/lectionary/2026-12-27")
    page.wait_for_selector(".lect-day", timeout=20_000)
    labels = page.evaluate("() => [...document.querySelectorAll('#page-title .lect-bar-end > *')].map((n) => n.getAttribute('aria-label') || '')")
    assert len(labels) == 5 and labels[:2] == ["글자", "공유"] and labels[2].startswith("오늘") and labels[3:] == ["월간으로 보기", "목록으로 보기"], labels
    end, title = _box(page, "#page-title .lect-bar-end"), _box(page, "#page-title")
    assert abs((title["right"] - end["right"]) - 24) <= 1
    page.click("#page-title a.title-view-btn[aria-label='월간으로 보기']")
    page.wait_for_selector(".cal-grid, .cal-weeks", timeout=20_000)
    labels = page.evaluate("() => [...document.querySelectorAll('#page-title .lect-bar-end > *')].map((n) => n.getAttribute('aria-label') || '')")
    assert labels[1:] == ["목록으로 보기"]
    ctx.close()


# ── 리뷰에서 찾은 경우 ──

def test_a_dialog_opened_from_the_panel_leaves_it_open(browser):
    """§9: 패널 안에서 여는 창(「새 폴더」)은 패널 위에 열리고, 덮지 않는 패널은 열린 채다."""
    ctx = _ctx(browser, 1280, 800)
    page = ctx.new_page()
    _open_chapter(page)
    _open_list(page)
    page.click("#bm-add-folder-btn")
    page.wait_for_selector("#bm-new-folder-modal:not([hidden])")
    assert page.locator(DRAWER).is_visible()
    assert page.evaluate("() => document.documentElement.classList.contains('side-docked')")
    page.keyboard.press("Escape")
    page.wait_for_timeout(300)
    assert page.locator("#bm-new-folder-modal").is_hidden()
    assert page.locator(DRAWER).is_visible(), "Escape closes the dialog only"
    ctx.close()


def test_the_bookmark_panel_becomes_the_sheet_on_the_small_layout(browser):
    """④ 두 열의 북마크 패널을 연 채 창이 작은 화면이 되면 휴대폰의 시트로 이어 보인다. 화면은 창 전체 폭으로 돌아온다."""
    ctx = _ctx(browser, 1280, 800)
    page = ctx.new_page()
    _open_chapter(page)
    _open_list(page)
    page.set_viewport_size({"width": 600, "height": 800})
    page.wait_for_timeout(400)
    assert page.locator(DRAWER).is_visible()
    assert _mode(page, DRAWER) is None
    assert not page.evaluate("() => document.documentElement.classList.contains('side-docked')")
    assert page.evaluate("() => getComputedStyle(document.body).paddingRight") == "0px"
    assert page.get_attribute(DRAWER, "aria-modal") == "true"
    assert page.locator("#bookmark-scrim").is_visible()
    ctx.close()


def test_verse_select_from_a_panel_kept_open_uses_the_chapter_on_screen(browser):
    """§7: 패널을 연 채 장을 넘기면 「절 선택」은 지금 보는 장에서 시작한다."""
    ctx = _ctx(browser, 1280, 800)
    page = ctx.new_page()
    _open_chapter(page)
    _open_list(page)
    page.evaluate("() => window.navigate('/gen/2')")
    page.wait_for_function("() => location.pathname === '/gen/2' && document.querySelector('.chapter-text .verse')")
    page.wait_for_timeout(300)
    page.click(f"{DRAWER} [aria-label='더 보기']")
    page.click("text=절 선택")
    page.wait_for_function("() => window.readingContext.verseSelectMode")
    assert page.evaluate("() => [window.readingContext.bookId, window.readingContext.chapter]") == ["gen", 2]
    ctx.close()


def test_closing_a_panel_kept_over_a_new_screen_gives_focus_to_its_new_button(browser):
    """§9: 성서 목록의 상단 바에서 연 패널을 연 채 장으로 가면, 닫을 때 그 장의 목록 단추로 포커스가 간다. 그 단추는 열린 상태를 알린다."""
    ctx = _ctx(browser, 1280, 800)
    page = ctx.new_page()
    page.goto(f"{BASE}/old_testament")
    page.wait_for_selector("#header-list-slot .title-bookmark-btn", timeout=20_000)
    page.click("#header-list-slot .title-bookmark-btn")
    page.wait_for_selector(f"{DRAWER}:not([hidden])")
    page.evaluate("() => window.navigate('/gen/1')")
    page.wait_for_selector(".chapter-text .verse", timeout=20_000)
    page.wait_for_timeout(300)
    assert page.get_attribute("#page-title .title-bookmark-btn", "aria-expanded") == "true"
    page.focus(f"{DRAWER} #bookmark-drawer-close")
    page.keyboard.press("Escape")
    page.wait_for_timeout(400)
    page.locator(DRAWER).wait_for(state="hidden")   # slides out in 0.4s (ADR-097 §11)
    assert page.evaluate("() => document.activeElement.matches('#page-title .title-bookmark-btn')")
    assert page.get_attribute("#page-title .title-bookmark-btn", "aria-expanded") == "false"
    ctx.close()


def test_one_escape_closes_the_chapter_picker_above_the_panel_only(browser):
    """§9: 두 열의 북마크 패널 위에 장 고르기를 열고 Esc를 누르면 장 고르기만 닫힌다. 다음 Esc(패널 안의 포커스)가 패널을 닫는다."""
    ctx = _ctx(browser, 1280, 800)
    page = ctx.new_page()
    _open_chapter(page)
    _open_list(page)
    page.click("#page-title .title-picker-btn")
    page.wait_for_selector(".chapter-popover:not([hidden])")
    page.keyboard.press("Escape")
    page.locator(".chapter-popover").wait_for(state="hidden")   # fades out in 0.4s, as a popover (ADR-099 §3)
    assert page.locator(DRAWER).is_visible()
    page.focus("#bookmark-drawer-close")
    page.keyboard.press("Escape")
    page.wait_for_timeout(400)
    page.locator(DRAWER).wait_for(state="hidden")   # slides out in 0.4s (ADR-097 §11)
    ctx.close()


def test_pressing_the_profile_button_over_the_profile_editor_swaps_it_for_the_menu(browser):
    """§9, ADR-105 §5: 프로필 편집은 프로필 메뉴의 자리에 뜨는 팝오버라 둘이 함께 열리지 않는다. 열린 채 프로필 단추를 누르면 팝오버가
    닫히고 메뉴가 열린다. Esc 한 번은 메뉴를 닫고 포커스는 프로필 단추로 간다."""
    ctx = _ctx(browser, 1280, 800)
    page = ctx.new_page()
    _open_chapter(page)
    _open_profile_edit(page)
    page.click("#settings-anchor .profile-btn")
    page.wait_for_selector("#profile-menu:not([hidden])")
    page.locator(PROFILE).wait_for(state="hidden")
    page.keyboard.press("Escape")
    page.locator("#profile-menu").wait_for(state="hidden")
    assert page.locator(PROFILE).is_hidden()
    assert page.evaluate("() => document.activeElement.matches('#settings-anchor .profile-btn')")
    ctx.close()


def test_ending_the_select_mode_in_the_two_column_panel_keeps_focus_in_it(browser):
    """§9: 두 열의 북마크 패널에서 선택 모드를 끝내면 포커스가 패널의 「더 보기」로 돌아간다(문서의 맨 앞으로 빠지지 않는다)."""
    ctx = _ctx(browser, 1280, 800)
    page = ctx.new_page()
    _open_chapter(page)
    page.click("#chapter-ribbon")   # 목록에 줄이 하나는 있어야 선택 모드가 뜻이 있다
    page.wait_for_timeout(300)
    _open_list(page)
    page.click(f"{DRAWER} [aria-label='더 보기']")
    page.get_by_role("menuitem", name="선택", exact=True).click()
    page.wait_for_function("() => document.body.classList.contains('bm-select-active')")
    page.keyboard.press("Escape")
    page.wait_for_function("() => !document.body.classList.contains('bm-select-active')")
    page.wait_for_timeout(200)
    assert page.locator(DRAWER).is_visible()
    assert page.evaluate("(s) => document.querySelector(s).contains(document.activeElement)", DRAWER)
    ctx.close()


# ── ⑩ 나타나고 사라지는 움직임(ADR-097 §11, 이슈 #1045) ──

_ANIMS = """(sel) => document.querySelector(sel).getAnimations().filter((a) => a.playState === 'running').map((a) => {
    const t = a.effect.getComputedTiming();
    return { name: a.animationName || a.transitionProperty || 'move', duration: Math.round(t.duration), easing: a.animationName
      ? getComputedStyle(a.effect.target).animationTimingFunction : a.effect.getTiming().easing };
  })"""
EASE_OUT = "cubic-bezier(0, 0, 0.58, 1)"        # --ease-out
EASE_STANDARD = "cubic-bezier(0.4, 0, 0.2, 1)"  # --ease-standard


def _anims(page, selector):
    return page.evaluate(_ANIMS, selector)


def _docked(page):
    return page.evaluate("() => document.documentElement.classList.contains('side-docked')")


def test_two_columns_move_the_screen_with_the_panel_as_one_motion_both_ways(browser):
    """⑩ 두 열: 패널이 들어오는 동안 화면이 같은 시간(0.25초)과 같은 감속 곡선으로 옮겨 가고, 닫으면 패널이 나가는 동안 같은 시간(0.4초)과
    곡선으로 돌아온다. 읽기 칸의 폭은 그대로라 줄바꿈이 바뀌지 않고, 맨 위에 읽던 절은 그 자리에 있다."""
    ctx = _ctx(browser, 1280, 800)
    page = ctx.new_page()
    _open_chapter(page, "gen/1")
    page.evaluate("() => document.querySelector('.chapter-text .verse:nth-of-type(12)').scrollIntoView({ behavior: 'instant' })")
    page.wait_for_timeout(300)
    top = page.evaluate("() => document.querySelector('.chapter-text .verse:nth-of-type(12)').getBoundingClientRect().top")
    before = _box(page, ".chapter-text")
    page.click("#page-title .title-bookmark-btn")
    page.wait_for_selector(f"{DRAWER}:not([hidden])")
    panel = [a for a in _anims(page, DRAWER) if a["name"] == "side-panel-in"]
    screen = _anims(page, "main#app")
    assert panel and panel[0]["duration"] == 250 and panel[0]["easing"] == EASE_OUT, panel
    assert screen and screen[0]["duration"] == 250 and screen[0]["easing"] == EASE_OUT, screen
    assert _box(page, ".chapter-text")["left"] > before["left"] - 200, "the screen starts where it was, not at the new place"
    page.wait_for_timeout(400)
    docked = _box(page, ".chapter-text")
    assert docked["width"] == before["width"], "the reading column keeps its width: its lines do not wrap anew"
    assert docked["left"] < before["left"] - 100
    assert abs(page.evaluate("() => document.querySelector('.chapter-text .verse:nth-of-type(12)').getBoundingClientRect().top") - top) <= 1
    assert _anims(page, "main#app") == []

    page.click("#bookmark-drawer-close")
    out = [a for a in _anims(page, DRAWER) if a["name"] == "side-panel-out"]
    back = _anims(page, "main#app")
    assert out and out[0]["duration"] == 400 and out[0]["easing"] == EASE_STANDARD, out
    assert back and back[0]["duration"] == 400 and back[0]["easing"] == EASE_STANDARD, back
    page.wait_for_timeout(400)
    page.locator(DRAWER).wait_for(state="hidden")   # slides out in 0.4s (ADR-097 §11)
    assert abs(_box(page, ".chapter-text")["left"] - before["left"]) <= 1
    assert abs(page.evaluate("() => document.querySelector('.chapter-text .verse:nth-of-type(12)').getBoundingClientRect().top") - top) <= 1
    ctx.close()


def test_a_closing_panel_takes_no_press_and_gives_focus_back_at_once(browser):
    """⑩ 닫히는 동안 패널은 누를 수 없고(inert) 포커스는 바로 연 단추로 돌아간다. 다 나가면 숨는다. 덮는 책 선택(폭 1024px)으로 본다."""
    ctx = _ctx(browser, 1024, 768)
    page = ctx.new_page()
    _open_filter(page)
    assert _mode(page, FILTER) == "cover"
    page.keyboard.press("Escape")
    state = page.evaluate("""(s) => { const p = document.querySelector(s); return { shown: p.getClientRects().length > 0, inert: p.inert,
        pointer: getComputedStyle(p).pointerEvents, focus: document.activeElement.matches('.search-pick-btn') }; }""", FILTER)
    assert state == {"shown": True, "inert": True, "pointer": "none", "focus": True}, state
    page.wait_for_timeout(400)
    page.locator(FILTER).wait_for(state="hidden")   # slides out in 0.4s (ADR-097 §11)
    assert not page.evaluate("(s) => document.querySelector(s).inert", FILTER)
    ctx.close()


def test_reopening_or_swapping_a_panel_while_it_slides_out_never_leaves_it_stuck(browser):
    """⑩ 나가는 도중에 다시 열면 패널은 열린 채 누를 수 있고, 두 열도 그대로다. 북마크를 닫자마자 같은 쪽의 다른 패널(인용된 구절)을 열어
    바꾸면, 북마크가 나가는 동안에도 화면은 두 열에 남고 인용된 구절은 나간 뒤 열 전체에 선다(ADR-106, 설계 §15.4의 39)."""
    ctx = _ctx(browser, 1280, 800)
    page = ctx.new_page()
    _open_chapter(page, "matt/16")
    _open_list(page)
    docked_left = _box(page, ".chapter-text")["left"]
    page.evaluate("""() => { document.getElementById('bookmark-drawer-close').click();
        document.querySelector('#page-title .title-bookmark-btn').click(); }""")
    page.wait_for_timeout(500)
    state = page.evaluate("""(s) => { const p = document.querySelector(s); return { hidden: p.hidden, inert: p.inert,
        closing: p.classList.contains('drawer-closing') }; }""", DRAWER)
    assert state == {"hidden": False, "inert": False, "closing": False}, state
    assert _docked(page)
    assert abs(_box(page, ".chapter-text")["left"] - docked_left) <= 1
    # The list closes and the citations open in the same moment (both on the right at first): the screen stays in the left column.
    page.evaluate("""() => { document.getElementById('bookmark-drawer-close').click(); document.querySelector('.cite-chip').click(); }""")
    page.wait_for_selector(f"{CITE}:not([hidden])")
    assert _anims(page, "main#app") == []
    page.wait_for_timeout(500)
    page.locator(DRAWER).wait_for(state="hidden")   # slides out in 0.4s (ADR-097 §11)
    assert page.locator(CITE).is_visible()
    assert page.evaluate("() => document.querySelector('#cite-sheet').dataset.dockCell") == "full"
    assert _docked(page) and abs(_box(page, ".chapter-text")["left"] - docked_left) <= 1
    ctx.close()


def test_reduced_motion_switches_the_columns_and_panels_at_once(browser):
    """⑩ 「동작 줄이기」에서는 화면이 옮겨 가지 않고 바로 두 열이 되며, 닫으면 패널이 바로 숨는다."""
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, reduced_motion="reduce")
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    _open_chapter(page)
    page.click("#page-title .title-bookmark-btn")
    page.wait_for_selector(f"{DRAWER}:not([hidden])")
    assert _anims(page, "main#app") == [] and _anims(page, DRAWER) == []
    assert _docked(page)
    page.click("#bookmark-drawer-close")
    page.wait_for_timeout(60)
    assert page.locator(DRAWER).is_hidden(), "no slide: gone at once"
    # The profile menu, a popover, also goes at once.
    page.click("#settings-anchor .profile-btn")
    page.wait_for_selector("#profile-menu:not([hidden])")
    page.keyboard.press("Escape")
    assert page.evaluate("() => document.getElementById('profile-menu').getClientRects().length") == 0
    ctx.close()


def test_turning_the_tablet_switches_between_two_columns_without_motion(browser):
    """⑩ 패널이 열린 채 창의 폭이 1180px을 넘나들면(태블릿을 돌리면) 화면은 움직임 없이 바로 바뀌고, 맨 위에 읽던 절은 그 자리에 있다.
    태블릿도 1180px 이상이면 목록이 패널이고, 그 아래로 좁아지면 팝오버다(ADR-105 §5, test_bookmark_popover.py)."""
    ctx = _ctx(browser, 1180, 820, touch=True)
    page = ctx.new_page()
    _open_chapter(page)
    _open_list(page)
    assert _docked(page)
    page.set_viewport_size({"width": 820, "height": 1180})
    page.wait_for_timeout(50)
    assert not _docked(page)
    assert _anims(page, "main#app") == []
    page.set_viewport_size({"width": 1180, "height": 820})
    page.wait_for_timeout(50)
    assert _docked(page)
    assert _anims(page, "main#app") == []
    ctx.close()


# ── ⑪ 큰 화면의 팝오버, 메뉴, 확인 창 ──

def test_popovers_grow_in_and_fade_out_with_hidden_set_at_once(browser):
    """⑪ 프로필 메뉴는 0.15초(메뉴), 날짜 고르기는 0.25초(팝오버) 동안 커지며 나타나고, 닫으면 `hidden`이 바로 서고 메뉴는 0.15초, 날짜
    고르기는 0.4초 동안 누를 수 없게 사라진다. 날짜 고르기는 선 자리에서 사라진다."""
    ctx = _ctx(browser, 1280, 800)
    page = ctx.new_page()
    _open_chapter(page)
    page.click("#settings-anchor .profile-btn")
    page.wait_for_selector("#profile-menu:not([hidden])")
    assert [(a["name"], a["duration"], a["easing"]) for a in _anims(page, "#profile-menu")] == [("popover-in", 150, EASE_OUT)]
    page.wait_for_timeout(250)
    page.keyboard.press("Escape")
    state = page.evaluate("""() => { const m = document.getElementById('profile-menu'); return { hidden: m.hidden,
        shown: m.getClientRects().length > 0, pointer: getComputedStyle(m).pointerEvents }; }""")
    assert state == {"hidden": True, "shown": True, "pointer": "none"}, state
    page.wait_for_timeout(300)
    assert page.evaluate("() => document.getElementById('profile-menu').getClientRects().length") == 0

    page.goto(f"{BASE}/calendar")
    page.wait_for_selector(".cal-title-btn", timeout=20_000)
    page.click(".cal-title-btn")
    page.wait_for_selector(".cal-picker:not([hidden])")
    place = _box(page, ".cal-picker")
    page.wait_for_timeout(250)
    page.keyboard.press("Escape")
    leaving = _box(page, ".cal-picker")
    assert abs(leaving["top"] - place["top"]) <= 2, "it fades where it stood"
    page.locator(".cal-picker").wait_for(state="hidden")
    ctx.close()


def test_a_confirm_dialog_and_its_scrim_fade_out(browser):
    """⑪ 확인 창(북마크 삭제)과 그 막은 나타나고 사라질 때 같은 시간으로 움직인다. 사라지는 동안 누를 수 없다."""
    ctx = _ctx(browser, 1280, 800)
    page = ctx.new_page()
    _open_chapter(page)
    page.evaluate("""async () => { const m = await import('/js/app/bookmark-modals.js');
      m.openConfirmModal({ title: '북마크 삭제', message: '삭제할까요?', onConfirm() {} }); }""")
    page.wait_for_selector("#bm-confirm-modal:not([hidden])")
    assert [a["name"] for a in _anims(page, "#bm-confirm-modal")] == ["popover-in"]
    page.wait_for_timeout(250)
    page.keyboard.press("Escape")
    state = page.evaluate("""() => ['bm-confirm-modal', 'bm-confirm-scrim'].map((id) => { const e = document.getElementById(id);
        return [e.hidden, e.getClientRects().length > 0, getComputedStyle(e).pointerEvents]; })""")
    assert state == [[True, True, "none"], [True, True, "none"]], state
    page.wait_for_timeout(300)
    assert page.locator("#bm-confirm-modal").is_hidden() and page.locator("#bm-confirm-scrim").is_hidden()
    ctx.close()


def test_search_helper_comes_in_once_while_typing_and_fades_out_on_escape(browser):
    """⑪ 상단 바의 검색 창 아래 패널(검색 도우미)은 0.25초 동안 커지며 나타난다. 글자를 쳐 내용과 높이가 바뀌어도 다시 재생되지 않는다.
    Esc를 누르면 `hidden`이 바로 서고 포커스는 검색 창에 남으며, 0.4초 동안 누를 수 없게 사라진다."""
    ctx = _ctx(browser, 1280, 800)
    page = ctx.new_page()
    _open_chapter(page)
    page.click("#search-input")
    page.wait_for_selector("#search-panel:not([hidden])")
    assert [(a["name"], a["duration"], a["easing"]) for a in _anims(page, "#search-panel")] == [("popover-in", 250, EASE_OUT)]
    page.wait_for_timeout(350)
    page.keyboard.type("창세", delay=30)
    page.wait_for_timeout(100)
    assert _anims(page, "#search-panel") == [], "typing redraws the lines without playing the entry again"
    assert page.locator("#search-panel:not([hidden])").count() == 1
    page.keyboard.press("Escape")
    state = page.evaluate("""() => { const p = document.getElementById('search-panel'); return { hidden: p.hidden,
        shown: p.getClientRects().length > 0, pointer: getComputedStyle(p).pointerEvents,
        focus: document.activeElement?.id }; }""")
    assert state == {"hidden": True, "shown": True, "pointer": "none", "focus": "search-input"}, state
    out = [(a["name"], a["duration"]) for a in _anims(page, "#search-panel")]
    assert ("opacity", 400) in out, out
    page.wait_for_timeout(400)
    assert page.evaluate("() => document.getElementById('search-panel').getClientRects().length") == 0
    ctx.close()


_TOP_ROW = """() => { const line = document.getElementById('sticky-group').getBoundingClientRect().bottom + 1;
    const row = [...document.querySelectorAll('main#app li[data-date]')].find((li) => li.getBoundingClientRect().bottom > line + 40);
    return row ? row.dataset.date : null; }"""


def test_a_screen_that_rewraps_in_two_columns_keeps_the_row_read_at_the_top(browser):
    """⑩ 창의 폭을 채우는 월간 표는 두 열이 되면 칸의 폭이 바뀌어 글을 다시 감는다. 상단 바 아래에 보이던 주는 패널을 연 뒤에도, 닫은 뒤에도 맨 위의
    주다(마지막 자리는 월간 표가 스크롤이 멈출 때 주를 맞추는 규칙이 정한다). 제목 줄에 목록 단추가 없는 화면이라 북마크 패널을 스크립트로
    연다."""
    ctx = _ctx(browser, 1280, 800)
    page = ctx.new_page()
    page.goto(f"{BASE}/calendar/2026-11")
    page.wait_for_selector("main#app .cal-weeks", timeout=20_000)
    page.wait_for_timeout(300)
    page.evaluate("() => window.scrollBy({ top: 700, behavior: 'instant' })")
    page.wait_for_timeout(800)
    top = page.evaluate(_TOP_ROW)
    assert top
    width = _box(page, "main#app")["width"]
    page.evaluate("() => window.openBookmarkDrawer(null, null)")
    page.wait_for_selector(f"{DRAWER}:not([hidden])")
    assert _box(page, "main#app")["width"] < width - 100, "the table takes the left column's width"
    page.wait_for_timeout(800)
    assert page.evaluate(_TOP_ROW) == top
    page.click("#bookmark-drawer-close")
    page.wait_for_timeout(800)
    assert page.evaluate(_TOP_ROW) == top
    ctx.close()


_PLACES = """() => { const a = document.getElementById('app').getBoundingClientRect();
    const p = document.getElementById('bookmark-drawer').getBoundingClientRect();
    return { left: a.left, width: a.width, gap: p.left - a.right, panelLeft: p.left, panelRight: innerWidth - p.right,
      mode: document.documentElement.dataset.twoCol }; }"""
# The verse at the reading line (routing.js `itemAtReadingLine`: 20px under the top bar) and its distance from the bar.
_READ = """() => { const bar = document.getElementById('sticky-group').getBoundingClientRect().bottom;
    let found = null; for (const v of document.querySelectorAll('#app .verse[data-vref]')) { if (v.getBoundingClientRect().top > bar + 20) break; found = v; }
    return [found.id, Math.round(found.getBoundingClientRect().top - bar)]; }"""


@pytest.mark.parametrize("width,mode,left", [(1180, "beside", 0), (1330, "bundle", 60.75), (1500, "bundle", 145.75), (1720, "still", None)])
def test_two_columns_leave_a_wide_screen_and_centre_the_column_with_the_panel(browser, width, mode, left):
    """§4, ADR-104 §3: 읽기 칸(44rem, 792px)의 오른쪽 여백이 패널, 창 가장자리와의 12px, 화면과의 16px을 담으면(1649px부터) 화면은 그 자리에
    있고 패널은 읽기 칸에서 16px 떨어져 선다(1720px에서 창 가장자리와 47.5px). 담지 못하면 화면, 16px, 패널의 묶음이 창의 가운데에
    서서(1233px부터) 화면의 왼쪽 여백과 패널의 오른쪽 여백이 같다.
    묶음도 들어가지 않으면(1180px) 화면은 패널 옆의 남은 폭으로 좁아지고, 읽는 줄의 절은 그 자리에 있다(사용자 결정 2026-12-23, 이슈 #1052).
    리본은 패널에 닿지 않는다. 성서 목록으로 옮기면(PC에서 패널이 열려 있다) 목록은 제 폭(57.75rem, ADR-099 §5)으로 같은 규칙의 자리에 서고
    패널과 겹치지 않는다."""
    ctx = _ctx(browser, width, 820)
    page = ctx.new_page()
    _open_chapter(page, "mark/3")
    page.wait_for_selector("#v20")
    page.evaluate("""() => { const bar = document.getElementById('sticky-group').getBoundingClientRect().bottom;
        scrollBy({ top: document.getElementById('v20').getBoundingClientRect().top - bar - 10, behavior: 'instant' }); }""")
    page.wait_for_timeout(300)
    before = _box(page, "main#app")
    read = page.evaluate(_READ)
    _open_list(page)
    c = page.evaluate(_PLACES)
    assert c["mode"] == mode, c
    assert page.evaluate(_READ) == read, "the verse read at the top stays where it was"
    if mode == "still":
        assert c["width"] == before["width"] and abs(c["left"] - before["left"]) <= 0.5, "a wide window leaves the screen as it was"
        assert abs(c["panelRight"] - ((width - before["width"]) / 2 - 16 - 400.5)) <= 1, c
        assert abs(c["gap"] - 16) <= 1, c
    elif mode == "bundle":
        assert c["width"] == before["width"], "the screen keeps its width: its lines do not wrap anew"
        assert abs(c["left"] - left) <= 1 and abs(c["panelRight"] - left) <= 1, c
        assert abs(c["gap"] - 16) <= 1, c
    else:
        assert c["width"] < before["width"] and abs(c["left"] - left) <= 1, c
        assert abs(c["panelRight"] - 12) <= 1 and abs(c["gap"] - 16) <= 1, c
    ribbon = page.evaluate("() => document.getElementById('chapter-ribbon').getBoundingClientRect().right")
    assert ribbon <= c["panelLeft"] + 0.5, "the ribbon's 44px target (the button's box) keeps off the panel"
    page.evaluate("() => window.navigate('/old_testament')")   # in the app: a reload would close the panel
    page.wait_for_function("() => location.pathname === '/old_testament'")
    page.wait_for_function("() => !document.querySelector('main#app .chapter-text')")
    page.wait_for_timeout(300)
    assert page.locator(DRAWER).is_visible()
    listed = page.evaluate(_PLACES)
    # 1072px의 목록, 40px, 400px의 패널이 들어가는 1720px은 묶음, 더 좁으면 패널 옆의 남은 폭이다
    assert listed["mode"] == ("bundle" if width >= 1720 else "beside"), listed
    assert listed["gap"] >= 16 - 0.5 and listed["left"] + listed["width"] <= listed["panelLeft"], listed
    ctx.close()


@pytest.mark.parametrize("width", [1330, 1720])
def test_the_rows_under_the_title_row_keep_their_line_across_the_window(browser, width):
    """§4: 패널이 열려도 전례독서의 탭 줄은 창 전체 폭이고 아래의 가로선이 끊기지 않는다(사용자 요청 2026-12-23).
    탭은 화면을 따르고, 패널(북마크 목록)은 그 줄 아래에서 시작한다. 큰 화면의 성서 목록에는 구분 탭 줄이 없다(ADR-099 §5)."""
    ctx = _ctx(browser, width, 820)
    page = ctx.new_page()
    page.goto(f"{BASE}/new_testament")
    page.wait_for_selector("#app .book-list", timeout=20_000)
    assert not page.locator("#division-tabs-slot").is_visible()
    for path, slot in (("lectionary", "#lect-tabs-slot"),):
        page.goto(f"{BASE}/{path}")
        page.wait_for_selector(f"{slot} .top-tabs", timeout=20_000)
        page.wait_for_timeout(300)
        _open_drawer_here(page)
        assert _docked(page)
        row = _box(page, slot)
        assert abs(row["left"]) <= 0.5 and abs(row["right"] - width) <= 0.5, (path, row)
        assert page.evaluate("(s) => getComputedStyle(document.querySelector(s)).borderBottomWidth", slot) == "1px"
        assert _box(page, DRAWER)["top"] >= row["bottom"], "the panel starts under the line"
        assert abs(_box(page, f"{slot} .top-tabs")["left"] - _box(page, "main#app")["left"]) <= 1, "the tabs follow the screen"
        _close_drawer(page)
    ctx.close()


def test_a_screen_too_wide_for_the_bundle_fills_the_room_beside_the_panel(browser):
    """§4: 홈(58rem)은 1330px에서 화면, 16px, 패널의 묶음이 창에 들어가지 않아 패널 옆의 남은 폭을 채운다. 패널(북마크 목록)은 창의
    가장자리에서 12px이다."""
    ctx = _ctx(browser, 1330, 820)
    page = ctx.new_page()
    page.goto(f"{BASE}/")
    page.wait_for_timeout(1500)
    _open_drawer_here(page)
    assert page.evaluate("() => document.documentElement.dataset.twoCol") == "beside"
    app, panel = _box(page, "main#app"), _box(page, DRAWER)
    assert abs((1330 - panel["right"]) - 12) <= 1 and abs(panel["left"] - 16 - app["right"]) <= 1, (app, panel)
    ctx.close()


def test_the_docked_reading_column_stays_by_the_panel_while_the_next_chapter_loads(browser):
    """§4: PC에서 패널을 연 채 장을 넘기면, 새 장을 받는 동안의 「불러오는 중」 화면도 장과 같은 자리에 있다. 둘 다 읽기 칸의 폭이다."""
    ctx = _ctx(browser, 1330, 820)
    held = []
    ctx.route("**/data/bible/gen-2.json", lambda route: held.append(route))
    page = ctx.new_page()
    _open_chapter(page, "gen/1")
    _open_list(page)
    docked = _box(page, "main#app")["left"]
    page.evaluate("() => window.navigate('/gen/2')")
    page.wait_for_selector("main#app .loading")
    assert abs(_box(page, "main#app")["left"] - docked) <= 1, "the loading screen stands where the chapters do"
    for r in held:   # let it go without unroute: unroute after a held request leaves module requests hanging
        r.continue_()
    page.wait_for_selector(".chapter-text .verse", timeout=20_000)
    assert abs(_box(page, "main#app")["left"] - docked) <= 1
    ctx.close()


# ── ⑩ 단축키 — 뒤를 막지 않는 창이 열려 있어도 「/」, 「?」, 스페이스 키가 동작한다(ADR-091 §8, #1065) ──

def _press_on_page(page, key):
    page.evaluate("() => document.activeElement?.blur()")
    page.locator("body").press(key)


def _slash_and_question_open_the_field(page):
    """「/」는 상단 바의 검색 창으로 포커스를 옮기고 패널을 연다. 「?」는 검색 방법을 연다."""
    _press_on_page(page, "/")
    assert page.evaluate("document.activeElement.id") == "search-input"
    page.wait_for_selector("#search-panel:not([hidden]) .search-book-row", timeout=5_000)
    _press_on_page(page, "?")
    assert page.evaluate("document.activeElement.id") == "search-input"
    page.wait_for_selector("#search-panel:not([hidden]) .search-guide-head", timeout=5_000)
    page.evaluate("() => document.activeElement?.blur()")


@pytest.mark.parametrize("width, mode", [(1280, "dock"), (1024, "popover")])
def test_slash_and_question_keys_work_with_the_bookmark_panel_open(browser, width, mode):
    """⑩ 두 열의 북마크 패널이나 팝오버는 뒤를 막지 않는다. 열린 채 「/」와 「?」가 검색 창을 열고, 패널은 열린 채로 있다. 패널 안의 단추에
    포커스가 있어도 같다."""
    ctx = _ctx(browser, width, 800)
    page = ctx.new_page()
    _open_chapter(page)
    _open_list(page)
    assert _mode(page, DRAWER) == mode
    _slash_and_question_open_the_field(page)
    assert page.locator(DRAWER).is_visible()
    page.locator(f"{DRAWER} button:visible").first.focus()
    page.keyboard.press("/")
    assert page.evaluate("document.activeElement.id") == "search-input"
    assert page.locator(DRAWER).is_visible()
    ctx.close()


def test_slash_does_nothing_while_the_settings_popover_is_open(browser):
    """⑩ 큰 화면의 설정은 프로필 단추 아래의 대화 상자다(ADR-092 §3, #1131). 프로필 메뉴처럼 열린 동안 「/」는 검색 창으로 가지 않는다."""
    ctx = _ctx(browser, 1024, 768)
    page = ctx.new_page()
    _open_chapter(page)
    _open_settings(page)
    page.keyboard.press("/")
    page.wait_for_timeout(300)
    assert page.evaluate("document.activeElement.id") != "search-input"
    assert page.locator(SETTINGS).is_visible()
    ctx.close()


@pytest.mark.parametrize("docked", [False, True])
def test_keys_work_while_the_large_player_is_shown(browser, docked):
    """⑩ 큰 화면의 플레이어는 장 화면에 늘 보이고 뒤를 막지 않는다(ADR-100). 떠 있는 바나 붙인 플레이어가 보이는 채 「/」와 「?」가
    검색 창을 열고, 스페이스 키가 재생을 바꾼다."""
    from .test_audio_continuous import _NATURAL_PLAYER
    from .test_audio_large_player import SHEET, _dock, _open
    ctx, page = _open(browser)
    if docked:
        _dock(page)
        page.wait_for_selector(f"{SHEET}[data-place='dock']")
    _slash_and_question_open_the_field(page)
    page.evaluate(_NATURAL_PLAYER)
    _press_on_page(page, " ")
    page.wait_for_timeout(300)
    assert page.evaluate("() => window.__audio.paused") is False
    ctx.close()


def test_keys_do_nothing_while_a_covering_panel_is_open(browser):
    """⑩ 두 열이 아닌 큰 화면(1024px)의 책 선택은 뒤를 덮는다. 열린 동안 「/」는 검색 창으로 가지 않는다. 포커스가 글을 쓰는 칸이 아니라
    패널에 있어도 같다. 스페이스 키의 재생도 같은 조건(`appOverlay.anyOverlayOpen`, app.js)으로 막히므로 그 값을 본다. 검색 화면에는 장의
    오디오가 없어 재생을 직접 누를 수 없고, 장 화면에는 덮는 패널이 없다(프로필 편집은 #1147부터 팝오버다). 닫으면 「/」가 다시 동작한다."""
    ctx = _ctx(browser, 1024, 768)
    page = ctx.new_page()
    _open_filter(page)
    assert _mode(page, FILTER) == "cover"
    assert page.evaluate("() => window.appOverlay.anyOverlayOpen()") is True
    page.evaluate("(s) => { const p = document.querySelector(s); p.tabIndex = -1; p.focus(); }", FILTER)
    page.keyboard.press("/")
    page.wait_for_timeout(300)
    assert page.evaluate("document.activeElement.id") != "search-input"
    assert page.locator("#search-panel").is_hidden()
    assert page.locator(FILTER).is_visible()
    page.keyboard.press("Escape")
    page.locator(FILTER).wait_for(state="hidden")
    assert page.evaluate("() => window.appOverlay.anyOverlayOpen()") is False
    _press_on_page(page, "/")
    assert page.evaluate("document.activeElement.id") == "search-input", "the key works again once the panel is closed"
    ctx.close()


_RIBBON = """() => { const b = document.getElementById('chapter-ribbon').getBoundingClientRect();
    const s = document.querySelector('#chapter-ribbon svg').getBoundingClientRect();
    const a = document.querySelector('main#app').getBoundingClientRect();
    return { svgLeft: s.left, svgRight: s.right, btnLeft: b.left, btnRight: b.right, btnTop: b.top, appRight: a.right }; }"""


@pytest.mark.parametrize("width", [1180, 1330, 1720, 1920])
def test_the_ribbon_stays_where_it_was_and_only_its_target_keeps_off_the_panel(browser, width):
    """ADR-096 §1, ADR-104 §3: 오른쪽 패널이 열려도 리본 그림은 패널이 없을 때의 자리(읽기 칸의 바깥 끝에서 6px 바깥)에 있다. 가운데에 두면
    패널에 5px 걸치는 44px의 누르는 영역만 패널의 왼쪽 끝에서 멈추고, 그림은 영역 안에서 오른쪽으로 치우친다(사용자 지적 2026-12-24). 화면이
    그 자리에 있는 창(1720px부터)에서는 그림의 화면상 자리가 그대로다. 리본을 누르면 북마크가 되고, 패널의 왼쪽 끝 바로 안쪽은 패널이 받는다."""
    ctx = _ctx(browser, width, 820)
    page = ctx.new_page()
    _open_chapter(page, "mark/3")
    before = page.evaluate(_RIBBON)
    assert abs((before["btnLeft"] + before["btnRight"]) / 2 - (before["svgLeft"] + before["svgRight"]) / 2) < 0.5, "centred with no panel"
    _open_list(page)
    after = page.evaluate(_RIBBON)
    panel = _box(page, DRAWER)
    assert abs((after["svgRight"] - after["appRight"]) - (before["svgRight"] - before["appRight"])) < 0.5, (before, after)
    if width >= 1720:
        assert abs(after["svgLeft"] - before["svgLeft"]) < 0.5, (before, after)
    assert abs(after["btnRight"] - panel["left"]) < 0.5 and abs(after["btnRight"] - after["btnLeft"] - 44) < 0.5, (after, panel)
    assert after["svgRight"] < panel["left"], (after, panel)
    hit = page.evaluate("([x, y]) => document.elementFromPoint(x, y)?.closest('#bookmark-drawer, #chapter-ribbon')?.id ?? null",
                        [panel["left"] + 2, max(after["btnTop"], panel["top"]) + 10])
    assert hit == "bookmark-drawer", hit
    page.mouse.click((after["svgLeft"] + after["svgRight"]) / 2, after["btnTop"] + 10)
    expect(page.locator("#chapter-ribbon")).to_have_attribute("aria-pressed", "true")
    ctx.close()


# The ribbon picture's left edge on every frame for `ms`, while `act` runs (opening or closing the bookmark list).
_RIBBON_FRAMES = """async ([act, ms]) => {
  const svg = () => document.querySelector('#chapter-ribbon svg').getBoundingClientRect().left;
  const seen = [svg()];
  const end = performance.now() + ms;
  const done = new Promise((resolve) => { const step = () => { seen.push(svg()); performance.now() < end ? requestAnimationFrame(step) : resolve(); };
    requestAnimationFrame(step); });
  if (act === 'open') window.appBookmark.openBookmarkDrawer(); else window.appBookmark.closeBookmarkDrawer();
  await done;
  return seen;
}"""


@pytest.mark.parametrize("width", [1720, 1920])
def test_the_ribbon_does_not_move_while_a_right_panel_opens_and_closes(browser, width):
    """ADR-104 §3: 화면이 그 자리에 있는 창에서는 오른쪽 패널이 들어오고 나가는 동안에도 리본 그림이 한 프레임도 옮겨 가지 않는다. 화면을 옮기는
    움직임(`overlay.js`의 `shiftFrom`)은 단추가 아니라 그림을 옮긴다. 단추를 옮기면 그 안에서 그림의 자리가 5px 달라져 그림이 튀었다가 돌아온다."""
    ctx = _ctx(browser, width, 820)
    page = ctx.new_page()
    _open_chapter(page, "mark/3")
    opened = page.evaluate(_RIBBON_FRAMES, ["open", 700])
    assert max(opened) - min(opened) < 0.5, opened
    page.wait_for_timeout(200)
    closed = page.evaluate(_RIBBON_FRAMES, ["close", 800])
    assert max(closed) - min(closed) < 0.5, closed
    ctx.close()
