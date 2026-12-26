"""E2E: 가까운 성당 찾기의 지도(ADR-111 §4, §5, 설계 church-finder.md §4.4-§4.6, §9.4).

지도를 넣는 모듈(`js/app/church-map.js`)은 찾기 화면에 아직 잇지 않았다(목록 PR이 머지된 뒤 잇는다, #960). 그래서 앱의 문서를 연 뒤
그 모듈을 import해 화면 위의 빈 자리에 지도를 넣는다. 앱의 CSP 아래에서 돌므로 프레임과 CSP의 규칙도 함께 본다.

네이버의 스크립트는 `route`로 가로채 작은 가짜(`FAKE_MAPS`)를 준다. `localhost`는 네이버 Application에 등록하지 않아 진짜 스크립트로는
인증이 실패한다. 진짜 지도는 dev.anglican.kr에서 사람이 확인한다. 가짜는 진짜 스크립트처럼 실행이 끝날 때 `naver.maps`를 내놓고, 지도를
만든 뒤에 인증 실패를 알리며, 로고를 `style` 속성이 든 HTML 문자열로 그린다(지도 문서의 CSP가 `style` 속성을 허용하는지 본다).
"""

import functools
import json
import http.server
import importlib.util
import pathlib
import re
import threading
import urllib.parse

import pytest

from .conftest import BASE_URL, CLEAR_APP_STORAGE, IPHONE_UA, MOBILE_VIEWPORT, wait_app_ready

NAVER = re.compile(r"^https?://([a-z0-9-]+\.)*(naver\.com|naver\.net|pstatic\.net|navercorp\.com)/")
MAPS_JS = re.compile(r"^https://oapi\.map\.naver\.com/openapi/v3/maps\.js")
FRAME = "iframe.church-map-frame"
# 네이버 Maps의 Client ID는 비공개 데이터 저장소의 파일에 있다(공개 저장소에 두지 않는다). 시험은 지어낸 값으로 그 파일에 답한다.
MAP_CONFIG = re.compile(r"/data/lectionary/map-config\.json$")
FAKE_CLIENT_ID = "e2efakeid"

CHURCHES = [
    {"church_id": "aaaaaa", "name": "가람성당", "lat": 37.5665, "lng": 126.978, "tel": "02-000-0000"},
    {"church_id": "bbbbbb", "name": "나루성당", "lat": 35.1796, "lng": 129.0756},
    {"church_id": "cccccc", "name": "다솜성당", "lat": 36.3504, "lng": 127.3845},
    {"church_id": "dddddd", "name": "주소 없는 성당"},
]

# 가짜 naver.maps. 지도 칸에 점을 위도와 경도에 비례해 둔다. 시험이 지도 문서 안에서 부르는 손잡이는 `__fake`에 있다.
FAKE_MAPS = r"""
(() => {
  const listeners = new Map();
  const on = (t, n, f) => { const k = listeners.get(t) || {}; (k[n] = k[n] || []).push(f); listeners.set(t, k); };
  const fire = (t, n) => ((listeners.get(t) || {})[n] || []).forEach((f) => f({}));
  class LatLng { constructor(a, b) { this._a = a; this._b = b; } lat() { return this._a; } lng() { return this._b; } }
  class LatLngBounds {
    constructor(sw, ne) { this.s = sw.lat(); this.w = sw.lng(); this.n = ne.lat(); this.e = ne.lng(); }
    extend(p) { this.s = Math.min(this.s, p.lat()); this.n = Math.max(this.n, p.lat()); this.w = Math.min(this.w, p.lng()); this.e = Math.max(this.e, p.lng()); }
  }
  class Size { constructor(w, h) { this.width = w; this.height = h; } }
  class Point { constructor(x, y) { this.x = x; this.y = y; } }
  let view = { s: 33, w: 124.5, n: 38.7, e: 130 };
  const markers = [];
  class NMap {
    constructor(id, opts) {
      this.el = document.getElementById(id);
      this.el.classList.add("fake-map");
      if (opts.bounds) view = { s: opts.bounds.s, w: opts.bounds.w, n: opts.bounds.n, e: opts.bounds.e };
      this.zoom = 7;
      // 로고는 pstatic.net의 그림이라 추적 방지가 막으면 오지 않는다.
      if (!window.__fakeBackgroundBlocked) this.el.insertAdjacentHTML("beforeend",
        '<div class="fake-logo" style="position:absolute;left:8px;bottom:8px;font:700 12px sans-serif;color:#03c75a">NAVER</div>');
      window.__fake.map = this;
      // 진짜 스크립트처럼, 스타일 메타데이터가 있으면 만들 때 바로 초기화되어 있다(isReady). 추적 방지가 막은 때는 오지 않는다.
      this.isReady = !window.__fakeBackgroundBlocked;
      window.__fake.controls = { logo: opts.logoControlOptions?.position, data: opts.mapDataControlOptions?.position, scale: opts.scaleControl };
      // 진짜 스크립트는 지도를 만들 때 인증을 요청하고, 거절되면 그 뒤에 navermap_authFailure를 부른다.
      if (window.__fakeAuthFails) setTimeout(() => window.navermap_authFailure && window.navermap_authFailure(), 50);
    }
    place(m) {
      const r = this.el.getBoundingClientRect();
      const x = (m.pos.lng() - view.w) / (view.e - view.w) * r.width;
      const y = (view.n - m.pos.lat()) / (view.n - view.s) * r.height;
      m.box.style.left = (x - m.icon.anchor.x) + "px";
      m.box.style.top = (y - m.icon.anchor.y) + "px";
    }
    redraw() { markers.forEach((m) => m.map && this.place(m)); }
    getZoom() { return this.zoom; }
    setZoom(z) { this.zoom = z; fire(this, "zoom_changed"); }
    getCenter() { return new LatLng((view.n + view.s) / 2, (view.e + view.w) / 2); }
    setCenter(p) { this.centerOn(p); }
    panTo(p) { this.centerOn(p); }
    centerOn(p) {
      const h = (view.n - view.s) / 2, w = (view.e - view.w) / 2;
      view = { s: p.lat() - h, n: p.lat() + h, w: p.lng() - w, e: p.lng() + w };
      window.__fake.moves.push(["center", p.lat(), p.lng()]);
      this.redraw(); setTimeout(() => fire(this, "idle"));
    }
    fitBounds(b) {
      const pad = 0.05;
      view = { s: b.s - pad, n: b.n + pad, w: b.w - pad, e: b.e + pad };
      window.__fake.moves.push(["fit", b.s, b.w, b.n, b.e]);
      this.redraw(); setTimeout(() => fire(this, "idle"));
    }
  }
  class Marker {
    constructor(o) {
      this.pos = o.position; this.map = o.map; this.box = document.createElement("div");
      this.box.className = "fake-marker"; this.box.style.position = "absolute";
      this.box.addEventListener("click", () => fire(this, "click"));
      this.setIcon(o.icon); this.setZIndex(o.zIndex || 0);
      this.map.el.appendChild(this.box); markers.push(this); this.map.place(this);
    }
    setIcon(icon) { this.icon = icon; this.box.replaceChildren(icon.content); if (this.map && this.map.el) this.map.place(this); }
    setZIndex(z) { this.box.style.zIndex = String(z); }
    setMap(m) { if (!m) { this.box.remove(); this.map = null; } }
  }
  window.__fake = {
    moves: [],
    // 막혔던 배경이 뒤늦게 온 것처럼: 초기화하고 init을 알린다.
    loadBackground() { const m = window.__fake.map; m.isReady = true; fire(m, "init"); },
    // 사용자가 지도를 확대하거나 줄인 것처럼: 확대 단계를 바꾸고 zoom_changed, idle의 차례로 알린다.
    zoomTo(z) { const m = window.__fake.map; m.zoom = z; fire(m, "zoom_changed"); fire(m, "idle"); },
    // 사용자가 지도를 끌어 옮긴 것처럼: 가운데를 옮기고 dragend, idle의 차례로 알린다.
    drag(lat, lng) { const m = window.__fake.map; const h = (view.n - view.s) / 2, w = (view.e - view.w) / 2;
      view = { s: lat - h, n: lat + h, w: lng - w, e: lng + w }; m.redraw(); fire(m, "dragend"); fire(m, "idle"); },
  };
  window.naver = { maps: { LatLng, LatLngBounds, Size, Point, Map: NMap, Marker, Event: { addListener: on },
    Position: { BOTTOM_LEFT: "bottom-left", BOTTOM_RIGHT: "bottom-right" } } };
})();
"""

FAKE_AUTH_FAILURE = "window.__fakeAuthFails = true;\n" + FAKE_MAPS
# 브라우저의 추적 방지가 pstatic.net을 막아 스타일 메타데이터와 지도 조각이 오지 않는 때: 점은 그려지고 지도는 초기화되지 않는다.
FAKE_BACKGROUND_BLOCKED = "window.__fakeBackgroundBlocked = true;\n" + FAKE_MAPS
BACKGROUND_NOTE = ".church-map-background-note"
# 스크립트는 왔지만 naver.maps를 내놓지 않았다(네이버 쪽 오류).
FAKE_BROKEN = "/* no naver.maps */"

MOUNT = """async ({ churches, share, timeoutMs, opened = false, selected = null, view = null, searchHere = false }) => {
  const m = await import('/js/app/church-map.js');
  window.__picked = []; window.__moved = []; window.__located = 0; window.__searchHere = []; window.__openedMap = 0;
  let slot = document.getElementById('e2e-map-slot');
  if (!slot) {
    slot = document.createElement('div');
    slot.id = 'e2e-map-slot';
    Object.assign(slot.style, { position: 'fixed', top: '0', left: '0', right: '0', zIndex: '99999', padding: '12px', background: '#fff' });
    document.body.appendChild(slot);
  }
  window.__map?.destroy();
  window.__map = m.mountChurchMap(slot, {
    churches, shareUserLocation: share ?? undefined, timeoutMs, opened, selected, view, searchHere,
    onPick: (id) => window.__picked.push(id),
    onMove: (v) => window.__moved.push(v),
    onLocate: () => { window.__located++; },
    onSearchHere: (v) => window.__searchHere.push(v),
    onOpenMap: () => { window.__openedMap++; },
  });
  return window.__map.state();
}"""

STATE = "() => window.__map.state()"


@pytest.fixture
def phone(browser):
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.route(MAP_CONFIG, lambda route: route.fulfill(status=200, content_type="application/json",
                                                      body=json.dumps({"naver_maps_client_id": FAKE_CLIENT_ID})))
    yield ctx
    ctx.close()


def _naver_log(ctx):
    """이 컨텍스트에서 네이버로 가는 요청(가로챈 것 포함)의 주소."""
    seen = []
    ctx.on("request", lambda req: seen.append(req.url) if NAVER.match(req.url) else None)
    return seen


def _serve_fake(ctx, body=FAKE_MAPS):
    ctx.route(MAPS_JS, lambda route: route.fulfill(status=200, content_type="text/javascript", body=body))


def _open(ctx, *, share=None, timeout_ms=8000, opened=False, **mount):
    page = ctx.new_page()
    page.goto(f"{BASE_URL}/settings")
    wait_app_ready(page)
    state = page.evaluate(MOUNT, {"churches": CHURCHES, "share": share, "timeoutMs": timeout_ms, "opened": opened, **mount})
    return page, state


def _map_frame(page):
    page.wait_for_selector(FRAME, state="attached")
    frame = page.frame_locator(FRAME)
    return frame, next(f for f in page.frames if f.url.endswith("/js/map/map.html"))


def _wait_state(page, state):
    page.wait_for_function(f"() => window.__map && window.__map.state() === '{state}'")


def test_nothing_goes_to_naver_before_the_user_opens_the_map(phone):
    seen = _naver_log(phone)
    _serve_fake(phone)
    page, state = _open(phone)
    assert state == "gate"
    gate = page.locator(".church-map-gate")
    assert gate.is_visible()
    assert "지도는 네이버가 제공합니다" in gate.inner_text()
    page.wait_for_timeout(300)
    assert seen == [], seen
    assert page.locator(FRAME).count() == 0

    page.click(".church-map-open")
    _wait_state(page, "ready")
    # 데이터의 파일에서 읽은 Client ID로 스크립트를 부른다.
    assert [u for u in seen if MAPS_JS.match(u)] == [f"https://oapi.map.naver.com/openapi/v3/maps.js?ncpKeyId={FAKE_CLIENT_ID}"]
    # 지도 문서의 주소에는 쿼리와 조각이 없고(인증 요청에 실린다), 프레임은 sandbox로 출처가 없다.
    frame_el = page.locator(FRAME)
    assert frame_el.get_attribute("src") == "/js/map/map.html"
    assert frame_el.get_attribute("sandbox") == "allow-scripts allow-popups allow-popups-to-escape-sandbox"
    assert frame_el.get_attribute("title") == "성당 위치 지도"
    assert frame_el.is_visible()
    assert not page.locator(".church-map-gate").is_visible()


def test_map_draws_the_churches_and_reports_the_pressed_dot(phone):
    _serve_fake(phone)
    page, _ = _open(phone)
    page.click(".church-map-open")
    _wait_state(page, "ready")
    frame, f = _map_frame(page)
    # 좌표가 있는 교회만 점이 된다.
    assert frame.locator(".church-dot").count() == 3
    assert frame.locator(".church-dot[title='나루성당']").count() == 1
    # 지도 문서의 CSP가 style 속성을 허용해 네이버의 로고가 제자리에 그려진다.
    assert f.evaluate("getComputedStyle(document.querySelector('.fake-logo')).position") == "absolute"
    frame.locator(".church-dot[title='나루성당']").click()
    page.wait_for_function("() => window.__picked.length === 1")
    assert page.evaluate("window.__picked") == ["bbbbbb"]


def test_list_selection_marks_the_dot_and_moving_the_map_is_reported(phone):
    _serve_fake(phone)
    page, _ = _open(phone)
    page.click(".church-map-open")
    _wait_state(page, "ready")
    frame, f = _map_frame(page)
    page.evaluate("window.__map.select('cccccc')")
    frame.locator(".church-dot.is-selected[title='다솜성당']").wait_for()
    assert frame.locator(".church-dot.is-selected").count() == 1
    # 지도가 스스로 옮긴 것(고른 교회로 가기)은 알리지 않고, 사용자가 옮긴 것만 알린다.
    page.wait_for_timeout(200)
    assert page.evaluate("window.__moved") == []
    f.evaluate("window.__fake.drag(35.0, 128.0)")
    page.wait_for_function("() => window.__moved.length === 1")
    moved = page.evaluate("window.__moved[0]")
    assert moved["center"] == {"lat": 35.0, "lng": 128.0}
    assert isinstance(moved["zoom"], int)


def test_location_is_not_passed_when_sharing_is_off(phone):
    _serve_fake(phone)
    page, _ = _open(phone, share=False)
    page.click(".church-map-open")
    _wait_state(page, "ready")
    frame, f = _map_frame(page)
    page.evaluate("window.__map.showNearby({ position: { lat: 37.51, lng: 127.01 }, nearestIds: ['aaaaaa', 'cccccc'] })")
    f.wait_for_function("() => window.__fake.moves.some((m) => m[0] === 'fit')")
    moves = f.evaluate("window.__fake.moves")
    # 가까운 교회 둘이 보이게 옮길 뿐, 내 위치의 좌표는 지도 문서에 오지 않는다.
    assert ["fit", 36.3504, 126.978, 37.5665, 127.3845] in moves
    assert not any(37.51 in m for m in moves)
    assert frame.locator(".me-dot").count() == 0


def test_after_consent_the_location_is_drawn_inside_the_map_document(phone):
    """기본값: 동의한 뒤 찾기 화면이 showNearby를 부르면 지도가 내 위치로 옮겨 가고 표시를 그린다(와이어프레임)."""
    _serve_fake(phone)
    page, _ = _open(phone)
    page.click(".church-map-open")
    _wait_state(page, "ready")
    frame, f = _map_frame(page)
    page.evaluate("window.__map.showNearby({ position: { lat: 37.51, lng: 127.01 }, nearestIds: ['aaaaaa'] })")
    frame.locator(".me-dot").wait_for()
    assert ["center", 37.51, 127.01] in f.evaluate("window.__fake.moves")
    # 전국의 축척이 아니라 내 둘레가 보이게 확대한다.
    assert f.evaluate("window.__fake.map.getZoom()") >= 14


def test_round_locate_button_and_search_here(phone):
    """지도 위의 둥근 「위치 찾기」는 찾기 화면에 알리고, 지도를 옮기면 「이 지도에서 다시 찾기」가 나타난다(와이어프레임 2026-12-18)."""
    _serve_fake(phone)
    page, _ = _open(phone)
    assert not page.locator(".church-map-locate").is_visible(), "지도가 보이기 전에는 없다"
    page.click(".church-map-open")
    _wait_state(page, "ready")
    locate = page.locator(".church-map-locate")
    assert locate.get_attribute("aria-label") == "위치 찾기"
    # 오른쪽 아래의 단추가 가리지 않게 네이버의 로고와 저작권 표시는 왼쪽 아래, 축척은 끈다.
    _, f0 = _map_frame(page)
    assert f0.evaluate("window.__fake.controls") == {"logo": "bottom-left", "data": "bottom-left", "scale": False}
    locate.click()
    assert page.evaluate("window.__located") == 1
    here = page.locator(".church-map-search-here")
    assert not here.is_visible()
    _, f = _map_frame(page)
    f.evaluate("window.__fake.drag(35.5, 128.5)")
    here.wait_for(state="visible")
    assert here.inner_text() == "이 지도에서 다시 찾기"
    here.focus()
    page.keyboard.press("Enter")
    assert page.evaluate("window.__searchHere.map((v) => v.center)") == [{"lat": 35.5, "lng": 128.5}]
    assert not here.is_visible()
    # 사라진 단추 대신 지도에 포커스가 남는다.
    assert page.evaluate("document.activeElement.classList.contains('church-map-frame')")


def test_search_here_option_shows_the_button_only_for_a_map_without_a_church(phone):
    """`searchHere`로 다시 연 지도: 고른 성당이 없으면 「이 지도에서 다시 찾기」가 보이고 누르면 넘긴 자리를 알린다. 고른 성당을 보이는
    지도에는 보이지 않는다(그 자리는 사용자가 보던 자리가 아니다). 자리는 지어낸 것이다."""
    _serve_fake(phone)
    view = {"center": {"lat": 36.1, "lng": 127.2}, "zoom": 12}
    page, _ = _open(phone, opened=True, view=view, searchHere=True)
    _wait_state(page, "ready")
    here = page.locator(".church-map-search-here")
    assert here.is_visible()
    here.click()
    assert page.evaluate("window.__searchHere") == [view]
    page.evaluate(MOUNT, {"churches": CHURCHES, "share": None, "timeoutMs": 8000, "opened": True,
                          "selected": "bbbbbb", "view": view, "searchHere": True})
    _wait_state(page, "ready")
    assert not page.locator(".church-map-search-here").is_visible()


def test_a_device_that_opened_the_map_before_loads_it_at_once(phone):
    """「지도 보기」를 누르면 찾기 화면에 알리고(기기에 기억한다), 기억한 기기는 안내 없이 바로 불러온다."""
    _serve_fake(phone)
    page, _ = _open(phone)
    page.click(".church-map-open")
    assert page.evaluate("window.__openedMap") == 1
    page.reload()
    wait_app_ready(page)
    assert page.evaluate(MOUNT, {"churches": CHURCHES, "share": None, "timeoutMs": 8000, "opened": True}) == "loading"
    _wait_state(page, "ready")
    assert page.evaluate("window.__openedMap") == 0


def test_auth_failure_shows_a_notice_in_place_of_the_map(phone):
    seen = _naver_log(phone)
    _serve_fake(phone, FAKE_AUTH_FAILURE)
    page, _ = _open(phone)
    page.click(".church-map-open")
    _wait_state(page, "unavailable")
    status = page.locator(".church-map-status")
    assert status.inner_text().startswith("지금은 지도를 쓸 수 없습니다.")
    assert not page.locator(".church-map-retry").is_visible()
    # 거절된 지도는 멈추고, 이 실행 안에서는 다시 묻지 않는다.
    assert page.locator(FRAME).count() == 0
    asked = len([u for u in seen if MAPS_JS.match(u)])
    assert page.evaluate(MOUNT, {"churches": CHURCHES, "share": None, "timeoutMs": 8000}) == "unavailable"
    page.wait_for_timeout(300)
    assert len([u for u in seen if MAPS_JS.match(u)]) == asked


def test_without_the_client_id_nothing_goes_to_naver(phone):
    """데이터의 파일이 없으면(배포 전, 로컬) 지도 자리에 안내를 두고 네이버에는 아무것도 묻지 않는다."""
    seen = _naver_log(phone)
    phone.route(MAP_CONFIG, lambda route: route.fulfill(status=404, body="not found"))
    _serve_fake(phone)
    page, _ = _open(phone)
    page.click(".church-map-open")
    _wait_state(page, "unavailable")
    assert page.locator(".church-map-status-text").inner_text().startswith("지금은 지도를 쓸 수 없습니다.")
    assert page.locator(FRAME).count() == 0
    assert seen == []


def test_a_failed_read_of_the_client_id_offers_a_retry(phone):
    phone.route(MAP_CONFIG, lambda route: route.abort())
    _serve_fake(phone)
    page, _ = _open(phone)
    page.click(".church-map-open")
    _wait_state(page, "failed")
    phone.unroute(MAP_CONFIG)
    phone.route(MAP_CONFIG, lambda route: route.fulfill(status=200, content_type="application/json",
                                                        body=json.dumps({"naver_maps_client_id": FAKE_CLIENT_ID})))
    page.click(".church-map-retry")
    _wait_state(page, "ready")


def test_script_failure_and_timeout_offer_a_retry(phone):
    phone.route(MAPS_JS, lambda route: route.abort())
    page, _ = _open(phone)
    page.click(".church-map-open")
    _wait_state(page, "failed")
    assert page.locator(".church-map-status-text").inner_text() == "지도를 불러오지 못했습니다. 목록에서 성당을 찾을 수 있습니다."
    # 다시 시도하면 새 프레임으로 처음부터 불러온다.
    phone.unroute(MAPS_JS)
    _serve_fake(phone)
    page.click(".church-map-retry")
    _wait_state(page, "ready")
    assert page.locator(FRAME).count() == 1


def test_a_script_without_naver_maps_fails_at_once(phone):
    _serve_fake(phone, FAKE_BROKEN)
    page, _ = _open(phone)
    page.click(".church-map-open")
    _wait_state(page, "failed")
    assert page.locator(".church-map-retry").is_visible()


def test_a_script_that_never_arrives_times_out(phone):
    held = []
    phone.route(MAPS_JS, lambda route: held.append(route))   # never answered: the request stays open
    page, _ = _open(phone, timeout_ms=1200)
    page.click(".church-map-open")
    _wait_state(page, "failed")
    assert held, "the script was requested"
    assert page.locator(".church-map-retry").is_visible()
    # 늦게 온 지도가 실패의 안내 뒤에서 지역을 받지 않게 프레임을 멈춘다.
    assert page.locator(FRAME).count() == 0
    # 누른 단추가 사라져도 포커스는 지도 자리에 남는다.
    assert page.evaluate("document.querySelector('.church-map').contains(document.activeElement)")


def test_closing_the_map_while_it_loads_leaves_nothing_behind(phone):
    held = []
    phone.route(MAPS_JS, lambda route: held.append(route))
    page, _ = _open(phone)
    page.click(".church-map-open")
    page.wait_for_selector(FRAME, state="attached")
    page.evaluate("window.__map.destroy()")
    assert page.locator(".church-map").count() == 0
    assert page.locator(FRAME).count() == 0


def test_offline_shows_a_notice_and_loads_when_back_online(phone):
    seen = _naver_log(phone)
    _serve_fake(phone)
    page, _ = _open(phone)
    phone.set_offline(True)
    page.click(".church-map-open")
    _wait_state(page, "offline")
    assert page.locator(".church-map-status-text").inner_text().startswith("인터넷에 연결하면 지도를 볼 수 있습니다.")
    assert page.locator(FRAME).count() == 0
    assert seen == []
    phone.set_offline(False)
    _wait_state(page, "ready")


def test_opening_once_skips_the_gate_for_the_rest_of_the_run(phone):
    _serve_fake(phone)
    page, _ = _open(phone)
    page.click(".church-map-open")
    _wait_state(page, "ready")
    state = page.evaluate(MOUNT, {"churches": CHURCHES, "share": None, "timeoutMs": 8000})
    assert state == "loading"
    _wait_state(page, "ready")
    # 새로 고치면(앱을 새로 열면) 다시 묻는다. 저장하지 않는다.
    page.reload()
    wait_app_ready(page)
    assert page.evaluate(MOUNT, {"churches": CHURCHES, "share": None, "timeoutMs": 8000}) == "gate"


def test_map_document_cannot_read_the_app_storage(phone):
    _serve_fake(phone)
    page, _ = _open(phone)
    page.evaluate("localStorage.setItem('e2e-secret', '1')")
    page.click(".church-map-open")
    _wait_state(page, "ready")
    _, f = _map_frame(page)
    assert f.evaluate("() => { try { return String(localStorage.getItem('e2e-secret')); } catch (e) { return e.name; } }") == "SecurityError"
    assert f.evaluate("() => { try { return String(parent.document.title); } catch (e) { return e.name; } }") == "SecurityError"
    assert f.evaluate("location.origin") == BASE_URL


def test_app_document_csp_blocks_naver_scripts(phone):
    """네이버의 호스트는 지도 문서의 CSP에만 있다. 앱의 문서에서 네이버의 스크립트를 넣으면 CSP가 요청 전에 막는다."""
    reached = []
    phone.route(NAVER, lambda route: (reached.append(route.request.url), route.abort()))
    page, _ = _open(phone)
    blocked = page.evaluate("""() => new Promise((done) => {
      document.addEventListener('securitypolicyviolation', (e) => done(e.violatedDirective + ' ' + e.blockedURI), { once: true });
      const s = document.createElement('script');
      s.src = 'https://oapi.map.naver.com/openapi/v3/maps.js?probe=app';
      document.head.appendChild(s);
    })""")
    directive, _, blocked_uri = blocked.partition(" ")
    assert directive.startswith("script-src"), blocked
    assert urllib.parse.urlparse(blocked_uri).hostname == "oapi.map.naver.com", blocked
    page.wait_for_timeout(300)
    assert reached == []


@pytest.fixture
def xfo_server():
    """운영 서버처럼 모든 응답에 `X-Frame-Options: SAMEORIGIN`을 보내는 로컬 서버(서버 저장소 security-headers). `route`로 머리글을
    붙이면 Chromium이 가로챈 문서를 다른 주소 공간으로 보아(사설망 접근 규칙) 그 문서의 하위 요청을 막으므로, 머리글을 실제로 보낸다."""
    root = pathlib.Path(__file__).resolve().parents[2]
    if not (root / "js" / "map" / "map.html").exists():
        pytest.skip("저장소 밖에 복사한 시험이다. 앱의 파일이 두 단계 위에 없다")
    spec = importlib.util.spec_from_file_location("serve", root / "scripts" / "serve.py")
    serve = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(serve)

    class Handler(serve.SPAHandler):
        def end_headers(self):
            self.send_header("X-Frame-Options", "SAMEORIGIN")
            super().end_headers()

        def log_message(self, *args):
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Handler, directory=str(root)))
    threading.Thread(target=server.serve_forever, daemon=True).start()
    yield f"http://localhost:{server.server_address[1]}"
    server.shutdown()


def test_map_document_loads_under_x_frame_options_sameorigin(phone, xfo_server):
    """출처가 없는 sandbox 프레임이어도 부모가 지도 문서와 같은 출처라 `X-Frame-Options: SAMEORIGIN`에 막히지 않는다(Chromium)."""
    _serve_fake(phone)
    page = phone.new_page()
    response = page.goto(f"{xfo_server}/settings")
    assert response.headers.get("x-frame-options") == "SAMEORIGIN"
    wait_app_ready(page)
    page.evaluate(MOUNT, {"churches": CHURCHES, "share": None, "timeoutMs": 8000})
    page.click(".church-map-open")
    _wait_state(page, "ready")


def test_map_document_alone_loads_nothing_from_naver(phone):
    """지도 문서를 직접 열면(부모가 없다) 앱의 INIT이 오지 않으므로 네이버의 스크립트를 부르지 않는다."""
    seen = _naver_log(phone)
    page = phone.new_page()
    page.goto(f"{BASE_URL}/js/map/map.html")
    page.wait_for_timeout(500)
    assert seen == []


# ── 찾기 화면에 이은 모습(지도 PR #1248이 목록 PR #1246의 이음새 `setChurchMap`에 잇는다, 설계 §4.5) ──────────────────────
# 찾기 화면의 시험 준비(지어낸 성당 13곳, 좌표가 있는 곳 11, 위치 권한과 가짜 좌표)를 그대로 쓰고, 네이버의 스크립트와 Client ID의 파일만
# 가짜로 답한다.

def _finder(browser, size=None, maps=FAKE_MAPS):
    from . import test_church_finder as finder
    ctx = finder._context(browser, size=size)
    ctx.route(MAP_CONFIG, lambda route: route.fulfill(status=200, content_type="application/json",
                                                      body=json.dumps({"naver_maps_client_id": FAKE_CLIENT_ID})))
    _serve_fake(ctx, maps)
    return finder, ctx


def test_finder_on_the_phone_runs_the_wireframe_flow_with_the_real_map(browser):
    """와이어프레임(2026-12-17, 12-18)의 휴대폰 흐름: 처음 한 번의 안내와 「지도 보기」(기기에 기억), 둥근 「위치 찾기」와 가운데의 동의, 동의한
    뒤 지도가 내 위치로 옮겨 가 표시, 지도를 옮기면 「이 지도에서 다시 찾기」, 점을 누르면 성당 화면, 돌아오면 안내 없이 지도가 먼저."""
    finder, ctx = _finder(browser)
    seen = _naver_log(ctx)
    page = ctx.new_page()
    finder._open(page)
    page.wait_for_selector(".church-map-slot .church-map-gate")
    assert seen == [], "「지도 보기」를 누르기 전에는 네이버로 가는 요청이 없다"
    page.click(".church-map-open")
    page.wait_for_selector(".church-map[data-state='ready']")
    assert page.evaluate("localStorage.getItem('bible-church-map-open')") == "1"
    frame, f = _map_frame(page)
    assert frame.locator(".church-dot").count() == 11, "좌표가 없는 성당은 점이 없다"
    # 지도 위의 둥근 「위치 찾기」는 찾기 화면의 동의 모달부터 연다
    assert finder._geo_calls(page) == 0
    page.click(".church-map-locate")
    page.wait_for_selector(f"{finder.CONSENT}:not([hidden])")
    assert finder._geo_calls(page) == 0
    page.click(f"{finder.CONSENT} .confirm-btn--fill")
    frame.locator(".me-dot").wait_for()
    here = finder.HERE
    assert ["center", here["latitude"], here["longitude"]] in f.evaluate("window.__fake.moves")
    assert f.evaluate("window.__fake.map.getZoom()") >= 14
    # 지도를 옮기면 「이 지도에서 다시 찾기」가 나타나고, 누르면 지도의 가운데에서 가까운 순으로 목록을 다시 늘어놓는다
    f.evaluate("window.__fake.drag(35.17, 129.07)")
    page.click(".church-map-search-here")
    page.wait_for_function("document.querySelector('.church-locate-title')?.textContent === '지도의 가운데에서 가까운 순'")
    # 내 위치의 점은 누름을 받지 않는다(가까운 성당의 점을 덮어도 그 점을 누를 수 있게): 그 자리의 요소는 내 위치의 점이 아니다
    hit = f.evaluate("""() => { const r = document.querySelector('.me-dot').getBoundingClientRect();
      const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return e && (e.classList.contains('me-dot') || !!e.querySelector(':scope > .me-dot')); }""")
    assert hit is False
    # 점을 누르면 그 성당의 화면이다(휴대폰)
    page.evaluate("window.scrollTo(0, 0)")
    f.evaluate("window.__fake.map.centerOn(new naver.maps.LatLng(35.158, 129.06))")
    frame.locator(".church-dot[title='바다성당']").click()
    page.wait_for_selector(".church-card")
    assert page.locator("#page-title").inner_text().strip() == "바다성당"
    # 찾기 화면으로 돌아오면 그 기기는 안내 없이 지도를 바로 연다
    page.go_back()
    page.wait_for_selector(".church-map-slot .church-map")
    assert page.locator(".church-map-gate").is_hidden()
    page.wait_for_selector(".church-map[data-state='ready']")
    ctx.close()


def test_finder_on_the_large_layout_marks_the_row_pressed(browser):
    """큰 화면: 왼쪽에 목록, 오른쪽 위에 지도, 그 아래에 고른 성당. 줄을 누르면 지도에도 그 성당이 표시된다."""
    finder, ctx = _finder(browser, size={"width": 1280, "height": 800})
    page = ctx.new_page()
    finder._open(page)
    page.wait_for_selector(".church-detail-col .church-map-slot .church-map-gate")
    page.click(".church-map-open")
    page.wait_for_selector(".church-map[data-state='ready']")
    frame, _ = _map_frame(page)
    page.click(".church-row[data-church='tsthhh']")
    page.wait_for_selector(".church-detail-col .church-card")
    frame.locator(".church-dot.is-selected[title='바다성당']").wait_for()
    # 지도는 오른쪽 칸의 맨 위, 고른 성당은 그 아래
    map_box = page.locator(".church-detail-col .church-map").bounding_box()
    card_box = page.locator(".church-detail-col .church-card").bounding_box()
    assert map_box["y"] < card_box["y"]
    ctx.close()


def test_blocked_map_background_shows_a_note_under_the_map(browser):
    """브라우저의 추적 방지가 pstatic.net을 막으면 점만 그려지고 배경과 로고가 없다(사용자가 2026-12-26에 Edge에서 겪음). 지도를 만든 뒤 6초 안에
    배경이 오지 않으면 지도 바로 아래에 안내 한 줄이 뜨고, 점은 그대로 누를 수 있으며, 뒤늦게 오면 안내가 사라진다."""
    finder, ctx = _finder(browser, maps=FAKE_BACKGROUND_BLOCKED)
    page = ctx.new_page()
    finder._open(page)
    page.click(".church-map-open")
    page.wait_for_selector(".church-map[data-state='ready']")
    note = page.locator(BACKGROUND_NOTE)
    # 알림 영역은 처음부터 있고(글이 바뀔 때 화면 읽기 프로그램이 읽는다) 기다리는 동안에는 비어 자리를 차지하지 않는다
    assert note.count() == 1 and note.inner_text() == "" and note.bounding_box()["height"] == 0
    note.wait_for(state="visible", timeout=9000)
    assert note.inner_text() == "지도 배경을 불러오지 못했습니다. 브라우저의 추적 방지 설정이 네이버 지도를 막고 있을 수 있습니다."
    assert note.get_attribute("aria-live") == "polite"
    # 지도 상자 밖, 바로 아래다(지도 위의 것을 가리지 않는다)
    map_box = page.locator(".church-map").bounding_box()
    note_box = note.bounding_box()
    assert note_box["y"] >= map_box["y"] + map_box["height"] - 1
    frame, f = _map_frame(page)
    assert frame.locator(".church-dot").count() == 11
    page.evaluate("window.scrollTo(0, 0)")
    # 뒤늦게 배경이 오면 안내가 사라진다
    f.evaluate("window.__fake.loadBackground()")
    page.wait_for_function(f"document.querySelector('{BACKGROUND_NOTE}').textContent === ''")
    ctx.close()


def test_background_note_gives_way_to_the_failure_notice(browser):
    """인증이 실패해 지도를 멈추면 그 안내만 남는다(배경의 안내와 겹쳐 뜨지 않는다)."""
    finder, ctx = _finder(browser, maps=FAKE_BACKGROUND_BLOCKED)
    page = ctx.new_page()
    finder._open(page)
    page.click(".church-map-open")
    page.wait_for_selector(".church-map[data-state='ready']")
    page.locator(BACKGROUND_NOTE).wait_for(state="visible", timeout=9000)
    _, f = _map_frame(page)
    f.evaluate("window.navermap_authFailure()")
    page.wait_for_selector(".church-map[data-state='unavailable']")
    assert page.locator(BACKGROUND_NOTE).inner_text() == ""
    assert page.locator(".church-map-status-text").inner_text().startswith("지금은 지도를 쓸 수 없습니다.")
    ctx.close()


def test_church_screen_on_the_phone_shows_the_church_on_the_map(browser):
    """휴대폰에서 성당을 고르면 성당 화면의 위에 지도가 있고, 그 성당으로 옮겨 가 있다(사용자 지시 2026-12-27). 내 위치를 받은 뒤에도 그 성당이
    가운데다. 그 지도에서 다른 성당의 점을 누르면 같은 화면이 그 성당으로 바뀌고, ‹ 단추는 한 번에 찾기 화면으로 간다."""
    finder, ctx = _finder(browser)
    page = ctx.new_page()
    finder._open(page, "/")
    page.click(".home-church-btn")
    page.click(".church-map-open")
    page.wait_for_selector(".church-map[data-state='ready']")
    page.click(".church-map-locate")
    page.click(f"{finder.CONSENT} .confirm-btn--fill")
    page.wait_for_selector(".church-relocate")
    # 부산의 바다성당은 가까운 5곳 뒤에 있다
    while page.locator(".church-more").count():
        page.click(".church-more")
    row = page.locator(".church-row[data-church='tsthhh']")
    row.scroll_into_view_if_needed()
    page.wait_for_timeout(200)
    list_scroll = page.evaluate("window.scrollY")
    assert list_scroll > 0
    row.click()
    page.wait_for_selector(".church-card")
    page.wait_for_selector(".church-map[data-state='ready']")
    # 목록을 내려 보다 골라도 성당 화면은 맨 위에서 열려 지도가 다 보인다
    assert page.evaluate("window.scrollY") == 0
    frame, f = _map_frame(page)
    frame.locator(".church-dot.is-selected[title='바다성당']").wait_for()
    # 내 위치의 표시도 그리지만, 지도는 내 위치를 거치지 않고 고른 성당에 있다
    frame.locator(".me-dot").wait_for()
    assert not any(m[1] == finder.HERE["latitude"] for m in f.evaluate("window.__fake.moves"))
    church = next(c for c in json.loads(finder.FIXTURE)["churches"] if c["church_id"] == "tsthhh")
    finder._wait_until(f, f"window.__fake.moves.at(-1)?.[1] === {church['lat']} && window.__fake.moves.at(-1)[2] === {church['lng']}")
    assert f.evaluate("window.__fake.map.getZoom()") >= 15
    # 지도는 성당의 내용 위에 있고, 찾기 화면의 단추(「위치 찾기」, 「이 지도에서 다시 찾기」)는 없다
    assert page.locator(".church-map").bounding_box()["y"] < page.locator(".church-card").bounding_box()["y"]
    assert page.locator(".church-map-locate").is_hidden()
    f.evaluate("window.__fake.drag(35.0, 128.0)")
    page.wait_for_timeout(200)
    assert page.locator(".church-map-search-here").is_hidden()
    # 다른 점
    f.evaluate("window.__fake.map.centerOn(new naver.maps.LatLng(37.501, 127.025))")
    f.evaluate("[...document.querySelectorAll('.church-dot')].find((d) => d.title === '가람성당').closest('.fake-marker').click()")
    finder._wait_until(page, "document.querySelector('#page-title').innerText.trim() === '가람성당'")
    assert page.url == f"{BASE_URL}/churches/tstaaa"
    assert page.locator(".church-card").count() == 1
    assert "가람로 12" in page.locator(".church-card").inner_text()
    assert "가람성당" not in page.title()
    frame.locator(".church-dot.is-selected[title='가람성당']").wait_for()
    page.click("#page-title .title-back-btn")
    page.wait_for_selector(".church-list")
    assert page.url == f"{BASE_URL}/churches"
    finder._wait_until(page, f"Math.abs(window.scrollY - {list_scroll}) < 2")
    page.click("#page-title .title-back-btn")
    page.wait_for_selector("#app > .home")
    ctx.close()


def test_large_layout_opened_by_a_church_address_keeps_the_church_in_view(browser):
    """큰 화면에서 화면을 다시 그릴 때(창의 배치가 바뀔 때) 내 위치를 이미 받았어도 지도는 고른 성당에 있다."""
    finder, ctx = _finder(browser, size={"width": 1280, "height": 800})
    page = ctx.new_page()
    finder._open(page)
    page.click(".church-map-open")
    page.wait_for_selector(".church-map[data-state='ready']")
    page.click(".church-locate-btn")
    page.click(f"{finder.CONSENT} .confirm-btn--fill")
    page.wait_for_selector(".church-relocate")
    page.click(".church-row[data-church='tsthhh']")
    page.set_viewport_size({"width": 390, "height": 844})
    page.wait_for_selector(".church-view:not(.church-view--split) .church-map[data-state='ready']")
    page.set_viewport_size({"width": 1280, "height": 800})
    page.wait_for_selector(".church-view--split .church-map[data-state='ready']")
    frame, f = _map_frame(page)
    frame.locator(".church-dot.is-selected[title='바다성당']").wait_for()
    church = next(c for c in json.loads(finder.FIXTURE)["churches"] if c["church_id"] == "tsthhh")
    finder._wait_until(f, f"window.__fake.moves.at(-1)?.[1] === {church['lat']} && window.__fake.moves.at(-1)[2] === {church['lng']}")
    ctx.close()


def test_locating_after_a_church_shows_the_same_area_as_before(browser):
    """큰 화면에서 성당을 고르면 15단계로 다가가지만, 이어 내 위치를 찾으면 성당을 고르지 않았을 때처럼 14단계다(가까운 성당의 점이 화면 밖으로
    나가지 않게)."""
    finder, ctx = _finder(browser, size={"width": 1280, "height": 800})
    page = ctx.new_page()
    finder._open(page)
    page.click(".church-map-open")
    page.wait_for_selector(".church-map[data-state='ready']")
    frame, f = _map_frame(page)
    page.click(".church-row[data-church='tsthhh']")
    frame.locator(".church-dot.is-selected").wait_for()
    assert f.evaluate("window.__fake.map.getZoom()") == 15
    page.click(".church-locate-btn")
    page.click(f"{finder.CONSENT} .confirm-btn--fill")
    frame.locator(".me-dot").wait_for()
    assert f.evaluate("window.__fake.map.getZoom()") == 14
    ctx.close()


def test_failure_notice_on_the_church_screen_does_not_point_to_a_list(browser):
    """휴대폰의 성당 화면에는 목록이 없으므로, 지도를 받지 못했을 때의 안내가 목록을 가리키지 않는다. 찾기 화면에서는 가리킨다."""
    finder, ctx = _finder(browser, maps=FAKE_BROKEN)
    page = ctx.new_page()
    finder._open(page)
    page.click(".church-map-open")
    page.wait_for_selector(".church-map[data-state='failed']")
    text = page.locator(".church-map-status-text")
    assert text.inner_text() == "지도를 불러오지 못했습니다. 목록에서 성당을 찾을 수 있습니다."
    page.click(".church-row[data-church='tsthhh']")
    page.wait_for_selector(".church-card")
    page.wait_for_selector(".church-map[data-state='failed']")
    assert text.inner_text() == "지도를 불러오지 못했습니다."
    ctx.close()


def test_church_picked_while_locating_stays_in_view_on_the_large_layout(browser):
    """큰 화면에서 「위치 찾기」를 누르고 위치를 기다리는 동안 성당을 고르면, 위치가 온 뒤에도 지도는 그 성당에 있고 내 위치는 표시만 한다."""
    finder, ctx = _finder(browser, size={"width": 1280, "height": 800})
    ctx.add_init_script("""
    (() => { const geo = navigator.geolocation; const orig = geo.getCurrentPosition.bind(geo);
      geo.getCurrentPosition = (ok, fail, opts) => { window.__sendPosition = () => orig(ok, fail, opts); }; })();
    """)
    page = ctx.new_page()
    finder._open(page)
    page.click(".church-map-open")
    page.wait_for_selector(".church-map[data-state='ready']")
    frame, f = _map_frame(page)
    page.click(".church-locate-btn")
    page.click(f"{finder.CONSENT} .confirm-btn--fill")
    finder._wait_until(page, "!!window.__sendPosition")
    page.click(".church-row[data-church='tsthhh']")
    frame.locator(".church-dot.is-selected[title='바다성당']").wait_for()
    page.evaluate("window.__sendPosition()")
    frame.locator(".me-dot").wait_for()
    page.wait_for_selector(".church-relocate")
    assert not any(m[1] == finder.HERE["latitude"] for m in f.evaluate("window.__fake.moves"))
    # 기다리는 동안 같은 성당을 다시 골라도 그 성당에 있다
    page.evaluate("window.__sendPosition = null")
    page.click(".church-relocate")
    finder._wait_until(page, "!!window.__sendPosition")
    page.click(".church-row[data-church='tsthhh']")
    page.evaluate("window.__sendPosition()")
    page.locator(".church-relocate", has_text="위치 다시 찾기").wait_for()
    page.wait_for_timeout(200)
    assert not any(m[1] == finder.HERE["latitude"] for m in f.evaluate("window.__fake.moves"))
    ctx.close()


def test_church_screen_opens_at_its_top_when_the_layout_shrinks(browser):
    """큰 화면에서 목록을 내려 보다 성당을 고른 뒤 창이 휴대폰의 폭으로 줄면, 성당 화면은 맨 위에서 열려 지도가 제목 표시줄에 가리지 않는다."""
    finder, ctx = _finder(browser, size={"width": 1280, "height": 600})
    page = ctx.new_page()
    finder._open(page)
    page.wait_for_selector(".church-list")
    page.evaluate("window.scrollTo({ top: 400, behavior: 'instant' })")
    assert page.evaluate("window.scrollY") > 0
    page.evaluate("document.querySelector(\".church-row[data-church='tsthhh']\").click()")
    page.set_viewport_size({"width": 390, "height": 600})
    page.wait_for_selector(".church-view:not(.church-view--split) .church-card")
    page.wait_for_timeout(200)
    assert page.evaluate("document.documentElement.scrollHeight > window.innerHeight")
    assert page.evaluate("window.scrollY") == 0
    ctx.close()


def test_map_opens_on_the_position_when_the_church_picked_last_has_no_dot(browser):
    """지도를 불러오는 동안 내 위치를 받고 성당을 고른 뒤 좌표가 없는 성당을 고르면, 지도는 전국이 아니라 내 위치에서 열린다."""
    _, ctx = _finder(browser)
    page, _state = _open(ctx)
    page.evaluate("""() => { window.__map.open(); window.__map.showNearby({ position: { lat: 37.5, lng: 127.0 }, nearestIds: [] });
      window.__map.select('bbbbbb'); window.__map.select('dddddd'); }""")
    frame, f = _map_frame(page)
    frame.locator(".me-dot").wait_for()
    assert f.evaluate("window.__fake.moves.at(-1)") == ["center", 37.5, 127.0]
    ctx.close()


def test_picking_a_church_takes_away_search_here(browser):
    """큰 화면에서 지도를 옮긴 뒤 성당을 고르면 「이 지도에서 다시 찾기」를 거둔다. 남겨 두면 지금 보이는 성당이 아니라 앞서 옮긴 곳에서 다시 찾는다.
    지도를 다시 옮기면 나타난다."""
    finder, ctx = _finder(browser, size={"width": 1280, "height": 800})
    page = ctx.new_page()
    finder._open(page)
    page.click(".church-map-open")
    page.wait_for_selector(".church-map[data-state='ready']")
    frame, f = _map_frame(page)
    here = page.locator(".church-map-search-here")
    f.evaluate("window.__fake.drag(35.0, 128.0)")
    here.wait_for(state="visible")
    page.click(".church-row[data-church='tsthhh']")
    frame.locator(".church-dot.is-selected[title='바다성당']").wait_for()
    assert here.is_hidden()
    f.evaluate("window.__fake.drag(35.1, 128.1)")
    here.wait_for(state="visible")
    ctx.close()


def test_picking_a_church_brings_the_map_back_in_the_large_column(browser):
    """큰 화면의 오른쪽 칸은 창이 낮으면 칸 안에서 스크롤한다. 칸을 내려 단추를 보다가 다른 성당을 고르면, 그 성당으로 옮겨 간 지도가 다시 다 보인다."""
    finder, ctx = _finder(browser, size={"width": 1280, "height": 600})
    page = ctx.new_page()
    finder._open(page)
    page.click(".church-map-open")
    page.wait_for_selector(".church-map[data-state='ready']")
    page.click(".church-row[data-church='tsthhh']")
    page.evaluate("document.querySelector('.church-detail-col').scrollTop = 9999")
    assert page.evaluate("document.querySelector('.church-detail-col').scrollTop") > 0
    page.click(".church-row[data-church='tstaaa']")
    assert page.evaluate("document.querySelector('.church-detail-col').scrollTop") == 0
    ctx.close()


def test_coming_back_after_search_here_the_map_shows_that_place(browser):
    """「이 지도에서 다시 찾기」로 목록을 늘어놓고 성당을 보고 돌아오면, 새 지도도 찾던 자리와 확대 단계로 열린다(사용자 결정 2026-12-27). 전에는
    목록은 그 자리를 따르는데 지도는 내 위치나 전국을 보였다. 성당 화면의 거리는 지도의 가운데가 아니라 내 위치에서 잰 것이다."""
    finder, ctx = _finder(browser)
    page = ctx.new_page()
    finder._open(page)
    page.click(".church-map-open")
    page.wait_for_selector(".church-map[data-state='ready']")
    _, f = _map_frame(page)
    f.evaluate("window.__fake.map.zoom = 12")
    f.evaluate("window.__fake.drag(35.17, 129.07)")
    page.click(".church-map-search-here")
    page.wait_for_selector(".church-near")
    # 위치를 모르면 성당 화면에 거리가 없다. 목록의 거리는 지도의 가운데에서 잰 것이고 목록의 머리가 그렇게 말한다
    first = page.locator(".church-list > .church-rows .church-row").first
    assert first.locator(".church-row-dist").inner_text() != ""
    first.click()
    page.wait_for_selector(".church-card")
    assert "km" not in page.locator(".church-sub").first.inner_text()
    page.click("#page-title .title-back-btn")
    page.wait_for_selector(".church-list")
    page.wait_for_selector(".church-map[data-state='ready']")
    _, f = _map_frame(page)
    finder._wait_until(f, "window.__fake.moves.length > 0")
    assert f.evaluate("window.__fake.moves.at(-1)") == ["center", 35.17, 129.07]
    assert f.evaluate("window.__fake.map.getZoom()") == 12
    # 내 위치를 받은 뒤에도 같다: 내 위치는 표시만 한다
    page.click(".church-map-locate")
    page.click(f"{finder.CONSENT} .confirm-btn--fill")
    page.locator(".church-relocate", has_text="위치 다시 찾기").wait_for()
    f.evaluate("window.__fake.drag(35.17, 129.07)")
    page.click(".church-map-search-here")
    finder._wait_until(page, "document.querySelector('.church-locate-title').textContent === '지도의 가운데에서 가까운 순'")
    first = page.locator(".church-list > .church-rows .church-row").first
    near_centre = first.locator(".church-row-dist").inner_text()
    first.click()
    page.wait_for_selector(".church-card")
    shown = page.locator(".church-sub").first.inner_text()
    assert near_centre not in shown and re.search(r"3\d\dkm$", shown), shown
    page.click("#page-title .title-back-btn")
    page.wait_for_selector(".church-list")
    page.wait_for_selector(".church-map[data-state='ready']")
    frame, f = _map_frame(page)
    frame.locator(".me-dot").wait_for()
    assert [m for m in f.evaluate("window.__fake.moves")] == [["center", 35.17, 129.07]]
    ctx.close()


def test_church_without_a_dot_picked_while_the_map_draws_goes_to_the_position(browser):
    """지도 문서가 네이버의 스크립트를 받는 동안 좌표가 있는 성당에 이어 좌표가 없는 성당을 고르면, 지도는 앞의 성당이 아니라 내 위치에서 열린다."""
    _, ctx = _finder(browser)
    held = []
    ctx.unroute(MAPS_JS)
    ctx.route(MAPS_JS, lambda route: held.append(route))
    page, _state = _open(ctx)
    page.evaluate("""() => { window.__map.showNearby({ position: { lat: 37.5, lng: 127.0 }, nearestIds: [] });
      window.__map.select('bbbbbb'); window.__map.open(); }""")
    for _ in range(100):
        if held:
            break
        page.wait_for_timeout(50)
    page.evaluate("window.__map.select('dddddd')")
    held[0].fulfill(status=200, content_type="text/javascript", body=FAKE_MAPS)
    frame, f = _map_frame(page)
    frame.locator(".me-dot").wait_for()
    page.wait_for_timeout(100)
    assert f.evaluate("window.__fake.moves.at(-1)") == ["center", 37.5, 127.0]
    ctx.close()


# ── 성당을 보고 돌아오면 떠나기 직전의 지도 그대로(사용자 지시 2026-12-27) ─────────────────────────────────────────────
# 시험 자료의 자리와 좌표는 지어낸 것이다.

def _map_view(f):
    """지도 문서 안의 가짜 지도가 보이는 가운데와 확대 단계."""
    return f.evaluate("(() => { const m = window.__fake.map; const c = m.getCenter(); return [c.lat(), c.lng(), m.getZoom()]; })()")


def _same_view(got, lat, lng, zoom):
    return abs(got[0] - lat) < 1e-6 and abs(got[1] - lng) < 1e-6 and got[2] == zoom


def test_back_from_a_church_the_phone_map_keeps_the_view_the_user_left(browser):
    """휴대폰: 지도를 옮기고 키운 뒤 성당 화면에 갔다가 돌아오면, 지도가 떠나기 직전의 가운데와 확대 단계로 열리고 「이 지도에서 다시 찾기」도
    보이던 대로다. 되돌린 자리는 목록의 차례를 바꾸지 않는다(시도별 목록 그대로)."""
    finder, ctx = _finder(browser)
    page = ctx.new_page()
    finder._open(page)
    page.click(".church-map-open")
    page.wait_for_selector(".church-map[data-state='ready']")
    frame, f = _map_frame(page)
    f.evaluate("window.__fake.drag(35.2, 129.1)")
    f.evaluate("window.__fake.zoomTo(12)")
    page.wait_for_selector(".church-map-search-here:not([hidden])")
    assert page.locator(".church-locate-title").count() == 0, "위치도 지도의 가운데도 기준이 아닌 시도별 목록"
    # 성당 화면으로 갔다가(점을 누름) 돌아온다
    page.evaluate("window.scrollTo(0, 0)")
    frame.locator(".church-dot[title='바다성당']").click()
    page.wait_for_selector(".church-card")
    page.go_back()
    page.wait_for_selector(".church-locate-btn")
    page.wait_for_selector(".church-map[data-state='ready']")
    _, f = _map_frame(page)
    assert _same_view(_map_view(f), 35.2, 129.1, 12), _map_view(f)
    # 떠날 때 보이던 「이 지도에서 다시 찾기」가 다시 보이고, 누르면 그 자리에서 가까운 순으로 늘어놓는다
    assert page.locator(".church-map-search-here").is_visible()
    assert page.locator(".church-locate-title").count() == 0, "되돌린 자리는 목록의 차례를 바꾸지 않는다"
    page.click(".church-map-search-here")
    page.wait_for_function("document.querySelector('.church-locate-title')?.textContent === '지도의 가운데에서 가까운 순'")
    ctx.close()


def test_back_from_a_church_after_searching_here_keeps_the_order_and_the_latest_view(browser):
    """「이 지도에서 다시 찾기」로 늘어놓은 뒤 지도를 더 옮기고 성당에 다녀오면: 목록은 늘어놓은 자리의 차례 그대로이고, 지도는 마지막에 옮긴 자리다."""
    finder, ctx = _finder(browser)
    page = ctx.new_page()
    finder._open(page)
    page.click(".church-map-open")
    page.wait_for_selector(".church-map[data-state='ready']")
    frame, f = _map_frame(page)
    f.evaluate("window.__fake.drag(37.5, 127.0)")
    page.click(".church-map-search-here")
    page.wait_for_function("document.querySelector('.church-locate-title')?.textContent === '지도의 가운데에서 가까운 순'")
    first = page.locator(".church-row-name").first.inner_text()
    f.evaluate("window.__fake.drag(35.2, 129.1)")
    f.evaluate("window.__fake.zoomTo(11)")
    page.evaluate("window.scrollTo(0, 0)")
    frame.locator(".church-dot[title='바다성당']").click()
    page.wait_for_selector(".church-card")
    page.go_back()
    page.wait_for_selector(".church-map[data-state='ready']")
    _, f = _map_frame(page)
    assert _same_view(_map_view(f), 35.2, 129.1, 11), _map_view(f)
    assert page.locator(".church-locate-title").inner_text() == "지도의 가운데에서 가까운 순"
    assert page.locator(".church-row-name").first.inner_text() == first
    ctx.close()


def test_large_layout_turned_narrow_comes_back_to_the_view_before_the_pick(browser):
    """큰 화면: 줄을 누르면 지도가 그 성당으로 옮겨 가지만(앱이 시킨 이동), 그 자리는 사용자가 보던 자리가 아니다. 큰 화면에서는 성당을 골라도
    찾기 화면에 그대로 있고 ‹ 단추는 홈으로 가므로(홈으로 가면 기억을 버린다), 찾기 화면으로 「돌아오는」 길은 화면 폭이 바뀌어(태블릿을 돌림)
    휴대폰의 성당 화면이 된 뒤 ‹로 목록에 가는 것이다. 그때 지도는 성당을 고르기 전에 보던 자리로 열린다."""
    finder, ctx = _finder(browser, size={"width": 1280, "height": 800})
    page = ctx.new_page()
    finder._open(page)
    page.click(".church-map-open")
    page.wait_for_selector(".church-map[data-state='ready']")
    _, f = _map_frame(page)
    f.evaluate("window.__fake.drag(36.4, 127.4)")
    f.evaluate("window.__fake.zoomTo(10)")
    page.click(".church-row[data-church='tsthhh']")
    page.wait_for_selector(".church-detail-col .church-card")
    f.wait_for_function("() => window.__fake.moves.some((m) => m[0] === 'center' && Math.abs(m[1] - 35.158) < 1e-6)")
    # 화면이 좁아지면 휴대폰의 성당 화면이고, ‹는 목록(찾기 화면)으로 간다
    page.set_viewport_size({"width": 390, "height": 844})
    page.wait_for_function("document.querySelector('#page-title .title-back-btn')?.getAttribute('aria-label') === '목록'")
    page.click("#page-title .title-back-btn")
    page.wait_for_selector(".church-locate-btn")
    page.wait_for_selector(".church-map[data-state='ready']")
    _, f = _map_frame(page)
    assert _same_view(_map_view(f), 36.4, 127.4, 10), _map_view(f)
    ctx.close()


def test_a_position_arriving_after_coming_back_leaves_the_restored_view(browser):
    """「위치 찾기」의 위치가 오기 전에 성당 화면에 갔다가 돌아오면, 늦게 온 위치는 내 위치의 점만 그리고 되돌린 지도를 끌고 가지 않는다."""
    hold = """
    (() => {
      const geo = navigator.geolocation;
      if (!geo) return;
      window.__heldGeo = [];
      geo.getCurrentPosition = (ok) => { window.__heldGeo.push(ok); };
      window.__releaseGeo = () => { const pos = { coords: { latitude: 37.5045, longitude: 127.024, accuracy: 30 } };
        window.__heldGeo.splice(0).forEach((ok) => ok(pos)); };
    })();
    """
    finder, ctx = _finder(browser)
    ctx.add_init_script(hold)
    page = ctx.new_page()
    finder._open(page)
    page.click(".church-map-open")
    page.wait_for_selector(".church-map[data-state='ready']")
    frame, f = _map_frame(page)
    f.evaluate("window.__fake.drag(35.2, 129.1)")
    f.evaluate("window.__fake.zoomTo(12)")
    page.click(".church-locate-btn")
    page.wait_for_selector(f"{finder.CONSENT}:not([hidden])")
    page.click(f"{finder.CONSENT} .confirm-btn--fill")
    page.wait_for_function("window.__heldGeo && window.__heldGeo.length === 1")
    page.evaluate("window.scrollTo(0, 0)")
    frame.locator(".church-dot[title='바다성당']").click()
    page.wait_for_selector(".church-card")
    page.go_back()
    page.wait_for_selector(".church-map[data-state='ready']")
    frame, f = _map_frame(page)
    page.evaluate("window.__releaseGeo()")
    frame.locator(".me-dot").wait_for()
    assert _same_view(_map_view(f), 35.2, 129.1, 12), _map_view(f)
    ctx.close()
