---
date: 2026-12-24
branch: feat/parallel-title-1170
pr: 1174
title: "feat: 병행 본문 ※에서 연 시트와 패널의 제목을 「병행 본문」으로"
---

## 요약

병행 본문 ※의 작은 창에서 참조를 눌러 연 시트와 패널의 제목을 「인용된 구절」이 아니라 「병행 본문」으로 했다(이슈 #1170, ADR-027 §2 「화면」). 인용 칩에서 열면 「인용된 구절」 그대로다.

## 확정 · 근거

- **사용자 결정(2026-12-24).** 병행(`parallel`) 태그가 붙은 본문은 시트와 패널의 제목을 「인용된 구절」이 아니라 「병행 본문」으로 한다.
- **연 곳으로 나눈다.** `parallels.js`가 `openCiteSheet`에 다섯째 인자 `"parallel"`을 넘기고, `citations.js`의 `_setSheetTitle`이 제목을 정한다. 인용 칩에 함께 적힌 병행 참조(`data-cite-parallels`, ADR-022 §2)는 인용이므로 칩에서 열면 늘 「인용된 구절」이다.
- **같은 이름을 쓰는 곳.** 시트의 이름은 제목을 가리키는 `aria-labelledby`로 읽히므로 제목을 바꾸면 따라간다. 두 열의 패널 손잡이의 읽는 이름(「병행 본문 패널 자리」)은 손잡이를 처음 만들 때 정해지므로 제목을 바꿀 때 함께 고친다. 손잡이 메뉴와 옮긴 뒤의 알림은 도킹 등록의 이름(`dock.name`)을 그때마다 읽으므로, 그 이름을 지금 제목을 돌려주는 값으로 했다.
- **연 채로 오가면** 제목도 바뀐다(칩 → ※ → 칩). 「› 더 보기」로 넓히거나 돌아올 때는 제목을 바꾸지 않는다.
- **전례독서 화면의 ※**도 장 화면과 같은 `parallels.js`의 참조 단추로 시트를 열므로 같다.

## 검증

- 유닛(3514개, `parallels.test.js`에 참조 단추가 `"parallel"`로 여는지 더함)과 `npm run typecheck` 통과
- e2e: `test_cite_sheet.py`에 휴대폰, 좁힌 PC 창, 두 열의 창에서 칩과 ※를 오가며 제목, 시트의 이름, 손잡이와 그 메뉴의 이름을 보는 시험을 더했다(누가복음 10장). 고치기 전의 코드에서는 세 경우 모두 실패한다.
- 관련 e2e 네 파일(`test_cite_sheet.py`, `test_note_tooltip.py`, `test_lectionary_cites.py`, `test_dock_sides.py`) 95개 통과, 1개 실패. 실패한 `test_note_tooltip.py::test_tab_walks_through_the_parallel_tooltip_after_its_anchor[chromium-desktop]`는 이 변경 전의 `release/3.0`에서도 실패하는 시험이다(#1063에 적힘).

## 갱신한 문서

- ADR-027(§2 「화면」의 시트 제목), ADR-022(§6의 머리)
