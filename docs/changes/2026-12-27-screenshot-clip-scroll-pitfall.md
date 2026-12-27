---
pr: 1286
date: 2026-12-27
branch: docs/screenshot-clip-scroll-pitfall
title: "docs: Playwright 화면 찍기가 스크롤과 겹치는 함정 (anglican-kr/common-bible#1219)"
---

## 요약

`docs/workflow.md` 「작업 중 함정」에 한 항목을 더했다. 스스로 스크롤하는 화면을 Playwright `page.screenshot(clip=…)`으로 찍으면 실제로는 없는 빈 그림이나 밀린 그림이 찍힌다는 것과, 화면이 정말 그렇게 그려지는지 확인하는 방법이다.

## 확정 · 근거

- **#1219 이슈는 착시였다.** 큰 화면에서 캘린더로 들어갈 때 상단 바의 왼쪽이 한 프레임 빈다는 이슈였다. 지금의 `release/3.0`(4a3a80ca)에서 Playwright 방식으로 찍으면 홈에서 캘린더로 갈 때 6번 중 5번, 장 화면에서 캘린더로 갈 때 2번 중 2번 빈 그림이 나왔다. 홈이나 성서로 가는 이동에서는 나오지 않았다.
- 빈 그림을 찍은 구간은 매번 캘린더가 오늘 줄로 부드럽게 스크롤하기 시작한 순간과 겹쳤다. 이슈에 적힌 이동 가운데 들어간 뒤 스스로 스크롤하는 화면은 캘린더뿐이어서, 이슈에 적힌 "생기는 이동"과 "생기지 않는 이동"도 이것으로 설명된다.
- 화면 안에서 프레임마다 기록한 값(`requestAnimationFrame`, `ResizeObserver`, `MutationObserver`, `elementsFromPoint`)에서는 모든 프레임의 상단 바가 화면 맨 위에 불투명도 1로 있었다. 숨거나, 크기가 0이 되거나, 떼어지거나, 다른 요소에 덮인 프레임은 없었다. CDP `Page.captureScreenshot`을 `clip` 없이 불러 같은 이동을 6번 찍었을 때도 빈 그림은 없었다.
- 원인은 Playwright의 Chromium용 화면 찍기 코드(`takeScreenshot`)에서 확인했다. 스크롤 위치를 읽는 요청과 찍는 요청이 나뉘어 있다.
- 사용자는 이슈를 닫고 이 함정을 문서에 적기로 했다(2026-12-27). 코드는 바꾸지 않았다.

## 검증

- `python3 tools/prose/prose.py lint --changed origin/release/3.0`: 확정 위반 0건. 판단 항목 가운데 「좌표」는 화면의 좌표라 그대로 두었다.
- `node --test tests/unit/docs-*.test.js`: 23건 통과.
- 문서만 바꿔 그 밖의 유닛과 e2e는 돌리지 않았다.

## 갱신한 문서

- `docs/workflow.md` 「작업 중 함정」
