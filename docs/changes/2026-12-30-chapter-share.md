---
pr: 1339
date: 2026-12-30
branch: feat/chapter-share
title: "feat: 장 화면의 제목 줄에 공유 단추 (#1338)"
---

## 요약

성서 본문을 읽는 화면(장, 머리말)의 제목 줄에서 북마크 목록 단추의 오른쪽에 공유 단추를 두었다. 누르면 전례독서의 공유 단추처럼 기기의 공유 창이 열리고 그 장의 링크를 보낸다. 주소가 절을 가리키면 그 절까지 담는다. 결정은 ADR-116 §5다.

## 확정 · 근거

- **자리는 사용자가 정했다**(2026-12-29). 북마크 목록 단추의 오른쪽이다.
- **자리가 모자라면 이 단추를 숨긴다.** 휴대폰의 제목 줄에는 장 이름, ‹ ›, 글자, 북마크 목록이 이미 있다. 폭 375px 이상의 보통 글자 크기에서는 가장 긴 「1데살로니카 5장」도 들어간다. 폭 360px 이하나 키운 글자에서는 긴 이름의 장 번호가 말줄임표에 잘리므로 단추를 숨기고, 그때 화면은 전과 같다. 장 고르기를 연 동안의 책과 장 단추, 큰 화면의 제목 줄(폭 700px에 글자 24)도 같은 규칙이다. 전례독서가 「오늘」을 숨기는 규칙(ADR-101 §6)을 따랐다.
- **리본은 옮기지 않았다.** 본문의 오른쪽 끝에 매달리는 것이라 이제 공유 단추의 아래에 있다.
- 단추와 공유 창을 `share.js`로 떼어 전례독서와 함께 쓴다. 전례독서의 동작은 그대로다.

## 검증

- `node --test tests/unit/*.test.js`: 3,840건 통과. `npm run typecheck`: 통과.
- 새 e2e `test_chapter_share.py` 13건: 통과. 폭 320px부터 1280px까지, 글자 크기 18과 24에서 단추의 차례와 겹침을 본다.
- 제목 줄, 북마크, 패널, 전례독서를 다루는 기존 e2e 16개 파일과 `test_navigation.py` 89건: 통과. 북마크 목록 단추가 오른쪽 끝이라고 보던 다섯 파일은 새 배치에 맞게 고쳤다.
- **실제 아이폰에서는 확인하지 않았다.**

## 갱신한 문서

- `docs/decisions/116-lectionary-share.md`: §5를 더하고 제목을 고쳤다. `docs/architecture.md`의 인덱스와 모듈 표.
- `docs/topics/routing.md`: 장 화면의 공유 단추. `docs/topics/liturgical.md`: 단추를 맡는 모듈.
- `docs/decisions/096-bookmark-ribbon-and-list.md`, `097-large-top-bar-title-row-side-panel.md`, `101-font-settings-and-type-panel.md`, `docs/design/redesign-screens.md`: 제목 줄 오른쪽 끝의 차례와 리본의 자리, 짧은 이름이 되는 폭.
- `DESIGN.md`: 아이콘 버튼, 제목 줄.

## 리뷰 반영

1회차(`/code-review high`, 두 번 돌림)

- **반영.** important 셋(장 고르기를 열면 숨긴 공유 단추가 돌아와 책과 장의 단추를 자르던 것, 큰 화면의 좁은 창에서 ›가 글자 단추와 겹치던 것, 옛 배치를 가정한 기존 e2e)과 문서, 주석, 시험의 작은 지적.
- **넘긴 1건.** `test_bookmark_ribbon.py`의 `test_empty_ribbon_saves_the_chapter_at_once_with_the_verse_being_read`가 가끔 실패한다. 이 변경 전의 dev에서도 같아 여기서 고치지 않았다.
