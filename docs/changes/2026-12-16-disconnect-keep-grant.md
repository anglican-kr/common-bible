---
date: 2026-12-16
branch: fix/disconnect-keep-grant
pr: 969
title: "fix: 한 기기의 연결 해제가 다른 기기의 연결까지 해제하던 문제"
---

## 요약

한 기기에서 구글 드라이브 연결을 해제하면 같은 계정으로 연결한 다른 기기의 연결도 해제되었다. 연결 해제가 끝에 구글의 토큰 취소(`/revoke`)를 호출했기 때문이다. 이제 연결 해제는 이 기기의 토큰만 지우고 구글의 토큰 취소는 호출하지 않는다.

- 「파일 유지」와 「파일도 삭제」 모두 다른 기기는 그대로 동기화한다(ADR-081 §6의 「연결 해제는 그 기기만 동기화를 멈춘다」).
- 모든 기기의 연결을 한 번에 끊으려면 구글 계정의 권한 관리에서 이 앱의 권한을 회수한다. 개인정보 처리방침 5번 항목에 이미 적혀 있다.

## 확정 · 근거

- **원인.** 사용자가 아이폰과 PC를 같은 계정으로 연결한 뒤 아이폰에서 연결을 해제하자 PC의 연결도 해제되었다(사용자 보고 2026-12-16). 연결 해제의 두 경로(`state-machine.js signOut`, `deleteRemoteFile`)는 끝에 이 기기의 액세스 토큰으로 구글의 토큰 취소를 호출했다. 구글 OAuth 문서 「Token revocation」은 취소가 그 프로젝트에 준 범위를 모두 없애고 이미 발급한 액세스 토큰과 갱신 토큰을 모두 무효로 한다고 적는다("Revocation removes all OAuth 2.0 scopes previously granted to a project, invalidating any issued access or refresh tokens for all clients registered under that project."). 그래서 다른 기기는 다음 토큰 갱신에서 거절되고(`SILENT_REFRESH_INVALID`) 동의가 필요한 상태(`NEEDS_CONSENT`)로 바뀌어 연결 단추를 보였다. 이 동작은 2026-05의 PKCE 전환(ADR-011 Phase 2h) 때부터 있었다.
- **고친 방법.** 연결 해제는 구글의 토큰 취소를 호출하지 않는다. 메모리의 액세스 토큰과 IndexedDB의 갱신 토큰을 지우는 것은 그대로다. 구글에는 기기 하나의 토큰만 취소하는 방법이 없다. 결정은 ADR-081 §6에 옮기고, ADR-011 Phase 2h의 「revoke 경로」에 대체되었다고 적었다. 쓰지 않게 된 `transport.js revokeToken`은 지웠다.
- **대가.** 기기에서 지운 갱신 토큰은 구글에서 유효한 채로 남고, 여섯 달 동안 쓰지 않으면 만료된다. 그 전에 기기에서 빼낸 토큰이 있으면 사용자가 권한을 회수할 때까지 쓸 수 있다. 연결할 때마다 새 갱신 토큰이 생기고, 한 계정에서 이 앱의 토큰이 100개를 넘으면 구글이 가장 오래된 것을 무효로 한다. 버린 두 방법(지금처럼 취소, 다른 기기의 파일이 없을 때만 취소)은 ADR-081 「검토한 대안」에 있다. 고친 방법은 Claude가 정했고 사용자가 바꿀 수 있다.
- 콘텐츠 보안 정책(CSP, `index.html`)의 `connect-src`에서 `oauth2.googleapis.com`을 뺐다. 토큰 교환은 같은 출처의 `/oauth/token`으로 가므로, 이 주소로 가는 요청은 토큰 취소뿐이었다. 서버는 CSP 헤더를 보내지 않는다(`docs/architecture.md` 「콘텐츠 보안 정책」). 서비스 워커가 캐시하지 않는 주소 목록(`sw.js`와 `transport.js`의 `DRIVE_HOSTNAMES`)에는 남겨 둔다. 요청이 없으니 영향이 없다.

## 검증

- 새 e2e 시험 `test_drive_sync.py`의 `test_disconnecting_one_device_keeps_the_other_signed_in`(「파일 유지」와 「파일도 삭제」 두 경우). 같은 계정의 두 기기를 연결한 뒤 한 기기가 연결을 해제하고, 다른 기기가 북마크를 고쳐 올린다. 가짜 OAuth는 `/revoke`를 받으면 그 계정의 허가를 취소한 것으로 보고, 그 계정의 토큰 갱신에 400 `invalid_grant`, 드라이브와 `userinfo` 요청에 401을 답한다. 새로 동의하면 다시 허가한다.
  - 고치기 전의 코드에서 두 경우 모두 실패했다(다른 기기가 `NEEDS_CONSENT`, `/revoke` 요청 1건). 두 번 실행해 두 번 실패했다. 고친 뒤 통과한다.
- 유닛 3,058건 통과(24초), `npm run typecheck` 통과. `revokeToken`이 없어져 상태 기계 시험의 취소 확인을 빼고, 토큰을 버렸는지와 저장한 갱신 토큰을 지웠는지만 본다.
- e2e(포트 8095): 연결 해제와 「파일도 삭제」 관련 17건 통과(50초). 드라이브 요청을 가짜로 받는 경로가 바뀌어 `test_drive_sync.py` 전체 54건도 실행해 통과했다(3분 6초).
- PR 뒤 `/code-review medium --fix`가 두 건을 냈다. `coding-pitfalls.md`에 남은 「토큰을 폐기한다」 문장을 고쳤고, CSP의 `oauth2.googleapis.com`을 뺐다(위 「확정 · 근거」). CSP를 바꾼 뒤 `test_analytics_guard.py` 14건(15초)과 새 회귀 시험 2건(9초)이 통과했다. `csp.test.js`와 문서 검사도 통과한다.

## 실제 기기에서 확인할 것

dev에 배포한 뒤 실제 기기 둘에서 확인을 부탁드린다.

- 두 기기를 같은 계정으로 연결한 뒤 한 기기에서 연결을 해제한다(「파일 유지」든 「파일도 삭제」든). 다른 기기를 열면 연결된 채로 있고, 북마크를 고치면 동기화된다.
- 아직 업데이트하지 않은 기기(2.3.21까지)에서 연결을 해제하면 여전히 다른 기기의 연결도 해제된다. 확인은 두 기기 모두 이 빌드로 한다.

## 갱신한 문서

- `docs/decisions/081-per-device-sync-files.md`: §6에 연결 해제는 구글의 토큰 취소를 호출하지 않는다는 결정과 까닭, 「검토한 대안」에 버린 두 방법.
- `docs/decisions/011-bookmark-sync.md`: Phase 2h 「보안 모델」의 「revoke 경로」에 ADR-081 §6이 대체했다고 적었다.
- `docs/topics/sync.md`: 「지금 동작」에 「연결을 해제해도 구글의 허가는 취소하지 않는다」, 「파일도 삭제」의 토큰 문장.
- `docs/design/drive-sync-redesign.md`: 「파일도 삭제」의 6.
- `docs/architecture.md`: 외부 호출 그림의 `/revoke`, 상태 기계 그림의 「토큰 갱신·revoke」 줄, 「연결 해제」 두 곳.
- `README.md`: 동기화 시나리오 표의 `signOut()` 줄.
- `docs/coding-pitfalls.md`: 「파일도 삭제」의 해결에서 토큰을 폐기한다는 문장.
