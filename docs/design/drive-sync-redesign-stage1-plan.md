# 드라이브 동기화 재설계 1단계 구현 계획: 계정마다 나누기

> 이 계획의 계정마다 나누기(ADR-080)는 구현하며 한 기기 한 계정(ADR-082)으로 바꿨다(사용자 결정 2026-12-14). 해석 1(계정을 판단한 뒤에 동기화)과 해석 10(다른 탭과 페이지에 남은 값의 쓰기 막기)은 그대로 구현했고, 보관함, 계정 바꾸기와 이어 하기, 업데이트 전의 흔적, 처음 로그인의 묻는 창은 구현하지 않았다. 구현한 결과는 ADR-082와 원장 `docs/changes/2026-12-14-account-scoped-data.md`에 있다.

> **에이전트 작업자에게:** 필수 하위 스킬은 superpowers:subagent-driven-development(권장) 또는 superpowers:executing-plans다. 작업마다 단계를 체크 상자(`- [ ]`)로 따라간다.

**목표:** 기기의 사용자 데이터(북마크, 설정, 읽던 위치, 읽기 기록, 기기 식별자)를 로그인한 구글 계정마다 나눈다. 다른 계정으로 로그인하면 앞 계정의 데이터를 기기에 보관하고 새 계정의 데이터만 보이며, 앞 계정으로 돌아오면 다시 보인다.

**구조:** 드라이브 쪽은 바꾸지 않는다(`sync.json` 하나, 지금 병합 규칙). 기기 쪽에 새 모듈 `js/sync/accounts.js`가 계정 해시, 계정 목록(`bible-sync-accounts`), 계정 보관함(IndexedDB `bible-user-data` / `accounts`), 계정 바꾸기와 그 이어 하기를 맡는다. 상태 기계는 토큰을 받을 때마다 이미 호출하는 `userinfo`의 결과로 계정을 판단하고, 판단이 끝난 뒤에만 동기화 사이클을 진행한다. 계정을 바꾸거나 이 기기의 데이터를 버린 뒤에는 앱을 다시 불러온다.

**기술:** 프레임워크 없는 스크립트 모듈(`window` 네임스페이스 객체, 끝의 `export {}`)과 JSDoc 타입 검사(`npm run typecheck`), IndexedDB는 `js/idb.js`의 `bibleIdb`, 유닛은 `node --test`(`tests/unit/harness.js`가 vm에 불러온다), e2e는 Playwright(Python, `FakeDrive`, `FakeOAuth`).

**설계:** `docs/design/drive-sync-redesign.md` 「기기 안의 저장」, 「계정 바꾸기」, 「범위 밖과 남은 일」의 1단계 세 줄, ADR-080. 실행하는 사람은 설계, ADR-080, 이 계획을 함께 읽는다.

## 이 계획이 다루는 것

- 1단계 PR 하나다. 2단계의 파일 구성(`bible-drive-files`, 기능마다의 파일)은 다루지 않는다.
- 사용자는 이 재구현의 진행과 커밋, push, PR을 Claude에게 맡겼다(2026-12-13). 사용자가 정할 것은 묻지 않고 `docs/pending-decisions.md`에 선택지와 권고를 적고, 권고대로 진행한다. 머지는 사용자에게 묻는다.

## 전체 제약

- 지금 키의 형식은 바꾸지 않는다(ADR-080 §4). 새로 더하는 것은 키 `bible-sync-accounts`, `bible-drive-switching`과 DB `bible-user-data`(버전 1, 저장소 `accounts`)뿐이다.
- 계정 해시는 `sub`의 SHA-256을 16진수로 적은 앞 32자다(ADR-080 §1). `sub`의 값과 이메일은 동기화 기록에 적지 않는다. 기록에는 판단의 결과만 남긴다(ADR-077 §5).
- 계정 판단이 끝나기 전에는 어떤 사이클도(받기만 하는 사이클 포함) 파일 찾기, 내려받기, 병합, 올리기를 하지 않는다.
- 화면의 글에는 낫표를 쓰지 않는다(`tests/unit/screen-text.test.js`). 화면 글은 짧은 안 2-3개를 `pending-decisions.md`에 적고 권고안으로 구현한다.
- 문서는 `docs/writing.md`의 「용어」와 문체 규칙을 따른다. 고친 문서마다 `python3 tools/prose/prose.py lint --detail <파일>`을 실행하고, 판단 항목도 자기가 쓴 줄은 모두 본다.
- 커밋 제목은 `타입: 한국어 문구`(CLAUDE.md 「커밋 메시지 규칙」)다.
- 작업마다 `npm run typecheck`와 `node --test tests/unit/*.test.js`를 실행한다. e2e는 그 작업의 새 시험만 `-k`로 실행하고, PR을 열기 전에 `test_drive_sync.py`를 한 번 실행한다(2분쯤). 작업 폴더에서는 `docs/workflow.md` 「작업 중 함정」의 e2e 요령을 따른다.
- 새 스크립트는 `index.html`(상태 기계 앞), `sw.js`의 `SHELL_FILES`, `docs/topics/sync.md` 「소유 코드」, `docs/architecture.md` 모듈 표에 넣는다. 새 키와 DB는 `tests/e2e/conftest.py`의 `CLEAR_APP_STORAGE`와 `docs/architecture.md`의 저장소 표에 넣는다.

## 해석과 판단

설계와 ADR-080이 정하지 않았거나 1단계 계획으로 넘긴 것을 이렇게 정했다(Claude 판단, 2026-12-14). 계획을 쓴 뒤 적대적 리뷰(2026-12-14)가 찾은 여덟 경우를 반영했다.

1. **계정 판단은 동기화 사이클 안에서, 사이클이 드라이브에 요청하기 전에 한다.** 토큰을 받을 때마다(로그인, 조용한 갱신, 401 재인증) `_storeToken`이 `userinfo`를 호출하지만, 지금은 결과를 기다리지 않고 동기화를 시작한다. 1단계부터 `_storeToken`은 요청만 시작해 결과의 약속(`_accountGate`)을 두고, 판단, 바꾸기, 묻기, 다시 불러오기는 사이클이 그 약속을 기다린 뒤에 한다. 사이클은 로그인에서 갱신 토큰을 저장한 뒤에 시작하므로, 바꾸고 다시 불러와도 갱신 토큰을 잃지 않는다(`acceptRedirectCode`는 갱신 토큰을 저장하기 전에 `_storeToken`을 호출한다). 기다린 뒤에는 로그아웃했는지 다시 본다(`_leftSyncing`).
   - 조용한 갱신의 토큰도 기다린다. 다른 계정으로 로그인한 직후 판단을 마치기 전에 앱이 닫히면, 다음에 열 때의 갱신 토큰은 새 계정의 것이다. 요청 수는 늘지 않는다. 대가로 앱을 연 뒤 첫 동기화가 `userinfo`만큼 늦다(보통 0.1-0.6초, 5G에서 한 번 12.4초, 설계 「구현 전에 확인할 것」).
   - `fetchUserInfo`는 지금처럼 예외를 내지 않고, `{ok, status, email, sub}`를 돌려준다. 15초 시간 제한을 둔다. 401이면 드라이브 요청의 401과 같이 `SYNC_FAIL`(까닭 `"401"`)로 보내 지금의 재인증 경로로 처리한다. 그 밖의 실패와 시간 초과는 네트워크 실패와 같이 다시 시도하고, 실패한 약속은 다음 사이클이 새로 만든다. 성공했는데 `sub`이 없으면 그 세션에서는 동기화하지 않고 오류 기록(`ACCOUNT_FAIL`, `no_sub`)을 남긴다.
   - 이메일(`bible-drive-sync-email`)은 성공했을 때만 쓴다. 지금은 실패하면 빈 문자열로 덮어써, 다음 판단(해석 3)이 같은 계정을 알아보지 못한다.
2. **「흔적」은 이 버전을 처음 실행할 때 한 번 적는다**(ADR-080 §2의 남은 일). `bible-sync-accounts`가 없으면 앱을 시작할 때 `legacy: {email, trace, signedIn}`을 적고, 같은 값을 그 세션 동안 메모리에도 둔다(적기가 거절되어도 그 세션의 판단은 한다).
   - `email`은 `bible-drive-sync-email`의 값, `signedIn`은 동기화가 켜져 있는지(`bible-drive-sync`가 `"1"`)다.
   - `trace`는 다음 가운데 하나라도 있으면 참이다: 동기화가 켜져 있다, 로그인 시도 횟수 키 `bible-drive-redirect-attempts`가 있다(1.4.3부터 로그인할 때 쓰고 로그아웃해도 남는다), 기준 목록 `bible-drive-base-ids`가 있다, 동기화 문서의 장 횟수(`reading.counts`)에 이 기기가 아닌 기기 식별자가 있다. 기준 목록만으로 판단하지 않는다(저장 공간이 부족하면 지워진다).
   - **로그인에서 돌아온 페이지에서 처음 실행되면**(앞 버전에서 로그인 단추를 누르고 그사이 업데이트됐다. `window.__pendingRedirectCode`가 있다) 동기화 켜짐과 시도 횟수 키는 이번 로그인 단추가 쓴 것일 수 있어 흔적으로 세지 않고, `signedIn`도 거짓으로 적는다. 그 기기가 예전에 동기화하고 로그아웃했는데 기준 목록도 다른 기기의 장 횟수도 없으면 묻지 않고 합쳐진다. 드물어 받아들인다.
3. **처음 로그인(`active`가 없을 때)의 판단:**
   - 조용한 갱신으로 받은 토큰이고 `legacy.signedIn`이 참이면 묻지 않고 그 계정의 것으로 본다. 업데이트하기 전부터 로그인해 있던 기기다(ADR-080 §2 표의 첫 줄). 갱신 토큰은 그때 로그인한 계정의 것이다.
   - 로그인으로 받은 토큰이면, `legacy.email`이 로그인한 계정의 이메일과 같을 때 묻지 않는다(갱신 토큰을 잃고 같은 계정으로 다시 로그인했다). 다르고 `legacy.trace`가 참이면 묻는다. 둘 다 아니면 묻지 않고 합친다.
   - `legacy`를 읽지 못하면(값이 망가졌다) 지금 남아 있는 흔적 가운데 기준 목록과 다른 기기의 장 횟수만 보고, 있으면 묻는다.
   - 묻는 쪽으로 기운 규칙이다. 잘못 물으면 단추를 한 번 더 누르고, 잘못 묻지 않으면 다른 계정의 데이터가 섞인다.
   - 합칠 때 `active`를 저장하지 못하면 동기화하지 않는다(`ACCOUNT_FAIL`, `adopt`). 저장하지 못한 채 동기화하면 다음 로그인이 다른 계정이어도 다시 합친다.
4. **묻는 창:** 단추는 「합치기」, 「합치지 않기」이고 닫을 수 있다. 「합치지 않기」는 이 기기의 데이터를 버리므로 닫기를 그 뜻으로 쓰지 않는다. 닫으면(바깥 누르기와 Escape 포함) 그 세션에서는 기다리는 상태가 된다.
   - 기다리는 동안 동기화 요청은 사이클을 시작하지 않고 버린다. 「동기화했다」로 끝내지 않는다(`SYNC_DONE`은 시도 횟수를 지우고 화면이 동기화된 것처럼 보인다).
   - 그 세션에서 새 토큰을 받아도(401 재인증, 네트워크 복구) 다시 묻지 않는다.
   - 설정의 백업 및 동기화 줄에 기다리는 상태를 보이고, 그 줄의 단추로 다시 묻는다. 아이폰 홈 화면 앱은 앱을 완전히 닫아야 다시 열리므로 「다시 열면 다시 묻는다」만으로는 부족하다. 문구는 `pending-decisions.md`에 적는다.
5. **계정을 바꾼 뒤와 「합치지 않기」 뒤에는 앱을 다시 불러온다**(`location.reload()`). 지금 키가 바뀌면 화면, 적용한 설정, 상태 기계가 기억한 기기 식별자(`state-machine.js`의 `_deviceId`)를 모두 다시 읽어야 한다. 병합 뒤 다시 그리는 함수들(`_applyMergedDoc`)은 북마크와 다섯 설정만 다루고 읽던 위치, 성서 차례, 시작 화면은 다시 그리지 않는다. 다시 불러오기가 이 일을 한 번에 한다. 로그인이 이미 페이지를 다시 여는 리디렉션이라 한 번 더 불러와도 겪는 일은 비슷하다. 알림은 `sessionStorage`의 표시로 다시 불러온 뒤 한 번 띄운다.
6. **바꾸기는 한 번에 하나다.** 판단, 묻기, 바꾸기, 이어 하기는 Web Locks(`navigator.locks`, 이름 `bible-account-switch`) 안에서 하고, 잠근 뒤에 `active`와 표시를 다시 읽는다. 두 탭이나 두 토큰이 함께 바꾸면, 나중 것이 이미 복원한 새 계정의 키를 앞 계정의 보관함에 덮어쓸 수 있다. 이 기능이 없는 브라우저(iOS 15.4 전)에서는 잠그지 않는다.
   - `bible-drive-switching`에 `{from, to, id}`를 쓴다. `id`는 바꿀 때마다 새로 만든다. 보관함 기록 `accounts[from]`에 같은 `id`를 `switchId`로 넣어 한 트랜잭션에 저장한다.
   - **표시가 있으면 새로 바꾸지 않고 이어 한다.** `accounts[from].switchId`가 표시의 `id`와 같으면 보관을 마친 것이므로 지금 키를 `to`의 값으로 바꾸는 단계부터 하고, 다르면 처음부터 한다. 표시가 남은 채로 다시 보관하면 반쯤 복원한 키가 앞 계정의 보관함을 덮는다.
   - 이어 하지 못하면(실패) 동기화하지 않는다. 지금 키를 바꾸는 단계는 몇 번 다시 해도 결과가 같다.
   - 복원한 `accounts[to]`는 지우지 않는다. 지운 뒤 표시를 지우기 전에 멈추면 다시 할 때 그 값을 잃는다. 다음에 그 계정을 보관할 때 덮어쓴다.
   - **앱을 시작할 때:** 이어 하기는 비동기라 앱 시작을 멈추지 않는다. 표시가 있는 동안 계정 데이터의 쓰기는 거절되고(해석 10), 동기화는 이어 하기가 끝난 뒤에 시작하며(`initDriveSync`가 기다린다), 무엇이든 바꿨으면 다시 불러온다.
7. **보관하는 키와 복원의 차례:** 동기화 문서 `bible-bookmarks-v2`, 옛 트리 `bible-bookmarks`, 설정 14개(`store-v2.js _SETTING_LS_KEYS`), `bible-last-read`, 기준 목록 `bible-drive-base-ids`다. 기준 목록은 그 계정 파일의 식별자와 함께 적혀 있어 다른 계정에서는 쓰이지 않지만, 돌아왔을 때 다시 쓰도록 보관한다. `sync.json` 캐시(`bible-drive-cache-*`)는 보관하지 않고 바꿀 때 지운다. 기록의 값은 키마다 저장된 문자열이고, 없던 키는 `null`이다.
   - 복원은 계정 키를 모두 지운 뒤에 쓴다. 지우기는 저장 공간이 차도 거절되지 않는다. 지우지 않고 덮어쓰다 하나가 거절되면 두 계정의 키가 섞인다. 예를 들어 `bible-bookmarks-v2`만 새 계정의 빈 문서이면 옛 트리 `bible-bookmarks`의 항목이 새 계정의 북마크로 보인다(`store-v2.js _load`).
   - 쓰기가 하나라도 거절되면 계정 키를 다시 모두 지우고 방금 보관한 `from`의 값으로 되돌리고, `active`는 `from`에 둔 채 표시를 지운다. 바꾸지 못한 것이므로 동기화하지 않고(`ACCOUNT_FAIL`, `restore`) 알린다. 되돌리기도 거절되면 표시를 남긴다. 보관함에 있으므로 잃지 않고, 다음에 앱을 열면 이어 한다.
   - 「합치지 않기」도 계정 키와 캐시를 먼저 지우고 그다음 `active`를 적는다. 거꾸로 하면 그사이 멈췄을 때 버리려던 데이터를 그 계정에 합친다.
8. **기기 식별자:** 계정마다의 식별자는 `bible-sync-accounts.devices[<계정 해시>]`에 두고, `bible-sync-meta.deviceId`는 지금 계정의 식별자로 맞춘다. 그래서 장 횟수를 적는 코드(`getDeviceId()`)는 바꾸지 않고, 앞 버전으로 되돌려도 지금 계정의 식별자로 센다. 처음 로그인에서 합치면 지금 식별자를 이어받고(ADR-080 §2), 「합치지 않기」와 처음 보는 계정으로 바꾸기는 새 식별자를 만든다(`crypto.randomUUID()`, 없으면 `store-v2.js _uuid`). 같은 계정인데 둘이 다르면(앞 버전으로 되돌렸다가 돌아왔다) `bible-sync-meta`의 것을 계정의 식별자로 적는다. 앞 버전이 그동안 그것으로 셌다.
9. **앞 버전으로 되돌린 뒤 다른 계정으로 로그인하는 경우**(설계 「범위 밖과 남은 일」의 1단계 셋째)는 받아들인다. 되돌린 앞 버전은 지금 운영처럼 지금 키의 데이터를 새 계정의 `sync.json`에 합친다. 1단계가 새로 만드는 동작이 아니고, 되돌린 기기에서 다른 계정으로 바꾸는 사람에게만 생기며, 지워지는 데이터는 없다(섞인다). 막으려면 앞 버전을 고쳐야 하는데, 되돌리기는 이미 배포한 빌드로 간다. ADR-080 「검토한 대안」에 적는다.
10. **다른 탭과 페이지에 남은 값이 다른 계정에 쓰이지 않게 한다.** 탭의 메모리에는 앞 계정의 북마크 트리와 토큰이 남아 있다. 북마크 저장은 트리 전체를 쓰므로(`store-v2.js saveBookmarks`), 그 탭이 쓰면 앞 계정의 북마크가 새 계정의 키에 들어가고, 앞 계정의 토큰으로 도는 사이클은 새 계정의 데이터를 앞 계정의 파일에 올린다.
    - 다른 탭은 `storage` 이벤트로 `bible-drive-switching`이 생기거나 `active`가 바뀐 것을 보면 다시 불러온다.
    - `store-v2.js`의 저장(`saveLocal`, `applyToLegacyKeys`)은 표시가 있거나 `active`가 이 페이지가 아는 값과 다르면 쓰지 않는다(`syncAccounts.writable()`). 이 페이지가 아는 값은 페이지를 열 때 읽고, 이 페이지의 합치기(`adopt`)가 바꾼다. 처음 로그인에서 합친 뒤에는 다시 불러오지 않으므로, 그 값을 바꾸지 않으면 그 세션의 저장이 모두 거절된다. 바꾸는 탭 자신이 다시 불러올 때 페이지를 떠나며 저장하는 것(`reading-progress.js`의 `flushPartial`, `audio-engine.js`의 들은 구간)도 이것이 막는다. 그 몇 초의 진행은 잃는다.
    - 사이클은 시작할 때와 올리기 직전에 토큰의 계정이 지금 `active`와 같은지 보고, 다르면 올리지 않고 끝낸 뒤 다시 불러온다.
    - `storage.js`가 설정 키에 바로 쓰는 것은 막지 않는다. 다른 탭은 바꾸기의 첫 단계에서 다시 불러오므로 그 틈이 짧고, 설정 값 하나라서 받아들인다.
11. **로그아웃은 아무것도 옮기지 않는다**(ADR-080 §3). `active`는 남는다. 그래서 다른 계정으로 다시 로그인하면 계정 바꾸기로, 같은 계정이면 아무 일도 하지 않는 것으로 처리한다.
12. **보관함 DB를 열지 못하면**(사생활 보호 모드, 열기 시간 초과) 계정을 바꾸지 않고 동기화하지 않는다. 지금 키는 그대로 두고, 오류 기록과 알림을 남긴다. 다음에 앱을 열면 다시 시도한다.

## 검토할 곳

시험이 직접 다루지 않던 경우 가운데 사용자가 겪기 쉬운 다섯이다. 각 줄의 시험은 맡은 작업에 더했다.

1. 묻는 창이 떠 있거나 닫은 뒤 기다리는 동안 30초 받기와 북마크 편집의 동기화 요청이 와도, 드라이브에 요청이 가지 않고 다른 계정의 파일에 아무것도 합쳐지지 않는다(작업 5).
2. 계정을 바꾸다 저장 공간이 차서 지금 키를 쓰지 못하면 앞 계정으로 되돌리고 동기화하지 않는다. 두 계정의 키가 섞이지 않는다(작업 3, 4).
3. 두 탭에서 한 탭이 계정을 바꾸는 동안 다른 탭이 북마크를 저장하거나 동기화해도, 앞 계정의 데이터가 새 계정에 들어가지 않고 새 계정의 데이터가 앞 계정의 파일에 올라가지 않는다(작업 4, 5, 7).
4. 앞 버전에서 로그인 단추를 누른 뒤 업데이트된 앱으로 돌아와도, 동기화한 적 없는 사람에게 묻지 않는다(작업 2).
5. A에서 B로 바꿨다가 A로 돌아오면 A의 북마크, 설정, 읽던 위치, 읽기 기록, 기기 식별자가 돌아오고, B의 것은 B의 보관함에 남는다(작업 4, 7).

---

### 작업 1: 결정을 ADR과 설계에 옮긴다

**파일:** 고치기 `docs/decisions/080-account-scoped-data.md`, `docs/design/drive-sync-redesign.md`

- [ ] **단계 1:** ADR-080을 제자리에서 고친다. §2에 「흔적」의 판단(해석 2, 3)과 묻는 창을 닫았을 때(해석 4), §3에 한 번에 하나의 바꾸기와 멈춘 자리의 구별(해석 6), 복원의 차례(해석 7), 바꾼 뒤 다시 불러오기(해석 5), 다른 탭과 페이지에 남은 값의 쓰기 막기(해석 10)를, §1이나 새 절에 「계정을 판단한 뒤에 동기화한다」(해석 1)와 보관함 DB를 열지 못할 때(해석 12)를 적는다. 「검토한 대안」에 되돌린 뒤의 다른 계정 로그인을 받아들인 것(해석 9)을 날짜와 이유, 재검토 조건과 함께 더한다. 상태는 「승인됨 — 구현 중」.
- [ ] **단계 2:** 설계 「계정 바꾸기」의 2와 4를 해석 2-8에 맞추고, 「범위 밖과 남은 일」의 1단계 세 줄을 이 계획이 정한 곳을 가리키게 고친다. 「기기 안의 저장」 표의 `bible-sync-accounts` 줄에 `legacy`를, `bible-user-data` / `accounts` 줄에 기록의 형식(`{keys, switchId, at}`)을 더한다.
- [ ] **단계 3:** `node --test tests/unit/docs-*.test.js` 실패 0, prose lint 확정 위반 0.
- [ ] **단계 4:** 커밋 `docs: 계정마다 나누기의 남은 판단을 ADR-080에 옮기기`.

### 작업 2: 계정 해시, 계정 목록, 흔적

**파일:** 만들기 `js/sync/accounts.js`, `tests/unit/accounts.test.js`. 고치기 `tests/unit/harness.js`(`loadAccounts`), `js/types.d.ts`, `index.html`, `sw.js`

**인터페이스(`window.syncAccounts`):**
- `ACCOUNTS_KEY = "bible-sync-accounts"`, `accountHash(sub: string): Promise<string>`: SHA-256 16진수 앞 32자. `sub`이 빈 문자열이거나 문자열이 아니면 거절한다.
- `readAccounts(): SyncAccounts | null`(망가진 값은 `null`), `writeAccounts(a: SyncAccounts): boolean`. `SyncAccounts = { active: string | null, devices: Record<string, string>, legacy?: { email: string, trace: boolean, signedIn: boolean } }`.
- `snapshotLegacy({ redirectReturn: boolean }): void`: `bible-sync-accounts`가 없을 때만 `legacy`를 적고 메모리에도 둔다(해석 2).
- `decide({ hash, email, source: "redirect" | "refresh" }): "same" | "adopt" | "ask" | "switch"`: 해석 3, 8, 11.

- [ ] **단계 1: 실패하는 시험을 쓴다.**
  - `accountHash: 같은 sub은 같은 32자, 다른 sub은 다르다`: `"123"`의 해시는 `crypto.createHash("sha256").update("123").digest("hex").slice(0, 32)`와 같다. `""`와 `null`은 거절한다.
  - `snapshotLegacy: 흔적을 처음 한 번만 적는다`: 흔적 넷(동기화 켜짐, 시도 횟수 키, 기준 목록, 다른 기기의 장 횟수)을 하나씩만 둔 저장소에서 `trace`가 참이고, 아무것도 없으면 거짓이다. 이미 `bible-sync-accounts`가 있으면 바꾸지 않는다. 저장소가 쓰기를 거절해도 메모리의 값으로 `decide`가 판단한다.
  - `snapshotLegacy: 로그인에서 돌아온 페이지에서는 켜짐과 시도 횟수를 세지 않는다`(검토할 곳 4): 그 둘만 있으면 `trace`와 `signedIn`이 거짓이고, 기준 목록이 함께 있으면 `trace`가 참이다.
  - `decide: 표대로 판단한다`: `active === hash` → `"same"`. `active`가 다른 값 → `"switch"`. `active`가 없을 때: `source: "refresh"`이고 `signedIn` → `"adopt"`. `source: "redirect"`이고 이메일이 같다 → `"adopt"`(흔적이 있어도). 이메일이 다르고 흔적 있음 → `"ask"`. 흔적 없음 → `"adopt"`. `legacy`를 읽지 못하고 기준 목록이 있으면 → `"ask"`.
  - `decide: 같은 계정의 식별자가 다르면 bible-sync-meta의 것을 적는다`(해석 8).
- [ ] **단계 2:** `node --test tests/unit/accounts.test.js`. 기대: 모듈이 없어 실패한다.
- [ ] **단계 3:** 구현한다. 모듈은 `store-v2.js`처럼 끝에 `export {}`를 두고 `window.syncAccounts`에 모은다. `index.html`에서 `store-v2.js` 다음, `state-machine.js` 앞에 넣고 `sw.js` `SHELL_FILES`에 더한다.
- [ ] **단계 4:** 같은 명령으로 통과. 타입 검사와 유닛 전체도 통과.
- [ ] **단계 5:** 커밋 `feat: 계정 해시, 계정 목록, 업데이트 전의 흔적`.

### 작업 3: 계정 보관함

**파일:** 고치기 `js/sync/accounts.js`, `tests/unit/accounts.test.js`, `js/types.d.ts`. 가짜 IndexedDB가 부족하면 닫은 #919 브랜치(`feat/reading-log-idb`)의 `tests/unit/harness.js`에서 가져온다.

**인터페이스:**
- `USER_DATA_DB: IdbSpec`: `{name: "bible-user-data", version: 1, upgrade}`. 버전 1의 `upgrade`는 저장소 `accounts`(키는 계정 해시)를 만든다. 3단계와 5단계는 버전을 올려 저장소를 더한다.
- `ACCOUNT_KEYS: string[]`: 해석 7의 키. 설정 14개는 `store-v2.js`의 목록을 쓴다(목록을 둘 두지 않는다).
- `archive(hash: string, switchId: string): Promise<void>`: 지금 키의 문자열을 `{keys, switchId, at}`로 한 트랜잭션에 저장하고, 트랜잭션이 끝난 뒤에 끝난다.
- `readArchive(hash: string): Promise<AccountArchive | null>`, `restoreKeys(rec: AccountArchive | null): boolean`: 계정 키를 모두 지운 뒤 기록의 값을 쓴다(`null`인 키와 기록이 없을 때는 지운 채 둔다). 쓰기가 하나라도 거절되면 거짓.

- [ ] **단계 1: 실패하는 시험을 쓴다.**
  - `archive와 restoreKeys: 보관한 키가 그대로 돌아온다`: 북마크, 설정 둘, 읽던 위치를 둔 저장소를 보관하고 지운 뒤 복원하면 키마다 문자열이 같다. 없던 키는 복원 뒤에도 없다.
  - `archive: 트랜잭션이 취소되면 거절한다`: 가짜 DB가 저장 중 취소하면 거절하고, 지금 키는 그대로다.
  - `restoreKeys: 기록이 없으면 계정 키를 지운다`: 계정 키는 모두 없어지고, 기기 전용 키(검색 이력 `bible-search-history`)는 남는다.
  - `restoreKeys: 쓰기가 거절되면 앞 계정의 키가 남지 않는다`(검토할 곳 2): `bible-bookmarks` 쓰기만 거절하는 저장소에서 거짓을 돌려주고, 그때 앞 계정의 `bible-bookmarks`가 남아 있지 않다.
- [ ] **단계 2-4:** 실패 확인, 구현, 통과(작업 2와 같은 명령).
- [ ] **단계 5:** 커밋 `feat: 다른 계정의 데이터를 두는 보관함`.

### 작업 4: 계정 바꾸기, 이어 하기, 쓰기 막기

**파일:** 고치기 `js/sync/accounts.js`, `js/sync/store-v2.js`(`saveLocal`, `applyToLegacyKeys`), `tests/unit/accounts.test.js`, `tests/unit/store-v2.test.js`, `js/types.d.ts`

**인터페이스:**
- `SWITCHING_KEY = "bible-drive-switching"`, `withSwitchLock<T>(fn: () => Promise<T>): Promise<T>`: 해석 6의 잠금. `navigator.locks`가 없으면 그냥 실행한다.
- `adopt(hash: string): boolean`: `active = hash`, `devices[hash]`가 없으면 지금 `bible-sync-meta.deviceId`를 넣고, `legacy`를 지운다. 저장하지 못하면 거짓.
- `discardAndAdopt(hash: string): boolean`: 계정 키와 `bible-drive-cache-*`를 먼저 지우고, 새 식별자로 `adopt`한다(해석 7, 8).
- `switchAccount(to: string): Promise<"switched" | "failed">`: 잠근 뒤 표시가 있으면 `resumeSwitch`를 실행하고 새로 바꾸지 않는다. 없으면 설계 「계정 바꾸기」 4의 차례(표시, `archive(from, id)`, `restoreKeys(readArchive(to))`, `bible-drive-cache-*` 지우기, `active`와 `devices`와 `bible-sync-meta.deviceId`, 표시 지우기). 복원이 거절되면 해석 7대로 `from`으로 되돌린다.
- `resumeSwitch(): Promise<"none" | "resumed" | "failed">`: 해석 6.
- `writable(): boolean`: 표시가 없고 `active`가 이 페이지가 아는 값과 같을 때만 참(해석 10). 그 값은 모듈을 불러올 때 읽고 `adopt`가 바꾼다.

- [ ] **단계 1: 실패하는 시험을 쓴다.**
  - `switchAccount: A에서 B로, 다시 A로`(검토할 곳 5): A의 북마크와 설정, `reading.counts`, 기기 식별자가 돌아오고, B에서 만든 북마크는 B의 보관함에 있다. `bible-sync-meta.deviceId`가 A의 식별자다.
  - `switchAccount: 처음 보는 계정은 빈 상태와 새 식별자`: 계정 키가 없고 `devices[B]`가 새 값이며 A의 식별자와 다르다.
  - `resumeSwitch: 단계마다 멈췄다 다시 연다`: 표시만 쓴 뒤, 보관 트랜잭션이 취소된 뒤, 보관한 뒤, 키 일부를 바꾼 뒤, `active`를 바꾼 뒤 각각 멈춘 저장소(가짜 DB와 저장소를 이어 쓴다)에서 `resumeSwitch()`를 실행하면 결과가 멈추지 않은 바꾸기와 같다.
  - `resumeSwitch: 지난 바꾸기의 보관 기록을 마친 것으로 보지 않는다`: `accounts[A]`에 다른 `switchId`가 있으면 처음부터 한다.
  - `switchAccount: 표시가 남아 있으면 다시 보관하지 않는다`(검토할 곳 3): 보관과 복원을 마치고 `active`를 바꾸기 전에 멈춘 저장소에서 `switchAccount(B)`를 다시 실행해도 `accounts[A]`가 A의 데이터다.
  - `switchAccount: 복원이 거절되면 A로 되돌린다`(검토할 곳 2): `"failed"`, 계정 키가 A의 값, `active`가 A, 표시가 없다.
  - `discardAndAdopt: 계정 데이터만 지운다`: 기기 전용 키와 `bible-drive-redirect-attempts`는 남고, 새 식별자가 `bible-sync-meta`에 있다.
  - `store-v2`: `saveLocal은 바꾸는 중이거나 계정이 바뀐 페이지에서 쓰지 않는다`: 표시를 둔 저장소와, 페이지를 연 뒤 다른 탭처럼 `active`를 바꾼 저장소에서 `"failed"`를 돌려주고 키가 그대로다. 같은 페이지에서 `adopt`한 뒤에는 저장한다.
- [ ] **단계 2-4:** 실패 확인, 구현, 통과.
- [ ] **단계 5:** 커밋 `feat: 계정을 바꾸고 멈춘 바꾸기를 이어 하기`.

### 작업 5: 동기화는 계정을 판단한 뒤에 한다

**파일:** 고치기 `js/sync/transport.js`(`fetchUserInfo`), `js/sync/state-machine.js`, `js/drive-sync.js`, `js/types.d.ts`, 시험 `tests/unit/transport.test.js`, `tests/unit/state-machine.test.js`, `tests/unit/harness.js`(`fetchUserInfo`가 새 형식을 돌려주게)

**인터페이스:**
- `fetchUserInfo(token): Promise<{ ok: boolean, status: number, email: string | null, sub: string | null }>`: 예외를 내지 않는다. 15초 시간 제한(`AbortSignal.timeout`, 없으면 타이머)이 지나면 `{ok: false, status: 0}`.
- 상태 기계 생성 옵션 `askAccountMerge: () => Promise<"merge" | "discard" | null>`(`drive-sync.js`가 화면 모듈을 넘긴다)와 `reloadApp: () => void`(기본 `location.reload`). 바깥에 `isAccountWaiting(): boolean`과 `askAccountAgain(): void`를 둔다(설정 줄이 쓴다).
- 기록 이벤트: `ACCOUNT_SAME`, `ACCOUNT_ADOPT`, `ACCOUNT_ASK`(답 `merge`, `discard`, `closed`), `ACCOUNT_SWITCH`(결과), `ACCOUNT_FAIL`(까닭 `userinfo_<status>`, `no_sub`, `adopt`, `archive`, `restore`), `ACCOUNT_MISMATCH`(사이클 중 `active`가 바뀜). 값에 `sub`, 해시, 이메일을 넣지 않는다.

- [ ] **단계 1: 실패하는 시험을 쓴다.**
  - transport: `fetchUserInfo는 sub과 email을 돌려주고 실패해도 예외를 내지 않는다`(200, 401, 503, 네트워크 실패), `15초 안에 답이 없으면 status 0`(가짜 시계).
  - state-machine:
    - `계정을 판단하기 전에는 사이클이 드라이브에 요청하지 않는다`(검토할 곳 1): `fetchUserInfo`를 붙잡아 둔 채 보통 요청, 받기 요청, `scheduleUpload`를 보내면 드라이브 요청이 0이다. 풀어 주면 사이클이 한 번 실행된다.
    - `로그인 직후 바꾸기는 갱신 토큰을 저장한 뒤에 한다`: `acceptRedirectCode`의 `saveRefreshToken`이 끝나기 전에는 `reloadApp`을 호출하지 않는다.
    - `처음 로그인: 흔적 없음은 묻지 않고 합친다`: `askAccountMerge`를 호출하지 않고, `active`가 그 해시이며 동기화가 지금처럼 올린다.
    - `처음 로그인: 흔적이 있고 이메일이 다르면 묻는다`: 답이 `merge`면 지금 데이터를 올리고, `discard`면 `discardAndAdopt` 뒤 `reloadApp`을 호출하고 드라이브에 올리지 않는다.
    - `닫으면 그 세션은 기다린다`: 답이 `null`이면 뒤의 요청이 사이클을 시작하지 않고(`SYNC_DONE`도 없다), 401 재인증으로 새 토큰을 받아도 다시 묻지 않으며, `askAccountAgain()`이 다시 묻는다.
    - `다른 계정의 토큰이면 바꾸고 다시 불러온다`: `switchAccount`가 `"switched"`면 `reloadApp`을 호출하고, 그 사이클은 드라이브에 요청하지 않는다. `"failed"`면 동기화하지 않고 `ACCOUNT_FAIL`을 남긴다.
    - `userinfo 실패`(검토할 곳 1): 401은 재인증 경로(`SYNC_FAIL`, 까닭 `"401"`)로 가고, 503과 시간 초과는 다시 시도하며 다음 사이클이 `userinfo`를 다시 요청한다. 200에 `sub`이 없으면 다시 시도하지 않는다. 모두 병합하지 않는다. 실패해도 저장된 이메일을 빈 문자열로 덮지 않는다.
    - `사이클 중 계정이 바뀌면 올리지 않는다`(검토할 곳 3): 내려받기와 올리기 사이에 저장소의 `active`를 바꾸면 올리기 요청이 없고 `reloadApp`을 호출한다.
    - `기다리는 동안 로그아웃하면 사이클이 멈춘다`: 판단을 기다리는 중에 `disable()`하면 드라이브 요청이 없다.
    - `같은 계정의 갱신 토큰은 묻지도 바꾸지도 않는다`.
- [ ] **단계 2:** 실패 확인.
- [ ] **단계 3:** 구현한다(해석 1, 3, 4, 10). 판단, 묻기, 바꾸기는 `syncAccounts.withSwitchLock` 안에서 한다. `initDriveSync`는 앱 시작의 이어 하기(작업 6)가 끝난 뒤에 상태 기계를 켠다.
- [ ] **단계 4:** 통과, 타입 검사, 유닛 전체.
- [ ] **단계 5:** 커밋 `feat: 계정을 판단한 뒤에 동기화하기`.

### 작업 6: 화면과 앱 시작

**파일:** 만들기 `js/app/account-ui.js`. 고치기 `js/app.js`(시작 차례), `js/drive-sync.js`(다른 탭, 시작), `js/app/settings-ui.js`(기다리는 상태의 줄), `index.html`, `sw.js`, `css/style.css`(필요하면), `docs/pending-decisions.md`, 시험 `tests/unit/screen-text.test.js`가 새 글을 검사하는지 확인

**인터페이스:**
- `window.appAccountUi.askMerge(): Promise<"merge" | "discard" | null>`: `overlay.js createOverlay`로 그린다. 단추 둘과 닫기. 기존 `#drive-disconnect-modal`(`bookmark.js`)의 구조와 접근성 처리(창이 열린 동안 키보드 초점을 창 안에 두고, 닫으면 연 단추로 되돌린다)를 따른다.
- `window.appAccountUi.noticeAfterReload(): void`: `sessionStorage`의 `bible-account-notice`가 있으면 알림(`_showSyncSnackbar`)을 한 번 띄우고 지운다.

- [ ] **단계 1:** `pending-decisions.md`에 묻는 창(제목, 본문, 두 단추), 계정을 바꾼 알림, 바꾸지 못한 알림, 설정의 기다리는 상태와 그 단추의 문구를 짧은 안 2-3개씩 권고와 함께 적는다. 묻는 창의 본문은 「합치지 않기」가 마지막 동기화 뒤 이 기기에서만 바꾼 것을 지운다는 것을 알린다(ADR-080 §2). 같은 계정으로 돌아온 사람도 읽으므로 다른 계정을 전제하지 않는다.
- [ ] **단계 2:** 앱 시작: `app.js`의 맨 앞(`migrateLegacyIfNeeded()` 전)에서 `syncAccounts.snapshotLegacy({ redirectReturn: !!window.__pendingRedirectCode })`를 실행한다(`drive-sync.js`가 그 값을 먼저 놓는지 `index.html`의 순서로 확인한다). 이어 하기 `syncAccounts.resumeSwitch()`는 기다리지 않고 시작하고, 그 약속을 `syncAccounts.ready`로 둔다. `initDriveSync()`는 `ready`가 끝난 뒤 상태 기계를 켜고, 결과가 `"resumed"`면 다시 불러온다. `initDriveSync()`가 끝난 뒤 `noticeAfterReload()`.
- [ ] **단계 3:** `drive-sync.js`의 `storage` 이벤트 처리에 `bible-drive-switching`이 생기거나 `bible-sync-accounts`의 `active`가 바뀌면 다시 불러오기를 더한다(해석 10).
- [ ] **단계 4:** 설정의 백업 및 동기화 줄이 `isAccountWaiting()`이면 기다리는 상태와 단추를 보인다(해석 4).
- [ ] **단계 5:** 타입 검사, 유닛 전체(`screen-text.test.js` 포함).
- [ ] **단계 6:** 커밋 `feat: 계정 데이터를 합칠지 묻는 창과 바꾼 뒤의 알림`.

### 작업 7: e2e

**파일:** 고치기 `tests/e2e/test_drive_sync.py`, `tests/e2e/conftest.py`

- 가짜를 넓힌다: `FakeOAuth`가 계정(`sub`, 이메일)을 바꿀 수 있고 토큰에 계정을 담는다. `userinfo`는 그 계정의 `sub`과 이메일을 돌려준다. `FakeDrive`는 토큰의 계정마다 파일을 따로 둔다. 지금 시험은 계정 하나로 지금처럼 동작한다.
- `CLEAR_APP_STORAGE`에 `bible-sync-accounts`, `bible-drive-switching`, DB `bible-user-data`를 더한다.
- 흔적 키를 미리 넣고 시작하는 지금 시험(예: `bible-drive-redirect-attempts`를 넣는 시험)은 묻는 창 때문에 멈출 수 있다. 그런 시험은 가짜 계정과 같은 `bible-drive-sync-email`도 넣어 같은 계정으로 판단되게 한다.

- [ ] **단계 1: 시험을 쓴다.**
  - `test_first_sign_in_on_a_fresh_device_does_not_ask`: 흔적 없는 기기에서 북마크를 만들고 로그인하면 창이 뜨지 않고, 북마크가 그 계정의 드라이브에 올라간다.
  - `test_device_updated_while_signed_out_asks_and_merge_keeps_the_data`: 시도 횟수 키를 둔 기기(로그아웃한 채 업데이트)에서 다른 이메일로 로그인하면 창이 뜨고, 「합치기」를 누르면 북마크가 남고 올라간다.
  - `test_do_not_merge_discards_this_devices_data_and_loads_the_account`: 같은 상황에서 「합치지 않기」를 누르면 다시 불러온 뒤 이 기기의 북마크가 없고 드라이브의 북마크가 보인다.
  - `test_closing_the_question_waits_and_the_settings_row_asks_again`: 창을 닫으면 드라이브에 쓰기가 없고, 설정의 줄에 기다리는 상태가 보이며, 그 단추가 창을 다시 연다.
  - `test_switching_accounts_hides_and_brings_back_the_data`(검토할 곳 5): A로 북마크와 글자 크기를 만들고, 로그아웃 뒤 B로 로그인하면 다시 불러온 뒤 A의 북마크가 보이지 않고 알림이 한 번 뜬다. B의 드라이브에는 A의 북마크가 없다. 다시 A로 로그인하면 A의 북마크와 글자 크기가 돌아온다.
  - `test_signing_in_again_with_the_same_account_keeps_everything`.
  - `test_switch_in_one_tab_reloads_the_other_and_its_edit_stays_out`(검토할 곳 3): 두 탭에서 한 탭이 계정을 바꾸면 다른 탭이 다시 불러와 A의 북마크를 보이지 않고, 다시 불러오기 직전에 그 탭에서 저장한 북마크는 B의 데이터와 B의 드라이브에 없다.
- [ ] **단계 2:** `-k "first_sign_in or updated_while_signed_out or do_not_merge or closing_the_question or switching_accounts or same_account or reloads_the_other"`. 기대: 통과(작업 2-6이 구현을 마쳤다). 하나씩 구현을 되돌려 실패하는지 본다(묻기 판단, 다시 불러오기, 다른 탭, 쓰기 막기).
- [ ] **단계 3:** `test_drive_sync.py` 전체를 한 번 실행한다(2분쯤). 계정 하나로 쓰는 지금 시험이 모두 통과한다.
- [ ] **단계 4:** 커밋 `test: 계정마다 나누기의 e2e`.

### 작업 8: 문서와 원장

**파일:** 고치기 `docs/topics/sync.md`, `docs/architecture.md`, `tests/README.md`, `docs/decisions/080-account-scoped-data.md`(상태), `docs/design/drive-sync-redesign.md`(상태), `docs/design/drive-sync-redesign-plan.md`(「다음 단계」의 1단계), `docs/roadmap.md`. 만들기 `docs/changes/<날짜>-account-scoped-data.md`

- [ ] **단계 1:** `topics/sync.md` 「지금 동작」에 계정마다 나누기(판단 표, 바꾸기와 이어 하기, 다시 불러오기, 묻는 창), 「소유 코드」에 `js/sync/accounts.js`, `js/app/account-ui.js`, 「남은 일」의 재설계 줄. `architecture.md`의 모듈 표와 저장소 표(`bible-sync-accounts`, `bible-drive-switching`, `bible-user-data`). `tests/README.md`의 수와 설명. ADR-080 상태를 「승인됨 — 구현 완료(날짜)」로, 설계 상태에 1단계 구현을 적는다.
- [ ] **단계 2:** 개인정보 처리방침(`privacy.html`)이 기기에 두는 것을 적고 있으면 계정 해시를 더할지 본다. 해시는 기기에만 두고 보내지 않는다.
- [ ] **단계 3:** 원장을 쓴다(`docs/changes/README.md`의 형식). 해석 1-12 가운데 화면에서 겪는 것(첫 동기화가 `userinfo`를 기다림, 다시 불러오기)을 「확정 · 근거」에 적는다.
- [ ] **단계 4:** 문서 검사(`docs-*.test.js`), `tools/prose/prose.py lint`, 유닛 전체, 타입 검사.
- [ ] **단계 5:** 커밋 `docs: 계정마다 나누기의 문서와 원장`.

## 다음 단계

- PR을 열면 `code-review`(구현 규모가 크므로 xhigh)를 돌리고, dev 배포 뒤 실제 아이폰에서 두 계정으로 확인을 부탁한다. 확인할 것: 처음 로그인, 다른 계정으로 바꾸고 돌아오기, 로그아웃 뒤 같은 계정.
- 2단계의 계획은 이 단계가 배포된 뒤 쓴다(`drive-sync-redesign-plan.md` 「다음 단계」).
