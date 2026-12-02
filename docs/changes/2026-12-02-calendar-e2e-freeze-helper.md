---
date: 2026-12-02
branch: fix/calendar-e2e-freeze-helper
pr: 772
title: "fix: 캘린더 e2e에서 지운 도우미 부르기 빼기"
---

## 요약

dev의 `test_calendar_view.py::test_the_dropped_calendar_follows_the_top_bar_when_only_the_bar_grows`가 늘 `NameError: name '_freeze_today' is not defined`로 실패한다. 그 시험의 첫 줄 `_freeze_today(page)`를 지웠다.

- #768이 이 파일의 `_freeze_today` 도우미를 지우고, 파일의 모든 시험에서 브라우저의 오늘을 2026-11-17 낮 12시로 고정하는 자동 픽스처(`_frozen_today`)로 바꿨다.
- #770은 #768 전의 dev에서 이 시험을 새로 쓰며 `_freeze_today(page)`를 불렀다. 두 PR은 글자로 겹치지 않아 둘 다 머지됐고, 합친 뒤에는 지운 도우미를 부른다.
- 지운 도우미도 같은 날 같은 시각으로 고정했으므로, 자동 픽스처만으로 시험이 보는 것은 그대로다.

## 확정 · 근거

- 두 PR을 합친 판으로 관련 e2e를 돌린 결과에서 찾았다. #770은 그 결과가 나오기 전에 머지됐다.

## 검증

- 고친 시험을 혼자 세 번 돌려 모두 통과했다(포트 8099, 작업 폴더 서버).

## 갱신한 문서

- 없음. 시험 한 줄만 지웠다.
