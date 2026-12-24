"""E2E: 전례독서 화면과 전례시편의 장 화면에서 읽은 성서 본문을 센다(ADR-078 §5, 설계 verse-reading-progress §8, §9, 3단계 계획).

장 화면과 같은 규칙이다. 1초마다 흐른 시간 × 33음절을 그 화면의 글 줄(독서 칸의 줄, 예식문의 줄, 지시문, 본기도) 가운데 보이는 줄에
문서의 차례로 나눠 주고, 단위로 세는 것은 독서 칸의 성서 본문뿐이다. 전례시편은 장 파일의 대조표(`psalm_units`)로 시편의 단위로
바꾼다. 방문이 끝날 때 장마다 이 기기의 더 읽은 횟수와 읽은 때의 기록 한 건을 남기고, 전례독서 탭의 건에는 화면의 날짜를 여덟째
값으로 적는다(ADR-103 설계 §4). 멈춘 곳(`partial`)은 쓰지 않는다.
시험은 페이지의 시계를 멈춘 채 열고(`page.clock`) `run_for`로 돌린 만큼만 시간이 흐른다.

Covers:
  - 아침기도(독서만)를 화면마다 초당 22음절로 읽으면 장마다 단위를 세고, 다 읽은 장(이사 35장, 시편 45, 46편)은 장 횟수로 올려
    읽던 위치에서 건너뛰며(사용자 결정 (나)), 일부만 읽은 장(묵시 22장)은 읽던 위치가 그 장의 처음이다. 건은 장마다 하나이고 곳 3과
    화면의 날짜를 적는다
  - 초당 50음절로 넘기면 장을 다 읽은 것으로 세지 않는다
  - 예식문을 켜면 기도문을 읽는 동안 그 아래의 시편이 미리 읽히지 않고, 끝까지 읽으면 독서만일 때와 같은 단위를 센다
  - 옮겨 실린 절(이사 41:6-7은 40장 파일에 있다)은 그 독서에 그려지지 않아 세지 않는다
  - 독서표가 반만 실은 절(성령강림일 시편 104:35하)은 그린 반쪽의 줄을 읽으면 센다
  - 전례시편의 장 화면(`/lps/23`)은 시편 23편으로 세고, 곳 7이며 날짜와 멈춘 곳은 적지 않는다
  - 같은 날짜와 탭을 5초 안에 다시 그려도 적은 단위는 다시 세지 않는다. 일부만 읽고 떠나면 동기화를 요청한다(`leave-lectionary`)
  - 장 화면의 멈춘 기록과 전례독서로 장을 다 읽으면 장 횟수로 올리고 멈춘 기록을 지운다
"""

import datetime
import json
import math

import pytest

BASE = "http://localhost:8080"

# 추적기가 시간을 나눠 주는 줄(reading-progress.js PASSAGE_LINES). 보이는 것만 센다.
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
HIDE = """() => {
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
  document.dispatchEvent(new Event('visibilitychange'));
}"""
# 동기화 요청의 까닭을 적어 둔다(드라이브에 연결하지 않은 시험이라 실제로는 올리지 않는다)
RECORD_UPLOADS = """() => {
  window.__uploads = [];
  const ds = window.driveSync;
  if (ds && !ds.__recorded) {
    const orig = ds.scheduleUpload;
    ds.scheduleUpload = (why) => { window.__uploads.push(why); return orig?.call(ds, why); };
    ds.__recorded = true;
  }
}"""


def _settle(page):
    page.wait_for_function("() => document.getAnimations().every((a) => a.playState !== 'running')", polling=50)


def _open(page, path, day):
    """시계를 그날 9시에 멈춘 채 연다. 추적기가 시작한 뒤에 돌아온다."""
    t0 = datetime.datetime.fromisoformat(f"{day}T09:00:00")
    page.clock.install(time=t0)
    page.clock.pause_at(t0 + datetime.timedelta(seconds=1))
    page.goto(BASE + path)
    _wait_tracked(page)


def _wait_tracked(page):
    page.wait_for_function(
        """() => document.querySelector('#app .verse[data-vkey]') && (window.readingProgress.lectionaryVisit()
          || location.pathname.startsWith('/lps/'))""",
        timeout=20_000,
    )
    _settle(page)


def _read_at(page, speed, sel=LINES):
    """화면마다 그 화면의 음절을 초당 `speed`음절로 읽을 시간만큼(1초 단위로 올림, 첫 화면은 3초 이상) 머물고 한 화면을 내린다."""
    first = True
    while True:
        secs = math.ceil(page.evaluate(SEEN_SYLLABLES, sel) / speed) if speed < 33 else math.floor(page.evaluate(SEEN_SYLLABLES, sel) / speed)
        page.clock.run_for(max(secs, 3 if first else 1) * 1000)
        first = False
        if not page.evaluate(SCROLL_BY, page.evaluate(SCREEN_STEP)):
            return
        _settle(page)


def _leave(page):
    """앱 안에서 홈으로 옮긴다(방문이 끝나 저장한다)."""
    page.evaluate("() => navigate('/')")
    page.wait_for_function("() => location.pathname === '/'")


def _reading(page):
    return page.evaluate("() => window.syncStoreV2.loadReading()")


def _log(page):
    """읽은 때의 기록: 사용자 자료 DB와 옛 필드의 건(DB로 옮기는 동안 옛 필드에 남을 수 있다). 같은 건은 하나."""
    got = page.evaluate("async () => [...(await window.readingLog.all()), ...(window.syncStoreV2.loadReading().log || [])]")
    out = []
    for e in got:
        if e not in out:
            out.append(e)
    return out


def _units(name):
    with open(f"data/bible/{name}.json", encoding="utf-8") as f:
        return len(json.load(f)["verses"])


def _psalm(n):
    with open(f"data/bible/lps-{n}.json", encoding="utf-8") as f:
        return json.load(f)


def _unit_counts(page, book, ch, n):
    return page.evaluate("([b, c, n]) => window.readingProgress.unitReadCounts(window.syncStoreV2.loadReading(), b, c, n)", [book, ch, n])


def _chapter_count(page, book, ch, n):
    return page.evaluate("([b, c, n]) => window.readingProgress.chapterCount(window.syncStoreV2.loadReading(), b, c, n)", [book, ch, n])


def _href(page, book):
    return page.evaluate("""(id) => window.readingProgress.readingHref(window.syncStoreV2.loadReading(),
      window.getBooksCache().find((b) => b.id === id))""", book)


def _seed(page, counts):
    """다른 기기가 읽은 장 횟수를 넣는다(이 기기의 값은 비운다)."""
    page.evaluate("(counts) => window.syncStoreV2.saveReading({ counts: { other: counts } })", counts)


MORNING = "/lectionary/2026-12-24?office=morning"


@pytest.fixture(params=["desktop", "mobile"])
def any_context(request):
    """큰 화면과 작은 화면(탭 바와 날짜 줄이 글을 가린다). 속도 규칙은 두 화면에서 같다."""
    return request.getfixturevalue(f"{request.param}_context")


def test_아침기도를_읽으면_장마다_단위를_세고_다_읽은_장은_읽던_위치에서_건너뛴다(any_context):
    page = any_context.new_page()
    _open(page, MORNING, "2026-12-24")
    # 이사 34장까지, 묵시 21장까지 읽은 사람이다. 이 방문은 새로 그려야 기록을 읽으므로 넣은 뒤 다시 연다
    _seed(page, {"isa": [1] * 34, "rev": [1] * 21})
    page.evaluate("() => navigate(location.pathname + location.search)")
    _wait_tracked(page)
    page.evaluate(RECORD_UPLOADS)
    _read_at(page, 22)
    _leave(page)

    # 이사 35장(10절)을 모두 그리는 독서다. 다 읽어 장 횟수로 올리고, 읽던 위치는 36장이다(사용자 결정 (나))
    assert _chapter_count(page, "isa", 35, _units("isa-35")) == 1
    assert _href(page, "isa") == "/isa/36"
    # 묵시 22:12-17, 21(단위 11-16, 20)은 일부라 읽던 위치는 22장의 처음이다
    counts = _unit_counts(page, "rev", 22, _units("rev-22"))
    assert [i for i, c in enumerate(counts) if c] == [11, 12, 13, 14, 15, 16, 20]
    assert _href(page, "rev") == "/rev/22"
    # 시편 45, 46편은 전례시편을 다 읽어 대조표로 시편의 모든 단위를 읽었다
    for n in (45, 46):
        assert _chapter_count(page, "ps", n, _psalm(n)["psalm_unit_count"]) == 1, n
    reading = _reading(page)
    assert "partial" not in reading or not any(b in reading["partial"] for b in ("isa", "rev", "luke", "ps", "lps"))
    # 건은 장마다 하나이고 곳 3(아침기도)과 화면의 날짜를 적는다
    entries = _log(page)
    assert sorted((e[1], e[2]) for e in entries) == [("isa", 35), ("luke", 1), ("ps", 45), ("ps", 46), ("rev", 22)]
    for e in entries:
        assert len(e) == 8 and e[4] == 3 and e[7] == "2026-12-24", e
    assert dict(((e[1], e[2]), e[5]) for e in entries)[("rev", 22)] == "11-16,20"
    assert "screen-count" in page.evaluate("() => window.__uploads")


def test_빨리_넘기면_장을_다_읽은_것으로_세지_않는다(any_context):
    page = any_context.new_page()
    _open(page, MORNING, "2026-12-24")
    _read_at(page, 50)
    _leave(page)
    assert _chapter_count(page, "isa", 35, _units("isa-35")) == 0
    assert not all(_unit_counts(page, "isa", 35, _units("isa-35")))


def test_예식문의_기도문을_읽는_동안_아래의_시편은_읽히지_않는다(desktop_context):
    page = desktop_context.new_page()
    _open(page, MORNING + "&rite=1", "2026-12-24")
    # 첫 시편 칸 바로 앞의 예식문 줄 몇이 맨 위에 오게 둔다. 그 아래에 시편의 줄이 보인다
    page.evaluate("""() => {
      const psalm = document.querySelector('#app section.lect-reading article.chapter-text[data-book-id="lps"]');
      const before = [...document.querySelectorAll('#app :is(.rite-line, .rite-rubric)')]
        .filter((e) => e.compareDocumentPosition(psalm) & Node.DOCUMENT_POSITION_FOLLOWING).slice(-3);
      window.scrollBy({ top: before[0].getBoundingClientRect().top - window.appBars.barBottom(), behavior: 'instant' });
    }""")
    _settle(page)
    prayer = page.evaluate("""() => {
      const rp = window.readingProgress, top = window.appBars.barBottom(), bottom = window.appBars.bottomBarsTop();
      const psalm = document.querySelector('#app section.lect-reading article.chapter-text[data-book-id="lps"]');
      return [...document.querySelectorAll('#app :is(.rite-line, .rite-rubric, .lect-collect-text)')]
        .filter((e) => e.compareDocumentPosition(psalm) & Node.DOCUMENT_POSITION_FOLLOWING)
        .filter((e) => { const b = e.getBoundingClientRect(); return e.getClientRects().length && rp.isSeen(b.top, b.bottom, top, bottom); })
        .reduce((s, e) => s + rp.lineNeed(e.textContent), 0);
    }""")
    assert prayer >= 33, prayer
    page.clock.run_for(max(1, prayer // 33 - 1) * 1000)
    read = page.evaluate("""() => {
      const v = window.readingProgress.lectionaryVisit();
      return v.lines.map((e, i) => [e.matches('.verse[data-unit]'), v.read[i]]).filter(([verse]) => verse).map(([, r]) => r);
    }""")
    assert not any(read), "기도문을 다 읽기 전에는 시편의 줄이 읽히지 않는다"

    # 끝까지 읽으면 독서만일 때와 같은 장을 센다
    page.evaluate("() => window.scrollTo({ top: 0, behavior: 'instant' })")
    _settle(page)
    _read_at(page, 22)
    _leave(page)
    assert _chapter_count(page, "isa", 35, _units("isa-35")) == 1
    entries = _log(page)
    assert {(e[1], e[2]) for e in entries} >= {("isa", 35), ("rev", 22), ("luke", 1), ("ps", 45), ("ps", 46)}


def test_옮겨_실린_절은_그_독서에_그려지지_않아_세지_않는다(desktop_context):
    page = desktop_context.new_page()
    # 연중 1주 수요일(1년)의 아침기도: 이사 41:1-16. 41:6-7은 40장 파일에 옮겨 실려 있어 이 독서에 그려지지 않는다(설계 office-days §17)
    _open(page, "/lectionary/2027-01-13?office=morning", "2027-01-13")
    _read_at(page, 22)
    _leave(page)
    counts = _unit_counts(page, "isa", 41, _units("isa-41"))
    assert [i for i, c in enumerate(counts) if c] == list(range(14)), "41장 파일의 1-5절과 8-16절"
    assert not any(_unit_counts(page, "isa", 40, _units("isa-40")))


def test_반만_실린_절은_그린_반쪽의_줄을_읽으면_센다(desktop_context):
    page = desktop_context.new_page()
    # 성령강림일(2026-05-24)의 시편 104:24-34, 35하. 35절은 뒤쪽 반만 그린다
    _open(page, "/lectionary/2026-05-24", "2026-05-24")
    assert page.evaluate("""() => document.querySelector('#app article.chapter-text[data-book-id="lps"][data-chapter="104"]')
      .getAttribute('data-halves')""") == "35b"
    _read_at(page, 22)
    _leave(page)
    lps = _psalm(104)
    drawn = set(range(23, 35))   # 24-34절과 35절(단위 23-34)
    want = sorted(u for u in range(lps["psalm_unit_count"])
                  if all(i in drawn for i, row in enumerate(lps["psalm_units"]) if u in row)
                  and any(u in row for row in lps["psalm_units"]))
    counts = _unit_counts(page, "ps", 104, lps["psalm_unit_count"])
    assert [i for i, c in enumerate(counts) if c] == want
    assert all(counts[u] for u in lps["psalm_units"][34]), "35하만 그렸어도 그 단위의 시편 단위를 센다"


def test_전례시편의_장_화면은_시편으로_세고_멈춘_곳을_쓰지_않는다(desktop_context):
    page = desktop_context.new_page()
    _open(page, "/lps/23", "2026-12-24")
    _read_at(page, 22, "#app .verse[data-vkey]")
    _leave(page)
    assert _chapter_count(page, "ps", 23, _psalm(23)["psalm_unit_count"]) == 1
    reading = _reading(page)
    assert not (reading.get("partial") or {}).get("lps") and not (reading.get("partial") or {}).get("ps")
    entries = _log(page)
    assert len(entries) == 1 and entries[0][1:3] == ["ps", 23] and entries[0][4] == 7 and len(entries[0]) == 7, entries


def test_같은_탭을_다시_그려도_적은_단위는_다시_세지_않고_떠나면_동기화를_요청한다(desktop_context):
    page = desktop_context.new_page()
    _open(page, MORNING, "2026-12-24")
    page.evaluate(RECORD_UPLOADS)
    page.clock.run_for(15_000)   # 첫 화면만 읽는다
    page.evaluate(HIDE)          # 가려지면 방문이 끝나 적는다. 동기화는 요청하지 않는다
    first = _log(page)
    assert first and page.evaluate("() => window.__uploads") == []
    page.evaluate("""() => { delete document.visibilityState; document.dispatchEvent(new Event('visibilitychange')); }""")
    page.evaluate("() => navigate(location.pathname + location.search)")   # 같은 화면을 다시 그린다(받은 설정, 칩)
    _wait_tracked(page)
    page.clock.run_for(15_000)
    _leave(page)
    assert _log(page) == first, "다시 그린 화면에 머물러도 같은 단위를 다시 세지 않는다"
    assert page.evaluate("() => window.__uploads") == []

    # 다른 화면에 5초 넘게 있다 돌아와 다시 읽으면 새로 읽은 것이다. 일부만 읽고 떠나면 동기화를 요청한다
    page.clock.run_for(6_000)
    page.evaluate(f"() => navigate('{MORNING}')")
    _wait_tracked(page)
    page.evaluate(RECORD_UPLOADS)
    page.clock.run_for(15_000)
    _leave(page)
    assert len(_log(page)) > len(first)
    assert page.evaluate("() => window.__uploads") == ["leave-lectionary"]


def test_멈춘_기록과_전례독서로_장을_다_읽으면_장_횟수로_올리고_멈춘_기록을_지운다(desktop_context):
    """장 화면에서 이사 35장의 앞 다섯 절(단위 0-4)을 읽고 멈춘 사람이 아침기도에서 나머지(6-10절)를 읽었다. 장 화면의 방문처럼
    멈춘 기록의 단위도 더 읽은 횟수에 넣어 이 기기의 장 횟수를 올리고 멈춘 기록을 지운다(설계 §6 「올림」). 옛 버전도 장 횟수로 본다."""
    page = desktop_context.new_page()
    _open(page, MORNING, "2026-12-24")
    page.evaluate("""() => window.syncStoreV2.saveReading({ partial: { isa: { 35: { r: 0, n: 5, v: 5, u: 5 } } } })""")
    page.evaluate("() => navigate(location.pathname + location.search)")
    _wait_tracked(page)
    # 이사 35장의 6절(단위 5)을 맨 위에 둔다. 1-5절은 화면 위로 지나 읽히지 않는다
    page.evaluate("""() => {
      const line = document.querySelector('#app article.chapter-text[data-book-id="isa"] .verse[data-unit="5"]');
      window.scrollBy({ top: line.getBoundingClientRect().top - window.appBars.barBottom(), behavior: 'instant' });
    }""")
    _settle(page)
    _read_at(page, 22)   # 여기서부터 끝까지 읽는다
    _leave(page)
    reading = _reading(page)
    me = page.evaluate("() => window.syncStoreV2.getDeviceId()")
    assert reading["counts"][me]["isa"][34] == 1
    assert "isa" not in (reading.get("partial") or {})
    assert [e[5] for e in _log(page) if e[1:3] == ["isa", 35]] == ["5-9"], "건의 구간은 이번 방문의 단위만이다"
