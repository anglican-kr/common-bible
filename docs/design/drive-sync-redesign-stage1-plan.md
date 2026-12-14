# 드라이브 동기화 재설계 1단계 구현 계획: 계정마다 나누기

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

설계와 ADR-080이 정하지 않았거나 1단계 계획으로 넘긴 것을 이렇게 정했다(Claude 판단, 2026-12-14).

1. **사이클은 계정 판단을 기다린다.** 토큰을 받을 때마다(로그인, 조용한 갱신, 401 재인증) 상태 기계가 `userinfo`를 호출하지만(`_storeToken`), 지금은 결과를 기다리지 않고 동기화를 시작한다. 1단계부터는 그 결과로 계정을 판단한 뒤에 사이클을 진행한다. 조용한 갱신의 토큰은 대개 같은 계정이지만, 다른 계정으로 로그인한 직후 판단을 마치기 전에 앱이 닫히면 다음에 열 때의 갱신 토큰은 새 계정의 것이다. 그래서 늘 기다린다. 요청 수는 늘지 않는다. 대가로 앱을 연 뒤 첫 동기화가 `userinfo`만큼 늦다(보통 0.1-0.6초, 5G에서 한 번 12.4초, 설계 「구현 전에 확인할 것」). 이 요청에는 15초 시간 제한을 두고, 실패하면 네트워크 실패와 같이 다시 시도한다. 응답에 `sub`이 없으면 동기화하지 않고 오류 기록을 남긴다.
2. **「흔적」은 이 버전을 처음 실행할 때 한 번 판단한다**(ADR-080 §2의 남은 일). `bible-sync-accounts`가 없으면 앱을 시작할 때 `legacy: {email, trace}`를 적는다. `email`은 `bible-drive-sync-email`의 값이다. `trace`는 다음 가운데 하나라도 있으면 참이다: 동기화가 켜져 있다(`bible-drive-sync`가 `"1"`), 로그인 시도 횟수 키 `bible-drive-redirect-attempts`가 있다(1.4.3부터 로그인할 때 쓰고 로그아웃해도 남는다), 기준 목록 `bible-drive-base-ids`가 있다, 동기화 문서의 장 횟수(`reading.counts`)에 이 기기가 아닌 기기 식별자가 있다. 처음 실행할 때 보는 까닭은 이 버전의 로그인 단추가 시도 횟수 키를 쓰기 전에 보아야 하기 때문이다. 기준 목록만으로 판단하지 않는다(저장 공간이 부족하면 지워진다).
3. **처음 로그인(`active`가 없을 때)의 판단:** `legacy.email`이 로그인한 계정의 이메일과 같으면 묻지 않고 그 계정의 것으로 본다(로그인한 채 업데이트했거나, 갱신 토큰을 잃고 같은 계정으로 다시 로그인했다). 다르고 `legacy.trace`가 참이면 묻는다. 둘 다 아니면 묻지 않고 합친다. 묻는 쪽으로 기운 규칙이다. 잘못 물으면 단추를 한 번 더 누르고, 잘못 묻지 않으면 다른 계정의 데이터가 섞인다.
4. **묻는 창:** 단추는 「합치기」, 「합치지 않기」이고 닫을 수 있다. 닫으면(바깥 누르기와 Escape 포함) 앱을 다시 열 때까지 동기화하지 않고, 다시 열면 다시 묻는다. 「합치지 않기」는 이 기기의 데이터를 버리므로 닫기를 그 뜻으로 쓰지 않는다. 창이 떠 있는 동안 오는 동기화 요청(30초 받기 등)은 판단을 기다리는 사이클에 막혀 아무것도 하지 않는다.
5. **계정을 바꾼 뒤와 「합치지 않기」 뒤에는 앱을 다시 불러온다**(`location.reload()`). 지금 키가 바뀌면 화면, 적용한 설정, 상태 기계가 기억한 기기 식별자(`state-machine.js`의 `_deviceId`)를 모두 다시 읽어야 한다. 병합 뒤 다시 그리는 함수들(`_applyMergedDoc`)은 북마크와 다섯 설정만 다루고 읽던 위치, 성서 차례, 시작 화면은 다시 그리지 않는다. 다시 불러오기가 이 일을 한 번에 한다. 로그인이 이미 페이지를 다시 여는 리디렉션이라 한 번 더 불러와도 겪는 일은 비슷하다. 알림은 `sessionStorage`의 표시로 다시 불러온 뒤 한 번 띄운다.
6. **바꾸는 중에 멈춘 자리**(ADR-080 §3의 남은 일): `bible-drive-switching`에 `{from, to, id}`를 쓴다. `id`는 바꿀 때마다 새로 만든다. 보관함 기록 `accounts[from]`에 같은 `id`를 `switchId`로 넣어 한 트랜잭션에 저장한다. 앱을 열 때 표시가 있으면 `accounts[from].switchId`와 표시의 `id`를 비교한다. 같으면 보관을 마친 것이므로 지금 키를 `to`의 값으로 바꾸는 단계부터 하고, 다르면 처음부터 한다. 지금 키를 바꾸는 단계는 몇 번 다시 해도 결과가 같다. 이 확인은 동기화와 화면 그리기를 시작하기 전에 하고, 무엇이든 바꿨으면 다시 불러온다. 복원한 `accounts[to]`는 지우지 않는다. 지운 뒤 표시를 지우기 전에 멈추면 다시 할 때 그 값을 잃는다. 다음에 그 계정을 보관할 때 덮어쓴다.
7. **보관하는 키:** 동기화 문서 `bible-bookmarks-v2`, 옛 트리 `bible-bookmarks`, 설정 14개(`store-v2.js _SETTING_LS_KEYS`), `bible-last-read`, 기준 목록 `bible-drive-base-ids`. 기준 목록은 그 계정 파일의 식별자와 함께 적혀 있어 다른 계정에서는 쓰이지 않지만, 돌아왔을 때 다시 쓰도록 보관한다. `sync.json` 캐시(`bible-drive-cache-*`)는 보관하지 않고 바꿀 때 지운다. 새 계정의 파일은 첫 동기화가 찾는다. 기록의 값은 키마다 저장된 문자열이고, 없던 키는 `null`이다. 복원할 때 `null`인 키는 지운다.
8. **기기 식별자:** 계정마다의 식별자는 `bible-sync-accounts.devices[<계정 해시>]`에 두고, `bible-sync-meta.deviceId`는 지금 계정의 식별자로 맞춘다. 그래서 장 횟수를 적는 코드(`getDeviceId()`)는 바꾸지 않고, 앞 버전으로 되돌려도 지금 계정의 식별자로 센다. 처음 로그인에서 합치면 지금 식별자를 이어받고(ADR-080 §2), 「합치지 않기」와 처음 보는 계정으로 바꾸기는 새 식별자를 만든다(`crypto.randomUUID()`, 없으면 `store-v2.js _uuid`).
9. **앞 버전으로 되돌린 뒤 다른 계정으로 로그인하는 경우**(설계 「범위 밖과 남은 일」의 1단계 셋째)는 받아들인다. 되돌린 앞 버전은 지금 운영처럼 지금 키의 데이터를 새 계정의 `sync.json`에 합친다. 1단계가 새로 만드는 동작이 아니고, 되돌린 기기에서 다른 계정으로 바꾸는 사람에게만 생기며, 지워지는 데이터는 없다(섞인다). 막으려면 앞 버전을 고쳐야 하는데, 되돌리기는 이미 배포한 빌드로 간다. ADR-080 「검토한 대안」에 적는다.
10. **다른 탭:** `storage` 이벤트로 `bible-sync-accounts`의 `active`가 바뀐 것을 보면 다시 불러온다. 바꾸는 동안 다른 탭이 지금 키에 쓴 변경은 잃을 수 있다. 로그인은 한 탭에서 하므로 드물어 받아들인다.
11. **로그아웃은 아무것도 옮기지 않는다**(ADR-080 §3). `active`는 남는다. 그래서 다른 계정으로 다시 로그인하면 계정 바꾸기로, 같은 계정이면 아무 일도 하지 않는 것으로 처리한다.
12. **보관함 DB를 열지 못하면**(사생활 보호 모드, 열기 시간 초과) 계정을 바꾸지 않고 동기화하지 않는다. 지금 키는 그대로 두고, 오류 기록과 알림을 남긴다. 다음에 앱을 열면 다시 시도한다.

## 검토할 곳

시험이 직접 다루지 않던 경우 가운데 사용자가 겪기 쉬운 다섯이다. 각 줄의 시험은 맡은 작업에 더했다.

1. 묻는 창이 떠 있는 동안 30초 받기와 북마크 편집의 동기화 요청이 와도, 드라이브에 요청이 가지 않고 다른 계정의 파일에 아무것도 합쳐지지 않는다(작업 5의 유닛 「판단을 기다리는 동안」).
2. 계정을 바꾸다 저장 공간이 차서 지금 키를 쓰지 못하면, 표시를 남기고 멈춘다. 보관한 앞 계정의 데이터는 그대로이고, 다음에 앱을 열면 다시 한다(작업 4의 「쓰기 거절」).
3. `userinfo`가 실패하거나 `sub` 없이 오면 동기화하지 않는다(작업 5).
4. 로그아웃한 뒤 같은 계정으로 다시 로그인하면 묻지도 바꾸지도 않고, 데이터가 그대로다(작업 7의 e2e).
5. A에서 B로 바꿨다가 A로 돌아오면 A의 북마크, 설정, 읽던 위치, 읽기 기록, 기기 식별자가 돌아오고, B의 것은 B의 보관함에 남는다(작업 4의 유닛과 작업 7의 e2e).

---

### 작업 1: 결정을 ADR과 설계에 옮긴다

**파일:** 고치기 `docs/decisions/080-account-scoped-data.md`, `docs/design/drive-sync-redesign.md`

- [ ] **단계 1:** ADR-080을 제자리에서 고친다. §2에 「흔적」의 판단(해석 2, 3)과 묻는 창을 닫았을 때(해석 4), §3에 멈춘 자리의 구별(해석 6)과 바꾼 뒤 다시 불러오기(해석 5), §1이나 새 절에 「계정을 판단한 뒤에 동기화한다」(해석 1)와 보관함 DB를 열지 못할 때(해석 12)를 적는다. 「검토한 대안」에 되돌린 뒤의 다른 계정 로그인을 받아들인 것(해석 9)을 날짜와 이유, 재검토 조건과 함께 더한다. 상태는 「승인됨 — 구현 중」.
- [ ] **단계 2:** 설계 「계정 바꾸기」의 2와 4를 해석 2-8에 맞추고, 「범위 밖과 남은 일」의 1단계 세 줄을 이 계획이 정한 곳을 가리키게 고친다. 「기기 안의 저장」 표의 `bible-sync-accounts` 줄에 `legacy`를, `bible-user-data` / `accounts` 줄에 기록의 형식(`{keys, switchId, at}`)을 더한다.
- [ ] **단계 3:** `node --test tests/unit/docs-*.test.js` 실패 0, prose lint 확정 위반 0.
- [ ] **단계 4:** 커밋 `docs: 계정마다 나누기의 남은 판단을 ADR-080에 옮기기`.

### 작업 2: 계정 해시와 계정 목록

**파일:** 만들기 `js/sync/accounts.js`, `tests/unit/accounts.test.js`. 고치기 `tests/unit/harness.js`(`loadAccounts`), `js/types.d.ts`, `index.html`, `sw.js`

**인터페이스(`window.syncAccounts`):**
- `ACCOUNTS_KEY = "bible-sync-accounts"`, `accountHash(sub: string): Promise<string>`: SHA-256 16진수 앞 32자. `sub`이 빈 문자열이거나 문자열이 아니면 거절한다.
- `readAccounts(): SyncAccounts`, `writeAccounts(a: SyncAccounts): boolean`. `SyncAccounts = { active: string | null, devices: Record<string, string>, legacy?: { email: string, trace: boolean } }`. 망가진 값은 `{active: null, devices: {}}`로 읽는다.
- `snapshotLegacy(): void`: `bible-sync-accounts`가 없을 때만 `legacy`를 적는다(해석 2).
- `decide(hash: string, email: string | null): "same" | "adopt" | "ask" | "switch"`: 해석 3, 11.

- [ ] **단계 1: 실패하는 시험을 쓴다.**
  - `accountHash: 같은 sub은 같은 32자, 다른 sub은 다르다`: `"123"`의 해시는 `crypto.createHash("sha256").update("123").digest("hex").slice(0, 32)`와 같다. `""`와 `null`은 거절한다.
  - `snapshotLegacy: 흔적과 이메일을 처음 한 번만 적는다`: 키 넷(`bible-drive-sync` = `"1"`, `bible-drive-redirect-attempts`, `bible-drive-base-ids`, 다른 기기의 `reading.counts`)을 하나씩만 둔 저장소에서 `trace`가 참이고, 아무것도 없으면 거짓이다. 이미 `bible-sync-accounts`가 있으면 바꾸지 않는다.
  - `decide: 표대로 판단한다`: `active === hash` → `"same"`. `active`가 다른 값 → `"switch"`. `active`가 없고 `legacy.email`이 같다 → `"adopt"`(흔적이 있어도). 이메일이 다르고 흔적 있음 → `"ask"`. 흔적 없음 → `"adopt"`. `legacy`가 없으면(이 버전에서 처음 설치) `"adopt"`.
- [ ] **단계 2:** `node --test tests/unit/accounts.test.js`. 기대: 모듈이 없어 실패한다.
- [ ] **단계 3:** 구현한다. 모듈은 `store-v2.js`처럼 끝에 `export {}`를 두고 `window.syncAccounts`에 모은다. `index.html`에서 `store-v2.js` 다음, `state-machine.js` 앞에 넣고 `sw.js` `SHELL_FILES`에 더한다.
- [ ] **단계 4:** 같은 명령으로 통과. 타입 검사와 유닛 전체도 통과.
- [ ] **단계 5:** 커밋 `feat: 계정 해시와 계정 목록`.

### 작업 3: 계정 보관함

**파일:** 고치기 `js/sync/accounts.js`, `tests/unit/accounts.test.js`, `js/types.d.ts`. 가짜 IndexedDB가 부족하면 닫은 #919 브랜치(`feat/reading-log-idb`)의 `tests/unit/harness.js`에서 가져온다.

**인터페이스:**
- `USER_DATA_DB: IdbSpec`: `{name: "bible-user-data", version: 1, upgrade}`. 버전 1의 `upgrade`는 저장소 `accounts`(키는 계정 해시)를 만든다. 3단계와 5단계는 버전을 올려 저장소를 더한다.
- `ACCOUNT_KEYS: string[]`: 해석 7의 키. 설정 14개는 `store-v2.js`의 목록을 쓴다(목록을 둘 두지 않는다).
- `archive(hash: string, switchId: string): Promise<void>`: 지금 키의 문자열을 `{keys, switchId, at}`로 한 트랜잭션에 저장하고, 트랜잭션이 끝난 뒤에 끝난다.
- `readArchive(hash: string): Promise<AccountArchive | null>`, `restoreKeys(rec: AccountArchive | null): boolean`: 기록의 값으로 지금 키를 바꾼다(`null`인 키와 기록이 없을 때는 지운다). 쓰기가 하나라도 거절되면 거짓.

- [ ] **단계 1: 실패하는 시험을 쓴다.**
  - `archive와 restoreKeys: 보관한 키가 그대로 돌아온다`: 북마크, 설정 둘, 읽던 위치를 둔 저장소를 보관하고 지운 뒤 복원하면 키마다 문자열이 같다. 없던 키는 복원 뒤에도 없다.
  - `archive: 트랜잭션이 취소되면 거절한다`: 가짜 DB가 저장 중 취소하면 거절하고, 지금 키는 그대로다.
  - `restoreKeys: 기록이 없으면 계정 키를 지운다`: 계정 키는 모두 없어지고, 기기 전용 키(검색 이력 `bible-search-history`)는 남는다.
- [ ] **단계 2-4:** 실패 확인, 구현, 통과(작업 2와 같은 명령).
- [ ] **단계 5:** 커밋 `feat: 다른 계정의 데이터를 두는 보관함`.

### 작업 4: 계정 바꾸기와 이어 하기

**파일:** 고치기 `js/sync/accounts.js`, `tests/unit/accounts.test.js`, `js/types.d.ts`

**인터페이스:**
- `SWITCHING_KEY = "bible-drive-switching"`.
- `adopt(hash: string): void`: `active = hash`, `devices[hash]`가 없으면 지금 `bible-sync-meta.deviceId`를 넣고, `legacy`를 지운다.
- `discardAndAdopt(hash: string): void`: 계정 키를 모두 지우고, `bible-drive-cache-*`를 지우고, 새 식별자로 `adopt`한다(해석 8).
- `switchAccount(to: string): Promise<"switched" | "failed">`: 설계 「계정 바꾸기」 4의 차례. 표시 쓰기, `archive(from, id)`, `restoreKeys(readArchive(to))`, `bible-drive-cache-*` 지우기, `active`와 `devices`와 `bible-sync-meta.deviceId` 바꾸기, 표시 지우기. 어느 단계든 실패하면 표시를 남기고 `"failed"`.
- `resumeSwitch(): Promise<"none" | "resumed" | "failed">`: 해석 6.

- [ ] **단계 1: 실패하는 시험을 쓴다.**
  - `switchAccount: A에서 B로, 다시 A로`: A의 북마크와 설정, `reading.counts`, 기기 식별자가 돌아오고, B에서 만든 북마크는 B의 보관함에 있다. `bible-sync-meta.deviceId`가 A의 식별자다.
  - `switchAccount: 처음 보는 계정은 빈 상태와 새 식별자`: 계정 키가 없고 `devices[B]`가 새 값이며 A의 식별자와 다르다.
  - `resumeSwitch: 단계마다 멈췄다 다시 연다`: 표시만 쓴 뒤, 보관 트랜잭션이 취소된 뒤, 보관한 뒤, 키 일부를 바꾼 뒤, `active`를 바꾼 뒤 각각 멈춘 저장소(가짜 DB와 저장소를 이어 쓴다)에서 `resumeSwitch()`를 실행하면 결과가 멈추지 않은 바꾸기와 같다. 보관하기 전에 멈춘 경우는 A의 데이터가 A의 보관함에 있다.
  - `resumeSwitch: 지난 바꾸기의 보관 기록을 마친 것으로 보지 않는다`: `accounts[A]`에 다른 `switchId`가 있으면 처음부터 한다(검토할 곳 5와 연결).
  - `switchAccount: 쓰기 거절`(검토할 곳 2): `restoreKeys`가 거절되면 `"failed"`, 표시가 남고, `accounts[A]`는 그대로다. 다음 `resumeSwitch()`가 마친다.
  - `discardAndAdopt: 계정 데이터만 지운다`: 기기 전용 키와 `bible-drive-redirect-attempts`는 남고, 새 식별자가 `bible-sync-meta`에 있다.
- [ ] **단계 2-4:** 실패 확인, 구현, 통과.
- [ ] **단계 5:** 커밋 `feat: 계정을 바꾸고 멈춘 바꾸기를 이어 하기`.

### 작업 5: 동기화는 계정을 판단한 뒤에 한다

**파일:** 고치기 `js/sync/transport.js`(`fetchUserInfo`), `js/sync/state-machine.js`, `js/drive-sync.js`, `js/types.d.ts`, 시험 `tests/unit/transport.test.js`, `tests/unit/state-machine.test.js`, `tests/unit/harness.js`(`fetchUserInfo`가 `sub`도 돌려주게)

**인터페이스:**
- `fetchUserInfo(token): Promise<{ email: string | null, sub: string | null }>`: 15초 시간 제한(`AbortSignal.timeout`, 없으면 타이머)을 둔다. 실패는 지금처럼 예외로 알린다.
- 상태 기계 생성 옵션 `askAccountMerge: () => Promise<"merge" | "discard" | null>`(`drive-sync.js`가 화면 모듈을 넘긴다)와 `reloadApp: () => void`(기본 `location.reload`).
- 기록 이벤트: `ACCOUNT_SAME`, `ACCOUNT_ADOPT`, `ACCOUNT_ASK`(답 `merge`, `discard`, `closed`), `ACCOUNT_SWITCH`(결과), `ACCOUNT_FAIL`(까닭 `userinfo_<status>`, `no_sub`, `archive`). 값에 `sub`, 해시, 이메일을 넣지 않는다.

- [ ] **단계 1: 실패하는 시험을 쓴다.**
  - transport: `fetchUserInfo는 sub과 email을 돌려준다`, `15초 안에 답이 없으면 거절한다`(가짜 시계).
  - state-machine:
    - `계정을 판단하기 전에는 사이클이 드라이브에 요청하지 않는다`(검토할 곳 1): `fetchUserInfo`를 붙잡아 둔 채 보통 요청, 받기 요청, `scheduleUpload`를 보내면 드라이브 요청이 0이다. 풀어 주면 사이클이 한 번 실행된다.
    - `처음 로그인: 흔적 없음은 묻지 않고 합친다`: `askAccountMerge`를 호출하지 않고, `active`가 그 해시이며 동기화가 지금처럼 올린다.
    - `처음 로그인: 흔적이 있고 이메일이 다르면 묻는다`: 답이 `merge`면 지금 데이터를 올리고, `discard`면 `discardAndAdopt` 뒤 `reloadApp`을 호출하고 드라이브에 올리지 않으며, `null`(닫기)이면 그 세션의 모든 사이클이 요청 없이 끝나고 다시 묻지 않는다.
    - `다른 계정의 토큰이면 바꾸고 다시 불러온다`: `switchAccount`가 `"switched"`면 `reloadApp`을 호출하고, 그 사이클은 드라이브에 요청하지 않는다. `"failed"`면 동기화하지 않고 `ACCOUNT_FAIL`을 남긴다.
    - `userinfo가 실패하면 다시 시도하고, sub이 없으면 멈춘다`(검토할 곳 3): 503은 지금 다시 시도 규칙(규칙 20)을 따르고, `sub` 없음은 다시 시도하지 않는다. 둘 다 병합하지 않는다.
    - `같은 계정의 갱신 토큰은 묻지도 바꾸지도 않는다`.
- [ ] **단계 2:** 실패 확인.
- [ ] **단계 3:** 구현한다. `_storeToken`이 `userinfo`의 결과를 기다리는 약속(이름 `_accountGate`)을 만들고, `_syncCycle`은 파일 찾기 전에 그것을 기다린다. 판단과 바꾸기는 `syncAccounts`를 호출한다. 이메일을 저장하는 지금 동작(`bible-drive-sync-email`)은 그대로다.
- [ ] **단계 4:** 통과, 타입 검사, 유닛 전체.
- [ ] **단계 5:** 커밋 `feat: 계정을 판단한 뒤에 동기화하기`.

### 작업 6: 화면과 앱 시작

**파일:** 만들기 `js/app/account-ui.js`. 고치기 `js/app.js`(시작 차례), `js/drive-sync.js`(다른 탭), `index.html`, `sw.js`, `css/style.css`(필요하면), `docs/pending-decisions.md`, 시험 `tests/unit/screen-text.test.js`가 새 글을 검사하는지 확인

**인터페이스:**
- `window.appAccountUi.askMerge(): Promise<"merge" | "discard" | null>`: `overlay.js createOverlay`로 그린다. 단추 둘과 닫기. 기존 `#drive-disconnect-modal`(`bookmark.js`)의 구조와 접근성 처리(창이 열린 동안 키보드 초점을 창 안에 두고, 닫으면 연 단추로 되돌린다)를 따른다.
- `window.appAccountUi.noticeAfterReload(): void`: `sessionStorage`의 `bible-account-notice`가 있으면 알림(`_showSyncSnackbar`)을 한 번 띄우고 지운다.

- [ ] **단계 1:** `pending-decisions.md`에 묻는 창(제목, 본문, 두 단추)과 계정을 바꾼 알림의 문구를 짧은 안 2-3개씩 권고와 함께 적는다. 본문은 「합치지 않기」가 마지막 동기화 뒤 이 기기에서만 바꾼 것을 지운다는 것을 알린다(ADR-080 §2). 같은 계정으로 돌아온 사람도 읽으므로 다른 계정을 전제하지 않는다.
- [ ] **단계 2:** 앱 시작 차례를 고친다. `app.js`에서 `migrateLegacyIfNeeded()` 전에 `syncAccounts.snapshotLegacy()`, 그 뒤 `await syncAccounts.resumeSwitch()`가 `"resumed"`면 다시 불러오고, 그 다음에 지금처럼 진행한다. `initDriveSync()`가 끝난 뒤 `noticeAfterReload()`.
- [ ] **단계 3:** `drive-sync.js`의 `storage` 이벤트 처리에 `bible-sync-accounts`의 `active`가 바뀌면 다시 불러오기를 더한다.
- [ ] **단계 4:** 타입 검사, 유닛 전체(`screen-text.test.js` 포함).
- [ ] **단계 5:** 커밋 `feat: 계정 데이터를 합칠지 묻는 창과 바꾼 뒤의 알림`.

### 작업 7: e2e

**파일:** 고치기 `tests/e2e/test_drive_sync.py`, `tests/e2e/conftest.py`

- 가짜를 넓힌다: `FakeOAuth`가 계정(`sub`, 이메일)을 바꿀 수 있고 토큰에 계정을 담는다. `userinfo`는 그 계정의 `sub`과 이메일을 돌려준다. `FakeDrive`는 토큰의 계정마다 파일을 따로 둔다. 지금 시험은 계정 하나로 지금처럼 동작한다.
- `CLEAR_APP_STORAGE`에 `bible-sync-accounts`, `bible-drive-switching`, DB `bible-user-data`를 더한다.
- 흔적 키를 미리 넣고 시작하는 지금 시험(예: `bible-drive-redirect-attempts`를 넣는 시험)은 묻는 창 때문에 멈출 수 있다. 그런 시험은 가짜 계정과 같은 `bible-drive-sync-email`도 넣어 같은 계정으로 판단되게 한다.

- [ ] **단계 1: 시험을 쓴다.**
  - `test_first_sign_in_on_a_fresh_device_does_not_ask`: 흔적 없는 기기에서 북마크를 만들고 로그인하면 창이 뜨지 않고, 북마크가 그 계정의 드라이브에 올라간다.
  - `test_device_updated_while_signed_out_asks_and_merge_keeps_the_data`: 시도 횟수 키를 둔 기기(로그아웃한 채 업데이트)에서 다른 이메일로 로그인하면 창이 뜨고, 「합치기」를 누르면 북마크가 남고 올라간다.
  - `test_do_not_merge_discards_this_devices_data_and_loads_the_account`: 같은 상황에서 「합치지 않기」를 누르면 다시 불러온 뒤 이 기기의 북마크가 없고 드라이브의 북마크가 보인다.
  - `test_switching_accounts_hides_and_brings_back_the_data`(검토할 곳 5): A로 북마크와 글자 크기를 만들고, 로그아웃 뒤 B로 로그인하면 다시 불러온 뒤 A의 북마크가 보이지 않고 알림이 한 번 뜬다. B의 드라이브에는 A의 북마크가 없다. 다시 A로 로그인하면 A의 북마크와 글자 크기가 돌아온다.
  - `test_signing_in_again_with_the_same_account_keeps_everything`(검토할 곳 4).
  - `test_switch_in_one_tab_reloads_the_other`: 두 탭에서 한 탭이 계정을 바꾸면 다른 탭이 다시 불러와 A의 북마크를 보이지 않는다.
- [ ] **단계 2:** `-k "first_sign_in or updated_while_signed_out or do_not_merge or switching_accounts or same_account or reloads_the_other"`. 기대: 통과(작업 2-6이 구현을 마쳤다). 하나씩 구현을 되돌려 실패하는지 본다(묻기 판단, 다시 불러오기, 다른 탭).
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
