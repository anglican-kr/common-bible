"""E2E: core app features — reading position, bookmarks."""

import pytest

from .conftest import (
    CLEAR_APP_STORAGE, IPHONE_UA, MARK_READING_PLACE, READING_PROBE_GAP, emulate_status_bar, held_gap,
)

BASE = "http://localhost:8080"


# ── 읽던 절: 저장과 되돌아가기 ──────────────────────────────────────────────
# 저장은 상단 바 아래쪽에서 20px 아래의 선보다 위에서 시작한 마지막 절이다(routing.js). 되돌아가면 그 절의 위쪽을 상단 바 바로 아래에 둔다
# (bars.js `scrollUnderBar`). 상단 바 높이는 그때 잰다(`barBottom`). 요한 3장은 절마다 새 줄에서 시작한다.

# 저장소를 비우지 않는다(CLEAR_APP_STORAGE는 문서를 열 때마다 읽던 위치를 지운다). 설치 안내만 막는다.
NO_INSTALL_NUDGE = "try { localStorage.setItem('bible-install-nudge', JSON.stringify({ visits: 0, nextShow: 9999, neverShow: true })); } catch (_) {}"

# 휴대폰, 상태 표시줄 높이 62px의 휴대폰(Chromium에서 아이폰 홈 화면 앱이 상태 표시줄 밑까지 그리는 상태를 시뮬레이션한다), 데스크톱
READERS = pytest.mark.parametrize("width, inset", [(390, 0), (390, 62), (1280, 0)], ids=["phone", "phone-status-bar", "desktop"])


def _reader(browser, width, inset):
    ctx = browser.new_context(viewport={"width": width, "height": 800}, user_agent=IPHONE_UA if width < 700 else None)
    ctx.add_init_script(NO_INSTALL_NUDGE)
    page = ctx.new_page()
    if inset:
        emulate_status_bar(page, inset)
    return ctx, page


def _gap_under_bar(page, verse):
    """그 절의 첫 줄 위쪽과 상단 바 아래쪽의 거리."""
    return page.evaluate("""n => document.querySelector(`.verse[data-vref="${n}"]`).getBoundingClientRect().top
        - document.getElementById('sticky-group').getBoundingClientRect().bottom""", verse)


def _saved_verse(page):
    return page.evaluate("() => JSON.parse(localStorage.getItem('bible-last-read')).verse")


def _read_up_to(page, verse, width):
    """그 절의 첫 줄을 상단 바 아래쪽에서 5px 아래에 두고 저장을 기다린다. 데스크톱의 상단 바도 스크롤해도 높이가 같다(ADR-043 §1)."""
    page.goto(f"{BASE}/john/3")
    page.wait_for_selector(f".verse[data-vref='{verse}']")
    page.evaluate("""n => {
        const bar = document.getElementById('sticky-group').getBoundingClientRect().bottom;
        window.scrollBy({ top: document.querySelector(`.verse[data-vref="${n}"]`).getBoundingClientRect().top - bar - 5, behavior: 'instant' });
    }""", verse)
    page.wait_for_timeout(900)   # 스크롤이 멈추고 0.5초 뒤에 저장한다


@pytest.mark.only_browser("chromium")
@pytest.mark.parametrize("inset", [0, 62])
def test_reading_position_is_the_verse_starting_just_under_the_top_bar(mobile_context, inset):
    """스크롤을 멈추면 상단 바 바로 아래에서 시작하는 절을 읽던 절로 저장한다. 상태 표시줄 높이가 62px이면 상단 바 아래쪽이 약 122px이다.
    화면 위에서 80px로 적었을 때는 이 절이 아니라 상단 바 밑에서 시작한 앞 절을 저장했다. 높이가 0이면 전과 같다."""
    page = mobile_context.new_page()
    emulate_status_bar(page, inset)
    for verse in (5, 12):
        _read_up_to(page, verse, 390)
        assert page.evaluate("() => document.getElementById('sticky-group').getBoundingClientRect().bottom") > inset + 50
        assert _saved_verse(page) == verse, (inset, _gap_under_bar(page, verse))


def test_font_size_change_keeps_the_verse_under_the_top_bar(mobile_context):
    """장을 읽는 중에 글자 크기만 바뀌어도(다른 기기에서 동기화한 글자 크기, state-machine.js가 `applyFontSize`를 부른다) 상단 바 아래의 절이
    그대로다. 루트 글자 크기가 바뀌면 rem 값의 변화가 스크롤 고정을 꺼서, 고치기 전에는 스크롤 값이 그대로 남아 다른 절이 상단 바 아래에 왔다
    (2026-12-02)."""
    page = mobile_context.new_page()
    page.goto(f"{BASE}/gen/1")
    page.wait_for_selector(".verse[data-vref]")
    page.wait_for_timeout(2500)
    page.evaluate("() => window.scrollTo({ top: 1500, behavior: 'instant' })")
    page.wait_for_timeout(300)
    before = page.evaluate(MARK_READING_PLACE, "#app .verse[data-vref]")
    for size in (24, 16, 22):
        page.evaluate("s => window.applyFontSize(s)", size)
        page.wait_for_timeout(300)
        now = page.evaluate(READING_PROBE_GAP)
        assert abs(now["gap"] - held_gap(before, now)) <= 2, (size, before, now)
        assert page.evaluate(MARK_READING_PLACE, "#app .verse[data-vref]")["text"] == before["text"], size   # 읽는 줄의 절이 그 절이다
    # 상단 바 바로 아래에서 시작한 절은 그 거리(px)를 지킨다
    page.evaluate("""() => {
        const bar = document.getElementById('sticky-group').getBoundingClientRect().bottom;
        window.scrollBy({ top: document.querySelector('.verse[data-vref="20"]').getBoundingClientRect().top - bar - 5, behavior: 'instant' });
    }""")
    page.wait_for_timeout(300)
    before = page.evaluate(MARK_READING_PLACE, "#app .verse[data-vref]")
    assert 0 < before["gap"] <= 20, before
    for size in (18, 24):
        page.evaluate("s => window.applyFontSize(s)", size)
        page.wait_for_timeout(300)
        now = page.evaluate(READING_PROBE_GAP)
        assert abs(now["gap"] - before["gap"]) <= 2, (size, before, now)
        assert page.evaluate(MARK_READING_PLACE, "#app .verse[data-vref]")["text"] == before["text"], size


@pytest.mark.only_browser("chromium")
@READERS
def test_reopening_puts_the_saved_verse_right_under_the_top_bar(browser, width, inset):
    """읽던 절을 저장한 뒤 이어 읽기 주소(`?resume=1`)로 앱을 다시 열면 그 절의 위쪽이 상단 바 바로 아래에 오고, 가만히 두어도 저장된
    절이 그대로다. 화면 맨 위에 두던 때는 그 절이 상단 바 밑에 가려지고 가려진 만큼 뒤의 절이 저장되었다(12절을 저장하고 다시 열면 휴대폰은 13절,
    데스크톱은 14절). 앱을 「/」로 열면 홈이라 읽던 장으로 가지 않는다(ADR-090 §4)."""
    ctx, page = _reader(browser, width, inset)
    try:
        _read_up_to(page, 12, width)
        assert _saved_verse(page) == 12
        page.goto(f"{BASE}/john/3?resume=1")   # 다시 연다 — 이어 읽기 주소
        page.wait_for_selector(".verse[data-vref='12']")
        page.wait_for_timeout(1500)   # 저장은 스크롤이 멈추고 0.5초 뒤다
        assert abs(_gap_under_bar(page, 12)) <= 2
        assert _saved_verse(page) == 12
    finally:
        ctx.close()


def _open_read_book_from_the_list(page):
    """성서 목록(신약)을 연다. 읽던 책(요한)은 읽기 기록(10초를 채운 장)이 아직 없어 이어 읽기 주소(`?resume=1`)로 간다(ADR-069 §4)."""
    page.goto(f"{BASE}/new_testament")
    page.wait_for_selector(".book-list a[data-book-id='john'][href='/john/3?resume=1']")


def test_book_list_link_on_desktop_puts_the_verse_under_the_bar(browser):
    """데스크톱에서 성서 목록의 읽던 책을 누르면 읽던 절이 상단 바 바로 아래에 오고, 가만히 두어도 저장된 절이 그대로다. 성서 목록의 상단 바는
    구분 탭만큼 높고 장 화면의 상단 바는 한 줄이라, 새 화면의 높이로 맞춘다. 전에는 이어 읽기 배너(ADR-090 §7이 없앴다)로 보았다."""
    ctx, page = _reader(browser, 1280, 0)
    try:
        _read_up_to(page, 12, 1280)
        _open_read_book_from_the_list(page)
        page.click(".book-list a[data-book-id='john']")
        page.wait_for_url(f"{BASE}/john/3?resume=1")
        page.wait_for_timeout(1500)
        assert abs(_gap_under_bar(page, 12)) <= 2
        assert _saved_verse(page) == 12
    finally:
        ctx.close()


def test_resume_on_desktop_leaves_the_scroll_alone_once_the_reader_scrolls(browser):
    """돌아온 뒤 독자가 스크롤하면 그 자리에 둔다 — 절을 다시 맞추지 않는다."""
    ctx, page = _reader(browser, 1280, 0)
    try:
        _read_up_to(page, 12, 1280)
        _open_read_book_from_the_list(page)
        page.wait_for_timeout(1000)
        page.mouse.move(640, 400)
        page.click(".book-list a[data-book-id='john']")
        page.wait_for_url(f"{BASE}/john/3?resume=1")
        page.mouse.wheel(0, 400)
        page.wait_for_timeout(1200)
        assert _gap_under_bar(page, 12) < -200
    finally:
        ctx.close()


def test_back_to_a_resumed_chapter_restores_the_scroll_it_left(browser):
    """이어 읽기로 연 장(`?resume=1`)에서 다음 장으로 갔다가 뒤로 가면 떠날 때의 스크롤로 돌아온다(ADR-031). 고치기 전에는 읽던 절로
    옮기는 처리가 되살린 스크롤을 덮었고, 그 절도 다음 장에서 저장한 절의 번호였다(2026-12-04)."""
    ctx, page = _reader(browser, 390, 0)
    try:
        _read_up_to(page, 12, 390)
        page.goto(f"{BASE}/john/3?resume=1")   # 다시 연다 — 이어 읽기 주소
        page.wait_for_selector("article.chapter-text .verse")
        page.wait_for_timeout(1500)   # 읽던 절로 옮기기가 끝나기를 기다린다
        page.evaluate("() => window.scrollTo({ top: 1500, behavior: 'instant' })")
        page.wait_for_timeout(900)
        page.evaluate("() => navigate('/john/4')")
        page.wait_for_function("() => window.tabHistory.shownPath() === '/john/4'")
        page.wait_for_selector("article.chapter-text .verse")
        page.evaluate("() => window.scrollTo({ top: 2000, behavior: 'instant' })")
        page.wait_for_timeout(900)   # 4장에서 읽던 절을 저장한다
        page.go_back()
        page.wait_for_function("() => window.tabHistory.shownPath() === '/john/3?resume=1'")
        page.wait_for_timeout(1_000)   # 두 프레임 뒤의 절 옮기기가 지날 시간
        assert abs(page.evaluate("() => scrollY") - 1500) <= 50
    finally:
        ctx.close()


def test_launch_at_a_chapter_address_opens_the_chapter_top(browser):
    """앱을 장 주소(`/john/3`)로 열면 그 장에서 읽던 절이 있어도 장의 맨 위다. 전에는 설정 「읽던 페이지에서 시작」(처음 값 켬)이 읽던 절로
    옮겼다(ADR-090 §4, 사용자 결정 2026-12-23). 「/」로 열면 읽던 장으로 가지 않고 홈이다."""
    ctx, page = _reader(browser, 390, 0)
    try:
        _read_up_to(page, 12, 390)   # 요한 3장 12절
        assert _saved_verse(page) == 12
        page.goto(f"{BASE}/")
        page.wait_for_selector("#app > .home")
        assert page.evaluate("() => location.pathname") == "/"
        page.goto(f"{BASE}/john/3")
        page.wait_for_selector(".verse[data-vref='12']")
        page.wait_for_timeout(1500)
        assert page.evaluate("() => location.pathname + location.search") == "/john/3"
        assert page.evaluate("() => scrollY") <= 2
    finally:
        ctx.close()


def test_resume_address_of_another_chapter_opens_the_chapter_top(browser):
    """`?resume=1`의 장이 읽던 장이 아니면 그 장의 맨 위를 연다. 고치기 전에는 다른 장에서 저장한 절의 번호로 옮겼다(2026-12-04)."""
    ctx, page = _reader(browser, 390, 0)
    try:
        _read_up_to(page, 12, 390)   # 요한 3장 12절
        page.goto(f"{BASE}/john/4?resume=1")
        page.wait_for_selector(".verse[data-vref='12']")
        page.wait_for_timeout(1500)
        assert page.evaluate("() => scrollY") <= 2
    finally:
        ctx.close()


def test_back_to_a_highlighted_verse_restores_the_scroll_it_left(mobile_context):
    """절을 강조하는 주소(`/john/3/16`)의 장에서 다음 장으로 갔다가 뒤로 가면 떠날 때의 스크롤로 돌아온다. 강조한 절로 옮기는 처리가
    되살린 스크롤을 덮지 않는다(ADR-031)."""
    page = mobile_context.new_page()
    page.goto(f"{BASE}/john/3/16")
    page.wait_for_selector("article.chapter-text .verse")
    page.wait_for_function("() => document.fonts.status === 'loaded'")
    page.wait_for_timeout(1_000)   # 강조한 절로 부드럽게 옮기기가 끝나기를 기다린다
    page.evaluate("() => window.scrollTo({ top: 400, behavior: 'instant' })")
    page.evaluate("() => navigate('/john/4')")
    page.wait_for_function("() => window.tabHistory.shownPath() === '/john/4'")
    page.go_back()
    page.wait_for_function("() => window.tabHistory.shownPath() === '/john/3/16'")
    page.wait_for_timeout(1_000)
    assert abs(page.evaluate("() => scrollY") - 400) <= 50


# ── 이어 읽기 알약과 배너는 없다(ADR-090 §7) ──────────────────────────────────────────────
# 성서 목록과 장 목록의 이어 읽기 알약(작은 화면)과 배너(큰 화면)를 없앴다. 홈의 읽던 위치가 대신한다.


@pytest.mark.parametrize("viewport", [{"width": 390, "height": 844}, {"width": 1280, "height": 800}], ids=["phone", "desktop"])
def test_book_list_and_chapter_list_show_no_resume_banner(browser, viewport):
    """읽던 자리가 있어도 성서 목록과 장 목록에 이어 읽기 알약이나 배너가 없다(ADR-090 §7)."""
    ctx = browser.new_context(viewport=viewport)
    ctx.add_init_script(CLEAR_APP_STORAGE + """try {
        localStorage.setItem('bible-last-read', JSON.stringify({ bookId: 'gen', chapter: 3 }));
    } catch (_) {}""")
    page = ctx.new_page()
    try:
        for path, ready in (("/old_testament", ".book-list a"), ("/gen", ".chapter-grid a")):
            page.goto(f"{BASE}{path}")
            page.wait_for_selector(ready)
            page.wait_for_selector("#launch-screen", state="detached", timeout=5_000)
            assert page.locator(".resume-banner, #resume-banner-slot").count() == 0, path
    finally:
        ctx.close()


def test_long_press_save_updates_header_bookmark_icon(browser):
    """Saving from long-press flow updates the chapter header bookmark state."""
    ctx = browser.new_context(service_workers="block")
    ctx.add_init_script("localStorage.removeItem('bible-bookmarks');")
    page = ctx.new_page()
    page.route(
        "**/data/bible/john-3.json",
        lambda route: route.fulfill(
            status=200,
            content_type="application/json; charset=utf-8",
            body=(
                '{"book_id":"john","chapter":3,"verses":['
                '{"number":16,"text":"하느님께서는 세상을 극진히 사랑하셔서 외아들을 보내 주시어."},'
                '{"number":17,"text":"세상을 단죄하시려는 것이 아니라 구원하시려는 것이다."}'
                "]}"),
        ),
    )

    page.goto(f"{BASE}/john/3")
    page.wait_for_selector("article.chapter-text .verse")

    verse = page.locator("#v16")
    box = verse.bounding_box()
    assert box is not None, "target verse must be measurable for long-press"

    page.mouse.move(box["x"] + 10, box["y"] + 10)
    page.mouse.down()
    # Long-press threshold is 500ms (views.js ENTER_SELECT_MS); hold past it.
    page.wait_for_timeout(650)
    page.mouse.up()

    page.wait_for_selector("#verse-select-bar:not([hidden])")
    if page.locator("#verse-select-bookmark-btn").is_disabled():
        page.click("#v16")
    assert not page.locator("#verse-select-bookmark-btn").is_disabled()

    page.click("#verse-select-bookmark-btn")
    page.wait_for_selector("#bm-save-modal:not([hidden])")
    page.click("#bm-save-modal .bm-btn-primary")
    page.wait_for_selector("#bm-save-modal", state="hidden")

    raw = page.evaluate("() => localStorage.getItem('bible-bookmarks')")
    assert raw, "bookmark should be saved to localStorage after long-press save"

    ctx.close()


def test_mobile_reading_header_bookmark_opens_save_modal(browser):
    """모바일 읽기 헤더 북마크 버튼 = '이 장 저장' 모달(드로어 아님) — ADR-030 후속."""
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, has_touch=True)
    ctx.add_init_script("localStorage.removeItem('bible-bookmarks');")
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/gen/1")
        page.wait_for_selector("article.chapter-text .verse")
        page.locator(".title-bookmark-btn").click()
        page.wait_for_selector("#bm-save-modal:not([hidden])")
        assert page.locator("#bookmark-drawer").get_attribute("hidden") is not None, \
            "drawer must stay closed on mobile reading header (modal instead)"
    finally:
        ctx.close()
