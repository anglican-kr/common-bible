"""E2E: 첫 방문에 서비스 워커가 화면을 맡을 때(ADR-067 §4).

첫 방문에는 서비스 워커가 없다. 앱이 등록한 워커는 설치를 마치면 열려 있는 화면을 맡는다(`clients.claim()`). 워커가 화면과 같은 빌드면 화면을
다시 불러오지 않고, 그 전에 화면이 받은 데이터를 워커가 캐시에 둔다(`KEEP_LOADED`). 다른 빌드면 다시 불러온다.

진짜 서비스 워커를 쓴다(`service_workers="allow"`). 화면의 요청은 `route`가 바꿀 수 있고 워커의 요청은 그러지 못하므로, 화면이 받는
`/version.json`만 바꾸면 받는 사이에 새 빌드가 배포된 것이 된다."""

from .conftest import IPHONE_UA, MOBILE_VIEWPORT, wait_until_async
from .test_fonts import _serve_fonts, needs_font_file

BASE = "http://localhost:8080"
CONTROLLED = "() => !!navigator.serviceWorker.controller"
# 이 화면을 불러온 횟수. 다시 불러왔는지 본다
COUNT_LOADS = "sessionStorage.setItem('__loads', String(+(sessionStorage.getItem('__loads') || 0) + 1));"
LOADS = "() => Number(sessionStorage.getItem('__loads'))"
IN_DATA_CACHE = "async (path) => !!(await (await caches.open('data')).match(path))"


def _first_visit(browser, **kwargs):
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA, service_workers="allow", **kwargs)
    ctx.add_init_script(COUNT_LOADS)
    return ctx


def _open_chapter(page, path="/john/3"):
    page.goto(BASE + path)
    page.wait_for_selector("article.chapter-text .verse")
    page.wait_for_function(CONTROLLED, timeout=30_000)


def test_the_first_worker_takes_the_page_without_a_reload(browser):
    """처음 연 사람에게 런치 스크린이 두 번 나오지 않게 한다. 다시 불러오지 않아도 첫 방문에 본 장이 오프라인에서 열린다. 방문도 한 번만 세어,
    두 번째 방문부터 여는 설치 안내(ADR-008)가 첫 방문에 열리지 않는다."""
    ctx = _first_visit(browser)
    page = ctx.new_page()
    try:
        _open_chapter(page)
        # 서비스 워커가 맡기 전에 받은 장과, 네트워크를 먼저 쓰고 사본을 남기는 데이터 버전 파일
        for path in ("/data/bible/john-3.json", "/data/data-version.json"):
            wait_until_async(page, IN_DATA_CACHE, path)
        page.wait_for_timeout(2_000)   # 버전을 묻는 시간의 한도(1.5초)가 지나도 다시 불러오지 않는다
        assert page.evaluate(LOADS) == 1
        assert page.evaluate("() => JSON.parse(localStorage.getItem('bible-install-nudge')).visits") == 1
        assert page.locator("#install-modal").is_hidden()
        ctx.set_offline(True)
        page.reload()
        page.wait_for_selector("article.chapter-text .verse")
    finally:
        ctx.close()


def test_the_search_index_read_on_the_first_visit_is_kept(browser):
    """검색 색인은 검색 워커가 받아 화면의 요청 기록에 없다. 첫 방문에 검색했으면 그 색인도 캐시에 둔다."""
    ctx = _first_visit(browser)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/search?q=%EC%82%AC%EB%9E%91")
        page.wait_for_function(CONTROLLED, timeout=30_000)
        for name in ("search-nt.json", "search-ot.json", "search-dc.json", "search-lit.json", "lectionary/search-lectionary.json"):
            wait_until_async(page, IN_DATA_CACHE, f"/data/{name}", timeout=15_000)
        assert page.evaluate(LOADS) == 1
    finally:
        ctx.close()


@needs_font_file
def test_the_font_files_read_on_the_first_visit_are_kept(browser):
    """「캐시 초기화」 뒤처럼 고른 글꼴이 남은 채 서비스 워커 없이 열면, 그때 받은 파일 글꼴도 캐시에 둔다. 오프라인에서는 굵기를 모두 받아 둔
    글꼴만 쓴다(ADR-101 §4)."""
    ctx = _first_visit(browser)
    ctx.add_init_script("localStorage.setItem('bible-ui-font', 'pretendard');")
    _serve_fonts(ctx)
    page = ctx.new_page()
    try:
        _open_chapter(page)
        wait_until_async(page, """async () => { const c = await caches.open('fonts');
          return (await c.keys()).filter((r) => r.url.includes('pretendard')).length === 4; }""")
        assert page.evaluate(LOADS) == 1
    finally:
        ctx.close()


def test_a_newer_worker_still_reloads_the_first_visit(browser):
    """화면을 받는 사이에 새 빌드가 배포됐으면 다시 불러온다. 그대로 두면 옛 화면이 나중에 불러오는 모듈을 새 빌드에서 받는다."""
    ctx = _first_visit(browser)
    ctx.route("**/version.json", lambda route: route.fulfill(json={"version": "0.0.1", "data_formats": [1]}))
    page = ctx.new_page()
    try:
        _open_chapter(page)
        page.wait_for_function(f"() => ({LOADS})() === 2", timeout=10_000)
        page.wait_for_selector("article.chapter-text .verse")
        # 사용자가 방금 연 화면이라 업데이트로 다시 연 화면이 아니다
        assert page.evaluate("() => window.tabHistory.reopenedForUpdate()") is False
        page.wait_for_timeout(2_000)
        assert page.evaluate(LOADS) == 2, "서비스 워커가 맡은 화면이라 더 불러오지 않는다"
    finally:
        ctx.close()


def test_a_switch_after_the_first_takeover_is_an_update(browser):
    """다시 불러오지 않고 이어 쓰는 화면에서 그다음에 서비스 워커가 바뀌면 업데이트다."""
    ctx = _first_visit(browser)
    page = ctx.new_page()
    try:
        _open_chapter(page)
        wait_until_async(page, IN_DATA_CACHE, "/data/bible/john-3.json")
        with page.expect_navigation():
            page.evaluate("() => navigator.serviceWorker.dispatchEvent(new Event('controllerchange'))")
        page.wait_for_selector("article.chapter-text .verse")
        assert page.evaluate("() => window.tabHistory.reopenedForUpdate()") is True
    finally:
        ctx.close()
