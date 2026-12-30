"""E2E: 주석 툴팁의 자리 — 상단 바에 가리지 않는다(ADR-022 §6). 설정을 끄면 어절 주석은 툴팁을 열지 않는다.

주석이 붙은 어절을 누르면 뜨는 툴팁(`#note-tooltip`)은 표지 위에 놓이고, 위에 자리가 모자라면 아래로 뒤집힌다
(`js/app/citations.js`의 `_positionNoteTooltip`). 화면 위쪽에는 상단 바(`#sticky-group`)가 고정돼 툴팁보다
앞에 그려지므로, 위의 자리는 화면 맨 위가 아니라 상단 바 아래쪽에서 끝난다. 열왕기상 5:6의 주석 「사천」을 쓴다.

설정 「인용·주석 표시」를 끄면 어절 주석은 보통 글자다. 단추 역할, 키보드 정지점, 이름이 없고 눌러도 툴팁이 열리지
않는다(`citations.js`의 `setNoteAnchorsActive`, 구현하며 정함 2026-11-08). 창세 28:19의 주석 「베델」을 쓴다.

화면이 바뀌면 툴팁이 닫히고, 표지를 따라가던 스크롤과 창 크기 감시, 크기 감시도 함께 풀린다(`routing.js`의 `route()`가
`citations.js`의 `hideNoteTooltip`을 부른다, known-issues §50). 새 화면을 받는 동안 옛 화면에서 연 툴팁도 새 화면이 그려지면
닫힌다(`route()`가 끝날 때 표지가 사라진 툴팁만 닫는다).

주석 툴팁은 주석 본문만 보인다. 병행 ※의 툴팁만 이 장에서 병행하는 범위를 본문 앞에 둔다(사용자 결정 2026-12-21, #1001).
"""
import pytest

from .conftest import CITE_SHOW_OFF, CLEAR_APP_STORAGE, MOBILE_VIEWPORT, NOTE_TOOLTIP_OPEN, emulate_status_bar

BASE = "http://localhost:8080"
ANCHOR = ".note-anchor:not(.note-anchor--variant)"

# 첫 인용 상호작용 시 뜨는 코치마크 배너가 누르기를 가리지 않도록 미리 본 것으로 표시.
_COACHMARK_SEEN = "try { localStorage.setItem('bible-cite-coachmark-seen','1'); } catch(_) {}"

# 표지를 상단 바 아래쪽에서 dy만큼 떨어진 곳에 둔다. 스크롤은 바로 옮긴다(`html`이 부드러운 스크롤이다).
_PLACE_ANCHOR = f"""(dy) => {{
  const a = document.querySelector('{ANCHOR}').getBoundingClientRect();
  const bar = document.getElementById('sticky-group').getBoundingClientRect().bottom;
  window.scrollTo({{ top: window.scrollY + a.top - bar - dy, behavior: 'instant' }});
}}"""

# 스크롤 이벤트와 툴팁의 나타나기 애니메이션(2px 이동)이 끝날 때까지 기다린다.
_SETTLE = """async () => {
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const els = [document.getElementById('note-tooltip')].filter(Boolean);
  await Promise.all(els.flatMap((el) => el.getAnimations()).map((a) => a.finished));
}"""

# 툴팁, 표지, 상단 바의 화면 위치. `visible`은 툴팁 윗줄 가운데를 눌렀을 때 툴팁이 받는지다(상단 바가 덮으면 거짓).
_MEASURE = f"""() => {{
  const tt = document.getElementById('note-tooltip');
  const t = tt.getBoundingClientRect();
  const a = document.querySelector('{ANCHOR}').getBoundingClientRect();
  const hit = document.elementFromPoint(t.left + t.width / 2, t.top + 2);
  return {{
    hidden: tt.hidden, placement: tt.dataset.placement, top: t.top, bottom: t.bottom,
    anchorTop: a.top, anchorBottom: a.bottom,
    bar: document.getElementById('sticky-group').getBoundingClientRect().bottom,
    visible: !!hit && tt.contains(hit),
  }};
}}"""

# 창의 스크롤과 창 크기 이벤트를 기록한다. 크기 감시만으로 자리를 다시 잡는지 보는 시험이, 그사이 이 이벤트가 없었는지 확인한다.
_RECORD_EVENTS = """() => {
  window.__tooltipEvents = [];
  const note = (e) => window.__tooltipEvents.push(e.type);
  window.addEventListener('scroll', note, true);
  window.addEventListener('resize', note);
}"""


def _open_chapter(browser, viewport):
    ctx = browser.new_context(viewport=viewport)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(_COACHMARK_SEEN)
    page = ctx.new_page()
    page.goto(f"{BASE}/1kgs/5")
    page.wait_for_selector(ANCHOR, timeout=10_000)
    return ctx, page


def _tap_anchor(page):
    page.locator(ANCHOR).first.click()
    page.wait_for_selector("#note-tooltip:not([hidden])", timeout=8_000)
    page.evaluate(_SETTLE)


def test_note_tooltip_below_header_flips_under_anchor(browser):
    """휴대폰 폭에서 상단 바 바로 아래의 표지를 누르면, 툴팁은 상단 바에 가리는 위가 아니라 표지 아래에 놓인다."""
    ctx, page = _open_chapter(browser, MOBILE_VIEWPORT)
    try:
        page.evaluate(_PLACE_ANCHOR, 30)
        page.evaluate(_SETTLE)
        _tap_anchor(page)
        m = page.evaluate(_MEASURE)
        assert m["placement"] == "below", m
        assert m["top"] >= m["bar"], m
        assert m["top"] >= m["anchorBottom"], m
        assert m["visible"], m
    finally:
        ctx.close()


def test_note_tooltip_follows_scroll_and_flips_before_header(browser):
    """툴팁을 연 채 스크롤해 표지가 상단 바 바로 아래로 올라오면, 툴팁은 상단 바 밑으로 들어가지 않고 표지 아래로 뒤집힌다."""
    ctx, page = _open_chapter(browser, MOBILE_VIEWPORT)
    try:
        page.evaluate(_PLACE_ANCHOR, 200)
        page.evaluate(_SETTLE)
        _tap_anchor(page)
        opened = page.evaluate(_MEASURE)
        assert opened["placement"] == "above" and opened["visible"], opened
        page.evaluate(_PLACE_ANCHOR, 30)
        page.evaluate(_SETTLE)
        m = page.evaluate(_MEASURE)
        assert m["placement"] == "below", m
        assert m["top"] >= m["bar"], m
        assert m["visible"], m
    finally:
        ctx.close()


def test_note_tooltip_follows_the_anchor_back_to_the_top(browser):
    """데스크톱 — 스크롤한 자리에서 툴팁을 열고 맨 위로 돌아와도 툴팁과 표지의 간격은 8px로 남고, 상단 바에 툴팁이 가리지 않는다.
    상단 바가 접혔다 펴지던 때(2026-11-14 전)에는 펴지며 본문을 아래로 미는 동안에도 따라가는지 보던 시험이다."""
    ctx, page = _open_chapter(browser, {"width": 1280, "height": 800})
    try:
        page.evaluate("() => window.scrollTo({ top: 200, behavior: 'instant' })")
        page.evaluate(_SETTLE)
        _tap_anchor(page)
        page.evaluate("() => window.scrollTo({ top: 0, behavior: 'instant' })")
        page.evaluate(_SETTLE)
        m = page.evaluate(_MEASURE)
        assert m["placement"] == "above", m
        assert abs(m["anchorTop"] - m["bottom"] - 8) < 1, m
        assert m["top"] >= m["bar"], m
        assert m["visible"], m
    finally:
        ctx.close()


@pytest.mark.only_browser("chromium")
def test_note_tooltip_follows_status_bar_height_change(browser):
    """Chromium에서 툴팁을 연 채 상태 표시줄 높이만 바꾸면(창 크기와 스크롤은 그대로) 상단 바 묶음의 위 여백이 늘어 본문이
    내려간다. 툴팁은 상단 바의 크기 변화를 받아 표지를 따라가 간격 8px을 지키고 상단 바에 가리지 않는다. 아이폰에서 이 값이
    바뀔 때 창 크기 이벤트도 오는지는 확인하지 못했다(원장 `docs/changes/2026-11-07-note-tooltip-inset.md`)."""
    ctx, page = _open_chapter(browser, {"width": 1280, "height": 800})
    try:
        _tap_anchor(page)
        before = page.evaluate(_MEASURE)
        page.evaluate(_RECORD_EVENTS)
        emulate_status_bar(page, 62)
        page.evaluate(_SETTLE)
        # 스크롤이나 창 크기 이벤트가 오면 고치기 전 코드도 자리를 다시 잡아, 이 시험이 크기 감시를 시험하지 못한다
        assert page.evaluate("() => window.__tooltipEvents") == [], "시뮬레이션이 스크롤이나 창 크기 이벤트를 보냈다"
        m = page.evaluate(_MEASURE)
        assert m["anchorTop"] > before["anchorTop"] + 50, (before, m)   # 본문이 내려갔다
        gap = m["anchorTop"] - m["bottom"] if m["placement"] == "above" else m["top"] - m["anchorBottom"]
        assert abs(gap - 8) < 1, m
        assert m["top"] >= m["bar"], m
        assert m["visible"], m
    finally:
        ctx.close()


def test_note_tooltip_follows_its_own_height_change(browser):
    """툴팁을 연 뒤 툴팁 자신의 높이가 바뀌어도(웹 글꼴이 늦게 도착해 줄이 다시 나뉠 때) 표지 위의 툴팁이 자리를 다시 잡아,
    표지를 덮지 않고 간격 8px을 지킨다. 글꼴 대신 툴팁에 한 줄을 더해 높이를 바꾼다. 스크롤과 창 크기 이벤트는 없다."""
    ctx, page = _open_chapter(browser, {"width": 1280, "height": 800})
    try:
        _tap_anchor(page)
        before = page.evaluate(_MEASURE)
        assert before["placement"] == "above", before
        page.evaluate(_RECORD_EVENTS)
        page.evaluate("""() => {
          const line = document.createElement('p');
          line.textContent = '늦게 도착한 글꼴로 줄이 다시 나뉜 경우';
          document.getElementById('note-tooltip').appendChild(line);
        }""")
        page.evaluate(_SETTLE)
        assert page.evaluate("() => window.__tooltipEvents") == [], "스크롤이나 창 크기 이벤트가 있었다"
        m = page.evaluate(_MEASURE)
        assert m["bottom"] - m["top"] > before["bottom"] - before["top"] + 5, (before, m)   # 툴팁이 높아졌다
        assert m["placement"] == "above", m
        assert abs(m["anchorTop"] - m["bottom"] - 8) < 1, m   # 표지를 덮지 않는다
        assert m["top"] >= m["bar"], m
    finally:
        ctx.close()


# 어절 주석의 단추 속성. 설정을 끄면 셋 다 없다.
_CONTROL_ATTRS = "e => [e.getAttribute('role'), e.getAttribute('tabindex'), e.getAttribute('aria-label')]"


def test_note_anchor_is_plain_text_while_setting_off(browser):
    """설정을 끈 채 창세 28장을 열면 「베델」은 단추 역할, 키보드 정지점, 이름이 없는 보통 글자이고 눌러도 툴팁이 열리지
    않는다. 동기화처럼 `window.applyCiteShow(true)`로 켜면 같은 노드가 다시 단추가 되어 툴팁이 열리고, 툴팁이 열린 채
    끄면 툴팁이 닫히고 다시 보통 글자가 된다. 화면은 다시 그리지 않는다."""
    ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(_COACHMARK_SEEN)
    ctx.add_init_script(CITE_SHOW_OFF)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/gen/28")
        page.wait_for_selector(ANCHOR, timeout=10_000)
        word = page.locator(ANCHOR)
        assert word.count() == 1
        assert word.inner_text() == "베델"
        assert word.evaluate(_CONTROL_ATTRS) == [None, None, None]
        assert word.evaluate("e => e.tabIndex") < 0
        page.evaluate("() => { window.__word = document.querySelector('.note-anchor:not(.note-anchor--variant)'); }")
        word.click()
        page.wait_for_timeout(200)
        assert page.evaluate(NOTE_TOOLTIP_OPEN) is False

        page.evaluate("() => window.applyCiteShow(true)")
        assert word.evaluate(_CONTROL_ATTRS) == ["button", "0", "베델 주석 보기"]
        word.click()
        page.wait_for_function(NOTE_TOOLTIP_OPEN)

        page.evaluate("() => window.applyCiteShow(false)")
        assert page.evaluate(NOTE_TOOLTIP_OPEN) is False
        assert word.evaluate(_CONTROL_ATTRS) == [None, None, None]
        assert page.evaluate("() => window.__word.isConnected && document.querySelector('.note-anchor:not(.note-anchor--variant)') === window.__word")
    finally:
        ctx.close()


def _note_on_pilcrow(route):
    """민수 30장 2절의 주석을 단락 기호 ¶에 단 장으로 만든다. 원본의 `<note>¶</note>[^30-1]`이 만드는 데이터와 같다."""
    resp = route.fetch()
    body = resp.json()
    for verse in body["verses"]:
        if verse["number"] == 2:
            for note in verse.get("notes", []):
                note["anchor"] = "¶"
    route.fulfill(response=resp, json=body)


def test_note_on_the_paragraph_mark_reaches_a_screen_reader(browser):
    """¶에 단 주석은 접근성 트리에 단추로 있고 누르면 툴팁이 열린다. ¶은 `aria-hidden`으로 그려지므로, 주석이 단추인 동안만
    그 속성을 뺀다. 설정을 끄면 다시 붙고, 주석이 없는 ¶(1절)은 늘 그대로다."""
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(_COACHMARK_SEEN)
    ctx.route("**/data/bible/num-30.json*", _note_on_pilcrow)
    page = ctx.new_page()
    hidden = "() => [...document.querySelectorAll('.pilcrow')].slice(0, 2).map((e) => e.getAttribute('aria-hidden'))"
    try:
        page.goto(f"{BASE}/num/30")
        page.wait_for_selector(".pilcrow .note-anchor", timeout=10_000)
        button = page.get_by_role("button", name="¶ 주석 보기")
        assert button.count() == 1
        assert page.evaluate(hidden) == ["true", None]
        button.click()
        page.wait_for_function(NOTE_TOOLTIP_OPEN)

        page.evaluate("() => window.applyCiteShow(false)")
        assert button.count() == 0
        assert page.evaluate(hidden) == ["true", "true"]
        page.evaluate("() => window.applyCiteShow(true)")
        assert button.count() == 1
        assert page.evaluate(hidden) == ["true", None]
    finally:
        ctx.close()


# 지금 포커스가 놓인 요소 — 절이면 그 절의 줄 번호(`data-vref`)와 임시 `tabindex`, 아니면 태그 이름
_FOCUS = """() => {
  const a = document.activeElement;
  return a && a.classList.contains('verse')
    ? { verse: a.getAttribute('data-vref'), tabindex: a.getAttribute('tabindex') }
    : { tag: a ? a.tagName : null };
}"""


@pytest.mark.parametrize("path, aid, verse", [
    ("gen/28", ANCHOR, "19"),                 # 어절 주석 「베델」 — 끄면 키보드 정지점이 사라진다
    ("mark/13", ".cite-chip[data-cite-src='다니 7:13-14']", "26"),   # 26절 뒤의 칩 — 끄면 CSS가 감춘다
])
def test_turning_setting_off_keeps_keyboard_place(browser, path, aid, verse):
    """키보드 포커스가 어절 주석이나 칩에 있을 때 다른 기기에서 「끔」이 동기화되어 오면(`window.applyCiteShow(false)`), 포커스는
    본문(body)으로 떨어지지 않고 그 절로 간다. 절은 스크립트로만 포커스를 받고(`tabindex="-1"`), 포커스가 떠나면 그 속성도
    없어진다(코드 리뷰 2026-11-09, 구현하며 정함)."""
    ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(_COACHMARK_SEEN)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/{path}")
        page.wait_for_selector(aid, timeout=10_000)
        page.locator(aid).first.focus()
        assert page.evaluate("(sel) => document.activeElement === document.querySelector(sel)", aid)
        page.evaluate("() => window.applyCiteShow(false)")
        got = page.evaluate(_FOCUS)
        assert got.get("verse", "").startswith(verse) and got["tabindex"] == "-1", got
        page.keyboard.press("Tab")
        assert page.evaluate("(v) => [...document.querySelectorAll('.verse[tabindex]')].length", verse) == 0
    finally:
        ctx.close()


# 툴팁이 열릴 때 만든 감시를 기록한다. 기록하는 동안(`window.__ttRecording`) 창에 단 스크롤과 창 크기 처리기, 새로 만든
# 크기 감시(`ResizeObserver`)를 적고, 처리기를 떼거나 감시를 끊으면 표시한다. 페이지를 열기 전에 넣는다.
_RECORD_FOLLOWERS = """(() => {
  const made = { listeners: [], observers: [] };
  window.__ttMade = made;
  window.__ttRecording = false;
  const add = window.addEventListener.bind(window);
  const remove = window.removeEventListener.bind(window);
  const capture = (o) => (typeof o === 'boolean' ? o : !!(o && o.capture));
  window.addEventListener = (type, fn, opts) => {
    if (window.__ttRecording && (type === 'scroll' || type === 'resize')) {
      made.listeners.push({ type, fn, capture: capture(opts), live: true });
    }
    return add(type, fn, opts);
  };
  window.removeEventListener = (type, fn, opts) => {
    for (const l of made.listeners) if (l.type === type && l.fn === fn && l.capture === capture(opts)) l.live = false;
    return remove(type, fn, opts);
  };
  const Observer = window.ResizeObserver;
  window.ResizeObserver = class extends Observer {
    constructor(cb) {
      super(cb);
      this.__made = window.__ttRecording ? { live: false } : null;
      if (this.__made) made.observers.push(this.__made);
    }
    observe(t, o) { if (this.__made) this.__made.live = true; return super.observe(t, o); }
    disconnect() { if (this.__made) this.__made.live = false; return super.disconnect(); }
  };
})();"""

# 툴팁이 열려 있는지와, 툴팁이 열 때 만든 감시 가운데 아직 살아 있는 것의 수
_FOLLOWERS = """() => {
  const tt = document.getElementById('note-tooltip');
  return {
    open: !!tt && !tt.hidden,
    listeners: window.__ttMade.listeners.filter((l) => l.live).length,
    observers: window.__ttMade.observers.filter((o) => o.live).length,
  };
}"""

LECTIONARY = "/lectionary/2027-01-10"   # 주님의 세례 — 제1독서 창세 1:2의 주석 「기운」
LECTIONARY_WORD = f".lect-reading[data-slot='first'] {ANCHOR}"


def _open_recording(browser, viewport, path, anchor=ANCHOR):
    # 서비스 워커를 막는다. 워커가 설치를 마치고 페이지를 넘겨받으면(`clients.claim()`) 장의 자료 요청이 워커를 거쳐
    # `page.route`가 붙잡지 못한다(뒤로 가기 시험).
    ctx = browser.new_context(viewport=viewport, service_workers="block")
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(_COACHMARK_SEEN)
    ctx.add_init_script(_RECORD_FOLLOWERS)
    page = ctx.new_page()
    page.goto(f"{BASE}{path}")
    page.wait_for_selector(anchor, timeout=20_000)
    return ctx, page


def _navigate(page, path, anchor=".verse"):
    """앱 안의 이동(`window.navigate`)으로 간다. 방문 기록이 쌓여 뒤로 가기와 앞으로 가기를 시험할 수 있다."""
    page.evaluate("(p) => window.navigate(p)", path)
    page.wait_for_function("(p) => location.pathname === p", arg=path)
    page.wait_for_selector(anchor, timeout=20_000)


def _open_recorded_tooltip(page, anchor=ANCHOR):
    """툴팁을 열고, 열면서 만든 감시가 기록되었는지 확인한다. 기록이 없으면 닫힌 뒤의 0이 아무것도 보여 주지 않는다."""
    page.evaluate("() => { window.__ttRecording = true; }")
    page.locator(anchor).first.click()
    page.wait_for_function(NOTE_TOOLTIP_OPEN)
    page.evaluate("() => { window.__ttRecording = false; }")
    opened = page.evaluate(_FOLLOWERS)
    assert opened["listeners"] >= 1 and opened["observers"] >= 1, opened


def _wait_route_end(page, title_before):
    """화면을 다 그렸는지는 문서 제목으로 본다. `route()`가 끝에 새 화면의 제목을 넣는다."""
    page.wait_for_function("(t) => document.title !== t", arg=title_before, timeout=20_000)
    page.evaluate(_SETTLE)


def test_note_tooltip_closes_on_back(browser):
    """휴대폰 폭에서 열왕기상 4장에서 5장으로 간 뒤 「사천」의 툴팁을 연 채 뒤로 가면, 툴팁이 닫히고 표지를 따라가던 감시가
    모두 풀린다. 그전에는 4장 화면에 툴팁이 열린 채 상단 바 밑에 숨고, 감시는 다음 누름이나 Esc까지 남았다. 4장의 자료를
    붙잡아 두어, 장이 오기 전(불러오는 중 화면)에 이미 닫혔는지도 본다(`route()`가 시작할 때 닫는다)."""
    held = []
    ctx, page = _open_recording(browser, MOBILE_VIEWPORT, "/1kgs/4", ".verse")
    try:
        _navigate(page, "/1kgs/5", ANCHOR)
        _open_recorded_tooltip(page)
        title = page.title()
        page.route("**/data/bible/1kgs-4.json", lambda route: held.append(route))
        page.go_back()
        page.wait_for_selector("#app > .loading")
        for _ in range(500):   # 불러오는 중 화면을 그린 바로 뒤에 보내는 요청이 붙잡힐 때까지
            if held:
                break
            page.wait_for_timeout(20)
        assert held
        assert page.evaluate(_FOLLOWERS) == {"open": False, "listeners": 0, "observers": 0}
        held.pop().continue_()
        _wait_route_end(page, title)
        assert page.evaluate("() => location.pathname") == "/1kgs/4"
        assert page.evaluate(_FOLLOWERS) == {"open": False, "listeners": 0, "observers": 0}
    finally:
        ctx.close()


def test_note_tooltip_closes_on_forward(browser):
    """데스크톱에서 열왕기상 5장에서 6장으로 갔다가 뒤로 돌아와 툴팁을 연 채 앞으로 가도 툴팁이 닫히고 감시가 풀린다."""
    ctx, page = _open_recording(browser, {"width": 1280, "height": 800}, "/1kgs/5")
    try:
        _navigate(page, "/1kgs/6")
        title = page.title()
        page.go_back()
        _wait_route_end(page, title)
        page.wait_for_selector(ANCHOR)
        _open_recorded_tooltip(page)
        title = page.title()
        page.go_forward()
        _wait_route_end(page, title)
        assert page.evaluate("() => location.pathname") == "/1kgs/6"
        assert page.evaluate(_FOLLOWERS) == {"open": False, "listeners": 0, "observers": 0}
    finally:
        ctx.close()


def test_note_tooltip_closes_on_redraw_of_the_same_address(browser):
    """데스크톱 전례독서(2027-01-10)에서 「기운」의 툴팁을 연 채 같은 주소를 다시 그리면(동기화로 받은 설정이 화면을 바꿀 때
    `redrawIfSyncedSettingsChanged`가 부르는 `route()`) 툴팁이 닫히고 감시가 풀린다. 다시 그린 화면에는 옛 표지가 없다."""
    ctx, page = _open_recording(browser, {"width": 1280, "height": 800}, LECTIONARY, LECTIONARY_WORD)
    try:
        _open_recorded_tooltip(page, LECTIONARY_WORD)
        page.evaluate("(sel) => { window.__oldWord = document.querySelector(sel); }", LECTIONARY_WORD)
        page.evaluate("() => window.route()")
        page.evaluate(_SETTLE)
        assert page.evaluate("() => !window.__oldWord.isConnected")   # 다시 그렸다
        assert page.evaluate(_FOLLOWERS) == {"open": False, "listeners": 0, "observers": 0}
    finally:
        ctx.close()


def test_note_tooltip_closes_on_tab_bar_icon_and_tab_keeps_focus(browser):
    """휴대폰 폭에서 툴팁을 연 채 탭 바의 캘린더 아이콘을 누르면 툴팁이 닫히고 감시가 풀린다. 누른 곳이 아이콘(SVG)이라
    known-issues §73을 고치기 전에는 툴팁 바깥을 누르면 닫는 처리가 받지 않았고, 라우터가 닫기 전에는 캘린더 화면에 툴팁이 남았다.
    화면을 옮기며 닫을 때는 포커스를 옛 화면의 표지로 돌리지 않으므로, 누른 탭이 포커스를 지닌다."""
    ctx, page = _open_recording(browser, MOBILE_VIEWPORT, "/1kgs/5")
    try:
        _open_recorded_tooltip(page)
        title = page.title()
        tab = page.locator('#tab-bar [data-tab="calendar"]')
        box = tab.bounding_box()
        x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        assert page.evaluate("([x, y]) => document.elementFromPoint(x, y) instanceof SVGElement", [x, y])
        page.mouse.click(x, y)
        _wait_route_end(page, title)
        assert page.evaluate("() => location.pathname") == "/calendar/list"   # 작은 화면의 캘린더는 목록이다(ADR-058 §1)
        assert page.evaluate(_FOLLOWERS) == {"open": False, "listeners": 0, "observers": 0}
        assert page.evaluate("() => document.activeElement === document.querySelector('#tab-bar [data-tab=\"calendar\"]')")
    finally:
        ctx.close()


@pytest.mark.parametrize("viewport", [MOBILE_VIEWPORT, {"width": 1280, "height": 800}], ids=["mobile", "desktop"])
def test_note_tooltip_opened_while_the_next_screen_loads_closes(browser, viewport):
    """성서 목록(`books.json`)을 아직 받지 못한 전례독서(2027-01-10)에서 장으로 옮기면, 라우터가 목록을 기다리는 동안 옛 화면이
    남는다. 그 틈에 옛 화면의 「기운」을 눌러 연 툴팁은 장이 그려지면 닫히고 감시가 풀린다. 그전에는 시작할 때의 닫기가 이미 지나가
    장 화면에 남았다. 목록의 응답은 붙잡아 두었다가 툴팁을 연 뒤 풀어 주므로 시간에 기대지 않는다. 끝날 때의 닫기는 표지가 사라진
    툴팁만 닫으므로, 새 화면에서 연 툴팁은 그대로다."""
    held = []
    ctx = browser.new_context(viewport=viewport, service_workers="block")
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(_COACHMARK_SEEN)
    ctx.add_init_script(_RECORD_FOLLOWERS)
    ctx.route("**/data/books.json", lambda route: held.append(route))   # 이 날의 전례독서는 성서 목록 없이 그린다(송가 독서가 없다)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}{LECTIONARY}")
        page.wait_for_selector(LECTIONARY_WORD, timeout=20_000)
        assert len(held) == 1   # 머리에서 미리 받는 목록(`js/pre-fetch.js`)이 붙잡혀 있다
        title = page.title()
        page.evaluate("() => window.navigate('/1kgs/5')")
        page.wait_for_function("() => location.pathname === '/1kgs/5'")
        _open_recorded_tooltip(page, LECTIONARY_WORD)   # 옛 화면 그대로다. 라우터가 목록을 기다린다
        held.pop().continue_()
        _wait_route_end(page, title)
        page.wait_for_selector(ANCHOR)
        assert page.evaluate(_FOLLOWERS) == {"open": False, "listeners": 0, "observers": 0}
        page.locator(ANCHOR).first.click()
        page.wait_for_function(NOTE_TOOLTIP_OPEN)
        page.evaluate("() => window.appCitations.hideNoteTooltip({ ifAnchorGone: true })")
        assert page.evaluate(NOTE_TOOLTIP_OPEN)
    finally:
        ctx.close()


# 지금 포커스가 놓인 요소를 가리키는 선택자 가운데 맞는 것. 맞는 것이 없으면 태그 이름
_FOCUS_IN = """(sels) => {
  const a = document.activeElement;
  const hit = sels.find((s) => a && a.matches(s));
  return hit || (a ? a.tagName : null);
}"""


def _click_center(page, locator):
    """그 요소의 가운데를 마우스로 누르고, 누른 곳의 요소가 아이콘의 그림(SVG)이었는지 돌려준다."""
    box = locator.bounding_box()
    x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
    is_icon = page.evaluate("([x, y]) => document.elementFromPoint(x, y) instanceof SVGElement", [x, y])
    page.mouse.click(x, y)
    return is_icon


def test_note_tooltip_closes_on_the_settings_icon_and_the_popover_keeps_focus(browser):
    """known-issues §73: 데스크톱에서 툴팁을 연 채 프로필 단추의 아이콘(SVG)을 누르면 툴팁이 닫히고 프로필 메뉴가 열린다. 그전에는
    누른 곳이 그림이라 바깥 누름 처리가 받지 않아, 팝오버와 툴팁이 함께 열려 있었다. 메뉴가 받은 포커스는 표지로 끌려오지 않는다.
    3.0 전에는 같은 자리의 설정 단추가 설정 팝오버를 열었다(ADR-092 §1)."""
    ctx, page = _open_chapter(browser, {"width": 1280, "height": 800})
    try:
        _tap_anchor(page)
        assert _click_center(page, page.locator("#settings-anchor .profile-btn"))
        page.locator("#profile-menu").wait_for(state="visible")
        page.wait_for_function(f"() => !({NOTE_TOOLTIP_OPEN})()")
        assert page.evaluate(_FOCUS_IN, ["#profile-menu"]) == "#profile-menu"
    finally:
        ctx.close()


def test_note_tooltip_closes_on_the_title_bookmark_icon(browser):
    """known-issues §73: 휴대폰 폭에서 툴팁을 연 채 제목 표시줄의 북마크 목록 아이콘을 누르면 툴팁이 닫히고 북마크 목록 시트가
    열린다. 화면을 옮기지 않는 아이콘이라 라우터가 닫아 주지 않는다. 포커스는 시트 안에 있다."""
    ctx, page = _open_chapter(browser, MOBILE_VIEWPORT)
    try:
        _tap_anchor(page)
        assert _click_center(page, page.locator(".title-bookmark-btn"))
        page.locator("#bookmark-drawer").wait_for(state="visible")
        page.wait_for_function(f"() => !({NOTE_TOOLTIP_OPEN})()")
        page.wait_for_function("() => document.getElementById('bookmark-drawer').contains(document.activeElement)")
    finally:
        ctx.close()


def test_note_tooltip_closed_by_a_keyboard_opened_popover_leaves_focus_in_it(browser):
    """키보드로 툴팁을 연 뒤 프로필 단추로 옮겨 Enter를 누르면 툴팁이 닫히고, 포커스는 메뉴의 첫 단추에 남는다(3.0 전에는 설정 단추와 팝오버). 그전에는 바깥 누름 처리가
    팝오버가 연 뒤에 돌아 포커스를 표지로 되돌려, 팝오버는 열려 있는데 포커스는 본문에 있었다. 본문의 빈 곳을 누르면 지금처럼 표지로 돌아간다."""
    ctx, page = _open_chapter(browser, {"width": 1280, "height": 800})
    try:
        anchor = page.locator(ANCHOR).first
        anchor.focus()
        page.keyboard.press("Enter")
        page.wait_for_function(NOTE_TOOLTIP_OPEN)
        page.locator("#settings-anchor .profile-btn").focus()
        page.keyboard.press("Enter")
        page.locator("#profile-menu").wait_for(state="visible")
        assert page.evaluate(NOTE_TOOLTIP_OPEN) is False
        assert page.evaluate("() => document.querySelector('#profile-menu').contains(document.activeElement)")
        page.keyboard.press("Escape")
        page.locator("#profile-menu").wait_for(state="hidden")

        _tap_anchor(page)
        text = page.locator(".verse").nth(1).bounding_box()
        page.mouse.click(text["x"] + 4, text["y"] + text["height"] / 2)   # 절의 글자. 포커스를 받지 않는다
        page.wait_for_function(f"() => !({NOTE_TOOLTIP_OPEN})()")
        assert page.evaluate(_FOCUS_IN, [ANCHOR]) == ANCHOR
    finally:
        ctx.close()


# 사무엘하 5장의 병행 ※ 셋(5:1-10, 5:11-25, 5:14-16). 첫 ※의 툴팁에는 「1역대 11:1-9」로 가는 단추가 있다.
PARALLEL = ".parallel-anchor[data-parallel-range='5:1-10']"
PARALLEL_NEXT = ".parallel-anchor[data-parallel-range='5:11-25']"
PARALLEL_REF = "#note-tooltip .parallel-tooltip-ref"
# 툴팁 밖에서 Tab이 마지막으로 멈추는 곳에 포커스를 둔다
_FOCUS_LAST_PAGE_STOP = """() => {
  const tt = document.getElementById('note-tooltip');
  const stops = [...document.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), [tabindex]')]
    .filter((n) => n.tabIndex >= 0 && n.checkVisibility({ visibilityProperty: true }) && !tt.contains(n) && !n.closest('[inert]'));
  stops.at(-1).focus();
}"""


@pytest.mark.parametrize("viewport", [MOBILE_VIEWPORT, {"width": 1280, "height": 800}], ids=["mobile", "desktop"])
def test_tab_walks_through_the_parallel_tooltip_after_its_anchor(browser, viewport):
    """known-issues §74: 키보드로 병행 ※의 툴팁을 열고 Tab을 누르면 툴팁 안의 참조 단추로 간다. 한 번 더 누르면 ※ 다음의 ※로
    가고, Shift+Tab은 같은 길을 거꾸로 걷는다. 그전에는 툴팁이 문서의 맨 끝에 있어 Tab이 장의 다른 단추와 탭 바를 모두 지난 뒤에야
    그 단추에 갔다. 페이지의 마지막 정지점에서 Tab을 눌러도 툴팁 안으로 들어가지 않는다. 툴팁은 Tab으로 표지를 떠나도 열려 있고,
    단추에서 Enter를 누르면 인용 시트가 열린다."""
    ctx = browser.new_context(viewport=viewport)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(_COACHMARK_SEEN)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/2sam/5")
        page.wait_for_selector(PARALLEL, state="attached", timeout=10_000)
        page.locator(PARALLEL).focus()
        page.keyboard.press("Enter")
        page.wait_for_function(NOTE_TOOLTIP_OPEN)
        walk = [("Tab", PARALLEL_REF), ("Tab", PARALLEL_NEXT), ("Shift+Tab", PARALLEL_REF), ("Shift+Tab", PARALLEL)]
        for key, want in walk:
            page.keyboard.press(key)
            assert page.evaluate(_FOCUS_IN, [PARALLEL, PARALLEL_NEXT, PARALLEL_REF]) == want, (key, want)
            assert page.evaluate(NOTE_TOOLTIP_OPEN)
        page.evaluate(_FOCUS_LAST_PAGE_STOP)
        page.keyboard.press("Tab")
        assert page.evaluate("() => !document.getElementById('note-tooltip').contains(document.activeElement)")
        page.locator(PARALLEL).focus()
        page.keyboard.press("Tab")
        page.keyboard.press("Enter")
        page.locator("#cite-sheet").wait_for(state="visible")
        page.wait_for_function("() => document.getElementById('cite-sheet').innerText.includes('1역대 11:1-9')")
    finally:
        ctx.close()


@pytest.mark.parametrize("viewport, touch", [({"width": 1280, "height": 800}, False), (MOBILE_VIEWPORT, True)],
                         ids=["desktop-mouse", "mobile-touch"])
def test_text_click_after_the_skip_link_returns_focus_to_the_anchor(browser, viewport, touch):
    """「본문 바로가기」를 쓰면 본문(`main#app`)에 `tabindex="-1"`이 남는다(routing.js `focusInPageTarget`). 그 뒤 툴팁을 열고 절의
    글자를 누르면 Chromium은 누른 곳을 감싼 본문에 포커스를 준다. 이것은 누름이 고른 단추가 아니므로 포커스는 표지로 돌아간다
    (PR #819 리뷰, 구현하며 정함). 고치기 전에는 포커스가 본문에 남았다."""
    ctx = browser.new_context(viewport=viewport, has_touch=touch, is_mobile=touch)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(_COACHMARK_SEEN)
    page = ctx.new_page()

    def press(box):
        x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        if touch:
            page.touchscreen.tap(x, y)
        else:
            page.mouse.click(x, y)

    try:
        page.goto(f"{BASE}/1kgs/5")
        page.wait_for_selector(ANCHOR, timeout=10_000)
        page.locator(".skip-link").focus()
        page.keyboard.press("Enter")
        assert page.evaluate("() => document.activeElement.id === 'app' && document.getElementById('app').getAttribute('tabindex') === '-1'")
        anchor = page.locator(ANCHOR).first
        anchor.scroll_into_view_if_needed()
        press(anchor.bounding_box())
        page.wait_for_function(NOTE_TOOLTIP_OPEN)
        verse = page.locator(".verse").nth(1).bounding_box()   # 표지가 없는 절
        press({"x": verse["x"], "y": verse["y"], "width": 8, "height": verse["height"]})
        page.wait_for_function(f"() => !({NOTE_TOOLTIP_OPEN})()")
        assert page.evaluate(_FOCUS_IN, [ANCHOR, "#app"]) == ANCHOR
    finally:
        ctx.close()


LECT_PARALLEL = ".lect-reading[data-slot='first'] .parallel-anchor"   # 2027-07-04 첫 독서의 병행 ※. 페이지의 마지막 Tab 정지점이다


def test_shift_tab_back_into_the_page_reaches_the_tooltip_when_its_anchor_is_the_last_stop(browser):
    """전례독서(2027-07-04) 첫 독서의 ※는 페이지의 마지막 Tab 정지점이다. 툴팁을 열고 Tab으로 참조 단추를 지나 페이지를 떠난 뒤
    Shift+Tab으로 돌아오면 ※가 아니라 참조 단추에 먼저 온다. 표지 다음 정지점이 없으면 문서의 순서가 이미 「표지 바로 뒤」라
    단추를 Tab 차례에 둔다(PR #819 리뷰). 고치기 전에는 단추를 Tab 차례에서 빼 두어 돌아올 때 건너뛰었다."""
    ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(_COACHMARK_SEEN)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}{'/lectionary/2027-07-04'}")
        page.wait_for_selector(LECT_PARALLEL, state="attached", timeout=20_000)
        page.wait_for_selector("#launch-screen", state="detached")
        page.locator(LECT_PARALLEL).focus()
        page.keyboard.press("Enter")
        page.wait_for_function(NOTE_TOOLTIP_OPEN)
        page.keyboard.press("Tab")
        assert page.evaluate(_FOCUS_IN, [PARALLEL_REF]) == PARALLEL_REF
        page.keyboard.press("Tab")   # 페이지를 떠난다. 헤드리스 Chromium은 첫 정지점으로 돈다
        assert page.evaluate(_FOCUS_IN, [PARALLEL_REF, LECT_PARALLEL]) not in (PARALLEL_REF, LECT_PARALLEL)
        for _ in range(3):   # 페이지 밖(body)을 지나 페이지의 끝으로 돌아올 때까지
            page.keyboard.press("Shift+Tab")
            if page.evaluate("() => document.activeElement !== document.body"):
                break
        assert page.evaluate(_FOCUS_IN, [PARALLEL_REF, LECT_PARALLEL]) == PARALLEL_REF
        page.keyboard.press("Shift+Tab")
        assert page.evaluate(_FOCUS_IN, [PARALLEL_REF, LECT_PARALLEL]) == LECT_PARALLEL
    finally:
        ctx.close()


def test_tab_skips_a_next_stop_that_cannot_take_focus(browser):
    """표지 다음 정지점이 포커스를 받지 못하면(`visibility: hidden`) Tab은 참조 단추에 머물지 않고 그다음 정지점으로 간다(PR #819 리뷰.
    지금 화면에는 이런 경우가 없어 다음 ※를 감춰 만든다)."""
    ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(_COACHMARK_SEEN)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/2sam/5")
        page.wait_for_selector(PARALLEL, state="attached", timeout=10_000)
        page.evaluate("(sel) => { document.querySelector(sel).style.visibility = 'hidden'; }", PARALLEL_NEXT)
        page.locator(PARALLEL).focus()
        page.keyboard.press("Enter")
        page.wait_for_function(NOTE_TOOLTIP_OPEN)
        page.keyboard.press("Tab")
        assert page.evaluate(_FOCUS_IN, [PARALLEL_REF]) == PARALLEL_REF
        page.keyboard.press("Tab")
        assert page.evaluate(_FOCUS_IN, [".parallel-anchor[data-parallel-range='5:14-16']", PARALLEL_REF]) == \
            ".parallel-anchor[data-parallel-range='5:14-16']"
    finally:
        ctx.close()


# 툴팁의 글과 굵은 제목(없으면 None)
_TOOLTIP_TEXT = """() => {
  const tt = document.getElementById('note-tooltip');
  const label = tt.querySelector('.note-tooltip-anchor');
  return { text: tt.textContent, label: label ? label.textContent : null };
}"""


@pytest.mark.parametrize("path, mark, keyboard", [
    ("1kgs/5", ANCHOR, False),                        # 어절 주석 「사천」을 누른다
    ("1chr/15", ".note-anchor--variant", True),       # 22절 끝의 ※에서 Enter를 누른다
], ids=["word-click", "variant-enter"])
def test_note_tooltip_shows_the_body_alone(browser, path, mark, keyboard):
    """주석 툴팁은 주석 본문만 보인다. 누른 어절이나 ※를 본문 앞에 굵게 되풀이하지 않는다(사용자 결정 2026-12-21, #1001).
    그전에는 「사천 — “사만”이라고 옮길 수도 있다.」처럼 보였다. 누르기와 Enter는 처리기가 따로라 둘 다 본다."""
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(_COACHMARK_SEEN)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/{path}")
        # ※ 상자는 높이가 0이라 Playwright의 「보임」 판정을 통과하지 못한다. 붙었는지만 기다리고 Enter로 연다.
        page.wait_for_selector(mark, state="attached", timeout=10_000)
        target = page.locator(mark).first
        body = target.get_attribute("data-note-body")
        assert body
        if keyboard:
            target.focus()
            page.keyboard.press("Enter")
        else:
            target.click()
        page.wait_for_function(NOTE_TOOLTIP_OPEN)
        assert page.evaluate(_TOOLTIP_TEXT) == {"text": body, "label": None}
    finally:
        ctx.close()


def test_parallel_tooltip_keeps_its_range(browser):
    """병행 ※의 툴팁은 이 장에서 병행하는 범위를 본문 앞에 남긴다(「5:1-10 — 1역대 11:1-9」). 누른 ※를 되풀이하는 것이
    아니라 ※만으로는 알 수 없는 범위를 알려 주기 때문이다(#1001)."""
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(_COACHMARK_SEEN)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/2sam/5")
        page.wait_for_selector(PARALLEL, state="attached", timeout=10_000)
        page.locator(PARALLEL).focus()
        page.keyboard.press("Enter")
        page.wait_for_function(NOTE_TOOLTIP_OPEN)
        got = page.evaluate(_TOOLTIP_TEXT)
        assert got["label"] == "5:1-10", got
        assert got["text"].startswith("5:1-10 — 1역대 11:1-9"), got
    finally:
        ctx.close()


# 툴팁의 좌우, 읽기 칸(`main#app`)의 좌우, 열린 옆 패널의 좌우. 툴팁 왼쪽 끝 가운데를 누른 것이 툴팁인지도 본다(패널이 덮으면 거짓).
_COLUMN = """() => {
  const t = document.getElementById('note-tooltip').getBoundingClientRect();
  const a = document.getElementById('app').getBoundingClientRect();
  const box = (s) => { const e = document.querySelector(s); if (!e || e.hidden) return null; const r = e.getBoundingClientRect(); return { left: r.left, right: r.right }; };
  const hit = document.elementFromPoint(t.left + 4, t.top + t.height / 2);
  return { left: t.left, right: t.right, appLeft: a.left, appRight: a.right, vw: innerWidth,
           drawer: box('#bookmark-drawer'), cite: box('#cite-sheet'),
           panels: [...document.querySelectorAll(":is([data-side-mode='dock'], [data-side-mode='float'], [data-side-mode='popover']):not([hidden])")]
             .map((e) => { const r = e.getBoundingClientRect(); return { id: e.id, mode: e.dataset.sideMode, left: r.left, right: r.right }; }),
           visible: !!hit && document.getElementById('note-tooltip').contains(hit) };
}"""


_MARKS = ".parallel-anchor, .note-anchor:not(.note-anchor--variant)"


def _tap_mark(page, which):
    """Press the mark nearest the reading column's left edge (`first`) or right edge (`last`)."""
    idx = page.evaluate(
        """([s, which]) => { const ms = [...document.querySelectorAll(s)];
            // Not a mark under an open panel: no one could press it.
            const panels = [...document.querySelectorAll("[data-side-mode]:not([hidden])")].map((e) => e.getBoundingClientRect()).filter((r) => r.width);
            const xs = ms.map((m) => { const r = m.getBoundingClientRect();
                if (!r.width || panels.some((p) => r.right > p.left && r.left < p.right)) return -Infinity;
                return which === 'first' ? -r.left : r.right; });
            return xs.indexOf(Math.max(...xs)); }""", [_MARKS, which])
    mark = page.locator(_MARKS).nth(idx)
    mark.evaluate("(m) => m.scrollIntoView({ block: 'center', behavior: 'instant' })")
    page.evaluate(_SETTLE)
    mark.evaluate("(m) => m.click()")   # the ※'s box can be 0px high (Playwright would call it not visible)
    page.wait_for_function(NOTE_TOOLTIP_OPEN)
    page.evaluate(_SETTLE)


@pytest.mark.parametrize("width,height,side,font", [
    (1920, 1000, "left", None), (1920, 1000, "right", None), (1920, 1000, "both", None), (1920, 1000, "left", 24),
    (1180, 820, "left", None), (1180, 820, "left", 24), (1000, 900, "right", None), (820, 1180, None, None)])
@pytest.mark.parametrize("path,which", [("matt/1", "first"), ("2sam/5", "last")])
def test_note_tooltip_stays_inside_the_reading_column(browser, width, height, side, font, path, which):
    """#1143: 본문의 표시에서 연 툴팁은 읽기 칸(`main#app`)의 좌우 안에 있고, 열린 옆 패널 밑으로 들어가지 않는다. 왼쪽이나 오른쪽에 둔
    북마크 패널(ADR-104), 왼쪽 북마크와 오른쪽 인용된 구절을 함께 연 1920px, 가장 큰 글자(24px), 두 열이 아닌 창(1000px)에서 화면 위에 뜨는
    북마크 패널(ADR-097 §5)을 본다. 마태 1장의 첫 ※(읽기 칸의 첫 글자 가까이)와 2사무 5장의 가장 오른쪽 표시를 누른다(패널 밑의 표시는
    빼고). 양쪽에 패널을 둘 때는 인용 칩과 ※가 함께 있는 마태 4장에서 두 끝의 표시를 누른다(인용된 구절은 화면을 옮기면 닫힌다)."""
    ctx = browser.new_context(viewport={"width": width, "height": height})
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(_COACHMARK_SEEN)
    if side:
        where = "right" if side == "right" else "left"
        ctx.add_init_script(f"try {{ localStorage.setItem('bible-panel-sides', JSON.stringify({{ bookmarks: '{where}' }})); }} catch(_) {{}}")
    if font:
        ctx.add_init_script(f"try {{ localStorage.setItem('bible-font-size', '{font}'); }} catch(_) {{}}")
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/{'matt/4' if side == 'both' else path}")
        page.wait_for_selector(".parallel-anchor", state="attached", timeout=10_000)
        page.wait_for_timeout(300)
        if side == "both":
            # The cited passage on the right first, then the bookmarks on the left.
            page.evaluate("() => document.querySelector('.cite-chip').click()")
            page.wait_for_selector("#cite-sheet:not([hidden])")
            page.wait_for_timeout(500)
        if side:
            page.evaluate("() => window.appBookmark.openBookmarkDrawer()")
            page.wait_for_selector("#bookmark-drawer:not([hidden])")
            page.wait_for_timeout(600)
        _tap_mark(page, which)
        m = page.evaluate(_COLUMN)
        if side == "both":
            assert m["drawer"] and m["cite"], m
        assert m["left"] >= max(m["appLeft"], 8) - 0.5 and m["right"] <= min(m["appRight"], m["vw"] - 8) + 0.5, m
        assert m["panels"] or not side, m
        for panel in m["panels"]:
            assert m["right"] <= panel["left"] + 0.5 or m["left"] >= panel["right"] - 0.5, m
        assert m["visible"], m
    finally:
        ctx.close()

def test_note_tooltip_on_a_phone_is_where_it_was(browser):
    """#1143: 휴대폰(읽기 칸이 창의 폭)에서는 툴팁이 창의 가장자리에서 8px 안이다. 읽기 칸의 안쪽 여백(16px)까지 좁히지 않는다."""
    ctx, page = _open_chapter(browser, MOBILE_VIEWPORT)
    try:
        page.evaluate(_PLACE_ANCHOR, 200)
        page.evaluate(_SETTLE)
        _tap_anchor(page)
        m = page.evaluate(_COLUMN)
        assert m["left"] >= 8 - 0.5 and m["right"] <= m["vw"] - 8 + 0.5, m
    finally:
        ctx.close()


def test_note_tooltip_follows_the_column_when_a_panel_docks_beside_it(browser):
    """#1143: 툴팁이 열린 채 왼쪽에 북마크 패널이 들어와 읽기 칸이 옮겨 가면(창이 패널을 여백에 둘 만큼 넓지 않다), 툴팁은 옮겨 간 읽기
    칸 안에 있다. 칸은 새 자리를 바로 정하고 변환으로 미끄러져 가므로(`layout:change`) 스크롤이나 창 크기 이벤트 없이 따라간다."""
    ctx = browser.new_context(viewport={"width": 1400, "height": 900})
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(_COACHMARK_SEEN)
    ctx.add_init_script("try { localStorage.setItem('bible-panel-sides', JSON.stringify({ bookmarks: 'left' })); } catch(_) {}")
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/matt/1")
        page.wait_for_selector(".parallel-anchor", state="attached", timeout=10_000)
        page.wait_for_timeout(300)
        _tap_mark(page, "first")
        before = page.evaluate(_COLUMN)
        page.evaluate("() => window.appBookmark.openBookmarkDrawer()")
        page.wait_for_timeout(100)
        # Partway through the slide the tooltip keeps its place in the moving column (8px in from its left edge).
        mid = page.evaluate(_COLUMN)
        assert before["appLeft"] + 10 < mid["appLeft"], (before, mid)
        assert abs(mid["left"] - (mid["appLeft"] + 8)) < 2, (before, mid)
        page.wait_for_selector("#bookmark-drawer:not([hidden])")
        page.wait_for_timeout(700)
        m = page.evaluate(_COLUMN)
        assert m["appLeft"] > mid["appLeft"] + 10, (mid, m)   # the check above was partway, not at the end
        assert m["appLeft"] > before["appLeft"] + 50, (before, m)   # the column moved right
        assert page.evaluate("() => !document.getElementById('note-tooltip').hidden"), m
        assert m["left"] >= m["appLeft"] - 0.5 and m["right"] <= m["appRight"] + 0.5, m
        assert m["right"] <= m["drawer"]["left"] + 0.5 or m["left"] >= m["drawer"]["right"] - 0.5, m
    finally:
        ctx.close()
