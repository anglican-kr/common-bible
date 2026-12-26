---
date: 2026-12-27
branch: feat/calendar-office-marks-938
title: "feat: 캘린더 목록에 그날 읽은 전례독서 표시 (anglican-kr/common-bible#938)"
pr: 1281
---

## 요약

독서 통계(이슈 #938)에 남아 있던 「기도와 독서」를 통계 화면의 달력이 아니라 교회력 캘린더의 목록에 넣었다(ADR-103 §8).

- 그날 읽은 감사성찬례, 아침기도, 저녁기도의 이름 앞에 점을 불릿처럼 둔다. 색은 홈의 이번 주 줄과 같다.
- 읽지 않은 기도의 이름도 점의 자리만큼 들여 써서 모두 같은 자리에서 시작한다.
- 큰 화면의 월간 표에서는 칸이 아니라 미리 보기에 보인다.

## 확정 · 근거

- **자리와 모양은 사용자 결정이다**(2026-12-27). 통계 화면 대신 캘린더에 표시하고, 전례독서 목록 앞에 불릿처럼 두며, 읽지 않은 독서도 같은 자리에 들여 쓴다. 점과 체크의 시안에서 점을 골랐다.
- **읽은 것으로 세는 규칙은 그대로다**(ADR-103 §2, §3). 그날의 전례독서를 그날 끝까지 읽었을 때만 남은 기록을 읽는다. 새로 저장하는 값은 없다.
- **감사성찬례가 여럿인 날(12.25, 성 토요일)은 모두에 표시한다.** 기록이 어느 감사성찬례인지 구별하지 않는다.
- **월간 표의 칸에는 두지 않는다.** 칸의 날짜 옆에 전례색의 점이 있다.
- **캘린더를 보는 동안 기록이 바뀌면 달라진 줄만 고친다.** 점의 자리를 늘 비워 두어 줄의 높이와 스크롤이 그대로다.
- **목록의 줄 맞추기가 빠지던 경우를 고쳤다.** 휠로 한 줄 올린 뒤 줄을 맞추는 스크롤이 시작한 프레임에 위쪽 줄이 더해지면, Chrome이 그 스크롤을 첫 스크롤 사건 전에 멈추고 앱이 이어 가지 않아 맨 위 줄이 라벨에 반쯤 가린 채 남았다. 전부터 있던 경우이고, 들여쓰기로 몇 줄의 높이가 바뀌면서 `test_list_wheel_up_moves_one_row_at_a_time_while_rows_are_added_above`가 그 순간에 걸려 드러났다.
- 통계 화면의 달력을 위해 두었던 `monthOffices`는 부르는 곳이 없어 지웠다.
- 홈의 이번 주 줄을 눌러 통계 화면으로 가는 계획(ADR-103 §6)은 그 달력을 전제로 한 것이라, 가는 곳을 다시 정할 때까지 하지 않는다.

## 검증

- 유닛: `node --test tests/unit/*.test.js` 3,803건 통과. 타입 검사 통과.
- e2e: `test_calendar_read_marks.py`(새 파일 6건), `test_calendar_view.py`, `test_office_log.py`, `test_week_line.py`, `test_office_readings.py` 290건 가운데 289건 통과. 실패한 `test_the_months_beside_are_ready_before_the_finger_moves`는 프레임 간격(100ms)을 재는 시험이고, 바꾸기 전의 코드(`ba6d8461`)에서도 세 번에 한 번 실패했다(104ms). 이번에는 112ms였다.
- 휴대폰 폭 390px의 목록과 폭 1280px의 미리 보기를 화면으로 확인했다.
- 실제 아이폰에서는 확인하지 않았다.

## 갱신한 문서

- `docs/decisions/103-office-days-week-line.md` §5, §6, §8, 「검토한 대안」
- `docs/decisions/060-lectionary-tabs-week-list.md` §2, `088-seasonal-visual-system.md` §6, `093-continuous-month-table-and-sunday-rite.md` §2, `102-reading-grid-picture.md` §1
- `docs/design/redesign-screens.md` 「통계」, `office-days-week-line.md`, `reading-grid.md`, `seasonal-visual-system.md`, `DESIGN.md`
- `docs/topics/liturgical.md` 「캘린더 목록 보기」, `docs/topics/routing.md`, `docs/architecture.md`, `docs/roadmap.md`
