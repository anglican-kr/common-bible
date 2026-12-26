---
date: 2026-12-26
branch: feat/viamedia-prod-host
pr: 1256
title: "feat: viamedia.anglican.kr을 운영 주소로 인식"
---

## 요약

앱이 옮겨 갈 주소 `viamedia.anglican.kr`(#1245)에서 Google 로그인과 드라이브 동기화가 되게 했다. 앱은 `bible.anglican.kr`만 운영 주소로 인식해, 새 주소에서는 개발용 OAuth 클라이언트를 골라 로그인이 실패하고, 동기화 파일의 이름에 `dev-`를 붙여 사용자의 기존 기록을 읽지 못했다. 이제 두 주소를 모두 운영으로 인식한다.

이 PR은 #1245 이슈의 일부다. 주소를 옮기는 일(기기의 기록, 리다이렉트, 배포)은 그 이슈에 남는다.

## 확정 · 근거

- **사용자 결정(2026-12-26)**: 개발용 OAuth 클라이언트는 `dev.anglican.kr`, 운영용은 `bible.anglican.kr`과 `viamedia.anglican.kr`이 쓴다. Google Cloud Console에 이대로 등록되어 있다.
- 운영 주소의 판정은 세 가지를 함께 정한다. 클라이언트 ID, 동기화 파일의 `dev-` 접두어, 화면에 액세스 토큰을 내주는 `getAccessToken`(개발 주소에만 있다)이다. `sync/debug-log.js`가 콘솔에 로그를 찍을지도 같은 주소로 정한다.
- 구현하며 정함: 주소 목록을 `drive-sync.js`와 `sync/debug-log.js`에 하나씩 두고 유닛이 같은지 비교한다. `sw.js`의 `IS_DEV`와 `helpers.js`의 `DEV_HOSTS`가 쓰는 방식이다. 주소 두 개를 나누려고 모듈과 전역 이름을 더하지 않는다.
- 일부러 바꾸지 않은 것: 공유 링크(`bookmark-core.js`의 `SITE_BASE`), `canonical`과 `og:url`, `robots.txt`와 사이트맵은 그대로 `bible.anglican.kr`을 가리킨다. 검색과 공유의 대표 주소를 언제 바꿀지는 #1245 이슈에서 정한다. 새 주소에서 만든 공유 링크도 열린다.
- 고칠 것이 없던 곳: 개발 주소를 따로 적어 둔 기능(버전 줄, 디버그 도구, `sw.js`의 캐시 방식)은 목록에 없는 주소를 운영으로 다룬다. 지도 문서는 자기 출처로 부모를 확인하고(ADR-111), 네이버 지도의 「Web 서비스 URL」에는 새 주소가 이미 있다.

## 검증

- 유닛 `node --test tests/unit/*.test.js`: 3774개 통과. `npm run typecheck` 통과. 새 시험 셋은 코드를 고치기 전에 실패하는 것을 먼저 확인했다.
- Chromium에서 로컬 서버를 세 주소의 이름으로 열었다(이름 해석만 바꿈). `viamedia.anglican.kr`과 `bible.anglican.kr`은 운영용 클라이언트와 접두어 없는 파일 이름, `dev.anglican.kr`은 개발용 클라이언트와 `dev-`를 쓴다. 오류는 없었다.
- 운영용 클라이언트에 `https://viamedia.anglican.kr/`이 등록되어 Google 로그인 화면까지 넘어가는 것은 서버의 2.4.2 사본(같은 두 파일을 고친 것)에서 확인했다. 3.0 빌드를 새 주소에 배포해 실제 계정으로 로그인하고 동기화하는 것은 확인하지 않았다.
- 전체 e2e는 돌리지 않았다. 로컬 e2e의 주소는 바뀐 목록에 없어 동작이 그대로다.

## 갱신한 문서

- `docs/architecture.md`: OAuth 클라이언트를 등록한 주소, 새 주소가 아직 배포 대상이 아닌 것, 진단 로그의 마스킹을 지금 코드에 맞춤
- `docs/topics/sync.md`: 운영 주소의 목록
- `docs/decisions/011-bookmark-sync.md`, `docs/decisions/017-oauth-bff-proxy.md`, `docs/design/drive-sync-redesign.md`: 운영 주소와 비밀값 파일
- `docs/workflow.md`: 이슈와 PR 번호 뒤에 조사를 붙이지 않는 규칙(사용자 지시 2026-12-26)
- `tests/README.md`: 새 시험

## 리뷰 반영

1회차(`/code-review high`): 고쳐야 할 버그는 없었다. 이 PR 전부터 있던 문서의 오류 하나(진단 로그의 마스킹)와 자잘한 지적 넷(서버의 사본이 두 파일을 고친 것이라는 설명, 시험 표의 수, `sw.js`의 주석, 동기화 설계의 운영 주소)을 고쳤다. `viamedia.anglican.kr`의 nginx 설정이 서버 저장소에 없다는 지적은 그 저장소의 PR로 한다.
