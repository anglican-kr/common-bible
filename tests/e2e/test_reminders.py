"""E2E: 전례독서 알림의 종과 화면(ADR-109 §7, 설계 prayer-reminders.md §6, §9.2).

설치한 앱과 푸시를 흉내 낸다. `display-mode: standalone`을 참으로 답하게 하고, 알림 권한과 `pushManager`를 가짜로 바꿔 끼운다(헤드리스 Chromium은
푸시 서비스에 등록하지 못하고 알림 권한을 늘 거절로 답한다). `/api/push/`는 가로채 요청을 적는다. 구독의 판단과 오류마다의 처리는 유닛
(`reminders.test.js`)이 본다."""

import base64
import hashlib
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

    def go(path="/", state=None, *, installed=True, permission="granted", ask="granted", worker=True, answers=None, large=False, width=None, extra="", zone="Asia/Seoul", **kwargs):
        size = {"width": 1280, "height": 800} if large else {**MOBILE_VIEWPORT, **({"width": width} if width else {})}
        ctx = browser.new_context(viewport=size, service_workers="block", timezone_id=zone, **kwargs)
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


def test_the_notice_with_a_button_stays_five_seconds_and_longer_while_pointed_at(app):
    page, _ = app("/", OFF)
    page.clock.pause_at("2027-01-04T09:11:00+09:00")
    page.locator(BELL).click()
    staying = page.locator(".snackbar--action:not(.leaving)")
    staying.wait_for()
    page.clock.run_for(4900)
    assert staying.count() == 1
    page.get_by_role("button", name="시각 정하기").focus()   # 누르려는 동안에는 사라지지 않는다
    page.clock.run_for(3000)
    assert staying.count() == 1
    page.evaluate("() => document.activeElement.blur()")
    page.clock.run_for(1000)
    assert staying.count() == 0
    page.locator(BELL).click()   # 끈다
    staying.wait_for()
    page.clock.run_for(5000)
    assert staying.count() == 0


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


def test_the_time_is_as_large_as_the_words_beside_it(app):
    page, _ = app("/settings/reminders", ON)
    _open_row(page, "감사성찬례")
    sizes = page.evaluate("""() => ['.reminder-time', '.reminder-none'].map((s) => { const e = [...document.querySelectorAll(s)].find((x) => x.offsetParent); return getComputedStyle(e).fontSize; })""")
    assert sizes[0] == sizes[1]


def test_times_changed_on_another_device_take_over(app):
    page, _ = app("/settings/reminders", ON, answers={"PUT plan": (409, {"rev": 9, "items": [{"kind": "morning", "minute": 300, "days": 127}]})})
    _press(page, "밤기도 알림")
    page.get_by_text("다른 기기에서 알림 시각을 변경했습니다. 다시 설정해 주세요.").first.wait_for()
    assert not _switch(page, "밤기도 알림").is_checked()
    assert not _switch(page, "저녁기도 알림").is_checked()
    page.locator(".reminder-summary", has_text="모든 날 오전 5:00").wait_for()


def test_a_change_that_is_not_saved_goes_back(app):
    page, _ = app("/settings/reminders", ON, answers={"PUT plan": "fail"})
    _press(page, "밤기도 알림")
    page.get_by_text("저장하지 못했습니다. 다시 시도해 주세요.").first.wait_for()
    assert not _switch(page, "밤기도 알림").is_checked()
    assert not _stored(page)["rows"]["compline"]["on"]



# ── 저녁기도를 해 지는 시각에 맞추기(설계 §5.1). 2027-01-04의 일몰은 서울 17시 26분, 부산 17시 23분, 뉴욕 16시 41분이다 ──

FOLLOW = "해 지는 시각에 맞추기"
HERE = "내 위치로"
BUSAN = {"latitude": 35.18, "longitude": 129.08}
PLACE = "localStorage.setItem('bible-sunset-place', JSON.stringify({lat: 35.2, lon: 129.1, zone: 'Asia/Seoul'}));"
AT_SUNSET = {"kind": "evening", "minute": 1080, "days": 127, "sunset": True}
ITEMS_SUNSET = [ITEMS[0], AT_SUNSET]
CITY = {"Asia/Seoul": [37.55, 126.97], "America/New_York": [40.71, -74.01], "UTC": None}
BUSAN_AT = 1799050980 // 60   # 2027-01-04 17:23 KST


def _following(zone="Asia/Seoul", sun=0, **row):
    """해 지는 시각에 맞춰 둔 기기. `sunset`은 서버가 알린 기준이다."""
    return {**ON, "rows": {**ROWS, "evening": {**ROWS["evening"], "sunset": True, **row}}, "tz": zone, "sunset": {"zone": zone, "city": CITY[zone], "sun": sun}}


def _answers(zone="Asia/Seoul", sun=0, rev=5, items=None):
    sunset = {"city": CITY[zone], "sun": sun}
    return {"PUT plan": (200, {"rev": rev, "sunset": sunset}), "POST check": (200, {"key": KEY, "rev": rev, "items": items or ITEMS_SUNSET, "sunset": sunset}),
            "PUT subscription": (200, {"token": "T2", "rev": rev, "items": items or ITEMS_SUNSET, "sunset": sunset})}


def _evening(page):
    return page.locator(".reminder-row", has_text="저녁기도")


def _summary(page):
    return _evening(page).locator(".reminder-summary").inner_text()


def _visible(page, text):
    return _evening(page).get_by_text(text, exact=True).locator("visible=true").count()


def test_evening_follows_the_sunset(app):
    page, sent = app("/settings/reminders", ON, extra=PLACE, answers=_answers(sun=-3))
    _open_row(page, "저녁기도")
    _press(page, FOLLOW)
    page.wait_for_function("() => JSON.parse(localStorage.getItem('bible-reminders')).sunset?.sun === -3")
    # 위치는 보내지 않고 그곳의 오늘 해 지는 시각만 보낸다
    assert sent == [("PUT plan", {"endpoint": ON["endpoint"], "token": "T", "rev": 4, "items": ITEMS_SUNSET, "sunset": BUSAN_AT})]
    assert _summary(page) == "모든 날 해 질 때 (오늘 오후 5:23)"
    assert _visible(page, "오늘 오후 5:23") == 1 and not page.get_by_label("저녁기도 시각", exact=True).is_visible()
    assert page.get_by_text("위치로 계산하며 날마다 달라집니다.").is_visible() and not page.get_by_role("button", name=HERE).is_visible()
    assert page.get_by_text("다음 알림은 오늘 오후 5:23 저녁기도입니다.").is_visible()
    # 요일별: 켠 요일만 「해 질 때」다
    _evening(page).get_by_role("button", name="요일별").click()
    _press(page, "저녁기도 일요일")
    page.wait_for_function("() => JSON.parse(localStorage.getItem('bible-reminders')).rows.evening.days === 126")
    assert (_visible(page, "해 질 때"), _visible(page, "알리지 않음")) == (6, 1)
    # 끄면 정해 둔 시각으로 돌아가고 해 지는 시각을 보내지 않는다
    _evening(page).get_by_role("button", name="모든 날").click()
    _press(page, FOLLOW)
    page.wait_for_function("() => !('sunset' in JSON.parse(localStorage.getItem('bible-reminders')).rows.evening)")
    assert page.get_by_label("저녁기도 시각", exact=True).input_value() == "18:00"
    assert sent[-1][1]["items"] == ITEMS and "sunset" not in sent[-1][1]


def test_following_asks_for_the_place_once(app):
    page, sent = app("/settings/reminders", ON, geolocation=BUSAN, permissions=["geolocation"], answers=_answers(sun=-3))
    _open_row(page, "저녁기도")
    _press(page, FOLLOW)
    page.locator(".snackbar", has_text="설정의 ‘해 질 때 저녁기도’도 켰습니다.").wait_for()
    assert page.evaluate("() => localStorage.getItem('bible-sunset-place')") == '{"lat":35.2,"lon":129.1,"zone":"Asia/Seoul"}'
    page.get_by_text("위치로 계산하며 날마다 달라집니다.").wait_for()
    page.wait_for_timeout(300)
    assert sent[-1][1]["sunset"] == BUSAN_AT
    assert all(word not in json.dumps(sent) for word in ("lat", "lon", "35.", "129."))


def test_without_the_place_it_follows_the_zones_city(app):
    page, sent = app("/settings/reminders", ON, answers=_answers())   # 헤드리스 Chromium은 허락하지 않은 위치를 거절로 답한다
    _open_row(page, "저녁기도")
    _press(page, FOLLOW)
    page.get_by_text("시간대의 대표 도시를 기준으로 합니다.").wait_for()
    page.wait_for_function("() => JSON.parse(localStorage.getItem('bible-reminders')).sunset")
    assert _summary(page) == "모든 날 해 질 때 (오늘 오후 5:26)"
    assert (sent[0][1]["items"], sent[0][1]["sunset"]) == (ITEMS_SUNSET, None)
    assert page.get_by_role("alertdialog").count() == 0   # 켤 때 거절한 것은 창으로 다시 알리지 않는다
    # 「내 위치로」를 눌렀는데 받지 못하면 까닭을 알린다
    page.get_by_role("button", name=HERE).click()
    window = page.get_by_role("alertdialog")
    window.wait_for()
    assert "위치가 허용되지 않았습니다" in window.inner_text() and "그때까지 시간대의 대표 도시를 기준으로 알립니다." in window.inner_text()
    window.get_by_role("button", name="확인").click()
    assert page.evaluate("() => document.activeElement.textContent") == HERE
    assert _switch(page, FOLLOW).is_checked()


def test_in_another_time_zone_it_follows_that_zones_city(app):
    """서울에서 맞춘 기기로 뉴욕에서 앱을 연다. 서울에서 저장한 위치는 쓰지 않고, 그 위치를 새로 확인할 수 있다."""
    page, sent = app("/settings/reminders", _following(sun=-3), extra=PLACE, zone="America/New_York", answers=_answers("America/New_York"),
                     geolocation={"latitude": 42.36, "longitude": -71.06}, permissions=["geolocation"])
    page.wait_for_function("() => JSON.parse(localStorage.getItem('bible-reminders')).sunset.zone === 'America/New_York'")
    name, body = sent[1]
    assert (name, body["tz"], body["items"], "sunset" in body) == ("PUT subscription", "America/New_York", ITEMS_SUNSET, False)
    _open_row(page, "저녁기도")
    assert _summary(page) == "모든 날 해 질 때 (오늘 오후 4:40)"   # 뉴욕은 아직 1월 3일이다
    page.get_by_role("button", name=HERE).click()
    page.get_by_text("위치로 계산하며 날마다 달라집니다.").wait_for()
    assert page.evaluate("() => JSON.parse(localStorage.getItem('bible-sunset-place'))") == {"lat": 42.4, "lon": -71.1, "zone": "America/New_York"}
    page.wait_for_timeout(300)
    assert sent[-1][0] == "POST check" and isinstance(sent[-1][1]["sunset"], int)


def test_a_zone_without_a_sunset_shows_the_one_set_time(app):
    """서버는 해가 지지 않는 날에 쓸 시각을 하나만 갖고 있다. 요일마다의 시각을 보이면 그 시각에 오지 않는다."""
    state = _following("UTC", weekly=True, days=62, week=[1000 + d for d in range(7)])
    page, sent = app("/settings/reminders", state, zone="UTC", answers=_answers("UTC"))
    _open_row(page, "저녁기도")
    assert _summary(page) == "평일 오후 6:00"
    assert page.get_by_text("해 지는 시각이 없어 정한 시각에 알립니다.").is_visible() and not page.get_by_role("button", name=HERE).is_visible()
    assert _evening(page).locator("input[type=time]").locator("visible=true").count() == 1
    assert _visible(page, "오후 6:00") == 5
    page.get_by_label("저녁기도 시각", exact=True).fill("19:30")
    page.wait_for_function("() => JSON.parse(localStorage.getItem('bible-reminders')).rows.evening.minute === 1170")
    assert sent[-1][1]["items"][1] == {**AT_SUNSET, "minute": 1170, "days": 62}
    assert _summary(page) == "평일 오후 7:30"


HOLD_PLACE = """navigator.geolocation.getCurrentPosition = (ok) => { window.__place = () => ok({ coords: { latitude: 35.18, longitude: 129.08 } }); };"""


@pytest.mark.parametrize("by", ["switch", "reopened", "setting", "window", "failed", "fails later"])
def test_a_place_that_comes_after_it_was_turned_off_is_dropped(app, by):
    """위치는 15초까지 걸린다. 그사이 끄거나 위치를 지웠으면 늦게 온 위치를 저장하지 않는다."""
    answers = {**_answers(), **({"PUT plan": "fail"} if by == "failed" else {})}
    page, _ = app("/settings/reminders", _following() if by in ("setting", "window") else ON, answers=answers,
                  extra=PLACE.replace("Asia/Seoul", "Asia/Tokyo") if by == "window" else "")
    if by == "fails later":
        page.context.route("**/api/push/plan", lambda route: (page.wait_for_timeout(600), route.abort()))
    page.evaluate(f"() => {{ {HOLD_PLACE} }}")
    _open_row(page, "저녁기도")
    if by == "window":
        page.get_by_role("button", name=HERE).click()
        page.evaluate("""() => { localStorage.removeItem('bible-sunset-place'); dispatchEvent(new StorageEvent('storage', { key: 'bible-sunset-place' })); }""")   # 다른 창에서 껐다
    elif by == "setting":
        page.get_by_role("button", name=HERE).click()
        page.evaluate("() => { window.appStorage.saveSunsetPlace({ lat: 1, lon: 1, zone: 'Asia/Tokyo' }); window.appStorage.saveSunsetPlace(null); }")
    else:
        _press(page, FOLLOW)
        page.wait_for_function("() => window.__place")   # 저장하지 못하면 「위치를 확인하는 중…」은 바로 사라진다
    if by == "reopened":
        page.evaluate("() => { window.navigate('/'); }")
        page.locator(BELL).wait_for()
        page.evaluate("() => { window.navigate('/settings/reminders'); }")
        page.locator(".reminder-row").first.wait_for()
        _open_row(page, "저녁기도")
    if by in ("switch", "reopened"):
        _press(page, FOLLOW)
    if by == "failed":
        page.locator(".snackbar", has_text="저장하지 못했습니다.").wait_for()
    page.wait_for_timeout(0 if by == "fails later" else 300)
    page.evaluate("() => window.__place()")
    if by == "fails later":
        page.locator(".snackbar", has_text="저장하지 못했습니다.").wait_for()
    page.wait_for_timeout(300)
    assert page.evaluate("() => localStorage.getItem('bible-sunset-place')") is None
    assert not page.get_by_text("위치를 확인하는 중…").is_visible()


@pytest.mark.parametrize("by", ["setting", "sync"])
def test_removing_the_place_goes_on_with_the_zones_city(app, by):
    page, sent = app("/settings/reminders", _following(sun=-3), extra=PLACE, answers=_answers())
    _open_row(page, "저녁기도")
    assert _summary(page) == "모든 날 해 질 때 (오늘 오후 5:23)"
    page.evaluate({"setting": "() => window.appStorage.saveSunsetPlace(null)",   # 설정 「해 질 때 저녁기도」를 끌 때 부르는 함수
                   "sync": "() => { localStorage.removeItem('bible-sunset-place'); window.rebuildDriveSyncSection(); }"}[by])
    page.get_by_text("시간대의 대표 도시를 기준으로 합니다.").wait_for()
    page.wait_for_function("() => JSON.parse(localStorage.getItem('bible-reminders')).sunset.sun === 0")
    assert _summary(page) == "모든 날 해 질 때 (오늘 오후 5:26)"
    assert sent == [("POST check", {"endpoint": ON["endpoint"], "token": "T", "tz": "Asia/Seoul", "sunset": None})]


@pytest.mark.parametrize("place", [PLACE, ""], ids=["place", "city"])
@pytest.mark.parametrize("scheme", ["light", "dark"])
def test_the_sunset_row_fits_a_narrow_phone(app, scheme, place):
    page, _ = app("/settings/reminders", _following(), extra=place, width=320, color_scheme=scheme, reduced_motion="reduce")
    _open_row(page, "저녁기도")
    assert page.evaluate("() => document.documentElement.scrollWidth") == 320
    page.wait_for_timeout(300)
    found = _violations(page)
    assert not found, _fmt(found)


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


# ── 시각을 적용할 기기 ──

ACCOUNT = "0123456789abcdef0123456789abcdef"
GROUP = "AAAAAAAAAAAAAAAAAAAAAA"
TEXT = ".reminder-scope-text"
THEIRS = [{"kind": "evening", "minute": 1100, "days": 127}]


def _hash(use, group, account):
    return base64.urlsafe_b64encode(hashlib.sha256(f"{use}.{group}.{account}".encode()).digest()[:16]).decode().rstrip("=")


def _shared(group=GROUP, account=ACCOUNT):
    """Drive로 동기화한 값(`bible-reminder-group`). 그룹 비밀값과 그것을 만든 계정의 표시다(reminders.js `_groupHash`)."""
    return f"{group}.{_hash('tag', group, account)}"


def _id(group=GROUP, account=ACCOUNT):
    """서버에 보내는 그룹 식별자. Drive의 값과 다르다."""
    return _hash("id", group, account)


def _signed(shared=None, **more):
    """동기화를 켠 기기. 저장된 로그인이 없어 실제 요청은 보내지 않는다."""
    keys = {"bible-drive-sync": "1", "bible-drive-sync-email": "a@example.com", "bible-sync-account": json.dumps({"hash": ACCOUNT}), **({"bible-reminder-group": shared} if shared else {}), **more}
    return "".join(f"localStorage.setItem({json.dumps(k)}, {json.dumps(v)});" for k, v in keys.items())


SIGN_OUT = """() => { localStorage.setItem('bible-drive-sync', '0'); localStorage.removeItem('bible-drive-sync-email'); window.driveSync.isAuthenticated = () => false;
  window.driveSync.getUserEmail = () => null; window.rebuildDriveSyncSection(); }"""
CONNECT = """(ok) => { window.driveSync.isAuthenticated = () => true; window.driveSync.getUserEmail = () => 'a@example.com';
  window.driveSync.syncOnce = async () => ok; window.rebuildDriveSyncSection(); }"""


EVERYWHERE = "알림 시각을 모든 기기에 적용"


def _picked(page):
    return "모든 기기" if _switch(page, EVERYWHERE).is_checked() else "이 기기만"


@pytest.mark.parametrize("width", [320, 390])
def test_the_two_switches_come_first_then_the_times(app, width):
    page, _ = app("/settings/reminders", ON, width=width)
    names = page.locator(VIEW).get_by_role("switch").evaluate_all("(all) => all.map((s) => s.getAttribute('aria-label'))")
    assert names[:3] == [MASTER, EVERYWHERE, "감사성찬례 알림"]
    assert page.locator(f"{VIEW} h2").all_inner_texts() == ["알림 시각"]
    tops = page.evaluate("() => [...document.querySelectorAll('.reminder-devices .switch')].map((s) => Math.round(s.getBoundingClientRect().right))")
    assert len(tops) == 2 and tops[0] == tops[1]   # 한 카드의 두 줄이다
    assert page.evaluate("() => document.documentElement.scrollWidth <= innerWidth")


def test_all_devices_asks_for_the_account_first(app):
    page, sent = app("/settings/reminders", ON)
    assert (_picked(page), page.locator(TEXT).inner_text()) == ("이 기기만", "이 기기에만 적용됩니다.")
    page.evaluate("() => { window.__signIns = 0; window.driveSync.signIn = () => { window.__signIns++; }; }")
    _press(page, EVERYWHERE)
    assert (_picked(page), page.locator(TEXT).inner_text()) == ("이 기기만", "Google 계정을 연결해야 합니다.")   # 아직 바뀌지 않았다
    page.locator(".reminder-scope").get_by_role("button", name="Google 계정 연결").click()
    assert page.evaluate("() => window.__signIns") == 1
    _press(page, EVERYWHERE)   # 또 눌러도 안내가 남고, 켜진 모양이 되지 않는다
    assert (_picked(page), page.locator(TEXT).inner_text(), sent) == ("이 기기만", "Google 계정을 연결해야 합니다.", [])


def test_the_first_device_shares_its_times(app):
    page, sent = app("/settings/reminders", ON, extra=_signed())
    page.evaluate(CONNECT, True)
    _press(page, EVERYWHERE)
    page.wait_for_function("() => localStorage.getItem('bible-reminder-group') !== null")
    assert page.locator(TEXT).inner_text() == "알림을 켠 모든 기기에 적용됩니다."
    group = _stored(page)["group"]
    assert (sent[-1][0], sent[-1][1]["group"], sent[-1][1]["items"]) == ("PUT subscription", _id(group), ITEMS)
    assert _id(group) not in _shared(group)
    assert page.evaluate("() => localStorage.getItem('bible-reminder-group')") == _shared(group)
    assert page.evaluate("() => JSON.parse(localStorage.getItem('bible-bookmarks-v2')).settings.reminderGroup.v") == _shared(group)


APPLIED = "다른 기기의 시각을 적용했습니다."


def _undo_note(page):
    return page.locator(".snackbar--action", has_text=APPLIED)


@pytest.mark.parametrize("by", ["mouse", "keyboard"])
def test_the_next_device_takes_the_shared_times_and_can_go_back(app, by):
    """묻지 않고 바로 바꾸고, 시각이 달라졌으면 되돌릴 수 있게 알린다(사용자 결정 2027-01-02)."""
    page, sent = app("/settings/reminders", ON, extra=_signed(_shared()), answers={"PUT subscription": (200, {"token": "T", "rev": 7, "items": THEIRS})})
    page.evaluate(CONNECT, True)
    _press(page, EVERYWHERE) if by == "mouse" else _switch(page, EVERYWHERE).press("Enter")
    _undo_note(page).wait_for()
    assert page.locator(".reminder-scope button:visible").count() == 0
    assert (_picked(page), page.locator(TEXT).inner_text()) == ("모든 기기", "알림을 켠 모든 기기에 적용됩니다.")
    assert page.get_by_text("다음 알림은 오늘 오후 6:20 저녁기도입니다.").is_visible() and not _switch(page, "아침기도 알림").is_checked()
    assert sent[-1][1]["group"] == _id()
    if by == "keyboard":
        assert page.evaluate("() => document.activeElement.getAttribute('aria-label')") == EVERYWHERE   # 바꾸는 동안 꺼졌던 스위치로 포커스가 돌아온다
    page.unroute("**/api/push/**")
    page.context.route("**/api/push/subscription", lambda route: (sent.append(("undo", json.loads(route.request.post_data))),
                       route.fulfill(status=200, content_type="application/json", body=json.dumps({"token": "T", "rev": 1, "items": ITEMS}))))
    _undo_note(page).get_by_role("button", name="되돌리기").click()
    page.get_by_text("이 기기에만 적용됩니다.").wait_for()
    assert (_picked(page), _switch(page, "아침기도 알림").is_checked()) == ("이 기기만", True)
    assert (sent[-1][1]["items"], "group" in sent[-1][1]) == (ITEMS, False)
    assert page.get_by_text("다음 알림은 오늘 오후 6:00 저녁기도입니다.").is_visible()


@pytest.mark.parametrize("state, theirs", [(ON, ITEMS), ({**ON, "rows": {**ROWS, "morning": _row(390), "evening": _row(1080)}}, THEIRS)], ids=["the same times", "no times here"])
def test_nothing_is_said_when_no_time_was_lost(app, state, theirs):
    page, _ = app("/settings/reminders", state, extra=_signed(_shared()), answers={"PUT subscription": (200, {"token": "T", "rev": 7, "items": theirs})})
    page.evaluate(CONNECT, True)
    _press(page, EVERYWHERE)
    page.get_by_text("알림을 켠 모든 기기에 적용됩니다.").wait_for()
    page.wait_for_timeout(300)
    assert (_picked(page), page.locator(".snackbar").count()) == ("모든 기기", 0)


def test_a_device_turned_on_later_can_go_back_too(app):
    """알림을 꺼 둔 채 「모든 기기」를 골랐다. 시각은 켤 때 바뀌므로 그때 알린다."""
    page, sent = app("/settings/reminders", OFF, extra=_signed(_shared()), answers={"PUT subscription": (200, {"token": "T", "rev": 7, "items": THEIRS})})
    page.evaluate(CONNECT, True)
    _press(page, EVERYWHERE)
    page.get_by_text("알림을 켠 모든 기기에 적용됩니다.").wait_for()
    assert (sent, page.locator(".snackbar").count()) == ([], 0)
    _press(page, MASTER)
    _undo_note(page).wait_for()
    page.context.route("**/api/push/subscription", lambda route: route.fulfill(status=200, content_type="application/json", body=json.dumps({"token": "T", "rev": 1, "items": ITEMS})))
    _undo_note(page).get_by_role("button", name="되돌리기").click()
    page.get_by_text("다음 알림은 오늘 오후 6:00 저녁기도입니다.").wait_for()
    assert (_picked(page), _switch(page, MASTER).is_checked()) == ("이 기기만", True)
    # 그다음에 껐다 켜면 알릴 것이 없다
    _press(page, MASTER)
    _press(page, MASTER)
    page.locator(".snackbar", has_text="알림을 켰습니다.").wait_for()
    assert _undo_note(page).count() == 0


@pytest.mark.parametrize("by", ["opening the screen", "changing a time"])
def test_times_that_change_later_are_told_too(app, by):
    """「모든 기기」를 고른 뒤 답을 받지 못했다. 시각은 다음에 이어서 옮길 때 바뀐다."""
    half = {**ON, "group": GROUP, "owner": ACCOUNT, "pending": True, "mine": ROWS}
    taken = {"token": "T", "rev": 7, "items": THEIRS}
    page, _ = app("/", half, extra=_signed(_shared()), answers={"PUT subscription": "fail", "POST check": (200, {"key": KEY, "rev": 7, "items": THEIRS})})
    page.evaluate(CONNECT, True)
    page.wait_for_timeout(300)
    if by == "changing a time":
        page.evaluate("() => window.navigate('/settings/reminders')")
        _open_row(page, "아침기도")
        page.wait_for_timeout(300)
    page.context.route("**/api/push/subscription", lambda route: route.fulfill(status=200, content_type="application/json", body=json.dumps(taken)))
    if by == "opening the screen":
        page.evaluate("() => window.navigate('/settings/reminders')")
    else:
        page.get_by_label("아침기도 시각").fill("07:10")
    _undo_note(page).wait_for()
    assert page.locator(".snackbar").count() == 1
    assert page.get_by_text("다음 알림은 오늘 오후 6:20 저녁기도입니다.").is_visible()


def _half_moved(app):
    """「모든 기기」를 고른 뒤 답을 받지 못한 기기다. 지금부터의 등록은 시험이 답할 때까지 기다린다."""
    half = {**ON, "group": GROUP, "owner": ACCOUNT, "pending": True, "mine": ROWS}
    page, _ = app("/", half, extra=_signed(_shared()), answers={"PUT subscription": "fail", "POST check": (200, {"key": KEY, "rev": 7, "items": THEIRS})})
    page.evaluate(CONNECT, True)
    page.wait_for_timeout(300)
    waiting = []
    page.context.route("**/api/push/subscription", lambda route: waiting.append(route))

    def answer():
        for _ in range(50):
            if waiting:
                break
            page.wait_for_timeout(50)
        waiting.pop(0).fulfill(status=200, content_type="application/json", body=json.dumps({"token": "T", "rev": 7, "items": THEIRS}))
    return page, answer


def test_times_that_change_while_the_app_is_away_are_told_on_return(app):
    """보이지 않는 동안 5초짜리 알림을 띄우면 앞의 시각을 되돌릴 기회가 없다."""
    page, answer = _half_moved(app)
    page.evaluate("() => window.navigate('/settings/reminders')")
    page.evaluate("""() => { window.__seen = 'hidden'; Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => window.__seen });
      document.dispatchEvent(new Event('visibilitychange')); }""")
    answer()
    page.get_by_text("다음 알림은 오늘 오후 6:20 저녁기도입니다.").wait_for()
    page.wait_for_timeout(300)
    assert _undo_note(page).count() == 0
    page.evaluate("() => { window.__seen = 'visible'; document.dispatchEvent(new Event('visibilitychange')); }")
    _undo_note(page).wait_for()


def test_a_time_changed_meanwhile_does_not_take_the_undo_away(app):
    """화면을 열 때 이어서 옮기는 동안 시각을 고쳤다. 되돌리기의 알림을 다른 알림이 덮지 않는다."""
    page, answer = _half_moved(app)
    page.evaluate("() => window.navigate('/settings/reminders')")
    _open_row(page, "아침기도")
    page.get_by_label("아침기도 시각").fill("07:10")
    page.wait_for_timeout(1000)   # sent, and waiting for the move
    page.get_by_label("아침기도 시각").fill("07:20")   # and once more
    page.wait_for_timeout(1000)
    answer()
    _undo_note(page).wait_for()
    page.wait_for_timeout(700)
    assert _undo_note(page).is_visible() and page.locator(".snackbar").count() == 1


def test_a_note_with_another_button_does_not_take_the_undo_away(app):
    """화면 아래의 알림은 단추가 있는 것을 하나만 둔다. 종을 눌러 끈 알림에는 「시각 정하기」가 있다."""
    page, answer = _half_moved(app)
    page.evaluate("() => window.navigate('/settings/reminders')")
    answer()
    _undo_note(page).wait_for()
    page.evaluate("() => window.navigate('/')")
    page.locator(".home .bell-btn, #app-header .bell-btn").locator("visible=true").first.click()
    page.locator(".snackbar", has_text="이 기기의 알림을 껐습니다.").wait_for()
    _undo_note(page).get_by_role("button", name="되돌리기").click()
    page.wait_for_timeout(300)
    kept = page.evaluate("() => JSON.parse(localStorage.getItem('bible-reminders'))")
    assert kept["rows"]["morning"]["on"] and not kept["group"] and not kept["on"], kept


def test_nothing_else_is_changed_while_going_back(app):
    page, _ = app("/settings/reminders", ON, extra=_signed(_shared()), answers={"PUT subscription": (200, {"token": "T", "rev": 7, "items": THEIRS})})
    page.evaluate(CONNECT, True)
    _press(page, EVERYWHERE)
    _undo_note(page).wait_for()
    page.evaluate("""() => { const real = window.fetch; window.__let = null;
      window.fetch = (u, i) => (i?.method === 'PUT' ? new Promise((go) => { window.__let = () => go(real(u, i)); }) : real(u, i)); }""")
    _undo_note(page).get_by_role("button", name="되돌리기").click()
    page.wait_for_function("() => window.__let")
    assert (_picked(page), page.locator(TEXT).inner_text()) == ("이 기기만", "처리하는 중입니다.")
    assert _switch(page, EVERYWHERE).is_disabled() and _switch(page, "저녁기도 알림").is_disabled()


def test_going_back_that_fails_keeps_the_shared_times(app):
    page, _ = app("/settings/reminders", ON, extra=_signed(_shared()), answers={"PUT subscription": (200, {"token": "T", "rev": 7, "items": THEIRS})})
    page.evaluate(CONNECT, True)
    _press(page, EVERYWHERE)
    _undo_note(page).wait_for()
    page.context.route("**/api/push/subscription", lambda route: route.abort())
    _undo_note(page).get_by_role("button", name="되돌리기").click()
    failed = page.locator(".snackbar--action", has_text="변경하지 못했습니다. 다시 시도해 주세요.")
    failed.wait_for()
    assert (_picked(page), page.get_by_text("다음 알림은 오늘 오후 6:20 저녁기도입니다.").is_visible()) == ("모든 기기", True)
    page.context.route("**/api/push/subscription", lambda route: route.fulfill(status=200, content_type="application/json", body=json.dumps({"token": "T", "rev": 1, "items": ITEMS})))
    failed.get_by_role("button", name="되돌리기").click()   # 앞의 시각은 아직 남아 있다
    page.get_by_text("다음 알림은 오늘 오후 6:00 저녁기도입니다.").wait_for()


@pytest.mark.parametrize("old", [_shared(account="f" * 32), _shared() + ".more", _shared("A" * 21 + "B"), "{}"], ids=["another account", "longer", "not 128 bits", "broken"])
def test_a_group_that_is_not_this_accounts_is_not_joined(app, old):
    """앞의 계정이 만든 값이 Drive에 남아 있어도 그 기기들과 묶이면 안 된다. 깨진 값도 쓰지 않는다."""
    page, sent = app("/settings/reminders", ON, extra=_signed(old))
    page.evaluate(CONNECT, True)
    _press(page, EVERYWHERE)
    page.wait_for_function("(old) => localStorage.getItem('bible-reminder-group') !== old", arg=old)
    group = _stored(page)["group"]
    assert group != GROUP
    assert sent[-1][1]["group"] == _id(group)


def test_times_wait_while_the_devices_are_changed(app):
    """「이 기기만」으로 바꾸는 동안 고친 시각이 다른 기기에 적용되면 안 된다. 고르던 시각은 먼저 저장한다."""
    page, sent = app("/settings/reminders", {**ON, "group": GROUP, "owner": ACCOUNT}, extra=_signed(_shared()), answers={"POST check": (200, {"key": KEY, "rev": 5, "items": ITEMS})})
    page.evaluate(CONNECT, True)
    page.wait_for_function("() => JSON.parse(localStorage.getItem('bible-reminders')).rev === 5")
    _open_row(page, "아침기도")
    page.evaluate("""() => { const real = window.fetch; window.__let = null;
      window.fetch = (u, i) => (i?.method === 'PUT' && String(u).endsWith('/subscription') ? new Promise((go) => { window.__let = () => go(real(u, i)); }) : real(u, i)); }""")
    page.clock.pause_at("2027-01-04T09:11:00+09:00")   # 시각을 고른 뒤 잠깐 기다리는 타이머가 저절로 끝나지 않는다
    page.get_by_label("아침기도 시각").fill("07:10")
    _press(page, EVERYWHERE)
    page.wait_for_function("() => window.__let")
    assert [(body["items"][0]["minute"], body["group"]) for name, body in sent if name == "PUT plan"] == [(430, _id())]
    assert (_picked(page), page.locator(TEXT).inner_text()) == ("이 기기만", "처리하는 중입니다.")   # 누른 대로 보인다. 실패하면 돌아간다
    assert (_switch(page, "아침기도 알림").is_disabled(), page.get_by_label("아침기도 시각").is_disabled()) == (True, True)
    page.evaluate("() => window.__let()")
    page.wait_for_function("() => !document.querySelector('.reminder-scope').disabled")
    assert (_picked(page), _switch(page, "아침기도 알림").is_enabled()) == ("이 기기만", True)
    assert (sent[-1][0], sent[-1][1]["items"][0]["minute"], "group" in sent[-1][1]) == ("PUT subscription", 430, False)


def test_a_failed_sync_leaves_the_choice(app):
    page, sent = app("/settings/reminders", ON, extra=_signed())
    page.evaluate(CONNECT, False)
    _press(page, EVERYWHERE)
    page.get_by_text("변경하지 못했습니다. 다시 시도해 주세요.").first.wait_for()
    assert (_picked(page), sent) == ("이 기기만", [])


TOGETHER = {**ON, "group": GROUP, "owner": ACCOUNT}


def test_opening_the_screen_brings_what_another_device_changed(app):
    page, sent = app("/settings/reminders", TOGETHER, extra=_signed(_shared()), answers={"POST check": (200, {"key": KEY, "rev": 9, "items": THEIRS})})
    page.get_by_text("다음 알림은 오늘 오후 6:20 저녁기도입니다.").wait_for()
    assert sent == [("POST check", {"endpoint": ON["endpoint"], "token": "T", "tz": "Asia/Seoul", "group": _id()})]


def test_shared_times_are_changed_only_while_notices_are_on(app):
    """꺼진 기기는 서버의 시간표를 읽지 못한다. 켜면 불러온다."""
    page, _ = app("/settings/reminders", {**OFF, "group": GROUP, "owner": ACCOUNT}, extra=_signed(_shared()),
                  answers={"PUT subscription": (200, {"token": "T", "rev": 7, "items": THEIRS})})
    page.get_by_text("알림을 켜면 변경할 수 있습니다.").wait_for()
    assert _switch(page, "아침기도 알림").is_disabled()
    _press(page, MASTER)
    page.get_by_text("다음 알림은 오늘 오후 6:20 저녁기도입니다.").wait_for()
    assert _switch(page, "아침기도 알림").is_enabled()


def test_signing_out_keeps_the_times_on_this_device(app):
    page, sent = app("/settings/reminders", TOGETHER, extra=_signed(_shared()), answers={"POST check": (200, {"key": KEY, "rev": 4, "items": ITEMS})})
    page.evaluate(CONNECT, True)
    page.evaluate(SIGN_OUT)
    page.wait_for_function("() => JSON.parse(localStorage.getItem('bible-reminders')).group === ''")
    page.get_by_text("이 기기에만 적용됩니다.").wait_for()
    assert (_picked(page), _switch(page, MASTER).is_checked(), sent[-1][0], sent[-1][1]["items"]) == ("이 기기만", True, "PUT subscription", ITEMS)
    assert "group" not in sent[-1][1]


def test_the_devices_are_not_changed_when_the_last_time_could_not_be_saved(app):
    """저장하지 못한 시각이 되돌아간 채로 바꾸면, 고른 것과 다른 시각을 모든 기기가 쓰게 된다."""
    page, sent = app("/settings/reminders", ON, extra=_signed(), answers={"PUT plan": (503, None)})
    page.evaluate(CONNECT, True)
    _open_row(page, "아침기도")
    page.clock.pause_at("2027-01-04T09:11:00+09:00")
    page.get_by_label("아침기도 시각").fill("07:10")
    _press(page, EVERYWHERE)
    page.get_by_text("저장하지 못했습니다. 다시 시도해 주세요.").first.wait_for()
    page.wait_for_function("() => !document.querySelector('.reminder-scope').disabled")
    assert (_picked(page), _names(sent), _stored(page).get("group", "")) == ("이 기기만", ["PUT plan"], "")
    _press(page, EVERYWHERE)   # 지난 실패가 다음 선택을 막지 않는다
    page.wait_for_function("() => localStorage.getItem('bible-reminder-group') !== null")
    assert _names(sent)[-1] == "PUT subscription"


def test_a_sync_error_is_not_a_sign_out(app):
    """동기화가 오류로 멈추면 상태 기계가 켜짐 표시를 "0"으로 바꾼다. 로그아웃한 것이 아니므로 다른 기기와 나누지 않는다."""
    page, sent = app("/settings/reminders", TOGETHER, extra=_signed(_shared()), answers={"POST check": (200, {"key": KEY, "rev": 9, "items": ITEMS})})
    page.wait_for_function("() => JSON.parse(localStorage.getItem('bible-reminders')).rev === 9")
    page.evaluate("""async () => { localStorage.setItem('bible-drive-sync', '0'); window.driveSync.isAuthenticated = () => false;
      window.driveSync.getStatus = () => 'ERROR'; window.rebuildDriveSyncSection(); await navigator.locks.request('bible-reminders', () => {}); }""")
    assert (_stored(page)["group"], _picked(page), [name for name, _ in sent]) == (GROUP, "모든 기기", ["POST check"])


@pytest.mark.parametrize("scheme", ["light", "dark"])
@pytest.mark.parametrize("step", ["connect", "applied"])
def test_a11y_scope(app, scheme, step):
    page, _ = app("/settings/reminders", ON, width=320, color_scheme=scheme, reduced_motion="reduce", extra=_signed(_shared()) if step == "applied" else "",
                  answers={"PUT subscription": (200, {"token": "T", "rev": 7, "items": THEIRS})})
    if step == "applied":
        page.evaluate(CONNECT, True)
    _press(page, EVERYWHERE)
    (page.locator(".reminder-scope .profile-connect-btn") if step == "connect" else _undo_note(page)).wait_for()
    assert page.evaluate("() => document.documentElement.scrollWidth <= innerWidth")
    v = _violations(page)
    assert not v, f"{len(v)} violation(s):\n{_fmt(v)}"


# ── 메뉴와 큰 화면 ──


def test_the_menu_opens_the_screen_and_back_reopens_the_menu(app):
    page, _ = app("/", ON)
    page.locator("#app .profile-btn").click()
    # 종은 켜고 끄는 단추이고 이 줄은 시각을 정하는 화면을 연다. 같은 그림이면 같은 것으로 읽힌다
    assert page.locator("#profile-menu a[href='/settings/reminders'] path").get_attribute("d") == page.evaluate("() => window.appHelpers.ICON_PATHS.alarm")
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
