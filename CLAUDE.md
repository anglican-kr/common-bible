# 비아 메디아(Via Media)

대한성공회 교우들을 위한 PWA다. 공동번역성서와 교회력, 성무일과를 제공하고, 장기적으로 기도서까지 담는 전례 앱으로 넓힌다(Phase 1 성경 읽기, 2 기도서, 3 교회력, 4 성무일과의 차례로, `docs/architecture.md` §11). 프레임워크 없이 Vanilla JS로 만든 SPA이고, 브라우저가 장별 JSON을 직접 읽어 그리며, 서비스 워커로 오프라인에서도 동작한다(ADR-001).

## 저장소 (ADR-020)

| 저장소                                 | 가시성 | 역할                                                               |
| -------------------------------------- | ------ | ------------------------------------------------------------------ |
| `anglican-kr/common-bible` (본 저장소) | 공개   | PWA 프론트엔드, sw.js, JS 유닛과 e2e, 릴리스 스크립트             |
| `anglican-kr/common-bible-data`        | 비공개 | 마크다운 원본, Python 파이프라인, 빌드 출력, 데이터 검증 테스트    |
| `anglican-kr/common-bible-audio`       | 비공개 | 장별 mp3 (Git LFS)                                                 |
| `anglican-kr/common-bible-server`      | 비공개 | nginx 설정(BFF와 보안 헤더), 배포 스크립트                        |

- 본 저장소의 `data/`에 데이터 저장소가, 그 안의 `audio/`에 오디오 저장소가 서브모듈로 연결된다. 내려받기는 `git clone --recurse-submodules`, 이미 받았으면 `git submodule update --init --recursive`. 서브모듈 운영은 README 「git 서브모듈 운영」.
- 본 저장소는 공개다. 비밀값과 서버의 약점은 서버 저장소에만 적는다.

## 문서

작업을 시작하면 [`docs/index.md`](docs/index.md)를 읽고, 맞는 주제 문서(`docs/topics/`)를 코드보다 먼저 연다. 주제 문서에 그 주제의 지금 동작, 결정, 함정, 남은 일이 모여 있다. 당분간은 날마다 작업을 시작하기 전에 [`docs/roadmap.md`](docs/roadmap.md)의 「지금」을 먼저 읽고 그날 할 일을 정한다(사용자 결정 2026-12-03).

| 무엇 | 어디 |
| --- | --- |
| 모듈 지도, 영속 데이터, 보안 모델, ADR 인덱스, 파일 빠른 참조 | `docs/architecture.md`(§4, §5, §9, 부록 A와 B) |
| 디렉터리 구조, 데이터 파이프라인 그림 | `README.md` |
| 테스트 규약(명명, 실데이터와 문서 검사의 예외, e2e 준비) | `tests/README.md` |
| 문체와 용어, 릴리스 노트의 문체 | `docs/writing.md` |
| 커밋, PR, 리뷰, 릴리스의 세부와 스크립트, 도구, 훅, CI | `docs/workflow.md` |
| 디자인의 기준 | `DESIGN.md` |

## 지식 베이스 루프

`docs/`는 작업을 거듭할수록 쌓이는 지식 베이스다. 원자료(`docs/changes/` 변경 원장)와 정리 층(주제 문서, ADR, `known-issues.md`와 `coding-pitfalls.md`의 번호 대장, `writing.md`, `workflow.md`, `index.md`)으로 나뉜다.

1. **읽기(작업을 시작할 때).** index.md에서 주제 문서로 간다. 구현하거나 결정을 바꾸기 전에는 주제 문서의 「결정」이 가리키는 ADR을 확인한다(아래 「ADR 워크플로우」 1). 같은 곳을 건드린 이전 변경은 `git log --format='%h %s' -- <파일>`이나 `grep -ril <키워드> docs/changes/`로 찾는다. 사용자가 이미 확정한 사실을 다시 묻거나 뒤집지 않으려는 단계다.
2. **쓰기(PR을 열기 직전).** 원장 하나를 쓰고(요약, 확정과 근거, 검증, 갱신한 문서; 형식은 `docs/changes/README.md`), 그 파일을 쓰면서 정리 층(주제 문서의 지금 동작, 확정 사실, 함정, 남은 일과 ADR, 번호 대장, `writing.md`, `workflow.md`, index.md) 가운데 갱신할 것이 있는지 판단해 같은 PR에 넣는다. 사용자 교정과 도메인 확정은 PR을 기다리지 말고 **그 자리에서** 적는다. 정리 층에는 규칙과 날짜만 짧게 쓴다. 원장에는 무엇을 왜 바꿨는지 적되, 사용자의 말은 그대로 옮기지 않고 뜻을 요약한다. 다른 문서나 git에서 볼 수 있는 것은 다시 적지 않는다(2026-10-24). 한 주제면 그 주제 문서, 여럿이면 `coding-pitfalls.md`, 글쓰기는 `writing.md`, 작업 방식은 `workflow.md`다(`docs/topics/README.md`). `pre-pr-ledger.sh`와 CI `Change ledger`가 원장 없는 PR을 막고, 머지된 원장의 수정은 `pre-commit-ledger.sh`와 같은 CI가 막는다.
3. **검사와 정리.** `tests/unit/docs-*.test.js`가 번호 대장, 경로, 링크, 주제 문서의 틀, 코드 파일의 소유를 CI에서 본다. 릴리스마다 마지막 정리 이후의 원장을 훑어, index.md가 실제 파일과 맞는지, 완료된 `design/` 문서를 `archive/`로 옮겼는지, 정리 층끼리 모순이 없는지, 200줄을 넘긴 문서를 나눌지 본다. 쌓이기만 하는 문서는 읽히지 않는다.

## ADR 워크플로우

1. **구현 전**: 관련 ADR(`docs/decisions/`, 주제 문서의 「결정」이 가리킨다)을 먼저 확인한다. 기존 결정(채택 이유, 검토한 대안, 데이터 스키마, UI 컴포넌트)과 충돌하지 않게 맥락을 파악한다. 새 결정이거나 기존 결정이 바뀌면 코드를 고치기 전에 ADR을 쓰거나 고친다(사용자 교정 2026-11-05).
2. **구현 후**: 구현이 ADR과 달라졌으면 ADR을 갱신한다.
   - 새로운 결정이면 새 ADR 파일을 만든다(`NNN-이름.md`, 다음 번호).
   - 결정의 방향이 바뀌면 새 ADR을 쓰고 옛 ADR의 그 절에 「ADR-NNN이 대체했다」를 적는다. ADR, 설계 문서, 주제 문서, 원장이 맡는 일과 ADR의 틀은 `docs/writing.md` 「ADR의 틀」에 있다.
   - 기존 결정을 같은 방향 안에서 고치면 본문을 현재 결론으로 제자리 갱신하고, 버린 선택지는 「검토한 대안」에 날짜, 이유, 재검토 조건과 함께 남긴다. 개정 블록, 취소선, 「해소/재개/정정」 꼬리표는 쓰지 않는다. 시점 이력은 git과 원장이 맡는다(2026-10-10, 설계서 `docs/design/liturgical-engine.md` §1.4). ADR-001-035의 옛 개정 블록에는 이 규칙을 거슬러 적용하지 않고, 그 파일을 손댈 때 따른다.
3. **구현 PR을 머지할 때**: ADR 상단 `상태` 필드와 주제 문서의 「지금 동작」을 함께 갱신한다. ADR 상태를 `승인됨 — 구현 대기`에서 `승인됨 — 구현 완료`로 바꾼다(날짜를 함께 적기를 권한다). 새 ADR을 채택했으면 `docs/architecture.md` 부록 A의 ADR 인덱스에 한 줄을 더한다.

데이터 도메인 ADR(002, 003, 006)은 `common-bible-data` 저장소로 옮겨 갔다(2026-05-12). 앱 저장소의 `docs/decisions/`에는 옮긴 곳을 알리는 짧은 문서만 남아 있다.

## 컨벤션

자세한 사례와 용어 목록은 `docs/writing.md`에 있다.

- 문서는 한국어로 쓴다. 한국어 문장은 완결된 형태로, 간결하게, 그 분야의 용어로 쓴다. 명사를 가운뎃점(·)과 줄표(—)로 이어 붙이지 않고, 용어를 긴 설명으로 풀지도 않는다. 사용자 교정 2026-10-21, pitfalls §37
- 영어와 한국어가 섞인 문장에서는 영어 단어 뒤의 조사와 용언을 붙여 쓴다(「`sync.json`을」, 「push되면」). 뒤가 명사면 띄운다(「HTTP 실패」). 사용자 교정 2026-10-17, pitfalls §31
- 영어는 코드에 있는 이름(함수, 메서드, 객체, 변수, CSS 선택자와 속성)을 가리킬 때만 쓴다. 역따옴표로 묶고 뒤에 그것이 무엇인지 쓴다(「`:has()` 선택자로」). 파일 이름, 명령, 제품 이름, 굳은 약어(PR, CI, API, JSON)는 그대로 쓰고, 그 밖의 영어 낱말은 한국어로 쓴다. 고치는 줄에 띄어 쓴 조사가 있으면 함께 붙인다. 사용자 결정 2026-10-26, pitfalls §31
- 숫자 구간은 물결표(~) 대신 하이픈으로 쓴다(「44-50」, 「ADR 001-038」). GitHub 마크다운이 물결표 쌍을 취소선으로 읽는다. 날짜 구간은 「2026-05-10부터 10-17까지」. 사용자 교정 2026-10-17, pitfalls §32
- 「꼴」을 쓰지 않는다. 한 낱말이 표기, 형식, 구조, 경우를 함께 맡아 읽기 어렵다. 그 자리의 뜻을 쓴다(문자열을 적는 방식은 「표기」, 값의 모양은 「형식」, 저장소의 모양은 「저장 구조」, 예는 「경우」). 사용자 교정 2026-10-20, pitfalls §36
- 문서는 Claude와 사용자가 함께 읽는다. 사용자는 개발을 전문으로 하지 않는다. 코드 이름과 줄 번호 앞에 그 코드가 무엇을 하는지 먼저 쓰고, 결과는 사용자가 겪는 일로 쓴다. 영어 단어나 기술 용어를 술어처럼 쓰지 않는다. 술어는 한국어로 쓰고 영어 이름은 괄호에 넣는다. 사용자 교정 2026-10-23, pitfalls §40
- 직역과 낯선 번역어를 쓰지 않는다(「살아있는 문서」, 「발화」, 「저본」 등). 목록은 `docs/writing.md` 「용어」.
- 시스템이 하는 일은 실제 동작의 동사(실행한다, 읽는다, 저장한다, 넣는다)로 쓴다. 몸의 움직임이나 공간을 빌린 동사(걸다, 닿다, 앉다, 얹다, 타다)가 나오면 어떤 영어 관용구를 옮긴 것인지 묻고 바꾼다. 개념의 이름도 하는 일로 짓는다. 사용자 교정 2026-10-26, `docs/writing.md` 「용어」
- 코드 주석은 영어와 한국어를 모두 허용한다. 언어는 규칙이 아니라 내용이 정한다.
  - 코드가 왜 그렇게 동작하는지(경계, 자료구조, 성능)는 **영어**가 자연스럽다. 주변 식별자와 같은 어휘를 쓴다.
  - 도메인의 **근거와 결정 이력**은 **한국어**로 적는다. 전례 용어가 한국어고, 기도서와 사용자 확인 날짜를 남기는 자리라 문서 언어를 따라야 읽힌다.
  - 규칙에 맞추려고 번역하지 않는다. 번역하면 근거가 흐려진다.
- 접근성은 WCAG 2.1 AA를 지킨다.

## 커밋 메시지 규칙

타입은 영어, 내용은 한국어의 짧은 문구로 쓴다. 예: `feat: 장 내비게이션 드롭다운 구현`. 무엇을 바꿨는지로 쓰고 휘발성 맥락(「리뷰 반영」)은 넣지 않는다(`docs/workflow.md` 「커밋과 PR」).

- 커밋 메시지를 쓰기 전에 GitHub에서 관련 이슈를 찾아 제목 끝에 `(anglican-kr/common-bible#NNN)`을 붙인다. 두 저장소 모두 같다. squash 머지 커밋의 제목은 PR 번호 `(#PR)`이다(사용자 지시 2026-12-16).

| 타입          | 언제                               |
| ------------- | ---------------------------------- |
| `feat`        | 새 기능 추가                       |
| `fix`         | 버그 수정                          |
| `docs`        | 문서만 변경 (원장, ADR 등)         |
| `chore`       | 빌드, 설정, 파일 정리 등           |
| `data`        | 데이터 서브모듈 포인터 갱신        |
| `style`       | CSS, UI 스타일만 변경              |
| `refactor`    | 기능 변경 없이 코드 구조 개선      |
| `pre-release` | 버전을 올리는 릴리스 커밋과 PR     |

릴리스 커밋과 릴리스 PR의 제목은 `pre-release: X.Y.Z`다(사용자 결정 2026-11-28). 이 커밋은 dev에 머지되어 pre-release(`X.Y.Z.N`, ADR-070)로 먼저 나가고, 운영에는 그 뒤 main을 앞당겨 낸다. 같은 버전에 수정을 더해도 버전을 다시 올리지 않고 pre-release 이름의 빌드 번호 N만 바뀐다. 2.2.5부터 2.2.9까지는 `release: X.Y.Z 릴리스`, 그전에는 `chore`였다. `scripts/release.py`가 이 메시지로 커밋한다.

본문 데이터 변경 자체는 `common-bible-data` 저장소에서 `data:` 커밋으로 남긴다. 앱 저장소에서는 서브모듈 포인터 갱신을 `data:` 또는 `chore:`로 기록한다.

`common-bible-data` 저장소의 커밋과 PR 제목도 같은 규칙과 타입을 쓴다(그 저장소는 검증 테스트용 `test`도 둔다). 파이프라인 코드는 `feat`나 `fix`, 산출물과 매니페스트를 다시 만드는 커밋은 `chore`다. 그 저장소에서 커밋하기 전에 최근 이력으로 관례를 짐작하지 않고 이 규칙과 그 저장소 `CLAUDE.md`의 「커밋 메시지 규칙」을 읽는다(사용자 결정 2026-11-07).

## 브랜치 보호와 작업 흐름

작업을 모으는 브랜치는 둘이다(ADR-089, ADR-114). `main`은 운영(viamedia.anglican.kr)에 낸 코드만 담고 운영에 낼 때만 바뀐다(ADR-051, 아래 「데이터 수정과 릴리스」의 「앱」). bible.anglican.kr에는 2.4.x가 남고 3.0을 배포하지 않는다(ADR-114 §1, 사용자 결정 2026-12-26).

| 브랜치 | 모으는 작업 |
| --- | --- |
| `dev` | 3.x의 모든 작업과 데이터 자동 PR. **GitHub 이슈와 관련한 작업은 `origin/dev`에서 작업 폴더를 만들고 PR도 dev로 연다** |
| `release/2.0` | bible.anglican.kr에 남은 2.4.x의 유지보수. 그 버전의 버그와 본문의 수정 |

어느 쪽인지 분명하지 않으면 사용자에게 묻는다. GitHub 기본 브랜치는 dev이므로 `release/2.0`으로 여는 PR에는 대상을 적는다. 2.4.x를 고치고 배포하는 순서는 `docs/workflow.md` 「2.4.x의 브랜치」에 있다. dev.anglican.kr에는 dev의 머지가 자동으로 배포되고, `release/2.0`은 `deploy-dev.yml`의 실행 단추로 배포한다(ADR-089 §5, ADR-114 §2). 배포하기 전에 사용자에게 묻는다. 세 브랜치 모두 보호 브랜치이고, 모든 변경은 토픽 브랜치, PR, 머지 순서를 따른다.

- **직접 push 금지.** 관리자(저장소 소유자)를 포함해 누구도 검사를 거치지 않은 커밋을 dev, `release/2.0`, main에 push할 수 없다(`enforce_admins: true`). PR에서 필수 검사를 통과한 마지막 커밋을 그대로 FF push하는 것은 받아들여진다(#354와 data#33에서 실제로 확인했다). 운영에 낼 때 main을 dev의 커밋으로 앞당기는 데와 `release/2.0`의 수정을 dev에 합치는 데(ADR-089 §3, ADR-114 §2) 이것을 쓰고, 그 밖에는 사용자가 따로 말할 때만 쓴다. 직접 커밋해 push하면 `protected branch hook declined`로 거부된다. 운영 중인 버전의 급한 수정도 짧은 브랜치와 dev로 가는 PR로 한다(ADR-051 §5). 2.4.x의 급한 수정은 `release/2.0`으로 가는 PR로 한다.
- **PR 필수.** 필수 검사 `Unit tests`(유닛 `node --test tests/unit/*.test.js`와 타입 검사 `npm run typecheck`)와 `Change ledger`(원장)를 통과해야 머지된다. 승인자 수는 0이라 본인 PR을 머지할 수 있다. **머지는 CI가 통과해도 사용자에게 묻고 한다.**
- **머지 방법은 squash다**(사용자 결정 2026-10-17: 「이제부터는 브랜치를 따서 작업한 건 스쿼시 머지를 하기로 하자」). dev에서 main으로 가는 PR(ADR-051 §3)과 `release/2.0`을 dev에 합치는 PR(ADR-089 §3)만 squash로 머지하지 않고 앞당긴다. 저장소 설정이 squash 커밋의 제목을 PR 제목으로(커밋이 하나면 그 커밋 제목), 본문을 커밋 메시지 목록으로 만들고 머지된 브랜치를 지운다. 머지 커밋은 저장소 설정이 막는다. rebase 머지는 쓰지 않는다. GitHub가 SHA를 새로 만들고 서명을 없앤다.
- **force push와 브랜치 삭제는 금지다.** PR 리뷰 코멘트가 미해결이면 머지가 막힌다.
- PR 제목은 짧은 문구로 쓰고, PR 본문에는 맨 위의 메타데이터(frontmatter)와 제목을 넣지 않는다(pitfalls §30).
- **작업은 늘 작업 폴더(git worktree)에서 한다**(사용자 결정 2026-10-31). 작업 폴더는 저장소 안이 아니라 `~/projects/worktrees/<이름>`에 만든다. PR을 머지하면 바로 그 작업 폴더와 로컬 브랜치를 지운다. 지우기 전에 커밋하지 않은 변경과 git이 무시하는 파일 가운데 남길 것이 있는지 본다. 작업 폴더에서 e2e를 돌리는 요령은 `docs/workflow.md` 「작업 중 함정」에 있다.
- **원래 폴더(`~/projects/common-bible`)는 dev를 체크아웃해 둔다**(ADR-051). 세션이 읽는 CLAUDE.md와 실행하는 훅이 그 폴더의 파일이라, 규칙과 훅을 고친 PR은 그 폴더가 새 dev를 받아야 적용된다.

작업 표준 흐름:

```bash
# 원래 폴더(~/projects/common-bible)에서 작업 폴더를 만든다. 원래 폴더의 dev는 다른 세션이 쓸 수 있으므로 git pull로 받지 않는다
# <base>는 대개 dev다. bible.anglican.kr에 남은 2.4.x를 고칠 때만 release/2.0이다(ADR-114 §2)
git fetch origin
git worktree add ~/projects/worktrees/<이름> -b <topic-branch> origin/<base>
cd ~/projects/worktrees/<이름>
git -c protocol.file.allow=always submodule update --init --reference ~/projects/common-bible/.git/modules/data data   # 데이터 서브모듈은 원래 폴더의 것을 참조해 받는다(실데이터 유닛과 e2e에 필요하다)
# 작업하고 커밋한다
# 원장 docs/changes/<YYYY-MM-DD>-<slug>.md를 쓰고 커밋한다(형식은 docs/changes/README.md)
git push -u origin <topic-branch>
gh pr create --base <base> --title "..." --body-file docs/changes/<YYYY-MM-DD>-<slug>.md   # 제목은 짧은 문구(pitfalls §30). 세션 폴더 밖의 작업 폴더에서는 원장 훅이 막으므로 REST로 연다(docs/workflow.md 「작업 중 함정」)
# 훅이 원장에 pr: N을 적는다(REST로 열었으면 직접 적는다). 그 변경을 커밋하고 push한다
bash scripts/pr_body.sh docs/changes/<YYYY-MM-DD>-<slug>.md | gh api -X PATCH repos/anglican-kr/common-bible/pulls/<N> -F body=@-   # 본문에서 frontmatter를 뺀다
# CI(Unit tests, Change ledger)가 통과하고 사용자가 확인하면 squash로 머지한다. 제목은 PR 제목에 번호를 붙인다(REST)
gh api -X PUT repos/anglican-kr/common-bible/pulls/<N>/merge -f merge_method=squash -f commit_title="<PR 제목> (#<N>)" \
  -f commit_message="$(git log --reverse --no-merges --format='* %s%n%n%b' origin/<base>..<topic-branch> | cat -s)"   # 커밋 목록만 넘긴다(<base>를 합친 커밋은 뺀다). GitHub 기본 메시지는 맨 끝에 Co-authored-by 줄을 한 번 더 붙인다
git fetch origin
git diff <topic-branch> origin/<base> --stat -- $(git diff --name-only origin/<base>...<topic-branch>)   # PR이 바꾼 파일만 본다. 비었으면 squash가 다 담았다(그사이 <base>에 들어온 데이터 자동 PR은 보지 않는다)
git status --short --ignored   # 커밋하지 않은 변경과 git이 무시하는 파일 가운데 남길 것이 있는지 본다
cd ~/projects/common-bible
git worktree remove ~/projects/worktrees/<이름>   # 데이터 서브모듈을 받은 폴더는 거절한다. 바로 위에서 남길 것이 없음을 확인했으면 --force를 붙인다
git branch -D <topic-branch>   # squash 커밋은 브랜치 커밋과 이어지지 않는다. -d는 원격 브랜치가 정리됐으면 거절하고, 남아 있으면 경고만 낸다
```

## 테스트

- **유닛**(ADR-013, CI 자동): `node --test tests/unit/*.test.js`(CI와 같다), 한 파일은 `node --test tests/unit/<소스 basename>.test.js`. 한 모듈에 테스트 파일 하나이고, 실데이터 의존 케이스와 문서 검사의 예외는 `tests/README.md` §1. 타입 검사는 `npm run typecheck`.
- **e2e**(Playwright, 로컬. CI는 `fix`가 몰린 화면의 파일 넷만 PR마다 실행한다, ADR-076): `python3 scripts/serve.py 8080`을 띄우고 `pytest tests/e2e/ -v`. `python -m http.server`는 `/gen/1` 같은 History API 경로를 404로 돌려주고 강제 새로고침도 깨지므로 쓰지 않는다. 처음 한 번 `pip install pytest-playwright`, `playwright install chromium`. 작업 폴더에서는 다른 포트로 띄운다(`docs/workflow.md` 「작업 중 함정」). 기능을 구현한 뒤에는 유닛을 모두 실행하고, e2e는 수정한 코드와 관련된 파일만 골라 실행해 결과를 보고한다. 전체 e2e는 13분쯤 걸려 매번 돌리지 않는다(사용자 결정 2026-11-07, `docs/workflow.md` 「작업 중 함정」).
- **데이터 파이프라인**(Level 1-3, ADR-004): 데이터 저장소의 `validate.yml`이 push 때 실행한다. 로컬은 `cd data && pytest tests/`.

## 데이터 수정과 릴리스

마크다운 원본, Python 파이프라인, 데이터 검증 테스트는 `common-bible-data` 저장소에 있다. 데이터는 앱과 따로 배포한다(ADR-061). 서버에서 사이트가 쓰는 데이터는 데이터 링크(`/var/www/data-dev`, `data-prod`)가, 앱은 앱 링크(`/var/www/dev`, `viamedia`, `bible`)가 정한다. viamedia.anglican.kr과 bible.anglican.kr은 운영 데이터 `data-prod` 하나를 함께 쓴다(ADR-114 §4). 본 저장소의 데이터 서브모듈 포인터는 앱을 개발하고 시험하는 데이터다. 배포 스크립트와 nginx 설정은 `common-bible-server` 저장소에 있다.

**데이터**

1. 데이터 저장소에서 `source/*.md` 등을 고치고 PR로 그 저장소의 main에 머지한다(데이터 저장소에는 dev가 없다. ADR-051 「검토한 대안」 4).
2. 데이터 저장소 main의 `build.yml`이 파이프라인과 매니페스트를 다시 만들고 검증(ADR-004)한 뒤 자동으로 커밋한다. 같은 실행이 앱 dev, main, `release/2.0`으로 호환 검사(형식 번호와 앱의 실데이터 유닛 테스트)를 돌리고, 앱 dev로 통과하면 dev.anglican.kr의 데이터만 바꾼다(`deploy-data.sh dev-ci`). CI가 dev에 올리지 못했으면(배포 잡이 실패하거나 건너뛰었으면) 데이터 저장소를 그 커밋에 두고 `deploy-data.sh dev`로 올린다.
3. CI가 끝나면 사용자에게 실제 기기에서 확인해 달라고 한다.
4. 운영에는 이 저장소의 실행 단추 워크플로 `deploy-data-prod.yml`로 배포한다(ADR-072 §6). GitHub의 Actions 화면이나 REST API로 dev에서 시작하고, 사용자가 GitHub에서 승인하면 실행을 시작할 때 dev.anglican.kr이 배포하고 있던 데이터를 운영에 배포한다. 앱 버전, 릴리스 PR, main 앞당기기를 거치지 않고 업데이트 알림도 뜨지 않는다. 되돌리기는 `rollback.yml`(`data-prod`)이다.

- 앱 저장소의 `sync-data.yml`은 서브모듈 포인터를 올리는 자동 PR을 dev로 연다(버전은 올리지 않는다). 개발과 시험의 데이터를 맞추는 일이고, 운영에 무엇이 나가는지와는 상관없다.
- 칸을 빼거나 이름이나 뜻을 바꾸는 데이터 변경은 데이터 저장소 `data-version.json`의 형식 번호를 올리고, 두 번호를 읽는 앱(`version.json`의 `data_formats`)이 운영에 나간 뒤에 머지한다(ADR-061 §3). 내용만 고치거나 파일과 칸을 더하면 번호는 그대로다.

**앱**

운영에는 사용자가 정한 때 배포한다(ADR-051 §3). 배포는 머지와 main 앞당기기가 시작한다(ADR-072).

1. 작업 폴더에서 `python scripts/release.py <patch|minor|major>`로 버전을 올린다. 스크립트는 `version.json`과 `sw-version.js`를 고쳐 커밋까지만 한다. 릴리스 PR의 원장은 머리말에 `branch: release/X.Y.Z`와 `tag_title`(정식 태그 메시지의 제목, 사용자가 고른다)을 두고 「릴리스 노트 초안」 절을 둔다. 배포 워크플로가 이 원장에서 태그와 Release의 노트를 읽는다. 그 커밋을 릴리스 PR로 dev에 머지한다.
2. 빌드를 바꾸는 PR이 dev에 머지되면 CI `deploy-dev.yml`이 dev.anglican.kr에 배포하고, 정식 태그가 없는 버전이면 빌드 식별자(`X.Y.Z.N`, ADR-070)로 태그와 pre-release를 만든다. 문서만 바꾼 PR은 배포하지 않는다. CI가 끝나면 사용자에게 실제 기기에서 확인해 달라고 한다. dev.anglican.kr이 2.4.x를 보이고 있었으면 이 배포로 dev의 빌드로 바뀐다.
3. dev에서 main으로 PR을 REST로 연다(`gh api -X POST repos/anglican-kr/common-bible/pulls -f title="X.Y.Z 운영 반영" -f head=dev -f base=main -f body=…`). 원장은 쓰지 않는다. 그 커밋의 원장이 이미 dev에 있다.
4. 새 앱이 운영에 아직 없는 데이터를 읽으면 먼저 데이터를 운영에 배포한다(위 「데이터」의 4). 검사가 통과하고 사용자가 확인하면 `git push origin <dev의 끝 커밋>:main`으로 main을 앞당긴다. GitHub가 그 PR을 머지된 것으로 닫는다.
5. main을 앞당기면 CI `deploy-prod.yml`이 빌드한 뒤 환경 `prod`의 승인을 기다린다. 운영 배포는 사용자가 GitHub에서 승인해야 끝난다(Actions 탭에서 그 실행을 열면 뜨는 승인 요청, 또는 알림의 링크). 사용자에게 실행 요약의 빌드 식별자가 dev.anglican.kr에서 확인한 것과 같은지 보고 승인해 달라고 한다. 배포와 검증이 끝나면 워크플로가 정식 태그(`X.Y.Z`)와 Release를 만든다. CI가 끝나면 사용자에게 실제 기기에서 확인해 달라고 한다. 승인을 기다리는 동안 생기는 일과 실패했을 때 할 일은 `docs/workflow.md` 「릴리스」에 있다.

되돌리기는 실행 단추 워크플로 `rollback.yml`이다(ADR-072 §7). GitHub나 계정에 문제가 생겨 워크플로를 쓸 수 없을 때만 PC에서 서버 저장소의 `deploy.sh dev`, `deploy.sh promote`, `deploy-data.sh promote`, `deploy.sh rollback`, `deploy-data.sh rollback`을 실행한다(비상 경로). pre-release를 만드는 잡이 실패하면 그 잡만 다시 실행하고, `prerelease.sh`는 GitHub Actions를 쓸 수 없을 때만 쓴다.

**2.4.x**(bible.anglican.kr)는 CI로 운영에 배포하지 않는다(ADR-114 §3). `release/2.0`에 머지하고 실행 단추로 dev.anglican.kr에서 확인한 뒤, PC에서 서버 저장소의 `deploy.sh bible`로 배포하고(되돌리기는 `deploy.sh rollback bible`) 정식 태그와 Release를 손으로 만든다. Release는 dev의 `scripts/publish_release.sh`를 `MAKE_LATEST=false`로 실행해 만들고 3.x의 Release를 「Latest」로 남긴다(ADR-114 §5). `release/2.0`의 스크립트는 이 값을 모른다. 순서는 `docs/workflow.md` 「2.4.x의 브랜치」에 있다.

`deploy.sh`는 dev 배포에 dev(환경 변수 `DEV_BRANCH`로 고르면 `release/X.Y`, ADR-089 §5)에 있는 커밋만, 운영 배포에 main과 같은 커밋만 받는다(ADR-051 §4). `promote`는 dev가 가리키는 빌드가 main의 빌드(같은 빌드 커밋의 폴더, ADR-072 §2)일 때만 운영을 바꾸므로 main의 끝이 문서 커밋이어도 된다. 앱 빌드에는 데이터가 없으므로, 그 사이트가 데이터 빌드를 내고 있고 그 형식을 이 앱이 읽을 때만 올린다(ADR-061 §4). 앱 빌드에는 데이터 서브모듈이 필요 없다.
