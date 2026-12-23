---
date: 2026-12-24
branch: test/propers-panel-place-1063
pr: 1076
title: "chore: 특정문 패널의 자리 시험을 두 열의 배치 규칙에 맞추기"
---

## 요약

`test_eucharist_rite.py`의 `test_propers_sheet_is_a_side_panel_on_desktop`가 큰 화면의 특정문 패널이 창의 오른쪽 가장자리에서 늘 12px이라고 보고 있어, #1059 뒤로 실패했다. 패널의 오른쪽 거리를 두 열의 배치(ADR-097 §4)가 정한 값과 비교하게 고쳤다. 앱은 바꾸지 않았다. 이슈 #1063.

## 확정 · 근거

- 앱의 결함이 아니다. 기본 창 폭 1280px은 ADR-097 §4의 「묶음」 구간(1257px부터)이다.
  - 이 구간에서는 화면, 40px, 패널을 더한 묶음이 창의 가운데에 서고, 패널은 화면의 왼쪽 여백만큼 오른쪽 가장자리에서 떨어진다.
  - 1280px에서는 약 23.5px이다(시험에서 잰 값 23.75px).
  - 12px은 화면이 그 자리에 있는 「그대로」 구간과, 묶음도 들어가지 않는 「옆」 구간에서만이다. 이 규칙은 #1059(2026-12-23)가 정했고, 오른쪽 패널의 시험(`test_side_panel.py`)은 이미 이 규칙으로 본다.
- 고친 시험은 다음을 본다.
  - 배치가 「묶음」(`data-two-col="bundle"`)이다.
  - 패널의 오른쪽 거리가 `overlay.js placeTwoColumns`가 적은 `--two-col-panel-right`와 같고, 그 값이 화면의 왼쪽 여백과 같으며 12px 이상이다.
  - 위와 아래의 12px, 폭, 손잡이, 제목은 그대로 본다.

## 검증

- e2e `test_eucharist_rite.py::test_propers_sheet_is_a_side_panel_on_desktop` 통과(전에는 `release/3.0`에서 실패)

## 갱신한 문서

- 없음(시험만 바꿨다)
