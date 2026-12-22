"""E2E: 데스크톱의 한 줄 상단 바 (ADR-043 1단계 — §1, §2, §3, §8, §4의 「북마크」 탭. 탭은 홈, 성서, 캘린더, 북마크 — ADR-090 §1).

유닛이 못 보는 배치와 배선을 본다.

  ① 한 줄 — 탭은 왼쪽 끝, 검색창과 설정은 오른쪽 끝, 제목은 창의 가운데
  ② 스크롤해도 탭, 검색창, 설정이 그대로 보이고 상단 바의 높이가 같다
  ③ 지금 있는 목적지의 탭에 aria-current — 홈과 설정은 「홈」, 캘린더와 전례독서는 「캘린더」, 그 밖은 「성서」(ADR-090 §2)
  ④ 「성서」 탭 — 캘린더에서 누르면 읽던 화면, 성서 화면에서 누르면 성서 목록(제목 줄의 집 단추는 없다, ADR-090 §3)
  ⑤ 「오늘」은 두 레이아웃 모두 › 오른쪽이다. 데스크톱은 ‹ 글자 › 오늘, 모바일은 오른쪽 칸의 ‹ › 오늘 다음이 월간 달력 단추다(ADR-062 §2) — 화면의
     차례와 포커스의 차례가 같다
  ⑥ 좁은 데스크톱 폭 — 긴 제목은 짧은 제목으로, 탭은 아이콘만(이름은 남는다), 가로 넘침 없음
  ⑦ 모바일 — 탭과 검색창, 설정 단추는 숨고 탭 바가 맡는다
  ⑧ 「북마크」 탭 — 어느 화면에서나 패널을 열고, 장 밖에서는 「이 장 저장」과 「절 선택」이 꺼져 있다
  ⑨ 창 폭이 바뀔 때 — 넓히면 전체 제목으로 돌아오고, 「오늘」은 그 레이아웃의 줄로 옮겨 간다. 제목 줄의 단추는 글자를 덮지 않는다
  ⑩ 가운데 칸이 들어가지 않을 때 — 탭을 아이콘으로, 달 이름을 짧은 표기로(ADR-062 §4), 긴 제목은 말줄임표로. 검색창은 누르면 제목 위로 넓어진다

실데이터(data/ 서브모듈)가 필요하다 — 로컬 전용(CLAUDE.md 「테스트」).
"""
import pytest

from .conftest import CLEAR_APP_STORAGE, IPHONE_UA

BASE = "http://localhost:8080"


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


def _current(page):
    return page.evaluate(
        "() => [...document.querySelectorAll('#header-nav [aria-current=\"page\"]')].map((a) => a.dataset.nav)"
    )


def test_top_bar_is_one_row_across_the_window(desktop_context):
    """① 탭은 왼쪽 끝, 검색창과 설정은 오른쪽 끝, 제목은 창의 가운데 — 셋이 같은 줄에 있다."""
    page = desktop_context.new_page()
    _open_chapter(page)
    width = page.evaluate("() => window.innerWidth")
    nav, title, actions = _box(page, "#header-nav"), _box(page, "#page-title"), _box(page, "#header-actions")
    assert not page.locator("#tab-dock").is_visible()
    assert nav["left"] <= 32 and actions["right"] >= width - 32
    assert abs((title["left"] + title["right"]) / 2 - width / 2) <= 1
    assert nav["right"] <= title["left"] and title["right"] <= actions["left"]
    # 같은 줄 — 세 칸의 세로 범위가 겹친다
    assert max(nav["top"], title["top"], actions["top"]) < min(nav["bottom"], title["bottom"], actions["bottom"])
    assert [t.strip() for t in page.locator("#header-nav .header-nav-link").all_inner_texts()] == ["홈", "성서", "캘린더", "북마크"]


def test_top_bar_stays_while_the_page_scrolls(desktop_context):
    """② 장을 읽는 중에도 탭, 검색창, 설정이 보인다 — 그전에는 60px 을 내리면 윗줄이 접혔다."""
    page = desktop_context.new_page()
    _open_chapter(page)
    height = _box(page, "#app-header")["bottom"]
    page.mouse.wheel(0, 900)
    page.wait_for_function("() => window.scrollY > 600")
    page.wait_for_timeout(400)   # 예전의 접힘 전환(0.25초)이 끝났을 시간
    for selector in ("#header-home", "#header-bible", "#header-calendar", "#header-bookmarks", "#search-input", "#settings-anchor button"):
        box = _box(page, selector)
        assert box["width"] > 0 and 0 <= box["top"] < height, selector
    assert _box(page, "#app-header")["bottom"] == height


@pytest.mark.parametrize("path, ready, current", [
    ("", "#app > .home", ["home"]),
    ("settings", ".settings-popover", ["home"]),
    ("old_testament", ".book-list", ["bible"]),
    ("gen", ".chapter-list, .chapter-grid, #app a[href='/gen/1']", ["bible"]),
    ("gen/1", ".chapter-text .verse", ["bible"]),
    ("search?q=%EC%82%AC%EB%9E%91", ".search-results, .search-result, #app", ["bible"]),
    ("calendar", ".cal-grid", ["calendar"]),
    ("lectionary", ".lect-day", ["calendar"]),
])
def test_current_destination_is_marked(desktop_context, path, ready, current):
    """③ 홈과 설정은 「홈」, 캘린더와 전례독서는 「캘린더」, 그 밖의 화면은 「성서」 — 표시는 늘 하나다(ADR-090 §2)."""
    page = desktop_context.new_page()
    page.goto(f"{BASE}/{path}")
    page.wait_for_selector(ready, timeout=20_000)
    page.wait_for_function("() => document.querySelectorAll('#header-nav [aria-current]').length === 1")
    assert _current(page) == current


def test_bible_tab_returns_to_reading_then_to_the_book_list(desktop_context):
    """④ 캘린더에서 「성서」를 누르면 읽던 장으로, 장에서 누르면 그 책이 있는 성서 목록으로 — 제목 줄에 집 단추는 없다."""
    page = desktop_context.new_page()
    _open_chapter(page, "john/3")
    assert page.locator("#page-title .title-home-btn").count() == 0
    page.locator("#header-calendar").click()   # 처음 여는 캘린더는 이번 달이다(ADR-038 §1)
    page.wait_for_selector(".cal-grid", timeout=20_000)
    assert page.locator("#page-title .title-home-btn").count() == 0
    page.locator("#header-bible").click()
    page.wait_for_url("**/john/3")
    page.wait_for_selector(".chapter-text .verse")
    page.locator("#header-bible").click()
    page.wait_for_selector(".book-list", timeout=20_000)
    # 읽던 책이 있는 구분 탭(신약)의 목록이고, 포커스가 그 책에 간다. 책 링크의 주소는 읽기 기록이 정한다(ADR-069 §4, 포커스는 #729)
    page.wait_for_function("() => document.activeElement?.dataset.bookId === 'john'")
    assert page.evaluate("() => location.pathname") == "/new_testament"
    assert _current(page) == ["bible"]


@pytest.mark.parametrize("path, ready", [("calendar/2026-12", ".cal-grid"), ("lectionary/2026-12-24", ".lect-day")])
def test_today_follows_the_next_step_on_desktop(desktop_context, path, ready):
    """⑤ 데스크톱 — ‹ 글자 › 오늘 의 차례다. 포커스도 그 차례로 옮겨 간다."""
    page = desktop_context.new_page()
    page.goto(f"{BASE}/{path}")
    page.wait_for_selector(ready, timeout=20_000)
    prev = _box(page, "#page-title a.lect-datenav-btn[data-focus-key='prev']")
    nxt = _box(page, "#page-title a.lect-datenav-btn[data-focus-key='next']")
    today = _box(page, "#page-title .lect-today")
    assert prev["right"] <= nxt["left"] and nxt["right"] <= today["left"] + 8   # ‹ › 는 글자 쪽으로 8px 겹친다
    order = page.evaluate(
        "() => [...document.querySelectorAll('#page-title a')].map((a) => a.dataset.focusKey)"
    )
    assert order[:3] == ["prev", "next", "today"]
    # 덩어리째 창의 가운데 — 왼쪽 칸이 비어도 한쪽으로 쏠리지 않는다
    title = _box(page, "#page-title")
    assert abs((title["left"] + title["right"]) / 2 - page.evaluate("() => window.innerWidth") / 2) <= 1


def test_today_follows_the_next_step_on_mobile(mobile_context):
    """⑤ 모바일 — 왼쪽 칸에 달과 ‹ ›, 오른쪽 칸에 「오늘」 월간 달력 단추의 차례다(ADR-085 §1). 포커스도 그 차례로 옮겨 간다."""
    page = mobile_context.new_page()
    page.goto(f"{BASE}/calendar/2026-12")
    page.wait_for_selector(".cal-rows", timeout=20_000)
    prev = _box(page, "#page-title a.lect-datenav-btn[data-focus-key='prev']")
    nxt = _box(page, "#page-title a.lect-datenav-btn[data-focus-key='next']")
    today = _box(page, "#page-title .lect-today")
    drop = _box(page, "#page-title .cal-picker-trigger")
    assert prev["right"] <= nxt["left"] + 0.5 and nxt["right"] <= today["left"] + 0.5 and today["right"] <= drop["left"] + 0.5
    # ‹ ›는 달 바로 오른쪽이고(8px 겹친다), 「오늘」과 월간 달력 단추는 오른쪽 끝이라 그 사이가 빈다
    month = _box(page, "#page-title .lect-bar-title > .lect-date")
    assert abs(prev["left"] - (month["right"] - 8)) <= 1
    assert today["left"] - nxt["right"] > 40
    assert page.locator("#page-title > .lect-bar-title > .lect-datenav-btn").count() == 2
    order = page.evaluate(
        "() => [...document.querySelectorAll('#page-title a, #page-title button')].map((a) => a.dataset.focusKey)"
    )
    assert order == ["prev", "next", "today", "date-picker-title"]


def test_narrow_desktop_keeps_one_row(browser):
    """⑥ 폭 800px — 긴 제목은 짧은 제목으로 바뀌고, 탭은 아이콘만 남되 이름은 그대로이며, 가로로 넘치지 않는다."""
    ctx = browser.new_context(viewport={"width": 800, "height": 700})
    ctx.add_init_script(CLEAR_APP_STORAGE)
    try:
        page = ctx.new_page()
        _open_chapter(page, "1thess/5")
        page.wait_for_function("() => document.getElementById('page-title').classList.contains('compact')")
        assert page.evaluate("() => document.documentElement.scrollWidth") == 800
        nav, title, actions = _box(page, "#header-nav"), _box(page, "#page-title"), _box(page, "#header-actions")
        assert nav["right"] <= title["left"] and title["right"] <= actions["left"]
        assert abs((title["left"] + title["right"]) / 2 - 400) <= 1
        assert _box(page, "#header-bible .header-nav-label")["width"] <= 1
        assert page.get_by_role("link", name="성서", exact=True).count() == 1
        assert page.locator("#header-bible").get_attribute("title") == "성서"
        assert page.locator("#header-home").get_attribute("title") == "홈"
    finally:
        ctx.close()


def test_wide_desktop_keeps_the_full_title_and_labels(desktop_context):
    """⑥ 넓은 폭에서는 전체 제목과 탭의 글자가 보인다."""
    page = desktop_context.new_page()
    _open_chapter(page, "1thess/5")
    page.wait_for_timeout(300)
    assert not page.evaluate("() => document.getElementById('page-title').classList.contains('compact')")
    assert _box(page, "#header-bible .header-nav-label")["width"] > 10
    # 글자가 보이는 탭에는 같은 이름의 도움말을 한 번 더 달지 않는다
    assert page.evaluate("() => [...document.querySelectorAll('.header-nav-link')].map((a) => a.getAttribute('title'))") == [None] * 4


def test_top_bar_controls_are_hidden_on_mobile(mobile_context):
    """⑦ 모바일 — 탭, 검색창, 설정 단추는 숨고 탭 바가 목적지를 맡는다. 헤더에는 제목만 남는다."""
    page = mobile_context.new_page()
    _open_chapter(page)
    assert not page.locator("#header-nav").is_visible()
    assert not page.locator("#header-actions").is_visible()
    assert page.locator("#tab-bar [data-tab='bible']").is_visible()
    assert page.locator("#page-title").is_visible()


# ── ⑧ 「북마크」 탭 (ADR-043 §4) ──

def _panel_buttons(page):
    return page.evaluate("""() => ({
        save: document.getElementById('bm-save-chapter-btn').disabled,
        select: document.getElementById('bm-select-verses-btn').disabled,
    })""")


@pytest.mark.parametrize("path, ready", [
    ("", "#app > .home"), ("old_testament", ".book-list"), ("calendar/2026-12", ".cal-grid"), ("lectionary/2026-12-24", ".lect-day"),
    ("search?q=%EC%82%AC%EB%9E%91", "#app"),
])
def test_bookmark_tab_opens_the_panel_on_any_screen(desktop_context, path, ready):
    """⑧ 그전에는 장 목록과 장 본문의 제목 옆 단추로만 열 수 있었다. 장 밖에서는 저장할 장이 없어 「이 장 저장」과 「절 선택」이 꺼져 있다."""
    page = desktop_context.new_page()
    page.goto(f"{BASE}/{path}")
    page.wait_for_selector(ready, timeout=20_000)
    tab = page.locator("#header-bookmarks")
    assert tab.get_attribute("aria-expanded") == "false"
    tab.click()
    page.wait_for_selector("#bookmark-drawer", state="visible")
    assert tab.get_attribute("aria-expanded") == "true"
    assert _panel_buttons(page) == {"save": True, "select": True}
    page.keyboard.press("Escape")
    page.wait_for_selector("#bookmark-drawer", state="hidden")
    assert tab.get_attribute("aria-expanded") == "false"
    assert page.evaluate("() => document.activeElement.id") == "header-bookmarks"   # 포커스는 연 단추로 돌아온다
    assert page.evaluate("() => location.pathname + location.search") == "/" + path   # 화면을 옮기지 않는다


def test_bookmark_tab_in_a_chapter_offers_to_save_it(desktop_context):
    """⑧ 장 본문에서 열면 「이 장 저장」과 「절 선택」이 켜져 있다 — 제목 옆 북마크 단추로 열 때와 같다."""
    page = desktop_context.new_page()
    _open_chapter(page, "john/3")
    page.locator("#header-bookmarks").click()
    page.wait_for_selector("#bookmark-drawer", state="visible")
    assert _panel_buttons(page) == {"save": False, "select": False}


def test_bookmark_tab_does_not_offer_the_chapter_left_behind(desktop_context):
    """⑧ 장을 읽다가 캘린더로 가서 열면 읽던 장을 저장하지 않는다 — 읽던 장의 기록은 화면을 떠나도 남아 있다."""
    page = desktop_context.new_page()
    _open_chapter(page, "john/3")
    page.locator("#header-calendar").click()
    page.wait_for_selector(".cal-grid", timeout=20_000)
    page.locator("#header-bookmarks").click()
    page.wait_for_selector("#bookmark-drawer", state="visible")
    assert _panel_buttons(page) == {"save": True, "select": True}


# ── ⑨ 창 폭이 바뀔 때, 제목 줄의 단추 (PR #564 리뷰) ──

def test_widening_the_window_brings_the_full_title_back(browser):
    """⑨ 좁은 창에서 짧은 제목으로 바뀐 뒤 창을 넓히면 전체 제목으로 돌아온다. 폭 변화를 내용 폭을 따르는 제목 칸에서 보았을 때는
    다른 화면으로 옮길 때까지 짧은 제목이 남았다."""
    ctx = browser.new_context(viewport={"width": 800, "height": 700})
    ctx.add_init_script(CLEAR_APP_STORAGE)
    try:
        page = ctx.new_page()
        _open_chapter(page, "1thess/5")
        page.wait_for_function("() => document.getElementById('page-title').classList.contains('compact')")
        page.set_viewport_size({"width": 1700, "height": 700})
        page.wait_for_function("() => !document.getElementById('page-title').classList.contains('compact')")
        page.set_viewport_size({"width": 800, "height": 700})
        page.wait_for_function("() => document.getElementById('page-title').classList.contains('compact')")
    finally:
        ctx.close()


# 레이아웃마다의 「오늘」 자리 — 큰 화면은 ‹ 글자 › 다음 오른쪽 칸의 맨 앞, 작은 화면은 글자와 ‹ › 다음 오른쪽 칸의 맨 앞이다(ADR-085 §1)
TODAY_IN_LARGE_ROW = "#page-title > .lect-bar-mid + .lect-bar-end > .lect-today:first-child"
TODAY_IN_SMALL_ROW = "#page-title > .lect-bar-title + .lect-bar-end > .lect-today:first-child"


def test_today_moves_with_the_layout_when_the_window_crosses_the_breakpoint(desktop_context):
    """⑨ 그린 뒤 창 크기가 작은 화면과 큰 화면의 경계(ADR-050 §2)를 넘으면 「오늘」이 그 레이아웃의 줄로 옮겨 간다. 큰 화면은 가운데 덩어리의
    › 오른쪽, 작은 화면은 글자 칸의 › 뒤 오른쪽 칸이고 월간 달력 단추가 그 뒤다(ADR-085 §1). 「오늘」은 하나다."""
    page = desktop_context.new_page()
    page.goto(f"{BASE}/calendar/2026-12")
    page.wait_for_selector(".cal-grid", timeout=20_000)
    left = lambda sel: _box(page, "#page-title " + sel)["left"]   # noqa: E731
    assert page.locator(TODAY_IN_LARGE_ROW).count() == 1
    assert left(".lect-today") > left("a.lect-datenav-btn[data-focus-key='next']")
    page.set_viewport_size({"width": 600, "height": 700})
    page.wait_for_selector(TODAY_IN_SMALL_ROW)
    assert left("a.lect-datenav-btn[data-focus-key='next']") < left(".lect-today") < left(".cal-picker-trigger")
    assert page.locator("#page-title .lect-today").count() == 1
    page.set_viewport_size({"width": 1280, "height": 700})
    page.wait_for_selector(TODAY_IN_LARGE_ROW)
    assert left(".lect-today") > left("a.lect-datenav-btn[data-focus-key='next']")
    assert page.locator("#page-title .lect-today").count() == 1


def test_title_row_buttons_do_not_cover_the_title(desktop_context):
    """⑨ 북마크 모아 읽기의 「북마크로 돌아가기」 단추와 장의 북마크 단추는 제목 글자 옆에 선다 — 가운데 칸의 폭이 글자 폭이라
    절대 위치로 두면 글자를 덮는다."""
    page = desktop_context.new_page()
    text_box = """() => {
        const title = document.getElementById('page-title');
        const node = [...title.querySelectorAll('.title-text-full'), ...title.childNodes]
            .find((n) => n.nodeType === 3 ? n.data.trim() : n.classList.contains('title-text-full') && n.getBoundingClientRect().width > 0);
        const range = document.createRange(); range.selectNodeContents(node);
        const r = range.getBoundingClientRect(); return { left: r.left, right: r.right };
    }"""
    page.goto(f"{BASE}/read/none")
    page.wait_for_selector("#page-title .title-back-btn", timeout=20_000)
    assert _box(page, "#page-title .title-back-btn")["right"] <= page.evaluate(text_box)["left"] + 0.5
    _open_chapter(page, "john/3")
    assert page.evaluate(text_box)["right"] <= _box(page, "#page-title .title-bookmark-btn")["left"] + 0.5


def test_bookmark_tab_takes_focus_back_even_when_the_click_gave_it_none(desktop_context):
    """⑨ 마우스로 누른 단추에 포커스를 주지 않는 브라우저(macOS Safari)에서도 패널을 닫으면 포커스가 탭으로 돌아온다."""
    page = desktop_context.new_page()
    _open_chapter(page)
    page.evaluate("() => { document.activeElement?.blur(); document.getElementById('header-bookmarks').dispatchEvent(new MouseEvent('click', { bubbles: true })); }")
    page.wait_for_selector("#bookmark-drawer", state="visible")
    page.keyboard.press("Escape")
    page.wait_for_selector("#bookmark-drawer", state="hidden")
    assert page.evaluate("() => document.activeElement.id") == "header-bookmarks"


def test_closing_the_bookmark_panel_before_the_next_frame_keeps_focus_on_the_tab(desktop_context):
    """⑨ 패널을 연 다음 프레임에 하는 첫 포커스 옮기기는 그 전에 닫으면 하지 않는다(known-issues §129, overlay.js `open`). 그전에는 닫기가 탭으로
    돌려준 포커스를 그 프레임이 닫히는 패널의 닫기 단추로 옮기고, 패널이 숨으면 포커스가 페이지(body)로 떨어졌다. 여는 클릭과 닫는 Esc를 한 번에
    보내 늘 그 프레임 전에 닫는다."""
    page = desktop_context.new_page()
    _open_chapter(page)
    page.evaluate("""() => { document.activeElement?.blur();
        document.getElementById('header-bookmarks').dispatchEvent(new MouseEvent('click', { bubbles: true }));
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); }""")
    page.wait_for_selector("#bookmark-drawer", state="hidden")
    assert page.evaluate("() => document.activeElement.id") == "header-bookmarks"


# ── ⑩ 가운데 칸이 들어가지 않을 때 (PR #564 리뷰 2회차) ──

def _sized(browser, width, font=18):
    ctx = browser.new_context(viewport={"width": width, "height": 700})
    ctx.add_init_script(CLEAR_APP_STORAGE + f"localStorage.setItem('bible-font-size', '{font}');")
    return ctx


def _cells(page):
    """세 칸의 자리와 가운데 칸 안에 그려진 것의 자리. 날짜 이동 줄은 가운데 맞춤이라 칸을 넘치면 양쪽으로 나온다."""
    return page.evaluate("""() => {
        const box = (e) => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right }; };
        const title = document.getElementById('page-title');
        const drawn = [...title.children].filter((c) => c.getBoundingClientRect().width > 0).map(box);
        return { nav: box(document.getElementById('header-nav')), title: box(title),
                 actions: box(document.getElementById('header-actions')),
                 drawnLeft: drawn.length ? Math.min(...drawn.map((d) => d.left)) : null,
                 drawnRight: drawn.length ? Math.max(...drawn.map((d) => d.right)) : null,
                 width: window.innerWidth, scrollWidth: document.documentElement.scrollWidth };
    }""")


@pytest.mark.parametrize("width, font, path, ready", [
    (900, 18, "calendar/2027-12", ".cal-grid"), (900, 20, "calendar/2027-12", ".cal-grid"),
    (1024, 24, "calendar/2027-12", ".cal-grid"), (900, 20, "lectionary/2026-12-24", ".lect-day"),
])
def test_date_row_stays_between_the_tabs_and_the_search_field(browser, width, font, path, ready):
    """⑩ 캘린더와 전례독서의 날짜 이동 줄이 탭과 검색창을 덮지 않고 창의 가운데에 있다. 들어가지 않으면 탭이 아이콘만 남고
    검색창이 좁아지며, 그래도 모자라면 달과 날짜가 짧은 표기(「27년 12월」, 「12월」)가 된다(ADR-062 §4)."""
    ctx = _sized(browser, width, font)
    try:
        page = ctx.new_page()
        page.goto(f"{BASE}/{path}")
        page.wait_for_selector(ready, timeout=20_000)
        page.wait_for_timeout(600)   # 웹 글꼴이 온 뒤 다시 잰다
        c = _cells(page)
        assert c["nav"]["right"] <= c["drawnLeft"] + 0.5 and c["drawnRight"] <= c["actions"]["left"] + 0.5, c
        assert abs((c["drawnLeft"] + c["drawnRight"]) / 2 - width / 2) <= 1, c
        assert c["scrollWidth"] == width, c
    finally:
        ctx.close()


# 날짜 이동 줄에 보이는 달이나 날짜 — 표기 셋(「2027년 12월」, 「27년 12월」, 「12월」, ADR-062 §4) 가운데 보이는 것
SHOWN_DATE = """() => {
  const len = [...document.querySelectorAll('#page-title .fit-len')].find((e) => e.getClientRects().length);
  return len ? len.textContent : null;
}"""


def test_month_name_shortens_only_when_the_tighter_bar_is_not_enough(browser):
    """⑩ 폭 900px의 기본 글자에서는 탭을 아이콘으로 바꾸는 것으로 충분해 달 이름이 그대로다. 글자 24px에서는 짧은 표기가 된다. 날짜 칸은
    전례독서의 가장 긴 날짜의 폭이라(views.js `setDateRowLength`) 「27년 12월 28일」이 들어가지 않는 폭에서는 달도 연도를 뺀 「12월」이다(ADR-062 §4)."""
    for font, shown in ((18, "2027년 12월"), (24, "12월")):
        ctx = _sized(browser, 900, font)
        try:
            page = ctx.new_page()
            page.goto(f"{BASE}/calendar/2027-12")
            page.wait_for_selector(".cal-grid", timeout=20_000)
            page.wait_for_timeout(600)
            assert page.evaluate("() => document.getElementById('app-header').classList.contains('tight')"), font
            assert page.evaluate(SHOWN_DATE) == shown, font
        finally:
            ctx.close()


def test_long_title_without_a_short_form_is_cut_instead_of_covering_the_bar(browser):
    """⑩ 긴 검색어의 제목은 말줄임표로 자른다 — 그전에는 탭과 검색창 위로 넘쳤다."""
    ctx = _sized(browser, 1000)
    try:
        page = ctx.new_page()
        page.goto(f"{BASE}/search?q=" + "%EA%B0%80" * 40)
        page.wait_for_function("() => document.getElementById('page-title').textContent.includes('검색')")
        page.wait_for_timeout(600)
        c = _cells(page)
        assert c["nav"]["right"] <= c["title"]["left"] and c["title"]["right"] <= c["actions"]["left"], c
        assert page.evaluate("() => { const t = document.getElementById('page-title'); return t.scrollWidth > t.clientWidth; }")
        assert page.evaluate("() => getComputedStyle(document.getElementById('page-title')).textOverflow") == "ellipsis"
        assert c["scrollWidth"] == 1000, c
        # 좁아진 검색창 안에서도 돋보기와 검색어 지우기 단추는 잘리지 않는다(ADR-091 §1)
        bar = _box(page, "#search-bar")
        for sel in ("#search-bar > .search-field-icon", "#search-clear"):
            b = _box(page, sel)
            assert bar["left"] <= b["left"] and b["right"] <= bar["right"] + 0.5, (sel, b, bar)
    finally:
        ctx.close()


def test_search_field_widens_over_the_title_without_moving_it(browser):
    """⑩ 좁은 창에서 검색창을 누르면 왼쪽으로 넓어져 「사랑 in:요한」을 칠 자리가 생긴다. 상단 바에서 차지하는 자리는 그대로라
    제목이 밀리지 않는다."""
    ctx = _sized(browser, 800)
    try:
        page = ctx.new_page()
        _open_chapter(page)
        page.wait_for_timeout(400)
        room = """() => { const i = document.getElementById('search-input'); const s = getComputedStyle(i);
            return i.getBoundingClientRect().width - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight); }"""
        before = _cells(page)
        page.locator("#search-input").click()
        page.keyboard.type("사랑 in:요한")
        page.wait_for_timeout(500)   # 넓어지는 전환
        after = _cells(page)
        assert page.evaluate(room) >= 200
        assert after["title"] == before["title"] and after["actions"] == before["actions"], (before, after)
        assert _box(page, "#search-bar")["right"] <= 800
    finally:
        ctx.close()


def test_bookmark_view_actions_stand_beside_the_title_after_widening(browser):
    """⑩ 좁은 창에서 연 북마크 전체 화면을 넓혀도 새 폴더와 더 보기 단추가 제목 글자를 덮지 않는다."""
    ctx = _sized(browser, 600)
    try:
        page = ctx.new_page()
        page.goto(f"{BASE}/bookmarks")
        page.wait_for_selector("#page-title .title-actions", timeout=20_000)
        page.set_viewport_size({"width": 1100, "height": 700})
        page.wait_for_timeout(400)
        text_right = page.evaluate("""() => { const t = document.getElementById('page-title');
            const n = [...t.childNodes].find((c) => c.nodeType === 3 && c.data.trim());
            const r = document.createRange(); r.selectNodeContents(n); return r.getBoundingClientRect().right; }""")
        assert text_right <= _box(page, "#page-title .title-actions")["left"] + 0.5
    finally:
        ctx.close()


def test_today_keeps_the_focus_when_it_moves(desktop_context):
    """⑩ 「오늘」에 포커스가 있을 때 창 폭이 경계를 넘어 그 레이아웃의 줄로 옮겨 가도 포커스가 남는다."""
    page = desktop_context.new_page()
    page.goto(f"{BASE}/calendar/2026-12")
    page.wait_for_selector(".cal-grid", timeout=20_000)
    page.locator("#page-title .lect-today").focus()
    for width, row in ((600, TODAY_IN_SMALL_ROW), (1280, TODAY_IN_LARGE_ROW)):
        page.set_viewport_size({"width": width, "height": 700})
        page.wait_for_selector(row)
        # 월간은 작은 화면에서 목록으로 다시 그려진다(ADR-058 §1). 다 그린 뒤에도 포커스가 남는다
        page.wait_for_selector(".cal-rows", timeout=20_000)
        page.wait_for_timeout(200)
        assert page.evaluate("() => document.activeElement.classList.contains('lect-today')"), width


# ── ⑪ 휴대폰의 긴 장 제목 (사용자 결정 2026-11-19, architecture.md §4.5) ──

def _phone(browser, width, font):
    ctx = browser.new_context(viewport={"width": width, "height": 700}, user_agent=IPHONE_UA,
                              is_mobile=True, has_touch=True)
    ctx.add_init_script(CLEAR_APP_STORAGE + f"localStorage.setItem('bible-font-size', '{font}');")
    return ctx


def _title_fit(page):
    """장 제목 단추(꺾쇠 포함)의 자리, 북마크 단추의 자리, 제목의 클래스."""
    return page.evaluate("""() => {
        const t = document.getElementById('page-title');
        const btn = t.querySelector('.title-picker-btn').getBoundingClientRect();
        const bm = t.querySelector('.title-bookmark-btn').getBoundingClientRect();
        const s = getComputedStyle(t.querySelector('.title-picker-btn'));
        return { btnLeft: btn.left, btnRight: btn.right, btnHeight: btn.height, bmLeft: bm.left,
                 lineHeight: parseFloat(s.lineHeight), classes: [...t.classList] };
    }""")


# 제목이 왼쪽에서 시작하고 들어갈 자리를 왼쪽 단추와 오른쪽 단추 사이로 재면서(ADR-062 §1) 너비 320px에서는 글자 크기 24에서도 줄지 않는다.
# 줄이는 폭은 2026-11-28에 잰 것이다. 글자 크기 24에서 「마카베오하 15장」은 284-260px에서 한 단계, 256-244px에서 두 단계, 240px부터 말줄임표다
@pytest.mark.parametrize("font, width, path, step", [
    (24, 272, "2macc/15", "title-shrink-1"), (22, 250, "2macc/15", "title-shrink-1"), (24, 250, "2macc/15", "title-shrink-2"),
    (24, 252, "cant/4", "title-shrink-2"), (24, 250, "1thess/5", "title-shrink-2"),
])
def test_long_chapter_title_shrinks_to_fit_a_narrow_phone(browser, font, width, path, step):
    """⑪ 너비 320px보다 좁은 화면에서 짧은 명칭으로도 들어가지 않거나 짧은 명칭이 없는 장 제목은 글씨만 줄여, 꺾쇠까지 한 줄로 북마크
    단추 앞에 있다. 처음 연 화면에서도 그렇다(웹 글꼴이 늦게 와도 다시 잰다)."""
    ctx = _phone(browser, width, font)
    try:
        page = ctx.new_page()
        page.goto(f"{BASE}/{path}")
        page.wait_for_selector("article.chapter-text .verse", timeout=20_000)
        page.wait_for_timeout(600)
        f = _title_fit(page)
        assert step in f["classes"], f
        assert f["btnRight"] <= f["bmLeft"] + 0.5, f
        assert f["btnHeight"] <= f["lineHeight"] * 1.5, f   # 한 줄
    finally:
        ctx.close()


def test_chapter_title_keeps_its_size_when_it_fits(browser):
    """⑪ 들어가는 장 제목은 글씨를 줄이지 않는다(너비 390px, 글자 크기 18)."""
    ctx = _phone(browser, 390, 18)
    try:
        page = ctx.new_page()
        page.goto(f"{BASE}/cant/4")
        page.wait_for_selector("article.chapter-text .verse", timeout=20_000)
        page.wait_for_timeout(600)
        f = _title_fit(page)
        assert not any(c.startswith("title-shrink") for c in f["classes"]), f
    finally:
        ctx.close()


@pytest.mark.parametrize("path", ["gen/1", "cant/6"])
def test_chapter_picker_stays_on_a_narrow_phone_screen(browser, path):
    """⑪ 너비 320px에 글자 크기 24에서도 장 고르기 목록(숫자, 송가 이름)이 화면 안에 있다. 15rem이 360px라 양옆이 잘렸다."""
    ctx = _phone(browser, 320, 24)
    try:
        page = ctx.new_page()
        page.goto(f"{BASE}/{path}")
        page.wait_for_selector("article.chapter-text .verse", timeout=20_000)
        page.click(".title-picker-btn")
        page.wait_for_selector(".chapter-popover:not([hidden])")
        box = page.evaluate("() => { const r = document.querySelector('.chapter-popover').getBoundingClientRect(); "
                            "return { left: r.left, right: r.right, width: window.innerWidth }; }")
        assert box["left"] >= 0 and box["right"] <= box["width"], box
    finally:
        ctx.close()


@pytest.mark.parametrize("width, path", [(230, "2macc/15"), (236, "cant/4")])
def test_chapter_title_is_cut_with_an_ellipsis_when_two_steps_are_not_enough(browser, width, path):
    """⑪ 두 단계를 줄여도 들어가지 않으면(글자 크기 24에서 240px보다 좁은 화면) 제목 끝을 말줄임표로 자르고 꺾쇠는 북마크 단추 앞에 남긴다
    (사용자 결정 2026-11-19)."""
    ctx = _phone(browser, width, 24)
    try:
        page = ctx.new_page()
        page.goto(f"{BASE}/{path}")
        page.wait_for_selector("article.chapter-text .verse", timeout=20_000)
        page.wait_for_timeout(600)
        f = _title_fit(page)
        assert "title-shrink-2" in f["classes"] and "title-clip" in f["classes"], f
        assert f["btnRight"] <= f["bmLeft"] + 0.5, f
        assert f["btnHeight"] <= f["lineHeight"] * 1.5, f   # 한 줄
        cut = page.evaluate("""() => { const l = document.querySelector('#page-title .title-picker-label');
            return { cut: l.scrollWidth > l.clientWidth + 1, overflow: getComputedStyle(l).textOverflow,
                     chevron: getComputedStyle(document.querySelector('#page-title .title-picker-btn'), '::after').display }; }""")
        assert cut["cut"] and cut["overflow"] == "ellipsis" and cut["chevron"] != "none", cut
    finally:
        ctx.close()


@pytest.mark.parametrize("path, ready", [("lectionary/2026-12-24", ".lect-day"), ("calendar/2027-12", ".cal-rows")])
def test_date_row_title_is_not_fitted_like_a_chapter_title(browser, path, ready):
    """⑪ 캘린더와 전례독서의 날짜는 장 제목의 재기(코드 리뷰 2026-11-19)를 받지 않고 제 규칙을 따른다(ADR-062 §4). 먼저 짧은 표기로
    바꾸고, 가장 짧은 표기도 들어가지 않을 때만 글씨를 줄인다. 말줄임표로 자르지 않고, 보이는 날짜는 한 줄로 글자 칸 안에 있다."""
    ctx = _phone(browser, 320, 24)
    try:
        page = ctx.new_page()
        page.goto(f"{BASE}/{path}")
        page.wait_for_selector(ready, timeout=20_000)
        page.wait_for_timeout(600)
        state = page.evaluate("""() => { const t = document.getElementById('page-title');
            const len = [...t.querySelectorAll('.fit-len')].find((e) => e.getClientRects().length);
            const cell = t.querySelector('.lect-date').getBoundingClientRect();
            return { classes: [...t.classList], len: len.parentElement.dataset.len, rects: len.getClientRects().length,
                     right: len.getBoundingClientRect().right, cell: cell.right }; }""")
        assert "title-clip" not in state["classes"], state
        if any(c.startswith("title-shrink") for c in state["classes"]):
            assert state["len"] == "2", state   # 가장 짧은 표기도 들어가지 않을 때만 글씨를 줄인다
        assert state["rects"] == 1 and state["right"] <= state["cell"] + 0.5, state
    finally:
        ctx.close()
