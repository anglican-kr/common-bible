---
pr: 764
date: 2026-12-02
branch: fix/dev-release-link
title: "fix: dev의 버전 링크를 그 빌드의 릴리스 노트로"
---

## 요약

dev.anglican.kr에서 설정 맨 아래의 버전 줄이 GitHub의 앱 커밋으로 연결되던 것을, 그 빌드의 pre-release 노트(`2.3.6-9874180` 같은 `X.Y.Z-<앱 커밋>`)로 바꿨다. 업데이트 알림의 버전 링크도 dev에서는 아직 없는 정식 Release(`releases/tag/2.3.6`)를 열어 GitHub의 없는 페이지가 나왔으므로, 같은 규칙으로 바꿨다. 운영은 전처럼 그 버전의 Release다. ADR-063 §1을 고쳤다.

## 확정 · 근거

- 사용자 지시(2026-12-02): dev에 배포하면 버전 링크가 릴리스 노트가 아니라 커밋 로그로 가는 문제를 고친다.
- 링크를 만드는 일은 `helpers.js`의 `releaseUrl` 하나가 맡는다. dev 호스트(`sw.js`의 `IS_DEV`와 같은 셋)에서 앱 커밋을 알면 `releases/tag/<버전>-<앱 커밋>`, 아니면 `releases/tag/<버전>`, 버전을 모르면 Release 목록이다. pre-release의 이름은 서버 저장소 `prerelease.sh`가 배포한 `version.json`의 `app_commit`과 같은 값으로 짓는다.
- 업데이트 알림은 기다리는 새 서비스 워커에 묻는다. `sw.js`의 `GET_VERSION` 답(`versionReply`)에 자기 `version.json`의 `app_commit`을 더했다. 옛 서비스 워커는 앱 커밋을 답하지 않으므로, 그때는 전처럼 그 버전의 Release다.
- ADR-063 §1은 같은 방향 안의 고침이라 제자리에서 고쳤다. 「dev는 앱 커밋」은 「검토한 대안」 6으로 옮겼다.
- 한계: pre-release 없이 `deploy.sh dev`로 올린 시험 배포는 그 이름의 pre-release가 없어 링크가 없는 페이지를 연다. 지금 흐름에서는 dev 배포마다 pre-release를 만들므로 드물다(ADR-063 「검토한 대안」 6의 재검토 조건).
- 이미 dev에 올린 2.3.6-9874180은 옛 코드라 커밋으로 연결된다. 이 PR이 들어간 다음 dev 배포부터 바뀐다.

## 검증

- `node --test tests/unit/*.test.js` 2,191개 통과, `npm run typecheck` 통과.
- 유닛: 버전 줄의 dev 링크 기대값을 pre-release로 바꾸고, `releaseUrl`의 경우(dev와 로컬은 pre-release, 운영은 Release, 앱 커밋이 없거나 해시가 아니면 Release, 버전이 없으면 목록)를 더했다.
- 유닛: `sw.test.js`가 `GET_VERSION`의 답(`versionReply`)에 앱 커밋이 있는지 본다. 서비스 워커를 흉내 내는 e2e로는 이 답이 빠져도 알 수 없어서다(적대적 리뷰가 짚었다).
- e2e(작업 폴더 서버 8106): `test_update_toast.py`에 dev 호스트에서 새 서비스 워커가 앱 커밋을 답하면 링크가 그 pre-release인 경우를 더했다. `test_update_toast.py`와 `test_settings.py`를 돌려, 처음에는 커밋 링크를 기다리던 `test_settings.py`의 dev 버전 줄 시험 하나만 실패했다(76개 통과). 그 기대값을 pre-release로 고친 뒤 업데이트 알림 10개와 그 시험이 모두 통과했다.
- 적대적 리뷰(서브에이전트, Opus): 옛 서비스 워커와 새 앱이 섞여도 링크가 깨지지 않고(앱 커밋이 없으면 그 버전의 Release), 운영은 바뀌지 않으며, pre-release의 이름이 배포한 `version.json`의 앱 커밋과 같은 값임을 서버 저장소 스크립트로 확인했다.

## 갱신한 문서

- `docs/decisions/063-build-ids-everywhere-and-data-version.md`: §1의 표와 링크 설명, 요약, 「검토한 대안」 6.
- `docs/topics/cache-release.md`: 버전 줄의 링크 규칙과 업데이트 알림.
- `tests/README.md`: `helpers.test.js`의 설명.
