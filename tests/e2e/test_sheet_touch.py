"""시트와 어두운 배경을 손가락으로 훑어도 뒤의 페이지가 스크롤되지 않는다(overlay.js `_containTouchScroll`, 2026-12-10).

아이폰에서 플레이어 시트를 위아래로 훑으면 뒤의 성서 본문이 스크롤됐다. 손가락 아래에서 스크롤할 것이 없으면 브라우저가 그 움직임을
페이지로 넘기기 때문이다. 휴대폰 크기의 Chromium에서 CDP의 터치 사건으로 같은 일을 재현한다(Playwright에는 훑기가 없다).

- 플레이어 시트(머리, 재생 위치 막대, 재생 단추 줄), 인용 시트(머리, 본문), 검색의 책 고르기 시트(탭 줄), 북마크 저장 창의 어두운
  배경: 위로도 아래로도 페이지가 움직이지 않는다. 비스듬히 훑기 시작해도 그렇다
- 시트 안에서 넘치는 목록(책 고르기 시트의 본문)은 훑으면 그 목록이 스크롤된다
- 재생 위치 막대는 옆으로 끌면 재생 위치가 옮겨진다
- 시트 밖의 본문을 훑으면 페이지가 스크롤된다(터치 흉내가 실제로 스크롤하는지 확인)
"""

from urllib.parse import quote

import pytest

from .conftest import CLEAR_APP_STORAGE, IPHONE_UA
from .test_audio import BASE, _KEEP_AUDIO_BAR, _STUB_AUDIO, open_player_sheet


def _phone(browser):
    ctx = browser.new_context(service_workers="block", viewport={"width": 390, "height": 844}, is_mobile=True,
                              has_touch=True, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(_STUB_AUDIO)
    ctx.add_init_script(_KEEP_AUDIO_BAR)
    page = ctx.new_page()
    return ctx, page, ctx.new_cdp_session(page)


def _swipe(page, cdp, x: float, y: float, *, dx: float = 0, dy: float = 0, steps: int = 15) -> None:
    """한 손가락으로 (x, y)에서 (x+dx, y+dy)까지 훑는다. 움직임마다 한 프레임을 둔다."""
    cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": x, "y": y}]})
    for i in range(1, steps + 1):
        cdp.send("Input.dispatchTouchEvent",
                 {"type": "touchMove", "touchPoints": [{"x": x + dx * i / steps, "y": y + dy * i / steps}]})
        page.wait_for_timeout(16)
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    page.wait_for_timeout(300)


def _page_top(page) -> int:
    return page.evaluate("() => Math.round(document.scrollingElement.scrollTop)")


def _point(page, selector: str):
    """선택자의 가운데(높이가 크면 위에서 30px)."""
    box = page.locator(selector).first.bounding_box()
    return box["x"] + box["width"] / 2, box["y"] + min(box["height"] / 2, 30)


def _ready(page, path: str, selector: str) -> None:
    page.goto(f"{BASE}/{path}")
    page.wait_for_selector(selector, timeout=20_000)
    page.wait_for_timeout(300)
    page.evaluate("() => window.scrollTo(0, 400)")
    page.wait_for_timeout(200)


def _open_player(page):
    _ready(page, "gen/1", "#audio-bar:not([hidden]) .audio-open-btn")
    open_player_sheet(page)


def _open_cite(page):
    _ready(page, "matt/16", ".cite-chip")
    page.locator(".cite-chip").first.click()
    page.wait_for_selector("#cite-sheet:not([hidden])")


def _open_book_filter(page):
    _ready(page, f"search?q={quote('사랑')}", ".search-pick-btn:visible")
    page.locator(".search-pick-btn:visible").first.click()
    page.wait_for_selector("#book-filter-sheet:not([hidden])")


def _open_save_modal(page):
    """The save dialog opens from the verse select bar's 북마크 button (the ribbon saves without it)."""
    _ready(page, "gen/1", "article.chapter-text .verse")
    page.evaluate("() => enterVerseSelectMode('gen', 1)")
    page.wait_for_selector("#verse-select-bar:not([hidden])")
    page.locator("article.chapter-text .verse[data-vref]").nth(8).click()
    page.click("#verse-select-bookmark-btn")
    page.wait_for_selector("#bm-save-modal:not([hidden])")


@pytest.mark.parametrize("opener,selector", [
    (_open_player, "#audio-sheet-header"),
    (_open_player, ".audio-sheet-progress"),
    (_open_player, ".audio-sheet-transport"),
    (_open_cite, "#cite-sheet-header"),
    (_open_cite, "#cite-sheet-body"),
    (_open_book_filter, ".book-filter-tabbar"),
    (_open_save_modal, "#bm-save-scrim"),
], ids=["플레이어_머리", "플레이어_재생_위치", "플레이어_재생_단추", "인용_머리", "인용_본문", "책_고르기_탭", "저장_창_배경"])
def test_시트를_훑어도_뒤의_페이지는_스크롤되지_않는다(browser, opener, selector):
    ctx, page, cdp = _phone(browser)
    opener(page)
    page.wait_for_timeout(400)   # the sheet's slide
    x, y = _point(page, selector)
    if selector == "#bm-save-scrim":
        y = 60   # above the dialog
    for dy in (-200, 200):
        before = _page_top(page)
        _swipe(page, cdp, x, y, dy=dy)
        assert _page_top(page) == before, f"{selector} dy={dy}: the page moved from {before}"
    ctx.close()


def test_비스듬히_훑기_시작해도_뒤의_페이지는_스크롤되지_않는다(browser):
    """옆으로 더 많이 움직이며 시작한 훑기도 막는다. 첫 움직임을 넘기면 브라우저가 그 움직임으로 페이지를 스크롤하기 시작하고, 그 뒤의
    움직임은 취소할 수 없다."""
    ctx, page, cdp = _phone(browser)
    _open_player(page)
    page.wait_for_timeout(400)
    x, y = _point(page, "#audio-sheet-header")
    for sign in (-1, 1):
        before = _page_top(page)
        # The first move leans sideways (24 across, 14 down or up), the rest go straight down or up.
        points = [(x + 24, y + 14 * sign)] + [(x + 24, y + 14 * sign + 15 * i * sign) for i in range(1, 14)]
        cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": x, "y": y}]})
        for px, py in points:
            cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": px, "y": py}]})
            page.wait_for_timeout(16)
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        page.wait_for_timeout(300)
        assert _page_top(page) == before, f"sign={sign}: the page moved from {before}"
    ctx.close()


def test_시트_안의_넘치는_목록은_훑으면_그_목록이_스크롤된다(browser):
    ctx, page, cdp = _phone(browser)
    _open_book_filter(page)
    page.wait_for_timeout(400)
    body = ".book-filter-body"
    assert page.evaluate(f"() => {{ const b = document.querySelector('{body}'); return b.scrollHeight > b.clientHeight; }}")
    x, y = _point(page, body)
    before = _page_top(page)
    _swipe(page, cdp, x, y + 60, dy=-150)
    assert page.evaluate(f"() => document.querySelector('{body}').scrollTop") > 0, "the list scrolls"
    assert _page_top(page) == before
    ctx.close()


def test_재생_위치_막대는_옆으로_끌면_재생_위치가_옮겨진다(browser):
    ctx, page, cdp = _phone(browser)
    _open_player(page)
    page.wait_for_timeout(400)
    box = page.locator(".audio-sheet-progress").bounding_box()
    y = box["y"] + box["height"] / 2
    _swipe(page, cdp, box["x"] + 8, y, dx=box["width"] / 2)
    assert float(page.locator(".audio-sheet-progress").input_value()) > 0, "the seek bar follows the finger"
    ctx.close()


def test_시트_밖의_본문을_훑으면_페이지가_스크롤된다(browser):
    ctx, page, cdp = _phone(browser)
    _ready(page, "gen/1", "article.chapter-text .verse")
    before = _page_top(page)
    _swipe(page, cdp, 195, 400, dy=-200)
    assert _page_top(page) > before, "the touch swipe scrolls the page"
    ctx.close()
