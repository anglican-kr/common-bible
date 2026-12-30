"""E2E: install guide modal — per-platform content and entry point behavior."""

import pytest

from .conftest import install_row

BASE = "http://localhost:8080"

_IOS_SAFARI_UA = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) "
    "AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1"
)
_IOS_CHROME_UA = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) "
    "AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/123.0.0.0 Mobile/15E148 Safari/604.1"
)
_IOS16_CHROME_UA = (
    "Mozilla/5.0 (iPhone; CPU iPhone OS 16_6 like Mac OS X) "
    "AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/118.0.0.0 Mobile/15E148 Safari/604.1"
)
_ANDROID_UA = (
    "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36"
)
_ANDROID_WEBVIEW_UA = (
    "Mozilla/5.0 (Linux; Android 14; SM-S921N; wv) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Version/4.0 Chrome/124.0.0.0 Mobile Safari/537.36"
)
_KAKAOTALK_ANDROID_UA = _ANDROID_WEBVIEW_UA + ";KAKAOTALK 2410850"
_DESKTOP_UA = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36"
)


def _open_modal_body(browser, ua: str) -> str | None:
    """Launch a new context with the given UA, open the install modal, return body text."""
    ctx = browser.new_context(user_agent=ua)
    page = ctx.new_page()
    # 인앱브라우저는 첫 방문에도 안내가 저절로 열린다. 여기서는 프로필 메뉴에서 여는 길만 본다.
    page.add_init_script(
        "localStorage.setItem('bible-install-nudge', JSON.stringify({visits: 0, nextShow: 2, neverShow: true}));"
    )
    page.goto(BASE)
    page.wait_for_selector("#settings-anchor .profile-btn")
    btn = install_row(page)
    if btn.count() == 0:
        ctx.close()
        return None
    btn.click()
    page.wait_for_selector("#install-modal:not([hidden])")
    text = page.inner_text("#install-modal-body")
    ctx.close()
    return text


@pytest.mark.parametrize(
    "label,ua,must_contain,must_not_contain",
    [
        (
            "iOS Safari shows Add-to-Home-Screen guide",
            _IOS_SAFARI_UA,
            ["주소창의 왼쪽 끝에 있는 버튼", "홈 화면에 추가"],
            [],
        ),
        (
            "iOS 17 Chrome shows share-menu Add-to-Home-Screen guide",
            _IOS_CHROME_UA,
            ["Chrome", "홈 화면에 추가"],
            ["왼쪽 끝에 있는 버튼", "Safari에서만", "주소 복사"],
        ),
        (
            "iOS 16 Chrome prompts to open in Safari",
            _IOS16_CHROME_UA,
            ["Safari", "주소 복사"],
            ["왼쪽 끝에 있는 버튼"],
        ),
        (
            "Android shows install CTA",
            _ANDROID_UA,
            ["홈 화면에 추가"],
            [],
        ),
        (
            "KakaoTalk in-app browser offers to open the device browser",
            _KAKAOTALK_ANDROID_UA,
            ["카카오톡", "브라우저에서 열기", "주소 복사"],
            ["홈 화면에 추가"],
        ),
        (
            "Unknown web view only offers to copy the address",
            _ANDROID_WEBVIEW_UA,
            ["설치할 수 없습니다", "주소 복사"],
            ["브라우저에서 열기"],
        ),
        (
            "Desktop Chromium shows install CTA",
            _DESKTOP_UA,
            ["앱 설치"],
            [],
        ),
    ],
)
def test_install_guide_content(browser, label, ua, must_contain, must_not_contain):
    text = _open_modal_body(browser, ua)
    assert text is not None, f"[{label}] install entry point missing"
    for s in must_contain:
        assert s in text, f"[{label}] expected {s!r} in modal body"
    for s in must_not_contain:
        assert s not in text, f"[{label}] unexpected {s!r} in modal body"


# ── iOS Safari 슬라이더 (ADR-008 §5): iOS 26의 다섯 단계 ──────────────────────

_IOS_SAFARI_CAPTIONS = [
    "Safari 주소창의 왼쪽 끝에 있는 버튼을 누릅니다.",
    "메뉴에서 ‘공유’를 선택합니다.",
    "아래쪽의 ‘더 보기’를 누릅니다.",
    "펼쳐진 목록에서 ‘홈 화면에 추가’를 누릅니다.",
    "오른쪽 위의 ‘추가’를 누르면 홈 화면에 아이콘이 생깁니다.",
]


def _open_ios_safari_slider(browser, reduced_motion: str):
    ctx = browser.new_context(user_agent=_IOS_SAFARI_UA, reduced_motion=reduced_motion)
    page = ctx.new_page()
    page.add_init_script(
        "localStorage.setItem('bible-install-nudge', JSON.stringify({visits: 0, nextShow: 2, neverShow: true}));"
    )
    page.goto(BASE)
    page.wait_for_selector("#settings-anchor .profile-btn")
    page.evaluate("window.openInstallModal()")
    page.wait_for_selector("#install-modal:not([hidden]) .install-slide")
    return ctx, page


def test_ios_safari_slider_has_five_steps_with_pictures(browser):
    """다섯 장의 그림이 모두 읽히고, 점 다섯과 화살표 키가 다섯 단계를 돈다."""
    ctx, page = _open_ios_safari_slider(browser, "reduce")
    imgs = page.locator(".install-slide img")
    assert imgs.count() == 5
    for i in range(5):
        img = imgs.nth(i)
        assert img.get_attribute("src") == f"/assets/install-guide/ios26-step-{i + 1}.webp"
        assert img.get_attribute("alt")
        page.wait_for_function("(el) => el.complete && el.naturalWidth > 0", arg=img.element_handle())
        assert img.evaluate("(el) => [el.naturalWidth, el.naturalHeight]") == [1206, 1572]
    dots = page.locator(".install-dot")
    assert dots.count() == 5
    caption = page.locator(".install-step-caption")
    assert caption.inner_text() == f"1. {_IOS_SAFARI_CAPTIONS[0]}"
    dots.nth(0).focus()
    page.keyboard.press("ArrowLeft")   # 첫 장에서 왼쪽은 마지막 장으로 돈다
    assert caption.inner_text() == f"5. {_IOS_SAFARI_CAPTIONS[4]}"
    assert dots.nth(4).get_attribute("aria-selected") == "true"
    page.keyboard.press("ArrowRight")
    assert caption.inner_text() == f"1. {_IOS_SAFARI_CAPTIONS[0]}"
    for i in (2, 3, 1):
        dots.nth(i).click()
        assert caption.inner_text() == f"{i + 1}. {_IOS_SAFARI_CAPTIONS[i]}"
        assert page.locator(".install-slide").nth(i).get_attribute("aria-hidden") == "false"
    ctx.close()


def test_ios_safari_slider_advances_every_three_seconds(browser):
    """움직임을 줄이지 않았으면 3초마다 다음 장으로 넘어간다."""
    ctx, page = _open_ios_safari_slider(browser, "no-preference")
    page.wait_for_function(
        "() => document.querySelector('.install-step-caption').textContent.startsWith('2. ')", timeout=4500
    )
    ctx.close()


# ── 인앱브라우저 자동 전환 (maybeLeaveInAppBrowser, ADR-008 §7) ─────────────


def test_in_app_hand_off_keeps_the_page_readable(browser):
    """카카오톡 인앱브라우저는 첫 화면을 그린 뒤 전환을 한 번 시도하고,
    전환이 되지 않아도(테스트 브라우저는 kakaotalk:// 을 열지 못한다) 본문이 남아야 한다."""
    ctx = browser.new_context(user_agent=_KAKAOTALK_ANDROID_UA)
    page = ctx.new_page()
    page.goto(BASE + "/gen/1")
    page.wait_for_function("() => sessionStorage.getItem('bible-inapp-left') === '1'", timeout=5000)
    assert "한처음에" in page.inner_text("main#app")
    ctx.close()


def test_unknown_web_view_is_not_handed_off(browser):
    """이름을 모르는 웹뷰는 자동 전환하지 않는다 — 전환 주소를 처리하지 못하면 오류 화면이 뜬다."""
    ctx = browser.new_context(user_agent=_ANDROID_WEBVIEW_UA)
    page = ctx.new_page()
    page.goto(BASE + "/gen/1")
    page.wait_for_selector("#settings-anchor .profile-btn")
    page.wait_for_timeout(1500)
    assert page.evaluate("sessionStorage.getItem('bible-inapp-left')") is None
    ctx.close()


def test_failed_hand_off_opens_the_guide(browser):
    """전환을 시도했는데 화면이 그대로 보이면(테스트 브라우저는 kakaotalk:// 을 열지 못한다)
    첫 방문이어도 안내가 저절로 열려 「브라우저에서 열기」와 「주소 복사」를 보인다."""
    ctx = browser.new_context(user_agent=_KAKAOTALK_ANDROID_UA)
    page = ctx.new_page()
    page.goto(BASE + "/gen/1")
    page.wait_for_selector("#install-modal:not([hidden])", timeout=8000)
    text = page.inner_text("#install-modal-body")
    assert "브라우저에서 열기" in text and "주소 복사" in text
    ctx.close()


def test_unknown_web_view_gets_the_guide_on_first_visit(browser):
    """전환 주소가 없는 웹뷰는 첫 방문에 안내가 열린다."""
    ctx = browser.new_context(user_agent=_ANDROID_WEBVIEW_UA)
    page = ctx.new_page()
    page.goto(BASE + "/gen/1")
    page.wait_for_selector("#install-modal:not([hidden])", timeout=6000)
    text = page.inner_text("#install-modal-body")
    assert "주소 복사" in text and "브라우저에서 열기" not in text
    ctx.close()


def test_copy_falls_back_to_a_selectable_field(browser):
    """클립보드를 쓸 수 없는 웹뷰에서는 주소를 글상자에 보여 손으로 복사하게 한다."""
    ctx = browser.new_context(user_agent=_ANDROID_WEBVIEW_UA)
    page = ctx.new_page()
    page.add_init_script(
        "Object.defineProperty(navigator, 'clipboard', {value: {writeText: () => Promise.reject(new Error('denied'))}});"
        "document.execCommand = () => false;"
    )
    page.goto(BASE + "/gen/1")
    page.wait_for_selector("#install-modal:not([hidden])", timeout=6000)
    page.get_by_role("button", name="주소 복사").click()
    field = page.locator("#install-modal-body .install-url-field")
    field.wait_for()
    assert field.input_value() == BASE + "/gen/1"
    assert "길게 눌러" in page.inner_text("#install-modal-body")
    assert page.get_by_role("button", name="주소 복사").count() == 1
    ctx.close()


def test_marked_url_in_app_is_not_handed_off_again(browser):
    """「이미 넘긴 주소」 표시가 붙은 주소가 다시 인앱브라우저에서 열리면 전환하지 않고 안내를 연다.
    방문 횟수 규칙으로는 열리지 않을 상태여도 연다. 복사하는 주소에는 표시가 없다."""
    ctx = browser.new_context(user_agent=_KAKAOTALK_ANDROID_UA)
    page = ctx.new_page()
    page.add_init_script(
        "localStorage.setItem('bible-install-nudge', JSON.stringify({visits: 5, nextShow: 8, neverShow: false}));"
        "Object.defineProperty(navigator, 'clipboard', {value: {writeText: (t) => { window.__copied = t; return Promise.resolve(); }}});"
    )
    page.goto(BASE + "/gen/1?openExternalBrowser=1")
    page.wait_for_selector("#install-modal:not([hidden])", timeout=6000)
    assert page.evaluate("sessionStorage.getItem('bible-inapp-left')") is None
    assert "openExternalBrowser" in page.url
    page.get_by_role("button", name="주소 복사").click()
    page.wait_for_function("window.__copied !== undefined")
    assert page.evaluate("window.__copied") == BASE + "/gen/1"
    assert "주소를 복사했습니다" in page.inner_text("#install-modal-body [role=status]")
    ctx.close()


def test_android_naver_as_default_browser_is_an_ordinary_browser(browser):
    """넘긴 주소가 Android의 네이버 앱에서 열리면 그 기기의 기본 브라우저가 네이버 앱이다.
    네이버 앱은 「홈 화면에 추가」가 되므로 인앱브라우저 안내 대신 Android의 설치 안내를 보이고,
    표시를 지우며, 새로 고쳐도 다시 넘기지 않는다."""
    ua = _ANDROID_WEBVIEW_UA + " NAVER(inapp; search; 2000; 12.9.5)"
    ctx = browser.new_context(user_agent=ua)
    page = ctx.new_page()
    page.goto(BASE + "/gen/1?openExternalBrowser=1")
    page.wait_for_selector("#settings-anchor .profile-btn")
    assert page.url == BASE + "/gen/1"
    assert page.evaluate("window.install.detectPlatform()") == "android"
    page.reload()
    page.wait_for_selector("#settings-anchor .profile-btn")
    # 새로 고침은 두 번째 방문이라 Android의 일반 설치 안내가 열린다.
    page.wait_for_selector("#install-modal:not([hidden])", timeout=6000)
    text = page.inner_text("#install-modal-body")
    assert "홈 화면에 추가" in text and "설치할 수 없습니다" not in text
    assert page.evaluate("sessionStorage.getItem('bible-inapp-left')") is None
    assert page.url == BASE + "/gen/1"
    ctx.close()


def test_device_browser_drops_the_hand_off_mark(browser):
    """기기의 브라우저에 도착하면 표시를 주소에서 지운다."""
    ctx = browser.new_context(user_agent=_ANDROID_UA)
    page = ctx.new_page()
    page.goto(BASE + "/gen/1?openExternalBrowser=1")
    page.wait_for_selector("#settings-anchor .profile-btn")
    assert page.url == BASE + "/gen/1"
    ctx.close()


# ── 자동 넛지 (maybeShowInstallNudge) ────────────────────────────────────────

_NUDGE_KEY = "bible-install-nudge"


def _goto_and_wait(page, ua: str, nudge_state: dict | None = None) -> None:
    """주어진 UA·넛지 상태로 홈 화면을 로드하고 앱이 준비될 때까지 대기한다."""
    script = f"localStorage.setItem('{_NUDGE_KEY}', JSON.stringify({nudge_state!r}));" if nudge_state else f"localStorage.removeItem('{_NUDGE_KEY}');"
    page.add_init_script(script)
    page.goto(BASE)
    page.wait_for_selector("#settings-anchor .profile-btn")


def test_nudge_shows_on_second_visit_ios_safari(browser):
    """iOS Safari 2번째 방문 시 설치 안내 모달이 자동으로 노출돼야 한다.
    기본값 nextShow=2 라 첫 방문에는 뜨지 않고(검색 유입·크롤러 배려),
    돌아온 2번째 방문 독자에게 노출된다 (storage.js _loadNudgeState 주석)."""
    ctx = browser.new_context(user_agent=_IOS_SAFARI_UA)
    page = ctx.new_page()
    _goto_and_wait(page, _IOS_SAFARI_UA, {"visits": 1, "nextShow": 2})

    page.wait_for_selector("#install-modal:not([hidden])", timeout=4000)
    assert "홈 화면에 추가" in page.inner_text("#install-modal-body")
    ctx.close()


def test_옮겨_온_사용자에게는_첫_방문에도_뜨고_주소에_표시가_남지_않는다(browser):
    """bible.anglican.kr의 새 주소 안내는 `?from=bible`을 붙여 연다. 새 주소는 옮겨 오는 모두에게 첫 방문이라 표시가 없으면 뜨지 않는다(ADR-008)."""
    ctx = browser.new_context(user_agent=_IOS_SAFARI_UA)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/?from=bible")
        page.wait_for_selector("#install-modal:not([hidden])", timeout=6000)
        assert page.url.rstrip("/") == BASE
        assert "홈 화면에 추가" in page.inner_text("#install-modal-body")
        page.click("#install-modal-close")
        page.reload()
        page.wait_for_function("() => window.appVersion")
        page.wait_for_timeout(2000)
        assert page.locator("#install-modal").is_hidden(), "다시 불러오면 보통의 간격을 따른다"
    finally:
        ctx.close()


def test_옮겨_온_첫_방문에_서비스_워커가_화면을_다시_불러와도_안내가_다시_열린다(browser):
    """첫 방문에 화면을 받는 사이 새 빌드가 배포됐으면, 서비스 워커가 설치를 마치고 페이지를 맡을 때 앱이 화면을 다시 불러온다(ADR-067 §4).
    망이 느리면 안내가 열린 뒤이고, 표시는 이미 주소에 없다. 등록을 3초 늦춰 그 차례를 만들고, 화면이 받는 버전을 바꿔 다른 빌드로 만든다."""
    ctx = browser.new_context(user_agent=_IOS_SAFARI_UA, service_workers="allow")
    ctx.route("**/version.json", lambda route: route.fulfill(json={"version": "0.0.1", "data_formats": [1]}))
    ctx.add_init_script("""
        const register = ServiceWorkerContainer.prototype.register;
        ServiceWorkerContainer.prototype.register = function (...args) {
          return new Promise((done) => setTimeout(done, 3000)).then(() => register.apply(this, args));
        };
    """)
    page = ctx.new_page()
    try:
        page.goto(f"{BASE}/?from=bible")
        page.wait_for_selector("#install-modal:not([hidden])", timeout=6000)
        page.evaluate("() => { window.__first = true; }")
        page.wait_for_function("() => !window.__first && !!navigator.serviceWorker.controller", timeout=30000)
        page.wait_for_selector("#install-modal:not([hidden])", timeout=6000)
    finally:
        ctx.close()


def test_nudge_shows_on_second_visit_android(browser):
    """Android 2번째 방문 시 설치 안내 모달이 자동으로 노출돼야 한다."""
    ctx = browser.new_context(user_agent=_ANDROID_UA)
    page = ctx.new_page()
    _goto_and_wait(page, _ANDROID_UA, {"visits": 1, "nextShow": 2})

    page.wait_for_selector("#install-modal:not([hidden])", timeout=4000)
    assert "홈 화면에 추가" in page.inner_text("#install-modal-body")
    ctx.close()


def test_nudge_not_shown_on_first_visit(browser):
    """첫 방문(기본 상태)에는 넛지가 뜨지 않아야 한다 — nextShow=2 기본값.
    검색 유입·크롤러가 첫 렌더에서 가로막히지 않도록 한 의도된 동작."""
    ctx = browser.new_context(user_agent=_IOS_SAFARI_UA)
    page = ctx.new_page()
    _goto_and_wait(page, _IOS_SAFARI_UA)
    page.wait_for_timeout(2500)
    assert page.locator("#install-modal").get_attribute("hidden") is not None
    ctx.close()


def test_nudge_not_shown_on_second_visit(browser):
    """첫 방문 후 모달을 닫으면 2번째 방문에서는 노출되지 않아야 한다."""
    # visits=1, nextShow=4 → 2번째 방문(visits=2)에서는 미노출
    ctx = browser.new_context(user_agent=_IOS_SAFARI_UA)
    page = ctx.new_page()
    _goto_and_wait(page, _IOS_SAFARI_UA, {"visits": 1, "nextShow": 4})

    page.wait_for_timeout(2500)
    assert page.locator("#install-modal").get_attribute("hidden") is not None
    ctx.close()


def test_nudge_not_shown_on_third_visit(browser):
    """3번째 방문에서도 넛지가 다시 노출되지 않아야 한다."""
    ctx = browser.new_context(user_agent=_IOS_SAFARI_UA)
    page = ctx.new_page()
    _goto_and_wait(page, _IOS_SAFARI_UA, {"visits": 2, "nextShow": 4})

    page.wait_for_timeout(2500)
    assert page.locator("#install-modal").get_attribute("hidden") is not None
    ctx.close()


def test_nudge_shows_again_after_three_visits(browser):
    """첫 노출 후 3회 이상 방문하면 넛지가 다시 표시돼야 한다."""
    # visits=3, nextShow=4 → 4번째 방문(visits=4 >= nextShow=4)에서 노출
    ctx = browser.new_context(user_agent=_IOS_SAFARI_UA)
    page = ctx.new_page()
    _goto_and_wait(page, _IOS_SAFARI_UA, {"visits": 3, "nextShow": 4})

    page.wait_for_selector("#install-modal:not([hidden])", timeout=4000)
    ctx.close()


def test_nudge_not_shown_when_installed(browser):
    """standalone 모드(이미 설치됨)에서는 자동 넛지가 표시되지 않아야 한다."""
    ctx = browser.new_context(user_agent=_IOS_SAFARI_UA)
    page = ctx.new_page()
    page.add_init_script("""
        const orig = window.matchMedia.bind(window);
        window.matchMedia = (q) => {
            if (q && q.includes('display-mode: standalone')) {
                return {
                    matches: true, media: q,
                    addEventListener() {}, removeEventListener() {},
                    addListener() {}, removeListener() {},
                    dispatchEvent() { return false; }
                };
            }
            return orig(q);
        };
        localStorage.removeItem('bible-install-nudge');
    """)
    page.goto(BASE)
    page.wait_for_selector("#settings-anchor .profile-btn")

    page.wait_for_timeout(2500)
    assert page.locator("#install-modal").get_attribute("hidden") is not None
    ctx.close()


def test_nudge_not_shown_for_desktop(browser):
    """데스크톱 환경에서는 자동 넛지가 표시되지 않아야 한다."""
    ctx = browser.new_context(user_agent=_DESKTOP_UA)
    page = ctx.new_page()
    page.add_init_script("localStorage.removeItem('bible-install-nudge');")
    page.goto(BASE)
    page.wait_for_selector("#settings-anchor .profile-btn")

    page.wait_for_timeout(2500)
    assert page.locator("#install-modal").get_attribute("hidden") is not None
    ctx.close()


def test_nudge_updates_next_show_after_display(browser):
    """넛지 표시 후 localStorage의 nextShow가 visits+3으로 갱신돼야 한다."""
    ctx = browser.new_context(user_agent=_IOS_SAFARI_UA)
    page = ctx.new_page()
    _goto_and_wait(page, _IOS_SAFARI_UA, {"visits": 1, "nextShow": 2})

    page.wait_for_selector("#install-modal:not([hidden])", timeout=4000)

    state = page.evaluate(f"() => JSON.parse(localStorage.getItem('{_NUDGE_KEY}') || 'null')")
    assert state is not None
    assert state["nextShow"] == state["visits"] + 3
    ctx.close()


# ── "다시 열지 않음" 체크박스 ───────────────────────────────────────────────────


def test_never_show_checkbox_renders_in_ios_safari_modal(browser):
    """iOS Safari 모달에 '다시 열지 않음' 체크박스가 렌더링돼야 한다."""
    ctx = browser.new_context(user_agent=_IOS_SAFARI_UA)
    page = ctx.new_page()
    _goto_and_wait(page, _IOS_SAFARI_UA, {"visits": 1, "nextShow": 2})

    page.wait_for_selector("#install-modal:not([hidden])", timeout=4000)
    checkbox = page.locator("#install-never-show")
    assert checkbox.count() == 1
    assert not checkbox.is_checked()
    ctx.close()


def test_never_show_checkbox_renders_in_android_modal(browser):
    """Android 모달에 '다시 열지 않음' 체크박스가 렌더링돼야 한다."""
    ctx = browser.new_context(user_agent=_ANDROID_UA)
    page = ctx.new_page()
    _goto_and_wait(page, _ANDROID_UA, {"visits": 1, "nextShow": 2})

    page.wait_for_selector("#install-modal:not([hidden])", timeout=4000)
    assert page.locator("#install-never-show").count() == 1
    ctx.close()


def test_never_show_checked_sets_flag_on_close(browser):
    """체크박스 체크 후 닫기 버튼 클릭 시 localStorage에 neverShow=true가 저장돼야 한다."""
    ctx = browser.new_context(user_agent=_IOS_SAFARI_UA)
    page = ctx.new_page()
    _goto_and_wait(page, _IOS_SAFARI_UA, {"visits": 1, "nextShow": 2})

    page.wait_for_selector("#install-modal:not([hidden])", timeout=4000)
    page.locator("#install-never-show").check()
    page.locator("#install-modal-close").click()
    page.wait_for_selector("#install-modal", state="hidden")

    state = page.evaluate(f"() => JSON.parse(localStorage.getItem('{_NUDGE_KEY}') || 'null')")
    assert state is not None
    assert state["neverShow"] is True
    ctx.close()


def test_never_show_unchecked_does_not_set_flag(browser):
    """체크박스 미체크 상태에서 닫으면 neverShow 플래그가 설정되지 않아야 한다."""
    ctx = browser.new_context(user_agent=_IOS_SAFARI_UA)
    page = ctx.new_page()
    _goto_and_wait(page, _IOS_SAFARI_UA, {"visits": 1, "nextShow": 2})

    page.wait_for_selector("#install-modal:not([hidden])", timeout=4000)
    page.locator("#install-modal-close").click()
    page.wait_for_selector("#install-modal", state="hidden")

    state = page.evaluate(f"() => JSON.parse(localStorage.getItem('{_NUDGE_KEY}') || 'null')")
    assert state is None or not state.get("neverShow")
    ctx.close()


def test_never_show_flag_prevents_future_nudge(browser):
    """neverShow=true가 저장된 상태에서는 첫 방문이라도 넛지가 표시되지 않아야 한다."""
    ctx = browser.new_context(user_agent=_IOS_SAFARI_UA)
    page = ctx.new_page()
    page.add_init_script(
        f"localStorage.setItem('{_NUDGE_KEY}', JSON.stringify({{visits:1,nextShow:2,neverShow:true}}));"
    )
    page.goto(BASE)
    page.wait_for_selector("#settings-anchor .profile-btn")

    page.wait_for_timeout(2500)
    assert page.locator("#install-modal").get_attribute("hidden") is not None
    ctx.close()


def test_standalone_mode_hides_install_entry(browser):
    """In standalone (already installed) mode the install button must not appear."""
    ctx = browser.new_context(user_agent=_DESKTOP_UA)
    page = ctx.new_page()
    page.add_init_script("""
        const orig = window.matchMedia.bind(window);
        window.matchMedia = (q) => {
            if (q && q.includes('display-mode: standalone')) {
                return {
                    matches: true, media: q,
                    addEventListener() {}, removeEventListener() {},
                    addListener() {}, removeListener() {},
                    dispatchEvent() { return false; }
                };
            }
            return orig(q);
        };
    """)
    page.goto(BASE)
    page.wait_for_selector("#settings-anchor .profile-btn")
    rows = install_row(page).count()
    ctx.close()
    assert rows == 0, "standalone mode must hide the install entry"
