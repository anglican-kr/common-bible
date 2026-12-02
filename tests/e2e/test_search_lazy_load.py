"""E2E: 검색 모듈의 지연 로드 (ADR-067).

검색 화면, 상단 바 검색 칸의 처리, ?hl= 강조를 맡는 js/app/search.js는 index.html에 태그가 없다. routing.js가 필요할 때
import()로 불러온다. 유닛(tests/unit/sw.test.js)은 부팅 그래프와 오프라인 목록의 글자만 본다. 요청이 실제로 언제 나가는지,
받기 전에 누른 검색이 어떻게 되는지, 받지 못했을 때 어떤 화면이 되는지는 여기서 본다.

  ① 작은 화면의 성서 화면(성서 목록, 장, 장 사이 이동)은 search.js를 요청하지 않는다. 검색 탭을 처음 누를 때 한 번 받는다
  ② 큰 화면은 첫 화면을 그린 뒤 받는다. 받기 전에 상단 바 검색 칸에서 확정한 검색은 받은 뒤 그대로 실행된다
  ③ ?hl=로 연 장은 받은 뒤 그려 검색어를 강조한다
  ④ 받지 못하면 검색 화면의 실패 화면(「다시 불러오기」)이고, 누르면 새로 고쳐 열린다
  ⑤ 늦게 도착한 모듈은 그사이 연 화면을 덮지 않는다

서비스 워커는 막는다. 설치가 SHELL_FILES(search.js 포함)를 미리 받아 요청 기록을 흐리고, page.route는 서비스 워커가
처리한 요청을 가로채지 못한다. 실데이터(data/ 서브모듈)가 필요하다.
"""
import urllib.parse

from .conftest import CLEAR_APP_STORAGE, IPHONE_UA, MOBILE_VIEWPORT

BASE = "http://localhost:8080"
SEARCH = "/js/app/search.js"
DESKTOP_VIEWPORT = {"width": 1280, "height": 800}


def _context(browser, mobile=False):
    opts = {"service_workers": "block"}
    if mobile:
        opts.update(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA)
    else:
        opts.update(viewport=DESKTOP_VIEWPORT)
    ctx = browser.new_context(**opts)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    return ctx


def _record_search_requests(page):
    seen = []

    def on_request(request):
        if urllib.parse.urlparse(request.url).path == SEARCH:
            seen.append(request.url)

    page.on("request", on_request)
    return seen


def _hold_search(page):
    """search.js 요청을 붙잡는다. 돌려준 함수를 부르면 붙잡은 요청을 그대로 보낸다."""
    held = []
    page.route(f"**{SEARCH}", lambda route: held.append(route))

    def release():
        for _ in range(100):
            if held:
                break
            page.wait_for_timeout(50)
        assert held, "search.js 요청이 나가지 않았다"
        for route in held:
            route.continue_()

    return held, release


# ── ① 작은 화면 ──

def test_small_layout_loads_search_only_for_the_search_tab(browser):
    """작은 화면에서는 성서 목록, 장, 장 사이 이동에 search.js를 요청하지 않는다. 검색 탭을 처음 누르면 한 번 받고, 다른 화면에
    갔다가 다시 와도 다시 받지 않는다."""
    ctx = _context(browser, mobile=True)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    try:
        seen = _record_search_requests(page)
        page.goto(BASE)
        page.wait_for_selector(".book-list", timeout=20_000)
        page.goto(f"{BASE}/john/3")
        page.wait_for_selector("article.chapter-text .verse", timeout=20_000)
        page.evaluate("() => window.navigate('/john/4')")
        page.wait_for_function(
            "() => location.pathname === '/john/4' && !!document.querySelector('article.chapter-text .verse')")
        page.wait_for_timeout(1500)   # 첫 화면 뒤의 idle 단계까지 지나도
        page.wait_for_load_state("networkidle")
        assert seen == [], seen
        page.locator("#tab-search").click()
        page.wait_for_selector("#search-inpage-input", timeout=20_000)
        assert len(seen) == 1, seen
        page.evaluate("() => window.navigate('/gen/1')")
        page.wait_for_selector("article.chapter-text .verse", timeout=20_000)
        page.locator("#tab-search").click()
        page.wait_for_selector("#search-inpage-input", timeout=20_000)
        page.fill("#search-inpage-input", "사랑")
        page.press("#search-inpage-input", "Enter")
        page.wait_for_selector(".search-result-item", timeout=20_000)
        page.wait_for_load_state("networkidle")
        assert len(seen) == 1, seen
        assert errors == [], errors
    finally:
        ctx.close()


# ── ② 큰 화면 ──

def test_large_layout_loads_search_after_the_first_screen(browser):
    """큰 화면은 상단 바에 검색 칸이 늘 있어, 첫 화면을 그린 뒤(idle) 누르지 않아도 search.js를 받는다."""
    ctx = _context(browser)
    page = ctx.new_page()
    try:
        seen = _record_search_requests(page)
        page.goto(f"{BASE}/gen/1")
        page.wait_for_selector("article.chapter-text .verse", timeout=20_000)
        page.wait_for_function("() => typeof window.commitTopSearch === 'function'", timeout=20_000)
        assert len(seen) == 1, seen
    finally:
        ctx.close()


def test_header_search_confirmed_before_the_module_runs(browser):
    """search.js가 오기 전에 상단 바 검색 칸에 쳐서 확정한 검색은 버려지지 않는다. 모듈이 오면 그 검색어로 검색 결과가 열리고,
    최근 검색에 한 줄 남는다. 친 `in:요한`은 별칭 표를 기다려 고른 책이 된다."""
    ctx = _context(browser)
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    try:
        held, release = _hold_search(page)
        page.goto(f"{BASE}/gen/1")
        page.wait_for_selector("article.chapter-text .verse", timeout=20_000)
        page.fill("#search-input", "사랑 in:요한")
        page.press("#search-input", "Enter")
        page.wait_for_timeout(300)
        assert page.evaluate("() => location.pathname") == "/gen/1"   # 아직 모듈이 없다
        release()
        page.wait_for_selector(".search-result-item", timeout=20_000)
        assert page.evaluate("() => location.pathname + location.search") == "/search?q=" + urllib.parse.quote("사랑") + "&in=john"
        assert page.input_value("#search-input") == "사랑"
        history = page.evaluate("() => JSON.parse(localStorage.getItem('bible-search-history') || '[]')")
        assert len(history) == 1, history
        assert errors == [], errors
    finally:
        ctx.close()


# ── ③ ?hl= ──

def test_highlight_link_waits_for_the_highlighter(browser):
    """검색 결과가 여는 ?hl= 장을 바로 열면(작은 화면, 모듈 없이 시작) 모듈을 받은 뒤 그려 검색어를 강조한다."""
    ctx = _context(browser, mobile=True)
    page = ctx.new_page()
    try:
        seen = _record_search_requests(page)
        page.goto(f"{BASE}/gen/1?hl=" + urllib.parse.quote("빛"))
        page.wait_for_selector("article.chapter-text .verse", timeout=20_000)
        assert page.locator("article.chapter-text mark.search-highlight").count() > 0
        assert len(seen) == 1, seen
    finally:
        ctx.close()


# ── ④ 받지 못했을 때 ──

def test_search_module_failure_shows_reload_that_recovers(browser):
    """search.js를 받지 못하면 검색 화면의 실패 화면이다. 제목은 그 검색의 것이고 앞 화면(요한 3장)의 머리가 남지 않는다.
    「다시 불러오기」를 누르면 새로 고쳐 검색 결과가 열린다."""
    ctx = _context(browser, mobile=True)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/john/3")
        page.wait_for_selector("article.chapter-text .verse", timeout=20_000)
        page.route(f"**{SEARCH}", lambda route: route.abort())
        page.evaluate("() => window.navigate('/search?q=' + encodeURIComponent('사랑'))")
        page.wait_for_selector("#app .empty-state-title", timeout=20_000)
        assert page.inner_text(".empty-state-title") == "검색 자료를 불러오지 못했습니다"
        assert page.inner_text(".empty-state-subtitle") == "네트워크 연결을 확인한 뒤 ‘다시 불러오기’를 눌러 주세요."
        assert page.evaluate("() => document.getElementById('page-title').textContent") == '"사랑" 검색'
        assert page.evaluate("() => document.title").startswith('"사랑" 검색')
        page.wait_for_function(
            "() => document.getElementById('a11y-announce').textContent === '\"사랑\" 검색 — 검색 자료를 불러오지 못했습니다'")
        button = page.locator(".state-action button")
        assert button.inner_text() == "다시 불러오기"
        page.unroute(f"**{SEARCH}")
        button.click()
        page.wait_for_selector(".search-result-item", timeout=20_000)
        assert page.evaluate("() => performance.getEntriesByType('navigation')[0].type") == "reload"
    finally:
        ctx.close()


def test_empty_search_view_failure_title(browser):
    """검색어 없는 검색 화면(작은 화면의 검색 탭)도 모듈을 받지 못하면 제목 「검색」의 실패 화면이다."""
    ctx = _context(browser, mobile=True)
    page = ctx.new_page()
    try:
        page.route(f"**{SEARCH}", lambda route: route.abort())
        page.goto(f"{BASE}/search")
        page.wait_for_selector("#app .empty-state-title", timeout=20_000)
        assert page.inner_text(".empty-state-title") == "검색 자료를 불러오지 못했습니다"
        assert page.evaluate("() => document.getElementById('page-title').textContent") == "검색"
    finally:
        ctx.close()


# ── ⑤ 늦게 도착한 모듈 ──

def test_late_module_does_not_cover_the_next_screen(browser):
    """검색 화면을 연 뒤 모듈이 오기 전에 다른 장으로 옮기면, 늦게 온 모듈은 그 장을 덮지 않는다(route()의 isStale 검사)."""
    ctx = _context(browser, mobile=True)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/john/3")
        page.wait_for_selector("article.chapter-text .verse", timeout=20_000)
        held, release = _hold_search(page)
        page.evaluate("() => window.navigate('/search?q=' + encodeURIComponent('사랑'))")
        for _ in range(100):
            if held:
                break
            page.wait_for_timeout(50)
        page.evaluate("() => window.navigate('/gen/1')")
        page.wait_for_function(
            "() => location.pathname === '/gen/1' && !!document.querySelector('article.chapter-text .verse')")
        release()
        page.wait_for_function("() => typeof window.commitTopSearch === 'function'", timeout=20_000)
        page.wait_for_timeout(300)
        assert page.evaluate("() => location.pathname") == "/gen/1"
        assert page.locator(".search-view").count() == 0
        assert page.locator("article.chapter-text .verse").count() > 0
    finally:
        ctx.close()
