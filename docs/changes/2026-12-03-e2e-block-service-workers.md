---
date: 2026-12-03
branch: fix/e2e-block-service-workers
pr: 781
title: "fix: e2e 컨텍스트는 서비스 워커를 막고 시작"
---

## 요약

e2e의 컨텍스트가 따로 정하지 않으면 서비스 워커를 막게 했다(`tests/e2e/conftest.py`의 `browser`가 `browser.new_context`를 감싸 `service_workers="block"`을 넣는다). #774가 known-issues §80을 고친 뒤로 로컬 서버에서도 워커가 처음 방문에 설치를 마치고 화면을 넘겨받는다. 앱은 그때(`controllerchange`) 화면을 다시 불러, 워커를 막지 않은 시험이 도중에 새로 고쳐지며 아무 때나 실패했다(다른 PR의 전체 e2e에서 80건, 2026-12-02). 워커를 막고 돌리면 알려진 실패 4건만 남았다.

- `desktop_context`, `mobile_context`, pytest-playwright의 `context`와 `page`, 시험이 직접 부르는 `browser.new_context()`가 모두 이 감싸기를 거친다. 전에는 Chromium이 아닐 때만 감싸 `guard_analytics`를 실행했다. 이제 어느 브라우저든 감싸고, `guard_analytics`는 전처럼 Chromium이 아닐 때만 실행한다.
- 워커가 보내는 요청은 `route`를 거치지 않는다. 워커를 막으면 Chromium이 아닌 브라우저에서 e2e가 워커를 거쳐 구글로 요청을 보낼 길도 닫힌다(known-issues §97). §97은 닫지 않았다. pytest 밖의 임시 스크립트와 워커를 허용한 시험에는 그대로 남는다.
- 시험이 `browser_type.launch`로 따로 띄운 브라우저는 감싸기를 거치지 않는다. 앱을 여는 `test_safe_area_sides.py`의 스크롤바 시험은 컨텍스트에 `service_workers="block"`을 직접 넘긴다. 이 시험은 2초쯤에 끝나고 워커가 화면을 넘겨받는 때도 2초 안팎이라 새로 고침과 겹칠 수 있다(리뷰 지적, 세 번 돌려 실패는 재현하지 못했다). `test_analytics_guard.py`의 나머지 둘은 `about:blank`만 열어 워커가 생기지 않는다.
- `test_top_bar.py::test_bible_tab_returns_to_reading_then_to_the_book_list`가 #729부터 늘 실패했다. 앱은 맞게 읽던 책(요한복음) 카드에 포커스를 주는데, #729 뒤로 읽던 책 카드의 주소가 읽던 장(`/john/3?resume=1`)이 되어 시험이 기다리는 `href === '/john'`이 오지 않았다. 시험이 책을 `data-book-id`로 보게 고쳤다.
- `docs/topics/platform.md` §80의 해소 기록이 「e2e는 여전히 서비스 워커를 막고 돈다」고 적었는데 사실이 아니었다. 고침 뒤에 생긴 일과 지금의 기본값으로 바꿨다.

## 구현하며 정함(위임)

- **넘긴 값은 `None`이라도 그대로 둔다**(`kwargs.setdefault`). Playwright Python에서 `service_workers=None`은 값을 넘기지 않은 것과 같아 브라우저 기본값인 허용(`"allow"`)이 된다. 다른 안은 `None`도 막기로 바꾸는 것인데, 「허용」을 뜻하고 넘긴 값을 감싸기가 바꾸면 헷갈린다.
- **`test_a11y_axe.py`의 `_open`은 기본값을 따르게 했다.** `block_sw=False`일 때 `None`을 넘겨 워커를 허용했는데, `block_sw=True`로 부르는 곳은 처음(bf859668)부터 없었다. 접근성 검사는 워커와 상관이 없고, 허용해 두면 위의 새로 고침에 걸린다. 그래서 인자를 없애고 기본값(막기)을 따르게 했다. 다른 안은 `None`을 그대로 두는 것(허용, 새로 고침에 걸린다)이다.
- **워커를 허용하도록 바꾼 시험은 없다.** 업데이트 토스트(`test_update_toast.py`)는 `navigator.serviceWorker.register`를 흉내 내고 이미 워커를 막는다. 오프라인 시험(`test_audio.py`, `test_settings.py`의 오프라인 저장)도 워커를 막고 그 일을 시험이 대신한다. `test_office_rite.py`의 오프라인 칩은 이미 받은 데이터만 쓴다. 진짜 워커를 쓰는 시험은 없었다.
- 기본값이 듣는지 보는 시험을 `test_analytics_guard.py`에 더했다(`test_contexts_block_service_workers_unless_a_test_allows_them`). 기본값에서는 5초 뒤에도 워커가 화면을 넘겨받지 않고 등록도 없다. `service_workers="allow"`를 넘기면 넘겨받는다. 이 둘째 경우가 §80이 다시 생기면 실패해, 첫째 경우가 막는 값을 보는지 확인해 준다. 첫째 경우의 등록 확인은 `navigator.serviceWorker`가 없는 브라우저도 0으로 센다. 둘째 경우는 Chromium에서만 돈다(`only_browser`). 다른 브라우저에서는 워커가 넘겨받은 화면의 요청을 `guard_analytics`가 잡지 못해 구글에 방문이 기록될 수 있다(§97).

## 검증

- 새 시험: `pytest tests/e2e/test_analytics_guard.py -k service_workers` 2건 통과(작업 폴더 서버 8093). `--browser firefox`에서는 `allow` 건이 건너뛰어진다. 변이 검사: 감싸기에서 `setdefault` 줄을 빼면 `default` 건이 실패하고(`assert ... is False`) `allow` 건은 통과한다. 되돌리면 둘 다 통과한다.
- 전체 e2e(작업 폴더 서버 8093, Chromium, 1211건): 1207건 통과, 4건 실패. 실패는 모두 dev에서 워커를 막고 돌려도 실패하던 것이다. `test_calendar_view.py`의 목록 날짜 칸 간격(known-issues §84)과 내린 달력의 흐린 앞뒤 날(§90), `test_search.py::test_psalter_pages_stay_in_the_psalter`(§96), `test_top_bar.py::test_bible_tab_returns_to_reading_then_to_the_book_list`다. 마지막 건은 위에 적은 대로 고쳤다.
  - 한 번에 끝나지 않았다. 첫 실행이 388번째 시험 `test_drive_sync.py::test_412_triggers_remerge`에서 45분 넘게 멈춰(브라우저 부하 없음) 끊었고, 그 시험부터 끝까지(824건)를 다시 돌렸다. 다시 돌린 실행에서는 그 시험도 통과했다. 앞의 387건은 약 14분, 뒤의 824건은 26분 32초, 합쳐 약 41분이다. 멈춘 까닭은 찾지 못했다. 그 시험의 `page.evaluate`에는 시간 제한이 없다.
- `test_top_bar.py` 46건 통과. 변이 검사: `focusPendingBook`의 `target.focus` 줄을 빼면 고친 시험이 실패한다.
- `node --test tests/unit/docs-*.test.js` 23건, `npm test` 2267건 통과, `npm run typecheck` 통과

## 갱신한 문서

- `docs/topics/platform.md` — §80 해소 기록의 e2e 문장을 바로잡음, §97에 e2e의 기본값이 그 길을 닫는다는 항목
- `tests/README.md` — e2e 컨텍스트가 서비스 워커를 막는다는 안내, `test_analytics_guard.py` 줄과 건수(12 → 14)
