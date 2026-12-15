# 드라이브 동기화 재설계 2단계 구현 계획: 기기마다 기능별 파일

> 구현하며 바뀐 것이 있다. 「파일도 삭제」는 다른 기기의 파일이 없으면 이 기기의 파일과 `sync.json`을 모두 지운다(사용자 결정 2026-12-15, ADR-081 §6). 그래서 전체 제약의 「쓰지 않는 파일」과 해석 11의 5는 그 경우에 맞지 않는다. 그 밖에 구현하며 정한 것은 원장 `docs/changes/2026-12-15-drive-sync-stage2.md`와 ADR-081에 있다.

> **에이전트 작업자에게:** 필수 하위 스킬은 superpowers:subagent-driven-development(권장) 또는 superpowers:executing-plans다. 작업마다 단계를 체크 상자(`- [ ]`)로 따라간다.

**목표:** 모든 기기가 `sync.json` 하나를 함께 쓰던 동기화를 바꾼다. 기기마다 기능별 파일(전체 파일)을 쓰고, 다른 기기의 파일과 `sync.json`은 읽기만 한다. 같은 기기의 두 탭은 동시에 동기화하지 않고, 「파일도 삭제」는 이 기기의 파일만 다룬다.

**구조:** 새 모듈 셋을 둔다.

- `js/sync/drive-files.js`: 파일 이름과 파일 형식, 동기화 문서를 기능별 데이터로 나누고 되돌리는 순수 함수다.
- `js/sync/drive-book.js`: 이 계정의 파일에 대해 적어 둔 것(`bible-drive-files`)을 읽고 쓴다.
- `js/sync/cycle.js`: 동기화 한 번의 차례(목록, 자기 파일 확인, 받기, 병합, 올리기)를 실행하고 결과를 돌려준다.

상태 기계는 잠금(`bible-drive-sync`)을 쥐고, 계정을 판단한 뒤 `cycle.js`를 호출한다. 그 결과로 상태를 바꾼다. 병합 규칙(`store-v2.js`)은 시각이 같을 때 합치는 차례와 상관없이 같은 사본이 남게 바꾼다.

**기술:** 프레임워크 없는 스크립트 모듈(`window` 네임스페이스 객체, 끝의 `export {}`), JSDoc 타입 검사(`npm run typecheck`), `navigator.locks`, `AbortController`를 쓴다. 유닛은 `node --test`(`tests/unit/harness.js`가 vm에 불러온다), e2e는 Playwright(Python, `FakeDrive`, `FakeOAuth`)다.

**설계:** `docs/design/drive-sync-redesign.md`의 「기기 안의 저장」, 「드라이브의 파일」, 「병합」, 「동기화 한 번의 차례」, 「복원한 기기」, 「앞 버전으로 되돌린 뒤」, 「연결 해제와 「파일도 삭제」」, 「범위 밖과 남은 일」의 2단계 넷이다. ADR-081 §1-§6, §8, §9와 ADR-082 §2 「탭 사이의 동시성 모델」, `docs/design/drive-sync-redesign-plan.md` 「다음 단계」의 2단계도 본다. 실행하는 사람은 설계, ADR-081, 이 계획을 함께 읽는다.

## 이 계획이 다루는 것

- 2단계 PR 하나다. 변경분 파일 쓰기(3단계), 오래된 기기와 삭제를 요청한 기기의 정리(4단계), 읽은 때의 기록 DB(5단계)는 다루지 않는다. 삭제를 요청한 기기의 파일은 다른 기기의 파일처럼 합치기만 하고 지우지 않는다. 그래서 그 기기에서 지운 북마크는 이 단계부터 다른 기기에 전해진다.
- 단계마다 운영에 배포한다(사용자 결정 2026-12-15, 원장 `docs/changes/2026-12-15-release-2.3.19.md`). 2단계가 운영에 배포되면 새 버전은 `sync.json`에 쓰지 않는다. 그래서 옛 버전의 기기는 새 기기의 변경을 업데이트한 뒤에 받는다(ADR-081 §4).
- 사용자는 이 재구현의 진행과 커밋, push, PR을 Claude에게 맡겼다(2026-12-13). 사용자가 정할 것은 묻지 않고 `docs/pending-decisions.md`에 선택지와 권고를 적고, 권고대로 진행한다. 머지는 사용자에게 묻는다.

## 전체 제약

- **파일 이름:** 정규식 `^(dev-)?(bookmarks|settings|position|progress|reading-log|device)-([0-9a-f-]{36})((-[a-z0-9]+)*)\.json$`이다. 운영 주소는 `dev-`가 없는 이름만, 다른 주소는 `dev-`가 붙은 이름만 쓴다. 운영 주소의 판단은 `drive-sync.js`의 `_IS_PROD_HOST` 하나다.
- **파일 형식:** `{"schemaVersion": 1, "deviceId": "<기기>", "data": <그 기능의 값>}`이다. `schemaVersion`이 1이 아니거나, `deviceId`가 이름의 식별자와 다르거나, `data`의 모양이 그 기능의 것이 아니면 그 파일은 건너뛴다. 건너뛴 파일은 읽지도 쓰지도 지우지도 않고 기록만 남긴다.
- **쓰지 않는 파일:** 새 버전은 `sync.json`(`dev-sync.json`)에 쓰지 않고 지우지도 않는다. 다른 기기의 파일과 모르는 이름의 파일도 쓰거나 지우지 않는다. 지우는 것은 자기 이름의 중복 파일과 「파일도 삭제」의 자기 파일뿐이다.
- **키:** 지금 키의 형식은 바꾸지 않는다(ADR-081 §8).
  - 새 키는 `bible-drive-files`와 `bible-sync-doc-hash` 둘이다.
  - 앱을 열 때 지우는 키는 일곱이다. `bible-drive-cache-file-id`, `bible-drive-cache-file-name`, `bible-drive-cache-etag`, `bible-drive-cache-synced-hash`, `bible-drive-cache-synced-u`, `bible-drive-base-ids`, `bible-drive-sync-updated`.
- **드라이브 요청:** API v3만 쓴다. 모든 드라이브 요청은 30초(`DRIVE_TIMEOUT_MS`)가 지나면 중단하고 `status` 0으로 끝낸다.
- **동기화 기록:** `sub`, 계정 해시, 이메일은 적지 않는다(ADR-077 §5). 파일은 기능 이름, 자기 파일인지, 가린 식별자(`L.mask("fileId", …)`)로 적는다. 기기 식별자가 든 파일 이름은 그대로 적지 않는다.
- **화면 글:** 낫표를 쓰지 않는다(`tests/unit/screen-text.test.js`). 화면 글은 짧은 안 2-3개를 `pending-decisions.md`에 적고 권고안으로 구현한다.
- **문서:** `docs/writing.md`의 「용어」와 문체 규칙을 따른다. 특히 「이긴다」 대신 「남는다」, 「흡수」 대신 「옮겨 담는다」를 쓴다. 고친 문서마다 `python3 tools/prose/prose.py lint --detail <파일>`을 실행하고, 판단 항목도 자기가 쓴 줄은 모두 본다.
- **커밋 제목:** `타입: 한국어 문구`(CLAUDE.md 「커밋 메시지 규칙」).
- **검증:** 작업마다 `npm run typecheck`와 `node --test tests/unit/*.test.js`를 실행한다. e2e는 그 작업의 새 시험만 `-k`로 실행하고, PR을 열기 전에 `test_drive_sync.py`와 `test_drive_sync_ios.py`를 한 번 실행한다(3분쯤). 작업 폴더에서는 `docs/workflow.md` 「작업 중 함정」의 e2e 요령을 따른다.
- **새 스크립트와 키의 등록:** 새 스크립트는 `index.html`, `sw.js`의 `SHELL_FILES`, `docs/topics/sync.md` 「소유 코드」, `docs/architecture.md` 모듈 표에 넣는다. `index.html`에서는 `store-v2.js` 뒤, `accounts.js` 앞에 둔다. 새 키는 `tests/e2e/conftest.py`의 `CLEAR_APP_STORAGE`와 `docs/architecture.md` §5에 넣는다.

## 해석과 판단

설계와 ADR-081이 정하지 않았거나 2단계 계획으로 넘긴 것을 이렇게 정했다(Claude 판단, 2026-12-15). 계획을 쓴 뒤 적대적 리뷰(2026-12-15)가 찾은 일곱 경우를 반영했다. 시각 0의 설정이 빈 기본값에 덮이는 것(해석 15), 멈춘 곳의 모르는 칸(해석 15), 「파일도 삭제」가 올리지 못한 파일을 놓치는 것(해석 11), 새 식별자를 만든 사이클의 올리기(해석 6), 기록을 저장하지 못할 때(해석 5), 형식이 맞지 않는 파일을 거듭 받는 것(해석 9), 그 밖의 모호한 곳(해석 1, 3, 10)이다.

1. **「올려야 함」은 표시 대신 기준 해시로 판단한다.**
   - 자기 파일마다 「마지막으로 합치거나 보낸 그 데이터의 해시」(기준 해시, `book.base[파일 이름]`)를 적는다.
   - 기기 안의 그 데이터의 해시가 기준 해시와 다르면 이 기기에서 고친 것이다. 저장하는 함수를 하나하나 고치지 않아도 북마크, 설정, 읽던 위치, 장 횟수, 가져오기, 옛 절 표기 고치기(`storage.js`)가 모두 잡힌다.
   - 병합 결과를 저장하면, 병합 전에 고친 것이 없던 기능만 기준 해시를 병합 결과로 바꾼다. 그래서 다른 기기의 변경을 합친 것만으로는 올리지 않는다.
   - 「병합 전에 고친 것」은 병합에 넣는 바로 그 기기 안 문서로 판단한다. 사이클을 시작할 때 판단하면, 받는 동안 고친 것의 기준 해시가 병합 결과로 바뀌어 올라가지 않는다.
   - 해시는 `dataHash`(그 데이터의 `JSON.stringify` 문자열의 cyrb53)다. 같은 기기 안에서만 비교하므로 키 순서를 맞출 필요가 없다. 저장된 문서에서 읽은 값은 `JSON.stringify`가 실패하지 않는다. `_stableJson`은 깊은 값에서 실패해 `""`를 돌려줄 수 있고, 빈 문자열끼리 같다고 보면 그 기능의 편집이 영영 올라가지 않는다(#919의 중요 지적 둘째와 같은 경우).
   - 해시로 정할 수 없는 경우는 자기 파일 이름의 목록 `book.forced`에 넣는다. 「기능 전체」를 넣을 때는 그때 이 기기가 쓰는 그 기능의 파일 이름을 모두 넣는다.
     - `sync.json`을 합쳐 데이터가 바뀐 파일
     - 다른 기기의 파일이나 `sync.json`이 사라졌을 때 그 기능의 파일 전체
   - 자기 파일에 대해 적어 둔 것(`own[이름]`)이 없는 파일은 늘 올린다. 그래서 처음 연결, 기록을 버린 뒤, 새 기기 식별자, 자기 파일이 목록에도 기록에도 없는 경우는 `forced` 없이 올라간다.
   - 올리기에 성공하면 기준 해시를 보낸 데이터의 해시로 바꾸고 `forced`에서 뺀다. 올리는 사이 같은 기능을 고쳤으면 기기 안의 해시가 보낸 것과 달라 다음 동기화에서 다시 올린다. 설계 「범위 밖과 남은 일」의 「보낸 상태와 지금 상태가 같을 때만 표시를 지운다」가 이것으로 지켜진다.
2. **문서 해시는 키 `bible-sync-doc-hash`에 따로 둔다.** 설계는 `bible-drive-files` 안에 두었다. 그런데 읽던 위치를 저장할 때마다(스크롤이 0.5초 멈출 때마다) 그 기록 전체를 다시 쓰게 되고, 그 기록은 계정이 바뀌면 버린다.
   - `saveLocal`이 문서를 쓴 직후 저장한 문자열의 cyrb53 해시를 앞에 `s2:`를 붙여 이 키에 쓴다. 이 쓰기가 거절되면 키를 지운다. 그러면 다음에 열 때 「다르다」로 판단하므로 안전한 쪽이다.
   - `drive-book.js`가 불러올 때(앱의 어떤 코드도 저장하기 전) 한 번 비교한다. 다르거나 키가 없으면 `bible-drive-files`를 지운다.
   - 기록이 없으면 모든 기능을 올리고, 올리기 전에 자기 파일을 받아 합친다(해석 6). 그래서 설계의 「자기 파일까지 다시 받아 합친 뒤 모든 기능에 올려야 함 표시」와 같다.
   - 문서도 해시 키도 없으면 같은 것으로 본다.
3. **`bible-drive-files`는 계정 해시와 기기 식별자를 함께 적는다.**
   - 형식: `{v: 1, gen, account, deviceId, firstConnected, own: {[이름]: {id, version, md5, sent?, sending?, deleteRequested?, writtenAt?}}, others: {[파일 식별자]: {name, md5, skipped?}}, base: {[이름]: 해시}, forced: [이름], listed: [파일 식별자]}`
   - `gen`은 기록을 새로 만들 때 정하는 임의의 값이다. 저장은 저장된 기록의 `gen`이 읽을 때와 같을 때만 한다. 읽을 때 기록이 없었으면 그때도 없을 때만 한다. 다른 탭이 불러올 때 기록을 지웠는데(해석 2) 사이클 중인 탭이 옛 기록을 다시 써 그 지움을 되돌리는 것을 막는다. 사이클은 잠금 안에서 기록을 읽고 쓰므로, 잠금 밖에서 쓰는 것은 그 지움뿐이다.
   - 계정이나 기기 식별자가 지금과 다르면 읽지 않고 빈 기록으로 시작한다. 그래서 1단계의 계정 바꾸기(`syncAccounts.settle`)는 이 기록을 지우지 않아도 된다. 지우던 `sync.json` 캐시와 기준 목록은 앱을 열 때 지운다(전체 제약).
   - 기록은 연결을 해제해도 지우지 않는다(ADR-081 §5).
   - 저장은 `syncAccounts.writable()`이 거짓이면 하지 않는다. 지금의 `_saveCache`와 같다.
4. **잠금은 동기화 사이클 전체에 둔다**(1단계 PR #936 리뷰에서 넘김, `drive-sync-redesign-plan.md` 「다음 단계」).
   - 이름은 `bible-drive-sync`다. 계정 판단도 그 안에서 한다.
   - 잠금에 들어가면 `syncAccounts.writable()`을 한 번 본다. 쓸 수 없으면 지금처럼 다시 불러온다.
   - 올리기 앞에서는 값싼 동기 확인(`_accountMoved`)만 남긴다.
   - 1단계의 계정 잠금(`bible-sync-account`, `withAccountLock`)과 파일 만들기 잠금(`bible-sync-create`)은 없앤다.
   - 받기만 하는 사이클은 잠금을 기다리지 않는다(`ifAvailable: true`). 다른 탭이 쥐고 있으면 아무것도 하지 않고 IDLE로 돌아간다. 새 이벤트 `SYNC_SKIPPED`를 쓰며, 시도 횟수와 재시도 횟수를 건드리지 않는다. 다른 사이클은 기다린다.
   - 잠금은 네트워크 요청 내내 쥔다. 그래서 모든 드라이브 요청에 30초 시간 제한을 둔다.
   - Web Locks가 없는 브라우저(iOS 15.4 전)에서는 잠그지 않는다. 같은 기기의 두 탭이 겹치면 복원한 기기로 잘못 판단할 수 있지만 잃는 것은 없다(설계 「동기화 한 번의 차례」 1).
5. **보낸 본문의 해시는 `dataHash`(해석 1)다.** 설계는 SHA-256을 적었다. 이 해시는 「받은 본문이 내가 보낸 것인가」를 비교하는 데만 쓰므로 53비트로 충분하고, 동기로 계산된다. 받은 본문을 `JSON.parse`한 뒤 다시 `JSON.stringify`하면 보낸 문자열과 같다.
   - 올리기 직전 `own[이름].sending`에 보낼 데이터의 해시를 적어 저장한다. 성공하면 `sent`로 옮긴다.
   - 응답을 받지 못한 올리기도 다음 동기화에서 자기 것으로 판단한다.
   - `sending`을 저장하지 못하면 이번 사이클은 올리지 않고 실패(까닭 `book_save`)로 끝낸다. 저장하지 못한 채 올리면 다음 사이클이 자기 올리기를 다른 기기의 쓰기로 잘못 판단해 새 식별자를 만들고, 저장 공간이 찬 동안 그 일을 되풀이한다.
6. **자기 파일 확인**(설계 「복원한 기기」를 이 버전이 쓰는 이름에 적용한다). 기기 식별자는 잠금 안에서 사이클마다 한 번 읽고, 그 사이클 동안 바꾸지 않는다. 목록의 자기 이름 파일마다:

   | 경우 | 하는 일 |
   | --- | --- |
   | 목록에 있고 적어 둔 것이 없다 | 받아 합치고 `id`, `version`, `md5`를 적는다. 그 기능은 `forced`에 넣는다(처음 연결이거나 기록을 버렸다) |
   | 적어 둔 `md5`와 같다 | 아무것도 하지 않는다 |
   | 다르고, 받은 데이터의 해시가 `sent`나 `sending`과 같다 | 응답을 받지 못한 자기 올리기다. `version`과 `md5`를 고쳐 적는다 |
   | 다르고 해시도 다르다 | 같은 식별자를 쓰는 다른 기기다. 그 파일을 다른 기기의 것으로 합쳐 저장한다. 그 뒤 새 기기 식별자를 만들고(`renewDeviceId`) 새 식별자의 빈 기록을 저장한 다음, 이번 사이클은 아무것도 올리지 않고 끝낸다(결과의 `rerun`). 다음 사이클이 새 식별자로 모두 올린다. 이번 사이클이 옛 식별자로 올리면 다른 기기의 파일을 덮어쓴다 |
   | 받지 못했다 | 그 기능은 이번에 올리지 않는다. 확인하지 못한 파일을 덮어쓰지 않는다 |
   | 목록에 없는데 적어 둔 것이 있다 | 그 `id`로 올린다. 404이면 새로 만든다. 목록이 늦게 보여 중복 파일이 생기는 것을 줄인다 |
   | 같은 이름이 둘 이상이다 | `createdTime`이 이른 것을 남긴다. 같으면 식별자가 작은 것이다. 나머지는 받아 합치고, 남긴 파일에 올리기가 성공한 뒤 지운다 |

   식별자와 체크섬을 함께 복원한 두 기기가 같은 목록을 보고 동시에 올리면 한쪽의 쓰기가 덮인다(설계 「범위 밖과 남은 일」의 2단계 넷째). 이 경우는 받아들인다.
   - 덮인 기기의 상태는 그 기기 안에 있다. 다음 동기화에서 위 표의 넷째 줄로 판단해 새 식별자로 모두 다시 쓴다.
   - 그 기기가 다시 동기화하지 않으면 잃지만, 이는 올리지 못한 편집이 있는 기기가 사라진 경우와 같다.
   - 조건부 쓰기가 없어 쓰기 자체를 막을 방법이 없다.
7. **기능별 데이터:**
   - `bookmarks`: `{items, tombstones}`. 항목의 `expanded`는 뺀다.
   - `settings`: 동기화 문서의 `settings`.
   - `position`: `lastRead`(없으면 `null`).
   - `progress`: `reading`에서 `log`만 뺀 것이다. 모르는 칸은 남는다.
   - `reading-log`: `reading.log`의 건을 센 시각(UTC)의 해마다 나눈 배열이다. 그 기기의 `reading-log`로 시작하는 파일은 뒷부분과 상관없이 모두 합친다.
   - 동기화 문서 맨 위의 모르는 칸은 기기 안에만 남고 어느 파일에도 올리지 않는다. 그런 칸을 쓰는 버전이 없다.
   - 받은 파일은 그 기능만 담은 동기화 문서로 바꿔(`docFrom`) 병합 함수에 넣는다.
8. **`sync.json`:** 이름이 정확히 `<접두사>sync.json`인 파일을 모두 읽는다. 1단계에서 두 탭이 하나씩 만든 파일이 남았어도 이어진다(1단계 PR #936 리뷰에서 넘김). `validateRemote`를 통과하지 못하면 건너뛴다. 이번 동기화에서 `sync.json`을 하나라도 받았으면, 병합으로 기기 안의 값이 바뀐 기능을 모두 `forced`에 넣는다. 다른 기기의 파일 때문에 바뀐 기능까지 들어가 한 번 더 올릴 수 있지만, 옛 기기가 `sync.json`을 바꿀 때만 생긴다.
9. **실패:**
   - 목록 실패는 사이클의 실패다(지금처럼 다시 시도한다). 파일을 만들거나 지우지 않는다.
   - 받기의 401은 사이클의 401이다. 다른 실패는 그 파일만 건너뛰고 체크섬을 적지 않는다.
   - 받았지만 형식이 맞지 않아 건너뛴 파일은 `others`에 `{name, md5, skipped: true}`로 적는다. 체크섬이 바뀔 때까지 다시 받지 않고, 기록도 한 번만 남긴다. 30-40초마다 받기만 하는 사이클이 같은 파일을 받고 기록하면, 진단에 남는 20줄에서 다른 오류가 밀려난다(지금 코드의 `_pullMergeFailLogged`와 같은 까닭).
   - 올리기는 처음 실패한 곳에서 멈추고 사이클의 실패로 끝낸다. 남은 기능은 기준 해시와 `forced`가 그대로라 다음 사이클에서 올린다.
   - `bible-drive-files` 저장이 거절되면 기록하고 계속한다. 다음 사이클은 받은 파일을 다시 받는다.
10. **기기 정보 파일**(`device-<기기>.json`):
    - `data`는 `{platform: {os, browser, standalone}, firstConnected: "YYYY-MM-DD", appVersion, deleteRequested?: true}`다.
    - `os`와 `browser`는 사용자 에이전트로 어림한다. 아이패드는 Mac으로 알린다(설계).
    - `firstConnected`는 기록의 `firstConnected`다. 기록에 없으면 받은 자기 기기 정보 파일의 값, 그것도 없으면 오늘(기기 시각, UTC)이고, 정하면 기록에 적는다.
    - 받기만 하는 사이클이 아니면, 목록에 없거나, 기록의 `own[이름].writtenAt`(마지막으로 쓴 기기 시각)이 24시간 넘게 지났거나, 적어 둔 것에 `deleteRequested`가 있으면 다시 쓴다. 마지막 경우는 다시 연결한 기기가 표시를 지우는 것이다. 기기 시각끼리 비교한다. 서버의 `modifiedTime`과 비교하면, 시계가 하루 넘게 빠른 기기는 동기화할 때마다 다시 쓴다.
11. **「파일도 삭제」의 차례**(설계 「범위 밖과 남은 일」의 2단계 첫째와 둘째):
    1. 지금처럼 판단한 계정을 확인하고 동기화를 멈춘다.
    2. 잠금을 기다린다. 10초(`CYCLE_WAIT_MS`)를 넘기면 확인하지 못한 것으로 끝낸다.
    3. 잠금 안에서 보통 사이클을 한 번 실행해 올리지 않은 변경을 먼저 올린다. 401이면 지금처럼 같은 계정인지 확인하는 갱신을 한 번 하고 다시 실행한다. 결과가 `rerun`이면 한 번 더 실행한다.
       - 상태 기계는 이미 멈췄으므로(`_stopSync`가 토큰을 지우고 DISABLED로 바꾼다) 이 사이클에는 보통 사이클과 다른 의존성을 넘긴다.
       - `token`은 멈추기 전에 읽어 둔 토큰이다. `isLive`는 늘 참이다.
       - `accountMoved`는 판단한 계정이 더 이상 기억한 계정이 아니거나 쓸 수 없는 페이지일 때 참이다. 다시 불러오지는 않는다.
       - `apply`는 `_applyMergedDoc`이다.
    4. 사이클이 `done`이 아니거나 결과의 `pending`(올려야 했는데 올리지 못한 자기 파일)이 비어 있지 않으면 확인하지 못한 것이다. 받지 못해 건너뛴 자기 파일이나 저장하지 못한 병합이 그 경우다. 그대로 표시를 쓰면 방금 지운 북마크의 삭제 기록이 드라이브에 없는 채로 남는다.
    5. 그 사이클의 목록에 자기 파일이 아닌 파일이 하나라도 있으면 자기 기기 정보 파일에 `deleteRequested: true`를 써 올린다. 다른 기기의 파일, 오래된 기기의 파일, `sync.json`이 그런 파일이다. 없으면 자기 이름의 파일(뒷부분과 상관없이)을 모두 지운다.
    6. 토큰을 무효화한다.

    `true`는 표시를 썼거나 지운 것이고, `false`는 확인하지 못한 것이다.
12. **세션 객체와 멈춤 표시**(1단계 PR #936 리뷰에서 넘김):
    - 상태 기계의 계정 상태(`_gate`, `_settledToken`, `_settledHash`, `_held`, `_email`)를 객체 `_session` 하나로 모은다. 계정을 판단하는 함수들은 그 객체만 읽고 쓴다.
    - 이 페이지가 아는 계정(`knownHash`)은 `store-v2.js`와 `storage.js`가 쓰기를 막는 데 쓰므로 `accounts.js`에 둔다.
    - `isHeld()`를 내보내고, 설정의 백업 및 동기화에 `stopped`일 때의 줄을 보인다. 지금은 IDLE로 보인다. `reloading`은 곧 다시 불러오므로 보이지 않는다.
13. **412와 캐시를 없앤다.** 조건부 요청을 쓰지 않으므로 까닭 `"412"`, `MAX_CONFLICTS`, `conflictFails`, 304 경로를 없앤다. `sync.json` 캐시, 기준 목록 API(`saveBaseIds`, `clearBaseIds`, `goneFromDrive`), `buildSyncPayload`, `transport`의 `findSyncFileId`, `downloadSyncFile`, `uploadSyncFile`, `driveFileName`도 없앤다.
14. **옛 버전 시험의 대상은 2.3.19다.** 설계는 2.3.18을 적었다. 2단계가 운영에 배포될 때 `rollback.yml`이 되돌리는 버전은 그때의 운영 버전이다. 시험할 때 마지막 정식 태그(`gh release list --exclude-pre-releases --limit 1`)를 쓴다.
15. **시각이 같은 두 사본에서 남길 쪽**(설계 「병합」의 같은 시각 규칙을 고친다). 차례대로 비교해 처음으로 다른 곳에서 정한다.
    1. 값(`v`)이 있는 쪽. `null`이거나 없는 쪽보다 앞선다. 설정과 읽던 위치에만 해당한다.
    2. 자기 키가 더 많은 쪽.
    3. `_stableJson` 문자열이 사전순으로 뒤에 오는 쪽. `_stableJson`이 실패하면 `JSON.stringify` 문자열로 비교한다.

    세 단계 모두 두 사본만 보고 정해지는 전순서다. 그래서 합치는 차례와 상관없이 같은 쪽이 남는다.
    - 1단계가 없으면 1.3.0 전부터 쓴 기기에서 옮긴 시각 0의 설정(`_docFromLegacyKeys`)이 빈 문서의 기본값 `{v: null, _u: 0}`에 덮인다. `{"_u":0,"v":null}`이 `{"_u":0,"v":18}`보다 사전순으로 뒤에 오기 때문이다. 받은 파일은 그 기능만 담은 문서라 다른 기능의 설정은 늘 기본값이다(해석 7). 덮인 값은 그 기기의 설정 파일로 올라가 새 기기에 전해지지 않는다(2026-12-15 계획 리뷰).
    - 2단계가 없으면 나중 버전이 칸을 더한 기록(ADR-078 §3의 `partial`의 `u`)과 그 칸을 모르는 기록이 같은 시각일 때, 칸이 없는 쪽이 사전순으로 뒤에 와 남을 수 있다.
    - 멈춘 곳(`_mergePartial`)은 남길 기록을 통째로 남긴다. 지금은 `{r, n, v, d}`만 새로 만들어 다른 칸을 버린다(`store-v2.js`의 `best = …`).

## 검토할 곳

작업의 시험이 다루지 않으면 사람이 겪기 쉬운 경우다. 줄마다 맡은 작업에 시험을 넣었다.

1. 드라이브 파일의 본문이 JSON이 아니거나 `data`의 모양이 틀리거나 `deviceId`가 이름과 다르다. 그 파일만 건너뛰고 체크섬을 적지 않으며, 나머지는 동기화한다(작업 2, 5).
2. 목록이 한 쪽(1,000개)을 넘는다. 모든 쪽을 읽는다. 한 쪽이라도 실패하면 목록 실패다(작업 3).
3. 잠금을 쥔 탭의 드라이브 요청이 응답하지 않는다. 30초 뒤 실패로 끝나고 잠금을 놓아, 다른 탭이 동기화한다(작업 3, 6).
4. 저장 공간이 가득 차 병합 결과를 저장하지 못한다. 올리지 않고, 체크섬도 기준 해시도 적지 않는다. 다음 사이클은 같은 파일을 다시 받는다(작업 5).
5. 올리는 동안 사용자가 같은 북마크를 고친다. 그 편집은 다음 사이클에서 올라간다(작업 5).

---

### 작업 1: 병합 규칙과 문서 해시

**파일:**
- 고침: `js/sync/store-v2.js`, `js/types.d.ts`
- 시험: `tests/unit/store-v2.test.js`

**인터페이스:**
- 내놓는 것(`window.syncStoreV2`):
  - `dataHash(value: unknown): string`: `JSON.stringify(value) ?? "null"`의 cyrb53(해석 1).
  - `mergeAll(local: SyncDoc, sources: SyncDoc[]): SyncDoc`: `mergeDocs`를 차례로 적용한다. `expanded`는 `local`의 값만 남는다.
  - `remoteChanges(local: SyncDoc, merged: SyncDoc): boolean`: 상태 기계의 `hadRemoteChanges` 식을 옮긴 것.
  - `docHashMatches(): boolean`. `saveLocal`은 `bible-sync-doc-hash`를 쓴다(해석 2).
  - `renewDeviceId(): string`: 새 36자 식별자를 `bible-sync-meta`에 쓰고 돌려준다. 쓰지 못하면 그 페이지 동안만 쓴다(`_unsavedMeta`와 같다).

- [ ] **1단계: 실패하는 시험을 쓴다.**
  - `merge: same time keeps the copy whose stable JSON sorts later, on either side`: 북마크 항목, 설정, `lastRead` 각각 `mergeDocs(a, b)`와 `mergeDocs(b, a)`의 결과가 같다.
  - `merge: a setting moved from the legacy keys at time 0 stays over the empty default`: `{v: 18, _u: 0}`과 `{v: null, _u: 0}`, 두 차례 모두 18. `false`, `"dark"`, 0도 같다(해석 15의 1).
  - `merge: at the same time the copy with more keys stays`: 두 차례 모두(해석 15의 2).
  - `merge: a stopped read keeps all its fields`: 남은 `partial` 기록에 모르는 칸 `u`가 그대로 있다(해석 15).
  - `merge: a folder keeps this device's expanded whichever copy stays`: 기기의 폴더는 `expanded: true`이고 시각이 이르다. 드라이브 사본은 늦고 `expanded`가 없다. 결과는 드라이브 사본의 내용에 `expanded: true`다.
  - `merge: stopped reads compare round, verses, time, then text`: `d`가 없는 쪽을 가장 작게 본다. 두 차례의 결과가 같다.
  - `merge: an unknown field that differs keeps the later stable JSON on both orders`: `_copyUnknown`.
  - `mergeAll: every order of four sources gives the same document`: 시드를 둔 난수로 겹치는 식별자, 같은 시각, 시각 0의 설정과 빈 기본값, 모르는 칸, 멈춘 곳, 읽은 때의 기록을 가진 문서 넷을 만든다. 24가지 차례의 결과를 키 순서를 맞춘 JSON으로 비교하면 모두 같다(시험 파일의 도우미).
  - `saveLocal writes the doc hash; a doc an older build wrote does not match; no doc and no hash match`.
  - `renewDeviceId writes a new 36-character id and getDeviceId returns it`.
- [ ] **2단계: 실행해 실패를 확인한다.** `node --test tests/unit/store-v2.test.js`. 새 함수가 없다는 실패다.
- [ ] **3단계: 구현한다.**
  - 시각이 같으면 해석 15의 차례로 비교한다. 북마크 항목은 `expanded`를 뺀 사본을 비교한다.
  - 남는 사본에는 `local`의 `expanded`를 붙인다(`_withLocalExpand`를 모든 경우에 쓴다).
  - `_mergePartial`은 설계 「병합」의 차례(회차, 본 절 수, 걸린 시간)로 비교하고, 모두 같으면 해석 15로 정한다. 남길 기록은 자기 키를 모두 복사한다.
  - `_copyUnknown`은 두 쪽의 값이 다르면 해석 15로 정한다.
  - `mergeDocs`의 주석에서 「같은 시각이면 드라이브의 사본」을 지운다.
- [ ] **4단계: 실행해 통과를 확인한다.** `node --test tests/unit/store-v2.test.js tests/unit/state-machine.test.js`. 상태 기계 시험 가운데 「같은 시각이면 드라이브」를 확인하던 것은 새 규칙으로 고친다.
- [ ] **5단계: 커밋한다.** `feat: 시각이 같은 사본은 합치는 차례와 상관없이 같은 쪽을 남기기`

### 작업 2: 파일 이름과 형식(`drive-files.js`)

**파일:**
- 새로: `js/sync/drive-files.js`, `tests/unit/drive-files.test.js`
- 고침: `index.html`, `sw.js`, `tests/unit/harness.js`(`loadDriveFiles`), `js/types.d.ts`, `js/drive-sync.js`(`window._syncFilePrefix`)

**인터페이스:**
- 쓰는 것: `V2.dataHash`(작업 1)
- 내놓는 것(`window.syncDriveFiles`):
  - `KINDS`: `["bookmarks", "settings", "position", "progress", "reading-log", "device"]`
  - `prefix(): "" | "dev-"`: `window._syncFilePrefix`가 `""`이면 `""`, 그 밖에는 `"dev-"`다. 설정이 빠져도 운영 파일을 건드리지 않는 쪽이다.
  - `legacyName(): string`: `prefix() + "sync.json"`
  - `parseName(name: string): {kind: FileKind, deviceId: string, suffix: string} | null`
  - `ownName(kind: FileKind, deviceId: string, year?: number): string`
  - `wrap(deviceId: string, data: unknown): string`
  - `unwrap(parsed: ParsedName, body: unknown): unknown | null`
  - `ownFiles(doc: SyncDoc, deviceId: string): {name: string, kind: FileKind, data: unknown}[]`: 기기 정보 파일을 뺀 자기 파일 전부. 읽은 때의 기록은 해마다 하나다.
  - `docFrom(kind: FileKind, data: unknown): SyncDoc`
  - `deviceInfo(o: {ua: string, standalone: boolean, appVersion: string, firstConnected: string, deleteRequested?: boolean}): DeviceInfoData`

- [ ] **1단계: 실패하는 시험을 쓴다.**
  - `parseName`:
    - 운영과 dev의 이름을 읽는다.
    - 모르는 기능, 35자 식별자, 대문자를 거절한다.
    - 뒷부분 `-2026`, `-delta`, `-2027-delta`를 받아들인다.
    - `sync.json`은 기능 파일로 읽지 않는다.
    - 운영에서 `dev-` 이름을, dev에서 `dev-` 없는 이름을 거절한다.
  - `unwrap`은 `schemaVersion` 2, 다른 `deviceId`, `items`가 없는 북마크, 배열이 아닌 읽은 때의 기록, JSON이 아닌 본문(`null`)에 `null`을 돌려준다.
  - `ownFiles`:
    - 북마크에서 `expanded`를 뺀다.
    - `progress`는 `log`가 없고 `reading`의 모르는 칸은 남는다.
    - 센 시각이 2026-12-31 23:30(UTC, 한국 시각 2027-01-01 08:30)인 건은 2026년 파일에 간다.
  - `round trip`: `mergeAll(빈 문서, ownFiles(doc)마다 docFrom)`의 동기화하는 부분이 `doc`의 그것과 같다(`expanded`와 맨 위의 모르는 칸은 뺀다). `doc`에는 시각 0의 설정이 있다.
  - `deviceInfo`: 아이폰 홈 화면 앱, 안드로이드 Chrome, Mac Safari(아이패드도 이것)의 `os`와 `browser`.
- [ ] **2단계: 실행해 실패를 확인한다.** `node --test tests/unit/drive-files.test.js`
- [ ] **3단계: 구현한다.** `drive-sync.js`는 `window._syncFilePrefix = _IS_PROD_HOST ? "" : "dev-"`를 둔다. `index.html`은 `store-v2.js` 바로 뒤에 넣고, `sw.js` `SHELL_FILES`에 넣는다.
- [ ] **4단계: 실행해 통과를 확인한다.** `npm run typecheck && node --test tests/unit/*.test.js`
- [ ] **5단계: 커밋한다.** `feat: 기기마다 기능별 드라이브 파일의 이름과 형식 모듈`

### 작업 3: 드라이브 요청

**파일:**
- 고침: `js/sync/transport.js`, `js/types.d.ts`
- 시험: `tests/unit/transport.test.js`

**인터페이스:**
- 내놓는 것(`window.syncTransport`):
  - `listAppFiles(token): Promise<{status: number, files: DriveListedFile[]}>`
    - `DriveListedFile`은 `{id, name, md5: string | null, version: string | null, modifiedTime: string | null, createdTime: string | null}`다.
    - `spaces=appDataFolder&pageSize=1000&fields=nextPageToken,files(id,name,md5Checksum,version,modifiedTime,createdTime)`를 쓰고, `q`는 쓰지 않는다.
    - `nextPageToken`을 따라 모든 쪽을 읽는다.
  - `downloadFile(token, id): Promise<{status: number, body: unknown}>`: 2xx인데 본문을 읽지 못하면 `status` 0.
  - `uploadFile(token, {id?, name, text}): Promise<{ok: boolean, status: number, file: {id, version, md5} | null}>`
    - `id`가 있으면 PATCH(`uploadType=media`)로, 없으면 이름과 `parents: ["appDataFolder"]`를 담은 `multipart` POST로 올린다.
    - 둘 다 `fields=id,version,md5Checksum`을 붙인다.
  - `deleteFile(token, id): Promise<{ok, status}>`: 지금의 `deleteSyncFile`의 이름을 바꾼 것이다.
  - `DRIVE_TIMEOUT_MS = 30_000`: `driveFetch`와 올리기 모두에 쓴다. 시간이 지나면 중단하고 `status` 0이다.

- [ ] **1단계: 실패하는 시험을 쓴다.**
  - `listAppFiles reads every page`: 두 쪽.
  - `a failed second page fails the listing`: 그 status, `files: []`.
  - `the list asks for md5Checksum, version, modifiedTime and createdTime`
  - `uploadFile creates with name and parent and returns id, version and md5`
  - `uploadFile updates by id and passes a 404 through`
  - `a request that never answers ends with status 0 after DRIVE_TIMEOUT_MS`: 시험이 `setTimeout`을 바로 실행하는 것으로 바꾸고, `fetch`는 끝나지 않는다.
- [ ] **2단계: 실행해 실패를 확인한다.** `node --test tests/unit/transport.test.js`
- [ ] **3단계: 구현한다.** 옛 함수(`findSyncFileId` 등)는 작업 6이 상태 기계를 바꿀 때 지운다.
- [ ] **4단계: 실행해 통과를 확인한다.** `npm run typecheck && node --test tests/unit/transport.test.js`
- [ ] **5단계: 커밋한다.** `feat: 드라이브 파일 목록, 받기, 올리기 요청과 시간 제한`

### 작업 4: 파일 기록(`drive-book.js`)

**파일:**
- 새로: `js/sync/drive-book.js`, `tests/unit/drive-book.test.js`
- 고침: `index.html`(`drive-files.js` 뒤), `sw.js`, `tests/unit/harness.js`, `tests/e2e/conftest.py`, `js/types.d.ts`

**인터페이스:**
- 쓰는 것: `V2.docHashMatches`(작업 1), `syncAccounts.writable`
- 내놓는 것(`window.syncDriveBook`):
  - `KEY = "bible-drive-files"`
  - `load(account: string, deviceId: string): FilesBook`: 키가 없거나 망가졌거나 `account`, `deviceId`가 다르면 빈 기록이다. 빈 기록의 `forced`는 모든 기능이다.
  - `save(book: FilesBook): boolean`: 쓸 수 없는 페이지이거나 거절되면 `false`.
  - 불러올 때 한 번: 문서 해시가 다르면 `KEY`를 지운다(해석 2). 전체 제약의 일곱 키를 지운다.

- [ ] **1단계: 실패하는 시험을 쓴다.**
  - `a record of another account or device id reads as empty with every kind forced`
  - `damaged JSON reads as empty`
  - `save is refused on a page that may not write`
  - `save is refused when the stored record's gen changed or it was removed after load`(해석 3)
  - `loading drops the record when the doc hash does not match, and keeps it when it does`
  - `loading removes the seven retired keys`
- [ ] **2단계: 실행해 실패를 확인한다.** `node --test tests/unit/drive-book.test.js`
- [ ] **3단계: 구현한다.** `conftest.py`의 `CLEAR_APP_STORAGE`에 `bible-drive-files`와 `bible-sync-doc-hash`를 넣는다.
- [ ] **4단계: 실행해 통과를 확인한다.** `npm run typecheck && node --test tests/unit/*.test.js`
- [ ] **5단계: 커밋한다.** `feat: 계정과 기기를 함께 적는 드라이브 파일 기록`

### 작업 5: 동기화 한 번(`cycle.js`)

**파일:**
- 새로: `js/sync/cycle.js`, `tests/unit/cycle.test.js`
- 고침: `index.html`(`state-machine.js` 앞), `sw.js`, `tests/unit/harness.js`, `js/types.d.ts`

**인터페이스:**
- 쓰는 것: 작업 1-4의 함수
- 내놓는 것(`window.syncCycle`):
  - `run(deps: CycleDeps): Promise<CycleOutcome>`
    - `CycleDeps`는 `{token, pull, account, appVersion, isLive(at): boolean, accountMoved(at): boolean, apply(merged, hadRemoteChanges, before): SaveOutcome}`다.
    - `CycleOutcome`은 다음 셋 가운데 하나다.
      - `{type: "done", hasOthers: boolean, ownIds: string[], pending: string[], rerun: boolean}`. `pending`은 올려야 했는데 이번에 올리지 못한 자기 파일 이름이다(확인하지 못해 건너뛴 파일, 저장하지 못한 병합). `rerun`은 새 기기 식별자를 만들어 다음 사이클이 바로 필요하다는 뜻이다. 상태 기계는 `rerun`이면 `_resyncRequested`를 세운다.
      - `{type: "fail", reason: "401" | "http_<n>" | "book_save"}`
      - `{type: "ended"}`: 로그아웃이나 계정 바뀜으로 멈췄다. 상태 기계는 아무것도 보내지 않는다.
  - `finishDelete(deps, done): Promise<{ok: boolean, reason?: string}>`: 작업 7이 쓴다(해석 11의 4).
- 하네스: `makeDriveWorld()`와 `loadDevice({world, storage?})`.
  - `makeDriveWorld()`는 한 계정의 가짜 드라이브다.
    - 파일마다 이름, 본문, 실제 md5, 1씩 오르는 `version`, 세계 시계로 매긴 `createdTime`과 `modifiedTime`이 있다.
    - 실패와 보류 연결점: `failList`, `failDownload(id)`, `failUpload(name)`, `holdUpload(name)`, `loseResponse(name)`(올리기는 반영하고 `status` 0으로 답한다), `pageSize`.
  - `loadDevice()`는 기기 하나를 `vm` 컨텍스트 하나에 만든다. 실제 모듈 다섯(`store-v2.js`, `drive-files.js`, `drive-book.js`, `accounts.js`, `cycle.js`)을 불러온다. `run()` 도우미의 `apply`는 `saveLocal`과 `applyToLegacyKeys`만 한다.

- [ ] **1단계: 실패하는 시험을 쓴다.** 시험마다 확인하는 것을 적는다.
  1. `first sync writes one file per feature and the device file, never sync.json`: 이름 목록. 미리 넣어 둔 `sync.json`의 본문과 `version`이 그대로다.
  2. `an edit on one device reaches another, which uploads nothing`: 다른 기기의 올리기는 0번이다.
  3. `with nothing new a sync is one list request`
  4. `three devices converge whatever order they sync in`: 시각이 같은 편집을 섞어 세 기기를 여러 차례로 동기화한다. 동기화하는 부분을 키 순서를 맞춘 JSON으로 비교하면 모두 같고, 마지막 차례에는 올리기가 없다.
  5. `sync.json is read and never written, and the features it changed go up once`: 같은 `sync.json`으로 다시 동기화하면 올리지 않는다.
  6. `every file named sync.json is read`
  7. `a vanished file makes the features it held go up`: 받기만 하는 사이클이 본 사라짐도 다음 보통 사이클이 올린다.
  8. `a copied device that overwrote our file is merged, then everything goes up under a new id`: 기기 안의 저장소를 복사해 두 기기를 만든다. 판단한 사이클은 아무것도 올리지 않고 `rerun`이다. 그 사이클에 옛 이름의 파일은 바뀌지 않는다. 다음 사이클 뒤 두 편집 모두 새 식별자의 파일과 옛 이름의 파일 가운데 어딘가에 있다.
  9. `a lost upload response is our own write`: `loseResponse`로 다음 사이클에서 식별자를 바꾸지 않는다.
  10. `two own files of one name: the earliest stays, the other is merged then deleted`
  11. `a failed download records no checksum and is fetched next time`
  12. `a refused save uploads nothing and records nothing`: `apply`가 `"full"`.
  13. `an edit during the upload goes up next cycle`: `holdUpload`.
  14. `a reset record downloads this device's own files before it uploads`: 기기 안 문서에서 빠진 읽은 때의 기록 한 건이 자기 파일에서 돌아온다(해석 2).
  15. `a damaged file or one with another deviceId is skipped and logged; the rest syncs`(검토할 곳 1)
  16. `reading-log entries go to their UTC year's file; an unchanged year is not uploaded again`
  17. `the device file is written when missing or older than 24 h, not otherwise; a receive-only cycle never writes it`
  18. `a 401 anywhere ends with fail 401; a list failure creates and deletes nothing`
  19. `a delete-requested device's tombstone removes the bookmark here`
  20. `when the account moved before an upload nothing more goes up`: `accountMoved`가 참이면 `ended`.
  21. `a recorded own file missing from the list is updated by id; a 404 creates it`
  22. `a listing of two pages is read whole`(검토할 곳 2)
  23. `an edit made during the downloads still goes up`: 받기를 보류한 사이에 북마크를 고친다. 그 사이클이나 다음 사이클에서 올라간다(해석 1).
  24. `when sending cannot be saved nothing is uploaded and the cycle fails with book_save`: 다음 사이클에서 식별자를 바꾸지 않는다(해석 5).
  25. `an invalid file is downloaded and logged once until its checksum changes`(해석 9)
  26. `a skipped own file and a refused save are reported in pending`
  27. `the device file age is read from the record: a clock two days ahead does not rewrite it every cycle`(해석 10)
  28. `a setting at time 0 on an old device reaches a new device through sync.json`(해석 15)
- [ ] **2단계: 실행해 실패를 확인한다.** `node --test tests/unit/cycle.test.js`
- [ ] **3단계: 구현한다.** 설계 「동기화 한 번의 차례」의 2-8을 해석 1, 6-10대로 구현한다. 9(정리)는 4단계다.
  - 받기는 동시에 넷까지 한다.
  - 기기 안의 문서는 병합 직전에 읽는다. 읽기와 `apply` 사이에 `await`가 없어야 한다(지금 `_syncCycle`의 규칙).
  - 기준 해시는 `apply`가 돌려준 뒤 같은 객체에서 계산한다. `apply`는 옛 절 표기를 고친 뒤 저장하기 때문이다.
  - `await`마다 `isLive`를 보고, 올리기마다 그 앞에서 `accountMoved`를 본다.
  - 기기 식별자는 사이클마다 `V2.getDeviceId()`로 읽는다.
- [ ] **4단계: 실행해 통과를 확인한다.** `npm run typecheck && node --test tests/unit/*.test.js`
- [ ] **5단계: 커밋한다.** `feat: 기기별 파일로 동기화하는 사이클`

### 작업 6: 상태 기계를 새 사이클로 바꾸기

**파일:**
- 고침: `js/sync/state-machine.js`, `js/sync/accounts.js`, `js/sync/transport.js`, `js/sync/store-v2.js`, `js/app/storage.js`, `js/drive-sync.js`, `js/types.d.ts`
- 시험: `tests/unit/state-machine.test.js`, `tests/unit/accounts.test.js`, `tests/unit/transport.test.js`, `tests/unit/store-v2.test.js`, `tests/unit/harness.js`

**인터페이스:**
- 쓰는 것: `syncCycle.run`(작업 5)
- 내놓는 것:
  - 상태 기계의 `isHeld(): boolean`, `driveSync.isHeld()`
  - 이벤트 `SYNC_SKIPPED`
  - 지운 것: `SYNC_FAIL`의 까닭 `"412"`, `SyncMachineCtx.conflictFails`, `syncAccounts.withAccountLock`, 해석 13의 함수들

- [ ] **1단계: 시험을 옮기고 새 시험을 쓴다.**
  - 지울 시험: 옛 사이클의 안쪽(캐시, 304, 412, 파일 만들기와 그 잠금, 기준 목록, 찾기 실패에서 두 번째 파일을 만들지 않기)을 본 시험이다. 같은 성질은 작업 5의 시험이 본다. 지운 시험과 대신하는 시험을 원장에 표로 적는다.
  - 고칠 시험: 상태 전이, 인증, 재시도, 받기만 하기, 계정(1단계의 101-120) 시험은 하네스의 `makeCycleStub(outcomes)`로 사이클을 바꿔 남긴다. 계정 잠금을 본 시험은 사이클 잠금의 시험으로 고친다.
  - 새 시험:
    - `a pull while another tab holds the sync lock starts nothing and returns to IDLE`
    - `a full cycle waits for the lock, then checks the account once inside it`
    - `the account is settled inside the sync lock`
    - `a stuck request in one tab ends and the other tab syncs`(검토할 곳 3)
    - `isHeld is true after no_sub and false after a new page`
- [ ] **2단계: 실행해 실패를 확인한다.** `node --test tests/unit/state-machine.test.js tests/unit/accounts.test.js`
- [ ] **3단계: 구현한다.**
  - `_syncCycle`을 잠금, 쓸 수 있는지 확인, 계정 판단, `syncCycle.run`, 결과에 따른 `dispatch`로 바꾼다.
    - `done`은 `SYNC_DONE`이다.
    - `fail`은 받기만 하는 사이클이면 `PULL_FAIL`, 아니면 `SYNC_FAIL`이다.
  - `apply`에는 `_applyMergedDoc`을 넘긴다.
  - 해석 12의 `_session`을 만든다.
  - `accounts.js`의 `settle`은 캐시와 기준 목록을 지우지 않는다(해석 3). `storage.js`가 저장 공간이 찼을 때 기준 목록을 지우고 다시 쓰던 것도 없앤다. `projectedBookmarksEntry().givesUp`은 `[]`이다.
  - `drive-sync.js`의 `window._syncFileName`을 없앤다(다른 코드는 쓰지 않는다).
- [ ] **4단계: 실행해 통과를 확인한다.** `npm run typecheck && node --test tests/unit/*.test.js`
- [ ] **5단계: 커밋한다.** `feat: 동기화 사이클 전체를 한 탭만 실행하고 기기별 파일로 동기화하기`

### 작업 7: 「파일도 삭제」와 화면 글

**파일:**
- 고침: `js/sync/state-machine.js`(`deleteRemoteFile`), `js/sync/cycle.js`(`finishDelete`), `js/app/settings-ui.js`, `index.html`(해제 창의 글), `docs/pending-decisions.md`
- 시험: `tests/unit/state-machine.test.js`, `tests/unit/cycle.test.js`, `tests/unit/settings-ui.test.js`, `tests/unit/screen-text.test.js`

**인터페이스:**
- 쓰는 것: `syncCycle.run`, `syncCycle.finishDelete`, `driveSync.isHeld`

- [ ] **1단계: 실패하는 시험을 쓴다.**
  - `delete with another device's files writes the delete request and keeps the feature files`
  - `delete with no other file deletes every file of this device, any suffix`
  - `an old device's file or sync.json counts as another file`
  - `delete uploads an edit made just before it`
  - `delete is unconfirmed when the cycle left a file pending`: 자기 북마크 파일을 받지 못하게 한다. 표시를 쓰지 않는다(해석 11의 4).
  - `delete runs the cycle again after a new device id`(해석 11의 3)
  - `delete never writes or deletes sync.json or another device's file`
  - `delete that cannot get the lock within CYCLE_WAIT_MS is unconfirmed`
  - `reconnecting rewrites the device file without the request`
  - `settings shows the stopped line only while held`(`tests/unit/settings-ui.test.js`)
- [ ] **2단계: 실행해 실패를 확인한다.** `node --test tests/unit/cycle.test.js tests/unit/state-machine.test.js`
- [ ] **3단계: 구현한다.**
  - 해석 11의 차례를 구현한다.
  - 해제 창의 질문과 멈춤 줄은 아래 「고를 문구」의 권고안으로 쓰고, `pending-decisions.md`에 3-29, 3-30으로 적는다.
- [ ] **4단계: 실행해 통과를 확인한다.** `npm run typecheck && node --test tests/unit/*.test.js`
- [ ] **5단계: 커밋한다.** `feat: 파일도 삭제는 이 기기의 파일만 지우거나 삭제 요청 표시를 남기기`

### 작업 8: e2e의 가짜 드라이브와 시험

**파일:**
- 고침: `tests/e2e/test_drive_sync.py`, `tests/e2e/test_drive_sync_ios.py`

- [ ] **1단계: `FakeDrive`를 여러 파일로 바꾼다.**
  - 계정마다 파일 식별자를 키로 이름, 본문, md5, `version`, `createdTime`, `modifiedTime`을 둔다.
  - 목록은 `fields`의 값을 돌려주고, `page_size`로 쪽을 나눈다.
  - 받기, `multipart` 만들기(메타데이터에서 이름을 읽는다), PATCH, DELETE를 처리한다.
  - 도우미: `names(sub)`, `body_named(name, sub)`, `put(name, body, sub)`(옛 `sync.json`이나 다른 기기의 파일을 미리 넣는다), `bookmarks_seen(sub)`(모든 북마크 파일과 `sync.json`을 합친 살아 있는 북마크).
  - `hold_list`, `hold_create`, `fail_list`는 그대로 둔다. #919 브랜치(`feat/reading-log-idb`)의 여러 파일 목록을 가져다 쓴다.
- [ ] **2단계: 지금 시험 43개를 옮긴다.**
  - 드라이브 데이터를 미리 넣는 시험은 `sync.json`에 넣는다. 새 버전도 읽는다.
  - 올린 것을 보는 시험은 이 기기의 파일을 본다.
  - 412와 캐시를 본 시험은 지운다. 원장에 표로 적는다.
- [ ] **3단계: 새 시험을 쓴다.**
  - `test_two_devices_see_each_others_bookmark`: 브라우저 컨텍스트 둘
  - `test_old_sync_json_edit_reaches_new_device_and_stays_unwritten`
  - `test_delete_files_with_another_device_leaves_delete_request`
  - `test_delete_files_alone_removes_this_devices_files`
- [ ] **4단계: 실행해 통과를 확인한다.** `pytest tests/e2e/test_drive_sync.py tests/e2e/test_drive_sync_ios.py`(3분쯤)
- [ ] **5단계: 커밋한다.** `test: 가짜 드라이브를 여러 파일로 바꾸고 기기별 파일 동기화 시험`

### 작업 9: 옛 버전과 함께, 되돌리기

**파일:**
- 새로: `tests/e2e/test_drive_sync_old_version.py`
- 고침: `tests/README.md`

- [ ] **1단계: 시험을 쓴다.**
  - 환경 변수 `OLD_APP_DIR`가 없으면 건너뛴다.
  - 옛 앱은 같은 출처에서 연다. `context.route`가 경로를 `OLD_APP_DIR`의 파일로 답하고(없는 경로는 `index.html`), 서비스 워커는 막는다. 같은 출처라 `localStorage`를 그대로 이어 쓴다.
  - `test_old_device_edit_reaches_new_device`: 옛 앱이 `sync.json`에 넣은 북마크가 새 앱에 보이고, 새 앱은 `sync.json`을 바꾸지 않는다.
  - `test_rollback_keeps_new_data`
    1. 새 앱이 북마크와 읽은 때의 기록을 만들고 동기화한다.
    2. 같은 저장소로 옛 앱을 열어 동기화한다. `sync.json`에 그 북마크와 기록이 있다.
    3. 새 앱을 다시 연다. 문서 해시가 달라 자기 파일을 받아 합치고, 잃은 것이 없다.
- [ ] **2단계: 옛 앱을 준비해 실행한다.**
  - 옛 앱 준비: `git worktree add <임시 폴더> v<마지막 정식 태그>`, 그 폴더에 원래 폴더의 `data` 심링크
  - 실행: `OLD_APP_DIR=<그 폴더> pytest tests/e2e/test_drive_sync_old_version.py`
  - 끝나면 그 작업 폴더를 지운다.
- [ ] **3단계: `tests/README.md`에 준비와 실행 방법을 적는다.**
- [ ] **4단계: 커밋한다.** `test: 옛 버전과 함께 쓰기와 되돌리기 시험`

### 작업 10: 문서, 원장, PR

**파일:**
- 고침:
  - `docs/decisions/081-per-device-sync-files.md`(상태, §9의 2단계에 「구현」), `docs/decisions/082-merge-into-signed-in-account.md`(§2 「탭 사이의 동시성 모델」)
  - `docs/design/drive-sync-redesign.md`(저장 표, 「동기화 한 번의 차례」 1, 「복원한 기기」, 「앞 버전으로 되돌린 뒤」, 「범위 밖과 남은 일」의 2단계 넷), `docs/design/drive-sync-redesign-plan.md`(「다음 단계」)
  - `docs/topics/sync.md`(지금 동작, 소유 코드, 남은 일), `docs/architecture.md`(§4 모듈 표, §5 키, 부록)
  - `privacy.html`(기기 정보 파일, 읽기 기록, 「파일도 삭제」의 뜻, 드라이브의 앱 관리에서 숨겨진 데이터를 지우는 방법)
  - `tests/README.md`, `docs/roadmap.md`, `docs/index.md`
- 새로: `docs/changes/<날짜>-drive-sync-stage2.md`

- [ ] **1단계: 문서를 고친다.**
  - 해석 1-6, 9-11, 14, 15는 설계와 ADR에 옮긴다. 해석 15는 설계 「병합」의 같은 시각 규칙을 바꾼다.
  - `privacy.html`의 지우는 방법은 설계 「구현 전에 확인할 것」의 메뉴 이름을 쓴다. 앱에 도움말 화면이 없으므로 이 문서에 둔다.
- [ ] **2단계: 원장을 쓴다.** 지운 시험과 대신하는 시험의 표(작업 6, 8)를 넣는다.
- [ ] **3단계: 검증한다.**
  - `npm run typecheck && node --test tests/unit/*.test.js`
  - 고친 문서마다 prose lint
  - `pytest tests/e2e/test_drive_sync.py tests/e2e/test_drive_sync_ios.py`, 작업 9의 시험 한 번
- [ ] **4단계: PR을 열고 `/code-review xhigh --fix`를 실행한다.** 구현 규모가 큰 PR이다. dev에 배포한 뒤 사용자에게 실제 기기 둘(아이폰과 다른 기기)에서 확인을 부탁한다.

## 고를 문구

구현할 때 `pending-decisions.md`에 적고 권고안으로 쓴다.

- **3-29. 해제 창의 질문**(`#drive-disconnect-file-question`). 「파일도 삭제」가 이 기기의 파일만 다루게 된다.
  - ① 「이 기기의 동기화 파일도 Drive에서 삭제할까요? 다른 기기의 파일은 남습니다.」
  - ② 「이 기기가 Drive에 저장한 파일도 삭제할까요?」
  - ③ 그대로
  - 권고는 ①이다. 다른 기기의 데이터가 남는다는 것을 미리 알린다.
- **3-30. 동기화를 멈췄을 때 설정에 보이는 줄**(해석 12)
  - ① 「동기화를 멈췄습니다. 앱을 다시 열어 주세요.」
  - ② 「계정을 확인하지 못해 동기화를 멈췄습니다.」
  - 권고는 ①이다. 할 일을 함께 알린다.
