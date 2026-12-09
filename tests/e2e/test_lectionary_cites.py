"""E2E: 전례독서의 인용 칩, 주석, 병행 본문 ※. 설정 「인용·주석 표시」를 따른다(ADR-038 §3).

장 화면처럼 설정과 상관없이 늘 그리고, 설정(`body.cites-shown`)이 보이고 감춘다. 켜져 있으면(기본값) 장 화면과 같은
표시가 보인다. 꺼져 있으면 칩과 ※는 화면 구조(DOM)에 있되 보이지 않고, 어절 주석은 보통 글자다(단추 역할, 키보드
정지점, 이름이 없고 눌러도 툴팁이 열리지 않는다). 설정을 켜고 끌 때 다시 그리지 않는다(settings-ui.js applyCiteShow,
구현하며 정함 2026-11-08). 날짜마다 실데이터의 어느 표시가 있는지는 다음과 같다(2026-11-08 확인, 2027-08-29는 2026-12-09 확인).

  2026-11-29 대림1주 나해: 복음 마르 13:26에 칩 「(다니 7:13-14)」
  2027-08-29 성 세례 요한의 참수: 제1독서 예레 1:4-10의 4절 끝에 어절 없는 주석(※). 2026-12-20 제1독서 사무하 7:1의
    어절 없는 주석은 웹 성경에서 들여오며 병행 ※가 되었다(데이터 저장소 ADR-073)
  2026-07-19 연중16주 가해: 제1독서 창세 28:10-19상. 19절 주석 「베델」과 반절 자르기가 한 절에서 만난다
  2027-07-04 연중14주 나해: 제1독서 사무하 5:1-5, 9-10의 병행 본문 ※
  2027-01-10 주님의 세례: 제1독서 창세 1:1-5의 1절 ※와 2절 주석 「기운」, 복음 마르 1:11 뒤에 칩

실데이터(data/ 서브모듈)가 필요하다. 로컬 전용이다(CLAUDE.md 「테스트」).
"""
import pytest

from .conftest import CITE_SHOW_OFF, NOTE_TOOLTIP_OPEN, RECORD_ANNOUNCEMENTS, open_settings

BASE = "http://localhost:8080"

WORD = ".note-anchor:not(.note-anchor--variant)"

# 날짜마다 시험할 슬롯과 그 슬롯의 표시. 세는 범위를 그 슬롯으로 좁혀, 같은 날 다른 독서에 표시가 더해져도 깨지지 않는다.
OFF_CASES = {
    "2026-11-29": ("gospel", ".cite-chip"),
    "2027-08-29": ("first", ".note-anchor--variant"),
    "2026-07-19": ("first", WORD),
    "2027-07-04": ("first", ".parallel-anchor"),
}

# 2027-01-10 주님의 세례 — 어절 주석, 변형 ※, 칩이 한 화면에 있다. 설정을 켜고 끄는 시험이 쓴다.
BAPTISM = "lectionary/2027-01-10"
B_WORD = f".lect-reading[data-slot='first'] {WORD}"
B_VARIANT = ".lect-reading[data-slot='first'] .note-anchor--variant"
B_CHIP = ".lect-reading[data-slot='gospel'] .cite-chip"

# 지금 화면의 세 표시를 window.__drawn에 잡아 둔다. 설정을 바꾼 뒤 같은 노드가 문서에 남아 있으면 다시 그리지 않은 것이다.
_KEEP_DRAWN = f"""() => {{
  window.__drawn = [{B_WORD!r}, {B_VARIANT!r}, {B_CHIP!r}].map((sel) => document.querySelector(sel));
  return window.__drawn.every(Boolean);
}}"""
_SAME_DRAWN = f"""() => [{B_WORD!r}, {B_VARIANT!r}, {B_CHIP!r}]
  .every((sel, i) => window.__drawn[i].isConnected && document.querySelector(sel) === window.__drawn[i])"""

# 어절 주석의 단추 속성과, 칩과 변형 ※가 보이는지(계산된 display가 none이 아닌지)
_STATE = f"""() => {{
  const w = document.querySelector({B_WORD!r});
  const shown = (sel) => getComputedStyle(document.querySelector(sel)).display !== 'none';
  return {{
    role: w.getAttribute('role'), tabindex: w.getAttribute('tabindex'), label: w.getAttribute('aria-label'),
    chip: shown({B_CHIP!r}), variant: shown({B_VARIANT!r}),
  }};
}}"""
ON_STATE = {"role": "button", "tabindex": "0", "label": "기운 주석 보기", "chip": True, "variant": True}
OFF_STATE = {"role": None, "tabindex": None, "label": None, "chip": False, "variant": False}


_COPY_SLOT = """
(slot) => {
  const articles = document.querySelectorAll(`.lect-reading[data-slot='${slot}'] article.chapter-text`);
  const verses = [...articles].flatMap((a) => [...a.querySelectorAll('.verse')]);
  const r = document.createRange();
  r.setStartBefore(verses[0]);
  r.setEndAfter(verses[verses.length - 1]);
  const sel = window.getSelection();
  sel.removeAllRanges();
  sel.addRange(r);
  const dt = new DataTransfer();
  articles[0].dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: dt }));
  return dt.getData('text/plain');
}
"""


def _open(page, path):
    page.goto(f"{BASE}/{path}")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    page.wait_for_timeout(100)


def _press(page, loc):
    """높이 0인 ※ 상자를 실제 마우스로 누른다. Playwright의 `click()`은 이런 상자를 화면 안으로 스크롤하지 못한다."""
    loc.evaluate("e => window.scrollBy({ top: e.getBoundingClientRect().top - window.innerHeight / 2, behavior: 'instant' })")
    box = loc.bounding_box()
    page.mouse.click(box["x"] + box["width"] / 2, box["y"])


def test_cite_chip_shows_in_lectionary_and_opens_sheet(desktop_context):
    """기본값(켬)에서 복음 마르 13:26 뒤에 인용 칩이 보이고, 누르면 인용 시트가 열린다. 시트는 장 화면과 같은 코드다."""
    page = desktop_context.new_page()
    _open(page, "lectionary/2026-11-29")
    chip = page.locator(".lect-reading[data-slot='gospel'] .cite-chip")
    assert chip.count() == 1
    chip.wait_for(state="visible")
    assert chip.inner_text() == "(다니 7:13-14)"
    chip.click()
    page.wait_for_selector("#cite-sheet:not([hidden])", timeout=8_000)
    page.keyboard.press("Escape")
    page.wait_for_function("() => document.getElementById('cite-sheet').hidden")
    # 칩은 인용한 26절의 줄 바로 뒤에 있다(한 절이 인용으로 나뉘면 줄 번호가 「26a」처럼 붙는다)
    assert page.evaluate("""() => {
      const chip = document.querySelector(".lect-reading[data-slot='gospel'] .cite-chip");
      return /^26/.test(chip.previousElementSibling.getAttribute('data-vref'));
    }""")


def test_a_sheet_opened_under_the_dropped_calendar_closes_the_calendar(mobile_context):
    """작은 화면에서 달력을 연 채 밀려난 전례독서의 인용 칩을 누르면 달력이 닫히고 인용 시트가 열린다. 달력은 다른 시트보다 위 층이라, 두면 시트가
    그 아래에 열리고 Esc가 달력부터 닫는다(코드 리뷰 2026-11-28, ADR-058 §3, overlay.js `open`)."""
    page = mobile_context.new_page()
    _open(page, "lectionary/2026-11-29")
    page.evaluate("() => document.querySelector('#page-title button.title-view-btn').click()")
    page.wait_for_selector(".cal-picker:not([hidden])")
    page.wait_for_timeout(400)
    page.evaluate("() => document.querySelector(\".lect-reading[data-slot='gospel'] .cite-chip\").click()")
    page.wait_for_selector("#cite-sheet:not([hidden])", timeout=8_000)
    page.wait_for_timeout(400)
    assert page.evaluate("""() => { const p = document.querySelector('.cal-picker'); return [p.hidden || p.classList.contains('drop-closing'),
        document.querySelector('.cal-picker-trigger').getAttribute('aria-expanded')]; }""") == [True, "false"]
    page.keyboard.press("Escape")
    page.wait_for_function("() => document.getElementById('cite-sheet').hidden")
    assert page.evaluate("getComputedStyle(document.getElementById('app')).transform") == "none"
    # 칩을 눌러도 포커스가 옮겨 가지 않는 아이폰처럼(스크립트의 click) 포커스가 달력 안에 있었어도, 시트는 달력 아이콘이 아니라 칩으로 돌려준다
    assert page.evaluate("() => document.activeElement === document.querySelector(\".lect-reading[data-slot='gospel'] .cite-chip\")")


def test_one_escape_closes_the_note_tooltip_before_the_dropped_calendar(mobile_context):
    """작은 화면에서 달력을 연 채 밀려난 전례독서의 주석 어절을 누르면 툴팁이 달력 위에 열린다. Esc 한 번은 툴팁만 닫고, 다음 Esc가 달력을 닫는다
    (코드 리뷰 2026-11-28). 작은 화면의 달력은 뒤를 막지 않아 두 층이 함께 열릴 수 있다(ADR-058 §3)."""
    page = mobile_context.new_page()
    _open(page, "lectionary/2026-07-19")
    page.evaluate("() => document.querySelector('#page-title button.title-view-btn').click()")
    page.wait_for_selector(".cal-picker:not([hidden])")
    page.wait_for_timeout(400)
    anchor = page.locator(".lect-reading[data-slot='first'] article.chapter-text .note-anchor")
    # 밀려난 화면은 달력의 높이만큼 아래에 그려지므로, 어절이 달력 아래에 보이게 직접 스크롤한다
    anchor.evaluate("""e => window.scrollBy({ top: e.getBoundingClientRect().top - (document.querySelector('.cal-picker').getBoundingClientRect().bottom + 120),
        behavior: 'instant' })""")
    page.wait_for_timeout(200)
    box = anchor.bounding_box()
    page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.wait_for_function(NOTE_TOOLTIP_OPEN)
    calendar_open = "() => { const p = document.querySelector('.cal-picker'); return !p.hidden && !p.classList.contains('drop-closing'); }"
    assert page.evaluate(calendar_open)
    page.keyboard.press("Escape")
    page.wait_for_timeout(300)
    assert not page.evaluate(NOTE_TOOLTIP_OPEN)
    assert page.evaluate(calendar_open)   # 달력은 남는다
    assert page.get_attribute("#page-title button.title-view-btn", "aria-expanded") == "true"
    page.keyboard.press("Escape")
    page.wait_for_timeout(500)
    assert not page.evaluate(calendar_open)


def test_note_tooltip_opens_below_the_dropped_calendar_not_under_it(mobile_context):
    """작은 화면에서 달력을 연 채 달력 바로 아래의 주석 어절을 누르면, 툴팁은 어절 위(달력에 가려지는 자리)가 아니라
    달력의 아래 끝 밑에 열려 보인다(코드 리뷰 2026-11-28). 달력은 툴팁보다 위 층이다(ADR-058 §3). 달력 아래로 밀려난 탭 줄에도 가리지 않는다
    (사용자 결정 2026-11-30)."""
    page = mobile_context.new_page()
    _open(page, "lectionary/2026-07-19")
    page.evaluate("() => document.querySelector('#page-title button.title-view-btn').click()")
    page.wait_for_selector(".cal-picker:not([hidden])")
    page.wait_for_timeout(400)
    anchor = page.locator(".lect-reading[data-slot='first'] article.chapter-text .note-anchor")
    # 어절이 달력 바로 아래(툴팁이 어절 위에 들어갈 만큼 떨어지지 않은 자리)에 보이게 직접 스크롤한다
    anchor.evaluate("""e => window.scrollBy({ top: e.getBoundingClientRect().top - (document.getElementById('lect-tabs-slot').getBoundingClientRect().bottom + 40),
        behavior: 'instant' })""")
    page.wait_for_timeout(200)
    box = anchor.bounding_box()
    page.mouse.click(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
    page.wait_for_function(NOTE_TOOLTIP_OPEN)
    m = page.evaluate("""() => {
        const tip = document.querySelector('#note-tooltip').getBoundingClientRect();
        const cal = document.querySelector('.cal-picker').getBoundingClientRect();
        const hit = document.elementFromPoint(tip.left + tip.width / 2, tip.top + Math.min(tip.height / 2, 12));
        const tabs = document.getElementById('lect-tabs-slot').getBoundingClientRect();
        return { tipTop: tip.top, calBottom: cal.bottom, tabsBottom: tabs.bottom, shown: !!hit && !!hit.closest('#note-tooltip') };
    }""")
    assert m["tipTop"] >= m["tabsBottom"] > m["calBottom"], m
    assert m["shown"], m


def test_note_tooltip_closes_when_the_calendar_moves_the_screen(mobile_context):
    """툴팁은 창에 고정된 자리라, 달력이 화면을 밀거나 올리면 어절에서 떨어져 남았다(열면 달력 밑에 가리고, 닫으면 엉뚱한 줄 위에 떴다.
    코드 리뷰 2026-11-28). 그래서 달력이 화면을 옮길 때 툴팁을 닫는다(drop-panel.js `dropNoteTooltip`). 아이콘의 그림을 누르는 경우다."""
    page = mobile_context.new_page()
    _open(page, "lectionary/2026-07-19")
    page.wait_for_selector("#launch-screen", state="detached")
    anchor = page.locator(".lect-reading[data-slot='first'] article.chapter-text .note-anchor")
    icon = page.locator("#page-title button.title-view-btn svg")

    def tap(loc):   # 그 자리를 누른다. 아이콘이면 누른 요소(e.target)가 그림(SVG)이다
        b = loc.bounding_box()
        page.mouse.click(b["x"] + b["width"] / 2, b["y"] + b["height"] / 2)

    anchor.evaluate("e => window.scrollBy({ top: e.getBoundingClientRect().top - 400, behavior: 'instant' })")
    page.wait_for_timeout(200)
    tap(anchor)
    page.wait_for_function(NOTE_TOOLTIP_OPEN)
    tap(icon)   # 달력을 연다. 화면이 밀려난다
    page.wait_for_selector(".cal-picker:not([hidden])")
    page.wait_for_timeout(500)
    assert not page.evaluate(NOTE_TOOLTIP_OPEN)

    anchor.evaluate("""e => window.scrollBy({ top: e.getBoundingClientRect().top - (document.getElementById('lect-tabs-slot').getBoundingClientRect().bottom + 40),
        behavior: 'instant' })""")
    page.wait_for_timeout(200)
    tap(anchor)
    page.wait_for_function(NOTE_TOOLTIP_OPEN)
    tap(icon)   # 달력을 닫는다. 화면이 올라간다
    page.wait_for_selector(".cal-picker", state="hidden")
    assert not page.evaluate(NOTE_TOOLTIP_OPEN)


def test_note_anchor_survives_half_verse_cut_and_opens_tooltip(desktop_context):
    """창세 28:10-19상: 19절을 「그 곳을 베델이라 불렀다.」까지 자르고도 어절 「베델」의 주석 자리가 남아, 누르면 툴팁이 열린다.
    주석은 반절 자르기 앞에 감싼다(lectionary.js buildReading)."""
    page = desktop_context.new_page()
    _open(page, "lectionary/2026-07-19")
    first = ".lect-reading[data-slot='first'] article.chapter-text"
    anchor = page.locator(f"{first} .note-anchor")
    assert anchor.count() == 1
    assert anchor.inner_text() == "베델"
    assert anchor.get_attribute("role") == "button"
    assert "루즈" not in page.inner_text(first)
    assert "그 곳을 베델이라 불렀다." in page.inner_text(first)
    anchor.click()
    tip = page.locator("#note-tooltip")
    tip.wait_for(state="visible")
    assert "하느님의 집" in tip.inner_text()


def test_anchorless_note_marker_and_parallel_marker(desktop_context):
    """어절 없는 주석은 절 끝의 ※(변형 표시)로, 병행 본문은 단락 첫 절 앞의 ※로 보이고 둘 다 누르면 툴팁이 열린다."""
    page = desktop_context.new_page()
    _open(page, "lectionary/2027-08-29")
    mark = page.locator(".lect-reading[data-slot='first'] .note-anchor--variant")
    assert mark.count() == 1
    # ※ 상자는 높이가 0이라(장 화면도 같다) Playwright의 「보임」 판정과 클릭 준비 검사를 통과하지 못한다.
    # 그래서 계산된 display로 보고 마우스로 누른다.
    assert mark.evaluate("e => getComputedStyle(e).display") != "none"
    _press(page, mark)
    page.locator("#note-tooltip").wait_for(state="visible")

    _open(page, "lectionary/2027-07-04")
    par = page.locator(".lect-reading[data-slot='first'] .parallel-anchor")
    assert par.count() == 1
    assert par.evaluate("e => getComputedStyle(e).display") != "none"
    _press(page, par)
    tip = page.locator("#note-tooltip")
    tip.wait_for(state="visible")
    assert "1역대" in tip.inner_text()


@pytest.mark.parametrize("date", list(OFF_CASES))
def test_setting_off_hides_aids_and_leaves_plain_words(desktop_context, date):
    """설정이 꺼져 있어도 칩, 변형 ※, 병행 ※는 화면 구조에 있되 보이지 않는다(계산된 display가 none이라 키보드도 닿지
    않는다). 어절 주석은 단추 역할, 키보드 정지점, 이름이 없는 보통 글자이고 눌러도 툴팁이 열리지 않는다."""
    desktop_context.add_init_script(CITE_SHOW_OFF)
    page = desktop_context.new_page()
    _open(page, f"lectionary/{date}")
    assert page.evaluate("() => document.body.classList.contains('cites-shown')") is False
    slot, aid = OFF_CASES[date]
    loc = page.locator(f".lect-reading[data-slot='{slot}'] {aid}")
    assert loc.count() == 1
    if aid == WORD:
        assert loc.evaluate("e => [e.getAttribute('role'), e.getAttribute('tabindex'), e.getAttribute('aria-label')]") == [None, None, None]
        assert loc.evaluate("e => e.tabIndex") < 0
        assert loc.inner_text() == "베델"   # 글자는 그대로 보인다
        loc.click()
        page.wait_for_timeout(200)
        assert page.evaluate(NOTE_TOOLTIP_OPEN) is False
    else:
        assert loc.evaluate("e => getComputedStyle(e).display") == "none"


def test_toggle_in_settings_follows_without_redraw(desktop_context):
    """전례독서를 보는 채로 설정 「인용·주석 표시」를 끄면 칩과 ※가 사라지고 어절 주석이 보통 글자가 되며, 켜면 돌아온다.
    다시 그리지 않으므로 그린 노드가 그대로이고 데스크톱 설정 팝오버도 열린 채 남는다. 결과를 알린다."""
    page = desktop_context.new_page()
    _open(page, BAPTISM)
    page.evaluate(RECORD_ANNOUNCEMENTS)
    assert page.evaluate(_KEEP_DRAWN)
    assert page.evaluate(_STATE) == ON_STATE

    popover = open_settings(page)
    sw = popover.get_by_role("switch", name="인용·주석 표시")
    assert sw.is_checked() is True
    sw.click()
    page.wait_for_function("() => window.__said.includes('인용 본문·주석 숨김')")
    assert page.evaluate(_STATE) == OFF_STATE
    assert page.evaluate(_SAME_DRAWN)
    assert popover.is_visible()
    assert sw.is_checked() is False
    assert page.evaluate("() => localStorage.getItem('bible-cite-show')") == "0"

    sw.click()
    page.wait_for_function("() => window.__said.at(-1) === '인용 본문·주석 표시'")
    assert page.evaluate(_STATE) == ON_STATE
    assert page.evaluate(_SAME_DRAWN)
    assert popover.is_visible()
    assert page.evaluate("() => localStorage.getItem('bible-cite-show')") == "1"


def test_synced_value_follows_without_redraw(desktop_context):
    """다른 기기에서 동기화된 값은 `window.applyCiteShow`로 들어온다(sync/state-machine.js). 끈 값이 오면 열린 주석 툴팁이
    닫히고 어절 주석이 보통 글자가 되며, 켠 값이 오면 다시 단추가 된다. 화면은 다시 그리지 않는다."""
    page = desktop_context.new_page()
    _open(page, BAPTISM)
    assert page.evaluate(_KEEP_DRAWN)
    word = page.locator(B_WORD)
    word.click()
    page.wait_for_function(NOTE_TOOLTIP_OPEN)

    page.evaluate("() => window.applyCiteShow(false)")
    assert page.evaluate(NOTE_TOOLTIP_OPEN) is False
    assert page.evaluate(_STATE) == OFF_STATE
    assert page.evaluate(_SAME_DRAWN)
    word.click()
    page.wait_for_timeout(200)
    assert page.evaluate(NOTE_TOOLTIP_OPEN) is False

    page.evaluate("() => window.applyCiteShow(true)")
    assert page.evaluate(_STATE) == ON_STATE
    assert page.evaluate(_SAME_DRAWN)
    word.click()
    page.wait_for_function(NOTE_TOOLTIP_OPEN)
    assert "옮길 수도 있다" in page.locator("#note-tooltip").inner_text()


def test_copy_leaves_out_chip_and_markers(desktop_context):
    """복사한 글에는 칩 「(다니 7:13-14)」와 ※가 들어가지 않는다(장 화면의 복사와 같다)."""
    page = desktop_context.new_page()
    _open(page, "lectionary/2026-11-29")
    assert page.locator(".lect-reading[data-slot='gospel'] .cite-chip").count() == 1   # 화면에 있는 칩이 복사에서 빠지는지 본다
    text = page.evaluate(_COPY_SLOT, "gospel")
    assert "(다니 7:13" not in text
    assert "사람의 아들이 구름을 타고" in text
    assert text.rstrip().endswith("(공동번역성서)")

    _open(page, "lectionary/2027-08-29")
    assert page.locator(".lect-reading[data-slot='first'] .note-anchor--variant").count() == 1
    first = page.evaluate(_COPY_SLOT, "first")
    assert "※" not in first


@pytest.mark.parametrize("cite_show", ["on", "off"])
def test_space_between_verses_survives_a_verse_end_cite_chip(desktop_context, cite_show):
    """부활 4주일(2026-04-26) 제2독서 1베드 2:19-25의 22절과 24절은 절 끝이 인용이라 그 뒤에 칩이 붙는다. 칩을 복사에서 빼거나 설정을
    꺼 감춰도 절 사이 공백이 남는다(「없었습니다. 그분은」). 전례독서가 칩을 늘 그리면서 main의 「없었습니다. 그분은」이
    「없었습니다.그분은」으로 붙었다(코드 리뷰 2026-11-09). 그 공백은 이제 칩 뒤에 있다(views.js citePieceSpace)."""
    if cite_show == "off":
        desktop_context.add_init_script(CITE_SHOW_OFF)
    page = desktop_context.new_page()
    _open(page, "lectionary/2026-04-26")
    assert "1베드 2:19-25" in page.inner_text(".lect-reading[data-slot='second'] .lect-ref")
    text = page.evaluate(_COPY_SLOT, "second")
    assert "거짓이 없었습니다. 그분은 모욕을" in text, text
    assert "상처는 나았습니다. 여러분이 전에는" in text, text
    # 화면 글에서 절 머리의 보이지 않는 글자(U+2060, 절 번호와 본문을 묶는다)는 뺀다
    shown = page.inner_text(".lect-reading[data-slot='second'] article.chapter-text").replace("\u2060", "")
    if cite_show == "off":
        assert "거짓이 없었습니다. 그분은" in shown and "나았습니다. 여러분이" in shown, shown
    else:
        assert "거짓이 없었습니다.(이사 53:9) 그분은" in shown, shown
