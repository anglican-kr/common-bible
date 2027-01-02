"""E2E: 홈(ADR-090 §5, §6). 앱을 「/」로 열면 보이는 첫 화면이다.

Covers:
  - 인사말: 세례명이 없으면 「Via Media」, 있으면 「주님께서 그레고리와 함께」(「님」과 문장 부호 없음, 조사는 끝소리로, 사용자 결정 2026-12-23, 12-25).
    두 줄이 되면 낱말 가운데서 끊지 않고 길이를 고르게 나눈다. 비둘기가 있을 때 한 줄에 들어가지 않으면 비둘기를 숨기고,
    글자 크기가 바뀌면 다시 판정한다. 프로필 단추는 글의 가운데에 맞는다(#1175)
  - 기도의 단추: 시각표(ADR-090 §6, ADR-066 §2, ADR-074 §1)를 설정 「전례/예식문 보기」의 두 값으로, 단추의 글과 주소까지.
    홈을 보는 동안 시각이 바뀌면 단추가 바뀐다. 320×568(아이폰 SE)에서 스크롤하지 않고 단추 전체가 보인다
  - 히어로의 날짜(누르면 캘린더), 전례일의 이름과 전례색의 점(교회력 모듈을 받은 뒤 채운다), 오늘의 절기 색(`data-hero`)
  - 읽던 위치: 읽던 책의 카드가 성서 목록의 그 책과 같은 곳으로 간다. 앱에서 장을 읽으면 그 책이 먼저다. 없으면 한 줄 안내.
    같은 줄의 카드는 책 이름의 줄 수와 관계없이 진행 막대가 카드의 아래 끝에 같은 높이로 선다(#1083).
    마우스를 쓰는 기기에서는 카드가 넘칠 때 아래에 가로 스크롤 막대가 늘 보이고, 끌면 넘어간다. 터치 기기에는 없다.
    카드가 화면 가운데에서 잘리면 그쪽의 끝이 좁게 투명해진다
  - 최근 북마크: 저장한 때가 늦은 셋과 첫 절의 본문 한 줄, 「모두 보기」(홈에서 목록을 연다). 없으면 한 줄 안내
  - 설정 단추(작은 화면): `/settings`를 열고 홈 탭이 켜져 있다. 없앤 설정 「시작 화면」, 「읽던 페이지에서 시작」은 설정에 없다(ADR-090 §4)
  - 홈 탭: 홈에서 누르면 맨 위로. 성서 탭은 다른 탭에서 돌아오면 본 장과 그 스크롤이다(탭 기억의 나머지는 test_tabbar.py)
  - `theme-color`: 홈에서는 `--home-top`, 다른 화면에서는 `--bg`(ADR-088 §8). 작은 화면의 홈에는 제목 표시줄이 보이지 않는다
  - 큰 화면(1280×800): 설정 단추를 숨기고 상단 바의 「홈」에 aria-current
  - 성서 목록에는 이어 읽기 배너가 없다(ADR-090 §7)
"""

import datetime
import json

import pytest

from .conftest import BASE_URL, CLEAR_APP_STORAGE, FONT_CDN_URL, IPHONE_UA, MOBILE_VIEWPORT, wait_app_ready

KST = datetime.timezone(datetime.timedelta(hours=9))
# 대림 4주일(일요일). 그날의 절기는 대림절이다
DAY = datetime.date(2026, 12, 20)
# 주일(DAY)이 아닌 날. 주일의 감사성찬례는 설정과 상관없이 예식문이다(ADR-093 §6)
WEEKDAY = datetime.date(2026, 12, 21)

PRAYERS = "() => [...document.querySelectorAll('.home-prayers .home-prayer')].map((a) => [a.dataset.prayer, a.textContent, a.getAttribute('href')])"

# 설정 「전례/예식문 보기」가 예식문 전체(rite)일 때와 독서만(readings)일 때의 단추(ADR-090 §6)
RITE = {
    "eucharist": ["eucharist", "감사성찬례", "/lectionary?rite=1"],
    "morning": ["morning", "아침기도", "/lectionary?office=morning&rite=1"],
    "midday": ["midday", "낮기도", "/lectionary?office=midday"],
    "evening": ["evening", "저녁기도", "/lectionary?office=evening&rite=1"],
    "compline": ["compline", "밤기도", "/lectionary?office=compline"],
}
READINGS = {
    "eucharist": ["eucharist", "감사성찬례 독서", "/lectionary"],
    "morning": ["morning", "아침기도", "/lectionary?office=morning"],
    "evening": ["evening", "저녁기도", "/lectionary?office=evening"],
}


def _at(hour, minute=0, second=0, day=DAY):
    return datetime.datetime.combine(day, datetime.time(hour, minute, second), tzinfo=KST)


def _context(browser, *, size=None, touch=True, script=""):
    """KST의 휴대폰(기본) 컨텍스트. `script`는 저장소를 비운 뒤 이어서 실행한다(conftest `CLEAR_APP_STORAGE`의 주석)."""
    if size is None:
        ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA, has_touch=touch, is_mobile=touch,
                                  timezone_id="Asia/Seoul")
    else:
        ctx = browser.new_context(viewport=size, timezone_id="Asia/Seoul", has_touch=touch, is_mobile=touch,
                                  **({"user_agent": IPHONE_UA} if touch else {}))
    ctx.add_init_script(CLEAR_APP_STORAGE + script)
    return ctx


def _open_home(page, when=None):
    page.clock.set_fixed_time(when or _at(12))
    page.goto(f"{BASE_URL}/")
    wait_app_ready(page)
    page.wait_for_selector("#app > .home .home-prayer")


def _office_body(value):
    return f"localStorage.setItem('bible-office-body', {json.dumps(value)});"


# ── 인사말 ──


def test_greeting_is_the_app_name_without_a_baptismal_name(browser):
    ctx = _context(browser)
    try:
        page = ctx.new_page()
        _open_home(page)
        assert page.locator(".home-greeting-text").inner_text() == "Via Media"
        assert page.evaluate("() => document.documentElement.classList.contains('home-view')")
        assert page.locator("#page-title").inner_text() == "홈"
    finally:
        ctx.close()


def test_greeting_names_the_baptismal_saint(browser):
    """설정 「세례명」에서 고른 성인의 이름(sanctoral.json `name`)으로 부르고 「님」과 문장 부호를 붙이지 않는다. 조사는 받침으로 고른다(ADR-090 §5)."""
    ctx = _context(browser, script="localStorage.setItem('bible-baptismal-saint', '24qpmc');")
    try:
        page = ctx.new_page()
        _open_home(page)
        page.wait_for_function("() => document.querySelector('.home-greeting-text').textContent !== ''")
        assert page.locator(".home-greeting-text").inner_text() == "주님께서 그레고리와 함께"
    finally:
        ctx.close()


# 줄마다의 글(글자를 줄의 윗변으로 묶는다), 비둘기가 보이는지, 글과 프로필 원의 세로 가운데
_GREETING_LOOK = """() => {
  const t = document.querySelector('#app .home-greeting-text'), node = t.firstChild, lines = [];
  for (let i = 0; i < node.length; i++) {
    const r = document.createRange(); r.setStart(node, i); r.setEnd(node, i + 1);
    const top = Math.round(r.getClientRects()[0].top);
    let line = lines.find((l) => Math.abs(l.top - top) < 3);
    if (!line) { line = { top, s: '' }; lines.push(line); }
    line.s += node.data[i];
  }
  const row = t.closest('.home-greeting'), mid = (e) => { const b = e.getBoundingClientRect(); return b.top + b.height / 2; };
  return { lines: lines.map((l) => l.s.trim()), dove: getComputedStyle(row.querySelector('.home-dove')).display !== 'none',
           avatar: mid(row.querySelector('.profile-avatar')) - mid(t), overflow: t.scrollWidth > t.clientWidth };
}"""


def _greeting_context(browser, saint, width, font):
    seed = f"localStorage.setItem('bible-baptismal-saint', '{saint}'); localStorage.setItem('bible-font-size', '{font}');"
    return _context(browser, size={"width": width, "height": 700}, script=seed)


def _settle_greeting(page):
    page.wait_for_function("() => document.querySelector('#app .home-greeting-text').textContent !== ''")
    page.evaluate("() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))")
    return page.evaluate(_GREETING_LOOK)


@pytest.mark.parametrize("saint,width,font,lines,dove", [
    ("eck9zb", 390, 18, ["주님께서 바실과 함께"], True),
    ("24qpmc", 390, 20, ["주님께서 그레고리와 함께"], False),     # 비둘기가 있으면 두 줄이라 숨겼고, 숨긴 뒤에는 한 줄이다
    ("24qpmc", 320, 20, ["주님께서", "그레고리와 함께"], False),      # 고르게 나누지 않으면 「주님께서 그레고리와 / 함께」
    ("k5qwku", 320, 24, ["주님께서", "바르톨로메오와", "함께"], False),  # 축일 표에서 가장 긴 이름, 가장 큰 글자: 세 줄
], ids=["한-줄", "숨겨-한-줄", "두-줄", "세-줄"])
def test_long_greeting_hides_the_dove_and_wraps_in_even_lines(browser, saint, width, font, lines, dove):
    """비둘기가 있을 때 인사말이 한 줄에 들어가지 않으면 비둘기를 숨긴다. 숨긴 뒤 한 줄에 들어가도 숨긴 채 둔다. 두 줄 이상이면 낱말 사이에서
    줄을 바꾸고(「바르톨로/메오와」가 없다) 줄의 길이를 고르게 나눈다(`text-wrap: balance`). 말줄임은 없다. 프로필 원은 글의 세로 가운데에
    있다(ADR-090 §5, #1175). 줄 수는 시험 글꼴(본고딕, fonts.conf)로 잰 값이다."""
    ctx = _greeting_context(browser, saint, width, font)
    try:
        page = ctx.new_page()
        _open_home(page)
        look = _settle_greeting(page)
        assert look["lines"] == lines and look["dove"] == dove and not look["overflow"], look
        assert abs(look["avatar"]) <= 1, look
    finally:
        ctx.close()


def test_dove_is_judged_again_when_the_font_size_changes(browser):
    """글자 크기를 바꾸면(설정이 문서의 글자 크기를 바꾼다, settings-ui.js) 비둘기를 다시 판정한다. 비둘기가 있을 때의 줄 수로만 정하므로,
    숨긴 뒤 한 줄이 되어도 다시 보이지 않고, 작은 글자로 돌아가면 다시 보인다(ADR-090 §5)."""
    ctx = _greeting_context(browser, "24qpmc", 390, 18)
    try:
        page = ctx.new_page()
        _open_home(page)
        assert _settle_greeting(page)["dove"], "글자 18px에서는 비둘기가 있어도 한 줄이다"
        for size, dove in (("20px", False), ("18px", True), ("20px", False)):
            page.evaluate(f"() => {{ document.documentElement.style.fontSize = '{size}'; }}")
            look = _settle_greeting(page)
            assert look["dove"] == dove and len(look["lines"]) == 1, (size, look)
    finally:
        ctx.close()


# ── 기도의 단추 ──


@pytest.mark.parametrize("hour,minute,want", [
    (0, 0, ["compline"]),
    (4, 59, ["compline"]),
    (5, 0, ["eucharist", "morning"]),
    (9, 59, ["eucharist", "morning"]),
    (10, 0, ["eucharist"]),
    (11, 0, ["eucharist", "midday"]),
    (13, 59, ["eucharist", "midday"]),
    (14, 0, ["eucharist"]),
    (16, 59, ["eucharist"]),
    (17, 0, ["evening"]),
    (20, 59, ["evening"]),
    (21, 0, ["compline"]),
], ids=lambda v: v if isinstance(v, int) else None)
def test_prayer_buttons_follow_the_hour_with_the_rite(browser, hour, minute, want):
    """예식문 전체: 0시부터 5시 전 밤기도, 5시부터 10시 전 감사성찬례와 아침기도, 10시부터 해 질 때(설정을 끄면 17시)까지 감사성찬례(11시부터
    14시 전은 낮기도도), 21시 전까지 저녁기도, 그 뒤 밤기도(ADR-090 §6). 5시 전의 밤기도는 전날의 밤기도라 주소에 전날을 적는다(이슈 #1187)."""
    ctx = _context(browser, script=_office_body("rite"))
    try:
        page = ctx.new_page()
        _open_home(page, _at(hour, minute))
        before = (DAY - datetime.timedelta(days=1)).isoformat()
        expect = [["compline", "밤기도", f"/lectionary/{before}?office=compline"] if t == "compline" and hour < 5 else RITE[t] for t in want]
        assert page.evaluate(PRAYERS) == expect
    finally:
        ctx.close()


def test_5시_전의_밤기도_단추는_전날의_밤기도를_열고_히어로는_오늘이다(browser):
    """1시 6분의 밤기도 단추는 전날의 밤기도를 연다. 머리는 전날의 날짜이고 「오늘」은 숨는다. 홈 히어로의 날짜는 기기 날짜 그대로다(ADR-090 §6,
    ADR-074 §1, ADR-084 §1, 사용자 결정 2026-12-25, 이슈 #1187)."""
    ctx = _context(browser, script=_office_body("rite"))
    try:
        page = ctx.new_page()
        _open_home(page, _at(1, 6))
        before = DAY - datetime.timedelta(days=1)
        assert page.locator(".home-date").inner_text().startswith(f"{DAY.month}월 {DAY.day}일")
        page.locator(".home-prayer[data-prayer='compline']").click()
        page.wait_for_url(f"**/lectionary/{before.isoformat()}?office=compline", timeout=20_000)
        page.wait_for_selector("#page-title .lect-date-label", timeout=20_000)
        assert page.locator("#page-title .lect-date-label").get_attribute("datetime") == before.isoformat()
        # 「오늘」이 여는 날(전날의 밤기도)을 보고 있어 숨는다
        assert page.locator("#page-title span.lect-today").count() == 1
        assert page.locator("#page-title a.lect-today").count() == 0
    finally:
        ctx.close()


def test_자정을_넘긴_직후_고치기_전의_밤기도_단추도_전날을_연다(browser):
    """단추는 1분마다 고친다. 23시 59분 59초에 그린 날짜 없는 밤기도 단추를 자정 뒤에 눌러도 누른 때의 시각으로 전날의 밤기도를 연다(이슈 #1187)."""
    ctx = _context(browser, script=_office_body("rite"))
    try:
        page = ctx.new_page()
        before = DAY - datetime.timedelta(days=1)
        page.clock.install(time=datetime.datetime.combine(before, datetime.time(23, 59, 58), tzinfo=KST))
        page.clock.pause_at(datetime.datetime.combine(before, datetime.time(23, 59, 59), tzinfo=KST))
        page.goto(f"{BASE_URL}/")
        wait_app_ready(page)
        page.wait_for_selector("#app > .home .home-prayer[data-prayer='compline']")
        assert page.locator(".home-prayer").get_attribute("href") == "/lectionary?office=compline"
        page.clock.pause_at(datetime.datetime.combine(DAY, datetime.time(0, 0, 10), tzinfo=KST))
        page.locator(".home-prayer[data-prayer='compline']").click()
        page.wait_for_url(f"**/lectionary/{before.isoformat()}?office=compline", timeout=20_000)
    finally:
        ctx.close()


@pytest.mark.parametrize("hour,want", [
    (3, ["morning"]),
    (7, ["eucharist", "morning"]),
    (12, ["eucharist"]),
    (18, ["evening"]),
    (22, ["evening"]),
])
def test_prayer_buttons_follow_the_hour_with_readings_only(browser, hour, want):
    """독서만: 밤기도와 낮기도가 없어 새벽은 아침기도, 밤은 저녁기도다. 감사성찬례는 「감사성찬례 독서」이고 주소에 형식을 적지 않는다.
    주일은 설정과 상관없이 예식문이라(ADR-093 §6) 평일(2026-12-21 월요일)에 본다."""
    ctx = _context(browser, script=_office_body("readings"))
    try:
        page = ctx.new_page()
        _open_home(page, _at(hour, day=WEEKDAY))
        assert page.evaluate(PRAYERS) == [READINGS[t] for t in want]
    finally:
        ctx.close()


@pytest.mark.parametrize("day", [DAY, datetime.date(2026, 12, 25)])
def test_eucharist_button_opens_the_rite_on_sundays_and_christmas_with_readings_only(browser, day):
    """주일과 성탄대축일은 설정 「전례/예식문 보기」가 꺼져 있어도 감사성찬례를 예식문으로 연다(ADR-093 §6). 단추의 글도 「감사성찬례」다.
    아침기도는 설정 그대로 독서만이다."""
    ctx = _context(browser, script=_office_body("readings"))
    try:
        page = ctx.new_page()
        _open_home(page, _at(7, day=day))
        assert page.evaluate(PRAYERS) == [RITE["eucharist"], READINGS["morning"]]
    finally:
        ctx.close()


@pytest.mark.real_office_body
def test_prayer_buttons_use_the_rite_by_default(browser):
    """설정 「전례/예식문 보기」의 처음 값은 예식문 전체다(ADR-086 §1)."""
    ctx = _context(browser)
    try:
        page = ctx.new_page()
        _open_home(page, _at(7))
        assert page.evaluate(PRAYERS) == [RITE["eucharist"], RITE["morning"]]
    finally:
        ctx.close()


def test_prayer_buttons_change_while_home_is_shown(browser):
    """홈을 보는 동안 시각이 바뀌면 1분 안에 단추가 바뀐다(ADR-090 §6)."""
    ctx = _context(browser, script=_office_body("rite"))
    try:
        page = ctx.new_page()
        page.clock.install(time=_at(16, 59, 30))
        page.goto(f"{BASE_URL}/")
        wait_app_ready(page)
        page.wait_for_selector("#app > .home .home-prayer")
        assert page.evaluate(PRAYERS) == [RITE["eucharist"]]
        page.clock.run_for(61_000)
        assert page.evaluate(PRAYERS) == [RITE["evening"]]
    finally:
        ctx.close()


def test_prayer_button_opens_todays_lectionary(browser):
    ctx = _context(browser, script=_office_body("rite"))
    try:
        page = ctx.new_page()
        _open_home(page, _at(18))
        page.locator(".home-prayer[data-prayer='evening']").click()
        page.wait_for_url(f"{BASE_URL}/lectionary?office=evening&rite=1")
        page.wait_for_selector("#tab-bar [data-tab='calendar'][aria-current='page']")
    finally:
        ctx.close()


def test_prayer_buttons_fit_the_first_screen_at_320(browser):
    """폭 320px, 높이 568px(아이폰 SE)에서 단추 둘이 스크롤하지 않고 모두 보이고, 탭 바에 가리지 않는다."""
    ctx = _context(browser, size={"width": 320, "height": 568}, script=_office_body("rite"))
    try:
        page = ctx.new_page()
        _open_home(page, _at(7))
        page.wait_for_function("() => document.documentElement.classList.contains('launch-done')")
        boxes = page.evaluate("""() => {
            const dock = document.getElementById('tab-dock').getBoundingClientRect().top;
            return { scrollY: window.scrollY, dock, inner: innerWidth, buttons: [...document.querySelectorAll('.home-prayer')].map((a) => {
                const r = a.getBoundingClientRect();
                return { top: r.top, bottom: r.bottom, left: r.left, right: r.right, width: r.width };
            }) };
        }""")
        assert boxes["scrollY"] == 0
        assert len(boxes["buttons"]) == 2, boxes
        for b in boxes["buttons"]:
            assert b["top"] >= 0 and b["bottom"] <= boxes["dock"], boxes
            assert b["left"] >= 0 and b["right"] <= boxes["inner"], boxes
        # 단추가 둘이면 크기가 같다(ADR-090 §6)
        assert abs(boxes["buttons"][0]["width"] - boxes["buttons"][1]["width"]) < 1, boxes
    finally:
        ctx.close()


# ── 히어로 ──


def test_hero_date_day_name_and_colour(browser):
    """날짜와 요일(누르면 캘린더), 교회력 모듈을 받은 뒤 채우는 전례일의 이름과 전례색의 점, 오늘의 절기 색(ADR-090 §5)."""
    ctx = _context(browser)
    try:
        page = ctx.new_page()
        _open_home(page)
        assert page.locator(".home-top").get_attribute("data-hero") == "advent"
        date = page.locator("a.home-date")
        assert date.get_attribute("href") == "/calendar"
        assert date.inner_text().startswith("12월 20일 일요일")
        page.wait_for_function("() => document.querySelector('.home-day-name').textContent !== ''")
        assert page.locator(".home-day-name").inner_text() == "대림 4주일"
        dot = page.locator(".home-day-dot")
        assert dot.is_visible()
        assert "lit-swatch--" in dot.get_attribute("class")
        # 색은 점으로만 보이므로 이름을 읽어 준다
        assert page.locator(".home-day-name").get_attribute("aria-label").startswith("대림 4주일, ")
        date.click()
        page.wait_for_function("() => location.pathname.startsWith('/calendar')")
    finally:
        ctx.close()


# 히어로의 그라디언트 위에서 글자가 놓인 자리의 바탕을 계산해 가장 낮은 대비를 돌려준다. 160도 그라디언트(--hero-1 0%, --hero-2 52%,
# --hero-3 100%)의 그 점의 색에 단추의 흰색을 섞는다. 글자의 사각형(Range)을 9×5 점으로 나누어 본다.
HERO_CONTRAST = r"""
() => {
  const rgb = (c) => c.match(/[\d.]+/g).map(Number).slice(0, 3).map((v) => (c.startsWith('color(') ? v * 255 : v));
  const lum = (c) => c.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = (a, b) => { const [h, l] = [lum(a), lum(b)].sort((x, y) => y - x); return (h + 0.05) / (l + 0.05); };
  const mix = (a, b, s) => a.map((v, i) => v * s + b[i] * (1 - s));
  const large = matchMedia('(min-width: 700px) and (min-height: 600px)').matches;
  const box = document.querySelector(large ? '.home-top' : '.home-hero');
  const stops = ['--hero-1', '--hero-2', '--hero-3'].map((n) => {
    const d = document.createElement('div'); d.style.color = getComputedStyle(box).getPropertyValue(n); box.append(d);
    const c = rgb(getComputedStyle(d).color); d.remove(); return c; });
  const r = box.getBoundingClientRect();
  const a = 160 * Math.PI / 180, sin = Math.sin(a), cos = Math.cos(a);
  const len = Math.abs(r.width * sin) + Math.abs(r.height * cos);
  const at = (x, y) => {
    const t = Math.max(0, Math.min(1, 0.5 + ((x - r.left - r.width / 2) * sin - (y - r.top - r.height / 2) * cos) / len));
    return t <= 0.52 ? mix(stops[1], stops[0], t / 0.52) : mix(stops[2], stops[1], (t - 0.52) / 0.48);
  };
  const worst = (el, white) => {
    const range = document.createRange(); range.selectNodeContents(el); const q = range.getBoundingClientRect();
    const fg = rgb(getComputedStyle(el).color); let min = Infinity;
    for (let i = 0; i <= 8; i++) for (let j = 0; j <= 4; j++) {
      min = Math.min(min, contrast(fg, mix([255, 255, 255], at(q.left + q.width * i / 8, q.top + q.height * j / 4), white)));
    }
    return Math.round(min * 100) / 100;
  };
  const buttons = [...box.querySelectorAll('.home-prayer')].map((b) => {
    const bg = getComputedStyle(b).backgroundColor.match(/[\d.]+/g).map(Number);
    return { alpha: bg[3] ?? 1, rest: worst(b, bg[3] ?? 1) };
  });
  return { date: worst(box.querySelector('.home-date'), 0), day: worst(box.querySelector('.home-day'), 0), buttons };
}
"""


@pytest.mark.parametrize("size", [None, {"width": 320, "height": 568}, {"width": 1280, "height": 800}], ids=["phone", "320", "large"])
@pytest.mark.parametrize("day,season,white", [
    (DAY, "advent", 0.14),
    (datetime.date(2026, 12, 28), "christmas", 0.12),
    (datetime.date(2027, 3, 3), "lent", 0.14),
    (datetime.date(2027, 4, 14), "easter", 0.08),
    (datetime.date(2027, 7, 7), "ordinary", 0.12),
])
def test_dark_hero_buttons_are_translucent_and_readable(browser, size, day, season, white):
    """다크 테마의 기도 단추는 채우지 않고 흰색을 조금 섞은 반투명 바탕이다. 다섯 절기에서 단추가 둘일 때(7시, 감사성찬례와 아침기도)
    단추의 글자, 날짜, 전례일의 이름이 놓인 자리의 바탕과 4.5:1 이상이다(이슈 #1054, ADR-088 §2). 흰색의 비율은 절기마다 정한 값이다.
    전례일의 이름은 그린 뒤에 채우므로(`heroDayOf`) 이름을 받은 뒤에 잰다. 이름이 히어로의 높이와 단추의 자리를 바꿀 수 있다."""
    ctx = _context(browser, size=size, touch=size is None or size["width"] < 700,
                   script="localStorage.setItem('bible-theme', 'dark');")
    try:
        page = ctx.new_page()
        _open_home(page, _at(7, day=day))
        assert page.locator(".home-top").get_attribute("data-hero") == season
        page.wait_for_function("() => document.querySelector('.home-day-name').textContent.trim() !== ''")
        m = page.evaluate(HERO_CONTRAST)
        assert len(m["buttons"]) == 2, m
        for b in m["buttons"]:
            assert b["alpha"] == pytest.approx(white, abs=0.005), m
            assert b["rest"] >= 4.5, m
        assert m["date"] >= 4.5 and m["day"] >= 4.5, m
    finally:
        ctx.close()


# ── 읽던 위치 ──


def test_reading_place_card_goes_where_the_book_list_goes(browser):
    """읽던 책의 카드는 성서 목록의 그 책과 같은 주소로 간다(ADR-090 §5, ADR-069 §4)."""
    seed = "localStorage.setItem('bible-last-read', JSON.stringify({ bookId: 'john', chapter: 3, verse: 16 }));"
    ctx = _context(browser, script=seed)
    try:
        page = ctx.new_page()
        _open_home(page)
        cards = page.locator(".home-places a.home-place")
        assert cards.count() == 1
        card = cards.first
        assert card.locator(".home-place-book").inner_text() == "요한의 복음서"
        assert card.locator(".home-place-chapter").inner_text() == "3장"
        href = card.get_attribute("href")
        assert page.locator(".home-places .home-empty").count() == 0

        page.evaluate("navigate('/new_testament')")
        page.wait_for_selector(".book-list")
        assert page.locator(".book-list a[href^='/john/']").first.get_attribute("href") == href

        page.evaluate("navigate('/')")
        page.wait_for_selector("#app > .home a.home-place")
        page.locator("a.home-place").first.click()
        page.wait_for_function(f"() => location.pathname + location.search === {json.dumps(href)}")
        page.wait_for_selector("article.chapter-text .verse")
    finally:
        ctx.close()


def test_book_read_last_comes_first(browser):
    """앱에서 장을 읽으면 홈에 그 책의 카드가 맨 앞에 생긴다(마지막에 읽은 책이 먼저, ADR-090 §5)."""
    seed = "localStorage.setItem('bible-last-read', JSON.stringify({ bookId: 'john', chapter: 3, verse: 16 }));"
    ctx = _context(browser, script=seed)
    try:
        page = ctx.new_page()
        _open_home(page)
        page.evaluate("navigate('/gen/2')")
        page.wait_for_selector("article.chapter-text .verse")
        page.wait_for_function("() => (JSON.parse(localStorage.getItem('bible-last-read') || 'null') || {}).bookId === 'gen'")
        page.locator("#tab-bar [data-tab='home']").click()
        page.wait_for_selector("#app > .home a.home-place")
        first = page.locator("a.home-place").first
        assert first.locator(".home-place-book").inner_text() == "창세기"
        assert first.locator(".home-place-chapter").inner_text() == "2장"
    finally:
        ctx.close()


# 책 이름이 한 줄(요한의 복음서)과 두 줄(고린토인들에게 보낸 첫째 편지, 데살로니카인들에게 보낸 둘째 편지)인 책을 읽은 기록.
# 저장소가 쓰는 문서처럼 북마크와 설정 칸도 둔다(test_reading_progress.py `_seed_reading`)
_PLACES_DOC = json.dumps({"schemaVersion": 2, "bookmarks": {"items": {}, "tombstones": {}}, "settings": {},
                          "reading": {"counts": {"dev": {"john": [1, 1], "1cor": [1, 1, 1], "2thess": [1]}}}})

# 카드마다 책 이름의 줄 수, 카드의 윗변(같은 줄인지), 장 이름의 윗변, 막대의 아래 끝, 카드의 아래 끝과 막대 사이,
# 책 이름과 장 이름 사이, 장 이름과 막대 사이
_PLACE_CARDS = """() => {
  const root = getComputedStyle(document.documentElement);
  const space1 = parseFloat(root.getPropertyValue('--space-1')), space3 = parseFloat(root.getPropertyValue('--space-3'));
  return [...document.querySelectorAll('.home-places a.home-place')].map((a) => {
    const box = a.getBoundingClientRect(), pad = parseFloat(getComputedStyle(a).paddingBottom);
    const book = a.querySelector('.home-place-book'), chapter = a.querySelector('.home-place-chapter').getBoundingClientRect();
    const bar = a.querySelector('.home-place-bar').getBoundingClientRect();
    return { book: book.textContent, lines: Math.round(book.getBoundingClientRect().height / parseFloat(getComputedStyle(book).lineHeight)),
             row: Math.round(box.top), chapterTop: chapter.top, barBottom: bar.bottom, inset: box.bottom - bar.bottom, pad,
             bookGap: chapter.top - book.getBoundingClientRect().bottom, gap: bar.top - chapter.bottom, space1, space3 };
  });
}"""


def _assert_bars_line_up(cards):
    rows = {}
    for c in cards:
        rows.setdefault(c["row"], []).append(c)
        assert abs(c["inset"] - c["pad"]) < 0.5, c
        assert c["gap"] >= c["space3"] - 0.5, c
        assert c["bookGap"] >= c["space1"] - 0.5, c
    # 같은 줄에 책 이름의 줄 수가 다른 카드가 있어야 이 시험이 뜻이 있다
    assert any(len({c["lines"] for c in row}) > 1 for row in rows.values()), cards
    for row in rows.values():
        assert max(c["barBottom"] for c in row) - min(c["barBottom"] for c in row) < 0.5, row
        assert max(c["chapterTop"] for c in row) - min(c["chapterTop"] for c in row) < 0.5, row


@pytest.mark.parametrize("size,touch,font", [
    ({"width": 402, "height": 874}, True, None),
    ({"width": 320, "height": 640}, True, 16),
    ({"width": 320, "height": 640}, True, 24),
    ({"width": 1280, "height": 800}, False, None),
], ids=["402", "320-font16", "320-font24", "1280"])
def test_reading_place_bars_line_up_at_the_card_bottom(browser, size, touch, font):
    """같은 줄의 「읽던 위치」 카드는 책 이름이 몇 줄이든 장 이름의 윗변과 진행 막대의 아래 끝이 같은 높이이고, 막대는 카드 안의 아래 끝에 있다.
    책 이름과 장 이름 사이는 적어도 `--space-1`, 장 이름과 막대 사이는 적어도 `--space-3`이다(#1083, #1090). 큰 화면은 두 줄의 격자라 같은 줄의 카드끼리 본다.
    책 이름이 세 줄이 되는 경우는 시험 글꼴에서 생기지 않아 한 카드의 이름을 길게 바꿔 본다."""
    seed = f"localStorage.setItem('bible-bookmarks-v2', {json.dumps(_PLACES_DOC)});"
    if font:
        seed += f"localStorage.setItem('bible-font-size', '{font}');"
    ctx = _context(browser, size=size, touch=touch, script=seed)
    try:
        page = ctx.new_page()
        _open_home(page)
        cards = page.evaluate(_PLACE_CARDS)
        assert sorted(c["book"] for c in cards) == ["고린토인들에게 보낸 첫째 편지", "데살로니카인들에게 보낸 둘째 편지", "요한의 복음서"]
        _assert_bars_line_up(cards)

        page.evaluate("""() => { const b = [...document.querySelectorAll('.home-place-book')].find((e) => e.textContent.startsWith('데살로니카'));
                                 b.textContent = '데살로니카인들에게 보낸 둘째 편지 데살로니카인들에게'; }""")
        cards = page.evaluate(_PLACE_CARDS)
        assert max(c["lines"] for c in cards) >= 3, cards
        _assert_bars_line_up(cards)
    finally:
        ctx.close()


# 큰 화면(두 줄)에서도 칸을 넘치는 열두 권과, 넘치지 않는 두 권
_MANY_BOOKS = ["gen", "exod", "lev", "num", "deut", "josh", "matt", "mark", "luke", "john", "acts", "rom"]
_FEW_BOOKS = ["john", "gen"]


def _places_seed(books):
    doc = {"schemaVersion": 2, "bookmarks": {"items": {}, "tombstones": {}}, "settings": {},
           "reading": {"counts": {"dev": {b: [1] for b in books}}}}
    return f"localStorage.setItem('bible-bookmarks-v2', {json.dumps(json.dumps(doc))});"


# 스크롤 막대가 차지하는 높이(가로)와 폭(세로), 옆으로 넘칠 수 있는지, 카드의 아래 끝과 막대 사이, 막대의 가운데 높이
_PLACE_SCROLLBAR = """() => {
  const list = document.querySelector('.home-place-list'), box = list.getBoundingClientRect();
  const bar = list.offsetHeight - list.clientHeight;
  const cards = Math.max(...[...list.querySelectorAll('.home-place')].map((a) => a.getBoundingClientRect().bottom));
  return { bar, side: list.offsetWidth - list.clientWidth, overflows: list.scrollWidth > list.clientWidth,
           gap: box.bottom - bar - cards, left: box.left, y: box.bottom - bar / 2 };
}"""


@pytest.fixture
def overlay_scrollbar_browser(browser_type, browser_type_launch_args):
    """스크롤 막대를 숨기지 않고, 맥의 기본 설정처럼 스크롤할 때만 겹쳐 보이는 막대(overlay scrollbar)를 쓰는 Chromium. Playwright는 막대를 모두
    숨기는 인자(`--hide-scrollbars`)를 기본으로 붙이므로 뺀다. 통계 차단 인자는 그대로다. 따로 띄운 브라우저라 서비스 워커는 시험이 막고, 글꼴 CDN은
    여기서 막는다(conftest.py의 `browser`와 같다)."""
    args = [*browser_type_launch_args.get("args", []), "--enable-features=OverlayScrollbar"]
    b = browser_type.launch(**{**browser_type_launch_args, "args": args, "ignore_default_args": ["--hide-scrollbars"]})
    new_context = b.new_context

    def without_font_cdn(**kwargs):
        ctx = new_context(**kwargs)
        ctx.route(FONT_CDN_URL, lambda route: route.abort())
        return ctx

    b.new_context = without_font_cdn
    yield b
    b.close()


@pytest.mark.only_browser("chromium")
@pytest.mark.parametrize("size,touch,books,shown", [
    ({"width": 1280, "height": 800}, False, _MANY_BOOKS, True),
    ({"width": 480, "height": 800}, False, _MANY_BOOKS, True),
    ({"width": 1280, "height": 800}, False, _FEW_BOOKS, False),
    ({"width": 402, "height": 874}, True, _MANY_BOOKS, False),
    ({"width": 1180, "height": 820}, True, _MANY_BOOKS, False),
], ids=["pc", "pc-narrow", "pc-fits", "phone", "tablet"])
def test_reading_places_show_a_scrollbar_to_mouse_users(overlay_scrollbar_browser, size, touch, books, shown):
    """마우스를 쓰는 기기에서는 「읽던 위치」의 카드가 넘치면 카드 아래에 가로 스크롤 막대가 늘 보인다(ADR-090 §5). 창의 폭과는 상관없다.
    넘치지 않거나 터치 기기이면 없다. 막대를 끌면 카드가 옆으로 넘어간다."""
    ctx = overlay_scrollbar_browser.new_context(
        viewport=size, timezone_id="Asia/Seoul", has_touch=touch, is_mobile=touch, service_workers="block",
        **({"user_agent": IPHONE_UA} if touch else {}))
    ctx.add_init_script(CLEAR_APP_STORAGE + _places_seed(books))
    try:
        page = ctx.new_page()
        _open_home(page)
        page.wait_for_selector(".home-places a.home-place")
        got = page.evaluate(_PLACE_SCROLLBAR)
        assert got["overflows"] == (books is _MANY_BOOKS), got
        assert (got["bar"] > 0) == shown, got
        assert got["side"] == 0, got
        if not shown:
            return
        assert got["gap"] >= 8, got
        page.locator(".home-place-list").scroll_into_view_if_needed()
        page.evaluate("() => { const r = document.querySelector('.home-place-list').getBoundingClientRect(); scrollBy(0, r.bottom - innerHeight / 2); }")
        got = page.evaluate(_PLACE_SCROLLBAR)
        x = got["left"] + 40
        page.mouse.move(x, got["y"])
        page.mouse.down()
        page.mouse.move(x + 120, got["y"], steps=6)
        page.mouse.up()
        page.wait_for_function("() => document.querySelector('.home-place-list').scrollLeft > 50")
        assert page.evaluate("location.pathname") == "/"
    finally:
        ctx.close()


@pytest.mark.only_browser("chromium")
def test_reading_places_scrollbar_stays_wide_enough_to_grab_with_every_book(overlay_scrollbar_browser):
    """읽은 책이 일흔세 권이어도 좁은 창의 스크롤 막대 손잡이는 잡을 수 있는 폭(48px)이다. 손잡이를 누르고 있으면 그대로이고, 손잡이 밖의
    막대를 누르면 카드가 넘어간다. 폭을 정하지 않으면 18px이라 같은 자리가 손잡이 밖이다."""
    ctx = overlay_scrollbar_browser.new_context(
        viewport={"width": 480, "height": 800}, timezone_id="Asia/Seoul", service_workers="block")
    try:
        page = ctx.new_page()
        books = [b["id"] for b in page.request.get(f"{BASE_URL}/data/books.json").json()]
        ctx.add_init_script(CLEAR_APP_STORAGE + _places_seed(books))
        _open_home(page)
        page.wait_for_selector(".home-places a.home-place")
        assert page.locator(".home-place-list > li").count() == 73  # 목록의 75개 가운데 카드가 되는 책
        got = page.evaluate(_PLACE_SCROLLBAR)
        x = got["left"] + 16 + 35
        page.mouse.move(x, got["y"])
        page.mouse.down()
        page.wait_for_timeout(300)
        assert page.evaluate("document.querySelector('.home-place-list').scrollLeft") == 0
        page.mouse.move(x + 60, got["y"], steps=6)
        page.mouse.up()
        page.wait_for_function("() => document.querySelector('.home-place-list').scrollLeft > 50")
    finally:
        ctx.close()


@pytest.mark.only_browser("chromium")
def test_reading_places_scrollbar_thumb_stays_filled_in_forced_colors(overlay_scrollbar_browser):
    """고대비 모드에서는 손잡이를 글자 색으로 채워 막대의 바탕과 구분한다. 포인터를 올리거나 끄는 동안에도 채운 그대로다."""
    ctx = overlay_scrollbar_browser.new_context(
        viewport={"width": 1280, "height": 800}, timezone_id="Asia/Seoul", service_workers="block", forced_colors="active")
    ctx.add_init_script(CLEAR_APP_STORAGE + _places_seed(_MANY_BOOKS))
    try:
        page = ctx.new_page()
        _open_home(page)
        page.wait_for_selector(".home-places a.home-place")
        page.wait_for_selector("#launch-screen", state="detached")   # 시작 화면이 사라지는 동안은 색이 섞여 찍힌다
        page.evaluate("() => { const r = document.querySelector('.home-place-list').getBoundingClientRect(); scrollBy(0, r.bottom - innerHeight / 2); }")
        got = page.evaluate(_PLACE_SCROLLBAR)
        x, y = got["left"] + 60, got["y"]
        clip = {"x": x - 20, "y": y - 2, "width": 40, "height": 4}   # 손잡이의 안쪽
        rest = page.screenshot(clip=clip)
        right = got["left"] + page.evaluate("document.querySelector('.home-place-list').clientWidth")
        assert page.screenshot(clip={**clip, "x": right - 60}) != rest, "track"   # 손잡이가 없는 쪽의 막대 바탕
        page.mouse.move(x, y)
        page.wait_for_timeout(200)
        assert page.screenshot(clip=clip) == rest, "hover"
        page.mouse.down()
        page.wait_for_timeout(200)
        assert page.screenshot(clip=clip) == rest, "active"
        page.mouse.up()
    finally:
        ctx.close()


# 왼쪽 끝과 오른쪽 끝에서 투명해지는 폭, 마스크가 막대의 자리로 남겨 두는 높이와 실제 막대의 높이
_PLACE_FADE = """async (left) => {
  const list = document.querySelector('.home-place-list');
  list.scrollLeft = left === 'end' ? list.scrollWidth : left;
  await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
  const cs = getComputedStyle(list), px = (name) => parseFloat(cs.getPropertyValue(name)) || 0;
  return { start: px('--place-fade-start'), end: px('--place-fade-end'), masked: cs.maskImage !== 'none',
           room: px('--place-bar'), bar: list.offsetHeight - list.clientHeight };
}"""


@pytest.mark.only_browser("chromium")
@pytest.mark.parametrize("size,touch", [
    ({"width": 1280, "height": 800}, False),
    ({"width": 1180, "height": 820}, True),
    ({"width": 1280, "height": 580}, False),
    ({"width": 874, "height": 402}, True),
], ids=["pc", "tablet", "pc-short", "phone-landscape"])
def test_reading_places_fade_at_the_side_with_more_cards(overlay_scrollbar_browser, size, touch):
    """「읽던 위치」의 카드가 화면 가운데에서 잘리면 그쪽의 끝 16px이 투명해진다(ADR-090 §5). 폭이 넓고 높이가 낮은 창은 휴대폰 배치여도
    그렇다. 그쪽에 카드가 더 없으면 그대로다. 스크롤 막대는 투명해지지 않는다: 마스크가 막대의 높이만큼 남겨 둔다."""
    ctx = overlay_scrollbar_browser.new_context(
        viewport=size, timezone_id="Asia/Seoul", has_touch=touch, is_mobile=touch, service_workers="block",
        **({"user_agent": IPHONE_UA} if touch else {}))
    ctx.add_init_script(CLEAR_APP_STORAGE + _places_seed(_MANY_BOOKS))
    try:
        page = ctx.new_page()
        _open_home(page)
        page.wait_for_selector(".home-places a.home-place")
        for left, want in ((0, (0, 16)), (150, (16, 16)), ("end", (16, 0))):
            got = page.evaluate(_PLACE_FADE, left)
            assert abs(got["start"] - want[0]) < 0.5 and abs(got["end"] - want[1]) < 0.5, (left, got)
            assert got["masked"] and got["room"] == got["bar"], got
    finally:
        ctx.close()


@pytest.mark.only_browser("chromium")
@pytest.mark.parametrize("size,touch,books", [
    ({"width": 1280, "height": 800}, False, _FEW_BOOKS),
    ({"width": 402, "height": 874}, True, _MANY_BOOKS),
], ids=["pc-fits", "phone"])
def test_reading_places_do_not_fade_without_a_cut_inside_the_screen(browser, size, touch, books):
    """카드가 넘치지 않으면 투명해지는 곳이 없다. 세로로 든 휴대폰은 카드가 화면의 끝까지 이어지므로 투명하게 하지 않는다."""
    ctx = _context(browser, size=size, touch=touch, script=_places_seed(books))
    try:
        page = ctx.new_page()
        _open_home(page)
        page.wait_for_selector(".home-places a.home-place")
        got = page.evaluate(_PLACE_FADE, 150)
        assert (got["start"], got["end"]) == (0, 0) or not got["masked"], got
    finally:
        ctx.close()


def test_empty_home_shows_one_line_for_each_section(browser):
    ctx = _context(browser)
    try:
        page = ctx.new_page()
        _open_home(page)
        assert page.locator(".home-places .home-empty").inner_text() == "성서를 읽으면 책마다 읽던 곳이 여기에 보입니다"
        assert page.locator(".home-bookmarks .home-empty").inner_text() == "저장한 북마크가 여기에 보입니다"
        assert page.locator(".home-place, .home-bookmark, .home-all").count() == 0
    finally:
        ctx.close()


# ── 최근 북마크 ──


def _bm(i, book, chapter, verse, created):
    return {"type": "bookmark", "id": f"bm-{i}", "bookId": book, "chapter": chapter, "verseSpec": verse, "createdAt": created}


BOOKMARKS = [
    _bm(1, "gen", 1, "all", 1_000),
    {"type": "folder", "id": "f-1", "name": "폴더", "expanded": False, "children": [_bm(2, "john", 3, "16", 4_000)]},
    _bm(3, "ps", 23, "1", 2_000),
    _bm(4, "rom", 8, "28", 3_000),
]


def _save_bookmarks_and_redraw(page, tree):
    """북마크를 저장하고 홈을 다시 그린다. 다시 불러오면 컨텍스트의 초기화 스크립트(`CLEAR_APP_STORAGE`)가 저장소를 비우므로 라우터로 다녀온다."""
    page.evaluate(f"() => window.syncStoreV2.saveBookmarks({json.dumps(tree)})")
    page.evaluate("navigate('/old_testament')")
    page.wait_for_selector(".book-list")
    page.evaluate("navigate('/')")
    page.wait_for_selector("#app > .home a.home-bookmark")


def test_recent_bookmarks_show_the_three_newest_with_text(browser):
    """저장한 때가 늦은 셋(폴더 안의 것도 센다)과 첫 절의 본문 한 줄. 누르면 그 절이다(ADR-090 §5)."""
    ctx = _context(browser)
    try:
        page = ctx.new_page()
        _open_home(page)
        _save_bookmarks_and_redraw(page, BOOKMARKS)
        page.wait_for_function("() => [...document.querySelectorAll('.home-bookmark-text')].every((t) => t.textContent !== '')")
        rows = page.evaluate("""() => [...document.querySelectorAll('a.home-bookmark')].map((a) => [
            a.getAttribute('href'), a.querySelector('.home-bookmark-ref').textContent, a.querySelector('.home-bookmark-text').textContent])""")
        assert [r[0] for r in rows] == ["/john/3/16", "/rom/8/28", "/ps/23/1"], rows
        assert rows[0][2].startswith("하느님은 이 세상을 극진히 사랑하셔서"), rows
        assert rows[1][2].startswith("하느님을 사랑하는 사람들"), rows
        assert rows[2][2].startswith("야훼는 나의 목자"), rows
        assert all(r[1] for r in rows), rows
        # 「모두 보기」는 홈을 떠나지 않고 북마크 목록을 연다(ADR-096 §6)
        assert page.locator(".home-all").get_attribute("href") == "/bookmarks"
        page.locator(".home-all").click()
        page.wait_for_selector("#bookmark-drawer", state="visible")
        assert page.evaluate("() => location.pathname") == "/"
        page.locator("#bookmark-drawer-close").click()
        page.wait_for_selector("#bookmark-drawer", state="hidden")

        page.locator("a.home-bookmark").first.click()
        page.wait_for_url(f"{BASE_URL}/john/3/16")
    finally:
        ctx.close()


def test_snippet_drops_the_paragraph_mark(browser):
    """본문 한 줄에는 단락 기호(¶)가 없다. 창세기 1:1은 「¶ 한처음에」로 시작한다."""
    ctx = _context(browser)
    try:
        page = ctx.new_page()
        _open_home(page)
        _save_bookmarks_and_redraw(page, [BOOKMARKS[0]])
        page.wait_for_function("() => document.querySelector('.home-bookmark-text')?.textContent !== ''")
        assert page.locator(".home-bookmark-text").inner_text() == "한처음에 하느님께서 하늘과 땅을 지어내셨다."
    finally:
        ctx.close()


# ── 프로필 단추, 탭, 화면의 틀 ──


def test_profile_menu_opens_settings_in_the_home_tab_without_the_removed_rows(browser):
    """인사말 줄 끝의 프로필 단추(ADR-092 §1)가 연 메뉴의 「설정」은 `/settings`를 열고 홈 탭이 켜져 있다. 없앤 설정은 없다(ADR-090 §4)."""
    ctx = _context(browser)
    try:
        page = ctx.new_page()
        _open_home(page)
        btn = page.locator(".home-greeting .profile-btn")
        assert btn.get_attribute("aria-label") == "프로필 메뉴"
        btn.click()
        link = page.locator("#profile-menu a.profile-menu-item[href='/settings']")
        assert link.get_attribute("href") == "/settings" and link.inner_text().strip() == "설정"
        link.click()
        page.wait_for_url(f"{BASE_URL}/settings")
        page.wait_for_selector("#tab-bar [data-tab='home'][aria-current='page']")
        page.get_by_role("switch", name="절기에 맞춰 바탕색 적용").wait_for()
        assert page.get_by_text("시작 화면", exact=True).count() == 0
        assert page.get_by_text("읽던 페이지에서 시작", exact=True).count() == 0
        assert page.get_by_role("switch", name="읽던 페이지에서 시작").count() == 0
        assert page.evaluate("() => [...document.querySelectorAll('#app h2, #app h3')].map((h) => h.textContent.trim())").count("시작") == 0
    finally:
        ctx.close()


def test_home_tab_on_home_scrolls_to_the_top(browser):
    """이미 홈이면 홈 탭은 맨 위로 올린다(ADR-090 §3)."""
    ctx = _context(browser, size={"width": 390, "height": 500})
    try:
        page = ctx.new_page()
        _open_home(page)
        _save_bookmarks_and_redraw(page, BOOKMARKS)
        page.evaluate("() => window.scrollTo(0, document.documentElement.scrollHeight)")
        page.wait_for_function("() => window.scrollY > 50")
        page.locator("#tab-bar [data-tab='home']").click()
        page.wait_for_function("() => window.scrollY === 0", timeout=3_000)
        assert page.evaluate("() => location.pathname") == "/"
    finally:
        ctx.close()


def test_bible_tab_brings_back_the_chapter_and_its_scroll(browser):
    """성서 탭은 다른 탭(홈)에서 누르면 마지막으로 본 장과 그 스크롤로 돌아간다(ADR-090 §3)."""
    ctx = _context(browser)
    try:
        page = ctx.new_page()
        _open_home(page)
        page.locator("#tab-bar [data-tab='bible']").click()
        page.wait_for_url(f"{BASE_URL}/bible")
        page.evaluate("navigate('/gen/1')")
        page.wait_for_selector("article.chapter-text .verse")
        page.evaluate("() => window.scrollTo({ top: 1200, behavior: 'instant' })")   # html의 scroll-behavior: smooth를 피한다(test_tabbar.py)
        page.wait_for_timeout(400)
        y = page.evaluate("() => window.scrollY")
        assert y > 1000
        # 아래로 스크롤하면 탭 바가 성서 탭 원 하나로 접힌다. 그 원을 누르면 옮기지 않고 펼친다(ADR-090 §1, ADR-030 P4)
        page.wait_for_selector("#tab-dock.collapsed")
        page.locator("#tab-bar [data-tab='bible']").click()
        page.wait_for_selector("#tab-dock:not(.collapsed)")
        page.wait_for_timeout(400)
        assert page.evaluate("() => location.pathname") == "/gen/1"
        page.locator("#tab-bar [data-tab='home']").click()
        page.wait_for_selector("#app > .home")
        page.locator("#tab-bar [data-tab='bible']").click()
        page.wait_for_url(f"{BASE_URL}/gen/1")
        page.wait_for_function(f"() => Math.abs(window.scrollY - {y}) <= 2", timeout=5_000)
    finally:
        ctx.close()


_THEME = """(name) => ({
    meta: document.querySelector('meta[name="theme-color"]').content,
    want: getComputedStyle(document.documentElement).getPropertyValue(name).trim(),
})"""


def test_theme_color_is_the_home_top_on_home(browser):
    """`theme-color`는 홈에서 홈의 맨 위 색(`--home-top`)이고 다른 화면에서는 바탕(`--bg`)이다(ADR-088 §8, ADR-090 §5)."""
    ctx = _context(browser)
    try:
        page = ctx.new_page()
        _open_home(page)
        page.wait_for_function("() => document.documentElement.classList.contains('launch-done')")
        home = page.evaluate(_THEME, "--home-top")
        assert home["meta"] == home["want"] and home["want"], home
        bg = page.evaluate("() => getComputedStyle(document.documentElement).getPropertyValue('--bg').trim()")
        assert bg != home["want"]
        page.evaluate("navigate('/old_testament')")
        page.wait_for_selector(".book-list")
        other = page.evaluate(_THEME, "--bg")
        assert other["meta"] == other["want"], other
        assert not page.evaluate("() => document.documentElement.classList.contains('home-view')")
        page.locator("#tab-bar [data-tab='home']").click()
        page.wait_for_selector("#app > .home")
        assert page.evaluate(_THEME, "--home-top")["meta"] == home["want"]
    finally:
        ctx.close()


def test_small_home_hides_the_title_bar(browser):
    """휴대폰의 홈에는 제목 표시줄이 보이지 않는다. 제목은 스크린 리더에 남는다(ADR-090 §5)."""
    ctx = _context(browser)
    try:
        page = ctx.new_page()
        _open_home(page)
        clip = "() => getComputedStyle(document.getElementById('app-header')).clipPath"
        assert page.evaluate(clip) == "inset(50%)"
        assert page.get_by_role("heading", name="홈", level=1).count() == 1
        page.evaluate("navigate('/old_testament')")
        page.wait_for_selector(".book-list")
        assert page.evaluate(clip) == "none"
        assert page.locator("#app-header").bounding_box()["height"] > 30
    finally:
        ctx.close()


def test_large_screen_hides_the_home_profile_button_and_marks_the_home_tab(browser):
    """큰 화면은 상단 바의 프로필 단추를 쓰므로 홈의 프로필 단추를 숨기고, 상단 바의 「홈」이 지금 화면이다(ADR-092 §1, ADR-090 §1)."""
    ctx = _context(browser, size={"width": 1280, "height": 800}, touch=False)
    try:
        page = ctx.new_page()
        _open_home(page)
        assert not page.locator(".home-greeting .profile-btn").is_visible()
        assert page.locator("#settings-anchor .profile-btn").is_visible()
        assert page.locator("#header-home").get_attribute("aria-current") == "page"
        assert page.locator("#header-bible").get_attribute("aria-current") is None
        assert page.locator("#app-header").is_visible()
        assert page.locator(".home-greeting-text").inner_text() == "Via Media"
    finally:
        ctx.close()


def test_book_list_has_no_resume_banner(browser):
    """성서 목록에는 이어 읽기 알약과 배너가 없다. 홈의 읽던 위치가 대신한다(ADR-090 §7)."""
    seed = "localStorage.setItem('bible-last-read', JSON.stringify({ bookId: 'john', chapter: 3, verse: 16 }));"
    ctx = _context(browser, script=seed)
    try:
        page = ctx.new_page()
        page.goto(f"{BASE_URL}/old_testament")
        wait_app_ready(page)
        page.wait_for_selector(".book-list")
        assert page.locator(".resume-banner, #resume-banner-slot").count() == 0
    finally:
        ctx.close()
