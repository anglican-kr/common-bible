---
date: 2026-12-02
branch: refactor/remove-title-settings-btn
title: "refactor: 보이지 않는 제목 줄 설정 단추 코드 삭제"
---

## 요약

제목 헤더의 설정 단추(`.title-settings-btn`)를 만들고 넣는 코드를 지웠다(known-issues §27). 이 단추는 CSS 규칙 두 개가 모든 화면 폭에서 숨겨 사용자에게 보인 적이 없는데, 화면을 그릴 때마다 만들어 제목 헤더에 넣었다. 설정은 데스크톱이 위쪽 행의 단추(`#settings-anchor`), 모바일이 탭 바의 설정 탭으로 연다(ADR-024 「결정」 4, ADR-029). 화면에서 달라지는 것은 없다.

- 단추를 만드는 `buildSettingsTrigger()`(`settings-ui.js`)와 그것을 부르는 여섯 곳(`views.js` 넷, `search.js` 둘), 타입 선언, 단추의 CSS(기본 모양과 숨기는 규칙 둘)를 지웠다. 작은 화면에서 홈 단추(`.title-home-btn`)를 숨기는 규칙은 그대로 둔다.
- 설정 팝오버는 이제 위쪽 행의 단추 하나만 연다. 마지막으로 누른 단추 아래에 팝오버를 두던 변수(`activeAnchor`)를 지우고 그 단추의 자리를 바로 읽는다. 단추를 그리는 `makeGearBtn`과 클릭을 연결하는 `wireTrigger`는 위쪽 행의 단추가 계속 쓴다.
- 제목 글자의 여백을 재는 `measureTitleCompactness`는 「뒤로」 단추와 북마크 단추만 센다. 그 주석이 적던 옛 배치(제목 행 오른쪽 끝의 기어, `right: 2.4rem`의 북마크)를 지금 재는 것으로 고쳤다.

## 확정 · 근거

- 2026-11-21 조사에서 두 숨김 규칙이 서로의 정확한 반대라 어느 환경에서도 이 단추가 보이지 않음을 확인했다. 남은 일은 코드를 지우는 것뿐이었다.
- 장 선택 팝오버의 유닛 테스트(`views.test.js`)는 이 단추를 제목 줄에 넣고 누르면 팝오버가 닫히는지 보았다. 지키려던 동작은 "제목 줄 안의 다른 단추를 누르면 팝오버가 닫힌다"이므로, `setTitleWithChapterPicker`가 실제로 넣는 북마크 단추를 누르도록 바꿨다.

## 검증

- 유닛 `node --test tests/unit/*.test.js` 2188건 통과, 타입 검사 오류 없음.
- 화면 비교(Playwright Chromium, 시작 화면이 사라진 2.5초 뒤): 이 브랜치(8103)와 `origin/dev`(8104)에서 성서 목록 `/`, 장 `/john/3`과 `/gen/1`, 검색 `/search?q=사랑`, 캘린더 `/calendar`, 전례독서 `/lectionary/2026-12-06`, 북마크 `/bookmarks`를 390×844(터치)와 1280×800으로 열었다. 제목 헤더의 자식 요소의 위치와 크기, 제목 헤더의 여백과 `compact` 클래스, 제목 글자의 표시와 폭이 14경우 모두 같았다. dev에서 지운 단추가 있던 9경우(캘린더와 전례독서, 작은 화면의 북마크에는 없었다) 모두 단추는 `display: none`, 폭 0이었다.
- e2e(작업 폴더 서버 8103): `test_top_bar.py`, `test_small_top_bar.py`, `test_settings.py`, `test_navigation.py` 209건에서 207건 통과, 2건 실패.
  - `test_top_bar.py::test_bible_tab_returns_to_reading_then_to_the_book_list`는 이 변경 전의 dev에서도 실패한다.
  - `test_navigation.py::test_lectionary_tab_underline_keeps_sliding_when_the_row_is_drawn_again`은 움직임이 늦게 시작해 실패했고, 따로 세 번 돌리니 모두 통과했다. 시간에 따라 흔들리는 시험이고 이 변경과 상관없는 전례독서 탭 줄이다.

## 갱신한 문서

- `docs/decisions/024-book-list-tabs-and-header-nav.md`: 「결정」 4를 지금 결론으로 고치고, 모바일 제목 헤더의 설정 단추를 「검토한 대안」으로 옮겼다.
- `docs/topics/routing.md`: 「지금 동작」의 헤더 설명을 고치고, known-issues §27 절에 해소 기록을 달았다.
- `docs/known-issues.md`: §27을 해소로 표시했다.
