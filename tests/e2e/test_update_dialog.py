"""E2E: 업데이트 모달(ADR-075). 전에는 화면 아래의 토스트였다(v1.3.0부터 2.3.18까지).

navigator.serviceWorker.register를 가짜로 바꿔 기다리는 서비스 워커가 있는 등록을 돌려준다. 앱이 reg.waiting을 보면
showUpdateDialog()가 #update-modal을 연다. 모달은 GitHub API에서 그 버전의 릴리스 노트를 받는데, 이 시험은 그 요청을
가로채 정한 답을 준다(_route_notes). 실제 GitHub에는 묻지 않는다.

모달은 설정 「자동 업데이트」를 끈 기기에만 저절로 뜬다(ADR-067 §3, ADR-075 §2). 그래서 컨텍스트마다 끈 값을 먼저 넣는다(AUTO_OFF).
켠 기기와 「지금 확인」의 동작은 test_auto_update.py가 본다.
"""

import json

import pytest

from .conftest import open_settings

BASE = "http://localhost:8080"
DIALOG = "#update-modal:not([hidden])"
NOTES = "#update-modal-notes"
RELEASES_API = "https://api.github.com/repos/anglican-kr/common-bible/releases/tags/"

# 설정 「자동 업데이트」 끔(ADR-067 §3). 각 컨텍스트의 첫 초기화 스크립트로 넣는다.
AUTO_OFF = "localStorage.setItem('bible-auto-update', '0');"

# navigator.serviceWorker.register를 완전히 바꾼다: 기다리는 워커가 있는 등록을 바로 돌려준다. 워커는 GET_VERSION에 답하지 않는다.
_SW_WAITING_STUB = """
navigator.serviceWorker.register = async function() {
    const fakeSW = {
        postMessage: function(msg) { window.__swSkipMsg = msg; }
    };
    return {
        waiting: fakeSW,
        installing: null,
        active: {},
        addEventListener: function() {},
    };
};
"""

# GET_VERSION에 window.__stubVersion, __stubApp, __stubBuild로 답하는 워커. 보낸 메시지를 window.__swMessages에 모은다.
_SW_WAITING_STUB_RESPONDING = """
window.__swMessages = [];
navigator.serviceWorker.register = async function() {
    if (window.__registerGate) await window.__registerGate;
    const fakeSW = {
        postMessage: function(msg, transfer) {
            window.__swMessages.push({ type: msg && msg.type });
            if (msg && msg.type === 'GET_VERSION' && transfer && transfer[0]) {
                transfer[0].postMessage({ version: window.__stubVersion, app: window.__stubApp, build: window.__stubBuild });
                return;
            }
            if (msg && msg.type === 'SKIP_WAITING') {
                window.__swSkipMsg = msg;
            }
        }
    };
    return {
        waiting: fakeSW,
        installing: null,
        active: {},
        addEventListener: function() {},
    };
};
"""

NOTES_2_3_13 = "\n".join([
    "본문의 오자를 바로잡았습니다.",
    "",
    "### 버그 수정",
    "",
    "- 탭 바가 화면 아래로 밀리던 문제를 고쳤습니다.",
    "  - 아이폰의 홈 화면 앱에서 생기던 일입니다.",
    "",
    "**전체 변경 내역**: https://github.com/anglican-kr/common-bible/compare/2.3.12...2.3.13",
])


def _route_notes(ctx, answers, calls=None):
    """GitHub API의 Release 요청에 답한다. `answers`는 태그 → 본문(문자열) 또는 None(404). 요청한 태그를 `calls`에 모은다."""
    def handle(route):
        tag = route.request.url[len(RELEASES_API):]
        if calls is not None:
            calls.append(tag)
        body = answers.get(tag)
        if body is None:
            route.fulfill(status=404, content_type="application/json", body='{"message": "Not Found"}')
        else:
            route.fulfill(status=200, content_type="application/json",
                          headers={"Access-Control-Allow-Origin": "*"}, body=json.dumps({"tag_name": tag, "body": body}))
    ctx.route(f"{RELEASES_API}**", handle)


def _page(browser, *scripts, answers=None, calls=None, viewport=None):
    ctx = browser.new_context(service_workers="block", **({"viewport": viewport} if viewport else {}))
    _route_notes(ctx, answers or {}, calls)
    ctx.add_init_script(AUTO_OFF + "\n".join(scripts))
    page = ctx.new_page()
    page.goto(BASE)
    return ctx, page


def _open_profile_editor(page):
    """프로필 메뉴의 「프로필 편집」으로 프로필 편집 팝오버를 연다(ADR-105 §5, #1147)."""
    page.click("#settings-anchor .profile-btn")
    page.click("#profile-menu .profile-menu-item[href='/profile']")
    page.wait_for_selector(".profile-edit-popover:not([hidden])")


def _responding(version, build=None, app="9874180"):
    stub = f"window.__stubVersion = {json.dumps(version)}; window.__stubApp = {json.dumps(app)};"
    if build is not None:
        stub += f" window.__stubBuild = {build};"
    return stub + _SW_WAITING_STUB_RESPONDING


# ── 뜨는 때 ──────────────────────────────────────────────────────────────────

def test_update_dialog_appears_when_waiting_sw(browser):
    """기다리는 워커가 있으면 업데이트 모달이 뜬다. 버전을 모르면(워커가 답하지 않음) 제목은 「새 버전」이고 링크는 릴리스 목록이다."""
    ctx, page = _page(browser, _SW_WAITING_STUB)
    try:
        page.wait_for_selector(DIALOG, timeout=5_000)
        assert page.text_content("#update-modal-title") == "새 버전"
        assert page.get_attribute("#update-modal-link", "href") == "https://github.com/anglican-kr/common-bible/releases"
        assert page.locator("#update-modal").get_attribute("role") == "dialog"
    finally:
        ctx.close()


def test_update_dialog_single_when_checked_while_version_pending(browser):
    """버전을 묻는 동안(가짜 워커는 답하지 않아 1.5초 시한까지) 「업데이트 지금 확인」이 또 불러도 모달은 하나다(PR #353 리뷰, 2026-10-17)."""
    ctx, page = _page(browser, _SW_WAITING_STUB)
    try:
        page.wait_for_function("() => typeof window.checkForUpdates === 'function'", timeout=5_000)
        page.evaluate("() => window.checkForUpdates()")
        page.wait_for_selector(DIALOG, timeout=5_000)
        page.wait_for_timeout(2_000)
        assert page.locator(DIALOG).count() == 1
        assert page.locator("#update-scrim:not([hidden])").count() == 1
    finally:
        ctx.close()


def test_update_dialog_waits_until_other_windows_close(browser):
    """저절로 뜰 때 뒤를 막는 창(여기서는 큰 화면의 프로필 편집 팝오버. 대화 상자다, ADR-105 §5)이 열려 있으면 그 창이 닫힌 뒤에 뜬다(ADR-075 §2)."""
    ctx, page = _page(browser, "window.__registerGate = new Promise((r) => { window.__openGate = r; });",
                      _responding("2.3.13", 2), answers={"2.3.13.2": NOTES_2_3_13},
                      viewport={"width": 1000, "height": 800})
    try:
        page.wait_for_function("() => typeof window.__openGate === 'function'")
        _open_profile_editor(page)
        page.evaluate("() => window.__openGate()")
        page.wait_for_function("() => (window.__swMessages || []).some(m => m.type === 'GET_VERSION')", timeout=5_000)
        page.wait_for_timeout(1_000)
        assert page.locator(DIALOG).count() == 0
        page.keyboard.press("Escape")
        page.wait_for_selector(".profile-edit-popover", state="hidden")
        page.wait_for_selector(DIALOG, timeout=5_000)
    finally:
        ctx.close()


@pytest.mark.parametrize("panel", ["bookmark"])
def test_update_dialog_does_not_wait_for_a_panel_that_does_not_cover(browser, panel):
    """뒤를 막지 않는 오른쪽 패널(북마크, ADR-097 §5)은 기다리지 않는다. 큰 화면의 설정은 2026-12-24부터 프로필 메뉴와 같은 대화 상자라
    (ADR-092 §3, #1131) 다른 대화 상자처럼 닫힐 때까지 기다린다. PC의 북마크 패널은 읽는 동안 열려 있어 기다리면 업데이트가
    끝없이 밀린다(ADR-075 §2). 창은 바로 뜨고 패널은 열린 채다."""
    ctx, page = _page(browser, "window.__registerGate = new Promise((r) => { window.__openGate = r; });",
                      _responding("2.3.13", 2), answers={"2.3.13.2": NOTES_2_3_13},
                      viewport={"width": 1280, "height": 800})
    try:
        page.wait_for_function("() => typeof window.__openGate === 'function'")
        if panel == "bookmark":
            page.evaluate("() => window.openBookmarkDrawer(null, null)")
            selector = "#bookmark-drawer"
        else:
            open_settings(page)
            selector = ".settings-popover"
        page.wait_for_selector(f"{selector}:not([hidden])")
        page.evaluate("() => window.__openGate()")
        page.wait_for_selector(DIALOG, timeout=5_000)
        assert page.locator(selector).is_visible()
    finally:
        ctx.close()


# ── 제목과 링크 ──────────────────────────────────────────────────────────────

def test_update_dialog_shows_the_dev_build_and_its_prerelease(browser):
    """워커가 빌드 번호도 알려 주면 제목은 네 자리 버전이고, dev 호스트(이 시험의 localhost)에서 링크와 노트는 그 빌드의
    pre-release다(ADR-063 §1, ADR-070 §4, ADR-075 §3). 없으면 그 버전의 Release를 읽는다."""
    calls = []
    ctx, page = _page(browser, _responding("2.3.13", 2), answers={"2.3.13": NOTES_2_3_13}, calls=calls)
    try:
        page.wait_for_selector(DIALOG, timeout=5_000)
        assert page.text_content("#update-modal-title") == "새 버전 2.3.13.2"
        assert page.get_attribute("#update-modal-link", "href") == \
            "https://github.com/anglican-kr/common-bible/releases/tag/2.3.13.2"
        page.wait_for_selector(f"{NOTES} h3", timeout=5_000)
        assert calls == ["2.3.13.2", "2.3.13"]
        page.wait_for_function("() => (window.__swMessages || []).some(m => m.type === 'GET_VERSION')", timeout=2_000)
    finally:
        ctx.close()


def test_update_dialog_without_a_build_number_shows_the_version_and_its_release(browser):
    """빌드 번호를 모르는 새 판(ADR-070 전에 만든 빌드)은 세 자리 버전을 보이고 그 버전의 Release로 링크한다(ADR-070 §4)."""
    calls = []
    ctx, page = _page(browser, _responding("2.3.13"), answers={"2.3.13": NOTES_2_3_13}, calls=calls)
    try:
        page.wait_for_selector(DIALOG, timeout=5_000)
        assert page.text_content("#update-modal-title") == "새 버전 2.3.13"
        assert page.get_attribute("#update-modal-link", "href") == \
            "https://github.com/anglican-kr/common-bible/releases/tag/2.3.13"
        page.wait_for_selector(f"{NOTES} h3", timeout=5_000)
        assert calls == ["2.3.13"]
    finally:
        ctx.close()


# ── 노트 ─────────────────────────────────────────────────────────────────────

def test_update_dialog_renders_the_release_notes(browser):
    """노트의 요약, 제목, 하위 목록을 그리고 「전체 변경 내역」 줄은 보이지 않는다(ADR-075 §1, §4)."""
    ctx, page = _page(browser, _responding("2.3.13", 2), answers={"2.3.13.2": NOTES_2_3_13})
    try:
        page.wait_for_selector(f"{NOTES} h3", timeout=5_000)
        assert page.text_content(f"{NOTES} h3") == "버그 수정"
        assert page.text_content(f"{NOTES} > p") == "본문의 오자를 바로잡았습니다."
        assert page.locator(f"{NOTES} li li").inner_text() == "아이폰의 홈 화면 앱에서 생기던 일입니다."
        assert "전체 변경 내역" not in page.inner_text(NOTES)
        assert page.get_attribute(NOTES, "aria-busy") is None
    finally:
        ctx.close()


def test_update_dialog_shows_html_in_the_notes_as_text(browser):
    """노트에 HTML이 있어도 요소가 되지 않고 글자로 보인다. https가 아닌 링크는 링크가 되지 않는다(ADR-075 §4)."""
    body = "<img src=x onerror=\"window.__pwned = 1\"> [누르기](javascript:window.__pwned=2)"
    ctx, page = _page(browser, _responding("2.3.13", 2), answers={"2.3.13.2": body})
    try:
        page.wait_for_selector(f"{NOTES} p", timeout=5_000)
        assert page.locator(f"{NOTES} img").count() == 0
        assert page.locator(f"{NOTES} a").count() == 0
        assert "<img src=x" in page.inner_text(NOTES)
        assert page.evaluate("() => window.__pwned") is None
    finally:
        ctx.close()


def test_update_dialog_says_so_when_the_notes_cannot_be_read(browser):
    """노트를 받지 못하면(두 태그 모두 404) 그렇다고 알리고, 링크와 단추는 그대로다(ADR-075 §3)."""
    ctx, page = _page(browser, _responding("2.3.13", 2), answers={})
    try:
        page.wait_for_selector(DIALOG, timeout=5_000)
        page.wait_for_function(
            "() => document.querySelector('#update-modal-notes').textContent === '릴리스 노트를 불러오지 못했습니다.'",
            timeout=10_000)
        assert page.get_attribute(NOTES, "aria-busy") is None
        assert page.locator("#update-modal-link").is_visible()
        assert page.locator("#update-modal-update").is_enabled()
    finally:
        ctx.close()


def test_update_dialog_drops_notes_that_arrive_after_it_closed(browser):
    """노트를 기다리는 동안 닫고 다시 열면, 앞의 모달이 기다리던 노트가 늦게 와도 새 모달에 그리지 않는다."""
    pending = []
    ctx = browser.new_context(service_workers="block")
    ctx.route(f"{RELEASES_API}**", lambda route: pending.append(route))
    ctx.add_init_script(AUTO_OFF + _responding("2.3.13", 2))
    page = ctx.new_page()
    page.goto(BASE)
    try:
        page.wait_for_selector(DIALOG, timeout=5_000)
        page.wait_for_timeout(300)  # the route handler records the request
        assert len(pending) == 1
        page.click("#update-modal-later")
        page.wait_for_selector(DIALOG, state="detached")
        page.evaluate("() => window.checkForUpdates()")
        page.wait_for_selector(DIALOG, timeout=5_000)
        page.wait_for_timeout(300)
        assert len(pending) == 2
        ok = lambda text: dict(status=200, content_type="application/json",
                               headers={"Access-Control-Allow-Origin": "*"}, body=json.dumps({"body": text}))
        pending[0].fulfill(**ok("옛 노트"))
        page.wait_for_timeout(500)
        assert page.text_content(NOTES) == "릴리스 노트를 불러오는 중입니다."
        pending[1].fulfill(**ok("새 노트"))
        page.wait_for_function("() => document.querySelector('#update-modal-notes').textContent === '새 노트'", timeout=5_000)
    finally:
        ctx.close()


def test_update_dialog_focuses_the_title_without_a_ring_around_the_notes(browser):
    """열면 제목에 포커스를 두어 노트 칸에 포커스 테두리가 생기지 않는다(사용자 교정 2026-12-11). 키보드로는 Tab 한 번에 노트 칸으로
    가서 화살표 키로 스크롤한다."""
    ctx, page = _page(browser, _responding("2.3.13", 2), answers={"2.3.13.2": NOTES_2_3_13})
    try:
        page.wait_for_selector(f"{NOTES} h3", timeout=5_000)
        page.wait_for_function("() => document.activeElement && document.activeElement.id === 'update-modal-title'", timeout=2_000)
        styles = page.evaluate("""() => ['update-modal-title', 'update-modal-notes'].map((id) => getComputedStyle(document.getElementById(id)).outlineStyle)""")
        assert styles == ["none", "none"], styles
        # 노트 칸은 엷고 가는 회색 테두리의 둥근 상자다(사용자 요청 2026-12-11)
        box = page.evaluate("""() => { const c = getComputedStyle(document.getElementById('update-modal-notes'));
            return { width: c.borderTopWidth, style: c.borderTopStyle, radius: c.borderTopLeftRadius, shadow: c.boxShadow }; }""")
        assert box == {"width": "1px", "style": "solid", "radius": "8px", "shadow": "none"}, box
        page.keyboard.press("Tab")
        assert page.evaluate("() => document.activeElement.id") == "update-modal-notes"
        # 키보드로 오면 바깥선 대신 상자의 선이 진해진다
        focused = page.evaluate("""() => { const c = getComputedStyle(document.getElementById('update-modal-notes'));
            return { outline: c.outlineStyle, shadow: c.boxShadow }; }""")
        assert focused["outline"] == "none" and focused["shadow"] != "none", focused
    finally:
        ctx.close()


LONG_NOTES = "\n".join(["### 새 기능", ""] + [f"- 긴 노트의 {n}번째 줄입니다. 화면보다 길어 노트 칸 안에서 스크롤합니다." for n in range(1, 41)])


def _dialog_height(browser, viewport):
    ctx, page = _page(browser, _responding("2.3.13", 2), answers={"2.3.13.2": LONG_NOTES}, viewport=viewport)
    try:
        page.wait_for_selector(f"{NOTES} li", timeout=5_000)
        return page.evaluate("""() => { const m = document.getElementById('update-modal').getBoundingClientRect();
            const n = document.getElementById('update-modal-notes');
            return { height: m.height, top: m.top, bottom: m.bottom, scrolls: n.scrollHeight > n.clientHeight }; }""")
    finally:
        ctx.close()


def test_update_dialog_leaves_the_screen_behind_it_visible_on_a_phone(browser):
    """세로로 든 휴대폰에서 노트가 길어도 모달은 화면 높이의 70%까지만 쓴다(사용자 요청 2026-12-11). 노트는 칸 안에서 스크롤한다."""
    box = _dialog_height(browser, {"width": 390, "height": 844})
    assert box["scrolls"], box
    assert box["height"] <= 0.7 * 844 + 1, box
    assert box["height"] >= 0.6 * 844, box


def test_update_dialog_keeps_room_for_the_notes_on_a_low_screen(browser):
    """가로로 든 휴대폰(높이 390px)에서는 화면 안까지 써서 노트를 읽을 자리를 남긴다(known-issues §94의 상한)."""
    box = _dialog_height(browser, {"width": 844, "height": 390})
    assert box["top"] >= 16 - 1 and box["bottom"] <= 390 - 16 + 1, box
    assert box["height"] >= 340, box


# 설치를 시험이 정하는 등록. window.__install(version, build)이 새 워커를 설치해 기다리게 하고(updatefound, statechange),
# window.__startInstall(version, build)과 window.__finishInstall()은 그 둘을 나눈다. 워커가 받은 메시지는 window.__sw에
# { to: version, type }로 모은다. 처음에는 기다리는 워커가 없다.
_SW_INSTALL_STUB = """
window.__sw = [];
navigator.serviceWorker.register = async function() {
    const listeners = {};
    const reg = { waiting: null, installing: null, active: {},
        addEventListener: function(t, f) { (listeners[t] = listeners[t] || []).push(f); }, update: async function() {} };
    let pending = null;
    window.__startInstall = function(version, build) {
        const sl = [];
        const w = { state: 'installing',
            addEventListener: function(t, f) { if (t === 'statechange') sl.push(f); },
            postMessage: function(msg, transfer) {
                window.__sw.push({ to: version, type: msg && msg.type });
                if (msg && msg.type === 'GET_VERSION' && transfer && transfer[0]) transfer[0].postMessage({ version: version, build: build });
            } };
        reg.installing = w;
        (listeners.updatefound || []).forEach(function(f) { f(); });
        pending = { w: w, sl: sl };
    };
    window.__finishInstall = function() {
        const p = pending;
        reg.installing = null;
        reg.waiting = p.w;
        p.w.state = 'installed';
        p.sl.forEach(function(f) { f(new Event('statechange')); });
    };
    window.__install = function(version, build) { window.__startInstall(version, build); window.__finishInstall(); };
    return reg;
};
"""


def test_update_dialog_follows_a_newer_version_that_comes_while_it_is_open(browser):
    """모달이 열린 동안 더 새 버전의 설치가 끝나면 모달이 그 버전으로 바뀌고, 「업데이트」는 그 워커에 보낸다. 앞의 워커는 새 워커가
    대신해 바뀌지 않는다(코드 리뷰 2026-12-11)."""
    ctx, page = _page(browser, _SW_INSTALL_STUB, answers={"2.3.19.1": NOTES_2_3_13, "2.3.20.1": "### 새 판"})
    try:
        page.wait_for_function("() => typeof window.__install === 'function' && typeof window.checkForUpdates === 'function'")
        page.evaluate("() => window.__install('2.3.19', 1)")
        page.wait_for_selector(DIALOG, timeout=5_000)
        page.wait_for_function("() => document.getElementById('update-modal-title').textContent === '새 버전 2.3.19.1'")
        page.evaluate("() => window.__install('2.3.20', 1)")
        page.wait_for_function("() => document.getElementById('update-modal-title').textContent === '새 버전 2.3.20.1'", timeout=5_000)
        page.wait_for_function("() => document.querySelector('#update-modal-notes h3')?.textContent === '새 판'", timeout=5_000)
        assert page.locator(DIALOG).count() == 1
        page.click("#update-modal-update")
        skips = page.evaluate("() => window.__sw.filter((m) => m.type === 'SKIP_WAITING')")
        assert skips == [{"to": "2.3.20", "type": "SKIP_WAITING"}], skips
    finally:
        ctx.close()


def test_manual_check_dialog_waits_for_a_window_opened_while_installing(browser):
    """「지금 확인」을 눌렀을 때 새 버전이 아직 설치 중이면, 설치가 끝나기 전에 연, 뒤를 막는 창(두 열이 아닌 큰 화면의 프로필 편집,
    ADR-097 §5) 밑에 모달을 열지 않는다. 그 창이 닫힌 뒤에 연다(코드 리뷰 2026-12-11)."""
    ctx, page = _page(browser, _SW_INSTALL_STUB, viewport={"width": 1000, "height": 800})
    try:
        page.wait_for_function("() => typeof window.__startInstall === 'function' && typeof window.checkForUpdates === 'function'")
        page.evaluate("() => window.__startInstall('2.3.19', 1)")
        assert page.evaluate("() => window.checkForUpdates()") == {"ok": True, "status": "installing"}
        _open_profile_editor(page)
        page.evaluate("() => window.__finishInstall()")
        page.wait_for_function("() => window.__sw.some((m) => m.type === 'GET_VERSION')", timeout=5_000)
        page.wait_for_timeout(500)
        assert page.locator(DIALOG).count() == 0
        page.keyboard.press("Escape")
        page.wait_for_selector(DIALOG, timeout=5_000)
    finally:
        ctx.close()


# ── 단추 ─────────────────────────────────────────────────────────────────────

def test_update_button_sends_skip_waiting(browser):
    """「업데이트」를 누르면 기다리는 워커에 SKIP_WAITING을 보내고 모달을 닫는다."""
    ctx, page = _page(browser, _SW_WAITING_STUB)
    try:
        page.wait_for_selector(DIALOG, timeout=5_000)
        page.click("#update-modal-update")
        page.wait_for_selector(DIALOG, state="detached")
        msg = page.evaluate("() => window.__swSkipMsg")
        assert msg is not None and msg.get("type") == "SKIP_WAITING", msg
    finally:
        ctx.close()


def test_later_and_escape_close_without_switching(browser):
    """「나중에」와 Esc 키는 모달만 닫고 새 버전으로 바꾸지 않는다. 「지금 확인」으로 다시 볼 수 있다."""
    ctx, page = _page(browser, _SW_WAITING_STUB)
    try:
        page.wait_for_selector(DIALOG, timeout=5_000)
        page.click("#update-modal-later")
        page.wait_for_selector(DIALOG, state="detached")
        page.evaluate("() => window.checkForUpdates()")
        page.wait_for_selector(DIALOG, timeout=5_000)
        page.keyboard.press("Escape")
        page.wait_for_selector(DIALOG, state="detached")
        # The plain stub records every message here; GET_VERSION is the dialog asking for the version.
        assert (page.evaluate("() => window.__swSkipMsg") or {}).get("type") != "SKIP_WAITING"
    finally:
        ctx.close()


# ── 스낵바 ───────────────────────────────────────────────────────────────────

def test_same_snackbar_twice_shows_once(browser):
    """같은 글의 스낵바를 또 띄우면 하나만 남는다(이전 것을 지우고 3.5초를 다시 센다)."""
    ctx = browser.new_context(service_workers="block")
    page = ctx.new_page()
    page.goto(BASE)
    try:
        page.wait_for_function("() => typeof window._showSyncSnackbar === 'function'")
        page.evaluate("() => { window._showSyncSnackbar('같은 알림'); window._showSyncSnackbar('같은 알림'); }")
        assert page.locator("#notice-stack > .snackbar").count() == 1
    finally:
        ctx.close()
