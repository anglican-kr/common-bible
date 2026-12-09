---
date: 2026-12-08
branch: claude/confident-wright-4fn6z9
pr: 875
title: "docs: 오디오 연속 재생 1단계 구현 계획"
---

## 요약

ADR-073의 1단계(재생 모듈과 연속 재생, 지금 바)를 만드는 계획을 쓴다(`docs/design/continuous-audio-plan.md`). 작업 일곱을 PR 넷(재생 모듈로 나누기, 설정과 연속 재생, 미리 받기와 잠금 화면, 마무리와 dev 머지)으로 묶었다. 이 PR은 프로젝트 브랜치 `feat/continuous-audio`로 간다.

## 확정 · 근거

- 구현은 프로젝트 브랜치 `feat/continuous-audio`에서 하고, 단계가 끝날 때마다 dev로 머지해 아이폰에서 확인한다(사용자 결정 2026-12-08, 설계 문서 §6).
- 계획 문서는 이 저장소의 관례대로 `docs/design/`에 둔다(`docs/archive/design/reading-progress-plan.md`와 같다).
- 계획을 쓰며 정한 것(Claude 판단):
  - 플레이어는 `new Audio()`로 만든다. e2e의 가짜 오디오가 이 생성자를 감싼다.
  - 재생 속도는 `playbackRate`와 `defaultPlaybackRate`를 함께 바꾼다. 새 주소를 넣으면 브라우저가 `playbackRate`를 `defaultPlaybackRate`로 되돌리기 때문이다.
  - 다음 장 고르기는 바깥 import 없는 표시 구간(`CHAPTER_STEP`)으로 두고, 시험은 데이터 저장소를 읽지 않고 책 목록을 시험 안에 적는다.
  - `ended`를 보내는 기존 e2e는 연속 재생을 끈 채로 둬 ADR-069 §1의 규칙만 본다.
  - 화면 옮기기를 미루는 조건은 자동 업데이트가 미루는 조건(`updateBlocked`)에서 재생 중인 소리를 뺀 것이고(`window.userBusy`), 1초마다 다시 본다.

## 검증

- 문서만 바꿨다. `node --test tests/unit/docs-*.test.js`가 통과했다.
- 계획의 시험 값(외경 배치에 따른 다음 장, 녹음이 없는 장)은 데이터 저장소의 `books.json`과 `audio-manifest-v2.json`으로 확인했다. 녹음이 없는 장은 느헤미야 6장과 토비트 1-14장이다.

## 갱신한 문서

- `docs/design/continuous-audio-plan.md`: 새 구현 계획.
- `docs/index.md`: 오디오 줄의 「함께 볼 것」에 구현 계획을 더했다.
