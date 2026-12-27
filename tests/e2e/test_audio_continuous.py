"""E2E: 오디오 연속 재생(ADR-073 §1-§3, 설계 continuous-audio §3, §5).

한 장이 끝나면(`ended`) 재생 모듈이 앞 장을 읽은 장으로 센 뒤 다음 장을 같은 플레이어에 넣어 재생하고, 화면도 그 장으로 옮긴다.

  - 화면이 따라가도 뒤로 가기 기록은 쌓이지 않는다(주소를 바꿔 쓴다)
  - 옮기기 전에 앞 장을 읽은 장으로 센다(ADR-069 §1)
  - 설정 「연속 재생」을 끄면 장이 끝나도 머문다
  - 녹음이 없는 장(느헤미야 6장)은 건너뛰고, 마지막 장(요한의 묵시록 22장)이 끝나면 멈춘다
  - 하던 일(고른 절)이 있으면 화면 옮기기를 미루고, 그 일이 끝나면 옮긴다. 미룬 사이 다른 화면으로 가면 옮기지 않는다
  - 사용자가 다른 장을 열기 시작하면(링크, 뒤로 가기) 그 장의 본문을 받는 사이에도 소리를 따라 옮기지 않는다
  - 다음 장으로 넘어가려고 오디오 목록을 기다리는 사이 사용자가 재생을 누르면 넘어가지 않는다
  - 재생 속도는 장이 넘어가도 그대로다
  - 다음 장의 본문을 받지 못하면 화면은 앞 장에 둔다
  - 넘어간 장을 다시 그려도 플레이어를 멈추지 않는다
  - 넘어간 장의 mp3를 받지 못하면 안내를 보이고 스크린 리더에 알리며, 화면을 옮기지 않는다
  - 소리를 따라 옮긴 화면은 방문(page_view)으로 세지 않는다
  - 넘어갈 때 「일시정지」와 「재생」을 알리지 않는다. 사용자가 누른 재생과 일시정지는 알리고, 연속 재생을 끄면 장 끝에서 「일시정지」를 알린다
  - 화면이 따라가며 오디오 바를 다시 그려도 키보드 초점은 같은 컨트롤(재생 단추, 플레이어 열기 단추)에 남는다(WCAG 2.4.3)
  - 잠금 화면에 장 이름을 보이고, 앞 장과 다음 장 단추는 그 장을 재생한다. 갈 장이 없으면 재생을 그대로 둔다
  - 플레이어 시트의 앞 장과 다음 장 단추는 그 장을 재생하고 화면을 옮긴다. 시트는 장이 넘어가도 열려 있고, 다른 화면으로 가거나 mp3를 받지 못하면 닫힌다
  - 다음 장이 있으면 반복 재생으로 두어 장이 저절로 끝나지 않게 하고, 처음으로 돌아오는 순간 넘어간다(ADR-073 §6)

오디오 파일 없이 시험하려고 `test_audio.py`의 가짜 오디오(`_STUB_AUDIO`)를 쓴다. `ended`는 직접 보낸다.
"""

import re

import pytest
from playwright.sync_api import expect

from .conftest import RECORD_ANNOUNCEMENTS
from .test_audio import BAR_GONE, BASE, OFFLINE_ANNOUNCEMENT, OFFLINE_NOTICE, UNAVAILABLE_NOTICE, _STUB_AUDIO, _continuous_off, _count, _is_visible, _open_chapter, open_player_sheet
from .test_navigation import _page_view_context, _sent


def _end(page):
    """지금 장을 끝까지 들었다(`ended`)."""
    page.evaluate("() => window.__audio.dispatchEvent(new Event('ended'))")


def _wait_path(page, path: str):
    page.wait_for_function("(p) => location.pathname === p", arg=path, timeout=3000)
    page.wait_for_selector("article.chapter-text .verse")


def test_장이_끝나면_다음_장으로_넘어가고_뒤로_가기가_쌓이지_않는다(browser):
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    length = page.evaluate("() => history.length")
    _end(page)
    _wait_path(page, "/gen/2")
    page.wait_for_function("() => document.title.startsWith('창세기 2장')")
    assert page.evaluate("() => history.length") == length, "the screen must follow without a new history entry"
    assert page.evaluate("() => window.__audioCount") == 1, "the next chapter must play in the same player"
    assert not errors, errors
    ctx.close()


def test_넘어가기_전에_앞_장을_읽은_장으로_센다(browser):
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    _end(page)
    _wait_path(page, "/gen/2")
    assert _count(page, "gen", 1) == 1, "the chapter heard to the end must be counted before the screen moves"
    ctx.close()


def test_연속_재생을_끄면_장이_끝나도_머문다(browser):
    """장 끝에서 멈추므로 지금처럼 「일시정지」를 알린다."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    page.evaluate("() => localStorage.setItem('bible-audio-continuous', '0')")
    page.evaluate(RECORD_ANNOUNCEMENTS)
    _end(page)
    page.wait_for_timeout(1000)
    assert page.evaluate("() => location.pathname") == "/gen/1"
    assert page.evaluate("() => window.__said") == ["일시정지"]
    ctx.close()


def test_녹음이_없는_장은_건너뛴다(browser):
    """오디오 목록에서 느헤미야 6장을 뺀다."""
    ctx, page = _open_chapter(browser, "neh/5", init_script=_STUB_AUDIO, unlisted=("neh-6",))
    _end(page)
    _wait_path(page, "/neh/7")
    ctx.close()


def test_마지막_장이_끝나면_멈춘다(browser):
    ctx, page = _open_chapter(browser, "rev/22", init_script=_STUB_AUDIO)
    _end(page)
    page.wait_for_timeout(1000)
    assert page.evaluate("() => location.pathname") == "/rev/22"
    ctx.close()


def _select_first_verse(page):
    page.evaluate("() => document.querySelector('article.chapter-text .verse').classList.add('verse-selected')")


# 고른 절을 모두 놓는다. 다른 일과 한 번에 실행해야 하는 시험이 있어 문자열로 둔다.
_UNSELECT = "document.querySelectorAll('.verse-selected').forEach((v) => v.classList.remove('verse-selected'))"


def _unselect(page):
    page.evaluate(f"() => {_UNSELECT}")


def test_하던_일이_있으면_화면_옮기기를_미룬다(browser):
    """고른 절이 있으면 소리만 다음 장으로 넘어가고 화면은 그대로다. 절 고르기가 끝나면 재생 중인 장으로 옮긴다(ADR-073 §3)."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    _select_first_verse(page)
    _end(page)
    page.wait_for_timeout(1000)
    assert page.evaluate("() => location.pathname") == "/gen/1", "the move must wait while a verse is selected"
    _unselect(page)
    _wait_path(page, "/gen/2")
    ctx.close()


def test_미룬_사이_다른_화면으로_가면_옮기지_않는다(browser):
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    _select_first_verse(page)
    _end(page)
    page.wait_for_timeout(1000)
    assert page.evaluate("() => location.pathname") == "/gen/1", "precondition: the move waits"
    page.evaluate("() => navigate('/')")
    page.wait_for_function("() => document.getElementById('audio-bar')?.hidden === true")
    _unselect(page)
    page.wait_for_timeout(3000)
    assert page.evaluate("() => location.pathname") == "/", "a move dropped by leaving the chapter must not come back"
    ctx.close()


def _slow_fetch(page, delays: dict):
    """주소가 키로 끝나는 요청의 응답을 그 값(밀리초)만큼 늦게 돌려준다. 본문(`data-fetch.js`)과 오디오 목록(`audio-engine.js`)을 받는
    코드는 호출할 때마다 `window.fetch`를 읽으므로 페이지 안에서 바꾼다(`page.route`의 처리기에서 기다리면 시험 쪽이 멈춘다)."""
    page.evaluate("""(delays) => {
      const f = window.fetch;
      window.fetch = function (u, ...rest) {
        const p = f.call(this, u, ...rest);
        const key = Object.keys(delays).find((k) => String(u).endsWith(k));
        return key ? p.then((r) => new Promise((res) => setTimeout(() => res(r), delays[key]))) : p;
      };
    }""", delays)


def _shows(page, path: str, title: str):
    """화면이 그 장이다: 주소와 문서 제목이 그 장의 것이다."""
    assert page.evaluate("() => [location.pathname, document.title.split(' — ')[0]]") == [path, title]


def test_미룬_옮기기는_사용자가_여는_장을_덮어쓰지_않는다(browser):
    """옮기기를 미룬 사이 절 고르기를 끝내고 다른 장을 열면, 라우터는 화면을 옮기기 시작하며 절 고르기를 끝내고 그 장의 본문을
    기다린다. 그동안은 하던 일이 없는 것으로 보이지만, 1초마다 다시 확인하는 옮기기가 주소를 바꿔 써서 사용자가 연 장을 버리면
    안 된다(최종 리뷰 2026-12-09)."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    _select_first_verse(page)
    _end(page)
    page.wait_for_timeout(1000)
    assert page.evaluate("() => location.pathname") == "/gen/1", "precondition: the move waits"
    length = page.evaluate("() => history.length")
    # Longer than the 1 s between tries, so the waiting move is tried at least once while the user's chapter loads.
    _slow_fetch(page, {"/gen-5.json": 1500})
    # In one go: the move is tried again every second and the selection no longer holds it once let go of.
    page.evaluate(f"() => {{ {_UNSELECT}; navigate('/gen/5'); }}")
    page.wait_for_timeout(2500)
    _shows(page, "/gen/5", "창세기 5장")
    assert page.evaluate("() => history.length") == length + 1, "the user's own history entry must stay"
    ctx.close()


@pytest.mark.parametrize("list_known", [True, False], ids=["list-known", "list-unread"])
def test_본문을_받는_사이_사용자가_연_장을_옮기기가_덮어쓰지_않는다(browser, list_known):
    """장이 끝나자마자 사용자가 다른 장을 열면, 넘어간 장의 본문이 먼저 와도 화면을 그 장으로 옮기지 않는다. 오디오 목록을 아직
    읽지 못했으면(`list-unread`) 목록을 기다리는 사이 사용자가 화면을 옮기기 시작했으므로 다음 장으로 넘어가지도 않는다."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    if list_known:
        # The first play reads the audio list (audio-engine.js `audioKeys`), so the advance does not wait for it.
        page.evaluate("() => window.__audio.dispatchEvent(new Event('play'))")
        page.wait_for_timeout(500)
    page.evaluate("() => { const a = window.__audio; const play = a.play.bind(a); window.__plays = 0; a.play = () => { window.__plays++; return play(); }; }")
    _slow_fetch(page, {"/gen-2.json": 300, "/gen-5.json": 1000})
    _end(page)
    page.evaluate("() => navigate('/gen/5')")
    page.wait_for_timeout(2500)
    _shows(page, "/gen/5", "창세기 5장")
    if not list_known:
        assert page.evaluate("() => window.__plays") == 0, "chapter 2 must not start on the way to the user's chapter"
    ctx.close()


def test_뒤로_가기로_여는_장을_미룬_옮기기가_덮어쓰지_않는다(browser):
    """뒤로 가기도 사용자가 연 화면이다. 그 장의 본문을 기다리는 사이 미룬 옮기기가 그 기록 항목을 바꿔 쓰지 않는다."""
    ctx, page = _open_chapter(browser, "gen/5", init_script=_STUB_AUDIO)
    page.evaluate("() => navigate('/gen/1')")
    page.wait_for_function("() => document.title.startsWith('창세기 1장')")
    _select_first_verse(page)
    _end(page)
    # Half a try away from the next one: back sends popstate a moment after the selection ends.
    page.wait_for_timeout(1500)
    assert page.evaluate("() => location.pathname") == "/gen/1", "precondition: the move waits"
    _slow_fetch(page, {"/gen-5.json": 1500})
    page.evaluate(f"() => {{ {_UNSELECT}; history.back(); }}")
    page.wait_for_timeout(2500)
    _shows(page, "/gen/5", "창세기 5장")
    ctx.close()


def test_넘어가도_재생_속도를_지킨다(browser):
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    open_player_sheet(page)
    page.locator(".audio-sheet-speed").click()
    expect(page.locator(".audio-sheet-speed-value")).to_have_text("1.25×")
    _end(page)
    _wait_path(page, "/gen/2")
    expect(page.locator(".audio-sheet-speed-value")).to_have_text("1.25×")
    assert page.evaluate("() => window.__audio.defaultPlaybackRate") == 1.25
    ctx.close()


def test_시트의_다음_장_단추는_다음_장을_재생하고_화면을_옮긴다(browser):
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    open_player_sheet(page)
    page.locator("#audio-sheet .audio-sheet-next").click()
    _wait_path(page, "/gen/2")
    expect(page.locator("#audio-sheet-title")).to_have_text("창세기 2장")
    assert _is_visible(page, "#audio-sheet"), "the sheet stays open while the screen follows the player"
    ctx.close()


def test_시트의_앞_장_단추는_앞_장을_재생하고_화면을_옮긴다(browser):
    ctx, page = _open_chapter(browser, "gen/2", init_script=_STUB_AUDIO)
    open_player_sheet(page)
    page.locator("#audio-sheet .audio-sheet-prev").click()
    _wait_path(page, "/gen/1")
    expect(page.locator("#audio-sheet-title")).to_have_text("창세기 1장")
    assert _is_visible(page, "#audio-sheet"), "the sheet stays open while the screen follows the player"
    ctx.close()


def test_화면이_따라가지_못해도_시트는_재생하는_장의_이름을_보인다(browser):
    """다음 장의 본문을 받지 못하면 화면은 앞 장에 남고 바를 다시 그리지 않는다. 시트는 플레이어가 새 장을 받기 시작할 때
    (`loadstart`) 그 장의 이름으로 바뀐다."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    page.route("**/data/bible/gen-2.json", lambda route: route.abort())
    # The stub's src setter fetches nothing, so the player sends no loadstart of its own: send it when the engine plays the
    # chapter it has just put in the player.
    page.evaluate("""() => {
      const a = window.__audio;
      const play = a.play.bind(a);
      a.play = () => { a.dispatchEvent(new Event('loadstart')); return play(); };
    }""")
    open_player_sheet(page)
    page.locator("#audio-sheet .audio-sheet-next").click()
    expect(page.locator("#audio-sheet-title")).to_have_text("창세기 2장")
    assert page.evaluate("() => location.pathname") == "/gen/1"
    ctx.close()


def test_시트를_연_채_장이_끝나면_시트는_열린_채_다음_장을_보인다(browser):
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    open_player_sheet(page)
    _end(page)
    _wait_path(page, "/gen/2")
    assert _is_visible(page, "#audio-sheet")
    expect(page.locator("#audio-sheet-title")).to_have_text("창세기 2장")
    expect(page.locator("#audio-bar .audio-open-btn")).to_have_attribute("aria-label", re.compile("^플레이어 열기, 창세기 2장, "))
    ctx.close()


def test_다른_화면으로_가면_시트가_닫힌다(browser):
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    open_player_sheet(page)
    # The phone's sheet covers the tab bar: the press is sent to the home tab (its click handler, tabbar.js).
    page.locator("#tab-bar [data-tab='home']").dispatch_event("click")
    page.wait_for_function("() => document.getElementById('audio-sheet').hidden === true", timeout=3000)
    page.wait_for_function("() => document.getElementById('audio-bar').hidden === true", timeout=3000)
    ctx.close()


def test_시트를_연_채_mp3를_받지_못하면_시트를_닫고_바를_숨긴다(browser):
    """녹음을 받지 못하면(오프라인이 아닌 까닭) 안내 없이 바를 숨긴다(2026-12-24, 이슈 #1180). 시트가 열려 있었으면 먼저 닫는다."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO, keep_bar=False)
    open_player_sheet(page)
    page.evaluate("""() => {
      const a = window.__audio;
      Object.defineProperty(a, 'error', { get: () => ({ code: 2 }), configurable: true });
      a.dispatchEvent(new Event('error'));
    }""")
    page.wait_for_function(BAR_GONE)
    page.wait_for_function("() => document.getElementById('audio-sheet').hidden === true", timeout=3000)
    expect(page.locator(".audio-unavailable")).to_have_count(0)
    ctx.close()


def test_다음_장의_본문을_받지_못하면_화면은_그대로_둔다(browser):
    """비행기 모드로 잠든 경우다. 실패 화면을 그리면 장이 아닌 화면이 되어 재생이 멈추므로 화면은 앞 장에 두고 소리는 이어 간다."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    page.route("**/data/bible/gen-2.json", lambda route: route.abort())
    _end(page)
    page.wait_for_timeout(2000)
    assert page.evaluate("() => location.pathname") == "/gen/1"
    assert _is_visible(page, "#audio-bar"), "the bar must stay while the next chapter plays"
    ctx.close()


def test_넘어간_장을_다시_그려도_멈추지_않는다(browser):
    """화면이 따라가며 라우터가 새 장을 그리고 바를 다시 그려도 재생 모듈은 그 장을 이미 갖고 있어 멈추지 않는다(작업 2의 약속)."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    page.evaluate("""() => {
      const a = window.__audio;
      let paused = false;
      Object.defineProperty(a, 'paused', { get: () => paused, configurable: true });
      window.__pauses = 0;
      // Every pause() after the latest play() is counted.
      a.play = function () { paused = false; window.__pauses = 0; this.dispatchEvent(new Event('play')); return Promise.resolve(); };
      a.pause = function () { window.__pauses++; paused = true; };
      a.dispatchEvent(new Event('play'));
      paused = true;   // the browser stops the player at the end of the chapter, then sends ended
      a.dispatchEvent(new Event('ended'));
    }""")
    _wait_path(page, "/gen/2")
    page.wait_for_timeout(300)
    assert page.evaluate("() => window.__pauses") == 0, "drawing the chapter the player moved to must not pause it"
    assert page.evaluate("() => window.__audio.paused") is False
    assert page.get_attribute(".audio-play-btn", "aria-label") == "일시정지"
    ctx.close()


def test_넘어간_장의_mp3를_받지_못하면_바를_숨기고_화면을_옮기지_않는다(browser):
    """다음 장을 넣자마자 mp3를 받지 못하면(오류 code 4) 재생은 멈추고 바가 숨는다(2026-12-24, 이슈 #1180). 기다리던 화면 옮기기는
    버려져, 바가 숨은 뒤 화면이 늦게 옮겨 가지 않는다. 보이는 안내는 없고 화면 읽기 프로그램에만 그 장의 이름과 까닭을 알린다."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO, keep_bar=False)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.evaluate(RECORD_ANNOUNCEMENTS)
    page.evaluate("""() => {
      const a = window.__audio;
      a.play = function () {
        Object.defineProperty(a, 'error', { get: () => ({ code: 4 }), configurable: true });
        queueMicrotask(() => a.dispatchEvent(new Event('error')));
        return Promise.reject(new DOMException('The element has no supported sources.', 'NotSupportedError'));
      };
      a.dispatchEvent(new Event('ended'));
    }""")
    page.wait_for_function(BAR_GONE)
    shown_at = page.evaluate("() => location.pathname")
    page.wait_for_timeout(3000)
    assert page.evaluate("() => location.pathname") == shown_at, "no late move after the bar went"
    assert shown_at == "/gen/1", "the screen stays where it was: nothing plays to follow"
    assert page.evaluate("() => window.getCurrentAudio()") is None, "the failed chapter must leave the player empty"
    assert page.evaluate("() => document.getElementById('audio-bar').hidden")
    expect(page.locator(".audio-unavailable")).to_have_count(0)
    # The player stopped with no press: a screen reader user hears why (WCAG 4.1.3, ADR-016 D4). The screen still shows
    # 1장, so the words name the chapter that failed (known-issues §118).
    assert page.evaluate("() => window.__said") == ["창세기 2장 오디오 파일을 준비 중입니다."]
    assert not errors, errors
    ctx.close()


def test_넘어간_장이_오프라인이면_안내를_보이고_그_장의_이름을_알린다(browser):
    """넘어간 장의 mp3를 오프라인이라 받지 못하면 「오프라인 상태」를 보인다(이슈 #1104). 화면은 앞 장에 있으므로 화면 읽기
    프로그램에 알리는 글은 그 장의 이름을 앞에 둔다(known-issues §118). 바를 숨기는 것은 오프라인이 아닌 까닭뿐이다(2026-12-24, 이슈 #1180)."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO, keep_bar=False)
    # The server does not answer: the check finds the device offline (ADR-016 D4).
    page.route("**/data/audio/**", lambda route: route.abort("internetdisconnected") if route.request.method == "HEAD"
               else route.fulfill(status=404))
    page.evaluate(RECORD_ANNOUNCEMENTS)
    page.evaluate("""() => {
      const a = window.__audio;
      a.play = function () {
        Object.defineProperty(a, 'error', { get: () => ({ code: 4 }), configurable: true });
        queueMicrotask(() => a.dispatchEvent(new Event('error')));
        return Promise.reject(new DOMException('The element has no supported sources.', 'NotSupportedError'));
      };
      a.dispatchEvent(new Event('ended'));
    }""")
    expect(page.locator(".audio-unavailable")).to_have_text(OFFLINE_NOTICE)
    assert page.evaluate("() => location.pathname") == "/gen/1"
    assert _is_visible(page, "#audio-bar")
    assert page.evaluate("() => window.__said") == ["창세기 2장은 " + OFFLINE_ANNOUNCEMENT]
    ctx.close()


def test_재생하던_장의_mp3를_받지_못하게_되면_안내를_알린다(browser):
    """재생을 누른 뒤 mp3를 더 받지 못하면 소리가 멈추고 바가 숨는다. 서버는 응답하므로 오프라인 안내가 아니다(2026-12-24, 이슈
    #1180). 보이는 안내가 없어도 화면 읽기 프로그램에는 그 까닭을 알린다(ADR-016 D4)."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO, keep_bar=False)
    page.locator(".audio-play-btn").click()
    page.wait_for_timeout(300)   # the bar's 「재생」 is said in the next frame
    page.evaluate(RECORD_ANNOUNCEMENTS)
    page.evaluate("""() => {
      const a = window.__audio;
      Object.defineProperty(a, 'error', { get: () => ({ code: 2 }), configurable: true });
      a.dispatchEvent(new Event('error'));
    }""")
    page.wait_for_function(BAR_GONE)
    page.wait_for_function("(n) => window.__said.includes(n)", arg=UNAVAILABLE_NOTICE)
    expect(page.locator(".audio-unavailable")).to_have_count(0)
    ctx.close()


def test_장을_열며_mp3를_받지_못하면_바를_숨기기만_하고_제목_알림을_남긴다(browser):
    """장을 열면 mp3를 바로 요청하므로, 받지 못하면 재생을 누르기 전에 바가 숨는다(2026-12-24, 이슈 #1180). 이때는 알리지 않는다.
    알리는 칸이 하나라 라우터가 알린 장 제목(또는 업데이트 안내)을 덮어쓴다. 아무것도 재생하지 않았으니 멈춘 소리도 없다."""
    ctx, page = _open_chapter(browser, "gen/1", keep_bar=False)
    page.wait_for_function(BAR_GONE)
    page.evaluate(RECORD_ANNOUNCEMENTS)
    # The check of 2장's mp3 asks the server last (HEAD); the bar goes once it answers.
    heads = []
    page.on("request", lambda r: heads.append(r.url) if r.method == "HEAD" and "gen-2.mp3" in r.url else None)
    page.evaluate("() => navigate('/gen/2')")
    page.wait_for_function("() => location.pathname === '/gen/2' && document.title.startsWith('창세기 2장')")
    for _ in range(100):
        if heads:
            break
        page.wait_for_timeout(50)
    assert heads, "2장's check must have asked the server"
    page.wait_for_function(BAR_GONE)
    page.wait_for_timeout(500)
    assert page.evaluate("() => window.__said") == ["창세기 2장"]
    ctx.close()


def test_소리를_따라_옮긴_화면은_방문으로_세지_않는다(browser):
    """읽는 분이 연 화면이 아니다. 잠든 동안 장마다 방문이 쌓이지 않게 한다(ADR-038 §2의 원칙과 같다)."""
    ctx = _page_view_context(browser)
    ctx.add_init_script(_STUB_AUDIO)
    page = ctx.new_page()
    page.route("**/data/audio/**", lambda route: route.fulfill(status=404))
    page.goto(f"{BASE}/gen/1")
    page.wait_for_selector("article.chapter-text .verse")
    before = len(_sent(page, 1))
    _end(page)
    _wait_path(page, "/gen/2")
    page.wait_for_timeout(1000)
    assert page.evaluate("() => window.__pageViews.length") == before, page.evaluate("() => window.__pageViews")
    ctx.close()


# 장 끝의 차례를 흉내 낸다. 브라우저는 장이 끝나면 `ended`가 이미 참인 채로 플레이어를 멈추고(`pause`) 이어 `ended`를 보낸다.
# `play()`와 `pause()`는 상태를 바꾸고 그 이벤트를 보낸다. 상태는 `window.__st`에 둔다.
_NATURAL_PLAYER = """() => {
  const a = window.__audio;
  const st = window.__st = { paused: true, ended: false };
  Object.defineProperty(a, 'paused', { get: () => st.paused, configurable: true });
  Object.defineProperty(a, 'ended', { get: () => st.ended, configurable: true });
  a.play = function () { st.paused = false; st.ended = false; this.dispatchEvent(new Event('play')); return Promise.resolve(); };
  a.pause = function () { if (st.paused) return; st.paused = true; this.dispatchEvent(new Event('pause')); };
}"""

_NATURAL_END = """() => {
  const a = window.__audio;
  window.__st.ended = true;
  window.__st.paused = true;
  a.dispatchEvent(new Event('pause'));
  a.dispatchEvent(new Event('ended'));
}"""


def test_넘어갈_때_재생과_일시정지를_알리지_않는다(browser):
    """장이 끝나 다음 장으로 넘어가는 일은 사용자가 한 일이 아니다. 스크린 리더가 장마다 소리 위로 「일시정지」와 「재생」을
    읽지 않게 한다. 사용자가 누른 재생과 일시정지는 지금처럼 알린다."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    page.evaluate(_NATURAL_PLAYER)
    page.evaluate(RECORD_ANNOUNCEMENTS)
    page.locator(".audio-play-btn").click()
    page.wait_for_function("() => window.__said.includes('재생')")
    page.evaluate("() => { window.__said = []; }")
    page.evaluate(_NATURAL_END)
    _wait_path(page, "/gen/2")
    page.wait_for_timeout(500)
    said = page.evaluate("() => window.__said")
    assert "일시정지" not in said and "재생" not in said, said
    assert page.evaluate("() => window.__audio.paused") is False, "the next chapter must be playing"
    page.locator(".audio-play-btn").click()
    page.wait_for_function("() => window.__said.includes('일시정지')")
    ctx.close()


@pytest.mark.parametrize("press", ["button", "space"])
def test_목록을_기다리는_사이_누른_재생은_넘어가며_끊기지_않는다(browser, press):
    """장이 끝났을 때 오디오 목록을 아직 읽지 못했으면 다음 장으로 넘어가기 전에 목록을 기다린다. 그사이 사용자가 재생을 누르면
    끝난 장을 다시 듣는 것이므로, 늦게 온 목록이 그 재생을 끊고 다음 장으로 넘어가지 않는다(known-issues §116). 스페이스 키도 바의
    재생 단추와 같다. 누른 재생은 넘어가는 중에도 알린다."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    page.evaluate(_NATURAL_PLAYER)
    page.evaluate(RECORD_ANNOUNCEMENTS)
    _slow_fetch(page, {"/audio-manifest-v2.json": 1500})
    page.evaluate(_NATURAL_END)
    if press == "button":
        page.locator(".audio-play-btn").click()
    else:
        page.evaluate("() => document.activeElement?.blur()")
        page.keyboard.press("Space")
    page.wait_for_function("() => window.__said.includes('재생')", timeout=1000)
    page.wait_for_timeout(2500)
    _shows(page, "/gen/1", "창세기 1장")
    assert page.evaluate("() => window.__audio.paused") is False, "the replay must go on"
    assert "일시정지" not in page.evaluate("() => window.__said")
    ctx.close()


@pytest.mark.parametrize("control", [".audio-play-btn", ".audio-open-btn"])
def test_넘어가도_오디오_바의_키보드_초점을_지킨다(browser, control):
    """화면이 다음 장으로 따라가면 라우터가 오디오 바를 새로 그린다. 사용자가 하지 않은 일이라 키보드로 재생을 시작한 분의 초점이
    문서 맨 앞으로 빠지면 안 된다. 새 바의 같은 컨트롤로 초점을 옮긴다(WCAG 2.4.3)."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    page.focus(control)
    assert page.evaluate("(c) => document.activeElement.matches(c)", control), "precondition: focus on the bar control"
    old = page.evaluate_handle("() => document.activeElement")
    _end(page)
    _wait_path(page, "/gen/2")
    page.wait_for_timeout(300)
    assert page.evaluate("(c) => document.activeElement.matches(c) && document.activeElement.isConnected", control), \
        page.evaluate("() => document.activeElement.tagName + '.' + document.activeElement.className")
    assert page.evaluate("(old) => !old.isConnected", old), "the bar must have been rebuilt (the old control is gone)"
    ctx.close()


def _play(page):
    """플레이어가 소리를 내기 시작했다(`playing`). 가짜 오디오는 `src`를 쓰지 않으므로 직접 보낸다."""
    page.evaluate("() => window.__audio.dispatchEvent(new Event('playing'))")


def test_재생하면_다음_장을_한_번_미리_받는다(browser):
    """연속 재생이 켜져 있든 아니든 다음 장의 mp3와 본문을 그 장에서 한 번만 받는다. 그 다음 장은 받지 않는다(ADR-073 §2)."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    urls = []
    page.on("request", lambda r: urls.append(r.url))
    _play(page)
    _play(page)
    page.wait_for_timeout(1500)
    assert sum(u.endswith("/data/audio/gen-2.mp3") for u in urls) == 1, urls
    assert sum(u.endswith("/data/bible/gen-2.json") for u in urls) == 1, urls
    assert not any("gen-3." in u for u in urls), urls
    ctx.close()


def test_미리_받기가_실패해도_재생은_이어진다(browser):
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    blocked = []

    def block(route):
        blocked.append(route.request.url)
        route.abort()

    page.route("**/data/audio/gen-2.mp3", block)
    _play(page)
    page.wait_for_timeout(1500)
    assert len(blocked) == 1, "the prefetch must have requested (and been refused) gen-2.mp3"
    assert not errors, errors
    assert _is_visible(page, "#audio-bar")
    assert page.locator(".audio-unavailable").count() == 0
    ctx.close()


# 잠금 화면(ADR-073 §5). `navigator.mediaSession`을 가짜로 바꿔 핸들러와 마지막 `metadata`를 `window.__ms`에 모은다.
# `localStorage.clear()`와의 차례가 정해지지 않으므로 속성 정의로 넣는다.
_FAKE_MEDIA_SESSION = """
(() => {
  window.__ms = {};
  const fake = {
    metadata: null,
    playbackState: 'none',
    setActionHandler: (name, fn) => { window.__ms[name] = fn; },
    setPositionState: () => {},
  };
  window.__fakeMediaSession = fake;
  Object.defineProperty(navigator, 'mediaSession', { get: () => fake, configurable: true });
})();
"""


def _lock_title(page):
    return page.evaluate("() => window.__fakeMediaSession.metadata && window.__fakeMediaSession.metadata.title")


def test_잠금_화면에_장_이름을_보인다(browser):
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO + _FAKE_MEDIA_SESSION)
    assert _lock_title(page) == "창세기 1장"
    # 장 이름 아래 줄은 번역의 이름, 앨범 줄은 앱의 이름이다(ADR-100 §8)
    assert page.evaluate("() => window.__fakeMediaSession.metadata.artist") == "공동번역성서"
    assert page.evaluate("() => window.__fakeMediaSession.metadata.album") == "Via Media"
    ctx.close()


def test_잠금_화면의_다음_장_단추는_다음_장으로_옮기고_재생한다(browser):
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO + _FAKE_MEDIA_SESSION)
    page.evaluate("() => window.__ms.nexttrack()")
    _wait_path(page, "/gen/2")
    page.wait_for_function("() => window.__fakeMediaSession.metadata.title === '창세기 2장'")
    assert page.evaluate("() => !window.__audio.paused"), "the next chapter must play"
    ctx.close()


@pytest.mark.parametrize("path,button", [("gen/1", "previoustrack"), ("rev/22", "nexttrack")])
def test_잠금_화면의_앞뒤_장_단추는_갈_장이_없으면_재생을_그대로_둔다(browser, path, button):
    """창세기 1장의 앞 장과 요한의 묵시록 22장의 다음 장은 없다. 단추를 눌러도 듣던 장을 멈추지 않고 「일시정지」도 알리지
    않는다. 마지막 장이 끝나 멈추는 것은 장 끝의 일이다(`test_마지막_장이_끝나면_멈춘다`)."""
    ctx, page = _open_chapter(browser, path, init_script=_STUB_AUDIO + _FAKE_MEDIA_SESSION)
    page.evaluate(_NATURAL_PLAYER)
    page.locator(".audio-play-btn").click()
    page.wait_for_timeout(300)   # the bar's 「재생」 is said in the next frame
    page.evaluate(RECORD_ANNOUNCEMENTS)
    page.evaluate(f"() => window.__ms.{button}()")
    page.wait_for_timeout(1000)
    assert page.evaluate("() => window.__audio.paused") is False, "the chapter must go on playing"
    assert page.evaluate("() => window.__said") == []
    assert page.evaluate("() => location.pathname") == f"/{path}"
    ctx.close()


def test_목록에_없는_책이면_잠금_화면의_장_이름을_지운다(browser):
    """성서 목록이 모르는 책의 장을 넣으면 잠금 화면에 이름을 적지 못한다. 앞 장의 이름을 남기지 않고 지운다. 주소만 바꾸고
    오디오 바를 다시 그려(`applyAudioShow`) 그런 장을 플레이어에 넣는다."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO + _FAKE_MEDIA_SESSION)
    assert _lock_title(page) == "창세기 1장", "precondition"
    page.evaluate("() => { history.replaceState(null, '', '/xyz/1'); applyAudioShow(true); }")
    assert page.evaluate("() => window.__fakeMediaSession.metadata") is None
    ctx.close()



# ── 장이 저절로 끝나기 전에 넘긴다 (ADR-073 §6) ──

_PLAYHEAD = """() => {
  window.__t = 0;
  Object.defineProperty(window.__audio, 'currentTime', { get: () => window.__t, set: (v) => { window.__t = v; }, configurable: true });
}"""


def _play_to(page, t: float):
    """재생 위치가 t초가 되어 `timeupdate`가 왔다."""
    page.evaluate("(t) => { window.__t = t; window.__audio.dispatchEvent(new Event('timeupdate')); }", t)


def _wrap(page):
    """반복 재생이 끝에서 처음으로 돌아갔다. 브라우저는 처음으로 옮기며 `seeking`을 보낸다."""
    page.evaluate("() => { window.__t = 0.05; window.__audio.dispatchEvent(new Event('seeking')); }")


def _playing_with_loop(page):
    """재생을 누르면 재생 모듈이 오디오 목록을 읽고, 다음 장이 있으면 반복 재생을 켠다."""
    page.evaluate(_NATURAL_PLAYER)
    page.evaluate(_PLAYHEAD)
    page.locator(".audio-play-btn").click()
    page.wait_for_function("() => window.__audio.loop === true")


def test_다음_장이_있으면_반복_재생으로_두고_처음으로_돌아오는_순간_넘어간다(browser):
    """아이폰의 홈 화면 앱은 소리가 저절로 끝나면(`ended`) 오디오 세션을 닫고, 잠긴 화면에서는 다음 장이 소리를 내지 못한다. 그래서
    장이 끝나지 않게 반복 재생으로 두고, 처음으로 돌아가는 순간 같은 사건 안에서 다음 장을 넣는다(dev의 재생 기록 2026-12-09)."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    _playing_with_loop(page)
    _play_to(page, 99.9)
    _wrap(page)
    assert page.evaluate("() => window.__st.paused") is False, "the next chapter must be playing in the same event"
    _wait_path(page, "/gen/2")
    assert page.evaluate("() => window.__audioCount") == 1, "the next chapter must play in the same player"
    assert _count(page, "gen", 1) == 1, "the chapter played to its end must be counted"
    assert page.evaluate("() => localStorage.getItem('bible-audio-pos')") is None, "a chapter heard to the end keeps no place"
    ctx.close()


def test_재생_위치를_늦게_알려도_처음으로_돌아온_것을_안다(browser):
    """잠긴 화면에서는 `timeupdate`가 드물게 올 수 있다. 마지막으로 본 위치(97초)에 그 뒤 흐른 시간을 더해 끝에 이르렀는지 본다."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    _playing_with_loop(page)
    _play_to(page, 97)
    page.wait_for_timeout(2000)
    _wrap(page)
    _wait_path(page, "/gen/2")
    ctx.close()


def test_넘어간_장은_길이를_알게_되면_반복을_켠다(browser):
    """넘어간 장은 녹음 길이를 알기 전에 재생을 시작한다. 길이를 읽으면(`loadedmetadata`) 바로 반복을 켠다. 잠긴 화면에서는
    `timeupdate`가 드물어 끝나기 10초 전에 한 번도 오지 않을 수 있다."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    _playing_with_loop(page)
    _play_to(page, 99.9)
    # The wrap puts the next chapter in and plays it; its length is unknown when the play handler decides (a microtask later).
    page.evaluate("() => { window.__t = 0.05; window.__audio.dispatchEvent(new Event('seeking')); window.__dur = NaN; }")
    _wait_path(page, "/gen/2")
    page.wait_for_timeout(300)
    assert page.evaluate("() => window.__audio.loop") is False, "the length is not known yet"
    page.evaluate("() => { window.__dur = 100; window.__audio.dispatchEvent(new Event('loadedmetadata')); }")
    assert page.evaluate("() => window.__audio.loop") is True
    ctx.close()


def test_데이터를_기다린_시간은_재생한_시간으로_치지_않는다(browser):
    """재생 중 데이터를 기다리는 동안(`waiting`) 흐른 시간을 더하면, 장의 처음에서 오래 기다린 뒤 끝에 이른 것으로 보아 장을
    건너뛴다."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    _playing_with_loop(page)
    _play_to(page, 0.2)
    page.evaluate("() => window.__audio.dispatchEvent(new Event('waiting'))")
    page.evaluate("() => { const real = performance.now.bind(performance);"
                  " performance.now = () => real() + 120000; }")
    page.evaluate("() => { window.__t = 0.3; window.__audio.dispatchEvent(new Event('seeking')); }")
    page.wait_for_timeout(500)
    assert page.evaluate("() => location.pathname") == "/gen/1"
    ctx.close()


def test_연속_재생을_끄면_반복하지_않고_끝에서_멈춘다(browser):
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    _playing_with_loop(page)
    _continuous_off(page)
    _play_to(page, 95)   # within the last 10 s the engine decides again
    assert page.evaluate("() => window.__audio.loop") is False
    ctx.close()


def test_마지막_장은_반복하지_않는다(browser):
    """요한의 묵시록 21장에서는 반복을 켜고(목록을 읽었다), 22장으로 옮기면 다음 장이 없어 끈 채 둔다."""
    ctx, page = _open_chapter(browser, "rev/21", init_script=_STUB_AUDIO)
    _playing_with_loop(page)
    page.evaluate("() => navigate('/rev/22')")
    _wait_path(page, "/rev/22")
    page.locator(".audio-play-btn").click()
    _play_to(page, 95)
    page.wait_for_timeout(300)
    assert page.evaluate("() => window.__audio.loop") is False
    ctx.close()


def test_끝_가까이에서_처음으로_옮기면_넘어가지_않는다(browser):
    """사용자가 시트의 재생 위치 막대를 끝 가까이에서 처음으로 끌어도 반복 재생이 돌아온 것으로 보지 않는다."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    _playing_with_loop(page)
    _play_to(page, 99.5)
    open_player_sheet(page)
    page.evaluate("""() => { const p = document.querySelector('.audio-sheet-progress'); p.value = '0';
      p.dispatchEvent(new Event('input')); window.__audio.dispatchEvent(new Event('seeking')); }""")
    page.wait_for_timeout(1000)
    assert page.evaluate("() => location.pathname") == "/gen/1"
    assert page.evaluate("() => window.__audioCount") == 1
    ctx.close()

# ── 재생 기록 (설정 「디버그 모드」를 켠 동안. dev 호스트는 처음부터 켬. known-issues §119, ADR-077 §3) ──

_SEED_LOG = "localStorage.setItem('bible-audio-log', JSON.stringify(['00:00:00.000 앞 페이지의 줄']));"


def _log_lines(page):
    return page.evaluate("() => window.audioLog.report()").split("기록(오래된 것부터):\n", 1)[1].splitlines()


def test_재생_기록은_앞_페이지의_줄에_이어_넘어가기를_적는다(browser):
    """dev 호스트(localhost 포함)의 재생 모듈은 한 일과 플레이어의 사건을 기기 저장소에 적는다. 앱을 다시 불러온 페이지는 앞
    페이지가 남긴 줄 뒤에 잇는다. 아이폰에서 잠긴 동안 앱이 다시 불러와졌는지 보려는 것이다."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_SEED_LOG + _STUB_AUDIO)
    _end(page)
    _wait_path(page, "/gen/2")
    lines = _log_lines(page)
    assert lines[0] == "00:00:00.000 앞 페이지의 줄"
    assert "앱 시작 navigate /gen/1" in lines[1], lines[1]

    def at(text):
        return next(i for i, line in enumerate(lines) if text in line)

    order = [at("장 화면 gen-1 /gen/1"), at("장 넣기 gen-1"), at("플레이어 ended"), at("장 끝 연속 재생"),
             at("넘어가기(장 끝) 다음 장"), at("장 넣기 gen-2"), at("화면 옮김 /gen/2"), at("장 화면 gen-2 /gen/2")]
    assert order == sorted(order), lines
    # Each line ends with the player and the page as they were then.
    assert re.search(r"플레이어 ended \| gen-1 [\d.]+/100\.0 \S+ r\d n\d \| 보임$", lines[at("플레이어 ended")]), lines
    assert page.evaluate("() => JSON.parse(localStorage.getItem('bible-audio-log')).length") == len(lines)
    ctx.close()


def test_재생_기록은_앱이_시키지_않은_재생_위치_이동을_가린다(browser):
    """잠금 화면의 10초 앞뒤 단추는 플레이어를 직접 옮긴다. 재생 모듈이 옮긴 것(시트의 재생 위치 막대)과 가려 적는다."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    page.evaluate("() => window.__audio.dispatchEvent(new Event('seeking'))")
    open_player_sheet(page)
    page.evaluate("""() => { const p = document.querySelector('.audio-sheet-progress'); p.value = '30';
      p.dispatchEvent(new Event('input')); window.__audio.dispatchEvent(new Event('seeking')); }""")
    seeks = [line for line in _log_lines(page) if "플레이어 seeking" in line or "사용자 이동" in line]
    assert "앱이 시키지 않은 이동" in seeks[0], seeks
    assert "사용자 이동 30" in seeks[1], seeks
    assert "앱이 시키지 않은 이동" not in seeks[2], seeks
    ctx.close()


def test_재생_기록은_살아_있는_앞_페이지가_새_페이지의_줄을_덮어쓰지_않는다(browser):
    """앞 페이지가 살아 있는 채 새 페이지가 열리면 두 페이지가 같은 기록에 적는다. 앞 페이지가 처음 읽은 줄만 들고 저장하면 새
    페이지의 줄이 사라진다. 이 기록이 가리려는 경우(잠긴 동안 앱이 다시 불러와졌는데 앞 페이지의 소리가 남음)다."""
    ctx = browser.new_context(service_workers="block")
    # Cleared once for the context, not on each page: the second page must find the first page's lines.
    ctx.add_init_script("if (!localStorage.getItem('e2e-cleared')) { localStorage.clear(); localStorage.setItem('e2e-cleared', '1'); }")
    ctx.add_init_script(_STUB_AUDIO)
    ctx.route("**/data/audio/**", lambda route: route.fulfill(status=404))
    old, new = ctx.new_page(), ctx.new_page()
    for page in (old, new):
        page.goto(f"{BASE}/gen/1")
        page.wait_for_selector("article.chapter-text .verse")
    old.evaluate("() => window.audioLog.note('앞 페이지가 나중에 적은 줄')")
    lines = _log_lines(old)
    starts = [line for line in lines if "앱 시작" in line]
    assert len(starts) == 2 and starts[0].split()[1] != starts[1].split()[1], lines   # two pages, two marks
    assert "앞 페이지가 나중에 적은 줄" in lines[-1]
    ctx.close()


@pytest.mark.parametrize("shortcuts", [True, False])
def test_스페이스_키의_재생은_키보드_단축키_설정을_따른다(browser, shortcuts):
    """스페이스 키로 재생하는 것은 글자 키 하나로 된 단축키다. 설정 「키보드 단축키」를 끄면 동작하지 않는다(ADR-091 §8, WCAG 2.1.4)."""
    off = "" if shortcuts else "\nlocalStorage.setItem('bible-key-shortcuts', '0');"
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO + off)
    page.evaluate(_NATURAL_PLAYER)
    page.evaluate("() => document.activeElement?.blur()")
    page.keyboard.press("Space")
    page.wait_for_timeout(300)
    assert page.evaluate("() => window.__audio.paused") is (not shortcuts)
    ctx.close()


def test_스페이스_키의_재생은_ctrl과_함께_누르면_동작하지_않는다(browser):
    """Ctrl+Space는 입력기를 바꾸는 키다. 글자 키 단축키는 수식 키 없이 눌렀을 때만 동작한다(ADR-091 §8)."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    page.evaluate(_NATURAL_PLAYER)
    page.evaluate("() => document.activeElement?.blur()")
    page.keyboard.press("Control+Space")
    page.wait_for_timeout(300)
    assert page.evaluate("() => window.__audio.paused") is True
    ctx.close()


def test_스페이스_키는_초점을_받은_칩에서는_재생을_바꾸지_않는다(browser):
    """주석 칩(span role=button)처럼 스페이스 키를 스스로 받는 곳에 초점이 있으면 그 키는 칩의 것이다. 재생을 함께 바꾸지 않는다."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    page.evaluate(_NATURAL_PLAYER)
    page.evaluate("""() => { const s = document.createElement('span'); s.setAttribute('role', 'button'); s.tabIndex = 0;
        s.id = 'probe-chip'; s.textContent = 'x'; document.querySelector('article.chapter-text').appendChild(s); s.focus(); }""")
    page.keyboard.press("Space")
    page.wait_for_timeout(300)
    assert page.evaluate("() => window.__audio.paused") is True
    ctx.close()


def test_스페이스_키는_링크에_초점이_있어도_재생을_바꾼다(browser):
    """링크는 스페이스 키를 스스로 받지 않는다. 다음 장 링크에 초점이 남아 있어도 스페이스 키는 재생을 바꾼다."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    page.evaluate(_NATURAL_PLAYER)
    page.evaluate("""() => { const a = document.createElement('a'); a.href = '/gen/2'; a.id = 'probe-link'; a.textContent = 'x';
        document.querySelector('article.chapter-text').appendChild(a); a.focus(); }""")
    page.keyboard.press("Space")
    page.wait_for_timeout(300)
    assert page.evaluate("() => window.__audio.paused") is False
    ctx.close()
