"""E2E: 홈을 보는 동안 북마크나 읽기 기록이 바뀌면 그 묶음만 다시 그린다(#1223, ADR-090 §5).

Covers:
  - 「모두 보기」로 연 북마크 목록(휴대폰의 시트)에서 지우면 「최근 북마크」에서 빠지고 다음으로 최근 것이 올라온다. 스크롤 자리는 그대로다.
    모두 지우면 빈 안내가 나오고 「모두 보기」가 사라진다. 목록을 닫으면 포커스는 그 묶음의 제목으로 간다
  - 이름 바꾸기는 그 줄의 이름을 바꾸고, 남는 줄의 본문 한 줄은 비었다가 다시 채워지지 않는다. 바뀐 것이 없는 다시 그리기(목록을 열 때)는 묶음의 DOM을 그대로 둔다
  - 같은 기기의 다른 탭: 북마크와 읽기 기록, 읽던 곳을 바꾸면 두 묶음이 따라온다(storage 이벤트)
  - 동기화로 받은 값: 동기화가 부르는 목록의 다시 그리기(`rerenderActiveBookmarkTree`)가 홈의 두 묶음도 고친다
  - 큰 화면: 두 열의 패널(1280×800)에서 지우면 옆의 홈이 따라온다. 팝오버(1133×820)는 「모두 보기」 아래에 그대로 남는다
  - 포커스: 지워진 줄에 있던 포커스는 그 자리의 줄로, 「모두 보기」의 포커스는 그대로다. 옆으로 넘긴 읽던 위치의 줄은 넘긴 자리 그대로다
  - 날이 바뀔 때 뒤를 막는 창이 열려 있으면 그 창과 쓰던 글이 남고, 창이 모두 닫힌 뒤에 홈을 한 번 다시 그린다. 큰 화면의 북마크
    목록에서 고른 항목도 그대로다
"""

import datetime
import json

import pytest

from .conftest import BASE_URL, CLEAR_APP_STORAGE, IPHONE_UA, MOBILE_VIEWPORT, wait_app_ready

KST = datetime.timezone(datetime.timedelta(hours=9))
NOON = datetime.datetime(2026, 12, 21, 12, 0, tzinfo=KST)


def _bm(i, book, chapter, verse, created, label=None):
    bm = {"type": "bookmark", "id": f"bm-{i}", "bookId": book, "chapter": chapter, "verseSpec": verse, "createdAt": created}
    if label:
        bm["label"] = label
    return bm


BOOKMARKS = [
    _bm(1, "gen", 1, "all", 1_000),
    {"type": "folder", "id": "f-1", "name": "폴더", "expanded": True, "children": [_bm(2, "john", 3, "16", 4_000)]},
    _bm(3, "ps", 23, "1", 2_000),
    _bm(4, "rom", 8, "28", 3_000),
]

HOME_HREFS = "() => [...document.querySelectorAll('#app .home-bookmarks a.home-bookmark')].map((a) => a.getAttribute('href'))"
PLACES = "() => [...document.querySelectorAll('#app .home-places a.home-place')].map((a) => a.getAttribute('href'))"
MORE_BTN = "#bookmark-drawer-actions .title-action-btn[aria-haspopup='menu']"


def _seed(bookmarks=None, last_read=None):
    """비우기와 넣기를 한 번만 한다. 두 번째 탭을 열 때 초기화 스크립트가 첫 탭의 값을 지우지 않게 한다."""
    body = ""
    if bookmarks is not None:
        body += f"localStorage.setItem('bible-bookmarks', {json.dumps(json.dumps(bookmarks))});"
    if last_read is not None:
        body += f"localStorage.setItem('bible-last-read', {json.dumps(json.dumps(last_read))});"
    return f"if (!localStorage.getItem('e2e-seeded')) {{ {CLEAR_APP_STORAGE} {body} localStorage.setItem('e2e-seeded', '1'); }}"


def _context(browser, *, size=None, touch=True, script=""):
    if size is None:
        ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA, has_touch=True, is_mobile=True,
                                  timezone_id="Asia/Seoul")
    else:
        ctx = browser.new_context(viewport=size, timezone_id="Asia/Seoul", has_touch=touch, is_mobile=touch)
    ctx.add_init_script(script)
    return ctx


def _open_home(page):
    page.clock.set_fixed_time(NOON)
    page.goto(f"{BASE_URL}/")
    wait_app_ready(page)
    page.wait_for_selector("#app > .home .home-prayer")


def _open_list(page):
    page.locator(".home-all").click()
    page.wait_for_selector("#bookmark-drawer:not([hidden])")
    page.wait_for_selector("#bookmark-drawer-body li.bm-bookmark")


def _delete_in_list(page, bm_id):
    # The row's 삭제 sits behind the swipe on a phone; its click is what the swipe's button runs.
    page.evaluate(f"() => document.querySelector(\"#bookmark-drawer-body li.bm-bookmark[data-id='{bm_id}'] .bm-delete-btn\").click()")
    page.wait_for_selector("#bm-confirm-modal:not([hidden])")
    page.locator("#bm-confirm-ok").click()
    page.wait_for_selector("#bm-confirm-modal", state="hidden")


def test_deleting_from_the_list_opened_on_home_updates_recent_bookmarks(browser):
    """목록에서 지운 북마크가 홈에서 빠지고 다음 것이 올라온다. 모두 지우면 빈 안내, 「모두 보기」가 사라지고 포커스는 묶음의 제목이다."""
    ctx = _context(browser, script=_seed(BOOKMARKS))
    try:
        page = ctx.new_page()
        _open_home(page)
        assert page.evaluate(HOME_HREFS) == ["/john/3/16", "/rom/8/28", "/ps/23/1"]
        page.evaluate("() => window.scrollTo(0, 120)")
        scroll = page.evaluate("() => window.scrollY")
        _open_list(page)

        _delete_in_list(page, "bm-2")
        page.wait_for_function(f"() => ({HOME_HREFS})().join() === '/rom/8/28,/ps/23/1,/gen/1'")
        assert page.evaluate("() => window.scrollY") == scroll
        # The newly shown row gets its line of text too.
        page.wait_for_function("() => document.querySelectorAll('.home-bookmark-text')[2]?.textContent.startsWith('한처음에')")

        page.locator(MORE_BTN).click()
        page.get_by_role("menuitem", name="선택", exact=True).click()
        page.locator(".bm-select-allbtn").click()
        page.locator("#bm-select-delete-btn").click()
        page.wait_for_selector("#bm-confirm-modal:not([hidden])")
        page.locator("#bm-confirm-ok").click()
        page.wait_for_selector("#bm-select-bar", state="hidden")
        page.wait_for_selector("#app .home-bookmarks .home-empty")
        assert page.locator("#app .home-all").count() == 0
        assert page.evaluate(HOME_HREFS) == []

        page.locator("#bookmark-drawer-close").click()
        page.wait_for_selector("#bookmark-drawer", state="hidden")
        assert page.evaluate("() => document.activeElement?.id") == "home-bookmarks-title"
        assert page.evaluate("() => window.scrollY") == scroll
    finally:
        ctx.close()


def test_renaming_changes_the_row_and_an_unchanged_redraw_keeps_the_section(browser):
    """이름을 바꾸면 그 줄이 바뀐다. 목록을 열 때의 다시 그리기처럼 바뀐 것이 없으면 묶음의 DOM을 그대로 둔다(본문 한 줄을 다시 받지 않는다)."""
    ctx = _context(browser, script=_seed(BOOKMARKS))
    try:
        page = ctx.new_page()
        _open_home(page)
        page.evaluate("() => { window.__bmSection = document.querySelector('#app .home-bookmarks'); "
                      "window.__placeSection = document.querySelector('#app .home-places'); }")
        _open_list(page)
        page.evaluate("() => window.rerenderActiveBookmarkTree()")
        assert page.evaluate("() => window.__bmSection === document.querySelector('#app .home-bookmarks')")
        assert page.evaluate("() => window.__placeSection === document.querySelector('#app .home-places')")

        page.wait_for_function("() => [...document.querySelectorAll('#app .home-bookmark-text')].every((t) => t.textContent !== '')")
        tree = json.loads(json.dumps(BOOKMARKS))
        tree[3]["label"] = "새 이름"
        # Read in the same task as the redraw: a line fetched again would still be empty here (the fetch is async).
        texts = page.evaluate(f"""() => {{ window.syncStoreV2.saveBookmarks({json.dumps(tree)}); window.rerenderActiveBookmarkTree();
            return [...document.querySelectorAll('#app .home-bookmark-text')].map((t) => t.textContent); }}""")
        assert page.evaluate("() => document.querySelectorAll('#app .home-bookmark-ref')[1]?.textContent") == "새 이름"
        assert all(texts), texts
        assert texts[1].startswith("하느님을 사랑하는 사람들"), texts
    finally:
        ctx.close()


def test_another_tab_changes_bookmarks_and_reading_places(browser):
    """같은 기기의 다른 탭에서 북마크와 읽던 곳을 바꾸면 홈의 두 묶음이 따라온다."""
    ctx = _context(browser, script=_seed(BOOKMARKS, {"bookId": "john", "chapter": 3, "verse": 16}))
    try:
        page = ctx.new_page()
        _open_home(page)
        assert page.evaluate(PLACES) == ["/john/3?resume=1"]
        other = ctx.new_page()
        other.goto(f"{BASE_URL}/version.json")
        other.evaluate("() => localStorage.setItem('bible-last-read', JSON.stringify({ bookId: 'rom', chapter: 8, verse: 28 }))")
        page.wait_for_function(f"() => ({PLACES})().join() === '/rom/8?resume=1'")
        # The document another tab's save writes: made here with the app's own save, put back, then written from there.
        tree = [b for b in BOOKMARKS if b.get("id") != "bm-4"]
        before, saved = page.evaluate(f"""() => {{ const before = localStorage.getItem('bible-bookmarks-v2');
            window.syncStoreV2.saveBookmarks({json.dumps(tree)}); const after = localStorage.getItem('bible-bookmarks-v2');
            localStorage.setItem('bible-bookmarks-v2', before); return [before, after]; }}""")
        # Focus on the row that goes: it moves to the row now in its place, without scrolling.
        page.locator("#app a.home-bookmark[data-focus-key='bm-4']").focus()
        other.evaluate("(v) => localStorage.setItem('bible-bookmarks-v2', v)", saved)
        page.wait_for_function(f"() => ({HOME_HREFS})().join() === '/john/3/16,/ps/23/1,/gen/1'")
        assert page.evaluate("() => document.activeElement?.dataset.focusKey") == "bm-3"
        # Focus on 「모두 보기」: the same link is carried into the redrawn section and keeps the focus.
        page.evaluate("() => { window.__all = document.querySelector('#app .home-all'); window.__all.focus(); }")
        other.evaluate("(v) => localStorage.setItem('bible-bookmarks-v2', v)", before)
        page.wait_for_function(f"() => ({HOME_HREFS})().join() === '/john/3/16,/rom/8/28,/ps/23/1'")
        assert page.evaluate("() => document.activeElement === window.__all && window.__all.isConnected")
    finally:
        ctx.close()


def test_a_synced_change_redraws_both_sections(browser):
    """동기화는 병합한 문서를 저장한 뒤 목록을 다시 그린다(state-machine.js). 그때 홈의 두 묶음만 고치고 홈 전체는 다시 그리지 않는다."""
    ctx = _context(browser, script=_seed(BOOKMARKS))
    try:
        page = ctx.new_page()
        _open_home(page)
        assert page.locator("#app .home-places .home-empty").count() == 1
        page.evaluate("() => { window.__top = document.querySelector('#app .home-top'); }")
        # What a merge brings: another device's reading record and its bookmark list, then what the sync runs after saving
        # it (state-machine.js): the list's redraw, then the check for a redraw of the screen.
        page.evaluate("""() => {
          const s = window.syncStoreV2;
          s.saveReading({ ...s.loadReading(), counts: { dev: { mark: [1] } } });
          s.saveBookmarks(s.loadBookmarks().filter((b) => b.id !== 'bm-1'));
          window.rerenderActiveBookmarkTree();
          window.redrawIfSyncedSettingsChanged();
        }""")
        page.wait_for_function(f"() => ({PLACES})().length === 1")
        # Only the two sections changed: the greeting and the hero were not drawn again.
        assert page.evaluate("() => window.__top === document.querySelector('#app .home-top')")
        assert page.locator("#app .home-places .home-empty").count() == 0
        assert page.evaluate(HOME_HREFS) == ["/john/3/16", "/rom/8/28", "/ps/23/1"]
    finally:
        ctx.close()


def test_the_panel_beside_home_on_a_large_screen(browser):
    """두 열의 패널(1280×800, 마우스)에서 지우면 옆의 홈이 따라온다."""
    ctx = _context(browser, size={"width": 1280, "height": 800}, touch=False, script=_seed(BOOKMARKS))
    try:
        page = ctx.new_page()
        _open_home(page)
        _open_list(page)
        assert page.evaluate("() => document.querySelector('#bookmark-drawer').dataset.sideMode") == "dock"
        _delete_in_list(page, "bm-4")
        page.wait_for_function(f"() => ({HOME_HREFS})().join() === '/john/3/16,/ps/23/1,/gen/1'")
    finally:
        ctx.close()


def test_the_popover_stays_under_see_all_after_a_delete(browser):
    """두 열이 아닌 큰 화면(1133×820)의 팝오버: 지운 뒤에도 「모두 보기」가 같은 단추로 남아 팝오버가 그 아래에 있고, 닫으면 포커스가 그 단추로 간다."""
    ctx = _context(browser, size={"width": 1133, "height": 820}, touch=False, script=_seed(BOOKMARKS))
    try:
        page = ctx.new_page()
        _open_home(page)
        page.evaluate("() => { window.__all = document.querySelector('#app .home-all'); }")
        _open_list(page)
        assert page.evaluate("() => document.querySelector('#bookmark-drawer').dataset.sideMode") == "popover"
        _delete_in_list(page, "bm-4")
        page.wait_for_function(f"() => ({HOME_HREFS})().join() === '/john/3/16,/ps/23/1,/gen/1'")
        assert page.evaluate("() => window.__all === document.querySelector('#app .home-all')")
        top = page.evaluate("() => document.querySelector('#bookmark-drawer').getBoundingClientRect().top")
        link = page.evaluate("() => document.querySelector('#app .home-all').getBoundingClientRect().bottom")
        assert abs(top - (link + 8)) <= 1
        page.keyboard.press("Escape")
        page.wait_for_selector("#bookmark-drawer", state="hidden")
        assert page.evaluate("() => document.activeElement === window.__all")
    finally:
        ctx.close()


def test_the_sideways_row_of_places_keeps_its_scroll(browser):
    """휴대폰의 읽던 위치는 옆으로 넘기는 한 줄이다. 카드가 바뀌어 다시 그려도 넘긴 자리는 그대로다."""
    ctx = _context(browser, script=_seed([]))
    try:
        page = ctx.new_page()
        _open_home(page)
        page.evaluate("""() => {
          const s = window.syncStoreV2;
          s.saveReading({ ...s.loadReading(), counts: { dev: { gen: [1], exod: [1], lev: [1], num: [1], deut: [1] } } });
          window.rerenderActiveBookmarkTree();
        }""")
        page.wait_for_function(f"() => ({PLACES})().length === 5")
        left = page.evaluate("() => { const ul = document.querySelector('#app .home-place-list'); ul.scrollLeft = 120; return ul.scrollLeft; }")
        assert left > 0
        page.evaluate("""() => {
          const s = window.syncStoreV2;
          s.saveReading({ ...s.loadReading(), counts: { dev: { gen: [1, 1], exod: [1], lev: [1], num: [1], deut: [1] } } });
          window.rerenderActiveBookmarkTree();
        }""")
        page.wait_for_function("() => document.querySelector('#app .home-place-list a').getAttribute('href').startsWith('/gen/3')")
        assert page.evaluate("() => document.querySelector('#app .home-place-list').scrollLeft") == left
    finally:
        ctx.close()


# ── 날이 바뀌는 때 열려 있는 창 ──

HOME_DATE = "() => document.querySelector('#app .home-date').textContent"
# 홈을 새로 그릴 때마다 그날의 날짜를 적는다
COUNT_DRAWS = """() => {
  window.__draws = [];
  new MutationObserver((records) => {
    for (const r of records) for (const n of r.addedNodes) {
      if (n instanceof HTMLElement && n.classList.contains('home')) window.__draws.push(n.querySelector('.home-date').textContent);
    }
  }).observe(document.getElementById('app'), { childList: true });
}"""


def _edit_before_midnight(page):
    """12월 20일 23시 59분의 홈에서 북마크 목록을 열고 편집 창에 이름을 쓴다."""
    page.clock.install(time=datetime.datetime(2026, 12, 20, 23, 59, 10, tzinfo=KST))
    page.goto(f"{BASE_URL}/")
    wait_app_ready(page)
    page.wait_for_selector("#app > .home .home-prayer")
    page.clock.run_for(3000)
    page.evaluate(COUNT_DRAWS)
    _open_list(page)
    page.locator("li.bm-bookmark[data-id='bm-4'] .bm-edit-btn").dispatch_event("click")
    page.wait_for_selector("#bm-save-modal:not([hidden])")
    page.fill("#bm-label-input", "쓰는 중인 이름")


def _return_on(page, day):
    page.clock.set_system_time(datetime.datetime(2026, 12, day, 7, 0, 0, tzinfo=KST))
    page.evaluate("() => document.dispatchEvent(new Event('visibilitychange'))")
    page.clock.run_for(1000)


def _assert_still_editing(page):
    assert page.locator("#bm-save-modal").is_visible()
    assert page.input_value("#bm-label-input") == "쓰는 중인 이름"
    assert page.evaluate("() => window.__draws") == []


def _close_all(page):
    page.locator("#bm-save-cancel").click()
    page.clock.run_for(1000)
    # 목록이 아직 열려 있다
    assert page.locator("#bookmark-drawer").is_visible()
    assert page.evaluate("() => window.__draws") == []
    page.evaluate("() => window.closeBookmarkDrawer()")
    page.clock.run_for(1000)


@pytest.mark.parametrize("how", ["minute", "return", "two days"])
def test_a_new_day_waits_for_the_open_windows(browser, how):
    """편집 창에 글을 쓰는 동안 날이 바뀌어도 창과 글이 남고, 창이 모두 닫힌 뒤 새 날의 홈을 한 번 그린다."""
    ctx = _context(browser, script=_seed(BOOKMARKS))
    try:
        page = ctx.new_page()
        _edit_before_midnight(page)
        old = page.evaluate(HOME_DATE)
        prayers = page.inner_html("#app .home-prayers")
        if how == "minute":
            page.evaluate("""() => { const { whenNoOverlayOpen } = window.appOverlay; window.__waits = 0;
              window.appOverlay.whenNoOverlayOpen = (...args) => { window.__waits++; whenNoOverlayOpen(...args); }; }""")
            page.clock.run_for(5 * 60_000)
            assert page.evaluate("() => window.__waits") == 1   # 1분마다 기다림을 쌓지 않는다
        else:
            _return_on(page, 21)
            if how == "two days":
                _return_on(page, 22)
                # 동기화도 이번 주 줄이 옛것이라고 보고 함께 기다린다
                page.evaluate("() => { window.redrawIfSyncedSettingsChanged(); window.redrawIfSyncedSettingsChanged(); }")
        _assert_still_editing(page)
        # 기다리는 동안 홈은 통째로 어제의 것이다. 어제의 히어로에 오늘의 기도 단추를 섞지 않는다
        assert page.evaluate(HOME_DATE) == old
        assert page.inner_html("#app .home-prayers") == prayers
        _close_all(page)
        draws = page.evaluate("() => window.__draws")
        assert len(draws) == 1
        assert ("22일" if how == "two days" else "21일") in draws[0]
        # 새로 그린 홈의 1분 틱은 같은 날에 다시 그리지 않는다
        page.clock.run_for(3 * 60_000)
        assert len(page.evaluate("() => window.__draws")) == 1
    finally:
        ctx.close()


@pytest.mark.parametrize("path, draws", [("/gen/1", 0), ("/", 1)])
def test_a_route_taken_while_a_new_day_waits_is_not_drawn_twice(browser, path, draws):
    """기다리는 동안 다른 화면으로 가거나 홈을 새로 그리면, 창이 닫힌 뒤 기다리던 다시 그리기는 하지 않는다."""
    ctx = _context(browser, script=_seed(BOOKMARKS))
    try:
        page = ctx.new_page()
        _edit_before_midnight(page)
        page.clock.run_for(2 * 60_000)
        _assert_still_editing(page)
        before = page.evaluate("(path) => { const n = window.routeSeq(); window.navigate(path); return n; }", path)
        page.clock.run_for(2 * 60_000)
        assert page.evaluate("() => window.routeSeq()") == before + 1
        assert len(page.evaluate("() => window.__draws")) == draws
    finally:
        ctx.close()


@pytest.mark.parametrize("size", [{"width": 1280, "height": 800}, {"width": 1133, "height": 820}])
def test_a_new_day_keeps_the_items_selected_in_the_open_list(browser, size):
    """큰 화면의 북마크 목록은 뒤를 막지 않아 새 날의 홈을 바로 그린다. 열린 채 남는 목록의 선택 모드와 고른 항목도 그대로다."""
    ctx = _context(browser, size=size, touch=False, script=_seed(BOOKMARKS))
    try:
        page = ctx.new_page()
        page.clock.install(time=datetime.datetime(2026, 12, 20, 23, 59, 10, tzinfo=KST))
        page.goto(f"{BASE_URL}/")
        wait_app_ready(page)
        page.wait_for_selector("#app > .home .home-prayer")
        page.clock.run_for(3000)
        page.evaluate(COUNT_DRAWS)
        _open_list(page)
        page.evaluate("() => window.enterBookmarkSelectMode()")
        page.locator("li.bm-bookmark[data-id='bm-4'] .bm-bookmark-row").click()
        picked = page.locator("li.bm-bookmark[data-id='bm-4'] .bm-select-circle.is-selected")
        assert picked.count() == 1
        page.clock.run_for(2 * 60_000)
        assert len(page.evaluate("() => window.__draws")) == 1
        assert page.locator("#bm-select-bar").is_visible()
        assert picked.count() == 1
    finally:
        ctx.close()
