---
date: 2026-12-24
branch: fix/book-list-bookmark-button-1063
pr: 1074
title: "test: 성서 목록의 북마크 목록 단추 시험이 탭 없는 큰 화면의 성서 목록을 기다리게"
---

## 요약

`test_bookmark_popover.py`의 「홈의 「모두 보기」와 성서 목록의 상단 바 단추」 시험(#1061)이 #1057이 머지된 뒤로 `release/3.0`에서 실패했다. 앱의 결함이 아니라 시험이 어긋난 것이라 시험만 고쳤다(#1063).

## 확정 · 근거

- 큰 화면의 성서 목록은 #1057부터 탭 없이 모든 묶음을 그린다(ADR-099 §5). 탭 막대(`nav.top-tabs`)는 숨은 채 DOM에 남는다. 시험은 `.book-list, .division-tabs, .top-tabs` 가운데 처음 맞는 요소가 보이기를 기다렸는데, 그 요소가 숨은 탭 막대여서 20초를 넘겼다. 이제 `.book-list`를 기다리고, 상단 바의 북마크 목록 단추(`#header-list-slot .title-bookmark-btn`)가 보이는지도 확인한다.
- 단추는 사라지지 않았다. 성서 목록(`/old_testament`)에서 북마크 목록 단추가 보이고, 누르면 목록이 열린다. 터치 기기의 큰 화면(1180×820)에서는 팝오버, PC(1280×800)에서는 붙인 패널, 휴대폰(390×844)에서는 시트다(ADR-097 §7, ADR-096 §5).

## 검증

- 옛 시험은 `origin/release/3.0`(88eb84d6)에서도 실패했다. 고친 시험으로 `test_bookmark_popover.py` 17개가 통과했다
- Playwright로 세 화면에서 단추를 눌러 `aria-expanded="true"`와 목록의 모양(`data-side-mode`)을 확인하고 화면을 찍어 보았다

## 갱신한 문서

없음
