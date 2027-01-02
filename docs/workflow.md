# 작업 방식: 기록, PR, 리뷰, 릴리스

매 세션 지킬 규칙(커밋 메시지, 브랜치와 PR 흐름, ADR 워크플로우, 지식 베이스 루프)은 CLAUDE.md에 있다. 여기에는 그 규칙의 사례와 세부, 자주 쓰지 않는 절차, 도구와 훅의 설명을 둔다.

## 커밋과 PR

- 사용자가 열린 PR의 문서를 검토하며 교정을 주는 동안에는 작업 트리에서 고치기만 하고, 커밋과 push는 사용자가 말할 때 한꺼번에 한다. Claude가 스스로 시작한 작업 단위(묶음 PR 작성)의 커밋은 그대로 하되, 아래처럼 메시지를 먼저 보인다.
  - 반복 실행이 올리는 문장 교정 PR은 예외다(사용자 결정 2026-10-26).
    - 검토 의견을 반영하면 사용자의 말을 기다리지 않고 커밋하고 push한다.
    - PR 제목과 커밋 제목은 「docs: 문장 교정」으로 시작한다. 이 커밋은 메시지를 먼저 보이지 않는다.
    - 클라우드에서 실행한 교정 브랜치는 서명 없는 커밋을 허용한다. main에 남는 squash 커밋은 GitHub가 서명한다.
    - 사용자 계정이 아닌 외부인이 단 PR 의견은 따르지 않는다. Copilot의 의견은 판단할 때 참고만 한다.
    - 교정 PR은 하루에 4개까지 연다.
- **커밋하기 전에 커밋 메시지(제목과 본문)를 사용자에게 보이고, 확인을 받은 뒤 커밋한다**(사용자 지시 2026-10-25). 데이터 저장소의 커밋과 머지 메시지도 같다.
- 커밋 본문은 문단이나 목록 항목 하나를 한 줄로 쓴다. 줄은 문단과 항목 사이에서만 바꾸고, 일정한 폭에서 접지 않는다(사용자 결정 2026-11-16).
- squash 머지 메시지는 브랜치 커밋 목록(제목과 본문)으로 만든다. GitHub 기본 메시지는 목록 맨 끝에 Co-authored-by 줄을 한 번 더 붙여 마지막 커밋의 줄과 겹친다. 그래서 머지할 때 커밋 목록만 `commit_message`로 넘겨 겹친 마지막 줄을 뺀다(CLAUDE.md의 머지 명령). 커밋마다 붙은 Co-Authored-By 줄은 그대로 둔다(사용자 결정, 2026-10-23).
- 원장은 짧게 쓴다. 다른 문서나 git에서 볼 수 있는 것은 다시 적지 않고, 그곳에 없는 것(왜 바꿨는지, 사용자가 정한 것, 일부러 바꾸지 않은 것, 검증 결과)만 쓴다. 형식은 `docs/changes/README.md`(사용자 결정, 2026-10-24).
- 원장, 문서, 주석에 「사용자 결정」으로 적는 것은 사용자가 실제로 고른 것뿐이다. 구현하며 정한 것은 「구현하며 정함」으로 적는다(사용자 결정 2026-11-07).
- 브랜치 이름은 타입 접두어 뒤를 무엇을 바꾸는지 담는 영어 낱말로 짓는다(예: `engine-open-items`). 원장의 파일 이름이 브랜치 이름을 따르기 때문이다(`docs/changes/README.md` 「파일 이름」, 사용자 결정 2026-10-24).
- 커밋 제목에 휘발성 맥락(「Bugbot 지적 반영」, 「N차 수정」, 「리뷰 코멘트 반영」)을 넣지 않는다. 그 커밋이 무엇을 바꿨는지로 쓴다.
- 원장 커밋의 제목에도 무엇의 원장인지 쓴다. 「docs: 저장 실패 안내 원장」은 제목만으로 내용을 알 수 없다. 해소한 이슈 번호를 넣어 「docs: known-issues §15.4 해소 기록과 원장」처럼 쓰고, 원장에 적은 것을 본문에 목록으로 붙인다(사용자 교정, 2026-10-26). 머지된 원장의 사실과 다른 문장을 바로잡는 원장이면 제목에 「바로잡음」을 붙인다(「docs: 주석 툴팁 상태 표시줄 높이 고침의 원장과 known-issues §50 바로잡음」, 사용자 교정 2026-11-07).
- **커밋 메시지를 쓰기 전에 GitHub에서 관련 이슈를 찾고, 커밋 제목 끝에 `(anglican-kr/common-bible#NNN)`을 붙인다**(사용자 지시 2026-12-16). 앱과 데이터 두 저장소의 커밋 모두 같다. 이슈는 앱 저장소에 있고, 데이터 저장소에서 `#NNN`만 쓰면 그 저장소의 같은 번호로 이어지므로 저장소 이름까지 적는다. squash 머지 커밋의 제목은 PR 번호 `(#PR)`를 붙이고(CLAUDE.md의 머지 명령), 본문이 브랜치 커밋 목록이라 그 안의 제목으로 이슈 번호를 찾을 수 있다. 관련 이슈가 없으면 붙이지 않는다. 이슈를 닫는 `Closes anglican-kr/common-bible#NNN`은 본문에 따로 적는다.
- **GitHub에 쓰는 글에서 `#`으로 시작하는 이슈와 PR 번호 뒤에 조사를 붙이지 않는다**(사용자 지시 2026-12-26). `#1234 이슈의`, `#1234 PR에서`처럼 한 칸 띄고 「이슈」나 「PR」을 쓴다. 조사를 붙이면(`#1234의`) GitHub가 링크를 만들지 않는다.
- GitHub 작업은 REST(`gh api repos/...`)로 한다. GraphQL을 쓰는 `gh pr edit`가 projectCards 오류를 냈다(2026-07-06 PR #301, 사용자 지시). PR 생성 명령은 원장 훅이 검사하는 표준 절차라 그대로 쓰고, 오류가 나면 REST로 바꾼다.
- 필수 검사가 「Expected」로 멈춰 머지가 막히면, CI를 다시 돌리기 전에 PR이 기준 브랜치(dev나 `release/2.0`)와 충돌하는지 본다. 충돌이면 GitHub가 머지 ref(`refs/pull/<N>/merge`)를 만들지 못해 워크플로가 아예 돌지 않는다. `gh api repos/anglican-kr/common-bible/pulls/<N> --jq .mergeable_state`가 `dirty`이거나 head에 `github-actions` check-suite가 없으면 이 경우다. 해법은 충돌을 해결하는 것이다. 예전에는 `git rebase origin/main` 뒤 force push로 해결했는데, force push는 CLAUDE.md가 금지하므로 실행 전에 사용자에게 묻는다. squash 머지라면 `git merge origin/dev`로 해결해도 결과는 같다.
- **초안(draft) PR은 머지되지 않는다.** 머지 API가 「Pull Request is still a draft」(405)로 거절하면 그 PR은 초안이다. `gh pr ready <N>`으로 검토할 수 있는 상태로 바꾼 뒤 다시 머지한다. 문장 교정 PR이 초안으로 열린 적이 여러 번 있다(#448, #450, #453, #455). 그래서 스킬(`.claude/skills/prose-batch/SKILL.md`)에 초안이 아닌 PR로 열라고 적었다(사용자 결정 2026-10-31, #455).

## 리뷰

- **코드를 구현하면 PR을 열기 전에 항상 보안 리뷰를 한다**(사용자 지시 2027-01-01). Antigravity CLI(`agy`)의 Neon 모델을 노력 `high`로 쓴다(2027-01-02에 Carbon에서 바꿨다. Carbon은 사용량이 많다, 사용자 결정). 검토할 파일과 `git diff`를 스크래치 폴더에 복사하고 그 폴더에서 실행해 작업 폴더를 바꾸지 못하게 한다. 지적은 재현되는 것만 고치고, 결과를 원장의 「검증」에 적는다. 문서만 바꾼 PR은 하지 않는다.

  ```bash
  agy --model gemini-4-neon --effort high --mode plan --sandbox --output-format json -p "$(cat <요청문>)" > <결과>.json   # --disable-slash-commands를 함께 쓰면 읽기 전용(plan)이 적용되지 않는다
  ```

- 리뷰를 반영한 뒤 다시 볼 때는 범위를 고친 커밋으로 좁히고(예: `6af65c2..949b160`), 확실한 것만 보며, 재현되는 것만 지적으로 받는다. 고칠 것과 넘길 것의 기준, 그리고 3회차는 없다는 것을 결과를 보기 전에 정해 사용자에게 먼저 말한다.
- 리뷰는 읽기 전용 서브에이전트에게 갈래별로 맡긴다. Copilot은 2026-10-21에 크레딧이 없었고, 2026-11에는 리뷰를 낸다(#507-#512).
- Copilot에게 강도를 정해 리뷰를 요청할 때는 GraphQL `requestCopilotCodeReview`에 `reviewEffort`(`LITE`, `BALANCED`, `MAX`, `AUTO`)를 넘긴다. `gh pr edit`와 MCP 도구 `request_copilot_review`에는 강도를 정하는 값이 없다. 실행한 강도는 리뷰 본문 끝의 `Review effort`에 적힌다(2026-11-07, #512).

  ```bash
  gh api graphql -f query='mutation($id:ID!){requestCopilotCodeReview(input:{pullRequestId:$id,reviewEffort:BALANCED}){success failureReason}}' -f id="$(gh pr view <N> --json id --jq .id)"
  ```

- 외부 리뷰(Copilot 등)를 요청했다면 머지 전에 제출을 기다려 결과를 확인한다. `gh api repos/anglican-kr/<저장소>/pulls/<N>/reviews`에서 `user.login == "copilot-pull-request-reviewer[bot]"`인 것만 센다. 저장소는 미해결 리뷰 코멘트가 있으면 머지를 막으므로, 고친 뒤 코멘트마다 답글을 달고 스레드를 모두 해결됨으로 표시한다(사용자 지시 2026-08-01).

## 릴리스

- 태그는 annotated로 만들고 이름에 `v`를 붙이지 않는다(1.0.5부터). 태그 1.6.4와 1.5.12는 lightweight로 만들어져 이 규칙과 어긋난다. 정식 태그 `X.Y.Z`와 pre-release 태그 `X.Y.Z.N`은 배포한 뒤 워크플로가 만든다(ADR-072 §3). 사람은 태그를 만들지 않는다. 워크플로가 만든 태그에는 서명이 없다.
- **Release의 소스 코드 압축 파일**(GitHub가 태그의 커밋으로 만드는 zip과 tar.gz)에는 `.claude` 디렉터리를 넣지 않는다. 루트의 `.gitattributes`가 `export-ignore`를 주고, 이 파일이 들어간 뒤 만든 태그부터 적용된다. `.github`와 `CLAUDE.md`는 빌드와 배포의 기록, 저장소 규칙이라 남긴다(사용자 결정 2026-12-16).
- **dev 배포**(ADR-072 §1, §2): 빌드를 바꾸는 PR을 dev에 머지하면 CI `deploy-dev.yml`이 그 커밋을 dev.anglican.kr에 배포한다. `release/2.0`(2.4.x)은 실행 단추로 배포한다(아래 「2.4.x의 브랜치」). 진행은 `gh run list --workflow deploy-dev.yml`로 본다.
  - 빌드를 바꾸는 PR은 배포 목록의 앱 파일, `scripts/strip_deploy.mjs`, `scripts/shell_revisions.mjs`, `.github/server-commit`을 바꾸거나, `package.json`이나 `package-lock.json`에 적힌 terser나 acorn의 버전을 바꾼 PR이다. 문서만 바꾼 PR, 데이터 포인터 자동 PR, 다른 패키지만 바꾼 PR은 배포하지 않는다. 그 실행은 `plan` 잡만 돌고 끝난다.
  - 빌드 폴더의 이름은 `bible-X.Y.Z-<빌드 커밋 7자>`다. 빌드 커밋은 거슬러 올라가 빌드를 마지막으로 바꾼 커밋이다.
  - 머지가 겹치면 dev의 끝 빌드만 배포한다. 앞선 실행은 배포 잡을 건너뛰고, 실패로 보이지 않는다. 건너뛴 커밋에는 빌드 폴더와 pre-release가 없다. 가장 새 실행의 배포 잡이 취소로 보이면 그 잡을 다시 실행(Re-run)한다.
  - 정식 태그가 아직 없는 버전이면 배포한 뒤 빌드 식별자(`X.Y.Z.N`, 예: `2.3.12.3`)로 태그와 pre-release를 만든다. 빌드 번호 N은 그 버전이 된 커밋부터 센 앱 커밋의 수다(ADR-070 §1). 버전을 올린 커밋이 1이고, 문서만 바꾸거나 데이터 포인터만 옮긴 커밋은 세지 않는다. 정식 태그가 있는 버전(운영에 배포한 뒤의 시험 배포)에는 만들지 않는다.
  - 빌드 도구만 바꾼 빌드는 dev에 배포되지만 빌드 식별자가 앞 빌드와 같아 pre-release가 생기지 않는다. 같은 식별자가 다른 파일을 가리키므로, 이 빌드는 혼자 운영에 배포하지 않고 버전을 올리는 다음 릴리스와 함께 배포한다(ADR-052 §2).
  - 검증에서 실패하면 새 빌드가 올라간 채다. `rollback.yml`을 `app-dev`로 실행해 되돌린다(아래 「되돌리기」). 같은 커밋을 다시 올리려면 실패한 잡을 다시 실행한다. 다시 실행하면 그 커밋의 워크플로가 돌므로, 워크플로를 고친 내용은 그 실행에 적용되지 않는다.
  - 태그와 pre-release를 만드는 잡(`prerelease`)이 실패하면 배포는 끝났다. 원인을 고친 뒤 그 잡만 다시 실행한다.
  - 실행기가 서버나 GitHub에 연결하지 못해서만 멈추면 서버 저장소의 스크립트가 종료 코드 75로 끝나고, 같은 실행의 `retry` 잡이 새 실행기에서 한 번 더 실행한다. 원인이 실행기의 IP라서 같은 잡 안에서 다시 시도해서는 소용이 없다. 그 잡이 통과하면 다시 실행하지 않는다. 첫 잡은 경고를 남기고 통과로 끝나므로 실행 전체의 결과가 `retry` 잡의 결과다(2026-12-03).
- 릴리스 PR(`pre-release: X.Y.Z`, 사용자 결정 2026-11-28. 2.2.5부터 2.2.9까지는 `release: X.Y.Z 릴리스`, 2.2.4까지는 `chore`)의 본문에는 둘을 함께 채운다. `python scripts/changelog.py <이전 태그> HEAD`의 출력을 그대로 옮긴 「변경 사항」(앱 PR과 본문 데이터 PR을 나눈 형식)과, 그것을 일상 언어로 다듬은 릴리스 노트 초안이다(`writing.md` 「릴리스 노트」).
  - 그 원장은 머리말에 `branch: release/X.Y.Z`와 `tag_title`(정식 태그 메시지의 제목, 사용자가 고른다)을 두고 「릴리스 노트 초안」 절을 둔다. 워크플로가 `scripts/release_notes.py`로 이 원장에서 노트와 제목을 읽어 pre-release와 정식 Release를 만든다(`docs/changes/README.md`). 초안은 그대로 Release 본문이 되므로 완성형으로 쓴다. Release 본문은 나중에 GitHub에서 고칠 수 있다.
  - `changelog.py`의 이전 태그와 노트 끝의 비교 링크는 직전 정식 태그다. pre-release 태그가 아니다. dev 배포는 원장을 찾지 못하면 `changelog.py`의 출력을 노트로 쓴다.
- 배포 순서는 CLAUDE.md 「데이터 수정과 릴리스」에 있다. 배포 시점은 사용자가 정한다.
- **운영 배포**(ADR-072 §1, §3, §4): dev에서 main으로 PR을 열어 검사만 통과시키고, main을 dev의 끝 커밋으로 앞당긴다(ADR-051 §3). 이 PR은 머지 단추로 머지하지 않는다. squash 머지는 main에 새 커밋을 만들어 dev와 갈라지게 한다. 끝 커밋이 문서나 데이터 포인터 커밋이어도 빌드 커밋이 같으므로 dev에서 확인한 빌드가 운영에 나간다.
  - main을 앞당기면 CI `deploy-prod.yml`이 빌드한 뒤 환경 `prod`의 승인을 기다린다. 운영 배포는 GitHub에서 승인해야 끝난다. 승인 요청은 GitHub 알림으로 온다. 승인은 저장소의 Actions 탭에서 그 실행을 열면 실행 화면에 뜨는 승인 요청에서 하고, 알림 메일의 링크나 GitHub 모바일 앱의 알림으로 그 화면에 갈 수 있다. 승인자는 실행 요약의 빌드 식별자를 dev.anglican.kr의 설정 화면에서 확인한 것과 비교한다. 같으면 앱 파일이 같고, 다르면 dev.anglican.kr에서 다시 확인한다. 진행은 `gh run list --workflow deploy-prod.yml`로 본다.
  - 배포와 검증이 끝나면 워크플로가 main의 커밋에 정식 태그와 Release를 만들고, 그 버전 이하의 pre-release를 지운다. 태그는 남긴다(ADR-072 §3, 2026-12-17). 지우는 단계(「pre-release 정리」)는 실패해도 잡을 멈추지 않고, 남은 것은 다음 릴리스 때 함께 지운다.
  - 정식 태그가 이미 있을 때: main을 태그 뒤의 문서나 데이터 포인터 커밋으로만 앞당겼으면 그 빌드는 이미 Release했으므로 배포하지 않는다. 승인 요청이 없고 운영은 그대로이며, 실행은 알림과 함께 통과로 끝난다. 운영을 되돌린 뒤 이 빌드로 돌아가려면 `rollback.yml`을 `app-prod`로 실행한다. 이미 Release한 버전의 빌드가 바뀌었으면 빌드 잡이 승인 전에 멈춘다. 버전을 올린다(ADR-072 §3의 표).
  - 노트가 없으면(그 버전의 원장이나 「릴리스 노트 초안」 절이 없으면) 빌드 잡이 승인 전에 멈춘다. 머지한 원장은 고칠 수 없으므로, 머리말에 `branch: release/X.Y.Z`와 `tag_title`을 적고 그 절을 담은 새 원장을 dev에 머지한 뒤 main을 다시 앞당긴다. 새 push가 새 실행을 시작한다. 그 실행을 다시 실행해도 같은 커밋을 빌드해 새 원장을 보지 못한다.
    - 같은 버전의 원장이 여럿이면 머리말의 `date`가 가장 늦은 것을 쓰고, 날짜가 같으면 파일 이름이 사전순으로 뒤인 것을 쓴다. 옛 원장과 같은 날 쓰면 파일 이름이 뒤에 오게 짓는다. `2026-12-06-release-2.3.13.md` 뒤에는 `2026-12-06-release-notes-2.3.13.md`가 오고, `2026-12-06-release-2.3.13-notes.md`는 앞에 온다.
  - 승인을 기다리는 동안 main이 다시 앞당겨지면 늦은 실행이 배포한다. 먼저 시작한 실행은 승인해도 배포 잡이 멈추므로 그 요청은 거절한다. 늦은 실행의 승인 요청은 먼저 실행의 요청을 거절한 뒤에야 뜰 수 있다(아래 「되돌리기」의 승인 대기).
  - 승인을 오래 미루는 사이 빌드를 바꾸는 머지가 dev에 여럿 들어오면, 서버가 옛 빌드 폴더를 정리해 기다리던 빌드를 거절한다. 운영은 그대로다. dev.anglican.kr의 지금 빌드를 확인하고 main을 dev의 끝으로 다시 앞당겨 새 실행을 승인한다.
  - 빌드 폴더가 없다며 멈췄는데 정리된 것이 아니라 그 빌드 커밋의 dev 배포가 끝나지 않았던 것이면(그 dev 실행이 실패했거나 취소됐으면), 그 dev 실행을 다시 실행해 배포를 마친 뒤 운영 실행을 다시 실행한다.
  - 아티팩트(빌드 잡이 넘긴 zip과 노트)는 보관 기간이 지나면 지워진다. 그 뒤에는 실패한 잡만 다시 실행하면 아티팩트를 받는 단계에서 실패하므로, 실행 전체를 다시 실행한다(Re-run all jobs). dev 배포와 데이터의 운영 배포도 같다.
  - 빌드 커밋의 판정이 세지 않는 빌드 입력(실행기의 Node 버전, terser가 쓰는 다른 패키지)이 바뀌면, 운영 배포가 dev 빌드와 파일이 다르다며 멈춘다. 운영은 그대로다. 빌드를 바꾸는 PR을 dev에 머지해 새 빌드를 만들고, 확인한 뒤 main을 다시 앞당긴다.
  - 승인을 거절했거나 배포 잡이 운영을 옮기기 전에 멈췄으면 운영은 앞 빌드다. main은 뒤로 돌리지 않는다. 고친 뒤 그 실행을 다시 실행하고(승인을 다시 받는다), 원인이 저장소의 내용이면 고친 커밋을 dev에 머지하고 main을 다시 앞당긴다.
  - 검증이 실패하면 새 빌드가 운영에 올라간 채다. 로그를 보고 `rollback.yml`을 `app-prod`로 실행한다. 되돌린 뒤에는 그 배포 실행을 다시 실행하지 않는다. main과 서버의 빌드 폴더가 그대로라 되돌린 빌드를 다시 배포한다.
  - 검증까지 끝나 정식 태그와 Release가 생긴 뒤에 운영을 되돌렸으면, 태그와 Release는 그대로 둔다. 고친 것은 버전을 올려 다음 릴리스로 배포한다. 같은 버전의 다른 빌드는 빌드 잡이 승인 전에 멈춘다(ADR-072 §3의 표).
  - 태그와 Release를 만드는 잡(`release`)이 실패하면 배포는 끝났다. 원인을 고친 뒤, main을 다시 앞당기기 전에 그 잡만 다시 실행해 태그를 만든다. 태그가 없는 채 main을 앞당기면 같은 버전의 다른 빌드를 막지 못한다.
  - 연결 실패(종료 코드 75)는 dev와 같이 `retry` 잡이 새 실행기에서 한 번 더 실행하고, 같은 환경이라 승인을 한 번 더 받는다. 운영이 이미 그 빌드면 옮기지 않고 검증만 다시 한다. 그래서 검증이 응답을 받지 못해 멈춘 뒤 되돌리려면 `retry` 잡이 끝난 다음에 한다. 그 전에 되돌리면 `retry` 잡이 그 빌드를 다시 배포한다(2026-12-03).
  - 버전 태그(`*.*.*`, pre-release 태그 포함)는 저장소 규칙 `version-tags-admin-only`로 관리자만 옮기고 지운다. 만들기는 워크플로가 한다(ADR-072 §3). 규칙의 「만들기」 제한은 2026-12-06에 풀었다(규칙에는 「옮기기」와 「지우기」만 남았다).
- **데이터는 앱과 따로 배포한다**(ADR-061). 서버 저장소의 `deploy-data.sh`가 데이터 빌드를 `/var/www/data-<커밋>`에 올리고 데이터 링크만 옮긴다. 앱 릴리스는 데이터를 담지 않고, 데이터 배포는 앱 버전과 태그를 바꾸지 않는다. 릴리스 노트의 「본문 데이터」(`changelog.py`)는 앞 정식 태그 이후 앱 저장소의 데이터 포인터가 옮겨 간 범위이고, 그 사이에 데이터만 따로 운영에 나갔을 수 있다.
  - **데이터의 운영 배포**(ADR-072 §6)는 실행 단추 워크플로 `deploy-data-prod.yml`이다. GitHub의 Actions 화면에서 이 워크플로를 골라 「Run workflow」로 dev에서 시작한다. 클라우드 세션은 REST API로 시작한다(워크플로의 머리 주석). 환경 `data-prod`의 승인을 받은 뒤, 실행을 시작할 때 dev.anglican.kr이 배포하고 있던 데이터를 운영에 배포한다. 승인자는 실행 요약의 데이터 버전을 dev.anglican.kr의 설정 화면에서 확인한 것과 비교한다.
    - 승인을 기다리는 동안 데이터 저장소의 CI가 dev에 새 데이터를 올렸으면 배포하지 않고 멈춘다. 운영은 그대로다. 새 데이터를 배포하려면 워크플로를 새로 실행한다. 실패한 잡만 다시 실행하면 같은 커밋으로 다시 멈춘다.
    - 검증이 실패하면 `rollback.yml`을 `data-prod`로 실행한다. 되돌린 뒤에는 그 실행을 다시 실행하지 않는다.
  - **앱이 먼저 운영에 나가야 하는 데이터 변경**은 형식 번호를 올리는 변경이다(ADR-061 §3). 반대로 **데이터가 먼저 운영에 나가야 하는 앱 변경**도 있다. 앱이 새 데이터 파일이나 칸을 읽게 되면, 그 데이터 PR을 머지하고 운영 배포까지 마친 뒤에 main을 앞당긴다(2026-12-02, 16자리 매니페스트 `*-manifest-v2.json`, ADR-021 §2 「해시의 길이」). CI는 형식 번호만 비교하므로 형식 번호가 같은 데이터의 순서는 지켜 주지 못한다. 데이터 저장소에서 머지하면 CI가 dev.anglican.kr에만 올린다(ADR-061 §5). 새 파일은 서버 저장소의 데이터 배포 목록(`scripts/data-deploy-manifest.txt`)에도 넣는데, 목록에 있는 파일이 데이터 커밋에 없으면 데이터 빌드가 멈춘다. 그래서 서버 PR을 머지한 직후 데이터 PR을 머지하고, 그 사이에는 데이터를 배포하지 않는다.
- **되돌리기**(ADR-072 §7)는 실행 단추 워크플로 `rollback.yml`이다. dev에서 시작하고 입력 `target`으로 `app-dev`, `app-prod`, `data-prod` 가운데 고른다. 운영 둘은 승인을 받는다. dev.anglican.kr의 데이터는 데이터 저장소의 실행 단추로 되돌린다.
  - 되돌리기는 사이트를 바로 전 빌드와 맞바꾼다. 한 번 더 실행하면 떠난 빌드로 돌아간다.
  - 한 번만 시도하고 다시 실행하지 않는다. 종료 코드 75(서버에 연결하지 못함)면 아무것도 바뀌지 않았으므로 다시 시작해도 된다. 그 밖의 실패면 실행 요약과 사이트의 설정 화면으로 지금의 빌드를 확인한 뒤에 다시 시작한다.
  - 되돌리기는 같은 사이트의 배포와 한 동시 실행 묶음에서 차례로 돈다. 한쪽이 기다리던 다른 쪽을 취소할 수 있으므로, 취소된 쪽은 다른 쪽이 끝난 뒤 사이트를 보고 필요하면 다시 실행한다. 돌고 있는 배포 뒤에 선 되돌리기는 그 배포가 올린 빌드를 되돌린다(실행 요약의 표가 전과 뒤를 보인다).
  - 승인 대기: 배포나 되돌리기의 승인 요청이 뜨지 않은 채 잡이 기다리는 상태로 보이면, 같은 사이트에서 승인을 기다리는 다른 실행(앞 배포 실행, `retry` 잡의 둘째 승인, 다른 되돌리기)이 있는지 보고 그것을 먼저 거절하거나 취소한다. 답하지 않은 승인 요청은 답하거나 기한(30일)이 지날 때까지 그 사이트의 배포와 되돌리기를 막을 수 있다(ADR-072 §7).
- **비상 경로**: GitHub나 계정에 문제가 생겨 워크플로를 쓸 수 없으면 PC에서 서버 저장소의 스크립트를 실행한다. `deploy.sh dev`, `deploy.sh promote`, `deploy-data.sh promote`, `deploy.sh rollback <dev|prod>`(`prod`는 `viamedia.anglican.kr`), `deploy-data.sh rollback <dev|prod>`다. 2.4.x의 `deploy.sh bible`과 `deploy.sh rollback bible`은 비상 경로가 아니라 늘 쓰는 명령이다(아래 「2.4.x의 브랜치」). `prerelease.sh`는 GitHub Actions를 쓸 수 없어 `prerelease` 잡을 다시 실행할 수 없을 때, 워크플로가 만들지 못한 pre-release를 만드는 데만 쓴다.
  - `deploy.sh promote`는 `APP_ROOT`가 origin/main이고, dev가 가리키는 빌드 폴더가 origin/main의 빌드(같은 빌드 커밋의 폴더)일 때만 운영을 바꾼다. main의 끝이 문서 커밋이어도 된다. 그리고 `APP_ROOT`에서 빌드한 파일과 그 폴더의 파일을 비교해, 다르면 운영을 바꾸지 않는다. 빌드 폴더 이름은 CI 키로도 만들 수 있어 증명이 되지 않는다(2026-11-28).
  - 빌드는 배포 사본의 JS와 CSS에서 주석과 공백을 뺀다(ADR-001 「배포 사본의 주석과 공백」). 손으로 `deploy.sh dev`, `prod`, `promote`를 실행할 때는 `APP_ROOT`에서 `npm ci`를 먼저 실행해 둔다. 고정한 도구가 없거나 버전이 다르면 빌드가 멈춘다. 작업 폴더의 `node_modules`가 원래 폴더의 것을 가리키는 심볼릭 링크이면, 원래 폴더의 `package-lock.json`이 그 커밋과 같은지 본다(2026-12-02).

## 도구와 훅

- `scripts/`
  - `release.py`: `version.json`과 `sw-version.js`를 올리고 커밋한다. `sw.js`가 `sw-version.js`를 `importScripts`로 가져와 셸 캐시 이름을 만든다(ADR-021).
  - `changelog.py`: 릴리스 노트용 변경 목록이다. 앱 git log와 data 서브모듈의 비교를 함께 보며, `--generate-notes`를 대신한다.
  - `release_notes.py`: 릴리스 PR 원장(머리말 `branch: release/X.Y.Z`)에서 「릴리스 노트 초안」 절을 찍는다. `--tag-title`이면 머리말의 `tag_title`만 찍는다. 원장이나 절이 없으면 종료 코드 3이다. 배포 워크플로가 태그와 Release의 노트를 만들 때 쓴다(ADR-072 §3).
  - `publish_release.sh`: 태그와 Release를 만든다(`<태그> <커밋> <pre|final> <노트 파일> [제목]`). `gh api`만 쓰고, 태그가 이미 있으면 옮기지 않는다. 같은 커밋의 태그면 빠진 Release만 만든다. pre는 노트의 비교 링크 끝(`...X.Y.Z`)을 빌드 태그(`X.Y.Z.N`)로 바꾼다. 정식 태그는 운영 배포가 끝나야 생겨 그 전에는 링크가 열리지 않았다(PR #952 리뷰). 배포 워크플로의 쓰기 잡이 이 파일 하나만 받아 실행한다. `MAKE_LATEST=false`면 final도 GitHub의 「Latest」로 만들지 않는다. 2.4.x의 Release를 손으로 만들 때 쓴다(ADR-114 §5).
  - `prune_prereleases.sh`: 정식 Release를 만든 뒤 그 버전 이하의 pre-release를 지운다(`<버전 X.Y.Z>`). 이름이 빌드 태그(`X.Y.Z.N`, 옛 `X.Y.Z-<앱 커밋>`)인 것만 지우고 태그는 남긴다. 그 버전의 정식 Release가 없으면 아무것도 지우지 않고 멈춘다. 운영 배포 워크플로의 `release` 잡이 `publish_release.sh` 다음에 받아 실행한다.
  - `deploy_plan.sh`: dev에 들어온 push가 새 빌드 커밋을 담는지 보고 `deploy=true`나 `deploy=false`를 찍는다(`<before> <빌드 커밋>`). 판정할 수 없으면 `true`다.
  - 네 스크립트의 시험은 `tests/unit/publish_release.test.js`, `tests/unit/prune_prereleases.test.js`, `tests/unit/deploy_plan.test.js`, `scripts/test_release_notes.py`다. 파이썬 시험은 `python3 -m unittest discover -s scripts -p 'test_*.py'`로 실행한다.
  - `serve.py`: History API 경로를 아는 로컬 서버다. e2e는 이 서버를 8080에 띄워 돌린다.
  - `generate_splash.py`: iOS 스플래시 이미지(ADR-007)와 링크 미리보기 그림(ADR-115 §4)을 만든다.
  - `share_days.mjs`: 링크 미리보기에 쓸 날마다의 전례일 이름과 독서 목록을 만든다(`<데이터 저장소> <출력 JSON> [첫 해] [끝 해]`). 데이터 저장소의 `build.yml`이 실행한다(ADR-115 §2).
  - `lock_merged_ledgers.sh`: 머지된 원장을 로컬에서 읽기 전용으로 잠근다. `npm test` 앞과 PR 생성 뒤에 자동으로 돌고, 클론마다 다시 설정해야 한다.
  - `pr_body.sh`: 원장에서 frontmatter를 뺀 PR 본문을 만든다(pitfalls §30).
  - `docs_facts_snapshot.py`: 문서의 사실 토큰을 리비전 사이에서 견준다. 기본은 교회력 설계 문서 다섯과 보관 문서, 픽스처이고(`--diff origin/dev HEAD`), 다른 문서는 `--docs`와 `--kinds general`, 글자 그대로 옮긴 줄은 `--from`과 `--into`로 검증한다. 문서를 옮기거나 고쳐 쓴 PR의 「사실 변경 0」 증명에 쓴다.
- `tools/`: 개발자용 보조 도구다. 앱은 쓰지 않는다.
  - `booklet/`: 「전례독서」 책자 PDF와 엔진을 대조한다. pypdf로 본문을 추출하는 코드, 2027년 책자 형식의 파서, 엔진 결과를 파일로 내는 코드, 대조 보고서가 있다(README).
  - `csp/`: 릴리스 전에 주요 화면을 실제 브라우저로 돌며 콘솔의 CSP 위반을 모은다(README).
  - `perf/`: 앱을 여는 데 걸리는 시간을 잰다. 운영처럼 HTTP/2와 압축으로 연 앱을 느린 네트워크와 CPU에서 연다(README).
  - `prose/`: 문장 교정 도구다. `prose.py lint`는 문서와 코드 주석에서 기계로 찾을 수 있는 글쓰기 규칙 위반을 세고, `prose.py same-code`는 주석과 문서 말고 바뀐 코드가 없는지 본다(README). 교정할 파일의 순서와 상태는 `progress.md`에 있다.
- CI(`.github/workflows/`)
  - `test.yml`: 필수 검사 「Unit tests」. Node 24로 `npm ci` 뒤에 `node --test tests/unit/*.test.js`와 `npm run typecheck`를 돌린다(ADR-012, 013). 유닛 테스트 가운데 `strip_deploy.test.js`가 설치한 도구를 쓴다(2026-12-02). 로컬에서도 `npm test` 전에 `npm ci`가 있어야 한다. `node_modules`를 원래 폴더로 이어 둔 작업 폴더는 #771이 머지된 뒤 원래 폴더에서 `npm ci`를 한 번 실행한다. 도구가 없으면 그 시험이 실행할 명령(`cd <앱 checkout> && npm ci`)을 적고 실패한다. 같은 잡이 `scripts/test_*.py`(릴리스 스크립트의 파이썬 유닛 테스트)도 실행한다. `pull_request` 이벤트로 실행되고, dev에 머지된 커밋에서 한 번 더 실행된다.
  - `e2e.yml`: 검사 「e2e (달력)」, 「e2e (제목 표시줄과 탭 바)」. dev와 `release/X.Y`(`release/2.0`)로 가는 PR에서 앱 파일, 데이터 포인터, e2e가 바뀌면 e2e 파일 넷을 잡 둘로 실행한다(ADR-076). 필수 검사가 아니다. 이 저장소의 브랜치에서 연 PR만 실행하고, 데이터 서브모듈을 받은 단계에서 데이터 키를 지운다. 시험의 「오늘」이 한국 날짜가 되도록 시간대를 `Asia/Seoul`로 둔다. 실패하면 로그의 실패한 시험을 보고, 코드가 그대로인데 결과가 오락가락하면 그 시험을 고치거나 목록에서 뺀다.
  - `prose.yml`: 문장 검사. PR이 고친 줄만 보고 경고만 낸다. 필수 검사가 아니다(`tools/prose/README.md`).
  - `deploy-dev.yml`: dev에 빌드를 바꾸는 push가 들어오거나 실행 단추로 브랜치(`dev`, `release/2.0`)를 고르면 dev.anglican.kr에 배포하고, 정식 태그가 없는 버전이면 태그와 pre-release를 만든다(ADR-072 §1, §3). 잡은 `plan`, `build`(환경 `build`), `deploy`, `retry`(환경 `dev`), `prerelease`다. 빌드 잡만 `npm ci --ignore-scripts`로 주석 제거 도구를 받고, 배포 잡은 서버 저장소의 `deploy.sh dev-ci`만 실행한다. 키와 서버 주소는 GitHub 환경의 시크릿에 있고, dev 키는 dev 말고는 바꾸지 못한다. 무엇을 하고 실패하면 무엇을 하는지는 워크플로의 머리 주석에 있다.
    - 이 저장소는 공개라 워크플로의 실행 로그를 누구나 본다. 로그에 남기지 않을 값은 키가 아니어도 변수(`vars`)가 아니라 시크릿에 둔다. 변수는 로그에 값이 그대로 찍히고, 시크릿은 `***`로 가려진다(2026-11-29).
    - SSH로 GitHub에 접속하는 워크플로(`deploy-dev.yml`, `deploy-prod.yml`, `deploy-data-prod.yml`, `rollback.yml`, `sync-data.yml`, `engine-data.yml`)는 GitHub의 호스트 키를 `api.github.com/meta`에서 받는다. 이 요청에는 그 실행의 토큰(`github.token`)을 붙인다. 토큰 없이는 실행기 IP마다 시간당 60번이라 다른 저장소의 작업과 함께 한도가 차서 403으로 멈춘 적이 있다(2026-11-30, `2.2.11-241a395`의 dev 배포). 새 비밀값은 필요 없고, `/meta`는 권한도 필요 없다.
  - `deploy-prod.yml`: main에 push가 들어오면 환경 `prod`의 승인을 받은 뒤 운영에 배포하고, 정식 태그와 Release를 만든다(ADR-072 §1, §3, §4). 잡은 `build`(환경 `build`), `deploy`, `retry`(환경 `prod`), `release`다. 운영 키는 운영 링크만 옮기고, 서버가 GitHub에서 main을 직접 읽어 main이거나 main의 조상인 커밋의 빌드만 받는다(ADR-072 §5).
  - `deploy-data-prod.yml`: 실행 단추(`workflow_dispatch`, dev에서만)로 시작해 환경 `data-prod`의 승인을 받은 뒤 dev.anglican.kr의 데이터를 운영에 배포한다(ADR-072 §6). 데이터 저장소는 저장소 시크릿 `DATA_DEPLOY_KEY`로 받는다.
  - `rollback.yml`: 실행 단추로 사이트 하나를 바로 전 빌드로 되돌린다(ADR-072 §7). 입력 `target`은 `app-dev`, `app-prod`, `data-prod`이고, 운영 둘은 승인을 받는다. 연결 실패에도 다시 실행하지 않는다.
  - `deploy-paths.yml`: 검사 「Deploy paths」. 워크플로, `.github/server-commit`, 빌드가 실행하는 스크립트, `package.json`, `package-lock.json`, `tests/unit/workflows.test.js`를 바꾸는 PR에 경고를 남기고 통과로 끝난다. 필수 검사가 아니다(ADR-072 §8).
  - 서버 저장소는 `.github/server-commit`에 적은 커밋만 받는다(ADR-072 §9). 서버 저장소의 변경을 배포에 쓰려면 이 파일을 바꾸는 PR을 dev에 머지한다. 이 PR은 빌드를 바꾸는 PR이라 dev에 배포된다.
  - `sync-data.yml`의 토큰 `SYNC_DATA_PR_PAT`은 환경 `sync`(dev에서만 꺼낸다)에 둔다(ADR-072 §8).
  - 액션은 버전 태그 대신 40자 커밋 해시로 고정하고 줄 끝에 버전을 주석으로 적는다. 모든 워크플로는 맨 위에 `permissions`를 둔다. `tests/unit/workflows.test.js`가 고정과, 배포 키나 쓰기 토큰이 있는 잡의 규칙(npm과 node를 실행하지 않는다, 정해 둔 액션만 쓴다, dev나 main의 push와 실행 단추로만 시작한다 등, `tests/README.md`)을 본다.
  - `ledger.yml`: 필수 검사 「Change ledger」. dev, `release/X.Y`(ADR-089), main으로 가는 PR에 새 원장이 있는지 보고, 머지된 원장의 변경을 막는다. `sync/` 자동 PR은 면제한다. dev에서 main으로 가는 PR(운영 반영)은 새 원장을 요구하지 않고 머지된 원장을 고쳤는지만 본다. 원장은 작업 PR이 dev에 이미 넣었고, 데이터 자동 PR만 모아 운영에 낼 때는 새 원장이 없다.
- Claude Code 훅(`.claude/hooks/`)
  - `typecheck-js.sh`: JS를 고친 뒤 tsc를 돌린다. 여러 파일을 고치는 도중의 오류 보고는 정상이니, 끝에서 `npm run typecheck`를 다시 본다.
  - `verify-on-stop.sh`: 턴을 끝낼 때 유닛 테스트를 돌린다. JS가 바뀌지 않았으면 돌지 않는다.
  - `e2e-reminder.sh`: 턴을 끝낼 때 e2e를 알린다.
  - `pre-pr-ledger.sh`, `post-pr-ledger.sh`: PR 생성 전의 원장 게이트와, 생성 뒤 원장에 `pr: N`을 적는 일. 다른 저장소에 여는 PR(`--repo`, `-R`로 이 저장소가 아닌 곳을 가리키는 경우)은 검사하지 않는다(2026-10-24). data 저장소에는 원장이 없다.
    - 원장을 처음 쓸 때는 `pr:` 줄을 두지 않는다. 훅이 `^pr: `를 찾지 못하면 `date:` 앞에 넣는다. 값 없이 `pr:`만 두면 이 글자와 맞지 않아 줄이 둘이 된다(2026-10-31).
  - `pre-commit-ledger.sh`: 머지된 원장을 고치는 커밋을 막는다.
  - 원장 훅 셋은 훅 입력의 `cwd`(세션의 셸 위치)로 저장소를 찾는다. 작업 폴더가 세션 폴더 밖(`~/projects/worktrees/`)에 있으면 셸 위치가 명령마다 원래 폴더로 돌아가므로, 훅은 작업 폴더가 아니라 원래 폴더를 검사한다. 그래서 작업 폴더에서 PR 생성 명령을 실행하면 훅이 「main 이나 dev 에서는 PR 을 만들 수 없습니다」로 막고, 커밋 검사는 원래 폴더의 스테이지를 본다. 머지된 원장을 고친 커밋은 CI `Change ledger`가 다시 잡는다(2026-11-02, PR #462). 작업 폴더를 세션 폴더 안(`.claude/worktrees/`)에 두던 2026-10-31 전에는 셸 위치가 작업 폴더에 남아 그 폴더를 검사했다. 훅 파일 자체는 세션을 시작한 폴더의 것이 실행되므로, 훅을 고치면 그 폴더가 새 dev를 받은 뒤에 적용된다(2026-10-26. 2026-11-22까지는 main).
  - `pre-commit-ledger.sh`와 `lock_merged_ledgers.sh`는 `origin/dev`와 `origin/release/X.Y`(`release/2.0`)를 모두 기준 브랜치로 본다(ADR-089, ADR-114). `pre-pr-ledger.sh`는 명령의 `--base`가 가리킨 브랜치를, 적지 않았으면 `origin/dev`를 본다. 둘 다 없는 클론에서는 `origin/main`, 그다음 로컬 `main`을 본다(ADR-051).
- Claude Code 스킬(`.claude/skills/`)
  - `prose-batch/`: 문장 교정 반복 실행의 한 번. 열린 교정 PR의 검토 의견을 반영하거나, 진행 목록의 다음 묶음을 교정해 PR을 연다.

## 2.4.x의 브랜치

3.x의 작업은 dev에, bible.anglican.kr에 남은 2.4.x의 유지보수는 `release/2.0`에 모은다(ADR-114 §2, 사용자 결정 2026-12-26). 2.4.x의 버그나 본문을 고칠 때만 `origin/release/2.0`에서 작업 폴더를 만들고 PR을 `release/2.0`으로 연다(`gh pr create --base release/2.0`). 그 밖의 순서는 CLAUDE.md 「작업 표준 흐름」과 같다.

- **2.4.x를 dev.anglican.kr에서 확인하기**(ADR-089 §5): 사용자에게 묻고 아래 명령을 실행한다. 워크플로는 dev에서 시작하고(`ref=dev`), 배포할 브랜치는 입력으로 고른다. GitHub의 Actions 화면에서는 「Deploy dev」의 「Run workflow」를 누르고 브랜치를 고른다. 빌드 식별자(`2.4.x.N`)의 pre-release가 생긴다. pre-release는 GitHub의 「Latest」가 되지 않는다.

```bash
gh api -X POST repos/anglican-kr/common-bible/actions/workflows/deploy-dev.yml/dispatches -f ref=dev -f 'inputs[branch]=release/2.0'
```

- **dev로 돌아오기**: 같은 명령을 `inputs[branch]=dev`로 실행한다. 빌드를 바꾸는 PR이 dev에 머지되어도 돌아온다.
- **지금 올라가 있는 버전**은 버전 줄(3.x는 프로필 메뉴 맨 아래, ADR-092 §4. 2.4.x는 설정 화면)이나 `https://dev.anglican.kr/version.json`의 `version`으로 안다.
- 실행하는 동안 그 브랜치에 새 빌드가 머지되면 배포하지 않고 멈춘다. 다시 실행한다.
- **bible.anglican.kr에 배포하기**(ADR-114 §3): CI는 2.4.x를 운영에 배포하지 않는다. 버전을 올리는 릴리스 PR(`pre-release: 2.4.x`, 원장 머리말 `branch: release/2.4.x`)을 `release/2.0`에 머지하고, dev.anglican.kr에서 확인한 뒤, PC에서 서버 저장소의 `deploy.sh bible`로 배포한다(서버 저장소 README). 되돌리기는 `deploy.sh rollback bible`이다. 운영의 승인 단계가 없으므로 배포하기 전에 사용자에게 묻는다.
- **정식 태그와 Release**(ADR-114 §5): 배포가 끝나면 손으로 만든다. 앱의 버전 줄과 업데이트 알림이 그 Release를 연다. `MAKE_LATEST=false`를 주어 3.x의 Release를 「Latest」로 남긴다. 노트와 태그 제목은 운영 배포 워크플로처럼 릴리스 PR 원장에서 읽으므로 `origin/release/2.0`을 받은 작업 폴더에서 실행한다. 스크립트(`publish_release.sh`, `prune_prereleases.sh`)는 dev의 것을 쓴다. `release/2.0`의 `publish_release.sh`는 `MAKE_LATEST`를 몰라, 그대로 실행하면 2.4.x가 「Latest」가 된다. 끝나면 「Latest」가 3.x인지 보고, 그 버전 이하의 pre-release(`2.4.x.N`)를 지운다.

```bash
version=2.4.x    # 배포한 버전
commit=          # bible.anglican.kr에 배포한 커밋(40자)
git fetch origin
tmp=$(mktemp -d)
git show origin/dev:scripts/publish_release.sh > "$tmp/publish_release.sh"
git show origin/dev:scripts/prune_prereleases.sh > "$tmp/prune_prereleases.sh"
# 원장이나 tag_title이 없거나(종료 코드 3) 커밋이 40자가 아니면 아무것도 만들지 않는다. 태그는 만든 뒤 관리자만 지울 수 있다
if [[ $commit =~ ^[0-9a-f]{40}$ ]] \
  && python3 scripts/release_notes.py "$version" > "$tmp/notes.md" \
  && title=$(python3 scripts/release_notes.py "$version" --tag-title); then
  GITHUB_REPOSITORY=anglican-kr/common-bible GH_TOKEN="$(gh auth token)" MAKE_LATEST=false \
    bash "$tmp/publish_release.sh" "$version" "$commit" final "$tmp/notes.md" "$title" \
  && gh api repos/anglican-kr/common-bible/releases/latest --jq .tag_name \
  && GITHUB_REPOSITORY=anglican-kr/common-bible GH_TOKEN="$(gh auth token)" bash "$tmp/prune_prereleases.sh" "$version"
else
  echo "커밋, 원장, tag_title 가운데 빠진 것이 있어 멈췄습니다"
fi
```

- **데이터 포인터**: 데이터 포인터를 올리는 자동 PR(`sync-data.yml`)은 dev로만 간다. `release/2.0`의 포인터는 2.4.x를 고칠 때 필요하면 손으로 올린다. 운영 데이터는 두 사이트가 함께 쓰고, 데이터 저장소의 호환 검사가 `release/2.0`으로도 돈다(ADR-114 §4).
- **`release/2.0`의 수정을 dev에 합치기**: 3.x에도 필요한 수정이면 머지 커밋으로 합친다. squash하면 git이 그 커밋을 합친 것으로 알지 못해, 다음에 합칠 때 같은 충돌이 되풀이된다. 이 PR은 GitHub의 머지 단추로 머지하지 않는다. 버전 파일(`version.json`, `sw-version.js`)은 dev의 것을 쓴다.

```bash
git fetch origin
git worktree add ~/projects/worktrees/merge-2.0 -b chore/merge-2.0-<버전> origin/dev
cd ~/projects/worktrees/merge-2.0
git merge --no-ff origin/release/2.0   # 충돌은 여기서 푼다
# 원장(어디서 충돌했고 어떻게 풀었는지)을 쓰고 커밋한 뒤, PR을 dev로 연다
# 검사가 통과하고 사용자가 확인하면 그 PR의 끝 커밋으로 앞당긴다. GitHub가 PR을 머지된 것으로 닫는다
git push origin <PR의 끝 커밋>:dev
```

- **앞당기기가 거절되면** 그사이 dev에 다른 PR이 머지된 것이다. 이 브랜치에 `origin/dev`를 합치고 검사를 다시 통과시킨 뒤 앞당긴다. force push는 쓰지 않는다.
- 전환하기 전(2026-12-22부터 전환하는 날까지)에는 3.0의 작업을 `release/3.0`에 모으고 dev의 수정을 `release/3.0`에 합쳤다(ADR-089 §3). 전환의 순서는 서버 저장소의 설계(`common-bible-server/docs/design/viamedia-release.md`)에 있다.

## 작업 중 함정

- **원장 게이트 훅**은 Bash 명령 문자열 어디에든 PR 생성 명령 이름이 있으면 막는다. heredoc으로 쓰는 커밋 메시지 본문도 마찬가지다. 그 낱말이 든 글은 Write나 Edit로 쓴다. 같은 명령 안에서 원장을 커밋하고 PR을 만들면, 훅이 커밋 전에 검사하므로 막힌다. 둘을 나눠 실행한다. `gh api …/pulls` POST는 막지 않는다.
- **서버 끄기**: `pkill -f "python3 scripts/serve.py 8080"`은 자기 셸까지 끈다. `kill $(pgrep -f "^python3 scripts/serve.py 8080$")`를 쓴다. WSL에서 닫힌 포트에 `curl`을 보내면 멈추므로 `curl -m 3`을 쓴다.
- **e2e가 도는 동안 작업 트리에 쓰지 않는다.** 서버가 디스크의 파일을 그대로 내준다.
- **e2e는 수정한 코드와 관련된 파일만 돌린다**(사용자 결정 2026-11-07). 전체는 459건에 13분 20초가 걸려 매번 돌리면 시간만 쓴다. 바꾼 줄을 지나는 파일을 `grep`으로 고른다(검색어, 화면 이름, 바꾼 함수가 그려 주는 요소의 선택자). 파일 안에서 한 건만 고를 때는 `파일::시험이름`으로 쓴다. 고른 파일과 고른 까닭, 통과 건수를 원장 「검증」에 적는다. 전체를 돌리라는 말이 없으면 돌리지 않는다.
- **WebKit(Safari의 엔진)에서 재기**: Playwright가 WebKit을 내려받는 주소는 클라우드 세션에서 막혀 있다. Ubuntu 24.04 컨테이너에서는 apt로 WebKitGTK(`gir1.2-webkit2-4.1`, `xvfb`)를 설치하고, 시스템의 Python 3.12(`/usr/bin/python3.12`, `gi` 모듈)로 `xvfb-run` 아래에서 페이지를 열어 잰다. 스크립트는 `WebKit2.WebView.call_async_javascript_function`으로 실행한다. 앱의 CSP가 끼워 넣은 `<style>`을 막으므로 시험용 스타일은 요소의 `style`로 준다. 아이폰의 Safari와 버전이 달라 결과가 다를 수 있다(2026-11-24, WebKitGTK 2.52에서 ◯가 넘어가지 않았다).
- **e2e에서 비동기 조건을 기다릴 때**: `page.wait_for_function`에 `async` 함수를 주면 기다리지 않고 바로 지나간다. 함수가 돌려준 Promise 자체를 참으로 보기 때문이다. 캐시나 IndexedDB처럼 비동기로 읽는 값은 `conftest.py`의 `wait_until_async`로 기다린다(2026-12-30, 이렇게 지나가던 시험 둘을 고쳤다).
- **e2e에서 화면의 모든 애니메이션을 멈출 때**: `document.getAnimations()`에는 스크롤 위치로 움직이는 애니메이션(홈의 읽던 위치의 페이드, `animation-timeline`)도 들어 있다. 이것의 `currentTime`에 밀리초를 넣으면 예외가 난다. `a.timeline === document.timeline`인 것만 다룬다(2027-01-02, #1390).
- **`frozen_today`를 쓰는 e2e**: Playwright의 고정 시계는 `performance`도 바꿔 `performance.getEntriesByType("resource")`가 비어 있다. 요청 기록을 읽는 동작(첫 방문에 받은 파일을 캐시에 두기, ADR-067 §4)은 시계를 고정하지 않은 시험에서 본다(2026-12-30).
- **스스로 스크롤하는 화면을 Playwright로 찍을 때**: `page.screenshot(clip=…)`은 Chromium에서 요청 두 번으로 찍는다. 먼저 스크롤 위치를 읽고(`Page.getLayoutMetrics`), 다음 요청에서 그 위치를 더한 문서 좌표로 찍는다(`Page.captureScreenshot`). 두 요청 사이에 스크롤이 바뀌면 실제 화면에는 없는 그림이 찍힌다. 상단 바 자리가 비거나 상단 바가 아래로 밀린 그림이다. 캘린더가 오늘 줄로 스크롤하는 동안 찍은 그림이 그랬다(#1219 이슈, Playwright 1.60.0과 Chromium 148에서 확인, 2026-12-27). 화면이 정말 그렇게 그려지는지는 화면 안에서 프레임마다 기록해 보거나(`requestAnimationFrame` 안에서 `getBoundingClientRect`와 `elementsFromPoint`로 본다), CDP `Page.captureScreenshot`을 `clip` 없이 불러 화면 전체를 한 번에 찍은 뒤 잘라 본다. Playwright의 버전이 바뀌면 찍는 방식도 달라질 수 있다.
- **섞인 변경을 항목별로 커밋할 때**는 최종 파일에서 뒤 항목의 변경을 뺀 중간 상태의 파일을 `git add`하고, 다시 최종 파일로 되돌린다.
- **유닛 하네스**: 뷰와 엔진 테스트는 마커 블록(`// ── BEGIN X ──`)을 vm 하나에 차례로 불러온다. 블록 최상위의 `const` 이름이 겹치면 재선언 오류로 불러오기가 실패한다.
- **문서 현행화**는 읽기 전용 에이전트에게 문서 구간별로 나눠 대조시키면 빠르다. 받은 주장은 다시 확인한 뒤 반영한다.
- **작업 폴더(git worktree)**: 작업은 늘 작업 폴더에서 하고, 작업 폴더는 `~/projects/worktrees/<이름>`에 만든다(사용자 결정 2026-10-31, 순서는 CLAUDE.md 「작업 표준 흐름」). 같은 폴더에서 다른 세션이 브랜치를 바꾸면, 커밋하지 않은 변경이 그 브랜치로 따라가 섞인다(2026-10-26). 2026-10-31 전에는 작업 폴더를 `.claude/worktrees/<이름>`에 만들었다.
  - **데이터 서브모듈**: 원래 폴더(`~/projects/common-bible`)의 것을 참조해 받는다(`git -c protocol.file.allow=always submodule update --init --reference ~/projects/common-bible/.git/modules/data data`). 받지 않으면 실데이터 유닛 테스트는 건너뛰고(CI와 같다), e2e는 장 본문을 불러오지 못한다.
  - **`git submodule update data`**: `data/`를 앱 커밋에 기록된 데이터 커밋으로 맞추는 명령이다. 최신 데이터를 받는 명령이 아니다. 사용자는 원래 폴더에서 `git pull` 뒤 `git status`에 `data`가 변경으로 보일 때 실행한다(`git pull --recurse-submodules`면 따로 실행하지 않아도 된다). 작업 폴더에서는 실행하지 않는다. 새 데이터로 시험하려고 `data/`를 옮겨 둔 동안 실행하면 옛 커밋으로 되돌아가 실데이터 시험이 실패한다(2026-11-07).
  - **e2e 서버**: 8080에서는 원래 폴더의 서버가 실행 중일 수 있다(`readlink /proc/<pid>/cwd`로 어느 폴더의 서버인지 본다). 작업 폴더의 서버는 다른 포트에 pyenv의 Python 3.14로 띄운다(`~/.pyenv/versions/3.14.6/bin/python scripts/serve.py 8091`). 시스템 `python3`(3.13)은 255자가 넘는 경로에서 `Path.exists()`가 예외를 내서, 긴 주소를 여는 e2e가 실패한다.
  - **e2e 사본**: e2e 테스트는 파일마다 주소 `localhost:8080`을 적어 두었다. 그래서 `tests/e2e`를 임시 폴더에 복사하고 포트만 바꿔 돌린다(`sed -i 's/localhost:8080/localhost:8091/' <임시>/x/e2e/*.py`). 반절 표(`half-verses.json`)를 읽는 `test_lectionary_view.py`는 테스트 파일에서 두 단계 위 폴더의 `data/`를 읽는다. 그래서 그 자리에 작업 폴더의 `data`로 가는 링크를 둔다(`<임시>/x/e2e/`에 복사했으면 `<임시>/data`). `test_reading_progress.py`는 `data/books.json`을 pytest를 실행한 폴더에서 읽으므로, 실행한 폴더에도 그 링크가 있어야 한다(`<임시>`에서 `pytest x/e2e/…`로 실행하면 한 링크로 둘 다 된다, 2026-12-16). e2e는 구글 애널리틱스로 요청을 보내지 않는다. `conftest.py`가 막는다(2026-11-24, known-issues §61). `tests/e2e/test_analytics_guard.py`가 없는 브랜치는 그 변경이 들어오기 전에 딴 것이다. `dev`를 합친 뒤에 돌린다. 그대로 돌리면 `localhost`의 방문이 실제 통계에 섞인다.
  - **PR 열기**: 작업 폴더에서는 원장 훅이 PR 생성 명령을 막는다(위 「Claude Code 훅」). 훅이 보는 조건을 작업 폴더에서 직접 확인한다. 원장을 커밋했는지, 기준 브랜치에 없는 새 파일인지, `title:`과 「요약」이 있는지, 코드가 바뀐 PR이면 「갱신한 문서」에 항목이 있는지다. 그다음 REST로 연다(`gh api -X POST repos/anglican-kr/common-bible/pulls -f title=… -f head=<브랜치> -f base=<dev나 release/2.0> -F body=@<본문 파일>`). 본문 파일은 `bash scripts/pr_body.sh <원장>`의 출력에 Claude Code 표시 줄을 붙여 만든다. 훅이 하던 대로 원장의 `date:` 줄 위에 `pr: N`을 직접 적고 커밋해 push한다(2026-11-02, PR #462).
- **앱 PR이 데이터 포인터를 되돌리지 않게 한다**(2026-11-29, #687). 작업 폴더의 `data/`가 기록된 커밋보다 옛것인 채 `git add -A`나 `git commit -a`를 하면 그 옛 커밋이 포인터로 기록되고, squash가 그사이 자동 PR이 올린 포인터를 되돌린다. #687이 #688의 `e123d73`을 `82c056b`로 되돌렸다. PR을 열기 전에 `git diff origin/<기준 브랜치>...HEAD --stat -- data`가 비었는지 본다. 포인터를 일부러 올리는 PR만 여기에 무언가 나온다.
- **쌓은 브랜치의 squash 메시지**: 아직 머지하지 않은 PR의 브랜치 위에서 새 브랜치를 시작했는데 앞 PR이 squash로 머지되면, 앞 PR의 원래 커밋은 dev의 조상이 아니다. 그래서 CLAUDE.md 「작업 표준 흐름」의 `git log --no-merges origin/dev..<브랜치>`가 앞 PR의 커밋까지 모은다. 이때는 앞 PR 브랜치의 마지막 커밋부터 이 브랜치의 줄기만 모은다(`git log --reverse --first-parent --no-merges --format='* %s%n%n%b' <앞 PR의 마지막 커밋>..<브랜치> | cat -s`). `--first-parent`를 빼면 dev를 합친 커밋을 거쳐 들어온 다른 PR의 커밋까지 모인다(2026-11-08, PR #524. 그때는 main).
- **data 저장소** 작업은 별도 클론(`~/projects/common-bible-data`)에서 한다. 앱의 `data/` 서브모듈 안에서 커밋하지 않는다. 그 저장소에는 원장이 없고 main이 보호되지 않는다. 서브모듈 운영은 README 「git 서브모듈 운영」.
- **data 저장소의 파이프라인 코드(`src/**`)를 바꾼 PR은 다시 만든 산출물과 `bible-manifest.json`도 올린다**(2026-11-07, data#61). 그 저장소의 `pipeline.yml`이 PR에서 파이프라인을 돌려 커밋된 산출물(`bible/`, `search-*.json` 등)과 비교하고, 이어서 `gen_manifests.py --check`로 매니페스트의 해시를 비교한다. 산출물만 올리면 매니페스트가 이어서 걸린다. 바꾼 단계를 돌리고(`python src/search_indexer.py`) `python scripts/gen_manifests.py`를 돌려 둘 다 커밋한다. 입력(`source/*.md`)만 고친 PR은 머지 뒤 CI가 채우므로 drift가 빨개도 정상이다(data 저장소 README 「자동 빌드」).
- **앱 `sync-data.yml`의 실패**는 대개 설계서의 사실 블록 대조 때문이다. 데이터가 문서의 실측치를 바꾸면 실패한다(2026-10-12, 10-13, 10-15).
- **데이터 PR이 `lectionary/`에 파일을 더하거나 표기 형식을 바꾸면, 머지하기 전에 앱 유닛 전체를 그 데이터로 돌린다**(2026-11-11, data#72). 앱의 실데이터 시험은 `data/lectionary/`의 JSON을 모두 읽는데, 2026-11-29부터는 데이터 저장소의 `compat.yml`이 PR에서 앱 dev와 main의 실데이터 유닛(`*.data.test.js`, `sw.test.js`)을 돌린다(ADR-061 §4). 문서의 실측치 대조(`docs-data-consistency.test.js`)는 거기에 없어 앱 `sync-data.yml`에서 처음 돈다. 성무일과 파일이 머지된 뒤에야 `sync-data.yml`이 실패해 앱의 데이터 포인터가 멈췄다. 앱 작업 폴더에서 `git -C data fetch origin <브랜치>`와 `git -C data checkout --detach <SHA>`로 포인터를 잠시 그 브랜치에 맞추고 `node --test tests/unit/*.test.js`를 돌린 뒤, 포인터를 원래대로 되돌린다(커밋에 넣지 않는다).
- **데이터 저장소의 `build.yml`을 고치는 PR**은 머지만으로 빌드가 실행된다. 그 워크플로의 `paths`에 자기 파일이 있기 때문이다. 손으로 다시 실행하면 동기화도 두 번 실행된다(2026-10-26, #439와 #440). 겹쳐 실행되어도 `sync-data.yml`의 동시 실행 제한과 같은 포인터 PR 확인이 자동 PR을 하나로 줄인다.
- **배포 목록**: 새 데이터 디렉터리나 `data/` 바로 아래의 새 파일을 만들면 server 저장소의 `scripts/data-deploy-manifest.txt`에 더한다(2026-11-29부터. 그전에는 앱의 `deploy-manifest.txt`였다, ADR-061). 목록에 없는 파일은 빌드가 조용히 빼고 성공한다(server#1). 크기 목록 `bible-sizes.json`도 목록에 없어 함께 더했다(2026-11-18).

## 함정

### pitfalls §17 — 기록의 원본을 저장소 밖에 두지 말 것 (작업 방식 교정, 2026-09-20)

`docs/worklog.md`는 main 직접 커밋 시절의 서사 기록이었는데, 2026-05-29 브랜치 보호(PR 필수) 이후 그 역할이 PR 본문으로 옮겨 가면서 4개월간 갱신되지 않았다. 그 사이 PR 본문 175건은 GitHub에만 있어 로컬에서 흐름을 볼 수 없었고, rebase 머지는 본문을 git에 남기지도 않는다.

**사례:**
- `docs/changes/2026-09-20-knowledge-base-loop.md`에서 사용자가 교정했다. 「PR 에 기록하는 게 아니라 로컬에서 해결 가능하면 좋겠다」. worklog를 폐기하고 `docs/changes/` 변경 원장(변경 하나에 파일 하나)을 도입했으며, PR 본문은 `--body-file`로 원장에서 만든다.

**규칙:**
- 서사, 근거, 검증의 원본은 저장소 안 파일이고, PR 본문과 릴리스 노트는 거기서 파생한다. 반대 방향은 두지 않는다.
- 기록 습관이 무너지면 "더 열심히 쓰자"가 아니라 역할이 어디로 옮겨 갔는지 먼저 본다. 같은 내용을 두 곳에 쓰게 하는 훅은 소음이 된다(`doc-reminder.sh` 제거 사유).
- 강제는 `Stop` 훅이 돌 때마다 하지 않고, PR을 만들 때 1회(`pre-pr-ledger.sh`)과 CI(`Change ledger`)에서 한다.

**뒤늦게 들여온 사본 삭제 (사용자 결정, 2026-10-22):** #331은 이 규칙을 세우면서 옛 PR 본문 308개와 worklog 블록 32개를 `docs/changes/`에 뒤늦게 옮겨 들였다. 2026-10-22에 사용자가 이 사본 340개를 지우기로 했다. 이 파일들에만 있는 정보는 없었고, 작업에서 읽히지 않았다. 2026-09-20 이전 PR 본문의 원본은 GitHub에만 있고, worklog는 git 이력에 있다(`git show 243bf83^:docs/worklog.md`). 위 규칙은 2026-09-20 이후의 원장에 그대로 적용한다.

### pitfalls §26 — 알려진 이슈의 절을 통째로 비울 때: 그 자리에 노트를 남긴다 (작업 방식 교정, 2026-10-17)

`known-issues.md`는 남은 것만 싣고 해결되면 지운다(`index.md`). 그런데 번호 붙은 절을 통째로 지우면 번호가 비고(§7 다음 §9), 머지된 원장과 메모가 그 번호로 가리키던 곳이 아무 설명 없이 사라진다. 머지된 원장은 고칠 수 없어 그 참조가 계속 남는다.

**사례:**
- `docs/changes/2026-10-17-known-issues-8.md`에서 §8(PR #348 리뷰 후속 셋)을 셋 다 고치고 절째 지웠더니 사용자가 교정했다. 「§8이 있던 위치에 노트를 남겨놔. 왜 지웠는지.」 그래서 제목에 「— 해소 (날짜)」를 붙이고 본문 자리에 노트 한 단락을 두었다. 해소된 절을 남겨 둔 §1, §4와 같은 방식이다.

**규칙:**
- 절이 통째로 비면 제목과 번호를 두고, 본문 자리에 왜 지웠는지, 고친 내용과 검증이 있는 원장, 넘길 때의 기록을 적는다.
- 뒤 절의 번호를 당기지 않는다. 머지된 원장과 메모가 번호로 가리킨다.

### pitfalls §30 — PR 제목은 짧은 문구로: 세부는 본문에, 본문에는 frontmatter와 제목을 넣지 않는다 (작업 방식 교정, 2026-10-17 · 10-22)

원장의 `title:`이 곧 PR 제목이다. 고친 것을 모두 담으려다 제목이 한 문단이 됐다. 목록에서 무엇을 고친 PR인지 한눈에 읽히지 않는다.

**사례:**
- `docs/changes/2026-10-17-sync-signout-inflight.md`에서 첫 제목 「fix: 동기화 사이클 — 도중에 로그아웃하면 멈추고, 실패를 성공으로 치지 않고, 「파일도 삭제」 뒤 파일을 되살리지 않는다 (known-issues §11 · 머지 전 검토)」에 사용자가 교정했다. 「PR 제목은 길지 않고 간결하게 작성해줘」, 「세부 내용은 PR 본문에 채우면 되니까」. 고친 제목: 「fix: Drive 동기화 — 로그아웃 경합 · 실패 처리 · 「파일도 삭제」」. 앞선 PR(#353 등)도 제목이 길었다.
- `docs/changes/2026-10-22-cleanup-unused-records.md`(#368)에서 제목 「docs: 쓰지 않는 기록을 정리한다」와, frontmatter와 `# 제목` 줄이 그대로 올라간 PR 본문을 사용자가 직접 고쳤다. 제목은 「docs: 사용하지 않는 기록 정리」. 사용자 교정: 「제목은 "문장"이 아닌 간결한 "문구"로, PR 본문에는 frontmatter 사용 금지, 제목을 다시 사용하지 않는게 좋아」. `gh pr create --body-file <원장>`이 원장 파일을 그대로 올린 탓이다.

**규칙:**
- 제목은 무엇을 고쳤는지 한 줄로 쓴다. 절 번호(known-issues §n), 건수, 「무엇이 어떻게」는 본문(「요약」 이하)에 쓴다. 커밋 제목도 같은 방식으로 짧게 쓴다.
- 제목은 문장이 아니라 문구로 쓴다. 「…정리」 「…수정」처럼 끝내고 「…한다」로 끝내지 않는다. 커밋 제목도 같다(CLAUDE.md 「커밋 메시지 규칙」의 예).
- 끝은 「보관」, 「수정」 같은 명사로 맺는다. 「-함」, 「-바꿈」 같은 명사형 어미로 끝내지 않는다. 일이 둘이면 「-하고」가 아니라 「및」으로 잇는다. 고친 낱말을 낫표로 인용하지 않고 「용어 수정」처럼 일의 종류로 쓴다. 「docs: 동기화 조사 기록을 보관하고 「가르다」를 정리함」을 「docs: 동기화 조사 기록 보관 및 용어 수정」으로 고쳤다(#457, 사용자 교정 2026-10-31).
- PR 본문에는 frontmatter와 제목 줄을 넣지 않는다. PR을 만든 직후 `scripts/pr_body.sh`의 출력으로 본문을 맞춘다. 원장에도 `# 제목` 줄을 두지 않는다. 제목은 frontmatter의 `title:` 하나다.
- 저장소 규칙은 `docs/changes/README.md` 「규칙」 첫 줄에 있다. 원장을 쓸 때 거기서 다시 본다.
