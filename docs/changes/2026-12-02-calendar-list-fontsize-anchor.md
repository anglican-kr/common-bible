---
date: 2026-12-02
branch: fix/calendar-list-fontsize-anchor
pr: 773
title: "fix: 글자 크기가 바뀌어도 읽던 자리 지키기"
---

## 요약

글자 크기만 바뀌면 읽던 자리를 잃던 문제를 세 화면에서 고쳤다. 다른 기기에서 동기화한 글자 크기가 이 길로 온다(state-machine.js가 `window.applyFontSize`를 부르고, 화면은 다시 그리지 않는다). PR #768 리뷰에서 찾았고 known-issues 번호는 없다.

- 캘린더 목록(`/calendar/list`): 상단 바 아래의 맨 위 줄이 앞날로 밀리고, 목록이 그 줄을 주소에 적어 주소와 상단 바의 달도 바뀌었다. 목록의 위치 기억은 ADR-038 §2, 맨 위 줄의 선은 ADR-060 §2를 따른다.
- 성경 장(`/gen/1`)과 전례독서(`/lectionary/<날짜>`): 스크롤 값이 그대로 남아 상단 바 아래에 다른 절이 왔다(스크롤 값 1500에서 24px로 바꾸면 그 절이 상단 바 아래 약 1000px, 730px로 밀렸다).

고친 방법은 아래와 같다.


- 글자 크기를 바꾸는 함수(settings-ui.js `applyFontSize`)가 바꾸기 전과 뒤에 창에 알린다(`font-size:before-change`, `font-size:change`).
- 목록은 바꾸기 전에 맨 위 줄과 맨 위 줄의 선(상단 바와 고정된 주간 라벨의 아래 끝) 사이의 거리를 재고, 바꾼 뒤 같은 거리가 되게 스크롤한다(calendar.js `holdTopRow`). 달의 첫 줄이 달 이름과 함께 보이면(`scrollToRow`가 두는 자리) 달 묶음의 위 끝과 상단 바 사이의 거리를 지킨다. 스크롤 값이 바뀐 만큼 멈춤 뒤 맞추기의 기준 자리도 옮긴다(`shiftRest`).
- 성경 장과 전례독서는 라우터가 화면을 그린 뒤 같은 알림을 듣는다(routing.js `holdReadingPlace`). 읽던 절을 저장할 때 쓰는 선(상단 바 아래쪽에서 20px 아래)에서 시작한 마지막 요소를 찾는 부분을 함수로 떼어(`itemAtReadingLine`) 저장(`startScrollTracking`)과 함께 쓴다. 바뀌기 전에 그 요소와 상단 바 사이의 거리를 재고 바뀐 뒤 되살린다. 장은 절(`.verse[data-vref]`), 전례독서는 제목, 독서 이름, 본기도 문단, 절(`h2, h3, p, .verse[data-vref]`)을 본다. 다음 라우트가 시작할 때 구독을 끊는다(`AbortController`).

## 확정 · 근거

- **스크롤 고정이 보정하지 않는 까닭.** 루트 글자 크기를 바꾸면 줄 안의 rem 값이 바뀐다. 2027-05-12 줄에서 `a.cal-row`의 최소 높이(63px에서 84px로), `.cal-row-colors`의 위아래 여백, `.cal-row-readings`의 `top`, `.cal-row-refs`의 아래 여백이 바뀌고, 조상인 `main#app`의 아래 안쪽 여백(81px에서 108px로)도 바뀐다. 기준 요소나 그 조상의 위치, 여백, 크기의 계산값이 바뀌면 브라우저는 그 변화에서 스크롤 고정을 하지 않는다(CSS Scroll Anchoring의 suppression trigger). 같은 자리에서 위쪽에 300px 요소를 넣으면 Chromium이 스크롤 값을 바로 300 올려 지키지만, 글자 크기를 바꾸면 스크롤 값이 1px도 바뀌지 않았다. `main#app`의 여백을 px로 묶어도 결과가 같았다. 기준 요소가 줄 안의 요소라 줄 안의 값만으로도 고정이 꺼지는 것으로 짐작한다.
- **다시 그리지 않고 자리만 되살렸다.** 동기화로 받은 다른 설정은 목록을 다시 그려(`redrawIfSyncedSettingsChanged`) 주소의 줄로 돌아온다. 글자 크기는 줄의 글이 바뀌지 않아 다시 그릴 까닭이 없다. 그래서 위쪽 줄을 더할 때 보던 줄을 지키는 방식(`keepRowInPlace`)처럼 같은 태스크 안에서 재고 고친다.

## 구현하며 정함(위임)

- **알리는 방식은 창의 이벤트 둘이다.** `applyFontSize`가 바꾸기 전과 뒤에 이벤트를 보내고 목록과 라우터가 듣는다. 동기화로 다시 그리기 전에 알리는 `route:before-redraw`와 같은 방식이다. 다른 안은 (가) 목록이 상단 바의 크기 관찰(`ResizeObserver`)에서 자리를 되살리는 것이었다. 관찰은 바뀐 뒤에 오므로 바뀌기 전의 맨 위 줄을 스크롤할 때마다 적어 두어야 하고, 데스크톱에서 상단 바가 접힐 때도 같은 관찰이 와서 가려야 했다. (나) `applyFontSize`가 목록의 함수를 직접 부르는 것은 설정 모듈이 캘린더를 알아야 해서 버렸다.
- **캘린더 목록은 거리를 px 그대로 지킨다.** 줄이 상단 바 아래에 반쯤 가려 있었으면 가린 길이(px)를 그대로 둔다. 줄이 커져도 그 줄이 맨 위 줄로 남는다. 줄은 멈출 때 라벨 바로 아래에 맞추므로 대개 가린 길이가 없다.
- **성경 장과 전례독서는 상단 바 밑에서 시작한 요소의 가린 몫을 높이에 대한 비율로 지킨다.** 상단 바 아래에서 시작했으면(거리 0-20px) px 그대로다. 처음에는 목록처럼 px만 지켰는데, 전례독서에서 24px 뒤 16px로 줄이자 상단 바 밑에서 121px 앞에 시작한 절이 짧아져 다음 절이 읽는 선에 왔다. 읽는 선의 절이 바뀌면 다음에 저장하는 읽던 절도 바뀐다. 비례로 바꾸자 그 절이 남았다.
- **장과 전례독서의 자리 재기는 읽던 절 저장의 선을 그대로 쓴다.** 새로 재는 방법을 만들지 않으려고, 저장(`startScrollTracking`)의 반복문을 `itemAtReadingLine`으로 떼어 함께 쓴다. 저장의 동작(숫자가 아닌 `data-vref`를 건너뛰고, 선보다 아래의 첫 절에서 멈춘다)은 그대로다.
- **달 이름의 경우를 따로 둔다.** 달의 첫 줄이 달 이름과 함께 보이면 줄 대신 달 묶음의 위 끝을 지킨다. 줄을 지키면 커진 달 이름이 상단 바 밑으로 들어가 잘린다(줄만 지키게 바꾸면 새 시험이 실패한다. 아래 「검증」).
- 같은 값으로 다시 적용해도(동기화마다 `applyFontSize`를 부른다) 거리가 같아 스크롤하지 않는다. 알림을 거르지 않았다.

## 검증

- 새 e2e `test_font_size_change_keeps_the_top_row`(스크롤 고정이 있는 경우와 없는 경우): 시계를 2026-11-17로 고정하고 `/calendar/list/2027-05-01`을 연 뒤 `applyFontSize`를 24, 16, 22px로 부른다. 맨 위 줄이 그대로이고 달 묶음의 위 끝이 상단 바 아래 2px 안에 있으며, 주소와 상단 바의 달(「2027년 5월」)이 그대로다. 이어 2027-05-12 줄로 내려 16, 24px로 부르고 그 줄이 주간 라벨 바로 아래 2px 안에 있는지 본다. 2개 통과, 다섯 번 되풀이해 모두 통과(작업 폴더 서버 8098, Chromium 헤드리스, 390x844).
- 변이 검사: 알림을 빼면(고치기 전과 같다) 2개 모두 실패한다. 24px에서 맨 위 줄이 2027-04-24가 된다. 달 이름의 경우를 끄면(늘 줄을 지키면) 2개 모두 실패한다(달 묶음이 66px 위로 올라간다).
- 새 e2e `test_font_size_change_keeps_the_verse_under_the_top_bar`(`test_features.py`)와 `test_font_size_change_keeps_the_reading_under_the_top_bar`(`test_lectionary_view.py`, 시계 2026-11-17 고정): 390x844에서 스크롤 값 1500에 두고 `applyFontSize`를 24, 16, 22px로 부른다. 읽는 선의 요소가 그대로이고 상단 바와의 거리가 지켜야 할 거리(가린 몫의 비율) 2px 안이다. 장은 이어 20절을 상단 바 아래 5px에 두고 18, 24px로 부르며 거리가 2px 안인지 본다. 2개 통과, 세 번 되풀이해 모두 통과.
- 변이 검사: `holdReadingPlace`를 부르지 않으면 2개 모두 실패한다(24px에서 그 요소가 상단 바 아래 998px, 731px로 밀린다). 비율 대신 px만 지키면 2개 모두 실패한다.
- `npm run typecheck` 통과, `npm test` 2191개 통과.
- `tests/e2e/test_calendar_view.py` 전체 한 번: 154개 통과, 7개 실패. 실패한 7개는 `origin/dev`의 calendar.js와 settings-ui.js로 되돌려 같은 서버에서 다시 돌려도 모두 실패해 이 변경과 상관없다. 날짜에 따라 실패하는 시험(`test_view_button_switches_between_month_and_list_keeping_the_month`, `test_desktop_list_puts_the_row_under_the_bar` 둘, `test_desktop_list_from_the_month_keeps_the_address` 둘, `test_the_dropped_calendar_fills_the_first_and_last_weeks_with_faded_neighbouring_days`)과 「남은 일」에 적힌 날짜 칸 여백 시험(`test_list_date_cell_keeps_date_bar_and_weekday_together_with_even_spacing`)이다.
- 장과 전례독서를 더한 뒤 `test_features.py`, `test_lectionary_view.py`, `test_navigation.py`, `test_settings.py`(설정 화면의 글자 크기 단추도 `applyFontSize`를 부른다)를 한 번 돌려 275개 모두 통과했다. dev와 견줄 실패가 없었다. 캘린더의 글자 크기 시험과 동기화 다시 그리기 시험도 다시 돌려 통과했다.

## 갱신한 문서

- `docs/topics/liturgical.md` 「캘린더 목록 보기」의 「보던 줄을 기억한다」: 글자 크기가 바뀌어도 맨 위 줄과 주소가 그대로인 동작과 까닭
- `docs/topics/liturgical.md` 「전례독서 화면: 주소와 모델」: 글자 크기가 바뀌어도 읽던 곳이 그대로인 동작
- `docs/topics/routing.md` 「읽던 절 저장과 되돌아가기」: 장 화면의 같은 동작과 `holdReadingPlace`

## 리뷰 반영

1회차(적대적 리뷰, 2026-12-02). 확인된 결함은 없었다. `applyFontSize`를 부르는 네 곳(앱 시작, 설정 단추, 동기화, 동기화와 함께 다시 그리기), 화면 20번 이동 뒤의 구독 수, 읽던 절 저장의 결과, 캘린더 주소 쓰기 횟수, 작은 화면 달력을 연 채 바꾸기(§83의 관찰과 다투지 않음), 320px과 1280px를 재현해 보았다.

- 두 시험 파일에 똑같이 있던 시험 도우미(`MARK_READING_PLACE`, `READING_PROBE_GAP`, 지킬 거리 계산)를 `tests/e2e/conftest.py`로 옮겼다(`held_gap`). 글자 크기 시험 4건이 그대로 통과한다.
- 재현하지 못한 의심 하나를 적어 둔다. 검색에서 연 장의 부드러운 스크롤(§52)이 도는 0.5초쯤 사이에 동기화된 글자 크기가 오면, 자리 지키기의 즉시 스크롤이 부드러운 스크롤을 끊을 수 있다. 드물어 고치지 않았다.
