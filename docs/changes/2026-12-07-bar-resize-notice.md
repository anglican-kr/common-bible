---
date: 2026-12-07
pr: 842
branch: refactor/bar-resize-notice
title: "refactor: 상단 바의 크기 변화를 알리는 관찰 하나로 모으기"
---

## 요약

상단 바(`#sticky-group`)의 크기 변화를 지켜보는 코드가 다섯 곳에 따로 있던 것을 앱의 관찰 하나로 모았다(로드맵 「지금」 2번, `docs/pending-decisions.md` 1-1의 ②의 첫 PR). 다섯 곳은 CSS 변수 `--top-bar-h`(helpers.js), 작은 화면의 달력과 장 고르기 판, 캘린더 목록의 고정된 주간 라벨, 주석 툴팁이다. 사용자가 보는 동작은 바뀌지 않는다.

- `helpers.js`: `publishBarHeight`를 `watchBar`로 바꿨다. 상단 바를 지켜보는 앱의 관찰 하나다. 크기가 바뀌면 `--top-bar-h`를 고친 뒤 `onBarResize`로 받은 함수를 받은 차례로 부른다. `onBarResize`는 멈추는 함수를 돌려주고, `signal`을 주면 중단될 때도 멈춘다.
- `drop-panel.js`: `track(panel, isOpen, replace)`가 셋째 인자로 판의 자리를 다시 잡는 함수를 받는다. 상단 바의 크기가 바뀌면 판이 열렸을 때만 그 함수를 부른다. 새 판도 `track`을 부르면 상단 바를 따라가므로, 이 처리를 빠뜨려 같은 고침을 되풀이하는 일(known-issues §83, §98)이 없어진다.
- 달력(`calendar.js`)과 장 고르기 판(`views.js`)은 자기 관찰을 지우고 `track`에 자리 잡는 함수를 넘긴다. 캘린더 목록은 목록의 `signal`로, 주석 툴팁은 돌려받은 함수로 받고 멈춘다. 툴팁 자신의 크기를 지키는 관찰은 그대로다.

## 확정 · 근거

- **시작한 때와 범위**: 사용자가 2026-12-07에 §93(업데이트 직후 탭 바가 잘림)을 기다리지 않고 시작하기로 했다. 범위는 `pending-decisions.md` 1-1의 권고대로 ②(PR 셋)로 진행한다. 이 PR은 ①과 같은 첫 PR이다.
- **판은 늘 구독하고, 열렸을 때만 부른다.** 2026-12-02(§83)에는 판이 열릴 때 관찰을 시작하고 닫힐 때 멈췄다. 닫힌 동안 상단 바가 바뀔 때마다 관찰기가 따로 부르지 않게 하려던 것이다(원장 `docs/changes/2026-12-02-pageview-calendar-hometab.md`). 그때 적은 대로 helpers.js가 따로 알림을 내게 되어, 관찰은 앱이 시작할 때부터 늘 도는 하나뿐이다. 닫힌 동안 드는 일은 판마다 열렸는지 묻는 것 하나다.
- **구독할 때는 부르지 않는다.** 판마다의 관찰은 지켜보기를 시작하면 브라우저가 첫 크기를 한 번 알려 와 자리를 한 번 더 잡았다. 판을 여는 처리(`onOpen`)가 바로 앞에서 자리를 잡으므로 그 한 번은 같은 자리를 다시 잰 것이다. 판을 열면서 상단 바의 크기가 바뀌면 관찰 하나가 그 변화를 알린다.
- **지켜보는 상자**: 캘린더 목록은 내용 상자를 지켜보았다. 이제 모두 테두리 상자다(상태 표시줄 높이인 위 여백을 센다). 여백만 바뀌어도 고정된 주간 라벨을 한 번 더 재는 차이뿐이다.
- **한 함수가 던져도 나머지는 불린다.** 전에는 관찰기가 따로라 서로 막지 않았다. 같게 하려고 던진 오류는 잡아 마이크로태스크에서 다시 던진다(브라우저의 오류 보고에 그대로 남는다).

## 검증

- 유닛 2645건과 타입 검사가 통과했다. 바뀐 시험:
  - `helpers.test.js`: `watchBar` 2(옛 `publishBarHeight` 2를 옮김), `onBarResize` 3(받은 차례와 `--top-bar-h`를 고친 뒤 부름, 관찰보다 먼저 구독한 것, 멈춤과 `signal`과 같은 함수 두 번, 던진 오류)
  - `drop-panel.test.js`(새 파일): `track` 2(열린 판만 다시 잡음, 두 판이 따로 받음)
  - `views.test.js`: 장 고르기 판 시험 1을 `track`에 자리 잡는 함수를 넘기는지로 바꿨다.
- e2e는 상단 바를 따라가는 시험만 골라 10건이 통과했다. 장 고르기 판(`test_navigation.py` 2), 달력과 주간 라벨과 목록의 스크롤 여백(`test_calendar_view.py` 7), 주석 툴팁(`test_note_tooltip.py` 1)이다.
- 변이 검사: `track`이 상단 바의 알림에 판을 다시 잡지 않게 하면 장 고르기 판 2건과 달력 1건이 실패했다. 주석 툴팁이 구독하지 않게 하면 툴팁 1건이 실패했다. 캘린더 목록이 구독하지 않게 해도 고른 세 건은 통과했다. 창 크기는 그대로이고 상단 바만 바뀔 때 주간 라벨을 다시 재는지는 e2e가 보지 않는다. 고치기 전의 관찰도 이 시험이 없었다.

## 갱신한 문서

- `docs/topics/design-system.md`: 「상단 바 높이는 숫자로 적지 않고 잰다」에 관찰 하나와 `onBarResize`, 시험 수
- `DESIGN.md`: §4 상단 바 높이에 `onBarResize`와 `track`
- `docs/architecture.md`: 모듈 표의 `helpers.js`, `drop-panel.js` 줄
- `docs/topics/liturgical.md`: known-issues §83의 해소 기록
- `docs/topics/routing.md`: known-issues §98의 해소 기록
- `docs/roadmap.md`: 「지금」 2번의 진행
- `docs/pending-decisions.md`: 1-1의 차례를 정한 것과 진행
- `tests/README.md`: `helpers.test.js` 줄, `drop-panel.test.js` 줄
