"""E2E: 절기 바탕색(ADR-088) — 절기마다의 바탕과 theme-color, 설정 「절기 바탕색」, 다시 열 때의 시작 화면 색, 앱을 켜 둔 채 절기가 바뀐 날,
시트와 팝오버의 바탕, 없앤 설정 「색상」의 저장된 값.

색 값은 css/style.css와 DESIGN.md §2의 표다. 대비와 두 곳의 값이 같은지는 tests/unit/style.test.js가 본다.
"""
import pytest

from .conftest import CLEAR_APP_STORAGE, MOBILE_VIEWPORT

BASE = "http://localhost:8080"

# (날짜, 절기, 라이트 바탕, 다크 바탕)
SEASONS = [
    ("2026-12-22", "advent", "#f1eff4", "#28273b"),
    ("2026-12-28", "christmas", "#f9f3e5", "#282836"),
    ("2027-02-20", "lent", "#f4efef", "#2b2730"),
    ("2027-04-10", "easter", "#f9f6ed", "#2b2b2d"),
    ("2027-07-05", "ordinary", "#f2f3eb", "#242a2b"),
]
PAPER = {"light": "#faf8f5", "dark": "#232229"}
TOP = {"advent": {"light": "#d8d6f2", "dark": "#32305a"}, "christmas": {"light": "#f5e5bb", "dark": "#32324c"}}

_LOOK = """() => {
  const hex = (rgb) => "#" + rgb.match(/\\d+/g).slice(0, 3).map((n) => Number(n).toString(16).padStart(2, "0")).join("");
  const root = document.documentElement;
  return {
    season: root.getAttribute("data-season"),
    bg: hex(getComputedStyle(document.body).backgroundColor),
    header: hex(getComputedStyle(document.getElementById("sticky-group")).backgroundColor),
    metas: [...document.querySelectorAll('meta[name="theme-color"]')].map((m) => m.content),
  };
}"""


def _context(browser, scheme="light", **kw):
    return browser.new_context(color_scheme=scheme, timezone_id="Asia/Seoul", **kw)


def _open(page, day, path="/john/3"):
    page.clock.set_fixed_time(f"{day}T09:00:00+09:00")
    page.goto(BASE + path)
    page.wait_for_function("() => document.documentElement.classList.contains('launch-done')")


def _expect(look, season, color):
    assert look == {"season": season, "bg": color, "header": color, "metas": [color, color]}


@pytest.mark.parametrize("scheme", ["light", "dark"])
@pytest.mark.parametrize("day,season,light,dark", SEASONS)
def test_background_follows_the_season(browser, day, season, light, dark, scheme):
    """화면, 제목 표시줄, theme-color가 그 절기의 옅은 색 한 가지다(ADR-088 §1)."""
    ctx = _context(browser, scheme)
    page = ctx.new_page()
    try:
        _open(page, day)
        _expect(page.evaluate(_LOOK), season, light if scheme == "light" else dark)
    finally:
        ctx.close()


def test_switch_turns_the_season_off_and_the_choice_stays(browser):
    """스위치를 끄면 바탕이 종이 색이 되고, 다시 열어도 그대로다. 다시 켜면 절기의 색으로 돌아온다(ADR-088 §3)."""
    ctx = _context(browser, viewport=MOBILE_VIEWPORT, has_touch=True, is_mobile=True)
    page = ctx.new_page()
    try:
        _open(page, "2026-12-22", "/settings")
        page.wait_for_function("() => localStorage.getItem('bible-launch-palette') !== null")
        switch = page.get_by_role("switch", name="절기 바탕색")
        assert switch.is_checked()
        page.get_by_text("절기 바탕색", exact=True).click()
        assert not switch.is_checked()
        _expect(page.evaluate(_LOOK), None, PAPER["light"])
        # 저장한 시작 화면의 색을 바로 지운다. 나중에 지우면 그 전에 닫은 앱이 다음에 절기의 색으로 시작한다
        assert page.evaluate("localStorage.getItem('bible-launch-palette')") is None
        _open(page, "2026-12-22", "/john/3")
        _expect(page.evaluate(_LOOK), None, PAPER["light"])
        _open(page, "2026-12-22", "/settings")
        page.get_by_text("절기 바탕색", exact=True).click()
        _expect(page.evaluate(_LOOK), "advent", "#f1eff4")
    finally:
        ctx.close()


@pytest.mark.parametrize("scheme", ["light", "dark"])
def test_next_launch_starts_in_the_season_color(browser, scheme):
    """처음 열면 시작 화면이 종이 색이고, 그다음부터는 그날 절기의 홈 맨 위 색이다. 두 번 사이에 절기가 바뀌었어도 맞는다(ADR-088 §8)."""
    # 서비스 워커가 있으면 두 번째부터 app.js를 캐시에서 받아 붙잡을 수 없다
    ctx = _context(browser, scheme, viewport=MOBILE_VIEWPORT, service_workers="block")
    page = ctx.new_page()
    held = []
    launch = """() => {
      const hex = (rgb) => "#" + rgb.match(/\\d+/g).slice(0, 3).map((n) => Number(n).toString(16).padStart(2, "0")).join("");
      const el = document.getElementById("launch-screen");
      return [hex(getComputedStyle(el).backgroundColor), ...[...document.querySelectorAll('meta[name="theme-color"]')].map((m) => m.content)];
    }"""

    def start(day):
        # app.js가 실행되기 전의 화면을 본다. 색은 <head>의 pre-fetch.js가 이미 넣었다
        page.clock.set_fixed_time(f"{day}T09:00:00+09:00")
        page.route("**/js/app.js", lambda route: held.append(route))
        page.goto(BASE + "/john/3", wait_until="commit")
        page.wait_for_function("() => document.styleSheets.length > 1 && !!document.getElementById('launch-screen')")
        colors = page.evaluate(launch)
        assert held, "app.js를 붙잡지 못했다"
        while held:
            held.pop().continue_()
        page.unroute("**/js/app.js")
        page.wait_for_function("() => document.documentElement.classList.contains('launch-done')")
        return colors

    try:
        assert start("2026-12-22") == [PAPER[scheme]] * 3
        page.wait_for_function("() => localStorage.getItem('bible-launch-palette') !== null")
        assert start("2026-12-22") == [TOP["advent"][scheme]] * 3
        assert start("2026-12-25") == [TOP["christmas"][scheme]] * 3
    finally:
        ctx.close()


def test_background_changes_when_the_app_is_seen_again_on_another_day(browser):
    """앱을 켜 둔 채 절기가 바뀌면 앱을 다시 볼 때 바탕이 바뀐다. 읽는 동안에는 바뀌지 않는다(ADR-088 §1, ADR-062 §5)."""
    ctx = _context(browser)
    page = ctx.new_page()
    try:
        _open(page, "2026-12-24")
        _expect(page.evaluate(_LOOK), "advent", "#f1eff4")
        page.clock.set_fixed_time("2026-12-25T00:10:00+09:00")
        _expect(page.evaluate(_LOOK), "advent", "#f1eff4")
        page.evaluate("document.dispatchEvent(new Event('visibilitychange'))")
        _expect(page.evaluate(_LOOK), "christmas", "#f9f3e5")
    finally:
        ctx.close()


def test_sheets_and_popovers_stay_on_paper(browser):
    """시트, 팝오버, 대화상자의 바탕은 절기와 상관없다(ADR-088 §1)."""
    ctx = _context(browser, viewport={"width": 1280, "height": 800})
    page = ctx.new_page()
    color = """(sel) => "#" + getComputedStyle(document.querySelector(sel)).backgroundColor.match(/\\d+/g).slice(0, 3)
      .map((n) => Number(n).toString(16).padStart(2, "0")).join("")"""
    try:
        _open(page, "2026-12-22")
        page.locator("#settings-anchor button").first.click()
        assert page.evaluate(color, ".settings-popover") == PAPER["light"]
        page.keyboard.press("Escape")
        page.locator("#header-bookmarks").click()
        page.locator("#bookmark-drawer").wait_for(state="visible")
        assert page.evaluate(color, "#bookmark-drawer") == PAPER["light"]
        page.keyboard.press("Escape")
        page.locator("#bookmark-drawer").wait_for(state="hidden")
        # 장 고르기 패널은 큰 화면에서 팝오버, 작은 화면에서 제목 표시줄과 이어지는 면이다
        for size, expected in (({"width": 1280, "height": 800}, PAPER["light"]), (MOBILE_VIEWPORT, "#f1eff4")):
            page.set_viewport_size(size)
            _open(page, "2026-12-22")
            page.locator("#page-title .title-picker-btn").click()
            page.locator(".chapter-popover").wait_for(state="visible")
            assert page.evaluate(color, ".chapter-popover") == expected, size
    finally:
        ctx.close()


def test_open_settings_follow_a_value_from_another_device(browser):
    """설정 화면을 연 동안 동기화로 받은 값(`window.applySeasonBg`)은 바탕과 함께 그려 둔 스위치와 설명도 바꾼다."""
    ctx = _context(browser, viewport=MOBILE_VIEWPORT)
    page = ctx.new_page()
    try:
        _open(page, "2026-12-22", "/settings")
        switch = page.get_by_role("switch", name="절기 바탕색")
        row = page.locator(".settings-row", has=page.locator('[data-setting="season-bg"]'))
        assert switch.is_checked() and "절기에 맞춘 바탕색" in row.inner_text()
        page.evaluate("() => { localStorage.setItem('bible-season-bg', 'false'); window.applySeasonBg(false); }")
        assert not switch.is_checked() and "늘 같은 바탕색" in row.inner_text()
        _expect(page.evaluate(_LOOK), None, PAPER["light"])
    finally:
        ctx.close()


@pytest.mark.parametrize("scheme,expected", [("light", "rgb(255, 255, 255)"), ("dark", "color(srgb 0.227")])
def test_reduced_transparency_makes_every_floating_layer_opaque(browser, scheme, expected):
    """투명도 줄이기를 켜면 떠 있는 층이 모두 불투명하고 흐림이 없다. 다크는 그 절기의 바탕보다 조금 밝은 색이다(ADR-088 §4)."""
    ctx = _context(browser, scheme, viewport=MOBILE_VIEWPORT)
    page = ctx.new_page()
    try:
        ctx.new_cdp_session(page).send("Emulation.setEmulatedMedia", {"features": [
            {"name": "prefers-reduced-transparency", "value": "reduce"}, {"name": "prefers-color-scheme", "value": scheme}]})
        _open(page, "2027-07-05")
        looks = page.evaluate("""() => {
          document.getElementById("audio-bar").hidden = false;
          return ["#tab-bar", "#tab-search", "#audio-bar", ".verse-action-pill", "#verse-select-cancel-btn", "#verse-select-count"].map((sel) => {
            const s = getComputedStyle(document.querySelector(sel));
            return [sel, s.backgroundColor, s.backdropFilter];
          });
        }""")
        for sel, color, blur in looks:
            assert color.startswith(expected) and "/" not in color and blur == "none", (sel, color, blur)
    finally:
        ctx.close()


def test_theme_change_during_launch_drops_the_old_launch_color(browser):
    """시작 화면의 색은 시작할 때의 테마에서 고른 것이라, 테마가 바뀌면 새 테마의 종이 색으로 돌아간다."""
    ctx = _context(browser)
    page = ctx.new_page()
    try:
        _open(page, "2026-12-22")
        page.wait_for_function("() => localStorage.getItem('bible-launch-palette') !== null")
        _open(page, "2026-12-22")
        launch_bg = "() => document.documentElement.style.getPropertyValue('--launch-bg')"
        assert page.evaluate(launch_bg) == TOP["advent"]["light"]
        page.evaluate("() => window.applyTheme('light')")
        assert page.evaluate(launch_bg) == TOP["advent"]["light"]
        page.evaluate("() => window.applyTheme('dark')")
        assert page.evaluate(launch_bg) == ""
    finally:
        ctx.close()


def test_retired_color_scheme_is_neither_read_nor_cleared(browser):
    """2.4까지의 설정 「색상」을 고른 사람도 모두 같은 색을 보고, 저장된 값은 남는다(ADR-088 §5)."""
    ctx = _context(browser)
    ctx.add_init_script(CLEAR_APP_STORAGE + "localStorage.setItem('bible-color-scheme', 'green');")
    page = ctx.new_page()
    try:
        _open(page, "2026-12-22")
        assert page.evaluate("document.documentElement.hasAttribute('data-color-scheme')") is False
        assert page.eval_on_selector(".verse-num", "e => getComputedStyle(e).color") == "rgb(163, 64, 44)"
        assert page.evaluate("localStorage.getItem('bible-color-scheme')") == "green"
    finally:
        ctx.close()
