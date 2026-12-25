"""E2E: 독서 통계 화면(ADR-102 §1, §3, §4, §8, §9, 설계 docs/design/reading-grid.md §12, §13, §15).

프로필 메뉴의 「독서 통계」로 `/stats`에 들어가고 ‹ 단추로 돌아온다. 격자는 `canvas`의 픽셀로 본다: 이번 회차에 읽은 칸은 그림의 색,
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
    """휴대폰: 메뉴의 「독서 통계」는 「설정」 바로 위다. 누르면 `/stats` 화면이 열리고 제목 표시줄은 「독서 통계」와 「홈」 ‹ 단추다.
    ‹ 단추는 메뉴가 열린 홈으로 돌아오고 포커스가 「독서 통계」에 있다."""
    ctx, _ = _context(browser, reading={"counts": {"dev": {"gen": [1] * 50}}})
    try:
        page = ctx.new_page()
        _open_home(page)
        page.locator(".home-greeting .profile-btn").click()
        labels = page.locator(f"{MENU} .profile-menu-item .profile-menu-label").all_inner_texts()
        assert labels[-2:] == ["독서 통계", "설정"]
        page.locator(STATS_ITEM).click()
        page.wait_for_selector(".stats-view")
        assert page.url.endswith("/stats")
        assert page.locator("#page-title").inner_text().strip() == "독서 통계"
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
    """큰 화면: 패널이 아니라 화면이다. 제목 줄에 「독서 통계」와 「뒤로」 ‹ 단추가 있고, ‹ 단추는 들어온 화면으로 돌아가며 메뉴를 열지
    않는다. 그림의 폭은 720px을 넘지 않는다."""
    ctx, _ = _context(browser, phone=False)
    try:
        page = ctx.new_page()
        _open_home(page, phone=False)
        _enter_stats(page, phone=False)
        assert page.url.endswith("/stats")
        page.locator(MENU).wait_for(state="hidden")
        assert page.locator("#page-title").inner_text().strip() == "독서 통계"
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
        assert got["tag"] == "P" and got["text"] == "성서 읽기는 하느님 앞에 선 우리를 드러내는 여정입니다.", got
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
