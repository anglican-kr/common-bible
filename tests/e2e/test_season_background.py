"""E2E: 절기 바탕색(ADR-088) — 절기마다의 바탕과 theme-color, 설정 「절기에 맞춰 바탕색 적용」, 다시 열 때의 시작 화면 색, 앱을 켜 둔 채 절기가 바뀐 날,
시트와 팝오버의 바탕(이슈 #1037), 없앤 설정 「색상」의 저장된 값, 홈의 상태 표시줄 자리가 될 수 있는 색(이슈 #1024)과 시작할 때 theme-color의 차례.

색 값은 css/style.css와 DESIGN.md §2의 표다. 대비와 두 곳의 값이 같은지는 tests/unit/style.test.js가 본다.
"""
import base64
import json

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


# 고정 그라디언트(이슈 #1049)를 깔지 않는 화면. 바탕, 제목 표시줄, theme-color가 절기의 옅은 색 한 가지다
FLAT = "/calendar"


@pytest.mark.parametrize("scheme", ["light", "dark"])
@pytest.mark.parametrize("day,season,light,dark", SEASONS)
def test_background_follows_the_season(browser, day, season, light, dark, scheme):
    """화면, 제목 표시줄, theme-color가 그 절기의 옅은 색 한 가지다(ADR-088 §1). 고정 그라디언트를 깐 화면은 아래에서 따로 본다."""
    ctx = _context(browser, scheme)
    page = ctx.new_page()
    try:
        _open(page, day, FLAT)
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
        _open(page, "2026-12-24", FLAT)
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


def test_popovers_menus_and_dialogs_stay_on_paper(browser):
    """프로필 메뉴, 큰 화면의 장 고르기 팝오버, 대화상자의 바탕은 절기와 상관없는 종이 색이다. 작은 화면의 장 고르기 패널은 제목 표시줄과
    이어지는 면이라 절기의 바탕이고, 큰 화면의 떠 있는 오른쪽 패널은 시트와 같은 절기의 바탕이다(ADR-088 §1, ADR-097 §3)."""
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
        for size, popover, panel in ((MOBILE_VIEWPORT, advent, None), ({"width": 1280, "height": 800}, PAPER["light"], advent)):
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
          return ["#tab-bar", "#tab-search", "#audio-bar", "#verse-select-bar"].map((sel) => {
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
    # 절기 바탕색을 끈다. 고정 그라디언트를 깐 장 화면은 루브릭 색을 조금 짙게 한다(이슈 #1049)
    ctx.add_init_script(CLEAR_APP_STORAGE + "localStorage.setItem('bible-color-scheme', 'green'); localStorage.setItem('bible-season-bg', 'false');")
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
    """휴대폰의 홈에서 html과 body의 바탕색, 상단 바 묶음, theme-color가 모두 홈의 맨 위 색이다. 상단 바 묶음은 위쪽 안전 영역이 0이어도
    8px 높이로 iOS가 색을 찾는 자리(맨 위에서 4px)를 덮고, 내용의 자리는 그대로다. 다른 화면에서는 모두 절기의 바탕이다."""
    ctx = _context(browser, scheme, viewport=MOBILE_VIEWPORT, has_touch=True, is_mobile=True)
    page = ctx.new_page()
    top, bg = HOME_TOP[season][scheme], light if scheme == "light" else dark
    try:
        _open_home(page, day)
        look = page.evaluate(_STATUS)
        assert _status_colors(look) == [top] * 5, look
        assert look["groupHeight"] == 8 and look["groupAtTop"] and look["appTop"] == 0, look
        page.evaluate("navigate('/calendar')")
        page.wait_for_selector(".calendar")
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
        assert look["home"] and _status_colors(look) == [PAPER["light"]] * 5, look
        assert look["groupHeight"] == 8 and look["groupAtTop"] and look["appTop"] == 0, look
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


# 이번 변경 전의 홈: 바탕색은 절기의 바탕, 상단 바 묶음은 위 여백만큼의 높이. index.html의 CSP가 페이지에 넣은 <style>을 막으므로 이 시험의
# 컨텍스트는 CSP를 건너뛴다(`bypass_csp`). 넣은 뒤 적용됐는지 확인한다
_BEFORE = """() => {
  const s = document.createElement("style");
  s.textContent = `html.home-view.launch-done { background: var(--bg) !important; }
    html.home-view[data-season] body { background-color: var(--bg) !important; }
    html.home-view #sticky-group { min-height: 0 !important; margin-bottom: 0 !important; }`;
  document.head.append(s);
  const root = getComputedStyle(document.documentElement);
  return root.backgroundColor === getComputedStyle(document.body).backgroundColor
    && getComputedStyle(document.getElementById("sticky-group")).minHeight === "0px";
}"""


@pytest.mark.parametrize("scheme,season_bg,size,touch,scrolls", [
    ("light", True, {"width": 360, "height": 480}, True, True),
    ("dark", True, {"width": 360, "height": 480}, True, True),
    ("light", False, {"width": 360, "height": 480}, True, True),
    ("light", True, {"width": 844, "height": 390}, True, True),    # 가로 아이폰: 띠가 없다
    ("light", True, {"width": 390, "height": 1400}, True, False),  # 내용이 화면보다 짧다
    ("light", True, {"width": 1280, "height": 800}, False, False),
])
def test_home_looks_the_same_as_before(browser, scheme, season_bg, size, touch, scrolls):
    """바꾼 바탕색은 보이지 않는다. 맨 위와 맨 아래로 스크롤한 홈의 화면(탭 바 둘레와 화면 아래 끝 포함)이 이번 변경 전의 CSS와 같다.
    세로 터치 기기에서 늘린 상단 바 묶음의 8px는 홈의 맨 위 색이라 맨 위의 8px 줄만 견주지 않는다."""
    ctx = _context(browser, scheme, viewport=size, has_touch=touch, is_mobile=touch, bypass_csp=True)
    # 읽던 위치의 카드가 있어야 휴대폰의 홈이 스크롤된다
    ctx.add_init_script("localStorage.setItem('bible-last-read', JSON.stringify({ bookId: 'john', chapter: 3, verse: 16 }));")
    if not season_bg:
        ctx.add_init_script("localStorage.setItem('bible-season-bg', 'false');")
    page = ctx.new_page()
    band = 8 if touch and size["height"] > size["width"] else 0
    clip = {"x": 0, "y": band, "width": size["width"], "height": size["height"] - band}
    frames = "() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))"
    try:
        _open_home(page, "2026-12-22")
        page.wait_for_function("() => document.fonts.status === 'loaded'", timeout=15_000)
        page.wait_for_timeout(500)
        if size["width"] < 700:
            assert page.evaluate("() => document.getElementById('sticky-group').getBoundingClientRect().height") == band
        assert page.evaluate("() => document.documentElement.scrollHeight > innerHeight + 40") == scrolls
        shots = []
        for before in (False, True):
            if before:
                assert page.evaluate(_BEFORE), "변경 전의 CSS가 적용되지 않았다"
            for y in ("0", "document.documentElement.scrollHeight"):
                page.evaluate(f"() => window.scrollTo({{ top: {y}, behavior: 'instant' }})")
                page.evaluate(frames)
                shots.append(page.screenshot(clip=clip, animations="disabled"))
        assert shots[0] == shots[2], "맨 위"
        assert shots[1] == shots[3], "맨 아래"
    finally:
        ctx.close()


@pytest.mark.parametrize("size,touch", [({"width": 844, "height": 390}, True), (MOBILE_VIEWPORT, False)])
def test_home_band_only_on_portrait_touch_screens(browser, size, touch):
    """8px 띠는 상태 표시줄이 있는 세로의 터치 기기에만 둔다. 가로 아이폰(상태 표시줄을 숨긴다)과 마우스로 쓰는 좁은 창에서는 상단 바 묶음의
    높이가 위 여백 그대로(0)다. 네 후보의 색은 같다."""
    ctx = _context(browser, viewport=size, has_touch=touch, is_mobile=touch)
    page = ctx.new_page()
    try:
        _open_home(page, "2026-12-22")
        look = page.evaluate(_STATUS)
        assert look["groupHeight"] == 0 and look["appTop"] == 0, look
        assert _status_colors(look) == [HOME_TOP["advent"]["light"]] * 5, look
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
        assert home["themeColor"] == ["#d8d6f2", "#d8d6f2"] and home["stickyGroupHeight"] == 8, home
        assert home["top"].startswith("div#sticky-group"), home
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
        _open(page, "2026-12-22", FLAT)
        log = page.evaluate("() => window.__themeLog")
        assert set(log) == {top, bg} and log[-1] == bg, log   # 시작 화면 동안은 저장한 홈의 맨 위 색이다
        # 고정 그라디언트를 깐 화면(이슈 #1049)은 상태 표시줄 자리가 홈의 맨 위 색이라 바뀌지 않는다
        _open(page, "2026-12-22", "/john/3")
        log = page.evaluate("() => window.__themeLog")
        assert set(log) == {top}, log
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
        page.evaluate("navigate('/calendar')")
        page.wait_for_selector(".calendar")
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


# ── 화면에 고정한 절기 그라디언트(시험, 이슈 #1049, ADR-088 §1) ──
# 성서 목록, 책의 장 목록, 장, 머리말, 전례독서(예식문 포함)의 바탕에 홈과 같은 그라디언트를 화면에 고정해 깐다. 상태 표시줄 자리가 될 수 있는
# 색(html의 바탕색, 상단 바 묶음, theme-color)은 홈처럼 홈의 맨 위 색이고, body는 투명해 층이 보인다.

WASH_SCREENS = [
    ("/old_testament", ".book-list"),
    ("/mark", ".chapter-grid, .chapter-list, #app a[href^='/mark/']"),
    ("/mark/3", ".verse-num"),
    ("/sir/prologue", "#app p"),
    ("/lectionary/2026-12-22", ".lect-date-label"),
    ("/lectionary/2026-12-22?office=evening&rite=1", ".lect-date-label"),
]
FLAT_SCREENS = [("/calendar", ".calendar"), ("/search?q=%EC%82%AC%EB%9E%91", ".search-pick-btn"), ("/settings", "#app .settings-view, #app [role='switch']")]

_WASH = """() => {
  const hex = (rgb) => rgb === "rgba(0, 0, 0, 0)" ? "transparent" : "#" + rgb.match(/\\d+/g).slice(0, 3).map((n) => Number(n).toString(16).padStart(2, "0")).join("");
  const root = document.documentElement;
  const layer = getComputedStyle(document.body, "::after");
  const atTop = document.elementFromPoint(root.clientWidth / 2, 4);
  return {
    wash: root.classList.contains("season-wash"),
    html: hex(getComputedStyle(root).backgroundColor),
    body: hex(getComputedStyle(document.body).backgroundColor),
    group: hex(getComputedStyle(document.getElementById("sticky-group")).backgroundColor),
    header: hex(getComputedStyle(document.getElementById("app-header")).backgroundColor),
    metas: [...document.querySelectorAll('meta[name="theme-color"]')].map((m) => m.content),
    layer: layer.content !== "none" && layer.position === "fixed" && layer.backgroundImage.startsWith("linear-gradient")
      && Math.round(parseFloat(layer.height)) === innerHeight && layer.top === "0px" && layer.zIndex === "-1",
    groupAtTop: !!atTop?.closest("#sticky-group"),
  };
}"""


def _wait_drawn(page, path, ready):
    page.evaluate(f"navigate({path!r})")
    page.wait_for_selector(ready, timeout=20_000)


@pytest.mark.parametrize("scheme", ["light", "dark"])
@pytest.mark.parametrize("day,season,light,dark", SEASONS)
def test_reading_screens_lay_the_fixed_gradient(browser, day, season, light, dark, scheme):
    """대상 화면마다 화면에 고정한 층이 있고, html의 바탕색, 상단 바 묶음, theme-color가 홈의 맨 위 색이다. body는 투명하다. 대상이 아닌 화면은
    절기의 바탕 한 가지다. 화면을 옮기는 순간(그리기를 기다리기 전) theme-color가 이미 새 화면의 색이다(이슈 #1049)."""
    ctx = _context(browser, scheme, viewport=MOBILE_VIEWPORT, has_touch=True, is_mobile=True)
    page = ctx.new_page()
    top, bg = HOME_TOP[season][scheme], light if scheme == "light" else dark
    now = """(path) => { navigate(path); return [...document.querySelectorAll('meta[name="theme-color"]')].map((m) => m.content); }"""
    try:
        _open(page, day, "/")
        for path, ready in WASH_SCREENS:
            _wait_drawn(page, path, ready)
            look = page.evaluate(_WASH)
            assert look == {"wash": True, "html": top, "body": "transparent", "group": top, "header": top, "metas": [top, top], "layer": True, "groupAtTop": True}, (path, look)
        for path, ready in FLAT_SCREENS:
            _wait_drawn(page, path, ready)
            look = page.evaluate(_WASH)
            assert look == {"wash": False, "html": bg, "body": bg, "group": bg, "header": bg, "metas": [bg, bg], "layer": False, "groupAtTop": True}, (path, look)
        # 홈, 대상, 대상이 아닌 화면을 오가는 순간의 theme-color
        for path, color in (("/mark/3", top), ("/calendar", bg), ("/old_testament", top), ("/", top), ("/calendar", bg), ("/", top)):
            assert page.evaluate(now, path) == [color, color], path
    finally:
        ctx.close()


@pytest.mark.parametrize("scheme", ["light", "dark"])
def test_fixed_gradient_is_off_with_the_season_background_off(browser, scheme):
    """설정 「절기 바탕색」을 끄면 대상 화면도 지금처럼 종이 색 한 가지이고 층이 없다(ADR-088 §3)."""
    ctx = _context(browser, scheme, viewport=MOBILE_VIEWPORT, has_touch=True, is_mobile=True)
    ctx.add_init_script("localStorage.setItem('bible-season-bg', 'false');")
    page = ctx.new_page()
    paper = PAPER[scheme]
    try:
        _open(page, "2026-12-22", "/")
        for path, ready in WASH_SCREENS:
            _wait_drawn(page, path, ready)
            look = page.evaluate(_WASH)
            assert look == {"wash": True, "html": paper, "body": paper, "group": paper, "header": paper, "metas": [paper, paper], "layer": False, "groupAtTop": True}, (path, look)
    finally:
        ctx.close()


# 찍은 그림(PNG, 화소 비율 1)에서 점들의 색을 읽는다
_PIXELS = """async ([png, points]) => {
  const img = new Image();
  img.src = "data:image/png;base64," + png;
  await img.decode();
  const c = document.createElement("canvas");
  c.width = img.width;
  c.height = img.height;
  const g = c.getContext("2d");
  g.drawImage(img, 0, 0);
  return points.map(([x, y]) => [...g.getImageData(x, y, 1, 1).data.slice(0, 3)]);
}"""
# 화면에 고정한 층만 보이게 그 위의 것을 모두 숨기거나 되돌린다. CSP가 페이지에 넣는 <style>을 막으므로 요소의 style 속성(CSSOM)으로 숨긴다
_BARE = """(on) => {
  for (const el of document.querySelectorAll("#sticky-group, #app, .drop-panel, .drop-backing, #tab-dock, #audio-bar, #reading-progress")) {
    if (on) el.style.setProperty("visibility", "hidden", "important");
    else el.style.removeProperty("visibility");
  }
}"""


def _pixels(page, points):
    png = base64.b64encode(page.screenshot(animations="disabled")).decode()
    return page.evaluate(_PIXELS, [png, [[round(x), round(y)] for x, y in points]])


def _against_layer(page, points):
    """점마다 화면에 보이는 색과 같은 자리의 고정 층의 색."""
    shown = _pixels(page, points)
    page.evaluate(_BARE, True)
    try:
        bare = _pixels(page, points)
    finally:
        page.evaluate(_BARE, False)
    return list(zip(shown, bare))


def _seamless(a, b, slack=2):
    return max(abs(x - y) for x, y in zip(a, b)) <= slack


@pytest.mark.parametrize("scheme", ["light", "dark"])
@pytest.mark.parametrize("size", [MOBILE_VIEWPORT, {"width": 320, "height": 568}, {"width": 844, "height": 390}, {"width": 1280, "height": 800}])
def test_tab_rows_and_drop_panels_have_no_band(browser, scheme, size):
    """제목 표시줄, 그 아래의 탭 줄(성서 목록의 구분 탭, 전례독서의 기도 탭), 작은 화면의 내려오는 패널(장 고르기, 달력)은 화면에 고정한 층의 그
    높이의 색과 같아 띠가 없다. 화면 왼쪽 끝(글자가 없는 자리)에서 그 면의 색을 같은 자리의 층의 색과 비교한다. 스크롤해 본문이 탭 줄 아래를
    지나가도 같다. 스크롤한 동안 탭 줄의 그림자는 줄 바깥에 드리워 비교하지 않는다(이슈 #1049)."""
    small = size["width"] < 700 or size["height"] < 600
    ctx = _context(browser, scheme, viewport=size, has_touch=small, is_mobile=small)
    page = ctx.new_page()
    rect = "(sel) => { const r = document.querySelector(sel).getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; }"
    try:
        _open(page, "2026-12-22", "/old_testament")
        page.wait_for_selector(".book-list")
        page.wait_for_selector("#launch-screen", state="detached", timeout=5_000)
        for path, slot, ready in (("/old_testament", "#division-tabs-slot", ".book-list"), ("/lectionary/2026-12-22", "#lect-tabs-slot", ".lect-date-label")):
            _wait_drawn(page, path, ready)
            for scroll in (0, 400):
                page.evaluate(f"() => window.scrollTo({{ top: {scroll}, behavior: 'instant' }})")
                page.wait_for_timeout(100)
                r = page.evaluate(rect, slot)
                for where, (shown, bare) in zip(("제목 표시줄", "탭 줄 위", "탭 줄 아래"), _against_layer(page, [(2, 6), (2, r["top"] + 2), (2, r["bottom"] - 3)])):
                    assert _seamless(shown, bare), (path, scroll, where, shown, bare)
        if not small:
            return
        # 장 고르기 패널: 제목 표시줄 아래로 내려와 그 높이의 그라디언트와 같다
        _wait_drawn(page, "/mark/3", ".verse-num")
        page.locator("#page-title .title-picker-btn").click()
        page.locator(".chapter-popover").wait_for(state="visible")
        page.wait_for_timeout(400)
        r = page.evaluate(rect, ".chapter-popover")
        for where, (shown, bare) in zip(("장 고르기 위", "장 고르기 아래"), _against_layer(page, [(2, r["top"] + 2), (2, r["bottom"] - 4)])):
            assert _seamless(shown, bare), (where, shown, bare)
        page.keyboard.press("Escape")
        page.locator(".chapter-popover").wait_for(state="hidden")
        # 전례독서의 달력: 패널이 기도 탭을 밀어 낸다. 패널과 밀려난 탭 줄이 모두 그 높이의 색이다
        _wait_drawn(page, "/lectionary/2026-12-22", ".lect-date-label")
        page.locator("#page-title .lect-bar-end button").first.click()
        page.locator(".cal-picker.drop-panel").wait_for(state="visible")
        page.wait_for_timeout(500)
        panel, slot = page.evaluate(rect, ".cal-picker.drop-panel"), page.evaluate(rect, "#lect-tabs-slot")
        points = [(2, panel["top"] + 2), (2, slot["top"] - 4), (2, slot["top"] + 2), (2, slot["bottom"] - 3)]
        for where, (shown, bare) in zip(("달력 위", "달력 아래", "밀려난 탭 줄 위", "밀려난 탭 줄 아래"), _against_layer(page, points)):
            assert _seamless(shown, bare), (where, shown, bare)
    finally:
        ctx.close()


@pytest.mark.parametrize("scheme", ["light", "dark"])
def test_fixed_gradient_stays_put_while_scrolling(browser, scheme):
    """층은 화면에 고정되어 스크롤해도 같은 자리의 색이 같다. 화면의 위쪽과 아래쪽에서 맨 위와 스크롤한 뒤의 색이 같다. 스크롤하면 상단 바
    아래에 그림자가 생기므로 그 아래(40px)부터 본다(이슈 #1049)."""
    ctx = _context(browser, scheme, viewport=MOBILE_VIEWPORT, has_touch=True, is_mobile=True)
    page = ctx.new_page()
    try:
        _open(page, "2026-12-22", "/mark/3")
        page.wait_for_selector("#launch-screen", state="detached", timeout=5_000)
        bar = page.evaluate("() => document.getElementById('sticky-group').getBoundingClientRect().bottom")
        points = [(2, bar + 40), (2, 300), (2, 700)]
        first = _pixels(page, points)
        page.evaluate("() => window.scrollTo({ top: 1200, behavior: 'instant' })")
        page.wait_for_timeout(100)
        assert _pixels(page, points) == first
        # 그라디언트가 실제로 보인다: 위쪽과 아래쪽의 색이 다르다
        assert first[0] != first[2]
    finally:
        ctx.close()


@pytest.mark.parametrize("scheme", ["light", "dark"])
def test_fixed_gradient_follows_the_visible_screen_when_ios_shifts_it(browser, scheme):
    """iOS가 보이는 영역만 스크롤하는 동안(known-issues §88) bars.js가 붙이는 `vv-shifted`와 `--vv-shift`로 상단 바 묶음이 내려가면 층도 같이
    내려, 묶음의 맨 아래와 그 바로 아래의 층이 같은 색이다(이슈 #1049)."""
    ctx = _context(browser, scheme, viewport=MOBILE_VIEWPORT, has_touch=True, is_mobile=True)
    page = ctx.new_page()
    try:
        _open(page, "2026-12-22", "/old_testament")
        page.wait_for_selector(".book-list")
        page.wait_for_selector("#launch-screen", state="detached", timeout=5_000)
        page.evaluate("() => { const r = document.documentElement; r.style.setProperty('--vv-shift', '200px'); r.classList.add('vv-shifted'); }")
        page.wait_for_timeout(100)
        bottom = page.evaluate("() => document.getElementById('sticky-group').getBoundingClientRect().bottom")
        (above, _), (_, below) = _against_layer(page, [(2, bottom - 3), (2, bottom + 3)])
        assert _seamless(above, below, slack=3), (above, below)
    finally:
        ctx.close()


# 화면의 바탕이 아니라 선의 색이 바탕보다 어두운지(다크는 밝은지) 본다. 밝기는 사람 눈의 비중(WCAG 상대 휘도의 계수)으로 셈한다
def _luma(rgb):
    return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]


@pytest.mark.parametrize("scheme", ["light", "dark"])
@pytest.mark.parametrize("day,season,light,dark", SEASONS)
def test_bar_lines_stand_out_from_the_gradient(browser, day, season, light, dark, scheme):
    """작은 화면의 제목 표시줄 아래에는 선이 없다. 큰 화면의 상단 바와 제목 줄 사이, 제목 줄 아래, 탭 줄 아래의 선은 본문 색을 섞은 색(--hairline)이라
    절기의 그라디언트 맨 위 색 위에서도 바탕보다 어둡다(다크는 밝다). 전에는 --border가 대림과 사순의 맨 위 색보다 밝아 긁힌 자국처럼 보였다
    (사용자 의견 2026-12-23, 이슈 #1049)."""
    ctx = _context(browser, scheme, viewport=MOBILE_VIEWPORT, has_touch=True, is_mobile=True)
    page = ctx.new_page()
    try:
        _open(page, day, "/mark/2")
        page.wait_for_selector(".verse-num")
        assert page.evaluate("() => getComputedStyle(document.getElementById('app-header'), '::after').content") == "none"
    finally:
        ctx.close()
    ctx = _context(browser, scheme, viewport={"width": 1280, "height": 800})
    page = ctx.new_page()
    try:
        _open(page, day, "/lectionary/2026-12-22")
        page.wait_for_selector(".lect-date-label")
        page.wait_for_selector("#launch-screen", state="detached", timeout=5_000)
        ys = page.evaluate("""() => { const t = document.getElementById('page-title').getBoundingClientRect();
          const h = document.getElementById('app-header').getBoundingClientRect(), s = document.getElementById('lect-tabs-slot').getBoundingClientRect();
          return [t.top, h.bottom - 1, s.bottom - 1]; }""")
        x = 640
        for where, y in zip(("제목 줄 위", "제목 줄 아래", "탭 줄 아래"), ys):
            (line, _), (_, bare) = _against_layer(page, [(x, y), (x, y)])
            darker = _luma(line) < _luma(bare)
            assert darker == (scheme == "light") and abs(_luma(line) - _luma(bare)) >= 8, (where, line, bare)
    finally:
        ctx.close()
