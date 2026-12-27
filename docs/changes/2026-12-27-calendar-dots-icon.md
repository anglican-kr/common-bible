---
date: 2026-12-27
branch: feat/999-calendar-dots
title: "style: 월간 보기 단추의 아이콘을 calendar-dots로"
pr: 1290
---

## 요약

월간 보기로 가는 단추의 아이콘을 칸 아홉 개의 격자(Phosphor `grid-nine`)에서 점 찍힌 달력(Phosphor `calendar-dots`, Regular)으로 바꿨다(이슈 #999 후속).

- 바뀌는 단추는 셋이다. 휴대폰 전례독서와 캘린더의 「날짜 고르기」, 큰 화면 전례독서 제목 줄의 「월간으로 보기」, 캘린더 목록의 「월간으로 보기」다. 셋이 같은 경로(`HEADER_ICON_PATHS.viewMonth`)를 쓴다.
- 휴대폰에서 맨 오른쪽 그림의 끝을 제목의 첫 글자와 같은 여백에 두려고 미는 거리(`--bar-glyph-inset`)를 새 그림에 맞춰 다시 셈했다.

## 확정 · 근거

- **아이콘은 사용자 결정이다**(2026-12-27). 전례독서 화면의 월간 달력 단추를 `calendar-dots`로 바꾸기로 했다. 캘린더 목록의 「월간으로 보기」도 같은 경로라 함께 바뀐다(PM의 기본값, 사용자 확인 대기). 굵기는 다른 아이콘과 같은 Regular다.
- **경로는 ADR-108 §1의 방식대로 넣었다.** `@phosphor-icons/core` 2.1.1의 `assets/regular/calendar-dots.svg` 경로를 `ICON_PATHS.calendarDots`로 옮겼다. 쓰는 곳이 없어진 `gridNine`은 `ICON_PATHS`와 `IconName` 형식에서 뺐다.
- **미는 거리.** `grid-nine`은 256칸의 24칸 안쪽에서 끝났고 `calendar-dots`는 32칸 안쪽에서 끝난다. 그래서 `--bar-glyph-inset`을 `--bar-icon`의 24/256에서 32/256으로 바꿨다. 목록 그림(`list-bullets`)과 같은 값이 된다.
  - 폭 320px과 390px에서 제목 첫 글자의 왼쪽 여백과 그림 오른쪽 끝의 여백이 모두 16px이다.
- **세로 보정은 넣지 않았다.** 탭 바 아이콘과 달리 상단 바 아이콘은 viewBox를 옮기지 않는다(ADR-108 §4). 옆의 「오늘」 아이콘(`calendar-blank`)과 그림의 위아래가 같다(390px에서 둘 다 17.8-43.3px).
- **버린 모양.** `grid-nine`은 탭 바의 캘린더 아이콘과 헷갈리지 않게 고른 모양이었다. 이번 결정으로 뒤집혀 ADR-108 「검토한 대안」에 옮겼다. 점이 있어 탭의 빈 달력과 구별된다.

## 검증

- 유닛: `node --test tests/unit/*.test.js` 3,813건 통과. 타입 검사 통과. `HEADER_ICON_PATHS`의 시험이 `viewMonth`를 `calendarDots`로 본다.
- e2e: `test_small_top_bar.py` 50건 통과. 휴대폰 날짜 이동 줄에서 맨 오른쪽 그림이 상단 바의 글이 끝나는 자리에서 끝나는지 보는 시험이 들어 있다.
- 전후 비교 그림: `common-bible-newdesign/999-calendar-dots-before-after.png`(밝은 테마, 시험 데이터. 휴대폰 390px의 전례독서 제목 표시줄, 1280px의 전례독서 제목 줄과 캘린더 목록).
- 실제 아이폰에서는 확인하지 않았다.
- 코드 리뷰(`/code-review high`) 1회: 고칠 버그는 없었다. 문서 지적 3건을 고쳤다. 디자인 시스템 문서의 미는 거리가 24칸으로 남아 있던 것, ADR 본문과 주제 문서에 옛 격자 모양의 이력이 들어간 것이다.

## 갱신한 문서

- `docs/decisions/108-phosphor-icons.md`: 미는 거리의 칸 수, 「검토한 대안」
- `docs/decisions/038-calendar-lectionary-ui.md` §2: 보기 전환 단추의 표
- `docs/topics/design-system.md` 「아이콘」의 표, `docs/topics/liturgical.md`와 `docs/topics/routing.md`의 지금 동작
- `DESIGN.md`: 보기 전환 단추의 모양
