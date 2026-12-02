---
date: 2026-12-02
branch: style/tab-underline-slide
title: "style: 탭을 누르면 밑줄이 누른 탭으로 미끄러지기"
pr: 749
---

## 요약

탭 줄의 밑줄이 탭을 누르면 앞 탭에서 누른 탭으로 미끄러진다(ADR-024 §1, ADR-060 §1, ADR-033 「책 선택 시트의 구분 탭」). 성서 목록의 구분 탭, 전례독서의 탭 줄, 검색의 책 선택 시트 탭이 같은 탭 줄(`.top-tabs`)이라 셋 모두 미끄러진다. 전에는(#741) 밑줄이 누른 탭 아래에 바로 나타났다.

- 움직임은 하단 탭 바의 표시와 같은 0.25초(`--duration-base`, `--ease-standard`)다. 움직임 줄이기 설정(`prefers-reduced-motion`)이면 바로 옮긴다.
- 밑줄은 그대로 고른 탭의 `::after`다. 크기가 바뀌거나 글자를 키워도 CSS가 자리를 지킨다. 고른 탭을 바꾸기 전에 밑줄이 그려진 자리를 재고(`helpers.js`의 `tabUnderlineSpot`), 새 탭의 밑줄을 그 자리에서 제자리로 옮긴다(`slideTabUnderline`, 가상 요소의 Web Animations, Safari 14 이상).
- 성서 목록은 탭을 누르면 route()가 탭 줄을 비우고 새 목록을 그린다. 비우기 전에 밑줄의 자리를 적어 두고(`views.js`의 `holdDivisionUnderline`), 새 탭 줄이 그 자리에서 옮겨 온다. 다른 화면으로 가면 적은 자리를 잊는다.
- 전례독서는 누른 탭을 바로 고른 탭으로 보이고(`markTab`) 본문을 받으면 탭 줄을 다시 그린다. 다시 그린 줄은 누른 때 시작한 움직임을 이어 간다. 처음부터 다시 시작하면 느린 통신에서 밑줄이 중간에 멈칫했다.

## 확정 · 근거

- 밑줄이 미끄러지게 하는 것은 사용자 결정이다(2026-12-02). #741에서는 전례독서 탭에 맞춰 미끄러지지 않게 했었다. ADR-024 §1의 「미끄러지지 않는다」를 지금 동작으로 고치고, 그 동작을 「검토한 대안」으로 옮겼다.
- 사용자가 말한 「탭 아래 표시 막대」는 세 탭 줄이 함께 쓰는 밑줄이라 셋에 함께 적용했다. 하단 탭 바의 표시는 전부터 미끄러진다(ADR-030).
- 새 탭의 폭이 앞 탭과 다르면(글자를 키워 「감사성찬례」가 넓어진 때, 시트의 권수) 밑줄의 길이도 앞 탭의 밑줄 길이에서 바뀌어 간다.
- 크기가 바뀌어 같은 탭을 다시 그리면 움직이지 않는다. 시트를 열 때와 다른 화면에서 성서 목록이나 전례독서로 올 때도 움직이지 않는다.

## 검증

- 유닛 `node --test tests/unit/*.test.js` 2179건 통과, 타입 검사(`tsconfig.json`, `tsconfig.worker.json`) 오류 없음.
- 새 e2e(`test_navigation.py`): 세 탭 줄에서 탭을 누르면 밑줄의 가운데가 프레임마다 앞 탭에서 누른 탭 쪽으로만 움직이고 한 번에 건너뛰지 않는다(6건, 움직임 줄이기 설정이면 한 번에 옮긴다). 느린 통신에서 다시 그린 전례독서 탭 줄의 밑줄이 누른 때 시작한 움직임을 잇는다(1건).
  - 변이 검사: 다시 그린 전례독서 줄이 밑줄의 자리를 받지 않게 하면, 성서 목록이 적어 둔 자리를 쓰지 않게 하면, 다시 그린 줄이 움직임을 처음부터 시작하게 하면 각각 해당 시험이 실패했다.
- e2e(작업 폴더 서버 8097): 성서 목록과 탭 줄의 `test_navigation.py`, 전례독서 탭 줄의 `test_office_readings.py`, 책 선택 시트의 `test_search.py`, 상단 바의 `test_top_bar.py`와 `test_small_top_bar.py`, 구분 탭 포커스의 `test_a11y_keyboard.py`, 모두 303건에서 300건 통과, 3건 실패. 셋 모두 #741 원장에 적은 것과 같다.
  - `test_search.py::test_unknown_book_leaves_no_recent_before_the_alias_map_loads`는 다시 돌리면 통과한다(때에 따라 흔들린다).
  - `test_search.py::test_psalter_pages_stay_in_the_psalter`(성시 391건을 기대한다. 지금 394건이다)와 `test_top_bar.py::test_bible_tab_returns_to_reading_then_to_the_book_list`(읽던 책 링크의 주소)는 이 변경 전의 dev에서도 실패한다. 이 PR의 범위 밖이라 고치지 않았다.

## 갱신한 문서

- `docs/decisions/024-book-list-tabs-and-header-nav.md` — §1 밑줄이 미끄러진다, 미끄러지지 않던 동작을 검토한 대안으로
- `docs/decisions/060-lectionary-tabs-week-list.md` — §1 탭 모양에 밑줄의 미끄러짐
- `docs/decisions/033-search-options.md` — 책 선택 시트의 구분 탭의 밑줄
- `DESIGN.md` — 전례독서 탭 줄(구분 탭이 같은 모양을 가리킨다)
- `docs/architecture.md` — `helpers.js`의 두 함수
