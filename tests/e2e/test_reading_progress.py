"""E2E: 장을 읽은 것으로 치는 때(ADR-078 §2, 설계 verse-reading-progress §5).

1초마다 흐른 시간 × 33음절을 보이는 줄(절 요소) 가운데 아직 다 읽지 않은 줄에 위에서부터 나눠 주고, 줄마다 한글 음절 수만큼 받으면
그 줄을 읽은 것이다. 모든 줄을 읽으면 그 장의 횟수에 1을 더한다. 방문이 3초가 되기 전에는 아무것도 기록하지 않는다.
시험은 실제로 기다리지 않는다. 페이지의 시계를 멈춘 채 열고(`page.clock`), 시험이 `run_for`로 돌린 만큼만 시간이 흐른다.
그래서 추적기가 시작한 뒤 흐른 시간을 시험이 정확히 정한다.

Covers:
  - 짧은 장(시편 117편, 57음절)은 3초면 센다. 다시 열고 2초면 세지 않는다. 한 번 연 동안에는 한 번까지 센다
  - 긴 장(창세기 1장)을 1초마다 한 화면씩 끝까지 내리면 세지 않고, 화면마다 그 화면의 음절을 초당 30음절로 읽을 시간만큼 머물면
    센다(큰 화면과 작은 화면)
  - 읽으며 화면을 조금씩 올리면 위의 줄부터 읽힌다. 3초가 되기 전에 떠난 장과, 끝까지 쓸어내렸다가 되올린 장은 세지 않는다
  - 반쯤 읽고 떠나면 앞에서부터 읽은 요소의 수와 그 절을 저장하고, 다시 열면 그 앞부분은 다시 재지 않는다
  - 장을 떠나면 그 장의 시간은 더 쌓이지 않는다
  - 화면이 가려진 동안은 시간이 쌓이지 않는다
  - 상단 바와 화면 아래 막대(탭 바, 오디오 바, 절 선택 바와 카운트 칩)에 가린 글은 보인 것이 아니다
  - 절 선택 모드에서도 장의 끝까지 내리면 마지막 절이 선택 바와 카운트 칩 위에 온전히 보인다
  - 장을 세면 센 시각(UTC 초)과 걸린 시간(초)을 한 건 남긴다. 나눠 읽은 장은 멈춘 기록에 둔 시간을 합하고, 오디오로 센 장은 들은
    길이를 적는다. 건은 사용자 자료 DB로 옮겨 가고 옛 필드에 남지 않는다. 시각과 걸린 시간만 바뀐 기록으로는 성서 목록을 다시
    그리지 않는다(ADR-069 §2)
  - 성서 목록의 책 링크는 읽던 장과 절로 간다(ADR-069 §4). 스크롤을 되살리는 장(뒤로 가기, 업데이트)은 `?at=`의 절로 옮기지
    않고, 업데이트 뒤에는 이어읽기가 기억한 절을 남긴다. 같은 기록으로는 성서 목록을 다시 그리지 않는다
  - 북마크 목록 맨 끝의 「읽던 위치」 폴더: 정렬과 상관없는 자리, 성서 차례와 완독 배지, 고칠 수 없음, 선택 모드(스크린 리더에도
    비활성), 목록을 열 때마다 접힘(ADR-069 §5)
"""

import datetime
import json
import math

import pytest

from .conftest import CLEAR_APP_STORAGE, IPHONE_UA, MOBILE_VIEWPORT

BASE = "http://localhost:8080"
T0 = datetime.datetime(2026, 12, 1, 9, 0, 0)

# 추적기가 재는 요소(문서 차례, 상자가 없는 요소는 뺀다)의 절 표기.
VREFS = """() => [...document.querySelectorAll('#app .verse[data-vkey]')]
  .filter((e) => e.getClientRects().length > 0).map((e) => e.getAttribute('data-vref'))"""

# 한 화면씩 내리는 거리: 보이는 자리(상단 바 아래부터 화면 아래 막대의 위까지, 추적기와 같은 bars.js의 두 값) 높이의 80%.
# 화면 높이만큼 내리면 상단 바에 가린 글을 건너뛴다.
SCREEN_STEP = "() => Math.floor((window.appBars.bottomBarsTop() - window.appBars.barBottom()) * 0.8)"

# 지금 보이는 자리에 보이는 요소의 수(추적기와 같은 조건).
SEEN_COUNT = """() => {
  const rp = window.readingProgress, top = window.appBars.barBottom(), bottom = window.appBars.bottomBarsTop();
  return [...document.querySelectorAll('#app .verse[data-vkey]')].filter((e) => {
    const b = e.getBoundingClientRect();
    return e.getClientRects().length > 0 && rp.isSeen(b.top, b.bottom, top, bottom);
  }).length;
}"""

# 지금 보이는 줄의 한글 음절 수의 합(추적기와 같은 조건과 같은 몫).
SEEN_SYLLABLES = """() => {
  const rp = window.readingProgress, top = window.appBars.barBottom(), bottom = window.appBars.bottomBarsTop();
  return [...document.querySelectorAll('#app .verse[data-vkey]')].filter((e) => {
    const b = e.getBoundingClientRect();
    return e.getClientRects().length > 0 && rp.isSeen(b.top, b.bottom, top, bottom);
  }).reduce((sum, e) => sum + rp.lineNeed(e.textContent), 0);
}"""

# 내리고, 움직였는지 돌려준다. 문서의 `scroll-behavior: smooth`를 따르지 않고 바로 옮긴다.
SCROLL_BY = "(dy) => { const y = scrollY; window.scrollBy({ top: dy, behavior: 'instant' }); return scrollY !== y; }"

# 스크롤하면 작은 화면의 오디오 바가 탭 독 쪽으로 내려가고 장의 처음에서는 다시 올라온다. 움직임은 페이지의 가짜 시계가 아니라
# 실제 시간으로 흐르고 그동안 보이는 자리가 바뀐다. 화면의 줄을 세기 전에 움직임이 끝나기를 기다린다.
def _settle(page):
    page.wait_for_function("() => document.getAnimations().every((a) => a.playState !== 'running')", polling=50)


# i번째 요소의 위를 상단 바 아래 끝에 둔다.
ITEM_TO_TOP = """(i) => {
  const items = [...document.querySelectorAll('#app .verse[data-vkey]')].filter((e) => e.getClientRects().length > 0);
  window.scrollBy({ top: items[i].getBoundingClientRect().top - window.appBars.barBottom(), behavior: 'instant' });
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


def _dwell_ms(page, speed):
    """보이는 줄을 초당 `speed`음절로 다 읽는 데 걸리는 시간(1초 단위로 올린다). 추적기가 1초마다 재므로 1초 단위로 머문다."""
    return max(1, math.ceil(page.evaluate(SEEN_SYLLABLES) / speed)) * 1000


def _read_at(page, speed):
    """화면마다 그 화면의 음절을 초당 `speed`음절로 읽을 시간만큼 머문 뒤 한 화면을 내린다."""
    while True:
        page.clock.run_for(_dwell_ms(page, speed))
        if not page.evaluate(SCROLL_BY, page.evaluate(SCREEN_STEP)):
            return


def test_짧은_장은_3초면_센다(desktop_context):
    """한 화면에 다 들어가는 짧은 장(시편 117편, 57음절)은 2초면 다 읽지만, 방문이 3초가 되어야 기록한다(ADR-078 §2). 다시 열면
    처음부터 다시 재고, 한 번 연 동안에는 한 번까지 센다(ADR-069 §1)."""
    page = desktop_context.new_page()
    _open(page, "/ps/117")
    assert page.evaluate(SEEN_SYLLABLES) == 57
    page.clock.run_for(2_000)
    assert _count(page, "ps", 117) == 0
    page.clock.run_for(1_000)
    assert _count(page, "ps", 117) == 1
    page.clock.run_for(30_000)   # 계속 열어 두어도 이 방문에서는 더 세지 않는다
    assert _count(page, "ps", 117) == 1

    _go(page, "/ps/116")
    _go(page, "/ps/117")
    page.clock.run_for(2_000)
    assert _count(page, "ps", 117) == 1
    page.clock.run_for(1_000)
    assert _count(page, "ps", 117) == 2


def test_긴_장을_한번에_내리면_세지_않는다(any_context):
    """끝까지 쓸어내린 장은 읽은 장이 아니다(설계 §1의 실패 조건). 화면마다 그 화면의 음절을 초당 30음절로 읽을 시간만큼 머물면
    센다."""
    page = any_context.new_page()
    _open(page, "/gen/1")
    _read_screen_by_screen(page, 1_000)
    page.clock.run_for(10_000)   # 마지막 화면에서 더 기다려도 앞의 줄은 1초씩만 보였다
    assert _count(page, "gen", 1) == 0

    _go(page, "/gen/2")
    _go(page, "/gen/1")
    page.evaluate("() => window.scrollTo({ top: 0, behavior: 'instant' })")
    _read_at(page, 30)
    assert _count(page, "gen", 1) == 1


def _scroll_slowly(page, seconds, px_per_second=10):
    """1초가 흐를 때마다 조금씩 올린다. 읽으면서 화면을 조금씩 올리는 사람이다."""
    for _ in range(seconds):
        page.clock.run_for(1_000)
        page.evaluate(SCROLL_BY, px_per_second)


def test_읽으며_조금씩_올리면_위의_줄부터_읽힌다(any_context):
    """위에서부터 채우므로 맨 위의 줄이 먼저 채워진다(ADR-078 §2). 읽으며 화면을 조금씩 올려 1절이 곧 상단 바 위로 나가도, 11초면
    첫 화면의 줄이 앞에서부터 읽은 줄로 기록된다. 처음의 10초 규칙에서는 장을 연 때 위쪽에 있던 줄이 채울 시간을 줄여 주어야 했다."""
    page = any_context.new_page()
    _open(page, "/gen/1")
    _scroll_slowly(page, 11)
    _go(page, "/gen/2")
    partial = _reading(page)["partial"]["gen"]["1"]
    assert partial["n"] >= 3
    assert _count(page, "gen", 1) == 0


def test_3초가_되기_전에_떠난_장은_기록되지_않는다(any_context):
    """첫 줄을 다 읽었어도 장을 연 뒤 3초가 되기 전에 떠나면 기록하지 않는다. 잠깐 열어 본 장은 기록과 타임라인을 어지럽히지 않는다
    (ADR-078 §2)."""
    page = any_context.new_page()
    _open(page, "/gen/1")
    _scroll_slowly(page, 2)
    _go(page, "/gen/2")
    assert _reading(page) == {}


def test_쓸어내렸다가_되올린_장은_세지_않는다(any_context):
    """끝까지 쓸어내렸다가 위로 되올려 장의 처음에서 기다리면 첫 화면만 읽은 것이다. 지나가며 1초씩 보인 화면은 그 화면 맨 위의 줄
    몇 개만 읽힌다. 장은 세지 않는다."""
    page = any_context.new_page()
    _open(page, "/gen/1")
    _read_screen_by_screen(page, 1_000)
    step = page.evaluate(SCREEN_STEP)
    while True:
        page.clock.run_for(1_000)
        if not page.evaluate(SCROLL_BY, -step):
            break
    # 장의 처음에 오면 작은 화면의 오디오 바가 다음 프레임에 펴지고, 그 움직임은 실제 시간으로 흐른다. 펴지기를 기다리지 않으면 1초마다
    # 재는 동안 바의 자리가 바뀌어, 마지막에 센 보이는 줄의 수와 그동안 읽힌 줄의 수가 부하에 따라 달라졌다(이슈 #1063, 9 <= 8)
    page.clock.run_for(100)
    _settle(page)
    page.clock.run_for(20_000)   # 장의 처음으로 돌아와 기다린다
    seen_now = page.evaluate(SEEN_COUNT)
    _go(page, "/gen/2")
    assert _count(page, "gen", 1) == 0
    # 앞에서부터 읽은 줄은 돌아와서 20초 본 첫 화면과, 지나가며 1초 동안 둘째 화면의 맨 위에서 읽힌 줄까지다
    n = _reading(page)["partial"]["gen"]["1"]["n"]
    assert 0 < n <= seen_now + 2, (n, seen_now)
    assert n < len(page.evaluate(VREFS))


def test_반쯤_읽고_다시_열면_앞부분을_다시_재지_않는다(desktop_context):
    """앞에서부터 읽은 줄의 수(n)와 마지막 줄의 절(v)을 저장하고, 다시 열면 그 n개는 이미 읽은 것으로 둔다(설계 §5 「이어 읽기」)."""
    page = desktop_context.new_page()
    _open(page, "/gen/1")
    vrefs = page.evaluate(VREFS)
    page.clock.run_for(11_000)   # 첫 화면만 본다: 363음절
    _go(page, "/gen/2")

    partial = _reading(page)["partial"]["gen"]["1"]
    n = partial["n"]
    assert 0 < n < len(vrefs)
    assert partial["v"] == int("".join(ch for ch in vrefs[n - 1] if ch.isdigit()))
    assert partial["r"] == 0
    assert _count(page, "gen", 1) == 0

    # 다시 열어 읽은 앞부분은 보지 않고 바로 그다음 줄부터 화면마다 읽는다
    _go(page, "/gen/1")
    page.evaluate(ITEM_TO_TOP, n)
    _read_at(page, 30)
    assert _count(page, "gen", 1) == 1
    assert "1" not in _reading(page).get("partial", {}).get("gen", {})


def test_장을_떠나면_시간이_쌓이지_않는다(desktop_context):
    """떠난 장의 시간은 더 쌓이지 않고, 새 장의 시간은 그 장에서 머문 만큼만 쌓인다."""
    page = desktop_context.new_page()
    _open(page, "/ps/117")
    page.clock.run_for(2_000)   # 다 읽었지만 3초가 되기 전에 떠난다
    _go(page, "/ps/1")
    page.clock.run_for(2_000)
    assert _reading(page) == {}, "117편의 2초가 1편으로 넘어오면 1편이 3초가 되어 기록된다"
    # 1편(201음절)은 3초째에 앞의 줄을 읽은 것으로 재고, 저장은 0.5초 모아서 한다
    page.clock.run_for(1_000)
    assert "partial" not in _reading(page)
    _go(page, "/ps/2")   # 떠나면 기다리던 저장을 먼저 한다
    assert _reading(page)["partial"]["ps"]["1"]["n"] > 0
    assert "117" not in _reading(page)["partial"]["ps"]
    assert _count(page, "ps", 117) == 0


NOW_S = "() => Math.floor(Date.now() / 1000)"

# The read log: the user-data DB's entries and those of the old field `reading.log` (5단계 계획 해석 2).
READ_LOG = """async () => ({
  db: await window.readingLog.all(),
  field: window.syncStoreV2.loadReading().log || [],
})"""


def _read_log(page, timeout_ms=5_000):
    """The entries of the read log, once the old field holds none: a counted chapter's entry is saved there with the
    count, then put in the user-data DB and taken out of the field (5단계 계획 해석 2). The DB does not run on the
    page's clock, so the wait is the test's own."""
    waited = 0
    while True:
        got = page.evaluate(READ_LOG)
        if not got["field"]:
            return got["db"]
        assert waited < timeout_ms, f"옛 필드에 건이 남았다: {got}"
        page.wait_for_timeout(50)
        waited += 50


def _units(path):
    """장 데이터의 단위 수(`verses`의 길이, ADR-078 §1)."""
    with open(f"data/bible/{path}.json", encoding="utf-8") as f:
        return len(json.load(f)["verses"])


def test_장을_세면_센_시각과_걸린_시간과_읽은_단위를_남긴다(desktop_context):
    """장을 읽은 것으로 셀 때 읽은 때의 기록에 한 건을 더한다: 센 시각(UTC 초), 책, 장, 그 방문의 시간(초), 곳(0 화면, 1 오디오),
    새로 다 읽은 단위의 구간, 장의 단위 수(ADR-078 §4). 오디오로 센 건은 들은 길이와 장 전체의 구간을 적는다. 건은 사용자 자료 DB로
    옮겨 가고 동기화 문서의 옛 필드에는 남지 않는다(드라이브 동기화 재설계 5단계 계획 해석 2)."""
    n = _units("ps-117")
    page = desktop_context.new_page()
    _open(page, "/ps/117")
    page.clock.run_for(2_000)
    assert "log" not in _reading(page)
    assert _read_log(page) == []
    page.clock.run_for(1_000)
    counted_at = page.evaluate(NOW_S)   # 시계는 시험이 돌릴 때만 흐른다. 방금 센 순간이다
    assert _read_log(page) == [[counted_at, "ps", 117, 3, 0, f"0-{n - 1}", n]]
    page.clock.run_for(30_000)   # 계속 열어 두어도 건이 늘지 않는다
    assert len(_read_log(page)) == 1

    _go(page, "/ps/116")
    _go(page, "/ps/117")
    page.clock.run_for(2_000)
    assert page.evaluate("() => window.readingProgress.chapterHeard('ps', 117, 95)") is True
    heard_at = page.evaluate(NOW_S)
    assert heard_at == counted_at + 32
    assert _read_log(page) == [[counted_at, "ps", 117, 3, 0, f"0-{n - 1}", n], [heard_at, "ps", 117, 95, 1, f"0-{n - 1}", n]]
    assert _count(page, "ps", 117) == 2


def test_장의_저장이_거절되면_그_건을_DB에_넣지_않는다(desktop_context):
    """동기화 문서의 저장이 거절되면(기기 저장 공간이 가득 참) 장의 횟수도 건도 남지 않는다. 건만 사용자 자료 DB에 넣으면 횟수 없는
    건이 드라이브로 올라간다(5단계 계획 해석 2, known-issues §35)."""
    page = desktop_context.new_page()
    _open(page, "/ps/117")
    page.clock.run_for(2_000)
    # Every save from here on is refused, as a full localStorage would refuse it
    page.evaluate("() => { window.syncStoreV2.saveReading = () => 'full'; }")
    page.clock.run_for(1_000)
    assert _count(page, "ps", 117) == 0
    # The DB does not run on the page's clock: give a move that should not happen time to land
    page.wait_for_timeout(1_000)
    assert page.evaluate("() => window.readingLog.all()") == []


def test_나눠_읽은_장의_걸린_시간을_합하고_방문마다_건을_남긴다(desktop_context):
    """멈춘 기록에 그때까지 걸린 시간을 함께 두고, 그 장을 다시 열어 머문 시간을 떠날 때 더한다. 3초가 안 된 방문의 시간은 더하지
    않는다(ADR-069 §2). 읽은 때의 기록은 새로 다 읽은 단위가 있는 방문마다 한 건이고, 걸린 시간은 그 방문의 몫이다(ADR-078 §4,
    설계 §7). 새로 읽은 것이 없는 방문은 건을 남기지 않는다."""
    n_units = _units("gen-1")
    page = desktop_context.new_page()
    _open(page, "/gen/1")
    first_screen = _dwell_ms(page, 33) // 1000 + 1   # 첫 화면을 다 읽고 1초 더 머문다
    page.clock.run_for(first_screen * 1000)
    _go(page, "/gen/2")           # 떠날 때 남은 시간을 더한다
    first = _reading(page)["partial"]["gen"]["1"]
    assert first["d"] == first_screen
    assert 0 < first["u"] < n_units and first["u"] == first["n"], "산문의 장은 줄 하나가 단위 하나다"
    (visit1,) = _read_log(page)
    assert visit1[1:5] == ["gen", 1, first_screen, 0] and visit1[5:] == [f"0-{first['u'] - 1}", n_units]

    _go(page, "/gen/1")
    page.clock.run_for(2_000)    # 3초가 안 된 방문
    _go(page, "/gen/2")
    assert _reading(page)["partial"]["gen"]["1"] == first

    _go(page, "/gen/1")
    page.clock.run_for(12_000)   # 더 읽지 않고 첫 화면에 머문다: 멈춘 자리는 그대로이고 시간만 는다. 새로 읽은 것이 없어 건도 없다
    _go(page, "/gen/2")
    assert _reading(page)["partial"]["gen"]["1"] == {**first, "d": first_screen + 12}
    assert len(_read_log(page)) == 1

    _go(page, "/gen/1")
    opened_at = page.evaluate(NOW_S)
    page.evaluate(ITEM_TO_TOP, first["n"])
    _read_at(page, 30)
    assert _count(page, "gen", 1) == 1
    _, last = _read_log(page)
    assert last[1:3] == ["gen", 1] and last[4:] == [0, f"{first['u']}-{n_units - 1}", n_units]
    assert last[0] > opened_at
    assert last[3] == last[0] - opened_at, "그 방문의 시간이다(멈춘 기록의 시간을 더하지 않는다)"
    assert "1" not in _reading(page).get("partial", {}).get("gen", {})


def test_가려지면_방문이_끝나고_다시_보이면_새_방문이다(desktop_context):
    """앱이 가려지면(앱 전환, 화면 잠금) 방문이 끝난다. 그때까지 머문 시간을 멈춘 기록에 더하고 읽은 단위의 건을 남긴다. 가려진 동안의
    시간은 더하지 않고, 다시 보이면 새 방문이라 3초가 지나야 기록한다(ADR-078 §2, 설계 §5)."""
    page = desktop_context.new_page()
    _open(page, "/gen/1")
    page.clock.run_for(15_000)
    page.evaluate(HIDE)
    assert _reading(page)["partial"]["gen"]["1"]["d"] == 15
    assert len(_read_log(page)) == 1
    page.clock.run_for(60_000)
    page.evaluate(SHOW)
    page.clock.run_for(2_000)
    _go(page, "/gen/2")
    assert _reading(page)["partial"]["gen"]["1"]["d"] == 15, "다시 보인 뒤 2초는 3초가 안 된 새 방문이다"
    assert len(_read_log(page)) == 1


def test_떨어진_곳에서_읽은_단위는_이_기기의_더_읽은_횟수가_된다(desktop_context):
    """장의 처음부터 이어 읽은 부분은 멈춘 기록(`partial`의 `u`)이 맡고, 그 뒤에 떨어져 있는 읽은 단위는 이 기기의 `verses` 값에
    더 읽은 횟수로 적는다(ADR-078 §3, 설계 §5). 장의 횟수는 그대로다."""
    n_units = _units("matt-5")
    page = desktop_context.new_page()
    _open(page, "/matt/5")
    # 21절(단위 20)의 첫 줄을 맨 위에 둔다. 마태 5장은 참행복 선언이 운문이라 줄의 차례와 단위 번호가 다르다
    page.evaluate(ITEM_TO_TOP, page.evaluate(LINE_UNITS, _verses("matt-5")).index(20))
    page.clock.run_for(4_000)        # 132음절: 21절부터 몇 줄
    _go(page, "/matt/6")
    reading = _reading(page)
    device = page.evaluate("() => window.syncStoreV2.getDeviceId()")
    value = reading["verses"][device]["matt"]["5"]
    assert value[:3] == [n_units, 0, 20] and value[4] == 1 and 20 <= value[3] < n_units - 1, value
    assert "partial" not in reading
    assert _count(page, "matt", 5) == 0
    (entry,) = _read_log(page)
    assert entry[4:] == [0, f"20-{value[3]}" if value[3] > 20 else "20", n_units]
    counts = page.evaluate("""([n]) => window.readingProgress.unitReadCounts(window.syncStoreV2.loadReading(), 'matt', 5, n)""", [n_units])
    assert counts == [0] * 20 + [1] * (value[3] - 19) + [0] * (n_units - 1 - value[3])


def test_앱을_오가도_장을_열어_둔_동안_적은_단위는_다시_세지_않는다(desktop_context):
    """가려지면 방문이 끝나 그때까지 읽은 단위를 적고, 다시 보이면 새 방문이다. 같은 화면에 다시 머물러도 장을 열어 둔 동안 앞의 방문이
    적은 단위는 다시 세지 않는다(PR 전 리뷰 2026-12-24: 메시지를 보고 돌아올 때마다 같은 절이 한 번씩 늘었다)."""
    verses = _verses("matt-5")
    page = desktop_context.new_page()
    _open(page, "/matt/5")
    page.evaluate(ITEM_TO_TOP, page.evaluate(LINE_UNITS, verses).index(20))
    page.clock.run_for(12_000)
    page.evaluate(HIDE)
    device = page.evaluate("() => window.syncStoreV2.getDeviceId()")
    first = _reading(page)["verses"][device]["matt"]["5"]
    assert first[0] == len(verses) and first[2] == 20 and first[-1] == 1, first
    for _ in range(3):
        page.clock.run_for(5_000)
        page.evaluate(SHOW)
        page.clock.run_for(12_000)
        page.evaluate(HIDE)
    assert _reading(page)["verses"][device]["matt"]["5"] == first
    assert len(_read_log(page)) == 1


def test_같은_장을_다시_그려도_적은_단위는_다시_세지_않는다(desktop_context):
    """받은 설정으로 같은 장을 다시 그리면(ADR-041 §8) 추적기가 새로 시작한다. 장을 떠나지 않았으므로 앞의 방문이 적은 단위는 다시 세지
    않는다(코드 리뷰 2026-12-24)."""
    verses = _verses("matt-5")
    page = desktop_context.new_page()
    _open(page, "/matt/5")
    page.evaluate(ITEM_TO_TOP, page.evaluate(LINE_UNITS, verses).index(20))
    page.clock.run_for(12_000)
    page.evaluate("() => route({ keepNonBlocking: true })")   # 동기화가 받은 설정으로 같은 주소를 다시 그린다
    page.wait_for_selector("#app .verse[data-vkey]")
    device = page.evaluate("() => window.syncStoreV2.getDeviceId()")
    first = _reading(page)["verses"][device]["matt"]["5"]
    page.evaluate(ITEM_TO_TOP, page.evaluate(LINE_UNITS, verses).index(20))
    page.clock.run_for(12_000)
    _go(page, "/matt/6")
    assert _reading(page)["verses"][device]["matt"]["5"] == first
    assert len(_read_log(page)) == 1


def test_뒤로_앞으로_캐시에서_되살린_페이지도_다시_잰다(desktop_context):
    """페이지를 떠나면(`pagehide`) 방문이 끝난다. 뒤로-앞으로 캐시에서 보이는 채로 되살아나면(`pageshow`) visibilitychange가 없어도 새
    방문을 시작해 그 장을 다시 잰다(코드 리뷰 2026-12-24)."""
    page = desktop_context.new_page()
    _open(page, "/ps/117")
    page.evaluate("() => { window.dispatchEvent(new Event('pagehide')); window.dispatchEvent(new Event('pageshow')); }")
    page.clock.run_for(3_000)
    assert _count(page, "ps", 117) == 1


def test_멈춘_기록과_더_읽은_횟수로_장을_다_읽으면_장_횟수로_올린다(desktop_context):
    """창세기 1장의 뒷부분을 먼저 읽고(이 기기의 더 읽은 횟수), 다시 열어 처음부터 그 앞까지 읽고 떠나면 장을 다 읽은 것이다. 멈춘
    기록이 맡을 앞부분도 더 읽은 횟수에 넣어 이 기기의 장 횟수를 1 올리고 멈춘 기록과 더 읽은 횟수를 지운다. 그래야 옛 버전에서도 다
    읽은 장으로 보인다(설계 §6 「올림」, PR 전 리뷰 2026-12-24)."""
    page = desktop_context.new_page()
    _open(page, "/gen/1")
    page.evaluate(ITEM_TO_TOP, 10)
    _settle(page)
    _read_at(page, 30)
    _go(page, "/gen/2")
    device = page.evaluate("() => window.syncStoreV2.getDeviceId()")
    assert _reading(page)["verses"][device]["gen"]["1"][2] == 10
    assert _count(page, "gen", 1) == 0

    _go(page, "/gen/1")
    page.clock.run_for(max(3, math.ceil(_lines_need(page, 0, 10) / 33)) * 1000)
    _go(page, "/gen/2")
    reading = _reading(page)
    assert _count(page, "gen", 1) == 1
    assert "verses" not in reading and "1" not in reading.get("partial", {}).get("gen", {}), reading


# 한 화면으로 잘못 보는 자리의 높이. 작은 화면: 상단 바 아래부터 화면 끝까지(화면 아래 막대를 넣는다).
# 큰 화면: 화면 위 끝부터 화면 아래의 막대(떠 있는 플레이어나 그 자리의 안내, ADR-100 §4) 위까지(상단 바를 넣는다).
WRONG_SCREEN = {
    "mobile": "() => innerHeight - window.appBars.barBottom()",
    "desktop": "() => window.appBars.bottomBarsTop()",
}


@pytest.mark.parametrize("layout", ["mobile", "desktop"])
def test_바에_가린_글은_보인_것이_아니다(request, layout):
    """상단 바와 화면 아래의 바(작은 화면의 탭 바와 오디오 바, 큰 화면의 떠 있는 플레이어)가 가린 글은 보인 것이 아니다(설계 §5
    「보이는 자리」). 바가 가린 자리까지 한 화면으로 보고 내리면, 그 자리의 글은 다음 화면에서 반대쪽 바 밑으로 들어가 한 번도
    보이지 않는다. 화면마다 보이는 줄을 다 읽을 만큼 머물러도 세지 않는다."""
    page = request.getfixturevalue(f"{layout}_context").new_page()
    _open(page, "/gen/1")
    if layout == "desktop":
        assert page.evaluate("() => window.appBars.bottomBarsTop() < innerHeight"), "the player covers the bottom"
    while True:
        page.clock.run_for(_dwell_ms(page, 30))
        if not page.evaluate(SCROLL_BY, page.evaluate(WRONG_SCREEN[layout])):
            break
    assert _count(page, "gen", 1) == 0


def test_절_선택_바는_화면_아래의_막대가_아니다(mobile_context):
    """3.0의 절 선택 바는 고른 절 가까이에 뜨는 바라 화면 아래의 막대가 아니다(ADR-096 §7, bars.js `BOTTOM_BARS`). 그래서 선택
    모드에서도 보이는 자리의 아래 끝은 탭 독과 오디오 바의 위 그대로다. 2.x의 선택 바는 화면 아래에 떠서 그 뒤의 글을 보인 것으로
    세지 않았다(사용자 결정 2026-12-07). 이 시험은 그 바가 화면 아래에 있다고 보아 `release/3.0`에서 늘 실패했다(이슈 #1063)."""
    page = mobile_context.new_page()
    _open(page, "/gen/1")
    _settle(page)
    before = page.evaluate("() => window.appBars.bottomBarsTop()")
    page.evaluate("() => enterVerseSelectMode('gen', 1)")
    page.wait_for_selector("#verse-select-bar:not([hidden])")
    _settle(page)
    bar = page.evaluate("() => document.getElementById('verse-select-bar').getBoundingClientRect().toJSON()")
    assert bar["top"] < page.evaluate("() => innerHeight / 2"), bar
    assert abs(page.evaluate("() => window.appBars.bottomBarsTop()") - before) < 2, "선택 바가 보이는 자리의 아래 끝을 올리지 않는다"


@pytest.mark.parametrize("font", [16, 24])
def test_절_선택_모드에서도_장의_끝_절은_막대_위로_올라온다(browser, font):
    """선택 바와 칩에 가린 글은 보인 것이 아니므로(위 시험), 장의 끝까지 내렸을 때 마지막 절이 막대 위에 온전히 올라와야 그 절을 읽은
    것으로 셀 수 있다. 선택 모드의 `#app`에는 탭 바의 아래 여백(--tabbar-reserve)이 없고, 장 뒤의 내용이 그 자리를 채운다. 칩은 글자
    크기를 따라 커지므로 가장 작은 크기와 가장 큰 크기에서 본다(2026-12-07 Chromium에서 3-4px 남았다)."""
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE + f"try {{ localStorage.setItem('bible-font-size', '{font}'); }} catch(_) {{}}")
    page = ctx.new_page()
    _open(page, "/gen/1")
    page.evaluate("() => enterVerseSelectMode('gen', 1)")
    page.wait_for_selector("#verse-select-bar:not([hidden])")
    page.wait_for_function("() => document.getAnimations().length === 0")   # 선택 바가 10px 아래에서 올라오는 동안은 재지 않는다
    room = page.evaluate("""() => {
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
      const verses = document.querySelectorAll("#app .verse[data-vkey]");
      return window.appBars.bottomBarsTop() - verses[verses.length - 1].getBoundingClientRect().bottom;
    }""")
    ctx.close()
    assert room >= 0, (font, room)


def test_다_들었다는_알림은_지금_장의_이번_방문에만_센다(desktop_context):
    """오디오가 끝까지 들었다고 알리면(`chapterHeard`, 작업 5가 부른다) 화면으로 읽기를 기다리지 않고 센다. 장을 떠났거나,
    다른 장이거나, 이 방문에서 이미 셌으면 세지 않는다(ADR-069 §1 「한 번 열어 둔 동안에는 한 번까지」)."""
    heard = "([b, c]) => window.readingProgress.chapterHeard(b, c)"
    page = desktop_context.new_page()
    _open(page, "/ps/117")
    page.evaluate("(p) => navigate(p)", "/old_testament")
    page.wait_for_function("() => location.pathname === '/old_testament' && !!document.querySelector('#app .book-list')")
    assert page.evaluate(heard, ["ps", 117]) is False   # 성서 목록으로 떠났다
    assert _count(page, "ps", 117) == 0

    _go(page, "/ps/117")
    assert page.evaluate(heard, ["ps", 116]) is False   # 다른 장
    assert page.evaluate(heard, ["ps", 117]) is True
    assert _count(page, "ps", 117) == 1
    assert page.evaluate(heard, ["ps", 117]) is False   # 이 방문에서 이미 셌다
    page.clock.run_for(20_000)   # 화면으로 다 읽어도 더 세지 않는다
    assert _count(page, "ps", 117) == 1


def test_전례시편은_시편으로_세고_송가와_머리말은_세지_않는다(desktop_context):
    """통독은 73권의 장을 읽는 일이다. 전례시편은 장 파일의 대조표로 시편의 단위로 바꿔 세고(ADR-078 §5) 멈춘 곳을 쓰지 않는다.
    송가와 집회서 머리말은 열어 두어도 기록하지 않는다(ADR-069 §1)."""
    page = desktop_context.new_page()
    _open(page, "/lps/117")
    page.clock.run_for(20_000)
    page.evaluate("(p) => navigate(p)", "/cant/1")
    page.wait_for_function("() => location.pathname === '/cant/1' && !!document.querySelector('#app .verse[data-vkey]')")
    after_lps = _reading(page)
    assert _count(page, "ps", 117) == 1
    assert "lps" not in json.dumps(after_lps) and "partial" not in after_lps
    page.clock.run_for(20_000)
    page.evaluate("(p) => navigate(p)", "/sir/prologue")
    page.wait_for_function("() => location.pathname === '/sir/prologue' && !!document.querySelector('#app a[href=\"/sir/1\"]')")
    page.clock.run_for(20_000)
    page.evaluate("(p) => navigate(p)", "/")
    assert _reading(page) == after_lps


def test_화면이_가려진_동안은_세지_않는다(desktop_context):
    """다른 탭이나 앱으로 옮겨 화면이 가려진 동안은 시간을 더하지 않는다(ADR-069 §1)."""
    page = desktop_context.new_page()
    _open(page, "/ps/117")
    page.evaluate(HIDE)
    page.clock.run_for(20_000)
    assert _count(page, "ps", 117) == 0
    page.evaluate(SHOW)
    page.clock.run_for(2_000)
    assert _count(page, "ps", 117) == 0
    page.clock.run_for(1_000)
    assert _count(page, "ps", 117) == 1


def _seed_reading(browser, reading, **ctx_options):
    """읽기 기록을 넣은 채 시작하는 문맥. 비우기와 넣기는 한 스크립트로 잇는다(conftest 설명).
    `ctx_options`는 `new_context`에 그대로 넘긴다(작은 화면의 크기와 UA). 문서에는 북마크와 설정 칸도 둔다. 앱이 저장하는
    문서처럼 두지 않으면 북마크를 저장할 때 저장소가 그 문서를 읽지 못해 빈 문서로 새로 쓰고, 읽기 기록이 사라진다."""
    ctx = browser.new_context(**ctx_options)
    doc = json.dumps({"schemaVersion": 2, "bookmarks": {"items": {}, "tombstones": {}}, "settings": {}, "reading": reading})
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
          return Math.abs(v.getBoundingClientRect().top - window.appBars.barBottom());
        }""")
        assert offset < 40, offset
        assert page.locator("#app .verse.highlight, #app .verse.verse-highlight").count() == 0
    finally:
        ctx.close()


def test_기록이_있는_책은_마지막에_읽은_책이어도_읽던_위치로_간다(browser):
    """마지막에 읽은 곳(이어 읽기)으로 가는 것은 읽은 기록이 없는 책뿐이다. 기록이 있으면 검색으로 다른 장을 열었어도 읽던 위치로
    간다(ADR-069 §4)."""
    ctx = _seed_reading(browser, {"counts": {"dev": {"gen": [1, 1, 0]}}, "partial": {"gen": {"3": {"r": 0, "n": 4, "v": 7}}}})
    ctx.add_init_script("localStorage.setItem('bible-last-read', JSON.stringify({bookId: 'gen', chapter: 30, verse: 5}));")
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/old_testament")
        page.wait_for_selector(".book-list")
        assert page.locator(".book-list a[data-book-id='gen']").get_attribute("href") == "/gen/3?at=7"
    finally:
        ctx.close()


def test_같은_읽기_기록을_받으면_성서_목록을_다시_그리지_않는다(browser):
    """동기화 병합이 같은 기록을 키 차례만 바꿔 저장하면 성서 목록을 다시 그리지 않는다. 기록이 바뀌면 다시 그려 책의 링크가 따른다
    (ADR-069 §4)."""
    ctx = _seed_reading(browser, {"counts": {"dev": {"gen": [1, 1, 0]}}, "partial": {"gen": {"3": {"r": 0, "n": 4, "v": 7}}}})
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/old_testament")
        page.wait_for_selector(".book-list")
        page.evaluate("() => { document.querySelector('.book-list').dataset.drawn = 'first'; }")
        page.evaluate("""() => window.syncStoreV2.saveReading(
          { partial: { gen: { 3: { v: 7, n: 4, r: 0 } } }, counts: { dev: { gen: [1, 1, 0] } } })""")
        assert page.evaluate("() => window.redrawIfSyncedSettingsChanged() === undefined")
        assert page.get_attribute(".book-list", "data-drawn") == "first"

        # 읽은 시각과 걸린 시간만 바뀐 기록은 책의 링크를 바꾸지 않으므로 다시 그리지 않는다(ADR-069 §2)
        page.evaluate("""() => window.syncStoreV2.saveReading({
          counts: { dev: { gen: [1, 1, 0] } }, partial: { gen: { 3: { r: 0, n: 4, v: 7, d: 95 } } }, log: [[1796461200, "gen", 1, 60]] })""")
        assert page.evaluate("() => window.redrawIfSyncedSettingsChanged() === undefined")
        assert page.get_attribute(".book-list", "data-drawn") == "first"

        page.evaluate("() => window.syncStoreV2.saveReading({ counts: { dev: { gen: [1, 1, 1] } } })")
        page.evaluate("() => window.redrawIfSyncedSettingsChanged()")
        page.wait_for_function("() => document.querySelector(\".book-list a[data-book-id='gen']\").getAttribute('href') === '/gen/4'")
    finally:
        ctx.close()


def test_장을_떠나며_저장한_읽던_자리로는_성서_목록을_다시_그리지_않는다(desktop_context):
    """장을 읽다 저장을 기다리는 읽던 자리는 장을 떠날 때 저장된다. 그 자리는 이어서 그린 성서 목록에 이미 있으므로, 다음 병합에서
    목록을 다시 그리지 않는다(ADR-069 §4)."""
    page = desktop_context.new_page()
    _open(page, "/gen/1")
    page.clock.run_for(10_000)   # 첫 화면의 절을 다 읽었다. 읽던 자리는 0.5초 뒤에 저장된다
    page.evaluate("() => navigate('/old_testament')")
    page.wait_for_selector(".book-list")
    assert "gen" in _reading(page).get("partial", {}), _reading(page)
    assert page.evaluate("() => window.redrawIfSyncedSettingsChanged() === undefined")


def test_없는_절의_at은_장의_처음을_보인다(desktop_context):
    """그 장에 없는 절(`?at=999`)은 오류 화면 없이 장의 맨 위를 보인다(ADR-069 §4)."""
    page = desktop_context.new_page()
    page.goto(f"{BASE}/gen/3?at=999")
    page.wait_for_selector("article.chapter-text .verse", timeout=5_000)
    page.wait_for_timeout(500)
    assert page.evaluate("() => scrollY") == 0
    assert page.locator(".error, .load-error").count() == 0
    assert page.locator("article.chapter-text").count() == 1
    # 보인 것은 장의 맨 위라 없는 절을 읽던 절로 저장하지 않는다(코드 리뷰 2026-12-04)
    assert page.evaluate("() => JSON.parse(localStorage.getItem('bible-last-read'))") == {
        "bookId": "gen", "chapter": 3, "verse": None}


# 업데이트로 다시 불러온 화면(ADR-067 §4). 기록을 지우는 `CLEAR_APP_STORAGE` 없이 연다. 설치 안내를 막는다. 장 주소로 열면 장의 맨
# 위라(ADR-090 §4) 이어읽기가 기억한 절은 `?at=` 말고는 장을 여는 자리를 정하지 않는다.
_KEEP_STORAGE = ("try { localStorage.setItem('bible-install-nudge', JSON.stringify({ visits: 0, nextShow: 9999, neverShow: true }));"
                 " } catch (_) {}")
# 가려진 채 다시 불러온 화면: 그리기가 멈춰 `requestAnimationFrame`이 실행되지 않고 스크롤 사건도 오지 않는다
_HIDDEN_AFTER_RELOAD = """
try {
    if (sessionStorage.getItem('__hidden_reload')) {
        window.requestAnimationFrame = function() { return 0; };
        window.addEventListener('scroll', function(e) { e.stopImmediatePropagation(); }, true);
    }
} catch (_) {}
"""
_LAST_READ = "() => JSON.parse(localStorage.getItem('bible-last-read') || 'null')"


def _read_past_at_then_update(browser, hidden):
    """성서 목록이 가리키는 주소(`/ps/119?at=7`)로 장을 열고 1500px까지 읽은 뒤 업데이트로 다시 불러온다. 다시 부르기 전에
    이어읽기가 기억한 위치를 돌려준다."""
    ctx = browser.new_context(**_MOBILE)
    ctx.add_init_script(_KEEP_STORAGE + _HIDDEN_AFTER_RELOAD)
    page = ctx.new_page()
    page.goto(f"{BASE}/ps/119?at=7")
    page.wait_for_selector("article.chapter-text .verse")
    page.wait_for_function("() => document.fonts.status === 'loaded'")
    page.wait_for_timeout(300)   # `?at=`의 절로 옮기기가 끝나기를 기다린다
    page.evaluate("() => window.scrollTo({ top: 1500, behavior: 'instant' })")
    page.wait_for_function("() => (JSON.parse(localStorage.getItem('bible-last-read') || 'null') || {}).verse > 7")
    before = page.evaluate(_LAST_READ)
    with page.expect_navigation():
        page.evaluate("""(hidden) => {
            if (hidden) sessionStorage.setItem('__hidden_reload', '1');
            window.tabHistory.saveForUpdate();
            location.reload();
        }""", hidden)
    return ctx, page, before


def test_가려진_채_업데이트로_다시_열면_at이_아니라_읽던_절을_남긴다(browser):
    """성서 목록에서 연 장의 주소에는 `?at=`이 남는다. 그 장을 읽다 가려진 채 업데이트로 다시 불러오면 이어읽기가 기억한 절이
    그대로다. 되살린 스크롤이 그 절의 자리이고, 가려진 화면에는 스크롤 사건이 오지 않아 절을 다시 적지 않는다(ADR-067 §4)."""
    ctx, page, before = _read_past_at_then_update(browser, hidden=True)
    try:
        page.wait_for_function("() => window.tabHistory.shownPath() === '/ps/119?at=7' && Math.abs(scrollY - 1500) <= 50",
                               polling=100)
        page.wait_for_timeout(800)   # 스크롤을 따라 절을 적는 처리(0.5초 뒤)가 실행됐다면 지났을 시간
        assert page.evaluate(_LAST_READ) == before
    finally:
        ctx.close()


def test_뒤로_가기로_돌아온_장은_at의_절이_아니라_떠날_때의_스크롤이다(mobile_context):
    """`?at=`으로 연 장을 읽다 다음 장으로 갔다가 뒤로 가면 떠날 때의 스크롤로 돌아온다. 주소에 남은 `?at=`의 절로 옮기면 되살린
    스크롤을 덮는다(ADR-031, ADR-069 §4)."""
    page = mobile_context.new_page()
    page.goto(f"{BASE}/ps/119?at=7")
    page.wait_for_selector("article.chapter-text .verse")
    page.wait_for_function("() => document.fonts.status === 'loaded'")
    page.wait_for_timeout(300)   # `?at=`의 절로 옮기기가 끝나기를 기다린다
    page.evaluate("() => window.scrollTo({ top: 1500, behavior: 'instant' })")
    page.evaluate("() => navigate('/ps/120')")
    page.wait_for_function("() => window.tabHistory.shownPath() === '/ps/120'")
    page.go_back()
    page.wait_for_function("() => window.tabHistory.shownPath() === '/ps/119?at=7'")
    page.wait_for_timeout(1_000)   # 두 프레임 뒤의 절 옮기기가 지날 시간
    assert abs(page.evaluate("() => scrollY") - 1500) <= 50


def test_업데이트로_다시_연_화면은_at의_절로_옮기지_않는다(browser):
    """보이는 채 다시 불러와도 화면은 업데이트 전의 스크롤이다. `?at=`의 절로 옮기는 처리가 되살린 스크롤을 덮지 않고, 그래서
    스크롤을 따라 적는 절도 읽던 절이다(ADR-067 §4)."""
    ctx, page, before = _read_past_at_then_update(browser, hidden=False)
    try:
        page.wait_for_selector("article.chapter-text .verse")
        page.wait_for_function("() => window.tabHistory.shownPath() === '/ps/119?at=7'")
        page.wait_for_timeout(1_000)   # 두 프레임 뒤의 절 옮기기와 스크롤을 따라 절을 적는 처리(0.5초 뒤)가 지날 시간
        assert abs(page.evaluate("() => scrollY") - 1500) <= 50
        assert page.evaluate(_LAST_READ) == before
    finally:
        ctx.close()


# ── 「읽던 위치」 폴더(ADR-069 §5, 설계 §6) ──────────────────────────────────────────────────────────────────────────

# 창세기는 2장까지 읽고 3장을 7절까지 읽다 멈췄다. 시편은 150편을 모두 한 번, 오바디야(1장)는 두 번 읽었다. 토비트는 1장만
# 읽었다(외경이라 책 차례 설정에 따라 자리가 바뀐다)
_READING = {
    "counts": {"dev": {"gen": [1, 1, 0], "ps": [1] * 150, "obad": [2], "tob": [1]}},
    "partial": {"gen": {"3": {"r": 0, "n": 4, "v": 7}}},
}
# 저장된 북마크 둘(폴더 하나 포함). 직접 정렬에서는 북마크가 앞이고, 다른 정렬에서는 폴더가 앞이다
_SAVED = [
    {"type": "bookmark", "id": "bm-a", "bookId": "john", "chapter": 3, "label": "가나", "verseSpec": "all",
     "createdAt": 2000},
    {"type": "folder", "id": "f-1", "name": "하늘", "children": [], "expanded": False, "createdAt": 1000},
]
_SORTS = ["제목", "직접 정렬", "추가된 날짜", "최근에 본 날짜", "수정한 날짜"]
_MOBILE = {"viewport": MOBILE_VIEWPORT, "user_agent": IPHONE_UA}
DRAWER = "#bookmark-drawer-body"

# 목록(`sel`)의 맨 위 단계 항목: 저장된 항목은 id, 「읽던 위치」 폴더는 그 이름, 빈 목록 안내는 '빈 목록'
TOP_LEVEL = """(sel) => [...document.querySelector(sel).children].map((li) =>
  li.classList.contains('bm-reading-folder') ? li.querySelector(':scope > .bm-folder-row .bm-folder-name').textContent
  : li.classList.contains('empty-state') ? '빈 목록' : li.dataset.id)"""

# 폴더 안의 북마크 행: 책 이름, 위치 글, 링크 이름, 배지(글과 aria-hidden), 지금 화면 표시
READING_ROWS = """(sel) => [...document.querySelectorAll(sel + ' > .bm-reading-folder .bm-reading-bookmark')].map((li) => {
  const badge = li.querySelector('.bm-reading-badge');
  return {
    label: li.querySelector('.bm-bookmark-label').textContent,
    ref: li.querySelector('.bm-bookmark-ref').textContent,
    name: li.querySelector('.bm-bookmark-link').getAttribute('aria-label'),
    badge: badge && badge.textContent,
    badgeHidden: badge && badge.getAttribute('aria-hidden'),
    active: !!li.querySelector('.bm-bookmark-row.bm-active'),
  };
})"""

# 폴더 안에서 고치거나 옮기는 단추와 손잡이, 선택 원과 저장된 항목의 표시(data-id)를 센다. 북마크 행의 수도 낸다
LOCKED = """(sel) => {
  const f = document.querySelector(sel + ' > .bm-reading-folder');
  return {
    rows: f.querySelectorAll('.bm-reading-bookmark').length,
    ids: f.querySelectorAll('[data-id]').length + (f.hasAttribute('data-id') ? 1 : 0),
    controls: f.querySelectorAll('button, .bm-item-actions, .bm-swipe-action, .bm-drag-handle, .bm-select-circle').length,
  };
}"""

# 터치로 행을 옆으로 민다(test_bookmark_swipe.py와 같은 방법)
SWIPE = """([sel, dx]) => {
  const row = document.querySelector(sel);
  const r = row.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  const at = (x) => ({ clientX: x, clientY: cy, pointerId: 1, buttons: 1, bubbles: true, cancelable: true,
                       pointerType: 'touch', isPrimary: true });
  row.dispatchEvent(new PointerEvent('pointerdown', at(cx)));
  for (let i = 1; i <= 12; i++) row.dispatchEvent(new PointerEvent('pointermove', at(cx + dx * i / 12)));
  row.dispatchEvent(new PointerEvent('pointerup', at(cx + dx)));
}"""

# 마우스로 끌기: 손잡이(≡)를 잡고 조금 움직여 끌기를 시작한다(끌리는 행의 그림자가 생겼는지 돌려준다). 다음은 요소의 가운데로
# 옮겨 놓을 자리 표시의 수를 돌려주고, 마지막은 그 자리에서 놓는다. 놓은 뒤 브라우저가 보내는 클릭도 보낸다(앱이 그것을 삼킨다)
_POINTER = "(x, y) => ({ clientX: x, clientY: y, pointerId: 7, button: 0, buttons: 1, bubbles: true, cancelable: true, pointerType: 'mouse', isPrimary: true })"
DRAG_START = f"""(sel) => {{
  const at = {_POINTER};
  const h = document.querySelector(sel), r = h.getBoundingClientRect();
  const x = r.left + r.width / 2, y = r.top + r.height / 2;
  h.dispatchEvent(new PointerEvent('pointerdown', at(x, y)));
  document.dispatchEvent(new PointerEvent('pointermove', at(x, y + 20)));
  return !!document.querySelector('.bm-drag-ghost');
}}"""
DRAG_OVER = f"""(sel) => {{
  const at = {_POINTER};
  const r = document.querySelector(sel).getBoundingClientRect();
  document.dispatchEvent(new PointerEvent('pointermove', at(r.left + r.width / 2, r.top + r.height / 2)));
  return document.querySelectorAll('.drag-over-before, .drag-over-after, .drag-over-into').length;
}}"""
DRAG_DROP = f"""(sel) => {{
  const at = {_POINTER};
  const r = document.querySelector(sel).getBoundingClientRect();
  document.dispatchEvent(new PointerEvent('pointerup', at(r.left + r.width / 2, r.top + r.height / 2)));
  document.body.dispatchEvent(new MouseEvent('click', {{ bubbles: true, cancelable: true }}));
}}"""

# 내보내기가 만드는 JSON을 가로챈다. 내려받기 링크는 누르지 않는다(test_bookmark_export_import.py와 같은 방법)
CAPTURE_EXPORT = """() => {
  window.__exported = null;
  const OrigBlob = window.Blob;
  window.Blob = function (parts, options) {
    if (options && options.type === 'application/json') window.__exported = String(parts[0]);
    return new OrigBlob(parts, options);
  };
  const append = document.body.appendChild.bind(document.body);
  document.body.appendChild = (node) => {
    if (node && node.tagName === 'A' && node.download) node.click = () => {};
    return append(node);
  };
}"""


def _save_bookmarks(page, store):
    """저장된 북마크를 바꾸고 보이는 목록을 다시 그린다. 읽기 기록은 같은 문서에 그대로 남는다."""
    page.evaluate("(s) => window.syncStoreV2.saveBookmarks(s)", store)
    page.evaluate("() => window.rerenderActiveBookmarkTree()")


def _get_bookmarks(page):
    return page.evaluate("() => window.syncStoreV2.loadBookmarks()")


def _open_bookmarks_sheet(page):
    """작은 화면의 북마크 시트를 `/bookmarks` 주소로 연다. 성서 목록 위에 열린다(ADR-096 §6)."""
    page.goto(f"{BASE}/bookmarks")
    page.wait_for_selector("#bookmark-drawer:not([hidden])")
    page.wait_for_selector(DRAWER)


def _open_drawer_on_book_list(page):
    """큰 화면의 북마크 패널을 성서 목록 위에 연다. 장 화면이 아니라 읽기 추적이 돌지 않는다."""
    page.goto(f"{BASE}/old_testament")
    page.wait_for_selector(".book-list")
    page.evaluate("() => openBookmarkDrawer(null, null)")
    page.wait_for_selector("#bookmark-drawer:not([hidden])")


MORE = "#bookmark-drawer-actions .title-action-btn[aria-label='더 보기']"


def _pick_sort(page, name):
    """목록 머리의 「더 보기」 메뉴에서 정렬을 고른다(test_bookmark_sort.py와 같은 방법)."""
    page.locator(MORE).click()
    page.wait_for_selector(".title-action-menu:not([hidden])")
    page.get_by_role("menuitemradio", name=name, exact=True).click()
    page.wait_for_selector(".title-action-menu", state="hidden")


def _enter_select_mode(page):
    page.locator(MORE).click()
    page.wait_for_selector(".title-action-menu:not([hidden])")
    page.get_by_role("menuitem", name="선택", exact=True).click()
    page.wait_for_selector("#bm-select-bar:not([hidden])")


def test_읽던_위치_폴더는_정렬과_상관없이_맨_끝에_있다(browser):
    """정렬 다섯 가지 모두에서 목록의 마지막 맨 위 단계 항목이다. 폴더는 정렬을 거치지 않는다(ADR-069 §5,
    설계 §6). 저장된 북마크가 없으면 빈 목록 안내 아래에 있다."""
    ctx = _seed_reading(browser, _READING, **_MOBILE)
    page = ctx.new_page()
    try:
        _open_bookmarks_sheet(page)
        _save_bookmarks(page, _SAVED)
        for name in _SORTS:
            _pick_sort(page, name)
            saved = ["bm-a", "f-1"] if name == "직접 정렬" else ["f-1", "bm-a"]
            assert page.evaluate(TOP_LEVEL, DRAWER) == [*saved, "읽던 위치"], name

        _save_bookmarks(page, [])
        assert page.evaluate(TOP_LEVEL, DRAWER) == ["빈 목록", "읽던 위치"]
    finally:
        ctx.close()


def test_읽던_위치_폴더는_성서_차례로_책을_보이고_완독_배지를_단다(browser):
    """읽기 시작한 책마다 북마크 하나를 성서 차례로 보이고, 책 차례 설정(외경을 구약에 섞기)을 따른다. 행은 책 이름과 읽던 위치를
    보이고 완독한 책에는 배지(✓, 두 번부터 ✓N)를 단다. 배지는 스크린 리더가 읽지 않고, 링크 이름의 완독 횟수가 뜻을 전한다
    (ADR-069 §5). 누르면 성서 목록과 같은 곳으로 가고(PC의 패널은 열린 채다, ADR-097 §7), 그 화면에서 닫았다가 다시 열어도 폴더는 접혀 있으며 펼치면 그 행이 지금 화면으로
    표시된다. 처음에는 별도 섹션을 고른 사람이다(처음 값은 구약에 포함, ADR-092 §6)."""
    ctx = _seed_reading(browser, _READING)
    ctx.add_init_script("if (!sessionStorage.getItem('book-order-set')) { sessionStorage.setItem('book-order-set', '1'); localStorage.setItem('bible-book-order', 'canonical'); }")
    page = ctx.new_page()
    try:
        _open_drawer_on_book_list(page)
        folder = f"{DRAWER} > .bm-reading-folder"
        assert page.get_attribute(folder, "aria-expanded") == "false"
        page.click(f"{folder} > .bm-folder-row")
        assert page.get_attribute(folder, "aria-expanded") == "true"
        assert page.evaluate(READING_ROWS, DRAWER) == [
            {"label": "창세기", "ref": "3:7", "name": "창세기 3:7", "badge": None, "badgeHidden": None, "active": False},
            {"label": "시편", "ref": "1편", "name": "시편 1편, 완독 1회", "badge": "✓", "badgeHidden": "true",
             "active": False},
            {"label": "오바디야", "ref": "1장", "name": "오바디야 1장, 완독 2회", "badge": "✓2", "badgeHidden": "true",
             "active": False},
            {"label": "토비트", "ref": "2장", "name": "토비트 2장", "badge": None, "badgeHidden": None, "active": False},
        ]

        # 외경을 구약에 섞어 보이면(ADR-024 §1) 토비트가 성서 목록처럼 시편 앞에 온다. 주소는 성서 목록의 링크와 같다
        page.evaluate("() => { localStorage.setItem('bible-book-order', 'vulgate'); renderBookmarkTree(); }")
        hrefs = page.evaluate(
            "(sel) => [...document.querySelectorAll(sel + ' > .bm-reading-folder .bm-bookmark-link')].map((a) => a.getAttribute('href'))",
            DRAWER)
        assert hrefs == ["/gen/3?at=7", "/tob/2", "/ps/1", "/obad/1"]

        page.locator(f"{folder} .bm-bookmark-link", has_text="창세기").click()
        page.wait_for_selector("article.chapter-text .verse")
        assert page.locator("#bookmark-drawer:not([hidden])").count() == 1
        assert page.evaluate("() => location.pathname + location.search") == "/gen/3?at=7"

        # 그 장에서 다시 열면 앞서 펼쳤어도, 지금 화면이 안의 북마크여도 접혀 있다. 펼치면 그 책의 행이 지금 화면으로 표시된다
        page.locator("#bookmark-drawer-close").click()
        page.wait_for_selector("#bookmark-drawer", state="hidden")
        page.locator(".title-bookmark-btn").click()
        page.wait_for_selector("#bookmark-drawer:not([hidden])")
        assert page.get_attribute(folder, "aria-expanded") == "false"
        page.click(f"{folder} > .bm-folder-row")
        assert [r["active"] for r in page.evaluate(READING_ROWS, DRAWER)] == [True, False, False, False]
    finally:
        ctx.close()


def test_읽던_위치_폴더는_고치거나_지우거나_옮길_수_없다(browser):
    """폴더와 안의 북마크에는 수정과 삭제 단추, 끌기 손잡이, 선택 원, 모아 읽기 단추와 저장된 항목의 id가 없다. 밀어도 버튼이
    나오지 않고, 저장된 북마크를 이 폴더 위로 끌어 놓아도 저장된 목록이 그대로다. 저장 위치 목록, 옮기기 선택기, 내보내기
    파일에도 없다. 저장된 북마크가 아니라 읽기 기록에서 그리기 때문이다(ADR-069 §5)."""
    # 큰 화면: 패널(직접 정렬이라 저장된 행에는 끌기 손잡이가 있다)
    ctx = _seed_reading(browser, _READING)
    try:
        page = ctx.new_page()
        page.goto(f"{BASE}/gen/1")
        page.wait_for_selector("article.chapter-text .verse")
        page.evaluate("(s) => window.syncStoreV2.saveBookmarks(s)", _SAVED)
        page.locator(".title-bookmark-btn").click()
        page.wait_for_selector("#bookmark-drawer:not([hidden])")
        folder = f"{DRAWER} > .bm-reading-folder"
        page.click(f"{folder} > .bm-folder-row")
        assert page.evaluate(LOCKED, DRAWER) == {"rows": 4, "ids": 0, "controls": 0}

        before = _get_bookmarks(page)
        assert page.evaluate(DRAG_START, f"{DRAWER} li[data-id='bm-a'] .bm-drag-handle")
        assert page.evaluate(DRAG_OVER, f"{DRAWER} li[data-id='f-1'] > .bm-folder-row") == 1   # 저장된 폴더에는 놓을 자리가 생긴다
        assert page.evaluate(DRAG_OVER, f"{folder} > .bm-folder-row") == 0
        assert page.evaluate(DRAG_OVER, f"{folder} .bm-reading-bookmark .bm-bookmark-row") == 0
        page.evaluate(DRAG_DROP, f"{folder} .bm-reading-bookmark .bm-bookmark-row")
        assert _get_bookmarks(page) == before

        # 저장 창은 절 선택 바의 북마크 단추에서 연다
        page.evaluate("() => closeBookmarkDrawer()")
        page.wait_for_selector("#bookmark-drawer", state="hidden")
        page.evaluate("() => enterVerseSelectMode('gen', 1)")
        page.wait_for_selector("#verse-select-bar:not([hidden])")
        page.click("#v1")
        page.click("#verse-select-bookmark-btn")
        page.wait_for_selector("#bm-save-modal:not([hidden])")
        page.click("#bm-folder-combobox-btn")
        options = page.locator("#bm-save-modal .bm-folder-combobox-option").all_text_contents()
        assert any("하늘" in o for o in options), options
        assert not any("읽던 위치" in o for o in options), options
        page.keyboard.press("Escape")   # 열린 목록만 닫는다
        page.wait_for_selector("#bm-save-modal .bm-folder-combobox-list", state="hidden")
        page.keyboard.press("Escape")
        page.wait_for_selector("#bm-save-modal", state="hidden")

        page.evaluate(CAPTURE_EXPORT)
        page.locator(".title-bookmark-btn").click()
        page.wait_for_selector("#bookmark-drawer:not([hidden])")
        page.locator(MORE).click()
        page.wait_for_selector(".title-action-menu:not([hidden])")
        page.get_by_role("menuitem", name="내보내기", exact=True).click()
        exported = page.evaluate("() => window.__exported")
        assert "읽던 위치" not in exported
        assert [item["id"] for item in json.loads(exported)["bookmarks"]] == ["bm-a", "f-1"]
    finally:
        ctx.close()

    # 작은 화면: 북마크 시트(밀어서 버튼 보기와 선택 모드의 옮기기)
    ctx = _seed_reading(browser, _READING, **_MOBILE)
    try:
        page = ctx.new_page()
        _open_bookmarks_sheet(page)
        _save_bookmarks(page, _SAVED)
        folder = f"{DRAWER} > .bm-reading-folder"
        page.click(f"{folder} > .bm-folder-row")
        assert page.evaluate(LOCKED, DRAWER) == {"rows": 4, "ids": 0, "controls": 0}

        page.evaluate(SWIPE, [f"{DRAWER} li[data-id='bm-a'] > .bm-bookmark-row", -160])
        page.wait_for_selector(f"{DRAWER} li[data-id='bm-a'] > .bm-bookmark-row.bm-swiped")   # 저장된 행은 밀린다
        for row in (f"{folder} > .bm-folder-row", f"{folder} .bm-reading-bookmark .bm-bookmark-row"):
            for dx in (-160, 160):
                page.evaluate(SWIPE, [row, dx])
        page.wait_for_timeout(300)
        assert page.locator(f"{folder} .bm-swiped, {folder} .bm-swiping").count() == 0
        assert page.evaluate(
            "(sel) => [...document.querySelectorAll(sel + ' .bm-row-content')].every((c) => getComputedStyle(c).transform === 'none')",
            folder)

        _enter_select_mode(page)
        page.click(f"{DRAWER} li[data-id='bm-a'] > .bm-bookmark-row")
        page.click("#bm-select-move-btn")
        page.wait_for_selector("#bm-move-modal:not([hidden])")
        targets = page.locator("#bm-move-list .bm-move-item").all_text_contents()
        assert any("하늘" in t for t in targets), targets
        assert not any("읽던 위치" in t for t in targets), targets
    finally:
        ctx.close()


# 「읽던 위치」 폴더와 안의 링크마다 aria-disabled 값(없으면 None)
READING_DISABLED = """() => [...document.querySelectorAll('.bm-reading-folder, .bm-reading-folder .bm-bookmark-link')]
  .map((e) => e.getAttribute('aria-disabled'))"""


def test_선택_모드에서_읽던_위치_행은_아무것도_하지_않는다(browser):
    """선택 모드에서 폴더와 안의 북마크를 눌러도 다른 화면으로 가거나 선택되거나 펼침이 바뀌지 않고, 흐리게 보인다. 전체 선택의
    수에도 들지 않는다. 스크린 리더에도 비활성으로 알린다(폴더와 링크의 aria-disabled). 선택 모드 중에 목록을 다시 그려도
    그대로이고, 선택 모드를 끝내면 지운다(ADR-069 §5, WCAG 4.1.2)."""
    ctx = _seed_reading(browser, _READING, **_MOBILE)
    try:
        page = ctx.new_page()
        _open_bookmarks_sheet(page)
        _save_bookmarks(page, _SAVED)
        here = page.evaluate("() => location.pathname + location.search")
        folder = f"{DRAWER} > .bm-reading-folder"
        page.click(f"{folder} > .bm-folder-row")   # 펼쳐 둔다
        assert set(page.evaluate(READING_DISABLED)) == {None}
        _enter_select_mode(page)
        assert float(page.evaluate("(sel) => getComputedStyle(document.querySelector(sel)).opacity", folder)) < 1
        # 폴더 하나와 책 넷(창세기, 시편, 오바디야, 토비트)의 링크
        assert page.evaluate(READING_DISABLED) == ["true"] * 5

        # Playwright는 aria-disabled 안의 요소를 누를 수 없는 것으로 보고 기다린다. 손가락으로 누르듯 그대로 누른다
        page.locator(f"{folder} .bm-bookmark-link").first.click(force=True)
        page.click(f"{folder} > .bm-folder-row", force=True)
        page.wait_for_timeout(300)
        assert page.evaluate("() => location.pathname + location.search") == here
        assert page.locator("#bookmark-drawer").is_visible()
        assert page.get_attribute(folder, "aria-expanded") == "true"
        assert page.locator("#bm-select-count").inner_text() == "항목을 선택하세요"

        page.locator(".bm-select-allbtn").click()
        assert page.locator("#bm-select-count").inner_text() == "2개 선택됨"

        page.evaluate("() => window.rerenderActiveBookmarkTree()")   # 동기화 병합처럼 선택 모드 중에 다시 그린다
        assert page.evaluate(READING_DISABLED) == ["true"] * 5

        page.click("#bm-select-cancel-btn")
        page.wait_for_selector("#bm-select-bar", state="hidden")
        assert page.evaluate(READING_DISABLED) == [None] * 5
    finally:
        ctx.close()


def test_읽던_위치_폴더는_목록을_열_때마다_접혀_있다(browser):
    """펼치고 접은 상태는 목록을 보는 동안에는 다시 그려도(동기화 병합) 그대로다. 패널의 방향 키로 펼치고 접어도 같다. 기기에는
    남기지 않아, 패널을 닫고 다시 열거나 작은 화면에서 다른 화면에 다녀와 시트를 다시 열면 접혀 있다. 펼침을 기억하던 옛 키가 남은 기기에서도
    접혀 있고, 그 키는 지운다. 동기화 문서의 북마크에는 이 폴더가 없다(ADR-069 §5, 사용자 결정 2026-12-15)."""
    old_key = "() => localStorage.getItem('bible-reading-folder-expanded')"
    ctx = _seed_reading(browser, _READING)
    ctx.add_init_script("localStorage.setItem('bible-reading-folder-expanded', '1');")   # 2026-12-15 전에 펼쳐 둔 기기
    try:
        page = ctx.new_page()
        _open_drawer_on_book_list(page)
        _save_bookmarks(page, _SAVED)
        folder = f"{DRAWER} > .bm-reading-folder"

        def expanded():
            return page.get_attribute(folder, "aria-expanded")

        assert expanded() == "false"
        assert page.evaluate(old_key) is None
        page.click(f"{folder} > .bm-folder-row")
        assert expanded() == "true"
        page.evaluate("() => window.rerenderActiveBookmarkTree()")   # 동기화 병합처럼 목록을 보는 동안 다시 그린다
        assert expanded() == "true"

        page.focus(folder)
        page.keyboard.press("ArrowLeft")
        assert expanded() == "false"
        page.evaluate("() => window.rerenderActiveBookmarkTree()")
        assert expanded() == "false"
        page.focus(folder)
        page.keyboard.press("ArrowRight")
        assert expanded() == "true"

        page.evaluate("() => closeBookmarkDrawer()")
        page.wait_for_selector("#bookmark-drawer", state="hidden")
        page.evaluate("() => openBookmarkDrawer(null, null)")
        page.wait_for_selector("#bookmark-drawer:not([hidden])")
        assert expanded() == "false"
        assert page.evaluate(old_key) is None

        doc = page.evaluate("() => localStorage.getItem('bible-bookmarks-v2')")
        assert "읽던 위치" not in doc
        assert sorted(json.loads(doc)["bookmarks"]["items"]) == ["bm-a", "f-1"]
    finally:
        ctx.close()

    # 작은 화면: 시트를 닫고 다른 화면에 다녀와 앱 안에서 다시 열면 접혀 있다
    ctx = _seed_reading(browser, _READING, **_MOBILE)
    try:
        page = ctx.new_page()
        _open_bookmarks_sheet(page)
        folder = f"{DRAWER} > .bm-reading-folder"
        page.click(f"{folder} > .bm-folder-row")
        page.evaluate("() => window.rerenderActiveBookmarkTree()")
        assert page.get_attribute(folder, "aria-expanded") == "true"
        page.click("#bookmark-drawer-close")
        page.wait_for_selector("#bookmark-drawer", state="hidden")
        page.evaluate("() => navigate('/settings')")
        page.wait_for_selector(".book-list", state="detached")
        page.evaluate("() => navigate('/bookmarks')")
        page.wait_for_selector("#bookmark-drawer:not([hidden])")
        page.wait_for_selector(folder)
        assert page.get_attribute(folder, "aria-expanded") == "false"
    finally:
        ctx.close()


def test_선택_모드에서는_키보드로도_읽던_위치_폴더를_펼치거나_접지_않는다(browser):
    """선택 모드의 폴더는 눌러도 펼침이 바뀌지 않으므로, 패널의 방향 키와 Enter, 스페이스로도 바뀌지 않는다. 초점은 그대로 옮겨
    다닌다. 선택 모드를 끝내면 키로 다시 펼친다(ADR-069 §5, 코드 리뷰 2026-12-04)."""
    ctx = _seed_reading(browser, _READING)
    try:
        page = ctx.new_page()
        _open_drawer_on_book_list(page)
        _save_bookmarks(page, _SAVED)
        folder = f"{DRAWER} > .bm-reading-folder"

        page.evaluate("async () => (await import('/js/app/bookmark-select.js')).enterBookmarkSelectMode()")
        page.wait_for_selector("#bm-select-bar:not([hidden])")
        for key in ("Enter", " ", "ArrowRight"):
            page.focus(folder)
            page.keyboard.press(key)
            assert page.get_attribute(folder, "aria-expanded") == "false", key
        page.evaluate("async () => (await import('/js/app/bookmark-select.js')).exitBookmarkSelectMode()")
        page.focus(folder)
        page.keyboard.press("Enter")
        assert page.get_attribute(folder, "aria-expanded") == "true"
    finally:
        ctx.close()


def test_통독_축하는_열린_확인_창을_덮지_않고_닫힌_뒤에_뜬다(browser):
    """축하는 확인 창을 빌려 쓰므로, 동기화 병합이 다른 기기에서 마친 장을 받아 통독이 오를 때 지우기 확인 창이 열려 있으면 그 창의
    제목과 확인 동작을 바꾸지 않고 기다린다. 그 창을 닫으면 뜬다(코드 리뷰 2026-12-04)."""
    with open("data/books.json", encoding="utf-8") as f:
        books = [b for b in json.load(f) if b["division"] != "liturgical"]
    ctx = _seed_reading(browser, {"counts": {"dev": {b["id"]: [1] * b["chapter_count"] for b in books}}})
    page = ctx.new_page()
    try:
        _open(page, "/gen/1")
        page.evaluate("""async () => (await import('/js/app/bookmark-modals.js')).openConfirmModal({
            title: '북마크 2개를 삭제할까요?', message: '되돌릴 수 없습니다.', onConfirm: () => { window.__deleted = true; } })""")
        dialog = page.get_by_role("alertdialog")
        assert dialog.is_visible()
        page.evaluate("() => window.readingProgress.cheerIfDue()")   # 동기화 병합이 저장한 뒤 부른다
        assert dialog.get_by_role("heading").inner_text() == "북마크 2개를 삭제할까요?"
        assert page.locator("#bm-confirm-cancel").is_visible()
        assert _reading(page)["cheered"] == 1
        page.locator("#bm-confirm-ok").click()
        assert page.evaluate("() => window.__deleted") is True
        page.clock.run_for(100)
        assert dialog.is_visible()
        assert dialog.get_by_role("heading").inner_text() == "🎉 완독을 축하합니다!"
    finally:
        ctx.close()


def test_마지막_장을_읽으면_축하가_한_번_뜬다(browser):
    """73권을 모두 한 번 읽고 시편 117편만 남은 기록으로 117편을 3초 읽으면 통독 축하 대화상자가 뜬다. 단추는 확인 하나이고
    초점이 거기 있다. 닫고 다시 읽어도 `cheered`가 1이라 다시 뜨지 않는다(설계 §6)."""
    with open("data/books.json", encoding="utf-8") as f:
        books = [b for b in json.load(f) if b["division"] != "liturgical"]
    counts = {b["id"]: [1] * b["chapter_count"] for b in books}
    counts["ps"][116] = 0
    ctx = _seed_reading(browser, {"counts": {"dev": counts}})
    page = ctx.new_page()
    try:
        _open(page, "/ps/117")
        page.evaluate("() => { Math.random = () => 0.5; }")
        dialog = page.get_by_role("alertdialog")
        page.clock.run_for(2_000)
        assert not dialog.is_visible()
        page.clock.run_for(1_000)
        assert dialog.is_visible()
        assert dialog.get_by_role("heading").inner_text() == "🎉 완독을 축하합니다!"
        # 본문은 두 줄이다. 첫 문장은 고정이고, 둘째 문장은 목록에서 무작위로 고른 하나다(여기서는 아홉 문장의 다섯째로 고정했다.
        # 고르는 수가 전해지지 않으면 첫째 문장이 나오므로 첫째로 고정하지 않는다)
        assert page.locator("#bm-confirm-body").inner_text() == (
            "성서 73권, 1,328장을 모두 읽으셨습니다.\n두 절뿐인 시편 117편도 잊지 않으셨군요. 🎶")
        buttons = dialog.get_by_role("button")
        assert buttons.count() == 1 and buttons.first.inner_text() == "확인"
        page.clock.run_for(100)   # 첫 초점은 다음 프레임에 간다
        assert page.evaluate("() => document.activeElement.id") == "bm-confirm-ok"
        assert _reading(page)["cheered"] == 1
        # 마친 1회차의 완독 시각이 축하와 같은 저장에 들어간다(ADR-102 §4, 설계 reading-grid §5)
        assert _reading(page)["rounds"] == {"1": {"done": page.evaluate("() => Math.floor(Date.now() / 1000)")}}
        buttons.first.click()
        # 확인 창은 사라지는 움직임이 끝난 뒤에 숨는다(#1047). 움직임은 페이지의 가짜 시계가 아니라 실제 시간으로 흐르므로 누른 직후에는
        # 아직 보인다. 그것을 바로 본 이 검사가 늘 실패했다(이슈 #1063)
        dialog.wait_for(state="hidden", timeout=5_000)

        _go(page, "/ps/116")
        _go(page, "/ps/117")
        page.clock.run_for(10_000)
        assert not dialog.is_visible()
        assert _reading(page)["cheered"] == 1
    finally:
        ctx.close()


# ── 통독 회차의 완독 시각(ADR-102 §4, 설계 reading-grid §5 「쓰는 때」) ──

_PICTURE = "3f9c1a7e5b2d4c80"


def _all_read_once():
    with open("data/books.json", encoding="utf-8") as f:
        books = [b for b in json.load(f) if b["division"] != "liturgical"]
    return {"dev": {b["id"]: [1] * b["chapter_count"] for b in books}}


def test_통독을_마치면_그림을_받은_회차에_완독_시각이_축하와_함께_저장되고_그림_기록은_그대로다(browser):
    """그림을 받은 1회차를 동기화로 받은 기록으로 마치면, 축하를 띄우며 1회차에 이 기기의 시각으로 `done`을 적는다. 그림 기록의 필드는
    그대로 둔다. 다시 불러도 `done`은 바뀌지 않는다."""
    ctx = _seed_reading(browser, {"counts": _all_read_once(), "rounds": {"1": {"p": _PICTURE, "t": 100, "c": 1}}})
    page = ctx.new_page()
    try:
        _open(page, "/gen/1")
        page.evaluate("() => window.readingProgress.cheerIfDue()")   # 동기화 병합이 저장한 뒤 부른다
        now = page.evaluate("() => Math.floor(Date.now() / 1000)")
        reading = _reading(page)
        assert reading["cheered"] == 1
        assert reading["rounds"] == {"1": {"p": _PICTURE, "t": 100, "c": 1, "done": now}}
        assert page.get_by_role("alertdialog").get_by_role("heading").inner_text() == "🎉 완독을 축하합니다!"
        page.clock.run_for(5_000)
        page.evaluate("() => window.readingProgress.cheerIfDue()")
        assert _reading(page)["rounds"]["1"]["done"] == now
    finally:
        ctx.close()


def test_옛_버전이_마치고_축하한_회차에는_확인한_때의_시각을_적고_축하는_다시_띄우지_않는다(browser):
    """옛 버전 기기가 그림을 받은 1회차를 마치고 축하해 `cheered`가 이미 1이면, 축하를 띄우지 않고 1회차에 확인한 때의 시각만 적는다
    (설계 reading-grid §5 「쓰는 때」 셋째 줄, 경우 5-1)."""
    ctx = _seed_reading(browser, {"counts": _all_read_once(), "cheered": 1, "rounds": {"1": {"p": _PICTURE, "t": 100}}})
    page = ctx.new_page()
    try:
        _open(page, "/gen/1")
        page.evaluate("() => window.readingProgress.cheerIfDue()")
        now = page.evaluate("() => Math.floor(Date.now() / 1000)")
        assert _reading(page)["rounds"] == {"1": {"p": _PICTURE, "t": 100, "done": now}}
        assert _reading(page)["cheered"] == 1
        page.clock.run_for(100)
        assert not page.get_by_role("alertdialog").is_visible()
    finally:
        ctx.close()


def test_기기_시계가_1970년_전이면_완독_시각을_적지_않고_올리기도_요청하지_않는다(browser):
    """적을 시각이 없으면 회차 기록을 그대로 두고 따로 저장하지 않는다. 저장하고 올리기를 요청하면, 동기화가 끝날 때마다
    `cheerIfDue`를 다시 불러 같은 기록을 끝없이 올린다(PR 전 리뷰 2026-12-25)."""
    ctx = _seed_reading(browser, {"counts": _all_read_once(), "cheered": 1, "rounds": {"1": {"p": _PICTURE, "t": 100}}})
    page = ctx.new_page()
    try:
        _open(page, "/gen/1")
        page.evaluate("""() => {
            window.__reasons = [];
            window.driveSync = { ...window.driveSync, scheduleUpload: (r) => window.__reasons.push(r) };
            Date.now = () => -5000;
            window.readingProgress.cheerIfDue();
        }""")
        assert _reading(page)["rounds"] == {"1": {"p": _PICTURE, "t": 100}}
        assert page.evaluate("() => window.__reasons") == []
    finally:
        ctx.close()


def test_이_기능_전에_마친_회차에는_완독_시각을_지어내지_않는다(browser):
    """`cheered`가 이미 통독 횟수와 같고 회차 기록이 없는 옛 형식의 기록은 그대로 둔다. `rounds`를 만들지 않는다(설계 reading-grid §5)."""
    ctx = _seed_reading(browser, {"counts": _all_read_once(), "cheered": 1})
    page = ctx.new_page()
    try:
        _open(page, "/gen/1")
        page.evaluate("() => window.readingProgress.cheerIfDue()")
        assert "rounds" not in _reading(page)
        assert _reading(page)["cheered"] == 1
    finally:
        ctx.close()


# ── 글자 수 규칙의 속도 시험(ADR-078 §2, 설계 §11) ──
# 사용자가 정한 유일한 검증이다(사용자 결정 2026-12-11): 실제 장을 초당 11, 22, 30, 36, 50음절에 해당하는 속도로 읽어 넘긴다. 화면마다
# 그 화면에 보이는 줄의 음절을 그 속도로 읽는 시간만큼 머물고, 그 화면에서 보이지 않던 첫 줄이 맨 위에 오게 넘긴다(줄마다 한 화면에서만
# 보인다). 추적기는 1초마다 재므로 머무는 시간은 1초 단위다. 33보다 느린 속도는 올려서(그 속도의 사람보다 오래 머물지 않는다), 빠른
# 속도는 내려서(그 속도의 사람보다 오래 머물지 않는다) 정한다. 그래서 33보다 느리면 모든 줄을 읽어 장을 세고, 빠르면 화면마다 아래쪽
# 줄이 빠진다. 폭 320px, 390px, 데스크톱과 글자 크기 둘에서 같은 결과여야 한다.

SPEED_CHAPTER = "1sam/17"   # 58절, 3,000음절의 산문(절마다 문단 하나라 줄 하나가 단위 하나다). 큰 화면에서도 화면이 여럿 나온다
SLOW_SPEEDS = (11, 22, 30)
FAST_SPEEDS = (36, 50)
SPEED_LAYOUTS = {
    "320": {"viewport": {"width": 320, "height": 568}, "user_agent": IPHONE_UA},
    "390": {"viewport": MOBILE_VIEWPORT, "user_agent": IPHONE_UA},
    "desktop": {},
}

# 지금 보이는 줄의 차례(추적기가 재는 줄 가운데).
SEEN_INDEXES = """() => {
  const rp = window.readingProgress, top = window.appBars.barBottom(), bottom = window.appBars.bottomBarsTop();
  return [...document.querySelectorAll('#app .verse[data-vkey]')].filter((e) => e.getClientRects().length > 0)
    .map((e, i) => { const b = e.getBoundingClientRect(); return rp.isSeen(b.top, b.bottom, top, bottom) ? i : -1; })
    .filter((i) => i >= 0);
}"""


def _page_through(page, speed, lines):
    """화면마다 머물며 끝까지 넘기고, 화면마다 (맨 위에 두려던 줄, 보인 줄의 차례)를 돌려준다. 장의 끝에서는 맨 위에 두려던 줄까지
    올라가지 못해 앞 화면의 줄이 다시 보인다."""
    screens = []
    start = 0
    while start < lines:
        page.evaluate(ITEM_TO_TOP, start)
        _settle(page)
        seen = page.evaluate(SEEN_INDEXES)
        syllables = page.evaluate(SEEN_SYLLABLES)
        secs = math.ceil(syllables / speed) if speed < 33 else math.floor(syllables / speed)
        least = 3 if not screens else 1   # 방문의 처음 3초
        page.clock.run_for(max(secs, least) * 1000)
        screens.append((start, seen, secs >= least))
        nxt = max(seen) + 1
        if nxt <= start:
            break
        start = nxt
    return screens


@pytest.mark.parametrize("font", [16, 24])
@pytest.mark.parametrize("layout", list(SPEED_LAYOUTS))
def test_초당_33음절보다_느리면_다_읽고_빠르면_화면마다_아래쪽이_빠진다(browser, layout, font):
    n_units = _units(SPEED_CHAPTER.replace("/", "-"))
    book, ch = SPEED_CHAPTER.split("/")
    ctx = browser.new_context(**SPEED_LAYOUTS[layout])
    # 오디오 북을 끈다: 작은 화면의 오디오 바는 스크롤에 따라 접혔다 펴지며(tabbar.js, 다음 프레임에 정한다) 보이는 자리를 바꾸고, 큰
    # 화면의 떠 있는 플레이어도 화면 아래를 가린다. 시험이 센 화면의 줄과 추적기가 잰 줄이 같아야 속도를 비교할 수 있다
    ctx.add_init_script(CLEAR_APP_STORAGE + f"try {{ localStorage.setItem('bible-font-size', '{font}'); "
                        f"localStorage.setItem('bible-audio-show', '0'); }} catch(_) {{}}")
    page = ctx.new_page()
    try:
        _open(page, f"/{SPEED_CHAPTER}")
        lines = len(page.evaluate(VREFS))
        assert lines == n_units, "산문의 장이라 줄 하나가 단위 하나다"
        for speed in SLOW_SPEEDS + FAST_SPEEDS:
            _go(page, f"/{book}/{int(ch) + 1}")
            page.evaluate("() => window.syncStoreV2.saveReading({})")
            _go(page, f"/{SPEED_CHAPTER}")
            screens = _page_through(page, speed, lines)
            counted = _count(page, book, int(ch))
            _go(page, f"/{book}/{int(ch) + 1}")   # 떠나면 읽은 단위를 적는다
            read = [c >= 1 for c in page.evaluate(
                "([b, c, n]) => window.readingProgress.unitReadCounts(window.syncStoreV2.loadReading(), b, c, n)",
                [book, int(ch), n_units])]
            if speed < 33:
                assert counted == 1 and all(read), (speed, screens, read)
                continue
            assert counted == 0 and not all(read), (speed, screens, read)
            assert len(screens) >= 2 and read[0], (speed, screens)
            # 화면마다 읽은 줄은 그 화면의 앞에서부터 이어지고, 그 뒤의 줄은 모두 빠졌다. 장의 끝에서 더 넘기지 못한 화면은 앞 화면의
            # 줄을 다시 보여 그 줄을 더 읽게 하므로, 그런 화면과 그 화면이 다시 보인 화면은 빼고 본다. 3초를 채우려고 더 머문 첫 화면도 뺀다
            later = [set().union(*[set(x[1]) for x in screens[j + 1:]]) for j in range(len(screens))]
            whole = [seen for j, (start, seen, exact) in enumerate(screens)
                     if exact and min(seen) >= start and not later[j] & set(seen)]
            assert whole, screens
            for seen in whole:
                got = [read[i] for i in seen]
                k = got.index(False) if False in got else len(got)
                assert not any(got[k:]), (speed, seen, got)
                assert k < len(got), (speed, seen, got, "이 화면은 다 읽혔다")
    finally:
        ctx.close()


# ── 단위 번호(ADR-078 §1, 설계 §4) ──
# 반절(`part`), 병합 절(`range_end`), 그리스어 추가 본문(`lxx_only`), 다른 번호를 가진 절(`alt_ref`), 옮겨 실린 절(`chapter_ref`)이 저마다
# 한 단위다. 옮겨 실린 절은 실린 파일의 장에 속한다(욥 27장 안의 24:18-24, 이사 40장 안의 41:6-7 등 12개).

UNIT_CHAPTERS = ["job-27", "isa-40", "1chr-6", "prov-5", "hos-14", "isa-7", "judg-17", "ps-22", "rom-1", "dan-3", "esth-4"]

# 줄마다 단위 번호: data-vkey의 "/" 앞이 그 장의 verseInstanceKeys의 몇째인지(추적기와 같은 계산).
LINE_UNITS = """(verses) => {
  const keys = window.verseInstanceKeys(verses);
  return [...document.querySelectorAll('#app .verse[data-vkey]')].filter((e) => e.getClientRects().length > 0).map((e) => {
    const k = e.getAttribute('data-vkey'); return keys.indexOf(k.slice(0, k.indexOf('/')));
  });
}"""


def _verses(name):
    with open(f"data/bible/{name}.json", encoding="utf-8") as f:
        return json.load(f)["verses"]


def test_장_화면의_모든_줄이_그_장의_단위에_속하고_모든_단위에_줄이_있다(desktop_context):
    page = desktop_context.new_page()
    page.clock.install(time=T0)
    for name in UNIT_CHAPTERS:
        verses = _verses(name)
        book, ch = name.rsplit("-", 1)
        page.goto(f"{BASE}/{book}/{ch}")
        page.wait_for_selector("#app .verse[data-vkey]")
        units = page.evaluate(LINE_UNITS, verses)
        assert -1 not in units, name
        assert sorted(set(units)) == list(range(len(verses))), name
        assert units == sorted(units), f"{name}: 줄은 단위의 차례로 그려진다"
        for i, v in enumerate(verses):
            if v.get("part") or v.get("chapter_ref") is not None or v.get("range_end") or v.get("lxx_only") or v.get("alt_ref") is not None:
                assert i in units, (name, i, v.get("number"))
    # 반절은 저마다 한 단위다. 이사 7장은 8절과 9절이 쪼개져 8ㄱ, 9ㄱ, 8ㄴ, 9ㄴ의 차례로 실려 있고, 단위 번호는 그 배열의 차례다
    isa7 = _verses("isa-7")
    assert [(isa7[i]["number"], isa7[i]["part"]) for i in range(7, 11)] == [(8, "a"), (9, "a"), (8, "b"), (9, "b")]


def _lines_need(page, a, b):
    """a번째부터 b번째 앞까지 줄의 한글 음절 수의 합."""
    return page.evaluate("""([a, b]) => [...document.querySelectorAll('#app .verse[data-vkey]')]
      .filter((e) => e.getClientRects().length > 0).slice(a, b)
      .reduce((s, e) => s + window.readingProgress.lineNeed(e.textContent), 0)""", [a, b])


def _read_from_line(page, verses, unit, last_unit):
    """`unit`의 첫 줄을 맨 위에 두고 `last_unit`의 마지막 줄까지 읽을 만큼(3초 이상) 머문다."""
    units = page.evaluate(LINE_UNITS, verses)
    first = units.index(unit)
    page.evaluate(ITEM_TO_TOP, first)
    _settle(page)
    page.clock.run_for(max(3, math.ceil(_lines_need(page, first, len(units) - units[::-1].index(last_unit)) / 33)) * 1000)


def test_옮겨_실린_절만_읽으면_실린_장의_그_단위가_읽힌다(desktop_context):
    """이사야 40장에는 41장의 6-7절이 19절 뒤에 옮겨 실려 있다(`chapter_ref` 41). 그 두 절을 맨 위에 두고 읽으면 40장의 그 단위(배열의
    차례 19, 20)가 이 기기의 더 읽은 횟수로 적히고, 41장의 기록은 생기지 않는다. 사용자가 물은 경우다: 한 절이 통째로 다른 장에 실린
    경우."""
    verses = _verses("isa-40")
    assert [(i, v["number"], v.get("chapter_ref")) for i, v in enumerate(verses) if v.get("chapter_ref")] == [(19, 6, 41), (20, 7, 41)]
    page = desktop_context.new_page()
    _open(page, "/isa/40")
    _read_from_line(page, verses, 19, 20)
    _go(page, "/isa/41")
    reading = _reading(page)
    counts = page.evaluate("([n]) => window.readingProgress.unitReadCounts(window.syncStoreV2.loadReading(), 'isa', 40, n)", [len(verses)])
    assert counts[19] == 1 and counts[20] == 1, counts
    assert not any(counts[:19]), counts
    device = page.evaluate("() => window.syncStoreV2.getDeviceId()")
    assert list(reading["verses"][device]["isa"]) == ["40"]
    assert "partial" not in reading


def test_쪼개져_옮겨진_반절은_저마다_그_차례의_단위다(desktop_context):
    """이사야 7장은 8절과 9절이 반절로 쪼개져 8ㄱ, 9ㄱ, 8ㄴ, 9ㄴ의 차례로 실려 있다. 네 반절은 배열의 차례 7-10의 단위이고, 그 줄을
    읽으면 그 단위들이 읽힌다. 8절의 두 반절은 떨어져 있어도 저마다 한 단위다. 사용자가 물은 경우다: 절이 쪼개져 자리가 옮겨진 경우."""
    verses = _verses("isa-7")
    page = desktop_context.new_page()
    _open(page, "/isa/7")
    units = page.evaluate(LINE_UNITS, verses)
    vrefs = page.evaluate(VREFS)
    # 반절의 줄은 `data-vref`가 「8a」로 시작한다(운문의 줄마다 글자를 더 붙인다)
    assert [vrefs[units.index(u)][:2] for u in range(7, 11)] == ["8a", "9a", "8b", "9b"]
    _read_from_line(page, verses, 7, 10)
    _go(page, "/isa/8")
    counts = page.evaluate("([n]) => window.readingProgress.unitReadCounts(window.syncStoreV2.loadReading(), 'isa', 7, n)", [len(verses)])
    assert counts[7:11] == [1, 1, 1, 1], counts
    assert not any(counts[:7]), counts
    (entry,) = _read_log(page)
    assert entry[5].startswith("7-") and entry[6] == len(verses), entry


def test_옮겨_실린_절로_끝나는_장은_그_절까지_읽어야_센다(desktop_context):
    """욥기 27장의 마지막 일곱 단위(23-29)는 24장의 18-24절이다(`chapter_ref` 24). 그 앞까지 읽은 멈춘 기록으로 다시 열어 그 일곱 절을
    읽으면 27장을 센다. 건의 구간은 27장의 단위 번호 23-29이고 24장에는 아무것도 적지 않는다."""
    verses = _verses("job-27")
    moved = [i for i, v in enumerate(verses) if v.get("chapter_ref") == 24]
    assert moved == list(range(23, 30)) and len(verses) == 30
    page = desktop_context.new_page()
    _open(page, "/job/27")
    units = page.evaluate(LINE_UNITS, verses)
    first = units.index(23)
    vrefs = page.evaluate(VREFS)
    page.evaluate("""([n, v]) => { const s = window.syncStoreV2, r = s.loadReading();
      window.readingProgress.setPartial(r, 'job', 27, n, v, 0, 23, 30); s.saveReading(r); }""",
        [first, int("".join(ch for ch in vrefs[first - 1] if ch.isdigit()))])
    _go(page, "/job/28")
    _go(page, "/job/27")
    page.evaluate(ITEM_TO_TOP, first)   # 운문이라 일곱 절이 열일곱 줄이다. 그 첫 줄부터 화면마다 읽는다
    _read_at(page, 30)
    assert _count(page, "job", 27) == 1
    assert _count(page, "job", 24) == 0
    (entry,) = _read_log(page)
    assert entry[1:3] == ["job", 27] and entry[4:] == [0, "23-29", 30], entry
