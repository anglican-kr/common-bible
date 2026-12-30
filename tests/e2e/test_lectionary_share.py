"""E2E: 전례독서의 제목 표시줄에 있는 공유 단추(ADR-116).

공유 창(Web Share API)은 헤드리스 브라우저에 없어 `navigator.share`를 가짜로 둔다. 주소를 만드는 규칙은 유닛
(tests/unit/lectionary-share.test.js)이 보고, 여기서는 단추의 자리와 배선, 공유 창이 없을 때의 복사를 본다.

실데이터(data/ 서브모듈)가 필요하다.
"""
import json
from pathlib import Path

import pytest

from .conftest import CLEAR_APP_STORAGE, IPHONE_UA

pytestmark = pytest.mark.usefixtures("frozen_today")

BASE = "http://localhost:8080"
SITE = "https://viamedia.anglican.kr/lectionary"
SHARES = "window.__shared = []; Object.defineProperty(navigator, 'share', { configurable: true, value: (d) => { window.__shared.push(d); return %s; } });"
OK = "Promise.resolve()"


def _open(page, path):
    page.goto(f"{BASE}/{path}")
    page.wait_for_selector("#page-title .title-share-btn", timeout=20_000)


def _share(page):
    page.locator("#page-title .title-share-btn").click()
    page.wait_for_function("() => window.__shared.length > 0")
    return page.evaluate("() => window.__shared.pop()")


@pytest.mark.parametrize("kind", ["desktop_context", "mobile_context"])
def test_share_opens_the_share_sheet_with_the_day_on_every_device(request, kind):
    """휴대폰과 PC 모두 공유 창이다. 날짜 없는 주소로 열어도 링크에는 날짜가 있고, 탭과 예식문이 그대로다."""
    ctx = request.getfixturevalue(kind)
    ctx.add_init_script(SHARES % OK)
    page = ctx.new_page()
    _open(page, "lectionary/2026-12-30?rite=1&fbclid=x")
    assert _share(page) == {"title": "성탄 1주 수요일", "url": f"{SITE}/2026-12-30?rite=1"}
    for tab, name in [("morning", "아침기도"), ("midday", "낮기도"), ("evening", "저녁기도"), ("compline", "밤기도")]:
        _open(page, f"lectionary/2026-12-30?office={tab}&obs=my-dedication")   # 이 탭이 읽지 않는 전례일은 공유하지 않는다
        assert _share(page) == {"title": f"성탄 1주 수요일 {name}", "url": f"{SITE}/2026-12-30?office={tab}"}
    _open(page, "lectionary")
    today = page.evaluate("() => { const d = new Date(); return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, '0')).join('-'); }")
    assert _share(page)["url"].startswith(f"{SITE}/{today}")


def test_the_link_follows_the_switch_and_the_chosen_reading(mobile_context):
    """스위치와 독서 카드는 화면을 다시 그리고 주소를 고쳐 쓴다. 단추는 누를 때의 주소를 읽는다."""
    mobile_context.add_init_script(SHARES % OK)
    page = mobile_context.new_page()
    _open(page, "lectionary/2027-02-10")
    assert _share(page)["url"] == f"{SITE}/2027-02-10"
    page.locator(".lect-rite-switch").click()
    page.wait_for_url("**rite=1*")
    assert _share(page)["url"] == f"{SITE}/2027-02-10?rite=1"
    _open(page, "lectionary/2027-02-10?set=2")
    assert _share(page)["url"] == f"{SITE}/2027-02-10?set=2"


@pytest.mark.parametrize("path,on,off", [
    ("2026-12-30?rite=1", "2026-12-30?rite=1", "2026-12-30"),
    # 주일은 앱 안에서 늘 예식문으로 열지만(ADR-093 §6), 받은 링크는 보낸 사람의 형식이다(ADR-086 §1)
    ("2027-01-03?rite=1", "2027-01-03?rite=1", "2027-01-03"),
    ("2026-12-30?office=morning&rite=1", "2026-12-30?office=morning&rite=1", "2026-12-30?office=morning"),
])
def test_the_receiver_sees_the_form_the_switch_was_in(browser, path, on, off):
    """「예식문」 스위치를 켜고 끌 때마다 링크가 따라 바뀌고, 다른 기기에서 그 링크를 열면 스위치가 같은 상태다."""
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(SHARES % OK)
    try:
        page = ctx.new_page()
        _open(page, f"lectionary/{path}")
        assert _share(page)["url"] == f"{SITE}/{on}"
        page.locator(".lect-rite-switch").click()
        page.wait_for_function("() => !location.search.includes('rite=1')")
        page.wait_for_selector(".lect-rite-switch input:not(:checked)")
        assert _share(page)["url"] == f"{SITE}/{off}"
    finally:
        ctx.close()
    for shared, checked in [(on, True), (off, False)]:
        ctx = browser.new_context(viewport={"width": 390, "height": 844}, user_agent=IPHONE_UA)
        ctx.add_init_script(CLEAR_APP_STORAGE)
        try:
            page = ctx.new_page()
            _open(page, f"lectionary/{shared}")
            assert page.locator(".lect-rite-switch input").is_checked() is checked, shared
        finally:
            ctx.close()


def test_my_parish_is_not_shared(mobile_context):
    """소속교회의 축성일을 고른 화면에서 공유하면 제목도 링크도 그날의 것이고, 축성일이 먼저 열리는 날의 평일에도 전례일을 적지 않는다."""
    parishes = json.loads((Path(__file__).parents[2] / "data/lectionary/local-observances.json").read_text(encoding="utf-8"))["parishes"]
    church = next(p["church_id"] for p in parishes if p["name"] == "용인성당")
    mobile_context.add_init_script(f"localStorage.setItem('bible-parish', {json.dumps(church)});" + SHARES % OK)
    page = mobile_context.new_page()
    _open(page, "lectionary/2025-01-31")
    assert page.inner_text(".lect-day") == "용인성당 축성일"
    plain = {"title": "연중 3주 금요일", "url": f"{SITE}/2025-01-31"}
    assert _share(page) == plain
    page.locator(".lect-choice", has_text="연중 3주 금요일").click()
    page.wait_for_url("**obs=grid*")
    page.wait_for_selector(".lect-day:has-text('연중 3주 금요일')")
    assert _share(page) == plain


def test_sharing_while_the_next_screen_loads_shares_the_one_shown(browser):
    """다른 탭을 누르고 받는 동안 제목 표시줄은 앞 화면의 것이다. 그때 공유하면 제목도 링크도 앞 화면의 것이고, 새 주소의 쿼리가 섞이지 않는다.
    그동안 창이 큰 화면이 되어 줄을 다시 그려도 같다. 다 그리면 새 화면의 것이다."""
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, user_agent=IPHONE_UA, service_workers="block")
    ctx.add_init_script(CLEAR_APP_STORAGE + SHARES % OK)
    try:
        page = ctx.new_page()
        _open(page, "lectionary/2027-02-10?set=2")
        before = _share(page)
        assert before["url"] == f"{SITE}/2027-02-10?set=2"
        page.wait_for_load_state("networkidle")
        held, holding = [], [True]
        page.route("**/data/**", lambda route: held.append(route) if holding[0] else route.continue_())
        page.locator(".lect-tab", has_text="저녁기도").click()
        page.wait_for_selector("#app > .loading")
        assert "office=evening" in page.url
        assert _share(page) == before
        page.set_viewport_size({"width": 1280, "height": 800})
        page.wait_for_selector("#page-title > .lect-bar-mid")
        assert _share(page) == before
        assert held
        holding[0] = False
        for route in held:
            route.continue_()
        page.wait_for_selector(".lect-day")
        assert _share(page)["url"] == f"{SITE}/2027-02-10?office=evening"
    finally:
        ctx.close()


def test_without_a_share_sheet_the_link_is_copied(browser):
    """공유 창이 없거나 거절하는 브라우저에서는 링크를 복사하고 알린다. 공유 창을 그냥 닫으면 아무 일도 없다."""
    refuse = "Promise.reject(new DOMException('x', '%s'))"
    for share, copied in [("delete Navigator.prototype.share;", True), (SHARES % (refuse % "NotAllowedError"), True), (SHARES % (refuse % "AbortError"), False)]:
        ctx = browser.new_context(permissions=["clipboard-read", "clipboard-write"])
        ctx.add_init_script(CLEAR_APP_STORAGE)
        ctx.add_init_script(share)
        try:
            page = ctx.new_page()
            _open(page, "lectionary/2026-12-30")
            page.evaluate("() => navigator.clipboard.writeText('before')")
            page.locator("#page-title .title-share-btn").click()
            if copied:
                page.wait_for_selector(".snackbar:has-text('링크를 복사했습니다.')")
            else:
                page.wait_for_timeout(300)
                assert page.locator(".snackbar").count() == 0
            assert page.evaluate("() => navigator.clipboard.readText()") == (f"{SITE}/2026-12-30" if copied else "before")
        finally:
            ctx.close()


GLYPH_RIGHT = """(sel) => Math.max(...[...document.querySelectorAll(sel)].map((n) => n.getBoundingClientRect().right))"""


@pytest.mark.parametrize("width,height", [(390, 844), (430, 932), (820, 1180), (1280, 800)])
def test_the_button_stands_where_the_chapter_screen_has_it(browser, width, height):
    """장 화면처럼 글자 단추의 바로 오른쪽이다(ADR-116 §1). 휴대폰에서 오늘을 보면 장 화면과 자리도 같다. 누르는 자리는 44px이고 전례색 줄에는
    단추가 없다."""
    ctx = browser.new_context(viewport={"width": width, "height": height}, **({"user_agent": IPHONE_UA} if width < 700 else {}))
    ctx.add_init_script(CLEAR_APP_STORAGE)
    try:
        page = ctx.new_page()
        page.goto(f"{BASE}/ps/1")
        page.wait_for_selector("#page-title .title-share-btn")
        icon = "#page-title .title-share-btn svg"
        want = page.evaluate(GLYPH_RIGHT, icon)
        for path in ["", "/2026-12-25", "/2026-12-30?office=morning", "/2026-12-30?office=compline&rite=1"]:
            _open(page, f"lectionary{path}")
            page.wait_for_selector(".lect-day")
            box, before = (page.locator(f"#page-title {s}").bounding_box() for s in (".title-share-btn", ".title-type-btn"))
            gap = page.evaluate("() => parseFloat(getComputedStyle(document.querySelector('#page-title .lect-bar-end')).columnGap) || 0")
            assert abs(before["x"] + before["width"] + gap - box["x"]) <= 0.5, (path, before, box)
            if width < 700 and not page.locator("#page-title a.lect-today").count():
                assert abs(page.evaluate(GLYPH_RIGHT, icon) - want) <= 4, (path, want)   # 맨 끝 그림의 여백이 달력과 북마크 목록이 달라 2-3px 다르다
            assert box["width"] >= 44 and box["height"] >= 44, box
            assert page.locator(".lect-head [aria-label='공유']").count() == 0
            assert page.evaluate("() => document.documentElement.scrollWidth - document.documentElement.clientWidth") == 0
    finally:
        ctx.close()


@pytest.mark.parametrize("font", [None, "24"])
def test_a_narrow_large_layout_shortens_the_date_for_the_button(browser, font):
    """큰 화면의 가장 좁은 창(700px)에서도 공유 단추가 보이고, 가운데의 날짜가 연도와 월을 차례로 숨겨 오른쪽 단추와 겹치지 않는다(ADR-062 §4)."""
    ctx = browser.new_context(viewport={"width": 700, "height": 900})
    ctx.add_init_script(CLEAR_APP_STORAGE + (f"localStorage.setItem('bible-font-size', '{font}');" if font else ""))
    try:
        page = ctx.new_page()
        for width in (700, 768):
            page.set_viewport_size({"width": width, "height": 900})
            page.goto(f"{BASE}/lectionary/2026-12-25")
            page.wait_for_selector(".lect-day")
            assert page.locator("#page-title .title-share-btn").is_visible(), width
            gap = page.evaluate("() => document.querySelector('.lect-bar-end').getBoundingClientRect().left - document.querySelector('.lect-bar-mid').getBoundingClientRect().right")
            assert gap >= 0, (width, gap)
    finally:
        ctx.close()
