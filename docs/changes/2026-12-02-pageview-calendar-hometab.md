---
date: 2026-12-02
branch: fix/pageview-calendar-hometab
title: "fix: 방문 기록의 화면, 달력의 상단 바 추적, 홈 탭 선택자 하나로"
---

## 요약

서로 상관없는 작은 고침 셋을 한 PR에 담았다. 고치는 방향은 모두 문서에 정해져 있던 대로다.

1. **방문 기록이 앞 화면의 것을 싣는다**(known-issues §76, `docs/topics/platform.md`). `routing.js`의 `trackPageView`가 제목, 주소, 경로(`page_title`, `page_location`, `page_path`)를 불릴 때 읽어 두고, 브라우저가 한가할 때 그 값을 보낸다. 전에는 보낼 때 읽어, 보내기 전에 다음 화면으로 옮기면 앞 화면의 방문이 뒤 화면의 제목과 주소로 나갔다(iOS Safari는 `requestIdleCallback`이 없어 200ms 뒤에 보낸다). 보내는 때와 건수는 그대로다(건수는 §77, 정하지 않음).
2. **작은 화면 달력이 상단 바의 높이 변화를 따라간다**(known-issues §83, `docs/topics/liturgical.md`). 판이 열린 동안 상단 바(`#sticky-group`)를 ResizeObserver로 지켜 `placePicker`를 부르고, 닫으면 지켜보기를 멈춘다. 전에는 창 크기가 바뀔 때만 다시 재어, 창 크기 없이 상단 바만 자라면(이어 읽기 배너, 구분 탭, 늦게 들어온 글꼴, 받은 설정으로 다시 그린 날짜 줄) 달력이 상단 바와 겹치고 밀려난 목록이 구분선에서 떨어졌다.
3. **홈 탭을 찾는 선택자를 한 곳으로**(`docs/topics/routing.md` 「남은 일」, 사용자 결정 2026-11-20 「다음에 고친다」). 탭 바(`tabbar.js`)가 홈 탭을 `window.tabBarHome()`으로 알려 주고, 검색어 지우기의 포커스 대비책(`search.js`의 `focusFunnelOrHome`)이 그것을 쓴다. 동작은 그대로다.

## 확정 · 근거

- §76: `trackPageView`가 보내는 값은 이 셋뿐이다(이전 페이지 `page_referrer`는 싣지 않는다, §63). 화면을 그리며 주소를 고치는 경우(절 범위 자르기, 트랙 적기, 성무일과의 주소)는 모두 `trackPageView`를 부르기 전에 고치므로, 부를 때 읽어도 고친 주소가 나간다. 캘린더 목록이 스크롤이 멈출 때 적는 주소는 이제 방문에 섞이지 않고, 그 방문은 목록을 연 주소다. ADR-038 「목록 위치와 방문 통계」가 말하는 「다 그린 화면의 제목과 주소」와 같다.

### 구현하며 정함(위임)

- **§76 e2e의 늦춤은 1초다.** 문서의 실험은 400ms였다. 400ms로도 통과하지만 시험 기계가 느리면 앞 화면의 방문이 옮기기 전에 나가 시험이 뜻을 잃을 수 있어 넉넉히 두었다. 시험은 옮기는 순간 아직 나간 방문이 없는지도 확인한다. 페이지 로드(`load`)까지 기다리면 그사이 방문이 나가, 주소가 바뀌는 대로(`wait_until="commit"`) 제목을 본다.
- **§83은 판이 열린 동안만 지킨다.** 대안은 판을 만들 때 한 번 지켜보기 시작해 늘 지키고 열린 때만 부르는 것(검색창의 ResizeObserver와 같은 방식)이었다. 판이 닫혀 있는 대부분의 시간에 상단 바가 바뀔 때마다 부르는 일이 없도록 여는 때(`onOpen`) 시작하고 닫는 때(`onClose`) 멈췄다. 관찰기는 판과 함께 한 번만 만든다. 상단 바의 높이를 CSS에 알리는 관찰(helpers.js `publishBarHeight`)은 늘 지키고 판과 상관없는 일이라 합치지 않았다. 합치려면 helpers.js가 판을 알거나 따로 알림을 내야 한다.
- **§83의 관찰은 큰 화면의 팝오버에서도 자리를 다시 잡는다.** 문서의 고치는 법은 작은 화면만 말했지만 `placePicker`는 두 레이아웃을 함께 다룬다. 팝오버는 제목 단추 아래에 두므로 상단 바가 자라 단추가 옮기면 따라가는 것이 맞다.
- **홈 탭은 창 객체의 함수(`window.tabBarHome`)로 알려 준다.** `search.js`가 `tabbar.js`를 `import`하는 안은 쓰지 않았다. `index.html`이 `tabbar.js`를 `search.js`보다 한참 뒤에 싣는데, `import`하면 `tabbar.js`가 `search.js`보다 먼저 실행되어 모듈을 싣는 순서가 바뀐다(pitfalls §16). `search.js`는 포커스를 옮기는 때에만 읽으므로 모든 모듈이 실린 뒤다. 탭 바의 다른 창 객체 함수(`syncTabBarActive`)와 같은 방식이다.

## 검증

- 유닛 `npm test`(`node --test tests/unit/*.test.js`): 2195건 통과. 새 유닛은 `search.test.js`의 `focusFunnelOrHome` 4건이다.
- 타입 검사 `npm run typecheck`: 오류 없음.
- e2e(작업 폴더 서버 8097, Chromium): `test_navigation.py`, `test_analytics_guard.py`, `test_tabbar.py`, `test_search.py`, `test_calendar_view.py`를 모두 돌려 388건 통과, 8건 실패. 실패 8건(`test_search.py`의 `test_psalter_pages_stay_in_the_psalter`, `test_calendar_view.py`의 `test_view_button_switches_between_month_and_list_keeping_the_month`, `test_desktop_list_puts_the_row_under_the_bar` 2건, `test_desktop_list_from_the_month_keeps_the_address` 2건, `test_list_date_cell_keeps_date_bar_and_weekday_together_with_even_spacing`(known-issues §84), `test_the_dropped_calendar_fills_the_first_and_last_weeks_with_faded_neighbouring_days`)은 이 PR의 JS 네 파일을 dev(`7a835455`)의 것으로 되돌려도 똑같이 실패해 이 변경과 상관없다. 방문 기록을 세는 `test_lectionary_view.py`와 `test_calendar_view.py`의 `page_view` 시험 4건도 통과했다.
- 변이 검사
  - §76: `routing.js`를 dev의 것으로 되돌리면 새 시험이 실패한다(두 건 모두 「레위기」, `/lev`).
  - §83: `calendar.js`를 dev의 것으로 되돌리면 새 시험이 실패한다(상단 바의 아래 끝 78.5px, 달력의 위 끝 60px, 주간 라벨이 구분선에서 18.4px 떨어짐).
  - 홈 탭: `focusFunnelOrHome`을 전의 선택자로 되돌리면 새 유닛 4건 가운데 3건이 실패한다.
- 실제 아이폰에서는 보지 않았다.

## 갱신한 문서

- `docs/topics/platform.md` — 방문 기록의 지금 동작에 값을 읽는 때, §76 해소
- `docs/topics/liturgical.md` — 작은 화면 달력의 지금 동작에 상단 바 추적, §83 해소
- `docs/topics/routing.md` — 검색어 지우기의 지금 동작에 홈 탭을 알려 주는 곳, 「남은 일」의 홈 탭 선택자 항목 삭제
- `docs/known-issues.md` — §76, §83 해소
- `tests/README.md` — 새 시험의 설명과 건수
