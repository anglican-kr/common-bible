---
pr: 829
date: 2026-12-05
branch: docs/build-numbers-transition-done
title: "docs: 빌드 번호 전환을 마친 기록"
---

## 요약

빌드를 해시 대신 번호로 적는 전환(ADR-070 §6)을 2026-12-05에 마쳤다. 문서에 남겨 둔 전환 안내 두 곳을 지우고 ADR-070의 상태를 고쳤다.

## 확정 · 근거

- 한 일의 순서: 데이터 `bd18d5e`를 운영에 배포, 앱 #828 머지, 서버 저장소의 빌드 변경(common-bible-server#25) 머지, GitHub 환경 `dev`의 태그 규칙을 `*.*.*-*`에서 `*.*.*.*`로 변경, pre-release `2.3.12.4`.
- dev.anglican.kr의 `version.json`에 `"build": 4`가 있고 `sw-version.js`의 `APP_VERSION`은 `2.3.12.4`다. dev 배포 CI는 한 번에 통과했다.
- 사용자가 실제 아이폰에서 버전 줄과 업데이트 알림을 확인했다(2026-12-05).
- 옛 형식의 pre-release 둘(`2.3.12-270b16f`, `2.3.12-9943ccb`)은 태그와 함께 지웠다(사용자 지시 2026-12-05). 운영에 배포할 수 없고 dev 배포도 다시 돌릴 수 없는 빌드다.
- 번호가 붙은 빌드를 운영에 배포하는 과정은 2.3.12 정식 릴리스에서 처음 실행된다.

## 검증

- `node --test tests/unit/docs-*.test.js` 통과.
- 문서만 바꿨다. 다른 유닛, 타입 검사, e2e는 돌리지 않았다.

## 갱신한 문서

- `docs/topics/cache-release.md` 「남은 일」: 「빌드 번호로의 전환과 첫 확인」을 지웠다.
- `docs/workflow.md`: pre-release 절의 전환 줄을 지웠다.
- `docs/decisions/070-build-numbers.md`: 상태 줄과 §6의 한 문장.
