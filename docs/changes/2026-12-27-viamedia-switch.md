---
pr: 1300
date: 2026-12-27
branch: chore/1245-viamedia-switch
title: "chore: 3.0을 viamedia.anglican.kr에서 여는 전환"
---

> **전환하는 날 머지한다. 그 전에는 머지하지 말 것.** 서버 저장소의 설계(`common-bible-server/docs/design/viamedia-release.md`) §6의 3단계 3에서, seoul에 새 운영 수신 스크립트를 설치하고 서버 저장소의 PR을 머지한 다음, 브랜치의 이름을 바꾸기 바로 전에 머지한다.

## 머지 전에 할 일

1. `dev`를 `release/3.0`에 합치는 PR(#1303)이 들어간 `release/3.0`(`13e241f6`)은 이미 **merge로** 받았다. 그 뒤 `release/3.0`이 더 앞당겨졌으면 다시 merge로 받는다. rebase하지 않는다. 충돌이 나면 `CLAUDE.md`, `docs/workflow.md`, ADR 같은 문서는 이 PR의 것을 바탕으로 합친 쪽의 새 사실을 더한다.
2. 서버 저장소의 PR을 머지한 커밋으로 `.github/server-commit`을 바꾸는 커밋 하나를 더한다(그 줄만 바꾼다). 지금 값은 전환 전의 서버 커밋이다. 이 파일을 바꾸는 커밋은 빌드 커밋이다(ADR-072 §9).
3. ADR-114의 상태를 「승인됨 — 구현 완료(날짜)」로 바꾸고, 서버와 데이터 저장소의 PR도 머지됐는지 적는다(CLAUDE.md 「ADR 워크플로우」 3).
4. 1-3 뒤에 필수 검사(`Unit tests`, `Change ledger`)가 다시 통과했는지 본다.

## 요약

3.0을 `viamedia.anglican.kr`에서만 열고 `bible.anglican.kr`에는 2.4.x를 남기는 전환(#1245) 가운데 앱 저장소의 몫이다. 서버 저장소 설계 §4 「앱 저장소」 표의 변경을 모두 담았다. 결정은 새 ADR-114에 적었다.

- 운영 배포(`deploy-prod.yml`)와 앱 운영 되돌리기(`rollback.yml`의 `app-prod`)가 `viamedia.anglican.kr`을 가리킨다.
- 데이터 운영 배포(`deploy-data-prod.yml`)와 되돌리기(`data-prod`)는 두 사이트가 함께 쓰는 운영 데이터로 적고, 「운영이 이미 이 커밋인지」와 되돌리기 요약은 `viamedia.anglican.kr`에서 읽는다. `bible.anglican.kr`의 호환 검사가 정식 태그로 실행되도록 build 잡의 체크아웃에 태그 받기를 적었다.
- `deploy-dev.yml`의 실행 단추는 `dev`(기본)와 `release/2.0`을 고른다.
- `scripts/publish_release.sh`에 `MAKE_LATEST=false`를 더했다. 2.4.x의 정식 Release를 손으로 만들 때 3.x의 Release를 「Latest」로 남긴다.
- 대표 주소(`index.html`의 `canonical`, `og:url`, `og:image`, 구조화 데이터, `robots.txt`, `routing.js`의 화면별 대표 주소)와 북마크 공유 링크(`SITE_BASE`)를 `viamedia.anglican.kr`로 바꾸고, 이 일곱 자리가 같은 출처인지 보는 유닛 시험을 더했다.
- ADR-114를 쓰고, 바뀐 ADR(089, 051, 072, 061, 011, 029)과 `CLAUDE.md`의 브랜치 표, `docs/workflow.md`(「다음 버전의 브랜치」를 「2.4.x의 브랜치」로), 주제 문서, README, `security-audit.md`를 전환한 뒤의 모습으로 고쳤다.

## 확정 · 근거

- **사용자 결정(2026-12-26)**: `bible.anglican.kr`에는 3.0을 배포하지 않는다. 브랜치는 `dev`를 `release/2.0`으로, `release/3.0`을 `dev`로 이름을 바꾼다. 그때 `main`이 `viamedia.anglican.kr`에 배포되게 고친다. 이전 안내를 숨긴 2.4.3을 먼저 지금의 방식으로 `bible.anglican.kr`에 배포한다(2.4.3은 2026-12-26에 배포를 마쳤다). 설계는 같은 날 승인됐다.
- **ADR 본문에는 날짜와 출처를 적지 않았다**(`docs/writing.md` 「ADR의 틀」). 사용자 결정의 날짜는 이 원장과 「검토한 대안」에 남겼다.
- **공개 저장소에 적지 않은 것**: 서버 설계의 세대 정리, PC에 남은 옛 배포 스크립트로 생길 수 있는 일, seoul에 설치하는 차례의 까닭은 서버의 약점이나 운영 절차라 ADR-114에 옮기지 않고 서버 설계를 가리키기만 했다.

### 주소 분류

`git grep -n 'bible\.anglican\.kr'`(원장과 `docs/archive`는 뺐다)로 찾은 자리를 나눴다.

| 분류 | 자리 |
| --- | --- |
| 바꿨다 | `index.html`(넷), `robots.txt`, `js/app/routing.js`(둘), `js/app/bookmark-core.js`의 `SITE_BASE`와 주석, `js/app/bookmark-select.js`의 주석, `README.md`의 배포 주소, 워크플로 넷, 공유 링크 시험(`bookmark.test.js`, `test_bookmark_select_delete.py`), ADR-029의 `SITE_BASE` 값 |
| 두 주소를 함께 알아야 해서 남긴다 | `js/drive-sync.js`와 `js/sync/debug-log.js`의 `_PROD_HOSTS`(두 사이트의 사용자가 같은 동기화 파일을 써야 한다), 그 시험(`drive-sync.test.js`, `debug-log.test.js`, `helpers.test.js`의 `isDevHost`), 운영용 OAuth 클라이언트와 가상 호스트의 비밀값 파일 설명(ADR-017 37행, `architecture.md` §9), 애널리틱스 웹 스트림의 주소(`docs/topics/platform.md`. 바꾸는 것은 사용자) |
| 옛 주소를 가리키므로 남긴다 | `js/app/install.js`의 `?from=bible` 주석과 `test_install_guide.py`(옛 주소의 이전 안내로 온 사용자), ADR-008 §6, `js/app.js`의 옛 해시 주소 예 |
| 기록이라 남긴다 | ADR-011의 2단계 구현 메모, ADR-052, 063, 070의 운영 예시 표, ADR-051과 ADR-072의 요약과 표(절 머리에 「3.0부터는 `viamedia.anglican.kr`로 읽는다」를 더했다), `docs/design/church-finder.md`, `drive-sync-redesign.md` |
| 시험의 운영 주소 예라 남긴다 | `sw.test.js`, `helpers.test.js`의 버전 줄(`versionFooter`, `releaseUrl`, `shownVersion`), `install.test.js`, `routing.test.js`, `gtag-init.test.js`, `dev-seed.test.js`, `storage.test.js`, `shell_revisions.test.js`, `tab-history.test.js`, `church-map*.test.js`, `workflows.test.js`의 흐름 표기 예. 두 주소 모두 운영이라 동작이 같다 |
| 구현할 때 바꿀 것 | `docs/design/prayer-reminders.md`의 알림 주소와 VAPID `sub` 예. 기도 알림은 옮긴 뒤에 시작하므로 그 설계를 구현할 때 `viamedia.anglican.kr`로 쓴다 |

- `privacy.html`에는 사이트 주소가 없어 바꿀 것이 없다. 처리방침의 주소를 바꾸는 일은 Google 동의 화면의 설정이다(사용자).
- `js/gtag-init.js`의 `cookie_domain`은 바꾸지 않는다. 이미 `"none"`이라 쿠키를 연 호스트에만 저장하므로 두 사이트의 쿠키가 섞이지 않는다. 서버 저장소 README 「운영 보안 후속」의 `_ga` 문장도 고칠 것이 없다.

### 두 상태의 워크플로

| 워크플로 | 머지한 뒤 이름을 바꾸기 전(`dev`는 2.4.x, 새 워크플로는 `release/3.0`에만) | 이름을 바꾼 뒤(`dev`는 3.x, `release/2.0`은 2.4.x) |
| --- | --- | --- |
| `deploy-dev.yml` | dev의 push와 실행 단추는 dev에 있는 옛 파일로 돈다. `release/3.0`의 머지는 배포를 시작하지 않는다 | dev의 push가 3.x를 dev.anglican.kr에 배포한다. 실행 단추로 `release/2.0`을 고르면 그 브랜치의 옛 `.github/server-commit`과 서버 스크립트로 배포한다 |
| `deploy-prod.yml` | main은 바뀌지 않아 돌지 않는다. main을 2.x로 push하면 새 수신 스크립트가 거절한다 | main을 dev(3.0)로 앞당기면 그 커밋의 새 파일이 `viamedia.anglican.kr`에 배포한다 |
| `deploy-data-prod.yml` | dev의 옛 파일과 옛 서버 커밋으로 돈다. 전환하는 동안 실행하지 않는다 | 새 파일과 새 서버 커밋으로 두 사이트를 확인한다 |
| `rollback.yml` | dev의 옛 파일로 돈다. 전환하는 동안 실행하지 않는다 | `app-prod`는 `viamedia.anglican.kr`, `data-prod`는 운영 데이터를 되돌린다 |
| `test.yml`, `ledger.yml`, `e2e.yml`, `engine-data.yml` | `release/3.0`의 push와 PR에서 새 시험으로 돈다 | `dev`와 `release/X.Y`(`release/2.0`)를 받으므로 그대로 돈다 |

- 이름을 바꾼 뒤 `release/2.0`에 남는 옛 워크플로 가운데 실행 단추가 있는 것(`deploy-dev.yml`, `deploy-data-prod.yml`, `rollback.yml`, `e2e.yml`, `engine-data.yml`, `sync-data.yml`)은 `ref=release/2.0`으로 시작할 수 있다. 그래도 운영을 바꿀 수 없다. 배포 키가 있는 환경(`build`, `dev`, `prod`, `data-prod`)은 dev나 main에서만 키를 꺼내고, `deploy-dev.yml`은 첫 단계에서 dev가 아니면 멈춘다.
- `test.yml`, `e2e.yml`, `engine-data.yml`, `ledger.yml`과 훅은 고치지 않았다. 모두 `dev`와 `release/[0-9]+.[0-9]+`를 받는다. 다만 주석이 `release/X.Y`를 「다음 버전의 브랜치」라고 부르는 곳이 남았다(동작에는 영향이 없다).

### 설계와 다르게 한 것

- `privacy.html`: 설계의 표에 있으나 사이트 주소가 없어 고치지 않았다.
- 2.4.x의 정식 Release는 dev의 `publish_release.sh`와 `prune_prereleases.sh`로 만든다(`docs/workflow.md` 「2.4.x의 브랜치」). `release/2.0`의 스크립트는 `MAKE_LATEST`를 몰라 그대로 쓰면 2.4.x가 「Latest」가 된다. 설계에는 「Latest로 만들지 않는 선택」만 있었다.
- 설계에 없던 것: `deploy-data-prod.yml`의 체크아웃에 `fetch-tags: true`(`bible.anglican.kr`의 호환 검사가 정식 태그를 읽는다. `fetch-depth: 0`이 이미 태그를 받지만 적어 둔다), 대표 주소 일곱 자리가 같은 출처인지 보는 시험, `docs/topics/cache-release.md`, `platform.md`, ADR-029, `docs/changes/README.md`의 브랜치 이름.

## 검증

- 유닛: `node --test tests/unit/*.test.js` 3816개 통과(처음 실행에서 `strip_deploy`가 이 작업 폴더에 `node_modules`가 없어 실패했고, `npm ci --ignore-scripts` 뒤 그 파일 17개 통과). `npm run typecheck` 통과.
- `publish_release.test.js`: 새 시험(`MAKE_LATEST=false`, 잘못된 값, pre에 `true`)을 먼저 쓰고 실패를 본 뒤 스크립트를 고쳐 14개 통과.
- 대표 주소 시험: `robots.txt`만 옛 주소로 되돌리면 실패하는 것을 봤다.
- `workflows.test.js` 225개 통과. 고친 워크플로 넷은 YAML로 읽힌다(`yaml.safe_load`). `actionlint`는 이 PC에 없어 돌리지 않았다. 워크플로는 실행해 보지 않았다.
- e2e: `tests/e2e/test_bookmark_select_delete.py` 12개 통과(다른 포트에서, 공유 링크 시험 포함).
- 문서 검사 `tests/unit/docs-*.test.js` 통과. 문장 검사(`prose.py lint --changed origin/release/3.0`)의 확정 위반을 고쳤다.

## 갱신한 문서

- `docs/decisions/114-viamedia-release.md`: 새 ADR
- `docs/decisions/089-next-version-branch.md`: 상태, §1, §4, §5에 ADR-114가 대체한 것
- `docs/decisions/051-dev-and-main-branches.md` §1, `072-merge-starts-deploy.md` §1, §5, §7, `061-separate-app-and-data-deploys.md` §4와 데이터 링크 표, `011-bookmark-sync.md`의 운영 주소, `029-mobile-tab-bar.md`의 `SITE_BASE`
- `docs/architecture.md`: §1의 도메인, 배포 그림, §8, 부록 A에 ADR-114
- `CLAUDE.md`: 브랜치 표와 작업 흐름, 데이터 링크, 2.4.x의 배포
- `docs/workflow.md`: 「2.4.x의 브랜치」(「다음 버전의 브랜치」를 바꿈), CI 목록, `publish_release.sh`
- `docs/topics/cache-release.md`, `docs/topics/sync.md`, `docs/topics/platform.md`
- `README.md`, `.claude/commands/security-audit.md`, `tests/README.md`, `docs/changes/README.md`

## 리뷰 반영

PR 전 리뷰(superpowers `requesting-code-review`, 설계 §4 표와 #1245 이슈의 체크리스트 대조) 1회차. 중요 1건, 작은 것 8건.

- 중요: `docs/workflow.md`의 2.4.x Release 명령을 `release/2.0` 작업 폴더에서 실행하면 그 브랜치의 옛 `publish_release.sh`가 `MAKE_LATEST`를 무시해 2.4.x가 「Latest」가 된다. 스크립트를 `origin/dev`에서 꺼내 실행하고, 끝난 뒤 「Latest」를 확인하는 명령을 더했다. CLAUDE.md, ADR-114 §5, `cache-release.md`도 같이 고쳤다.
- `release/2.0`의 옛 워크플로가 실행 단추로도 시작할 수 있음을 위 표의 아래 줄에 바르게 적었다.
- `docs/workflow.md`의 REST PR 명령과 README의 데이터 호환 검사 브랜치를 고쳤다.
- ADR-114 §4와 ADR-061 §4에서 운영에 배포할 때의 검사(배포한 태그)와 데이터 저장소 CI의 미리 알리는 검사(`release/2.0`의 끝)를 나눠 적었다.
- ADR-114 §6과 `platform.md`의 애널리틱스 문장을 설계에 있는 만큼(같은 측정 ID, 설정은 사용자)으로 줄였다.
- 주소 분류에 빠진 줄을 더했다.
- 2.4.x Release 뒤 pre-release 정리를 `docs/workflow.md`에 더했다.
- ADR-114의 상태는 「머지 전에 할 일」 3으로 전환하는 날 바꾼다.
- 넘긴 것: `release/2.0`의 옛 서버 커밋이 seoul의 새 수신 스크립트와 맞는지, `promote-build`가 `viamedia`를 읽는지(서버 저장소의 PR), 공유 데이터의 `sitemap.xml`(데이터 저장소), 이름을 바꿀 때의 push 이벤트와 보호 규칙(설계 §10, 전환하는 날 확인).

PR 뒤 `/code-review high --fix --include-pre-existing --include-nits` 1회차. 중요 1건, 작은 것 5건을 모두 고쳤다.

- 중요: `docs/workflow.md`의 2.4.x Release 명령이 원장이나 `tag_title`이 없어도 멈추지 않아, 빈 노트와 제목 없는 태그로 Release를 만들 수 있었다. 노트와 제목을 먼저 받고 실패하면 멈추게 했다. `GH_TOKEN`도 셸에 `export`하지 않고 명령마다 준다.
- ADR-114 「배경」의 근거(디자인은 ADR-088, 이름은 ADR-090), `tests/README.md`의 `bookmark.test.js` 건수(179)와 설명, 워크플로 머리 주석의 긴 줄, `workflows.test.js`의 원장 검사 시험을 `release/2.0` 기준으로 고쳤다.

`/code-review` 2회차. 중요 1건, 작은 것 2건을 고쳤다.

- 중요: 1회차의 고침은 실패한 줄만 끝내고 다음 줄의 Release 만들기를 막지 못했다. 커밋이 40자인지, 원장과 `tag_title`을 읽었는지를 `if`의 조건에 두고 Release, 「Latest」 확인, pre-release 정리를 그 안에 넣었다. 커밋을 비우고 실행하면 `gh`를 부르기 전에 멈추는 것을 봤고, 원장이 없는 버전에서 `release_notes.py`가 종료 코드 3으로 끝나는 것을 봤다.
- 자리 표시 `<배포한 커밋 40자>`가 bash의 리디렉션으로 읽히던 것을 맨 위의 변수(`version`, `commit`)로 바꿨다. `deploy-prod.yml` 머리 주석의 긴 줄을 나눴다.

`/code-review` 3회차. 지적 없음.

`release/3.0`(`13e241f6`, dev를 합친 #1303 PR과 설치 안내 #1301 PR이 들어간 커밋)을 merge로 받았다.

- 충돌은 `docs/architecture.md` 부록 A의 ADR 표 한 곳이었다. 113 다음에 114를 두었다.
- 합친 쪽의 새 주소 안내(ADR-113, 2.4.x에만 두고 3.0에서는 뺐다)와 #1267 PR의 이식(`routing.js`의 다시 그리기, `overlay.js`)은 이 PR이 바꾼 대표 주소, 워크플로, 시험, 문서와 겹치지 않는다. `install.js`의 옮겨 온 표시(`?from=bible`)는 옛 주소를 가리키는 것이라 그대로 둔다(「주소 분류」).
- 서버 세션이 알린 2.4.x의 손 배포 명령 이름(`deploy.sh bible`, 되돌리기는 `deploy.sh rollback bible`)을 `CLAUDE.md`, `docs/workflow.md` 「2.4.x의 브랜치」, ADR-114 §3과 §7, `rollback.yml` 머리 주석에 적었다.
- 합친 뒤 유닛 3819개와 타입 검사가 통과했다. 데이터 서브모듈은 합친 쪽의 `2c85804`로 받았다. e2e `test_bookmark_select_delete.py` 12개가 다시 통과했다. 문장 검사의 확정 위반은 없다.

전환하는 날(2026-12-27), seoul에 새 수신 스크립트를 설치하고 서버 저장소의 #47 PR을 머지한 뒤 「머지 전에 할 일」 2와 3을 했다.

- `.github/server-commit`을 서버 저장소 main의 머지 커밋 `c2130f07`로 바꿨다.
- ADR-114의 상태를 「승인됨 — 구현 완료(2026-12-27)」로 바꿨다.
- 서버 README와 다르던 비상 경로의 서술을 맞췄다. `docs/architecture.md`의 손 배포 명령에서 `deploy.sh prod`와 `promote`가 옮기는 링크를 `/var/www/viamedia`로 고치고 `deploy.sh bible`과 `rollback bible`을 더했다. `docs/workflow.md`의 비상 경로에는 `prod`가 `viamedia.anglican.kr`이고 2.4.x의 두 명령은 늘 쓰는 명령이라고 적었다.
