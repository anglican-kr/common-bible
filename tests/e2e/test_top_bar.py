"""E2E: 큰 화면의 상단 바와 제목 줄 (ADR-097 §1, §2, ADR-043 §3, §8. 탭은 홈, 성서, 캘린더 — ADR-090 §1, ADR-096).

유닛이 못 보는 배치와 배선을 본다.

  ① 상단 바 — 탭은 왼쪽 끝, 검색 창은 창의 가운데, 프로필 단추는 오른쪽 끝. 그 아래 창 전체 폭의 제목 줄(ADR-097 §1, §2)
  ② 스크롤해도 탭, 검색창, 설정이 그대로 보이고 상단 바의 높이가 같다
  ③ 지금 있는 목적지의 탭에 aria-current — 홈과 설정은 「홈」, 캘린더와 전례독서는 「캘린더」, 성서 화면은 「성서」, 검색 화면은 없음(ADR-090 §2, ADR-097 §1)
  ④ 「성서」 탭 — 캘린더에서 누르면 읽던 화면, 성서 화면에서 누르면 성서 목록(제목 줄의 집 단추는 없다, ADR-090 §3)
  ⑤ 「오늘」은 두 레이아웃 모두 › 오른쪽이다. 데스크톱은 ‹ 글자 › 오늘, 모바일은 오른쪽 칸의 ‹ › 오늘 다음이 월간 달력 단추다(ADR-062 §2) — 화면의
     차례와 포커스의 차례가 같다
  ⑥ 좁은 큰 화면 — 탭은 아이콘만(이름은 남는다), 긴 장 제목도 제목 줄에 그대로 들어가고 가로 넘침 없음
  ⑦ 모바일 — 탭과 검색창, 설정 단추는 숨고 탭 바가 맡는다
  ⑧ 제목 줄의 북마크 목록 단추 — 성서 화면에서 패널을 열고, 장 밖에서는 더 보기 메뉴의 「절 선택」이 꺼져 있다(ADR-096 §5)
  ⑨ 창 폭이 바뀔 때 — 넓히면 전체 제목으로 돌아오고, 「오늘」은 그 레이아웃의 줄로 옮겨 간다. 제목 줄의 단추는 글자를 덮지 않는다
  ⑩ 제목 줄의 가운데 — 날짜 이동 줄은 양 끝의 단추를 덮지 않고, 긴 제목은 말줄임표로. 검색 창은 눌러도 넓어지지 않는다(ADR-097 §1)

실데이터(data/ 서브모듈)가 필요하다 — 로컬 전용(CLAUDE.md 「테스트」).
"""
import pytest

from .conftest import CLEAR_APP_STORAGE, IPHONE_UA


# 고정한 날짜를 「오늘이 아닌 날」로 여는 시험이 있어 브라우저의 오늘을 고정한다(conftest.py `frozen_today`, 이슈 #1063)
pytestmark = pytest.mark.usefixtures("frozen_today")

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


def test_top_bar_has_tabs_search_and_profile_with_the_title_row_below(desktop_context):
    """① 탭은 왼쪽 끝, 검색 창은 창의 가운데, 프로필 단추는 오른쪽 끝이고 셋이 같은 줄이다. 제목은 그 아래 창 전체 폭의 제목 줄 가운데다."""
    page = desktop_context.new_page()
    _open_chapter(page)
    width = page.evaluate("() => window.innerWidth")
    nav, search, end, title = (_box(page, s) for s in ("#header-nav", "#search-bar", "#header-end", "#page-title"))
    assert not page.locator("#tab-dock").is_visible()
    assert nav["left"] <= 32 and end["right"] >= width - 32
    assert abs((search["left"] + search["right"]) / 2 - width / 2) <= 1
    assert nav["right"] <= search["left"] and search["right"] <= end["left"]
    # 같은 줄 — 세 칸의 세로 범위가 겹친다
    assert max(nav["top"], search["top"], end["top"]) < min(nav["bottom"], search["bottom"], end["bottom"])
    assert title["top"] >= search["bottom"] and title["left"] <= 0.5 and title["right"] >= width - 0.5
    picker = _box(page, "#page-title .title-picker-btn")
    assert abs((picker["left"] + picker["right"]) / 2 - width / 2) <= 1
    assert [t.strip() for t in page.locator("#header-nav .header-nav-link").all_inner_texts()] == ["홈", "성서", "캘린더"]
    assert page.locator("#header-bookmarks").count() == 0   # 북마크는 제목 줄의 목록 단추로 연다(ADR-096)


def test_top_bar_stays_while_the_page_scrolls(desktop_context):
    """② 장을 읽는 중에도 탭, 검색창, 설정이 보인다 — 그전에는 60px 을 내리면 윗줄이 접혔다."""
    page = desktop_context.new_page()
    _open_chapter(page)
    height = _box(page, "#app-header")["bottom"]
    page.mouse.wheel(0, 900)
    page.wait_for_function("() => window.scrollY > 600")
    page.wait_for_timeout(400)   # 예전의 접힘 전환(0.25초)이 끝났을 시간
    for selector in ("#header-home", "#header-bible", "#header-calendar", "#search-input", "#settings-anchor button"):
        box = _box(page, selector)
        assert box["width"] > 0 and 0 <= box["top"] < height, selector
    assert _box(page, "#app-header")["bottom"] == height


@pytest.mark.parametrize("path, ready, current", [
    ("", "#app > .home", ["home"]),
    ("settings", ".settings-popover", ["home"]),
    ("old_testament", ".book-list", ["bible"]),
    ("gen", ".chapter-list, .chapter-grid, #app a[href='/gen/1']", ["bible"]),
    ("gen/1", ".chapter-text .verse", ["bible"]),
    ("search?q=%EC%82%AC%EB%9E%91", ".search-pick-btn", []),
    ("calendar", ".cal-grid", ["calendar"]),
    ("lectionary", ".lect-day", ["calendar"]),
])
def test_current_destination_is_marked(desktop_context, path, ready, current):
    """③ 홈과 설정은 「홈」, 캘린더와 전례독서는 「캘린더」, 성서 화면은 「성서」 — 표시는 하나다(ADR-090 §2). 검색 화면에는 없다(ADR-097 §1)."""
    page = desktop_context.new_page()
    page.goto(f"{BASE}/{path}")
    page.wait_for_selector(ready, timeout=20_000)
    page.wait_for_function("(n) => document.querySelectorAll('#header-nav [aria-current]').length === n", arg=len(current))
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
    # 큰 화면의 성서 목록은 모든 구분을 보이는 `/bible`이고(ADR-090 §2), 포커스가 그 책에 간다. 책 링크의 주소는 읽기 기록이 정한다(ADR-069 §4, 포커스는 #729)
    page.wait_for_function("() => document.activeElement?.dataset.bookId === 'john'")
    assert page.evaluate("() => location.pathname") == "/bible"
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


@pytest.mark.parametrize("width, compact", [(700, True), (900, True), (1060, False)])
def test_narrow_large_window_keeps_icons_and_the_full_title(browser, width, compact):
    """⑥ 폭 700px, 900px, 1060px, 글자 24px — 탭은 아이콘만 남되 이름은 그대로이고, 가로로 넘치지 않는다. 긴 장 제목은 ‹ ›와 함께 제목 줄에
    들어간다. 가운데의 장 제목은 양옆에 앞뒤 단추(ADR-099 §1)와 오른쪽 끝의 세 단추(글자, 공유, 북마크 목록, ADR-101 §6, ADR-116 §5)의
    폭을 비워 두므로, 긴 장 제목이 1000px까지는 짧은 형식이고 1020px부터 짧은 형식 없이 들어간다(2026-12-29에 잼). 700px에서는 짧은 형식도 세 단추
    옆에 들어가지 않아 공유 단추를 숨긴다."""
    ctx = _sized(browser, width, 24)
    try:
        page = ctx.new_page()
        _open_chapter(page, "1thess/5")
        page.wait_for_timeout(600)
        assert page.evaluate("() => document.documentElement.scrollWidth") == width
        nav, search, end = _box(page, "#header-nav"), _box(page, "#search-bar"), _box(page, "#header-end")
        assert nav["right"] <= search["left"] and search["right"] <= end["left"]
        assert page.evaluate("() => document.getElementById('page-title').classList.contains('compact')") == compact
        assert page.locator("#page-title .title-share-btn").is_visible() == (width > 700)
        picker, type_btn = _box(page, "#page-title .title-picker-btn"), _box(page, "#page-title .title-type-btn")
        nxt = _box(page, '#page-title .title-step[data-dir="next"]')
        assert picker["right"] <= nxt["right"] <= type_btn["left"] and abs((picker["left"] + picker["right"]) / 2 - width / 2) <= 1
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
    assert page.evaluate("() => [...document.querySelectorAll('.header-nav-link')].map((a) => a.getAttribute('title'))") == [None] * 3


def test_top_bar_controls_are_hidden_on_mobile(mobile_context):
    """⑦ 모바일 — 탭, 검색창, 설정 단추는 숨고 탭 바가 목적지를 맡는다. 헤더에는 제목만 남는다."""
    page = mobile_context.new_page()
    _open_chapter(page)
    assert not page.locator("#header-nav").is_visible()
    assert not page.locator("#header-actions").is_visible()
    assert page.locator("#tab-bar [data-tab='bible']").is_visible()
    assert page.locator("#page-title").is_visible()


# ── ⑧ 제목 줄의 북마크 목록 단추 (ADR-096 §5) ──

def _select_verses_disabled(page):
    """목록의 더 보기 메뉴를 열어 「절 선택」이 꺼져 있는지 읽고 메뉴를 닫는다. 메뉴를 열 때마다 켜고 끈다."""
    more = page.locator("#bookmark-drawer-actions .title-actions .title-action-btn[aria-haspopup='menu']")
    more.click()
    item = page.locator("#bookmark-drawer-actions .title-action-menu .title-action-menu-item", has_text="절 선택")
    item.wait_for(state="visible")
    disabled = item.is_disabled()
    page.keyboard.press("Escape")   # 메뉴만 닫는다. 펼친 메뉴가 더 보기 단추를 덮는다
    page.wait_for_selector("#bookmark-drawer-actions .title-action-menu", state="hidden")
    return disabled


@pytest.mark.parametrize("path, ready, chapter", [
    ("old_testament", ".book-list", False), ("gen", "#app a[href='/gen/1']", False), ("sir/prologue", "#app", False),
    ("john/3", ".chapter-text .verse", True),
])
def test_bookmark_list_button_opens_the_panel(desktop_context, path, ready, chapter):
    """⑧ 성서 화면마다 제목 줄 끝의 목록 단추가 패널을 연다. 장 본문에서 열었을 때만 「절 선택」이 켜진다. 닫으면 포커스가 단추로 돌아오고
    화면은 그대로다."""
    page = desktop_context.new_page()
    page.goto(f"{BASE}/{path}")
    page.wait_for_selector(ready, timeout=20_000)
    # 성서 목록에는 제목 줄이 없어 단추가 상단 바의 프로필 단추 왼쪽에 있다(ADR-097 §2)
    btn = page.locator("#header-list-slot .title-bookmark-btn" if path == "old_testament" else "#page-title .title-bookmark-btn")
    btn.wait_for(timeout=20_000)
    assert btn.get_attribute("aria-expanded") == "false"
    btn.click()
    page.wait_for_selector("#bookmark-drawer", state="visible")
    assert btn.get_attribute("aria-expanded") == "true"
    assert _select_verses_disabled(page) is not chapter
    page.keyboard.press("Escape")
    page.wait_for_selector("#bookmark-drawer", state="hidden")
    assert btn.get_attribute("aria-expanded") == "false"
    assert page.evaluate("() => document.activeElement.classList.contains('title-bookmark-btn')")   # 포커스는 연 단추로 돌아온다
    assert page.evaluate("() => location.pathname") == "/" + path   # 화면을 옮기지 않는다


# ── ⑨ 창 폭이 바뀔 때, 제목 줄의 단추 (PR #564 리뷰) ──

def test_widening_the_window_brings_the_tab_labels_back(browser):
    """⑨ 큰 글자에서 탭이 그 칸에 들어가지 않아 아이콘만 남은 뒤 창을 넓히면 글자가 돌아오고, 다시 좁히면 아이콘만 남는다. 창의 폭이 바뀔 때마다
    다시 잰다(views.js `fitTopBar`)."""
    ctx = _sized(browser, 900, 24)
    tight = "() => document.getElementById('app-header').classList.contains('tight')"
    try:
        page = ctx.new_page()
        _open_chapter(page, "1thess/5")
        page.wait_for_function(tight)
        page.set_viewport_size({"width": 1700, "height": 700})
        page.wait_for_function(f"() => !({tight})()")
        page.set_viewport_size({"width": 900, "height": 700})
        page.wait_for_function(tight)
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
    """⑨ 북마크 모아 읽기와 장의 북마크 목록 단추는 제목 글자 옆에 선다 — 가운데 칸의 폭이 글자 폭이라 절대 위치로 두면 글자를 덮는다."""
    page = desktop_context.new_page()
    text_box = """() => {
        const title = document.getElementById('page-title');
        const node = [...title.querySelectorAll('.title-text-full'), ...title.childNodes]
            .find((n) => n.nodeType === 3 ? n.data.trim() : n.classList.contains('title-text-full') && n.getBoundingClientRect().width > 0);
        const range = document.createRange(); range.selectNodeContents(node);
        const r = range.getBoundingClientRect(); return { left: r.left, right: r.right };
    }"""
    page.goto(f"{BASE}/read/none")
    page.wait_for_selector("#page-title .title-bookmark-btn", timeout=20_000)
    assert page.evaluate(text_box)["right"] <= _box(page, "#page-title .title-bookmark-btn")["left"] + 0.5
    _open_chapter(page, "john/3")
    assert page.evaluate(text_box)["right"] <= _box(page, "#page-title .title-bookmark-btn")["left"] + 0.5


FOCUSED_ON_LIST_BUTTON = "() => document.activeElement === document.querySelector('#page-title .title-bookmark-btn')"


def test_bookmark_list_button_takes_focus_back_even_when_the_click_gave_it_none(desktop_context):
    """⑨ 마우스로 누른 단추에 포커스를 주지 않는 브라우저(macOS Safari)에서도 패널을 닫으면 포커스가 목록 단추로 돌아온다."""
    page = desktop_context.new_page()
    _open_chapter(page)
    page.evaluate("() => { document.activeElement?.blur(); document.querySelector('#page-title .title-bookmark-btn').dispatchEvent(new MouseEvent('click', { bubbles: true })); }")
    page.wait_for_selector("#bookmark-drawer", state="visible")
    page.keyboard.press("Escape")
    page.wait_for_selector("#bookmark-drawer", state="hidden")
    assert page.evaluate(FOCUSED_ON_LIST_BUTTON)


def test_closing_the_bookmark_panel_before_the_next_frame_keeps_focus_on_the_button(desktop_context):
    """⑨ 패널을 연 다음 프레임에 하는 첫 포커스 옮기기는 그 전에 닫으면 하지 않는다(known-issues §129, overlay.js `open`). 그전에는 닫기가 단추로
    돌려준 포커스를 그 프레임이 닫히는 패널의 닫기 단추로 옮기고, 패널이 숨으면 포커스가 페이지(body)로 떨어졌다. 여는 클릭과 닫는 Esc를 한 번에
    보내 늘 그 프레임 전에 닫는다."""
    page = desktop_context.new_page()
    _open_chapter(page)
    page.evaluate("""() => { document.activeElement?.blur();
        document.querySelector('#page-title .title-bookmark-btn').dispatchEvent(new MouseEvent('click', { bubbles: true }));
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); }""")
    page.wait_for_selector("#bookmark-drawer", state="hidden")
    assert page.evaluate(FOCUSED_ON_LIST_BUTTON)


# ── ⑩ 가운데 칸이 들어가지 않을 때 (PR #564 리뷰 2회차) ──

def _sized(browser, width, font=18):
    ctx = browser.new_context(viewport={"width": width, "height": 700})
    ctx.add_init_script(CLEAR_APP_STORAGE + f"localStorage.setItem('bible-font-size', '{font}');")
    return ctx


def _cells(page):
    """제목 줄과 그 가운데에 그려진 것(양 끝의 단추는 빼고), 오른쪽 끝의 자리. 날짜 이동 줄은 가운데 맞춤이라 칸을 넘치면 양쪽으로 나온다."""
    return page.evaluate("""() => {
        const box = (e) => { const r = e.getBoundingClientRect(); return { left: r.left, right: r.right }; };
        const title = document.getElementById('page-title');
        const ends = '.title-back-btn, .title-start, .title-bookmark-btn, .title-actions, .lect-bar-end, .bm-select-allbtn, .title-end';
        const drawn = [...title.children].filter((c) => !c.matches(ends) && c.getBoundingClientRect().width > 0).map(box);
        const end = title.querySelector(':scope > :is(' + ends + ')');
        return { title: box(title), end: end ? box(end) : null,
                 drawnLeft: drawn.length ? Math.min(...drawn.map((d) => d.left)) : null,
                 drawnRight: drawn.length ? Math.max(...drawn.map((d) => d.right)) : null,
                 width: window.innerWidth, scrollWidth: document.documentElement.scrollWidth };
    }""")


@pytest.mark.parametrize("width, font, path, ready", [
    (700, 18, "calendar/2027-12", ".cal-grid"), (700, 24, "calendar/2027-12", ".cal-grid"),
    (1024, 24, "calendar/2027-12", ".cal-grid"), (700, 24, "lectionary/2026-12-24", ".lect-day"),
])
def test_date_row_stays_between_the_title_row_ends(browser, width, font, path, ready):
    """⑩ 캘린더와 전례독서의 날짜 이동 줄은 제목 줄의 가운데에 서고, 오른쪽 끝의 「오늘」과 보기 단추를 덮지 않는다(ADR-097 §2, ADR-093 §7)."""
    ctx = _sized(browser, width, font)
    try:
        page = ctx.new_page()
        page.goto(f"{BASE}/{path}")
        page.wait_for_selector(ready, timeout=20_000)
        page.wait_for_timeout(600)   # 웹 글꼴이 온 뒤 다시 잰다
        c = _cells(page)
        assert c["drawnRight"] <= c["end"]["left"] + 0.5 and c["drawnLeft"] >= 0, c
        assert abs((c["drawnLeft"] + c["drawnRight"]) / 2 - width / 2) <= 1, c
        assert c["scrollWidth"] == width, c
    finally:
        ctx.close()


# 날짜 이동 줄에 보이는 달이나 날짜 — 표기(「2027년 12월」, 「27년 12월」, 「12월」, 날짜는 「28일」까지, ADR-062 §4) 가운데 보이는 것
SHOWN_DATE = """() => {
  const len = [...document.querySelectorAll('#page-title .fit-len')].find((e) => e.getClientRects().length);
  return len ? len.textContent : null;
}"""


def test_month_name_keeps_its_full_form_in_the_title_row(browser):
    """⑩ 날짜는 상단 바가 아니라 제목 줄에 있어, 탭이 아이콘만 남는 큰 글자에서도 달 이름은 그대로다(ADR-097 §2. 그전에는 폭 900px, 글자 24px에서
    「12월」로 줄었다, ADR-062 §4)."""
    for width, font in ((900, 24), (700, 24)):
        ctx = _sized(browser, width, font)
        try:
            page = ctx.new_page()
            page.goto(f"{BASE}/calendar/2027-12")
            page.wait_for_selector(".cal-grid", timeout=20_000)
            page.wait_for_timeout(600)
            assert page.evaluate(SHOWN_DATE) == "2027년 12월", (width, font)
        finally:
            ctx.close()


def test_long_title_without_a_short_form_is_cut_instead_of_covering_the_bar(browser):
    """⑩ 긴 검색어의 제목은 제목 줄에서 말줄임표로 자른다 — 창 밖으로 넘치지 않는다."""
    ctx = _sized(browser, 1000)
    try:
        page = ctx.new_page()
        page.goto(f"{BASE}/search?q=" + "%EA%B0%80" * 70)   # 제목 줄은 창 전체 폭이라 40자는 들어간다
        page.wait_for_function("() => document.getElementById('page-title').textContent.includes('검색')")
        page.wait_for_timeout(600)
        c = _cells(page)
        assert c["title"]["left"] >= 0 and c["title"]["right"] <= 1000, c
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


def test_search_field_keeps_its_place_and_width_on_focus(browser):
    """⑩ 검색 창은 상단 바의 가운데이고 눌러도 넓어지지 않는다. 넓어지며 덮던 제목은 제목 줄로 옮겨 갔다(ADR-097 §1). 폭 800px에서도 「사랑 요한」을
    칠 자리가 있다."""
    ctx = _sized(browser, 800)
    try:
        page = ctx.new_page()
        _open_chapter(page)
        page.wait_for_timeout(400)
        room = """() => { const i = document.getElementById('search-input'); const s = getComputedStyle(i);
            return i.getBoundingClientRect().width - parseFloat(s.paddingLeft) - parseFloat(s.paddingRight); }"""
        before = _box(page, "#search-bar")
        page.locator("#search-input").click()
        page.keyboard.type("사랑 요한")
        page.wait_for_timeout(500)
        assert _box(page, "#search-bar") == before
        assert abs((before["left"] + before["right"]) / 2 - 400) <= 1
        assert page.evaluate(room) >= 150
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
    """장 제목 단추(꺾쇠 포함)의 자리, 그 오른쪽 첫 단추(글자 단추)의 자리, 제목의 클래스."""
    return page.evaluate("""() => {
        const t = document.getElementById('page-title');
        const btn = t.querySelector('.title-picker-btn').getBoundingClientRect();
        // 장 이름과 ‹ › 오른쪽의 첫 단추: 글자 단추(ADR-101 §6), 없으면 북마크 목록 단추
        const bm = (t.querySelector('.title-type-btn') ?? t.querySelector('.title-bookmark-btn')).getBoundingClientRect();
        const next = t.querySelector('.title-step[data-dir="next"]').getBoundingClientRect();
        const s = getComputedStyle(t.querySelector('.title-picker-btn'));
        return { btnLeft: btn.left, btnRight: btn.right, btnHeight: btn.height, bmLeft: bm.left, stepsRight: next.right,
                 lineHeight: parseFloat(s.lineHeight), classes: [...t.classList] };
    }""")


# 제목이 왼쪽에서 시작하고 들어갈 자리를 왼쪽 단추와 오른쪽 단추 사이로 잰다(ADR-062 §1). 장 이름 바로 오른쪽의 ‹ ›(ADR-099 §1)가 그 자리를
# 함께 쓰고, 오른쪽에는 글자 단추와 북마크 단추가 있다(ADR-101 §6). 줄이는 폭은 2026-12-24에 이 시험의 기기 글꼴로 4px 간격으로 잰 것이다.
# 「마카베오하 15장」은 글자 크기 24에서 404px부터 한 단계, 400-388px에서 두 단계, 384px부터 말줄임표다(꺾쇠와 ‹ ›는 남는다). 22에서는
# 404-380px, 376-368px, 364px부터이고, 20에서는 376-356px, 352-344px, 340px부터다. 고른 폭은 CI의 조금 좁은 글꼴(Noto Sans CJK KR)이
# 경계를 10px 안쪽으로 낮춰도 같은 단계에 있다. 글자 단추가 없던 #1057에서는 글자 크기 24의 말줄임표가 320px부터였다
@pytest.mark.parametrize("font, width, path, step", [
    (24, 412, "2macc/15", "title-shrink-1"), (22, 384, "2macc/15", "title-shrink-1"), (24, 390, "2macc/15", "title-shrink-2"),
    (24, 360, "2macc/15", "title-clip"), (24, 340, "cant/4", "title-shrink-2"), (24, 340, "1thess/5", "title-shrink-2"),
])
def test_long_chapter_title_shrinks_to_fit_a_narrow_phone(browser, font, width, path, step):
    """⑪ 좁은 화면에서 짧은 명칭으로도 들어가지 않거나 짧은 명칭이 없는 장 제목은 글씨만 줄여, 꺾쇠까지 한 줄로 북마크
    단추 앞에 있다. 처음 연 화면에서도 그렇다(웹 글꼴이 늦게 와도 다시 잰다)."""
    ctx = _phone(browser, width, font)
    try:
        page = ctx.new_page()
        page.goto(f"{BASE}/{path}")
        page.wait_for_selector("article.chapter-text .verse", timeout=20_000)
        page.wait_for_timeout(600)
        f = _title_fit(page)
        assert step in f["classes"], f
        assert f["btnRight"] <= f["stepsRight"] <= f["bmLeft"] + 0.5, f
        assert f["btnHeight"] <= f["lineHeight"] * 1.5, f   # 한 줄
    finally:
        ctx.close()


def test_chapter_title_keeps_its_size_when_it_fits(browser):
    """⑪ 들어가는 장 제목은 글씨를 줄이지 않는다(너비 390px, 글자 크기 18)."""
    ctx = _phone(browser, 390, 18)
    try:
        page = ctx.new_page()
        page.goto(f"{BASE}/cant/1")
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


# ── 고른 탭 뒤의 둥근 직사각형과 그 움직임(이슈 #1206, 사용자 결정 2026-12-25) ─────────────────────────────
# 직사각형(.header-nav-indicator)의 보이는 상자는 세 조각(.hni-l, .hni-m, .hni-r)을 합친 상자다(바깥 요소는 폭이 0이다)
_RECT = """() => { const nav = document.querySelector('#header-nav').getBoundingClientRect();
  const parts = [...document.querySelectorAll('.header-nav-indicator .hni-l, .header-nav-indicator .hni-m, .header-nav-indicator .hni-r')].map((e) => e.getBoundingClientRect());
  const cur = document.querySelector('.header-nav-link[aria-current="page"]');
  const c = cur && cur.getBoundingClientRect(); const l = parts[0];
  const ind = document.querySelector('.header-nav-indicator');
  return { rect: [Math.min(...parts.map((r) => r.left)) - nav.left, Math.max(...parts.map((r) => r.right)) - nav.left, l.top, l.bottom],
           tab: c ? [c.left - nav.left, c.right - nav.left, c.top, c.bottom] : null, cap: [l.width, l.height],
           op: +getComputedStyle(ind).opacity, moving: ind.getAnimations().filter((a) => !(a instanceof CSSTransition)).length }; }"""

# 스크롤 위치로 움직이는 것(홈의 읽던 위치의 페이드)은 시간으로 옮길 수 없어 뺀다
_PAUSE_HEADER = """(t) => { for (const a of document.getAnimations()) if (a.timeline === document.timeline && !(a instanceof CSSTransition)) { a.pause(); a.currentTime = t; } }"""


def _liquid(page):
    return page.evaluate("""() => { const cs = getComputedStyle(document.documentElement);
        return ['--tab-liquid-travel', '--tab-liquid-wobble'].map((n) => parseFloat(cs.getPropertyValue(n))); }""")


def _settled(page):
    page.wait_for_function("() => document.getAnimations().every((a) => a instanceof CSSTransition)", timeout=5_000)


@pytest.mark.parametrize("width", [1280, 1180])
def test_header_rect_moves_to_the_new_tab_and_takes_its_width(browser, width):
    """큰 화면 상단 바의 고른 탭 뒤는 둥근 직사각형(--radius-lg) 하나이고, 탭을 옮기면 탭 바의 원과 같은 하나의 시간선으로 옮겨 가 새 탭에
    그 탭과 같은 폭으로 선다. 이동 단계에는 새 탭의 아이콘이 그대로이고, 출렁이는 동안 모서리 조각은 일그러지지 않는다(가로세로 비가 그대로).
    PC 폭과 아이패드 가로 폭에서 같다(이슈 #1206)."""
    ctx = browser.new_context(viewport={"width": width, "height": 820})
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/")
        page.wait_for_selector("#header-home[aria-current='page']", timeout=20_000)
        page.wait_for_timeout(500)
        st = page.evaluate(_RECT)
        assert all(abs(a - b) <= 0.6 for a, b in zip(st["rect"], st["tab"])), st
        radius = page.evaluate("""() => [getComputedStyle(document.querySelector('.header-nav-indicator .hni-l')).borderTopLeftRadius,
            getComputedStyle(document.querySelector('#header-bible')).borderTopLeftRadius,
            getComputedStyle(document.documentElement).getPropertyValue('--radius-lg').trim()]""")
        assert radius[0] == radius[1] == radius[2], radius
        travel, wobble = _liquid(page)
        page.click("#header-calendar")
        page.wait_for_function("() => document.querySelector('.header-nav-indicator').getAnimations().some((a) => !(a instanceof CSSTransition))")
        page.evaluate("() => Promise.all(document.getAnimations().filter((a) => !(a instanceof CSSTransition)).map((a) => a.ready))")
        timing = page.evaluate("""() => ['.header-nav-indicator', '.hni-m', '.hni-r', '#header-calendar svg', '#header-calendar .icon-fill'].map((sel) => {
            const a = document.querySelector(sel).getAnimations().find((x) => !(x instanceof CSSTransition));
            return a ? [a.startTime, a.effect.getComputedTiming().endTime] : null; })""")
        assert all(t is not None for t in timing), timing
        assert len({round(t[0], 3) for t in timing}) == 1 and all(abs(t[1] - (travel + wobble)) < 1 for t in timing), timing
        icon = """() => new DOMMatrixReadOnly(getComputedStyle(document.querySelector('#header-calendar svg')).transform).a"""
        label = """() => getComputedStyle(document.querySelector('#header-calendar .header-nav-label')).transform"""
        for t in range(0, int(travel), 20):
            page.evaluate(_PAUSE_HEADER, t)
            assert abs(page.evaluate(icon) - 1) < 1e-3, t
        caps = []
        for t in range(int(travel), int(travel + wobble), 20):
            page.evaluate(_PAUSE_HEADER, t)
            caps.append(page.evaluate(_RECT)["cap"])
            assert page.evaluate(label) == "none", "이름의 글자는 움직이지 않는다"
        ratios = [w / h for w, h in caps]
        assert max(ratios) - min(ratios) < 0.01, ratios
        page.evaluate(_PAUSE_HEADER, travel + 0.35 * wobble / 3)
        assert page.evaluate(icon) > 1.1, "닿은 뒤 아이콘이 튀어 오른다"
        page.evaluate("() => document.getAnimations().forEach((a) => a.finish())")
        st = page.evaluate(_RECT)
        assert st["moving"] == 0 and all(abs(a - b) <= 0.6 for a, b in zip(st["rect"], st["tab"])), st
        # 빠르게 이어 누르면 마지막 탭에 선다
        page.click("#header-bible")
        page.wait_for_timeout(100)
        page.click("#header-home")
        page.wait_for_selector("#header-home[aria-current='page']", timeout=10_000)
        _settled(page)
        st = page.evaluate(_RECT)
        assert all(abs(a - b) <= 0.6 for a, b in zip(st["rect"], st["tab"])), st
    finally:
        ctx.close()


def test_header_rect_leaves_for_search_and_comes_back_and_keyboard_moves_it(desktop_context):
    """검색 화면(고른 탭이 없다)으로 가면 직사각형이 줄어들며 사라지고, 탭으로 돌아오면 그 탭에 작게 나타나 부풀며 선다. 키보드로 탭을 골라도
    같은 움직임이다. 탭은 직사각형 위에 있어 포커스 표시가 가리지 않는다(이슈 #1206)."""
    page = desktop_context.new_page()
    page.goto(f"{BASE}/gen/1")
    page.wait_for_selector("#header-bible[aria-current='page']", timeout=20_000)
    page.wait_for_timeout(500)
    page.evaluate("() => window.navigate('/search?q=%EC%82%AC%EB%9E%91')")
    page.wait_for_function("() => !document.querySelector('#header-nav [aria-current]')", timeout=10_000)
    page.wait_for_function("() => document.querySelector('.header-nav-indicator').getAnimations().some((a) => !(a instanceof CSSTransition))")
    travel, wobble = _liquid(page)
    page.evaluate(_PAUSE_HEADER, travel - 1)
    st = page.evaluate(_RECT)
    assert st["op"] < 0.05, st
    page.evaluate("() => document.getAnimations().forEach((a) => a.finish())")
    assert page.evaluate(_RECT)["op"] < 0.01
    page.click("#header-home")
    page.wait_for_selector("#header-home[aria-current='page']", timeout=10_000)
    page.wait_for_function("() => document.querySelector('.header-nav-indicator').getAnimations().some((a) => !(a instanceof CSSTransition))")
    page.evaluate(_PAUSE_HEADER, 0)
    start = page.evaluate(_RECT)
    assert start["op"] < 0.05 and (start["rect"][1] - start["rect"][0]) < (start["tab"][1] - start["tab"][0]) * 0.6, start
    page.evaluate("() => document.getAnimations().forEach((a) => a.finish())")
    st = page.evaluate(_RECT)
    assert st["op"] > 0.99 and all(abs(a - b) <= 0.6 for a, b in zip(st["rect"], st["tab"])), st
    # 키보드: 캘린더 탭에 포커스를 두고 Enter
    page.focus("#header-calendar")
    page.keyboard.press("Enter")
    page.wait_for_selector("#header-calendar[aria-current='page']", timeout=10_000)
    page.wait_for_function("() => document.querySelector('.header-nav-indicator').getAnimations().some((a) => !(a instanceof CSSTransition))")
    stack = page.evaluate("""() => [getComputedStyle(document.querySelector('#header-calendar')).zIndex, getComputedStyle(document.querySelector('.header-nav-indicator')).zIndex]""")
    assert int(stack[0]) > int(stack[1]), stack
    _settled(page)
    st = page.evaluate(_RECT)
    assert all(abs(a - b) <= 0.6 for a, b in zip(st["rect"], st["tab"])), st


def test_header_rect_does_not_move_when_motion_is_reduced(browser):
    """움직임 줄이기에서는 직사각형과 아이콘이 움직이지 않고 바로 새 탭에 선다. 검색 화면을 오가도 같다(이슈 #1206)."""
    ctx = browser.new_context(reduced_motion="reduce")
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script("""window.__moves = 0; const orig = Element.prototype.animate;
      Element.prototype.animate = function (...a) { if (this.closest('#header-nav')) window.__moves++; return orig.apply(this, a); };""")
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/")
        page.wait_for_selector("#header-home[aria-current='page']", timeout=20_000)
        page.click("#header-calendar")
        page.wait_for_selector("#header-calendar[aria-current='page']", timeout=10_000)
        page.evaluate("() => window.navigate('/search?q=%EC%82%AC%EB%9E%91')")
        page.wait_for_function("() => !document.querySelector('#header-nav [aria-current]')", timeout=10_000)
        page.click("#header-bible")
        page.wait_for_selector("#header-bible[aria-current='page']", timeout=10_000)
        page.wait_for_timeout(150)
        assert page.evaluate("() => window.__moves") == 0
        st = page.evaluate(_RECT)
        assert all(abs(a - b) <= 0.6 for a, b in zip(st["rect"], st["tab"])), st
    finally:
        ctx.close()


# 상단 바의 탭 `nav`의 아이콘에 돌고 있는 움직임의 키프레임과 길이, 그 아이콘의 Regular와 Fill에 돌고 있는 Web Animations의 수
_HEADER_GLYPH = """(nav) => { const own = (e) => e.getAnimations().filter((a) => !(a instanceof CSSTransition) && !(a instanceof CSSAnimation));
  const g = document.querySelector(`.header-nav-link[data-nav="${nav}"] svg`); const [a] = own(g);
  if (!a) return null;
  return { kf: a.effect.getKeyframes().map((f) => [f.transform, f.computedOffset, f.easing]),
    duration: a.effect.getTiming().duration, fills: [...g.querySelectorAll('.icon-fill, .icon-regular')].reduce((n, e) => n + own(e).length, 0) }; }"""


def test_header_rect_wobbles_in_place_when_the_chosen_tab_is_pressed_again(desktop_context):
    """큰 화면 상단 바에서 고른 탭을 다시 누르면 직사각형이 옮겨 가지 않고 제자리에서 가로세로 비가 출렁이다 돌아오며, 모서리는 둥근 채다.
    아이콘은 탭을 옮겨 직사각형이 닿은 뒤와 같은 키프레임과 길이로 출렁이고, Regular와 Fill은 움직이지 않는다(이슈 #1206, 2026-12-27)."""
    page = desktop_context.new_page()
    page.goto(f"{BASE}/old_testament")
    page.wait_for_selector("#header-bible[aria-current='page']", timeout=20_000)
    page.wait_for_timeout(500)
    travel, wobble = _liquid(page)
    p = travel / (travel + wobble)
    page.click("#header-home")
    page.wait_for_function("() => document.querySelector('.header-nav-indicator').getAnimations().some((a) => !(a instanceof CSSTransition))")
    moved = page.evaluate(_HEADER_GLYPH, "home")
    assert moved and moved["fills"] == 2, moved
    arrived = [[tr, round((o - p) / (1 - p), 4), e] for tr, o, e in moved["kf"] if o >= p - 1e-6]
    page.evaluate("() => document.getAnimations().forEach((a) => a.finish())")
    page.wait_for_selector("#header-home[aria-current='page']", timeout=10_000)
    page.wait_for_timeout(300)
    rest = page.evaluate(_RECT)
    page.click("#header-home")
    page.wait_for_function("() => document.querySelector('.header-nav-indicator').getAnimations().some((a) => !(a instanceof CSSTransition))")
    again = page.evaluate(_HEADER_GLYPH, "home")
    assert again["fills"] == 0, again
    assert [[tr, round(o, 4), e] for tr, o, e in again["kf"][1:]] == arrived, (again["kf"], arrived)
    assert abs(again["duration"] - moved["duration"] * (1 - p)) < 1, (again["duration"], moved["duration"])
    box = page.evaluate("""() => { const a = document.querySelector('.header-nav-indicator').getAnimations().find((x) => !(x instanceof CSSTransition));
        return a.effect.getTiming().duration; }""")
    assert abs(box - again["duration"]) < 1, (box, again["duration"])
    samples = []
    for t in range(0, 720, 20):
        page.evaluate(_PAUSE_HEADER, t)
        samples.append(page.evaluate(_RECT))
    centres = [(s["rect"][0] + s["rect"][1]) / 2 for s in samples]
    widths = [s["rect"][1] - s["rect"][0] for s in samples]
    ratios = [w / h for w, h in (s["cap"] for s in samples)]
    rest_w = rest["rect"][1] - rest["rect"][0]
    assert max(abs(c - centres[0]) for c in centres) < 0.6, centres
    assert min(widths) < rest_w - 1.5 and max(widths) > rest_w + 0.5, (widths, rest_w)
    assert max(ratios) - min(ratios) < 0.01, ratios
    page.evaluate("() => document.getAnimations().forEach((a) => a.finish())")
    st = page.evaluate(_RECT)
    assert all(abs(a - b) <= 0.6 for a, b in zip(st["rect"], st["tab"])), st


# 고른 탭의 바탕을 화면 그림의 픽셀로 읽는다: 세로 가운데 줄의 왼쪽 모서리 자리와 오른쪽 모서리 자리, 아래쪽 줄의 가운데 띠(둥근 끝을 뺀 곳)
_SCALE_FACTORS = [1, 1.25, 1.5, 1.75]


# 화면 그림(PNG)의 픽셀을 브라우저의 캔버스로 읽는다(시험 환경에 이미지 라이브러리가 없다). 바이트를 Blob으로 넘겨 createImageBitmap으로 풀어
# 이미지 주소를 쓰지 않으므로 페이지의 보안 정책(img-src)에 걸리지 않는다. spots는 [x0, x1, y](장치 픽셀)이고, 그 가로 줄의 픽셀마다 R+G+B를 돌려준다
PNG_ROWS = """async ([bytes, spots]) => {
  const bmp = await createImageBitmap(new Blob([new Uint8Array(bytes)], { type: 'image/png' }));
  const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
  const g = c.getContext('2d'); g.drawImage(bmp, 0, 0);
  return spots.map(([x0, x1, y]) => { const d = g.getImageData(x0, y, Math.max(1, x1 - x0), 1).data; const v = [];
    for (let i = 0; i < d.length; i += 4) v.push(d[i] + d[i + 1] + d[i + 2]); return v; }); }"""


def png_rows(page, png, spots):
    return page.evaluate(PNG_ROWS, [list(png), spots])


def _tab_background_lum(page, selector, dpr):
    box = page.locator(selector).bounding_box()
    png = page.screenshot(clip=box)
    w, h = box["width"] * dpr, box["height"] * dpr
    left, right, band = png_rows(page, png, [
        [int(3 * dpr), int(8 * dpr), int(h * 0.5)],
        [int(w - 8 * dpr), int(w - 3 * dpr), int(h * 0.5)],
        [int(13 * dpr), int(w - 13 * dpr), int(h * 0.85)],
    ])
    return {"left": sum(left) / len(left), "right": sum(right) / len(right), "band": (min(band), max(band))}


@pytest.mark.parametrize("dpr", _SCALE_FACTORS)
def test_header_rect_is_one_colour_at_every_scale(browser, dpr):
    """큰 화면 상단 바의 고른 탭 바탕은 화면 배율이 정수가 아니어도(Windows의 125%, 150%, 175%) 한 가지 색의 둥근 직사각형 하나다. 쉬는 동안은
    탭과 같은 크기의 요소 하나(.hni-whole)가 그리고 세 조각은 숨는다. 다른 탭으로 옮겼다 돌아온 뒤와 다시 누른 뒤에도 같다(이슈 #1224)."""
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, device_scale_factor=dpr)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/")
        page.wait_for_selector("#header-home[aria-current='page']", timeout=20_000)
        page.wait_for_timeout(800)
        whole = """() => { const w = document.querySelector('.header-nav-indicator .hni-whole').getBoundingClientRect();
            const t = document.querySelector('.header-nav-link[aria-current="page"]').getBoundingClientRect();
            const vis = [...document.querySelectorAll('.header-nav-indicator .hni-l, .header-nav-indicator .hni-m, .header-nav-indicator .hni-r')]
              .map((e) => getComputedStyle(e).visibility);
            return { whole: [w.left, w.top, w.right, w.bottom], tab: [t.left, t.top, t.right, t.bottom], parts: vis,
                     moving: document.querySelector('.header-nav-indicator').classList.contains('is-moving'),
                     wholeVisible: getComputedStyle(document.querySelector('.hni-whole')).visibility }; }"""
        for step in ("load", "moved", "pressed again"):
            if step == "moved":
                page.click("#header-calendar")
                page.wait_for_timeout(1300)
                page.click("#header-home")
                page.wait_for_timeout(1300)
            elif step == "pressed again":
                page.click("#header-home")
                page.wait_for_timeout(600)
            page.wait_for_function("() => document.getAnimations().every((a) => a instanceof CSSTransition)", timeout=5_000)
            st = page.evaluate(whole)
            assert not st["moving"] and st["wholeVisible"] == "visible" and st["parts"] == ["hidden"] * 3, (step, st)
            assert all(abs(a - b) <= 0.6 for a, b in zip(st["whole"], st["tab"])), (step, st)
            lum = _tab_background_lum(page, "#header-home", dpr)
            assert abs(lum["left"] - lum["right"]) <= 6 and lum["band"][1] - lum["band"][0] <= 6, (step, dpr, lum)
    finally:
        ctx.close()


def test_mouse_press_leaves_no_focus_ring_on_the_header_tab(desktop_context):
    """상단 바의 탭을 마우스로 누르면 포커스 표시(진한 테두리)가 남지 않고, 키보드로 옮길 때만 보인다(이슈 #1224)."""
    page = desktop_context.new_page()
    page.goto(f"{BASE}/gen/1")
    page.wait_for_selector("#header-bible[aria-current='page']", timeout=20_000)
    page.wait_for_timeout(500)
    ring = """(sel) => { const e = document.querySelector(sel); return [document.activeElement === e, e.matches(':focus-visible'), getComputedStyle(e).outlineStyle]; }"""
    for _ in range(2):   # 다른 탭에서 누름, 고른 탭을 다시 누름
        page.click("#header-home")
        page.wait_for_selector("#header-home[aria-current='page']", timeout=10_000)
        page.wait_for_timeout(400)
        assert page.evaluate(ring, "#header-home")[1:] == [False, "none"], page.evaluate(ring, "#header-home")
    page.keyboard.press("Tab")
    page.wait_for_timeout(200)
    assert page.evaluate(ring, "#header-bible")[1:] == [True, "solid"], "키보드로 옮기면 포커스 표시가 보인다"
