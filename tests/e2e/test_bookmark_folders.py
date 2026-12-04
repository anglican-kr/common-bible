"""E2E: 북마크 폴더 CRUD — 생성, 이름 변경, 삭제, 펼침/접음."""
import json
from .conftest import CLEAR_APP_STORAGE

BASE = "http://localhost:8080"

_BM_A = {"type": "bookmark", "id": "bm-a", "bookId": "gen", "chapter": 1,
          "label": "창세기 1장", "verseSpec": "all"}

_FOLDER_1 = {"type": "folder", "id": "folder-1", "name": "대림시기",
             "children": [_BM_A], "expanded": False}


def _open_drawer(page):
    page.goto(f"{BASE}/gen/1")
    page.wait_for_selector("article.chapter-text .verse")
    page.locator(".title-bookmark-btn").click()
    page.wait_for_selector("#bookmark-drawer:not([hidden])")


def _set_store(page, store):
    page.evaluate(f"() => window.syncStoreV2.saveBookmarks({json.dumps(store)})")
    page.evaluate("() => renderBookmarkTree()")


def _get_store(page):
    return page.evaluate("() => window.syncStoreV2.loadBookmarks()")


# ── 저장 위치 목록의 Escape ───────────────────────────────────────────────────

def test_저장_위치_목록이_열려_있으면_Escape는_목록만_닫는다(browser):
    """저장 대화상자에서 저장 위치 목록을 열고 Escape를 누르면 목록만 닫히고, 한 번 더 눌러야 대화상자가 닫힌다. 목록을 연 바로 그
    순간에 눌러도 같다. 목록의 Escape 처리를 한 박자 늦게 등록해, 그 사이의 Escape는 대화상자까지 닫았다."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open_drawer(page)
        page.click("#bm-save-chapter-btn")
        page.wait_for_selector("#bm-save-modal:not([hidden])")
        # 여는 누름과 Escape 사이에 타이머가 실행될 틈이 없도록 한 번의 실행 안에서 보낸다
        page.evaluate("""() => {
          const btn = document.getElementById('bm-folder-combobox-btn');
          btn.click();
          btn.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        }""")
        assert page.locator("#bm-save-modal .bm-folder-combobox-list").is_hidden()
        assert page.locator("#bm-save-modal").is_visible()

        # 목록이 열린 채 시간이 지난 뒤에도 같다
        page.click("#bm-folder-combobox-btn")
        page.wait_for_timeout(300)
        page.keyboard.press("Escape")
        assert page.locator("#bm-save-modal .bm-folder-combobox-list").is_hidden()
        assert page.locator("#bm-save-modal").is_visible()
        assert page.evaluate("() => document.activeElement.id") == "bm-folder-combobox-btn"

        page.keyboard.press("Escape")
        page.wait_for_selector("#bm-save-modal", state="hidden")
    finally:
        ctx.close()


# ── 생성 ──────────────────────────────────────────────────────────────────────

def test_create_folder_via_button(browser):
    """폴더 추가 버튼 → 이름 입력 → 추가 클릭 → 폴더 생성."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open_drawer(page)
        page.click("#bm-add-folder-btn")
        page.wait_for_selector(".bm-new-folder-input")
        page.fill(".bm-new-folder-input", "새 폴더")
        page.locator(".bm-new-folder-form .bm-toolbar-btn").first.click()
        page.wait_for_timeout(200)

        store = _get_store(page)
        names = [item["name"] for item in store if item["type"] == "folder"]
        assert "새 폴더" in names
    finally:
        ctx.close()


def test_create_folder_via_enter_key(browser):
    """폴더 이름 입력 후 Enter 키로 확정한다."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open_drawer(page)
        page.click("#bm-add-folder-btn")
        page.wait_for_selector(".bm-new-folder-input")
        page.fill(".bm-new-folder-input", "Enter폴더")
        page.press(".bm-new-folder-input", "Enter")
        page.wait_for_timeout(200)

        store = _get_store(page)
        names = [item["name"] for item in store if item["type"] == "folder"]
        assert "Enter폴더" in names
    finally:
        ctx.close()


def test_create_folder_field_takes_no_more_than_64(browser):
    """드로어의 새 폴더 칸은 64자(메모와 같은 한도)보다 더 받지 않는다(사용자 결정 2026-12-03, known-issues §95)."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open_drawer(page)
        page.click("#bm-add-folder-btn")
        page.wait_for_selector(".bm-new-folder-input")
        page.locator(".bm-new-folder-input").press_sequentially("가" * 80)
        assert page.input_value(".bm-new-folder-input") == "가" * 64
        page.press(".bm-new-folder-input", "Enter")
        page.wait_for_timeout(200)
        assert [item["name"] for item in _get_store(page) if item["type"] == "folder"] == ["가" * 64]
    finally:
        ctx.close()


def test_create_folder_empty_name_does_nothing(browser):
    """빈 이름으로 추가하면 폴더가 생성되지 않는다."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open_drawer(page)
        page.click("#bm-add-folder-btn")
        page.wait_for_selector(".bm-new-folder-input")
        # leave input empty, press Enter
        page.press(".bm-new-folder-input", "Enter")
        page.wait_for_timeout(200)

        store = _get_store(page)
        assert all(item["type"] != "folder" for item in store)
    finally:
        ctx.close()


# ── 펼침/접음 ──────────────────────────────────────────────────────────────────

def test_folder_toggle_expand_collapse(browser):
    """폴더 row 클릭 → aria-expanded 토글.

    expanded=false, 비활성 자식(_hasActiveDescendant=false)인 폴더는
    접힌 상태로 렌더링된다. Gen 2에서 열어 Gen 1 자식이 비활성 상태가 되도록 한다.
    """
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        # Gen 2에서 열어 _BM_A(gen/1)가 비활성 → expanded=false로 시작
        page.goto(f"{BASE}/gen/2")
        page.wait_for_selector("article.chapter-text .verse")
        page.locator(".title-bookmark-btn").click()
        page.wait_for_selector("#bookmark-drawer:not([hidden])")
        _set_store(page, [_FOLDER_1])
        page.wait_for_selector("li.bm-folder")

        folder_li = page.locator("li.bm-folder[data-id='folder-1']")
        assert folder_li.get_attribute("aria-expanded") == "false"

        # 폴더명을 클릭한다. .bm-folder-row 의 기하학적 중심엔 액션 버튼
        # (.bm-action-btn)이 깔려 있어 Playwright 의 center-click 이 버튼에
        # 맞아 토글 핸들러의 early-return 에 걸린다(실사용자도 그 자리는 토글
        # 안 됨). 토글 영역인 폴더명을 클릭해야 펼침/접음이 일어난다.
        page.locator("li.bm-folder[data-id='folder-1'] .bm-folder-name").click()
        page.wait_for_timeout(100)
        assert folder_li.get_attribute("aria-expanded") == "true"

        page.locator("li.bm-folder[data-id='folder-1'] .bm-folder-name").click()
        page.wait_for_timeout(100)
        assert folder_li.get_attribute("aria-expanded") == "false"
    finally:
        ctx.close()


def test_expanded_folder_shows_children(browser):
    """expanded=true로 저장된 폴더는 자식 북마크를 펼쳐서 표시한다."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        # Gen 2에서 열어 _hasActiveDescendant=false, expanded=true만으로 펼쳐짐 확인
        page.goto(f"{BASE}/gen/2")
        page.wait_for_selector("article.chapter-text .verse")
        page.locator(".title-bookmark-btn").click()
        page.wait_for_selector("#bookmark-drawer:not([hidden])")
        expanded = {**_FOLDER_1, "expanded": True}
        _set_store(page, [expanded])
        page.wait_for_selector("li.bm-bookmark[data-id='bm-a']")
    finally:
        ctx.close()


def test_folder_expanded_state_persists(browser):
    """사용자가 수동으로 펼친 폴더는 expanded=true가 저장되어 다음 렌더링에서도 유지된다."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        # Gen 2에서 열어 _hasActiveDescendant 영향 없음
        page.goto(f"{BASE}/gen/2")
        page.wait_for_selector("article.chapter-text .verse")
        page.locator(".title-bookmark-btn").click()
        page.wait_for_selector("#bookmark-drawer:not([hidden])")
        _set_store(page, [_FOLDER_1])
        page.wait_for_selector("li.bm-folder")

        # 초기 접힘 상태 확인
        assert page.locator("li.bm-folder[data-id='folder-1']").get_attribute("aria-expanded") == "false"

        # 클릭으로 펼침
        # 폴더명 클릭 = 토글(행 중심의 액션 버튼을 피한다 — 위 토글 테스트 참조).
        page.locator("li.bm-folder[data-id='folder-1'] .bm-folder-name").click()
        page.wait_for_timeout(200)
        assert page.locator("li.bm-folder[data-id='folder-1']").get_attribute("aria-expanded") == "true"

        # 재렌더링 후에도 펼침 상태 유지 (expanded=true가 store에 저장되어야 함)
        page.evaluate("() => renderBookmarkTree()")
        page.wait_for_timeout(200)
        assert page.locator("li.bm-folder[data-id='folder-1']").get_attribute("aria-expanded") == "true"
    finally:
        ctx.close()


# ── 이름 변경 ─────────────────────────────────────────────────────────────────

# 이 장(창세기 1장) 밖의 북마크를 담은 폴더. 「이 장 저장」이 합치기 대화상자 없이 저장 대화상자를 연다.
_FOLDER_JOHN = {"type": "folder", "id": "folder-1", "name": "대림시기", "expanded": False,
                "children": [{"type": "bookmark", "id": "bm-j", "bookId": "john", "chapter": 3,
                              "label": "요한 3장", "verseSpec": "all"}]}


def _open_rename(page, folder_id="folder-1"):
    page.locator(f"li.bm-folder[data-id='{folder_id}'] .bm-action-btn", has_text="수정").first.click()
    page.wait_for_selector("#bm-new-folder-modal:not([hidden])")


def test_folder_rename_via_dialog(browser):
    """폴더 수정 → 이름이 든 대화상자(상위 폴더 칸 없음)에서 이름을 바꾸고 「수정」 → 이름 변경."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open_drawer(page)
        _set_store(page, [_FOLDER_JOHN])
        page.wait_for_selector("li.bm-folder")

        _open_rename(page)
        assert page.locator("#bm-new-folder-title").inner_text() == "폴더 수정"
        assert page.locator("#bm-new-folder-confirm").inner_text() == "수정"
        assert page.locator("#bm-new-folder-parent-field").is_hidden()
        assert page.input_value("#bm-new-folder-input") == "대림시기"
        page.fill("#bm-new-folder-input", "  변경된 이름 ")
        page.click("#bm-new-folder-confirm")
        page.wait_for_selector("#bm-new-folder-modal", state="hidden")

        store = _get_store(page)
        assert [item["name"] for item in store if item["type"] == "folder"] == ["변경된 이름"]
        assert store[0]["children"][0]["id"] == "bm-j"
        assert page.locator("li.bm-folder[data-id='folder-1'] .bm-folder-name").inner_text() == "변경된 이름"

        # 같은 대화상자를 새 폴더로 다시 열면 원래 모습이다(제목, 단추, 상위 폴더 칸, 빈 칸, 한도 64).
        page.click("#bm-save-chapter-btn")
        page.wait_for_selector("#bm-save-modal:not([hidden])")
        page.click("#bm-folder-combobox-btn")
        page.locator(".bm-folder-combobox-new button").click()
        page.wait_for_selector("#bm-new-folder-modal:not([hidden])")
        assert page.locator("#bm-new-folder-title").inner_text() == "새 폴더"
        assert page.locator("#bm-new-folder-confirm").inner_text() == "만들기"
        assert page.locator("#bm-new-folder-parent-field").is_visible()
        assert page.input_value("#bm-new-folder-input") == ""
        assert page.get_attribute("#bm-new-folder-input", "maxlength") == "64"
    finally:
        ctx.close()


def test_folder_rename_empty_name_keeps_the_dialog(browser):
    """빈 이름으로 「수정」을 누르면 대화상자가 남고 이름은 그대로다."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open_drawer(page)
        _set_store(page, [_FOLDER_JOHN])
        page.wait_for_selector("li.bm-folder")
        _open_rename(page)
        page.fill("#bm-new-folder-input", "   ")
        page.click("#bm-new-folder-confirm")
        assert page.locator("#bm-new-folder-modal").is_visible()
        assert page.get_attribute("#bm-new-folder-input", "aria-invalid") == "true"
        assert _get_store(page)[0]["name"] == "대림시기"
    finally:
        ctx.close()


def test_folder_rename_enter_that_ends_ime_composition_does_not_submit(browser):
    """한글 조합을 끝내는 Enter(`isComposing`, Safari는 `keyCode` 229)는 「수정」이 아니다. 대화상자가 남고 이름도 그대로다.
    그 뒤의 Enter가 저장한다. 조합 중에 저장하면 마지막 글자가 빠진다."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open_drawer(page)
        _set_store(page, [_FOLDER_JOHN])
        page.wait_for_selector("li.bm-folder")
        _open_rename(page)
        page.fill("#bm-new-folder-input", "성탄시기")
        for init in ("{ key: 'Enter', isComposing: true }", "{ key: 'Enter', keyCode: 229 }"):
            page.evaluate(f"""() => document.getElementById('bm-new-folder-input')
                .dispatchEvent(new KeyboardEvent('keydown', {{ ...{init}, bubbles: true, cancelable: true }}))""")
            assert page.locator("#bm-new-folder-modal").is_visible(), init
            assert _get_store(page)[0]["name"] == "대림시기", init
        page.press("#bm-new-folder-input", "Enter")
        page.wait_for_selector("#bm-new-folder-modal", state="hidden")
        assert _get_store(page)[0]["name"] == "성탄시기"
    finally:
        ctx.close()


def test_folder_rename_takes_no_more_than_64(browser):
    """폴더 수정 칸도 새 폴더 칸처럼 64자(메모와 같은 한도)보다 더 받지 않는다(사용자 결정 2026-12-03, known-issues §95)."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open_drawer(page)
        _set_store(page, [_FOLDER_JOHN])
        page.wait_for_selector("li.bm-folder")
        _open_rename(page)
        page.fill("#bm-new-folder-input", "")
        page.locator("#bm-new-folder-input").press_sequentially("가" * 80)
        assert len(page.input_value("#bm-new-folder-input")) == 64
        # 한꺼번에 넣는 글도 남은 자리만큼만 들어간다.
        page.fill("#bm-new-folder-input", "나" * 59)
        page.locator("#bm-new-folder-input").press("End")
        page.keyboard.insert_text("다" * 10)
        assert page.input_value("#bm-new-folder-input") == "나" * 59 + "다" * 5
        page.click("#bm-new-folder-confirm")
        page.wait_for_selector("#bm-new-folder-modal", state="hidden")
        assert _get_store(page)[0]["name"] == "나" * 59 + "다" * 5
    finally:
        ctx.close()


def test_folder_rename_keeps_a_longer_existing_name(browser):
    """64자보다 긴 이름(제한 전에 저장했거나 동기화로 받은 이름)은 열기만 해서는 잘리지 않는다. 다 보이고, 그대로
    「수정」을 누르면 그대로 저장되며, 원래 길이보다 늘릴 수는 없다. 그 뒤 새 폴더 칸의 한도는 다시 64다."""
    long = "성탄시기" * 18                                                 # 72자
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open_drawer(page)
        _set_store(page, [{**_FOLDER_JOHN, "name": long}])
        page.wait_for_selector("li.bm-folder")
        _open_rename(page)
        assert page.input_value("#bm-new-folder-input") == long
        page.locator("#bm-new-folder-input").press("End")
        page.keyboard.insert_text("더")
        assert page.input_value("#bm-new-folder-input") == long
        page.click("#bm-new-folder-confirm")
        page.wait_for_selector("#bm-new-folder-modal", state="hidden")
        assert _get_store(page)[0]["name"] == long

        # 글자를 골라 바꿀 수 있다(한도가 64이면 값이 한도를 넘어 아무것도 들어가지 않는다).
        _open_rename(page)
        page.evaluate("() => { const i = document.querySelector('#bm-new-folder-input'); i.setSelectionRange(0, 1); }")
        page.keyboard.type("X")
        assert page.input_value("#bm-new-folder-input") == "X" + long[1:]
        page.click("#bm-new-folder-confirm")
        page.wait_for_selector("#bm-new-folder-modal", state="hidden")
        assert _get_store(page)[0]["name"] == "X" + long[1:]

        # 그 뒤 새 폴더 칸의 한도는 다시 64다.
        page.click("#bm-save-chapter-btn")
        page.wait_for_selector("#bm-save-modal:not([hidden])")
        page.click("#bm-folder-combobox-btn")
        page.locator(".bm-folder-combobox-new button").click()
        page.wait_for_selector("#bm-new-folder-modal:not([hidden])")
        assert page.get_attribute("#bm-new-folder-input", "maxlength") == "64"
    finally:
        ctx.close()


# ── 삭제 ──────────────────────────────────────────────────────────────────────

def test_folder_delete(browser):
    """폴더 삭제 버튼 → 확인 승인 → 폴더와 안의 항목 모두 제거(cascade).

    스와이프·선택 모드와 동일하게 "삭제 = 내용까지" 로 통일."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open_drawer(page)
        _set_store(page, [_FOLDER_1])
        page.wait_for_selector("li.bm-folder")

        page.locator("li.bm-folder[data-id='folder-1'] .bm-item-actions .bm-delete-btn").first.click()
        page.wait_for_selector("#bm-confirm-modal:not([hidden])", timeout=2_000)
        page.locator("#bm-confirm-ok").click()
        page.wait_for_timeout(300)

        store = _get_store(page)
        ids = [item["id"] for item in store]
        # Folder and its nested bookmark both gone.
        assert "folder-1" not in ids
        assert "bm-a" not in ids
    finally:
        ctx.close()
