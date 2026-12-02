---
date: 2026-12-02
branch: test/calendar-e2e-dates
pr: 768
title: "fix: 캘린더 e2e가 오늘 날짜에 따라 실패하지 않게"
---

## 요약

캘린더 e2e가 돌리는 날에 따라 실패하던 세 문제를 시험만 고쳐 해소했다(known-issues §59, §78, §91). 앱은 정한 대로 동작했고 앱 코드는 바꾸지 않았다.

- `conftest.py`에 캘린더 시험의 오늘 `TODAY`(2026-11-17)와 브라우저의 시계를 그날로 고정하는 `freeze_today`를 두었다. 날짜를 고른 까닭과 지켜야 할 조건은 그 주석에 있다.
- `test_calendar_view.py`의 자동 픽스처 `_frozen_today`가 그 파일의 시험이 만드는 모든 브라우저 컨텍스트(`desktop_context`, `mobile_context`, `browser.new_context`)의 오늘을 `TODAY` 낮 12시로 고정한다. 시험이 기대하는 오늘(`_this_month`, 오늘 줄, 70일 뒤와 40일 뒤)도 `datetime.date.today()` 대신 `TODAY`로 계산한다.
- 시험마다 따로 고정하던 것(`_freeze_today` 34곳, 2026-11-17로 고정하는 줄 7곳)과 오늘 낮 12시로 고정하던 `fix_noon`(9곳)은 자동 픽스처가 맡아 지웠다. 다른 날이나 시각이 필요한 시험(2026-12-01, 2026-12-15, 2026-12-16)은 전처럼 페이지에서 시계를 다시 고정한다.
- `test_navigation.py`의 `test_first_screen_sends_one_page_view`도 컨텍스트의 오늘을 고정한다. `calendar/list/2026-12-15`의 경우가 그날 돌리면 주소에서 날짜가 빠져 실패할 것이었다(§78의 `test_navigation.py:860`).

## 구현하며 정함(위임)

- **시계를 고정하는 방식으로 했다.** 겹치지 않는 날짜를 시험마다 계산하는 안(§78의 첫 번째 고치는 법)은 고정한 날짜를 쓰는 시험 수십 곳을 고쳐야 하고, 데이터에 따라 정한 날(대림 1주일, 성탄) 같은 날짜를 계산할 수 없다. 시계를 고정하면 날짜를 그대로 두고 한 곳에서 끝난다. 이미 쓰던 방식(`_freeze_today`, 2026-11-17)이기도 하다.
- **고정할 날은 2026-11-17이다.** 이미 서른 곳 넘게 쓰던 날이고, 고정해 쓰는 날짜(2026-12-15, 2026년 12월, 2027-03-01)와 다르며, 70일 뒤(2027-01-26)와 40일 뒤(2026-12-27)가 달의 첫날이 아니다.
- **파일 전체에 자동으로 고정했다.** 시험마다 부르게 하면 새 시험이 빠뜨려 같은 문제가 다시 생긴다. `browser.new_context`를 감싸는 것은 `conftest.py`의 `browser` 픽스처가 이미 쓰는 방식이다.
- **`fix_noon`은 지웠다.** 쓰는 곳이 `test_calendar_view.py`뿐이었고, 실제 오늘 날짜로 다시 고정해 자동 고정을 덮어쓴다.
- **다른 e2e 파일은 그대로 두었다.** 아래 「검증」의 훑어보기 결과.

## 검증

- e2e `test_calendar_view.py`와 `test_navigation.py`(2026-12-02, Chromium): 225건 통과, 2건 실패. 실패한 둘은 날짜와 상관없는 known-issues §84(`test_list_date_cell_keeps_date_bar_and_weekday_together_with_even_spacing`)와 §90(`test_the_dropped_calendar_fills_the_first_and_last_weeks_with_faded_neighbouring_days`)이다.
- 실패하던 날을 흉내 내 돌렸다. pytest 플러그인으로 Python의 `datetime.date.today()`와 모든 새 브라우저 컨텍스트의 시계(낮 12시)를 그날로 바꾸고, 날짜에 기대는 시험 37건(§59, §78, §91에 적힌 시험과 오늘을 쓰는 시험, `test_first_screen_sends_one_page_view`)을 고친 시험과 dev(`7a835455`)의 시험으로 돌렸다. 앱은 같다.

  | 흉내 낸 오늘 | 고친 시험 | dev의 시험 |
  | --- | --- | --- |
  | 2026-12-02(§91) | 37건 통과 | 5건 실패(`test_view_button_switches_between_month_and_list_keeping_the_month`, `test_desktop_list_puts_the_row_under_the_bar`와 `test_desktop_list_from_the_month_keeps_the_address`의 두 경우씩) |
  | 2026-12-15(§78) | 37건 통과 | 9건 실패(위 다섯에 `test_list_waits_for_scrollend_before_treating_the_scroll_as_stopped`, `test_list_saves_the_address_after_stopping_without_sending_a_page_view`, `test_tab_does_not_reuse_the_scroll_value_of_the_list`, `test_navigation.py`의 `calendar-list` 경우) |
  | 2026-11-23(§59, 70일 뒤 2027-02-01) | 37건 통과 | 1건 실패(`test_tab_in_scrolled_list_goes_back_to_today`) |
  | 2026-11-29(§78 둘째 문단) | 37건 통과 | 1건 실패(`test_advent_sunday_marks_the_new_liturgical_year`) |

  dev의 시험이 실패하는 것이 고치기 전의 상태(되돌린 경우)다. 고친 파일에는 `datetime.date.today()`가 남지 않아 나머지 시험도 돌리는 날과 상관없다.
- 유닛 `npm test` 2191건 통과, `npm run typecheck` 통과, `node --test tests/unit/docs-*.test.js` 통과.
- 다른 e2e 파일을 훑었다. 오늘과 같은 날이 될 수 있는 앞날의 날짜를 쓰는 곳은 `test_a11y_axe.py`(2026-12-07, 2027-02-01, 접근성 검사만 한다), `test_office_readings.py`(2026-12-25, 줄의 글만 본다), `test_small_top_bar.py`(2027-01-15, 주소를 연 뒤의 주소와 달 이름을 본다)다. 그날 주소에서 날짜가 빠져도 기대가 바뀌지 않아 그대로 두었다. 지난 날짜(2026-11-23, 2026-11-26)는 다시 오늘이 되지 않는다. `test_search.py`와 `test_office_*.py`는 시계를 스스로 고정한다.

## 갱신한 문서

- `docs/topics/liturgical.md` — 남은 일의 known-issues §59, §78, §91에 해소 기록
- `docs/known-issues.md` — §59, §78, §91 해소 표시

## 리뷰 반영

1회차(2026-12-02, 코드 리뷰)

- **`test_month_nav_starts_the_month_at_the_left_and_shortens_when_narrow`가 자주 실패한다.** `calendar/2027-05`를 연 뒤 글자 크기를 20px로 바꾸면 주소가 `/calendar/list/2027-04-29`로 바뀌어 상단 바의 달이 「27년 4월」이 된다. 리뷰는 날짜를 고정하면 더 자주 실패한다고 보았다.
  - 재어 보니 날짜 때문이 아니었다. 같은 순서를 시계 세 조건(실제 시계, 2026-11-17 고정, 2026-12-02 고정)에서 4번씩 돌리니, 글자 크기를 바꾼 뒤 `scrollY`는 그대로(3564)이고 문서만 커져(11501에서 13080) 보이는 맨 위 줄이 12번 모두 2027-05-01에서 2027-04-29로 밀렸다. 주소가 그 줄을 따라간 것은 조건마다 3/4였다.
  - 이것은 앱의 문제다. 목록을 연 채 글자 크기가 바뀌면(다른 기기에서 동기화한 글자 크기가 그렇다) 맨 위 줄이 밀린다. 앱은 따로 PR에서 고친다.
  - 이 시험은 상단 바의 달 표기를 본다. 그래서 글자 크기를 20px로 둔 채 그 달로 가게 바꾸고(앱 안의 이동 `navigate`), 주소가 `/calendar/list/2027-05-01`에 그대로인지도 본다. 옛 판은 같은 기계에서 10번 가운데 4번 실패했고, 새 판은 25번 모두 통과했다.
