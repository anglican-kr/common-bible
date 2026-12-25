---
pr: 1209
date: 2026-12-25
branch: fix/938-stats-ui-font
title: "fix: 독서 통계 화면의 글을 UI 글꼴로 (anglican-kr/common-bible#938)"
---

## 요약

독서 통계 화면(ADR-102 §1, #1203)의 글이 본문 글꼴(명조)로 그려졌다. 사용자가 실제 아이폰(dev.anglican.kr 3.0.0.100)에서 제목 표시줄의 「독서 통계」는 고딕인데 숫자 카드의 「완독」, 「0회」, 「이번 회차」, 비율이 명조인 것을 보고 「글꼴 체크」라고 했다(2026-12-25). 설정 화면처럼 화면 전체가 UI 글꼴(`--font-ui`)을 쓰게 했다.

## 확정 · 근거

- 까닭: `body`는 `font-family: var(--font-body)`이고, `.stats-view`와 그 아래에는 `font-family`가 없어 본문 글꼴을 물려받았다.
- 설정 화면은 화면의 바깥 요소(`.settings-view`)에 `font-family: var(--font-ui)`를 두어 아래 요소가 물려받는다. 같은 자리인 `.stats-view`에 두었다. 묶음 이름, 그림 아래 한 줄, 「다시 시도」(`font: inherit`), 완독한 그림의 제목과 작가, 숫자 줄이 모두 물려받는다.
- 글자 크기는 고치지 않았다. 통계 화면과 설정 화면 모두 `--font-xs`, `--font-sm` 같은 같은 토큰을 쓴다. 설정에서 고른 본문 글꼴은 설정 화면처럼 이 화면에 적용되지 않고, 설정 「UI 글꼴」(`data-ui-font`)은 `--font-ui`를 바꾸므로 이 화면에도 적용된다.
- 5단계의 다른 요소에 같은 빠뜨림이 있는지 봤다. 글을 가진 요소는 모두 `.stats-view` 아래이고, 「다시 시도」의 `font: inherit`도 이제 UI 글꼴을 물려받는다. `canvas`는 5단계에서 글자를 그리지 않는다(6단계가 책 이름과 절 번호를 `--font-ui`의 값으로 그린다).

## 검증

- e2e(`pyenv exec python -m pytest`, 작업 폴더 서버 8394): 새 시험 `test_the_screen_uses_the_ui_font_as_the_settings_screen_does`(완독 직후 상태에서 묶음 이름, 상태의 한 줄, 「다시 시도」, 그림의 제목과 작가, 숫자 줄의 이름과 값의 계산된 `font-family`가 제목 표시줄과 같은지)가 고치기 전에는 실패하고(`Batang, serif`) 고친 뒤 통과. `test_reading_stats.py` 16개 통과.
- 유닛과 타입 검사는 CSS와 문서만 바꿔 CI에 맡긴다.

## 갱신한 문서

- `DESIGN.md`: 「독서 통계」 부품에 화면 전체가 UI 글꼴이라는 줄.

## 리뷰 반영

PR 뒤 리뷰(`/code-review high --fix --include-pre-existing`) 1회차, important 0. 고친 것 없음. CSS 한 줄이라 그 회차로 마쳤다.
