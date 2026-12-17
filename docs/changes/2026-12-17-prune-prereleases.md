---
date: 2026-12-17
pr: 996
branch: feat/prune-prereleases
title: "feat: 정식 Release 뒤에 pre-release 지우기"
---

## 요약

운영 배포 워크플로가 정식 Release를 만든 뒤 그 버전 이하의 pre-release를 지운다. 태그는 남긴다(ADR-072 §3).

- `scripts/prune_prereleases.sh <버전>`: 이름이 빌드 태그(`X.Y.Z.N`, ADR-070 전의 `X.Y.Z-<앱 커밋 7자>`)이고 버전이 그 이하인 pre-release를 지운다. 더 높은 버전의 pre-release, 이름이 다른 pre-release(`v0.1.0`), 초안은 그대로 둔다. 그 버전의 정식 Release가 없으면 아무것도 지우지 않고 멈춘다.
- `deploy-prod.yml`의 `release` 잡: 「태그와 Release」 다음에 「pre-release 정리」 단계를 더했다. 앞 단계처럼 저장소를 체크아웃하지 않고 이 실행의 커밋에서 스크립트 파일 하나만 받는다. 실패해도 잡은 성공으로 끝나고(`continue-on-error`), 남은 것은 다음 릴리스 때 함께 지운다.
- `deploy-paths.yml`의 감시 목록에 새 스크립트를 더했다(배포에 쓰는 스크립트를 바꾼 PR에 경고를 남긴다).
- 지금 있던 pre-release 16개(2.4.1.1부터 2.3.5-34a79bb까지)는 2026-12-17에 손으로 지웠다. 태그와 `v0.1.0`은 남겼다.

## 확정 · 근거

- **정식 Release 뒤에는 pre-release를 없앤다**(사용자 결정 2026-12-17). Release 목록에 같은 빌드가 정식 Release와 pre-release로 두 번 보였다.
- **Release만 지우고 태그는 남긴다**(사용자 결정 2026-12-17, 권고안). 버전 태그의 「지우기」는 저장소 규칙 `version-tags-admin-only`가 관리자에게만 허용해 워크플로의 토큰으로는 지울 수 없다. 그 제한을 풀면 정식 태그도 워크플로가 지울 수 있게 된다. 태그가 남으면 dev 설정 화면의 링크(`/releases/tag/2.4.1.1`)가 태그의 페이지를 연다(HTTP 200으로 확인했다). 2.3.13.1부터 2.3.18.1까지는 이미 이렇게 Release만 지워져 있었다. 태그까지 지우는 안은 ADR-072 검토한 대안 7로 남겼다.
- **그 버전 이하만 지운다.** main을 앞당기기 전에 다음 버전을 올리는 PR이 dev에 들어와 있으면 그 pre-release는 아직 확인 중이다.
- **정리 단계는 배포를 실패로 보이게 하지 않는다.** 배포와 정식 Release는 이미 끝났다. 지우지 못한 것은 다음 릴리스의 실행이 그 버전 이하로 함께 지운다.
- 남는 경우(리뷰에서 확인): dev의 pre-release 잡이 정식 태그가 없음을 확인한 직후 운영의 정리가 끝나면, 그 뒤 dev 잡이 만든 pre-release 하나가 다음 릴리스까지 남는다. 위의 「다음 릴리스 때 함께 지운다」로 정리된다.
- 지운 뒤의 영향: dev 업데이트 알림의 노트는 pre-release가 없으면 그 버전의 Release를 읽는다(`releaseNotesTags`). dev 배포는 정식 태그가 있는 버전에 pre-release를 다시 만들지 않는다(ADR-072 §3).

## 검증

- 새 유닛 `tests/unit/prune_prereleases.test.js` 9건 통과. 가짜 `gh`로 목록, 여러 페이지, 숫자 비교(2.10.0과 2.9.0), 정식 Release가 없거나 pre-release나 초안일 때, 목록과 지우기의 실패, 빌드 태그가 아닌 이름과 숫자가 아닌 Release 식별자, 잘못된 인자를 본다. 비교, 초안 거르기, 식별자 검사, 실패 종료 코드를 하나씩 망가뜨리면 각각 1-2건이 실패한다.
- `tests/unit/workflows.test.js` 210건 통과(감시 목록에 새 스크립트).
- 유닛 전체 `node --test tests/unit/*.test.js`, 타입 검사 `npm run typecheck`, 문서 검사 `node --test tests/unit/docs-*.test.js`, 문장 검사 통과.
- 워크플로의 새 단계는 다음 릴리스의 운영 배포에서 처음 실행된다.

## 갱신한 문서

- `docs/decisions/072-merge-starts-deploy.md` — §3의 운영 줄과 쓰기 잡이 받는 스크립트, 검토한 대안 7
- `docs/workflow.md` — 「릴리스」의 운영 배포, 「도구와 훅」의 `prune_prereleases.sh`와 시험 목록
- `docs/topics/cache-release.md` — 「지금 동작」의 운영 배포와 dev 링크, 아직 실행해 보지 못한 것
