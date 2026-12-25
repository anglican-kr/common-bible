"""E2E: dev 주소의 시험 기록(이슈 #1236, ADR-110).

설정 「디버그 모드」의 dev 전용 단추 「완독 직후 상태로 만들기」가 1회차를 마친 직후의 기록을 심고, 「원래 기록으로 되돌리기」가 심기 전의 기록을
그대로 돌려놓는다. 로컬(localhost)은 dev 호스트다. 운영 주소는 dev 목록에 없는 같은 기계의 주소 `127.0.0.2`로 흉내 낸다(helpers.js
`isDevHost`). 그림은 공개 저장소의 합성 그림(`tests/fixtures/art/`)을 `route`로 대답한다.
"""

import json
import pathlib
import re
import urllib.parse

from .conftest import BASE_URL, CLEAR_APP_STORAGE, IPHONE_UA, MOBILE_VIEWPORT

ROOT = pathlib.Path(__file__).resolve().parents[2]
ART_DIR = ROOT / "tests" / "fixtures" / "art"
PROD_URL = BASE_URL.replace("localhost", "127.0.0.2")
SEED_KEY = "bible-dev-seed"
PLANT = "완독 직후 상태로 만들기"
RESTORE = "원래 기록으로 되돌리기"
FINISHED_LINE = "첫 번째 완독 그림입니다. 다음 회차를 읽기 시작하면 새 그림이 나옵니다."
# 심기 전의 「실제」 기록: 창세기 1장을 두 번, 멈춘 곳 하나, 옛 필드의 읽은 때의 기록 한 건
REAL_READING = {"counts": {"me": {"gen": [2, 1]}}, "cheered": 0, "log": [[1766000000, "gen", 1, 300]],
                "partial": {"gen": {"3": {"r": 1, "n": 4, "v": 2}}}}
# 사용자 자료 DB에 둘 실제 기록: 읽은 때의 기록 두 건과 받아 둔 그림 하나
REAL_DB_LOG = [[1766100000, "gen", 2, 120, 0, "0-9", 10], [1766200000, "exod", 1, 60]]
REAL_ART_KEY = "art:3333cccc4444dddd"

PUT_REAL_DB = """([entries, artKey]) => new Promise((resolve, reject) => {
  const r = indexedDB.open('bible-user-data', 1);
  r.onupgradeneeded = () => { for (const n of ['reading-log', 'meta', 'uploaded']) if (!r.result.objectStoreNames.contains(n)) r.result.createObjectStore(n); };
  r.onsuccess = () => { const tx = r.result.transaction(['reading-log', 'meta'], 'readwrite');
    for (const e of entries) tx.objectStore('reading-log').put(e, JSON.stringify(e));
    tx.objectStore('meta').put({ width: 1, height: 1, rgb: new Uint8Array([9, 8, 7]), title: '실제 그림' }, artKey);
    tx.oncomplete = () => { r.result.close(); resolve(); }; tx.onerror = () => reject(tx.error); };
  r.onerror = () => reject(r.error); })"""

# 사용자 자료 DB의 읽은 때의 기록(키와 값)과 meta의 키
READ_DB = """() => new Promise((resolve, reject) => {
  const r = indexedDB.open('bible-user-data', 1);
  r.onupgradeneeded = () => { for (const n of ['reading-log', 'meta', 'uploaded']) if (!r.result.objectStoreNames.contains(n)) r.result.createObjectStore(n); };
  r.onsuccess = () => { const tx = r.result.transaction(['reading-log', 'meta']); const out = {};
    const a = tx.objectStore('reading-log').getAllKeys(), b = tx.objectStore('reading-log').getAll(), c = tx.objectStore('meta').getAllKeys();
    tx.oncomplete = () => { r.result.close(); resolve({ logKeys: a.result, log: b.result, meta: c.result }); }; tx.onerror = () => reject(tx.error); };
  r.onerror = () => reject(r.error); })"""


def _route_art(ctx):
    def answer(route):
        name = route.request.url.split("/data/", 1)[1]
        f = ART_DIR / ("art.json" if name == "art.json" else name.split("/", 1)[1])
        if not f.exists():
            return route.fulfill(status=404, body="x")
        route.fulfill(status=200, content_type="application/json", body=f.read_text())
    ctx.route(re.compile(r".*/data/art(\.json|/.*)$"), answer)


def _context(browser, *, extra=""):
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA, has_touch=True, is_mobile=True, service_workers="block")
    doc = {"reading": REAL_READING}
    seed = f"localStorage.setItem('bible-bookmarks-v2', {json.dumps(json.dumps(doc))}); localStorage.setItem('bible-debug', '1'); {extra}"
    # 한 번만 채운다: 다시 연 페이지는 저장한 것을 그대로 둔다
    ctx.add_init_script(f"if (!localStorage.getItem('e2e-seeded')) {{ {CLEAR_APP_STORAGE} {seed} localStorage.setItem('e2e-seeded', '1'); }}")
    _route_art(ctx)
    return ctx


def _open_settings(page, base=BASE_URL):
    page.goto(f"{base}/settings")
    page.wait_for_selector(".settings-view .btn-group")


def _reading(page):
    return page.evaluate("() => JSON.parse(localStorage.getItem('bible-bookmarks-v2') || '{}').reading")


def _caption(page, text):
    page.wait_for_function("(t) => document.querySelector('.settings-view .dev-seed-caption')?.textContent === t", arg=text, timeout=15_000)


def _button(page, name):
    return page.locator(".settings-view").get_by_role("button", name=name, exact=True)


def test_plant_shows_the_finished_stats_and_restore_puts_everything_back(browser):
    """dev 호스트에서 심으면 표시가 남고 통계 화면이 완독 직후(「그림 저장」과 「시험 기록」)가 된다. 되돌리면 동기화 문서의 읽기 기록,
    사용자 자료 DB의 읽은 때의 기록과 그림이 처음과 같고 표시와 보관본이 없다."""
    ctx = _context(browser)
    try:
        page = ctx.new_page()
        _open_settings(page)
        page.evaluate(PUT_REAL_DB, [REAL_DB_LOG, REAL_ART_KEY])
        before_reading, before_db = _reading(page), page.evaluate(READ_DB)
        assert before_reading == REAL_READING and len(before_db["log"]) == 2

        _button(page, PLANT).click()
        _caption(page, "완독 직후 상태로 만들었습니다. 프로필 메뉴의 ‘독서 통계’에서 확인해 주세요.")
        assert page.evaluate(f"() => localStorage.getItem('{SEED_KEY}') !== null")
        assert page.evaluate("() => document.documentElement.hasAttribute('data-dev-seed')")
        seeded = _reading(page)
        assert seeded["cheered"] == 1 and list(seeded["rounds"]) == ["1"] and seeded["rounds"]["1"]["p"] == "1111aaaa2222bbbb"
        assert page.evaluate(READ_DB)["log"] == []

        page.goto(f"{BASE_URL}/stats")
        page.wait_for_function("(t) => document.querySelector('.stats-status-text')?.textContent === t", arg=FINISHED_LINE, timeout=15_000)
        assert page.locator(".stats-save-btn").is_visible()
        badge = page.evaluate("() => getComputedStyle(document.querySelector('.stats-view'), '::before').content")
        assert badge == '"시험 기록"'
        # 누른 칸에 그 회차에 처음 읽은 날이 나온다(심은 기록은 모든 칸에 날이 있다): 위, 가운데, 아래의 칸
        box = page.locator(".stats-grid").bounding_box()
        for fx, fy in ((0.1, 0.02), (0.5, 0.5), (0.9, 0.98)):
            page.touchscreen.tap(box["x"] + box["width"] * fx, box["y"] + box["height"] * fy)
            page.wait_for_function("""() => { const l = document.querySelector('.stats-cell-line');
                return l && !l.hidden && /· \\d{4}\\.\\d{1,2}\\.\\d{1,2} 읽음$/.test(l.textContent); }""", timeout=10_000)

        _open_settings(page)
        _caption(page, "지금은 시험 기록입니다. 계정을 연결하기 전에 되돌려 주세요.")
        _button(page, RESTORE).click()
        _caption(page, "원래 기록으로 되돌렸습니다.")
        assert _reading(page) == before_reading
        after_db = page.evaluate(READ_DB)
        assert sorted(after_db["logKeys"]) == sorted(before_db["logKeys"]) and sorted(map(json.dumps, after_db["log"])) == sorted(map(json.dumps, before_db["log"]))
        assert REAL_ART_KEY in after_db["meta"] and "dev-seed:backup" not in after_db["meta"]
        assert not any(k.startswith("art:") and k != REAL_ART_KEY for k in after_db["meta"]), after_db["meta"]
        assert page.evaluate(f"() => localStorage.getItem('{SEED_KEY}')") is None
        assert not page.evaluate("() => document.documentElement.hasAttribute('data-dev-seed')")

        page.goto(f"{BASE_URL}/stats")
        page.wait_for_selector(".stats-view")
        page.wait_for_timeout(500)
        assert page.locator(".stats-save-btn").is_hidden()
        assert page.evaluate("() => getComputedStyle(document.querySelector('.stats-view'), '::before').content") == "none"
    finally:
        ctx.close()


def test_planting_twice_keeps_the_first_real_record(browser):
    """두 번 심어도 보관본은 처음의 실제 기록이라, 되돌리면 처음으로 돌아간다."""
    ctx = _context(browser)
    try:
        page = ctx.new_page()
        _open_settings(page)
        _button(page, PLANT).click()
        _caption(page, "완독 직후 상태로 만들었습니다. 프로필 메뉴의 ‘독서 통계’에서 확인해 주세요.")
        _button(page, PLANT).click()
        page.wait_for_function("() => !document.querySelector('.settings-view [data-dev-seed=\"plant\"]').disabled")
        _button(page, RESTORE).click()
        _caption(page, "원래 기록으로 되돌렸습니다.")
        assert _reading(page) == REAL_READING
    finally:
        ctx.close()


def test_a_device_with_sync_on_is_refused(browser):
    """「백업 & 동기화」를 켠 기기(`bible-drive-sync`가 "1")에서는 심지 않고 까닭을 알린다. 기록과 표시는 그대로다."""
    ctx = _context(browser, extra="localStorage.setItem('bible-drive-sync', '1');")
    try:
        page = ctx.new_page()
        _open_settings(page)
        _button(page, PLANT).click()
        _caption(page, "Google 계정을 연결한 기기에서는 시험 기록을 만들지 않습니다. 연결을 해제한 뒤 다시 시도해 주세요.")
        assert _reading(page) == REAL_READING
        assert page.evaluate(f"() => localStorage.getItem('{SEED_KEY}')") is None
    finally:
        ctx.close()


def test_connecting_waits_until_the_test_record_is_restored(browser):
    """심은 동안 연결 단추(`driveSync.signIn`)는 Google로 가지 않고 먼저 되돌리라고 알린다."""
    ctx = _context(browser, extra=f"localStorage.setItem('{SEED_KEY}', '1');")
    try:
        page = ctx.new_page()
        google = []
        page.on("request", lambda r: google.append(r.url) if urllib.parse.urlsplit(r.url).hostname == "accounts.google.com" else None)
        _open_settings(page)
        page.evaluate("() => window.driveSync.signIn()")
        page.wait_for_selector("#notice-stack .snackbar:text-is('시험 기록을 먼저 되돌려 주세요. 설정의 ‘디버그 모드’에 있습니다.')")
        assert page.url.startswith(BASE_URL) and google == []
        assert page.evaluate("() => localStorage.getItem('bible-drive-sync')") != "1"
    finally:
        ctx.close()


def test_a_production_host_has_no_buttons_and_never_loads_the_module(browser):
    """운영 주소(dev 목록에 없는 주소)에서는 「디버그 모드」를 켜도 단추가 없고 dev-seed.js를 받지 않는다. 남은 표시가 있어도 「시험
    기록」을 보이지 않는다. 모듈을 직접 불러 심어도 거절한다."""
    ctx = _context(browser, extra=f"localStorage.setItem('{SEED_KEY}', '1');")
    try:
        page = ctx.new_page()
        loaded = []
        page.on("request", lambda r: loaded.append(r.url) if "dev-seed" in r.url else None)
        _open_settings(page, PROD_URL)
        page.wait_for_selector(".settings-view .debug-row")
        assert page.locator(".settings-view").get_by_role("button", name="진단 정보 보내기", exact=True).is_visible()
        assert _button(page, PLANT).count() == 0 and _button(page, RESTORE).count() == 0
        assert page.locator(".settings-view [data-drive-check]").count() == 0
        assert not page.evaluate("() => document.documentElement.hasAttribute('data-dev-seed')")
        page.wait_for_timeout(500)
        assert loaded == []
        page.evaluate(f"() => localStorage.removeItem('{SEED_KEY}')")
        refusal = page.evaluate("async () => { const m = await import('/js/app/dev-seed.js'); return m.plantSeed(m.seedEnv()); }")
        assert refusal == "운영 주소에서는 시험 기록을 쓸 수 없습니다."
        assert _reading(page) == REAL_READING
        assert page.evaluate(f"() => localStorage.getItem('{SEED_KEY}')") is None
    finally:
        ctx.close()


SHARE_AND_TEXTS = """
window.__shared = []; window.__texts = [];
Object.defineProperty(navigator, 'canShare', { configurable: true, value: (d) => !!(d && d.files && d.files.length) });
Object.defineProperty(navigator, 'share', { configurable: true, value: async (d) => {
  const bmp = await createImageBitmap(d.files[0]); window.__shared.push({ name: d.files[0].name, w: bmp.width, h: bmp.height }); } });
const fill = CanvasRenderingContext2D.prototype.fillText;
CanvasRenderingContext2D.prototype.fillText = function (t, ...rest) { window.__texts.push(String(t)); return fill.call(this, t, ...rest); };
"""


def test_the_planted_record_saves_the_feed_picture_with_the_name_typed(browser):
    """심은 상태의 통계 화면에서 이름을 적고 「그림 저장」을 누르면 인스타그램 피드 4:5(2160×2700)의 그림이 공유 창으로 간다. 그림에는 적은
    이름, 「첫 번째 성서 완독」, 300일의 기간, 약 80시간이 그려진다(사용자가 아이폰에서 확인하는 길, ADR-110)."""
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA, has_touch=True, is_mobile=True, service_workers="block")
    doc = {"reading": REAL_READING}
    seed = f"localStorage.setItem('bible-bookmarks-v2', {json.dumps(json.dumps(doc))}); localStorage.setItem('bible-debug', '1');"
    ctx.add_init_script(f"if (!localStorage.getItem('e2e-seeded')) {{ {CLEAR_APP_STORAGE} {seed} localStorage.setItem('e2e-seeded', '1'); }} {SHARE_AND_TEXTS}")
    _route_art(ctx)
    try:
        page = ctx.new_page()
        _open_settings(page)
        _button(page, PLANT).click()
        _caption(page, "완독 직후 상태로 만들었습니다. 프로필 메뉴의 ‘독서 통계’에서 확인해 주세요.")
        page.goto(f"{BASE_URL}/stats")
        page.wait_for_function("(t) => document.querySelector('.stats-status-text')?.textContent === t", arg=FINISHED_LINE, timeout=15_000)
        page.evaluate("() => { window.__texts = []; }")   # 그림은 이름을 고치고 잠시 뒤 미리 만든다
        page.fill("#stats-name-input", "요한")
        page.wait_for_timeout(900)
        page.locator(".stats-save-btn").click()
        page.wait_for_function("() => window.__shared.length === 1", timeout=15_000)
        shared = page.evaluate("() => window.__shared")[0]
        assert (shared["w"], shared["h"]) == (2160, 2700) and shared["name"] == "via-media-round-1.png"
        texts = page.evaluate("() => window.__texts")
        assert "요한" in texts and "첫 번째 성서 완독" in texts and "읽은 시간 약 80시간" in texts, texts
        assert any(re.search(r" · 300일$", t) for t in texts), texts
    finally:
        ctx.close()
