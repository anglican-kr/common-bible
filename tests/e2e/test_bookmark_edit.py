"""E2E: 북마크 항목 편집 — 레이블 변경, 메모, 빈 레이블 거부."""
import json
from .conftest import CLEAR_APP_STORAGE, RECORD_ANNOUNCEMENTS

BASE = "http://localhost:8080"

_BM_A = {"type": "bookmark", "id": "bm-a", "bookId": "gen", "chapter": 1,
          "label": "창세기 1장", "verseSpec": "all"}


def _open_drawer(page, store=None):
    page.goto(f"{BASE}/gen/1")
    page.wait_for_selector("article.chapter-text .verse")
    page.evaluate("(s) => window.syncStoreV2.saveBookmarks(s)", store if store is not None else [_BM_A])
    page.locator(".title-bookmark-btn").click()
    page.wait_for_selector("#bookmark-drawer:not([hidden])")
    page.wait_for_selector("li.bm-bookmark")


def _open_edit_modal(page, bm_id="bm-a"):
    """수정 모달을 열고 모달이 보일 때까지 대기한다."""
    page.locator(f"li.bm-bookmark[data-id='{bm_id}'] .bm-edit-btn").click()
    page.wait_for_selector("#bm-save-modal:not([hidden])")


def _get_store(page):
    return page.evaluate("() => window.syncStoreV2.loadBookmarks()")


# ── Tests ─────────────────────────────────────────────────────────────────────

def test_edit_bookmark_label(browser):
    """수정 버튼 → 레이블 변경 → 저장 → syncStoreV2에 반영된다."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open_drawer(page)
        _open_edit_modal(page)

        page.fill("#bm-label-input", "수정된 제목")
        page.locator("#bm-save-modal .bm-btn-primary").click()
        page.wait_for_selector("#bm-save-modal", state="hidden")
        page.wait_for_timeout(200)

        store = _get_store(page)
        bm = next((b for b in store if b["id"] == "bm-a"), None)
        assert bm is not None
        assert bm["label"] == "수정된 제목", f"Label not updated: {bm['label']}"
    finally:
        ctx.close()


def test_edit_bookmark_empty_label_rejected(browser):
    """레이블을 비우고 저장하면 모달이 닫히지 않고 aria-invalid 피드백이 설정된다."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open_drawer(page)
        _open_edit_modal(page)

        page.fill("#bm-label-input", "")
        page.locator("#bm-save-modal .bm-btn-primary").click()
        page.wait_for_timeout(200)

        # Modal stays open
        assert not page.locator("#bm-save-modal").is_hidden(), \
            "Modal should stay open when label is empty"
        # Input marked invalid
        assert page.get_attribute("#bm-label-input", "aria-invalid") == "true", \
            "aria-invalid should be set on empty label input"
        # Original bookmark unchanged
        store = _get_store(page)
        bm = next((b for b in store if b["id"] == "bm-a"), None)
        assert bm["label"] == "창세기 1장"
    finally:
        ctx.close()


def test_edit_bookmark_add_note(browser):
    """메모 필드에 내용을 입력하고 저장하면 note가 저장된다."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open_drawer(page)
        _open_edit_modal(page)

        page.fill("#bm-note-input", "이것은 테스트 메모입니다.")
        page.locator("#bm-save-modal .bm-btn-primary").click()
        page.wait_for_selector("#bm-save-modal", state="hidden")
        page.wait_for_timeout(200)

        store = _get_store(page)
        bm = next((b for b in store if b["id"] == "bm-a"), None)
        assert bm is not None
        assert bm.get("note") == "이것은 테스트 메모입니다.", \
            f"Note not saved: {bm.get('note')}"
    finally:
        ctx.close()


def test_edit_bookmark_cancel_discards_changes(browser):
    """취소 버튼을 누르면 변경 내용이 저장되지 않는다."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open_drawer(page)
        _open_edit_modal(page)

        page.fill("#bm-label-input", "취소될 제목")
        page.locator("#bm-save-modal .bm-btn-cancel, #bm-save-modal button:not(.bm-btn-primary)").first.click()
        page.wait_for_timeout(200)

        store = _get_store(page)
        bm = next((b for b in store if b["id"] == "bm-a"), None)
        assert bm is not None
        assert bm["label"] == "창세기 1장", \
            f"Label should be unchanged, got: {bm['label']}"
    finally:
        ctx.close()


# ── 메모 64자(사용자 결정 2026-12-02, known-issues §40) ─────────────────────────

def _note_count(page):
    """메모 칸 위 이름 줄의 글자 수: 보이는 글("12/64")과 메모 칸의 설명으로 읽히는 글("64자 중 12자")."""
    return page.evaluate("""() => {
        const input = document.getElementById('bm-note-input');
        const count = document.getElementById(input.getAttribute('aria-describedby'));
        return {
            shown: count.querySelector('[aria-hidden="true"]').textContent,
            spoken: count.querySelector('.sr-only').textContent,
            live: count.closest('[aria-live]') !== null || count.getAttribute('role') !== null,
            visible: count.checkVisibility(),
        };
    }""")


def test_note_typing_stops_at_64_and_the_counter_follows(browser):
    """메모 칸은 64자에서 더 받지 않는다. 손으로 쳐도, 한꺼번에 넣어도 같다. 칸 위 이름 줄의 글자 수가 따라 바뀌고, 저장하면
    64자다."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open_drawer(page)
        _open_edit_modal(page)
        assert page.get_attribute("#bm-note-input", "maxlength") == "64"
        assert _note_count(page) == {"shown": "0/64", "spoken": "64자 중 0자", "live": False, "visible": True}

        page.locator("#bm-note-input").click()
        page.keyboard.type("가" * 10)
        assert _note_count(page)["shown"] == "10/64"
        page.keyboard.type("나" * 60)                     # 70자를 쳤다
        assert page.input_value("#bm-note-input") == "가" * 10 + "나" * 54
        assert _note_count(page)["shown"] == "64/64"
        assert _note_count(page)["spoken"] == "64자 중 64자"

        # 한꺼번에 넣는 글(붙여 넣기와 같은 입력)도 남은 자리만큼만 들어간다.
        page.keyboard.press("Backspace")
        page.keyboard.press("Backspace")
        page.keyboard.insert_text("다" * 30)
        assert page.input_value("#bm-note-input") == "가" * 10 + "나" * 52 + "다" * 2
        assert _note_count(page)["shown"] == "64/64"

        page.locator("#bm-save-modal .bm-btn-primary").click()
        page.wait_for_selector("#bm-save-modal", state="hidden")
        bm = next(b for b in _get_store(page) if b["id"] == "bm-a")
        assert bm["note"] == "가" * 10 + "나" * 52 + "다" * 2
    finally:
        ctx.close()


def test_note_longer_than_64_already_saved_opens_whole_and_saves_unchanged(browser):
    """64자 제한 전에 저장한 100자 메모는 수정 대화상자에 다 보이고, 글자 수는 "100/64"다. 칸의 한도는 그 메모의 길이(100)라
    100자보다 늘릴 수는 없고 지울 수는 있다. 늘리지 않았으면 그대로 저장된다(줄이지 않는다)."""
    long = ("은혜와 평화를 빕니다. " * 10)[:100]                 # 100자(공백 포함)
    assert len(long) == 100
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open_drawer(page, [{**_BM_A, "note": long}])
        _open_edit_modal(page)
        assert page.input_value("#bm-note-input") == long
        assert _note_count(page)["shown"] == "100/64"
        assert _note_count(page)["spoken"] == "64자 중 100자"

        page.locator("#bm-note-input").click()
        page.keyboard.press("End")
        page.keyboard.type("더")
        assert page.input_value("#bm-note-input") == long       # 더 들어가지 않는다

        # 제목만 고쳐 저장해도 메모는 100자 그대로다.
        page.fill("#bm-label-input", "제목만 고침")
        page.locator("#bm-save-modal .bm-btn-primary").click()
        page.wait_for_selector("#bm-save-modal", state="hidden")
        bm = next(b for b in _get_store(page) if b["id"] == "bm-a")
        assert bm["label"] == "제목만 고침"
        assert bm["note"] == long

        # 지우기는 된다.
        _open_edit_modal(page)
        page.locator("#bm-note-input").click()
        page.keyboard.press("Control+End")
        page.keyboard.press("Backspace")
        assert page.input_value("#bm-note-input") == long[:-1]
        assert _note_count(page)["shown"] == "99/64"
    finally:
        ctx.close()


def test_note_longer_than_64_can_have_a_character_replaced(browser):
    """64자보다 긴 기존 메모도 고칠 수 있다. 한 글자를 골라 다른 글자를 치면 바뀌고 길이는 그대로다. 칸의 한도가 64면
    브라우저가 아무것도 넣지 않아, 고른 글자는 지워지고 친 글자는 들어가지 않았다(PR #765 리뷰). 새 메모의 한도는 64다."""
    long = ("은혜와 평화를 빕니다. " * 10)[:100]
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open_drawer(page, [{**_BM_A, "note": long}])
        _open_edit_modal(page)
        assert page.get_attribute("#bm-note-input", "maxlength") == "100"
        page.locator("#bm-note-input").click()
        page.evaluate("() => document.getElementById('bm-note-input').setSelectionRange(0, 1)")   # 첫 글자 「은」
        page.keyboard.type("X")
        assert page.input_value("#bm-note-input") == "X" + long[1:]
        # 한꺼번에 넣는 글(입력기가 조합을 마친 글과 같은 입력)도 고른 자리에 들어간다.
        page.evaluate("() => document.getElementById('bm-note-input').setSelectionRange(5, 7)")
        page.keyboard.insert_text("평안")
        expected = "X" + long[1:5] + "평안" + long[7:]
        assert page.input_value("#bm-note-input") == expected
        assert _note_count(page)["shown"] == "100/64"
        page.keyboard.type("더")                                      # 100자에서 더 늘지 않는다
        assert page.input_value("#bm-note-input") == expected

        page.locator("#bm-save-modal .bm-btn-primary").click()
        page.wait_for_selector("#bm-save-modal", state="hidden")
        bm = next(b for b in _get_store(page) if b["id"] == "bm-a")
        assert bm["note"] == expected and len(bm["note"]) == 100
    finally:
        ctx.close()


def test_note_counter_fits_320px_in_both_themes(browser):
    """폭 320px에서 글자 수가 대화상자 안, 메모 칸 위 이름 줄의 오른쪽 끝에 있고 가로로 넘치지 않는다. 다크에서도 글자색이
    배경과 다르다."""
    for theme in ("light", "dark"):
        ctx = browser.new_context(viewport={"width": 320, "height": 568}, has_touch=True, is_mobile=True)
        ctx.add_init_script(CLEAR_APP_STORAGE)
        ctx.add_init_script(f"localStorage.setItem('bible-theme', '{theme}');")
        page = ctx.new_page()
        try:
            page.goto(f"{BASE}/gen/1")
            page.wait_for_selector("article.chapter-text .verse")
            page.wait_for_timeout(2500)                         # 시작 화면이 사라진 뒤
            page.locator(".title-bookmark-btn").click()          # 작은 화면의 「이 장 추가」가 저장 대화상자를 연다
            page.wait_for_selector("#bm-save-modal:not([hidden])")
            page.locator("#bm-note-input").click()
            page.keyboard.insert_text("가" * 64)
            page.wait_for_timeout(300)
            m = page.evaluate("""() => {
                const r = (sel) => document.querySelector(sel).getBoundingClientRect();
                const modal = document.getElementById('bm-save-modal');
                const count = document.getElementById('bm-note-count');
                const cs = getComputedStyle(count);
                return {
                    theme: document.documentElement.getAttribute('data-theme'),
                    modal: r('#bm-save-modal'), input: r('#bm-note-input'), count: r('#bm-note-count'),
                    overflow: modal.scrollWidth - modal.clientWidth, docOverflow: document.documentElement.scrollWidth - innerWidth,
                    color: cs.color, bg: getComputedStyle(modal).backgroundColor,
                };
            }""")
            assert m["theme"] == theme, m
            assert m["overflow"] <= 0 and m["docOverflow"] <= 0, m
            assert m["modal"]["left"] <= m["count"]["left"] and m["count"]["right"] <= m["modal"]["right"], m
            assert m["count"]["bottom"] <= m["input"]["top"], m
            assert abs(m["count"]["right"] - m["input"]["right"]) <= 1, m
            assert m["color"] != m["bg"], m
        finally:
            ctx.close()


def test_동기화로_뒤_화면을_다시_그려도_쓰던_창이_닫히지_않는다(browser):
    """성서 목록을 띄우고 북마크 이름을 쓰는 동안 다른 기기에서 읽던 위치를 받으면 책의 링크가 바뀌어 목록을 다시 그린다. 라우터는
    열린 창을 모두 닫으므로, 창이 모두 닫힌 뒤에 그린다. 전에는 쓰던 이름이 창과 함께 사라졌다."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        page.goto(BASE)
        page.wait_for_selector(".book-list")
        page.evaluate("(s) => window.syncStoreV2.saveBookmarks(s)", [_BM_A])
        page.evaluate("() => window.openBookmarkDrawer()")
        page.wait_for_selector("li.bm-bookmark")
        _open_edit_modal(page)
        page.fill("#bm-label-input", "쓰는 중인 이름")
        # 병합 결과를 저장한 뒤 상태 기계가 부르는 것과 같다(state-machine.js `_applyMergedDoc`). 받을 때마다 부르므로 두 번
        page.evaluate("""() => {
          window.__redraws = 0;
          window.addEventListener('route:before-redraw', () => { window.__redraws++; });
          localStorage.setItem('bible-book-order', 'vulgate');
          window.redrawIfSyncedSettingsChanged();
          window.redrawIfSyncedSettingsChanged();
        }""")
        page.wait_for_timeout(400)
        assert page.locator("#bm-save-modal").is_visible()
        assert page.input_value("#bm-label-input") == "쓰는 중인 이름"
        page.locator("#bm-save-modal .bm-btn-primary").click()
        page.wait_for_selector("#bm-save-modal", state="hidden")
        page.wait_for_timeout(400)
        assert page.locator("#bookmark-drawer").is_visible(), "북마크 창도 아직 열려 있으므로 그리지 않는다"
        assert page.evaluate("() => window.__redraws") == 0
        assert _get_store(page)[0]["label"] == "쓰는 중인 이름"
        page.keyboard.press("Escape")
        page.wait_for_function("() => window.__redraws === 1")
        page.wait_for_timeout(300)
        assert page.evaluate("() => window.__redraws") == 1, "받은 횟수만큼 다시 그리지 않는다"
    finally:
        ctx.close()


def test_큰_화면의_설정과_북마크_주소에서는_창을_둔_채_뒤의_목록만_그린다(browser):
    """이 주소들은 성서 목록 위에 설정이나 북마크 창을 연다. 다시 그리느라 그 창과 위에 연 대화상자를 닫지 않고, 닫은 창을 다시 열지도 않는다."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE.replace("(() => {", "(() => { if (sessionStorage.getItem('kept')) return; sessionStorage.setItem('kept', '1');", 1))
    page = ctx.new_page()
    vulgate = "() => { localStorage.setItem('bible-book-order', 'vulgate'); window.redrawIfSyncedSettingsChanged(); }"
    tab = "a[href='/deuterocanon']"
    try:
        page.goto(f"{BASE}/settings")
        page.wait_for_selector(".settings-popover:not([hidden])")
        page.evaluate("() => { document.querySelector('.settings-popover').dataset.keep = '1'; }")
        assert page.locator(tab).count() == 1
        page.evaluate(vulgate)
        page.wait_for_selector(tab, state="detached")
        assert page.locator(".settings-popover[data-keep='1']").is_visible()
        assert page.title() == "설정 — 공동번역성서"
        page.keyboard.press("Escape")
        page.wait_for_timeout(500)
        assert page.locator(".settings-popover").is_hidden(), "닫은 설정이 다시 열리지 않는다"

        page.evaluate("(s) => { localStorage.setItem('bible-book-order', 'canonical'); window.syncStoreV2.saveBookmarks(s); }", [_BM_A])
        page.goto(f"{BASE}/bookmarks")
        page.wait_for_selector("li.bm-bookmark")
        _open_edit_modal(page)
        page.fill("#bm-label-input", "쓰는 중인 이름")
        assert page.locator(tab).count() == 1
        page.evaluate(RECORD_ANNOUNCEMENTS)
        page.evaluate(vulgate)
        page.wait_for_selector(tab, state="detached")
        page.wait_for_timeout(300)
        assert page.title() == "북마크 — 공동번역성서"
        assert page.evaluate("() => window.__said") == [], "이름을 쓰는 동안 화면 제목을 다시 읽지 않는다"
        assert page.input_value("#bm-label-input") == "쓰는 중인 이름"
        assert page.locator("#bm-save-modal").is_visible() and page.locator("#bookmark-drawer").is_visible()
    finally:
        ctx.close()


def test_동기화로_성서_목록을_다시_그려도_보던_자리와_쓰던_검색어가_그대로다(browser):
    """다른 기기에서 읽던 위치를 받을 때마다 성서 목록을 다시 그린다. 전에는 그때마다 맨 위로 올라가고 상단 바에 쓰던 검색어가 사라졌다."""
    redraw = "() => { localStorage.setItem('bible-book-order', 'vulgate'); return window.redrawIfSyncedSettingsChanged(); }"
    ctx = browser.new_context(viewport={"width": 390, "height": 600})
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/old_testament")
        page.wait_for_selector(".book-list")
        page.evaluate("() => { window.__list = document.querySelector('.book-list'); window.scrollTo({ top: 150, behavior: 'instant' }); }")
        assert page.evaluate("() => window.scrollY") == 150
        page.evaluate(redraw)
        page.wait_for_timeout(300)
        assert page.evaluate("() => !window.__list.isConnected"), "다시 그렸다"
        assert page.evaluate("() => window.scrollY") == 150
    finally:
        ctx.close()
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        page.goto(BASE)
        page.wait_for_selector("a[href='/deuterocanon']")
        page.locator("#search-input").click()
        page.keyboard.type("사랑")
        page.evaluate(redraw)
        page.wait_for_selector("a[href='/deuterocanon']", state="detached")
        assert page.input_value("#search-input") == "사랑"
        assert page.locator("#search-clear").is_visible()
    finally:
        ctx.close()
