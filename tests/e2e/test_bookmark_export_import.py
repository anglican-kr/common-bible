"""E2E: Phase 2a — 북마크 내보내기/가져오기."""

import json
from datetime import date

import pytest

BASE = "http://localhost:8080"

# ── 내보내기 인터셉트 헬퍼 ────────────────────────────────────────────────────
#
# exportBookmarks()는 Blob → blob URL → <a download> → a.click() 흐름으로
# 다운로드를 트리거한다.  headless Chromium에서는 blob URL 다운로드 이벤트가
# 신뢰할 수 없으므로, Blob 생성자와 anchor 클릭을 동기로 가로채
# JSON 문자열을 직접 캡처한다.
#
# ADR-018 모듈 분할 이후 exportBookmarks 는 전역 함수가 아니라
# #bm-export-btn 클릭 핸들러로만 노출된다. 인터셉트 훅은 그대로 두고
# 트리거만 버튼 클릭으로 바꿔 동일한 효과를 얻는다.
_INSTALL_EXPORT_INTERCEPT_JS = """() => {
    window.__bmExportCaptured = { filename: null, data: null };
    const OrigBlob = window.Blob;
    const origAppend = document.body.appendChild.bind(document.body);
    const origRevoke = URL.revokeObjectURL.bind(URL);

    window.Blob = function(parts, options) {
        if (options && options.type === 'application/json' && parts.length === 1) {
            window.__bmExportCaptured.data = JSON.parse(parts[0]);
        }
        return new OrigBlob(parts, options);
    };

    document.body.appendChild = (node) => {
        if (node && node.tagName === 'A' && node.download) {
            window.__bmExportCaptured.filename = node.download;
            node.click = () => {};
        }
        return origAppend(node);
    };

    URL.revokeObjectURL = () => {};
}"""


def _intercept_export(page) -> dict:
    """#bm-export-btn 을 클릭해 exportBookmarks 핸들러를 트리거하고,
    Blob 생성자와 anchor.appendChild 를 가로채 JSON 페이로드/파일명을 반환한다.
    내보내기 버튼은 오버플로 패널 안에 숨겨져 있으므로 먼저 ⋯ 버튼을 연다."""
    page.evaluate(_INSTALL_EXPORT_INTERCEPT_JS)
    page.locator("#bm-overflow-btn").click()
    page.wait_for_selector("#bm-overflow-panel:not([hidden])")
    page.locator("#bm-export-btn").click()
    return page.evaluate("() => window.__bmExportCaptured")


# ── 테스트용 픽스처 데이터 ──────────────────────────────────────────────────

# 앱이 내보내는 모양 그대로 — `verseSpec`이 없는 북마크는 가져오기가 뺀다(트리 링크가 `/gen/1/undefined`가
# 되던 경우 — 2026-10-18, known-issues §14).
_BM_A = {"type": "bookmark", "id": "bm-a", "bookId": "gen", "chapter": 1, "verseSpec": "all", "label": "창세기 1장"}
_BM_B = {"type": "bookmark", "id": "bm-b", "bookId": "john", "chapter": 3, "verseSpec": "all", "label": "요한 3장"}
_BM_C = {"type": "bookmark", "id": "bm-c", "bookId": "ps", "chapter": 23, "verseSpec": "all", "label": "시편 23편"}

_FOLDER_WITH_CHILD = {
    "type": "folder",
    "id": "folder-1",
    "name": "대림시기",
    "children": [_BM_C],
    "expanded": False,
}

_VALID_EXPORT = {
    "_version": 1,
    "exportedAt": 1_700_000_000_000,
    "bookmarks": [_BM_A, _BM_B],
}


def _set_bookmarks(page, store: list) -> None:
    page.evaluate(
        f"() => window.syncStoreV2.saveBookmarks({json.dumps(store)})"
    )


def _get_bookmarks(page) -> list:
    return page.evaluate("() => window.syncStoreV2.loadBookmarks()")


def _wait_visible_notice(page, text: str) -> None:
    """Wait for the on-screen snackbar with exactly `text` (the live region #a11y-announce carries the same words)."""
    page.wait_for_function(
        """(t) => [...document.querySelectorAll('#notice-stack > .snackbar')].some(
            (d) => d.textContent === t && d.checkVisibility())""",
        arg=text,
    )


def _open_bookmark_drawer(page) -> None:
    page.goto(f"{BASE}/gen/1")
    page.wait_for_selector("article.chapter-text .verse")
    page.wait_for_timeout(200)
    page.locator(".title-bookmark-btn").click()
    page.wait_for_selector("#bookmark-drawer:not([hidden])")


# ── 내보내기 ─────────────────────────────────────────────────────────────────


def test_export_button_visible_in_toolbar(browser):
    """내보내기 버튼이 툴바에 렌더링돼 있어야 한다."""
    ctx = browser.new_context()
    page = ctx.new_page()
    _open_bookmark_drawer(page)

    btn = page.locator("#bm-export-btn")
    assert btn.count() == 1
    assert btn.get_attribute("aria-label") == "내보내기"

    ctx.close()


def test_export_triggers_download_with_correct_filename(browser):
    """내보내기 시 오늘 날짜 파일명이 지정돼야 한다."""
    ctx = browser.new_context()
    page = ctx.new_page()
    _open_bookmark_drawer(page)
    _set_bookmarks(page, [_BM_A])

    result = _intercept_export(page)

    today = date.today().isoformat()
    assert result["filename"] == f"bible-bookmarks-{today}.json"

    ctx.close()


def test_export_json_contains_version_and_bookmarks(browser):
    """내보낸 JSON 페이로드에 _version=1 과 bookmarks 배열이 포함돼야 한다."""
    ctx = browser.new_context()
    page = ctx.new_page()
    _open_bookmark_drawer(page)
    _set_bookmarks(page, [_BM_A, _BM_B])

    result = _intercept_export(page)
    data = result["data"]

    assert data["_version"] == 1
    assert isinstance(data["exportedAt"], int)
    assert isinstance(data["bookmarks"], list)
    ids = {bm["id"] for bm in data["bookmarks"]}
    assert "bm-a" in ids
    assert "bm-b" in ids

    ctx.close()


def test_export_empty_store_produces_empty_array(browser):
    """북마크가 없을 때 내보내면 bookmarks가 빈 배열이어야 한다."""
    ctx = browser.new_context()
    page = ctx.new_page()
    page.add_init_script("localStorage.removeItem('bible-bookmarks');")
    _open_bookmark_drawer(page)

    result = _intercept_export(page)

    assert result["data"]["bookmarks"] == []

    ctx.close()


def test_export_announces_success(browser):
    """내보내기 후 접근성 알림(announce)이 표시돼야 한다."""
    ctx = browser.new_context()
    page = ctx.new_page()
    _open_bookmark_drawer(page)
    _set_bookmarks(page, [_BM_A])

    _intercept_export(page)

    page.wait_for_function(
        "() => document.getElementById('a11y-announce')?.textContent.includes('내보냈습니다')"
    )

    ctx.close()


# ── 가져오기 버튼 / 파일 선택 ────────────────────────────────────────────────


def test_import_button_visible_in_toolbar(browser):
    """가져오기 버튼이 툴바에 렌더링돼 있어야 한다."""
    ctx = browser.new_context()
    page = ctx.new_page()
    _open_bookmark_drawer(page)

    btn = page.locator("#bm-import-btn")
    assert btn.count() == 1
    assert btn.get_attribute("aria-label") == "가져오기"

    ctx.close()


def test_import_invalid_json_shows_error(browser, tmp_path):
    """잘못된 JSON 파일을 업로드하면 오류 메시지가 표시돼야 한다."""
    bad_file = tmp_path / "bad.json"
    bad_file.write_text("NOT JSON", encoding="utf-8")

    ctx = browser.new_context()
    page = ctx.new_page()
    _open_bookmark_drawer(page)

    page.locator("#bm-import-input").set_input_files(str(bad_file))

    page.wait_for_function(
        "() => document.getElementById('a11y-announce')?.textContent.includes('읽을 수 없습니다')"
    )
    # 눈에도 보인다 — 예전엔 라이브 영역에만 들어가 아무 일도 없는 것처럼 보였다(2026-10-18).
    _wait_visible_notice(page, "파일을 읽을 수 없습니다. 올바른 JSON 파일인지 확인해 주세요.")
    assert page.locator("#bm-import-modal").get_attribute("hidden") is not None

    ctx.close()


def test_import_missing_bookmarks_field_shows_error(browser, tmp_path):
    """bookmarks 필드가 없는 JSON은 형식 오류를 표시해야 한다."""
    bad_data = tmp_path / "no_bm.json"
    bad_data.write_text(json.dumps({"_version": 1, "exportedAt": 0}), encoding="utf-8")

    ctx = browser.new_context()
    page = ctx.new_page()
    _open_bookmark_drawer(page)

    page.locator("#bm-import-input").set_input_files(str(bad_data))

    page.wait_for_function(
        "() => document.getElementById('a11y-announce')?.textContent.includes('형식이 올바르지 않습니다')"
    )
    _wait_visible_notice(page, "북마크 파일 형식이 올바르지 않습니다.")
    assert page.locator("#bm-import-modal").get_attribute("hidden") is not None

    ctx.close()


def test_import_valid_file_opens_modal(browser, tmp_path):
    """유효한 파일 업로드 시 가져오기 확인 모달이 열려야 한다."""
    import_file = tmp_path / "export.json"
    import_file.write_text(json.dumps(_VALID_EXPORT), encoding="utf-8")

    ctx = browser.new_context()
    page = ctx.new_page()
    _open_bookmark_drawer(page)

    page.locator("#bm-import-input").set_input_files(str(import_file))
    page.wait_for_selector("#bm-import-modal:not([hidden])")

    assert "2개" in page.inner_text("#bm-import-body")
    assert "올바르지 않은" not in page.inner_text("#bm-import-body")

    ctx.close()


def test_import_partial_file_skips_bad_items_and_says_so(browser, tmp_path):
    """어긋난 항목만 빼고 들인다 — 확인 대화상자가 뺄 개수를 먼저 알리고, 덮어쓰면 올바른 항목만 남는다
    (사용자 결정 2026-10-18, known-issues §14)."""
    incoming = {
        "_version": 1,
        "exportedAt": 0,
        "bookmarks": [
            _BM_A,
            None,                                                        # 객체가 아님
            {**_BM_B, "id": "bm-bad-book", "bookId": "xyz"},             # 없는 책
            {"type": "folder", "id": "folder-bad", "name": "x", "children": "not an array"},
            _FOLDER_WITH_CHILD,                                          # 폴더 안의 bm-c는 들어온다
        ],
    }
    import_file = tmp_path / "partial.json"
    import_file.write_text(json.dumps(incoming), encoding="utf-8")

    ctx = browser.new_context()
    page = ctx.new_page()
    page.add_init_script("localStorage.removeItem('bible-bookmarks');")
    _open_bookmark_drawer(page)
    _set_bookmarks(page, [{**_BM_B, "id": "bm-existing"}])

    page.locator("#bm-import-input").set_input_files(str(import_file))
    page.wait_for_selector("#bm-import-modal:not([hidden])")
    body = page.inner_text("#bm-import-body")
    assert "북마크 2개를" in body
    assert "올바르지 않은 항목 3개는 빼고 가져옵니다." in body

    page.locator("#bm-import-overwrite").click()
    page.wait_for_selector("#bm-import-modal", state="hidden")
    store = _get_bookmarks(page)
    assert {n["id"] for n in store} == {"bm-a", "folder-1"}
    folder = next(n for n in store if n["id"] == "folder-1")
    assert [n["id"] for n in folder["children"]] == ["bm-c"]

    ctx.close()


def test_import_shortens_notes_past_64_and_says_so(browser, tmp_path):
    """가져오는 파일의 메모가 64자를 넘으면 앞의 64자로 줄여 북마크째 들이고, 확인 대화상자가 줄인 개수를 뺀 개수 옆에 알린다
    (사용자 결정 2026-12-02, known-issues §40). 64자 이하 메모는 그대로다."""
    long = "말씀" * 50                                                     # 100자
    incoming = {
        "_version": 1,
        "exportedAt": 0,
        "bookmarks": [
            {**_BM_A, "note": long},
            {**_BM_B, "note": "짧은 메모"},
            {**_BM_C, "id": "bm-bad-book", "bookId": "xyz", "note": long},  # 빠진다 — 줄인 개수에 들지 않는다
        ],
    }
    import_file = tmp_path / "long-note.json"
    import_file.write_text(json.dumps(incoming, ensure_ascii=False), encoding="utf-8")

    ctx = browser.new_context()
    page = ctx.new_page()
    page.add_init_script("localStorage.removeItem('bible-bookmarks');")
    _open_bookmark_drawer(page)
    _set_bookmarks(page, [])

    page.locator("#bm-import-input").set_input_files(str(import_file))
    page.wait_for_selector("#bm-import-modal:not([hidden])")
    lines = page.locator("#bm-import-body p").all_inner_texts()
    assert lines == [
        "파일의 북마크 2개를 가져옵니다. ‘모두 바꾸기’를 누르면 지금 북마크가 지워지고, 동기화하는 다른 기기에서도 지워집니다.",
        "올바르지 않은 항목 1개는 빼고 가져옵니다.",
        "파일에 64자가 넘는 메모가 1개 있어, 가져오는 메모는 앞의 64자만 씁니다.",
    ]

    page.locator("#bm-import-overwrite").click()
    page.wait_for_selector("#bm-import-modal", state="hidden")
    notes = {n["id"]: n.get("note") for n in _get_bookmarks(page)}
    assert notes == {"bm-a": long[:64], "bm-b": "짧은 메모"}

    ctx.close()


def test_import_shortens_folder_names_past_64_and_says_so(browser, tmp_path):
    """가져오는 폴더 이름이 64자를 넘으면 앞의 64자로 줄여 폴더째(안의 북마크와 함께) 들이고, 확인 대화상자가 메모의 줄
    다음에 줄인 개수를 알린다(사용자 결정 2026-12-03, known-issues §95). 64자 이하 이름은 그대로다."""
    long = "대림시기" * 18                                                 # 72자
    incoming = {
        "_version": 1,
        "exportedAt": 0,
        "bookmarks": [
            {"type": "folder", "id": "f-long", "name": long, "children": [{**_BM_A, "note": "말씀" * 50}]},
            {"type": "folder", "id": "f-ok", "name": "가" * 64, "children": [_BM_B]},
        ],
    }
    import_file = tmp_path / "long-folder.json"
    import_file.write_text(json.dumps(incoming, ensure_ascii=False), encoding="utf-8")

    ctx = browser.new_context()
    page = ctx.new_page()
    page.add_init_script("localStorage.removeItem('bible-bookmarks');")
    _open_bookmark_drawer(page)
    _set_bookmarks(page, [])

    page.locator("#bm-import-input").set_input_files(str(import_file))
    page.wait_for_selector("#bm-import-modal:not([hidden])")
    lines = page.locator("#bm-import-body p").all_inner_texts()
    assert lines == [
        "파일의 북마크 2개를 가져옵니다. ‘모두 바꾸기’를 누르면 지금 북마크가 지워지고, 동기화하는 다른 기기에서도 지워집니다.",
        "파일에 64자가 넘는 메모가 1개 있어, 가져오는 메모는 앞의 64자만 씁니다.",
        "64자가 넘는 폴더 이름 1개는 가져올 때 앞의 64자만 씁니다.",
    ]

    page.locator("#bm-import-overwrite").click()
    page.wait_for_selector("#bm-import-modal", state="hidden")
    stored = _get_bookmarks(page)
    assert [(n["id"], n["name"]) for n in stored] == [("f-long", long[:64]), ("f-ok", "가" * 64)]
    assert [c["id"] for c in stored[0]["children"]] == ["bm-a"]

    ctx.close()


def test_import_all_bad_items_stops_with_visible_notice(browser, tmp_path):
    """들일 항목이 하나도 없으면 대화상자를 열지 않고 스낵바로 알린다 — 목록은 그대로."""
    incoming = {"_version": 1, "exportedAt": 0, "bookmarks": [None, {"type": "bookmark", "id": "zz1"}]}
    import_file = tmp_path / "all_bad.json"
    import_file.write_text(json.dumps(incoming), encoding="utf-8")

    ctx = browser.new_context()
    page = ctx.new_page()
    page.add_init_script("localStorage.removeItem('bible-bookmarks');")
    _open_bookmark_drawer(page)
    _set_bookmarks(page, [_BM_A])

    page.locator("#bm-import-input").set_input_files(str(import_file))
    _wait_visible_notice(page, "가져올 수 있는 항목이 없습니다. 파일에는 올바르지 않은 항목 2개만 들어 있습니다.")
    assert page.locator("#bm-import-modal").get_attribute("hidden") is not None
    assert [n["id"] for n in _get_bookmarks(page)] == ["bm-a"]

    ctx.close()


def test_import_skips_items_that_would_break_the_store(browser, tmp_path):
    """객체 기본 속성 이름인 id(`toString`) · 자식을 단 북마크는 빼고 들인다 — 동기화 저장소가 id를 객체 키로
    쓰고 북마크의 자식도 훑으므로, 들이면 목록 읽기가 깨지거나 「덮어썼습니다」 뒤에도 목록이 그대로였다.
    덮어쓴 뒤 새로 고쳐도 목록이 그려져야 한다(PR #359 리뷰)."""
    incoming = {
        "_version": 1,
        "exportedAt": 0,
        "bookmarks": [_BM_A, {**_BM_B, "id": "toString"}, {**_BM_C, "id": "bm-kids", "children": [None]}],
    }
    import_file = tmp_path / "store_breakers.json"
    import_file.write_text(json.dumps(incoming), encoding="utf-8")

    ctx = browser.new_context(service_workers="block")   # 새로 고침 — SW가 처음 페이지를 차지할 때의 새로 고침과 겹치지 않게
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    _open_bookmark_drawer(page)

    page.locator("#bm-import-input").set_input_files(str(import_file))
    page.wait_for_selector("#bm-import-modal:not([hidden])")
    body = page.inner_text("#bm-import-body")
    assert "북마크 1개를" in body
    assert "올바르지 않은 항목 3개는 빼고 가져옵니다." in body   # toString 1 + bm-kids와 그 자식 2

    page.locator("#bm-import-overwrite").click()
    page.wait_for_selector("#bm-import-modal", state="hidden")
    assert [n["id"] for n in _get_bookmarks(page)] == ["bm-a"]

    page.reload()
    page.wait_for_selector("article.chapter-text .verse")
    assert [n["id"] for n in _get_bookmarks(page)] == ["bm-a"]
    page.locator(".title-bookmark-btn").click()
    page.wait_for_selector("#bookmark-drawer-body [data-id='bm-a']")
    assert errors == []

    ctx.close()


def _folder_chain(depth: int, bottom: dict) -> dict:
    """`depth`단으로 겹친 폴더, 맨 아래에 `bottom`."""
    node = bottom
    for d in range(depth, 0, -1):
        node = {"type": "folder", "id": f"deep-{d}", "name": f"{d}단", "children": [node]}
    return node


def _stored_folder_depth(page) -> int:
    """저장된 목록의 폴더 단수 — 페이지 안에서 센다. Playwright의 evaluate는 이만큼 겹친 객체를 돌려주지
    못하고 「Execution context was destroyed」로 실패한다(64단에서 실측)."""
    return page.evaluate(
        """() => {
            const foldersIn = (list) => list.filter((n) => n.type === "folder");
            let depth = 0;
            for (let level = foldersIn(window.syncStoreV2.loadBookmarks()); level.length;
                 level = level.flatMap((f) => foldersIn(f.children))) depth += 1;
            return depth;
        }"""
    )


def test_import_keeps_64_levels_of_folders(browser, tmp_path):
    """폴더는 64단까지만 들인다 — 그보다 깊은 폴더는 안의 것까지 뺀다. 수백 단이면 목록이 몇 초씩 멈췄고,
    수천 단이면 동기화 저장소 읽기가 깨졌다(PR #359 리뷰 2회차). 덮어쓴 뒤 새로 고쳐도 목록이 그려져야 한다."""
    chain = _folder_chain(300, {**_BM_C, "id": "bm-bottom"})
    chain["children"].append(_BM_A)                          # 1단에도 북마크 하나
    import_file = tmp_path / "deep.json"
    import_file.write_text(json.dumps({"_version": 1, "exportedAt": 0, "bookmarks": [chain]}), encoding="utf-8")

    ctx = browser.new_context(service_workers="block")   # 새로 고침 — SW가 처음 페이지를 차지할 때의 새로 고침과 겹치지 않게
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    _open_bookmark_drawer(page)

    page.locator("#bm-import-input").set_input_files(str(import_file))
    page.wait_for_selector("#bm-import-modal:not([hidden])")
    body = page.inner_text("#bm-import-body")
    assert "북마크 1개를" in body
    assert "올바르지 않은 항목 237개는 빼고 가져옵니다." in body   # 65-300단 폴더 236 + 맨 아래 북마크

    page.locator("#bm-import-overwrite").click()
    page.wait_for_selector("#bm-import-modal", state="hidden")
    page.reload()
    page.wait_for_selector("article.chapter-text .verse")
    assert _stored_folder_depth(page) == 64
    page.locator(".title-bookmark-btn").click()
    page.wait_for_selector("#bookmark-drawer-body [data-id='deep-1']")
    assert errors == []

    ctx.close()


def test_import_skips_an_id_the_list_uses_for_the_other_kind(browser, tmp_path):
    """지금 목록에 북마크로 있는 id가 파일에서 폴더로 오면 그 폴더를 안의 것까지 뺀다 — 동기화가 항목마다
    나중 것을 따르므로, 다른 기기가 옛 북마크를 고치면 폴더의 자식이 북마크 밑에 숨었다(PR #359 리뷰 2회차).
    덮어쓰기로 본다 — 병합은 이미 있는 id를 원래 버려, 저장 결과로는 이 규칙이 드러나지 않는다(자체 리뷰)."""
    incoming = {
        "_version": 1,
        "exportedAt": 0,
        "bookmarks": [{"type": "folder", "id": "bm-a", "name": "x", "children": [_BM_B]}, _BM_C],
    }
    import_file = tmp_path / "kind.json"
    import_file.write_text(json.dumps(incoming), encoding="utf-8")

    ctx = browser.new_context()
    page = ctx.new_page()
    page.add_init_script("localStorage.removeItem('bible-bookmarks');")
    _open_bookmark_drawer(page)
    _set_bookmarks(page, [_BM_A])

    page.locator("#bm-import-input").set_input_files(str(import_file))
    page.wait_for_selector("#bm-import-modal:not([hidden])")
    body = page.inner_text("#bm-import-body")
    assert "북마크 1개를" in body
    assert "올바르지 않은 항목 2개는 빼고 가져옵니다." in body

    page.locator("#bm-import-overwrite").click()
    page.wait_for_selector("#bm-import-modal", state="hidden")
    store = _get_bookmarks(page)
    assert [(n["id"], n["type"]) for n in store] == [("bm-c", "bookmark")]

    ctx.close()


def test_a_list_with_an_inherited_name_id_still_loads(browser):
    """검사 없이 들어간 `toString`, `constructor` 같은 id(1.6.4 이하의 가져오기, 동기화로도 온다)가 있어도 새로 고친
    뒤 장 화면과 북마크 목록이 그려진다. 동기화 저장소가 id를 일반 객체에서 찾다가 목록 전체를 읽지 못하던 결함이다
    (known-issues §15.2)."""
    ctx = browser.new_context()
    page = ctx.new_page()
    _open_bookmark_drawer(page)
    page.evaluate(
        """() => window.syncStoreV2.saveBookmarks([
            { type: "folder", id: "toString", name: "기본 속성 이름", expanded: true, children: [
                { type: "bookmark", id: "constructor", bookId: "gen", chapter: 1, verseSpec: "all", label: "창세기 1장" }] },
            { type: "bookmark", id: "bm-a", bookId: "john", chapter: 3, verseSpec: "all", label: "요한 3장" }])"""
    )
    _open_bookmark_drawer(page)
    assert [n["id"] for n in _get_bookmarks(page)] == ["toString", "bm-a"]
    page.wait_for_selector("#bookmark-drawer >> text=기본 속성 이름")
    page.wait_for_selector("#bookmark-drawer >> text=창세기 1장")
    page.wait_for_selector("#bookmark-drawer >> text=요한 3장")

    ctx.close()


def test_import_overwrite_mends_a_list_the_store_cannot_read(browser, tmp_path):
    """목록을 읽을 수 없게 된 뒤에도(저장된 문서에 깨진 항목) 가져오기는 대화상자까지 가고, 덮어쓰면 목록이
    되살아난다. 종류 검사가 지금 목록을 읽다가 멈추지 않기 때문이다. 검사 없이 들어간 `toString` id가 이런 목록을
    만들었으나, 저장소가 그 id를 읽게 된 뒤(known-issues §15.2)에는 깨진 항목으로 재현한다."""
    import_file = tmp_path / "mend.json"
    import_file.write_text(json.dumps(_VALID_EXPORT), encoding="utf-8")

    ctx = browser.new_context()
    page = ctx.new_page()
    _open_bookmark_drawer(page)
    page.evaluate(
        """() => localStorage.setItem('bible-bookmarks-v2', JSON.stringify({
            bookmarks: { items: { broken: null }, tombstones: {} }, settings: {}, lastRead: { v: null, _u: 0 } }))"""
    )
    with pytest.raises(Exception, match="null"):
        _get_bookmarks(page)

    page.locator("#bm-import-input").set_input_files(str(import_file))
    page.wait_for_selector("#bm-import-modal:not([hidden])")
    page.locator("#bm-import-overwrite").click()
    page.wait_for_selector("#bm-import-modal", state="hidden")
    assert [n["id"] for n in _get_bookmarks(page)] == ["bm-a", "bm-b"]

    ctx.close()


# 크기 검사는 들인 뒤 저장될 크기(옛 키 + 동기화 저장소 + 다른 키)를 한 글자 2바이트로 세어, Safari 한도 5 MiB에서
# 64 KiB를 남기는지 본다 — 약 2,588,672자(규칙은 store-v2.js `fitsStorage`, 가져오기는 bookmark-import.js `_fitsStorage`로
# 그 규칙을 쓴다). 아래 크기는 그 값에 맞춘 것이다.


def _bookmarks(n: int, **over) -> list:
    return [{**_BM_B, "id": f"bm-n{i}", **over} for i in range(n)]


def test_import_file_too_big_stops_before_the_dialog(browser, tmp_path):
    """들인 뒤의 저장량이 한도를 넘으면 대화상자를 열지 않고 스낵바로 알린다 — 저장이 조용히 실패해
    「덮어썼습니다」 뒤에도 옛 목록이 남던 결함(PR #359 리뷰 2회차)."""
    # 파일을 키우는 데 제목을 쓴다. 가져오는 메모는 64자로 줄어든다(2026-12-02, known-issues §40).
    incoming = {"_version": 1, "exportedAt": 0, "bookmarks": [{**_BM_B, "label": "x" * 1_400_000}]}
    import_file = tmp_path / "huge.json"
    import_file.write_text(json.dumps(incoming), encoding="utf-8")

    ctx = browser.new_context()
    page = ctx.new_page()
    page.add_init_script("localStorage.removeItem('bible-bookmarks');")
    _open_bookmark_drawer(page)
    _set_bookmarks(page, [_BM_A])

    page.locator("#bm-import-input").set_input_files(str(import_file))
    _wait_visible_notice(page, "북마크를 가져오지 않았습니다. 목록이 너무 커서 저장할 수 없습니다.")
    assert page.locator("#bm-import-modal").get_attribute("hidden") is not None
    assert [n["id"] for n in _get_bookmarks(page)] == ["bm-a"]

    ctx.close()


def test_import_measures_what_will_be_stored(browser, tmp_path):
    """동기화 저장소는 자식마다 부모 id를 되풀이한다 — 1,000자 id 폴더에 북마크 3,000개면 목록 JSON은
    작아도(약 33만 자) 저장량은 한도를 넘는다. 목록 JSON에 둔 고정 예산은 이것을 들여 「덮어썼습니다」 뒤에
    저장되지 않았다(자체 리뷰)."""
    folder = {"type": "folder", "id": "f" * 1000, "name": "긴 id", "children": _bookmarks(3000)}
    import_file = tmp_path / "long_id.json"
    import_file.write_text(json.dumps({"_version": 1, "exportedAt": 0, "bookmarks": [folder]}), encoding="utf-8")

    ctx = browser.new_context()
    page = ctx.new_page()
    page.add_init_script("localStorage.removeItem('bible-bookmarks');")
    _open_bookmark_drawer(page)
    _set_bookmarks(page, [_BM_A])

    page.locator("#bm-import-input").set_input_files(str(import_file))
    _wait_visible_notice(page, "북마크를 가져오지 않았습니다. 목록이 너무 커서 저장할 수 없습니다.")
    assert page.locator("#bm-import-modal").get_attribute("hidden") is not None
    assert [n["id"] for n in _get_bookmarks(page)] == ["bm-a"]

    ctx.close()


def test_import_restores_a_backup_of_long_notes_and_merges_onto_it(browser, tmp_path):
    """글이 긴 목록은 저장량이 목록 JSON의 두 배쯤이라, JSON이 60만 자를 넘어도 기기에 들어간다 — 고정 예산은
    그 백업을 되살리는 것도, 그 위에 북마크 하나를 병합하는 것도 막았다(자체 리뷰). 그때는 긴 메모로 쟀다. 가져오는 메모는
    2026-12-02부터 64자로 줄어들므로(known-issues §40) 긴 제목으로 잰다."""
    backup = {"_version": 1, "exportedAt": 0, "bookmarks": _bookmarks(300, label="메" * 2000)}
    backup_file = tmp_path / "notes.json"
    backup_file.write_text(json.dumps(backup, ensure_ascii=False), encoding="utf-8")
    one_more = tmp_path / "one.json"
    one_more.write_text(json.dumps({"_version": 1, "exportedAt": 0, "bookmarks": [_BM_C]}), encoding="utf-8")

    ctx = browser.new_context(service_workers="block")   # 새로 고침 — SW가 처음 페이지를 차지할 때의 새로 고침과 겹치지 않게
    page = ctx.new_page()
    _open_bookmark_drawer(page)

    page.locator("#bm-import-input").set_input_files(str(backup_file))
    page.wait_for_selector("#bm-import-modal:not([hidden])")
    page.locator("#bm-import-overwrite").click()
    page.wait_for_selector("#bm-import-modal", state="hidden")
    page.reload()
    page.wait_for_selector("article.chapter-text .verse")
    assert page.evaluate("() => window.syncStoreV2.loadBookmarks().length") == 300

    page.locator(".title-bookmark-btn").click()
    page.wait_for_selector("#bookmark-drawer:not([hidden])")
    page.locator("#bm-import-input").set_input_files(str(one_more))
    page.wait_for_selector("#bm-import-modal:not([hidden])")
    page.locator("#bm-import-merge").click()
    page.wait_for_selector("#bm-import-modal", state="hidden")
    assert page.evaluate("() => window.syncStoreV2.loadBookmarks().length") == 301

    ctx.close()


def test_import_merge_too_big_says_so_in_the_dialog(browser, tmp_path):
    """합친 목록이 너무 크면 병합하지 않고 대화상자 안에 까닭을 적은 채 열어 둔다 — 파일만으로는 들어가므로
    덮어쓰기는 된다. 스낵바로 알리던 때는 가로로 든 휴대폰에서 그것이 대화상자의 단추를 3.5초 덮었다(자체 리뷰).
    덮어쓴 목록은 새로 고친 뒤에도 남아야 한다."""
    # 파일 쪽은 제목으로 키운다. 가져오는 메모는 64자로 줄어든다(2026-12-02). 기기에 이미 있는 긴 메모는 그대로다.
    incoming = {"_version": 1, "exportedAt": 0, "bookmarks": [{**_BM_B, "label": "x" * 700_000}]}
    import_file = tmp_path / "big.json"
    import_file.write_text(json.dumps(incoming), encoding="utf-8")
    refusal = _MERGE_REFUSAL   # 덮어쓰기는 들어가므로 「덮어쓰기」를 안내한다

    ctx = browser.new_context(service_workers="block", viewport={"width": 844, "height": 390})   # 새로 고침 · 가로 화면
    page = ctx.new_page()
    # 가로로 든 휴대폰 크기는 작은 화면이라(ADR-050 §2) 헤더의 북마크 단추가 저장 모달을 연다. 북마크 시트는 직접 연다
    page.goto(f"{BASE}/gen/1")
    page.wait_for_selector("article.chapter-text .verse")
    page.evaluate("() => window.openBookmarkDrawer('gen', 1)")
    page.wait_for_selector("#bookmark-drawer:not([hidden])")
    page.evaluate(
        f"() => window.appStorage.saveBookmarks([{json.dumps({**_BM_A, 'note': 'y' * 700_000})}])"
    )

    page.locator("#bm-import-input").set_input_files(str(import_file))
    page.wait_for_selector("#bm-import-modal:not([hidden])")
    page.locator("#bm-import-merge").click()
    page.wait_for_selector("#bm-import-body .bm-import-refusal")
    assert page.inner_text("#bm-import-body .bm-import-refusal") == refusal
    assert page.locator("#bm-import-modal").get_attribute("hidden") is None
    assert [n["id"] for n in _get_bookmarks(page)] == ["bm-a"]
    for button in ("#bm-import-merge", "#bm-import-overwrite", "#bm-import-cancel"):   # 아무것도 단추를 덮지 않는다
        assert page.evaluate(
            """(sel) => {
                const b = document.querySelector(sel);
                const r = b.getBoundingClientRect();
                return r.bottom <= window.innerHeight && document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) === b;
            }""",
            button,
        ), button

    page.locator("#bm-import-overwrite").click()
    page.wait_for_selector("#bm-import-modal", state="hidden")
    page.reload()
    page.wait_for_selector("article.chapter-text .verse")
    store = _get_bookmarks(page)
    assert [n["id"] for n in store] == ["bm-b"]
    assert len(store[0]["label"]) == 700_000

    ctx.close()


# ── 기준 목록과 저장 공간의 예산 (사용자 결정 2026-11-01) ─────────────────────
#
# 기준 목록(`bible-drive-base-ids`)은 동기화가 병합할 때마다 다시 쓴다. 가져오기의 크기 검사는 그 목록을 세지 않고, 목록을
# 빼야만 들어가는 가져오기는 저장하기 전에 목록을 지운다(`_makeRoomForImport`). 크롬은 localStorage 한도를 글자 수
# (5,242,880자)로 세고 예산은 한 글자를 2바이트로 세므로, 큰 임시 키로 예산 근처를 만든다. 동기화는 꺼져 있다.

_BASE_KEY = "bible-drive-base-ids"
_BUDGET_CHARS = (5 * 1024 * 1024 - 64 * 1024) // 2   # 2,588,672자
_FILLER_KEY = "e2e-filler"
# 누른 쪽이 넘을 때 대화상자의 안내(bookmark-import.js `_importRefusal`). 둘 다 넘음, 병합만 넘음, 덮어쓰기만 넘음의 차례다.
# 표현은 단추 이름과 함께 나중에 정한다(사용자 결정 2026-11-02, known-issues §44). 그때 앱의 상수와 함께 고친다.
_NO_ROOM_REFUSAL = "저장 공간이 부족해 북마크를 가져올 수 없습니다. ‘취소’를 눌러 주세요."
_MERGE_REFUSAL = "저장 공간이 부족해 ‘더하기’로는 가져올 수 없습니다. ‘모두 바꾸기’나 ‘취소’를 눌러 주세요."
_OVERWRITE_REFUSAL = "저장 공간이 부족해 ‘모두 바꾸기’로는 가져올 수 없습니다. ‘더하기’나 ‘취소’를 눌러 주세요."
# 동기화 저장소(store-v2.js)가 실리지 않았을 때 가져오기를 멈추며 하는 안내(`IMPORT_NO_SYNC_STORE`). 이것도 임시 표현이다.
_NO_SYNC_STORE = "북마크를 가져올 수 없습니다. 앱을 다시 열어 주세요."
# 동기화 저장소가 읽지 못하는 목록(깨진 항목, known-issues §15.2와 같은 경우).
_BROKEN_STORE_JS = """() => localStorage.setItem('bible-bookmarks-v2', JSON.stringify({
    bookmarks: { items: { broken: null }, tombstones: {} }, settings: {}, lastRead: { v: null, _u: 0 } }))"""


def _save_both_copies(page, store: list) -> None:
    """앱의 저장 경로로 두 사본(동기화 저장소, 옛 키)에 저장한다."""
    assert page.evaluate("(s) => window.appStorage.saveBookmarks(s)", store) == "saved"


def _save_base_list(page) -> str:
    """지금 목록을 내려받은 드라이브 파일로 보고 기준 목록을 저장한다 — 동기화가 병합 결과를 저장한 뒤 하는 일."""
    assert page.evaluate(
        "() => window.syncStoreV2.saveBaseIds('F1', window.syncStoreV2.buildSyncPayload('device-e2e'))"
    ) == "saved"
    return page.evaluate("(k) => localStorage.getItem(k)", _BASE_KEY)


def _fill_storage(page, store: list, over: int) -> None:
    """임시 키의 길이를 맞춰, `store`를 저장할 때의 크기(기준 목록을 빼고 센 값)를 예산보다 `over`자 많게 한다."""
    page.evaluate(
        """([store, budget, over, key]) => {
            localStorage.setItem(key, "");
            const chars = window.appStorage.projectedStorageChars(store);
            localStorage.setItem(key, "x".repeat(budget + over - chars));
        }""",
        [store, _BUDGET_CHARS, over, _FILLER_KEY],
    )


def _stored(page) -> dict:
    """두 사본과 기준 목록, 그리고 localStorage의 키와 값을 합한 글자 수."""
    return page.evaluate(
        """(baseKey) => {
            let chars = 0;
            for (let i = 0; i < localStorage.length; i++) {
                const k = localStorage.key(i);
                chars += k.length + localStorage.getItem(k).length;
            }
            return {
                v2: localStorage.getItem('bible-bookmarks-v2'),
                legacy: localStorage.getItem('bible-bookmarks'),
                base: localStorage.getItem(baseKey),
                chars,
            };
        }""",
        _BASE_KEY,
    )


def _write_import(tmp_path, name: str, items: list):
    path = tmp_path / name
    path.write_text(json.dumps({"_version": 1, "exportedAt": 0, "bookmarks": items}, ensure_ascii=False), encoding="utf-8")
    return path


def _saved(page) -> dict:
    """두 사본과 기준 목록. 앱의 다른 작은 저장은 보지 않는다."""
    return {k: v for k, v in _stored(page).items() if k != "chars"}


def _press_and_wait_refusal(page, button: str, text: str) -> None:
    """단추를 누르고, 대화상자의 거절 문단과 라이브 영역에 `text`가 나오기를 기다린다. 앞서 같은 문구가 있었어도 이번
    누름이 쓴 것인지 보려고, 누르기 전에 문단을 비운다."""
    page.evaluate(
        "() => { const p = document.querySelector('#bm-import-body .bm-import-refusal'); if (p) p.textContent = ''; }"
    )
    page.locator(button).click()
    page.wait_for_function(
        "(t) => document.querySelector('#bm-import-body .bm-import-refusal')?.textContent === t", arg=text
    )
    page.wait_for_function("(t) => document.getElementById('a11y-announce')?.textContent === t", arg=text)
    assert page.locator("#bm-import-body .bm-import-refusal").count() == 1, "거절 문단은 하나다"
    assert page.locator("#bm-import-modal").get_attribute("hidden") is None, "대화상자는 열려 있다"


def test_import_overwrite_that_fits_only_without_the_base_list_gives_the_list_up(browser, tmp_path):
    """기준 목록을 빼야만 예산에 드는 덮어쓰기는 저장하기 전에 목록을 지우고 저장된다. 그래서 64 KiB가 남는다.
    동기화가 꺼져 있어도 같다."""
    items = [_BM_A, _BM_B]
    import_file = _write_import(tmp_path, "two.json", items)

    ctx = browser.new_context(service_workers="block")
    page = ctx.new_page()
    _open_bookmark_drawer(page)
    _save_both_copies(page, _bookmarks(300))
    base = _save_base_list(page)
    list_chars = len(_BASE_KEY) + len(base)
    _fill_storage(page, items, -(list_chars // 2))   # 목록을 빼면 들고, 세면 넘는다

    page.locator("#bm-import-input").set_input_files(str(import_file))
    page.wait_for_selector("#bm-import-modal:not([hidden])")
    page.locator("#bm-import-overwrite").click()
    page.wait_for_selector("#bm-import-modal", state="hidden")

    stored = _stored(page)
    assert [n["id"] for n in _get_bookmarks(page)] == ["bm-a", "bm-b"]
    assert [n["id"] for n in json.loads(stored["legacy"])] == ["bm-a", "bm-b"]
    assert stored["base"] is None
    assert stored["chars"] <= _BUDGET_CHARS, "64 KiB가 남는다"

    ctx.close()


def test_import_merge_that_fits_only_without_the_base_list_gives_the_list_up(browser, tmp_path):
    """병합도 같다. 합친 목록이 기준 목록을 빼야만 예산에 들면 저장하기 전에 목록을 지운다."""
    import_file = _write_import(tmp_path, "one.json", [_BM_C])

    ctx = browser.new_context(service_workers="block")
    page = ctx.new_page()
    _open_bookmark_drawer(page)
    _save_both_copies(page, _bookmarks(300))
    base = _save_base_list(page)
    list_chars = len(_BASE_KEY) + len(base)
    merged = page.evaluate("(items) => [...window.appStorage.loadBookmarks(), ...items]", [_BM_C])
    _fill_storage(page, merged, -(list_chars // 2))

    page.locator("#bm-import-input").set_input_files(str(import_file))
    page.wait_for_selector("#bm-import-modal:not([hidden])")
    page.locator("#bm-import-merge").click()
    page.wait_for_selector("#bm-import-modal", state="hidden")

    stored = _stored(page)
    ids = [n["id"] for n in _get_bookmarks(page)]
    assert len(ids) == 301 and ids[-1] == "bm-c"
    assert stored["base"] is None
    assert stored["chars"] <= _BUDGET_CHARS, "64 KiB가 남는다"

    ctx.close()


def test_import_small_keeps_the_base_list(browser, tmp_path):
    """기준 목록까지 세어도 예산에 드는 가져오기는 목록을 남긴다."""
    import_file = _write_import(tmp_path, "two.json", [_BM_A, _BM_B])

    ctx = browser.new_context(service_workers="block")
    page = ctx.new_page()
    _open_bookmark_drawer(page)
    _save_both_copies(page, _bookmarks(300))
    base = _save_base_list(page)

    page.locator("#bm-import-input").set_input_files(str(import_file))
    page.wait_for_selector("#bm-import-modal:not([hidden])")
    page.locator("#bm-import-overwrite").click()
    page.wait_for_selector("#bm-import-modal", state="hidden")

    assert [n["id"] for n in _get_bookmarks(page)] == ["bm-a", "bm-b"]
    assert _stored(page)["base"] == base

    ctx.close()


def test_import_overwrite_measures_again_on_the_press(browser, tmp_path):
    """파일을 읽은 뒤 저장된 값이 커지면(대화상자가 열린 동안 동기화가 더 큰 목록을 저장한 경우) 누를 때 다시 잰다
    (사용자 결정 2026-11-01). 둘 다 넘으면 어느 단추를 눌러도 「취소」만 안내하고 아무것도 저장하지 않는다(사용자 결정
    2026-11-02). 대화상자는 까닭을 적은 채 열려 있고, 거절 문단은 하나이며 마지막 거절의 문구를 보인다."""
    items = [_BM_A, _BM_B]
    import_file = _write_import(tmp_path, "two.json", items)

    ctx = browser.new_context(service_workers="block")
    page = ctx.new_page()
    _open_bookmark_drawer(page)
    _save_both_copies(page, [{**_BM_C, "note": "가" * 2000}])   # 병합이 덮어쓰기보다 이 메모만큼 크다
    _save_base_list(page)

    page.locator("#bm-import-input").set_input_files(str(import_file))
    page.wait_for_selector("#bm-import-modal:not([hidden])")
    before = _saved(page)

    # 먼저 병합만 넘는다. 덮어쓰기는 들어가므로 「덮어쓰기」를 안내한다.
    merged = page.evaluate("(items) => [...window.appStorage.loadBookmarks(), ...items]", items)
    _fill_storage(page, merged, 1000)
    _press_and_wait_refusal(page, "#bm-import-merge", _MERGE_REFUSAL)
    assert _saved(page) == before

    # 이제 파일의 목록만으로도 넘는다. 어느 단추든 「취소」만 안내하고, 문단 하나에 마지막 문구를 보인다.
    _fill_storage(page, items, 100)
    for button in ("#bm-import-overwrite", "#bm-import-merge"):
        _press_and_wait_refusal(page, button, _NO_ROOM_REFUSAL)
        assert _saved(page) == before, "두 사본도 기준 목록도 그대로다"

    page.locator("#bm-import-cancel").click()
    page.wait_for_selector("#bm-import-modal", state="hidden")
    assert [n["id"] for n in _get_bookmarks(page)] == ["bm-c"]

    ctx.close()


@pytest.mark.parametrize("grows", ["before_read", "while_open"])
def test_import_same_ids_with_longer_notes_merge_when_overwrite_does_not_fit(browser, tmp_path, grows):
    """파일에 이 기기와 같은 id가 있고 메모가 더 길면, 덮어쓰기는 예산을 넘어도 병합은 들어간다. 병합은 같은 id에서 이
    기기의 것을 남기기 때문이다(PR #460 4회차 리뷰, 사용자 결정 2026-11-02).

    - `before_read`: 파일을 읽을 때 이미 그렇다. 덮어쓰기만 재던 검사는 여기서 멈췄다. 이제 대화상자를 연다.
    - `while_open`: 대화상자가 열린 동안 저장된 값이 커져 그렇게 된다.

    어느 쪽이든 「덮어쓰기」를 누르면 저장하지 않고 「병합」을 안내하며, 「병합」은 저장된다."""
    device = _bookmarks(20)
    # 메모는 64자까지만 들어온다(2026-12-02, known-issues §40). 그보다 길면 가져오기가 줄인 뒤에 재므로 64자로 둔다.
    items = _bookmarks(20, note="메" * 64) + [_BM_C]
    import_file = _write_import(tmp_path, "notes.json", items)

    ctx = browser.new_context(service_workers="block")
    page = ctx.new_page()
    _open_bookmark_drawer(page)
    _save_both_copies(page, device)
    # 덮어쓰기는 예산을 1,000자 넘는다. 병합은 메모 20개(1,280자)의 두 사본만큼 작아 들어간다.
    if grows == "before_read":
        _fill_storage(page, items, 1000)

    page.locator("#bm-import-input").set_input_files(str(import_file))
    page.wait_for_selector("#bm-import-modal:not([hidden])")
    if grows == "while_open":
        _fill_storage(page, items, 1000)
    before = _saved(page)

    _press_and_wait_refusal(page, "#bm-import-overwrite", _OVERWRITE_REFUSAL)
    assert _saved(page) == before, "덮어쓰지 않았다"

    page.locator("#bm-import-merge").click()
    page.wait_for_selector("#bm-import-modal", state="hidden")
    store = _get_bookmarks(page)
    assert [n["id"] for n in store] == [n["id"] for n in device] + ["bm-c"]
    assert not any(n.get("note") for n in store), "같은 id는 이 기기의 것을 남긴다"
    assert _stored(page)["chars"] <= _BUDGET_CHARS, "64 KiB가 남는다"

    ctx.close()


def test_import_a_list_the_store_cannot_read_stops_when_overwrite_does_not_fit(browser, tmp_path):
    """저장된 목록을 읽지 못하면 병합은 들어가지 않는 것으로 본다. 그래서 덮어쓰기도 넘는 파일은 읽을 때 안내하고 멈춘다.
    목록을 읽다 난 오류를 잡지 않으면 아무 안내 없이 멈췄다(PR #460 5회차 리뷰)."""
    items = _bookmarks(20, label="메" * 2000)   # 가져오는 메모는 64자로 줄어들어(2026-12-02) 제목으로 키운다
    import_file = _write_import(tmp_path, "big.json", items)
    ctx = browser.new_context(service_workers="block")
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    _open_bookmark_drawer(page)
    page.evaluate(_BROKEN_STORE_JS)
    _fill_storage(page, items, 1000)
    page.locator("#bm-import-input").set_input_files(str(import_file))
    _wait_visible_notice(page, "북마크를 가져오지 않았습니다. 목록이 너무 커서 저장할 수 없습니다.")
    assert page.locator("#bm-import-modal").get_attribute("hidden") is not None
    assert not errors, errors
    ctx.close()


def test_import_a_list_the_store_cannot_read_names_overwrite_on_merge(browser, tmp_path):
    """저장된 목록을 읽지 못하면 「병합」은 거절하며 「덮어쓰기」를 안내하고, 덮어쓰기가 그 목록을 고친다
    (PR #460 5회차 리뷰)."""
    import_file = _write_import(tmp_path, "two.json", [_BM_A, _BM_B])
    ctx = browser.new_context(service_workers="block")
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    _open_bookmark_drawer(page)
    page.evaluate(_BROKEN_STORE_JS)
    page.locator("#bm-import-input").set_input_files(str(import_file))
    page.wait_for_selector("#bm-import-modal:not([hidden])")
    _press_and_wait_refusal(page, "#bm-import-merge", _MERGE_REFUSAL)
    page.locator("#bm-import-overwrite").click()
    page.wait_for_selector("#bm-import-modal", state="hidden")
    assert [n["id"] for n in _get_bookmarks(page)] == ["bm-a", "bm-b"]
    assert not errors, errors
    ctx.close()


def test_import_merge_keeps_what_a_sync_added_while_the_dialog_was_open(browser, tmp_path):
    """병합은 누를 때의 목록으로 합친다. 대화상자를 열 때 읽은 목록으로 합치면 그사이 동기화가 더한 북마크가 빠지고,
    저장이 그 북마크를 지워 다른 기기에서도 지워진다(PR #460 5회차 리뷰)."""
    import_file = _write_import(tmp_path, "one.json", [_BM_C])
    ctx = browser.new_context(service_workers="block")
    page = ctx.new_page()
    _open_bookmark_drawer(page)
    _save_both_copies(page, [_BM_A])
    page.locator("#bm-import-input").set_input_files(str(import_file))
    page.wait_for_selector("#bm-import-modal:not([hidden])")
    _save_both_copies(page, [_BM_A, _BM_B])   # 대화상자가 열린 동안 동기화가 bm-b를 더한다
    page.locator("#bm-import-merge").click()
    page.wait_for_selector("#bm-import-modal", state="hidden")
    assert [n["id"] for n in _get_bookmarks(page)] == ["bm-a", "bm-b", "bm-c"]
    ctx.close()


def test_import_merge_pressed_again_after_the_list_grows_between_presses(browser, tmp_path):
    """한 번 거절된 뒤 목록이 바뀌고 「병합」을 다시 누르면, 다시 누를 때의 목록으로 합친다. 처음 누를 때 만든 합친 목록을
    다시 쓰면 그사이 동기화가 더한 북마크가 빠진다(PR #460 5회차 리뷰)."""
    items = [_BM_C]
    import_file = _write_import(tmp_path, "one.json", items)
    ctx = browser.new_context(service_workers="block")
    page = ctx.new_page()
    _open_bookmark_drawer(page)
    _save_both_copies(page, [{**_BM_A, "note": "가" * 2000}])
    page.locator("#bm-import-input").set_input_files(str(import_file))
    page.wait_for_selector("#bm-import-modal:not([hidden])")
    merged = page.evaluate("(items) => [...window.appStorage.loadBookmarks(), ...items]", items)
    _fill_storage(page, merged, 1000)   # 병합만 넘는다
    _press_and_wait_refusal(page, "#bm-import-merge", _MERGE_REFUSAL)
    page.evaluate("(k) => localStorage.removeItem(k)", _FILLER_KEY)
    _save_both_copies(page, [{**_BM_A, "note": "가" * 2000}, _BM_B])   # 그사이 동기화가 bm-b를 더한다
    page.locator("#bm-import-merge").click()
    page.wait_for_selector("#bm-import-modal", state="hidden")
    assert [n["id"] for n in _get_bookmarks(page)] == ["bm-a", "bm-b", "bm-c"]
    ctx.close()


def test_import_without_the_sync_store_stops_with_a_visible_notice(browser, tmp_path):
    """동기화 저장소(store-v2.js)만 실리지 않은 화면에서는 가져오기를 멈추고 화면에 안내한다. 그대로 저장하면 옛 키에만
    들어가, 다음에 정상으로 연 앱이 동기화 저장소의 이전 목록을 보였다(PR #460 5회차 리뷰, 사용자 결정 2026-11-02).
    스낵바는 실패하는 동기화 상태 기계보다 먼저 만들어 이 화면에서도 보인다."""
    import_file = _write_import(tmp_path, "two.json", [_BM_A, _BM_B])
    ctx = browser.new_context(service_workers="block")
    page = ctx.new_page()
    _open_bookmark_drawer(page)
    _save_both_copies(page, [_BM_C])
    page.route("**/js/sync/store-v2.js", lambda route: route.abort())
    _open_bookmark_drawer(page)
    assert page.evaluate("() => typeof window.syncStoreV2") == "undefined"
    before = _saved(page)
    page.locator("#bm-import-input").set_input_files(str(import_file))
    _wait_visible_notice(page, _NO_SYNC_STORE)
    assert page.locator("#bm-import-modal").get_attribute("hidden") is not None, "대화상자를 열지 않는다"
    assert _saved(page) == before, "아무것도 저장하지 않는다"
    ctx.close()


# ── 가져오기 확인 모달 ────────────────────────────────────────────────────────


def test_import_modal_cancel_closes_without_changes(browser, tmp_path):
    """취소 버튼 클릭 시 모달이 닫히고 기존 북마크가 유지돼야 한다."""
    import_file = tmp_path / "export.json"
    import_file.write_text(json.dumps(_VALID_EXPORT), encoding="utf-8")

    ctx = browser.new_context()
    page = ctx.new_page()
    page.add_init_script("localStorage.removeItem('bible-bookmarks');")
    _open_bookmark_drawer(page)
    _set_bookmarks(page, [_BM_C])

    page.locator("#bm-import-input").set_input_files(str(import_file))
    page.wait_for_selector("#bm-import-modal:not([hidden])")
    page.locator("#bm-import-cancel").click()
    page.wait_for_selector("#bm-import-modal", state="hidden")

    store = _get_bookmarks(page)
    assert len(store) == 1
    assert store[0]["id"] == "bm-c"

    ctx.close()


def test_import_overwrite_replaces_existing_bookmarks(browser, tmp_path):
    """덮어쓰기 선택 시 기존 북마크가 가져온 데이터로 교체돼야 한다."""
    import_file = tmp_path / "export.json"
    import_file.write_text(json.dumps(_VALID_EXPORT), encoding="utf-8")

    ctx = browser.new_context()
    page = ctx.new_page()
    page.add_init_script("localStorage.removeItem('bible-bookmarks');")
    _open_bookmark_drawer(page)
    _set_bookmarks(page, [_BM_C])

    page.locator("#bm-import-input").set_input_files(str(import_file))
    page.wait_for_selector("#bm-import-modal:not([hidden])")
    page.locator("#bm-import-overwrite").click()
    page.wait_for_selector("#bm-import-modal", state="hidden")

    store = _get_bookmarks(page)
    ids = {bm["id"] for bm in store}
    assert ids == {"bm-a", "bm-b"}
    assert "bm-c" not in ids

    ctx.close()


def test_import_overwrite_announces_success(browser, tmp_path):
    """덮어쓰기 후 접근성 알림이 표시돼야 한다."""
    import_file = tmp_path / "export.json"
    import_file.write_text(json.dumps(_VALID_EXPORT), encoding="utf-8")

    ctx = browser.new_context()
    page = ctx.new_page()
    page.add_init_script("localStorage.removeItem('bible-bookmarks');")
    _open_bookmark_drawer(page)

    page.locator("#bm-import-input").set_input_files(str(import_file))
    page.wait_for_selector("#bm-import-modal:not([hidden])")
    page.locator("#bm-import-overwrite").click()

    page.wait_for_function(
        "() => document.getElementById('a11y-announce')?.textContent.includes('모두 바꿨습니다')"
    )

    ctx.close()


def test_import_merge_adds_new_keeps_existing(browser, tmp_path):
    """병합 시 기존 북마크는 유지되고 새 항목만 추가돼야 한다."""
    incoming = {
        "_version": 1,
        "exportedAt": 0,
        "bookmarks": [_BM_A, _BM_C],  # bm-a: 새 항목, bm-c: 기존과 동일 ID
    }
    import_file = tmp_path / "export.json"
    import_file.write_text(json.dumps(incoming), encoding="utf-8")

    existing_bm_c = {**_BM_C, "label": "기존 시편 23편"}

    ctx = browser.new_context()
    page = ctx.new_page()
    page.add_init_script("localStorage.removeItem('bible-bookmarks');")
    _open_bookmark_drawer(page)
    _set_bookmarks(page, [existing_bm_c])

    page.locator("#bm-import-input").set_input_files(str(import_file))
    page.wait_for_selector("#bm-import-modal:not([hidden])")
    page.locator("#bm-import-merge").click()
    page.wait_for_selector("#bm-import-modal", state="hidden")

    store = _get_bookmarks(page)
    ids = {bm["id"] for bm in store}
    assert "bm-a" in ids
    assert "bm-c" in ids

    # 기존 항목의 label이 유지돼야 한다
    bm_c = next(bm for bm in store if bm["id"] == "bm-c")
    assert bm_c["label"] == "기존 시편 23편"

    ctx.close()


def test_import_merge_announces_success(browser, tmp_path):
    """병합 후 접근성 알림이 표시돼야 한다."""
    import_file = tmp_path / "export.json"
    import_file.write_text(json.dumps(_VALID_EXPORT), encoding="utf-8")

    ctx = browser.new_context()
    page = ctx.new_page()
    page.add_init_script("localStorage.removeItem('bible-bookmarks');")
    _open_bookmark_drawer(page)

    page.locator("#bm-import-input").set_input_files(str(import_file))
    page.wait_for_selector("#bm-import-modal:not([hidden])")
    page.locator("#bm-import-merge").click()

    page.wait_for_function(
        "() => document.getElementById('a11y-announce')?.textContent.includes('북마크를 더했습니다')"
    )

    ctx.close()


def test_import_modal_renders_bookmark_count(browser, tmp_path):
    """모달 본문에 가져올 북마크 개수가 표시돼야 한다."""
    incoming = {**_VALID_EXPORT, "bookmarks": [_BM_A, _BM_B, _BM_C]}
    import_file = tmp_path / "export.json"
    import_file.write_text(json.dumps(incoming), encoding="utf-8")

    ctx = browser.new_context()
    page = ctx.new_page()
    _open_bookmark_drawer(page)

    page.locator("#bm-import-input").set_input_files(str(import_file))
    page.wait_for_selector("#bm-import-modal:not([hidden])")

    body_text = page.inner_text("#bm-import-body")
    assert "3개" in body_text

    ctx.close()


def test_import_scrim_click_closes_modal(browser, tmp_path):
    """스크림 클릭 시 모달이 닫혀야 한다."""
    import_file = tmp_path / "export.json"
    import_file.write_text(json.dumps(_VALID_EXPORT), encoding="utf-8")

    ctx = browser.new_context()
    page = ctx.new_page()
    page.add_init_script("localStorage.removeItem('bible-bookmarks');")
    _open_bookmark_drawer(page)

    page.locator("#bm-import-input").set_input_files(str(import_file))
    page.wait_for_selector("#bm-import-modal:not([hidden])")
    # 스크림 요소의 모달 밖 영역(좌상단 모서리)을 직접 클릭
    page.locator("#bm-import-scrim").click(position={"x": 5, "y": 5})
    page.wait_for_selector("#bm-import-modal", state="hidden")
    assert page.locator("#bm-import-scrim").get_attribute("hidden") is not None

    ctx.close()


# ── 폴더 포함 병합 ────────────────────────────────────────────────────────────


def test_import_merge_does_not_duplicate_folder_by_id(browser, tmp_path):
    """이미 존재하는 폴더 ID는 병합 시 중복 추가되지 않고, 그 폴더에 새 북마크만 더해진다. 이름은 지금 목록의
    것이다. 전에는 폴더를 안의 것까지 건너뛰어 백업의 새 북마크가 빠졌다(known-issues §15.1)."""
    existing_folder = {**_FOLDER_WITH_CHILD, "name": "기존 폴더명"}
    incoming = {
        "_version": 1,
        "exportedAt": 0,
        "bookmarks": [{**_FOLDER_WITH_CHILD, "name": "새 폴더명", "children": [_BM_C, _BM_B]}],
    }
    import_file = tmp_path / "folder.json"
    import_file.write_text(json.dumps(incoming), encoding="utf-8")

    ctx = browser.new_context()
    page = ctx.new_page()
    page.add_init_script("localStorage.removeItem('bible-bookmarks');")
    _open_bookmark_drawer(page)
    _set_bookmarks(page, [existing_folder])

    page.locator("#bm-import-input").set_input_files(str(import_file))
    page.wait_for_selector("#bm-import-modal:not([hidden])")
    page.locator("#bm-import-merge").click()
    page.wait_for_selector("#bm-import-modal", state="hidden")

    store = _get_bookmarks(page)
    folders = [item for item in store if item["type"] == "folder" and item["id"] == "folder-1"]
    assert len(folders) == 1
    assert folders[0]["name"] == "기존 폴더명"
    assert [c["id"] for c in folders[0]["children"]] == ["bm-c", "bm-b"]

    ctx.close()


def test_import_merge_adds_new_folder(browser, tmp_path):
    """기존에 없는 폴더는 병합 시 추가돼야 한다."""
    new_folder = {
        "type": "folder",
        "id": "folder-new",
        "name": "새 폴더",
        "children": [_BM_B],
        "expanded": False,
    }
    incoming = {"_version": 1, "exportedAt": 0, "bookmarks": [new_folder]}
    import_file = tmp_path / "new_folder.json"
    import_file.write_text(json.dumps(incoming), encoding="utf-8")

    ctx = browser.new_context()
    page = ctx.new_page()
    page.add_init_script("localStorage.removeItem('bible-bookmarks');")
    _open_bookmark_drawer(page)
    _set_bookmarks(page, [_BM_A])

    page.locator("#bm-import-input").set_input_files(str(import_file))
    page.wait_for_selector("#bm-import-modal:not([hidden])")
    page.locator("#bm-import-merge").click()
    page.wait_for_selector("#bm-import-modal", state="hidden")

    store = _get_bookmarks(page)
    ids = {item["id"] for item in store}
    assert "folder-new" in ids
    assert "bm-a" in ids

    ctx.close()


# ── 내보내기 후 가져오기 (왕복) ───────────────────────────────────────────────


# ── 오버플로 패널 토글 ────────────────────────────────────────────────────────


def test_overflow_panel_hidden_by_default(browser):
    """드로어를 열면 내보내기/가져오기 버튼이 포함된 패널이 기본적으로 숨겨져야 한다."""
    ctx = browser.new_context()
    page = ctx.new_page()
    _open_bookmark_drawer(page)

    assert page.locator("#bm-overflow-panel").get_attribute("hidden") is not None
    ctx.close()


def test_overflow_button_shows_panel(browser):
    """⋯ 버튼 클릭 시 오버플로 패널이 노출돼야 한다."""
    ctx = browser.new_context()
    page = ctx.new_page()
    _open_bookmark_drawer(page)

    page.locator("#bm-overflow-btn").click()
    page.wait_for_selector("#bm-overflow-panel:not([hidden])")

    assert page.locator("#bm-export-btn").is_visible()
    assert page.locator("#bm-import-btn").is_visible()
    assert page.locator("#bm-overflow-btn").get_attribute("aria-expanded") == "true"
    ctx.close()


def test_overflow_button_toggles_panel_closed(browser):
    """⋯ 버튼을 두 번 클릭하면 패널이 다시 닫혀야 한다."""
    ctx = browser.new_context()
    page = ctx.new_page()
    _open_bookmark_drawer(page)

    page.locator("#bm-overflow-btn").click()
    page.wait_for_selector("#bm-overflow-panel:not([hidden])")
    page.locator("#bm-overflow-btn").click()
    page.wait_for_selector("#bm-overflow-panel", state="hidden")

    assert page.locator("#bm-overflow-btn").get_attribute("aria-expanded") == "false"
    ctx.close()


def test_overflow_panel_closes_when_drawer_closes(browser):
    """드로어를 닫으면 오버플로 패널도 닫혀야 한다."""
    ctx = browser.new_context()
    page = ctx.new_page()
    _open_bookmark_drawer(page)

    page.locator("#bm-overflow-btn").click()
    page.wait_for_selector("#bm-overflow-panel:not([hidden])")

    page.locator("#bookmark-drawer-close").click()
    page.wait_for_selector("#bookmark-drawer", state="hidden")

    # 드로어가 다시 열릴 때 패널이 닫혀 있어야 한다
    page.locator(".title-bookmark-btn").click()
    page.wait_for_selector("#bookmark-drawer:not([hidden])")
    assert page.locator("#bm-overflow-panel").get_attribute("hidden") is not None
    ctx.close()


# ── Escape 키 ─────────────────────────────────────────────────────────────────


def test_escape_closes_import_modal(browser, tmp_path):
    """가져오기 모달이 열린 상태에서 Escape 키를 누르면 모달이 닫혀야 한다."""
    import_file = tmp_path / "export.json"
    import_file.write_text(json.dumps(_VALID_EXPORT), encoding="utf-8")

    ctx = browser.new_context()
    page = ctx.new_page()
    page.add_init_script("localStorage.removeItem('bible-bookmarks');")
    _open_bookmark_drawer(page)

    page.locator("#bm-import-input").set_input_files(str(import_file))
    page.wait_for_selector("#bm-import-modal:not([hidden])")
    page.keyboard.press("Escape")
    page.wait_for_selector("#bm-import-modal", state="hidden")

    # 취소만 했으므로 기존 북마크 변경 없어야 한다
    assert _get_bookmarks(page) == []
    ctx.close()


# ── 내보내기 후 가져오기 (왕복) ───────────────────────────────────────────────


def test_export_then_import_roundtrip(browser, tmp_path):
    """내보낸 파일을 덮어쓰기로 가져오면 동일한 북마크가 복원돼야 한다."""
    ctx = browser.new_context()
    page = ctx.new_page()
    _open_bookmark_drawer(page)
    _set_bookmarks(page, [_BM_A, _BM_B])

    result = _intercept_export(page)
    export_path = tmp_path / "roundtrip.json"
    export_path.write_text(json.dumps(result["data"]), encoding="utf-8")

    page.evaluate("localStorage.removeItem('bible-bookmarks')")
    page.reload()
    page.wait_for_selector("article.chapter-text .verse")
    page.wait_for_timeout(200)
    page.locator(".title-bookmark-btn").click()
    page.wait_for_selector("#bookmark-drawer:not([hidden])")

    page.locator("#bm-import-input").set_input_files(str(export_path))
    page.wait_for_selector("#bm-import-modal:not([hidden])")
    page.locator("#bm-import-overwrite").click()
    page.wait_for_selector("#bm-import-modal", state="hidden")

    store = _get_bookmarks(page)
    ids = {bm["id"] for bm in store}
    assert ids == {"bm-a", "bm-b"}

    ctx.close()


def test_import_moves_pre205_verse_ranges(browser, tmp_path):
    """옛 판(#205 전)이 내보낸 줄 글자 「16aa」 · 「20a,20c」는 들이면서 지금 표기로 옮긴다(ADR-040 「절 범위」,
    coding-pitfalls §38). 옛 기본 이름도 따라 바뀌고, 사용자가 지은 이름은 그대로다. 뺀 항목은 없다."""
    old = {"_version": 1, "exportedAt": 1_747_000_000_000, "bookmarks": [
        {"type": "bookmark", "id": "o-isa", "bookId": "isa", "chapter": 10, "verseSpec": "16aa", "label": "이사 10:16aa"},
        {"type": "bookmark", "id": "o-gen", "bookId": "gen", "chapter": 27, "verseSpec": "20a,20c", "label": "야곱의 속임수"},
    ]}
    import_file = tmp_path / "old.json"
    import_file.write_text(json.dumps(old, ensure_ascii=False), encoding="utf-8")

    ctx = browser.new_context()
    page = ctx.new_page()
    page.add_init_script("localStorage.removeItem('bible-bookmarks');")
    _open_bookmark_drawer(page)
    page.locator("#bm-import-input").set_input_files(str(import_file))
    page.wait_for_selector("#bm-import-modal:not([hidden])")
    assert "올바르지 않은" not in page.locator("#bm-import-modal").inner_text()
    page.locator("#bm-import-overwrite").click()
    page.wait_for_selector("#bm-import-modal", state="hidden")

    store = {bm["id"]: (bm["verseSpec"], bm["label"]) for bm in _get_bookmarks(page)}
    assert store == {"o-isa": ("16", "이사 10:16"), "o-gen": ("20", "야곱의 속임수")}
    refs = page.locator(".bm-bookmark-ref").all_inner_texts()
    assert sorted(refs) == ["이사 10:16", "창세 27:20"]
    ctx.close()
