"""E2E: 타이머(ADR-073 §4, §6, 설계 continuous-audio §3-§5).

The player sheet's timer cell sets a timer of 30 minutes to 2 hours. When the time comes while playing, the player goes
on to the end of the chapter heard then and stops there; until then the cell and the bar show the time left to that
end. While paused the timer only turns off. The sound itself is never lowered.

The clock is Playwright's fake clock (installed before the page loads). The player is test_audio.py's `_STUB_AUDIO`
(no mp3 fetched); a test makes it playing by overriding `paused` and sending `play`, as stage 1's tests do, or with
test_audio_continuous.py's natural player and playhead, which play the repeat (`loop`) to its wrap.

  - choosing 30분 shows 「30:00」 in the cell and 「30분」 in the bar's button name, and both count down; the picker says how it stops
  - playing when the time comes: no stop; the cell and the bar show the time left to the chapter's end, following the
    playhead and the speed; the play log notes it
  - with a next chapter to follow (the repeat on), the wrap puts the next chapter in paused, counts the chapter heard,
    turns the timer off and announces the stop instead of 「일시정지」; the screen follows, or waits as usual
  - with 연속 재생 off, or at the last chapter, the chapter's end (`ended`) stops there with the same announcement
  - the chapter's end after the time came, while the audio list is still read: a check in between does not turn the
    timer off, and the next chapter is put in paused; while the user has started a route elsewhere, the timer stops there
  - paused by the user after the time came, or another chapter opened: the timer turns off without a word of its own
  - after the time came, the sheet's next-chapter button keeps the timer: it stops at the end of that chapter
  - paused when the time comes: no pause, the timer only turns off; also a chapter that ended earlier with 연속 재생 off,
    and when the play press or the lock screen's next-chapter button comes before the overdue check (a suspended page),
    and when the screen is shown again
  - the timer's setTimeout held back while playing: a `timeupdate` finds the time up
  - the continuous advance before the time keeps the timer on
  - leaving the chapter screen, or turning 오디오북 off, turns the timer off; the last chapter's end turns it off too
  - dev hosts offer 1분
  - Escape folds the open picker back to the cell; a second Escape closes the sheet
  - the open picker follows the timer's end (끄기 pressed) and comes fully into view on a short screen with large text
"""

import re

import pytest
from playwright.sync_api import expect

from .conftest import CLEAR_APP_STORAGE, IPHONE_UA, RECORD_ANNOUNCEMENTS
from .test_audio import BASE, _KEEP_AUDIO_BAR, _STUB_AUDIO, _continuous_off, _count, _open_chapter, open_player_sheet
from .test_audio_continuous import (_FAKE_MEDIA_SESSION, _NATURAL_END, _NATURAL_PLAYER, _PLAYHEAD, _play_to,
                                    _playing_with_loop, _select_first_verse, _slow_fetch, _wait_path, _wrap)

# The stub player as a real one: `paused` follows play and pause, pause() sends `pause`, and the playhead is at 40 s so
# that a pause saves the place (bible-audio-pos).
_PLAYABLE = """() => {
  const a = window.__audio;
  let paused = true;
  Object.defineProperty(a, 'paused', { get: () => paused, configurable: true });
  Object.defineProperty(a, 'currentTime', { value: 40, writable: true, configurable: true });
  window.__pauses = 0;
  a.pause = function () {
    window.__pauses++;
    if (paused) return;
    paused = true;
    Promise.resolve().then(() => a.dispatchEvent(new Event('pause')));   // after the caller, as a browser's event comes
  };
  window.__play = () => { paused = false; a.dispatchEvent(new Event('play')); };
  a.play = function () { window.__play(); return Promise.resolve(); };   // the bar's play button and toggleAudio()
}"""

MIN = 60_000
CELL = "#audio-sheet .audio-sheet-timer"
VALUE = "#audio-sheet .audio-sheet-timer-value"
# The bar shows no timer since ADR-100 §1: its open button's name says the minutes left (openLabel).
OPEN = "#audio-bar .audio-open-btn"
NO_TIMER = re.compile(r"^(?!.*타이머)")


def _bar_minutes(n: int):
    return re.compile(rf", 타이머 {n}분 남음$")
STOPPED = "타이머가 끝나 재생을 멈췄습니다."


def _open(browser, *, playing: bool, path: str = "gen/1", init_script: str = ""):
    ctx, page = _open_chapter(browser, path, init_script=_STUB_AUDIO + init_script, clock=True)
    page.evaluate(_PLAYABLE)
    if playing:
        page.evaluate("() => window.__play()")
    open_player_sheet(page)
    return ctx, page


def _open_looping(browser, path: str = "gen/1", init_script: str = ""):
    """재생을 눌러 반복 재생이 켜진 장(test_audio_continuous.py의 자연스러운 플레이어와 재생 위치)을 열고 시트를 연다."""
    ctx, page = _open_chapter(browser, path, init_script=_STUB_AUDIO + init_script, clock=True)
    _playing_with_loop(page)
    open_player_sheet(page)
    return ctx, page


def _open_chapter_natural(browser, path: str):
    """자연스러운 플레이어로 장을 열고 재생을 누른 뒤 시트를 연다. 반복 재생이 켜지지 않는 장(연속 재생을 끈 장, 마지막 장)에 쓴다."""
    ctx, page = _open_chapter(browser, path, init_script=_STUB_AUDIO, clock=True)
    page.evaluate(_NATURAL_PLAYER)
    page.evaluate(_PLAYHEAD)
    page.locator(".audio-play-btn").click()
    open_player_sheet(page)
    return ctx, page


def _choose(page, minutes: int):
    page.locator(CELL).click()
    page.locator(f"#audio-sheet .audio-timer-choice[data-minutes='{minutes}']").click()


def _time_up(page, minutes: int = 30):
    """끝 시각의 타이머를 실행한다."""
    page.clock.fast_forward(minutes * MIN)
    page.clock.run_for(100)


def _log(page) -> str:
    return page.evaluate("() => window.audioLog.report()")


def test_타이머를_고르면_바와_시트에_남은_시간을_보인다(browser):
    ctx, page = _open(browser, playing=False)
    expect(page.locator(VALUE)).to_have_text("끄기")
    expect(page.locator(CELL)).to_have_attribute("aria-label", "타이머, 꺼짐")
    expect(page.locator(OPEN)).to_have_attribute("aria-label", NO_TIMER)
    page.locator(CELL).click()
    expect(page.locator(".audio-timer-picker-desc")).to_have_text("시간이 되면 듣던 장을 끝까지 듣고 멈춥니다.")
    page.locator("#audio-sheet .audio-timer-choice[data-minutes='30']").click()
    expect(page.locator(".audio-timer-picker")).to_be_hidden()
    assert page.evaluate("() => document.activeElement.matches('.audio-sheet-timer')"), "focus goes back to the cell"
    expect(page.locator(VALUE)).to_have_text("30:00")
    expect(page.locator(CELL)).to_have_attribute("aria-label", "타이머, 30분 남음")
    expect(page.locator(CELL)).to_have_class("audio-sheet-timer is-on")
    expect(page.locator(OPEN)).to_have_attribute("aria-label", _bar_minutes(30))
    expect(page.locator("#a11y-announce")).to_have_text("타이머를 30분으로 맞췄습니다.")
    expect(page.locator("#audio-bar .audio-open-btn")).to_have_attribute(
        "aria-label", "플레이어 열기, 창세기 1장, 40초 지남, 타이머 30분 남음")
    page.clock.run_for(61_000)
    expect(page.locator(VALUE)).to_have_text("28:59")
    expect(page.locator(OPEN)).to_have_attribute("aria-label", _bar_minutes(28))
    # The choice now pressed is the one chosen.
    page.locator(CELL).click()
    expect(page.locator(".audio-timer-choice[aria-pressed='true']")).to_have_attribute("data-minutes", "30")
    page.locator(".audio-timer-choice[data-minutes='0']").click()
    expect(page.locator(VALUE)).to_have_text("끄기")
    expect(page.locator(OPEN)).to_have_attribute("aria-label", NO_TIMER)
    expect(page.locator("#a11y-announce")).to_have_text("타이머를 껐습니다.")
    ctx.close()


def test_재생_중에_시간이_되면_멈추지_않고_장_끝까지_남은_시간을_보인다(browser):
    """시간이 되었을 때 재생 중이면 듣던 장을 끝까지 듣고 멈춘다. 그때까지 칸은 장 끝까지 남은 시간을 시계로, 바는 분으로 보이고,
    재생 위치와 속도를 따라 바뀐다(ADR-073 §4, 사용자 결정 2026-12-10)."""
    ctx, page = _open(browser, playing=True)
    page.evaluate("() => { window.__dur = 300; window.__audio.currentTime = 67; }")
    _choose(page, 30)
    page.evaluate("() => document.activeElement.blur()")   # a focused cell keeps its name
    page.evaluate("() => window.audioLog.clear()")
    _time_up(page)
    assert not page.evaluate("() => window.__audio.paused"), "the player goes on to the chapter's end"
    assert page.evaluate("() => window.__pauses") == 0
    expect(page.locator(VALUE)).to_have_text("3:53")
    expect(page.locator(CELL)).to_have_attribute("aria-label", "타이머, 3분 남음")
    expect(page.locator(CELL)).to_have_class("audio-sheet-timer is-on")
    expect(page.locator(OPEN)).to_have_attribute("aria-label", _bar_minutes(3))
    assert "타이머 시간 지남 장 끝에서 멈춤" in _log(page)
    # The playhead moves on, then the speed goes up to 1.25: (300 - 167) / 1.25 = 106.4 s.
    page.evaluate("() => { window.__audio.currentTime = 167; }")
    page.clock.run_for(1000)
    expect(page.locator(VALUE)).to_have_text("2:13")
    expect(page.locator(OPEN)).to_have_attribute("aria-label", _bar_minutes(2))
    page.locator("#audio-sheet .audio-sheet-speed").click()
    page.clock.run_for(1000)
    expect(page.locator(VALUE)).to_have_text("1:47")
    expect(page.locator(OPEN)).to_have_attribute("aria-label", _bar_minutes(1))
    ctx.close()


def test_다음_장이_있으면_처음으로_돌아오는_순간_다음_장을_넣고_일시정지로_멈춘다(browser):
    """반복 재생으로 다음 장에 넘기는 중이면, 장이 처음으로 돌아가는 순간 앞 장을 읽은 장으로 세고 다음 장을 넣되 재생하지 않는다.
    장이 저절로 끝나면(`ended`) 아이폰이 오디오 세션을 닫으므로 일시정지로 멈춘다(ADR-073 §4). 화면은 보통의 넘어가기처럼 따라가고,
    다음 재생은 그 장의 처음부터다. 「일시정지」 대신 타이머로 멈췄다고 알린다. 화면이 따라가며 라우터가 알린 장 제목에 덮이지 않게
    제목 뒤에 이어 알린다."""
    ctx, page = _open_looping(browser, init_script=_FAKE_MEDIA_SESSION)
    _choose(page, 30)
    _time_up(page)
    assert page.evaluate("() => window.__st.paused") is False, "the time up does not stop the chapter"
    page.evaluate(RECORD_ANNOUNCEMENTS)
    page.evaluate("() => window.audioLog.clear()")
    _play_to(page, 99.9)
    assert page.evaluate("() => window.__audio.loop") is True, "the repeat stays on to the wrap"
    _wrap(page)
    assert page.evaluate("() => window.__st.paused") is True, "the next chapter is put in paused"
    _wait_path(page, "/gen/2")
    assert page.evaluate("() => window.__fakeMediaSession.metadata.title") == "창세기 2장"
    assert _count(page, "gen", 1) == 1, "the chapter heard to the end is counted"
    assert page.evaluate("() => localStorage.getItem('bible-audio-pos')") is None, "the next chapter starts from its start"
    expect(page.locator(VALUE)).to_have_text("끄기")
    expect(page.locator(OPEN)).to_have_attribute("aria-label", NO_TIMER)
    expect(page.locator("#audio-bar .audio-play-btn")).to_have_attribute("aria-label", "재생")
    expect(page.locator("#a11y-announce")).to_have_text(f"창세기 2장. {STOPPED}")
    said = page.evaluate("() => window.__said")
    assert said[-1] == f"창세기 2장. {STOPPED}" and "일시정지" not in said, said
    assert "타이머로 멈춤 다음 장을 넣고 멈춤" in _log(page)
    # The next play is the next chapter's, from its start; the bar announces it as usual. The open sheet covers the
    # phone's bar, so the press is sent to the bar's button.
    page.locator("#audio-bar .audio-play-btn").dispatch_event("click")
    assert page.evaluate("() => window.__st.paused") is False
    page.wait_for_function("() => window.__said.includes('재생')")
    ctx.close()


def test_타이머로_멈춘_다음_장은_화면_옮기기를_미뤄도_바가_재생_단추를_보인다(browser):
    """하던 일(고른 절)이 있으면 화면은 미루기 규칙대로 앞 장에 남는다(ADR-073 §3). 브라우저는 일시정지 바로 뒤에 새 mp3를 넣으면 그
    일시정지의 `pause` 이벤트를 버리므로, 바는 새 장을 넣을 때(`loadstart`) 재생 단추를 보인다. 가짜 플레이어도 `pause`를 보내지
    않게 하고 `loadstart`를 보낸다. 화면이 옮겨 가지 않아 장 제목을 알리지 않으므로 타이머의 멈춤은 곧바로 알린다."""
    ctx, page = _open_looping(browser)
    _choose(page, 30)
    _time_up(page)
    page.evaluate("() => { window.__audio.pause = function () { window.__st.paused = true; }; }")
    page.evaluate(RECORD_ANNOUNCEMENTS)
    _select_first_verse(page)
    _play_to(page, 99.9)
    _wrap(page)
    page.evaluate("() => window.__audio.dispatchEvent(new Event('loadstart'))")
    expect(page.locator("#audio-bar .audio-play-btn")).to_have_attribute("aria-label", "재생")
    expect(page.locator("#audio-bar .audio-play-btn span")).to_have_class("audio-icon-play")
    expect(page.locator(OPEN)).to_have_attribute("aria-label", re.compile("^플레이어 열기, 창세기 2장, "))
    page.wait_for_function("() => window.audioLog.report().includes('화면 옮기기 미룸')", timeout=3000)
    expect(page.locator("#a11y-announce")).to_have_text(STOPPED)
    page.wait_for_timeout(1000)
    assert page.evaluate("() => location.pathname") == "/gen/1", "the move waits while a verse is selected"
    ctx.close()


@pytest.mark.parametrize("path,continuous", [("gen/1", False), ("rev/22", True)])
def test_연속_재생이_꺼져_있거나_마지막_장이면_장_끝에서_타이머로_멈춘다(browser, path, continuous):
    """다음 장으로 넘기지 않는 장은 반복하지 않고 저절로 끝난다(`ended`). 시간이 지났으면 그 멈춤을 타이머로 멈춘 것으로 알리고
    타이머를 끈다."""
    ctx, page = _open_chapter_natural(browser, path)
    if not continuous:
        _continuous_off(page)
    _choose(page, 30)
    _time_up(page)
    page.evaluate(RECORD_ANNOUNCEMENTS)
    page.evaluate(_NATURAL_END)
    expect(page.locator(VALUE)).to_have_text("끄기")
    expect(page.locator(OPEN)).to_have_attribute("aria-label", NO_TIMER)
    page.clock.run_for(500)
    said = page.evaluate("() => window.__said")
    assert STOPPED in said and "일시정지" not in said, said
    assert page.evaluate("() => location.pathname") == f"/{path}"
    ctx.close()


def test_시간이_지난_뒤_장이_끝나_목록을_기다리는_사이의_확인은_타이머를_끄지_않는다(browser):
    """장이 저절로 끝났을 때(`ended`) 오디오 목록을 아직 읽지 못했으면 넘어가기는 목록을 기다린다. 그사이 확인(화면 보임)이 와도
    끝난 플레이어를 일시정지로 보지 않는다. 그러면 타이머가 꺼져 다음 장이 알림 없이 멈춘 채 들어간다. 목록이 오면 다음 장을 넣고
    타이머로 멈췄다고 알린다. 목록의 응답은 가짜 시계로 40분 늦춘다."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO, clock=True)
    page.evaluate(_NATURAL_PLAYER)
    page.evaluate(_PLAYHEAD)
    _slow_fetch(page, {"/audio-manifest-v2.json": 40 * MIN})
    page.locator(".audio-play-btn").click()
    open_player_sheet(page)
    _choose(page, 30)
    _time_up(page)
    page.evaluate(RECORD_ANNOUNCEMENTS)
    page.evaluate(_NATURAL_END)
    page.evaluate("() => document.dispatchEvent(new Event('visibilitychange'))")
    page.clock.run_for(500)
    expect(page.locator(VALUE)).not_to_have_text("끄기")
    page.clock.fast_forward(11 * MIN)
    _wait_path(page, "/gen/2")
    assert page.evaluate("() => window.__st.paused") is True, "the next chapter is put in paused"
    expect(page.locator(VALUE)).to_have_text("끄기")
    expect(page.locator("#a11y-announce")).to_have_text(f"창세기 2장. {STOPPED}")
    said = page.evaluate("() => window.__said")
    assert "일시정지" not in said, said
    ctx.close()


def test_시간이_지난_뒤_장이_끝날_때_사용자가_다른_화면으로_가기_시작했으면_타이머로_멈춘다(browser):
    """장이 저절로 끝났는데(`ended`) 사용자가 다른 화면으로 가기 시작해 넘어가기를 버리면, 그 멈춤도 타이머로 멈춘 것이다. 타이머를
    끄고 「일시정지」 대신 타이머로 멈췄다고 알린다. 사용자가 시작한 화면 이동은 라우터의 경로 번호(`window.routeSeq`)를 올려
    흉내 낸다."""
    ctx, page = _open_chapter_natural(browser, "gen/1")
    _choose(page, 30)
    _time_up(page)
    page.evaluate(RECORD_ANNOUNCEMENTS)
    page.evaluate("() => window.audioLog.clear()")
    page.evaluate("() => { const f = window.routeSeq; window.routeSeq = () => f() + 1; }")
    page.evaluate(_NATURAL_END)
    expect(page.locator(VALUE)).to_have_text("끄기")
    expect(page.locator(OPEN)).to_have_attribute("aria-label", NO_TIMER)
    page.clock.run_for(500)
    said = page.evaluate("() => window.__said")
    assert STOPPED in said and "일시정지" not in said, said
    assert "타이머로 멈춤 넘기지 못하고 멈춤" in _log(page)
    ctx.close()


def test_시간이_지난_뒤_일시정지하면_타이머를_끄고_알리지_않는다(browser):
    """시간이 지난 뒤 장이 끝나기 전에 사용자가 일시정지하면 타이머를 끈다. 그 사람은 깨어 있다(ADR-073 §4). 바는 누른 일시정지만
    알리고 타이머의 일은 알리지 않는다."""
    ctx, page = _open(browser, playing=True)
    _choose(page, 30)
    _time_up(page)
    expect(page.locator(VALUE)).not_to_have_text("끄기")
    page.evaluate(RECORD_ANNOUNCEMENTS)
    page.evaluate("() => window.toggleAudio()")
    expect(page.locator(VALUE)).to_have_text("끄기")
    expect(page.locator(OPEN)).to_have_attribute("aria-label", NO_TIMER)
    page.clock.run_for(500)
    assert page.evaluate("() => window.__said") == ["일시정지"]
    assert "타이머 끔 시간이 지난 뒤 일시정지" in _log(page)
    ctx.close()


def test_시간이_지난_뒤_다음_장으로_옮겨도_타이머는_그대로다(browser):
    """시간이 지난 뒤 시트의 다음 장 단추로 옮기면 그 장을 재생하고, 그 장의 끝에서 멈춘다. 타이머는 켜진 채다."""
    ctx, page = _open(browser, playing=True)
    _choose(page, 30)
    _time_up(page)
    page.locator("#audio-sheet .audio-sheet-next").click()
    _wait_path(page, "/gen/2")
    page.clock.run_for(1000)
    assert not page.evaluate("() => window.__audio.paused"), "the next chapter plays"
    expect(page.locator(VALUE)).not_to_have_text("끄기")
    # The end of the chapter moved to is the timer's stop: the chapter after it is put in paused.
    page.evaluate(RECORD_ANNOUNCEMENTS)
    page.evaluate("() => window.__audio.dispatchEvent(new Event('ended'))")
    _wait_path(page, "/gen/3")
    assert page.evaluate("() => window.__audio.paused"), "the player stops at the end of the chapter moved to"
    expect(page.locator(OPEN)).to_have_attribute("aria-label", NO_TIMER)
    expect(page.locator("#a11y-announce")).to_have_text(f"창세기 3장. {STOPPED}")
    said = page.evaluate("() => window.__said")
    assert "일시정지" not in said, said
    ctx.close()


def test_시간이_지난_뒤_다른_장을_열면_타이머를_끈다(browser):
    """시간이 지난 뒤 장 링크로 다른 장을 열면 듣던 장이 멈춘다. 사용자가 멈춘 것이라 타이머를 끄고 알리지 않는다(ADR-073 §4).
    브라우저는 일시정지 바로 뒤에 새 mp3를 넣으면 그 `pause` 이벤트를 버리므로, 재생 모듈은 장을 넣기 전에 끈다. 가짜 플레이어는
    `pause`를 보내므로 재생 기록의 까닭으로 그 경로를 가린다."""
    ctx, page = _open(browser, playing=True)
    _choose(page, 30)
    _time_up(page)
    expect(page.locator(VALUE)).not_to_have_text("끄기")
    page.evaluate(RECORD_ANNOUNCEMENTS)
    page.evaluate("() => window.audioLog.clear()")
    page.evaluate("() => navigate('/gen/3')")
    _wait_path(page, "/gen/3")
    page.wait_for_function("() => window.audioLog.report().includes('타이머 끔')", timeout=3000)
    assert "타이머 끔 시간이 지난 뒤 다른 장을 엶" in _log(page)
    assert page.evaluate("() => window.__audio.paused"), "the chapter heard stops"
    expect(page.locator(OPEN)).to_have_attribute("aria-label", NO_TIMER)
    page.clock.run_for(500)
    assert STOPPED not in page.evaluate("() => window.__said")
    ctx.close()


def test_재생_중_끝_시각의_타이머가_늦으면_timeupdate가_시간이_지난_것을_안다(browser):
    """잠긴 아이폰은 끝 시각의 타이머(`setTimeout`)를 미룰 수 있다. 재생 중인 플레이어의 `timeupdate`는 그래도 오므로, 그때 시간이
    지났으면 장 끝에서 멈출 차례로 바꾸고 재생 기록에 적는다."""
    ctx, page = _open(browser, playing=True)
    _choose(page, 30)
    page.evaluate("() => window.audioLog.clear()")
    # Only the date moves: the timer's setTimeout does not run.
    page.clock.set_system_time(page.evaluate("() => Date.now()") + 31 * MIN)
    page.evaluate("() => window.__audio.dispatchEvent(new Event('timeupdate'))")
    page.clock.run_for(100)
    assert not page.evaluate("() => window.__audio.paused"), "the player goes on"
    assert "타이머 시간 지남 장 끝에서 멈춤" in _log(page)
    expect(page.locator(VALUE)).to_have_text("1:00")   # (100 - 40) s to the chapter's end
    ctx.close()


def test_데이터를_기다리는_중에_시간이_되면_그_자리에서_타이머로_멈춘다(browser):
    """재생 중에 데이터를 기다리느라(`waiting`) 소리가 나지 않을 때 시간이 되면 장 끝을 기다리지 않고 그 자리에서 멈춘다. 장 끝을
    기다리면 연결이 돌아올 때 그 장의 나머지가 밤에 재생된다(ADR-073 §4). 타이머를 끄고 「일시정지」 대신 타이머로 멈췄다고 알리며,
    멈춘 자리를 저장해 다음 재생은 그 자리부터다."""
    ctx, page = _open(browser, playing=True)
    _choose(page, 30)
    page.evaluate(RECORD_ANNOUNCEMENTS)
    page.evaluate("() => window.__audio.dispatchEvent(new Event('waiting'))")
    _time_up(page)
    assert page.evaluate("() => window.__audio.paused"), "the player stops where it waits"
    expect(page.locator(VALUE)).to_have_text("끄기")
    expect(page.locator(OPEN)).to_have_attribute("aria-label", NO_TIMER)
    expect(page.locator("#a11y-announce")).to_have_text(STOPPED)
    said = page.evaluate("() => window.__said")
    assert "일시정지" not in said, said
    assert "타이머로 멈춤 데이터를 기다리던 중" in _log(page)
    assert page.evaluate("() => JSON.parse(localStorage.getItem('bible-audio-pos')).time") == 40
    ctx.close()


def test_dev_호스트의_1분은_끄기_다음에_있다(browser):
    """시험 서버(localhost)는 dev 호스트라 고르기에 1분이 끄기 다음에 있다. 아이폰에서 타이머로 멈춘 뒤를 30분 기다리지 않고 보려는
    임시 선택지다(known-issues §125). 운영 호스트에 없는 것은 유닛(`timerChoices`)이 본다."""
    ctx, page = _open(browser, playing=True)
    page.locator(CELL).click()
    labels = page.locator("#audio-sheet .audio-timer-choice").all_inner_texts()
    assert labels == ["끄기", "1분", "30분", "1시간", "1.5시간", "2시간"], labels
    page.locator("#audio-sheet .audio-timer-choice[data-minutes='1']").click()
    expect(page.locator("#a11y-announce")).to_have_text("타이머를 1분으로 맞췄습니다.")
    expect(page.locator(VALUE)).to_have_text("1:00")
    _time_up(page, 1)
    assert not page.evaluate("() => window.__audio.paused"), "the player goes on to the chapter's end"
    _continuous_off(page)
    page.evaluate("() => window.__audio.dispatchEvent(new Event('ended'))")
    expect(page.locator("#a11y-announce")).to_have_text(STOPPED)
    expect(page.locator(VALUE)).to_have_text("끄기")
    ctx.close()


def test_일시정지한_채_시간이_되면_타이머만_끈다(browser):
    ctx, page = _open(browser, playing=False)
    _choose(page, 30)
    page.clock.run_for(100)
    expect(page.locator("#a11y-announce")).to_have_text("타이머를 30분으로 맞췄습니다.")
    page.clock.fast_forward(30 * MIN)
    page.clock.run_for(100)
    expect(page.locator(VALUE)).to_have_text("끄기")
    assert page.evaluate("() => window.__pauses") == 0, "a paused player is not paused again"
    expect(page.locator("#a11y-announce")).to_have_text("타이머를 30분으로 맞췄습니다.")
    ctx.close()


def test_연속_재생을_끄고_장이_끝난_뒤_시간이_되면_타이머만_끈다(browser):
    """연속 재생을 끈 채 시간이 되기 전에 장이 끝나면 플레이어는 멈추고 타이머는 켜진 채다. 그 뒤 시간이 되면 일시정지 중에 시간이
    된 것과 같아 타이머만 조용히 끈다. 다음 재생은 타이머 없이 보통으로 재생하고, 장 끝에서 「일시정지」를 알린다."""
    ctx, page = _open_chapter_natural(browser, "gen/1")
    _continuous_off(page)
    _choose(page, 30)
    page.clock.run_for(MIN)
    page.evaluate(_NATURAL_END)
    page.clock.run_for(1000)
    expect(page.locator(VALUE)).not_to_have_text("끄기")
    page.evaluate("() => window.audioLog.clear()")
    page.clock.fast_forward(30 * MIN)
    page.clock.run_for(1000)
    expect(page.locator(VALUE)).to_have_text("끄기")
    expect(page.locator(OPEN)).to_have_attribute("aria-label", NO_TIMER)
    assert "타이머 끔 일시정지 중에 시간이 됨" in _log(page)
    page.evaluate(RECORD_ANNOUNCEMENTS)
    page.evaluate("() => window.toggleAudio()")
    assert page.evaluate("() => window.__st.paused") is False
    page.evaluate(_NATURAL_END)
    page.clock.run_for(500)
    said = page.evaluate("() => window.__said")
    assert said[-1:] == ["일시정지"] and STOPPED not in said, said
    ctx.close()


def test_시간이_되기_전에_다음_장으로_넘어가면_타이머가_이어진다(browser):
    """반복 재생이 처음으로 돌아가 다음 장으로 넘어가도 시간이 되기 전이면 다음 장을 재생하고, 타이머는 켜진 채 계속 센다."""
    ctx, page = _open_looping(browser)
    _choose(page, 30)
    page.clock.run_for(5000)
    _play_to(page, 99.9)
    _wrap(page)
    _wait_path(page, "/gen/2")
    assert page.evaluate("() => window.__st.paused") is False, "the next chapter plays"
    expect(page.locator(VALUE)).to_have_text("29:55")
    expect(page.locator(OPEN)).to_have_attribute("aria-label", _bar_minutes(29))
    page.clock.run_for(60_000)
    expect(page.locator(VALUE)).to_have_text("28:55")
    ctx.close()


def test_장_화면을_떠나면_타이머가_꺼진다(browser):
    ctx, page = _open(browser, playing=True)
    _choose(page, 30)
    expect(page.locator(VALUE)).to_have_text("30:00")
    page.evaluate("() => navigate('/')")
    page.wait_for_function("() => document.getElementById('audio-bar')?.hidden === true")
    page.evaluate("() => navigate('/gen/1')")
    page.wait_for_selector("#audio-bar:not([hidden]) .audio-open-btn")
    expect(page.locator(OPEN)).to_have_attribute("aria-label", NO_TIMER)
    open_player_sheet(page)
    expect(page.locator(VALUE)).to_have_text("끄기")
    ctx.close()


def test_일시정지한_채_시간이_지난_뒤_재생을_누르면_타이머만_끄고_재생한다(browser):
    """멈춘 채 시간이 지났는데 페이지가 멈춰 있어 끝 시각의 타이머와 화면 보임이 아직 실행되지 않았다(잠금 화면의 재생 단추). 그
    누름이 먼저 타이머를 끈다. 일시정지 중에 시간이 되면 타이머만 끄기 때문이다(설계 continuous-audio §3). 재생은 장 끝에서 멈출
    타이머 없이 이어진다."""
    ctx, page = _open(browser, playing=False)
    _choose(page, 30)
    expect(page.locator(VALUE)).to_have_text("30:00")
    # Only the date moves: the timer's setTimeout does not run.
    page.clock.set_system_time(page.evaluate("() => Date.now()") + 31 * MIN)
    page.evaluate("() => window.toggleAudio()")
    assert not page.evaluate("() => window.__audio.paused"), "the player must play"
    expect(page.locator(VALUE)).to_have_text("끄기")
    page.evaluate("() => window.__audio.dispatchEvent(new Event('timeupdate'))")
    page.clock.run_for(100)
    expect(page.locator(VALUE)).to_have_text("끄기")
    expect(page.locator("#a11y-announce")).to_have_text("재생")
    ctx.close()


def test_마지막_장이_끝나면_타이머가_꺼진다(browser):
    """요한의 묵시록 22장은 갈 장이 없어 연속 재생이 켜져 있어도 멈춘다. 시간이 되기 전이어도 타이머를 끈다(설계 continuous-audio
    §3). 타이머로 멈춘 것이 아니라서 「일시정지」를 알린다."""
    ctx, page = _open(browser, playing=True, path="rev/22")
    _choose(page, 30)
    expect(page.locator(VALUE)).to_have_text("30:00")
    page.evaluate("() => window.__audio.dispatchEvent(new Event('ended'))")
    expect(page.locator(VALUE)).to_have_text("끄기")
    expect(page.locator(OPEN)).to_have_attribute("aria-label", NO_TIMER)
    expect(page.locator("#a11y-announce")).to_have_text("일시정지")
    ctx.close()


def test_타이머_고르기는_Escape로_접고_한_번_더_누르면_시트를_닫는다(browser):
    """한 번의 Escape는 한 층만 닫는다. 고르기가 열려 있으면 접고 포커스를 타이머 칸에 두며, 시트는 열어 둔다."""
    ctx, page = _open(browser, playing=False)
    page.locator(CELL).click()
    expect(page.locator(".audio-timer-picker")).to_be_visible()
    expect(page.locator(CELL)).to_have_attribute("aria-expanded", "true")
    assert page.evaluate("() => document.activeElement.matches('.audio-timer-choice[aria-pressed=\"true\"]')")
    page.keyboard.press("Escape")
    expect(page.locator(".audio-timer-picker")).to_be_hidden()
    expect(page.locator(CELL)).to_have_attribute("aria-expanded", "false")
    assert page.evaluate("() => document.activeElement.matches('.audio-sheet-timer')")
    expect(page.locator("#audio-sheet")).to_be_visible()
    page.keyboard.press("Escape")
    page.clock.run_for(400)   # the close transition's fallback timer
    expect(page.locator("#audio-sheet")).to_be_hidden()
    ctx.close()


def test_일시정지한_채_시간이_지난_뒤_잠금_화면의_다음_장은_타이머만_끄고_재생한다(browser):
    """멈춘 채 시간이 지났는데 페이지가 멈춰 있어 끝 시각의 타이머와 화면 보임이 아직 실행되지 않았다. 잠금 화면의 다음 장 단추도
    재생 단추처럼 그 누름에서 먼저 타이머를 끈다. 다음 장이 그 장의 끝에서 멈출 타이머를 안고 재생되지 않는다."""
    ctx, page = _open(browser, playing=False, init_script=_FAKE_MEDIA_SESSION)
    _choose(page, 30)
    expect(page.locator(VALUE)).to_have_text("30:00")
    # Only the date moves: the timer's setTimeout and visibilitychange do not run.
    page.clock.set_system_time(page.evaluate("() => Date.now()") + 31 * MIN)
    page.evaluate(RECORD_ANNOUNCEMENTS)
    page.evaluate("() => window.__ms.nexttrack()")
    page.wait_for_function("() => !window.__audio.paused", timeout=3000)
    expect(page.locator(VALUE)).to_have_text("끄기")
    page.evaluate("() => window.__audio.dispatchEvent(new Event('timeupdate'))")
    page.clock.run_for(600)
    expect(page.locator(VALUE)).to_have_text("끄기")
    assert STOPPED not in page.evaluate("() => window.__said")
    ctx.close()


def test_일시정지한_채_시간이_지난_뒤_화면이_보이면_타이머만_조용히_끈다(browser):
    """페이지가 멈춰 끝 시각의 타이머가 실행되지 않았어도, 화면이 다시 보일 때 확인한다. 일시정지 중이므로 멈추지 않고 알리지
    않는다."""
    ctx, page = _open(browser, playing=False)
    _choose(page, 30)
    # The choice's announcement comes in the next frame: wait for it, so that it is not taken for the timer's.
    expect(page.locator("#a11y-announce")).to_have_text("타이머를 30분으로 맞췄습니다.")
    page.clock.set_system_time(page.evaluate("() => Date.now()") + 31 * MIN)
    page.evaluate(RECORD_ANNOUNCEMENTS)
    page.evaluate("() => document.dispatchEvent(new Event('visibilitychange'))")
    expect(page.locator(VALUE)).to_have_text("끄기")
    expect(page.locator(OPEN)).to_have_attribute("aria-label", NO_TIMER)
    assert page.evaluate("() => window.__pauses") == 0, "a paused player is not paused again"
    page.clock.run_for(100)
    assert page.evaluate("() => window.__said") == [], "nothing is announced"
    ctx.close()


def test_고르기를_연_채_시간이_되면_끄기가_눌린_것으로_바뀐다(browser):
    ctx, page = _open(browser, playing=False)
    _choose(page, 30)
    page.locator(CELL).click()
    expect(page.locator(".audio-timer-choice[aria-pressed='true']")).to_have_attribute("data-minutes", "30")
    page.clock.fast_forward(30 * MIN)
    page.clock.run_for(100)
    expect(page.locator(".audio-timer-choice[aria-pressed='true']")).to_have_count(1)
    expect(page.locator(".audio-timer-choice[aria-pressed='true']")).to_have_attribute("data-minutes", "0")
    ctx.close()


def test_운영의_다섯_고르기는_320px_화면에서도_한_줄이다(browser):
    """운영 호스트의 고르기(끄기, 30분, 1시간, 1.5시간, 2시간)는 가장 좁은 320px 화면의 기본 글자 크기에서도 한 줄에 같은 너비로 보인다
    (사용자 결정 2026-12-10). 시험 서버는 dev 호스트라 1분이 더 있으므로 그 단추를 빼고 잰다. 글이 단추 밖으로 넘치지 않는다."""
    ctx = browser.new_context(service_workers="block", viewport={"width": 320, "height": 568}, is_mobile=True,
                              has_touch=True, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(_KEEP_AUDIO_BAR)
    page = ctx.new_page()
    page.route("**/data/audio/**", lambda route: route.fulfill(status=200, body=b"", content_type="audio/mpeg"))
    page.goto(f"{BASE}/gen/1")
    page.wait_for_selector("#audio-bar:not([hidden]) .audio-open-btn", timeout=20_000)
    open_player_sheet(page)
    page.locator(CELL).click()
    page.evaluate("() => document.querySelector('#audio-sheet .audio-timer-choice[data-minutes=\"1\"]').remove()")
    row_right = page.evaluate("() => document.querySelector('#audio-sheet .audio-timer-choices').getBoundingClientRect().right")
    boxes = page.evaluate("""() => [...document.querySelectorAll('#audio-sheet .audio-timer-choice')].map((e) => {
      const r = e.getBoundingClientRect();
      return { label: e.textContent, top: Math.round(r.top), right: r.right, width: r.width,
               overflows: e.scrollWidth > e.clientWidth };
    })""")
    assert [b["label"] for b in boxes] == ["끄기", "30분", "1시간", "1.5시간", "2시간"], boxes
    assert len({b["top"] for b in boxes}) == 1, f"one row: {boxes}"
    # A flex item never shrinks below its label, so a row too narrow shows as buttons past the row's end.
    assert boxes[-1]["right"] <= row_right + 1, f"the row stays inside the sheet: {row_right}, {boxes}"
    assert not any(b["overflows"] for b in boxes), boxes
    assert min(b["width"] for b in boxes) >= 44, f"each button is a touch target wide: {boxes}"
    ctx.close()


@pytest.mark.parametrize("width,height", [(320, 568), (568, 320)])
def test_좁고_낮은_화면의_큰_글자에서_고르기를_열면_모두_보인다(browser, width, height):
    """320x568 화면과 그것을 눕힌 화면, 글자 크기 24px에서 고르기는 줄이던 칸보다 길어 시트 아래로 넘친다. 열 때 시트 안에서 고르기
    전체가 보이게 옮기고, 눕힌 화면처럼 시트가 고르기보다 낮으면 적어도 고를 단추는 모두 보이게 한다."""
    ctx = browser.new_context(service_workers="block", viewport={"width": width, "height": height}, is_mobile=True,
                              has_touch=True, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE + "try { localStorage.setItem('bible-font-size', '24'); } catch(_) {}")
    ctx.add_init_script(_KEEP_AUDIO_BAR)
    page = ctx.new_page()
    page.route("**/data/audio/**", lambda route: route.fulfill(status=200, body=b"", content_type="audio/mpeg"))
    page.goto(f"{BASE}/gen/1")
    page.wait_for_selector("#audio-bar:not([hidden]) .audio-open-btn", timeout=20_000)
    open_player_sheet(page)
    page.wait_for_timeout(500)   # the sheet's slide
    page.locator(CELL).click()
    box = page.evaluate("""() => {
      const r = (e) => e.getBoundingClientRect();
      const body = r(document.getElementById('audio-sheet-body'));
      const picker = r(document.querySelector('.audio-timer-picker'));
      const choices = r(document.querySelector('.audio-timer-choices'));
      return { top: picker.top, bottom: picker.bottom, choicesTop: choices.top, choicesBottom: choices.bottom,
               bodyTop: body.top, bodyBottom: Math.min(body.bottom, innerHeight) };
    }""")
    assert box["choicesTop"] >= box["bodyTop"] - 1 and box["choicesBottom"] <= box["bodyBottom"] + 1, box
    if box["bottom"] - box["top"] <= box["bodyBottom"] - box["bodyTop"]:
        assert box["top"] >= box["bodyTop"] - 1 and box["bottom"] <= box["bodyBottom"] + 1, box
    else:
        assert (width, height) == (568, 320), f"only the phone on its side is lower than the picker: {box}"
    ctx.close()


def test_오디오북을_끄면_재생_기록에_그_까닭으로_타이머를_끈다(browser):
    """장 빼기와 그때 끈 타이머의 까닭은 부른 곳이 준다. 장 화면을 떠난 것이 아니라 설정에서 오디오북을 끈 것이다."""
    ctx, page = _open(browser, playing=True)
    _choose(page, 30)
    page.evaluate("() => window.audioLog.clear()")
    page.evaluate("() => window.applyAudioShow(false)")
    page.wait_for_function("() => document.getElementById('audio-bar')?.hidden === true")
    log = page.evaluate("() => window.audioLog.report()")
    assert "장 빼기 오디오북 끔 /gen/1" in log and "타이머 끔 오디오북 끔" in log, log
    assert "장 화면을 떠남" not in log, log
    ctx.close()
