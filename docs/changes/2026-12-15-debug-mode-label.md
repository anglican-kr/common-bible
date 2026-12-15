---
date: 2026-12-15
branch: fix/debug-mode-label
title: "fix: 설정의 디버깅을 디버그 모드로"
pr: 947
---

## 요약

설정 「시스템」의 스위치 이름을 「디버깅」에서 「디버그 모드」로 바꿨다(사용자 결정 2026-12-15, ADR-077 §1). 그 이름을 쓰는 화면 글(ⓘ 설명, 보낸 뒤의 알림 둘, 진단 정보의 변화 기록 머리글, 재생 기록의 첫 줄), 개인정보 처리방침, 문서와 코드 주석의 이름도 함께 바꿨다.

## 확정 · 근거

- 조사는 이름 뒤에 맞춰 고쳤다(「디버깅」을 → 「디버그 모드」를, 은 → 는, 이 → 가, 과 → 와, 으로 → 로).
- 저장 키(`bible-debug`)와 코드 이름은 그대로다. 켜 둔 기기는 이름이 바뀌어도 켠 채로 남는다.
- 설정 이름이 아닌 일반 낱말 「디버깅」(ADR-005의 「디버깅과 수정이 쉽다」)과 지난 원장, `archive/`의 글은 그대로 두었다.

## 검증

- `npm run typecheck`, `node --test tests/unit/*.test.js`: 2898개 통과.
- e2e: `tests/e2e/test_settings.py`의 디버그 모드, 진단 정보, 드라이브 확인, ⓘ 단추 시험 17개 통과(작업 폴더 서버 8093).

## 갱신한 문서

- `docs/decisions/077-debug-switch-and-diagnostics.md`: 스위치 이름과 화면 글, 이름을 바꾼 날
- `docs/decisions/041-settings-structure-and-lectionary-preferences.md`, `docs/architecture.md`, `docs/topics/sync.md`, `docs/topics/audio.md`, `docs/topics/routing.md`, `docs/topics/design-system.md`, `docs/design/drive-sync-redesign-plan.md`, `docs/pending-decisions.md`, `tests/README.md`: 설정 이름
