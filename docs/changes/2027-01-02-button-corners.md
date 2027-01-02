---
date: 2027-01-02
branch: style/button-corners
pr: 1392
title: "style: 글자가 있는 단추의 모서리를 하나로 맞추고 고르는 탭을 부드럽게 바꾸기 (anglican-kr/common-bible#1215)"
---

## 요약

글자가 있는 단추의 모서리가 화면마다 4, 6, 8, 10, 12, 14, 16px로 달랐다. 모두 14px(`--radius-btn`)로 맞추고, 쓰거나 고르는 칸은 10px(`--radius-md`)로 맞춘다(`DESIGN.md` §5). 고르는 탭(설정과 글자 패널의 글자 크기와 테마, 「전례독서 알림」의 「모든 날」과 「요일별」)은 둥근 바탕 위에 고른 칸이 밝게 놓인 모양이 된다(ADR-041 §9).

## 확정 · 근거

- 사용자가 「전례독서 알림」을 써 보다가 탭이 예쁘지 않고 화면마다 단추의 모서리가 다르다고 했다. 비교 그림을 보고 이 안을 골랐다(2027-01-02).
- 값 14px는 확인 창, 교회, 홈의 단추가 이미 쓰던 값이고 `docs/design/seasonal-visual-system.md`의 제안이었다. 높이 28px의 작은 단추는 같은 값으로도 알약처럼 보인다.
- 「모든 날」과 「요일별」을 스위치로 바꾸는 안은 채택하지 않았다. 요일마다의 스위치 일곱 개 위에 스위치가 하나 더 쌓인다.
- 고른 칸에 옅은 테두리를 둔다(Claude 판단). 그림자와 굵기만으로는 고른 것을 구별하기 어렵다(WCAG 1.4.11). 다크에서는 고른 칸이 바탕보다 밝도록 색을 따로 정했다.
- 프로필 편집의 「로그아웃」은 글자를 가운데로 옮겼다.
- 바꾸지 않은 것: 알약(메뉴의 「편집」, 홈의 「가까운 교회 찾기」, 빈 화면의 링크, 선택 바), 그림만 있는 단추, 목록의 줄, 검색 창(12px).

## 보안 리뷰

Antigravity CLI의 Neon 모델(노력 high)로 했다. 판정은 「머지 가능」이고 찾은 문제가 없다.

## 검증

- 유닛 `node --test tests/unit/*.test.js` 4,021개 통과. `style.test.js`에 모서리의 규칙과, 절기마다 탭의 대비를 보는 시험을 더했다.
- e2e: `test_settings.py`, `test_confirm_dialogs.py`, `test_profile_menu.py`, `test_a11y_axe.py`, `test_reminders.py` 238개 가운데 236개 통과. 나머지 둘(`test_first_screen_time_waits_for_a_screen_that_is_drawn`, `test_menu_closes_on_escape_or_outside_and_gives_focus_back`)은 단독으로 통과한다. 메뉴의 것은 여덟 개를 동시에 돌리면 알림 기능을 넣기 전의 코드(`1aa5a278`)에서도 실패한다. 컴퓨터가 바쁠 때만 드러나는 시험의 문제로 보고 고치지 않았다.
- e2e: 글자 패널과 폭을 보는 `test_fonts.py`, `test_settings_popover.py`, `test_rem_widths.py`, `test_side_panel.py`, `test_install_guide.py` 189개 통과. `test_fonts.py`가 탭의 안쪽 여백을 px로 고정한 것을 잡아 rem으로 고쳤다.
- 프로필 편집, 설정, 글자 패널, 「전례독서 알림」, 검색을 라이트와 다크로 찍어 보았다.

## 갱신한 문서

- `DESIGN.md` §5, §6, `docs/design/seasonal-visual-system.md`, `docs/decisions/041-settings-structure-and-lectionary-preferences.md` §9, `docs/topics/design-system.md`
