---
date: 2026-12-15
branch: docs/sync-json-cleanup-stage4
title: "docs: 4단계에서 sync.json을 반드시 정리한다는 결정"
pr: 951
---

## 요약

드라이브 동기화 재설계의 4단계에서, 90일 넘게 아무도 쓰지 않은 `sync.json`을 반드시 정리하기로 정했다(사용자 결정 2026-12-15). 모든 기기를 업데이트하면 `sync.json`에 쓰는 기기가 없어, 정리하지 않으면 아무도 쓰지 않는 파일이 드라이브에 영구히 남는다. 설계의 남은 일에 있던 「경쟁 상태를 막을 수 없는 `sync.json`은 자동으로 지우지 않는 것을 검토한다」를 버렸다.

## 확정 · 근거

- 사용자는 쓰지 않는 `sync.json`이 영구히 남는 상황을 원하지 않았다. 지금 따로 만들지 않고 4단계에서 정리한다. 기준이 90일이라, 4단계가 운영 배포 뒤 90일 안에 나오면 지워지는 때가 같다.
- 지우는 사이에 옛 버전 기기가 같은 파일에 써도 잃는 것은 없다. 2.3.19의 `state-machine.js`는 받을 때 404를 받으면 기억한 파일을 버리고(`_clearCache`), 다음 보통 동기화에서 파일이 없으면 그 기기에 저장된 데이터로 `sync.json`을 새로 만든다(`_findOrCreateSyncFile`). 태그 `2.3.19`의 코드로 확인했다.
- 지금(2단계)은 `sync.json`을 「파일도 삭제」만 지운다. 다른 기기의 파일이 없을 때뿐이다(PR #948).

## 검증

- 문서만 바꿨다. `node --test tests/unit/docs-*.test.js` 통과.

## 갱신한 문서

- `docs/decisions/081-per-device-sync-files.md`: 요약 7, §7(영구히 남기지 않는다와 그 까닭), 「검토한 대안」(자동으로 지우지 않는 안)
- `docs/design/drive-sync-redesign.md`: 「범위 밖과 남은 일」의 4단계 경쟁 상태 항목
- `docs/design/drive-sync-redesign-plan.md`: 「다음 단계」의 4단계
