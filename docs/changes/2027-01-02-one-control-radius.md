---
date: 2027-01-02
branch: style/one-control-radius
pr: 1393
title: "style: 단추와 탭의 모서리를 선택 상자와 같게 맞추기 (anglican-kr/common-bible#1215)"
---

## 요약

글자가 있는 단추, 고르는 탭(세그먼트), 입력 칸, 선택 상자의 모서리를 10px(`--radius-md`) 하나로 맞춘다. 몇 시간 전의 #1392는 단추와 탭을 14px, 칸을 10px로 나누었다. 설정 줄의 단추는 높이가 28px라 14px면 알약처럼 보여, 같은 카드의 선택 상자와 달랐다. 단추만 쓰던 값 `--radius-btn`은 없앤다.

## 확정 · 근거

- 사용자가 아이폰에서 선택 상자와 탭의 모서리가 다르고 설정의 「시스템」 단추와 프로필 메뉴의 「편집」이 더 둥글다고 보고, 단추도 다른 상자와 같게 맞추기로 했다(2027-01-02).
- 탭에서 고른 칸은 8px(`--radius`)다. 바탕의 10px에서 안쪽 여백 2px을 뺀 값이라 두 모서리 사이의 간격이 고르다.
- 알약이던 글자 단추도 함께 바꾼다: 메뉴의 「편집」, 홈의 「가까운 교회 찾기」, 전체 화면 실패의 단추. 플레이어의 재생 속도와 타이머 칸은 12px에서 10px이 된다(뒤의 셋은 같은 규칙을 적용한 Claude 판단).
- 바꾸지 않은 것: 스위치, 탭 바와 선택 바처럼 떠 있는 바, 그림만 있는 원형 단추(좁은 화면에서 글을 숨긴 「가까운 교회 찾기」 포함), 검색 창과 책 고르기 칸(12px, 먼저 정한 값).

## 보안 리뷰

Antigravity CLI의 Neon 모델(노력 high)로 했다. 판정은 「머지 가능」이고 찾은 문제가 없다.

## 검증

- 유닛 `node --test tests/unit/*.test.js` 4,021개 통과. `style.test.js`의 모서리 시험을 한 값으로 고쳤고, 고치기 전의 CSS에서 실패하는 것을 보았다.
- e2e: `test_settings.py`, `test_profile_menu.py`, `test_reminders.py`, `test_confirm_dialogs.py` 216개 통과.
- e2e: `test_home.py`, `test_church_finder.py`, `test_audio_timer.py`, `test_audio_controls.py`, `test_a11y_axe.py`, `test_fonts.py`, `test_rem_widths.py`, `test_settings_popover.py`, `test_liturgical_lazy_load.py`, `test_bookmark_popover.py` 288개 가운데 287개 통과. 나머지 하나(`test_settings_popover.py`에서 팝오버를 닫으면 연 곳으로 포커스가 가는지 보는 것)는 단독으로 통과한다. 열두 개를 동시에 돌리면 고치기 전의 코드에서도 24번에 2번 실패한다. 컴퓨터가 바쁠 때만 드러나는 시험의 문제로 보고 고치지 않았다.
- 홈, 프로필 메뉴, 설정, 프로필 편집, 「전례독서 알림」을 고치기 전과 나란히 찍어 보았다. 홈을 뺀 화면은 다크도 보았다.

## 갱신한 문서

- `DESIGN.md` §5, §6, §7, `docs/design/seasonal-visual-system.md`, `docs/design/church-finder.md`, `docs/decisions/090-home-tab-and-navigation.md`, `docs/topics/design-system.md`
