"""E2E: 장을 읽은 것으로 치는 때(ADR-069 §1, 설계 reading-progress §5).

장 화면의 절 요소마다 화면에 보인 시간을 1초마다 재고, 모든 요소가 15초를 넘으면 그 장의 횟수에 1을 더한다.
시험은 실제로 기다리지 않는다. 페이지의 시계를 멈춘 채 열고(`page.clock`), 시험이 `run_for`로 돌린 만큼만 시간이 흐른다.
그래서 추적기가 시작한 뒤 흐른 시간을 시험이 정확히 정한다.

Covers:
  - 짧은 장(시편 117편)은 15초면 센다. 다시 열고 14초면 세지 않는다. 한 번 연 동안에는 한 번까지 센다
  - 긴 장(창세기 1장)을 1초마다 한 화면씩 끝까지 내리면 세지 않고, 화면마다 15초씩 머물면 센다(큰 화면과 작은 화면)
  - 반쯤 읽고 떠나면 앞에서부터 읽은 요소의 수와 그 절을 저장하고, 다시 열면 그 앞부분은 다시 재지 않는다
  - 장을 떠나면 그 장의 시간은 더 쌓이지 않는다
  - 화면이 가려진 동안은 시간이 쌓이지 않는다
"""

import datetime

import pytest

from .conftest import CLEAR_APP_STORAGE

BASE = "http://localhost:8080"
T0 = datetime.datetime(2026, 12, 1, 9, 0, 0)

# 추적기가 재는 요소(문서 차례, 상자가 없는 요소는 뺀다)의 절 표기.
VREFS = """() => [...document.querySelectorAll('#app .verse[data-vkey]')]
  .filter((e) => e.getClientRects().length > 0).map((e) => e.getAttribute('data-vref'))"""

# 한 화면씩 내리는 거리: 보이는 자리(상단 바 아래부터 화면 아래쪽 절반에 있는 탭 바와 오디오 바의 위까지) 높이의 80%.
# 화면 높이만큼 내리면 상단 바에 가린 글을 건너뛴다.
SCREEN_STEP = """() => {
  const top = window.appHelpers.barBottom();
  let bottom = innerHeight;
  for (const id of ['tab-dock', 'audio-bar']) {
    const bar = document.getElementById(id);
    if (!bar || !bar.getClientRects().length) continue;
    const t = bar.getBoundingClientRect().top;
    if (t >= innerHeight / 2) bottom = Math.min(bottom, t);
  }
  return Math.floor((bottom - top) * 0.8);
}"""

# 내리고, 움직였는지 돌려준다. 문서의 `scroll-behavior: smooth`를 따르지 않고 바로 옮긴다.
SCROLL_BY = "(dy) => { const y = scrollY; window.scrollBy({ top: dy, behavior: 'instant' }); return scrollY !== y; }"

# i번째 요소의 위를 상단 바 아래 끝에 둔다.
ITEM_TO_TOP = """(i) => {
  const items = [...document.querySelectorAll('#app .verse[data-vkey]')].filter((e) => e.getClientRects().length > 0);
  window.scrollBy({ top: items[i].getBoundingClientRect().top - window.appHelpers.barBottom(), behavior: 'instant' });
}"""

HIDE = """() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  document.dispatchEvent(new Event('visibilitychange'));
}"""
SHOW = """() => {
  delete document.visibilityState;
  document.dispatchEvent(new Event('visibilitychange'));
}"""


@pytest.fixture(params=["desktop", "mobile"])
def any_context(request):
    """큰 화면(아래 UI 없음)과 작은 화면(탭 바가 글을 가린다)."""
    return request.getfixturevalue(f"{request.param}_context")


def _wait_chapter(page, path):
    book, ch = path.strip("/").split("/")
    page.wait_for_function(
        """([path, next]) => location.pathname === path
          && !!document.querySelector(`#app .chapter-nav a[href="${next}"]`)
          && !!document.querySelector('#app .verse[data-vkey]')""",
        arg=[path, f"/{book}/{int(ch) + 1}"],
    )


def _open(page, path):
    """시계를 멈춘 채 장을 연다. 시간은 시험이 `run_for`로 돌릴 때만 흐른다."""
    page.clock.install(time=T0)
    page.clock.pause_at(T0 + datetime.timedelta(seconds=1))
    page.goto(BASE + path)
    _wait_chapter(page, path)


def _go(page, path):
    """앱 안에서 다른 장으로 옮긴다(새로 불러오지 않는다. 다시 불러오면 CLEAR_APP_STORAGE가 기록을 지운다)."""
    page.evaluate("(p) => navigate(p)", path)
    _wait_chapter(page, path)


def _reading(page):
    return page.evaluate("() => JSON.parse(localStorage.getItem('bible-bookmarks-v2') || '{}').reading || {}")


def _count(page, book, ch):
    """장의 횟수: 모든 기기의 값의 합. 없는 값은 0이다."""
    total = 0
    for dev in _reading(page).get("counts", {}).values():
        arr = dev.get(book) or []
        total += arr[ch - 1] if len(arr) >= ch else 0
    return total


def _read_screen_by_screen(page, dwell_ms):
    """화면마다 `dwell_ms` 머문 뒤 한 화면을 내린다. 더 내려가지 않는 마지막 화면에서도 머문 뒤 끝난다."""
    while True:
        page.clock.run_for(dwell_ms)
        if not page.evaluate(SCROLL_BY, page.evaluate(SCREEN_STEP)):
            return


def test_짧은_장은_15초면_센다(desktop_context):
    """한 화면에 다 들어가는 장은 15초 머물면 읽은 것이다. 다시 열면 처음부터 다시 재고, 한 번 연 동안에는 한 번까지 센다(ADR-069 §1)."""
    page = desktop_context.new_page()
    _open(page, "/ps/117")
    page.clock.run_for(14_000)
    assert _count(page, "ps", 117) == 0
    page.clock.run_for(1_000)
    assert _count(page, "ps", 117) == 1
    page.clock.run_for(30_000)   # 계속 열어 두어도 이 방문에서는 더 세지 않는다
    assert _count(page, "ps", 117) == 1

    _go(page, "/ps/116")
    _go(page, "/ps/117")
    page.clock.run_for(14_000)
    assert _count(page, "ps", 117) == 1
    page.clock.run_for(1_000)
    assert _count(page, "ps", 117) == 2


def test_긴_장을_한번에_내리면_세지_않는다(any_context):
    """끝까지 쓸어내린 장은 읽은 장이 아니다(설계 §1의 실패 조건). 화면마다 15초씩 머물면 센다."""
    page = any_context.new_page()
    _open(page, "/gen/1")
    _read_screen_by_screen(page, 1_000)
    page.clock.run_for(15_000)   # 마지막 화면에서 더 기다려도 앞의 절은 1-2초만 보였다
    assert _count(page, "gen", 1) == 0

    _go(page, "/gen/2")
    _go(page, "/gen/1")
    page.evaluate("() => window.scrollTo({ top: 0, behavior: 'instant' })")
    _read_screen_by_screen(page, 15_000)
    assert _count(page, "gen", 1) == 1


def test_반쯤_읽고_다시_열면_앞부분을_다시_재지_않는다(desktop_context):
    """앞에서부터 15초를 넘긴 요소의 수(n)와 마지막 요소의 절(v)을 저장하고, 다시 열면 그 n개는 이미 읽은 것으로 둔다(설계 §5 「이어 읽기」)."""
    page = desktop_context.new_page()
    _open(page, "/gen/1")
    vrefs = page.evaluate(VREFS)
    page.clock.run_for(16_000)   # 첫 화면만 본다
    _go(page, "/gen/2")

    partial = _reading(page)["partial"]["gen"]["1"]
    n = partial["n"]
    assert 0 < n < len(vrefs)
    assert partial["v"] == int("".join(ch for ch in vrefs[n - 1] if ch.isdigit()))
    assert partial["r"] == 0
    assert _count(page, "gen", 1) == 0

    # 다시 열어 읽은 앞부분은 보지 않고 바로 그다음 요소부터 화면마다 15초씩 본다
    _go(page, "/gen/1")
    page.evaluate(ITEM_TO_TOP, n)
    _read_screen_by_screen(page, 15_000)
    assert _count(page, "gen", 1) == 1
    assert "1" not in _reading(page).get("partial", {}).get("gen", {})


def test_장을_떠나면_시간이_쌓이지_않는다(desktop_context):
    """떠난 장의 시간은 더 쌓이지 않고, 새 장의 시간은 그 장에서 머문 만큼만 쌓인다."""
    page = desktop_context.new_page()
    _open(page, "/ps/117")
    page.clock.run_for(10_000)
    _go(page, "/ps/1")
    page.clock.run_for(10_000)
    assert _count(page, "ps", 117) == 0
    assert _count(page, "ps", 1) == 0
    # 1편은 이 화면에 다 들어가지 않는다. 첫 화면의 요소가 1편에서 머문 시간으로 15초가 되어야 멈춘 기록이 생긴다.
    # 더 일찍 15초가 되었으면 0.5초 뒤에 저장되어 아래의 첫 검사에 걸린다
    page.clock.run_for(5_000)   # 15초째에 재고, 저장은 0.5초 모아서 한다
    assert "partial" not in _reading(page)
    _go(page, "/ps/2")   # 떠나면 기다리던 저장을 먼저 한다
    assert _reading(page)["partial"]["ps"]["1"]["n"] > 0
    assert "117" not in _reading(page)["partial"]["ps"]
    assert _count(page, "ps", 117) == 0


# 한 화면으로 잘못 보는 자리의 높이. 작은 화면: 상단 바 아래부터 화면 끝까지(탭 바와 오디오 바를 넣는다).
# 큰 화면: 화면 위 끝부터 오디오 바 위까지(상단 바를 넣는다).
WRONG_SCREEN = {
    "mobile": "() => innerHeight - window.appHelpers.barBottom()",
    "desktop": "() => document.getElementById('audio-bar').getBoundingClientRect().top",
}


@pytest.mark.parametrize("layout", ["mobile", "desktop"])
def test_바에_가린_글은_보인_것이_아니다(request, layout):
    """상단 바와 화면 아래의 바(작은 화면의 탭 바와 오디오 바, 큰 화면의 오디오 바)가 가린 글은 보인 것이 아니다(설계 §5
    「보이는 자리」). 바가 가린 자리까지 한 화면으로 보고 내리면, 그 자리의 글은 다음 화면에서 반대쪽 바 밑으로 들어가 한 번도
    보이지 않는다. 화면마다 15초씩 머물러도 세지 않는다."""
    page = request.getfixturevalue(f"{layout}_context").new_page()
    _open(page, "/gen/1")
    if layout == "desktop":
        assert page.evaluate("() => !document.getElementById('audio-bar').hidden")
    while True:
        page.clock.run_for(15_000)
        if not page.evaluate(SCROLL_BY, page.evaluate(WRONG_SCREEN[layout])):
            break
    assert _count(page, "gen", 1) == 0


def test_다_들었다는_알림은_지금_장의_이번_방문에만_센다(desktop_context):
    """오디오가 끝까지 들었다고 알리면(`chapterHeard`, 작업 5가 부른다) 화면으로 읽기를 기다리지 않고 센다. 장을 떠났거나,
    다른 장이거나, 이 방문에서 이미 셌으면 세지 않는다(ADR-069 §1 「한 번 열어 둔 동안에는 한 번까지」)."""
    heard = "([b, c]) => window.readingProgress.chapterHeard(b, c)"
    page = desktop_context.new_page()
    _open(page, "/ps/117")
    page.evaluate("(p) => navigate(p)", "/")
    page.wait_for_function("() => location.pathname === '/' && !!document.querySelector('#app .book-list')")
    assert page.evaluate(heard, ["ps", 117]) is False   # 성서 목록으로 떠났다
    assert _count(page, "ps", 117) == 0

    _go(page, "/ps/117")
    assert page.evaluate(heard, ["ps", 116]) is False   # 다른 장
    assert page.evaluate(heard, ["ps", 117]) is True
    assert _count(page, "ps", 117) == 1
    assert page.evaluate(heard, ["ps", 117]) is False   # 이 방문에서 이미 셌다
    page.clock.run_for(20_000)   # 화면으로 다 읽어도 더 세지 않는다
    assert _count(page, "ps", 117) == 1


def test_전례시편과_머리말은_세지_않는다(desktop_context):
    """통독은 73권의 장을 읽는 일이다. 전례시편과 집회서 머리말은 열어 두어도 기록하지 않는다(ADR-069 §1)."""
    page = desktop_context.new_page()
    _open(page, "/lps/117")
    page.clock.run_for(20_000)
    page.evaluate("(p) => navigate(p)", "/sir/prologue")
    page.wait_for_function("() => location.pathname === '/sir/prologue' && !!document.querySelector('#app a[href=\"/sir/1\"]')")
    page.clock.run_for(20_000)
    assert _reading(page) == {}


def test_화면이_가려진_동안은_세지_않는다(desktop_context):
    """다른 탭이나 앱으로 옮겨 화면이 가려진 동안은 시간을 더하지 않는다(ADR-069 §1)."""
    page = desktop_context.new_page()
    _open(page, "/ps/117")
    page.evaluate(HIDE)
    page.clock.run_for(20_000)
    assert _count(page, "ps", 117) == 0
    page.evaluate(SHOW)
    page.clock.run_for(14_000)
    assert _count(page, "ps", 117) == 0
    page.clock.run_for(1_000)
    assert _count(page, "ps", 117) == 1


def _seed_reading(browser, reading):
    """읽기 기록을 넣은 채 시작하는 문맥. 비우기와 넣기는 한 스크립트로 잇는다(conftest 설명)."""
    import json
    ctx = browser.new_context()
    doc = json.dumps({"schemaVersion": 2, "reading": reading})
    ctx.add_init_script(CLEAR_APP_STORAGE + f"localStorage.setItem('bible-bookmarks-v2', {json.dumps(doc)});")
    return ctx


def test_성서_목록은_기록이_없으면_1장_있으면_읽던_자리로_간다(browser):
    """성서 목록의 책 링크는 이번 회독의 첫 안 읽은 장으로, 읽다 만 장이면 멈춘 절(`?at=`)로 간다(ADR-069 §4).
    기록이 없는 책은 1장이다. 그 절은 상단 바 바로 아래에 오고 강조되지 않는다."""
    ctx = _seed_reading(browser, {"counts": {"dev": {"gen": [1, 1, 0]}}, "partial": {"gen": {"3": {"r": 0, "n": 4, "v": 7}}}})
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/old_testament")
        page.wait_for_selector(".book-list")
        assert page.locator(".book-list a[data-book-id='gen']").get_attribute("href") == "/gen/3?at=7"
        assert page.locator(".book-list a[data-book-id='exod']").get_attribute("href") == "/exod/1"
        page.locator(".book-list a[data-book-id='gen']").click()
        page.wait_for_selector("article.chapter-text .verse", timeout=5_000)
        assert page.evaluate("() => location.pathname + location.search") == "/gen/3?at=7"
        page.wait_for_timeout(600)
        offset = page.evaluate("""() => {
          const v = document.querySelector('#app .verse[data-vref="7"]');
          return Math.abs(v.getBoundingClientRect().top - window.appHelpers.barBottom());
        }""")
        assert offset < 40, offset
        assert page.locator("#app .verse.highlight, #app .verse.verse-highlight").count() == 0
    finally:
        ctx.close()


def test_없는_절의_at은_장의_처음을_보인다(desktop_context):
    """그 장에 없는 절(`?at=999`)은 오류 화면 없이 장의 맨 위를 보인다(ADR-069 §4)."""
    page = desktop_context.new_page()
    page.goto(f"{BASE}/gen/3?at=999")
    page.wait_for_selector("article.chapter-text .verse", timeout=5_000)
    page.wait_for_timeout(500)
    assert page.evaluate("() => scrollY") == 0
    assert page.locator(".error, .load-error").count() == 0
    assert page.locator("article.chapter-text").count() == 1
