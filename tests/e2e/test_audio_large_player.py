"""E2E: 큰 화면의 플레이어(ADR-100 §2-§8).

큰 화면에는 오디오 바가 없고, 제목 줄 왼쪽 끝의 헤드폰 단추가 플레이어(#audio-sheet)를 보이고 숨긴다.

  - 처음에는 떠 있는 한 줄짜리 바가 화면 아래 가운데에 있고, 포커스를 가져가지 않는다. 이름 있는 영역이다
  - 헤드폰 단추로 숨기고 보인다. 숨겨도 재생은 이어 가고, 숨긴 상태는 다른 장과 다시 연 앱에서도 지킨다
  - Esc와 숨기기 단추는 플레이어를 숨기고 포커스를 헤드폰 단추로 보낸다
  - 다른 장으로 가도 떠 있고, 장 화면을 떠나면 헤드폰 단추와 함께 사라진다
  - PC는 손잡이를 누르거나 오른쪽 끝에 끌어 놓으면 붙는다. 붙으면 두 열이 되고, 북마크 패널은 그 아래에 선다. 끌어 떼면 떠 있는 바다
  - 끌어 옮긴 자리를 기억하고 창 안에 둔다. 손잡이의 화살표 키로도 옮긴다
  - 태블릿은 손잡이를 누르면 위와 아래를 오가고 붙지 않는다
  - 타이머 고르기는 바 위의 팝오버다
  - 창이 작은 화면이 되면 플레이어를 닫고 바가 돌아온다. 다시 커지면 플레이어가 돌아온다
  - 재생한 장이면 제목 줄 아래 선이 재생 위치를 보인다
  - mp3를 불러오지 못하면 헤드폰 단추를 빼고 안내를 처음 자리에 띄운다
  - 떠 있는 바는 왼쪽이나 오른쪽에 둔 패널(ADR-104) 밑으로 들어가지 않는다. 처음 자리는 읽기 칸의 가운데에 읽기 칸보다 넓지 않고, 옮긴 자리는
    패널 옆으로 비켰다가 패널이 닫히면 돌아간다(#1144)
  - 헤드폰 단추는 플레이어가 보이는 동안에도 둘레에 바탕을 그리지 않는다(#1144)

오디오 파일 없이 시험하려고 `test_audio.py`의 가짜 오디오(`_STUB_AUDIO`)를 쓴다.
"""

import json

from playwright.sync_api import expect

from .test_audio import BASE, UNAVAILABLE_NOTICE, _STUB_AUDIO

PC = {"width": 1280, "height": 800}
TABLET = {"width": 820, "height": 1180}
SHEET = "#audio-sheet"
HEADPHONE = "#page-title .title-audio-btn"
MOVE = "#audio-sheet-move"

# Cleared once for the context, not on every load: a test reloads to see what the device remembers.
_CLEAR_ONCE = "if (!localStorage.getItem('e2e-cleared')) { localStorage.clear(); localStorage.setItem('e2e-cleared', '1'); }"

_BOX = """(s) => { const r = document.querySelector(s).getBoundingClientRect();
  return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; }"""


def _open(browser, *, viewport=PC, touch=False, path="gen/1", stub=True, sides=None):
    kw = {"service_workers": "block", "viewport": viewport}
    if touch:
        kw.update(is_mobile=True, has_touch=True)
    ctx = browser.new_context(**kw)
    ctx.add_init_script(_CLEAR_ONCE)
    if sides is not None:
        # Where each panel stands (ADR-104 §6), set once with the clearing above.
        ctx.add_init_script(f"if (!sessionStorage.getItem('e2e-sides')) {{ localStorage.setItem('bible-panel-sides', "
                            f"{json.dumps(json.dumps(sides))}); sessionStorage.setItem('e2e-sides', '1'); }}")
    if stub:
        ctx.add_init_script(_STUB_AUDIO)
    page = ctx.new_page()
    page.route("**/data/audio/**", lambda route: route.fulfill(status=404))
    page.goto(f"{BASE}/{path}")
    page.wait_for_selector("article.chapter-text .verse")
    if stub:
        page.wait_for_selector(f"{SHEET}:not([hidden])")
        page.wait_for_timeout(400)   # the fade-in ends
    return ctx, page


def _box(page, selector):
    return page.evaluate(_BOX, selector)


def _prefs(page):
    return json.loads(page.evaluate("() => localStorage.getItem('bible-audio-player') || 'null'") or "null")


def _bar_bottom(page):
    return page.evaluate("() => document.getElementById('sticky-group').getBoundingClientRect().bottom")


def _drag(page, selector, to_x, to_y):
    box = _box(page, selector)
    x, y = box["left"] + box["width"] / 2, box["top"] + box["height"] / 2
    page.mouse.move(x, y)
    page.mouse.down()
    page.mouse.move(to_x, to_y, steps=8)
    page.mouse.up()
    page.wait_for_timeout(300)


def test_큰_화면은_바_대신_제목_줄의_헤드폰_단추와_떠_있는_플레이어다(browser):
    ctx, page = _open(browser)
    assert page.evaluate("() => getComputedStyle(document.getElementById('audio-bar')).display") == "none"
    headphone = page.locator(HEADPHONE)
    expect(headphone).to_be_visible()
    expect(headphone).to_have_attribute("aria-label", "플레이어")
    expect(headphone).to_have_attribute("aria-expanded", "true")
    assert page.evaluate("() => document.getElementById('page-title').firstElementChild.matches('.title-audio-btn')")
    assert abs(_box(page, HEADPHONE)["left"] - 24) < 1, "the title row's left end (ADR-097 §2)"
    sheet = page.locator(SHEET)
    expect(sheet).to_have_attribute("data-place", "float")
    expect(sheet).to_have_attribute("role", "region")
    expect(sheet).to_have_attribute("aria-label", "오디오 플레이어")
    box = _box(page, SHEET)
    assert abs(box["bottom"] - (PC["height"] - 12)) < 1, box
    assert abs((box["left"] + box["right"]) / 2 - PC["width"] / 2) < 1, box
    assert box["height"] < 70, "one line"
    assert not page.evaluate("() => document.getElementById('audio-sheet').contains(document.activeElement)"), \
        "the player shown with a chapter takes no focus"
    # One row: move, previous, play, next, the times and the position, the speed, the timer, hide.
    order = page.evaluate("""() => ['#audio-sheet-move', '.audio-sheet-prev', '.audio-sheet-play', '.audio-sheet-next',
      '.audio-sheet-elapsed', '.audio-sheet-progress', '.audio-sheet-duration', '.audio-sheet-speed', '.audio-sheet-timer',
      '#audio-sheet-close'].map((s) => document.querySelector('#audio-sheet ' + s).getBoundingClientRect().left)""")
    assert order == sorted(order), order
    expect(page.locator("#audio-sheet-close")).to_have_attribute("aria-label", "플레이어 숨기기")
    play = page.evaluate("""() => { const b = document.querySelector('#audio-sheet .audio-sheet-play'), r = b.getBoundingClientRect();
      return [r.width, r.width - 2 * parseFloat(getComputedStyle(b).paddingLeft)]; }""")
    assert play == [44, 40], play
    ctx.close()


def test_헤드폰_단추로_숨기고_보이며_숨겨도_재생은_이어_간다(browser):
    ctx, page = _open(browser)
    page.evaluate("""() => {
      const a = window.__audio;
      window.__pauses = 0;
      Object.defineProperty(a, 'paused', { get: () => false, configurable: true });
      a.pause = () => { window.__pauses++; };
      a.dispatchEvent(new Event('play'));
    }""")
    page.locator(HEADPHONE).click()
    page.wait_for_selector(SHEET, state="hidden")
    expect(page.locator(HEADPHONE)).to_have_attribute("aria-expanded", "false")
    assert page.evaluate("() => window.__pauses") == 0, "hiding the player must not pause it"
    assert _prefs(page)["hidden"] is True
    page.locator(HEADPHONE).click()
    page.wait_for_selector(f"{SHEET}:not([hidden])")
    expect(page.locator(HEADPHONE)).to_have_attribute("aria-expanded", "true")
    assert page.evaluate("() => document.activeElement.matches('.title-audio-btn')"), "focus stays on the button"
    assert _prefs(page)["hidden"] is False
    ctx.close()


def test_숨긴_상태는_다른_장과_다시_연_앱에서도_지킨다(browser):
    ctx, page = _open(browser)
    page.locator(HEADPHONE).click()
    page.wait_for_selector(SHEET, state="hidden")
    page.evaluate("() => navigate('/gen/2')")
    page.wait_for_function("() => document.title.startsWith('창세기 2장')")
    page.wait_for_timeout(300)
    assert page.locator(SHEET).is_hidden()
    expect(page.locator(HEADPHONE)).to_have_attribute("aria-expanded", "false")
    page.reload()
    page.wait_for_selector("article.chapter-text .verse")
    page.wait_for_selector(HEADPHONE)
    page.wait_for_timeout(300)
    assert page.locator(SHEET).is_hidden()
    ctx.close()


def test_Esc와_숨기기_단추는_플레이어를_숨기고_포커스를_헤드폰_단추로_보낸다(browser):
    ctx, page = _open(browser)
    page.locator("#audio-sheet .audio-sheet-next").focus()
    page.keyboard.press("Escape")
    page.wait_for_selector(SHEET, state="hidden")
    assert page.evaluate("() => document.activeElement.matches('.title-audio-btn')")
    page.locator(HEADPHONE).click()
    page.wait_for_selector(f"{SHEET}:not([hidden])")
    page.locator("#audio-sheet-close").click()
    page.wait_for_selector(SHEET, state="hidden")
    assert page.evaluate("() => document.activeElement.matches('.title-audio-btn')")
    ctx.close()


def test_Esc는_열린_타이머_고르기를_먼저_접는다(browser):
    ctx, page = _open(browser)
    page.locator("#audio-sheet .audio-sheet-timer").click()
    expect(page.locator(".audio-timer-picker")).to_be_visible()
    page.keyboard.press("Escape")
    expect(page.locator(".audio-timer-picker")).to_be_hidden()
    assert page.locator(SHEET).is_visible()
    ctx.close()


def test_다른_장으로_가도_떠_있고_장_화면을_떠나면_사라진다(browser):
    ctx, page = _open(browser)
    # 큰 화면에는 장 끝의 링크가 없고 제목 줄의 ›로 간다(ADR-099 §1)
    page.locator('#page-title .title-step[data-dir="next"]').click()
    page.wait_for_function("() => location.pathname === '/gen/2'")
    page.wait_for_selector("article.chapter-text .verse")
    page.wait_for_timeout(300)
    assert page.locator(SHEET).is_visible(), "the player stays over the next chapter"
    expect(page.locator("#audio-sheet-title")).to_have_text("창세기 2장")
    expect(page.locator(HEADPHONE)).to_have_count(1)
    page.evaluate("() => navigate('/')")
    page.wait_for_selector(SHEET, state="hidden")
    expect(page.locator(HEADPHONE)).to_have_count(0)
    assert _prefs(page) is None or _prefs(page)["hidden"] is False, "leaving the chapter is not hiding it"
    ctx.close()


def test_PC는_손잡이를_누르면_오른쪽에_붙고_북마크_패널은_그_아래에_선다(browser):
    ctx, page = _open(browser)
    move = page.locator(MOVE)
    expect(move).to_have_attribute("aria-label", "플레이어를 오른쪽에 붙이기")
    move.click()
    expect(page.locator(SHEET)).to_have_attribute("data-place", "dock")
    expect(move).to_have_attribute("aria-label", "플레이어 떼기")
    expect(page.locator("#a11y-announce")).to_have_text("플레이어를 오른쪽에 붙였습니다.")
    page.wait_for_timeout(400)   # the slide-in ends
    assert page.evaluate("() => document.documentElement.classList.contains('side-docked')"), "two columns at 1280px"
    player = _box(page, SHEET)
    # Where the right panels stand (ADR-097 §4, ADR-104 §3): at 1280px the reading column, 16px and the panel stand in the middle as one.
    edge = page.evaluate("() => parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--two-col-panel-right'))")
    assert edge >= 12 and abs(player["right"] - (PC["width"] - edge)) < 1, (player, edge)
    assert abs(player["top"] - (_bar_bottom(page) + 12)) < 2, player
    assert _prefs(page)["docked"] is True
    # The bookmark panel stands under it; neither closes the other (ADR-100 §6).
    page.locator(".title-bookmark-btn").click()
    page.wait_for_selector("#bookmark-drawer:not([hidden])")
    page.wait_for_timeout(400)
    assert page.locator(SHEET).is_visible()
    drawer = _box(page, "#bookmark-drawer")
    assert abs(drawer["top"] - (player["bottom"] + 12)) < 2, (drawer, player)
    move.click()
    expect(page.locator(SHEET)).to_have_attribute("data-place", "float")
    page.wait_for_timeout(300)
    assert page.locator("#bookmark-drawer").is_visible()
    # Floating beside the docked bookmark panel, its first place is the left column's centre.
    app = _box(page, "#app")
    left_col = (app["left"] + app["right"]) / 2
    box = _box(page, SHEET)
    assert abs((box["left"] + box["right"]) / 2 - left_col) < 2, (box, left_col)
    ctx.close()


def test_PC는_오른쪽_끝으로_끌어_놓으면_붙고_끌어_떼면_떠_있는_바다(browser):
    ctx, page = _open(browser)
    _drag(page, MOVE, PC["width"] - 20, 400)
    expect(page.locator(SHEET)).to_have_attribute("data-place", "dock")
    page.wait_for_timeout(300)
    _drag(page, MOVE, 400, 500)
    expect(page.locator(SHEET)).to_have_attribute("data-place", "float")
    expect(page.locator(SHEET)).to_have_attribute("data-at", "free")
    handle = _box(page, MOVE)
    assert abs((handle["left"] + handle["right"]) / 2 - 400) < 4 and abs((handle["top"] + handle["bottom"]) / 2 - 500) < 4, \
        ("the handle stays under the pointer", handle)
    assert _prefs(page)["docked"] is False
    ctx.close()


def test_끌어_옮긴_자리를_기억하고_창_안에_둔다(browser):
    ctx, page = _open(browser)
    before = _box(page, SHEET)
    handle = _box(page, MOVE)
    dx, dy = 300 - (handle["left"] + handle["width"] / 2), 300 - (handle["top"] + handle["height"] / 2)
    _drag(page, MOVE, 300, 300)
    moved = _box(page, SHEET)
    assert abs(moved["left"] - (before["left"] + dx)) < 2 and abs(moved["top"] - (before["top"] + dy)) < 2, (before, moved)
    page.reload()
    page.wait_for_selector(f"{SHEET}:not([hidden])")
    page.wait_for_timeout(400)
    again = _box(page, SHEET)
    assert abs(again["left"] - moved["left"]) < 2 and abs(again["top"] - moved["top"]) < 2, (moved, again)
    # Dragged past the window's edge, it stays inside, under the top bar and the title row.
    _drag(page, MOVE, 5, 5)
    box = _box(page, SHEET)
    assert box["left"] >= 12 - 0.5 and box["top"] >= _bar_bottom(page) + 12 - 0.5, box
    page.set_viewport_size({"width": 900, "height": 700})
    page.wait_for_timeout(300)
    box = _box(page, SHEET)
    assert box["right"] <= 900 - 12 + 0.5 and box["bottom"] <= 700 - 12 + 0.5, box
    ctx.close()


def test_손잡이의_화살표_키로_옮긴다(browser):
    ctx, page = _open(browser)
    before = _box(page, SHEET)
    page.locator(MOVE).focus()
    page.keyboard.press("ArrowUp")
    page.keyboard.press("ArrowLeft")
    after = _box(page, SHEET)
    assert abs(after["top"] - (before["top"] - 32)) < 1 and abs(after["left"] - (before["left"] - 32)) < 1, (before, after)
    assert page.evaluate("() => document.activeElement.id") == "audio-sheet-move"
    ctx.close()


def test_태블릿은_손잡이를_누르면_위와_아래를_오가고_붙지_않는다(browser):
    ctx, page = _open(browser, viewport=TABLET, touch=True)
    assert page.evaluate("() => matchMedia('(hover: none) and (pointer: coarse)').matches"), "precondition: touch input"
    move = page.locator(MOVE)
    expect(move).to_have_attribute("aria-label", "플레이어를 위로 옮기기")
    move.tap()
    expect(page.locator(SHEET)).to_have_attribute("data-at", "top")
    assert abs(_box(page, SHEET)["top"] - (_bar_bottom(page) + 12)) < 2
    expect(move).to_have_attribute("aria-label", "플레이어를 아래로 옮기기")
    expect(page.locator("#a11y-announce")).to_have_text("플레이어를 위로 옮겼습니다.")
    move.tap()
    expect(page.locator(SHEET)).not_to_have_attribute("data-at", "top")
    assert abs(_box(page, SHEET)["bottom"] - (TABLET["height"] - 12)) < 1
    expect(page.locator(SHEET)).to_have_attribute("data-place", "float")
    assert _prefs(page)["docked"] is False
    ctx.close()


def test_타이머_고르기는_바_위에_열린다(browser):
    ctx, page = _open(browser)
    page.locator("#audio-sheet .audio-sheet-timer").click()
    picker = page.locator(".audio-timer-picker")
    expect(picker).to_be_visible()
    assert _box(page, ".audio-timer-picker")["bottom"] <= _box(page, SHEET)["top"], "above the bar"
    assert page.locator("#audio-sheet .audio-sheet-speed").is_visible(), "the bar keeps its row"
    page.locator("#audio-sheet .audio-timer-choice[data-minutes='30']").click()
    expect(picker).to_be_hidden()
    expect(page.locator("#audio-sheet .audio-sheet-timer-value")).to_have_text("30:00")
    expect(page.locator("#audio-sheet .audio-sheet-timer-value")).to_be_visible()
    ctx.close()


def test_창이_작은_화면이_되면_바가_돌아오고_다시_커지면_플레이어가_돌아온다(browser):
    ctx, page = _open(browser)
    page.set_viewport_size({"width": 390, "height": 844})
    page.wait_for_selector(SHEET, state="hidden")
    page.wait_for_selector("#audio-bar .audio-open-btn", state="visible")
    expect(page.locator(SHEET)).to_have_attribute("role", "dialog")
    page.set_viewport_size(PC)
    page.wait_for_selector(f"{SHEET}:not([hidden])")
    expect(page.locator(SHEET)).to_have_attribute("data-place", "float")
    expect(page.locator(SHEET)).to_have_attribute("role", "region")
    ctx.close()


def test_재생한_장이면_제목_줄_아래_선이_재생_위치를_보인다(browser):
    ctx, page = _open(browser)
    assert not page.evaluate("() => document.getElementById('page-title').classList.contains('audio-started')")
    page.evaluate("""() => {
      Object.defineProperty(window.__audio, 'currentTime', { value: 50, writable: true, configurable: true });
      window.__audio.dispatchEvent(new Event('timeupdate'));
    }""")
    assert page.evaluate("() => document.getElementById('page-title').classList.contains('audio-started')")
    width = page.evaluate("() => parseFloat(getComputedStyle(document.getElementById('page-title'), '::after').width)")
    title = _box(page, "#page-title")
    assert abs(width - title["width"] / 2) < 2, (width, title)
    page.locator(HEADPHONE).click()
    page.wait_for_selector(SHEET, state="hidden")
    assert page.evaluate("() => document.getElementById('page-title').classList.contains('audio-started')"), \
        "the line stays while the player is hidden"
    ctx.close()


def test_mp3를_불러오지_못하면_헤드폰_단추를_빼고_안내를_처음_자리에_띄운다(browser):
    ctx, page = _open(browser, stub=False)
    page.wait_for_selector(f"#audio-bar .audio-unavailable:has-text('{UNAVAILABLE_NOTICE}')")
    expect(page.locator(HEADPHONE)).to_have_count(0)
    # 처음에 연 플레이어는 mp3를 받지 못하면 밀려 나가며 닫힌다(0.4초쯤). 안내가 그보다 먼저 뜰 수 있어 닫히기를 기다린다
    expect(page.locator(SHEET)).to_be_hidden()
    bar = _box(page, "#audio-bar")
    assert bar["width"] > 0 and abs(bar["bottom"] - (PC["height"] - 12)) < 1, bar
    assert abs((bar["left"] + bar["right"]) / 2 - PC["width"] / 2) < 1, bar
    ctx.close()


def test_떠_있는_바의_Tab_차례는_보이는_차례와_같다(browser):
    """WCAG 2.4.3, 1.3.2: 손잡이, 앞 장, 재생, 다음 장, 재생 위치, 재생 속도, 타이머, 숨기기. 붙이면 시트의 차례로 돌아간다."""
    ctx, page = _open(browser)
    order = """() => [...document.querySelectorAll('#audio-sheet button, #audio-sheet input')]
      .filter((e) => e.getClientRects().length).map((e) => e.id || e.className.split(' ')[0])"""
    float_order = ["audio-sheet-move", "audio-sheet-prev", "audio-sheet-play", "audio-sheet-next", "audio-sheet-progress",
                   "audio-sheet-speed", "audio-sheet-timer", "audio-sheet-close"]
    assert page.evaluate(order) == float_order
    lefts = page.evaluate("""(ids) => ids.map((c) => document.querySelector('#audio-sheet #' + c + ', #audio-sheet .' + c)
      .getBoundingClientRect().left)""", float_order)
    assert lefts == sorted(lefts), lefts
    page.locator(MOVE).click()
    expect(page.locator(SHEET)).to_have_attribute("data-place", "dock")
    assert page.evaluate(order) == ["audio-sheet-move", "audio-sheet-close", "audio-sheet-progress", "audio-sheet-prev",
                                    "audio-sheet-play", "audio-sheet-next", "audio-sheet-speed", "audio-sheet-timer"]
    ctx.close()


def test_헤드폰_단추의_포커스는_장을_다시_그려도_남는다(browser):
    """숨긴 채 재생하다 소리를 따라 다음 장으로 넘어가면 제목 줄을 다시 그린다. 포커스는 새 헤드폰 단추로 간다(WCAG 2.4.3)."""
    ctx, page = _open(browser)
    page.locator(HEADPHONE).click()
    page.wait_for_selector(SHEET, state="hidden")
    assert page.evaluate("() => document.activeElement.matches('.title-audio-btn')")
    page.evaluate("() => window.__audio.dispatchEvent(new Event('ended'))")
    page.wait_for_function("() => location.pathname === '/gen/2'")
    page.wait_for_selector("article.chapter-text .verse")
    page.wait_for_timeout(300)
    assert page.evaluate("() => document.activeElement.matches('.title-audio-btn') && document.activeElement.isConnected")
    ctx.close()


def test_두_열이_아닌_창의_북마크_팝오버는_바를_옮기지_않는다(browser):
    """창 1000px에서 북마크 목록은 목록 단추 아래의 팝오버다(ADR-105 §5, #1147). 팝오버는 화면을 옮기지 않으므로 바도 제자리에 있고,
    팝오버와 겹치지 않는다. (예전에는 떠 있는 오른쪽 패널이라 바가 남은 폭으로 비켰다, ADR-100 §4. 1180px 아래의 장 화면에는 이제 떠 있는
    오른쪽 패널이 없다: 인용된 구절은 시트, 설정과 글자는 팝오버다.)"""
    ctx, page = _open(browser, viewport={"width": 1000, "height": 800})
    before = _box(page, SHEET)
    page.locator(".title-bookmark-btn").click()
    page.wait_for_selector("#bookmark-drawer[data-side-mode='popover']:not([hidden])")
    page.wait_for_timeout(400)
    bar, drawer = _box(page, SHEET), _box(page, "#bookmark-drawer")
    assert bar == before, (before, bar)
    assert bar["top"] >= drawer["bottom"] or bar["right"] <= drawer["left"], (bar, drawer)
    assert page.locator(SHEET).is_visible()
    ctx.close()


def test_타이머_고르기의_바탕은_플레이어의_바탕이다(browser):
    ctx, page = _open(browser)
    page.locator("#audio-sheet .audio-sheet-timer").click()
    colours = page.evaluate("""() => [getComputedStyle(document.querySelector('.audio-timer-picker')).backgroundColor,
      getComputedStyle(document.getElementById('audio-sheet')).backgroundColor]""")
    assert colours[0] == colours[1] and colours[0] != "rgba(0, 0, 0, 0)", colours
    ctx.close()


def test_작은_화면이_되면_플레이어_안의_포커스는_바의_열기_단추로_간다(browser):
    ctx, page = _open(browser)
    page.locator("#audio-sheet .audio-sheet-next").focus()
    page.set_viewport_size({"width": 390, "height": 844})
    page.wait_for_selector(SHEET, state="hidden")
    assert page.evaluate("() => document.activeElement.matches('#audio-bar .audio-open-btn')"), \
        page.evaluate("() => document.activeElement.outerHTML.slice(0, 80)")
    ctx.close()


_MOTION = """() => { const s = document.getElementById('audio-sheet'); const cs = getComputedStyle(s);
  const props = s.getAnimations().flatMap(a => a.effect.getKeyframes().flatMap(k => Object.keys(k)))
    .filter(k => !['offset', 'computedOffset', 'easing', 'composite'].includes(k));
  return { name: cs.animationName, duration: cs.animationDuration, easing: cs.animationTimingFunction,
    pointer: cs.pointerEvents, closing: s.classList.contains('audio-sheet-closing'), hidden: s.hidden, inert: s.inert, props: [...new Set(props)] }; }"""


def test_나타나고_사라지는_움직임은_transform과_opacity만_쓴다(browser):
    """나타날 때는 --duration-base(0.25초)와 감속 곡선, 사라질 때는 --duration-slow(0.4초)다(사용자 결정 2026-12-23). 사라지는 동안 누를 수 없고, 그사이 다시 열면 멈추지 않고 보인다(ADR-100 §9)."""
    ctx, page = _open(browser)
    page.locator(HEADPHONE).click()
    page.locator(HEADPHONE).click()
    shown = page.evaluate(_MOTION)
    assert shown["name"] == "player-float-in" and shown["duration"] == "0.25s", shown
    assert shown["easing"] == "cubic-bezier(0, 0, 0.58, 1)", shown
    assert sorted(shown["props"]) == ["opacity", "transform"], shown
    page.wait_for_timeout(400)
    page.locator(HEADPHONE).click()
    going = page.evaluate(_MOTION)
    assert going["closing"] and going["name"] == "player-out" and going["duration"] == "0.4s", going
    assert going["pointer"] == "none" and going["inert"] and sorted(going["props"]) == ["opacity", "transform"], going
    page.wait_for_timeout(550)
    assert page.evaluate(_MOTION)["hidden"]
    # Opened again halfway through the closing: it comes back and stays.
    page.locator(HEADPHONE).click()
    page.wait_for_timeout(400)
    page.locator(HEADPHONE).click()
    page.wait_for_timeout(80)
    page.locator(HEADPHONE).click()
    page.wait_for_timeout(500)
    back = page.evaluate(_MOTION)
    assert not back["hidden"] and not back["closing"] and back["pointer"] != "none" and not back["inert"], back
    expect(page.locator(HEADPHONE)).to_have_attribute("aria-expanded", "true")
    ctx.close()


def test_움직임_줄이기에서는_바로_보이고_숨는다(browser):
    ctx, page = _open(browser)
    page.emulate_media(reduced_motion="reduce")
    hidden = page.evaluate(f"() => {{ document.querySelector('{HEADPHONE}').click(); return document.getElementById('audio-sheet').hidden; }}")
    assert hidden, "hidden at once, not after the fallback"
    page.locator(HEADPHONE).click()
    assert page.evaluate(_MOTION)["name"] == "none"
    ctx.close()


def test_끌어_옮긴_자리에서는_움직임을_다시_보이지_않고_붙이면_보인다(browser):
    ctx, page = _open(browser)
    _drag(page, MOVE, 400, 500)
    assert page.evaluate(_MOTION)["name"] == "none", "no fade-in again after the release"
    page.locator(MOVE).click()
    expect(page.locator(SHEET)).to_have_attribute("data-place", "dock")
    # Docked, it moves as the right panels do (DESIGN.md §9): their keyframes and tokens.
    docked = page.evaluate(_MOTION)
    assert docked["name"] == "side-panel-in" and docked["duration"] == "0.25s" and docked["easing"] == "cubic-bezier(0, 0, 0.58, 1)", docked
    page.wait_for_timeout(400)
    page.locator(HEADPHONE).click()
    out = page.evaluate(_MOTION)
    assert out["name"] == "side-panel-out" and out["easing"] == "cubic-bezier(0.4, 0, 0.2, 1)" and out["inert"], out
    ctx.close()


def test_PC에서_붙였다_떼도_읽던_자리는_그대로다(browser):
    """붙이면 본문은 왼쪽 열로 옮겨 가지만 폭을 프레임마다 바꾸지 않고, 보던 절이 화면의 같은 높이에 있다(ADR-100 §6)."""
    ctx, page = _open(browser, path="ps/119")
    page.evaluate("() => window.scrollTo({ top: 3000, behavior: 'instant' })")
    page.wait_for_timeout(300)
    seen = """() => { const v = [...document.querySelectorAll('#app .verse')].find(e => e.getBoundingClientRect().top >= 120);
      return [v.id || v.dataset.verse || v.textContent.slice(0, 20), Math.round(v.getBoundingClientRect().top)]; }"""
    before = page.evaluate(seen)
    page.locator(MOVE).click()
    expect(page.locator(SHEET)).to_have_attribute("data-place", "dock")
    page.wait_for_timeout(400)
    assert page.evaluate(seen) == before
    page.locator(MOVE).click()
    page.wait_for_timeout(400)
    assert page.evaluate(seen) == before
    ctx.close()


_FAIL_MP3 = """() => { const a = window.__audio;
  Object.defineProperty(a, 'error', { get: () => ({ code: 2 }), configurable: true });
  a.dispatchEvent(new Event('error')); }"""


def test_플레이어에_포커스가_있을_때_mp3를_받지_못하면_포커스는_안내로_간다(browser):
    """플레이어와 헤드폰 단추가 사라져도 포커스가 페이지 처음으로 가지 않는다(WCAG 2.4.3, known-issues §117)."""
    ctx, page = _open(browser)
    page.locator("#audio-sheet .audio-sheet-play").focus()
    page.evaluate(_FAIL_MP3)
    page.wait_for_selector("#audio-bar .audio-unavailable")
    page.wait_for_timeout(400)
    assert page.evaluate("() => document.activeElement.matches('#audio-bar .audio-unavailable')")
    ctx.close()


def test_헤드폰_단추를_누른_뒤_본문을_누르면_다음_장이_포커스를_가져가지_않는다(browser):
    ctx, page = _open(browser)
    page.locator(HEADPHONE).focus()
    page.locator("article.chapter-text .verse").first.click()
    page.evaluate("() => window.__audio.dispatchEvent(new Event('ended'))")
    page.wait_for_function("() => location.pathname === '/gen/2'")
    page.wait_for_selector("article.chapter-text .verse")
    page.wait_for_timeout(300)
    assert not page.evaluate("() => document.activeElement.matches('.title-audio-btn')")
    ctx.close()


def test_붙인_플레이어를_숨기면_화면은_플레이어와_함께_돌아온다(browser):
    """오른쪽 패널을 닫을 때처럼, 화면은 플레이어가 미끄러져 나가는 동안 함께 돌아온다(DESIGN.md §9). 다시 보이면 다시 옮겨 간다."""
    ctx, page = _open(browser)
    page.locator(MOVE).click()
    expect(page.locator(SHEET)).to_have_attribute("data-place", "dock")
    page.wait_for_timeout(400)
    state = """() => [document.documentElement.classList.contains('side-docked'),
      document.getElementById('audio-sheet').classList.contains('audio-sheet-closing')]"""
    assert page.evaluate(state) == [True, False]
    page.locator(HEADPHONE).click()
    assert page.evaluate(state) == [False, True], "the screen moves back while the player slides out"
    page.wait_for_timeout(400)
    page.locator(HEADPHONE).click()
    assert page.evaluate(state) == [True, False]
    ctx.close()


def test_PC에_붙인_플레이어가_있어도_장_고르기는_제목_단추_아래에_뜨고_좁아지지_않는다(browser):
    """장 고르기는 큰 화면에서 제목 단추 아래의 팝오버다(ADR-099 §3, 이슈 #1142). 붙인 플레이어(ADR-100 §6) 때문에 좁아지지 않고, 겹치면 그 위에
    뜬다. 팝오버를 닫으면 플레이어의 손잡이를 누를 수 있다."""
    ctx, page = _open(browser)
    page.locator(MOVE).click()
    expect(page.locator(SHEET)).to_have_attribute("data-place", "dock")
    page.wait_for_timeout(400)
    page.click("#page-title .title-picker-btn")
    page.wait_for_selector(".chapter-popover:not([hidden]) .popover-item.current")
    page.wait_for_timeout(450)
    picker, btn = _box(page, ".chapter-popover"), _box(page, "#page-title .title-picker-btn")
    assert abs((picker["left"] + picker["right"]) / 2 - (btn["left"] + btn["right"]) / 2) <= 1, (picker, btn)
    cols = "() => getComputedStyle(document.querySelector('.chapter-popover .popover-grid')).gridTemplateColumns.split(' ').length"
    assert page.evaluate(cols) == 10
    page.keyboard.press("Escape")
    page.wait_for_timeout(450)
    hit = """(s) => { const b = document.querySelector(s), r = b.getBoundingClientRect();
      const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!e && b.contains(e); }"""
    assert page.evaluate(hit, MOVE)
    ctx.close()


_LIST_BTN = "#page-title .title-bookmark-btn"
_DRAWER = "#bookmark-drawer"


def _open_list(page):
    page.click(_LIST_BTN)
    page.wait_for_selector(f"{_DRAWER}:not([hidden])")
    page.wait_for_timeout(450)


def _clear_of_panels(page):
    """The floating bar stands between the docked panels, inside the window (#1144)."""
    bar, drawer = _box(page, SHEET), _box(page, _DRAWER)
    vw = page.evaluate("() => document.documentElement.clientWidth")
    assert bar["left"] >= 12 - 0.5 and bar["right"] <= vw - 12 + 0.5, (bar, vw)
    if page.locator(_DRAWER).is_visible():
        if drawer["right"] < vw / 2:
            assert bar["left"] >= drawer["right"] + 12 - 0.5, (bar, drawer)
        else:
            assert bar["right"] <= drawer["left"] - 12 + 0.5, (bar, drawer)
    return bar


def test_왼쪽에_둔_북마크가_열려도_떠_있는_바는_읽기_칸의_가운데에_읽기_칸보다_넓지_않다(browser):
    """#1144. 1920px(그 자리), 1440px(묶음), 1180px(나란히) 모두 바가 읽기 칸 안이다. 붙였다 떼도 그렇다."""
    for width in (1920, 1440, 1180):
        ctx, page = _open(browser, viewport={"width": width, "height": 900}, path="matt/1", sides={"bookmarks": "left"})
        _open_list(page)
        bar, app = _clear_of_panels(page), _box(page, "#app")
        assert abs((bar["left"] + bar["right"]) / 2 - (app["left"] + app["right"]) / 2) < 2, (width, bar, app)
        assert bar["left"] >= app["left"] - 0.5 and bar["right"] <= app["right"] + 0.5, (width, bar, app)
        page.locator(MOVE).click()
        expect(page.locator(SHEET)).to_have_attribute("data-place", "dock")
        page.wait_for_timeout(450)
        page.locator(MOVE).click()
        expect(page.locator(SHEET)).to_have_attribute("data-place", "float")
        page.wait_for_timeout(450)
        _clear_of_panels(page)
        ctx.close()


def test_옮긴_바는_왼쪽_패널_옆으로_비켰다가_패널이_닫히면_돌아간다(browser):
    """#1144의 보고: 옮긴 자리를 기억한 바를 떼면 그 자리로 돌아가 왼쪽 북마크 밑으로 들어갔다. 패널이 열려 있는 동안만 비키고, 기억한 자리는
    그대로다."""
    ctx, page = _open(browser, viewport={"width": 1440, "height": 900}, path="matt/1", sides={"bookmarks": "left"})
    move = _box(page, MOVE)
    _drag(page, MOVE, move["left"] - 100, move["top"] - 40)
    moved = _box(page, SHEET)
    assert moved["left"] < 400, moved   # where the left panel will stand
    saved = _prefs(page)["at"]
    page.locator(MOVE).click()
    expect(page.locator(SHEET)).to_have_attribute("data-place", "dock")
    page.wait_for_timeout(450)
    _open_list(page)
    page.locator(MOVE).click()
    expect(page.locator(SHEET)).to_have_attribute("data-place", "float")
    page.wait_for_timeout(450)
    assert page.evaluate("() => document.documentElement.dataset.dockLeft || ''") == "bookmarks"
    bar = _clear_of_panels(page)
    assert abs(bar["top"] - moved["top"]) < 1, "only across"
    assert _prefs(page)["at"] == saved, "the moved place is kept"
    # Closing the panel gives the bar its moved place back.
    page.click("#bookmark-drawer-close")
    page.wait_for_selector(f"{_DRAWER}[hidden]", state="attached")
    page.wait_for_timeout(600)
    back = _box(page, SHEET)
    assert abs(back["left"] - moved["left"]) < 1, (back, moved)
    # Opening it again moves the bar aside. Up and down on the handle keep the remembered place across.
    _open_list(page)
    _clear_of_panels(page)
    page.focus(MOVE)
    page.keyboard.press("ArrowUp")
    assert abs(_prefs(page)["at"]["x"] - saved["x"]) < 1e-6, (_prefs(page), saved)
    _clear_of_panels(page)
    # A drag does not take the bar under the panel either.
    move = _box(page, MOVE)
    _drag(page, MOVE, 20, move["top"] + move["height"] / 2)
    _clear_of_panels(page)
    ctx.close()


def test_양쪽에_패널이_열려도_옮긴_바는_그_사이에_선다(browser):
    """#1144. 1920px에서 왼쪽 북마크와 오른쪽 인용된 구절을 함께 열면, 바는 두 패널 사이에 들어갈 만큼 좁아진다."""
    ctx, page = _open(browser, viewport={"width": 1920, "height": 900}, path="matt/16", sides={"bookmarks": "left"})
    page.evaluate("() => localStorage.setItem('bible-cite-coachmark-seen', '1')")
    move = _box(page, MOVE)
    _drag(page, MOVE, 1700, move["top"] - 40)
    _open_list(page)
    page.click(".cite-chip")
    page.wait_for_selector("#cite-sheet:not([hidden])")
    page.wait_for_timeout(600)
    bar, left, right = _box(page, SHEET), _box(page, _DRAWER), _box(page, "#cite-sheet")
    assert bar["left"] >= left["right"] + 12 - 0.5 and bar["right"] <= right["left"] - 12 + 0.5, (bar, left, right)
    ctx.close()


def test_헤드폰_단추는_플레이어가_보여도_바탕을_그리지_않는다(browser):
    """#1144, 사용자 결정 2026-12-24. 상태는 `aria-expanded`로만 알리고, 마우스를 올린 동안의 바탕과 포커스 링은 그대로다."""
    for scheme in ("light", "dark"):
        ctx, page = _open(browser)
        page.emulate_media(color_scheme=scheme)
        page.mouse.move(PC["width"] / 2, PC["height"] / 2)
        headphone = page.locator(HEADPHONE)
        expect(headphone).to_have_attribute("aria-expanded", "true")
        bg = "(s) => getComputedStyle(document.querySelector(s)).backgroundColor"
        assert page.evaluate(bg, HEADPHONE) == "rgba(0, 0, 0, 0)", scheme
        headphone.hover()
        assert page.evaluate(bg, HEADPHONE) != "rgba(0, 0, 0, 0)", "the pointer's fill stays"
        page.mouse.move(PC["width"] / 2, PC["height"] / 2)
        headphone.focus()
        page.keyboard.press("Shift+Tab")
        page.keyboard.press("Tab")
        assert page.evaluate("(s) => getComputedStyle(document.querySelector(s)).outlineStyle", HEADPHONE) == "solid"
        ctx.close()
