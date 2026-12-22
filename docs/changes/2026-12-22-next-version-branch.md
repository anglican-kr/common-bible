---
pr: 1017
date: 2026-12-22
branch: docs/next-version-branch
title: "chore: 다음 버전의 브랜치 release/3.0과 dev.anglican.kr의 배포 선택(ADR-089)"
---

## 요약

다음 버전(3.0)의 작업은 새 브랜치 `release/3.0`에 모으고, dev는 운영 중인 버전(2.4.x)의 유지보수에 쓴다. dev.anglican.kr에는 실행 단추로 dev나 `release/3.0`을 골라 배포한다. ADR-089를 쓰고, `CLAUDE.md`와 `docs/workflow.md`의 작업 순서, CI의 시작 조건, 원장 훅, 배포 워크플로를 여기에 맞췄다. `release/3.0`은 dev의 `1092e4f4`에서 만들고 dev와 같은 보호 규칙을 적용했다.

## 확정 · 근거

- 사용자 결정이다(2026-12-22): `release/3.0`을 만들고 이슈와 관련한 작업의 기준 브랜치로 쓰는 것, dev를 유지보수에 쓰는 것, `release/3.0`의 보호 규칙, dev.anglican.kr에 필요에 따라 두 브랜치 가운데 하나를 배포하는 것.
- 구현하며 정함
  - dev의 수정을 머지 커밋으로 `release/3.0`에 합치고, 3.0을 배포할 때 dev를 그 커밋으로 앞당긴다. squash로 합치면 다음에 합칠 때 같은 충돌이 되풀이된다.
  - `release/3.0`의 머지는 자동으로 배포하지 않는다. 확인하던 버전이 예고 없이 바뀌지 않게 하고, 배포 키를 꺼내는 브랜치를 늘리지 않으려는 것이다.
  - `release/3.0`의 버전은 처음부터 3.0.0이다. 이 PR 뒤에 그 브랜치에서 올린다. 두 빌드를 버전 줄과 pre-release 태그로 구별해야 한다.
- 필수 검사 `Change ledger`는 dev와 main으로 가는 PR에서만 실행됐다. 그대로 두면 `release/3.0`으로 가는 PR에서 검사가 실행되지 않는다. 다음 버전의 브랜치는 숫자 둘(`release/3.0`), 릴리스 PR의 브랜치는 숫자 셋(`release/2.4.3`)으로 구별한다.
- 배포 환경의 브랜치 규칙과 서버의 수신 스크립트는 바꾸지 않았다. 서버 저장소의 `deploy.sh`만 `DEV_BRANCH`를 받게 고쳤고, `.github/server-commit`을 그 커밋으로 올렸다.
- 이 PR은 dev로 연다. 세션이 읽는 `CLAUDE.md`와 훅이 dev를 체크아웃한 원래 폴더의 파일이고, 배포 워크플로도 dev의 것을 쓴다. 머지한 뒤 dev에서 `release/3.0`으로 PR을 열어 필수 검사를 통과시키고, `release/3.0`을 dev의 같은 커밋으로 앞당긴다. 그다음 `release/3.0`의 버전을 3.0.0으로 올리는 PR을 머지해야 3.0을 dev.anglican.kr에 배포할 수 있다.

## 검증

- `node --test tests/unit/*.test.js`: 3252건 가운데 2934건 통과, 실패 0, 318건 건너뜀(데이터 서브모듈을 받지 않았다). `npm run typecheck` 통과.
- 따로 띄운 에이전트가 두 저장소의 변경을 리뷰했다. 찾은 것을 고쳤다. dev의 배포 도구만 합친 머지 커밋이 빌드 커밋으로 잡히지 않아 내용이 다른 두 빌드가 같은 폴더 이름을 쓰던 것(서버 저장소), dev를 합치면서 dev의 원장을 고쳐도 원장 검사가 잡지 못하던 것, PR 훅이 `--base`를 잘못 읽던 것, 겹친 배포가 취소됐을 때의 안내다.
- CodeQL이 실행 단추의 입력값이 체크아웃할 곳을 그대로 정하는 것을 지적했다(`actions/cache-poisoning/poisonable-step` 3건). 입력은 REST로도 들어오므로, 목록의 값과 같을 때만 워크플로에 적어 둔 이름을 쓰게 고쳤다. 목록 밖의 값이면 첫 단계에서 멈춘다.
- 원장 검사의 새 시험은 워크플로의 단계를 임시 저장소에서 실행한다(`release/3.0`으로 가는 PR 여섯 경우).
- 실행 단추의 새 시험 넷: 고를 수 있는 브랜치, 모든 잡이 같은 브랜치를 보는지, dev가 아닌 브랜치에서 시작하면 멈추는지, 그사이 새 빌드가 머지되면 멈추는지. 뒤의 둘은 워크플로의 단계를 임시 저장소에서 실제로 실행한다.
- 임시 클론에서 원장 훅과 잠금 스크립트를 실행했다. dev와 `release/3.0`에 머지된 원장을 고치는 커밋은 막고, 새 원장과 릴리스 PR 브랜치에만 있는 원장은 통과시킨다.
- 서버 저장소의 시험은 그 저장소의 PR에 있다. dev를 합친 머지 커밋이 있는 브랜치에서 빌드 커밋과 빌드 번호를 계산하는 것도 본다.
- 앱의 코드를 바꾸지 않아 e2e는 돌리지 않았다. 실행 단추의 실제 배포는 머지한 뒤에 확인한다.

## 갱신한 문서

- `docs/decisions/089-next-version-branch.md`: 새 ADR
- `docs/decisions/051-dev-and-main-branches.md`, `docs/decisions/072-merge-starts-deploy.md`: ADR-089가 대체하거나 더한 범위
- `docs/decisions/070-build-numbers.md`: 머지 커밋이 있는 브랜치의 빌드 번호
- `docs/decisions/076-e2e-in-ci.md`: §2의 실행하는 때
- `docs/architecture.md`: 부록 A의 089
- `docs/topics/cache-release.md`: 두 버전이 dev.anglican.kr을 번갈아 쓰는 것
- `docs/workflow.md`: 「다음 버전의 브랜치」, CI와 훅의 기준 브랜치
- `docs/changes/README.md`, `docs/roadmap.md`: 기준 브랜치
