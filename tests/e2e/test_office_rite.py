"""E2E: 성무일과 예식문 — 아침기도와 저녁기도 탭을 예식문 전체로 볼 때(ADR-059).

성무일과 엔진(js/app/office-engine.js `buildRite`)이 조립한 예식문을 전례독서 화면(js/app/lectionary.js)이 어떻게 그리는지,
설정과 주소가 형식을 어떻게 정하는지 본다. 유닛이 보지 못하는 것들이다.

  ① 설정 「성무일과」와 탭의 링크
  ② 주소의 rite=1이 형식을 정하고, 날짜 이동과 「오늘」과 달력은 설정의 형식으로 간다(ADR-086 §2, 2026-12-27 전에는 이어 갔다)
  ③ 설정을 따라 연 탭은 설정을 바꾸면 따라가고, 받은 링크는 그대로다
  ④ 예식문의 차례와 그날의 시편, 독서, 송가, 본기도. 초대 시편 칩, 부활절기, 전야, 셋째 독서
  ⑤ ⓘ 단추와 그 안내
  ⑥ 예식문만 받지 못했을 때
  ⑦ 요일별 송가(설정 「요일과 절기에 맞춘 송가」): 주소의 canticles=1, 설정을 따라 연 탭, 이어 가는 링크, 전야와 183-191쪽 송가
  ⑧ 그날의 「예식문」 스위치(ADR-086 §2, ADR-059 §1, 이슈 #1293)

실데이터(data/ 서브모듈)가 필요하다 — 로컬 전용(CLAUDE.md 「테스트」).
"""
import pytest
import datetime
import json

from .conftest import CLEAR_APP_STORAGE, IPHONE_UA, RECORD_ANNOUNCEMENTS, open_settings, press_center


# 고정한 날짜를 「오늘이 아닌 날」로 여는 시험이 있어 브라우저의 오늘을 고정한다(conftest.py `frozen_today`, 이슈 #1063)
pytestmark = pytest.mark.usefixtures("frozen_today")

BASE = "http://localhost:8080"
RITE_FILE = "**/data/lectionary/daily-office.json"
OFFICE_BODY_KEY = "bible-office-body"
DAY = "lectionary/2026-11-26"
EVENING_RITE = f"{DAY}?office=evening&rite=1"


def _open(page, path):
    page.goto(f"{BASE}/{path}")
    page.wait_for_selector(".lectionary", timeout=20_000)
    page.wait_for_timeout(100)


def _open_rite(page, path):
    _open(page, path)
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)


def _tabs(page):
    return page.eval_on_selector_all("#lect-tabs-slot .lect-tab", "els => els.map(a => a.getAttribute('href'))")


def _here(page):
    return page.evaluate("() => location.pathname + location.search")


def _rite_sections(page):
    return page.eval_on_selector_all(".rite-section > .rite-head > .rite-h", "els => els.map(e => e.textContent)")


def _rite_head_refs(page):
    """장절을 적은 소제목 줄의 [소제목, 장절], 차례대로."""
    return page.eval_on_selector_all(
        ".rite-section > .rite-head", "els => els.filter(h => h.querySelector('.lect-ref'))"
        ".map(h => [h.querySelector('.rite-h').textContent, h.querySelector('.lect-ref').textContent])")


def _switch(scope, on):
    """설정 「전례/예식문 보기」 스위치를 `on`으로 둔다(ADR-086 §1). 「감사성찬례」와 「성무일과」 두 줄은 2026-12-16에 이 스위치 하나가 되었다."""
    switch = scope.get_by_role("switch", name="전례/예식문 보기")
    if switch.is_checked() != on:
        switch.click()   # 전례독서 화면 위의 팝오버는 다시 그리며 닫히므로 누른 뒤의 상태는 읽지 않는다


def _set_body(page, body):
    page.evaluate(f"() => localStorage.setItem('{OFFICE_BODY_KEY}', '{body}')")


# ── ① 설정과 탭의 링크 ──

def test_setting_row_saves_the_body_and_tab_links_follow_it(mobile_context):
    """설정의 전례독서 섹션에 스위치 「전례/예식문 보기」가 있다(시험 환경은 꺼짐으로 고정, conftest). 켜면 저장하고 알리며, 감사성찬례 탭과
    아침기도, 저녁기도 탭의 링크가 예식문 주소가 된다(ADR-059 §1, ADR-086 §1)."""
    page = mobile_context.new_page()
    _open(page, DAY)
    assert _tabs(page) == [f"/{DAY}", f"/{DAY}?office=morning", f"/{DAY}?office=evening"]
    page.goto(f"{BASE}/settings")
    page.wait_for_selector(".settings-view")
    assert page.get_by_role("switch", name="전례/예식문 보기").is_checked() is False
    page.evaluate(RECORD_ANNOUNCEMENTS)
    _switch(page, True)
    assert page.evaluate(f"() => localStorage.getItem('{OFFICE_BODY_KEY}')") == "rite"
    page.wait_for_function("() => window.__said.includes('전례/예식문 보기 켜기')")
    _open(page, DAY)
    # 켜면 낮기도와 밤기도 탭이 보인다(ADR-068 §1, ADR-071 §1). 주소로 연 감사성찬례 탭의 링크는 그 주소다
    assert _tabs(page) == [f"/{DAY}", f"/{DAY}?office=morning&rite=1", f"/{DAY}?office=midday", f"/{DAY}?office=evening&rite=1",
                           f"/{DAY}?office=compline"]
    press_center(page, "#lect-tabs-slot .lect-tab[href$='office=evening&rite=1']")
    page.wait_for_url(f"{BASE}/{EVENING_RITE}")
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
    # 예식문으로 보던 탭에서는 다른 성무일과 탭도 예식문이고, 감사성찬례 탭은 설정의 형식이다
    assert _tabs(page) == [f"/{DAY}?rite=1", f"/{DAY}?office=morning&rite=1", f"/{DAY}?office=midday", f"/{EVENING_RITE}", f"/{DAY}?office=compline"]


# ── ② 주소가 형식을 정한다 ──

def test_address_decides_the_body_whatever_the_setting(mobile_context):
    """rite=1이 있으면 설정이 「독서만」이어도 예식문이고, 없으면 설정이 「예식문 전체」여도 독서만이다. 링크를 받은 사람이 보낸 사람과 같은 형식으로
    본다(ADR-059 §1, ADR-041 §4)."""
    page = mobile_context.new_page()
    _open_rite(page, EVENING_RITE)
    assert _rite_sections(page)[0] == "시작송가"
    _set_body(page, "rite")
    _open(page, f"{DAY}?office=evening")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    assert page.locator(".rite-section").count() == 0
    assert _here(page) == f"/{DAY}?office=evening"


def test_date_steps_and_drop_calendar_open_the_setting_form(mobile_context):
    """받은 링크로 예식문을 열었어도 ‹ ›, 내려오는 달력의 날짜, 다른 성무일과 탭은 설정의 형식(시험 환경은 「독서만」)으로 간다(ADR-086 §2, ADR-059 §1,
    2026-12-27 전에는 이어 갔다). 「오늘」은 탭과 형식을 시각과 설정으로 고른다(ADR-084 §2). 설정이 「예식문 전체」이면 독서만의 받은 링크에서도
    예식문으로 간다."""
    page = mobile_context.new_page()
    page.clock.set_fixed_time(datetime.datetime(2026, 11, 17, 18))
    _open_rite(page, EVENING_RITE)
    assert page.get_attribute(".lect-datenav-btn[data-focus-key=prev]", "href") == "/lectionary/2026-11-25?office=evening"
    assert _tabs(page)[1] == f"/{DAY}?office=morning"
    press_center(page, "#page-title a.lect-datenav-btn[aria-label='다음날']")
    page.wait_for_url(f"{BASE}/lectionary/2026-11-27?office=evening")
    page.wait_for_selector("#page-title .lect-date time[datetime='2026-11-27']")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    assert page.locator(".rite-section").count() == 0
    page.go_back()
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
    page.locator(".title-view-btn, .cal-title-btn").first.click()
    page.wait_for_selector(".cal-picker a[data-date='2026-11-20']")
    assert page.get_attribute(".cal-picker a[data-date='2026-11-20']", "href") == "/lectionary/2026-11-20?office=evening"
    page.keyboard.press("Escape")
    press_center(page, "#page-title a.lect-today")
    page.wait_for_url(f"{BASE}/lectionary?office=evening")
    page.wait_for_selector("#page-title .lect-date time[datetime='2026-11-17']")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    assert page.locator(".rite-section").count() == 0
    # 설정이 「예식문 전체」이면 독서만으로 연 받은 링크의 ‹ ›, 달력, 다른 탭은 예식문이다
    _set_body(page, "rite")
    _open(page, f"{DAY}?office=evening")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    assert page.locator(".rite-section").count() == 0
    assert page.get_attribute("#page-title a.lect-datenav-btn[aria-label='다음날']", "href") == "/lectionary/2026-11-27?office=evening&rite=1"
    assert _tabs(page)[1] == f"/{DAY}?office=morning&rite=1"
    page.locator(".title-view-btn, .cal-title-btn").first.click()
    page.wait_for_selector(".cal-picker a[data-date='2026-11-20']")
    assert page.get_attribute(".cal-picker a[data-date='2026-11-20']", "href") == "/lectionary/2026-11-20?office=evening&rite=1"


# ── ③ 설정을 바꾸면 ──

def test_tab_opened_by_the_setting_follows_a_changed_setting(mobile_context):
    """설정을 따라 연 탭(독서만)에서 ⓘ의 「설정 열기」로 설정을 「예식문 전체」로 바꾸고 뒤로 오면, 그 탭이 예식문이 되고 주소도 바뀐다(ADR-059 §1)."""
    page = mobile_context.new_page()
    _open(page, f"{DAY}?office=evening")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    press_center(page, ".lect-info-btn")
    press_center(page, ".lect-info-link")
    page.wait_for_url(f"{BASE}/settings")
    _switch(page, True)
    page.go_back()
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
    assert _here(page) == f"/{EVENING_RITE}"
    # 다시 「독서만」으로 바꾸고 뒤로 오면 독서만으로 돌아간다
    page.go_forward()
    page.wait_for_selector(".settings-view")
    _switch(page, False)
    page.go_back()
    page.wait_for_function("() => !document.querySelector('.rite-section') && document.querySelector('.lect-reading .verse')")
    assert _here(page) == f"/{DAY}?office=evening"


def test_rewritten_address_keeps_other_query_parameters(mobile_context):
    """탭이 주소를 고쳐 쓸 때(형식, 본기도 대체안) 이 화면이 쓰지 않는 쿼리는 차례 그대로 남는다. 감사성찬례 탭과 같다."""
    page = mobile_context.new_page()
    _open_rite(page, f"{EVENING_RITE}&utm_source=letter&utm_medium=email")
    assert _here(page) == f"/{EVENING_RITE}&utm_source=letter&utm_medium=email"
    assert _tabs(page)[2] == f"/{EVENING_RITE}&utm_source=letter&utm_medium=email"


def test_received_link_keeps_its_body_when_the_setting_changes(mobile_context):
    """설정과 다른 형식으로 연 주소(받은 링크)는 설정을 바꿔도 그대로다(ADR-059 §1)."""
    page = mobile_context.new_page()
    _open_rite(page, EVENING_RITE)   # 설정은 「독서만」
    page.goto(f"{BASE}/settings")
    page.wait_for_selector(".settings-view")
    _switch(page, True)
    _switch(page, False)
    page.go_back()
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
    assert _here(page) == f"/{EVENING_RITE}"
    # 설정이 그 형식과 같아진 채 다시 그려도 받은 링크는 설정을 따라 연 탭이 되지 않는다. 설정을 다시 바꿔도 그대로다
    page.go_forward()
    page.wait_for_selector(".settings-view")
    _switch(page, True)
    page.go_back()
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
    page.go_forward()
    page.wait_for_selector(".settings-view")
    _switch(page, False)
    page.go_back()
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
    assert _here(page) == f"/{EVENING_RITE}"


def test_settings_link_opens_the_popover_in_place_on_a_large_screen(desktop_context):
    """큰 화면에서 「설정 열기」는 보던 탭을 떠나지 않고 설정 팝오버를 연다. 거기서 형식을 바꾸면 탭이 바로 그 형식으로 다시 그려진다(ADR-059 §2)."""
    page = desktop_context.new_page()
    _open(page, f"{DAY}?office=evening")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    page.click(".lect-info-btn")
    page.click(".lect-info-link")
    pop = page.locator(".settings-popover")
    pop.wait_for(state="visible")
    assert _here(page) == f"/{DAY}?office=evening"
    _switch(pop, True)
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
    assert _here(page) == f"/{EVENING_RITE}"


def test_settings_link_gives_focus_back_to_itself_on_a_large_screen(desktop_context):
    """큰 화면에서 키보드로 「설정 열기」를 눌러 연 팝오버는 첫 컨트롤에 포커스를 두고, Esc로 닫으면 포커스가 그 링크로 돌아간다. 상단 바의
    프로필 단추로 가지 않는다(ADR-092 §3, WCAG 2.4.3)."""
    page = desktop_context.new_page()
    _open(page, f"{DAY}?office=evening")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    page.click(".lect-info-btn")
    page.locator(".lect-info-link").focus()
    page.keyboard.press("Enter")
    page.locator(".settings-popover").wait_for(state="visible")
    assert page.evaluate("() => document.activeElement.getAttribute('aria-label')") == "외경을 구약에 포함"
    page.keyboard.press("Escape")
    page.locator(".settings-popover").wait_for(state="hidden")
    assert page.evaluate("() => document.activeElement.matches('.lect-info-link')")


# ── ④ 예식문의 차례 ──

def test_evening_rite_puts_the_day_into_the_printed_order(mobile_context):
    """2026-11-26 저녁기도: 기도서의 소제목 차례에 그날의 시편 둘(한 편마다 영광송), 서신과 복음(각각 알리는 말), 성모 마리아 송가와 시므온송가,
    연중 34주간의 본기도와 맺음말이 들어간다(ADR-059 §3, §4)."""
    page = mobile_context.new_page()
    _open_rite(page, EVENING_RITE)
    assert _rite_sections(page) == [
        "시작송가", "오늘의 시편", "성서독서", "독서 후 송가", "성서독서", "독서 후 송가",
        "사도신경", "주의 기도", "오늘의 본기도", "평화를 위한 기도", "보호를 구하는 기도", "마침기도",
    ]
    psalms = page.locator(".rite-section").nth(1)
    assert psalms.locator(".lect-psalm").all_inner_texts() == ["시편 134", "시편 135"]
    assert psalms.locator(".lect-gloria").count() == 2
    # 시편 뒤 송영도 인쇄된 대로 ⦿(회중)를 줄 앞에 보이고 스크린 리더에는 「회중:」을 읽힌다(ADR-059 §5, 151, 164쪽)
    assert psalms.locator(".lect-gloria > .rite-mark").all_inner_texts() == ["⦿", "⦿"]
    assert psalms.locator(".lect-gloria > .rite-role").all_text_contents() == ["회중: ", "회중: "]
    # 기호는 첫 행의 가운데 높이에, 그 앞 칸에 선다. 원의 크기는 줄 끝의 ◯와 같다(글꼴에 맡기지 않고 CSS로 그린다)
    facts = psalms.locator(".lect-gloria").first.evaluate("""g => {
      const m = g.querySelector('.rite-mark').getBoundingClientRect(), l = g.querySelector('.lect-gloria-line');
      const lr = l.getBoundingClientRect(), o = g.querySelector('.responsory-mark').getBoundingClientRect();
      return { markMid: m.top + m.height / 2, lineMid: lr.top + parseFloat(getComputedStyle(l).lineHeight) / 2,
               markRight: m.right, lineLeft: lr.left, mark: [m.width, m.height], circle: [o.width, o.height] }; }""")
    assert abs(facts["markMid"] - facts["lineMid"]) < 2 and facts["markRight"] <= facts["lineLeft"] + 1, facts
    assert facts["mark"] == facts["circle"], facts
    # 오늘의 시편과 성서독서는 소제목 줄에 그날의 장절을, 독서 후 송가는 송가의 이름과 인쇄된 출처를 적는다. 독서는 표의 표기대로 줄인 이름이고,
    # 본문 위의 장절 줄과 송가의 제목 줄은 없다(ADR-059 §5, 사용자 결정 2026-12-01)
    assert _rite_head_refs(page) == [
        ["오늘의 시편", "시편 134, 135"], ["성서독서", "에페 1:15-23"], ["독서 후 송가", "성모 마리아 송가 루가 1:46-55"],
        ["성서독서", "루가 19:11-27"], ["독서 후 송가", "시므온송가 루가 2:29-32"],
    ]
    assert page.locator(".rite-section .lect-reading .lect-ref").count() == 0
    # 장절은 감사성찬례 탭의 「제1독서  이사 2:1-5」처럼 소제목과 한 줄에 서고, 작은 회색 글씨다
    head = psalms.locator(".rite-head").evaluate("""h => {
      const t = h.querySelector('.rite-h').getBoundingClientRect(), r = h.querySelector('.lect-ref').getBoundingClientRect();
      return { sameLine: r.top < t.bottom && t.top < r.bottom, after: r.left > t.right,
               smaller: parseFloat(getComputedStyle(h.querySelector('.lect-ref')).fontSize) < parseFloat(getComputedStyle(h.querySelector('.rite-h')).fontSize) }; }""")
    assert head == {"sameLine": True, "after": True, "smaller": True}, head
    # 송가의 출처는 이름보다 옅은 글씨다(예전 제목 줄의 `.rite-source`와 같다)
    shades = page.eval_on_selector_all(".rite-head .lect-ref:has(.rite-source)", """els => els.map(r =>
      [getComputedStyle(r).color, getComputedStyle(r.querySelector('.rite-source')).color])""")
    assert len(shades) == 2 and all(name != source for name, source in shades), shades
    leads = page.eval_on_selector_all(".rite-line .rite-row", "els => els.map(e => e.textContent).filter(t => /독서는/.test(t))")
    assert leads == ["1독서는 에페소인들에게 보낸 편지의 말씀입니다.", "2독서는 루가의 복음서의 말씀입니다."]
    titles = page.eval_on_selector_all(".rite-title", "els => els.map(e => e.firstChild.textContent)")
    assert titles == ["은혜로운 빛이여"]
    assert page.locator(".rite-section .lect-reading[data-canticle] .verse").count() > 0
    collect = page.locator(".rite-section .lect-collects")
    assert collect.locator(".lect-collect-text").inner_text().startswith("주 하느님, 비오니, 우리의 마음을 일깨우시어")
    assert collect.locator(".lect-ending").inner_text().startswith("성부와 성령과 함께 한 분 하느님이신")
    # 안내는 붉은 글자이고, 기호는 스크린 리더에 숨기고 누구의 말인지를 읽힌다(§5)
    assert page.eval_on_selector(".rite-rubric", "e => getComputedStyle(e).color") == "rgb(163, 64, 44)"
    # 안내는 경어체이고, 송영이 시편마다 붙어 가리키는 「아래」가 없는 안내와 독서 뒤에 하는 말 앞의 안내는 싣지 않는다(§3, §5)
    rubrics = page.eval_on_selector_all(".rite-rubric", "els => els.map(e => e.textContent)")
    assert rubrics and all(t.endswith("니다.") for t in rubrics), rubrics
    assert not any("성시 끝마다" in t or "독서자는 말" in t or t.startswith("성서독서는") for t in rubrics), rubrics
    first = page.locator(".rite-line").first
    assert first.locator(".rite-mark").get_attribute("aria-hidden") == "true"
    assert first.locator(".sr-only").text_content() == "인도자: "
    # 인쇄된 행의 ◯(송가 뒤의 송영, 시므온송가의 후렴)는 전례시편과 같은 표지다. 절 번호 색이고 스크린 리더에 숨기며, 앞 낱말과 한 줄에
    # 둔다(ADR-053 §2). 데이터는 ◯를 글자로 적는다
    marks = page.eval_on_selector_all(".rite-row", """els => els.filter(e => e.textContent.includes('◯')).map(e =>
      [...e.childNodes].some(n => n.nodeType === 3 && n.data.includes('◯')) ? 'raw'
        : e.querySelector('.responsory-hold > .responsory-mark[aria-hidden=true]') ? 'held' : 'loose')""")
    assert marks == ["held"] * 4, marks


RITE_TEXT_EDGES = r"""() => {
  const firstLetter = (el) => {
    const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); let n;
    while ((n = w.nextNode())) {
      if (n.parentElement.closest('.verse-num, .versicle-mark, .responsory-mark, .rite-mark, .sr-only, .lect-bracket, .hanging-quote')) continue;
      const i = [...n.data].findIndex((c) => c.trim() && c !== '\u2060'); if (i < 0) continue;
      const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); return r.getBoundingClientRect(); }
    return null; };
  const rite = firstLetter(document.querySelector('.rite-line .rite-text')).left;
  const em = parseFloat(getComputedStyle(document.querySelector('.rite-section .chapter-text')).fontSize);
  const rows = [...document.querySelectorAll('.rite-section .lect-reading .verse.verse-poetry')].map((v) => {
    const num = v.querySelector('.verse-num');
    const lefts = new Map();
    const w = document.createTreeWalker(v, NodeFilter.SHOW_TEXT); let n;
    while ((n = w.nextNode())) {
      if (n.parentElement.closest('.verse-num, .versicle-mark, .pilcrow, .responsory-mark, .sr-only, .hanging-quote, .lect-bracket')) continue;
      for (let i = 0; i < n.data.length; i++) {
        if (!n.data[i].trim() || n.data[i] === '\u2060') continue;
        const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); const b = r.getBoundingClientRect();
        const y = Math.round(b.top / 6); if (!lefts.has(y)) lefts.set(y, b.left); } }
    let digitsRight = null;
    if (num) { const cs = getComputedStyle(num); const c = document.createElement('canvas').getContext('2d');
      c.font = `${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`; digitsRight = num.getBoundingClientRect().left + c.measureText(num.dataset.v).width; }
    return { n: num ? num.dataset.v : null, starts: [...lefts.values()], digitsRight };
  });
  const prose = (sel) => { const el = document.querySelector(sel); const b = el && firstLetter(el); return b ? b.left : null; };
  return { rite, em, rows, collect: prose('.rite-section .lect-collect-text'), ending: prose('.rite-section .lect-ending'),
    overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth };
}"""


def test_psalm_and_canticle_text_starts_where_the_rite_lines_start(browser):
    """예식문 안의 시편과 송가 본문은 인도자와 회중의 단락과 같은 자리에서 시작한다. 둘 다 행의 첫 줄을 반 글자 들여 쓰고, 화면 끝에서
    넘어간 줄은 앞 칸 바로 뒤에서 시작한다(장 화면의 운문과 같다, ADR-054). 본기도와 끝맺는 말의 첫 글자도 같은 자리다. 절 번호는 기호와 같은 앞 칸에 서고 세 자리 번호(시편
    119:100-120)도 본문과 겹치지 않는다. 폭 320px에 글자 24px에서도 같다(사용자 요청과 결정 2026-11-30)."""
    for width, font in ((390, 18), (320, 24)):
        ctx = browser.new_context(viewport={"width": width, "height": 844}, is_mobile=True, has_touch=True)
        ctx.add_init_script(f"try {{ localStorage.setItem('bible-font-size', '{font}') }} catch (e) {{}}")
        try:
            page = ctx.new_page()
            _open_rite(page, "lectionary/2027-03-03?office=morning&rite=1")   # 사순 3주 수요일 아침: 시편 119:97-120
            facts = page.evaluate(RITE_TEXT_EDGES)
            assert not facts["overflow"], (width, font)
            assert len(facts["rows"]) > 20
            for row in facts["rows"]:
                # 행 머리의 따옴표는 앞 칸으로 내밀어 그 뒤 글자가 이 자리에 온다(글꼴의 폭 차이로 2px까지)
                assert abs(row["starts"][0] - facts["rite"]) < 2, (width, font, row)
                for x in row["starts"][1:]:
                    assert abs(x - (facts["rite"] - 0.5 * facts["em"])) < 1, (width, font, row)
                if row["n"]:
                    assert row["digitsRight"] < row["starts"][0] - 2, (width, font, row)
            assert any(r["n"] and len(r["n"]) == 3 for r in facts["rows"]), "세 자리 절 번호가 있는 날이다"
            assert any(len(r["starts"]) > 1 for r in facts["rows"]), "넘어간 줄이 있다"
            # 본기도와 끝맺는 말도 첫 글자가 같은 자리다(ADR-059 §5)
            for key in ("collect", "ending"):
                assert facts[key] is not None and abs(facts[key] - facts["rite"]) < 1, (width, font, key, facts[key], facts["rite"])
            # 예식문의 단락도 넘어간 줄은 앞 칸 바로 뒤다
            # A block's getClientRects() is its one box, so the lines are read from a range over its contents
            row = page.evaluate("""() => {
              const linesOf = (r) => { const lefts = new Map(); const w = document.createTreeWalker(r, NodeFilter.SHOW_TEXT); let n;
                while ((n = w.nextNode())) { if (n.parentElement.closest('.responsory-mark')) continue;
                  const g = document.createRange(); g.selectNodeContents(n);
                  for (const b of g.getClientRects()) { if (!b.width) continue; const y = Math.round(b.top / 6);
                    if (!lefts.has(y) || b.left < lefts.get(y)) lefts.set(y, b.left); } }
                return [...lefts.entries()].sort((a, b) => a[0] - b[0]).map((e) => e[1]); };
              for (const t of document.querySelectorAll('.rite-section .rite-line .rite-row')) {
                const lines = linesOf(t); if (lines.length < 2) continue;
                const box = t.closest('.rite-text').getBoundingClientRect();
                return { first: lines[0] - box.left, next: lines[1] - box.left }; }
              return null; }""")
            assert row, (width, font, "넘어간 예식문 단락이 있다")
            assert abs(row["first"] - 0.5 * facts["em"]) < 1 and abs(row["next"]) < 1, (width, font, row)
        finally:
            ctx.close()


def test_responsory_lines_are_spaced_like_psalm_lines(mobile_context):
    """인도자와 회중의 단락(시작송가의 계응 등)은 시편의 행과 같은 간격이다. 시편의 절 사이처럼 단락 사이를 따로 띄우지 않는다
    (사용자 요청 2026-11-30, ADR-059 §5)."""
    page = mobile_context.new_page()
    _open_rite(page, f"{DAY}?office=morning&rite=1")
    facts = page.evaluate("""() => {
      const opening = document.querySelector('.rite-section');
      const tops = [...opening.querySelectorAll(':scope > .rite-line')].slice(0, 6).map((e) => e.getBoundingClientRect().top);
      const verses = [...opening.querySelectorAll('.verse.verse-poetry')].slice(0, 2).map((e) => e.getBoundingClientRect());
      return { gaps: tops.slice(1).map((t, i) => t - tops[i]), verseGap: verses[1].top - verses[0].bottom,
               lh: parseFloat(getComputedStyle(opening.querySelector('.verse.verse-poetry')).lineHeight),
               em: parseFloat(getComputedStyle(opening.querySelector(':scope > .rite-line')).fontSize) };
    }""")
    # 다섯째 줄은 끝 송영의 첫 줄(「○ 영광이 성부와 성자와 성령께」)이라 앞을 1.2em 띄운다(`test_doxology_is_always_set_apart`)
    assert len(facts["gaps"]) == 5, facts
    assert all(abs(g - facts["lh"] - (facts["em"] * 1.2 if i == 3 else 0)) < 1 for i, g in enumerate(facts["gaps"])), facts
    assert abs(facts["verseGap"]) < 1, facts
    # 단락 뒤의 안내는 위를 16px 띄운다. 사도신경 뒤의 「여기서 특별한 의향의 기도를…」(사용자 요청 2026-11-30)
    gap = page.evaluate("""() => {
      const creed = [...document.querySelectorAll('.rite-section')].find((s) => s.querySelector('.rite-h').textContent === '사도신경');
      const rubric = creed.querySelector('.rite-line + .rite-rubric');
      return rubric.getBoundingClientRect().top - rubric.previousElementSibling.getBoundingClientRect().bottom;
    }""")
    assert abs(gap - 16) < 1, gap


def test_doxology_is_always_set_apart(mobile_context):
    """끝 송영(「영광이 성부와 성자와 성령께」로 시작하는 줄)은 어디에 있든 앞을 1.2em 띄운다. 오늘의 시편 뒤의 송영과 같은 간격이다
    (사용자 요청 2026-12-04, ADR-059 §5). 시작송가의 계응 뒤, 초대 시편과 송가의 본문 뒤, 절로 인쇄된 부활송가 뒤, 밤기도의 시편과
    시므온송가 뒤가 모두 같다."""
    page = mobile_context.new_page()
    line, song, psalm, verses = "rite-line", "lect-section lect-reading", "chapter-text", "rite-verses chapter-text"
    # [주소, 끝 송영마다 그 앞에 있는 것]. 계응의 단락, 전례시편이나 송가에서 읽은 본문, 오늘의 시편 한 편, 절로 인쇄된 부활송가(2026-04-20은 부활절기)
    for path, places in ((f"{DAY}?office=morning&rite=1", [line, song, psalm, psalm, psalm, song]),
                         (EVENING_RITE, [line, psalm, psalm, song, song]),
                         (f"{DAY}?office=compline", [line, song, song]),
                         ("lectionary/2026-04-20?office=morning&rite=1", [line, verses, psalm, song])):
        _open_rite(page, path)
        found = page.evaluate("""() => {
          const starts = (e) => (e.querySelector('.rite-row, .lect-gloria-line')?.textContent || '').startsWith('영광이 성부와 성자와 성령께');
          return [...document.querySelectorAll('.rite-section .rite-line, .rite-section .lect-gloria')].filter(starts).map((e) => {
            const before = e.previousElementSibling;
            return { after: before ? before.className : null, em: parseFloat(getComputedStyle(e).fontSize),
                     gap: before ? e.getBoundingClientRect().top - before.getBoundingClientRect().bottom : null };
          });
        }""")
        assert [f["after"] for f in found] == places, (path, found)
        assert all(abs(f["gap"] - 1.2 * f["em"]) < 1 for f in found), (path, found)


def test_collect_like_prayers_run_as_one_paragraph(mobile_context):
    """은혜를 구하는 기도, 선교를 위한 기도(아침)와 평화를 위한 기도, 보호를 구하는 기도(저녁)는 인쇄된 행을 이어 한 문단으로 보인다.
    마침기도는 인쇄된 행대로다(ADR-059 §5, 사용자 결정 2026-11-30)."""
    page = mobile_context.new_page()
    rows = """(titles) => titles.map((t) => {
      const sec = [...document.querySelectorAll('.rite-section')].find((s) => s.querySelector('.rite-h').textContent === t);
      return sec.querySelector('.rite-line').querySelectorAll('.rite-row').length; })"""
    _open_rite(page, f"{DAY}?office=morning&rite=1")
    assert page.evaluate(rows, ["은혜를 구하는 기도", "선교를 위한 기도", "마침기도"]) == [1, 1, 12]
    _open_rite(page, EVENING_RITE)
    assert page.evaluate(rows, ["평화를 위한 기도", "보호를 구하는 기도", "마침기도"]) == [1, 1, 6]


def test_easter_morning_uses_the_easter_canticle_instead_of_the_invitatory(mobile_context):
    """부활주일부터 성령강림주일까지 아침기도는 초대 시편 둘 대신 부활송가이고 칩이 없다. 받은 주소의 `invitatory`는 주소에서 뺀다.
    그 밖에는 시편 95편과 100편의 제목 칩을 두고 고른 하나만 싣는다. 처음에는 95편이다(ADR-059 §3)."""
    page = mobile_context.new_page()
    _open_rite(page, "lectionary/2026-04-20?office=morning&rite=1&invitatory=2")
    opening = page.locator(".rite-section").first
    assert opening.locator(".rite-title").first.evaluate("e => e.firstChild.textContent") == "부활송가"
    assert opening.locator(".rite-verses .rite-line").count() == 8
    assert opening.locator(".rite-choice").count() == 0
    assert _here(page) == "/lectionary/2026-04-20?office=morning&rite=1"
    _open_rite(page, f"{DAY}?office=morning&rite=1")
    opening = page.locator(".rite-section").first
    assert opening.locator(".rite-choice .lect-collect-num-mark").all_text_contents() == ["시편 95:1-7", "시편 100편"]
    assert opening.locator(".rite-choice .lect-collect-num.active").get_attribute("aria-label") == "시편 95:1-7"
    assert opening.locator(".rite-choice").get_attribute("aria-label") == "초대 시편"
    # 칩의 글자는 본문 사이에 있어도 소제목과 같은 산세리프다(사용자 요청 2026-11-30)
    fonts = page.evaluate("""() => [getComputedStyle(document.querySelector('.rite-choice .lect-collect-num-mark')).fontFamily,
                                     getComputedStyle(document.querySelector('.rite-h')).fontFamily]""")
    assert fonts[0] == fonts[1] and fonts[0].endswith("sans-serif"), fonts
    # 칩이 시편의 이름을 보이므로 제목 줄은 없고, 고른 하나의 본문만 있다
    assert opening.locator(".rite-title").count() == 0
    assert opening.locator("article[data-chapter]").evaluate_all("els => els.map(e => e.dataset.chapter)") == ["95"]


def test_invitatory_chip_switches_the_psalm_in_place(mobile_context):
    """초대 시편 칩을 누르면 주소에 고른 차례가 적히고 보던 자리에서 본문만 바뀐다. 포커스는 누른 칩에 남는다. 고른 시편은 기억하지 않아
    날짜 이동의 링크에는 적히지 않는다(ADR-059 §3)."""
    page = mobile_context.new_page()
    here = f"/{DAY}?office=morning&rite=1"
    _open_rite(page, here[1:])
    chips = page.locator(".rite-choice .lect-collect-num")
    assert chips.evaluate_all("els => els.map(a => a.getAttribute('href'))") == [here, f"{here}&invitatory=2"]
    # 칩이 화면 가운데쯤 오게 내려 둔다(맨 위면 「보던 자리」를 가릴 수 없다). 페이지가 부드럽게 스크롤하므로 바로 옮긴다
    page.evaluate("""() => scrollTo({ top: scrollY + document.querySelector('.rite-choice').getBoundingClientRect().top - 300,
                                       behavior: 'instant' })""")
    before = page.evaluate("() => scrollY")
    assert before > 0
    chips.nth(1).click()
    page.wait_for_url(f"{BASE}{here}&invitatory=2")
    page.wait_for_function("() => document.querySelector('.rite-section article[data-chapter]')?.dataset.chapter === '100'")
    active = page.locator(".rite-choice .lect-collect-num.active")
    assert active.get_attribute("aria-label") == "시편 100편"
    assert active.get_attribute("aria-current") == "page"
    assert abs(page.evaluate("() => scrollY") - before) < 2
    assert page.evaluate("() => document.activeElement && document.activeElement.dataset.focusKey") == "invitatory:2"
    assert "invitatory" not in page.get_attribute(".lect-datenav-btn[data-focus-key=next]", "href")


def test_invitatory_chip_shows_the_other_psalm_after_going_offline(mobile_context):
    """아침 예식문을 연 뒤 연결이 끊겨도 다른 초대 시편의 칩을 누르면 그 본문이 보인다. 고르지 않은 초대 시편의 장도 예식문을 열 때
    받아 둔다(ADR-059 §3). 칩으로 하나만 싣기 전에는 두 시편을 모두 실어 두 장을 받았다."""
    page = mobile_context.new_page()
    _open_rite(page, f"{DAY}?office=morning&rite=1")
    mobile_context.set_offline(True)
    try:
        page.locator(".rite-choice .lect-collect-num").nth(1).click()
        page.wait_for_selector(".rite-choice .lect-collect-num.active[aria-label='시편 100편']", timeout=20_000)
        opening = page.locator(".rite-section").first
        assert opening.locator(".lect-missing").count() == 0
        assert opening.locator("article[data-chapter]").evaluate_all("els => els.map(e => e.dataset.chapter)") == ["100"]
    finally:
        mobile_context.set_offline(False)


def test_invitatory_and_collect_choices_keep_each_other(mobile_context):
    """초대 시편과 본기도 대체안의 주소는 서로 고른 것을 이어 간다. 주소의 차례는 `invitatory` 다음 `collect`다(ADR-059 §3, §4)."""
    page = mobile_context.new_page()
    here = "/lectionary/2026-12-24?office=morning&rite=1"
    _open_rite(page, f"{here[1:]}&invitatory=2")
    collect_hrefs = ".rite-section .lect-collects .lect-collect-num"
    assert page.eval_on_selector_all(collect_hrefs, "els => els.map(a => a.getAttribute('href'))") == [f"{here}&invitatory=2", f"{here}&invitatory=2&collect=2"]
    page.locator(f"{collect_hrefs}[href$='collect=2']").click()
    page.wait_for_url(f"{BASE}{here}&invitatory=2&collect=2")
    page.wait_for_selector(f"{collect_hrefs}.active[href$='collect=2']")
    assert page.eval_on_selector_all(".rite-choice .lect-collect-num", "els => els.map(a => a.getAttribute('href'))") == [f"{here}&collect=2", f"{here}&invitatory=2&collect=2"]
    assert page.get_attribute(".rite-choice .lect-collect-num.active", "aria-label") == "시편 100편"


def test_eve_evening_prays_the_collect_of_the_next_feast(mobile_context):
    """전야의 줄을 쓰는 저녁(2026-02-01, 주의 봉헌 전야)은 다음 날 축일의 본기도다(ADR-059 §4, 사용자 결정 2026-11-30)."""
    page = mobile_context.new_page()
    _open_rite(page, "lectionary/2026-02-01?office=evening&rite=1")
    assert page.inner_text(".lect-day-note") == "주의 봉헌 전야"
    assert "성전에 봉헌되셨나이다" in page.inner_text(".rite-section .lect-collect-text")


def test_christmas_offices_pray_the_collect_of_their_eucharist(mobile_context):
    """12월 25일은 한 축일에 감사성찬례가 셋이라, 기도마다 정한 감사성찬례의 본기도를 쓴다. 아침기도는 성탄 새벽이고, 낮기도의 「오늘」과
    저녁기도는 성탄 낮이다. 12월 24일 저녁(성탄 전일의 줄)은 다음 날 지정 전례일인 성탄 낮이고 성탄 밤이 아니다(사용자 결정 2026-12-25). 다른 날의 아침기도는 그날 지정 전례일의
    본기도 그대로다(ADR-059 §4, ADR-083 §4, 사용자 결정 2026-12-25). 본기도의 글은 감사성찬례 탭의 것과 비교한다."""
    page = mobile_context.new_page()

    def eucharist(path):
        _open(page, path)
        page.wait_for_selector(".lect-collect-text", timeout=20_000)
        return page.inner_text(".lect-collect-text")

    def office(path):
        _open(page, path)
        page.wait_for_selector(".rite-section .lect-collect-text", timeout=20_000)
        return page.inner_text(".rite-section .lect-collect-text")

    dawn = eucharist("lectionary/2026-12-25?obs=d1225-%EC%84%B1%ED%83%84-%EC%83%88%EB%B2%BD")
    day = eucharist("lectionary/2026-12-25?obs=d1225-%EC%84%B1%ED%83%84-%EB%82%AE")
    night = eucharist("lectionary/2026-12-25?obs=d1225-%EC%84%B1%ED%83%84-%EB%B0%A4")
    assert len({dawn, day, night}) == 3
    assert office("lectionary/2026-12-25?office=morning&rite=1") == dawn
    assert office("lectionary/2026-12-25?office=evening&rite=1") == day
    assert office("lectionary/2026-12-25?office=midday&prayer=4") == day
    assert office("lectionary/2026-12-24?office=evening&rite=1") == day   # 성탄 전일의 저녁은 그대로 성탄 낮이고 성탄 밤이 아니다
    # 다른 날은 그날 지정 전례일의 본기도다: 평일, 주일
    for date in ("2026-11-26", "2026-11-29"):
        assert office(f"lectionary/{date}?office=morning&rite=1") == eucharist(f"lectionary/{date}"), date


def test_three_morning_readings_and_collect_alternatives(mobile_context):
    """아침에 독서가 셋인 날(12월 24일)은 구약, 송가, 서신, 송가, 복음이다. 본기도 대체안의 번호는 이 탭의 주소로 간다(ADR-059 §3, §4)."""
    page = mobile_context.new_page()
    _open_rite(page, "lectionary/2026-12-24?office=morning&rite=1")
    order = page.eval_on_selector_all(
        ".rite-section > .rite-head > .rite-h", "els => els.map(e => e.textContent).filter(t => t === '성서독서' || t === '독서 후 송가')")
    assert order == ["성서독서", "독서 후 송가", "성서독서", "독서 후 송가", "성서독서"]
    nums = page.eval_on_selector_all(".rite-section .lect-collects .lect-collect-num", "els => els.map(a => a.getAttribute('href'))")
    assert nums == ["/lectionary/2026-12-24?office=morning&rite=1", "/lectionary/2026-12-24?office=morning&rite=1&collect=2"]
    first = page.inner_text(".rite-section .lect-collect-text")
    page.locator(".rite-section .lect-collects .lect-collect-num[href$='collect=2']").click()
    page.wait_for_url(f"{BASE}/lectionary/2026-12-24?office=morning&rite=1&collect=2")
    page.wait_for_function("(t) => document.querySelector('.rite-section .lect-collect-text')?.textContent !== t", arg=first)
    assert page.get_attribute(".rite-section .lect-collects .lect-collect-num.active", "href").endswith("collect=2")
    # 고른 탭은 이 화면의 주소다. 다시 눌러도 고른 대체안이 그대로다
    assert _tabs(page)[1] == "/lectionary/2026-12-24?office=morning&rite=1&collect=2"


def test_heading_ref_keeps_the_table_abbreviation(mobile_context):
    """소제목 줄의 장절(ADR-059 §5, 사용자 결정 2026-12-01). 독서는 표가 적은 줄인 이름 그대로다. 2027-12-20 아침의 「사무상」은 책 목록의
    줄인 이름(「1사무」)과 달라도 표의 표기대로 적는다. 독서를 알리는 말은 책의 온 이름이다(「사무엘상」)."""
    page = mobile_context.new_page()
    _open_rite(page, "lectionary/2027-12-20?office=morning&rite=1")
    assert _rite_head_refs(page) == [["오늘의 시편", "시편 66, 67"], ["성서독서", "사무상 2:1-10"], ["독서 후 송가", "즈가리야송가 루가 1:68-79"]]
    leads = page.eval_on_selector_all(".rite-line .rite-row", "els => els.map(e => e.textContent).filter(t => /독서는/.test(t))")
    assert leads == ["1독서는 사무엘상의 말씀입니다."], leads


def test_alternatives_are_picked_with_chips_under_the_heading(mobile_context):
    """「또는」이 있는 칸은 소제목 아래의 칩으로 하나를 고른다(ADR-059 §3, ADR-060 §1, 사용자 결정 2026-12-01). 그 칸의 소제목 줄에는 장절이
    없고, 칩의 글자는 소제목 줄의 장절처럼 표의 표기다. 칩은 독서를 알리는 말 앞에 있다. 칩을 누르면 주소에 고른 차례가 적히고 보던
    자리에서 본문만 바뀐다. 칸마다 따로 고르고, 다른 칩과 본기도 번호의 주소가 고른 것을 이어 간다. 2027-03-28(부활주일) 저녁은 시편과 복음에
    「또는」이 있다."""
    page = mobile_context.new_page()
    here = "/lectionary/2027-03-28?office=evening&rite=1"
    _open_rite(page, here[1:])
    assert _rite_head_refs(page) == [
        ["성서독서", "이사 51:9-11"], ["독서 후 송가", "성모 마리아 송가 루가 1:46-55"], ["독서 후 송가", "시므온송가 루가 2:29-32"],
    ]
    chips = page.eval_on_selector_all(".rite-section > .rite-head + .office-choice", """els => els.map(n => [
      n.previousElementSibling.querySelector('.rite-h').textContent, n.getAttribute('aria-label'),
      [...n.querySelectorAll('.lect-collect-num')].map(a => [a.textContent, a.getAttribute('href')])])""")
    assert chips == [
        ["오늘의 시편", "성시", [["시편 113, 114", here], ["시편 118", f"{here}&psalm=2"]]],
        ["성서독서", "복음", [["루가 24:13-35", here], ["요한 20:19-23", f"{here}&gospel=2"]]],
    ], chips
    gospel = page.locator(".rite-section").filter(has=page.locator(".office-choice[aria-label='복음']"))
    assert gospel.locator(".office-choice + .rite-line .rite-row").inner_text() == "2독서는 루가의 복음서의 말씀입니다."
    # 고른 하나만 싣는다: 「또는」이 있는 칸마다 본문 구역이 하나다(송가 본문도 `psalm` 구역이라 칩이 있는 소제목 안에서 센다)
    assert page.locator(".rite-section:has(> .office-choice) .lect-reading").count() == 2
    assert gospel.locator(".lect-reading[data-slot='gospel']").count() == 1
    assert page.locator(".rite-section .lect-reading .lect-ref").count() == 0
    # 복음의 칩이 화면 가운데쯤 오게 내려 두고 누른다
    page.evaluate("""() => scrollTo({ top: scrollY + document.querySelector('.office-choice[aria-label=복음]').getBoundingClientRect().top - 300,
                                       behavior: 'instant' })""")
    before = page.evaluate("() => scrollY")
    assert before > 0
    gospel.locator(".lect-collect-num").nth(1).click()
    page.wait_for_url(f"{BASE}{here}&gospel=2")
    page.wait_for_function("""() => [...document.querySelectorAll('.rite-line .rite-row')].some((r) => r.textContent === '2독서는 요한의 복음서의 말씀입니다.')""")
    assert abs(page.evaluate("() => scrollY") - before) < 2
    assert page.evaluate("() => document.activeElement && document.activeElement.dataset.focusKey") == "pick-gospel:2"
    # 시편의 칩과 본기도 번호의 주소는 고른 복음을 이어 간다
    assert page.locator(".office-choice[aria-label='성시'] .lect-collect-num").evaluate_all(
        "els => els.map(a => a.getAttribute('href'))") == [f"{here}&gospel=2", f"{here}&psalm=2&gospel=2"]
    collect_links = page.locator(".rite-section .lect-collects .lect-collect-num").evaluate_all("els => els.map(a => a.getAttribute('href'))")
    assert all("gospel=2" in h for h in collect_links), collect_links
    assert "gospel" not in page.get_attribute(".lect-datenav-btn[data-focus-key=next]", "href")


def test_copy_across_psalms_keeps_each_gloria_after_its_psalm(desktop_context):
    """오늘의 시편 둘을 함께 고르면 복사한 글에 시편마다 그 뒤의 영광송이 제자리에 실린다(ADR-059 §3). 인쇄된 단락은 브라우저가 복사하고,
    그 글에도 ◯가 남으며 화면에 없는 「인도자:」, 「회중:」은 실리지 않는다."""
    desktop_context.grant_permissions(["clipboard-read", "clipboard-write"])
    page = desktop_context.new_page()
    _open_rite(page, EVENING_RITE)
    got = page.evaluate("""() => {
      const sec = document.querySelectorAll('.rite-section')[1].querySelector('.lect-reading');
      const first = sec.querySelector('.verse[data-vref]');
      const second = sec.querySelectorAll('article.chapter-text')[1].querySelector('.verse[data-vref]');
      const resp = [...sec.querySelectorAll('.lect-gloria .verse-response')].pop().firstChild;
      const r = document.createRange(); r.setStart(first, 0); r.setEnd(resp, resp.length);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      const dt = new DataTransfer();
      first.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: dt }));
      return { text: dt.getData('text/plain'), second: second.textContent.replace(/[\\u2060\\d]/g, '').trim().slice(0, 5) };
    }""")
    text = got["text"]
    gloria = "영광이 성부와 성자와 성령께 ◯\n처음과 같이 지금도 그리고 영원히, 아멘."
    assert text.count(gloria) == 2, text
    # 시편 134, 영광송, 시편 135, 영광송의 차례이고 출처는 맨 끝이다
    first_gloria, psalm_135, last_gloria = text.index(gloria), text.index(got["second"]), text.rindex(gloria)
    assert first_gloria < psalm_135 < last_gloria, text
    assert text.endswith("(대한성공회 기도서)") and "— 전례시편 134:" in text, text
    # 인쇄된 단락: 시작송가의 인도자와 회중의 두 단락, 송가 뒤의 송영
    for start, end, want in (
        ("l[0]", "l[1]", ["주여, 우리 입을 열어주소서.", "우리가 주님을 찬미하리이다."]),
        ("l.find((p) => p.querySelector('.responsory-mark'))", None,
         ["영광이 성부와 성자와 성령께 ◯", "처음과 같이 지금도 그리고 영원히, 아멘."]),
    ):
        page.evaluate(f"""() => {{
          const l = [...document.querySelectorAll('.rite-line')];
          const r = document.createRange(); r.setStartBefore({start}); r.setEndAfter({end or start});
          const s = getSelection(); s.removeAllRanges(); s.addRange(r);
        }}""")
        page.keyboard.press("Control+c")
        copied = page.evaluate("async () => await navigator.clipboard.readText()").replace(" ", " ")
        assert [line for line in copied.split("\n") if line] == want, copied


# ── ⑤ ⓘ 단추 ──

def test_info_button_opens_and_closes_the_note(mobile_context):
    """두 탭의 머리 오른쪽 끝의 ⓘ는 형식을 설정에서 바꿀 수 있다는 안내를 연다. ⓘ를 다시 누르면 닫히고 포커스는 단추에 남는다. 안내에 ✕는 없다(ADR-059 §2, #1048). 감사성찬례 탭의 ⓘ는
    제목 줄의 예식문 스위치 옆에 있고 그 안내는 test_eucharist_rite.py가 본다(ADR-086 §2)."""
    page = mobile_context.new_page()
    _open(page, DAY)
    page.wait_for_selector(".lect-rite-ctl .lect-info-btn")
    assert page.locator(".lect-info-btn").count() == 1
    for path in (f"{DAY}?office=morning", EVENING_RITE):
        _open(page, path)
        page.wait_for_selector(".lect-info-btn")
        btn = page.locator(".lect-info-btn")
        assert btn.get_attribute("aria-expanded") == "false"
        assert page.locator(".lect-info").is_hidden()
        assert btn.bounding_box()["width"] >= 44 and btn.bounding_box()["height"] >= 44
        press_center(page, ".lect-info-btn")
        assert btn.get_attribute("aria-expanded") == "true"
        # 시험 환경은 설정이 꺼짐이라(conftest) 켜는 방법을 알린다. 감사성찬례 탭과 같은 틀이다(ADR-059 §2, 2026-12-27)
        assert page.inner_text(".lect-info-desc") == (
            "예식문 스위치는 이 날에만 적용됩니다. 늘 예식문으로 보려면 설정의 ‘전례/예식문 보기’를 켜세요. 설정 열기")
        assert page.locator(".lect-info button").count() == 0   # 닫기 단추가 없다(사용자 결정 2026-12-23)
        press_center(page, ".lect-info-btn")
        assert page.locator(".lect-info").is_hidden()
        assert page.evaluate("() => document.activeElement.classList.contains('lect-info-btn')")
        # Esc도 닫는다. 앱 전체의 Esc는 펼친 단추의 aria-expanded만 거두고, 안내는 그 값을 따른다(설정 화면의 ⓘ와 같다, ADR-041 §7)
        press_center(page, ".lect-info-btn")
        page.keyboard.press("Escape")
        page.wait_for_function("() => document.querySelector('.lect-info').hidden")
        assert btn.get_attribute("aria-expanded") == "false"
        assert page.evaluate("() => document.activeElement.classList.contains('lect-info-btn')")


def test_info_note_explains_the_rite_marks_only_for_the_rite(mobile_context):
    """예식문으로 볼 때 ⓘ 안내는 기호의 뜻을 적는다. ○ 인도자, ⦿ ● 회중이고, 기호는 본문과 같은 크기의 원이다. ◯(반절 표시)는 인도자의
    기호와 비슷해 보여 적지 않는다. 독서만 볼 때는 적지 않는다. 스크린 리더는 기호 대신 「인도자」, 「회중」을 들으므로 이 설명은 숨긴다
    (ADR-059 §2, 사용자 결정 2026-11-30)."""
    page = mobile_context.new_page()
    _open_rite(page, f"{DAY}?office=morning&rite=1")
    press_center(page, ".lect-info-btn")
    # 형식 안내와 가는 선으로 나누고, 무엇의 설명인지 알리는 문장 뒤에 기호를 둔다(사용자 결정 2026-11-30)
    legend = page.locator(".lect-info-legend")
    assert legend.get_attribute("aria-hidden") == "true"
    assert legend.locator(".lect-info-legend-lead").inner_text() == "예식문의 줄 앞 기호는 누가 읽는지 알려 줍니다."
    assert legend.evaluate("e => getComputedStyle(e).borderTopWidth") == "1px"
    # 선 위(형식 안내 문단과의 사이)는 16px, 선 아래(이끄는 문장까지)는 12px이다(사용자 요청 2026-11-30)
    gaps = page.evaluate("""() => { const l = document.querySelector('.lect-info-legend');
      const above = l.getBoundingClientRect().top - document.querySelector('.lect-info-desc').getBoundingClientRect().bottom;
      const below = l.querySelector('.lect-info-legend-lead').getBoundingClientRect().top - l.getBoundingClientRect().top - 1;
      return [Math.round(above), Math.round(below)]; }""")
    assert gaps == [16, 12], gaps
    rows = legend.locator(".lect-info-marks li").evaluate_all("""els => els.map(li => [
      [...li.querySelectorAll('.rite-mark, .responsory-mark')].map(m => m.classList.contains('responsory-mark') ? 'big' : m.className.replace(/.*rite-mark--/, '')),
      li.querySelector('.lect-info-mark-name').textContent])""")
    assert rows == [[["ring"], "인도자"], [["dot", "fill"], "회중"]], rows
    sizes = page.evaluate("""() => [document.querySelector('.lect-info-marks .rite-mark--ring'),
      document.querySelector('.rite-line .rite-mark--ring')].map(m => Math.round(m.getBoundingClientRect().width * 10) / 10)""")
    assert sizes[0] == sizes[1], sizes
    _open(page, f"{DAY}?office=morning")
    page.wait_for_selector(".lect-info-btn")
    press_center(page, ".lect-info-btn")
    assert page.locator(".lect-info-desc").is_visible()
    assert page.locator(".lect-info-legend").count() == 0


# ── ⑥ 예식문만 받지 못했을 때 ──

def test_rite_tab_says_so_when_only_the_rite_fails(mobile_context):
    """예식문 데이터만 받지 못하면 그 탭에 받지 못했다고 적고 다시 불러오는 단추를 둔다. 탭 줄은 그대로이고 독서만 보는 탭은 열린다(ADR-059 §3)."""
    page = mobile_context.new_page()
    page.route(RITE_FILE, lambda route: route.abort())
    page.goto(f"{BASE}/{EVENING_RITE}")
    page.wait_for_selector(".lectionary .empty-state", timeout=20_000)
    assert "예식문을 불러오지 못했습니다" in page.inner_text(".lectionary .empty-state")
    assert page.locator(".lectionary .state-action button").count() == 1
    # 화면에 기호가 없으므로 ⓘ 안내는 기호의 뜻을 적지 않는다(ADR-059 §2)
    assert page.locator(".lect-info-legend").count() == 0
    assert len(_tabs(page)) == 3
    page.wait_for_function("() => document.getElementById('a11y-announce').textContent.endsWith('저녁기도 — 예식문을 불러오지 못했습니다')")
    _open(page, f"{DAY}?office=evening")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    # 본기도 대체안과 초대 시편을 고른 주소는 그대로 남아, 「다시 불러오기」가 고른 본기도와 시편으로 돌아온다(ADR-059 §3, §4)
    chosen = "/lectionary/2026-12-24?office=morning&rite=1&invitatory=2&collect=2"
    page.goto(f"{BASE}{chosen}")
    page.wait_for_selector(".lectionary .empty-state", timeout=20_000)
    assert _here(page) == chosen
    page.unroute(RITE_FILE)
    page.click(".lectionary .state-action button")
    page.wait_for_selector(".rite-section .lect-collects .lect-collect-num.active", timeout=20_000)
    assert _here(page) == chosen
    assert page.get_attribute(".rite-section .lect-collects .lect-collect-num.active", "href") == chosen
    assert page.get_attribute(".rite-choice .lect-collect-num.active", "aria-label") == "시편 100편"


def test_old_rite_file_without_fill_slots_counts_as_not_loaded(mobile_context):
    """그날의 것을 넣는 자리(`fill`)가 없는 옛 예식문 데이터는 받지 못한 것으로 둔다. 시편과 독서를 넣을 수 없다(ADR-059 §3)."""
    page = mobile_context.new_page()
    page.route(RITE_FILE, lambda route: route.fulfill(status=200, content_type="application/json", body=json.dumps({"offices": []})))
    page.goto(f"{BASE}/{EVENING_RITE}")
    page.wait_for_selector(".lectionary .empty-state", timeout=20_000)
    assert "예식문을 불러오지 못했습니다" in page.inner_text(".lectionary .empty-state")


# ── ⑦ 요일별 송가(ADR-059 §1, §3) ──

CANTICLES_KEY = "bible-office-canticles"


def _canticles(page):
    """독서 후 송가 자리의 송가 이름, 차례대로. 이름은 소제목 줄에 있다(ADR-059 §5)."""
    return page.eval_on_selector_all(
        ".rite-section > .rite-head", "els => els.filter(h => h.querySelector('.rite-h').textContent === '독서 후 송가')"
        ".map(h => h.querySelector('.lect-ref')?.firstChild?.textContent)")   # 이름 뒤의 출처(span)는 빼고


def test_weekly_canticles_follow_the_schedule(mobile_context):
    """주소에 canticles=1이 있으면 독서 후 송가가 송가 배정표를 따른다. 2026-11-30(월, 사도 성 안드레아)은 주요축일(나)라 월요일 줄이다."""
    page = mobile_context.new_page()
    _open_rite(page, "lectionary/2026-11-30?office=morning&rite=1&canticles=1")
    assert _canticles(page) == ["이사야 첫째 송가", "구원송가"]
    page.wait_for_selector(".rite-section article[data-chapter='9'] .verse", timeout=20_000)
    _open_rite(page, "lectionary/2026-11-30?office=morning&rite=1")
    assert _canticles(page) == ["즈가리야송가", "이사야 첫째 송가"]


def test_received_canticle_link_keeps_its_canticles(mobile_context):
    """받은 링크의 canticles=1은 받는 사람의 설정이 꺼져 있어도 요일별 송가이고, 설정을 켰다 꺼도 그대로다. rite=1 없이 canticles=1만
    있으면 없는 것으로 보고 주소에서 뺀다(ADR-059 §1). 「요일과 절기에 맞춘 송가」 줄은 예식문 전체일 때만 보여 그때 바꾸고 독서만으로 돌아온다."""
    page = mobile_context.new_page()
    here = "/lectionary/2026-11-30?office=morning&rite=1&canticles=1"
    _open_rite(page, here[1:])
    page.goto(f"{BASE}/settings")
    page.wait_for_selector(".settings-view")
    view = page.locator(".settings-view")
    _switch(view, True)
    switch = page.get_by_role("switch", name="요일과 절기에 맞춘 송가")
    switch.click()
    switch.click()
    _switch(view, False)
    page.go_back()
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
    assert _here(page) == here
    assert _canticles(page) == ["이사야 첫째 송가", "구원송가"]
    _open(page, "lectionary/2026-11-30?office=morning&canticles=1")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    assert page.locator(".rite-section").count() == 0
    assert _here(page) == "/lectionary/2026-11-30?office=morning"


def test_tab_opened_by_the_setting_follows_the_canticle_setting(mobile_context):
    """설정이 「예식문 전체」일 때 감사성찬례 탭에서 연 아침기도 탭은, 설정에서 「요일과 절기에 맞춘 송가」를 켜고 뒤로 오면 요일별 송가가 되고 주소에
    canticles=1이 붙는다. 탭의 링크도 그 형식이다(ADR-059 §1)."""
    page = mobile_context.new_page()
    _open(page, DAY)
    _set_body(page, "rite")
    _open(page, DAY)
    press_center(page, "#lect-tabs-slot .lect-tab[href$='office=morning&rite=1']")
    page.wait_for_url(f"{BASE}/{DAY}?office=morning&rite=1")
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
    assert _canticles(page) == ["즈가리야송가"]
    page.goto(f"{BASE}/settings")
    page.wait_for_selector(".settings-view")
    page.get_by_role("switch", name="요일과 절기에 맞춘 송가").click()
    assert page.evaluate(f"() => localStorage.getItem('{CANTICLES_KEY}')") == "weekly"
    page.go_back()
    page.wait_for_function("() => location.search.includes('canticles=1')")
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
    assert _here(page) == f"/{DAY}?office=morning&rite=1&canticles=1"
    # 2026-11-26(목) 아침: 목요일 줄의 모세송가
    assert _canticles(page) == ["모세송가"]
    assert _tabs(page)[3] == f"/{DAY}?office=evening&rite=1&canticles=1"


def test_choices_keep_the_canticles_and_date_steps_open_the_setting_form(mobile_context):
    """요일별 송가로 보던 탭의 초대 시편 칩과 본기도 번호는 canticles=1을 이어 간다(ADR-059 §1). ‹ ›와 내려오는 달력의 날짜는 설정의 형식이다
    (ADR-086 §2, 2026-12-27 전에는 이어 갔다). 설정이 「예식문 전체」이고 「요일과 절기에 맞춘 송가」를 켰으면 그것이 canticles=1이다. 「오늘」은
    시각과 설정으로 고르는 주소다(ADR-084 §2)."""
    page = mobile_context.new_page()
    page.clock.set_fixed_time(datetime.datetime(2026, 11, 17, 12))
    here = "/lectionary/2026-12-24?office=morning&rite=1&canticles=1"
    _open_rite(page, here[1:])
    assert page.get_attribute(".lect-datenav-btn[data-focus-key=next]", "href") == "/lectionary/2026-12-25?office=morning"
    assert page.get_attribute("#page-title a.lect-today", "href") == "/lectionary?office=auto"
    assert page.eval_on_selector_all(".rite-choice .lect-collect-num", "els => els.map(a => a.getAttribute('href'))") == [here, f"{here}&invitatory=2"]
    assert page.eval_on_selector_all(".rite-section .lect-collects .lect-collect-num", "els => els.map(a => a.getAttribute('href'))") == [here, f"{here}&collect=2"]
    page.locator(".title-view-btn, .cal-title-btn").first.click()
    page.wait_for_selector(".cal-picker a[data-date='2026-12-20']")
    assert page.get_attribute(".cal-picker a[data-date='2026-12-20']", "href") == "/lectionary/2026-12-20?office=morning"
    # 설정이 요일별 송가의 예식문이면 날짜 이동과 달력도 canticles=1이다
    _set_body(page, "rite")
    page.evaluate(f"() => localStorage.setItem('{CANTICLES_KEY}', 'weekly')")
    _open_rite(page, "lectionary/2026-12-24?office=morning&rite=1")
    assert page.get_attribute(".lect-datenav-btn[data-focus-key=next]", "href") == "/lectionary/2026-12-25?office=morning&rite=1&canticles=1"
    page.locator(".title-view-btn, .cal-title-btn").first.click()
    page.wait_for_selector(".cal-picker a[data-date='2026-12-20']")
    assert page.get_attribute(".cal-picker a[data-date='2026-12-20']", "href") == "/lectionary/2026-12-20?office=morning&rite=1&canticles=1"


def test_popover_canticles_toggle_redraws_the_rite_in_place(desktop_context):
    """큰 화면에서 설정을 따라 연 아침기도 예식문을 보다가 팝오버에서 「요일과 절기에 맞춘 송가」를 켜면, 주소에 canticles=1이 붙고 보던 자리에서 다시
    그린다(ADR-059 §1). 「성무일과」를 독서만으로 바꾸면 본문이 통째로 바뀌어 맨 위부터다."""
    page = desktop_context.new_page()
    _open(page, DAY)
    _set_body(page, "rite")
    _open(page, DAY)
    press_center(page, "#lect-tabs-slot .lect-tab[href$='office=morning&rite=1']")
    page.wait_for_url(f"{BASE}/{DAY}?office=morning&rite=1")
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
    page.evaluate(RECORD_ANNOUNCEMENTS)
    page.evaluate("() => scrollTo({ top: 400, behavior: 'instant' })")
    page.wait_for_function("() => Math.abs(scrollY - 400) < 1")
    open_settings(page).get_by_role("switch", name="요일과 절기에 맞춘 송가").click()
    # 다시 그린 뒤에 알린다(settings-ui.js `redrawThenAnnounce`). 스크롤은 그 전에 제자리로 돌아와 있다
    page.wait_for_function("() => window.__said.includes('요일과 절기에 맞춘 송가 켜기')")
    assert _here(page) == f"/{DAY}?office=morning&rite=1&canticles=1"
    assert abs(page.evaluate("() => scrollY") - 400) <= 2
    _switch(open_settings(page), False)
    page.wait_for_function("() => window.__said.includes('전례/예식문 보기 끄기')")
    assert _here(page) == f"/{DAY}?office=morning"
    assert page.evaluate("() => scrollY") == 0


def test_eve_evening_and_183_191_canticles_in_the_weekly_rite(mobile_context):
    """전일의 줄을 쓰는 저녁(2026-12-24, 성탄 전일)은 다음 날 대축일의 송가이고(목요일 줄이면 이사야 셋째 송가, 성모 마리아 송가), 183-191쪽
    송가(2027-02-15 월요일 사순절 저녁의 참회송가)는 본문이 실리고 앞의 안내는 싣지 않는다(ADR-059 §3)."""
    page = mobile_context.new_page()
    _open_rite(page, "lectionary/2026-12-24?office=evening&rite=1&canticles=1")
    assert _canticles(page) == ["성모 마리아 송가", "시므온송가"]
    _open_rite(page, "lectionary/2027-02-15?office=evening&rite=1&canticles=1")
    assert _canticles(page) == ["참회송가", "시므온송가"]
    page.wait_for_selector(".rite-section article[data-chapter='7'] .verse", timeout=20_000)
    assert not any(t.startswith("특별히") for t in page.locator(".rite-rubric").all_inner_texts())


# ── ⑧ 그날의 「예식문」 스위치 ──

RITE_SWITCH = "#lect-rite-switch"


def _office_state(page):
    """이 기록이 설정을 따라 연 기록인지(`history.state.officeBody`, ADR-059 §1). 키가 없으면 "missing"이다."""
    return page.evaluate("() => history.state && 'officeBody' in history.state ? history.state.officeBody : 'missing'")


def test_switch_sits_in_the_day_row_like_the_eucharist_tab(mobile_context):
    """아침기도와 저녁기도 탭의 그날 머리 오른쪽 끝에 감사성찬례 탭과 같은 「예식문」 라벨, ⓘ, 스위치가 그 차례로 있다. 스위치의 이름은 「예식문」이고
    role="switch"다. 라벨, ⓘ, 스위치의 누르는 자리는 높이 44px이다. 처음 상태는 주소의 형식이다(ADR-086 §2, 이슈 #1293)."""
    page = mobile_context.new_page()
    for path, on in ((f"{DAY}?office=morning", False), (EVENING_RITE, True)):
        _open(page, path)
        page.wait_for_selector(RITE_SWITCH)
        parts = page.eval_on_selector(".lect-head-row--rite > .lect-rite-ctl", """box => [...box.children].map(c => c.className)""")
        assert parts == ["lect-rite-label", "lect-info-btn", "lect-rite-switch"], parts
        sw = page.get_by_role("switch", name="예식문")
        assert sw.count() == 1 and sw.is_checked() is on, path
        assert page.locator(".lect-head .lect-info-btn").count() == 1
        for sel in (".lect-rite-label", ".lect-rite-ctl .lect-info-btn", ".lect-rite-switch"):
            assert page.locator(sel).bounding_box()["height"] >= 44, (path, sel)


def test_switch_turns_the_rite_on_and_off_for_this_entry(mobile_context):
    """스위치를 켜면 그 탭이 예식문이 되고 주소에 rite=1이 적힌다. 방문 기록은 늘지 않고, 보던 자리에 머물며, 포커스는 새 스위치다. 이 기록은 설정을
    따라 연 기록이 아니다(`officeBody: null`). 열린 ⓘ 안내는 열린 채이고 예식문이면 기호의 뜻을 적는다. Enter로도 끈다. 끄면 예식문에서만 읽는
    값(`invitatory`, `collect`)도 주소에서 빠지고, 「또는」의 칸에서 고른 것과 다른 쿼리는 남는다(ADR-086 §2)."""
    page = mobile_context.new_page()
    _open(page, f"{DAY}?office=morning&utm_source=letter")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    assert _office_state(page) == "readings"   # 설정(독서만)을 따라 연 기록
    length = page.evaluate("() => history.length")
    page.evaluate("() => window.scrollTo(0, 300)")
    page.wait_for_function("() => window.scrollY === 300")
    page.evaluate("() => document.getElementById('lect-rite-switch').focus({ preventScroll: true })")
    page.keyboard.press("Space")
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
    page.wait_for_timeout(300)
    assert _here(page) == f"/{DAY}?office=morning&rite=1&utm_source=letter"
    assert page.evaluate("() => history.length") == length
    assert page.evaluate("() => window.scrollY") == 300
    assert page.evaluate("() => document.activeElement.id") == "lect-rite-switch"
    assert page.is_checked(RITE_SWITCH)
    assert _office_state(page) is None
    # 초대 시편 칩과 본기도 대체안을 고른 뒤 ⓘ를 열고 Enter로 끈다
    press_center(page, ".rite-choice .lect-collect-num >> nth=1")
    page.wait_for_function("() => location.search.includes('invitatory=2')")
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
    _open_rite(page, f"{DAY}?office=morning&rite=1&invitatory=2&collect=2&utm_source=letter")
    page.evaluate("() => window.scrollTo(0, 0)")
    press_center(page, ".lect-info-btn")
    assert page.locator(".lect-info-legend").count() == 1
    page.evaluate("() => document.getElementById('lect-rite-switch').focus({ preventScroll: true })")
    length = page.evaluate("() => history.length")
    page.keyboard.press("Enter")
    page.wait_for_function("() => !document.querySelector('.rite-section') && document.querySelector('.lect-reading .verse')", timeout=20_000)
    assert _here(page) == f"/{DAY}?office=morning&utm_source=letter"
    assert page.evaluate("() => history.length") == length
    assert not page.is_checked(RITE_SWITCH)
    assert page.evaluate("() => document.activeElement.id") == "lect-rite-switch"
    assert page.locator(".lect-info").is_visible()
    assert page.locator(".lect-info-btn").get_attribute("aria-expanded") == "true"
    assert page.locator(".lect-info-legend").count() == 0
    # 받은 링크(설정과 다른 형식)의 기록도 스위치로 바꾼 기록과 같이 null이다
    assert _office_state(page) is None
    # 「또는」의 칸에서 고른 것은 끄고 켜도 남는다
    _open(page, "lectionary/2027-03-28?office=evening&gospel=2")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    press_center(page, ".lect-rite-switch")
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
    assert _here(page) == "/lectionary/2027-03-28?office=evening&rite=1&gospel=2"


def test_switch_turns_on_the_saved_canticles(mobile_context):
    """스위치로 켠 예식문의 송가는 설정 「요일과 절기에 맞춘 송가」에 저장된 값이다. 「전례/예식문 보기」가 꺼져 그 줄이 숨어 있어도 그렇다(PM의
    기본값 2026-12-27, ADR-086 §2). 끄면 canticles=1도 빠진다."""
    page = mobile_context.new_page()
    _open(page, DAY)
    page.evaluate(f"() => localStorage.setItem('{CANTICLES_KEY}', 'weekly')")
    _open(page, f"{DAY}?office=morning")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    press_center(page, ".lect-rite-switch")
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
    assert _here(page) == f"/{DAY}?office=morning&rite=1&canticles=1"
    assert _canticles(page) == ["모세송가"]   # 2026-11-26(목) 아침: 목요일 줄
    press_center(page, ".lect-rite-switch")
    page.wait_for_function("() => !document.querySelector('.rite-section')")
    assert _here(page) == f"/{DAY}?office=morning"


def test_switch_is_for_this_day_and_tab_only(mobile_context):
    """스위치로 켠 예식문에서 ‹ ›, 다른 성무일과 탭, 내려오는 달력의 날짜는 설정의 형식(독서만)이다. 감사성찬례 탭도 설정의 형식이다. 다음 날로 가면
    스위치는 꺼진 채다. 뒤로 가기는 스위치를 되돌리지 않고 스위치로 켠 예식문으로 돌아온다(ADR-086 §2, 사용자 결정 2026-12-27)."""
    page = mobile_context.new_page()
    _open(page, f"{DAY}?office=evening")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    press_center(page, ".lect-rite-switch")
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
    assert _here(page) == f"/{EVENING_RITE}"
    assert page.get_attribute("#page-title a.lect-datenav-btn[aria-label='다음날']", "href") == "/lectionary/2026-11-27?office=evening"
    assert _tabs(page) == [f"/{DAY}", f"/{DAY}?office=morning", f"/{EVENING_RITE}"]
    page.locator(".title-view-btn, .cal-title-btn").first.click()
    page.wait_for_selector(".cal-picker a[data-date='2026-11-20']")
    assert page.get_attribute(".cal-picker a[data-date='2026-11-20']", "href") == "/lectionary/2026-11-20?office=evening"
    page.keyboard.press("Escape")
    press_center(page, "#page-title a.lect-datenav-btn[aria-label='다음날']")
    page.wait_for_url(f"{BASE}/lectionary/2026-11-27?office=evening")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    assert not page.is_checked(RITE_SWITCH)
    page.go_back()
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
    assert _here(page) == f"/{EVENING_RITE}"
    assert page.is_checked(RITE_SWITCH)
    # 아침기도 탭으로 옮기면 설정의 형식이다
    press_center(page, f"#lect-tabs-slot .lect-tab[href='/{DAY}?office=morning']")
    page.wait_for_url(f"{BASE}/{DAY}?office=morning")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    assert not page.is_checked(RITE_SWITCH)


def test_switched_entry_keeps_its_form_when_the_setting_changes(mobile_context):
    """스위치로 바꾼 기록은 설정을 따라 연 기록이 아니어서, 설정을 바꾸고 돌아와도 스위치의 형식 그대로다. 설정을 따라 연 기록은 새 설정을 따른다
    (`followSetting`, ADR-059 §1, ADR-086 §2)."""
    page = mobile_context.new_page()
    _open(page, f"{DAY}?office=evening")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    press_center(page, ".lect-rite-switch")
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
    for on in (True, False):
        page.goto(f"{BASE}/settings")
        page.wait_for_selector(".settings-view")
        _switch(page, on)
        page.go_back()
        page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
        assert _here(page) == f"/{EVENING_RITE}", on
        assert page.is_checked(RITE_SWITCH)
    # 스위치로 끈 기록도 같다. 설정을 「예식문 전체」로 둔 채 독서만으로 끄고, 설정을 끄고 켜도 독서만이다
    _set_body(page, "rite")
    _open_rite(page, f"{DAY}?office=morning&rite=1")
    assert _office_state(page) == "rite"
    press_center(page, ".lect-rite-switch")
    page.wait_for_function("() => !document.querySelector('.rite-section') && document.querySelector('.lect-reading .verse')", timeout=20_000)
    page.goto(f"{BASE}/settings")
    page.wait_for_selector(".settings-view")
    _switch(page, False)
    _switch(page, True)
    page.go_back()
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    assert page.locator(".rite-section").count() == 0
    assert _here(page) == f"/{DAY}?office=morning"


def test_today_does_not_return_to_a_switched_office(mobile_context):
    """「오늘」은 같은 시간대의 읽던 화면으로 돌아가지만(ADR-084 §3), 스위치로 바꾼 화면에는 돌아가지 않고 설정의 형식으로 연다(감사성찬례 탭과
    같다, ADR-086 §2). 설정을 따라 연 화면에는 돌아간다."""
    page = mobile_context.new_page()
    page.clock.set_fixed_time(datetime.datetime(2026, 11, 26, 8))
    _open(page, "lectionary?office=morning")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    press_center(page, ".lect-rite-switch")
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
    assert _here(page) == "/lectionary?office=morning&rite=1"
    press_center(page, "#page-title a.lect-datenav-btn[aria-label='다음날']")
    page.wait_for_url(f"{BASE}/lectionary/2026-11-27?office=morning")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    press_center(page, "#page-title a.lect-today")
    page.wait_for_url(f"{BASE}/lectionary?office=morning")
    page.wait_for_selector("#page-title .lect-date time[datetime='2026-11-26']")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    assert page.locator(".rite-section").count() == 0
    assert not page.is_checked(RITE_SWITCH)
    # 스위치를 켜지 않은(설정을 따라 연) 아침기도는 다음 날에 다녀와도 「오늘」이 같은 주소, 읽던 자리로 돌아간다
    page.evaluate("() => window.scrollTo(0, 600)")
    page.wait_for_function("() => window.scrollY === 600")
    page.wait_for_timeout(300)
    press_center(page, "#page-title a.lect-datenav-btn[aria-label='다음날']")
    page.wait_for_url(f"{BASE}/lectionary/2026-11-27?office=morning")
    page.wait_for_selector("#page-title .lect-date time[datetime='2026-11-27']")
    press_center(page, "#page-title a.lect-today")
    page.wait_for_url(f"{BASE}/lectionary?office=morning")
    page.wait_for_selector("#page-title .lect-date time[datetime='2026-11-26']")
    page.wait_for_function("() => window.scrollY === 600")


def test_midday_and_compline_have_no_switch(mobile_context):
    """낮기도와 밤기도는 늘 예식문이라 스위치가 없고 그날 머리의 오른쪽 끝에 ⓘ만 있다(ADR-086 §2, ADR-071 §1, ADR-068 §1). 그 안내는 예전 글 그대로다. 설정이 켜져 있으면
    아침기도의 ⓘ 안내는 끄는 방법을 알린다."""
    page = mobile_context.new_page()
    _open(page, DAY)
    _set_body(page, "rite")
    for office in ("midday", "compline"):
        _open(page, f"{DAY}?office={office}")
        page.wait_for_selector(".rite-section .lect-reading .verse, .rite-section .rite-line", timeout=20_000)
        assert page.locator(".lect-rite-ctl").count() == 0, office
        assert page.locator("#lect-rite-switch").count() == 0, office
        assert page.locator(".lect-head-row > .lect-info-btn").count() == 1, office
        # 안내 글은 2026-12-27 전 그대로다. 없는 스위치를 말하지 않는다(ADR-068 §4, ADR-071 §4)
        press_center(page, ".lect-info-btn")
        assert page.inner_text(".lect-info-desc") == (
            "아침기도와 저녁기도는 그날의 시편과 독서만 보거나, 기도서의 예식문 전체로 볼 수 있습니다. "
            "늘 시편과 독서만 보려면 설정의 ‘전례/예식문 보기’를 끄세요. 설정 열기"), office
    _open_rite(page, f"{DAY}?office=morning&rite=1")
    press_center(page, ".lect-info-btn")
    assert page.inner_text(".lect-info-desc") == (
        "예식문 스위치는 이 날에만 적용됩니다. 늘 시편과 독서만 보려면 설정의 ‘전례/예식문 보기’를 끄세요. 설정 열기")


def test_switch_row_wraps_on_a_narrow_screen(browser):
    """320px 폭에서 그날의 이름과 스위치 묶음이 겹치지 않고 가로로 넘치지 않는다. 짧은 이름은 한 줄이고, 긴 이름이면 묶음이 다음 줄 오른쪽으로
    내려간다. 누르는 자리는 44px이다(ADR-086 §2, 감사성찬례 탭의 test_eucharist_rite.py `test_mobile_320`과 같은 방법으로 잰다)."""
    ctx = browser.new_context(viewport={"width": 320, "height": 700}, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        for path, same_line in (("lectionary/2026-12-20?office=morning&rite=1", True), ("lectionary/2027-06-29?office=evening&rite=1", False)):
            _open_rite(page, path)
            facts = page.evaluate("""() => { const box = b => [b.left, b.top, b.right, b.bottom];
              const textOf = e => { const r = document.createRange(); r.selectNodeContents(e); return [...r.getClientRects()].map(box); };
              return { title: textOf(document.querySelector('.lect-head-row .lect-day')),
                ctl: [...textOf(document.querySelector('.lect-rite-label')),
                      box(document.querySelector('.lect-rite-ctl .switch-track').getBoundingClientRect())],
                right: document.querySelector('.lect-rite-ctl').getBoundingClientRect().right,
                rowRight: document.querySelector('.lect-head-row').getBoundingClientRect().right }; }""")
            meet = [(t, c) for t in facts["title"] for c in facts["ctl"]
                    if t[0] < c[2] and c[0] < t[2] and t[1] < c[3] and c[1] < t[3]]
            assert not meet, (path, facts)
            assert (facts["ctl"][0][1] < facts["title"][0][3]) is same_line, (path, facts)
            assert facts["right"] <= 320 and abs(facts["right"] - facts["rowRight"]) <= 1, (path, facts)
            assert page.evaluate("() => document.documentElement.scrollWidth <= innerWidth")
            for sel in (".lect-rite-label", ".lect-rite-ctl .lect-info-btn", ".lect-rite-switch"):
                assert page.locator(sel).bounding_box()["height"] >= 44, (path, sel)
    finally:
        ctx.close()
