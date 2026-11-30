---
pr: 715
date: 2026-11-30
branch: feat/deploy-prod
title: "feat: 정식 Release를 내면 운영에 배포하는 CI"
---

## 요약

정식 Release(`X.Y.Z`)를 내면 CI `deploy-prod.yml`이 그 태그의 dev 빌드를 운영에 낸다(ADR-064). 지금까지 사람이 로컬에서 실행하던 `deploy.sh promote`를 자동으로 하는 것이다. 운영을 바꾸는 쪽은 서버 저장소의 `deploy.sh promote-ci`와 seoul의 수신 스크립트 `bible-prod-promote`이고, 서버 저장소 PR(common-bible-server#18)이 함께 들어간다. ADR-052 §4의 「운영 배포는 사람이 한다」를 ADR-064가 대체한다.

## 확정 · 근거

- 사용자 결정(2026-11-30): GitHub에 정식 Release가 생기면 운영에 배포한다. `deploy.sh promote`가 하던 일을 자동으로 하는 것이 목적이다.
- 사용자 결정(2026-11-30, 리뷰 뒤): dev 키와 운영 키가 함께 샐 때 남는 경우를 정확히 적고, 버전 태그를 관리자만 다루게 저장소 규칙을 둔다. 선택지는 서술만 바로잡기, 서술과 태그 규칙, 서버가 직접 빌드하기(ADR-064 검토한 대안 4)였다. 운영에 나가지 못한 Release는 dev에 다음 빌드를 올리기 전에 고쳐 다시 돌리거나 지운다는 수칙을 ADR-064 §2, `workflow.md`, `CLAUDE.md`에 두었다.
- 구현하며 정함
  - 운영용 키를 dev 키와 따로 두고, 수신 스크립트 하나만 실행하게 묶는다. 운영 계정(`anglican`) 키를 CI에 주지 않는 까닭은 ADR-052 검토한 대안 9와 같다.
  - 수신 스크립트가 실행기를 믿지 않고 GitHub에서 main과 태그를 직접 읽는다. 키가 새어도 main과 정식 태그가 가리키고 dev에 올라가 있는 빌드 말고는 운영에 낼 수 없다. 서버에서 직접 빌드하는 안은 운영 서버에 앱 저장소의 기록과 빌드 도구를 두어야 해 버렸다(ADR-064 검토한 대안 4).
  - 실행기는 zip을 올리지 않고 빌드 폴더 이름과 파일 목록만 보낸다. 운영은 dev 빌드 폴더를 가리키기만 하므로 올릴 것이 없다.
  - 검증이 실패해도 자동으로 되돌리지 않고, 운영 데이터의 promote도 Release에 묶지 않는다. 손으로 하는 promote와 같다.
  - 환경 `prod`에 승인자를 두지 않는다. Release를 내는 것이 이미 사람의 확인이다.
- 일부러 바꾸지 않은 것: 손으로 하는 `deploy.sh promote`와 `rollback prod`는 그대로 둔다. CI를 쓸 수 없을 때와 되돌릴 때 쓴다.
- 처음 쓰는 때: Release 이벤트는 태그가 가리키는 커밋의 워크플로를 실행하므로, 이 PR이 들어간 dev 커밋을 운영에 내는 릴리스부터 돈다. 그 전에 서버 저장소 PR 머지, seoul 설치, 환경 `prod` 만들기를 마쳐야 한다(서버 저장소 README 「CI가 운영에 내기」). ADR-064의 상태는 그때 구현 완료로 바꾼다.

## 검증

- 수신 스크립트: 경로만 바꾼 사본을 임시 폴더의 가짜 `/var/www`와 가짜 GitHub 저장소(annotated 태그, lightweight 태그, 다른 커밋의 태그)로 돌렸다. 44건 통과(잘못된 이름, main이 아닌 커밋, 태그 없음, 태그가 다른 커밋, GitHub를 읽지 못함, dev가 다른 빌드, 빈 목록, 목록과 다른 파일, 폴더에 더 있는 파일, `version.json`의 버전이 다름, 빌드 폴더 자리의 심볼릭 링크, 성공과 `bible-previous`, 옛 빌드 정리, 다시 실행, dev가 다음 빌드로 옮겨진 뒤 다시 실행, 목록 만들기 실패, 확인 중 운영 링크가 바뀜, 지우지 못하는 옛 빌드). 진짜 GitHub(main과 태그 2.2.10이 `29fff01`)로도 한 번 통과했다. 확인 12곳을 하나씩 지운 변이는 모두 테스트가 잡았다.
- `deploy.sh promote-ci`: 가짜 `ssh`로 수신 스크립트 사본을 실행해 끝까지 돌렸다. 태그 2.2.10을 체크아웃한 폴더에서 빌드하고, 첫 SSH 연결 오류 뒤 20초 뒤에 다시 보내 운영 링크를 옮기고, 실제 bible.anglican.kr의 11종 검증을 통과했다(지금 운영이 2.2.10-29fff01). `EXPECT_VERSION` 없음과 형식 오류, 태그가 체크아웃한 커밋이 아님, 태그가 main이 아님, 서버가 거절(exit 3, 다시 시도하지 않음), 키 거절(exit 255, 다시 시도하지 않음)도 멈추는 것을 보았다.
- `deploy.sh dev-ci`: SSH 재시도를 함수(`ci_send`)로 꺼낸 뒤 af5aa43을 가짜 `ssh`로 보내 실제 dev.anglican.kr 검증까지 통과했다.
- `shellcheck`: 새 스크립트는 경고 없음. `deploy.sh`의 경고 둘은 `origin/main`에도 있다.
- 저장소 규칙 `version-tags-admin-only`: 대상 `refs/tags/*.*.*`, 만들기·옮기기·지우기 제한, 예외는 저장소 관리자와 조직 관리자. 만든 뒤 API의 `current_user_can_bypass`가 `always`라 사용자 계정의 `prerelease.sh`와 Release 만들기는 막히지 않는다. CI는 태그를 만들지 않는다(워크플로와 스크립트에서 확인). 쓰기 권한만 있는 계정으로 막히는지는 그런 계정이 없어 시험하지 못했다.
- `node --test tests/unit/docs-*.test.js` 23건 통과. 워크플로 YAML을 읽어 단계를 확인했다. GitHub에서 실제로 Release를 받아 도는 것은 seoul 설치와 환경 `prod`를 마친 뒤 첫 릴리스에서 확인한다.

## 갱신한 문서

- `docs/decisions/064-release-deploys-prod.md`(새 ADR), `docs/architecture.md` 부록 A의 ADR 인덱스와 릴리스 명령
- `docs/decisions/052-build-ids-and-prereleases.md` 상태와 §4, `docs/decisions/051-dev-and-main-branches.md` §3의 5에 「ADR-064가 대체했다」
- `CLAUDE.md` 「데이터 수정과 릴리스」의 「앱」 5, `docs/workflow.md` 「릴리스」와 CI 목록, `docs/topics/cache-release.md` 「빌드 식별자와 pre-release」와 「결정」, `README.md`의 워크플로 목록

## 리뷰 반영

- 1회차(서버 #18, code-review xhigh): 운영이 이미 그 빌드인데 dev가 다음 빌드로 옮겨진 뒤 다시 실행하면 수신 스크립트가 「운영을 바꾸지 않았다」로 실패했다. 운영 링크를 한 번 읽어, 이미 그 빌드면 dev 확인을 건너뛰고(파일 대조는 그대로) 아무것도 옮기지 않게 고쳤다. 같은 회차에 `git ls-remote`가 stdin을 받지 않게 하고, 링크 둘을 옮긴 뒤에 출력하고, `ci_send`가 ssh 실패와 원격 거절을 다른 문구로 알리게 했다. 되돌린 뒤 Re-run 하면 되돌린 빌드를 다시 내므로 `deploy-prod.yml` 주석, ADR-064 §3, `workflow.md`에 하지 말라고 적었다.
- 1회차(이 PR, code-review medium): 환경 `prod`의 태그 규칙 `*.*.*`는 pre-release 태그에도 맞는다고 `deploy-prod.yml` 주석과 ADR-064 §1에 적고, ADR-051 §4의 확인 표에 `promote-ci`를 더했다. `data/README.md`의 운영 배포 안내(손 promote)는 데이터 저장소 몫이라, seoul 설치를 마친 뒤 데이터 저장소에서 고친다.
- 2회차(서버 #18, code-review xhigh, 중요 지적 없음): 폴더의 파일 목록을 만들지 못하면 exit 3, 파일을 대조하는 동안 손으로 운영 링크를 바꿨으면 덮어쓰지 않고 멈춤, 옛 빌드를 지우지 못해도 운영 검증까지 가게 했다. 잠금 파일이 누구나 쓰는 폴더에 있는 것은 `bible-dev-receive`에도 있던 문제라 서버 README 「운영 보안 후속」에 남은 일로 적었다.
- 1회차의 남은 지적(사용자 결정, 위 「확정 · 근거」): dev 키와 운영 키가 함께 새고 태그가 가리키는 커밋의 빌드 폴더가 seoul에 없으면 「정상 dev 배포가 멈춰 알아챈다」가 맞지 않았다. 살펴보니 쓰기 권한만으로 main 커밋에 새 버전 태그를 달아도 같은 일이 되고, 태그를 달아 두 환경의 자격증명을 꺼낼 수도 있었다. 저장소 규칙 `version-tags-admin-only`를 만들고 ADR-064 §2와 대안 4, 대안 8을 고쳤다.
