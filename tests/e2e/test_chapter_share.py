"""E2E: 장 화면 제목 줄의 공유 단추(ADR-116 §5).

공유 창(Web Share API)은 헤드리스 브라우저에 없어 `navigator.share`를 가짜로 둔다. 제목과 주소의 규칙은 유닛(tests/unit/share.test.js),
공유 창이 없을 때의 복사는 test_lectionary_share.py(같은 단추)가 본다.
"""
import pytest

from .conftest import CLEAR_APP_STORAGE, IPHONE_UA

BASE = "http://localhost:8080"
SITE = "https://viamedia.anglican.kr"
SHARES = ("window.__shared = []; Object.defineProperty(navigator, 'share', { configurable: true,"
          " value: (d) => { window.__shared.push(d); return Promise.resolve(); } });")
ROW = """() => { const t = document.getElementById('page-title');
  const r = (s) => { const e = t.querySelector(':scope > ' + s); if (!e || !e.getClientRects().length) return null; const b = e.getBoundingClientRect(); return [b.left, b.right]; };
  const label = t.querySelector('.title-picker-label');
  return { title: r('.title-picker-btn'), next: r('.title-step[data-dir="next"]'), type: r('.title-type-btn'), list: r('.title-bookmark-btn'), share: r('.title-share-btn'),
    cut: t.classList.contains('title-clip'), over: document.documentElement.scrollWidth - document.documentElement.clientWidth }; }"""


def _context(browser, width, font=18, height=800):
    ctx = browser.new_context(viewport={"width": width, "height": height}, **({"user_agent": IPHONE_UA} if width < 700 else {}))
    ctx.add_init_script(CLEAR_APP_STORAGE + f"localStorage.setItem('bible-font-size', '{font}');" + SHARES)
    return ctx


def _open(page, path):
    page.goto(f"{BASE}/{path}")
    page.wait_for_selector("#page-title > .title-share-btn", state="attached", timeout=20_000)
    page.wait_for_timeout(400)   # 글꼴이 온 뒤 다시 잰다


def _share(page):
    page.locator(".title-share-btn").click()
    page.wait_for_function("() => window.__shared.length > 0")
    return page.evaluate("() => window.__shared.pop()")


@pytest.mark.parametrize("width", [390, 1280])
def test_share_sends_the_chapter_or_the_verses_in_the_address(browser, width):
    ctx = _context(browser, width)
    try:
        page = ctx.new_page()
        for path, title, url in [
            ("ps/1", "시편 1편", "/ps/1"),
            ("john/3/16-18", "요한의 복음서 3:16-18", "/john/3/16-18"),
            ("john/3?at=16&hl=%EC%82%AC%EB%9E%91", "요한의 복음서 3장", "/john/3"),
            ("cant/1", "모세송가", "/cant/1"),
            ("sir/prologue", "집회서 머리말", "/sir/prologue"),
        ]:
            _open(page, path)
            assert _share(page) == {"title": title, "url": SITE + url}, path
        # 다음 장으로 옮기면 그 장이다
        _open(page, "john/3/16")
        page.locator(".title-step[data-dir='next']").click()
        page.wait_for_url("**/john/4")
        assert _share(page) == {"title": "요한의 복음서 4장", "url": f"{SITE}/john/4"}
    finally:
        ctx.close()


@pytest.mark.parametrize("width", [375, 390, 1280])
def test_share_stands_right_of_the_bookmark_list_button(browser, width):
    """차례는 글자, 북마크 목록, 공유이고 44px씩 떨어진다. 이름이 가장 긴 책도 평소의 글자 크기와 휴대폰 폭에서는 자르지 않는다."""
    ctx = _context(browser, width)
    try:
        page = ctx.new_page()
        for path in ["ps/119", "1thess/5", "john/3", "sir/prologue"]:
            _open(page, path)
            m = page.evaluate(ROW)
            assert m["share"] and m["over"] == 0 and not m["cut"], (path, m)
            assert abs(m["share"][0] - m["list"][1]) < 1 and abs(m["list"][0] - m["type"][1]) < 1, (path, m)
            assert m["share"][1] - m["share"][0] >= 43.9 and m["share"][1] <= width, (path, m)
            assert m["next"][1] <= m["type"][0] + 0.5, (path, m)
    finally:
        ctx.close()


@pytest.mark.parametrize("width,font", [(320, 18), (390, 24)])
def test_a_title_that_would_be_cut_hides_the_share_button(browser, width, font):
    """좁은 화면이나 큰 글자에서 가장 작은 글씨로도 들어가지 않는 제목은 공유 단추를 숨기고 처음 크기부터 다시 맞춘다. 짧은 제목에는 단추가 있다."""
    ctx = _context(browser, width, font)
    try:
        page = ctx.new_page()
        _open(page, "ps/119")
        long = page.evaluate(ROW)
        assert long["share"] is None and not long["cut"] and long["over"] == 0, long
        assert long["next"][1] <= long["type"][0] + 0.5 and abs(long["list"][0] - long["type"][1]) < 1, long
        _open(page, "ps/1")
        short = page.evaluate(ROW)
        assert short["share"] and not short["cut"] and short["next"][1] <= short["type"][0] + 0.5, short
        assert _share(page)["url"] == f"{SITE}/ps/1"
    finally:
        ctx.close()


@pytest.mark.parametrize("width,font,path,shown", [(360, 18, "1thess/5", False), (390, 24, "ps/119", False), (360, 18, "cant/1", True)])
def test_the_open_picker_does_not_cut_its_buttons_for_the_share_button(browser, width, font, path, shown):
    """장 고르기를 열면 제목 자리에 서는 책과 장의 두 단추도 잘리지 않는다. 제목 때문에 숨긴 공유 단추는 열어도 돌아오지 않아 옆 단추가 움직이지 않는다."""
    ctx = _context(browser, width, font)
    try:
        page = ctx.new_page()
        _open(page, path)
        before = page.evaluate(ROW)
        assert bool(before["share"]) == shown, before
        page.locator(".title-picker-btn").click()
        page.wait_for_selector("#page-title .title-pick-close", state="visible")
        page.wait_for_timeout(400)   # 크기가 바뀐 뒤 다시 잰다(ResizeObserver)
        opened = page.evaluate(ROW)
        cut = page.evaluate("() => [...document.querySelectorAll('#page-title .title-pick-chip')].filter((c) => c.scrollWidth > c.clientWidth).map((c) => c.textContent)")
        assert cut == [] and opened["share"] == before["share"] and opened["type"] == before["type"], (cut, before, opened)
        page.locator("#page-title .title-pick-close").click()
        page.wait_for_selector(".title-picker-btn", state="visible")
        page.wait_for_timeout(400)
        assert page.evaluate(ROW) == before
    finally:
        ctx.close()


@pytest.mark.parametrize("path", ["bible", "ps", "read"])
def test_only_the_chapter_screens_have_it(browser, path):
    ctx = _context(browser, 390)
    try:
        page = ctx.new_page()
        page.goto(f"{BASE}/{path}")
        page.wait_for_selector("#page-title > .title-bookmark-btn", timeout=20_000)
        assert page.locator(".title-share-btn").count() == 0
    finally:
        ctx.close()
