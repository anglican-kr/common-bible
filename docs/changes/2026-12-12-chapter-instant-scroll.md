---
pr: 920
date: 2026-12-12
branch: fix-chapter-open-instant-scroll
title: "fix: 장을 열 때 맨 위로 바로 가게"
---

## 요약

다른 화면에서 스크롤한 채 장을 열면 장이 이전 위치에서 맨 위까지 400ms쯤 미끄러지듯 올라갔다(known-issues §128). 장과 머리말을 열 때 맨 위로 바로 가게 했다.

## 확정 · 근거

- 의도한 움직임이 아니다(사용자 판단 2026-12-12). 루트의 `scroll-behavior: smooth`(`css/style.css`)는 2026-03-27의 첫 구조부터 있었고, 장을 열 때 움직이기로 정한 기록은 없다.
- `renderChapter`와 `renderPrologue`(`views.js`)의 `window.scrollTo(0, 0)`을 `behavior: "instant"`로 바꿨다. 다른 화면(`search.js`, `tabbar.js`, `bookmark.js`, `install.js`)이 이미 같은 방법을 쓴다. 인자 두 개의 `scrollTo` 둘레에 `scroll-behavior: auto`를 넣는 방법은 Chromium에서 (0, 0) 스크롤이 계속 움직여서 쓰지 않는다(`helpers.js` `scrollToInstantly`의 주석).
- 찾는 절을 화면 가운데로 옮기는 스크롤(`?hl=`)은 `behavior: "smooth"`를 직접 주므로 그대로 둔다. 루트의 `smooth`도 그대로 둔다.

## 검증

- e2e `test_tabbar.py`의 `test_modifier_click_on_tab_leaves_no_scroll_restore_behind`는 0에 이를 때까지 기다리지 않고, 장을 연 바로 뒤의 `scrollY`가 0인지 본다. 파일 27건이 통과했다(로컬 Chromium).
- 변이 검사: `views.js`를 dev의 것으로 되돌리면 이 시험이 `scrollY` 598로 실패하고 스크롤 기록을 출력한다.
- `npm run typecheck`가 통과했다.

## 갱신한 문서

- `docs/known-issues.md`: §128을 해소로 표시
- `docs/topics/routing.md`: known-issues §128 절에 해소 기록
