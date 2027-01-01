"""E2E: 설정 팝오버 — 섹션, 소속교회, 책 순서, 글자 크기, 테마, 캐시, 영속성, 디버그 모드와 진단 정보 보내기."""
import datetime
import json
import re
import urllib.parse

import pytest

from .conftest import CLEAR_APP_STORAGE, MOBILE_VIEWPORT, IPHONE_UA, RECORD_ANNOUNCEMENTS, close_popovers, open_settings, wait_until_async

BASE = "http://localhost:8080"


def _open(page):
    page.goto(BASE)
    page.wait_for_selector("#search-input")


def _ls(page, key):
    return page.evaluate(f"() => localStorage.getItem({repr(key)})")


def _html_attr(page, attr):
    return page.evaluate(f"() => document.documentElement.getAttribute({repr(attr)})")


# ── 섹션 (ADR-041 §1) ────────────────────────────────────────────────────────

# 「시작」 섹션(시작 화면, 읽던 페이지에서 시작)은 없앴다(ADR-090 §4). 없앤 줄이 없는지는 test_home.py가 본다
SECTIONS = ["성서", "전례독서", "모양", "시스템"]
SECTION_FACTS = """(root) => [...document.querySelector(root).querySelectorAll('.settings-section')].map((s) => ({
  tag: s.firstElementChild.tagName,
  title: s.firstElementChild.textContent,
  rule: getComputedStyle(s).borderTopWidth,
  shape: [...s.children].map((c) => c.className),
  rows: s.querySelectorAll(':scope > .settings-card > .settings-row').length,
  cardBg: getComputedStyle(s.querySelector('.settings-card')).backgroundColor,
  pageBg: getComputedStyle(document.querySelector(root)).backgroundColor,
}))"""


def _assert_sections(facts):
    """섹션마다 이름(<h2>) 아래에 카드 하나가 있고 줄은 모두 카드 안이다. 섹션 사이의 가로선은 없앴다(ADR-092 §5)."""
    assert [f["title"] for f in facts] == SECTIONS
    assert all(f["tag"] == "H2" for f in facts)
    assert all(f["shape"] == ["settings-section-title", "settings-card"] for f in facts), facts
    assert all(f["rows"] > 0 for f in facts), facts
    assert all(f["rule"] == "0px" for f in facts)
    assert all(f["cardBg"] != f["pageBg"] for f in facts), facts   # 카드는 바탕과 다른 색이다


@pytest.mark.real_office_body
def test_popover_has_labeled_sections_in_order(browser):
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open(page)
        pop = open_settings(page)
        _assert_sections(page.evaluate(SECTION_FACTS, ".settings-popover"))
        # 항목이 제 섹션에 있다
        bible = pop.locator(".settings-section", has=page.locator("h2", has_text="성서"))
        assert bible.get_by_role("switch").count() == 4   # 외경을 구약에 포함, 인용·주석 표시, 오디오북, 연속 재생
        lectionary = pop.locator(".settings-section", has=page.locator("h2", has_text="전례독서"))
        assert lectionary.get_by_role("switch", name="대체 독서 표시").is_checked() is False
        assert lectionary.get_by_label("소속교회", exact=True).count() == 1
        # 대체 독서 표시, 전례/예식문 보기, 요일과 절기에 맞춘 송가(2026-12-23 전에는 「요일별 송가」), 해 질 때 저녁기도, 소속교회, 세례명의 차례다(ADR-041 §1, 사용자 결정 2026-11-14, ADR-059 §1, ADR-074 §3,
        # ADR-086 §1). 「감사성찬례」와 「성무일과」 두 줄은 스위치 「전례/예식문 보기」 하나다(사용자 결정 2026-12-16). 처음 값은 켬이다
        # 요일과 절기에 맞춘 송가와 해 질 때 저녁기도는 「전례/예식문 보기」가 켜졌을 때만 보인다(사용자 결정 2026-12-11)
        assert lectionary.locator(".btn-group").count() == 0
        rite = lectionary.get_by_role("switch", name="전례/예식문 보기")
        assert rite.is_checked() is True
        row = lectionary.locator(".settings-toggle-row", has=page.get_by_role("switch", name="전례/예식문 보기"))
        # 줄 아래 안내 글은 없고, 스위치는 설명을 가리키지 않는다(사용자 결정 2026-12-23, ADR-093 §6)
        assert row.locator(".settings-toggle-caption").count() == 0
        assert rite.get_attribute("aria-describedby") is None
        assert lectionary.locator(".settings-label:visible").all_inner_texts() == ["대체 독서 표시", "전례/예식문 보기", "요일과 절기에 맞춘 송가", "해 질 때 저녁기도",
                                                                                   "소속교회", "세례명"]
        rite.click()
        assert row.locator(".settings-toggle-caption").count() == 0
        assert _ls(page, "bible-office-body") == "readings"
        assert lectionary.locator(".settings-label:visible").all_inner_texts() == ["대체 독서 표시", "전례/예식문 보기", "소속교회", "세례명"]
        appearance = pop.locator(".settings-section", has=page.locator("h2", has_text="모양"))
        assert appearance.get_by_role("button", name="글자 크게").count() == 1
        system = pop.locator(".settings-section", has=page.locator("h2", has_text="시스템"))
        # 「자동 업데이트」가 켜져 있어도(기본값) 「업데이트」 줄이 보인다(ADR-067 §3). 켜고 끄는 것은 test_auto_update.py가 본다
        assert system.get_by_role("switch", name="자동 업데이트").is_checked() is True
        assert system.get_by_role("button", name="업데이트 지금 확인").count() == 1
    finally:
        ctx.close()


SPACING_FACTS = """(root) => {
  const r = document.querySelector(root);
  const visible = (e) => e.getClientRects().length > 0;
  const rows = [...r.querySelectorAll('.settings-card > .settings-row')].filter(visible);
  const name = (e) => e.querySelector('.settings-label')?.textContent;
  const secs = [...r.querySelectorAll('.settings-section')];
  const card = secs[0].querySelector('.settings-card'), title = secs[0].querySelector('.settings-section-title');
  const titleText = document.createRange(); titleText.selectNodeContents(title);
  const firstLabel = document.createRange(); firstLabel.selectNodeContents(card.querySelector('.settings-label'));
  const info = [...r.querySelectorAll('.settings-drive-info-btn')].filter(visible).map((b) => {
    const row = b.closest('.settings-row').getBoundingClientRect(), box = b.getBoundingClientRect();
    const h = parseFloat(getComputedStyle(b, '::after').height), mid = box.top + box.height / 2;
    return { name: b.getAttribute('aria-label'), h, inside: mid - h / 2 >= row.top - 0.5 && mid + h / 2 <= row.bottom + 0.5 };
  });
  return {
    rows: rows.map((e) => [name(e), e.getBoundingClientRect().height]),
    overflow: rows.filter((e) => e.scrollWidth > e.clientWidth + 1).map(name),
    pad: getComputedStyle(card).paddingLeft,
    gap: secs[1].getBoundingClientRect().top - secs[0].getBoundingClientRect().bottom,
    titleToCard: card.getBoundingClientRect().top - title.getBoundingClientRect().bottom,
    titleIndent: titleText.getBoundingClientRect().left - firstLabel.getBoundingClientRect().left,
    info,
  };
}"""

ONE_LINE_ROWS = ["외경을 구약에 포함", "인용·주석 표시", "대체 독서 표시", "세례명", "글자 크기", "테마", "업데이트", "캐시"]


@pytest.mark.parametrize("width, font, pad", [(402, 16, "16px"), (402, 18, "16px"), (320, 16, "12px")])
def test_rows_are_as_roomy_as_ios_settings(browser, width, font, pad):
    """설정의 줄은 iOS 설정만큼 넉넉하다(사용자 결정 2026-12-23, #1070, ADR-092 §5). 한 줄인 줄은 52px이고, 카드의 좌우 여백은 16px(폭 360px
    미만은 12px), 묶음 사이는 32px, 묶음의 이름과 카드 사이는 8px이다. 묶음의 이름은 카드 안의 글과 같은 자리에서 시작한다. 폭 320px 글자
    16px에서도 「세례명」, 「글자 크기」, 「테마」의 컨트롤이 이름과 한 줄이다. ⓘ 단추의 누르는 영역은 제 줄 안이고 기본 글자 크기부터 44px이다
    (ADR-041 §7)."""
    ctx = browser.new_context(viewport={"width": width, "height": 800}, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE + f"localStorage.setItem('bible-font-size', '{font}');")
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/settings")
        page.wait_for_selector(".settings-view .btn-group")
        f = page.evaluate(SPACING_FACTS, ".settings-view")
        heights = dict(f["rows"])
        assert all(heights[n] == 52 for n in ONE_LINE_ROWS), f["rows"]
        assert all(h >= 52 for _, h in f["rows"]), f["rows"]
        assert f["overflow"] == [], f
        assert f["pad"] == pad
        assert f["gap"] == 32 and f["titleToCard"] == 8, f
        assert abs(f["titleIndent"]) <= 1, f
        assert f["info"] and all(i["inside"] for i in f["info"]), f["info"]
        if font >= 18:
            assert all(i["h"] == 44 for i in f["info"]), f["info"]
    finally:
        ctx.close()


def test_rows_fit_at_the_narrowest_width_and_largest_text(browser):
    """폭 320px, 글자 24px에서 11rem 컨트롤(선택 상자, 단추 묶음, 264px)이 카드 안에 들어가 줄이 넘치지 않는다. 카드의 좌우 여백이 16px이면
    카드 안이 256px이라 넘친다. 그래서 폭 360px 미만은 12px다(#1070, ADR-092 §5)."""
    ctx = browser.new_context(viewport={"width": 320, "height": 800}, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE + "localStorage.setItem('bible-font-size', '24');")
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/settings")
        page.wait_for_selector(".settings-view .btn-group")
        f = page.evaluate(SPACING_FACTS, ".settings-view")
        assert f["overflow"] == [], f
        assert page.evaluate("() => document.documentElement.scrollWidth") == 320
    finally:
        ctx.close()


def test_popover_rows_share_the_phone_spacing(browser):
    """큰 화면의 설정 패널도 휴대폰 설정 화면과 같은 줄과 여백이다(#1070, ADR-092 §5)."""
    ctx = browser.new_context(viewport={"width": 1280, "height": 900})
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open(page)
        open_settings(page)
        page.wait_for_selector(".settings-popover .btn-group")
        f = page.evaluate(SPACING_FACTS, ".settings-popover")
        assert all(dict(f["rows"])[n] == 52 for n in ONE_LINE_ROWS), f["rows"]
        assert f["pad"] == "16px" and f["gap"] == 32 and f["titleToCard"] == 8, f
        assert f["overflow"] == [], f
    finally:
        ctx.close()


def test_weekly_canticles_row_follows_the_office_row(browser):
    """「요일과 절기에 맞춘 송가」(2026-12-23 전에는 「요일별 송가」)는 「전례/예식문 보기」 다음의 켜고 끄는 줄이고 고른 값을 저장한다
    (ADR-059 §1). 이름이 켰을 때의 뜻이라 설명 글은 없다(사용자 결정 2026-12-23, #1048). 가장 좁은 폭(320px)에서도 줄이 넘치지 않는다."""
    ctx = browser.new_context(viewport={"width": 320, "height": 700}, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE + "localStorage.setItem('bible-office-body', 'rite');")
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/settings")
        page.wait_for_selector(".settings-view .btn-group")
        page.evaluate(RECORD_ANNOUNCEMENTS)
        lectionary = page.locator(".settings-view .settings-section", has=page.locator("h2", has_text="전례독서"))
        assert lectionary.locator(".settings-label").all_inner_texts()[1:3] == ["전례/예식문 보기", "요일과 절기에 맞춘 송가"]
        switch = lectionary.get_by_role("switch", name="요일과 절기에 맞춘 송가")
        row = lectionary.locator(".settings-toggle-row", has=page.get_by_role("switch", name="요일과 절기에 맞춘 송가"))
        assert switch.is_checked() is False
        assert row.locator(".settings-toggle-caption").count() == 0
        assert switch.get_attribute("aria-describedby") is None
        switch.click()
        assert switch.is_checked() is True
        assert _ls(page, "bible-office-canticles") == "weekly"
        page.wait_for_function("() => (window.__said || []).includes('요일과 절기에 맞춘 송가 켜기')")
        assert row.evaluate("(r) => r.scrollWidth <= r.clientWidth")
        assert page.evaluate("() => document.documentElement.scrollWidth <= innerWidth")
    finally:
        ctx.close()


def test_rite_only_rows_show_while_the_full_rite_is_chosen(browser):
    """「요일과 절기에 맞춘 송가」와 「해 질 때 저녁기도」는 「전례/예식문 보기」가 켜졌을 때만 보인다(사용자 결정 2026-12-11, ADR-059 §1, ADR-074 §3).
    끄면 다시 숨고, 열어 둔 ⓘ 안내도 닫힌다. 숨겨도 저장한 값은 그대로다."""
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/settings")
        page.wait_for_selector(".settings-view .btn-group")
        page.evaluate(RECORD_ANNOUNCEMENTS)
        lectionary = page.locator(".settings-view .settings-section", has=page.locator("h2", has_text="전례독서"))
        office = lectionary.get_by_role("switch", name="전례/예식문 보기")
        canticles = lectionary.get_by_role("switch", name="요일과 절기에 맞춘 송가")
        sunset = lectionary.get_by_role("switch", name="해 질 때 저녁기도")
        # 역할로 찾으면 숨은 단추는 없는 것으로 나온다. 숨은 뒤의 상태도 읽게 선택자로 찾는다
        sunset_info = lectionary.locator(".sunset-row .settings-drive-info-btn")
        sunset_desc = lectionary.locator(".settings-drive-info-row", has_text="해 지는 시각을 계산해")
        assert canticles.is_hidden() and sunset.is_hidden() and sunset_info.is_hidden()

        assert office.is_checked() is False   # 시험 환경은 「독서만」으로 고정했다(conftest `PIN_READINGS_DEFAULT`)
        office.click()
        page.wait_for_function("() => (window.__said || []).includes('전례/예식문 보기 켜기')")
        assert canticles.is_visible() and sunset_info.is_visible()
        assert lectionary.locator(".sunset-row").is_visible()
        canticles.click()
        sunset_info.click()
        assert sunset_desc.is_visible()

        office.click()
        assert canticles.is_hidden() and sunset_info.is_hidden()
        assert sunset_desc.is_hidden()
        assert sunset_info.get_attribute("aria-expanded") == "false"
        assert _ls(page, "bible-office-canticles") == "weekly"

        # 다시 켜면 숨기기 전의 값으로 보이고, 안내는 닫힌 채다
        office.click()
        assert canticles.is_checked() is True
        assert sunset_desc.is_hidden()
        # 설정 화면을 새로 그려도 저장된 형식을 따른다
        page.reload()
        page.wait_for_selector(".settings-view .btn-group")
        assert canticles.is_visible()
    finally:
        ctx.close()


def test_mobile_settings_view_has_the_same_sections(browser):
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/settings")
        page.wait_for_selector(".settings-view .btn-group")
        _assert_sections(page.evaluate(SECTION_FACTS, ".settings-view"))
        assert page.locator(".settings-view").get_by_label("소속교회", exact=True).count() == 1
        assert page.locator(".settings-view").get_by_label("세례명", exact=True).count() == 1
    finally:
        ctx.close()


SEGMENT_WIDTHS = """(root) => [...document.querySelector(root).querySelectorAll('.settings-row > .btn-group')].map((g) => {
  const box = g.getBoundingClientRect();
  return { right: box.right, width: box.width, buttons: [...g.children].map((b) => b.getBoundingClientRect().width) };
})"""


def test_segment_groups_share_width_and_buttons_divide_it_equally(browser):
    """글자 크기와 테마의 묶음은 폭과 오른쪽 끝이 같고, 단추는 묶음 안에서 폭이 같다. 글자를 키워도 같다.
    320px에서 글자를 키우면 두 묶음이 모두 다음 줄로 내려가는데, 그래도 오른쪽 끝에 붙는다(감사성찬례와 성무일과의 묶음은 2026-12-16에
    스위치가 되었고, 시작 화면의 묶음은 ADR-090 §4로 없앴다)."""
    for root, options, font in (
        (".settings-popover", {}, 18),
        (".settings-view", {"viewport": MOBILE_VIEWPORT, "user_agent": IPHONE_UA}, 18),
        (".settings-view", {"viewport": {"width": 320, "height": 640}, "user_agent": IPHONE_UA}, 24),
    ):
        ctx = browser.new_context(**options)
        ctx.add_init_script(CLEAR_APP_STORAGE + f"localStorage.setItem('bible-font-size', '{font}');")
        page = ctx.new_page()
        try:
            if root == ".settings-popover":
                _open(page)
                open_settings(page)
            else:
                page.goto(f"{BASE}/settings")
                page.wait_for_selector(".settings-view .btn-group")
            groups = page.evaluate(SEGMENT_WIDTHS, root)
            assert [len(g["buttons"]) for g in groups] == [3, 3], root
            assert len({g["width"] for g in groups}) == 1, groups
            assert len({g["right"] for g in groups}) == 1, groups
            for g in groups:
                assert max(g["buttons"]) - min(g["buttons"]) < 0.1, g   # 소수점 아래 반올림만 남는다
                assert abs(sum(g["buttons"]) - g["width"]) < 0.1, g
        finally:
            ctx.close()


def test_popover_shows_a_thin_scrollbar_on_a_short_window(browser):
    """창 높이 768px에서 설정 패널의 본문이 스크롤되고 스크롤 막대가 보이며, 맨 아래 줄까지 갈 수 있다(ADR-041 §1). 머리는 그대로 있고 그
    아래의 본문만 스크롤한다(ADR-097 §3)."""
    ctx = browser.new_context(viewport={"width": 1280, "height": 768})
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open(page)
        pop = open_settings(page)
        facts = page.evaluate("""() => {
          const p = document.querySelector('.settings-popover > .side-panel-body');
          return { over: p.scrollHeight - p.clientHeight, bar: getComputedStyle(p).scrollbarWidth };
        }""")
        assert facts["over"] > 0, facts
        assert facts["bar"] == "thin", facts
        # 맨 아래는 「시스템」 카드다. 저작권과 버전 줄은 프로필 메뉴로 옮겼다(ADR-092 §4)
        last = pop.locator(".settings-card").last
        last.scroll_into_view_if_needed()
        assert last.is_visible()
        assert pop.locator(".settings-about").count() == 0
    finally:
        ctx.close()


def test_keyboard_opens_on_first_control_and_focus_stays_in_the_popover(browser):
    """키보드로 열면 첫 컨트롤인 「외경을 구약에 포함」 스위치에 포커스가 간다(「시작」 섹션은 ADR-090 §4로 없앴다). 큰 화면의 설정은 프로필 단추
    아래의 대화 상자라(ADR-092 §3, #1131) 포커스를 가둔다. Shift+Tab은 머리의 「닫기」, ‹를 거쳐 팝오버의 마지막 컨트롤로 돈다."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open(page)
        # 프로필 단추에서 Enter로 메뉴를 열고, 「설정」에서 Enter로 팝오버를 연다(ADR-092 §3)
        page.locator("#settings-anchor .profile-btn").focus()
        page.keyboard.press("Enter")
        page.wait_for_selector("#profile-menu:not([hidden])")
        page.locator("#profile-menu .profile-menu-item[href='/settings']").focus()
        page.keyboard.press("Enter")
        page.wait_for_selector(".settings-popover:not([hidden])")
        page.locator("#profile-menu").wait_for(state="hidden")   # it fades out on the large layout (ADR-097 §11)
        assert page.evaluate("() => document.activeElement.getAttribute('aria-label')") == "외경을 구약에 포함"
        assert page.get_attribute(".settings-popover", "role") == "dialog"
        assert page.get_attribute(".settings-popover", "aria-modal") == "true"
        page.keyboard.press("Shift+Tab")   # 첫 컨트롤에서 뒤로 — 머리의 「닫기」
        assert page.evaluate("() => document.activeElement.matches('.settings-popover .side-panel-close')")
        page.keyboard.press("Shift+Tab")   # 머리의 ‹
        assert page.evaluate("() => document.activeElement.matches('.settings-popover .settings-popover-back')")
        page.keyboard.press("Shift+Tab")   # 팝오버의 마지막 컨트롤로 돈다
        assert page.evaluate("() => !!document.activeElement.closest('.settings-popover')")
        assert page.locator(".settings-popover").is_visible()
    finally:
        ctx.close()


# 팝오버의 선택 상자를 라벨로 찾는다. 전례독서 섹션에 세례명과 소속교회 둘이 있다(ADR-041 §1)
SELECT_NAMED = "(name) => [...document.querySelectorAll('.settings-popover .settings-select')].find((s) => s.labels[0]?.textContent === name)"
# 선택 상자(ADR-041 §9)가 목록을 받아 고를 수 있게 되었는가
PARISH_READY = f"() => {{ const s = ({SELECT_NAMED})('소속교회'); return !!s && !s.disabled; }}"
SAINT_READY = f"() => {{ const s = ({SELECT_NAMED})('세례명'); return !!s && !s.disabled; }}"
LIST_IS_OPEN = f"() => ({SELECT_NAMED})('소속교회').matches(':open')"
# Chromium은 목록을 연 채 누른 Esc를 페이지로 보내지 않는다. 보내는 브라우저에서 일어날 일을 키 입력 사건을 직접 내어 본다.
ESC_REACHES_PAGE = f"""() => ({SELECT_NAMED})('소속교회')
  .dispatchEvent(new KeyboardEvent('keydown', {{ key: 'Escape', bubbles: true }}))"""


def test_escape_on_open_select_list_keeps_popover(browser):
    """목록을 연 채 Esc가 페이지까지 와도 팝오버를 닫지 않는다. 목록이 닫혀 있으면 포커스가 선택 상자에 있어도 닫는다(ADR-041 §9)."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open(page)
        pop = open_settings(page)
        page.wait_for_function(PARISH_READY)
        pop.get_by_label("소속교회", exact=True).click()
        page.wait_for_function(LIST_IS_OPEN)
        page.evaluate(ESC_REACHES_PAGE)
        assert pop.is_visible()
        page.keyboard.press("Escape")      # 목록이 받아 목록만 닫는다
        page.wait_for_function(f"() => !({LIST_IS_OPEN})()")
        assert pop.is_visible()
        page.evaluate(ESC_REACHES_PAGE)    # 이제 닫힌 선택 상자다
        pop.wait_for(state="hidden")
    finally:
        ctx.close()


# ── 소속교회 (ADR-041 §6, §7, §9) ──────────────────────────────────────────────

CHURCH_ID = re.compile(r"[23456789abcdefghjkmnpqrstuvwxyz]{6}")
GROUP_FACTS = """(s) => [...s.querySelectorAll('optgroup')].map((g) => ({
  label: g.label,
  names: [...g.children].map((o) => o.textContent),
  ids: [...g.children].map((o) => o.value),
}))"""
CHURCH_ID_OF = """async (name) => (await (await fetch('/data/lectionary/local-observances.json')).json())
  .parishes.find((p) => p.name === name).church_id"""
SORTED_KO = "(names) => [...names].sort((a, b) => a.localeCompare(b, 'ko'))"


def test_parish_select_lists_churches_by_diocese_and_saves_the_id(browser):
    """소속교회는 교구별 묶음(서울 60, 대전 39, 부산 19)의 사전순 목록이고, 「북.」 성당은 없고 교회마다 한 번만 있다.
    고르면 교회 이름이 아니라 식별자를 저장하고, 설정을 다시 열면 고른 교회가 보인다. 「선택 안 함」은 빈 문자열이다(ADR-041 §6, §8, §9)."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open(page)
        pop = open_settings(page)
        page.wait_for_function(PARISH_READY)
        select = pop.get_by_label("소속교회", exact=True)
        assert select.input_value() == ""
        assert select.locator("option:checked").inner_text() == "선택 안 함"
        groups = select.evaluate(GROUP_FACTS)
        assert [g["label"] for g in groups] == ["서울교구", "대전교구", "부산교구"]
        assert [len(g["names"]) for g in groups] == [60, 39, 19]
        for g in groups:
            assert not [n for n in g["names"] if n.startswith("북.")], g["label"]
            assert g["names"] == page.evaluate(SORTED_KO, g["names"]), g["label"]
            assert all(CHURCH_ID.fullmatch(i) for i in g["ids"]), g["label"]
        assert all(len(g["ids"]) == len(set(g["ids"])) for g in groups)

        page.evaluate(RECORD_ANNOUNCEMENTS)
        bundang = page.evaluate(CHURCH_ID_OF, "분당성당")
        select.select_option(label="분당교회")
        assert _ls(page, "bible-parish") == bundang
        page.wait_for_function("() => window.__said.includes('소속교회 분당교회')")

        close_popovers(page)
        pop.wait_for(state="hidden")
        pop = open_settings(page)
        page.wait_for_function(PARISH_READY)
        select = pop.get_by_label("소속교회", exact=True)
        assert select.input_value() == bundang
        select.select_option(label="선택 안 함")
        assert _ls(page, "bible-parish") == ""
    finally:
        ctx.close()


def test_parish_info_button_opens_and_closes_the_description(browser):
    """소속교회 라벨 옆 ⓘ 단추가 행 아래의 설명을 열고, 다시 누르면 닫는다. 설명에는 닫기 단추(✕)가 없고 포커스는 ⓘ 단추에 남는다
    (ADR-041 §7, 사용자 결정 2026-12-23, #1048)."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open(page)
        pop = open_settings(page)
        btn = pop.get_by_role("button", name="소속교회 안내", exact=True)
        assert btn.get_attribute("aria-expanded") == "false"
        desc = pop.locator(f"#{btn.get_attribute('aria-controls')}")
        assert desc.is_hidden()
        btn.click()
        assert desc.is_visible()
        assert btn.get_attribute("aria-expanded") == "true"
        assert "소속교회의 성당 축성일과 교구설립일에 그날의 전례독서와 본기도를 보여줍니다." in desc.inner_text()
        # 설명은 소속교회 행 바로 아래다
        assert page.evaluate("(d) => d.previousElementSibling.querySelector('select') !== null", desc.element_handle())
        assert desc.get_by_role("button").count() == 0   # 닫기 단추가 없다
        btn.click()
        assert desc.is_hidden()
        assert btn.get_attribute("aria-expanded") == "false"
        assert page.evaluate("() => document.activeElement.getAttribute('aria-label')") == "소속교회 안내"
    finally:
        ctx.close()


# ⓘ 단추의 누르는 영역(::after)과, 그 영역이 덮는 것. 영역은 단추의 상자를 기준으로 놓이므로 계산한 값에 단추의 자리를 더한다.
# 단추마다 화면 가운데로 스크롤한 뒤에 재므로, 좌표를 눌러 볼 때는 `only`에 그 단추의 이름을 주어 하나만 잰다.
HIT_AREA_FACTS = """([root, only]) => {
  const view = document.querySelector(root);
  const box = (el) => { const b = el.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom }; };
  const overlap = (a, b) => Math.min(Math.min(a.r, b.r) - Math.max(a.l, b.l), Math.min(a.b, b.b) - Math.max(a.t, b.t));
  const area = (btn) => {
    const after = getComputedStyle(btn, '::after');
    const shift = new DOMMatrix(after.transform);
    const b = box(btn);
    const l = b.l + parseFloat(after.left) + shift.e, t = b.t + parseFloat(after.top) + shift.f;
    return { l, t, r: l + parseFloat(after.width), b: t + parseFloat(after.height) };
  };
  const shown = (selector) => [...view.querySelectorAll(selector)].filter((el) => el.getClientRects().length);
  const controls = shown('select, button, input, label, a');
  const buttons = shown('.settings-drive-info-btn');
  return buttons.filter((btn) => !only || btn.getAttribute('aria-label') === only).map((btn) => {
    btn.scrollIntoView({ block: 'center', behavior: 'instant' });
    const hit = area(btn);
    const b = box(btn);
    const label = btn.closest('.settings-label');
    const text = label ? box(label.firstElementChild === btn ? (() => { const r = document.createRange(); r.selectNode(label.firstChild); return r; })() : label.firstElementChild) : null;
    const control = label ? label.closest('.settings-row').querySelector('select, .settings-action-btn, .switch') : null;
    return {
      name: btn.getAttribute('aria-label'),
      info: btn.classList.contains('settings-drive-info-btn'),
      width: hit.r - hit.l,
      height: hit.b - hit.t,
      hit,
      iconOnLabelLine: text ? (b.t + b.b) / 2 > text.t && (b.t + b.b) / 2 < text.b : null,
      controlOnLabelLine: control ? box(control).t < b.b && box(control).b > b.t : null,
      overText: text ? overlap(hit, text) : null,
      // 다른 컨트롤의 상자와, 다른 ⓘ 단추의 누르는 영역
      covered: [
        ...controls.filter((el) => el !== btn && overlap(hit, box(el)) > 0.05),
        ...buttons.filter((el) => el !== btn && overlap(hit, area(el)) > 0.05),
      ].map((el) => el.getAttribute('aria-label') || el.textContent.trim().slice(0, 12)),
      corners: [[hit.l + 1, hit.t + 1], [hit.r - 1, hit.t + 1], [hit.l + 1, hit.b - 1], [hit.r - 1, hit.b - 1]]
        .map(([x, y]) => btn.contains(document.elementFromPoint(x, y))),
    };
  });
}"""


def test_info_buttons_have_a_hit_area_wider_than_the_glyph_that_covers_nothing_else(browser):
    """ⓘ 단추는 누르는 영역이 그림보다 넓고, 그 영역은 라벨의 글자도, 다른 컨트롤도, 서로의 영역도 덮지 않는다.
    그림은 글자 크기를 따라 커져도 라벨과 같은 줄에 있다. 팝오버와 폭 360px 이상의 기본 글자 크기에서는 선택 상자도 같은 줄이고,
    폭 320px에서는 선택 상자가 아랫줄에 있어도 영역이 선택 상자를 덮지 않는다. 영역의 크기는 ADR-041 §7의 수치다."""
    # 글자 크기마다 ⓘ 영역의 폭과 높이. 설명에는 닫기 단추가 없다(사용자 결정 2026-12-23, #1048)
    # 높이는 줄의 위아래 여백이 8px이 되어(#1070) 기본 글자 크기부터 44px이다
    sizes = {16: (32.6, 42.5), 18: (35.2, 44), 20: (37.8, 44), 22: (40.3, 44), 24: (42.9, 44)}
    # 끝의 둘은 선택 상자(소속교회, 세례명)와 백업 & 동기화의 단추가 라벨과 같은 줄에 있는지다. 한글 글자의 폭이 정하므로,
    # 여유가 7px이 안 되어 글꼴에 따라 달라질 수 있는 곳은 None으로 두고 보지 않는다
    for root, options, font, select_on_label_line, action_on_label_line in (
        (".settings-popover", {}, 18, True, True),
        (".settings-popover", {}, 24, True, True),
        (".settings-view", {"viewport": MOBILE_VIEWPORT, "user_agent": IPHONE_UA}, 18, True, True),
        (".settings-view", {"viewport": MOBILE_VIEWPORT, "user_agent": IPHONE_UA}, 24, False, None),
        (".settings-view", {"viewport": {"width": 360, "height": 640}, "user_agent": IPHONE_UA}, 18, None, True),   # 라벨과 선택 상자 사이가 가장 좁다
        (".settings-view", {"viewport": {"width": 360, "height": 640}, "user_agent": IPHONE_UA}, 20, False, True),
        (".settings-view", {"viewport": {"width": 360, "height": 640}, "user_agent": IPHONE_UA}, 22, False, None),
        (".settings-view", {"viewport": {"width": 320, "height": 640}, "user_agent": IPHONE_UA}, 16, None, True),   # 카드(ADR-092 §5)로 여유가 2px
        (".settings-view", {"viewport": {"width": 320, "height": 640}, "user_agent": IPHONE_UA}, 24, False, False),
        (".settings-view", {"viewport": {"width": 699, "height": 1024}, "user_agent": IPHONE_UA}, 16, True, True),  # 작은 화면의 가장 넓은 폭. 설명이 한 줄이다
    ):
        case = (root, options.get("viewport"), font)
        ctx = browser.new_context(**options)
        # 「해 질 때 저녁기도」의 ⓘ도 보게 예식문 전체로 둔다(독서만이면 그 줄을 숨긴다, ADR-074 §3)
        ctx.add_init_script(CLEAR_APP_STORAGE + f"localStorage.setItem('bible-font-size', '{font}'); localStorage.setItem('bible-office-body', 'rite');")
        page = ctx.new_page()
        try:
            if root == ".settings-popover":
                _open(page)
                open_settings(page)
                # 패널이 오른쪽에서 밀려 들어오는 동안에는 잰 자리와 누르는 자리가 어긋난다(ADR-097 §3)
                page.wait_for_function("() => document.querySelector('.settings-popover').getAnimations().every((a) => a.playState === 'finished')")
            else:
                page.goto(f"{BASE}/settings")
                page.wait_for_selector(".settings-view .btn-group")
            view = page.locator(root)
            info_w, info_h = sizes[font]

            def check(facts):
                for f in facts:
                    where = (case, f["name"])
                    assert f["info"], where
                    if f["info"]:
                        assert abs(f["width"] - info_w) < 0.2 and abs(f["height"] - info_h) < 0.2, (where, f["width"], f["height"])
                        # 폭 320px 글자 24px에서는 스위치가 63px로 넓어져(#1070) 「해 질 때 저녁기도」의 칸에 이름과 ⓘ가 다 들어가지 않는다(3px).
                        # 이름은 첫 줄에 남고 ⓘ가 둘째 줄로 내려간다. 브라우저는 단추 앞에서 줄을 바꾸므로 마지막 낱말과 함께 내려가게 할 수 없다
                        narrowest_sunset = f["name"] == "해 질 때 저녁기도 안내" and (options.get("viewport") or {}).get("width") == 320 and font == 24
                        assert f["iconOnLabelLine"] or narrowest_sunset, where
                        assert f["overText"] < 0.05, (where, f["overText"])
                        # 오프라인 저장, 자동 업데이트, 해 질 때 저녁기도, 디버그 모드의 스위치는 줄의 격자에서 늘 라벨과 같은 줄이다(ADR-045 §2,
                        # ADR-067 §3, ADR-074 §3, ADR-077 §1). 화면 꺼짐 방지는 라벨 줄에 컨트롤이 없고 슬라이더가 아랫줄이다(ADR-065 §1)
                        # 위의 경우에 스위치는 이름의 첫 줄에 있고 ⓘ의 줄에는 없다
                        sunset_on_label_line = None if narrowest_sunset else True
                        on_label_line = {"백업 및 동기화 안내": action_on_label_line, "오프라인 저장 안내": True,
                                         "자동 업데이트 안내": True, "해 질 때 저녁기도 안내": sunset_on_label_line, "디버그 모드 안내": True,
                                         "화면 꺼짐 방지 안내": None,
                                         # 「키보드 단축키」(#1122)의 스위치도 자동 업데이트처럼 줄의 격자에서 라벨과 같은 줄이다
                                         "단축키 목록": True}.get(
                            f["name"], select_on_label_line)
                        assert on_label_line is None or f["controlOnLabelLine"] is on_label_line, where
                    assert f["covered"] == [], (where, f["covered"])
                    assert all(f["corners"]), (where, f["corners"])   # 영역의 네 귀퉁이를 누르면 이 단추가 받는다

            closed = page.evaluate(HIT_AREA_FACTS, [root, None])
            assert [f["name"] for f in closed][:3] == ["해 질 때 저녁기도 안내", "소속교회 안내", "세례명 안내"], case
            check(closed)
            for f in closed:
                view.get_by_role("button", name=f["name"], exact=True).click()
            opened = page.evaluate(HIT_AREA_FACTS, [root, None])
            assert len(opened) == len(closed), case   # 설명에는 닫기 단추가 없다
            check(opened)
            # 영역이 단추 밖으로 나가도 가로로 스크롤되지 않는다
            assert page.evaluate("(root) => { const v = document.querySelector(root); return v.scrollWidth <= v.clientWidth"
                                 " && document.documentElement.scrollWidth <= document.documentElement.clientWidth; }", root), case

            # 그림 밖, 영역의 가장자리를 눌러도 단추가 눌린다
            for name in ("소속교회 안내", "세례명 안내"):
                btn = view.get_by_role("button", name=name, exact=True)
                area = page.evaluate(HIT_AREA_FACTS, [root, name])[0]["hit"]
                page.mouse.click(area["l"] + 2, area["b"] - 2)
                assert btn.get_attribute("aria-expanded") == "false", (case, name)
                area = page.evaluate(HIT_AREA_FACTS, [root, name])[0]["hit"]
                page.mouse.click(area["r"] - 2, area["t"] + 2)
                assert btn.get_attribute("aria-expanded") == "true", (case, name)
        finally:
            ctx.close()


def test_escape_on_the_mobile_settings_view_closes_the_open_description(browser):
    """팝오버가 없는 모바일 설정 화면에서 Esc는 펼친 단추를 접는다. 설명도 함께 닫혀 단추의 상태와 어긋나지 않는다(ADR-041 §7)."""
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/settings")
        page.wait_for_selector(".settings-view .btn-group")
        view = page.locator(".settings-view")
        for name in ("소속교회 안내", "백업 및 동기화 안내"):
            btn = view.get_by_role("button", name=name, exact=True)
            if btn.count() == 0:
                continue   # 백업 & 동기화는 동기화 모듈이 있을 때만 보인다
            desc = view.locator(f"#{btn.get_attribute('aria-controls')}")
            btn.click()
            assert desc.is_visible(), name
            page.keyboard.press("Escape")
            desc.wait_for(state="hidden")
            assert btn.get_attribute("aria-expanded") == "false", name
    finally:
        ctx.close()


def test_parish_select_explains_when_the_list_cannot_load(browser):
    """교회 목록을 받지 못하면 선택 상자를 고를 수 없게(흐리게) 두고 ⓘ 설명 아래에 안내를 보인다. 다른 설정은 그대로 쓸 수 있다(ADR-041 §9)."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.route("**/data/lectionary/local-observances.json", lambda route: route.abort())
    page = ctx.new_page()
    try:
        _open(page)
        pop = open_settings(page)
        note = pop.get_by_text("교회 목록을 불러오지 못했습니다. 인터넷 연결을 확인한 뒤 설정을 다시 열어 주세요.", exact=True)
        note.wait_for()
        select = pop.get_by_label("소속교회", exact=True)
        assert select.is_disabled()
        assert select.locator("option").all_inner_texts() == ["목록 없음"]
        assert select.get_attribute("aria-describedby") == note.get_attribute("id")
        assert select.evaluate("(s) => getComputedStyle(s).opacity") == "0.35"
        # 안내는 ⓘ 설명 행 다음이라, 설명을 열어도 행 바로 아래에 열린다
        info_id = pop.get_by_role("button", name="소속교회 안내", exact=True).get_attribute("aria-controls")
        assert note.evaluate("(n) => n.previousElementSibling.id") == info_id
        pop.get_by_role("switch", name="대체 독서 표시").click()
        assert _ls(page, "bible-lectionary-alt-show") == "1"
    finally:
        ctx.close()


def test_parish_select_gives_up_waiting_after_ten_seconds(browser):
    """응답 없이 멈춘 요청은 10초 뒤 받지 못한 것으로 보고 안내한다. 「불러오는 중」에 머물지 않는다(ADR-041 §9).
    시험은 실제로 10초를 기다리지 않고 페이지의 시계를 앞으로 돌린다(`page.clock`)."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.route("**/data/lectionary/local-observances.json", lambda route: None)   # 답하지 않는다
    page = ctx.new_page()
    page.clock.install()
    try:
        _open(page)
        pop = open_settings(page)
        select = pop.get_by_label("소속교회", exact=True)
        assert select.locator("option").all_inner_texts() == ["불러오는 중"]
        page.clock.fast_forward(9_000)
        assert select.locator("option").all_inner_texts() == ["불러오는 중"]   # 10초 전에는 기다린다
        page.clock.fast_forward(2_000)
        pop.get_by_text("교회 목록을 불러오지 못했습니다.", exact=False).wait_for(timeout=3_000)
        assert select.locator("option").all_inner_texts() == ["목록 없음"]
    finally:
        ctx.close()


def test_parish_select_explains_an_outdated_table(browser):
    """식별자가 없는 옛 표(업데이트 전에 받아 둔 사본)를 받으면 인터넷 연결 탓이 아니라 아직 업데이트하지 못했다고 안내한다(ADR-041 §9)."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    old = '{"parishes": [{"id": "par-용인성당", "name": "용인성당", "diocese": "서울"}]}'
    ctx.route("**/data/lectionary/local-observances.json",
              lambda route: route.fulfill(status=200, content_type="application/json", body=old))
    page = ctx.new_page()
    try:
        _open(page)
        pop = open_settings(page)
        pop.get_by_text("교회 목록을 아직 업데이트하지 못했습니다. 잠시 뒤 설정을 다시 열어 주세요.", exact=True).wait_for()
        assert pop.get_by_label("소속교회", exact=True).is_disabled()
    finally:
        ctx.close()


def test_parish_saved_id_missing_from_the_list_is_kept_until_cleared(browser):
    """저장한 식별자가 목록에 없으면(교회가 표에서 빠진 경우) 「목록에 없는 교회」를 고른 채 보이고 값을 지우지 않는다.
    「선택 안 함」을 고르면 지워지고, 그 항목은 목록에서 빠진다(ADR-041 §9)."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE + "localStorage.setItem('bible-parish', 'zzzzzz')")
    page = ctx.new_page()
    try:
        _open(page)
        pop = open_settings(page)
        page.wait_for_function(PARISH_READY)
        select = pop.get_by_label("소속교회", exact=True)
        assert select.input_value() == "zzzzzz"
        assert select.locator("option:checked").inner_text() == "목록에 없는 교회"
        assert _ls(page, "bible-parish") == "zzzzzz"
        select.select_option(label="선택 안 함")
        assert _ls(page, "bible-parish") == ""
        assert select.locator("option", has_text="목록에 없는 교회").count() == 0
    finally:
        ctx.close()


# ── 세례명 (ADR-041 §5, §7, §9) ──────────────────────────────────────────────

SAINTS = """async () => (await (await fetch('/data/lectionary/sanctoral.json')).json()).saints"""


def test_saint_select_lists_saints_in_the_table_order_and_saves_the_id(browser):
    """세례명은 데이터 성인 표의 차례(이름순) 그대로인 112명의 목록이고, 고르면 성인 식별자를 저장하고 알린다. 상자의 폭은 11rem이라
    긴 호칭은 말줄임으로 잘리고 팝오버가 넓어지지 않는다. 소속교회 상자도 같은 폭이다(ADR-041 §5, §8, §9, 사용자 결정 2026-11-10)."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open(page)
        pop = open_settings(page)
        page.wait_for_function(SAINT_READY)
        select = pop.get_by_label("세례명", exact=True)
        saints = page.evaluate(SAINTS)
        assert len(saints) == 112
        options = select.evaluate("(s) => [...s.options].map((o) => [o.value, o.textContent])")
        assert options == [["", "선택 안 함"]] + [[s["id"], s["title"]] for s in saints]
        assert all(CHURCH_ID.fullmatch(s["id"]) for s in saints)

        page.evaluate(RECORD_ANNOUNCEMENTS)
        peter = next(s["id"] for s in saints if s["title"] == "사도 성 베드로")
        select.select_option(label="사도 성 베드로")
        assert _ls(page, "bible-baptismal-saint") == peter
        page.wait_for_function("() => window.__said.includes('세례명 사도 성 베드로')")

        # 가장 긴 호칭(36자)을 골라도 상자는 11rem이고 글이 잘린다. 팝오버는 가로로 넘치지 않는다
        select.select_option(label="토마스 크랜머(캔터베리 대주교, 전례개혁자, 순교자, 1556년)")
        page.wait_for_function(PARISH_READY)
        facts = page.evaluate(f"""() => {{
          const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
          const box = (name) => ({SELECT_NAMED})(name);
          const pop = document.querySelector('.settings-popover');
          return {{ rem, saint: box('세례명').getBoundingClientRect().width, parish: box('소속교회').getBoundingClientRect().width,
            overflow: getComputedStyle(box('세례명')).textOverflow, popFits: pop.scrollWidth <= pop.clientWidth }};
        }}""")
        assert abs(facts["saint"] - 11 * facts["rem"]) < 1 and abs(facts["parish"] - 11 * facts["rem"]) < 1, facts
        assert facts["overflow"] == "ellipsis" and facts["popFits"], facts

        close_popovers(page)
        pop.wait_for(state="hidden")
        pop = open_settings(page)
        page.wait_for_function(SAINT_READY)
        select = pop.get_by_label("세례명", exact=True)
        assert select.locator("option:checked").inner_text() == "토마스 크랜머(캔터베리 대주교, 전례개혁자, 순교자, 1556년)"
        select.select_option(label="선택 안 함")
        assert _ls(page, "bible-baptismal-saint") == ""
        page.wait_for_function("() => window.__said.at(-1) === '세례명 선택 안 함'")
    finally:
        ctx.close()


def test_saint_info_and_the_notes_when_the_list_cannot_load(browser):
    """세례명의 ⓘ 단추가 설명을 연다. 성인 목록을 받지 못하면 「목록 없음」으로 고를 수 없게 두고 성인 목록의 안내를 보인다.
    소속교회는 그대로 고를 수 있다(ADR-041 §7, §9)."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.route("**/data/lectionary/sanctoral.json", lambda route: route.abort())
    page = ctx.new_page()
    try:
        _open(page)
        pop = open_settings(page)
        btn = pop.get_by_role("button", name="세례명 안내", exact=True)
        btn.click()
        desc = pop.locator(f"#{btn.get_attribute('aria-controls')}")
        assert ("세례명과 일치하는 성인 축일에 성인을 기념하는 전례독서를 보여줍니다. "
                "성인 목록에 세례명이 없는 분들에게는 모든 성인의 날이 있습니다! ❤️") in desc.inner_text()
        assert desc.get_by_role("button").count() == 0   # 닫기 단추가 없다(#1048)
        note = pop.get_by_text("성인 목록을 불러오지 못했습니다. 인터넷 연결을 확인한 뒤 설정을 다시 열어 주세요.", exact=True)
        note.wait_for()
        select = pop.get_by_label("세례명", exact=True)
        assert select.is_disabled() and select.locator("option").all_inner_texts() == ["목록 없음"]
        assert select.get_attribute("aria-describedby") == note.get_attribute("id")
        page.wait_for_function(PARISH_READY)
    finally:
        ctx.close()


def _fulfill_json(body):
    """경로 처리 함수 — Playwright는 받는 인자 수를 보고 요청 객체를 넘기므로, 기본값 인자로 본문을 묶지 않는다."""
    return lambda route: route.fulfill(status=200, content_type="application/json", body=body)


def test_saint_list_from_an_outdated_table_and_a_saved_id_missing_from_the_list(browser):
    """성인 목록이 없는 옛 표(업데이트 전에 받아 둔 사본)면 업데이트를 안내한다. 축일이 없는 성인은 엔진도 싣지 않으므로 목록에 넣지
    않는다(PR #545 리뷰). 저장한 식별자가 목록에 없으면 「목록에 없는 성인」을 고른 채 보이고 값을 지우지 않는다(ADR-041 §9)."""
    old_tables = [
        '{"entries": []}',   # 성인 목록이 없는 옛 표
        '{"entries": [], "saints": [{"id": "k7m3qx", "name": "가", "title": "가 성인"}, {"id": "k7m3qy", "name": "나", "title": "나 성인", "feasts": []}]}',
    ]
    for body in old_tables:
        ctx = browser.new_context()
        ctx.add_init_script(CLEAR_APP_STORAGE)
        ctx.route("**/data/lectionary/sanctoral.json", _fulfill_json(body))
        page = ctx.new_page()
        try:
            _open(page)
            pop = open_settings(page)
            pop.get_by_text("성인 목록을 아직 업데이트하지 못했습니다. 잠시 뒤 설정을 다시 열어 주세요.", exact=True).wait_for()
            assert pop.get_by_label("세례명", exact=True).is_disabled(), body
        finally:
            ctx.close()

    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE + "localStorage.setItem('bible-baptismal-saint', 'zzzzzz')")
    page = ctx.new_page()
    try:
        _open(page)
        pop = open_settings(page)
        page.wait_for_function(SAINT_READY)
        select = pop.get_by_label("세례명", exact=True)
        assert select.locator("option:checked").inner_text() == "목록에 없는 성인"
        assert _ls(page, "bible-baptismal-saint") == "zzzzzz"
        select.select_option(label="선택 안 함")
        assert _ls(page, "bible-baptismal-saint") == ""
        assert select.locator("option", has_text="목록에 없는 성인").count() == 0
    finally:
        ctx.close()


# ── 토글 결과 알림 ─────────────────────────────────────────────────────────────

def test_toggle_result_is_announced_after_the_view_redraws(browser):
    """토글이 화면을 다시 그리면 화면 제목을 알린 뒤에 결과를 알린다. 스크린 리더가 듣는 마지막 말이 토글 결과다. 외경은 별도 섹션을
    고른 사람이 켜는 경우다(처음 값은 구약에 포함, ADR-092 §6)."""
    for path, ready, switch, said in (
        ("/old_testament", ".book-list", "외경을 구약에 포함", "구약에 외경 포함"),
        ("/deuterocanon", ".book-list", "외경을 구약에 포함", "구약에 외경 포함"),   # 외경 탭이 없어져 구약으로 옮긴 뒤에 알린다
        ("/lectionary/2026-06-29", ".lectionary", "대체 독서 표시", "대체 독서 표시"),
    ):
        ctx = browser.new_context()
        ctx.add_init_script(CLEAR_APP_STORAGE + "localStorage.setItem('bible-book-order', 'canonical');")
        page = ctx.new_page()
        try:
            page.goto(f"{BASE}{path}")
            page.wait_for_selector(ready, timeout=20_000)
            pop = open_settings(page)
            page.evaluate(RECORD_ANNOUNCEMENTS)
            pop.get_by_role("switch", name=switch).click()
            page.wait_for_function("(said) => window.__said.at(-1) === said", arg=said)
            page.wait_for_timeout(300)   # 다시 그리는 일이 다 끝난 뒤에도 그 말이 남아 있다
            assert page.evaluate("() => window.__said.at(-1)") == said, path
            assert page.inner_text("#a11y-announce") == said, path
        finally:
            ctx.close()


def test_연속_재생_줄은_오디오북을_끄면_숨는다(browser):
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open(page)
        pop = open_settings(page)
        cont = pop.get_by_role("switch", name="연속 재생")
        assert cont.is_visible() and cont.is_checked()
        pop.get_by_role("switch", name="오디오북").click()
        page.wait_for_function("() => localStorage.getItem('bible-audio-show') === '0'")
        assert not cont.is_visible()
        pop.get_by_role("switch", name="오디오북").click()
        page.wait_for_function("() => localStorage.getItem('bible-audio-show') === '1'")
        assert cont.is_visible()
    finally:
        ctx.close()


def test_toggle_result_keeps_the_title_of_a_view_opened_meanwhile(browser):
    """자료를 받는 동안 토글을 누르고 다른 화면으로 옮기면, 다시 그리기가 끝나도 새 화면의 제목 알림이 남는다."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    held = []
    try:
        _open(page)
        page.route("**/data/lectionary/**", lambda route: held.append(route))   # 전례독서 자료를 받지 못한 채 머문다
        page.evaluate("() => window.navigate('/lectionary/2026-06-29')")
        page.wait_for_selector(".loading")
        for _ in range(100):             # 자료 요청이 나갈 때까지 기다린다
            if held:
                break
            page.wait_for_timeout(50)
        assert held
        pop = open_settings(page)
        page.evaluate(RECORD_ANNOUNCEMENTS)
        pop.get_by_role("switch", name="대체 독서 표시").click()
        page.evaluate("() => window.navigate('/john/3')")
        page.wait_for_selector(".chapter-text")
        page.wait_for_function("() => window.__said.length > 0")
        title = page.evaluate("() => window.__said.at(-1)")
        assert "3" in title, title
        for route in held:
            route.continue_()
        page.wait_for_timeout(500)       # 옛 다시 그리기가 끝난 뒤에도 새 화면의 제목이 남아 있다
        assert page.evaluate("() => window.__said.at(-1)") == title
    finally:
        ctx.close()


# ── 책 순서 ──────────────────────────────────────────────────────────────────

def test_book_order_vulgate(browser):
    """「외경을 구약에 포함」의 처음 값은 켬이고 저장한 값이 없다(ADR-092 §6). 끄면 canonical, 다시 켜면 vulgate를 저장한다. 이름이 켰을 때의
    뜻이라 설명 글은 없다(사용자 결정 2026-12-23, #1048)."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open(page)
        pop = open_settings(page)
        sw = pop.get_by_role("switch", name="외경을 구약에 포함")
        assert sw.is_checked() is True
        assert sw.get_attribute("aria-describedby") is None
        assert _ls(page, "bible-book-order") is None   # 처음 값은 저장하지 않아 동기화로 다른 기기의 값을 덮지 않는다
        # 책 순서 변경은 목록 뷰를 다시 그린다(route()) → 설정 팝오버가 닫힌다. 영속값을 확인한 뒤 설정을 다시 연다.
        sw.click()
        page.wait_for_function("() => localStorage.getItem('bible-book-order') === 'canonical'")
        pop = open_settings(page)
        pop.get_by_role("switch", name="외경을 구약에 포함").click()
        page.wait_for_function("() => localStorage.getItem('bible-book-order') === 'vulgate'")
        pop = open_settings(page)
        sw = pop.get_by_role("switch", name="외경을 구약에 포함")
        assert sw.is_checked() is True
    finally:
        ctx.close()


def test_book_order_canonical(browser):
    """외경을 별도 섹션에 두기로 저장한 사람은 처음 값이 바뀌어도 그대로다(ADR-092 §6). 스위치는 꺼져 있고 외경 탭이 있다."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE + "localStorage.setItem('bible-book-order', 'canonical');")
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/old_testament")
        page.wait_for_selector(".book-list")
        assert page.locator("a[href='/deuterocanon']").count() == 1
        pop = open_settings(page)
        sw = pop.get_by_role("switch", name="외경을 구약에 포함")
        assert sw.is_checked() is False
    finally:
        ctx.close()


def test_long_switch_names_wrap_between_words_beside_a_centred_switch(browser):
    """이름이 길어진 스위치 줄(「외경을 구약에 포함」, 「요일과 절기에 맞춘 송가」, 「절기에 맞춰 바탕색 적용」)은 좁은 화면과 큰 글자에서 이름이 낱말 사이에서 감기고, 스위치는 오른쪽에서 이름의 가운데 높이에 있으며 이름과 겹치지 않는다
    (사용자 결정 2026-12-23, #1048). 큰 화면의 설정 패널에서는 모두 한 줄이다."""
    names = ["외경을 구약에 포함", "요일과 절기에 맞춘 송가", "절기에 맞춰 바탕색 적용"]
    for root, options, font, one_line in (
        (".settings-popover", {}, 18, True),
        (".settings-view", {"viewport": MOBILE_VIEWPORT, "user_agent": IPHONE_UA}, 18, True),
        (".settings-view", {"viewport": {"width": 320, "height": 640}, "user_agent": IPHONE_UA}, 18, None),
        (".settings-view", {"viewport": {"width": 320, "height": 640}, "user_agent": IPHONE_UA}, 24, None),
    ):
        ctx = browser.new_context(**options)
        ctx.add_init_script(CLEAR_APP_STORAGE + f"localStorage.setItem('bible-font-size', '{font}'); localStorage.setItem('bible-office-body', 'rite');")
        page = ctx.new_page()
        try:
            if root == ".settings-popover":
                _open(page)
                open_settings(page)
            else:
                page.goto(f"{BASE}/settings")
                page.wait_for_selector(".settings-view .btn-group")
            for name in names:
                facts = page.evaluate("""([root, name]) => {
                  const sw = document.querySelector(root).querySelector(`input[role="switch"][aria-label="${name}"]`);
                  const row = sw.closest('.settings-row'), label = row.querySelector('.settings-label');
                  const lb = label.getBoundingClientRect(), sb = sw.closest('.switch').getBoundingClientRect();
                  const lh = parseFloat(getComputedStyle(label).lineHeight);
                  const words = name.split(' ');
                  // 줄마다 첫 글자의 자리: 낱말 가운데서 감기면 낱말의 첫 글자가 아닌 글자가 줄의 맨 앞이다
                  const text = label.firstChild, range = document.createRange();
                  const starts = [];
                  let top = null;
                  for (let i = 0; i < text.length; i++) {
                    range.setStart(text, i); range.setEnd(text, i + 1);
                    const r = range.getBoundingClientRect();
                    if (r.width && (top === null || r.top > top + 2)) { starts.push(i); top = r.top; }
                  }
                  return { lines: Math.round(lb.height / lh), mid: (sb.top + sb.bottom) / 2 - (lb.top + lb.bottom) / 2, apart: sb.left - lb.right,
                           over: row.scrollWidth - row.clientWidth, midWord: starts.some((i) => i > 0 && name[i - 1] !== ' ') };
                }""", [root, name])
                where = (root, options.get("viewport"), font, name)
                if one_line:
                    assert facts["lines"] == 1, (where, facts)
                assert not facts["midWord"], (where, facts)
                assert facts["apart"] > 0 and facts["over"] <= 0, (where, facts)
                assert abs(facts["mid"]) <= 1, (where, facts)
        finally:
            ctx.close()


# ── 글자 크기 ─────────────────────────────────────────────────────────────────

def test_font_size_increase(browser):
    """「가+」 클릭 → fontSize 20px (기본 18px → +1단계)."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open(page)
        open_settings(page).get_by_role("button", name="글자 크게").click()
        page.wait_for_timeout(100)
        assert _ls(page, "bible-font-size") == "20"
        fs = page.evaluate("() => document.documentElement.style.fontSize")
        assert fs == "20px"
    finally:
        ctx.close()


def test_font_size_decrease(browser):
    """「가-」 클릭 → fontSize 16px (기본 18px → -1단계)."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open(page)
        open_settings(page).get_by_role("button", name="글자 작게").click()
        page.wait_for_timeout(100)
        assert _ls(page, "bible-font-size") == "16"
    finally:
        ctx.close()


def test_font_size_has_no_reset_and_shows_the_size_between_the_buttons(browser):
    """글자 크기는 「가-」, 지금 값(「18」), 「가+」다. 기본 크기로 되돌리는 단추는 없다. 단계가 다섯이라 가장 먼 곳에서도 세 번이면
    돌아온다(사용자 결정 2026-12-24, ADR-101 §6, #1080). 가장 작은 크기와 가장 큰 크기에서 그쪽 단추를 쓸 수 없다."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open(page)
        pop = open_settings(page)
        group = pop.get_by_role("group", name="글자 크기 18")
        assert group.get_by_role("button").all_inner_texts() == ["가-", "가+"]
        assert pop.get_by_role("button", name="글자 크기 초기화").count() == 0
        assert group.locator(".settings-size-value").inner_text() == "18"
        pop.get_by_role("button", name="글자 작게").click()
        assert pop.get_by_role("button", name="글자 작게").is_disabled()
        for _ in range(4):
            pop.get_by_role("button", name="글자 크게").click()
        assert _ls(page, "bible-font-size") == "24"
        assert pop.get_by_role("button", name="글자 크게").is_disabled()
        assert pop.locator(".settings-size-value").inner_text() == "24"
    finally:
        ctx.close()


# ── 테마 ─────────────────────────────────────────────────────────────────────

def test_theme_dark(browser):
    """'다크' 클릭 → html[data-theme='dark'], bible-theme='dark'."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open(page)
        open_settings(page).get_by_role("button", name="다크").click()
        page.wait_for_timeout(100)
        assert _ls(page, "bible-theme") == "dark"
        assert _html_attr(page, "data-theme") == "dark"
    finally:
        ctx.close()


def test_theme_light(browser):
    """'라이트' 클릭 → html[data-theme='light'], bible-theme='light'."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open(page)
        open_settings(page).get_by_role("button", name="라이트").click()
        page.wait_for_timeout(100)
        assert _ls(page, "bible-theme") == "light"
        assert _html_attr(page, "data-theme") == "light"
    finally:
        ctx.close()


# ── 캐시 초기화 ───────────────────────────────────────────────────────────────

def test_cache_clear_removes_caches(browser):
    """캐시 초기화 버튼 클릭 → clearAllCaches()가 실행되어 심어둔 캐시를 삭제한다.

    service_workers="block"으로 SW 간섭을 차단해 캐시 상태를 안정적으로 검증한다.
    (블록하지 않으면 clearAllCaches 내부의 reg.unregister()가 headless chromium
    에서 resolve 되지 않아 location.reload()까지 못 가고 테스트가 멈춘다.)
    """
    ctx = browser.new_context(service_workers="block")
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open(page)
        page.evaluate("""async () => {
            const c = await caches.open('e2e-test');
            await c.put('/e2e-marker', new Response('ok'));
        }""")
        has_before = page.evaluate("async () => await caches.has('e2e-test')")
        assert has_before, "e2e-test cache should exist before clear"

        # clearAllCaches: the app's confirm dialog (ADR-095 §1) → 「비우기」 → delete all → location.reload().
        # expect_navigation() is racy for in-page reloads; instead drop a window
        # sentinel and wait for the reload to wipe it (fresh document), then for
        # the shell to re-render. wait_for_function survives the navigation.
        page.evaluate("() => { window.__preReload = true; }")
        open_settings(page).get_by_role("button", name="캐시 초기화").click()
        page.wait_for_selector("#bm-confirm-modal:not([hidden])")
        assert page.inner_text("#bm-confirm-title") == "캐시 초기화"
        # 브라우저의 confirm()이 아니라 앱의 확인 창이다. 처음 포커스는 「취소」(되돌릴 수 없는 동작에 두지 않는다).
        page.wait_for_function("() => document.activeElement?.id === 'bm-confirm-cancel'")
        page.locator("#bm-confirm-ok").click()
        page.wait_for_function("() => window.__preReload === undefined")
        page.wait_for_selector("#search-input", state="attached")

        has_after = page.evaluate("async () => await caches.has('e2e-test')")
        assert not has_after, "e2e-test cache should be deleted after reload"
    finally:
        ctx.close()


# ── 영속성 ───────────────────────────────────────────────────────────────────

def test_settings_persist_after_reload(browser):
    """다크 테마 + 글자 크기 증가 저장 후 reload → 동일 설정이 적용된다.

    add_init_script는 reload 시에도 재실행되므로, 최초 로드 후 evaluate()로
    스토리지를 수동 초기화해 reload 시 클리어되지 않도록 한다.
    """
    ctx = browser.new_context()
    page = ctx.new_page()
    try:
        _open(page)
        # Init_script 없이 수동 초기화 → reload 시 재실행 안 됨
        page.evaluate(CLEAR_APP_STORAGE)

        pop = open_settings(page)
        pop.get_by_role("button", name="다크").click()
        pop.get_by_role("button", name="글자 크게").click()
        page.wait_for_timeout(100)

        page.reload()
        page.wait_for_selector("#search-input")

        assert _html_attr(page, "data-theme") == "dark", \
            "Dark theme should persist after reload"
        assert page.evaluate("() => document.documentElement.style.fontSize") == "20px", \
            "Font size should persist after reload"
    finally:
        ctx.close()


# ── 오프라인 저장 (ADR-045) ──────────────────────────────────────────────────
# 서비스 워커를 막고 연다. 화면 없는 Chromium에서는 서비스 워커의 설치가 멈추고(known-issues §6.1), 막으면 페이지의
# 요청을 page.route로 바꿔 줄 수 있다. 서비스 워커를 거치는 길(머리글로 저장을 건너뛰기, 크기 목록을 DATA_CACHE에
# 두기)은 dev 배포에서 확인한다.

OFFLINE_SWITCH = "오프라인 저장"
DATA_CACHE_KEYS = """async () => {
  if (!(await caches.has('data'))) return null;
  const cache = await caches.open('data');
  return (await cache.keys()).map((r) => new URL(r.url).pathname.slice('/data/'.length));
}"""


def _offline_ctx(browser, **options):
    ctx = browser.new_context(service_workers="block", **options)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    return ctx


def _small_size_list(page, per_group=3):
    """크기 목록을 묶음마다 앞의 몇 파일로 줄인다. 받는 시험이 1,500개가 넘는 파일을 다 받지 않게 한다."""
    def handle(route):
        data = route.fetch().json()
        counts, keep = {}, []
        for key in data["sizes"]:
            group = key.split("/")[0] if "/" in key else "search"
            if counts.get(group, 0) < per_group:
                counts[group] = counts.get(group, 0) + 1
                keep.append(key)
        route.fulfill(json={"format": 1, "sizes": {k: data["sizes"][k] for k in keep},
                            "gzip_sizes": {k: data["gzip_sizes"][k] for k in keep}})
    page.route("**/data/bible-sizes.json", handle)


def _caption(root):
    return root.locator(".offline-caption")


def test_offline_save_row_sits_above_backup_and_shows_the_total(browser):
    ctx = _offline_ctx(browser)
    page = ctx.new_page()
    try:
        _open(page)
        pop = open_settings(page)
        system = pop.locator(".settings-section", has=page.locator("h2", has_text="시스템"))
        # 「키보드 단축키」(ADR-092 §5)가 맨 위이고, 그 아래가 「오프라인 저장」이다(ADR-045 §2)
        assert system.locator(".settings-label").all_inner_texts()[:3] == ["키보드 단축키", "오프라인 저장", "백업 & 동기화"]
        switch = system.get_by_role("switch", name=OFFLINE_SWITCH)
        assert switch.is_checked() is False
        page.wait_for_function("() => /MB$/.test(document.querySelector('.settings-popover .offline-caption').textContent)")
        # 크기만 이름 옆 같은 줄에 있다(사용자 결정 2026-12-23, #1048)
        assert re.fullmatch(r"\d+\.\dMB", _caption(system).inner_text())
        assert system.locator(".offline-row .settings-toggle-text .offline-caption").evaluate("""(c) => {
            const l = c.closest('.offline-row').querySelector('label').getBoundingClientRect(), b = c.getBoundingClientRect();
            return b.top < l.bottom - 2 && b.left > l.right; }""")
        assert system.locator(".offline-progress").is_hidden()
    finally:
        ctx.close()


# 설정의 줄이 구독하기 전에 offlineSave.subscribe를 감싸, 시험이 상태를 바꿔 보낼 수 있게 한다
_CAPTURE_OFFLINE_LISTENERS = """(() => {
  let v;
  Object.defineProperty(window, 'offlineSave', { configurable: true, get: () => v, set(x) {
    const sub = x.subscribe;
    window.__offlineListeners = new Set();
    x.subscribe = (fn) => { window.__offlineListeners.add(fn); const off = sub(fn); return () => { window.__offlineListeners.delete(fn); off(); }; };
    v = x;
  } });
})()"""

# 「오프라인 저장」 줄의 높이, 글의 위치와 줄 수, 스위치의 세로 가운데와 이름 첫 줄의 세로 가운데의 차이(다른 스위치 줄의 값과 비교한다)
_OFFLINE_ROW_FACTS = """(state) => {
  for (const fn of window.__offlineListeners) fn(state);
  const row = document.querySelector('.settings-view .offline-row');
  const label = row.querySelector('label'), cap = row.querySelector('.offline-caption');
  const range = document.createRange(); range.selectNodeContents(label); const t = range.getClientRects()[0];
  const sw = row.querySelector('.switch').getBoundingClientRect(), c = cap.getBoundingClientRect();
  const lh = parseFloat(getComputedStyle(cap).lineHeight);
  const plain = [...document.querySelectorAll('.settings-view .settings-row')]
    .filter((r) => r.querySelector('.switch') && r.getClientRects().length && !r.matches('.offline-row, .sunset-row'))
    .map((r) => { const s = r.querySelector('.switch').getBoundingClientRect();
      const n = r.querySelector('.settings-label label') || r.querySelector('.settings-label');
      const rg = document.createRange(); rg.selectNodeContents(n); const nt = rg.getClientRects()[0];
      return (s.top + s.bottom) / 2 - (nt.top + nt.bottom) / 2; }).sort((a, b) => a - b);
  const l = label.getBoundingClientRect();
  return { text: cap.textContent, h: row.getBoundingClientRect().height, capTop: c.top - row.getBoundingClientRect().top,
           below: c.top >= l.bottom - 1, beside: c.top < l.bottom - 2 && c.left > l.right,
           inName: cap.parentElement.matches('.settings-toggle-text'), lines: Math.round(c.height / lh),
           off: (sw.top + sw.bottom) / 2 - (t.top + t.bottom) / 2, reference: plain[Math.floor(plain.length / 2)] };
}"""

# 저장 중의 값은 지어낸 것이다. 자릿수가 바뀌는 차례로 늘어난다. 마지막이 저장 중의 가장 긴 글이다
_SAVING_STATES = [(1.2e6, 17.5e6), (9.9e6, 17.5e6), (12.3e6, 17.5e6), (12.3e6, 123.4e6), (123.4e6, 123.4e6)]


@pytest.mark.parametrize(("width", "font"), [(390, 16), (390, 24), (320, 16), (320, 24)], ids=lambda v: str(v))
def test_offline_save_progress_stays_below_the_name_and_the_done_text_beside_it(browser, width, font):
    """저장하는 동안 진행 중인 크기의 글은 숫자의 자릿수가 바뀌어도 늘 이름 아래 한 줄이고(스위치 아래까지 쓰는 줄 전체 폭이라 320px의 가장
    큰 글자에서도 한 줄이다), 줄의 높이와 글의 세로 위치가 변하지 않는다. 멈춘 상태의 진행 크기도 같은 자리다. 다 저장한 글은 이름 옆의
    칸으로 돌아간다. 스위치는 다른 스위치 줄처럼 이름 첫 줄의 세로 가운데에 있다(사용자 결정 2026-12-27, #1294)."""
    ctx = _offline_ctx(browser, viewport={"width": width, "height": 900}, user_agent=IPHONE_UA)
    page = ctx.new_page()
    try:
        page.add_init_script(f"try {{ localStorage.setItem('bible-font-size', '{font}') }} catch (e) {{}}")
        page.add_init_script(_CAPTURE_OFFLINE_LISTENERS)
        page.goto(f"{BASE}/settings")
        page.locator(".settings-view .offline-row").wait_for(state="visible")
        page.wait_for_function("() => window.__offlineListeners && window.__offlineListeners.size > 0")
        # 줄이 꺼진 때의 크기를 받아 그린 뒤에 상태를 바꾼다. 늦게 온 크기가 시험의 상태를 덮어쓰지 않게 한다
        page.wait_for_function("() => /MB$/.test(document.querySelector('.settings-view .offline-caption').textContent)")
        saving = [page.evaluate(_OFFLINE_ROW_FACTS, {"status": "saving", "saved": s, "total": t}) for s, t in _SAVING_STATES]
        paused = [page.evaluate(_OFFLINE_ROW_FACTS, {"status": st, "saved": 7.0e6, "total": 17.5e6}) for st in ("offline", "failed")]
        done = page.evaluate(_OFFLINE_ROW_FACTS, {"status": "done", "saved": 19.7e6, "total": 19.7e6})
        assert saving[-1]["text"] == "저장 중 123.4MB / 123.4MB", saving[-1]
        for f in saving:
            assert f["below"] and not f["inName"] and f["lines"] == 1, json.dumps(f, ensure_ascii=False)
            assert abs(f["off"] - f["reference"]) <= 0.6, f
        # 저장 중에는 줄의 높이와 글의 세로 위치가 변하지 않는다
        assert len({round(f["h"], 1) for f in saving}) == 1, saving
        assert len({round(f["capTop"], 1) for f in saving}) == 1, saving
        for f in paused:
            assert f["below"] and not f["inName"], json.dumps(f, ensure_ascii=False)
        # 마친 뒤에는 이름의 칸이다. 자리가 있으면 이름 옆 같은 줄이다(390px 기본 글자)
        assert done["inName"], json.dumps(done, ensure_ascii=False)
        assert abs(done["off"] - done["reference"]) <= 0.6, done
        if width == 390 and font == 16:
            assert done["beside"], json.dumps(done, ensure_ascii=False)
        # 숫자는 고정폭이다
        assert page.locator(".settings-view .offline-caption").evaluate("(c) => getComputedStyle(c).fontVariantNumeric") == "tabular-nums"
    finally:
        ctx.close()


def test_offline_save_saves_every_file_of_the_size_list(browser):
    """실제 크기 목록의 파일을 모두 받고, 시작과 끝을 스크린 리더에 알린다."""
    ctx = _offline_ctx(browser)
    page = ctx.new_page()
    try:
        _open(page)
        page.evaluate(RECORD_ANNOUNCEMENTS)
        pop = open_settings(page)
        pop.get_by_role("switch", name=OFFLINE_SWITCH).click()
        page.wait_for_function("() => /모두 저장됨$/.test(document.querySelector('.settings-popover .offline-caption').textContent)",
                               timeout=120_000)
        expected = page.evaluate("""async () => {
          const list = await (await fetch('/data/bible-sizes.json')).json();
          return Object.keys(list.sizes).sort();
        }""")
        assert len(expected) > 1500
        saved = set(page.evaluate(DATA_CACHE_KEYS))
        assert [k for k in expected if k not in saved] == []
        assert "lectionary/office-readings.json" in saved   # 캘린더 목록과 아침기도, 저녁기도 탭이 읽는다(ADR-056 §5)
        assert "lectionary/daily-office.json" in saved   # 아침기도와 저녁기도 탭을 예식문 전체로 볼 때 읽는다(ADR-059 §3)
        assert _ls(page, "bible-offline-save") == "1"
        done = _caption(pop).inner_text()
        assert re.fullmatch(r"\d+\.\dMB 모두 저장됨", done)
        said = page.evaluate("() => window.__said")
        assert "오프라인 저장을 시작합니다" in said and done in said
        assert pop.locator(".offline-progress").is_hidden()
    finally:
        ctx.close()


def test_offline_save_keeps_files_until_delete_is_confirmed(browser):
    """끄면 확인 창을 띄운다. 「취소」는 그대로 두고, 「삭제」는 저장한 자료를 지우고 스위치를 끈다(ADR-045 §6)."""
    ctx = _offline_ctx(browser, viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA)
    page = ctx.new_page()
    try:
        _small_size_list(page)
        page.goto(f"{BASE}/settings")
        view = page.locator(".settings-view")
        switch = view.get_by_role("switch", name=OFFLINE_SWITCH)
        switch.click()
        page.wait_for_function("() => /모두 저장됨$/.test(document.querySelector('.settings-view .offline-caption').textContent)")
        assert len(page.evaluate(DATA_CACHE_KEYS)) > 0

        switch.click()
        modal = page.locator("#bm-confirm-modal")
        modal.wait_for(state="visible")
        assert modal.locator("#bm-confirm-title").inner_text() == "오프라인 저장 끄기"
        assert re.match(r"기기에 저장한 성서 본문과 교회력 자료 \d+\.\dMB를 삭제할까요\? 삭제한 뒤에는 인터넷에 연결되어야 "
                        r"이 자료를 볼 수 있습니다\. 북마크와 설정은 지우지 않습니다\.$", modal.locator("#bm-confirm-body").inner_text())
        assert page.evaluate("() => document.activeElement.textContent") == "취소"
        assert switch.is_checked() is True, "창이 열린 동안 스위치는 켜진 채다"
        page.keyboard.press("Enter")   # 「취소」
        modal.wait_for(state="hidden")
        assert switch.is_checked() is True
        assert len(page.evaluate(DATA_CACHE_KEYS)) > 0

        switch.click()
        modal.wait_for(state="visible")
        modal.get_by_role("button", name="삭제").click()
        page.wait_for_function("() => !document.querySelector('.settings-view .offline-row .switch-input').checked")
        wait_until_async(page, "async () => !(await caches.has('data'))")
        assert _ls(page, "bible-offline-save") is None
    finally:
        ctx.close()


def test_offline_save_waits_for_the_network_and_resumes(browser):
    ctx = _offline_ctx(browser)
    page = ctx.new_page()
    try:
        _small_size_list(page)
        _open(page)
        pop = open_settings(page)
        ctx.set_offline(True)
        pop.get_by_role("switch", name=OFFLINE_SWITCH).click()
        page.wait_for_function("() => document.querySelector('.settings-popover .offline-caption').textContent.startsWith('인터넷에 연결되면 이어서 저장합니다.')")
        assert pop.get_by_role("switch", name=OFFLINE_SWITCH).is_checked() is True
        ctx.set_offline(False)
        page.wait_for_function("() => /모두 저장됨$/.test(document.querySelector('.settings-popover .offline-caption').textContent)")
    finally:
        ctx.close()


def test_offline_save_reports_a_server_error_and_keeps_the_switch_on(browser):
    ctx = _offline_ctx(browser)
    page = ctx.new_page()
    try:
        _small_size_list(page)
        page.route("**/data/search-ot.json", lambda route: route.fulfill(status=500, body=""))
        _open(page)
        pop = open_settings(page)
        pop.get_by_role("switch", name=OFFLINE_SWITCH).click()
        page.wait_for_function("() => document.querySelector('.settings-popover .offline-caption').textContent.startsWith('일부 자료를 받지 못했습니다.')")
        assert re.fullmatch(r"일부 자료를 받지 못했습니다\. 잠시 뒤 이어서 저장합니다\. \d+\.\dMB / \d+\.\dMB",
                            _caption(pop).inner_text())
        assert pop.get_by_role("switch", name=OFFLINE_SWITCH).is_checked() is True
        assert pop.locator(".offline-progress").is_visible()
    finally:
        ctx.close()


def test_offline_save_stops_and_turns_off_when_space_runs_out(browser):
    ctx = _offline_ctx(browser)
    ctx.add_init_script("navigator.storage.estimate = async () => ({ quota: 1000, usage: 900 });")
    page = ctx.new_page()
    try:
        _small_size_list(page)
        _open(page)
        pop = open_settings(page)
        pop.get_by_role("switch", name=OFFLINE_SWITCH).click()
        page.wait_for_function("() => document.querySelector('.settings-popover .offline-caption').textContent.startsWith('기기의 저장 공간이')")
        assert _caption(pop).inner_text() == "기기의 저장 공간이 모자라 저장하지 못했습니다. 공간을 비운 뒤 다시 켜 주세요."
        assert "offline-caption--warn" in (_caption(pop).get_attribute("class") or "")
        assert pop.get_by_role("switch", name=OFFLINE_SWITCH).is_checked() is False
        assert _ls(page, "bible-offline-save") is None
    finally:
        ctx.close()


def test_offline_save_info_gives_the_safari_sentence_only_in_a_safari_tab(browser):
    """설명에는 크기를 적지 않는다. 크기는 줄 아래의 글에만 있다(ADR-045 §2)."""
    text = ("성서 본문과 검색 자료, 캘린더와 전례독서에 쓰는 교회력 자료를 기기에 저장해 인터넷에 연결되지 않아도 "
            "모두 볼 수 있게 합니다. {safari}오디오 파일은 재생할 때 다운로드됩니다.")
    safari = "Safari에서 7일 넘게 열지 않으면 저장한 자료가 지워질 수 있습니다. 홈 화면에 추가한 앱에서 켜면 오래 보관됩니다. "
    for options, expect_safari in (({}, False), ({"viewport": MOBILE_VIEWPORT, "user_agent": IPHONE_UA}, True)):
        ctx = _offline_ctx(browser, **options)
        page = ctx.new_page()
        try:
            if expect_safari:
                page.goto(f"{BASE}/settings")
                root = page.locator(".settings-view")
            else:
                _open(page)
                root = open_settings(page)
            root.get_by_role("button", name="오프라인 저장 안내").click()
            desc = root.locator(".settings-drive-info-row:not([hidden]) .settings-drive-info-desc")
            assert desc.inner_text() == text.format(safari=safari if expect_safari else "")
        finally:
            ctx.close()


def test_info_description_closes_with_its_info_button_only(browser):
    """설명에는 닫기 단추(✕)가 없다. ⓘ 단추를 다시 누르면 닫히고 포커스는 ⓘ 단추에 남는다(ADR-041 §7, 사용자 결정 2026-12-23, #1048)."""
    ctx = browser.new_context(viewport={"width": 360, "height": 640}, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/settings")
        view = page.locator(".settings-view")
        page.wait_for_selector(".settings-view .btn-group")
        assert view.get_by_text("✕").count() == 0
        for name in ("오프라인 저장 안내", "백업 및 동기화 안내", "소속교회 안내", "세례명 안내"):
            btn = view.get_by_role("button", name=name, exact=True)
            if btn.count() == 0:
                continue   # 백업 & 동기화와 오프라인 저장은 그 모듈이 있을 때만 보인다
            desc = view.locator(f"#{btn.get_attribute('aria-controls')}")
            btn.click()
            assert desc.is_visible(), name
            assert desc.locator(".settings-drive-info-close").count() == 0, name
            assert "✕" not in desc.inner_text(), name
            btn.click()
            assert desc.is_hidden(), name
            assert btn.get_attribute("aria-expanded") == "false", name
            assert page.evaluate("() => document.activeElement.getAttribute('aria-label')") == name
    finally:
        ctx.close()


def test_drive_info_says_sync_is_not_real_time(browser):
    """백업 & 동기화 설명은 실시간 동기화가 아니라고 적고(ADR-079 §3), 320px 화면에서 가로로 넘치지 않는다."""
    ctx = browser.new_context(viewport={"width": 320, "height": 568}, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/settings")
        view = page.locator(".settings-view")
        view.get_by_role("button", name="백업 및 동기화 안내").click()
        desc = view.locator(".settings-drive-info-row:not([hidden]) .settings-drive-info-desc")
        assert desc.text_content() == (
            "북마크·설정·읽기 기록을 Google Drive에 백업하고 여러 기기에서 동기화합니다. "
            "실시간 동기화가 아니어서 다른 기기의 변경이 바로 보이지 않을 수 있습니다.")
        assert desc.evaluate("(d) => d.scrollWidth <= d.clientWidth")
    finally:
        ctx.close()


# ── 버전 줄 (ADR-063 §1) ─────────────────────────────────────────────────────

ABOUT = "#profile-menu .profile-menu-about"


def _open_about(page):
    """홈의 프로필 메뉴를 열고 맨 아래의 저작권과 버전 줄을 돌려준다(ADR-092 §4)."""
    page.goto(f"{BASE}/")
    page.locator(".home .profile-btn").click()
    about = page.locator(ABOUT)
    about.wait_for(state="visible")
    return about


def _version_link(page):
    link = page.locator(f"{ABOUT} p a")
    link.wait_for(state="visible")
    return link


def test_version_line_shows_the_build_ids_on_a_dev_host_without_overflow_at_320px(browser):
    """배포한 빌드의 version.json 사본에는 앱의 빌드 번호가, 데이터 빌드의 data-version.json에는 데이터 버전과 데이터 빌드 번호가 있다.
    프로필 메뉴 맨 아래(ADR-092 §4)가 둘을 「X.Y.Z.N」과 「YYYY.MM.DD.N」으로 보이고(ADR-070 §4), dev 호스트(로컬 포함)에서는 앱 버전이
    그 빌드의 pre-release 노트로 링크한다(ADR-063 §1, ADR-070 §2). 줄은 서비스의 저작권과 앱 버전, 성서의 저작권, 데이터, 개인정보처리방침의
    차례이고, 데이터 줄은 링크가 아니다. 320px 화면에서 가로로 넘치지 않는다."""
    ctx = browser.new_context(viewport={"width": 320, "height": 640}, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.route("**/version.json", _fulfill_json('{"version": "2.2.11", "data_formats": [1], "app_commit": "f3da15e", "build": 3}'))
    ctx.route("**/data/data-version.json",
              _fulfill_json('{"format": 1, "commit": "c03e052", "version": "2026.11.29", "build": 1}'))
    page = ctx.new_page()
    try:
        about = _open_about(page)
        page.wait_for_function(f"() => /2026\\.11\\.29\\.1/.test(document.querySelector({ABOUT!r}).textContent)")
        link = _version_link(page)
        assert link.inner_text().strip() == "Via Media 2.2.11.3"
        assert link.get_attribute("href") == "https://github.com/anglican-kr/common-bible/releases/tag/2.2.11.3"
        assert [t.strip() for t in about.locator(":scope > *").all_inner_texts()] == [
            "© 대한성공회, Via Media 2.2.11.3", "© 대한성서공회, 공동번역성서 개정판", "데이터 2026.11.29.1", "개인정보처리방침", "오픈소스 라이선스"]
        assert about.locator("p a").count() == 1   # 앱 버전
        assert about.locator(":scope > a").evaluate_all("(els) => els.map((a) => a.getAttribute('href'))") == ["/privacy.html", "/js/licenses.html"]
        # 누르는 영역은 저마다 44px이고 서로 겹치지 않으며, 글은 한 줄 반 안쪽으로 가깝다. 라이선스는 강조하지 않는다(사용자 지적 2026-12-27)
        # 메뉴가 커지며 나타나는 동안은 작게 재므로 그 움직임이 끝난 뒤에 잰다
        page.wait_for_function("() => document.getElementById('profile-menu').getAnimations().every((a) => a.playState === 'finished')")
        links = about.locator(":scope > a").evaluate_all("""(els) => els.map((a) => { const b = a.getBoundingClientRect(); const r = document.createRange();
          r.selectNodeContents(a); const t = r.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, text: t.top, line: t.height, weight: getComputedStyle(a).fontWeight }; })""")
        assert all(b["bottom"] - b["top"] >= 43.5 for b in links) and links[1]["top"] >= links[0]["bottom"], links
        assert links[1]["text"] - links[0]["text"] <= 1.6 * max(b["line"] for b in links), links
        assert [b["weight"] for b in links] == ["700", "400"], links
        assert page.evaluate("() => { const m = document.getElementById('profile-menu'); return m.getBoundingClientRect().bottom; }") >= links[1]["bottom"], links
        facts = page.evaluate(f"""() => {{ const a = document.querySelector({ABOUT!r}); const m = document.getElementById('profile-menu');
          return {{ rows: [...a.querySelectorAll(':scope > p')].map((p) => new Set([...p.getClientRects()].map((r) => Math.round(r.top))).size),
                   over: m.scrollWidth - m.clientWidth, right: m.getBoundingClientRect().right,
                   page: document.documentElement.scrollWidth }}; }}""")
        assert facts["rows"] == [1, 1, 1], facts
        assert facts["over"] <= 0 and facts["right"] <= 320 and facts["page"] <= 320, facts
    finally:
        ctx.close()


def test_licence_page_fits_a_320px_screen_and_leads_back(browser):
    """프로필 메뉴의 「오픈소스 라이선스」가 여는 문서는 Phosphor Icons의 저작권 표시를 보이고, 320px에서 넘치지 않으며, 앱으로 돌아가는 링크가 있다(#1205)."""
    ctx = browser.new_context(viewport={"width": 320, "height": 640})
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/js/licenses.html")
        assert page.locator("h1").inner_text() == "오픈소스 라이선스"
        assert "Copyright (c) 2023 Phosphor Icons" in page.locator(".license").inner_text()
        assert page.evaluate("() => document.documentElement.scrollWidth") <= 320
        assert page.locator("header a").get_attribute("href") == "/"
    finally:
        ctx.close()


def test_settings_have_no_version_line_now(browser):
    """설정 화면 맨 아래의 저작권과 버전 줄은 없앴다(ADR-092 §4). 버전은 프로필 메뉴에서 본다."""
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/settings")
        page.wait_for_selector(".settings-view .settings-card")
        assert page.locator(".settings-view").get_by_text("대한성서공회").count() == 0
        assert page.locator(".settings-view a[href*='github.com']").count() == 0
    finally:
        ctx.close()


def test_version_line_reads_the_data_commit_from_the_data_build(browser):
    """데이터는 앱과 따로 배포한다(ADR-061 §6). 데이터 커밋은 데이터 빌드의 data-version.json이 알려 주고, 앱 빌드의
    version.json에 적힌 값보다 앞선다. 데이터 버전이 없는 데이터 빌드(ADR-063 전에 만든 것)는 데이터 해시만 보인다."""
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.route("**/version.json", _fulfill_json('{"version": "2.3.0", "data_formats": [1], "app_commit": "9985216", "build": 4}'))
    ctx.route("**/data/data-version.json", _fulfill_json('{"format": 1, "commit": "82c056b"}'))
    page = ctx.new_page()
    try:
        about = _open_about(page)
        page.wait_for_function(f"() => /82c056b/.test(document.querySelector({ABOUT!r}).textContent)")
        assert _version_link(page).inner_text().strip() == "Via Media 2.3.0.4"
        assert "데이터 82c056b" in about.inner_text()
    finally:
        ctx.close()


def test_version_line_shows_the_date_and_hash_for_a_data_build_without_a_build_number(browser):
    """빌드 번호가 없는 데이터 빌드(ADR-070 전에 만든 것, 되돌린 것)는 지금처럼 날짜와 데이터 해시를 보인다. 운영의 데이터는
    앱보다 늦게 바뀔 수 있어 실제로 생기는 경우다(ADR-070 §4)."""
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.route("**/version.json", _fulfill_json('{"version": "2.2.11", "data_formats": [1], "app_commit": "f3da15e", "build": 3}'))
    ctx.route("**/data/data-version.json", _fulfill_json('{"format": 1, "commit": "c03e052", "version": "2026.11.29"}'))
    page = ctx.new_page()
    try:
        about = _open_about(page)
        page.wait_for_function(f"() => /c03e052/.test(document.querySelector({ABOUT!r}).textContent)")
        assert _version_link(page).inner_text().strip() == "Via Media 2.2.11.3"
        assert "데이터 2026.11.29-c03e052" in about.inner_text()
    finally:
        ctx.close()


def test_data_of_a_format_this_app_cannot_read_shows_the_update_notice(browser):
    """앱은 시작할 때 서버 데이터의 형식 번호를 자기 version.json의 data_formats와 견주고, 읽지 못하면 새 앱으로 바꾼다
    (ADR-063 §5). e2e는 서비스 워커를 쓰지 않으므로 바꿀 새 앱이 없어, 안내만 남는다. 320px에서도 넘치지 않는다."""
    ctx = browser.new_context(viewport={"width": 320, "height": 640}, user_agent=IPHONE_UA, service_workers="block")
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.route("**/version.json", _fulfill_json('{"version": "2.2.11", "data_formats": [1], "app_commit": "f3da15e"}'))
    ctx.route("**/data/data-version.json", _fulfill_json('{"format": 2, "commit": "c03e052", "version": "2026.11.29"}'))
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/gen/1")
        notice = page.locator("#notice-stack #app-update-required")
        notice.wait_for(state="visible")
        assert notice.inner_text().strip() == "새 버전으로 업데이트하는 중입니다. 잠시 기다려 주세요."
        page.wait_for_function("() => document.getElementById('a11y-announce').textContent.includes('새 버전으로 업데이트하는 중입니다')")
        box = notice.bounding_box()
        assert box and box["x"] >= 0 and box["x"] + box["width"] <= 320, box
        assert page.evaluate("() => document.documentElement.scrollWidth") <= 320
    finally:
        ctx.close()


def test_data_this_app_reads_shows_no_update_notice(browser):
    """형식 번호를 읽는 데이터면 안내가 없다(ADR-063 §5). 프로필 메뉴의 버전 줄이 데이터 버전을 받은 뒤에 본다."""
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA, service_workers="block")
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.route("**/version.json", _fulfill_json('{"version": "2.2.11", "data_formats": [1], "app_commit": "f3da15e"}'))
    ctx.route("**/data/data-version.json", _fulfill_json('{"format": 1, "commit": "c03e052", "version": "2026.11.29"}'))
    page = ctx.new_page()
    try:
        _open_about(page)
        page.wait_for_function(f"() => /2026\\.11\\.29-c03e052/.test(document.querySelector({ABOUT!r}).textContent)")
        assert page.locator("#app-update-required").count() == 0
    finally:
        ctx.close()


def test_version_line_without_build_ids_shows_the_version_and_its_release(browser):
    """저장소의 version.json(로컬 서버가 내주는 파일)에는 빌드 식별자가 없다. 그러면 운영과 같이 버전과 그 Release 링크다."""
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open_about(page)
        version = page.evaluate("() => fetch('/version.json').then((r) => r.json()).then((d) => d.version)")
        link = _version_link(page)
        page.wait_for_function(f"() => document.querySelector({ABOUT!r}).textContent.includes({version!r})")
        assert link.inner_text().strip() == f"Via Media {version}"
        assert link.get_attribute("href") == f"https://github.com/anglican-kr/common-bible/releases/tag/{version}"
    finally:
        ctx.close()


# ── 「업데이트」 줄의 지금 버전 (#1098) ──────────────────────────────────────

UPDATE_TEXT = ".settings-row.update-row .settings-toggle-text"
UPDATE_VERSION = ".settings-row.update-row .update-version"
# 버전 줄과 같이 빌드 번호가 있는 사본(dev 호스트인 로컬에서는 「X.Y.Z.N」)
BUILD_VERSION_JSON = '{"version": "2.2.11", "data_formats": [1], "app_commit": "f3da15e", "build": 3}'


def _visible_version(page, root=".settings-view"):
    """「업데이트」 이름 옆에 눈에 보이는 버전(화면 읽기 프로그램에만 읽히는 앞말은 뺀다)."""
    return page.evaluate("""(sel) => { const c = document.querySelector(sel); if (!c) return null;
        return [...c.childNodes].filter((n) => !(n.classList && n.classList.contains('sr-only'))).map((n) => n.textContent).join(''); }""",
                         f"{root} {UPDATE_VERSION}")


def test_update_row_shows_the_running_version_as_the_version_line(browser):
    """「업데이트」 이름 옆에 지금의 앱 버전을 보조 글자로 적는다. 값과 표기는 프로필 메뉴 맨 아래의 앱 줄에서 앱 이름을 뺀 것과 같다
    (`shownVersion`, ADR-070 §4. dev 호스트는 「2.2.11.3」). 화면 읽기 프로그램에는 「업데이트, 지금 버전 2.2.11.3」으로 읽힌다(#1098)."""
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.route("**/version.json", _fulfill_json(BUILD_VERSION_JSON))
    page = ctx.new_page()
    try:
        about = _open_about(page)
        page.wait_for_function(f"() => document.querySelector({ABOUT!r}).textContent.includes('2.2.11.3')")
        app_line = _version_link(page).inner_text().strip()
        page.keyboard.press("Escape")
        page.goto(f"{BASE}/settings")
        page.wait_for_function(f"() => (document.querySelector('.settings-view {UPDATE_VERSION}')?.textContent || '').includes('2.2.11')")
        assert app_line == f"Via Media {_visible_version(page)}"
        assert _visible_version(page) == "2.2.11.3"
        # 이름 옆의 보조 글자(「해 질 때 저녁기도」의 시각과 같은 규칙), 읽히는 글
        cls = page.locator(f".settings-view {UPDATE_VERSION}").get_attribute("class")
        assert "settings-toggle-caption" in cls
        assert page.locator(f".settings-view {UPDATE_TEXT}").text_content() == "업데이트, 지금 버전 2.2.11.3"
        facts = page.evaluate(f"""() => {{ const row = document.querySelector('.settings-view .settings-row.update-row');
            const label = row.querySelector('.settings-label').getBoundingClientRect(), v = row.querySelector('.update-version').getBoundingClientRect();
            return {{ beside: v.left > label.right && v.top < label.bottom }}; }}""")
        assert facts["beside"], facts
        # 업데이트 확인 단추는 그대로다
        assert page.locator(".settings-view").get_by_role("button", name="업데이트 지금 확인").count() == 1
    finally:
        ctx.close()


def test_update_row_version_is_empty_until_the_version_is_read(browser):
    """버전을 아직 읽지 못했으면 비워 두고, 읽으면 채운다. 읽지 못하면 계속 비어 있다(#1098)."""
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE + """
      const realFetch = window.fetch.bind(window);
      window.__versionGate = new Promise((go) => { window.__releaseVersion = go; });
      window.fetch = (url, ...rest) => String(url).endsWith('/version.json')
        ? window.__versionGate.then(() => realFetch(url, ...rest)) : realFetch(url, ...rest);""")
    ctx.route("**/version.json", _fulfill_json(BUILD_VERSION_JSON))
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/settings")
        page.wait_for_selector(f".settings-view {UPDATE_VERSION}", state="attached")
        assert page.evaluate("() => window.appVersion") is None
        assert page.locator(f".settings-view {UPDATE_VERSION}").text_content() == ""
        page.evaluate("() => window.__releaseVersion()")
        page.wait_for_function(f"() => document.querySelector('.settings-view {UPDATE_VERSION}').textContent.endsWith('2.2.11.3')")
    finally:
        ctx.close()

    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.route("**/version.json", lambda route: route.abort())
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/settings")
        page.wait_for_function("() => window.appVersion === ''", timeout=10_000)
        page.wait_for_selector(f".settings-view {UPDATE_VERSION}", state="attached")
        assert page.locator(f".settings-view {UPDATE_VERSION}").text_content() == ""
    finally:
        ctx.close()


@pytest.mark.parametrize("font", [16, 24])
def test_update_row_version_fits_at_320px(browser, font):
    """폭 320px에서 가장 작은 글자와 가장 큰 글자로도 「업데이트」 줄이 카드와 화면을 넘지 않는다. 들어가지 않으면 이름 아래로 간다(#1098)."""
    ctx = browser.new_context(viewport={"width": 320, "height": 700}, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE + f"localStorage.setItem('bible-font-size', '{font}');")
    ctx.route("**/version.json", _fulfill_json(BUILD_VERSION_JSON))
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/settings")
        page.wait_for_function(f"() => (document.querySelector('.settings-view {UPDATE_VERSION}')?.textContent || '').endsWith('2.2.11.3')")
        facts = page.evaluate("""() => { const row = document.querySelector('.settings-view .settings-row.update-row');
            const card = row.closest('.settings-card').getBoundingClientRect();
            const parts = [row, ...row.querySelectorAll('*')].map((e) => e.getBoundingClientRect()).filter((r) => r.width > 1);
            return { inside: parts.every((r) => r.left >= card.left - 0.5 && r.right <= card.right + 0.5),
                     page: document.documentElement.scrollWidth <= innerWidth }; }""")
        assert facts["inside"] and facts["page"], facts
    finally:
        ctx.close()


def test_update_row_version_is_in_the_large_settings_panel_too(browser):
    """큰 화면의 설정 패널에도 같은 줄이다(#1098)."""
    ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.route("**/version.json", _fulfill_json(BUILD_VERSION_JSON))
    page = ctx.new_page()
    try:
        _open(page)
        popover = open_settings(page)
        page.wait_for_function(f"() => (document.querySelector('.settings-popover {UPDATE_VERSION}')?.textContent || '').endsWith('2.2.11.3')")
        assert popover.locator(UPDATE_TEXT).text_content() == "업데이트, 지금 버전 2.2.11.3"
        assert page.evaluate("""() => { const row = document.querySelector('.settings-popover .settings-row.update-row');
            const card = row.closest('.settings-card').getBoundingClientRect();
            return [...row.querySelectorAll('*')].every((e) => { const r = e.getBoundingClientRect(); return r.width <= 1 || r.right <= card.right + 0.5; }); }""")
    finally:
        ctx.close()


# ── 화면 꺼짐 방지 (ADR-065) ─────────────────────────────────────────────────

# 화면 켜 두기(navigator.wakeLock)와 진동(navigator.vibrate)을 가짜로 바꾼다. 요청과 해제를 window.__wakeLog에, 진동을
# window.__vibrateLog에 적는다. 헤드리스 Chromium의 진짜 요청은 권한이 없어 거절되므로 요청과 해제의 차례를 이것으로 본다.
FAKE_WAKE_LOCK = """
(() => {
  window.__wakeLog = [];
  window.__vibrateLog = [];
  const wakeLock = {
    request: async (type) => {
      window.__wakeLog.push('request:' + type);
      const s = new EventTarget();
      s.released = false;
      s.type = type;
      s.release = async () => {
        if (s.released) return;
        s.released = true;
        window.__wakeLog.push('release');
        s.dispatchEvent(new Event('release'));
      };
      return s;
    },
  };
  Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: wakeLock });
  Object.defineProperty(navigator, 'vibrate', { configurable: true, value: (p) => { window.__vibrateLog.push(p); return true; } });
})();
"""
NO_WAKE_LOCK = "delete Navigator.prototype.wakeLock;"
KEEP_AWAKE_INFO = "마지막으로 사용한 뒤 정한 시간 동안 화면이 꺼지지 않게 합니다. 배터리를 더 빨리 소모합니다."
APPEARANCE_LABELS = ["글자 크기", "화면 글꼴", "본문 글꼴", "테마", "절기에 맞춰 바탕색 적용"]   # 글꼴 두 행은 글자 크기 다음(ADR-101 §6)


def _appearance_labels(page, root):
    section = page.locator(root).locator(".settings-section", has=page.locator("h2", has_text="모양"))
    return section.locator(".settings-label").all_inner_texts()


def _switch(page, root):
    return page.locator(root).get_by_role("switch", name="화면 꺼짐 방지", exact=True)


def _slider(page, root):
    return page.locator(root).get_by_role("slider", name="화면을 켜 두는 시간")


def _shown_value(page, root):
    """(스위치가 켜졌는가, 슬라이더의 값, 라벨 아래의 글). 끈 동안 슬라이더와 글은 숨고 None이다(ADR-065 §1)."""
    on = _switch(page, root).is_checked()
    slider = _slider(page, root)
    caption = page.locator(root).locator(".keep-awake-caption")
    if not on:
        assert slider.is_hidden() and caption.is_hidden()
        return (False, None, None)
    return (True, slider.get_attribute("aria-valuetext"), caption.inner_text())


def _wake_log(page):
    return page.evaluate("() => window.__wakeLog")


def _vibrations(page):
    return page.evaluate("() => window.__vibrateLog.length")


def test_keep_awake_row_is_last_in_appearance_and_off_by_default(browser):
    """「화면 꺼짐 방지」는 「모양」의 「절기에 맞춰 바탕색 적용」 다음, 마지막 행이고 처음에는 꺼져 있다. 꺼져 있으면 슬라이더가 없고 요청하지 않는다(ADR-065 §1)."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(FAKE_WAKE_LOCK)
    page = ctx.new_page()
    try:
        _open(page)
        open_settings(page)
        root = ".settings-popover"
        assert _appearance_labels(page, root) == APPEARANCE_LABELS + ["화면 꺼짐 방지"]
        assert _shown_value(page, root) == (False, None, None)
        hidden_slider = page.locator(root).locator('[data-setting="keep-awake"]')   # 숨긴 슬라이더는 역할로 찾을 수 없다
        assert hidden_slider.get_attribute("min") == "0" and hidden_slider.get_attribute("max") == "5"
        assert _ls(page, "bible-keep-awake-minutes") is None
        assert _wake_log(page) == []
    finally:
        ctx.close()


def test_keep_awake_info_button_opens_the_description(browser):
    """라벨 옆 ⓘ 단추가 행 아래에 설명을 열고, 닫기 단추가 닫으며 포커스를 ⓘ 단추로 돌린다(ADR-065 §1, ADR-041 §7)."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(FAKE_WAKE_LOCK)
    page = ctx.new_page()
    try:
        _open(page)
        pop = open_settings(page)
        btn = pop.get_by_role("button", name="화면 꺼짐 방지 안내", exact=True)
        desc = pop.locator(f"#{btn.get_attribute('aria-controls')}")
        assert desc.is_hidden()
        btn.click()
        assert desc.is_visible()
        assert desc.locator(".settings-drive-info-desc").inner_text() == KEEP_AWAKE_INFO
        # 설명은 그 행 바로 아래다
        assert page.evaluate("(d) => d.previousElementSibling.querySelector(`[aria-controls='${d.id}']`) !== null", desc.element_handle())
        btn.click()
        assert desc.is_hidden()
        assert page.evaluate("() => document.activeElement.getAttribute('aria-label')") == "화면 꺼짐 방지 안내"
    finally:
        ctx.close()


def test_keep_awake_switch_and_slider_save_request_release_and_vibrate(browser):
    """스위치를 켜면 30분으로 켜지고 요청한다. 슬라이더는 눈금 여섯(5분, 10분, 15분, 30분, 1시간, 2시간)에만 멈추고, 눈금을 옮길 때마다
    진동하고 저장한다. 글자 크기를 바꿔 설정을 다시 그려도 값이 남고 다시 요청하지 않는다. 끄면 풀고, 다시 켜면 고른 시간이다
    (ADR-065 §1, §5, §6, §7)."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(FAKE_WAKE_LOCK)
    page = ctx.new_page()
    try:
        _open(page)
        pop = open_settings(page)
        root = ".settings-popover"
        _switch(page, root).click()
        page.wait_for_function("() => window.__wakeLog.length === 1")
        assert _shown_value(page, root) == (True, "30분", "마지막으로 사용한 뒤 30분")
        assert _ls(page, "bible-keep-awake-minutes") == "30"
        slider = _slider(page, root)
        slider.focus()
        page.keyboard.press("Home")
        shown = []
        for _ in range(6):
            shown.append(_shown_value(page, root)[1])
            page.keyboard.press("ArrowRight")
        assert shown == ["5분", "10분", "15분", "30분", "1시간", "2시간"]
        assert _vibrations(page) == 6          # Home 한 번과 다섯 칸. 끝에서 한 번 더 눌러도 눈금이 바뀌지 않아 진동하지 않는다
        assert _ls(page, "bible-keep-awake-minutes") == "120"
        assert _ls(page, "bible-keep-awake-chosen") == "120"
        assert _wake_log(page) == ["request:screen"]
        # 고른 구간의 트랙을 강조색으로 채우는 끝(0은 5분, 1은 2시간)
        assert slider.evaluate("(i) => i.style.getPropertyValue('--keep-awake-at')") == "1"
        pop.get_by_role("button", name="글자 크게").click()
        assert _shown_value(page, root) == (True, "2시간", "마지막으로 사용한 뒤 2시간")
        assert _wake_log(page) == ["request:screen"]
        _switch(page, root).click()
        page.wait_for_function("() => window.__wakeLog.length === 2")
        assert _wake_log(page) == ["request:screen", "release"]
        assert _shown_value(page, root) == (False, None, None)
        assert _ls(page, "bible-keep-awake-minutes") is None
        assert _ls(page, "bible-keep-awake-chosen") == "120"   # 고른 시간은 남는다
        _switch(page, root).click()
        page.wait_for_function("() => window.__wakeLog.length === 3")
        assert _shown_value(page, root) == (True, "2시간", "마지막으로 사용한 뒤 2시간")
        assert _ls(page, "bible-keep-awake-minutes") == "120"
        assert _vibrations(page) == 6          # 스위치는 진동하지 않는다(눈금만, §6)
    finally:
        ctx.close()


def test_keep_awake_off_keeps_a_time_the_old_slider_set(browser):
    """옛 버전(끔이 첫 눈금인 슬라이더)이 바꾼 1시간으로 켜진 채 이 버전에서 끄고 다시 켜면 1시간이다. 따로 둔 고른 시간(5분)보다 켜 둔
    시간이 나중이다(ADR-065 §1, §7)."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE + "localStorage.setItem('bible-keep-awake-chosen', '5'); localStorage.setItem('bible-keep-awake-minutes', '60');")
    ctx.add_init_script(FAKE_WAKE_LOCK)
    page = ctx.new_page()
    try:
        _open(page)
        open_settings(page)
        root = ".settings-popover"
        assert _shown_value(page, root) == (True, "1시간", "마지막으로 사용한 뒤 1시간")
        _switch(page, root).click()
        assert _shown_value(page, root) == (False, None, None)
        assert _ls(page, "bible-keep-awake-chosen") == "60"
        _switch(page, root).click()
        assert _shown_value(page, root) == (True, "1시간", "마지막으로 사용한 뒤 1시간")
    finally:
        ctx.close()


def test_keep_awake_releases_after_the_chosen_minutes_since_last_use(browser):
    """마지막 사용 뒤 정한 시간(5분)이 지나면 화면 켜 두기를 풀고, 다시 사용하면 다시 요청한다. 그 사이에 사용하면 시간을 새로
    센다(ADR-065 §2, §5)."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(FAKE_WAKE_LOCK)
    ctx.add_init_script("localStorage.setItem('bible-keep-awake-minutes', '5')")
    page = ctx.new_page()
    try:
        page.clock.install()
        _open(page)
        page.wait_for_function("() => window.__wakeLog.length === 1")
        page.clock.fast_forward("04:00")
        page.keyboard.press("Shift")          # 사용
        page.clock.fast_forward("04:00")
        assert _wake_log(page) == ["request:screen"]
        page.clock.fast_forward("01:01")
        page.wait_for_function("() => window.__wakeLog.length === 2")
        assert _wake_log(page) == ["request:screen", "release"]
        page.keyboard.press("Shift")
        page.wait_for_function("() => window.__wakeLog.length === 3")
        assert _wake_log(page) == ["request:screen", "release", "request:screen"]
    finally:
        ctx.close()


def test_keep_awake_requests_on_launch_only_when_set(browser):
    """앱을 열 때 시간이 정해져 있으면 요청하고, 끔이면 요청하지 않는다(ADR-065 §5). 옛 버전(끔이 첫 눈금인 슬라이더)이 저장한 1시간도
    켜진 1시간으로 읽는다(§7)."""
    for saved, expected, shown in (("60", ["request:screen"], (True, "1시간", "마지막으로 사용한 뒤 1시간")),
                                   (None, [], (False, None, None))):
        ctx = browser.new_context()
        ctx.add_init_script(CLEAR_APP_STORAGE)
        ctx.add_init_script(FAKE_WAKE_LOCK)
        if saved:
            ctx.add_init_script(f"localStorage.setItem('bible-keep-awake-minutes', '{saved}')")
        page = ctx.new_page()
        try:
            _open(page)
            if saved:
                page.wait_for_function("() => window.__wakeLog.length === 1")
            assert _wake_log(page) == expected
            open_settings(page)
            assert _shown_value(page, ".settings-popover") == shown
        finally:
            ctx.close()


def test_keep_awake_follows_the_slider_in_another_tab(browser):
    """다른 탭에서 끄면 이 탭도 화면 켜 두기를 풀고 열어 둔 줄도 꺼진다. 다시 켜면 다시 요청한다. 시간을 바꾸면 열어 둔 슬라이더도
    따라온다. 그러지 않으면 이 탭이 다시 보일 때 저장값을 거슬러 화면을 켜 둔다(ADR-065 §5)."""
    ctx = browser.new_context()
    ctx.add_init_script(FAKE_WAKE_LOCK)
    a = ctx.new_page()
    a.add_init_script(CLEAR_APP_STORAGE)   # 첫 탭에만. 두 번째 탭은 첫 탭이 정한 값을 읽는다
    try:
        _open(a)
        open_settings(a)
        _switch(a, ".settings-popover").click()
        _slider(a, ".settings-popover").focus()
        a.keyboard.press("End")
        a.wait_for_function("() => window.__wakeLog.length === 1")
        b = ctx.new_page()
        b.goto(BASE)
        b.wait_for_selector("#search-input")
        b.wait_for_function("() => window.__wakeLog.length === 1")
        open_settings(b)
        assert _shown_value(b, ".settings-popover") == (True, "2시간", "마지막으로 사용한 뒤 2시간")
        _switch(a, ".settings-popover").click()
        b.wait_for_function("() => window.__wakeLog.length === 2")
        assert _wake_log(b) == ["request:screen", "release"]
        assert _shown_value(b, ".settings-popover") == (False, None, None)
        _switch(a, ".settings-popover").click()
        b.wait_for_function("() => window.__wakeLog.length === 3")
        assert _shown_value(b, ".settings-popover") == (True, "2시간", "마지막으로 사용한 뒤 2시간")
        _slider(a, ".settings-popover").focus()
        a.keyboard.press("Home")
        b.wait_for_function("() => document.querySelector('.settings-popover .keep-awake-caption').textContent.endsWith('5분')")
        assert _shown_value(b, ".settings-popover") == (True, "5분", "마지막으로 사용한 뒤 5분")
    finally:
        ctx.close()


def test_keep_awake_time_from_another_tab_counts_from_this_tabs_last_use(browser):
    """다른 탭에서 시간을 바꾸면 이 탭은 새 시간을 이 탭의 마지막 사용부터 센다. 다른 탭의 변경을 이 탭의 사용으로 세면
    만지지 않은 탭이 시간을 처음부터 다시 세어 화면을 더 오래 켜 둔다(ADR-065 §5)."""
    ctx = browser.new_context()
    ctx.add_init_script(FAKE_WAKE_LOCK)
    a = ctx.new_page()
    a.add_init_script(CLEAR_APP_STORAGE)
    try:
        a.clock.install()
        _open(a)
        open_settings(a)
        _switch(a, ".settings-popover").click()            # 30분
        _slider(a, ".settings-popover").focus()
        a.keyboard.press("Home")                           # 5분
        b = ctx.new_page()
        b.goto(BASE)
        b.wait_for_selector("#search-input")
        b.wait_for_function("() => window.__wakeLog.length === 1")   # 열 때 요청(이 탭의 마지막 사용)
        b.clock.fast_forward("04:00")
        a.keyboard.press("ArrowRight")                     # 10분, 이 탭에서는 사용이 아니다
        b.wait_for_function("() => document.readyState === 'complete'")
        b.clock.fast_forward("05:00")                      # 마지막 사용 뒤 9분
        assert _wake_log(b) == ["request:screen"]
        b.clock.fast_forward("01:01")                      # 10분을 넘김
        b.wait_for_function("() => window.__wakeLog.length === 2")
        assert _wake_log(b) == ["request:screen", "release"]
    finally:
        ctx.close()


def test_keep_awake_row_is_hidden_without_wake_lock(browser):
    """화면 켜 두기 기능이 없는 브라우저에서는 데스크톱 팝오버와 모바일 설정 화면 모두에 이 행이 없다. 시간을 정해 둔 저장값이
    남아 있어도 앱은 오류 없이 열린다(ADR-065 §4)."""
    for kwargs, url, root in (({}, BASE, ".settings-popover"),
                              ({"viewport": MOBILE_VIEWPORT, "user_agent": IPHONE_UA}, f"{BASE}/settings", ".settings-view")):
        ctx = browser.new_context(**kwargs)
        ctx.add_init_script(CLEAR_APP_STORAGE)
        ctx.add_init_script(NO_WAKE_LOCK)
        ctx.add_init_script("localStorage.setItem('bible-keep-awake-minutes', '30')")
        page = ctx.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        try:
            page.goto(url)
            if root == ".settings-popover":
                page.wait_for_selector("#search-input")
                open_settings(page)
            else:
                page.wait_for_selector(".settings-view .btn-group")
            assert _appearance_labels(page, root) == APPEARANCE_LABELS
            assert page.locator(root).get_by_text("화면 꺼짐 방지").count() == 0
            assert errors == []
        finally:
            ctx.close()


KEEP_AWAKE_LAYOUT = """() => {
  const input = document.querySelector('.settings-view [data-setting="keep-awake"]');
  const row = input.closest('.settings-row');
  const box = (el) => el.getBoundingClientRect();
  const mid = (el) => { const b = box(el); return (b.top + b.bottom) / 2; };
  const label = row.querySelector('label');
  const caption = row.querySelector('.keep-awake-caption');
  const thumb = parseFloat(getComputedStyle(input).getPropertyValue('--keep-awake-thumb'));
  const i = box(input);
  const ticks = [...row.querySelectorAll('.keep-awake-tick')].map((t) => { const b = box(t); return (b.left + b.right) / 2; });
  const ends = [...row.querySelectorAll('.keep-awake-end')].map((e) => { const b = box(e); return { l: b.left, r: b.right }; });
  return {
    label: mid(label), info: mid(row.querySelector('.settings-drive-info-btn')), toggle: mid(row.querySelector('.switch')),
    labelBottom: box(label).bottom, captionTop: box(caption).top, captionBottom: box(caption).bottom, sliderTop: i.top,
    ticks, expected: [0, 1, 2, 3, 4, 5].map((k) => i.left + thumb / 2 + k * (i.width - thumb) / 5),
    ends, rowLeft: box(row).left, rowRight: box(row).right,
    over: row.scrollWidth - row.clientWidth,
    page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  };
}"""


def test_keep_awake_row_fits_at_320px(browser):
    """폭 320px의 모바일 설정 화면에서 글자 크기 16px과 24px 모두, 라벨과 ⓘ 단추와 스위치가 한 줄이고, 켰을 때 고른 시간의 글과
    슬라이더가 차례로 그 아래다. 눈금 여섯은 손잡이가 멈추는 자리에 있고, 양 끝의 「5분」과 「2시간」은 행 안에 있으며, 가로로 넘치지
    않는다(ADR-065 §1)."""
    for font in (16, 24):
        ctx = browser.new_context(viewport={"width": 320, "height": 568}, user_agent=IPHONE_UA)
        ctx.add_init_script(CLEAR_APP_STORAGE + f"localStorage.setItem('bible-font-size', '{font}');"
                            + "localStorage.setItem('bible-keep-awake-minutes', '30');")
        ctx.add_init_script(FAKE_WAKE_LOCK)
        page = ctx.new_page()
        try:
            page.goto(f"{BASE}/settings")
            page.wait_for_selector(".settings-view .btn-group")
            f = page.evaluate(KEEP_AWAKE_LAYOUT)
            assert abs(f["label"] - f["info"]) <= 4 and abs(f["label"] - f["toggle"]) <= 8, (font, f)
            assert f["captionTop"] >= f["labelBottom"] - 1 and f["sliderTop"] >= f["captionBottom"] - 1, (font, f)
            assert len(f["ticks"]) == 6 and all(abs(a - b) <= 1 for a, b in zip(f["ticks"], f["expected"])), (font, f)
            assert [(e["l"] >= f["rowLeft"] - 0.5 and e["r"] <= f["rowRight"] + 0.5) for e in f["ends"]] == [True, True], (font, f)
            assert f["over"] <= 0 and f["page"] <= 0, (font, f)
        finally:
            ctx.close()


# ── 디버그 모드와 진단 정보 보내기 (ADR-077) ─────────────────────────────────────

# 공유 창을 흉내 낸다: 넘긴 파일의 글과 이름을 window.__shared에 적는다. `mode`는 "share"(보냄), "abort"(공유 창을 닫음),
# "nofiles"(파일을 공유할 수 없는 브라우저)다.
FAKE_SHARE = """(mode) => {
  window.__shared = [];
  navigator.canShare = () => mode !== "nofiles";
  navigator.share = async (data) => {
    if (mode === "abort") throw new DOMException("Share canceled", "AbortError");
    window.__shared.push({ name: data.files[0].name, type: data.files[0].type, body: await data.files[0].text(), text: data.text });
  };
}"""
DEBUG_LOG_LINE = ("if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1');"
                  " localStorage.setItem('bible-audio-log', JSON.stringify(['00:00:00.000 앞 페이지의 줄'])); }")


def _debug_page(browser, *, init_scripts=(), permissions=None):
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA, permissions=permissions or [])
    ctx.add_init_script(CLEAR_APP_STORAGE)
    for script in init_scripts:
        ctx.add_init_script(script)
    page = ctx.new_page()
    page.goto(f"{BASE}/settings")
    page.wait_for_selector(".settings-view .btn-group")
    return ctx, page


def _debug_switch(page):
    return page.locator(".settings-view").get_by_role("switch", name="디버그 모드", exact=True)


def _debug_input(page):
    """The switch itself, also while the dialog makes the screen behind it inert (role queries skip inert content)."""
    return page.locator('.settings-view [data-setting="debug"]')


def _open_send_dialog(page):
    page.locator(".settings-view").get_by_role("button", name="진단 정보 보내기", exact=True).click()
    page.wait_for_selector("#diag-modal:not([hidden])")
    page.get_by_role("button", name="보낼 내용 보기", exact=True).click()
    return page.get_by_role("textbox", name="보낼 내용").input_value()


def test_screen_diagnostic_reads_the_screen(browser):
    """While 「디버그 모드」 is on (a dev host's default, localhost is one) the screen diagnostic holds the numbers on screen now
    and the log kept since the app was opened (known-issues §93, ADR-077 §3)."""
    ctx, page = _debug_page(browser)
    try:
        text = page.evaluate("() => window.viewportDiag.report()")
        assert text.startswith("화면 진단 Via Media"), text[:80]
        assert f'"inner": "{MOBILE_VIEWPORT["width"]}x{MOBILE_VIEWPORT["height"]}"' in text
        for key in ('"visualViewport"', '"units"', '"safeArea"', '"fixed"', '"tabDock"', '"vvShifted": false',
                    '"themeColor"', '"htmlBackground"', '"bodyBackground"', '"homeView": false', '"lastHome": null'):
            assert key in text, key
        log = text.split("변화 기록(앱을 연 때나 디버그 모드를 켠 때부터):\n", 1)[1].splitlines()
        assert re.fullmatch(rf"\d+ms start: inner {MOBILE_VIEWPORT['height']} client \d+ vv [\d.]+@0 fixed 0\+[\d.]+ shift 0 bottom 0 y 0"
                            r" safe 0 top \S+", log[0]), log[0]
        # 상태 표시줄 높이가 0이면 맨 위는 상단 바 안의 첫째 줄이다. 첫 화면용 CSS(index.html)가 그 줄도 `sticky`로 둔다
        assert log[-1].endswith(" safe 0 top header#app-header"), log[-1]
    finally:
        ctx.close()


def test_screen_diagnostic_logs_what_lies_at_the_top_of_the_screen(browser):
    """The log names the fixed or sticky element at the middle of the top edge, where iOS looks for the colour it paints
    under the status bar (known-issues §126). An overlay that opens there and closes again by its `hidden` attribute writes
    a line each time, with no viewport event. The report lists every fixed element over that point, those that let touches
    through too (the log's `top` passes over them, as elementFromPoint does)."""
    ctx, page = _debug_page(browser)
    try:
        frames = "() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)))"
        page.evaluate("() => { document.getElementById('update-scrim').hidden = false; }")
        page.evaluate(frames)
        page.evaluate("() => { document.getElementById('update-scrim').hidden = true; }")
        page.evaluate(frames)
        page.evaluate("""() => {
          const veil = document.createElement("div");
          veil.id = "test-veil";
          veil.style.cssText = "position:fixed;inset:0;pointer-events:none;background:rgb(26, 26, 46)";
          document.body.append(veil);
        }""")
        page.evaluate(frames)
        text = page.evaluate("() => window.viewportDiag.report()")
        log = text.split("변화 기록(앱을 연 때나 디버그 모드를 켠 때부터):\n", 1)[1].splitlines()
        tops = [line.rsplit(" top ", 1)[1] for line in log]
        opened = tops.index("div#update-scrim")
        assert tops[opened + 1] == "header#app-header", log
        assert re.match(r"\d+ms dom: ", log[opened]) and re.match(r"\d+ms dom: ", log[opened + 1]), log
        now = json.loads(text.split("\n", 1)[1].split("\n변화 기록", 1)[0])
        sample = now["topSample"]
        assert (sample["x"], sample["y"]) == (MOBILE_VIEWPORT["width"] / 2, 4), sample
        assert sample["top"] == "header#app-header", sample
        assert sample["hits"][0].startswith("header#app-header"), sample["hits"]
        pinned = {p["el"]: p for p in sample["pinned"]}
        assert pinned["div#sticky-group"]["position"] == "sticky" and pinned["header#app-header"]["position"] == "sticky", pinned
        assert pinned["div#test-veil"]["events"] == "none", pinned
        assert pinned["div#test-veil"]["background"] == "rgb(26, 26, 46)", pinned
    finally:
        ctx.close()


def test_debug_switch_shows_its_rows_and_off_clears_the_logs(browser):
    """「디버그 모드」 is the last row of 시스템. On, the hint and the rows 「진단 정보」 and 「재생 기록」 show, and on a dev host
    (localhost is one) 「드라이브 확인」 below them; off hides them, keeps 「0」 (a dev host's default is on) and clears the
    play and screen logs. On again starts both logs from that moment (ADR-077 §1-§3). The dev host's two rows of the test
    record (ADR-110) and the push test's row (#1215, removed after the test) come last and follow the switch too."""
    ctx, page = _debug_page(browser, init_scripts=[DEBUG_LOG_LINE])
    try:
        view = page.locator(".settings-view")
        rows = page.evaluate("""() => [...document.querySelectorAll('.settings-view .settings-section')].at(-1)
          .querySelectorAll(':scope > .settings-card > .settings-row').length""")
        last_row = view.locator(".settings-section").last.locator(":scope > .settings-card > .settings-row").nth(rows - 7)
        assert "디버그 모드" in last_row.text_content()
        switch = _debug_switch(page)
        assert switch.is_checked()
        hint = view.get_by_text("이제부터 기록을 남겨요. 문제가 생겼을 때처럼 앱을 써 보시고, 다시 생기면 ‘보내기’를 눌러 주세요.")
        assert hint.is_visible()
        assert switch.get_attribute("aria-describedby") == hint.get_attribute("id")
        assert view.get_by_role("button", name="진단 정보 보내기", exact=True).is_visible()
        assert view.get_by_role("button", name="재생 기록 지우기", exact=True).is_visible()
        assert view.get_by_role("button", name="드라이브 확인 시작", exact=True).is_visible()
        assert view.get_by_role("button", name="완독 직후 상태로 만들기", exact=True).is_visible()
        assert view.get_by_role("button", name="원래 기록으로 되돌리기", exact=True).is_visible()
        assert view.get_by_role("button", name="알림 시험 받기", exact=True).is_visible()
        assert "앞 페이지의 줄" in page.evaluate("() => window.audioLog.report()")

        switch.click()
        assert not switch.is_checked()
        assert not hint.is_visible()
        for name in ("진단 정보 보내기", "재생 기록 지우기", "드라이브 확인 시작", "완독 직후 상태로 만들기", "원래 기록으로 되돌리기", "알림 시험 받기", "알림 시험 끝내기"):
            button = view.locator(f'button[aria-label="{name}"]')
            assert button.count() == 1 and not button.is_visible(), name
        assert _ls(page, "bible-debug") == "0"
        assert _ls(page, "bible-audio-log") is None
        assert page.evaluate("() => window.viewportDiag.report()").endswith("변화 기록(앱을 연 때나 디버그 모드를 켠 때부터):\n\n")
        page.evaluate("() => window.audioLog.note('끈 동안의 줄')")
        assert _ls(page, "bible-audio-log") is None, "끈 동안에는 적지 않는다"

        switch.click()
        assert _ls(page, "bible-debug") == "1"
        lines = page.evaluate("() => window.audioLog.report()").split("기록(오래된 것부터):\n", 1)[1].splitlines()
        assert len(lines) == 1 and "디버그 모드 켬 navigate /settings" in lines[0], lines
        screen = page.evaluate("() => window.viewportDiag.report()").split("켠 때부터):\n", 1)[1].splitlines()
        assert screen[0].split(": ", 1)[0].endswith(" on"), screen
    finally:
        ctx.close()


def test_drive_check_asks_to_connect_first(browser):
    """「드라이브 확인」 needs the sign-in of 「백업 & 동기화」: without it the press says so and sends nothing."""
    ctx, page = _debug_page(browser)
    try:
        page.evaluate(RECORD_ANNOUNCEMENTS)
        requests = []
        page.on("request", lambda r: requests.append(r.url)
                if (urllib.parse.urlparse(r.url).hostname or "").endswith(".googleapis.com") else None)
        page.locator(".settings-view").get_by_role("button", name="드라이브 확인 시작", exact=True).click()
        page.wait_for_selector("#notice-stack .snackbar:text-is('백업 & 동기화를 먼저 연결해 주세요.')")
        assert requests == []
        assert page.locator(".settings-view .drive-check-caption").is_hidden()
    finally:
        ctx.close()


def test_debug_off_by_choice_records_nothing_after_a_reload(browser):
    """A device that turned 「디버그 모드」 off keeps no play log and measures nothing on the next visit (ADR-077 §3)."""
    ctx, page = _debug_page(browser, init_scripts=["localStorage.setItem('bible-debug', '0')"])
    try:
        assert not _debug_switch(page).is_checked()
        assert _ls(page, "bible-audio-log") is None
        assert page.evaluate("() => window.viewportDiag.report()").endswith("켠 때부터):\n\n")
    finally:
        ctx.close()


def test_debug_clear_button_clears_the_play_log(browser):
    ctx, page = _debug_page(browser, init_scripts=[DEBUG_LOG_LINE])
    try:
        button = page.locator(".settings-view").get_by_role("button", name="재생 기록 지우기", exact=True)
        button.click()
        page.wait_for_function("() => localStorage.getItem('bible-audio-log') === null")
        assert button.text_content() == "지움 ✓"
        assert page.evaluate("() => window.audioLog.report()").endswith("기록(오래된 것부터):")
        assert _debug_switch(page).is_checked(), "지우기는 「디버그 모드」를 끄지 않는다"
    finally:
        ctx.close()


def test_debug_send_asks_consent_then_shares_one_file_and_turns_debug_off(browser):
    """「보내기」 opens the consent dialog over everything: what goes, what does not, why, where, for how long, and that not
    sending is fine. 「보낼 내용 보기」 shows the very text. 「동의하고 보내기」 hands one file to the share sheet, then turns
    「디버그 모드」 off and says so below (ADR-077 §2, §4, §5)."""
    ctx, page = _debug_page(browser, init_scripts=[DEBUG_LOG_LINE])
    try:
        page.evaluate(RECORD_ANNOUNCEMENTS)
        page.evaluate(FAKE_SHARE, "share")
        page.locator(".settings-view").get_by_role("button", name="진단 정보 보내기", exact=True).click()
        dialog = page.get_by_role("dialog", name="진단 정보 보내기")
        dialog.wait_for()
        assert page.evaluate("() => document.activeElement.id") == "diag-modal-title"
        terms = dict(zip(dialog.locator("dt").all_text_contents(), dialog.locator("dd").all_text_contents()))
        assert terms == {
            "보내는 것": "앱 버전, 기기와 브라우저의 종류, 화면 크기, 재생한 장과 시각, 동기화와 화면의 동작 기록",
            "보내지 않는 것": "계정, 북마크와 메모, 세례명, 소속교회, 위치",
            "목적": "앱의 문제를 찾아 고치는 데만 씁니다.",
            "받는 곳": "help@anglican.kr",
            "보관": "문제를 고치면 바로 지웁니다. 보내신 메일 주소는 답장에만 씁니다.",
        }
        assert dialog.get_by_text("안 보내셔도 괜찮아요. 앱은 그대로 쓰실 수 있어요.").is_visible()
        box = page.get_by_role("textbox", name="보낼 내용")
        assert not box.is_visible()
        preview = dialog.locator("#diag-modal-preview-btn")
        assert preview.text_content() == "보낼 내용 보기" and preview.get_attribute("aria-expanded") == "false"
        preview.click()
        assert preview.get_attribute("aria-expanded") == "true" and preview.text_content() == "보낼 내용 접기"
        text = box.input_value()
        assert box.get_attribute("readonly") is not None
        lines = text.splitlines()
        assert lines[0] == "Via Media 진단 정보"
        assert lines[1].startswith("빌드 Via Media ") and lines[2].startswith("만든 때 ") and lines[3].startswith("기기 Mozilla/5.0 (iPhone")
        assert lines.index("== 재생 기록 ==") < lines.index("== 동기화 기록 ==") < lines.index("== 화면 진단 정보 ==")
        assert "00:00:00.000 앞 페이지의 줄" in lines and "=== Sync Debug Log ===" in lines
        assert any(line.startswith("화면 진단 Via Media") for line in lines)

        dialog.get_by_role("button", name="동의하고 보내기", exact=True).click()
        page.wait_for_selector("#diag-modal", state="hidden")
        shared = page.evaluate("() => window.__shared")
        assert len(shared) == 1
        assert re.fullmatch(r"Via-Media-진단-\d{8}-\d{4}\.txt", shared[0]["name"]), shared[0]["name"]
        assert shared[0]["type"] == "text/plain"
        assert shared[0]["body"] == text
        assert shared[0]["text"] == "Via Media 진단 정보입니다. help@anglican.kr로 보내 주세요."
        assert not _debug_switch(page).is_checked()
        assert page.evaluate("() => document.activeElement.dataset.setting") == "debug", "숨은 「보내기」 대신 꺼진 스위치에 포커스"
        assert _ls(page, "bible-debug") == "0"
        assert _ls(page, "bible-audio-log") is None
        page.wait_for_selector("#notice-stack .snackbar:text-is('보내 주셔서 고마워요. 디버그 모드를 껐어요.')")
        assert "보내 주셔서 고마워요. 디버그 모드를 껐어요." in page.evaluate("() => window.__said")
    finally:
        ctx.close()


def test_debug_send_closed_share_sheet_keeps_the_dialog_and_debug_on(browser):
    """Closing the share sheet sends nothing: the dialog stays for another try, and 「취소」 and Escape close it with
    「디버그 모드」 still on (ADR-077 §2, §4)."""
    ctx, page = _debug_page(browser)
    try:
        page.evaluate(FAKE_SHARE, "abort")
        _open_send_dialog(page)
        page.get_by_role("button", name="동의하고 보내기", exact=True).click()
        page.wait_for_timeout(200)
        assert page.locator("#diag-modal").is_visible()
        assert _debug_input(page).is_checked()
        page.keyboard.press("Escape")
        page.wait_for_selector("#diag-modal", state="hidden")
        assert _debug_switch(page).is_checked()
        page.locator(".settings-view").get_by_role("button", name="진단 정보 보내기", exact=True).click()
        page.wait_for_selector("#diag-modal:not([hidden])")
        assert page.get_by_role("button", name="보낼 내용 보기", exact=True).get_attribute("aria-expanded") == "false"
        page.get_by_role("button", name="취소", exact=True).click()
        page.wait_for_selector("#diag-modal", state="hidden")
        assert _ls(page, "bible-debug") is None, "건드리지 않았으므로 기본값 그대로다"
    finally:
        ctx.close()


def test_debug_send_copies_where_files_cannot_be_shared(browser):
    ctx, page = _debug_page(browser, permissions=["clipboard-read", "clipboard-write"])
    try:
        page.evaluate(FAKE_SHARE, "nofiles")
        text = _open_send_dialog(page)
        page.get_by_role("button", name="동의하고 보내기", exact=True).click()
        page.wait_for_selector("#diag-modal", state="hidden")
        assert page.evaluate("() => navigator.clipboard.readText()") == text
        assert page.evaluate("() => window.__shared") == []
        page.wait_for_selector("#notice-stack .snackbar:text-is('복사했어요. help@anglican.kr로 보내 주세요. 디버그 모드를 껐어요.')")
        assert not _debug_switch(page).is_checked()
    finally:
        ctx.close()


def test_debug_send_opens_where_the_service_worker_cannot_be_read(browser):
    """저장소를 막은 페이지에서는 `navigator.serviceWorker`를 읽기만 해도 예외가 난다. 그래도 「보내기」의 창이 열리고, 진단 정보의 시작 시간
    줄에 서비스 워커가 없다고 적는다(ADR-077 §4)."""
    ctx, page = _debug_page(browser, init_scripts=["""Object.defineProperty(Navigator.prototype, "serviceWorker",
      { get() { throw new DOMException("blocked", "SecurityError"); } });"""])
    try:
        start = next(line for line in _open_send_dialog(page).splitlines() if line.startswith("시작: "))
        assert start.endswith(", 서비스 워커 없음"), start
        assert re.match(r"시작: 첫 페인트 \d+ms, 첫 화면 \d+ms, 시작 화면 끝 \d+ms, JS 파일 [1-9]\d*개, ", start), start
    finally:
        ctx.close()


def test_first_screen_time_waits_for_a_screen_that_is_drawn(browser):
    """「첫 화면」의 시간은 화면을 그린 때다. 첫 화면을 받는 동안 다른 화면으로 옮기면, 그리지 못한 첫 화면이 아니라 옮겨 간 화면을 그린 때를
    적는다(ADR-077 §4)."""
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA)
    try:
        page = ctx.new_page()
        chapter, calendar = [], []
        page.route("**/data/bible/ps-119.json*", lambda route: chapter.append(route))
        page.route("**/data/lectionary/sanctoral.json*", lambda route: calendar.append(route))
        page.goto(f"{BASE}/ps/119")
        page.wait_for_function("() => typeof window.navigate === 'function' && window.parsePath?.().view === 'chapter'")
        page.wait_for_timeout(300)
        page.evaluate("() => window.navigate('/calendar/list')")
        page.wait_for_timeout(300)
        for route in chapter:   # 떠난 화면의 본문이 이제 온다. 그 화면은 그리지 않는다
            route.continue_()
        page.wait_for_timeout(500)
        assert chapter and calendar
        marked = "() => performance.getEntriesByName('app-first-screen').length"
        assert page.evaluate(marked) == 0, "아직 아무 화면도 그리지 않았다"
        for route in calendar:
            route.continue_()
        page.wait_for_selector(".cal-list .cal-row", timeout=20_000)
        page.wait_for_function("() => performance.getEntriesByName('app-first-screen').length === 1")
    finally:
        ctx.close()


def test_debug_send_leaves_the_text_to_select_when_copying_is_refused(browser):
    ctx, page = _debug_page(browser, init_scripts=["""Object.defineProperty(navigator.clipboard, "writeText",
      { value: () => Promise.reject(new DOMException("refused", "NotAllowedError")) });"""])
    try:
        page.evaluate(FAKE_SHARE, "nofiles")
        page.locator(".settings-view").get_by_role("button", name="진단 정보 보내기", exact=True).click()
        page.wait_for_selector("#diag-modal:not([hidden])")
        page.get_by_role("button", name="동의하고 보내기", exact=True).click()
        page.get_by_role("status").filter(has_text="복사하지 못했어요. 글을 길게 눌러 복사해 주세요.").wait_for()
        box = page.get_by_role("textbox", name="보낼 내용")
        assert box.is_visible()
        assert box.input_value().startswith("Via Media 진단 정보\n")
        assert page.evaluate("() => { const b = document.getElementById('diag-modal-preview'); return b.selectionStart === 0 && b.selectionEnd === b.value.length; }")
        assert _debug_input(page).is_checked(), "보내지 못했으므로 끄지 않는다"
    finally:
        ctx.close()


@pytest.mark.parametrize("width", [320, 390])
def test_key_shortcuts_switch_tops_system(browser, width):
    """「키보드 단축키」(2026-12-23부터 12-24까지는 「‘/’와 ‘?’로 검색, 스페이스 재생」) 스위치는 「시스템」의 맨 위에 있고(「앱 설치」는 프로필 메뉴로 옮겼다)
    처음에는 켜져 있다. 이름 아래의 설명 글은 없고, 무엇을 끄는지는 이름 뒤의 ⓘ 목록이 알린다(사용자 결정 2026-12-24, #1122). 키보드를
    붙였는지 가려낼 수 없어 모든 기기에 둔다(ADR-091 §8, ADR-092 §5). 이름은 폭 320px에서도 ⓘ와 함께 한 줄이고, 스위치는 오른쪽 가운데이며
    줄이 넘치지 않는다."""
    ctx = browser.new_context(viewport={"width": width, "height": 700}, user_agent=IPHONE_UA, is_mobile=True, has_touch=True)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/settings")
        page.wait_for_selector(".settings-view .settings-section")
        system = page.locator(".settings-view .settings-section", has=page.locator("h2", has_text="시스템"))
        labels = system.locator(".settings-label:visible").all_inner_texts()
        at = labels.index("키보드 단축키")
        assert at == 0, labels
        switch = system.get_by_role("switch", name="키보드 단축키")
        assert switch.is_checked() is True
        row = switch.locator("xpath=ancestor::div[contains(@class, 'settings-row')]")
        assert row.locator(".settings-toggle-caption").count() == 0
        assert row.get_by_role("button", name="단축키 목록").get_attribute("aria-expanded") == "false"
        assert switch.get_attribute("aria-describedby") is None
        facts = row.evaluate("""(r) => { const l = r.querySelector('.settings-label'), s = r.querySelector('.switch');
            const lb = l.getBoundingClientRect(), sb = s.getBoundingClientRect();
            const lh = parseFloat(getComputedStyle(l).lineHeight);
            return { lines: Math.round(lb.height / lh), over: r.scrollWidth - r.clientWidth, mid: (sb.top + sb.bottom) / 2 - (lb.top + lb.bottom) / 2,
                     apart: sb.left - lb.right }; }""")
        assert facts["lines"] == 1 and facts["over"] <= 0 and facts["apart"] > 0, facts
        assert abs(facts["mid"]) <= 1, facts   # 스위치는 이름의 가운데 높이다
        page.evaluate(RECORD_ANNOUNCEMENTS)
        switch.click()
        assert switch.is_checked() is False
        assert _ls(page, "bible-key-shortcuts") == "0"
        assert page.evaluate("document.documentElement.classList.contains('key-shortcuts-off')")
        page.wait_for_function("() => window.__said.includes('키보드 단축키 끄기')")
    finally:
        ctx.close()


_KEY_LIST = {
    "스위치로 끄는 키": ["/ 검색 창으로 가기", "? 검색 방법 보기", "스페이스 오디오 재생과 멈춤"],
    "늘 동작하는 키": ["Del 검색 창의 검색어 모두 지우기"],
}


def _key_lists(root):
    """ⓘ 목록을 화면 읽기 프로그램이 읽는 대로: 이름이 붙은 목록마다 항목의 보이는 글(화면 읽기 프로그램만 듣는 키 이름은 뺀다)."""
    return {name: root.get_by_role("list", name=name).get_by_role("listitem").evaluate_all(
        "(lis) => lis.map((li) => { const c = li.cloneNode(true); c.querySelectorAll('.sr-only').forEach((n) => n.remove());"
        " return [...c.children].map((n) => n.textContent.trim()).join(' '); })") for name in _KEY_LIST}


@pytest.mark.parametrize("where", ["popover", "320-24"])
def test_key_shortcuts_info_lists_every_shortcut(browser, where):
    """「키보드 단축키」의 ⓘ는 앱의 단축키를 모두 보인다(#1122). 스위치로 끄는 키(「/」, 「?」, 스페이스)와 늘 동작하는 키(Del)의
    두 목록이고, 화면 읽기 프로그램에는 이름이 붙은 목록으로 읽힌다. 스위치를 꺼도 목록은 그대로 볼 수 있다. 폭 320px과 가장 큰 글자에서도
    넘치지 않고, 이름은 ⓘ와 함께 한 줄이다(이름을 줄인 까닭, 사용자 결정 2026-12-24)."""
    if where == "popover":
        ctx = browser.new_context()
    else:
        ctx = browser.new_context(viewport={"width": 320, "height": 640}, user_agent=IPHONE_UA, is_mobile=True, has_touch=True)
    ctx.add_init_script(CLEAR_APP_STORAGE + ("" if where == "popover" else "localStorage.setItem('bible-font-size', '24');"))
    page = ctx.new_page()
    try:
        if where == "popover":
            _open(page)
            root = open_settings(page)
        else:
            page.goto(f"{BASE}/settings")
            page.wait_for_selector(".settings-view .settings-section")
            root = page.locator(".settings-view")
        info = root.get_by_role("button", name="단축키 목록")
        switch = root.get_by_role("switch", name="키보드 단축키")
        line = info.evaluate("""(b) => { const l = b.closest('.settings-label'), lb = l.getBoundingClientRect(), bb = b.getBoundingClientRect();
            return { lines: Math.round(lb.height / parseFloat(getComputedStyle(l).lineHeight)), iconMid: (bb.top + bb.bottom) / 2 - (lb.top + lb.bottom) / 2 }; }""")
        assert line["lines"] == 1 and abs(line["iconMid"]) < 4, line
        # 스위치를 꺼도 목록은 볼 수 있다
        switch.click()
        assert switch.is_checked() is False
        info.click()
        assert info.get_attribute("aria-expanded") == "true"
        desc = root.locator(f"#{info.get_attribute('aria-controls')}")
        desc.wait_for(state="visible")
        assert _key_lists(desc) == _KEY_LIST
        # 문장 부호를 읽지 않는 화면 읽기 프로그램도 「/」와 「?」를 이름으로 듣는다. 보이는 글자는 읽지 않는다
        assert desc.locator(".key-cap .sr-only").all_text_contents() == ["빗금", "물음표"]
        assert desc.locator(".key-cap > [aria-hidden='true']").all_text_contents() == ["/", "?"]
        # 목록은 앱의 단축키 자료(storage.js)에서 만든다
        assert page.evaluate("window.appStorage.KEY_SHORTCUT_LIST.map((k) => k.label)") == ["/", "?", "스페이스", "Del"]
        facts = desc.evaluate("""(d) => { const host = d.closest('.settings-view, .side-panel-body');
            return { over: host.scrollWidth - host.clientWidth,
                     out: [...d.querySelectorAll('.key-list-item')].some((li) => li.getBoundingClientRect().right > d.getBoundingClientRect().right + 0.5) }; }""")
        assert facts["over"] <= 0 and not facts["out"], facts
        # ⓘ를 다시 누르면 닫히고 포커스는 그 단추에 남는다(ADR-041 §7)
        info.click()
        desc.wait_for(state="hidden")
        assert page.evaluate("document.activeElement.getAttribute('aria-label')") == "단축키 목록"
    finally:
        ctx.close()


def test_key_shortcuts_switch_follows_another_tab(browser):
    """다른 탭에서 「키보드 단축키」를 끄면 이 탭의 키 표시와 열린 설정의 스위치도 따라간다(ADR-091 §8)."""
    ctx = browser.new_context()
    ctx.add_init_script(CLEAR_APP_STORAGE)
    try:
        a = ctx.new_page()
        _open(a)
        pop = open_settings(a)
        switch = pop.get_by_role("switch", name="키보드 단축키")
        assert switch.is_checked() is True
        b = ctx.new_page()
        _open(b)
        open_settings(b).get_by_role("switch", name="키보드 단축키").click()
        a.wait_for_function("() => document.documentElement.classList.contains('key-shortcuts-off')", timeout=5_000)
        assert switch.is_checked() is False
        assert a.evaluate("getComputedStyle(document.querySelector('#search-bar > .search-key-hint')).display") == "none"
    finally:
        ctx.close()


def test_key_shortcuts_row_fits_the_top_of_the_card(browser):
    """설치한 앱에서도 「키보드 단축키」가 「시스템」의 맨 위다. 카드의 첫 줄이라 위에 구분선이 없고
    카드의 둥근 모서리 안에 있다(ADR-092 §5)."""
    ctx = browser.new_context(viewport={"width": 390, "height": 800}, user_agent=IPHONE_UA, is_mobile=True, has_touch=True)
    ctx.add_init_script(CLEAR_APP_STORAGE + "\nObject.defineProperty(navigator, 'standalone', { get: () => true });")   # iOS 홈 화면 앱
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/settings")
        page.wait_for_selector(".settings-view .settings-section")
        assert page.evaluate("window.install.detectPlatform()") == "installed"
        system = page.locator(".settings-view .settings-section", has=page.locator("h2", has_text="시스템"))
        labels = system.locator(".settings-label:visible").all_inner_texts()
        assert labels[0] == "키보드 단축키", labels
        facts = system.evaluate("""(s) => { const card = s.querySelector('.settings-card'); const first = card.firstElementChild;
            const cs = getComputedStyle(first); const cr = card.getBoundingClientRect(), fr = first.getBoundingClientRect();
            return { isRow: !!first.querySelector('[aria-label="키보드 단축키"]'), borderTop: cs.borderTopWidth,
                     inside: fr.top >= cr.top - 0.5 && fr.left >= cr.left - 0.5 && fr.right <= cr.right + 0.5 }; }""")
        assert facts["isRow"] and facts["inside"], facts
        assert facts["borderTop"] == "0px", facts
    finally:
        ctx.close()
