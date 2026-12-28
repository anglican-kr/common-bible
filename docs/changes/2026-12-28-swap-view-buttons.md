---
date: 2026-12-28
branch: style/swap-view-buttons
pr: 1313
title: "style: 전례독서 제목 줄의 월간 단추를 목록 단추 앞에"
---

## 요약

큰 화면의 전례독서에서 제목 줄 오른쪽 끝의 「목록으로 보기」와 「월간으로 보기」의 자리를 서로 바꿨다. 왼쪽부터 글자, 「오늘」, 월간, 목록이다.

## 확정 · 근거

- **사용자 결정(2026-12-28).** 사용자가 viamedia.anglican.kr의 전례독서 화면을 보고 두 단추의 자리를 바꾸자고 했다.
- 월간 표와 캘린더 목록은 보기 단추가 하나뿐이라 그대로다. 작은 화면에는 두 단추가 함께 있는 화면이 없다.

## 검증

- e2e(작업 폴더의 서버, 포트 8153): `test_side_panel.py`의 제목 줄 시험 1개, `test_calendar_view.py` 16개, `test_lectionary_view.py` 25개(관련 시험만 골랐다) 통과. 전체 e2e는 돌리지 않았다.
- 문서 유닛 시험 `tests/unit/docs-*.test.js` 23개와 타입 검사 `npm run typecheck` 통과.
- 1280px 화면을 그림으로 확인했다.

## 갱신한 문서

- ADR-093 §7(단추의 순서)과 이를 인용한 ADR-038, ADR-043, ADR-097.
- `DESIGN.md`, `docs/design/redesign-screens.md`, `docs/topics/liturgical.md`, `docs/topics/routing.md`: 단추의 순서.
