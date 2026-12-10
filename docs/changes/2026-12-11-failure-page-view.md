---
pr: 900
date: 2026-12-11
branch: fix/failure-page-view
title: "fix: 소리를 따라 옮긴 장의 실패 화면을 방문으로 세지 않음"
---

## 요약

연속 재생이 소리를 따라 화면을 옮겼는데 그 장을 그리지 못해 성서 화면의 실패 화면이 되면, 그 실패 화면을 방문으로 세지 않는다. 지금까지는 실패 화면만 방문으로 셌다. 사용자가 연 화면이 아니라 방문으로 세지 않는다는 원칙(ADR-038 §2)과 어긋났다.

- 성서 화면의 실패 화면(`routing.js`의 `showBibleFailure`)이 다른 화면처럼 `route`의 `pageView`를 따른다. 없는 장, 없는 주소, 본문을 받지 못한 경우 모두 같다.
- 사용자가 링크나 주소로 연 실패 화면은 전처럼 방문 1건이다.

## 확정 · 근거

- 사용자 결정(2026-12-11): PR #898의 리뷰 2회차가 찾은 이 문제를 따로 고친다. PR #898 전부터 있던 동작이다.
- 실제로 생기는 때는 좁다. 재생 모듈은 다음 장의 본문을 먼저 받은 뒤에야 화면을 옮긴다(`audio-engine.js`의 `_follow`). 하던 일 때문에 화면 옮기기를 미룬 사이 연결이 끊겨 라우터가 본문을 다시 받지 못하거나, 그리다 오류가 나면 실패 화면이 된다.
- 창 크기가 바뀌어 다시 그리는 캘린더(`redrawForLayout`)도 방문을 보내지 않는 화면 전환이지만, 캘린더의 실패 화면은 이미 `pageView`를 따른다(`openLazyView`).

## 검증

- 유닛: `node --test tests/unit/*.test.js` 전부 통과(2,739건). `npm run typecheck` 통과.
- e2e: 새 시험 `test_navigation.py`의 `test_failure_screen_drawn_for_the_player_sends_no_page_view`(없는 장 `/gen/99`, 본문을 받지 못한 `/gen/2`)를 `replaceRoute`로 열어 방문이 늘지 않는지 본다. 고치기 전 코드에서는 둘 다 실패했다. 방문 기록과 실패 화면을 보는 시험 26건(`test_navigation.py`, `test_audio_continuous.py`)이 pyenv의 Python 3.14로 띄운 서버에서 모두 통과했다.

## 갱신한 문서

- `docs/topics/platform.md`: 「지금 동작」의 방문 기록에 소리를 따라 옮긴 장의 실패 화면
- `docs/decisions/024-book-list-tabs-and-header-nav.md` §6: 실패 화면의 방문 기록

## 리뷰 반영

1회차(`/code-review medium`): 동작 버그는 없었다. 새 e2e가 실패 화면이 떴는지만 보고 어느 실패 화면인지는 보지 않아, 경우마다 제목("창세기에는 99장이 없습니다", "성서 자료를 불러오지 못했습니다")을 확인하게 고쳤다. 시험 앞뒤의 빈 줄을 파일의 다른 곳과 맞췄다. 고친 시험 2건이 통과했다.
