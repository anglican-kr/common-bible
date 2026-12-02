---
date: 2026-12-02
branch: perf/transfer-small-fixes
pr: 767
title: "fix: 글꼴 스타일시트 캐시와 중복 받기 줄이기"
---

## 요약

앱이 받는 바이트를 줄이는 작은 고침 셋이다. 셋 모두 고치기 전에 브라우저에서 재현하고, 고친 뒤 다시 쟀다. 설치 때 바뀐 파일만 받는 큰 고침(ADR-021 §5)은 다음 PR에서 한다.

1. **글꼴 스타일시트(Google Fonts CSS)를 서비스 워커가 저장한다.** `index.html`의 스타일시트 링크에 `crossorigin`이 없어 응답을 읽을 수 없었고(opaque), 서비스 워커는 정상 응답만 저장하므로 한 번도 저장하지 않았다. 게다가 스타일시트가 셸 파일의 길로 떨어져 `cache: "reload"`로 HTTP 캐시도 건너뛰었다. 그래서 앱을 열 때마다 스타일시트(gzip 115,921바이트, 압축을 풀면 473KB, 글꼴 규칙 620개)를 다시 받았고, 오프라인에서는 받지 못해 저장해 둔 글꼴 파일이 있어도 시스템 글꼴로 보였다. 세 링크(미리 받기, 스타일시트, `fonts.googleapis.com`의 `preconnect`)에 `crossorigin`을 달고, `sw.js`의 `handleFontCss`가 `FONT_CACHE`의 사본을 먼저 내고 뒤에서 새로 받아 바꾼다(ADR-001 「Google Fonts」, ADR-007 §5).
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
- **글꼴 스타일시트의 `Vary` 머리글.** Google은 `Vary: Sec-Fetch-Dest, Sec-Fetch-Mode, Sec-Fetch-Site`를 보낸다. 페이지의 요청은 `Sec-Fetch-Dest: style`이고 서비스 워커의 요청은 `empty`라서, 첫 방문에 페이지가 받아 HTTP 캐시에 둔 응답을 서비스 워커가 쓰지 못한다. 그래서 첫 방문에는 전처럼 두 번 받는다. 두 번째 실행부터는 서비스 워커가 제 요청으로 둔 HTTP 캐시를 쓴다.

## 구현하며 정함(위임)

- **스타일시트는 사본을 먼저 내고 뒤에서 새로 받는다**(stale-while-revalidate). 글꼴 파일(woff2)처럼 캐시 우선으로 두면 요청이 아예 없지만, 스타일시트는 주소가 그대로인 채 Google이 새 글꼴 버전(새 woff2 주소)을 낼 수 있어 한 번 받은 것을 영영 쓰게 된다. 뒤에서 받는 요청은 `cache: "reload"` 없이 보내 HTTP 캐시(`max-age=86400`)를 거치므로, 하루 안에 다시 열면 내려받지 않는다. 대안: 캐시 우선(요청 0, 새 버전을 보지 못함), 네트워크 우선(오프라인에서만 사본, 매 실행 요청).
- **사본을 찾을 때 `ignoreVary: true`를 준다.** 위의 `Vary` 머리글을 Cache API가 비교하면 엔진에 따라 사본을 찾지 못할 수 있다. 기기마다 스타일시트는 하나다.
- **`fonts.googleapis.com`의 `preconnect`에도 `crossorigin`을 달았다.** `crossorigin` 스타일시트는 자격 증명 없는 연결을 쓰므로, 링크가 없으면 미리 열어 둔 연결을 쓰지 못한다.
- **§13.5는 미리 받기를 빼지 않고 요청을 맞췄다.** 미리 받기를 빼도 한 번만 받지만, 첫 방문에 `pre-fetch.js`를 받는 동안 `books.json`을 먼저 받기 시작하는 이득(ADR-007 §5)이 사라진다.
- **`sw.js`에 `FONT_CSS` 표시 블록을 더했다.** 유닛 테스트가 vm으로 `handleFontCss`를 실행하는 데 쓴다(`SHELL_DATA_REFRESH`와 같은 방식).

## 검증

- **잰 방법**: Chromium 148(Playwright, 새 헤드리스), 작업 폴더 서버 8094(`serve.py` 기본, 캐시를 끄는 머리글). 운영의 서비스 워커 길(dev 호스트가 아닌 캐시 우선)을 보려고 `bible.test`를 127.0.0.1로 돌리고 보안 출처로 다뤘다. known-issues §80 때문에 `--disable-features=ThrottleInstallingServiceWorker`를 줬다. 한 프로필로 첫 방문, 다시 띄운 두 번째 실행, 모든 이름 풀이를 실패시킨 오프라인 실행을 차례로 열고, Chromium 네트워크 로그(net-log)로 요청이 네트워크로 나갔는지 HTTP 캐시에서 읽혔는지를 갈랐다. 바이트는 네트워크로 받은 크기(스타일시트는 gzip)다. 전은 같은 커밋 `7a835455`의 트리를 같은 포트로 띄워 쟀다. 구글 애널리틱스 주소는 `analytics_launch_args`의 이름 풀이 규칙으로 막았다. `ctx.route`는 쓰지 않았다. Playwright는 가로채기를 켜면 HTTP 캐시를 끈다.

  | 파일, 경우 | 전 | 뒤 |
  | --- | --- | --- |
  | 글꼴 스타일시트, 첫 방문 | 네트워크 2회, 231,842바이트 | 네트워크 2회, 231,842바이트. `FONT_CACHE`에 저장 |
  | 글꼴 스타일시트, 두 번째 실행 | 네트워크 1회, 115,921바이트 | 네트워크 0회(HTTP 캐시에서 읽음) |
  | 글꼴 스타일시트, 오프라인 | 실패. 불러온 글꼴 0개(시스템 글꼴) | `FONT_CACHE`의 사본. 규칙 620개, Noto Sans KR 400과 700, Noto Serif KR 400 불러옴 |
  | `index.html` 내용, 첫 방문(설치) | 3회(`/`, `/?v=`, `/index.html?v=`) | 2회(`/`, `/index.html?v=`) |
  | `books.json`, Chromium 첫 방문 | 3회(페이지 1, 설치 1, 다시 연 뒤 뒤에서 받기 1) | 같다 |
  | `books.json`, Chromium 두 번째 실행 | 셸 캐시 + 뒤에서 받기 1회 | 같다 |
  | `books.json`, 오프라인 | 셸 캐시 | 같다 |

  - `index.html`은 43,413바이트(gzip 수준 6으로 13,133바이트)다. 설치마다 그만큼 덜 받는다. 이 PR의 주석으로 43,582바이트(gzip 13,192바이트)가 됐다.
  - `books.json`(16,172바이트)의 설치와 뒤에서 받기는 이 PR과 상관없다. 운영 서버는 `ETag`로 304를 내 뒤에서 받기가 거의 0바이트다. 로컬 서버는 캐시를 끄는 머리글이라 매번 200이다.
  - 글꼴 스타일시트의 첫 방문 2회는 위 「확정 · 근거」의 `Vary` 때문이다.
- **WebKit**(Playwright WebKit, localhost, dev 호스트 길): `books.json` 요청과 「preloaded but not used」 경고.

  | 경우 | 전 | 뒤 |
  | --- | --- | --- |
  | 첫 방문, 서비스 워커 막음 | 2회, 경고 | 1회, 경고 없음 |
  | 첫 방문, 서비스 워커 허용(넘겨받은 뒤 다시 열어 페이지를 두 번 읽음) | 4회, 경고 | 2회, 경고 없음 |

  - 글꼴 스타일시트는 WebKit과 Chromium 모두 링크 둘에 `crossorigin`이 없을 때도 있을 때도 1회다(첫 방문, 서비스 워커 막음).
  - Firefox는 이 기기에 실행에 필요한 라이브러리가 없어 보지 못했다.
- 유닛: 새 검사 9건. `pre-fetch.test.js` 1건(요청 방식과 `index.html` 링크), `sw.test.js` 8건(이동 요청이 내는 파일과 `/`, 글꼴 링크의 `crossorigin`, `fonts.googleapis.com`의 경로, `handleFontCss`의 사본, 저장, 오프라인과 opaque 응답). `node --test tests/unit/*.test.js` 2198건 통과, 타입 검사 오류 없음.
  - 변이 검사: `index.html`을 되돌리면 2건(글꼴 링크, `books.json` 링크), `pre-fetch.js`를 되돌리면 1건, `SHELL_FILES`에 `/`를 다시 넣으면 1건, `fonts.googleapis.com` 경로를 빼면 1건, `handleFontCss`가 opaque 응답도 저장하게 하면 1건이 실패했다.
- e2e(작업 폴더 서버 8094): `test_analytics_guard.py`, `test_navigation.py`, `test_update_toast.py`와 `books.json`을 가로채는 `test_search.py`, `test_note_tooltip.py`, `test_calendar_view.py`의 한 건씩, 글꼴 링크를 읽는 `test_lectionary_view.py`의 한 건, 모두 95건 통과.
- 실제 아이폰의 Safari와 홈 화면 앱에서는 보지 않았다. 홈 화면 앱을 오프라인으로 열어 본문이 Noto Serif KR로 보이는지 확인하면 1의 효과를 볼 수 있다.

## 갱신한 문서

- `docs/topics/cache-release.md` — 지금 동작에 글꼴 스타일시트의 캐시와 `/`를 받지 않는 것
- `docs/topics/platform.md` — 지금 동작에 `books.json`의 한 요청, 남은 일에서 §13.5를 뺌
- `docs/topics/design-system.md` — pitfalls §8에 2026-12-02 사례와 규칙 둘
- `docs/known-issues.md` — §13.5 해소
- `docs/architecture.md` — §4.6 표에 `fonts.googleapis.com`, `FONT_CACHE` 설명
- `docs/decisions/001-spa-architecture.md` — 「Google Fonts」에 스타일시트
- `docs/decisions/007-launch-screen-optimization.md` — §5의 글꼴 스타일시트와 `pre-fetch.js`
