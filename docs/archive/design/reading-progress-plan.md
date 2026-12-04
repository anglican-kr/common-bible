# 읽기 기록과 「읽던 위치」 폴더: 구현 계획

> **에이전트 작업자에게:** 이 계획은 작업마다 superpowers:subagent-driven-development(권장)나 superpowers:executing-plans로 실행한다. 단계는 체크 상자(`- [ ]`)로 진행을 표시한다.

**목표:** 장마다 읽은 횟수를 세어 동기화하고, 책마다 읽던 위치로 성서 목록과 「읽던 위치」 폴더를 잇고, 통독을 축하한다(ADR-069).

**구조:** 읽기 기록은 동기화 문서의 새 칸 `reading`에 둔다. 병합은 `store-v2.js`가, 계산과 장 읽기 재기는 새 모듈 `js/app/reading-progress.js`가 맡는다. 화면(성서 목록, 북마크 목록, 오디오, 축하)은 그 모듈의 함수만 호출한다.

**기술:** Vanilla JS ES 모듈과 `window.*` 창구, JSDoc과 `npm run typecheck`, `node --test`의 vm 조각 시험(ADR-013), Playwright e2e(`page.clock`).

**설계:** `docs/archive/design/reading-progress.md`(이하 「설계」)와 `docs/decisions/069-reading-progress.md`(이하 ADR-069). 작업마다 둘을 함께 읽는다.

## 전역 제약

- 장을 읽은 것으로 치는 때: 모든 절 요소가 저마다 합해서 15초 이상 보였을 때, 또는 오디오의 들은 구간이 길이의 90% 이상이고 `ended`가 왔을 때(ADR-069 §1). 한 번 열어 둔 동안에는 한 번까지 센다.
- 재기는 1초마다 한 번, 한 번에 더하는 시간은 2초까지, `document.visibilityState === "visible"`일 때만(설계 §5).
- 세는 화면: 73권의 장 화면(`view === "chapter"`, `division !== "liturgical"`)만. 집회서 머리말, 전례시편과 송가, 모아 읽기, 전례독서, 성무일과는 세지 않는다.
- 동기화 문서의 칸 이름: `reading.counts[기기][bookId]`(장마다 배열, `i`번째가 `i + 1`장), `reading.partial[bookId][장]`(`{ r, n, v }`), `reading.cheered`(설계 §2).
- 새 기기 키: `bible-audio-heard`(오디오의 들은 구간), `bible-reading-folder-expanded`(폴더 펼침). 둘 다 동기화하지 않는다.
- 성서 목록의 절 쿼리 이름은 `at`이다(`/gen/4?at=9`). `?resume=1`과 `/gen/4/9`와 섞지 않는다.
- 화면 문구(낫표 없이): 폴더 이름 `읽던 위치`, 축하 제목 `통독을 축하합니다`, 본문 `성서 73권을 모두 읽었습니다.`(두 번째부터 `성서 73권을 모두 N번 읽었습니다.`), 단추 `확인`, 배지 `✓`와 `✓N`(N은 2 이상), 링크 이름의 `완독 N회`.
- 테스트 이름과 문서는 한국어로 쓴다(`CLAUDE.md` 「컨벤션」). 코드 주석은 내용에 맞춰 영어나 한국어로 쓴다.
- 접근성 WCAG 2.1 AA. 배지는 `aria-hidden`이고 뜻은 링크 이름에 넣는다.

## 리뷰에서 볼 것

설계가 말하지 않았지만 사람이 먼저 부딪힐 입력이다. 각 줄의 시험을 맡은 작업에 넣었다.

1. **어긋난 읽기 기록**(동기화로 받은 음수, 소수, 배열이 아닌 값, 책의 장 수보다 긴 배열, 지금 데이터에 없는 절의 `v`): 계산은 그 값을 0이나 없는 것으로 읽고, 읽던 위치는 그 책의 장 안에 있다. 작업 1, 작업 3.
2. **잘못된 `?at=`**(`?at=0`, `?at=abc`, 그 장에 없는 `?at=999`): 무시하거나 장의 처음을 보이고, 오류 화면이 뜨지 않는다. 작업 6.
3. **재는 중에 장을 떠남**: 다른 화면으로 옮기면 그 장의 시간은 더 쌓이지 않고, 새 장의 시간도 그 장에서 머문 만큼만 쌓인다. 작업 4.
4. **화면이 가려진 동안**(다른 탭, 앱 전환): 시간이 쌓이지 않는다. 작업 4.
5. **선택 모드의 「읽던 위치」 폴더**: 행을 눌러도 다른 화면으로 가거나 선택되지 않고, 전체 선택에 들지 않는다. 작업 7.

---

### 작업 1: 동기화 문서의 `reading` 칸과 병합

**파일:**
- 수정: `js/sync/store-v2.js`(`mergeDocs`, `fingerprint`, 창구 `window.syncStoreV2`)
- 수정: `js/types.d.ts`(`SyncDoc`, 새 타입, `SyncStoreV2` 창구 타입)
- 시험: `tests/unit/store-v2.test.js`

**인터페이스:**
- 만든다(`js/types.d.ts`):
  - `ReadingPartial = { r: number; n: number; v: number }`
  - `ReadingRecord = { counts?: Record<string, Record<string, number[]>>; partial?: Record<string, Record<string, ReadingPartial>>; cheered?: number; [key: string]: unknown }`
  - `SyncDoc.reading?: ReadingRecord`
- 만든다(`window.syncStoreV2`):
  - `mergeReading(local: ReadingRecord | undefined, remote: ReadingRecord | undefined): ReadingRecord | undefined`. 둘 다 없으면 `undefined`.
  - `sameReading(a: SyncDoc, b: SyncDoc): boolean`. `_stableJson(a.reading ?? null) === _stableJson(b.reading ?? null)`.
  - `loadReading(): ReadingRecord`. `_load(false).reading`이 객체가 아니면 `{}`.
  - `saveReading(reading: ReadingRecord): SaveOutcome`. `_load(false)` 문서에 `reading`을 넣고 `saveLocal`. `saveLastRead`와 같은 방식이다.

- [ ] **1단계: 실패하는 시험을 쓴다**

`store-v2.test.js`에 `// ── 읽기 기록 ──` 영역을 두고 다음을 더한다. 문서 도우미 `doc()`에 `reading` 인자를 더해 쓴다.

```js
test("읽기 기록: 기기마다, 책마다, 장마다 큰 값이 남는다", () => {
  const local  = doc({ reading: { counts: { A: { gen: [1, 0, 2] }, B: { ps: [1] } } } });
  const remote = doc({ reading: { counts: { A: { gen: [0, 1] },    C: { gen: [3] } } } });
  const m = plain(store.mergeDocs(local, remote));
  assert.deepEqual(m.reading.counts, { A: { gen: [1, 1, 2] }, B: { ps: [1] }, C: { gen: [3] } });
});
test("읽기 기록: 멈춘 기록은 회차가 큰 쪽, 같으면 n이 큰 쪽이 남고, 끝난 회차의 기록은 버린다", () => {
  // gen 4장: 회차 0의 n=5 대 n=12 → n=12. gen 5장: r=0인데 병합한 횟수가 1 → 버린다. gen 6장: r=1 대 r=0 → r=1
  // 기대값: partial.gen = { "4": { r:0, n:12, v:9 }, "6": { r:1, n:3, v:2 } }
});
test("읽기 기록: 축하한 횟수는 큰 값이 남는다", () => { /* cheered 1 대 2 → 2 */ });
test("읽기 기록: 모르는 칸은 드라이브의 값이, 없으면 이 기기의 값이 남는다(맨 위 단계와 reading 안)", () => {
  // remote.future = 1, local.future = 2 → 1. local.only = "x" → "x". reading.extra도 같다
  // bookmarks, settings, lastRead, reading, schemaVersion, deviceId는 이 규칙으로 옮기지 않는다
});
test("읽기 기록: 어긋난 값은 0이나 없는 것으로 읽고 __proto__ 키는 건너뛴다", () => {
  // counts의 -1, 1.5, "2", null → 0. counts.A.gen이 배열이 아니면 없는 것. partial의 r, n, v가 0 이상의 정수가 아니면 버린다
  // JSON.parse로 만든 "__proto__" 기기 키와 책 키가 결과의 프로토타입을 바꾸지 않는다
});
test("읽기 기록: 양쪽에 없으면 병합 결과에도 reading 칸이 없다", () => {
  assert.equal(Object.hasOwn(store.mergeDocs(doc(), doc()), "reading"), false);
});
test("지문: reading이 없는 문서의 지문은 전과 같고, reading이 바뀌면 지문이 바뀐다", () => {
  // 전과 같다 = { bookmarks, settings, lastRead }만으로 계산한 값. 이 PR 전의 지문을 상수로 박아 두지 말고,
  // reading 없는 문서와 reading: undefined인 문서의 지문이 같은지, reading을 더하면 다른지를 본다
});
test("읽기 기록: saveReading으로 저장한 값을 loadReading이 읽고, 옛 키에는 쓰지 않는다", () => {
  // applyToLegacyKeys 뒤에 localStorage의 키 목록이 reading 저장 전과 같다
});
test("병합한 결과를 다시 병합해도 읽기 기록이 그대로다", () => { /* mergeDocs(m, m)의 reading이 m.reading과 같다 */ });
```

- [ ] **2단계: 시험이 실패하는지 본다**

실행: `node --test tests/unit/store-v2.test.js`
기대: 새 시험이 `reading`을 찾지 못해 실패한다.

- [ ] **3단계: 구현한다**

- `mergeReading`은 `_own`으로 직접 가진 키만 읽고 `"__proto__"`를 건너뛴다. 장의 값은 `Number.isSafeInteger(x) && x >= 0`일 때만 쓰고, 아니면 0이다. 두 배열 가운데 긴 쪽 길이까지 `Math.max`를 남긴다.
- `partial`의 버림은 병합한 `counts`의 그 장 합이 `r`보다 클 때다. 그 합을 구하는 비공개 도우미(`_chapterTotal(counts, bookId, chapter)`)를 둔다. 같은 계산이 작업 3의 `chapterCount`에도 있다. `store-v2.js`는 `js/app/`의 모듈을 읽을 수 없어(동기화 층이 먼저 실린다) 두 벌이 된다. 도우미 위에 짝을 적는다.
- `cheered`는 `Number.isSafeInteger`인 0 이상의 값 가운데 큰 값, 둘 다 없으면 칸을 두지 않는다.
- `mergeDocs`는 끝에서 `mergeReading`이 값을 주면 `merged.reading`에 넣고, 맨 위 단계의 모르는 칸을 옮긴다(알려진 칸 목록은 위 시험과 같다).
- `fingerprint`는 `doc.reading`이 있을 때만 객체에 `reading`을 더한다. 그래야 읽기 기록이 없는 기기의 캐시된 지문이 업데이트 뒤에도 맞는다.

- [ ] **4단계: 시험과 타입 검사가 통과하는지 본다**

실행: `node --test tests/unit/store-v2.test.js && npm run typecheck`
기대: 모두 통과.

- [ ] **5단계: 커밋한다**

```bash
git add js/sync/store-v2.js js/types.d.ts tests/unit/store-v2.test.js
git commit -m "feat: 동기화 문서에 읽기 기록 칸과 병합 규칙 더하기"
```

### 작업 2: 상태 기계의 올리기 판단과 병합 뒤 축하 검사

**파일:**
- 수정: `js/sync/state-machine.js`(`addsToRemote`, `_applyMergedDoc`)
- 시험: `tests/unit/state-machine.test.js`(`tests/unit/harness.js`의 `loadMachine`)

**인터페이스:**
- 쓴다: 작업 1의 `V2.sameReading(merged, remote)`.
- 호출한다: `window.readingProgress?.cheerIfDue?.()`. 만드는 곳은 작업 8이다. 여기서는 있으면 호출하기만 한다.

- [ ] **1단계: 실패하는 시험을 쓴다**

파일 끝의 번호를 이어 쓴다(지금 마지막 번호를 확인한다). 진짜 `store-v2.js`를 쓰는 시험(`loadStoreV2`)의 방식을 따른다.

- `N. 드라이브 문서에 reading이 없고(옛 버전이 올린 문서) 이 기기에 있으면 → 병합 뒤 올린다`: 업로드가 한 번 일어나고, 올린 문서에 이 기기의 `reading`이 있다.
- `N+1. reading만 같고 다른 것도 같으면 → 올리지 않는다`.
- `N+2. 드라이브의 reading만 새로우면 → 「다른 기기에서 변경된 데이터를 불러왔습니다.」를 띄우지 않는다`: 스낵바 기록에 그 글이 없다. `lastRead`의 시각은 양쪽이 같다.
- `N+3. 병합 결과를 저장하면 readingProgress.cheerIfDue를 한 번 호출하고, 저장이 거절되면 호출하지 않는다`: `window.readingProgress = { cheerIfDue }` 가짜로 호출 수를 센다.

- [ ] **2단계: 시험이 실패하는지 본다**

실행: `node --test tests/unit/state-machine.test.js`
기대: 새 시험 넷 가운데 올리기와 `cheerIfDue` 시험이 실패한다(안내 시험은 이미 통과할 수 있다. 그것으로 지금 동작을 고정한다).

- [ ] **3단계: 구현한다**

- `addsToRemote`의 끝에 `|| !V2.sameReading(merged, remote)`를 더한다. 왜 필요한지(옛 버전이 칸을 뺀 문서) 주석을 단다.
- `hadRemoteChanges`는 고치지 않는다. 그 위 주석에 「읽기 기록은 판단에 넣지 않는다(ADR-069 §6)」를 한 줄 더한다.
- `_applyMergedDoc`에서 `redrawIfSyncedSettingsChanged` 다음에 `window.readingProgress?.cheerIfDue?.()`를 호출한다. 저장이 거절된 갈래는 그 전에 돌아가므로 호출하지 않는다.
- `js/types.d.ts`의 `Window`에 `readingProgress?: ReadingProgressFacade`를 더하고, 이 작업에서는 `ReadingProgressFacade = { cheerIfDue?: () => void }`로 둔다. 작업 3, 4, 8이 칸을 더한다.

- [ ] **4단계: 시험과 타입 검사가 통과하는지 본다**

실행: `node --test tests/unit/state-machine.test.js tests/unit/store-v2.test.js && npm run typecheck`
기대: 모두 통과.

- [ ] **5단계: 커밋한다**

```bash
git add js/sync/state-machine.js js/types.d.ts tests/unit/state-machine.test.js
git commit -m "feat: 읽기 기록이 드라이브와 다르면 올리고 병합 뒤 통독을 확인하기"
```

### 작업 3: 읽기 기록의 계산 모듈

**파일:**
- 만든다: `js/app/reading-progress.js`(조각 `// ── BEGIN READING_CALC ──` ~ `// ── END READING_CALC ──`)
- 수정: `docs/topics/bookmark.md`(「소유 코드:」에 `js/app/reading-progress.js`)
- 시험: `tests/unit/reading-progress.test.js`(만든다)

**인터페이스:**
- 만든다(모두 `export`, DOM 없음):
  - `chapterCount(reading: ReadingRecord, bookId: string, chapter: number): number`
  - `bookRounds(reading: ReadingRecord, book: BookEntry): number`. 1장부터 `chapter_count`장까지의 가장 작은 값.
  - `readThroughs(reading: ReadingRecord, books: ReadonlyArray<BookEntry>): number`. `division !== "liturgical"`인 책의 `bookRounds` 가운데 가장 작은 값, 책이 없으면 0.
  - `readingPlace(reading: ReadingRecord, book: BookEntry): { chapter: number; verse: number | null; rounds: number; started: boolean }`(설계 §4)
  - `readingHref(reading: ReadingRecord, book: BookEntry): string`. 절이 있으면 `/${id}/${chapter}?at=${verse}`, 없으면 `/${id}/${chapter}`. 기록이 없으면 `/${id}/1`.
  - `addChapterRead(reading: ReadingRecord, deviceId: string, bookId: string, chapter: number): void`. 이 기기의 값에 1을 더하고(배열이 짧으면 0으로 늘인다) `partial[bookId][chapter]`를 지운다. 빈 책 객체도 지운다.
  - `setPartial(reading: ReadingRecord, bookId: string, chapter: number, n: number, v: number): void`. `r`은 그때의 `chapterCount`.
- 만든다(`window.readingProgress`, 이 작업에서는 위 함수만): 작업 4, 8이 같은 객체에 더한다. 형식은 작업 2가 둔 `ReadingProgressFacade`에 더한다.

- [ ] **1단계: 실패하는 시험을 쓴다**

`verse-spec.test.js`처럼 `node:vm`에서 `READING_CALC` 조각을 실행해 함수를 꺼낸다. 책은 `{ id: "gen", name_ko: "창세기", chapter_count: 5, division: "old_testament" }` 같은 작은 가짜를 쓴다.

```js
test("장의 횟수는 모든 기기의 합이다", () => {
  assert.equal(chapterCount({ counts: { A: { gen: [1, 2] }, B: { gen: [0, 1] } } }, "gen", 2), 3);
});
test("책의 완독 횟수는 가장 적게 읽은 장의 횟수이고, 장 수보다 긴 배열은 보지 않는다", () => {
  // gen 5장: [2, 1, 1, 1, 1, 9] → 1. [2, 1, 1, 1] (5장 없음) → 0
});
test("통독 횟수는 전례 책을 뺀 책들의 완독 횟수 가운데 가장 작은 값이다", () => {
  // lps(division "liturgical")를 0으로 두어도 결과에 들지 않는다
});
test("읽던 위치는 이번 회차에 읽지 않은 가장 앞의 장이다", () => {
  // [1, 1, 0, 1, 0] → chapter 3, verse null, rounds 0, started true
  // [1, 1, 1, 1, 1] → chapter 1, rounds 1
});
test("읽던 위치의 절은 그 장의 멈춘 기록이 이번 회차의 것일 때만 쓴다", () => {
  // partial.gen["3"] = { r: 0, n: 4, v: 7 } → verse 7. r: 1이면 verse null
  // 다른 장(5장)의 멈춘 기록은 쓰지 않는다
});
test("기록이 없거나 어긋난 책은 1장이고 started가 false다", () => {
  // reading = {}, counts.A.gen = "x", counts.A.gen = [-1, 1.5] → chapter 1, started false
});
test("읽던 위치의 주소: 절이 있으면 at 쿼리, 없으면 장, 기록이 없으면 1장", () => {
  assert.equal(readingHref({}, gen), "/gen/1");
});
test("장을 읽으면 이 기기의 값에 1을 더하고 그 장의 멈춘 기록을 지운다", () => {
  // counts 없음 → { counts: { D: { gen: [0, 0, 1] } } }. partial.gen["3"]가 사라지고, partial.gen이 비면 그것도 사라진다
});
test("멈춘 기록의 r은 기록할 때의 장의 횟수다", () => { /* 장의 횟수 2 → r 2 */ });
```

- [ ] **2단계: 시험이 실패하는지 본다**

실행: `node --test tests/unit/reading-progress.test.js`
기대: 조각을 찾지 못해 실패한다.

- [ ] **3단계: 구현한다**

- 장의 값 읽기 규칙은 작업 1과 같다(`Number.isSafeInteger(x) && x >= 0`, 직접 가진 키만).
- 파일 머리에 모듈이 맡는 일과 ADR-069를 적는다. 다른 앱 모듈을 가져오지 않는다(작업 8의 대화상자 함수만 예외).
- 주제 문서의 소유 줄을 함께 고친다(`tests/unit/docs-wiki.test.js`가 본다). 오프라인 목록(`sw.js`)에는 이 모듈을 처음 가져오는 작업 4에서 넣는다. `tests/unit/sw.test.js`가 목록의 스크립트는 모두 어느 모듈이 가져와야 한다고 보기 때문이다.

- [ ] **4단계: 시험이 통과하는지 본다**

실행: `node --test tests/unit/reading-progress.test.js tests/unit/docs-wiki.test.js && npm run typecheck`
기대: 모두 통과.

- [ ] **5단계: 커밋한다**

```bash
git add js/app/reading-progress.js js/types.d.ts docs/topics/bookmark.md tests/unit/reading-progress.test.js
git commit -m "feat: 장의 횟수, 완독, 통독, 읽던 위치 계산 모듈"
```

### 작업 4: 장 읽기 재기

**파일:**
- 수정: `js/app/reading-progress.js`(조각 `READING_TIMING`과 그 밖의 DOM 추적기)
- 수정: `js/app/routing.js`(장 화면을 그린 뒤 시작, `route()` 첫머리에서 멈춤), `sw.js`(오프라인 목록에 `/js/app/reading-progress.js`)
- 시험: `tests/unit/reading-progress.test.js`, `tests/e2e/test_reading_progress.py`(만든다)

**인터페이스:**
- 만든다(조각 `READING_TIMING`, 순수 함수):
  - `isSeen(top: number, bottom: number, viewTop: number, viewBottom: number): boolean`. 높이의 절반 이상이 보이는 자리 안이거나, 보이는 자리 높이의 절반 이상을 덮으면 참. 높이가 0 이하면 거짓.
  - `addSeenTime(times: number[], seen: boolean[], elapsedMs: number): void`. `min(elapsedMs, 2000)`을 본 요소에 더한다. 음수는 0.
  - `readPrefix(times: number[], thresholdMs?: number): number`. 앞에서부터 이어서 `thresholdMs`(기본 15000) 이상인 요소의 수.
- 만든다(DOM, `window.readingProgress`에도 둔다):
  - `startReadingTracker(bookId: string, chapter: number): void`
  - `stopReadingTracker(): void`
  - `chapterHeard(bookId: string, chapter: number): boolean`. 지금 추적 중인 장과 같고 이 방문에서 아직 세지 않았으면 센다. 셌으면 참. 작업 5가 쓴다.
- 쓴다: 작업 1의 `syncStoreV2.loadReading`, `saveReading`, `getDeviceId`. 작업 3의 `chapterCount`, `addChapterRead`, `setPartial`. `window.driveSync?.scheduleUpload()`. `window.appHelpers.barBottom()`.

- [ ] **1단계: 실패하는 유닛 시험을 쓴다**

```js
test("보였다고 치는 요소: 절반 이상 보이거나 보이는 자리의 절반 이상을 덮는다", () => {
  assert.equal(isSeen(100, 140, 0, 800), true);
  assert.equal(isSeen(780, 840, 0, 800), false);   // 20px만 보인다
  assert.equal(isSeen(-500, 900, 0, 800), true);   // 화면보다 긴 절
  assert.equal(isSeen(0, 0, 0, 800), false);
});
test("한 번에 더하는 시간은 2초까지다", () => {
  const t = [0, 0]; addSeenTime(t, [true, false], 60000); assert.deepEqual(t, [2000, 0]);
});
test("앞에서부터 이어서 15초를 넘긴 요소만 센다", () => {
  assert.equal(readPrefix([15000, 16000, 3000, 20000]), 2);
});
```

- [ ] **2단계: 시험이 실패하는지 본다**

실행: `node --test tests/unit/reading-progress.test.js`
기대: 새 시험이 실패한다.

- [ ] **3단계: 순수 함수를 구현하고 유닛 시험을 통과시킨다**

실행: `node --test tests/unit/reading-progress.test.js`
기대: 통과.

- [ ] **4단계: 실패하는 e2e를 쓴다**

`tests/e2e/test_reading_progress.py`. `CLEAR_APP_STORAGE`로 시작하고, `page.clock.install()`을 `goto` 앞에 둔다. 횟수는 `page.evaluate("() => JSON.parse(localStorage.getItem('bible-bookmarks-v2')).reading")`로 읽는다.

- `test_짧은_장은_15초면_센다`: `/ps/117`을 열고 `page.clock.run_for(15_000)` 뒤 `ps`의 117번째 값이 1. 같은 시험에서 `/ps/117`을 새로 열고 14초면 1 그대로다.
- `test_긴_장을_한번에_내리면_세지_않는다`: `/gen/1`에서 1초마다 화면 높이만큼 내려 끝까지 간 뒤 15초 더 기다려도 `gen`의 첫 값이 0. 화면마다 15초씩 머물면 1.
- `test_반쯤_읽고_다시_열면_앞부분을_다시_재지_않는다`: 첫 화면만 16초 본 뒤 다른 장으로 갔다 오면 `partial.gen["1"].n`이 첫 화면의 요소 수이고, 다시 열어 나머지만 15초씩 보면 센다.
- `test_장을_떠나면_시간이_쌓이지_않는다`(리뷰에서 볼 것 3): `/ps/117`에서 10초 뒤 `/ps/1`로 가서 10초 더 지나도 117편과 1편 모두 0.
- `test_화면이_가려진_동안은_세지_않는다`(리뷰에서 볼 것 4): `document.visibilityState`를 `hidden`으로 바꾸고(`Object.defineProperty`와 `visibilitychange` 이벤트) 20초 지나도 0, 다시 보이게 하고 15초면 1.

- [ ] **5단계: e2e가 실패하는지 본다**

실행: `python3 scripts/serve.py 8080 &` 뒤 `pytest tests/e2e/test_reading_progress.py -v`(작업 폴더에서는 다른 포트, `docs/workflow.md` 「작업 중 함정」)
기대: 추적기가 없어 실패한다.

- [ ] **6단계: 추적기를 구현한다**

- 시작할 때 `#app .verse[data-vkey]`를 문서 차례로 모으고, 상자가 없는 요소(`getClientRects().length === 0`)는 뺀다. 그 장의 `partial`이 유효하면(`r`이 그 장의 횟수와 같으면) 앞의 `n`개의 시간을 15초로 둔다.
- `setInterval` 1초. `visibilityState`가 `visible`이 아니면 지난 시각만 지금으로 옮기고 재지 않는다. 지난 시각은 `performance.now()`로 잰다.
- 보이는 자리의 아래 끝은 `innerHeight`와, 보이는 `#tab-dock`, `#audio-bar` 가운데 화면 아래쪽 절반에 있는 것의 위쪽 끝 가운데 가장 작은 값이다.
- `readPrefix`가 늘면 0.5초 모아 `setPartial`로 저장하고 `scheduleUpload`한다. `v`는 마지막 요소의 `data-vref`를 `parseInt`한 값이고, 숫자가 아니면 저장하지 않는다.
- 모든 요소가 15초를 넘으면 `addChapterRead`로 저장하고, 추적을 멈추고, `cheerIfDue`가 있으면 호출한다(작업 8).
- `routing.js`: 장 갈래에서 `startScrollTracking` 다음에 `book.division !== "liturgical"`일 때 `startReadingTracker(bookId, chapter)`. `route()`의 `_scrollTrackCleanup()` 옆에서 `stopReadingTracker()`. 머리말 갈래는 시작하지 않는다.
- `routing.js`는 `reading-progress.js`를 ESM으로 가져오고, `sw.js`의 오프라인 목록에 그 모듈을 넣는다(`tests/unit/sw.test.js`).

- [ ] **7단계: 유닛, e2e, 타입 검사가 통과하는지 본다**

실행: `node --test tests/unit/*.test.js && npm run typecheck && pytest tests/e2e/test_reading_progress.py -v`
기대: 모두 통과.

- [ ] **8단계: 커밋한다**

```bash
git add js/app/reading-progress.js js/app/routing.js sw.js tests/unit/reading-progress.test.js tests/e2e/test_reading_progress.py
git commit -m "feat: 장 화면에서 절 요소마다 보인 시간을 재어 읽은 장 세기"
```

### 작업 5: 오디오의 들은 구간

**파일:**
- 수정: `js/app/reading-progress.js`(조각 `AUDIO_HEARD`)
- 수정: `js/app/storage.js`(`loadAudioHeard`, `saveAudioHeard`), `js/app/audio-player.js`
- 수정: `tests/e2e/conftest.py`(`CLEAR_APP_STORAGE`에 `bible-audio-heard`, `bible-reading-folder-expanded`)
- 시험: `tests/unit/reading-progress.test.js`, `tests/unit/audio-player.test.js`(필요하면)

**인터페이스:**
- 만든다(조각 `AUDIO_HEARD`, 순수 함수):
  - `type HeardStore = Record<string, { d: number; r: Array<[number, number]> }>`(`js/types.d.ts`)
  - `unionRanges(a: Array<[number, number]>, b: Array<[number, number]>): Array<[number, number]>`. 정렬하고 겹치거나 맞닿은 구간을 합친다.
  - `recordHeard(store: HeardStore, key: string, duration: number, ranges: Array<[number, number]>): HeardStore`. 저장된 `d`와 `duration`이 0.5초 넘게 다르면 버리고 새로 시작한다. 그 키를 맨 뒤로 옮기고, 50개를 넘으면 앞에서부터 지운다.
  - `heardEnough(entry: { d: number; r: Array<[number, number]> } | undefined): boolean`. 합친 길이가 `d`의 90% 이상.
- 만든다(`js/app/storage.js`): `loadAudioHeard(): HeardStore`(어긋난 값은 `{}`), `saveAudioHeard(store: HeardStore): void`(거절은 조용히 넘긴다).
- 쓴다: 작업 4의 `chapterHeard(bookId, chapter)`.

- [ ] **1단계: 실패하는 유닛 시험을 쓴다**

```js
test("들은 구간: 나눠 들은 구간과 겹친 구간을 합친다", () => {
  assert.deepEqual(unionRanges([[0, 120]], [[118, 300], [400, 500]]), [[0, 300], [400, 500]]);
});
test("들은 구간: 건너뛴 구간은 들은 것이 아니므로 90%에 모자란다", () => {
  assert.equal(heardEnough({ d: 300, r: [[0, 100], [200, 300]] }), false);
  assert.equal(heardEnough({ d: 300, r: [[0, 270]] }), true);
});
test("들은 구간: 오디오 길이가 바뀐 장은 모은 구간을 버린다", () => { /* d 300 → 312.5 */ });
test("들은 구간: 끝까지 듣지 않은 장은 최근 50장까지만 둔다", () => { /* 51번째를 넣으면 가장 오래된 키가 사라진다 */ });
```

- [ ] **2단계: 시험이 실패하는지 본다**

실행: `node --test tests/unit/reading-progress.test.js`
기대: 새 시험이 실패한다.

- [ ] **3단계: 구현한다**

- `audio-player.js`에 `_flushHeard()`를 둔다. 지금 플레이어의 책과 장(모듈 변수로 둔다), `audio.duration`이 유한한 값일 때 `audio.played`의 구간을 읽어 `recordHeard`로 저장한다.
- 호출하는 곳: `pause`, `ended`, `_teardownAudio`(장을 떠날 때. `currentAudio`를 비우기 전), 모듈을 실을 때 한 번 다는 `pagehide`와 `visibilitychange`(가려질 때).
- `ended`에서는 저장한 뒤 그 장의 항목이 `heardEnough`이면 `window.readingProgress?.chapterHeard(bookId, chapter)`를 호출하고, 결과와 상관없이 그 장의 항목을 지운다(설계 §5 「오디오」).
- 장을 화면으로 세었을 때(작업 4의 「다 읽음」)도 그 장의 들은 구간을 지운다. 작업 4의 저장 함수에서 `loadAudioHeard`, `saveAudioHeard`로 지운다.

- [ ] **4단계: 시험이 통과하는지 본다**

실행: `node --test tests/unit/*.test.js && npm run typecheck && pytest tests/e2e/test_audio.py tests/e2e/test_audio_controls.py -v`
기대: 모두 통과(오디오 e2e는 플레이어가 그대로인지 본다).

- [ ] **5단계: 커밋한다**

```bash
git add js/app/reading-progress.js js/app/storage.js js/app/audio-player.js js/types.d.ts tests/unit/reading-progress.test.js tests/e2e/conftest.py
git commit -m "feat: 오디오의 들은 구간을 모아 끝까지 들은 장 세기"
```

### 작업 6: 성서 목록의 링크와 `?at=`

**파일:**
- 수정: `js/app/views.js`(`bookListHref`, `buildBookListItem`과 그 호출), `js/app/routing.js`(`parsePath`의 `at`, 장 갈래의 `resumeVerse`, `drawnSettings`와 `redrawIfSyncedSettingsChanged`)
- 수정: `js/types.d.ts`(`Route`의 장 형식에 `at: number | null`)
- 시험: `tests/unit/routing.test.js`, `tests/e2e/test_reading_progress.py`

**인터페이스:**
- 쓴다: 작업 3의 `readingHref(reading, book)`, 작업 1의 `syncStoreV2.loadReading()`.
- 바꾼다: `bookListHref(b: BookEntry, reading: ReadingRecord): string`(마지막에 읽은 곳 인자를 뺀다), `buildBookListItem(b, reading)`.

- [ ] **1단계: 실패하는 시험을 쓴다**

`routing.test.js`(`PARSE_PATH` 조각):

```js
test("parsePath: ?at=9는 at 9이고 resume은 거짓이다", () => { /* /gen/4?at=9 → at 9, resume false, highlightVerse null */ });
test("parsePath: ?at=0, ?at=abc, ?at=1.5는 at null이다", () => {});
```

e2e(`test_reading_progress.py`):

- `test_성서_목록은_기록이_없으면_1장_있으면_읽던_자리로_간다`: 저장소에 `gen`의 `[1, 1, 0]`과 `partial.gen["3"] = { r: 0, n: 4, v: 7 }`을 넣고(`bible-bookmarks-v2` 문서), 성서 목록에서 창세기 링크의 `href`가 `/gen/3?at=7`이고, 누르면 7절이 상단 바 바로 아래에 있고 강조되지 않는다. 출애굽기 링크는 `/exod/1`이다.
- `test_없는_절의_at은_장의_처음을_보인다`(리뷰에서 볼 것 2): `/gen/3?at=999`가 오류 화면 없이 3장을 맨 위에서 보인다.

- [ ] **2단계: 시험이 실패하는지 본다**

실행: `node --test tests/unit/routing.test.js && pytest tests/e2e/test_reading_progress.py -v -k "목록 or at"`
기대: 실패한다.

- [ ] **3단계: 구현한다**

- `parsePath` 장 갈래에 `at`: `query.get("at")`이 `/^\d+$/`이고 1 이상의 안전한 정수면 그 값, 아니면 `null`.
- 장 갈래의 `resumeVerse`는 `parsed.at`이 있으면 그것, 없으면 지금 규칙이다.
- `bookListHref`는 `readingHref(reading, b)`를 돌려준다. 그 위 주석의 「읽던 책만은 읽던 장으로」를 ADR-069 §4로 바꿔 쓴다. 목록을 그리는 곳은 `loadReadingPosition()` 대신 `window.syncStoreV2?.loadReading() ?? {}`을 넘긴다.
- `drawnSettings`에 `reading: JSON.stringify(window.syncStoreV2?.loadReading() ?? {})`를 더하고, 성서 목록이 있는 화면의 조건에 `|| 그 값이 바뀜`을 더한다.

- [ ] **4단계: 시험이 통과하는지 본다**

실행: `node --test tests/unit/*.test.js && npm run typecheck && pytest tests/e2e/test_reading_progress.py tests/e2e/test_navigation.py -v`
기대: 모두 통과. `test_navigation.py`에 「읽던 책은 읽던 장으로」를 고정한 시험이 있으면 ADR-069 §4에 맞게 고친다.

- [ ] **5단계: 커밋한다**

```bash
git add js/app/views.js js/app/routing.js js/types.d.ts tests/unit/routing.test.js tests/e2e/test_reading_progress.py tests/e2e/test_navigation.py
git commit -m "feat: 성서 목록에서 책마다 읽던 장과 절로 가기"
```

### 작업 7: 「읽던 위치」 폴더

**파일:**
- 수정: `js/app/bookmark-tree.js`(`renderBookmarkTree`, 새 행 함수 둘), `js/app/storage.js`(`loadReadingFolderExpanded`, `saveReadingFolderExpanded`), `css/style.css`
- 시험: `tests/e2e/test_reading_progress.py`

**인터페이스:**
- 쓴다: 작업 3의 `readingPlace`, `readingHref`, `bookRounds`. `window.getBooksCache()`. 작업 1의 `syncStoreV2.loadReading()`.
- 만든다(`bookmark-tree.js` 비공개): `_buildReadingFolder(books: ReadonlyArray<BookEntry>, reading: ReadingRecord): HTMLLIElement | null`(읽기 시작한 책이 없거나 책 목록이 없으면 `null`), `_buildReadingBookmark(book: BookEntry, reading: ReadingRecord): HTMLLIElement`.
- 만든다(`storage.js`): `loadReadingFolderExpanded(): boolean`(기본 거짓), `saveReadingFolderExpanded(open: boolean): void`. 키는 `bible-reading-folder-expanded`.

- [ ] **1단계: 실패하는 e2e를 쓴다**

저장된 북마크 두 개(폴더 하나 포함)와 `gen`, `ps`의 기록을 넣고 시작한다.

- `test_읽던_위치_폴더는_정렬과_상관없이_맨_끝에_있다`: 정렬 다섯 가지(`test_bookmark_sort.py`가 쓰는 방법으로 바꾼다)마다 드로어와 전체 화면 목록의 마지막 최상위 항목이 이름 `읽던 위치`인 폴더다. 저장된 북마크가 없을 때는 빈 목록 안내 아래에 있다.
- `test_읽던_위치_폴더는_성서_차례로_책을_보이고_완독_배지를_단다`: 펼치면 창세기, 시편 차례이고, 창세기 행의 글이 `창세기`와 `3:7`, 모든 장을 한 번 읽은 책의 링크 이름에 `완독 1회`가 들고 배지 `✓`가 `aria-hidden`이다.
- `test_읽던_위치_폴더는_고치거나_지우거나_옮길_수_없다`: 폴더와 북마크 행에 수정과 삭제 단추, 끌기 핸들, 선택 원이 없고 `data-id`가 없다. 모바일 화면에서 행을 밀어도 버튼이 나오지 않는다. 저장된 북마크를 이 폴더 위로 끌어 놓아도 저장된 목록이 그대로다. 북마크 저장 대화상자의 저장 위치 목록과 옮기기 선택기에 `읽던 위치`가 없고, 내보내기 파일에도 없다.
- `test_선택_모드에서_읽던_위치_행은_아무것도_하지_않는다`(리뷰에서 볼 것 5): 선택 모드에서 그 행을 눌러도 주소가 그대로이고 선택 수가 늘지 않으며, 전체 선택의 수에 들지 않는다.
- `test_읽던_위치_폴더의_펼침은_기기에_남는다`: 펼치고 다시 그려도 펼쳐져 있고, `bible-bookmarks-v2` 문서에 그 폴더가 없다.

- [ ] **2단계: 시험이 실패하는지 본다**

실행: `pytest tests/e2e/test_reading_progress.py -v -k 읽던_위치`
기대: 폴더가 없어 실패한다.

- [ ] **3단계: 구현한다**

- `renderBookmarkTree`: 저장된 목록이 비었을 때 일찍 돌아가는 곳을 고쳐, 빈 목록 안내나 저장된 항목 다음에 `_buildReadingFolder`의 결과를 붙인다. 드로어의 방향 키가 쓰는 `tabIndex` 설정은 붙인 뒤에 한다.
- 폴더 행: `bm-folder bm-reading-folder` 클래스, `role="treeitem"`, `aria-expanded`. 지금 화면이 그 안의 북마크 주소면 펼친다. 누르면 펼치고 접고 `saveReadingFolderExpanded`로 남긴다. 선택 모드(`_bmSelectMode`)에서는 아무것도 하지 않는다. `_setupDragHandle`을 잇지 않는다.
- 북마크 행: `bm-bookmark bm-reading-bookmark`, 링크는 `.bm-bookmark-link`(키보드 Enter가 이것을 누른다). 위치 글은 절이 있으면 `${chapter}:${verse}`, 없으면 `${chapter}${chUnit(book.id)}`. 링크 이름은 `${name_ko} ${위치 글}`에, 완독 횟수가 있으면 `, 완독 ${N}회`. 지금 화면의 경로가 `readingHref`의 경로(쿼리 앞)와 같으면 `bm-active`.
- CSS: 배지(`DESIGN.md`의 색과 간격을 따른다), `body.bm-select-active .bm-reading-folder { opacity: … }`. 대비는 AA를 지킨다.

- [ ] **4단계: 시험이 통과하는지 본다**

실행: `node --test tests/unit/*.test.js && npm run typecheck && pytest tests/e2e/test_reading_progress.py tests/e2e/test_bookmark_sort.py tests/e2e/test_bookmark_select_delete.py tests/e2e/test_bookmark_dnd.py tests/e2e/test_a11y_keyboard.py -v`
기대: 모두 통과.

- [ ] **5단계: 커밋한다**

```bash
git add js/app/bookmark-tree.js js/app/storage.js css/style.css tests/e2e/test_reading_progress.py
git commit -m "feat: 북마크 목록 끝의 고칠 수 없는 「읽던 위치」 폴더"
```

### 작업 8: 통독 축하

**파일:**
- 수정: `js/app/bookmark-modals.js`(`openNoticeModal`), `js/app/reading-progress.js`(`cheerIfDue`)
- 시험: `tests/unit/reading-progress.test.js`, `tests/e2e/test_reading_progress.py`

**인터페이스:**
- 만든다: `openNoticeModal({ title, message, label = "확인" }: { title: string; message: string; label?: string }): void`. 확인 대화상자의 요소를 쓰되 취소 단추를 숨기고, 첫 초점을 확인 단추에 둔다. 닫힐 때 취소 단추를 되돌린다. 확인 단추에 위험 표시가 있으면 이 대화상자에서는 뺀다.
- 만든다(`window.readingProgress`): `cheerIfDue(): void`. 책 목록이 없으면 아무것도 하지 않는다. `readThroughs`가 `cheered`보다 크면 `cheered`를 그 값으로 저장하고, 저장이 `"saved"`일 때만 대화상자를 연다.
- 만든다(조각 `READING_CALC`): `cheerMessage(n: number): string`. 1이면 `성서 73권을 모두 읽었습니다.`, 2 이상이면 `성서 73권을 모두 ${n}번 읽었습니다.`

- [ ] **1단계: 실패하는 시험을 쓴다**

```js
test("축하 문구: 첫 통독과 두 번째부터", () => {
  assert.equal(cheerMessage(1), "성서 73권을 모두 읽었습니다.");
  assert.equal(cheerMessage(2), "성서 73권을 모두 2번 읽었습니다.");
});
```

e2e: `test_마지막_장을_읽으면_축하가_한_번_뜬다`. `data/books.json`을 파이썬으로 읽어 73권의 모든 장을 1로, 시편 117편만 0으로 둔 기록을 넣는다. `/ps/117`에서 15초 뒤 `alertdialog` 제목이 `통독을 축하합니다`, 본문이 `성서 73권을 모두 읽었습니다.`, 단추가 `확인` 하나이고 초점이 거기 있다. 닫고 다시 열고 15초 지나도 뜨지 않으며 `reading.cheered`가 1이다.

- [ ] **2단계: 시험이 실패하는지 본다**

실행: `node --test tests/unit/reading-progress.test.js && pytest tests/e2e/test_reading_progress.py -v -k 축하`
기대: 실패한다.

- [ ] **3단계: 구현한다**

- `reading-progress.js`가 `bookmark-modals.js`의 `openNoticeModal`을 가져온다. 이 가져오기가 순환을 만들지 않는지 `tests/unit/sw.test.js`의 그래프 검사로 확인한다.
- 대화상자는 지금은 이 단순한 모양이다. 꾸미는 일은 나중에 한다(설계 §6 「통독 축하」).

- [ ] **4단계: 시험이 통과하는지 본다**

실행: `node --test tests/unit/*.test.js && npm run typecheck && pytest tests/e2e/test_reading_progress.py tests/e2e/test_bookmark.py -v`
기대: 모두 통과(확인 대화상자를 쓰는 북마크 삭제가 그대로인지 함께 본다).

- [ ] **5단계: 커밋한다**

```bash
git add js/app/bookmark-modals.js js/app/reading-progress.js tests/unit/reading-progress.test.js tests/e2e/test_reading_progress.py
git commit -m "feat: 통독 횟수가 오르면 축하 대화상자를 한 번 띄우기"
```

### 작업 9: 문서와 마무리

**파일:**
- 수정: `docs/architecture.md`(부록 A에 ADR-069, 모듈 표에 `reading-progress.js`, 영속 데이터 표에 `reading` 칸, `bible-audio-heard`, `bible-reading-folder-expanded`)
- 수정: `docs/decisions/024-*.md` §1(「읽던 책만은 읽던 장으로」 첫머리에 「ADR-069 §4가 대체했다」), `docs/decisions/011-*.md`(동기화 문서의 `reading` 칸, 모르는 칸 보존)
- 수정: `docs/topics/bookmark.md`, `docs/topics/sync.md`, `docs/topics/routing.md`, `docs/topics/audio.md`의 「지금 동작」, 「결정」, 「남은 일」
- 수정: `docs/decisions/069-reading-progress.md`의 상태, `docs/changes/2026-12-04-reading-progress.md`

- [ ] **1단계: 문서를 고친다**

- 주제 문서의 「남은 일」에 둘을 적는다. 축하 대화상자를 꾸미는 일(사용자 결정 2026-12-04), 화면을 잠그고 들은 장이 세어지는지 실제 아이폰에서 확인하는 일.
- ADR-069 상태: 「승인됨 — 구현 완료(날짜)」. 실제 기기 확인이 남았으면 그것을 상태 줄에 함께 적는다.
- 원장에 구현의 확정 사항(작업 중 정한 것: 쿼리 이름 `at`, 폴더의 기본 접힘, 배지 모양, 모듈의 소유 주제)과 검증 결과를 더한다.
- 설계 문서는 그대로 두고, 머지한 뒤 「지금 동작」에 옮겨졌는지 보고 `docs/archive/design/`으로 옮긴다(이 계획 문서도 함께).

- [ ] **2단계: 전체 검사를 실행한다**

실행: `node --test tests/unit/*.test.js && npm run typecheck && pytest tests/e2e/test_reading_progress.py tests/e2e/test_bookmark*.py tests/e2e/test_navigation.py tests/e2e/test_audio*.py tests/e2e/test_drive_sync.py -v`
기대: 모두 통과. 결과를 원장 「검증」에 적는다.

- [ ] **3단계: 커밋하고 올린다**

```bash
git add docs/
git commit -m "docs: 읽기 기록 구현을 주제 문서와 ADR에 반영"
git push -u origin claude/korean-text-spacing-fix-yl56ux
```

PR #809의 본문을 원장으로 다시 만든다(`bash scripts/pr_body.sh docs/changes/2026-12-04-reading-progress.md`에 서명 줄을 붙여 `gh api -X PATCH …/pulls/809 -F body=@파일`).
