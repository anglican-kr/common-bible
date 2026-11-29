---
pr: 695
date: 2026-11-29
branch: claude/pensive-goodall-wxwd13
title: "chore: 앱과 데이터 배포를 나눈 뒤의 정리"
---

## 요약

ADR-061 §8의 4, 곧 전환을 마친 뒤 앱 저장소에서 할 정리다. 서버의 전환(서버 저장소 README 「전환」 4-10)을 마친 뒤에 머지하는 PR이고, 전환은 2026-11-29에 끝났다. 운영이 데이터 링크(`data-prod` → `data-e123d73`)를 쓰고, 데이터 없는 앱 2.2.10이 운영에 나갔고, 데이터 CI 키를 설치했다.

- 사이트맵: 데이터 배포가 만들므로(ADR-061 §6) `sitemap.xml`과 `scripts/build_sitemap.py`를 지웠다. `sync-data.yml`은 데이터 포인터만 올리고 `data: 서브모듈 포인터 갱신`으로 커밋한다. `changelog.py`는 옛 제목과 새 제목을 모두 거른다. 스쿼시 머지가 붙이는 PR 번호(` (#688)`)가 있는 제목도 거른다. 전에는 번호 때문에 동기화 PR이 릴리스 노트의 앱 변경에 섞였다.
- `deploy-dev.yml`: 앱 빌드에 데이터가 없으므로 데이터 서브모듈을 받지 않고 `DATA_DEPLOY_KEY`를 쓰지 않는다.
- 규칙 문서: CLAUDE.md 「데이터 수정과 릴리스」를 「데이터」와 「앱」으로 나눴다. 데이터는 CI가 dev에 올리고 사람이 `deploy-data.sh promote`로 운영에 낸다. `workflow.md`, `architecture.md` §3과 §8, `cache-release.md`를 전환 뒤의 동작으로 고쳤다. ADR-061을 구현 완료로, ADR-051 §3의 「전환 전에는」 문장과, 데이터도 §3의 순서로 낸다는 §2의 문장, §3의 데이터만 바뀐 경우를 고쳤다.
- 데이터 포인터: #687이 #688의 포인터 `e123d73`을 `82c056b`로 되돌려 놓아, 데이터 저장소 main인 `e123d73`으로 다시 올렸다(따로 된 `data:` 커밋).

## 확정 · 근거

- 전환에 필요한 작업을 진행하라는 요청(2026-11-29)을 받았다. 서버의 nginx와 seoul의 SSH는 사용자 컴퓨터에서만 접속할 수 있어 이 세션에서는 할 수 없었다. 그래서 서버 없이 할 수 있는 앱 쪽 정리를 이 PR로 준비했다.
- #687의 squash 커밋(`de47cc4`)이 `data`를 `e123d73`에서 `82c056b`로 바꿨다. 그 브랜치가 #688보다 먼저 땄고, 작업 폴더의 옛 `data/`가 커밋에 들어간 것으로 보인다. 앱 dev는 그동안 `data-version.json`이 없는 데이터로 시험됐다. 다시 생기지 않게 `workflow.md` 「작업 중 함정」에 PR을 열기 전 `git diff origin/dev --stat -- data`를 보라고 적었다.
- 릴리스 노트의 「본문 데이터」(`changelog.py`)는 그대로 두었다. 앞 정식 태그 이후 데이터 포인터가 옮겨 간 범위라, 그 사이 따로 운영에 나간 데이터 수정도 함께 적힌다. 데이터 배포를 사용자에게 어떻게 알릴지는 정하지 않아 `cache-release.md` 「남은 일」에 적었다.
- ADR-061의 상태 날짜는 2026-11-29로 적었다. 전환을 마친 날과 같다.

## 검증

- `node --test tests/unit/*.test.js`: 2020 통과(데이터 포인터 `e123d73`, 실데이터와 문서 검사 포함).
- `npm run typecheck`: 오류 0건.
- `scripts/`에서 `python -m unittest test_release test_changelog`: 47 통과(새 동기화 제목과 PR 번호가 붙은 제목 추가. 번호가 붙은 제목은 고치기 전의 정규식에서 실패한다). 저장소 루트에서 파일 경로로 부르면 `changelog` 모듈을 찾지 못한다.
- `deploy-dev.yml`, `sync-data.yml`: YAML 파싱만 확인했다. 두 워크플로는 머지한 뒤 다음 데이터 동기화와 다음 pre-release에서 처음 돈다.
- e2e: 화면 코드를 바꾸지 않아(`bookmark-core.js`는 주석만) 돌리지 않았다.

## 갱신한 문서

- `CLAUDE.md`: 「데이터 수정과 릴리스」를 「데이터」와 「앱」으로, 「브랜치 보호」의 그 절 가리킴
- `docs/workflow.md`: 「릴리스」(데이터는 따로, pre-release 태그 메시지, promote의 `APP_ROOT`), 「작업 중 함정」(포인터를 되돌린 PR, 데이터 PR의 앱 시험, 배포 목록)
- `docs/architecture.md`: §3 자동화, §8 빌드와 배포(데이터 링크, `deploy-data.sh`, 앱 배포의 데이터 확인)
- `docs/topics/cache-release.md`: 「앱과 데이터를 따로 배포하기」(데이터 CI 키 설치), 빌드 식별자, 남은 일(데이터 배포의 릴리스 노트)
- `docs/decisions/061-separate-app-and-data-deploys.md`: 상태를 구현 완료로
- `docs/decisions/051-dev-and-main-branches.md`: §2의 데이터 운영 문장, §3의 대체 문장과 데이터만 바뀐 경우
- `docs/decisions/052-build-ids-and-prereleases.md`: §1의 서브모듈 없는 빌드, §2의 사이트맵과 데이터 커밋, §4의 데이터만 바뀐 dev 배포
- `docs/decisions/009-history-api-routing.md`, `020-monorepo-split.md`, `021-pwa-versioning-content-hash.md`: 사이트맵을 데이터 배포가 만든다는 대체 문장
- `js/app/helpers.js`, `js/types.d.ts`: 버전 줄의 데이터 커밋 출처(주석만)
- `README.md`: 디렉터리 구조의 사이트맵과 워크플로

## 이어받아 고친 것 (2026-11-29)

이 PR을 만든 세션은 seoul에 접속할 수 없었다. 전환을 한 세션(사용자 컴퓨터)이 사용자의 요청으로 이어받았다.

- 데이터 CI 키를 설치했다(서버 저장소 README 「데이터 CI 키 설치」, server#16). 그래서 CLAUDE.md 「데이터」 2의 「CI 키를 설치하기 전에는 `deploy-data.sh dev`로 올린다」를 「CI가 dev에 올리지 못했으면」으로 바꾸고, `cache-release.md` 「남은 일」의 데이터 CI 키를 「앱과 데이터를 따로 배포하기」로 옮겼다. 확인은 데이터 저장소 `build.yml` 실행 46169017028의 `deploy-dev` 잡만 다시 돌린 것이다(같은 `data-e123d73`을 받아 파일이 같음을 보고 `data-dev`를 그대로 두었고, dev.anglican.kr 확인이 통과했다).
- `DATA_DEPLOY_KEY`는 저장소 secret이고 `sync-data.yml`과 `engine-data.yml`이 계속 쓴다. 이 PR로 `deploy-dev.yml`만 쓰지 않게 되므로 지우지 않는다.
- 「앱 빌드에는 데이터 서브모듈이 필요 없다」(CLAUDE.md 「앱」)는 2.2.10 운영 반영에서 확인했다. 데이터 서브모듈을 받지 않은 작업 폴더를 `APP_ROOT`로 준 `deploy.sh promote`가 dev 빌드 폴더와 파일이 같음을 보고 운영을 바꿨다.

## 리뷰 반영 (code-review medium, 1회차)

- **중요**: ADR-051이 앞뒤가 맞지 않았다. §3 머리에 「데이터만 낼 때의 순서는 ADR-061 §5가 대체했다」를 적었는데, 바로 아래에 「버전을 올릴 때든 데이터만 바뀌었을 때든 이 순서를 따른다」, §3 2에 「데이터만 바뀌었으면 `deploy.sh dev`」, §2에 「데이터 변경도 §3의 순서로 운영에 간다」가 남아 있었다. 셋을 ADR-061에 맞게 고쳤다. 같은 표현을 찾다가 ADR-052 §4의 「데이터만 바뀌어 `app_commit`이 같은 배포는 `deploy.sh dev`로」도 같은 까닭으로 고쳤다(`workflow.md`의 「앱 파일이 바뀌지 않은 경우」와 같은 말로).
- `changelog.py`의 동기화 PR 거르기가 스쿼시 머지가 붙이는 ` (#N)`를 받지 않아, 동기화 PR이 릴리스 노트의 앱 변경에 섞여 나왔다(이 PR 전부터). dev의 `changelog.py`로 돌리면 2.2.8..2.2.9에 #688이, 2.1.0..2.2.9에 18건이 나온다. 끝의 번호를 받게 하고 시험 둘을 더했다. 고친 뒤에는 두 범위 모두 0건이다. dev 기록의 `data: 서브모듈 포인터`로 시작하는 제목 72개 중 68개가 걸러지고, 남은 넷(#245, #324, #330, #422)은 사람이 쓴 데이터 커밋이라 지금처럼 남긴다.
- `cache-release.md` 「빌드 식별자」: 새 빌드에는 `data_commit`이 없으므로 배포 뒤 검증은 앱 커밋을 비교하고 옛 빌드로 되돌릴 때만 `data_commit`도 본다. `app_commit`은 7자리다(서버 `lib/build-ids.sh`의 `--short=7`).
- 원장의 「닿다」 두 곳을 「접속할 수 있어」, 「접속할 수 없었다」로 바꿨다.

## 리뷰 반영 (code-review medium, 2회차)

- **중요**: ADR-052 §1과 §2가 이 PR이 고친 규칙과 어긋난 채였다. §1은 데이터 서브모듈을 받지 않은 폴더에서는 빌드가 멈춘다고 하고(2.2.10 운영 반영은 그런 폴더로 promote했다), §2는 `sitemap.xml`을 앱 저장소 파일로 다뤘다. 두 곳에 ADR-061 §6, §7이 대체했다는 문장을 넣었다. 1회차의 ADR-051과 같은 종류라, 사이트맵을 앱 저장소의 것으로 적은 ADR-009, ADR-020, ADR-021에도 대체 문장을 넣었다.
- 버전 줄 주석(`helpers.js`의 `versionFooter` 위, `types.d.ts`의 `AppBuild`)이 데이터 커밋을 `version.json`의 `data_commit`에서 읽는다고 했다(이 PR 전부터). `/data/data-version.json`의 `commit`으로 고치고, `data_commit`은 옛 빌드의 대체값이라고 적었다.
- 원장의 Python 검증 명령을 실제로 통과하는 꼴(`scripts/`에서 모듈 이름으로)로 고쳤다.

## 리뷰 반영 (code-review medium, 3회차)

- ADR-052의 상태 줄과 요약 1이 여전히 앱 빌드에 `data_commit`을 적는다고 읽혔다. §1, §2 본문에만 대체 문장이 있어, 상태 줄에 ADR-061 §6, §7이 대체했다는 문장을 더했다.
- CLAUDE.md 「앱」 2가 `deploy.sh dev`로 손으로 올리는 경우를 정식 태그가 있을 때만 적었다. `prerelease.sh`는 같은 이름의 pre-release가 이미 있을 때(앱 파일이 바뀌지 않았을 때)도 멈추므로 `workflow.md` 「릴리스」와 같게 그 경우를 더했다.
