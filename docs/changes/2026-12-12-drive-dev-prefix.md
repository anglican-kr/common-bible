---
date: 2026-12-12
branch: feat/drive-dev-prefix
pr: 921
title: "feat: 개발 주소의 드라이브 동기화 파일을 dev-sync.json으로 나누기"
---

## 요약

운영 주소(`bible.anglican.kr`)가 아닌 곳에서는 드라이브의 `dev-sync.json`과 동기화한다. dev와 운영이 한 구글 클라우드 프로젝트를 써서 같은 계정이면 같은 appDataFolder의 `sync.json`을 함께 읽고 쓰던 것을 나눈다. 드라이브 동기화 재설계를 dev에서 시험하기 전에 먼저 낸다.

- `js/drive-sync.js`: 클라이언트 ID와 같은 기준으로 `window._syncFileName`을 정한다.
- `js/sync/transport.js`: `findSyncFileId`의 질의와 `uploadSyncFile`의 새 파일 이름이 부를 때마다 `_driveFileName()`으로 그 이름을 읽는다(없으면 `sync.json`).
- `js/sync/state-machine.js`: 캐시한 파일 식별자에 그 파일의 이름을 식별자와 함께 적고(`bible-drive-cache-file-name`, 없거나 다른 식별자의 것이면 `sync.json`), 페이지의 이름과 다르면 캐시를 버린다. 이것이 없으면 이미 연결한 dev 기기는 캐시한 운영 `sync.json`의 식별자로 계속 동기화하고, 「파일도 삭제」가 그 운영 파일을 지운다.

## 확정 · 근거

- **사용자 결정**(2026-12-12): dev와 운영이 한 프로젝트를 쓰는 것은 의도한 것이다. 개발 환경의 드라이브 파일 이름에 `dev-` 접두사를 붙이고, 재설계보다 먼저 작은 PR로 낸다.
- **Claude 판단**: 운영 주소의 판단은 클라이언트 ID를 고르는 `_IS_PROD_HOST`와 같게 한다. 파일 이름은 페이지가 `window`에 정하고 transport가 부를 때 읽는다(클라이언트 ID를 `window._syncClientId`로 넘기는 방식과 같다). 도우미 이름을 `_driveFileName`으로 한 것은 시험이 transport를 스크립트로 불러올 때 같은 이름의 전역 함수가 `window._syncFileName` 값에 덮이기 때문이다.
- 일부러 하지 않은 것: 이미 운영 `sync.json`과 섞인 dev 데이터는 나누지 않는다. 옛 판의 dev 기기는 계속 `sync.json`을 쓴다(그 판이 업데이트될 때까지).

## 검증

- 유닛 `node --test tests/unit/*.test.js` 통과(새 시험 transport 27: dev 이름으로 찾고 만들기, 정하지 않았으면 `sync.json`). 고치기 전에 이 시험이 실패하는 것을 확인했다. state-machine 90(운영 파일의 식별자를 캐시한 dev 기기는 캐시를 버리고 다시 찾으며, 「파일도 삭제」가 운영 파일을 지우지 않는다)과 91(이름 기록과 다른 식별자는 버리고, 같은 식별자는 그대로 쓴다)도 고치기 전에 실패했다. `npm run typecheck` 통과.
- e2e `test_drive_sync.py`, `test_drive_sync_ios.py` 32건 통과(작업 폴더 서버, 포트 8092). 시험 서버는 localhost라 `dev-sync.json`을 쓴다.

## 갱신한 문서

- `docs/decisions/011-bookmark-sync.md`: 결정에 「개발 주소의 파일 이름」
- `docs/topics/sync.md`: 「지금 동작」에 개발 주소의 파일 이름과 캐시의 파일 이름
- `docs/architecture.md`: 영속 데이터 표에 `bible-drive-cache-file-name`

## 리뷰 반영

- 1회차(로컬 코드 리뷰, medium): important 둘과 사소한 하나를 고쳤다.
  - 이미 연결한 dev 기기는 캐시한 운영 `sync.json`의 식별자를 계속 써서 찾기를 거치지 않았다. 캐시에 파일 이름(`bible-drive-cache-file-name`)을 함께 적고, 페이지의 이름과 다르면 캐시를 버린다. 이름이 적히지 않은 옛 캐시는 `sync.json`으로 읽어 운영 기기는 그대로다.
  - 같은 까닭으로 그 기기의 「파일도 삭제」가 캐시한 운영 파일을 지울 수 있었다. 캐시를 버리므로 지울 목록에 들지 않는다(state-machine 시험 90, 고치기 전에 실패 확인).
  - `findSyncFileId`의 주석을 고쳤다.
- 2회차(로컬 코드 리뷰, high): important 하나와 주석 둘을 고쳤다.
  - 옛 판(되돌린 dev, 업데이트 전의 탭)은 캐시를 지울 때 이름 기록을 남기고, 다시 찾은 운영 `sync.json`의 식별자만 적는다. 그러면 새 판이 남은 `dev-sync.json` 이름을 믿고 운영 파일과 동기화하고 「파일도 삭제」가 그 파일을 지운다. 이름 기록에 식별자를 함께 적고(JSON `{name, fileId}`), 캐시한 식별자와 다르면 `sync.json`으로 읽는다(state-machine 시험 91, 고치기 전에 실패 확인).
  - `findSyncFileId`와 `_syncCycle`의 주석에 남은 `sync.json`을 페이지의 파일 이름으로 고쳤다.
  - 남은 주석 두 곳(`deleteRemoteFile`, `drive-sync.js`의 「파일도 삭제」 설명)도 페이지의 파일 이름을 가리키게 고쳤다(컨트롤러).
  - 기본값(`sync.json`)을 정하는 곳을 하나로 합쳤다(사용자 지시). `transport.js`가 `driveFileName`을 내보내고 상태 기계는 `T.driveFileName()`을 부른다. 그래서 캐시가 적는 이름과 찾고 만드는 파일의 이름이 어긋날 수 없다. 시험의 transport stub도 같은 이름을 시험의 `window._syncFileName`에서 읽는다. stub이 이름을 무시하게 바꾸면 시험 90과 91이 실패하는 것을 확인했다.
