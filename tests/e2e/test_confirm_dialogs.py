"""E2E: 확인 창의 모양과 차례(ADR-095). 입력 칸이 있는 북마크 저장 창과 새 폴더 창의 단추도 같다(이슈 #1039).

로그아웃, 북마크의 삭제 확인과 알림, 이미 저장된 북마크, 북마크 가져오기, 업데이트, 진단 정보 보내기 창은 단추를 세로로 쌓고 폭을
채운다. 주된 동작이 맨 위, 「취소」와 「나중에」가 맨 아래다. 큰 화면과 가로로 든 휴대폰에서는 가로 한 줄에 「취소」가 왼쪽, 주된 동작이
오른쪽 끝이다. 문서의 차례가 보이는 차례라 Tab도 그 차례로 간다. 처음 포커스와 Esc는 전과 같다.
"""

import pytest

import json

from .conftest import BASE_URL, CLEAR_APP_STORAGE, IPHONE_UA, MOBILE_VIEWPORT, open_settings, wait_app_ready

# 창마다 위에서 아래로 놓일 단추: (id, 모양)
DIALOGS = {
    "drive-disconnect-modal": [("drive-disconnect-keep", "fill"), ("drive-disconnect-delete", "danger"), ("drive-disconnect-cancel", "text")],
    # 지우는 동작과 「취소」만 있는 창은 「취소」가 채움이다(사용자 결정 2026-12-24, #1072)
    "bm-confirm-modal": [("bm-confirm-ok", "danger"), ("bm-confirm-cancel", "fill")],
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
            modalBg: cs('drive-disconnect-modal').backgroundColor,
          };
        }""")
        assert style["keepBg"] == style["solid"] and style["keepFg"] == style["onSolid"]
        # 되돌릴 수 없는 삭제는 채우지 않는다. 바탕은 창과 같은 카드 색이다(ADR-028 §11, #1072)
        assert style["delBg"] == style["modalBg"], style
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
        # 「취소」는 채움 단추의 색이고 「삭제」는 채우지 않는다(#1072)
        fills = page.evaluate("""() => { const bg = (id) => getComputedStyle(document.getElementById(id)).backgroundColor;
          const probe = document.createElement('span'); probe.style.color = getComputedStyle(document.documentElement).getPropertyValue('--solid');
          document.body.appendChild(probe); const solid = getComputedStyle(probe).color; probe.remove();
          return { cancel: bg('bm-confirm-cancel'), ok: bg('bm-confirm-ok'), solid }; }""")
        assert fills["cancel"] == fills["solid"] and fills["ok"] != fills["solid"], fills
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


def _settled(page, selector):
    """큰 화면의 창은 커지며 나타난다(ADR-097 §11). 크기와 자리는 그 움직임이 끝난 뒤에 잰다."""
    page.evaluate("(s) => Promise.all(document.querySelector(s).getAnimations().map((a) => a.finished))", selector)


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
        _settled(page, f"#{dialog}")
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
        _settled(page, "#drive-disconnect-modal")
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


# ── 입력 칸이 있는 창(이슈 #1039): 북마크 저장(수정)과 새 폴더(폴더 수정) ──
# 단추는 확인 창의 것이다. 저장 창은 열 때마다 단추를 새로 만들므로, 창을 실제로 열어 overlay.js가 연 순간에 차례를 놓는지 본다.
# 창마다: (창 id, 처음 포커스, 위에서 아래로 놓일 단추)
INPUT_DIALOGS = {
    "save": ("bm-save-modal", "bm-label-input", [("bm-save-confirm", "fill"), ("bm-save-cancel", "text")]),
    "new-folder": ("bm-new-folder-modal", "bm-new-folder-input", [("bm-new-folder-confirm", "fill"), ("bm-new-folder-cancel", "text")]),
}


def _open_input_dialog(page, which):
    page.goto(f"{BASE_URL}/gen/1")
    page.wait_for_selector("article.chapter-text .verse", timeout=20_000)
    if which == "save":
        # The save dialog opens only from the verse select bar's 북마크 button (ADR-096).
        page.evaluate("() => enterVerseSelectMode('gen', 1)")
        page.wait_for_selector("#verse-select-bar:not([hidden])")
        page.click("#v1")
        page.click("#verse-select-bookmark-btn")
    else:
        page.evaluate("async () => { const m = await import('/js/app/bookmark-modals.js'); m.openNewFolderModal(); }")
    modal, focus, _ = INPUT_DIALOGS[which]
    page.wait_for_selector(f"#{modal}:not([hidden])")
    _settled(page, f"#{modal}")
    page.wait_for_function(f"() => document.activeElement?.id === '{focus}'")


@pytest.mark.parametrize("which", list(INPUT_DIALOGS))
def test_input_dialog_stacks_the_buttons_and_keeps_the_field_focus(browser, which):
    """휴대폰에서는 「저장」(「만들기」)이 위에 채움 48px, 「취소」가 아래에 글자만 44px이고 폭을 채운다. 처음 포커스는 입력 칸 그대로다.
    Tab은 주된 동작에서 아래의 「취소」로 간다."""
    ctx, page = _phone(browser, size={"width": 320, "height": 568})
    try:
        _open_input_dialog(page, which)
        modal, _, want = INPUT_DIALOGS[which]
        boxes = page.evaluate(BOXES, modal)
        assert [b["id"] for b in boxes] == [w[0] for w in want], "문서의 차례"
        assert boxes[0]["y"] < boxes[1]["y"], "위에서 아래로"
        assert {round(b["w"]) for b in boxes} == {round(boxes[0]["w"])} and {round(b["x"]) for b in boxes} == {round(boxes[0]["x"])}
        for b, (bid, kind) in zip(boxes, want):
            assert f"confirm-btn--{kind}" in b["cls"], bid
            assert round(b["h"]) >= (44 if kind == "text" else 48), (bid, b["h"])
        pad = page.evaluate(f"() => getComputedStyle(document.getElementById('{modal}')).padding")
        assert pad == "24px", pad
        page.focus(f"#{want[0][0]}")
        page.keyboard.press("Tab")
        assert page.evaluate("() => document.activeElement?.id") == want[1][0]
    finally:
        ctx.close()


@pytest.mark.parametrize("which", list(INPUT_DIALOGS))
def test_input_dialog_on_a_large_screen_puts_the_buttons_in_one_row(browser, which):
    """큰 화면은 「취소」가 왼쪽, 「저장」(「만들기」)이 오른쪽 끝인 한 줄이고 문서의 차례도 같다. 처음 포커스는 입력 칸 그대로다."""
    ctx, page = _desktop(browser)
    try:
        _open_input_dialog(page, which)
        modal, _, want = INPUT_DIALOGS[which]
        boxes = page.evaluate(BOXES, modal)
        assert [b["id"] for b in boxes] == [w[0] for w in reversed(want)], "문서의 차례"
        assert boxes[0]["x"] < boxes[1]["x"] and round(boxes[0]["y"]) == round(boxes[1]["y"]), "왼쪽부터 한 줄"
        assert all(round(b["h"]) == 48 for b in boxes), boxes
        box = page.locator(f"#{modal}").bounding_box()
        assert abs((boxes[-1]["x"] + boxes[-1]["w"]) - (box["x"] + box["width"] - 24)) <= 1.5, "오른쪽 끝에 모인다"
        page.focus(f"#{want[1][0]}")
        page.keyboard.press("Tab")
        assert page.evaluate("() => document.activeElement?.id") == want[0][0], "「취소」 다음이 주된 동작"
    finally:
        ctx.close()


@pytest.mark.parametrize("size", [{"width": 402, "height": 476}, {"width": 390, "height": 508}], ids=["402x812-kb", "390x844-kb"])
@pytest.mark.parametrize("which", list(INPUT_DIALOGS))
def test_input_dialog_buttons_with_the_keyboard_up(browser, which, size):
    """화면 키보드가 보이는 영역을 줄인 경우(아이폰 402×812와 390×844에서 키보드 높이 336을 뺀 것)를 흉내 낸다. 창은 그 영역 안에 있고
    주된 동작은 스크롤하지 않아도 보인다. 「취소」가 넘치면 창 안을 스크롤해 닿는다(ADR-095 §3). 단추는 세로로 쌓은 그대로다.
    iOS Safari의 키보드는 화면 높이를 줄이지 않으므로 실제 기기와 같지 않다."""
    ctx, page = _phone(browser, size={"width": size["width"], "height": size["height"] + 336})
    try:
        _open_input_dialog(page, which)
        modal, _, want = INPUT_DIALOGS[which]
        page.set_viewport_size(size)
        page.wait_for_timeout(300)
        box = page.locator(f"#{modal}").bounding_box()
        assert box["y"] >= 16 - 0.5 and box["y"] + box["height"] <= size["height"] - 16 + 0.5, box
        boxes = page.evaluate(BOXES, modal)
        assert [b["id"] for b in boxes] == [w[0] for w in want], "세로로 쌓은 그대로"
        main = boxes[0]
        assert main["y"] + main["h"] <= box["y"] + box["height"], "주된 동작이 보인다"
        page.evaluate(f"() => document.getElementById('{want[1][0]}').scrollIntoView({{ block: 'nearest' }})")
        cancel = page.locator(f"#{want[1][0]}").bounding_box()
        assert cancel["y"] + cancel["height"] <= box["y"] + box["height"] + 0.5, "「취소」는 창 안을 스크롤해 닿는다"
    finally:
        ctx.close()


# ── 되돌리기 어려운 동작의 단추는 한 가지 모양이다(ADR-028 §11, 이슈 #1072) ──

SIGNED_IN = """() => {
  window.driveSync.isAuthenticated = () => true;
  window.driveSync.getUserEmail = () => 'test.user@example.com';
  window.appProfile.onAccountInfo({ hash: window.syncAccounts.rememberedHash() ?? 'e2e-hash', email: 'test.user@example.com', name: '시험', picture: null });
  window.rebuildDriveSyncSection();
}"""

DANGER_LOOK = """(b) => { const cs = getComputedStyle(b);
  const probe = document.createElement('span'); probe.style.color = getComputedStyle(document.documentElement).getPropertyValue('--danger-text');
  document.body.appendChild(probe); const danger = getComputedStyle(probe).color; probe.remove();
  const card = document.createElement('span'); card.style.color = getComputedStyle(document.documentElement).getPropertyValue('--bg-card');
  document.body.appendChild(card); const bgCard = getComputedStyle(card).color; card.remove();
  return { fg: cs.color, border: cs.borderTopColor, width: cs.borderTopWidth, bg: cs.backgroundColor, danger, bgCard, icons: b.querySelectorAll('svg').length }; }"""


def _assert_danger(look, where, width):
    assert look["fg"] == look["danger"] and look["border"] == look["danger"], (where, look)
    # 1.5px. 브라우저가 기기의 화소에 맞춰 내린 값이 확인 창의 「파일도 삭제」와 같다
    assert look["width"] == width, (where, look, width)
    assert look["bg"] in (look["bgCard"], "rgba(0, 0, 0, 0)"), (where, look)   # 채우지 않는다
    assert look["icons"] == 0, (where, look)   # 경고 아이콘은 없다


@pytest.mark.parametrize("theme", ["light", "dark"])
def test_irreversible_buttons_share_one_look(browser, theme):
    """설정의 「초기화」(캐시)와 「로그아웃」, 프로필 편집의 「로그아웃」, 확인 창의 「파일도 삭제」는 모두 삭제 색의 1.5px 테두리와 같은 색의
    글자이고 채우지 않는다. 경고 아이콘은 없다(ADR-028 §11, 사용자 결정 2026-12-24, #1072)."""
    ctx, page = _phone(browser, theme=theme)
    try:
        page.goto(f"{BASE_URL}/settings")
        page.wait_for_selector(".settings-view .btn-group")
        page.evaluate(SIGNED_IN)
        view = page.locator(".settings-view")
        view.get_by_role("button", name="로그아웃").wait_for()
        reference = page.locator("#drive-disconnect-delete").evaluate(DANGER_LOOK)
        _assert_danger(reference, "파일도 삭제", reference["width"])
        assert page.evaluate("() => getComputedStyle(document.documentElement).getPropertyValue('--danger-text').trim()") in ("#c0392b", "#f19595")
        for name in ("캐시 초기화", "로그아웃"):
            btn = view.get_by_role("button", name=name, exact=True)
            assert "settings-action-btn--danger" in (btn.get_attribute("class") or ""), name
            _assert_danger(btn.evaluate(DANGER_LOOK), name, reference["width"])
        page.goto(f"{BASE_URL}/profile")
        wait_app_ready(page)
        page.evaluate(SIGNED_IN)
        page.locator(".profile-edit-logout").wait_for()
        _assert_danger(page.locator(".profile-edit-logout").evaluate(DANGER_LOOK), "프로필 편집의 로그아웃", reference["width"])
    finally:
        ctx.close()


# 마우스를 올린 위험 단추의 바탕: 카드 색에 본문 색 8%를 섞은 색. 빨갛게 채우지 않는다
HOVER_LOOK = """(b) => { const probe = document.createElement('div');
  probe.style.background = 'color-mix(in srgb, var(--text) 8%, var(--bg-card))'; document.body.appendChild(probe);
  const want = getComputedStyle(probe).backgroundColor; probe.remove();
  const red = document.createElement('span'); red.style.color = getComputedStyle(document.documentElement).getPropertyValue('--danger-text');
  document.body.appendChild(red); const danger = getComputedStyle(red).color; red.remove();
  const cs = getComputedStyle(b); return { bg: cs.backgroundColor, want, fg: cs.color, border: cs.borderTopColor, danger }; }"""

_BOOKMARKS = [{"type": "bookmark", "id": "bm-1", "bookId": "gen", "chapter": 1, "label": "창세 1장", "verseSpec": "all"}]


@pytest.mark.parametrize("theme", ["light", "dark"])
def test_irreversible_buttons_under_the_pointer_tint_not_fill(browser, theme):
    """큰 화면에서 마우스를 올려도 되돌리기 어려운 동작의 단추는 빨갛게 채우지 않는다. 바탕은 카드 색에 본문 색 8%를 섞은 색이고 글자와
    테두리는 삭제 색 그대로다. 설정의 「초기화」와 「로그아웃」, 확인 창의 「삭제」, 북마크 패널 줄의 「삭제」가 같다(ADR-028 §11, #1072).
    북마크 줄은 마우스를 올리면 줄 자체가 칠해져, 그 위에서도 글자가 읽히도록 단추가 카드 색이다."""
    ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    store = json.dumps(json.dumps(_BOOKMARKS, ensure_ascii=False))
    ctx.add_init_script(CLEAR_APP_STORAGE + f"localStorage.setItem('bible-theme', '{theme}'); localStorage.setItem('bible-bookmarks', {store});"
                        " localStorage.setItem('bible-cite-coachmark-seen', '1');")
    page = ctx.new_page()
    try:
        page.goto(f"{BASE_URL}/gen/1")
        wait_app_ready(page)
        page.wait_for_selector(".chapter-text .verse", timeout=20_000)
        page.evaluate(SIGNED_IN)
        pop = open_settings(page)
        page.wait_for_function("() => document.querySelector('.settings-popover').getAnimations().every((a) => a.playState === 'finished')")

        def check(locator, where):
            locator.hover()
            # 북마크 줄의 단추는 바탕을 짧게 바꿔 칠한다(transition). 끝난 뒤에 잰다
            locator.evaluate("(b) => Promise.all(b.getAnimations().map((a) => a.finished))")
            look = locator.evaluate(HOVER_LOOK)
            assert look["bg"] == look["want"], (where, look)
            assert look["fg"] == look["danger"] and look["border"] == look["danger"], (where, look)

        check(pop.get_by_role("button", name="캐시 초기화"), "설정의 초기화")
        check(pop.get_by_role("button", name="로그아웃", exact=True), "설정의 로그아웃")
        page.keyboard.press("Escape")
        page.evaluate("""() => window.appBookmark.openConfirmModal({ title: '북마크 삭제', message: '삭제할까요?', onConfirm() {} })""")
        page.wait_for_selector("#bm-confirm-modal:not([hidden])")
        page.evaluate("(s) => Promise.all(document.querySelector(s).getAnimations().map((a) => a.finished))", "#bm-confirm-modal")
        check(page.locator("#bm-confirm-ok"), "확인 창의 삭제")
        page.keyboard.press("Escape")
        page.wait_for_selector("#bm-confirm-modal", state="hidden")
        page.locator("#page-title .title-bookmark-btn").click()
        row = page.locator("#bookmark-drawer .bm-bookmark-row").first
        row.wait_for()
        row.hover()
        check(row.locator(".bm-delete-btn"), "북마크 줄의 삭제")
    finally:
        ctx.close()
