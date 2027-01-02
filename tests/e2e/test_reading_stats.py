"""E2E: 독서 여정 화면(ADR-102 §1, §3, §4, §8, §9, 설계 docs/design/reading-grid.md §12, §13, §15).

프로필 메뉴의 「독서 여정」으로 `/stats`에 들어가고 ‹ 단추로 돌아온다. 격자는 `canvas`의 픽셀로 본다: 이번 회차에 읽은 칸은 그림의 색,
읽지 않은 칸은 가림 색이다. 그림은 공개 저장소의 합성 그림(`tests/fixtures/art/`)을 `page.route`로 대답하고, `bible-units.json`은
실데이터다. 장 횟수는 동기화 문서(`bible-bookmarks-v2`)에 직접 넣는다. 드라이브와 동기화를 기다리는 정하기는 유닛 시험
(reading-rounds.test.js `choosePicture`, state-machine.test.js `syncOnce`)이 본다(설계 §15).
"""

import base64
import json
import pathlib
import re
import time

from .conftest import BASE_URL, CLEAR_APP_STORAGE, IPHONE_UA, MOBILE_VIEWPORT, wait_app_ready

ROOT = pathlib.Path(__file__).resolve().parents[2]
ART_DIR = ROOT / "tests" / "fixtures" / "art"
ART_LIST = json.loads((ART_DIR / "art.json").read_text())
FIRST = ART_LIST["first"]
SECOND = next(p["id"] for p in ART_LIST["pictures"] if p["id"] != FIRST)
COLS = 157
UNITS = json.loads((ROOT / "data" / "bible-units.json").read_text())["units"]
BOOKS = [b for b in json.loads((ROOT / "data" / "books.json").read_text()) if b.get("division") != "liturgical"]
TOTAL = sum(sum(UNITS[b["id"]]) for b in BOOKS)
ROWS = -(-TOTAL // COLS)
COVER_LIGHT = (0xE6, 0xE2, 0xDA)
COVER_DARK = (0, 0, 0)

MENU = "#profile-menu"
STATS_ITEM = "#profile-menu a[href='/stats']"


def _rgb(pid):
    return base64.b64decode(json.loads((ART_DIR / f"{pid}.json").read_text())["rgb"])


def _cell_of(book_id, chapter, unit=0):
    """그 책, 장, 절 항목의 칸 번호(설계 §3의 차례)."""
    i = 0
    for b in BOOKS:
        if b["id"] == book_id:
            return i + sum(UNITS[book_id][:chapter - 1]) + unit
        i += sum(UNITS[b["id"]])
    raise KeyError(book_id)


def _all_read():
    return {"dev": {b["id"]: [1] * b["chapter_count"] for b in BOOKS}}


def _route_art(ctx, state):
    """`/data/art.json`과 `/data/art/<식별자>.json`을 합성 그림으로 대답한다. `state["fail"]`이 "list"나 "pic"이면 그것을 실패시킨다."""
    def answer(route):
        name = route.request.url.split("/data/", 1)[1]
        state.setdefault("requests", []).append(name)
        if state.get("fail") == "list" and name == "art.json":
            return route.fulfill(status=500, body="x")
        if state.get("fail") == "pic" and name.startswith("art/"):
            return route.fulfill(status=404, body="x")
        f = ART_DIR / ("art.json" if name == "art.json" else name.split("/", 1)[1])
        if not f.exists():
            return route.fulfill(status=404, body="x")
        route.fulfill(status=200, content_type="application/json", body=f.read_text())
    ctx.route(re.compile(r".*/data/art(\.json|/.*)$"), answer)


def _context(browser, *, reading=None, phone=True, theme=None, art=None, extra="", workers="block"):
    if phone:
        ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA, has_touch=True, is_mobile=True, service_workers=workers)
    else:
        ctx = browser.new_context(viewport={"width": 1280, "height": 800}, service_workers=workers)
    doc = {"reading": reading or {}}
    init = f"localStorage.setItem('bible-bookmarks-v2', {json.dumps(json.dumps(doc))});"
    if theme:
        init += f"localStorage.setItem('bible-theme', '{theme}');"
    # 한 번만 채운다: 다시 연 페이지(서비스 워커가 다시 불러온 페이지, 같은 문맥의 둘째 탭)는 저장한 것을 그대로 둔다. 표시는 문맥의 탭이
    # 함께 쓰는 localStorage에 둔다(sessionStorage는 탭마다 따로라 둘째 탭이 다시 채웠다)
    ctx.add_init_script(f"if (!localStorage.getItem('e2e-seeded')) {{ {CLEAR_APP_STORAGE} {init} localStorage.setItem('e2e-seeded', '1'); }} {extra}")
    state = art if art is not None else {}
    _route_art(ctx, state)
    return ctx, state


def _open_home(page, phone=True):
    page.goto(f"{BASE_URL}/")
    wait_app_ready(page)
    page.wait_for_selector(".home-greeting .profile-btn" if phone else "#settings-anchor .profile-btn")


def _enter_stats(page, phone=True):
    page.locator(".home-greeting .profile-btn" if phone else "#settings-anchor .profile-btn").click()
    page.locator(STATS_ITEM).click()
    page.wait_for_selector(".stats-view")


def _rounds(page):
    return page.evaluate("() => (JSON.parse(localStorage.getItem('bible-bookmarks-v2') || '{}').reading || {}).rounds || null")


def _wait_label(page, needle, timeout=10_000):
    page.wait_for_function("(n) => (document.querySelector('.stats-grid')?.getAttribute('aria-label') || '').includes(n)", arg=needle, timeout=timeout)


def _wait_status(page, text, timeout=10_000):
    page.wait_for_function("(t) => document.querySelector('.stats-status-text')?.textContent === t", arg=text, timeout=timeout)


def _wait_picture(page):
    """그림을 받아 그렸다: 대체 글에 「아직 그림을 받지 않았습니다.」가 없고 카드의 상태가 그림이다."""
    page.wait_for_function("""() => { const l = document.querySelector('.stats-grid')?.getAttribute('aria-label') || '';
        return l.includes('칸') && !l.includes('아직 그림을 받지 않았습니다.'); }""", timeout=10_000)


PIXEL = f"""(i) => {{ const c = document.querySelector('.stats-grid');
    const x = i % {COLS}, y = Math.floor(i / {COLS});
    const px = Math.floor((x + 0.5) * c.width / {COLS}), py = Math.floor((y + 0.5) * c.height / {ROWS});
    return [...c.getContext('2d').getImageData(px, py, 1, 1).data].slice(0, 3); }}"""


def _pixel(page, i):
    return tuple(page.evaluate(PIXEL, i))


def _picture_color(pid, i):
    rgb = _rgb(pid)
    return tuple(rgb[i * 3:i * 3 + 3])


def _close(a, b, tol=2):
    return all(abs(x - y) <= tol for x, y in zip(a, b))


# ── 들어가고 돌아오기(ADR-092 §3, ADR-102 §1) ──

def test_phone_menu_enters_stats_and_back_reopens_the_menu(browser):
    """휴대폰: 메뉴의 「독서 여정」은 「전례독서 알림」과 「설정」의 사이다. 누르면 `/stats` 화면이 열리고 제목 표시줄은 「독서 여정」과 「홈」 ‹ 단추다.
    ‹ 단추는 메뉴가 열린 홈으로 돌아오고 포커스가 「독서 여정」에 있다."""
    ctx, _ = _context(browser, reading={"counts": {"dev": {"gen": [1] * 50}}})
    try:
        page = ctx.new_page()
        _open_home(page)
        page.locator(".home-greeting .profile-btn").click()
        labels = page.locator(f"{MENU} .profile-menu-item .profile-menu-label").all_inner_texts()
        assert labels[-3:] == ["전례독서 알림", "독서 여정", "설정"]
        page.locator(STATS_ITEM).click()
        page.wait_for_selector(".stats-view")
        assert page.url.endswith("/stats")
        assert page.locator("#page-title").inner_text().strip() == "독서 여정"
        back = page.locator("#page-title .title-back-btn")
        assert back.get_attribute("aria-label") == "홈"
        assert page.locator(".stats-heading").inner_text() == "성서 읽기"
        back.click()
        page.locator(MENU).wait_for(state="visible")
        assert page.url == f"{BASE_URL}/"
        page.wait_for_function("() => document.activeElement?.getAttribute('href') === '/stats'")
    finally:
        ctx.close()


def test_large_screen_opens_a_screen_and_back_returns_without_menu(browser):
    """큰 화면: 패널이 아니라 화면이다. 제목 줄에 「독서 여정」과 「뒤로」 ‹ 단추가 있고, ‹ 단추는 들어온 화면으로 돌아가며 메뉴를 열지
    않는다. 그림의 폭은 720px을 넘지 않는다."""
    ctx, _ = _context(browser, phone=False)
    try:
        page = ctx.new_page()
        _open_home(page, phone=False)
        _enter_stats(page, phone=False)
        assert page.url.endswith("/stats")
        page.locator(MENU).wait_for(state="hidden")
        assert page.locator("#page-title").inner_text().strip() == "독서 여정"
        back = page.locator("#page-title .title-back-btn")
        assert back.get_attribute("aria-label") == "뒤로"
        _wait_picture(page)
        assert page.evaluate("() => document.querySelector('.stats-grid').getBoundingClientRect().width") <= 720
        back.click()
        page.wait_for_url(f"{BASE_URL}/")
        page.wait_for_timeout(300)
        assert page.locator(MENU).is_hidden()
    finally:
        ctx.close()


def test_address_opened_directly_goes_home_with_the_menu(browser):
    """주소로 바로 연 `/stats`의 ‹ 단추는 「홈」이고, 홈으로 가서 메뉴를 연다(ADR-092 §3 「앞 화면이 없을 때」)."""
    ctx, _ = _context(browser)
    try:
        page = ctx.new_page()
        page.goto(f"{BASE_URL}/stats")
        page.wait_for_selector(".stats-view")
        back = page.locator("#page-title .title-back-btn")
        assert back.get_attribute("aria-label") == "홈"
        back.click()
        page.locator(MENU).wait_for(state="visible")
        assert page.url == f"{BASE_URL}/"
    finally:
        ctx.close()


# ── 처음 받는 그림과 칸의 색(ADR-102 §3, §4) ──

def test_first_open_gets_first_and_paints_read_cells_with_the_picture(browser):
    """처음 연 사람은 목록의 `first`를 받는다. 통독 횟수가 2인 기록이어도 같고, 그 회차는 3이다. 읽은 칸은 그림의 그 자리 색, 읽지 않은 칸은
    가림 색이다. 숫자는 완독 횟수와 이번 회차의 비율이고 최근 완독일은 없다(그 회차를 마친 시각이 없다). 받은 그림은 사용자 자료 DB에
    저장된다."""
    counts = _all_read()
    for b in counts["dev"]:
        counts["dev"][b] = [2] * len(counts["dev"][b])
    counts["dev"]["gen"][0] = 3   # 3회차에 창세기 1장을 읽었다
    ctx, art = _context(browser, reading={"counts": counts, "cheered": 2})
    try:
        page = ctx.new_page()
        _open_home(page)
        _enter_stats(page)
        _wait_picture(page)
        rounds = _rounds(page)
        assert list(rounds) == ["3"] and rounds["3"]["p"] == FIRST and "c" not in rounds["3"]
        gen1 = _cell_of("gen", 1)
        assert _close(_pixel(page, gen1), _picture_color(FIRST, gen1))
        exod1 = _cell_of("exod", 1)
        assert _close(_pixel(page, exod1), COVER_LIGHT)
        assert _close(_pixel(page, TOTAL - 1), COVER_LIGHT)
        numbers = page.locator(".stats-number").all_inner_texts()
        assert [n.split("\n")[0] for n in numbers] == ["완독", "이번 회차"]
        assert numbers[0].endswith("2회")
        n = UNITS["gen"][0]
        assert f"{TOTAL:,}칸 가운데 {n}칸" in page.locator(".stats-grid").get_attribute("aria-label")
        # 스크린 리더에만 읽히는 책마다의 목록
        lines = page.locator(".stats-view .sr-only li").all_inner_texts()
        assert len(lines) == len(BOOKS) and lines[0].startswith("창세기 ")
        assert page.locator(".stats-status").is_hidden()
        kept = page.evaluate(f"""() => new Promise((resolve) => {{ const r = indexedDB.open('bible-user-data');
            r.onsuccess = () => {{ const g = r.result.transaction('meta').objectStore('meta').get('art:{FIRST}');
              g.onsuccess = () => {{ const v = g.result; resolve(v ? [v.width, v.height, v.rgb.length, v.title] : null); r.result.close(); }}; }};
            r.onerror = () => resolve(null); }})""")
        assert kept == [COLS, ROWS, COLS * ROWS * 3, "시험 그림 띠"]
        assert art["requests"].count(f"art/{FIRST}.json") == 1
    finally:
        ctx.close()


def test_no_read_cells_says_reading_reveals_the_picture(browser):
    """이번 회차에 읽은 칸이 없으면 모든 칸이 가림 색이고 그 아래에 「성서를 읽으면 그림이 드러납니다.」."""
    ctx, _ = _context(browser)
    try:
        page = ctx.new_page()
        _open_home(page)
        _enter_stats(page)
        _wait_status(page, "성서를 읽으면 그림이 드러납니다.")
        assert _close(_pixel(page, 0), COVER_LIGHT)
        assert _rounds(page)["1"]["p"] == FIRST
    finally:
        ctx.close()


def test_the_epigraph_sits_between_the_heading_and_the_picture_and_fits_320px(browser):
    """「성서 읽기」 묶음의 문장은 묶음 이름과 그림 카드 사이의 문단이다(사용자 결정 2026-12-25). 320px의 가장 큰 글자에서 여러 줄로
    접혀도 옆으로 넘치지 않고, 끝 낱말 하나만 남지 않게 나눈다(`text-wrap: pretty`). 그림을 받지 못한 화면에서도 보인다."""
    ctx = browser.new_context(viewport={"width": 320, "height": 568}, user_agent=IPHONE_UA, has_touch=True, is_mobile=True)
    doc = {"reading": {"counts": {"dev": {"gen": [1] * 50}}}}
    ctx.add_init_script(CLEAR_APP_STORAGE + f"localStorage.setItem('bible-bookmarks-v2', {json.dumps(json.dumps(doc))});"
                        "localStorage.setItem('bible-font-size', '24');")
    _route_art(ctx, {"fail": "list"})
    try:
        page = ctx.new_page()
        _open_home(page)
        _enter_stats(page)
        page.wait_for_selector(".stats-retry:not([hidden])")
        got = page.evaluate("""() => {
            const p = document.querySelector('.stats-section > .stats-epigraph');
            const r = p.getBoundingClientRect();
            return { tag: p.tagName, text: p.textContent,
                     prev: p.previousElementSibling?.className, next: p.nextElementSibling?.className,
                     lines: Math.round(r.height / parseFloat(getComputedStyle(p).lineHeight)),
                     left: r.left, right: r.right, width: document.documentElement.clientWidth,
                     wrap: getComputedStyle(p).textWrapStyle,
                     overflow: p.scrollWidth > p.clientWidth,
                     pageOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth }; }""")
        assert got["tag"] == "P" and got["text"] == "성서 읽기는 하느님 앞에 우리를 드러내는 여정입니다.", got
        assert got["prev"] == "stats-heading" and "stats-grid-card" in got["next"], got
        assert got["lines"] >= 2, got   # 가장 큰 글자의 320px에서는 접힌다: 접힌 채 넘치지 않음을 본다
        assert got["wrap"] == "pretty", got   # 끝 낱말 하나만 다음 줄에 남지 않게 나눈다
        assert got["left"] >= 0 and got["right"] <= got["width"], got
        assert not got["overflow"] and not got["pageOverflow"], got
    finally:
        ctx.close()


def test_reopening_keeps_the_picture_and_offline_shows_the_kept_one(browser):
    """다시 열어도 같은 그림이고 다시 받지 않는다. 오프라인에서도 기기에 저장한 그림이 보인다(설계 §8)."""
    ctx, art = _context(browser, reading={"counts": {"dev": {"gen": [1] * 50}}}, workers="allow")
    try:
        page = ctx.new_page()
        _open_home(page)
        # 서비스 워커가 페이지를 맡은 뒤에 연다: 오프라인에서 다시 열 셸과 `bible-units.json`의 사본(DATA_CACHE)이 그 워커에 있다
        page.wait_for_function("() => !!navigator.serviceWorker.controller", timeout=20_000)
        page.wait_for_timeout(1500)   # 워커가 화면을 넘겨받으며 앱이 다시 불러올 수 있다
        _open_home(page)
        _enter_stats(page)
        _wait_picture(page)
        first = _rounds(page)
        page.locator("#page-title .title-back-btn").click()
        page.locator(MENU).wait_for(state="visible")
        page.keyboard.press("Escape")
        ctx.set_offline(True)
        page.reload()
        wait_app_ready(page)
        _enter_stats(page)
        _wait_picture(page)
        assert _rounds(page) == first
        gen1 = _cell_of("gen", 1)
        assert _close(_pixel(page, gen1), _picture_color(FIRST, gen1))
        assert art["requests"].count(f"art/{FIRST}.json") == 1
    finally:
        ctx.close()


# ── 받지 못한 경우(설계 §12 「상태마다 보이는 것」) ──

def test_list_failure_shows_the_two_colour_grid_and_retry(browser):
    """목록을 받지 못하면 정하지 않고 두 가지 색의 격자(읽은 칸은 `--grid-read`)와 「그림을 받지 못했습니다.」, 「다시 시도」다.
    「다시 시도」는 처음부터 다시 해 그림을 받는다."""
    ctx, art = _context(browser, reading={"counts": {"dev": {"gen": [1] * 50}}}, art={"fail": "list"})
    try:
        page = ctx.new_page()
        _open_home(page)
        _enter_stats(page)
        _wait_status(page, "그림을 받지 못했습니다.")
        retry = page.get_by_role("button", name="다시 시도")
        assert retry.is_visible()
        assert _rounds(page) is None
        assert "아직 그림을 받지 않았습니다." in page.locator(".stats-grid").get_attribute("aria-label")
        assert _close(_pixel(page, 0), (0x5A, 0x55, 0x4D))
        assert _close(_pixel(page, _cell_of("exod", 1)), COVER_LIGHT)
        art["fail"] = None
        retry.click()
        _wait_picture(page)
        assert _rounds(page)["1"]["p"] == FIRST
        assert retry.is_hidden()
    finally:
        ctx.close()


def test_picture_failure_keeps_the_pick_and_says_it(browser):
    """그림 파일을 받지 못하면 정한 기록은 두고(다시 정하지 않는다, 설계 §7 경우 6-3) 「그림을 받지 못했습니다.」다."""
    ctx, _ = _context(browser, art={"fail": "pic"})
    try:
        page = ctx.new_page()
        _open_home(page)
        _enter_stats(page)
        _wait_status(page, "그림을 받지 못했습니다.")
        assert _rounds(page)["1"]["p"] == FIRST
    finally:
        ctx.close()


def test_offline_first_open_does_not_pick(browser):
    """인터넷에 연결되지 않았고 이번 회차의 그림이 없으면 정하지 않고 「인터넷에 연결되면 이번 회차의 그림을 받습니다.」다."""
    offline = "Object.defineProperty(Navigator.prototype, 'onLine', { configurable: true, get: () => false });"
    ctx, art = _context(browser, reading={"counts": {"dev": {"gen": [1] * 50}}}, extra=offline)
    try:
        page = ctx.new_page()
        _open_home(page)
        _enter_stats(page)
        _wait_status(page, "인터넷에 연결되면 이번 회차의 그림을 받습니다.")
        assert _rounds(page) is None
        assert "art.json" not in art.get("requests", [])
        assert page.get_by_role("button", name="다시 시도").is_hidden()
    finally:
        ctx.close()


# ── 완독 직후와 다음 회차(ADR-102 §4) ──

def test_just_finished_shows_the_whole_picture_with_its_title(browser):
    """완독 직후(앞 회차를 마친 뒤 센 장이 없다)에는 정하지 않고 앞 회차의 그림 전체와 그 제목, 작가, 연도를 보인다. 최근 완독일이 있다."""
    done = int(time.time()) - 3600
    reading = {"counts": _all_read(), "cheered": 1, "rounds": {"1": {"p": FIRST, "t": 100, "done": done}}}
    ctx, art = _context(browser, reading=reading)
    try:
        page = ctx.new_page()
        _open_home(page)
        _enter_stats(page)
        _wait_status(page, "첫 번째 완독 그림입니다. 다음 회차를 읽기 시작하면 새 그림이 나옵니다.")
        assert page.locator(".stats-caption-title").inner_text() == "시험 그림 띠"
        assert page.locator(".stats-caption-by").inner_text() == "시험 작가, 2026년"
        last = TOTAL - 1
        assert _close(_pixel(page, last), _picture_color(FIRST, last))
        assert list(_rounds(page)) == ["1"], "새 그림을 정하지 않는다"
        assert "art.json" not in art.get("requests", [])
        labels = [n.split("\n")[0] for n in page.locator(".stats-number").all_inner_texts()]
        assert labels == ["완독", "최근 완독", "이번 회차"]
    finally:
        ctx.close()


def test_next_round_gets_a_picture_other_than_first(browser):
    """앞 회차를 마친 뒤 장을 세었으면 새 그림을 정한다. 처음 그림은 쓴 그림이라 다른 그림이다. 그림의 제목은 보이지 않는다."""
    done = int(time.time()) - 7200
    counts = _all_read()
    counts["dev"]["gen"][0] = 2
    reading = {"counts": counts, "cheered": 1, "rounds": {"1": {"p": FIRST, "t": 100, "done": done}},
               "log": [[done + 60, "gen", 1, 120]]}
    ctx, _ = _context(browser, reading=reading)
    try:
        page = ctx.new_page()
        _open_home(page)
        _enter_stats(page)
        _wait_picture(page)
        assert _rounds(page)["2"]["p"] == SECOND
        gen1 = _cell_of("gen", 1)
        assert _close(_pixel(page, gen1), _picture_color(SECOND, gen1))
        assert page.locator(".stats-caption").is_hidden()
        assert page.locator(".stats-save").is_hidden(), "그림 저장은 완독 직후에만"
    finally:
        ctx.close()


def test_dark_theme_covers_with_black(browser):
    """다크 테마의 가림 색은 `#000000`이다(설계 §9)."""
    ctx, _ = _context(browser, reading={"counts": {"dev": {"gen": [1] * 50}}}, theme="dark")
    try:
        page = ctx.new_page()
        _open_home(page)
        _enter_stats(page)
        _wait_picture(page)
        assert _close(_pixel(page, _cell_of("exod", 1)), COVER_DARK, tol=0)
        gen1 = _cell_of("gen", 1)
        assert _close(_pixel(page, gen1), _picture_color(FIRST, gen1))
    finally:
        ctx.close()


def test_two_tabs_of_one_device_show_one_picture_and_follow_each_other(browser):
    """같은 기기의 두 탭은 같은 그림이고 회차의 기록은 하나다. 한 탭이 읽은 기록을 저장하면 다른 탭의 통계 화면이 다시 그린다(`storage`
    이벤트, 설계 §7 경우 8)."""
    ctx, _ = _context(browser, reading={"counts": {"dev": {"gen": [1] * 49}}})
    try:
        a = ctx.new_page()
        _open_home(a)
        _enter_stats(a)
        _wait_picture(a)
        picked = _rounds(a)
        b = ctx.new_page()
        _open_home(b)
        _enter_stats(b)
        _wait_picture(b)
        assert _rounds(b) == picked and list(picked) == ["1"], "둘째 탭은 첫 탭이 정한 기록을 그대로 쓴다"
        gen50 = _cell_of("gen", 50)
        assert _close(_pixel(a, gen50), COVER_LIGHT)
        b.evaluate("() => { const r = window.syncStoreV2.loadReading(); r.counts.dev.gen.push(1); window.syncStoreV2.saveReading(r); }")
        a.wait_for_function(PIXEL.replace("(i) =>", "() => ((i) =>", 1) + f")({gen50})[0] !== {COVER_LIGHT[0]}", timeout=10_000)
        assert _close(_pixel(a, gen50), _picture_color(FIRST, gen50))
    finally:
        ctx.close()


LAST_CARD_CLEARS_THE_TAB_BAR = """async () => {
    window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const card = [...document.querySelectorAll('.stats-view .stats-card')].filter((e) => !e.hidden).at(-1).getBoundingClientRect();
    const bar = document.getElementById('tab-dock').getBoundingClientRect();
    return { cardBottom: card.bottom, barTop: bar.top }; }"""


def test_scrolled_to_the_end_the_last_card_clears_the_tab_bar(browser):
    """끝까지 스크롤하면 마지막 카드(숫자)가 떠 있는 탭 바 위로 다 올라온다. 완독 직후(그림 아래 제목까지 있는 가장 긴 화면)와 320px의
    가장 큰 글자에서 본다. 안전 영역은 다른 화면과 같은 `#app`의 아래 여백이 맡는다."""
    done = int(time.time()) - 3600
    reading = {"counts": _all_read(), "cheered": 1, "rounds": {"1": {"p": FIRST, "t": 100, "done": done}}}
    for size, font in (({"width": 390, "height": 844}, None), ({"width": 320, "height": 568}, 24)):
        ctx = browser.new_context(viewport=size, user_agent=IPHONE_UA, has_touch=True, is_mobile=True)
        doc = {"reading": reading}
        init = f"localStorage.setItem('bible-bookmarks-v2', {json.dumps(json.dumps(doc))});"
        if font:
            init += f"localStorage.setItem('bible-font-size', '{font}');"
        ctx.add_init_script(CLEAR_APP_STORAGE + init)
        _route_art(ctx, {})
        try:
            page = ctx.new_page()
            _open_home(page)
            _enter_stats(page)
            _wait_status(page, "첫 번째 완독 그림입니다. 다음 회차를 읽기 시작하면 새 그림이 나옵니다.")
            got = page.evaluate(LAST_CARD_CLEARS_THE_TAB_BAR)
            assert got["cardBottom"] <= got["barTop"], (size, font, got)
        finally:
            ctx.close()


def test_a_merge_while_the_picture_is_fetched_shows_the_merged_picture(browser):
    """그림을 받는 동안 동기화가 이번 회차에 다른 기기의 그림을 남기면(설계 §7 경우 2, 4), 받기가 끝난 뒤 정하기를 다시 해 남은 그림을
    보인다. 받는 중에 들어온 다시 그리기를 버리지 않는다."""
    held = []
    ctx, art = _context(browser, reading={"counts": {"dev": {"gen": [1] * 50}}})

    def hold_first(route):
        if route.request.url.endswith(f"/data/art/{FIRST}.json") and not held:
            held.append(route)   # 대답하지 않고 둔다
            return
        route.fallback()
    ctx.route(re.compile(r".*/data/art/.*\.json$"), hold_first)
    try:
        page = ctx.new_page()
        _open_home(page)
        _enter_stats(page)
        page.wait_for_function("() => document.querySelector('.stats-status-text')?.textContent === '그림을 받고 있습니다.'")
        for _ in range(50):
            if held:
                break
            page.wait_for_timeout(100)
        assert held, "처음 그림의 요청을 붙잡았다"
        # 동기화가 합친 기록: 같은 회차에 연결한 채 정한 다른 그림(c가 있는 쪽이 남는다)
        page.evaluate(f"""() => {{ const r = window.syncStoreV2.loadReading();
            r.rounds = {{ "1": {{ p: "{SECOND}", t: 5, c: 1 }} }}; window.syncStoreV2.saveReading(r); window.readingStats.refresh(); }}""")
        held[0].fulfill(status=200, content_type="application/json", body=(ART_DIR / f"{FIRST}.json").read_text())
        gen1 = _cell_of("gen", 1)
        page.wait_for_function(PIXEL.replace("(i) =>", "() => ((i) =>", 1) + f")({gen1}).join() === '{','.join(map(str, _picture_color(SECOND, gen1)))}'",
                               timeout=10_000)
        assert _rounds(page)["1"]["p"] == SECOND
    finally:
        ctx.close()


# ── 확대와 옮기기, 칸 누르기(6단계, ADR-102 §8, 설계 §13, §15) ──
# 격자는 그린 상태를 `canvas`의 data 속성에 내놓는다(reading-grid.js `mountGridCanvas`): `data-cell` 칸 하나의 화면 크기(CSS px),
# `data-origin` 격자의 왼쪽 위 모서리의 자리, `data-labels` 그 프레임에 그린 책 이름과 절 번호의 수. 손가락은 CDP의 터치 이벤트로
# 흉내 낸다(브라우저가 실제 터치처럼 스크롤과 확대를 판단한다).

GRID = ".stats-grid"
ZOOM_IN = ".stats-zoom-btn[aria-label='확대']"
ZOOM_OUT = ".stats-zoom-btn[aria-label='축소']"
ZOOM_FIT = ".stats-zoom-btn[aria-label='전체 보기']"


def _cell(page):
    return float(page.eval_on_selector(GRID, "c => c.dataset.cell"))


def _origin(page):
    return tuple(float(v) for v in page.eval_on_selector(GRID, "c => c.dataset.origin").split(","))


def _whole_view_corner(page):
    """전체 보기의 자리: 왼쪽 끝, 세로는 `canvas`의 높이를 정수로 반올림해 생기는 0.5px 안이다."""
    ox, oy = _origin(page)
    return ox == 0 and abs(oy) <= 0.5


def _labels(page):
    return tuple(int(v) for v in page.eval_on_selector(GRID, "c => c.dataset.labels || '0,0'").split(","))


def _wait_cell(page, pred, timeout=5_000):
    """`data-cell`이 `pred`(JS 식, 값은 c)를 만족할 때까지."""
    page.wait_for_function(f"() => {{ const c = parseFloat(document.querySelector('{GRID}')?.dataset.cell || '0'); return {pred}; }}", timeout=timeout)


def _disabled(page, sel):
    return page.get_attribute(sel, "aria-disabled") == "true"


def _wait_disabled(page, sel, disabled=True):
    """단추의 aria-disabled. 단추로 바꾸는 확대는 여러 프레임에 걸치므로, 끝 프레임이 그려질 때까지 기다린다."""
    page.wait_for_function("([s, d]) => (document.querySelector(s)?.getAttribute('aria-disabled') === 'true') === d", arg=[sel, disabled])


def _grid_box(page):
    return page.locator(GRID).bounding_box()


def _touch(cdp, kind, points):
    cdp.send("Input.dispatchTouchEvent", {"type": kind, "touchPoints": [{"x": x, "y": y, "id": i} for i, (x, y) in enumerate(points)]})


def _touch_drag(page, cdp, start, end, steps=12):
    _touch(cdp, "touchStart", [start])
    for k in range(1, steps + 1):
        t = k / steps
        _touch(cdp, "touchMove", [(start[0] + (end[0] - start[0]) * t, start[1] + (end[1] - start[1]) * t)])
        page.wait_for_timeout(16)
    _touch(cdp, "touchEnd", [])
    page.wait_for_timeout(300)


def _tap_cell_zoomed(page, i):
    """확대한 격자에서 칸 `i`를 방향 키로 틀 안에 들여온 뒤 누른다(한 번에 틀의 5분의 1씩 옮긴다)."""
    b = _grid_box(page)
    s = _cell(page)
    page.focus(GRID)
    for _ in range(60):
        ox, oy = _origin(page)
        x, y = ox + (i % COLS + 0.5) * s, oy + (i // COLS + 0.5) * s
        if s / 2 <= x <= b["width"] - s / 2 and s / 2 <= y <= b["height"] - s / 2:
            break
        page.keyboard.press("ArrowUp" if y < s else "ArrowDown" if y > b["height"] - s else "ArrowLeft" if x < s else "ArrowRight")
        page.wait_for_timeout(30)
    page.touchscreen.tap(b["x"] + x, b["y"] + y)


def _stats_page(browser, *, reading=None, phone=True, theme=None, art=None, viewport=None, reduced=False):
    ctx, state = _context(browser, reading=reading, phone=phone, theme=theme, art=art)
    page = ctx.new_page()
    if viewport:
        page.set_viewport_size(viewport)
    if reduced:
        page.emulate_media(reduced_motion="reduce")
    _open_home(page, phone)
    _enter_stats(page, phone)
    return ctx, page, state


def test_zoom_buttons_double_the_cells_and_zoom_out_and_back_to_the_whole_view(browser):
    """처음은 전체 보기(칸 = 그림의 폭 / 157)이고 축소와 전체 보기는 누를 수 없다. 확대는 한 번에 2배, 축소는 절반, 전체 보기는 처음으로.
    칸 40px에서 확대를 누를 수 없다. 단추는 44px 이상이다."""
    ctx, page, _ = _stats_page(browser, reading={"counts": {"dev": {"gen": [1] * 50}}})
    try:
        _wait_picture(page)
        width = _grid_box(page)["width"]
        fit = _cell(page)
        assert abs(fit - width / COLS) < 0.01, (fit, width)
        assert _disabled(page, ZOOM_OUT) and _disabled(page, ZOOM_FIT) and not _disabled(page, ZOOM_IN)
        for sel in (ZOOM_IN, ZOOM_OUT, ZOOM_FIT):
            b = page.locator(sel).bounding_box()
            assert b["width"] >= 44 and b["height"] >= 44, (sel, b)
        page.click(ZOOM_IN)
        _wait_cell(page, f"Math.abs(c - {fit * 2}) < 0.02")
        assert not _disabled(page, ZOOM_OUT) and not _disabled(page, ZOOM_FIT)
        assert page.evaluate("() => document.querySelector('.stats-grid').classList.contains('is-zoomed')")
        page.click(ZOOM_OUT)
        _wait_cell(page, f"Math.abs(c - {fit}) < 0.02")
        _wait_disabled(page, ZOOM_OUT)
        page.click(ZOOM_OUT, force=True)   # aria-disabled: nothing happens, the focus stays on it
        page.wait_for_timeout(300)
        assert abs(_cell(page) - fit) < 0.02
        assert page.evaluate("() => document.activeElement?.getAttribute('aria-label')") == "축소"
        for _ in range(6):
            if _disabled(page, ZOOM_IN):
                break
            page.click(ZOOM_IN)
            page.wait_for_timeout(300)
        _wait_cell(page, "Math.abs(c - 40) < 0.02")
        _wait_disabled(page, ZOOM_IN)
        page.click(ZOOM_FIT)
        _wait_disabled(page, ZOOM_FIT)
        assert abs(_cell(page) - fit) < 0.01
        assert _whole_view_corner(page)
    finally:
        ctx.close()


def test_reduced_motion_zooms_at_once(browser):
    """움직임을 줄이는 설정에서는 단추로 확대할 때 중간 크기를 거치지 않고 바로 바뀐다. 설정이 없으면 여러 프레임에 걸쳐 바뀐다."""
    record = """() => { const c = document.querySelector('.stats-grid'); window.__cells = [];
        new MutationObserver(() => window.__cells.push(c.dataset.cell)).observe(c, { attributes: true, attributeFilter: ['data-cell'] }); }"""
    for reduced in (True, False):
        ctx, page, _ = _stats_page(browser, reading={"counts": {"dev": {"gen": [1] * 50}}}, reduced=reduced)
        try:
            _wait_picture(page)
            fit = _cell(page)
            page.evaluate(record)
            page.click(ZOOM_IN)
            _wait_cell(page, f"Math.abs(c - {fit * 2}) < 0.02")
            page.wait_for_timeout(300)
            seen = page.evaluate("() => window.__cells")
            if reduced:
                assert len(seen) == 1 and abs(float(seen[0]) - fit * 2) < 0.02, seen
            else:
                assert len(seen) >= 3, seen
        finally:
            ctx.close()


def test_a_swipe_over_the_whole_view_scrolls_the_page(browser):
    """확대하지 않은 동안 그림 위에서 위로 쓸면 화면이 스크롤되고 그림은 그대로다(touch-action: pan-x pan-y)."""
    ctx, page, _ = _stats_page(browser, reading={"counts": {"dev": {"gen": [1] * 50}}}, viewport={"width": 390, "height": 600})
    try:
        _wait_picture(page)
        page.wait_for_timeout(2600)   # the launch screen
        cdp = ctx.new_cdp_session(page)
        b = _grid_box(page)
        x, y = b["x"] + b["width"] / 2, min(b["y"] + b["height"] - 20, 560)
        before = page.evaluate("() => window.scrollY")
        corner = _origin(page)
        _touch_drag(page, cdp, (x, y), (x, y - 200))
        page.wait_for_timeout(500)
        assert page.evaluate("() => window.scrollY") > before + 50
        assert _origin(page) == corner
        assert page.locator(".stats-cell-line").is_hidden(), "a swipe is not a press"
    finally:
        ctx.close()


def test_a_drag_while_zoomed_moves_the_picture_and_not_the_page(browser):
    """확대한 동안 한 손가락으로 끌면 그림이 손가락을 따라 옮겨지고 화면은 스크롤되지 않는다. 끈 손가락을 떼도 칸을 누른 것이 아니다.
    틀 밖으로는 나가지 않는다."""
    ctx, page, _ = _stats_page(browser, reading={"counts": {"dev": {"gen": [1] * 50}}})
    try:
        _wait_picture(page)
        page.wait_for_timeout(2600)
        page.click(ZOOM_IN)
        fit = _grid_box(page)["width"] / COLS
        _wait_cell(page, f"Math.abs(c - {fit * 2}) < 0.02")
        page.wait_for_timeout(300)
        ox, oy = _origin(page)
        cdp = ctx.new_cdp_session(page)
        b = _grid_box(page)
        cx, cy = b["x"] + b["width"] / 2, b["y"] + 200
        scroll = page.evaluate("() => window.scrollY")
        _touch_drag(page, cdp, (cx, cy), (cx + 60, cy + 40))
        nx, ny = _origin(page)
        # The first TAP_SLOP (8px) of the move is not followed: the rest is.
        assert 45 <= nx - ox <= 61 and 25 <= ny - oy <= 41, ((ox, oy), (nx, ny))
        assert page.evaluate("() => window.scrollY") == scroll
        assert page.locator(".stats-cell-line").is_hidden()
        _touch_drag(page, cdp, (cx, cy), (cx + 600, cy + 600))
        assert _origin(page) == (0.0, 0.0), "the corner stops at the frame's corner"
    finally:
        ctx.close()


def test_two_fingers_spread_zoom_about_their_middle(browser):
    """두 손가락을 벌리면 그 거리의 비율만큼 확대된다(Chromium의 터치 포인터 둘). 화면은 확대되지 않고 스크롤되지 않는다."""
    ctx, page, _ = _stats_page(browser, reading={"counts": {"dev": {"gen": [1] * 50}}})
    try:
        _wait_picture(page)
        page.wait_for_timeout(2600)
        fit = _cell(page)
        cdp = ctx.new_cdp_session(page)
        b = _grid_box(page)
        cx, cy = b["x"] + b["width"] / 2, b["y"] + 200
        scroll = page.evaluate("() => window.scrollY")
        _touch(cdp, "touchStart", [(cx - 20, cy), (cx + 20, cy)])
        for k in range(1, 11):
            d = 20 + 6 * k   # 40px apart → 160px apart
            _touch(cdp, "touchMove", [(cx - d, cy), (cx + d, cy)])
            page.wait_for_timeout(16)
        _touch(cdp, "touchEnd", [])
        page.wait_for_timeout(300)
        got = _cell(page)
        assert 3.5 * fit <= got <= 4.05 * fit, (fit, got)
        assert page.evaluate("() => window.scrollY") == scroll
        assert page.evaluate("() => window.visualViewport.scale") == 1
        assert page.locator(".stats-cell-line").is_hidden(), "a pinch is not a press"
    finally:
        ctx.close()


def test_pressing_a_cell_names_it_and_says_it(browser):
    """칸을 누르면 그림 아래의 한 줄에 「창세기 1:1 · 읽음」이 보이고 스크린 리더에는 「창세기 1장 1절, 읽음」을 알린다. 읽지 않은 칸은
    「· 아직 읽지 않음」이다. 상태의 한 줄과는 따로다. 마지막 칸은 마지막 책의 마지막 절이다(격자 밖을 누르면 한 줄이 사라지는 것은
    유닛 시험 `cellAtPoint`가 본다). 마지막 줄은 다 차지 않을 수 있다: 데이터 저장소 PR #137(2026-12-26)이 집회 29:15의 중복을
    지워 절 항목이 35,481개가 되었고, 오른쪽 아래 끝의 한 칸이 빈다. 그래서 끝 자리가 아니라 마지막 칸의 자리를 누른다."""
    ctx, page, _ = _stats_page(browser, reading={"counts": {"dev": {"gen": [1]}}})
    try:
        _wait_picture(page)
        page.wait_for_timeout(2600)
        b = _grid_box(page)
        page.touchscreen.tap(b["x"] + 1, b["y"] + 1)
        page.wait_for_function("() => document.querySelector('.stats-cell-line')?.textContent === '창세기 1:1 · 읽음'")
        page.wait_for_function("() => document.getElementById('a11y-announce')?.textContent === '창세기 1장 1절, 읽음'")
        assert page.locator(".stats-status").is_hidden()
        # Genesis 2:1, unread.
        i = _cell_of("gen", 2)
        cw = b["width"] / COLS
        page.touchscreen.tap(b["x"] + (i % COLS + 0.5) * cw, b["y"] + (i // COLS + 0.5) * cw)
        page.wait_for_function("() => document.querySelector('.stats-cell-line')?.textContent === '창세기 2:1 · 아직 읽지 않음'")
        last = BOOKS[-1]
        i = TOTAL - 1
        page.touchscreen.tap(b["x"] + (i % COLS + 0.5) * cw, b["y"] + (i // COLS + 0.5) * cw)
        page.wait_for_function("(p) => (document.querySelector('.stats-cell-line')?.textContent || '').startsWith(p)",
                               arg=f"{last['name_ko']} {last['chapter_count']}:")
    finally:
        ctx.close()


def test_a_press_after_zooming_and_moving_names_the_cell_under_the_finger(browser):
    """확대하고 옮긴 뒤에도 누른 자리의 칸을 고른다: 시편 1:1(그 장의 첫 칸)을 4배로 확대해 방향 키로 화면에 들여온 뒤 누른다."""
    ctx, page, _ = _stats_page(browser, reading={"counts": {"dev": {"ps": [1]}}})
    try:
        _wait_picture(page)
        page.wait_for_timeout(2600)
        i = _cell_of("ps", 1)
        b = _grid_box(page)
        fit = b["width"] / COLS
        # Zoom ×4 about the canvas centre, then find the cell's spot from the view the grid reports.
        page.click(ZOOM_IN)
        _wait_cell(page, f"Math.abs(c - {fit * 2}) < 0.02")
        page.click(ZOOM_IN)
        _wait_cell(page, f"Math.abs(c - {fit * 4}) < 0.02")
        page.wait_for_timeout(300)
        s = _cell(page)
        ox, oy = _origin(page)
        x, y = ox + (i % COLS + 0.5) * s, oy + (i // COLS + 0.5) * s
        if not (0 <= x <= b["width"] and 0 <= y <= b["height"]):
            # Move the cell into view with the keys: one arrow is a fifth of the frame.
            page.focus(GRID)
            for _ in range(40):
                ox, oy = _origin(page)
                x, y = ox + (i % COLS + 0.5) * s, oy + (i // COLS + 0.5) * s
                if 0 <= y <= b["height"] and 0 <= x <= b["width"]:
                    break
                page.keyboard.press("ArrowUp" if y < 0 else "ArrowDown" if y > b["height"] else "ArrowLeft" if x < 0 else "ArrowRight")
                page.wait_for_timeout(50)
        page.touchscreen.tap(b["x"] + x, b["y"] + y)
        page.wait_for_function("() => document.querySelector('.stats-cell-line')?.textContent === '시편 1:1 · 읽음'")
    finally:
        ctx.close()


def test_book_names_from_4px_and_verse_numbers_from_16px(browser):
    """칸이 4px 아래면 책 이름과 절 번호를 그리지 않고, 4px 이상이면 책 이름, 16px 이상이면 절 번호(보이는 장의 파일을 받은 뒤)를
    그린다. 경계선은 `--grid-line`의 색으로 그려진다."""
    ctx, page, _ = _stats_page(browser, reading={"counts": {"dev": {"gen": [1] * 50}}})
    line_pixels = """(rgb) => { const c = document.querySelector('.stats-grid');
        const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0;
        for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - rgb[0]) <= 2 && Math.abs(d[i + 1] - rgb[1]) <= 2 && Math.abs(d[i + 2] - rgb[2]) <= 2) n++;
        return n; }"""
    try:
        _wait_picture(page)
        fit = _cell(page)
        assert fit < 4
        assert _labels(page) == (0, 0)
        assert page.evaluate(line_pixels, [0x3D, 0x39, 0x34]) == 0
        page.click(ZOOM_IN)
        _wait_cell(page, "c >= 4 && c < 14")
        page.wait_for_timeout(200)
        books, verses = _labels(page)
        assert books > 0 and verses == 0, (books, verses)
        assert page.evaluate(line_pixels, [0x3D, 0x39, 0x34]) > 100, "book boundaries in --grid-line"
        page.click(ZOOM_IN)
        page.click(ZOOM_IN)
        _wait_cell(page, "c >= 16")
        page.wait_for_function(f"() => parseInt((document.querySelector('{GRID}').dataset.labels || '0,0').split(',')[1], 10) > 50", timeout=10_000)
    finally:
        ctx.close()


def test_keys_on_the_focused_picture_zoom_and_move_it(browser):
    """그림은 Tab으로 포커스를 받고 포커스 표시가 있다. +, -로 확대와 축소, 방향 키로 옮기기, 0으로 전체 보기. 확대하지 않은 동안 방향 키는
    그림을 옮기지 않는다(화면의 스크롤)."""
    ctx, page, _ = _stats_page(browser, reading={"counts": {"dev": {"gen": [1] * 50}}}, phone=False)
    try:
        _wait_picture(page)
        assert page.get_attribute(GRID, "tabindex") == "0"
        # The picture is the control before the zoom buttons in the tab order.
        page.focus(ZOOM_IN)
        page.keyboard.press("Shift+Tab")
        assert page.evaluate("() => document.activeElement?.classList.contains('stats-grid')")
        assert page.evaluate("() => document.activeElement.matches(':focus-visible') && getComputedStyle(document.activeElement).outlineStyle") == "solid"
        fit = _cell(page)
        page.keyboard.press("ArrowRight")
        assert _whole_view_corner(page)
        page.keyboard.press("+")
        _wait_cell(page, f"Math.abs(c - {fit * 2}) < 0.02")
        page.wait_for_timeout(300)   # the step's last frame
        ox, oy = _origin(page)
        page.keyboard.press("ArrowRight")
        page.wait_for_timeout(100)
        nx, ny = _origin(page)
        assert nx < ox and ny == oy, ((ox, oy), (nx, ny))
        page.keyboard.press("ArrowDown")
        page.wait_for_timeout(100)
        assert _origin(page)[1] < ny
        page.keyboard.press("-")
        _wait_cell(page, f"Math.abs(c - {fit}) < 0.02")
        page.keyboard.press("+")
        page.keyboard.press("+")
        _wait_cell(page, f"Math.abs(c - {fit * 4}) < 0.02")
        page.keyboard.press("0")
        _wait_disabled(page, ZOOM_FIT)
        assert _whole_view_corner(page)
    finally:
        ctx.close()


def test_ctrl_wheel_zooms_and_the_wheel_alone_scrolls(browser):
    """PC: Ctrl과 휠(트랙패드의 두 손가락 벌리기)로 포인터 자리를 중심으로 확대하고, 휠만 굴리면 확대한 동안에도 화면이 스크롤된다.
    확대한 동안 마우스로 끌면 옮겨진다."""
    ctx, page, _ = _stats_page(browser, reading={"counts": {"dev": {"gen": [1] * 50}}}, phone=False)
    try:
        _wait_picture(page)
        page.wait_for_timeout(2600)
        fit = _cell(page)
        b = _grid_box(page)
        page.mouse.move(b["x"] + 100, b["y"] + 100)
        page.keyboard.down("Control")
        page.mouse.wheel(0, -100)
        page.keyboard.up("Control")
        _wait_cell(page, f"Math.abs(c - {fit * 2}) < 0.02")
        assert page.evaluate("() => window.visualViewport.scale") == 1
        before = page.evaluate("() => window.scrollY")
        page.mouse.wheel(0, 200)
        page.wait_for_timeout(400)
        assert page.evaluate("() => window.scrollY") > before
        assert abs(_cell(page) - fit * 2) < 0.02
        b = _grid_box(page)
        ox, oy = _origin(page)
        page.mouse.move(b["x"] + 300, b["y"] + 300)
        page.mouse.down()
        page.mouse.move(b["x"] + 250, b["y"] + 260, steps=5)
        page.mouse.up()
        nx, ny = _origin(page)
        assert nx < ox and ny < oy
        assert page.locator(".stats-cell-line").is_hidden(), "a drag is not a press"
    finally:
        ctx.close()


def test_the_two_colour_grid_zooms_and_names_cells_the_same(browser):
    """그림을 받지 못한 두 가지 색의 격자에서도 확대와 칸 누르기가 같게 동작한다."""
    ctx, page, _ = _stats_page(browser, reading={"counts": {"dev": {"gen": [1]}}}, art={"fail": "pic"})
    try:
        _wait_status(page, "그림을 받지 못했습니다.")
        page.wait_for_timeout(2600)
        fit = _cell(page)
        page.click(ZOOM_IN)
        _wait_cell(page, f"Math.abs(c - {fit * 2}) < 0.02")
        page.click(ZOOM_FIT)
        _wait_disabled(page, ZOOM_FIT)
        b = _grid_box(page)
        page.touchscreen.tap(b["x"] + 1, b["y"] + 1)
        page.wait_for_function("() => document.querySelector('.stats-cell-line')?.textContent === '창세기 1:1 · 읽음'")
        assert page.locator(".stats-status-text").text_content() == "그림을 받지 못했습니다."
    finally:
        ctx.close()


def test_dark_theme_draws_lines_in_the_dark_line_colour(browser):
    """다크 테마의 경계선은 다크의 `--grid-line`(#d6cfc4)이고 가림 색은 검정 그대로다."""
    ctx, page, _ = _stats_page(browser, reading={"counts": {"dev": {"gen": [1] * 50}}}, theme="dark")
    try:
        _wait_picture(page)
        page.click(ZOOM_IN)
        _wait_cell(page, "c >= 4")
        page.wait_for_timeout(200)
        n = page.evaluate("""() => { const c = document.querySelector('.stats-grid');
            const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let n = 0;
            for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - 0xd6) <= 2 && Math.abs(d[i + 1] - 0xcf) <= 2 && Math.abs(d[i + 2] - 0xc4) <= 2) n++;
            return n; }""")
        assert n > 100
        assert page.evaluate("() => getComputedStyle(document.querySelector('.stats-grid')).getPropertyValue('--grid-cover').trim()") == "#000000"
    finally:
        ctx.close()


def test_a_displaced_verse_is_named_as_the_chapter_screen_prints_it(browser):
    """옮겨 실린 절(이사야 40장 안의 41:6)은 장 화면의 번호 그대로 「이사야 41:6」이다. 같은 장의 다른 칸은 장 파일을 이미 받았으므로
    누르자마자 알린다."""
    ctx, page, _ = _stats_page(browser, reading={"counts": {"dev": {"isa": [0] * 39 + [1]}}})
    try:
        _wait_picture(page)
        page.wait_for_timeout(2600)
        verses = json.loads((ROOT / "data" / "bible" / "isa-40.json").read_text())["verses"]
        unit = next(k for k, v in enumerate(verses) if v.get("chapter_ref") == 41 and v["number"] == 6)
        fit = _cell(page)
        for n in (2, 4, 8):
            page.click(ZOOM_IN)
            _wait_cell(page, f"Math.abs(c - {min(40, fit * n)}) < 0.05")
        page.wait_for_timeout(300)
        _tap_cell_zoomed(page, _cell_of("isa", 40, unit))
        page.wait_for_function("() => document.querySelector('.stats-cell-line')?.textContent === '이사야 41:6 · 읽음'")
        page.wait_for_function("() => document.getElementById('a11y-announce')?.textContent === '이사야 41장 6절, 읽음'")
        _tap_cell_zoomed(page, _cell_of("isa", 40, 0))
        page.wait_for_function("() => document.getElementById('a11y-announce')?.textContent === '이사야 40장 1절, 읽음'", timeout=2_000)
    finally:
        ctx.close()


def test_lifting_one_of_two_fingers_goes_on_moving_with_the_other(browser):
    """두 손가락으로 확대하다 한 손가락을 떼면 남은 손가락으로 바로 옮겨진다. 그 손짓은 누르기가 아니다."""
    ctx, page, _ = _stats_page(browser, reading={"counts": {"dev": {"gen": [1] * 50}}})
    try:
        _wait_picture(page)
        page.wait_for_timeout(2600)
        cdp = ctx.new_cdp_session(page)
        b = _grid_box(page)
        cx, cy = b["x"] + b["width"] / 2, b["y"] + 200
        a, z = [cx - 20, cy], [cx + 20, cy]
        _touch(cdp, "touchStart", [a, z])
        for k in range(1, 11):
            a[0] -= 6
            z[0] += 6
            _touch(cdp, "touchMove", [a, z])
            page.wait_for_timeout(16)
        # touchEnd names the point that lifts (id 1, the second finger); the first stays down.
        cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": [{"x": z[0], "y": z[1], "id": 1}]})
        page.wait_for_timeout(100)
        before = _origin(page)
        for k in range(1, 11):
            a[1] += 4
            _touch(cdp, "touchMove", [a])
            page.wait_for_timeout(16)
        _touch(cdp, "touchEnd", [])
        page.wait_for_timeout(300)
        after = _origin(page)
        assert after[1] > before[1] + 20, (before, after)
        assert page.locator(".stats-cell-line").is_hidden()
    finally:
        ctx.close()


def test_a_theme_change_keeps_the_zoom_and_place(browser):
    """확대하고 옮긴 채 테마가 바뀌어도(가림 색을 다시 칠한다) 배율과 자리는 그대로다."""
    ctx, page, _ = _stats_page(browser, reading={"counts": {"dev": {"gen": [1] * 50}}})
    try:
        _wait_picture(page)
        page.click(ZOOM_IN)
        page.click(ZOOM_IN)
        page.wait_for_timeout(600)
        page.focus(GRID)
        page.keyboard.press("ArrowRight")
        page.keyboard.press("ArrowDown")
        page.wait_for_timeout(100)
        cell, origin = _cell(page), _origin(page)
        page.evaluate("() => { document.documentElement.dataset.theme = 'dark'; }")
        page.wait_for_timeout(300)
        assert _cell(page) == cell and _origin(page) == origin
    finally:
        ctx.close()


def test_on_a_small_phone_the_cell_line_drops_whole_below_the_buttons_and_clears_the_tab_bar(browser):
    """320×568의 가장 큰 글자: 누른 칸의 한 줄은 늘 단추 아래의 제 줄에 있고(이슈 #1235) 낱말 가운데에서 끊기지 않는다. 끝까지
    스크롤하면 단추, 그 한 줄, 숫자 카드가 떠 있는 탭 바 위로 다 올라온다."""
    ctx = browser.new_context(viewport={"width": 320, "height": 568}, user_agent=IPHONE_UA, has_touch=True, is_mobile=True)
    doc = {"reading": {"counts": {"dev": {"ps": [1] * 150}}}}
    ctx.add_init_script(CLEAR_APP_STORAGE + f"localStorage.setItem('bible-bookmarks-v2', {json.dumps(json.dumps(doc))});"
                        "localStorage.setItem('bible-font-size', '24');")
    _route_art(ctx, {})
    try:
        page = ctx.new_page()
        _open_home(page)
        _enter_stats(page)
        _wait_picture(page)
        page.wait_for_timeout(2600)
        # 시편 119:176, the longest place: 「시편 119:176 · 읽음」.
        i = _cell_of("ps", 119, sum(1 for _ in json.loads((ROOT / "data" / "bible" / "ps-119.json").read_text())["verses"]) - 1)
        b = _grid_box(page)
        cw = b["width"] / COLS
        page.touchscreen.tap(b["x"] + (i % COLS + 0.5) * cw, b["y"] + (i // COLS + 0.5) * cw)
        page.wait_for_function("() => (document.querySelector('.stats-cell-line')?.textContent || '').startsWith('시편 119:')")
        got = page.evaluate("""() => {
            const line = document.querySelector('.stats-cell-line'), zoom = document.querySelector('.stats-zoom');
            const l = line.getBoundingClientRect(), z = zoom.getBoundingClientRect();
            // Each word on one text line: a range over the word has one box.
            const text = line.firstChild, words = []; let at = 0;
            for (const w of line.textContent.split(' ')) {
                const r = document.createRange(); r.setStart(text, at); r.setEnd(text, at + w.length);
                words.push({ w, boxes: [...r.getClientRects()].filter((x) => x.width > 0).length }); at += w.length + 1;
            }
            const lineH = parseFloat(getComputedStyle(line).lineHeight) || 20;
            return { below: l.top >= z.bottom - 0.5, beside: l.top < z.bottom && l.bottom > z.top, oneLine: l.height < lineH * 1.5, words }; }""")
        assert all(w["boxes"] == 1 for w in got["words"]), got
        assert got["below"] and not got["beside"], got
        page.evaluate("() => window.scrollTo(0, document.scrollingElement.scrollHeight)")
        page.wait_for_timeout(500)
        clear = page.evaluate("""() => { const bar = document.querySelector('#tab-dock').getBoundingClientRect().top;
            const bottom = (sel) => document.querySelector(sel).getBoundingClientRect().bottom;
            return { bar, zoom: bottom('.stats-zoom'), line: bottom('.stats-cell-line'), numbers: bottom('.stats-numbers') }; }""")
        assert max(clear["zoom"], clear["line"], clear["numbers"]) <= clear["bar"], clear
    finally:
        ctx.close()


def test_the_screen_uses_the_ui_font_as_the_settings_screen_does(browser):
    """통계 화면의 글(묶음 이름, 그림 아래 한 줄, 「다시 시도」, 완독한 그림의 제목과 작가, 숫자 줄)은 본문 글꼴이 아니라 UI 글꼴이다.
    제목 표시줄과 같은 글꼴이다(설정 화면이 `.settings-view`에서 받는 방식과 같게 `.stats-view`에서 받는다)."""
    done = int(time.time()) - 3600
    reading = {"counts": _all_read(), "cheered": 1, "rounds": {"1": {"p": FIRST, "t": 100, "done": done}}}
    ctx, _ = _context(browser, reading=reading)
    try:
        page = ctx.new_page()
        _open_home(page)
        _enter_stats(page)
        _wait_status(page, "첫 번째 완독 그림입니다. 다음 회차를 읽기 시작하면 새 그림이 나옵니다.")
        fonts = page.evaluate("""() => {
            const f = (sel) => { const e = document.querySelector(sel); return e ? getComputedStyle(e).fontFamily : null; };
            return { title: f('#page-title'), body: getComputedStyle(document.body).fontFamily,
                     heading: f('.stats-heading'), status: f('.stats-status-text'), retry: f('.stats-retry'),
                     caption: f('.stats-caption-title'), by: f('.stats-caption-by'),
                     label: f('.stats-number-label'), value: f('.stats-number-value') }; }""")
        assert fonts["title"] != fonts["body"], fonts
        for key in ("heading", "status", "retry", "caption", "by", "label", "value"):
            assert fonts[key] == fonts["title"], (key, fonts)
    finally:
        ctx.close()


def test_a_safari_trackpad_pinch_zooms_about_the_pointer(browser):
    """Safari는 트랙패드의 두 손가락 벌리기를 휠이 아니라 `gesturestart`, `gesturechange`(`scale`)로 보낸다. 그 비율만큼 포인터 자리를 중심으로
    확대하고, 기본 동작(화면 확대)은 막는다. Chromium에는 이 이벤트가 없어 같은 모양의 이벤트를 만들어 보낸다."""
    ctx, page, _ = _stats_page(browser, reading={"counts": {"dev": {"gen": [1] * 50}}}, phone=False)
    try:
        _wait_picture(page)
        fit = _cell(page)
        prevented = page.evaluate("""() => { const c = document.querySelector('.stats-grid'), r = c.getBoundingClientRect();
            const send = (type, scale) => { const e = new Event(type, { bubbles: true, cancelable: true });
                Object.assign(e, { scale, clientX: r.left + 100, clientY: r.top + 100 }); c.dispatchEvent(e); return e.defaultPrevented; };
            const out = [send('gesturestart', 1)];
            for (const k of [1.25, 1.5, 1.75, 2]) out.push(send('gesturechange', k));
            out.push(send('gestureend', 2));
            return out; }""")
        assert all(prevented), prevented
        _wait_cell(page, f"Math.abs(c - {fit * 2}) < 0.02")
    finally:
        ctx.close()


def _place_of(i):
    """칸 번호의 책 이름과 장(설계 §3의 차례)."""
    for b in BOOKS:
        n = sum(UNITS[b["id"]])
        if i < n:
            for c, units in enumerate(UNITS[b["id"]], start=1):
                if i < units:
                    return b["name_ko"], c
                i -= units
        i -= n
    raise IndexError(i)


def test_keys_alone_pick_the_middle_cell_with_a_cross(browser):
    """키보드만으로 칸을 고른다(ADR-102 §8, PM의 기본값 2026-12-25): 그림에 키보드 포커스가 있고 확대한 동안 가운데 칸에 십자 표시가 있고,
    Enter나 Space로 그 칸을 고르면 누른 때와 같은 한 줄과 알림이 나온다. 전체 보기에서는 고르지 않는다. 마우스로 누르면 십자 표시가 사라진다."""
    ctx, page, _ = _stats_page(browser, reading={"counts": {"dev": {"gen": [1] * 50}}}, phone=False)
    try:
        _wait_picture(page)
        page.focus(ZOOM_IN)
        page.keyboard.press("Shift+Tab")
        assert page.evaluate("() => document.activeElement?.classList.contains('stats-grid')")
        page.keyboard.press("Enter")
        page.wait_for_timeout(200)
        assert page.locator(".stats-cell-line").is_hidden(), "the whole view: Enter picks nothing"
        assert page.get_attribute(GRID, "data-cross") is None
        fit = _cell(page)
        page.keyboard.press("+")
        page.keyboard.press("+")
        page.keyboard.press("+")
        _wait_cell(page, f"Math.abs(c - {fit * 8}) < 0.05")
        page.wait_for_timeout(300)
        page.wait_for_function(f"() => document.querySelector('{GRID}').dataset.cross === '1'")
        for key in ("ArrowDown", "ArrowRight"):
            page.keyboard.press(key)
        page.wait_for_timeout(100)
        b = _grid_box(page)
        s = _cell(page)
        ox, oy = _origin(page)
        i = int((b["height"] / 2 - oy) // s) * COLS + int((b["width"] / 2 - ox) // s)
        name, chapter = _place_of(i)
        page.keyboard.press("Enter")
        page.wait_for_function("(p) => (document.querySelector('.stats-cell-line')?.textContent || '').startsWith(p)", arg=f"{name} {chapter}:")
        page.wait_for_function("(p) => (document.getElementById('a11y-announce')?.textContent || '').startsWith(p)", arg=f"{name} {chapter}장 ")
        first = page.locator(".stats-cell-line").text_content()
        page.keyboard.press("ArrowRight")
        page.keyboard.press(" ")
        page.wait_for_function("(t) => document.querySelector('.stats-cell-line')?.textContent !== t", arg=first)
        page.mouse.click(b["x"] + 10, b["y"] + 10)
        page.wait_for_timeout(200)
        assert page.get_attribute(GRID, "data-cross") is None
    finally:
        ctx.close()


# ── 완독한 그림의 저장(이슈 #1228, ADR-102 §11, 설계 §21) ──

# 공유 창을 가짜로 바꾼다: 넘긴 파일의 이름, 종류, 크기, 그림의 크기와 세 점(`window.__points`: 그림의 첫 칸, 십자가의 세로 기둥, 그 왼쪽)의
# 색을 적는다. 첫 번째 부름은 공유 창을 닫은 것(AbortError)이다.
SHARE_STUB = """
window.__shared = [];
Object.defineProperty(navigator, 'canShare', { configurable: true, value: (d) => !!(d && d.files && d.files.length) });
Object.defineProperty(navigator, 'share', { configurable: true, value: async (d) => {
  const f = d.files[0];
  const bmp = await createImageBitmap(f);
  const c = new OffscreenCanvas(bmp.width, bmp.height); const x = c.getContext('2d'); x.drawImage(bmp, 0, 0);
  const at = ([px, py]) => [...x.getImageData(px, py, 1, 1).data].slice(0, 3);
  const P = window.__points || { first: [0, 0], cross: [0, 0], beside: [0, 0] };
  const px = at(P.first), cross = at(P.cross), beside = at(P.beside);
  window.__shared.push({ name: f.name, type: f.type, size: f.size, w: bmp.width, h: bmp.height, px, cross, beside });
  if (window.__shared.length === 1) throw new DOMException('closed', 'AbortError');
} });
"""
# 그림에 그린 글을 적는다(독서 기간과 읽은 시간의 글을 본다)
TEXT_SPY = """
window.__texts = [];
const fill = CanvasRenderingContext2D.prototype.fillText;
CanvasRenderingContext2D.prototype.fillText = function (t, ...rest) { window.__texts.push(String(t)); return fill.call(this, t, ...rest); };
"""
SAVE_BTN = ".stats-save-btn"
NAME_INPUT = "#stats-name-input"


def _points(*, name=False, by=True, time_line=True):
    """저장하는 그림(art-export.js exportLayout, 2160×2700, 칸 8배)에서 그림의 첫 칸, 그림 안의 십자가의 세로 기둥 위쪽, 그 왼쪽의 그림."""
    band = 150 + (92 if by else 0) + (150 + 100 if name else 150) + 96 + (88 if time_line else 0) + 100
    top = 2700 - band - 1808
    left = 452 + 1256 - 31 - 103   # 잉크의 왼쪽 끝: 오른쪽 끝에서 그림 폭의 2.5%(31), 폭 103(높이 145 = 그림 높이의 8%)
    cy = top + 1808 - 31 - 145 + 22
    return {"first": [452 + 4, top + 4], "cross": [left + 51, cy], "beside": [left - 24, cy]}


def _lum(rgb):
    return 0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]
FINISHED_LINE = "첫 번째 완독 그림입니다. 다음 회차를 읽기 시작하면 새 그림이 나옵니다."


def _finished_reading(done, *, logs=True):
    """1회차를 마친 직후의 기록. `logs`면 그 회차의 읽은 기록이 통독에 드는 모든 장에 하나씩 있다(독서 기간과 읽은 시간을 셀 수 있다)."""
    reading = {"counts": _all_read(), "cheered": 1, "rounds": {"1": {"p": FIRST, "t": 100, "done": done}}}
    if logs:
        start = done - 200 * 86400
        reading["log"] = [[start + i * 60, b["id"], c, 600] for i, (b, c) in
                          enumerate((b, c) for b in BOOKS for c in range(1, b["chapter_count"] + 1))]
    return reading


def _png_size(data):
    assert data[:8] == b"\x89PNG\r\n\x1a\n"
    return int.from_bytes(data[16:20], "big"), int.from_bytes(data[20:24], "big")


def test_just_finished_save_opens_the_share_sheet_with_the_png(browser):
    """완독 직후의 「그림 저장」은 공유 창에 PNG 파일 하나를 넘긴다. 한 장은 인스타그램 피드의 4:5(2160×2700)이고 그림은 칸을 8배로 키웠다.
    그림의 첫 칸은 그림의 색이고, 그림 안의 오른쪽 아래 구석에 십자가가 무채색으로 그려져 둘레의 그림과 밝기가 다르다. 공유 창을 닫은 것은
    알리지 않고 내려받지도 않는다. 이름은 처음에 비어 있다(세례명도 앱 안의 이름도 없다)."""
    done = int(time.time()) - 3600
    points = f"window.__points = {json.dumps(_points())};"
    ctx, _ = _context(browser, reading=_finished_reading(done), extra=SHARE_STUB + points)
    try:
        page = ctx.new_page()
        downloads = []
        page.on("download", lambda d: downloads.append(d))
        _open_home(page)
        _enter_stats(page)
        _wait_status(page, FINISHED_LINE)
        btn = page.locator(SAVE_BTN)
        assert btn.is_visible() and btn.inner_text() == "그림 저장"
        btn.click()
        page.wait_for_function("() => window.__shared.length === 1", timeout=15_000)
        page.wait_for_function("() => !document.querySelector('.stats-save-btn').hasAttribute('aria-busy')")
        assert page.locator(".stats-save-note").is_hidden(), "공유 창을 닫은 것은 알리지 않는다"
        btn.click()
        page.wait_for_function("() => window.__shared.length === 2", timeout=15_000)
        shared = page.evaluate("() => window.__shared")
        first = _picture_color(FIRST, 0)
        for f in shared:
            assert f["name"] == "via-media-round-1.png" and f["type"] == "image/png" and f["size"] > 10_000
            assert (f["w"], f["h"]) == (2160, 2700)
            assert _close(tuple(f["px"]), first)
            assert abs(_lum(f["cross"]) - _lum(f["beside"])) > 30, f"십자가 자리가 둘레와 밝기가 다르다 {f['cross']} {f['beside']}"
        assert page.input_value(NAME_INPUT) == ""
        page.wait_for_timeout(300)
        assert downloads == []
    finally:
        ctx.close()


def test_a_large_screen_downloads_the_png_without_the_share_sheet(browser):
    """큰 화면(터치 기기가 아님)은 공유 창이 있어도 열지 않고 내려받는다. 큰 화면의 공유 창에는 파일로 저장하는 항목이 없다. 읽은 기록이
    없으면(읽은 기록이 생기기 전에 읽은 회차) 기간은 마친 날만이고 읽은 시간의 줄이 없다. 한 장의 크기는 그대로 2160×2700이다. 스크린
    리더에 내려받았다고 알린다."""
    done = int(time.time()) - 3600
    ctx, _ = _context(browser, reading=_finished_reading(done, logs=False), extra=SHARE_STUB, phone=False)
    try:
        page = ctx.new_page()
        _open_home(page, phone=False)
        _enter_stats(page, phone=False)
        _wait_status(page, FINISHED_LINE)
        with page.expect_download(timeout=15_000) as info:
            page.locator(SAVE_BTN).click()
        d = info.value
        assert d.suggested_filename == "via-media-round-1.png"
        data = pathlib.Path(d.path()).read_bytes()
        assert _png_size(data) == (2160, 2700)
        page.wait_for_function("() => (document.getElementById('a11y-announce')?.textContent || '').includes('그림을 내려받았습니다.')")
        assert page.evaluate("() => window.__shared.length") == 0
    finally:
        ctx.close()


def _local_date(sec):
    t = time.localtime(sec)
    return f"{t.tm_year}.{t.tm_mon}.{t.tm_mday}"


def _put_db_entries(page, entries):
    """사용자 자료 DB(`bible-user-data`의 `reading-log`)에 읽은 때의 기록을 넣는다. 다른 기기의 건이 동기화로 들어오는 곳이다."""
    page.evaluate("""(entries) => new Promise((resolve, reject) => {
        const r = indexedDB.open('bible-user-data', 1);
        r.onupgradeneeded = () => { for (const n of ['reading-log', 'meta', 'uploaded']) if (!r.result.objectStoreNames.contains(n)) r.result.createObjectStore(n); };
        r.onsuccess = () => { const tx = r.result.transaction('reading-log', 'readwrite');
          for (const e of entries) tx.objectStore('reading-log').put(e, JSON.stringify(e));
          tx.oncomplete = () => { r.result.close(); resolve(); }; tx.onerror = () => reject(tx.error); };
        r.onerror = () => reject(r.error); })""", entries)


def test_the_second_round_counts_the_db_and_old_field_entries_between_the_two_finishes(browser):
    """2회차의 독서 기간과 읽은 시간은 1회차를 마친 때보다 늦고 2회차를 마친 때 이하에 센 건으로 센다. 사용자 자료 DB의 건(다른 기기의 건이
    동기화로 들어오는 곳)과 옛 필드의 건을 함께 읽고, 두 곳의 같은 건은 한 번, 한 건의 시간은 한 시간까지다. 그림에 그린 글로 본다."""
    d2 = int(time.time()) - 3600
    d1 = d2 - 100 * 86400
    start = d1 + 86400
    counts = _all_read()
    for b in counts["dev"]:
        counts["dev"][b] = [2] * len(counts["dev"][b])
    same = [start, "gen", 1, 1800]
    reading = {"counts": counts, "cheered": 2, "log": [[d1 - 10, "gen", 1, 900], same],
               "rounds": {"1": {"p": FIRST, "t": 100, "done": d1}, "2": {"p": SECOND, "t": d1 + 5, "done": d2}}}
    db = [same, [d1 + 50 * 86400, "exod", 1, 5 * 3600], [d2, "rev", 22, 1800]]
    ctx, _ = _context(browser, reading=reading, extra=SHARE_STUB + TEXT_SPY)
    try:
        page = ctx.new_page()
        _open_home(page)
        _put_db_entries(page, db)
        _enter_stats(page)
        _wait_status(page, "2번째 완독 그림입니다. 다음 회차를 읽기 시작하면 새 그림이 나옵니다.")
        page.locator(SAVE_BTN).click()
        page.wait_for_function("() => window.__shared.length === 1", timeout=15_000)
        days = (time.mktime(time.localtime(d2)[:3] + (12, 0, 0, 0, 0, -1)) - time.mktime(time.localtime(start)[:3] + (12, 0, 0, 0, 0, -1)))
        days = round(days / 86400) + 1
        texts = page.evaluate("() => window.__texts")
        assert "2번째 성서 완독" in texts and "시험 그림 격자" in texts and "시험 작가, 2026년" in texts
        assert f"{_local_date(start)} – {_local_date(d2)} · {days}일" in texts
        assert "읽은 시간 약 2시간" in texts, texts   # 1800 + 3600(5시간을 한 시간까지) + 1800. 같은 건을 두 번 세면 약 3시간
    finally:
        ctx.close()


def test_a_tap_before_the_png_is_ready_asks_for_one_more_tap_instead_of_downloading(browser):
    """그림을 다 만들기 전에 눌러 기다리는 사이 공유 창이 거절되면(누른 직후가 지났다, NotAllowedError) 내려받지 않고 한 번 더 누르게 한다.
    iOS에서 내려받으면 그림이 사진 앱이 아니라 파일 앱으로 간다. 다시 누르면 만든 그림이라 공유 창이 열린다."""
    done = int(time.time()) - 3600
    slow = """
const toBlob = HTMLCanvasElement.prototype.toBlob;
HTMLCanvasElement.prototype.toBlob = function (cb, ...rest) { setTimeout(() => toBlob.call(this, cb, ...rest), 5000); };
window.__calls = 0;
Object.defineProperty(navigator, 'canShare', { configurable: true, value: (d) => !!(d && d.files) });
Object.defineProperty(navigator, 'share', { configurable: true, value: async () => {
  window.__calls++; if (window.__calls === 1) throw new DOMException('gesture expired', 'NotAllowedError'); } });
"""
    ctx, _ = _context(browser, reading=_finished_reading(done), extra=slow)
    try:
        page = ctx.new_page()
        downloads = []
        page.on("download", lambda d: downloads.append(d))
        _open_home(page)
        _enter_stats(page)
        _wait_status(page, FINISHED_LINE)
        page.locator(SAVE_BTN).click()
        page.wait_for_function("() => document.querySelector('.stats-save-note')?.textContent === '그림을 준비했습니다. 한 번 더 눌러 주세요.'",
                               timeout=15_000)
        assert page.locator(".stats-save-note").is_visible()
        page.locator(SAVE_BTN).click()
        page.wait_for_function("() => window.__calls === 2", timeout=15_000)
        page.wait_for_function("() => !document.querySelector('.stats-save-btn').hasAttribute('aria-busy')")
        assert page.locator(".stats-save-note").is_hidden()
        page.wait_for_timeout(300)
        assert downloads == []
    finally:
        ctx.close()



def _spoken_date(sec):
    t = time.localtime(sec)
    return f"{t.tm_year}년 {t.tm_mon}월 {t.tm_mday}일"


def test_a_pressed_cell_shows_the_day_it_was_first_read_this_round(browser):
    """칸을 누르면 이번 회차에 그 칸을 처음 읽은 날을 붙인다(이슈 #1235, 설계 §13, PM의 기본값). 이번 회차의 건은 1회차를 마친 때보다 늦게 센
    건이고(완독한 그림의 독서 기간과 같은 규칙), 사용자 자료 DB와 옛 필드의 건을 함께 읽는다. 1회차의 건은 날이 이르러도 쓰지 않는다. 이번
    회차의 건이 없는 읽은 칸은 「읽음」만이고, 읽지 않은 칸에는 날을 붙이지 않는다. 스크린 리더에는 「…년 …월 …일에 읽음」으로 알린다.
    한 줄은 단추 아래의 제 줄이고 누르기 전에도 그 자리를 비워 두어, 날이 붙은 칸과 붙지 않은 칸을 번갈아 눌러도 그림, 단추, 숫자 카드의
    자리가 그대로다."""
    now = int(time.time())
    d1 = now - 30 * 86400
    early, later = d1 + 3 * 86400, d1 + 10 * 86400
    counts = _all_read()
    n = UNITS["gen"][0]
    counts["dev"]["gen"] = [2] + [1] * (len(counts["dev"]["gen"]) - 1)   # 창세기 1장만 이번 회차(2회차)에 읽었다
    old = [d1 - 86400, "gen", 1, 600]                                  # 1회차의 건: 쓰지 않는다
    db_only = [early, "gen", 1, 300, 0, "0-2", n]                       # 사용자 자료 DB에만: 창세기 1:1-3의 날
    both = [later, "gen", 1, 300, 0, "0-4", n]                          # 두 곳에 같은 건: 창세기 1:4-5의 날
    reading = {"counts": counts, "cheered": 1, "log": [old, both], "rounds": {"1": {"p": FIRST, "t": 100, "done": d1}}}
    ctx, _ = _context(browser, reading=reading)
    try:
        page = ctx.new_page()
        _open_home(page)
        _put_db_entries(page, [db_only, both])
        _enter_stats(page)
        _wait_picture(page)
        page.wait_for_timeout(2600)
        b = _grid_box(page)
        cw = b["width"] / COLS

        def tap(i):
            page.touchscreen.tap(b["x"] + (i % COLS + 0.5) * cw, b["y"] + (i // COLS + 0.5) * cw)

        def place():
            return page.evaluate("""() => Object.fromEntries(['.stats-grid', '.stats-zoom', '.stats-numbers'].map((s) => {
                const r = document.querySelector(s).getBoundingClientRect(); return [s, [r.top + scrollY, r.bottom + scrollY]]; }))""")

        before = place()
        places = []

        def line_is(text):
            page.wait_for_function("(t) => document.querySelector('.stats-cell-line')?.textContent === t", arg=text)
            places.append(place())

        tap(_cell_of("gen", 1, 0))
        line_is(f"창세기 1:1 · {_local_date(early)} 읽음")
        page.wait_for_function("(t) => document.getElementById('a11y-announce')?.textContent === t",
                               arg=f"창세기 1장 1절, {_spoken_date(early)}에 읽음")
        tap(_cell_of("gen", 1, 4))
        line_is(f"창세기 1:5 · {_local_date(later)} 읽음")
        tap(_cell_of("gen", 1, 9))
        line_is("창세기 1:10 · 읽음")
        tap(_cell_of("gen", 2, 0))
        line_is("창세기 2:1 · 아직 읽지 않음")
        tap(_cell_of("gen", 1, 0))
        line_is(f"창세기 1:1 · {_local_date(early)} 읽음")
        assert all(p == before for p in places), (before, places)
    finally:
        ctx.close()


def test_the_name_field_starts_with_the_baptismal_name_and_the_picture_follows_what_is_typed(browser):
    """「그림에 넣을 이름」의 처음 값은 세례명이다(인사말과 같은 규칙). 고치면 이 기기에 기억하고, 잠시 뒤 다시 만든 그림에 그 이름이 「첫 번째
    성서 완독」 위의 한 줄로 그려진다. 비우면 이름 없이 그린다. 화면을 다시 열면 적은 이름이 그대로다."""
    done = int(time.time()) - 3600
    ctx, _ = _context(browser, reading=_finished_reading(done), extra=SHARE_STUB + TEXT_SPY + "localStorage.setItem('bible-baptismal-saint', 'gcxh24');")
    try:
        page = ctx.new_page()
        _open_home(page)
        _enter_stats(page)
        _wait_status(page, FINISHED_LINE)
        label = page.locator("label[for='stats-name-input']")
        assert label.inner_text() == "그림에 넣을 이름"
        page.wait_for_function("(s) => document.querySelector(s)?.value === '그레고리'", arg=NAME_INPUT, timeout=10_000)
        assert page.get_attribute(NAME_INPUT, "maxlength") == "30"
        # 그림은 이름을 고치고 잠시 뒤 미리 만든다: 글의 기록은 고치기 전에 비운다
        page.evaluate("() => { window.__texts = []; }")
        page.fill(NAME_INPUT, "홍길동")
        page.wait_for_timeout(900)
        assert page.evaluate("() => localStorage.getItem('bible-art-name')") == "홍길동"
        page.locator(SAVE_BTN).click()
        page.wait_for_function("() => window.__shared.length === 1", timeout=15_000)
        texts = page.evaluate("() => window.__texts")
        assert "홍길동" in texts and "첫 번째 성서 완독" in texts, texts
        assert texts.index("홍길동") < texts.index("첫 번째 성서 완독")
        # 비우면 이름 없이 그린다
        page.evaluate("() => { window.__texts = []; }")
        page.fill(NAME_INPUT, "")
        page.wait_for_timeout(900)
        page.locator(SAVE_BTN).click()
        page.wait_for_function("() => window.__shared.length === 2", timeout=15_000)
        texts = page.evaluate("() => window.__texts")
        assert "첫 번째 성서 완독" in texts and "홍길동" not in texts and "그레고리" not in texts
        # 다시 열면 적은 이름(빈 글)이 그대로다
        page.fill(NAME_INPUT, "요한")
        page.wait_for_timeout(900)
        page.goto(f"{BASE_URL}/stats")
        page.wait_for_selector(NAME_INPUT)
        page.wait_for_timeout(500)
        assert page.input_value(NAME_INPUT) == "요한"
    finally:
        ctx.close()

