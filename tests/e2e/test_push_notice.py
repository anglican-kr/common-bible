"""E2E: 서비스 워커의 푸시 처리와 알림을 눌렀을 때의 이동(ADR-109, 설계 prayer-reminders.md §9.1).

푸시 서비스를 쓰지 않는다. 개발자 도구 프로토콜(`ServiceWorker.deliverPushMessage`)로 메시지를 서비스 워커에 바로 전달한다. 화면 없는
Chromium은 알림 권한을 늘 거절로 답하므로, 서비스 워커의 `showNotification`을 기록만 하는 함수로 바꿔 끼운다. 알림을 실제로 누를 수도 없어,
누른 뒤에 서비스 워커가 화면에 보내는 메시지를 서비스 워커 안에서 보낸다."""

import json

import pytest

from .conftest import CLEAR_APP_STORAGE, MOBILE_VIEWPORT, wait_app_ready

BASE = "http://localhost:8080"
SHOWN = "() => self.__shown"
RECORD = "() => { self.__shown = []; self.registration.showNotification = async (title, o) => { self.__shown.push([title, o.body, o.tag, o.data.path]); }; }"
# 지금 연 탭(ADR-060 §1)
MORNING = "#lect-tabs-slot a[aria-current='page'][href*='office=morning']"
SEND = ("async (m) => { const [c] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true }); c.postMessage(m); }")


@pytest.fixture
def app(browser):
    """서비스 워커가 맡은 화면과 그 워커."""
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, service_workers="allow")
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    page.goto(f"{BASE}/john/3")
    wait_app_ready(page)
    page.wait_for_function("() => !!navigator.serviceWorker.controller", timeout=30_000)
    yield page, ctx.service_workers[0]
    ctx.close()


def _push(page, worker, data):
    """메시지를 서비스 워커에 전달하고, 띄운 알림을 돌려준다."""
    worker.evaluate(RECORD)
    cdp = page.context.new_cdp_session(page)
    found = []
    cdp.on("ServiceWorker.workerRegistrationUpdated", lambda e: found.extend(e["registrations"]))
    cdp.send("ServiceWorker.enable")
    for _ in range(50):
        if found:
            break
        page.wait_for_timeout(20)
    cdp.send("ServiceWorker.deliverPushMessage", {"origin": BASE, "registrationId": found[0]["registrationId"], "data": data})
    for _ in range(100):
        if worker.evaluate(SHOWN):
            break
        page.wait_for_timeout(20)
    return worker.evaluate(SHOWN)


def test_a_push_shows_the_notice_the_server_wrote(app):
    page, worker = app
    message = {"web_push": 8030, "notification": {"title": "오전 6:30", "body": "아침기도", "lang": "ko", "tag": "morning",
                                                  "navigate": f"{BASE}/lectionary?office=morning"}}
    assert _push(page, worker, json.dumps(message, ensure_ascii=False)) == [["오전 6:30", "아침기도", "morning", "/lectionary?office=morning"]]


def test_a_push_that_cannot_be_read_still_shows_a_notice(app):
    """알림을 띄우지 않은 푸시가 이어지면 브라우저가 구독을 지운다."""
    assert _push(*app, "not json") == [["Via Media", "전례독서 알림이 있습니다.", "", "/"]]


def test_the_open_app_moves_to_the_prayer(app):
    """화면을 다시 불러오지 않는다. 듣던 오디오가 이어진다."""
    page, worker = app
    page.evaluate("() => { window.__same = true; }")
    worker.evaluate(SEND, {"type": "OPEN_PATH", "path": "/lectionary?office=morning"})
    page.wait_for_function("() => location.pathname + location.search === '/lectionary?office=morning'")
    page.wait_for_selector(MORNING)
    assert page.evaluate("() => window.__same") is True
    page.go_back()
    page.wait_for_function("() => location.pathname === '/john/3'")


def test_the_same_address_is_drawn_again_without_a_new_history_entry(app):
    """어제 연 아침기도 화면에서 오늘의 알림을 누르면 오늘의 것을 그린다."""
    page, worker = app
    worker.evaluate(SEND, {"type": "OPEN_PATH", "path": "/lectionary?office=morning"})
    page.wait_for_selector(MORNING)
    entries, seq = page.evaluate("() => [history.length, window.routeSeq()]")
    worker.evaluate(SEND, {"type": "OPEN_PATH", "path": "/lectionary?office=morning"})
    page.wait_for_function("(seq) => window.routeSeq() > seq", arg=seq)
    assert page.evaluate("() => history.length") == entries


def test_a_press_while_the_app_is_starting_is_not_lost(app):
    """앱을 막 연 때 누른 알림도 그 기도를 연다. 서비스 워커의 등록은 첫 화면을 그린 뒤라, 메시지를 그때부터 받으면 놓친다."""
    page, worker = app
    page.goto(f"{BASE}/john/4", wait_until="domcontentloaded")
    worker.evaluate(SEND, {"type": "OPEN_PATH", "path": "/lectionary?office=morning"})
    page.wait_for_selector(MORNING, timeout=5_000)
    assert page.evaluate("() => location.pathname + location.search") == "/lectionary?office=morning"


def test_a_press_while_the_app_reloads_for_an_update_is_not_lost(app):
    """멈춰 있던 창은 알림을 눌러 앞으로 온 뒤에야 새 버전으로 다시 불러온다. 그때 보던 화면이 아니라 그 기도를 연다."""
    page, _ = app
    # 다시 불러오기는 그 기도를 여는 것으로 바뀌며 취소된다. `expect_navigation`은 취소를 오류로 보므로 쓰지 않는다
    page.evaluate("""() => {
      window.__same = true;
      const sw = navigator.serviceWorker;
      sw.dispatchEvent(new Event('controllerchange'));
      sw.dispatchEvent(new MessageEvent('message', { data: { type: 'OPEN_PATH', path: '/lectionary?office=morning' } }));
    }""")
    page.wait_for_function("() => !window.__same")
    page.wait_for_selector(MORNING)
    assert page.evaluate("() => location.pathname + location.search") == "/lectionary?office=morning"


@pytest.mark.parametrize("path", ["//example.com/a", "/\\example.com/a", "/\t/example.com/a", "https://example.com/", "lectionary", "", None, 5])
def test_an_address_that_is_not_a_path_is_ignored(app, path):
    page, worker = app
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    worker.evaluate(SEND, {"type": "OPEN_PATH", "path": path})
    worker.evaluate(SEND, {"type": "OPEN_PATH", "path": "/search"})   # 차례대로 오므로, 이것이 처리되면 앞의 것도 처리됐다
    page.wait_for_function("() => location.pathname === '/search'")
    assert errors == []
    page.go_back()
    page.wait_for_function("() => location.pathname === '/john/3'")
