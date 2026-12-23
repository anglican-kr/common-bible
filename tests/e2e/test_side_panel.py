"""E2E: 큰 화면의 떠 있는 오른쪽 패널과 두 열, 상단 바와 제목 줄의 자리 (ADR-097).

유닛(overlay.test.js의 sidePanel)이 못 보는 배치, 배선, 포커스를 본다.

  ① 두 열(폭 1180px 이상) — 패널은 창의 가장자리에서 12px, 제목 줄 아래에서 시작하고, 화면은 왼쪽 칸에 다시 놓인다. 상단 바와 제목 줄은
     창 전체 폭이고 뒤는 덮지 않는다. 패널은 dialog가 아닌 영역이다(§4, §9)
  ② 두 열이 아닌 큰 화면 — 북마크와 설정은 덮지 않고, 프로필 편집과 책 선택은 덮는다(§5)
  ③ 한 번에 하나 — 설정을 열면 북마크 패널이 닫힌다(§3)
  ④ 창의 크기가 바뀔 때 — 태블릿을 돌리면 패널이 열린 채 방식이 바뀌고, 덮게 되면 포커스가 패널로 간다. 작은 화면이 되면 설정은 설정 화면으로
     간다(§6)
  ⑤ PC의 북마크 패널 — 장을 넘겨도 열려 있고 홈으로 가면 닫힌다(§7)
  ⑥ 책 선택 — 두 열에서 결과 옆에 서면 「적용」 없이 고르는 즉시 결과에 반영한다(§8)
  ⑦ 인용된 구절 — 세로로 든 태블릿은 아래의 시트, 두 열에서는 패널(§5)
  ⑧ Esc — 덮지 않는 패널을 닫고 연 단추로 포커스를 돌려준다(§9)
  ⑨ 상단 바와 제목 줄 — 검색 창은 창의 가운데, 성서 목록에는 제목 줄이 없고 목록 단추가 상단 바에 있다. 검색 화면에서는 어느 탭도 표시하지
     않는다. 전례독서의 제목 줄 오른쪽 끝은 「오늘」, 목록, 월간이다(§1, §2, ADR-093 §7)

실데이터(data/ 서브모듈)가 필요하다 — 로컬 전용(CLAUDE.md 「테스트」).
"""
from urllib.parse import quote

import pytest

from .conftest import CLEAR_APP_STORAGE
from .test_search import _show_book_tab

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


def _mode(page, selector):
    return page.evaluate("(s) => document.querySelector(s)?.dataset.sideMode ?? null", selector)


def _inert(page):
    return page.evaluate("() => document.querySelector('main#app').inert")


def _open_settings(page):
    page.click("#settings-anchor .profile-btn")
    page.click("#profile-menu .profile-menu-item:has-text('설정')")
    page.wait_for_selector(f"{SETTINGS}:not([hidden])")
    page.wait_for_timeout(400)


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
    assert abs((1280 - panel["right"]) - 12) <= 1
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

def test_without_two_columns_the_list_and_settings_float_over_a_usable_screen(browser):
    """② 폭 1024px: 북마크와 설정은 뒤를 덮지 않는다. 화면은 제자리이고 누를 수 있다."""
    ctx = _ctx(browser, 1024, 768)
    page = ctx.new_page()
    _open_chapter(page)
    before = _box(page, ".chapter-text")
    _open_list(page)
    assert _mode(page, DRAWER) == "float"
    assert not page.evaluate("() => document.documentElement.classList.contains('side-docked')")
    assert page.get_attribute(DRAWER, "role") == "region"
    assert page.locator("#bookmark-scrim").is_hidden()
    assert not _inert(page)
    assert _box(page, ".chapter-text")["left"] == before["left"]
    _open_settings(page)
    assert _mode(page, SETTINGS) == "float"
    assert page.get_attribute(SETTINGS, "role") == "region"
    assert not _inert(page)
    ctx.close()


def test_profile_editor_covers_an_upright_tablet_and_a_press_outside_closes_it(browser):
    """② 세로로 든 태블릿(820 × 1180): 프로필 편집은 뒤를 어둡게 덮는 모달이다. 바깥을 누르면 닫히고 포커스는 프로필 단추로 돌아간다."""
    ctx = _ctx(browser, 820, 1180, touch=True)
    page = ctx.new_page()
    _open_chapter(page)
    page.click("#settings-anchor .profile-btn")
    page.click("#profile-menu .profile-menu-item:has-text('프로필 편집')")
    page.wait_for_selector(f"{PROFILE}:not([hidden])")
    page.wait_for_timeout(400)
    assert _mode(page, PROFILE) == "cover"
    assert page.get_attribute(PROFILE, "role") == "dialog"
    assert page.get_attribute(PROFILE, "aria-modal") == "true"
    assert page.locator(".side-panel-scrim").is_visible()
    assert _inert(page)
    assert _box(page, PROFILE)["top"] <= 13, "a covering panel covers the top bar too"
    page.mouse.click(100, 600)
    page.wait_for_timeout(400)
    assert page.locator(PROFILE).is_hidden()
    assert not _inert(page)
    assert page.evaluate("() => document.activeElement.matches('#settings-anchor .profile-btn')")
    ctx.close()


def test_book_filter_covers_without_two_columns_and_keeps_apply(browser):
    """② ⑥ 폭 820px의 검색 결과: 책 선택은 덮고 「적용」을 둔다."""
    ctx = _ctx(browser, 820, 1180, touch=True)
    page = ctx.new_page()
    page.goto(f"{BASE}/search?q=%EC%82%AC%EB%9E%91")
    page.wait_for_selector(".search-pick-btn", timeout=20_000)
    page.click(".search-pick-btn")
    page.wait_for_selector(f"{FILTER}:not([hidden])")
    page.wait_for_timeout(400)
    assert _mode(page, FILTER) == "cover"
    assert page.locator(".book-filter-scrim").is_visible()
    assert page.locator(f"{FILTER} .book-filter-apply").is_visible()
    ctx.close()


# ── ③ 한 번에 하나 ──

def test_opening_settings_closes_the_bookmark_panel(browser):
    """③ 오른쪽 패널은 한 번에 하나다."""
    ctx = _ctx(browser, 1280, 800)
    page = ctx.new_page()
    _open_chapter(page)
    _open_list(page)
    _open_settings(page)
    assert page.locator(DRAWER).is_hidden()
    assert _mode(page, SETTINGS) == "dock"
    assert page.evaluate("() => document.documentElement.classList.contains('side-docked')")
    ctx.close()


# ── ④ 창의 크기가 바뀔 때 ──

def test_turning_a_tablet_keeps_the_panel_open_in_the_new_mode(browser):
    """④ 가로(1180 × 820)에서 연 북마크 패널은 세로(820 × 1180)로 돌려도 열려 있고 덮지 않는 패널이 된다. 다시 돌리면 두 열이다."""
    ctx = _ctx(browser, 1180, 820)
    page = ctx.new_page()
    _open_chapter(page)
    _open_list(page)
    assert _mode(page, DRAWER) == "dock"
    page.set_viewport_size({"width": 820, "height": 1180})
    page.wait_for_timeout(300)
    assert page.locator(DRAWER).is_visible()
    assert _mode(page, DRAWER) == "float"
    assert not page.evaluate("() => document.documentElement.classList.contains('side-docked')")
    page.set_viewport_size({"width": 1180, "height": 820})
    page.wait_for_timeout(300)
    assert _mode(page, DRAWER) == "dock"
    ctx.close()


def test_turning_a_tablet_with_the_profile_editor_moves_focus_into_it(browser):
    """④ 두 열에서 연 프로필 편집을 세로로 돌리면 덮는 모달이 되고, 밖에 있던 포커스가 패널 안으로 간다."""
    ctx = _ctx(browser, 1180, 820)
    page = ctx.new_page()
    _open_chapter(page)
    page.click("#settings-anchor .profile-btn")
    page.click("#profile-menu .profile-menu-item:has-text('프로필 편집')")
    page.wait_for_selector(f"{PROFILE}:not([hidden])")
    assert _mode(page, PROFILE) == "dock"
    page.focus("#search-input")
    page.set_viewport_size({"width": 820, "height": 1180})
    page.wait_for_timeout(300)
    assert _mode(page, PROFILE) == "cover"
    assert page.get_attribute(PROFILE, "aria-modal") == "true"
    assert page.evaluate("(s) => document.querySelector(s).contains(document.activeElement)", PROFILE)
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
    assert page.locator(SETTINGS).is_hidden()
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
    assert page.locator(DRAWER).is_hidden()
    assert not page.evaluate("() => document.documentElement.classList.contains('side-docked')")
    ctx.close()


def test_tablet_bookmark_panel_closes_on_a_new_screen(browser):
    """⑤ 터치로 쓰는 태블릿은 핀이 오기 전까지 화면을 옮기면 패널을 닫는다(ADR-097 §7)."""
    ctx = browser.new_context(viewport={"width": 1180, "height": 820}, has_touch=True, is_mobile=True)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    _open_chapter(page)
    if not page.evaluate("() => window.appHelpers.isTouchInput()"):
        ctx.close()
        pytest.skip("this Chromium does not report a coarse, non-hovering pointer")
    _open_list(page)
    page.evaluate("() => window.navigate('/gen/2')")
    page.wait_for_function("() => location.pathname === '/gen/2'")
    page.wait_for_timeout(400)
    assert page.locator(DRAWER).is_hidden()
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

@pytest.mark.parametrize("width, height, mode", [(820, 1180, None), (1280, 800, "dock"), (1024, 768, "float")])
def test_citations_open_as_sheet_on_an_upright_tablet_and_as_panel_otherwise(browser, width, height, mode):
    """⑦ 세로로 든 태블릿은 아래의 시트, 그 밖의 큰 화면은 덮지 않는 패널."""
    ctx = _ctx(browser, width, height)
    page = ctx.new_page()
    page.goto(f"{BASE}/matt/16")
    page.wait_for_selector(".cite-chip", timeout=10_000)
    page.click(".cite-chip")
    page.wait_for_selector(f"{CITE}:not([hidden])")
    page.wait_for_timeout(400)
    assert _mode(page, CITE) == mode
    box = _box(page, CITE)
    if mode is None:
        assert abs(box["bottom"] - height) <= 1, "the bottom sheet sits on the window's bottom edge"
        assert page.get_attribute(CITE, "role") == "dialog"
    else:
        assert abs((width - box["right"]) - 12) <= 1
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
    assert page.locator(DRAWER).is_hidden()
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
    page.wait_for_selector(".book-list, .division-tabs, .top-tabs", timeout=20_000)
    page.wait_for_timeout(200)
    assert _box(page, "#page-title")["width"] <= 1
    assert page.locator("#page-title").inner_text().strip().startswith("공동번역성서")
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


def test_lectionary_title_row_ends_with_today_list_and_month(browser):
    """⑨ 전례독서의 제목 줄 오른쪽 끝은 「오늘」, 목록, 월간이고 그 앞에 글자 단추가 있다(ADR-093 §7, ADR-101 §6). 월간 표는 「오늘」과 목록이다."""
    ctx = _ctx(browser, 1280, 800)
    page = ctx.new_page()
    page.goto(f"{BASE}/lectionary/2026-12-27")
    page.wait_for_selector(".lect-day", timeout=20_000)
    labels = page.evaluate("() => [...document.querySelectorAll('#page-title .lect-bar-end > *')].map((n) => n.getAttribute('aria-label') || '')")
    assert len(labels) == 4 and labels[0] == "글자" and labels[1].startswith("오늘") and labels[2:] == ["목록으로 보기", "월간으로 보기"], labels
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
    assert page.locator(DRAWER).is_hidden()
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
    page.wait_for_timeout(400)
    assert page.locator(".chapter-popover").is_hidden()
    assert page.locator(DRAWER).is_visible()
    page.focus("#bookmark-drawer-close")
    page.keyboard.press("Escape")
    page.wait_for_timeout(400)
    assert page.locator(DRAWER).is_hidden()
    ctx.close()


def test_one_escape_closes_the_profile_menu_above_the_settings_panel_only(browser):
    """§9: 설정 패널 위에 프로필 메뉴를 열고 Esc를 누르면 메뉴만 닫히고 설정 패널은 남는다."""
    ctx = _ctx(browser, 1280, 800)
    page = ctx.new_page()
    _open_chapter(page)
    _open_settings(page)
    page.click("#settings-anchor .profile-btn")
    page.wait_for_selector("#profile-menu:not([hidden])")
    page.keyboard.press("Escape")
    page.wait_for_timeout(300)
    assert page.locator("#profile-menu").is_hidden()
    assert page.locator(SETTINGS).is_visible()
    page.keyboard.press("Escape")
    page.wait_for_timeout(300)
    assert page.locator(SETTINGS).is_hidden()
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
