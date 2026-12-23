"""E2E: 접근성 — 키보드 인터랙션.

Tab 포커스 순서, Enter/Escape 동작, 포커스 트랩, 포커스 복귀를 검증한다.
"""
from .conftest import CLEAR_APP_STORAGE, open_settings

BASE = "http://localhost:8080"


def _open(browser, path="", viewport=None):
    ctx = browser.new_context(**({"viewport": viewport} if viewport else {}))
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    url = f"{BASE}/{path}".rstrip("/") or BASE
    page.goto(url)
    page.wait_for_selector("#search-input", state="attached")   # 휴대폰 폭에서는 상단 바의 검색 창이 숨는다
    return ctx, page


def _focused(page) -> str:
    """현재 포커스된 요소의 aria-label, id, 또는 tag를 반환한다."""
    return page.evaluate("""() => {
        const el = document.activeElement;
        if (!el) return 'none';
        return el.getAttribute('aria-label') || el.id || el.tagName.toLowerCase();
    }""")


def _open_save_modal(page):
    """The save dialog opens only from the verse select bar; the ribbon saves without it."""
    page.evaluate("() => enterVerseSelectMode('gen', 1)")
    page.wait_for_selector("#verse-select-bar:not([hidden])")
    page.click("#v1")
    page.click("#verse-select-bookmark-btn")
    page.wait_for_selector("#bm-save-modal:not([hidden])")


# ── Enter / Escape ────────────────────────────────────────────────────────────

def test_search_enter_shows_results(browser):
    """검색 입력 후 Enter → 결과가 표시된다."""
    ctx, page = _open(browser)
    try:
        page.fill("#search-input", "사랑")
        page.keyboard.press("Enter")
        page.wait_for_selector(".search-result-item", timeout=8_000)
    finally:
        ctx.close()


def test_escape_closes_bookmark_drawer(browser):
    """북마크 드로어가 열린 상태에서 Escape → 드로어가 닫힌다."""
    ctx, page = _open(browser, "gen/1")
    try:
        page.wait_for_selector("article.chapter-text .verse")
        page.locator(".title-bookmark-btn").click()
        page.wait_for_selector("#bookmark-drawer:not([hidden])")

        page.keyboard.press("Escape")
        page.wait_for_selector("#bookmark-drawer", state="hidden", timeout=2_000)
    finally:
        ctx.close()


def test_escape_closes_bm_save_modal(browser):
    """북마크 저장 모달에서 Escape → 모달이 닫힌다."""
    ctx, page = _open(browser, "gen/1")
    try:
        page.wait_for_selector("article.chapter-text .verse")
        _open_save_modal(page)

        page.keyboard.press("Escape")
        page.wait_for_selector("#bm-save-modal", state="hidden", timeout=2_000)
    finally:
        ctx.close()


def test_escape_closes_settings_popover(browser):
    """설정 팝오버에서 Escape → 팝오버가 닫힌다."""
    ctx, page = _open(browser)
    try:
        open_settings(page)

        page.keyboard.press("Escape")
        page.wait_for_selector(".settings-popover", state="hidden", timeout=2_000)
    finally:
        ctx.close()


# ── 포커스 트랩 ───────────────────────────────────────────────────────────────

def test_focus_trap_in_bm_save_modal(browser):
    """북마크 저장 모달에서 Tab이 모달 밖으로 나가지 않는다."""
    ctx, page = _open(browser, "gen/1")
    try:
        page.wait_for_selector("article.chapter-text .verse")
        _open_save_modal(page)

        # Tab through all focusable elements inside modal
        for _ in range(10):
            page.keyboard.press("Tab")
            focused_el = page.evaluate("""() => {
                const el = document.activeElement;
                return el ? el.closest('#bm-save-modal') !== null : false;
            }""")
            assert focused_el, "Focus escaped the modal after Tab"
    finally:
        ctx.close()


def test_focus_returns_after_drawer_close(browser):
    """북마크 드로어를 닫으면 포커스가 트리거 버튼으로 복귀한다."""
    ctx, page = _open(browser, "gen/1")
    try:
        page.wait_for_selector("article.chapter-text .verse")
        trigger = page.locator(".title-bookmark-btn")
        trigger.click()
        page.wait_for_selector("#bookmark-drawer:not([hidden])")

        page.keyboard.press("Escape")
        page.wait_for_selector("#bookmark-drawer", state="hidden", timeout=2_000)
        page.wait_for_timeout(200)

        focused_el = page.evaluate("""() => {
            const el = document.activeElement;
            return el ? (el.className || '').includes('title-bookmark-btn') : false;
        }""")
        assert focused_el, "Focus should return to .title-bookmark-btn after drawer close"
    finally:
        ctx.close()


# ── 전례독서 뷰 (ADR-038 §3) ──────────────────────────────────────────────────

def test_lectionary_choice_rows_are_keyboard_reachable(browser):
    """전례독서 목록이 Tab 순서에 있고 Enter로 이동한다(링크). 독서 카드도 같은 링크라 키보드 동작이 같다 — 전례독서 목록으로 대표한다.
    9.16의 줄은 사계재 하나다(니니안은 제목 아래 이름 줄 — 사용자 결정 2026-11-03). 고르면 제목이 그 사계재이고, 포커스는 같은 자리의 줄에 있다."""
    ctx, page = _open(browser, "lectionary/2026-09-16")
    try:
        page.wait_for_selector(".lectionary .lect-choice", timeout=20_000)
        page.locator(".lect-choice").focus()
        assert _focused(page) == "a"
        page.keyboard.press("Shift+Tab")
        page.keyboard.press("Tab")
        assert page.evaluate("() => document.activeElement.classList.contains('lect-choice')")
        assert page.evaluate("() => document.activeElement.textContent") == "성직자의 성소를 위한 추계재"
        page.keyboard.press("Enter")
        page.wait_for_url("**obs=t-*")
        page.wait_for_selector(".lect-day:has-text('추계재')")
        assert page.evaluate("() => document.activeElement.classList.contains('lect-choice')")
        assert page.evaluate("() => document.activeElement.textContent").startswith("연중 24주 수요일")
    finally:
        ctx.close()


# ── 다시 그린 뒤 포커스 — 라우터가 돌려준다(ADR-031 §5) · 「본문 바로가기」 ──────────

def _focus_key(page):
    """지금 포커스의 data-focus-key 와 :focus-visible."""
    return page.evaluate("""() => { const a = document.activeElement;
        return { key: a?.dataset?.focusKey || null, visible: !!a?.matches(':focus-visible') }; }""")


def _mark_focused_for_redraw(page):
    """포커스된 컨트롤에 표지를 단다 — 같은 주소를 다시 그렸는지(옛 노드가 사라졌는지) 기다리는 데 쓴다."""
    page.evaluate("() => { document.activeElement.dataset.probe = 'old'; }")


def test_division_tab_redraw_keeps_keyboard_focus_on_the_pressed_tab(browser):
    """구분 탭(구약 · 외경 · 신약)을 Enter 로 누르면 route() 가 탭 줄과 목록을 통째로 다시 그린다 — 그전엔 누른 탭이 사라져
    포커스가 body 로 빠졌다(main 부터, known-issues §10). 탭 줄은 #app 밖(머리 · sticky)이고 목록은 await 뒤에 그려져 화면마다
    다는 방식으로는 못 덮던 곳 — 라우터가 새 탭 줄의 같은 탭으로 돌려준다. 같은 주소(지금 탭)를 다시 눌러도 같다.
    구분 탭은 휴대폰에만 있다(큰 화면은 탭 없이 모든 묶음, ADR-099 §5). 키보드를 붙인 휴대폰 폭의 창이다."""
    ctx, page = _open(browser, "old_testament", viewport={"width": 390, "height": 844})
    try:
        page.wait_for_selector("#division-tabs-slot .top-tab.is-active", timeout=20_000)
        page.locator("#division-tabs-slot .top-tab", has_text="신약").focus()
        page.keyboard.press("Enter")
        page.wait_for_url("**/new_testament")
        page.wait_for_selector("#division-tabs-slot .top-tab.is-active:has-text('신약')")
        assert _focus_key(page) == {"key": "div:new_testament", "visible": True}
        _mark_focused_for_redraw(page)
        page.keyboard.press("Enter")   # 지금 탭 — 같은 주소라 route() 만 다시 돈다
        page.wait_for_function("() => !document.querySelector('[data-probe=old]')")
        page.wait_for_selector("#division-tabs-slot .top-tab.is-active:has-text('신약')")
        assert _focus_key(page) == {"key": "div:new_testament", "visible": True}
    finally:
        ctx.close()


def test_search_page_links_keep_keyboard_focus_on_the_pressed_link(browser):
    """검색 결과의 「다음 →」을 Enter 로 누르면 새 페이지에서도 그 링크에 포커스가 남는다(사용자 결정 2026-10-17 — 결과 목록
    맨 위로 보내는 안 대신; 전례독서의 「다음날」과 같은 규칙). 마지막 쪽에는 「다음 →」이 없어 「← 이전」이 넘겨받는다.
    쪽 번호를 누르면 새 쪽에서 지금 쪽 칸이 포커스를 받는다(ADR-091 §4)."""
    ctx, page = _open(browser, "search?q=사랑")
    try:
        page.wait_for_selector(".search-pagination", timeout=20_000)
        # 쪽 번호의 맨 끝이 마지막 쪽이다(ADR-091 §4)
        total = int(page.locator(".search-pages li").last.inner_text())
        assert total >= 3, total
        page.locator(".search-pagination a[data-focus-key='page:next']").focus()
        page.keyboard.press("Enter")
        page.wait_for_url("**page=2")
        page.wait_for_function("() => document.querySelector('.search-page-current')?.textContent === '2'")
        assert _focus_key(page) == {"key": "page:next", "visible": True}
        # 포커스가 「다음 →」에 남으므로 몇 쪽인지는 라이브 영역이 말로 알린다(「2/5」는 분수로 읽힐 수 있다) — 한 번, polite.
        # 쪽은 보이는 묶음(성서 본문)에 붙고, 뒤에 성시의 결과 수가 온다(ADR-046 §3)
        page.wait_for_function(f"() => /성서 본문 [0-9]+건, 전체 {total}쪽 중 2쪽, 성시 [0-9]+건$/.test(document.getElementById('a11y-announce').textContent)")
        # 결과 건수 줄은 제목 — 포커스를 「다음 →」에 둔 채 제목 이동(VoiceOver 로터 · TalkBack)으로 새 결과 첫머리에 간다
        assert page.evaluate("() => document.querySelector('.search-count').tagName") == "H2"
        # 마지막 쪽으로 — 누른 「다음 →」이 새 페이지에 없다
        page.goto(f"{BASE}/search?q=사랑&page={total - 1}")
        page.wait_for_function(f"() => document.querySelector('.search-page-current')?.textContent === '{total - 1}'")
        page.locator(".search-pagination a[data-focus-key='page:next']").focus()
        page.keyboard.press("Enter")
        page.wait_for_function(f"() => document.querySelector('.search-page-current')?.textContent === '{total}'")
        assert page.locator(".search-pagination a[data-focus-key='page:next']").count() == 0
        assert _focus_key(page) == {"key": "page:prev", "visible": True}
        # 쪽 번호: 누른 번호가 지금 쪽이 되고 포커스를 받는다
        page.locator(".search-pagination a[data-focus-key='page:1']").focus()
        page.keyboard.press("Enter")
        page.wait_for_function("() => document.querySelector('.search-page-current')?.textContent === '1'")
        assert _focus_key(page)["key"] == "page:1"
    finally:
        ctx.close()


def test_skip_link_moves_focus_into_main_without_redrawing(browser):
    """「본문 바로가기」(#app)는 라우트가 아니다 — 포커스가 본문(<main id=app>)으로 가고 주소 · 화면은 그대로다(known-issues §5 —
    그전엔 전역 <a> 인터셉터가 route()를 호출해 같은 화면을 다시 그리기만 하고 포커스는 본문으로 가지 않았다). 다음 Tab은 본문 안.
    본문 영역은 이름이 없다 — 하나뿐인 main 랜드마크라 역할로 충분하고, 「성경 본문」이 모든 화면에서 읽혔다(DESIGN.md §10, 2026-10-17)."""
    ctx, page = _open(browser, "john/3")
    try:
        page.wait_for_selector("#app .verse", timeout=20_000)
        assert page.evaluate("() => document.getElementById('app').getAttribute('aria-label')") is None
        assert page.evaluate("() => document.querySelectorAll('main, [role=main]').length") == 1
        url_before = page.url
        seq_before = page.evaluate("() => window.routeSeq()")
        # UI 글자라 산세리프 — body의 serif(성서 본문)를 물려받았다(PR #355 리뷰 — main부터)
        font = page.evaluate("() => getComputedStyle(document.querySelector('.skip-link')).fontFamily")
        assert "Apple SD Gothic Neo" in font and "Serif" not in font, font
        page.locator(".skip-link").focus()
        page.keyboard.press("Enter")
        assert page.evaluate("() => document.activeElement.id") == "app"
        page.wait_for_timeout(300)   # route() 가 호출됐다면 그사이 다시 그렸을 것
        assert page.evaluate("() => window.routeSeq()") == seq_before, "route() 를 호출하지 않는다"
        assert page.url == url_before, "주소에 #app 이 붙지 않는다"
        page.keyboard.press("Tab")
        assert page.evaluate("""() => { const a = document.activeElement;
            return a.id !== 'app' && document.getElementById('app').contains(a); }""")
    finally:
        ctx.close()


def test_skip_link_shows_on_screen_without_scrolling_the_chapter(browser):
    """장 화면을 내려 읽다 Tab을 누르면 「본문 바로가기」가 지금 화면의 맨 위에 보이고 스크롤 값은 그대로다(known-issues §111). 전에는 링크가 문서의
    맨 위에 있어 포커스를 받으면 문서 맨 위로 스크롤했다."""
    ctx, page = _open(browser, "ps/119")
    try:
        page.wait_for_selector("#app .verse", timeout=20_000)
        page.evaluate("() => window.scrollTo({ top: 1500, behavior: 'instant' })")
        page.wait_for_timeout(500)
        y = page.evaluate("() => scrollY")
        assert y > 1000, y
        page.keyboard.press("Tab")
        page.wait_for_timeout(800)
        link = page.evaluate("""() => { const a = document.activeElement; const r = a.getBoundingClientRect();
            return [a.className, Math.round(r.top), Math.round(r.bottom), innerHeight]; }""")
        assert link[0] == "skip-link" and link[1] >= 0 and link[2] <= link[3], link
        assert page.evaluate("() => scrollY") == y
    finally:
        ctx.close()


# ── verse select Escape ───────────────────────────────────────────────────────

def test_verse_select_cancel_btn_exits_mode(browser):
    """절 선택 모드 진입(enterVerseSelectMode) → 취소 버튼 클릭 → bar 숨김."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/gen/1")
        page.wait_for_selector("article.chapter-text .verse")

        page.evaluate("() => enterVerseSelectMode('gen', 1)")
        page.wait_for_selector("#verse-select-bar:not([hidden])", timeout=2_000)

        page.locator("#verse-select-cancel-btn").click()
        page.wait_for_selector("#verse-select-bar", state="hidden", timeout=2_000)
    finally:
        ctx.close()
