"""E2E: 홈 히어로의 이번 주 줄(ADR-103 §5, 설계 office-days-week-line §9).

일요일부터 토요일까지 요일 글자와 그 아래 그날의 날짜 숫자(이슈 #1157), 그날의 전례독서를 그날 읽은 날에만 숫자 아래에 점(감사성찬례,
아침기도, 저녁기도의 차례), 그 아래 둘째 줄에 낮기도와 밤기도의 별표(사용자 결정 2026-12-24, 안 B), 오늘은 요일 글자 위의 작은 비둘기다.
줄 전체가 하나의 이름으로 읽히고, 이름에 날짜가 들어간다.
휴대폰과 세로로 든 태블릿은 기도 단추 아래(가는 선 뒤), 넓은 히어로(PC)는 오른쪽 아래의 상자다. 기록은 동기화 문서에 직접 넣어 만든다.

Covers:
  - 점의 수와 차례, 별표의 수와 자리(점 줄 아래), 날짜 숫자(요일 글자 아래, 오늘은 굵게), 오늘의 비둘기(요일 글자 위), 접근성 이름
  - 기록이 없는 주: 요일 글자, 날짜 숫자, 비둘기만, 이름은 「이번 주 기록 없음, 오늘은 12월 24일 목요일」
  - 달이 바뀌는 주는 숫자만 1부터 다시 세고, 이름은 달이 바뀐 날짜에 달을 붙인다
  - 자정을 넘기면 맨 위의 날짜 줄과 오늘의 숫자가 함께 바뀐다
  - 폭 320px와 글자 크기 24에서 일곱 칸이 한 줄에 들어간다
  - 데스크톱 1280px은 히어로 오른쪽 아래의 상자(폭 320px, 기도 단추와 아래 끝을 맞춤), 세로로 든 태블릿(820×1180)은 단추 아래
  - 다크 테마와 다섯 절기에서 요일 글자와 날짜 숫자의 대비가 4.5:1 이상이다
  - 기도 단추와 줄 사이의 가는 선은 양 끝 30%에서 투명해지고 가운데는 히어로 글자 색 20%다(이슈 #1172)
  - 점과 별표는 기도마다의 색이고(감사성찬례 빨강, 아침기도와 낮기도 황토, 저녁기도와 밤기도 남색), 다섯 절기의 히어로 위에서 3:1 이상이다.
    강제 색상에서는 모두 글자의 시스템 색이다(이슈 #1172)
  - 홈을 보는 동안 다른 탭이 기록을 저장하면 1분 틱 뒤에 점이 생긴다. 동기화로 받은 기록도 홈을 다시 그린다
"""

import datetime
import json
import re

import pytest

from .conftest import BASE_URL, CLEAR_APP_STORAGE, IPHONE_UA, MOBILE_VIEWPORT, wait_app_ready

KST = datetime.timezone(datetime.timedelta(hours=9))
# 2026-12-24(목) 9시
NOW = datetime.datetime(2026, 12, 24, 9, 0, tzinfo=KST)
MARKS = {"2026-12-20": "e", "2026-12-21": "cmv", "2026-12-22": "e", "2026-12-23": "cdemv", "2026-12-24": "dm",
         "2026-12-19": "e", "2026-12-27": "m"}   # 지난 주와 다음 주의 기록은 보이지 않는다

WEEK = """() => {
  const line = document.querySelector('.home-hero .home-week');
  return {
    role: line.getAttribute('role'), label: line.getAttribute('aria-label'), tabindex: line.getAttribute('tabindex'),
    days: [...line.querySelectorAll('.home-week-day')].map((d) => ({
      letter: d.querySelector('.home-week-letter').firstChild.textContent,
      num: d.querySelector('.home-week-num').textContent,
      numWeight: getComputedStyle(d.querySelector('.home-week-num')).fontWeight,
      hidden: d.getAttribute('aria-hidden'),
      today: d.classList.contains('home-week-day--today'),
      dove: !!d.querySelector('.home-week-dove'),
      dots: [...d.querySelectorAll('.home-week-dot')].map((x) => x.dataset.office),
      bonus: [...d.querySelectorAll('.home-week-bonus-mark')].map((x) => x.dataset.office),
    })),
  };
}"""


def _doc(offices):
    return json.dumps({"schemaVersion": 2, "bookmarks": {"items": {}, "tombstones": {}}, "settings": {},
                       "reading": {"offices": offices}})


def _context(browser, *, size=None, touch=True, script=""):
    if size is None:
        ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA, has_touch=True, is_mobile=True, timezone_id="Asia/Seoul")
    else:
        ctx = browser.new_context(viewport=size, timezone_id="Asia/Seoul", has_touch=touch, is_mobile=touch,
                                  **({"user_agent": IPHONE_UA} if touch else {}))
    ctx.add_init_script(CLEAR_APP_STORAGE + script)
    return ctx


def _seed(offices):
    return f"localStorage.setItem('bible-bookmarks-v2', {json.dumps(_doc(offices))});"


def _open(page, when=NOW):
    page.clock.set_fixed_time(when)
    page.goto(f"{BASE_URL}/")
    wait_app_ready(page)
    page.wait_for_selector("#app > .home .home-week")


def test_점과_별표와_오늘의_비둘기(browser):
    ctx = _context(browser, script=_seed(MARKS))
    try:
        page = ctx.new_page()
        _open(page)
        w = page.evaluate(WEEK)
        assert [d["letter"] for d in w["days"]] == list("일월화수목금토")
        assert [d["dots"] for d in w["days"]] == [
            ["eucharist"], ["morning", "evening"], ["eucharist"], ["eucharist", "morning", "evening"], ["morning"], [], []]
        assert [d["bonus"] for d in w["days"]] == [[], ["compline"], [], ["midday", "compline"], ["midday"], [], []]
        assert [d["today"] for d in w["days"]] == [False, False, False, False, True, False, False]
        assert [d["dove"] for d in w["days"]] == [False, False, False, False, True, False, False]
        # 줄 전체가 하나의 이름으로 읽히는 그림이고 칸은 읽히지 않는다. 통계 화면이 생기기 전이라 포커스를 받지 않는다
        assert w["role"] == "img" and w["tabindex"] is None
        assert all(d["hidden"] == "true" for d in w["days"])
        assert [d["num"] for d in w["days"]] == ["20", "21", "22", "23", "24", "25", "26"]
        assert [d["numWeight"] for d in w["days"]] == ["500", "500", "500", "500", "700", "500", "500"]
        assert w["label"] == ("이번 주 기록: 12월 20일 일요일 감사성찬례, 21일 월요일 아침기도와 저녁기도, 덤으로 밤기도, "
                              "22일 화요일 감사성찬례, 23일 수요일 감사성찬례, 아침기도와 저녁기도, 덤으로 낮기도와 밤기도, "
                              "24일 목요일(오늘) 아침기도, 덤으로 낮기도")
        geo = page.evaluate("""() => {
          const day = document.querySelectorAll('.home-week-day')[3];
          const box = (s) => day.querySelector(s).getBoundingClientRect();
          const today = document.querySelector('.home-week-day--today');
          const letter = today.querySelector('.home-week-letter').getBoundingClientRect();
          const dove = today.querySelector('.home-week-dove').getBoundingClientRect();
          const dots = [...day.querySelectorAll('.home-week-dot')].map((d) => d.getBoundingClientRect());
          const cell = day.getBoundingClientRect();
          const size = (s) => parseFloat(getComputedStyle(day.querySelector(s)).fontSize);
          return { letterBottom: box('.home-week-letter').bottom, numTop: box('.home-week-num').top, numBottom: box('.home-week-num').bottom,
            sizes: [size('.home-week-letter'), size('.home-week-num')],
            dotsTop: box('.home-week-dots').top, dotsBottom: box('.home-week-dots').bottom,
            bonusTop: box('.home-week-bonus').top, dot: [dots[0].width, dots[0].height, dots[1].left - dots[0].right],
            dotsCenter: (dots[0].left + dots[2].right) / 2, cellCenter: (cell.left + cell.right) / 2,
            doveBottom: dove.bottom, doveTop: dove.top, letterTop: letter.top, doveSize: dove.width };
        }""")
        assert geo["dot"] == [6, 6, 3]
        # 숫자(15px)는 요일 글자(11px) 바로 아래, 점은 숫자 아래 5px이다
        assert geo["sizes"] == [11, 15]
        assert round(geo["numTop"] - geo["letterBottom"]) == 0
        assert round(geo["dotsTop"] - geo["numBottom"]) == 5
        assert round(geo["bonusTop"] - geo["dotsBottom"]) == 5
        assert abs(geo["dotsCenter"] - geo["cellCenter"]) < 1
        # 비둘기(처음 글자 크기에서 14px)는 요일 글자 상자의 위 끝에서 10px 위에 있다
        assert round(geo["doveSize"]) == 14
        assert round(geo["letterTop"] - geo["doveTop"]) == 10
        # 기도 단추와 줄 사이에 가는 선이 있다
        assert page.evaluate("""() => { const r = document.querySelector('.home-week-rule').getBoundingClientRect();
          return r.height === 1 && r.top > document.querySelector('.home-prayers').getBoundingClientRect().bottom; }""")
    finally:
        ctx.close()


def test_기록이_없는_주는_요일_글자와_숫자와_비둘기만(browser):
    ctx = _context(browser, script=_seed({"2026-12-19": "emv"}))
    try:
        page = ctx.new_page()
        _open(page)
        w = page.evaluate(WEEK)
        assert all(not d["dots"] and not d["bonus"] for d in w["days"])
        assert [d["dove"] for d in w["days"]][4] is True
        assert [d["num"] for d in w["days"]] == ["20", "21", "22", "23", "24", "25", "26"]
        assert w["label"] == "이번 주 기록 없음, 오늘은 12월 24일 목요일"
        # 점과 별표의 줄 높이는 비워 둔다: 기록이 있는 주와 줄의 높이가 같다
        empty = page.evaluate("() => document.querySelector('.home-week').getBoundingClientRect().height")
    finally:
        ctx.close()
    ctx = _context(browser, script=_seed(MARKS))
    try:
        page = ctx.new_page()
        _open(page)
        assert page.evaluate("() => document.querySelector('.home-week').getBoundingClientRect().height") == empty
    finally:
        ctx.close()


@pytest.mark.parametrize("width,font", [(320, None), (320, 24), (390, 24)])
def test_좁은_화면과_큰_글자에서도_일곱_칸이_한_줄에_들어간다(browser, width, font):
    script = _seed(MARKS) + (f"localStorage.setItem('bible-font-size', '{font}');" if font else "")
    ctx = _context(browser, size={"width": width, "height": 640}, script=script)
    try:
        page = ctx.new_page()
        _open(page)
        m = page.evaluate("""() => {
          const line = document.querySelector('.home-week').getBoundingClientRect();
          const hero = document.querySelector('.home-hero'), cs = getComputedStyle(hero);
          const inner = hero.getBoundingClientRect().width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
          const days = [...document.querySelectorAll('.home-week-day')].map((d) => d.getBoundingClientRect());
          const marks = [...document.querySelectorAll('.home-week-day')].map((d) => {
            const r = d.getBoundingClientRect();
            return [...d.querySelectorAll('.home-week-dot, .home-week-bonus-mark, .home-week-num')].every((x) => {
              const b = x.getBoundingClientRect(); return b.left >= r.left - 0.5 && b.right <= r.right + 0.5; });
          });
          return { tops: new Set(days.map((d) => Math.round(d.top))).size, line: line.width, inner,
            scroll: document.documentElement.scrollWidth, view: innerWidth, marks };
        }""")
        assert m["tops"] == 1, m
        assert m["line"] <= m["inner"] + 0.5, m
        assert m["scroll"] <= m["view"], m
        assert all(m["marks"]), m
        # 두 자리 숫자의 글자 폭이 칸 안에 들어간다(숫자 상자는 칸 폭이라 글자 폭을 잰다)
        fit = page.evaluate("""() => [...document.querySelectorAll('.home-week-day')].every((d) => {
          const range = document.createRange(); range.selectNodeContents(d.querySelector('.home-week-num'));
          const t = range.getBoundingClientRect(), r = d.getBoundingClientRect();
          return t.left >= r.left + 2 && t.right <= r.right - 2; })""")
        assert fit
    finally:
        ctx.close()


def test_달이_바뀌는_주는_숫자를_1부터_다시_세고_이름에_달을_붙인다(browser):
    ctx = _context(browser, script=_seed({"2026-12-27": "e", "2026-12-31": "m", "2027-01-01": "v"}))
    try:
        page = ctx.new_page()
        _open(page, datetime.datetime(2026, 12, 31, 9, 0, tzinfo=KST))
        w = page.evaluate(WEEK)
        assert [d["num"] for d in w["days"]] == ["27", "28", "29", "30", "31", "1", "2"]
        assert w["label"] == "이번 주 기록: 12월 27일 일요일 감사성찬례, 31일 목요일(오늘) 아침기도, 1월 1일 금요일 저녁기도"
    finally:
        ctx.close()


def test_자정을_넘기면_날짜_줄과_오늘의_숫자가_함께_바뀐다(browser):
    ctx = _context(browser, script=_seed({}))
    try:
        page = ctx.new_page()
        page.clock.install(time=datetime.datetime(2026, 12, 24, 23, 59, 30, tzinfo=KST))
        page.goto(f"{BASE_URL}/")
        wait_app_ready(page)
        page.wait_for_selector("#app > .home .home-week")
        today = "() => document.querySelector('.home-week-day--today .home-week-num').textContent"
        assert page.evaluate(today) == "24"
        assert "24일" in page.locator(".home-date").inner_text()
        page.clock.run_for(61_000)
        page.wait_for_function(today + " === '25'")
        assert "25일" in page.locator(".home-date").inner_text()
        assert page.locator(".home-week").get_attribute("aria-label") == "이번 주 기록 없음, 오늘은 12월 25일 금요일"
    finally:
        ctx.close()


def test_데스크톱은_히어로_오른쪽_아래의_상자다(browser):
    ctx = _context(browser, size={"width": 1280, "height": 800}, touch=False, script=_seed(MARKS))
    try:
        page = ctx.new_page()
        _open(page)
        m = page.evaluate("""() => {
          const top = document.querySelector('.home-top').getBoundingClientRect();
          const cs = getComputedStyle(document.querySelector('.home-top'));
          const hero = document.querySelector('.home-hero').getBoundingClientRect();
          const week = document.querySelector('.home-week'), w = week.getBoundingClientRect(), ws = getComputedStyle(week);
          const prayers = document.querySelector('.home-prayers').getBoundingClientRect();
          const rule = document.querySelector('.home-week-rule');
          const date = document.querySelector('.home-date').getBoundingClientRect();
          return { dateWide: date.width > hero.width / 2, width: w.width, right: hero.right - w.right, bottom: Math.round(w.bottom - prayers.bottom),
            beside: w.left > prayers.right, rule: getComputedStyle(rule).display, radius: ws.borderTopLeftRadius,
            pad: [ws.paddingTop, ws.paddingLeft, ws.paddingBottom], bg: ws.backgroundColor };
        }""")
        assert m["width"] == 320, m
        assert not m["dateWide"], m   # 날짜 링크는 글자만큼이다(격자 칸 폭으로 늘어나지 않는다)
        assert abs(m["right"]) < 1, m
        assert m["bottom"] == 0, m
        assert m["beside"], m
        assert m["rule"] == "none", m
        assert m["radius"] == "16px" and m["pad"] == ["22px", "10px", "12px"], m
        assert m["bg"] == "rgba(255, 255, 255, 0.72)", m
    finally:
        ctx.close()


def test_세로로_든_태블릿은_기도_단추_아래다(browser):
    ctx = _context(browser, size={"width": 820, "height": 1180}, script=_seed(MARKS))
    try:
        page = ctx.new_page()
        _open(page)
        m = page.evaluate("""() => {
          const w = document.querySelector('.home-week').getBoundingClientRect();
          const p = document.querySelector('.home-prayers').getBoundingClientRect();
          const hero = document.querySelector('.home-hero').getBoundingClientRect();
          return { below: w.top > p.bottom, full: Math.round(w.width) === Math.round(hero.width),
            rule: getComputedStyle(document.querySelector('.home-week-rule')).display };
        }""")
        assert m == {"below": True, "full": True, "rule": "block"}, m
    finally:
        ctx.close()


def _color(c):
    """계산된 색을 (r, g, b, 불투명도)로 읽는다. Chromium은 color-mix를 `color(srgb r g b / a)`로, 그 밖은 `rgb()`나 `rgba()`로 적는다."""
    nums = [float(v) for v in re.findall(r"[\d.]+", c)]
    if c.startswith("color("):
        return (*[round(v * 255) for v in nums[:3]], nums[3] if len(nums) > 3 else 1.0)
    return (*[round(v) for v in nums[:3]], nums[3] if len(nums) > 3 else 1.0)


@pytest.mark.parametrize("theme", ["light", "dark"])
def test_기도_단추_아래의_선은_양_끝이_투명해진다(browser, theme):
    """양 끝 30%는 투명에서 가운데의 짙기까지 옅어지고, 가운데 40%는 히어로 글자 색 20%다(이슈 #1172, 설계 §9 「자리」)."""
    ctx = _context(browser, script=_seed({}) + ("localStorage.setItem('bible-theme', 'dark');" if theme == "dark" else ""))
    try:
        page = ctx.new_page()
        _open(page)
        m = page.evaluate("""() => {
          const rule = document.querySelector('.home-week-rule'), cs = getComputedStyle(rule);
          const probe = document.createElement('span'); probe.style.color = getComputedStyle(document.querySelector('.home-hero')).color;
          rule.append(probe); const text = getComputedStyle(probe).color; probe.remove();
          return { image: cs.backgroundImage, color: cs.backgroundColor, text, height: rule.getBoundingClientRect().height };
        }""")
        stops = re.fullmatch(r"linear-gradient\(to right, (\w+\([^)]*\)), (\w+\([^)]*\)) 30%, (\w+\([^)]*\)) 70%, (\w+\([^)]*\))\)", m["image"])
        assert stops, m
        start, mid, mid2, end = (_color(c) for c in stops.groups())
        assert start[3] == 0 and end[3] == 0, m
        assert mid == mid2, m
        # 가운데의 색은 히어로의 글자 색(rgb)에 불투명도 20%다
        assert mid[:3] == _color(m["text"])[:3] and abs(mid[3] - 0.2) < 0.005, m
        assert m["color"] == "rgba(0, 0, 0, 0)" and m["height"] == 1, m
    finally:
        ctx.close()


WEEK_CONTRAST = r"""
(targets) => {
  const rgb = (c) => c.match(/[\d.]+/g).map(Number).slice(0, 3).map((v) => (c.startsWith('color(') ? v * 255 : v));
  const lum = (c) => c.map((v) => v / 255).map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
    .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = (a, b) => { const [h, l] = [lum(a), lum(b)].sort((x, y) => y - x); return (h + 0.05) / (l + 0.05); };
  const box = document.querySelector('.home-hero');
  const stops = ['--hero-1', '--hero-2', '--hero-3'].map((n) => {
    const d = document.createElement('div'); d.style.color = getComputedStyle(box).getPropertyValue(n); box.append(d);
    const c = rgb(getComputedStyle(d).color); d.remove(); return c; });
  const fgs = targets.flatMap(([s, prop]) => [...document.querySelectorAll(s)].map((el) => rgb(getComputedStyle(el)[prop])));
  if (!fgs.length) return 0;
  return Math.round(Math.min(...fgs.flatMap((fg) => stops.map((s) => contrast(fg, s)))) * 100) / 100;
}"""


@pytest.mark.parametrize("theme", ["light", "dark"])
@pytest.mark.parametrize("day", [datetime.date(2026, 12, 2), datetime.date(2026, 12, 28), datetime.date(2027, 3, 3),
                                 datetime.date(2027, 4, 14), datetime.date(2027, 7, 7)])
def test_요일_글자와_날짜_숫자는_히어로의_세_색_위에서_45대_1_이상이다(browser, theme, day):
    """휴대폰에서 줄은 히어로의 아래 끝(그라디언트의 끝 색 가까이)이다. 세 색 모두에서 잰다(설계 §9 「대비」)."""
    ctx = _context(browser, script=_seed({}) + ("localStorage.setItem('bible-theme', 'dark');" if theme == "dark" else ""))
    try:
        page = ctx.new_page()
        _open(page, datetime.datetime.combine(day, datetime.time(9), tzinfo=KST))
        assert page.evaluate(WEEK_CONTRAST, [[".home-week-letter", "color"], [".home-week-num", "color"]]) >= 4.5
    finally:
        ctx.close()


@pytest.mark.parametrize("theme", ["light", "dark"])
@pytest.mark.parametrize("day", [datetime.date(2026, 12, 2), datetime.date(2026, 12, 28), datetime.date(2027, 3, 3),
                                 datetime.date(2027, 4, 14), datetime.date(2027, 7, 7)])
def test_점과_별표는_히어로의_세_색_위에서_3대_1_이상이다(browser, theme, day):
    """점(6px)과 별표(8px)는 그림 요소라 3:1이면 된다. 기도마다의 색을 절기마다 바꾸지 않는다(ADR-103 §5, 이슈 #1172)."""
    ctx = _context(browser, script=_seed({day.isoformat(): "cdemv"}) + ("localStorage.setItem('bible-theme', 'dark');" if theme == "dark" else ""))
    try:
        page = ctx.new_page()
        _open(page, datetime.datetime.combine(day, datetime.time(9), tzinfo=KST))
        assert page.locator(".home-week-dot").count() == 3 and page.locator(".home-week-bonus-mark").count() == 2
        assert page.evaluate(WEEK_CONTRAST, [[".home-week-dot", "backgroundColor"], [".home-week-bonus-mark", "color"]]) >= 3
    finally:
        ctx.close()


OFFICE_COLORS = {
    "light": {"eucharist": "rgb(163, 64, 44)", "morning": "rgb(127, 86, 0)", "evening": "rgb(44, 74, 150)"},
    "dark": {"eucharist": "rgb(228, 154, 133)", "morning": "rgb(240, 201, 108)", "evening": "rgb(157, 180, 242)"},
}


@pytest.mark.parametrize("theme", ["light", "dark"])
def test_점과_별표는_기도마다의_색이다(browser, theme):
    """감사성찬례는 빨강, 아침기도와 낮기도의 별표는 황토, 저녁기도와 밤기도의 별표는 남색이다(ADR-103 §5, 이슈 #1172). 요일 글자는 히어로의 글자 색 그대로다."""
    ctx = _context(browser, script=_seed(MARKS) + ("localStorage.setItem('bible-theme', 'dark');" if theme == "dark" else ""))
    try:
        page = ctx.new_page()
        _open(page)
        m = page.evaluate("""() => {
          const day = document.querySelectorAll('.home-week-day')[3];
          return { dots: [...day.querySelectorAll('.home-week-dot')].map((d) => [d.dataset.office, getComputedStyle(d).backgroundColor]),
            bonus: [...day.querySelectorAll('.home-week-bonus-mark')].map((b) => [b.dataset.office, getComputedStyle(b).color]),
            letter: getComputedStyle(day.querySelector('.home-week-letter')).color,
            hero: getComputedStyle(document.querySelector('.home-hero')).color };
        }""")
        c = OFFICE_COLORS[theme]
        assert m["dots"] == [["eucharist", c["eucharist"]], ["morning", c["morning"]], ["evening", c["evening"]]], m
        assert m["bonus"] == [["midday", c["morning"]], ["compline", c["evening"]]], m
        assert m["letter"] == m["hero"], m
    finally:
        ctx.close()


def test_강제_색상에서는_점과_별표를_글자의_시스템_색으로_그린다(browser):
    """Windows 고대비에서는 기도마다의 색 대신 모두 CanvasText다. 점의 배경이 페이지 색으로 칠해져 사라지지 않는다."""
    ctx = _context(browser, script=_seed(MARKS))
    try:
        page = ctx.new_page()
        page.emulate_media(forced_colors="active")
        _open(page)
        m = page.evaluate("""() => {
          const day = document.querySelectorAll('.home-week-day')[3];
          const probe = document.createElement('span'); probe.style.color = 'CanvasText'; probe.style.forcedColorAdjust = 'none';
          day.append(probe); const text = getComputedStyle(probe).color; probe.remove();
          return { text, dots: [...day.querySelectorAll('.home-week-dot')].map((d) => getComputedStyle(d).backgroundColor),
            bonus: [...day.querySelectorAll('.home-week-bonus-mark')].map((b) => getComputedStyle(b).color) };
        }""")
        assert m["dots"] == [m["text"]] * 3, m
        assert m["bonus"] == [m["text"]] * 2, m
    finally:
        ctx.close()


def test_다른_탭이_기록을_저장하면_1분_틱_뒤에_점이_생긴다(browser):
    ctx = _context(browser, script=_seed({}))
    try:
        page = ctx.new_page()
        page.clock.install(time=NOW)
        page.goto(f"{BASE_URL}/")
        wait_app_ready(page)
        page.wait_for_selector("#app > .home .home-week")
        assert page.locator(".home-week-dot").count() == 0
        # 다른 탭이 저장한 것처럼 저장소에 직접 쓴다(이 탭의 화면은 모른다)
        page.evaluate("""() => { const d = JSON.parse(localStorage.getItem('bible-bookmarks-v2'));
          d.reading = { ...(d.reading || {}), offices: { '2026-12-24': 'v' } };
          localStorage.setItem('bible-bookmarks-v2', JSON.stringify(d)); }""")
        page.clock.run_for(61_000)
        page.wait_for_function("() => document.querySelectorAll('.home-week-dot').length === 1")
        assert page.locator(".home-week-day--today .home-week-dot").get_attribute("data-office") == "evening"
        assert "목요일(오늘) 저녁기도" in page.locator(".home-week").get_attribute("aria-label")
    finally:
        ctx.close()


def test_동기화로_받은_기록이_이번_주를_바꾸면_홈을_다시_그린다(browser):
    ctx = _context(browser, script=_seed({}))
    try:
        page = ctx.new_page()
        _open(page)
        # 병합 결과를 저장한 뒤 동기화가 부르는 판단(routing.js redrawIfSyncedSettingsChanged)
        page.evaluate("""() => { const r = window.syncStoreV2.loadReading(); r.offices = { '2026-12-21': 'e' };
          window.syncStoreV2.saveReading(r); window.redrawIfSyncedSettingsChanged?.(); }""")
        page.wait_for_function("() => document.querySelectorAll('.home-week-dot').length === 1")
    finally:
        ctx.close()


@pytest.mark.parametrize("width,font,boxed", [(1024, None, True), (1024, 24, False), (1280, 24, True), (820, 16, False), (1024, 16, True)])
def test_상자로_둘지는_글자_크기를_따르는_히어로의_폭으로_정한다(browser, width, font, boxed):
    """상자의 폭(처음 글자 크기에서 320px)과 기준(46rem, 처음 글자 크기에서 828px)이 글자 크기를 따른다(ADR-055 §1, 설계 §9 「자리」).
    상자일 때는 단추 둘과 함께 한 줄에 들어간다."""
    script = _seed(MARKS) + (f"localStorage.setItem('bible-font-size', '{font}');" if font else "")
    ctx = _context(browser, size={"width": width, "height": 900}, touch=False, script=script)
    try:
        page = ctx.new_page()
        _open(page)
        m = page.evaluate("""() => {
          const w = document.querySelector('.home-week').getBoundingClientRect();
          const p = document.querySelector('.home-prayers').getBoundingClientRect();
          const last = [...document.querySelectorAll('.home-prayer')].pop().getBoundingClientRect();
          return { boxed: w.left > p.left + 10, below: w.top > p.bottom, overlap: last.right > w.left && w.left > p.left + 10,
            fits: document.documentElement.scrollWidth <= innerWidth };
        }""")
        assert m["boxed"] is boxed, m
        assert m["below"] is (not boxed), m
        assert not m["overlap"] and m["fits"], m
    finally:
        ctx.close()
