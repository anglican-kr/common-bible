#!/usr/bin/env python3
"""앱을 여는 데 걸리는 시간을 잰다(tools/perf/README.md).

    python tools/perf/measure.py <사이트> <경로> [--cold | --warm] [--runs 5] [--cpu 4] [--width 390]

- --warm(기본): 서비스 워커가 셸을 답하는 재방문. --cold: 서비스 워커가 없는 첫 방문.
- 네트워크는 느린 4G를 흉내 낸다(지연 150ms, 1.6Mbps). CPU는 --cpu배 느리게 한다.
  페이지의 요청에만 적용되고, 서비스 워커가 네트워크로 보내는 요청은 느려지지 않는다.
- 구글 애널리틱스 주소의 이름을 풀지 못하게 해, 운영 사이트를 재어도 방문이 기록되지 않는다.
"""

import argparse
import json
import os
import statistics

from playwright.sync_api import Error, sync_playwright

# tests/e2e/conftest.py의 ANALYTICS_HOSTS와 같다. 한쪽을 고치면 다른 쪽도 고친다
ANALYTICS_HOSTS = ("*.googletagmanager.com", "*.google-analytics.com", "*.google.com", "*.g.doubleclick.net", "www.google.co.kr")
RULES = ", ".join([*(f"MAP {host} ~NOTFOUND" for host in ANALYTICS_HOSTS), "MAP perf.test 127.0.0.1"])
SLOW_4G = {"offline": False, "latency": 150, "downloadThroughput": 1.6e6 / 8, "uploadThroughput": 750e3 / 8}
PHONE_MAX_WIDTH = 700
# tests/e2e/conftest.py의 ANALYTICS_PROBE_URL과 같다. 측정 ID도 방문 내용도 싣지 않아, 구글까지 가더라도 기록되지 않는다
ANALYTICS_PROBE_URL = "https://www.google-analytics.com/e2e-guard-check"

# 첫 화면의 글이 #app에 처음 나타난 때와, 런치 스크린이 옅어지기 시작한 때를 적는다
WATCH = """
window.__perf = { long: [] };
new PerformanceObserver((list) => { for (const e of list.getEntries()) __perf.long.push(e.duration); }).observe({ type: "longtask", buffered: true });
new MutationObserver(() => {
  const now = performance.now();
  if (!__perf.fade && document.getElementById("launch-screen")?.classList.contains("fade-out")) __perf.fade = now;
  if (!__perf.content && document.getElementById("app")?.textContent.trim().length > 20) __perf.content = now;
}).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] });
"""
READ = """() => {
  const own = performance.getEntriesByType("resource").filter((e) => e.name.startsWith(location.origin));
  return {
    "첫 페인트": performance.getEntriesByName("first-contentful-paint")[0]?.startTime ?? 0,
    "본문": __perf.content, "런치 스크린 끝": __perf.fade,
    "막힌 시간": __perf.long.reduce((sum, d) => sum + Math.max(0, d - 50), 0),
    "JS 파일": own.filter((e) => /\\.js(\\?|$)/.test(e.name)).length,
    controlled: !!navigator.serviceWorker?.controller,
  };
}"""


def browser_env():
    """프록시를 거치는 요청은 프록시가 이름을 풀어 RULES가 적용되지 않는다. 구글 애널리틱스 주소와 perf.test는 프록시를 거치지 않게 한다."""
    kept = [v for v in (os.environ.get("no_proxy"), os.environ.get("NO_PROXY")) if v]
    no_proxy = ",".join(dict.fromkeys([*kept, *ANALYTICS_HOSTS, "perf.test"]))
    return {**os.environ, "no_proxy": no_proxy, "NO_PROXY": no_proxy}


def check_analytics_blocked(browser):
    """구글 애널리틱스로 가는 요청이 브라우저를 떠나지 않는지 본다. 운영체제나 자동 설정 파일로 프록시를 정한 기기에서는 떠날 수 있다."""
    page = browser.new_page()
    try:
        page.goto(ANALYTICS_PROBE_URL, timeout=10_000)
    except Error as error:
        if "ERR_NAME_NOT_RESOLVED" in str(error):
            page.close()
            return
    raise SystemExit("이 기기에서는 구글 애널리틱스로 가는 요청이 막히지 않아 재지 않는다. 프록시 설정을 확인한다")


def open_once(context, url, cpu):
    page = context.new_page()
    failed = []   # 받지 못한 데이터. 실패 화면의 글도 「본문」으로 재어지므로 하나라도 있으면 그 값을 쓰지 않는다
    is_data = lambda address: "/data/" in address and address.split("?")[0].endswith(".json")
    page.on("response", lambda r: failed.append(r.url) if r.status >= 400 and is_data(r.url) else None)
    page.on("requestfailed", lambda r: failed.append(r.url) if is_data(r.url) else None)
    page.add_init_script(WATCH)
    cdp = context.new_cdp_session(page)
    cdp.send("Network.enable")
    cdp.send("Performance.enable")
    cdp.send("Network.emulateNetworkConditions", SLOW_4G)
    cdp.send("Emulation.setCPUThrottlingRate", {"rate": cpu})
    page.goto(url, wait_until="load", timeout=60_000)
    page.wait_for_function("() => window.__perf.fade && window.__perf.content", timeout=30_000)
    page.wait_for_timeout(1_200)   # 첫 화면 뒤의 작업(스타일 계산, 서비스 워커 등록)까지 센다
    if failed or page.locator("#app .state-action").count():   # `.state-action`은 전체 화면 실패의 단추다(views.js `commitFailure`)
        raise SystemExit(f"화면을 제대로 열지 못했다. 주소와 데이터 폴더를 확인한다 {failed}")
    result = page.evaluate(READ)
    metrics = {m["name"]: m["value"] * 1000 for m in cdp.send("Performance.getMetrics")["metrics"]}
    result |= {"스타일": metrics["RecalcStyleDuration"], "레이아웃": metrics["LayoutDuration"],
               "스크립트": metrics["ScriptDuration"], "작업 전체": metrics["TaskDuration"]}
    page.close()
    return result


def install_service_worker(context, url):
    """서비스 워커가 페이지를 맡을 때까지 연다. 워커의 빌드가 화면과 다르면 앱이 화면을 다시 불러오고(ADR-067 §4), 그동안에는 물음이 실패할 수 있다."""
    page = context.new_page()
    page.goto(url, wait_until="load", timeout=60_000)
    for _ in range(80):
        page.wait_for_timeout(500)
        try:
            if page.evaluate("() => !!navigator.serviceWorker.controller && performance.now() > 1500"):
                page.close()
                return
        except Error:
            pass
    raise SystemExit("서비스 워커가 40초 안에 페이지를 맡지 않았다")


def main():
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("site")
    parser.add_argument("path")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--cold", action="store_true")
    mode.add_argument("--warm", action="store_true")
    parser.add_argument("--runs", type=int, default=5)
    parser.add_argument("--cpu", type=float, default=4)
    parser.add_argument("--width", type=int, default=390)
    args = parser.parse_args()
    url = args.site.rstrip("/") + args.path
    phone = args.width < PHONE_MAX_WIDTH
    options = {"viewport": {"width": args.width, "height": 844}, "is_mobile": phone, "has_touch": phone, "locale": "ko-KR",
               "device_scale_factor": 2, "ignore_https_errors": True}
    with sync_playwright() as p:
        browser = p.chromium.launch(args=[f"--host-resolver-rules={RULES}", "--ignore-certificate-errors"],
                                    env=browser_env())
        check_analytics_blocked(browser)
        results = []
        if args.cold:
            for _ in range(args.runs):
                context = browser.new_context(service_workers="block", **options)
                results.append(open_once(context, url, args.cpu))
                context.close()
        else:
            context = browser.new_context(**options)
            install_service_worker(context, url)
            results = [open_once(context, url, args.cpu) for _ in range(args.runs)]
            if not all(r["controlled"] for r in results):
                raise SystemExit("서비스 워커가 답하지 않은 실행이 있다")
        browser.close()
    medians = {key: round(statistics.median(r[key] for r in results)) for key in results[0] if key != "controlled"}
    print(json.dumps({"경로": args.path, "방문": "첫" if args.cold else "재", "횟수": args.runs, "폭": args.width, **medians}, ensure_ascii=False))


if __name__ == "__main__":
    main()
