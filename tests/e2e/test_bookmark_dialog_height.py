"""E2E: 북마크 대화상자는 보이는 화면의 높이 안에 있고, 넘치는 내용은 안에서 스크롤한다(known-issues §94).

휴대폰을 가로로 들면(844×390, 667×375) 저장 대화상자가 화면보다 높아 제목과 단추가 화면 밖으로 잘렸다. 대화상자의 높이를
화면 높이(위아래 안전 영역과 여백을 뺀 것)로 묶고 넘치는 내용은 대화상자 안에서 스크롤한다. 저장 위치 목록은 대화상자 위에
겹쳐 열리지 않고 대화상자 안에 펼쳐져, 스크롤해서 닿을 수 있다. 세로 화면에서는 전처럼 대화상자가 스크롤 없이 다 보인다.
안전 영역은 Chromium의 개발자 프로토콜로 흉내 낸다(`conftest.emulate_side_safe_areas`). 실제 iPhone이 아니다.
"""
import json

import pytest

from .conftest import BASE_URL, CLEAR_APP_STORAGE, IPHONE_UA, emulate_side_safe_areas

_FOLDERS = [{"type": "folder", "id": f"f{i}", "name": f"폴더 {i}", "children": [], "expanded": False} for i in range(6)]
_BM_GEN1 = {"type": "bookmark", "id": "bm-a", "bookId": "gen", "chapter": 1, "label": "창세 1장", "verseSpec": "all"}

SIZES = [
    ("844x390", {"width": 844, "height": 390}),
    ("667x375", {"width": 667, "height": 375}),
    ("320x568", {"width": 320, "height": 568}),
]


def _ctx(browser, viewport, font=18, store=None):
    ctx = browser.new_context(viewport=viewport, is_mobile=True, has_touch=True, user_agent=IPHONE_UA)
    store_js = f"localStorage.setItem('bible-bookmarks', {json.dumps(json.dumps(store or [], ensure_ascii=False))});"
    # One script: Playwright does not order separate init scripts, and this one must run after the wipe.
    ctx.add_init_script(CLEAR_APP_STORAGE + f"try {{ localStorage.setItem('bible-font-size', '{font}'); {store_js} }} catch(_) {{}}")
    return ctx


def _open_save(page, path="gen/1"):
    page.goto(f"{BASE_URL}/{path}")
    page.wait_for_selector("article.chapter-text .verse", timeout=20_000)
    page.locator(".title-bookmark-btn").click()


def _rect(page, sel):
    return page.evaluate(f"""() => {{
      const e = document.querySelector({sel!r}); const r = e.getBoundingClientRect();
      return {{ top: r.top, bottom: r.bottom, left: r.left, right: r.right, sh: e.scrollHeight, ch: e.clientHeight }};
    }}""")


def _inside(inner, outer, slack=0.5):
    return (inner["top"] >= outer["top"] - slack and inner["bottom"] <= outer["bottom"] + slack
            and inner["left"] >= outer["left"] - slack and inner["right"] <= outer["right"] + slack)


def _assert_reachable(page, modal, sel, vh, vw):
    """`sel`을 대화상자 안에서 스크롤해 보이게 하면 대화상자 안, 화면 안에 다 보인다."""
    page.evaluate(f"() => document.querySelector({sel!r}).scrollIntoView({{ block: 'nearest' }})")
    page.wait_for_timeout(50)
    box, panel = _rect(page, sel), _rect(page, modal)
    assert _inside(box, panel), (sel, box, panel)
    assert _inside(box, {"top": 0, "bottom": vh, "left": 0, "right": vw}), (sel, box)


@pytest.mark.parametrize("viewport", [s[1] for s in SIZES], ids=[s[0] for s in SIZES])
@pytest.mark.parametrize("font", [18, 24])
def test_save_dialog_fits_the_screen_and_scrolls_inside(browser, viewport, font):
    """저장 대화상자는 화면 안에 있고(위아래 여백 16px), 제목은 연 자리에서 보이며 「저장」 단추는 안에서 스크롤해 닿는다."""
    ctx = _ctx(browser, viewport, font)
    try:
        page = ctx.new_page()
        _open_save(page)
        page.wait_for_selector("#bm-save-modal:not([hidden])")
        page.wait_for_timeout(300)
        vh, vw = viewport["height"], viewport["width"]
        box = _rect(page, "#bm-save-modal")
        assert box["top"] >= 16 - 0.5 and box["bottom"] <= vh - 16 + 0.5, box
        assert _inside(_rect(page, "#bm-save-title"), {"top": 0, "bottom": vh, "left": 0, "right": vw})
        _assert_reachable(page, "#bm-save-modal", "#bm-save-body .bm-btn-primary", vh, vw)
        _assert_reachable(page, "#bm-save-modal", "#bm-save-title", vh, vw)
    finally:
        ctx.close()


def test_save_dialog_does_not_scroll_on_a_tall_portrait_screen(browser):
    """세로로 든 휴대폰(390×844)에서는 전처럼 대화상자가 스크롤 없이 다 보인다. 저장 위치 목록을 열어도 대화상자가 목록만큼
    늘어나 스크롤 없이 다 보인다(목록을 대화상자 위에 겹쳐 열면 스크롤하는 대화상자가 목록을 잘랐다)."""
    ctx = _ctx(browser, {"width": 390, "height": 844}, store=_FOLDERS)
    try:
        page = ctx.new_page()
        _open_save(page)
        page.wait_for_selector("#bm-save-modal:not([hidden])")
        page.wait_for_timeout(300)
        box = _rect(page, "#bm-save-modal")
        assert box["sh"] <= box["ch"], box
        page.locator("#bm-folder-combobox-btn").click()
        page.wait_for_timeout(300)
        box = _rect(page, "#bm-save-modal")
        assert box["sh"] <= box["ch"], box
        assert box["top"] >= 16 - 0.5 and box["bottom"] <= 844 - 16 + 0.5, box
        assert _inside(_rect(page, "#bm-save-modal .bm-folder-combobox-list"), box)
    finally:
        ctx.close()


@pytest.mark.parametrize("viewport", [s[1] for s in SIZES], ids=[s[0] for s in SIZES])
def test_folder_list_opens_inside_the_dialog_and_new_folder_is_reachable(browser, viewport):
    """저장 위치 목록은 대화상자 안에 펼쳐지고 보이게 스크롤되며, 맨 아래 「+ 새 폴더」를 눌러 새 폴더 대화상자를 열 수 있다.
    그전에는 목록이 대화상자 밖으로 겹쳐 열려 가로 화면과 320×568에서 화면 아래로 나갔다."""
    ctx = _ctx(browser, viewport, store=_FOLDERS)
    try:
        page = ctx.new_page()
        _open_save(page)
        page.wait_for_selector("#bm-save-modal:not([hidden])")
        page.wait_for_timeout(300)
        page.locator("#bm-folder-combobox-btn").click()
        page.wait_for_timeout(300)
        vh, vw = viewport["height"], viewport["width"]
        assert _inside(_rect(page, "#bm-save-modal .bm-folder-combobox-list"), _rect(page, "#bm-save-modal")), "목록이 대화상자 밖으로 나갔다"
        _assert_reachable(page, "#bm-save-modal", ".bm-folder-combobox-new button", vh, vw)
        page.locator(".bm-folder-combobox-new button").click()   # 눌리는 자리에 있어야 한다
        page.wait_for_selector("#bm-new-folder-modal:not([hidden])")
        page.wait_for_timeout(300)
        box = _rect(page, "#bm-new-folder-modal")
        assert box["top"] >= 16 - 0.5 and box["bottom"] <= vh - 16 + 0.5, box
        _assert_reachable(page, "#bm-new-folder-modal", "#bm-new-folder-confirm", vh, vw)
    finally:
        ctx.close()


@pytest.mark.parametrize("viewport", [s[1] for s in SIZES[:2]], ids=[s[0] for s in SIZES[:2]])
def test_merge_dialog_fits_the_screen(browser, viewport):
    """같은 장에 북마크가 있을 때 열리는 합치기 대화상자도 화면 안에 있고 단추에 닿는다(글자 24px)."""
    ctx = _ctx(browser, viewport, font=24, store=[_BM_GEN1])
    try:
        page = ctx.new_page()
        # 이 장에 북마크가 있으면 작은 화면의 헤더 단추가 숨으므로, 절 선택에서 북마크를 누른다.
        page.goto(f"{BASE_URL}/gen/1")
        page.wait_for_selector("article.chapter-text .verse", timeout=20_000)
        page.evaluate("() => enterVerseSelectMode('gen', 1)")
        page.wait_for_selector("#verse-select-bar:not([hidden])")
        page.click("#v1")
        page.click("#verse-select-bookmark-btn")
        page.wait_for_selector("#bm-merge-modal:not([hidden])")
        page.wait_for_timeout(300)
        vh, vw = viewport["height"], viewport["width"]
        box = _rect(page, "#bm-merge-modal")
        assert box["top"] >= 16 - 0.5 and box["bottom"] <= vh - 16 + 0.5, box
        last = page.evaluate("() => { const b = [...document.querySelectorAll('#bm-merge-modal button')].pop(); b.setAttribute('data-probe', ''); return true; }")
        assert last
        _assert_reachable(page, "#bm-merge-modal", "#bm-merge-modal [data-probe]", vh, vw)
    finally:
        ctx.close()


@pytest.mark.only_browser("chromium")
def test_save_dialog_stays_inside_the_landscape_safe_areas(browser):
    """가로로 든 iPhone 17(874×402, 좌우 62px, 아래 21px)에서 대화상자는 좌우 안전 영역과 아래 홈 표시줄 자리를 피한다."""
    viewport = {"width": 874, "height": 402}
    ctx = _ctx(browser, viewport, font=24)
    try:
        page = ctx.new_page()
        emulate_side_safe_areas(page, 62, 62, bottom=21)
        _open_save(page)
        page.wait_for_selector("#bm-save-modal:not([hidden])")
        page.wait_for_timeout(300)
        box = _rect(page, "#bm-save-modal")
        assert box["left"] >= 62 and box["right"] <= 874 - 62, box
        assert box["top"] >= 16 - 0.5 and box["bottom"] <= 402 - 21 + 0.5, box
    finally:
        ctx.close()


def test_focused_note_stays_visible_when_the_screen_gets_shorter(browser):
    """키보드가 화면을 줄이는 경우를 흉내 낸다(가로 844×390에서 높이 170). 대화상자는 줄어든 화면 안에 있고, 메모 칸을
    누르면(포커스) 대화상자 안에서 그 칸이 보이게 스크롤된다. iOS Safari의 키보드는 화면 높이를 줄이지 않으므로 실제 기기와 같지 않다."""
    ctx = _ctx(browser, {"width": 844, "height": 390})
    try:
        page = ctx.new_page()
        _open_save(page)
        page.wait_for_selector("#bm-save-modal:not([hidden])")
        page.wait_for_timeout(300)
        page.set_viewport_size({"width": 844, "height": 170})
        page.wait_for_timeout(300)
        box = _rect(page, "#bm-save-modal")
        assert box["top"] >= 16 - 0.5 and box["bottom"] <= 170 - 16 + 0.5, box
        page.evaluate("() => document.querySelector('#bm-note-input').focus()")
        page.wait_for_timeout(200)
        note = _rect(page, "#bm-note-input")
        assert note["top"] >= box["top"] - 0.5 and note["top"] < box["bottom"], (note, box)
    finally:
        ctx.close()
