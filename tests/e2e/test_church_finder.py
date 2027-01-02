"""E2E: 가까운 교회 찾기의 목록 단계(ADR-111, 설계 docs/design/church-finder.md §5, §9).

교회의 자료(`/data/lectionary/churches.json`)는 지어낸 자료(`tests/fixtures/churches/churches.json`)로 대답한다. 위치는 Playwright의 위치 권한과
가짜 좌표로 준다. 위치 기능을 부른 횟수는 `navigator.geolocation.getCurrentPosition`을 감싸 센다. 서비스 워커는 막는다: 서비스 워커가 받은 요청은
`route`로 대답할 수 없다. 거리의 계산, 차례, 교구와 교무구로 묶기, 글은 유닛 시험(churches.test.js)이 본다.
"""

import json
import pathlib
import re

import pytest

from .conftest import BASE_URL, CLEAR_APP_STORAGE, IPHONE_UA, MOBILE_VIEWPORT, wait_app_ready

ROOT = pathlib.Path(__file__).resolve().parents[2]
FIXTURE = (ROOT / "tests" / "fixtures" / "churches" / "churches.json").read_text()
# 지어낸 가람교회(37.501, 127.025)에서 400m쯤 떨어진 자리
HERE = {"latitude": 37.5045, "longitude": 127.0240}

COUNT_GEO = """
(() => {
  window.__geoCalls = 0;
  const geo = navigator.geolocation;
  if (!geo) return;
  const orig = geo.getCurrentPosition.bind(geo);
  geo.getCurrentPosition = (ok, fail, opts) => { window.__geoCalls += 1; window.__geoOpts = opts; return orig(ok, fail, opts); };
})();
"""
# 바깥 페이지를 여는 단추가 부른 `window.open`을 적어 두고 창은 열지 않는다
RECORD_OPEN = """
window.__opened = [];
window.open = (url, target, features) => { window.__opened.push([String(url), target, features]); return null; };
"""
CONSENT = "#church-consent-modal"
NOTICE = "#bm-confirm-modal"


def _context(browser, *, size=None, geo="grant", script="", data="fixture"):
    mobile = size is None
    kw = {"viewport": size or MOBILE_VIEWPORT, "timezone_id": "Asia/Seoul", "service_workers": "block"}
    if mobile:
        kw.update(user_agent=IPHONE_UA, has_touch=True, is_mobile=True)
    if geo == "grant":
        kw.update(geolocation=HERE, permissions=["geolocation"])
    ctx = browser.new_context(**kw)
    ctx.add_init_script(CLEAR_APP_STORAGE + COUNT_GEO + RECORD_OPEN + script)
    requests = []

    def answer(route):
        requests.append(route.request.url)
        if data == "fixture":
            return route.fulfill(status=200, content_type="application/json", body=FIXTURE)
        return route.fulfill(status=404, body="not found")

    ctx.route("**/data/lectionary/churches.json", answer)
    ctx.church_requests = requests
    return ctx


def _open(page, path="/churches"):
    page.goto(f"{BASE_URL}{path}")
    wait_app_ready(page)


def _geo_calls(page):
    return page.evaluate("window.__geoCalls")


def _wait_until(page, expression, timeout_ms=10000):
    """`expression`이 참이 될 때까지 기다린다. `page.wait_for_function`의 문자열 조건은 기다리는 동안 페이지 안에서 문자열을 코드로 실행해,
    `unsafe-eval`을 허용하지 않는 앱의 CSP에 막힐 수 있다. `page.evaluate`는 막히지 않는다."""
    for _ in range(timeout_ms // 50):
        if page.evaluate(expression):
            return
        page.wait_for_timeout(50)
    raise AssertionError(f"timed out waiting for {expression}")


def _folds(page):
    """접고 펼치는 줄마다의 글(이름과 수)과 펼쳤는지. 눈에 보이는 줄만이다."""
    return [(b.inner_text().replace("\n", " "), b.get_attribute("aria-expanded") == "true") for b in page.locator(".church-fold").all() if b.is_visible()]


def _unfold(page):
    """위치를 찾기 전의 목록에서 교무구를 모두 펼친다."""
    page.wait_for_selector(".church-group--h3")
    page.evaluate("document.querySelectorAll('.church-fold[aria-expanded=false]').forEach((b) => b.click())")


def _pick(page, church_id):
    """교회의 줄을 누른다. 접힌 묶음에 있으면 그 묶음부터 펼친다."""
    row = f".church-row[data-church='{church_id}']"
    page.wait_for_selector(row, state="attached")
    page.evaluate("""(sel) => { for (let p = document.querySelector(sel).closest('.church-fold-panel'); p; p = p.parentElement.closest('.church-fold-panel'))
      if (p.hasAttribute('hidden')) document.querySelector(`[aria-controls="${p.id}"]`).click(); }""", row)
    page.click(row)


def test_home_button_opens_the_finder_without_loading_the_data_on_the_home(browser):
    """히어로 오른쪽 위의 단추가 찾기 화면을 연다. 홈을 그릴 때는 교회의 자료를 받지 않는다. ‹ 단추가 홈으로 돌아간다."""
    ctx = _context(browser)
    page = ctx.new_page()
    _open(page, "/")
    btn = page.locator(".home-hero .home-church-btn")
    btn.wait_for()
    assert btn.get_attribute("aria-label") == "가까운 교회 찾기"
    assert ctx.church_requests == []
    btn.click()
    page.wait_for_selector(".church-locate-btn")
    assert page.url == f"{BASE_URL}/churches"
    assert page.locator("#page-title").inner_text().startswith("가까운 교회 찾기")
    assert len(ctx.church_requests) == 1
    page.click("#page-title .title-back-btn")
    page.wait_for_selector("#app > .home")
    assert page.url == f"{BASE_URL}/"
    ctx.close()


def test_no_position_before_consent_and_cancel_changes_nothing(browser):
    """동의하기 전에는 위치를 묻지 않는다. 「취소」면 아무 일도 없고, 다시 누르면 모달이 다시 뜬다(설계 §5.5, §5.7)."""
    ctx = _context(browser)
    page = ctx.new_page()
    _open(page)
    page.wait_for_selector(".church-locate-btn")
    assert _geo_calls(page) == 0
    page.click(".church-locate-btn")
    page.wait_for_selector(f"{CONSENT}:not([hidden])")
    assert page.locator("#church-consent-title").inner_text() == "위치 정보 이용 동의"
    assert _geo_calls(page) == 0
    # 뒤의 어두운 곳을 눌러도 닫히지 않는다. Esc는 「취소」와 같다
    page.mouse.click(5, 5)
    assert page.locator(CONSENT).is_visible()
    page.keyboard.press("Escape")
    page.wait_for_selector(CONSENT, state="hidden")
    assert _geo_calls(page) == 0
    page.click(".church-locate-btn")
    page.wait_for_selector(f"{CONSENT}:not([hidden])")
    page.click(f"{CONSENT} .confirm-btn--text")
    page.wait_for_selector(CONSENT, state="hidden")
    assert _geo_calls(page) == 0
    assert page.locator(".church-locate-btn").is_visible()
    assert _folds(page)[0] == ("서울교구 8곳", True)
    page.click(".church-locate-btn")
    page.wait_for_selector(f"{CONSENT}:not([hidden])")
    ctx.close()


def test_consent_finds_the_nearest_first_with_distances(browser):
    """동의하면 위치를 한 번 받아 가까운 차례로 늘어놓고 거리를 적는다. 같은 실행 안의 「위치 다시 찾기」는 모달 없이 새로 받는다."""
    ctx = _context(browser)
    page = ctx.new_page()
    _open(page)
    page.click(".church-locate-btn")
    page.click(f"{CONSENT} .confirm-btn--fill")
    page.wait_for_selector(".church-relocate")
    assert _geo_calls(page) == 1
    opts = page.evaluate("window.__geoOpts")
    assert opts["enableHighAccuracy"] is False and opts["timeout"] == 15000 and opts["maximumAge"] == 60000
    assert page.locator(".church-locate-title").inner_text() == "지금 위치에서 가까운 순"
    names = page.locator(".church-row-name").all_inner_texts()
    assert names[0] == "가람교회"
    assert page.locator(".church-row-dist").first.inner_text() == "400m"
    # 거리를 모르는 교회(주소는 있는데 좌표가 없는 곳, 주소가 없는 곳)은 끝의 접힌 두 묶음에 있고 거리가 없다. 누르면 펼쳐진다
    folds = page.locator(".church-fold")
    assert _folds(page) == [("거리를 알 수 없는 교회 1곳", False), ("주소가 없는 교회 1곳", False)]
    assert page.locator(".church-group .church-row").first.is_hidden()
    for i in (0, 1):
        assert folds.nth(i).get_attribute("aria-expanded") == "false"
        folds.nth(i).click()
        assert folds.nth(i).get_attribute("aria-expanded") == "true"
    assert page.locator(".church-group").first.locator(".church-row-name").all_inner_texts() == ["솔내교회"]
    assert "들녘기도소" in page.locator(".church-group").last.inner_text()
    assert page.locator(".church-group .church-row-dist").count() == 0
    # 묶음의 이름이 목록의 이름이다(빈칸이 든 이름이라 번호를 붙인 id로 잇는다)
    assert page.locator(".church-group").last.locator("ul").get_attribute("aria-labelledby") == folds.last.locator(".church-fold-name").get_attribute("id")
    assert "거리는 직선 거리입니다." in page.locator(".church-foot").inner_text()
    # 위치는 주소와 저장소에 적지 않는다
    assert page.url == f"{BASE_URL}/churches"
    stored = page.evaluate("JSON.stringify(localStorage) + JSON.stringify(sessionStorage)")
    assert "37.50" not in stored and "127.02" not in stored
    page.click(".church-relocate")
    _wait_until(page, "window.__geoCalls === 2")
    assert page.locator(CONSENT).is_hidden()
    assert page.evaluate("window.__geoOpts.maximumAge") == 0
    # 동의는 그 기기에 기억한다: 앱을 다시 열어도 묻지 않는다(와이어프레임의 제안). 위치는 기억하지 않아 다시 「위치 찾기」다
    page.reload()
    wait_app_ready(page)
    page.click(".church-locate-btn")
    page.wait_for_selector(".church-relocate")
    assert page.locator(CONSENT).count() == 0 or page.locator(CONSENT).is_hidden()
    ctx.close()


def test_denied_position_shows_the_notice_and_keeps_the_list(browser):
    """브라우저가 거부하면 알림 창으로 까닭을 알리고, 목록(교구별)은 그대로다(설계 §5.7)."""
    ctx = _context(browser, geo="deny")
    page = ctx.new_page()
    _open(page)
    page.click(".church-locate-btn")
    page.click(f"{CONSENT} .confirm-btn--fill")
    page.wait_for_selector(f"{NOTICE}:not([hidden])", timeout=20000)
    assert page.locator("#bm-confirm-title").inner_text() == "위치가 허용되지 않았습니다"
    body = page.locator("#bm-confirm-body").inner_text()
    assert "‘위치 찾기’를 다시 눌러 주세요. 지금은 아래 목록에서 찾을 수 있습니다." in body
    page.click("#bm-confirm-ok")
    page.wait_for_selector(NOTICE, state="hidden")
    btn = page.locator(".church-locate-btn")
    assert btn.inner_text().strip() == "위치 찾기"
    assert btn.get_attribute("aria-disabled") is None
    assert _folds(page)[0] == ("서울교구 8곳", True)
    ctx.close()


def test_diocese_list_without_position(browser):
    """위치를 쓰지 않으면 교구로, 그 안을 교무구로 묶는다(사용자 지시 2027-01-01). 처음에는 교구가 펼쳐지고 교무구가 접혀 있어 교무구의 목록이 보인다.
    교무구가 없는 교회는 교구 바로 아래에 있다. 줄을 누르면 접고 펼치고, 교회를 보고 돌아오면 그대로이며, 찾기를 떠나면 처음으로 돌아간다."""
    ctx = _context(browser, script="localStorage.setItem('bible-parish', 'tstbbb');")
    page = ctx.new_page()
    _open(page)
    page.wait_for_selector(".church-group--h3")
    at_first = [
        ("서울교구 8곳", True), ("강남교무구 2곳", False), ("강북교무구 2곳", False), ("강원교무구 1곳", False), ("경기교무구 1곳", False), ("인천교무구 1곳", False),
        ("대전교구 2곳", True), ("충북교무구 1곳", False), ("대전교무구 1곳", False),
        ("부산교구 3곳", True), ("경남교무구 1곳", False), ("부산교무구 2곳", False)]
    assert _folds(page) == at_first
    rows = page.locator(".church-row:visible .church-row-name")
    assert rows.all_inner_texts() == ["새날주교좌성당"]
    # 제목의 단계: 교구는 h2, 교무구는 h3
    assert page.locator(".church-list h2").count() == 3 and page.locator(".church-list h3").count() == 9
    fold = page.get_by_role("button", name="강북교무구 2곳")
    assert fold.bounding_box()["height"] >= 44
    fold.click()
    # 이름순. 주소가 없는 교회도 제 교무구에 있고, 소속교회에는 표시가 붙는다. 목록의 이름은 수를 뺀 교무구의 이름이다
    assert [n.split()[0] for n in rows.all_inner_texts()] == ["새날주교좌성당", "나루교회", "들녘기도소"]
    assert page.locator(".church-row[data-church='tstbbb'] .church-badge").inner_text() == "소속교회"
    assert page.locator(".church-row[data-church='tstbbb']").evaluate("(a) => a.closest('ul').getAttribute('aria-labelledby')") == fold.locator(".church-fold-name").get_attribute("id")
    # 교구를 접으면 그 안이 모두 접히고, 다시 펼치면 안에서 펼친 교무구는 그대로다
    seoul = page.get_by_role("button", name="서울교구 8곳")
    seoul.click()
    assert _folds(page)[:2] == [("서울교구 8곳", False), ("대전교구 2곳", True)]
    assert rows.count() == 0
    seoul.click()
    assert rows.count() == 3
    page.get_by_role("button", name="부산교구 3곳").click()
    assert page.locator(".church-row-dist").count() == 0
    assert "주소록 확인 2026.12.28" in page.locator(".church-foot").inner_text()
    page.click(".church-row[data-church='tstbbb']")
    page.wait_for_selector(".church-card")
    page.click("#page-title .title-back-btn")
    page.wait_for_selector(".church-group--h3")
    after = _folds(page)
    assert ("강북교무구 2곳", True) in after and after[-1] == ("부산교구 3곳", False)
    page.click("#page-title .title-back-btn")
    page.wait_for_selector("#app > .home")
    page.click(".home-church-btn")
    page.wait_for_selector(".church-group--h3")
    assert _folds(page) == at_first
    ctx.close()


def test_find_in_page_opens_the_folded_group(browser):
    """접힌 묶음은 `hidden="until-found"`라 브라우저의 「페이지에서 찾기」가 그 안을 찾고, 찾은 묶음을 열 때 보내는 `beforematch`에 줄의 상태도
    따라 바뀐다. 「페이지에서 찾기」는 자동화할 수 없어 그 사건을 직접 보낸다."""
    ctx = _context(browser, size={"width": 1280, "height": 800})
    page = ctx.new_page()
    _open(page)
    page.wait_for_selector(".church-group--h3")
    row = page.locator(".church-row[data-church='tsthhh']")
    assert row.is_hidden()
    assert row.evaluate("(a) => a.closest('.church-fold-panel').getAttribute('hidden')") == "until-found"
    row.evaluate("(a) => a.closest('.church-fold-panel').dispatchEvent(new Event('beforematch', { bubbles: true }))")
    assert row.is_visible()
    assert ("부산교무구 2곳", True) in _folds(page)
    ctx.close()


def test_escape_leaves_the_groups_as_they_are(browser):
    """Esc는 펼친 묶음을 건드리지 않는다. app.js의 마지막 처리는 펼친 단추를 「접힘」으로 바꾸는데, 스스로 접고 펼치는 줄은 예외다."""
    ctx = _context(browser, size={"width": 1280, "height": 800})
    page = ctx.new_page()
    _open(page)
    _unfold(page)
    before = _folds(page)
    assert all(on for _, on in before)
    page.keyboard.press("Escape")
    page.wait_for_timeout(100)
    assert _folds(page) == before
    assert page.evaluate("document.activeElement.classList.contains('church-fold')") is False
    ctx.close()


def test_large_layout_opens_the_group_of_the_church_shown(browser):
    """큰 화면에서 교회의 주소를 바로 열거나 지도에서 점을 누르면, 그 교회가 든 묶음이 펼쳐져 강조된 줄이 보인다."""
    ctx = _context(browser, size={"width": 1280, "height": 800})
    page = ctx.new_page()
    _open(page, "/churches/tsthhh")
    page.wait_for_selector(".church-detail-col .church-card")
    assert page.locator(".church-row.is-current").is_visible()
    assert page.locator(".church-row.is-current .church-row-name").inner_text() == "바다교회"
    assert [f for f in _folds(page) if f[1]] == [("서울교구 8곳", True), ("대전교구 2곳", True), ("부산교구 3곳", True), ("부산교무구 2곳", True)]
    # 사용자가 접은 묶음은 같은 화면을 다시 그려도(설정을 바꿨을 때) 접힌 채다
    page.get_by_role("button", name="부산교구 3곳").click()
    page.evaluate("window.route({ redraw: true })")
    page.wait_for_selector(".church-detail-col .church-card")
    assert _folds(page)[-1] == ("부산교구 3곳", False)
    # 접어 둔 교구의 교회를 지도에서 골라도 교구와 교무구가 함께 펼쳐진다
    page.evaluate("""() => import('/js/app/churches.js').then((m) => m.setChurchMap((slot, options) => {
      window.__pick = options.onPick; return { select: () => {}, showNearby: () => {}, destroy: () => {} }; }))""")
    page.evaluate("window.route({ redraw: true })")
    _wait_until(page, "!!window.__pick")
    page.get_by_role("button", name="대전교구 2곳").click()
    page.evaluate("window.__pick('tstggg')")
    assert page.locator(".church-row.is-current .church-row-name").inner_text() == "솔내교회"
    assert page.locator(".church-row.is-current").is_visible()
    ctx.close()


def test_church_screen_links_do_not_carry_the_position(browser):
    """교회 화면(와이어프레임): 제목 표시줄의 이름, 교구와 교무구와 거리, 주소와 전화와 홈페이지, 「네이버 지도」와 「카카오맵」
    (사용자 의견 2026-12-26). 지도 사이트에는 교회의 주소만 넘기고 내 위치는 넘기지 않는다. ‹ 단추가 찾기 화면으로, 다시 홈으로 돌아간다."""
    ctx = _context(browser)
    page = ctx.new_page()
    _open(page, "/")
    page.click(".home-church-btn")
    page.click(".church-locate-btn")
    page.click(f"{CONSENT} .confirm-btn--fill")
    page.wait_for_selector(".church-relocate")
    page.click(".church-row[data-church='tstaaa']")
    page.wait_for_selector(".church-card")
    assert page.url == f"{BASE_URL}/churches/tstaaa"
    # 휴대폰의 교회 화면은 제목 표시줄에 교회의 이름을 적는다(와이어프레임). 문서 제목에는 없다(방문 기록, ADR-111 §9)
    assert page.locator("#page-title").inner_text().strip() == "가람교회"
    assert "가람교회" not in page.title()
    assert page.locator(".church-sub").inner_text() == "서울교구 강남교무구 · 400m"
    assert page.locator(".church-fact-label").all_inner_texts() == ["주소", "전화", "홈페이지"]
    assert page.locator("a.church-fact-link[href^='tel:']").get_attribute("href") == "tel:020000101"
    # 바깥 페이지는 링크가 아니라 단추로 연다: 구글 애널리틱스의 이탈 클릭 기록에 교회의 주소가 실리지 않는다(ADR-111 §9)
    assert page.locator(".church-card a[href^='http']").count() == 0
    # 「네이버 지도」와 「카카오맵」: 기기와 상관없이 같은 웹 주소에 교회의 주소(상세주소를 뗀 것)를 검색어로 넘긴다. 좌표와 내 위치는 넘기지 않는다
    # 두 단추 위에 제목을 두지 않는다(사용자 결정 2026-12-26). 단추마다의 이름이 뜻을 온전히 말한다
    assert page.locator(".church-open").inner_text().split() == ["네이버", "지도", "카카오맵"]
    assert page.locator(".church-open .church-action").all_inner_texts() == ["네이버 지도", "카카오맵"]
    assert [b.get_attribute("aria-label") for b in page.locator(".church-open .church-action").all()] == [
        "네이버 지도에서 열기, 새 창", "카카오맵에서 열기, 새 창"]
    page.click(".church-action[data-site='naver']")
    page.click(".church-action[data-site='kakao']")
    page.click("button.church-fact-link")
    opened = page.evaluate("window.__opened")
    q = "%EC%84%9C%EC%9A%B8%20%E2%97%8B%E2%97%8B%EA%B5%AC%20%EA%B0%80%EB%9E%8C%EB%A1%9C%2012"   # 「서울 ○○구 가람로 12」
    assert opened[0][0] == f"https://map.naver.com/p/search/{q}"
    assert opened[1][0] == f"https://map.kakao.com/link/search/{q}"
    for url, *_ in opened[:2]:
        assert not re.search(r"37\.50|127\.02", url)
    assert opened[2][0] == "https://garam.example"
    assert all(o[1] == "_blank" and "noopener" in o[2] and "noreferrer" in o[2] for o in opened)
    page.click("#page-title .title-back-btn")
    page.wait_for_selector(".church-relocate")
    assert page.url == f"{BASE_URL}/churches"
    # 같은 화면들 안에서는 위치를 그대로 쓴다
    assert page.locator(".church-row-dist").first.inner_text() == "400m"
    page.click("#page-title .title-back-btn")
    page.wait_for_selector("#app > .home")
    # 화면을 떠나면 위치를 버린다: 다시 들어오면 「내 위치 찾기」다. 동의는 같은 실행 안이라 다시 묻지 않는다
    page.click(".home-church-btn")
    page.wait_for_selector(".church-locate-btn")
    page.click(".church-locate-btn")
    page.wait_for_selector(".church-relocate")
    assert page.locator(CONSENT).is_hidden()
    ctx.close()


def test_church_address_opened_directly_goes_back_to_the_finder(browser):
    """교회 화면의 주소를 바로 열어도 ‹ 단추가 찾기 화면으로 간다. 없는 식별자는 찾기 화면이다(설계 §9.2)."""
    ctx = _context(browser)
    page = ctx.new_page()
    _open(page, "/churches/tstfff")
    page.wait_for_selector(".church-card")
    assert page.locator("#page-title").inner_text().strip() == "은하교회"
    assert page.locator(".church-sub").inner_text() == "대전교구 대전교무구"
    page.click("#page-title .title-back-btn")
    page.wait_for_selector(".church-locate-btn")
    assert page.url == f"{BASE_URL}/churches"
    # 교무구가 없는 교회(주교좌성당)는 교구만 적는다
    _open(page, "/churches/tstmmm")
    page.wait_for_selector(".church-card")
    assert page.locator(".church-sub").inner_text().strip() == "서울교구"
    _open(page, "/churches/nothere")
    page.wait_for_selector(".church-locate-btn")
    assert page.url == f"{BASE_URL}/churches"
    # 그 자리의 ‹ 단추는 찾기 화면의 것이라 한 번에 홈으로 간다
    assert page.locator("#page-title .title-back-btn").get_attribute("aria-label") == "홈"
    page.click("#page-title .title-back-btn")
    page.wait_for_selector("#app > .home")
    ctx.close()


def test_position_arriving_after_leaving_is_dropped(browser):
    """위치를 받는 동안 화면을 떠나면 늦게 온 위치는 버리고 창도 띄우지 않는다. 다시 들어오면 「내 위치 찾기」다(ADR-111 §1, 설계 §5.7)."""
    slow = """
    (() => { const geo = navigator.geolocation; const orig = geo.getCurrentPosition.bind(geo);
      geo.getCurrentPosition = (ok, fail, opts) => { window.__geoCalls += 1; setTimeout(() => orig(ok, fail, opts), 1500); }; })();
    """
    ctx = _context(browser, script=slow)
    page = ctx.new_page()
    _open(page, "/")
    page.click(".home-church-btn")
    page.click(".church-locate-btn")
    page.click(f"{CONSENT} .confirm-btn--fill")
    _wait_until(page, "window.__geoCalls === 1")
    assert page.locator(".church-locate-btn").get_attribute("aria-disabled") == "true"
    page.click("#page-title .title-back-btn")
    page.wait_for_selector("#app > .home")
    page.wait_for_timeout(2000)
    assert page.locator(f"{NOTICE}:not([hidden])").count() == 0
    page.click(".home-church-btn")
    page.wait_for_selector(".church-locate-btn")
    assert page.locator(".church-row-dist").count() == 0
    assert page.locator(".church-locate-btn").get_attribute("aria-disabled") is None
    ctx.close()


def test_inaccurate_position_and_device_without_location(browser):
    """오차가 1km를 넘으면 목록 위에 안내가 있다. 위치 기능이 없는 기기는 동의를 묻지 않고 알림 창으로 알린다(설계 §5.2, §5.7)."""
    ctx = _context(browser)
    ctx.set_geolocation({**HERE, "accuracy": 3000})
    page = ctx.new_page()
    _open(page)
    page.click(".church-locate-btn")
    page.click(f"{CONSENT} .confirm-btn--fill")
    page.wait_for_selector(".church-relocate")
    assert page.locator(".church-locate-note").inner_text() == "위치가 정확하지 않을 수 있습니다."
    ctx.close()
    ctx = _context(browser, geo="none", script="Object.defineProperty(Navigator.prototype, 'geolocation', { get: () => undefined });")
    page = ctx.new_page()
    _open(page)
    page.click(".church-locate-btn")
    # 위치 기능이 없으면 동의를 묻지 않고 바로 알린다
    page.wait_for_selector(f"{NOTICE}:not([hidden])")
    assert page.locator(CONSENT).count() == 0 or page.locator(CONSENT).is_hidden()
    assert page.locator("#bm-confirm-title").inner_text() == "위치를 받을 수 없습니다"
    ctx.close()


def test_map_slot_hands_the_map_presses_to_the_finder(browser):
    """찾기 화면은 지도 모듈(`church-map.js`의 `mountChurchMap`)을 `setChurchMap`으로 받아 그 자리에 지도를 넣고(지도 PR #1248이 잇는다), 지도의
    눌림(「지도 보기」, 둥근 「위치 찾기」, 점, 「이 지도에서 다시 찾기」)을 찾기 화면이 처리한다(설계 §4.5 「앱 쪽 모듈」). 지도 모듈 대신 그 눌림을
    부르는 가짜로 바꿔 본다. 진짜 지도 모듈과 이은 모습은 `test_church_map.py`가 본다."""
    ctx = _context(browser)
    page = ctx.new_page()
    _open(page)
    page.wait_for_selector(".church-locate-btn")
    # 진짜 지도 모듈이 이어져 있어, 처음 여는 기기에는 지도 자리에 「지도 보기」의 안내가 있다
    page.wait_for_selector(".church-map-slot .church-map-gate")
    page.evaluate("""() => import('/js/app/churches.js').then((m) => m.setChurchMap((slot, options) => {
      window.__map = { options, calls: [] };
      const btn = Object.assign(document.createElement('button'), { className: 'fake-locate', textContent: '지도의 위치 단추' });
      btn.addEventListener('click', () => options.onLocate());
      slot.append(Object.assign(document.createElement('p'), { className: 'fake-map', textContent: String(options.opened) }), btn);
      return {
        select: (id) => window.__map.calls.push(['select', id]),
        showNearby: (near) => window.__map.calls.push(['showNearby', near]),
        destroy: () => { window.__destroyed = (window.__destroyed ?? 0) + 1; },
      };
    }))""")
    page.click("#page-title .title-back-btn")
    page.wait_for_selector("#app > .home")
    page.click(".home-church-btn")
    page.wait_for_selector(".church-map-slot .fake-map")
    # 교회 목록을 넘기고, 「지도 보기」를 누른 적이 없는 기기다
    assert page.evaluate("window.__map.options.churches.length") == 13
    assert page.locator(".fake-map").inner_text() == "false"
    # 「지도 보기」를 누르면 그 기기에 기억해, 다음에 그릴 때 `opened`가 참이다
    page.evaluate("window.__map.options.onOpenMap()")
    assert page.evaluate("localStorage.getItem('bible-church-map-open')") == "1"
    # 동의하기 전에 「이 지도에서 다시 찾기」로 목록을 다시 늘어놓으면 줄의 단추는 「위치 찾기」이고, 누르면 동의 모달부터 뜬다
    page.evaluate("window.__map.options.onSearchHere({ center: { lat: 37.5, lng: 127.0 }, zoom: 12 })")
    assert page.locator(".church-locate-title").inner_text() == "지도의 가운데에서 가까운 순"
    assert page.locator(".church-relocate").inner_text() == "위치 찾기"
    # 지도의 둥근 「위치 찾기」도 동의 모달부터다. 지도 쪽 단추의 글과 상태는 바꾸지 않는다
    page.click(".fake-locate")
    page.wait_for_selector(f"{CONSENT}:not([hidden])")
    assert _geo_calls(page) == 0
    # 지도가 있으면 동의 글은 와이어프레임의 것(지도에 내 위치를 표시한다)이다
    assert "네이버 지도에 표시" in page.locator("#church-consent-body").inner_text()
    page.click(f"{CONSENT} .confirm-btn--fill")
    page.locator(".church-relocate", has_text="위치 다시 찾기").wait_for()
    assert page.locator(".fake-locate").inner_text() == "지도의 위치 단추"
    assert page.locator(".fake-locate").get_attribute("aria-disabled") is None
    # 위치를 받은 뒤에도 지도의 자리는 그대로이고, 지도를 내 위치로 옮기며 가까운 교회를 알린다
    assert page.locator(".fake-map").count() == 1
    near = page.evaluate("window.__map.calls.find((c) => c[0] === 'showNearby')[1]")
    assert near["position"] == {"lat": HERE["latitude"], "lng": HERE["longitude"]}
    assert near["nearestIds"][0] == "tstaaa"
    # 지도의 점을 누르면 그 교회의 화면이다(휴대폰). 찾기 화면의 지도를 치우고, 그 교회를 고른 지도를 새로 넣는다
    page.evaluate("window.__map.options.onPick('tsthhh')")
    page.wait_for_selector(".church-card")
    assert page.locator("#page-title").inner_text().strip() == "바다교회"
    assert page.evaluate("window.__destroyed") == 1
    assert page.evaluate("window.__map.options.selected") == "tsthhh"
    # 내 위치를 받은 뒤라 그 표시도 그리지만, 지도는 고른 교회에 둔다
    assert page.evaluate("window.__map.calls.map((c) => [c[0], c[1].keepView])") == [["showNearby", True]]
    # 교회 화면의 지도에는 찾기 화면의 단추가 없다
    assert page.evaluate("[window.__map.options.onLocate, window.__map.options.onSearchHere].every((f) => f === undefined)")
    ctx.close()


def test_data_not_loaded_shows_the_failure_and_retry(browser):
    """자료를 받지 못하면(아직 배포되지 않았거나 받지 못함) 안내와 「다시 시도」다. 오프라인이면 인터넷에 연결하라는 안내다(설계 §9.7)."""
    ctx = _context(browser, data="missing")
    page = ctx.new_page()
    _open(page)
    page.wait_for_selector(".church-status .church-retry")
    assert "교회 목록을 불러오지 못했습니다." in page.locator(".church-status").inner_text()
    ctx.close()
    ctx = _context(browser)
    page = ctx.new_page()
    _open(page, "/")
    page.locator(".home-church-btn").wait_for()
    ctx.set_offline(True)
    ctx.unroute("**/data/lectionary/churches.json")
    page.click(".home-church-btn")
    page.wait_for_selector(".church-status .church-retry")
    assert "인터넷에 연결하면 가까운 교회를 찾을 수 있습니다." in page.locator(".church-status").inner_text()
    ctx.close()


def test_small_screen_largest_font_fits(browser):
    """폭 320px, 가장 큰 글자(24)에서 히어로의 단추를 누르는 영역이 44px이고, 홈과 찾기 화면, 교회 화면이 옆으로 넘치지 않는다."""
    ctx = _context(browser, size={"width": 320, "height": 568}, script="localStorage.setItem('bible-font-size', '24');")
    page = ctx.new_page()
    _open(page, "/")
    page.locator(".home-church-btn").wait_for()
    box = page.evaluate("""() => { const a = document.querySelector('.home-church-btn'); const r = a.getBoundingClientRect();
      const b = getComputedStyle(a, '::before');
      return { w: Math.max(r.width, parseFloat(b.width) || 0), h: Math.max(r.height, parseFloat(b.height) || 0) }; }""")
    assert box["w"] >= 44 and box["h"] >= 44, box
    overflow = "document.documentElement.scrollWidth - document.documentElement.clientWidth"
    assert page.evaluate(overflow) <= 0
    page.click(".home-church-btn")
    page.wait_for_selector(".church-locate-btn")
    assert page.evaluate(overflow) <= 0
    # 교무구를 펼쳐도 넘치지 않는다
    _unfold(page)
    assert page.evaluate(overflow) <= 0
    page.click(".church-row[data-church='tstccc']")
    page.wait_for_selector(".church-card")
    assert page.evaluate(overflow) <= 0
    # 「네이버 지도」와 「카카오맵」은 한 줄에 들어가지 않으면 위아래로 쌓이고, 둘 다 글이 잘리지 않고 누르는 영역이 44px 이상이다
    boxes = page.evaluate("""() => [...document.querySelectorAll('.church-open .church-action')].map((b) => {
      const r = b.getBoundingClientRect(); return { w: r.width, h: r.height, fits: b.scrollWidth <= b.clientWidth }; })""")
    assert len(boxes) == 2 and all(b["h"] >= 44 and b["w"] >= 44 and b["fits"] for b in boxes), boxes
    ctx.close()


LAYOUT_OF_MAP_BUTTONS = """() => {
  const [a, b] = [...document.querySelectorAll('.church-open .church-action')].map((x) => x.getBoundingClientRect());
  return { side: Math.abs(a.top - b.top) < 1, sameWidth: Math.abs(a.width - b.width) < 1, naverFirst: a.top < b.top || a.left < b.left };
}"""


def test_map_buttons_side_by_side_when_wide_and_stacked_when_narrow(browser):
    """「네이버 지도」와 「카카오맵」은 넓으면 나란히, 좁으면 위아래다(사용자 결정 2026-12-26). 390px의 기본 글자와 큰 화면의 카드에서는 나란히,
    320px의 기본 글자에서는 위아래이고, 어느 쪽이든 두 단추의 폭이 같고 네이버 지도가 먼저다."""
    for size, mobile, side in (({"width": 390, "height": 844}, True, True), ({"width": 320, "height": 640}, True, False),
                               ({"width": 1280, "height": 800}, False, True)):
        kw = {"user_agent": IPHONE_UA, "has_touch": True, "is_mobile": True} if mobile else {}
        ctx = browser.new_context(viewport=size, service_workers="block", timezone_id="Asia/Seoul", **kw)
        ctx.add_init_script(CLEAR_APP_STORAGE)
        ctx.route("**/data/lectionary/churches.json", lambda r: r.fulfill(status=200, content_type="application/json", body=FIXTURE))
        page = ctx.new_page()
        _open(page, "/churches/tstaaa")
        page.wait_for_selector(".church-open .church-action")
        got = page.evaluate(LAYOUT_OF_MAP_BUTTONS)
        assert got == {"side": side, "sameWidth": True, "naverFirst": True}, (size, got)
        ctx.close()


BUTTON = """() => { const b = document.querySelector('.home-church-btn').getBoundingClientRect(), h = document.querySelector('.home-hero-head').getBoundingClientRect(),
  s = document.querySelector('.home-church-label > span'), d = document.querySelector('.home-date');
  return { width: b.width, height: b.height, gapRight: Math.round(h.right - b.right), left: b.left - h.left, words: s.getBoundingClientRect().width, all: s.scrollWidth,
    date: d.getBoundingClientRect().right, button: b.left, dateShown: getComputedStyle(d).opacity, over: document.documentElement.scrollWidth - innerWidth }; }"""


@pytest.mark.parametrize("width, font", [(390, 18), (320, 18), (320, 24)])
def test_the_home_button_grows_to_the_left_then_opens_the_finder(browser, width, font):
    """평소에는 아이콘만 있는 원이다. 누르면 오른쪽 끝은 그대로 왼쪽으로 늘어나 이름을 보인 뒤 옮긴다(사용자 결정 2027-01-02)."""
    ctx = _context(browser, size={"width": width, "height": 700}, script=f"localStorage.setItem('bible-font-size', '{font}');")
    page = ctx.new_page()
    _open(page, "/")
    page.locator(".home-church-btn").wait_for()
    rest = page.evaluate(BUTTON)
    assert abs(rest["width"] - rest["height"]) < 1 and rest["words"] == 0 and rest["gapRight"] == 0, rest
    page.evaluate("() => { window.__enter = window.route; window.route = () => { window.__grown = (%s)(); window.route = window.__enter; window.route(); }; }" % BUTTON)
    page.click(".home-church-btn")
    page.click(".home-church-btn", force=True, no_wait_after=True)   # 두 번 눌러도 한 번 옮긴다
    page.wait_for_selector(".church-locate-btn")
    grown = page.evaluate("() => window.__grown")
    assert grown["words"] >= grown["all"] - 1 or grown["left"] < 1, grown   # 가장 큰 글자에서만 줄을 다 쓰고도 모자란다
    assert grown["gapRight"] == 0 and grown["left"] >= 0 and grown["over"] <= 0, grown
    assert font == 24 or grown["words"] >= grown["all"] - 1, grown
    assert grown["date"] <= grown["button"] or grown["dateShown"] == "0", grown
    page.click("#page-title .title-back-btn")
    page.wait_for_selector("#app > .home")
    assert page.url == f"{BASE_URL}/"
    page.wait_for_timeout(400)
    assert page.evaluate(BUTTON)["words"] == 0   # 돌아온 홈에서는 다시 원이다
    ctx.close()


def test_the_home_button_does_not_move_for_those_who_ask_for_less(browser):
    ctx = _context(browser)
    page = ctx.new_page()
    page.emulate_media(reduced_motion="reduce")
    _open(page, "/")
    page.locator(".home-church-btn").wait_for()
    assert page.evaluate("() => { document.querySelector('.home-church-btn').click(); return location.pathname; }") == "/churches"
    ctx.close()


PRESS = "document.querySelector('.home-church-btn').click();"
WHILE_IT_GROWS = {
    "another screen": ("document.querySelector('.home-date').click();", "/calendar"),
    "another screen and back": ("history.pushState({}, '', '/calendar'); history.back();", "/"),
    "the profile menu": ("document.querySelector('.home-greeting .profile-btn').click();", "/"),
    "the app goes to the background": ("Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange'));", "/"),
    "the page is put away": ("window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));", "/"),
}


@pytest.mark.parametrize("what", WHILE_IT_GROWS)
def test_what_comes_while_the_button_grows_wins(browser, what):
    """늘어나는 0.3초 동안 다른 일이 생기면 옮기지 않는다. 나중에 홈으로 돌아왔을 때 저절로 옮겨 가면 안 된다."""
    ctx = _context(browser)
    page = ctx.new_page()
    _open(page, "/")
    page.locator(".home-church-btn").wait_for()
    script, path = WHILE_IT_GROWS[what]
    page.evaluate(f"() => {{ {PRESS} {script} }}")
    page.wait_for_timeout(700)
    assert page.evaluate("() => location.pathname").startswith(path) and "churches" not in page.url
    if path == "/":
        assert page.evaluate(BUTTON)["words"] == 0
        page.evaluate("() => { delete document.visibilityState; }")
        page.evaluate(f"() => {{ {PRESS} }}")   # 다시 누르면 옮긴다
        page.wait_for_url("**/churches")
    ctx.close()


@pytest.mark.parametrize("motion", ["no-preference", "reduce"])
def test_pressing_again_and_again_opens_the_finder_once(browser, motion):
    """옮기기 시작한 뒤나 홈이 다시 그려진 뒤에 또 눌러도 방문 기록은 하나만 는다."""
    ctx = _context(browser)
    page = ctx.new_page()
    page.emulate_media(reduced_motion=motion)
    _open(page, "/")
    page.locator(".home-church-btn").wait_for()
    before = page.evaluate("() => history.length")
    page.evaluate("""() => { const btn = document.querySelector('.home-church-btn'), end = performance.now() + 900;
      const again = () => { btn.click(); document.querySelector('.home-church-btn')?.click(); if (performance.now() < end) setTimeout(again, 20); }; again();
      setTimeout(() => window.homeScreen?.refresh?.(), 100); }""")
    page.wait_for_selector(".church-locate-btn")
    page.wait_for_timeout(1000)
    assert page.evaluate("() => history.length") == before + 1
    page.click("#page-title .title-back-btn")
    page.wait_for_selector("#app > .home")
    assert page.url == f"{BASE_URL}/"
    ctx.close()


def test_the_words_of_the_home_button_are_not_cut(browser):
    """글을 숨기려고 넘치는 것을 자른다. 줄 높이가 글자 크기와 같으면 글꼴에 따라 윗부분이 잘린다."""
    ctx = _context(browser)
    page = ctx.new_page()
    _open(page, "/")
    page.locator(".home-church-btn").wait_for()
    room = page.evaluate("""() => { const s = document.querySelector('.home-church-label > span'), c = getComputedStyle(s), b = document.querySelector('.home-church-btn').getBoundingClientRect(), r = s.getBoundingClientRect();
      return { line: parseFloat(c.lineHeight) / parseFloat(c.fontSize), off: (r.top + r.bottom) / 2 - (b.top + b.bottom) / 2 }; }""")
    assert room["line"] >= 1.3 and abs(room["off"]) < 0.6, room
    ctx.close()


@pytest.mark.parametrize("font", [16, 18, 24])
def test_the_home_button_can_be_pressed_in_44px(browser, font):
    ctx = _context(browser, size={"width": 390, "height": 700}, script=f"localStorage.setItem('bible-font-size', '{font}');")
    page = ctx.new_page()
    _open(page, "/")
    page.locator(".home-church-btn").wait_for()
    hit = page.evaluate("""() => { const a = document.querySelector('.home-church-btn'), r = a.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2;
      return [[-21.5, 0], [21.5, 0], [0, -21.5], [0, 21.5]].map(([dx, dy]) => a.contains(document.elementFromPoint(x + dx, y + dy))); }""")
    assert hit == [True] * 4
    ctx.close()


IN_THE_CARD = """() => { const box = (s) => document.querySelector(s).getBoundingClientRect(), b = box('.home-church-btn'), card = box('.home-top'), row = box('.home-greeting'), week = box('.home-week');
  const words = document.createRange(); words.selectNodeContents(document.querySelector('.home-greeting-text')); const w = words.getBoundingClientRect();
  return { top: b.top - card.top, right: card.right - b.right, inner: card.right - row.right, middle: (b.top + b.bottom) / 2 - (w.top + w.bottom) / 2, afterWords: b.left - w.right, words: w.height, week: week.top - b.bottom }; }"""
GROWN = "() => { const s = document.querySelector('.home-church-label > span'); return s.getBoundingClientRect().width >= s.scrollWidth - 1; }"


@pytest.mark.parametrize("name", ["바르톨로메오", "프란치스코 하비에르 마리아 막달레나", "Elizabeth Alexandra Johnson-Montgomery"])
@pytest.mark.parametrize("width, height, font", [(1280, 800, 18), (1024, 768, 24), (820, 1180, 18), (700, 900, 24)])
def test_the_home_button_is_in_the_top_right_corner_of_the_large_card(browser, width, height, font, name):
    """큰 화면의 카드는 인사말 줄부터 시작한다. 단추는 그 줄의 오른쪽 끝이고(사용자 지시 2027-01-02), 늘어나도 긴 인사말을 가리거나 움직이지 않는다."""
    ctx = _context(browser, size={"width": width, "height": height}, script=f"localStorage.setItem('bible-font-size', '{font}');")
    page = ctx.new_page()
    _open(page, "/")
    page.locator(".home-church-btn").wait_for()
    page.evaluate("(name) => { document.querySelector('.home-greeting-text').textContent = `주님께서 ${name}와 함께`; }", name)
    page.wait_for_timeout(100)
    at = page.evaluate(IN_THE_CARD)
    assert abs(at["right"] - at["inner"]) < 1 and abs(at["middle"]) < 1.5 and 0 < at["top"] <= at["right"] + font and at["afterWords"] > 0 and at["week"] > 0, at
    page.hover(".home-church-btn")
    page.wait_for_function(GROWN)
    grown = page.evaluate(IN_THE_CARD)
    assert abs(grown["right"] - at["right"]) < 1 and grown["afterWords"] > 0 and grown["words"] == at["words"], grown
    ctx.close()


def test_the_home_button_moves_with_the_layout_and_keeps_its_place_in_the_tab_order(browser):
    """큰 화면에서는 날짜보다 위에 있으므로 날짜보다 먼저 포커스를 받는다. 창을 좁히면 날짜의 줄로 돌아간다."""
    ctx = _context(browser, size={"width": 1280, "height": 800})
    page = ctx.new_page()
    _open(page, "/")
    page.locator(".home-greeting .home-church-btn").wait_for()
    page.locator(".home-church-btn").focus()
    page.keyboard.press("Tab")
    assert page.evaluate("document.activeElement.className") == "home-date"
    page.keyboard.press("Shift+Tab")
    page.set_viewport_size({"width": 390, "height": 800})
    page.locator(".home-hero-head .home-church-btn").wait_for()
    assert page.evaluate("document.activeElement.className") == "home-church-btn"   # 옮겨도 포커스가 남는다
    page.keyboard.press("Shift+Tab")
    assert page.evaluate("document.activeElement.className") == "home-date"
    page.set_viewport_size({"width": 1280, "height": 800})
    page.locator(".home-greeting .home-church-btn").wait_for()
    page.click(".home-church-btn")
    page.wait_for_url("**/churches")
    ctx.close()


@pytest.mark.parametrize("width, then", [(1280, "redraw"), (1280, 390), (320, 1280)])
def test_the_press_goes_on_when_the_home_is_drawn_again_or_the_layout_changes(browser, width, then):
    """늘어나는 0.3초 동안 홈이 다시 그려지거나 창의 크기가 바뀌어도 찾기 화면을 연다. 숨긴 날짜는 줄을 떠나면 다시 보인다."""
    ctx = _context(browser, size={"width": width, "height": 800})
    page = ctx.new_page()
    _open(page, "/")
    page.locator(".home-church-btn").wait_for()
    if then == "redraw":
        page.evaluate("() => { const old = document.querySelector('.home'); document.querySelector('.home-church-btn').click(); window.redrawHere({ beforeEvent: false, pageView: false }); window.__drawn = old; }")
    else:
        page.evaluate("""() => { window.__dates = []; new MutationObserver(() => { const b = document.querySelector('.home-church-btn'), h = document.querySelector('.home-hero-head');
          if (b && h) window.__dates.push([h.contains(b), h.classList.contains('home-hero-head--over')]); }).observe(document.querySelector('.home-top'), { subtree: true, childList: true }); }""")
        page.evaluate("document.querySelector('.home-church-btn').click()")
        page.set_viewport_size({"width": then, "height": 800})
    page.wait_for_url("**/churches", timeout=3000)
    page.wait_for_selector(".church-locate-btn")
    if then == 1280:
        assert page.evaluate("window.__dates.at(-1)") == [False, False]
    ctx.close()


def test_the_home_button_shows_its_name_to_the_mouse_and_the_keyboard(browser):
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, service_workers="block", timezone_id="Asia/Seoul")
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    _open(page, "/")
    page.locator(".home-church-btn").wait_for()
    for show in (lambda: page.hover(".home-church-btn"), lambda: (page.mouse.move(5, 790), page.locator(".home-date").focus(), page.keyboard.press("Shift+Tab"))):
        show()
        page.wait_for_function("() => { const s = document.querySelector('.home-church-label > span'); return s.getBoundingClientRect().width >= s.scrollWidth - 1; }")
    page.keyboard.press("Enter")
    page.wait_for_url("**/churches")
    ctx.close()


def test_large_layout_opens_the_church_beside_the_list(browser):
    """큰 화면: 왼쪽에 목록, 오른쪽에 고른 교회. 줄을 누르면 화면을 옮기지 않고 오른쪽이 바뀌며 주소가 따라간다. ‹ 단추는 홈으로 간다."""
    ctx = _context(browser, size={"width": 1280, "height": 800})
    page = ctx.new_page()
    _open(page, "/")
    page.click(".home-church-btn")
    page.wait_for_selector(".church-view--split .church-detail-hint")
    assert page.locator(".church-detail-hint").inner_text() == "목록에서 교회를 누르면 여기에 보입니다."
    _pick(page, "tsthhh")
    page.wait_for_selector(".church-detail-col .church-card")
    assert page.url == f"{BASE_URL}/churches/tsthhh"
    assert page.locator(".church-detail-col .church-name").inner_text() == "바다교회"
    assert page.locator(".church-row[data-church='tsthhh']").get_attribute("aria-current") == "true"
    left, right = page.evaluate("""() => [document.querySelector('.church-list-col').getBoundingClientRect().right,
      document.querySelector('.church-detail-col').getBoundingClientRect().left]""")
    assert left < right
    # 동의 모달은 큰 화면에서도 가운데의 창이다
    page.click(".church-locate-btn")
    page.wait_for_selector(f"{CONSENT}:not([hidden])")
    r = page.locator(CONSENT).bounding_box()
    assert abs((r["x"] + r["width"] / 2) - 640) < 2
    page.click(f"{CONSENT} .confirm-btn--text")
    page.click("#page-title .title-back-btn")
    page.wait_for_selector("#app > .home")
    ctx.close()


def test_notice_says_some_locations_are_being_registered(browser):
    """좌표가 없는 교회가 있으면 화면의 맨 위에 위치 정보를 등록하는 중이라는 안내가 있다(사용자 지시 2026-12-27). 그 교회의 화면에는 지도가 없고
    까닭을 한 줄로 적는다. 좌표가 모두 있으면 안내가 없다."""
    ctx = _context(browser)
    page = ctx.new_page()
    _open(page)
    notice = page.locator(".church-notice")
    notice.wait_for()
    assert notice.inner_text() == "교회 1곳의 위치 정보를 등록하는 중입니다. 지도에는 아직 보이지 않지만 목록에서 찾을 수 있습니다."
    assert page.evaluate("document.querySelector('.church-list-col').firstElementChild.className") == "church-notice"
    # 주소는 있는데 좌표가 없는 솔내교회
    _unfold(page)
    page.locator(".church-row", has_text="솔내교회").click()
    page.wait_for_selector(".church-card")
    assert page.locator(".church-map-slot").count() == 0
    assert "지도에 표시할 위치 정보를 등록하는 중입니다." in page.locator(".church-card").inner_text()
    page.click("#page-title .title-back-btn")
    # 주소가 없는 교회에는 적지 않는다
    page.locator(".church-row", has_text="들녘기도소").click()
    page.wait_for_selector(".church-card")
    assert "등록하는 중" not in page.locator(".church-card").inner_text()
    ctx.close()
    full = json.loads(FIXTURE)
    for c in full["churches"]:
        if c.get("address"):
            c.setdefault("lat", 37.5)
            c.setdefault("lng", 127.0)
    ctx = _context(browser)
    ctx.route("**/data/lectionary/churches.json", lambda r: r.fulfill(status=200, content_type="application/json", body=json.dumps(full)))
    page = ctx.new_page()
    _open(page)
    page.wait_for_selector(".church-list")
    assert page.locator(".church-notice").count() == 0
    ctx.close()


def test_position_arriving_on_the_church_screen_keeps_its_map(browser):
    """「위치 찾기」를 누르고 위치를 기다리는 동안 휴대폰에서 교회를 고르면, 위치가 온 뒤에도 교회 화면의 지도를 다시 불러오지 않는다. 거리만
    더하고, 초점은 그대로이며, 지도는 내 위치를 표시할 뿐 보던 곳에 있다."""
    ctx = _context(browser, script="""
    (() => { const geo = navigator.geolocation; const orig = geo.getCurrentPosition.bind(geo);
      geo.getCurrentPosition = (ok, fail, opts) => { window.__sendPosition = () => orig(ok, fail, opts); }; })();
    """)
    page = ctx.new_page()
    _open(page)
    page.evaluate("""() => import('/js/app/churches.js').then((m) => m.setChurchMap((slot, options) => {
      window.__mounts = (window.__mounts ?? 0) + 1;
      window.__calls = [];
      return {
        select: (id) => window.__calls.push(['select', id]),
        showNearby: (near) => window.__calls.push(['showNearby', near.keepView]),
        destroy: () => {},
      };
    }))""")
    page.click(".church-locate-btn")
    page.click(f"{CONSENT} .confirm-btn--fill")
    _wait_until(page, "!!window.__sendPosition")
    _pick(page, "tsthhh")
    page.wait_for_selector(".church-card")
    page.focus(".church-fact-btn")
    mounts = page.evaluate("window.__mounts")
    page.evaluate("window.__sendPosition()")
    _wait_until(page, "/[0-9]k?m$/.test(document.querySelector('.church-card .church-sub')?.innerText ?? '')")
    assert page.evaluate("window.__mounts") == mounts
    assert page.evaluate("window.__calls") == [["showNearby", True]]
    # 이 화면에는 목록이 없으므로 화면 읽기 프로그램에 목록의 차례를 알리지 않는다
    _wait_until(page, "[...document.querySelectorAll('[aria-live], [role=status]')].some((e) => e.textContent.startsWith('가장 가까운 곳은 가람교회'))")
    assert page.evaluate("document.activeElement.classList.contains('church-fact-btn')")
    ctx.close()


def test_redraw_for_a_setting_keeps_the_scroll(browser):
    """큰 화면의 설정 팝오버에서 외경 설정을 바꾸면 같은 주소를 다시 그린다(settings-ui.js `redrawThenAnnounce`). 목록의 보던 자리는 그대로다."""
    ctx = _context(browser, size={"width": 1280, "height": 600})
    page = ctx.new_page()
    _open(page)
    page.wait_for_selector(".church-view--split .church-list")
    page.evaluate("window.scrollTo({ top: 150, behavior: 'instant' })")
    before = page.evaluate("window.scrollY")
    assert before > 0
    page.evaluate("window.route({ redraw: true })")
    page.wait_for_timeout(200)
    assert page.evaluate("window.scrollY") == before
    ctx.close()


def test_position_failing_on_the_church_screen_opens_no_dialog(browser):
    """위치를 기다리는 동안 휴대폰에서 교회를 골랐으면, 위치를 받지 못해도 알림 창을 띄우지 않는다. 그 화면에는 창이 가리키는 단추와 목록이 없다.
    찾기 화면으로 돌아오면 「위치 찾기」를 다시 누를 수 있다."""
    ctx = _context(browser, script="""
    (() => { navigator.geolocation.getCurrentPosition = (ok, fail) => { window.__failPosition = () => fail({ code: 3 }); }; })();
    """)
    page = ctx.new_page()
    _open(page)
    page.click(".church-locate-btn")
    page.click(f"{CONSENT} .confirm-btn--fill")
    _wait_until(page, "!!window.__failPosition")
    _pick(page, "tsthhh")
    page.wait_for_selector(".church-card")
    page.evaluate("window.__failPosition()")
    page.wait_for_timeout(300)
    assert page.locator(NOTICE).is_hidden()
    page.click("#page-title .title-back-btn")
    page.wait_for_selector(".church-locate-btn")
    assert page.locator(".church-locate-btn").inner_text() == "위치 찾기"
    assert page.locator(".church-locate-btn").get_attribute("aria-disabled") is None
    ctx.close()


def test_update_reload_brings_back_the_place_in_the_list(browser):
    """앱이 업데이트되어 화면을 다시 불러와도 목록의 보던 자리로 돌아온다(ADR-067 §4). 교회의 자료를 받아 목록을 그린 뒤에 되살린다."""
    ctx = _context(browser)
    page = ctx.new_page()
    _open(page)
    page.wait_for_selector(".church-list")
    page.evaluate("window.scrollTo({ top: 400, behavior: 'instant' })")
    before = page.evaluate("window.scrollY")
    assert before > 0
    assert page.evaluate("window.tabHistory.saveForUpdate()")
    page.reload()
    wait_app_ready(page)
    page.wait_for_selector(".church-list")
    _wait_until(page, f"Math.abs(window.scrollY - {before}) < 2")
    ctx.close()


def test_picking_on_the_map_keeps_the_place_in_the_list(browser):
    """큰 화면에서 지도의 점을 눌러 보던 자리보다 위의 묶음이 펼쳐져도 목록이 밀리지 않는다. 스크롤 고정이 없는 브라우저(27 미만의 Safari)에서도 같다."""
    no_anchoring = """
const supports = CSS.supports.bind(CSS);
CSS.supports = (...args) => args[0] === 'overflow-anchor' ? false : supports(...args);
document.addEventListener('DOMContentLoaded', () => { document.documentElement.style.overflowAnchor = 'none'; });
"""
    for script in ("", no_anchoring):
        ctx = _context(browser, size={"width": 1280, "height": 620}, script=script)
        page = ctx.new_page()
        _open(page)
        page.evaluate("""() => import('/js/app/churches.js').then((m) => m.setChurchMap((slot, options) => {
          window.__pick = options.onPick; return { select: () => {}, showNearby: () => {}, destroy: () => {} }; }))""")
        page.evaluate("window.route({ redraw: true })")
        _wait_until(page, "!!window.__pick")
        busan = page.get_by_role("button", name="부산교구 3곳")
        page.evaluate("window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' })")
        page.wait_for_timeout(200)
        before, height = busan.bounding_box()["y"], page.evaluate("document.documentElement.scrollHeight")
        page.evaluate("window.__pick('tstaaa')")
        page.wait_for_timeout(200)
        assert page.evaluate("document.documentElement.scrollHeight") > height
        assert abs(busan.bounding_box()["y"] - before) < 2, script
        ctx.close()


def test_church_picked_on_the_phone_opens_its_group_when_the_window_grows(browser):
    """휴대폰에서 접어 둔 교무구의 교회를 지도에서 고른 뒤 화면이 넓어지면(태블릿을 돌림) 그 교회의 묶음이 펼쳐져 강조된 줄이 보인다."""
    ctx = _context(browser)
    page = ctx.new_page()
    _open(page)
    page.evaluate("""() => import('/js/app/churches.js').then((m) => m.setChurchMap((slot, options) => {
      window.__pick = options.onPick; return { select: () => {}, showNearby: () => {}, destroy: () => {} }; }))""")
    page.evaluate("window.route({ redraw: true })")
    _wait_until(page, "!!window.__pick")
    fold = page.get_by_role("button", name="부산교무구 2곳")
    fold.click()
    fold.click()
    assert ("부산교무구 2곳", False) in _folds(page)
    page.evaluate("window.__pick('tsthhh')")
    page.wait_for_selector(".church-card--screen")
    page.set_viewport_size({"width": 1280, "height": 800})
    page.wait_for_selector(".church-view--split .church-detail-col .church-card")
    assert page.locator(".church-row.is-current").is_visible()
    ctx.close()


def test_position_arriving_on_the_church_screen_folds_the_list_again(browser):
    """휴대폰에서 위치를 다시 기다리는 동안 교회를 보고 있어도, 위치가 오면 목록의 차례가 바뀐 것이라 돌아온 목록의 묶음은 처음 모습이다(ADR-111 §8)."""
    ctx = _context(browser, script="""
    (() => { const geo = navigator.geolocation; const orig = geo.getCurrentPosition.bind(geo);
      geo.getCurrentPosition = (ok, fail, opts) => { window.__sendPosition = () => orig(ok, fail, opts); }; })();
    """)
    page = ctx.new_page()
    _open(page)
    page.click(".church-locate-btn")
    page.click(f"{CONSENT} .confirm-btn--fill")
    _wait_until(page, "!!window.__sendPosition")
    page.evaluate("window.__sendPosition()")
    page.wait_for_selector(".church-near")
    page.get_by_role("button", name="거리를 알 수 없는 교회 1곳").click()
    page.evaluate("window.__sendPosition = null")
    page.click(".church-relocate")
    _wait_until(page, "!!window.__sendPosition")
    page.locator(".church-list > .church-rows .church-row").first.click()
    page.wait_for_selector(".church-card")
    assert page.evaluate("history.state.churchFolds.length") == 1
    page.evaluate("window.__sendPosition()")
    _wait_until(page, "!history.state.churchFolds")
    page.click("#page-title .title-back-btn")
    page.wait_for_selector(".church-near")
    assert _folds(page) == [("거리를 알 수 없는 교회 1곳", False), ("주소가 없는 교회 1곳", False)]
    ctx.close()


def test_a_group_pressed_while_leaving_does_not_stay_for_the_next_visit(browser):
    """다른 화면을 받는 동안 아직 보이는 목록에서 묶음을 눌러도, 찾기를 새로 열면 처음 모습이다."""
    ctx = _context(browser)
    page = ctx.new_page()
    _open(page)
    page.wait_for_selector(".church-group--h3")
    at_first = _folds(page)
    page.evaluate("""() => { const fold = document.querySelector('.church-fold'); window.navigate('/bible');
      if (!fold.isConnected) throw new Error('the finder is gone already'); fold.click(); }""")
    page.wait_for_selector(".church-list", state="detached")
    page.evaluate("window.navigate('/churches')")
    page.wait_for_selector(".church-group--h3", state="attached")
    assert _folds(page) == at_first
    ctx.close()


def test_a_church_pressed_while_leaving_opens(browser):
    """큰 화면에서 다른 화면을 받는 동안 아직 보이는 목록의 교회를 누르면 그 교회가 열린다. 주소만 바뀌고 다른 화면이 그려지지 않는다."""
    ctx = _context(browser, size={"width": 1280, "height": 800})
    page = ctx.new_page()
    _open(page)
    page.wait_for_selector(".church-group--h3")
    page.evaluate("""() => { const row = document.querySelector(".church-row[data-church='tsthhh']"); window.navigate('/bible');
      if (!row.isConnected) throw new Error('the finder is gone already'); row.click(); }""")
    page.wait_for_selector(".church-detail-col .church-card")
    page.wait_for_timeout(500)
    assert page.url == f"{BASE_URL}/churches/tsthhh"
    assert page.locator(".church-row.is-current").is_visible()
    ctx.close()


@pytest.mark.parametrize("way", ["back", "update"])
def test_the_groups_come_back_with_the_place_in_the_list(browser, way):
    """다른 화면에 갔다가 뒤로 가기로 돌아와도, 앱이 업데이트되어 화면을 다시 불러와도 펼치고 접은 묶음이 그대로라 보던 자리도 같다."""
    ctx = _context(browser, size={"width": 320, "height": 568})
    page = ctx.new_page()
    _open(page)
    page.get_by_role("button", name="대전교구 2곳").click()
    page.get_by_role("button", name="강북교무구 2곳").click()
    page.get_by_role("button", name="부산교무구 2곳").click()
    page.locator(".church-row[data-church='tsthhh']").scroll_into_view_if_needed()
    folds, before = _folds(page), page.evaluate("window.scrollY")
    assert before > 0
    if way == "back":
        page.evaluate("window.navigate('/bible')")
        page.wait_for_selector(".church-list", state="detached")
        page.go_back()
    else:
        page.evaluate("window.tabHistory.saveForUpdate()")
        page.reload()
        wait_app_ready(page)
    page.wait_for_selector(".church-list")
    assert _folds(page) == folds
    _wait_until(page, f"Math.abs(window.scrollY - {before}) < 2")
    # 다른 버전이 적은 알 수 없는 값은 버린다
    page.evaluate("history.replaceState({ churchFolds: [null, 'x', ['부산교구', 'no'], ['대전교구', false]] }, '')")
    page.reload()
    wait_app_ready(page)
    page.wait_for_selector(".church-group--h3")
    assert [on for name, on in _folds(page) if "교구 " in name] == [True, False, True]
    ctx.close()


def test_going_back_while_the_data_loads_keeps_the_place_on_the_home(browser):
    """교회의 자료를 받는 동안 ‹ 단추로 돌아가도 홈의 보던 자리가 그대로다."""
    ctx = _context(browser, size={"width": 320, "height": 568})
    held = []
    ctx.route("**/data/lectionary/churches.json", lambda route: held.append(route))
    page = ctx.new_page()
    _open(page, "/")
    page.locator(".home-church-btn").wait_for()
    page.evaluate("window.scrollTo({ top: 40, behavior: 'instant' })")
    before = page.evaluate("window.scrollY")
    assert before > 0
    page.evaluate("document.querySelector('.home-church-btn').click()")
    page.wait_for_selector(".church-status")
    page.click("#page-title .title-back-btn")
    page.wait_for_selector("#app > .home")
    _wait_until(page, f"Math.abs(window.scrollY - {before}) < 2")
    assert len(held) == 1
    held[0].abort()
    ctx.close()


def _near_names(page):
    return page.locator(".church-list > .church-rows .church-row-name").all_inner_texts()


def _locate(page):
    page.click(".church-locate-btn")
    page.click(f"{CONSENT} .confirm-btn--fill")
    page.wait_for_selector(".church-relocate")


def test_phone_shows_five_nearest_and_five_more_at_a_time(browser):
    """휴대폰은 가까운 교회를 5곳만 보이고 「더보기」를 누를 때마다 5곳씩 더 보인다(사용자 결정 2026-12-27). 교회를 보고 돌아오면 펼친 만큼
    그대로이고, 위치를 다시 찾으면 처음의 5곳이다. 위치를 찾기 전의 교구별 목록에는 모든 교회가 있다."""
    ctx = _context(browser)
    page = ctx.new_page()
    _open(page)
    page.wait_for_selector(".church-list")
    assert page.locator(".church-row").count() == 13
    assert page.locator(".church-more").count() == 0
    _locate(page)
    more = page.locator(".church-more")
    assert len(_near_names(page)) == 5
    assert more.inner_text() == "더보기" and more.get_attribute("aria-label") == "교회 5곳 더보기"
    assert more.bounding_box()["height"] >= 44
    first = _near_names(page)
    more.click()
    assert len(_near_names(page)) == 10 and _near_names(page)[:5] == first
    # 남은 것이 5곳보다 적으면 그 수를 말한다
    assert more.get_attribute("aria-label") == "교회 1곳 더보기"
    # 교회를 보고 돌아와도 펼친 만큼이고, 펼친 묶음도 그대로다
    page.locator(".church-fold").first.click()
    page.locator(".church-list > .church-rows .church-row").nth(7).click()
    page.wait_for_selector(".church-card")
    page.click("#page-title .title-back-btn")
    page.wait_for_selector(".church-list")
    assert len(_near_names(page)) == 10
    assert page.locator(".church-fold").first.get_attribute("aria-expanded") == "true"
    # 다 보이면 단추가 없다
    more.click()
    assert len(_near_names(page)) == 11 and more.count() == 0
    page.click(".church-relocate")
    _wait_until(page, "document.querySelectorAll('.church-list > .church-rows .church-row').length === 5")
    assert page.locator(".church-fold").first.get_attribute("aria-expanded") == "false"
    ctx.close()


def test_more_from_the_keyboard_goes_on_from_the_first_new_row(browser):
    """「더보기」를 키보드로 누르면 포커스가 새로 나온 첫 교회로 간다. 새 줄은 단추의 앞에 생기므로 그대로 두면 되돌아가야 한다."""
    ctx = _context(browser, size={"width": 600, "height": 800})
    page = ctx.new_page()
    _open(page)
    _locate(page)
    page.focus(".church-more")
    page.keyboard.press("Enter")
    assert page.evaluate("""[...document.querySelectorAll('.church-list > .church-rows .church-row')].indexOf(document.activeElement)""") == 5
    ctx.close()


def test_large_layout_shows_ten_at_a_time(browser):
    """태블릿과 PC는 10곳씩 보인다(사용자 결정 2026-12-27)."""
    ctx = _context(browser, size={"width": 1280, "height": 800})
    page = ctx.new_page()
    _open(page)
    _locate(page)
    assert len(_near_names(page)) == 10
    page.click(".church-more")
    assert len(_near_names(page)) == 11
    assert page.locator(".church-more").count() == 0
    ctx.close()
