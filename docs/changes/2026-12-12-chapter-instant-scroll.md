---
pr: 920
date: 2026-12-12
branch: fix-chapter-open-instant-scroll
title: "fix: 장을 열 때 맨 위로 바로 가게"
---

## 요약

다른 화면에서 스크롤한 채 장을 열면 장이 이전 위치에서 맨 위까지 400ms쯤 미끄러지듯 올라갔다(known-issues §128). 장과 머리말을 열 때 맨 위로 바로 가게 했다. 뒤로 가기나 탭 전환으로 기억한 위치에 돌아갈 때도 그 위치로 바로 간다.

## 확정 · 근거

- 의도한 움직임이 아니다(사용자 판단 2026-12-12). 루트의 `scroll-behavior: smooth`(`css/style.css`)는 2026-03-27의 첫 구조부터 있었고, 장을 열 때 움직이기로 정한 기록은 없다.
- `renderChapter`와 `renderPrologue`(`views.js`)의 `window.scrollTo(0, 0)`을 `behavior: "instant"`로 바꿨다. 다른 화면(`search.js`, `tabbar.js`, `bookmark.js`, `install.js`)이 이미 같은 방법을 쓴다. 인자 두 개의 `scrollTo` 둘레에 `scroll-behavior: auto`를 넣는 방법은 Chromium에서 (0, 0) 스크롤이 계속 움직여서 쓰지 않는다(`helpers.js` `scrollToInstantly`의 주석).
- 기억한 스크롤 위치를 되살리는 처리(`onRouteEnd`, `tab-history.js`)도 인자 두 개의 `scrollTo`라 맨 위에서 그 위치까지 움직였다. 머리말을 맨 위로 바로 보내면 머리말로 돌아올 때 이 움직임이 늘 생기므로 같은 PR에서 `instant`로 바꿨다.
- 되살리기는 다음 프레임에 한 번 더 스크롤한다. 그 프레임이 늦게 실행되면 그사이 연 다음 화면을 앞 화면의 위치로 옮겼다. 부드러운 스크롤일 때는 다음 화면의 스크롤이 그것을 멈췄지만, 바로 가는 스크롤은 그대로 남는다. 그사이 다른 라우트가 시작했으면 하지 않게 했다. 주소만 비교하면 같은 주소로 다시 연 화면을 막지 못하므로, 라우트가 시작한 횟수(`routeStarts`)를 세어 되살릴 때와 달라졌으면 건너뛴다. CI의 e2e(달력)에서 드러났다. 큰 화면 달력의 월간에서 앞으로 가기로 목록에 돌아왔을 때, 월간 되살리기의 늦은 프레임이 목록을 맨 위로 옮겨 12월 25일 줄을 누르지 못했다(실행 48947955643). 이 파일의 시험은 시계를 고정해 프레임이 늦게 실행된다.
- 찾는 절을 화면 가운데로 옮기는 스크롤(`?hl=`)은 `behavior: "smooth"`를 직접 주므로 그대로 둔다. 루트의 `smooth`도 그대로 둔다.

## 검증

- e2e `test_tabbar.py`의 `test_modifier_click_on_tab_leaves_no_scroll_restore_behind`는 0에 이를 때까지 기다리지 않고, 장을 연 바로 뒤의 `scrollY`가 0인지 본다.
- 시험 둘을 더했다. `test_prologue_opens_at_top_at_once`는 600에서 머리말을 연 바로 뒤의 `scrollY`가 0인지, `test_back_restores_remembered_scroll_at_once`는 뒤로 가기로 돌아와 되살리는 호출이 실행된 바로 뒤의 `scrollY`가 기억한 800인지 본다.
- 변이 검사: `views.js`와 `tab-history.js`를 dev의 것으로 되돌리면 세 시험이 실패한다(장 598, 머리말 598, 뒤로 가기 2).
- `test_tabbar.py`, `test_navigation.py`, `test_reading_progress.py`를 돌렸다. 153건 가운데 `test_navigation.py`의 `test_prologue_title_opens_the_chapter_picker` 하나가 실패했다(「집회서 머리말」 단추가 둘). dev의 코드로 돌려도 같이 실패해 이 PR과는 관계가 없다.
- `test_late_restore_frame_does_not_move_the_next_screen`을 더했다. 다음 프레임에 할 일을 붙잡아 둔 채 뒤로 가기로 장에 돌아오고, 다음 장을 연 뒤에 붙잡은 일을 실행해 위치가 0인지 본다. 막는 조건을 빼면 800으로 실패한다.
- 고친 뒤 `test_tabbar.py`와 `test_calendar_view.py` 200건이 통과했다(로컬 Chromium). CI에서 실패한 달력 시험은 로컬에서는 고치기 전에도 통과했다. 늦은 프레임이 목록을 옮기는 것은 스크롤 기록으로 확인했다.
- `tab-history.test.js` 27건이 통과했다.
- `npm run typecheck`가 통과했다.

## 갱신한 문서

- `docs/known-issues.md`: §128을 해소로 표시
- `docs/topics/routing.md`: known-issues §128 절에 해소 기록
