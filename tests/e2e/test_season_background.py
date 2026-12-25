"""E2E: 절기 바탕색(ADR-088) — 절기마다의 바탕과 theme-color, 설정 「절기에 맞춰 바탕색 적용」, 다시 열 때의 시작 화면 색, 앱을 켜 둔 채 절기가 바뀐 날,
시트와 팝오버의 바탕(이슈 #1037), 없앤 설정 「색상」의 저장된 값, 홈의 상태 표시줄 자리가 될 수 있는 색(이슈 #1024)과 시작할 때 theme-color의 차례.

색 값은 css/style.css와 DESIGN.md §2의 표다. 대비와 두 곳의 값이 같은지는 tests/unit/style.test.js가 본다.
"""
import base64
import json

import pytest

from .conftest import CLEAR_APP_STORAGE, MOBILE_VIEWPORT, emulate_status_bar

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
        switch = page.get_by_role("switch", name="절기에 맞춰 바탕색 적용")
        assert switch.is_checked()
        page.get_by_text("절기에 맞춰 바탕색 적용", exact=True).click()
        assert not switch.is_checked()
        _expect(page.evaluate(_LOOK), None, PAPER["light"])
        # 저장한 시작 화면의 색을 바로 지운다. 나중에 지우면 그 전에 닫은 앱이 다음에 절기의 색으로 시작한다
        assert page.evaluate("localStorage.getItem('bible-launch-palette')") is None
        _open(page, "2026-12-22", "/john/3")
        _expect(page.evaluate(_LOOK), None, PAPER["light"])
        _open(page, "2026-12-22", "/settings")
        page.get_by_text("절기에 맞춰 바탕색 적용", exact=True).click()
        _expect(page.evaluate(_LOOK), "advent", "#f1eff4")
    finally:
        ctx.close()


@pytest.mark.parametrize("scheme", ["light", "dark"])
def test_next_launch_starts_in_the_season_color(browser, scheme):
    """처음 열면 시작 화면이 종이 색이고, 그다음부터는 그날 절기의 홈 맨 위 색이다. 두 번 사이에 절기가 바뀌었어도 맞는다(ADR-088 §8)."""
    # 서비스 워커가 있으면 두 번째부터 app.js를 캐시에서 받아 붙잡을 수 없다
    ctx = _context(browser, scheme, viewport=MOBILE_VIEWPORT, service_workers="block")
    page = ctx.new_page()
    # app.js를 붙잡았다가 놓는다. 놓은 뒤 page.unroute로 가로채기를 끄면 그때 오가던 다른 모듈의 요청이 끝나지 않아 앱이 시작하지 못한다
    # (Chromium, 2026-12-22). 그래서 가로채기는 그대로 두고 붙잡을지만 바꾼다
    held, hold = [], {"on": True}
    page.route("**/js/app.js", lambda route: held.append(route) if hold["on"] else route.continue_())
    launch = """() => {
      const hex = (rgb) => "#" + rgb.match(/\\d+/g).slice(0, 3).map((n) => Number(n).toString(16).padStart(2, "0")).join("");
      const el = document.getElementById("launch-screen");
      return [hex(getComputedStyle(el).backgroundColor), ...[...document.querySelectorAll('meta[name="theme-color"]')].map((m) => m.content)];
    }"""

    def start(day):
        # app.js가 실행되기 전의 화면을 본다. 색은 <head>의 pre-fetch.js가 이미 넣었다
        page.clock.set_fixed_time(f"{day}T09:00:00+09:00")
        hold["on"] = True
        page.goto(BASE + "/john/3", wait_until="commit")
        page.wait_for_function("() => document.styleSheets.length > 1 && !!document.getElementById('launch-screen')")
        colors = page.evaluate(launch)
        assert held, "app.js를 붙잡지 못했다"
        hold["on"] = False
        while held:
            held.pop().continue_()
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


# 플레이어 시트를 열 수 있게 mp3를 받지 않는 오디오(test_audio.py `_STUB_AUDIO`와 같은 방법)
_STUB_AUDIO = """(() => { const R = window.Audio; window.Audio = function () { const a = new R();
  Object.defineProperty(a, 'src', { set: () => {}, get: () => '' }); Object.defineProperty(a, 'duration', { get: () => 100 }); return a; }; })();"""

# 요소의 바탕색과 그 요소에서의 --bg(안의 고른 줄, 입력 칸, 유리 층이 섞는 색). --bg는 CSS에 적힌 글자 그대로라 SEASONS와 PAPER처럼
# 소문자 hex로 적은 값만 견줄 수 있다
_SURFACE = """(sel) => {
  const s = getComputedStyle(document.querySelector(sel));
  return ["#" + s.backgroundColor.match(/\\d+/g).slice(0, 3).map((n) => Number(n).toString(16).padStart(2, "0")).join(""),
    s.getPropertyValue("--bg").trim()];
}"""


@pytest.mark.parametrize("scheme", ["light", "dark"])
@pytest.mark.parametrize("season_bg", [True, False])
def test_sheets_take_the_season_background(browser, scheme, season_bg):
    """휴대폰에서 화면 아래에서 올라오는 시트(인용된 구절, 북마크, 플레이어, 「절기에 맞는 다른 글」, 책 선택)의 바탕은 그 절기의 바탕색이다.
    설정 「절기에 맞춰 바탕색 적용」을 끄면 종이 색이다. 시트 안의 --bg도 같은 색이다(이슈 #1037, ADR-088 §1)."""
    ctx = _context(browser, scheme, viewport=MOBILE_VIEWPORT, has_touch=True, is_mobile=True, service_workers="block")
    ctx.add_init_script(_STUB_AUDIO)
    if not season_bg:
        ctx.add_init_script("localStorage.setItem('bible-season-bg', 'false');")
    page = ctx.new_page()
    expected = (SEASONS[0][2] if scheme == "light" else SEASONS[0][3]) if season_bg else PAPER[scheme]

    def check(sheet):
        page.locator(f"{sheet}:not([hidden])").wait_for()
        assert page.evaluate(_SURFACE, sheet) == [expected, expected], sheet

    try:
        _open(page, "2026-12-22", "/matt/16")
        page.locator(".cite-chip").first.click()
        check("#cite-sheet")
        page.locator("#cite-sheet-close").click()
        page.locator("#cite-sheet").wait_for(state="hidden")
        page.evaluate("() => window.openBookmarkDrawer(null, null)")
        check("#bookmark-drawer")
        page.locator("#bookmark-drawer-close").click()
        page.locator("#bookmark-drawer").wait_for(state="hidden")
        page.locator("#audio-bar .audio-open-btn").click()
        check("#audio-sheet")
        _open(page, "2026-12-22", "/lectionary/2026-12-20?rite=1")
        link = page.locator(".rite-rubric .rite-propers-link:text-is('절기에 맞는 다른 영성체후기도')").first
        link.wait_for(timeout=20_000)
        link.scroll_into_view_if_needed()
        link.click()
        check("#propers-sheet")
        _open(page, "2026-12-22", "/search?q=%EC%82%AC%EB%9E%91")
        pick = page.locator(".search-pick-btn:visible").first
        pick.wait_for(timeout=20_000)
        pick.click()
        check("#book-filter-sheet")
    finally:
        ctx.close()


@pytest.mark.parametrize("scheme", ["light", "dark"])
def test_large_screen_player_sheet_is_a_floating_panel(browser, scheme):
    """큰 화면의 플레이어는 떠 있는 오른쪽 패널과 같은 바탕이다. 라이트는 절기의 바탕색, 다크는 그 색에 흰색 10%다(이슈 #1037,
    ADR-097 §3, ADR-100 §4). 장을 열면 떠 있고(ADR-100 §2), 북마크 패널을 열어도 닫히지 않는다(ADR-100 §6)."""
    ctx = _context(browser, scheme, viewport={"width": 1280, "height": 800}, service_workers="block")
    ctx.add_init_script(_STUB_AUDIO)
    page = ctx.new_page()
    look = "(sel) => [getComputedStyle(document.querySelector(sel)).backgroundColor, getComputedStyle(document.querySelector(sel)).getPropertyValue('--bg').trim()]"
    try:
        _open(page, "2026-12-22", "/matt/16")
        page.locator("#audio-sheet[data-place]:not([hidden])").wait_for()
        player = page.evaluate(look, "#audio-sheet")
        page.evaluate("() => window.openBookmarkDrawer(null, null)")
        page.locator("#bookmark-drawer[data-side-mode]").wait_for()
        assert player == page.evaluate(look, "#bookmark-drawer")
        if scheme == "light":
            assert page.evaluate(_SURFACE, "#audio-sheet") == [SEASONS[0][2]] * 2
    finally:
        ctx.close()


def test_phone_menus_and_dialogs_stay_on_paper_and_large_popovers_take_the_panel_surface(browser):
    """휴대폰의 프로필 메뉴와 대화상자의 바탕은 절기와 상관없는 종이 색이다. 장 고르기 패널은 휴대폰에서 제목 표시줄과 이어지는 면이라 절기의
    바탕이다. 큰 화면의 팝오버(장 고르기, 프로필 메뉴, 설정)는 떠 있는 오른쪽 패널과 같은 면이라 라이트에서 절기의 바탕이다(ADR-088 §1,
    이슈 #1159. 그전에는 종이 색). 오른쪽 패널은 시트와 같은 절기의 바탕이다(ADR-097 §3)."""
    ctx = _context(browser, viewport=MOBILE_VIEWPORT, has_touch=True, is_mobile=True)
    page = ctx.new_page()
    advent = SEASONS[0][2]
    try:
        _open(page, "2026-12-22", "/")
        page.locator(".home-greeting .profile-btn").click()
        page.locator("#profile-menu").wait_for(state="visible")
        assert page.evaluate(_SURFACE, "#profile-menu") == [PAPER["light"], PAPER["light"]]
        # 확인 창은 카드의 바탕이고(ADR-095), 안의 칸이 쓰는 --bg는 종이 색이다
        assert page.evaluate(_SURFACE, "#bm-confirm-modal") == ["#ffffff", PAPER["light"]]
        for size, popover, panel in ((MOBILE_VIEWPORT, advent, None), ({"width": 1280, "height": 800}, advent, advent)):
            page.set_viewport_size(size)
            _open(page, "2026-12-22")
            page.locator("#page-title .title-picker-btn").click()
            page.locator(".chapter-popover").wait_for(state="visible")
            assert page.evaluate(_SURFACE, ".chapter-popover")[0] == popover, size
            page.keyboard.press("Escape")
            page.locator(".chapter-popover").wait_for(state="hidden")
            if panel:
                page.evaluate("() => window.openBookmarkDrawer(null, null)")
                page.locator("#bookmark-drawer[data-side-mode]").wait_for()
                assert page.evaluate(_SURFACE, "#bookmark-drawer") == [panel, panel]
        # 큰 화면의 프로필 메뉴와 설정 팝오버도 패널과 같은 면이다
        page.locator("#settings-anchor .profile-btn").click()
        page.locator("#profile-menu").wait_for(state="visible")
        assert page.evaluate(_SURFACE, "#profile-menu")[0] == advent
        page.evaluate("() => window.openSettings(true)")
        page.locator("#settings-panel").wait_for(state="visible")
        assert page.evaluate(_SURFACE, "#settings-panel")[0] == advent
        page.keyboard.press("Escape")
        page.locator("#settings-anchor .profile-btn").click()
        page.locator("#profile-menu .profile-menu-item:has-text('프로필 편집')").click()
        page.locator("#profile-edit-panel").wait_for(state="visible")
        assert page.evaluate(_SURFACE, "#profile-edit-panel")[0] == advent
        page.keyboard.press("Escape")
        _open(page, "2026-12-22", "/lectionary")
        page.locator("#page-title .cal-title-btn, #page-title .cal-picker-trigger").first.click()
        page.locator(".cal-picker").wait_for(state="visible")
        assert page.evaluate(_SURFACE, ".cal-picker")[0] == advent
    finally:
        ctx.close()


@pytest.mark.parametrize("season_bg", [True, False])
def test_large_popovers_in_dark_are_the_floating_layer(browser, season_bg):
    """다크의 큰 화면 팝오버(장 고르기, 날짜 고르기, 프로필 메뉴, 설정)는 오른쪽 패널처럼 바탕에 흰색 10%를 섞은 떠 있는 층이다(ADR-088 §1, §4,
    이슈 #1159). 그전의 종이 색(#232229)은 절기의 바탕보다 어두웠다. 절기 바탕색을 끄면 종이 색에 흰색 10%다(패널과 같다)."""
    ctx = _context(browser, "dark", viewport={"width": 1280, "height": 800})
    if not season_bg:
        ctx.add_init_script("localStorage.setItem('bible-season-bg', 'false');")
    page = ctx.new_page()
    layer = """(sel) => { const probe = document.createElement('div');
      probe.style.background = 'color-mix(in srgb, #ffffff 10%, ' + getComputedStyle(document.documentElement).getPropertyValue('--bg') + ')';
      document.body.append(probe); const want = getComputedStyle(probe).backgroundColor; probe.remove();
      return [getComputedStyle(document.querySelector(sel)).backgroundColor, want]; }"""
    try:
        _open(page, "2026-12-22", "/gen/12")
        page.locator("#page-title .title-picker-btn").click()
        page.locator(".chapter-popover").wait_for(state="visible")
        got, want = page.evaluate(layer, ".chapter-popover")
        assert got == want, (got, want)
        page.keyboard.press("Escape")
        page.locator("#settings-anchor .profile-btn").click()
        page.locator("#profile-menu").wait_for(state="visible")
        assert page.evaluate(layer, "#profile-menu")[0] == want
        page.evaluate("() => window.openSettings(true)")
        page.locator("#settings-panel").wait_for(state="visible")
        assert page.evaluate(layer, "#settings-panel")[0] == want
        page.keyboard.press("Escape")
        page.locator("#settings-anchor .profile-btn").click()
        page.locator("#profile-menu .profile-menu-item:has-text('프로필 편집')").click()
        page.locator("#profile-edit-panel").wait_for(state="visible")
        assert page.evaluate(layer, "#profile-edit-panel")[0] == want
        page.keyboard.press("Escape")
        _open(page, "2026-12-22", "/lectionary")
        page.locator("#page-title .cal-title-btn, #page-title .cal-picker-trigger").first.click()
        page.locator(".cal-picker").wait_for(state="visible")
        assert page.evaluate(layer, ".cal-picker")[0] == want
    finally:
        ctx.close()


def test_large_popovers_without_the_season_background_are_paper_in_light(browser):
    """설정 「절기에 맞춰 바탕색 적용」을 끄면 큰 화면의 팝오버도 패널처럼 종이 색이다(라이트, ADR-088 §1, 이슈 #1159)."""
    ctx = _context(browser, viewport={"width": 1280, "height": 800})
    ctx.add_init_script("localStorage.setItem('bible-season-bg', 'false');")
    page = ctx.new_page()
    try:
        _open(page, "2026-12-22", "/gen/12")
        page.locator("#page-title .title-picker-btn").click()
        page.locator(".chapter-popover").wait_for(state="visible")
        assert page.evaluate(_SURFACE, ".chapter-popover")[0] == PAPER["light"]
        page.keyboard.press("Escape")
        page.locator("#settings-anchor .profile-btn").click()
        page.locator("#profile-menu").wait_for(state="visible")
        assert page.evaluate(_SURFACE, "#profile-menu")[0] == PAPER["light"]
    finally:
        ctx.close()


def test_dark_large_popover_dividers_stay_visible(browser):
    """다크의 큰 화면 팝오버 안의 구분선(--border)은 면에 본문 색 18%를 섞어 1.5:1 둘레다. #403f48은 밝아진 면과 1.03:1이라 보이지 않았다(이슈 #1159)."""
    ctx = _context(browser, "dark", viewport={"width": 1280, "height": 800})
    page = ctx.new_page()
    contrast = """(sel) => { const rgb = (css) => { const c = document.createElement('canvas'); c.width = c.height = 1; const x = c.getContext('2d');
        x.fillStyle = css; x.fillRect(0, 0, 1, 1); return [...x.getImageData(0, 0, 1, 1).data].slice(0, 3); };
      const lum = (c) => { const [r, g, b] = c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }); return 0.2126 * r + 0.7152 * g + 0.0722 * b; };
      const e = document.querySelector(sel), s = getComputedStyle(e);
      const a = lum(rgb(s.backgroundColor)), b = lum(rgb(s.getPropertyValue('--border').trim()));
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05); }"""
    try:
        _open(page, "2026-12-22", "/gen/12")
        page.locator("#settings-anchor .profile-btn").click()
        page.locator("#profile-menu").wait_for(state="visible")
        assert page.evaluate(contrast, "#profile-menu") >= 1.45
        page.keyboard.press("Escape")
        page.locator("#page-title .title-picker-btn").click()
        page.locator(".chapter-popover").wait_for(state="visible")
        assert page.evaluate(contrast, ".chapter-popover") >= 1.45
    finally:
        ctx.close()


@pytest.mark.parametrize("scheme,white", [("light", 50), ("dark", 10)])
def test_reduced_transparency_makes_every_floating_layer_opaque(browser, scheme, white):
    """투명도 줄이기를 켜면 떠 있는 층이 모두 불투명하고 흐림이 없다. 두 테마 모두 투명할 때처럼 그 절기의 바탕에 흰색을 섞은 색이다(라이트 50%,
    다크 10%, ADR-088 §4, §6, 이슈 #1201)."""
    ctx = _context(browser, scheme, viewport=MOBILE_VIEWPORT)
    page = ctx.new_page()
    try:
        ctx.new_cdp_session(page).send("Emulation.setEmulatedMedia", {"features": [
            {"name": "prefers-reduced-transparency", "value": "reduce"}, {"name": "prefers-color-scheme", "value": scheme}]})
        _open(page, "2027-07-05")
        # 바탕이 정해지며 시작한 색 전환(transition)이 끝난 뒤에 읽는다. 도중에는 두 색 사이의 oklab 값이다. 첫 화면이 일찍 걷히면(ADR-101,
        # 글꼴 스타일시트를 기다리지 않는다) 그 도중에 읽게 된다
        page.evaluate("() => Promise.all(document.getAnimations().filter((a) => a instanceof CSSTransition).map((a) => a.finished.catch(() => null)))")
        expected = page.evaluate("""(white) => { const p = document.createElement("div");
          p.style.background = `color-mix(in srgb, #ffffff ${white}%, var(--bg))`; document.body.append(p);
          const c = getComputedStyle(p).backgroundColor; p.remove(); return c; }""", white)
        looks = page.evaluate("""() => {
          document.getElementById("audio-bar").hidden = false;
          return ["#tab-bar", "#tab-search", "#audio-bar", "#verse-select-bar"].map((sel) => {
            const s = getComputedStyle(document.querySelector(sel));
            return [sel, s.backgroundColor, s.backdropFilter];
          });
        }""")
        for sel, color, blur in looks:
            assert color == expected and "/" not in color and blur == "none", (sel, color, expected, blur)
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


# ── 홈의 상태 표시줄 자리(이슈 #1024, ADR-088 §8, ADR-090 §5, known-issues §126) ──
# iOS 26부터 상태 표시줄 자리의 색은 theme-color가 아니라 페이지에서 고른다. 맨 위 가운데(위에서 4px)의 고정 요소, 없으면 문서의 바탕색이다.
# 홈에서는 그 후보(html과 body의 바탕색, #sticky-group, theme-color)가 모두 홈의 맨 위 색이어야 한다. 칠해지는 색은 아이폰에서만 보인다.

# 절기마다 홈의 맨 위 색(css/style.css [data-season])
HOME_TOP = {
    "advent": {"light": "#d8d6f2", "dark": "#32305a"},
    "christmas": {"light": "#f5e5bb", "dark": "#32324c"},
    "lent": {"light": "#e3d8df", "dark": "#39303e"},
    "easter": {"light": "#f7f0d7", "dark": "#383b34"},
    "ordinary": {"light": "#dde5d2", "dark": "#273930"},
}

_STATUS = """() => {
  const hex = (rgb) => "#" + rgb.match(/\\d+/g).slice(0, 3).map((n) => Number(n).toString(16).padStart(2, "0")).join("");
  const root = document.documentElement;
  const group = document.getElementById("sticky-group");
  const atTop = document.elementFromPoint(root.clientWidth / 2, 4);
  return {
    home: root.classList.contains("home-view"),
    html: hex(getComputedStyle(root).backgroundColor),
    body: hex(getComputedStyle(document.body).backgroundColor),
    group: hex(getComputedStyle(group).backgroundColor),
    metas: [...document.querySelectorAll('meta[name="theme-color"]')].map((m) => m.content),
    groupHeight: group.getBoundingClientRect().height,
    groupAtTop: !!atTop?.closest("#sticky-group"),
    greetingAtTop: !!atTop?.closest(".home-greeting"),
    greeting: (() => { const g = document.querySelector("#app .home-greeting"); return g ? hex(getComputedStyle(g).backgroundColor) : null; })(),
    appTop: document.getElementById("app").getBoundingClientRect().top + window.scrollY,
  };
}"""


def _status_colors(look):
    return [look["html"], look["body"], look["group"], *look["metas"]]


def _open_home(page, day):
    _open(page, day, "/")
    page.wait_for_selector("#app > .home")
    page.wait_for_function("() => !document.getElementById('launch-screen')")


@pytest.mark.parametrize("scheme", ["light", "dark"])
@pytest.mark.parametrize("day,season,light,dark", SEASONS)
def test_home_status_bar_candidates_are_the_home_top(browser, day, season, light, dark, scheme):
    """휴대폰의 홈에서 html과 body의 바탕색, 상단 바 묶음, theme-color가 모두 홈의 맨 위 색이다. 위쪽 안전 영역이 0이면 상단 바 묶음의 높이가
    0이고, iOS가 색을 찾는 자리(맨 위에서 4px)는 고정된 인사말 줄이 덮는다. 그 바탕색도 홈의 맨 위 색이다(이슈 #1067). 다른 화면에서는 모두
    절기의 바탕이다."""
    ctx = _context(browser, scheme, viewport=MOBILE_VIEWPORT, has_touch=True, is_mobile=True)
    page = ctx.new_page()
    top, bg = HOME_TOP[season][scheme], light if scheme == "light" else dark
    try:
        _open_home(page, day)
        look = page.evaluate(_STATUS)
        assert _status_colors(look) == [top] * 5 and look["greeting"] == top, look
        assert look["groupHeight"] == 0 and look["greetingAtTop"] and look["appTop"] == 0, look
        page.evaluate("navigate('/old_testament')")
        page.wait_for_selector(".book-list")
        look = page.evaluate(_STATUS)
        assert not look["home"] and _status_colors(look) == [bg] * 5, look
        assert look["groupAtTop"] and look["groupHeight"] > 30, look
        page.locator("#tab-bar [data-tab='home']").click()
        page.wait_for_selector("#app > .home")
        assert _status_colors(page.evaluate(_STATUS)) == [top] * 5
    finally:
        ctx.close()


def test_home_status_bar_candidates_with_the_season_background_off(browser):
    """설정 「절기에 맞춰 바탕색 적용」을 끄면 홈에서도 모두 종이 색이다(ADR-088 §3)."""
    ctx = _context(browser, viewport=MOBILE_VIEWPORT, has_touch=True, is_mobile=True)
    ctx.add_init_script("localStorage.setItem('bible-season-bg', 'false');")
    page = ctx.new_page()
    try:
        _open_home(page, "2026-12-22")
        look = page.evaluate(_STATUS)
        assert look["home"] and _status_colors(look) == [PAPER["light"]] * 5 and look["greeting"] == PAPER["light"], look
        assert look["groupHeight"] == 0 and look["greetingAtTop"] and look["appTop"] == 0, look
    finally:
        ctx.close()


def test_large_screen_home_status_bar_candidates(browser):
    """큰 화면의 홈은 상단 바가 보이고 그 높이 그대로다. 네 후보 모두 홈의 맨 위 색이다."""
    ctx = _context(browser, viewport={"width": 1280, "height": 800})
    page = ctx.new_page()
    try:
        _open_home(page, "2026-12-22")
        look = page.evaluate(_STATUS)
        assert _status_colors(look) == [HOME_TOP["advent"]["light"]] * 5, look
        assert look["groupHeight"] > 30 and look["groupAtTop"], look
        assert page.evaluate("() => getComputedStyle(document.getElementById('sticky-group')).marginBottom") == "0px"
    finally:
        ctx.close()


# 인사말 줄을 고정하기 전(#1067 전)의 휴대폰 홈: 인사말 줄이 히어로와 함께 카드(.home-top) 안에서 스크롤되고, 바탕을 칠하지 않는다. index.html의
# CSP가 페이지에 넣은 <style>을 막으므로 이 시험의 컨텍스트는 CSP를 건너뛴다(`bypass_csp`). 넣은 뒤 적용됐는지 확인한다
_UNPINNED = """() => {
  const s = document.createElement("style");
  s.textContent = `html.home-view #app { padding-top: var(--space-3) !important; }
    .home-top { display: block !important; }
    .home-greeting { position: static !important; padding-top: 0 !important; background-color: transparent !important; }
    .home-greeting::before { display: none !important; }
    .home-hero { margin-top: var(--space-3) !important; }`;
  document.head.append(s);
  return getComputedStyle(document.querySelector(".home-greeting")).position === "static";
}"""


# 두 PNG(base64)를 캔버스로 읽어, 채널 차이가 3을 넘는 화소의 수와 가장 큰 채널 차이를 낸다
_WORST_CHANNEL_DIFF = """async ([a, b]) => {
  const read = async (png) => {
    const img = new Image();
    img.src = "data:image/png;base64," + png;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    return g.getImageData(0, 0, img.width, img.height).data;
  };
  const [x, y] = [await read(a), await read(b)];
  if (x.length !== y.length) return { off: Infinity, worst: 255 };
  let worst = 0, off = 0;
  for (let p = 0; p < x.length; p += 4) {
    const d = Math.max(Math.abs(x[p] - y[p]), Math.abs(x[p + 1] - y[p + 1]), Math.abs(x[p + 2] - y[p + 2]));
    worst = Math.max(worst, d);
    if (d > 3) off++;
  }
  return { off, worst };
}"""


@pytest.mark.parametrize("scheme,season_bg,size,fonts", [
    ("light", True, {"width": 360, "height": 480}, ""),
    ("dark", True, {"width": 360, "height": 480}, ""),
    ("light", False, {"width": 360, "height": 480}, ""),
    ("light", True, {"width": 844, "height": 390}, ""),    # 가로 아이폰
    # 고른 화면 글꼴(시험에서는 받지 않아 대체 글꼴로 그린다, ADR-101)과 가장 큰 글자: 줄의 높이가 달라도 바탕은 화면 맨 위에서 잰다
    ("light", True, {"width": 390, "height": 600}, "localStorage.setItem('bible-ui-font', 'pretendard'); localStorage.setItem('bible-font-size', '24');"),
])
def test_pinned_greeting_row_looks_the_same_at_the_top(browser, scheme, season_bg, size, fonts):
    """맨 위에서는 고정한 인사말 줄이 고정하기 전과 똑같아 보인다. 줄의 바탕이 그 아래의 홈 바탕과 이어져 띠가 없고, 히어로와 카드의 자리도
    그대로다(이슈 #1067)."""
    ctx = _context(browser, scheme, viewport=size, has_touch=True, is_mobile=True, bypass_csp=True)
    ctx.add_init_script("localStorage.setItem('bible-last-read', JSON.stringify({ bookId: 'john', chapter: 3, verse: 16 }));" + fonts)
    if not season_bg:
        ctx.add_init_script("localStorage.setItem('bible-season-bg', 'false');")
    page = ctx.new_page()
    frames = "() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))"
    try:
        _open_home(page, "2026-12-22")
        page.wait_for_function("() => document.fonts.status === 'loaded'", timeout=15_000)
        page.wait_for_timeout(500)
        pinned = base64.b64encode(page.screenshot(animations="disabled")).decode()
        assert page.evaluate(_UNPINNED), "고정하기 전의 CSS가 적용되지 않았다"
        page.evaluate(frames)
        before = base64.b64encode(page.screenshot(animations="disabled")).decode()
        # 그라디언트를 그리는 상자가 달라 디더링으로 채널마다 1-2씩 다를 수 있다. 고정한 줄은 따로 합성되어, 소수 자리에 선 프로필 단추의
        # 채운 아이콘(Phosphor user, ADR-108) 가장자리 화소 몇 개가 조금 다르게 칠해질 수 있다(글자 24, 폭 390에서 한 화소가 6 차이, 2026-12-25).
        # 띠나 자리의 차이는 수백 화소가 크게 다르다
        diff = page.evaluate(_WORST_CHANNEL_DIFF, [pinned, before])
        assert diff["off"] <= 8 and diff["worst"] <= 24, diff
    finally:
        ctx.close()


# 읽던 위치와 북마크가 찬 홈처럼 홈이 스크롤되게, 홈 끝에 빈 칸을 더한다(CSP는 CSSOM으로 넣은 style을 막지 않는다)
_TALL_HOME = """() => { const d = document.createElement("div"); d.style.height = "1500px"; document.querySelector("#app .home").append(d); }"""


@pytest.mark.parametrize("scheme", ["light", "dark"])
@pytest.mark.parametrize("size,inset", [(MOBILE_VIEWPORT, 0), (MOBILE_VIEWPORT, 59), ({"width": 320, "height": 568}, 0), ({"width": 844, "height": 390}, 0)])
@pytest.mark.only_browser("chromium")
def test_greeting_row_stays_under_the_status_bar(browser, scheme, size, inset):
    """휴대폰의 홈을 내려도 인사말 줄은 상단 바 묶음(상태 표시줄 자리) 바로 아래에 그대로 있고, 프로필 단추를 누를 수 있다. 내리면 줄 아래에
    다른 화면의 상단 바와 같은 그림자가 생기고 선은 없다. 내용은 줄 아래로 지나간다(이슈 #1067)."""
    ctx = _context(browser, scheme, viewport=size, has_touch=True, is_mobile=True)
    ctx.add_init_script("localStorage.setItem('bible-last-read', JSON.stringify({ bookId: 'john', chapter: 3, verse: 16 }));")
    page = ctx.new_page()
    emulate_status_bar(page, inset)
    look = """() => { const g = document.querySelector('#app .home-greeting'), r = g.getBoundingClientRect(), b = g.querySelector('.profile-btn').getBoundingClientRect();
      const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
      return { top: r.top, bar: document.getElementById('sticky-group').getBoundingClientRect().bottom, height: r.height,
               button: !!hit?.closest('.profile-btn'), shadow: getComputedStyle(g, '::before').boxShadow !== 'none',
               line: getComputedStyle(g).borderBottomWidth,
               sides: [4, innerWidth - 4].map((x) => !!document.elementFromPoint(x, r.top + r.height / 2)?.closest('.home-greeting')), full: (() => { const s = getComputedStyle(g, '::before'); return parseFloat(s.left) <= -16 && parseFloat(s.right) <= -16; })() }; }"""
    try:
        _open_home(page, "2026-12-22")
        page.evaluate(_TALL_HOME)
        rest = page.evaluate(look)
        assert abs(rest["top"] - rest["bar"]) < 0.5 and abs(rest["bar"] - inset) < 0.5 and rest["button"] and not rest["shadow"], rest
        assert rest["line"] == "0px" and rest["full"], rest
        if size["height"] < size["width"]:
            assert rest["height"] <= 60, rest   # 가로 아이폰에서도 줄은 화면의 16% 안팎이다
        page.evaluate("() => window.scrollTo({ top: 300, behavior: 'instant' })")
        page.wait_for_timeout(400)
        assert page.evaluate("() => window.scrollY") > 0
        scrolled = page.evaluate(look)
        assert abs(scrolled["top"] - scrolled["bar"]) < 0.5 and scrolled["button"] and scrolled["shadow"], scrolled
        assert scrolled["sides"] == [True, True], scrolled   # 줄 양옆을 눌러도 그 아래로 지나가는 카드에 가지 않는다
    finally:
        ctx.close()


def test_large_screen_greeting_row_scrolls_with_the_home(browser):
    """큰 화면의 홈은 바꾸지 않는다. 인사말 줄은 히어로의 카드 안에서 홈과 함께 스크롤하고 바탕을 칠하지 않는다(이슈 #1067)."""
    ctx = _context(browser, viewport={"width": 1280, "height": 800})
    page = ctx.new_page()
    try:
        _open_home(page, "2026-12-22")
        look = page.evaluate("""() => { const g = document.querySelector('#app .home-greeting');
          return { position: getComputedStyle(g).position, before: getComputedStyle(g, '::before').content, inCard: !!g.closest('.home-top'),
                   card: getComputedStyle(document.querySelector('.home-top')).display }; }""")
        assert look == {"position": "static", "before": "none", "inCard": True, "card": "block"}, look
    finally:
        ctx.close()


def test_profile_menu_stays_open_while_the_home_scrolls(browser):
    """휴대폰 홈의 프로필 단추는 고정되어 있어, 메뉴를 연 채 홈을 내려도 메뉴는 단추 아래에 열려 있다(이슈 #1067). 전에는 단추가 홈과 함께
    올라가 메뉴를 닫았다."""
    ctx = _context(browser, viewport=MOBILE_VIEWPORT, has_touch=True, is_mobile=True)
    ctx.add_init_script("localStorage.setItem('bible-last-read', JSON.stringify({ bookId: 'john', chapter: 3, verse: 16 }));")
    page = ctx.new_page()
    try:
        _open_home(page, "2026-12-22")
        page.evaluate(_TALL_HOME)
        page.locator("#app .home-greeting .profile-btn").click()
        page.wait_for_selector("#profile-menu:not([hidden])")
        under = "() => document.getElementById('profile-menu').getBoundingClientRect().top - document.querySelector('#app .profile-btn').getBoundingClientRect().bottom"
        gap = page.evaluate(under)
        page.mouse.wheel(0, 300)
        page.wait_for_timeout(400)
        assert page.evaluate("() => window.scrollY") > 0
        assert page.locator("#profile-menu").is_visible()
        assert abs(page.evaluate(under) - gap) < 1
    finally:
        ctx.close()


def test_screen_diagnostic_keeps_the_home_colors(browser):
    """화면 진단 보고서는 설정 화면에서 만들므로 홈을 마지막으로 그린 때의 값(`lastHome`)을 따로 담는다(이슈 #1024, 로컬은 디버그 모드가 켜져 있다)."""
    ctx = _context(browser, viewport=MOBILE_VIEWPORT, has_touch=True, is_mobile=True)
    page = ctx.new_page()
    try:
        _open_home(page, "2026-12-22")
        page.evaluate("() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))")
        page.evaluate("navigate('/settings')")
        page.wait_for_selector(".settings-view")
        report = page.evaluate("() => window.viewportDiag.report()")
        now = json.loads(report.split("\n", 1)[1].split("\n변화 기록", 1)[0])
        assert now["homeView"] is False
        home = now["lastHome"]
        assert home["htmlBackground"] == home["bodyBackground"] == home["stickyGroupBackground"] == "rgb(216, 214, 242)", home
        # 위쪽 안전 영역이 0이라 상단 바 묶음의 높이가 0이고, 맨 위 가운데는 고정된 인사말 줄이다(이슈 #1067)
        assert home["themeColor"] == ["#d8d6f2", "#d8d6f2"] and home["stickyGroupHeight"] == 0, home
        assert home["top"].startswith("div.home-greeting"), home
        assert now["statusColors"]["htmlBackground"] == "rgb(241, 239, 244)"
    finally:
        ctx.close()


_THEME_LOG = """
window.__themeLog = [];
new MutationObserver((ms) => {
  for (const m of ms) if (m.target.nodeName === "META" && m.target.name === "theme-color") window.__themeLog.push(m.target.content);
}).observe(document, { subtree: true, attributes: true, attributeFilter: ["content"] });
"""


@pytest.mark.parametrize("scheme", ["light", "dark"])
def test_home_launch_goes_straight_to_the_home_top(browser, scheme):
    """홈으로 시작하면 theme-color가 시작 화면의 색에서 홈의 맨 위 색으로 바로 간다. 절기의 바탕을 거치지 않는다. 처음 열 때(종이 색)와
    시작 화면의 색을 저장한 뒤 모두 같다. 다른 화면으로 시작하면 시작 화면이 사라질 때 절기의 바탕으로 바뀐다."""
    ctx = _context(browser, scheme, viewport=MOBILE_VIEWPORT, service_workers="block")
    ctx.add_init_script(_THEME_LOG)
    page = ctx.new_page()
    top, bg = HOME_TOP["advent"][scheme], SEASONS[0][2 if scheme == "light" else 3]
    try:
        _open_home(page, "2026-12-22")
        log = page.evaluate("() => window.__themeLog")
        assert bg not in log and log[-1] == top, log
        page.wait_for_function("() => localStorage.getItem('bible-launch-palette') !== null")
        _open_home(page, "2026-12-22")
        log = page.evaluate("() => window.__themeLog")
        assert set(log) == {top}, log
        _open(page, "2026-12-22", "/john/3")
        log = page.evaluate("() => window.__themeLog")
        assert set(log) == {top, bg} and log[-1] == bg, log   # 시작 화면 동안은 저장한 홈의 맨 위 색이다
    finally:
        ctx.close()


def test_status_bar_candidates_change_together_in_one_frame(browser):
    """홈과 다른 화면을 오갈 때 프레임마다 네 후보가 함께 바뀐다. 한 프레임이라도 홈인데 절기의 바탕이거나, 다른 화면인데 홈의 맨 위 색인
    후보가 없다(그리기 전에 바꾼다, routing.js `setHomeView`)."""
    ctx = _context(browser, viewport=MOBILE_VIEWPORT, has_touch=True, is_mobile=True)
    page = ctx.new_page()
    try:
        _open_home(page, "2026-12-22")
        page.evaluate("""() => {
          window.__frames = [];
          const look = LOOK;
          const tick = () => { window.__frames.push(look()); window.__framesId = requestAnimationFrame(tick); };
          tick();
        }""".replace("LOOK", _STATUS))
        page.evaluate("navigate('/old_testament')")
        page.wait_for_selector(".book-list")
        page.locator("#tab-bar [data-tab='home']").click()
        page.wait_for_selector("#app > .home")
        page.evaluate("() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))")
        frames = page.evaluate("() => { cancelAnimationFrame(window.__framesId); return window.__frames; }")
        assert any(not f["home"] for f in frames) and frames[-1]["home"]
        for f in frames:
            want = HOME_TOP["advent"]["light"] if f["home"] else "#f1eff4"
            assert _status_colors(f) == [want] * 5, f
    finally:
        ctx.close()
