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
# 서비스 워커의 등록을 붙잡아 둔다. `window.__register()`가 놓는다
HOLD_REGISTER = """
const register = ServiceWorkerContainer.prototype.register;
ServiceWorkerContainer.prototype.register = function (...args) {
  return new Promise((resolve) => { window.__register = () => resolve(register.apply(this, args)); });
};"""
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


def test_a_page_read_after_many_requests_is_kept(browser):
    """느린 네트워크에서 서비스 워커가 늦게 맡으면 그사이 받은 파일이 많다. 브라우저의 요청 기록은 기본 250개에서 멈추므로, 한도를 늘리지 않으면
    그 뒤에 본 장이 캐시에서 빠진다. 등록을 붙잡아 두고 요청을 250개 넘게 보낸 뒤 장을 받는다."""
    ctx = _first_visit(browser)
    ctx.add_init_script(HOLD_REGISTER)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/john/3")
        page.wait_for_function("() => typeof window.__register === 'function'")
        page.evaluate("""async () => {
          for (let i = 0; i < 260; i++) await (await fetch('/version.json?n=' + i)).text();
          await (await fetch('/data/bible/gen-7.json')).text();
          window.__register();
        }""")
        page.wait_for_function(CONTROLLED, timeout=30_000)
        wait_until_async(page, IN_DATA_CACHE, "/data/bible/gen-7.json")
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


@needs_font_file
def test_a_font_given_up_before_the_worker_came_is_not_kept(browser):
    """서비스 워커가 맡기 전에 골랐다가 다른 글꼴로 바꾼 글꼴의 파일(많게는 몇 MB)은 캐시에 두지 않는다. 고른 글꼴의 파일만 둔다."""
    ctx = _first_visit(browser)
    ctx.add_init_script(HOLD_REGISTER)
    _serve_fonts(ctx)
    page = ctx.new_page()
    kept = "async (name) => (await (await caches.open('fonts')).keys()).filter((r) => r.url.includes(name)).length"
    loaded = "(family) => { const f = [...document.fonts].filter((f) => f.family.replaceAll('\"', '') === family); return f.length > 0 && f.every((x) => x.status === 'loaded'); }"
    try:
        page.goto(f"{BASE}/settings")
        page.wait_for_function("() => typeof window.__register === 'function'")
        for font, family in (("pretendard", "Pretendard"), ("suit", "SUIT")):
            page.get_by_label("화면 글꼴", exact=True).select_option(font)
            page.wait_for_function(loaded, arg=family)
        page.evaluate("() => window.__register()")
        page.wait_for_function(CONTROLLED, timeout=30_000)
        wait_until_async(page, kept, "SUIT")
        page.wait_for_timeout(1_000)   # 함께 알린 파일을 모두 받을 시간
        assert page.evaluate(kept, "pretendard") == 0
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


def test_a_page_taken_before_the_app_runs_is_not_reloaded(browser):
    """서비스 워커가 설치되는 동안 연 다른 탭(이나 새로 고친 화면)은 app.js가 실행되기 전에 첫 서비스 워커가 맡을 수 있다. 그때도 같은 빌드면
    다시 불러오지 않는다."""
    ctx = _first_visit(browser)
    ctx.add_init_script(HOLD_REGISTER)
    first, second = ctx.new_page(), ctx.new_page()
    held = []
    try:
        first.goto(f"{BASE}/john/3")
        first.wait_for_function("() => typeof window.__register === 'function'")
        second.route("**/js/app.js", lambda route: held.append(route))
        second.goto(f"{BASE}/john/4", wait_until="commit")
        for _ in range(100):
            if held:
                break
            second.wait_for_timeout(50)
        assert held, "app.js를 요청하지 않았다"
        first.evaluate("() => window.__register()")
        second.wait_for_function("() => window.swSwitchedBeforeApp === true", timeout=30_000)
        held[0].continue_()
        second.wait_for_selector("article.chapter-text .verse")
        wait_until_async(second, IN_DATA_CACHE, "/data/bible/john-4.json")
        second.wait_for_timeout(2_000)
        assert second.evaluate(LOADS) == 1
    finally:
        ctx.close()


# 첫 스크립트(pre-fetch.js)가 읽은 뒤부터 `controller`가 있는 화면. 워커는 저장소의 빌드라고 답한다
TAKEN_BEFORE_THE_EVENT = """
const worker = { postMessage(msg, ports) {
  if (msg.type === 'GET_VERSION') fetch('/version.json').then((r) => r.json()).then((v) => ports[0].postMessage({ version: v.version, app: '', build: 0 }));
} };
Object.defineProperty(navigator.serviceWorker, 'controller', { configurable: true, get() { return window.pageBuildPromise ? worker : null; } });
navigator.serviceWorker.register = async () => ({ waiting: null, installing: null, active: {}, addEventListener() {}, update: async () => {} });
"""


def test_a_takeover_whose_event_comes_after_the_app_runs_is_not_an_update(browser):
    """`controllerchange`는 `controller`가 바뀐 뒤 따로 온다. 그 사이에 app.js가 실행돼도 첫 서비스 워커가 맡은 것으로 보고, 같은 빌드면 다시
    불러오지 않는다. 그 사이는 짧아 진짜 서비스 워커로는 만들 수 없으므로 흉내 낸다."""
    ctx = _first_visit(browser)
    ctx.add_init_script(TAKEN_BEFORE_THE_EVENT)
    page = ctx.new_page()
    try:
        _open_chapter(page)
        page.wait_for_function("() => typeof window.checkForUpdates === 'function'")
        page.evaluate("() => navigator.serviceWorker.dispatchEvent(new Event('controllerchange'))")
        page.wait_for_timeout(2_000)
        assert page.evaluate(LOADS) == 1
    finally:
        ctx.close()


def test_the_startup_report_tells_a_first_visit(browser):
    """진단 정보의 시작 시간은 서비스 워커가 있었는지와 함께 읽는다. 첫 방문은 나중에 서비스 워커가 맡아도 「없음」이고, 다시 열면 「있음」이다."""
    ctx = _first_visit(browser)
    page = ctx.new_page()

    def start_line():
        page.wait_for_function(CONTROLLED, timeout=30_000)
        page.get_by_role("button", name="진단 정보 보내기", exact=True).click()
        page.wait_for_selector("#diag-modal:not([hidden])")
        return next(line for line in page.locator("#diag-modal-preview").input_value().splitlines() if line.startswith("시작: "))
    try:
        page.goto(f"{BASE}/settings")
        assert start_line().endswith(", 서비스 워커 없음")
        page.goto(f"{BASE}/settings")
        assert start_line().endswith(", 서비스 워커 있음")
    finally:
        ctx.close()
