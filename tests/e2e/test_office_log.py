"""E2E: 그날의 전례독서를 그날 끝까지 읽으면 읽기 기록의 `offices`에 그날의 글자를 적는다(ADR-103 §2, §3, 설계 office-days-week-line §5).

판정의 대상은 그 탭의 그날 시편과 독서의 줄이다(`data-office-target`). 생략할 수 있는 절과 시편, 예식문의 다른 글, 초대 시편과 송가는
대상이 아니다. 대상 줄을 모두 읽으면(장 화면과 같은 빠르기 규칙, 초당 33음절) 화면의 날짜가 그 화면을 연 때의 기기 날짜와 같을 때만
적는다. 같은 날짜와 탭이면 다시 그려도(「또는」의 칩) 읽은 줄을 이어 간다. 화면에는 아무것도 보이지 않는다.
시험은 페이지의 시계를 멈춘 채 열고(`page.clock`) `run_for`로 돌린 만큼만 시간이 흐른다.

Covers:
  - 아침기도(독서만)를 끝까지 읽으면 그날 `m`을 저장하고 동기화를 요청한다(`office`). 화면과 애널리틱스 기록은 그대로다
  - 빨리 넘기면 저장하지 않는다
  - 생략할 수 있는 시편과 절은 읽지 않아도 저장한다
  - 예식문의 저녁기도는 그날의 시편과 독서만 읽고 기도문과 송가를 넘겨도 저장한다
  - 어제와 내일의 화면은 끝까지 읽어도 저장하지 않는다
  - 23시 55분에 연 오늘의 밤기도를 자정 뒤에 끝내면 그날에 저장한다. 자정 뒤에 같은 화면이 저절로 다시 그려져도 그날이다
  - 성 토요일 낮의 감사성찬례 독서를 다 읽으면 `e`를 저장한다
  - 밤기도와 낮기도는 고른 시편과 성서소구를 읽으면 `c`, `d`를 저장하고, 시므온송가는 넘겨도 된다. 성서소구를 읽지 않으면 저장하지 않는다
  - 「또는」의 칩을 눌러 다시 그려도 앞에서 읽은 독서를 기억해, 새로 고른 시편만 읽으면 저장한다
  - 받지 못한 장이 있는 탭은 다 읽어도 저장하지 않는다
  - 전날 열어 둔 화면은 가려졌거나 기기가 잠들었다가(측정이 30분 넘게 멈춤) 다음 날 마저 읽어도 저장하지 않는다
"""

import datetime
import math
import re

import pytest

BASE = "http://localhost:8080"

LINES = "#app :is(.verse[data-vkey], .rite-line, .rite-rubric, .lect-collect-text)"
SEEN_SYLLABLES = """(sel) => {
  const rp = window.readingProgress, top = window.appBars.barBottom(), bottom = window.appBars.bottomBarsTop();
  return [...document.querySelectorAll(sel)].filter((e) => {
    const b = e.getBoundingClientRect();
    return e.getClientRects().length > 0 && rp.isSeen(b.top, b.bottom, top, bottom);
  }).reduce((sum, e) => sum + rp.lineNeed(e.textContent), 0);
}"""
SCREEN_STEP = "() => Math.floor((window.appBars.bottomBarsTop() - window.appBars.barBottom()) * 0.8)"
SCROLL_BY = "(dy) => { const y = scrollY; window.scrollBy({ top: dy, behavior: 'instant' }); return scrollY !== y; }"
RECORD_UPLOADS = """() => {
  window.__uploads = [];
  const ds = window.driveSync;
  if (ds && !ds.__recorded) {
    const orig = ds.scheduleUpload;
    ds.scheduleUpload = (why) => { window.__uploads.push(why); return orig?.call(ds, why); };
    ds.__recorded = true;
  }
}"""


@pytest.fixture(params=["desktop", "mobile"])
def any_context(request):
    """큰 화면과 작은 화면(탭 바와 날짜 줄이 글을 가린다)."""
    return request.getfixturevalue(f"{request.param}_context")


def _settle(page):
    page.wait_for_function("() => document.getAnimations().every((a) => a.playState !== 'running')", polling=50)


def _wait_tracked(page):
    page.wait_for_function(
        "() => document.querySelector('#app .verse[data-vkey]') && window.readingProgress.lectionaryVisit()",
        timeout=20_000,
    )
    _settle(page)


def _open(page, path, at):
    """시계를 `at`(ISO 시각)에 멈춘 채 연다. 추적기가 시작한 뒤에 돌아온다."""
    t0 = datetime.datetime.fromisoformat(at)
    page.clock.install(time=t0)
    page.clock.pause_at(t0 + datetime.timedelta(seconds=1))
    page.goto(BASE + path)
    _wait_tracked(page)
    page.evaluate(RECORD_UPLOADS)


def _hide(page, sel):
    """읽지 않고 넘긴 줄: 보이지 않게 해 시간을 받지 못하게 한다. 앱의 CSP가 <style> 넣기를 막으므로 요소의 style로 숨긴다."""
    n = page.evaluate("""(sel) => {
      const els = [...document.querySelectorAll(sel)];
      for (const e of els) e.style.setProperty('display', 'none', 'important');
      return els.length;
    }""", sel)
    assert n > 0, sel
    _settle(page)


def _read_at(page, speed, sel=LINES):
    """화면마다 보이는 음절을 초당 `speed`음절로 읽을 시간만큼(1초 단위, 첫 화면은 3초 이상) 머물고 한 화면을 내린다."""
    first = True
    while True:
        syl = page.evaluate(SEEN_SYLLABLES, sel)
        secs = math.ceil(syl / speed) if speed < 33 else math.floor(syl / speed)
        page.clock.run_for(max(secs, 3 if first else 1) * 1000)
        first = False
        if not page.evaluate(SCROLL_BY, page.evaluate(SCREEN_STEP)):
            page.clock.run_for(2_000)
            return
        _settle(page)


def _offices(page):
    return page.evaluate("() => window.syncStoreV2.loadReading().offices || {}")


def _targets(page):
    """판정의 대상 줄(생략할 수 있는 줄 제외)의 수."""
    return page.evaluate("""() => window.readingProgress.lectionaryVisit().lines
      .filter((e) => e.closest('[data-office-target]') && !e.closest('.lect-optional, [data-optional-psalm]')).length""")


def test_아침기도를_끝까지_읽으면_그날_m을_저장하고_화면은_그대로다(any_context):
    page = any_context.new_page()
    _open(page, "/lectionary/2026-12-24?office=morning", "2026-12-24T09:00:00")
    assert _targets(page) > 20
    html = page.evaluate("() => document.querySelector('#app').innerHTML")
    layer = page.evaluate("() => (window.dataLayer || []).length")
    _read_at(page, 22)
    assert _offices(page) == {"2026-12-24": "m"}
    assert "office" in page.evaluate("() => window.__uploads")
    # 판정은 화면에 아무것도 보이지 않고, 애널리틱스 기록을 더하지 않는다(설계 §10, §12)
    assert page.evaluate("() => document.querySelector('#app').innerHTML") == html
    # 첫 그리기의 page_view는 시계가 흐른 뒤에 들어올 수 있다. 그 밖의 이벤트는 없어야 한다
    added = page.evaluate("""(n) => (window.dataLayer || []).slice(n).map((a) => [...a].slice(0, 2).map(String))""", layer)
    assert [a for a in added if a[0] == "event" and a[1] != "page_view"] == [], added
    # 같은 방문에서 더 머물러도 다시 저장하지 않는다
    page.evaluate(RECORD_UPLOADS)
    page.clock.run_for(5_000)
    assert "office" not in page.evaluate("() => window.__uploads")


def test_빨리_넘기면_저장하지_않는다(desktop_context):
    page = desktop_context.new_page()
    _open(page, "/lectionary/2026-12-24?office=morning", "2026-12-24T09:00:00")
    _read_at(page, 50)
    assert _offices(page) == {}


def test_생략할_수_있는_시편과_절은_읽지_않아도_저장한다(desktop_context):
    page = desktop_context.new_page()
    # 대림3주 수요일 저녁기도의 시편 49, [53]: 53편은 생략할 수 있다
    _open(page, "/lectionary/2026-12-16?office=evening", "2026-12-16T18:00:00")
    assert page.evaluate("() => document.querySelectorAll('#app [data-optional-psalm]').length") == 1
    _hide(page, "#app [data-optional-psalm], #app [data-office-target] .lect-optional")
    _read_at(page, 22)
    assert _offices(page) == {"2026-12-16": "v"}


def test_생략할_수_있는_절을_대상에서_뺀다(desktop_context):
    page = desktop_context.new_page()
    # 대림1주 토요일 아침기도의 시편 21:1-7(8-13): 8-13절은 생략할 수 있다
    _open(page, "/lectionary/2026-12-05?office=morning", "2026-12-05T08:00:00")
    optional = page.evaluate("() => document.querySelectorAll('#app [data-office-target] .lect-optional').length")
    assert optional > 0
    _hide(page, "#app [data-office-target] .lect-optional")
    _read_at(page, 22)
    assert _offices(page) == {"2026-12-05": "m"}


def test_예식문의_저녁기도는_시편과_독서만_읽어도_저장한다(desktop_context):
    page = desktop_context.new_page()
    _open(page, "/lectionary/2026-12-23?office=evening&rite=1", "2026-12-23T18:00:00")
    # 기도문, 지시문, 본기도, 송가와 초대 시편을 넘긴다
    _hide(page, """#app .rite-line:not([data-office-target]), #app .rite-rubric, #app .lect-collect-text,
      #app section.lect-reading:not([data-office-target])""")
    _read_at(page, 22)
    assert _offices(page) == {"2026-12-23": "v"}


def test_어제와_내일의_화면은_끝까지_읽어도_저장하지_않는다(desktop_context):
    page = desktop_context.new_page()
    _open(page, "/lectionary/2026-12-23?office=morning", "2026-12-24T09:00:00")
    _read_at(page, 22)
    page.evaluate("() => navigate('/lectionary/2026-12-25?office=morning')")
    _wait_tracked(page)
    _read_at(page, 22)
    assert _offices(page) == {}


def test_23시_55분에_연_밤기도를_자정_뒤에_끝내면_그날에_저장한다(desktop_context):
    page = desktop_context.new_page()
    # 날짜가 없는 주소: 화면의 날짜는 연 때의 기기 날짜다
    _open(page, "/lectionary?office=compline", "2026-12-24T23:55:00")
    _read_at(page, 4)   # 천천히 읽어 자정을 넘긴다
    assert page.evaluate("() => new Date().getDate()") == 25
    assert _offices(page) == {"2026-12-24": "c"}


def test_성_토요일_낮의_감사성찬례_독서를_다_읽으면_e를_저장한다(desktop_context):
    page = desktop_context.new_page()
    _open(page, "/lectionary/2027-03-27", "2027-03-27T10:00:00")
    assert page.get_by_text("성 토요일은 감사성찬례를 드리지 않습니다.").count() >= 1
    _read_at(page, 22)
    assert _offices(page) == {"2027-03-27": "e"}


def test_밤기도는_고른_시편과_성서소구를_읽으면_저장하고_시므온송가는_넘겨도_된다(desktop_context):
    page = desktop_context.new_page()
    _open(page, "/lectionary/2026-12-24?office=compline", "2026-12-24T21:30:00")
    lesson = page.evaluate("() => document.querySelectorAll('#app .rite-line[data-office-target=\"lesson\"]').length")
    assert lesson >= 1
    # 시므온송가(대상이 아닌 송가 칸)와 대상 밖의 글을 넘긴다
    _hide(page, """#app .rite-line:not([data-office-target]), #app .rite-rubric, #app .lect-collect-text,
      #app section.lect-reading:not([data-office-target])""")
    _read_at(page, 22)
    assert _offices(page) == {"2026-12-24": "c"}


def test_성서소구를_읽지_않으면_저장하지_않는다(desktop_context):
    page = desktop_context.new_page()
    _open(page, "/lectionary/2026-12-24?office=midday", "2026-12-24T12:00:00")
    _hide(page, "#app .rite-line[data-office-target='lesson']")
    _read_at(page, 22)
    assert _offices(page) == {}


def test_낮기도를_끝까지_읽으면_d를_저장한다(desktop_context):
    page = desktop_context.new_page()
    _open(page, "/lectionary/2026-12-24?office=midday", "2026-12-24T12:00:00")
    _read_at(page, 22)
    assert _offices(page) == {"2026-12-24": "d"}


def test_또는의_칩으로_다시_그려도_읽은_독서를_기억한다(desktop_context):
    page = desktop_context.new_page()
    # 부활 주일 저녁기도: 복음은 루가 24:13-35 또는 요한 20:19-23
    _open(page, "/lectionary/2027-03-28?office=evening", "2027-03-28T18:00:00")
    # 복음은 넘기고 시편과 다른 독서만 읽는다: 아직 저장하지 않는다(칩은 칸 안에 있어 남긴다)
    _hide(page, "#app section.lect-reading[data-office-target='gospel'] article")
    _read_at(page, 22)
    assert _offices(page) == {}
    # 칩으로 요한 복음을 고른다(다시 그린다). 앞의 칸은 기억하므로 새 복음만 읽으면 된다
    page.locator("#app section[data-office-target='gospel'] a.lect-collect-num", has_text=re.compile("요한")).first.click()
    page.wait_for_function("() => !!document.querySelector('#app section[data-office-target=\"gospel\"] article[data-chapter=\"20\"]')")
    _wait_tracked(page)
    _hide(page, "#app section.lect-reading[data-office-target]:not([data-office-target='gospel']) article")
    page.evaluate("() => window.scrollTo({ top: 0, behavior: 'instant' })")
    _settle(page)
    _read_at(page, 22)
    assert _offices(page) == {"2027-03-28": "v"}


def test_받지_못한_장이_있는_탭은_저장하지_않는다(desktop_context):
    page = desktop_context.new_page()
    page.route(re.compile(r"/data/bible/rev-22\.json"), lambda route: route.abort())
    _open(page, "/lectionary/2026-12-24?office=morning", "2026-12-24T09:00:00")
    assert page.evaluate("() => !!document.querySelector('#app .lect-missing')")
    _read_at(page, 22)
    assert _offices(page) == {}


def test_자정_직전에_연_화면이_자정_뒤에_저절로_다시_그려져도_그날에_저장한다(desktop_context):
    page = desktop_context.new_page()
    _open(page, "/lectionary/2026-12-24?office=compline", "2026-12-24T23:59:57")
    page.clock.run_for(4_000)   # 자정을 넘긴다
    assert page.evaluate("() => new Date().getDate()") == 25
    # 동기화로 받은 설정처럼 같은 화면을 곧바로 다시 그린다(사용자가 하지 않은 다시 그리기)
    first = page.evaluate("() => window.readingProgress.lectionaryVisit().id")
    page.evaluate("() => window.route({ keepNonBlocking: true })")
    page.wait_for_function("(id) => (window.readingProgress.lectionaryVisit()?.id ?? id) !== id", arg=first)
    _wait_tracked(page)
    assert page.evaluate("() => window.readingProgress.lectionaryVisit().openedDay") == "2026-12-24"
    page.evaluate("() => window.scrollTo({ top: 0, behavior: 'instant' })")
    _read_at(page, 22)
    assert _offices(page) == {"2026-12-24": "c"}


HIDE = """() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  document.dispatchEvent(new Event('visibilitychange'));
}"""
SHOW = """() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' });
  document.dispatchEvent(new Event('visibilitychange'));
}"""


def test_읽는_중에_앱이_가려졌다_다시_보여도_앞에서_읽은_줄을_이어_간다(desktop_context):
    page = desktop_context.new_page()
    _open(page, "/lectionary/2026-12-24?office=morning", "2026-12-24T09:00:00")
    # 화면 절반쯤까지 읽는다
    height = page.evaluate("() => document.documentElement.scrollHeight")
    while page.evaluate("() => scrollY + innerHeight") < height / 2:
        syl = page.evaluate(SEEN_SYLLABLES, LINES)
        page.clock.run_for(max(math.ceil(syl / 22), 3) * 1000)
        page.evaluate(SCROLL_BY, page.evaluate(SCREEN_STEP))
        _settle(page)
    first = page.evaluate("() => window.readingProgress.lectionaryVisit().id")
    # 가려지면 ADR-078의 방문이 끝나고, 다시 보이면 새 방문이 처음부터 잰다(줄마다 읽었는지가 모두 거짓)
    page.evaluate(HIDE)
    page.evaluate(SHOW)
    page.clock.run_for(1_000)
    v = page.evaluate("() => { const v = window.readingProgress.lectionaryVisit(); return [v.id, v.read.filter(Boolean).length]; }")
    assert v[0] == first
    assert _offices(page) == {}
    # 남은 아래쪽만 읽어도 기억한 위쪽과 합쳐 저장한다
    _read_at(page, 22)
    assert _offices(page) == {"2026-12-24": "m"}


def test_전날_미리_끝까지_읽은_화면은_그날_다시_열어도_처음부터_읽어야_저장한다(desktop_context):
    page = desktop_context.new_page()
    _open(page, "/lectionary/2026-12-24?office=morning", "2026-12-23T21:00:00")
    _read_at(page, 22)
    assert _offices(page) == {}
    # 다음 날 아침에 같은 화면을 다시 연다: 전날 읽은 줄로 곧바로 저장하지 않는다
    page.clock.set_system_time(datetime.datetime.fromisoformat("2026-12-24T09:00:00"))
    page.evaluate("() => navigate('/')")
    page.wait_for_function("() => location.pathname === '/'")
    page.clock.run_for(6_000)   # 곧바로 다시 그린 화면(5초 안)이 아니다
    page.evaluate("() => navigate('/lectionary/2026-12-24?office=morning')")
    _wait_tracked(page)
    assert page.evaluate("() => window.readingProgress.lectionaryVisit().openedDay") == "2026-12-24"
    page.clock.run_for(3_000)
    assert _offices(page) == {}
    page.evaluate("() => window.scrollTo({ top: 0, behavior: 'instant' })")
    _settle(page)
    _read_at(page, 22)
    assert _offices(page) == {"2026-12-24": "m"}


def test_전날_열어_둔_화면을_다음_날_돌아와_마저_읽어도_전날로_적지_않는다(desktop_context):
    page = desktop_context.new_page()
    _open(page, "/lectionary/2026-12-24?office=evening", "2026-12-24T21:00:00")
    page.evaluate(HIDE)
    page.clock.set_system_time(datetime.datetime.fromisoformat("2026-12-25T08:00:00"))
    page.evaluate(SHOW)
    assert page.evaluate("() => window.readingProgress.lectionaryVisit().openedDay") == "2026-12-25"
    _read_at(page, 22)
    assert _offices(page) == {}


def test_화면이_보이는_채_기기가_잠들었다_다음_날_깨어나_마저_읽어도_전날로_적지_않는다(desktop_context):
    page = desktop_context.new_page()
    _open(page, "/lectionary/2026-12-24?office=evening", "2026-12-24T21:00:00")
    page.clock.run_for(3_000)
    # 노트북을 덮은 것처럼 가려짐 이벤트 없이 측정만 멈췄다가 다음 날 아침에 이어진다
    page.clock.set_system_time(datetime.datetime.fromisoformat("2026-12-25T08:00:00"))
    page.clock.run_for(1_000)
    assert page.evaluate("() => window.readingProgress.lectionaryVisit().openedDay") == "2026-12-25"
    _read_at(page, 22)
    assert _offices(page) == {}


def test_전날_끝까지_읽은_내일의_화면을_가려_둔_채_그날_아침에_돌아와_다시_읽으면_저장한다(desktop_context):
    page = desktop_context.new_page()
    _open(page, "/lectionary/2026-12-24?office=morning", "2026-12-23T21:00:00")
    _read_at(page, 22)
    assert _offices(page) == {}
    # 전날 판정을 마친 방문도 가려진 동안 날이 바뀌어 화면을 연 날이 오늘이 되면 새로 판정한다
    page.evaluate(HIDE)
    page.clock.set_system_time(datetime.datetime.fromisoformat("2026-12-24T07:00:00"))
    page.evaluate(SHOW)
    assert page.evaluate("() => window.readingProgress.lectionaryVisit().openedDay") == "2026-12-24"
    page.clock.run_for(3_000)
    assert _offices(page) == {}
    page.evaluate("() => window.scrollTo({ top: 0, behavior: 'instant' })")
    _settle(page)
    _read_at(page, 22)
    assert _offices(page) == {"2026-12-24": "m"}


def test_전날_끝까지_읽은_내일의_화면에서_기기가_잠들었다_그날_아침에_깨어나도_다시_읽어야_저장한다(desktop_context):
    page = desktop_context.new_page()
    _open(page, "/lectionary/2026-12-24?office=morning", "2026-12-23T21:00:00")
    _read_at(page, 22)
    assert _offices(page) == {}
    # 가려짐 이벤트 없이 측정만 멈췄다가 그날 아침에 이어진다: 잠들기 전에 읽은 줄로 곧바로 저장하지 않는다
    page.clock.set_system_time(datetime.datetime.fromisoformat("2026-12-24T07:00:00"))
    page.clock.run_for(3_000)
    assert page.evaluate("() => window.readingProgress.lectionaryVisit().openedDay") == "2026-12-24"
    assert _offices(page) == {}
    page.evaluate("() => window.scrollTo({ top: 0, behavior: 'instant' })")
    _settle(page)
    _read_at(page, 22)
    assert _offices(page) == {"2026-12-24": "m"}


def test_자정을_넘겨_읽다가_화면이_30분_넘게_꺼져도_그날의_밤기도로_이어_간다(desktop_context):
    page = desktop_context.new_page()
    _open(page, "/lectionary/2026-12-24?office=compline", "2026-12-24T23:58:00")
    page.clock.run_for(3 * 60_000)   # 보이는 채 자정을 넘긴다
    page.evaluate(HIDE)
    # 날은 가려지기 전에 바뀌었다. 30분 넘게 가려져도 화면을 연 날은 그대로다
    page.clock.set_system_time(datetime.datetime.fromisoformat("2026-12-25T00:45:00"))
    page.evaluate(SHOW)
    assert page.evaluate("() => window.readingProgress.lectionaryVisit().openedDay") == "2026-12-24"
    page.evaluate("() => window.scrollTo({ top: 0, behavior: 'instant' })")
    _settle(page)
    _read_at(page, 22)
    assert _offices(page) == {"2026-12-24": "c"}


def test_자정_둘레에_화면이_잠깐_꺼져도_그날의_밤기도로_이어_간다(desktop_context):
    page = desktop_context.new_page()
    _open(page, "/lectionary/2026-12-24?office=compline", "2026-12-24T23:58:00")
    page.evaluate(HIDE)
    page.clock.run_for(5 * 60_000)   # 가려진 채 자정을 넘긴다(5분)
    page.evaluate(SHOW)
    assert page.evaluate("() => new Date().getDate()") == 25
    assert page.evaluate("() => window.readingProgress.lectionaryVisit().openedDay") == "2026-12-24"
    _read_at(page, 22)
    assert _offices(page) == {"2026-12-24": "c"}


def test_전날_연_내일의_화면을_자정_뒤에_곧바로_다시_열면_그날_연_화면이다(desktop_context):
    page = desktop_context.new_page()
    _open(page, "/lectionary/2026-12-25?office=morning", "2026-12-24T23:59:58")
    page.evaluate("() => navigate('/')")
    page.wait_for_function("() => location.pathname === '/'")
    page.clock.run_for(3_000)   # 자정을 넘긴다. 5초 안에 같은 화면으로 돌아온다
    page.evaluate("() => navigate('/lectionary/2026-12-25?office=morning')")
    _wait_tracked(page)
    assert page.evaluate("() => window.readingProgress.lectionaryVisit().openedDay") == "2026-12-25"
    _read_at(page, 22)
    assert _offices(page) == {"2026-12-25": "m"}


# ── 5시 전의 밤기도는 전날의 것(이슈 #1187) ──


def test_5시_전에_연_전날의_밤기도는_전날에_저장한다(desktop_context):
    page = desktop_context.new_page()
    _open(page, "/lectionary/2026-12-24?office=compline", "2026-12-25T01:06:00")
    assert page.evaluate("() => window.readingProgress.lectionaryVisit().openedDay") == "2026-12-24"
    _read_at(page, 22)
    assert _offices(page) == {"2026-12-24": "c"}


def test_5시_전에_연_오늘의_밤기도는_아직_오지_않은_밤이라_저장하지_않는다(desktop_context):
    page = desktop_context.new_page()
    _open(page, "/lectionary/2026-12-25?office=compline", "2026-12-25T01:06:00")
    _read_at(page, 22)
    assert _offices(page) == {}


def test_5시_전에_연_아침기도는_새_날에_저장한다(desktop_context):
    page = desktop_context.new_page()
    _open(page, "/lectionary/2026-12-25?office=morning", "2026-12-25T00:30:00")
    assert page.evaluate("() => window.readingProgress.lectionaryVisit().openedDay") == "2026-12-25"
    _read_at(page, 22)
    assert _offices(page) == {"2026-12-25": "m"}


def test_4시_59분에_연_전날의_밤기도를_5시_뒤에_끝내도_전날에_저장한다(desktop_context):
    page = desktop_context.new_page()
    _open(page, "/lectionary/2026-12-24?office=compline", "2026-12-25T04:59:00")
    page.clock.run_for(2 * 60_000)   # 5시를 넘긴다
    _read_at(page, 22)
    assert _offices(page) == {"2026-12-24": "c"}


def test_자정_전에_연_밤기도를_자정_뒤에_다시_열어_끝내도_전날에_저장한다(desktop_context):
    page = desktop_context.new_page()
    _open(page, "/lectionary/2026-12-24?office=compline", "2026-12-24T23:58:00")
    page.evaluate("() => navigate('/')")
    page.wait_for_function("() => location.pathname === '/'")
    page.clock.set_system_time(datetime.datetime.fromisoformat("2026-12-25T00:05:00"))
    page.evaluate("() => navigate('/lectionary/2026-12-24?office=compline')")
    _wait_tracked(page)
    assert page.evaluate("() => window.readingProgress.lectionaryVisit().openedDay") == "2026-12-24"
    _read_at(page, 22)
    assert _offices(page) == {"2026-12-24": "c"}


def test_가려진_밤기도를_5시가_지나_다시_켜면_전날로_적지_않는다(desktop_context):
    page = desktop_context.new_page()
    _open(page, "/lectionary/2026-12-24?office=compline", "2026-12-24T23:58:00")
    page.evaluate(HIDE)
    page.clock.set_system_time(datetime.datetime.fromisoformat("2026-12-25T05:30:00"))
    page.evaluate(SHOW)
    assert page.evaluate("() => window.readingProgress.lectionaryVisit().openedDay") == "2026-12-25"
    page.evaluate("() => window.scrollTo({ top: 0, behavior: 'instant' })")
    _settle(page)
    _read_at(page, 22)
    assert _offices(page) == {}


def test_자정_전에_연_날짜_없는_밤기도를_자정_뒤에_다시_그려도_전날의_밤기도이고_전날에_저장한다(desktop_context):
    """21시부터 홈의 단추가 만드는 날짜 없는 밤기도의 주소를 0시부터 5시 전에 다시 그려도(다른 탭에 다녀옴, 새로 고침) 전날의 밤기도다(ADR-074 §1)."""
    page = desktop_context.new_page()
    _open(page, "/lectionary?office=compline", "2026-12-24T23:50:00")
    assert page.evaluate("() => location.pathname + location.search") == "/lectionary?office=compline"
    page.clock.set_system_time(datetime.datetime.fromisoformat("2026-12-25T00:10:00"))
    page.reload()
    page.wait_for_function("() => location.pathname === '/lectionary/2026-12-24'", timeout=20_000)
    _wait_tracked(page)
    assert page.evaluate("() => location.search") == "?office=compline"
    assert page.evaluate("() => window.readingProgress.lectionaryVisit().openedDay") == "2026-12-24"
    _read_at(page, 22)
    assert _offices(page) == {"2026-12-24": "c"}

