---
date: 2026-12-15
branch: feat/drive-sync-stage2
title: "feat: 동기화를 기기마다 기능별 파일로"
pr: 948
---

## 요약

드라이브 동기화 재설계의 2단계다(설계 `docs/design/drive-sync-redesign.md`, ADR-081 §1-§6, §8, §9, ADR-082 §2, 계획 `docs/design/drive-sync-redesign-stage2-plan.md`, #946).

- 모든 기기가 `sync.json` 하나를 함께 쓰던 동기화를 바꿨다. 기기마다 기능별 파일(북마크, 설정, 읽던 위치, 읽기 기록, 해마다의 읽은 때의 기록, 기기 정보)을 쓰고, 다른 기기의 파일과 `sync.json`은 읽기만 한다. 두 기기의 동기화가 서로의 변경을 덮던 문제(known-issues §42)가 없어진다.
- 동기화할 때마다 appDataFolder의 목록을 한 번 읽고 체크섬이 바뀐 파일만 받는다. 자기 파일은 이 기기에서 고친 것이 있을 때만 올린다.
- 시각이 같은 두 사본은 두 사본만 보고 남길 쪽을 정해, 여러 파일을 어떤 차례로 합쳐도 결과가 같다.
- 같은 기기의 두 탭은 동기화 사이클 전체를 잠가 동시에 동기화하지 않는다. 모든 드라이브 요청에 30초 시간 제한을 둔다.
- 「파일도 삭제」는 먼저 한 번 동기화한 뒤, 다른 기기의 파일이 있으면 삭제 요청 표시를 남기고, 없으면 `sync.json`과 이 기기의 파일을 지운다(사용자 결정 2026-12-15).
- 백업에서 복원한 기기처럼 같은 기기 식별자를 쓰는 다른 기기를 확인하면 새 식별자로 바꾼다. 앞 버전으로 되돌렸다 올라온 기기는 문서의 해시로 확인해 자기 파일까지 다시 받는다.
- `sync.json` 캐시, 304와 412 경로, 기준 목록, 문서 지문을 없앴다. 이 버전이 운영에 배포되면 새 버전은 `sync.json`에 쓰지 않으므로, 옛 버전의 기기는 새 기기의 변경을 업데이트한 뒤에 받는다(ADR-081 §4).

## 확정 · 근거

- **계획**(Claude 판단 2026-12-15, 사용자가 계획 PR #946을 승인). 설계와 ADR이 정하지 않은 것을 계획의 「해석과 판단」 1-15로 정했고, 구현한 그대로 설계, ADR-081, ADR-082 §2, `topics/sync.md`에 옮겼다. 사용자는 이 재구현의 진행과 커밋, push, PR을 맡겼고(2026-12-13), 머지는 사용자에게 묻는다.
  - 올릴 파일은 표시 대신 기준 해시로 정한다(해석 1). 마지막으로 합치거나 보낸 데이터의 해시와 지금의 해시를 비교하므로 저장하는 함수를 하나하나 고치지 않아도 모든 편집이 잡히고, 올리는 동안 고친 것도 다음 동기화에서 올라간다.
  - 동기화 문서의 해시는 `bible-drive-files` 안이 아니라 따로 둔 키 `bible-sync-doc-hash`에 쓴다(해석 2). 읽던 위치를 저장할 때마다 그 기록 전체를 다시 쓰지 않으려는 것이다.
  - `bible-drive-files`는 계정 해시와 기기 식별자를 함께 적어, 다른 계정이나 식별자의 기록은 읽지 않는다(해석 3). 그래서 계정을 바꿀 때 아무것도 지우지 않는다. 다른 탭이 지운 기록을 되살리지 않도록 저장된 기록의 `gen`이 읽을 때와 같을 때만 저장한다.
  - 보낸 본문의 해시는 SHA-256이 아니라 기준 해시와 같은 cyrb53이다(해석 5). 「받은 본문이 내가 보낸 것인가」만 비교하고, 기다리지 않고 계산된다. 보낼 해시(`sending`)를 저장하지 못하면 올리지 않는다.
  - 자기 파일 확인의 표(해석 6). 다른 기기의 쓰기를 확인한 사이클은 아무것도 올리지 않고 끝내고 다음 사이클이 새 식별자로 쓴다. 식별자와 체크섬을 함께 복원한 두 기기가 동시에 올리는 경우는 받아들인다. 덮인 기기는 다음 동기화에서 새 식별자로 다시 쓴다.
  - 이름이 정확히 `sync.json`인 파일은 모두 읽고, 받은 `sync.json`이 바꾼 기능은 올린다(해석 8).
  - 「파일도 삭제」는 「다른 기기가 없으면」을 「이 주소의 다른 기기의 파일이 목록에 없으면」으로 판단한다(해석 11). 오래된 기기의 파일이 남아 있는데 바로 지우면 지운 북마크가 되살아날 수 있다. 해석 11은 `sync.json`도 다른 파일로 셌는데, 사용자 결정으로 바꿨다(아래). 설계 「범위 밖과 남은 일」의 2단계 넷은 이 PR에서 정했다.
  - 옛 버전 시험의 대상은 2.3.18이 아니라 마지막 정식 태그(2.3.19)다(해석 14). 2단계가 운영에 배포될 때 `rollback.yml`이 되돌리는 버전이다.
  - 시각이 같으면 값이 있는 쪽, 칸이 많은 쪽, 키 순서를 맞춘 문자열이 사전순으로 뒤에 오는 쪽이 남는다(해석 15). 문자열만 비교하면 1.3.0 전부터 쓴 기기에서 옮긴 시각 0의 설정이 받은 파일의 빈 기본값에 덮인다(계획의 적대적 리뷰가 찾았다).
- **구현하며 정한 것**(Claude 판단 2026-12-15).
  - 읽던 위치가 없는 문서는 위치 파일에 `{v: null, _u: 0}`을 쓴다. 파일 본문 검사(`unwrap`)의 `null`은 「그 파일을 건너뛴다」는 뜻이고, `{v: null, _u: 0}`은 병합이 「없음」으로 읽는 값이다.
  - 파일 본문 검사는 계획보다 엄격하다. 설정 항목과 읽던 위치에는 숫자 시각 `_u`가 있어야 하고 삭제 기록의 시각은 숫자여야 한다. 숫자가 아닌 삭제 기록이 시험에서 이 기기의 북마크를 삭제 기록 없이 지웠다.
  - 본문이 JSON이 아닌 파일은 건너뛴 파일이 아니라 받지 못한 파일로 본다(계획의 해석 9와 「검토할 곳」 1이 달랐다). 전송 중에 잘린 본문과 구별할 수 없어, 건너뛴 파일로 적으면 그 기기가 다시 쓸 때까지 변경을 받지 못한다. 대신 파일과 체크섬마다 오류 기록을 한 번 남긴다.
  - 「다른 기기의 파일」로는 이 주소의 파일만 센다. 다른 주소(`dev-`와 운영)의 파일과 모르는 이름은 읽지도 쓰지도 않으므로 세지 않는다.
  - 진단 정보로 복사하는 글에는 파일 식별자를 담지 않는다. 처음에는 가린 식별자를 보이려 했지만 ADR-077 §5와 그 시험이 막아 그대로 두었다. 기능, 자기 파일인지, 파일 수만 보인다.
  - 응답을 받지 못한 삭제 요청 표시도 다시 연결하면 지운다. 올리기 전에 적는 기록(`sending`)에 표시를 함께 적는다(작업 7 리뷰).
  - 기기 정보 파일의 앱 버전은 `version.json`에서 읽고, 첫 사이클까지 받지 못했으면 빈 문자열이다. 하루 안에 다시 쓴다.
  - 읽은 때의 기록 가운데 센 시각의 해가 1970-9999 밖인 건은 어느 파일에도 넣지 않고 기기의 문서에만 남긴다(최종 리뷰). 밀리초로 적은 시각은 다섯 자리 해의 파일을 만들었는데, 사이클은 네 자리 해만 자기가 쓰는 파일로 읽어 전체 사이클마다 그 파일을 다시 올렸다. 시각이 더 크면 해가 `NaN`인 이름이 되었다.
  - 토큰 갱신(`refreshAccessToken`)에도 드라이브 요청과 같은 30초 시간 제한을 두었다(최종 리뷰). 「파일도 삭제」가 401에 동기화 잠금 안에서 갱신하므로, 답이 오지 않으면 다른 탭이 모두 기다렸다. 넘기면 네트워크 실패와 같은 값으로 끝나 조용한 갱신은 전처럼 OFFLINE이 된다.
- **화면 글**(`pending-decisions.md` 3-29, 3-30, 권고안으로 구현). 연결 해제 창의 질문은 「이 기기의 동기화 파일도 Drive에서 삭제할까요? 다른 기기의 파일은 남습니다.」, 동기화를 멈춘 페이지의 설정 줄은 「동기화를 멈췄습니다. 앱을 다시 열어 주세요.」다.
- **다른 기기의 파일이 없으면 「파일도 삭제」가 `sync.json`까지 지운다**(사용자 결정 2026-12-15, `pending-decisions.md` 3-31의 ③). 처음 구현은 `sync.json`도 다른 파일로 세어, 2.3.19까지의 버전에서 업데이트한 기기는 모두 표시만 남기고 아무것도 지우지 않았다. 기기가 하나뿐이면 파일이 계속 남았다(최종 리뷰). 이제 `sync.json`은 다른 기기의 파일로 세지 않는다. 다른 기기의 파일이 없으면 이 주소의 `sync.json`을 모두 지운 뒤 이 기기의 파일을 지운다. 2.3.19가 하던 동작이고, 동기화를 계속하는 옛 버전의 기기는 다음 동기화에서 자기 데이터로 `sync.json`을 다시 만든다. 「파일도 삭제」는 `sync.json`을 지우지 않는다는 2026-12-13의 사용자 결정을 이 경우에 한해 바꿨다. 다른 기기의 파일이 있으면 전처럼 표시만 남기고 `sync.json`도 남긴다.
- **2단계에서는 삭제를 요청한 기기의 파일을 지우는 기기가 없다.** 4단계에서도 동기화를 계속하는 다른 기기만 그 파일을 지우므로, 동기화를 계속하는 다른 기기가 없으면 사용자가 드라이브에서 앱의 숨겨진 데이터를 지울 때까지 남는다. 개인정보 처리방침과 문서를 이 사실에 맞췄다(최종 리뷰).
- **받아들인 것.**
  - Web Locks가 없는 브라우저(iOS 15.4 전)는 잠그지 않는다. 두 탭의 사이클이 겹치면 새 기기 식별자를 만들 수 있지만 잃는 것은 없다.
  - 「파일도 삭제」의 사이클이 병합 결과를 저장하지 못하면 저장 공간 안내가 삭제 실패 안내보다 먼저 보일 수 있다.
  - 리뷰에서 찾고 고치지 않은 넷은 `topics/sync.md` 「남은 일」에 적었다(`sending` 자리가 하나라 생길 수 있는 잘못된 식별자 바꾸기, 숫자 시각이 없는 설정 항목, 받지 못한 나중 버전 파일까지 지우는 「파일도 삭제」, 로그아웃 뒤에도 남는 멈춤 줄).
  - `tests/e2e/conftest.py`의 `CLEAR_APP_STORAGE`에 없앤 키 `bible-drive-sync-updated`가 남아 있다. 앱이 열 때 지우는 키라 해가 없다.
- **개인정보 처리방침**(`privacy.html`): 동기화하는 것의 목록에 읽기 기록을 더하고, 기기마다 파일을 두는 것과 기기 정보 파일, 「파일도 삭제」의 뜻, 드라이브의 앱 관리에서 모든 동기화 데이터를 지우는 방법을 적었다. 앱에 도움말 화면이 없어 이 문서에 둔다. 메뉴 이름은 설계 「구현 전에 확인할 것」에서 옮겼다.

## 검증

- `npm run typecheck` 통과. `node --test tests/unit/*.test.js` 2,941건 통과(2단계 전 2,898건). 새 시험은 작업마다 고치기 전의 코드에서 실패하는 것을 확인했다.
- e2e(PR을 열기 전의 마지막 커밋 `76fa559f`): `test_drive_sync.py` 47건, `test_drive_sync_ios.py` 8건, `test_bookmark_export_import.py`의 바뀐 시험 4건, 모두 59건 통과.
- 옛 버전과 함께: `test_drive_sync_old_version.py` 2건이 2.3.19 태그의 앱과 함께 통과했다(같은 커밋). 불러올 때의 문서 해시 확인을 끄면 되돌리기 시험이 실패한다(북마크와 읽은 기록을 잃는다). `OLD_APP_DIR`가 없으면 건너뛴다.
- 문서마다 `python3 tools/prose/prose.py lint --detail`을 돌렸다.

### 지운 유닛 시험

동작을 없앴거나(해석 13) 새 사이클의 시험이 대신한다. `cycle.test.js`의 번호는 그 파일의 시험 번호다.

| 지운 시험 | 까닭 또는 대신하는 시험 |
| --- | --- |
| state-machine 27(첫 sync 후 fileId·etag·지문 캐시), 32(`disable()` → 캐시 클리어), 33(200 + 새 etag 캐시), 34(캐시 없으면 ifNoneMatch 없음), 36(`_loadCache` SecurityError), 37(`_clearCache` throw), 91(캐시 이름과 식별자) | 동작을 없앴다: `sync.json` 캐시와 조건부 요청 |
| state-machine 28(캐시 hit + 304 + 변화 없음 → 올리기 생략) | `cycle.test.js` 3(바뀐 것이 없으면 목록 한 번) |
| state-machine 29(304 + 로컬만 변경), 29b(304 + 내용만 바뀐 로컬), 75b(드라이브보다 새 기록이면 올린다) | `cycle.test.js` 2, 7, 13(기준 해시로 올린다) |
| state-machine 29c(304 + 올리는 동안 고친 것), 29e(올린 문서의 지문을 캐시) | `cycle.test.js` 13(올리는 동안 고친 것은 다음 사이클에 올라간다) |
| state-machine 29d(지문이 빈 값) | 동작을 없앴다: 문서 지문과 304 경로 |
| state-machine 30(캐시 hit + 다운로드 404) | 캐시를 없앴다. 적어 둔 식별자가 404이면 `cycle.test.js` 21 |
| state-machine 31(304 + 412) | 동작을 없앴다: 412 |
| state-machine 35(`_saveCache` quota error) | 캐시를 없앴다. 기록 저장이 거절되면 기록하고 계속한다(해석 9, `cycle.js saveBook`) |
| state-machine 38(invalid_grant → 캐시도 클리어) | 캐시를 없앴다. 상태 쪽은 state-machine 7 |
| state-machine 39(401 + IDB 비어 있음 → NEEDS_CONSENT + 캐시 클리어) | state-machine 15(NEEDS_CONSENT). 캐시 쪽은 없앴다 |
| state-machine 45(내려받기 대기 중 `disable()`), 46(올리기 대기 중), 49(합친 뒤 올리기 대기 중) | state-machine 44(멈춘 뒤 사이클은 아무것도 보내지 않는다)와 `cycle.test.js` 20 |
| state-machine 47(새 파일 올리기 대기 중 `disable()`) | state-machine 44 |
| state-machine 48(v1 문서 올리기 대기 중 `disable()`), 54(v1 올리기 실패) | 동작을 없앴다: `sync.json`에 쓰지 않는다. 올리기 실패는 `cycle.test.js` 18과 state-machine 53 |
| state-machine 51(파일 찾기 503 → 새 파일 안 만듦), 52(파일 찾기 401 → 재인증) | `cycle.test.js` 18(목록 실패는 만들거나 지우지 않는다, 401은 사이클의 401)과 state-machine 13, 53 |
| state-machine 58(내려받기 대기 중 편집이 병합에), 59(304 — 대기 중 편집 올림) | `cycle.test.js` 23(받는 동안의 편집도 올라간다) |
| state-machine 68(지우는 사이 도착한 새 파일 만들기의 식별자) | 동작을 없앴다: 상태 기계가 `sync.json`을 만들지 않는다. 「파일도 삭제」는 `cycle.test.js` 29-36 |
| state-machine 72(기본 속성 이름 식별자의 삭제 기록), 72b(이 기기에 없는 북마크의 삭제 기록), 72c(이미 가려진 북마크가 빠져도), 75a(수정 시각 0 항목도 다른 기기의 변경) | `store-v2.test.js`의 `remoteChanges` 시험으로 옮겼다 |
| state-machine 75(같은 시각 원격 사본, 저장 못 하면 안 올림 + 알림) | `cycle.test.js` 12(저장하지 못하면 올리지 않는다)와 state-machine 74a(저장 공간 안내) |
| state-machine 78, 79, 80, 80a, 81, 82, 84(기준 목록의 쓰기 차례, 저장 실패, 「파일도 삭제」, `baseWouldDrop`, 30일 규칙) | 동작을 없앴다: 기준 목록 |
| state-machine 83(끈 동안 지운 북마크는 돌아오지 않는다) | `store-v2.test.js`의 `동기화를 끈 채 지운 북마크는 40일 뒤…`와 `cycle.test.js` 2 |
| state-machine 85(지운 폴더에 넣은 북마크) | `store-v2.test.js`의 `한 기기가 지운 폴더에 다른 기기가 넣은 북마크는…`, `폴더를 지운 기기도…` |
| state-machine 86(드라이브 문서에 reading 없으면 올린다) | 동작을 없앴다: 읽기 기록은 자기 파일(`progress`, `reading-log`)에 있고 처음 연결에서 올라간다(`cycle.test.js` 1) |
| state-machine 87(reading 같으면 안 올림) | `cycle.test.js` 3 |
| state-machine 90(운영 sync.json을 캐시한 dev 기기) | 캐시를 없앴다. 주소마다 이름을 나누는 것은 `drive-files.test.js`의 접두사 시험 |
| state-machine 92(pull은 병합하고 안 올림), 93(pull 304면 안 올림), 96(pull이 404 보면 안 만듦) | `cycle.test.js` 7, 17(받기만 하는 사이클은 올리지 않는다) |
| state-machine 118(두 탭이 파일 하나만 만든다) | 동작을 없앴다: 파일 만들기 잠금. 탭 사이의 차례는 state-machine `a full cycle waits for the lock…`과 115 |
| transport 25(`downloadSyncFile` 읽지 못한 2xx) | transport 33(`downloadFile`, 읽지 못한 2xx는 0) |
| transport 26(`uploadSyncFile` 만들기는 식별자) | transport 34(`uploadFile`이 만들 때 식별자, `version`, 체크섬을 돌려준다) |
| transport 27(`_syncFileName` 이름) | 동작을 없앴다: 주소마다 이름은 `drive-files.js prefix`. transport 36(`sync.json`을 찾고 지우던 함수는 없다) |
| store-v2 `buildSyncPayload 는 모르는 키까지` | 동작을 없앴다. 모르는 설정 키는 설정 파일로 오간다(`drive-files.test.js`의 `futureKey` 왕복) |
| store-v2 기준 목록 일곱(저장, 같은 파일, 파일 식별자 다름, 두 날, 날 뒤로 안 감, 거절, 64 KiB 여유), `30일 규칙의 조건`, `기준 목록이 없거나 깨졌으면` | 동작을 없앴다: 기준 목록 |
| store-v2 `저장 공간 부족이면 기준 목록 지우고 다시 저장` | store-v2 `…full, 다른 까닭이면 failed — 다른 키를 지우고 다시 저장하지 않는다` |
| storage `saveBookmarks: legacy key refused gives up base list` | 동작을 없앴다. storage `the legacy key refusing alone does not fail the save` |
| storage `projectedStorageChars: base list not counted unless asked` | storage `a key the sync store gives up (givesUp) is not counted — none since the base list went` |
| bookmark-import `_makeRoomForImport` 셋 | 동작을 없앴다: 비울 목록이 없다 |
| bookmark-import `saveBookmarks at full storage gives up base list` | 동작을 없앴다. 큰 옛 사본 위의 가장 큰 덮어쓰기는 bookmark-import `_fitsStorage over projectedStorageChars: the largest overwrite it lets in over a large legacy copy…` |
| accounts `withAccountLock` | accounts `the account lock is gone…`와 state-machine `the account is settled inside the sync lock` |
| debug-log 3(`baseWouldDrop`) | debug-log 3(기능, 자기 파일인지, 파일 수, 파일 식별자는 없다)으로 바꿨다 |

### 지운 e2e 시험

| 지운 시험 | 파일 | 까닭 또는 대신하는 시험 |
| --- | --- | --- |
| `test_412_triggers_remerge` | `test_drive_sync.py` | 조건부 요청(412, ETag, 다시 병합)을 없앴다(해석 13). 이 시험이 한 번 멈춘 기록은 known-issues §102 |
| `test_import_overwrite_that_fits_only_without_the_base_list_gives_the_list_up` | `test_bookmark_export_import.py` | 기준 목록을 없앴다. 64 KiB 예산은 `test_import_same_ids_with_longer_notes_merge_when_overwrite_does_not_fit`과 다른 예산 시험이 본다 |
| `test_import_merge_that_fits_only_without_the_base_list_gives_the_list_up` | `test_bookmark_export_import.py` | 같다 |
| `test_import_small_keeps_the_base_list` | `test_bookmark_export_import.py` | 같다 |

## 갱신한 문서

- `docs/decisions/081-per-device-sync-files.md`: 상태(2단계 구현), §1의 기기 정보 파일, §2의 실패와 건너뛴 파일, §3의 같은 시각 규칙과 기준 해시, §4의 여러 `sync.json`, §5의 보낼 해시와 새 식별자, 함께 복원한 두 기기, §6의 「파일도 삭제」와 2단계의 한계, §8, §9, 「검토한 대안」 셋.
- `docs/decisions/082-merge-into-signed-in-account.md`: 요약 2, §2의 계정이 바뀔 때(아무것도 지우지 않는다)와 「탭 사이의 동시성 모델」(사이클 잠금, 계정 확인 네 자리, 잠금이 없앤 틈과 남는 틈).
- `docs/decisions/011-bookmark-sync.md`, `015-storage-strategy.md`, `040-bookmark-import-items.md`: 없앤 캐시, 304와 412, 기준 목록을 말하는 절에 ADR-081이 대체했다고 적었다. ADR-011에는 지금의 같은 시각 규칙과, 다른 파일이 없을 때 모두 지우는 「파일도 삭제」를 함께 적었다.
- `docs/design/drive-sync-redesign.md`: 상태, 「연결 해제와 파일도 삭제」, 「기기 안의 저장」 표, 「계정 바꾸기」, 「드라이브의 파일」, 「병합」, 「동기화 한 번의 차례」, 「복원한 기기」, 「앞 버전으로 되돌린 뒤」, 「동기화하는 때와 알림」, 「구현 단계」, 「시험」, 「범위 밖과 남은 일」의 2단계 넷. 「옛 버전」에 새 버전이 `sync.json`을 지우는 한 경우.
- `docs/design/drive-sync-redesign-plan.md`: 「다음 단계」의 2단계를 마쳤다. 3단계 계획에서 다룰 최종 리뷰와 PR #948 리뷰의 다섯, 4단계의 도움말 줄과 기기가 하나일 때의 한계.
- `docs/topics/sync.md`: 「지금 동작」(기기별 파일, 동기화 한 번의 차례, 파일 기록, 사이클 잠금, 복원한 기기, 「파일도 삭제」, 같은 시각 규칙, 계정, 받기만 하는 동기화, 읽기 기록), 없앤 동작의 항목(`dev-sync.json`, 기준 목록, 문서 지문, 드라이브의 사본), 「결정」, 함정 §28, 「남은 일」(3-5단계, 고치지 않은 넷, §15.5, §33, §39, §102), §42를 지웠다.
- `docs/pending-decisions.md`: 3-29에 표시만 남는 경우. 이 PR에서 더한 3-31(업데이트한 기기의 「파일도 삭제」)은 사용자가 정해 지웠다.
- `docs/known-issues.md`: §42를 해소로 적었다.
- `docs/topics/bookmark.md`: 가져오기의 크기 검사와 §41에서 기준 목록을 말하던 줄.
- `docs/architecture.md`: §4 모듈 표(새 파일 셋과 바뀐 넷), §4.3, §5 키(새 키 둘, 없앤 키, 드라이브 파일), 부록 A의 081, 082, 부록 B(동기화 파일 기록).
- `docs/roadmap.md`, `docs/index.md`: 2단계 구현.
- `tests/README.md`: 새 유닛 파일 셋과 바뀐 유닛, e2e 파일의 설명과 수.
- `README.md`: 「파일도 삭제」 줄.
- `privacy.html`: 위 「확정 · 근거」.

## 리뷰 반영

### 1회차 — /code-review xhigh

일곱 건 가운데 넷을 고쳤고, 셋은 3단계 계획에서 다룬다(`docs/design/drive-sync-redesign-plan.md` 「다음 단계」의 3단계).

- **1. 보통 사이클은 동기화 잠금을 끝없이 기다린다.** 넘겼다. 잠금을 쥔 탭이 얼어붙으면 다른 탭의 동기화도 멈춘다. 기다림에 상한만 두면 상태만 풀리고 잠금은 그대로이며, 잠금을 빼앗으면 두 탭이 함께 쓸 수 있다. 최종 리뷰에서 넘긴 같은 항목에 이 까닭을 더했다.
- **2. 올리기 전의 기록이 저장 공간이 차서 거절되면 알리지 않았다.** 고쳤다(`a5d7d7a8`). 사이클은 `book_save`로 끝나고 다시 시도한 뒤 말없이 멈췄다. 이제 저장 공간이 차서 거절된 경우는 `book_full`로 끝나고, 병합 결과를 저장하지 못했을 때와 같은 저장 공간 안내를 한 번 띄운다. 새 문구는 없다. 안내는 병합 결과의 저장이 아니라 보통 사이클을 끝까지 마쳐야 다시 띄울 수 있다(Claude 판단 2026-12-15). 기록이 거절된 사이클은 다음에 같은 파일을 다시 받아 같은 병합 결과를 저장할 수 있어, 병합 결과의 저장으로 풀면 사이클마다 안내가 다시 뜬다. 최종 리뷰에서 3단계로 넘긴 같은 항목은 지웠다. 그 밖의 거절(쓸 수 없는 페이지, 다른 탭이 기록을 바꿈)은 다시 불러오거나 다음 사이클이 기록을 다시 읽어 풀린다.
- **3. 만든 파일의 식별자를 응답에서 받지 못하면 「파일도 삭제」가 그 파일을 두고 지웠다고 했다.** 고쳤다(`7a909613`). 그 파일을 확인하지 못한 것(`pending`)으로 두어, 다음 목록이 그 파일을 보일 때까지 「파일도 삭제」는 확인하지 못한 것으로 끝난다.
- **4. 받지 못한 자기 파일을 남긴 보통 사이클이 동기화를 마친 것으로 끝나 곧바로 다시 시도하지 않는다.** 넘겼다. 이 기기의 편집이 다음 동기화 때까지 기다릴 뿐 잃는 것은 없다. 다시 시도를 더하면 그 파일을 끝내 받을 수 없을 때 되풀이되지 않게 해야 한다.
- **5. 모든 드라이브 요청의 30초 시간 제한은 본문을 보내는 시간까지 잰다.** 넘겼다. 느린 회선에서 아주 큰 파일은 끝까지 올라가지 못한다. 3단계의 변경분 파일이 크기를 줄이고, 본문을 다 보낸 뒤의 기다림에만 시간 제한을 두는 방법도 그때 검토한다.
- **6. 「파일도 삭제」가 잠금을 10초만 기다려, 잠금을 쥔 탭의 요청 하나(30초까지)보다 먼저 포기했다.** 고쳤다(`0b5b1b95`). 이제 드라이브 요청의 시간 제한(`transport.js DRIVE_TIMEOUT_MS`)에 5초를 더한 35초를 기다린다. Web Locks가 없을 때도 같다.
- **7. 기기 식별자를 새로 만들면 처음 연결한 날이 그날로 바뀌었다.** 고쳤다(`5f8d97ee`). 새 식별자의 빈 기록에 앞 기록의 `firstConnected`를 옮겨 저장한다.

검증: `npm run typecheck` 통과, `node --test tests/unit/*.test.js` 2,945건 통과. 고친 넷은 고치기 전의 코드에서 새 시험이 실패하는 것을 확인했다(3은 리뷰가 고친 그대로 커밋해 확인하지 않았다). e2e `test_drive_sync.py` 47건이 코드의 마지막 커밋 `5f8d97ee`에서 통과했다.

갱신한 문서: `docs/topics/sync.md`(올리기 전 기록의 저장 공간 안내, 「파일도 삭제」의 잠금 기다림, 새 식별자의 처음 연결한 날, 시험 목록과 transport 23b), `docs/design/drive-sync-redesign.md`(같은 셋), `docs/design/drive-sync-redesign-plan.md`(3단계의 넘긴 항목).

### 2회차 — CodeQL

- `js/insecure-randomness` 넷: 파일 기록의 `gen`(`drive-book.js newGen`)과 기기 식별자(`store-v2.js _uuid`)를 `Math.random`으로 만들고 있었다. 둘 다 보안 값은 아니지만, 기기 식별자는 기기마다의 파일 이름이라 두 기기가 같은 값을 뽑으면 안 된다. `crypto.randomUUID`(없으면 `crypto.getRandomValues`)로 바꿨다. 유닛 시험의 vm 문맥 셋에 `crypto`를 넣었다.
- `py/incomplete-url-substring-sanitization` 하나: `test_drive_sync_old_version.py`가 요청 주소에 `googleapis.com`이 들어 있는지로 구글 요청을 가렸다. 주소를 해석한 호스트 이름으로 비교한다.

### 3회차 — 3-31 결정

사용자가 `pending-decisions.md` 3-31에서 ③을 골랐다(2026-12-15). 다른 기기의 파일이 없으면 「파일도 삭제」가 이 기기의 파일과 `sync.json`을 모두 지운다(위 「확정 · 근거」).

- `js/sync/cycle.js`: 사이클 결과의 `hasOthers`는 이 주소의 다른 기기의 파일만 센다. 결과에 목록에 있던 이 주소의 `sync.json` 식별자(`legacyIds`)를 더했다(`js/types.d.ts CycleOutcome`). `finishDelete`는 다른 기기의 파일이 없으면 `sync.json`을 모두 먼저 지우고(`DELETE_LEGACY`), 그다음 이 기기의 파일을 지운다. 계정 확인, 404, 실패 처리는 이 기기의 파일을 지울 때와 같다. `sync.json`을 먼저 지워, 도중에 실패해도 이 기기의 파일(지운 북마크의 삭제 기록) 없이 옛 사본만 남지 않게 한다.
- 시험: `cycle.test.js` 31을 넷으로 나눴다. 다른 기기의 파일(뒷부분이 붙은 오래된 기기의 것)이 있으면 표시만 남기고 `sync.json`은 그대로(31), `sync.json` 둘만 있으면 그것을 먼저 지운 뒤 이 기기의 파일까지 모두(31b), `sync.json`을 지우지 못하면 이 기기의 파일은 남고 확인하지 못한 것(31c), 운영 주소의 `sync.json`과 모르는 이름은 지우지 않음(31d)이다. 1과 8은 결과의 새 칸을 본다. 33-36과 `state-machine.test.js`의 「파일도 삭제」 시험은 표시를 남기는 경우를 `sync.json` 대신 다른 기기의 기기 정보 파일로 만든다. e2e `test_delete_files_alone_removes_this_devices_files`와 `test_delete_files_with_another_device_leaves_delete_request`에 `dev-sync.json`을 더했다.
- 문서: ADR-081(요약 6, §4, §6, 「검토한 대안」), ADR-011, 설계 `drive-sync-redesign.md`(「옛 버전」, 「연결 해제와 「파일도 삭제」」, 「드라이브의 파일」, 「동기화 한 번의 차례」, 「구현 단계」, 「시험」, 「범위 밖과 남은 일」), `drive-sync-redesign-plan.md`(4단계의 질문 줄), `topics/sync.md`, `pending-decisions.md`(3-31을 지우고 3-29를 고쳤다), `architecture.md`, `README.md`(잠금을 기다리는 시간도 35초로), `tests/README.md`, `privacy.html`(1-3의 연결 해제, 4번 항목).

검증: `npm run typecheck` 통과, `node --test tests/unit/*.test.js` 2,948건 통과. 새 시험과 바꾼 시험 일곱이 고치기 전의 코드에서 실패하는 것을 확인했다. 지우는 차례를 바꾸면 31b와 31c가, `sync.json`을 다시 다른 파일로 세면 1, 31b-31d와 state-machine의 시험이 실패한다. e2e `test_drive_sync.py` 47건이 통과했다.

### 4회차 — 개인정보 처리방침

사용자가 개인정보 처리방침에는 어떤 정보를, 무슨 목적으로, 언제까지 보관하는지만 쓰면 된다고 고쳤다(2026-12-15). 저장 방식과 동작의 까닭은 쓰지 않는다.

- `privacy.html` 1-3: 칸을 '저장하는 정보', '목적', '저장 위치', '계정 정보', '보관 기간'으로 다시 나눴다. 기기마다의 파일, 삭제 요청 표시, 권한 이름(`drive.appdata`), 토큰을 메모리에만 둔다는 것, 다른 계정으로 연결하면 합쳐진다는 것을 뺐다. 기기 정보의 목적(동기화하는 기기를 구별하고 오래 쓰지 않은 기기의 데이터를 정리한다)을 더했다.
- 3번 항목: Drive에 주는 항목에 기기 정보를 더하고, 보유 기간을 '사용자가 데이터를 삭제할 때까지'로 고쳤다. 연결 해제만으로는 지우지 않는다.
- 4번 항목: '파일도 삭제'를 고르면 지우고, Drive에 다른 기기의 동기화 데이터가 있으면 이 기기의 데이터도 남는다는 두 문장으로 줄였다.
- 5번 항목: 지우는 방법은 남기고, 먼저 모든 기기에서 연결을 해제하라는 차례를 앞에 두었다. 지우는 방법은 보관 기간을 끝내는 길이라 남긴다(Claude 판단).

갱신한 문서: `docs/writing.md`(「개인정보 처리방침」 절).

### 5회차 — 3회차 뒤 바뀐 코드의 리뷰

1회차 리뷰 뒤에 더한 코드(`11dd326`, `98fa73b`)를 따로 리뷰했다. 기기 식별자를 만드는 방식은 문제가 없었다. `crypto.randomUUID`가 없는 브라우저에서도 같은 형식의 식별자가 나온다. 「파일도 삭제」에서 셋을 찾아 모두 고쳤다.

- **1. 받지 못한 `sync.json`도 지웠다.** 다른 기기의 파일이 없을 때, 그 사이클에서 `sync.json`을 받지 못했어도(503, 시간 초과) 지웠다. 옛 버전 기기가 그 파일에만 남긴 편집이 이 기기에 옮겨지지 않은 채 드라이브에서 사라졌다. 그 기기가 더 동기화하지 않으면 잃는다. 이제 사이클 결과의 `legacyUnmerged`가 참이면 `finishDelete`가 지우지 않고 확인하지 못한 것(`legacy_unmerged`)으로 끝낸다. 형식이 맞지 않아 건너뛴 `sync.json`은 합칠 것이 없어 지운다.
- **2. 병합 결과를 저장하지 못했을 때도 같았다.** 저장 공간이 차서 병합을 저장하지 못하고 이 기기에 올릴 것이 없으면 `pending`이 비어 `sync.json`을 지웠다. `sync.json`을 합친 병합이 저장되지 않았으면 `legacyUnmerged`를 참으로 둔다.
- **3. 이 빌드가 모르는 종류의 다른 기기 파일을 세지 않았다.** ADR-081 §6은 종류와 상관없이 센다고 했지만, 이름 읽기(`parseName`)가 아는 종류만 읽었다. 나중 빌드의 새 기능 파일만 있고 그 기기의 기기 정보 파일이 아직 없으면, 표시 대신 지웠다. `drive-files.js ownerOf`가 이 주소의 이름에서 종류와 상관없이 기기 식별자를 읽고, 다른 기기의 것이면 센다. 그 파일은 읽지도 쓰지도 지우지도 않는다.

- **고친 뒤의 리뷰.** 셋이 모두 닫혔다. 대신 본문이 JSON이 아닌 `sync.json`은 받지 못한 것으로 세어, 드라이브에 깨진 채 저장되어 있으면 「파일도 삭제」가 늘 확인하지 못한 것으로 끝난다. 오는 길에 잘린 본문과 구별할 수 없고, 합치지 않은 데이터를 지우면 되돌릴 수 없어 그대로 두었다(Claude 판단). 그때는 드라이브에서 앱의 숨겨진 데이터를 지운다(`privacy.html` 5번 항목). 31f가 이 경우를 본다.

검증: `npm run typecheck` 통과, `node --test tests/unit/*.test.js` 2,951건 통과. 새 시험 `cycle.test.js` 31e, 31f와 `drive-files.test.js`의 `ownerOf`는 고친 세 줄을 하나씩 되돌리면 실패한다. e2e `test_drive_sync.py`의 「파일도 삭제」 시험 8건이 통과했다.

갱신한 문서: ADR-081 §6, `docs/topics/sync.md`, 설계 `drive-sync-redesign.md`(「동기화 한 번의 차례」의 「파일도 삭제」 5), `tests/README.md`.
