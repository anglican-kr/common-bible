---
pr: 758
date: 2026-12-02
branch: refactor/css-optimize
title: "refactor: CSS 정리와 주석 줄이기"
---

## 요약

`css/style.css`를 화면과 동작은 그대로 두고 줄였다. 쓰이지 않는 규칙과 효과가 없는 선언을 지우고, 모양이 같은 대화상자 규칙을 선택자 목록으로 합쳤다. 주석에서는 변경 이력과 코드를 되풀이하는 설명을 덜어 냈다. 파일은 333,559바이트에서 269,752바이트로(19%), gzip으로 내려받는 크기는 88,081바이트에서 63,371바이트로(28%) 줄었다. 줄 수는 9,312줄에서 8,457줄이다.

## 확정 · 근거

- 사용자 지시(2026-12-02): CSS를 최적화하고 불필요한 주석을 지운다.
- 지운 규칙. 만드는 JS나 HTML이 없는 클래스다(주석을 뺀 `js/`, `index.html`, 데이터 JSON에서 찾았다).
  - `#install-modal-body .install-figure`와 그 `img`, `figcaption`. 설치 안내를 스크린숏 슬라이더로 바꾸며 쓰지 않게 됐다.
  - `.alt-ref`, `.cross-ref-tag`, `.title-action-menu-item--danger`(그 `svg` 포함). `.bm-form-select`는 선택자 목록에서 뺐다.
- 효과가 없어 지운 선언.
  - 큰 화면의 `#bookmark-drawer-header { padding-top }`: 뒤에 오는 기본 규칙의 `padding`이 늘 덮었다.
  - 동작 줄이기의 `#bookmark-drawer { transition: none }`: 이 요소에는 전환 효과가 없다.
  - `.search-history-more:hover`의 글자색과 `.bm-move-newfolder .bm-move-icon`의 글자색: 기본 규칙과 같은 값이다.
  - `#tab-dock`과 `#tab-search-dock`의 `::before`, `::after`에 준 `content: none`, 빈 규칙 `html.cite-sheet-open {}`.
- 합친 규칙. 선언이 똑같은 규칙을 하나의 선택자 목록으로 묶었다.
  - 대화상자: Drive 연결 해제와 북마크 대화상자(병합, 확인, 이동, 가져오기)의 제목, 본문, 단추 줄, 보조 단추, 주 단추, 바탕 가림막. 설치 안내와 북마크 저장, 새 폴더의 닫기 단추. 앞의 것은 처음 나오는 자리(Drive 연결 해제, 설치 안내)에 모았다.
  - 큰 화면 옆 판의 크기 조절 손잡이 셋(`.book-filter-resize`, `#cite-sheet-resize`, `#bookmark-drawer-resize`)과 그 `::after`. 셋은 마지막 자리(`#bookmark-drawer-resize`)에 모았다. 처음 자리로 모으면 인용 시트와 북마크 판의 손잡이가 숨기는 기본 규칙보다 앞에 놓여 큰 화면에서 사라진다. 검사(아래 「검증」)가 이것을 잡았다.
  - `.settings-popover`와 `.title-action-menu`의 스크롤바 길과 손잡이.
  - 바로 이어진 같은 선택자: `#search-history` 두 블록, 탭 바 축소 때 홈 탭의 두 쌍, `.lect-bar-title > .cal-picker-title`의 `gap`.
- 주석에서 지운 것: 바뀌기 전 값과 바뀐 경위, PR 번호와 리뷰 회차, 사용자 보고의 경위, 개정과 단계 꼬리표(「개정」, 「후속⁵」, 「P3b」, ADR 절 번호로 바꿨다), 코드를 되풀이하는 설명, 쓰이는 곳의 목록(이미 낡은 것이 있었다), 지운 코드를 설명하던 주석. 주석은 136,589바이트에서 78,710바이트로 줄었다.
- 주석에 남긴 것: 구역 제목, 브라우저 우회의 이유(Safari, iOS, Chromium), 쌓임 순서, 값을 읽고 쓰는 JS의 자리, 숫자의 계산, 대비와 누를 자리의 근거, ADR과 `DESIGN.md` 절 참조, 값 옆의 「(사용자 결정 날짜)」. 각 주석의 언어는 그대로 두었다. 문서가 가리키는 주석(`.parallel-anchor`, 재생 단추와 이어 읽기 배너의 `--theme` 채움)도 남겼다.
- 코드와 어긋나 지우거나 고친 주석이 있다. 예: 다크 `--accent`를 옛 값(#8ab4d8)으로 적은 것, 스와이프 방향을 반대로 적은 것, 없는 `#app-header::before`를 가리킨 것, 「포인터 인식 미디어 쿼리」.
- 설계 토큰 가운데 읽는 곳이 없는 것(`--control-h`, `--control-h-sm`, `--icon-btn`, `--tabbar-h`, `--tabbar-icon`, `--sidebar-w`, `--space-12`, `--ease-out`, `--shadow`)은 지우지 않았다. `DESIGN.md`와 ADR-028의 토큰 단계에 있다.
- 일부러 고치지 않은 것. 고치면 화면이나 동작이 바뀌므로 이 PR에 넣지 않았다.
  - 터치 기기에서 남는 호버: `@media (hover: hover)` 밖의 `:hover` 규칙이 77개다(설정 단추, 오디오 바, 책 목록, 검색 기록, 인용 칩 등). 큰 화면이나 `(pointer: fine)` 안에 있어 괜찮은 것도 섞여 있다. known-issues §72가 이미 다룬다.
  - 다크 모드의 `[data-theme="dark"] #tab-bar`, `#tab-search`, `#tab-search.active`는 기본 규칙과 같은 반투명 바탕인데 우선순위가 높아, 「투명도 줄이기」와 흐림 효과를 모르는 브라우저의 불투명 대체 바탕을 다크 모드에서만 이긴다.
  - `.title-settings-btn`은 모든 화면 크기에서 `display: none`인데, `views.js`와 `search.js`는 여전히 만들어 제목 줄에 붙인다.
  - `.title-action-menu::-webkit-scrollbar`에 `display: block`이 없어, `scrollbar-width`를 모르는 Safari(18.2 전)에서는 전역 `*::-webkit-scrollbar { display: none }`이 이겨 메뉴의 스크롤바 모양이 적용되지 않는다.
  - 북마크 입력 칸의 포커스 그림자가 옛 남색(`rgba(30, 58, 95, …)`)이다. 다크의 `.settings-action-btn:hover`와 설치 안내 단추는 글자색을 토큰 대신 `#1a1a2e`로 적었다.

## 검증

- 주석 정리 커밋은 주석을 뺀 CSS가 정리 전과 같다(문자열 안의 공백까지 비교). 주석은 파일을 여섯 조각으로 나눠 서브에이전트가 정리했고, 조각마다와 합친 파일에서 같은 검사를 했다.
- 규칙을 지우고 합친 두 커밋은 브라우저(Chromium)의 CSS 해석과 같은 방식으로 규칙을 펼쳐 비교했다.
  - 선택자와 조건(`@media`)마다 선언을 모아 정리 전후를 비교했다. 빠진 선언은 위 「지운 규칙」과 「효과가 없어 지운 선언」의 36개뿐이고, 새로 생긴 선언은 없다.
  - 우선순위가 같고 속성이 겹치는 선언 쌍의 앞뒤 순서를 모두 비교했다. 순서가 바뀐 쌍은 모두 같은 요소에 맞을 수 없는 것이다. ID가 다르거나, 클래스 하나만 가진 `.book-filter-resize` 요소이거나, 서로 다른 메뉴의 스크롤바다.
- `node --test tests/unit/*.test.js` 2,188개 통과.
- e2e(작업 폴더 서버 8097): 북마크 7개 파일, `test_install_guide.py`, `test_drive_sync.py`, `test_cite_sheet.py`, `test_search.py`, `test_settings.py`, `test_rem_widths.py`, `test_top_bar.py`, `test_a11y_axe.py`. 첫 실행은 첫 실패에서 멈추게 돌려 270개 통과, 1개 실패였다. 그 시험을 빼고 `test_search.py`부터 다시 돌린 둘째 실행은 288개 통과, 1개 실패였다. 실패한 둘은 이 PR과 상관없다.
  - `test_search.py::test_psalter_pages_stay_in_the_psalter`: 시험은 「성시 391건」을 기다리는데 지금 데이터는 394건이다. 검색 결과 수라 CSS와 무관하다.
  - `test_top_bar.py::test_bible_tab_returns_to_reading_then_to_the_book_list`: 정리 전 CSS(`origin/dev`)로 바꿔 돌려도 같은 자리에서 시간 초과로 실패했다.
- 탭 바 축소 규칙을 합친 뒤 `test_tabbar.py`와 `test_small_top_bar.py`를 돌려 54개 모두 통과했다.

## 갱신한 문서

- 없음 — 화면과 동작이 바뀌지 않아 주제 문서, ADR, `DESIGN.md`의 내용은 그대로다. 고치지 않은 문제는 위 「확정 · 근거」에 적었다.
