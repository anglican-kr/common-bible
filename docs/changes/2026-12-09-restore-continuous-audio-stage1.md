---
pr: 883
date: 2026-12-09
branch: claude/peaceful-babbage-vnchlt
title: "feat: 오디오 연속 재생 1단계 다시 넣기"
---

## 요약

#880으로 잠시 되돌렸던 오디오 연속 재생 1단계(#878)를 dev에 다시 넣는다. 2.3.17(운문 절의 병행 ※ 자리, #877)만 먼저 운영에 내려고 되돌렸고, main을 2.3.17로 앞당겼으므로 되돌림을 되돌린다. 내용은 #878과 같다. 기능과 결정은 #878의 원장(`docs/changes/2026-12-09-continuous-audio-stage1.md`)과 ADR-073(오디오 연속 재생)에 있다.

## 확정 · 근거

- **#880의 되돌림을 그대로 되돌렸다**(사용자 결정 2026-12-09, #880 원장). `git revert -n 642cf06` 뒤 `docs/changes/`를 되살렸다. #880의 원장은 남는다.
- **다음 일**: dev.anglican.kr에서 아이폰으로 연속 재생을 확인한다(known-issues §119). 2단계는 이 PR을 머지한 뒤 프로젝트 브랜치 `feat/continuous-audio`에서 dev로 머지한다.

## 검증

- 되돌린 결과가 #878의 차이와 똑같다(`docs/changes/`를 뺀 `git diff`가 `4785a0d..9e62ae7`과 같음).
- 유닛 `node --test tests/unit/*.test.js` 2712 통과(#878의 유닛이 돌아와 #880보다 11건 많다), `npm run typecheck` 통과.
- e2e(Chromium): `test_audio_continuous.py`, `test_audio.py`, `test_audio_controls.py`, `test_settings.py` 136 통과, 2 실패. 실패한 `test_portrait_bar_keeps_play_progress_and_speed`의 414px 22px와 440px 24px는 #878이 처음 들어간 dev(`537935d`)와 되돌린 dev(#880)에서도 같이 실패한다(#880 원장). 이 변경과 상관없다.

## 갱신한 문서

- `docs/architecture.md`, `docs/index.md`, `docs/known-issues.md`(§115-§119), `docs/decisions/041-settings-structure-and-lectionary-preferences.md`, `docs/decisions/073-continuous-audio.md`, `docs/design/continuous-audio.md`, `docs/design/continuous-audio-plan.md`, `docs/topics/audio.md`, `docs/topics/cache-release.md`, `docs/topics/platform.md`, `tests/README.md`: #878의 판으로 되돌렸다
