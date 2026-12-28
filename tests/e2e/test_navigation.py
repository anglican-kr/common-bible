"""E2E: verse-level deep-link URL routing tests.

Covers:
  - single verse path          /#/john/3/16
  - verse range path           /#/john/3/16-20
  - over-range clamped         /#/john/3/16-200  → 16-36 + URL rewritten
  - reversed range normalized  /#/john/3/20-16
  - reversed and over-range    /#/john/3/40-10   → 10-36 + URL rewritten ascending (was 40-36)
  - legacy query form ignored  /#/gen/1?v=3&ve=5
  - combined path + hl param   /#/john/3/16?hl=사랑
  - invalid verse ignored      /#/john/3/abc
  - same-value range           /#/john/3/16-16
  - multi-segment              /#/john/3/16-18,20 → highlighted; trailing comma /#/john/3/16-18, → highlighted;
                               out of order /#/john/3/20,16-18 → chapter only
  - multi-segment the app does not write → chapter only, no page error
      cold link: huge range · ascending huge range · 100M range · repeated segments (launch screen cleared)
      in-app navigation: huge range
  - full-screen failure of the Bible screens (ADR-024 §6, known-issues §13.1) — missing chapter (/john/99, /ps/151),
      unknown path (/xyz), no such page in a book (/john/abc · /john/ · /john/0 · /john/prologue), data not received
      (chapter · books.json): the head of the screen, no audio bar, not saved as the reading position
  - page views (known-issues §46), counted by a stand-in for Google's tag: one per screen with the drawn screen's
      title and address — first screen, link, back, forward; the first screen of every route() branch (division,
      prologue, failure screens, search, bookmarks, settings, bookmark read, calendar list); a screen left before its
      page view goes out keeps its own title and address (known-issues §76)
"""

import datetime
import json
import re

import pytest

from .conftest import CLEAR_APP_STORAGE, MOBILE_VIEWPORT, freeze_today
from .test_audio import _KEEP_AUDIO_BAR

BASE = "http://localhost:8080"


def highlighted_verse_ids(page) -> list[str]:
    return page.evaluate(
        "() => Array.from(document.querySelectorAll('.verse.verse-highlight')).map(el => el.id)"
    )


def navigate_and_wait(page, hash_: str):
    page.goto(f"{BASE}/{hash_}")
    page.wait_for_selector("article.chapter-text .verse")
    page.wait_for_timeout(200)


@pytest.mark.parametrize(
    "label,hash_,expected_ids,hash_re,expected_mark",
    [
        (
            "single verse",
            "#/john/3/16",
            ["v16"],
            None,
            None,
        ),
        (
            "verse range",
            "#/john/3/16-20",
            ["v16", "v17", "v18", "v19", "v20"],
            None,
            None,
        ),
        (
            "over-range clamped to 16-36",
            "#/john/3/16-200",
            [f"v{n}" for n in range(16, 37)],
            r"/john/3/16-36$",
            None,
        ),
        (
            "reversed range normalized",
            "#/john/3/20-16",
            ["v16", "v17", "v18", "v19", "v20"],
            None,
            None,
        ),
        (
            "legacy query form ignored",
            "#/gen/1?v=3&ve=5",
            [],
            None,
            None,
        ),
        (
            "combined path verse + hl text",
            "#/john/3/16?hl=%EC%82%AC%EB%9E%91",
            ["v16"],
            None,
            "사랑",
        ),
        (
            "invalid verse ignored",
            "#/john/3/abc",
            [],
            None,
            None,
        ),
        (
            "same-value range as single verse",
            "#/john/3/16-16",
            ["v16"],
            None,
            None,
        ),
        (
            # 거꾸로 되고 장을 넘는 범위 — 다시 쓴 주소가 「40-36」이 되어 다시 열면 36절만 강조됐다(PR #362 리뷰).
            "reversed and over-range rewritten ascending",
            "#/john/3/40-10",
            [f"v{n}" for n in range(10, 37)],
            r"/john/3/10-36$",
            None,
        ),
        (
            "multi-segment as the app writes it",
            "#/john/3/16-18,20",
            ["v16", "v17", "v18", "v20"],
            None,
            None,
        ),
        (
            # 링크 바로 뒤에 친 쉼표 — 주소에서만 앞뒤 쉼표를 걷는다(사용자 결정 2026-10-21).
            "multi-segment with a trailing comma",
            "#/john/3/16-18,",
            ["v16", "v17", "v18"],
            None,
            None,
        ),
        (
            # 여러 구간은 앱이 쓰는 표기만 강조한다 — 가져오기 검사와 같은 기준(known-issues §15, ADR-040).
            "multi-segment out of order opens the chapter only",
            "#/john/3/20,16-18",
            [],
            None,
            None,
        ),
    ],
)
def test_verse_url(page, label, hash_, expected_ids, hash_re, expected_mark):
    navigate_and_wait(page, hash_)

    ids = highlighted_verse_ids(page)
    assert ids == expected_ids, f"[{label}] highlighted={ids}, expected={expected_ids}"

    if hash_re is not None:
        current = page.evaluate("() => location.pathname")
        assert re.search(hash_re, current), (
            f"[{label}] URL after replaceState: {current!r} — expected match /{hash_re}/"
        )

    if expected_mark is not None:
        marks = page.evaluate(
            "() => Array.from(document.querySelectorAll('mark.search-highlight'))"
            ".map(m => m.textContent)"
        )
        assert expected_mark in marks, f"[{label}] mark {expected_mark!r} not found in {marks}"


# ── 여러 구간 주소의 절 범위 — 앱이 쓰지 않는 표기는 장만 연다(known-issues §15) ─────────────

@pytest.mark.parametrize(
    "spec",
    ["1-4294967296,5", "5,7-4294967296", "1-100000000,5", ",".join(["1-36"] * 1600)],
    ids=["huge-range", "ascending-huge-range", "hundred-million-range", "repeated-segments"],
)
def test_multi_segment_spec_the_app_does_not_write_opens_chapter(browser, spec):
    """처음 여는 링크의 여러 구간에 앱이 쓰지 않는 절 범위가 있으면 강조 없이 장만 연다.

    그전엔 parsePath가 구간을 절 하나하나로 펼쳐, 큰 범위는 「Invalid array length」로 시작 화면에서 멈췄고
    오름차순 큰 범위(5,7-4294967296)는 배열 길이 한도 안이라 42억 칸을 채우다 탭이 죽었다. 1억 절 범위는 30초
    넘게 멈췄다. 같은 구간을 되풀이한 주소는 장이 열렸지만, 탭 바가 스크롤 프레임마다 주소를 다시 읽어 그만큼
    펼쳤다(여기서는 1,600번 — nginx가 기본으로 받는 요청 줄 8KB 안의 길이)."""
    ctx = browser.new_context(service_workers="block")
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    try:
        page.goto(f"{BASE}/john/3/{spec}")
        page.wait_for_selector("article.chapter-text .verse", timeout=5_000)
        # The launch screen fades out after fonts are ready (settings-ui.js dismissLaunchScreen) — wait for it.
        page.wait_for_function("() => document.documentElement.classList.contains('launch-done')", timeout=5_000)
        assert page.locator("article.chapter-text .verse").count() == 36
        assert highlighted_verse_ids(page) == []
        assert errors == [], errors
    finally:
        ctx.close()


def test_in_app_navigation_to_huge_range_draws_chapter(browser):
    """앱 안에서 그런 주소로 가도 장을 그린다 — 검사 없는 1.6.4 이하에서 들인 북마크(그 기기에 남은 것 · 동기화로
    온 것)도 이 길로 연다. 그전엔 route()가 예외로 끝나 앞 화면(창세기 1장)에 머물렀다."""
    ctx = browser.new_context(service_workers="block")
    page = ctx.new_page()
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    try:
        page.goto(f"{BASE}/gen/1")
        page.wait_for_selector("article.chapter-text .verse")
        page.evaluate("() => window.navigate('/john/3/1-4294967296,5')")
        page.wait_for_function(
            "() => document.getElementById('page-title')?.textContent.includes('요한의 복음서 3장')"
            " && document.querySelectorAll('article.chapter-text .verse').length === 36",
            timeout=5_000,
        )
        assert highlighted_verse_ids(page) == []
        assert errors == [], errors
    finally:
        ctx.close()


# ── 보강: 책 목록 / 장 이동 / 장 선택 팝오버 ─────────────────────────────────

@pytest.mark.parametrize(("division", "book_id"), [
    pytest.param("old_testament", "gen", id="many-chapters"),
    pytest.param("deuterocanon", "sir", id="prologue"),   # 머리말이 있는 책도 1장이다(ADR-024 §1)
    pytest.param("new_testament", "jude", id="one-chapter"),
])
def test_book_list_click_opens_first_chapter(browser, division, book_id):
    """성서 목록에서 책을 누르면 장 목록을 거치지 않고 그 책의 1장 본문이 열린다(ADR-024 §1, 사용자 결정 2026-11-30)."""
    ctx = browser.new_context()
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/{division}")
        page.wait_for_selector(".book-list")
        page.locator(f".book-list a[data-book-id='{book_id}']").click()
        page.wait_for_selector("article.chapter-text .verse", timeout=5_000)
        assert page.evaluate("() => location.pathname") == f"/{book_id}/1"
        assert page.locator(".chapter-grid").count() == 0
    finally:
        ctx.close()


def test_book_list_tabs_look_like_the_lectionary_tabs(mobile_context):
    """성서 목록의 구분 탭은 전례독서의 탭 줄과 모양이 같다. 상단 바 맨 아래의 화면 폭 줄이고 아래에 가는 선이 있으며, 탭은 글자만 있고
    고른 탭 아래에 짧은 밑줄이 있다. 헤더 아래의 가는 선도 두 화면에 같이 있다(ADR-024 §1, 사용자 결정 2026-12-02). 전에는 테두리 있는
    카드 안에서 떠 있는 칩이 고른 탭으로 미끄러졌고, 헤더 아래의 선은 숨겼다. 2026-12-24에 구획 단추로 바꿨다가 같은 날 되돌렸다(ADR-099 §5,
    이슈 #1106)."""
    page = mobile_context.new_page()

    def look(path, slot):
        page.goto(f"{BASE}{path}")
        page.wait_for_selector(f"{slot} .top-tab.is-active", timeout=20_000)
        page.wait_for_selector("#launch-screen", state="detached", timeout=5_000)
        return page.evaluate("""slot => {
          const s = document.querySelector(slot), bar = document.getElementById('sticky-group').getBoundingClientRect();
          const box = s.getBoundingClientRect(), tab = s.querySelector('.top-tab'), on = s.querySelector('.top-tab.is-active');
          const cs = (n, p) => getComputedStyle(n, p);
          return {
            row: [Math.round(box.width) === innerWidth, cs(s).borderBottomStyle, cs(s).borderBottomWidth, Math.round(bar.bottom - box.bottom)],
            tab: [tab.getBoundingClientRect().height, cs(tab).fontSize, cs(tab).fontWeight, cs(tab).color, cs(on).color],
            underline: [cs(on, '::after').content, cs(on, '::after').height, cs(on, '::after').backgroundColor],
            hairline: cs(document.getElementById('app-header'), '::after').display,
            chip: s.querySelectorAll('.division-tab-indicator').length,
          };
        }""", slot)

    lect = look("/lectionary/2026-11-26", "#lect-tabs-slot")
    books = look("/old_testament", "#division-tabs-slot")
    assert books == lect, (books, lect)
    assert books["row"] == [True, "solid", "1px", 0], books
    assert books["tab"][0] >= 40 and books["underline"][1] == "2px" and books["hairline"] == "block" and books["chip"] == 0, books


# 프레임마다 고른 탭 밑줄의 가운데(화면 x)를 적는다. 밑줄은 고른 탭의 ::after이고, 미끄러지는 동안에는 계산된 transform이 그 자리를 옮긴다.
# 다시 그린 탭 줄도 같은 선택자로 찾는다.
TRACE_UNDERLINE = """slot => {
  window.__ul = []; window.__ulOn = true;
  const loop = () => {
    const on = document.querySelector(`${slot} .top-tab.is-active`), r = on && on.getBoundingClientRect();
    if (r && r.width) {
      const t = getComputedStyle(on, '::after').transform;
      window.__ul.push(r.left + r.width / 2 + (t && t !== 'none' ? new DOMMatrixReadOnly(t).e : 0));
    }
    if (window.__ulOn) requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}"""
CENTRE = "a => { const r = a.getBoundingClientRect(); return r.left + r.width / 2; }"


def _open_book_sheet(page):
    page.goto(f"{BASE}/search?q=%EC%82%AC%EB%9E%91&in=mark&in=lps")   # 「사랑」, 고른 책은 신약과 성시
    page.locator(".search-pick-btn:visible").first.click(timeout=20_000)
    page.wait_for_selector("#book-filter-sheet:not([hidden]) [role=tab].is-active", timeout=20_000)


# 줄마다 (여는 일, 탭 줄, 누를 탭, 누른 뒤 기다릴 것)
UNDERLINE_ROWS = {
    "books": (lambda p: p.goto(f"{BASE}/old_testament"), "#division-tabs-slot", "a[href='/new_testament']",
              "#division-tabs-slot a[href='/new_testament'][aria-current=page]"),
    "lectionary": (lambda p: (p.goto(f"{BASE}/lectionary/2026-11-26"), p.wait_for_selector(".lectionary", timeout=20_000)),
                   "#lect-tabs-slot", ".lect-tab[href$='office=morning']", ".lect-reading[data-slot='first'] .verse"),
    "sheet": (_open_book_sheet, "#book-filter-sheet", "#book-filter-tab-old_testament", "#book-filter-panel-old_testament:not([hidden])"),
}


@pytest.mark.parametrize("reduced", [False, True], ids=["slide", "reduced-motion"])
@pytest.mark.parametrize("row", list(UNDERLINE_ROWS))
def test_tab_underline_slides_to_the_pressed_tab(mobile_context, row, reduced):
    """탭을 누르면 고른 탭의 밑줄이 앞 탭에서 누른 탭으로 미끄러진다. 성서 목록, 전례독서, 책 선택 시트의 탭 줄이 같다(ADR-024 §1, 사용자
    결정 2026-12-02). 성서 목록과 전례독서는 탭 줄을 다시 그리는데, 다시 그린 줄의 밑줄도 앞 탭의 자리에서 온다(전례독서는 누를 때 시작한
    움직임을 이어 간다). 움직임 줄이기 설정이면 바로 옮긴다. 전에는 밑줄이 누른 탭 아래에 바로 나타났다."""
    page = mobile_context.new_page()
    if reduced:
        page.emulate_media(reduced_motion="reduce")
    open_row, slot, target, landed = UNDERLINE_ROWS[row]
    open_row(page)
    page.wait_for_selector(f"{slot} .top-tab.is-active", timeout=20_000)
    # 움직임 줄이기 설정에서는 시작 화면이 사라지는 움직임이 없어 그 요소가 남는다(투명하고 누를 수 없다)
    page.wait_for_selector("html.launch-done" if reduced else "#launch-screen", state="attached" if reduced else "detached", timeout=5_000)
    # 프레임마다 볼 수 있게 움직임을 늘린다(--duration-base 0.25초 → 1.2초)
    page.evaluate("document.documentElement.style.setProperty('--duration-base', '1.2s')")
    old = page.eval_on_selector(f"{slot} .top-tab.is-active", CENTRE)
    new = page.eval_on_selector(f"{slot} {target}", CENTRE)
    page.evaluate(TRACE_UNDERLINE, slot)
    page.wait_for_timeout(100)
    page.locator(f"{slot} {target}").click()
    page.wait_for_selector(landed, timeout=20_000)
    page.wait_for_timeout(1_600)
    trace = page.evaluate("() => { window.__ulOn = false; return window.__ul; }")
    assert abs(trace[0] - old) < 1 and abs(trace[-1] - new) < 1, (old, new, trace[0], trace[-1])
    steps = [b - a for a, b in zip(trace, trace[1:])]
    between = [x for x in trace if min(old, new) + 2 < x < max(old, new) - 2]
    if reduced:
        assert not between, between
        return
    # 앞 탭에서 누른 탭 쪽으로만 움직이고(되돌아가거나 다시 시작하지 않는다), 한 번에 건너뛰지 않으며, 그 사이를 지난다
    toward = 1 if new > old else -1
    assert min(s * toward for s in steps) > -0.5, steps
    assert max(abs(s) for s in steps) < abs(new - old) / 4, steps
    assert len(between) >= 20, trace


def test_lectionary_tab_underline_keeps_sliding_when_the_row_is_drawn_again(mobile_context):
    """전례독서는 누른 탭을 바로 고른 탭으로 보이며 밑줄을 미끄러뜨리고(`markTab`), 본문을 받으면 탭 줄을 다시 그린다. 다시 그린 줄은 움직임을
    처음부터 다시 시작하지 않고 누른 때 시작한 움직임을 이어 간다. 다시 시작하면 느린 통신에서 밑줄이 중간에 멈칫했다가 다시 출발한다."""
    page = mobile_context.new_page()
    page.goto(f"{BASE}/lectionary/2026-11-26")
    page.wait_for_selector(".lectionary", timeout=20_000)
    page.wait_for_selector("#launch-screen", state="detached", timeout=5_000)
    # 본문의 장을 받는 동안 움직임이 끝나지 않게 길게 늘린다(받는 요청마다 0.5초 늦춘다)
    page.evaluate("document.documentElement.style.setProperty('--duration-base', '4s')")

    def slow(route):
        page.wait_for_timeout(500)
        route.continue_()

    page.route("**/data/bible/**", slow)   # 아침기도의 시편과 독서는 아직 받지 않았다
    # 프레임마다 밑줄의 움직임이 어디까지 갔는지(ms)와 그때의 탭 줄을 적는다
    page.evaluate("""() => {
      window.__slide = []; const rows = [];
      const look = () => {
        const on = document.querySelector('#lect-tabs-slot .top-tab.is-active'), row = on?.closest('.lect-tabs');
        const a = document.getAnimations().find((x) => x.effect && x.effect.target === on && x.effect.pseudoElement === '::after');
        if (a) { if (!rows.includes(row)) rows.push(row); window.__slide.push([rows.indexOf(row), Math.round(Number(a.currentTime))]); }
        requestAnimationFrame(look);
      };
      requestAnimationFrame(look); }""")
    page.locator("#lect-tabs-slot .lect-tab[href$='office=morning']").click()
    page.wait_for_selector(".lect-reading[data-slot='first'] .verse", timeout=20_000)
    page.wait_for_function("() => window.__slide.some(([row]) => row === 1)", timeout=5_000)
    slide = page.evaluate("window.__slide")
    before = [t for row, t in slide if row == 0]
    after = [t for row, t in slide if row == 1]
    # 탭 줄은 누른 지 0.5초가 지나서 다시 그렸고, 새 줄의 밑줄은 앞 줄에서 마지막으로 보인 자리부터 이어 간다. 시작한 시각을 비교하지 않는다. 화면을 그리느라
    # 멈춘 시간만큼 늦어지는 것이 맞고(그동안 밑줄도 멈춰 보인다), 그 시간은 PC의 부하에 따라 다르다(#1063)
    assert before and before[-1] > 400, slide[-5:]
    assert after[0] >= before[-1] - 1, (before[-3:], after[:3])


def _tab_centre(page, key):
    return page.eval_on_selector(f"#lect-tabs-slot .lect-tab[data-focus-key='tab:{key}']", CENTRE)


def _assert_slides(trace, old, new):
    """밑줄의 가운데가 old에서 new 쪽으로만, 건너뛰지 않고 그 사이를 지나 움직였다."""
    assert abs(trace[0] - old) < 1 and abs(trace[-1] - new) < 1, (old, new, trace[0], trace[-1])
    steps = [b - a for a, b in zip(trace, trace[1:])]
    toward = 1 if new > old else -1
    assert min(s * toward for s in steps) > -0.5, steps
    assert max(abs(s) for s in steps) < abs(new - old) / 4, steps
    assert len([x for x in trace if min(old, new) + 2 < x < max(old, new) - 2]) >= 20, trace


@pytest.mark.parametrize(("hour", "tab", "before"), [
    pytest.param(7, "morning", "evening", id="morning"),
    pytest.param(12, "eucharist", "morning", id="eucharist"),
    pytest.param(18, "evening", "eucharist", id="evening"),
])
def test_lectionary_opened_by_the_hour_slides_from_the_hour_before(mobile_context, hour, tab, before):
    """캘린더 목록의 줄로 연 전례독서는 탭 줄의 밑줄이 앞 시간대의 탭에서 시각으로 고른 탭으로 천천히 온다. 아침기도는 전날 밤의 저녁기도에서,
    감사성찬례는 아침기도에서, 저녁기도는 감사성찬례에서 온다(ADR-066 §4, 사용자 결정 2026-12-02). 전에는 고른 탭 아래에 바로 나타났다."""
    page = mobile_context.new_page()
    page.clock.set_fixed_time(datetime.datetime(2026, 11, 17, hour))
    page.goto(f"{BASE}/calendar/list/2026-11-26")
    page.wait_for_selector(".cal-rows", timeout=20_000)
    page.wait_for_selector("#launch-screen", state="detached", timeout=5_000)
    page.evaluate("document.documentElement.style.setProperty('--duration-slow', '1.2s')")   # 0.4초 → 프레임마다 보게
    page.evaluate(TRACE_UNDERLINE, "#lect-tabs-slot")
    page.locator('li[data-date="2026-11-26"] a.cal-row').click()
    page.wait_for_selector(f"#lect-tabs-slot .lect-tab[data-focus-key='tab:{tab}'].is-active", timeout=20_000)
    old, new = _tab_centre(page, before), _tab_centre(page, tab)
    page.wait_for_timeout(1_800)
    _assert_slides(page.evaluate("() => { window.__ulOn = false; return window.__ul; }"), old, new)


@pytest.mark.parametrize(("query", "slides"), [
    pytest.param("office=auto", True, id="by-the-hour"),
    pytest.param("office=evening", False, id="tab-in-the-address"),
])
def test_lectionary_opened_by_the_hour_at_launch_slides_after_the_launch_screen(mobile_context, query, slides):
    """시각으로 탭을 고르는 주소(`office=auto`, 캘린더 목록의 줄과 「오늘」의 주소)로 앱을 열면 시작 화면이 사라진 뒤에 밑줄이 앞 시간대의
    탭에서 온다. 전에는 설정 「시작 화면」의 「전례독서」가 이 주소로 열었다(ADR-090 §4가 없앴다). 시작 화면이 덮고 있는 동안
    움직이면 보이지 않는다. 주소에 탭이 적혀 있으면(새로 고침, 받은 링크) 움직이지 않는다(ADR-066 §4)."""
    page = mobile_context.new_page()
    page.clock.set_fixed_time(datetime.datetime(2026, 11, 17, 18))
    # 문서를 받자마자 프레임마다 적는다. 밑줄의 가운데와 그때 시작 화면이 있었는가
    page.add_init_script("""(() => {
      window.__ul = []; window.__ulOn = true;
      const loop = () => {
        // 문서가 막 생긴 때는 html 요소가 아직 없을 수 있다
        document.documentElement?.style.setProperty('--duration-slow', '1.2s');
        const on = document.querySelector('#lect-tabs-slot .top-tab.is-active'), r = on && on.getBoundingClientRect();
        if (r && r.width) {
          const t = getComputedStyle(on, '::after').transform;
          window.__ul.push([r.left + r.width / 2 + (t && t !== 'none' ? new DOMMatrixReadOnly(t).e : 0), !!document.getElementById('launch-screen')]);
        }
        if (window.__ulOn) requestAnimationFrame(loop);
      };
      requestAnimationFrame(loop);
    })()""")
    page.goto(f"{BASE}/lectionary/2026-11-26?{query}")
    page.wait_for_selector("#lect-tabs-slot .lect-tab[data-focus-key='tab:evening'].is-active", timeout=20_000)
    page.wait_for_selector("#launch-screen", state="detached", timeout=10_000)
    old, new = _tab_centre(page, "eucharist"), _tab_centre(page, "evening")
    page.wait_for_timeout(1_800)
    trace = page.evaluate("() => { window.__ulOn = false; return window.__ul; }")
    under_launch = [x for x, launch in trace if launch]
    after = [x for x, launch in trace if not launch]
    assert under_launch and after, trace
    if not slides:
        assert all(abs(x - new) < 1 for x, _ in trace), trace
        return
    assert all(abs(x - old) < 1 for x in under_launch), under_launch   # 시작 화면이 덮는 동안은 앞 시간대의 탭 아래에 있다
    _assert_slides([x for x, _ in trace], old, new)


@pytest.mark.parametrize(("book_id", "href"), [
    pytest.param("matt", "/matt/5?resume=1", id="last-read-book"),
    pytest.param("mark", "/mark/1", id="other-book"),
])
def test_book_list_sends_the_last_read_book_without_a_record_to_its_last_read_place(browser, book_id, href):
    """읽기 기록이 없는 책이 마지막에 읽은 책이면 `?resume=1` 주소로 읽던 장과 절에 가고(이어 읽기 배너는 ADR-090 §7로 없앴다), 이어 읽기의 자리도 그대로다.
    이 기능 전부터 쓰던 사용자가 업데이트한 뒤 읽던 책을 누르면 1장으로 가서 이어 읽기의 자리까지 1장으로 바뀌었다(ADR-069 §4,
    사용자 결정 2026-12-04). 다른 책은 읽던 위치이고 기록이 없으니 1장이다. 기록이 있는 책은 test_reading_progress.py가 본다."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE
                        + "localStorage.setItem('bible-last-read', JSON.stringify({bookId: 'matt', chapter: 5, verse: 3}));")
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/new_testament")
        page.wait_for_selector(".book-list")
        page.locator(f".book-list a[data-book-id='{book_id}']").click()
        page.wait_for_selector("article.chapter-text .verse", timeout=5_000)
        assert page.evaluate("() => location.pathname + location.search") == href
        if book_id == "matt":
            page.wait_for_timeout(1500)   # 읽던 절로 옮긴 뒤 스크롤을 따라 절을 적는 처리(0.5초 뒤)가 지날 시간
            assert page.evaluate("() => JSON.parse(localStorage.getItem('bible-last-read'))") == {
                "bookId": "matt", "chapter": 5, "verse": 3}
    finally:
        ctx.close()


def test_chapter_list_click_loads_chapter(browser):
    """장 목록(`/gen`)은 성서 목록에서 가지 않지만 실패 화면의 「장 목록」과 공유된 주소로 온다. 그 목록에서 장을 누르면 본문이 열린다."""
    ctx = browser.new_context()
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/gen")
        page.wait_for_selector(".chapter-grid")
        page.locator(".chapter-grid a[href='/gen/2']").click()
        page.wait_for_selector("article.chapter-text .verse", timeout=5_000)
        assert page.evaluate("() => location.pathname") == "/gen/2"
    finally:
        ctx.close()


def test_home_btn_focuses_book_just_read(browser):
    """장(gen/1)에서 상단 바의 「성서」 탭 클릭 → 책 목록의 창세기 항목에 포커스(ADR-043 §3, ADR-090 §3 — 그전엔 제목 줄의 집 단추,
    그다음엔 「홈」 자리의 탭)."""
    ctx = browser.new_context()
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/gen/1")
        page.wait_for_selector("article.chapter-text .verse")

        # 「성서」 tab → back up to the book list
        page.locator("#header-bible").click()
        page.wait_for_selector(".book-list", timeout=5_000)

        # The Genesis list item should now hold focus, in context.
        focused = page.evaluate(
            "() => document.activeElement && document.activeElement.getAttribute('data-book-id')"
        )
        assert focused == "gen", f"Expected focus on gen, got {focused!r}"
    finally:
        ctx.close()


@pytest.mark.parametrize("path", ["lps/23", "cant"])
def test_home_btn_on_liturgical_book_lands_on_its_tab(browser, path):
    """전례시편 장과 송가 장 목록에서 상단 바의 「성서」 탭 → 성서 목록(/bible)의 「성시」 묶음(ADR-099 §5).
    「/」는 홈이다(ADR-090 §2).

    `/liturgical`이 탭이 되기 전에는 그 주소가 「해당 성서를 찾을 수 없습니다.」였다(PR #353 리뷰, 2026-10-17 —
    views.js bookListPath)."""
    ctx = browser.new_context()
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/{path}")
        page.wait_for_selector("#page-title .title-picker-btn, #page-title")
        page.locator("#header-bible").click()
        page.wait_for_selector(".book-list", timeout=5_000)
        assert page.evaluate("() => location.pathname") == "/bible"
        assert page.locator("#app .empty-state").count() == 0
    finally:
        ctx.close()


# ── 성서 화면의 실패 화면(ADR-024 §6, known-issues §13.1) ─────────────────────
# 그전엔 `route()`가 본문만 오류 한 줄(`.error`)로 바꿔 앞 화면의 머리(「요한의 복음서 3장」), 장 선택, 오디오 바가 남았다.
# 이제 캘린더와 같은 전체 화면 실패다. 머리는 그 책의 장 목록 머리, 책을 모르면 성서 목록의 머리다(사용자 결정 2026-11-07).

LAST_READ = "() => JSON.parse(localStorage.getItem('bible-last-read') || 'null')"
AUDIO_BAR_HIDDEN = "() => document.getElementById('audio-bar').hidden"
ANNOUNCED = "t => document.getElementById('a11y-announce').textContent === t"


def _failure_context(browser):
    """서비스 워커를 막는다. `page.route`는 서비스 워커가 처리한 요청을 가로채지 못한다."""
    ctx = browser.new_context(service_workers="block")
    ctx.add_init_script(CLEAR_APP_STORAGE)
    # The local server has no mp3: a 404 would take the bar away (ADR-016 D4) before the check that it goes down.
    ctx.add_init_script(_KEEP_AUDIO_BAR)
    return ctx


def _failure(page):
    """실패 화면의 제목, 부제, 다음 행동(링크면 주소)."""
    page.wait_for_selector("#app .empty-state-title", timeout=8_000)
    return page.evaluate("""() => {
      const action = document.querySelector('#app .state-action > a, #app .state-action > button');
      return {
        title: document.querySelector('#app .empty-state-title').textContent,
        subtitle: document.querySelector('#app .empty-state-subtitle').textContent,
        action: action?.textContent ?? null,
        href: action?.getAttribute('href') ?? null,
      };
    }""")


def _open_chapter_with_audio_bar(page, path="/john/3"):
    page.goto(f"{BASE}{path}")
    page.wait_for_selector("article.chapter-text .verse", timeout=8_000)
    page.wait_for_selector("#audio-bar:not([hidden]) .audio-player", state="attached")


def test_missing_chapter_shows_the_book_head(browser):
    """장을 읽다(오디오 바가 보인다) 없는 장(/john/99)으로 가면 그 책의 장 목록 머리와 실패 화면이다. 앞 장의 제목, 장 선택,
    오디오 바가 남지 않고, 「장 목록」을 누르면 그 책의 장 목록이다. 실패한 주소는 읽던 위치가 되지 않는다."""
    ctx = _failure_context(browser)
    page = ctx.new_page()
    try:
        _open_chapter_with_audio_bar(page)
        page.evaluate("() => window.navigate('/john/99')")
        assert _failure(page) == {
            "title": "요한의 복음서에는 99장이 없습니다",
            "subtitle": "‘장 목록’을 눌러 다른 장을 골라 주세요.",
            "action": "장 목록",
            "href": "/john",
        }
        assert page.get_attribute("#page-title", "aria-label") == "요한의 복음서"
        assert page.locator("#page-title .title-picker-btn").count() == 0
        assert page.locator("#page-title .title-home-btn").count() == 0   # 성서 목록으로 가는 길은 상단 바의 「성서」 탭이다(ADR-043 §3)
        assert page.evaluate(AUDIO_BAR_HIDDEN) is True
        assert page.evaluate("() => document.title") == "요한의 복음서 — Via Media"
        page.wait_for_function(ANNOUNCED, arg="요한의 복음서 — 요한의 복음서에는 99장이 없습니다")
        assert page.locator("#app .error").count() == 0
        assert page.evaluate(LAST_READ) == {"bookId": "john", "chapter": 3, "verse": None}
        page.locator("#app .state-action a").click()
        page.wait_for_selector(".chapter-grid", timeout=5_000)
        assert page.evaluate("() => location.pathname") == "/john"
    finally:
        ctx.close()


def test_missing_psalm_says_pyeon(browser):
    """시편은 장 대신 편이다(`chUnit`). 「시편에는 151편이 없습니다」와 「편 목록」이다. 처음 여는 주소여도 런치 화면이
    닫히고, 읽던 위치는 생기지 않는다."""
    ctx = _failure_context(browser)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/ps/151")
        assert _failure(page) == {
            "title": "시편에는 151편이 없습니다",
            "subtitle": "‘편 목록’을 눌러 다른 편을 골라 주세요.",
            "action": "편 목록",
            "href": "/ps",
        }
        page.wait_for_function("() => document.documentElement.classList.contains('launch-done')", timeout=5_000)
        assert page.evaluate(LAST_READ) is None
    finally:
        ctx.close()


def test_unknown_path_shows_the_book_list_head(browser):
    """없는 경로(/xyz)는 성서 목록의 머리(「성서 & 성시」, ADR-099 §5)에 「없는 주소입니다」다. 문서 제목은 앱 이름(ADR-090 §9)이다.
    「성서 목록」을 누르면 성서 목록이다."""
    ctx = _failure_context(browser)
    page = ctx.new_page()
    try:
        _open_chapter_with_audio_bar(page)
        page.evaluate("() => window.navigate('/xyz')")
        assert _failure(page) == {
            "title": "없는 주소입니다",
            "subtitle": "‘성서 목록’을 눌러 책을 골라 주세요.",
            "action": "성서 목록",
            "href": "/bible",   # 「/」는 홈이다(ADR-090 §2)
        }
        assert page.evaluate("() => document.getElementById('page-title').textContent") == "성서 & 성시"
        assert page.locator("#page-title .title-home-btn").count() == 0
        assert page.evaluate(AUDIO_BAR_HIDDEN) is True
        assert page.evaluate("() => document.title") == "Via Media"
        page.wait_for_function(ANNOUNCED, arg="성서 & 성시 — 없는 주소입니다")
        assert page.evaluate(LAST_READ)["chapter"] == 3
        page.locator("#app .state-action a").click()
        page.wait_for_selector(".book-list", timeout=5_000)
        assert page.evaluate("() => location.pathname") == "/bible"
    finally:
        ctx.close()


@pytest.mark.parametrize("path", ["john/abc", "john/", "john/0", "john/prologue"])
def test_no_such_page_in_a_book(browser, path):
    """책은 있고 그 뒤가 없는 주소는 그 책의 머리에 「없는 주소입니다」와 「장 목록」이다. 숫자가 아니거나 1보다 작은 장,
    머리말이 없는 책의 머리말이 그렇다(「요한의 복음서에는 abc장이 없습니다」는 어색하다). 자료를 요청하지 않는다. 숫자가 아닌
    장은 예전에 `john-NaN.json`을 요청했고(PR #353 리뷰), 머리말은 `john-prologue.json`을 받지 못해 「데이터를 불러올 수
    없습니다.」였다."""
    ctx = _failure_context(browser)
    page = ctx.new_page()
    bible_requests = []
    page.on("request", lambda r: "/data/bible/" in r.url and bible_requests.append(r.url))
    try:
        page.goto(f"{BASE}/{path}")
        assert _failure(page) == {
            "title": "없는 주소입니다",
            "subtitle": "‘장 목록’을 눌러 장을 골라 주세요.",
            "action": "장 목록",
            "href": "/john",
        }
        assert page.get_attribute("#page-title", "aria-label") == "요한의 복음서"
        assert bible_requests == [], bible_requests
    finally:
        ctx.close()


def test_chapter_not_received_shows_reload(browser):
    """받아 두지 않은 장을 받지 못하면(오프라인) 캘린더와 같은 「다시 불러오기」 화면이다. 머리는 그 책의 장 목록 머리이고 앞 장의
    오디오 바가 남지 않는다. 받지 못한 장은 읽던 위치가 되지 않는다. 누르면 페이지를 새로 고쳐 그 장이 열린다."""
    ctx = _failure_context(browser)
    page = ctx.new_page()
    try:
        _open_chapter_with_audio_bar(page)
        page.route("**/data/bible/john-4.json", lambda route: route.abort())
        page.evaluate("() => window.navigate('/john/4')")
        assert _failure(page) == {
            "title": "성서 자료를 불러오지 못했습니다",
            "subtitle": "네트워크 연결을 확인한 뒤 ‘다시 불러오기’를 눌러 주세요.",
            "action": "다시 불러오기",
            "href": None,
        }
        assert page.get_attribute("#page-title", "aria-label") == "요한의 복음서"
        assert page.locator("#page-title .title-picker-btn").count() == 0
        assert page.evaluate(AUDIO_BAR_HIDDEN) is True
        page.wait_for_function(ANNOUNCED, arg="요한의 복음서 — 성서 자료를 불러오지 못했습니다")
        assert page.evaluate(LAST_READ)["chapter"] == 3
        button = page.locator("#app .state-action button")
        assert button.bounding_box()["height"] >= 44
        page.unroute("**/data/bible/john-4.json")
        button.click()
        page.wait_for_selector("article.chapter-text .verse", timeout=8_000)
        assert page.evaluate("() => location.pathname") == "/john/4"
        assert page.evaluate("() => performance.getEntriesByType('navigation')[0].type") == "reload"
    finally:
        ctx.close()


def test_book_list_not_received_shows_the_book_list_head(browser):
    """성서 목록(books.json)을 받지 못하면 책을 모르므로 성서 목록의 머리에 「다시 불러오기」 화면이다."""
    ctx = _failure_context(browser)
    page = ctx.new_page()
    try:
        page.route("**/data/books.json", lambda route: route.abort())
        page.goto(f"{BASE}/john/3")
        assert _failure(page)["title"] == "성서 자료를 불러오지 못했습니다"
        assert page.evaluate("() => document.getElementById('page-title').textContent") == "성서 & 성시"
        assert page.locator("#app .state-action button").inner_text() == "다시 불러오기"
    finally:
        ctx.close()


def test_chapter_nav_next_btn_navigates(browser):
    """현재 장(gen/1)에서 장 끝의 다음 장 링크 클릭 → gen/2 로드. 장 끝의 링크는 휴대폰에만 있다(ADR-099 §1)."""
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, is_mobile=True, has_touch=True)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/gen/1")
        page.wait_for_selector("article.chapter-text .verse")

        next_link = page.locator(".chapter-nav a").last
        next_link.click()
        page.wait_for_selector("article.chapter-text .verse", timeout=5_000)

        current = page.evaluate("() => location.pathname")
        assert current == "/gen/2", f"Expected /gen/2, got {current!r}"
    finally:
        ctx.close()


def test_chapter_picker_opens_and_navigates(browser):
    """장 선택 버튼 클릭 → 팝오버 열림 → 5장 선택 → gen/5 로드."""
    ctx = browser.new_context()
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/gen/1")
        page.wait_for_selector("article.chapter-text .verse")

        page.get_by_role("button", name="창세기 1장, 장 선택", exact=True).click()
        page.wait_for_selector(".chapter-popover:not([hidden])", timeout=2_000)

        page.locator(".chapter-popover .popover-item[href='/gen/5']").click()
        page.wait_for_selector("article.chapter-text .verse", timeout=5_000)

        current = page.evaluate("() => location.pathname")
        assert current == "/gen/5", f"Expected /gen/5, got {current!r}"
    finally:
        ctx.close()



def test_chapter_picker_drops_below_bar_on_phone(browser):
    """작은 화면의 장 고르기 판은 상단 바 바로 아래로 화면 폭에 내려와 본문을 밀어 내고, 장을 고르면 새 장이 제자리에 그려진 채 접혀 올라간다
    (ADR-062 §6). 판이 열린 동안 본문을 눌러도 닫히지 않고, 제목을 다시 누르면 닫힌다."""
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, is_mobile=True, has_touch=True)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/gen/1")
        page.wait_for_selector("article.chapter-text .verse")
        page.locator(".title-picker-btn").click()
        page.wait_for_selector(".chapter-popover:not([hidden])", timeout=2_000)
        page.wait_for_timeout(400)
        box = page.evaluate("""() => {
            const p = document.querySelector('.chapter-popover').getBoundingClientRect();
            const bar = document.getElementById('sticky-group').getBoundingClientRect();
            const shift = new DOMMatrixReadOnly(getComputedStyle(document.getElementById('app')).transform).m42;
            return { top: p.top, barBottom: bar.bottom, left: p.left, width: p.width, vw: innerWidth, bottom: p.bottom, shift,
                     pushed: document.documentElement.classList.contains('drop-push'),
                     inTitle: !!document.querySelector('#page-title .chapter-popover') }; }""")
        assert not box["inTitle"]
        assert abs(box["top"] - box["barBottom"]) < 1
        assert box["left"] == 0 and box["width"] == box["vw"]
        assert box["pushed"]
        # 본문의 위 끝이 판의 아래 끝(구분선 1px 안쪽)까지 밀려났다
        assert abs(box["barBottom"] + box["shift"] - (box["bottom"] - 1)) < 1

        # 밀려난 본문을 눌러도 닫히지 않는다
        page.mouse.click(box["vw"] / 2, box["bottom"] + 40)
        assert page.locator(".chapter-popover").is_visible()

        # 열린 동안 제목은 책과 장의 두 단추다. 채워진 장 단추를 누르면 접혀 올라가고 본문이 제자리로 온다(ADR-099 §3)
        page.locator('#page-title .title-pick-chip[data-pick="chapter"]').click()
        page.wait_for_selector(".chapter-popover", state="hidden", timeout=2_000)
        page.wait_for_function("() => getComputedStyle(document.getElementById('app')).transform === 'none'", timeout=2_000)

        # 장을 고르면 그 장으로 가고, 새 장은 밀려나지 않은 자리에 그린다
        page.locator(".title-picker-btn").click()
        page.wait_for_selector(".chapter-popover:not([hidden])", timeout=2_000)
        page.locator(".chapter-popover .popover-item[href='/gen/5']").click()
        page.wait_for_function("() => location.pathname === '/gen/5'", timeout=5_000)
        assert not page.evaluate("document.documentElement.classList.contains('drop-push')")
        page.wait_for_selector(".chapter-popover", state="hidden", timeout=2_000)
        assert page.locator(".title-picker-btn").get_attribute("aria-expanded") == "false"
    finally:
        ctx.close()


@pytest.mark.parametrize("width, font", [(MOBILE_VIEWPORT["width"], None), (320, 24)], ids=["phone", "narrow-largest-font"])
def test_chapter_picker_shows_the_prologue_as_a_cell_like_the_chapters(browser, width, font):
    """집회서의 장 고르기 판은 머리말을 1장 앞의 첫 칸으로, 장의 칸과 같은 크기로 보인다(사용자 결정 2026-12-07). 전체 폭의 행이던
    때는 뒤쪽 장에서 연 판이 지금 장을 가운데에 두느라 머리말이 위로 밀려 보이지 않았다. 가장 좁은 화면과 가장 큰 글자에서도 글자가
    칸 안에 있고, 누르면 머리말로 간다."""
    ctx = browser.new_context(viewport={"width": width, "height": MOBILE_VIEWPORT["height"]}, is_mobile=True, has_touch=True)
    if font:
        ctx.add_init_script(f"localStorage.setItem('bible-font-size', '{font}');")
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/sir/1")
        page.wait_for_selector("article.chapter-text .verse")
        if font:
            assert page.evaluate("getComputedStyle(document.documentElement).fontSize") == f"{font}px"
        page.locator(".title-picker-btn").click()
        page.wait_for_selector(".chapter-popover:not([hidden])", timeout=2_000)
        cells = page.evaluate("""() => {
            const grid = document.querySelector('.chapter-popover .popover-grid');
            const box = (e) => { const r = e.getBoundingClientRect(); return { top: r.top, width: r.width, height: r.height }; };
            const pro = grid.firstElementChild, one = grid.querySelector("a[href='/sir/1']");
            const text = document.createRange();
            text.selectNodeContents(pro);
            return { prologue: pro.matches('.popover-prologue'), next: pro.nextElementSibling === one, pro: box(pro), one: box(one),
                     textWidth: text.getBoundingClientRect().width, inner: pro.clientWidth }; }""")
        assert cells["prologue"] and cells["next"], cells
        assert abs(cells["pro"]["width"] - cells["one"]["width"]) < 0.5, cells
        assert abs(cells["pro"]["height"] - cells["one"]["height"]) < 0.5, cells
        assert abs(cells["pro"]["top"] - cells["one"]["top"]) < 0.5, cells
        assert cells["textWidth"] <= cells["inner"], cells

        page.locator(".chapter-popover .popover-prologue").click()
        page.wait_for_selector("article.prologue-text", timeout=5_000)
        assert page.evaluate("location.pathname") == "/sir/prologue"
    finally:
        ctx.close()


def test_prologue_title_opens_the_chapter_picker(browser):
    """머리말 화면의 제목도 장 고르기 판을 연다(사용자 결정 2026-12-07). 판에서는 머리말 칸이 지금 칸이고 그 칸이 보이며, 장을 누르면
    그 장으로 간다. 북마크는 장과 절에만 있어 머리말 화면에는 리본이 없고, 제목 줄에는 성서 화면마다 있는 북마크 목록 단추만 있다
    (ADR-096 §5). 머리말 본문은 장 본문과 같은 글자 크기다(사용자 보고
    2026-12-07. 전에는 한 단계 작았다)."""
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, is_mobile=True, has_touch=True)
    page = ctx.new_page()
    body_size = "(sel) => getComputedStyle(document.querySelector(sel)).fontSize"
    try:
        page.goto(f"{BASE}/sir/prologue")
        page.wait_for_selector("article.prologue-text")
        prologue_size = page.evaluate(body_size, "article.prologue-text")
        btn = page.locator("#page-title .title-picker-btn")
        assert btn.inner_text().strip() == "집회서 머리말"
        # 보이는 제목이 단추의 이름 안에 있어 음성 제어가 「집회서 머리말」로 누를 수 있다(WCAG 2.5.3)
        # 제목 줄 안에서만 센다. 오디오 바의 「플레이어 열기, 집회서 머리말, …」은 녹음을 받지 못한 것을 알기 전까지 함께 있다(#1063)
        assert page.locator("#page-title").get_by_role("button", name="집회서 머리말").count() == 1
        assert page.locator("#page-title .title-bookmark-btn").count() == 1
        assert page.locator("#chapter-ribbon").is_hidden()
        btn.click()
        page.wait_for_selector(".chapter-popover:not([hidden])", timeout=2_000)
        assert btn.get_attribute("aria-expanded") == "true"
        current = page.locator(".chapter-popover .popover-item.current")
        assert current.count() == 1
        assert current.get_attribute("href") == "/sir/prologue"
        assert current.get_attribute("aria-current") == "true"
        assert current.is_visible()

        page.locator(".chapter-popover .popover-item[href='/sir/3']").click()
        page.wait_for_function("() => location.pathname === '/sir/3'", timeout=5_000)
        page.wait_for_selector(".chapter-popover", state="hidden", timeout=2_000)
        assert page.locator("#page-title .title-picker-btn").inner_text().strip() == "집회서 3장"
        page.wait_for_selector("article.chapter-text .verse")
        assert page.evaluate(body_size, "article.chapter-text") == prologue_size
    finally:
        ctx.close()


_PANEL_EDGE = """() => { const p = document.querySelector('.chapter-popover'); const cs = getComputedStyle(p); const line = getComputedStyle(p, '::after');
    const probe = document.body.appendChild(document.createElement('div'));
    probe.style.cssText = 'box-shadow: var(--shadow-3); background: var(--border)';
    const want = { shadow: getComputedStyle(probe).boxShadow, border: getComputedStyle(probe).backgroundColor };
    probe.remove();
    const backing = document.querySelector('.drop-backing');
    const t = getComputedStyle(document.getElementById('app')).transform;
    return { shadow: cs.boxShadow, clip: cs.clipPath, lineImage: line.backgroundImage, lineColor: line.backgroundColor, lineHeight: line.height,
             lineWidth: parseFloat(line.width), width: p.getBoundingClientRect().width, bottom: p.getBoundingClientRect().bottom,
             backingShadow: backing ? getComputedStyle(backing).boxShadow : null, backingClip: backing ? getComputedStyle(backing).clipPath : null,
             backingBottom: backing ? backing.getBoundingClientRect().bottom : null,
             appTop: document.getElementById('sticky-group').getBoundingClientRect().bottom + (t && t !== 'none' ? new DOMMatrixReadOnly(t).m42 : 0), want }; }"""

# 판이 펼쳐지거나 접히는 동안 프레임마다, 판이 보이는 아래 끝(자르기)과 밀려난 본문의 위 끝이 얼마나 떨어져 있는지 모은다
_PANEL_VS_TEXT = """() => new Promise((resolve) => { const p = document.querySelector('.chapter-popover'); const gaps = [];
    const step = () => { const moving = p.getAnimations().some((a) => /^drop-panel-(in-down|out-up)$/.test(a.animationName));
        if (!moving || p.hidden) return resolve(gaps);
        const m = getComputedStyle(p).clipPath.match(/inset\\(0px 0px ([\\d.]+)%\\)/); const r = p.getBoundingClientRect();
        const t = getComputedStyle(document.getElementById('app')).transform;
        const text = document.getElementById('sticky-group').getBoundingClientRect().bottom + (t && t !== 'none' ? new DOMMatrixReadOnly(t).m42 : 0);
        if (m) gaps.push(Math.round((r.bottom - r.height * Number(m[1]) / 100 - text) * 10) / 10);
        requestAnimationFrame(step); };
    requestAnimationFrame(step); })"""


@pytest.mark.parametrize("theme", ["light", "dark"])
def test_chapter_picker_on_phone_has_a_shadow_below_and_a_line_to_both_ends(browser, theme):
    """작은 화면의 장 고르기 판은 아래 선이 양 끝까지 한 색으로 이어지고, 판 아래에 스크롤한 상단 바와 같은 그림자가 있다(사용자 결정
    2026-12-05). 그림자는 밀려난 본문과 같이 움직이는 바탕에 있어 아래로만 보이고, 펼치고 접는 동안 판의 끝과 본문이 같은 속도로
    움직인다(코드 리뷰 2026-12-05). 판을 닫으면 그림자도 없다. 캘린더의 달력은 그대로다(test_calendar_view.py가 본다)."""
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, is_mobile=True, has_touch=True)
    ctx.add_init_script(f"localStorage.setItem('bible-theme', '{theme}');")
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/gen/1")
        page.wait_for_selector("article.chapter-text .verse")
        assert page.evaluate("() => document.documentElement.dataset.theme") == theme
        page.locator(".title-picker-btn").click()
        page.wait_for_selector(".chapter-popover:not([hidden])", timeout=2_000)
        opening = page.evaluate(_PANEL_VS_TEXT)
        assert len(opening) >= 3 and max(abs(g) for g in opening) <= 4, opening   # 판의 끝이 본문보다 앞서거나 뒤처지지 않는다
        page.wait_for_function("() => !document.querySelector('.chapter-popover').getAnimations().length", timeout=2_000)
        page.wait_for_timeout(300)
        edge = page.evaluate(_PANEL_EDGE)
        assert edge["shadow"] == "none" and edge["clip"] == "none", edge             # 판 자신은 자르지 않고 그림자도 없다
        assert edge["backingShadow"] == edge["want"]["shadow"] != "none", edge
        assert edge["backingClip"] == "inset(0px 0px -32px)", edge                    # 위와 양옆은 자르고 아래로만 남긴다
        assert abs(edge["backingBottom"] - edge["appTop"]) < 0.01 and abs(edge["backingBottom"] - (edge["bottom"] - 1)) < 1, edge
        assert edge["lineImage"] == "none" and edge["lineColor"] == edge["want"]["border"], edge
        assert edge["lineHeight"] == "1px" and edge["lineWidth"] == edge["width"], edge
        # 그림자가 바탕의 아래 끝 밖으로 그려질 만큼 자리가 남는다(세로 옮김 + 번짐)
        reach = page.evaluate("""() => { const m = getComputedStyle(document.querySelector('.drop-backing')).boxShadow.match(/(-?[\\d.]+)px (-?[\\d.]+)px (-?[\\d.]+)px (-?[\\d.]+)px/);
            return Number(m[2]) + Number(m[3]) + Number(m[4]); }""")
        assert 0 < reach <= 32, reach

        # 접는 동안에도 같은 속도이고 그림자는 바탕에 남아 있다. 다 접히면 그림자도 없다
        page.locator('#page-title .title-pick-chip[data-pick="chapter"]').click()
        closing = page.evaluate(f"""async () => {{ const shadow = getComputedStyle(document.querySelector('.drop-backing')).boxShadow;
            return {{ shadow, gaps: await ({_PANEL_VS_TEXT})() }}; }}""")
        assert closing["shadow"] == edge["want"]["shadow"], closing
        assert len(closing["gaps"]) >= 3 and max(abs(g) for g in closing["gaps"]) <= 4, closing
        page.wait_for_selector(".chapter-popover", state="hidden", timeout=2_000)
        assert page.evaluate("() => getComputedStyle(document.querySelector('.drop-backing')).boxShadow") == "none"
    finally:
        ctx.close()


def test_chapter_picker_line_and_shadow_reach_both_screen_ends_on_a_phone_held_sideways(browser):
    """가로로 든 휴대폰은 화면이 본문 칸보다 넓다. 판은 화면 폭이라 아래 선과 그림자가 화면의 양 끝까지 이어지고, 장의 칸은 본문 칸의
    자리에 그대로 있다(코드 리뷰 2026-12-05)."""
    ctx = browser.new_context(viewport={"width": 844, "height": 390}, is_mobile=True, has_touch=True)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/gen/1")
        page.wait_for_selector("article.chapter-text .verse")
        page.locator(".title-picker-btn").click()
        page.wait_for_selector(".chapter-popover:not([hidden])", timeout=2_000)
        box = page.evaluate("""() => { const r = (s) => document.querySelector(s).getBoundingClientRect();
            const p = r('.chapter-popover'), g = r('.chapter-popover .popover-item'), a = r('article.chapter-text');
            const k = r('.drop-backing');
            return { left: p.left, right: p.right, vw: document.documentElement.clientWidth, first: g.left, text: a.left, shadowLeft: k.left, shadowRight: k.right }; }""")
        assert box["left"] == 0 and box["right"] == box["vw"], box
        assert box["shadowLeft"] == 0 and box["shadowRight"] == box["vw"], box    # 그림자를 두는 바탕도 화면 폭이다
        assert box["text"] > 0 and abs(box["first"] - box["text"]) <= 16, box    # 칸은 본문 칸 안에서 시작한다
    finally:
        ctx.close()


def test_chapter_picker_on_a_large_screen_is_a_popover_under_the_title(browser):
    """큰 화면의 장 고르기는 제목 단추 아래에 떠 있는 팝오버다(ADR-099 §3, 이슈 #1142). 2026-12-23부터 12-24까지는 휴대폰처럼 창 폭의 패널이
    제목 줄 아래로 내려와 본문을 밀어 냈다. 날짜 고르기의 팝오버처럼 테두리와 그림자와 둥근 모서리가 있고, 본문을 밀지 않으며 바탕도 없다."""
    ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/gen/1")
        page.wait_for_selector("article.chapter-text .verse")
        page.locator(".title-picker-btn").click()
        page.wait_for_selector(".chapter-popover:not([hidden])", timeout=2_000)
        page.wait_for_function("() => !document.querySelector('.chapter-popover').getAnimations().length", timeout=2_000)
        box = page.evaluate("""() => { const p = document.querySelector('.chapter-popover'), s = getComputedStyle(p);
            const r = p.getBoundingClientRect(), b = document.querySelector('#page-title .title-picker-btn').getBoundingClientRect();
            return { left: r.left, right: r.right, top: r.top, vw: document.documentElement.clientWidth, btnBottom: b.bottom,
                     btnCenter: b.left + b.width / 2, shadow: s.boxShadow, radius: s.borderTopLeftRadius, line: getComputedStyle(p, '::after').content,
                     backing: getComputedStyle(document.querySelector('.drop-backing')).display,
                     pushed: document.documentElement.classList.contains('drop-push') }; }""")
        assert box["left"] > 8 and box["right"] < box["vw"] - 8, box
        assert abs((box["left"] + box["right"]) / 2 - box["btnCenter"]) <= 1 and abs(box["top"] - box["btnBottom"] - 8) <= 1, box
        assert box["shadow"] != "none" and box["radius"] != "0px" and box["line"] == "none", box
        assert box["backing"] == "none" and not box["pushed"], box
    finally:
        ctx.close()


@pytest.mark.parametrize("viewport", [MOBILE_VIEWPORT, {"width": 320, "height": 568}], ids=["390", "320"])
def test_chapter_picker_follows_the_top_bar_when_only_the_bar_changes(browser, viewport):
    """작은 화면의 장 고르기 판이 열린 채 창 크기는 그대로이고 상단 바의 높이만 바뀌어도(다른 기기에서 받은 글자 크기, 상태 표시줄의 높이) 판은
    상단 바 바로 아래로 옮기고, 밀려난 본문의 위 끝은 판 맨 아래 구분선의 위 끝에 그대로 있다(known-issues §98). 전에는 창 크기가 바뀔 때만 다시
    재어, 판이 상단 바와 겹치고 본문이 구분선에서 상단 바가 자란 만큼 떨어졌다. 판을 닫은 뒤에는 상단 바가 바뀌어도 화면을 밀지 않는다."""
    ctx = browser.new_context(viewport=viewport, is_mobile=True, has_touch=True)
    page = ctx.new_page()
    measure = """() => { const p = document.querySelector('.chapter-popover'); const line = parseFloat(getComputedStyle(p, '::after').height) || 0;
        const r = p.getBoundingClientRect(); const t = getComputedStyle(document.getElementById('app')).transform;
        const shift = t && t !== 'none' ? new DOMMatrixReadOnly(t).m42 : 0;
        return { bar: document.getElementById('app-header').getBoundingClientRect().bottom, top: r.top,
                 gap: document.getElementById('sticky-group').getBoundingClientRect().bottom + shift - (r.bottom - line) }; }"""
    try:
        page.goto(f"{BASE}/gen/1")
        page.wait_for_selector("article.chapter-text .verse")
        page.locator(".title-picker-btn").click()
        page.wait_for_selector(".chapter-popover:not([hidden])", timeout=2_000)
        page.wait_for_timeout(400)
        state = page.evaluate(measure)
        assert abs(state["top"] - state["bar"]) <= 1 and abs(state["gap"]) < 0.01, state

        # 다른 기기에서 받은 글자 크기(settings-ui.js `applyFontSize`). 창 크기는 그대로다
        page.evaluate("() => window.applyFontSize(22)")
        page.wait_for_timeout(400)
        grown = page.evaluate(measure)
        assert grown["bar"] - state["bar"] > 5, (state, grown)
        assert abs(grown["top"] - grown["bar"]) <= 1, grown   # 판이 상단 바를 덮지 않고 바로 아래에 있다
        assert abs(grown["gap"]) < 0.01, grown

        # 상태 표시줄의 높이(안전 영역)만 바뀐다
        page.evaluate("() => document.getElementById('sticky-group').style.paddingTop = '47px'")
        page.wait_for_timeout(400)
        inset = page.evaluate(measure)
        assert inset["bar"] - grown["bar"] > 46, (grown, inset)
        assert abs(inset["top"] - inset["bar"]) <= 1, inset
        assert abs(inset["gap"]) < 0.01, inset

        # 판을 닫은 뒤 상단 바가 바뀌어도 화면을 밀지 않는다. 지켜보기를 멈추는 것(`disconnect`)은 e2e로 구별되지 않아 유닛이 본다
        page.locator('#page-title .title-pick-chip[data-pick="chapter"]').click()
        page.wait_for_selector(".chapter-popover", state="hidden", timeout=2_000)
        page.evaluate("() => document.getElementById('sticky-group').style.removeProperty('padding-top')")
        page.wait_for_timeout(200)
        assert page.evaluate("""() => !document.documentElement.classList.contains('drop-push')
            && !document.documentElement.style.getPropertyValue('--drop-h')""")
    finally:
        ctx.close()

# ── 방문 기록(known-issues §46) ─────────────────────────────────────────────

# 구글 태그(gtag.js) 대신 싣는 흉내. 진짜 태그처럼 앱이 쌓은 명령(`dataLayer`)을 읽어, 방문 기록(page_view)으로 보낼 것을 `window.__pageViews`에
# 모은다. `config`는 `send_page_view: false`가 없으면 첫 화면의 방문을 스스로 보내고(그때의 제목과 주소), `page_view` 이벤트는 받은 값으로
# 보낸다. 주소가 바뀔 때 저절로 보내는 설정(pitfalls §43)은 애널리틱스 관리 화면에서 꺼 두었으므로 흉내 내지 않는다. 진짜 태그를 받지 않으므로
# 수집 요청도 나가지 않는다.
FAKE_GTAG = """(() => {
  window.__pageViews = [];
  const send = (args) => {
    const [command, name, params] = args;
    if (command === 'config' && params?.send_page_view !== false) window.__pageViews.push({ title: document.title, location: location.href });
    if (command === 'event' && name === 'page_view') window.__pageViews.push({ title: params?.page_title, location: params?.page_location });
  };
  const queue = window.dataLayer = window.dataLayer || [];
  for (const args of queue) send(args);
  const push = queue.push.bind(queue);
  queue.push = (...items) => { items.forEach(send); return push(...items); };
})();"""


def _page_view_context(browser, mobile=False):
    """서비스 워커를 막고(`_failure_context`와 같다) 구글 태그 대신 흉내를 싣는다. `mobile`이면 휴대폰 폭이다. 빈 검색은 휴대폰에서만
    제 화면을 그린다."""
    ctx = browser.new_context(service_workers="block", **({"viewport": MOBILE_VIEWPORT} if mobile else {}))
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.route(re.compile(r"^https://www\.googletagmanager\.com/gtag/js"),
              lambda route: route.fulfill(status=200, content_type="text/javascript", body=FAKE_GTAG))
    return ctx


def _sent(page, n):
    """보낸 방문 기록이 n건이 되면 조금 더 기다렸다가 모두 돌려준다. 앱은 화면을 다 그린 뒤 한가할 때 보낸다(`trackPageView`)."""
    page.wait_for_function("(n) => (window.__pageViews || []).length >= n", arg=n, timeout=8_000)
    page.wait_for_timeout(500)
    return page.evaluate("() => window.__pageViews")


def test_each_screen_sends_one_page_view_with_its_title_and_address(browser):
    """첫 화면, 링크로 옮긴 화면, 뒤로 가기와 앞으로 가기는 방문을 1건씩 보낸다. 제목과 주소는 다 그린 화면의 것이다. 태그가 첫 화면을
    스스로 보내면 첫 화면이 2건이 된다(known-issues §46). 「구약」 탭의 주소로 연다(「/」는 홈, ADR-090 §2)."""
    ctx = _page_view_context(browser)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/old_testament")
        page.wait_for_selector(".book-list")
        books = {"title": "구약 — Via Media", "location": f"{BASE}/old_testament"}
        gen1 = {"title": "창세기 1장 — Via Media", "location": f"{BASE}/gen/1"}
        gen2 = {"title": "창세기 2장 — Via Media", "location": f"{BASE}/gen/2"}
        assert _sent(page, 1) == [books]
        page.locator(".book-list a[data-book-id='gen']").click()
        page.wait_for_selector("article.chapter-text .verse")
        assert _sent(page, 2) == [books, gen1]
        page.locator("#page-title a.title-step[href='/gen/2']").click()
        page.wait_for_function("() => location.pathname === '/gen/2'")
        page.wait_for_selector("article.chapter-text .verse")
        assert _sent(page, 3) == [books, gen1, gen2]
        page.go_back()
        page.wait_for_function("() => location.pathname === '/gen/1'")
        page.wait_for_selector("article.chapter-text .verse")
        assert _sent(page, 4) == [books, gen1, gen2, gen1]
        page.go_forward()
        page.wait_for_function("() => location.pathname === '/gen/2'")
        page.wait_for_selector("article.chapter-text .verse")
        assert _sent(page, 5) == [books, gen1, gen2, gen1, gen2]
    finally:
        ctx.close()


# `route()`의 갈래마다 처음 연 화면: 주소, 다 그린 화면의 제목, 휴대폰 폭인가. 태그가 스스로 보내는 기록을 껐으므로 갈래 하나가
# `trackPageView`를 빠뜨리면 그 화면의 방문은 0건이다. 성서 목록과 장은 위 시험이 본다. 문서 제목의 앱 이름은 Via Media다(ADR-090 §9).
@pytest.mark.parametrize(("path", "title", "mobile"), [
    pytest.param("", "Via Media", False, id="home-desktop"),   # 「/」는 홈이다(ADR-090 §2). 옛 「/」(성서 목록)처럼 앱 이름만이다(routing.js `updatePageMeta()`)
    pytest.param("", "Via Media", True, id="home"),
    pytest.param("bible", "성서 & 성시 — Via Media", False, id="book-list"),
    pytest.param("old_testament", "구약 — Via Media", False, id="division"),
    pytest.param("gen", "창세기 — Via Media", False, id="chapters"),   # 장 목록은 성서 목록에서 가지 않는다(ADR-024 §1)
    pytest.param("sir/prologue", "집회서 머리말 — Via Media", False, id="prologue"),
    pytest.param("john/99", "요한의 복음서 — Via Media", False, id="no-chapter"),
    pytest.param("xyz", "Via Media", False, id="no-page"),
    pytest.param("search", "Via Media", False, id="search-desktop"),   # 데스크톱의 빈 검색은 성서 목록이다
    pytest.param("search", "검색 — Via Media", True, id="search-recent"),
    pytest.param("search?q=%EC%82%AC%EB%9E%91", '"사랑" 검색 — Via Media', False, id="search-results"),
    pytest.param("settings", "설정 — Via Media", False, id="settings-desktop"),
    pytest.param("settings", "설정 — Via Media", True, id="settings"),
    pytest.param("read", "북마크 읽기 — Via Media", False, id="bookmark-read"),
    pytest.param("calendar/list/2026-12-15", "2026년 12월 캘린더 목록 — Via Media", False, id="calendar-list"),
])
def test_first_screen_sends_one_page_view(browser, path, title, mobile):
    """처음 연 화면은 `route()`의 어느 갈래든 방문이 1건이고, 다 그린 화면의 제목과 주소다. 실패 화면과 처음 갈 때 모듈을 받는 화면(캘린더)도
    같다. 캘린더 목록은 오늘 날짜면 주소에서 날짜를 빼므로 오늘을 고정한다(conftest.py `TODAY`, known-issues §78)."""
    ctx = _page_view_context(browser, mobile)
    freeze_today(ctx)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/{path}")
        assert _sent(page, 1) == [{"title": title, "location": f"{BASE}/{path}"}]
    finally:
        ctx.close()


@pytest.mark.parametrize("mobile", [False, True], ids=["desktop", "mobile"])
def test_bookmarks_address_sends_one_page_view_of_the_book_list(browser, mobile):
    """`/bookmarks`는 제 화면이 없어 성서 목록을 그리고 주소를 `/bible`로 바꾼 뒤 북마크 목록을 연다(ADR-096 §6). 방문은 1건이고
    그린 화면의 제목과 바꾼 주소다."""
    ctx = _page_view_context(browser, mobile)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/bookmarks")
        assert _sent(page, 1) == [{"title": "성서 & 성시 — Via Media", "location": f"{BASE}/bible"}]
    finally:
        ctx.close()


@pytest.mark.parametrize(("path", "block", "title"), [
    pytest.param("/gen/99", None, "창세기에는 99장이 없습니다", id="no-chapter"),
    pytest.param("/gen/2", "**/data/bible/gen-2.json", "성서 자료를 불러오지 못했습니다", id="load"),
])
def test_failure_screen_drawn_for_the_player_sends_no_page_view(browser, path, block, title):
    """오디오가 소리를 따라 옮긴 장(`replaceRoute`)을 그리지 못해 실패 화면이 되어도 방문으로 세지 않는다. 사용자가 연 화면이 아니다
    (ADR-038 §2의 원칙, ADR-073 §3). 화면 옮기기를 미룬 사이 연결이 끊기면 생긴다. 전에는 실패 화면만 방문을 보냈다."""
    ctx = _page_view_context(browser)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/gen/1")
        page.wait_for_selector("article.chapter-text .verse")
        assert len(_sent(page, 1)) == 1
        if block:
            page.route(block, lambda route: route.abort())
        page.evaluate("(p) => window.replaceRoute(p)", path)
        assert _failure(page)["title"] == title
        page.wait_for_timeout(1000)
        assert page.evaluate("() => window.__pageViews.length") == 1, page.evaluate("() => window.__pageViews")
    finally:
        ctx.close()


def test_screen_reopened_by_an_update_sends_no_second_page_view(browser):
    """업데이트로 다시 불러온 화면은 방문을 다시 보내지 않는다. 사용자가 연 것이 아니고 이미 한 번 보냈다(ADR-067 §4, 사용자 결정
    2026-12-03). 그 뒤에 간 화면은 전처럼 1건이다."""
    ctx = _page_view_context(browser)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/john/3")
        assert len(_sent(page, 1)) == 1
        with page.expect_navigation():
            page.evaluate("() => { window.tabHistory.saveForUpdate(); location.reload(); }")
        page.wait_for_selector("article.chapter-text .verse")
        page.wait_for_timeout(1_500)
        assert page.evaluate("() => window.__pageViews") == []
        page.evaluate("() => window.navigate('/john/4')")
        assert _sent(page, 1) == [{"title": "요한의 복음서 4장 — Via Media", "location": f"{BASE}/john/4"}]
    finally:
        ctx.close()


def test_screen_reopened_twice_while_it_opens_sends_no_page_view(browser):
    """업데이트로 다시 연 화면을 받는 중에 서비스 워커가 또 바뀌어 한 번 더 다시 불러와도 방문을 보내지 않는다. 그 화면의 방문은 처음
    업데이트 전에 이미 보냈다."""
    ctx = _page_view_context(browser)
    # 두 번째로 불러온 페이지는 장 JSON을 2.5초 늦게 받는다. 그동안 서비스 워커가 바뀐다. 등록은 흉내 낸다(test_auto_update.py와 같다).
    ctx.add_init_script("""(() => {
        navigator.serviceWorker.register = async () => ({ waiting: null, installing: null, active: {},
            addEventListener() {}, update: async () => {} });
        const n = +(sessionStorage.getItem('__loads') || 0) + 1;
        sessionStorage.setItem('__loads', String(n));
        const plain = window.fetch.bind(window);
        window.fetch = (input, init) => n === 2 && String((input && input.url) || input).endsWith('/bible/john-3.json')
            ? new Promise((r) => setTimeout(r, 2500)).then(() => plain(input, init)) : plain(input, init);
    })();""")
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/john/3")
        assert len(_sent(page, 1)) == 1
        page.wait_for_function("() => typeof window.checkForUpdates === 'function'")
        with page.expect_navigation():
            page.evaluate("() => navigator.serviceWorker.dispatchEvent(new Event('controllerchange'))")
        page.wait_for_function("() => typeof window.routeSeq === 'function' && window.routeSeq() >= 1")
        with page.expect_navigation(timeout=5_000):
            page.evaluate("() => navigator.serviceWorker.dispatchEvent(new Event('controllerchange'))")
        page.wait_for_selector("article.chapter-text .verse")
        assert page.evaluate("() => +sessionStorage.getItem('__loads')") == 3
        page.wait_for_timeout(1_500)
        assert page.evaluate("() => window.__pageViews") == []
    finally:
        ctx.close()


@pytest.mark.parametrize("moment", ["before-app", "first-route"])
def test_page_reloading_for_a_switch_starts_nothing_more(browser, moment):
    """다른 탭이 새 버전으로 바꿔 이 페이지가 다시 불러오기를 요청하면, 다시 불러온 페이지가 들어설 때까지 옛 페이지는 아무것도 더 시작하지
    않는다. 그리던 첫 화면의 방문을 보내지 않고(다시 불러온 페이지가 1건을 보낸다), 첫 라우트 뒤의 일(서비스 워커 등록, 설치 안내의 방문
    세기)도 하지 않는다. app.js가 실행되기 전에 바뀌었으면 첫 라우트도 시작하지 않는다. 다시 불러오는 요청을 붙잡아 그 사이를 본다.
    Playwright는 다른 페이지로 가는 중인 페이지를 읽지 못하므로, 옛 페이지가 4초 뒤에 제 상태를 sessionStorage에 적는다."""
    ctx = _page_view_context(browser)
    # 처음 불러온 페이지만: 장 JSON을 1.5초 늦게 받고, "before-app"이면 모듈 스크립트를 실행하기 전에 서비스 워커가 바뀐다. 방문은 앱이
    # 쌓은 명령으로 센다(태그를 받기 전이어도 센다)
    ctx.add_init_script("""(() => {
        navigator.serviceWorker.register = async () => ({ waiting: null, installing: null, active: {},
            addEventListener() {}, update: async () => {} });
        const n = +(sessionStorage.getItem('__loads') || 0) + 1;
        sessionStorage.setItem('__loads', String(n));
        if (n !== 1) return;
        setTimeout(() => sessionStorage.setItem('__old', JSON.stringify({
            views: (window.dataLayer || []).filter((a) => a[0] === 'event' && a[1] === 'page_view').length,
            registered: typeof window.checkForUpdates === 'function',
            routed: typeof window.routeSeq === 'function' ? window.routeSeq() : 0,
        })), 4000);
        if (%s) document.addEventListener('readystatechange', () => {
            if (document.readyState === 'interactive') navigator.serviceWorker.dispatchEvent(new Event('controllerchange'));
        });
        const plain = window.fetch.bind(window);
        window.fetch = (input, init) => String((input && input.url) || input).endsWith('/bible/john-3.json')
            ? new Promise((r) => setTimeout(r, 1500)).then(() => plain(input, init)) : plain(input, init);
    })();""" % ("true" if moment == "before-app" else "false"))
    held = []
    navigations = []

    def hold_the_reload(route):
        if route.request.is_navigation_request():
            navigations.append(route.request.url)
            if len(navigations) == 2:
                held.append(route)
                return
        route.continue_()

    page = ctx.new_page()
    page.route(re.compile(r"/john/3$"), hold_the_reload)
    try:
        page.goto(f"{BASE}/john/3", wait_until="commit")
        if moment == "first-route":
            page.wait_for_function("() => typeof window.routeSeq === 'function' && window.routeSeq() >= 1")
            page.evaluate("() => navigator.serviceWorker.dispatchEvent(new Event('controllerchange'))")
        for _ in range(50):
            if held:
                break
            page.wait_for_timeout(100)
        assert held, "the reload was not asked for"
        page.wait_for_timeout(5_000)     # 늦게 받는 장(1.5초), 그 뒤 한가할 때의 일, 옛 페이지가 상태를 적는 때(4초)
        held[0].continue_()
        page.wait_for_function("() => +sessionStorage.getItem('__loads') === 2", timeout=10_000)
        page.wait_for_selector("article.chapter-text .verse")
        old = json.loads(page.evaluate("() => sessionStorage.getItem('__old')"))
        assert old["views"] == 0
        assert old["registered"] is False
        if moment == "before-app":
            assert old["routed"] == 0
        else:
            assert old["routed"] >= 1
        assert [v["location"] for v in _sent(page, 1)] == [f"{BASE}/john/3"]
    finally:
        ctx.close()


# 앱이 태그에 넘긴 방문 기록의 주소를 sessionStorage의 '__sent'에 모은다. 페이지를 다시 불러와도 남는다.
RECORD_PAGE_VIEWS_ACROSS_RELOADS = """(() => {
    const queue = window.dataLayer = window.dataLayer || [];
    const push = queue.push.bind(queue);
    queue.push = (...items) => {
        for (const a of items) {
            if (a && a[0] === 'event' && a[1] === 'page_view') {
                const sent = JSON.parse(sessionStorage.getItem('__sent') || '[]');
                sent.push(a[2].page_location);
                sessionStorage.setItem('__sent', JSON.stringify(sent));
            }
        }
        return push(...items);
    };
})();"""


@pytest.mark.parametrize("storage", ["ok", "full"])
def test_update_reload_right_after_a_screen_is_drawn_still_sends_its_page_view(browser, storage):
    """화면을 그린 뒤 방문을 보내려고 브라우저가 한가해지기를 기다리는 사이에 새 버전으로 바뀌어 다시 불러와도, 그 화면의 방문은 1건이다.
    다시 불러온 페이지는 그 화면의 방문을 이미 보낸 것으로 보므로, 다시 불러오기 직전에 기다리던 방문을 바로 보낸다(known-issues §76).
    저장소가 가득 차 그 기억을 적지 못했으면 다시 불러온 페이지가 보내므로, 바로 보내지 않는다."""
    ctx = _page_view_context(browser)
    ctx.add_init_script(SLOW_IDLE)
    ctx.add_init_script(RECORD_PAGE_VIEWS_ACROSS_RELOADS)
    if storage == "full":
        ctx.add_init_script("""(() => {
            const set = Storage.prototype.setItem;
            Storage.prototype.setItem = function(key, value) {
                if (key === 'bible-update-restore') throw new DOMException('full', 'QuotaExceededError');
                return set.call(this, key, value);
            };
        })();""")
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/john/3")
        page.wait_for_selector("article.chapter-text .verse")
        assert page.evaluate("() => sessionStorage.getItem('__sent')") is None     # 아직 기다리는 중(1초)
        with page.expect_navigation():
            page.evaluate("() => navigator.serviceWorker.dispatchEvent(new Event('controllerchange'))")
        page.wait_for_selector("article.chapter-text .verse")
        page.wait_for_timeout(2_000)     # 다시 불러온 페이지가 보낼 것이 있으면 보낼 때(1초)
        assert json.loads(page.evaluate("() => sessionStorage.getItem('__sent')")) == [f"{BASE}/john/3"]
    finally:
        ctx.close()


def test_plain_reload_still_sends_a_page_view(browser):
    """손으로 한 새로 고침은 전처럼 방문 1건이다. 업데이트가 적은 기억이 없다."""
    ctx = _page_view_context(browser)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/john/3")
        assert len(_sent(page, 1)) == 1
        page.reload()
        assert [v["location"] for v in _sent(page, 1)] == [f"{BASE}/john/3"]
    finally:
        ctx.close()


def test_update_while_a_link_opens_still_sends_that_screens_page_view(browser):
    """링크로 간 화면을 받는 동안 업데이트로 다시 불러오면, 그 화면의 방문은 아직 보내지 않았으므로 다시 연 뒤에 1건을 보낸다."""
    ctx = _page_view_context(browser)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/john/3")
        assert len(_sent(page, 1)) == 1
        with page.expect_navigation():
            page.evaluate("""() => {
                window.navigate('/john/4');          // 받기 시작한다(주소는 바뀌고 화면은 아직 /john/3)
                window.tabHistory.saveForUpdate();
                location.reload();
            }""")
        assert [v["location"] for v in _sent(page, 1)] == [f"{BASE}/john/4"]
    finally:
        ctx.close()


# 브라우저가 한가해질 때를 늦춘다. iOS Safari에는 `requestIdleCallback`이 없어 앱이 200ms 뒤에 보낸다(`trackPageView`). 여기서는 더 길게
# 1초로 두어, 보내기 전에 다음 화면으로 옮기는 경우를 늘 만든다.
SLOW_IDLE = "window.requestIdleCallback = (cb) => setTimeout(cb, 1000);"
# 앱이 쌓은 방문 기록 명령의 값. 흉내 낸 태그가 받는 그대로다.
PAGE_VIEW_PARAMS = ("() => (window.dataLayer || []).filter((a) => a[0] === 'event' && a[1] === 'page_view')"
                    ".map((a) => ({ ...a[2] }))")


def test_page_view_keeps_its_own_screen_when_the_next_screen_comes_before_it_is_sent(browser):
    """방문은 화면을 다 그린 뒤 한가할 때 보낸다. 보내기 전에 다음 화면으로 옮겨도 앞 화면의 방문은 앞 화면의 제목과 주소다. 제목과 주소를
    보낼 때 읽으면 두 건이 모두 뒤 화면(「레위기」, `/lev`)으로 나간다(known-issues §76)."""
    ctx = _page_view_context(browser)
    ctx.add_init_script(SLOW_IDLE)
    page = ctx.new_page()
    try:
        # `load`까지 기다리면 그사이 앞 화면의 방문이 나갈 수 있다. 제목이 바뀌는 대로 본다
        page.goto(f"{BASE}/exod", wait_until="commit")
        page.wait_for_function("() => document.title === '출애굽기 — Via Media'")
        # 앞 화면의 방문이 아직 나가지 않았을 때(1초 안) 다음 화면으로 옮긴다
        sent_before = page.evaluate("""() => new Promise((done) => setTimeout(() => {
          const sent = window.__pageViews.length;
          window.navigate('/lev');
          done(sent);
        }, 100))""")
        assert sent_before == 0
        page.wait_for_function("() => document.title === '레위기 — Via Media'")
        assert _sent(page, 2) == [
            {"title": "출애굽기 — Via Media", "location": f"{BASE}/exod"},
            {"title": "레위기 — Via Media", "location": f"{BASE}/lev"},
        ]
        assert [p["page_path"] for p in page.evaluate(PAGE_VIEW_PARAMS)] == ["/exod", "/lev"]
    finally:
        ctx.close()
