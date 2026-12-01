---
date: 2026-12-02
branch: style/division-tabs-underline
title: "style: 성서 목록과 책 선택 시트의 탭을 전례독서 탭 모양으로"
pr: 741
---

## 요약

성서 화면 위의 구약, 외경, 신약 탭과 검색의 책 선택 시트 탭을 전례독서의 감사성찬례, 아침기도, 저녁기도 탭과 같은 모양으로 바꿨다(ADR-024 §1, ADR-033 「책 선택 시트의 구분 탭」, ADR-060 §1).

- 탭은 글자만 있는 링크(시트는 단추)이고, 고른 탭은 글자색과 아래의 짧은 밑줄로 알린다. 전에는 테두리 있는 카드 안에서 떠 있는 칩이 고른 탭으로 미끄러졌다.
- 성서 목록의 탭 줄은 전례독서처럼 상단 바 맨 아래의 화면 폭 줄이다. 아래에 가는 선이 있고, 스크롤하면 그림자를 탭 줄이 진다. 헤더 아래의 가는 선도 다른 화면처럼 보인다. 탭 아래의 16px 띠(ADR-025)는 지우고, 그 간격은 본문의 위 여백 16px이 맡는다.
- 세 곳이 같은 클래스(`.top-tabs`, `.top-tab`, 고른 탭은 `.is-active`)를 쓴다. 전례독서의 `lect-tabs`, `lect-tab`은 그 줄을 찾는 이름으로만 남는다.
- 옛 세그먼트(`.division-tabs`, `.division-tab-indicator`, `buildSegmentTabs`)는 쓰는 곳이 없어져 지웠다.

## 확정 · 근거

- 성서 목록의 탭을 전례독서 탭 모양으로 맞추는 것은 사용자 결정이다(2026-12-02). 이어서 사용자가 검색의 책 선택 시트 탭도 바꾸라고 했고, 고치지 않는 편이 나은지 물었다. 같은 구분 탭이고, 시트에만 칩 모양이 남으며, 고른 탭의 칩이 아래의 책 칩과 비슷해 보인다는 이유로 함께 바꾸기를 권했다.
- 고른 탭의 밑줄은 미끄러지지 않는다. 전례독서 탭과 같게 했다.
- 큰 화면의 이어 읽기 배너는 그대로 헤더와 탭 줄 사이에 둔다(ADR-024 §1의 슬롯 차례). 탭 줄이 상단 바의 맨 아래라 아래의 선과 그림자가 전례독서와 같은 자리에 온다. 배너는 위아래에 12px 간격을 둔다.
- 시트의 탭은 flex 상자라 권수 앞의 공백이 접혀 「신약1」로 보였다. 권수 칸에 `white-space: pre`를 주어 「신약 1」로 되돌렸다.
- 시트 탭의 높이는 44px(`--touch-target`)에서 전례독서 탭과 같은 40px이 되었다. 탭 하나의 폭이 320px 화면에서도 72px이라 누르는 자리는 넉넉하다.
- `DESIGN.md` 독서 카드 줄의 「독서 · 본기도」 단추(`.lect-sets`)는 이미 없어진 단추라(lectionary.js 「전에는 「독서 · 본기도」 단추였다」) 그 문장을 지금 동작으로 고쳤다. 옛 「구분 탭의 작은 모양」이 이번 변경으로 다른 모양을 가리키게 되기 때문이다.

## 검증

- 유닛 `node --test tests/unit/*.test.js` 2175건 통과(dev #740을 받은 뒤), 타입 검사(`tsconfig.json`, `tsconfig.worker.json`) 오류 없음.
- e2e(작업 폴더 서버 8096): 성서 목록과 상단 바를 그리는 `test_navigation.py`, `test_top_bar.py`, `test_small_top_bar.py`, `test_layout_tiers.py`, 전례독서 탭 줄의 `test_office_readings.py`, 탭의 대비를 보는 `test_a11y_axe.py`, 책 선택 시트의 `test_search.py`, 이어 읽기 배너의 `test_features.py` 17건, 구분 탭 포커스의 `test_a11y_keyboard.py` 1건, 모두 330건에서 327건 통과, 3건 실패.
  - `test_search.py::test_unknown_book_leaves_no_recent_before_the_alias_map_loads`는 다시 돌리면 통과한다(때에 따라 흔들린다).
  - `test_top_bar.py::test_bible_tab_returns_to_reading_then_to_the_book_list`(읽던 책 링크의 주소를 `/john`으로 기대한다. 11-30부터 `/john/3?resume=1`이다)와 `test_search.py::test_psalter_pages_stay_in_the_psalter`(성시 391건을 기대한다. 지금 394건이다)는 이 변경 전의 dev(d804bd50)에서도 같게 실패한다. 이 PR의 범위 밖이라 고치지 않았다.
  - 새 시험: 성서 목록의 탭 줄이 전례독서의 탭 줄과 줄, 탭, 밑줄, 헤더 아래의 선까지 같은지(`test_navigation.py`), 시트의 고른 탭에 밑줄이 있고 권수 앞의 공백이 보이는지(`test_search.py`).
- 화면: 390px, 320px, 1280px에서 밝은 화면과 어두운 화면, 스크롤 전후를 찍어 전례독서 탭과 비교했다. 320px에 글자 24px에서 성서 목록 탭 셋과 시트 탭 넷(권수 포함)이 가로 넘침 없이 들어가고 탭 높이는 40px이다.

## 갱신한 문서

- `docs/decisions/024-book-list-tabs-and-header-nav.md` — §1 탭의 모양을 지금 동작으로, 옛 칩 세그먼트를 검토한 대안으로
- `docs/decisions/025-header-scroll-elevation.md` — 책 목록의 가는 선과 그림자, 16px 띠를 검토한 대안으로
- `docs/decisions/033-search-options.md` — 책 선택 시트 탭의 모양, 옛 모양을 검토한 대안으로
- `docs/decisions/043-desktop-top-bar.md` — 모바일 성서 목록도 상단 바 아래 선을 보인다
- `docs/decisions/060-lectionary-tabs-week-list.md` — §1 같은 모양을 쓰는 두 곳
- `DESIGN.md` — 구분 탭, 전례독서 탭 줄, 그림자 표, 독서 카드 줄
- `docs/architecture.md` — `views.js`의 탭 빌더
- `docs/topics/routing.md` — ADR-024 이력 줄
- `docs/design/responsive-composition.md` — `--max-width`를 쓰는 탭 줄의 이름

## 리뷰 반영

- 자체 리뷰 1회차(`/code-review medium --fix`): 고칠 결함 없음. 지적 1건은 시트 탭의 높이가 44px(`--touch-target`)에서 40px이 된 것이다. 전례독서 탭과 모양을 맞춘 결과라 그대로 두었다(위 「확정 · 근거」).
