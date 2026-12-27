"""설치 안내 창(ios-safari 분기)을 열어 단계마다 찍는다. 밝은 테마와 어두운 테마. 그림과 `objectPosition`을 고친 뒤
누를 곳이 슬라이더(높이 300px)에 들어오는지 눈으로 확인하는 데 쓴다(ADR-008 §5).

사용: python in_modal.py <base_url> <font_dir> <out_png>
- base_url: 이 작업 폴더를 연 scripts/serve.py(예: http://localhost:8931).
- font_dir: Pretendard-*.woff2가 있는 폴더(capture_bg.py와 같다).
"""
import sys
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

sys.path.insert(0, str(Path(__file__).resolve().parent))
import capture_bg as cb  # noqa: E402


def main():
    base, font_dir, out = sys.argv[1].rstrip("/"), Path(sys.argv[2]), Path(sys.argv[3])
    shots = []
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        for scheme in ("light", "dark"):
            ctx = browser.new_context(viewport={"width": 390, "height": 844}, device_scale_factor=2, is_mobile=True,
                                      has_touch=True, bypass_csp=True, locale="ko-KR", color_scheme=scheme,
                                      reduced_motion="reduce", user_agent=cb.IOS_UA, service_workers="block")
            ctx.route(cb.ANALYTICS_URL, lambda r: r.fulfill(status=204, body=""))
            cb.route_fonts(ctx, font_dir)
            ctx.add_init_script('localStorage.setItem("bible-install-nudge", JSON.stringify({neverShow: true, visits: 1, nextShow: 99}));')
            page = ctx.new_page()
            page.goto(base + "/")
            page.add_style_tag(content=cb.FONT_CSS)
            page.wait_for_function(cb.LAUNCH_GONE, timeout=15000)
            page.wait_for_timeout(1500)
            page.evaluate("window.openInstallModal()")
            page.wait_for_timeout(800)
            page.evaluate("""() => { for (const e of document.querySelectorAll('*')) {
                if (getComputedStyle(e).fontFamily.includes('-apple-system')) e.style.setProperty('font-family', '"PretendardLocal", sans-serif', 'important'); } }""")
            dots = page.locator(".install-dot")
            if dots.count() == 0:
                sys.exit(f"{scheme}: the install modal shows no slider (is the page detected as ios-safari?)")
            for i in range(dots.count()):
                dots.nth(i).click()
                page.wait_for_timeout(500)
                path = out.parent / f".in-modal-{scheme}-{i + 1}.png"
                page.locator("#install-modal").screenshot(path=str(path))
                shots.append(path)
            ctx.close()
        browser.close()
    ims = [Image.open(s).convert("RGB") for s in shots]
    n = len(ims) // 2
    w, h = max(i.width for i in ims), max(i.height for i in ims)
    gap = 24
    sheet = Image.new("RGB", (n * w + (n + 1) * gap, 2 * h + 3 * gap), (128, 128, 128))
    for k, im in enumerate(ims):
        r, c = divmod(k, n)
        sheet.paste(im, (gap + c * (w + gap), gap + r * (h + gap)))
    sheet.save(out)
    for s in shots:
        s.unlink()
    print("saved", out)


if __name__ == "__main__":
    main()
