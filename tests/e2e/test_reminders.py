"""E2E: 전례독서 알림의 종과 화면(ADR-109 §7, 설계 prayer-reminders.md §6, §9.2).

설치한 앱과 푸시를 흉내 낸다. `display-mode: standalone`을 참으로 답하게 하고, 알림 권한과 `pushManager`를 가짜로 바꿔 끼운다(헤드리스 Chromium은
푸시 서비스에 등록하지 못하고 알림 권한을 늘 거절로 답한다). `/api/push/`는 가로채 요청을 적는다. 구독의 판단과 오류마다의 처리는 유닛
(`reminders.test.js`)이 본다."""

import json

import pytest

from .conftest import CLEAR_APP_STORAGE, IPHONE_UA, MOBILE_VIEWPORT, wait_app_ready
from .test_a11y_axe import _fmt, _violations

BASE = "http://localhost:8080"
KEY = "-_8B"
BELL = "#app .bell-btn"
TOP_BELL = "#settings-anchor .bell-btn"
VIEW = ".reminders-view"
PANEL = "#reminders-panel"
MASTER = "이 기기에서 알림 받기"
NOW = "2027-01-04T09:10:00+09:00"   # 월요일

FAKE = """
(() => {
  const o = __OPTIONS__;
  const F = window.__push = { permission: o.permission, ask: o.ask, asked: 0, n: 0 };
  const mm = window.matchMedia.bind(window);
  window.matchMedia = (q) => {
    if (!q.includes('display-mode: standalone')) return mm(q);
    const m = mm('all');
    return new Proxy(m, { get: (t, k) => (k === 'matches' ? o.installed : typeof t[k] === 'function' ? t[k].bind(t) : t[k]) });
  };
  const keep = (e) => { if (e) localStorage.setItem('__endpoint', e); else localStorage.removeItem('__endpoint'); };
  const make = (endpoint) => ({
    endpoint, options: { applicationServerKey: new Uint8Array([251, 255, 1]).buffer },
    toJSON: () => ({ endpoint, keys: { p256dh: 'P', auth: 'A' } }), unsubscribe: async () => { keep(null); return true; },
  });
  const pushManager = {
    getSubscription: async () => { const e = localStorage.getItem('__endpoint'); return e ? make(e) : null; },
    subscribe: async () => { const e = 'https://push.example/new' + ++F.n; keep(e); return make(e); },
  };
  Object.defineProperty(window, 'Notification', { configurable: true, value: class {
    static get permission() { return F.permission; }
    static async requestPermission() { F.asked++; if (F.permission === 'default') F.permission = F.ask; return F.permission; }
  } });
  window.PushManager = window.PushManager || class {};
  Object.defineProperty(ServiceWorkerContainer.prototype, 'ready', { configurable: true, get: () => (o.worker ? Promise.resolve({ pushManager }) : new Promise(() => {})) });
})();
"""


def _row(minute, on=False, **more):
    return {"on": on, "weekly": False, "minute": minute, "days": 127, "week": [minute] * 7, **more}


ROWS = {"eucharist": _row(660, weekly=True, days=1), "morning": _row(390, True), "midday": _row(720), "evening": _row(1080, True), "compline": _row(1290)}
ITEMS = [{"kind": "morning", "minute": 390, "days": 127}, {"kind": "evening", "minute": 1080, "days": 127}]
OFF = {"rows": ROWS}
ON = {"on": True, "rows": ROWS, "rev": 4, "token": "T", "endpoint": "https://push.example/1", "tz": "Asia/Seoul", "checked": "2027-01-04"}


@pytest.fixture
def app(browser):
    """`app(path, state, ...)`가 앱을 열고 (page, 보낸 요청의 목록)을 돌려준다. `answers`는 요청마다 (상태, 본문)이다."""
    opened = []

    def go(path="/", state=None, *, installed=True, permission="granted", ask="granted", worker=True, answers=None, large=False, width=None, extra="", **kwargs):
        size = {"width": 1280, "height": 800} if large else {**MOBILE_VIEWPORT, **({"width": width} if width else {})}
        ctx = browser.new_context(viewport=size, service_workers="block", timezone_id="Asia/Seoul", **kwargs)
        opened.append(ctx)
        seed = "if (!sessionStorage.__seeded) { sessionStorage.__seeded = '1';" + CLEAR_APP_STORAGE
        if state:
            seed += f"localStorage.setItem('bible-reminders', {json.dumps(json.dumps(state))});"
            if state.get("endpoint"):
                seed += f"localStorage.setItem('__endpoint', {json.dumps(state['endpoint'])});"
        ctx.add_init_script(seed + extra + "}" + FAKE.replace("__OPTIONS__", json.dumps({"installed": installed, "permission": permission, "ask": ask, "worker": worker})))
        sent = []

        def api(route):
            r = route.request
            name = f"{r.method} {r.url.split('/api/push/')[1]}"
            body = json.loads(r.post_data) if r.post_data else None
            sent.append((name, body))
            fixed = (answers or {}).get(name)
            if fixed == "fail":
                route.abort()
                return
            ok = {"GET key": {"key": KEY}, "PUT subscription": {"token": "T2", "rev": 1, "items": (body or {}).get("items")},
                  "PUT plan": {"rev": (body or {}).get("rev", 0) + 1}, "POST check": {"key": KEY, "rev": 4, "items": ITEMS}}
            status, out = fixed or ((204, None) if name.startswith("DELETE") else (200, ok[name]))
            route.fulfill(status=status, content_type="application/json", body="" if out is None else json.dumps(out))

        ctx.route("**/api/push/**", api)
        page = ctx.new_page()
        page.clock.install(time=NOW)
        page.goto(BASE + path)
        wait_app_ready(page)
        return page, sent

    yield go
    for ctx in opened:
        ctx.close()


def _stored(page):
    return page.evaluate("() => JSON.parse(localStorage.getItem('bible-reminders'))")


def _names(sent):
    return [name for name, _ in sent]


def _switch(page, name):
    return page.get_by_role("switch", name=name, exact=True)


def _press(page, name):
    """스위치를 누른다. 누르는 것은 보이는 자리(`.switch`)다."""
    _switch(page, name).locator("xpath=..").click()


def _open_row(page, name):
    page.locator(".reminder-name", has_text=name).click()


# ── 종 ──


def test_the_bell_turns_notices_on_and_off(app):
    page, sent = app("/", OFF)
    bell = page.locator(BELL)
    assert bell.get_attribute("aria-pressed") == "false"
    bell.click()
    note = page.locator(".snackbar--action")
    note.wait_for()
    assert note.inner_text().split("\n")[:2] == ["알림을 켰습니다.", "다음: 오늘 오후 6:00 저녁기도"]
    assert bell.get_attribute("aria-pressed") == "true"
    assert sent == [("GET key", None), ("PUT subscription", {"endpoint": "https://push.example/new1", "keys": {"p256dh": "P", "auth": "A"}, "tz": "Asia/Seoul", "items": ITEMS})]
    bell.click()
    page.get_by_text("이 기기의 알림을 껐습니다.").first.wait_for()   # 알림 줄과 화면 낭독기의 자리
    assert bell.get_attribute("aria-pressed") == "false"
    page.wait_for_function("() => JSON.parse(localStorage.getItem('bible-reminders')).gone === null")
    assert sent[-1] == ("DELETE subscription", {"endpoint": "https://push.example/new1", "token": "T2"})
    assert page.evaluate("() => localStorage.getItem('__endpoint')") is None
    assert page.locator(".snackbar--action").count() == 1   # 켠 알림 줄의 자리에 뜬다


def test_the_notice_opens_the_times_and_back_returns_home(app):
    page, _ = app("/", OFF)
    page.locator(BELL).click()
    page.get_by_role("button", name="시각 정하기").click()
    page.wait_for_selector(VIEW)
    assert page.evaluate("() => location.pathname") == "/settings/reminders"
    page.locator("#page-title .settings-back-btn").click()
    page.wait_for_selector(".home")
    assert page.locator("#profile-menu").is_hidden()   # 메뉴에서 온 것이 아니다


def test_a_bell_without_times_opens_the_screen_and_the_first_prayer_turns_notices_on(app):
    page, sent = app("/", None, permission="default")
    page.locator(BELL).click()
    page.wait_for_selector(VIEW)
    page.get_by_text("알림을 받을 기도를 켜고 시각을 정해 주세요.").wait_for()
    assert (sent, page.evaluate("() => window.__push.asked")) == ([], 0)   # 화면을 여는 것만으로는 묻지 않는다
    _press(page, "아침기도 알림")
    page.get_by_text("다음 알림은 내일 오전 6:30 아침기도입니다.").wait_for()
    assert _switch(page, MASTER).is_checked()
    assert page.evaluate("() => window.__push.asked") == 1
    assert sent[1][1]["items"] == ITEMS[:1]


def test_a_refused_permission_shows_how_to_allow_it(app):
    page, sent = app("/", OFF, permission="default", ask="denied", user_agent=IPHONE_UA)
    page.locator(BELL).click()
    page.wait_for_selector(f"{VIEW} .reminder-notice:not([hidden])")
    assert "기기의 ‘설정’ 앱에서 ‘알림’을 열고" in page.locator(".reminder-notice").inner_text()
    assert _switch(page, MASTER).is_disabled()
    assert _switch(page, "아침기도 알림").is_disabled()
    assert "PUT subscription" not in _names(sent)


def test_a_dismissed_question_leaves_it_off_without_a_word(app):
    page, sent = app("/settings/reminders", OFF, permission="default", ask="default")
    _press(page, MASTER)
    page.wait_for_function("() => window.__push.asked === 1")
    page.wait_for_function("() => !document.querySelector('.reminder-set').disabled")
    assert not _switch(page, MASTER).is_checked()
    assert page.locator(".snackbar").count() == 0
    assert "PUT subscription" not in _names(sent)


@pytest.mark.parametrize("answer, text", [("fail", "알림을 켜지 못했습니다. 인터넷 연결을 확인한 뒤 다시 켜 주세요."), ((422, {"error": "confirm"}), "지금은 알림을 켤 수 없습니다. 나중에 다시 켜 주세요.")])
def test_a_failed_registration_leaves_it_off(app, answer, text):
    page, _ = app("/", OFF, answers={"PUT subscription": answer})
    page.locator(BELL).click()
    page.get_by_text(text).first.wait_for()
    assert page.locator(BELL).get_attribute("aria-pressed") == "false"
    assert page.evaluate("() => localStorage.getItem('__endpoint')") is None


def test_a_missing_service_worker_does_not_leave_it_waiting(app):
    """서비스 워커를 등록하지 못한 브라우저에서 `serviceWorker.ready`는 끝나지 않는다."""
    page, _ = app("/", ON, worker=False)
    page.locator(BELL).click()
    page.get_by_text("이 기기의 알림을 껐습니다.").first.wait_for()
    page.clock.run_for(60_000)
    page.wait_for_function("() => !JSON.parse(localStorage.getItem('bible-reminders')).on")
    page.locator(BELL).click()
    page.wait_for_timeout(300)
    page.clock.run_for(60_000)
    page.get_by_text("알림을 켜지 못했습니다.").first.wait_for()
    assert page.locator(BELL).get_attribute("aria-pressed") == "false"


def test_the_bell_in_a_browser_tab_opens_the_install_guide(app):
    page, sent = app("/", OFF, installed=False, user_agent=IPHONE_UA)
    page.locator(BELL).click()
    page.locator("#install-modal").wait_for()
    assert page.locator("#install-modal .install-lead").inner_text() == "앱을 설치하면 전례독서 알림을 받을 수 있습니다."
    assert sent == []


def test_a_lost_subscription_marks_the_bell(app):
    """권한이 거둬진 것을 앱을 열 때 안다. 서버의 구독도 지운다."""
    page, sent = app("/", ON, permission="denied")
    page.wait_for_selector(f"{BELL}.is-lost")
    assert page.locator(BELL).get_attribute("aria-label") == "전례독서 알림, 다시 켜야 합니다"
    page.wait_for_function("() => JSON.parse(localStorage.getItem('bible-reminders')).gone === null")
    assert sent == [("DELETE subscription", {"endpoint": ON["endpoint"], "token": "T"})]


def test_a_permission_revoked_while_the_app_is_open(app):
    """기기의 설정에서 권한을 거두고 돌아온다. 앱을 다시 불러오지 않아도 끄고 서버에서 지운다."""
    page, sent = app("/settings/reminders", ON)
    page.wait_for_timeout(1_000)   # 앱을 열 때의 확인이 끝난 뒤다
    assert _switch(page, MASTER).is_checked()
    page.evaluate("() => { window.__push.permission = 'denied'; document.dispatchEvent(new Event('visibilitychange')); }")
    page.locator(".reminder-notice", has_text="이 기기에서 알림이 꺼져 있습니다.").wait_for()
    assert not _switch(page, MASTER).is_checked()
    page.wait_for_function("() => JSON.parse(localStorage.getItem('bible-reminders')).gone === null")
    assert _names(sent) == ["DELETE subscription"]


# ── 화면 ──


def test_a_time_is_sent_once_the_picker_rests(app):
    page, sent = app("/settings/reminders", ON)
    _open_row(page, "아침기도")
    time = page.get_by_label("아침기도 시각", exact=True)
    for value in ("06:40", "06:50", "07:00"):
        time.fill(value)
    page.locator(".reminder-summary", has_text="모든 날 오전 7:00").wait_for()   # 고른 대로 바로 보인다
    page.clock.run_for(1000)
    page.wait_for_function("() => JSON.parse(localStorage.getItem('bible-reminders')).rows.morning.minute === 420")
    assert sent == [("PUT plan", {"endpoint": ON["endpoint"], "token": "T", "rev": 4, "items": [{**ITEMS[0], "minute": 420}, ITEMS[1]]})]


def test_a_time_is_sent_when_the_app_is_left_at_once(app):
    page, sent = app("/settings/reminders", ON)
    _open_row(page, "아침기도")
    page.clock.pause_at("2027-01-04T10:00:00+09:00")
    page.get_by_label("아침기도 시각", exact=True).fill("07:00")
    page.clock.run_for(100)
    assert sent == []   # 고르기를 멈추기를 기다린다
    page.evaluate("""() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
      document.dispatchEvent(new Event('visibilitychange')); }""")
    page.clock.run_for(100)
    page.wait_for_timeout(300)
    assert _names(sent) == ["PUT plan"]   # 멈춘 시계로도 나갔다. 0.7초를 기다리지 않는다
    page.clock.resume()
    page.wait_for_function("() => JSON.parse(localStorage.getItem('bible-reminders')).rows.morning.minute === 420")
    assert _names(sent) == ["PUT plan"]


def test_each_weekday_has_its_own_time(app):
    page, sent = app("/settings/reminders", ON)
    _open_row(page, "저녁기도")
    page.get_by_role("group", name="저녁기도 알리는 날").get_by_role("button", name="요일별").click()
    _press(page, "저녁기도 토요일")
    page.get_by_label("저녁기도 일요일 시각").fill("17:00")
    page.clock.run_for(1000)
    page.wait_for_function("() => { const r = JSON.parse(localStorage.getItem('bible-reminders')).rows.evening; return r.week[0] === 1020 && r.days === 63; }")
    evening = [i for i in sent[-1][1]["items"] if i["kind"] == "evening"]
    assert evening == [{"kind": "evening", "minute": 1020, "days": 1}, {"kind": "evening", "minute": 1080, "days": 62}]
    assert page.locator(".reminder-row", has_text="저녁기도").locator(".reminder-summary").inner_text() == "일요일 오후 5:00, 평일 오후 6:00"
    assert page.get_by_label("저녁기도 토요일 시각").is_hidden()


def test_a_cleared_time_comes_back(app):
    page, sent = app("/settings/reminders", ON)
    _open_row(page, "아침기도")
    time = page.get_by_label("아침기도 시각", exact=True)
    time.fill("")
    assert time.input_value() == "06:30"
    page.clock.run_for(1000)
    assert sent == []


def test_times_changed_on_another_device_take_over(app):
    page, _ = app("/settings/reminders", ON, answers={"PUT plan": (409, {"rev": 9, "items": [{"kind": "morning", "minute": 300, "days": 127}]})})
    _press(page, "밤기도 알림")
    page.get_by_text("다른 기기에서 바꾼 시각을 불러왔습니다. 다시 고쳐 주세요.").first.wait_for()
    assert not _switch(page, "밤기도 알림").is_checked()
    assert not _switch(page, "저녁기도 알림").is_checked()
    page.locator(".reminder-summary", has_text="모든 날 오전 5:00").wait_for()


def test_a_change_that_is_not_saved_goes_back(app):
    page, _ = app("/settings/reminders", ON, answers={"PUT plan": "fail"})
    _press(page, "밤기도 알림")
    page.get_by_text("저장하지 못했습니다. 다시 시도해 주세요.").first.wait_for()
    assert not _switch(page, "밤기도 알림").is_checked()
    assert not _stored(page)["rows"]["compline"]["on"]


def test_off_rows_change_on_this_device_only(app):
    page, sent = app("/settings/reminders", OFF)
    page.get_by_text("이 기기의 알림이 꺼져 있습니다.").wait_for()
    _press(page, "밤기도 알림")
    page.wait_for_function("() => JSON.parse(localStorage.getItem('bible-reminders')).rows.compline.on")
    assert sent == []
    assert not _switch(page, MASTER).is_checked()


def test_offline_only_turning_off_works(app):
    page, _ = app("/settings/reminders", ON, answers={"DELETE subscription": "fail"})
    page.context.set_offline(True)
    page.get_by_text("인터넷에 연결되면 고칠 수 있습니다.").wait_for()
    assert _switch(page, "아침기도 알림").is_disabled()
    _press(page, MASTER)
    page.wait_for_function("() => localStorage.getItem('__endpoint') === null")
    page.wait_for_function("() => JSON.parse(localStorage.getItem('bible-reminders')).gone?.tried === '2027-01-04'")
    assert not _switch(page, MASTER).is_checked()


def test_the_subscription_is_checked_once_a_day(app):
    page, sent = app("/", {**ON, "checked": "2027-01-03"})
    page.wait_for_function("() => JSON.parse(localStorage.getItem('bible-reminders')).checked === '2027-01-04'")
    page.reload()
    wait_app_ready(page)
    page.wait_for_timeout(500)
    assert sent == [("POST check", {"endpoint": ON["endpoint"], "token": "T", "tz": "Asia/Seoul"})]
    # 앱을 닫지 않고 다음 날 돌아와도 확인한다
    page.clock.fast_forward(24 * 3600 * 1000)
    page.evaluate("() => document.dispatchEvent(new Event('visibilitychange'))")
    page.wait_for_function("() => JSON.parse(localStorage.getItem('bible-reminders')).checked === '2027-01-05'")
    assert _names(sent) == ["POST check"] * 2


def test_a_person_who_never_used_it_sends_nothing(app):
    page, sent = app("/", None)
    page.wait_for_timeout(500)
    assert (sent, _stored(page)) == ([], None)


@pytest.mark.parametrize("size", ["16", "24"])
def test_the_screen_fits_a_narrow_phone(app, size):
    page, _ = app("/settings/reminders", ON, width=320, extra=f"localStorage.setItem('bible-font-size', '{size}');")
    _open_row(page, "감사성찬례")
    _open_row(page, "저녁기도")
    assert page.evaluate("() => document.documentElement.scrollWidth <= innerWidth")
    wide = page.evaluate("""() => [...document.querySelectorAll('.reminders-view :is(input, button, .switch, span)')]
      .filter((e) => e.getClientRects().length && e.getBoundingClientRect().right > e.closest('.settings-card, .reminder-notice').getBoundingClientRect().right + 0.5)
      .map((e) => e.className || e.tagName)""")
    assert wide == []


@pytest.mark.parametrize("scheme", ["light", "dark"])
@pytest.mark.parametrize("state, permission, large", [(ON, "granted", False), (OFF, "denied", False), (ON, "granted", True)], ids=["on", "denied", "popover"])
def test_a11y_reminders(app, scheme, state, permission, large):
    page, _ = app("/settings/reminders", state, permission=permission, large=large, color_scheme=scheme, reduced_motion="reduce")
    if permission == "granted":
        page.locator(".reminder-name").nth(0).click()
        page.locator(".reminder-name").nth(1).click()
    v = _violations(page)
    assert not v, f"{len(v)} violation(s):\n{_fmt(v)}"


# ── 메뉴와 큰 화면 ──


def test_the_menu_opens_the_screen_and_back_reopens_the_menu(app):
    page, _ = app("/", ON)
    page.locator("#app .profile-btn").click()
    page.locator("#profile-menu").get_by_text("전례독서 알림").click()
    page.wait_for_selector(VIEW)
    page.locator("#page-title .settings-back-btn").click()
    page.locator("#profile-menu:not([hidden])").wait_for()
    assert page.evaluate("() => document.activeElement.getAttribute('href')") == "/settings/reminders"


def test_the_large_layout_opens_a_popover(app):
    page, _ = app("/", ON, large=True)
    assert page.locator(BELL).is_hidden()
    assert page.locator(TOP_BELL).is_visible()
    page.locator("#settings-anchor .profile-btn").click()
    page.locator("#profile-menu").get_by_text("전례독서 알림").click()
    page.locator(f"{PANEL}:not([hidden])").wait_for()
    assert page.evaluate("() => location.pathname") == "/"
    page.keyboard.press("Escape")
    page.wait_for_selector(PANEL, state="hidden")
    assert page.evaluate("() => document.activeElement.className") == "profile-btn"


def test_the_popover_goes_back_to_the_menu_and_survives_its_own_notice(app):
    page, _ = app("/", OFF, large=True)
    page.locator(TOP_BELL).click()
    page.get_by_role("button", name="시각 정하기").click()
    page.locator(f"{PANEL}:not([hidden])").wait_for()
    _press(page, MASTER)
    page.locator(".snackbar", has_text="이 기기의 알림을 껐습니다.").click()
    assert page.locator(PANEL).is_visible()
    page.get_by_role("button", name="프로필 메뉴로 돌아가기").locator("visible=true").click()
    page.locator("#profile-menu:not([hidden])").wait_for()
    assert page.locator(PANEL).is_hidden() or page.evaluate("(s) => document.querySelector(s).hidden", PANEL)


def test_the_address_opens_the_popover_on_the_large_layout(app):
    page, _ = app("/settings/reminders", ON, large=True)
    page.locator(f"{PANEL}:not([hidden])").wait_for()
    assert page.title().startswith("전례독서 알림")
