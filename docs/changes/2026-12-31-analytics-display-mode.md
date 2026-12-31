---
pr: 1374
date: 2026-12-31
branch: feat/analytics-display-mode
title: "feat: 방문 기록에 앱을 연 방식 싣기"
---

## 요약

홈 화면에 설치한 앱으로 여는 사람과 브라우저로 여는 사람을 셀 수 있게, 구글 애널리틱스로 보내는 기록에 앱을 연 방식(`display_mode`)을 싣는다. 값은 `standalone`(홈 화면 앱)과 `browser` 둘이다. 개인정보처리방침의 1-2 표에 이 항목을 더했다.

## 확정 · 근거

- **지금 자료로는 셀 수 없다**(2026-12-31 확인). 안드로이드의 홈 화면 앱은 Chrome이나 삼성 인터넷으로 기록된다. 아이폰의 `Safari (in-app)`은 홈 화면 앱이 아니라 Threads 같은 다른 앱 안의 화면이었다. 그래서 앱이 직접 보내기로 했다(사용자 승인 2026-12-31).
- **`config`에 두었다.** `routing.js`의 방문 기록에만 실으면 태그가 먼저 보내는 스크롤 기록이 첫 방문이 될 때 값이 빠진다. 아래 「검증」에서 실제로 스크롤이 먼저 나갔다.
- **사용자 속성으로 두지 않았다.** 안드로이드에서는 홈 화면 앱과 Chrome이 같은 방문자 쿠키를 쓰므로, 둘 다 쓰는 사람의 값이 열 때마다 바뀐다. 기록마다 실으면 둘 다 쓰는 사람이 양쪽에 세어진다.
- **판정은 `install.js`의 `isStandalone()`과 하나가 다르다.** 전체 화면(`display-mode: fullscreen`)은 홈 화면 앱으로 보지 않는다. 설치한 앱은 `standalone`으로 열리고(`manifest.webmanifest`), 보통 탭도 전체 화면으로 두면 이 조건이 참이 된다(리뷰 1회차). `install.js`를 가져오면 설치 안내가 앱보다 먼저 실행되므로 `gtag-init.js`에 따로 둔다.
- 처리방침의 "Google이 자동으로 수집하는 정보"에서 "Google이"를 뺐다. 이 항목은 앱이 보낸다.
- 2.4.x(bible.anglican.kr)에는 넣지 않는다.

## 검증

- `node --test tests/unit/*.test.js`: 3,912건 통과. `npm run typecheck`: 통과.
- 방문 기록과 애널리틱스 차단을 다루는 e2e 41건(`test_navigation.py`, `test_analytics_guard.py`): 통과.
- 진짜 구글 태그로 앱을 열어 보내는 요청을 가로챘다(구글에는 가지 않게 204로 답했다). 브라우저로 연 화면은 `page_view`와 `scroll` 모두 `browser`, `navigator.standalone`이 참인 화면은 모두 `standalone`이었다.
- **실제 휴대폰의 홈 화면 앱에서는 확인하지 않았다.** 머지한 뒤 dev.anglican.kr을 홈 화면 앱으로 열어 애널리틱스의 실시간 보고서에서 본다.

## 갱신한 문서

- `docs/topics/platform.md`: 방문 기록에 싣는 값과 읽는 곳.
- `docs/decisions/041-settings-structure-and-lectionary-preferences.md`: §8의 방문 기록에 싣는 항목.
- `tests/README.md`: `gtag-init.test.js`의 설명과 건수.

## 리뷰 반영

1회차(`/code-review high`)

- **반영.** important 하나(전체 화면으로 둔 보통 탭이 홈 화면 앱으로 세어지던 것). 처리방침 3의 제공 항목, 2.4.x의 기록에는 값이 없다는 설명, 값을 페이지를 열 때 한 번 정한다는 설명, ADR-041 §8.

2회차(`/code-review high`)

- important 없음. `tests/README.md`의 시험 목록을 맞췄다.
- **넘긴 1건.** PC에 설치한 앱을 전체 화면으로 둔 채 다시 불러오면 `browser`로 세어진다. 보통 탭의 전체 화면과 구별할 방법이 없고, 휴대폰은 해당하지 않는다.
