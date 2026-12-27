"""E2E: audio player — visibility, chapter teardown, error handling.

Tests cover the bar's teardown (AbortController) and rebuild:
  - audio bar appears on chapter load
  - audio bar is hidden when leaving a chapter page
  - navigating chapter-to-chapter replaces the player without JS errors
  - rapid chapter changes don't cause errors (teardown resilience)
  - error state (404 audio) takes the bar and the headphone button away with no notice (2026-12-24, 이슈 #1180)

and what takes the player's place when the mp3 cannot load (ADR-016 D4, known-issues §26):
  - offline, a chapter with audio that this device has not saved: 「오프라인 상태」
  - offline, a chapter with no audio (Tobit 1): no notice, the bar goes
  - a Wi-Fi with no internet (navigator.onLine stays true): the offline notice
  - a check still waiting when the user moves on does not cover the next chapter's bar

and the books with no recordings (ADR-016 D4, 2026-11-19):
  - 전례시편 and 송가 show no audio bar and request no mp3, even when the player setting is switched on there

and the large screen's player while iOS has moved the visible page (known-issues §88, 2026-12-02):
  - in its first place at the bottom it follows the shift down

and the simple bar and the player sheet (ADR-073 §5, ADR-100 §1):
  - the bar shows the play button and the progress line only; its open button reads the chapter and the elapsed time
    (frozen while it has focus)
  - the bar opens the player sheet; 닫기 and Escape close it and focus goes back to the bar
  - Escape with focus outside the sheet is the page's (it ends a verse selection and leaves the sheet open)
  - a window opened over the sheet closes it without moving focus, so focus returns to that window's button
  - a drag that does not close puts the sheet back to its content's height; a long one closes it

and the portrait phone bar (ADR-100 §1):
  - the play button is a 40px circle in a 44px target and the line sits across the middle; both stay inside the bar and
    the scroll-collapsed mini at every width and text size
  - the floating bar sits 8px above the tab bar at every font size, and the page leaves room for it (2026-12-07)

The tests open a phone-sized window (`PHONE`): the bar and the sheet are the small layout's. The large layout's player is
test_audio_large_player.py's.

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

OFFLINE_NOTICE = "오프라인 상태"   # shown in the bar (#1104)
OFFLINE_ANNOUNCEMENT = "인터넷에 연결하면 들을 수 있습니다."   # said to a screen reader
UNAVAILABLE_NOTICE = "오디오 파일을 준비 중입니다."  # said to screen readers only, when the sound it stops was asked for
# The mp3 failed for a reason other than being offline: the bar and the headphone button are gone and the player emptied
# (ADR-016 D4). The chapter's bar is drawn with the page, so a hidden bar after the verses means it went.
BAR_GONE = ("() => document.getElementById('audio-bar').hidden && !window.getCurrentAudio()"
            " && !document.querySelector('#page-title .title-audio-btn')")


# The audio bar and the player sheet are the small layout's (ADR-100 §1); the large layout's player is
# test_audio_large_player.py's. The tests here open a phone-sized window unless they say otherwise.
PHONE = {"width": 390, "height": 844}


def _open_chapter(browser, path: str, *, audio_404: bool = True, init_script: str = "", clock: bool = False,
                  viewport: dict = PHONE, keep_bar: bool = True, unlisted: tuple = ()):
    """Open a chapter page. Routes audio to 404 by default to avoid network dependency. `clock` installs Playwright's
    fake clock before the page loads (it keeps flowing until a test moves it).

    The mp3 that cannot load would take the bar away (ADR-016 D4), so the player does not hear its `error` unless
    `keep_bar` is False: the tests of that path pass it. `unlisted` takes those chapters (`"neh-6"`) out of the audio
    list the page gets: 녹음이 없는 장은 데이터에서 줄어 가므로(2026-12-26 느헤미야 6장을 채웠다) 시험이 정한다."""
    ctx = browser.new_context(service_workers="block", viewport=viewport)
    ctx.add_init_script("localStorage.clear();")
    if keep_bar:
        ctx.add_init_script(_KEEP_AUDIO_BAR)
    if init_script:
        ctx.add_init_script(init_script)
    page = ctx.new_page()
    if clock:
        page.clock.install()
    if audio_404:
        page.route("**/data/audio/**", lambda route: route.fulfill(status=404))
    if unlisted:
        def drop(route):
            resp = route.fetch()
            body = resp.json()
            # No assert in here (a handler that raises leaves the request hanging): one already missing stays missing
            for chapter in unlisted:
                body["entries"].pop(f"audio/{chapter}.mp3", None)
            route.fulfill(response=resp, json=body)
        page.route("**/data/audio-manifest-v2.json*", drop)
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
    """Rapidly switching chapters doesn't throw JS errors (teardown + init cycle). Every mp3 404s, so each chapter's
    check of why is cut short by the next one."""
    ctx, page = _open_chapter(browser, "gen/1", keep_bar=False)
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

    No notice appears there either. Switching the player setting on while on such a chapter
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

    page.evaluate(_KEEP_AUDIO_BAR)   # Genesis 1's mp3 404s too: the bar must stay for this check
    page.evaluate("() => navigate('/gen/1')")
    # The default window is the large layout, whose CSS keeps the bar out of sight (the player does its work).
    page.wait_for_selector("#audio-bar:not([hidden]) .audio-player", state="attached")
    ctx.close()


def test_mp3를_받지_못하면_안내_없이_오디오_바와_헤드폰_단추를_치운다(browser):
    """서버가 mp3에 404로 답하면 「오디오 파일을 준비 중입니다.」 안내 없이 바와 헤드폰 단추를 치운다(2026-12-24, 이슈 #1180).

    The chapter has audio in the manifest and the device is online, so the check asks the server (HEAD): an answer,
    even 404, means the network works and the offline notice would be wrong. preload="metadata" requests the mp3
    as soon as the chapter opens (that nothing is announced then is test_audio_continuous.py's). With the bar gone the page
    and the tab bar's search button stand as on a chapter that never had a bar (전례시편).
    """
    ctx, page = _open_chapter(browser, "gen/1", keep_bar=False)
    page.wait_for_function(BAR_GONE)
    expect(page.locator(".audio-unavailable")).to_have_count(0)
    place = """() => ({ pad: getComputedStyle(document.getElementById('app')).paddingBottom,
                       search: JSON.stringify(document.getElementById('tab-search').getBoundingClientRect()) })"""
    gone = page.evaluate(place)

    page.evaluate("() => navigate('/lps/23')")
    page.wait_for_function("() => location.pathname === '/lps/23'")
    page.wait_for_selector("article.chapter-text .verse")
    assert page.evaluate(place) == gone, "the page and the search button stand as with no bar"
    ctx.close()


def test_녹음이_없는_장은_오디오_목록을_읽었으면_바를_그리지_않는다(browser):
    """재생 모듈이 오디오 목록을 이미 읽었으면(처음 재생할 때) 목록에 없는 장(토비트 1장)은 바와 헤드폰 단추를 처음부터 그리지 않고
    mp3도 요청하지 않는다. 그려 두고 mp3 오류를 기다리면 바가 잠깐 보였다가 사라진다(ADR-016 D4, 2026-12-24). 바에 있던 키보드
    포커스는 본문으로 간다."""
    ctx, page = _open_chapter(browser, "gen/1")
    page.wait_for_function("() => window.getCurrentAudio() !== null")
    page.evaluate("() => window.getCurrentAudio().dispatchEvent(new Event('play'))")   # the first play reads the list
    page.wait_for_timeout(500)
    requests = []
    page.on("request", lambda r: requests.append(r.url) if "/data/audio/tob-" in r.url else None)
    page.evaluate("""() => {
      window.__barShown = false;
      const bar = document.getElementById('audio-bar');
      new MutationObserver(() => { if (!bar.hidden && location.pathname === '/tob/1') window.__barShown = true; })
        .observe(bar, { attributes: true, childList: true });
    }""")
    page.locator("#audio-bar .audio-play-btn").focus()
    page.evaluate("() => navigate('/tob/1')")
    page.wait_for_function("() => location.pathname === '/tob/1'")
    page.wait_for_selector("article.chapter-text .verse")
    page.wait_for_function(BAR_GONE)
    page.wait_for_timeout(300)
    assert page.evaluate("() => window.__barShown") is False, "the bar must not show on a chapter with no recording"
    assert requests == [], requests
    assert page.evaluate("() => document.activeElement.matches('main#app')")
    ctx.close()


def test_전례시편으로_옮기면_바에_있던_포커스는_본문으로_간다(browser):
    """전례시편에는 바가 없다(ADR-016 D4). 바의 재생 단추에 포커스를 둔 채 옮겨도 포커스가 페이지 처음으로 가지 않는다(WCAG 2.4.3)."""
    ctx, page = _open_chapter(browser, "gen/1")
    page.locator("#audio-bar .audio-play-btn").focus()
    page.evaluate("() => navigate('/lps/23')")
    page.wait_for_function("() => location.pathname === '/lps/23'")
    page.wait_for_selector("article.chapter-text .verse")
    page.wait_for_function("() => document.getElementById('audio-bar').hidden")
    assert page.evaluate("() => document.activeElement.matches('main#app')"), \
        page.evaluate("() => document.activeElement.outerHTML.slice(0, 120)")
    ctx.close()


def test_error_state_then_chapter_change_no_errors(browser):
    """After unavailable state, navigating to another chapter shows a fresh player."""
    init = (
        "localStorage.setItem('bible-audio-pos', "
        "JSON.stringify({bookId:'gen', chapter:1, time:10}));"
    )
    ctx, page = _open_chapter(browser, "gen/1", init_script=init, keep_bar=False)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.wait_for_function(BAR_GONE)

    # Navigate to another chapter — teardown must work even from error state. 2장's mp3 404s too: from here the player
    # does not hear its error, so the bar the new chapter draws stays.
    page.evaluate(_KEEP_AUDIO_BAR)
    page.evaluate("() => navigate('/gen/2')")
    page.wait_for_selector("article.chapter-text .verse")
    page.wait_for_timeout(300)

    assert _is_visible(page, "#audio-bar"), "#audio-bar must be visible after recovery nav"
    expect(page.locator("#audio-bar .audio-player")).to_have_count(1)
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
    """오프라인에서 오디오가 있는 장의 mp3가 이 기기에 없으면 「오프라인 상태」"""
    ctx, page = _open_home_with_saved_manifest(browser)
    ctx.set_offline(True)
    _go_to_chapter(page, "gen/1")

    expect(page.locator(".audio-unavailable")).to_have_text(OFFLINE_NOTICE)
    ctx.close()


@pytest.mark.parametrize("width", [320, 390])
def test_offline_notice_fits_the_bar_at_the_largest_text(browser, width):
    """가장 큰 글자(24px)에서도 오프라인 안내는 한 줄이고 바 안에 있다. 스크롤로 줄인 바도 같다(이슈 #1104)."""
    ctx = browser.new_context(service_workers="block", viewport={"width": width, "height": 700}, is_mobile=True, has_touch=True)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script("localStorage.setItem('bible-font-size', '24')")
    page = ctx.new_page()
    page.route("**/data/audio/**", lambda route: route.abort("internetdisconnected"))
    page.goto(f"{BASE}/gen/1")
    page.wait_for_selector(".audio-unavailable")
    measure = """() => {
      const notice = document.querySelector('.audio-unavailable'), text = document.createRange();
      text.selectNodeContents(notice);
      const words = document.createRange(); words.selectNodeContents(notice.lastChild);
      const bar = document.getElementById('audio-bar').getBoundingClientRect(), t = text.getBoundingClientRect();
      return { font: parseFloat(getComputedStyle(document.documentElement).fontSize), lines: words.getClientRects().length,
               inside: t.top >= bar.top && t.bottom <= bar.bottom && t.left >= bar.left && t.right <= bar.right }; }"""
    fits = {"font": 24, "lines": 1, "inside": True}
    assert page.evaluate(measure) == fits
    page.wait_for_selector("#launch-screen", state="detached")
    page.evaluate("window.scrollTo({ top: 500, behavior: 'instant' })")
    page.wait_for_selector("#tab-dock.collapsed")
    page.wait_for_function("() => !document.getElementById('audio-bar').getAnimations().length")
    assert page.evaluate(measure) == fits
    # 홈 표시줄이 있는 아이폰에서는 `--dock-edge`가 18px이라 줄인 바가 4px 더 좁다. 시험 브라우저에는 안전 영역이 없어 값을 직접 넣는다
    before = page.evaluate("() => document.getElementById('audio-bar').offsetWidth")
    page.evaluate("document.documentElement.style.setProperty('--dock-edge', '18px')")
    page.wait_for_function("w => document.getElementById('audio-bar').offsetWidth === w - 4", arg=before)
    assert page.evaluate(measure) == fits
    ctx.close()


def test_offline_chapter_without_audio_hides_the_bar(browser):
    """오프라인이어도 오디오가 없는 장(토비트 1장)은 안내 없이 바를 숨긴다(2026-12-24, 이슈 #1180)."""
    ctx, page = _open_home_with_saved_manifest(browser)
    ctx.set_offline(True)
    _go_to_chapter(page, "tob/1")

    page.wait_for_function(BAR_GONE)
    expect(page.locator(".audio-unavailable")).to_have_count(0)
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
    """앞 장의 확인을 기다리는 동안 다른 장으로 옮기면, 앞 장의 안내가 새 장에 나오지 않는다.

    Genesis 1's check waits on the server probe (HEAD, held unanswered) when the user opens Tobit 1. Leaving cancels
    the probe, so Genesis 1's check ends right after the move; unless it sees its player's signal aborted, it puts the
    offline notice where Tobit 1 has taken its bar away (no recording, 2026-12-24).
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
    page.wait_for_function(BAR_GONE)
    page.wait_for_timeout(500)
    expect(page.locator(".audio-unavailable")).to_have_count(0)
    assert page.evaluate("() => document.getElementById('audio-bar').hidden")
    ctx.close()


def test_large_screen_player_follows_the_ios_viewport_shift(browser):
    """On a large screen the player floats in its first place at the bottom (ADR-100 §4). While iOS has scrolled the
    visible page below the layout viewport (known-issues §88, `html.vv-shifted` with `--vv-bottom-shift`), it moves down by
    that much so it stays at the visible bottom, as the phone's bars do. Chromium cannot reproduce the iOS offset, so the
    class is set by hand."""
    ctx = browser.new_context(service_workers="block", viewport={"width": 744, "height": 1133})
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(_STUB_AUDIO)
    page = ctx.new_page()
    page.route("**/data/audio/**", lambda route: route.fulfill(status=404))
    page.goto(f"{BASE}/luke/21")
    page.wait_for_selector("article.chapter-text .verse")
    page.wait_for_selector("#audio-sheet[data-place='float']:not([hidden])")
    page.wait_for_timeout(400)   # the fade-in ends

    shift = 150
    bottom = "() => Math.round(document.getElementById('audio-sheet').getBoundingClientRect().bottom)"
    page.evaluate("() => window.scrollTo({ top: 600, behavior: 'instant' })")
    before = page.evaluate(bottom)
    assert abs(before - (page.evaluate("() => innerHeight") - 12)) <= 1, "precondition: 12px above the bottom"
    page.evaluate(f"""() => {{
        const root = document.documentElement;
        root.classList.add('vv-shifted');
        root.style.setProperty('--vv-shift', '{shift}px');
        root.style.setProperty('--vv-bottom-shift', '{shift}px');
    }}""")
    assert page.evaluate(bottom) == before + shift, "while shifted, the player moves down by the shift"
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

_BAR_BOXES = """() => Object.fromEntries(['#audio-bar', '.audio-player', '.audio-play-btn', '.audio-open-btn', '.audio-line']
  .map((s) => {
    const e = document.querySelector(s.startsWith('#') ? s : '#audio-bar ' + s), r = e.getBoundingClientRect();
    return [s, { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height,
      display: getComputedStyle(e).display, over: e.scrollWidth - e.clientWidth }];
  }))"""

# The painted circle of the play button: its content box, as `background-clip: content-box` paints it.
_PLAY_CIRCLE = """() => {
  const b = document.querySelector('#audio-bar .audio-play-btn'), cs = getComputedStyle(b), r = b.getBoundingClientRect();
  return { box: [r.width, r.height], clip: cs.backgroundClip, circle: r.width - 2 * parseFloat(cs.paddingLeft),
    radius: cs.borderRadius };
}"""


def _portrait_bar(browser, width: int, font: int):
    """A portrait phone at `font` px text with the audio bar showing."""
    ctx = browser.new_context(service_workers="block", viewport={"width": width, "height": 800}, is_mobile=True,
                              has_touch=True, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE + f"try {{ localStorage.setItem('bible-font-size', '{font}'); }} catch(_) {{}}")
    ctx.add_init_script(_KEEP_AUDIO_BAR)
    page = ctx.new_page()
    page.route("**/data/audio/**", lambda route: route.fulfill(status=200, body=b"", content_type="audio/mpeg"))
    page.goto(f"{BASE}/gen/1")
    page.wait_for_selector("#audio-bar:not([hidden]) .audio-open-btn", timeout=20_000)
    assert page.evaluate("() => document.documentElement.style.fontSize") == f"{font}px"
    page.wait_for_timeout(300)
    return ctx, page


def _inside(box, bar) -> bool:
    return box["display"] != "none" and box["width"] > 0 and box["left"] >= bar["left"] - 0.5 and box["right"] <= bar["right"] + 0.5


@pytest.mark.only_browser("chromium")
@pytest.mark.parametrize("width, font", [(320, 24), (320, 16), (375, 18), (430, 24)],
                         ids=["320px-24px", "320px-16px", "375px-18px", "430px-24px"])
def test_portrait_bar_keeps_play_and_line(browser, width, font):
    """세로의 오디오 바에는 재생 단추와 진행선만 있다(ADR-100 §1). 재생 단추는 지름 40px의 원이고 누르는 자리는 44px이다. 진행선은
    바의 세로 가운데에 있다. 글자 크기와 폭에 상관없이 둘 다 바 안에 있고, 장 이름, 시간, 타이머 표시는 없다. 스크롤로 줄인 미니도
    같다."""
    ctx, page = _portrait_bar(browser, width, font)
    assert page.evaluate("() => document.querySelectorAll('#audio-bar :is(.audio-title, .audio-time, .audio-timer-badge, .audio-open-icon)').length") == 0
    for collapsed in (False, True):
        if collapsed:
            page.evaluate("() => { document.body.classList.add('tabbar-collapsed'); document.querySelector('#tab-dock').classList.add('collapsed'); }")
            page.wait_for_timeout(400)
        b = page.evaluate(_BAR_BOXES)
        bar = b["#audio-bar"]
        assert b[".audio-player"]["over"] <= 1 and bar["right"] <= width, b
        for part in (".audio-play-btn", ".audio-line"):
            assert _inside(b[part], bar), (collapsed, part, b)
        line = b[".audio-line"]
        assert abs((line["top"] + line["bottom"]) / 2 - (bar["top"] + bar["bottom"]) / 2) <= 1.5, (collapsed, b)
        # The scroll-collapsed mini sits between the tab circle and the search circle: at 320px its line is about 70px.
        assert line["width"] >= (60 if collapsed else 100), (collapsed, b)
        play = page.evaluate(_PLAY_CIRCLE)
        assert play == {"box": [44, 44], "clip": "content-box", "circle": 40, "radius": "50%"}, play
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


# ── 단순한 바와 플레이어 시트(ADR-073 §5, ADR-100 §1) ──
# 바에는 재생 단추와 진행선을 둔 단추 하나가 있고, 그 단추가 플레이어 시트를 연다. 장 이름, 시간, 재생 위치와 속도는 시트에 있다.


def test_바는_재생_단추와_진행선만_보이고_시트_열기를_읽는다(browser):
    """장 이름과 지난 시간은 바에 보이지 않고 열기 단추의 이름으로 읽는다(ADR-100 §1). 진행선은 재생 위치만큼 칠한다."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    page.wait_for_selector("#audio-bar .audio-open-btn")
    expect(page.locator("#audio-bar .audio-open-btn")).to_have_text("")
    expect(page.locator("#audio-bar .audio-open-btn")).to_have_attribute("aria-label", "플레이어 열기, 창세기 1장, 0초 지남")
    page.evaluate("""() => {
      Object.defineProperty(window.__audio, 'currentTime', { value: 83, writable: true, configurable: true });
      window.__audio.dispatchEvent(new Event('timeupdate'));
    }""")
    expect(page.locator("#audio-bar .audio-open-btn")).to_have_attribute("aria-label", "플레이어 열기, 창세기 1장, 1분 23초 지남")
    assert page.evaluate("() => document.querySelector('#audio-bar .audio-line').style.getPropertyValue('--fill')") == "83%"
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
