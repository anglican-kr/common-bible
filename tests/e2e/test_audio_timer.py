"""E2E: 타이머(ADR-073 §4, §6, 설계 continuous-audio §3-§5).

The player sheet's timer cell sets a timer of 30 minutes to 2 hours. When the time comes while playing, the sound is
lowered over the last 30 seconds on the sound path (Web Audio) and the player stops; while paused, the timer only turns
off. The sound path is made on the first timer choice and never closed.

The clock is Playwright's fake clock (installed before the page loads), and the sound path is a fake AudioContext that
records the gain calls (`window.__gain`, `[name, value, time]`) and counts `resume()` (`window.__resumes`). Its time is
`performance.now() / 1000`, which the fake clock moves. The player is test_audio.py's `_STUB_AUDIO` (no mp3 fetched); a
test makes it playing by overriding `paused` and sending `play`, as stage 1's tests do.

  - choosing 30분 shows 「30:00」 in the cell and 「30분」 on the bar, and both count down
  - playing when the time comes: the gain holds 1 until 30 s before the end and ramps to 0, then the player stops, the
    cell shows 「끄기」 and the stop is announced instead of 「일시정지」; the place is saved
  - paused when the time comes: no pause, the timer only turns off; also when the play press comes before the overdue
    check (a suspended page)
  - paused with the time passed, the lock screen's next-chapter button also turns the timer off first; the sheet's
    chapter buttons resume the path inside the press
  - the timer's setTimeout held back while playing: a `timeupdate` stops the player; while paused, the screen shown
    again turns the timer off without a word
  - the continuous advance keeps the timer on, and the next chapter's `play` sets the fade from what is left
  - choosing again makes no second path (a browser throws on a second source for the element)
  - leaving the chapter screen turns the timer off and keeps the gain until the next play puts it back to 1; the last
    chapter's end turns it off too
  - the play log carries the path's state on every line and a refused resume()
  - paused and played again during the fade: the path is resumed and the fade goes on from what is left
  - with no AudioContext the player still stops when the time comes
  - Escape folds the open picker back to the cell; a second Escape closes the sheet
  - the open picker follows the timer's end (끄기 pressed) and comes fully into view on a short screen with large text
"""

import pytest
from playwright.sync_api import expect

from .conftest import CLEAR_APP_STORAGE, IPHONE_UA, RECORD_ANNOUNCEMENTS
from .test_audio import BASE, _KEEP_AUDIO_BAR, _STUB_AUDIO, _open_chapter, open_player_sheet
from .test_audio_continuous import _FAKE_MEDIA_SESSION, _wait_path

# A fake sound path: the gain calls and resume() are recorded, and its time follows the page's (fake) clock.
_STUB_AUDIO_CONTEXT = """
(() => {
  window.__gain = [];
  window.__resumes = 0;
  window.__contexts = 0;
  const record = (name) => function (value, time) {
    window.__gain.push(name === 'cancelScheduledValues' ? [name, null, value] : [name, value, time]);
    return this;
  };
  class FakeNode { connect(node) { return node; } disconnect() {} }
  // A browser lets an element feed one source node only: a second one throws, as a second path would.
  const fed = new WeakSet();
  window.AudioContext = class {
    constructor() { window.__contexts++; this.state = 'running'; this.destination = new FakeNode(); }
    get currentTime() { return performance.now() / 1000; }
    createMediaElementSource(el) {
      if (fed.has(el)) throw new DOMException('already connected', 'InvalidStateError');
      fed.add(el);
      return new FakeNode();
    }
    createGain() {
      const node = new FakeNode();
      node.gain = { value: 1, cancelScheduledValues: record('cancelScheduledValues'),
        setValueAtTime: record('setValueAtTime'), linearRampToValueAtTime: record('linearRampToValueAtTime') };
      return node;
    }
    resume() { window.__resumes++; this.state = 'running'; return Promise.resolve(); }
    close() { return Promise.resolve(); }
  };
})();
"""

_NO_AUDIO_CONTEXT = "delete window.AudioContext; delete window.webkitAudioContext;"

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
BADGE = "#audio-bar .audio-timer-badge"


def _open(browser, *, playing: bool, no_context: bool = False):
    stub = _STUB_AUDIO + (_NO_AUDIO_CONTEXT if no_context else _STUB_AUDIO_CONTEXT)
    ctx, page = _open_chapter(browser, "gen/1", init_script=stub, clock=True)
    page.evaluate(_PLAYABLE)
    if playing:
        page.evaluate("() => window.__play()")
    open_player_sheet(page)
    return ctx, page


def _choose(page, minutes: int):
    page.locator(CELL).click()
    page.locator(f"#audio-sheet .audio-timer-choice[data-minutes='{minutes}']").click()


def _gain(page):
    return page.evaluate("() => window.__gain")


def test_타이머를_고르면_바와_시트에_남은_시간을_보인다(browser):
    ctx, page = _open(browser, playing=False)
    expect(page.locator(VALUE)).to_have_text("끄기")
    expect(page.locator(CELL)).to_have_attribute("aria-label", "타이머, 꺼짐")
    expect(page.locator(BADGE)).to_be_hidden()
    _choose(page, 30)
    expect(page.locator(".audio-timer-picker")).to_be_hidden()
    assert page.evaluate("() => document.activeElement.matches('.audio-sheet-timer')"), "focus goes back to the cell"
    expect(page.locator(VALUE)).to_have_text("30:00")
    expect(page.locator(CELL)).to_have_attribute("aria-label", "타이머, 30분 남음")
    expect(page.locator(CELL)).to_have_class("audio-sheet-timer is-on")
    expect(page.locator(BADGE)).to_be_visible()
    expect(page.locator(BADGE)).to_have_text("30분")
    expect(page.locator("#a11y-announce")).to_have_text("타이머를 30분으로 맞췄습니다.")
    expect(page.locator("#audio-bar .audio-open-btn")).to_have_attribute(
        "aria-label", "플레이어 열기, 창세기 1장, 40초 지남, 타이머 30분 남음")
    page.clock.run_for(61_000)
    expect(page.locator(VALUE)).to_have_text("28:59")
    expect(page.locator(BADGE)).to_have_text("28분")
    # The choice now pressed is the one chosen.
    page.locator(CELL).click()
    expect(page.locator(".audio-timer-choice[aria-pressed='true']")).to_have_attribute("data-minutes", "30")
    page.locator(".audio-timer-choice[data-minutes='0']").click()
    expect(page.locator(VALUE)).to_have_text("끄기")
    expect(page.locator(BADGE)).to_be_hidden()
    expect(page.locator("#a11y-announce")).to_have_text("타이머를 껐습니다.")
    ctx.close()


def test_재생_중에_시간이_되면_30초_동안_소리를_줄이고_멈춘다(browser):
    ctx, page = _open(browser, playing=True)
    t = page.evaluate("() => performance.now() / 1000")
    _choose(page, 30)
    calls = _gain(page)
    hold = [c for c in calls if c[0] == "setValueAtTime" and c[1] == 1 and abs(c[2] - (t + 1770)) < 0.5]
    ramp = [c for c in calls if c[0] == "linearRampToValueAtTime" and c[1] == 0 and abs(c[2] - (t + 1800)) < 0.5]
    assert hold and ramp, (t, calls)
    page.clock.fast_forward(30 * MIN)
    page.clock.run_for(100)   # the announcement is written on the next frame
    assert page.evaluate("() => window.__audio.paused"), "the player must stop"
    expect(page.locator(VALUE)).to_have_text("끄기")
    expect(page.locator("#a11y-announce")).to_have_text("타이머가 끝나 재생을 멈췄습니다.")
    expect(page.locator(BADGE)).to_be_hidden()
    assert page.evaluate("() => localStorage.getItem('bible-audio-pos')"), "the place where the timer stopped is saved"
    # The gain is left at the end of the fade while the pause reaches the speakers (a buffered moment at full volume
    # would wake the listener); the next play puts it back to 1.
    assert _gain(page)[-1][0] == "linearRampToValueAtTime", _gain(page)[-3:]
    page.evaluate("() => window.__play()")
    assert _gain(page)[-1][0:2] == ["setValueAtTime", 1], _gain(page)[-3:]
    ctx.close()


def test_dev_호스트의_1분은_끄기_다음에_있고_30초를_두고_줄여_멈춘다(browser):
    """시험 서버(localhost)는 dev 호스트라 고르기에 1분이 끄기 다음에 있다. 아이폰에서 타이머로 멈춘 뒤를 30분 기다리지 않고 보려는
    임시 선택지다(known-issues §125). 운영 호스트에 없는 것은 유닛(`timerChoices`)이 본다."""
    ctx, page = _open(browser, playing=True)
    page.locator(CELL).click()
    labels = page.locator("#audio-sheet .audio-timer-choice").all_inner_texts()
    assert labels == ["끄기", "1분", "30분", "1시간", "1시간 30분", "2시간"], labels
    t = page.evaluate("() => performance.now() / 1000")
    page.locator("#audio-sheet .audio-timer-choice[data-minutes='1']").click()
    expect(page.locator("#a11y-announce")).to_have_text("타이머를 1분으로 맞췄습니다.")
    calls = _gain(page)
    hold = [c for c in calls if c[0] == "setValueAtTime" and c[1] == 1 and abs(c[2] - (t + 30)) < 0.5]
    ramp = [c for c in calls if c[0] == "linearRampToValueAtTime" and c[1] == 0 and abs(c[2] - (t + 60)) < 0.5]
    assert hold and ramp, (t, calls)
    page.clock.fast_forward(MIN)
    page.clock.run_for(100)
    assert page.evaluate("() => window.__audio.paused"), "the player must stop"
    expect(page.locator("#a11y-announce")).to_have_text("타이머가 끝나 재생을 멈췄습니다.")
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


def test_장_화면을_떠나면_타이머가_꺼진다(browser):
    """장 화면을 떠나면 타이머가 꺼진다. 멈춤이 스피커에 닿는 사이 소리가 크게 나지 않게 소리 크기는 그대로 두고, 다음 재생에서 1로
    되돌린다."""
    ctx, page = _open(browser, playing=True)
    _choose(page, 30)
    expect(page.locator(VALUE)).to_have_text("30:00")
    page.evaluate("() => navigate('/')")
    page.wait_for_function("() => document.getElementById('audio-bar')?.hidden === true")
    assert _gain(page)[-1][0] == "linearRampToValueAtTime", _gain(page)[-3:]
    page.evaluate("() => navigate('/gen/1')")
    page.wait_for_selector("#audio-bar:not([hidden]) .audio-open-btn")
    expect(page.locator(BADGE)).to_be_hidden()
    open_player_sheet(page)
    expect(page.locator(VALUE)).to_have_text("끄기")
    page.locator("#audio-sheet .audio-sheet-play").click()
    assert not page.evaluate("() => window.__audio.paused")
    assert _gain(page)[-1][0:2] == ["setValueAtTime", 1], _gain(page)[-3:]
    ctx.close()


def test_일시정지한_채_시간이_지난_뒤_재생을_누르면_타이머만_끄고_재생한다(browser):
    """멈춘 채 시간이 지났는데 페이지가 멈춰 있어 끝 시각의 타이머와 화면 보임이 아직 실행되지 않았다(잠금 화면의 재생 단추). 그
    누름이 먼저 타이머를 끈다. 일시정지 중에 시간이 되면 타이머만 끄기 때문이다(설계 continuous-audio §3). 소리 크기는 1이고, 재생은
    다음 `timeupdate`에서 멈추지 않는다."""
    ctx, page = _open(browser, playing=False)
    _choose(page, 30)
    expect(page.locator(VALUE)).to_have_text("30:00")
    # Only the date moves: the timer's setTimeout does not run.
    page.clock.set_system_time(page.evaluate("() => Date.now()") + 31 * MIN)
    page.evaluate("() => window.toggleAudio()")
    assert not page.evaluate("() => window.__audio.paused"), "the player must play"
    assert _gain(page)[-1][0:2] == ["setValueAtTime", 1], _gain(page)[-3:]
    expect(page.locator(VALUE)).to_have_text("끄기")
    page.evaluate("() => window.__audio.dispatchEvent(new Event('timeupdate'))")
    page.clock.run_for(100)
    assert not page.evaluate("() => window.__audio.paused"), "the next timeupdate must not stop it"
    expect(page.locator("#a11y-announce")).to_have_text("재생")
    ctx.close()


def test_마지막_장이_끝나면_타이머가_꺼진다(browser):
    """요한의 묵시록 22장은 갈 장이 없어 연속 재생이 켜져 있어도 멈춘다. 그때 타이머도 끈다(설계 continuous-audio §3)."""
    ctx, page = _open_chapter(browser, "rev/22", init_script=_STUB_AUDIO + _STUB_AUDIO_CONTEXT, clock=True)
    page.evaluate(_PLAYABLE)
    page.evaluate("() => window.__play()")
    open_player_sheet(page)
    _choose(page, 30)
    expect(page.locator(VALUE)).to_have_text("30:00")
    page.evaluate("() => window.__audio.dispatchEvent(new Event('ended'))")
    expect(page.locator(VALUE)).to_have_text("끄기")
    expect(page.locator(BADGE)).to_be_hidden()
    ctx.close()


def test_줄이는_사이_멈췄다_재생하면_남은_만큼_이어_줄인다(browser):
    ctx, page = _open(browser, playing=True)
    _choose(page, 30)
    page.clock.fast_forward(29 * MIN + 50_000)
    page.evaluate("() => window.__audio.pause()")
    resumes = page.evaluate("() => window.__resumes")
    page.evaluate("() => window.__play()")
    now = page.evaluate("() => performance.now() / 1000")
    assert page.evaluate("() => window.__resumes") == resumes + 1
    cancel, start, ramp = _gain(page)[-3:]
    assert cancel[0] == "cancelScheduledValues", _gain(page)[-3:]
    assert start[0] == "setValueAtTime" and abs(start[1] - 10 / 30) < 0.02 and abs(start[2] - now) < 0.5, start
    assert ramp[0] == "linearRampToValueAtTime" and ramp[1] == 0 and abs(ramp[2] - (now + 10)) < 0.5, ramp
    ctx.close()


def test_소리_경로를_만들지_못하면_시간이_되어_바로_멈춘다(browser):
    ctx, page = _open(browser, playing=True, no_context=True)
    _choose(page, 30)
    expect(page.locator(VALUE)).to_have_text("30:00")
    page.clock.fast_forward(30 * MIN)
    page.clock.run_for(100)
    assert page.evaluate("() => window.__audio.paused"), "the player must stop"
    expect(page.locator(VALUE)).to_have_text("끄기")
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
    재생 단추처럼 그 누름에서 먼저 타이머를 끄고 소리 크기를 1로 둔다. 다음 장이 소리 없이 재생되다가 다음 `timeupdate`에서 멈추는
    일이 없다."""
    ctx, page = _open_chapter(browser, "gen/1", init_script=_STUB_AUDIO + _STUB_AUDIO_CONTEXT + _FAKE_MEDIA_SESSION,
                              clock=True)
    page.evaluate(_PLAYABLE)
    open_player_sheet(page)
    _choose(page, 30)
    expect(page.locator(VALUE)).to_have_text("30:00")
    # Only the date moves: the timer's setTimeout and visibilitychange do not run.
    page.clock.set_system_time(page.evaluate("() => Date.now()") + 31 * MIN)
    page.evaluate(RECORD_ANNOUNCEMENTS)
    page.evaluate("() => window.__ms.nexttrack()")
    page.wait_for_function("() => !window.__audio.paused", timeout=3000)
    assert _gain(page)[-1][0:2] == ["setValueAtTime", 1], _gain(page)[-3:]
    expect(page.locator(VALUE)).to_have_text("끄기")
    page.evaluate("() => window.__audio.dispatchEvent(new Event('timeupdate'))")
    page.clock.run_for(600)
    assert not page.evaluate("() => window.__audio.paused"), "the next timeupdate must not stop it"
    assert "타이머가 끝나 재생을 멈췄습니다." not in page.evaluate("() => window.__said")
    ctx.close()


def test_시트의_다음_장_단추는_누름_안에서_소리_경로를_깨운다(browser):
    """아이폰은 멈춘 소리 경로를 사용자의 누름 안에서만 다시 움직인다. 다음 장의 `play`는 누름이 끝난 뒤에 오므로, 앞 장과 다음 장
    단추도 재생 단추처럼 누름 안에서 경로를 깨운다."""
    ctx, page = _open(browser, playing=False)
    _choose(page, 30)
    # play() that never sends `play`: a resume() counted after the press came from the press itself.
    page.evaluate("""() => {
      const a = window.__audio;
      a.play = function () { return new Promise(() => {}); };
    }""")
    before = page.evaluate("() => window.__resumes")
    page.locator("#audio-sheet .audio-sheet-next").click()
    assert page.evaluate("() => window.__resumes") > before, "the path must be resumed in the press"
    ctx.close()


def test_재생_기록에_소리_경로의_상태와_다시_시작_거절을_적는다(browser):
    """아이폰 확인에서 앱의 잘못과 iOS의 제약을 가리려고, 재생 기록의 줄마다 소리 경로의 상태를 붙이고 `resume()`이 거절되면
    적는다(설계 continuous-audio §8). 경로가 없을 때는 붙이지 않는다."""
    ctx, page = _open(browser, playing=False)
    page.evaluate("() => window.audioLog.clear()")
    page.evaluate("() => window.audioLog.note('경로 전')")
    _choose(page, 30)
    page.evaluate("""() => {
      window.AudioContext.prototype.resume = function () {
        this.state = 'interrupted';
        return Promise.reject(new DOMException('', 'InvalidStateError'));
      };
    }""")
    page.locator("#audio-sheet .audio-sheet-play").click()
    page.wait_for_function("() => window.audioLog.report().includes('소리 경로 다시 시작 거절')")
    report = page.evaluate("() => window.audioLog.report()")
    head, lines = report.split("기록(오래된 것부터):\n", 1)
    assert "소리 경로: interrupted" in head, head
    lines = lines.splitlines()
    before = next(line for line in lines if " 경로 전 " in line)
    assert " 경로 " not in before.split(" | ")[1], before
    chosen = next(line for line in lines if "타이머 켬 30분" in line)
    assert chosen.split(" | ")[1].endswith(" 경로 running"), chosen
    refused = next(line for line in lines if "소리 경로 다시 시작 거절" in line)
    assert "사용자 재생 InvalidStateError" in refused, refused
    assert refused.split(" | ")[1].endswith(" 경로 interrupted"), refused
    ctx.close()


def test_재생_중_끝_시각의_타이머가_늦으면_timeupdate가_멈춘다(browser):
    """잠긴 아이폰은 끝 시각의 타이머(`setTimeout`)를 미룰 수 있다. 재생 중인 플레이어의 `timeupdate`는 그래도 오므로, 그때 시간이
    지났으면 멈추고 타이머가 끝났다고 알린다."""
    ctx, page = _open(browser, playing=True)
    _choose(page, 30)
    # Only the date moves: the timer's setTimeout does not run.
    page.clock.set_system_time(page.evaluate("() => Date.now()") + 31 * MIN)
    assert not page.evaluate("() => window.__audio.paused")
    page.evaluate("() => window.__audio.dispatchEvent(new Event('timeupdate'))")
    page.clock.run_for(100)
    assert page.evaluate("() => window.__audio.paused"), "the player must stop"
    expect(page.locator(VALUE)).to_have_text("끄기")
    expect(page.locator("#a11y-announce")).to_have_text("타이머가 끝나 재생을 멈췄습니다.")
    ctx.close()


def test_연속_재생으로_다음_장에_넘어가도_타이머는_이어지고_남은_시간으로_다시_줄인다(browser):
    """장이 끝나 다음 장으로 넘어가고 화면이 따라가도 타이머는 그대로다. 다음 장의 `play`가 남은 시간으로 줄이기를 다시 정해, 줄이기는
    처음 고른 끝 시각에 끝난다."""
    ctx, page = _open(browser, playing=True)
    t = page.evaluate("() => performance.now() / 1000")
    _choose(page, 30)
    page.clock.run_for(5_000)
    n = len(_gain(page))
    page.evaluate("() => window.__audio.dispatchEvent(new Event('ended'))")
    _wait_path(page, "/gen/2")
    assert not page.evaluate("() => window.__audio.paused"), "the next chapter must play"
    expect(page.locator(BADGE)).to_be_visible()
    expect(page.locator(VALUE)).not_to_have_text("끄기")
    ramps = [c for c in _gain(page)[n:] if c[0] == "linearRampToValueAtTime"]
    assert ramps and ramps[-1][1] == 0 and abs(ramps[-1][2] - (t + 1800)) < 1, (t, _gain(page)[n:])
    ctx.close()


def test_타이머를_여러_번_골라도_소리_경로는_하나다(browser):
    """경로는 처음 고를 때 한 번만 만든다. 브라우저는 한 플레이어로 두 번째 경로를 만들면 오류를 내므로(흉내도 그렇게 한다), 길이를 다시
    고르거나 끈 뒤 다시 골라도 경로를 새로 만들지 않는다."""
    ctx, page = _open(browser, playing=True)
    page.evaluate("() => window.audioLog.clear()")
    _choose(page, 30)
    _choose(page, 60)
    _choose(page, 0)
    _choose(page, 90)
    assert page.evaluate("() => window.__contexts") == 1
    expect(page.locator(VALUE)).to_have_text("1:30:00")
    log = page.evaluate("() => window.audioLog.report()")
    assert log.count("소리 경로 만듦") == 1 and "소리 경로 못 만듦" not in log, log
    ctx.close()


def test_일시정지한_채_시간이_지난_뒤_화면이_보이면_타이머만_조용히_끈다(browser):
    """페이지가 멈춰 끝 시각의 타이머가 실행되지 않았어도, 화면이 다시 보일 때 확인한다. 일시정지 중이므로 멈추지 않고 알리지 않으며,
    소리 크기는 1로 되돌린다."""
    ctx, page = _open(browser, playing=False)
    _choose(page, 30)
    page.clock.set_system_time(page.evaluate("() => Date.now()") + 31 * MIN)
    page.evaluate(RECORD_ANNOUNCEMENTS)
    page.evaluate("() => document.dispatchEvent(new Event('visibilitychange'))")
    expect(page.locator(VALUE)).to_have_text("끄기")
    expect(page.locator(BADGE)).to_be_hidden()
    assert page.evaluate("() => window.__pauses") == 0, "a paused player is not paused again"
    assert _gain(page)[-1][0:2] == ["setValueAtTime", 1], _gain(page)[-3:]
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


@pytest.mark.parametrize("width,height", [(320, 568), (568, 320)])
def test_좁고_낮은_화면의_큰_글자에서_고르기를_열면_모두_보인다(browser, width, height):
    """320x568 화면과 그것을 눕힌 화면, 글자 크기 24px에서 고르기는 줄이던 칸보다 길어 시트 아래로 넘친다. 열 때 시트 안에서 고르기
    전체가 보이게 옮기고, 눕힌 화면처럼 시트가 고르기보다 낮으면 적어도 고를 단추는 모두 보이게 한다."""
    ctx = browser.new_context(service_workers="block", viewport={"width": width, "height": height}, is_mobile=True,
                              has_touch=True, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE + "try { localStorage.setItem('bible-font-size', '24'); } catch(_) {}")
    ctx.add_init_script(_KEEP_AUDIO_BAR + _STUB_AUDIO_CONTEXT)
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
