"""E2E: 전례시편·송가 계응 조판 렌더 (ADR-039 저장 → ADR-038 §3 렌더 기반 표시).

저장 형식에는 전례 글리프가 없다(자판 입력이 어려워서) — ◯·¶·"(N)" 은 렌더가 복원한다.
여기서 검증하는 것:

  ① 계응 — 응답 반행 구분 + 선창 끝 ◯
  ② 무번호 후속 구절(¶) — 번호를 물려받아 같은 number 가 둘이 되는 절이 **유실되지 않는가**
  ③ 부(部) — 인쇄본 그대로 "(N)" 소제목
  ④ 절 인스턴스 식별 — 같은 번호의 여러 절이 각자 유일한 DOM id 로 렌더되는가
     (에스델 추가 본문·교차참조 절 포함)
  ⑤ 발췌 렌더·일반 성서 장 무회귀

②·④ 는 종전 결함의 회귀 시험이다 — 절 식별 키가 number 뿐이어서 전례시편 ¶ 구절과
에스델 추가 본문이 화면에서 조용히 사라졌다(77개 장·130절, 2026-07-13 실측).
"""
import json

from .conftest import CLEAR_APP_STORAGE, serve_duplicated_verse_marker

BASE = "http://localhost:8080"

_LPS23_BOOKMARK = [{
    "type": "bookmark", "id": "bm-lps23", "bookId": "lps", "chapter": 23,
    "label": "전례시편 23편", "verseSpec": "all",
}]


def _open(page, path):
    page.goto(f"{BASE}/{path}")
    page.wait_for_selector("article.chapter-text .verse")
    page.wait_for_timeout(150)


# ── ① 계응 · ② 무번호 구절 ──

def test_전례시편_계응과_무번호_구절이_모두_렌더된다(desktop_context):
    page = desktop_context.new_page()
    _open(page, "lps/23")

    # 23편은 번호 절 6개 + ¶ 구절 1개. ¶ 구절은 번호가 없으므로 verse-num 이 아니다.
    assert page.locator(".verse .verse-num").count() == 6
    assert page.locator(".versicle-mark").count() == 1
    # 계응: 절마다 응답 반행 하나 + 선창 끝 ◯ 하나.
    assert page.locator(".verse-response").count() == 7
    assert page.locator(".responsory-mark").count() == 7
    # 종전엔 ¶ 구절이 4절과 같은 번호라 렌더에서 유실됐다.
    assert "걱정할 것 없어라" in page.inner_text("article.chapter-text")


def test_무번호_구절이_번호_절과_다른_id를_받는다(desktop_context):
    page = desktop_context.new_page()
    _open(page, "lps/23")
    ids = page.eval_on_selector_all(
        "article.chapter-text .verse[id]", "els => els.map(e => e.id)")
    assert len(ids) == len(set(ids)), f"DOM id 중복: {ids}"
    assert "v4" in ids and "v4_v" in ids, ids


def test_송가도_계응_표기를_받는다(desktop_context):
    page = desktop_context.new_page()
    _open(page, "cant/1")
    assert page.locator(".responsory-mark").count() > 0
    assert page.locator(".verse-response").count() > 0


# ── ③ 부(部) ──

def test_긴_시편의_부는_인쇄본_그대로_N으로_표시된다(desktop_context):
    page = desktop_context.new_page()
    _open(page, "lps/105")
    labels = page.eval_on_selector_all(
        ".psalm-section", "els => els.map(e => e.textContent.trim())")
    assert labels[:2] == ["(1)", "(2)"], labels


# ── ④ 절 인스턴스 식별 ──

def test_에스델_추가_본문이_모두_렌더된다(desktop_context):
    """그리스어 에스델 추가 본문은 전부 number=17 아래에 있다 (ADR-003 alt_ref)."""
    page = desktop_context.new_page()
    _open(page, "esth/4")
    ids = page.eval_on_selector_all(
        "article.chapter-text .verse[id]", "els => els.map(e => e.id)")
    assert len(ids) == len(set(ids)), f"DOM id 중복: {len(ids) - len(set(ids))}건"
    assert len(ids) >= 40, f"절 시작 span {len(ids)}개 — 추가 본문이 유실됐다"


def test_교차참조_절_딥링크가_하이라이트된다(desktop_context):
    """욥 27:24 는 교차참조 절(chapter_ref)로만 있어, 종전엔 v24 가 없어
    스크롤·하이라이트가 조용히 아무 일도 하지 않았다."""
    page = desktop_context.new_page()
    _open(page, "job/27/24")
    assert page.locator(".verse-highlight").count() > 0


# ── ⑤ 발췌 렌더(북마크 읽기 뷰)·일반 장 무회귀 ──

def test_발췌_렌더에서도_무번호_구절이_살아있다(browser):
    # desktop_context 의 init script 는 이동마다 bible-bookmarks-v2 를 지우므로
    # 북마크를 심는 이 시험은 자체 컨텍스트를 쓴다(test_bookmark_read.py 와 같은 방식).
    ctx = browser.new_context()
    page = ctx.new_page()
    page.add_init_script("localStorage.removeItem('bible-bookmarks');")
    _open(page, "gen/2")
    page.evaluate(f"() => window.syncStoreV2.saveBookmarks({json.dumps(_LPS23_BOOKMARK)})")
    _open(page, "read")
    total = page.locator(".verse .verse-num").count() + page.locator(".versicle-mark").count()
    assert total == 7, f"발췌 렌더 절 {total}개 — 종전엔 6개(¶ 구절 유실)"
    assert "걱정할 것 없어라" in page.inner_text("#app")
    ctx.close()


def test_발췌_렌더는_전체_장_기준_인스턴스_키를_따른다(desktop_context):
    """appendVerses 는 받은 배열에서 키를 재계산하지 않고 호출자가 전체 장
    기준으로 추린 instanceKeys 를 따라야 한다. 중복 마커 쌍의 두 번째 절만
    발췌되면, 재계산 시 서수 `~2` 가 사라져 id 가 v9 로 어긋난다."""
    page = desktop_context.new_page()
    _open(page, "gen/1")
    ids = page.evaluate("""async () => {
        const { appendVerses } = await import('/js/app/views.js');
        const article = document.createElement('article');
        appendVerses(article, [{ number: 9, text: 'x' }], { instanceKeys: ['9~2'] });
        return Array.from(article.querySelectorAll('.verse[id]')).map(e => e.id);
    }""")
    assert ids == ["v9-2"], ids


_SIR29_BOOKMARK = [{
    "type": "bookmark", "id": "bm-sir29", "bookId": "sir", "chapter": 29,
    "label": "집회서 29장 발췌", "verseSpec": "11-15",
}]


def test_중복_마커_장의_발췌_id가_전체_장_렌더와_일치한다(browser):
    """원본 절 마커가 중복되어 number=15 가 둘인 집회 29장이다(서수 폴백 `~2`, known-issues §11.2).
    발췌 렌더의 DOM id 는 전체 장 렌더와 같아야 한다 — selKeys 전달이
    어긋나면(정렬 밀림 등) 여기서 갈라진다. 처음에는 욥 32:9 로 시험했는데, 데이터 PR #116(2026-12-09)이
    그 절 번호를 고쳐 중복이 없어졌다. 집회 29:15 도 데이터 저장소 PR #137(2026-12-26)이 고쳐 실제 데이터에는 중복이 없으므로,
    받은 장에 15절을 한 번 더 넣는다(`serve_duplicated_verse_marker`)."""
    ctx = browser.new_context()
    serve_duplicated_verse_marker(ctx)
    page = ctx.new_page()
    page.add_init_script("localStorage.removeItem('bible-bookmarks');")
    _open(page, "sir/29")
    full_ids = page.eval_on_selector_all(
        "article.chapter-text .verse[id]", "els => els.map(e => e.id)")
    assert "v15" in full_ids and "v15-2" in full_ids, full_ids  # 중복 쌍 전제 확인
    page.evaluate(f"() => window.syncStoreV2.saveBookmarks({json.dumps(_SIR29_BOOKMARK)})")
    _open(page, "read")
    sub_ids = page.eval_on_selector_all("#app .verse[id]", "els => els.map(e => e.id)")
    assert len(sub_ids) == len(set(sub_ids)), f"DOM id 중복: {sub_ids}"
    assert set(sub_ids) <= set(full_ids), f"전체 장에 없는 id: {set(sub_ids) - set(full_ids)}"
    assert "v15" in sub_ids and "v15-2" in sub_ids, sub_ids
    ctx.close()


def test_일반_성서_장에는_전례_표기가_없다(desktop_context):
    page = desktop_context.new_page()
    _open(page, "gen/1")
    assert page.locator(".verse .verse-num").count() == 31
    assert page.locator(".responsory-mark, .versicle-mark, .psalm-section").count() == 0
    ids = page.eval_on_selector_all(
        "article.chapter-text .verse[id]", "els => els.map(e => e.id)")
    assert "v1" in ids and "v31" in ids, ids


# ── ⑥ 송가는 번호 대신 이름으로 보인다 (ADR-047) ──

def test_송가_장_화면의_제목과_앞뒤_이동은_송가_이름이다(mobile_context):
    page = mobile_context.new_page()
    _open(page, "cant/6")
    btn = page.locator(".title-picker-btn")
    assert btn.inner_text().strip() == "이사야 셋째 송가"
    assert btn.get_attribute("aria-label") == "이사야 셋째 송가, 송가 선택"
    assert page.title().startswith("이사야 셋째 송가")
    nav = page.locator("nav.chapter-nav")
    assert nav.get_attribute("aria-label") == "송가 이동"
    assert nav.locator("a").all_inner_texts() == ["← 이사야 둘째 송가", "참회송가 →"]


def test_송가_고르기_목록은_송가_이름이다(mobile_context):
    page = mobile_context.new_page()
    _open(page, "cant/6")
    page.click(".title-picker-btn")
    items = page.locator(".chapter-popover .popover-names .popover-item")
    assert items.count() == 13
    # 성모 마리아 송가가 맨 앞이고 나머지는 번호 차례다(ADR-047 §6)
    assert items.all_inner_texts()[:3] == ["성모 마리아 송가", "모세송가", "하느님 찬미송가"]
    assert items.first.get_attribute("href") == "/cant/12"
    assert items.last.inner_text() == "시므온 송가"
    current = page.locator(".chapter-popover .popover-item.current")
    assert current.inner_text() == "이사야 셋째 송가"
    assert current.get_attribute("href") == "/cant/6"


def test_송가_목록_화면은_송가_이름이다(mobile_context):
    page = mobile_context.new_page()
    page.goto(f"{BASE}/cant")
    page.wait_for_selector(".chapter-grid.chapter-names a")
    links = page.locator(".chapter-grid.chapter-names a")
    assert links.count() == 13
    assert [a.get_attribute("href") for a in links.all()] == [f"/cant/{n}" for n in (12, *range(1, 12), 13)]
    assert links.nth(0).inner_text() == "성모 마리아 송가"
    assert links.nth(11).inner_text() == "즈가리야 송가"


def test_없는_송가는_번호와_송가로_알린다(mobile_context):
    page = mobile_context.new_page()
    page.goto(f"{BASE}/cant/14")
    page.wait_for_selector("text=성무일과 송가에는 14번 송가가 없습니다")
    assert page.locator("a", has_text="송가 목록").count() == 1


# ── ⑦ 송가의 보이는 차례와 출처 (ADR-047 §6, 이슈 #1108) ──

def test_송가의_앞뒤_이동은_보이는_차례다(mobile_context):
    """성모 마리아 송가(12번)가 맨 앞이라 그 앞은 전례시편 150편이고(성서와 성시의 한 줄, ADR-099 §2) 뒤는 모세송가다.
    즈가리야 송가 뒤는 시므온 송가이고, 시므온 송가에서 줄이 끝난다."""
    page = mobile_context.new_page()
    expect = {
        "cant/12": ("← 전례시편 150편", "모세송가 →"),
        "cant/1": ("← 성모 마리아 송가", "하느님 찬미송가 →"),
        "cant/11": ("← 찬양송가", "시므온 송가 →"),
        "cant/13": ("← 즈가리야 송가", None),
    }
    for path, (prev, nxt) in expect.items():
        _open(page, path)
        nav = page.locator("nav.chapter-nav")
        texts = nav.locator("a").all_inner_texts()
        assert texts == [t for t in (prev, nxt) if t], (path, texts)
        # 제목의 ‹ ›도 같은 곳으로 간다(ADR-099 §2)
        step_prev = page.locator('.title-step[data-dir="prev"]')
        step_next = page.locator('.title-step[data-dir="next"]')
        assert (step_prev.get_attribute("href") if prev else step_prev.evaluate("e => e.tagName")) == (
            {"cant/12": "/lps/150", "cant/1": "/cant/12", "cant/11": "/cant/10", "cant/13": "/cant/11"}.get(path, "SPAN")), path
        assert (step_next.get_attribute("href") if nxt else step_next.evaluate("e => e.tagName")) == (
            {"cant/12": "/cant/1", "cant/1": "/cant/2", "cant/11": "/cant/13"}.get(path, "SPAN")), path
    _open(page, "cant/12")
    assert page.locator(".title-picker-btn").inner_text().strip() == "성모 마리아 송가"
    assert page.title().startswith("성모 마리아 송가")


def test_송가의_장_화면은_제목_아래_본문_앞에_기도서의_출처를_적는다(mobile_context):
    """기도서가 송가 제목 옆에 인쇄한 출처를 1절 위의 작은 글로 적는다. 장 본문 밖이고 링크가 아니다. 출처가 인쇄되지 않은
    송가(하느님 찬미송가)에는 없고, 송가가 아닌 장에도 없다."""
    page = mobile_context.new_page()
    _open(page, "cant/12")
    src = page.locator("#app > p.canticle-source")
    assert src.count() == 1
    assert src.evaluate("e => e.textContent") == "출처 루가 1:46-55"   # 「출처」는 화면 읽기 프로그램에만 읽힌다
    assert src.locator(".sr-only").evaluate("e => e.textContent") == "출처 "
    assert src.locator("a").count() == 0
    # 본문 앞이고 본문 밖이다(절 고르기와 복사한 글에서 빠진다)
    assert page.evaluate("() => { const s = document.querySelector('.canticle-source'), a = document.querySelector('article.chapter-text');"
                         " return !!(s.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING) && !a.contains(s); }")
    font = page.evaluate("() => { const s = getComputedStyle(document.querySelector('.canticle-source')),"
                         " v = getComputedStyle(document.querySelector('article.chapter-text .verse')); return [parseFloat(s.fontSize), parseFloat(v.fontSize)]; }")
    assert font[0] < font[1], font
    _open(page, "cant/3")
    assert page.locator(".canticle-source").evaluate("e => e.textContent") == "출처 다니 3:57-90 비교"
    _open(page, "cant/2")
    assert page.locator(".canticle-source").count() == 0
    _open(page, "lps/23")
    assert page.locator(".canticle-source").count() == 0


def test_성서_목록의_성시는_성모_마리아_송가부터다(browser):
    """휴대폰(402px)의 「성시」 탭과 큰 화면의 성시 묶음이 같은 차례다(ADR-099 §5, ADR-047 §6)."""
    want = [f"/cant/{n}" for n in (12, *range(1, 12), 13)]
    for viewport in ({"width": 402, "height": 874}, {"width": 1280, "height": 820}):
        ctx = browser.new_context(viewport=viewport)
        try:
            ctx.add_init_script(CLEAR_APP_STORAGE)
            page = ctx.new_page()
            page.goto(f"{BASE}/liturgical")
            page.wait_for_selector('.book-group[data-div="liturgical"] a.book-row[data-book-id="cant"]')
            rows = page.locator('.book-group[data-div="liturgical"] a.book-row[data-book-id="cant"]')
            assert [a.get_attribute("href") for a in rows.all()] == want, viewport
            assert rows.first.inner_text() == "성모 마리아 송가"
        finally:
            ctx.close()
