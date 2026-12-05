---
date: 2026-12-06
branch: feat/deploy-from-merge
title: "feat: 머지로 시작하는 배포"
---

## 요약

배포를 사람이 PC에서 시작하지 않고 머지가 시작하게 바꿨다(ADR-071). 빌드를 바꾸는 PR을 dev에 머지하면 CI가 dev.anglican.kr에 배포하고, main을 앞당기면 저장소 관리자가 GitHub에서 승인한 뒤 운영에 배포한다. 태그와 Release는 배포한 뒤 워크플로가 만든다. 데이터의 운영 배포와 되돌리기는 실행 단추 워크플로다. 클라우드 세션은 태그를 push하지 못하고 서버에 접속하지 못해, 세션에서 한 작업도 PC를 거쳐야 배포됐다.

- 워크플로: `deploy-dev.yml`, `deploy-prod.yml`을 다시 쓰고(검증이 실패하면 `rollback.yml`로 되돌리고 손으로 하는 서버 스크립트는 비상 경로라고 머리 주석에 적었다. `deploy-data-prod.yml`도 같다), `deploy-data-prod.yml`, `rollback.yml`, `deploy-paths.yml`을 새로 만들었다. `sync-data.yml`은 환경 `sync`에서 토큰을 읽고, 모든 액션을 커밋 해시로 고정했다.
- 스크립트: `scripts/deploy_plan.sh`(push가 새 빌드 커밋을 담는지), `scripts/release_notes.py`(원장에서 노트와 `tag_title`), `scripts/publish_release.sh`(태그와 Release). 서버 저장소 커밋을 `.github/server-commit`에 고정했다.
- `test.yml`의 「Unit tests」가 `scripts/test_*.py`도 실행한다.
- 앱 파일은 바꾸지 않았다. 사용자가 보는 변화는 없다.
- 이 PR만으로는 동작하지 않는다. GitHub 설정, 서버 설치, 첫 실행이 남았다(아래 「남은 일」).

## 확정 · 근거

- **머지가 배포를 시작하는 방식(설계 §3의 2)**: 사용자가 골랐다(2026-12-05). 머지 권한이 한 사람에게만 있고, 사용자의 권한으로 실행한 Claude 세션이 머지하면 PC가 필요 없다는 것이 까닭이다. 운영 배포에는 승인 단계를 두기로 했다.
- **빌드를 바꾸는 패키지 변경은 terser와 acorn의 버전뿐이다**: 사용자 결정(2026-12-06). `package.json`과 `package-lock.json`의 다른 변경은 배포되는 파일을 바꾸지 않는다.
- **수신 스크립트의 확인이 약해지는 점**: 사용자가 알고 이 방식을 골랐고(2026-12-06), 구현한 뒤 보안 리뷰를 하기로 했다(ADR-071 §5).
- 구현하면서 정한 것은 ADR-071에 적었다. dev의 끝 빌드만 배포하는 규칙(§1), 정식 태그가 이미 있을 때의 판정(§3의 표), 쓰기 잡이 파일 하나만 받고 태그 이름을 배포 잡에서 읽는 것(§3), 잡을 가진 키로 나누고 서버 저장소를 읽는 키를 그 저장소를 받는 환경마다 두는 것(§8), 되돌리기를 한 번만 시도하는 것(§7)이다.
- **설계 문서와 구현 계획을 `docs/archive/design/`으로 옮겼다.** 이 저장소는 공개라 서버의 계정, 호스트, 수신 스크립트의 세부와 설정을 악용하는 방법은 옮기지 않았다. 설계 §4-§8은 ADR-071을 가리키는 줄로 줄였고, 계획의 작업 2-9(서버 저장소와 서버 설치)는 제목만 남겼다. 그 내용은 서버 저장소에 있다.
- **일부러 바꾸지 않은 것**: 데이터를 dev에 올리는 CI(데이터 저장소의 `build.yml`)와 그 워크플로가 서버 저장소의 main을 받는 것, 빌드 식별자의 계산(ADR-070), 배포 뒤 검증 11종, 손으로 하는 서버 스크립트(비상 경로로 남는다).
- ADR-051 §3의 2와 5, §4의 `promote-ci` 줄, ADR-052 §2의 폴더 이름과 §4, ADR-064 §1, §2, §4와 §3의 태그 확인, ADR-061 §5의 4, ADR-070 §2의 `prerelease.sh` 부분과 §5의 폴더 이름과 Release 순서, ADR-021 §2 「해시의 길이」의 배포 순서에 「ADR-071이 대체했다(2026-12-06)」를 적었다.

## 검증

- `node --test tests/unit/*.test.js`(`npm test`): 통과. 배포 워크플로의 규칙은 `tests/unit/workflows.test.js`(86), `deploy_plan.test.js`(6), `publish_release.test.js`(12)가 본다.
- `npm run typecheck`: 통과.
- `python3 -m unittest discover -s scripts -p 'test_*.py'`: 55개 통과.
- `node --test tests/unit/docs-*.test.js`: 통과.
- 서버 저장소 브랜치(`feat/deploy-from-merge`)의 시험 8종 340개가 통과했다.
- 실제로 실행하기 전에는 확인할 수 없는 것: YAML 앵커와 동시 실행 묶음의 식을 Actions가 받아들이는지, 묶음 안에서 승인을 기다리는 잡의 동작, 배포 키로 서버 저장소를 커밋으로 받는 것, 다시 실행할 때의 아티팩트, 태그 규칙 아래에서 실행 토큰으로 태그를 만드는 것, `deploy-paths.yml` 자체.

## 남은 일

전환 단계다(구현 계획 작업 17-19, `docs/topics/cache-release.md` 「남은 일」). 이 PR을 머지하면 Release가 운영 배포를 시작하는 옛 방식이 멈추므로, 머지와 함께 릴리스와 릴리스 사이에 한다.

차례: 서버의 수신 스크립트를 먼저 설치한다. 서버 PR의 머지와 이 PR의 워크플로가 도는 것보다 앞이다. 서버 PR은 dev에 운영 배포를 기다리는 빌드가 없을 때 머지한다. 그다음 `.github/server-commit`을 서버 저장소 main의 커밋으로 바꾸는 PR을 이 저장소에 머지한다. 이 PR은 빌드 커밋이라 dev에 배포된다.

- [ ] 클라우드 세션 시험(구현 계획 작업 1의 2-5단계, `docs/pending-decisions.md` 1-7)
- [ ] 태그 규칙 `version-tags-admin-only`의 「만들기」 제한을 풀지 사용자 확인(`docs/pending-decisions.md` 1-7)
- [ ] GitHub 환경 다섯과 환경마다의 시크릿(ADR-071 §8). 환경 `dev`와 `prod`의 태그 규칙을 지우고 브랜치 규칙을 더한다. `SYNC_DATA_PR_PAT`을 환경 `sync`로 옮긴다. `DATA_DEPLOY_KEY`를 둘 곳을 정한다
- [ ] 서버 저장소 PR의 머지와 수신 스크립트의 설치
- [ ] `.github/server-commit`을 서버 저장소 main의 커밋으로 바꾼다(지금은 서버 브랜치의 커밋 `6931214`)
- [ ] 데이터 저장소의 dev 데이터 되돌리기(`rollback-dev.yml`, 구현 계획 작업 18)
- [ ] 첫 실행(구현 계획 작업 19)과 보안 리뷰

## 갱신한 문서

- `docs/decisions/071-merge-starts-deploy.md`: 새 ADR
- `docs/decisions/021-pwa-versioning-content-hash.md`, `051-dev-and-main-branches.md`, `052-build-ids-and-prereleases.md`, `061-separate-app-and-data-deploys.md`, `064-release-deploys-prod.md`, `070-build-numbers.md`(§2, §5): 대체된 절에 ADR-071을 가리키는 줄
- `docs/workflow.md`: 「릴리스」를 새 절차로 다시 썼다. 「도구와 훅」에 새 스크립트와 워크플로
- `CLAUDE.md`: 「데이터 수정과 릴리스」의 데이터 4와 앱 1-5, 되돌리기와 비상 경로
- `docs/topics/cache-release.md`: 「지금 동작」의 배포, 「결정」의 ADR-071, 「남은 일」의 전환
- `docs/architecture.md`: §8의 명령과 순서, 부록 A의 071 줄과 052, 061, 064 줄의 대체 표시
- `docs/index.md`, `docs/roadmap.md`(「지금」 5번), `docs/pending-decisions.md`(1-7, 3-27, 3-28), `README.md`, `tests/README.md`(스크립트 유닛 줄)
- `docs/archive/design/deploy-from-merge.md`, `docs/archive/design/deploy-from-merge-plan.md`: 설계 문서와 구현 계획
