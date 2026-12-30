"""E2E: 앱을 열어 둔 동안의 데이터 변경 확인(ADR-021 §2).

화면이 다시 보이면 매니페스트를 다시 받아, 바뀐 장의 캐시만 지운다. e2e의 컨텍스트는 서비스 워커를 막으므로 등록은 가짜로
바꾸고(test_auto_update.py와 같다), 캐시의 사본은 시험이 직접 넣는다. 언제 확인하는지의 규칙은 유닛 테스트(`DATA_CHECK`)가 본다.
"""

import json
import time

from .conftest import CLEAR_APP_STORAGE, IPHONE_UA, MOBILE_VIEWPORT

BASE = "http://localhost:8080"

_STUBS = """
navigator.serviceWorker.register = async function() {
    return { waiting: null, installing: null, active: {}, addEventListener: function() {}, update: async function() {} };
};
window.__later = 0;
const realNow = Date.now.bind(Date);
Date.now = () => realNow() + window.__later;
"""


def _return_to_app(page, minutes):
    page.evaluate(
        "(m) => { window.__later += m * 60000; document.dispatchEvent(new Event('visibilitychange')); }", minutes)


def _until(check, seconds=5):
    """`page.wait_for_function`은 async 함수가 돌려준 약속을 참으로 보아 바로 끝나므로, 값을 받아 다시 묻는다."""
    end = time.monotonic() + seconds
    while not check():
        assert time.monotonic() < end, "timed out"
        time.sleep(0.05)


def _cached(page):
    """캐시에 있는 장. 확인은 `data-version.json`의 사본도 이 캐시에 두므로(js/app/data-fetch.js `keepDataInfo`) 장만 본다."""
    return page.evaluate("""async () => (await (await caches.open('data')).keys())
        .map((r) => new URL(r.url).pathname).filter((p) => p.startsWith('/data/bible/')).sort()""")


def test_returning_to_the_app_drops_only_the_changed_chapter(browser):
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE + _STUBS)
    entries = {"bible/gen-1.json": "sha256:" + "a" * 16, "bible/gen-2.json": "sha256:" + "b" * 16}
    fetched = []

    def manifest(route):
        fetched.append(1)
        route.fulfill(content_type="application/json",
                      body=json.dumps({"format": 2, "generated_at": "", "entries": entries}))

    ctx.route("**/data/bible-manifest-v2.json", manifest)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/john/3")
        page.wait_for_selector("article.chapter-text .verse")
        page.wait_for_function("() => typeof window.checkForUpdates === 'function'")
        # 앱을 열 때의 비교가 스냅샷을 남길 때까지 기다린다
        _until(lambda: page.evaluate("""async () => {
            // 앱보다 먼저 열 수 있으므로 저장소도 앱과 같게 만든다(js/manifest-sync.js `DB`)
            const spec = { name: 'bible-manifest-sync', version: 1, upgrade(db) { db.createObjectStore('snapshots'); } };
            try { return !!(await bibleIdb.withStore(spec, 'snapshots', 'readonly', (s) => bibleIdb.request(s.get('bible-v2')))); }
            catch { return false; }
        }"""))
        page.evaluate("""async () => {
            const cache = await caches.open('data');
            for (const n of [1, 2]) await cache.put(`/data/bible/gen-${n}.json`, new Response('{}'));
        }""")
        at_start = len(fetched)

        entries["bible/gen-1.json"] = "sha256:" + "c" * 16
        _return_to_app(page, 1)
        page.wait_for_timeout(500)
        assert len(fetched) == at_start, "too soon after the start"
        assert _cached(page) == ["/data/bible/gen-1.json", "/data/bible/gen-2.json"]

        _return_to_app(page, 10)
        _until(lambda: _cached(page) == ["/data/bible/gen-2.json"])
    finally:
        ctx.close()
