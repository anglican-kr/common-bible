"""3.0 앱의 홈 화면을 휴대폰 크기(폭 402pt, 3배)로 찍어 설치 안내 그림의 바탕으로 쓴다.

사용: python capture_bg.py <base_url> <out_dir> <font_dir>
- font_dir: Pretendard-{Regular,Medium,SemiBold,Bold}.woff2가 있는 폴더(저장소에 넣지 않는다).
- 구글 애널리틱스 요청은 tests/e2e/conftest.py의 ANALYTICS_HOSTS처럼 로컬에서 응답한다.
- 설치 안내가 저절로 열리지 않게 "다시 열지 않음" 상태로 연다.
"""
import re
import sys
from pathlib import Path

from playwright.sync_api import sync_playwright

ANALYTICS_HOSTS = ("*.googletagmanager.com", "*.google-analytics.com", "*.google.com",
                   "*.g.doubleclick.net", "www.google.co.kr")
ANALYTICS_URL = re.compile(
    "^https?://(" + "|".join(re.escape(h).replace(r"\*", "[^/:?#@]*") for h in ANALYTICS_HOSTS) + r")(:\d+)?(/|$)")

# Safari(iOS 26, 탭 배치 "간결")에서 웹 페이지가 차지하는 높이: 상태 막대(62pt) 아래에서 떠 있는 주소 막대 위까지.
VIEW_H = 728
IOS_UA = ("Mozilla/5.0 (iPhone; CPU iPhone OS 26_1 like Mac OS X) AppleWebKit/605.1.15 "
          "(KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1")
# 시작 화면이 사라지기 시작했는지(움직임 줄이기에서는 애니메이션이 없어 요소가 남는다).
LAUNCH_GONE = '(() => { const l = document.getElementById("launch-screen"); return !l || l.classList.contains("fade-out"); })()'
FONT_HOST = "https://fonts.install-guide.local/"
# iPhone에서는 앱이 시스템 글꼴(SF, Apple SD Gothic Neo)로 그려진다. 이 기계에는 없으니 가장 가까운 Pretendard(OFL)로 바꾼다.
FONT_CSS = "".join(
    f'@font-face {{ font-family: "PretendardLocal"; font-weight: {w}; src: url("{FONT_HOST}Pretendard-{n}.woff2"); }}'
    for w, n in ((400, "Regular"), (500, "Medium"), (600, "SemiBold"), (700, "Bold"))
) + ':root, :root * { --font-system: "PretendardLocal", sans-serif !important; }'


def route_fonts(ctx, font_dir: Path):
    def handle(route):
        name = route.request.url.removeprefix(FONT_HOST).split("?", 1)[0]
        if Path(name).name != name or not (font_dir / name).is_file():   # plain file names in font_dir only
            route.fulfill(status=404, body="")
            return
        route.fulfill(status=200, body=(font_dir / name).read_bytes(), content_type="font/woff2",
                      headers={"access-control-allow-origin": "*"})
    ctx.route(FONT_HOST + "*", handle)


def main():
    base, out, font_dir = sys.argv[1].rstrip("/"), Path(sys.argv[2]), Path(sys.argv[3])
    out.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        ctx = browser.new_context(viewport={"width": 402, "height": VIEW_H}, device_scale_factor=3,
                                  is_mobile=True, has_touch=True, bypass_csp=True, locale="ko-KR",
                                  color_scheme="light", user_agent=IOS_UA,
                                  service_workers="block")  # 서비스 워커가 글꼴 요청을 가로채면 route가 받지 못한다
        ctx.route(ANALYTICS_URL, lambda r: r.fulfill(status=204, body=""))
        route_fonts(ctx, font_dir)
        ctx.add_init_script('localStorage.setItem("bible-install-nudge", JSON.stringify({neverShow: true, visits: 1, nextShow: 99}));')
        page = ctx.new_page()
        page.goto(base + "/")
        page.add_style_tag(content=FONT_CSS)
        # 시작 화면(#launch-screen)이 사라진 뒤 2.5초를 기다린다.
        page.wait_for_function(LAUNCH_GONE, timeout=15000)
        page.wait_for_timeout(2500)
        # 시스템 글꼴을 쓰는 요소마다 글꼴을 바꾼다(변수만 바꾸면 이미 계산된 값을 물려받는 요소가 남는다).
        page.evaluate("""() => { for (const e of document.querySelectorAll('*')) {
            if (getComputedStyle(e).fontFamily.includes('-apple-system')) e.style.setProperty('font-family', '"PretendardLocal", sans-serif', 'important'); } }""")
        page.wait_for_timeout(800)
        ok = page.evaluate('document.fonts.check("16px PretendardLocal")')
        page.screenshot(path=str(out / "bg-home.png"))
        print("saved home; font loaded:", ok)
        browser.close()


if __name__ == "__main__":
    main()
