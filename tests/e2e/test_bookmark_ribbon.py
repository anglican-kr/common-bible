"""E2E: 장 화면의 리본, 북마크 목록 단추와 시트, 고른 절 가까이에 뜨는 절 선택 바, 큰 화면 터치의 줄마다 「더 보기」(ADR-096).

- 빈 리본은 저장 창 없이 그 장 전체를 최상위의 끝에 저장하고, 보던 절을 `at`에 담는다(§1, §2)
- 채운 리본은 그 장의 장 전체 북마크를 모두 지우고, 「되돌리기」가 같은 식별자, 같은 폴더, 같은 자리로 되살린다(§1, §3)
- 리본은 머리말 화면에 없고, 목록이 열린 동안 숨는다(§1). `/bookmarks`는 성서 목록 위에 목록을 연다(§6)
- 절 선택 바는 마지막으로 고른 절 바로 아래에 뜨고 탭 바를 숨기지 않는다(§7)
- 큰 화면의 터치 기기는 줄을 밀지 않고 줄마다 「더 보기」로 수정과 삭제를 연다(§8)

홈의 「모두 보기」가 홈을 떠나지 않고 목록을 여는 것은 test_home.py가 본다.
"""
import json

import pytest

from .conftest import CLEAR_APP_STORAGE, IPHONE_UA, MOBILE_VIEWPORT

BASE = "http://localhost:8080"

RIBBON = "#chapter-ribbon"
DRAWER = "#bookmark-drawer"
LIST_BTN = "#page-title .title-bookmark-btn, .title-bookmark-btn"


def _phone(browser, width=MOBILE_VIEWPORT["width"], height=MOBILE_VIEWPORT["height"]):
    ctx = browser.new_context(viewport={"width": width, "height": height}, user_agent=IPHONE_UA,
                              is_mobile=True, has_touch=True)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    return ctx, ctx.new_page()


def _open_chapter(page, path):
    page.goto(f"{BASE}/{path}")
    page.wait_for_selector("article.chapter-text .verse")
    page.wait_for_selector(f"{RIBBON}:not([hidden])")


def _store(page):
    return page.evaluate("() => window.appStorage.loadBookmarks()")


def _ids(nodes):
    """Tree shape as nested ids, so a restore can be compared place by place."""
    return [(n["id"], _ids(n.get("children", []))) if n.get("type") == "folder" else n["id"] for n in nodes]


def test_empty_ribbon_saves_the_chapter_at_once_with_the_verse_being_read(browser):
    """빈 리본을 누르면 저장 창 없이 장 전체가 최상위의 끝에 저장되고, 보던 절이 `at`에 담겨 목록의 주소에 붙는다."""
    ctx, page = _phone(browser)
    try:
        _open_chapter(page, "gen/1")
        assert page.get_attribute(RIBBON, "aria-pressed") == "false"
        # 읽던 자리를 장 가운데로 옮긴다. 리본은 저장하기 전에 기다리던 스크롤 저장을 먼저 한다(flushReadingScroll)
        page.evaluate("() => document.getElementById('v12').scrollIntoView({ block: 'start' })")
        page.wait_for_timeout(100)
        page.evaluate("() => window.flushReadingScroll()")
        reading = page.evaluate("() => window.appStorage.loadReadingPosition()")
        assert reading["bookId"] == "gen" and reading["chapter"] == 1 and reading["verse"] > 1, reading

        page.click(RIBBON)
        page.wait_for_selector(f"{RIBBON}[aria-pressed='true']")
        assert page.locator("#bm-save-modal").is_hidden()   # 저장 창을 열지 않는다

        store = _store(page)
        assert len(store) == 1, store
        bm = store[0]
        assert bm["type"] == "bookmark" and bm["bookId"] == "gen" and bm["chapter"] == 1
        assert bm["verseSpec"] == "all"
        assert bm["label"] == "창세 1장"
        assert bm["note"] == ""
        assert isinstance(bm.get("at"), int) and bm["at"] > 1, bm

        page.click(LIST_BTN)
        page.wait_for_selector(f"{DRAWER}:not([hidden])")
        href = page.locator("#bookmark-drawer-body .bm-bookmark-link").first.get_attribute("href")
        assert href == f"/gen/1?at={bm['at']}", href
    finally:
        ctx.close()


def test_ribbon_at_the_chapter_top_stores_no_verse(browser):
    """장의 맨 위(읽던 자리가 없음)에서 저장한 북마크에는 `at`이 없다."""
    ctx, page = _phone(browser)
    try:
        _open_chapter(page, "john/3")
        page.click(RIBBON)
        page.wait_for_selector(f"{RIBBON}[aria-pressed='true']")
        pos = page.evaluate("() => window.appStorage.loadReadingPosition()")
        bm = _store(page)[0]
        # 첫 절이 읽는 줄에 있으면 읽던 자리는 1절이거나 없다. 어느 쪽이든 리본은 그 자리를 그대로 담는다
        if pos and pos.get("bookId") == "john" and pos.get("chapter") == 3 and pos.get("verse"):
            assert bm.get("at") == pos["verse"]
        else:
            assert "at" not in bm
    finally:
        ctx.close()


_SEED = [
    {"type": "bookmark", "id": "bm-top", "bookId": "gen", "chapter": 1, "verseSpec": "all",
     "label": "창세 1장 첫째", "note": "메모 하나", "createdAt": 1000},
    {"type": "bookmark", "id": "bm-other", "bookId": "john", "chapter": 3, "verseSpec": "all",
     "label": "요한 3장", "note": "", "createdAt": 1001},
    {"type": "folder", "id": "f-1", "name": "대림", "expanded": True, "children": [
        {"type": "bookmark", "id": "bm-x", "bookId": "ps", "chapter": 23, "verseSpec": "all",
         "label": "시편 23편", "note": "", "createdAt": 1002},
        {"type": "bookmark", "id": "bm-in", "bookId": "gen", "chapter": 1, "verseSpec": "all",
         "label": "창세 1장 폴더", "note": "메모 둘", "at": 5, "createdAt": 1003},
    ]},
    {"type": "bookmark", "id": "bm-verse", "bookId": "gen", "chapter": 1, "verseSpec": "3",
     "label": "창세 1:3", "note": "", "createdAt": 1004},
]


def test_filled_ribbon_clears_whole_chapter_bookmarks_and_tells_the_screen_reader_only(browser):
    """채운 리본은 그 장의 장 전체 북마크를 모두(폴더 안 것까지) 지우고 절 북마크는 남긴다. 화면에는 알림을 띄우지 않고(사용자 결정
    2026-12-23, 이슈 #1052) 스크린 리더만 「북마크를 삭제했습니다」를 듣는다. 되돌리기는 없다(ADR-096 §3)."""
    ctx, page = _phone(browser)
    try:
        page.goto(f"{BASE}/gen/1")
        page.wait_for_selector("article.chapter-text .verse")
        page.evaluate(f"() => window.syncStoreV2.saveBookmarks({json.dumps(_SEED)})")
        # 다시 읽으면 CLEAR_APP_STORAGE가 저장소를 비운다. 그 자리에서 리본이 저장소를 다시 읽게 한다
        page.evaluate("() => window.setRibbonChapter({ bookId: 'gen', chapter: 1 })")
        page.wait_for_selector(f"{RIBBON}[aria-pressed='true']")

        page.click(RIBBON)
        page.wait_for_selector(f"{RIBBON}[aria-pressed='false']")
        after = _store(page)
        assert _ids(after) == ["bm-other", ("f-1", ["bm-x"]), "bm-verse"], _ids(after)

        page.wait_for_function("() => document.getElementById('a11y-announce').textContent.trim().startsWith('북마크를 삭제했습니다')")
        page.wait_for_timeout(300)
        assert page.locator("#notice-stack .snackbar").count() == 0, "no text notice on screen"
    finally:
        ctx.close()


def test_ribbon_not_on_the_prologue_and_hidden_while_the_list_is_open(browser):
    """머리말 화면에는 리본이 없고 목록 단추는 있다. 장 화면에서 목록을 연 동안 리본은 숨는다."""
    ctx, page = _phone(browser)
    try:
        page.goto(f"{BASE}/sir/prologue")
        page.wait_for_selector("article.chapter-text, article")
        page.wait_for_selector(LIST_BTN)
        assert page.locator(RIBBON).is_hidden()
        assert page.locator(".title-bookmark-btn").first.is_visible()

        _open_chapter(page, "gen/1")
        assert page.locator(RIBBON).is_visible()
        page.click(LIST_BTN)
        page.wait_for_selector(f"{DRAWER}:not([hidden])")
        page.wait_for_function("() => document.body.classList.contains('bm-list-open')")
        assert page.locator(RIBBON).is_hidden()
        page.click("#bookmark-drawer-close")
        page.wait_for_selector(DRAWER, state="hidden")
        assert page.locator(RIBBON).is_visible()
    finally:
        ctx.close()


def test_bookmarks_address_opens_the_list_over_the_book_list(browser):
    """`/bookmarks`는 성서 목록의 첫 구분을 그리고 그 위에 목록을 연다. 주소는 `/bible`로 바뀐다."""
    ctx, page = _phone(browser)
    try:
        page.goto(f"{BASE}/bookmarks")
        page.wait_for_selector(f"{DRAWER}:not([hidden])")
        page.wait_for_function("() => location.pathname === '/bible'")
        assert page.locator("#app .book-list, #app a[href='/gen']").count() > 0
        assert page.locator("[data-tab='bookmarks']").count() == 0
    finally:
        ctx.close()


_RIBBON_BOXES = """() => {
  const btn = document.getElementById('chapter-ribbon').getBoundingClientRect();
  const svg = document.querySelector('#chapter-ribbon svg').getBoundingClientRect();
  // The share glyph (Phosphor "share", ADR-116 §5) ends inside its 256 viewBox, so its svg box runs past the drawn
  // shape; the path's box is the shape. The ribbon's fill reaches its svg's edges, so its svg box is the shape.
  const last = [...document.querySelectorAll('#page-title > :is(.title-bookmark-btn, .title-share-btn) svg path')].filter((p) => p.getBoundingClientRect().width > 0).at(-1)
    .getBoundingClientRect();
  return { w: btn.width, h: btn.height, ribbonRight: svg.right, lastRight: last.right, ribbonW: svg.width, ribbonH: svg.height };
}"""


@pytest.mark.parametrize("width", [320, 375])
def test_ribbon_tap_target_and_right_edge(browser, width):
    """리본의 누르는 자리는 44×44 이상이고 리본은 14×20px이다(사용자 결정 2026-12-23). 휴대폰에서 리본 그림의 오른쪽 끝은 맨 오른쪽
    단추(공유, ADR-116 §5) 그림(단추의 svg 상자가 아니라 그린 모양)의 오른쪽 끝과 같다(§1)."""
    ctx, page = _phone(browser, width=width, height=700)
    try:
        _open_chapter(page, "gen/1")
        m = page.evaluate(_RIBBON_BOXES)
        assert m["w"] >= 44 and m["h"] >= 44, m
        assert abs(m["ribbonW"] - 14) < 0.5 and abs(m["ribbonH"] - 20) < 0.5, m
        if width == 375:
            assert abs(m["ribbonRight"] - m["lastRight"]) <= 1, m
    finally:
        ctx.close()


# Colors come back in any CSS syntax (rgb, oklch, color-mix); a 1×1 canvas turns each into sRGB bytes.
_RIBBON_CONTRAST = """() => {
  const ctx = document.createElement('canvas').getContext('2d', { willReadFrequently: true });
  // `under`: a colour to paint first, so a translucent one is seen as it shows over it.
  const rgb = (css, under) => { ctx.clearRect(0, 0, 1, 1);
    if (under) { ctx.fillStyle = under; ctx.fillRect(0, 0, 1, 1); }
    ctx.fillStyle = '#000'; ctx.fillStyle = css; ctx.fillRect(0, 0, 1, 1);
    return [...ctx.getImageData(0, 0, 1, 1).data.slice(0, 3)]; };
  const alpha = (css) => { ctx.clearRect(0, 0, 1, 1); ctx.fillStyle = '#000'; ctx.fillStyle = css; ctx.fillRect(0, 0, 1, 1);
    return ctx.getImageData(0, 0, 1, 1).data[3] / 255; };
  const lum = ([r, g, b]) => [r, g, b].map((c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; })
    .reduce((s, c, i) => s + c * [0.2126, 0.7152, 0.0722][i], 0);
  const probe = document.createElement('div');
  document.body.appendChild(probe);
  probe.style.backgroundColor = 'var(--bg)';
  const bgCss = getComputedStyle(probe).backgroundColor;
  const bg = rgb(bgCss);
  probe.remove();
  const ribbon = document.getElementById('chapter-ribbon');
  const css = getComputedStyle(ribbon.querySelector('.ribbon-shape')).fill;
  const fill = rgb(css, bgCss);
  const [a, b] = [lum(fill), lum(bg)].sort((x, y) => y - x);
  return { ratio: (a + 0.05) / (b + 0.05), fill, bg, alpha: alpha(css) };
}"""


@pytest.mark.parametrize("theme", ["light", "dark"])
@pytest.mark.parametrize("season", ["advent", "christmas", "lent", "easter", "ordinary", None])
def test_empty_ribbon_fill_contrast(browser, theme, season):
    """빈 리본은 반투명한 회색이라 아래를 지나는 글자가 비친다(사용자 요청 2026-12-23). 맨 바탕 위에서 바탕과의 대비는 절기마다와 종이
    색에서 2:1 둘레(1.9-2.1)다(사용자 결정 2026-12-23, ADR-088 §6. 3:1 기준(WCAG 1.4.11)에는 못 미친다). 채운 리본은 불투명하고, 빈 리본보다
    4.5배 넘게 진해 밝기로도 뚜렷이 다르다."""
    ctx, page = _phone(browser)
    try:
        _open_chapter(page, "gen/1")
        page.evaluate("""([theme, season]) => { const h = document.documentElement; h.setAttribute('data-theme', theme);
            if (season) h.setAttribute('data-season', season); else h.removeAttribute('data-season'); }""", [theme, season])
        m = page.evaluate(_RIBBON_CONTRAST)
        assert 1.9 <= m["ratio"] <= 2.1, m
        assert m["alpha"] < 0.5, m
        page.evaluate("() => document.getElementById('chapter-ribbon').setAttribute('aria-pressed', 'true')")
        full = page.evaluate(_RIBBON_CONTRAST)
        assert full["alpha"] == 1, full
        lum = lambda c: sum(w * ((v / 255) / 12.92 if v / 255 <= 0.03928 else (((v / 255) + 0.055) / 1.055) ** 2.4)
                            for v, w in zip(c, (0.2126, 0.7152, 0.0722)))   # noqa: E731
        hi, lo = sorted([lum(full["fill"]), lum(m["fill"])], reverse=True)
        assert (hi + 0.05) / (lo + 0.05) > 4.5, (m, full)
    finally:
        ctx.close()


_BAR_AND_VERSE = """(id) => {
  const rects = document.getElementById(id).getClientRects();
  // The bar slides to its place (a transition on `top`), so its box lags; style.top is where it goes.
  const bar = document.getElementById('verse-select-bar');
  const top = parseFloat(bar.style.top);
  return { verseTop: rects[0].top, verseBottom: rects[rects.length - 1].bottom, barTop: top, barBottom: top + bar.offsetHeight };
}"""


def test_verse_select_bar_floats_by_the_chosen_verse(browser):
    """고른 절 바로 아래(마지막 줄 아래)에 바가 뜨고 탭 바는 그대로 보인다. 손잡이를 누르면 절 위로 가고, Esc로 모두 푼다."""
    ctx, page = _phone(browser)
    try:
        _open_chapter(page, "gen/1")
        page.evaluate("() => document.getElementById('v5').scrollIntoView({ block: 'center' })")
        page.evaluate("() => window.enterVerseSelectMode('gen', 1)")
        page.wait_for_selector("#verse-select-bar:not([hidden])")
        page.click("#v5")
        page.wait_for_function("() => document.getElementById('verse-select-count').textContent.includes('5절 선택됨')")
        page.wait_for_timeout(100)   # requestAnimationFrame 한 번 뒤에 자리를 잡는다

        m = page.evaluate(_BAR_AND_VERSE, "v5")
        assert 0 <= m["barTop"] - m["verseBottom"] <= 16, m   # 마지막 줄 바로 아래(BAR_GAP 8px)
        assert page.locator("#tab-dock").is_visible()          # 탭 바를 숨기지 않는다(§7)

        page.click("#verse-select-handle")
        page.wait_for_timeout(50)
        m = page.evaluate(_BAR_AND_VERSE, "v5")
        assert 0 <= m["verseTop"] - m["barBottom"] <= 16, m   # 손잡이를 누르면 절 바로 위

        page.keyboard.press("Escape")
        page.wait_for_selector("#verse-select-bar", state="hidden")
        assert page.locator(".verse-selected").count() == 0
    finally:
        ctx.close()


IPAD_UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 "
           "(KHTML, like Gecko) Version/18.0 Safari/605.1.15")

_SWIPE_ROW = """() => {
  const row = document.querySelector('li.bm-bookmark .bm-bookmark-row');
  const r = row.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const mk = (x) => ({ clientX: x, clientY: cy, pointerId: 1, buttons: 1, bubbles: true, cancelable: true,
    pointerType: 'touch', isPrimary: true });
  row.dispatchEvent(new PointerEvent('pointerdown', mk(cx)));
  for (let i = 1; i <= 12; i++) row.dispatchEvent(new PointerEvent('pointermove', mk(cx - 160 * i / 12)));
  row.dispatchEvent(new PointerEvent('pointerup', mk(cx - 160)));
}"""


def test_large_touch_layout_row_more_reveals_edit_and_delete(browser):
    """큰 화면의 터치 기기(1024×768)에서는 줄을 밀지 않고, 줄 끝의 「더 보기」가 그 줄의 수정과 삭제를 연다(§8)."""
    ctx = browser.new_context(viewport={"width": 1024, "height": 768}, is_mobile=True, has_touch=True, user_agent=IPAD_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/gen/1")
        page.wait_for_selector("article.chapter-text .verse")
        page.evaluate(f"() => window.syncStoreV2.saveBookmarks({json.dumps(_SEED[:2])})")
        page.click(LIST_BTN)
        page.wait_for_selector(f"{DRAWER}:not([hidden])")
        rows = page.locator("li.bm-bookmark .bm-bookmark-row")
        rows.first.wait_for()
        assert page.evaluate("() => window.appHelpers.isLargeLayout()") is True

        page.evaluate(_SWIPE_ROW)
        page.wait_for_timeout(200)
        assert page.locator(".bm-swiped").count() == 0

        first = rows.first
        actions = first.locator(".bm-item-actions")
        assert actions.is_hidden()
        more = first.locator(".bm-row-more")
        assert more.is_visible()
        more.tap()
        page.wait_for_function("() => document.querySelector('li.bm-bookmark .bm-bookmark-row').classList.contains('bm-more-open')")
        assert more.get_attribute("aria-expanded") == "true"
        assert actions.is_visible()
        assert actions.locator("button").count() >= 2
        assert rows.nth(1).locator(".bm-item-actions").is_hidden()   # 다른 줄은 그대로

        more.tap()
        page.wait_for_function("() => !document.querySelector('.bm-more-open')")
        assert actions.is_hidden()
    finally:
        ctx.close()


def _open_list_with_one_bookmark(page):
    """A chapter with one saved bookmark and the list open over it (the phone's sheet)."""
    _open_chapter(page, "gen/1")
    page.click(RIBBON)
    page.wait_for_selector(f"{RIBBON}[aria-pressed='true']")
    page.locator(LIST_BTN).first.click()
    page.wait_for_selector(f"{DRAWER}:not([hidden])")


def test_tab_dock_takes_no_tap_or_focus_behind_the_list(browser):
    """휴대폰에서 북마크 목록(시트)이 열린 동안 뒤의 탭 바는 눌리지도 포커스를 받지도 않는다(사용자 지시 2026-12-23, ADR-096 §5)."""
    ctx, page = _phone(browser)
    try:
        _open_list_with_one_bookmark(page)
        assert page.evaluate("() => document.getElementById('tab-dock').inert") is True
        assert page.evaluate("() => document.getElementById('tab-dock').hasAttribute('inert')") is True
        # 탭은 포커스를 받지 않는다(inert). 누름은 덮개가 받는다
        assert page.evaluate("""() => { const t = document.querySelector('#tab-bar [data-tab="calendar"]'); t.focus();
            return document.activeElement !== t; }""")
        assert page.evaluate("""() => { const t = document.querySelector('#tab-bar [data-tab="calendar"]').getBoundingClientRect();
            const hit = document.elementFromPoint(t.left + t.width / 2, t.top + t.height / 2);
            return !hit.closest('#tab-dock'); }""")
        # Tab으로 돌아다녀도 포커스는 시트 밖으로 나가지 않는다
        for _ in range(12):
            page.keyboard.press("Tab")
            assert page.evaluate("() => document.getElementById('bookmark-drawer').contains(document.activeElement)"), \
                page.evaluate("() => document.activeElement && document.activeElement.outerHTML.slice(0, 120)")
        page.click("#bookmark-drawer-close")
        page.wait_for_selector(DRAWER, state="hidden")
        assert page.evaluate("() => document.getElementById('tab-dock').inert") is False
    finally:
        ctx.close()


def test_escape_ends_the_select_mode_before_it_closes_the_list(browser):
    """목록 안의 선택 모드에서 Esc는 선택 모드만 끝내고(포커스는 「더 보기」로), 한 번 더 누르면 목록을 닫는다
    (사용자 지시 2026-12-23, ADR-096 §5)."""
    ctx, page = _phone(browser)
    try:
        _open_list_with_one_bookmark(page)
        page.click("#bookmark-drawer-actions .title-action-btn[aria-haspopup='menu']")
        page.get_by_role("menuitem", name="선택", exact=True).click()
        page.wait_for_selector("body.bm-select-active")
        # 「더 보기」가 숨으므로 포커스는 그 자리의 「전체 선택」에 있다
        assert page.evaluate("() => document.activeElement.classList.contains('bm-select-allbtn')")

        page.keyboard.press("Escape")
        page.wait_for_function("() => !document.body.classList.contains('bm-select-active')")
        assert page.locator(DRAWER).is_visible()
        assert page.evaluate(
            "() => document.activeElement.matches(\"#bookmark-drawer-actions .title-action-btn[aria-haspopup='menu']\")")

        page.keyboard.press("Escape")
        page.wait_for_selector(DRAWER, state="hidden")
    finally:
        ctx.close()


def test_enter_on_row_more_reveals_the_row_actions_instead_of_opening_it(browser):
    """큰 화면의 터치 기기에서 줄의 「더 보기」에 포커스를 두고 Enter를 누르면 수정과 삭제가 나온다. 목록의 방향 키 처리기가
    Enter를 가로채 북마크로 가지 않는다(ADR-096 §8). 폴더의 읽기 단추도 같은 처리기가 건너뛴다."""
    ctx = browser.new_context(viewport={"width": 1024, "height": 768}, is_mobile=True, has_touch=True)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open_chapter(page, "gen/1")
        page.click(RIBBON)
        page.wait_for_selector(f"{RIBBON}[aria-pressed='true']")
        # 다시 읽으면 CLEAR_APP_STORAGE가 저장소를 비우므로 앱 안에서 옮긴다
        page.evaluate("() => window.navigate('/exod/1')")
        page.wait_for_function("() => location.pathname === '/exod/1'")
        page.wait_for_selector("article.chapter-text .verse")
        page.locator(LIST_BTN).first.click()
        page.wait_for_selector(f"{DRAWER}:not([hidden])")
        more = page.locator("#bookmark-drawer-body .bm-row-more").first
        more.focus()
        page.keyboard.press("Enter")
        page.wait_for_selector("#bookmark-drawer-body .bm-more-open")
        assert page.evaluate("() => location.pathname") == "/exod/1"
        assert more.get_attribute("aria-expanded") == "true"
    finally:
        ctx.close()


def test_sort_choice_keeps_focus_in_the_list(browser):
    """목록의 「더 보기」에서 정렬을 고르면 포커스가 「더 보기」로 돌아와 목록(모달) 안에 남는다(ADR-096 §5)."""
    ctx, page = _phone(browser)
    try:
        _open_list_with_one_bookmark(page)
        more = "#bookmark-drawer-actions .title-action-btn[aria-haspopup='menu']"
        page.focus(more)
        page.keyboard.press("Enter")
        item = page.get_by_role("menuitemradio", name="제목")
        item.focus()
        page.keyboard.press("Enter")
        page.wait_for_selector(".title-action-menu", state="hidden")
        assert page.evaluate(f"() => document.activeElement.matches(\"{more}\")")
    finally:
        ctx.close()


def test_notice_fades_out_after_its_time(browser):
    """글만 있는 알림은 3.5초 보인 뒤 투명해지며 사라지고(전환), 사라지는 동안 누름을 받지 않으며, 끝나면 지워진다(ADR-096 §3)."""
    ctx, page = _phone(browser)
    try:
        _open_chapter(page, "gen/1")
        page.evaluate("() => window._showSyncSnackbar('알림 시험')")
        notice = page.locator("#notice-stack .snackbar", has_text="알림 시험")
        notice.wait_for(state="visible")
        page.wait_for_timeout(3000)
        assert "leaving" not in (notice.get_attribute("class") or ""), "3.5초가 되기 전에는 그대로다"
        page.wait_for_selector("#notice-stack .snackbar.leaving", timeout=1500)
        style = page.evaluate("""() => { const s = getComputedStyle(document.querySelector('#notice-stack .snackbar.leaving'));
            return { prop: s.transitionProperty, dur: s.transitionDuration, pe: s.pointerEvents }; }""")
        assert "opacity" in style["prop"] and style["dur"] != "0s", style
        assert style["pe"] == "none", style
        notice.wait_for(state="detached", timeout=2000)
    finally:
        ctx.close()


def test_notice_goes_without_a_fade_with_reduced_motion(browser):
    """움직임 줄이기 설정이면 알림은 전환 없이 바로 사라진다."""
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA, is_mobile=True, has_touch=True,
                              reduced_motion="reduce")
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open_chapter(page, "gen/1")
        page.evaluate("""() => { window.__sawLeaving = false; new MutationObserver(() => {
            if (document.querySelector('#notice-stack .snackbar.leaving')) window.__sawLeaving = true; })
            .observe(document.getElementById('notice-stack'), { subtree: true, attributes: true, childList: true });
            window._showSyncSnackbar('알림 시험'); }""")
        notice = page.locator("#notice-stack .snackbar", has_text="알림 시험")
        notice.wait_for(state="visible")
        notice.wait_for(state="detached", timeout=4500)
        assert page.evaluate("() => window.__sawLeaving") is False
    finally:
        ctx.close()
