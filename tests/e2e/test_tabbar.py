"""E2E: 모바일 모핑 탭 바 (ADR-029 + ADR-030).

Covers:
  - 탭 바 존재 + 탭 4개(홈·성서·캘린더·노트(숨김), 아이콘 전용, 설정 탭과 북마크 탭 없음 — ADR-090 §1, ADR-096) + 분리된 검색 원형
  - 탭 네비게이션 + active 상태(aria-current="page" / .active)
  - /settings 전체 화면 뷰 렌더(설정은 홈의 설정 단추로 연다)
  - 검색 원형: 검색 화면이 아니면 검색 화면으로 가고, 검색 화면이면 위쪽 입력창에 포커스(ADR-048). 위쪽 입력창의 검색어 지우기와
    그 대비책(홈 탭), Esc
  - 스크롤 축소(#tab-dock.collapsed) + 축소 시 남은 성서 탭 = 펼치기(이동 아님, ADR-090 §1)
  - 접힌 성서 원형의 눌림(검색 원형과 같다), 접고 펴는 전환이 오디오 바와 한 동작, 펼친 뒤 원이 제자리에서 나타남, 움직임 줄이기와 가로(이슈 #1308)
  - 접힌 원형을 누르거나 맨 위로 스크롤해 펼치면 탭 바의 오른쪽 끝, 성서 탭, 오디오 바의 양 끝이 출렁인다. 화면을 옮겨 펼칠 때는 출렁이지 않는다(2026-12-28)
  - 홈 탭은 늘 홈(「/」), 성서 탭은 마지막으로 본 성서 화면(ADR-090 §3)
  - 읽기 라우트에서 성서 탭 active 유지
  - 전례시편에서 성서 탭 → 성서 목록의 「성시」 탭(ADR-099 §5)
  - 슬라이딩 인디케이터 크기 — 축소에서 펼칠 때 그대로 · 240px 에서 줄어든 슬롯에 맞춤(PR #348 리뷰)
  - 수정 키(⌘ · Ctrl) 탭 클릭은 새 탭 몫 — 이 화면에 스크롤 복원 요청을 남기지 않는다(PR #348 리뷰)
  - 장, 머리말, 뒤로 가기로 되살린 위치는 움직이지 않고 바로 그 자리에서 열린다(known-issues §128)
  - 고정 위치의 기준 영역이 창보다 긴 동안 탭 바를 그 차이만큼 올린다(known-issues §93)

큰 화면(앱 화면이 폭 700px 이상이고 높이 600px 이상, ADR-050 §2)에서는 탭 dock 이 숨겨지고 상단 바와 옆 패널을 쓴다.
"""

import json

import pytest

from .conftest import ADD_STYLE_RULE, BASE_URL, CLEAR_APP_STORAGE, IPHONE_UA, MOBILE_VIEWPORT, open_profile_menu, wait_app_ready


def test_tab_bar_present_and_search_separated(mobile_context):
    """모바일: #tab-bar 4탭(보이는 것 셋 — 아이콘 전용, 홈·성서·캘린더의 차례) + 분리된 #tab-search 원형, FAB 0개."""
    page = mobile_context.new_page()
    page.goto(BASE_URL)
    wait_app_ready(page)

    page.wait_for_selector("#tab-bar", timeout=5_000)
    assert page.locator("#tab-bar").is_visible(), "tab bar must be visible on mobile"
    # ADR-030 · ADR-090 §1: 홈·성서·캘린더·노트(숨김) = 4개 .tab-item. 검색은 탭에서 분리됨. 설정 탭은 없앴고, 북마크는
    # 성서 화면의 목록 단추로 연다(ADR-096).
    assert page.locator("#tab-bar .tab-item").count() == 4, "expected 4 tab items"
    assert page.locator("#tab-bar .tab-item:not([hidden])").count() == 3, "expected 3 visible tab items"
    shown = page.eval_on_selector_all("#tab-bar .tab-item:not([hidden])", "els => els.map((e) => e.dataset.tab)")
    assert shown == ["home", "bible", "calendar"], shown
    assert page.locator("#tab-bar [data-tab='bookmarks']").count() == 0, "bookmarks tab removed (ADR-096)"
    assert page.locator("#tab-bar [data-tab='home']").get_attribute("href") == "/"
    assert page.locator("#tab-bar [data-tab='bible']").get_attribute("href") == "/bible"
    assert page.locator("#tab-bar [data-tab='settings']").count() == 0, "settings tab removed (ADR-090 §1)"
    assert page.locator("#tab-bar .tab-item[data-tab='search']").count() == 0, \
        "search must NOT be a tab item (separated to #tab-search)"
    assert page.locator("#tab-search").is_visible(), "separated search circle present"
    # 라벨 제거(아이콘 전용).
    assert page.locator("#tab-bar .tab-label").count() == 0, "tab labels removed"
    # Search FAB removed (ADR-029).
    assert page.locator("#search-fab").count() == 0, "search FAB must be removed"


def test_home_tab_active_on_root(mobile_context):
    """`/` 는 홈 화면이고 home 탭이 aria-current='page'(ADR-090 §2)."""
    page = mobile_context.new_page()
    page.goto(BASE_URL)
    wait_app_ready(page)
    page.wait_for_selector("#app > .home", timeout=5_000)

    home = page.locator("#tab-bar .tab-item[data-tab='home']")
    page.wait_for_selector("#tab-bar .tab-item[data-tab='home'][aria-current='page']", timeout=5_000)
    assert "active" in (home.get_attribute("class") or "")


def test_home_settings_link_opens_settings_in_the_home_tab(mobile_context):
    """설정 탭이 없다. 홈의 프로필 메뉴의 「설정」 → /settings 로 이동, 전체 뷰 렌더, 설정은 홈 탭에 속해 홈 탭이 active(ADR-090 §2, ADR-092 §3)."""
    page = mobile_context.new_page()
    page.goto(BASE_URL)
    wait_app_ready(page)

    open_profile_menu(page).locator("a.profile-menu-item[href='/settings']").click()
    page.wait_for_url("**/settings", timeout=5_000)
    assert page.evaluate("() => location.pathname") == "/settings"

    page.wait_for_selector(
        "#settings-view, .settings-view, #settings-view-content", timeout=5_000
    )
    page.wait_for_selector(
        "#tab-bar .tab-item[data-tab='home'][aria-current='page']", timeout=5_000
    )
    home = page.locator("#tab-bar .tab-item[data-tab='home']")
    assert "active" in (home.get_attribute("class") or "")


def test_search_button_goes_to_search_then_focuses_the_input(mobile_context):
    """검색 원형은 검색 화면이 아닌 곳에서는 검색 화면으로 가기만 하고 입력창에 포커스를 주지 않는다(키보드가 뜨지 않는다). 검색
    화면에서는 위쪽 입력창으로 포커스를 옮기고, 결과를 내려 보던 중이면 맨 위로 올린다. 탭 바는 입력창으로 바뀌지 않는다
    (ADR-048 §1, §2)."""
    page = mobile_context.new_page()
    page.goto(BASE_URL)
    wait_app_ready(page)
    active = "() => document.activeElement?.id"

    page.locator("#tab-search").click()
    page.wait_for_url("**/search", timeout=5_000)
    page.wait_for_selector("#search-inpage-input", timeout=5_000)
    assert page.locator("#search-inpage-bar").is_visible()
    page.wait_for_timeout(300)
    assert page.evaluate(active) != "search-inpage-input", "검색 화면으로 가기만 한다"
    assert page.locator("#tab-search").is_visible(), "검색 원형은 그대로 있다"
    assert page.get_attribute("#tab-search", "aria-current") == "page"
    assert page.locator("#tab-dock.searching").count() == 0

    page.locator("#tab-search").click()
    assert page.evaluate(active) == "search-inpage-input"

    # 결과를 내려 보던 중이면 맨 위로 올린 뒤 입력창으로 옮긴다
    page.fill("#search-inpage-input", "사랑")
    page.press("#search-inpage-input", "Enter")
    page.wait_for_selector(".search-result-item", timeout=20_000)
    page.evaluate("() => window.scrollTo({ top: 800, behavior: 'instant' })")
    page.wait_for_function("() => window.scrollY > 100", timeout=3_000)
    page.locator("#tab-search").click()
    assert page.evaluate(active) == "search-inpage-input"
    page.wait_for_function("() => window.scrollY < 5", timeout=3_000)

    # 다른 탭에 갔다가 돌아오면 마지막 검색 화면이고, 입력창에 포커스를 주지 않는다(ADR-031)
    page.locator('#tab-bar [data-tab="calendar"]').click()
    page.wait_for_url("**/calendar**", timeout=5_000)
    page.locator("#tab-search").click()
    page.wait_for_function("() => new URLSearchParams(location.search).get('q') === '사랑'", timeout=5_000)
    page.wait_for_selector(".search-result-item", timeout=20_000)
    assert page.evaluate(active) != "search-inpage-input"


def test_crossing_the_mobile_layout_keeps_the_search_view(desktop_context):
    """창 폭이 데스크톱과 휴대폰의 경계를 넘으면 검색 화면을 다시 그리지 않고 위쪽 입력창만 넣거나 뺀다. 결과와 주소가 그대로이고,
    찾지 않은 채 친 글자와 포커스는 새 배치의 입력창으로 옮긴다. 검색어 없는 /search는 데스크톱에서 성서 목록, 휴대폰에서 최근
    검색 화면이라 다시 그리되, 친 글자와 포커스는 옮긴다(#612 리뷰)."""
    page = desktop_context.new_page()
    page.set_viewport_size({"width": 1280, "height": 800})
    page.goto(f"{BASE_URL}/search?q=%EC%82%AC%EB%9E%91")  # 사랑
    wait_app_ready(page)
    page.wait_for_selector(".search-result-item", timeout=20_000)
    assert page.locator("#search-inpage-bar").count() == 0
    # 다시 그리면 사라질 표시를 남긴다
    page.evaluate("() => { document.querySelector('#app > .search-view').dataset.mark = 'kept'; }")
    kept = "#app > .search-view[data-mark='kept']"
    url = page.url
    active = "() => document.activeElement?.id"

    page.fill("#search-input", "목자")
    page.set_viewport_size({"width": 390, "height": 844})
    page.wait_for_selector("#search-inpage-bar", timeout=5_000)
    assert page.locator(kept).count() == 1, "검색 화면을 다시 그리지 않는다"
    assert page.locator(f"{kept} > #search-inpage-bar:first-child").count() == 1, "위쪽 입력창은 검색 화면의 맨 위다"
    assert page.locator(".search-result-item").count() > 0
    assert page.input_value("#search-inpage-input") == "목자"
    assert page.locator("#search-inpage-clear").is_visible()
    assert page.evaluate(active) == "search-inpage-input"
    assert page.url == url

    page.fill("#search-inpage-input", "목자는")
    page.set_viewport_size({"width": 1280, "height": 800})
    page.wait_for_function("() => !document.getElementById('search-inpage-bar')", timeout=5_000)
    assert page.locator(kept).count() == 1, "검색 화면을 다시 그리지 않는다"
    assert page.input_value("#search-input") == "목자는"
    assert page.evaluate(active) == "search-input"
    assert page.url == url

    # 검색어 없는 /search: 데스크톱은 성서 목록이다
    page.goto(f"{BASE_URL}/search")
    wait_app_ready(page)
    page.wait_for_selector(".book-list", timeout=8_000)
    page.fill("#search-input", "사랑")
    page.set_viewport_size({"width": 390, "height": 844})
    page.wait_for_selector("#search-inpage-input", timeout=5_000)
    page.wait_for_function("() => document.getElementById('search-inpage-input').value === '사랑'", timeout=5_000)
    assert page.evaluate(active) == "search-inpage-input"
    assert page.locator("#search-inpage-clear").is_visible()

    page.fill("#search-inpage-input", "사랑은")
    page.set_viewport_size({"width": 1280, "height": 800})
    page.wait_for_selector(".book-list", timeout=8_000)
    page.wait_for_function("() => document.getElementById('search-input').value === '사랑은'", timeout=5_000)
    assert page.evaluate(active) == "search-input"
    assert page.url.endswith("/search")


def test_crossing_to_mobile_with_only_spaces_hides_the_clear_button(desktop_context):
    """공백만 친 채 휴대폰 배치로 바꾸면 새 위쪽 입력창의 ⊗는 숨는다. 다른 곳처럼 앞뒤 공백을 뺀 값으로 본다(#618 리뷰)."""
    page = desktop_context.new_page()
    page.set_viewport_size({"width": 1280, "height": 800})
    page.goto(f"{BASE_URL}/search?q=%EC%82%AC%EB%9E%91")  # 사랑
    wait_app_ready(page)
    page.wait_for_selector(".search-result-item", timeout=20_000)
    page.fill("#search-input", "  ")
    page.set_viewport_size({"width": 390, "height": 844})
    page.wait_for_selector("#search-inpage-bar", timeout=5_000)
    assert page.input_value("#search-inpage-input") == "  "
    assert page.locator("#search-inpage-clear").is_hidden()


def test_paging_after_a_resize_keeps_the_page_size(desktop_context):
    """창 크기를 바꾼 뒤 다음 쪽으로 가도 한 쪽의 결과 수는 1쪽과 같다. 쪽마다 결과 수를 그 창 높이로 다시 세면, 2쪽이 1쪽과 다른
    자리에서 시작해 결과가 빠지거나 두 번 나왔다(#618 리뷰). 휴대폰과 데스크톱 배치를 넘나들 때와 같은 배치에서 높이만 바꿀 때를 본다."""
    page = desktop_context.new_page()
    page.set_viewport_size({"width": 1280, "height": 800})
    page.goto(f"{BASE_URL}/search?q=%EC%82%AC%EB%9E%91")  # 사랑
    wait_app_ready(page)
    page.wait_for_selector(".search-pagination", timeout=20_000)
    refs = lambda: page.locator(".search-result-ref").all_inner_texts()
    first = refs()
    size = len(first)
    seen = set(first)

    for n, viewport in ((2, {"width": 390, "height": 844}), (3, {"width": 1280, "height": 500})):
        page.set_viewport_size(viewport)
        page.locator(".search-pagination a", has_text="다음").click()
        page.wait_for_function(f"() => new URLSearchParams(location.search).get('page') === '{n}'", timeout=5_000)
        page.wait_for_function(
            f"() => document.querySelector('h2.search-count')?.textContent.includes('({n}/')", timeout=20_000)
        now = refs()
        assert len(now) == size, (n, len(now), size)
        assert not seen & set(now), f"{n}쪽이 앞 쪽의 결과를 다시 보인다: {sorted(seen & set(now))}"
        seen |= set(now)


def test_inpage_clear_lowers_the_keyboard_and_focuses_the_book_row(mobile_context):
    """위쪽 입력창의 검색어 지우기(⊗)는 키보드를 내린다. 결과를 보던 중에 지워도, 입력 중에 지워도, 키보드로 단추를 눌러도 최근 검색
    화면으로 돌아가고, 포커스는 다시 그린 화면의 「책 선택」 줄로 간다(ADR-091 §9). 손가락이나 마우스로 눌렀으면 그 줄에 포커스
    테두리를 그리지 않고, 키보드로 눌렀으면 그린다(ADR-048 §4)."""
    page = mobile_context.new_page()
    page.goto(BASE_URL)
    wait_app_ready(page)
    page.locator("#tab-search").click()
    page.wait_for_selector("#search-inpage-input", timeout=5_000)
    funnel_focused = "() => !!document.activeElement?.matches('#search-inpage-panel .search-book-row')"
    ring = "() => !!document.activeElement?.matches(':focus-visible')"
    where = "() => document.activeElement?.outerHTML.slice(0, 120)"

    # 결과를 보던 중(Enter로 찾아 입력창을 다시 그렸다)
    page.fill("#search-inpage-input", "하계재")
    page.press("#search-inpage-input", "Enter")
    page.wait_for_function("() => new URLSearchParams(location.search).get('q') === '하계재'", timeout=10_000)
    page.wait_for_selector("#search-inpage-clear:not([hidden])", timeout=10_000)
    page.locator("#search-inpage-clear").click()
    page.wait_for_function("() => !new URLSearchParams(location.search).get('q')", timeout=5_000)
    page.wait_for_selector("#app .search-recents", timeout=5_000)
    page.wait_for_function(funnel_focused, timeout=5_000)
    assert page.input_value("#search-inpage-input") == ""
    assert not page.evaluate(ring), "마우스로 눌렀으면 「책 선택」에 포커스 테두리가 없다"

    # 입력 중. 누르는 사이에 입력의 포커스가 먼저 빠지지 않고(pointerdown의 기본 동작을 막는다), 다시 그린 뒤 「책 선택」 줄에 있다
    page.fill("#search-inpage-input", "사랑")
    page.evaluate("""() => {
        document.addEventListener('click', () => { window.__focusAtClick = document.activeElement?.id; }, { capture: true, once: true });
    }""")
    page.locator("#search-inpage-clear").click()
    assert page.evaluate("() => window.__focusAtClick") == "search-inpage-input", "누르는 사이에 입력의 포커스가 빠지지 않는다"
    page.wait_for_function(funnel_focused, timeout=5_000)
    assert page.input_value("#search-inpage-input") == ""
    assert not page.evaluate(ring), "마우스로 눌렀으면 「책 선택」에 포커스 테두리가 없다"

    # 키보드로 단추를 눌러도 같다(지우기 단추는 숨겨져 포커스가 그 자리에 남을 수 없다). 테두리가 옮겨 간 자리를 보인다
    page.fill("#search-inpage-input", "목자")
    page.focus("#search-inpage-clear")
    page.keyboard.press("Enter")
    page.wait_for_function(funnel_focused, timeout=5_000)
    assert page.input_value("#search-inpage-input") == ""
    assert page.evaluate(ring), "키보드로 눌렀으면 「책 선택」에 포커스 테두리가 있다"


# 「책 선택」은 ADD_STYLE_RULE로 숨긴다. 결과 화면의 것은 탭 줄의 단추(.search-pick-btn, 옛 것), ⊗ 뒤에 다시 그린 최근 검색
# 화면의 것은 패널의 줄(.search-book-row, 새 것)이다(ADR-091 §9)
HOME_FOCUSED = "() => !!document.activeElement?.matches('#tab-bar [data-tab=\"home\"]')"
NEW_FUNNEL_FOCUSED = "() => !!document.activeElement?.matches('#search-inpage-panel .search-book-row')"
OLD_PICK = "#app .search-pick-btn"
NEW_PICK = "#search-inpage-panel .search-book-row"


def _search_then_mark_old_funnel(page):
    """찾아서 결과 화면(탭 줄의 「책 선택」 단추)을 그린다. 이어서 ⊗를 누르면 최근 검색 화면이 「책 선택」 줄을 그린다."""
    page.goto(f"{BASE_URL}/search")
    wait_app_ready(page)
    page.fill("#search-inpage-input", "사랑")
    page.press("#search-inpage-input", "Enter")
    page.wait_for_function("() => new URLSearchParams(location.search).get('q') === '사랑'", timeout=10_000)
    page.wait_for_selector("#search-inpage-clear:not([hidden])", timeout=10_000)
    page.wait_for_selector(OLD_PICK, timeout=10_000)


def test_inpage_clear_focuses_the_home_tab_when_the_funnel_cannot_take_focus(mobile_context):
    """옛 「책 선택」도 다시 그린 「책 선택」도 포커스를 받지 못하면 ⊗는 포커스를 홈 탭으로 옮긴다. 페이지 맨 앞으로 떨어뜨리지 않는다
    (ADR-048 §4)."""
    page = mobile_context.new_page()
    _search_then_mark_old_funnel(page)
    page.evaluate(ADD_STYLE_RULE, f"{OLD_PICK}, {NEW_PICK} {{ display: none !important; }}")
    page.locator("#search-inpage-clear").click()
    page.wait_for_function("() => !new URLSearchParams(location.search).get('q')", timeout=5_000)
    page.wait_for_function(HOME_FOCUSED, timeout=5_000)
    assert page.input_value("#search-inpage-input") == ""


def test_inpage_clear_gives_focus_back_to_the_new_funnel(mobile_context):
    """⊗를 누른 순간 옛 「책 선택」만 포커스를 받지 못하면 홈 탭이 잠시 받고, 최근 검색 화면이 입력창을 다시 그리면 새 「책 선택」가 포커스를
    가져간다(ADR-048 §4, #616 리뷰). 홈 탭에 남던 때가 있었다."""
    page = mobile_context.new_page()
    _search_then_mark_old_funnel(page)
    page.evaluate(ADD_STYLE_RULE, f"{OLD_PICK} {{ display: none !important; }}")
    page.evaluate("""() => {
        window.__focusLog = [];
        document.addEventListener('focusin', (e) => __focusLog.push(
            e.target.matches('#tab-bar [data-tab="home"]') ? 'home' : e.target.matches('.search-book-row') ? 'funnel' : e.target.id));
    }""")
    page.locator("#search-inpage-clear").click()
    page.wait_for_function(NEW_FUNNEL_FOCUSED, timeout=5_000)
    log = page.evaluate("() => __focusLog")
    assert log[-2:] == ["home", "funnel"], log


def test_inpage_clear_focuses_the_home_tab_when_the_new_funnel_cannot_take_focus(mobile_context):
    """옛 「책 선택」는 포커스를 받고 다시 그린 「책 선택」가 받지 못하면, 다시 그린 뒤에 포커스를 홈 탭으로 옮긴다(ADR-048 §4)."""
    page = mobile_context.new_page()
    _search_then_mark_old_funnel(page)
    page.evaluate(ADD_STYLE_RULE, f"{NEW_PICK} {{ display: none !important; }}")
    page.locator("#search-inpage-clear").click()
    page.wait_for_function("() => !new URLSearchParams(location.search).get('q')", timeout=5_000)
    page.wait_for_function(HOME_FOCUSED, timeout=5_000)
    assert page.input_value("#search-inpage-input") == ""


def test_inpage_escape_lowers_the_keyboard_when_nothing_can_take_focus(mobile_context):
    """「책 선택」도 홈 탭도 포커스를 받지 못해도 Esc는 입력창의 포커스를 빼 키보드를 내린다. 친 글자는 그대로다(ADR-048 §5)."""
    page = mobile_context.new_page()
    page.goto(f"{BASE_URL}/search")
    wait_app_ready(page)
    page.wait_for_selector("#search-inpage-input", timeout=5_000)
    page.evaluate(ADD_STYLE_RULE, f"{OLD_PICK}, {NEW_PICK}, #tab-dock {{ display: none !important; }}")
    page.fill("#search-inpage-input", "목자")
    page.keyboard.press("Escape")
    assert page.evaluate("() => document.activeElement?.id") != "search-inpage-input"
    assert page.input_value("#search-inpage-input") == "목자"


def test_inpage_escape_lowers_the_keyboard_and_keeps_the_search(mobile_context):
    """위쪽 입력창의 Esc는 키보드만 내린다. 검색어와 결과, 주소는 그대로이고 포커스는 결과의 「책 선택」 단추로 간다(ADR-091 §9). Chrome이 검색 입력창에서
    Esc로 검색어를 지우는 기본 동작은 막는다. 한글을 조합하는 중의 Esc는 건드리지 않는다(ADR-048 §5)."""
    page = mobile_context.new_page()
    page.goto(BASE_URL)
    wait_app_ready(page)
    page.locator("#tab-search").click()
    page.wait_for_selector("#search-inpage-input", timeout=5_000)
    funnel_focused = "() => !!document.activeElement?.matches('#app .search-pick-btn')"
    ring = "() => !!document.activeElement?.matches(':focus-visible')"
    query = "() => new URLSearchParams(location.search).get('q')"

    # 결과를 보던 중
    page.fill("#search-inpage-input", "사랑")
    page.press("#search-inpage-input", "Enter")
    page.wait_for_selector(".search-result-item", timeout=20_000)
    page.focus("#search-inpage-input")
    page.keyboard.press("Escape")
    assert page.evaluate(funnel_focused)
    assert page.evaluate(ring), "키보드로 옮겼으므로 「책 선택」에 포커스 테두리가 있다"
    assert page.input_value("#search-inpage-input") == "사랑", "검색어를 지우지 않는다"
    assert page.evaluate(query) == "사랑"
    assert page.locator(".search-result-item").count() > 0, "결과는 그대로다"

    # 입력 중(아직 찾지 않았다). 친 글자가 남고 주소는 바뀌지 않는다
    page.fill("#search-inpage-input", "목자")
    page.keyboard.press("Escape")
    assert page.evaluate(funnel_focused)
    assert page.input_value("#search-inpage-input") == "목자"
    assert page.evaluate(query) == "사랑"

    # 한글을 조합하는 중의 Esc는 입력기의 몫이다. 키를 막지 않고, 포커스와 친 글자, 주소가 그대로다. Chrome은 isComposing을
    # 참으로 보내고, Safari는 거짓인 채 keyCode 229로 보낼 수 있어 둘 다 본다
    send_esc = """(init) => {
        const ev = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true, ...init });
        const notCancelled = document.querySelector('#search-inpage-input').dispatchEvent(ev);
        return { notCancelled, isComposing: ev.isComposing, keyCode: ev.keyCode };
    }"""
    for init in ({"isComposing": True}, {"keyCode": 229}):
        page.focus("#search-inpage-input")
        sent = page.evaluate(send_esc, init)
        assert sent["isComposing"] == init.get("isComposing", False), sent
        assert sent["keyCode"] == init.get("keyCode", 0), sent
        assert sent["notCancelled"], f"조합 중의 Esc를 막지 않는다 {init}"
        assert page.evaluate("() => document.activeElement?.id") == "search-inpage-input", init
        assert page.input_value("#search-inpage-input") == "목자", init
        assert page.evaluate(query) == "사랑", init


def test_scroll_collapse_and_bible_tab_expands_without_nav(mobile_context):
    """아래로 스크롤 → #tab-dock.collapsed. 남는 원은 성서 탭이고(ADR-090 §1), 누르면 펼치기(이동 아님, ADR-030 P4)."""
    page = mobile_context.new_page()
    page.goto(f"{BASE_URL}/gen/1")
    page.wait_for_selector("article.chapter-text .verse", timeout=8_000)

    # 아래로 스크롤 → 축소. html 의 scroll-behavior:smooth 라 scrollTo(0, 600) 은 애니메이트된다 — 64px 를 넘는 순간
    # 접히고, 스크롤이 끝나기 전에 원을 누르면 남은 아래쪽 스크롤이 펼친 바를 다시 접는다(누르는 시점에 따라 갈리던
    # 실패 — 2026-10-15 확인). 즉시 스크롤로 그 경합을 없앤다.
    page.evaluate("window.scrollTo({ top: 600, behavior: 'instant' })")
    page.wait_for_selector("#tab-dock.collapsed", timeout=5_000)

    # 남은 원은 성서 탭 하나다(접히는 전환이 끝나기를 기다린다)
    shown = "() => [...document.querySelectorAll('#tab-bar .tab-item:not([hidden])')].filter((e) => e.getBoundingClientRect().width > 1).map((e) => e.dataset.tab).join()"
    try:
        page.wait_for_function(f"() => ({shown})() === 'bible'", timeout=3_000)
    except Exception:
        pytest.fail(f"접힌 탭 바에 남은 탭: {page.evaluate(shown)}")
    # 축소 상태에서 성서 탭 클릭 → 성서 목록으로 이동하지 않고 펼쳐짐, 읽던 라우트 유지.
    page.locator("#tab-dock.collapsed .tab-item[data-tab='bible']").click()
    page.wait_for_selector("#tab-dock:not(.collapsed)", timeout=5_000)
    assert page.evaluate("() => location.pathname") == "/gen/1", \
        "collapsed bible tap must expand in place, not navigate"


def test_home_tab_returns_to_root(mobile_context):
    """다른 탭에서 home 탭 클릭 → `/`(홈) 복귀 + home 탭 active."""
    page = mobile_context.new_page()
    page.goto(f"{BASE_URL}/calendar")
    wait_app_ready(page)

    page.locator("#tab-bar .tab-item[data-tab='home']").click()
    page.wait_for_url(f"{BASE_URL}/", timeout=5_000)
    assert page.evaluate("() => location.pathname") == "/"
    page.wait_for_selector("#app > .home", timeout=5_000)

    page.wait_for_selector(
        "#tab-bar .tab-item[data-tab='home'][aria-current='page']", timeout=5_000
    )


def test_home_tab_always_goes_home_and_bible_tab_remembers(mobile_context):
    """ADR-090 §3: 홈 탭은 어디서 누르든 홈(「/」)이고 홈 탭 안의 설정 화면은 기억하지 않는다. 성서 탭은 본 성서 화면이 없으면
    성서 목록(`/bible`), 있으면 다른 탭에서 눌렀을 때 마지막으로 본 성서 화면으로 돌아간다."""
    page = mobile_context.new_page()
    page.goto(BASE_URL)
    wait_app_ready(page)
    path = "() => location.pathname"

    # 본 성서 화면이 없으면 성서 목록
    page.locator("#tab-bar [data-tab='bible']").click()
    page.wait_for_url("**/bible", timeout=5_000)
    page.wait_for_selector(".book-list", timeout=8_000)

    # 장을 본 뒤 설정(홈 탭)으로 가면, 성서 탭은 그 장으로 돌아간다
    page.evaluate("navigate('/gen/2')")
    page.wait_for_selector("article.chapter-text .verse", timeout=8_000)
    page.evaluate("navigate('/settings')")
    page.wait_for_url("**/settings", timeout=5_000)
    page.locator("#tab-bar [data-tab='bible']").click()
    page.wait_for_url("**/gen/2", timeout=5_000)
    page.wait_for_selector("#tab-bar [data-tab='bible'][aria-current='page']", timeout=5_000)

    # 홈 탭은 설정을 기억하지 않고 늘 홈이다
    page.locator("#tab-bar [data-tab='home']").click()
    page.wait_for_url(f"{BASE_URL}/", timeout=5_000)
    page.wait_for_selector("#app > .home", timeout=5_000)
    page.locator("#tab-bar [data-tab='calendar']").click()
    page.wait_for_function("() => location.pathname.startsWith('/calendar')", timeout=5_000)
    page.locator("#tab-bar [data-tab='home']").click()
    page.wait_for_url(f"{BASE_URL}/", timeout=5_000)
    assert page.evaluate(path) == "/"


def test_bible_tab_from_reading_focuses_book_card(mobile_context):
    """ADR-031 개정, ADR-090 §3: 신약(matt/1) 읽는 중 하단 성서 탭 = pop-to-root 시 그 책의 구분
    탭(신약)으로 가서 마태오 카드에 포커스. 기본 href='/bible'(휴대폰은 구약만 렌더)였다면 신약 책이
    목록에 없어 포커스가 안 잡혔을 케이스를 책 자신의 구분으로 라우팅해 해소."""
    page = mobile_context.new_page()
    page.goto(f"{BASE_URL}/matt/1")
    page.wait_for_selector("article.chapter-text .verse", timeout=8_000)

    page.locator("#tab-bar .tab-item[data-tab='bible']").click()
    page.wait_for_selector(".book-list a[data-book-id='matt']", timeout=5_000)

    focused = page.evaluate(
        "() => document.activeElement && document.activeElement.getAttribute('data-book-id')"
    )
    assert focused == "matt", f"Expected focus on matt, got {focused!r}"

    # 프로그래밍 focus() 는 :focus-visible 을 트리거하지 않으므로, 명시적 .is-last-read
    # 마커 클래스로 마태오 카드가 시각적으로 강조되는지 확인(색상 하이라이트의 근거).
    card = page.locator(".book-list a[data-book-id='matt']")
    assert "is-last-read" in (card.get_attribute("class") or ""), \
        "read book card must carry the .is-last-read highlight marker"


def test_bible_tab_from_liturgical_book_lands_on_its_tab(mobile_context):
    """전례시편(lps/23)에서 성서 탭을 누르면 성서 목록의 「성시」 탭(/liturgical)으로 간다(ADR-099 §5, ADR-090 §3).

    `/liturgical`이 탭이 되기 전에는 그 주소가 「해당 성서를 찾을 수 없습니다.」였다(PR #353 리뷰, 2026-10-17 — 헤더 성서 탭과
    같은 views.js bookListPath)."""
    page = mobile_context.new_page()
    page.goto(f"{BASE_URL}/lps/23")
    page.wait_for_selector("article.chapter-text .verse", timeout=8_000)

    page.locator("#tab-bar .tab-item[data-tab='bible']").click()
    page.wait_for_selector(".book-list", timeout=5_000)
    assert page.evaluate("() => location.pathname") == "/liturgical"
    assert page.locator("#app .empty-state").count() == 0


def test_book_list_does_not_collapse_on_scroll(mobile_context):
    """책 목록(books)에선 아래로 스크롤해도 탭바 유지(읽기 화면 전용 게이트)."""
    page = mobile_context.new_page()
    page.goto(f"{BASE_URL}/old_testament")
    wait_app_ready(page)
    page.wait_for_selector(".book-list", timeout=8_000)
    page.evaluate("window.scrollTo(0, 800)")
    page.wait_for_timeout(400)
    assert "collapsed" not in (
        page.locator("#tab-dock").get_attribute("class") or ""
    ), "book list must not collapse the tab bar on scroll"


def test_no_collapse_when_audio_book_off(mobile_context):
    """오디오 북 설정 OFF 면 읽기 화면에서도 스크롤 축소 안 함."""
    page = mobile_context.new_page()
    page.add_init_script("localStorage.setItem('bible-audio-show', '0')")
    page.goto(f"{BASE_URL}/gen/1")
    page.wait_for_selector("article.chapter-text .verse", timeout=8_000)
    page.evaluate("window.scrollTo(0, 600)")
    page.wait_for_timeout(400)
    assert "collapsed" not in (
        page.locator("#tab-dock").get_attribute("class") or ""
    ), "audio-book OFF must disable scroll collapse"


def test_reading_route_keeps_bible_tab_active(mobile_context):
    """읽기 라우트(/gen/1)에서는 성서 탭이 active 상태다. 홈 탭은 아니다(ADR-090 §2)."""
    page = mobile_context.new_page()
    page.goto(f"{BASE_URL}/gen/1")
    page.wait_for_selector("article.chapter-text .verse", timeout=8_000)

    page.wait_for_selector(
        "#tab-bar .tab-item[data-tab='bible'][aria-current='page']", timeout=5_000
    )
    bible = page.locator("#tab-bar .tab-item[data-tab='bible']")
    assert "active" in (bible.get_attribute("class") or "")
    assert page.locator("#tab-bar .tab-item[data-tab='home']").get_attribute("aria-current") is None


# ── 슬라이딩 인디케이터 크기 (PR #348 리뷰) ──

_IND_WIDTH = "() => document.querySelector('#tab-bar .tab-indicator').offsetWidth"


def test_indicator_keeps_its_size_while_the_collapsed_bar_expands(mobile_context):
    """스크롤 축소(탭 바 60px)에서 펼치는 동안 인디케이터는 56px 그대로 — 작은 원이 커지며 나타나지 않는다.
    크기는 탭 바가 쉬고 있을 때만 잰다(그전엔 「탭 바 폭 / 탭 수」를 따라가 축소 중 15px 이었다)."""
    page = mobile_context.new_page()
    page.goto(f"{BASE_URL}/gen/1")
    page.wait_for_selector("article.chapter-text .verse", timeout=8_000)
    page.wait_for_selector("#tab-bar .tab-indicator.is-shown", timeout=5_000)
    assert page.evaluate(_IND_WIDTH) == 56
    page.evaluate("window.scrollTo({ top: 600, behavior: 'instant' })")
    page.wait_for_selector("#tab-dock.collapsed", timeout=5_000)
    page.wait_for_timeout(400)
    assert page.evaluate(_IND_WIDTH) == 56
    # 맨 위로 — 펼쳐지는 동안 매 프레임 폭을 잰다
    widths = page.evaluate("""() => new Promise((resolve) => {
        const ind = document.querySelector('#tab-bar .tab-indicator');
        const seen = [];
        window.scrollTo(0, 0);
        const t0 = performance.now();
        const tick = () => {
            seen.push(ind.offsetWidth);
            if (performance.now() - t0 < 500) requestAnimationFrame(tick); else resolve(seen);
        };
        requestAnimationFrame(tick);
    })""")
    page.wait_for_selector("#tab-dock:not(.collapsed)", timeout=5_000)
    assert min(widths) == 56, widths


def test_indicator_fits_the_shrunk_slot_at_240px(browser):
    """240px — 탭 셋 + 검색이 dock 을 넘어 슬롯이 60px 아래로 준다(탭 넷이던 때는 320px에서 줄었다). 인디케이터는 슬롯의 활성 원과 같은 크기(DESIGN.md §7),
    축소했다 펼친 뒤에도."""
    ctx = browser.new_context(viewport={"width": 240, "height": 640}, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    try:
        page = ctx.new_page()
        page.goto(f"{BASE_URL}/gen/1")
        page.wait_for_selector("article.chapter-text .verse", timeout=8_000)
        page.wait_for_selector("#tab-bar .tab-indicator.is-shown", timeout=5_000)
        # 장에서 활성 탭은 성서 탭이다(ADR-090 §2)
        sizes = "() => [document.querySelector('#tab-bar .tab-indicator').offsetWidth, document.querySelector(\"#tab-bar [data-tab='bible'] .tab-icon-wrap\").offsetWidth, document.querySelector(\"#tab-bar [data-tab='bible']\").offsetWidth]"
        ind, wrap, slot = page.evaluate(sizes)
        assert slot < 60 and ind == wrap <= slot, (ind, wrap, slot)
        page.evaluate("window.scrollTo({ top: 600, behavior: 'instant' })")
        page.wait_for_selector("#tab-dock.collapsed", timeout=5_000)
        page.wait_for_timeout(400)
        page.evaluate("window.scrollTo({ top: 0, behavior: 'instant' })")
        page.wait_for_selector("#tab-dock:not(.collapsed)", timeout=5_000)
        page.wait_for_timeout(600)
        assert page.evaluate(sizes)[0] == wrap
    finally:
        ctx.close()


# ── 접힌 성서 원형의 눌림과 접고 펴는 전환 (이슈 #1308) ──

# 오디오 바가 보이게 한다: mp3 대신 빈 응답을 주고 그 오류를 듣지 않는다(test_audio.py `_KEEP_AUDIO_BAR`와 같다)
_KEEP_AUDIO_BAR = """
(() => {
  const add = HTMLAudioElement.prototype.addEventListener;
  HTMLAudioElement.prototype.addEventListener = function (type, listener, opts) {
    if (type === 'error') return;
    return add.call(this, type, listener, opts);
  };
})();
"""
# `act`를 실행하고 전환이 시작된 뒤(두 프레임) 페이지의 모든 전환을 `t`ms에 멈춘다. 전환의 가운데 프레임을 그대로 잰다. 스크롤 위치로 움직이는
# 것(홈의 읽던 위치의 페이드)은 시간으로 옮길 수 없어 뺀다
_PAUSE_AT = """async ([act, t]) => {
  new Function(act)();
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  for (const a of document.getAnimations()) if (a.timeline === document.timeline) { a.pause(); a.currentTime = t; }
}"""
# 탭 바, 탭, 오디오 바에서 돌고 있는 전환의 속성과 길이, 곡선
_DOCK_TRANSITIONS = """() => document.getAnimations()
  .filter((a) => a.transitionProperty && a.effect.target.closest('#tab-bar, #audio-bar'))
  .map((a) => { const t = a.effect.getTiming(), el = a.effect.target;
    return [el.id || (el.dataset.tab ? `tab-${el.dataset.tab}` : el.getAttribute('class')), a.transitionProperty, t.duration, t.easing]; })"""
_BAR_WIDTH = "() => document.querySelector('#tab-bar').getBoundingClientRect().width"
_IND_OPACITY = "() => getComputedStyle(document.querySelector('#tab-bar .tab-indicator')).opacity"
# 고른 탭의 원과 성서 탭 활성 원의 중심 거리(px)
_IND_OFF_BIBLE = """() => {
  const a = document.querySelector('#tab-bar .tab-indicator').getBoundingClientRect();
  const b = document.querySelector("#tab-bar [data-tab='bible'] .tab-icon-wrap").getBoundingClientRect();
  return Math.abs(a.left + a.width / 2 - (b.left + b.width / 2));
}"""
# 눌린 동안의 transform과 그 전환의 길이와 곡선
_PRESSED = """(sel) => {
  const cs = getComputedStyle(document.querySelector(sel));
  const list = (v) => v.split(/,(?![^(]*\\))/).map((x) => x.trim());   // cubic-bezier( , , , ) 안의 쉼표에서는 나누지 않는다
  const i = list(cs.transitionProperty).indexOf('transform');
  return [cs.transform, list(cs.transitionDuration)[i], list(cs.transitionTimingFunction)[i]];
}"""
# 끝이 있는 움직임만 끝낸다(끝없이 도는 움직임에 finish()를 부르면 예외가 난다)
_FINISH_ALL = "() => { for (const a of document.getAnimations()) if (a.effect?.getComputedTiming().endTime !== Infinity) a.finish(); }"
# 크기와 자리의 전환(색과 불투명도는 뺀다)
_LAYOUT_PROPS = ("max-width", "left", "right", "bottom", "transform")


def _reading_with_audio(browser, viewport):
    ctx = browser.new_context(viewport=viewport, user_agent=IPHONE_UA, has_touch=True, is_mobile=True,
                              service_workers="block")
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(_KEEP_AUDIO_BAR)
    page = ctx.new_page()
    page.route("**/data/audio/**", lambda route: route.fulfill(status=200, body=b"", content_type="audio/mpeg"))
    page.goto(f"{BASE_URL}/gen/1")
    page.wait_for_selector("#audio-bar:not([hidden]) .audio-open-btn", timeout=20_000)
    page.wait_for_selector("#tab-bar .tab-indicator.is-shown", timeout=5_000)
    return ctx, page


def test_collapsed_bible_circle_shrinks_like_the_search_circle_when_pressed(browser):
    """접힌 성서 원형을 누르면 검색 원형처럼 원형(탭 바) 전체가 같은 크기와 시간으로 줄어든다. 안쪽 아이콘은 따로 줄지 않는다(이슈 #1308)."""
    ctx, page = _reading_with_audio(browser, MOBILE_VIEWPORT)
    try:
        page.evaluate("window.scrollTo({ top: 600, behavior: 'instant' })")
        page.wait_for_selector("#tab-dock.collapsed", timeout=5_000)
        page.wait_for_timeout(400)
        page.locator("#tab-dock.collapsed .tab-item[data-tab='bible']").hover()
        page.mouse.down()
        page.wait_for_timeout(300)
        circle = page.evaluate(_PRESSED, "#tab-bar")
        icon = page.evaluate("() => getComputedStyle(document.querySelector(\"#tab-bar [data-tab='bible'] .tab-icon-wrap\")).transform")
        page.mouse.up()
        # 누르면 이동하지 않고 펼치기만 한다(ADR-030 §5)
        page.wait_for_selector("#tab-dock:not(.collapsed)", timeout=5_000)
        assert page.evaluate("() => location.pathname") == "/gen/1"
        # 검색 원형의 눌림. 원형 밖으로 옮긴 뒤 떼어 검색 화면으로 가지 않는다
        page.locator("#tab-search").hover()
        page.mouse.down()
        page.wait_for_timeout(300)
        search = page.evaluate(_PRESSED, "#tab-search")
        page.mouse.move(195, 300)
        page.mouse.up()
        assert circle == search, (circle, search)
        assert circle[0] == "matrix(0.88, 0, 0, 0.88, 0, 0)", circle
        assert icon == "none", icon
    finally:
        ctx.close()


def test_fold_and_unfold_move_as_one_motion_with_the_audio_bar(browser):
    """탭 바는 접고 펴는 동안 원형과 펼친 탭 바 사이의 폭을 끊김 없이 지나고, 그 전환(탭의 폭)은 오디오 바가 옮겨 가는 전환과
    길이와 곡선이 같다. 펼치는 동안 고른 탭의 원은 숨어 있다가 다 펼친 뒤 성서 탭 자리에서 나타난다(이슈 #1308)."""
    ctx, page = _reading_with_audio(browser, MOBILE_VIEWPORT)
    try:
        open_w = page.evaluate(_BAR_WIDTH)
        page.evaluate(_PAUSE_AT, ["window.scrollTo({ top: 600, behavior: 'instant' })", 125])
        assert page.evaluate("() => document.querySelector('#tab-dock').classList.contains('collapsed')")
        mid = page.evaluate(_BAR_WIDTH)
        assert 70 < mid < open_w - 10, (mid, open_w)
        assert page.evaluate(_IND_OPACITY) == "0", "접기 시작하면 원은 바로 숨는다"
        runs = page.evaluate(_DOCK_TRANSITIONS)
        props = {(r[0], r[1]) for r in runs}
        assert {("tab-home", "max-width"), ("tab-calendar", "max-width"),
                ("audio-bar", "left"), ("audio-bar", "right"), ("audio-bar", "bottom")} <= props, runs
        timing = {(r[2], r[3]) for r in runs if r[1] in _LAYOUT_PROPS}
        assert timing == {(250, "cubic-bezier(0.4, 0, 0.2, 1)")}, runs
        page.evaluate(_FINISH_ALL)
        page.wait_for_function(f"() => ({_DOCK_TRANSITIONS})().length === 0", timeout=3_000)
        assert round(page.evaluate(_BAR_WIDTH)) == 60

        # 펼치기: 접힌 원을 누른다
        page.evaluate(_PAUSE_AT, ["document.querySelector(\"#tab-dock.collapsed .tab-item[data-tab='bible']\").click()", 125])
        mid = page.evaluate(_BAR_WIDTH)
        assert 70 < mid < open_w - 10, (mid, open_w)
        assert page.evaluate("() => document.querySelector('#tab-dock').classList.contains('unfolding')")
        assert page.evaluate(_IND_OPACITY) == "0", "펼치는 동안 원은 숨어 있다"
        timing = {(r[2], r[3]) for r in page.evaluate(_DOCK_TRANSITIONS) if r[1] in _LAYOUT_PROPS}
        assert timing == {(250, "cubic-bezier(0.4, 0, 0.2, 1)")}, timing
        page.evaluate(_FINISH_ALL)
        page.wait_for_selector("#tab-dock:not(.unfolding)", state="attached", timeout=3_000)
        page.wait_for_function(f"() => ({_IND_OPACITY})() === '1'", timeout=3_000)
        assert page.evaluate(_IND_OFF_BIBLE) < 1
        page.evaluate(_FINISH_ALL)   # 다 펼친 뒤의 출렁임
        assert page.evaluate(_BAR_WIDTH) == open_w
    finally:
        ctx.close()


# 다 펼친 뒤 탭 바, 고른 탭의 원, 성서 아이콘에 도는 Web Animations(CSS 전환은 뺀다)와 그 키프레임 요약
_UNFOLD_WOBBLE = """async () => {
  const bar = document.querySelector('#tab-bar');
  const ind = bar.querySelector('.tab-indicator');
  const icon = bar.querySelector("[data-tab='bible'] .tab-icon");
  const own = (el) => el.getAnimations().filter((a) => !(a instanceof CSSTransition));
  for (let i = 0; i < 90 && !own(bar).length; i++) await new Promise((r) => requestAnimationFrame(r));
  const [b] = own(bar), [c] = own(ind), [g] = own(icon), [au] = own(document.querySelector('#audio-bar'));
  if (!b) return null;
  const audio = au ? { duration: au.effect.getTiming().duration, left: au.effect.getKeyframes().map((f) => parseFloat(f.marginLeft)),
    right: au.effect.getKeyframes().map((f) => parseFloat(f.marginRight)), startTime: au.startTime } : null;
  const widths = b.effect.getKeyframes().map((f) => parseFloat(f.width));
  return {
    duration: b.effect.getTiming().duration, widths, justify: [...new Set(b.effect.getKeyframes().map((f) => f.justifyContent))],
    circle: c ? { duration: c.effect.getTiming().duration, start: c.effect.getKeyframes()[0].opacity, startTime: c.startTime } : null,
    icon: g ? g.effect.getTiming().duration : null, barStart: b.startTime, audio,
  };
}"""


@pytest.mark.parametrize("how", ["tap", "top"])
def test_unfolded_bar_wobbles_rightward_with_the_bible_tab(browser, how):
    """접힌 원형을 누르거나 맨 위로 스크롤해 펼치면, 다 펼친 뒤 탭 바의 오른쪽 끝이 고른 탭의 원이 옮겨 가 닿은 뒤와 같은 세 주기로 지나쳤다
    돌아오며 멈추고(왼쪽 끝은 그대로), 같은 시간선에 원(나타나며)과 성서 아이콘이 고른 탭을 다시 누를 때처럼 출렁인다(사용자 결정 2026-12-28)."""
    ctx, page = _reading_with_audio(browser, MOBILE_VIEWPORT)
    try:
        open_w = page.evaluate(_BAR_WIDTH)
        left = page.evaluate("() => document.querySelector('#tab-bar').getBoundingClientRect().left")
        page.evaluate("window.scrollTo({ top: 600, behavior: 'instant' })")
        page.wait_for_selector("#tab-dock.collapsed", timeout=5_000)
        page.wait_for_timeout(400)
        if how == "tap":
            page.evaluate("document.querySelector(\"#tab-dock.collapsed .tab-item[data-tab='bible']\").click()")
        else:
            page.evaluate("window.scrollTo({ top: 0, behavior: 'instant' })")
        got = page.evaluate(_UNFOLD_WOBBLE)
        assert got is not None, "다 펼친 뒤 탭 바가 출렁이지 않는다"
        assert got["duration"] == 720, got
        widths = got["widths"]
        assert widths[0] == widths[-1] == open_w, got
        assert round(max(widths) - open_w, 1) == 7.0, got          # 첫 마루에서 7px 지나친다(세기 1)
        assert round(open_w - min(widths), 1) == 4.2, got          # 첫 골에서 그 60%만큼 돌아온다
        assert got["justify"] == ["flex-start"], got
        assert got["circle"] and got["circle"]["duration"] == 720 and float(got["circle"]["start"]) == 0, got
        assert got["icon"] == 720, got
        # 오디오 바는 같은 시간선에 양 끝이 바깥으로 7px 지나쳤다가 그 60%만큼 안으로 돌아온다(음수 여백이 바깥)
        audio = got["audio"]
        assert audio and audio["duration"] == 720 and audio["startTime"] == got["barStart"], got
        assert audio["left"] == audio["right"], got
        assert round(min(audio["left"]), 1) == -7.0 and round(max(audio["left"]), 1) == 4.2, got
        assert audio["left"][0] == audio["left"][-1] == 0, got
        # 움직이는 동안 왼쪽 끝은 그대로이고, 탭을 왼쪽에 붙이는 인라인 스타일이 있다가 끝나면 거둔다
        page.wait_for_timeout(90)
        assert page.evaluate("() => document.querySelector('#tab-bar').getBoundingClientRect().left") == left
        assert page.evaluate("() => document.querySelector('#tab-bar').style.justifyContent") == "flex-start"
        page.wait_for_timeout(800)
        assert page.evaluate(_BAR_WIDTH) == open_w
        assert page.evaluate("() => document.querySelector('#tab-bar').style.justifyContent") == ""
        assert page.evaluate("() => getComputedStyle(document.querySelector('#audio-bar')).marginLeft") == "0px"
        assert page.evaluate(_IND_OFF_BIBLE) < 1
    finally:
        ctx.close()


def test_circle_stays_hidden_when_a_route_change_unfolds_the_bar(browser):
    """접힌 장에서 다른 탭의 화면으로 가 탭 바가 펼쳐지는 동안에도 원은 숨어 있고, 다 펼친 뒤 그 탭 자리에서 나타난다(이슈 #1308 리뷰)."""
    ctx, page = _reading_with_audio(browser, MOBILE_VIEWPORT)
    try:
        page.evaluate("window.scrollTo({ top: 600, behavior: 'instant' })")
        page.wait_for_selector("#tab-dock.collapsed", timeout=5_000)
        page.wait_for_timeout(400)
        page.evaluate(_PAUSE_AT, ["navigate('/')", 125])
        assert page.evaluate("() => document.querySelector('#tab-dock').classList.contains('unfolding')")
        assert page.evaluate(_IND_OPACITY) == "0", "펼치는 동안 원은 숨어 있다"
        page.evaluate(_FINISH_ALL)
        page.wait_for_selector("#tab-dock:not(.unfolding)", state="attached", timeout=3_000)
        page.wait_for_function(f"() => ({_IND_OPACITY})() === '1'", timeout=3_000)
        off = page.evaluate("""() => {
          const a = document.querySelector('#tab-bar .tab-indicator').getBoundingClientRect();
          const b = document.querySelector("#tab-bar [data-tab='home'] .tab-icon-wrap").getBoundingClientRect();
          return Math.abs(a.left + a.width / 2 - (b.left + b.width / 2));
        }""")
        assert off < 1, off
        # 화면을 옮겨 펼칠 때는 출렁이지 않는다
        assert page.evaluate("() => document.querySelector('#tab-bar').getAnimations().filter((a) => !(a instanceof CSSTransition)).length") == 0
    finally:
        ctx.close()


def test_fold_and_unfold_snap_with_reduced_motion(browser):
    """움직임 줄이기 설정이면 접고 펴는 전환이 없고, 펼치면 원이 바로 성서 탭 자리에 선다(이슈 #1308)."""
    ctx, page = _reading_with_audio(browser, MOBILE_VIEWPORT)
    try:
        page.emulate_media(reduced_motion="reduce")
        page.evaluate("window.scrollTo({ top: 600, behavior: 'instant' })")
        page.wait_for_selector("#tab-dock.collapsed", timeout=5_000)
        assert page.evaluate(_DOCK_TRANSITIONS) == []
        assert round(page.evaluate(_BAR_WIDTH)) == 60
        page.evaluate("document.querySelector(\"#tab-dock.collapsed .tab-item[data-tab='bible']\").click()")
        assert page.evaluate(_DOCK_TRANSITIONS) == []
        assert not page.evaluate("() => document.querySelector('#tab-dock').classList.contains('unfolding')")
        # 원은 다음 프레임에 성서 탭 자리에 놓인다(불투명도는 곧바로 1이라 자리를 기다린다)
        page.wait_for_function(f"() => ({_IND_OPACITY})() === '1' && ({_IND_OFF_BIBLE})() < 1", timeout=3_000)
        # 다 펼친 뒤의 출렁임도 없다
        assert page.evaluate("() => document.querySelector('#tab-bar').getAnimations().length") == 0
    finally:
        ctx.close()


def test_landscape_keeps_the_bar_open_without_width_transitions(browser):
    """가로 화면은 스크롤 축소에도 탭 바를 펴 둔다: 탭의 폭이 바뀌지 않아 펼칠 때 원을 숨기지 않는다(ADR-030 §5 「가로 모드」, 이슈 #1308)."""
    ctx, page = _reading_with_audio(browser, {"width": 844, "height": 390})
    try:
        open_w = page.evaluate(_BAR_WIDTH)
        page.evaluate("window.scrollTo({ top: 600, behavior: 'instant' })")
        page.wait_for_selector("#tab-dock.collapsed", timeout=5_000)
        assert [r for r in page.evaluate(_DOCK_TRANSITIONS) if r[0] != "audio-bar" and r[1] in _LAYOUT_PROPS] == []
        page.wait_for_timeout(400)
        assert page.evaluate(_BAR_WIDTH) == open_w
        assert page.evaluate(_IND_OPACITY) == "1"
        page.evaluate("window.scrollTo({ top: 0, behavior: 'instant' })")
        page.wait_for_selector("#tab-dock:not(.collapsed)", state="attached", timeout=5_000)
        assert not page.evaluate("() => document.querySelector('#tab-dock').classList.contains('unfolding')")
        assert page.evaluate(_IND_OPACITY) == "1"
    finally:
        ctx.close()


# Safari(WebKit)는 모듈 스크립트를 스타일시트가 오기 전에 실행할 수 있다(Chromium은 기다린다. pitfalls §41).
# 그 순서를 Chromium에서 만든다. 문서에서 `style.css` 링크를 빼고, 모듈 스크립트가 다 실행된 뒤
# (`DOMContentLoaded` 이벤트) 넣는다. 늦게 넣은 스타일시트도 `load` 이벤트를 늦춘다.
_CSS_LINK = '<link rel="stylesheet" href="/css/style.css">'
_LATE_CSS = """document.addEventListener('DOMContentLoaded', () => {
    const l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = '/css/style.css';
    document.head.appendChild(l);
});"""
# [인디케이터 폭, 홈 활성 원 폭, 두 중심의 거리(px, 반올림)]. 폭은 `sizeTabIndicator`처럼 `offsetWidth`(정수)로 잰다.
_IND_VS_HOME = """() => {
    const ind = document.querySelector('#tab-bar .tab-indicator');
    const wrap = document.querySelector("#tab-bar [data-tab='home'] .tab-icon-wrap");
    const a = ind.getBoundingClientRect(), b = wrap.getBoundingClientRect();
    return [ind.offsetWidth, wrap.offsetWidth, Math.round(Math.abs(a.left + a.width / 2 - (b.left + b.width / 2)))];
}"""


def _open_with_late_css(ctx, path):
    def strip_css(route):
        res = route.fetch()
        body = res.text()
        assert _CSS_LINK in body
        route.fulfill(response=res, body=body.replace(_CSS_LINK, ""))
    ctx.add_init_script(_LATE_CSS)
    page = ctx.new_page()
    page.route(lambda url: url.startswith(BASE_URL) and "." not in url.rsplit("/", 1)[-1], strip_css)
    page.goto(f"{BASE_URL}{path}")   # `load` 이벤트까지 기다린다(늦게 넣은 `style.css` 포함)
    page.wait_for_selector("#tab-bar .tab-indicator.is-shown", timeout=5_000)
    page.wait_for_timeout(300)
    return page


def test_indicator_ignores_a_measure_taken_before_the_stylesheet(mobile_context):
    """CSS가 적용되기 전에는 아이콘 SVG가 줄 너비만큼 커져, 활성 원을 재면 화면 너비가 나온다. 그 값을 쓰면 화면만 한
    회색 원이 탭 바 뒤에 남았다(아이폰, 2026-11-02). 인디케이터는 56px이고 홈 탭의 활성 원과 중심이 같다."""
    page = _open_with_late_css(mobile_context, "/")
    ind, wrap, offset = page.evaluate(_IND_VS_HOME)
    assert (ind, wrap, offset) == (56, 56, 0), (ind, wrap, offset)


def test_indicator_measures_again_once_the_stylesheet_arrives_at_240px(browser):
    """240px처럼 슬롯이 줄어드는 폭에서는 CSS 기본값(56px)이 아니라 줄어든 활성 원에 맞춰야 한다. 처음 로드의 측정을
    건너뛰었으면 스타일시트까지 받은 뒤 다시 잰다."""
    ctx = browser.new_context(viewport={"width": 240, "height": 640}, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    try:
        page = _open_with_late_css(ctx, "/")
        ind, wrap, offset = page.evaluate(_IND_VS_HOME)
        assert wrap < 56 and ind == wrap and offset == 0, (ind, wrap, offset)
    finally:
        ctx.close()


# ── 수정 키 클릭 (PR #348 리뷰) ──

# 스크롤을 옮긴 기록을 window.__scrollLog에 모은다. 스크롤 함수의 호출(값과 호출한 곳)과 scroll 이벤트(그때의 scrollY)다.
# 시험이 실패할 때 무엇이 스크롤을 옮겼는지 남긴다. CI에서 scrollY 1로 실패한 까닭을 이 기록으로 찾았다(known-issues §128).
SCROLL_LOG = """
(() => {
  const log = (window.__scrollLog = []);
  const t0 = performance.now();
  const at = () => Math.round(performance.now() - t0);
  const wrap = (obj, name) => {
    const f = obj[name];
    obj[name] = function (...args) {
      const stack = (new Error().stack || '').split('\\n').slice(2, 6).map((x) => x.trim()).join(' < ');
      log.push({ t: at(), call: name, args: JSON.stringify(args), y: window.scrollY, stack });
      return f.apply(this, args);
    };
  };
  wrap(window, 'scrollTo');
  wrap(window, 'scroll');
  wrap(window, 'scrollBy');
  wrap(Element.prototype, 'scrollIntoView');
  addEventListener('scroll', () => log.push({ t: at(), event: 'scroll', y: window.scrollY }), { passive: true });
})();
"""


def test_modifier_click_on_tab_leaves_no_scroll_restore_behind(mobile_context):
    """⌘ · Ctrl-클릭으로 캘린더 탭을 새 탭에 열어도 이 화면은 그대로이고, 다음 링크 이동(PUSH)은 뷰가 정한 스크롤(장 최상단)을
    지킨다 — 그전엔 탭 처리기가 복원 요청을 먼저 세워 두어 그것이 남아, 다음 이동이 옛 스크롤 위치로 튀었다."""
    page = mobile_context.new_page()
    page.add_init_script(SCROLL_LOG)
    page.goto(f"{BASE_URL}/gen/1")
    page.wait_for_selector("article.chapter-text .verse", timeout=8_000)
    page.evaluate("window.scrollTo({ top: 600, behavior: 'instant' })")   # /gen/1 을 떠날 때 600 이 기억된다
    page.wait_for_timeout(200)
    page.evaluate("navigate('/settings')")
    page.wait_for_url("**/settings")
    page.wait_for_selector("#tab-dock:not(.collapsed)", timeout=5_000)
    with mobile_context.expect_page(timeout=5_000) as opened:
        page.locator("#tab-bar [data-tab='calendar']").click(modifiers=["ControlOrMeta"])
    opened.value.close()
    assert page.url.endswith("/settings")
    page.evaluate("window.__scrollLog.length = 0")   # 장을 다시 연 뒤의 기록만 남긴다
    page.evaluate("navigate('/gen/1')")           # 링크 이동과 같은 PUSH — 복원 요청 없음
    page.wait_for_selector("article.chapter-text .verse", timeout=8_000)
    # 장을 열면 맨 위로 바로 간다(`behavior: "instant"`, known-issues §128). 그전에는 루트의 `scroll-behavior: smooth`를 따라
    # 600에서 0까지 400ms쯤 움직였다. 옛 위치로 튀면 0이 아니다. 실패하면 스크롤 기록(호출한 곳과 값)을 출력한다.
    y = page.evaluate("window.scrollY")
    if y != 0:
        trail = "\n".join(json.dumps(e, ensure_ascii=False) for e in page.evaluate("window.__scrollLog.slice(-40)"))
        pytest.fail(f"장을 다시 연 뒤 scrollY가 {y}다(0이어야 한다). 스크롤 기록:\n{trail}")
    page.wait_for_timeout(300)   # 0에 이른 뒤 다른 곳으로 옮기지 않는다
    assert page.evaluate("window.scrollY") == 0


def _fail_with_trail(page, what):
    y = page.evaluate("window.scrollY")
    trail = "\n".join(json.dumps(e, ensure_ascii=False) for e in page.evaluate("window.__scrollLog.slice(-40)"))
    pytest.fail(f"{what} scrollY가 {y}다. 스크롤 기록:\n{trail}")


def test_prologue_opens_at_top_at_once(mobile_context):
    """스크롤한 장에서 머리말로 가면 머리말은 맨 위에서 바로 열린다. 루트의 `scroll-behavior: smooth`를 따라 이전 위치에서
    움직이지 않는다(known-issues §128, `renderPrologue`)."""
    page = mobile_context.new_page()
    page.add_init_script(SCROLL_LOG)
    page.goto(f"{BASE_URL}/gen/1")
    page.wait_for_selector("article.chapter-text .verse", timeout=8_000)
    page.evaluate("window.scrollTo({ top: 600, behavior: 'instant' })")
    page.wait_for_timeout(200)
    page.evaluate("navigate('/sir/prologue')")
    page.wait_for_selector("article.prologue-text p", timeout=8_000)
    if page.evaluate("window.scrollY") != 0:
        _fail_with_trail(page, "머리말을 연 바로 뒤")


def test_back_restores_remembered_scroll_at_once(mobile_context):
    """뒤로 가기로 장에 돌아오면 기억한 스크롤 위치로 바로 간다. 그전에는 되살리는 스크롤(`onRouteEnd`, tab-history.js)이 루트의
    `smooth`를 따라 맨 위에서 그 위치까지 400ms쯤 움직였다(known-issues §128)."""
    page = mobile_context.new_page()
    page.add_init_script(SCROLL_LOG)
    page.goto(f"{BASE_URL}/gen/1")
    page.wait_for_selector("article.chapter-text .verse", timeout=8_000)
    page.evaluate("window.scrollTo({ top: 800, behavior: 'instant' })")   # /gen/1 을 떠날 때 800 이 기억된다
    page.wait_for_timeout(200)
    page.evaluate("navigate('/gen/2')")
    page.wait_for_url("**/gen/2")
    page.wait_for_function("() => window.scrollY === 0", timeout=3_000)
    page.evaluate("window.__scrollLog.length = 0")
    page.evaluate("history.back()")
    # 되살리는 호출(scrollTo 800)이 실행된 바로 뒤의 위치를 읽는다. 움직이는 중이면 800이 아니다.
    page.wait_for_function(
        "() => window.__scrollLog.some((e) => e.call === 'scrollTo' && e.args.includes('800'))", timeout=8_000)
    if page.evaluate("window.scrollY") != 800:
        _fail_with_trail(page, "뒤로 가기로 장에 돌아온 바로 뒤")


def test_back_while_the_next_screen_loads_keeps_the_remembered_scroll(mobile_context):
    """다음 장을 받는 동안에는 앞 장 대신 「불러오는 중」 화면이 있어 스크롤이 0이다. 그때 뒤로 가면 그 0을 앞 장의 자리로 적어, 읽던 자리가 아니라 장의 맨 위로
    돌아왔다(#1063). 떠날 때 적은 자리로 돌아간다. 받는 동안 두 번 옮겨도(앞으로, 다시 뒤로) 같다."""
    page = mobile_context.new_page()
    held = []
    page.route("**/data/bible/exod-3.json*", lambda route: held.append(route))
    page.goto(f"{BASE_URL}/gen/1")
    page.wait_for_selector("article.chapter-text .verse", timeout=8_000)
    page.evaluate("window.scrollTo({ top: 800, behavior: 'instant' })")
    page.wait_for_timeout(200)
    page.evaluate("navigate('/exod/3')")
    page.wait_for_function("() => !document.querySelector('article.chapter-text .verse') && scrollY === 0")
    page.evaluate("history.back()")
    page.wait_for_selector("article.chapter-text .verse", timeout=8_000)
    page.wait_for_function("() => window.tabHistory.shownPath() === '/gen/1'")
    page.wait_for_timeout(200)
    assert page.evaluate("scrollY") == 800
    for route in held:
        route.abort()


# 다음 프레임에 할 일(requestAnimationFrame)을 `window.__rafHold`가 참인 동안 모아 두고, `__rafFlush()`가 한꺼번에 실행한다.
HOLD_RAF = """
(() => {
  const raf = window.requestAnimationFrame.bind(window);
  const held = [];
  window.__rafHold = false;
  window.requestAnimationFrame = (cb) => (window.__rafHold ? (held.push(cb), 0) : raf(cb));
  window.__rafFlush = () => { window.__rafHold = false; held.splice(0).forEach((cb) => cb(performance.now())); };
})();
"""


def test_late_restore_frame_does_not_move_the_next_screen(mobile_context):
    """되살리기가 다음 프레임에 한 번 더 하는 스크롤은 그사이 다른 화면으로 갔으면 하지 않는다. 늦게 실행된 프레임이 다음 화면을 앞 화면의
    위치로 옮겼다. 부드러운 스크롤일 때는 다음 화면의 스크롤이 그것을 멈췄지만, 바로 가는 스크롤은 그대로 남았다(PR #920 CI의 달력 목록)."""
    page = mobile_context.new_page()
    page.add_init_script(SCROLL_LOG)
    page.add_init_script(HOLD_RAF)
    page.goto(f"{BASE_URL}/gen/1")
    page.wait_for_selector("article.chapter-text .verse", timeout=8_000)
    page.evaluate("window.scrollTo({ top: 800, behavior: 'instant' })")   # /gen/1 을 떠날 때 800 이 기억된다
    page.wait_for_timeout(200)
    page.evaluate("navigate('/gen/2')")
    page.wait_for_url("**/gen/2")
    page.wait_for_function("() => window.scrollY === 0", timeout=3_000)
    page.evaluate("window.__scrollLog.length = 0; window.__rafHold = true")
    page.evaluate("history.back()")
    page.wait_for_function(   # 프레임을 붙잡아 두었으므로 기다림도 프레임 대신 시간으로 확인한다
        "() => window.__scrollLog.some((e) => e.call === 'scrollTo' && e.args.includes('800'))", polling=50, timeout=8_000)
    page.evaluate("navigate('/gen/3')")           # 되살리기의 다음 프레임이 실행되기 전에 다른 장으로 간다
    page.wait_for_url("**/gen/3")
    page.wait_for_function("() => document.querySelector('.verse') && location.pathname === '/gen/3' && window.scrollY === 0",
                           polling=50, timeout=8_000)
    page.evaluate("window.__rafFlush()")
    page.wait_for_timeout(100)
    if page.evaluate("window.scrollY") != 0:
        _fail_with_trail(page, "다음 장을 연 뒤 늦은 프레임이 실행되고")


def test_tab_bar_moves_up_while_the_fixed_rectangle_is_taller_than_the_window(mobile_context):
    """known-issues §93: an iPhone home screen app sometimes opens with the rectangle that fixed boxes are laid out
    against taller than the window by the height of the status bar (the screen diagnostic of 2026-12-03: innerHeight
    812, the fixed rectangle 874), and the tab bar sat 62pt below the visible bottom. tabbar.js moves the bars at the
    bottom up by that surplus and leaves the top bar where it is. Only in the home screen app (`navigator.standalone`),
    where the state was measured. Chromium cannot make the two differ, so `innerHeight` is replaced by hand."""
    state = """() => {
        const root = document.documentElement;
        const top = (sel) => Math.round(document.querySelector(sel).getBoundingClientRect().top * 10) / 10;
        return { on: root.classList.contains('vv-shifted'), shift: root.style.getPropertyValue('--vv-shift'),
                 bottom: root.style.getPropertyValue('--vv-bottom-shift'), dock: top('#tab-dock'), bar: top('#sticky-group'),
                 inner: window.innerHeight };
    }"""
    surplus = 62
    shrink = f"""() => {{
        const own = Object.getOwnPropertyDescriptor(window, 'innerHeight');
        const real = window.innerHeight;
        Object.defineProperty(window, 'innerHeight', {{ get: () => real - {surplus}, configurable: true }});
        window.__restoreInnerHeight = () => Object.defineProperty(window, 'innerHeight', own);
        window.dispatchEvent(new Event('resize'));
    }}"""
    two_frames = "() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(() => done(null))))"

    def open_settings_page(standalone):
        page = mobile_context.new_page()
        if standalone:
            page.add_init_script("Object.defineProperty(Navigator.prototype, 'standalone', { get: () => true, configurable: true });")
        page.goto(f"{BASE_URL}/settings")
        page.wait_for_selector(".settings-view .btn-group")
        page.wait_for_selector("#tab-dock")
        return page

    page = open_settings_page(standalone=True)
    before = page.evaluate(state)
    assert before["on"] is False and before["shift"] == "" and before["bottom"] == "", before

    page.evaluate(shrink)
    page.wait_for_function("() => document.documentElement.classList.contains('vv-shifted')")
    during = page.evaluate(state)
    assert during["inner"] == before["inner"] - surplus, "precondition: the window reads shorter"
    assert during["shift"] == "0px" and during["bottom"] == f"-{surplus}px", during
    assert during["dock"] == before["dock"] - surplus, (before, during)
    assert during["bar"] == before["bar"], "the top bar stays: only the bottom of the rectangle is off screen"

    page.evaluate("() => { window.__restoreInnerHeight(); window.dispatchEvent(new Event('resize')); }")
    page.wait_for_function("() => !document.documentElement.classList.contains('vv-shifted')")
    assert page.evaluate(state) == before, "back at the real height (not a missing one) nothing is moved"
    page.close()

    # A browser tab: the same numbers move nothing.
    page = open_settings_page(standalone=False)
    before = page.evaluate(state)
    page.evaluate(shrink)
    page.evaluate(two_frames)
    during = page.evaluate(state)
    assert during["inner"] == before["inner"] - surplus
    assert {**during, "inner": before["inner"]} == before, during


@pytest.mark.parametrize("shift,surplus", [(337, 0), (62, 62), (0, 62)])
def test_dialogs_sheets_and_scrims_stay_on_the_visible_page(mobile_context, shift, surplus):
    """known-issues §88: an iPhone came back from another app with its keyboard's height still taken off the visible page
    (the diagnostics of 2026-12-17: visualViewport 425 of 762, offsetTop 337), so what is fixed stood 337px too high. The
    scrims cover the visible page, the sheets stand on its bottom edge and the dialogs in its middle, also while the fixed
    rectangle is taller than the window (§93, surplus 62). Chromium cannot slide the visible page, so the lengths bars.js
    would set are set by hand and the visible page is worked out from them: `shift` px down the fixed rectangle, `surplus`
    px shorter than it."""
    page = mobile_context.new_page()
    page.goto(f"{BASE_URL}/settings")
    page.wait_for_selector(".settings-view .btn-group")
    page.wait_for_selector("#tab-dock")
    page.evaluate(ADD_STYLE_RULE, "*, *::before, *::after { animation: none !important; transition: none !important; }")
    boxes = page.evaluate("""([shift, surplus]) => {
        const root = document.documentElement;
        const kinds = {
            scrim: ['#diag-scrim', '#update-scrim', '#install-scrim', '#bookmark-scrim', '#bm-save-scrim', '#bm-confirm-scrim',
                    '#drive-disconnect-scrim', '#church-consent-scrim', '.book-filter-scrim', '.profile-crop-scrim', '.side-panel-scrim'],
            sheet: ['#cite-sheet', '#audio-sheet', '#propers-sheet', '#type-sheet', '#bookmark-drawer', '.book-filter-sheet'],
            dialog: ['#diag-modal', '#update-modal', '#install-modal', '#bm-save-modal', '#bm-new-folder-modal', '#bm-confirm-modal',
                     '#bm-merge-modal', '#bm-import-modal', '#bm-move-modal', '#drive-disconnect-modal', '#church-consent-modal', '.profile-crop'],
        };
        const height = innerHeight;   // of the fixed rectangle, here the window's
        const out = [];
        for (const [kind, selectors] of Object.entries(kinds)) for (const sel of selectors) {
            // Some are made when first opened: an empty element with the name takes the same rules.
            let node = document.querySelector(sel);
            const made = !node;
            if (made) {
                node = document.createElement('div');
                node[sel[0] === '#' ? 'id' : 'className'] = sel.slice(1);
                document.body.append(node);
            }
            const was = node.hidden;
            node.hidden = false;
            const at = () => { const r = node.getBoundingClientRect(); return { top: r.top, bottom: r.bottom, middle: (r.top + r.bottom) / 2 }; };
            const before = at();
            root.classList.add('vv-shifted');
            root.style.setProperty('--vv-shift', `${shift}px`);
            root.style.setProperty('--vv-bottom-shift', `${shift - surplus}px`);
            const now = at();
            root.classList.remove('vv-shifted');
            root.style.removeProperty('--vv-shift');
            root.style.removeProperty('--vv-bottom-shift');
            node.hidden = was;
            if (made) node.remove();
            out.push({ kind, sel, before, now });
        }
        return { height, out };
    }""", [shift, surplus])
    top, bottom = shift, shift + boxes["height"] - surplus   # the visible page, in the fixed rectangle's coordinates
    for box in boxes["out"]:
        before, now, sel = box["before"], box["now"], box["sel"]
        if box["kind"] == "scrim":
            assert now["top"] <= top and now["bottom"] >= bottom, (sel, box, top, bottom)
        elif box["kind"] == "sheet":
            assert before["bottom"] == pytest.approx(boxes["height"], abs=1), (sel, "precondition: on the bottom edge")
            assert now["bottom"] == pytest.approx(bottom, abs=1), (sel, box, bottom)
        else:
            assert before["middle"] == pytest.approx(boxes["height"] / 2, abs=1), (sel, "precondition: in the middle")
            assert now["middle"] == pytest.approx((top + bottom) / 2, abs=1), (sel, box, top, bottom)
    page.close()


def test_side_panels_follow_the_top_bar_in_every_mode_while_the_visible_page_is_shifted(desktop_context):
    """The same sheets stand beside the screen on the large layout, placed from the top bar: they move by the top bar's
    length (`--vv-shift`), the covering one too, not by the bottom bars' as the phone's sheets do (known-issues §88)."""
    page = desktop_context.new_page()
    page.goto(f"{BASE_URL}/settings")
    wait_app_ready(page)
    page.evaluate(ADD_STYLE_RULE, "*, *::before, *::after { animation: none !important; transition: none !important; }")
    moved = page.evaluate("""() => {
        const root = document.documentElement;
        const out = {};
        for (const id of ['cite-sheet', 'bookmark-drawer', 'propers-sheet']) for (const mode of ['dock', 'float', 'popover', 'cover']) {
            const panel = document.getElementById(id);
            panel.hidden = false;
            panel.dataset.sideMode = mode;
            const before = panel.getBoundingClientRect().top;
            root.classList.add('vv-shifted');
            root.style.setProperty('--vv-shift', '62px');
            root.style.setProperty('--vv-bottom-shift', '20px');
            out[`${id} ${mode}`] = Math.round(panel.getBoundingClientRect().top - before);
            root.classList.remove('vv-shifted');
            root.style.removeProperty('--vv-shift');
            root.style.removeProperty('--vv-bottom-shift');
            delete panel.dataset.sideMode;
            panel.hidden = true;
        }
        return out;
    }""")
    assert len(moved) == 12 and set(moved.values()) == {62}, moved
    page.close()


def test_a_notice_is_placed_again_when_only_the_shift_changes(mobile_context):
    """bars.js가 막대를 옮기면(html의 클래스와 두 길이) 떠 있는 하단 알림의 자리도 다시 잰다(known-issues §88). 입력란의 포커스가 빠지고
    0.6초 뒤의 보정은 스크롤이나 resize 이벤트 없이 적용되어, 저장하자마자 뜬 알림이 보정 전에 잰 자리에 남았다."""
    page = mobile_context.new_page()
    page.goto(f"{BASE_URL}/settings")
    wait_app_ready(page)
    page.evaluate("""() => {
        const note = document.createElement('div');
        note.className = 'snackbar';
        note.textContent = '알림 시험';
        document.getElementById('notice-stack').append(note);
    }""")
    bottom = "() => parseFloat(document.getElementById('notice-stack').style.getPropertyValue('--notice-bottom'))"
    page.wait_for_function(f"() => ({bottom})() > 0")
    page.wait_for_timeout(600)   # the notice's own motion, whose end measures as well
    before = page.evaluate(bottom)
    page.evaluate("""() => {
        const root = document.documentElement;
        root.style.setProperty('--vv-shift', '0px');
        root.style.setProperty('--vv-bottom-shift', '-62px');
        root.classList.add('vv-shifted');
    }""")
    page.wait_for_timeout(300)
    assert page.evaluate(bottom) == pytest.approx(before + 62, abs=1), "measured from where the tab bar stands now"
    page.close()


# 탭 아이콘마다 Regular와 Fill 두 그림의 불투명도(ADR-108 §2). 바뀌는 동안이 아니라 다 바뀐 뒤를 읽는다
ICON_FILLS = """(sel) => [...document.querySelectorAll(sel)].map((svg) => ({
  regular: getComputedStyle(svg.querySelector('.icon-regular')).opacity,
  fill: getComputedStyle(svg.querySelector('.icon-fill')).opacity }))"""


def test_chosen_tab_draws_the_fill_icon_and_the_others_regular(mobile_context):
    """고른 탭은 Phosphor의 Fill, 나머지 탭은 Regular다. 검색 화면에서는 검색 원형이 Fill이다(ADR-088 §6, ADR-108 §2)."""
    page = mobile_context.new_page()
    page.goto(f"{BASE_URL}/gen/1")
    wait_app_ready(page)
    page.wait_for_selector("#tab-bar .tab-item[data-tab='bible'][aria-current='page']", timeout=10_000)
    page.wait_for_timeout(400)
    tabs = page.evaluate(ICON_FILLS, "#tab-bar .tab-item:not([hidden]) .tab-icon")
    assert tabs == [{"regular": "1", "fill": "0"}, {"regular": "0", "fill": "1"}, {"regular": "1", "fill": "0"}], tabs
    assert page.evaluate(ICON_FILLS, "#tab-search .tab-search-icon") == [{"regular": "1", "fill": "0"}]
    page.goto(f"{BASE_URL}/search?q=%EC%82%AC%EB%9E%91")
    page.wait_for_selector("#tab-search.active", timeout=10_000)
    page.wait_for_timeout(400)
    assert page.evaluate(ICON_FILLS, "#tab-search .tab-search-icon") == [{"regular": "0", "fill": "1"}]
    assert all(t == {"regular": "1", "fill": "0"} for t in page.evaluate(ICON_FILLS, "#tab-bar .tab-item:not([hidden]) .tab-icon"))


def test_large_top_bar_tab_draws_the_fill_icon(desktop_context):
    """큰 화면 상단 바의 고른 탭도 Fill이다(ADR-088 §6, ADR-108 §2)."""
    page = desktop_context.new_page()
    page.set_viewport_size({"width": 1280, "height": 860})
    page.goto(f"{BASE_URL}/calendar")
    wait_app_ready(page)
    page.wait_for_selector("#header-calendar[aria-current='page']", timeout=10_000)
    page.wait_for_timeout(400)
    links = page.evaluate(ICON_FILLS, "#header-nav .header-nav-link svg")
    assert links == [{"regular": "1", "fill": "0"}, {"regular": "1", "fill": "0"}, {"regular": "0", "fill": "1"}], links


def test_tab_press_and_fill_change_move_unless_motion_is_reduced(browser):
    """탭과 검색 원형의 눌림, Regular와 Fill의 바뀜은 전환으로 움직이고, 움직임 줄이기에서는 전환이 없다(ADR-108 §2)."""
    for reduce in (False, True):
        ctx = browser.new_context(viewport={"width": 390, "height": 844}, user_agent=IPHONE_UA, has_touch=True, is_mobile=True,
                                  reduced_motion="reduce" if reduce else "no-preference")
        ctx.add_init_script(CLEAR_APP_STORAGE)
        page = ctx.new_page()
        page.goto(f"{BASE_URL}/gen/1")
        wait_app_ready(page)
        page.wait_for_selector("#tab-bar .tab-item[aria-current='page']", timeout=10_000)
        props = page.evaluate("""() => {
            const t = (sel) => { const s = getComputedStyle(document.querySelector(sel));
              return s.transitionProperty.split(', ').filter((p, i) => parseFloat(s.transitionDuration.split(', ')[i] || s.transitionDuration) > 0); };
            return { wrap: t('#tab-bar .tab-icon-wrap'), fill: t('#tab-bar .icon-fill'), search: t('#tab-search') }; }""")
        if reduce:
            assert props == {"wrap": [], "fill": [], "search": []}, props
        else:
            assert "transform" in props["wrap"] and "opacity" in props["fill"] and "transform" in props["search"], props
        ctx.close()


# 탭 바의 원과 아이콘에 돌고 있는 Web Animations(CSS의 전환과 키프레임은 빼고)를 그 요소의 탭 이름과 함께 기록한다
_RECORD_MOVES = """window.__moves = [];
  const orig = Element.prototype.animate;
  Element.prototype.animate = function (...args) {
    window.__moves.push(this.classList.contains('tab-indicator') ? 'indicator' : this.closest('.tab-item')?.dataset.tab ?? '?');
    return orig.apply(this, args);
  };"""

# 원의 지금 자리와 크기, 탭 바의 안쪽, 고른 탭의 원의 쉬는 자리
_INDICATOR = """() => { const bar = document.querySelector('#tab-bar'); const ind = bar.querySelector('.tab-indicator');
  const tab = bar.querySelector('.tab-item[aria-current="page"] .tab-icon-wrap');
  const r = (e) => { const b = e.getBoundingClientRect(); return [b.left, b.top, b.right, b.bottom].map((v) => Math.round(v * 10) / 10); };
  const cs = getComputedStyle(bar);
  const inner = bar.getBoundingClientRect();
  return { ind: r(ind), tab: r(tab), inner: [inner.left + parseFloat(cs.borderLeftWidth), inner.top + parseFloat(cs.borderTopWidth),
    inner.right - parseFloat(cs.borderRightWidth), inner.bottom - parseFloat(cs.borderBottomWidth)],
    moving: ind.getAnimations().filter((a) => !(a instanceof CSSTransition)).length }; }"""


def test_chosen_icon_pops_only_when_the_circle_slides_from_another_tab(mobile_context):
    """다른 탭으로 옮기면 원이 출렁이며 옮겨 가고 새로 고른 아이콘만 튀어 오른다. 처음 그릴 때는 움직이지 않는다(ADR-108 §2, 이슈 #1206)."""
    page = mobile_context.new_page()
    page.add_init_script(_RECORD_MOVES)
    page.goto(f"{BASE_URL}/gen/1")
    wait_app_ready(page)
    page.wait_for_selector("#tab-bar .tab-item[data-tab='bible'][aria-current='page']", timeout=10_000)
    page.wait_for_timeout(500)
    assert page.evaluate("() => window.__moves") == []
    page.click("#tab-bar .tab-item[data-tab='calendar']")
    page.wait_for_selector("#tab-bar .tab-item[data-tab='calendar'][aria-current='page']", timeout=10_000)
    # 움직임의 길이(--tab-liquid-travel + --tab-liquid-wobble)에 묶이지 않게, 고정 시간 대신 원의 움직임이 끝나기를 기다린다
    page.wait_for_function("() => document.querySelector('#tab-bar .tab-indicator').getAnimations().every((a) => a instanceof CSSTransition)",
                           timeout=5_000)
    # 한 번의 이동에 위치를 두 번 정할 수 있다(같은 프레임이라 한 번의 움직임으로 보인다). 다른 탭은 움직이지 않는다
    assert set(page.evaluate("() => window.__moves")) == {"indicator", "calendar"}
    # 움직임이 끝나면 원은 고른 탭의 원 자리에 있다
    st = page.evaluate(_INDICATOR)
    assert st["moving"] == 0 and all(abs(a - b) <= 0.6 for a, b in zip(st["ind"], st["tab"])), st


def test_liquid_move_stays_inside_the_bar_and_ends_on_the_tab(mobile_context):
    """원은 가는 쪽으로 늘어났다 목적지를 지나쳐 출렁이고 멈추지만, 끝 탭에서도 탭 바의 안쪽을 넘지 않는다. 빠르게 이어 누르면 마지막 탭에서
    멈춘다(이슈 #1206)."""
    page = mobile_context.new_page()
    page.goto(f"{BASE_URL}/")
    wait_app_ready(page)
    page.wait_for_selector("#tab-bar .tab-item[data-tab='home'][aria-current='page']", timeout=10_000)
    page.wait_for_timeout(500)
    for target in ("calendar", "home"):   # 양 끝 탭
        page.click(f"#tab-bar .tab-item[data-tab='{target}']")
        page.wait_for_function("() => document.querySelector('#tab-bar .tab-indicator').getAnimations().some((a) => !(a instanceof CSSTransition))")
        widths = []
        for t in range(0, 640, 20):
            page.evaluate(f"""() => {{ for (const a of document.querySelector('#tab-bar .tab-indicator').getAnimations())
                if (!(a instanceof CSSTransition)) {{ a.pause(); a.currentTime = {t}; }} }}""")
            st = page.evaluate(_INDICATOR)
            ind, inner = st["ind"], st["inner"]
            assert ind[0] >= inner[0] - 0.5 and ind[2] <= inner[2] + 0.5 and ind[1] >= inner[1] - 0.5 and ind[3] <= inner[3] + 0.5, (target, t, st)
            widths.append(ind[2] - ind[0])
        # 가는 동안 가로로 늘어나고 지나칠 때 좁아진다
        base = st["tab"][2] - st["tab"][0]
        assert max(widths) > base * 1.15 and min(widths) < base * 0.97, (target, widths)
        page.evaluate("() => { for (const a of document.querySelector('#tab-bar .tab-indicator').getAnimations()) a.finish(); }")
        page.wait_for_timeout(300)
    for target in ("bible", "calendar", "home", "bible"):   # 빠르게 이어 누름
        page.click(f"#tab-bar .tab-item[data-tab='{target}']")
        page.wait_for_timeout(120)
    page.wait_for_selector("#tab-bar .tab-item[data-tab='bible'][aria-current='page']", timeout=10_000)
    page.wait_for_function("() => document.querySelector('#tab-bar .tab-indicator').getAnimations().every((a) => a instanceof CSSTransition)", timeout=5_000)
    st = page.evaluate(_INDICATOR)
    assert all(abs(a - b) <= 0.6 for a, b in zip(st["ind"], st["tab"])), st


def test_circle_travels_first_then_wobbles_with_the_icon_on_one_timeline(mobile_context):
    """원이 먼저 목적지로 가고(그동안 새 아이콘은 그대로), 닿은 순간부터 원의 출렁임과 새 아이콘의 튀어 오름이 같은 시간선에서 세 주기 동안
    함께 줄어들며 돌고 함께 끝난다. 마루는 주기마다 작아지고 원과 아이콘의 마루가 같은 때다(이슈 #1206)."""
    page = mobile_context.new_page()
    page.goto(f"{BASE_URL}/")
    wait_app_ready(page)
    page.wait_for_selector("#tab-bar .tab-item[data-tab='home'][aria-current='page']", timeout=10_000)
    page.wait_for_timeout(500)
    travel, wobble = page.evaluate("""() => { const cs = getComputedStyle(document.documentElement);
        return ['--tab-liquid-travel', '--tab-liquid-wobble'].map((n) => parseFloat(cs.getPropertyValue(n))); }""")
    page.click("#tab-bar .tab-item[data-tab='calendar']")
    page.wait_for_function("() => document.querySelector('#tab-bar .tab-indicator').getAnimations().some((a) => !(a instanceof CSSTransition))")
    page.evaluate("() => Promise.all(document.getAnimations().filter((a) => !(a instanceof CSSTransition)).map((a) => a.ready))")
    timing = page.evaluate("""() => { const own = (e) => e.getAnimations().filter((a) => !(a instanceof CSSTransition) && !(a instanceof CSSAnimation));
        const ind = own(document.querySelector('#tab-bar .tab-indicator'))[0];
        const icon = own(document.querySelector("#tab-bar [data-tab='calendar'] .tab-icon"))[0];
        const fill = own(document.querySelector("#tab-bar [data-tab='calendar'] .icon-fill"))[0];
        return [ind, icon, fill].map((a) => a && [a.startTime, a.effect.getComputedTiming().endTime]); }""")
    assert all(t is not None for t in timing), timing
    assert len({round(t[0], 3) for t in timing}) == 1 and len({round(t[1], 3) for t in timing}) == 1, timing
    assert abs(timing[0][1] - (travel + wobble)) < 1, timing
    state = """(t) => { const own = (e) => e.getAnimations().filter((a) => !(a instanceof CSSTransition) && !(a instanceof CSSAnimation));
      const bar = document.querySelector('#tab-bar'); const ind = bar.querySelector('.tab-indicator');
      const tab = bar.querySelector("[data-tab='calendar']"); const glyph = tab.querySelector('.tab-icon');
      for (const e of [ind, glyph, tab.querySelector('.icon-fill'), tab.querySelector('.icon-regular')]) for (const a of own(e)) { a.pause(); a.currentTime = t; }
      const m = new DOMMatrixReadOnly(getComputedStyle(ind).transform); const g = new DOMMatrixReadOnly(getComputedStyle(glyph).transform);
      const wrap = tab.querySelector('.tab-icon-wrap'); const rest = wrap.offsetLeft + tab.offsetLeft + (wrap.offsetWidth - ind.offsetWidth) / 2;
      return { x: m.m41, rest, icon: g.a, fill: +getComputedStyle(tab.querySelector('.icon-fill')).opacity }; }"""
    for t in range(0, int(travel), 20):   # 이동: 아이콘은 그대로이고 새 탭의 Fill은 아직 없다
        st = page.evaluate(state, t)
        assert abs(st["icon"] - 1) < 1e-3 and st["fill"] < 0.01, (t, st)
    # 출렁임: 10ms마다 멈춰 재어 원이 가는 쪽으로 지나친 마루와 아이콘의 마루를 찾는다
    samples = [(t, page.evaluate(state, t)) for t in range(int(travel), int(travel + wobble), 10)]
    over = [(t, st["x"] - st["rest"], st["icon"]) for t, st in samples]
    crests = [i for i in range(1, len(over) - 1) if over[i][1] > over[i - 1][1] and over[i][1] >= over[i + 1][1] and over[i][1] > 0.5]
    icon_crests = [i for i in range(1, len(over) - 1) if over[i][2] > over[i - 1][2] and over[i][2] >= over[i + 1][2] and over[i][2] > 1.01]
    # 세 주기: 마루가 셋이고 차례로 작아지며, 아이콘의 마루도 셋이고 원의 마루와 같은 때(20ms 안)이다
    assert len(crests) == 3 and over[crests[0]][1] > over[crests[1]][1] > over[crests[2]][1], over
    assert len(icon_crests) == 3 and over[icon_crests[0]][2] > over[icon_crests[1]][2] > over[icon_crests[2]][2], over
    assert all(abs(over[i][0] - over[j][0]) <= 20 for i, j in zip(crests, icon_crests)), (crests, icon_crests)
    # 첫 마루에서 아이콘이 가장 크고 Fill이 다 들어와 있다. 그 뒤의 골에서 원은 반대쪽으로 넘어가고 아이콘은 1보다 작다
    st = samples[crests[0]][1]
    assert st["icon"] > 1.12 and st["fill"] > 0.9, st
    trough = min(range(crests[0], crests[1]), key=lambda i: over[i][1])
    assert over[trough][1] < -0.5 and over[trough][2] < 1, over[trough]
    # 함께 멈춘다
    st = page.evaluate(state, travel + wobble - 1)
    assert abs(st["icon"] - 1) < 0.01 and abs(st["x"] - st["rest"]) < 0.5, st


def test_rapid_taps_only_wobble_the_last_tab(mobile_context):
    """원이 옮겨 가는 동안 다른 탭을 누르면 원은 그 자리에서 새 목적지로 이어 가고, 앞 탭의 아이콘 움직임은 그만둔다(이슈 #1206)."""
    page = mobile_context.new_page()
    page.goto(f"{BASE_URL}/")
    wait_app_ready(page)
    page.wait_for_selector("#tab-bar .tab-item[data-tab='home'][aria-current='page']", timeout=10_000)
    page.wait_for_timeout(500)
    page.click("#tab-bar .tab-item[data-tab='calendar']")
    page.wait_for_timeout(100)
    page.click("#tab-bar .tab-item[data-tab='bible']")
    page.wait_for_selector("#tab-bar .tab-item[data-tab='bible'][aria-current='page']", timeout=10_000)
    page.wait_for_function("""() => document.querySelector("#tab-bar [data-tab='bible'] .tab-icon").getAnimations()
        .some((a) => !(a instanceof CSSTransition))""", timeout=5_000)
    moving = page.evaluate("""() => [...document.querySelectorAll('#tab-bar .tab-item')].map((t) => [t.dataset.tab,
        [t.querySelector('.tab-icon'), t.querySelector('.icon-fill'), t.querySelector('.icon-regular')]
          .some((e) => e && e.getAnimations().some((a) => !(a instanceof CSSTransition) && a.playState === 'running'))])""")
    assert dict(moving) == {"home": False, "bible": True, "calendar": False, "notes": False}, moving


def test_no_liquid_move_when_motion_is_reduced(browser):
    """움직임 줄이기에서는 원과 아이콘이 움직이지 않고 원은 바로 고른 탭에 선다(이슈 #1206)."""
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, user_agent=IPHONE_UA, has_touch=True, is_mobile=True,
                              reduced_motion="reduce")
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(_RECORD_MOVES)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE_URL}/")
        wait_app_ready(page)
        page.wait_for_selector("#tab-bar .tab-item[data-tab='home'][aria-current='page']", timeout=10_000)
        page.click("#tab-bar .tab-item[data-tab='calendar']")
        page.wait_for_selector("#tab-bar .tab-item[data-tab='calendar'][aria-current='page']", timeout=10_000)
        page.wait_for_timeout(100)
        assert page.evaluate("() => window.__moves") == []
        st = page.evaluate(_INDICATOR)
        assert all(abs(a - b) <= 0.6 for a, b in zip(st["ind"], st["tab"])), st
    finally:
        ctx.close()


# 검색 원형, 돋보기, 원, 고른 탭의 아이콘에 돌고 있는 Web Animations(CSS의 전환은 빼고)를 시각 t에 멈추고 그때의 값을 읽는다
_SEARCH_STATE = """(t) => { const own = (e) => e ? e.getAnimations().filter((a) => !(a instanceof CSSTransition) && !(a instanceof CSSAnimation)) : [];
  const bar = document.querySelector('#tab-bar'); const ind = bar.querySelector('.tab-indicator');
  const btn = document.querySelector('#tab-search'); const glyph = btn.querySelector('.tab-search-icon');
  const tab = bar.querySelector('.tab-item[aria-current="page"]'); const tabGlyph = tab && tab.querySelector('.tab-icon');
  for (const e of [ind, btn, glyph, btn.querySelector('.icon-fill'), btn.querySelector('.icon-regular'), tabGlyph,
                   tab && tab.querySelector('.icon-fill'), tab && tab.querySelector('.icon-regular')]) for (const a of own(e)) { a.pause(); a.currentTime = t; }
  const m = new DOMMatrixReadOnly(getComputedStyle(ind).transform); const g = new DOMMatrixReadOnly(getComputedStyle(glyph).transform);
  const s = getComputedStyle(btn).scale; const [bx, by = bx] = s === 'none' ? [1] : s.split(' ').map(Number);
  const tg = tabGlyph ? new DOMMatrixReadOnly(getComputedStyle(tabGlyph).transform) : null;
  return { x: m.m41, sx: Math.hypot(m.a, m.b), sy: Math.hypot(m.c, m.d), op: +getComputedStyle(ind).opacity, bx, by,
           glyph: Math.hypot(g.a, g.b), tilt: Math.atan2(g.b, g.a) * 180 / Math.PI, fill: +getComputedStyle(btn.querySelector('.icon-fill')).opacity,
           tab: tg ? tg.a : null }; }"""

_TIMING = """(sels) => sels.map((sel) => { const e = document.querySelector(sel);
  const a = e && e.getAnimations().find((x) => !(x instanceof CSSTransition) && !(x instanceof CSSAnimation));
  return a ? [a.startTime, a.effect.getComputedTiming().endTime] : null; })"""


def _liquid_lengths(page):
    return page.evaluate("""() => { const cs = getComputedStyle(document.documentElement);
        return ['--tab-liquid-travel', '--tab-liquid-wobble'].map((n) => parseFloat(cs.getPropertyValue(n))); }""")


def _crests(values, floor):
    return [i for i in range(1, len(values) - 1) if values[i] > values[i - 1] and values[i] >= values[i + 1] and values[i] > floor]


def test_choosing_search_shrinks_the_circle_and_wobbles_the_search_button(mobile_context):
    """탭에서 검색을 고르면 탭의 원은 검색 쪽으로 쏠리며 줄어들어 사라지고, 같은 박자에 검색 원형과 돋보기가 탭과 같은 세 주기로 줄어들며 출렁이고
    함께 멈춘다. 돋보기는 첫 마루에서 가장 크고 왼쪽으로 기울며 Fill이 다 들어와 있다(이슈 #1206)."""
    page = mobile_context.new_page()
    page.goto(f"{BASE_URL}/")
    wait_app_ready(page)
    page.wait_for_selector("#tab-bar .tab-item[data-tab='home'][aria-current='page']", timeout=10_000)
    page.wait_for_timeout(500)
    travel, wobble = _liquid_lengths(page)
    before = page.evaluate(_INDICATOR)
    x_home, inner = before["ind"][0], before["inner"]
    page.click("#tab-search")
    page.wait_for_function("() => document.querySelector('#tab-search').getAnimations().some((a) => !(a instanceof CSSTransition))")
    page.evaluate("() => Promise.all(document.getAnimations().filter((a) => !(a instanceof CSSTransition)).map((a) => a.ready))")
    timing = page.evaluate(_TIMING, ["#tab-bar .tab-indicator", "#tab-search", "#tab-search .tab-search-icon", "#tab-search .icon-fill"])
    assert all(t is not None for t in timing), timing
    # 하나의 시간선: 함께 시작하고, 원은 이동 단계 동안 사라지며, 검색 원형과 돋보기는 출렁임 단계 끝에 함께 멈춘다
    assert len({round(t[0], 3) for t in timing}) == 1, timing
    assert abs(timing[0][1] - travel) < 1 and all(abs(t[1] - (travel + wobble)) < 1 for t in timing[1:]), timing
    # 원: 오른쪽(검색 쪽)으로 쏠리며 작아지고 옅어져 사라진다. 탭 바의 안쪽을 넘지 않는다
    mid, end = page.evaluate(_SEARCH_STATE, travel * 0.5), page.evaluate(_SEARCH_STATE, travel - 1)
    assert mid["x"] > x_home - inner[0] and end["op"] < 0.05 and end["sx"] < 0.6, (mid, end)
    ind_box = "() => { const b = document.querySelector('#tab-bar .tab-indicator').getBoundingClientRect(); return [b.left, b.right]; }"
    for t in range(0, int(travel), 20):
        page.evaluate(_SEARCH_STATE, t)
        box = page.evaluate(ind_box)
        assert box[0] >= inner[0] - 0.5 and box[1] <= inner[2] + 0.5, (t, box, inner)
    # 이동 단계에는 돋보기가 그대로이고 Fill이 아직 없다
    for t in range(0, int(travel), 40):
        st = page.evaluate(_SEARCH_STATE, t)
        assert abs(st["glyph"] - 1) < 1e-3 and st["fill"] < 0.01, (t, st)
    # 출렁임: 검색 원형과 돋보기의 마루가 셋이고 차례로 작아지며 같은 때(20ms 안)다
    samples = [(t, page.evaluate(_SEARCH_STATE, t)) for t in range(int(travel), int(travel + wobble), 10)]
    btn = [st["bx"] for _, st in samples]
    glyph = [st["glyph"] for _, st in samples]
    bc, gc = _crests(btn, 1.005), _crests(glyph, 1.01)
    assert len(bc) == 3 and btn[bc[0]] > btn[bc[1]] > btn[bc[2]], btn
    assert len(gc) == 3 and glyph[gc[0]] > glyph[gc[1]] > glyph[gc[2]], glyph
    assert all(abs(samples[i][0] - samples[j][0]) <= 20 for i, j in zip(bc, gc)), (bc, gc)
    # 검색 원형은 탭의 원보다 작게 부푼다(유리가 일그러져 보이지 않게)
    assert 1.03 < btn[bc[0]] < 1.08, btn[bc[0]]
    first = samples[gc[0]][1]
    assert first["glyph"] > 1.12 and first["tilt"] < -8 and first["fill"] > 0.9, first
    end = page.evaluate(_SEARCH_STATE, travel + wobble - 1)
    assert abs(end["bx"] - 1) < 0.005 and abs(end["glyph"] - 1) < 0.01 and abs(end["tilt"]) < 1, end

    # 오른쪽 끝 탭(캘린더)에서 검색으로 가도 원은 탭 바의 안쪽에 남는다
    page.evaluate("() => document.getAnimations().forEach((a) => a.finish())")
    page.click("#tab-bar .tab-item[data-tab='calendar']")
    page.wait_for_selector("#tab-bar .tab-item[data-tab='calendar'][aria-current='page']", timeout=10_000)
    page.wait_for_function("() => document.querySelector('#tab-bar .tab-indicator').getAnimations().some((a) => !(a instanceof CSSTransition))")
    page.evaluate("() => document.getAnimations().forEach((a) => a.finish())")
    page.wait_for_timeout(300)
    page.click("#tab-search")
    page.wait_for_function("() => document.querySelector('#tab-bar .tab-indicator').getAnimations().some((a) => !(a instanceof CSSTransition))")
    for t in range(0, int(travel), 10):
        page.evaluate(_SEARCH_STATE, t)
        box = page.evaluate(ind_box)
        assert box[0] >= inner[0] - 0.5 and box[1] <= inner[2] + 0.5, ("calendar", t, box, inner)


# 탭 바의 왼쪽과 오른쪽 끝, 보이는 검색 원형의 왼쪽과 오른쪽 끝(부푼 크기를 넣는다), 검색 원형의 가로 크기
_ENDS = """() => { const b = document.querySelector('#tab-bar').getBoundingClientRect(); const e = document.querySelector('#tab-search');
  const s = e.getBoundingClientRect(); const sc = getComputedStyle(e).scale; const sx = sc === 'none' ? 1 : parseFloat(sc);
  return [b.left, b.right, s.left, s.right, sx]; }"""
# 문서의 Web Animations(CSS의 전환과 애니메이션은 빼고)를 모두 시각 t에 멈춘다
_PAUSE_ALL_AT = "(t) => { for (const a of document.getAnimations()) if (!(a instanceof CSSTransition) && !(a instanceof CSSAnimation)) { a.pause(); a.currentTime = t; } }"


_BAR_WOBBLE = """() => { const b = document.querySelector('#tab-bar');
  const a = b.getAnimations().find((x) => !(x instanceof CSSTransition) && x.effect.getKeyframes()[0].width);
  return a ? { start: a.startTime, end: a.effect.getComputedTiming().endTime,
               widths: a.effect.getKeyframes().map((f) => [f.computedOffset, parseFloat(f.width)]) } : null; }"""


@pytest.mark.parametrize("width", [320, 390])
def test_choosing_search_wobbles_the_right_end_of_the_open_bar(browser, width):
    """펼친 탭 바에서 검색을 고르면 탭 바의 오른쪽 끝도 검색 원형과 같은 시간선에, 접힌 탭 바를 펼친 뒤와 같은 폭의 움직임(7px, 4.2px)으로 출렁인다.
    이동 단계에는 그대로이고 왼쪽 끝은 움직이지 않으며 검색 원형에 닿지 않는다(사용자 결정 2026-12-28). 검색 원형이 부풀 때 들어가고 줄어들 때
    늘어나므로 먼저 왼쪽으로 간다(이슈 #1317)."""
    ctx = browser.new_context(viewport={"width": width, "height": 780}, user_agent=IPHONE_UA, has_touch=True, is_mobile=True)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE_URL}/")
        wait_app_ready(page)
        page.wait_for_selector("#tab-bar .tab-item[data-tab='home'][aria-current='page']", timeout=10_000)
        page.wait_for_timeout(500)
        travel, wobble = _liquid_lengths(page)
        box = "() => { const b = document.querySelector('#tab-bar').getBoundingClientRect(); const s = document.querySelector('#tab-search').getBoundingClientRect(); return [b.left, b.right, s.left]; }"
        left, right, _ = page.evaluate(box)
        page.click("#tab-search")
        page.wait_for_function("() => document.querySelector('#tab-search').getAnimations().some((a) => !(a instanceof CSSTransition))")
        page.evaluate("() => Promise.all(document.getAnimations().filter((a) => !(a instanceof CSSTransition)).map((a) => a.ready))")
        got = page.evaluate(_BAR_WOBBLE)
        assert got is not None, "탭 바가 출렁이지 않는다"
        start, end = page.evaluate(_TIMING, ["#tab-search"])[0]
        assert abs(got["start"] - start) < 0.01 and abs(got["end"] - end) < 1 and abs(end - (travel + wobble)) < 1, (got, start, end)
        w = right - left
        assert got["widths"][0][1] == got["widths"][1][1] == got["widths"][-1][1], got
        assert abs(got["widths"][1][0] - travel / (travel + wobble)) < 0.001, got
        assert abs(w - min(v for _, v in got["widths"]) - 7) < 0.1 and abs(max(v for _, v in got["widths"]) - w - 4.2) < 0.1, got
        rights = []
        for t in range(0, int(travel + wobble), 20):
            page.evaluate("(t) => { for (const e of ['#tab-bar', '#tab-search']) for (const a of document.querySelector(e).getAnimations()) if (!(a instanceof CSSTransition)) { a.pause(); a.currentTime = t; } }", t)
            l, r, s = page.evaluate(box)
            assert abs(l - left) < 0.5 and r < s, (t, l, r, s)
            if t < travel:
                assert abs(r - right) < 0.5, (t, r, right)
            elif t >= travel + wobble * 0.1:
                # 검색 원형이 부풀 때(가로 크기 > 1) 탭 바는 쉬는 폭보다 들어가 있고, 줄어들 때 늘어나 있다(첫 마루 앞은 이동 단계의 눌림이 남아 있다)
                sx = page.evaluate(_ENDS)[4]
                if abs(sx - 1) > 0.01 and abs(r - right) > 0.5:
                    assert (sx > 1) == (r < right), (t, sx, r, right)
            rights.append(r)
        assert min(rights) < right - 6 and max(rights) > right + 3, rights
        moved = [v for v in rights if abs(v - right) > 1]
        assert moved and moved[0] < right, rights   # 먼저 왼쪽으로
        page.evaluate("() => document.getAnimations().forEach((a) => a.finish())")
        page.wait_for_timeout(100)
        assert page.evaluate(box)[:2] == [left, right]
        assert page.evaluate("() => document.querySelector('#tab-bar').style.justifyContent") == ""
        # 이미 검색 화면이면 다시 눌러도 출렁이지 않는다
        page.click("#tab-search")
        page.wait_for_timeout(100)
        assert page.evaluate(_BAR_WOBBLE) is None
    finally:
        ctx.close()


def test_choosing_search_right_after_unfolding_keeps_the_running_wobble(browser):
    """접힌 원형을 눌러 펼친 뒤의 출렁임이 도는 동안 검색을 눌러도 탭 바의 그 움직임을 이어 가고, 바로 탭으로 돌아와도 오디오 바의
    출렁임을 끊지 않는다. 그 자리에서 튀지 않는다."""
    ctx, page = _reading_with_audio(browser, MOBILE_VIEWPORT)
    try:
        page.evaluate("window.scrollTo({ top: 600, behavior: 'instant' })")
        page.wait_for_selector("#tab-dock.collapsed", timeout=5_000)
        page.wait_for_timeout(400)
        page.evaluate("document.querySelector(\"#tab-dock.collapsed .tab-item[data-tab='bible']\").click()")
        same = page.evaluate("""async () => {
          const run = (sel) => document.querySelector(sel).getAnimations().find((a) => !(a instanceof CSSTransition));
          const frame = () => new Promise((r) => requestAnimationFrame(r));
          let bar; for (let i = 0; i < 200 && !(bar = run('#tab-bar')); i++) await frame();
          if (!bar) return 'no wobble';
          document.querySelector('#tab-search').click();
          for (let i = 0; i < 60 && !run('#tab-search'); i++) await frame();
          if (!run('#tab-search')) return 'no search wobble';
          if (run('#tab-bar') !== bar || bar.playState !== 'running') return 'bar restarted';
          const audio = run('#audio-bar');
          if (!audio) return 'no audio wobble';
          document.querySelector("#tab-bar .tab-item[data-tab='home']").click();   // 바로 탭으로 돌아온다
          for (let i = 0; i < 60 && run('#tab-bar') === bar; i++) await frame();
          return audio.playState === 'idle' ? 'audio cut' : 'ok'; }""")
        assert same == "ok", same
        page.wait_for_timeout(1100)
        assert page.evaluate("() => document.querySelector('#tab-bar').style.justifyContent") == ""
    finally:
        ctx.close()


def test_returning_to_a_tab_while_the_bar_wobbles_puts_the_circle_in_place(mobile_context):
    """탭 바가 출렁이는 골에서 탭으로 돌아와도 원은 다 멈춘 뒤 그 탭의 가운데에 있다. 탭 바는 짧게 제자리로 돌아온다."""
    page = mobile_context.new_page()
    page.goto(f"{BASE_URL}/")
    wait_app_ready(page)
    page.wait_for_selector("#tab-bar .tab-item[data-tab='home'][aria-current='page']", timeout=10_000)
    page.wait_for_timeout(500)
    travel, wobble = _liquid_lengths(page)
    width = page.evaluate(_BAR_WIDTH)
    page.click("#tab-search")
    page.wait_for_function("() => document.querySelector('#tab-search').getAnimations().some((a) => !(a instanceof CSSTransition))")
    # 첫 골(출렁임 단계의 0.25)로 옮긴 바로 뒤에 캘린더를 누른다
    page.evaluate("""(t) => { for (const a of document.querySelector('#tab-bar').getAnimations()) if (!(a instanceof CSSTransition)) a.currentTime = t;
        document.querySelector("#tab-bar .tab-item[data-tab='calendar']").click(); }""", travel + wobble * 0.25)
    page.wait_for_selector("#tab-bar .tab-item[data-tab='calendar'][aria-current='page']", timeout=10_000)
    page.wait_for_timeout(1200)
    assert page.evaluate(_BAR_WIDTH) == width
    assert page.evaluate("() => document.querySelector('#tab-bar').style.justifyContent") == ""
    st = page.evaluate(_INDICATOR)
    assert all(abs(a - b) <= 0.6 for a, b in zip(st["ind"], st["tab"])), st


def test_returning_from_search_grows_the_circle_on_that_tab(mobile_context):
    """검색에서 탭으로 돌아오면 원이 그 탭 자리에 작게 나타나 부풀며 같은 세 주기로 출렁이고, 그 탭의 아이콘도 같은 시간선에서 움직인다.
    끝 탭에서도 탭 바의 안쪽을 넘지 않고, 멈추면 원은 그 탭의 자리에 있다. 검색 원형이 출렁이는 중에 돌아오면 검색 원형은 그 순간의 크기에서 돌아올 때의 출렁임을 이어 가고, 돋보기는 짧게 제자리로 돌아온다(이슈 #1206, #1317)."""
    page = mobile_context.new_page()
    page.goto(f"{BASE_URL}/search")
    wait_app_ready(page)
    page.wait_for_selector("#tab-search.active", timeout=10_000)
    page.wait_for_timeout(500)
    travel, wobble = _liquid_lengths(page)
    page.click("#tab-bar .tab-item[data-tab='home']")
    page.wait_for_selector("#tab-bar .tab-item[data-tab='home'][aria-current='page']", timeout=10_000)
    page.wait_for_function("() => document.querySelector('#tab-bar .tab-indicator').getAnimations().some((a) => !(a instanceof CSSTransition))")
    page.evaluate("() => Promise.all(document.getAnimations().filter((a) => !(a instanceof CSSTransition)).map((a) => a.ready))")
    timing = page.evaluate(_TIMING, ["#tab-bar .tab-indicator", "#tab-bar [data-tab='home'] .tab-icon", "#tab-bar [data-tab='home'] .icon-fill"])
    assert all(t is not None for t in timing), timing
    assert len({round(t[0], 3) for t in timing}) == 1 and all(abs(t[1] - (travel + wobble)) < 1 for t in timing), timing
    start = page.evaluate(_SEARCH_STATE, 0)
    assert start["sx"] < 0.6 and start["op"] < 0.05, start
    inner = page.evaluate(_INDICATOR)["inner"]
    sizes = []
    for t in range(int(travel), int(travel + wobble), 10):
        st = page.evaluate(_SEARCH_STATE, t)
        box = page.evaluate(_INDICATOR)
        assert box["ind"][0] >= inner[0] - 0.5 and box["ind"][2] <= inner[2] + 0.5 and box["ind"][1] >= inner[1] - 0.5 and box["ind"][3] <= inner[3] + 0.5, (t, box)
        # 끝 탭에서는 검색 원형의 첫 마루에 탭 바가 들어가 가로로 부풀 자리가 없으므로 세로를 본다(이슈 #1317)
        sizes.append(st["sy"])
    c = _crests(sizes, 1.002)
    assert len(c) == 3 and sizes[c[0]] > sizes[c[1]] > sizes[c[2]], sizes
    page.evaluate("() => document.getAnimations().forEach((a) => a.finish())")
    st = page.evaluate(_INDICATOR)
    assert st["moving"] == 0 and all(abs(a - b) <= 0.6 for a, b in zip(st["ind"], st["tab"])), st

    # 검색 원형이 출렁이는 중에 탭으로 돌아오면(빠르게 이어 누름) 검색 원형은 짧게 제자리로 돌아오고 원은 그 탭에 선다
    page.wait_for_timeout(300)
    page.click("#tab-search")
    page.wait_for_selector("#tab-search.active", timeout=10_000)
    page.wait_for_timeout(50)
    page.click("#tab-bar .tab-item[data-tab='calendar']")
    page.wait_for_selector("#tab-bar .tab-item[data-tab='calendar'][aria-current='page']", timeout=10_000)
    # 돋보기는 출렁임(940ms)을 끝까지 돌지 않고 짧게(180ms) 돌아온다. 검색 원형은 돌아올 때의 출렁임을 이어 간다(이슈 #1317)
    page.wait_for_timeout(400)
    assert not page.evaluate("""() => document.querySelector('#tab-search .tab-search-icon').getAnimations()
        .some((a) => !(a instanceof CSSTransition) && a.playState === 'running')"""), "돋보기가 아직 출렁인다"
    page.wait_for_function("() => document.getAnimations().every((a) => a instanceof CSSTransition)", timeout=5_000)
    st = page.evaluate(_INDICATOR)
    assert st["moving"] == 0 and all(abs(a - b) <= 0.6 for a, b in zip(st["ind"], st["tab"])), st
    assert page.evaluate("() => getComputedStyle(document.querySelector('#tab-search')).scale") in ("none", "1"), "검색 원형은 제자리다"


@pytest.mark.parametrize("width", [320, 390])
def test_returning_from_search_wobbles_the_search_button_and_the_bar_end(browser, width):
    """검색에서 탭으로 돌아오면 원이 나타나는 움직임과 같은 시간선에 검색 원형이 탭에서 검색으로 갈 때와 같은 세 주기로 부풀고(이동 단계의 눌림은 없다),
    탭 바의 오른쪽 끝은 검색 원형이 부풀 때 7px 들어가고 줄어들 때 4.2px 늘어난다. 탭 바의 왼쪽 끝은 그대로이고, 가장 가까운 순간에도 탭 바와 검색
    원형은 닿지 않는다. 탭 바가 들어가 칸이 좁아져도 원은 그 탭의 가운데에 있고 탭 바의 안쪽을 넘지 않는다. 돋보기는 움직이지 않는다(이슈 #1317)."""
    ctx = browser.new_context(viewport={"width": width, "height": 780}, user_agent=IPHONE_UA, has_touch=True, is_mobile=True)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE_URL}/search")
        wait_app_ready(page)
        page.wait_for_selector("#tab-search.active", timeout=10_000)
        page.wait_for_timeout(500)
        travel, wobble = _liquid_lengths(page)
        for tab in ("calendar", "home"):   # 오른쪽 끝 탭과 왼쪽 끝 탭
            l0, r0, sl0, sr0, _ = page.evaluate(_ENDS)
            page.click(f"#tab-bar .tab-item[data-tab='{tab}']")
            page.wait_for_selector(f"#tab-bar .tab-item[data-tab='{tab}'][aria-current='page']", timeout=10_000)
            page.wait_for_function(_INDICATOR_MOVING)
            page.evaluate("() => Promise.all(document.getAnimations().filter((a) => !(a instanceof CSSTransition)).map((a) => a.ready))")
            timing = page.evaluate(_TIMING, ["#tab-bar .tab-indicator", "#tab-bar", "#tab-search"])
            assert all(t is not None for t in timing), (tab, timing)
            assert len({round(t[0], 3) for t in timing}) == 1 and all(abs(t[1] - (travel + wobble)) < 1 for t in timing), (tab, timing)
            assert not page.evaluate("() => document.querySelector('#tab-search .tab-search-icon').getAnimations().some((a) => !(a instanceof CSSTransition))")
            rights, sizes, gaps = [], [], []
            for t in range(0, int(travel + wobble), 10):
                page.evaluate(_PAUSE_ALL_AT, t)
                l, r, sl, sr, sx = page.evaluate(_ENDS)
                assert abs(l - l0) < 0.5 and r < sl, (tab, t, [l, r, sl, sr], [l0, r0, sl0, sr0])
                gaps.append(sl - r)
                if t < travel:
                    assert abs(r - r0) < 0.5 and abs(sx - 1) < 1e-3, (tab, t, r, r0, sx)   # 이동 단계에는 그대로(눌림 없음)
                else:
                    if abs(sx - 1) > 0.01 and abs(r - r0) > 0.5:
                        assert (sx > 1) == (r < r0), (tab, t, sx, r, r0)   # 부풀 때 들어가고 줄어들 때 늘어난다
                    st = page.evaluate(_INDICATOR)
                    ind, ref, inner = st["ind"], st["tab"], st["inner"]
                    assert abs((ind[0] + ind[2]) / 2 - (ref[0] + ref[2]) / 2) < 1, (tab, t, st)   # 쉬는 자리의 반올림(0.1px)과 표본 사이의 직선
                    assert ind[0] >= inner[0] - 0.5 and ind[2] <= inner[2] + 0.5, (tab, t, st)
                rights.append(r)
                sizes.append(sx)
            assert abs(min(rights) - (r0 - 7)) < 0.6 and abs(max(rights) - (r0 + 4.2)) < 0.6, (tab, rights)
            moved = [v for v in rights if abs(v - r0) > 1]
            assert moved and moved[0] < r0, (tab, rights)   # 검색 원형의 첫 박자가 부풂이라 먼저 들어간다
            c = _crests(sizes, 1.005)
            assert len(c) == 3 and sizes[c[0]] > sizes[c[1]] > sizes[c[2]] and 1.05 < sizes[c[0]] < 1.07, (tab, sizes)
            assert min(gaps) > 0, (tab, min(gaps))
            page.evaluate("() => document.getAnimations().forEach((a) => a.finish())")
            page.wait_for_timeout(100)
            assert all(abs(a - b) < 0.5 for a, b in zip(page.evaluate(_ENDS), [l0, r0, sl0, sr0, 1]))
            assert page.evaluate("() => document.querySelector('#tab-bar').style.justifyContent") == ""
            st = page.evaluate(_INDICATOR)
            assert st["moving"] == 0 and all(abs(a - b) <= 0.6 for a, b in zip(st["ind"], st["tab"])), (tab, st)
            # 다음 탭을 위해 검색으로 돌아간다
            page.click("#tab-search")
            page.wait_for_selector("#tab-search.active", timeout=10_000)
            page.wait_for_timeout(50)
            page.evaluate("() => document.getAnimations().forEach((a) => a.finish())")
            page.wait_for_timeout(200)
    finally:
        ctx.close()


def test_rapid_taps_between_search_and_tabs_continue_from_the_moment(mobile_context):
    """검색 원형과 탭 바가 출렁이는 중에 검색이나 다른 탭을 눌러도 둘은 그 순간의 크기와 폭에서 이어 가고 튀지 않는다. 다 멈추면 둘은 제자리이고
    원은 그 탭의 가운데에 있다(이슈 #1317)."""
    page = mobile_context.new_page()
    page.goto(f"{BASE_URL}/search")
    wait_app_ready(page)
    page.wait_for_selector("#tab-search.active", timeout=10_000)
    page.wait_for_timeout(500)
    travel, wobble = _liquid_lengths(page)
    rest = page.evaluate(_ENDS)
    seam_running = """(sel) => document.querySelector(sel).getAnimations().some((a) => !(a instanceof CSSTransition) && a.playState === 'running'
        && (a.effect.getKeyframes()[0].width || a.effect.getKeyframes()[0].scale))"""

    def tap_at(t, selector, wait_sel):
        # 시각 t(첫 마루 근처)에 멈춘 탭 바와 검색 원형을 읽고 누른 뒤, 새 움직임의 처음(시각 0)과 비교한다
        page.evaluate(_PAUSE_ALL_AT, t)
        before = page.evaluate(_ENDS)
        assert abs(before[1] - rest[1]) > 2, (t, before, rest)   # 출렁이는 중이다
        page.click(selector)
        page.wait_for_selector(wait_sel, timeout=10_000)
        page.wait_for_function(seam_running, arg="#tab-bar")
        page.evaluate(_PAUSE_ALL_AT, 0)
        after = page.evaluate(_ENDS)
        assert all(abs(a - b) < 0.6 for a, b in zip(before[:4], after[:4])) and abs(before[4] - after[4]) < 1e-3, (selector, before, after)
        page.evaluate("() => { for (const a of document.getAnimations()) if (a.playState === 'paused') a.play(); }")

    page.click("#tab-bar .tab-item[data-tab='home']")
    page.wait_for_selector("#tab-bar .tab-item[data-tab='home'][aria-current='page']", timeout=10_000)
    page.wait_for_function(seam_running, arg="#tab-bar")
    tap_at(travel + wobble * 0.12, "#tab-search", "#tab-search.active")                 # 검색에서 탭으로 가는 중에 검색
    tap_at(travel + wobble * 0.12, "#tab-bar .tab-item[data-tab='calendar']",            # 탭에서 검색으로 가는 중에 탭
           "#tab-bar .tab-item[data-tab='calendar'][aria-current='page']")
    page.wait_for_function("() => document.getAnimations().every((a) => a instanceof CSSTransition)", timeout=5_000)
    assert all(abs(a - b) < 0.5 for a, b in zip(page.evaluate(_ENDS), rest))
    st = page.evaluate(_INDICATOR)
    assert all(abs(a - b) <= 0.6 for a, b in zip(st["ind"], st["tab"])), st
    # 검색에서 돌아온 탭에서 다른 탭을 누르면 탭 바와 검색 원형은 짧게 제자리로 돌아오고 원은 그 탭의 가운데에 선다
    page.click("#tab-search")
    page.wait_for_selector("#tab-search.active", timeout=10_000)
    page.evaluate("() => document.getAnimations().forEach((a) => a.finish())")
    page.wait_for_timeout(200)
    page.click("#tab-bar .tab-item[data-tab='home']")
    page.wait_for_function(seam_running, arg="#tab-bar")
    page.evaluate("""(t) => { for (const a of document.getAnimations()) if (!(a instanceof CSSTransition) && !(a instanceof CSSAnimation)) a.currentTime = t;
        document.querySelector("#tab-bar .tab-item[data-tab='bible']").click(); }""", travel + wobble * 0.12)
    page.wait_for_selector("#tab-bar .tab-item[data-tab='bible'][aria-current='page']", timeout=10_000)
    page.wait_for_timeout(300)
    assert not page.evaluate(seam_running, "#tab-bar") and not page.evaluate(seam_running, "#tab-search"), "검색 원형이나 탭 바가 아직 출렁인다"
    page.wait_for_function("() => document.getAnimations().every((a) => a instanceof CSSTransition)", timeout=5_000)
    assert all(abs(a - b) < 0.5 for a, b in zip(page.evaluate(_ENDS), rest))
    st = page.evaluate(_INDICATOR)
    assert all(abs(a - b) <= 0.6 for a, b in zip(st["ind"], st["tab"])), st


def test_resizing_while_the_bar_wobbles_puts_the_circle_on_its_tab(browser):
    """탭 바가 출렁이는 중에 화면 크기가 바뀌어도 원은 다 멈춘 뒤 그 탭의 가운데에 있다. 탭 바가 들어간 폭에서 재지 않는다(이슈 #1317)."""
    ctx = browser.new_context(viewport={"width": 390, "height": 780}, user_agent=IPHONE_UA, has_touch=True, is_mobile=True)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE_URL}/search")
        wait_app_ready(page)
        page.wait_for_selector("#tab-search.active", timeout=10_000)
        page.wait_for_timeout(500)
        travel, wobble = _liquid_lengths(page)
        page.click("#tab-bar .tab-item[data-tab='calendar']")
        page.wait_for_function(_INDICATOR_MOVING)
        page.evaluate(_PAUSE_ALL_AT, travel + wobble * 0.12)   # 탭 바가 가장 들어간 첫 마루
        before = page.evaluate(_INDICATOR)["tab"]
        page.set_viewport_size({"width": 260, "height": 780})   # 탭의 칸이 좁아져 캘린더 탭의 자리가 바뀐다
        page.wait_for_timeout(400)
        page.evaluate("() => document.getAnimations().forEach((a) => a.finish())")
        page.wait_for_timeout(100)
        st = page.evaluate(_INDICATOR)
        assert all(abs(a - b) <= 0.6 for a, b in zip(st["ind"], st["tab"])), st
        assert st["tab"][0] < before[0] - 5, (before, st)   # 자리가 바뀐 경우를 시험한다
    finally:
        ctx.close()


def test_moving_to_a_tab_in_the_unfold_trough_puts_the_circle_on_it(browser):
    """접힌 탭 바를 펼친 뒤의 출렁임이 골(탭 바가 들어간 때)에 있을 때 다른 탭을 눌러도 원은 다 멈춘 뒤 그 탭의 가운데에 있다. 펼친 뒤의 출렁임은
    끊지 않는다."""
    ctx, page = _reading_with_audio(browser, MOBILE_VIEWPORT)
    try:
        page.evaluate("window.scrollTo({ top: 600, behavior: 'instant' })")
        page.wait_for_selector("#tab-dock.collapsed", timeout=5_000)
        page.wait_for_timeout(400)
        page.evaluate("document.querySelector(\"#tab-dock.collapsed .tab-item[data-tab='bible']\").click()")
        page.wait_for_function(f"() => !!({_BAR_WOBBLE})()", timeout=5_000)
        wobble = _liquid_lengths(page)[1]
        page.evaluate("""(t) => { const b = document.querySelector('#tab-bar');
            for (const a of b.getAnimations()) if (!(a instanceof CSSTransition)) { a.pause(); a.currentTime = t; } }""", wobble * 0.25)
        bar = page.evaluate(_BAR_WIDTH)
        page.click("#tab-bar .tab-item[data-tab='calendar']")
        page.wait_for_selector("#tab-bar .tab-item[data-tab='calendar'][aria-current='page']", timeout=10_000)
        page.wait_for_function(_INDICATOR_MOVING)   # 원의 자리는 탭 바가 골에 멈춘 채 잰다
        page.evaluate("() => { for (const a of document.querySelector('#tab-bar').getAnimations()) if (a.playState === 'paused') a.play(); }")
        page.wait_for_timeout(1200)
        st = page.evaluate(_INDICATOR)
        assert st["moving"] == 0 and all(abs(a - b) <= 0.6 for a, b in zip(st["ind"], st["tab"])), (bar, st)
    finally:
        ctx.close()


def test_search_motion_skips_the_folded_bar_and_reduced_motion(browser):
    """스크롤로 접힌 탭 바에서 검색을 고르면 숨어 있던 원은 나타나지 않고, 검색 원형만 출렁인다. 움직임 줄이기에서는 검색을 오가도 원, 검색
    원형, 아이콘 모두 움직이지 않는다(이슈 #1206)."""
    for reduce in (False, True):
        ctx = browser.new_context(viewport={"width": 390, "height": 844}, user_agent=IPHONE_UA, has_touch=True, is_mobile=True,
                                  reduced_motion="reduce" if reduce else "no-preference")
        ctx.add_init_script(CLEAR_APP_STORAGE)
        ctx.add_init_script(_RECORD_MOVES)
        page = ctx.new_page()
        try:
            page.goto(f"{BASE_URL}/gen/1")
            page.wait_for_selector("article.chapter-text .verse", timeout=8_000)
            wait_app_ready(page)
            page.wait_for_timeout(300)
            page.evaluate("window.scrollTo({ top: 600, behavior: 'instant' })")
            page.wait_for_selector("#tab-dock.collapsed", timeout=5_000)
            page.wait_for_timeout(400)
            page.evaluate("() => { window.__moves = []; }")
            page.click("#tab-search")
            page.wait_for_selector("#tab-search.active", timeout=10_000)
            page.wait_for_timeout(100)
            moves = page.evaluate("() => window.__moves")
            assert "indicator" not in moves, moves
            assert page.evaluate(_BAR_WOBBLE) is None   # 접힌 탭 바는 검색을 눌러 펼쳐질 때 출렁이지 않는다
            assert (moves == []) if reduce else ("?" in moves), moves
            page.wait_for_function("() => document.getAnimations().every((a) => a instanceof CSSTransition)", timeout=5_000)
            assert page.evaluate("() => +getComputedStyle(document.querySelector('#tab-bar .tab-indicator')).opacity") < 0.01
            if not reduce:
                # 성서 탭으로 돌아오면 장이 읽던 위치에서 열려 탭 바가 다시 접힌다. 원은 접힌 캡슐 안에 나타나지 않는다
                page.click("#tab-bar .tab-item[data-tab='bible']")
                page.wait_for_selector("#tab-dock.collapsed", timeout=5_000)
                ops = []
                for _ in range(12):
                    ops.append(page.evaluate("() => +getComputedStyle(document.querySelector('#tab-bar .tab-indicator')).opacity"))
                    page.wait_for_timeout(80)
                assert max(ops) < 0.05, ops
            if reduce:
                page.click("#tab-bar .tab-item[data-tab='home']")
                page.wait_for_selector("#tab-bar .tab-item[data-tab='home'][aria-current='page']", timeout=10_000)
                page.wait_for_timeout(100)
                assert page.evaluate("() => window.__moves") == []
                st = page.evaluate(_INDICATOR)
                assert all(abs(a - b) <= 0.6 for a, b in zip(st["ind"], st["tab"])), st
        finally:
            ctx.close()


# 다시 누를 때: 원과 고른 탭의 아이콘에 돌고 있는 Web Animations를 시각 t에 멈추고 원의 가로 자리와 크기, 아이콘의 세로 자리와 크기, 아이콘의
# Regular와 Fill의 불투명도를 읽는다
_REPRESS_STATE = """([tab, t]) => { const own = (e) => e.getAnimations().filter((a) => !(a instanceof CSSTransition) && !(a instanceof CSSAnimation));
  const ind = document.querySelector('#tab-bar .tab-indicator'); const g = document.querySelector(`#tab-bar [data-tab="${tab}"] .tab-icon`);
  for (const e of [ind, g, ...g.querySelectorAll('.icon-fill, .icon-regular')]) for (const a of own(e)) { a.pause(); a.currentTime = t; }
  const m = new DOMMatrixReadOnly(getComputedStyle(ind).transform); const n = new DOMMatrixReadOnly(getComputedStyle(g).transform);
  const op = (sel) => parseFloat(getComputedStyle(g.querySelector(sel)).opacity);
  return { x: m.m41, sx: m.a, sy: m.d, iy: n.f, is: n.a, fill: op('.icon-fill'), regular: op('.icon-regular') }; }"""

_INDICATOR_MOVING = "() => document.querySelector('#tab-bar .tab-indicator').getAnimations().some((a) => !(a instanceof CSSTransition))"

# 탭 `tab`의 아이콘에 돌고 있는 움직임의 키프레임과 길이, 그 아이콘의 Regular와 Fill에 돌고 있는 Web Animations의 수
_GLYPH_MOTION = """(tab) => { const own = (e) => e.getAnimations().filter((a) => !(a instanceof CSSTransition) && !(a instanceof CSSAnimation));
  const g = document.querySelector(`#tab-bar [data-tab="${tab}"] .tab-icon`); const [a] = own(g);
  if (!a) return null;
  return { kf: a.effect.getKeyframes().map((f) => ({ transform: f.transform, offset: f.computedOffset, easing: f.easing })),
    duration: a.effect.getTiming().duration, time: a.currentTime, state: a.playState,
    fills: [...g.querySelectorAll('.icon-fill, .icon-regular')].reduce((n, e) => n + own(e).length, 0) }; }"""


# 원에 돌고 있는 움직임의 키프레임(가로세로 비, translate 뒤의 scale)과 길이
_IND_MOTION = """() => { const ind = document.querySelector('#tab-bar .tab-indicator');
  const [a] = ind.getAnimations().filter((x) => !(x instanceof CSSTransition) && !(x instanceof CSSAnimation));
  if (!a) return null;
  return { kf: a.effect.getKeyframes().map((f) => ({ scale: f.transform.replace(/^translate\\([^)]*\\)\\s*/, ''), offset: f.computedOffset, easing: f.easing })),
    duration: a.effect.getTiming().duration }; }"""


def _frames(kf):
    return [(f["transform"], round(f["offset"], 4), f["easing"]) for f in kf]


def _repress(page, tab):
    """고른 탭을 다시 누르고, 다시 누르는 움직임의 아이콘 키프레임(원의 키프레임을 덧붙인다)과 원과 아이콘의 0-700ms 표본을 돌려준다."""
    page.click(f"#tab-bar .tab-item[data-tab='{tab}']")
    page.wait_for_function(_INDICATOR_MOVING, timeout=3_000)
    motion = page.evaluate(_GLYPH_MOTION, tab)
    motion["ind"] = page.evaluate(_IND_MOTION)
    return motion, [page.evaluate(_REPRESS_STATE, [tab, t]) for t in range(0, 720, 20)]


def _arrived(kf, p, key):
    """옮겨 가는 움직임의 키프레임 가운데 닿은 순간(오프셋 p)부터를 출렁임 단계의 비율로 옮긴다."""
    return [(f[key], round((f["offset"] - p) / (1 - p), 4), f["easing"]) for f in kf if f["offset"] >= p - 1e-6]


def test_repressing_the_chosen_tab_wobbles_the_circle_and_icon_in_place_like_arriving(mobile_context):
    """고른 탭을 다시 누르면 원과 아이콘이 탭을 옮겨 원이 닿은 뒤와 같은 키프레임과 길이로 세 주기 동안 출렁인다(2026-12-27). 원은 옮겨 가지 않고
    (가로 자리 그대로) 가로세로 비만 출렁인다. 아이콘은 이미 Fill이라 Regular와 Fill은 움직이지 않는다. 맨 위로 올라가는 경우(성서 목록을 내려 본
    채), 이미 맨 위, 화면이 바뀌는 경우(장에서 성서 탭) 모두 같은 움직임이고, 화면이 바뀌어 위치를 다시 정해도 끊기지 않는다(이슈 #1206)."""
    page = mobile_context.new_page()
    page.goto(f"{BASE_URL}/")
    wait_app_ready(page)
    page.wait_for_selector("#tab-bar .tab-item[data-tab='home'][aria-current='page']", timeout=10_000)
    page.wait_for_timeout(500)
    travel, wobble = _liquid_lengths(page)
    p = travel / (travel + wobble)
    # 다른 탭에서 옮겨 올 때의 아이콘 움직임
    page.click("#tab-bar .tab-item[data-tab='bible']")
    page.wait_for_function(_INDICATOR_MOVING, timeout=3_000)
    moved = page.evaluate(_GLYPH_MOTION, "bible")
    moved_ind = page.evaluate(_IND_MOTION)
    assert moved and moved["fills"] == 2, moved
    arrived = _arrived(moved["kf"], p, "transform")
    arrived_ind = _arrived(moved_ind["kf"], p, "scale")
    page.evaluate("() => document.getAnimations().forEach((a) => a.finish())")
    page.wait_for_selector("#tab-bar .tab-item[data-tab='bible'][aria-current='page']", timeout=10_000)
    page.wait_for_timeout(300)
    # 내려 본 채 다시 누름: 위로 올라간다
    page.evaluate("window.scrollTo({ top: 600, behavior: 'instant' })")
    page.wait_for_timeout(200)
    motion, full = _repress(page, "bible")
    assert motion["fills"] == 0, motion
    assert _frames(motion["kf"])[1:] == arrived, (motion["kf"], arrived)
    assert abs(motion["duration"] - moved["duration"] * (1 - p)) < 1, (motion["duration"], moved["duration"])
    # 원도 닿은 뒤와 같은 가로세로 비의 키프레임이고 같은 길이다
    assert [(f["scale"], round(f["offset"], 4), f["easing"]) for f in motion["ind"]["kf"]] == arrived_ind, (motion["ind"], arrived_ind)
    assert abs(motion["ind"]["duration"] - motion["duration"]) < 1
    assert max(abs(s["x"] - full[0]["x"]) for s in full) < 0.5, full
    assert min(s["sx"] for s in full) < 0.9 and max(s["sy"] for s in full) > 1.02, full   # 세로는 탭 바의 안쪽 높이에서 멈춘다
    assert abs(full[-1]["sx"] - 1) < 0.01 and abs(full[-1]["sy"] - 1) < 0.01, full[-1]
    assert min(s["is"] for s in full[:3]) < 0.92 and max(s["is"] for s in full) > 1.12, full
    assert all(abs(s["iy"]) < 0.01 and s["fill"] == 1 and s["regular"] == 0 for s in full), full
    page.evaluate("() => document.getAnimations().forEach((a) => a.finish())")
    page.wait_for_function("() => scrollY < 2", timeout=5_000)
    page.wait_for_timeout(300)
    # 이미 맨 위: 같은 움직임
    motion, top = _repress(page, "bible")
    assert _frames(motion["kf"])[1:] == arrived
    assert [round(s["is"], 4) for s in top] == [round(s["is"], 4) for s in full]
    assert [round(s["sy"], 4) for s in top] == [round(s["sy"], 4) for s in full]
    # 다시 누르는 움직임 중에 또 누르면 처음부터 다시 한다
    page.evaluate("() => document.getAnimations().forEach((a) => a.play())")
    page.wait_for_timeout(250)
    page.click("#tab-bar .tab-item[data-tab='bible']")
    again = page.evaluate(_GLYPH_MOTION, "bible")
    assert again["time"] < 120, again["time"]
    page.evaluate("() => document.getAnimations().forEach((a) => a.finish())")
    # 장에서 다시 누름: 성서 목록으로 화면이 바뀐다. 같은 움직임이고, 화면이 바뀐 뒤(400ms)에 위치를 다시 정해도 원과 아이콘은 계속 출렁인다
    page.goto(f"{BASE_URL}/gen/1")
    page.wait_for_selector("article.chapter-text .verse", timeout=10_000)
    page.wait_for_timeout(500)
    page.click("#tab-bar .tab-item[data-tab='bible']")
    page.wait_for_function(_INDICATOR_MOVING, timeout=3_000)
    page.wait_for_function("() => location.pathname !== '/gen/1'", timeout=10_000)
    page.wait_for_function(f"() => {{ const m = ({_GLYPH_MOTION})('bible'); return m && m.time > 400; }}", timeout=3_000)
    page.evaluate("() => window.syncTabBarActive()")
    page.wait_for_timeout(50)
    late = page.evaluate(_GLYPH_MOTION, "bible")
    assert late and late["state"] == "running" and _frames(late["kf"])[1:] == arrived, late
    assert page.evaluate(_INDICATOR_MOVING), "원의 출렁임도 끊기지 않는다"


def test_repress_skips_the_folded_bar_and_reduced_motion(browser):
    """접힌 탭 바의 성서 원형을 누르면 펼치기만 하고 다시 누르는 움직임은 없다(펼치는 움직임과 겹치지 않게). 움직임 줄이기에서는 고른 탭을 다시
    눌러도 원과 아이콘이 움직이지 않는다(이슈 #1206)."""
    for reduce in (False, True):
        ctx = browser.new_context(viewport={"width": 390, "height": 844}, user_agent=IPHONE_UA, has_touch=True, is_mobile=True,
                                  reduced_motion="reduce" if reduce else "no-preference")
        ctx.add_init_script(CLEAR_APP_STORAGE)
        ctx.add_init_script(_RECORD_MOVES)
        page = ctx.new_page()
        try:
            page.goto(f"{BASE_URL}/gen/1")
            page.wait_for_selector("article.chapter-text .verse", timeout=8_000)
            wait_app_ready(page)
            page.wait_for_timeout(300)
            if reduce:
                page.evaluate("() => { window.__moves = []; }")
                page.click("#tab-bar .tab-item[data-tab='bible']")
                page.wait_for_function("() => location.pathname !== '/gen/1'", timeout=10_000)
                page.wait_for_timeout(200)
                assert page.evaluate("() => window.__moves") == []
            else:
                page.evaluate("window.scrollTo({ top: 600, behavior: 'instant' })")
                page.wait_for_selector("#tab-dock.collapsed", timeout=5_000)
                page.wait_for_timeout(400)
                page.evaluate("() => { window.__moves = []; }")
                page.locator("#tab-dock.collapsed .tab-item[data-tab='bible']").click()
                page.wait_for_selector("#tab-dock:not(.collapsed)", timeout=5_000)
                page.wait_for_timeout(100)
                assert "bible" not in page.evaluate("() => window.__moves")
        finally:
            ctx.close()


@pytest.mark.parametrize("dpr", [1.25, 1.5, 1.75])
def test_circle_and_search_button_are_one_colour_at_fractional_scales(browser, dpr):
    """휴대폰 탭 바의 고른 탭 원과 검색 화면의 검색 원형도 화면 배율이 정수가 아닐 때 한 가지 색이다(원의 왼쪽과 오른쪽 안쪽, 이슈 #1224)."""
    from .test_top_bar import png_rows
    ctx = browser.new_context(viewport={"width": 390, "height": 844}, user_agent=IPHONE_UA, has_touch=True, is_mobile=True,
                              device_scale_factor=dpr)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()

    def sides(selector):
        box = page.locator(selector).bounding_box()
        y = int(box["height"] * dpr * 0.5)
        left, right = png_rows(page, page.screenshot(clip=box), [[int(5 * dpr), int(10 * dpr), y],
                                                                 [int((box["width"] - 10) * dpr), int((box["width"] - 5) * dpr), y]])
        return sum(left) / len(left), sum(right) / len(right)

    try:
        page.goto(f"{BASE_URL}/old_testament")
        wait_app_ready(page)
        page.wait_for_selector("#tab-bar .tab-item[data-tab='bible'][aria-current='page']", timeout=10_000)
        page.wait_for_timeout(600)
        left, right = sides("#tab-bar .tab-indicator")
        assert abs(left - right) <= 6, (dpr, left, right)
        page.click("#tab-search")
        page.wait_for_selector("#tab-search.active", timeout=10_000)
        page.wait_for_function("() => document.getAnimations().every((a) => a instanceof CSSTransition)", timeout=5_000)
        page.wait_for_timeout(400)
        left, right = sides("#tab-search")
        assert abs(left - right) <= 6, (dpr, left, right)
    finally:
        ctx.close()
