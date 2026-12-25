"""E2E: 큰 화면의 한쪽 열에 패널을 둘까지 위아래로 둔다(ADR-106, 이슈 #1112 2단계, 설계 docs/design/dock-panels.md §15).

번호는 설계 §15.11의 e2e 목록이고, 괄호 안의 수는 §15.4 상태표의 줄이다. 8(가로로 든 아이패드의 한 열에 둘)은 #1147의 셋째 PR이 있어야
하므로 여기 없다.

  ① 1920px: 북마크와 인용된 구절을 오른쪽에 열면 위아래(2). 1080px 창에서 465.5px씩
  ② 1920px: 메뉴 네 줄의 글과 흐린 줄(§15.5의 처음 셋). 「오른쪽 위로 이동」으로 위아래가 바뀐다(27)
  ③ 1920px: 다 찬 오른쪽 열에 열면 들어갈 칸의 패널이 닫힌다(9). 넷째인 책 선택은 오른쪽 열의 먼저 연 패널을 닫는다(14-2)
  ④ 1920px: 다 찬 오른쪽 열로 옮기면 자리를 바꾼다(30). 저장된 값 둘
  ⑤ 1440px: 반대쪽을 열면 먼저 연 패널의 열에 모이고(16), 넓히면 양쪽으로(49), 다시 좁히면 모인다(45)
  ⑥ 1440px: 오른쪽 열에 모인 동안 목록 단추는 왼쪽에 남고(17), 인용된 구절을 닫으면 북마크가 왼쪽으로 간다(44)
  ⑦ 1440px: 한 열의 둘에서 「오른쪽 아래로 이동」이면 열 전체가 옮겨 간다(34)
  ⑨ 1920 × 600px: 플레이어 위, 북마크 아래 125.4px. 글자 크기 24px이면 플레이어가 줄고 그 안에서 스크롤한다(§15.3)
  ⑩ 붙인 플레이어의 메뉴 다섯 줄. 북마크와 위아래를 바꾸고(37), 1440px에서는 열 전체가 왼쪽으로(38). 재생은 끊기지 않는다
  ⑪ 제목 줄 단추의 차례(§15.6의 표 열한 줄)
  ⑫ 1700 → 1500px, 셋이 열린 채(47): 포커스가 든 패널과 나중에 연 패널이 남고, 닫히는 패널은 선 자리에서 나간다
  ⑬ Esc: 셋이 열린 전례독서에서 하나씩, 북마크는 포커스가 안에 있을 때만
  ⑭ 1단계의 저장 값(`"left"`)은 쪽만 기억한 값으로 읽는다
  ⑮ 아래 칸 옆의 높이에서 연 주석 창은 열의 가로 끝 안이다(§15.9)
"""

import json

import pytest
from playwright.sync_api import expect

from .conftest import NOTE_TOOLTIP_OPEN
from .test_audio_large_player import MOVE, SHEET, _dock, _open_book_choice
from .test_dock_sides import BASE, CITE, DRAWER, HANDLE, LIST_BTN, MENU, _box, _ctx, _menu_rows, _open_cite, _open_list, _open_now, _page

PROPERS = "#propers-sheet"
CITE_HANDLE = "#cite-sheet .dock-handle"
LECT = "lectionary/2026-11-29?rite=1"   # 대림 1주일: 예식문의 「절기에 맞는 다른 서문」과 복음의 인용 칩이 함께 있다


def _sides(page):
    return json.loads(page.evaluate("() => localStorage.getItem('bible-panel-sides') || '{}'"))


def _cells(page, *selectors):
    return page.evaluate("(ss) => ss.map((s) => { const e = document.querySelector(s); return e && !e.hidden ? e.dataset.dockCell ?? null : null; })", list(selectors))


def _pick(page, handle, row):
    """Press a handle and a row of its place menu (`data-row`)."""
    page.click(handle)
    page.wait_for_selector(f"{MENU}:not([hidden])")
    page.click(f".dock-menu-item[data-row='{row}']")
    page.wait_for_timeout(450)


def _player_page(browser, width, height=900, *, sides=None, path="matt/16", font=None):
    ctx = _ctx(browser, width, height, sides=sides, audio=True)
    if font:
        ctx.add_init_script(f"try {{ localStorage.setItem('bible-font-size', '{font}'); }} catch(_) {{}}")
    page = _page(ctx, path)
    page.wait_for_selector(f"{SHEET}:not([hidden])")
    page.wait_for_timeout(400)
    return ctx, page


def _lect_page(browser, width, height=1000, *, sides=None):
    ctx = _ctx(browser, width, height, sides=sides)
    page = ctx.new_page()
    page.goto(f"{BASE}/{LECT}")
    page.wait_for_selector(".rite-part .lect-reading .verse", timeout=20_000)
    page.wait_for_timeout(300)
    return ctx, page


def _lect_list(page):
    """The lectionary's title row has no list button: open the bookmark list as the other screens' code does."""
    page.evaluate("() => window.openBookmarkDrawer(null, null)")
    page.wait_for_selector(f"{DRAWER}:not([hidden])")
    page.wait_for_timeout(450)


def _lect_propers(page):
    link = page.locator(".rite-rubric .rite-propers-link:text-is('절기에 맞는 다른 서문')").first
    link.scroll_into_view_if_needed()
    link.click()
    page.wait_for_selector(f"{PROPERS}:not([hidden])")
    page.wait_for_timeout(450)


def _lect_cite(page):
    page.evaluate("() => document.querySelector('.cite-chip').click()")
    page.wait_for_selector(f"{CITE}:not([hidden])")
    page.wait_for_timeout(450)


def test_1_1920px에서_오른쪽에_둘이면_위아래로_반씩이다(browser):
    """① 둘 다 오른쪽을 기억하면 나중에 연 인용된 구절이 아래(2). 1080px 창의 장 화면: 위 칸 125-590.5px, 아래 칸 602.5-1068px, 465.5px씩."""
    ctx = _ctx(browser, 1920, 1080)
    page = _page(ctx)
    _open_list(page)
    _open_cite(page)
    assert _open_now(page, DRAWER) and _open_now(page, CITE)
    assert _cells(page, DRAWER, CITE) == ["top", "bottom"]
    assert page.evaluate("() => document.documentElement.dataset.dockSplitRight") == "half"
    top, bottom = _box(page, DRAWER), _box(page, CITE)
    assert abs(top["left"] - bottom["left"]) < 1 and abs(1920 - top["right"] - 147.5) < 1, (top, bottom)
    assert abs(top["top"] - 125) < 1 and abs(top["bottom"] - 590.5) < 1, top
    assert abs(bottom["top"] - 602.5) < 1 and abs(bottom["bottom"] - 1068) < 1, bottom
    ctx.close()


def test_2_메뉴의_네_줄과_흐린_줄이고_오른쪽_위로_이동하면_위아래가_바뀐다(browser):
    """② §15.5의 처음 세 줄: 오른쪽에 혼자면 오른쪽 두 줄이 흐리고, 오른쪽 위(아래에 다른 패널)면 「오른쪽 위로」만, 왼쪽 아래(위에 다른
    패널)면 「왼쪽 아래로」만 흐리다. 아래의 인용된 구절을 「오른쪽 위로 이동」하면 위아래가 바뀌고 알린다(27). 북마크의 기억은 그대로다."""
    ctx = _ctx(browser, 1920, 1080)
    page = _page(ctx)
    _open_list(page)
    page.click(HANDLE)
    page.wait_for_selector(f"{MENU}:not([hidden])")
    # By side (ADR-107 §2): a side it would stand alone on is one row.
    assert _menu_rows(page) == [["left", "왼쪽으로 이동", False], ["right", "오른쪽으로 이동", True]]
    page.keyboard.press("Escape")
    _open_cite(page)
    page.click(HANDLE)
    page.wait_for_selector(f"{MENU}:not([hidden])")
    assert _menu_rows(page) == [["left", "왼쪽으로 이동", False], ["right-top", "오른쪽 위로 이동", True],
                                ["right-bottom", "오른쪽 아래로 이동", False]], ("right top, another below", _menu_rows(page))
    page.keyboard.press("Escape")
    _pick(page, CITE_HANDLE, "right-top")
    assert _cells(page, CITE, DRAWER) == ["top", "bottom"]
    cite, drawer = _box(page, CITE), _box(page, DRAWER)
    assert abs(cite["top"] - 125) < 1 and abs(drawer["top"] - 602.5) < 1, (cite, drawer)
    expect(page.locator("#a11y-announce")).to_contain_text("인용된 구절 패널을 오른쪽 위로 옮겼습니다")
    assert _sides(page) == {"citations": "right-top"}
    ctx.close()
    # The left bottom with another above: only its own row is dimmed.
    ctx = _ctx(browser, 1920, 1080, sides={"bookmarks": "left", "citations": "left"})
    page = _page(ctx)
    _open_list(page)
    _open_cite(page)
    assert _cells(page, DRAWER, CITE) == ["top", "bottom"] and _box(page, CITE)["left"] < 600
    page.click(CITE_HANDLE)
    page.wait_for_selector(f"{MENU}:not([hidden])")
    # The right side, empty, is one row (ADR-107 §2).
    assert [r[2] for r in _menu_rows(page)] == [False, True, False], ("left bottom, another above", _menu_rows(page))
    ctx.close()


def test_3_다_찬_오른쪽_열에_열면_들어갈_칸의_패널이_닫힌다(browser):
    """③ 오른쪽에 플레이어와 북마크(`R=[플/북]`)에서 인용된 구절을 열면 북마크가 닫히고 인용된 구절이 그 칸에 선다(9). 포커스는 인용된
    구절 안. 왼쪽 북마크와 오른쪽 플레이어, 인용된 구절에서 검색 도우미로 책 선택을 열면 오른쪽에서 먼저 연 인용된 구절이 닫힌다(14-2)."""
    ctx, page = _player_page(browser, 1920)
    _dock(page, "right")
    page.wait_for_timeout(450)
    _open_list(page)
    assert _cells(page, SHEET, DRAWER) == ["top", "bottom"]
    _open_cite(page)
    page.wait_for_timeout(200)
    assert not _open_now(page, DRAWER) and _open_now(page, CITE) and page.locator(SHEET).is_visible()
    assert _cells(page, SHEET, CITE) == ["top", "bottom"]
    assert page.evaluate("() => document.querySelector('#cite-sheet').contains(document.activeElement)")
    ctx.close()
    ctx, page = _player_page(browser, 1920, sides={"bookmarks": "left"})
    _dock(page, "right")
    page.wait_for_timeout(450)
    _open_list(page)
    _open_cite(page)
    assert _open_now(page, DRAWER) and _open_now(page, CITE)
    _open_book_choice(page)
    page.wait_for_timeout(200)
    assert not _open_now(page, CITE), "the fourth stands on the right only: the right column's first opened panel closes"
    assert _open_now(page, DRAWER) and _open_now(page, "#book-filter-sheet") and page.locator(SHEET).is_visible()
    assert _cells(page, DRAWER, SHEET, "#book-filter-sheet") == ["full", "top", "bottom"]
    ctx.close()


def test_4_다_찬_오른쪽_열로_옮기면_자리를_바꾼다(browser):
    """④ `L=[북(왼)]`, `R=[플/인]`에서 북마크를 「오른쪽 아래로 이동」: 북마크가 플레이어 아래, 인용된 구절이 왼쪽 열(30). 아무것도 닫히지
    않고, 저장된 값은 북마크의 칸과 인용된 구절이 서 있던 쪽(왼쪽 열에 혼자 섰으므로 쪽만) 둘이다."""
    ctx, page = _player_page(browser, 1920, sides={"bookmarks": "left"})
    _dock(page, "right")
    page.wait_for_timeout(450)
    _open_list(page)
    _open_cite(page)
    before = _sides(page)
    _pick(page, HANDLE, "right-bottom")
    assert _open_now(page, DRAWER) and _open_now(page, CITE) and page.locator(SHEET).is_visible()
    assert _cells(page, SHEET, DRAWER, CITE) == ["top", "bottom", "full"]
    assert abs(_box(page, CITE)["left"] - 147.5) < 1 and abs(1920 - _box(page, DRAWER)["right"] - 147.5) < 1
    expect(page.locator("#a11y-announce")).to_contain_text("북마크 패널과 인용된 구절 패널의 자리를 바꿨습니다")
    after = _sides(page)
    assert after == {**before, "bookmarks": "right-bottom", "citations": "left"}, (before, after)
    ctx.close()


def test_5_1440px에서_모이고_넓히면_양쪽으로_좁히면_다시_모인다(browser):
    """⑤ 왼쪽 북마크를 연 채 인용 칩: 왼쪽 열에 위아래(16), 목록 단추는 왼쪽 끝. 1920px이면 기억한 쪽으로 저마다 열 전체(49), 다시
    1440px이면 왼쪽에 모인다(45)."""
    ctx = _ctx(browser, 1440, 900, sides={"bookmarks": "left"})
    page = _page(ctx)
    _open_list(page)
    _open_cite(page)
    assert _cells(page, DRAWER, CITE) == ["top", "bottom"]
    assert abs(_box(page, CITE)["left"] - _box(page, DRAWER)["left"]) < 1 and _box(page, DRAWER)["right"] < 720
    assert _box(page, LIST_BTN)["left"] < 100
    page.set_viewport_size({"width": 1920, "height": 900})
    page.wait_for_timeout(500)
    assert _cells(page, DRAWER, CITE) == ["full", "full"]
    assert abs(_box(page, DRAWER)["left"] - 147.5) < 1 and abs(1920 - _box(page, CITE)["right"] - 147.5) < 1
    page.set_viewport_size({"width": 1440, "height": 900})
    page.wait_for_timeout(500)
    assert _open_now(page, DRAWER) and _open_now(page, CITE)
    assert _cells(page, DRAWER, CITE) == ["top", "bottom"]
    assert abs(_box(page, CITE)["left"] - _box(page, DRAWER)["left"]) < 1 and _box(page, DRAWER)["right"] < 720
    ctx.close()


def test_6_오른쪽에_모인_동안_목록_단추는_왼쪽에_남고_인용을_닫으면_북마크가_왼쪽으로(browser):
    """⑥ 인용된 구절을 먼저 열고 왼쪽 북마크를 열면 오른쪽 열의 아래에 모인다(17). 목록 단추는 기억한 왼쪽 끝에 남는다(§15.6). 인용된
    구절을 닫으면 북마크가 혼자 남아 기억한 왼쪽 열로 가고, 읽기 칸도 반대쪽 묶음으로 간다(44)."""
    ctx = _ctx(browser, 1440, 900, sides={"bookmarks": "left"})
    page = _page(ctx)
    _open_cite(page)
    app_right = _box(page, "main#app")["left"]
    _open_list(page)
    assert _open_now(page, CITE) and _open_now(page, DRAWER)
    assert _cells(page, CITE, DRAWER) == ["top", "bottom"]
    assert _box(page, DRAWER)["left"] > 720 and abs(_box(page, DRAWER)["left"] - _box(page, CITE)["left"]) < 1
    assert abs(_box(page, "main#app")["left"] - app_right) < 1, "the reading column stays"
    assert _box(page, LIST_BTN)["left"] < 100, "the list button stays where it is remembered"
    page.click("#cite-sheet-close")
    page.wait_for_timeout(700)
    assert not _open_now(page, CITE) and _open_now(page, DRAWER)
    assert _cells(page, DRAWER) == ["full"]
    drawer, app = _box(page, DRAWER), _box(page, "main#app")
    assert drawer["right"] < 720 and abs(app["left"] - drawer["right"] - 16) < 1, (drawer, app)
    ctx.close()


def test_7_1440px의_한_열에서_오른쪽_아래로_이동하면_열_전체가_옮겨_간다(browser):
    """⑦ `L=[북/인(오)]`에서 인용된 구절을 「오른쪽 아래로 이동」: 두 패널이 함께 오른쪽 열로 가고 위아래는 그대로(34). 인용된 구절만
    칸을 기억하고 북마크는 왼쪽 그대로다."""
    ctx = _ctx(browser, 1440, 900, sides={"bookmarks": "left"})
    page = _page(ctx)
    _open_list(page)
    _open_cite(page)
    page.click(CITE_HANDLE)
    page.wait_for_selector(f"{MENU}:not([hidden])")
    assert [r[2] for r in _menu_rows(page)] == [False, True, False, False], _menu_rows(page)
    page.click(".dock-menu-item[data-row='right-bottom']")
    page.wait_for_timeout(500)
    assert _open_now(page, DRAWER) and _open_now(page, CITE)
    assert _cells(page, DRAWER, CITE) == ["top", "bottom"]
    drawer, cite, app = _box(page, DRAWER), _box(page, CITE), _box(page, "main#app")
    assert drawer["left"] > 720 and abs(drawer["left"] - cite["left"]) < 1 and abs(drawer["left"] - app["right"] - 16) < 1, (drawer, cite, app)
    assert _sides(page) == {"bookmarks": "left", "citations": "right-bottom"}
    ctx.close()


@pytest.mark.parametrize("font", [None, "24"])
def test_9_낮은_창에서_플레이어는_내용만큼이고_북마크가_나머지다(browser, font):
    """⑨ 1920 × 600px: 플레이어 위(125px부터 325.6px), 북마크 아래(462.6-588px, 125.4px). 글자 크기 24px이면 북마크에 6.5rem(156px)을
    남기고 플레이어가 600 − 149 − 156 = 295px로 줄어 그 안에서 스크롤한다(§15.3)."""
    ctx, page = _player_page(browser, 1920, 600, font=font)
    _dock(page, "right")
    page.wait_for_timeout(450)
    _open_list(page)
    assert _cells(page, SHEET, DRAWER) == ["top", "bottom"]
    assert page.evaluate("() => document.documentElement.dataset.dockSplitRight") == "top-content"
    player, drawer = _box(page, SHEET), _box(page, DRAWER)
    player_h = player["bottom"] - player["top"]
    assert abs(player["top"] - 125) < 1 and abs(drawer["bottom"] - 588) < 1, (player, drawer)
    assert abs(drawer["top"] - (player["bottom"] + 12)) < 1, (player, drawer)
    if font is None:
        assert abs(player_h - 325.6) < 1 and abs(drawer["bottom"] - drawer["top"] - 125.4) < 1, (player, drawer)
    else:
        assert abs(player_h - 295) < 1 and abs(drawer["bottom"] - drawer["top"] - 156) < 1, (player, drawer)
        scroll = page.evaluate("""() => [...document.querySelectorAll('#audio-sheet, #audio-sheet *')].some((e) =>
          e.scrollHeight > e.clientHeight + 1 && /(auto|scroll)/.test(getComputedStyle(e).overflowY))""")
        assert scroll, "the shrunk player scrolls inside"
    ctx.close()


def test_10_붙인_플레이어의_메뉴_다섯_줄로_위아래와_열을_옮기고_재생은_끊기지_않는다(browser):
    """⑩ `R=[플/북]`(1920px)의 플레이어 메뉴는 네 줄과 「패널에서 분리」이고 「오른쪽 위로」만 흐리다. 「오른쪽 아래로 이동」이면 북마크와
    위아래가 바뀐다(37). 1440px의 `R=[플/북]`에서 「왼쪽 위로 이동」이면 열 전체가 왼쪽으로 간다(38). 그동안 소리는 멈추지 않는다."""
    from .test_audio_continuous import _NATURAL_PLAYER
    ctx, page = _player_page(browser, 1920)
    page.evaluate(_NATURAL_PLAYER)
    page.evaluate("() => { window.__pauses = 0; window.__audio.addEventListener('pause', () => { window.__pauses++; }); }")
    page.click(".audio-sheet-play")
    _dock(page, "right")
    page.wait_for_timeout(450)
    _open_list(page)
    page.click(MOVE)
    page.wait_for_selector(f"{MENU}:not([hidden])")
    assert _menu_rows(page) == [["left", "왼쪽으로 이동", False], ["right-top", "오른쪽 위로 이동", True],
                                ["right-bottom", "오른쪽 아래로 이동", False], ["float", "패널에서 분리", False]]
    page.click(".dock-menu-item[data-row='right-bottom']")
    page.wait_for_timeout(450)
    assert _cells(page, DRAWER, SHEET) == ["top", "bottom"]
    assert page.evaluate("() => document.documentElement.dataset.dockSplitRight") == "bottom-content"
    drawer, player = _box(page, DRAWER), _box(page, SHEET)
    assert abs(drawer["top"] - 125) < 1 and abs(player["top"] - (drawer["bottom"] + 12)) < 1 and abs(player["bottom"] - 888) < 1, (drawer, player)
    expect(page.locator("#a11y-announce")).to_contain_text("플레이어를 오른쪽 아래로 옮겼습니다")
    assert page.evaluate("() => [window.__audio.paused, window.__pauses]") == [False, 0]
    ctx.close()
    ctx, page = _player_page(browser, 1440)
    page.evaluate(_NATURAL_PLAYER)
    page.evaluate("() => { window.__pauses = 0; window.__audio.addEventListener('pause', () => { window.__pauses++; }); }")
    page.click(".audio-sheet-play")
    _dock(page, "right")
    page.wait_for_timeout(450)
    _open_list(page)
    assert _box(page, DRAWER)["left"] > 720
    page.click(MOVE)
    page.wait_for_selector(f"{MENU}:not([hidden])")
    page.click(".dock-menu-item[data-row='left-top']")
    page.wait_for_timeout(500)
    expect(page.locator(SHEET)).to_have_attribute("data-side", "left")
    assert _cells(page, SHEET, DRAWER) == ["top", "bottom"]
    player, drawer, app = _box(page, SHEET), _box(page, DRAWER), _box(page, "main#app")
    assert abs(player["left"] - drawer["left"]) < 1 and player["right"] < 720 and abs(app["left"] - player["right"] - 16) < 1, (player, drawer, app)
    assert page.evaluate("() => [window.__audio.paused, window.__pauses]") == [False, 0]
    ctx.close()


_ORDER = """() => { const vw = document.documentElement.clientWidth;
  const named = [['headphone', '.title-audio-btn'], ['list', '> .title-bookmark-btn'], ['type', '.title-type-btn']]
    .map(([n, s]) => [n, document.querySelector('#page-title ' + s)?.getBoundingClientRect()]).filter(([, r]) => r && r.width);
  const left = named.filter(([, r]) => r.left + r.width / 2 < vw / 2).sort((a, b) => a[1].left - b[1].left).map(([n]) => n);
  const right = named.filter(([, r]) => r.left + r.width / 2 >= vw / 2).sort((a, b) => b[1].right - a[1].right).map(([n]) => n);
  return { left, right }; }"""


@pytest.mark.parametrize("width, sides, dock, left, right", [
    (1920, {"bookmarks": "right"}, None, ["headphone"], ["list", "type"]),
    (1920, {"bookmarks": "left"}, None, ["list", "headphone"], ["type"]),
    (1920, {"bookmarks": "right", "player": "right"}, "right", [], ["headphone", "list", "type"]),
    (1920, {"bookmarks": "right-top", "player": "right"}, "right", [], ["list", "headphone", "type"]),
    (1920, {"bookmarks": "right-bottom", "player": "right-top"}, "right", [], ["headphone", "list", "type"]),
    (1920, {"bookmarks": "left", "player": "right"}, "right", ["list"], ["headphone", "type"]),
    (1920, {"bookmarks": "right", "player": "left"}, "left", ["headphone"], ["list", "type"]),
    (1920, {"bookmarks": "left", "player": "left"}, "left", ["headphone", "list"], ["type"]),
    (1920, {"bookmarks": "left-top", "player": "left"}, "left", ["list", "headphone"], ["type"]),
    (1440, {"bookmarks": "left", "player": "right"}, "right", [], ["headphone", "list", "type"]),
    (1440, {"bookmarks": "right", "player": "left"}, "left", ["headphone", "list"], ["type"]),
])
def test_11_제목_줄_단추의_차례(browser, width, sides, dock, left, right):
    """⑪ §15.6의 표: 한쪽의 바깥 끝부터 위 칸을 기억한 패널의 단추, 쪽만 기억한 단추(플레이어, 북마크의 차례), 아래 칸을 기억한 단추,
    패널과 상관없는 단추(떠 있는 바의 헤드폰, 글자). 헤드폰 단추는 붙인 플레이어의 쪽을 따라가고 떠 있으면 왼쪽이다. 한 열의 창에서는 목록
    단추가 플레이어 쪽에 선다."""
    ctx, page = _player_page(browser, width, sides=sides)
    if dock:
        _dock(page, dock)
        page.wait_for_timeout(450)
    assert page.evaluate(_ORDER) == {"left": left, "right": right}, (width, sides, dock)
    ctx.close()


def test_12_좁아질_때_셋이면_포커스가_든_패널과_나중에_연_패널이_남는다(browser):
    """⑫ 전례독서 1700px에서 `L=[북/특]`(북 먼저), `R=[인]`, 포커스는 인용된 구절 안. 1500px로 좁히면 둘만 들어가 포커스가 든 인용된 구절과
    나중에 연 「절기에 맞는 다른 글」이 남고 북마크가 닫힌다(47). 북마크는 창 가장자리로 튀지 않고 선 자리에서 나간다. 남은 둘은 먼저 연
    「절기에 맞는 다른 글」의 왼쪽에 모이고, 둘 다 쪽만 기억해 먼저 연 것이 위다."""
    ctx, page = _lect_page(browser, 1700, sides={"bookmarks": "left", "propers": "left"})
    _lect_list(page)
    _lect_propers(page)
    _lect_cite(page)
    assert _cells(page, DRAWER, PROPERS, CITE) == ["top", "bottom", "full"]
    page.focus("#cite-sheet-close")
    was = _box(page, DRAWER)
    page.set_viewport_size({"width": 1500, "height": 1000})
    page.wait_for_timeout(30)
    if _box(page, DRAWER):
        # The place it is pinned at, not its box (the box moves with the slide-out, test_dock_sides.py ⑤).
        off = page.evaluate("(s) => parseFloat(getComputedStyle(document.querySelector(s)).left)", DRAWER)
        assert abs(off - was["left"]) <= 0.5 and was["left"] > 30, (was, off)
    page.wait_for_timeout(600)
    assert not _open_now(page, DRAWER) and _open_now(page, PROPERS) and _open_now(page, CITE)
    assert _cells(page, PROPERS, CITE) == ["top", "bottom"]
    propers, cite = _box(page, PROPERS), _box(page, CITE)
    assert abs(propers["left"] - cite["left"]) < 1 and propers["right"] < 750 and cite["top"] > propers["bottom"], (propers, cite)
    ctx.close()


def test_13_셋이_열린_전례독서의_Esc는_하나씩_닫고_북마크는_포커스가_안에_있을_때만(browser):
    """⑬ 1920px 전례독서: 「절기에 맞는 다른 글」, 인용된 구절(오른쪽 위아래), 북마크(왼쪽). 포커스가 인용된 구절 안이면 Esc는 인용된 구절만
    닫는다. 포커스가 본문(인용 칩)이면 북마크(`escInside`)를 빼고 나중에 연 것 하나가 닫힌다. 남은 것이 북마크뿐이면 Esc는 아무것도 닫지 않는다."""
    ctx, page = _lect_page(browser, 1920, sides={"bookmarks": "left"})
    _lect_propers(page)
    _lect_cite(page)
    _lect_list(page)
    assert _cells(page, PROPERS, CITE, DRAWER) == ["top", "bottom", "full"]
    page.focus("#cite-sheet-close")
    page.keyboard.press("Escape")
    page.wait_for_timeout(500)
    assert [_open_now(page, s) for s in (PROPERS, CITE, DRAWER)] == [True, False, True], "the one focus is in"
    # Open the citations again and the bookmarks last: the opening order is 특, 인, 북.
    _lect_cite(page)
    page.click("#bookmark-drawer-close")
    page.wait_for_timeout(500)
    _lect_list(page)
    # Focus on the reading column (a button in it), not on nothing: with no focus the bookmarks may close too (test_dock_sides.py ⑥).
    page.focus(".cite-chip")
    page.keyboard.press("Escape")
    page.wait_for_timeout(500)
    assert [_open_now(page, s) for s in (PROPERS, CITE, DRAWER)] == [True, False, True], "the bookmarks skipped: the citations"
    page.focus(".cite-chip")
    page.keyboard.press("Escape")
    page.wait_for_timeout(500)
    assert [_open_now(page, s) for s in (PROPERS, CITE, DRAWER)] == [False, False, True]
    page.focus(".cite-chip")
    page.keyboard.press("Escape")
    page.wait_for_timeout(500)
    assert _open_now(page, DRAWER), "focus outside the bookmarks: Escape leaves them open"
    ctx.close()


def test_14_1단계의_저장_값은_쪽만_기억한_것으로_읽는다(browser):
    """⑭ 1단계가 저장한 `{"bookmarks":"left"}`: 1920px에서 왼쪽 열 전체에 선다. 값은 그대로이고, 다른 패널이 같은 쪽에 들어오면 쪽만
    기억한 둘이라 먼저 연 북마크가 위다."""
    ctx = _ctx(browser, 1920, 1000, sides={"bookmarks": "left"})
    page = _page(ctx)
    _open_list(page)
    drawer = _box(page, DRAWER)
    assert _cells(page, DRAWER) == ["full"]
    assert abs(drawer["left"] - 147.5) < 1 and abs(drawer["top"] - 125) < 1 and abs(drawer["bottom"] - 988) < 1, drawer
    assert _sides(page) == {"bookmarks": "left"}
    page.evaluate("() => { const s = JSON.parse(localStorage.getItem('bible-panel-sides')); s.citations = 'left'; localStorage.setItem('bible-panel-sides', JSON.stringify(s)); }")
    page.reload()
    page.wait_for_selector(".chapter-text .verse")
    page.wait_for_timeout(200)
    _open_list(page)
    _open_cite(page)
    assert _cells(page, DRAWER, CITE) == ["top", "bottom"] and _box(page, CITE)["left"] < 600
    ctx.close()


def test_15_아래_칸_옆에서_연_주석_창은_열의_가로_끝_안이다(browser):
    """⑮ 1920 × 1080px 마태 4장, `R=[북/인]`: 아래 칸(602.5px부터) 옆의 높이에 있는 ※ 가운데 읽기 칸의 가장 오른쪽 것을 누르면, 주석 창은
    읽기 칸 안이고 열의 왼쪽 끝(패널의 왼쪽 끝)에서 8px 안이다. 위아래 칸은 가로 끝이 같아 하나일 때와 같다(§15.9)."""
    ctx = _ctx(browser, 1920, 1080)
    page = _page(ctx, "matt/4")
    _open_list(page)
    _open_cite(page)
    assert _cells(page, DRAWER, CITE) == ["top", "bottom"]
    marks = ".parallel-anchor, .note-anchor:not(.note-anchor--variant)"
    # The rightmost mark far enough down the chapter to be scrolled to 820px.
    idx = page.evaluate("""(s) => { const ms = [...document.querySelectorAll(s)];
      const xs = ms.map((m) => { const r = m.getBoundingClientRect(); return r.width && r.top + scrollY > 900 ? r.right : -Infinity; });
      return xs.indexOf(Math.max(...xs)); }""", marks)
    mark = page.locator(marks).nth(idx)
    # Bring the mark to 820px from the window's top: beside the bottom cell.
    mark.evaluate("(m) => window.scrollTo({ top: window.scrollY + m.getBoundingClientRect().top - 820, behavior: 'instant' })")
    page.wait_for_timeout(200)
    at = mark.evaluate("(m) => m.getBoundingClientRect().top")
    cite = _box(page, CITE)
    assert cite["top"] < at < cite["bottom"], (at, cite)
    mark.evaluate("(m) => m.click()")
    page.wait_for_function(NOTE_TOOLTIP_OPEN)
    page.wait_for_timeout(300)
    t, app = _box(page, "#note-tooltip"), _box(page, "main#app")
    assert t["left"] >= app["left"] - 0.5 and t["right"] <= cite["left"] - 8 + 0.5, (t, cite, app)
    assert t["right"] <= _box(page, DRAWER)["left"] - 8 + 0.5, "clear of the top cell too"
    ctx.close()


@pytest.mark.parametrize("sides, player_cell, drawer_cell", [
    ({"bookmarks": "right"}, "top", "bottom"),                       # 6: 쪽만 기억한 둘은 플레이어가 위
    ({"bookmarks": "left-top", "player": "left"}, "bottom", "top"),  # 7: 위 칸을 기억한 북마크가 위
])
def test_16_패널이_선_열에_붙인_플레이어는_내용만큼이다(browser, sides, player_cell, drawer_cell):
    """⑯ 패널을 먼저 연 열에 플레이어를 붙여도(§15.4의 6, 7) 플레이어는 내용만큼(325.6px)이고 조작부가 다 보인다. 패널이 남은 높이를 쓴다.
    헤드폰 단추로 숨겼다 다시 보여도(14-4) 같은 높이다."""
    ctx, page = _player_page(browser, 1920, 1000, sides=sides)
    _open_list(page)
    side = "left" if sides.get("player") == "left" else "right"
    _dock(page, side)
    page.wait_for_timeout(500)
    assert _cells(page, SHEET, DRAWER) == [player_cell, drawer_cell]
    player, drawer = _box(page, SHEET), _box(page, DRAWER)
    height = player["bottom"] - player["top"]
    assert abs(height - 325.6) < 2, player
    assert page.evaluate("(s) => { const e = document.querySelector(s); return e.scrollHeight - e.clientHeight; }", SHEET) <= 1, "nothing scrolled away"
    if player_cell == "top":
        assert abs(drawer["top"] - (player["bottom"] + 12)) < 1.5 and abs(drawer["bottom"] - 988) < 1, (player, drawer)
    else:
        assert abs(player["bottom"] - 988) < 1 and abs(player["top"] - (drawer["bottom"] + 12)) < 1.5, (player, drawer)
    page.click("#page-title .title-audio-btn")
    page.wait_for_selector(SHEET, state="hidden")
    page.click("#page-title .title-audio-btn")
    page.wait_for_selector(f"{SHEET}:not([hidden])")
    page.wait_for_timeout(600)
    player = _box(page, SHEET)
    assert abs(player["bottom"] - player["top"] - 325.6) < 2, ("shown again", player)
    ctx.close()


def test_17_왼쪽에_여는_패널은_왼쪽에서_미끄러져_들어온다(browser):
    """⑰ 1920px, 북마크를 왼쪽에 둔 채 연다: 오른쪽에서 옮겨 오지 않고 왼쪽에서 들어온다(ADR-104 §11, ADR-106 §11)."""
    ctx = _ctx(browser, 1920, 1000, sides={"bookmarks": "left"})
    page = _page(ctx)
    page.click(LIST_BTN)
    page.wait_for_selector(f"{DRAWER}:not([hidden])")
    page.wait_for_timeout(30)
    state = page.evaluate("(s) => { const e = document.querySelector(s); return { instant: e.classList.contains('side-panel-instant'), "
                          "anims: e.getAnimations().map((a) => a.animationName || 'js'), left: e.getBoundingClientRect().left }; }", DRAWER)
    assert not state["instant"] and "side-panel-in" in state["anims"], state
    assert state["left"] < 147.5, ("coming in from the left edge", state)
    page.wait_for_timeout(500)
    assert abs(_box(page, DRAWER)["left"] - 147.5) < 1
    ctx.close()


def test_8_가로로_든_아이패드에서_북마크와_인용된_구절이_한_열에_선다(browser):
    """⑧ 1180 × 820 터치 기기(가로로 든 11인치 아이패드): 북마크는 두 열의 폭에서 패널이다(#1147). 북마크를 왼쪽에 둔 채 인용 칩을 누르면
    인용된 구절이 북마크의 열 아래 칸에 모이고(§15.4의 16), 두 칸은 335.5px씩이다(§15.3). 목록 단추는 왼쪽 끝이다."""
    ctx = _ctx(browser, 1180, 820, touch=True, sides={"bookmarks": "left"})
    page = _page(ctx)
    if not page.evaluate("() => window.appHelpers.isTouchInput()"):
        ctx.close()
        pytest.skip("this Chromium does not report a coarse, non-hovering pointer")
    page.tap(LIST_BTN)
    page.wait_for_selector(f"{DRAWER}:not([hidden])")
    page.wait_for_timeout(450)
    assert page.evaluate("() => document.querySelector('#bookmark-drawer').dataset.sideMode") == "dock"
    page.tap(".cite-chip")
    page.wait_for_selector(f"{CITE}:not([hidden])")
    page.wait_for_timeout(450)
    assert _cells(page, DRAWER, CITE) == ["top", "bottom"]
    drawer, cite = _box(page, DRAWER), _box(page, CITE)
    assert abs(drawer["left"] - 12) < 1 and abs(cite["left"] - 12) < 1, (drawer, cite)
    assert abs((drawer["bottom"] - drawer["top"]) - 335.5) < 1.5 and abs((cite["bottom"] - cite["top"]) - 335.5) < 1.5, (drawer, cite)
    assert _box(page, LIST_BTN)["left"] < 100
    ctx.close()


# ── 3단계: 손잡이를 끌어서 놓기(ADR-107, 설계 §16.14) ──

ZONES = ".dock-drop-zone"
GHOST = ".dock-drag-ghost"


def _press(page, selector):
    """Press the pointer on a handle's middle; returns where."""
    b = _box(page, selector)
    x, y = (b["left"] + b["right"]) / 2, (b["top"] + b["bottom"]) / 2
    page.mouse.move(x, y)
    page.mouse.down()
    return x, y


def _drag_to(page, selector, x, y, *, release=True):
    _press(page, selector)
    page.mouse.move(x, y, steps=10)
    if release:
        page.mouse.up()
        page.wait_for_timeout(450)


def _zones(page):
    return page.evaluate(f"() => [...document.querySelectorAll('{ZONES}')].map((z) => [z.dataset.place, 'over' in z.dataset])")


def _settled(page):
    """Nothing of the drag is left: no boxes, no label, no dimmed panel, no root mark."""
    return page.evaluate(f"""() => !document.querySelector('{ZONES}') && !document.querySelector('{GHOST}')
      && !document.querySelector('[data-dock-dragging]') && !document.documentElement.classList.contains('dock-dragging')""")


def test_16_1_끌어서_빈_왼쪽_열에_놓으면_왼쪽_열에_선다(browser):
    """§16.14의 1(§15.4의 25): 끄는 동안 패널은 제자리에서 흐려지고, 빈 왼쪽 열은 칸 상자 하나이며 포인터가 들면 `data-over`. 놓으면
    왼쪽 열 전체에 서고 쪽만 기억하며 메뉴와 같은 글을 알린다(ADR-107 §2, 사용자의 방향 2026-12-25)."""
    ctx = _ctx(browser, 1920, 1080)
    page = _page(ctx)
    _open_list(page)
    _drag_to(page, HANDLE, 300, 300, release=False)
    assert _zones(page) == [["left", True]], "the empty left column is one cell"
    assert page.evaluate(f"() => document.querySelector('{DRAWER}').hasAttribute('data-dock-dragging')")
    assert page.locator(GHOST).text_content() == "북마크"
    assert _box(page, DRAWER)["left"] > 1300, "the panel stays where it stands"
    page.mouse.move(960, 500, steps=3)
    assert _zones(page) == [["left", False]], "over the reading column: no cell"
    page.mouse.move(300, 800, steps=3)
    page.mouse.up()
    page.wait_for_timeout(450)
    assert _settled(page)
    assert _cells(page, DRAWER) == ["full"]
    assert page.evaluate(f"() => document.querySelector('{DRAWER}').dataset.sideAt") == "left"
    assert _sides(page) == {"bookmarks": "left"}
    expect(page.locator("#a11y-announce")).to_contain_text("북마크 패널을 왼쪽으로 옮겼습니다")
    assert abs(_box(page, DRAWER)["left"] - 147.5) < 1
    assert page.locator(MENU).is_hidden(), "the click that ends a drag opens no menu"
    ctx.close()


def test_16_2_같은_열의_아래_칸에_놓으면_위아래가_바뀐다(browser):
    """§16.14의 2(§15.4의 27과 같은 결과): 오른쪽 위의 북마크를 오른쪽 아래 칸에 놓는다. 자기 칸(오른쪽 위)에는 상자가 없다."""
    ctx = _ctx(browser, 1920, 1080)
    page = _page(ctx)
    _open_list(page)
    _open_cite(page)
    _drag_to(page, HANDLE, 1600, 900, release=False)
    assert _zones(page) == [["left", False], ["right-bottom", True]]
    page.mouse.up()
    page.wait_for_timeout(450)
    assert _cells(page, DRAWER, CITE) == ["bottom", "top"]
    assert _sides(page) == {"bookmarks": "right-bottom"}
    ctx.close()


def test_16_3_다_찬_열에_놓으면_자리를_바꾼다(browser):
    """§16.14의 3(§15.4의 30): 왼쪽 북마크를 플레이어와 인용된 구절로 다 찬 오른쪽 열의 아래 칸에 놓으면 인용된 구절과 자리를 바꾼다."""
    ctx, page = _player_page(browser, 1920, 1080, sides={"bookmarks": "left"})
    _dock(page, "right")
    page.wait_for_timeout(450)
    _open_list(page)
    _open_cite(page)
    assert _cells(page, SHEET, CITE) == ["top", "bottom"]
    _drag_to(page, HANDLE, 1600, 900)
    assert page.evaluate(f"() => document.querySelector('{DRAWER}').dataset.sideAt") == "right"
    assert page.evaluate(f"() => document.querySelector('{CITE}').dataset.sideAt") == "left"
    assert _cells(page, DRAWER) == ["bottom"]
    sides = _sides(page)
    assert sides["bookmarks"] == "right-bottom" and sides["citations"] == "left", sides
    expect(page.locator("#a11y-announce")).to_contain_text("북마크 패널과 인용된 구절 패널의 자리를 바꿨습니다")
    ctx.close()


def test_16_4_칸_밖에_놓으면_아무것도_바뀌지_않는다(browser):
    """§16.14의 4, 5: 읽기 칸 가운데에 놓으면 그대로이고, 끈 뒤의 click은 메뉴를 열지 않는다. 8px 안에서 뗀 누름은 메뉴를 연다."""
    ctx = _ctx(browser, 1920, 1080)
    page = _page(ctx)
    _open_list(page)
    before = _box(page, DRAWER)
    _drag_to(page, HANDLE, 960, 500)
    assert _settled(page)
    assert _box(page, DRAWER) == before
    assert _sides(page) == {}
    assert page.locator(MENU).is_hidden()
    x, y = _press(page, HANDLE)
    page.mouse.move(x + 4, y + 3)
    page.mouse.up()
    page.wait_for_selector(f"{MENU}:not([hidden])")
    ctx.close()


def test_16_6_끄는_동안_Esc를_누르면_그만두고_패널은_열린_채다(browser):
    ctx = _ctx(browser, 1920, 1080)
    page = _page(ctx)
    _open_list(page)
    _drag_to(page, HANDLE, 300, 300, release=False)
    page.keyboard.press("Escape")
    assert _settled(page)
    page.wait_for_timeout(600)   # held past the click guard's time: the release still opens no menu
    page.mouse.up()
    page.wait_for_timeout(300)
    assert _open_now(page, DRAWER), "Escape gave the drag up, not the panel"
    assert page.evaluate(f"() => document.querySelector('{DRAWER}').dataset.sideAt") == "right"
    assert page.locator(MENU).is_hidden()
    ctx.close()


def test_16_7_한_열의_창에서_반대쪽_칸에_놓으면_열과_읽기_칸이_옮겨_간다(browser):
    """§16.14의 7(§15.4의 33): 1440px. 왼쪽 칸의 맞히는 범위는 0-516.25px이고 지금의 읽기 칸 위에 겹친다."""
    ctx = _ctx(browser, 1440, 900)
    page = _page(ctx)
    _open_list(page)
    _drag_to(page, HANDLE, 500, 300)
    assert page.evaluate(f"() => document.querySelector('{DRAWER}').dataset.sideAt") == "left"
    assert abs(_box(page, DRAWER)["left"] - 115.75) < 1
    assert _sides(page) == {"bookmarks": "left"}
    ctx.close()


def test_16_8_가로로_든_아이패드에서_손가락으로_끌어_놓는다(browser):
    """§16.14의 8: 1180 × 820 터치. 손잡이에서 시작한 손가락은 본문을 스크롤하지 않는다."""
    ctx = _ctx(browser, 1180, 820, touch=True)
    page = _page(ctx)
    page.tap(".cite-chip")
    page.wait_for_selector(f"{CITE}:not([hidden])")
    page.wait_for_timeout(450)
    assert page.evaluate(f"() => document.querySelector('{CITE}').dataset.sideMode") == "dock"
    scroll = page.evaluate("() => scrollY")
    b = _box(page, CITE_HANDLE)
    x, y = (b["left"] + b["right"]) / 2, (b["top"] + b["bottom"]) / 2
    cdp = ctx.new_cdp_session(page)
    cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": x, "y": y}]})
    for i in range(1, 11):
        cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": x + (200 - x) * i / 10, "y": y + (600 - y) * i / 10}]})
    assert _zones(page) == [["left", True]]
    cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
    page.wait_for_timeout(500)
    assert page.evaluate(f"() => document.querySelector('{CITE}').dataset.sideAt") == "left"
    assert _sides(page) == {"citations": "left"}
    assert page.evaluate("() => scrollY") == scroll
    assert page.locator(MENU).is_hidden(), "the touch's late click opens no menu"
    ctx.close()


def test_16_9_움직임_줄이기에서는_놓으면_바로_새_자리에_선다(browser):
    ctx = _ctx(browser, 1920, 1080)
    page = _page(ctx)
    page.emulate_media(reduced_motion="reduce")
    _open_list(page)
    _drag_to(page, HANDLE, 300, 300, release=False)
    assert page.evaluate(f"() => getComputedStyle(document.querySelector('.dock-drop-zones')).animationName") == "none"
    page.mouse.up()
    assert page.evaluate(f"() => document.querySelector('{DRAWER}').getAnimations().filter((a) => a.playState === 'running').length") == 0
    assert abs(_box(page, DRAWER)["left"] - 147.5) < 1
    ctx.close()


def test_16_10_끄는_동안_창의_크기가_바뀌면_그만둔다(browser):
    """§16.3의 5: 칸은 끌기를 시작할 때의 창으로 쟀다. 창이 바뀌면 그만두고 아무것도 옮기지 않으며, 늦게 뗀 놓기도 메뉴를 열지 않는다."""
    ctx = _ctx(browser, 1920, 1080)
    page = _page(ctx)
    _open_list(page)
    _drag_to(page, HANDLE, 300, 300, release=False)
    page.set_viewport_size({"width": 1800, "height": 1000})
    page.wait_for_timeout(300)
    assert _settled(page)
    page.wait_for_timeout(500)
    page.mouse.up()
    page.wait_for_timeout(300)
    assert page.evaluate(f"() => document.querySelector('{DRAWER}').dataset.sideAt") == "right"
    assert _sides(page) == {}
    assert page.locator(MENU).is_hidden()
    ctx.close()
