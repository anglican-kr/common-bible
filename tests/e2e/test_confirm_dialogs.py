"""E2E: 확인 창의 모양과 차례(ADR-095).

로그아웃, 북마크의 삭제 확인과 알림, 이미 저장된 북마크, 북마크 가져오기, 업데이트, 진단 정보 보내기 창은 단추를 세로로 쌓고 폭을
채운다. 주된 동작이 맨 위, 「취소」와 「나중에」가 맨 아래다. 큰 화면과 가로로 든 휴대폰에서는 가로 한 줄에 「취소」가 왼쪽, 주된 동작이
오른쪽 끝이다. 문서의 차례가 보이는 차례라 Tab도 그 차례로 간다. 처음 포커스와 Esc는 전과 같다.
"""

import pytest

from .conftest import BASE_URL, CLEAR_APP_STORAGE, IPHONE_UA, MOBILE_VIEWPORT, wait_app_ready

# 창마다 위에서 아래로 놓일 단추: (id, 모양)
DIALOGS = {
    "drive-disconnect-modal": [("drive-disconnect-keep", "fill"), ("drive-disconnect-delete", "danger"), ("drive-disconnect-cancel", "text")],
    "bm-confirm-modal": [("bm-confirm-ok", "danger"), ("bm-confirm-cancel", "text")],
    "bm-merge-modal": [("bm-merge-yes", "fill"), ("bm-merge-no", "outline"), ("bm-merge-cancel", "text")],
    "bm-import-modal": [("bm-import-merge", "fill"), ("bm-import-overwrite", "danger"), ("bm-import-cancel", "text")],
    "update-modal": [("update-modal-update", "fill"), ("update-modal-later", "text")],
    "diag-modal": [("diag-modal-send", "fill"), ("diag-modal-cancel", "text")],
}

# 창을 그대로 보이게 한다(모양만 볼 때). 단추의 동작은 아래 시험이 실제로 여는 창으로 본다.
SHOW = """(id) => { const m = document.getElementById(id); m.hidden = false; }"""
HIDE = """(id) => { const m = document.getElementById(id); m.hidden = true; }"""

BOXES = """(id) => [...document.getElementById(id).querySelectorAll('.confirm-actions > button')].map((b) => {
  const r = b.getBoundingClientRect();
  return { id: b.id, cls: b.className, x: r.x, y: r.y, w: r.width, h: r.height };
})"""


def _phone(browser, size=None, theme=None):
    ctx = browser.new_context(viewport=size or MOBILE_VIEWPORT, user_agent=IPHONE_UA, has_touch=True, is_mobile=True)
    script = CLEAR_APP_STORAGE + (f"\nlocalStorage.setItem('bible-theme', '{theme}');" if theme else "")
    ctx.add_init_script(script)
    page = ctx.new_page()
    page.goto(f"{BASE_URL}/")
    wait_app_ready(page)
    return ctx, page


@pytest.mark.parametrize("dialog", list(DIALOGS))
def test_buttons_are_stacked_main_action_first(browser, dialog):
    """단추는 세로로 쌓고 폭을 채운다. 문서의 차례가 위에서 아래의 차례이고, 채움과 테두리는 48px, 글자만은 44px이다(ADR-095 §3)."""
    ctx, page = _phone(browser)
    try:
        page.evaluate(SHOW, dialog)
        boxes = page.evaluate(BOXES, dialog)
        want = DIALOGS[dialog]
        assert [b["id"] for b in boxes] == [w[0] for w in want], "문서의 차례"
        ys = [b["y"] for b in boxes]
        assert ys == sorted(ys) and len(set(round(y) for y in ys)) == len(ys), "위에서 아래로 하나씩"
        widths = {round(b["w"]) for b in boxes}
        xs = {round(b["x"]) for b in boxes}
        assert len(widths) == 1 and len(xs) == 1, "폭을 채워 같은 폭"
        for b, (bid, kind) in zip(boxes, want):
            assert f"confirm-btn--{kind}" in b["cls"], bid
            assert round(b["h"]) >= (44 if kind == "text" else 48), (bid, b["h"])
        page.evaluate(HIDE, dialog)
    finally:
        ctx.close()


@pytest.mark.parametrize("theme", ["light", "dark"])
def test_filled_and_danger_buttons_use_the_visual_system_colors(browser, theme):
    """채움은 채움 단추의 색, 위험은 삭제 색의 테두리와 글자(채우지 않는다), 「취소」는 글자만이다. 다크도 같은 토큰이다."""
    ctx, page = _phone(browser, theme=theme)
    try:
        page.evaluate(SHOW, "drive-disconnect-modal")
        style = page.evaluate("""() => {
          const cs = (id) => getComputedStyle(document.getElementById(id));
          const root = getComputedStyle(document.documentElement);
          const color = (v) => { const d = document.createElement('span'); d.style.color = v; document.body.appendChild(d);
            const c = getComputedStyle(d).color; d.remove(); return c; };
          return {
            keepBg: cs('drive-disconnect-keep').backgroundColor, solid: color(root.getPropertyValue('--solid')),
            keepFg: cs('drive-disconnect-keep').color, onSolid: color(root.getPropertyValue('--on-solid')),
            delBg: cs('drive-disconnect-delete').backgroundColor, delFg: cs('drive-disconnect-delete').color,
            delBorder: cs('drive-disconnect-delete').borderTopColor, danger: color(root.getPropertyValue('--danger-text')),
            cancelBorder: cs('drive-disconnect-cancel').borderTopColor, cancelBg: cs('drive-disconnect-cancel').backgroundColor,
          };
        }""")
        assert style["keepBg"] == style["solid"] and style["keepFg"] == style["onSolid"]
        assert style["delBg"] == "rgba(0, 0, 0, 0)", "되돌릴 수 없는 삭제는 채우지 않는다"
        assert style["delFg"] == style["danger"] and style["delBorder"] == style["danger"]
        assert style["cancelBg"] == "rgba(0, 0, 0, 0)" and style["cancelBorder"] == "rgba(0, 0, 0, 0)"
    finally:
        ctx.close()


def test_logout_dialog_focus_tab_order_and_escape(browser):
    """로그아웃 창은 「파일 유지」에 처음 포커스를 두고(전과 같다), Tab은 보이는 차례대로 「파일도 삭제」, 「취소」로 간 뒤 처음으로 돈다.
    Esc로 닫고 포커스를 연 곳으로 돌린다(ADR-095 §4)."""
    ctx, page = _phone(browser)
    try:
        page.evaluate("() => { const b = document.createElement('button'); b.id = 'e2e-opener'; b.textContent = 'open'; document.body.appendChild(b); b.focus(); }")
        page.evaluate("() => openDriveDisconnectModal()")
        page.wait_for_selector("#drive-disconnect-modal:not([hidden])")
        page.wait_for_function("() => document.activeElement?.id === 'drive-disconnect-keep'")
        seen = []
        for _ in range(3):
            page.keyboard.press("Tab")
            seen.append(page.evaluate("() => document.activeElement?.id"))
        assert seen == ["drive-disconnect-delete", "drive-disconnect-cancel", "drive-disconnect-keep"]
        page.keyboard.press("Escape")
        page.wait_for_selector("#drive-disconnect-modal", state="hidden")
        assert page.evaluate("() => document.activeElement?.id") == "e2e-opener"
    finally:
        ctx.close()


def test_delete_confirm_focuses_cancel_and_notice_hides_it(browser):
    """삭제 확인은 위에 「삭제」, 아래에 「취소」이고 처음 포커스는 「취소」다(되돌릴 수 없는 동작에 두지 않는다). 하나뿐인 알림은 「취소」를
    숨기고 「확인」을 채운다. 긴 북마크 이름도 창 안에서 줄을 바꾼다."""
    ctx, page = _phone(browser, size={"width": 320, "height": 568})
    try:
        page.evaluate("""async () => { const m = await import('/js/app/bookmark-modals.js');
          m.openConfirmModal({ title: '북마크 삭제', message: '"' + '아주긴북마크이름'.repeat(8) + '" 북마크를 삭제할까요?', onConfirm() {} }); }""")
        page.wait_for_selector("#bm-confirm-modal:not([hidden])")
        page.wait_for_function("() => document.activeElement?.id === 'bm-confirm-cancel'")
        box = page.locator("#bm-confirm-modal").bounding_box()
        assert box["x"] >= 23.5 and box["x"] + box["width"] <= 320 - 23.5, box
        assert page.evaluate("() => document.getElementById('bm-confirm-modal').scrollWidth <= document.getElementById('bm-confirm-modal').clientWidth")
        ok, cancel = page.locator("#bm-confirm-ok").bounding_box(), page.locator("#bm-confirm-cancel").bounding_box()
        assert ok["y"] < cancel["y"]
        page.keyboard.press("Escape")
        page.wait_for_selector("#bm-confirm-modal", state="hidden")

        page.evaluate("""async () => { const m = await import('/js/app/bookmark-modals.js');
          m.openNoticeModal({ title: '알림', message: '한 줄\\n두 줄' }); }""")
        page.wait_for_selector("#bm-confirm-modal:not([hidden])")
        assert page.locator("#bm-confirm-cancel").is_hidden()
        assert page.evaluate("""() => getComputedStyle(document.getElementById('bm-confirm-ok')).backgroundColor !== 'rgba(0, 0, 0, 0)'"""), "알림의 단추는 채운다"
        page.wait_for_function("() => document.activeElement?.id === 'bm-confirm-ok'")
    finally:
        ctx.close()


def _desktop(browser, size=None):
    ctx = browser.new_context(viewport=size or {"width": 1280, "height": 800})
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    page.goto(f"{BASE_URL}/")
    wait_app_ready(page)
    return ctx, page


@pytest.mark.parametrize("dialog", list(DIALOGS))
def test_large_screen_puts_the_buttons_in_one_row_main_action_last(browser, dialog):
    """큰 화면은 가운데의 같은 창에 단추를 가로 한 줄로 두고 주된 동작을 오른쪽 끝에 둔다. 문서의 차례도 같다(ADR-095 §3, §4)."""
    ctx, page = _desktop(browser)
    try:
        page.evaluate(SHOW, dialog)
        _row_checks(page, dialog)
        page.evaluate(HIDE, dialog)
    finally:
        ctx.close()


def test_large_screen_logout_dialog_width_focus_and_tab_order(browser):
    """큰 화면의 로그아웃 창은 가운데 26rem이다. 처음 포커스는 「파일 유지」(오른쪽 끝, 전과 같다)이고, Tab은 보이는 차례대로 왼쪽의
    「취소」에서 「파일도 삭제」, 「파일 유지」로 돈다."""
    ctx, page = _desktop(browser)
    try:
        page.evaluate("() => openDriveDisconnectModal()")
        page.wait_for_selector("#drive-disconnect-modal:not([hidden])")
        box = page.locator("#drive-disconnect-modal").bounding_box()
        assert abs(box["width"] - 26 * 18) <= 1, box
        assert abs((box["x"] + box["width"] / 2) - 640) <= 1, box
        page.wait_for_function("() => document.activeElement?.id === 'drive-disconnect-keep'")
        seen = []
        for _ in range(3):
            page.keyboard.press("Tab")
            seen.append(page.evaluate("() => document.activeElement?.id"))
        assert seen == ["drive-disconnect-cancel", "drive-disconnect-delete", "drive-disconnect-keep"]
    finally:
        ctx.close()


def test_turning_the_window_reorders_the_buttons_and_keeps_the_focus(browser):
    """창이 큰 화면에서 휴대폰 크기로 바뀌면 단추를 세로의 차례로 다시 놓는다. 포커스가 있던 단추에는 포커스가 남는다(ADR-095 §4)."""
    ctx, page = _desktop(browser, size={"width": 1024, "height": 768})
    try:
        page.evaluate("() => openDriveDisconnectModal()")
        page.wait_for_function("() => document.activeElement?.id === 'drive-disconnect-keep'")
        page.set_viewport_size({"width": 390, "height": 844})
        page.wait_for_function("""() => [...document.querySelectorAll('#drive-disconnect-actions > button')].map((b) => b.id).join() ===
          'drive-disconnect-keep,drive-disconnect-delete,drive-disconnect-cancel'""")
        assert page.evaluate("() => document.activeElement?.id") == "drive-disconnect-keep"
        page.set_viewport_size({"width": 1024, "height": 768})
        page.wait_for_function("""() => document.querySelector('#drive-disconnect-actions > button').id === 'drive-disconnect-cancel'""")
        assert page.evaluate("() => document.activeElement?.id") == "drive-disconnect-keep"
    finally:
        ctx.close()


def _row_checks(page, dialog):
    """가로 한 줄: 문서의 차례가 휴대폰의 반대(「취소」가 처음, 주된 동작이 끝)이고, 왼쪽에서 오른쪽으로 한 줄이며 오른쪽 끝에 모인다.
    글이 두 줄이 되지 않는다."""
    boxes = page.evaluate(BOXES, dialog)
    assert [b["id"] for b in boxes] == [w[0] for w in reversed(DIALOGS[dialog])], "문서의 차례"
    xs = [b["x"] for b in boxes]
    assert xs == sorted(xs) and len({round(b["y"]) for b in boxes}) == 1, "왼쪽부터 한 줄"
    for b in boxes:
        assert round(b["h"]) == 48, (b["id"], b["h"])   # 한 줄의 글. 한 줄에서는 글자만 단추도 줄의 높이다
    box = page.locator(f"#{dialog}").bounding_box()
    last = boxes[-1]
    pad = page.evaluate(f"() => parseFloat(getComputedStyle(document.getElementById('{dialog}')).paddingRight)")
    assert abs((last["x"] + last["w"]) - (box["x"] + box["width"] - pad)) <= 1.5, "오른쪽 끝에 모인다"
    return boxes, box


@pytest.mark.parametrize("dialog", ["drive-disconnect-modal", "bm-import-modal", "bm-merge-modal"])
def test_a_phone_held_sideways_keeps_the_buttons_on_screen_in_one_row(browser, dialog):
    """가로로 든 휴대폰(844×390)에서는 단추를 큰 화면과 같은 차례로 한 줄에 두어, 창 안을 스크롤하지 않아도 모두 보인다(ADR-095 §3)."""
    ctx, page = _phone(browser, size={"width": 844, "height": 390})
    try:
        page.evaluate(SHOW, dialog)
        boxes, box = _row_checks(page, dialog)
        assert all(b["y"] + b["h"] <= box["y"] + box["height"] for b in boxes), "창 안에 보인다"
        assert page.evaluate(f"() => {{ const m = document.getElementById('{dialog}'); return m.scrollHeight <= m.clientHeight; }}"), \
            "창 안을 스크롤하지 않는다"
        page.evaluate(HIDE, dialog)
    finally:
        ctx.close()
