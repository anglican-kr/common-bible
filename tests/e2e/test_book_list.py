"""E2E: 성서 목록의 줄 모양, 구분 탭, 제목 「성서 & 성시」, 읽던 장, 장별 독서 표시, 큰 화면의 배치 (ADR-099 §5, 이슈 #1087, #1134).

  ① 휴대폰: 제목 「성서 & 성시」, 두 열의 줄(아래 1px 선, 왼쪽 정렬, 48px), 다 읽은 장이 있는 책의 줄 끝에 독서율, 신약의 짧은 이름
  ② 휴대폰의 「성시」: 큰 화면처럼 전례시편이 첫 칸인 한 목록(두 열)
  ③ PC: 1040px의 두 열(구약 네 칸과 성시 세 칸 / 신약 두 칸), 줄 40px, 「구약 46권 (외경 7권 포함)」
  ④ 태블릿: 720px 한 열(구약 다섯 칸, 신약 세 칸, 성시 다섯 칸), 터치라 줄 44px
  ⑤ 배치는 화면의 폭으로 고른다: 오른쪽 패널이 화면을 좁히면 태블릿의 배치
  ⑥ 폭 320px에 가장 큰 글자, 외경을 따로 보이는 외경 탭
  ⑦ 장별 독서 표시: 다 읽은 장이 있는 책은 줄의 선 위에 읽은 장만 짙게 칠한 선과 줄 끝의 독서율, 읽지 않은 책은 1px 선(이슈 #1134)

실데이터(data/ 서브모듈)가 필요하다 — 로컬 전용(CLAUDE.md 「테스트」).
"""
import json

import pytest

from .conftest import CLEAR_APP_STORAGE, IPHONE_UA

BASE = "http://localhost:8080"

PHONE = {"width": 402, "height": 874}
TABLET = {"width": 820, "height": 1180}
PC = {"width": 1280, "height": 820}

# 창세기 1-11장, 신명기 1-5장, 시편 1-22편, 마태오 1-4장, 전례시편 1-22편을 한 번 읽었다. 출애굽기는 읽은 기록이 없다
READ = {"reading": {"counts": {"dev-e2e": {"gen": [1] * 11, "deut": [1] * 5, "ps": [1] * 22, "matt": [1] * 4, "lps": [1] * 22}}}}
SEED_READING = f"try {{ localStorage.setItem('bible-bookmarks-v2', {json.dumps(json.dumps(READ))}); }} catch (_) {{}}"


@pytest.fixture
def open_list(browser):
    """`open_list(path, viewport, touch=False, init="")` — 앱 저장소를 비운 새 창에서 성서 목록을 연다."""
    contexts = []

    def _open(path, viewport, touch=False, init=""):
        opts = {"viewport": viewport}
        if touch:
            opts.update(has_touch=True, is_mobile=True, user_agent=IPHONE_UA)
        ctx = browser.new_context(**opts)
        ctx.add_init_script(CLEAR_APP_STORAGE + init)
        contexts.append(ctx)
        page = ctx.new_page()
        page.goto(f"{BASE}{path}")
        page.wait_for_selector("#app .book-list a", timeout=20_000)
        return page

    yield _open
    for ctx in contexts:
        ctx.close()


ROW = """(id) => {
  const a = document.querySelector(`.book-list a[data-book-id="${id}"]`), r = a.getBoundingClientRect(), cs = getComputedStyle(a);
  const name = a.querySelector('.book-row-name').getBoundingClientRect(), place = a.querySelector('.book-row-place');
  return { left: Math.round(name.left - r.left), height: Math.round(r.height), line: cs.borderBottomWidth + ' ' + cs.borderBottomStyle,
           place: place ? [...place.childNodes].filter((n) => n.nodeType === 3).map((n) => n.textContent).join('') : null, placeEnd: place ? Math.round(r.right - place.getBoundingClientRect().right) : null,
           width: Math.round(r.width) };
}"""

# 묶음마다 줄의 열 수(그 묶음의 첫 줄과 같은 높이에 선 줄의 수)
COLUMNS = """(div) => {
  const rows = [...document.querySelectorAll(`.book-group[data-div="${div}"] a.book-row`)].filter((a) => a.getClientRects().length);
  const top = rows[0].getBoundingClientRect().top;
  return rows.filter((a) => Math.abs(a.getBoundingClientRect().top - top) < 1).length;
}"""


def _name(page, book_id):
    """스크린 리더가 읽는 이름: aria-label이 있으면 그것, 없으면 글(숨긴 글 포함)."""
    return page.evaluate("""(id) => { const a = document.querySelector(`.book-list a[data-book-id="${id}"]`);
      return a.getAttribute('aria-label') ?? a.textContent; }""", book_id)


# ── ① 휴대폰의 줄 ────────────────────────────────────────────────────────────

def test_휴대폰의_성서_목록은_제목이_성서_성시이고_책은_두_열의_줄이며_읽기_시작한_책에_독서율을_적는다(open_list):
    page = open_list("/old_testament", PHONE, touch=True, init=SEED_READING)
    assert page.evaluate("() => document.getElementById('page-title').firstChild.textContent") == "성서 & 성시"
    assert page.evaluate(COLUMNS, "old_testament") == 2
    gen, exod = page.evaluate(ROW, "gen"), page.evaluate(ROW, "exod")
    assert gen["left"] == 0 and gen["height"] >= 48 and gen["line"] == "1px solid", gen
    # 다 읽은 장이 있는 책은 줄 끝에 읽던 장 대신 독서율을 적고(11/50), 누르면 지금처럼 읽던 곳으로 간다(이슈 #1134)
    assert gen["place"] == "22%" and gen["placeEnd"] == 0, gen
    assert page.get_attribute('.book-list a[data-book-id="gen"]', "href") == "/gen/12"
    assert exod["place"] is None and page.get_attribute('.book-list a[data-book-id="exod"]', "href") == "/exod/1"
    assert page.evaluate(ROW, "ps")["place"] == "15%"
    assert _name(page, "gen") == "창세기, 독서율 22%, 50장 가운데 11장 읽음"
    assert _name(page, "ps") == "시편, 독서율 15%, 150편 가운데 22편 읽음"
    assert _name(page, "exod") == "출애굽기"
    # 줄을 누르면 적힌 장으로 간다
    page.click('.book-list a[data-book-id="gen"]')
    page.wait_for_url(f"{BASE}/gen/12")


def test_휴대폰의_구분은_밑줄_탭이고_탭_아래의_선과_첫_줄_사이는_8px이다(open_list):
    """구획 단추로 바꿨다가 사용자가 실제 기기에서 보고 예전의 밑줄 탭으로 되돌렸다(ADR-099 §5, 이슈 #1106). 탭 아래의 선, 첫 줄의 선이
    겹치지 않고 줄 모양의 목록에 맞춰 8px 아래에서 줄이 시작한다."""
    page = open_list("/old_testament", PHONE, touch=True)
    page.wait_for_timeout(300)
    look = page.evaluate("""() => {
      const slot = document.getElementById('division-tabs-slot'), on = slot.querySelector('.top-tab.is-active');
      const first = document.querySelector('.book-list a.book-row'), cs = (n, p) => getComputedStyle(n, p);
      const line = slot.getBoundingClientRect().bottom, row = first.getBoundingClientRect();
      return { tabs: slot.querySelectorAll('nav.top-tabs > a.top-tab').length, current: on.getAttribute('aria-current'),
               underline: cs(on, '::after').height, slotLine: cs(slot).borderBottomWidth,
               gap: Math.round(row.top - line), rowLine: cs(first).borderBottomWidth, rowH: Math.round(row.height) };
    }""")
    assert look["tabs"] == 3 and look["current"] == "page" and look["underline"] == "2px" and look["slotLine"] == "1px", look
    assert look["gap"] == 8 and look["rowLine"] == "1px" and look["rowH"] >= 48, look


def test_휴대폰의_신약은_짧은_이름이고_독서율은_스크린_리더가_정식_이름과_함께_읽는다(open_list):
    page = open_list("/new_testament", PHONE, touch=True, init=SEED_READING)
    shown = page.evaluate("""() => [...document.querySelectorAll('.book-list a .book-row-name')].slice(0, 2)
      .map((n) => n.innerText)""")
    assert shown == ["마태오", "마르코"]
    assert page.evaluate(ROW, "matt")["place"] == "14%"
    assert _name(page, "matt") == "마태오의 복음서, 독서율 14%, 28장 가운데 4장 읽음"
    assert _name(page, "mark") == "마르코의 복음서"


def test_마우스를_올린_모습은_hover_미디어_쿼리_안에만_있다(open_list):
    """터치 기기에서 누른 뒤 남는 모습이 없게, 줄의 :hover 규칙은 `@media (hover: hover)` 안에만 둔다(DESIGN.md)."""
    page = open_list("/old_testament", PHONE, touch=True)
    outside = page.evaluate("""() => {
      const bad = [];
      const walk = (rules, inHover) => { for (const r of rules) {
        if (r.cssRules && r.media) walk(r.cssRules, inHover || r.media.mediaText.includes('hover: hover'));
        else if (r.cssRules && !r.selectorText) walk(r.cssRules, inHover);
        else if (r.selectorText && /book-row[^,]*:hover/.test(r.selectorText) && !inHover) bad.push(r.selectorText);
      } };
      for (const s of document.styleSheets) { try { walk(s.cssRules, false); } catch (_) {} }
      return bad;
    }""")
    assert outside == []


# ── ② 휴대폰의 「성시」 ───────────────────────────────────────────────────────

def test_휴대폰의_성시는_큰_화면처럼_전례시편이_첫_칸인_한_목록이다(open_list):
    """전례시편을 화면 폭의 한 줄로 따로 두었다가 큰 화면처럼 한 목록으로 바꿨다(ADR-099 §5, 이슈 #1106). 「성무일과 송가」 머리, 편 수,
    ›는 없고, 두 열의 첫 칸이 전례시편이다."""
    page = open_list("/liturgical", PHONE, touch=True)
    group = '.book-group[data-div="liturgical"]'
    assert page.locator(f"{group} ul.book-list").count() == 1
    assert page.locator(f"{group} ul.book-list > li").count() == 14
    assert page.locator(f"{group} .book-row-name").first.inner_text() == "전례시편"
    assert page.locator(f"{group} :is(.book-sub-head, .book-row-total, .book-row-more)").count() == 0
    assert page.evaluate(COLUMNS, "liturgical") == 2
    lps, first_song = page.evaluate(ROW, "lps"), page.evaluate("""() => {
      const a = document.querySelector('.book-group[data-div=liturgical] a[data-book-id="cant"]'); return Math.round(a.getBoundingClientRect().width); }""")
    assert lps["width"] == first_song and lps["place"] is None, (lps, first_song)   # 다른 칸과 같은 폭, 1편으로 가면 아무것도 적지 않는다
    assert _name(page, "lps") == "전례시편"


def test_전례시편을_읽던_중이면_다른_책처럼_읽던_편만_적는다(open_list):
    page = open_list("/liturgical", PHONE, touch=True, init=SEED_READING)
    assert page.evaluate(ROW, "lps")["place"] == "23편"
    assert _name(page, "lps") == "전례시편, 읽던 곳 23편"


# ── ③ PC ────────────────────────────────────────────────────────────────────

def test_PC의_성서_목록은_1040px의_두_열이다(open_list):
    page = open_list("/old_testament", PC, init=SEED_READING)
    box = page.locator(".division-panel").bounding_box()
    assert round(box["width"]) == 1040 and abs(box["x"] + box["width"] / 2 - PC["width"] / 2) <= 1, box
    ot = page.locator('.book-group[data-div="old_testament"]').bounding_box()
    nt = page.locator('.book-group[data-div="new_testament"]').bounding_box()
    assert round(ot["width"]) == 520 and round(nt["x"] - (ot["x"] + ot["width"])) == 48, (ot, nt)
    assert [page.evaluate(COLUMNS, d) for d in ("old_testament", "new_testament", "liturgical")] == [4, 2, 3]
    gen = page.evaluate(ROW, "gen")
    assert gen["height"] == 40 and gen["line"] == "1px solid" and gen["place"] == "22%", gen
    # 외경의 권수는 권수 뒤 괄호에 적어 한 줄이다. 괄호도 권수와 같은 보조 글자 색이다(ADR-099 §5, 이슈 #1106)
    head = page.evaluate("""() => { const h = document.querySelector('.book-group[data-div="old_testament"] .book-group-head');
      const c = h.querySelector('.book-group-count'), n = h.querySelector('.book-group-name');
      return { text: h.textContent, count: c.textContent, lines: c.getClientRects().length === 1 && h.getBoundingClientRect().height < 1.6 * n.getBoundingClientRect().height ? 1 : 2,
               color: getComputedStyle(c).color === getComputedStyle(document.querySelector('.book-group[data-div="new_testament"] .book-group-count')).color }; }""")
    assert head == {"text": "구약 46권 (외경 7권 포함)", "count": "46권 (외경 7권 포함)", "lines": 1, "color": True}, head
    assert page.locator(".book-group-note").count() == 0
    assert page.inner_text('.book-group[data-div="liturgical"] .book-group-count') == "전례시편과 성무일과 송가 13"
    # 성시는 전례시편과 송가 열셋이 한 목록이다(옛 WebKit에서도 목록으로 읽힌다). 송가의 머리와 편 수, ›는 없다
    assert page.locator('.book-group[data-div="liturgical"] ul.book-list').count() == 1
    assert page.locator('.book-group[data-div="liturgical"] ul.book-list > li').count() == 14
    assert page.locator('.book-group[data-div="liturgical"] :is(.book-sub-head, .book-row-more)').count() == 0
    assert page.evaluate(ROW, "lps")["place"] == "23편"
    # 넘치는 이름은 없다(긴 신약 이름은 그 칸에 들어간다)
    assert page.evaluate("() => [...document.querySelectorAll('.book-row-name')].filter((n) => n.scrollWidth > n.clientWidth + 0.5).length") == 0


# ── ④ 태블릿 ────────────────────────────────────────────────────────────────

def test_태블릿의_성서_목록은_720px의_한_열이고_터치라_줄이_44px이다(open_list):
    page = open_list("/old_testament", TABLET, touch=True)
    box = page.locator(".division-panel").bounding_box()
    assert round(box["width"]) == 720, box
    groups = [page.locator(f'.book-group[data-div="{d}"]').bounding_box() for d in ("old_testament", "new_testament", "liturgical")]
    assert all(abs(g["x"] - box["x"]) < 1 for g in groups) and groups[0]["y"] < groups[1]["y"] < groups[2]["y"], groups
    assert [page.evaluate(COLUMNS, d) for d in ("old_testament", "new_testament", "liturgical")] == [5, 3, 5]
    assert page.evaluate(ROW, "gen")["height"] >= 44
    sizes = page.evaluate("""() => ['gen', 'matt'].map((id) => parseFloat(getComputedStyle(document.querySelector(`.book-list a[data-book-id="${id}"]`)).fontSize))""")
    assert sizes[1] < sizes[0], sizes   # 신약은 한 단계 작은 글자


# ── ⑤ 화면의 폭으로 고르는 배치 ─────────────────────────────────────────────

def test_오른쪽_패널이_화면을_좁히면_PC에서도_태블릿의_배치가_되고_닫으면_돌아온다(open_list):
    page = open_list("/old_testament", PC)
    page.wait_for_timeout(300)
    assert page.evaluate(COLUMNS, "old_testament") == 4
    page.click("#header-list-slot .title-bookmark-btn")
    page.wait_for_selector("#bookmark-drawer:not([hidden])")
    page.wait_for_function("() => document.documentElement.dataset.twoCol === 'beside'")
    page.wait_for_timeout(700)
    assert page.evaluate(COLUMNS, "old_testament") == 5
    panel = page.locator(".division-panel").bounding_box()
    drawer = page.locator("#bookmark-drawer").bounding_box()
    assert panel["x"] + panel["width"] <= drawer["x"], (panel, drawer)
    page.keyboard.press("Escape")
    page.locator("#bookmark-drawer").wait_for(state="hidden")
    page.wait_for_timeout(700)
    assert page.evaluate(COLUMNS, "old_testament") == 4


# ── ⑥ 좁은 폭과 큰 글자, 외경 탭 ────────────────────────────────────────────

def test_폭_320px에_가장_큰_글자에서도_제목과_줄과_구분_탭이_넘치지_않는다(open_list):
    page = open_list("/new_testament", {"width": 320, "height": 700}, touch=True, init="localStorage.setItem('bible-font-size', '24');")
    page.wait_for_timeout(300)
    over = page.evaluate("""() => ({
      doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      tabs: [...document.querySelectorAll('#division-tabs-slot .top-tab')].filter((t) => t.scrollWidth > t.clientWidth).length,
      cut: [...document.querySelectorAll('.book-row-name')].filter((n) => n.scrollWidth > n.clientWidth + 0.5).map((n) => n.innerText),
    })""")
    assert over == {"doc": 0, "tabs": 0, "cut": []}, over
    # 제목 「성서 & 성시」는 한 줄로 다 보이고 북마크 목록 단추와 겹치지 않는다
    title = page.evaluate("""() => { const t = document.getElementById('page-title'), r = document.createRange();
      r.selectNodeContents(t.firstChild); const text = r.getBoundingClientRect();
      const btn = t.querySelector('.title-bookmark-btn').getBoundingClientRect();
      return { gap: Math.round(btn.left - text.right), lines: r.getClientRects().length, size: parseFloat(getComputedStyle(t).fontSize) }; }""")
    assert title["gap"] >= 0 and title["lines"] == 1, title


def test_폭_320px에_가장_큰_글자에서_이름과_읽던_장이_한_줄에_들지_않으면_장이_이름_아래로_간다(open_list):
    """마카베오상과 마카베오하를 둘 다 읽던 중이면 이름이 장 때문에 잘려 둘이 같아 보이지 않는다(사전 리뷰 2026-12-24)."""
    doc = {"reading": {"counts": {"dev-e2e": {"1macc": [1] * 11, "2macc": [1] * 11, "gen": [1] * 11}}}}
    seed = f"try {{ localStorage.setItem('bible-bookmarks-v2', {json.dumps(json.dumps(doc))}); localStorage.setItem('bible-font-size', '24'); }} catch (_) {{}}"
    page = open_list("/old_testament", {"width": 320, "height": 700}, touch=True, init=seed)
    page.wait_for_timeout(300)
    rows = page.evaluate("""() => ['1macc', '2macc', 'gen'].map((id) => {
      const a = document.querySelector(`.book-list a[data-book-id="${id}"]`), n = a.querySelector('.book-row-name'), p = a.querySelector('.book-row-place');
      const r = a.getBoundingClientRect(), nr = n.getBoundingClientRect(), pr = p.getBoundingClientRect();
      return { cut: n.scrollWidth > n.clientWidth + 0.5, below: pr.top >= nr.bottom - 0.5, end: Math.round(r.right - pr.right), inside: pr.bottom <= r.bottom + 0.5 };
    })""")
    for row in rows[:2]:
        assert row == {"cut": False, "below": True, "end": 0, "inside": True}, rows
    assert rows[2]["below"] is False, rows   # 들어가면 한 줄이다


@pytest.mark.parametrize("viewport,font", [(TABLET, None), ({"width": 700, "height": 900}, "24")], ids=["tablet", "700-font24"])
def test_구약_머리는_태블릿과_좁은_폭에서도_한_줄이다(open_list, viewport, font):
    init = f"localStorage.setItem('bible-font-size', '{font}');" if font else ""
    page = open_list("/old_testament", viewport, touch=viewport is TABLET, init=init)
    # 권수 글이 한 상자이고, 머리의 높이가 이름 한 줄의 높이를 넘지 않는다
    lines = page.evaluate("""() => { const h = document.querySelector('.book-group[data-div="old_testament"] .book-group-head');
      const c = h.querySelector('.book-group-count'), n = h.querySelector('.book-group-name');
      return c.getClientRects().length === 1 && h.getBoundingClientRect().height < 1.6 * n.getBoundingClientRect().height ? 1 : 2; }""")
    assert lines == 1


def test_외경을_따로_보이면_구약_머리에_괄호가_없다(open_list):
    page = open_list("/old_testament", PC, init="localStorage.setItem('bible-book-order', 'canonical');")
    heads = page.evaluate("() => [...document.querySelectorAll('.book-group-head')].map((h) => h.textContent)")
    assert heads[:2] == ["구약 39권", "외경 7권"], heads


def test_외경을_따로_보이면_외경_탭의_책도_같은_줄이다(open_list):
    page = open_list("/deuterocanon", PHONE, touch=True, init="localStorage.setItem('bible-book-order', 'canonical');")
    tob = page.evaluate(ROW, "tob")
    assert tob["left"] == 0 and tob["height"] >= 48 and tob["line"] == "1px solid", tob
    assert page.evaluate(COLUMNS, "deuterocanon") == 2


# ── 절 단위 읽기 기록의 읽던 위치(ADR-078 §3, 사용자 결정 (나)) ──

def test_읽던_장의_표시와_책의_링크는_사용자_결정_나의_읽던_위치를_따른다(open_list):
    """마태오 4장까지 읽고 전례독서로 5:1-12(더 읽은 횟수)와 6장 전체(장 횟수로 올라감)를 읽으면 읽던 위치는 5장 처음이다. 누르면
    가는 곳이 5장이고, 줄 끝은 독서율이다(이슈 #1134). 5장을 마저 읽고 6장을 두 기기가 나눠 다 읽었으면 6장을
    건너뛰어 7장이다."""
    dev = "dev-e2e"
    first = {"reading": {"counts": {dev: {"matt": [1, 1, 1, 1, 0, 1]}}, "verses": {dev: {"matt": {"5": [48, 0, 0, 11, 1]}}}}}
    seed = lambda doc: f"try {{ localStorage.setItem('bible-bookmarks-v2', {json.dumps(json.dumps(doc))}); }} catch (_) {{}}"
    page = open_list("/new_testament", PHONE, touch=True, init=seed(first))
    assert page.get_attribute('.book-list a[data-book-id="matt"]', "href") == "/matt/5"
    # 줄 끝은 읽던 장 대신 독서율이다(이슈 #1134). 5장은 가운데만 읽어 다 읽은 장이 아니다(1-4, 6장)
    assert page.evaluate(ROW, "matt")["place"] == "18%"
    assert _name(page, "matt") == "마태오의 복음서, 독서율 18%, 28장 가운데 5장 읽음"

    # 6장은 두 기기가 나눠 읽었다(어느 기기의 장 횟수도 아니다). 장 횟수만 보던 앞 규칙이면 6장으로 간다
    done = {"reading": {"counts": {dev: {"matt": [1, 1, 1, 1, 1]}},
                        "verses": {dev: {"matt": {"6": [34, 0, 0, 16, 1]}}, "other": {"matt": {"6": [34, 0, 17, 33, 1]}}}}}
    page = open_list("/new_testament", PHONE, touch=True, init=seed(done))
    assert page.get_attribute('.book-list a[data-book-id="matt"]', "href") == "/matt/7"
    assert page.evaluate(ROW, "matt")["place"] == "21%"   # 6장도 다 읽은 장이다


# ── ⑦ 장별 독서 표시(이슈 #1134) ─────────────────────────────────────────────

# 창세기 1-11장, 시편 1-22편, 오바디야를 읽었다. 출애굽기와 이사야는 읽지 않았다
PROGRESS = {"reading": {"counts": {"dev-e2e": {"gen": [1] * 11, "ps": [1] * 22, "obad": [1]}}}}
SEED_PROGRESS = f"try {{ localStorage.setItem('bible-bookmarks-v2', {json.dumps(json.dumps(PROGRESS))}); }} catch (_) {{}}"

GAUGE = """(id) => {
  const a = document.querySelector(`.book-list a[data-book-id="${id}"]`), g = a.querySelector(':scope > .book-row-gauge');
  const r = a.getBoundingClientRect(), cs = getComputedStyle(a);
  if (!g) return { gauge: false, line: cs.borderBottomWidth, lineColor: cs.borderBottomColor, height: Math.round(r.height) };
  const gr = g.getBoundingClientRect(), gs = getComputedStyle(g);
  return { gauge: true, hidden: g.getAttribute('aria-hidden'), h: gr.height, bottom: gr.bottom - r.bottom,
           width: Math.round(gr.width) === Math.round(r.width), line: cs.borderBottomWidth, lineColor: cs.borderBottomColor,
           height: Math.round(r.height), image: gs.backgroundImage.startsWith('linear-gradient'), mask: gs.maskImage !== 'none' };
}"""


def test_읽기_시작한_책은_줄의_선_위에_읽은_장을_짙게_칠하고_읽지_않은_책은_1px_선_그대로다(open_list):
    page = open_list("/old_testament", PHONE, touch=True, init=SEED_PROGRESS)
    gen, obad, exod = (page.evaluate(GAUGE, i) for i in ("gen", "obad", "exod"))
    # 줄의 1px 선은 그대로이고, 짙은 선은 그 선과 같은 1px로 겹친다(사용자 결정 2026-12-27). 줄의 폭이고 줄 높이는 그대로다.
    # 선은 화면 읽기 프로그램에 숨긴다(같은 뜻의 글이 이름에 있다)
    assert gen["gauge"] and gen["hidden"] == "true" and gen["h"] == 1 and gen["bottom"] == 0 and gen["width"], gen
    assert gen["line"] == "1px" and gen["lineColor"] != "rgba(0, 0, 0, 0)" and gen["height"] >= 48, gen
    assert gen["image"] and not gen["mask"], gen   # 1px라 세로 마스크가 없다(2026-12-27)
    assert obad["gauge"], obad
    assert page.evaluate(ROW, "obad")["place"] == "100%"
    assert exod == {**exod, "gauge": False, "line": "1px"} and exod["lineColor"] != "rgba(0, 0, 0, 0)", exod
    assert page.evaluate(ROW, "exod")["place"] is None
    # 신약과 성시: 읽지 않은 신약의 책, 전례시편과 송가에는 선도 독서율도 없다
    page.click('#division-tabs-slot a.top-tab[href="/liturgical"]')
    page.wait_for_selector('.book-group[data-div="liturgical"] .book-list a')
    assert page.evaluate("() => document.querySelectorAll('.book-row-gauge, .book-row-rate').length") == 0


def _ink(page, book_id):
    """선의 픽셀(2배 해상도): 줄마다 가로의 밝기 목록. 바탕을 희게 칠해 먹의 농담만 남긴다."""
    from io import BytesIO
    from PIL import Image

    loc = page.locator(f'.book-list a[data-book-id="{book_id}"] > .book-row-gauge')
    loc.evaluate("(g) => g.scrollIntoView({ block: 'center' })")   # 화면 아래의 탭 바에 가리지 않게
    page.wait_for_timeout(100)
    box = loc.bounding_box()
    shot = page.screenshot(clip={"x": box["x"], "y": box["y"] - 2, "width": box["width"], "height": box["height"] + 4}, scale="device")
    img = Image.open(BytesIO(shot)).convert("L")
    return [[img.getpixel((x, y)) for x in range(img.width)] for y in range(img.height)]


def test_짙은_선은_줄의_선과_같은_1px이고_읽은_장만_칠하며_끝이_부드럽게_풀린다(browser):
    """읽은 구간의 끝은 부드럽게 풀리고(사용자 결정 2026-12-24, 2026-12-25), 굵기는 줄의 선과 같은 1px이다. 세 장마다 한 장을 읽은
    사무엘상은 읽은 장 사이가 바탕 선이다(사용자 결정 2026-12-27: 읽은 장만, 선의 길이가 독서율과 맞게)."""
    doc = {"reading": {"counts": {"dev-e2e": {"gen": [1] * 12, "1sam": [1 if i % 3 == 0 else 0 for i in range(31)]}}}}
    seed = f"try {{ localStorage.setItem('bible-bookmarks-v2', {json.dumps(json.dumps(doc))}); }} catch (_) {{}}"
    ctx = browser.new_context(viewport=PHONE, device_scale_factor=2, has_touch=True, is_mobile=True, user_agent=IPHONE_UA)
    try:
        ctx.add_init_script(CLEAR_APP_STORAGE + seed)
        page = ctx.new_page()
        page.goto(f"{BASE}/old_testament")
        page.wait_for_selector("#launch-screen", state="detached", timeout=20_000)   # 시작 화면이 덮은 동안은 흐리게 찍힌다
        page.evaluate("""() => { for (const n of [document.body, document.getElementById('app'), ...document.querySelectorAll('.book-row')])
          n.style.setProperty('background', '#fff', 'important'); }""")
        gen = _ink(page, "gen")
        rows = len(gen)          # 위아래로 2px씩 더 찍었고, 2배 해상도라 2px은 4줄이다
        bottom = gen[rows - 5]   # 선의 아랫줄
        below = gen[rows - 2]    # 선 아래(다음 줄의 위)
        top = gen[4]             # 선의 윗줄(1px은 2배 해상도에서 두 줄)
        above = gen[2]           # 선 위 1px
        x = 10                   # 창세기 1-12장 안
        assert bottom[x] < 80 and top[x] < 80, (bottom[:20], top[:20])   # 1px 전체가 짙고
        assert below[x] > 230, below[:20]                  # 바로 아래에는 번지지 않는다
        assert above[x] > 230, above[:20]                  # 위로 솟지 않는다(2026-12-27까지는 2px 솟았다)
        # 오른쪽 끝은 몇 픽셀에 걸쳐 바탕 선으로 풀린다: 짙음과 바탕 선 사이의 중간 밝기가 여럿이다
        line = bottom[-5]
        middle = [v for v in bottom if bottom[x] + 25 < v < line - 25]
        assert len(middle) >= 4, (bottom, line)
        # 풀림은 읽은 구간의 끝(12 ÷ 50 = 24%)을 가운데에 둔 줄 폭의 3%다(이슈 #1195): 끝의 1.5% 안쪽까지 짙고, 1.5% 바깥부터는
        # 바탕 선이다. 그래서 선이 독서율보다 길어 보이지 않는다
        w = len(bottom)
        inside, outside = round(w * (0.24 - 0.015)) - 2, round(w * (0.24 + 0.015)) + 2
        assert bottom[inside] < bottom[x] + 15, (bottom[inside], bottom[x])
        assert bottom[outside] > line - 10, (bottom[outside], line)
        # 사무엘상: 읽은 장(1, 4, 7장 …) 사이의 가운데(2장과 3장의 경계)는 바탕 선이다(잇지 않는다)
        sam = _ink(page, "1sam")
        sam_bottom = sam[len(sam) - 5]
        sw = len(sam_bottom)
        gaps = [sam_bottom[round(sw * (3 * k + 2) / 31)] for k in range(10)]
        reads = [sam_bottom[round(sw * (3 * k + 0.5) / 31)] for k in range(1, 10)]
        assert min(gaps) > line - 10, (gaps, line)
        assert max(reads) < line - 40, (reads, line)   # 읽은 장의 가운데는 짙다
    finally:
        ctx.close()


def test_줄의_양_끝까지_이어진_선은_끝까지_짙고_고대비_모드에서는_3px이다(browser):
    """1장부터 읽은 창세기의 왼쪽 끝과 다 읽은 룻기의 오른쪽 끝은 줄의 끝 픽셀까지 짙고, 그 위로 번지거나 솟지 않는다(1px, 사용자
    결정 2026-12-27. 그전의 이슈 #1177의 둥근 끝은 솟은 부분이 없어 함께 없앴다). 고대비 모드에서는 색 대신 굵기로 구별하도록 3px이다."""
    doc = {"reading": {"counts": {"dev-e2e": {"gen": [1] * 12, "ruth": [1] * 4}}}}
    seed = f"try {{ localStorage.setItem('bible-bookmarks-v2', {json.dumps(json.dumps(doc))}); }} catch (_) {{}}"
    ctx = browser.new_context(viewport=PHONE, device_scale_factor=2, has_touch=True, is_mobile=True, user_agent=IPHONE_UA)
    try:
        ctx.add_init_script(CLEAR_APP_STORAGE + seed)
        page = ctx.new_page()
        page.goto(f"{BASE}/old_testament")
        page.wait_for_selector("#launch-screen", state="detached", timeout=20_000)
        page.evaluate("""() => { for (const n of [document.body, document.getElementById('app'), ...document.querySelectorAll('.book-row')])
          n.style.setProperty('background', '#fff', 'important'); }""")
        for book, flip in (("gen", False), ("ruth", True)):
            ink = _ink(page, book)
            if flip:
                ink = [row[::-1] for row in ink]
            rows = len(ink)
            above, bottom = ink[rows - 7], ink[rows - 5]   # 선 바로 위, 선의 아랫줄
            # 선은 줄의 맨 끝 픽셀까지 짙다
            assert max(bottom[:3]) < 80, (book, bottom[:12])
            # 끝에서도 위로는 번지지 않는다
            assert min(above[:30]) > 230, (book, above[:32])
    finally:
        ctx.close()
    ctx = browser.new_context(viewport=PHONE, has_touch=True, is_mobile=True, user_agent=IPHONE_UA, forced_colors="active")
    try:
        ctx.add_init_script(CLEAR_APP_STORAGE + seed)
        page = ctx.new_page()
        page.goto(f"{BASE}/old_testament")
        page.wait_for_selector('.book-list a[data-book-id="gen"] > .book-row-gauge')
        hc = page.evaluate("""() => { const gs = getComputedStyle(document.querySelector('.book-list a[data-book-id="gen"] > .book-row-gauge'));
          return { radius: gs.borderTopLeftRadius + ' ' + gs.borderTopRightRadius, mask: gs.maskImage, height: gs.height }; }""")
        # 고대비 모드의 선은 굵기로 읽은 곳을 알리므로 3px 그대로다(평소의 1px보다 굵다, 2026-12-27)
        assert hc == {"radius": "0px 0px", "mask": "none", "height": "3px"}, hc
    finally:
        ctx.close()


def test_동기화로_받은_기록이_바뀌면_열린_목록의_독서율이_바뀐다(open_list):
    page = open_list("/old_testament", PHONE, touch=True, init=SEED_PROGRESS)
    assert page.evaluate(ROW, "gen")["place"] == "22%"
    page.evaluate("""() => { const r = window.syncStoreV2.loadReading();
      r.counts['other-device'] = { gen: Array(25).fill(1), exod: [1] }; window.syncStoreV2.saveReading(r);
      window.redrawIfSyncedSettingsChanged(); }""")
    page.wait_for_function("""() => document.querySelector('.book-list a[data-book-id="gen"] .book-row-rate')?.textContent.includes('50%')""")
    assert page.evaluate(ROW, "exod")["place"] == "3%"
    assert page.evaluate(GAUGE, "exod")["gauge"]


def test_장을_읽고_돌아오면_독서율과_선이_바뀐다(open_list):
    page = open_list("/old_testament", PHONE, touch=True, init=SEED_PROGRESS)
    assert page.evaluate(ROW, "gen")["place"] == "22%"
    page.click('.book-list a[data-book-id="gen"]')
    page.wait_for_url(f"{BASE}/gen/12")
    # 장 화면이 12장을 다 읽은 것으로 센 것과 같은 기록을 저장한다
    page.evaluate("""() => { const r = window.syncStoreV2.loadReading();
      window.readingProgress.addChapterRead(r, 'dev-e2e', 'gen', 12); window.syncStoreV2.saveReading(r); }""")
    page.go_back()
    page.wait_for_function("""() => { const p = document.querySelector('.book-list a[data-book-id="gen"] .book-row-rate');
      return p && p.textContent.includes('24%'); }""")
    assert _name(page, "gen") == "창세기, 독서율 24%, 50장 가운데 12장 읽음"
    # 12장까지(24%) 짙고, 그 끝을 가운데에 둔 3%에 걸쳐 풀린다(이슈 #1195)
    assert "22.5%, transparent 25.5%" in page.evaluate("""() => document.querySelector('.book-list a[data-book-id="gen"] > .book-row-gauge')
      .style.getPropertyValue('--book-gauge-ink')""")


def test_bible_address_shows_every_division_on_large_and_the_first_on_phone(open_list):
    """성서 목록의 대표 주소 `/bible`(ADR-090 §2): 큰 화면은 모든 묶음, 휴대폰은 첫 구분이고 구분 탭은 구분 주소로 간다."""
    page = open_list("/bible", PC)
    shown = "() => [...document.querySelectorAll('.book-group')].map((g) => g.dataset.div)"
    assert {"old_testament", "new_testament", "liturgical"} <= set(page.evaluate(shown))
    assert page.locator("#header-bible").get_attribute("aria-current") == "page"
    page = open_list("/bible", PHONE, touch=True)
    assert page.evaluate(shown) == ["old_testament"]
    page.locator("#division-tabs-slot a[href='/new_testament']").click()
    page.wait_for_url("**/new_testament")
    page.wait_for_selector(".book-group[data-div='new_testament']")


def test_bible_tab_from_a_chapter_keeps_the_bible_address_on_large(open_list):
    """큰 화면에서 신약의 장을 읽다 상단 바의 「성서」를 누르면 주소는 `/bible`이고 읽던 책에 포커스가 간다(ADR-090 §3)."""
    page = open_list("/bible", PC)
    page.evaluate("() => window.navigate('/matt/1')")
    page.wait_for_selector("article.chapter-text .verse")
    page.locator("#header-bible").click()
    page.wait_for_selector(".book-list a[data-book-id='matt']")
    page.wait_for_function("() => document.activeElement?.getAttribute('data-book-id') === 'matt'")
    assert page.evaluate("() => location.pathname") == "/bible"


def test_pressing_the_selected_tab_at_the_bible_address_adds_no_history(open_list):
    """휴대폰의 `/bible`에서 이미 고른 「구약」 탭을 눌러도 같은 목록이 방문 기록에 하나 더 쌓이지 않는다(ADR-090 §2)."""
    page = open_list("/bible", PHONE, touch=True)
    before = page.evaluate("() => history.length")
    page.locator("#division-tabs-slot .top-tab.is-active").click()
    page.wait_for_timeout(300)
    assert page.evaluate("() => [location.pathname, history.length]") == ["/bible", before]
    # 다른 구분으로 갔다가 「구약」을 누르면 구분 주소다
    page.locator("#division-tabs-slot a[href='/new_testament']").click()
    page.wait_for_selector(".book-group[data-div='new_testament']")
    page.locator("#division-tabs-slot a[href='/old_testament']").click()
    page.wait_for_url("**/old_testament")


def test_back_leaves_the_redirected_deuterocanon_address(open_list):
    """외경을 구약에 포함한 채 `/deuterocanon`으로 가면 `/old_testament`로 옮기고, 뒤로 가면 그 앞 화면이다(다시 옮겨 오지 않는다)."""
    page = open_list("/new_testament", PHONE, touch=True)
    page.evaluate("() => window.navigate('/deuterocanon')")
    page.wait_for_function("() => location.pathname === '/old_testament'")
    page.wait_for_selector(".book-group[data-div='old_testament']")
    page.go_back()
    page.wait_for_selector(".book-group[data-div='new_testament']", timeout=5_000)
    assert page.evaluate("() => location.pathname") == "/new_testament"
