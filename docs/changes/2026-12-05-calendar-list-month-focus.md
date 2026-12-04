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
- 검색 칸은 `scroll-margin`만으로는 큰 화면에서 여전히 426-438px 움직였다(Chromium이 글을 쓰는 칸에는 그 자리를 쓰지 않는다). 그래서 검색 칸에 포커스가 있는 동안만 위 여백을 없앤다. 그동안은 스크롤 고정이 상단 바에 가려진 줄을 기준으로 삼을 수 있다(아래 「리뷰 반영」의 둘째).
- 줄에 맞추는 처리는 Tab이 옮긴 포커스에만 한다. 마지막 입력 뒤에 목록 안의 요소가 포커스를 받았는지(`focusin`)로 가린다. 줄에 포커스를 둔 채 PageDown이나 화살표로 스크롤하면 그 줄로 돌아가지 않는다(Chromium에서 PageDown 둘, 아래 화살표 둘, PageUp 하나로 확인).
- ADR-060 §2 「스크롤이 멈추면」에 한 문장을 더했다. 포커스를 보이게 한다는 같은 방향이라 제자리에서 고쳤다.

## 검증

- 유닛 `node --test tests/unit/*.test.js` 2389건 통과, `npm run typecheck` 통과.
- 새 e2e(`test_calendar_view.py`): `test_keyboard_focus_in_the_bar_keeps_the_month_of_the_list`(§86), `test_keyboard_focus_in_the_bar_does_not_scroll_the_list`(작은 화면과 큰 화면, §56 상단 바), `test_tab_from_the_bar_into_the_list_shows_the_focused_row`(§56 줄). 고친 뒤 각각 3번 통과했다. CSS를 origin/dev로 되돌리면 앞의 셋이 실패하고(목록이 317px, 441px, 426px 움직임), calendar.js를 되돌리면 마지막 것이 실패한다(포커스 받은 줄이 맨 위 줄의 선에서 1765px 위). 검색 칸의 규칙을 빼면 큰 화면의 경우만 실패한다.
- 마지막에 목록을 그리는 파일 셋을 한 번 돌렸다: `test_calendar_view.py`, `test_small_top_bar.py`(작은 화면 상단 바), `test_office_readings.py`(목록 줄의 성무일과 장절). 221건 모두 통과(9분 25초).
- 임시 Playwright 스크립트로 오늘(2026-12-05)의 시계와 고정한 날(2026-11-17)에서 재었다. 고치기 전에는 1일이 주 중간인 2026년 10월, 2027년 4월, 9월에서 Playwright `click`으로, 2026년 10월, 12월과 1일이 주일인 2027년 8월에서 키보드 포커스로 앞 달이나 이번 달로 갔다. 고친 뒤에는 Playwright `click` 12번(2026년 10월, 2027년 9월), 키보드 포커스 8번(2026년 10월, 12월, 2027년 1월, 8월) 모두 그 달로 갔다.
- 실제 기기에서는 보지 않았다. 아이폰에 외장 키보드를 붙인 경우는 확인하지 못했다(Playwright WebKit은 이 기기에서 띄우지 못한다).

## 갱신한 문서

- `docs/topics/liturgical.md`: 「캘린더 목록 보기」의 위 여백과 맞추기, known-issues §56과 §86 절의 해소 기록, §111 절
- `docs/decisions/060-lectionary-tabs-week-list.md`: §2 「스크롤이 멈추면」에 Tab으로 옮긴 포커스의 줄
- `docs/known-issues.md`: §56, §86 해소 표시, §111(찾은 PR에서 해소)
- `docs/roadmap.md`: 「다음」의 「캘린더 목록의 스크롤과 위치」 줄을 지움
- `tests/README.md`: `test_calendar_view.py`와 `test_a11y_keyboard.py`의 항목과 건수

## 리뷰 반영

### 1회차(재현 리뷰)

- **최근 검색어 상자에서 화살표로 고른 항목이 가려진다**(이 PR이 만든 회귀). 상단 바 안의 요소에 둔 `scroll-margin`이 최근 검색어 상자(`#search-history`) 안의 항목에도 붙어, 상자가 고른 항목을 보이게 할 때(search.js `updateActive`의 `scrollIntoView`) 그 자리를 기준으로 삼았다. 큰 화면의 목록(1280×650, 검색어 30개)에서 아래 화살표 12번 뒤 위 화살표를 누르면 고른 항목의 위 끝이 상자의 위 끝에서 -30, -74, -110px로 가려졌다. 이제 상단 바의 스크롤 상자와 그 안은 이 규칙에서 뺀다(CSS `:not(#search-history, #search-history *)`). 상단 바의 스크롤 상자는 두 배치 모두 이 상자뿐이다. 고친 뒤에는 고른 항목이 늘 상자 안(위 끝 1px 이상)에 있고 페이지 스크롤(3009px)은 그대로다. e2e `test_search_history_arrows_keep_the_picked_query_in_view_on_the_list`가 화살표로 오가며 고른 항목이 상자 안에 있는지 보고, 상단 바의 스크롤 상자를 모두 찾아 그 안의 요소에 `scroll-margin-top`이 없는지 본다. 규칙에서 상자를 빼지 않으면 이 시험이 실패한다(위 끝 -30px).
- **검색 칸에 포커스가 있는 동안 스크롤 고정이 가려진 줄을 기준으로 삼을 수 있다**(이 PR이 만든 회귀, 고치지 않음). 위 여백을 없애는 규칙(`html:has(.cal-list):has(#sticky-group input:focus)`)을 빼면 큰 화면에서 Tab으로 검색 칸에 가는 순간 목록이 437px(3009px에서 2572px) 움직이고, 글자를 하나 쓸 때마다 90-120px씩 움직인다. Chromium이 글을 쓰는 칸에는 커서를 보이게 할 때 위 여백만 보고 `scroll-margin`을 보지 않아서다. 칸에 `scroll-margin`이나 `scroll-padding`을 따로 주어도 효과가 없었다. 그래서 규칙은 남기고 한계로 적는다. 재현(Chromium, 1280×720, `/calendar/list/2026-11-01`): 11월 묶음의 위 끝을 상단 바 아래 끝보다 1px 위에 두고 상단 바에 가려진 10월 29-31일 줄을 한 줄씩 늘리면, 검색 칸에 포커스가 없을 때는 묶음의 위 끝이 0.9px에서 1.1px로 그대로이고, 있을 때는 23.1px로 22px 내려간다. 40px 위에 두면 39.4px에서 39.6px와 62.6px다. 그동안 상단 바에 가려진 줄의 높이가 바뀌면(늦게 온 글꼴) 보이는 줄이 그만큼 밀린다. 늦게 온 글꼴로 맨 위 줄이 하루 앞날로 밀리던 2026-11-26의 문제와 같은 꼴이다. 「확정 · 근거」의 「검색어를 쓰는 동안은 목록이 바뀌지 않는다」는 근거가 아니라서 지웠다.
- **본문 바로가기 링크에 포커스가 가면 목록이 움직이고 링크는 화면 밖에 남는다**(dev에도 있던 문제, known-issues §111로 적고 이 PR에서 해소). 링크가 문서의 맨 위에 있어 포커스를 받으면 브라우저가 문서 맨 위로 스크롤한다. 캘린더 목록에서는 그 스크롤이 위쪽 줄이 더해지며 도중에 멈추고 맞추는 스크롤이 다른 줄로 가서, 목록이 -307px에서 +879px 움직이고 링크는 화면 위로 2500-3200px 밖에 남았다. 1일 줄로 연 목록은 작은 화면과 큰 화면의 여섯 모두 상단 바의 달이 앞 달이 되었다(큰 화면, `/calendar/list/2026-10-01`에서 2141px가 3020px, 「2026년 10월」이 「2026년 9월」). 링크를 `position: fixed`로 두어 어느 스크롤 자리에서든 화면 맨 위에 보이고 스크롤하지 않는다. 고친 뒤에는 캘린더 목록 넷(2026년 10월, 12월, 2027년 1월, 8월), 장 화면, 전례독서 화면 모두 작은 화면과 큰 화면에서 움직임이 0px이고 링크는 화면의 0-46px에 있다. 다른 화면에서는 전에 링크에 포커스가 가면 문서 맨 위로 갔다(창세기 5장 1294px, 전례독서 1500px에서 0px). 이제는 그 자리에 머문다. 링크는 본문으로 건너뛰는 것이라 맨 위로 갈 까닭이 없다. e2e `test_skip_link_on_the_list_keeps_the_list_and_shows_the_link`(`test_calendar_view.py`)와 `test_skip_link_shows_on_screen_without_scrolling_the_chapter`(`test_a11y_keyboard.py`, 시편 119편을 1500px 스크롤)가 첫 Tab 뒤 스크롤 값이 그대로이고 링크가 화면 안에 있는지 본다. `position: absolute`로 되돌리면 둘 다 실패한다(목록의 링크가 -3020px, 장 화면의 스크롤이 1500px에서 0px).
- **목록 안의 Shift+Tab**: 고치지 않았다(dev와 같음). 맨 위 줄의 선에 둔 줄에서 Shift+Tab을 누르면 목록이 작은 화면에서 379-543px, 큰 화면에서 436-438px 올라가 앞 줄이 화면 가운데 근처에 선다. 포커스 받은 줄은 화면 안에 있다. known-issues §56의 해소 기록에 적었다.
- 작은 화면에서 Tab으로 아래로 내려간 줄의 아래 17px가 탭 바에 가리는 것(dev와 같음)은 이 PR에서 건드리지 않았다.
- **Tab으로 들어간 줄을 맞추지 못할 때가 있었다**(이 PR이 만든 것, 마지막 e2e에서 찾음). `test_tab_from_the_bar_into_the_list_shows_the_focused_row`가 전체 파일을 돌릴 때 한 번 실패했다(포커스 받은 줄이 맨 위 줄의 선에서 1765px 위). Tab이 옮긴 포커스(`focusMoved`)를 독자의 스크롤이 아닌 멈춤 판단에서도 지워서다. 앞서 걸어 둔 멈춤 판단이 Tab의 스크롤보다 먼저 오면(keydown 뒤 21ms) 거기서 지워, 뒤에 오는 Tab의 스크롤이 멈춘 때 줄을 맞추지 못했다. CPU를 4배 느리게 한 임시 스크립트로 스무 번에 한 번쯤 재현했다. 이제 Tab의 스크롤이 멈춘 때에만 쓰고 지운다(calendar.js `snapTop`). 고친 뒤 같은 스크립트로 스무 번 모두 맞췄다. 그 시험에 `early-settle` 경우를 더해, 줄이 포커스를 받는 순간 `scrollend`를 보내 그 순서를 흉내 낸다. 고치기 전 코드에서는 이 경우가 두 번 모두 실패하고(1765px), 고친 뒤에는 세 번 모두 통과했다.

#### 1회차 검증

- 유닛 `node --test tests/unit/*.test.js` 2389건 통과, `npm run typecheck` 통과, 문서 유닛 `node --test tests/unit/docs-*.test.js` 23건 통과.
- 마지막 e2e(`test_calendar_view.py`, `test_a11y_keyboard.py`, 서버 8201): 181건 가운데 179건 통과, 2건 실패(7분 29초). 하나는 위의 Tab 줄이고, 다른 하나 `test_calendar_tab_steps_from_another_tab_to_the_reading_its_day_and_today`는 12월 25일 줄이 맨 위 줄의 선에서 20px 어긋났다. 그 시험은 따로 세 번, 앞의 40건과 함께 두 번 돌려 모두 통과했고 이 PR이 바꾼 길(키보드 포커스)을 쓰지 않는다. Tab 줄을 고친 뒤 맞추기와 포커스에 걸린 시험 21건(`-k "snap or wheel or tab_from or keyboard_focus or skip_link or calendar_tab_steps or scrollend or reduced_motion or one_row"`)을 다시 돌려 모두 통과했다. 전체 e2e는 돌리지 않았다.
- 새 시험이 고친 것을 잡는지 되돌려 확인했다: 최근 검색어 상자를 규칙에서 빼지 않으면 `test_search_history_arrows_keep_the_picked_query_in_view_on_the_list`가 실패하고(-30px), 링크를 `position: absolute`로 되돌리면 두 건너뛰기 링크 시험이 실패한다.
