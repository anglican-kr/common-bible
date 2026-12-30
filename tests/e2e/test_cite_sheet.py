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


# 시트의 장마다 절 번호와, 그 가운데 강조한 번호
_SHEET_VERSES = """() => [...document.querySelectorAll('#cite-sheet-body article')].map((a) => {
  const nums = [...a.querySelectorAll('.verse-num')];
  return { all: nums.map((n) => n.dataset.v), cited: nums.filter((n) => n.closest('.verse-highlight')).map((n) => n.dataset.v) };
})"""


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


def test_the_phone_sheet_hides_at_once_with_reduced_motion(browser):
    """「동작 줄이기」에서 휴대폰의 시트는 닫는 움직임이 없으므로 누르자마자 숨는다. 한도 시간(500ms) 동안 멈춰 서 있지 않는다(ADR-032 「구현」 4)."""
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, reduced_motion="reduce")
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(_COACHMARK_SEEN)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/matt/16")
        page.locator(".cite-chip").first.click()
        page.wait_for_selector("#cite-sheet:not([hidden])", timeout=8_000)
        assert page.evaluate("() => { document.getElementById('cite-sheet-close').click();"
                             " return document.getElementById('cite-sheet').hidden; }")
    finally:
        ctx.close()


def test_cite_sheet_dismissed_instantly_on_navigation(browser):
    """내비게이션(route) 시 인용 시트는 슬라이드 잔류 없이 즉시 사라진다.

    컨트롤러(`exitClass`)가 닫는 애니메이션의 끝까지 미루는 hide가 다음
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
            return { count: svgs.length, cls: svgs[0]?.getAttribute('class'), viewBox: svgs[0]?.getAttribute('viewBox'),
                     same: path?.getAttribute('d') === window.appHelpers.ICON_PATHS.caretLeft
                       && path?.getAttribute('d') === window.appHelpers.HEADER_ICON_PATHS.back };
        }""")
        # Phosphor caret-left(ADR-108)
        assert icon == {"count": 1, "cls": "title-back-icon", "viewBox": "0 0 256 256", "same": True}, icon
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


# ── 시트가 누른 칩을 가리지 않는다(ADR-022 §6, #1168) ──

_REVEAL_STATE = """() => { const c = document.querySelector('.cite-chip').getBoundingClientRect(); const s = document.getElementById('cite-sheet');
  return { chipBottom: c.bottom, sheetTop: s.offsetTop, sheetH: s.offsetHeight, roomWant: innerHeight - s.offsetTop, scrollY: scrollY,
           room: parseFloat(getComputedStyle(document.getElementById('app')).marginBottom), mode: s.dataset.sideMode || null }; }"""


def _ctx_at(browser, width, height, *, touch=False, reduced=False):
    ctx = browser.new_context(viewport={"width": width, "height": height}, has_touch=touch, is_mobile=touch,
                              reduced_motion="reduce" if reduced else "no-preference")
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(_COACHMARK_SEEN)
    page = ctx.new_page()
    return ctx, page


def _scroll_to(page, top):
    page.evaluate("(t) => window.scrollTo({ top: t, behavior: 'instant' })", top)
    page.wait_for_timeout(200)



def test_a_chip_on_the_last_lines_comes_up_above_the_sheet(browser):
    """휴대폰에서 장의 끝(마태 16장의 칩은 끝 가까이)까지 내려 칩을 누르면, 본문 아래에 시트 높이만큼 여백이 생기고 칩이 시트 위 끝의
    12px 위로 올라온다. 스크롤만으로는 문서가 더 내려갈 곳이 없어 올라오지 않는 자리다(휴대폰만, 사용자 결정 2026-12-24)."""
    ctx, page = _ctx_at(browser, 390, 844, touch=True)
    try:
        page.goto(f"{BASE}/matt/16")
        page.wait_for_selector(".cite-chip", timeout=10_000)
        page.wait_for_timeout(500)
        _scroll_to(page, 10**6)
        page.click(".cite-chip")
        page.wait_for_selector("#cite-sheet:not([hidden])")
        page.wait_for_timeout(1200)
        st = page.evaluate(_REVEAL_STATE)
        assert st["mode"] is None
        assert abs(st["room"] - st["roomWant"]) <= 1, st
        assert abs(st["chipBottom"] - (st["sheetTop"] - 12)) <= 2, st
    finally:
        ctx.close()


def test_a_chip_already_in_view_does_not_move(browser):
    """휴대폰에서 시트 위에 이미 보이는 칩을 누르면 창은 스크롤하지 않는다."""
    ctx, page = _ctx_at(browser, 390, 844, touch=True)
    try:
        page.goto(f"{BASE}/matt/21")
        page.wait_for_selector(".cite-chip", timeout=10_000)
        page.wait_for_timeout(500)
        top = page.evaluate("() => document.querySelector('.cite-chip').getBoundingClientRect().top + scrollY - 160")
        _scroll_to(page, top)
        before = page.evaluate("() => scrollY")
        page.click(".cite-chip")
        page.wait_for_selector("#cite-sheet:not([hidden])")
        page.wait_for_timeout(1000)
        assert page.evaluate("() => scrollY") == before
    finally:
        ctx.close()


def test_a_covered_chip_comes_up_above_a_sheet_ios_moved_up(browser):
    """레이아웃 뷰포트가 창보다 62px 길어(known-issues §93) CSS가 시트를 그만큼 올린 동안에도, 누른 칩은 보이는 시트의 위 끝에서 12px 위에 오고
    본문 아래의 여백은 시트가 가린 높이와 같다. Chromium은 이 상태를 만들지 못해 bars.js가 정하는 두 보정값을 직접 넣는다."""
    ctx, page = _ctx_at(browser, 390, 844, touch=True, reduced=True)
    try:
        page.goto(f"{BASE}/matt/21")
        page.wait_for_selector(".cite-chip", timeout=10_000)
        page.wait_for_timeout(500)
        _scroll_to(page, page.evaluate("() => document.querySelector('.cite-chip').getBoundingClientRect().bottom + scrollY - (innerHeight - 20)"))
        page.evaluate("""() => {
            const root = document.documentElement;
            root.classList.add('vv-shifted');
            root.style.setProperty('--vv-shift', '0px');
            root.style.setProperty('--vv-bottom-shift', '-62px');
            document.querySelector('.cite-chip').click();
        }""")
        page.wait_for_selector("#cite-sheet:not([hidden])")
        page.wait_for_timeout(1000)
        st = page.evaluate("""() => ({ chip: document.querySelector('.cite-chip').getBoundingClientRect().bottom,
            sheet: document.getElementById('cite-sheet').getBoundingClientRect().top, inner: innerHeight,
            room: parseFloat(document.documentElement.style.getPropertyValue('--cite-sheet-room')) })""")
        assert abs(st["chip"] - (st["sheet"] - 12)) <= 2, st
        assert abs(st["room"] - (st["inner"] - st["sheet"])) <= 2, st
    finally:
        ctx.close()


def test_closing_takes_the_room_away_with_the_sheet(browser):
    """닫으면 여백은 시트가 내려가는 동안 함께 줄어 0이 된다. 장의 끝에서 본문이 한 번에 튀지 않는다."""
    ctx, page = _ctx_at(browser, 390, 844, touch=True)
    try:
        page.goto(f"{BASE}/matt/16")
        page.wait_for_selector(".cite-chip", timeout=10_000)
        page.wait_for_timeout(500)
        _scroll_to(page, 10**6)
        page.click(".cite-chip")
        page.wait_for_selector("#cite-sheet:not([hidden])")
        page.wait_for_timeout(1200)
        assert page.evaluate(_REVEAL_STATE)["room"] > 0
        # The first frames after the close: the room shrinks over the sheet's exit instead of vanishing at once
        frames = page.evaluate("""() => new Promise((done) => {
            const app = document.getElementById('app'); const seen = [];
            document.getElementById('cite-sheet-close').click();
            const tick = () => { seen.push(parseFloat(getComputedStyle(app).marginBottom)); seen.length < 6 ? requestAnimationFrame(tick) : done(seen); };
            requestAnimationFrame(tick);
        })""")
        assert any(v > 0 for v in frames), frames
        page.locator("#cite-sheet").wait_for(state="hidden")
        page.wait_for_timeout(300)
        assert page.evaluate(_REVEAL_STATE)["room"] == 0
    finally:
        ctx.close()


def test_the_room_follows_a_drag_of_the_sheet(browser):
    """휴대폰에서 시트를 끌어 높이를 바꾸면 여백도 같은 높이로 따라간다. 끌어 올려 칩을 다시 가려도 창은 스크롤하지 않는다."""
    ctx, page = _ctx_at(browser, 390, 844)
    try:
        page.goto(f"{BASE}/matt/16")
        page.wait_for_selector(".cite-chip", timeout=10_000)
        page.wait_for_timeout(500)
        _scroll_to(page, 10**6)
        page.click(".cite-chip")
        page.wait_for_selector("#cite-sheet:not([hidden])")
        page.wait_for_timeout(1200)
        before = page.evaluate(_REVEAL_STATE)
        box = page.locator("#cite-sheet-handle").bounding_box()
        x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x, y - 120, steps=8)
        page.mouse.up()
        page.wait_for_timeout(400)
        after = page.evaluate(_REVEAL_STATE)
        assert after["sheetH"] > before["sheetH"] + 60, (before, after)
        assert abs(after["room"] - after["roomWant"]) <= 1, after
        assert after["scrollY"] == before["scrollY"]
    finally:
        ctx.close()


def test_a_chip_opened_from_the_keyboard_comes_up_at_once_with_reduced_motion(browser):
    """휴대폰에서 키보드로 연 칩(포커스가 든 칩)도 같고, 움직임 줄이기에서는 스크롤이 바로 옮겨진다."""
    ctx, page = _ctx_at(browser, 390, 844, touch=True, reduced=True)
    try:
        page.goto(f"{BASE}/matt/16")
        page.wait_for_selector(".cite-chip", timeout=10_000)
        page.wait_for_timeout(500)
        _scroll_to(page, 10**6)
        page.locator(".cite-chip").first.focus()
        page.keyboard.press("Enter")
        page.wait_for_selector("#cite-sheet:not([hidden])")
        page.wait_for_timeout(60)
        st = page.evaluate(_REVEAL_STATE)
        assert abs(st["chipBottom"] - (st["sheetTop"] - 12)) <= 2, st
    finally:
        ctx.close()


def test_the_panel_beside_the_text_has_no_room_and_no_scroll(browser):
    """두 열(1180px 이상)에서 인용된 구절은 본문 옆의 패널이라 여백도 스크롤도 없다."""
    ctx, page = _ctx_at(browser, 1280, 800)
    try:
        page.goto(f"{BASE}/matt/16")
        page.wait_for_selector(".cite-chip", timeout=10_000)
        page.wait_for_timeout(500)
        _scroll_to(page, 10**6)
        before = page.evaluate("() => scrollY")
        page.click(".cite-chip")
        page.wait_for_selector("#cite-sheet:not([hidden])")
        page.wait_for_timeout(800)
        st = page.evaluate(_REVEAL_STATE)
        assert st["mode"] == "dock" and st["room"] == 0 and st["scrollY"] == before, st
    finally:
        ctx.close()


def test_turning_the_chapter_closes_the_sheet_and_its_room(browser):
    """시트가 열린 채 장을 넘기면 시트가 닫히고 여백도 없어진다."""
    ctx, page = _ctx_at(browser, 390, 844, touch=True)
    try:
        page.goto(f"{BASE}/matt/16")
        page.wait_for_selector(".cite-chip", timeout=10_000)
        page.wait_for_timeout(500)
        _scroll_to(page, 10**6)
        page.click(".cite-chip")
        page.wait_for_selector("#cite-sheet:not([hidden])")
        page.wait_for_timeout(800)
        page.evaluate("() => window.navigate ? window.navigate('/matt/17') : (location.href = '/matt/17')")
        page.wait_for_function("() => location.pathname === '/matt/17'")
        page.locator("#cite-sheet").wait_for(state="hidden")
        page.wait_for_timeout(600)
        assert page.evaluate(_REVEAL_STATE)["room"] == 0
        assert page.evaluate("() => scrollY") == 0, "the new chapter starts at its top"
    finally:
        ctx.close()


def test_another_chip_pressed_while_open(browser):
    """시트가 열린 채 다른 칩을 누르면 끌어 바꾼 높이는 처음으로 돌아가고 여백도 그 높이로 맞춘다. 시트 위에 보이는 칩이면 창은
    스크롤하지 않고, 시트에 가린 칩(키보드로 연다)이면 시트 위로 올라온다(마태 21장에 칩이 여럿 있다)."""
    ctx, page = _ctx_at(browser, 390, 844)
    try:
        page.goto(f"{BASE}/matt/21")
        page.wait_for_selector(".cite-chip", timeout=10_000)
        page.wait_for_timeout(500)
        chips = page.locator(".cite-chip")
        assert chips.count() >= 3
        top = page.evaluate("() => document.querySelectorAll('.cite-chip')[0].getBoundingClientRect().top + scrollY - 120")
        _scroll_to(page, top)
        chips.nth(0).click()
        page.wait_for_selector("#cite-sheet:not([hidden])")
        page.wait_for_timeout(1000)
        first = page.evaluate(_REVEAL_STATE)
        box = page.locator("#cite-sheet-handle").bounding_box()
        x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x, y + 100, steps=8)   # lower it so a chip above shows
        page.mouse.up()
        page.wait_for_timeout(400)
        assert page.evaluate(_REVEAL_STATE)["sheetH"] < first["sheetH"] - 50
        before = page.evaluate("() => scrollY")
        chips.nth(0).click()   # in view above the lowered sheet
        page.wait_for_timeout(800)
        again = page.evaluate(_REVEAL_STATE)
        assert abs(again["sheetH"] - first["sheetH"]) <= 1, (first, again)
        assert abs(again["room"] - again["roomWant"]) <= 1, again
        assert again["scrollY"] == before
        # A chip further down, under the sheet: opened from the keyboard, it comes up above the sheet
        page.evaluate("() => document.querySelectorAll('.cite-chip')[2].focus({ preventScroll: true })")
        page.keyboard.press("Enter")
        page.wait_for_timeout(1200)
        st = page.evaluate("""() => { const c = document.querySelectorAll('.cite-chip')[2].getBoundingClientRect(); const s = document.getElementById('cite-sheet');
            return { bottom: c.bottom, sheetTop: s.offsetTop }; }""")
        assert st["bottom"] <= st["sheetTop"] - 10, st
    finally:
        ctx.close()



# ── 큰 화면의 1180px 아래: 아래에 떠 있는 패널의 자리(ADR-105 §5, #1169) ──

_FLOAT_STATE = """() => { const c = document.querySelector('.cite-chip').getBoundingClientRect(); const s = document.getElementById('cite-sheet');
  const r = s.getBoundingClientRect();
  return { at: s.dataset.at || null, chipTop: c.top, chipBottom: c.bottom, top: s.offsetTop, bottom: s.offsetTop + s.offsetHeight,
           boxTop: r.top, room: parseFloat(getComputedStyle(document.getElementById('app')).marginBottom), scrollY: scrollY,
           title: document.querySelector('.title-bar, #page-title')?.getBoundingClientRect().bottom ?? 0 }; }"""


def _put_chip_at(page, y, index=0):
    """Scroll so the chip's top stands y px from the window's top."""
    page.evaluate("([y, i]) => { const c = document.querySelectorAll('.cite-chip')[i]; window.scrollBy({ top: c.getBoundingClientRect().top - y, behavior: 'instant' }); }", [y, index])
    page.wait_for_timeout(200)


@pytest.mark.parametrize("width, height, touch", [(1133, 744, True), (1000, 800, False)], ids=["ipad-mini", "pc-narrow"])
def test_the_floating_panel_opens_over_the_text_when_it_would_cover_the_chip(browser, width, height, touch):
    """큰 화면의 1180px 아래에서 장 끝의 칩을 누르면 패널이 아래에 서면 칩을 가리므로 처음부터 제목 줄 아래에 뜬다. 본문 아래의 여백도
    스크롤도 없다(사용자 결정 2026-12-24, #1169)."""
    ctx, page = _ctx_at(browser, width, height, touch=touch)
    try:
        page.goto(f"{BASE}/matt/16")
        page.wait_for_selector(".cite-chip", timeout=10_000)
        page.wait_for_timeout(500)
        _scroll_to(page, 10**6)
        before = page.evaluate("() => scrollY")
        page.click(".cite-chip")
        page.wait_for_selector("#cite-sheet:not([hidden])")
        page.wait_for_timeout(800)
        st = page.evaluate(_FLOAT_STATE)
        assert st["at"] == "top", st
        assert st["bottom"] + 12 <= st["chipTop"], st
        assert st["room"] == 0 and st["scrollY"] == before, st
        assert page.locator("#cite-sheet-move").is_visible()
    finally:
        ctx.close()


def test_a_chip_the_bottom_panel_leaves_in_view_opens_it_at_the_bottom_and_the_place_is_not_kept(browser):
    """칩이 위쪽에 있으면 패널은 아래에 선다. 위로 옮긴 뒤 닫고 다시 열면 칩의 자리로 다시 정해 아래다(PM의 기본값, #1169)."""
    ctx, page = _ctx_at(browser, 1133, 744, touch=True)
    try:
        page.goto(f"{BASE}/matt/21")
        page.wait_for_selector(".cite-chip", timeout=10_000)
        page.wait_for_timeout(500)
        _put_chip_at(page, 160)
        page.locator(".cite-chip").first.click()
        page.wait_for_selector("#cite-sheet:not([hidden])")
        page.wait_for_timeout(800)
        assert page.evaluate(_FLOAT_STATE)["at"] is None
        page.click("#cite-sheet-move")   # a press sends it across
        page.wait_for_timeout(300)
        assert page.evaluate(_FLOAT_STATE)["at"] == "top"
        assert page.evaluate("() => document.getElementById('a11y-announce')?.textContent") == "인용된 구절을 위로 옮겼습니다."
        page.click("#cite-sheet-close")
        page.locator("#cite-sheet").wait_for(state="hidden")
        page.wait_for_timeout(300)
        page.locator(".cite-chip").first.click()
        page.wait_for_selector("#cite-sheet:not([hidden])")
        page.wait_for_timeout(800)
        assert page.evaluate(_FLOAT_STATE)["at"] is None
    finally:
        ctx.close()


def test_the_floating_panel_moves_by_drag_and_by_the_arrow_keys(browser):
    """머리의 손잡이를 끌어 창의 위 절반에 놓으면 위에, 아래 절반이면 아래에 선다. 위아래 화살표 키로도 옮긴다."""
    ctx, page = _ctx_at(browser, 1000, 800)
    try:
        page.goto(f"{BASE}/matt/21")
        page.wait_for_selector(".cite-chip", timeout=10_000)
        page.wait_for_timeout(500)
        _put_chip_at(page, 160)
        page.locator(".cite-chip").first.click()
        page.wait_for_selector("#cite-sheet:not([hidden])")
        page.wait_for_timeout(800)
        box = page.locator("#cite-sheet-move").bounding_box()
        x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x, 150, steps=10)
        page.mouse.up()
        page.wait_for_timeout(300)
        st = page.evaluate(_FLOAT_STATE)
        assert st["at"] == "top" and abs(st["boxTop"] - st["top"]) <= 1, st   # no leftover drag offset
        page.locator("#cite-sheet-move").focus()
        page.keyboard.press("ArrowDown")
        page.wait_for_timeout(200)
        assert page.evaluate(_FLOAT_STATE)["at"] is None
        page.keyboard.press("ArrowUp")
        page.wait_for_timeout(200)
        assert page.evaluate(_FLOAT_STATE)["at"] == "top"
    finally:
        ctx.close()


def test_a_chip_pressed_while_open_that_the_panel_covers_sends_it_across(browser):
    """열린 채 다른 칩을 눌렀는데 지금 자리의 패널이 그 칩을 가리면 반대쪽으로 옮긴다(PM의 기본값, #1169). 키보드로 열어도 같다."""
    ctx, page = _ctx_at(browser, 1133, 744, touch=True)
    try:
        page.goto(f"{BASE}/matt/21")
        page.wait_for_selector(".cite-chip", timeout=10_000)
        page.wait_for_timeout(500)
        _put_chip_at(page, 160)
        page.locator(".cite-chip").first.click()
        page.wait_for_selector("#cite-sheet:not([hidden])")
        page.wait_for_timeout(800)
        assert page.evaluate(_FLOAT_STATE)["at"] is None
        # Another chip down under the bottom panel, opened from the keyboard
        idx = page.evaluate("""() => { const s = document.getElementById('cite-sheet'); const top = s.offsetTop;
            return [...document.querySelectorAll('.cite-chip')].findIndex((c) => { const r = c.getBoundingClientRect(); return r.top > top + 10 && r.bottom < innerHeight - 10; }); }""")
        if idx < 0:
            pytest.skip("no chip under the panel in this window")
        page.evaluate("(i) => document.querySelectorAll('.cite-chip')[i].focus({ preventScroll: true })", idx)
        page.keyboard.press("Enter")
        page.wait_for_timeout(600)
        st = page.evaluate("""(i) => { const c = document.querySelectorAll('.cite-chip')[i].getBoundingClientRect(); const s = document.getElementById('cite-sheet');
            return { at: s.dataset.at || null, chipTop: c.top, bottom: s.offsetTop + s.offsetHeight }; }""", idx)
        assert st["at"] == "top" and st["bottom"] <= st["chipTop"], st
    finally:
        ctx.close()


def test_reopening_while_it_closes_keeps_the_place_the_chip_gave(browser):
    """닫히는 움직임(0.4초) 도중에 화면 아래쪽의 칩을 누르면 패널은 위에 뜨고, 앞의 닫기가 끝나는 때가 와도 그 자리를 지킨다(#1169)."""
    ctx, page = _ctx_at(browser, 1000, 800)
    try:
        page.goto(f"{BASE}/matt/16")
        page.wait_for_selector(".cite-chip", timeout=10_000)
        page.wait_for_timeout(500)
        _scroll_to(page, 10**6)
        page.click(".cite-chip")
        page.wait_for_selector("#cite-sheet[data-at='top']:not([hidden])")
        page.wait_for_timeout(600)
        page.click("#cite-sheet-close")
        page.wait_for_timeout(100)
        page.evaluate("() => document.querySelector('.cite-chip').click()")
        page.wait_for_timeout(1000)   # past both the cancelled exit and the new entry
        assert page.evaluate(_FLOAT_STATE)["at"] == "top"
    finally:
        ctx.close()


def test_close_reopen_close_in_quick_succession_hides_the_panel(browser):
    """닫고, 닫히는 도중에 다시 열고, 들어오는 도중에 다시 닫아도 패널은 끝내 숨는다(휴대폰과 큰 화면이 같은 닫기를 쓴다)."""
    ctx, page = _ctx_at(browser, 1000, 800)
    try:
        page.goto(f"{BASE}/matt/21")
        page.wait_for_selector(".cite-chip", timeout=10_000)
        page.wait_for_timeout(500)
        _put_chip_at(page, 160)
        page.locator(".cite-chip").first.click()
        page.wait_for_selector("#cite-sheet:not([hidden])")
        page.wait_for_timeout(600)
        page.evaluate("""() => new Promise((done) => {
            document.getElementById('cite-sheet-close').click();
            setTimeout(() => { document.querySelector('.cite-chip').click();
              setTimeout(() => { document.getElementById('cite-sheet-close').click(); done(); }, 80); }, 120);
        })""")
        page.locator("#cite-sheet").wait_for(state="hidden", timeout=3000)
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


def test_the_late_click_after_a_short_drag_does_not_send_the_panel_across(browser):
    """손잡이를 조금(8px) 끌다 놓으면 패널은 그 쪽에 남는다. 터치가 그 뒤에 늦게 보내는 click도 누르기로 치지 않는다(#1169)."""
    ctx, page = _ctx_at(browser, 1000, 800)
    try:
        page.goto(f"{BASE}/matt/21")
        page.wait_for_selector(".cite-chip", timeout=10_000)
        page.wait_for_timeout(500)
        _put_chip_at(page, 160)
        page.locator(".cite-chip").first.click()
        page.wait_for_selector("#cite-sheet:not([hidden])")
        page.wait_for_timeout(800)
        box = page.locator("#cite-sheet-move").bounding_box()
        x, y = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        page.mouse.move(x, y)
        page.mouse.down()
        page.mouse.move(x, y - 8, steps=2)
        page.mouse.up()
        page.evaluate("() => new Promise((r) => setTimeout(() => { document.getElementById('cite-sheet-move').click(); r(); }, 60))")
        page.wait_for_timeout(200)
        assert page.evaluate(_FLOAT_STATE)["at"] is None
    finally:
        ctx.close()


def test_a_verse_printed_in_another_chapter_is_not_taken_for_the_cited_one(browser):
    """이사 41:6-7은 인쇄본이 40장의 19절 뒤에 싣는다(ADR-003). 1베드 1:25의 「이사 40:6-8」에는 나오지 않고, 넓혀 보기에서 강조하지도 않는다."""
    ctx, page = _open_chapter(browser, "1pet/1")
    try:
        page.locator(".cite-chip", has_text="이사 40:6-8").first.click()
        page.wait_for_selector("#cite-sheet-body article")
        assert page.evaluate(_SHEET_VERSES) == [{"all": ["6", "7", "8"], "cited": []}]
        page.click(".cite-sheet-ref-expand")
        page.wait_for_selector("#cite-sheet-body .verse-highlight")
        whole = page.evaluate(_SHEET_VERSES)
        assert [len(whole), "41:6" in whole[0]["all"], whole[0]["cited"]] == [1, True, ["6", "7", "8"]]
    finally:
        ctx.close()


def test_a_reference_over_three_chapters_shows_the_middle_one(browser):
    """이사 36장의 ※ 「2열왕 18:13-20:19」는 가운데 19장까지 보인다."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(_COACHMARK_SEEN)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/isa/36")
        page.wait_for_selector(".parallel-anchor", state="attached", timeout=10_000)
        page.locator(".parallel-anchor").first.dispatch_event("click")
        page.locator(".parallel-tooltip-ref", has_text="2열왕 18:13-20:19").click()
        page.wait_for_function("() => document.querySelectorAll('#cite-sheet-body article').length >= 2")
        verses = [a["all"] for a in page.evaluate(_SHEET_VERSES)]
        assert [(v[0], v[-1]) for v in verses] == [("13", "37"), ("1", "37"), ("1", "19")]
    finally:
        ctx.close()


def _open_cite(page, chip):
    page.locator(".cite-chip", has_text=chip).first.click()
    page.wait_for_selector("#cite-sheet-body article")


# 시트는 장 화면과 같은 함수로 본문을 그린다(views.js `appendVerses`, ADR-022 §6 「기본 본문」)
def test_the_sheet_writes_the_verse_number_as_the_chapter_does(browser):
    """시편 22:15는 두 반절로 나뉘어 실린다. 시트에서도 15ㄱ과 15ㄴ이고, 옮겨 실린 호세 13:14는 제 장까지 적는다."""
    ctx, page = _open_chapter(browser, "john/19")
    try:
        _open_cite(page, "시편 22:15")
        assert page.evaluate(_SHEET_VERSES)[0]["all"] == ["15ㄱ", "15ㄴ"]
        page.goto(f"{BASE}/1cor/15")
        page.wait_for_selector(".cite-chip")
        _open_cite(page, "호세 13:14")
        assert page.evaluate(_SHEET_VERSES)[0]["all"] == ["13:14"]
    finally:
        ctx.close()


@pytest.mark.parametrize("path, chip, text", [("matt/19", "마태 5:31-32", "“또한 ‘누구든지 아내를 버리려면 그에게 이혼장을 써주어라.’ 하신"),
                                              ("2pet/1", "마태 17:5", "구름 속에서 “이는 내 사랑하는 아들, 내 마음에 드는 아들이니 너희는 그의 말을 들어라.” 하는")])
def test_a_quote_inside_a_verse_keeps_its_spaces_in_the_sheet(browser, path, chip, text):
    """따옴표와 그 안의 글은 따로 그려지는 조각이다. 시트가 조각마다 공백을 붙여 「‘ 누구든지」가 되었다(2026-12-30까지)."""
    ctx, page = _open_chapter(browser, path)
    try:
        _open_cite(page, chip)
        drawn = page.evaluate("() => document.querySelector('#cite-sheet-body article').textContent.replace(/[\\u2060¶]/g, '')")
        assert text in drawn, drawn
    finally:
        ctx.close()


def test_the_sheets_verses_are_not_taken_for_the_pages_own(browser):
    """라우터는 문서의 `.verse[data-vref]`에서 읽던 절을 찾고, 절 선택과 복사도 `data-*`로 절을 고른다. 시트의 절에는 그 표시와 id가 없다."""
    ctx, page = _open_chapter(browser, "1pet/1")
    try:
        _open_cite(page, "이사 40:6-8")
        for _ in range(2):   # 인용한 절, 넓혀 보기
            assert page.evaluate("() => document.querySelectorAll('#cite-sheet-body .verse').length") > 0
            assert page.evaluate("() => document.querySelectorAll('#cite-sheet-body :is(.verse[id], [data-vref], [data-vkey], [data-chapter-ref])').length") == 0
            if page.locator(".cite-sheet-ref-expand").count():
                page.click(".cite-sheet-ref-expand")
                page.wait_for_selector("#cite-sheet-body .verse-highlight")
    finally:
        ctx.close()


# 시트의 줄과 그 사이의 간격. 줄은 절 번호(이어지는 줄은 빈 문자열), 간격은 클래스 이름이다
_SHEET_FLOW = """() => [...document.querySelectorAll('#cite-sheet-body article')].map((a) =>
  [...a.children].map((n) => n.classList.contains('verse') ? (n.querySelector('.verse-num')?.dataset.v ?? '') : n.className))"""


@pytest.mark.parametrize("path, chip, flow", [
    # 줄글은 단락 사이의 간격. 29절과 30절은 이어진 절이라 나누지 않는다
    ("1cor/10", "민수 14:16, 23, 29-30", [["16", "paragraph-break", "23", "paragraph-break", "29", "30"]]),
    # 이어진 절만 있으면 간격이 없다
    ("matt/19", "마태 5:31-32", [["31", "", "", "32"]]),
])
def test_a_verse_after_a_skipped_one_starts_a_paragraph_in_the_sheet(browser, path, chip, flow):
    """인용이 건너뛴 절 뒤의 절은 전례독서처럼 새 단락으로 시작한다(ADR-022 §6, ADR-038 §3, 사용자 결정 2026-12-30)."""
    ctx, page = _open_chapter(browser, path)
    try:
        _open_cite(page, chip)
        assert page.evaluate(_SHEET_FLOW)[:len(flow)] == flow
    finally:
        ctx.close()


def test_a_skipped_place_in_a_poem_is_a_stanza_gap_in_the_sheet(browser):
    """운문이면 연 사이의 간격이다. 1베드 2:24의 「이사 53:4, 12」는 두 절 사이에 행 구분 대신 연 구분을 둔다."""
    ctx, page = _open_chapter(browser, "1pet/2")
    try:
        _open_cite(page, "이사 53:4, 12")
        flow = page.evaluate(_SHEET_FLOW)[0]
        assert flow[flow.index("12") - 1] == "stanza-break" and flow.count("stanza-break") == 1, flow
        page.click(".cite-sheet-ref-expand")   # 장 전체에는 건너뛴 자리가 없다
        page.wait_for_selector("#cite-sheet-body .verse-highlight")
        whole = page.evaluate(_SHEET_FLOW)[0]
        assert whole[whole.index("12") - 1] == "hemistich-break", whole[whole.index("12") - 3:][:4]
    finally:
        ctx.close()
