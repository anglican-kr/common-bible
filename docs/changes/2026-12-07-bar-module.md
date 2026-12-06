---
date: 2026-12-07
pr: 843
branch: refactor/bar-module
title: "refactor: 상단 바를 재는 코드를 bars.js로 옮기기"
---

## 요약

상단 바(`#sticky-group`)를 재고 지켜보는 함수 다섯을 `helpers.js`에서 새 모듈 `js/app/bars.js`(`window.appBars`)로 옮겼다(로드맵 「지금」 2번, `docs/pending-decisions.md` 1-1의 ②의 둘째 PR). 다섯은 아래쪽을 재는 `barBottom`, iOS가 보이는 화면을 옮긴 동안 상단 바를 내린 길이 `barShift`, 대상을 상단 바 바로 아래에 두는 스크롤 `scrollUnderBar`, 앱의 관찰 하나 `watchBar`, 크기 변화 알림 `onBarResize`다. 함수의 내용은 그대로이고 사용자가 보는 동작은 바뀌지 않는다.

- `js/app/bars.js`(새 파일, 약 120줄): 다섯 함수를 그대로 옮겼다. 상단 바가 필요한 코드는 `#sticky-group`을 직접 재지 않고 이 모듈을 쓴다는 규칙을 머리 주석에 적었다.
- `helpers.js`: 다섯 함수와 상단 바 설명을 지웠다. 포커스 복원(`restoreFocusSpot`)의 「상단 바 밑」 판정은 `window.appBars.barBottom()`을 부른다.
- 쓰는 곳 아홉(`app.js`, `routing.js`, `drop-panel.js`, `settings-ui.js`, `calendar.js`, `citations.js`, `views.js`, `search.js`, `reading-progress.js`)이 `window.appHelpers` 대신 `window.appBars`에서 받는다.
- `types.d.ts`: 다섯 선언을 `AppHelpers`에서 새 `AppBars`로 옮기고 `Window.appBars`를 더했다.
- `index.html`과 `sw.js`의 미리 받는 파일 목록에 `bars.js`를 `helpers.js` 바로 뒤에 넣었다.
- 화면 아래 막대의 목록과 여백 계산을 합치는 일은 셋째 PR이다.

## 확정 · 근거

- **상단 바만 옮긴다.** 1-1의 ②는 「재는 코드를 새 모듈 하나로 옮기고, 화면 아래 막대의 목록과 여백 계산도 하나로 합친다」이다. 화면 아래 막대는 장을 읽은 시간에서 가린 절을 빼는 기준이 바뀌어 1-1의 「②에서 함께 정할 것」에 대한 사용자 결정이 필요하다. 그래서 동작이 바뀌지 않는 상단 바를 먼저 옮기고, 화면 아래 막대는 그 결정과 함께 셋째 PR에서 이 모듈에 더한다.
- **읽는 차례**: `bars.js`는 다른 모듈을 읽지 않는다. `index.html`에서 `helpers.js` 바로 뒤에 두어, 이것을 쓰는 모듈(모두 그 뒤에 있다)보다 먼저 실행된다. `helpers.js`는 포커스를 돌려줄 때(라우터가 화면을 다시 그린 뒤)만 `window.appBars`를 읽으므로, 먼저 실행되어도 문제가 없다.
- **유닛 시험은 모듈마다 한 파일**(ADR-013): 상단 바 시험 15건을 `helpers.test.js`에서 새 `bars.test.js`로 옮겼다. 두 파일이 같은 가짜 DOM을 쓰므로 `helpers.test.js`에 있던 가짜 DOM을 `tests/unit/dom-stub.js`로 옮기고, 두 모듈을 한 컨텍스트에 싣는 `loadPage`를 두었다. 「상단 바 밑이면 가운데로」 포커스 복원 시험은 `restoreFocusSpot`의 시험이라 `helpers.test.js`에 남겼다.

## 검증

- 유닛 2646건(옮기기 전과 같은 수, `helpers.test.js` 120 → 105와 `bars.test.js` 15)과 타입 검사가 통과했다. `citations.test.js`, `citations.data.test.js`, `drop-panel.test.js`의 가짜 환경에 `appBars`를 더했다.
- 옮긴 다섯 함수와 구독 목록은 옮기기 전의 코드와 글자까지 같다(acorn으로 함수마다 원문을 꺼내 비교).
- e2e `test_reading_progress.py`의 여섯 곳이 `window.appHelpers.barBottom()` 대신 `window.appBars.barBottom()`을 부른다.
- e2e는 상단 바를 쓰는 기능마다 골라 48건이 통과했다. 장 고르기 판(`test_navigation.py` 3), 달력과 캘린더 목록(`test_calendar_view.py` 10), 주석 툴팁(`test_note_tooltip.py` 2), 이어 읽기(`test_features.py` 2), 검색 한 쪽의 개수(`test_search.py` 1), 설정 팝오버(`test_settings.py` 1), iOS의 화면 옮김(`test_tabbar.py` 1, `test_audio.py` 1), 읽은 시간과 읽던 자리(`test_reading_progress.py` 27)이다.
- 변이 검사: `index.html`에서 `bars.js`를 빼면 장 고르기 판과 이어 읽기 e2e가 실패했다. `sw.js`의 미리 받는 목록에서만 빼면 `sw.test.js` 2건이 실패했다. `bars.js`가 `onBarResize`를 내놓지 않으면 타입 검사가 실패했다.

## 갱신한 문서

- `DESIGN.md`: §4 상단 바 높이에 `bars.js`와 `appBars`
- `docs/architecture.md`: 모듈 수(33개), 모듈 표의 `helpers.js` 줄과 새 `bars.js` 줄, 부록 B 빠른 참조
- `docs/topics/design-system.md`: 소유 코드에 `js/app/bars.js`, 「상단 바 높이는 숫자로 적지 않고 잰다」의 모듈 이름과 시험 파일
- `docs/topics/routing.md`, `docs/topics/bookmark.md`, `docs/topics/liturgical.md`: 함수가 있는 파일 이름
- `docs/roadmap.md`: 「지금」 2번의 진행
- `docs/pending-decisions.md`: 1-1의 진행
- `tests/README.md`: `helpers.test.js` 줄(105건), 새 `bars.test.js` 줄, `unit/dom-stub.js`
- `css/style.css`, `js/app/tabbar.js`의 주석: 함수가 있는 파일 이름

## 리뷰 반영

- 1회차(`/code-review medium`): 동작의 결함은 없고, 이 변경이 낡게 만든 글 셋을 고쳤다.
  - `settings-ui.js` 머리 주석의 의존 목록이 `barShift`를 `window.appHelpers`에서 받는다고 적었다. `window.appBars` 줄로 나눴다.
  - `tests/README.md`의 새 `bars.test.js` 줄이 옛 `helpers.test.js` 줄의 `scrollUnderBar` 설명(윗줄이 접히는 전환, 1초 제한)을 그대로 옮겼다. 그 코드는 2026-11-14에 없어졌다(ADR-043). 시험 다섯 건이 보는 동작으로 고쳤다.
  - e2e 설명 글 네 곳(`test_search.py`, `test_features.py`, `test_calendar_view.py` 2)이 함수가 `helpers.js`에 있다고 적었다. `bars.js`로 고쳤다.
