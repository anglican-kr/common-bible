"""E2E: 감사성찬례 예식문 — 감사성찬례 탭을 예식문으로 볼 때(ADR-086).

감사성찬례 예식 모듈(js/app/eucharist-rite.js `buildEucharistRite`)이 조립한 예식문을 전례독서 화면(js/app/lectionary.js)이 어떻게
그리는지, 설정과 그날의 스위치와 주소가 형식을 어떻게 정하는지 본다. 유닛이 보지 못하는 것들이다.

  ① 설정 「전례/예식문 보기」(감사성찬례와 성무일과가 함께, 처음 값 켬)와 탭의 링크, 설정을 따라 연 화면과 받은 링크, 동기화로 받은 설정
  ② 그날의 스위치: 방문 기록과 보던 자리를 그대로 두고, 날짜를 옮기면 설정의 형식이다
  ③ 칩과 전례독서 목록이 예식문과 고른 값을 잇는다
  ④ 부마다 접기
  ⑤ 특별절기 예식(성지 축복의 복음 본문), 예식문이 없는 성 토요일(낮)의 안내, 독서의 간격
  ⑥ ⓘ 안내의 기호 설명과 좁은 화면의 제목 줄
  ⑦ 예식문 데이터를 받지 못했을 때
  ⑧ 안내의 「절기에 맞는 다른 …」이 여는 시트(ADR-086 §9)

실데이터(data/ 서브모듈)가 필요하다 — 로컬 전용(CLAUDE.md 「테스트」).
"""
import datetime
import json
import pathlib
import re

import pytest

from .conftest import CLEAR_APP_STORAGE, IPHONE_UA, assert_sheet_close_button, freeze_today, press_center


# 고정한 날짜를 「오늘이 아닌 날」로 여는 시험이 있어 브라우저의 오늘을 고정한다(conftest.py `frozen_today`, 이슈 #1063)
pytestmark = pytest.mark.usefixtures("frozen_today")

BASE = "http://localhost:8080"
RITE_FILE = "**/data/lectionary/eucharist-rite.json"
BODY_KEY = "bible-office-body"   # 설정 「전례/예식문 보기」. 감사성찬례와 성무일과가 함께 쓴다(ADR-086 §1)
DAY = "lectionary/2026-12-20"   # 대림 4주일
NEXT_DAY = "lectionary/2026-12-21"
# 설정을 따르는 날. 주일과 성탄대축일은 설정과 상관없이 예식문으로 연다(ADR-093 §6)
WEEKDAY = "lectionary/2026-12-22"
NEXT_BTN = "#page-title a.lect-datenav-btn[aria-label='다음날']"
PREV_BTN = "#page-title a.lect-datenav-btn[aria-label='전날']"


def _open(page, path):
    page.goto(f"{BASE}/{path}")
    page.wait_for_selector(".lectionary", timeout=20_000)
    page.wait_for_timeout(100)


def _open_rite(page, path):
    _open(page, path)
    page.wait_for_selector(".rite-part .lect-reading .verse", timeout=20_000)


def _here(page):
    return page.evaluate("() => location.pathname + location.search")


def _parts(page):
    return page.eval_on_selector_all(".rite-part-h", "els => els.map(e => e.textContent)")


def _sections(page):
    return page.eval_on_selector_all(".rite-section > .rite-head > .rite-h", "els => els.map(e => e.textContent)")


def _active(page, name):
    """이름이 `name`인 칩 줄에서 고른 칩의 글."""
    return page.inner_text(f".rite-choice[aria-label='{name}'] .lect-collect-num.active")


def _key(title):
    """소제목을 한자, 괄호, 영어 이름, 띄어쓰기와 상관없이 견주는 열쇠(앱의 `eucharistKey`). 데이터의 「성지聖枝축복」과 「성지(聖枝) 축복」이 같다."""
    t = re.sub(r"\([^()]*\)", "", title)
    t = re.sub(r"[\u3400-\u9fff\uf900-\ufaff]", "", t)
    t = re.sub(r"\s+[A-Za-z].*$", "", t)
    t = re.sub(r"^\d+\.\s*", "", t)
    return re.sub(r"\s+", "", t)


def _set_body(page, body):
    page.evaluate(f"() => localStorage.setItem('{BODY_KEY}', '{body}')")


def _choose_setting(page, label):
    """설정 화면의 스위치 「전례/예식문 보기」를 「예식문 전체」(켬)나 「독서만」(끔)으로 두고 뒤로 온다."""
    page.goto(f"{BASE}/settings")
    page.wait_for_selector(".settings-view")
    switch = page.get_by_role("switch", name="전례/예식문 보기")
    if switch.is_checked() != (label == "예식문 전체"):
        switch.click()
    page.go_back()


def _wait_readings(page):
    page.wait_for_function("() => !document.querySelector('.rite-part') && document.querySelector('.lect-reading .verse')",
                           timeout=20_000)


# ── ① 설정 ──

@pytest.mark.real_office_body
def test_setting_defaults_to_the_rite(mobile_context):
    """저장된 값이 없으면 설정 「전례/예식문 보기」는 켬이다. 캘린더처럼 시각으로 연 감사성찬례 탭(`office=auto`)이 예식문으로 열리고
    성무일과 탭의 링크도 예식문이다(ADR-086 §1, 사용자 결정 2026-12-16). 날짜 주소를 그대로 열면 주소가 형식을 정한다."""
    page = mobile_context.new_page()
    page.clock.set_fixed_time(datetime.datetime(2026, 12, 20, 10, 30))
    _open(page, f"{DAY}?office=auto")
    page.wait_for_selector(".rite-part .lect-reading .verse", timeout=20_000)
    assert page.evaluate(f"() => localStorage.getItem('{BODY_KEY}')") is None
    assert _here(page) == f"/{DAY}?rite=1"
    assert page.is_checked("#lect-rite-switch")
    hrefs = page.eval_on_selector_all("#lect-tabs-slot .lect-tab", "els => els.map(a => a.getAttribute('href'))")
    assert f"/{DAY}?office=morning&rite=1" in hrefs and f"/{DAY}?office=evening&rite=1" in hrefs, hrefs
    page.goto(f"{BASE}/settings")
    page.wait_for_selector(".settings-view")
    assert page.get_by_role("switch", name="전례/예식문 보기").is_checked() is True


def test_one_switch_sets_both_tabs(mobile_context):
    """설정의 스위치 하나가 감사성찬례 탭과 아침기도, 저녁기도 탭을 함께 바꾼다. 켜면 설정을 따라 연 감사성찬례 탭이 예식문이 되고 아침기도 탭의
    링크도 `rite=1`이라 예식문으로 열린다. 끄면 설정을 따라 연 두 탭이 독서만으로 돌아간다(ADR-086 §1, ADR-059 §1)."""
    page = mobile_context.new_page()
    _open(page, WEEKDAY)
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    _choose_setting(page, "예식문 전체")
    page.wait_for_selector(".rite-part .lect-reading .verse", timeout=20_000)
    assert _here(page) == f"/{WEEKDAY}?rite=1"
    assert page.evaluate(f"() => localStorage.getItem('{BODY_KEY}')") == "rite"
    assert page.evaluate("() => localStorage.getItem('bible-eucharist-body')") is None
    morning = f"#lect-tabs-slot .lect-tab[href='/{WEEKDAY}?office=morning&rite=1']"
    press_center(page, morning)
    page.wait_for_url(f"{BASE}/{WEEKDAY}?office=morning&rite=1")
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
    assert page.locator(f"#lect-tabs-slot .lect-tab[href='/{WEEKDAY}?rite=1']").count() == 1
    _choose_setting(page, "독서만")
    page.wait_for_function("() => !document.querySelector('.rite-section') && document.querySelector('.lect-reading .verse')", timeout=20_000)
    assert _here(page) == f"/{WEEKDAY}?office=morning"
    assert page.locator(f"#lect-tabs-slot .lect-tab[href='/{WEEKDAY}']").count() == 1


def test_setting_opens_rite(mobile_context):
    """설정 「전례/예식문 보기」를 켜면 성무일과 탭에서 감사성찬례 탭의 링크가 `rite=1`이고, 누르면 예식문이다(ADR-086 §1)."""
    page = mobile_context.new_page()
    page.goto(f"{BASE}/settings")
    page.wait_for_selector(".settings-view")
    switch = page.get_by_role("switch", name="전례/예식문 보기")
    assert switch.is_checked() is False   # 시험 환경은 「독서만」으로 고정했다(conftest `PIN_READINGS_DEFAULT`)
    switch.click()
    assert page.evaluate(f"() => localStorage.getItem('{BODY_KEY}')") == "rite"
    _open(page, f"{DAY}?office=morning")
    tab = "#lect-tabs-slot .lect-tab[href='/lectionary/2026-12-20?rite=1']"
    page.wait_for_selector(tab)
    press_center(page, tab)
    page.wait_for_url(f"{BASE}/{DAY}?rite=1")
    page.wait_for_selector(".rite-part .lect-reading .verse", timeout=20_000)
    assert _parts(page) == ["개회예식", "말씀의 전례", "성찬의 전례", "파송예식"]
    assert page.is_checked("#lect-rite-switch")


def test_following_entry_follows_a_changed_setting(mobile_context):
    """설정을 따라 연 화면은 설정을 「독서만」으로 바꾸면 독서만이 되고 주소에서 `rite`와 고른 값이 빠진다. 받은 링크(설정과 다른 형식)는
    설정을 바꿔도 주소 그대로다(ADR-086 §1, ADR-059 §1의 규칙)."""
    page = mobile_context.new_page()
    _open(page, f"{WEEKDAY}?office=morning")
    _set_body(page, "rite")
    _open(page, f"{WEEKDAY}?office=morning")
    press_center(page, "#lect-tabs-slot .lect-tab[href='/lectionary/2026-12-22?rite=1']")
    page.wait_for_selector(".rite-part .lect-reading .verse", timeout=20_000)
    press_center(page, ".rite-choice[aria-label='형식'] .lect-collect-num:not(.active)")
    page.wait_for_url(f"{BASE}/{WEEKDAY}?rite=1&form=2")
    page.wait_for_selector(".rite-choice[aria-label='형식'] .lect-collect-num.active:has-text('2형식')")
    _choose_setting(page, "독서만")
    _wait_readings(page)
    assert _here(page) == f"/{WEEKDAY}"
    # 받은 링크: 설정이 「독서만」인데 예식문으로 연 주소는 설정을 오가도 그대로다
    received = f"/{WEEKDAY}?rite=1&form=2"
    _open_rite(page, received[1:])
    _choose_setting(page, "예식문 전체")
    page.wait_for_selector(".rite-part .lect-reading .verse", timeout=20_000)
    _choose_setting(page, "독서만")
    page.wait_for_selector(".rite-part .lect-reading .verse", timeout=20_000)
    assert _here(page) == received
    assert _active(page, "형식") == "2형식"


def test_synced_setting_redraws_the_tab(mobile_context):
    """다른 기기에서 동기화로 받은 `bible-office-body`가 바뀌면 설정을 따라 연 감사성찬례 탭을 그 형식으로 다시 그린다
    (routing.js `redrawIfSyncedSettingsChanged`)."""
    page = mobile_context.new_page()
    _open(page, WEEKDAY)
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    assert page.locator(".rite-part").count() == 0
    page.evaluate(f"() => {{ localStorage.setItem('{BODY_KEY}', 'rite'); window.redrawIfSyncedSettingsChanged(); }}")
    page.wait_for_selector(".rite-part .lect-reading .verse", timeout=20_000)
    assert _here(page) == f"/{WEEKDAY}?rite=1"
    page.evaluate(f"() => {{ localStorage.setItem('{BODY_KEY}', 'readings'); window.redrawIfSyncedSettingsChanged(); }}")
    _wait_readings(page)
    assert _here(page) == f"/{WEEKDAY}"


# ── ② 그날의 스위치 ──

def test_switch_is_per_day(mobile_context):
    """「독서만」 설정에서 제목 줄의 스위치를 켜면 그날만 예식문이다. 방문 기록이 늘지 않고, ›로 옮긴 다음 날은 설정대로 독서만이다.
    고른 값이 있는 받은 링크에서 ›를 눌러도 다음 날은 설정의 형식과 처음 값이다(ADR-086 §2)."""
    page = mobile_context.new_page()
    _open(page, DAY)
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    assert not page.is_checked("#lect-rite-switch")
    length = page.evaluate("() => history.length")
    press_center(page, ".lect-rite-switch")
    page.wait_for_selector(".rite-part .lect-reading .verse", timeout=20_000)
    assert _here(page) == f"/{DAY}?rite=1"
    assert page.evaluate("() => history.length") == length
    assert page.is_checked("#lect-rite-switch")
    press_center(page, NEXT_BTN)
    page.wait_for_url(f"{BASE}/{NEXT_DAY}")
    _wait_readings(page)
    # 받은 링크의 고른 값은 다음 날로 가지 않는다
    _open_rite(page, f"{DAY}?rite=1&form=2&ep=3")
    assert _active(page, "형식") == "2형식" and _active(page, "성찬기도") == "3양식"
    press_center(page, NEXT_BTN)
    page.wait_for_url(f"{BASE}/{NEXT_DAY}")
    _wait_readings(page)
    # 설정이 「예식문 전체」이면 다음 날은 1형식의 처음 값이다
    _set_body(page, "rite")
    _open_rite(page, f"{DAY}?rite=1&form=2&ep=3")
    press_center(page, NEXT_BTN)
    page.wait_for_url(f"{BASE}/{NEXT_DAY}?rite=1")
    page.wait_for_selector(".rite-part .lect-reading .verse", timeout=20_000)
    assert _active(page, "형식") == "1형식" and _active(page, "성찬기도") == "1양식"


def test_switch_keeps_the_scroll_position(mobile_context):
    """스크롤한 채 스위치를 켜고 끄면 보던 자리에 머문다(ADR-086 §2)."""
    page = mobile_context.new_page()
    _open(page, DAY)
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    page.evaluate("() => window.scrollTo(0, 400)")
    page.wait_for_function("() => window.scrollY === 400")
    page.evaluate("() => document.getElementById('lect-rite-switch').focus({ preventScroll: true })")
    page.keyboard.press("Enter")
    page.wait_for_selector(".rite-part .lect-reading .verse", timeout=20_000)
    page.wait_for_timeout(300)
    assert page.evaluate("() => window.scrollY") == 400
    assert page.evaluate("() => document.activeElement.id") == "lect-rite-switch"
    page.keyboard.press("Enter")
    _wait_readings(page)
    page.wait_for_timeout(300)
    assert page.evaluate("() => window.scrollY") == 400
    assert _here(page) == f"/{DAY}"


# ── ③ 칩과 전례독서 목록 ──

def test_switch_candidate_keeps_rite(mobile_context):
    """2026-12-25 예식문(2형식)에서 감사성찬례를 고르는 한 줄의 다른 감사성찬례(성탄 밤)를 눌러도 예식문과 `form=2`가 남는다(ADR-086 §1,
    ADR-083 §3)."""
    page = mobile_context.new_page()
    _open_rite(page, "lectionary/2026-12-25?rite=1&form=2")
    page.locator(".lect-eucharist[aria-label='성탄 밤']").click()
    page.wait_for_url("**obs=d1225-*rite=1&form=2")
    # 고른 감사성찬례가 한 줄에서 고른 것이 된다. 제목은 축일의 이름 그대로다
    page.wait_for_selector(".lect-eucharist[aria-current][aria-label='성탄 밤']", timeout=20_000)
    assert page.inner_text(".lect-day") == "성탄대축일"
    page.wait_for_selector(".rite-part .lect-reading .verse", timeout=20_000)
    assert _active(page, "형식") == "2형식"
    assert page.is_checked("#lect-rite-switch")


def test_form_chip_and_ep_chip(mobile_context):
    """성찬기도 3양식 칩을 누르면 보던 자리에서 바뀌고 주소에 `ep=3`, 2형식 칩을 누르면 2형식이고 주소에 `form=2`다(ADR-086 §1, §3)."""
    page = mobile_context.new_page()
    _open_rite(page, f"{DAY}?rite=1")
    chip = ".rite-choice[aria-label='성찬기도'] .lect-collect-num:has-text('3양식')"
    page.locator(chip).scroll_into_view_if_needed()
    top = page.locator(chip).bounding_box()["y"]
    press_center(page, chip)
    page.wait_for_url(f"{BASE}/{DAY}?rite=1&ep=3")
    page.wait_for_selector(f"{chip}.active")
    assert abs(page.locator(chip).bounding_box()["y"] - top) <= 2
    assert "1 독서" in _sections(page)
    page.locator(".rite-choice[aria-label='형식'] .lect-collect-num:has-text('2형식')").click()
    page.wait_for_url(f"{BASE}/{DAY}?rite=1&form=2")
    page.wait_for_selector(".rite-choice[aria-label='형식'] .lect-collect-num.active:has-text('2형식')")
    # 2형식의 말씀의 전례는 한 소제목 「독서」 아래에 독서마다 알린다(설계 §6). 형식을 바꾸면 다른 고른 값은 처음 값이다
    sections = _sections(page)
    assert "독서" in sections and "1 독서" not in sections, sections
    assert _active(page, "성찬기도") == "5양식"


# ── ④ 부마다 접기 ──

def test_collapse_part(mobile_context):
    """「말씀의 전례 접기」를 누르면 그 부의 글이 숨는다. 칩이나 본기도 번호를 바꿔 다시 그려도 접힌 채이고, ›로 옮기면 모두 펼쳐진다(ADR-086 §6)."""
    page = mobile_context.new_page()
    _open(page, "lectionary/2026-12-31")
    _set_body(page, "rite")   # ›로 옮긴 날도 예식문으로 그리게
    _open_rite(page, "lectionary/2026-12-31?rite=1")
    fold = page.locator(".rite-part-fold[aria-label='말씀의 전례 접기']")
    assert fold.get_attribute("aria-expanded") == "true"
    box = fold.bounding_box()
    assert box["width"] >= 44 and box["height"] >= 44
    body = f"#{fold.get_attribute('aria-controls')}"
    fold.click()
    btn = page.locator(".rite-part-fold[aria-label='말씀의 전례 펼치기']")
    assert btn.get_attribute("aria-expanded") == "false"
    assert page.locator(body).is_hidden()
    assert page.evaluate("() => document.activeElement.classList.contains('rite-part-fold')")
    # 성찬기도 칩(성찬의 전례)을 바꿔 다시 그려도 접힌 채다
    page.locator(".rite-choice[aria-label='성찬기도'] .lect-collect-num:has-text('2양식')").click()
    page.wait_for_url(f"{BASE}/lectionary/2026-12-31?rite=1&ep=2")
    page.wait_for_selector(".rite-choice[aria-label='성찬기도'] .lect-collect-num.active:has-text('2양식')")
    assert page.locator(".rite-part-fold[aria-label='말씀의 전례 펼치기']").get_attribute("aria-expanded") == "false"
    # 본기도는 말씀의 전례에 있다. 펼치고 성찬의 전례를 접은 뒤 본기도 번호를 바꾼다
    page.locator(".rite-part-fold[aria-label='말씀의 전례 펼치기']").click()
    page.locator(".rite-part-fold[aria-label='성찬의 전례 접기']").click()
    page.locator(".rite-part .lect-collects .lect-collect-num:has-text('2')").click()
    page.wait_for_url(f"{BASE}/lectionary/2026-12-31?collect=2&rite=1&ep=2")
    page.wait_for_selector(".rite-part .lect-collects .lect-collect-num.active:has-text('2')")
    assert page.locator(".rite-part-fold[aria-label='성찬의 전례 펼치기']").get_attribute("aria-expanded") == "false"
    assert page.locator(".rite-part-body[hidden]").count() == 1
    # ›로 옮긴 날은 모두 펼쳐져 있다
    press_center(page, NEXT_BTN)
    page.wait_for_url(f"{BASE}/lectionary/2027-01-01?rite=1")
    page.wait_for_selector("#page-title .lect-date time[datetime='2027-01-01']")
    page.wait_for_selector(".rite-part .lect-reading .verse", timeout=20_000)
    assert page.locator(".rite-part-body[hidden]").count() == 0
    assert page.eval_on_selector_all(".rite-part-fold", "els => els.map(b => b.getAttribute('aria-expanded'))") == ["true"] * 4


# ── ⑤ 특별절기 예식 ──

def test_no_switch_on_holy_saturday(mobile_context):
    """성 토요일(낮)에는 예식문이 없다. `?rite=1`로 열어도 독서만이고 스위치와 ⓘ가 없다. 독서만으로 열든 예식문으로 열든 본기도 위에
    붉은 안내 글 「성 토요일은 감사성찬례를 드리지 않습니다.」가 있다. 같은 날의 부활밤은 예식문으로 가고 안내가 없다(ADR-086 §7,
    사용자 결정 2026-12-16)."""
    page = mobile_context.new_page()
    _open(page, "lectionary/2027-03-27?rite=1")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    assert page.locator(".rite-part").count() == 0
    assert page.locator("#lect-rite-switch").count() == 0
    assert page.locator("#lect-eucharist-info").count() == 0
    note = page.locator(".lectionary > .lect-rite-note")
    assert note.inner_text() == "성 토요일은 감사성찬례를 드리지 않습니다."
    assert note.evaluate("e => e.nextElementSibling.classList.contains('lect-collects')"), note.evaluate("e => e.nextElementSibling.className")
    assert note.get_attribute("aria-hidden") is None
    # 예식문의 안내와 같은 붉은 글이다
    rubric_color = page.evaluate("""() => { const p = document.createElement('p'); p.className = 'rite-rubric'; document.body.append(p);
      const c = getComputedStyle(p).color; p.remove(); return c; }""")
    assert note.evaluate("e => getComputedStyle(e).color") == rubric_color
    # 독서만으로 열어도 같다. 시각과 상관없다(부활밤을 시각으로 여는 밤 9시에 날짜 주소로 연다)
    page.clock.set_fixed_time(datetime.datetime(2027, 3, 27, 21))
    _open(page, "lectionary/2027-03-27")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    assert page.locator(".lectionary > .lect-rite-note").inner_text() == "성 토요일은 감사성찬례를 드리지 않습니다."
    # 부활밤을 고르면 없다
    _open(page, "lectionary/2027-03-27?obs=t-부활밤")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    assert page.locator(".lect-rite-note").count() == 0
    _open(page, "lectionary/2027-03-27?rite=1")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    vigil = page.locator(".lect-choice", has_text="부활밤")
    assert "rite=1" in vigil.get_attribute("href")
    vigil.click()
    page.wait_for_selector(".rite-part .lect-reading .verse", timeout=20_000)
    assert page.is_checked("#lect-rite-switch")


def test_special_rites(mobile_context):
    """성지주일 예식문은 「성지 축복」으로 시작하고 개회예식이 없다. 성지 축복의 복음은 그해(2027년 나해) 장절의 성경 본문이고 인쇄된 장절 줄이
    없다. 성 금요일은 수난 예식 하나이고 「장엄기도」가 있으며 형식 칩이 없다(ADR-086 §7)."""
    page = mobile_context.new_page()
    _open_rite(page, "lectionary/2027-03-21?rite=1")
    assert _key(_sections(page)[0]) == "성지축복"
    assert "개회예식" not in _parts(page)
    gospel = page.locator(".rite-section", has=page.locator(".rite-h", has_text=re.compile(r"^복음$")))
    lines = gospel.locator(".rite-line").all_inner_texts()
    assert any("성 마르코가 전한 거룩한 복음입니다" in x for x in lines), lines
    assert not any(re.search(r"(마태|마르|루가) \d+:", x) for x in lines), lines
    reading = gospel.locator(".lect-reading[data-slot='gospel']")
    assert reading.count() == 1
    first = reading.locator(".verse").first.inner_text()
    assert "예루살렘" in first and "벳파게" in first, first   # 마르 11:1
    _open(page, "lectionary/2027-03-26?rite=1")
    page.wait_for_selector(".rite-part .lect-reading .verse", timeout=20_000)
    assert _parts(page) == ["성 금요일(주의 수난) 예식"]
    assert "장엄기도" in _sections(page)
    assert page.locator(".rite-choice[aria-label='형식']").count() == 0


def test_reading_spacing_in_the_rite(mobile_context):
    """예식문의 독서는 복음을 알리는 계응과 복음 본문 사이, 독서와 복음의 본문과 낭독 후 응답 사이를 24px 띄운다. 시편 뒤와 성무일과 예식문의
    독서는 그대로다(ADR-086 §8, 사용자 결정 2026-12-16)."""
    page = mobile_context.new_page()
    _open_rite(page, f"{DAY}?rite=1")
    margins = page.eval_on_selector_all(".rite-part .lect-reading", """els => els.map(e => [e.dataset.slot,
      getComputedStyle(e).marginTop, getComputedStyle(e).marginBottom])""")
    by = {slot: (top, bottom) for slot, top, bottom in margins}
    assert by["gospel"] == ("24px", "24px"), margins
    assert by["first"][1] == "24px" and by["second"][1] == "24px", margins
    assert by["psalm"] == ("8px", "8px"), margins
    # 복음 본문과 앞의 ⦿ 줄 사이의 실제 간격
    gap = page.evaluate("""() => { const r = document.querySelector('.rite-part .lect-reading[data-slot="gospel"]');
      return r.getBoundingClientRect().top - r.previousElementSibling.getBoundingClientRect().bottom; }""")
    assert gap >= 24, gap
    _open(page, f"{DAY}?office=evening&rite=1")
    page.wait_for_selector(".rite-section .lect-reading .verse", timeout=20_000)
    office = page.eval_on_selector_all(".rite-section .lect-reading", "els => els.map(e => getComputedStyle(e).marginBottom)")
    assert set(office) == {"8px"}, office


MARK_CENTERS = """() => Object.fromEntries(['rite-mark--dagger', 'rite-mark--dot', 'rite-mark--ring'].map(cls => {
  const m = document.querySelector('.rite-part .rite-line .' + cls);
  const b = m.getBoundingClientRect();
  return [cls, (b.top + b.bottom) / 2 - m.closest('.rite-line').getBoundingClientRect().top];
}))"""


def test_dagger_mark_centers_like_circles(browser):
    """집전자의 †는 ○, ⦿처럼 CSS가 그리고, 상자의 가운데가 첫 행의 가운데다. 글꼴의 †가 윗첨자처럼 보이던 것을 고쳤다(사용자 확인 2026-12-16,
    ADR-086 §8). 폭 390px과 320px에서 †와 ⦿의 가운데가 줄 위에서 같은 거리다(±1px). 글자 †는 투명하게 남는다."""
    for width in (390, 320):
        ctx = browser.new_context(viewport={"width": width, "height": 844}, user_agent=IPHONE_UA)
        ctx.add_init_script(CLEAR_APP_STORAGE)
        page = ctx.new_page()
        try:
            _open_rite(page, f"{DAY}?rite=1")
            centers = page.evaluate(MARK_CENTERS)
            assert abs(centers["rite-mark--dagger"] - centers["rite-mark--dot"]) <= 1, (width, centers)
            assert abs(centers["rite-mark--dagger"] - centers["rite-mark--ring"]) <= 1, (width, centers)
            dagger = page.locator(".rite-part .rite-line .rite-mark--dagger").first
            assert dagger.inner_text() == "†"
            assert dagger.evaluate("e => getComputedStyle(e).color") == "rgba(0, 0, 0, 0)"
        finally:
            ctx.close()


def test_memorial_acclamation_reads_as_versicle_and_response(mobile_context):
    """성찬기도 1양식의 기념환호송은 계응처럼 보인다. 「† 우리는 신앙의 신비를 선포합니다.」 앞은 띄우고 「⦿ 그리스도는 죽으셨고,」 앞은 붙인다.
    응답 뒤는 그대로 띄운다. 인쇄된 빈 줄과 일부러 다르다(사용자 결정 2026-12-16, ADR-086 §8)."""
    page = mobile_context.new_page()
    _open_rite(page, "lectionary/2026-09-01?rite=1")
    gaps = page.eval_on_selector_all(".rite-part .rite-line", """els => els.map(e => [e.textContent.trim(), e.classList.contains('rite-line--gap')])
      .filter(([t]) => /신앙의 신비를 선포합니다|그리스도는 죽으셨고|그러므로 우리는 예수 그리스도의 수난과/.test(t))""")
    assert [g[1] for g in gaps] == [True, False, True], gaps


def test_printed_defaults_show_with_slot_chips(mobile_context):
    """1형식에 인쇄된 기본 글(244쪽 권고문, 271쪽 영성체후기도)은 연중 평일에도 보이고 그 자리에 칩이 없다. 글이 인쇄되지 않은 복음환호송과
    감사서문 특송만 그날의 특정문과 칩이다. 본기도 앞의 안내도 보인다(ADR-086 §5, 사용자 결정 2026-12-16)."""
    page = mobile_context.new_page()
    _open_rite(page, "lectionary/2026-09-01?rite=1")
    lines = page.eval_on_selector_all(".rite-part .rite-line", "els => els.map(e => e.textContent.trim())")
    assert any("형제자매 여러분," in x for x in lines), "244쪽 권고문"
    assert any("전능하신 하느님, 주님께서는 그리스도의 성체와 보혈을" in x for x in lines), "271쪽 영성체후기도"
    names = page.eval_on_selector_all(".rite-choice", "els => els.map(e => e.getAttribute('aria-label'))")
    assert "영성체후기도" not in names and "죄의 고백 권고문" not in names, names
    assert "복음환호송" in names and "감사서문 특송" in names, names
    assert "이제 본기도를 드립니다." in page.eval_on_selector_all(".rite-part .rite-rubric", "els => els.map(e => e.textContent)")


# ── ⑥ ⓘ와 좁은 화면 ──

def test_info_legend(mobile_context):
    """ⓘ를 누르면 예식문일 때 기호 설명 넷(집전자, 인도자, 회중, 십자 성호)을 적는다. 독서만일 때는 적지 않는다(ADR-086 §2)."""
    page = mobile_context.new_page()
    _open_rite(page, f"{DAY}?rite=1")
    btn = page.locator(".lect-rite-ctl .lect-info-btn")
    assert btn.get_attribute("aria-expanded") == "false"
    btn.click()
    assert btn.get_attribute("aria-expanded") == "true"
    legend = page.locator("#lect-eucharist-info .lect-info-legend")
    assert legend.get_attribute("aria-hidden") == "true"
    names = legend.locator(".lect-info-mark-name").all_inner_texts()
    cross = legend.locator(".lect-info-cross").inner_text()
    assert names[:3] == ["집전자", "인도자", "회중"], names
    assert "십자 성호를 긋는 곳" in cross, cross
    assert legend.locator(".lect-info-cross .rite-cross").count() == 1
    _open(page, DAY)
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    page.locator(".lect-rite-ctl .lect-info-btn").click()
    assert page.locator("#lect-eucharist-info .lect-info-desc").is_visible()
    assert page.locator("#lect-eucharist-info .lect-info-legend").count() == 0


def test_info_text_follows_the_setting(mobile_context):
    """ⓘ 안내의 뒤 문장은 설정 「전례/예식문 보기」와 반대로 바꾸는 방법이다. 꺼져 있으면 켜는 법, 켜져 있으면 끄는 법이고 성무일과 탭도 같다
    (사용자 결정 2026-12-16). 2026-12-27부터 성무일과 탭도 감사성찬례 탭과 같은 틀이고 끈 형식의 이름만 「시편과 독서」다(ADR-059 §2)."""
    page = mobile_context.new_page()
    for body, eucharist, office in (
        ("readings", "늘 예식문으로 보려면 설정의 ‘전례/예식문 보기’를 켜세요.", "늘 예식문으로 보려면 설정의 ‘전례/예식문 보기’를 켜세요."),
        ("rite", "늘 본기도와 독서만 보려면 설정의 ‘전례/예식문 보기’를 끄세요.", "늘 시편과 독서만 보려면 설정의 ‘전례/예식문 보기’를 끄세요."),
    ):
        _open(page, WEEKDAY)
        _set_body(page, body)
        _open(page, WEEKDAY)
        page.wait_for_selector(".lect-rite-ctl .lect-info-btn", timeout=20_000)
        page.locator(".lect-rite-ctl .lect-info-btn").click()
        text = page.inner_text("#lect-eucharist-info .lect-info-desc")
        assert text.startswith("예식문 스위치는 이 날에만 적용됩니다. ") and eucharist in text, (body, text)
        _open(page, f"{WEEKDAY}?office=morning")
        page.wait_for_selector("#lect-office-info", state="attached", timeout=20_000)
        page.locator(".lect-info-btn").click()
        text = page.inner_text("#lect-office-info .lect-info-desc")
        assert text.startswith("예식문 스위치는 이 날에만 적용됩니다. ") and office in text, (body, text)



def test_sunday_opens_the_rite_with_readings_only(mobile_context):
    """주일은 설정 「전례/예식문 보기」가 꺼져 있어도 앱 안에서 연 감사성찬례 탭이 예식문이다(ADR-093 §6). 성무일과 탭의 감사성찬례 링크, ‹ ›, 「오늘」이
    그날의 형식을 싣는다. ⓘ 안내는 설정을 바꾸는 문장 대신 주일의 까닭을 적는다. `rite=1`이 없는 받은 주일 주소는 주소대로 독서만이다."""
    page = mobile_context.new_page()
    # 받은 링크: 주소가 형식을 정한다(ADR-059 §1)
    _open(page, DAY)
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    assert page.locator(".rite-part").count() == 0
    assert not page.is_checked("#lect-rite-switch")
    # 성무일과 탭에서 감사성찬례 탭으로 가는 링크는 주일이라 예식문이다
    _open(page, f"{DAY}?office=morning")
    tab = "#lect-tabs-slot .lect-tab[href='/lectionary/2026-12-20?rite=1']"
    page.wait_for_selector(tab)
    press_center(page, tab)
    page.wait_for_selector(".rite-part .lect-reading .verse", timeout=20_000)
    assert page.is_checked("#lect-rite-switch")
    page.locator(".lect-rite-ctl .lect-info-btn").click()
    text = page.inner_text("#lect-eucharist-info .lect-info-desc")
    assert text.startswith("주일과 성탄대축일은 설정과 상관없이 예식문으로 엽니다. 예식문 스위치는 이 날에만 적용됩니다."), text
    # 날짜 이동: 다음 날(월요일)은 설정대로 독서만, 그다음 주일로 가는 ‹ ›는 예식문이다
    assert page.get_attribute(NEXT_BTN, "href") == "/lectionary/2026-12-21"
    _open(page, "lectionary/2026-12-26")
    page.wait_for_selector(".lect-reading .verse", timeout=20_000)
    assert page.get_attribute(NEXT_BTN, "href") == "/lectionary/2026-12-27?rite=1"
    assert page.get_attribute(PREV_BTN, "href") == "/lectionary/2026-12-25?rite=1"   # 성탄대축일

def test_escape_closes_info_but_keeps_parts(desktop_context):
    """Esc는 ⓘ 안내를 닫지만 부마다 접기 단추는 건드리지 않는다. 펼친 부의 꺾쇠가 접힌 모양으로 바뀌거나 화면이 맨 아래 부로 내려가지 않는다."""
    page = desktop_context.new_page()
    _open_rite(page, f"{DAY}?rite=1")
    btn = page.locator(".lect-rite-ctl .lect-info-btn")
    btn.click()
    assert btn.get_attribute("aria-expanded") == "true"
    y = page.evaluate("() => scrollY")
    page.keyboard.press("Escape")
    assert btn.get_attribute("aria-expanded") == "false"
    assert page.locator("#lect-eucharist-info").is_hidden()
    assert page.eval_on_selector_all(".rite-part-fold", "els => els.map(b => b.getAttribute('aria-expanded'))") == ["true"] * 4
    assert page.locator(".rite-part-body[hidden]").count() == 0
    assert page.evaluate("() => scrollY") == y
    assert not page.evaluate("() => document.activeElement.classList.contains('rite-part-fold')")


def test_mobile_320(browser):
    """320px 폭에서 제목 줄의 스위치와 긴 전례일 이름이 겹치지 않고 가로로 넘치지 않는다. 짧은 이름은 한 줄에 함께 있다(ADR-086 §2, 설계 §5)."""
    ctx = browser.new_context(viewport={"width": 320, "height": 700}, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        for path, same_line in ((f"{DAY}?rite=1", True), ("lectionary/2027-06-29?rite=1", False)):
            _open_rite(page, path)
            # 보이는 것끼리 잰다. 스위치 묶음의 상자는 누르는 자리(44px)라 제목 줄의 위아래로 조금 넘친다
            facts = page.evaluate("""() => { const box = b => [b.left, b.top, b.right, b.bottom];
              const textOf = e => { const r = document.createRange(); r.selectNodeContents(e); return [...r.getClientRects()].map(box); };
              return { title: textOf(document.querySelector('.lect-head-row .lect-day')),
                ctl: [...textOf(document.querySelector('.lect-rite-label')),
                      box(document.querySelector('.lect-rite-ctl .switch-track').getBoundingClientRect())],
                right: document.querySelector('.lect-rite-ctl').getBoundingClientRect().right }; }""")
            meet = [(t, c) for t in facts["title"] for c in facts["ctl"]
                    if t[0] < c[2] and c[0] < t[2] and t[1] < c[3] and c[1] < t[3]]
            assert not meet, (path, facts)
            # 짧은 이름은 스위치와 한 줄이고, 긴 이름이면 스위치가 다음 줄로 내려간다
            assert (facts["ctl"][0][1] < facts["title"][0][3]) is same_line, (path, facts)
            assert facts["right"] <= 320
            assert page.evaluate("() => document.documentElement.scrollWidth <= innerWidth")
    finally:
        ctx.close()


# ── ⑦ 예식문을 받지 못했을 때 ──

def test_rite_load_failure_keeps_switch_and_picks(mobile_context):
    """예식문 데이터를 받지 못하면 그 자리에 받지 못했다고 적고 「다시 불러오기」를 둔다. 스위치는 켜진 채이고 주소의 고른 값은 그대로다
    (ADR-086 §8, 성무일과 탭과 같다)."""
    page = mobile_context.new_page()
    page.route(RITE_FILE, lambda route: route.abort())
    chosen = f"/{DAY}?rite=1&form=2&ep=3"
    page.goto(f"{BASE}{chosen}")
    page.wait_for_selector(".lectionary .empty-state", timeout=20_000)
    assert "예식문을 불러오지 못했습니다" in page.inner_text(".lectionary .empty-state")
    assert page.locator(".lectionary .state-action button").inner_text() == "다시 불러오기"
    assert page.locator(".rite-part").count() == 0
    assert page.is_checked("#lect-rite-switch")
    assert _here(page) == chosen


# ── ⑧ 「절기에 맞는 다른 …」 시트(ADR-086 §9) ──

SHEET = "#propers-sheet"


def _open_sheet(page, phrase):
    """안내 안의 말 `phrase`를 눌러 시트를 연다. 여는 움직임이 끝날 때까지 기다린다."""
    link = page.locator(f".rite-rubric .rite-propers-link:text-is('{phrase}')").first
    link.scroll_into_view_if_needed()
    link.click()
    page.wait_for_selector(f"{SHEET}:not([hidden])")
    page.wait_for_timeout(400)
    return link


def _toggles(page):
    """시트의 제목 줄: (제목 글, 펼쳤는가)."""
    return page.eval_on_selector_all(f"{SHEET} .propers-toggle",
                                     "els => els.map(b => [b.textContent, b.getAttribute('aria-expanded') === 'true'])")


def _body_of(page, title):
    """제목이 `title`로 시작하는 특정문의 펼친 글 상자."""
    button = page.locator(f"{SHEET} .propers-toggle", has_text=title).first
    return button, page.locator(f"#{button.get_attribute('aria-controls')}")


def test_propers_sheet_opens_on_the_days_propers(mobile_context):
    """영성체후기도의 「절기에 맞는 다른 영성체후기도」를 누르면 그 부분만 모은 시트가 열린다. 맨 위는 화면에 열린 전례일(대림 4주일)의 특정문이고
    펼친 채이며 「이 날의 특정문」 표시가 있다. 그날의 절기도 대림이라 하나뿐이고, 나머지는 접혀 있다. 시계의 오늘(연중)이 아니라 화면의 날짜다.
    제목을 누르면 펼치고 다시 누르면 접는다."""
    freeze_today(mobile_context)   # 2026-11-17, 연중
    page = mobile_context.new_page()
    _open_rite(page, f"{DAY}?rite=1")
    link = page.locator(".rite-rubric .rite-propers-link:text-is('절기에 맞는 다른 영성체후기도')")
    assert link.get_attribute("aria-haspopup") == "dialog"
    # 안내의 문장은 그대로 읽힌다
    assert link.locator("xpath=..").inner_text() == "집전자는 아래의 기도나 절기에 맞는 다른 영성체후기도를 선택합니다."
    _open_sheet(page, "절기에 맞는 다른 영성체후기도")
    assert page.get_attribute(SHEET, "role") == "dialog" and page.get_attribute(SHEET, "aria-modal") == "true"
    assert page.inner_text("#propers-sheet-title") == "영성체후기도"
    assert_sheet_close_button(page, "#propers-sheet-close")
    rows = _toggles(page)
    assert rows[0] == ["대림1주부터 성탄일 전까지이 날의 특정문", True], rows[:2]
    assert page.locator(f"{SHEET} .propers-entry--today .propers-today").inner_text() == "이 날의 특정문"
    assert page.locator(f"{SHEET} .propers-entry--day").count() == 1
    assert all(not open_ for _, open_ in rows[1:]), rows
    # 맨 위의 것은 아래 묶음에 다시 없다. 두 묶음의 이름
    assert [t for t, _ in rows].count("대림1주부터 성탄일 전까지") == 0
    assert page.eval_on_selector_all(f"{SHEET} .propers-group-h", "els => els.map(e => e.textContent)") == ["절기 특정문", "축일 및 특별기원 특정문"]
    assert "연중주일 (10)" in [t for t, _ in rows]
    assert "그리스도의 성체일/성체성사 (2)" in [t for t, _ in rows]
    # 「성탄일부터 공현일 전까지」를 누르면 그 자리에서 펼치고, 다시 누르면 접는다
    button, body = _body_of(page, "성탄일부터 공현일 전까지")
    assert body.is_hidden()
    button.click()
    assert button.get_attribute("aria-expanded") == "true" and body.is_visible()
    assert "전능하신 하느님," in body.inner_text()
    button.click()
    assert button.get_attribute("aria-expanded") == "false" and body.is_hidden()
    # 맨 위는 펼친 채다(여럿을 함께 펼칠 수 있다)
    assert _toggles(page)[0][1] is True


def test_propers_sheet_always_opens_at_the_top(mobile_context):
    """시트는 읽던 자리를 기억하지 않는다. 영성체후기도 시트를 아래로 내려 읽고 닫은 뒤 축복문 시트를 열어도(같은 시트를 다시 열어도) 맨 위의
    「이 날의 특정문」부터 보인다(사용자 요청 2026-12-16)."""
    page = mobile_context.new_page()
    _open_rite(page, f"{DAY}?rite=1")
    body = "#propers-sheet-body"
    for first, second in (("절기에 맞는 다른 영성체후기도", "절기에 맞는 다른 축복문"),
                          ("절기에 맞는 다른 영성체후기도", "절기에 맞는 다른 영성체후기도")):
        _open_sheet(page, first)
        # 연중주일(선택지 10)을 펼쳐 길게 만들고 아래로 내린다
        button, _ = _body_of(page, "연중주일")
        button.click()
        page.eval_on_selector(body, "b => { b.scrollTop = b.scrollHeight; }")
        page.wait_for_timeout(100)
        assert page.eval_on_selector(body, "b => b.scrollTop") > 200
        page.locator("#propers-sheet-close").click()
        page.wait_for_selector(f"{SHEET}[hidden]", state="attached")
        _open_sheet(page, second)
        assert page.eval_on_selector(body, "b => b.scrollTop") == 0, (first, second)
        top = page.locator(f"{SHEET} .propers-entry--today .propers-toggle")
        assert top.get_attribute("aria-expanded") == "true"
        assert top.bounding_box()["y"] < page.locator("#propers-sheet-header").bounding_box()["y"] + 120
        page.locator("#propers-sheet-close").click()
        page.wait_for_selector(f"{SHEET}[hidden]", state="attached")


def test_propers_sheet_escape_keeps_its_titles_and_closes(mobile_context):
    """시트 안에서 Esc를 누르면 시트가 닫히고 포커스는 누른 말로 돌아간다. 앱의 Esc 처리(app.js)가 시트의 펼친 제목이나 예식문의 부마다 접기 단추를
    건드리지 않고, 같은 Esc로 열어 둔 ⓘ 안내까지 닫지 않는다(한 번의 Esc는 한 층만). 다시 열면 처음 상태(맨 위만 펼침)다."""
    page = mobile_context.new_page()
    _open_rite(page, f"{DAY}?rite=1")
    info = page.locator(".lect-rite-ctl .lect-info-btn")
    info.click()
    assert info.get_attribute("aria-expanded") == "true"
    _open_sheet(page, "절기에 맞는 다른 영성체후기도")
    button, _ = _body_of(page, "성탄일부터 공현일 전까지")
    button.click()
    before = _toggles(page)
    assert [o for _, o in before].count(True) == 2
    page.locator(f"{SHEET} .propers-toggle").first.focus()
    page.keyboard.press("Escape")
    page.wait_for_selector(SHEET, state="hidden")
    assert _toggles(page) == before
    assert page.evaluate("() => document.activeElement.classList.contains('rite-propers-link')")
    assert page.evaluate("() => document.activeElement.textContent") == "절기에 맞는 다른 영성체후기도"
    assert page.eval_on_selector_all(".rite-part-fold", "els => els.map(b => b.getAttribute('aria-expanded'))") == ["true"] * 4
    assert info.get_attribute("aria-expanded") == "true"
    # 다시 열면 맨 위만 펼쳐 있다
    _open_sheet(page, "절기에 맞는 다른 영성체후기도")
    assert [o for _, o in _toggles(page)].count(True) == 1
    # 닫기 단추도 닫고 포커스를 돌려준다
    page.click("#propers-sheet-close")
    page.wait_for_selector(SHEET, state="hidden")
    assert page.evaluate("() => document.activeElement.textContent") == "절기에 맞는 다른 영성체후기도"


def test_propers_sheet_on_a_feast_tops_the_feast_then_the_season(mobile_context):
    """성 요셉(2027-03-19)은 사순절 안의 축일이다. 감사서문 특송과 영성체후기도의 시트 모두 맨 위는 예식문이 넣는 그날의 특정문(성인축일,
    「이 날의 특정문」)이고, 둘째는 그날의 절기(사순 5주간이라 「사순4주부터 성주간까지」, 「절기」)다. 둘 다 펼쳐 있고 나머지는 접혀 있으며,
    위의 둘은 아래 묶음에 다시 없다(ADR-086 §9, 사용자 결정 2026-12-16)."""
    page = mobile_context.new_page()
    _open_rite(page, "lectionary/2027-03-19?rite=1")
    for phrase in ("절기에 따른 특송", "절기에 맞는 다른 영성체후기도"):
        _open_sheet(page, phrase)
        rows = _toggles(page)
        assert rows[:2] == [["성인축일이 날의 특정문", True], ["사순4주부터 성주간까지절기", True]], (phrase, rows[:3])
        assert all(not open_ for _, open_ in rows[2:]), (phrase, rows)
        assert page.locator(f"{SHEET} .propers-entry--day .propers-today").all_inner_texts() == ["이 날의 특정문", "절기"]
        titles = [t for t, _ in rows]
        assert "성인축일" not in titles and "사순4주부터 성주간까지" not in titles, phrase
        _, body = _body_of(page, "성인축일")
        assert body.is_visible()
        page.locator("#propers-sheet-close").click()
        page.wait_for_selector(f"{SHEET}[hidden]", state="attached")


LOCAL_OBSERVANCES = pathlib.Path(__file__).resolve().parents[2] / "data" / "lectionary" / "local-observances.json"


def _with_parish(name):
    """저장소를 비우는 스크립트 뒤에 실행되어 소속교회를 고른 기기를 만든다(test_lectionary_view.py와 같다)."""
    parishes = json.loads(LOCAL_OBSERVANCES.read_text(encoding="utf-8"))["parishes"]
    church = next(p["church_id"] for p in parishes if p["name"] == name)
    return f"localStorage.setItem('bible-parish', {json.dumps(church)})"


def test_propers_sheet_opens_the_days_other_candidates_by_name(mobile_context):
    """소속교회가 석포리성당이면 2026-12-16(대림 3주 수요일, 동계재)의 전례독서 목록에 「석포리성당 축성일」이 있다. 대림 3주 수요일을 고른
    화면의 시트는 맨 위가 대림 특정문(「이 날의 특정문」), 그 아래가 축성일의 성당축성일 특정문(표시는 목록의 이름 「석포리성당 축성일」)이고 둘 다
    펼쳐 있다. 동계재와 절기는 대림과 같은 특정문이라 다시 없다(ADR-086 §9)."""
    mobile_context.add_init_script(_with_parish("석포리성당"))
    page = mobile_context.new_page()
    _open_rite(page, "lectionary/2026-12-16?obs=grid%3Aadvent-3-weekday-wed&rite=1")
    assert "석포리성당 축성일" in page.locator(".lect-choice-name").all_inner_texts()
    _open_sheet(page, "절기에 맞는 다른 축복문")
    rows = _toggles(page)
    assert rows[:2] == [["대림1주부터 성탄일 전까지이 날의 특정문", True], ["성당축성일석포리성당 축성일", True]], rows[:3]
    assert all(not open_ for _, open_ in rows[2:]), rows
    assert "성당축성일" not in [t for t, _ in rows]


def test_propers_sheet_shows_only_the_pressed_part(mobile_context):
    """「절기에 맞는 다른 서문」으로 연 시트의 머리는 「평화의 인사 서문」이고, 맨 위 대림 특정문의 글은 평화의 인사 서문뿐이다."""
    page = mobile_context.new_page()
    _open_rite(page, f"{DAY}?rite=1")
    _open_sheet(page, "절기에 맞는 다른 서문")
    assert page.inner_text("#propers-sheet-title") == "평화의 인사 서문"
    _, body = _body_of(page, "대림1주부터 성탄일 전까지")
    text = body.inner_text()
    assert "우리 하느님의 지극한 자비로" in text   # 대림 특정문의 평화의 인사 서문
    for other in ("주여, 권능과 영광과 경이로움과 위엄이 주님의 것이며,",   # 예물기도
                  "주님께서 오시면 어둠 속에 감추어진 것을 밝혀내시고,",   # 권고문
                  "의로움의 빛이신 그리스도께서 교우들을 비추시어,"):   # 축복문
        assert other not in page.inner_text(SHEET), other
    # 성찬제정일의 평화의 인사 서문은 안내뿐이라 목록에 없다
    assert "성찬제정일" not in [t for t, _ in _toggles(page)]


def test_propers_sheet_ordinary_weekday_lists_options(mobile_context):
    """연중 평일(2027-07-13)의 권고문 시트는 맨 위가 「연중주일 (3)」이고, 펼친 글에 선택지 셋이 번호와 함께 있다."""
    page = mobile_context.new_page()
    _open_rite(page, "lectionary/2027-07-13?rite=1")
    _open_sheet(page, "다른 절기에 맞는 권고문")
    assert page.inner_text("#propers-sheet-title") == "죄의 고백 권고문"
    assert _toggles(page)[0] == ["연중주일 (3)이 날의 특정문", True]
    _, body = _body_of(page, "연중주일")
    assert body.locator(".propers-option").all_inner_texts() == ["1)", "2)", "3)"]
    assert body.locator(".rite-line").count() == 3


def test_propers_sheet_320(browser):
    """320px 폭에서 안내 안의 말과 시트, 펼친 글이 가로로 넘치지 않는다."""
    ctx = browser.new_context(viewport={"width": 320, "height": 640}, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open_rite(page, "lectionary/2027-07-13?rite=1")
        link = page.locator(".rite-propers-link:text-is('절기에 맞는 다른 영성체후기도')")
        link.scroll_into_view_if_needed()
        assert link.bounding_box()["x"] + link.bounding_box()["width"] <= 320
        _open_sheet(page, "절기에 맞는 다른 영성체후기도")
        _body_of(page, "그리스도의 성체일")[0].click()
        facts = page.evaluate("""() => { const s = document.querySelector('#propers-sheet');
          const b = document.querySelector('#propers-sheet-body');
          return { right: s.getBoundingClientRect().right, bodyFits: b.scrollWidth <= b.clientWidth,
                   page: document.documentElement.scrollWidth <= innerWidth,
                   rows: [...document.querySelectorAll('#propers-sheet .propers-toggle')].every(e => e.scrollWidth <= e.clientWidth + 1) }; }""")
        assert facts == {"right": 320, "bodyFits": True, "page": True, "rows": True}, facts
    finally:
        ctx.close()


def test_propers_sheet_is_a_side_panel_on_desktop(desktop_context):
    """큰 화면에서는 떠 있는 오른쪽 패널로 열린다(인용 패널과 같다). 창의 아래 가장자리에서 12px, 제목 줄 아래 12px에서 시작한다(ADR-097 §3).
    오른쪽 가장자리와의 거리는 두 열의 배치를 따른다(ADR-097 §4, #1059). 기본 창 폭 1280px은 화면과 패널의 묶음이 창의 가운데에 서는
    구간(1233px부터, ADR-104 §3)이라, 패널은 화면의 왼쪽 여백만큼 떨어진다(1280px에서 35.75px). 12px은 묶음이 들어가지 않을 때다."""
    page = desktop_context.new_page()
    _open_rite(page, f"{DAY}?rite=1")
    _open_sheet(page, "절기에 맞는 다른 축복문")
    page.wait_for_function("s => document.querySelector(s).getAnimations().every((a) => a.playState === 'finished')", arg=SHEET)
    place = page.evaluate("""s => { const p = document.querySelector(s).getBoundingClientRect();
        const bar = document.getElementById('sticky-group').getBoundingClientRect();
        const root = document.documentElement;
        return { right: innerWidth - p.right, top: p.top - bar.bottom, bottom: innerHeight - p.bottom, width: p.width, window: innerWidth,
                 mode: root.dataset.twoCol, edge: parseFloat(getComputedStyle(root).getPropertyValue('--two-col-panel-right')),
                 appLeft: document.getElementById('app').getBoundingClientRect().left }; }""", SHEET)
    assert place["mode"] == "bundle" and abs(place["right"] - place["edge"]) <= 1 and abs(place["edge"] - place["appLeft"]) <= 1, place
    assert place["edge"] >= 12 and abs(place["top"] - 12) <= 2 and abs(place["bottom"] - 12) <= 1, place
    assert place["width"] < place["window"] / 2, place
    assert page.locator("#propers-sheet-handle").is_hidden()
    assert page.inner_text("#propers-sheet-title") == "축복문"


# 본문을 따라가는 패널(이슈 #1234). 기준선은 위에 붙은 막대 아래, 보이는 본문의 위에서 3분의 1이고 문서 끝에서는 창의 아래다(eucharist-rite.js `eucharistPropersLine`)
LINE_JS = ("(() => { const b = Math.max(0, Math.min(document.getElementById('sticky-group').getBoundingClientRect().bottom, innerHeight));"
           " const rest = document.documentElement.scrollHeight - innerHeight - scrollY;"
           " return Math.max(b + (innerHeight - b) / 3, innerHeight - Math.max(0, rest)); })()")
def _scroll_past(page, phrase, by=12):
    """안내의 말 `phrase`(그려진 첫 것)가 기준선을 `by`px 지나게 창을 옮긴다. 음수면 기준선 아래에 둔다."""
    page.evaluate("""([phrase, by]) => { const e = [...document.querySelectorAll('.rite-propers-link')]
        .find(x => x.textContent === phrase && x.getClientRects().length);
        window.scrollBy({ top: e.getBoundingClientRect().top - """ + LINE_JS + """ + by, behavior: 'instant' }); }""", [phrase, by])


def _title_is(page, title):
    page.wait_for_function("t => document.getElementById('propers-sheet-title').textContent === t", arg=title, timeout=3_000)


def _shown_parts(page):
    """패널이 보이는 부분이라고 표시한 안내(`aria-expanded="true"`)의 말."""
    return page.eval_on_selector_all(".rite-propers-link[aria-expanded='true']", "els => els.map(e => e.textContent)")


def test_propers_panel_follows_the_rubrics_on_desktop(desktop_context):
    """큰 화면(1280px, 두 열)에서 특정문 패널을 연 채 본문을 내리면, 기준선을 지난 「절기에 맞는 다른 …」 안내의 부분으로 패널이 바뀌고 맨 위(이 날의
    특정문)부터 보인다. 위로 옮기면 앞의 부분으로 돌아간다. 안내 단추에는 패널이 보이는 부분의 표시가 옮겨 간다. 주소와 방문 기록은 그대로다.
    닫으면 포커스는 패널이 보이던 부분의 안내로 간다(이슈 #1234)."""
    page = desktop_context.new_page()
    _open_rite(page, f"{DAY}?rite=1")
    here, depth = _here(page), page.evaluate("() => history.length")
    _open_sheet(page, "다른 절기에 맞는 권고문")
    _title_is(page, "죄의 고백 권고문")
    assert _shown_parts(page) == ["다른 절기에 맞는 권고문"]
    # 내린다: 평화의 인사, 봉헌 준비, 영성체후기도, 축복
    for phrase, title in [("절기에 맞는 다른 서문", "평화의 인사 서문"), ("절기에 맞는 다른 예물준비기도", "예물기도"),
                          ("절기에 따른 특송", "감사서문 특송"), ("절기에 맞는 다른 영성체후기도", "영성체후기도"),
                          ("절기에 맞는 다른 축복문", "축복문")]:
        page.locator("#propers-sheet-body").evaluate("b => { b.scrollTop = 200; }")
        _scroll_past(page, phrase)
        _title_is(page, title)
        assert _shown_parts(page) == [phrase]
        # 맨 위(이 날의 특정문)부터 보인다
        page.wait_for_function("() => document.getElementById('propers-sheet-body').scrollTop === 0")
        assert page.locator(f"{SHEET} .propers-entry--today .propers-toggle").get_attribute("aria-expanded") == "true"
    # 기준선 바로 위까지 올리면 앞의 부분으로 돌아간다
    _scroll_past(page, "절기에 맞는 다른 축복문", by=-12)
    _title_is(page, "영성체후기도")
    # 첫 안내보다 위로 올리면 첫 안내다
    page.evaluate("() => window.scrollTo({ top: 0, behavior: 'instant' })")
    _title_is(page, "죄의 고백 권고문")
    assert _here(page) == here and page.evaluate("() => history.length") == depth
    # 다시 영성체후기도로 내려 닫는다. 포커스는 그 안내로 간다(처음 누른 권고문이 아니라)
    _scroll_past(page, "절기에 맞는 다른 영성체후기도")
    _title_is(page, "영성체후기도")
    page.locator("#propers-sheet-close").click()
    page.wait_for_selector(SHEET, state="hidden")
    assert page.evaluate("() => document.activeElement.textContent") == "절기에 맞는 다른 영성체후기도"
    assert _shown_parts(page) == []
    # 닫은 뒤에는 옮겨도 아무 일이 없다
    page.evaluate("() => window.scrollTo({ top: 0, behavior: 'instant' })")
    page.wait_for_timeout(200)
    assert page.inner_text("#propers-sheet-title") == "영성체후기도"


def test_propers_panel_does_not_jump_on_open_and_skips_folded_parts(desktop_context):
    """화면 아래쪽의 안내를 눌러 연 패널은 여는 순간 기준선 위의 다른 부분으로 바뀌지 않는다. 접은 부 안의 안내는 세지 않는다: 성찬의 전례를 접으면
    죄의 고백 다음이 축복문(파송예식)이다(이슈 #1234). 패널 안의 펼친 제목에 포커스가 있어도 바뀌고, 포커스는 패널의 닫기 단추로 옮긴다."""
    page = desktop_context.new_page()
    _open_rite(page, f"{DAY}?rite=1")
    # 평화의 인사 안내를 기준선 한참 아래(창의 아래쪽)에 두고 누른다. 기준선은 죄의 고백 권고문의 구간이다
    _scroll_past(page, "절기에 맞는 다른 서문", by=-300)
    page.locator(".rite-propers-link:text-is('절기에 맞는 다른 서문')").click()
    page.wait_for_selector(f"{SHEET}:not([hidden])")
    page.wait_for_timeout(400)
    page.mouse.wheel(0, 40)
    page.wait_for_timeout(300)
    assert page.inner_text("#propers-sheet-title") == "평화의 인사 서문"
    page.locator("#propers-sheet-close").click()
    page.wait_for_selector(SHEET, state="hidden")
    assert page.evaluate("() => document.activeElement.textContent") == "절기에 맞는 다른 서문"
    # 성찬의 전례를 접는다
    page.evaluate("() => window.scrollTo({ top: 0, behavior: 'instant' })")
    _open_sheet(page, "다른 절기에 맞는 권고문")
    page.locator(".rite-part-fold[aria-label='성찬의 전례 접기']").evaluate("b => b.click()")
    # 펼친 제목에 포커스를 둔다
    page.locator(f"{SHEET} .propers-toggle").first.focus()
    _scroll_past(page, "절기에 맞는 다른 축복문")
    _title_is(page, "축복문")
    assert page.evaluate("() => document.activeElement.id") == "propers-sheet-close"
    _scroll_past(page, "절기에 맞는 다른 축복문", by=-12)
    _title_is(page, "죄의 고백 권고문")


def test_propers_panel_resumes_after_the_window_narrows_and_widens(desktop_context):
    """창이 1000px로 좁아져 패널이 본문 위에 뜬 동안에는 바뀌지 않고 재지도 않는다. 다시 1280px로 넓혀 붙은 뒤 같은 구간 안에서 한 번 옮기면
    그때 기준선의 부분으로 바뀐다. 뜬 동안 잰 값이 앞서 가 다음 안내를 넘을 때까지 따라가지 않았다(PR 전 리뷰, 이슈 #1234)."""
    page = desktop_context.new_page()
    _open_rite(page, f"{DAY}?rite=1")
    _open_sheet(page, "다른 절기에 맞는 권고문")
    page.set_viewport_size({"width": 1000, "height": 720})
    page.wait_for_function("() => document.getElementById('propers-sheet').dataset.sideMode === 'float'")
    _scroll_past(page, "절기에 맞는 다른 예물준비기도", by=40)
    page.wait_for_timeout(300)
    assert page.inner_text("#propers-sheet-title") == "죄의 고백 권고문"
    page.set_viewport_size({"width": 1280, "height": 720})
    page.wait_for_function("() => document.getElementById('propers-sheet').dataset.sideMode === 'dock'")
    _scroll_past(page, "절기에 맞는 다른 예물준비기도", by=20)
    _title_is(page, "예물기도")


def test_propers_panel_reopened_from_another_rubric_returns_there(desktop_context):
    """패널이 열린 채 다른 안내를 누르면 그 부분으로 바뀌고, Esc로 닫으면 포커스는 나중에 누른 안내로 간다. 오버레이는 이미 열려 있어 처음 누른
    단추를 돌아갈 곳으로 들고 있다(이슈 #1234의 `returnFocusTo`)."""
    page = desktop_context.new_page()
    _open_rite(page, f"{DAY}?rite=1")
    _open_sheet(page, "다른 절기에 맞는 권고문")
    link = page.locator(".rite-propers-link:text-is('절기에 맞는 다른 서문')")
    _scroll_past(page, "절기에 맞는 다른 서문", by=-60)
    link.click()
    _title_is(page, "평화의 인사 서문")
    assert _shown_parts(page) == ["절기에 맞는 다른 서문"]
    y = page.evaluate("() => scrollY")
    page.keyboard.press("Escape")
    page.wait_for_selector(SHEET, state="hidden")
    assert page.evaluate("() => document.activeElement.textContent") == "절기에 맞는 다른 서문"
    assert abs(page.evaluate("() => scrollY") - y) <= 1


def test_propers_panel_close_keeps_the_scrolled_place(desktop_context):
    """첫 안내(권고문)로 연 패널을 연 채 예식문의 맨 위로 올려 닫으면, 포커스는 창 밖의 누른 안내로 가되 화면은 옮기지 않는다. 첫 안내보다 위라
    패널은 권고문 그대로다(이슈 #1234)."""
    page = desktop_context.new_page()
    _open_rite(page, f"{DAY}?rite=1")
    _open_sheet(page, "다른 절기에 맞는 권고문")
    page.evaluate("() => window.scrollTo({ top: 0, behavior: 'instant' })")
    page.wait_for_timeout(200)
    assert page.inner_text("#propers-sheet-title") == "죄의 고백 권고문"
    assert page.evaluate("""() => [...document.querySelectorAll('.rite-propers-link')][0].getBoundingClientRect().top""") > page.evaluate("innerHeight")
    page.locator("#propers-sheet-close").click()
    page.wait_for_selector(SHEET, state="hidden")
    assert page.evaluate("() => document.activeElement.textContent") == "다른 절기에 맞는 권고문"
    assert page.evaluate("() => scrollY") == 0


def _visible(page, phrase):
    """안내의 말 `phrase`가 창 안(위에 붙은 막대 아래)에 보이는가."""
    return page.evaluate("""p => { const e = [...document.querySelectorAll('.rite-propers-link')].find(x => x.textContent === p);
        const r = e.getBoundingClientRect(); const bar = document.getElementById('sticky-group').getBoundingClientRect().bottom;
        return r.top >= bar && r.bottom <= innerHeight; }""", phrase)


def test_propers_panel_with_two_rubrics_on_screen(desktop_context):
    """평화의 인사와 봉헌 준비의 안내가 함께 보일 때, 패널은 기준선을 마지막에 지난 안내(평화의 인사)의 부분이고 표시는 그 안내 하나에만 있다.
    경계 근처에서 몇 px씩 오르내려도 같은 부분이면 목록을 다시 그리지 않는다(같은 요소가 남는다). 함께 보이는 봉헌 준비의 안내를 직접 누르면
    그 부분이 되고, 조금 옮겨도 기준선의 평화의 인사로 되돌아가지 않는다. 기준선이 다른 안내로 넘어갈 때에만 바뀐다(이슈 #1234)."""
    page = desktop_context.new_page()
    _open_rite(page, f"{DAY}?rite=1")
    _open_sheet(page, "다른 절기에 맞는 권고문")
    _scroll_past(page, "절기에 맞는 다른 서문", by=60)
    _title_is(page, "평화의 인사 서문")
    assert _visible(page, "절기에 맞는 다른 서문") and _visible(page, "절기에 맞는 다른 예물준비기도")
    assert _shown_parts(page) == ["절기에 맞는 다른 서문"]
    page.evaluate("() => { document.querySelector('.propers-sheet-list').dataset.mark = '1'; }")
    for dy in (-20, 15, -10, 25, -30):
        page.evaluate(f"() => window.scrollBy({{ top: {dy}, behavior: 'instant' }})")
        page.wait_for_timeout(60)
    assert page.evaluate("() => document.querySelector('.propers-sheet-list').dataset.mark") == "1"
    assert _shown_parts(page) == ["절기에 맞는 다른 서문"]
    # 함께 보이는 봉헌 준비의 안내(기준선 아래)를 누른다
    page.locator(".rite-propers-link:text-is('절기에 맞는 다른 예물준비기도')").click()
    _title_is(page, "예물기도")
    assert _shown_parts(page) == ["절기에 맞는 다른 예물준비기도"]
    for dy in (20, -25, 10):
        page.evaluate(f"() => window.scrollBy({{ top: {dy}, behavior: 'instant' }})")
        page.wait_for_timeout(60)
    assert page.inner_text("#propers-sheet-title") == "예물기도"
    # 기준선 위로 지나간 평화의 인사 안내를 누르고 조금 옮겨도 그대로다
    page.locator(".rite-propers-link:text-is('절기에 맞는 다른 서문')").click()
    _title_is(page, "평화의 인사 서문")
    page.evaluate("() => window.scrollBy({ top: 30, behavior: 'instant' })")
    page.wait_for_timeout(100)
    assert page.inner_text("#propers-sheet-title") == "평화의 인사 서문"
    # 기준선이 봉헌 준비의 안내를 지나면 그때 바뀐다
    _scroll_past(page, "절기에 맞는 다른 예물준비기도")
    _title_is(page, "예물기도")


@pytest.mark.parametrize("size", [{"width": 1280, "height": 720}, {"width": 1830, "height": 2000}])
def test_propers_panel_at_the_ends_of_the_rite(browser, size):
    """끝까지 내리면 마지막 안내(축복문), 맨 위로 올리면 첫 안내(권고문)다. 높은 창(1830×2000)은 끝까지 내려도 영성체후기도와 축복문의 안내가
    3분의 1 선에 닿지 못해 감사서문 특송에 멈췄다. 기준선이 문서의 끝에 다가가며 창의 아래로 내려가, 영성체후기도를 거쳐 축복문이 된다(이슈 #1234)."""
    ctx = browser.new_context(viewport=size)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open_rite(page, f"{DAY}?rite=1")
        _open_sheet(page, "절기에 따른 특송")
        page.evaluate("""() => { window.__titles = []; new MutationObserver(() => window.__titles.push(document.getElementById('propers-sheet-title').textContent))
            .observe(document.getElementById('propers-sheet-title'), { childList: true, characterData: true, subtree: true }); }""")
        for _ in range(80):
            page.evaluate("() => window.scrollBy({ top: 60, behavior: 'instant' })")
            page.wait_for_timeout(30)
        page.evaluate("() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' })")
        _title_is(page, "축복문")
        seen = page.evaluate("() => window.__titles")
        assert seen[-2:] == ["영성체후기도", "축복문"], seen
        page.evaluate("() => window.scrollTo({ top: 0, behavior: 'instant' })")
        _title_is(page, "죄의 고백 권고문")
    finally:
        ctx.close()


@pytest.mark.parametrize("size", [{"width": 390, "height": 844}, {"width": 1000, "height": 800}])
def test_propers_sheet_does_not_follow_without_two_columns(browser, size):
    """휴대폰의 시트(390px)와 본문 위에 뜬 패널(1000px, 두 열이 아닌 큰 화면)은 본문을 옮겨도 바뀌지 않는다(이슈 #1234)."""
    ctx = browser.new_context(viewport=size, user_agent=IPHONE_UA if size["width"] < 700 else None)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open_rite(page, f"{DAY}?rite=1")
        _open_sheet(page, "다른 절기에 맞는 권고문")
        _scroll_past(page, "절기에 맞는 다른 축복문")
        page.wait_for_timeout(300)
        assert page.inner_text("#propers-sheet-title") == "죄의 고백 권고문"
    finally:
        ctx.close()


CITE_DAY = "lectionary/2026-11-29"   # 대림 1주일. 예식문의 복음에 인용 칩이 있다(인용 표시의 처음 값은 켬)
CITE_CHIP = ".rite-part .lect-reading[data-slot='gospel'] .cite-chip"


def _on_top(page, selector):
    """`selector`의 가운데 점에서 맨 위에 그려진 요소가 그 안에 있는가. 같은 z-index의 다른 시트 밑에 열리면 false다."""
    return page.evaluate("""(sel) => { const p = document.querySelector(sel); const r = p.getBoundingClientRect();
        return p.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }""", selector)


def test_propers_and_cite_sheets_open_one_at_a_time(mobile_context):
    """시트는 한 번에 하나다(ADR-086 §9). 특정문 시트가 열린 채 뒤의 인용 칩을 누르면 특정문 시트가 닫히고 인용 시트가 맨 위에 열린다. 거꾸로
    인용 시트가 열린 채 안내의 말을 누르면 인용 시트가 닫히고 특정문 시트가 열린다. 둘 다 z-index가 같아 나중에 연 인용 시트가 특정문 시트 밑에
    열렸다(PR #981 리뷰). 닫는 길은 각 시트의 것이라 포커스는 그 시트를 연 것으로 돌아간다."""
    page = mobile_context.new_page()
    _open_rite(page, f"{CITE_DAY}?rite=1")
    _open_sheet(page, "절기에 맞는 다른 영성체후기도")
    # 시트 밖은 화면이 가려도 누를 수 있다(뒤를 덮는 막이 없다). 가려진 칩은 스크립트로 누른다
    page.evaluate(f"() => document.querySelector(\"{CITE_CHIP}\").click()")
    page.wait_for_selector("#cite-sheet:not([hidden])", timeout=8_000)
    page.wait_for_selector(SHEET, state="hidden")
    page.wait_for_timeout(400)
    assert _on_top(page, "#cite-sheet")
    # 거꾸로: 인용 시트가 열린 채 안내의 말을 누른다
    page.evaluate("""() => [...document.querySelectorAll('.rite-propers-link')]
        .find(e => e.textContent === '절기에 맞는 다른 축복문').click()""")
    page.wait_for_selector(f"{SHEET}:not([hidden])")
    page.wait_for_function("() => document.getElementById('cite-sheet').hidden")
    page.wait_for_timeout(400)
    assert page.inner_text("#propers-sheet-title") == "축복문"
    assert _on_top(page, SHEET)
    assert not page.evaluate("() => document.documentElement.classList.contains('cite-sheet-open')")
    page.keyboard.press("Escape")
    page.wait_for_selector(SHEET, state="hidden")
    assert page.evaluate("() => document.activeElement.textContent") == "절기에 맞는 다른 축복문"


def test_one_escape_closes_the_profile_menu_above_the_propers_sheet_first(desktop_context):
    """특정문 패널이 열린 채 연 프로필 메뉴는 Esc 한 번에 메뉴만 닫히고 패널은 열린 채다. 다음 Esc가 패널을 닫고 포커스는 누른 말로 돌아간다.
    시트의 틀이 Esc를 따로 받아 같은 Esc가 두 층을 닫았다(PR #981 리뷰). 이제 패널은 app.js의 Esc 차례에서 위의 층 다음에 닫힌다. 설정은
    특정문과 같은 오른쪽 패널이라 열면 특정문을 닫으므로(한 번에 하나, ADR-097 §3) 위의 층으로는 메뉴를 쓴다."""
    page = desktop_context.new_page()
    _open_rite(page, f"{DAY}?rite=1")
    _open_sheet(page, "절기에 맞는 다른 축복문")
    page.locator("#settings-anchor .profile-btn").click()
    page.locator("#profile-menu").wait_for(state="visible")
    assert page.locator(SHEET).is_visible()
    page.keyboard.press("Escape")
    page.locator("#profile-menu").wait_for(state="hidden")
    page.wait_for_timeout(400)
    assert page.locator(SHEET).is_visible()
    assert not page.evaluate("() => document.getElementById('propers-sheet').classList.contains('propers-sheet-closing')")
    page.keyboard.press("Escape")
    page.wait_for_selector(SHEET, state="hidden")
    assert page.evaluate("() => document.activeElement.textContent") == "절기에 맞는 다른 축복문"


@pytest.mark.parametrize("width", [320, 390])
def test_propers_link_wraps_with_the_text_and_takes_keys(browser, width):
    """안내 안의 말은 글과 함께 줄바꿈한다. <button>은 inline-block이라 말이 통째로 다음 줄로 내려가고 앞 줄이 일찍 끊겼다(PR #981 리뷰).
    「절기에 맞는 다른 영성체후기도」는 두 줄에 걸치고, 첫 조각은 앞 글과 같은 줄에서 이어진다(위아래 여백이 있어 가운데 높이를 비교한다). Enter와 Space로도 시트가 열린다."""
    ctx = browser.new_context(viewport={"width": width, "height": 700}, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    try:
        _open_rite(page, f"{DAY}?rite=1")
        phrase = "절기에 맞는 다른 영성체후기도"
        link = page.locator(f".rite-rubric .rite-propers-link:text-is('{phrase}')")
        link.scroll_into_view_if_needed()
        facts = link.evaluate("""(e) => { const rects = [...e.getClientRects()];
            const r = document.createRange();
            r.setStart(e.parentElement.firstChild, 0); r.setEnd(e.parentElement.firstChild, e.parentElement.firstChild.length);
            const before = [...r.getClientRects()].pop();
            return { tag: e.tagName, display: getComputedStyle(e).display, role: e.getAttribute('role'), tabindex: e.tabIndex,
                     rects: rects.length, sameLine: Math.abs((rects[0].top + rects[0].bottom) - (before.top + before.bottom)) < 4 }; }""")
        assert facts["tag"] == "SPAN" and facts["display"] == "inline" and facts["role"] == "button" and facts["tabindex"] == 0, facts
        assert facts["rects"] == 2 and facts["sameLine"], facts
        # 줄 높이는 그대로다: 단추가 있는 안내와 같은 글자 크기의 다른 안내의 줄 간격이 같다
        heights = page.evaluate("""() => { const lh = (p) => parseFloat(getComputedStyle(p).lineHeight);
            const withLink = document.querySelector('.rite-propers-link').parentElement;
            const r = withLink.getBoundingClientRect().height / lh(withLink); return Math.abs(r - Math.round(r)) < 0.05; }""")
        assert heights
        link.focus()
        page.keyboard.press("Enter")
        page.wait_for_selector(f"{SHEET}:not([hidden])")
        assert page.inner_text("#propers-sheet-title") == "영성체후기도"
        page.wait_for_timeout(400)
        page.keyboard.press("Escape")
        page.wait_for_selector(SHEET, state="hidden")
        assert page.evaluate("() => document.activeElement.textContent") == phrase
        scroll = page.evaluate("() => scrollY")
        page.keyboard.press(" ")
        page.wait_for_selector(f"{SHEET}:not([hidden])")
        assert page.evaluate("() => scrollY") == scroll   # Space가 화면을 내리지 않았다
    finally:
        ctx.close()
