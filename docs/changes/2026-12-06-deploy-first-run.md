---
date: 2026-12-06
branch: docs/deploy-first-run
pr: 836
title: "docs: 머지로 시작하는 배포의 전환을 마친 기록"
---

## 요약

머지로 시작하는 배포(ADR-072, #830)의 전환을 마쳤다. ADR-072의 상태를 구현 완료로 바꾸고, 주제 문서 「남은 일」의 전환 항목을 아직 실행해 보지 못한 것의 목록으로 줄였다. 이 PR은 문서만 바꾸므로, 머지했을 때 dev에 배포하지 않는지를 이 PR로 본다.

## 확정 · 근거

- **전환의 차례**(사용자 지시 2026-12-06): 서버의 수신 스크립트 설치, 서버 저장소 PR 머지, 앱 PR의 `.github/server-commit`을 서버 저장소 main의 커밋으로 바꿈, GitHub 설정(환경 다섯과 시크릿, 승인자, 태그 규칙), 앱 PR 머지, 데이터 저장소 PR 머지의 차례로 했다.
- **태그 규칙**: `version-tags-admin-only`에서 「만들기」 제한만 풀었다(사용자 결정 2026-12-06). 「옮기기」와 「지우기」 제한은 그대로다.
- **운영의 지금 빌드는 워크플로로 다시 배포할 수 없다.** 전환 전에 올린 빌드에는 `build_commit`이 없고, 새 수신 스크립트는 `build_commit`이 있는 빌드만 운영에 배포한다. 다음 운영 배포는 전환 뒤에 dev에 올린 빌드로 한다. 되돌리기의 대상으로는 그대로 쓸 수 있다.
- **`SYNC_DATA_PR_PAT`**: 토큰 값을 읽을 수 없어 환경 `sync`로 옮기지 못했다. 사용자가 환경에 넣고 저장소 시크릿의 것을 지운다. 그때까지는 저장소 시크릿의 것을 쓴다.
- **클라우드 세션 시험**은 하지 않고 전환했다. `docs/pending-decisions.md` 1-7의 선택지를 지금 상태에 맞게 고쳤다.

## 검증

- **첫 dev 배포**: #830의 머지 커밋(`bec1370`)에서 `deploy-dev.yml`의 실행 47660632754가 성공했다. 배포할지 정하는 잡이 배포하기로 정했고, 빌드, 배포와 검증이 통과했다. dev.anglican.kr의 `/version.json`에 `build_commit`이 그 커밋으로 적혔다. 2.3.13의 정식 태그가 이미 있어 pre-release는 만들지 않았다(잡의 안내 「정식 태그 2.3.13 이 이미 있어 pre-release를 만들지 않습니다」).
- **dev 되돌리기 두 번**: `rollback.yml`을 `app-dev`로 실행했다(실행 47661174762, 47661265083). 첫 실행 뒤 dev.anglican.kr이 앞 빌드(`build_commit` 없음)로, 두 번째 실행 뒤 처음 빌드(`bec1370`)로 돌아왔다. 운영은 그동안 바뀌지 않았다.
- **데이터 저장소**: dev 데이터의 되돌리기 실행 단추(`rollback-dev.yml`)를 머지했다. 실행해 보지는 않았다.
- `node --test tests/unit/docs-*.test.js` 통과.
- 실행해 보지 못한 것은 `docs/topics/cache-release.md` 「남은 일」에 적었다.

## 갱신한 문서

- `docs/decisions/072-merge-starts-deploy.md`: 상태를 구현 완료(2026-12-06)로.
- `docs/topics/cache-release.md` 「남은 일」: 전환 항목을 아직 실행해 보지 못한 것으로 바꿨다.
- `docs/roadmap.md` 「지금」 5번: 전환에서 첫 릴리스의 확인으로.
- `docs/pending-decisions.md` 1-7: 클라우드 세션 시험의 선택지.
