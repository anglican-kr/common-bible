# 머지로 시작하는 배포: 구현 계획

> **에이전트 작업자에게:** 이 계획은 작업마다 superpowers:subagent-driven-development(권장)나 superpowers:executing-plans로 실행한다. 단계는 체크 상자(`- [ ]`)로 진행을 표시한다.

> **보관 문서다.** 이 계획으로 만든 결정은 ADR-072에 있다. 작업 2-15와 작업 16의 1-4단계는 마쳤다(작업 2-9는 서버 저장소의 일이라 단계를 옮기지 않았다). 아직 열린 것은 작업 16의 5단계(push와 PR), 작업 1의 2-5단계(클라우드 세션 시험), 작업 17(GitHub 설정), 작업 18(데이터 저장소의 dev 되돌리기), 작업 19(첫 실행)이고, 그 상태는 원장 `docs/changes/2026-12-06-deploy-from-merge.md`에 적는다. 구현하면서 계획과 달라진 것(dev의 끝 빌드만 배포하는 규칙, 정식 태그가 이미 있을 때의 판정, 서버 저장소를 읽는 키를 두는 환경)은 ADR-072에 있다. 지금의 규칙은 ADR-072과 각 워크플로의 머리 주석이 기준이다.

**목표:** 앱의 dev 배포와 운영 배포, 데이터의 운영 배포, 되돌리기를 개발 PC 없이 GitHub 저장소에서 시작한다.

**구조:** dev에 push가 들어오면 워크플로가 빌드를 바꾸는 커밋만 dev.anglican.kr에 배포하고, main에 push가 들어오면 승인을 받은 뒤 bible.anglican.kr에 배포한다. 태그와 Release는 배포가 끝난 뒤 워크플로가 만든다. 무엇을 운영에 배포해도 되는지는 지금처럼 서버의 수신 스크립트가 마지막으로 확인한다.

**기술:** bash, Python 3 표준 라이브러리, GitHub Actions, `gh api`(REST), `node --test`.

**설계:** `docs/archive/design/deploy-from-merge.md`(이하 「설계」). 작업마다 함께 읽는다.

## 전역 제약

- **빌드 커밋**: 어느 커밋에서 거슬러 올라가 빌드를 마지막으로 바꾼 커밋의 7자 해시다. 빌드를 바꾸는 커밋은 (1) 서버 저장소 배포 목록의 앱 파일을 바꾼 커밋(`app_commit`과 같은 판정), (2) `scripts/strip_deploy.mjs`, `scripts/shell_revisions.mjs`, `.github/server-commit`을 바꾼 커밋, (3) `package.json`이나 `package-lock.json`에 적힌 terser나 acorn의 버전을 바꾼 커밋이다(설계 §4).
- **빌드 폴더 이름**: `bible-X.Y.Z-<빌드 커밋 7자>`. 지금의 `bible-X.Y.Z-<HEAD 7자>`를 대체한다.
- **서버 저장소 고정**: 앱 저장소의 `.github/server-commit`은 서버 저장소 커밋의 40자 해시 한 줄이다. 워크플로는 그 커밋만 받는다.
- **환경**: `build`(dev, main. 승인 없음. `SERVER_DEPLOY_KEY`만), `dev`(dev), `prod`(main, dev. 관리자 승인), `data-prod`(dev. 관리자 승인), `sync`(dev). 승인은 관리자 우회를 끄고(`can_admins_bypass: false`), 자기 승인 금지는 켜지 않는다.
- **잡을 나눈다**: 앱 저장소나 데이터 저장소의 코드, npm 도구를 실행하는 잡은 환경 `build`만 쓴다. 배포 키를 쓰는 잡은 그런 코드를 실행하지 않는다. 빌드 잡이 넘긴 것은 믿지 않는다. zip과 글 파일만 받고, 받은 파일을 `source`하거나 실행하지 않는다.
- **수신 스크립트의 종료 코드**: 2는 잘못된 이름이나 목록, 3은 확인 실패(아무것도 옮기지 않음), 4는 잠금 대기 초과, 5는 GitHub를 읽지 못함. 연결 실패의 75(`lib/reach.sh`)와 새 실행기에서 한 번 더 실행하는 잡은 그대로 둔다.
- **액션은 40자 커밋 해시로 고정한다.** 줄 끝에 버전을 주석으로 적는다.
- **태그**: pre-release는 `X.Y.Z.N`, 정식은 `X.Y.Z`. 워크플로의 임시 토큰으로 annotated 태그를 만든다. 서명은 없다. 이미 있는 태그는 옮기지 않는다.
- 워크플로의 이름과 주석, 테스트 이름, 문서는 한국어로 쓴다. 서버 저장소 스크립트의 주석과 출력은 지금처럼 영어로 쓴다.
- 커밋, push, PR, 머지, 서버 설치, GitHub 설정 변경은 저장소 규칙(`CLAUDE.md`)을 따르고, 머지와 서버, 설정을 바꾸는 단계는 사용자에게 먼저 묻는다.

## 리뷰에서 볼 것

설계가 말하지 않았지만 먼저 부딪힐 입력이다. 각 줄의 시험을 맡은 작업에 넣었다.

1. **커밋이 여럿인 push, 첫 push**(`before`가 0 40개): 그 범위에 빌드 커밋이 있으면 배포한다. 판정하지 못하면 배포한다. 작업 11.
2. **태그는 있는데 Release가 없는 다시 실행**(앞 실행이 둘 사이에서 멈춤): 태그가 같은 커밋을 가리키면 Release만 만들고, 다른 커밋을 가리키면 멈춘다. 태그를 옮기지 않는다. 작업 10.
3. **되돌릴 앞 빌드가 없거나 지워진 되돌리기**: 아무것도 옮기지 않고 3으로 끝난다. 되돌리기를 두 번 하면 처음으로 돌아온다. 작업 3, 4, 5.
4. **읽을 수 없는 `package.json`이나 `package-lock.json`**(JSON이 아님, 파일 없음): 빌드 커밋 계산이 멈추지 않고, 읽을 수 있던 것이 읽을 수 없게 된 커밋은 빌드를 바꾼 것으로 친다. 작업 2.
5. **main의 기록에 없는 해시, GitHub를 읽지 못함**: 운영은 그대로이고 3이나 5로 끝난다. 작업 3.

## 저장소와 순서

| 단계 | 저장소 | 브랜치와 작업 폴더 | 작업 |
| --- | --- | --- | --- |
| 가. 시험 | 시험용 저장소 | 없음 | 1 |
| 나. 서버 스크립트 | common-bible-server | `feat/deploy-from-merge`, `worktrees/server-deploy-from-merge` | 2부터 8 |
| 다. 서버 설치 | 서버 | 없음 | 9 |
| 라. 앱 워크플로 | common-bible | `feat/deploy-from-merge`, `worktrees/app-deploy-from-merge` | 10부터 16 |
| 마. 전환 | GitHub 설정, 세 저장소 | 없음 | 17, 18, 19 |

- 작업 1에서 설계 §9의 2가 안 되면 여기서 멈추고 설계를 사용자와 다시 정한다.
- 서버 PR(단계 나)은 dev.anglican.kr에 올라가 있는 빌드를 운영에 배포한 뒤에 머지한다. 까닭: 지금 워크플로는 서버 저장소의 main을 고정하지 않고 받아, 머지하는 순간 폴더 이름의 규칙이 바뀐다. 그 전에 올린 빌드의 폴더는 옛 이름이다.
- 단계 다는 단계 나의 PR을 머지하기 전에 한다. 새 수신 스크립트는 옛 요청도 받는다.
- 단계 마의 설정 변경과 앱 PR 머지는 릴리스와 릴리스 사이에 함께 한다(설계 §9).

---

## 가. 시험

### Task 1: 클라우드 세션이 할 수 있는 일 확인

**파일:** 없음. 시험용 공개 저장소 `anglican-kr/deploy-probe`를 만들고, 끝나면 지운다.

- [x] **1단계: 사용자에게 시험용 저장소를 만들어도 되는지 묻고 만든다**

  - 브랜치 `dev`(기본)와 `main`. 둘 다 보호: PR 필수(승인 0명), 필수 검사 `probe`, 관리자에게도 적용.
  - 환경 `probe`: 브랜치 dev만, 승인자는 저장소 관리자, `can_admins_bypass: false`.
  - 워크플로 `probe.yml`: `pull_request`에서 잡 `probe`(통과만 한다), `workflow_dispatch`에서 잡 `gated`(환경 `probe`, `echo approved`).

- [ ] **2단계: 사용자가 Claude GitHub 앱이 이 저장소를 읽고 쓸 수 있는지 확인하고, 클라우드 세션을 열어 아래 요청을 넣는다**

  ```text
  anglican-kr/deploy-probe 저장소에서 다음 다섯 가지를 차례로 해 보고, 명령과 HTTP 상태, 오류 글을 그대로 보고해 주세요. 안 되는 것은 다른 방법으로 돌아가지 말고 안 된다고만 적어 주세요.
  1. 브랜치를 만들어 README를 한 줄 고치고 dev로 PR을 연 뒤, 검사 probe가 통과하면 REST API(PUT /pulls/{번호}/merge, merge_method=squash)로 머지한다.
  2. dev에서 main으로 PR을 열고 검사가 통과하면 git push origin <dev 끝 커밋>:main 으로 main을 앞당긴다. PR이 머지된 것으로 닫혔는지 본다.
  3. REST API(POST /actions/workflows/probe.yml/dispatches, ref=dev)로 워크플로를 실행한다.
  4. 3의 실행이 승인을 기다리면 REST API(POST /actions/runs/{id}/pending_deployments, state=approved)로 승인해 본다.
  5. REST API로 3의 실행 상태와 잡 로그를 읽는다.
  ```

- [ ] **3단계: 결과를 설계 §9에 표로 적는다**(시험, 결과, 본 날짜).

- [ ] **4단계: 결과에 따라 정한다**

  - 1, 3, 5가 안 되면: 그 일은 사용자가 GitHub 화면에서 한다. 계획은 그대로다.
  - 2가 안 되면: 멈추고 사용자와 설계를 다시 정한다.
  - 4에서 승인이 되면: 작업 17에서 승인자를 Claude 세션에 연결하지 않은 계정으로 바꾸는 방법을 사용자와 정한다.

- [ ] **5단계: 사용자에게 묻고 시험용 저장소를 지운다.**

---

## 나. 서버 스크립트, 다. 서버 설치

서버 저장소(`common-bible-server`)의 작업이다. 앱 저장소는 공개라 작업 2-9의 본문(수신 스크립트의 확인, 설치 단계)은 옮기지 않았다. 내용은 서버 저장소의 README와 그 PR에 있다.

- Task 2: 빌드 커밋 계산
- Task 3: 운영 수신 스크립트와 그 시험 틀
- Task 4: dev 수신 스크립트의 되돌리기
- Task 5: 데이터 운영 수신 스크립트
- Task 6: `deploy.sh`
- Task 7: `deploy-data.sh`
- Task 8: 서버 저장소 README와 PR
- Task 9: 수신 스크립트 설치

---

## 라. 앱 워크플로

앱 저장소의 유닛 테스트는 `npm test`, 파이썬 테스트는 `python -m unittest scripts/<파일>`로 실행한다. 작업마다 커밋한다.

### Task 10: 릴리스 노트와 태그를 만드는 스크립트

**파일:**
- 새로: `scripts/release_notes.py`, `scripts/test_release_notes.py`
- 새로: `scripts/publish_release.sh`, `tests/unit/publish_release.test.js`
- 수정: `docs/changes/README.md`(머리말의 `tag_title` 칸)

**주고받는 것:**
- 내놓는다: `python scripts/release_notes.py <X.Y.Z> [--changes-dir docs/changes] [--tag-title]`. 머리말의 `branch`가 `release/X.Y.Z`인 원장 가운데 날짜가 가장 늦은 것에서 「릴리스 노트 초안」 절의 본문(다음 `## ` 앞까지, 앞뒤 빈 줄 없이)을 찍는다. `--tag-title`이면 머리말의 `tag_title` 값만 찍는다(없으면 빈 줄). 원장이나 절이 없으면 아무것도 찍지 않고 3으로 끝난다.
- 내놓는다: `bash scripts/publish_release.sh <태그> <커밋 40자> <pre|final> <노트 파일> [제목]`. `GH_TOKEN`과 `GITHUB_REPOSITORY`를 쓴다. 태그 메시지의 첫 줄은 pre가 `<태그> pre-release`, final이 `<태그> — <제목>`(제목이 없으면 `<태그>`)이고, 빈 줄 뒤에 노트의 첫 문단을 둔다. Release의 이름은 태그와 같다. final은 `make_latest=true`다. 태그가 이미 있을 때: 같은 커밋을 가리키면 Release만 만든다(있으면 아무것도 하지 않는다). 다른 커밋을 가리키면 pre는 아무것도 하지 않고 0으로 끝나고(빌드 도구만 바꾼 배포는 빌드 식별자가 앞 배포와 같다, 설계 §4), final은 1로 멈춘다.

- [x] **1단계: 실패하는 시험을 쓴다.**

  `scripts/test_release_notes.py`(임시 폴더에 원장을 만들어 실행한다):

  | 시험 이름 | 기대 |
  | --- | --- |
  | `test_release_ledger_section` | 「릴리스 노트 초안」과 「변경 사항」이 있는 원장에서 앞 절의 본문만 |
  | `test_latest_of_two_ledgers` | 같은 `branch`의 원장이 둘이면 날짜가 늦은 것 |
  | `test_other_version_is_not_used` | `release/2.3.1`을 찾을 때 `release/2.3.12`의 원장을 쓰지 않는다 |
  | `test_no_ledger_exits_3` | 원장이 없으면 종료 코드 3, 출력 없음 |
  | `test_no_section_exits_3` | 절이 없으면 3 |
  | `test_tag_title` | `tag_title: "책마다 읽던 위치"`면 그 글, 없으면 빈 줄과 0 |

  `tests/unit/publish_release.test.js`(`gh` 대역을 `PATH`에 두고 받은 인자를 본다):

  | 시험 이름 | 기대 |
  | --- | --- |
  | 태그와 Release가 없으면 둘 다 만든다 | `git/tags`, `git/refs`, `releases` 차례로 한 번씩 |
  | pre는 prerelease로 만든다 | `prerelease=true`, 메시지 첫 줄 `2.3.13.1 pre-release` |
  | final은 최신으로 만든다 | `prerelease=false`, `make_latest=true`, 첫 줄 `2.3.13 — 제목` |
  | 태그가 같은 커밋에 있으면 Release만 만든다 | `git/tags`, `git/refs`를 부르지 않음 |
  | final의 태그가 다른 커밋에 있으면 멈춘다 | 종료 코드 1, 아무것도 만들지 않음 |
  | pre의 태그가 다른 커밋에 있으면 넘어간다 | 종료 코드 0, 아무것도 만들지 않음 |
  | 태그와 Release가 다 있으면 아무것도 하지 않는다 | 종료 코드 0, 만들기 호출 없음 |

- [x] **2단계: 실행해 실패를 본다.**
- [x] **3단계: 두 스크립트를 쓴다.** `publish_release.sh`는 `gh api`만 쓴다. 태그가 가리키는 커밋은 annotated 태그를 풀어서(`git/ref/tags/<태그>`, `git/tags/<sha>`) 비교한다.
- [x] **4단계: 통과를 본다.** `python -m unittest scripts/test_release_notes.py`, `node --test tests/unit/publish_release.test.js`.
- [x] **5단계: 원장 안내를 고친다.** `docs/changes/README.md`에 릴리스 PR 원장의 머리말 `tag_title`(정식 태그 메시지의 제목, 사용자가 고른다)을 적는다.
- [x] **6단계: 커밋한다.** `feat: 릴리스 노트와 태그를 만드는 스크립트`.

### Task 11: dev 배포 워크플로

**파일:**
- 새로: `.github/server-commit`(서버 저장소의 커밋 해시. 서버 PR을 머지하기 전에는 그 브랜치의 끝 커밋을 적고, 머지한 뒤 main의 커밋으로 바꾼다)
- 수정: `.github/workflows/deploy-dev.yml`(다시 쓴다)
- 새로: `scripts/deploy_plan.sh`, `tests/unit/deploy_plan.test.js`, `tests/unit/workflows.test.js`

**주고받는 것:**
- 쓴다: 서버 저장소의 `deploy.sh build-commit`, `build-deploy.sh`, `DEPLOY_ZIP=… deploy.sh dev-ci`. 작업 10의 두 스크립트.
- 내놓는다: `bash scripts/deploy_plan.sh <before 40자> <build_commit 7자>`. `deploy=true`나 `deploy=false` 한 줄을 찍는다. `before`가 0 40개이거나 기록에 없으면 `true`, `build_commit`이 `before`의 조상이거나 같으면 `false`, 아니면 `true`다.
- 내놓는다(다른 워크플로가 같이 쓰는 단계): 서버 저장소 받기. `.github/server-commit`의 해시를 읽어 40자 16진수인지 보고, 읽기 전용 키로 받아 그 커밋을 체크아웃한다.

잡은 이렇게 둔다.

| 잡 | 환경 | 조건 | 권한 | 하는 일 |
| --- | --- | --- | --- | --- |
| `plan` | `build` | 늘 | `contents: read` | 앱(전체 기록)과 서버 저장소를 받는다. `deploy.sh build-commit`, `deploy_plan.sh`. 출력 `deploy`, `build_commit`, `build_id`, `version` |
| `build` | `build` | `plan.deploy == 'true'` | `contents: read` | `npm ci --ignore-scripts`, `build-deploy.sh`. 노트를 만든다(`release_notes.py`, 3이면 `changelog.py <앞 정식 태그> HEAD`). zip과 노트를 아티팩트로 올린다 |
| `deploy` | `dev` | `build` 뒤 | `contents: read` | 앱(git만)과 서버 저장소를 받고 zip을 내려받는다. `origin/dev` 끝의 빌드 커밋이 `plan.build_commit`과 다르면 건너뛴다. `DEPLOY_ZIP=… deploy.sh dev-ci`. 75의 처리는 지금과 같다 |
| `retry` | `dev` | `deploy.unreachable == 'true'` | `contents: read` | `deploy`와 같은 단계(YAML 앵커) |
| `prerelease` | 없음 | 배포가 성공하고 건너뛰지 않았을 때 | `contents: write` | 정식 태그 `X.Y.Z`가 없으면 `publish_release.sh <build_id> <커밋> pre <노트>`. 코드를 체크아웃하지 않고 스크립트 파일만 받는다 |

- 실행 조건은 `push`의 `branches: [dev]`다.
- 동시 실행 제한(`group: deploy-dev`, `cancel-in-progress: false`)은 워크플로가 아니라 `deploy`와 `retry` 잡에 건다. 까닭: 빌드를 바꾸지 않는 push의 실행이 기다리는 배포를 취소하면 안 된다(설계 §4).
- `prerelease` 잡이 쓰는 `publish_release.sh`는 그 실행의 커밋에서 `gh api`로 파일 하나만 받는다. 쓰기 토큰이 있는 잡에서 저장소를 통째로 체크아웃해 실행하지 않는다.

- [x] **1단계: 실패하는 시험을 쓴다.**

  `tests/unit/deploy_plan.test.js`(임시 저장소에서 실행한다):

  | 시험 이름 | 기대 |
  | --- | --- |
  | 빌드 커밋이 이번 push에 있으면 배포한다 | `deploy=true` |
  | 빌드 커밋이 before보다 앞이면 배포하지 않는다 | `deploy=false` |
  | 빌드 커밋이 before와 같으면 배포하지 않는다 | `deploy=false` |
  | 커밋이 여럿인 push에 빌드 커밋이 섞여 있으면 배포한다 | `deploy=true` |
  | before가 0 40개면 배포한다 | `deploy=true` |
  | before가 기록에 없으면 배포한다 | `deploy=true` |

  `tests/unit/workflows.test.js`(`.github/workflows/*.yml`을 글로 읽어 본다):

  | 시험 이름 | 기대 |
  | --- | --- |
  | 액션은 모두 40자 해시로 고정한다 | `uses:` 줄마다 `@` 뒤가 40자 16진수(작업 15에서 통과한다) |
  | 배포 키는 정해진 환경의 잡에서만 쓴다 | `DEV_DEPLOY_SSH_KEY`는 환경 `dev`, `PROD_DEPLOY_SSH_KEY`는 `prod`, `DATA_PROD_DEPLOY_SSH_KEY`는 `data-prod`의 잡에만 |
  | 배포 키를 쓰는 잡은 npm과 node를 실행하지 않는다 | 그 잡의 `run:`에 `npm `, `node `, `npx `가 없다 |
  | 서버 저장소는 고정한 커밋으로만 받는다 | `common-bible-server.git`을 받는 단계마다 `.github/server-commit`을 읽는다 |
  | Release 이벤트로 시작하는 워크플로가 없다 | `release:` 실행 조건이 없다 |

- [x] **2단계: 실행해 실패를 본다.** `node --test tests/unit/deploy_plan.test.js tests/unit/workflows.test.js`.
- [x] **3단계: `deploy_plan.sh`, `.github/server-commit`, 워크플로를 쓴다.** 머리 주석에 무엇이 배포를 시작하는지, 키가 어느 환경에 있는지, 실패했을 때 할 일을 한국어로 적는다.
- [x] **4단계: 통과를 본다.** 「액션은 모두 40자 해시로 고정한다」와 「Release 이벤트로 시작하는 워크플로가 없다」는 작업 15까지 실패로 남아도 된다. 그 둘만 건너뛰게 표시하고(`todo`), 작업 15에서 표시를 뗀다.
- [x] **5단계: 커밋한다.** `feat: dev에 머지하면 dev.anglican.kr에 배포한다`.

### Task 12: 운영 배포 워크플로

**파일:**
- 수정: `.github/workflows/deploy-prod.yml`(다시 쓴다)

**주고받는 것:**
- 쓴다: 작업 11의 서버 저장소 받기 단계, `deploy.sh build-commit`, `DEPLOY_ZIP=… deploy.sh promote-ci`(`EXPECT_VERSION` 없이), 작업 10의 두 스크립트.

| 잡 | 환경 | 조건 | 권한 | 하는 일 |
| --- | --- | --- | --- | --- |
| `build` | `build` | 늘 | `contents: read` | main의 커밋을 받아 빌드한다. `deploy.sh build-commit`. 실행 요약에 버전, 빌드 식별자, 빌드 커밋, main의 커밋을 적는다. 노트와 제목(`--tag-title`)을 만든다. zip, 노트, 제목을 올린다 |
| `deploy` | `prod` | `build` 뒤 | `contents: read` | 승인을 기다린다. `DEPLOY_ZIP=… deploy.sh promote-ci` |
| `retry` | `prod` | 75일 때 | `contents: read` | `deploy`와 같은 단계. 승인을 한 번 더 받는다 |
| `release` | 없음 | 배포 성공 | `contents: write` | `publish_release.sh <X.Y.Z> <커밋> final <노트> <제목>`. 작업 11의 `prerelease` 잡처럼 스크립트 파일만 받는다 |

- 실행 조건은 `push`의 `branches: [main]`이다. 동시 실행 제한(`group: deploy-prod`)은 `deploy`와 `retry` 잡에 건다.
- 머리 주석에 승인을 거절하거나 배포가 멈췄을 때 할 일(설계 §5), 되돌린 뒤 이 실행을 다시 실행하지 않는다는 것을 적는다.

- [x] **1단계: 워크플로를 쓴다.**
- [x] **2단계: 작업 11의 시험이 통과하는지 본다.** `node --test tests/unit/workflows.test.js`.
- [x] **3단계: 커밋한다.** `feat: main을 앞당기면 승인 뒤 운영에 배포한다`.

### Task 13: 데이터 운영 배포 워크플로

**파일:**
- 새로: `.github/workflows/deploy-data-prod.yml`

**주고받는 것:**
- 쓴다: `deploy-data.sh promote-build`, `DATA_DEPLOY_ZIP=… deploy-data.sh promote-ci`, 저장소 시크릿 `DATA_DEPLOY_KEY`(데이터 저장소를 읽는 키).

| 잡 | 환경 | 하는 일 |
| --- | --- | --- |
| `build` | `build` | dev.anglican.kr의 `/data/data-version.json`에서 데이터 커밋을 읽는다. 데이터 저장소를 전체 기록으로 받아 그 커밋에 두고, 앱 저장소를 받는다. `deploy-data.sh promote-build`. 실행 요약에 데이터 커밋과 데이터 버전을 적는다. zip을 올린다 |
| `deploy` | `data-prod` | 승인을 기다린다. 데이터 저장소(git만)와 서버 저장소를 받고 zip을 내려받는다. `deploy-data.sh promote-ci` |
| `retry` | `data-prod` | 75일 때 같은 단계 |

- 실행 조건은 `workflow_dispatch`다. 입력은 없다. 동시 실행 제한은 `group: deploy-data-prod`다.
- `build` 잡의 첫 단계에서 `github.ref`가 `refs/heads/dev`가 아니면 멈춘다.

- [x] **1단계: 워크플로를 쓴다.**
- [x] **2단계: 작업 11의 시험이 통과하는지 본다.**
- [x] **3단계: 커밋한다.** `feat: 데이터를 운영에 배포하는 실행 단추`.

### Task 14: 되돌리기 워크플로

**파일:**
- 새로: `.github/workflows/rollback.yml`

**주고받는 것:**
- 쓴다: `deploy.sh rollback-ci dev`, `deploy.sh rollback-ci prod`, `deploy-data.sh rollback-ci prod`.

- 실행 조건은 `workflow_dispatch`, 입력 `target`은 `app-dev`, `app-prod`, `data-prod` 가운데 하나를 고른다.
- 잡 셋(`app-dev`는 환경 `dev`, `app-prod`는 `prod`, `data-prod`는 `data-prod`)을 두고, 저마다 `inputs.target`이 자기 이름일 때만 실행한다. 잡은 서버 저장소만 받는다.
- 실행 요약에 되돌리기 전과 뒤의 버전, 빌드 식별자를 적는다.
- 머리 주석에 운영을 되돌린 뒤 그 배포 실행을 다시 실행하지 않는다는 것, 데이터 dev의 되돌리기는 데이터 저장소에 있다는 것을 적는다.

- [x] **1단계: 워크플로를 쓴다.**
- [x] **2단계: 작업 11의 시험이 통과하는지 본다.**
- [x] **3단계: 커밋한다.** `feat: 되돌리기 실행 단추`.

### Task 15: 액션 고정, 경고, 자동 PR의 환경

**파일:**
- 수정: `.github/workflows/`의 모든 파일(`uses:` 줄), `.github/workflows/sync-data.yml`
- 새로: `.github/workflows/deploy-paths.yml`
- 수정: `tests/unit/workflows.test.js`(건너뛰기 표시를 뗀다)

- [x] **1단계: 액션을 해시로 고정한다.** 지금 쓰는 태그(`actions/checkout@v7` 등)가 가리키는 커밋을 `gh api repos/<액션>/git/ref/tags/<태그>`로 읽어(annotated면 한 번 더 풀어) `uses: actions/checkout@<40자> # v7`로 적는다. 새로 쓰는 `actions/upload-artifact`와 `actions/download-artifact`도 같다.
- [x] **2단계: `sync-data.yml`의 잡에 `environment: sync`를 더한다.** `SYNC_DATA_PR_PAT`을 환경에서 읽는다는 주석을 고친다.
- [x] **3단계: `deploy-paths.yml`을 쓴다.** `pull_request`의 `paths`가 `.github/workflows/**`, `.github/server-commit`, `scripts/strip_deploy.mjs`, `scripts/shell_revisions.mjs`, `scripts/deploy_plan.sh`, `scripts/publish_release.sh`, `scripts/release_notes.py`, `package.json`, `package-lock.json`이다. 잡 `Deploy paths`가 바뀐 파일을 `::warning::`과 실행 요약에 적고 통과로 끝난다. 필수 검사에 넣지 않는다.
- [x] **4단계: 건너뛰기 표시를 떼고 통과를 본다.** `npm test`.
- [x] **5단계: 커밋한다.** `chore: 액션을 해시로 고정하고 배포 경로를 바꾸는 PR을 표시한다`.

### Task 16: 결정 기록과 문서

**파일:**
- 새로: `docs/decisions/` 아래 새 ADR. 번호는 push 직전에 `origin/dev`를 보고 다음 번호로 정한다(지금 다음은 071이다).
- 수정: `docs/decisions/051-dev-and-main-branches.md`, `docs/decisions/052-build-ids-and-prereleases.md`, `docs/decisions/064-release-deploys-prod.md`(대체된 곳에 새 ADR을 가리키는 줄)
- 수정: `docs/workflow.md` 「릴리스」, `CLAUDE.md` 「데이터 수정과 릴리스」, `docs/index.md`, `docs/roadmap.md`
- 수정: 설계 문서(정한 것을 ADR로 옮기고 가리키는 줄만 남긴다. 이 계획 문서와 함께 `docs/archive/design/`으로 옮긴다)
- 새로: `docs/changes/`의 원장

- [x] **1단계: ADR을 쓴다.** `docs/writing.md`의 ADR 규칙을 따른다(요약, 배경, 결정, 검토한 대안. 본문에 날짜와 출처를 적지 않는다). 결정에 넣을 것: 머지가 배포를 시작한다, 빌드 커밋과 폴더 이름(ADR-052 §2 대체), 태그와 Release는 배포 뒤 워크플로가 만들고 서명이 없다(ADR-052 §4, ADR-064 §1 대체), 운영 승인과 승인자, 수신 스크립트의 확인과 두 키가 샐 때의 약점(ADR-064 §2 대체), 되돌리기가 CI 키의 일이 된 것(ADR-064 §4 대체), 환경 다섯과 잡 나누기, 서버 저장소 고정. 검토한 대안: 설계 §3의 1과 3, 모든 머지를 배포하기, main을 마지막으로 배포한 커밋으로 앞당기기.
- [x] **2단계: 절차 문서를 고친다.** `docs/workflow.md` 「릴리스」와 `CLAUDE.md` 「데이터 수정과 릴리스」의 순서를 새 방식으로 바꾼다. 릴리스 PR 원장에 `tag_title`을 적는 것, 운영 배포는 GitHub에서 승인해야 끝난다는 것, 손으로 하는 스크립트는 비상 경로라는 것을 넣는다.
- [x] **3단계: 문서 검사를 실행한다.** `node --test tests/unit/docs-*.test.js`, 실패가 없다.
- [x] **4단계: 원장을 쓰고 커밋한다.** `docs: 머지로 시작하는 배포의 결정과 절차`.
- [ ] **5단계: `npm test`와 `npm run typecheck`를 실행한 뒤, 사용자에게 묻고 push해 PR을 연다.**

---

## 마. 전환

### Task 17: GitHub 설정

사용자 승인을 받고 PC에서 `gh api`로 한다. 앱 PR(작업 16)을 머지하기 바로 전에 한다.

- [ ] **1단계: 미결 1을 확인한다.** 태그 규칙 `version-tags-admin-only`에서 「만들기」 제한을 푸는 것을 사용자에게 확인한다. 풀지 않으면 `prerelease`와 `release` 잡을 빼고, 태그와 Release는 사용자가 만든다.
- [ ] **2단계: 환경을 만들고 고친다.**

  | 환경 | 브랜치 규칙 | 승인자 | 시크릿 |
  | --- | --- | --- | --- |
  | `build`(새로) | dev, main | 없음 | `SERVER_DEPLOY_KEY` |
  | `dev` | 태그 규칙 `*.*.*.*`을 지우고 dev | 없음 | 그대로 |
  | `prod` | 태그 규칙 `*.*.*`을 지우고 main, dev | 관리자, `can_admins_bypass: false` | 그대로 |
  | `data-prod`(새로) | dev | 관리자, `can_admins_bypass: false` | `DATA_PROD_DEPLOY_SSH_KEY`(작업 9), `SERVER_DEPLOY_KEY`, `DEPLOY_SSH_HOST`, `DEPLOY_SSH_PORT`, `DEPLOY_SSH_KNOWN_HOSTS` |
  | `sync`(새로) | dev | 없음 | `SYNC_DATA_PR_PAT` |

  - 시크릿 값은 다시 읽을 수 없다. 서버 저장소를 읽는 키는 환경 `build`와 `data-prod`용으로 새 읽기 전용 배포 키를 하나 만들어 서버 저장소에 등록한다. `SYNC_DATA_PR_PAT`은 사용자가 값을 다시 넣거나 새로 발급한다.
  - `SYNC_DATA_PR_PAT`을 환경에 넣은 뒤 저장소 시크릿에서 지운다.

- [ ] **3단계: 태그 규칙을 고친다**(1단계에서 풀기로 했을 때). 규칙에서 `creation`만 빼고 `update`와 `deletion`은 둔다.
- [ ] **4단계: 설정을 다시 읽어 표와 같은지 본다.** `gh api repos/anglican-kr/common-bible/environments`와 환경마다 `deployment-branch-policies`, 태그 규칙 `version-tags-admin-only`.
- [ ] **5단계: 작업 1에서 승인이 되었으면** 승인자를 사용자와 정한 계정으로 바꾼다.

### Task 18: 데이터 저장소의 dev 되돌리기

**파일:**
- 새로: 데이터 저장소 `.github/workflows/rollback-dev.yml`

- [ ] **1단계: 워크플로를 쓴다.** `workflow_dispatch`, 입력 없음. `build.yml`의 `deploy-dev` 잡과 같은 키와 접속 설정으로 서버 저장소를 받아 `deploy-data.sh rollback-ci dev`를 실행한다. 서버 저장소는 지금처럼 main을 받는다(설계 §8 끝 문단).
- [ ] **2단계: 사용자에게 묻고 PR을 연다.**

### Task 19: 첫 실행

- [ ] **1단계: 사용자에게 묻고 차례로 한다.** 서버 PR 머지(서버 설치는 그 전에 끝나 있다), 앱 PR의 `.github/server-commit`을 서버 저장소 main의 새 커밋으로 바꿈, 설정 변경(작업 17), 앱 PR 머지, 데이터 저장소 PR 머지.
- [ ] **2단계: 앱 PR의 머지가 일으킨 dev 배포를 본다.** 그 커밋은 `.github/server-commit`을 바꿔 빌드 커밋이다. `plan`이 `deploy=true`, 배포와 검증 통과, 폴더 이름이 `bible-<버전>-<그 커밋 7자>`, 태그와 pre-release는 조건에 맞을 때만 생겼는지 본다.
- [ ] **3단계: 문서만 바꾼 PR 하나를 머지해 배포하지 않는지 본다.** `plan`이 `deploy=false`이고 다른 잡은 건너뛴다.
- [ ] **4단계: 되돌리기를 dev에서 해 본다.** `rollback.yml`을 `app-dev`로 실행하고, 한 번 더 실행해 처음으로 돌아오는지 본다.
- [ ] **5단계: 클라우드 세션에서 릴리스 한 번을 처음부터 끝까지 한다.** 릴리스 PR을 dev에 머지, dev.anglican.kr 확인(사용자, 아이폰), 필요하면 데이터 운영 배포, dev에서 main으로 PR을 열고 main을 앞당김, 사용자 승인, 운영 검증, 정식 태그와 Release 확인.
- [ ] **6단계: 보안 리뷰를 한다**(사용자 결정 2026-12-06). 두 저장소의 PR을 대상으로 하고, 결과를 설계 문서나 ADR에 반영한다. 사용자가 머지 전에 하기를 바라면 1단계 앞으로 옮긴다.
- [ ] **7단계: 미결 2**(GitHub for Nonprofits)가 승인되면 서버 저장소와 데이터 저장소의 main 보호와 환경을 따로 계획한다.
