---
pr: 1007
date: 2026-12-22
branch: docs/design-five-decisions
title: "docs: 새 디자인에서 구현 전에 정할 다섯 가지를 확정"
---

## 요약

`docs/pending-decisions.md` 1-7에 두었던 다섯 가지를 사용자가 모두 권고대로 정했다. ADR-088과 설계 문서에 결정으로 옮기고 1-7을 지웠다. 화면과 토큰은 바꾸지 않았다.

## 확정 · 근거

사용자 결정이다(2026-12-22).

- 제목 표시줄의 1px 선은 지금처럼 둔다. 구현한 뒤 선을 없앤 모습과 실제 기기에서 비교해 다시 정한다.
- 절기의 색은 자정을 기준으로 바꾸고, 월간 표는 보이는 달과 상관없이 오늘의 절기 색을 쓴다.
- 알림의 수와 통계의 점에는 루브릭 색을 쓰지 않는다. 알림의 수는 히어로의 단추와 같은 색이다.
- 채운 북마크 리본은 본문 색이다.
- `--text-tertiary`는 라이트 `#716b61`, 다크 `#9d958b`다.

이 결정으로 새로 생긴 물음 둘은 `docs/design/seasonal-visual-system.md` 「정하지 않은 것」에 두었다. 통계에서 감사성찬례의 점을 무슨 색으로 할지와, 다른 날의 전례독서를 열었을 때 바탕을 무슨 절기의 색으로 할지다.

## 검증

- `node --test tests/unit/docs-*.test.js`: 22건 통과, 1건은 데이터 서브모듈을 받지 않아 건너뜀.
- `tools/prose/prose.py lint`: 바꾼 문서에서 확정 위반 없음.
- 「오늘」이 바뀌는 기준은 코드로 확인했다(`js/app/lectionary.js`의 `todayKey()`와 `visibilitychange` 처리).
- 코드를 바꾸지 않아 e2e는 돌리지 않았다.

## 갱신한 문서

- `docs/decisions/088-seasonal-visual-system.md`: §1, §6, 「검토한 대안」
- `docs/design/seasonal-visual-system.md`, `docs/design/redesign-screens.md`: 다섯 가지를 결정으로
- `docs/pending-decisions.md`: 1-7을 지움
