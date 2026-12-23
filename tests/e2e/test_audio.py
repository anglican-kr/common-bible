"""E2E: audio player — visibility, chapter teardown, error handling.

Tests cover the bar's teardown (AbortController) and rebuild:
  - audio bar appears on chapter load
  - audio bar is hidden when leaving a chapter page
  - navigating chapter-to-chapter replaces the player without JS errors
  - rapid chapter changes don't cause errors (teardown resilience)
  - error state (404 audio) shows the 「준비 중」 notice

and the notice when the mp3 cannot load (ADR-016 D4, known-issues §26):
  - offline, a chapter with audio that this device has not saved: 「인터넷에 연결하면 들을 수 있습니다.」
  - offline, a chapter with no audio (Tobit 1): 「오디오 파일을 준비 중입니다.」
  - a Wi-Fi with no internet (navigator.onLine stays true): the offline notice
  - a check still waiting when the user moves on does not cover the next chapter's bar

and the books with no recordings (ADR-016 D4, 2026-11-19):
  - 전례시편 and 송가 show no audio bar and request no mp3, even when the player setting is switched on there

and the large-screen bar while iOS has moved the visible page (known-issues §88, 2026-12-02):
  - it follows the shift down while stuck to the bottom and stays in its own place at the end of the page

and the simple bar and the player sheet (ADR-073 §5, 설계 continuous-audio §4):
  - the bar shows the chapter's name and the time, and its open button reads the elapsed time (frozen while it has focus)
  - the bar opens the player sheet; 닫기 and Escape close it and focus goes back to the bar
  - Escape with focus outside the sheet is the page's (it ends a verse selection and leaves the sheet open)
  - a window opened over the sheet closes it without moving focus, so focus returns to that window's button
  - a drag that does not close puts the sheet back to its content's height; a long one closes it
  - on a large screen the sheet is the right side panel

and the portrait phone bar with large text (known-issues §82, 2026-12-02):
  - the floating bar drops the time readout when the chapter's name beside it would be narrower than 6rem
  - the scroll-collapsed mini keeps play, the name and the line inside the pill, and drops the time and the chevron
  - a timer that is on keeps its badge in both; the floating bar drops the time first (설계 continuous-audio §4)
  - the floating bar sits 8px above the tab bar at every font size, and the page leaves room for it (2026-12-07)

and the one player the audio engine keeps for the app's lifetime (ADR-073 §6):
  - drawing the same chapter again keeps the playing player and the bar shows it playing
  - a chapter link while playing pauses the chapter left and readies the new one paused

The tests here that send `ended` turn continuous playback off (ADR-073 §1) so that they see only ADR-069 §1's rules;
moving on to the next chapter is test_audio_continuous.py's.
"""

import json
from pathlib import Path

import pytest
from playwright.sync_api import expect

from .conftest import CLEAR_APP_STORAGE, IPHONE_UA, assert_sheet_close_button

BASE = "http://localhost:8080"
DATA = Path(__file__).resolve().parents[2] / "data"

OFFLINE_NOTICE = "인터넷에 연결하면 들을 수 있습니다."
UNAVAILABLE_NOTICE = "오디오 파일을 준비 중입니다."


def _open_chapter(browser, path: str, *, audio_404: bool = True, init_script: str = "", clock: bool = False):
    """Open a chapter page. Routes audio to 404 by default to avoid network dependency. `clock` installs Playwright's
    fake clock before the page loads (it keeps flowing until a test moves it)."""
    ctx = browser.new_context(service_workers="block")
    ctx.add_init_script("localStorage.clear();")
    if init_script:
        ctx.add_init_script(init_script)
    page = ctx.new_page()
    if clock:
        page.clock.install()
    if audio_404:
        page.route("**/data/audio/**", lambda route: route.fulfill(status=404))
    page.goto(f"{BASE}/{path}")
    page.wait_for_selector("article.chapter-text .verse")
    page.wait_for_timeout(200)
    return ctx, page


def _is_visible(page, selector: str) -> bool:
    return page.get_attribute(selector, "hidden") is None


def open_player_sheet(page) -> None:
    """바를 눌러 플레이어 시트를 연다(설계 continuous-audio §4)."""
    page.locator("#audio-bar .audio-open-btn").click()
    page.wait_for_selector("#audio-sheet:not([hidden])")


def test_audio_bar_visible_on_chapter_load(browser):
    """#audio-bar is shown whenever a chapter page loads."""
    ctx, page = _open_chapter(browser, "gen/1")
    assert _is_visible(page, "#audio-bar"), "#audio-bar must be visible after chapter load"
    ctx.close()


def test_audio_bar_hidden_after_navigating_to_home(browser):
    """#audio-bar is hidden when SPA-navigating away from a chapter to the home page."""
    ctx, page = _open_chapter(browser, "gen/1")
    assert _is_visible(page, "#audio-bar"), "precondition: audio bar visible on gen/1"

    page.evaluate("() => navigate('/')")
    page.wait_for_function(
        "() => document.getElementById('audio-bar')?.hidden === true"
    )

    assert not _is_visible(page, "#audio-bar"), "#audio-bar must be hidden on home page"
    ctx.close()


def test_audio_bar_replaced_on_chapter_nav_link(browser):
    """Clicking the title's 'next' step (ADR-099 §1; the chapter-end links are phone-only) replaces the audio player without JS errors."""
    ctx, page = _open_chapter(browser, "gen/1")
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))

    next_link = page.locator('#page-title a.title-step[data-dir="next"]')
    assert next_link.count() == 1, "next chapter link must exist for gen/1"
    next_link.click()
    page.wait_for_selector("article.chapter-text .verse")
    page.wait_for_timeout(300)

    assert _is_visible(page, "#audio-bar"), "#audio-bar must be visible after chapter change"
    assert not errors, f"JS errors after chapter change: {errors}"
    ctx.close()


def test_rapid_chapter_changes_no_errors(browser):
    """Rapidly switching chapters doesn't throw JS errors (teardown + init cycle)."""
    ctx, page = _open_chapter(browser, "gen/1")
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))

    for ch in range(2, 7):
        page.evaluate(f"() => navigate('/gen/{ch}')")
        page.wait_for_selector("article.chapter-text .verse")
        page.wait_for_timeout(80)

    page.wait_for_timeout(300)
    assert not errors, f"JS errors during rapid chapter changes: {errors}"
    ctx.close()


def test_liturgical_books_show_no_audio_bar(browser):
    """전례시편과 송가는 녹음이 없어 오디오 바를 보이지 않고, mp3도 요청하지 않는다(2026-11-19, ADR-016 D4).

    The 「준비 중」 notice must not appear there either. Switching the player setting on while on such a chapter
    (applyAudioShow) keeps the bar hidden, and a chapter with audio brings the bar back.
    """
    ctx = browser.new_context(service_workers="block")
    ctx.add_init_script("localStorage.clear();")
    page = ctx.new_page()
    audio_requests = []
    page.on("request", lambda r: audio_requests.append(r.url) if "/data/audio/" in r.url else None)
    page.route("**/data/audio/**", lambda route: route.fulfill(status=404))

    for path in ("lps/23", "cant/1"):
        page.goto(f"{BASE}/{path}")
        page.wait_for_selector("article.chapter-text .verse")
        page.wait_for_timeout(300)
        assert not _is_visible(page, "#audio-bar"), f"{path}: the audio bar must stay hidden"
        expect(page.locator(".audio-unavailable")).to_have_count(0)

    page.evaluate("() => applyAudioShow(true)")
    page.wait_for_timeout(300)
    assert not _is_visible(page, "#audio-bar"), "turning the player on must not bring the bar to a 송가 chapter"
    assert audio_requests == [], f"no mp3 may be requested for 전례시편 or 송가: {audio_requests}"

    page.evaluate("() => navigate('/gen/1')")
    page.wait_for_function("() => document.getElementById('audio-bar')?.hidden === false")
    ctx.close()


def test_audio_error_shows_unavailable_message(browser):
    """When the server answers 404 for the mp3, the 「준비 중」 notice replaces the player.

    The chapter has audio in the manifest and the device is online, so the check asks the server (HEAD): an answer,
    even 404, means the network works and the offline notice would be wrong. preload="metadata" requests the mp3
    as soon as the chapter opens.
    """
    ctx, page = _open_chapter(browser, "gen/1")

    expect(page.locator(".audio-unavailable")).to_have_text(UNAVAILABLE_NOTICE)
    ctx.close()


def test_error_state_then_chapter_change_no_errors(browser):
    """After unavailable state, navigating to another chapter shows a fresh player."""
    init = (
        "localStorage.setItem('bible-audio-pos', "
        "JSON.stringify({bookId:'gen', chapter:1, time:10}));"
    )
    ctx, page = _open_chapter(browser, "gen/1", init_script=init)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.wait_for_timeout(800)

    page.locator(".audio-unavailable").wait_for(state="visible")

    # Navigate to another chapter — teardown must work even from error state
    page.evaluate("() => navigate('/gen/2')")
    page.wait_for_selector("article.chapter-text .verse")
    page.wait_for_timeout(300)

    assert _is_visible(page, "#audio-bar"), "#audio-bar must be visible after recovery nav"
    assert not errors, f"JS errors after navigating from error state: {errors}"
    ctx.close()


# ── The notice when the mp3 cannot load (ADR-016 D4, known-issues §26) ──
#
# Offline, the service worker does two jobs these tests need: it answers chapter JSON from its data cache, and it keeps
# a copy of audio-manifest-v2.json in its manifest cache, which the check reads first. Until 2026-12-02 Chromium never
# finished installing sw.js against the local dev server (known-issues §80, fixed by reading each body as it arrives);
# service workers still stay blocked as in the other tests, and the test does both jobs itself: chapter JSON from disk
# through page.route, and the manifest saved into Cache Storage while online.


def _serve_chapter_json(route):
    name = route.request.url.split("?", 1)[0].rsplit("/", 1)[-1]
    route.fulfill(path=str(DATA / "bible" / name), content_type="application/json")


def _open_home_with_saved_manifest(browser):
    """Open the home screen online, with the audio manifest in Cache Storage as the service worker leaves it."""
    ctx = browser.new_context(service_workers="block")
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    page.route("**/data/bible/**", _serve_chapter_json)
    page.goto(f"{BASE}/")
    page.wait_for_selector("#search-input", state="attached")
    # The cache sw.js keeps it in (MANIFEST_CACHE). The check looks it up across all caches (caches.match), so builds
    # that kept it in the shell cache work too.
    page.evaluate("async () => { const c = await caches.open('manifests'); await c.add('/data/audio-manifest-v2.json'); }")
    return ctx, page


def _go_to_chapter(page, path: str):
    page.evaluate(f"() => navigate('/{path}')")
    page.wait_for_function(f"() => location.pathname === '/{path}'")
    page.wait_for_selector("article.chapter-text .verse")


def test_offline_chapter_with_audio_says_connect(browser):
    """오프라인에서 오디오가 있는 장의 mp3가 이 기기에 없으면 「인터넷에 연결하면 들을 수 있습니다.」"""
    ctx, page = _open_home_with_saved_manifest(browser)
    ctx.set_offline(True)
    _go_to_chapter(page, "gen/1")

    expect(page.locator(".audio-unavailable")).to_have_text(OFFLINE_NOTICE)
    ctx.close()


def test_offline_chapter_without_audio_says_preparing(browser):
    """오프라인이어도 오디오가 없는 장(토비트 1장)은 「오디오 파일을 준비 중입니다.」"""
    ctx, page = _open_home_with_saved_manifest(browser)
    ctx.set_offline(True)
    _go_to_chapter(page, "tob/1")

    expect(page.locator(".audio-unavailable")).to_have_text(UNAVAILABLE_NOTICE)
    ctx.close()


def test_no_internet_wifi_says_connect(browser):
    """와이파이에 연결돼 있어 navigator.onLine이 참이어도, 서버가 응답하지 않으면 오프라인 안내를 보인다.

    No manifest copy in Cache Storage here, so the check also downloads the manifest (the path without a service worker).
    """
    ctx = browser.new_context(service_workers="block")
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    page.route("**/data/audio/**", lambda route: route.abort("internetdisconnected"))
    page.goto(f"{BASE}/gen/1")
    page.wait_for_selector("article.chapter-text .verse")

    assert page.evaluate("() => navigator.onLine") is True
    expect(page.locator(".audio-unavailable")).to_have_text(OFFLINE_NOTICE)
    ctx.close()


def test_late_notice_does_not_cover_next_chapter(browser):
    """앞 장의 확인을 기다리는 동안 다른 장으로 옮기면, 앞 장의 안내가 새 장의 오디오 바를 덮지 않는다.

    Genesis 1's check waits on the server probe (HEAD, held unanswered) when the user opens Tobit 1. Leaving cancels
    the probe, so Genesis 1's check ends right after the move; unless it sees its player's signal aborted, it puts the
    offline notice over Tobit 1's bar.
    """
    ctx = browser.new_context(service_workers="block")
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    held = []

    def audio(route):
        if route.request.method == "HEAD":
            held.append(route)  # no answer: Genesis 1's check waits here
        else:
            route.abort("internetdisconnected")

    page.route("**/data/audio/**", audio)
    page.goto(f"{BASE}/gen/1")
    page.wait_for_selector("article.chapter-text .verse")
    for _ in range(100):
        if held:
            break
        page.wait_for_timeout(50)
    assert held, "Genesis 1's check must be waiting on the server"

    page.evaluate("() => navigate('/tob/1')")
    page.wait_for_function("() => location.pathname === '/tob/1'")
    expect(page.locator(".audio-unavailable")).to_have_text(UNAVAILABLE_NOTICE)
    page.wait_for_timeout(500)
    expect(page.locator(".audio-unavailable")).to_have_text(UNAVAILABLE_NOTICE)
    assert page.locator(".audio-unavailable").count() == 1
    ctx.close()


def test_large_screen_bar_follows_the_ios_viewport_shift_only_while_stuck(browser):
    """On a large screen the bar is sticky to the bottom. While iOS has scrolled the visible page below the layout
    viewport (known-issues §88, `html.vv-shifted` with `--vv-bottom-shift`), its bottom moves down by that much so it stays
    at the visible bottom (an iPad report, 2026-12-02: the bar sat in the middle of the screen). At the end of the page
    it is in its own place and stays there. Chromium cannot reproduce the iOS offset, so the class is set by hand."""
    ctx = browser.new_context(service_workers="block", viewport={"width": 744, "height": 1133})
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    page.route("**/data/audio/**", lambda route: route.fulfill(status=404))
    page.goto(f"{BASE}/luke/21")
    page.wait_for_selector("article.chapter-text .verse")
    page.wait_for_function("() => document.getElementById('audio-bar')?.hidden === false")
    assert page.evaluate("() => getComputedStyle(document.getElementById('audio-bar')).position") == "sticky"

    shift = 150
    bottom = "() => Math.round(document.getElementById('audio-bar').getBoundingClientRect().bottom)"
    set_shift = f"""(on) => {{
        const root = document.documentElement;
        root.classList.toggle('vv-shifted', on);
        for (const name of ['--vv-shift', '--vv-bottom-shift']) {{
            if (on) root.style.setProperty(name, '{shift}px'); else root.style.removeProperty(name);
        }}
    }}"""

    page.evaluate("() => window.scrollTo({ top: 600, behavior: 'instant' })")
    page.wait_for_timeout(100)
    inner = page.evaluate("() => window.innerHeight")
    assert page.evaluate(bottom) == inner, "precondition: stuck to the bottom in mid-chapter"
    page.evaluate(set_shift, True)
    assert page.evaluate(bottom) == inner + shift, "while shifted, the stuck bar moves down by the shift"

    page.evaluate("() => window.scrollTo({ top: document.scrollingElement.scrollHeight, behavior: 'instant' })")
    page.wait_for_timeout(100)
    at_end = page.evaluate(bottom)
    page.evaluate(set_shift, False)
    assert page.evaluate(bottom) == at_end, "at the end of the page the bar stays in its own place"
    ctx.close()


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

_BAR_BOXES = """() => Object.fromEntries(['#audio-bar', '.audio-player', '.audio-play-btn', '.audio-open-btn', '.audio-title',
  '.audio-time', '.audio-line', '.audio-timer-badge', '.audio-open-icon'].map((s) => {
    const e = document.querySelector(s.startsWith('#') ? s : '#audio-bar ' + s), r = e.getBoundingClientRect();
    return [s, { left: r.left, right: r.right, width: r.width, height: r.height, display: getComputedStyle(e).display,
      over: e.scrollWidth - e.clientWidth }];
  }))"""

_LONG_TIME = "() => { document.querySelector('#audio-bar .audio-time').textContent = '23:45 / 25:10'; }"

# The timer badge as a timer of 2 hours shows it at first, its widest text (설계 continuous-audio §4).
_TIMER_BADGE_ON = """() => {
  const badge = document.querySelector('#audio-bar .audio-timer-badge');
  badge.hidden = false;
  badge.querySelector('.audio-timer-badge-text').textContent = '120분';
}"""


def _portrait_bar(browser, width: int, font: int):
    """A portrait phone at `font` px text with the audio bar showing the longest time a chapter has (two-digit minutes)."""
    ctx = browser.new_context(service_workers="block", viewport={"width": width, "height": 800}, is_mobile=True,
                              has_touch=True, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE + f"try {{ localStorage.setItem('bible-font-size', '{font}'); }} catch(_) {{}}")
    ctx.add_init_script(_KEEP_AUDIO_BAR)
    page = ctx.new_page()
    page.route("**/data/audio/**", lambda route: route.fulfill(status=200, body=b"", content_type="audio/mpeg"))
    page.goto(f"{BASE}/gen/1")
    page.wait_for_selector("#audio-bar:not([hidden]) .audio-open-btn", timeout=20_000)
    assert page.evaluate("() => document.documentElement.style.fontSize") == f"{font}px"
    page.evaluate(_LONG_TIME)
    page.wait_for_timeout(300)
    return ctx, page


_ONE_ROW = {}


def _one_row_height(browser) -> float:
    """The bar's height at 440px and 16px text, where every control fits on one row."""
    if "h" not in _ONE_ROW:
        ctx, page = _portrait_bar(browser, 440, 16)
        _ONE_ROW["h"] = page.evaluate(_BAR_BOXES)["#audio-bar"]["height"]
        ctx.close()
    return _ONE_ROW["h"]


def _inside(box, bar) -> bool:
    return box["display"] != "none" and box["width"] > 0 and box["left"] >= bar["left"] - 0.5 and box["right"] <= bar["right"] + 0.5


@pytest.mark.only_browser("chromium")
@pytest.mark.parametrize("width, font, time_shown", [
    (320, 24, False),
    (320, 16, True),   # 진행 막대와 속도 단추가 빠져, 16px에서는 시간을 보여도 장 이름이 6.8rem이다
    (375, 24, False),
    (375, 18, True),   # 기본 글자 크기
    (402, 20, True),   # 전에는 시간이 두 줄로 꺾여 바가 6px 높아졌다
    (414, 22, True),
    (430, 24, True),   # 전에는 시간이 두 줄로 꺾여 바가 78px이었다. 이제 장 이름이 6.4rem이다
    (440, 24, True),
], ids=["320px-24px", "320px-16px", "375px-24px", "375px-18px", "402px-20px", "414px-22px", "430px-24px", "440px-24px"])
def test_portrait_bar_keeps_play_and_name(browser, width, font, time_shown):
    """세로의 떠 있는 오디오 바는 재생 단추, 장 이름, 진행선을 늘 바 안에 두고, 시간을 보이면 장 이름이 6rem보다 좁아질 때 시간을
    숨긴다(설계 continuous-audio §4, ADR-030 §5, known-issues §82). 시간은 분이 두 자리인 가장 긴 경우로 둔다. 바는 한 줄 높이
    그대로다. 스크롤로 줄인 미니는 재생 단추, 장 이름, 진행선만 남기고 시간과 펼침 표시를 숨긴다."""
    _check_portrait_bar(browser, width, font, time_shown, timer=False)


@pytest.mark.only_browser("chromium")
@pytest.mark.parametrize("width, font, time_shown", [
    (320, 16, False),  # 타이머 표시가 없으면 시간을 보이는 폭이다
    (320, 24, False),
    (375, 16, True),
    (375, 18, False),
    (414, 18, True),
    (440, 24, False),
], ids=["320px-16px", "320px-24px", "375px-16px", "375px-18px", "414px-18px", "440px-24px"])
def test_portrait_bar_with_timer_keeps_the_timer(browser, width, font, time_shown):
    """타이머가 켜져 있으면 바는 펼침 표시 앞에 달과 남은 분을 보인다. 그만큼 장 이름이 좁아지므로 6rem보다 좁아질 때 시간을 먼저
    숨기고, 타이머 표시는 남긴다. 스크롤로 줄인 미니도 타이머 표시를 남긴다(설계 continuous-audio §4). 표시는 가장 긴 「120분」이다."""
    _check_portrait_bar(browser, width, font, time_shown, timer=True)


def _check_portrait_bar(browser, width, font, time_shown, *, timer):
    one_row = _one_row_height(browser)
    ctx, page = _portrait_bar(browser, width, font)
    if timer:
        page.evaluate(_TIMER_BADGE_ON)
        page.wait_for_timeout(100)
    b = page.evaluate(_BAR_BOXES)
    bar, time, title = b["#audio-bar"], b[".audio-time"], b[".audio-title"]
    assert b[".audio-player"]["over"] <= 1 and bar["right"] <= width, b
    assert abs(bar["height"] - one_row) <= 2, (one_row, b)
    shown = (".audio-play-btn", ".audio-title", ".audio-line", ".audio-open-icon") + ((".audio-timer-badge",) if timer else ())
    for part in shown:
        assert _inside(b[part], bar), (part, b)
    assert (time["display"] != "none") == time_shown, b
    if time_shown:
        assert time["over"] <= 1 and _inside(time, bar), b
        assert title["width"] >= 6 * font - 0.5, b

    # Scroll-collapsed mini (ADR-030 §5): play, the chapter's name, the line and a timer that is on inside the pill; no
    # time, no chevron.
    page.evaluate("() => { document.body.classList.add('tabbar-collapsed'); document.querySelector('#tab-dock').classList.add('collapsed'); }")
    page.wait_for_timeout(400)
    b = page.evaluate(_BAR_BOXES)
    assert b[".audio-player"]["over"] <= 1, b
    for part in (".audio-play-btn", ".audio-title", ".audio-line") + ((".audio-timer-badge",) if timer else ()):
        assert _inside(b[part], b["#audio-bar"]), (part, b)
    assert b[".audio-time"]["display"] == "none" and b[".audio-open-icon"]["display"] == "none", b
    ctx.close()


@pytest.mark.only_browser("chromium")
@pytest.mark.parametrize("font", [16, 18, 24])
def test_portrait_bar_floats_8px_above_the_tab_bar_at_every_font_size(browser, font):
    """세로의 떠 있는 오디오 바는 글자 크기와 상관없이 탭 바 위 8px에 있다(ADR-030, 사용자 결정 2026-12-07). 세로의 이어 읽기 알약과
    같은 줄이다. 전에는 바의 자리(`--tabbar-reserve`)가 4.5rem이라 기본 글자 크기 18px에서 17px, 24px에서 44px 떨어졌다. 본문의 아래
    여백은 바를 비켜, 마지막 절이 바에 가리지 않는다."""
    ctx, page = _portrait_bar(browser, 390, font)
    box = "s => { const r = document.querySelector(s).getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; }"
    tab, bar = page.evaluate(box, "#tab-bar"), page.evaluate(box, "#audio-bar")
    assert abs(tab["top"] - bar["bottom"] - 8) < 1, (font, tab, bar)
    content_end = page.evaluate("() => innerHeight - parseFloat(getComputedStyle(document.getElementById('app')).paddingBottom)")
    assert content_end <= bar["top"] + 1, (font, content_end, bar)
    ctx.close()


# ── 들은 구간(ADR-069 §1, 설계 reading-progress §5 「오디오」) ──
# 오디오 파일 없이 시험하려고 `Audio`를 감싸 만든 요소를 잡아 두고, `duration`은 100초다(`window.__dur`이 있으면 그 값). `played`는 `window.__played`의
# 구간이다(처음에는 끝까지 들은 [[0, 100]]).
_STUB_AUDIO = """
(() => {
  const RealAudio = window.Audio;
  window.__played = [[0, 100]];
  window.Audio = function () {
    const a = new RealAudio();
    Object.defineProperty(a, 'src', { set: () => {}, get: () => '' }); // no mp3 is fetched, so no error event
    Object.defineProperty(a, 'duration', { get: () => ('__dur' in window ? window.__dur : 100) });
    Object.defineProperty(a, 'played', { get: () => ({
      length: window.__played.length, start: (i) => window.__played[i][0], end: (i) => window.__played[i][1] }) });
    window.__audio = a;
    window.__audioCount = (window.__audioCount || 0) + 1;
    return a;
  };
})();
"""


def _heard(page):
    return page.evaluate("() => JSON.parse(localStorage.getItem('bible-audio-heard') || '{}')")


def _continuous_off(page):
    """연속 재생을 끈다(ADR-073 §1). `ended`를 보내는 시험이 다음 장으로 넘어가지 않고 ADR-069 §1의 규칙만 보게 한다. 재생 모듈은
    장이 끝날 때 설정을 읽으므로 화면을 연 뒤에 넣어도 된다. 초기화 스크립트로 넣으면 `localStorage.clear()`와의 차례가 정해지지 않는다."""
    page.evaluate("() => localStorage.setItem('bible-audio-continuous', '0')")


def test_가려지면_들은_구간을_저장한다(browser):
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    page.evaluate("() => window.dispatchEvent(new Event('pagehide'))")
    assert _heard(page) == {"gen-1": {"d": 100, "r": [[0, 100]]}}
    ctx.close()


def test_끝까지_들은_뒤에는_가려져도_들은_구간이_되살아나지_않는다(browser):
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    _continuous_off(page)
    page.evaluate("() => window.__audio.dispatchEvent(new Event('ended'))")
    assert _heard(page) == {}
    page.evaluate("() => window.dispatchEvent(new Event('pagehide'))")
    page.evaluate("() => navigate('/')")
    page.wait_for_function("() => document.getElementById('audio-bar')?.hidden === true")
    assert _heard(page) == {}, "ended 뒤의 비우기가 pagehide나 장을 떠날 때의 저장으로 되돌아왔다"
    ctx.close()


def _count(page, book, ch):
    """장의 횟수: 읽기 기록의 모든 기기의 값의 합."""
    return page.evaluate("""([book, ch]) => {
      const counts = (window.syncStoreV2.loadReading() || {}).counts || {};
      return Object.values(counts).reduce((n, dev) => n + ((dev[book] || [])[ch - 1] || 0), 0);
    }""", [book, ch])


def test_조금_듣고_끝나면_구간을_남기고_다시_끝까지_들으면_센다(browser):
    """끝(`ended`)까지 모은 구간이 90%에 못 미치면 장을 세지 않고 구간을 남긴다. 이 방문에 다시 끝까지 들어 `played`가 쌓이면 그때
    장을 세고 구간을 지운다(ADR-069 §1, 설계 §5)."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    _continuous_off(page)
    page.evaluate("() => { window.__played = [[90, 100]]; }")   # 끝 가까이로 옮겨 10초만 들었다
    page.evaluate("() => window.__audio.dispatchEvent(new Event('ended'))")
    assert _heard(page) == {"gen-1": {"d": 100, "r": [[90, 100]]}}
    assert _count(page, "gen", 1) == 0
    page.evaluate("() => window.dispatchEvent(new Event('pagehide'))")   # 남긴 구간은 계속 모은다
    assert _heard(page) == {"gen-1": {"d": 100, "r": [[90, 100]]}}

    page.evaluate("() => { window.__played = [[0, 100]]; }")   # 처음부터 다시 끝까지 들었다
    page.evaluate("() => window.__audio.dispatchEvent(new Event('ended'))")
    assert _count(page, "gen", 1) == 1
    assert _heard(page) == {}
    page.evaluate("() => window.dispatchEvent(new Event('pagehide'))")
    assert _heard(page) == {}, "센 뒤의 비우기가 pagehide의 저장으로 되돌아왔다"
    ctx.close()


def test_장을_떠나는_사이에_끝나면_구간을_남겨_다음에_끝까지_들을_때_센다(browser):
    """장을 떠나기 시작하면(읽기 재기가 멈춘다) 새 화면을 그려 오디오를 치우기 전에 `ended`가 와도 세지 못한다. 그때 다 들은 구간을
    지우지 않고 남겨, 다음에 그 장을 끝까지 들을 때 센다. 고치기 전에는 세지 않고 구간만 지웠다(ADR-069 §1, 2026-12-04)."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    _continuous_off(page)
    page.evaluate("() => window.readingProgress.stopReadingTracker()")   # route()가 장을 떠나며 처음 하는 일
    page.evaluate("() => window.__audio.dispatchEvent(new Event('ended'))")
    assert _count(page, "gen", 1) == 0
    assert _heard(page) == {"gen-1": {"d": 100, "r": [[0, 100]]}}

    page.evaluate("() => navigate('/')")
    page.wait_for_function("() => document.getElementById('audio-bar')?.hidden === true")
    page.evaluate("() => navigate('/gen/1')")
    page.wait_for_selector("article.chapter-text .verse")
    page.wait_for_timeout(200)
    page.evaluate("() => window.__audio.dispatchEvent(new Event('ended'))")
    assert _count(page, "gen", 1) == 1
    assert _heard(page) == {}
    ctx.close()


def test_머리말의_오디오는_들은_구간을_모으지_않는다(browser):
    """집회서 머리말은 통독의 장이 아니라 세지 않으므로(ADR-069 §1) 들은 구간도 모으지 않는다. 모으면 지울 때가 없어 남는다."""
    ctx = browser.new_context(service_workers="block")
    ctx.add_init_script("localStorage.clear();")
    ctx.add_init_script(_STUB_AUDIO)
    page = ctx.new_page()
    page.route("**/data/audio/**", lambda route: route.fulfill(status=404))
    page.goto(f"{BASE}/sir/prologue")
    page.wait_for_selector("#page-title a.title-step[href='/sir/1']")
    page.wait_for_function("() => !!window.__audio")
    _continuous_off(page)
    page.evaluate("() => window.dispatchEvent(new Event('pagehide'))")
    assert _heard(page) == {}
    page.evaluate("() => window.__audio.dispatchEvent(new Event('ended'))")
    assert _heard(page) == {}
    ctx.close()


# ── 단순한 바와 플레이어 시트(ADR-073 §5, 설계 continuous-audio §4) ──
# 바에는 재생 단추와 장 이름, 시간을 보이는 단추 하나가 있고, 그 단추가 플레이어 시트를 연다. 재생 위치와 속도는 시트에 있다.


def test_바는_장_이름과_시간을_보이고_시트_열기를_읽는다(browser):
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    page.wait_for_selector("#audio-bar .audio-open-btn")
    expect(page.locator("#audio-bar .audio-title")).to_have_text("창세기 1장")
    expect(page.locator("#audio-bar .audio-open-btn")).to_have_attribute("aria-label", "플레이어 열기, 창세기 1장, 0초 지남")
    page.evaluate("""() => {
      Object.defineProperty(window.__audio, 'currentTime', { value: 83, writable: true, configurable: true });
      window.__audio.dispatchEvent(new Event('timeupdate'));
    }""")
    expect(page.locator("#audio-bar .audio-open-btn")).to_have_attribute("aria-label", "플레이어 열기, 창세기 1장, 1분 23초 지남")
    expect(page.locator("#audio-bar .audio-time")).to_have_text("1:23 / 1:40")
    ctx.close()


def test_열기_단추에_포커스가_있는_동안은_이름을_매초_바꾸지_않는다(browser):
    """포커스를 받은 단추의 이름이 바뀌면 스크린 리더가 다시 읽는다. 포커스를 받을 때의 시간으로 읽고, 포커스가 떠나면 다시 따라간다."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    btn = page.locator("#audio-bar .audio-open-btn")
    set_time = """(t) => {
      Object.defineProperty(window.__audio, 'currentTime', { value: t, writable: true, configurable: true });
      window.__audio.dispatchEvent(new Event('timeupdate'));
    }"""
    page.evaluate(set_time, 83)
    btn.focus()
    expect(btn).to_have_attribute("aria-label", "플레이어 열기, 창세기 1장, 1분 23초 지남")
    page.evaluate(set_time, 84)
    page.wait_for_timeout(100)
    expect(btn).to_have_attribute("aria-label", "플레이어 열기, 창세기 1장, 1분 23초 지남")
    expect(page.locator("#audio-bar .audio-time")).to_have_text("1:24 / 1:40")
    page.evaluate("() => document.activeElement.blur()")
    expect(btn).to_have_attribute("aria-label", "플레이어 열기, 창세기 1장, 1분 24초 지남")
    ctx.close()


def test_바를_누르면_플레이어_시트가_열리고_닫기로_닫힌다(browser):
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    open_player_sheet(page)
    expect(page.locator("#audio-sheet-title")).to_have_text("창세기 1장")
    assert_sheet_close_button(page, "#audio-sheet-close")
    page.locator("#audio-sheet-close").click()
    page.wait_for_selector("#audio-sheet", state="hidden")
    assert page.evaluate("() => document.activeElement.matches('#audio-bar .audio-open-btn')"), \
        page.evaluate("() => document.activeElement.outerHTML.slice(0, 80)")
    open_player_sheet(page)
    # Escape closes the sheet only while focus is inside it: wait for the open's focus on 닫기.
    page.wait_for_function("() => document.activeElement?.id === 'audio-sheet-close'")
    page.keyboard.press("Escape")
    page.wait_for_selector("#audio-sheet", state="hidden")
    assert page.evaluate("() => document.activeElement.matches('#audio-bar .audio-open-btn')")
    ctx.close()


def test_시트_밖에_포커스가_있으면_Escape는_시트를_닫지_않는다(browser):
    """시트는 뒤를 막지 않아 연 채로 절을 고를 수 있다. 포커스가 시트 밖에 있으면 Escape는 그 층(절 선택)만 끝내고 시트는 열어 둔다.
    한 번의 Escape가 두 층을 닫지 않는다(app.js의 Escape 처리)."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    open_player_sheet(page)
    page.wait_for_function("() => document.activeElement?.id === 'audio-sheet-close'")
    page.evaluate("() => enterVerseSelectMode('gen', 1)")
    page.wait_for_selector("#verse-select-bar:not([hidden])")
    page.click("#v3")
    assert page.evaluate("() => !document.getElementById('audio-sheet').contains(document.activeElement)")
    page.keyboard.press("Escape")
    page.wait_for_selector("#verse-select-bar", state="hidden")
    page.wait_for_timeout(400)   # a close would have finished its slide by now
    assert _is_visible(page, "#audio-sheet"), "the Escape that ends the verse selection must not also close the sheet"
    ctx.close()


def test_시트를_연_채_다른_창을_열면_포커스는_그_창을_연_단추로_돌아간다(browser):
    """시트를 연 채 북마크 창을 열면 그 창이 시트를 먼저 닫는다. 포커스가 시트 밖(북마크 단추)에 있었으므로 시트는 포커스를 옮기지
    않고, 북마크 창을 닫으면 포커스는 북마크 단추로 돌아간다(WCAG 2.4.3)."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    open_player_sheet(page)
    page.wait_for_function("() => document.activeElement?.id === 'audio-sheet-close'")
    page.locator(".title-bookmark-btn").click()
    page.wait_for_selector("#bookmark-drawer:not([hidden])")
    page.wait_for_selector("#audio-sheet", state="hidden")
    page.keyboard.press("Escape")
    page.wait_for_selector("#bookmark-drawer", state="hidden")
    assert page.evaluate("() => document.activeElement.matches('.title-bookmark-btn')"), \
        page.evaluate("() => document.activeElement.outerHTML.slice(0, 80)")
    ctx.close()


def test_덜_끌어_놓은_시트는_내용_높이로_돌아가고_길게_끌면_닫힌다(browser):
    """플레이어 시트는 내용만큼 높다. 손잡이를 조금 끌어 놓거나 위로 끌어 놓으면 내용 높이로 돌아가고, 길게 끌어 놓으면 닫힌다."""
    ctx = browser.new_context(service_workers="block", viewport={"width": 390, "height": 844})
    ctx.add_init_script("localStorage.clear();")
    ctx.add_init_script(_STUB_AUDIO)
    page = ctx.new_page()
    page.route("**/data/audio/**", lambda route: route.fulfill(status=404))
    page.goto(f"{BASE}/gen/1")
    page.wait_for_selector("article.chapter-text .verse")
    open_player_sheet(page)
    page.wait_for_timeout(400)   # the slide-in ends
    height = "() => document.getElementById('audio-sheet').getBoundingClientRect().height"
    rest = page.evaluate(height)
    box = page.locator("#audio-sheet-handle").bounding_box()
    x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2

    def drag(dy):
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x, y + dy, steps=6)
        page.mouse.up()
        page.wait_for_timeout(100)

    drag(60)
    assert abs(page.evaluate(height) - rest) < 1, (page.evaluate(height), rest)
    drag(-150)
    assert abs(page.evaluate(height) - rest) < 1, (page.evaluate(height), rest)
    drag(rest - 100)   # released at 100px, under 20vh
    page.wait_for_selector("#audio-sheet", state="hidden")
    ctx.close()


def test_큰_화면에서는_시트가_오른쪽_패널이다(browser):
    ctx = browser.new_context(service_workers="block", viewport={"width": 1024, "height": 768})
    ctx.add_init_script("localStorage.clear();")
    ctx.add_init_script(_STUB_AUDIO)
    page = ctx.new_page()
    page.route("**/data/audio/**", lambda route: route.fulfill(status=404))
    page.goto(f"{BASE}/gen/1")
    page.wait_for_selector("article.chapter-text .verse")
    open_player_sheet(page)
    page.wait_for_timeout(400)   # the slide-in ends
    box = page.evaluate("() => { const r = document.getElementById('audio-sheet').getBoundingClientRect(); return { top: r.top, right: r.right }; }")
    assert abs(box["right"] - 1024) < 1, box
    # 상단 바와 제목 줄 아래 12px에서 시작한다. 제목 줄 오른쪽 끝의 단추를 가리지 않는다(ADR-097 §2. 자리는 #1012가 다시 정한다)
    bar_bottom = page.evaluate("() => document.getElementById('sticky-group').getBoundingClientRect().bottom")
    assert abs(box["top"] - (bar_bottom + 12)) < 2, (box, bar_bottom)
    ctx.close()


# ── 플레이어 하나(ADR-073 §6) ──
# 재생 모듈이 앱이 켜져 있는 동안 플레이어 하나를 쓴다. 같은 장을 다시 그리면 그 플레이어를 그대로 두고, 다른 장으로 가면 앞 장을
# 멈추고 같은 플레이어에 새 장을 멈춘 채 넣는다(설계 continuous-audio §5 「장 화면과의 약속」).


def test_넘어간_뒤_바가_재생_중으로_보인다(browser):
    """연속 재생이 화면을 옮긴 뒤 바를 다시 그리는 길과 같다. 같은 장을 다시 그려도 재생 중인 플레이어를 새로 만들지 않고, 바는 그
    플레이어가 재생 중임을 보인다. 바의 컨트롤에 있던 키보드 초점은 새 바의 같은 컨트롤로 옮긴다(WCAG 2.4.3)."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    page.evaluate("""() => {
      Object.defineProperty(window.__audio, 'paused', { get: () => false, configurable: true });
      window.__audio.dispatchEvent(new Event('play'));
    }""")
    page.focus(".audio-play-btn")
    page.evaluate("() => navigate('/gen/1')")
    page.wait_for_selector("article.chapter-text .verse")
    page.wait_for_timeout(200)
    assert page.evaluate("() => window.__audioCount") == 1, "the same chapter drawn again must keep its player"
    assert page.get_attribute(".audio-play-btn", "aria-label") == "일시정지"
    assert page.evaluate("() => document.activeElement.matches('.audio-play-btn') && document.activeElement.isConnected")
    ctx.close()


def test_재생_중에_장_링크로_가면_새_장은_멈춘_채다(browser):
    """재생하는 중에 제목의 다음 장 단추로 가면 앞 장은 멈추고 새 장은 멈춘 채 준비된다. 연속 재생으로 넘어가는 길과 다르다."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    page.evaluate("""() => {
      const a = window.__audio;
      let paused = false;
      Object.defineProperty(a, 'paused', { get: () => paused, configurable: true });
      window.__pauses = 0;
      const pause = a.pause;
      a.pause = function () { window.__pauses++; paused = true; return pause.call(this); };
      a.dispatchEvent(new Event('play'));
    }""")
    page.locator('#page-title a.title-step[data-dir="next"]').click()
    page.wait_for_function("() => location.pathname === '/gen/2'")
    page.wait_for_selector("article.chapter-text .verse")
    page.wait_for_timeout(200)
    assert page.evaluate("() => window.__pauses") >= 1, "the chapter left must be paused"
    assert page.get_attribute(".audio-play-btn", "aria-label") == "재생"
    ctx.close()
