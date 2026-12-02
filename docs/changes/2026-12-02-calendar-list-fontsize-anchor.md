---
date: 2026-12-02
branch: fix/calendar-list-fontsize-anchor
title: "fix: 캘린더 목록에서 글자 크기가 바뀌어도 맨 위 줄 지키기"
---

## 요약

캘린더 목록(`/calendar/list`)을 연 채 글자 크기만 바뀌면 상단 바 아래의 맨 위 줄이 앞날로 밀리고, 목록이 그 줄을 주소에 적어 주소와 상단 바의 달도 바뀌던 문제를 고쳤다. 다른 기기에서 동기화한 글자 크기가 이 길로 온다(state-machine.js가 `window.applyFontSize`를 부른다). PR #768 리뷰에서 찾았고 known-issues 번호는 없다. 목록의 위치 기억은 ADR-038 §2, 맨 위 줄의 선은 ADR-060 §2를 따른다.

- 글자 크기를 바꾸는 함수(settings-ui.js `applyFontSize`)가 바꾸기 전과 뒤에 창에 알린다(`font-size:before-change`, `font-size:change`).
- 목록은 바꾸기 전에 맨 위 줄과 맨 위 줄의 선(상단 바와 고정된 주간 라벨의 아래 끝) 사이의 거리를 재고, 바꾼 뒤 같은 거리가 되게 스크롤한다(calendar.js `holdTopRow`). 달의 첫 줄이 달 이름과 함께 보이면(`scrollToRow`가 두는 자리) 달 묶음의 위 끝과 상단 바 사이의 거리를 지킨다. 스크롤 값이 바뀐 만큼 멈춤 뒤 맞추기의 기준 자리도 옮긴다(`shiftRest`).

## 확정 · 근거

- **스크롤 고정이 보정하지 않는 까닭.** 루트 글자 크기를 바꾸면 줄 안의 rem 값이 바뀐다. 2027-05-12 줄에서 `a.cal-row`의 최소 높이(63px에서 84px로), `.cal-row-colors`의 위아래 여백, `.cal-row-readings`의 `top`, `.cal-row-refs`의 아래 여백이 바뀌고, 조상인 `main#app`의 아래 안쪽 여백(81px에서 108px로)도 바뀐다. 기준 요소나 그 조상의 위치, 여백, 크기의 계산값이 바뀌면 브라우저는 그 변화에서 스크롤 고정을 하지 않는다(CSS Scroll Anchoring의 suppression trigger). 같은 자리에서 위쪽에 300px 요소를 넣으면 Chromium이 스크롤 값을 바로 300 올려 지키지만, 글자 크기를 바꾸면 스크롤 값이 1px도 바뀌지 않았다. `main#app`의 여백을 px로 묶어도 결과가 같았다. 기준 요소가 줄 안의 요소라 줄 안의 값만으로도 고정이 꺼지는 것으로 짐작한다.
- **다시 그리지 않고 자리만 되살렸다.** 동기화로 받은 다른 설정은 목록을 다시 그려(`redrawIfSyncedSettingsChanged`) 주소의 줄로 돌아온다. 글자 크기는 줄의 글이 바뀌지 않아 다시 그릴 까닭이 없다. 그래서 위쪽 줄을 더할 때 보던 줄을 지키는 방식(`keepRowInPlace`)처럼 같은 태스크 안에서 재고 고친다.

## 구현하며 정함(위임)

- **알리는 방식은 창의 이벤트 둘이다.** `applyFontSize`가 바꾸기 전과 뒤에 이벤트를 보내고 목록이 듣는다. 동기화로 다시 그리기 전에 알리는 `route:before-redraw`와 같은 방식이다. 다른 안은 (가) 목록이 상단 바의 크기 관찰(`ResizeObserver`)에서 자리를 되살리는 것이었다. 관찰은 바뀐 뒤에 오므로 바뀌기 전의 맨 위 줄을 스크롤할 때마다 적어 두어야 하고, 데스크톱에서 상단 바가 접힐 때도 같은 관찰이 와서 가려야 했다. (나) `applyFontSize`가 목록의 함수를 직접 부르는 것은 설정 모듈이 캘린더를 알아야 해서 버렸다.
- **지키는 거리는 px 그대로다.** 줄이 상단 바 아래에 반쯤 가려 있었으면 가린 길이(px)를 그대로 둔다. 줄이 커져도 그 줄이 맨 위 줄로 남는다. 글자 크기에 비례해 늘리지 않았다.
- **달 이름의 경우를 따로 둔다.** 달의 첫 줄이 달 이름과 함께 보이면 줄 대신 달 묶음의 위 끝을 지킨다. 줄을 지키면 커진 달 이름이 상단 바 밑으로 들어가 잘린다(줄만 지키게 바꾸면 새 시험이 실패한다. 아래 「검증」).
- 같은 값으로 다시 적용해도(동기화마다 `applyFontSize`를 부른다) 거리가 같아 스크롤하지 않는다. 알림을 거르지 않았다.

## 검증

- 새 e2e `test_font_size_change_keeps_the_top_row`(스크롤 고정이 있는 경우와 없는 경우): 시계를 2026-11-17로 고정하고 `/calendar/list/2027-05-01`을 연 뒤 `applyFontSize`를 24, 16, 22px로 부른다. 맨 위 줄이 그대로이고 달 묶음의 위 끝이 상단 바 아래 2px 안에 있으며, 주소와 상단 바의 달(「2027년 5월」)이 그대로다. 이어 2027-05-12 줄로 내려 16, 24px로 부르고 그 줄이 주간 라벨 바로 아래 2px 안에 있는지 본다. 2개 통과, 다섯 번 되풀이해 모두 통과(작업 폴더 서버 8098, Chromium 헤드리스, 390x844).
- 변이 검사: 알림을 빼면(고치기 전과 같다) 2개 모두 실패한다. 24px에서 맨 위 줄이 2027-04-24가 된다. 달 이름의 경우를 끄면(늘 줄을 지키면) 2개 모두 실패한다(달 묶음이 66px 위로 올라간다).
- `npm run typecheck` 통과, `npm test` 2191개 통과.
- `tests/e2e/test_calendar_view.py` 전체 한 번: 154개 통과, 7개 실패. 실패한 7개는 `origin/dev`의 calendar.js와 settings-ui.js로 되돌려 같은 서버에서 다시 돌려도 모두 실패해 이 변경과 상관없다. 날짜에 따라 실패하는 시험(`test_view_button_switches_between_month_and_list_keeping_the_month`, `test_desktop_list_puts_the_row_under_the_bar` 둘, `test_desktop_list_from_the_month_keeps_the_address` 둘, `test_the_dropped_calendar_fills_the_first_and_last_weeks_with_faded_neighbouring_days`)과 「남은 일」에 적힌 날짜 칸 여백 시험(`test_list_date_cell_keeps_date_bar_and_weekday_together_with_even_spacing`)이다.
- 성경 장(`/gen/1`)과 전례독서(`/lectionary/2026-11-17`)는 고치지 않았다. 알림을 듣지 않아 동작은 전과 같다. 다만 두 화면도 글자 크기만 바뀌면 스크롤 값이 그대로라 맨 위의 절이 바뀐다(스크롤 값 1500에서 24px로 바꾼 측정). 범위 밖이라 따로 다룬다.

## 갱신한 문서

- `docs/topics/liturgical.md` 「캘린더 목록 보기」의 「보던 줄을 기억한다」: 글자 크기가 바뀌어도 맨 위 줄과 주소가 그대로인 동작과 까닭
