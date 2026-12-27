"""mock.html의 다섯 단계를 headless Chromium으로 찍어 설치 안내 그림을 만든다(ADR-008 §5).

사용: python render.py <work_dir> <out_dir> [--assets]
- work_dir: capture_bg.py가 만든 bg-home.png와 fonts/Pretendard-*.woff2가 있는 폴더(저장소 밖).
- out_dir에 full-N.png(402x874pt 화면 전체, 3배)와 step-N.png(1206x1572, 524pt 높이로 자른 것)를 쓴다.
- --assets를 주면 잘라 낸 그림을 WebP로 바꿔 assets/install-guide/ios26-step-N.webp에 쓴다.
"""
import sys
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
HOST = "https://install-guide.local/"
SCALE = 3
CROP_H = 524  # pt; 1206x1572, 2.x의 실제 화면 캡처(1206x1573)와 거의 같은 비율
# 단계마다 자르는 위치(위 끝, pt). js/app/install.js의 `objectPosition`과 함께 정해, 누를 곳이 설치 안내 창의
# 슬라이더(높이 300px)에 들어오게 한다.
CROP_TOP = {1: 874 - CROP_H, 2: 200, 3: 874 - CROP_H, 4: 40, 5: 40}
STEPS = tuple(CROP_TOP)
WEBP_QUALITY = 82


def serve(work: Path):
    def handle(route):
        name = route.request.url.removeprefix(HOST).split("?", 1)[0]
        if name == "mock.html":
            path, ctype = HERE / name, "text/html"
        elif name == "icon-512-maskable.png":
            path, ctype = REPO / "assets/icons" / name, "image/png"
        elif name.startswith("fonts/") and Path(name[len("fonts/"):]).name == name[len("fonts/"):]:
            path, ctype = work / name, "font/woff2"
        elif Path(name).name == name:
            path, ctype = work / name, "image/png"
        else:   # plain file names only: nothing outside the work folder
            route.fulfill(status=404, body="")
            return
        if not path.is_file():
            route.fulfill(status=404, body="")
            return
        route.fulfill(status=200, body=path.read_bytes(), content_type=ctype)
    return handle


def main():
    work, out = Path(sys.argv[1]), Path(sys.argv[2])
    to_assets = "--assets" in sys.argv[3:]
    out.mkdir(parents=True, exist_ok=True)
    bg = Image.open(work / "bg-home.png").convert("RGB")
    top = "#%02x%02x%02x" % bg.getpixel((bg.width // 2, 2))
    bottom = "#%02x%02x%02x" % bg.getpixel((bg.width // 2, bg.height - 2))
    with sync_playwright() as p:
        browser = p.chromium.launch(headless=True)
        ctx = browser.new_context(viewport={"width": 402, "height": 874}, device_scale_factor=SCALE)
        ctx.route(HOST + "**", serve(work))
        page = ctx.new_page()
        for step in STEPS:
            page.goto(f"{HOST}mock.html?step={step}&top={top.replace('#', '%23')}&bottom={bottom.replace('#', '%23')}")
            page.wait_for_selector("body[data-ready]")
            page.evaluate("document.fonts.ready")
            page.wait_for_timeout(300)
            full = out / f"full-{step}.png"
            page.screenshot(path=str(full))
            y = CROP_TOP[step] * SCALE
            crop = Image.open(full).convert("RGB").crop((0, y, 402 * SCALE, y + CROP_H * SCALE))
            crop.save(out / f"step-{step}.png")
            if to_assets:
                dest = REPO / "assets/install-guide" / f"ios26-step-{step}.webp"
                dest.parent.mkdir(parents=True, exist_ok=True)
                crop.save(dest, "WEBP", quality=WEBP_QUALITY, method=6)
                print("step", step, dest.relative_to(REPO), dest.stat().st_size, "bytes")
            else:
                print("step", step)
        browser.close()


if __name__ == "__main__":
    main()
