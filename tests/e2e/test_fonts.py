"""E2E: 글꼴 설정과 글자 패널(ADR-101). 설정의 「화면 글꼴」, 「본문 글꼴」, 장 화면과 전례독서의 글자 단추와 패널, 고르지 않은 글꼴을 받지 않는 것,
글꼴을 바꿔도 읽던 자리를 지키는 것, 오프라인에서 받아 둔 파일 글꼴을 쓰는 것.

e2e는 바깥 CDN에 기대지 않는다. conftest가 모든 컨텍스트에서 글꼴 요청을 막고, 글꼴을 받는 동작을 보는 시험은 이 기계의 글꼴 파일(DejaVu)로 답한다.
글자의 모양은 보지 않는다. 파일을 받았는지, 어느 글꼴 이름을 쓰는지, 자리와 상태만 본다."""
import os
import re
import time

import pytest
from playwright.sync_api import expect

from .conftest import CLEAR_APP_STORAGE, FONT_CDN_URL, IPHONE_UA, MOBILE_VIEWPORT, TODAY, wait_app_ready


# 고정한 날짜를 「오늘이 아닌 날」로 여는 시험이 있어 브라우저의 오늘을 고정한다(conftest.py `frozen_today`, 이슈 #1063)
pytestmark = pytest.mark.usefixtures("frozen_today")

BASE = "http://localhost:8080"

# 글꼴 요청에 줄 이 기계의 글꼴 파일. 없으면 그 시험을 건너뛴다(글꼴을 받는 동작을 볼 수 없다).
_FONT_FILES = [
    "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf",
    "/usr/share/fonts/TTF/DejaVuSans.ttf",
    "/usr/share/fonts/dejavu/DejaVuSans.ttf",
]
FONT_FILE = next((p for p in _FONT_FILES if os.path.exists(p)), None)
needs_font_file = pytest.mark.skipif(FONT_FILE is None, reason="no local font file to answer font requests with")

OFFLINE_NOTE = "오프라인에서는 시스템 글꼴이 사용됩니다."


def _serve_fonts(ctx, seen=None, delay=0.0):
    """글꼴 CDN의 파일 요청에 로컬 글꼴로 답한다(나중에 등록해 conftest의 막기보다 먼저 적용된다). 스타일시트(Google Fonts)는 막아 둔다.
    `route`는 `set_offline` 중에도 답하므로, 돌려준 표의 `offline`을 켜면 실패시킨다(`unroute`는 오가던 요청을 멈춘다, pitfalls)."""
    body = open(FONT_FILE, "rb").read()
    state = {"offline": False}

    def answer(route):
        url = route.request.url
        if seen is not None:
            seen.append(url)
        if state["offline"]:
            route.abort("internetdisconnected")
        elif re.search(r"\.woff2?$", url):
            if delay:
                time.sleep(delay)   # the browser runs on; only this answer is late
            route.fulfill(status=200, body=body, headers={"content-type": "font/ttf", "access-control-allow-origin": "*"})
        else:
            route.abort()
    ctx.route(FONT_CDN_URL, answer)
    return state


def _attrs(page):
    return page.evaluate("""() => { const r = document.documentElement; return {
      ui: r.dataset.uiFont, body: r.dataset.bodyFont, uiOff: r.hasAttribute('data-ui-font-off'), bodyOff: r.hasAttribute('data-body-font-off') }; }""")


def _mobile(browser, store=""):
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE + store)
    return ctx


def test_처음_값은_시스템_글꼴과_본명조이고_고르지_않은_글꼴은_받지_않는다(browser):
    ctx = _mobile(browser)
    seen = []
    ctx.on("request", lambda r: seen.append(r.url) if FONT_CDN_URL.match(r.url) else None)
    page = ctx.new_page()
    page.goto(f"{BASE}/gen/1")
    wait_app_ready(page)
    page.wait_for_timeout(500)
    # 시험은 스타일시트를 막으므로 본명조는 받지 못한 것으로 「꺼짐」이다(대체 글꼴과 그 따옴표 폭으로 그린다)
    assert _attrs(page) == {"ui": "system", "body": "noto-serif", "uiOff": False, "bodyOff": True}
    # 본명조의 스타일시트 하나만(시스템 글꼴은 Noto Sans KR을 받지 않는다, 사용자 결정 2026-12-23). jsDelivr와 네이버로는 가지 않는다
    assert [u for u in seen if "googleapis" in u] == ["https://fonts.googleapis.com/css2?family=Noto+Serif+KR:wght@400..700&display=swap"], seen
    assert not [u for u in seen if "jsdelivr" in u or "pstatic" in u], seen
    fonts = page.evaluate("""() => [getComputedStyle(document.querySelector('.verse')).fontFamily,
                                    getComputedStyle(document.querySelector('.verse-num')).fontFamily]""")
    assert fonts[0] == "Batang, serif", fonts
    assert "Noto Sans KR" not in fonts[1] and "Apple SD Gothic Neo" in fonts[1] and "Malgun Gothic" in fonts[1], fonts
    ctx.close()


def test_설정의_두_줄은_화면_글꼴_일곱과_본문_글꼴_열둘이고_조각_글꼴에는_안내를_보인다(browser):
    ctx = _mobile(browser)
    page = ctx.new_page()
    page.goto(f"{BASE}/settings")
    page.wait_for_selector(".settings-section")
    ui = page.get_by_label("화면 글꼴", exact=True)
    body = page.get_by_label("본문 글꼴", exact=True)
    assert ui.evaluate("s => [...s.options].map(o => o.textContent)") == [
        "시스템 글꼴", "본고딕", "Pretendard", "나눔바른고딕", "나눔스퀘어 네오", "KoPub 돋움 2.0", "스위트"]
    groups = body.evaluate("s => [...s.children].map(c => c.tagName === 'OPTGROUP' ? [c.label, [...c.children].map(o => o.textContent)] : c.textContent)")
    assert groups == ["시스템 글꼴",
                      ["명조", ["본명조", "고운바탕", "KoPub 바탕 2.0", "마루 부리", "나눔명조"]],
                      ["고딕", ["본고딕", "Pretendard", "나눔바른고딕", "나눔스퀘어 네오", "KoPub 돋움 2.0", "스위트"]]], groups
    assert ui.input_value() == "system" and body.input_value() == "noto-serif"
    note = page.locator(".settings-font-note").nth(1)
    # 처음 값인 본명조는 조각으로 받아 오프라인에서는 시스템 글꼴이다
    assert note.is_visible() and note.text_content() == OFFLINE_NOTE
    assert body.get_attribute("aria-describedby") == note.get_attribute("id")
    assert not page.locator(".settings-font-note").nth(0).is_visible()
    body.select_option("maruburi")
    page.wait_for_function("() => document.documentElement.dataset.bodyFont === 'maruburi'")
    assert not note.is_visible()
    ui.select_option("noto-sans")
    page.wait_for_function("() => document.documentElement.dataset.uiFont === 'noto-sans'")
    assert page.locator(".settings-font-note").nth(0).text_content() == OFFLINE_NOTE
    assert page.evaluate("() => [localStorage.getItem('bible-ui-font'), localStorage.getItem('bible-body-font')]") == ["noto-sans", "maruburi"]
    ctx.close()


# 설정 「모양」 카드의 앞 네 줄(ADR-101 §6, #1080): 줄마다 [이름, 컨트롤의 글, 줄 높이]. 안내 글은 줄이 아니다
ROWS_FACTS = """(root) => {
  const base = root === 'settings'
    ? [...document.querySelectorAll('.settings-view .settings-section')].find((s) => s.querySelector('h2').textContent === '모양')
    : document.querySelector(root);
  const card = base.querySelector('.settings-card');
  const rows = [...card.querySelectorAll(':scope > .settings-row')].filter((r) => r.getClientRects().length > 0);
  return rows.map((r) => {
    const s = r.querySelector('select');
    const control = s ? [s.value, ...[...s.options].map((o) => o.textContent)]
      : [...r.querySelectorAll('.btn-group > *')].map((b) => [b.tagName, b.textContent, b.getAttribute('aria-label')]);
    return [r.querySelector('.settings-label').textContent, control, Math.round(r.getBoundingClientRect().height)];
  });
}"""


# 저장소를 컨텍스트에서 한 번만 지운다(다음 `goto`에서도 고른 값이 남는다)
_ONCE = "if (!sessionStorage.getItem('e2e-cleared')) { sessionStorage.setItem('e2e-cleared', '1'); %s }"


def _appearance_rows(page):
    """설정 화면 「모양」의 앞 네 줄."""
    return page.evaluate(ROWS_FACTS, "settings")[:4]


def test_장_화면의_글자_단추는_북마크_목록_단추_왼쪽이고_패널은_설정_모양의_네_줄이다(browser):
    """글자 패널은 설정 「모양」 카드의 앞 네 줄(글자 크기, 화면 글꼴, 본문 글꼴, 테마)을 같은 순서, 같은 컨트롤, 같은 줄 높이로 보인다(사용자
    결정 2026-12-24, ADR-101 §6, #1080). 「절기에 맞춰 바탕색 적용」과 「화면 꺼짐 방지」는 설정에만 있다."""
    ctx = browser.new_context(viewport={"width": 402, "height": 874}, user_agent=IPHONE_UA)
    ctx.add_init_script(_ONCE % CLEAR_APP_STORAGE)
    page = ctx.new_page()
    page.goto(f"{BASE}/settings")
    page.wait_for_selector(".settings-view .btn-group")
    in_settings = _appearance_rows(page)
    page.goto(f"{BASE}/ps/23")
    wait_app_ready(page)
    btn = page.locator("#page-title > .title-type-btn")
    mark = page.locator("#page-title > .title-bookmark-btn")
    b, m = btn.bounding_box(), mark.bounding_box()
    assert b["x"] + b["width"] <= m["x"] + 0.5 and abs((b["y"] + b["height"] / 2) - (m["y"] + m["height"] / 2)) < 1, (b, m)
    assert btn.get_attribute("aria-label") == "글자" and btn.get_attribute("aria-expanded") == "false"
    btn.click()
    sheet = page.locator("#type-sheet")
    sheet.wait_for(state="visible")
    assert btn.get_attribute("aria-expanded") == "true"
    in_panel = page.evaluate(ROWS_FACTS, "#type-sheet")
    assert in_panel == in_settings, (in_panel, in_settings)
    assert [r[0] for r in in_panel] == ["글자 크기", "화면 글꼴", "본문 글꼴", "테마"]
    # 가운데는 단추가 아니라 지금 값이다(사용자 결정 2026-12-24)
    assert in_panel[0][1] == [["BUTTON", "가-", "글자 작게"], ["SPAN", "18", None], ["BUTTON", "가+", "글자 크게"]]
    assert [r[2] for r in in_panel] == [52, 52, 52, 52], in_panel
    assert sheet.get_by_role("switch").count() == 0
    # 글꼴은 설정과 같은 선택 상자이고, 조각 글꼴의 안내도 같다. 열두 칸의 격자는 없다
    body = sheet.get_by_label("본문 글꼴", exact=True)
    assert body.evaluate("s => [...s.children].map(c => c.tagName === 'OPTGROUP' ? c.label : c.textContent)") == ["시스템 글꼴", "명조", "고딕"]
    note = sheet.locator(".settings-font-note").nth(1)
    assert note.text_content() == OFFLINE_NOTE and body.get_attribute("aria-describedby") == note.get_attribute("id")
    assert sheet.locator("input[type=radio]").count() == 0
    # 뒤를 덮지 않는다: 본문을 누를 수 있다
    assert page.evaluate("() => !document.querySelector('main#app').inert")
    body.focus()
    body.select_option("maruburi")
    page.wait_for_function("() => document.documentElement.dataset.bodyFont === 'maruburi'")
    page.wait_for_timeout(300)
    assert not note.is_visible()
    # 글꼴을 받은 뒤의 알림(`font-size:change`) 뒤에도 고른 상자에 포커스가 남는다
    assert body.evaluate("s => s === document.activeElement")
    # 운문의 내어 쓰는 따옴표는 그 글꼴의 폭이다
    assert page.evaluate("() => getComputedStyle(document.documentElement).getPropertyValue('--hang-curly').trim()") == "0.471em"
    sheet.get_by_label("화면 글꼴", exact=True).select_option("pretendard")
    page.wait_for_function("() => document.documentElement.dataset.uiFont === 'pretendard'")
    sheet.get_by_role("button", name="글자 크게").click()
    assert page.evaluate("() => localStorage.getItem('bible-font-size')") == "20"
    assert sheet.get_by_role("button", name="글자 크게").evaluate("b => b === document.activeElement")
    sheet.get_by_role("button", name="닫기").click()
    sheet.wait_for(state="hidden")
    assert btn.get_attribute("aria-expanded") == "false"
    assert btn.evaluate("b => b === document.activeElement")
    # 패널에서 바꾼 값이 설정에 그대로 보인다
    page.goto(f"{BASE}/settings")
    page.wait_for_selector(".settings-view .btn-group")
    rows = _appearance_rows(page)
    assert rows[0][1][1][1] == "20" and rows[1][1][0] == "pretendard" and rows[2][1][0] == "maruburi", rows
    ctx.close()


def test_설정에서_바꾼_값이_다시_연_글자_패널에_보인다(browser):
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA)
    ctx.add_init_script(_ONCE % CLEAR_APP_STORAGE)
    page = ctx.new_page()
    page.goto(f"{BASE}/settings")
    page.wait_for_selector(".settings-view .btn-group")
    page.get_by_role("button", name="글자 작게").click()
    page.get_by_label("본문 글꼴", exact=True).select_option("gowun-batang")
    page.get_by_role("button", name="다크").click()
    page.goto(f"{BASE}/ps/23")
    wait_app_ready(page)
    page.locator("#page-title > .title-type-btn").click()
    sheet = page.locator("#type-sheet")
    sheet.wait_for(state="visible")
    rows = page.evaluate(ROWS_FACTS, "#type-sheet")
    assert rows[0][1][1][1] == "16" and rows[2][1][0] == "gowun-batang", rows
    assert sheet.get_by_role("button", name="글자 작게").is_disabled()
    assert sheet.get_by_role("button", name="다크").get_attribute("aria-pressed") == "true"
    ctx.close()


# 글자 크기의 가운데 칸: 보이는 글, 폭, 글자 색과 투명도, 본문의 글자 색
SIZE_CELL = """(sel) => { const v = document.querySelector(sel).querySelector('.settings-size-value'), cs = getComputedStyle(v);
  return { text: v.textContent, w: Math.round(v.getBoundingClientRect().width * 10) / 10, color: cs.color, opacity: cs.opacity,
           text_color: getComputedStyle(document.body).color, hidden: v.getAttribute('aria-hidden'), focusable: v.tabIndex >= 0 }; }"""


@pytest.mark.parametrize("root", ["settings", "panel"])
def test_글자_크기의_가운데_칸은_본문에_걸리는_크기의_숫자이고_누르면_바뀌어_한_번_알린다(browser, root):
    """글자 크기는 「가-」, 지금 크기, 「가+」다(사용자 결정 2026-12-24, ADR-101 §6, #1080). 값은 본문(`.chapter-text`)의 글자 크기(px)이고
    단위 없이 숫자만 적는다. 가운데 칸은 누를 수 없고 초점도 받지 않으며, 꺼진 단추처럼 흐리지 않고 본문 색이다.
    16부터 24까지 칸의 폭이 같다. 화면 읽기 프로그램은 값을 단추 묶음의 이름(「글자 크기 18」)으로 한 번 읽고 칸은 따로 읽지 않는다.
    누르면 바뀐 값을 한 번 알린다."""
    ctx = _mobile(browser)
    page = ctx.new_page()
    page.goto(f"{BASE}/ps/23")
    wait_app_ready(page)
    if root == "panel":
        page.locator("#page-title > .title-type-btn").click()
        scope = page.locator("#type-sheet")
        scope.wait_for(state="visible")
        sel = "#type-sheet"
    else:
        page.goto(f"{BASE}/settings")
        page.wait_for_selector(".settings-view .btn-group")
        scope = page.locator(".settings-view")
        sel = ".settings-view"
    first = page.evaluate(SIZE_CELL, sel)
    assert first["text"] == "18" and first["hidden"] == "true" and not first["focusable"], first
    assert first["opacity"] == "1" and first["color"] == first["text_color"], first
    assert scope.get_by_role("group", name="글자 크기 18", exact=True).get_by_role("button").count() == 2
    assert scope.get_by_role("button", name="글자 크기 초기화").count() == 0
    widths, seen = {first["w"]}, []
    # 누르면 줄을 다시 그리지 않고 제자리에서 고친다. 포커스가 누른 단추에 남아 묶음의 이름이 알림과 겹쳐 다시 읽히지 않는다
    page.evaluate("(sel) => { document.querySelector(sel).querySelector('.settings-size-group').dataset.kept = '1'; }", sel)
    for name, expected in [("글자 작게", 16), ("글자 크게", 18), ("글자 크게", 20), ("글자 크게", 22), ("글자 크게", 24)]:
        scope.get_by_role("button", name=name).click()
        expect(scope.locator(".settings-size-value")).to_have_text(f"{expected}")
        expect(scope.get_by_role("group", name=f"글자 크기 {expected}", exact=True)).to_have_count(1)
        page.wait_for_function("(t) => document.getElementById('a11y-announce').textContent === t", arg=f"글자 크기 {expected}")
        seen.append(page.inner_text("#a11y-announce"))
        cell = page.evaluate(SIZE_CELL, sel)
        widths.add(round(cell["w"] / page.evaluate("() => parseFloat(getComputedStyle(document.documentElement).fontSize)"), 2))
        assert scope.locator(".settings-size-group[data-kept]").count() == 1
        # 양 끝에서 누른 단추를 쓸 수 없게 되면 포커스는 다른 단추로 간다
        pressed = scope.get_by_role("button", name=name)
        holder = pressed if expected not in (16, 24) else scope.get_by_role("button", name="글자 크게" if name == "글자 작게" else "글자 작게")
        assert pressed.is_disabled() == (expected in (16, 24)) and holder.evaluate("b => b === document.activeElement"), name
        if root == "panel":
            assert page.evaluate("() => parseFloat(getComputedStyle(document.querySelector('.chapter-text')).fontSize)") == expected
    assert seen == ["글자 크기 16", "글자 크기 18", "글자 크기 20", "글자 크기 22", "글자 크기 24"], seen
    # 묶음의 폭이 11rem이라 칸의 폭은 rem으로 늘 같은 몫이다(값의 글자 수와 상관없다)
    widths.discard(first["w"])
    assert len(widths) == 1, widths
    ctx.close()


@pytest.mark.parametrize("root", ["settings", "panel"])
def test_폭_320px_가장_큰_글자에서_글자_크기의_줄이_넘치지_않는다(browser, root):
    """폭 320px, 글자 24에서 단추와 값의 묶음은 이름 아랫줄의 카드 안에 한 줄로 선다(설정의 다른 줄처럼 큰 글자에서는 아랫줄로 간다).
    가로로 넘치지 않는다(#1080)."""
    ctx = browser.new_context(viewport={"width": 320, "height": 568}, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE + "localStorage.setItem('bible-font-size', '24');")
    page = ctx.new_page()
    if root == "panel":
        page.goto(f"{BASE}/ps/23")
        wait_app_ready(page)
        page.locator("#page-title > .title-type-btn").click()
        page.locator("#type-sheet").wait_for(state="visible")
        sel = "#type-sheet"
    else:
        page.goto(f"{BASE}/settings")
        page.wait_for_selector(".settings-view .btn-group")
        sel = ".settings-view"
    f = page.evaluate("""(sel) => {
      const root = document.querySelector(sel), v = root.querySelector('.settings-size-value'), row = v.closest('.settings-row');
      const card = row.closest('.settings-card').getBoundingClientRect();
      const cells = [...row.querySelectorAll('.btn-group > *')].map((b) => b.getBoundingClientRect());
      return { rowOver: row.scrollWidth - row.clientWidth, page: document.documentElement.scrollWidth - innerWidth,
               inCard: cells.every((b) => b.left >= card.left - 0.5 && b.right <= card.right + 0.5),
               oneRow: new Set(cells.map((b) => Math.round(b.top))).size, text: v.textContent, fits: v.scrollWidth <= v.clientWidth,
               panelOver: root.scrollWidth - root.clientWidth };
    }""", sel)
    assert f["oneRow"] == 1 and f["inCard"] and f["text"] == "24" and f["fits"], f
    assert f["rowOver"] <= 0 and f["page"] <= 0 and f["panelOver"] <= 0, f
    ctx.close()


@pytest.mark.parametrize("root", ["settings", "panel"])
def test_테마를_누르면_그_자리에서_바뀌고_포커스가_남으며_열린_패널은_다른_기기의_테마를_맞춘다(browser, root):
    """테마의 단추는 누르면 표면을 다시 그리지 않고 눌림만 바꾼다. 키보드로 누르면 포커스가 그 단추에 남는다(전에는 설정 화면에서 페이지로
    빠졌다). 글자 패널이 열린 동안 다른 기기의 테마가 오면(동기화가 `applyTheme`을 부른다) 패널의 테마 줄이 그것을 보인다(#1080 리뷰)."""
    ctx = _mobile(browser)
    page = ctx.new_page()
    if root == "panel":
        page.goto(f"{BASE}/ps/23")
        wait_app_ready(page)
        page.locator("#page-title > .title-type-btn").click()
        scope = page.locator("#type-sheet")
        scope.wait_for(state="visible")
    else:
        page.goto(f"{BASE}/settings")
        page.wait_for_selector(".settings-view .btn-group")
        scope = page.locator(".settings-view")
    dark = scope.get_by_role("button", name="다크")
    dark.focus()
    page.keyboard.press("Enter")
    expect(dark).to_have_attribute("aria-pressed", "true")
    assert page.evaluate("() => document.documentElement.dataset.theme") == "dark"
    assert dark.evaluate("b => b === document.activeElement")
    assert scope.get_by_role("button", name="라이트").get_attribute("aria-pressed") == "false"
    if root == "panel":
        page.evaluate("() => { localStorage.setItem('bible-theme', 'light'); window.applyTheme('light'); }")
        expect(scope.get_by_role("button", name="라이트")).to_have_attribute("aria-pressed", "true")
        assert dark.get_attribute("aria-pressed") == "false"
    ctx.close()


def test_휴대폰의_글자_시트는_내용만큼의_높이다(browser):
    """시트는 네 줄의 카드만큼이라 본문이 많이 보인다(#1080). 402x874에서 화면의 절반보다 낮고, 안을 스크롤하지 않는다."""
    ctx = browser.new_context(viewport={"width": 402, "height": 874}, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    page.goto(f"{BASE}/ps/23")
    wait_app_ready(page)
    page.locator("#page-title > .title-type-btn").click()
    page.locator("#type-sheet").wait_for(state="visible")
    page.wait_for_timeout(500)
    f = page.evaluate("""() => { const s = document.getElementById('type-sheet'), b = document.getElementById('type-sheet-body');
      return { h: s.getBoundingClientRect().height, vh: innerHeight, scroll: b.scrollHeight - b.clientHeight }; }""")
    assert f["h"] < f["vh"] / 2 and f["scroll"] <= 0, f
    ctx.close()


_POPOVER = """() => { const t = document.getElementById('type-sheet'), b = document.querySelector('#page-title .title-type-btn');
  const tr = t.getBoundingClientRect(), br = b.getBoundingClientRect(), root = document.documentElement, a = document.activeElement;
  return { open: !t.hidden && !t.classList.contains('type-sheet-closing'), mode: t.dataset.sideMode ?? null, role: t.getAttribute('role'),
    right: Math.round(tr.right - br.right), gap: Math.round(tr.top - br.bottom), w: Math.round(tr.width), h: Math.round(tr.height),
    // 8px under the button, or right under the top bar where the bar reaches lower (the lectionary's tab row, overlay.js `placePopover`)
    under: Math.round(tr.top - Math.max(br.bottom + 8, parseFloat(getComputedStyle(root).getPropertyValue('--top-bar-h')) || 0)),
    bodyH: Math.round(document.getElementById('type-sheet-body').scrollHeight), room: Math.round(innerHeight - tr.top),
    docked: root.classList.contains('side-docked'), aside: root.classList.contains('side-aside'),
    scrim: !!document.querySelector('.side-panel-scrim:not([hidden])'), expanded: b.getAttribute('aria-expanded'),
    focus: a ? (a.id || a.className) : null }; }"""


def _open_large(browser, path, viewport, store=""):
    ctx = browser.new_context(viewport=viewport)
    ctx.add_init_script(CLEAR_APP_STORAGE + store)
    page = ctx.new_page()
    page.goto(f"{BASE}{path}")
    wait_app_ready(page)
    page.wait_for_selector("#page-title .title-type-btn")
    page.locator("#page-title .title-type-btn").click()
    page.wait_for_function("() => document.activeElement?.id === 'type-sheet-close'")
    page.wait_for_timeout(300)   # the popover's entry ends
    return ctx, page


@pytest.mark.parametrize("viewport", [{"width": 1280, "height": 800}, {"width": 1024, "height": 768}, {"width": 820, "height": 1180}],
                         ids=["pc-two-columns", "pc-narrow", "tablet-upright"])
def test_큰_화면의_글자_패널은_글자_단추_아래의_팝오버이고_Esc로_닫는다(browser, viewport):
    """큰 화면에서는 창의 폭과 상관없이 글자 단추 아래의 팝오버다(ADR-101 §6, 이슈 #1110). 단추 아래 8px에 오른쪽 끝을 단추에 맞추고, 폭은
    기본 글자 크기에서 368px, 높이는 내용만큼이다. 본문을 밀지 않고 두 열도 만들지 않으며 뒤를 덮지 않는다. 이름 「글자」의 영역이고 Esc로
    닫으면 초점이 글자 단추로 돌아간다."""
    ctx, page = _open_large(browser, "/ps/23", viewport)
    st = page.evaluate(_POPOVER)
    assert st["open"] and st["mode"] == "popover" and st["role"] == "region", st
    assert st["right"] == 0 and st["gap"] == 8 and st["w"] == 368, st
    assert st["h"] < st["room"] - 12, st   # as tall as its rows, not down to the window's bottom
    assert not st["docked"] and not st["aside"] and not st["scrim"], st
    assert st["expanded"] == "true" and page.locator("#type-sheet").get_attribute("aria-labelledby") == "type-sheet-title"
    page.keyboard.press("Escape")
    page.locator("#type-sheet").wait_for(state="hidden")
    assert page.evaluate("() => document.activeElement.classList.contains('title-type-btn')")
    ctx.close()


def test_글자_팝오버는_바깥을_누르거나_단추를_다시_누르면_닫힌다(browser):
    """바깥 누르기와 글자 단추를 다시 누르는 것이 팝오버를 닫는다(ADR-101 §6). 본문의 글을 누른 것은 초점을 옮기지 않아 초점이 글자 단추로
    돌아온다. 위 막대의 검색 창을 누르면 초점은 검색 창에 남는다(ADR-097 §9)."""
    ctx, page = _open_large(browser, "/gen/1", {"width": 1280, "height": 800})
    page.mouse.click(300, 500)
    page.locator("#type-sheet").wait_for(state="hidden")
    assert page.evaluate("() => document.activeElement.classList.contains('title-type-btn')")
    page.locator("#page-title .title-type-btn").click()
    page.wait_for_selector("#type-sheet:not([hidden])")
    page.wait_for_timeout(300)
    page.locator("#page-title .title-type-btn").click()
    page.locator("#type-sheet").wait_for(state="hidden")
    page.locator("#page-title .title-type-btn").click()
    page.wait_for_function("() => document.activeElement?.id === 'type-sheet-close'")
    page.wait_for_timeout(300)
    page.locator("#search-input").click()
    page.locator("#type-sheet").wait_for(state="hidden")
    assert page.evaluate("() => document.activeElement.id") == "search-input"
    ctx.close()


@pytest.mark.parametrize("path", ["/gen/1", "/lectionary/2026-12-25"])
def test_글자_팝오버는_글자_크기와_글꼴과_테마를_바꿔도_열린_채_단추_아래에_있다(browser, path):
    """팝오버에서 글자 크기, 본문 글꼴, 화면 글꼴, 테마를 바꾸면 제목 줄을 다시 잰다. 팝오버는 닫히지 않고 글자 단추 아래 8px, 오른쪽 끝을
    단추에 맞춘 자리에 있다(ADR-101 §6). 전례독서는 탭 줄까지가 상단 바라 그 바로 아래다. 폭은 글자 크기를 따라 넓어져 네 줄이 한 줄씩 선다."""
    ctx, page = _open_large(browser, path, {"width": 1280, "height": 800})
    sheet = page.locator("#type-sheet")
    for _ in range(3):
        sheet.get_by_role("button", name="글자 크게").click()
        page.wait_for_timeout(500)
        st = page.evaluate(_POPOVER)
        assert st["open"] and st["right"] == 0 and st["under"] == 0, st
    assert page.evaluate(_POPOVER)["w"] == 464   # 16rem + 80px at the 24px root
    rows = page.evaluate("""() => [...document.querySelectorAll('#type-sheet .settings-row')].map((r) => {
      const [name, control] = r.children; return Math.abs(name.getBoundingClientRect().top - control.getBoundingClientRect().top) < 20; })""")
    assert rows == [True] * 4, rows
    for label in ("본문 글꼴", "화면 글꼴"):
        sheet.get_by_label(label, exact=True).select_option(index=1)
        page.wait_for_timeout(500)
        st = page.evaluate(_POPOVER)
        assert st["open"] and st["right"] == 0 and st["under"] == 0, (label, st)
    sheet.get_by_role("button", name="다크").click()
    page.wait_for_timeout(300)
    st = page.evaluate(_POPOVER)
    assert st["open"] and st["right"] == 0 and st["under"] == 0, st
    ctx.close()


def test_창이_휴대폰_배치가_되면_글자_팝오버는_시트가_되고_다시_팝오버가_된다(browser):
    """열린 채 창이 작은 화면이 되면 닫지 않고 시트가 되고, 큰 화면으로 돌아오면 다시 단추 아래의 팝오버다. 바뀔 때 들어오는 움직임은 없다."""
    ctx, page = _open_large(browser, "/gen/1", {"width": 1024, "height": 768})
    page.set_viewport_size({"width": 390, "height": 844})
    page.wait_for_timeout(300)
    st = page.evaluate(_POPOVER)
    assert st["open"] and st["mode"] is None, st
    page.set_viewport_size({"width": 1024, "height": 768})
    page.wait_for_timeout(300)
    st = page.evaluate(_POPOVER)
    assert st["open"] and st["mode"] == "popover" and st["right"] == 0 and st["gap"] == 8, st
    assert page.evaluate("() => document.getElementById('type-sheet').getAnimations().length") == 0
    ctx.close()


@pytest.mark.parametrize("width", [320, 390])
@pytest.mark.parametrize("day", ["2026-12-24", TODAY.isoformat()])
def test_전례독서의_글자_단추는_오른쪽_칸의_맨_앞이고_날짜와_겹치지_않는다(browser, width, day):
    """전례독서의 글자 단추는 오른쪽 칸의 맨 앞(「오늘」 왼쪽)이다. 「오늘」과 월간 달력 단추는 캘린더와 같은 자리에 남는다(ADR-085 §1, ADR-101 §6).
    오늘의 전례독서에서는 「오늘」을 숨겨 글자 단추가 월간 달력 단추 바로 왼쪽에 선다(ADR-084 §1). 누르는 자리는 44px이고 줄 높이를 늘리지 않는다."""
    ctx = browser.new_context(viewport={"width": width, "height": 640}, user_agent=IPHONE_UA)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    page = ctx.new_page()
    page.goto(f"{BASE}/lectionary/{day}")
    page.wait_for_selector("#page-title .lect-bar-end > .title-type-btn")
    boxes = page.evaluate("""() => {
      const r = (s) => document.querySelector(s).getBoundingClientRect();
      const end = document.querySelector('#page-title .lect-bar-end');
      const b = r('#page-title .lect-bar-end > .title-type-btn');
      const next = [...end.children].find((n) => n.getClientRects().length && n.getBoundingClientRect().left > b.left);
      return { first: end.firstElementChild.className, title: r('#page-title .lect-bar-title').right, end: r('#page-title .lect-bar-end').left,
               btn: b.right, w: b.width, h: b.height, row: r('#page-title').height, vw: innerWidth,
               next: next.className, nextLeft: next.getBoundingClientRect().left };
    }""")
    assert boxes["first"] == "title-type-btn", boxes
    assert boxes["title"] <= boxes["end"] + 0.5 and boxes["btn"] <= boxes["vw"], boxes
    # 글자 단추 바로 오른쪽은 다른 날이면 「오늘」, 오늘이면 월간 달력 단추다(사이가 비지 않는다)
    assert ("title-view-btn" if day == TODAY.isoformat() else "lect-today") in boxes["next"].split(), boxes
    assert abs(boxes["nextLeft"] - boxes["btn"]) <= 0.5, boxes
    assert boxes["w"] >= 44 and boxes["h"] >= 44 and boxes["row"] < 40, boxes
    ctx.close()


def test_본문_글꼴을_바꿔도_읽던_절이_같은_자리에_있다(browser):
    """글꼴마다 폭이 달라 줄 수가 바뀐다. 이 기계에는 고를 글꼴이 없으므로, 고른 글꼴의 폭 차이를 글자 사이 간격으로 흉내 낸다."""
    ctx = _mobile(browser)
    page = ctx.new_page()
    page.goto(f"{BASE}/gen/1")
    wait_app_ready(page)
    # CSP가 인라인 스타일을 막으므로 앱의 스타일시트에 규칙을 더한다
    page.evaluate("""() => [...document.styleSheets].find((s) => (s.href || '').endsWith('/css/style.css'))
      .insertRule('[data-body-font="system"] .verse { letter-spacing: 0.25em; }')""")
    page.evaluate("() => document.querySelector('[data-vref=\"20\"]').scrollIntoView({ block: 'start', behavior: 'instant' })")
    page.evaluate("() => window.scrollBy({ top: -120, behavior: 'instant' })")
    page.wait_for_timeout(300)
    # 상단 바 밑에서 시작한 절은 가린 몫(높이에 대한 비율)을 지킨다(routing.js `holdReadingPlace`). 줄 수가 바뀌면 그 절의 위치(px)는 달라진다
    probe = """() => { const bar = document.getElementById('app-header').getBoundingClientRect().bottom; const line = bar + 20;
      const vs = [...document.querySelectorAll('#app .verse[data-vref]')];
      const v = vs.filter((n) => n.getBoundingClientRect().top <= line).pop(); const r = v.getBoundingClientRect();
      return { ref: v.dataset.vref, top: Math.round(r.top - bar), hidden: r.top < bar ? (bar - r.top) / r.height : 0 }; }"""
    before = page.evaluate(probe)
    page.locator("#page-title > .title-type-btn").click()
    page.locator("#type-sheet").wait_for(state="visible")
    page.locator("#type-sheet").get_by_label("본문 글꼴", exact=True).select_option("system")
    page.wait_for_function("() => document.documentElement.dataset.bodyFont === 'system'")
    page.wait_for_timeout(300)
    after = page.evaluate(probe)
    assert after["ref"] == before["ref"], (before, after)
    if before["hidden"]:
        assert abs(after["hidden"] - before["hidden"]) <= 0.02, (before, after)
    else:
        assert abs(after["top"] - before["top"]) <= 2, (before, after)
    ctx.close()


@needs_font_file
def test_파일_글꼴은_고를_때_굵기를_모두_받고_다른_글꼴로_바꾸면_다시_받지_않는다(browser):
    ctx = _mobile(browser)
    seen = []
    _serve_fonts(ctx, seen)
    page = ctx.new_page()
    page.goto(f"{BASE}/settings")
    page.wait_for_selector(".settings-section")
    page.get_by_label("화면 글꼴", exact=True).select_option("pretendard")
    page.wait_for_function("() => document.documentElement.dataset.uiFont === 'pretendard'")
    page.wait_for_function("() => [...document.fonts].filter(f => f.family === 'Pretendard' && f.status === 'loaded').length === 4")
    weights = sorted(re.search(r"Pretendard-(\w+)\.subset", u).group(1) for u in seen if "pretendard" in u)
    assert weights == ["Bold", "Medium", "Regular", "SemiBold"], seen
    assert not [u for u in seen if "pstatic" in u or "SUIT" in u], seen
    ctx.close()


@needs_font_file
def test_오프라인에서는_굵기를_모두_받아_둔_파일_글꼴만_쓴다(browser):
    """받아 둔 기기에서는 오프라인에서도 그 글꼴로 그리고(사용자 결정 2026-12-23), 굵기 하나라도 받아 두지 않았으면 그 역할 전체를 대체 목록으로 그린다
    (굵기를 합성하거나 다른 글꼴과 섞지 않는다, ADR-101 §4)."""
    ctx = browser.new_context(viewport=MOBILE_VIEWPORT, user_agent=IPHONE_UA, service_workers="allow")
    # 비우기와 같은 스크립트에서 넣는다(다시 불러올 때마다 비우므로 매번 넣는다)
    ctx.add_init_script(CLEAR_APP_STORAGE + "localStorage.setItem('bible-ui-font', 'pretendard');")
    net = _serve_fonts(ctx)
    page = ctx.new_page()
    page.goto(f"{BASE}/gen/1")
    wait_app_ready(page)
    # 처음 방문에서 워커가 설치를 마치고 화면을 넘겨받는다(앱이 그때 화면을 다시 불러올 수 있다)
    page.wait_for_function("() => !!navigator.serviceWorker.controller", timeout=20_000)
    page.wait_for_timeout(1500)
    wait_app_ready(page)
    # 온라인으로 시작하면 고른 파일 글꼴의 굵기를 모두 받아 글꼴 캐시에 둔다
    page.wait_for_function("""async () => { const c = await caches.open('fonts');
      return (await c.keys()).filter((r) => r.url.includes('pretendard')).length === 4; }""", polling=200)
    ctx.set_offline(True)
    net["offline"] = True
    page.reload()
    wait_app_ready(page)
    page.wait_for_function("() => !document.documentElement.hasAttribute('data-ui-font-off')")
    assert _attrs(page)["ui"] == "pretendard"
    assert page.evaluate("() => getComputedStyle(document.querySelector('.verse-num')).fontFamily").startswith("Pretendard")
    # 굵기 하나(700)를 지우면 오프라인에서는 화면 글꼴 전체가 시스템 글꼴이다
    page.evaluate("""async () => { const c = await caches.open('fonts');
      for (const r of await c.keys()) if (r.url.includes('Pretendard-Bold')) await c.delete(r); }""")
    # 브라우저의 HTTP 캐시도 비운다. 남아 있으면 워커의 fetch에 그것이 답한다(그때는 오프라인에서도 쓸 수 있으니 맞는 동작이다)
    ctx.new_cdp_session(page).send("Network.clearBrowserCache")
    page.reload()
    wait_app_ready(page)
    page.wait_for_timeout(1500)
    assert _attrs(page)["uiOff"] is True
    assert "Pretendard" not in page.evaluate("() => getComputedStyle(document.querySelector('.verse-num')).fontFamily")
    ctx.set_offline(False)
    ctx.close()


# 본문은 그 글꼴이 오기까지 보이지 않고(최대 0.8초), 넘기면 그 본문은 끝까지 대체 글꼴이다(사용자 결정 2026-12-23, ADR-101 §7).
# 지켜볼 주소(`__watchPath`)의 본문이 보이는데(투명하지 않음) 고른 글꼴(`__watchFamily`)이 아직 없고 대체 글꼴로 고정한 상태도 아니면, 그 프레임은
# 받는 중의 대체 글꼴을 보인 것이다
WATCH_MIXED = """(() => { window.__mixedFrames = 0; const tick = () => {
  const app = document.getElementById('app');
  if (window.__watchFamily && location.pathname === window.__watchPath && app && app.querySelector('.verse')
      && getComputedStyle(app).opacity === '1' && !app.hasAttribute('data-body-font-fallback')
      && !document.fonts.check('400 1em "' + window.__watchFamily + '"', '가')) window.__mixedFrames++;
  requestAnimationFrame(tick); }; requestAnimationFrame(tick); })();"""
BODY_FONT = "() => getComputedStyle(document.querySelector('#app .verse')).fontFamily"
# 다른 기기에서 받은 값처럼 저장값과 <html>의 글꼴만 바꾼다(받지 않는다). 지금 화면은 바로 그 글꼴을 받기 시작하고, 곧 다음 장으로 간다
SWITCH_QUIETLY = """(id) => { localStorage.setItem('bible-body-font', id);
  window.fontCatalog.markFont('body', window.fontCatalog.fontFor('body', id), false); }"""


@needs_font_file
def test_본문은_한도_안에_온_글꼴로_처음부터_보인다(browser):
    ctx = _mobile(browser, "localStorage.setItem('bible-body-font', 'system');")
    ctx.add_init_script(WATCH_MIXED)
    _serve_fonts(ctx, delay=0.5)
    page = ctx.new_page()
    page.goto(f"{BASE}/gen/1")
    wait_app_ready(page)
    page.evaluate("() => { window.__watchFamily = 'SUIT'; window.__watchPath = '/gen/2'; }")
    page.evaluate(SWITCH_QUIETLY, "suit")
    page.locator("#app .chapter-nav a").last.click()
    page.wait_for_function("() => location.pathname === '/gen/2' && !!document.querySelector('#app .verse')")
    page.wait_for_function("() => !document.getElementById('app').hasAttribute('data-font-wait')")
    page.wait_for_timeout(300)
    assert page.evaluate("() => window.__mixedFrames") == 0
    assert not page.evaluate("() => document.getElementById('app').hasAttribute('data-body-font-fallback')")
    assert page.evaluate(BODY_FONT).startswith("SUIT")
    ctx.close()


@needs_font_file
def test_한도를_넘겨_온_글꼴은_그_본문에_쓰지_않고_다음_본문부터_쓴다(browser):
    ctx = _mobile(browser, "localStorage.setItem('bible-body-font', 'maruburi');")
    _serve_fonts(ctx, delay=2.0)
    page = ctx.new_page()
    page.goto(f"{BASE}/gen/1")
    wait_app_ready(page)
    page.wait_for_function("() => document.getElementById('app').hasAttribute('data-body-font-fallback')", timeout=10_000)
    # 글꼴이 온 뒤에도 이 장은 대체 글꼴이다
    page.wait_for_function("() => [...document.fonts].some((f) => f.family === 'MaruBuri' && f.status === 'loaded')", timeout=10_000)
    assert not page.evaluate(BODY_FONT).startswith("MaruBuri")
    assert page.evaluate("() => getComputedStyle(document.getElementById('app')).opacity") == "1"
    # 다음 장은 받아 둔 글꼴로 처음부터 그린다
    page.locator("#app .chapter-nav a").last.click()
    page.wait_for_function("() => location.pathname === '/gen/2' && !!document.querySelector('#app .verse')")
    page.wait_for_function("() => !document.getElementById('app').hasAttribute('data-font-wait')")
    assert not page.evaluate("() => document.getElementById('app').hasAttribute('data-body-font-fallback')")
    assert page.evaluate(BODY_FONT).startswith("MaruBuri")
    ctx.close()


@needs_font_file
def test_기다리던_본문을_떠나면_다음_화면은_가리지_않고_대체_글꼴로_고정하지_않는다(browser):
    """본문의 기다림과 대체 글꼴은 그 본문에만 쓴다. 기다리는 동안 홈으로 가면 홈은 바로 보이고, 한도가 지나도 대체 글꼴로 고정하지 않는다."""
    ctx = _mobile(browser, "localStorage.setItem('bible-body-font', 'system');")
    _serve_fonts(ctx, delay=2.0)
    page = ctx.new_page()
    page.goto(f"{BASE}/gen/1")
    wait_app_ready(page)
    # 늦춘 응답이 이 프로세스를 잡아 두므로(`_serve_fonts`) 기다림을 본 순간 홈으로 가는 일은 페이지가 한다
    page.evaluate("""() => { const app = document.getElementById('app');
        new MutationObserver(() => {
          if (window.__sawWait || location.pathname !== '/gen/2' || !app.hasAttribute('data-font-wait')) return;
          window.__sawWait = true;
          setTimeout(() => navigate('/'), 50);
        }).observe(app, { attributes: true, attributeFilter: ['data-font-wait'] }); }""")
    page.evaluate(SWITCH_QUIETLY, "maruburi")
    page.locator("#app .chapter-nav a").last.click()
    page.wait_for_function("() => window.__sawWait && location.pathname === '/' && !document.querySelector('#app .verse')", timeout=15_000)
    page.wait_for_timeout(1200)   # 한도(0.8초)가 지난 뒤
    state = page.evaluate("""() => { const app = document.getElementById('app');
        return { wait: app.hasAttribute('data-font-wait'), fallback: app.hasAttribute('data-body-font-fallback'), opacity: getComputedStyle(app).opacity }; }""")
    assert state == {"wait": False, "fallback": False, "opacity": "1"}, state
    ctx.close()


_PANELS = """() => { const d = document.getElementById('bookmark-drawer'), t = document.getElementById('type-sheet'); const a = document.activeElement;
  return { drawer: !d.hidden && !d.classList.contains('drawer-closing'), type: !t.hidden && !t.classList.contains('type-sheet-closing'),
           focus: a ? (a.id || a.className) : null }; }"""


@pytest.mark.parametrize("width, height, pinned", [(1133, 744, False), (1180, 820, True)], ids=["popover", "pinned"])
def test_글자_팝오버는_고정한_북마크_패널을_두고_그_위에_뜨고_북마크_팝오버는_바깥_누르기로_닫힌다(browser, width, height, pinned):
    """글자 팝오버는 오른쪽 열에 서지 않아 열린 오른쪽 패널을 닫지 않고 그 위에 뜬다(ADR-101 §6). 고정한 북마크 패널은 그대로 열려 있다.
    태블릿의 북마크 팝오버는 글자 단추를 누르는 것이 바깥 누르기라 닫힌다. 포커스는 글자 팝오버의 닫기로 간다. 닫히는 동안 글자 팝오버는
    눌리지 않고, 닫히면 포커스는 글자 단추로 돌아온다."""
    ctx = browser.new_context(viewport={"width": width, "height": height}, has_touch=True, is_mobile=True)
    ctx.add_init_script(CLEAR_APP_STORAGE + "localStorage.setItem('bible-cite-coachmark-seen', '1');"
                        + ("localStorage.setItem('bible-bookmark-pinned', '1');" if pinned else ""))
    page = ctx.new_page()
    page.goto(f"{BASE}/gen/1")
    wait_app_ready(page)
    if not page.evaluate("() => window.appHelpers.isTouchInput()"):
        ctx.close()
        pytest.skip("this Chromium does not report a coarse, non-hovering pointer")
    page.click("#page-title .title-bookmark-btn")
    page.wait_for_selector("#bookmark-drawer:not([hidden])")
    page.wait_for_timeout(400)
    mode = page.evaluate("() => document.getElementById('bookmark-drawer').dataset.sideMode")
    assert mode == ("dock" if pinned else "popover"), mode
    page.click("#page-title .title-type-btn")
    page.wait_for_function("() => document.activeElement && document.activeElement.id === 'type-sheet-close'")
    page.wait_for_timeout(450)
    assert page.evaluate(_PANELS) == {"drawer": pinned, "type": True, "focus": "type-sheet-close"}
    # Over the docked panel: the popover is what a press at its middle reaches
    on_top = page.evaluate("""() => { const r = document.getElementById('type-sheet').getBoundingClientRect();
      return document.getElementById('type-sheet').contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)); }""")
    assert on_top
    page.click("#type-sheet-close")
    closing = page.evaluate("() => { const t = document.getElementById('type-sheet'); return [t.inert, getComputedStyle(t).pointerEvents]; }")
    assert closing == [True, "none"], closing
    page.wait_for_selector("#type-sheet", state="hidden")
    assert page.evaluate("() => document.activeElement.classList.contains('title-type-btn')")
    assert page.evaluate(_PANELS)["drawer"] == pinned
    ctx.close()


def test_글자_팝오버가_열린_채_오른쪽_패널을_열면_팝오버가_닫힌다(browser):
    """오른쪽 패널을 열면 글자 팝오버는 닫힌다(ADR-101 §6). 키보드로 북마크 목록 단추를 눌러도 같다(바깥 누르기가 없다)."""
    ctx, page = _open_large(browser, "/gen/1", {"width": 1280, "height": 800})
    page.locator("#page-title .title-bookmark-btn").focus()
    page.keyboard.press("Enter")
    page.wait_for_selector("#bookmark-drawer[data-side-mode='dock']:not([hidden])")
    page.locator("#type-sheet").wait_for(state="hidden")
    ctx.close()


def _open_type_panel_with_audio(browser, viewport, touch):
    from .test_audio import _STUB_AUDIO
    opts = {"viewport": viewport, "service_workers": "block"}
    if touch:
        opts.update(has_touch=True, is_mobile=True, user_agent=IPHONE_UA)
    ctx = browser.new_context(**opts)
    ctx.add_init_script(CLEAR_APP_STORAGE)
    ctx.add_init_script(_STUB_AUDIO)
    page = ctx.new_page()
    page.route("**/data/audio/**", lambda route: route.fulfill(status=404))
    page.goto(f"{BASE}/gen/12")
    wait_app_ready(page)
    page.locator("#page-title > .title-type-btn").click()
    page.locator("#type-sheet").wait_for(state="visible")
    page.wait_for_timeout(400)   # the panel's slide-in ends
    return ctx, page


def _type_open(page):
    return page.evaluate("() => !document.getElementById('type-sheet').hidden")


def _space_plays(page):
    from .test_audio_continuous import _NATURAL_PLAYER
    page.evaluate(_NATURAL_PLAYER)
    page.evaluate("() => document.activeElement?.blur()")
    page.locator("body").press(" ")
    page.wait_for_timeout(300)
    return page.evaluate("() => window.__audio.paused") is False


@pytest.mark.parametrize("viewport", [{"width": 1280, "height": 800}, {"width": 1024, "height": 768}])
def test_큰_화면에서_글자_팝오버가_열린_채_단축키가_동작하고_검색_창으로_가면_팝오버가_닫힌다(browser, viewport):
    """글자 팝오버는 뒤를 막지 않는다(`modal: false`, ADR-101 §6). 열린 채 스페이스 키는 재생을 바꾸고 팝오버는 열린 채로 있다. 「/」와 「?」는
    위 막대의 검색 창으로 가고(ADR-091 §8, #1065), 초점이 위 막대로 가면 팝오버는 닫힌다. 그 아래로 내려오는 검색 도우미를 가리지 않게 한다.
    초점은 검색 창에 남는다. 팝오버 안의 단추에 초점이 있어도 같다."""
    ctx, page = _open_type_panel_with_audio(browser, viewport, False)
    assert page.locator("#type-sheet").get_attribute("data-side-mode") == "popover"
    assert _space_plays(page)
    assert _type_open(page)
    for key, row, from_panel in (("/", ".search-book-row", False), ("?", ".search-guide-head", True)):
        if not _type_open(page):
            page.keyboard.press("Escape")   # the search helper
            page.locator("#page-title > .title-type-btn").click()
            page.wait_for_function("() => document.activeElement?.id === 'type-sheet-close'")
            page.wait_for_timeout(300)
        if from_panel:
            page.locator("#type-sheet-close").focus()
        else:
            page.evaluate("() => document.activeElement?.blur()")
        page.keyboard.press(key)
        assert page.evaluate("document.activeElement.id") == "search-input"
        page.wait_for_selector(f"#search-panel:not([hidden]) {row}", timeout=5_000)
        page.locator("#type-sheet").wait_for(state="hidden")
        assert page.evaluate("document.activeElement.id") == "search-input"
    assert page.evaluate("() => location.pathname") == "/gen/12"
    ctx.close()


@pytest.mark.parametrize("panel", ["bookmark", "citations"])
def test_오른쪽_패널_위의_글자_팝오버는_Esc가_먼저_닫고_다음_Esc가_패널을_닫는다(browser, panel):
    """글자 팝오버는 열린 오른쪽 패널(북마크, 인용된 구절) 위에 뜨므로 맨 위의 층이다(ADR-101 §6). Esc 한 번은 팝오버만 닫고 패널은 그대로
    두며(초점은 글자 단추로 돌아간다), 다음 Esc가 패널을 닫는다. 북마크 패널은 초점이 패널 안에 있어도 한 번의 Esc가 두 층을 닫지 않는다.
    북마크 패널은 초점이 패널 밖에 있으면 Esc로 닫히지 않으므로(ADR-097 §9) 둘째 Esc는 패널 안에서 누른다. 인용된 구절은 초점이 글자 단추에
    있어도 닫힌다."""
    ctx = browser.new_context(viewport={"width": 1280, "height": 800})
    ctx.add_init_script(CLEAR_APP_STORAGE + "try { localStorage.setItem('bible-cite-coachmark-seen', '1'); } catch(_) {}")
    page = ctx.new_page()
    page.goto(f"{BASE}/{'gen/1' if panel == 'bookmark' else 'matt/16'}")
    wait_app_ready(page)
    if panel == "bookmark":
        page.click("#page-title .title-bookmark-btn")
        sel = "#bookmark-drawer"
    else:
        page.wait_for_selector(".cite-chip", timeout=10_000)
        page.click(".cite-chip")
        sel = "#cite-sheet"
    page.wait_for_selector(f"{sel}[data-side-mode='dock']:not([hidden])")
    page.wait_for_timeout(450)
    page.click("#page-title > .title-type-btn")
    page.wait_for_function("() => document.activeElement?.id === 'type-sheet-close'")
    page.wait_for_timeout(300)
    if panel == "bookmark":
        page.locator("#bookmark-drawer-close").focus()
    page.keyboard.press("Escape")
    page.locator("#type-sheet").wait_for(state="hidden")
    assert page.locator(sel).is_visible()
    assert page.evaluate("() => document.activeElement.classList.contains('title-type-btn')")
    if panel == "bookmark":
        page.locator("#bookmark-drawer-close").focus()
    page.keyboard.press("Escape")
    page.locator(sel).wait_for(state="hidden")
    ctx.close()


@pytest.mark.parametrize("key", ["/", "?"])
def test_휴대폰에서_글자_시트가_열린_채_단축키가_동작한다(browser, key):
    """휴대폰(키보드를 붙인 경우): 글자 시트도 뒤를 막지 않는다. 열린 채 스페이스 키는 재생을 바꾸고 시트는 열린 채로 있다. 「/」와
    「?」는 휴대폰 배치의 길대로 검색 화면의 입력 칸으로 가고, 화면을 옮기므로 시트는 닫힌다. 시트 안의 단추에 포커스가 있어도 같다."""
    ctx, page = _open_type_panel_with_audio(browser, {"width": 390, "height": 844}, True)
    assert page.locator("#type-sheet").get_attribute("data-side-mode") is None
    assert _space_plays(page)
    assert _type_open(page)
    page.locator("#type-sheet-close").focus()
    page.keyboard.press(key)
    page.wait_for_function("() => document.activeElement?.id === 'search-inpage-input'", timeout=5_000)
    assert page.evaluate("() => location.pathname") == "/search"
    assert not _type_open(page)
    ctx.close()
