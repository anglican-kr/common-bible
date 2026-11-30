---
date: 2026-11-30
branch: feat/calendar-tab-memory
title: "feat: 캘린더 탭이 보던 화면을 기억"
pr: 721
---

## 요약

탭 바의 캘린더 탭(데스크톱은 상단 바의 「캘린더」)이 이전에 보던 화면을 기억한다(ADR-038 §1). 2026-11-27부터는 어디서 누르든 오늘 줄의 목록으로 가서, 다른 탭에 다녀오면 보던 목록이나 독서를 잃었다.

| 지금 있는 곳 | 가는 곳 |
| --- | --- |
| 다른 탭 | 캘린더 탭에서 마지막으로 본 화면(목록의 그 줄, 월간의 그 달, 전례독서) |
| 전례독서 | 보던 독서의 날. 작은 화면은 그날의 줄이 맨 위인 목록, 큰 화면은 마지막으로 쓴 보기(월간이면 그 달) |
| 목록 | 오늘 줄(지금과 같다) |
| 월간(큰 화면) | 이번 달 |

- 갈 곳은 지금 보이는 화면(마지막으로 다 그린 라우트)으로 정한다. 다음 화면을 받는 동안에는 주소가 먼저 바뀌어도 앞 화면이 보이기 때문이다. 전례독서 화면은 다 그린 뒤에 그 날을 탭 기록에 적고(`rememberReadingDate`), 그 날을 그리지 않은 라우트가 끝날 때 지운다. 그리지 못한 화면(잘못된 날짜)에서 누르면 오늘이다.
- 다른 탭에서 올 때만 스크롤을 되살린다. 캘린더 탭 안에서 누르면 가는 화면이 정한 자리(오늘 줄, 이번 달, 독서의 날)에서 시작한다.

## 확정 · 근거

- 사용자 결정(2026-11-30): 다른 탭에서는 이전에 보던 캘린더나 독서, 전례독서에서는 캘린더 목록. 목록의 어느 줄인지는 세 안(보던 독서의 날, 들어가기 전의 자리, 오늘 줄)을 날짜 예로 보이고 물어, 보던 독서의 날로 정했다. 들어가기 전의 자리(11월 27일 전의 동작)는 시작 화면이나 검색으로 독서를 열었을 때 며칠 전에 보던 자리가 나온다.
- 사용자 결정(2026-11-30): 큰 화면에서는 전례독서에서 눌러도 마지막으로 쓴 보기를 지킨다(머리의 오른쪽 단추와 같은 곳).
- 큰 화면의 월간에서 누르면 이번 달로 가게 한 것은 위 결정에서 이끈 것이다. 지금처럼 오늘 줄의 목록으로 보내면 월간을 쓰는 사람의 보기가 목록으로 바뀌어, 마지막으로 쓴 보기를 지킨다는 결정과 어긋난다. 11월 27일 전에도 이번 달이었다.
- 목록에서 누르면 오늘 줄로 가는 동작은 그대로 두었다. 「오늘」이 오늘의 전례독서로 가므로(2026-11-27) 오늘 줄로 가는 길이 이것이다.

## 검증

- 유닛 `node --test tests/unit/*.test.js` 2129건 통과, `npm run typecheck` 통과. `tab-history.test.js`의 갈 곳 시험을 다섯 건(다른 탭, 작은 화면과 큰 화면의 전례독서, 그리지 못한 전례독서, 목록과 월간)으로 바꿨다.
- e2e(작업 폴더 서버 8095): 새 시험 셋(`test_calendar_tab_steps_from_another_tab_to_the_reading_its_day_and_today`, `test_calendar_tab_from_the_start_reading_goes_to_todays_row`, `test_desktop_calendar_tab_keeps_the_month_view`)이 오늘 줄로만 가던 시험 둘을 대신한다. 탭의 갈 곳을 보던 시험(칸에서 독서, 독서의 탭 소속, 데스크톱 입구, 앱 다시 열기, 작은 화면에서 저장한 보기로 가는 경우 둘, 상단 바 둘)을 새 동작에 맞췄고, 뒤로 가기로 돌아오던 시험 둘은 탭으로 돌아오게 되돌렸다.
- 탭을 지나는 파일 다섯(`test_calendar_view.py`, `test_top_bar.py`, `test_liturgical_lazy_load.py`, `test_note_tooltip.py`, `test_lectionary_view.py`의 탭 바 시험)을 돌려 221건 가운데 218건이 통과했다. 실패 3건은 이 변경과 상관없다.
  - `test_view_button_switches_between_month_and_list_keeping_the_month`는 known-issues §86이다. 12월 1일 줄로 연 목록이 스크롤이 멈춘 뒤 맨 위 줄을 11월 28일로 다시 적어 「월간으로 보기」가 이번 달로 바뀐다. 따로 돌려도 이 브랜치에서 여섯 번 가운데 세 번 실패했다. 시험보다 빨리 누르는 스크립트로는 dev(`414d54fd`)에서도 네 번 가운데 세 번 같은 주소 변경이 나왔다.
  - `test_list_date_cell_keeps_date_bar_and_weekday_together_with_even_spacing`(known-issues §84)과 `test_the_dropped_calendar_fills_the_first_and_last_weeks_with_faded_neighbouring_days`(새 known-issues §90)는 dev(`414d54fd`)에서도 같은 값으로 실패한다.
- 변이 검사: 전례독서가 날을 적는 줄을 빼면 바꾼 시험 다섯이 실패했다.
- 실제 아이폰 확인은 dev 배포 뒤에 한다.

## 갱신한 문서

- `docs/decisions/038-calendar-lectionary-ui.md` §1(갈 곳의 표, 검토한 대안 G, F, H), §2 「구현」
- `docs/decisions/031-tab-history-restore.md`, `057-daily-office-readings-screen.md`, `058-calendar-list-only.md`, `041-settings-structure-and-lectionary-preferences.md`(기본 캘린더 설정을 두지 않는 근거)
- `docs/topics/liturgical.md` 「캘린더 탭과 상단 바」, 「캘린더 목록 보기」
- `docs/topics/routing.md` 「탭별 위치 복원」
- `docs/architecture.md`(`tab-history.js`, `bible-calendar-last-view`)
- `tests/README.md`(`test_calendar_view.py` 149건)
- `docs/known-issues.md` §90, `docs/topics/liturgical.md` 「남은 일」(범위 밖에서 찾은 e2e 실패)

## 리뷰 반영

1회차(`/code-review medium --fix`, 4건)
- 고침: 큰 화면에서 이번 달 날짜의 독서에서 탭을 누르면 `/calendar/2026-11`처럼 날짜가 붙은 달로 가, 그 주소가 마지막 보기로 저장되면 다음 달에 앱을 다시 열어도 지난달이 열렸다. 탭은 이번 달이면 `/calendar`, 오늘이면 `/calendar/list`로 간다(`pickCalendarTabDest`에 누른 때의 오늘을 넘긴다). 유닛 두 건과 e2e(`test_desktop_calendar_tab_keeps_the_month_view`, 시계를 2026-11-17로 고정)에 이번 달의 경우를 더했다.
- 고침: ADR-031과 ADR-058에 넣은 시점 이력 문장을 지웠다(이력은 ADR-038 「검토한 대안」 F에 있다). `readingDate`의 주석을 실제 동작(성무일과 표를 받지 못해도 상단 바를 그려 그날이다)에 맞췄다.
- 고치지 않음: 그리지 못한 화면(잘못된 날짜, 자료를 받지 못한 화면)을 보다 다른 탭에 다녀오면 캘린더 탭이 그 주소로 돌아간다. 탭은 그 주소를 다시 그리므로, 자료를 받지 못했던 화면은 다시 받아 열리고 잘못된 날짜는 같은 안내를 다시 보인다. 홈 탭이 읽던 장으로 돌아가는 것과 같고, 11월 27일 전에도 그랬다.

2회차(`/code-review medium --fix`, 2건)
- 되돌림: 1회차에서 머리의 오른쪽 단추도 이번 달이면 `/calendar`로 바꿨는데, 주소를 그릴 때 정해 두므로 자정을 넘긴 뒤 누르면 독서의 달이 아니라 새 이번 달이 열렸다. 단추는 전처럼 `/calendar/YYYY-MM`이다. 탭은 누를 때 오늘을 보므로 그대로 둔다. e2e가 단추의 주소를 본다.
- 고침: ›로 다음 날을 받는 동안 탭을 누르면 오늘 줄로 갔다. 라우트가 시작할 때 그린 날을 지웠기 때문이다. 이제 그 날을 그리지 않은 라우트가 끝날 때 지운다. 받는 동안에는 상단 바에 앞 날이 보이므로 그 날의 줄로 간다. 12월 24일에서 ›를 누르고 자료를 붙잡아 둔 채 탭을 누르는 스크립트로 `/calendar/list/2026-12-24`, 잘못된 날짜에서는 `/calendar/list`를 확인했다. 유닛 2129건, 타입 검사, e2e(`test_calendar_view.py`의 탭 시험 18건, 전례독서 둘, `test_top_bar.py`와 `test_liturgical_lazy_load.py` 57건) 통과.

3회차(`/code-review medium --fix`, 1건)
- 고침: 새 동작에 맞춘 e2e 네 건이 고정 날짜(2026년 12월, 12월 25일)를 쓰면서 실제 오늘로 돌아, 그 날이 이번 달이나 오늘이 되면(2026-12-01부터) 탭이 날짜 없는 주소로 가서 실패했다. 네 시험의 오늘을 2026-11-17로 고정했다(`test_cell_opens_the_row_of_the_day_and_the_tab_returns_there`, `test_reading_belongs_to_the_calendar_tab`, `test_calendar_tab_steps_from_another_tab_to_the_reading_its_day_and_today`, `test_desktop_header_calendar_entry_goes_where_the_tab_goes`). 탭 시험 여섯 건을 다시 돌려 통과했다.

4회차(`/code-review medium --fix`, 2건)
- 고침: 날을 상단 바를 그릴 때 적어, 본문을 그리다 실패한 화면이나 받는 동안 화면 크기의 경계를 넘어 상단 바만 다시 그린 경우에도 앞 날이 남았다. 전례독서와 성무일과 화면을 다 그린 뒤에 적는다(`commit`의 끝, `commitOffice`의 끝). 이 줄을 빼면 탭 시험 다섯이 실패하는 것을 다시 확인했다.
- 고침: 다른 탭에서 전례독서 링크를 누르고 받는 동안 탭을 누르면, 주소가 이미 전례독서라 오늘 줄로 갔다. 갈 곳과 스크롤을 되살릴지를 주소가 아니라 지금 보이는 화면(`shownPath`)으로 정한다. 북마크 탭에서 자료를 붙잡아 둔 채 전례독서로 옮기고 탭을 누르는 스크립트로 마지막 캘린더 화면(`/calendar/list/2026-12-20`)을, 2회차의 스크립트로 받는 동안의 12월 24일 줄과 잘못된 날짜의 오늘 줄을 다시 확인했다. 유닛 2129건, 타입 검사, e2e(`test_calendar_view.py`의 탭 시험 19건, 전례독서 하나, `test_top_bar.py`와 `test_liturgical_lazy_load.py` 57건) 통과.

5회차(`/code-review medium --fix`, 2건)
- 고침: 감사성찬례 화면은 `commit` 뒤에 주소를 고쳐 쓴다(`replaceState`). WebKit이 기록 예산을 넘겨 여기서 던지면 실패 화면이 되는데, 날을 그 앞에서 적어 실패 화면에서도 그 날로 갔다. 주소를 고쳐 쓴 뒤에 적는다.
- 고침: `test_calendar_tab_from_the_start_reading_goes_to_todays_row`도 오늘을 2026-11-17로 고정했다. 실제 날짜로 돌아 자정이나 달이 바뀔 때 흔들릴 수 있었다. 유닛 2129건, 타입 검사, 탭 e2e 19건과 받는 동안, 다른 탭, 잘못된 날짜의 스크립트를 다시 확인했다.

6회차(`/code-review medium --fix`, 가벼운 지적 3건, 중요 지적 없음)
- 고침: ADR-038 §2 「구현」의 「작은 화면에서 탭은 늘 목록으로 간다」가 §1의 표(다른 탭에서는 마지막 전례독서로도 간다)와 어긋나 「탭이 여는 캘린더 보기는 늘 목록이다」로 고쳤다.
- 고치지 않음: 주제 문서의 옛 동작 줄(2026-11-27부터 11-30까지)은 그 절이 전부터 옛 동작을 한 줄 남기던 관례를 따랐다. 스크롤한 목록에서 다른 탭을 누르고 그 화면을 받는 동안 캘린더 탭을 누르면 오늘 줄로 가는 것은, 그때 보이는 화면이 목록이라 목록에서 누른 것과 같다(4회차의 「보이는 화면」 원칙).
