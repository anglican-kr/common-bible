"""E2E: 오디오 플레이어 컨트롤 — 재생/일시정지, 배속, seek, 위치 저장/복원. 배속과 seek는 플레이어 시트의 컨트롤이다.

기존 test_audio.py는 visibility·teardown·오류 처리를 커버한다.
이 파일은 실제 사용자 인터랙션(버튼·슬라이더)에 집중한다.

play/pause 테스트는 HTMLAudioElement.prototype.play/pause를 mock해
실제 오디오 파일 없이 'play'·'playing'·'pause' 이벤트를 발화한다.
timeupdate·ended 테스트는 JS evaluate로 이벤트를 직접 dispatch한다.
"""
import pytest
from playwright.sync_api import expect

from .conftest import CLEAR_APP_STORAGE
from .test_audio import PHONE, open_player_sheet

BASE = "http://localhost:8080"

# Mock HTMLAudioElement:
# 1. Intercept `new Audio()` so we can hold a reference via window.__testAudio
# 2. Override play/pause to dispatch events immediately without real audio data
_AUDIO_MOCK = """
(() => {
    const _playing = new WeakMap();
    const _OrigAudio = window.Audio;

    window.Audio = function(...args) {
        const inst = new _OrigAudio(...args);
        window.__testAudio = inst;
        return inst;
    };
    window.Audio.prototype = _OrigAudio.prototype;

    HTMLAudioElement.prototype.play = function() {
        _playing.set(this, true);
        const self = this;
        self.dispatchEvent(new Event('play'));
        setTimeout(() => self.dispatchEvent(new Event('playing')), 20);
        return Promise.resolve();
    };

    HTMLAudioElement.prototype.pause = function() {
        _playing.delete(this);
        this.dispatchEvent(new Event('pause'));
    };

    try {
        Object.defineProperty(HTMLAudioElement.prototype, 'paused', {
            get: function() { return !_playing.has(this); },
            configurable: true,
        });
    } catch (_) {}
})();
"""


_SUPPRESS_AUDIO_ERROR = """
(() => {
    // Block the 'error' listener that views-routing.js binds in showAudioPlayer:
    //   audio.addEventListener('error', () => { _teardownAudio(); showAudioUnavailable(); });
    // Without this, the empty / 404 audio body fires 'error' during page setup,
    // tears down the audio bar UI, and interaction tests (speed/play/seek/...)
    // hit timeouts waiting for the now-gone .audio-* controls.
    const origAdd = HTMLAudioElement.prototype.addEventListener;
    HTMLAudioElement.prototype.addEventListener = function(type, listener, opts) {
        if (type === 'error') return;
        return origAdd.call(this, type, listener, opts);
    };
})();
"""


def _open(browser):
    ctx = browser.new_context(viewport=PHONE)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(_AUDIO_MOCK)
    ctx.add_init_script(_SUPPRESS_AUDIO_ERROR)
    page = ctx.new_page()
    # Block audio file requests so the player initialises without network
    page.route("**/data/audio/**", lambda r: r.fulfill(status=200, body=b"", content_type="audio/mpeg"))
    page.goto(f"{BASE}/gen/1")
    page.wait_for_selector("article.chapter-text .verse")
    page.wait_for_timeout(200)
    return ctx, page


# ── 배속 ──────────────────────────────────────────────────────────────────────

def test_speed_btn_cycles_rates(browser):
    """시트의 재생 속도 칸을 누를 때마다 1× → 1.25× → 1.5× → 1×, 큰 글자와 aria-label이 바뀐다(설계 continuous-audio §4)."""
    ctx, page = _open(browser)
    try:
        open_player_sheet(page)
        btn = page.locator(".audio-sheet-speed")
        value = btn.locator(".audio-sheet-speed-value")
        assert value.text_content().strip() == "1×"
        assert btn.get_attribute("aria-label") == "재생 속도 1배속"

        btn.click()
        page.wait_for_timeout(100)
        assert value.text_content().strip() == "1.25×"
        assert btn.get_attribute("aria-label") == "재생 속도 1.25배속"

        btn.click()
        page.wait_for_timeout(100)
        assert value.text_content().strip() == "1.5×"

        btn.click()
        page.wait_for_timeout(100)
        assert value.text_content().strip() == "1×"
        assert page.evaluate("() => window.__testAudio.playbackRate") == 1
    finally:
        ctx.close()


# ── 재생 / 일시정지 ───────────────────────────────────────────────────────────

def test_play_btn_click_triggers_play(browser):
    """재생 버튼 첫 클릭 → 'playing' 이벤트 발화 → aria-label='일시정지', pause 아이콘."""
    ctx, page = _open(browser)
    try:
        play_btn = page.locator(".audio-play-btn")
        assert play_btn.get_attribute("aria-label") == "재생"

        play_btn.click()
        page.wait_for_selector(".audio-icon-pause", timeout=2_000)
        assert play_btn.get_attribute("aria-label") == "일시정지"
    finally:
        ctx.close()


def test_pause_btn_click_triggers_pause(browser):
    """재생 후 다시 클릭 → 'pause' 이벤트 → aria-label='재생', play 아이콘 복원."""
    ctx, page = _open(browser)
    try:
        play_btn = page.locator(".audio-play-btn")

        play_btn.click()
        page.wait_for_selector(".audio-icon-pause", timeout=2_000)

        play_btn.click()
        page.wait_for_selector(".audio-icon-play", timeout=2_000)
        assert play_btn.get_attribute("aria-label") == "재생"
    finally:
        ctx.close()


def test_sheet_play_btn_toggles(browser):
    """시트의 큰 재생 단추: 누르면 재생하고 이름이 「일시정지」로, 다시 누르면 멈추고 「재생」으로 바뀐다(설계 continuous-audio §4)."""
    ctx, page = _open(browser)
    try:
        open_player_sheet(page)
        btn = page.locator(".audio-sheet-play")
        expect(btn).to_have_attribute("aria-label", "재생")

        btn.click()
        expect(btn).to_have_attribute("aria-label", "일시정지")
        expect(btn.locator(".audio-icon-pause")).to_have_count(1)

        btn.click()
        expect(btn).to_have_attribute("aria-label", "재생")
        expect(btn.locator(".audio-icon-play")).to_have_count(1)
    finally:
        ctx.close()


_GLYPHS = """(sel) => { const box = document.querySelector(sel + ' > span'), btn = box.parentElement.getBoundingClientRect();
  return [...box.querySelectorAll('svg')].filter((s) => s.checkVisibility()).map((s) => { const r = s.getBoundingClientRect();
    return [s.getAttribute('class'), Math.abs(r.left + r.width / 2 - btn.left - btn.width / 2) < 1 &&
      Math.abs(r.top + r.height / 2 - btn.top - btn.height / 2) < 1 && r.width > 12 && r.width < btn.width * 0.7]; }); }"""


@pytest.mark.parametrize("font", ["16", "24"])
def test_재생_단추는_상태마다_그림_하나를_원의_가운데에_보인다(browser, font):
    """재생과 일시정지의 그림이 단추 안에 함께 있고 클래스가 하나만 보인다. 기다리는 동안에는 둘 다 없이 도는 원이다(ADR-108 §2, 이슈 #1204).
    바와 시트가 같고, 가장 큰 글자에서도 그림이 원 안에 있다."""
    ctx, page = _open(browser)
    try:
        page.evaluate("(size) => { document.documentElement.style.fontSize = `${size}px`; }", font)
        for selector in (".audio-play-btn", ".audio-sheet-play"):
            if selector == ".audio-sheet-play":
                open_player_sheet(page)
                page.wait_for_function("() => !document.getElementById('audio-sheet').getAnimations({ subtree: true }).some((a) => a.playState === 'running')")
            for state, shown in (("play", [["play-glyph-play", True]]), ("pause", [["play-glyph-pause", True]]), ("loading", [])):
                page.evaluate("([sel, state]) => { document.querySelector(sel + ' > span').className = `audio-icon-${state}`; }", [selector, state])
                assert page.evaluate(_GLYPHS, selector) == shown, (selector, state)
    finally:
        ctx.close()


# ── seek ──────────────────────────────────────────────────────────────────────


def test_seek_via_progress_input(browser):
    """시트의 재생 위치 막대 값 변경 → 'input' 이벤트 → audio.currentTime 업데이트."""
    ctx, page = _open(browser)
    try:
        open_player_sheet(page)
        page.evaluate("""() => {
            const audio = window.__testAudio;
            if (!audio) return;
            Object.defineProperty(audio, 'duration', { get: () => 300, configurable: true });
        }""")

        page.evaluate("""() => {
            const progress = document.querySelector('.audio-sheet-progress');
            progress.max = '300';
            progress.value = '60';
            progress.dispatchEvent(new Event('input', { bubbles: true }));
        }""")
        page.wait_for_timeout(100)

        current = page.evaluate("""() => {
            const audio = window.__testAudio;
            return audio ? audio.currentTime : null;
        }""")
        assert current == 60, f"audio.currentTime should be 60, got {current}"
    finally:
        ctx.close()


# ── 위치 저장 (pause) ─────────────────────────────────────────────────────────

def test_pause_saves_audio_position_at_once(browser):
    """멈추면 1초 타이머를 기다리지 않고 바로 위치를 저장한다. 멈추고 곧 앱을 떠나면 자동 업데이트가 화면을 다시 불러와 타이머가
    사라질 수 있다(ADR-067 §2, 코드 리뷰 2026-12-03)."""
    ctx, page = _open(browser)
    try:
        raw = page.evaluate("""() => {
            const audio = window.__testAudio;
            if (!audio) return null;
            Object.defineProperty(audio, 'currentTime', { value: 42, configurable: true });
            Object.defineProperty(audio, 'ended', { get: () => false, configurable: true });
            audio.dispatchEvent(new Event('pause'));
            return localStorage.getItem('bible-audio-pos');
        }""")
        import json
        assert raw, "bible-audio-pos should be saved as soon as the audio pauses"
        assert json.loads(raw)["time"] == 42
    finally:
        ctx.close()


def test_seek_while_paused_saves_audio_position_at_once(browser):
    """멈춘 채 시트의 재생 위치 막대를 옮기면 옮긴 자리를 바로 저장한다(ADR-067 §2, 코드 리뷰 2026-12-03). 재생 중에는 1초 타이머가
    맡는다."""
    ctx, page = _open(browser)
    try:
        open_player_sheet(page)
        saved = page.evaluate("""() => {
            const audio = window.__testAudio;
            const bar = document.querySelector('.audio-sheet-progress');
            if (!audio || !bar) return null;
            let paused = true;
            Object.defineProperty(audio, 'paused', { get: () => paused, configurable: true });
            Object.defineProperty(audio, 'currentTime', { value: 77, writable: true, configurable: true });
            Object.defineProperty(audio, 'ended', { get: () => false, configurable: true });
            bar.dispatchEvent(new Event('change'));
            const whilePaused = localStorage.getItem('bible-audio-pos');
            localStorage.removeItem('bible-audio-pos');
            paused = false;
            bar.dispatchEvent(new Event('change'));
            return [whilePaused, localStorage.getItem('bible-audio-pos')];
        }""")
        import json
        assert saved and saved[0], "a seek while paused should be saved at once"
        assert json.loads(saved[0])["time"] == 77
        assert saved[1] is None, "a seek while playing is left to the timer"
    finally:
        ctx.close()


# ── 위치 저장 (timeupdate) ────────────────────────────────────────────────────

def test_timeupdate_saves_audio_position(browser):
    """timeupdate 이벤트 발화 후 1초 → bible-audio-pos에 현재 위치 저장."""
    ctx, page = _open(browser)
    try:
        page.evaluate("""() => {
            const audio = window.__testAudio;
            if (!audio) return;
            Object.defineProperty(audio, 'currentTime', { value: 42, configurable: true });
            Object.defineProperty(audio, 'ended', { get: () => false, configurable: true });
            audio.dispatchEvent(new Event('timeupdate'));
        }""")
        page.wait_for_timeout(1_200)  # debounce 1s + buffer

        raw = page.evaluate("() => localStorage.getItem('bible-audio-pos')")
        import json
        assert raw, "bible-audio-pos should be saved after timeupdate"
        pos = json.loads(raw)
        assert pos["time"] == 42
        assert pos["bookId"] == "gen"
        assert pos["chapter"] == 1
    finally:
        ctx.close()


# ── 종료 시 위치 제거 (ended) ─────────────────────────────────────────────────

def test_ended_clears_audio_position(browser):
    """`ended` 이벤트가 오면 `bible-audio-pos`를 지운다. 연속 재생은 끈다(ADR-073 §1). 다음 장으로 넘어가는 일은
    test_audio_continuous.py가 본다."""
    ctx, page = _open(browser)
    try:
        page.evaluate("""() => {
            localStorage.setItem('bible-audio-continuous', '0');
            localStorage.setItem('bible-audio-pos',
                JSON.stringify({ bookId: 'gen', chapter: 1, time: 100 }));
        }""")

        page.evaluate("""() => {
            const audio = window.__testAudio;
            if (audio) audio.dispatchEvent(new Event('ended'));
        }""")
        page.wait_for_timeout(200)

        saved = page.evaluate("() => localStorage.getItem('bible-audio-pos')")
        assert saved is None, "bible-audio-pos should be removed after 'ended' event"
    finally:
        ctx.close()
