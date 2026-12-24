"""E2E: 인용(cite) 바텀 시트 — 열기/닫기·Escape·포커스 복귀.

ADR-022 인용 시트의 생명주기가 ADR-032 공용 오버레이 컨트롤러로 이행된 뒤에도
칩 클릭 → 시트 열림, 닫기 버튼/Escape → 닫힘 + 포커스 복귀가 유지되는지 검증한다.
마태 16장에 실제 cite 칩(시편 62:12 · 잠언 24:12)이 있어 그 장으로 진입한다.
"""
import pytest

from .conftest import CLEAR_APP_STORAGE, assert_sheet_close_button

BASE = "http://localhost:8080"

# 첫 인용 상호작용 시 뜨는 코치마크 배너가 클릭을 가리지 않도록 미리 본 것으로 표시.
_COACHMARK_SEEN = "try { localStorage.setItem('bible-cite-coachmark-seen','1'); } catch(_) {}"


def _open_chapter(browser, path="matt/16"):
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(_COACHMARK_SEEN)
    page = ctx.new_page()
    page.goto(f"{BASE}/{path}")
    page.wait_for_selector(".cite-chip", timeout=10_000)
    return ctx, page


def _sheet_open(page) -> bool:
    return page.evaluate(
        "() => { const s = document.getElementById('cite-sheet');"
        " return !!s && !s.hidden && document.documentElement.classList.contains('cite-sheet-open'); }"
    )


def test_cite_chip_opens_sheet(browser):
    """cite 칩을 누르면 인용 시트가 열리고 <html>에 cite-sheet-open 클래스가 붙는다."""
    ctx, page = _open_chapter(browser)
    try:
        page.click(".cite-chip")
        page.wait_for_selector("#cite-sheet:not([hidden])", timeout=8_000)
        assert _sheet_open(page)
    finally:
        ctx.close()


def test_cite_sheet_close_button_restores_focus(browser):
    """닫기 버튼 → 시트가 닫히고 클래스가 제거되며 포커스가 원래 칩으로 복귀한다."""
    ctx, page = _open_chapter(browser)
    try:
        page.click(".cite-chip")
        page.wait_for_selector("#cite-sheet:not([hidden])", timeout=8_000)
        assert_sheet_close_button(page, "#cite-sheet-close")
        page.click("#cite-sheet-close")
        page.wait_for_function(
            "() => { const s = document.getElementById('cite-sheet'); return !!s && s.hidden; }",
            timeout=8_000,
        )
        assert not _sheet_open(page)
        # 포커스가 시트를 연 칩으로 돌아왔는지 (controller returnFocus).
        focused_is_chip = page.evaluate(
            "() => !!document.activeElement && document.activeElement.classList.contains('cite-chip')"
        )
        assert focused_is_chip
    finally:
        ctx.close()


def test_cite_sheet_escape_closes(browser):
    """compact 뷰에서 Escape → 시트가 닫힌다 (커스텀 2단계 Escape의 닫기 단계)."""
    ctx, page = _open_chapter(browser)
    try:
        page.click(".cite-chip")
        page.wait_for_selector("#cite-sheet:not([hidden])", timeout=8_000)
        page.keyboard.press("Escape")
        page.wait_for_function(
            "() => { const s = document.getElementById('cite-sheet'); return !!s && s.hidden; }",
            timeout=8_000,
        )
        assert not _sheet_open(page)
    finally:
        ctx.close()


def test_cite_sheet_dismissed_instantly_on_navigation(browser):
    """내비게이션(route) 시 인용 시트는 슬라이드 잔류 없이 즉시 사라진다.

    closeTransition 의 지연 hide(애니메이션 끝까지 panel.hidden 보류)가 다음
    화면 위에 남지 않도록, route() 가 동기적으로 hidden 을 강제하는지 검증한다
    (ADR-032; Cursor Bugbot "Cite sheet survives route mid-close").
    """
    ctx, page = _open_chapter(browser)
    try:
        page.click(".cite-chip")
        page.wait_for_selector("#cite-sheet:not([hidden])", timeout=8_000)
        # navigate() 는 route() 를 동기 호출하고, route() 의 동기 구간이 시트를
        # 강제로 hidden 처리한다 — 같은 JS 프레임에서 hidden 을 읽어 잔류 여부 확인.
        hidden_now = page.evaluate(
            "() => { window.navigate('/matt/17');"
            " return document.getElementById('cite-sheet').hidden; }"
        )
        assert hidden_now is True
    finally:
        ctx.close()


def test_cite_sheet_back_button_draws_the_shared_chevron(browser):
    """「› 더 보기」로 인용 하나를 펼치면 머리의 뒤로 단추가 보이고, 그 꺾쇠는 머리 아이콘 규격 하나(helpers.js headerIcon ·
    HEADER_ICON_PATHS.back)에서 온다 — index.html 의 정적 사본을 지웠다(known-issues §10). 단추를 누르면 목록으로 돌아가 숨는다."""
    ctx, page = _open_chapter(browser)
    try:
        page.click(".cite-chip")
        page.wait_for_selector("#cite-sheet:not([hidden])", timeout=8_000)
        assert page.locator("#cite-sheet-back").is_hidden()
        page.click(".cite-sheet-ref-expand >> nth=0")
        page.wait_for_selector("#cite-sheet-back:not([hidden])", timeout=8_000)
        icon = page.evaluate("""() => {
            const svgs = document.querySelectorAll('#cite-sheet-back svg');
            const path = svgs[0]?.querySelector('path');
            return { count: svgs.length, cls: svgs[0]?.getAttribute('class'), d: path?.getAttribute('d'),
                     width: path?.getAttribute('stroke-width'), same: path?.getAttribute('d') === window.appHelpers.HEADER_ICON_PATHS.back };
        }""")
        assert icon == {"count": 1, "cls": "title-back-icon", "d": "M15.5 5 8.5 12l7 7", "width": "2", "same": True}, icon
        page.click("#cite-sheet-back")
        page.wait_for_selector("#cite-sheet-back[hidden]", state="attached", timeout=8_000)
        # 다시 목록 — 본문은 비동기로 다시 그린다(_renderSheetBody), 단추는 그 전에 숨는다
        page.wait_for_selector(".cite-sheet-ref-expand", timeout=8_000)
    finally:
        ctx.close()


# 시트 본문 안에서 n번째 인용의 머리가 본문 위 끝에서 떨어진 거리, 본문의 스크롤, 포커스가 그 인용의 「더 보기」인가
_LIST_PLACE = """(n) => { const body = document.getElementById('cite-sheet-body');
  const btn = body.querySelector(`.cite-sheet-ref-expand[data-ref-index="${n}"]`);
  const head = btn.closest('.cite-sheet-ref-header');
  return { offset: Math.round(head.getBoundingClientRect().top - body.getBoundingClientRect().top), top: Math.round(body.scrollTop),
           focus: document.activeElement === btn }; }"""


def test_back_to_the_list_restores_its_place_and_focus(browser):
    """펼친 인용에서 뒤로 단추나 Esc로 목록에 돌아오면, 목록은 펼치기 전의 자리이고 포커스는 펼쳤던 인용의 「› 더 보기」다. 휴대폰의
    시트와 큰 화면의 오른쪽 패널(ADR-097)이 같다. Esc는 한 번에 목록으로만 돌아가고 시트는 다음 Esc에 닫힌다(ADR-092 §3의 원칙, #1062)."""
    for viewport in ({"width": 390, "height": 560}, {"width": 1280, "height": 800}):
        ctx = browser.new_context(viewport=viewport)
        ctx.add_init_script(CLEAR_APP_STORAGE)
        ctx.add_init_script(_COACHMARK_SEEN)
        page = ctx.new_page()
        try:
            page.goto(f"{BASE}/matt/16")
            page.wait_for_selector(".cite-chip", timeout=10_000)
            page.click(".cite-chip")
            page.wait_for_selector("#cite-sheet:not([hidden]) .cite-sheet-ref-expand[data-ref-index='1']", timeout=8_000)
            # 둘째 인용이 보이게 목록을 내린다. 내릴 것이 없으면(목록이 짧음) 0이다
            page.evaluate("() => { const b = document.getElementById('cite-sheet-body'); b.scrollTop = b.scrollHeight; }")
            page.wait_for_timeout(100)
            before = page.evaluate(_LIST_PLACE, 1)
            for how in ("back", "escape"):
                # Playwright의 누름은 단추를 화면 안으로 스크롤해 잰 자리를 바꾸므로 click 이벤트를 바로 보낸다
                page.locator(".cite-sheet-ref-expand[data-ref-index='1']").dispatch_event("click")
                page.wait_for_selector("#cite-sheet-back:not([hidden])", timeout=8_000)
                if how == "back":
                    page.click("#cite-sheet-back")
                else:
                    page.keyboard.press("Escape")
                page.wait_for_selector(".cite-sheet-ref-expand[data-ref-index='1']", timeout=8_000)
                after = page.evaluate(_LIST_PLACE, 1)
                where = (viewport, how, before, after)
                assert abs(after["offset"] - before["offset"]) <= 2 and abs(after["top"] - before["top"]) <= 2, where
                assert after["focus"], where
                # 단추의 이름에 인용이 있어 스크린 리더가 어느 인용인지 읽는다
                name = page.evaluate("() => document.activeElement.getAttribute('aria-label')")
                assert name.endswith(" 더 보기") and name != "› 더 보기", where
                assert _sheet_open(page), where   # Esc 한 번은 목록으로만 돌아간다
            page.keyboard.press("Escape")
            page.wait_for_selector("#cite-sheet", state="hidden", timeout=8_000)
        finally:
            ctx.close()


# ── 병행 본문 ※에서 연 시트의 제목(ADR-027, #1170) ──


def _title_state(page):
    return page.evaluate("""() => { const s = document.getElementById('cite-sheet'); const t = document.getElementById('cite-sheet-title');
        const h = s.querySelector('.dock-handle');
        return { title: t.textContent, labelledBy: document.getElementById(s.getAttribute('aria-labelledby'))?.textContent,
                 handle: h ? h.getAttribute('aria-label') : null }; }""")


@pytest.mark.parametrize("width, height", [(390, 844), (1000, 800), (1920, 1000)], ids=["phone", "narrow", "two-columns"])
def test_the_sheet_from_a_parallel_mark_is_titled_parallel_passage(browser, width, height):
    """인용 칩에서 열면 「인용된 구절」, 병행 본문 ※의 작은 창에서 참조를 누르면 「병행 본문」이다. 연 채로 오가면 제목도 바뀐다.
    두 열의 패널에서는 손잡이의 읽는 이름도 따라간다(누가복음 10장에 둘 다 있다)."""
    ctx = browser.new_context(viewport={"width": width, "height": height})
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(_COACHMARK_SEEN)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/luke/10")
        page.wait_for_selector(".cite-chip", timeout=10_000)
        page.wait_for_selector(".parallel-anchor", state="attached", timeout=10_000)
        page.locator(".cite-chip").first.click()
        page.wait_for_selector("#cite-sheet:not([hidden])")
        page.wait_for_timeout(500)
        st = _title_state(page)
        assert st["title"] == st["labelledBy"] == "인용된 구절", st
        if width >= 1180:
            assert st["handle"] == "인용된 구절 패널 자리", st
        # The ※ draws its mark in a box of no height: opened from the keyboard, as test_note_tooltip.py does
        page.locator(".parallel-anchor").first.focus()
        page.keyboard.press("Enter")
        page.wait_for_selector("#note-tooltip .parallel-tooltip-ref")
        page.keyboard.press("Tab")   # into the tooltip's ref (known-issues §74), then open it
        page.keyboard.press("Enter")
        page.wait_for_function("() => document.getElementById('cite-sheet-title').textContent === '병행 본문'")
        st = _title_state(page)
        assert st["labelledBy"] == "병행 본문", st
        if width >= 1180:
            assert st["handle"] == "병행 본문 패널 자리", st
            # The handle's menu reads the dock registration's name when it opens
            page.click("#cite-sheet .dock-handle")
            page.wait_for_selector(".dock-menu:not([hidden])")
            assert page.get_attribute(".dock-menu", "aria-label") == "병행 본문 패널 자리"
            page.keyboard.press("Escape")
            page.wait_for_selector(".dock-menu", state="hidden")
        # 다시 인용 칩에서 열면 「인용된 구절」로 돌아온다
        page.locator(".cite-chip").first.focus()   # the sheet may cover the chip on a narrow window
        page.keyboard.press("Enter")
        page.wait_for_function("() => document.getElementById('cite-sheet-title').textContent === '인용된 구절'")
        if width >= 1180:
            assert _title_state(page)["handle"] == "인용된 구절 패널 자리"
    finally:
        ctx.close()
