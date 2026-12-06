---
pr: 830
date: 2026-12-06
branch: feat/deploy-from-merge
title: "feat: 머지로 시작하는 배포"
---

## 요약

배포를 사람이 PC에서 시작하지 않고 머지가 시작하게 바꿨다(ADR-072). 빌드를 바꾸는 PR을 dev에 머지하면 CI가 dev.anglican.kr에 배포하고, main을 앞당기면 저장소 관리자가 GitHub에서 승인한 뒤 운영에 배포한다. 태그와 Release는 배포한 뒤 워크플로가 만든다. 데이터의 운영 배포와 되돌리기는 실행 단추 워크플로다. 클라우드 세션은 태그를 push하지 못하고 서버에 접속하지 못해, 세션에서 한 작업도 PC를 거쳐야 배포됐다.

- 워크플로: `deploy-dev.yml`, `deploy-prod.yml`을 다시 쓰고(검증이 실패하면 `rollback.yml`로 되돌리고 손으로 하는 서버 스크립트는 비상 경로라고 머리 주석에 적었다. `deploy-data-prod.yml`도 같다), `deploy-data-prod.yml`, `rollback.yml`, `deploy-paths.yml`을 새로 만들었다. `sync-data.yml`은 환경 `sync`에서 토큰을 읽고, 모든 액션을 커밋 해시로 고정했다.
- 스크립트: `scripts/deploy_plan.sh`(push가 새 빌드 커밋을 담는지), `scripts/release_notes.py`(원장에서 노트와 `tag_title`), `scripts/publish_release.sh`(태그와 Release). 서버 저장소 커밋을 `.github/server-commit`에 고정했다.
- `test.yml`의 「Unit tests」가 `scripts/test_*.py`도 실행한다. 필수 검사 두 워크플로(`test.yml`, `ledger.yml`)는 저장소를 읽는 권한만 받는다.
- 앱 파일은 바꾸지 않았다. 사용자가 보는 변화는 없다.
- 이 PR만으로는 동작하지 않는다. GitHub 설정, 서버 설치, 첫 실행이 남았다(아래 「남은 일」).

## 확정 · 근거

- **머지가 배포를 시작하는 방식(설계 §3의 2)**: 사용자가 골랐다(2026-12-05). 머지 권한이 한 사람에게만 있고, 사용자의 권한으로 실행한 Claude 세션이 머지하면 PC가 필요 없다는 것이 까닭이다. 운영 배포에는 승인 단계를 두기로 했다.
- **빌드를 바꾸는 패키지 변경은 terser와 acorn의 버전뿐이다**: 사용자 결정(2026-12-06). `package.json`과 `package-lock.json`의 다른 변경은 배포되는 파일을 바꾸지 않는다.
- **수신 스크립트의 확인이 약해지는 점**: 사용자가 알고 이 방식을 골랐고(2026-12-06), 구현한 뒤 보안 리뷰를 하기로 했다(ADR-072 §5).
- **배포한 빌드의 `version.json`에 빌드 커밋의 전체 해시(`build_commit`)를 적는다**: 사용자가 받아들였다(2026-12-06). 서버가 dev에 받을 때와 운영에 배포할 때 이 값으로 확인한다(ADR-072 §2, §5). 폴더 이름과 워크플로가 주고받는 값은 7자 그대로다. 앱은 이 값을 읽지 않는다.
- 구현하면서 정한 것은 ADR-072에 적었다. dev의 끝 빌드만 배포하는 규칙(§1), 정식 태그가 이미 있을 때의 판정(§3의 표. 같은 빌드로 이미 Release했으면 승인을 요청하지 않고 배포하지 않는다), 쓰기 잡이 파일 하나만 받고 태그 이름을 배포 잡에서 읽는 것(§3), 잡을 가진 키로 나누고 서버 저장소를 읽는 키를 그 저장소를 받는 환경마다 두는 것(§8), 되돌리기를 한 번만 시도하는 것(§7)이다.
- **설계 문서와 구현 계획을 `docs/archive/design/`으로 옮겼다.** 이 저장소는 공개라 서버의 계정, 호스트, 수신 스크립트의 세부와 설정을 악용하는 방법은 옮기지 않았다. 설계 §4-§8은 ADR-072을 가리키는 줄로 줄였고, 계획의 작업 2-9(서버 저장소와 서버 설치)는 제목만 남겼다. 그 내용은 서버 저장소에 있다.
- **일부러 바꾸지 않은 것**: 데이터를 dev에 올리는 CI(데이터 저장소의 `build.yml`)와 그 워크플로가 서버 저장소의 main을 받는 것, 빌드 식별자의 계산(ADR-070), 배포 뒤 검증 11종, 손으로 하는 서버 스크립트(비상 경로로 남는다).
- ADR-051 §3의 2와 5, §4의 `promote-ci` 줄, ADR-052 §2의 폴더 이름과 §4, ADR-064 §1, §2, §4와 §3의 태그 확인, ADR-061 §5의 4, ADR-070 §2의 `prerelease.sh` 부분과 §5의 폴더 이름과 Release 순서, ADR-021 §2 「해시의 길이」의 배포 순서에 「ADR-072이 대체했다(2026-12-06)」를 적었다.

## 검증

- `node --test tests/unit/*.test.js`(`npm test`): 통과. 배포 워크플로의 규칙은 `tests/unit/workflows.test.js`(182), `deploy_plan.test.js`(6), `publish_release.test.js`(12)가 본다.
- `workflows.test.js`에 새로 넣은 규칙은 모두 워크플로를 일부러 한 번씩 고쳐 실패하는 것을 확인했다(쓰기 잡의 npm, 체크아웃, 다른 액션, `run:`의 식, 빌드 잡 출력과 대괄호 표기, 이슈 댓글과 태그 push와 다른 브랜치와 예약 실행 같은 시작 조건, `permissions`, `python3 -c`의 `-I`, 묶음 이름과 취소, 묶음 조건과 `if`, `released`, 되돌리기 보고 줄, 감시 목록).
- `npm run typecheck`: 통과.
- `python3 -m unittest discover -s scripts -p 'test_*.py'`: 56개 통과.
- `node --test tests/unit/docs-*.test.js`: 통과.
- 서버 저장소 브랜치(`feat/deploy-from-merge`)의 시험 8종 1,021개가 통과했다.
- PR을 연 뒤 코드 리뷰 두 회차와 보안 검토 한 회차를 거쳤다. 서버 저장소 PR은 코드 리뷰 세 회차와 보안 검토 다섯 회차를 거쳤다. 그 뒤 수신 스크립트의 잠금 파일 위치, 전용 계정, 빌드 커밋의 전체 해시(`build_commit`)를 더하고, 배포 뒤 검증이 `build_commit`을 비교하게 하고, 운영 수신 스크립트가 main을 스스로 읽어 확인하게 한 뒤 코드 리뷰와 보안 검토를 다시 거쳤다. `.github/server-commit`은 그 뒤의 커밋을 가리킨다.
- 실제로 실행하기 전에는 확인할 수 없는 것: YAML 앵커와 동시 실행 묶음의 식을 Actions가 받아들이는지, 묶음 안에서 승인을 기다리는 잡의 동작, 배포 키로 서버 저장소를 커밋으로 받는 것, 다시 실행할 때의 아티팩트, 태그 규칙 아래에서 실행 토큰으로 태그를 만드는 것, `deploy-paths.yml` 자체.

## 남은 일

전환 단계다(구현 계획 작업 17-19, `docs/topics/cache-release.md` 「남은 일」). 이 PR을 머지하면 Release가 운영 배포를 시작하는 옛 방식이 멈추므로, 머지와 함께 릴리스와 릴리스 사이에 한다.

차례: 서버의 수신 스크립트를 먼저 설치한다(순서와 파일은 서버 저장소 README의 「다시 설치하기」). 서버 PR의 머지와 이 PR의 워크플로가 도는 것보다 앞이다. 서버 PR은 dev에 운영 배포를 기다리는 빌드가 없을 때 머지한다. 설치와 서버 PR의 머지는 이어서 하고, 그 사이에는 앱을 배포하지 않는다(새 수신 스크립트는 `build_commit`이 없는 빌드를 받지 않는다). 그다음 이 PR 안에서 `.github/server-commit`을 서버 저장소 main의 커밋으로 바꾸고, 그 뒤에 이 PR을 머지한다(구현 계획 작업 19의 1단계). 서버 PR을 squash로 머지하면 지금 고정한 서버 브랜치의 커밋은 main에 남지 않기 때문이다. 이 PR의 머지 커밋은 빌드 커밋이라 dev에 배포된다.

- [x] `.github/server-commit`이 서버 저장소 main의 커밋인가(2026-12-06, 서버 PR을 머지한 커밋 `b0e8d5c`. 공개 저장소의 CI는 비공개 저장소를 읽지 못해 시험으로 확인할 수 없다)
- [ ] 클라우드 세션 시험(구현 계획 작업 1의 2-5단계, `docs/pending-decisions.md` 1-7)
- [ ] 태그 규칙 `version-tags-admin-only`의 「만들기」 제한을 풀지 사용자 확인(`docs/pending-decisions.md` 1-7)
- [ ] GitHub 환경 다섯과 환경마다의 시크릿(ADR-072 §8). 환경 `dev`와 `prod`의 태그 규칙을 지우고 브랜치 규칙을 더한다. `SYNC_DATA_PR_PAT`을 환경 `sync`로 옮긴다. `DATA_DEPLOY_KEY`를 둘 곳을 정한다
- [x] 서버 저장소 PR의 머지와 수신 스크립트의 설치(2026-12-06. 설치한 스크립트가 운영 링크를 옮기지 않는 요청에 예상대로 답하는 것을 확인했다)
- [ ] 데이터 저장소의 dev 데이터 되돌리기(`rollback-dev.yml`, 구현 계획 작업 18)
- [ ] 첫 실행(구현 계획 작업 19, 아래 「전환할 때 볼 것」)과 보안 리뷰

### 전환할 때 볼 것

첫 실행에서 아래가 그대로 보이는지 확인한다. 다르게 보이면 그 동작을 적은 문서(ADR-072, 워크플로의 머리 주석, `docs/workflow.md` 「릴리스」)를 고친다.

- [ ] 고정 커밋: 첫 실행의 「서버 저장소: <해시>」 줄이 서버 main의 커밋이고, 서버의 브랜치를 지운 뒤에도 그 해시로 받아진다
- [ ] 환경: 환경 다섯을 다시 읽으면 `dev`와 `prod`에는 태그 규칙 없이 브랜치 규칙만 있고, `sync`는 첫 실행이 저절로 만든 보호 없는 환경이 아니다
- [ ] 시크릿: 저장소 시크릿에 `SYNC_DATA_PR_PAT`과 배포 키가 남아 있지 않고, 데이터 저장소가 dev로 시작한 `sync-data.yml`이 환경 `sync`의 토큰으로 PR을 연다
- [ ] 승인 대기와 묶음: 승인을 기다리는 운영 실행을 둔 채 `rollback.yml`을 `app-prod`로 시작해, 되돌리기의 승인 요청이 뜨는지(그때 기다리던 배포가 취소되는지) 기다림으로 남는지 보고 ADR-072 §7과 세 머리 주석에 적는다
- [ ] 건너뛴 되돌리기 잡: `app-dev`로 시작한 실행이 `prod`와 `data-prod`의 승인 요청이나 배포 기록을 만들지 않는다
- [ ] 브랜치가 다른 실행: 토픽 브랜치에서 `app-dev`를 시작하면 단계가 돌기 전에 환경이 거절하고, main에서 `app-prod`를 시작하면 승인 뒤 첫 단계에서 멈춘다
- [ ] 첫 dev 배포: `plan`이 `deploy=true`, 폴더가 `bible-<버전>-<머지 커밋 7자>`, 검증 통과, `prerelease`가 「정식 태그가 이미 있어」로 넘어간다
- [ ] 문서만 바꾼 PR: `plan`만 돌고 통과로 끝나며, 환경 `dev`에 배포 기록이 생기지 않는다
- [ ] 겹친 머지: 앞 실행에 「늦은 실행이 배포하므로」 알림이 남고 배포 잡이 건너뛴 것으로 보이며, 뒤 실행이 배포한다
- [ ] 아티팩트: 올리기(v7)와 내려받기(v8)가 맞고, 실패한 잡만 다시 실행하면 첫 시도의 zip과 노트, `plan`과 `build`의 출력을 그대로 읽으며, 보관 기간이 승인을 미루는 기간보다 길다
- [ ] 태그 만들기: 다음 릴리스 PR의 dev 배포에서 워크플로 토큰이 `X.Y.Z.N` 태그와 pre-release를 만들고, 그 태그와 Release가 다른 워크플로를 시작하지 않으며, 워크플로 파일을 바꾼 커밋에도 태그가 생긴다. 정식 태그도 같다
- [ ] 태그 받기: 정식 태그가 있는 버전에서 운영 빌드 잡의 「정식 태그 확인」이 「아직 없습니다」를 적지 않고, dev 빌드 잡의 노트 단계가 앞 정식 태그를 찾는다
- [ ] 되돌리기: `app-dev`를 두 번 실행하면 처음으로 돌아오고, 요약의 표와 「서버 스크립트의 보고」 줄과 결과 문장이 채워진다
- [ ] 데이터의 운영 배포: 요약의 데이터 버전과 형식이 「읽지 못함」이 아니고, 배포 잡의 「배포할 데이터 커밋」 줄이 요약과 같다
- [ ] `deploy-paths.yml`: 감시 파일을 바꾼 PR에 경고와 요약이 남고 이름을 바꾼 파일도 잡히며, `test.yml`의 파이썬 단계가 실행기의 python3에서 통과한다
- [ ] 승인: 휴대폰에서 승인 요청과 요약이 읽히고 `retry`의 둘째 승인 요청이 오며, 클라우드 세션의 토큰, `SYNC_DATA_PR_PAT`, 데이터 저장소가 쓰는 토큰으로는 환경의 승인이 거절된다
- [ ] 기본 토큰 권한: 저장소 설정의 워크플로 기본 권한이 읽기다(모든 워크플로가 `permissions`를 적었지만 함께 본다)
- [ ] 연결 실패: 종료 코드 75는 일부러 만들 수 없어 처음 생겼을 때, 첫 잡이 경고와 함께 통과로 끝나고 `retry`가 돌며 태그 잡이 `retry`의 출력을 읽는지 본다
- [ ] 전체 릴리스: 클라우드 세션에서 릴리스 PR 머지부터 정식 Release까지 한 번 하고, 운영 수신 스크립트가 push 직후의 main을 GitHub에서 읽는다

## 갱신한 문서

- `docs/decisions/072-merge-starts-deploy.md`: 새 ADR
- `docs/decisions/021-pwa-versioning-content-hash.md`, `051-dev-and-main-branches.md`, `052-build-ids-and-prereleases.md`, `061-separate-app-and-data-deploys.md`, `064-release-deploys-prod.md`, `070-build-numbers.md`(§2, §5): 대체된 절에 ADR-072을 가리키는 줄
- `docs/workflow.md`: 「릴리스」를 새 절차로 다시 썼다. 「도구와 훅」에 새 스크립트와 워크플로
- `CLAUDE.md`: 「데이터 수정과 릴리스」의 데이터 4와 앱 1-5, 되돌리기와 비상 경로
- `docs/topics/cache-release.md`: 「지금 동작」의 배포와 배포한 `version.json`의 `build_commit`, 「결정」의 ADR-072, 「남은 일」의 전환과 배포 CI에서 나중에 고칠 것
- `docs/architecture.md`: §8의 명령과 순서, 부록 A의 072 줄과 052, 061, 064 줄의 대체 표시
- `docs/index.md`, `docs/roadmap.md`(「지금」 5번), `docs/pending-decisions.md`(1-7, 3-27, 3-28), `README.md`, `tests/README.md`(스크립트 유닛 줄, `workflows.test.js` 줄)
- `docs/changes/README.md`: 「릴리스 노트 초안」 절 안에는 `## ` 제목을 쓰지 않는다
- `docs/archive/design/deploy-from-merge.md`, `docs/archive/design/deploy-from-merge-plan.md`: 설계 문서와 구현 계획
