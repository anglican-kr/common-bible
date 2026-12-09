"""E2E: 오디오 연속 재생(ADR-073 §1-§3, 설계 continuous-audio §3, §5).

한 장이 끝나면(`ended`) 재생 모듈이 앞 장을 읽은 장으로 센 뒤 다음 장을 같은 플레이어에 넣어 재생하고, 화면도 그 장으로 옮긴다.

  - 화면이 따라가도 뒤로 가기 기록은 쌓이지 않는다(주소를 바꿔 쓴다)
  - 옮기기 전에 앞 장을 읽은 장으로 센다(ADR-069 §1)
  - 설정 「연속 재생」을 끄면 장이 끝나도 머문다
  - 녹음이 없는 장(느헤미야 6장)은 건너뛰고, 마지막 장(요한의 묵시록 22장)이 끝나면 멈춘다
  - 하던 일(고른 절)이 있으면 화면 옮기기를 미루고, 그 일이 끝나면 옮긴다. 미룬 사이 다른 화면으로 가면 옮기지 않는다
  - 재생 속도는 장이 넘어가도 그대로다
  - 다음 장의 본문을 받지 못하면 화면은 앞 장에 둔다
  - 넘어간 장을 다시 그려도 플레이어를 멈추지 않는다
  - 넘어간 장의 mp3를 받지 못하면 안내를 보이고, 화면을 옮기지 않는다

오디오 파일 없이 시험하려고 `test_audio.py`의 가짜 오디오(`_STUB_AUDIO`)를 쓴다. `ended`는 직접 보낸다.
"""

from playwright.sync_api import expect

from .test_audio import _STUB_AUDIO, _count, _is_visible, _open_chapter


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
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    page.evaluate("() => localStorage.setItem('bible-audio-continuous', '0')")
    _end(page)
    page.wait_for_timeout(1000)
    assert page.evaluate("() => location.pathname") == "/gen/1"
    ctx.close()


def test_녹음이_없는_장은_건너뛴다(browser):
    """느헤미야 6장은 오디오 목록에 없다."""
    ctx, page = _open_chapter(browser, "neh/5", init_script=_STUB_AUDIO)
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


def _unselect(page):
    page.evaluate("() => document.querySelectorAll('.verse-selected').forEach((v) => v.classList.remove('verse-selected'))")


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


def test_넘어가도_재생_속도를_지킨다(browser):
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    page.locator(".audio-speed-btn").click()
    expect(page.locator(".audio-speed-btn")).to_have_text("1.25×")
    _end(page)
    _wait_path(page, "/gen/2")
    expect(page.locator(".audio-speed-btn")).to_have_text("1.25×")
    assert page.evaluate("() => window.__audio.defaultPlaybackRate") == 1.25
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


def test_넘어간_장의_mp3를_받지_못하면_안내를_보이고_화면을_옮기지_않는다(browser):
    """다음 장을 넣자마자 mp3를 받지 못하면(오류 code 4) 재생은 멈추고 안내가 보인다. 기다리던 화면 옮기기는 버려져, 안내가 보인
    뒤 화면이 늦게 옮겨 가지 않는다."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO)
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.evaluate("""() => {
      const a = window.__audio;
      a.play = function () {
        Object.defineProperty(a, 'error', { get: () => ({ code: 4 }), configurable: true });
        queueMicrotask(() => a.dispatchEvent(new Event('error')));
        return Promise.reject(new DOMException('The element has no supported sources.', 'NotSupportedError'));
      };
      a.dispatchEvent(new Event('ended'));
    }""")
    page.wait_for_selector(".audio-unavailable")
    shown_at = page.evaluate("() => location.pathname")
    page.wait_for_timeout(3000)
    assert page.evaluate("() => location.pathname") == shown_at, "no late move after the notice"
    assert shown_at == "/gen/1", "the screen stays where it was: nothing plays to follow"
    assert page.evaluate("() => window.getCurrentAudio()") is None, "the failed chapter must leave the player empty"
    expect(page.locator(".audio-unavailable")).to_have_count(1)
    assert not errors, errors
    ctx.close()
