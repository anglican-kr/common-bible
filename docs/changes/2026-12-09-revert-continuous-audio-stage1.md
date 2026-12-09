---
pr: 880
date: 2026-12-09
branch: claude/peaceful-babbage-vnchlt
title: "chore: 오디오 연속 재생 1단계 잠시 되돌리기"
---

## 요약

dev에서 오디오 연속 재생 1단계(#878)를 잠시 되돌린다. 운문 절의 병행 ※ 자리(#877)만 먼저 운영에 2.3.17로 내기 위해서다. 운영(main)은 dev의 커밋으로만 앞당기므로(ADR-051), #877보다 먼저 머지된 #878이 dev에 있으면 함께 운영에 나간다. #878은 실제 아이폰에서 아직 확인하지 않았다(known-issues §119). main을 앞당긴 뒤 이 되돌림을 되돌리는 PR로 #878을 dev에 다시 넣는다.

## 확정 · 근거

- **※ 수정만 먼저 낸다**(사용자 결정 2026-12-09). 연속 재생을 아이폰에서 확인한 뒤 둘을 함께 내는 안과, 확인 없이 지금 둘 다 내는 안을 함께 물었다. 버전은 2.3.17이다.
- **#878의 원장 둘은 남긴다**(`docs/changes/README.md` 「머지된 PR을 되돌릴 때도 원장은 남긴다」). `git revert -n 9e62ae7` 뒤 `docs/changes/`를 되살렸다. 두 원장(`2026-12-08-continuous-audio-plan.md`, `2026-12-09-continuous-audio-stage1.md`)은 그대로이고, 그 원장이 가리키는 코드와 문서는 다시 넣을 때 돌아온다.
- **문서도 함께 되돌렸다.** #878이 고친 정리 층 문서는 연속 재생이 dev에 있다고 적는다. 코드만 빼면 문서가 dev와 어긋나므로 #878 전으로 되돌렸다. ADR-073(오디오 연속 재생)의 상태, `docs/topics/audio.md`의 「지금 동작」, known-issues §115-§119, 구현 계획 `docs/design/continuous-audio-plan.md`가 다시 넣을 때까지 빠진다.
- **다시 넣기 전에 조심할 것**: known-issues §115-§119 번호는 다시 넣는 PR이 쓴다. 그사이 다른 PR이 known-issues에 번호를 더하면 §120부터 쓴다. 연속 재생 2단계를 프로젝트 브랜치 `feat/continuous-audio`에서 dev로 머지하는 일은 1단계를 다시 넣은 뒤에 한다.

## 검증

- 되돌린 결과의 파일 내용이 「#878 바로 앞의 dev(`4785a0d`) + #877 + #878의 원장 둘」과 같다(`git diff --cached 4785a0d`의 파일 목록과 그 내용을 견줌).
- 유닛 `node --test tests/unit/*.test.js` 2701 통과(#878 전과 같은 수), `npm run typecheck` 통과.
- e2e(Chromium): `test_audio.py`, `test_audio_controls.py`, `test_settings.py` 102 통과, 2 실패. 실패한 `test_portrait_bar_keeps_play_progress_and_speed`의 414px 22px와 440px 24px는 되돌리기 전 dev(`537935d`, #878 포함)에서도 같이 실패한다(진행 막대 폭 108px, 118.5px가 5rem보다 1-2px 좁다). 이 변경과 상관없다.
- 앱 코드와 시험(`js/`, `css/`, `sw.js`, `tests/`)의 `4785a0d`에서의 차이가 #877의 차이와 똑같다.

## 갱신한 문서

- `docs/architecture.md`, `docs/index.md`, `docs/known-issues.md`, `docs/decisions/041-settings-structure-and-lectionary-preferences.md`, `docs/decisions/073-continuous-audio.md`, `docs/design/continuous-audio.md`, `docs/design/continuous-audio-plan.md`(지움), `docs/topics/audio.md`, `docs/topics/cache-release.md`, `docs/topics/platform.md`, `tests/README.md`: #878 전으로 되돌렸다
