---
pr: 1016
date: 2026-12-22
branch: docs/design-issue-numbers
title: "docs: 새 디자인의 화면마다 맡은 이슈 번호"
---

## 요약

새 디자인에서 맡은 이슈가 없던 일 여덟 가지를 GitHub 이슈로 만들고(#1008부터 #1015까지), `docs/design/redesign-screens.md`의 제목과 「고칠 ADR」 표에 이슈 번호를 적었다. 화면과 토큰은 바꾸지 않았다.

## 확정 · 근거

- 이슈 여덟 개를 만드는 것은 사용자 결정이다(2026-12-22).
- 시작 화면의 색(ADR-007 §1, §2)은 #942에서 #1008로 옮겼다. 시각 체계의 토큰과 함께 바꿔야 한다.
- 절 선택 바(ADR-010 「절 선택 모드」, ADR-029 §5)는 새 이슈를 만들지 않고 #997에 두었다. 그 이슈의 본문에 이미 있다. 「화면 꺼짐 방지」(ADR-065 §1)도 같은 까닭으로 #939에 두었다.
- 구현하는 차례와 로드맵은 바꾸지 않았다. 아직 사용자가 정하지 않았다.

## 검증

- `node --test tests/unit/docs-*.test.js`: 22건 통과, 1건은 데이터 서브모듈을 받지 않아 건너뜀.
- `tools/prose/prose.py lint`: 바꾼 문서에서 확정 위반 없음.
- 「고칠 ADR」 표에 이슈가 「없음」인 줄이 남지 않은 것을 확인했다.
- 코드를 바꾸지 않아 e2e는 돌리지 않았다.

## 갱신한 문서

- `docs/design/redesign-screens.md`, `docs/design/seasonal-visual-system.md`: 이슈 번호
- `docs/topics/design-system.md`: 「남은 일」의 이슈 번호
