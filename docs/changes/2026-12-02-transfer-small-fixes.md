---
date: 2026-12-02
branch: perf/transfer-small-fixes
pr: 767
title: "fix: 글꼴 스타일시트 캐시와 중복 받기 줄이기"
---

## 요약

앱이 받는 바이트를 줄이는 작은 고침 셋이다. 셋 모두 고치기 전에 브라우저에서 재현하고, 고친 뒤 다시 쟀다. 설치 때 바뀐 파일만 받는 큰 고침(ADR-021 §5)은 다음 PR에서 한다.

1. **글꼴 스타일시트(Google Fonts CSS)를 브라우저의 HTTP 캐시가 답하게 했다.** 스타일시트가 서비스 워커의 셸 파일 길로 떨어져 `cache: "reload"`로 HTTP 캐시를 건너뛰었고, 응답이 opaque라 저장되지도 않았다. 그래서 앱을 열 때마다 스타일시트(gzip 115,921바이트, 압축을 풀면 473KB, 글꼴 규칙 620개)를 다시 받았다. 이제 서비스 워커가 `fonts.googleapis.com`에는 답하지 않아 HTTP 캐시(Google의 `max-age=86400`)가 답하고, 하루 안에 다시 열면 받지 않는다. 오프라인(`navigator.onLine`이 false)이면 서비스 워커가 스타일시트를 실패시켜 전처럼 화면 전체가 시스템 글꼴이다(사용자 결정 2026-12-02, ADR-001 「Google Fonts」).
2. **WebKit이 `books.json`을 두 번 받던 것을 고쳤다**(known-issues §13.5 해소). 미리 받기 링크에서 `crossorigin`을 빼고 `pre-fetch.js`의 `fetch()`를 no-cors와 자격 증명 `include`로 맞췄다.
3. **설치 때 `/`를 따로 받지 않는다.** 페이지 이동은 주소가 무엇이든 `/index.html`로 답하므로(`/privacy.html`만 제 파일) `/`의 사본은 읽히지 않고, 설치마다 `index.html`을 한 번 더 받게 했다.

## 확정 · 근거

- **§13.5는 자격 증명만 맞춰서는 고쳐지지 않는다.** Playwright WebKit과 Chromium에서 미리 받기 링크와 `fetch()`의 조합을 바꿔 가며 첫 방문(서비스 워커 없음)의 `books.json` 요청 수를 셌다.

  | 링크 | `fetch()` | WebKit | Chromium |
  | --- | --- | --- | --- |
  | `crossorigin`(전) | 기본(cors, same-origin) | 2회, 경고 | 1회 |
  | `crossorigin="use-credentials"` | `credentials: "include"` | 2회, 경고 | 1회 |
  | `crossorigin` | `mode: "no-cors"` | 2회, 경고 | 2회, 경고 |
  | 없음 | 기본 | 2회, 경고 | 2회, 경고 |
  | 없음 | `mode: "no-cors"` | 1회 | 2회, 경고 |
  | 없음 | `mode: "no-cors"`, `credentials: "include"`(뒤) | 1회 | 1회 |
  | 미리 받기를 뺌 | 기본 | 1회 | 1회 |

  - WebKit은 no-cors 요청끼리만, Chromium은 요청 방식과 자격 증명이 모두 같을 때 미리 받은 것을 쓴다. 두 엔진을 모두 만족하는 조합은 「링크에 `crossorigin` 없음, `fetch()`는 no-cors와 `include`」 하나였다. 같은 출처의 no-cors 응답은 읽을 수 있어 `books.json`을 그대로 읽는다(75권).
  - Chromium은 전에도 한 번만 받았고 「preloaded but not used」 경고도 없었다. 이 문제는 WebKit에만 있었다.
- **`/`가 필요한 곳은 없었다.** 페이지 이동은 모두 `/index.html`이고(서비스 워커의 이동 처리, 매니페스트의 `start_url: "/"`도 이동이다), 코드에서 `caches.match("/")`나 `fetch("/")`로 읽는 곳이 없다. 오프라인으로 `/`를 열면 그대로 `/index.html`이 열린다(아래 「검증」).
- **오프라인에서 스타일시트를 실패시키는 처리가 따로 있어야 한다.** 서비스 워커가 답하지 않기만 하면, 하루 안에는 HTTP 캐시가 오프라인에서도 스타일시트를 낸다. 그러면 기기에 있는 글꼴 조각만 Noto로 그려져 글꼴이 섞인다(아래 「검증」의 대조).
- **첫 방문도 한 번 덜 받는다.** 서비스 워커가 넘겨받은 뒤 다시 연 페이지의 요청이 이제 서비스 워커를 거치지 않아, 페이지가 처음 받아 둔 HTTP 캐시를 그대로 쓴다. 전에는 서비스 워커가 `cache: "reload"`로 한 번 더 받았다.

## 구현하며 정함(위임)

- **오프라인은 `navigator.onLine`으로 판단한다.** 가장 단순하다. 대안: 매 실행 스타일시트 주소에 HEAD 요청을 보내 연결을 확인(머리글 약 700바이트와 왕복 한 번이 첫 페인트 앞에 든다). 연결은 있다고 나오는데 인터넷이 되지 않는 경우에는 하루 안이면 글꼴이 섞일 수 있다.
- **글꼴 링크의 `crossorigin`은 처음 PR 전대로 되돌렸다.** 서비스 워커가 응답을 읽을 일이 없어져 필요가 없다. 미리 받기와 스타일시트는 둘 다 없음으로 같고(`sw.test.js`가 같은지 확인한다), `fonts.googleapis.com`의 `preconnect`도 없음으로 맞는다.
- **§13.5는 미리 받기를 빼지 않고 요청을 맞췄다.** 미리 받기를 빼도 한 번만 받지만, 첫 방문에 `pre-fetch.js`를 받는 동안 `books.json`을 먼저 받기 시작하는 이득(ADR-007 §5)이 사라진다.

## 검증

- **잰 방법**: Chromium 148(Playwright, 새 헤드리스), 작업 폴더 서버 8094(`serve.py` 기본, 캐시를 끄는 머리글). 운영의 서비스 워커 길(dev 호스트가 아닌 캐시 우선)을 보려고 `bible.test`를 127.0.0.1로 돌리고 보안 출처로 다뤘다. known-issues §80 때문에 `--disable-features=ThrottleInstallingServiceWorker`를 줬다. 한 프로필로 첫 방문, 다시 띄운 두 번째 실행, 모든 이름 풀이를 실패시킨 오프라인 실행을 차례로 열고, Chromium 네트워크 로그(net-log)로 요청이 네트워크로 나갔는지 HTTP 캐시에서 읽혔는지를 갈랐다. 바이트는 네트워크로 받은 크기(스타일시트는 gzip)다. 전은 같은 커밋 `7a835455`의 트리를 같은 포트로 띄워 쟀다. 구글 애널리틱스 주소는 `analytics_launch_args`의 이름 풀이 규칙으로 막았다. `ctx.route`는 쓰지 않았다. Playwright는 가로채기를 켜면 HTTP 캐시를 끈다.

  | 파일, 경우 | 전 | 뒤 |
  | --- | --- | --- |
  | 글꼴 스타일시트, 첫 방문 | 네트워크 2회, 231,842바이트 | 네트워크 1회, 115,921바이트(다시 연 페이지는 HTTP 캐시) |
  | 글꼴 스타일시트, 두 번째 실행(하루 안) | 네트워크 1회, 115,921바이트 | 네트워크 0회(HTTP 캐시) |
  | 글꼴 스타일시트, 오프라인 | 실패. 불러온 글꼴 0개(시스템 글꼴) | 같다(서비스 워커가 실패시킴) |
  | `index.html` 내용, 첫 방문(설치) | 3회(`/`, `/?v=`, `/index.html?v=`) | 2회(`/`, `/index.html?v=`) |
  | `books.json`, Chromium 첫 방문 | 3회(페이지 1, 설치 1, 다시 연 뒤 뒤에서 받기 1) | 같다 |
  | `books.json`, Chromium 두 번째 실행 | 셸 캐시 + 뒤에서 받기 1회 | 같다 |
  | `books.json`, 오프라인 | 셸 캐시 | 같다 |

  - `index.html`은 43,413바이트(gzip 수준 6으로 13,133바이트)다. 설치마다 그만큼 덜 받는다. 이 PR의 주석으로 43,463바이트(gzip 13,162바이트)가 됐다.
  - `books.json`(16,172바이트)의 설치와 뒤에서 받기는 이 PR과 상관없다. 운영 서버는 `ETag`로 304를 내 뒤에서 받기가 거의 0바이트다. 로컬 서버는 캐시를 끄는 머리글이라 매번 200이다.
  - 오프라인은 리뷰 뒤 `unshare -rn`(네트워크가 없는 실행)으로 쟀다. 이름 풀이만 막는 방법이나 Playwright의 `set_offline`은 서비스 워커의 `navigator.onLine`을 바꾸지 않았다.
  - 대조: 오프라인에서 실패시키는 줄만 빼면, 같은 오프라인 실행에서 HTTP 캐시가 스타일시트를 내 Noto Sans KR 400과 700, Noto Serif KR 400을 불러왔다(글꼴이 섞이는 상태).
  - 하루가 지나면 Google이 비교할 값(ETag, Last-Modified)을 보내지 않아 gzip 약 116KB를 다시 받는다.
- **WebKit**(Playwright WebKit, localhost, dev 호스트 길): `books.json` 요청과 「preloaded but not used」 경고.

  | 경우 | 전 | 뒤 |
  | --- | --- | --- |
  | 첫 방문, 서비스 워커 막음 | 2회, 경고 | 1회, 경고 없음 |
  | 첫 방문, 서비스 워커 허용(넘겨받은 뒤 다시 열어 페이지를 두 번 읽음) | 4회, 경고 | 2회, 경고 없음 |

  - 글꼴 스타일시트는 WebKit과 Chromium 모두 링크 둘에 `crossorigin`이 없을 때도 있을 때도 1회다(첫 방문, 서비스 워커 막음).
  - Firefox는 이 기기에 실행에 필요한 라이브러리가 없어 보지 못했다.
- 유닛: 새 검사 6건. `pre-fetch.test.js` 1건(요청 방식과 `index.html` 링크), `sw.test.js` 5건(이동 요청이 내는 파일과 `/`, 글꼴 두 링크의 `crossorigin`이 같은지, `sw.js` 전체를 vm으로 실행해 온라인이면 스타일시트에 답하지 않고 오프라인이면 실패시키는지, 셸 데이터 갱신의 저장 실패). `node --test tests/unit/*.test.js` 2197건 통과, 타입 검사 오류 없음.
  - 변이 검사: `pre-fetch.js`나 `books.json` 링크를 되돌리면 1건, `SHELL_FILES`에 `/`를 다시 넣으면 1건, 글꼴 스타일시트 링크에만 `crossorigin`을 달면 1건, `fonts.googleapis.com` 줄을 빼면 온라인 검사, 오프라인에서 실패시키는 줄만 빼면 오프라인 검사, 셸 데이터 갱신의 저장을 전대로 되돌리면 그 검사가 실패했다. 처음 PR의 `sw.js`(사본을 내던 것)로는 온라인 검사와 저장 실패 검사가 실패한다.
- e2e(작업 폴더 서버 8094): `test_analytics_guard.py`, `test_navigation.py`, `test_update_toast.py`와 `books.json`을 가로채는 `test_search.py`, `test_note_tooltip.py`, `test_calendar_view.py`의 한 건씩, 글꼴 링크를 읽는 `test_lectionary_view.py`의 한 건, 모두 95건 통과.
- 실제 아이폰의 Safari와 홈 화면 앱에서는 보지 않았다. 비행기 모드로 홈 화면 앱을 열어 본문 전체가 한 글꼴(시스템 글꼴)로 보이는지 확인하면 된다.

## 갱신한 문서

- `docs/topics/cache-release.md` — 지금 동작에 글꼴 스타일시트를 HTTP 캐시가 답하는 것과 `/`를 받지 않는 것
- `docs/topics/platform.md` — 지금 동작에 `books.json`의 한 요청, 남은 일에서 §13.5를 뺌
- `docs/topics/design-system.md` — pitfalls §8에 PR #767 리뷰 사례와 규칙 둘
- `docs/known-issues.md` — §13.5 해소
- `docs/architecture.md` — §4.6 표에 `fonts.googleapis.com`, `FONT_CACHE` 설명에 스타일시트를 담지 않는다는 것
- `docs/decisions/001-spa-architecture.md` — 「Google Fonts」에 스타일시트, 「검토한 대안」에 스타일시트를 오프라인에 내는 안
- `docs/decisions/007-launch-screen-optimization.md` — §5의 글꼴 스타일시트와 `pre-fetch.js`

## 리뷰 반영

1회차(코디네이터 리뷰, 2026-12-02)

- **오프라인에서 한 줄 안에 글꼴이 섞인다.** 처음 PR은 스타일시트의 사본을 `FONT_CACHE`에 두고 오프라인에도 냈는데, 기기에는 온라인에서 쓴 글꼴 조각만 있어 받아 둔 조각의 글자만 Noto로 그려졌다(오프라인 저장으로 받아 오프라인에서 처음 연 장에서 가장 심했다). 사용자가 오프라인은 전처럼 시스템 글꼴로 통일하고 온라인의 절약은 지키기로 정했다(2026-12-02). 사본을 없애고(`handleFontCss`와 `FONT_CSS` 표시 블록을 지움) 서비스 워커가 스타일시트에 답하지 않게 했다. 그것만으로는 하루 안의 오프라인에서 HTTP 캐시가 스타일시트를 내므로(위 대조) `navigator.onLine`이 false면 실패시킨다. 글꼴 링크의 `crossorigin`은 되돌렸다. 버린 안은 ADR-001 「검토한 대안」에 남겼다.
- **「대개 내려받지 않는다」를 고쳤다.** Google은 비교할 값 없이 `private, max-age=86400`을 보내, 하루가 지나면 116KB를 다시 받는다. 문서에는 「하루 안에 다시 열면 받지 않는다」로 적었다.
- **셸 데이터 갱신이 저장 실패로 좋은 응답을 실패로 바꾸던 것**(리뷰에서 찾음, 전부터 있던 동작). `books.json`과 `search-meta.json`을 뒤에서 받을 때 `cache.put`이 실패하면(공간 부족) 사본이 없는 경우 페이지가 받은 응답 대신 실패를 받았다. 저장 실패를 무시하고 받은 응답을 내게 했다(`sw.test.js`에 저장이 실패하는 캐시로 검사 1건).
- 검증: 유닛 2197건, 타입 검사, 문서 검사 통과. e2e `test_update_toast.py`, `test_analytics_guard.py`(8094) 통과. WebKit은 서비스 워커를 켜고 돌리지 않았다.
