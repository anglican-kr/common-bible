---
date: 2026-12-28
branch: style/swap-view-buttons
pr: 1313
title: "feat: 캘린더 목록의 「오늘」을 오늘 줄로, 월간 단추를 목록 단추 앞에"
---

## 요약

큰 화면의 전례독서에서 제목 줄 오른쪽 끝의 「목록으로 보기」와 「월간으로 보기」의 자리를 서로 바꿨다. 왼쪽부터 글자, 「오늘」, 월간, 목록이다.

캘린더 목록의 「오늘」은 오늘의 전례독서가 아니라 목록의 오늘 줄로 간다(ADR-038 §2). 휴대폰과 큰 화면의 목록이 같다. 월간 표와 전례독서의 「오늘」은 그대로 오늘의 전례독서를 연다.

## 확정 · 근거

- **사용자 결정(2026-12-28).** 사용자가 viamedia.anglican.kr의 전례독서 화면을 보고 두 단추의 자리를 바꾸자고 했다.
- **목록의 「오늘」(사용자 결정 2026-12-28).** 목록을 보다 「오늘」을 누르면 목록에서 오늘 날짜로 가기를 바랐다. 2026-11-27의 결정(오늘의 전례독서)을 목록에서만 바꾼다. 월간 표는 말하지 않아 그대로 두었고, 휴대폰의 캘린더도 같은 목록이라 함께 바뀐다(구현하며 정함).
- 월간 표와 캘린더 목록은 보기 단추가 하나뿐이라 그대로다. 작은 화면에는 두 단추가 함께 있는 화면이 없다.

## 검증

- e2e(작업 폴더의 서버, 포트 8153): `test_side_panel.py`의 제목 줄 시험 1개, `test_calendar_view.py` 16개, `test_lectionary_view.py` 25개(관련 시험만 골랐다) 통과. 전체 e2e는 돌리지 않았다.
- 문서 유닛 시험 `tests/unit/docs-*.test.js` 23개와 타입 검사 `npm run typecheck` 통과.
- 「오늘」: 유닛 `calendar*.test.js`, `tab-history.test.js`, 문서 시험 146개 통과. e2e는 이름에 today가 든 시험을 중심으로 `test_calendar_view.py`, `test_lectionary_view.py`, `test_small_top_bar.py`, `test_top_bar.py`, `test_office_readings.py`, `test_evening_prayer.py`, `test_home.py`에서 54개 통과. 목록의 「오늘」로 전례독서를 열던 시험은 월간 표의 「오늘」로 옮겼다.
- 3월의 목록에서 「오늘」을 눌러 오늘 줄로 가고 뒤로 가면 3월의 줄로 돌아오는 것을 1280px과 390px(달력을 내린 채로도)에서 확인했다. 실제 아이폰에서는 확인하지 못했다.
- 1280px 화면을 그림으로 확인했다.

## 갱신한 문서

- ADR-093 §7(단추의 순서)과 이를 인용한 ADR-038, ADR-043, ADR-097.
- ADR-038 §1, §2와 「검토한 대안」, ADR-062 §2, ADR-066 §2, ADR-084 §2: 목록의 「오늘」이 가는 곳.
- `DESIGN.md`, `docs/design/redesign-screens.md`, `docs/topics/liturgical.md`, `docs/topics/routing.md`: 단추의 순서와 목록의 「오늘」.

## 리뷰 반영

1회차(자체 `/code-review high`). 이번 변경의 버그는 없었다. 전례독서의 오른쪽 단추가 하나이고 마지막으로 쓴 보기로 간다는 낡은 설명을 `DESIGN.md`, `docs/topics/liturgical.md`, `js/app/lectionary.js`의 주석에서 지금 동작으로 고쳤다.

2회차(자체 `/code-review high`, 목록의 「오늘」을 더한 뒤). 버그는 없었다. 목록의 「오늘」이 전례독서를 연다고 남아 있던 설명을 ADR-060 §1과 `js/app/lectionary.js`, `js/app/routing.js`의 주석에서 고쳤다.
