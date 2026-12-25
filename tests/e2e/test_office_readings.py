"""E2E: 성무일과 독서 — 전례독서 화면의 아침기도, 저녁기도 탭과 캘린더 목록 줄의 장절(ADR-056, ADR-060).

성무일과 엔진(js/app/office-engine.js)이 낸 하루를 전례독서 화면(js/app/lectionary.js)과 캘린더 목록(js/app/calendar.js)이
어떻게 그리는지 본다. 유닛이 보지 못하는 것들이다.

  ① 탭 줄 — 상단 바의 둘째 줄, 고른 탭, 주소, 뒤로 가기, 스크롤해도 보임, 다른 화면에서는 없음
  ② 탭의 본문 — 아침은 시편과 구약, 저녁은 시편과 서신과 복음. 머리의 제목과 그날의 이름, 해, 전야 이름
  ③ 생략할 수 있는 시편과 절, 「또는」의 칩
  ④ 날짜 이동과 「오늘」, 내려오는 달력이 같은 탭으로 간다
  ⑤ 성무일과 독서 표만 받지 못했을 때
  ⑥ 캘린더 목록 줄의 아침기도와 저녁기도 장절
  ⑦ 좁은 화면과 큰 글자, 터치에서 남는 :hover

실데이터(data/ 서브모듈)가 필요하다 — 로컬 전용(CLAUDE.md 「테스트」).
"""
import datetime

import pytest

from .conftest import CLEAR_APP_STORAGE, MOBILE_VIEWPORT, IPHONE_UA, SCREEN_UNDER_DIVIDER, press_center, pseudo_session, style_in_state


# 고정한 날짜를 「오늘이 아닌 날」로 여는 시험이 있어 브라우저의 오늘을 고정한다(conftest.py `frozen_today`, 이슈 #1063)
pytestmark = pytest.mark.usefixtures("frozen_today")

BASE = "http://localhost:8080"
OFFICE_TABLE = "**/data/lectionary/office-readings.json"


def _open(page, path):
    page.goto(f"{BASE}/{path}")
    page.wait_for_selector(".lectionary", timeout=20_000)
    page.wait_for_timeout(100)


def _tabs(page):
    """탭 줄: [이름, 주소, 고른 탭인가]."""
    return page.eval_on_selector_all(
        "#lect-tabs-slot .lect-tab", "els => els.map(a => [a.textContent, a.getAttribute('href'), a.getAttribute('aria-current')])")


def _sections(page):
    """본문의 칸: [자리, 이름, 표기]. 「또는」이 있는 칸은 칩의 표기를 「또는」으로 잇는다(ADR-060 §1)."""
    return page.eval_on_selector_all(
        ".lect-reading", """els => els.map(s => [s.dataset.slot, s.querySelector('.lect-slot').textContent,
          s.querySelector('.lect-ref')?.textContent
            ?? [...s.querySelectorAll('.office-choice .lect-collect-num')].map((a) => a.textContent).join(' 또는 ')])""")


def _meta(page):
    return page.eval_on_selector_all(".lect-head .lect-meta > *", "els => els.map(e => e.textContent)")


# ── ① 탭 줄 ──

def test_tabs_sit_under_the_date_bar_and_open_eucharist_first(mobile_context):
    """탭을 적지 않은 주소는 감사성찬례 탭으로 열린다. 탭 줄은 상단 바 안의 둘째 줄이고 세 탭이 모두 링크다(ADR-060 §1).
    저녁 시각에 열어도 같다. 시각으로 고르는 것은 `office=auto`를 붙인 캘린더와 「오늘」의 링크뿐이다(ADR-066 §2)."""
    page = mobile_context.new_page()
    page.clock.set_fixed_time(datetime.datetime(2026, 11, 17, 18))
    _open(page, "lectionary/2026-11-26")
    assert page.evaluate("() => location.search") == ""
    assert _tabs(page) == [
        ["감사성찬례", "/lectionary/2026-11-26", "page"],
        ["아침기도", "/lectionary/2026-11-26?office=morning", None],
        ["저녁기도", "/lectionary/2026-11-26?office=evening", None],
    ]
    assert page.get_attribute("#lect-tabs-slot nav", "aria-label") == "전례"
    box = page.evaluate("""() => {
      const bar = document.getElementById('sticky-group').getBoundingClientRect();
      const title = document.getElementById('page-title').getBoundingClientRect();
      const tabs = [...document.querySelectorAll('.lect-tab')].map((a) => a.getBoundingClientRect());
      return { inBar: document.getElementById('sticky-group').contains(document.querySelector('.lect-tabs')),
               belowTitle: tabs[0].top >= title.bottom - 1, insideBar: tabs[0].bottom <= bar.bottom + 0.5,
               heights: tabs.map((r) => r.height), widths: tabs.map((r) => Math.round(r.width)),
               over: document.documentElement.scrollWidth - document.documentElement.clientWidth };
    }""")
    assert box["inBar"] and box["belowTitle"] and box["insideBar"], box
    assert all(h >= 40 for h in box["heights"]), box
    assert len(set(box["widths"])) == 1, box   # 탭 너비는 셋이 같다
    assert box["over"] == 0, box
    # 감사성찬례 탭은 지금의 전례독서 화면 그대로다: 본기도와 독서
    assert page.locator(".lect-collects").count() == 1
    assert [s[1] for s in _sections(page)] == ["제1독서", "성시", "복음"]


def test_tab_switch_changes_address_body_and_back_returns(mobile_context):
    """탭을 누르면 주소에 ?office=가 붙고 본문이 그 기도의 것으로 바뀐다. 탭은 링크라 뒤로 가기가 앞의 탭으로 돌아간다."""
    page = mobile_context.new_page()
    _open(page, "lectionary/2026-11-26")
    press_center(page, "#lect-tabs-slot .lect-tab[href$='office=morning']")
    page.wait_for_url(f"{BASE}/lectionary/2026-11-26?office=morning")
    page.wait_for_selector(".lect-reading[data-slot='first'] .verse")
    assert [t[2] for t in _tabs(page)] == [None, "page", None]
    assert _sections(page) == [["psalm", "성시", "시편 131, 132, [133]"], ["first", "구약", "즈가 13:1-9"]]
    assert page.locator(".lect-collects").count() == 0   # 본기도는 싣지 않는다(ADR-057 §3)
    press_center(page, "#lect-tabs-slot .lect-tab[href$='office=evening']")
    page.wait_for_url(f"{BASE}/lectionary/2026-11-26?office=evening")
    page.wait_for_selector(".lect-reading[data-slot='gospel'] .verse")
    assert _sections(page) == [["psalm", "성시", "시편 134, 135"], ["second", "서신", "에페 1:15-23"], ["gospel", "복음", "루가 19:11-27"]]
    page.go_back()
    page.wait_for_url(f"{BASE}/lectionary/2026-11-26?office=morning")
    page.wait_for_selector(".lect-reading[data-slot='first'] .verse")
    assert [t[2] for t in _tabs(page)] == [None, "page", None]
    page.go_back()
    page.wait_for_url(f"{BASE}/lectionary/2026-11-26")
    page.wait_for_selector(".lect-collects")
    assert [t[2] for t in _tabs(page)] == ["page", None, None]


def test_pressed_tab_is_marked_before_its_body_arrives(mobile_context):
    """탭을 누르면 본문을 받기 전에 그 탭이 고른 탭이 된다. 느린 통신에서 누른 탭이 본문을 받을 때까지 그대로면 눌렸는지 알 수 없다."""
    page = mobile_context.new_page()
    _open(page, "lectionary/2026-11-26?office=morning")
    page.wait_for_selector(".lect-reading[data-slot='first'] .verse")

    def slow(route):
        page.wait_for_timeout(700)
        route.continue_()

    page.route("**/data/bible/**", slow)   # 저녁기도의 시편과 독서는 아직 받지 않았다
    press_center(page, "#lect-tabs-slot .lect-tab[href$='office=evening']")
    page.wait_for_url(f"{BASE}/lectionary/2026-11-26?office=evening")
    early = page.evaluate("""() => ({
      tabs: [...document.querySelectorAll('#lect-tabs-slot .lect-tab')].map((a) => a.getAttribute('aria-current')),
      active: [...document.querySelectorAll('#lect-tabs-slot .lect-tab.is-active')].map((a) => a.textContent),
      body: [...document.querySelectorAll('.lect-reading')].map((s) => s.dataset.slot),
    })""")
    assert "gospel" not in early["body"], early   # 저녁기도의 본문은 아직 오지 않았다
    assert early["tabs"] == [None, None, "page"] and early["active"] == ["저녁기도"], early
    page.wait_for_selector(".lect-reading[data-slot='gospel'] .verse", timeout=20_000)
    assert [t[2] for t in _tabs(page)] == [None, None, "page"]


def test_pressing_the_chosen_eucharist_tab_keeps_the_chosen_day(mobile_context):
    """고른 감사성찬례 탭은 이 화면의 주소라, 다시 눌러도 고른 전례일이 그대로이고 방문 기록이 늘지 않는다. 다른 탭으로 가면 고른 것은 주소에
    남지 않고, 뒤로 가기가 고른 화면으로 돌아온다."""
    page = mobile_context.new_page()
    _open(page, "lectionary/2026-08-09")
    page.locator(".lect-choice", has_text="주의 변모").click()
    page.wait_for_url("**/lectionary/2026-08-09?obs=*")
    page.wait_for_function("() => document.querySelector('.lect-day')?.textContent.includes('주의 변모')")
    here = page.evaluate("location.pathname + location.search")
    assert _tabs(page)[0][1:] == [here, "page"]
    count = page.evaluate("history.length")
    press_center(page, "#lect-tabs-slot .lect-tab[aria-current='page']")
    page.wait_for_timeout(500)
    assert page.evaluate("location.pathname + location.search") == here
    assert page.evaluate("history.length") == count
    assert "주의 변모" in page.inner_text(".lect-day")
    assert page.evaluate("document.activeElement.dataset.focusKey") == "tab:eucharist"
    press_center(page, "#lect-tabs-slot .lect-tab[href$='office=morning']")
    page.wait_for_url(f"{BASE}/lectionary/2026-08-09?office=morning")
    page.wait_for_selector(".lect-reading .verse")
    assert _tabs(page)[0][1] == "/lectionary/2026-08-09?rite=1"   # 주일의 감사성찬례 탭은 설정과 상관없이 예식문으로 연다(ADR-093 §6)
    page.go_back()
    page.wait_for_url(f"{BASE}{here}")
    page.wait_for_selector(".lect-collects")
    assert "주의 변모" in page.inner_text(".lect-day")


def test_tabs_stay_visible_while_scrolling_and_a_new_tab_starts_from_the_top(mobile_context):
    """탭 줄은 스크롤해도 상단 바에 보인다. 읽던 자리에서 다른 탭을 누르면 새 탭은 맨 위부터다."""
    page = mobile_context.new_page()
    _open(page, "lectionary/2026-11-26?office=evening")
    page.wait_for_selector(".lect-reading[data-slot='gospel'] .verse")
    page.evaluate("window.scrollTo({ top: 1200, behavior: 'instant' })")
    page.wait_for_timeout(150)
    seen = page.evaluate("""() => {
      const r = document.querySelector('.lect-tab[aria-current]').getBoundingClientRect();
      return { y: window.scrollY, top: r.top, bottom: r.bottom, barTop: document.getElementById('sticky-group').getBoundingClientRect().top };
    }""")
    assert seen["y"] > 800 and seen["barTop"] == 0 and 0 <= seen["top"] < seen["bottom"] <= 160, seen
    press_center(page, "#lect-tabs-slot .lect-tab[href='/lectionary/2026-11-26']")
    page.wait_for_url(f"{BASE}/lectionary/2026-11-26")
    page.wait_for_selector(".lect-collects")
    page.wait_for_timeout(150)
    assert page.evaluate("window.scrollY") == 0


def test_tab_row_is_gone_on_other_screens_and_failure_screens(mobile_context):
    """탭 줄은 전례독서 화면의 것이다. 캘린더, 성서 화면, 전례독서의 실패 화면에는 없다."""
    page = mobile_context.new_page()
    _open(page, "lectionary/2026-11-26?office=morning")
    assert len(_tabs(page)) == 3
    press_center(page, "#tab-bar a[data-tab='calendar']")
    page.wait_for_selector(".cal-list")
    assert page.inner_html("#lect-tabs-slot") == ""
    page.goto(f"{BASE}/lectionary/2026-11-26?office=morning")
    page.wait_for_selector(".lectionary .lect-reading")
    press_center(page, "#tab-bar a[data-tab='bible']")   # 본 성서 화면이 없으면 성서 목록이다(ADR-090 §3)
    page.wait_for_selector(".book-list")
    assert page.inner_html("#lect-tabs-slot") == ""
    # 잘못된 날짜의 실패 화면. 앱 안에서 옮겨 가면 라우터는 전례독서 화면 사이라 탭 줄을 비우지 않고, 실패 화면의 머리가 비운다
    page.goto(f"{BASE}/lectionary/2026-11-26?office=morning")
    page.wait_for_selector(".lectionary .lect-reading")
    assert len(_tabs(page)) == 3
    page.evaluate("""() => { history.pushState(null, '', '/lectionary/2026-13-99?office=morning');
        window.dispatchEvent(new PopStateEvent('popstate')); }""")
    page.wait_for_selector(".empty-state")
    assert page.inner_text(".empty-state-title") == "잘못된 날짜입니다"
    assert page.inner_html("#lect-tabs-slot") == ""


def test_shared_addresses_without_office_still_open_eucharist(desktop_context):
    """주소에 office가 없거나 모르는 값이면 감사성찬례다. 이미 공유된 주소와 북마크가 그대로 열린다(ADR-060 §1)."""
    page = desktop_context.new_page()
    for path in ("lectionary/2026-04-05", "lectionary/2026-04-05?office=noon", "lectionary/2026-04-05?collect=2"):
        _open(page, path)
        assert [t[2] for t in _tabs(page)] == ["page", None, None], path
        assert page.locator(".lect-collects").count() == 1, path


# ── ② 탭의 본문 ──

def test_office_head_shows_the_day_colour_and_office_year_only(mobile_context):
    """머리의 제목은 기도의 이름이고, 그 아래 줄이 그날의 이름, 전례색, 성무일과의 해다. 감사성찬례의 해와 다른 전례일의 줄은 없다
    (ADR-057 §3, 사용자 결정 2026-12-25). 문서 제목은 그날의 이름과 기도의 이름이다."""
    page = mobile_context.new_page()
    _open(page, "lectionary/2026-11-26?office=morning")
    assert page.inner_text(".lect-day") == "아침기도"
    assert _meta(page) == ["연중 34주 목요일", "녹색", "짝수해"]
    assert page.title().split(" — ")[0] == "연중 34주 목요일 아침기도"
    assert page.locator(".lect-choices, .lect-day-saints").count() == 0
    # 2026-11-29(대림 1주일)부터 해 1(홀수해)이다. 감사성찬례 탭은 나해다
    _open(page, "lectionary/2026-11-29?office=evening")
    assert "홀수해" in _meta(page) and "나해" not in " ".join(_meta(page))
    _open(page, "lectionary/2026-11-29")
    assert "나해" in " ".join(_meta(page)) and "홀수해" not in _meta(page)


def test_christmas_eve_morning_has_three_readings_and_evening_is_the_eve(mobile_context):
    """12월 24일: 저녁 시편이 없는 줄이라 아침에 독서 셋을 싣고(해 1), 저녁은 성탄 전일의 줄이다(해 없음, 이름 한 줄. ADR-056 §3)."""
    page = mobile_context.new_page()
    _open(page, "lectionary/2026-12-24?office=morning")
    assert _sections(page) == [
        ["psalm", "성시", "시편 45, 46"], ["first", "구약", "이사 35:1-10"],
        ["second", "서신", "묵시 22:12-17, 21"], ["gospel", "복음", "루가 1:67-79"],
    ]
    assert "홀수해" in _meta(page)
    assert page.locator(".lect-day-note").count() == 0
    _open(page, "lectionary/2026-12-24?office=evening")
    assert _sections(page) == [["psalm", "성시", "시편 89:1-18"], ["first", "구약", "이사 59:15-21"], ["second", "서신", "필립 2:5-11"]]
    assert page.inner_text(".lect-day") == "저녁기도"
    assert _meta(page)[0] == "성탄 1일 전"
    assert page.inner_text(".lect-day-note") == "성탄 전일"
    assert not any(m.startswith("해 ") for m in _meta(page)), _meta(page)


def test_transferred_feast_and_its_eve_follow_the_kept_day(mobile_context):
    """2027년 성모수태고지는 4월 5일로 옮겨진다. 전야는 그 전날인 부활 2주일 저녁에 오고, 인쇄된 날짜(3월 24일)의 저녁은 그날의 줄이다(ADR-056 §2)."""
    page = mobile_context.new_page()
    _open(page, "lectionary/2027-04-04?office=evening")
    assert page.inner_text(".lect-day-note") == "성모수태고지 전야"
    assert [s[2] for s in _sections(page)] == ["시편 8, 138", "창세 3:1-15", "로마 5:12-21 또는 갈라 4:1-7"]
    _open(page, "lectionary/2027-03-24?office=evening")
    assert page.locator(".lect-day-note").count() == 0
    assert [s[1] for s in _sections(page)] == ["성시", "서신", "복음"]


# ── ③ 생략할 수 있는 시편과 절, 「또는」의 칩 ──

def test_psalms_get_a_heading_and_a_gloria_each(mobile_context):
    """시편이 여럿이면 시편마다 제목을 달고, 생략할 수 있는 시편은 제목 옆에 그렇게 적는다. 영광송은 시편 한 편이 끝날 때마다 둔다
    (ADR-060 §1, 사용자 결정 2026-11-30)."""
    page = mobile_context.new_page()
    _open(page, "lectionary/2026-11-26?office=morning")
    heads = page.eval_on_selector_all(
        ".lect-reading[data-slot='psalm'] .lect-psalm",
        "els => els.map(h => [h.firstChild.textContent, h.querySelector('.lect-psalm-optional')?.textContent ?? null])")
    assert heads == [["시편 131", None], ["시편 132", None], ["시편 133", "생략할 수 있음"]]
    assert page.locator(".lect-reading[data-slot='psalm'] article.chapter-text").count() == 3
    # 제목, 본문, 영광송이 시편마다 그 차례다
    order = page.eval_on_selector_all(
        ".lect-reading[data-slot='psalm'] > .lect-psalm, .lect-reading[data-slot='psalm'] > article.chapter-text, .lect-reading[data-slot='psalm'] > .lect-gloria",
        "els => els.map(e => e.classList.contains('lect-psalm') ? 'h' : e.classList.contains('lect-gloria') ? 'g' : 'a').join('')")
    assert order == "hag" * 3, order
    assert page.locator(".lect-reading[data-slot='first'] .lect-psalm").count() == 0
    # 시편이 하나뿐인 칸에는 제목을 달지 않는다(2026-12-24 저녁 「시편 89:1-18」)
    _open(page, "lectionary/2026-12-24?office=evening")
    assert page.locator(".lect-psalm").count() == 0


def test_copy_across_psalms_keeps_each_gloria_after_its_psalm(desktop_context):
    """시편 셋을 함께 고르면 복사한 글에 시편마다 그 뒤의 영광송이 제자리에 실리고, 출처는 맨 끝이다(ADR-060 §1)."""
    page = desktop_context.new_page()
    _open(page, "lectionary/2026-11-26?office=morning")
    got = page.evaluate("""() => {
      const sec = document.querySelector('.lect-reading[data-slot="psalm"]');
      const articles = sec.querySelectorAll('article.chapter-text');
      const first = articles[0].querySelector('.verse[data-vref]');
      const resp = [...sec.querySelectorAll('.lect-gloria .verse-response')].pop().firstChild;
      const r = document.createRange(); r.setStart(first, 0); r.setEnd(resp, resp.length);
      const s = getSelection(); s.removeAllRanges(); s.addRange(r);
      const dt = new DataTransfer();
      first.dispatchEvent(new ClipboardEvent('copy', { bubbles: true, cancelable: true, clipboardData: dt }));
      const head = (a) => a.querySelector('.verse[data-vref]').textContent.replace(/[\\u2060\\d]/g, '').trim().slice(0, 5);
      return { text: dt.getData('text/plain'), starts: [...articles].map(head) };
    }""")
    text = got["text"]
    gloria = "영광이 성부와 성자와 성령께 ◯\n처음과 같이 지금도 그리고 영원히, 아멘."
    assert text.count(gloria) == 3, text
    # 시편 131, 영광송, 시편 132, 영광송, 시편 133, 영광송
    at = [text.index(got["starts"][0]), text.index(gloria)]
    for start in got["starts"][1:]:
        at.append(text.index(start, at[-1]))
        at.append(text.index(gloria, at[-1]))
    assert at == sorted(at), (at, text)
    assert text.endswith("(대한성공회 기도서)"), text


def test_optional_verses_are_bracketed_with_a_note(mobile_context):
    """생략할 수 있는 절은 〔 〕로 묶고 칸의 머리에 안내를 적는다. 시편은 「생략할 수 있음」, 독서는 감사성찬례 탭처럼 「선택 구절」이다."""
    page = mobile_context.new_page()
    # 2026-12-05 아침 「시편 20, 21:1-7(8-13)」
    _open(page, "lectionary/2026-12-05?office=morning")
    assert page.inner_text(".lect-reading[data-slot='psalm'] .lect-optional-note") == "〔 〕 안은 생략할 수 있음"
    marked = page.evaluate("""() => {
      const of = (n) => [...document.querySelectorAll(`.lect-reading[data-slot='psalm'] article[data-chapter='${n}'] .verse[data-vref]`)];
      const nums = (els) => [...new Set(els.filter((v) => v.classList.contains('lect-optional')).map((v) => parseInt(v.dataset.vref, 10)))];
      return { ps20: nums(of(20)), ps21: nums(of(21)), brackets: document.querySelectorAll(".lect-reading[data-slot='psalm'] .lect-bracket").length };
    }""")
    assert marked["ps20"] == [] and marked["ps21"] == [8, 9, 10, 11, 12, 13], marked
    assert marked["brackets"] >= 2, marked
    # 〔 〕는 스크린 리더에 숨기므로 묶음의 처음과 끝을 글로 알린다. 보이는 안내와 같은 말이다
    spoken = page.eval_on_selector_all(".lect-reading[data-slot='psalm'] .lect-optional-sr", "els => els.map(e => e.textContent.trim())")
    assert spoken == ["생략할 수 있는 절 시작.", "생략할 수 있는 절 끝."], spoken
    assert page.locator(".lect-reading[data-slot='first'] .lect-optional-note").count() == 0
    # 2027-02-11(재의 수요일 뒤 목요일, 해 1)의 독서에는 괄호가 없다. 해 2의 「하바 3:1-10(11-15)16-18」은 2026-02-19 아침이다
    _open(page, "lectionary/2026-02-19?office=morning")
    assert page.inner_text(".lect-reading[data-slot='first'] .lect-ref") == "하바 3:1-10(11-15)16-18"
    assert page.inner_text(".lect-reading[data-slot='first'] .lect-optional-note") == "〔 〕 안은 선택 구절"
    first = page.evaluate("""() => [...new Set([...document.querySelectorAll(".lect-reading[data-slot='first'] .verse.lect-optional")]
      .map((v) => parseInt(v.dataset.vref, 10)))]""")
    assert first == [11, 12, 13, 14, 15], first
    spoken = page.eval_on_selector_all(".lect-reading[data-slot='first'] .lect-optional-sr", "els => els.map(e => e.textContent.trim())")
    assert spoken == ["선택 구절 시작.", "선택 구절 끝."], spoken


def test_alternatives_are_picked_with_chips(mobile_context):
    """「또는」이 있는 칸은 칸 이름 아래의 칩으로 하나를 골라 싣는다(ADR-060 §1, 사용자 결정 2026-12-01). 처음에는 앞의 것이고, 칩을 누르면
    주소에 고른 차례가 적히고 본문만 바뀐다. 포커스는 누른 칩에 남고, 고른 것은 기억하지 않아 날짜 이동의 링크에는 적히지 않는다.
    2027-02-18 저녁은 「시편 [59, 60] 또는 시편 19, 46」이다."""
    page = mobile_context.new_page()
    here = "/lectionary/2027-02-18?office=evening"
    _open(page, here[1:])
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    slots = page.eval_on_selector_all(".lectionary > .lect-reading", "els => els.map(s => s.dataset.slot)")
    assert slots == ["psalm", "second", "gospel"], slots
    psalm = page.locator(".lect-reading[data-slot='psalm']")
    # 칸의 이름 옆에는 장절이 없고, 바로 아래의 칩이 둘의 장절을 표의 표기로 보인다. 다른 칸은 그대로 이름 옆에 장절이다
    assert psalm.locator(".lect-ref").count() == 0
    assert psalm.locator(".lect-section-head + .office-choice").count() == 1
    assert psalm.locator(".office-choice").get_attribute("aria-label") == "성시"
    chips = psalm.locator(".office-choice .lect-collect-num")
    assert chips.evaluate_all("els => els.map(a => [a.textContent, a.getAttribute('href')])") == [
        ["시편 [59, 60]", here], ["시편 19, 46", f"{here}&psalm=2"]]
    assert psalm.locator(".lect-collect-num.active").get_attribute("aria-current") == "page"
    assert psalm.locator(".lect-psalm").all_text_contents() == ["시편 59생략할 수 있음", "시편 60생략할 수 있음"]
    assert page.inner_text(".lect-reading[data-slot='gospel'] .lect-ref") == "요한 3:16-21"
    chips.nth(1).click()
    page.wait_for_url(f"{BASE}{here}&psalm=2")
    page.wait_for_function("""() => [...document.querySelectorAll('.lect-reading[data-slot=psalm] .lect-psalm')]
      .map((h) => h.textContent).join() === '시편 19,시편 46'""")
    active = page.locator(".lect-reading[data-slot='psalm'] .lect-collect-num.active")
    assert active.get_attribute("aria-label") == "시편 19, 46"
    assert page.evaluate("() => document.activeElement && document.activeElement.dataset.focusKey") == "pick-psalm:2"
    assert page.locator(".lect-reading[data-slot='psalm'] .lect-gloria").count() == 2
    assert "psalm" not in page.get_attribute(".lect-datenav-btn[data-focus-key=next]", "href")
    # 절의 id는 문서 안에서 유일하다
    dup = page.evaluate("""() => { const ids = [...document.querySelectorAll('.lectionary [id]')].map((e) => e.id);
      return ids.length - new Set(ids).size; }""")
    assert dup == 0
    # 범위 밖의 값과 「또는」이 없는 칸의 값은 주소에서 뺀다
    _open(page, f"{here[1:]}&psalm=3&gospel=2&utm_source=x")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    assert page.evaluate("() => location.pathname + location.search") == f"{here}&utm_source=x"
    assert page.get_attribute(".lect-reading[data-slot='psalm'] .lect-collect-num.active", "aria-label") == "시편 [59, 60]"


# ── ④ 날짜 이동, 「오늘」, 내려오는 달력 ──

def test_date_steps_keep_the_tab_and_today_picks_it_by_the_time(mobile_context):
    """아침기도와 저녁기도 탭에서는 ‹ ›로 날을 옮겨도 같은 탭이다(ADR-060 §1). 「오늘」은 보던 탭이 아니라 시각으로 고른다(ADR-084 §2). 17시
    전에 저녁기도 탭에서 누르면 오늘의 감사성찬례다."""
    page = mobile_context.new_page()
    page.clock.set_fixed_time(datetime.datetime(2026, 11, 17, 12))
    _open(page, "lectionary/2026-11-26?office=evening")
    press_center(page, "#page-title a.lect-datenav-btn[aria-label='다음날']")
    page.wait_for_url(f"{BASE}/lectionary/2026-11-27?office=evening")
    page.wait_for_selector("#page-title .lect-date time[datetime='2026-11-27']")
    assert [t[2] for t in _tabs(page)] == [None, None, "page"]
    assert [t[1] for t in _tabs(page)] == ["/lectionary/2026-11-27", "/lectionary/2026-11-27?office=morning", "/lectionary/2026-11-27?office=evening"]
    press_center(page, "#page-title a.lect-datenav-btn[aria-label='전날']")
    page.wait_for_url(f"{BASE}/lectionary/2026-11-26?office=evening")
    # 주소는 누르자마자 바뀌고 머리는 본문을 받은 뒤에 다시 그린다. 새 머리를 기다리지 않으면 다시 그리는 순간에 사라지는 옛 단추를 잰다
    page.wait_for_selector("#page-title .lect-date time[datetime='2026-11-26']")
    assert page.get_attribute("#page-title a.lect-today", "href") == "/lectionary?office=auto"
    press_center(page, "#page-title a.lect-today")
    # 감사성찬례 탭은 탭 없는 주소다(ADR-066 §3)
    page.wait_for_url(f"{BASE}/lectionary")
    page.wait_for_selector("#page-title .lect-date time[datetime='2026-11-17']")
    # 감사성찬례 탭의 본문(그날의 독서)을 받은 뒤에 머리와 탭 줄을 다시 그린다. 그 전의 ›는 저녁기도 탭의 다음 날로 간다
    page.wait_for_selector("#lect-tabs-slot .lect-tab[href='/lectionary'][aria-current='page']")
    # 오늘의 주소에는 날짜가 없고, 탭도 그 주소에 붙는다
    assert [t[1] for t in _tabs(page)] == ["/lectionary", "/lectionary?office=morning", "/lectionary?office=evening"]
    # 오늘의 전례독서에는 「오늘」이 없다(ADR-084 §1)
    assert page.locator("#page-title a.lect-today").count() == 0
    press_center(page, "#page-title a.lect-datenav-btn[aria-label='다음날']")
    page.wait_for_url(f"{BASE}/lectionary/2026-11-18")


def test_drop_calendar_opens_the_same_tab_of_the_picked_day(mobile_context):
    """아침기도 탭에서 내린 달력의 날은 그날의 아침기도 탭으로 간다. 달력은 첫째 줄과 탭 줄 사이로 내려오고 탭 줄은 달력 아래로 밀려난다
    (ADR-058 §3, 사용자 결정 2026-11-30)."""
    page = mobile_context.new_page()
    page.clock.set_fixed_time(datetime.datetime(2026, 11, 17, 12))
    _open(page, "lectionary/2027-05-02?office=morning")
    press_center(page, "#page-title button.title-view-btn")
    page.wait_for_selector(".cal-picker:not([hidden])")
    page.wait_for_timeout(400)
    gap = page.evaluate("document.querySelector('.cal-picker').getBoundingClientRect().top - document.getElementById('app-header').getBoundingClientRect().bottom")
    assert abs(gap) <= 1, gap
    assert abs(page.evaluate(SCREEN_UNDER_DIVIDER)) < 0.01   # 탭 줄의 위 끝이 달력 맨 아래 구분선 밑에 들어간다
    assert page.locator(".cal-picker a[href='/lectionary/2027-05-10?office=morning']").count() == 1
    assert page.locator(".cal-picker a[href='/lectionary/2027-05-10']").count() == 0
    press_center(page, ".cal-picker a[href='/lectionary/2027-05-10?office=morning']")
    page.wait_for_url(f"{BASE}/lectionary/2027-05-10?office=morning")
    page.wait_for_selector("#page-title .lect-date time[datetime='2027-05-10']")
    assert [t[2] for t in _tabs(page)] == [None, "page", None]


# ── ④-2 캘린더에서 열면 시각으로 고르는 탭(ADR-066) ──

def test_calendar_row_opens_the_tab_of_the_hour_and_writes_it_in_the_address(mobile_context):
    """캘린더 목록의 줄은 기기의 시각으로 탭을 고른다. 오늘이 아닌 날도 같다. 고른 탭은 주소에 적어, 시각이 바뀐 뒤 새로 고쳐도 같은
    탭이다(ADR-066 §1, §3)."""
    page = mobile_context.new_page()
    page.clock.set_fixed_time(datetime.datetime(2026, 11, 17, 7))
    page.goto(f"{BASE}/calendar/list/2026-11-26")
    page.wait_for_selector(".cal-rows", timeout=20_000)
    row = 'li[data-date="2026-11-26"] a.cal-row'
    assert page.get_attribute(row, "href") == "/lectionary/2026-11-26?office=auto"
    press_center(page, row)
    page.wait_for_url(f"{BASE}/lectionary/2026-11-26?office=morning")
    page.wait_for_selector(".lect-reading[data-slot='first'] .verse", timeout=20_000)
    assert [t[2] for t in _tabs(page)] == [None, "page", None]
    # 주소에 적은 탭은 시각이 지나도 그대로다
    page.clock.set_fixed_time(datetime.datetime(2026, 11, 17, 18))
    page.reload()
    page.wait_for_selector(".lect-reading[data-slot='first'] .verse", timeout=20_000)
    assert page.evaluate("() => location.pathname + location.search") == "/lectionary/2026-11-26?office=morning"
    # 뒤로 가서 같은 줄을 다시 누르면 그때의 시각이다
    page.go_back()
    page.wait_for_selector(".cal-rows", timeout=20_000)
    press_center(page, row)
    page.wait_for_url(f"{BASE}/lectionary/2026-11-26?office=evening")
    page.wait_for_selector(".lect-reading[data-slot='gospel'] .verse", timeout=20_000)
    assert [t[2] for t in _tabs(page)] == [None, None, "page"]


def test_calendar_today_opens_eucharist_in_the_daytime_without_the_query(mobile_context):
    """10시부터 17시 전까지는 감사성찬례 탭이고, 주소에서 `office=auto`를 뺀다(ADR-066 §1, §3)."""
    page = mobile_context.new_page()
    page.clock.set_fixed_time(datetime.datetime(2026, 11, 17, 12))
    page.goto(f"{BASE}/calendar/list")
    page.wait_for_selector(".cal-rows", timeout=20_000)
    assert page.get_attribute("#page-title a.lect-today", "href") == "/lectionary?office=auto"
    press_center(page, "#page-title a.lect-today")
    page.wait_for_url(f"{BASE}/lectionary")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    assert [t[2] for t in _tabs(page)] == ["page", None, None]
    assert page.get_attribute("#page-title .lect-date time", "datetime") == "2026-11-17"


def test_calendar_today_in_the_evening_opens_the_rite_when_the_setting_says_so(mobile_context):
    """설정이 「예식문 전체」면 시각으로 고른 저녁기도 탭도 예식문이다(ADR-066 §1, ADR-059 §1)."""
    page = mobile_context.new_page()
    page.add_init_script("try { localStorage.setItem('bible-office-body', 'rite') } catch (e) {}")
    page.clock.set_fixed_time(datetime.datetime(2026, 11, 17, 18))
    page.goto(f"{BASE}/calendar/list")
    page.wait_for_selector(".cal-rows", timeout=20_000)
    press_center(page, "#page-title a.lect-today")
    page.wait_for_url(f"{BASE}/lectionary?office=evening&rite=1")
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
    assert [t[2] for t in _tabs(page)] == [None, None, None, "page", None]   # 예식문 전체이면 낮기도와 밤기도 탭도 있다(ADR-068 §1, ADR-071 §1)
    # 뒤로 가면 캘린더 목록이다. 시각으로 고른 주소는 방문 기록에 하나만 남는다
    page.go_back()
    page.wait_for_url(f"{BASE}/calendar/list")


# ── ⑤ 성무일과 독서 표만 받지 못했을 때 ──

def test_office_tab_says_so_when_only_its_table_fails(mobile_context):
    """성무일과 독서 표만 받지 못하면 그 탭에 그 사실과 「다시 불러오기」를 그리고 탭 줄은 그대로 둔다. 감사성찬례 탭은 열린다(ADR-056 §5)."""
    page = mobile_context.new_page()
    page.route(OFFICE_TABLE, lambda route: route.abort())
    _open(page, "lectionary/2026-11-26?office=evening")
    assert page.inner_text(".empty-state-title") == "성무일과 독서를 불러오지 못했습니다"
    # 스크린 리더에도 받지 못한 것을 함께 알린다. 그날의 이름만 들리면 성공한 화면과 구별되지 않는다
    page.wait_for_function("() => document.getElementById('a11y-announce').textContent.endsWith('저녁기도 — 성무일과 독서를 불러오지 못했습니다')")
    assert page.inner_text(".state-action button") == "다시 불러오기"
    assert [t[2] for t in _tabs(page)] == [None, None, "page"]
    assert page.inner_text(".lect-day") == "저녁기도"
    assert _meta(page)[0] == "연중 34주 목요일"
    assert page.locator(".lect-reading").count() == 0
    press_center(page, "#lect-tabs-slot .lect-tab[href='/lectionary/2026-11-26']")
    page.wait_for_url(f"{BASE}/lectionary/2026-11-26")
    page.wait_for_selector(".lect-reading[data-slot='gospel'] .verse")
    # 다시 받게 되면 그 탭이 열린다(받지 못한 약속은 캐시하지 않는다)
    page.unroute(OFFICE_TABLE)
    press_center(page, "#lect-tabs-slot .lect-tab[href$='office=evening']")
    page.wait_for_selector(".lect-reading[data-slot='gospel'] .verse")
    assert [s[1] for s in _sections(page)] == ["성시", "서신", "복음"]


def test_old_table_without_observance_ids_counts_as_not_loaded(mobile_context):
    """전례일 id가 없는 옛 표(data#100 전)는 받지 못한 것으로 본다. 축일과 전야의 줄을 찾지 못한 채 그날의 다른 줄을 보이지 않게 하려는 것이다.
    앱보다 데이터가 늦게 나간 동안의 일이다."""
    page = mobile_context.new_page()

    def old_table(route):
        response = route.fetch()
        table = response.json()
        for entry in table["entries"]:
            entry.pop("observance_ids", None)
        route.fulfill(response=response, json=table)

    page.route(OFFICE_TABLE, old_table)
    _open(page, "lectionary/2026-12-25?office=morning")
    assert page.inner_text(".empty-state-title") == "성무일과 독서를 불러오지 못했습니다"
    assert page.locator(".lect-reading").count() == 0
    page.goto(f"{BASE}/calendar/list/2026-12-25")
    page.wait_for_selector(".cal-list li[data-date='2026-12-25']")
    # 12.25는 감사성찬례가 셋(성탄 밤, 새벽, 낮)이고 전례일 이름이 이름 칸 안의 작은 글이다(ADR-060 §2, ADR-083). 이름만 견준다
    names = page.eval_on_selector_all("li[data-date='2026-12-25'] .cal-row-office", "els => els.map(e => e.firstChild.textContent)")
    assert names == ["감사성찬례", "감사성찬례", "감사성찬례"], names


def test_list_drops_office_lines_when_the_table_fails(mobile_context):
    """목록은 성무일과 독서 표를 받지 못해도 열리고, 줄에서 아침기도와 저녁기도만 뺀다(ADR-056 §5)."""
    page = mobile_context.new_page()
    page.route(OFFICE_TABLE, lambda route: route.abort())
    page.goto(f"{BASE}/calendar/list/2026-11-23")
    page.wait_for_selector(".cal-list li[data-date='2026-11-23']")
    names = page.eval_on_selector_all("li[data-date='2026-11-23'] .cal-row-office", "els => els.map(e => e.textContent)")
    assert names == ["감사성찬례"], names


# ── ⑥ 캘린더 목록 줄 ──

def test_list_row_lists_eucharist_morning_and_evening_citations(mobile_context):
    """목록 줄은 감사성찬례 아래에 아침기도와 저녁기도의 장절을 적는다. 줄 전체는 그날의 감사성찬례 탭으로 가는 링크 하나다(ADR-060 §2)."""
    page = mobile_context.new_page()
    page.goto(f"{BASE}/calendar/list/2026-11-23")
    page.wait_for_selector(".cal-list li[data-date='2026-11-23']")
    row = page.evaluate("""() => {
      const li = document.querySelector("li[data-date='2026-11-23']");
      const names = [...li.querySelectorAll('.cal-row-office')].map((e) => e.textContent);
      const refs = [...li.querySelectorAll('.cal-row-refs')].map((e) => [...e.querySelectorAll('.cal-row-ref')].map((r) => r.firstChild.textContent));
      const a = li.querySelector('a.cal-row');
      return { names, refs, href: a.getAttribute('href'), links: li.querySelectorAll('a').length, label: a.getAttribute('aria-label'),
               over: document.documentElement.scrollWidth - document.documentElement.clientWidth };
    }""")
    assert row["names"] == ["감사성찬례", "아침기도", "저녁기도"], row
    assert row["refs"] == [
        ["묵시 14:1-5", "시편 24:1-6", "루가 21:1-4"],
        ["시편 106:1-18", "즈가 10:1-12"],
        ["시편 106:19-48", "갈라 6:1-10", "루가 18:15-30"],
    ], row
    assert row["href"] == "/lectionary/2026-11-23?office=auto" and row["links"] == 1, row   # 탭은 시각으로 고른다(ADR-066 §2)
    assert "아침기도 시편 106:1-18, 즈가 10:1-12" in row["label"] and "저녁기도 시편 106:19-48, 갈라 6:1-10, 루가 18:15-30" in row["label"], row
    assert row["over"] == 0, row
    # 가운뎃점은 앞 장절에 붙어 있고 줄 머리에 오지 않는다. 한 줄보다 긴 장절이 안에서 줄을 바꿔도 같다(2027-11-15 「마카상 1:10-15, 41-43, 54-57, 62-64」)
    page.goto(f"{BASE}/calendar/list/2027-11-15")
    page.wait_for_selector(".cal-list li[data-date='2027-11-15']")
    orphans = page.evaluate("""() => [...document.querySelectorAll('.cal-row-sep')].filter((sep) => {
      const dot = sep.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(sep.previousSibling);
      const rects = [...range.getClientRects()];
      const last = rects[rects.length - 1];
      return Math.abs(dot.top - last.top) > 4;   // 가운뎃점이 앞 글자의 마지막 줄과 다른 줄에 있다
    }).map((sep) => sep.parentElement.textContent)""")
    assert orphans == [], orphans
    page.goto(f"{BASE}/calendar/list/2026-11-23")
    page.wait_for_selector(".cal-list li[data-date='2026-11-23']")
    # 생략 표시는 표의 글자 그대로다(11월 24일 「시편 [120], 121, 122, 123」)
    tue = page.eval_on_selector_all("li[data-date='2026-11-24'] .cal-row-ref", "els => els.map(e => e.firstChild.textContent)")
    assert "시편 [120], 121, 122, 123" in tue and "시편 124, 125, 126, [127]" in tue, tue


# ── ⑦ 좁은 화면과 큰 글자, 터치의 :hover ──

def test_tabs_fit_a_narrow_screen_with_the_largest_text(browser):
    """폭 320px에 글자 24px에서도 세 탭이 가로 스크롤 없이 들어간다. 「감사성찬례」가 제 칸을 넘으면 그 탭이 이름만큼 넓어진다(ADR-060 §1)."""
    for width, font in ((320, None), (320, "24"), (390, "24")):
        ctx = browser.new_context(viewport={"width": width, "height": 740}, user_agent=IPHONE_UA)
        ctx.add_init_script(CLEAR_APP_STORAGE + (f"try {{ localStorage.setItem('bible-font-size', '{font}'); }} catch (_) {{}}" if font else ""))
        try:
            page = ctx.new_page()
            _open(page, "lectionary/2026-11-26?office=evening")
            m = page.evaluate("""() => ({
              tabs: [...document.querySelectorAll('.lect-tab')].map((a) => { const r = a.getBoundingClientRect();
                return { left: r.left, right: r.right, clipped: a.scrollWidth - a.clientWidth, lines: Math.round(r.height) }; }),
              over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
              root: getComputedStyle(document.documentElement).fontSize,
            })""")
            if font:
                assert m["root"] == f"{font}px", (width, font, m)
            assert m["over"] == 0, (width, font, m)
            for i, t in enumerate(m["tabs"]):
                assert t["left"] >= 0 and t["right"] <= width and t["clipped"] <= 0, (width, font, m)
                if i:
                    assert t["left"] >= m["tabs"][i - 1]["right"] - 0.5, (width, font, m)   # 겹치지 않는다
        finally:
            ctx.close()


def test_long_day_name_wraps_under_the_office_title(browser):
    """폭 320px에 글자 24px에서 긴 그날의 이름(괄호 설명이 붙은 축일)은 제목 아래 줄에서 줄을 바꾸고 화면을 넘지 않는다. 제목과 ⓘ 단추는
    한 줄 그대로다(ADR-057 §3)."""
    ctx = browser.new_context(viewport={"width": 320, "height": 740}, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE + "try { localStorage.setItem('bible-font-size', '24'); } catch (_) {}")
    try:
        page = ctx.new_page()
        _open(page, "lectionary/2027-10-23?office=morning")
        m = page.evaluate("""() => {
          const box = (s) => document.querySelector(s).getBoundingClientRect();
          const day = box('.lect-meta-day'), title = box('.lect-day'), info = box('.lect-info-btn'), color = box('.lect-colors');
          return { name: document.querySelector('.lect-meta-day').textContent, title: document.querySelector('.lect-day').textContent,
            over: document.documentElement.scrollWidth - document.documentElement.clientWidth,
            dayRight: day.right, infoTop: info.top, infoBottom: info.bottom,
            titleTop: title.top, titleBottom: title.bottom, colorTop: color.top, dayBottom: day.bottom };
        }""")
        assert m["title"] == "아침기도" and m["name"].startswith("예루살렘의 성 야고보("), m
        assert m["over"] == 0 and m["dayRight"] <= 320, m
        assert m["colorTop"] >= m["dayBottom"] - 1, m   # 이름이 두 줄이 되면 전례색은 그 아래 줄이다
        assert m["infoTop"] < m["titleBottom"] and m["infoBottom"] > m["titleTop"], m   # ⓘ는 제목 줄에 있다
    finally:
        ctx.close()


@pytest.mark.parametrize("touch", [True, False])
def test_tab_hover_colour_is_for_pointers_that_hover(browser, touch):
    """탭을 누르면 같은 자리에 다시 그려진다. iOS는 그 자리에 :hover를 남기므로 호버의 글자색은 호버할 수 있는 기기에서만 바꾼다(DESIGN.md 「포인터 분기」)."""
    opts = dict(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA, has_touch=True, is_mobile=True) if touch else {}
    ctx = browser.new_context(**opts)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open(page, "lectionary/2026-11-26")
        assert page.evaluate("matchMedia('(hover: hover)').matches") is not touch
        idle = "document.querySelector(\"#lect-tabs-slot .lect-tab[href$='office=morning']\")"
        plain = page.evaluate(f"getComputedStyle({idle}).color")
        hovered = style_in_state(pseudo_session(page), idle, "color")
        assert (hovered == plain) is touch, (plain, hovered)
    finally:
        ctx.close()
