"""E2E: SW 업데이트 토스트 — v1.3.0 신규 기능.

navigator.serviceWorker.register를 mock으로 교체해 waiting SW가 있는
registration을 즉시 반환한다. 앱이 reg.waiting을 감지하면 showUpdateToast()를
호출해 #sw-update-toast가 삽입된다.

토스트는 설정 「자동 업데이트」를 끈 기기에만 뜬다(ADR-067 §3). 그래서 컨텍스트마다 끈 값을 먼저 넣는다(AUTO_OFF).
켠 기기의 동작은 test_auto_update.py가 본다.
"""

import json

BASE = "http://localhost:8080"

# 설정 「자동 업데이트」 끔(ADR-067 §3). 각 컨텍스트의 첫 초기화 스크립트로 넣는다.
AUTO_OFF = "localStorage.setItem('bible-auto-update', '0');"

# navigator.serviceWorker.register를 완전히 교체: waiting SW가 있는 reg를 즉시 반환.
# app.js 로드 전에 init_script로 주입되어야 하므로 context.add_init_script에 사용한다.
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


def _make_page_with_waiting_sw(browser):
    """waiting SW stub이 주입된 페이지를 반환한다."""
    ctx = browser.new_context(service_workers="block")
    ctx.add_init_script(AUTO_OFF + _SW_WAITING_STUB)
    page = ctx.new_page()
    page.goto(BASE)
    return ctx, page


# ── Tests ─────────────────────────────────────────────────────────────────────

def test_update_toast_appears_when_waiting_sw(browser):
    """waiting SW가 감지되면 #sw-update-toast가 페이지에 삽입된다."""
    ctx, page = _make_page_with_waiting_sw(browser)
    try:
        page.wait_for_selector("#sw-update-toast", timeout=5_000)
    finally:
        ctx.close()


def test_update_toast_single_when_checked_while_version_pending(browser):
    """버전을 묻는 동안(가짜 SW 는 답하지 않아 1.5초 시한까지) 「업데이트 지금 확인」이 또 호출해도 토스트는 하나.

    그전엔 중복 확인이 기다리기 전에만 있어 두 호출이 다 지나 같은 id 의 토스트가 둘 붙었다
    (PR #353 리뷰, 2026-10-17 — app.js showUpdateToast 가 기다린 뒤 한 번 더 본다)."""
    ctx, page = _make_page_with_waiting_sw(browser)
    try:
        page.wait_for_function("() => typeof window.checkForUpdates === 'function'", timeout=5_000)
        # 첫 호출(register 직후)이 버전을 기다리는 동안 두 번째 호출 — 두 기다림이 모두 끝난 뒤에 센다.
        page.evaluate("() => window.checkForUpdates()")
        page.wait_for_selector("#sw-update-toast", timeout=5_000)
        page.wait_for_timeout(2_000)
        assert page.locator("#sw-update-toast").count() == 1
        assert page.locator("#sw-update-btn").count() == 1
    finally:
        ctx.close()


def test_update_release_link_points_to_github(browser):
    """토스트 안의 릴리스 링크가 GitHub releases 페이지를 가리킨다."""
    ctx, page = _make_page_with_waiting_sw(browser)
    try:
        page.wait_for_selector("#sw-update-release-link", timeout=5_000)
        href = page.get_attribute("#sw-update-release-link", "href")
        assert href and "github.com" in href and "releases" in href, \
            f"Unexpected release link href: {href!r}"
    finally:
        ctx.close()


def test_update_btn_sends_skip_waiting(browser):
    """업데이트 버튼 클릭 시 waiting SW에 SKIP_WAITING 메시지가 전송된다."""
    ctx, page = _make_page_with_waiting_sw(browser)
    try:
        page.wait_for_selector("#sw-update-btn", timeout=5_000)
        page.click("#sw-update-btn")
        page.wait_for_timeout(300)
        msg = page.evaluate("() => window.__swSkipMsg")
        assert msg is not None, "No postMessage sent to waiting SW"
        assert msg.get("type") == "SKIP_WAITING", f"Unexpected message type: {msg}"
    finally:
        ctx.close()


# ── GET_VERSION roundtrip ─────────────────────────────────────────────────────
# waiting SW가 GET_VERSION에 MessageChannel 포트로 응답하면 토스트는 active SW의
# version.json이 아니라 응답된 새 버전을 표시해야 한다.

_SW_WAITING_STUB_RESPONDING = """
window.__swMessages = [];
navigator.serviceWorker.register = async function() {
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


def _make_page_with_responding_sw(browser, version):
    """GET_VERSION에 `version`으로 응답하는 waiting SW stub을 주입한다."""
    ctx = browser.new_context(service_workers="block")
    ctx.add_init_script(AUTO_OFF + f"window.__stubVersion = {json.dumps(version)};")
    ctx.add_init_script(_SW_WAITING_STUB_RESPONDING)
    page = ctx.new_page()
    page.goto(BASE)
    return ctx, page


def test_update_release_link_opens_the_dev_build_prerelease(browser):
    """waiting SW가 빌드 번호도 알려 주면 토스트는 네 자리 버전을 보이고, dev 호스트(이 시험의 localhost)에서 링크는 그 빌드의
    pre-release 노트다(ADR-063 §1, ADR-070 §4)."""
    ctx = browser.new_context(service_workers="block")
    ctx.add_init_script(AUTO_OFF + "window.__stubVersion = '2.3.13'; window.__stubApp = '9874180'; window.__stubBuild = 2;")
    ctx.add_init_script(_SW_WAITING_STUB_RESPONDING)
    page = ctx.new_page()
    page.goto(BASE)
    try:
        page.wait_for_selector("#sw-update-release-link", timeout=5_000)
        assert page.text_content("#sw-update-release-link") == "2.3.13.2"
        assert page.get_attribute("#sw-update-release-link", "href") == \
            "https://github.com/anglican-kr/common-bible/releases/tag/2.3.13.2"
    finally:
        ctx.close()


def test_update_toast_without_a_build_number_shows_the_version_and_its_release(browser):
    """빌드 번호를 모르는 새 판(ADR-070 전에 만든 빌드)은 세 자리 버전을 보이고 그 버전의 Release로 링크한다(ADR-070 §4)."""
    ctx = browser.new_context(service_workers="block")
    ctx.add_init_script(AUTO_OFF + "window.__stubVersion = '2.3.13'; window.__stubApp = '9874180';")
    ctx.add_init_script(_SW_WAITING_STUB_RESPONDING)
    page = ctx.new_page()
    page.goto(BASE)
    try:
        page.wait_for_selector("#sw-update-release-link", timeout=5_000)
        assert page.text_content("#sw-update-release-link") == "2.3.13"
        assert page.get_attribute("#sw-update-release-link", "href") == \
            "https://github.com/anglican-kr/common-bible/releases/tag/2.3.13"
    finally:
        ctx.close()


def test_update_toast_shows_waiting_sw_version(browser):
    """토스트 버전 라벨은 active SW의 version.json이 아니라 waiting SW가 응답한 값이다."""
    ctx, page = _make_page_with_responding_sw(browser, "9.9.9-test")
    try:
        page.wait_for_selector("#sw-update-release-link", timeout=5_000)
        text = page.text_content("#sw-update-release-link")
        assert text == "9.9.9-test", (
            f"Expected toast to display waiting SW version '9.9.9-test', got {text!r}"
        )
    finally:
        ctx.close()


def test_get_version_message_sent_to_waiting_sw(browser):
    """앱은 waiting SW에 GET_VERSION 메시지를 전송해 버전을 조회한다."""
    ctx, page = _make_page_with_responding_sw(browser, "9.9.9-test")
    try:
        page.wait_for_selector("#sw-update-toast", timeout=5_000)
        page.wait_for_function(
            "() => (window.__swMessages || []).some(m => m.type === 'GET_VERSION')",
            timeout=2_000,
        )
    finally:
        ctx.close()


def test_update_toast_falls_back_when_sw_does_not_respond(browser):
    """waiting SW가 GET_VERSION에 응답하지 않으면 1.5s 타임아웃 후 '최신 버전' 폴백."""
    no_reply_stub = """
    navigator.serviceWorker.register = async function() {
        const fakeSW = {
            postMessage: function() { /* no reply */ }
        };
        return {
            waiting: fakeSW,
            installing: null,
            active: {},
            addEventListener: function() {},
        };
    };
    """
    ctx = browser.new_context(service_workers="block")
    ctx.add_init_script(AUTO_OFF + no_reply_stub)
    page = ctx.new_page()
    page.goto(BASE)
    try:
        # fetchWaitingVersion 1.5s 타임아웃 → 토스트 삽입까지 대기
        page.wait_for_selector("#sw-update-release-link", timeout=5_000)
        text = page.text_content("#sw-update-release-link")
        assert text == "최신 버전", (
            f"Expected fallback label '최신 버전' on no-response, got {text!r}"
        )
    finally:
        ctx.close()


# ── 자리: 탭 바 위, 다른 알림과 겹치지 않게 ─────────────────────────────────────
# 토스트가 화면 아래 1rem에 떠 휴대폰의 탭 바를 가렸고, 스낵바가 따로 떠 토스트와 겹쳤다(2026-11-21).
# 두 알림은 #notice-stack 한 열에 쌓이고, 그 열은 화면 아래 막대 가운데 가장 위의 것보다 위에 있다(tabbar.js placeNotices).

def _box(page, selector):
    return page.evaluate(
        "(s) => { const r = document.querySelector(s).getBoundingClientRect(); return { top: r.top, bottom: r.bottom }; }",
        selector,
    )


def test_update_toast_sits_above_tab_bar_and_snackbar_stacks(browser):
    """휴대폰 폭에서 토스트는 탭 독보다 위에 있고, 스낵바가 함께 떠도 서로 겹치지 않는다."""
    ctx = browser.new_context(service_workers="block", viewport={"width": 390, "height": 664}, has_touch=True)
    ctx.add_init_script(AUTO_OFF + _SW_WAITING_STUB)
    page = ctx.new_page()
    page.goto(BASE)
    try:
        page.wait_for_selector("#sw-update-toast", timeout=5_000)
        page.evaluate("() => window._showSyncSnackbar('동기화했습니다.')")
        page.wait_for_selector("#notice-stack > .snackbar")
        page.wait_for_timeout(600)  # the entrance animation and the measuring frame
        dock = _box(page, "#tab-dock")
        toast = _box(page, "#sw-update-toast")
        snack = _box(page, "#notice-stack > .snackbar")
        assert max(toast["bottom"], snack["bottom"]) <= dock["top"], (toast, snack, dock)
        assert toast["bottom"] <= snack["top"] or snack["bottom"] <= toast["top"], (toast, snack)
    finally:
        ctx.close()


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
