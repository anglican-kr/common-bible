---
date: 2026-12-30
branch: fix/style-recalc-root-has
pr: 1352
title: "fix: 화면을 열 때 문서 전체의 스타일을 되풀이해 계산하지 않게"
---

## 요약

`<html>`과 `<body>`에 바로 붙인 `:has()` 선택자를 모두 없앴다. 이런 규칙이 있으면 화면 어디의 글자가 바뀌어도 브라우저가 문서 전체의 스타일을 다시 계산한다. 전례독서와 캘린더를 열 때 이 계산이 가장 오래 걸리는 일이었다. 보이는 것은 바뀌지 않는다. 성능 개선 계획의 1단계다.

## 확정 · 근거

- 캘린더의 스크롤 여백은 `<html>`에 둬야 해서 `<html>`의 클래스(`.cal-scroll-view`)로 골랐다. `calendar.js`가 목록과 월간 표를 그릴 때 붙이고, 모든 화면이 `#app`을 비울 때 부르는 `clearNode`가 뗀다. 목록이 사라지는 것과 같은 단계에서 떼므로, 전의 규칙처럼 목록이 있는 동안에만 여백이 있다.
- 나머지 규칙은 스타일을 받는 요소에 형제 선택자를 썼다. 규칙마다 명시도를 전과 같게 두었다.
- 폭을 재는 함수(`fitProbeWidth`)가 잰 값을 저장하는 안은 채택하지 않았다. 글꼴이 늦게 오면 틀린 폭이 남을 수 있고, 선택자를 고친 뒤에는 더 줄어드는 시간이 작았다.
- 상태를 나타내는 클래스가 앞에 있는 `html.drop-push:has(…)`, `html.cite-sheet-open:has(…)`, `html.cal-scroll-view:has(#sticky-group input:focus)`는 두었다. 그 상태인 동안에만 다시 계산한다.

## 검증

- 여는 시간(재방문, 폭 390px의 Chromium, CPU 4배 늦춤, 5회의 중앙값, 고치기 전과 뒤를 같은 때에 잼):

  | 화면 | 스타일 계산 | 메인 스레드가 막힌 시간 | 본문이 보이는 때 |
  | --- | --- | --- | --- |
  | 전례독서 | 581ms → 200ms | 452ms → 258ms | 1,411ms → 1,332ms |
  | 캘린더 목록 | 1,056ms → 299ms | 1,086ms → 555ms | 1,530ms → 1,448ms |
  | 시편 119편 | 355ms → 171ms | 471ms → 423ms | 1,054ms → 1,012ms |
  | 홈 | 213ms → 148ms | 198ms → 190ms | 754ms → 687ms |
  | 전례독서(폭 1024px) | 448ms → 224ms | 407ms → 301ms | 1,504ms → 1,364ms |

- 유닛: `style.test.js`에 `<html>`과 `<body>`에 바로 붙인 `:has()`가 없는지 보는 시험을, `helpers.test.js`에 `clearNode`가 `#app`을 비울 때만 클래스를 떼는지 보는 시험을 더했다. `npm run typecheck` 통과.
- e2e: 바꾼 규칙이 쓰이는 파일 여섯(`test_calendar_view.py`, `test_chapter_title.py`, `test_side_panel.py`, `test_audio_large_player.py`, `test_cite_sheet.py`, `test_small_top_bar.py`)의 443개가 모두 통과했다. 캘린더를 떠나면 여백이 없어지고 돌아오면 다시 생기는지 보는 시험을 더했다.
- 아이폰의 Safari에서는 재지 못했다.
- CI의 첫 실행에서 `test_small_top_bar.py`의 `test_the_calendar_and_the_type_sheet_are_not_open_together[keyboard]`가 실패했다. 이 PR이 만든 문제가 아니라 시험의 순서 문제다. 글자 시트는 열린 다음 프레임에 포커스를 받는데, 시험이 그 전에 달력 단추로 포커스를 보내 Enter가 시트의 「닫기」로 갔다. 그 순서를 일부러 만들면 고치기 전의 앱에서도 똑같이 실패한다. 시트가 포커스를 받은 뒤에 누르게 시험을 고쳤다.

## 갱신한 문서

- `docs/topics/design-system.md`: 「함정」에 pitfalls §47, 「지금 동작」의 `--top-bar-h`를 쓰는 곳
- `docs/coding-pitfalls.md`: §47
- `docs/topics/liturgical.md`, `docs/topics/routing.md`: 바뀐 선택자
- `docs/design/performance.md`: 1단계의 상태

## 리뷰 반영

- 1회차(`/code-review high`, important 1건, nit 3건, 이전부터 있던 문제 1건, 모두 고침). 앱의 코드는 바뀌지 않았다.
  - important: 새 e2e를 기존 시험과 그 데코레이터 사이에 넣어, 기존 시험이 Chromium에서만 도는 표시를 잃었다. 되돌렸다.
  - 새 e2e가 데스크톱의 월간 표도 보게 했다. 유닛 테스트가 `<html>`에 늘 있는 속성과 클래스(`data-theme`, `os-*`)를 앞에 둔 `:has()`도 막게 했다. 원장의 남긴 선택자 목록에 빠진 것을 더했다.
  - 이전부터 있던 문제: `design-system.md`가 `--top-bar-h`를 캘린더만 쓴다고 적은 것을 고쳤다.
  - 전후 선택자가 고르는 요소를 휴대폰과 데스크톱에서 상태의 조합 1,083개씩으로 비교했고 차이가 없었다. 여러 길로 화면을 옮기는 동안 `.cal-scroll-view`가 목록이나 월간 표 없이 남거나 빠진 때도 없었다.
- 2회차(important 없음, nit 2건 고침): 유닛 테스트가 설정으로 늘 켜져 있는 클래스(`cites-shown`, `key-shortcuts-off`)와 `:is(html, body)`를 앞에 둔 `:has()`도 막게 하고, `liturgical.md`에 남은 옛 선택자를 고쳤다.
