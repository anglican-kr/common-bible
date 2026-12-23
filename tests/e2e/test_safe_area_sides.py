"""E2E: 가로로 든 iPhone의 좌우 안전 영역에 화면 아래의 막대, 알림, 북마크 시트가 놓이지 않는다(known-issues §60).

하단 탭 바와 오디오 바는 양 끝을 본문 글자가 시작하고 끝나는 선에 맞춘다(`--dock-left`, `--dock-right`,
ADR-030 §1). 아래 안전 영역이 있는 휴대폰에서는 화면 끝에서 적어도 18px이다(`--dock-edge`, ADR-088 §7). 본문 칸이 안전 영역 밖에
있으므로 막대도 그 밖에 있다. 알림 묶음과 북마크 시트는 가운데에 있어, 넓은 쪽 안전
영역의 두 배를 뺀 폭 안에 있다. 가로의 오디오 바가 좁아 컨트롤이 다 들어가지 않으면 시간 표시를 숨긴다(ADR-030 §5 「가로
모드」). 안전 영역은 Chromium의 개발자 프로토콜로 흉내 낸다(`conftest.emulate_side_safe_areas`). 실제 iPhone이 아니다.
"""
import pytest

from .conftest import BASE_URL, CLEAR_APP_STORAGE, IPHONE_UA, emulate_side_safe_areas

LANDSCAPE_IPHONE = {"width": 874, "height": 402}  # iPhone 17의 앱 화면
EDGE = 16  # --space-4

# An empty mp3 body fires 'error', which tears the audio bar down; drop that listener so the bar stays
# (the same mock as test_audio_controls.py).
_KEEP_AUDIO_BAR = """
(() => {
  const add = HTMLAudioElement.prototype.addEventListener;
  HTMLAudioElement.prototype.addEventListener = function (type, listener, opts) {
    if (type === 'error') return;
    return add.call(this, type, listener, opts);
  };
})();
"""

LONG_NOTICE = ("연결은 해제했지만 Drive의 동기화 파일은 삭제하지 못했습니다. 다시 연결한 뒤 ‘파일도 삭제’를 눌러 주세요. "
               "연결은 해제했지만 Drive의 동기화 파일은 삭제하지 못했습니다.")


def _ctx(browser, viewport, font=18, storage=""):
    ctx = browser.new_context(viewport=viewport, is_mobile=True, has_touch=True, user_agent=IPHONE_UA)
    # One script: Playwright does not order separate init scripts, and this one must run after the wipe.
    ctx.add_init_script(CLEAR_APP_STORAGE + f"try {{ localStorage.setItem('bible-font-size', '{font}'); {storage} }} catch(_) {{}}")
    return ctx


def _with_audio(ctx):
    ctx.add_init_script(_KEEP_AUDIO_BAR)
    page = ctx.new_page()
    page.route("**/data/audio/**", lambda r: r.fulfill(status=200, body=b"", content_type="audio/mpeg"))
    return page


def _box(page, sel: str) -> dict:
    return page.evaluate(f"""() => {{
      const e = document.querySelector({sel!r});
      const r = e.getBoundingClientRect();
      return {{ left: r.left, right: r.right, width: r.width, display: getComputedStyle(e).display }};
    }}""")


def _text_edges(page) -> tuple:
    """본문 칸(`#app`)에서 안쪽 여백을 뺀 자리, 곧 본문 글자가 시작하고 끝나는 선."""
    return tuple(page.evaluate("""() => {
      const app = document.querySelector('#app'), cs = getComputedStyle(app), r = app.getBoundingClientRect();
      return [r.left + parseFloat(cs.paddingLeft), r.right - parseFloat(cs.paddingRight)];
    }"""))


def _column_text_left(width, font, inset) -> float:
    """본문 글자가 시작하는 자리. 본문 칸은 40rem이고, 화면 폭에서 넓은 쪽 안전 영역의 두 배를 뺀 폭보다 넓지 않으며(ADR-055 §4),
    가운데에 있고 안쪽 여백이 16px이다."""
    return (width - min(40 * font, width - 2 * inset)) / 2 + EDGE


# (id, 주소, 미리 넣을 저장값, 오디오를 띄우는가, 탭 바와 검색 원형 사이의 막대, 기다릴 요소)
DOCK_VIEWS = [
    ("chapter", "/ps/23", "", False, None, "article.chapter-text .verse"),
    ("audio", "/gen/1", "", True, "#audio-bar", "#audio-bar:not([hidden]) .audio-line"),
]


@pytest.mark.only_browser("chromium")
@pytest.mark.parametrize("font", [16, 18, 24])
@pytest.mark.parametrize("left, right", [(62, 62), (62, 0)], ids=["both-sides", "one-side"])
@pytest.mark.parametrize("path, storage, audio, middle, ready", [v[1:] for v in DOCK_VIEWS], ids=[v[0] for v in DOCK_VIEWS])
def test_dock_row_lines_up_with_the_body_text(browser, path, storage, audio, middle, ready, left, right, font):
    """첫 탭은 본문 글자가 시작하는 선에서 시작하고, 검색 원형은 본문 글자가 끝나는 선에서 끝난다(ADR-030 §1). 그 사이의 오디오
    바도 둘 사이에 있다. 본문 칸이 좌우 안전 영역 밖에 있으므로 막대도 그 밖에 있고, 본문 칸처럼 한쪽에만 안전
    영역이 있어도 양쪽이 같다. 가로로 든 iPhone 17에서 16px은 133px, 18px은 93px, 24px은 78px이다. 그전에는 글자 크기와 상관없이
    그쪽 안전 영역 안쪽 16px(78px)이라 16px에서 본문보다 55px, 18px에서 15px 바깥에 있었다. 그보다 전에는 첫 탭이 17px이었다."""
    ctx = _ctx(browser, LANDSCAPE_IPHONE, font=font, storage=storage)
    try:
        page = _with_audio(ctx) if audio else ctx.new_page()
        emulate_side_safe_areas(page, left, right)
        page.goto(f"{BASE_URL}{path}")
        page.wait_for_selector(ready, timeout=20_000)
        page.wait_for_timeout(300)
        assert page.evaluate("() => document.documentElement.style.fontSize") == f"{font}px"
        width = LANDSCAPE_IPHONE["width"]
        start = _column_text_left(width, font, max(left, right))
        text_left, text_right = _text_edges(page)
        tab, search = _box(page, "#tab-bar"), _box(page, "#tab-search")
        assert abs(text_left - start) < 1 and abs(text_right - (width - start)) < 1, (text_left, text_right, start)
        assert abs(tab["left"] - start) < 1, (tab, start)
        assert abs(search["right"] - (width - start)) < 1, (search, start)
        assert tab["left"] >= left + EDGE - 0.5 and search["right"] <= width - right - EDGE + 0.5, (tab, search)
        if middle:
            box = _box(page, middle)
            assert tab["right"] < box["left"] and box["right"] < search["left"], (tab, box, search)
    finally:
        ctx.close()


DOCK_EDGE = 18  # --dock-edge: 화면 모서리의 반지름(48)에서 탭 바의 반지름(30)을 뺀 값(ADR-088 §7)


@pytest.mark.only_browser("chromium")
@pytest.mark.parametrize("bottom, side, below", [(34, DOCK_EDGE, DOCK_EDGE), (0, EDGE, 4)], ids=["home-bar", "no-home-bar"])
def test_portrait_dock_row_keeps_the_corner_margin(browser, bottom, side, below):
    """세로로 든 휴대폰은 본문 칸이 화면 폭이라 본문 글자는 화면 끝에서 16px이다. 아래 안전 영역이 있는 휴대폰(모서리가 둥근 아이폰)에서는
    첫 탭과 검색 원형이 화면의 옆과 아래에서 18px이라, 탭 바 끝 반원의 중심이 화면 모서리 원의 중심과 같다(ADR-088 §7, 사용자 결정
    2026-12-23). 아래 안전 영역이 없으면 전처럼 옆은 본문 글자의 선(16px), 아래는 4px이다."""
    ctx = _ctx(browser, {"width": 390, "height": 844})
    try:
        page = ctx.new_page()
        emulate_side_safe_areas(page, 0, 0, bottom=bottom)
        page.goto(f"{BASE_URL}/ps/23")
        page.wait_for_selector("article.chapter-text .verse", timeout=20_000)
        assert abs(_text_edges(page)[0] - EDGE) < 1
        assert abs(_box(page, "#tab-bar")["left"] - side) < 1
        assert abs(_box(page, "#tab-search")["right"] - (390 - side)) < 1
        dock_bottom = page.evaluate("() => document.getElementById('tab-bar').getBoundingClientRect().bottom")
        assert abs(844 - dock_bottom - below) < 1, dock_bottom
    finally:
        ctx.close()


@pytest.mark.only_browser("chromium")
def test_dock_row_lines_up_in_a_desktop_window_that_shows_scrollbars(browser_type, browser_type_launch_args):
    """높이가 600px보다 낮은 데스크톱의 넓은 창도 탭 바를 쓴다(ADR-050 §2). 첫 탭과 검색 원형은 화면 끝이 아니라 본문 칸 아래,
    본문 글자의 양 끝에 있다(1280px 창의 18px에서 296px과 984px).
    `--dock-left`는 화면 폭(`100vw`)에서 본문 칸의 폭을 빼 셈하고, 본문 칸은 문서 폭의 가운데에 있다. 두 폭이 같은 것은 앱이
    스크롤바를 숨기기 때문이다(`scrollbar-width: none`). Playwright가 띄우는 Chromium은 스크롤바를 숨기는 인자(`--hide-scrollbars`)를
    기본으로 붙여, 그 규칙이 없어져도 다른 시험은 알지 못한다. 그래서 이 시험만 그 인자를 빼고 띄운다(통계 차단 인자는 그대로다).
    따로 띄운 브라우저는 `conftest.py`의 `browser` 감싸기를 거치지 않으므로 서비스 워커를 직접 막는다.
    규칙을 지우면 스크롤바가 15px을 차지해 본문 글자가 288.5px에서 시작하고 첫 탭은 296px에 남는다."""
    b = browser_type.launch(**{**browser_type_launch_args, "ignore_default_args": ["--hide-scrollbars"]})
    try:
        ctx = b.new_context(viewport={"width": 1280, "height": 500}, service_workers="block")
        ctx.add_init_script(CLEAR_APP_STORAGE + "try { localStorage.setItem('bible-font-size', '18'); } catch(_) {}")
        page = ctx.new_page()
        page.goto(f"{BASE_URL}/ps/23")
        page.wait_for_selector("article.chapter-text .verse", timeout=20_000)
        text_left, text_right = _text_edges(page)
        tab, search = _box(page, "#tab-bar"), _box(page, "#tab-search")
        assert abs(text_left - 296) < 1 and abs(text_right - 984) < 1, (text_left, text_right)
        assert abs(tab["left"] - text_left) < 1 and abs(search["right"] - text_right) < 1, (tab, search, text_left, text_right)
    finally:
        b.close()


@pytest.mark.only_browser("chromium")
@pytest.mark.parametrize("font", [18, 24])
def test_long_notice_stays_inside_the_side_safe_areas(browser, font):
    """긴 알림은 화면 폭에서 2rem과 좌우 안전 영역(넓은 쪽의 두 배)을 뺀 폭까지 넓어지고, 가운데에 있어 안전 영역에 들어가지 않는다.
    그전에는 화면 끝에서 18px(글자 18px)까지 넓어졌다."""
    ctx = _ctx(browser, LANDSCAPE_IPHONE, font)
    try:
        page = ctx.new_page()
        emulate_side_safe_areas(page, 62, 62)
        page.goto(f"{BASE_URL}/ps/23")
        page.wait_for_selector("article.chapter-text .verse", timeout=20_000)
        page.evaluate("(msg) => window._showSyncSnackbar(msg)", LONG_NOTICE)
        page.wait_for_selector("#notice-stack > .snackbar")
        box = _box(page, "#notice-stack > .snackbar")
        # The text is long enough to reach the cap; otherwise a short notice would pass whatever the cap is.
        assert abs(box["width"] - (LANDSCAPE_IPHONE["width"] - 2 * font - 2 * 62)) < 1, box
        assert box["left"] >= 62 and box["right"] <= LANDSCAPE_IPHONE["width"] - 62, box
    finally:
        ctx.close()


@pytest.mark.only_browser("chromium")
@pytest.mark.parametrize("viewport, inset, font, width", [
    (LANDSCAPE_IPHONE, 62, 24, 750),        # 40rem(960px)이 화면에서 안전 영역을 뺀 750px로 줄어든다
    (LANDSCAPE_IPHONE, 62, 18, 720),        # 40rem(720px)이 가운데에 있다
    ({"width": 390, "height": 844}, 0, 18, 390),  # 세로로 든 휴대폰에서는 전처럼 화면 전체 폭이다
], ids=["landscape-24px", "landscape-18px", "portrait"])
def test_phone_bookmark_sheet_is_the_reading_column_width(browser, viewport, inset, font, width):
    """작은 화면의 북마크 시트는 인용 시트처럼 본문 칸(`--max-width`)의 폭으로 가운데에 있어, 머리 줄의 제목이 좌우 안전 영역에
    들어가지 않는다. 그전에는 화면 전체 폭이라 제목이 왼쪽 16px에서 시작했다."""
    ctx = _ctx(browser, viewport, font)
    try:
        page = ctx.new_page()
        emulate_side_safe_areas(page, inset, inset)
        page.goto(f"{BASE_URL}/gen/1")
        page.wait_for_selector("article.chapter-text .verse", timeout=20_000)
        page.locator(".title-bookmark-btn").click()
        page.wait_for_selector("#bookmark-drawer:not([hidden])")
        page.wait_for_timeout(400)
        sheet, title = _box(page, "#bookmark-drawer"), _box(page, "#bookmark-drawer-title")
        assert abs(sheet["width"] - width) < 1, sheet
        assert abs(sheet["left"] - (viewport["width"] - width) / 2) < 1, sheet
        assert title["left"] >= inset + EDGE - 0.5, title
    finally:
        ctx.close()


@pytest.mark.only_browser("chromium")
@pytest.mark.parametrize("viewport, inset, font, time_shown", [
    # 탭이 셋(ADR-096 §6)이 되어 막대가 넓어졌다. 812px, 안전 영역 50px, 24px은 이제 시간까지 들어가, 숨기는 경우는 760px로 쟀다
    ({"width": 760, "height": 375}, 50, 24, False),  # 안전 영역 때문에 좁아져 시간을 숨긴다. 전에는 속도 단추가 검색 원형에 겹쳤다
    ({"width": 667, "height": 375}, 0, 18, True),    # 탭 셋
    ({"width": 690, "height": 375}, 0, 18, True),
    (LANDSCAPE_IPHONE, 62, 22, True),
    (LANDSCAPE_IPHONE, 62, 16, True),                # 16px에서는 본문 칸이 640px이라 막대가 292px로 좁아진다
], ids=["760px-50-24px", "667px-18px", "690px-18px", "874px-62-22px", "874px-62-16px"])
def test_landscape_dock_audio_keeps_every_control(browser, viewport, inset, font, time_shown):
    """가로의 오디오 바는 늘 독 줄에 있어, 재생 단추, 장 이름, 펼침 표시를 모두 바 안에 둔다. 폭이 모자라면 시간 표시를 숨겨 장
    이름을 6rem 이상으로 둔다(설계 continuous-audio §4). 바는 검색 원형과 겹치지 않는다. 막대의 폭은 본문 글자의 폭에서 탭 바와 검색
    원형을 뺀 나머지다(ADR-030 §1)."""
    ctx = _ctx(browser, viewport, font)
    try:
        page = _with_audio(ctx)
        emulate_side_safe_areas(page, inset, inset)
        page.goto(f"{BASE_URL}/gen/1")
        page.wait_for_selector("#audio-bar:not([hidden]) .audio-open-btn", timeout=20_000)
        assert page.evaluate("() => document.documentElement.style.fontSize") == f"{font}px"
        # The longest time a chapter shows (two-digit minutes) is wider than the readout's 5.5em minimum.
        page.evaluate("() => { document.querySelector('#audio-bar .audio-time').textContent = '23:45 / 25:10'; }")
        page.wait_for_timeout(300)
        fits = page.evaluate("""() => [...document.querySelectorAll('#audio-bar .audio-player, #audio-bar .audio-time')]
          .every((e) => e.scrollWidth <= e.clientWidth + 1)""")
        bar, search = _box(page, "#audio-bar"), _box(page, "#tab-search")
        assert fits, bar
        assert bar["right"] < search["left"], (bar, search)
        for part in (".audio-play-btn", ".audio-title", ".audio-open-icon"):
            box = _box(page, f"#audio-bar {part}")
            assert box["display"] != "none" and box["width"] > 0 and box["left"] >= bar["left"] - 0.5 \
                and box["right"] <= bar["right"] + 0.5, (part, box, bar)
        assert (_box(page, "#audio-bar .audio-time")["display"] != "none") == time_shown
        if time_shown:
            assert _box(page, "#audio-bar .audio-title")["width"] >= 6 * font - 0.5
    finally:
        ctx.close()


@pytest.mark.only_browser("chromium")
@pytest.mark.parametrize("viewport, inset, font, time_shown, badge_shown", [
    # 탭이 셋(ADR-096 §6)이 되어 막대가 넓어졌다. 숨기는 경우는 그만큼 좁은 화면으로 쟀다(2026-12-23)
    ({"width": 812, "height": 375}, 50, 24, False, True),
    ({"width": 740, "height": 375}, 44, 18, False, True),  # 타이머 표시가 없으면 시간을 보이는 폭이다
    ({"width": 700, "height": 375}, 44, 24, False, False),  # 시간을 숨겨도 장 이름이 6rem보다 좁아져 타이머 표시도 숨긴다
    ({"width": 760, "height": 375}, 50, 22, False, True),
], ids=["812px-50-24px", "740px-44-18px", "700px-44-24px", "760px-50-22px"])
def test_landscape_dock_audio_with_timer_drops_the_time_first(browser, viewport, inset, font, time_shown, badge_shown):
    """타이머가 켜진 가로의 오디오 바는 펼침 표시 앞에 달과 남은 분을 보인다. 폭이 모자라면 시간, 타이머 표시 순서로 숨겨 장 이름을
    6rem 이상으로 둔다(설계 continuous-audio §4). 표시는 가장 긴 「120분」이다."""
    ctx = _ctx(browser, viewport, font)
    try:
        page = _with_audio(ctx)
        emulate_side_safe_areas(page, inset, inset)
        page.goto(f"{BASE_URL}/gen/1")
        page.wait_for_selector("#audio-bar:not([hidden]) .audio-open-btn", timeout=20_000)
        page.evaluate("""() => {
          document.querySelector('#audio-bar .audio-time').textContent = '23:45 / 25:10';
          const badge = document.querySelector('#audio-bar .audio-timer-badge');
          badge.hidden = false;
          badge.querySelector('.audio-timer-badge-text').textContent = '120분';
        }""")
        page.wait_for_timeout(300)
        fits = page.evaluate("""() => [...document.querySelectorAll('#audio-bar .audio-player, #audio-bar .audio-time')]
          .every((e) => e.scrollWidth <= e.clientWidth + 1)""")
        bar, search = _box(page, "#audio-bar"), _box(page, "#tab-search")
        assert fits, bar
        assert bar["right"] < search["left"], (bar, search)
        shown = (".audio-play-btn", ".audio-title", ".audio-open-icon") + ((".audio-timer-badge",) if badge_shown else ())
        for part in shown:
            box = _box(page, f"#audio-bar {part}")
            assert box["display"] != "none" and box["width"] > 0 and box["left"] >= bar["left"] - 0.5 \
                and box["right"] <= bar["right"] + 0.5, (part, box, bar)
        assert (_box(page, "#audio-bar .audio-time")["display"] != "none") == time_shown
        assert (_box(page, "#audio-bar .audio-timer-badge")["display"] != "none") == badge_shown
        assert _box(page, "#audio-bar .audio-title")["width"] >= 6 * font - 0.5
    finally:
        ctx.close()
