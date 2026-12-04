---
pr: 821
date: 2026-12-05
branch: fix/calendar-list-month-focus
title: "fix: 캘린더 목록의 키보드 포커스 스크롤과 상단 바의 달"
---

## 요약

캘린더 목록에서 키보드로 포커스를 옮기면 목록이 수백 px씩 튀던 것(known-issues §56)과, 큰 화면에서 1일 줄로 연 목록의 상단 바 달이 앞 달로 바뀌던 것(known-issues §86)을 고쳤다. 둘은 같은 스크롤에서 나왔다.

- **상단 바**: 목록의 위 여백(`scroll-padding-top`)이 상단 바를 덮어, 상단 바의 단추에 포커스가 가거나 Playwright `click`이 단추를 보이게 하려 하면 브라우저가 페이지를 올렸다. 앞 달 묶음이 맨 위 줄의 선 아래로 오면 상단 바의 달과 「월간으로 보기」가 앞 달이 되었다(§86). 상단 바 안의 요소는 보이게 할 자리(`scroll-margin`)를 위 여백만큼 아래로 옮기고, 검색 칸에 포커스가 있는 동안만 위 여백을 없앤다.
- **목록의 줄**: 상단 바에서 Tab을 누르면 포커스가 그려 둔 첫 줄(보던 줄보다 2주쯤 앞)로 간다. 그 줄로 가는 브라우저의 부드러운 스크롤이 위쪽 줄이 더해지며 멈추고, 맞추는 스크롤(ADR-060 §2)이 다른 줄로 가서 포커스 받은 줄이 화면 밖에 남았다. Tab이 옮긴 포커스의 줄이 화면 밖에 남으면 그 줄을 라벨 바로 아래에 맞춘다(calendar.js `snapTop`).

## 확정 · 근거

- §86은 1일이 주 중간인지와 상관없다. 1일이 주일인 2027년 8월도 키보드 포커스로 세 번 모두 앞 달이 되었다. `followTopMonth`와 `sectionUnderBar`는 스크롤된 화면에서 바른 묶음을 골랐다. 잰 값은 `topics/liturgical.md`의 §86 절에 있다.
- 마우스로 좌표를 누르면(`page.mouse.click`) 8번 가운데 0번이라 마우스 사용자는 §86을 겪지 않았다. 키보드 사용자와 e2e의 Playwright `click`만 겪었다.
- 위 여백을 상단 바에 포커스가 있는 동안 없애는 안(`:has(#sticky-group:focus-within)`, 달력이 화면을 밀어 낸 때의 규칙과 같은 방식)은 쓰지 않았다(구현하며 정함). 마우스로 ‹ ›나 보기 전환 단추를 누른 뒤에도 포커스는 상단 바에 있으므로, 그동안 스크롤 고정이 상단 바에 가려진 줄을 기준으로 삼을 수 있다. 늦게 온 글꼴로 맨 위 줄이 하루 앞날로 밀리던 2026-11-26의 문제가 다시 생길 수 있는 길이다. 몇 달을 재어 본 바로는 생기지 않았지만, `scroll-margin`은 스크롤 고정에 손대지 않는다.
- 검색 칸은 `scroll-margin`만으로는 큰 화면에서 여전히 426-438px 움직였다(Chromium이 글을 쓰는 칸에는 그 자리를 쓰지 않는다). 그래서 검색 칸에 포커스가 있는 동안만 위 여백을 없앤다. 검색어를 쓰는 동안은 목록이 바뀌지 않는다.
- 줄에 맞추는 처리는 Tab이 옮긴 포커스에만 한다. 마지막 입력 뒤에 목록 안의 요소가 포커스를 받았는지(`focusin`)로 가린다. 줄에 포커스를 둔 채 PageDown이나 화살표로 스크롤하면 그 줄로 돌아가지 않는다(Chromium에서 PageDown 둘, 아래 화살표 둘, PageUp 하나로 확인).
- ADR-060 §2 「스크롤이 멈추면」에 한 문장을 더했다. 포커스를 보이게 한다는 같은 방향이라 제자리에서 고쳤다.

## 검증

- 유닛 `node --test tests/unit/*.test.js` 2389건 통과, `npm run typecheck` 통과.
- 새 e2e(`test_calendar_view.py`): `test_keyboard_focus_in_the_bar_keeps_the_month_of_the_list`(§86), `test_keyboard_focus_in_the_bar_does_not_scroll_the_list`(작은 화면과 큰 화면, §56 상단 바), `test_tab_from_the_bar_into_the_list_shows_the_focused_row`(§56 줄). 고친 뒤 각각 3번 통과했다. CSS를 origin/dev로 되돌리면 앞의 셋이 실패하고(목록이 317px, 441px, 426px 움직임), calendar.js를 되돌리면 마지막 것이 실패한다(포커스 받은 줄이 맨 위 줄의 선에서 1765px 위). 검색 칸의 규칙을 빼면 큰 화면의 경우만 실패한다.
- 마지막에 목록을 그리는 파일 셋을 한 번 돌렸다: `test_calendar_view.py`, `test_small_top_bar.py`(작은 화면 상단 바), `test_office_readings.py`(목록 줄의 성무일과 장절). 221건 모두 통과(9분 25초).
- 임시 Playwright 스크립트로 오늘(2026-12-05)의 시계와 고정한 날(2026-11-17)에서 재었다. 고치기 전에는 1일이 주 중간인 2026년 10월, 2027년 4월, 9월에서 Playwright `click`으로, 2026년 10월, 12월과 1일이 주일인 2027년 8월에서 키보드 포커스로 앞 달이나 이번 달로 갔다. 고친 뒤에는 Playwright `click` 12번(2026년 10월, 2027년 9월), 키보드 포커스 8번(2026년 10월, 12월, 2027년 1월, 8월) 모두 그 달로 갔다.
- 실제 기기에서는 보지 않았다. 아이폰에 외장 키보드를 붙인 경우는 확인하지 못했다(Playwright WebKit은 이 기기에서 띄우지 못한다).

## 갱신한 문서

- `docs/topics/liturgical.md`: 「캘린더 목록 보기」의 위 여백과 맞추기, known-issues §56과 §86 절의 해소 기록
- `docs/decisions/060-lectionary-tabs-week-list.md`: §2 「스크롤이 멈추면」에 Tab으로 옮긴 포커스의 줄
- `docs/known-issues.md`: §56, §86 해소 표시
- `docs/roadmap.md`: 「다음」의 「캘린더 목록의 스크롤과 위치」 줄을 지움
- `tests/README.md`: `test_calendar_view.py`의 항목과 건수
