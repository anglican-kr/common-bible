"""E2E: 두 열이 아닌 큰 화면의 북마크 팝오버 (ADR-097 §7, ADR-105 §5, ADR-096 §9).

유닛(overlay.test.js의 「sidePanel popover」)이 못 보는 배치, 배선, 포커스를 본다.
큰 화면의 목록은 창의 폭만으로 나뉜다: 1180px 아래는 팝오버, 그 이상은 두 열의 패널이다(터치와 마우스가 같다, #1147). 핀은 없다.
터치로 쓰는 기기는 `has_touch`와 `is_mobile`로 흉내 낸다(이 환경의 WebKit은 죽는다). 그 Chromium이 손가락 포인터로 알리지 않으면 건너뛴다.

  ① 팝오버 — 목록 단추 아래 8px에 오른쪽 끝을 맞춰 뜨고, 뒤를 덮지 않고 화면을 옮기지 않는다. 이름 있는 영역이다
  ② 닫기 — 밖을 누르면 닫히고 포커스는 누른 곳에 둔다. 단추를 다시 누르면 닫힌다. 북마크를 고르면 닫힌다. Esc
  ③ 팝오버에서 연 창 — 새 폴더 창과 그 막, 「더 보기」 메뉴, 선택 모드는 팝오버를 닫지 않는다. 안에서 시작해 밖에서 끝난 누름도 그렇다
  ④ 창의 폭 — 터치든 마우스든 1180px 아래는 팝오버, 그 이상은 두 열의 패널이다. 핀은 없다
  ⑤ 폭이 바뀔 때 — 열린 패널은 창이 1180px 아래로 좁아지면 열린 채 팝오버가 되고, 돌아오면 패널이다. 패널은 장을 넘겨도 남는다
  ⑥ 다른 곳에서 열기 — 홈의 「모두 보기」와 성서 목록의 상단 바 단추 아래에도 같은 팝오버가 뜬다

실데이터(data/ 서브모듈)가 필요하다 — 로컬 전용(CLAUDE.md 「테스트」).
"""
import json

import pytest

from .conftest import CLEAR_APP_STORAGE

BASE = "http://localhost:8080"
DRAWER = "#bookmark-drawer"
LIST_BTN = "#page-title .title-bookmark-btn"
COACHMARK_SEEN = "try { localStorage.setItem('bible-cite-coachmark-seen','1'); } catch(_) {}"

_ITEMS = [{"type": "bookmark", "id": f"bm-{i}", "bookId": "gen", "chapter": i, "label": f"창세 {i}장", "verseSpec": "all"}
          for i in range(1, 4)]


def _ctx(browser, width, height, touch=True):
    ctx = browser.new_context(viewport={"width": width, "height": height}, has_touch=touch, is_mobile=touch)
    store = json.dumps(json.dumps(_ITEMS, ensure_ascii=False))
    # One script: Playwright does not order separate init scripts, and this one must run after the wipe.
    ctx.add_init_script(CLEAR_APP_STORAGE + f"try {{ localStorage.setItem('bible-bookmarks', {store}); }} catch(_) {{}}"
                        + COACHMARK_SEEN)
    return ctx


def _page(ctx, path="gen/1", touch=True):
    page = ctx.new_page()
    page.goto(f"{BASE}/{path}")
    if path.startswith("gen/"):
        page.wait_for_selector(".chapter-text .verse", timeout=20_000)
    page.wait_for_timeout(100)
    if touch and not page.evaluate("() => window.appHelpers.isTouchInput()"):
        ctx.close()
        pytest.skip("this Chromium does not report a coarse, non-hovering pointer")
    return page


def _open(page, selector=LIST_BTN):
    page.click(selector)
    page.wait_for_selector(f"{DRAWER}:not([hidden])")
    page.wait_for_timeout(400)


def _state(page):
    return page.evaluate("""() => { const d = document.querySelector('#bookmark-drawer'); const r = d.getBoundingClientRect();
        return { open: !d.hidden && !d.classList.contains('drawer-closing'), mode: d.dataset.sideMode, role: d.getAttribute('role'),
          modal: d.getAttribute('aria-modal'), left: r.left, top: r.top, right: r.right, bottom: r.bottom,
          pin: !!document.querySelector('#bm-pin-btn'),
          docked: document.documentElement.classList.contains('side-docked') }; }""")


def _box(page, selector):
    return page.evaluate("(s) => { const r = document.querySelector(s).getBoundingClientRect(); "
                         "return { left: r.left, right: r.right, top: r.top, bottom: r.bottom }; }", selector)


def _wait_closed(page):
    page.wait_for_function("() => document.querySelector('#bookmark-drawer').hidden", timeout=3_000)


def test_popover_hangs_under_the_list_button_and_covers_nothing(browser):
    """① 가로로 든 아이패드 mini(1133px): 두 열이 되지 않는 폭의 팝오버는 화면을 옮기지 않는다."""
    ctx = _ctx(browser, 1133, 744)
    page = _page(ctx)
    app_before = _box(page, "main#app")
    _open(page)
    s = _state(page)
    btn = _box(page, LIST_BTN)
    assert s["mode"] == "popover"
    assert s["role"] == "region" and s["modal"] is None
    assert abs(s["top"] - (btn["bottom"] + 8)) <= 1
    assert abs(s["right"] - btn["right"]) <= 1
    assert s["bottom"] <= 744 - 12 + 1
    assert not s["docked"]
    assert _box(page, "main#app")["left"] == app_before["left"]
    assert page.evaluate("() => !document.querySelector('.side-panel-scrim:not([hidden])') && !document.querySelector('#bookmark-scrim:not([hidden])')")
    assert page.evaluate("() => !document.querySelector('main#app').inert")
    # 리본은 팝오버가 열린 동안 숨는다(ADR-096 §1).
    assert page.evaluate("() => document.body.classList.contains('bm-list-open')")
    ctx.close()


def test_a_press_outside_closes_the_popover_and_leaves_focus_there(browser):
    """② 밖을 누르면 닫히고, 그 누름이 포커스를 옮겼으면 연 단추로 되돌리지 않는다. 단추를 다시 눌러도 닫힌다."""
    ctx = _ctx(browser, 1133, 744)
    page = _page(ctx)
    _open(page)
    page.click("#search-input")
    _wait_closed(page)
    assert page.evaluate("() => document.activeElement && document.activeElement.id") == "search-input"

    page.keyboard.press("Escape")
    page.wait_for_timeout(300)
    _open(page)
    page.click(LIST_BTN)
    _wait_closed(page)
    assert page.locator(LIST_BTN).get_attribute("aria-expanded") == "false"
    ctx.close()


def test_picking_a_bookmark_closes_the_popover_and_escape_too(browser):
    """② 북마크를 고르면 그 장으로 가고 팝오버는 닫힌다. Esc는 닫고 연 단추로 포커스를 돌려준다."""
    ctx = _ctx(browser, 1133, 744)
    page = _page(ctx)
    _open(page)
    page.click('#bookmark-drawer-body [data-id="bm-2"] .bm-bookmark-link')
    page.wait_for_function("() => location.pathname === '/gen/2'")
    _wait_closed(page)

    page.wait_for_selector(".chapter-text .verse")
    _open(page)
    page.keyboard.press("Escape")
    _wait_closed(page)
    assert page.evaluate("() => document.activeElement && document.activeElement.classList.contains('title-bookmark-btn')")
    ctx.close()


def test_dialogs_menus_and_drags_from_the_popover_leave_it_open(browser):
    """③ 새 폴더 창과 그 막, 「더 보기」 메뉴, 선택 모드, 안에서 시작해 밖에서 끝난 누름은 팝오버를 닫지 않는다."""
    ctx = _ctx(browser, 1133, 744)
    page = _page(ctx)
    _open(page)
    page.click("#bm-add-folder-btn")
    page.wait_for_selector("#bm-new-folder-modal:not([hidden])")
    page.click("#bm-new-folder-scrim", position={"x": 20, "y": 400})
    page.wait_for_selector("#bm-new-folder-modal[hidden]", state="attached")
    page.wait_for_timeout(300)
    assert _state(page)["open"]

    page.click("#bookmark-drawer-actions .title-actions > button")
    page.wait_for_selector("#bookmark-drawer .title-action-menu:not([hidden])")
    page.click("#bookmark-drawer .title-action-menu [role=menuitem] >> text=선택")
    page.wait_for_selector("#bm-select-bar:not([hidden])")
    assert _state(page)["open"]
    page.keyboard.press("Escape")   # ends the select mode only
    page.wait_for_timeout(200)
    assert _state(page)["open"]

    # A press that began on a row and ended over the screen (a drag let go outside).
    row = _box(page, '#bookmark-drawer-body [data-id="bm-1"]')
    page.mouse.move(row["left"] + 40, row["top"] + 10)
    page.mouse.down()
    page.mouse.move(300, 500, steps=4)
    page.mouse.up()
    page.wait_for_timeout(300)
    assert _state(page)["open"]
    ctx.close()


@pytest.mark.parametrize("width,height,touch,mode", [
    (1180, 820, True, "dock"),       # 가로로 든 11인치 아이패드: 두 열의 폭이라 패널
    (1133, 744, True, "popover"),    # 가로로 든 아이패드 mini: 두 열이 되지 않아 팝오버
    (820, 1180, True, "popover"),    # 세로로 든 태블릿
    (1280, 800, False, "dock"),      # 마우스로 쓰는 PC
    (1000, 800, False, "popover"),   # 마우스로 쓰는 좁은 창: 예전의 떠 있는 패널 대신 팝오버(#1147)
])
def test_the_window_width_alone_decides_between_the_popover_and_the_panel(browser, width, height, touch, mode):
    """④ 터치든 마우스든 1180px 아래는 목록 단추 아래의 팝오버, 그 이상은 두 열의 패널이다. 핀은 없다(#1147)."""
    ctx = _ctx(browser, width, height, touch=touch)
    page = _page(ctx, touch=touch)
    _open(page)
    s = _state(page)
    assert s["mode"] == mode
    assert s["docked"] is (mode == "dock")
    assert s["pin"] is False, "the pin is gone"
    if mode == "popover":
        btn = _box(page, LIST_BTN)
        assert abs(s["top"] - (btn["bottom"] + 8)) <= 1
        assert abs(s["right"] - btn["right"]) <= 1
        assert s["role"] == "region" and s["modal"] is None
    ctx.close()


def test_the_panel_turns_into_the_popover_below_two_columns_and_back_staying_open(browser):
    """⑤ 가로로 든 태블릿(1180px)의 패널은 장을 넘겨도 남고, 창이 1180px 아래가 되면 열린 채 팝오버, 돌아오면 다시 패널이다."""
    ctx = _ctx(browser, 1180, 820)
    page = _page(ctx)
    _open(page)
    s = _state(page)
    assert (s["mode"], s["docked"]) == ("dock", True)
    # 리본은 두 열의 패널 옆에서는 그대로다.
    assert not page.evaluate("() => document.body.classList.contains('bm-list-open')")

    page.evaluate("() => window.navigate('/gen/2')")
    page.wait_for_function("() => location.pathname === '/gen/2'")
    page.wait_for_timeout(400)
    assert _state(page)["open"]
    # 두 열의 패널에서 고른 북마크도 패널을 닫지 않는다.
    page.click('#bookmark-drawer-body [data-id="bm-3"] .bm-bookmark-link')
    page.wait_for_function("() => location.pathname === '/gen/3'")
    page.wait_for_timeout(400)
    assert _state(page)["open"]

    page.set_viewport_size({"width": 1000, "height": 820})
    page.wait_for_timeout(400)
    s = _state(page)
    assert (s["open"], s["mode"], s["docked"]) == (True, "popover", False)
    btn = _box(page, LIST_BTN)
    assert abs(s["top"] - (btn["bottom"] + 8)) <= 1
    assert abs(s["right"] - btn["right"]) <= 1
    assert page.evaluate("() => document.body.classList.contains('bm-list-open')")
    # A resize switches without an entry animation.
    assert page.evaluate("() => document.querySelector('#bookmark-drawer').getAnimations().length") == 0

    page.set_viewport_size({"width": 1180, "height": 820})
    page.wait_for_timeout(400)
    s = _state(page)
    assert (s["open"], s["mode"], s["docked"]) == (True, "dock", True)
    ctx.close()


def test_the_homes_see_all_and_the_book_lists_top_bar_button_open_the_same_popover(browser):
    """⑥ 홈의 「모두 보기」와 성서 목록의 상단 바 단추 아래에도 팝오버가 뜬다."""
    # 820px high: at 744 the home's 「모두 보기」 sits low enough that the popover lifts under the top bar (⑥ the low anchor).
    ctx = _ctx(browser, 1133, 820)
    page = _page(ctx, path="")
    page.wait_for_selector(".home-all", timeout=20_000)
    _open(page, ".home-all")
    s = _state(page)
    link = _box(page, ".home-all")
    assert s["mode"] == "popover"
    assert abs(s["top"] - (link["bottom"] + 8)) <= 1
    page.click(".home-all")
    _wait_closed(page)

    page.goto(f"{BASE}/old_testament")
    # 큰 화면의 성서 목록은 탭 없이 모든 묶음을 그린다(ADR-099 §5). 탭 막대는 숨은 채 DOM에 남아 있어 기다리지 않는다
    page.wait_for_selector(".book-list", timeout=20_000)
    page.wait_for_timeout(300)
    top_btn = "#header-list-slot .title-bookmark-btn"
    assert page.locator(top_btn).is_visible()
    btn = _box(page, top_btn)
    _open(page, top_btn)
    s = _state(page)
    assert s["mode"] == "popover"
    # Under the top bar's button, or right under the bar when that is lower.
    bar = page.evaluate("() => document.querySelector('#sticky-group').getBoundingClientRect().bottom")
    assert btn["bottom"] + 8 - 1 <= s["top"] <= max(btn["bottom"] + 8, bar) + 1
    assert abs(s["right"] - btn["right"]) <= 1
    ctx.close()


def test_reduced_motion_shows_and_hides_the_popover_at_once(browser):
    """나타나고 사라지는 움직임은 「동작 줄이기」에서 바로 바뀐다(ADR-097 §11)."""
    ctx = _ctx(browser, 1133, 744)
    page = _page(ctx)
    page.emulate_media(reduced_motion="reduce")
    page.click(LIST_BTN)
    page.wait_for_selector(f"{DRAWER}:not([hidden])")
    assert page.evaluate("() => getComputedStyle(document.querySelector('#bookmark-drawer')).animationName") == "none"
    page.click("#bookmark-drawer-close")
    page.wait_for_function("() => document.querySelector('#bookmark-drawer').hidden", timeout=300)
    ctx.close()


def test_the_more_menu_reaches_past_a_short_popover(browser):
    """③ 북마크 하나의 짧은 팝오버에서도 「더 보기」 메뉴의 마지막 줄까지 누를 수 있다(팝오버의 아래 끝에서 잘리지 않는다)."""
    ctx = browser.new_context(viewport={"width": 1000, "height": 820}, has_touch=True, is_mobile=True)
    store = json.dumps(json.dumps(_ITEMS[:1], ensure_ascii=False))
    ctx.add_init_script(CLEAR_APP_STORAGE + f"try {{ localStorage.setItem('bible-bookmarks', {store}); }} catch(_) {{}}" + COACHMARK_SEEN)
    page = _page(ctx)
    _open(page)
    page.click("#bookmark-drawer-actions .title-actions > button")
    page.wait_for_selector("#bookmark-drawer .title-action-menu:not([hidden])")
    page.wait_for_timeout(300)
    last = page.locator("#bookmark-drawer .title-action-menu [role^=menuitem]").last
    box = last.bounding_box()
    assert box["y"] + box["height"] > _state(page)["bottom"], "the menu reaches past the popover's bottom edge"
    hit = page.evaluate("([x, y]) => { const e = document.elementFromPoint(x, y); return !!e && !!e.closest('.title-action-menu'); }",
                        [box["x"] + box["width"] / 2, box["y"] + box["height"] / 2])
    assert hit, "the menu's last row is what a press there reaches"
    page.locator("#bookmark-drawer .title-action-menu [role^=menuitem]:not([disabled])").last.click()
    page.wait_for_timeout(200)
    assert _state(page)["open"]
    ctx.close()


def test_a_low_anchor_lifts_the_popover_under_the_top_bar(browser):
    """⑥ 홈의 「모두 보기」가 창의 아래쪽에 있으면 팝오버를 올려 320px 이상을 남기고, 상단 바를 덮지 않는다."""
    ctx = _ctx(browser, 1133, 640)
    page = _page(ctx, path="")
    page.wait_for_selector(".home-all", timeout=20_000)
    page.evaluate("() => { const a = document.querySelector('.home-all'); window.scrollBy(0, a.getBoundingClientRect().bottom - (innerHeight - 30)); }")
    page.wait_for_timeout(300)
    link = _box(page, ".home-all")
    assert link["bottom"] > 640 - 340, link
    scroll = page.evaluate("() => scrollY")
    _open(page, ".home-all")
    s = _state(page)
    bar = page.evaluate("() => document.querySelector('#sticky-group').getBoundingClientRect().bottom")
    assert s["top"] >= bar + 12 - 1
    assert s["bottom"] - s["top"] >= 150
    # Closing by a press on the page gives focus back to 「모두 보기」 without scrolling to it.
    page.mouse.click(300, 400)
    _wait_closed(page)
    assert page.evaluate("() => scrollY") == scroll
    ctx.close()


def test_a_long_list_scrolls_under_the_popovers_head(browser):
    """① 목록이 길면 팝오버는 창의 아래 가장자리 12px 위까지이고, 머리는 두고 목록만 스크롤한다."""
    ctx = browser.new_context(viewport={"width": 1133, "height": 744}, has_touch=True, is_mobile=True)
    items = [{"type": "bookmark", "id": f"bm-{i}", "bookId": "gen", "chapter": i, "label": f"창세 {i}장", "verseSpec": "all"}
             for i in range(1, 31)]
    store = json.dumps(json.dumps(items, ensure_ascii=False))
    ctx.add_init_script(CLEAR_APP_STORAGE + f"try {{ localStorage.setItem('bible-bookmarks', {store}); }} catch(_) {{}}" + COACHMARK_SEEN)
    page = _page(ctx)
    _open(page)
    s = _state(page)
    assert abs(s["bottom"] - (744 - 12)) <= 1
    head = _box(page, "#bookmark-drawer-header")
    page.evaluate("() => { document.querySelector('#bookmark-drawer-body').scrollTop = 600; }")
    page.wait_for_timeout(100)
    assert page.evaluate("() => document.querySelector('#bookmark-drawer-body').scrollTop") > 0
    assert _box(page, "#bookmark-drawer-header") == head
    ctx.close()


# ── ⑧ 단축키 — 팝오버와 두 열의 패널은 뒤를 막지 않아 「/」, 「?」, 스페이스 키가 동작한다(ADR-091 §8, #1065) ──

@pytest.mark.parametrize("width, height, mode", [(820, 1180, "popover"), (1180, 820, "dock")])
def test_keys_work_with_the_popover_or_the_panel_open(browser, width, height, mode):
    """⑧ 키보드를 붙인 태블릿: 목록이 팝오버나 두 열의 패널로 열린 채 「/」는 검색 창으로, 「?」는 검색 방법으로 가고, 목록은 열린 채로
    있다. 스페이스 키는 재생을 바꾼다. 목록 안의 단추에 포커스가 있어도 「/」가 동작한다."""
    from .test_audio import _STUB_AUDIO
    from .test_audio_continuous import _NATURAL_PLAYER
    ctx = _ctx(browser, width, height)
    ctx.add_init_script(_STUB_AUDIO)
    ctx.route("**/data/audio/**", lambda route: route.fulfill(status=404))
    page = _page(ctx)
    _open(page)
    assert _state(page)["mode"] == mode
    for key, row in (("/", ".search-book-row"), ("?", ".search-guide-head")):
        page.evaluate("() => document.activeElement?.blur()")
        page.locator("body").press(key)
        assert page.evaluate("document.activeElement.id") == "search-input"
        page.wait_for_selector(f"#search-panel:not([hidden]) {row}", timeout=5_000)
        assert _state(page)["open"]
    page.evaluate("() => document.activeElement?.blur()")
    page.locator(f"{DRAWER} button:visible").first.focus()
    page.keyboard.press("/")
    assert page.evaluate("document.activeElement.id") == "search-input"
    assert _state(page)["open"]
    page.evaluate(_NATURAL_PLAYER)
    page.evaluate("() => document.activeElement?.blur()")
    page.locator("body").press(" ")
    page.wait_for_timeout(300)
    assert page.evaluate("() => window.__audio.paused") is False
    assert _state(page)["open"]
    ctx.close()
