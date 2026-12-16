"""앞 운영 버전과 새 버전을 한 가짜 드라이브에서 함께 쓰고, 앞 버전으로 되돌렸다 다시 올라와도 잃는 것이 없는지 본다(드라이브 동기화
재설계 2단계 계획 작업 9, 해석 2와 14). 새 버전이 다른 기기의 파일을 정리한 뒤 앞 버전의 기기가 잃는 것이 없는지도 본다(4단계 계획
작업 5, 해석 10과 18). 읽은 때의 기록을 사용자 자료 DB로 옮긴 새 버전으로 업데이트하고, 되돌리고, 앞 버전 탭과 함께 열어도 기록을
잃지 않는지 본다(5단계 계획 작업 6, 해석 6, 8, 9, 15).

1단계의 앞 버전(`sync.json`을 쓰는 버전, 2.3.19까지)을 위한 시험, 2단계의 앞 버전(2.3.20부터)을 위한 시험, 2-4단계의 앞 버전을
위한 5단계의 시험이 있다. 앞 버전이 맞지 않는 시험은 건너뛴다(`_needs_old_stage`, `_needs_old_stage_before_db`).

앞 버전은 `rollback.yml`이 되돌리는 버전, 곧 마지막 정식 Release다. 그 태그의 작업 폴더를 환경 변수 `OLD_APP_DIR`로 넘긴다. 없으면
이 파일의 시험을 모두 건너뛴다. 준비와 실행은 `tests/README.md` 「앞 버전과 함께 쓰는 시험」에 있다.

앞 버전은 새 버전과 같은 출처에서 연다. 그 컨텍스트에 `context.route`를 두어 이 출처의 요청을 `OLD_APP_DIR`의 파일로 답한다(없는
경로는 `index.html`). 그래서 두 앱이 `localStorage`와 IndexedDB(로그인 토큰, 사용자 자료 DB)를 그대로 이어 쓴다. 서비스 워커는
막는다. 워커가 화면을 넘겨받으면 `route`가 워커의 요청을 잡지 못해 새 버전의 파일이 섞인다. 구글로 가는 요청은 페이지의
`route`(`FakeDrive`, `FakeOAuth`)가 먼저 받는다. 두 버전을 한 컨텍스트에 함께 여는 시험은 새 버전 페이지에 이 출처의 요청을 서버로
보내는 페이지의 `route`를 둔다. 페이지의 `route`가 컨텍스트의 것보다 먼저 적용된다(Playwright 1.60에서 확인, 2026-12-16).
"""

import calendar
import json
import mimetypes
import os
import pathlib
import re
import urllib.parse

import pytest
from playwright.sync_api import BrowserContext, Page, Route

from .test_drive_sync import (  # noqa: F401 (fake_drive, fake_oauth are fixtures)
    BASE_URL,
    PREFIX,
    RECORD_SNACKBARS,
    SYNC_JSON,
    _NINETY_ONE_DAYS,
    _add_bookmark,
    _add_shown_bookmark,
    _bookmark_names,
    _count_heard,
    _device_id,
    _enable_sync,
    _first_request,
    _load,
    _log_name,
    _open_chapter,
    _own_bookmark_names,
    _own_name,
    _read_log,
    _same_entries,
    _sync_now,
    _wait_file,
    _wait_idle,
    _wait_moved,
    _wait_own,
    _wire,
    _wrapped,
    fake_drive,
    fake_oauth,
)

OLD_APP_DIR = os.environ.get("OLD_APP_DIR", "")

pytestmark = pytest.mark.skipif(
    not OLD_APP_DIR,
    reason="OLD_APP_DIR가 없다. 마지막 정식 태그의 작업 폴더를 준비해 그 경로를 넘긴다(tests/README.md 「앞 버전과 함께 쓰는 시험」)",
)

_ORIGIN = urllib.parse.urlsplit(BASE_URL)
# A page of the app's origin that runs no app code: the rollback test edits storage there between the two builds.
_BLANK_PATH = "/__e2e-blank__"


def _is_google_api(url: str) -> bool:
    """A request to Google's API hosts (the fake Drive answers them), by the parsed host name."""
    host = urllib.parse.urlsplit(url).hostname or ""
    return host == "googleapis.com" or host.endswith(".googleapis.com")


def _old_root() -> pathlib.Path:
    root = pathlib.Path(OLD_APP_DIR)
    for need in ("index.html", "version.json", "data/books.json"):
        assert (root / need).is_file(), f"OLD_APP_DIR에 {need}가 없다(데이터는 심링크로 둔다): {root}"
    return root


def _old_stage() -> int:
    """1 for an old build that keeps one sync.json, 2 for one that writes this device's files (its store has
    `docHashMatches`, 2.3.20 and later), 4 for one that cleans up other devices' files (it has `js/sync/cleanup.js`),
    5 for one that keeps the read log in the user-data DB (it has `js/sync/reading-log.js`; checked first, as a stage-5
    build has cleanup.js too). A stage-4 old build is no stage-2 one: the stage-2 test expects the old device not to
    clean up."""
    root = _old_root()
    if (root / "js/sync/reading-log.js").is_file():
        return 5
    if (root / "js/sync/cleanup.js").is_file():
        return 4
    return 2 if "docHashMatches" in (root / "js/sync/store-v2.js").read_text() else 1


def _needs_old_stage(stage: int):
    if _old_stage() != stage:
        pytest.skip(f"앞 버전({_old_version()})이 {_old_stage()}단계라 {stage}단계의 앞 버전을 위한 시험을 건너뛴다")


def _needs_old_stage_before_db():
    """Skip unless the old build is of stage 2, 3 or 4: one that writes this device's files but keeps the read log in
    the old field and reads only `v: 1` records. The stage-5 tests guard against such a build; once a stage-5 build is
    the previous version that risk is gone, and their premises (an old field the old build fills, a `v: 1` record) no
    longer hold (controller ruling 2026-12-16, 5단계 계획 해석 15)."""
    stage = _old_stage()
    if stage < 2:
        pytest.skip(f"앞 버전({_old_version()})이 {stage}단계라 2-4단계의 앞 버전을 위한 시험을 건너뛴다")
    if stage >= 5:
        pytest.skip(f"앞 버전({_old_version()})도 읽은 때의 기록을 사용자 자료 DB에 둔다")


def _old_version() -> str:
    return json.loads((_old_root() / "version.json").read_text())["version"]


def _old_app_handler(root: pathlib.Path):
    """A context route answering this origin's GETs from the old build's files, `index.html` for a path that is no file
    (the SPA fallback of scripts/serve.py and nginx). Other origins and the same-origin token endpoint go on to the
    page's routes or the network."""
    index = root / "index.html"

    def handle(route: Route):
        req = route.request
        u = urllib.parse.urlsplit(req.url)
        if (u.scheme, u.netloc) != (_ORIGIN.scheme, _ORIGIN.netloc) or req.method != "GET" or u.path == "/oauth/token":
            route.fallback()
            return
        headers = {"Cache-Control": "no-store"}
        if u.path == _BLANK_PATH:
            route.fulfill(status=200, content_type="text/html", headers=headers, body="<!doctype html><title>blank</title>")
            return
        parts = [p for p in urllib.parse.unquote(u.path).split("/") if p]
        path = root.joinpath(*parts) if parts and ".." not in parts else index
        if not path.is_file():
            path = index
        content_type = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        if path.suffix in (".js", ".mjs"):
            content_type = "text/javascript"
        route.fulfill(status=200, content_type=content_type, headers=headers, body=path.read_bytes())

    return handle


def _run_old_app(ctx: BrowserContext):
    """From now on the context's pages of this origin run the old build. Returns the route, for `ctx.unroute("**/*", …)`."""
    handler = _old_app_handler(_old_root())
    ctx.route("**/*", handler)
    return handler


def _context(browser) -> BrowserContext:
    return browser.new_context(service_workers="block")


def _open(ctx: BrowserContext, fake_drive, fake_oauth) -> Page:
    page = _wire(ctx.new_page(), fake_drive, fake_oauth)
    _load(page)
    return page


def _assert_old_build(page: Page):
    """The page runs the old build: its version.json, and the modules of its stage (`_old_stage`): the read-log module
    (`window.readingLog`) from stage 5 only, the cleanup module (`window.syncCleanup`) from stage 4, the doc hash
    (`docHashMatches`) from stage 2. The version alone does not tell the builds apart before the release that bumps it."""
    version = page.evaluate("() => fetch('/version.json', {cache: 'no-store'}).then((r) => r.json())")["version"]
    assert version == _old_version()
    stage = _old_stage()
    has_reading_log = page.evaluate("() => typeof window.readingLog") != "undefined"
    assert has_reading_log == (stage >= 5), "the page runs another build than OLD_APP_DIR"
    has_cleanup = page.evaluate("() => typeof window.syncCleanup") != "undefined"
    assert has_cleanup == (stage >= 4), "the page runs another build than OLD_APP_DIR"
    has_doc_hash = page.evaluate("() => typeof window.syncStoreV2.docHashMatches") == "function"
    assert has_doc_hash == (stage >= 2), "the page runs another build than OLD_APP_DIR"


def _legacy_bookmark_names(body) -> list[str]:
    bm = (body or {}).get("bookmarks") or {}
    return sorted(it["name"] for it in (bm.get("items") or {}).values() if it.get("type") == "bookmark")


def _wait_for(page: Page, ok, what: str, timeout_ms=10_000):
    waited = 0
    while not ok():
        assert waited < timeout_ms, what
        page.wait_for_timeout(100)
        waited += 100


def _non_get_on(fake_drive, file_id: str, since: int) -> list[tuple[str, str]]:
    return [(m, u) for m, u in fake_drive.requests[since:] if file_id in u and m != "GET"]


def _downloads_of(fake_drive, file_id: str, since: int) -> list[str]:
    return [u for m, u in fake_drive.requests[since:] if m == "GET" and f"/files/{file_id}?" in u and "alt=media" in u]


def test_old_device_edit_reaches_new_device(browser, fake_drive, fake_oauth):
    """앞 버전의 기기가 `sync.json`에 넣은 북마크는 새 버전의 기기에 보이고 그 기기의 북마크 파일로 올라간다. 앞 버전이 다시 고친
    것도 받는다. 새 버전은 `sync.json`을 읽기만 한다(ADR-081 §4, 2단계 계획 전체 제약)."""
    _needs_old_stage(1)
    fake_drive.reset()
    old_ctx, new_ctx = _context(browser), _context(browser)
    try:
        _run_old_app(old_ctx)   # old_ctx runs the old build until it closes
        old = _open(old_ctx, fake_drive, fake_oauth)
        _assert_old_build(old)
        _enable_sync(old)
        _wait_idle(old)
        _add_bookmark(old, "Old-Mark")
        _sync_now(old)
        assert fake_drive.names() == [SYNC_JSON], "the old build keeps one sync.json"
        assert _legacy_bookmark_names(fake_drive.body_named(SYNC_JSON)) == ["Old-Mark"]
        legacy = fake_drive.file_named(SYNC_JSON)
        assert legacy is not None

        new = _open(new_ctx, fake_drive, fake_oauth)
        new_writes: list[tuple[str, str]] = []
        new.on("request", lambda r: new_writes.append((r.method, r.url)) if r.method != "GET" and _is_google_api(r.url) else None)
        _enable_sync(new)
        new.wait_for_function("() => window.syncStoreV2.loadBookmarks().some((b) => b.name === 'Old-Mark')",
                              timeout=10_000)
        _wait_own(new, fake_drive, "bookmarks", lambda d: any(it.get("name") == "Old-Mark" for it in d["items"].values()))
        assert fake_drive.file_named(SYNC_JSON) == legacy, "the new build does not write sync.json"

        # 앞 버전의 기기가 북마크를 하나 더한다. 새 버전은 다음 동기화에서 받는다
        _add_bookmark(old, "Old-Second")
        _sync_now(old)
        edited = fake_drive.file_named(SYNC_JSON)
        assert edited is not None and edited["version"] != legacy["version"]
        _sync_now(new)
        assert sorted(_bookmark_names(new)) == ["Old-Mark", "Old-Second"]
        assert _own_bookmark_names(fake_drive, new) == ["Old-Mark", "Old-Second"]
        assert fake_drive.file_named(SYNC_JSON) == edited, "sync.json holds only what the old build wrote"
        assert fake_drive.names().count(SYNC_JSON) == 1
        assert new_writes, "the new build wrote its own files"
        assert [w for w in new_writes if legacy["id"] in w[1]] == [], "the new build never writes or deletes sync.json"
    finally:
        old_ctx.close()
        new_ctx.close()


# Two counted reads of 2026 (ADR-069 §2: [t in UTC seconds, bookId, chapter, seconds it took]). A fixed year keeps both in
# one reading-log file whatever the day the test runs.
_READ_KEPT = [calendar.timegm((2026, 6, 1, 9, 0, 0)), "gen", 1, 300]
_READ_DROPPED = [calendar.timegm((2026, 6, 2, 9, 0, 0)), "gen", 2, 240]

# Leaves a bookmark and a read out of the stored doc without a tombstone, as a build that loses them would. The merge
# keeps every log entry and a bookmark no tombstone hides, so only a copy elsewhere can bring them back.
_DROP_FROM_DOC = """([bookmarkId, read]) => {
    const doc = JSON.parse(localStorage.getItem('bible-bookmarks-v2'));
    delete doc.bookmarks.items[bookmarkId];
    doc.reading.log = doc.reading.log.filter((e) => JSON.stringify(e) !== JSON.stringify(read));
    localStorage.setItem('bible-bookmarks-v2', JSON.stringify(doc));
}"""


def _local_log(page: Page) -> list:
    return page.evaluate("() => window.syncStoreV2.loadReading().log || []")


def test_rollback_keeps_new_data(browser, fake_drive, fake_oauth):
    """새 버전에서 만든 북마크와 읽은 때의 기록은 앞 버전으로 되돌렸다 다시 올라와도 남는다(설계 「앞 버전으로 되돌린 뒤」, 2단계
    계획 해석 2).

    1. 새 버전이 북마크 둘과 읽은 기록 둘을 만들어 자기 파일에 올린다.
    2. 같은 저장소로 앞 버전을 연다. 그사이 문서에서 북마크 하나와 기록 한 건이 빠진다(앞 버전이 무엇을 빠뜨린 경우를 흉내 낸다).
       앞 버전은 동기화해 `sync.json`을 만들고, 북마크를 하나 더한다. `sync.json`에는 남은 북마크와 기록이 있고 빠진 것은 없다.
    3. 새 버전을 다시 연다. 문서가 새 버전이 마지막으로 저장한 것이 아니어서 문서 해시가 다르므로 파일에 대해 적어 둔 것을 버리고, 올리기 전에 자기 파일을
       받아 합친다. 빠진 북마크와 기록이 자기 파일에서 돌아오고 앞 버전의 북마크도 받는다. 자기 파일은 그 전보다 적게 담지 않는다.
       적어 둔 것을 믿으면 자기 파일을 받지 않고, 빠진 문서로 자기 파일을 덮어써 둘을 잃는다. 5단계부터 빠진 기록은 사용자
       자료 DB에 남아, 이 확인이 지키는 것은 북마크다."""
    _needs_old_stage(1)
    fake_drive.reset()
    ctx = _context(browser)
    try:
        # 1. 새 버전
        new = _open(ctx, fake_drive, fake_oauth)
        _enable_sync(new)
        _wait_idle(new)
        _add_bookmark(new, "Kept-Mark")
        dropped_id = _add_bookmark(new, "Dropped-Mark")
        new.evaluate("""(log) => {
            const s = window.syncStoreV2, r = s.loadReading();
            r.log = [...(r.log || []), ...log];
            s.saveReading(r);
        }""", [_READ_KEPT, _READ_DROPPED])
        _sync_now(new)
        me = _device_id(new)
        log_name = f"{PREFIX}reading-log-{me}-2026.json"
        bookmarks_name = _own_name(new, "bookmarks")
        assert _own_bookmark_names(fake_drive, new) == ["Dropped-Mark", "Kept-Mark"]
        assert fake_drive.body_named(log_name)["data"] == [_READ_KEPT, _READ_DROPPED]
        assert SYNC_JSON not in fake_drive.names()
        own_files = {n: fake_drive.file_named(n) for n in (bookmarks_name, log_name)}
        new.close()

        # 2. 앞 버전
        old_app = _run_old_app(ctx)
        blank = ctx.new_page()
        blank.goto(BASE_URL + _BLANK_PATH)
        blank.evaluate(_DROP_FROM_DOC, [dropped_id, _READ_DROPPED])
        blank.close()

        old = _open(ctx, fake_drive, fake_oauth)
        _assert_old_build(old)
        _wait_for(old, lambda: SYNC_JSON in fake_drive.names(), "the old build syncs when it opens")
        _wait_idle(old)
        _add_bookmark(old, "Old-Mark")
        _sync_now(old)
        legacy = fake_drive.body_named(SYNC_JSON)
        assert _legacy_bookmark_names(legacy) == ["Kept-Mark", "Old-Mark"]
        assert legacy["reading"]["log"] == [_READ_KEPT], "sync.json holds the kept read and not the dropped one"
        assert {n: fake_drive.file_named(n) for n in own_files} == own_files, "the old build leaves the new files"
        old.close()
        ctx.unroute("**/*", old_app)
        legacy_file = fake_drive.file_named(SYNC_JSON)

        # 3. 새 버전을 다시 연다
        since = len(fake_drive.requests)
        new = _open(ctx, fake_drive, fake_oauth)
        # 앞 버전의 북마크는 sync.json으로 온다. 그것이 자기 파일에 올라간 뒤(그 사이클이 끝난 뒤)를 본다
        new.wait_for_function("() => window.syncStoreV2.loadBookmarks().some((b) => b.name === 'Old-Mark')",
                              timeout=15_000)
        _wait_own(new, fake_drive, "bookmarks", lambda d: any(it.get("name") == "Old-Mark" for it in d["items"].values()))
        assert _own_bookmark_names(fake_drive, new) == ["Dropped-Mark", "Kept-Mark", "Old-Mark"]
        assert fake_drive.body_named(log_name)["data"] == [_READ_KEPT, _READ_DROPPED], "the read stays in its file"
        assert sorted(_bookmark_names(new)) == ["Dropped-Mark", "Kept-Mark", "Old-Mark"]
        # 5단계부터 기기의 모든 건은 사용자 자료 DB에 있다(5단계 계획 해석 1)
        assert sorted(map(tuple, _read_log(new)["db"])) == sorted(map(tuple, [_READ_KEPT, _READ_DROPPED]))
        for name, meta in own_files.items():
            assert _downloads_of(fake_drive, meta["id"], since), f"{name}: the own file is read again before uploading"
        assert fake_drive.file_named(SYNC_JSON) == legacy_file, "sync.json stays as the old build wrote it"
        assert _non_get_on(fake_drive, legacy_file["id"], since) == []
    finally:
        ctx.close()


# A third device that last synced before the 91 days: its bookmark file and its device info file.
_GONE_DEVICE = "00000000-0000-4000-8000-0000000000cc"


def test_stage2_device_uploads_once_after_a_cleaning(browser, fake_drive, fake_oauth):
    """새 버전이 91일 동안 동기화하지 않은 기기의 파일을 지우면, 앞 버전(2단계)의 기기는 다음 동기화에서 그 파일이 사라진 것을 보고
    그 기능의 자기 파일을 한 번 올린다. 그다음 동기화는 아무것도 올리지 않는다. 사라진 기기의 북마크는 두 기기의 화면과 파일에
    남는다(4단계 계획 해석 10, 18).

    1. 사라질 기기의 파일을 드라이브의 시각으로 91일 전에 둔다.
    2. 앞 버전의 기기가 연결해 그 북마크를 받고 자기 북마크를 더한다. 그 기기의 파일이 드라이브의 지금 시각을 정한다.
    3. 새 버전의 기기가 연결한다. 처음 연결한 사이클도 보통 사이클이라, 그 기기의 북마크를 자기 파일에 올리고 파일을 지운다
       (해석 1). 알리지 않는다.
    4. 앞 버전의 기기가 두 번 동기화한다."""
    _needs_old_stage(2)
    fake_drive.reset()
    gone_mark = {"id": "bm-gone", "type": "bookmark", "name": "Gone-Mark", "label": "Gone-Mark",
                 "bookId": "gen", "chapter": 1, "vref": "gen 1:1", "verseSpec": "1",
                 "parentId": None, "_order": 0, "_u": 1_765_000_000_000}
    fake_drive.put(f"{PREFIX}bookmarks-{_GONE_DEVICE}.json",
                   _wrapped(_GONE_DEVICE, {"items": {"bm-gone": gone_mark}, "tombstones": {}}))
    fake_drive.put(f"{PREFIX}device-{_GONE_DEVICE}.json", _wrapped(_GONE_DEVICE, {
        "platform": {"os": "android", "browser": "chrome", "standalone": True},
        "firstConnected": "2026-09-01", "appVersion": "2.3.21"}))
    gone_files = sorted(n for n in fake_drive.names() if _GONE_DEVICE in n)
    fake_drive.advance(_NINETY_ONE_DAYS)
    old_ctx, new_ctx = _context(browser), _context(browser)
    try:
        # 2. 앞 버전
        _run_old_app(old_ctx)
        old = _open(old_ctx, fake_drive, fake_oauth)
        _assert_old_build(old)
        _enable_sync(old)
        _wait_idle(old)
        old.wait_for_function("() => window.syncStoreV2.loadBookmarks().some((b) => b.name === 'Gone-Mark')",
                              timeout=10_000)
        _add_shown_bookmark(old, "Old-Mark")
        _sync_now(old)
        assert _own_bookmark_names(fake_drive, old) == ["Gone-Mark", "Old-Mark"]
        old_me = _device_id(old)

        # 3. 새 버전. 로그인하며 페이지를 다시 여므로 스낵바는 페이지를 열 때부터 모은다
        assert sorted(n for n in fake_drive.names() if _GONE_DEVICE in n) == gone_files
        new_ctx.add_init_script(f"document.addEventListener('DOMContentLoaded', {RECORD_SNACKBARS})")
        new = _open(new_ctx, fake_drive, fake_oauth)
        _enable_sync(new)
        _wait_idle(new)
        new.wait_for_function("() => window.syncStoreV2.loadBookmarks().some((b) => b.name === 'Old-Mark')",
                              timeout=10_000)
        _wait_for(new, lambda: not any(_GONE_DEVICE in n for n in fake_drive.names()), "the gone device's files are deleted")
        _wait_idle(new)
        assert _own_bookmark_names(fake_drive, new) == ["Gone-Mark", "Old-Mark"]
        new.wait_for_timeout(500)
        assert new.evaluate("() => window.__snackbars") == []

        # 4. 앞 버전이 사라진 파일을 보고 자기 북마크 파일을 한 번 올린다
        old_own = {n: fake_drive.file_named(n) for n in fake_drive.names() if old_me in n}
        writes: list[tuple[str, str]] = []
        old.on("request", lambda r: writes.append((r.method, r.url)) if r.method != "GET" and _is_google_api(r.url) else None)
        _sync_now(old)
        assert writes, "the old build uploads again what the deleted file held"
        assert len(writes) == len(set(writes)), f"each file once: {writes}"
        written_ids = {u.split("/files/")[1].split("?")[0] for _, u in writes if "/files/" in u}
        assert written_ids <= {m["id"] for m in old_own.values()}, f"only its own files: {writes}"
        # A create (POST …/files?…) has no /files/<id>, so written_ids leaves it out.
        assert [u for m, u in writes if m == "POST"] == [], f"none made anew: {writes}"
        assert old_own[_own_name(old, "bookmarks", old_me)]["id"] in written_ids
        assert [m for m, _ in writes if m == "DELETE"] == []
        writes.clear()
        _sync_now(old)
        assert writes == [], "once"

        assert sorted(_bookmark_names(old)) == ["Gone-Mark", "Old-Mark"]
        assert _own_bookmark_names(fake_drive, old) == ["Gone-Mark", "Old-Mark"]
        _sync_now(new)
        assert sorted(_bookmark_names(new)) == ["Gone-Mark", "Old-Mark"]
        assert fake_drive.bookmarks_seen() == ["Gone-Mark", "Old-Mark"]
        assert sorted(n for n in fake_drive.names() if old_me in n) == sorted(old_own), "the old build's files stay"
    finally:
        old_ctx.close()
        new_ctx.close()


# ── 5단계: 읽은 때의 기록을 사용자 자료 DB로 옮긴 새 버전 ──────────────────────────

_THIS_ORIGIN = re.compile("^" + re.escape(BASE_URL) + r"(/|$)")


def _open_new_beside(ctx: BrowserContext, fake_drive, fake_oauth) -> Page:
    """A page of this build in a context whose route runs the old build (`_run_old_app`). The page's own route sends this
    origin's requests on to the server; a page's routes are used before the context's (checked with Playwright 1.60,
    2026-12-16). It is set before `_wire`, whose later routes come first for the token endpoint and Google."""
    page = ctx.new_page()
    page.route(_THIS_ORIGIN, lambda route: route.continue_())
    _wire(page, fake_drive, fake_oauth)
    _load(page)
    assert page.evaluate("() => typeof window.readingLog") == "object", "the page runs this build"
    return page


def _downloaded_names(fake_drive, since: int) -> set[str]:
    """Names of the files downloaded after `since` (their names now: the app never renames a file)."""
    by_id = {}
    for name in fake_drive.names():
        meta = fake_drive.file_named(name)
        if meta:
            by_id[meta["id"]] = name
    ids = {u.split("/files/")[1].split("?")[0] for m, u in fake_drive.requests[since:]
           if m == "GET" and "alt=media" in u and "/files/" in u}
    return {by_id.get(i, i) for i in ids}


def test_update_moves_the_log_and_reads_only_log_files_again(browser, fake_drive, fake_oauth):
    """앞 버전이 읽은 때의 기록을 옛 필드에 두고 자기 해 파일에 올린 뒤 새 버전으로 열면, 첫 사이클이 옛 필드의 건을 사용자 자료 DB에
    넣는다. 파일 기록에 DB 식별자가 없어(`v: 1`) 읽은 때의 기록 파일과 `sync.json`에 대해 적어 둔 것만 버리고 다시 받는다. 북마크와
    진도 같은 다른 기능의 파일은 다시 받지 않는다. 옛 필드는 그대로 남는다(5단계 계획 해석 1, 3, 6, 9). 다시 받는 것은 한 번이다."""
    _needs_old_stage_before_db()
    fake_drive.reset()
    ctx = _context(browser)
    try:
        old_app = _run_old_app(ctx)
        old = _open(ctx, fake_drive, fake_oauth)
        _assert_old_build(old)
        _enable_sync(old)
        _wait_idle(old)
        _add_bookmark(old, "Old-Mark")
        old.evaluate("""(log) => {
            const s = window.syncStoreV2, r = s.loadReading();
            r.log = [...(r.log || []), ...log];
            s.saveReading(r);
        }""", [_READ_KEPT, _READ_DROPPED])
        _sync_now(old)
        me = _device_id(old)
        log_name = f"{PREFIX}reading-log-{me}-2026.json"
        assert fake_drive.body_named(log_name)["data"] == [_READ_KEPT, _READ_DROPPED]
        assert _own_bookmark_names(fake_drive, old) == ["Old-Mark"]
        old.close()
        ctx.unroute("**/*", old_app)

        since = len(fake_drive.requests)
        new = _open(ctx, fake_drive, fake_oauth)
        _sync_now(new)
        log = _read_log(new)
        assert sorted(map(tuple, log["db"])) == sorted(map(tuple, [_READ_KEPT, _READ_DROPPED])), log
        assert log["field"] == [_READ_KEPT, _READ_DROPPED], "the old field stays"
        downloaded = _downloaded_names(fake_drive, since)
        assert log_name in downloaded, "the own read-log file is read again"
        assert {n for n in downloaded if "-reading-log-" not in n and n != SYNC_JSON} == set(), downloaded
        assert fake_drive.body_named(log_name)["data"] == [_READ_KEPT, _READ_DROPPED]
        assert sorted(_bookmark_names(new)) == ["Old-Mark"]

        again = len(fake_drive.requests)
        _sync_now(new)
        assert _downloaded_names(fake_drive, again) == set(), "read again once"
    finally:
        ctx.close()


def test_rollback_after_the_log_moved_keeps_new_reads(browser, fake_drive, fake_oauth):
    """새 버전에서 센 건(사용자 자료 DB에만 있다)을 올린 뒤 앞 버전을 열면, 앞 버전은 문서 해시의 표기(`s5:`)가 달라 파일 기록을
    지우고 자기 해 파일을 받아 옛 필드에 합친 뒤 올린다. 그 파일에 새 버전의 건이 남고, 앞 버전이 센 건도 더해진다. 다시 새 버전으로
    열면 DB에 모든 건이 있다(5단계 계획 해석 8, 9). 앞 버전이 적어 둔 체크섬을 믿으면 옛 필드로 자기 파일을 덮어써 새 건을 잃는다."""
    _needs_old_stage_before_db()
    fake_drive.reset()
    ctx = _context(browser)
    try:
        # 1. 새 버전
        new = _open(ctx, fake_drive, fake_oauth)
        _enable_sync(new)
        _wait_idle(new)
        _open_chapter(new, "/gen/24")
        new_read = _count_heard(new, "/gen/25")
        _wait_moved(new, [new_read])
        me = _device_id(new)
        log_name = _log_name(me, new_read)
        _wait_file(new, fake_drive, log_name, _same_entries(new_read))
        log_id = fake_drive.file_named(log_name)["id"]
        new.close()

        # 2. 앞 버전
        old_app = _run_old_app(ctx)
        since = len(fake_drive.requests)
        old = _open(ctx, fake_drive, fake_oauth)
        _assert_old_build(old)
        _wait_for(old, lambda: new_read in _local_log(old), "the old build merges the own file into its old field")
        _wait_idle(old)
        _sync_now(old)
        downloaded = _first_request(fake_drive, since, log_id, upload=False)
        uploaded = _first_request(fake_drive, since, log_id, upload=True)
        assert downloaded is not None and (uploaded is None or downloaded < uploaded), fake_drive.requests[since:]
        assert fake_drive.body_named(log_name)["data"] == [new_read], "the new read stays in its file"
        _open_chapter(old, "/gen/24")
        old_read = _count_heard(old, "/gen/26")
        _wait_file(old, fake_drive, _log_name(me, old_read), lambda d: old_read in d)
        assert sorted(map(tuple, fake_drive.body_named(log_name)["data"])) == sorted(map(tuple, [new_read, old_read]))
        old.close()
        ctx.unroute("**/*", old_app)

        # 3. 새 버전을 다시 연다
        new = _open(ctx, fake_drive, fake_oauth)
        _sync_now(new)
        assert sorted(map(tuple, _read_log(new)["db"])) == sorted(map(tuple, [new_read, old_read]))
        assert sorted(map(tuple, fake_drive.body_named(log_name)["data"])) == sorted(map(tuple, [new_read, old_read]))
    finally:
        ctx.close()


def test_old_tab_beside_a_new_tab_keeps_new_reads(browser, fake_drive, fake_oauth):
    """한 기기에 앞 버전 탭과 새 버전 탭이 함께 열려 있다. 새 버전 탭이 센 건(사용자 자료 DB에만 있다)은 앞 버전 탭이 장을 세어
    자기 해 파일을 올린 뒤에도 그 파일에 남는다. 새 버전이 파일 기록을 `v: 2`로 적으므로 앞 버전은 그 기록을 빈 기록으로 읽고, 자기 파일까지 받아
    옛 필드에 합친 뒤 올린다. 새 버전은 앞 버전이 적은 `v: 1` 기록에 DB 식별자가 없어 읽은 때의 기록 파일을 다시 받는다(5단계 계획
    해석 6, 8). 앞 버전이 새 버전의 기록을 믿으면 옛 필드로 만든 파일로 자기 파일을 덮어써 DB에만 있는 건이 드라이브에서 빠진다."""
    _needs_old_stage_before_db()
    fake_drive.reset()
    ctx = _context(browser)
    try:
        _run_old_app(ctx)
        new = _open_new_beside(ctx, fake_drive, fake_oauth)
        _enable_sync(new)
        _wait_idle(new)
        old = _open(ctx, fake_drive, fake_oauth)
        _assert_old_build(old)
        _wait_idle(old)
        _sync_now(old)   # the old tab notes its v 1 record

        _open_chapter(new, "/gen/24")
        new_read = _count_heard(new, "/gen/25")
        me = _device_id(new)
        log_name = _log_name(me, new_read)
        _wait_file(new, fake_drive, log_name, lambda d: new_read in d)
        _wait_moved(new, [new_read])
        assert new_read not in _local_log(old), "only the DB holds the new read"

        # 앞 버전 탭도 장을 센다. 그 건으로 자기 해 파일을 올려야 하므로, 기록을 믿으면 옛 필드로 만든 파일이 새 건을 지운다
        _open_chapter(old, "/gen/24")
        old_read = _count_heard(old, "/gen/26")
        assert _log_name(me, old_read) == log_name
        _wait_file(old, fake_drive, log_name, lambda d: old_read in d)
        both = sorted(map(tuple, [new_read, old_read]))
        assert sorted(map(tuple, fake_drive.body_named(log_name)["data"])) == both, "the old tab keeps the new read"
        assert new_read in _local_log(old), "the old tab read the own file into its old field"
        _sync_now(new)
        _sync_now(old)
        assert sorted(map(tuple, fake_drive.body_named(log_name)["data"])) == both
        assert sorted(map(tuple, _read_log(new)["db"])) == both
    finally:
        ctx.close()
