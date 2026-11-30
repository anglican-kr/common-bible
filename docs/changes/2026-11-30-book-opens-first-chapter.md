---
pr: 729
date: 2026-11-30
branch: claude/elegant-fermi-3s6mmk
title: "feat: 책을 누르면 장 목록 대신 1장으로"
---

## 요약

성서 목록에서 책을 누르면 장 목록을 거치지 않고 그 책의 1장이 열린다(ADR-024 §1). 책 항목의 링크가 `/<책>`에서 `/<책>/1`로 바뀌었다. 장은 장 화면의 제목(장 고르기)에서 고른다.

## 확정 · 근거

- 사용자 지시(2026-11-30): 책을 고른 뒤 장 고르기 화면이 나오는 것이 불편하니, 바로 첫 장으로 가게 한다.
- 머리말이 있는 집회서도 1장으로 간다. 지시가 「첫 장」이었고, 머리말은 1장의 장 고르기 첫 항목과 1장 아래의 「← 머리말」에서 바로 열린다. 머리말부터 여는 편이 낫다면 링크 하나를 바꾸면 된다.
- 일부러 남긴 것: 장 목록 화면(`/<책>`)과 그 라우트. 없는 장을 알리는 실패 화면의 링크 「장 목록」(ADR-024 §6)과 이미 공유된 주소가 이 화면으로 온다.
- 한 장뿐인 책(오바디야, 필레몬서, 요한2서, 요한3서, 유다서)은 그전에 단추 「1」 하나뿐인 화면을 지났다. 이것도 함께 없어진다.

## 검증

- `node --test tests/unit/*.test.js` 2,171건 통과, `npm run typecheck` 통과.
- e2e(포트 8080): 새 시험 `test_book_list_click_opens_first_chapter`(창세기, 집회서, 유다서)를 코드를 고치기 전에 돌려 3건 모두 실패하는 것을 보고, 고친 뒤 통과를 확인했다. 방문 기록 시험은 성서 목록, 1장, 2장으로 옮기고, 장 목록은 처음 연 화면 목록(`chapters`)으로 옮겼다. 장 목록에서 장을 눌러 본문이 열리는지는 새 시험 `test_chapter_list_click_loads_chapter`가 본다(지운 시험이 보던 것이다). 두 새 시험 4건 통과. `test_navigation.py`, `test_book_name_swap.py`, `test_tabbar.py` 88건 가운데 87건 통과. 남은 1건 `test_multi_segment_spec_the_app_does_not_write_opens_chapter[repeated-segments]`은 이 변경과 상관없다. 이 클라우드 컨테이너에서는 시험 서버(`scripts/serve.py`)가 8,000자 주소를 파일 이름으로 열려다 「File name too long」 오류로 빈 응답을 보내, 앱 코드가 실행되기 전에 실패한다.

## 갱신한 문서

- `docs/decisions/024-book-list-tabs-and-header-nav.md` 상태, §1, 「대안」
- `docs/topics/routing.md` 「지금 동작」의 성서 목록 항목
- `tests/README.md`의 `test_navigation.py` 줄
