# 절 단위 읽기 기록 1단계(읽은 때의 기록 옮기기) 구현 계획

> 2026-12-13: 이 계획으로 만든 PR #919는 드라이브 동기화 재설계(`docs/design/drive-sync-redesign.md`)를 기다리려고 머지하지 않고 닫았다(사용자 결정). 1단계의 계획은 재설계가 끝난 뒤 다시 쓴다. 아래는 그 전의 계획이다.

> 2026-12-16: 기록을 옮기는 1단계는 드라이브 동기화 재설계 5단계 계획(`docs/archive/design/drive-sync-redesign-stage5-plan.md`)이 대체했다. 이 계획에서 가져다 쓰는 것과 버리는 것은 그 계획의 「넘겨받은 것의 판정」에 있다.

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 읽은 때의 기록(`reading.log`)을 IndexedDB의 사용자 자료 DB와 드라이브의 따로 둔 파일 `reading-log.json`으로 옮긴다. 화면에 보이는 것은 바뀌지 않는다.

**Architecture:** 새 모듈 `js/sync/reading-log.js`가 DB(`bible-user-data`, 저장소 `reading-log`)를 맡고 `window.readingLog`로 열린다. 건을 더하기, 모두 읽기, 옛 칸에서 가져오기, 드라이브 파일 맞추기를 한다. 동기화 상태 기계는 북마크 동기화의 한 회차를 끝낼 때(`SYNC_DONE` 직전) 이 모듈의 파일 맞추기를 부른다. 장을 셀 때(`reading-progress.js countVisit`)는 건을 동기화 저장소가 아니라 이 모듈에 쓴다.

**Tech Stack:** 프레임워크 없는 JS(ES 모듈 표시가 있는 스크립트, `window` 전역으로 연결), IndexedDB(공용 모듈 `js/idb.js`), Google Drive REST(appDataFolder), `node --test` 유닛(손으로 만든 가짜 IndexedDB), Playwright e2e.

**Spec:** `docs/design/verse-reading-progress.md`(§7, §10의 1단계). 결정 기록은 이 계획의 작업 1에서 ADR-078로 쓴다.

## Global Constraints

- npm 의존성 없음(ADR-013). 가짜 IndexedDB는 `tests/unit/harness.js`의 것을 넓힌다.
- 저장소 키와 DB 이름은 `bible-`로 시작한다(ADR-015 D5). DB `bible-user-data`, 버전 1, 객체 저장소 `reading-log`. 파일 식별자 캐시 키 `bible-drive-cache-log-file-id`.
- DB는 `globalThis.bibleIdb`(`js/idb.js`)로만 연다(ADR-015 D3).
- 드라이브 파일: appDataFolder의 `reading-log.json`, 내용 `{"schemaVersion": 1, "entries": [건, …]}`. 건의 차례는 지금의 `_mergeLog`와 같다(센 시각, 같으면 건의 JSON 글자 차례).
- DB 레코드의 키는 `JSON.stringify(건)`, 값은 건의 배열이다. 자동 키, 인덱스, 커서를 쓰지 않는다.
- 옛 칸 `reading.log`(동기화 저장소와 `sync.json`)는 지우지 않고 병합 규칙도 바꾸지 않는다. 새 건은 DB 쓰기가 실패할 때만 옛 칸에 더한다.
- 「옮기기를 마쳤다」는 표시를 두지 않는다. 옛 칸 가져오기는 매번 전부 넣는다(멱등).
- 읽기 기록 파일 맞추기의 실패는 북마크 동기화의 결과와 동기화 상태에 넣지 않는다. 기록(`syncDebugLog`)에만 남긴다.
- 이 단계에서 건의 형식은 옛 형식 그대로다(`[t, 책, 장, d]`, 오디오는 끝에 `1`).
- 커밋 제목은 `타입: 한국어 문구`(CLAUDE.md 「커밋 메시지 규칙」), 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- 새 스크립트는 `index.html`에 싣고 `sw.js`의 미리 받을 목록에 넣는다.
- 문서는 한국어, CLAUDE.md 「컨벤션」을 따른다.

## Review Focus

1. **IndexedDB를 열 수 없거나 열기가 10초 넘게 멈출 때** 장을 세면, 건은 옛 칸에 남고 다음 가져오기가 DB로 옮긴다. 건을 잃지 않는다. → 작업 3의 `add falls back to the legacy field when the DB fails`.
2. **드라이브 파일이 이 버전이 모르는 형식일 때**(`schemaVersion`이 2, `entries`가 배열이 아님, JSON이 아님) 그 파일을 덮어쓰지 않는다. 읽을 수 있는 건만 가져온다. → 작업 4의 `does not overwrite a file of another schema`.
3. **같은 건이 옛 칸, DB, 드라이브에 다 있을 때** 하나만 남고, 두 번째 맞추기는 올리지 않는다(두 기기가 서로 올리기를 되풀이하지 않는다). → 작업 4의 `a second sync with nothing new uploads nothing`.
4. **기록 파일을 맞추는 중에 동기화를 끄면**(로그아웃) 그 회차가 `SYNC_DONE`을 보내지 않는다. → 작업 5의 `leaving SYNCING during the log sync dispatches nothing`.
5. **「파일도 삭제」에서 기록 파일의 식별자를 캐시하지 않았거나 이번 회차가 막 만든 파일일 때**도 `reading-log.json`을 모두 지운다. → 작업 5의 `delete removes every reading-log.json, cached or just created`.

---

### Task 1: ADR-078과 결정 문서

**Files:**
- Create: `decisions/078-verse-reading-progress.md`(이 작업이 만든다)
- Modify: `docs/decisions/069-reading-progress.md`(§2 「읽은 때와 걸린 시간」, §6 「동기화」에 「ADR-078이 대체했다」 한 줄씩, 상태 줄의 관련에 ADR-078)
- Modify: `docs/decisions/015-storage-strategy.md`(D3 표의 IndexedDB 칸에 「사용자 자료 DB `bible-user-data`: 읽은 때의 기록(ADR-078)」을 더하고, 열린 문제 「북마크와 읽기 기록을 IndexedDB로 옮기기」에 읽은 때의 기록은 ADR-078로 옮겼다고 적는다)
- Modify: `docs/design/verse-reading-progress.md`(머리말 「결정은 ADR-078로 옮긴다」를 「결정은 ADR-078에 있다」로)
- Modify: `docs/roadmap.md` 「저장소 조사」의 차례 2, 3에 「사용자 자료 DB는 ADR-078이 읽은 때의 기록으로 먼저 만든다」 한 줄

**Interfaces:**
- Produces: ADR-078의 절 번호. §1 절 단위로 센다, §2 재는 규칙(초당 33음절), §3 지금 상태의 기록(`verses` 칸), §4 읽은 때의 기록(형식, 사용자 자료 DB, 드라이브 파일, 옛 칸), §5 전례독서와 전례시편, §6 단계. 뒤 작업의 문서와 주석은 「ADR-078 §4」를 가리킨다.

- [ ] **Step 1: ADR-078을 쓴다.** 틀은 `docs/writing.md` 「ADR의 틀」. 상태 `승인됨 — 구현 대기(1단계 진행 중)`. 결정마다 설계 문서의 해당 절을 요약하고 날짜와 「사용자 결정」, 「Claude 판단」을 그대로 옮긴다. 「검토한 대안」은 설계 문서 §3을 옮긴다. 「구현 설계」 줄은 `docs/design/verse-reading-progress.md`와 이 계획을 가리킨다.
- [ ] **Step 2: 나머지 문서를 위 목록대로 고친다.**
- [ ] **Step 3: 문서 검사를 실행한다.**

Run: `node --test tests/unit/docs-*.test.js && python3 tools/prose/prose.py lint --changed origin/dev`
Expected: fail 0, 문장 검사의 particle, tilde, term이 0.

- [ ] **Step 4: Commit** — `docs: 절 단위 읽기 기록의 결정(ADR-078)`

---

### Task 2: 동기화 저장소의 기록 도우미와 드라이브 파일 이름

**Files:**
- Modify: `js/sync/store-v2.js`(내보내는 객체 `window.syncStoreV2`)
- Modify: `js/sync/transport.js:397-488`
- Modify: `js/types.d.ts`(`SyncStoreV2`, `SyncTransport`의 형식)
- Test: `tests/unit/store-v2.test.js`, `tests/unit/transport.test.js`

**Interfaces:**
- Produces:
  - `syncStoreV2.isLogEntry(x: unknown): x is ReadingLogEntry` — 지금의 `_isLogEntry`를 그대로 내보낸다.
  - `syncStoreV2.mergeLog(a: unknown, b: unknown): ReadingLogEntry[]` — 지금의 `_mergeLog`를 그대로 내보낸다.
  - `syncStoreV2.appendLegacyLog(entry: ReadingLogEntry): SaveOutcome` — 저장소를 읽어(`_load(false)`) `reading.log`에 건을 더하고(배열이 없으면 만들고, 이미 같은 건이 있으면 더하지 않는다) `saveLocal`의 결과를 돌려준다.
  - `syncTransport.findSyncFileId(token: string, name?: string)` — `name` 기본값 `"sync.json"`. 질의의 `name='…'`에 넣는다.
  - `syncTransport.uploadSyncFile(token: string, body: unknown, opts?: { fileId?: string; ifMatch?: string | null; name?: string })` — 새로 만들 때의 메타데이터 이름에 `name`(기본 `"sync.json"`)을 쓴다.

- [ ] **Step 1: 실패하는 시험을 쓴다.**
  - `store-v2.test.js`: `appendLegacyLog adds one entry to reading.log and keeps the rest` — 저장소에 `reading: {counts: {...}, log: [[1, "gen", 1, 5]]}`를 두고 `appendLegacyLog([2, "gen", 2, 6])` 뒤 `loadReading().log`가 `[[1,"gen",1,5],[2,"gen",2,6]]`, `counts`는 그대로, 결과 `"saved"`.
  - `store-v2.test.js`: `appendLegacyLog does not add an entry that is already there` — 같은 건을 두 번 넣으면 길이 1.
  - `store-v2.test.js`: `isLogEntry and mergeLog are the merge's own rules` — `isLogEntry([1,"gen",1,5,1])` 참, `isLogEntry([1,"gen",0,5])` 거짓, `mergeLog([[2,"a",1,1]], [[1,"a",1,1],[2,"a",1,1]])`이 `[[1,"a",1,1],[2,"a",1,1]]`.
  - `transport.test.js`: `findSyncFileId asks for the given name` — 가짜 `fetch`가 받은 주소에 `q=name='reading-log.json'`이 있다. 인자를 빼면 `name='sync.json'`.
  - `transport.test.js`: `uploadSyncFile creates the file under the given name` — 만들 때 multipart 메타데이터의 `name`이 `"reading-log.json"`, 빼면 `"sync.json"`.
- [ ] **Step 2: 실행해 실패를 본다.**

Run: `node --test tests/unit/store-v2.test.js tests/unit/transport.test.js`
Expected: 새 시험 5개가 FAIL(`appendLegacyLog is not a function` 등).

- [ ] **Step 3: 구현한다.** `_isLogEntry`, `_mergeLog`는 이름을 바꾸지 않고 내보내는 객체에 `isLogEntry: _isLogEntry, mergeLog: _mergeLog`로 더한다. `appendLegacyLog`는 `saveReading`과 같은 방식으로 저장한다. 형식 정의(`types.d.ts`)도 맞춘다.
- [ ] **Step 4: 실행해 통과를 본다.**

Run: `node --test tests/unit/store-v2.test.js tests/unit/transport.test.js && npm run typecheck`
Expected: PASS, 타입 검사 오류 없음.

- [ ] **Step 5: Commit** — `feat: 동기화 저장소에 옛 칸 기록 도우미, 드라이브 파일 이름 인자`

---

### Task 3: 사용자 자료 DB와 기록 모듈

**Files:**
- Create: `js/sync/reading-log.js`
- Modify: `tests/unit/harness.js`(가짜 IndexedDB의 저장소에 `getAll()`, 새 로더 `loadReadingLog`)
- Modify: `index.html`(`store-v2.js` 다음, `state-machine.js` 앞에 `<script type="module" src="/js/sync/reading-log.js"></script>`)
- Modify: `sw.js:99-103`(미리 받을 목록에 `"/js/sync/reading-log.js"`)
- Modify: `js/types.d.ts`(`ReadingLogApi`, `Window.readingLog`)
- Test: `tests/unit/reading-log.test.js`

**Interfaces:**
- Consumes: `syncStoreV2.isLogEntry`, `mergeLog`, `appendLegacyLog`, `loadReading`(작업 2), `globalThis.bibleIdb.withStore`(`js/idb.js`).
- Produces: `window.readingLog`
  - `USER_DATA_DB: IdbSpec` — `{ name: "bible-user-data", version: 1, upgrade(db) }`. `upgrade`는 `reading-log`가 없을 때만 만든다(`createObjectStore("reading-log")`, 옵션 없음).
  - `add(entry: ReadingLogEntry): Promise<boolean>` — DB에 넣으면 `true`. 형식이 맞지 않는 건은 넣지 않고 `false`. DB가 없거나 실패하면 `syncStoreV2.appendLegacyLog(entry)`를 부르고 `false`. 거절(reject)하지 않는다.
  - `putMany(entries: unknown[]): Promise<void>` — 형식이 맞는 건만 한 트랜잭션으로 넣는다. 실패는 거절로 알린다.
  - `all(): Promise<ReadingLogEntry[]>` — 모든 건을 `mergeLog(건들, [])`의 차례로 돌려준다.
  - `importLegacy(): Promise<void>` — `syncStoreV2.loadReading().log`를 `putMany`로 넣는다. 옛 칸은 고치지 않는다. 실패는 기록만 하고 거절하지 않는다.
  - 모듈을 읽을 때 `importLegacy()`를 한 번 부른다.

- [ ] **Step 1: 가짜 IndexedDB에 `getAll()`을 더한다.** 저장소의 모든 값을 넣은 차례로 돌려주는 요청. `harness.js`의 기존 시험이 그대로 통과해야 한다.
- [ ] **Step 2: `loadReadingLog({ initialStorage, idb = "fake" | "missing" | "failing" })` 로더를 쓴다.** `IDB_SOURCE`, 진짜 `store-v2.js`, `reading-log.js`를 한 vm 문맥에서 실행하고 `{ readingLog, store, fakeDb, localStorage }`를 돌려준다. `"missing"`은 `indexedDB`가 없는 문맥, `"failing"`은 모든 트랜잭션이 `QuotaExceededError`로 끝나는 가짜다.
- [ ] **Step 3: 실패하는 시험을 쓴다**(`reading-log.test.js`).
  - `add stores the entry under its JSON text` — `add([10,"gen",1,30])`이 `true`, `fakeDb._peek("bible-user-data","reading-log")`의 키 `'[10,"gen",1,30]'`.
  - `the same entry added twice is kept once` — 두 번 더하고 `all()`의 길이 1.
  - `add falls back to the legacy field when the DB fails` — `idb: "failing"`과 `"missing"` 둘 다: `add`가 `false`, `store.loadReading().log`에 그 건이 있다.
  - `add ignores a malformed entry` — `add([10,"",1,30])`이 `false`, DB와 옛 칸 모두 그대로.
  - `all returns entries in merge order` — `[20,"b",1,1]`, `[10,"a",1,1]`, `[10,"a",1,0]`을 넣으면 `[[10,"a",1,0],[10,"a",1,1],[20,"b",1,1]]`.
  - `importLegacy copies the legacy field and leaves it as it was` — 옛 칸에 두 건, 가져온 뒤 `all()` 두 건, `loadReading().log` 두 건 그대로. 다시 가져와도 두 건.
  - `the module imports the legacy field when it loads` — 옛 칸에 한 건을 두고 로더를 실행한 뒤(마이크로태스크를 비우고) `all()`에 그 건.
- [ ] **Step 4: 실행해 실패를 본다.**

Run: `node --test tests/unit/reading-log.test.js`
Expected: FAIL(`readingLog is undefined`).

- [ ] **Step 5: `js/sync/reading-log.js`를 구현한다.** 머리 주석에 ADR-078 §4와 설계 문서 §7을 가리킨다. 다른 `js/sync` 모듈처럼 끝에 `export {};`를 둔다. `index.html`, `sw.js`, `types.d.ts`를 고친다.
- [ ] **Step 6: 실행해 통과를 본다.**

Run: `node --test tests/unit/*.test.js && npm run typecheck`
Expected: PASS(미리 받을 목록과 `index.html`을 견주는 기존 시험이 있으면 그것도 통과).

- [ ] **Step 7: Commit** — `feat: 읽은 때의 기록을 사용자 자료 DB에 두는 모듈`

---

### Task 4: 드라이브의 `reading-log.json` 맞추기

**Files:**
- Modify: `js/sync/reading-log.js`
- Modify: `js/types.d.ts`
- Test: `tests/unit/reading-log.test.js`

**Interfaces:**
- Consumes: `syncTransport.findSyncFileId(token, name)`, `uploadSyncFile(token, body, { fileId, name })`, `downloadSyncFile(token, fileId)`(작업 2), 작업 3의 `all`, `putMany`, `importLegacy`.
- Produces:
  - `readingLog.LOG_FILE_NAME = "reading-log.json"`, `readingLog.LOG_FILE_CACHE_KEY = "bible-drive-cache-log-file-id"`.
  - `readingLog.syncFile(token: string): Promise<{ status: number, createdId?: string, uploaded: boolean }>` — 거절하지 않는다. `status`는 마지막 요청의 HTTP 상태(네트워크 실패는 0, 할 일이 없었으면 200).
  - `readingLog.clearFileCache(): void` — 캐시 키를 지운다.

`syncFile`의 차례(설계 문서 §7 「드라이브의 따로 둔 파일」):

1. `await importLegacy()`.
2. 캐시된 식별자가 없으면 `findSyncFileId(token, LOG_FILE_NAME)`. 2xx가 아니면 그 상태로 끝낸다.
3. `local = await all()`.
4. 파일이 없으면 `uploadSyncFile(token, { schemaVersion: 1, entries: local }, { name: LOG_FILE_NAME })`. 만든 식별자를 캐시하고 `createdId`로 돌려준다.
5. `downloadSyncFile(token, fileId)`. 404면 캐시를 지우고 끝낸다(다음 회차가 다시 찾는다). 그 밖의 실패면 끝낸다.
6. 받은 문서가 객체이고 `entries`가 배열이면, 형식이 맞는 건 가운데 DB에 없는 것을 `putMany`로 넣는다.
7. `schemaVersion`이 1이 아니거나 `entries`가 배열이 아니면 올리지 않고 끝낸다.
8. DB의 건 가운데 받은 파일에 없는 것이 있으면 `{ schemaVersion: 1, entries: mergeLog(local, remote) }`를 `fileId`에 올린다(`uploaded: true`).

- [ ] **Step 1: 가짜 드라이브를 쓴다.** 시험 파일 안에 이름별 파일을 담는 `makeFakeDrive()`(`findSyncFileId`, `downloadSyncFile`, `uploadSyncFile`, 요청 기록, 다음 요청을 실패시키는 장치)를 두고 로더의 `syncTransport`로 넣는다.
- [ ] **Step 2: 실패하는 시험을 쓴다.**
  - `creates the file with every entry when there is none` — DB 두 건, 파일 없음 → 만든 파일의 `entries` 두 건, `schemaVersion` 1, 캐시 키에 새 식별자, 결과의 `createdId`.
  - `takes the file's new entries and uploads the union` — DB `[A]`, 파일 `[B]` → DB `[A,B]`, 올린 파일 `[A,B]`(차례는 `mergeLog`).
  - `a second sync with nothing new uploads nothing` — 위 뒤에 한 번 더 → 올리기 요청 0, `uploaded: false`.
  - `does not overwrite a file of another schema` — 파일 `{schemaVersion: 2, entries: [B]}` → DB에 B가 들어오고, 올리기 요청 0.
  - `a file that is not a log document is left alone` — 파일 `{entries: "x"}`와 `null` → 올리기 요청 0, DB 그대로.
  - `a 404 clears the cached id` — 캐시에 옛 식별자, 받기가 404 → 캐시 키가 비고 결과 `status` 404.
  - `a failed lookup creates nothing` — 찾기가 500 → 만들기 요청 0, 결과 `status` 500.
  - `entries in the legacy field reach the file` — 옛 칸에만 한 건 → 만든 파일에 그 건.
- [ ] **Step 3: 실행해 실패를 본다.**

Run: `node --test tests/unit/reading-log.test.js`
Expected: 새 시험이 FAIL(`syncFile is not a function`).

- [ ] **Step 4: 구현한다.** 위 차례 그대로. 캐시는 `localStorage`에 직접 쓴다. 쓰기가 거절되어도 무시한다(다음 회차가 다시 찾는다).
- [ ] **Step 5: 실행해 통과를 본다.**

Run: `node --test tests/unit/reading-log.test.js && npm run typecheck`
Expected: PASS.

- [ ] **Step 6: Commit** — `feat: 읽은 때의 기록을 드라이브의 따로 둔 파일과 맞추기`

---

### Task 5: 동기화 상태 기계에 잇기

**Files:**
- Modify: `js/sync/state-machine.js`(`_syncCycle`의 `SYNC_DONE` 일곱 곳, 「파일도 삭제」의 `deleteAll`)
- Modify: `tests/unit/harness.js`(`loadMachine`에 `readingLog` 가짜. 기본은 `syncFile`이 `{status: 200, uploaded: false}`를 돌려주는 것)
- Test: `tests/unit/state-machine.test.js`

**Interfaces:**
- Consumes: `window.readingLog.syncFile(token)`, `clearFileCache()`, `LOG_FILE_NAME`(작업 4), `T.findSyncFileId(token, name)`, `T.deleteSyncFile`.
- Produces: 없음(상태 기계 안의 함수 `_finishCycle(at: string): Promise<void>`).

- [ ] **Step 1: 실패하는 시험을 쓴다.**
  - `a finished cycle syncs the reading log once, then settles` — 다운로드와 병합이 끝나는 회차에서 `readingLog.syncFile`이 한 번, 그 뒤에 상태가 IDLE.
  - `the reading log follows every way a cycle can finish` — 파일을 새로 만든 회차, 304로 끝난 회차, 병합 결과 저장이 거절된 회차에서도 한 번씩 불린다.
  - `a failed cycle does not sync the reading log` — 다운로드 500 → `syncFile` 0번.
  - `a reading log failure leaves the cycle as it was` — `syncFile`이 `{status: 500}`을 돌려주거나 예외를 던져도 상태는 IDLE이고, 기록에 `LOG_SYNC` 항목(예외면 `LOG_SYNC_EXCEPTION`)이 있다.
  - `leaving SYNCING during the log sync dispatches nothing` — `syncFile`이 끝나기 전에 `disable()` → 그 회차가 `SYNC_DONE`을 보내지 않는다(`SYNC_ABORTED`의 `at`이 `log_sync`).
  - `clearing the sync file cache clears the log file cache too` — 동기화를 끄거나(`disable()`) 받기가 404여서 `sync.json`의 캐시를 지울 때(`_clearCache`) `readingLog.clearFileCache`도 불린다. 다른 계정으로 다시 연결하면 옛 계정의 기록 파일 식별자를 쓰지 않게 하려는 것이다.
  - `delete removes every reading-log.json, cached or just created` — 기록 파일을 이번 회차가 막 만들었고(`createdId`) 찾기에는 다른 식별자가 하나 더 있을 때, 「파일도 삭제」가 `sync.json`들과 함께 둘 다 지우고 `clearFileCache`를 부른다.
- [ ] **Step 2: 실행해 실패를 본다.**

Run: `node --test tests/unit/state-machine.test.js`
Expected: 새 시험이 FAIL.

- [ ] **Step 3: 구현한다.** `_finishCycle(at)`: `window.readingLog`가 있으면 `syncFile(_token)`을 기다리고(예외는 잡아 `LOG_SYNC_EXCEPTION`으로 기록), 결과를 `L.log({kind: "NETWORK", event: "LOG_SYNC", status, uploaded})`로 남기고, 만든 식별자는 새 집합 `_createdLogFileIds`에 더한 뒤, `_leftSyncing("log_sync")`이면 끝내고 아니면 `dispatch({type: "SYNC_DONE"})`. 일곱 곳의 `dispatch({ type: "SYNC_DONE" })`을 `await _finishCycle("<그 자리>")`로 바꾼다. `_clearCache()`는 끝에 `window.readingLog?.clearFileCache()`를 부른다. `deleteAll`은 `findSyncFileId(t, readingLog.LOG_FILE_NAME)`으로도 찾아, 찾은 것, 캐시된 것(`localStorage`의 `LOG_FILE_CACHE_KEY`), `_createdLogFileIds`를 모두 지우고 성공하면 `clearFileCache()`와 집합 비우기.
- [ ] **Step 4: 실행해 통과를 본다.**

Run: `node --test tests/unit/*.test.js && npm run typecheck`
Expected: PASS.

- [ ] **Step 5: Commit** — `feat: 북마크 동기화가 끝나면 읽은 때의 기록 파일을 맞추기`

---

### Task 6: 장을 셀 때 새 자리에 쓰기

**Files:**
- Modify: `js/app/reading-progress.js:227-236`(`addReadLog`를 `readLogEntry`로), `:610-636`(`countVisit`), 내보내기 두 곳(`:722`, `:729`)
- Modify: `tests/unit/reading-progress.test.js`(`addReadLog` 시험을 `readLogEntry`로)
- Modify: `tests/e2e/test_reading_progress.py`(기록을 동기화 저장소가 아니라 DB에서 읽기)
- Modify: `js/types.d.ts`

**Interfaces:**
- Consumes: `window.readingLog.add(entry)`(작업 3).
- Produces: `readLogEntry(bookId: string, chapter: number, t: number, d: number, audio: boolean): ReadingLogEntry | null` — `READING_CALC` 블록 안의 순수 함수. `t`가 0 이상의 안전한 정수가 아니면 `null`. `d`는 지금의 `addReadLog`처럼 양수면 반올림, 아니면 0. 오디오면 끝에 `1`.

- [ ] **Step 1: 실패하는 시험을 쓴다.**
  - `reading-progress.test.js`: `readLogEntry builds the entry the log keeps` — `readLogEntry("gen", 3, 1796461200, 312.4, false)`가 `[1796461200,"gen",3,312]`, 오디오면 `[…,312,1]`, `t`가 `-1`이면 `null`, `d`가 `NaN`이면 넷째 값 0.
  - `test_reading_progress.py`: 기록을 보는 도우미 `_log(page)`를 `indexedDB`의 `bible-user-data`/`reading-log`를 모두 읽어 시각 차례로 돌려주는 것으로 만들고, 지금 `_reading(page)["log"]`를 쓰는 검사(258, 261, 263, 271, 295, 302번 줄 근처)을 `_log(page)`로 바꾼다. 「셌을 때 동기화 저장소의 `reading`에 `log`가 생기지 않는다」는 검사를 하나 더한다.
- [ ] **Step 2: 실행해 실패를 본다.**

Run: `node --test tests/unit/reading-progress.test.js`
Expected: FAIL(`readLogEntry is not a function`).

- [ ] **Step 3: 구현한다.** `addReadLog`를 지우고 `readLogEntry`를 둔다. `countVisit`은 `addReadLog(reading, …)` 대신, 저장(`saveReading`) 뒤에 `readLogEntry(…)`가 `null`이 아니면 `window.readingLog?.add(entry)`를 기다리지 않고 부른다. `window.readingLog`가 없으면 `syncStoreV2.appendLegacyLog(entry)`를 부른다. 업로드 예약(`driveSync.scheduleUpload()`)은 그대로다.
- [ ] **Step 4: 유닛과 관련 e2e를 실행한다.** e2e는 작업 폴더의 포트로 서버를 띄운다(`docs/workflow.md` 「작업 중 함정」).

Run: `node --test tests/unit/*.test.js && npm run typecheck && pyenv exec python -m pytest tests/e2e/test_reading_progress.py tests/e2e/test_drive_sync.py -v`
Expected: 모두 PASS.

- [ ] **Step 5: Commit** — `feat: 장을 셀 때 읽은 때의 기록을 사용자 자료 DB에 쓰기`

---

### Task 7: 주제 문서, 원장, PR

**Files:**
- Modify: `docs/topics/bookmark.md`(「장을 읽었는지 잰다」의 `reading.log` 줄), `docs/topics/sync.md`(「읽기 기록을 동기화한다」에 따로 둔 파일과 옛 칸, 「파일도 삭제」), `docs/architecture.md`(§5 키 목록에 `bible-user-data`와 `bible-drive-cache-log-file-id`, 모듈 표와 부록 B에 `js/sync/reading-log.js`, 부록 A에 ADR-078), `decisions/078-verse-reading-progress.md`(이 작업이 만든다)(상태: 1단계 구현 완료 날짜), `docs/known-issues.md` §33을 가리키는 주제 문서의 본문(기기 저장은 옮겼고 나눠 올리기는 남았다)
- Create: `changes/2026-12-12-reading-log-idb.md`(이 작업이 만든다)

- [ ] **Step 1: 문서를 고친다.** 「지금 동작」은 사용자가 겪는 일부터 쓴다(화면은 그대로, 기록이 기기의 DB와 드라이브의 다른 파일에 있다).
- [ ] **Step 2: 원장을 쓴다**(`docs/changes/README.md`의 형식, 「갱신한 문서」 필수).
- [ ] **Step 3: 모든 검사를 실행한다.**

Run: `node --test tests/unit/*.test.js && npm run typecheck && python3 tools/prose/prose.py lint --changed origin/dev`
Expected: 모두 통과.

- [ ] **Step 4: Commit하고 push한 뒤 REST로 dev에 PR을 연다**(CLAUDE.md 「작업 표준 흐름」). 원장에 `pr: N`을 적어 push하고 본문을 맞춘다. 머지는 사용자에게 묻는다.
