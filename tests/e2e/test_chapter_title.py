"""E2E: 장 화면의 이전 장과 다음 장, 장 고르기의 책, 마지막으로 읽은 때, 성서 목록의 「성시」 (ADR-099, 이슈 #1011).

  ① ‹ ›의 자리: 휴대폰은 장 이름 바로 오른쪽, 큰 화면은 장 이름 앞뒤. 책의 끝에서는 앞뒤 책으로 넘어간다(§1, §2)
  ② 화살표 키가 ‹ ›와 같고, 글을 쓰는 칸에서는 듣지 않는다. 큰 화면에는 장 끝의 링크가 없다(§1)
  ③ 장 고르기 패널은 모든 화면에서 창 폭으로 내려오고 격자는 6, 12, 20칸이다. 책 단추로 다른 책을 골라 그 장으로 간다(§3)
  ④ 마지막으로 읽은 때는 읽은 때의 기록이 있는 장에만 적는다(§4)
  ⑤ 성서 목록: 휴대폰의 「성시」 탭, 큰 화면은 탭 없이 모든 묶음, 구약의 외경 표시(§5)

실데이터(data/ 서브모듈)가 필요하다 — 로컬 전용(CLAUDE.md 「테스트」).
"""
import pytest

from .conftest import CLEAR_APP_STORAGE, IPHONE_UA

BASE = "http://localhost:8080"

PHONE = {"width": 390, "height": 844}
TABLET = {"width": 820, "height": 1180}
PC = {"width": 1280, "height": 800}


@pytest.fixture
def open_page(browser):
    """`open_page(path, viewport, touch=False, init=None)` — 앱 저장소를 비운 새 창에서 주소를 연다."""
    contexts = []

    def _open(path, viewport, touch=False, init=None):
        opts = {"viewport": viewport}
        if touch:
            opts.update(has_touch=True, is_mobile=True, user_agent=IPHONE_UA)
        ctx = browser.new_context(**opts)
        ctx.add_init_script(CLEAR_APP_STORAGE)
        if init:
            ctx.add_init_script(init)
        contexts.append(ctx)
        page = ctx.new_page()
        page.goto(f"{BASE}{path}")
        page.wait_for_selector("#page-title .title-picker-btn, #app .book-list")
        return page

    yield _open
    for ctx in contexts:
        ctx.close()


def rect(page, sel):
    return page.evaluate("(s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.left, r.right]; }", sel)


# ── ① ‹ ›의 자리와 책의 경계 ────────────────────────────────────────────────

def test_휴대폰의_이전_다음_장은_장_이름_바로_오른쪽이고_책의_끝에서_다음_책으로_간다(open_page):
    page = open_page("/gen/50", PHONE, touch=True)
    page.wait_for_selector('#page-title a.title-step[data-dir="next"]')
    name = rect(page, "#page-title .title-picker-btn")
    prev = rect(page, '#page-title .title-step[data-dir="prev"]')
    nxt = rect(page, '#page-title .title-step[data-dir="next"]')
    assert name[1] - 8 <= prev[0] < nxt[0]
    assert page.get_attribute('#page-title .title-step[data-dir="next"]', "aria-label") == "다음 장, 출애굽기 1장"
    # 휴대폰의 장 끝 링크도 같은 곳으로 간다
    assert page.locator("#app > .chapter-nav a").last.get_attribute("href") == "/exod/1"
    page.click('#page-title .title-step[data-dir="next"]')
    page.wait_for_url(f"{BASE}/exod/1")
    page.wait_for_function("() => document.querySelector('#page-title .title-picker-btn')?.textContent.includes('출애굽기 1장')")


def test_창세기_1장에는_이전_장_단추가_없고_자리만_있다(open_page):
    page = open_page("/gen/1", PHONE, touch=True)
    page.wait_for_selector('#page-title a.title-step[data-dir="next"]')
    prev = page.locator('#page-title .title-step[data-dir="prev"]')
    assert prev.evaluate("(e) => e.tagName") == "SPAN"
    assert prev.get_attribute("aria-hidden") == "true"


def test_큰_화면의_이전_다음_장은_장_이름의_앞뒤이고_장_끝의_링크가_없다(open_page):
    page = open_page("/gen/12", PC)
    page.wait_for_selector('#page-title a.title-step[data-dir="prev"]')
    name = rect(page, "#page-title .title-picker-btn")
    prev = rect(page, '#page-title .title-step[data-dir="prev"]')
    nxt = rect(page, '#page-title .title-step[data-dir="next"]')
    assert prev[1] <= name[0] + 1 and nxt[0] >= name[1] - 1
    # 스크린 리더와 Tab의 차례도 ‹, 장 이름, ›다
    order = page.evaluate("() => [...document.querySelectorAll('#page-title > :is(.title-step, .title-picker-btn)')].map((e) => e.dataset.dir ?? 'name')")
    assert order == ["prev", "name", "next"]
    assert not page.locator("#app > .chapter-nav").is_visible()


def test_집회서_머리말은_지혜서와_1장_사이다(open_page):
    page = open_page("/wis/19", PC)
    page.wait_for_selector('#page-title a.title-step[data-dir="next"]')
    assert page.get_attribute('#page-title .title-step[data-dir="next"]', "href") == "/sir/prologue"
    page.click('#page-title .title-step[data-dir="next"]')
    page.wait_for_url(f"{BASE}/sir/prologue")
    page.wait_for_selector('#page-title a.title-step[data-dir="next"][href="/sir/1"]')


def test_요한의_묵시록_22장과_전례시편_1편이_서로_이어진다(open_page):
    """성서 73권 다음에 전례시편과 송가가 이어진다(ADR-099 §2, 사용자 결정 2026-12-24, 이슈 #1113). 제목 줄의 ‹ ›, 휴대폰의 장 끝 링크,
    화면 읽기 프로그램의 이름이 같은 곳을 가리킨다."""
    page = open_page("/lps/1", PHONE, touch=True)
    page.wait_for_selector('#page-title a.title-step[data-dir="prev"]')
    assert page.get_attribute('#page-title .title-step[data-dir="prev"]', "href") == "/rev/22"
    assert page.get_attribute('#page-title .title-step[data-dir="prev"]', "aria-label") == "이전 장, 요한의 묵시록 22장"
    first = page.locator("#app > .chapter-nav a").first
    assert first.get_attribute("href") == "/rev/22" and first.inner_text() == "← 요한묵시록 22장"   # 휴대폰은 신약의 짧은 이름
    page.click('#page-title .title-step[data-dir="prev"]')
    page.wait_for_url(f"{BASE}/rev/22")
    page.wait_for_selector('#page-title a.title-step[data-dir="next"]')
    assert page.get_attribute('#page-title .title-step[data-dir="next"]', "href") == "/lps/1"
    assert page.get_attribute('#page-title .title-step[data-dir="next"]', "aria-label") == "다음 편, 전례시편 1편"
    assert page.locator("#app > .chapter-nav a").last.inner_text() == "전례시편 1편 →"


@pytest.mark.parametrize("order", ["vulgate", "canonical"])
def test_전례시편_150편_다음은_송가의_첫_장이고_송가의_마지막_장에서_줄이_끝난다(open_page, order):
    """외경을 따로 보여도 요한의 묵시록이 성서의 마지막이라 잇는 자리는 같다."""
    page = open_page("/lps/150", PC, init=f"localStorage.setItem('bible-book-order', '{order}');")
    page.wait_for_selector('#page-title a.title-step[data-dir="next"]')
    assert page.get_attribute('#page-title .title-step[data-dir="prev"]', "href") == "/lps/149"
    # 송가의 보이는 첫 장과 마지막 장(`chapterOrder`). 지금은 1장과 13장이고, #1108(PR #1117)이 머지되면 그 차례의 첫 장과 마지막 장으로 바꾼다
    first, last = 1, 13
    assert page.get_attribute('#page-title .title-step[data-dir="next"]', "href") == f"/cant/{first}"
    page.goto(f"{BASE}/cant/{first}")
    page.wait_for_selector('#page-title a.title-step[data-dir="prev"]')
    assert page.get_attribute('#page-title .title-step[data-dir="prev"]', "href") == "/lps/150"
    page.goto(f"{BASE}/cant/{last}")
    page.wait_for_selector('#page-title a.title-step[data-dir="prev"]')
    assert page.locator('#page-title .title-step[data-dir="next"]').evaluate("(e) => e.tagName") == "SPAN"
    page.goto(f"{BASE}/rev/22")
    page.wait_for_selector('#page-title a.title-step[data-dir="next"]')
    assert page.get_attribute('#page-title .title-step[data-dir="next"]', "href") == "/lps/1"


def test_전례시편_1편에서_왼쪽_화살표_키는_요한의_묵시록_22장으로_간다(open_page):
    page = open_page("/lps/1", PC)
    page.wait_for_selector('#page-title a.title-step[data-dir="prev"]')
    page.keyboard.press("ArrowLeft")
    page.wait_for_url(f"{BASE}/rev/22")
    page.wait_for_selector('#page-title a.title-step[data-dir="next"][href="/lps/1"]')
    page.keyboard.press("ArrowRight")
    page.wait_for_url(f"{BASE}/lps/1")


# ── ② 화살표 키 ─────────────────────────────────────────────────────────────

def test_화살표_키가_이전_다음_장이고_검색_창에서는_듣지_않는다(open_page):
    page = open_page("/gen/12", PC)
    page.wait_for_selector('#page-title a.title-step[data-dir="next"]')
    page.keyboard.press("ArrowRight")
    page.wait_for_url(f"{BASE}/gen/13")
    page.wait_for_selector('#page-title a.title-step[data-dir="prev"][href="/gen/12"]')
    page.keyboard.press("ArrowLeft")
    page.wait_for_url(f"{BASE}/gen/12")
    page.wait_for_selector('#page-title a.title-step[data-dir="next"][href="/gen/13"]')
    page.click("#search-input")
    page.keyboard.type("사랑")
    page.keyboard.press("ArrowLeft")
    page.wait_for_timeout(300)
    assert page.evaluate("() => location.pathname") == "/gen/12"


def test_장_고르기_패널이_열린_동안에는_화살표_키가_장을_넘기지_않는다(open_page):
    page = open_page("/gen/12", PC)
    page.wait_for_selector('#page-title a.title-step[data-dir="next"]')
    page.click("#page-title .title-picker-btn")
    page.wait_for_selector(".chapter-popover:not([hidden]) .popover-item.current")
    page.keyboard.press("ArrowRight")
    page.wait_for_timeout(300)
    assert page.evaluate("() => location.pathname") == "/gen/12"


# ── ③ 장 고르기 패널 ───────────────────────────────────────────────────────

@pytest.mark.parametrize("viewport, touch, cols", [(PHONE, True, 6), (TABLET, True, 12), (PC, False, 20)], ids=["phone", "tablet", "pc"])
def test_장_고르기_패널은_창_폭으로_내려오고_격자의_칸_수가_화면마다_다르다(open_page, viewport, touch, cols):
    page = open_page("/gen/12", viewport, touch=touch)
    page.click("#page-title .title-picker-btn")
    page.wait_for_selector(".chapter-popover:not([hidden]) .popover-item.current")
    page.wait_for_timeout(400)
    box = page.locator(".chapter-popover").bounding_box()
    assert box["x"] <= 0.5 and abs(box["x"] + box["width"] - viewport["width"]) <= 1
    shown = page.evaluate("() => getComputedStyle(document.querySelector('.chapter-popover .popover-grid')).gridTemplateColumns.split(' ').length")
    assert shown == cols
    # 패널은 뒤를 막지 않는 영역이고, 열린 동안 제목은 책과 장의 두 단추다
    assert page.get_attribute(".chapter-popover", "role") == "region"
    assert page.locator(".title-pick-chip").all_inner_texts() == ["창세기", "12장"]
    assert not page.locator('#page-title .title-step[data-dir="next"]').is_visible()


def test_책_단추로_다른_책을_골라_그_장으로_간다(open_page):
    page = open_page("/gen/12", PHONE, touch=True)
    page.click("#page-title .title-picker-btn")
    page.wait_for_selector(".chapter-popover:not([hidden]) .popover-item.current")
    page.click('.title-pick-chip[data-pick="book"]')
    page.wait_for_selector(".chapter-popover .picker-tabs")
    assert page.locator(".chapter-popover .picker-tabs .top-tab").all_inner_texts() == ["구약", "신약", "성시"]
    page.click('.chapter-popover .picker-book[data-book-id="ps"]')
    page.wait_for_selector(".chapter-popover .popover-grid")
    assert page.locator(".title-pick-chip").all_inner_texts() == ["시편", "편 고르기"]
    assert page.evaluate("() => location.pathname") == "/gen/12"
    page.click('.chapter-popover .popover-item[href="/ps/23"]')
    page.wait_for_url(f"{BASE}/ps/23")
    page.wait_for_selector(".chapter-popover[hidden]", state="attached")


def test_큰_화면의_책의_격자는_탭_없이_묶음이고_외경은_외경이라고_읽는다(open_page):
    page = open_page("/gen/12", PC)
    page.click("#page-title .title-picker-btn")
    page.wait_for_selector(".chapter-popover:not([hidden]) .popover-item.current")
    page.click('.title-pick-chip[data-pick="book"]')
    page.wait_for_selector(".chapter-popover .picker-group")
    assert page.locator(".chapter-popover .picker-tabs").count() == 0
    assert page.locator(".picker-group-name").all_inner_texts() == ["구약", "신약", "성시"]
    tob = page.locator('.picker-book[data-book-id="tob"]')
    assert "is-deutero" in tob.get_attribute("class")
    assert tob.text_content() == "토비 외경"
    assert "current" in page.get_attribute('.picker-book[data-book-id="gen"]', "class")


# ── ④ 마지막으로 읽은 때 ──────────────────────────────────────────────────

def test_마지막으로_읽은_때는_기록이_있는_장에만_적는다(open_page):
    page = open_page("/gen/4", PHONE, touch=True)
    page.wait_for_selector("#app article.chapter-text")
    page.wait_for_timeout(300)
    assert not page.locator(".chapter-last-read").is_visible()
    # 2026-12-22 21:14(기기의 시간대)에 창세기 3장을 읽은 기록
    page.evaluate("""() => {
      const t = new Date(2026, 11, 22, 21, 14).getTime() / 1000;
      window.syncStoreV2.saveReading({ log: [[t - 86400, 'gen', 3, 60], [t, 'gen', 3, 60]] });
    }""")
    page.evaluate("() => window.navigate('/gen/3')")
    page.wait_for_selector(".chapter-last-read:not([hidden])")
    text = page.inner_text(".chapter-last-read")
    assert text.startswith("마지막으로 읽은 때") and text.endswith("12월 22일 오후 9시 14분")
    assert page.evaluate("() => getComputedStyle(document.querySelector('.chapter-last-read')).textAlign") in ("end", "right")


_LAST_READ_RULE = """() => {
  const line = document.querySelector('.chapter-last-read');
  const rule = getComputedStyle(line, '::before');
  const header = getComputedStyle(document.querySelector('#app-header'), '::after');
  const root = getComputedStyle(document.documentElement);
  return {
    display: rule.display, content: rule.content, height: rule.height, bg: rule.backgroundImage,
    headerBg: header.backgroundImage, lineFont: getComputedStyle(line).fontFamily, uiFont: root.getPropertyValue('--font-ui').trim(),
    lineWidth: line.clientWidth, ruleWidth: parseFloat(rule.width), gap: parseFloat(rule.marginBottom),
  };
}"""


@pytest.mark.parametrize("theme", ["light", "dark"])
def test_마지막으로_읽은_때_위에는_제목_표시줄_아래와_같은_선이_있고_줄이_없으면_선도_없다(open_page, theme):
    """본문에 대한 정보라 위에 양 끝이 사라지는 선을 둔다. 제목 표시줄 아래의 선과 같은 값이고, 글이 없는 가상 요소라 읽히지 않는다. 글은 화면
    글꼴이다(ADR-099 §4, 이슈 #1089)."""
    page = open_page("/gen/7", PHONE, touch=True, init=f"localStorage.setItem('bible-theme', '{theme}')")
    page.wait_for_selector("#app article.chapter-text")
    page.wait_for_timeout(300)
    # 기록이 없는 장: 줄이 숨어 선도 자리를 차지하지 않는다
    assert page.evaluate("() => document.querySelector('.chapter-last-read').getClientRects().length") == 0
    page.evaluate("""() => {
      const t = new Date(2026, 11, 22, 21, 14).getTime() / 1000;
      window.syncStoreV2.saveReading({ log: [[t, 'gen', 8, 60]] });
    }""")
    page.evaluate("() => window.navigate('/gen/8')")
    page.wait_for_selector(".chapter-last-read:not([hidden])")
    r = page.evaluate(_LAST_READ_RULE)
    assert r["display"] == "block" and r["content"] == '""' and r["height"] == "1px"
    assert r["bg"].startswith("linear-gradient") and r["bg"] == r["headerBg"]
    assert abs(r["ruleWidth"] - r["lineWidth"]) < 1 and r["gap"] == 12
    assert r["lineFont"].replace('"', "") == r["uiFont"].replace('"', "")


# ── ⑤ 성서 목록 ─────────────────────────────────────────────────────────────

def test_휴대폰의_성시_탭에는_전례시편과_송가_열셋이_있다(open_page):
    page = open_page("/liturgical", PHONE, touch=True)
    page.wait_for_selector('.book-group.is-active[data-div="liturgical"] .book-list')
    assert page.locator("#division-tabs-slot .top-tab").all_inner_texts()[-1] == "성시"
    group = page.locator('.book-group[data-div="liturgical"]')
    assert group.locator(".book-list a .book-row-name").first.inner_text() == "전례시편"
    # 전례시편과 송가 열셋이 한 목록이다(ADR-099 §5, 이슈 #1106)
    assert group.locator("ul.book-list > li").count() == 14
    assert not page.locator('.book-group[data-div="old_testament"]').is_visible()


def test_큰_화면의_성서_목록은_탭_없이_모든_묶음이고_책을_누르면_바로_장으로_간다(open_page):
    page = open_page("/old_testament", PC)
    page.wait_for_selector(".book-group .book-list")
    assert not page.locator("#division-tabs-slot").is_visible()
    heads = page.locator(".book-group-head .book-group-name").all_inner_texts()
    assert heads == ["구약", "신약", "성시"]
    for div in ("old_testament", "new_testament", "liturgical"):
        assert page.locator(f'.book-group[data-div="{div}"]').is_visible()
    # 두 열: 신약은 오른쪽, 성시는 구약 아래
    ot = page.locator('.book-group[data-div="old_testament"]').bounding_box()
    nt = page.locator('.book-group[data-div="new_testament"]').bounding_box()
    lit = page.locator('.book-group[data-div="liturgical"]').bounding_box()
    assert nt["x"] > ot["x"] + ot["width"] - 1 and abs(lit["x"] - ot["x"]) < 1 and lit["y"] > ot["y"]
    # 구약의 외경은 색을 달리하고 「외경」을 읽는다
    tob = page.locator('.book-list a[data-book-id="tob"]')
    assert "is-deutero" in tob.get_attribute("class")
    assert tob.text_content() == "토비트 외경"
    page.click('.book-list a[data-book-id="gen"]')
    page.wait_for_url(f"{BASE}/gen/1")
    page.wait_for_selector("#app article.chapter-text")


def test_외경을_따로_보이면_외경_탭에_표시하지_않는다(open_page):
    page = open_page("/deuterocanon", PHONE, touch=True, init="localStorage.setItem('bible-book-order', 'canonical')")
    page.wait_for_selector('.book-group.is-active[data-div="deuterocanon"] .book-list')
    assert page.locator("#division-tabs-slot .top-tab").all_inner_texts() == ["구약", "외경", "신약", "성시"]
    assert page.locator(".book-list a.is-deutero").count() == 0


def test_마지막으로_읽은_때는_기기의_사용자_데이터_DB로_옮긴_기록도_본다(open_page):
    """센 건은 동기화 문서에 먼저 저장되고 곧 사용자 데이터 DB로 옮겨진다(js/sync/reading-log.js). 옮긴 기록도 보인다(ADR-099 §4)."""
    page = open_page("/gen/4", PHONE, touch=True)
    page.wait_for_selector("#app article.chapter-text")
    page.evaluate("""async () => {
      const t = new Date(2026, 11, 22, 21, 14).getTime() / 1000;
      await window.readingLog.putMany([[t, 'gen', 5, 60]]);
    }""")
    assert page.evaluate("() => window.syncStoreV2.loadReading().log ?? []") == []
    page.evaluate("() => window.navigate('/gen/5')")
    page.wait_for_selector(".chapter-last-read:not([hidden])")
    assert page.inner_text(".chapter-last-read").endswith("12월 22일 오후 9시 14분")


def test_다른_화면에_다녀와_다시_연_장은_지난번에_읽은_기록을_보인다(open_page):
    """장을 연 뒤에 센 건은 그 화면에서는 보이지 않고, 다른 화면에 다녀와 그 장을 다시 열면 보인다(ADR-099 §4)."""
    page = open_page("/gen/6", PHONE, touch=True)
    page.wait_for_selector("#app article.chapter-text")
    # 이 장을 연 뒤에 센 건. 그 화면에서는 보이지 않는다
    page.wait_for_timeout(1_100)
    page.evaluate("() => window.syncStoreV2.saveReading({ log: [[Math.floor(Date.now() / 1000), 'gen', 6, 60]] })")
    page.wait_for_timeout(1_100)
    page.evaluate("() => window.navigate('/old_testament')")
    page.wait_for_selector("#app .book-list")
    page.evaluate("() => window.navigate('/gen/6')")
    page.wait_for_selector(".chapter-last-read:not([hidden])")


# ── ⑥ 단축키 — 장 고르기 패널은 뒤를 막지 않아 「/」, 「?」, 스페이스 키가 동작한다(ADR-091 §8, #1065) ──

def _open_picker_with_audio(open_page, viewport, touch):
    from .test_audio import _STUB_AUDIO
    page = open_page("/gen/12", viewport, touch=touch, init=_STUB_AUDIO)
    page.click("#page-title .title-picker-btn")
    page.wait_for_selector(".chapter-popover:not([hidden]) .popover-item.current")
    return page


def _picker_open(page):
    return page.evaluate("() => !document.querySelector('.chapter-popover').hidden")


def _space_plays(page):
    from .test_audio_continuous import _NATURAL_PLAYER
    page.evaluate(_NATURAL_PLAYER)
    page.evaluate("() => document.activeElement?.blur()")
    page.locator("body").press(" ")
    page.wait_for_timeout(300)
    return page.evaluate("() => window.__audio.paused") is False


def test_큰_화면에서_장_고르기_패널이_열린_채_단축키가_동작하고_패널은_열린_채로_있다(open_page):
    """⑥ 큰 화면: 장 고르기 패널이 열린 채 「/」는 위 막대의 검색 창으로, 「?」는 검색 방법으로 간다. 패널 안의 장 링크에 포커스가
    있어도 「/」가 동작한다. 스페이스 키는 재생을 바꾼다. 그동안 패널은 열린 채로 있고 장도 그대로다."""
    page = _open_picker_with_audio(open_page, PC, False)
    for key, row in (("/", ".search-book-row"), ("?", ".search-guide-head")):
        page.evaluate("() => document.activeElement?.blur()")
        page.locator("body").press(key)
        assert page.evaluate("document.activeElement.id") == "search-input"
        page.wait_for_selector(f"#search-panel:not([hidden]) {row}", timeout=5_000)
        assert _picker_open(page)
    page.evaluate("() => document.activeElement?.blur()")
    page.locator(".chapter-popover .popover-item.current").focus()
    page.keyboard.press("/")
    assert page.evaluate("document.activeElement.id") == "search-input"
    assert _picker_open(page)
    assert _space_plays(page)
    assert _picker_open(page)
    assert page.evaluate("() => location.pathname") == "/gen/12"


@pytest.mark.parametrize("key", ["/", "?"])
def test_휴대폰에서_장_고르기_패널이_열린_채_단축키가_동작한다(open_page, key):
    """⑥ 휴대폰(키보드를 붙인 경우): 패널이 열린 채 스페이스 키는 재생을 바꾸고 패널은 열린 채로 있다. 「/」와 「?」는 휴대폰 배치의
    길대로 검색 화면의 입력 칸으로 간다. 패널 안의 장 링크에 포커스가 있어도 같다."""
    page = _open_picker_with_audio(open_page, PHONE, True)
    assert _space_plays(page)
    assert _picker_open(page)
    page.locator(".chapter-popover .popover-item.current").focus()
    page.keyboard.press(key)
    page.wait_for_function("() => document.activeElement?.id === 'search-inpage-input'", timeout=5_000)


# ── ⑦ 오른쪽 열이 열린 동안의 폭(ADR-099 §3, 이슈 #1078) ─────────────────────

# 큰 화면의 글자 패널은 오른쪽 열에 서지 않는 팝오버라(ADR-101 §6, 이슈 #1110) 오른쪽 패널은 PC의 북마크 패널로 본다
RIGHT_PANELS = {
    "bookmark": ("#page-title .title-bookmark-btn", "#bookmark-drawer", "#bookmark-drawer-close"),
}

_PICKER_BESIDE = """(panelSel) => {
  const box = (s) => document.querySelector(s).getBoundingClientRect();
  const picker = box('.chapter-popover'), backing = box('.drop-backing'), panel = box(panelSel);
  const grid = document.querySelector('.chapter-popover .popover-grid');
  const cells = [...grid.querySelectorAll('.popover-item')].map((c) => c.getBoundingClientRect());
  return { pickerLeft: picker.left, pickerRight: picker.right, backingRight: backing.right, panelLeft: panel.left,
    cols: getComputedStyle(grid).gridTemplateColumns.split(' ').length, cellW: cells[0].width,
    cellsRight: Math.max(...cells.map((c) => c.right)), mode: document.querySelector(panelSel).dataset.sideMode };
}"""

_UNCOVERED = """(sel) => { const b = document.querySelector(sel), r = b.getBoundingClientRect();
  const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !!hit && b.contains(hit); }"""


def _open_beside(open_page, width, key, height=820):
    btn, panel, _ = RIGHT_PANELS[key]
    page = open_page("/gen/1", {"width": width, "height": height})
    page.click(btn)
    page.wait_for_selector(f"{panel}:not([hidden])")
    page.wait_for_timeout(450)
    page.click("#page-title .title-picker-btn")
    page.wait_for_selector(".chapter-popover:not([hidden]) .popover-item.current")
    page.wait_for_timeout(450)
    return page


@pytest.mark.parametrize("key", ["bookmark"])
@pytest.mark.parametrize("width, two_col, cols", [(1200, "beside", 12), (1400, "bundle", 14), (1800, "still", 20), (1000, None, 9)],
                         ids=["beside", "bundle", "still", "float"])
def test_오른쪽_패널이_열린_동안_장_고르기_패널은_그_왼쪽_끝_12px_앞에서_끝나고_닫기_단추가_보인다(open_page, key, width, two_col, cols):
    """두 열의 세 경우(ADR-097 §4)와 두 열이 아닌 떠 있는 패널에서 장 고르기 패널과 가림막의 오른쪽 끝은 오른쪽 패널의 왼쪽 끝 12px 앞이다.
    격자는 좁아진 폭에 들어가는 칸 수이고 넘치지 않는다. 오른쪽 패널의 닫기 단추는 가려지지 않고, 누르면 패널이 닫힌다."""
    _, panel, close = RIGHT_PANELS[key]
    page = _open_beside(open_page, width, key)
    assert page.evaluate("() => document.documentElement.classList.contains('side-aside')")
    if two_col:
        assert page.evaluate("() => document.documentElement.dataset.twoCol") == two_col
    m = page.evaluate(_PICKER_BESIDE, panel)
    assert m["mode"] == ("dock" if two_col else "float")
    assert m["pickerLeft"] <= 0.5
    assert abs(m["pickerRight"] - (m["panelLeft"] - 12)) <= 1, m
    assert abs(m["backingRight"] - m["pickerRight"]) <= 1, m
    assert m["cols"] == cols and m["cellsRight"] <= m["pickerRight"] - 12 + 0.5, m
    assert m["cellW"] >= 44, m
    assert page.evaluate(_UNCOVERED, close)
    page.click(close)
    page.locator(panel).wait_for(state="hidden")


def test_장_고르기_패널이_열린_채_오른쪽_패널이_닫히면_패널과_같은_움직임으로_창_폭이_된다(open_page):
    """오른쪽 패널이 나가는 시간과 곡선(0.4초, ADR-097 §11)으로 장 고르기 패널과 가림막의 오른쪽 끝이 창의 끝으로 옮겨 가고, 칸 수는 움직임이
    끝난 뒤에 한 번 그 창의 20칸으로 돌아간다. 처음에 바꾸면 아직 좁은 패널에서 칸이 줄어든다. (Esc는 장 고르기 패널을 먼저 닫으므로
    북마크 패널을 코드로 닫는다.)"""
    page = _open_beside(open_page, 1400, "bookmark")
    assert page.evaluate(_PICKER_BESIDE, "#bookmark-drawer")["cols"] == 14
    page.evaluate("() => window.closeBookmarkDrawer()")
    motion = page.evaluate("""() => document.querySelector('.chapter-popover').getAnimations()
      .filter((a) => a.effect.getKeyframes().some((k) => 'right' in k))
      .map((a) => ({ duration: a.effect.getTiming().duration, easing: a.effect.getTiming().easing }))""")
    assert len(motion) == 1 and motion[0]["duration"] == 400, motion
    cols = "() => getComputedStyle(document.querySelector('.chapter-popover .popover-grid')).gridTemplateColumns.split(' ').length"
    assert page.evaluate(cols) == 14
    page.wait_for_timeout(500)
    assert page.evaluate(cols) == 20
    assert not page.evaluate("() => document.documentElement.classList.contains('side-aside')")
    left, right = rect(page, ".chapter-popover")
    assert left <= 0.5 and abs(right - 1400) <= 1
    assert abs(rect(page, ".drop-backing")[1] - 1400) <= 1
    assert page.locator(".chapter-popover").is_visible()


def test_움직임을_줄인_설정이면_장_고르기_패널의_폭이_바로_바뀐다(open_page):
    page = open_page("/gen/1", {"width": 1400, "height": 820})
    page.emulate_media(reduced_motion="reduce")
    page.click(RIGHT_PANELS["bookmark"][0])
    page.wait_for_selector("#bookmark-drawer:not([hidden])")
    page.click("#page-title .title-picker-btn")
    page.wait_for_selector(".chapter-popover:not([hidden]) .popover-item.current")
    page.evaluate("() => window.closeBookmarkDrawer()")
    assert page.evaluate("() => document.querySelector('.chapter-popover').getAnimations().length") == 0
    assert abs(rect(page, ".chapter-popover")[1] - 1400) <= 1


def test_태블릿의_북마크_팝오버는_장_고르기_패널을_좁히지_않는다(open_page):
    """팝오버(ADR-097 §7)는 오른쪽 열이 아니다. 장 고르기 패널을 열면 팝오버는 바깥 누르기로 닫히고 장 고르기 패널은 창 폭이다."""
    page = open_page("/gen/1", {"width": 1280, "height": 800}, touch=True)
    page.click(RIGHT_PANELS["bookmark"][0])
    page.wait_for_selector("#bookmark-drawer[data-side-mode='popover']:not([hidden])")
    assert not page.evaluate("() => document.documentElement.classList.contains('side-aside')")
    page.click("#page-title .title-picker-btn")
    page.wait_for_selector(".chapter-popover:not([hidden]) .popover-item.current")
    page.wait_for_timeout(450)
    left, right = rect(page, ".chapter-popover")
    assert left <= 0.5 and abs(right - 1280) <= 1


@pytest.mark.parametrize("width", [1280, 1000])
def test_큰_화면의_글자_팝오버와_장_고르기_패널은_함께_열리지_않는다(open_page, width):
    """글자 팝오버(ADR-101 §6, 이슈 #1110)는 오른쪽 열이 아니라 장 고르기 패널을 좁히지 않는다. 둘 다 제목 줄에서 내려오므로 함께 열리지 않는다.
    장 고르기 패널을 열면 글자 팝오버가 닫히고(누르기와 키보드 모두), 장 고르기 패널이 열린 채 글자 단추를 누르면 장 고르기 패널이 닫히고 팝오버가 열린다."""
    page = open_page("/gen/1", {"width": width, "height": 800})
    type_open = "() => { const t = document.getElementById('type-sheet'); return !t.hidden && !t.classList.contains('type-sheet-closing'); }"
    picker_open = "() => { const p = document.querySelector('.chapter-popover'); return !!p && !p.hidden && !p.classList.contains('drop-closing'); }"
    page.click("#page-title > .title-type-btn")
    page.wait_for_selector("#type-sheet[data-side-mode='popover']:not([hidden])")
    assert not page.evaluate("() => document.documentElement.classList.contains('side-aside')")
    page.click("#page-title .title-picker-btn")
    page.wait_for_selector(".chapter-popover:not([hidden]) .popover-item.current")
    page.wait_for_timeout(450)
    assert not page.evaluate(type_open)
    left, right = rect(page, ".chapter-popover")
    assert left <= 0.5 and abs(right - width) <= 1
    page.click("#page-title > .title-type-btn")
    page.wait_for_function("() => document.activeElement?.id === 'type-sheet-close'")
    assert page.evaluate(type_open) and not page.evaluate(picker_open)
    page.locator("#page-title .title-picker-btn").focus()
    page.keyboard.press("Enter")
    page.wait_for_selector(".chapter-popover:not([hidden]) .popover-item.current")
    assert not page.evaluate(type_open)


def test_오른쪽_끝이_옮겨_가는_중에_창의_크기가_바뀌면_움직임을_멈추고_새_폭이_된다(open_page):
    page = _open_beside(open_page, 1400, "bookmark")
    page.evaluate("() => window.closeBookmarkDrawer()")
    page.set_viewport_size({"width": 1300, "height": 820})
    page.wait_for_timeout(50)
    assert page.evaluate("() => document.querySelector('.chapter-popover').getAnimations().filter((a) => a.effect.getKeyframes().some((k) => 'right' in k)).length") == 0
    assert abs(rect(page, ".chapter-popover")[1] - 1300) <= 1
    assert page.evaluate("() => getComputedStyle(document.querySelector('.chapter-popover .popover-grid')).gridTemplateColumns.split(' ').length") == 20
