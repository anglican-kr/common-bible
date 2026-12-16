# 드라이브 동기화 재설계 구현 계획: 결정 기록과 0단계

> **에이전트 작업자에게:** 필수 하위 스킬은 superpowers:subagent-driven-development(권장) 또는 superpowers:executing-plans다. 작업마다 단계를 체크 상자(`- [ ]`)로 따라간다.

**목표:** 재설계의 결정을 ADR로 옮기고 0단계를 구현한다. 0단계는 읽는 동안 스크롤이 멈출 때마다 하던 동기화를 정한 네 때로 줄이고, 「다른 기기에서 변경된 데이터를 불러왔습니다.」 알림을 없애고, 설정의 백업 및 동기화 설명에 실시간 동기화가 아니라고 적는다.

**구조:** 동기화의 구조(드라이브의 `sync.json` 하나)와 저장 키는 그대로 두고, 동기화를 요청하는 자리만 바꾼다. 읽던 위치와 읽기 기록을 저장하는 함수는 더 이상 동기화를 요청하지 않는다. 라우터(`routing.js route`)는 장이나 머리말 화면을 떠날 때, 장 화면의 스크롤 추적(`startScrollTracking`)은 화면 맨 아래에 이르렀을 때 동기화를 요청한다(`driveSync.scheduleUpload`). 앱을 열 때(`drive-sync.js initDriveSync`)와 앱으로 돌아올 때(`app.js`의 `visibilitychange`에서 호출하는 `pollSync`)의 동기화는 지금 있는 것을 쓴다. 알림은 병합 결과를 저장하는 함수(`state-machine.js _applyMergedDoc`)에서 성공 알림만 뺀다.

**기술:** 프레임워크 없는 ES 모듈과 JSDoc 타입 검사(`npm run typecheck`), 유닛은 `node --test`(표시한 구간을 잘라 vm에서 실행), e2e는 Playwright(Python, `pytest`, 가짜 드라이브 `FakeDrive`).

**설계:** `docs/design/drive-sync-redesign.md`(「동기화하는 때와 알림」, 「구현 단계」의 0), `docs/topics/sync.md` 「남은 일」. 결정은 작업 1이 쓰는 ADR에 있다. 실행하는 사람은 설계와 이 계획을 함께 읽는다.

## 이 계획이 다루는 것

- 결정 기록(작업 1)과 0단계(작업 2-6)를 다룬다. 0단계는 PR 하나다.
- 1-5단계는 단계마다 계획을 따로 쓴다(설계 「구현 단계」: 단계마다 PR 하나). 1단계의 계획은 0단계가 바꾼 코드 위에서, 2단계의 계획은 「구현 전에 확인할 것」을 실제 드라이브에서 본 결과 위에서 써야 함수와 값을 정할 수 있기 때문이다. 단계마다 먼저 할 일과 닫은 PR #919에서 가져다 쓸 것은 아래 「다음 단계」에 적었다.
- 사용자는 이 재구현의 진행과 커밋, push, PR을 Claude에게 맡겼다(2026-12-13). 사용자가 정할 것은 묻지 않고 `docs/pending-decisions.md`에 선택지와 권고를 적고, 권고대로 진행한다. 머지는 사용자에게 묻는다.

## 전체 제약

- **시작 조건:** 이 계획과 0단계는 설계 PR #928의 마지막 커밋(`fcabeea6`) 위의 브랜치 `feat/sync-timing`(작업 폴더 `~/projects/worktrees/sync-timing`)에서 한다. PR을 열 때 #928이 머지되었으면 push하기 전에 `git rebase --onto origin/dev fcabeea6 feat/sync-timing`으로 dev 위로 옮기고 dev로 연다. 머지되지 않았으면 그 브랜치를 그대로 push하고 #928의 브랜치를 대상으로 연다. #928이 머지되어 GitHub가 PR의 대상을 dev로 바꾸면 `origin/dev`를 합치는 커밋을 더해 PR의 변경에서 #928의 파일을 뺀다. push한 커밋은 rebase하지 않는다.
- 0단계는 동기화를 요청하는 때와 알림, 설정의 설명만 바꾼다. 동기화 문서의 형식, 저장 키, 드라이브 파일, 병합 규칙은 바꾸지 않는다.
- 북마크와 설정을 고칠 때의 동기화는 지금처럼 300ms 뒤에 한다(설계 「동기화하는 때와 알림」). `storage.js`의 설정 저장 함수 14개와 `saveBookmarks`가 호출하는 `scheduleUpload()`는 그대로 둔다.
- 다른 기기의 변경을 받았을 때 설정을 적용하는 일(`applyFontSize` 등)과 열린 화면을 다시 그리는 일(`redrawIfSyncedSettingsChanged`, ADR-041 §8)은 그대로다. 성공 알림만 없앤다.
- 오류 알림은 그대로 둔다: 「저장 공간이 부족합니다. 불필요한 북마크를 지워야 동기화할 수 있습니다.」, 「다른 기기에서 변경된 데이터를 불러오지 못했습니다.」, 로그인과 연결 해제의 알림.
- 화면의 글에는 낫표를 쓰지 않는다(`tests/unit/screen-text.test.js`).
- 문서는 `docs/writing.md`의 「용어」와 문체 규칙을 따른다. 기술 문서는 문어체로 쓰고, 영어를 옮긴 이름을 짓지 않는다. 고친 문서마다 `python3 tools/prose/prose.py lint --detail <파일>`을 실행하고, 판단 항목(verb?, term?)도 자기가 쓴 줄은 모두 본다. ADR 본문에는 결정의 날짜와 출처(「사용자 결정」 등)를 적지 않는다(`docs/writing.md` 「ADR의 틀」). 출처는 원장에 적는다.
- 커밋 제목은 `타입: 한국어 문구`(CLAUDE.md 「커밋 메시지 규칙」)이고, 끝의 Co-Authored-By 줄은 그 세션의 지시를 따른다.
- 작업마다 `npm run typecheck`와 `node --test tests/unit/*.test.js`를 실행한다. e2e는 그 작업의 새 시험만 `-k`로 실행하고, PR을 열기 전에 바꾼 e2e 파일(`test_drive_sync.py`, `test_settings.py`)을 한 번씩 실행한다. 실행하기 전에 걸리는 시간을 사용자에게 알린다. 작업 폴더에서는 `docs/workflow.md` 「작업 중 함정」의 「e2e 서버」와 「e2e 사본」대로 포트 8091을 쓴다.

## 해석과 판단

설계와 사용자 결정이 정하지 않은 것을 이렇게 정했다. 1, 2, 5와 설정 설명의 문구는 권고대로 구현한 뒤 사용자가 확인했다(2026-12-14). 2에는 사용자가 「오디오로 장을 끝까지 들어 그 장을 셀 때는 바로 동기화한다」를 더했다. dev 실제 기기 확인(2026-12-14)에서 화면으로 끝까지 읽은 장의 횟수가 맨 아래 동기화에 실리지 않아, 화면으로 센 장도 센 뒤 바로 동기화하도록 고쳤다(ADR-079 §1).

1. **「읽던 화면에서 다른 화면으로 옮길 때」는 장 화면이나 머리말 화면에서 그 둘이 아닌 화면으로 옮길 때다**(Claude 해석). 장에서 다른 장으로, 장에서 머리말로 옮기는 것은 넣지 않는다. 다음 장으로 넘어가기 전에는 대개 맨 아래까지 읽어 그때 동기화하므로, 장을 옮길 때마다 동기화하면 맨 아래 동기화와 거의 겹친다. 같은 주소를 다시 그리는 일(받은 설정으로 다시 그리기)과 시트, 팝오버를 여는 일은 화면을 옮기는 것이 아니다.
2. **읽기 기록(멈춘 곳, 장 횟수, 축하한 통독 횟수)도 읽던 위치와 같은 때에 동기화한다**(Claude 판단). 지금은 멈춘 곳을 저장할 때마다 동기화를 요청한다(`reading-progress.js flushPartial`, 읽는 줄이 나아간 뒤 0.5초). 그래서 읽는 동안 스크롤이 멈출 때와 비슷하게 자주 동기화한다. 이것을 그대로 두면 0단계의 목적을 이루지 못한다. 설계도 읽은 때의 기록은 이 동기화를 따른다고 적었다. 그 뒤 장 횟수는 센 뒤, 축하한 통독 횟수는 올린 뒤 바로 동기화하도록 고쳤다(ADR-079 §1).
3. **맨 아래 동기화는 장을 한 번 열 때 한 번이다.** 맨 아래에 이른 뒤 올렸다가 다시 내려와도 다시 하지 않는다. 화면 하나에 다 보이는 짧은 장은 스크롤하지 않으므로 맨 아래 동기화가 없다. 그 장의 위치는 다른 화면으로 옮기거나 앱으로 돌아올 때 올라간다.
4. **맨 아래의 판단:** 스크롤이 0.5초 멈췄을 때(읽던 위치를 저장하는 자리) `scrollY + innerHeight`가 `documentElement.scrollHeight - 8` 이상이면 맨 아래다. 8px은 iOS의 소수점 스크롤 값을 넘기 위한 여유다.
5. **ADR을 셋으로 나눈다**(Claude 권고). 지시는 「새 ADR」이었지만 `docs/writing.md` 「ADR의 틀」은 한 ADR에 결정 하나를 두고, 서로 다른 결정이 섞이면 나누라고 한다. 재설계에는 따로 설 수 있는 결정이 셋 있다: 동기화하는 때와 알림(0단계), 계정마다 나누기(1단계), 기기별 파일(2-5단계). 이 계획은 셋을 「동기화하는 때 ADR」, 「계정 ADR」, 「기기별 파일 ADR」이라 부른다. 사용자가 하나로 정하면 세 파일을 한 파일의 세 절로 합친다.
6. **동기화 기록에 요청한 까닭을 남긴다.** `scheduleUpload(reason?: string)`가 까닭을 받아 `LOCAL_CHANGE` 기록에 적는다. 화면을 떠날 때는 `"leave-reading"`, 맨 아래는 `"reading-bottom"`이고, 북마크와 설정은 인자 없이 호출해 `"edit"`로 적는다. 디버그 모드의 「보내기」로 받은 기록에서 어느 때의 동기화인지 구별하려는 것이다.

## 검토할 곳

시험이 직접 다루지 않던 경우 가운데 사용자가 겪기 쉬운 다섯이다. 각 줄의 시험은 맡은 작업에 더했다.

1. 장을 읽는 동안 저장한 읽기 기록(장 횟수, 멈춘 곳)은 이제 저장할 때 올라가지 않는다. 다른 화면으로 옮기면 그때의 동기화가 읽기 기록까지 올려야 한다(작업 3의 `test_leaving_reading_uploads_the_reading_record`).
2. 맨 아래에 이른 뒤 올렸다가 다시 내려와도 동기화는 한 번이다(작업 3의 `test_reaching_the_bottom_syncs_once_per_visit`).
3. 연결하지 않은 기기에서 장을 맨 아래까지 읽고 다른 화면으로 옮겨도 드라이브 요청이 없고 오류가 없다(작업 3의 `test_signed_out_reading_sends_nothing`).
4. 받은 설정으로 같은 주소의 화면을 다시 그리는 일은 화면을 떠나는 것이 아니다. 다시 그릴 때마다 동기화하면 요청이 늘어난다(작업 2의 `leavesReading` 유닛에서 `("chapter", "chapter")`가 거짓).
5. 알림을 없앤 뒤에도 다른 기기에서 바꾼 설정은 적용되고, 저장 공간이 찬 안내와 「불러오지 못했습니다」는 그대로 뜬다(작업 4의 유닛 75c, 75a와 새 88).

---

### 작업 1: 결정을 ADR 셋으로 옮긴다

**파일:**
- 만들기: `docs/decisions/<N>-sync-timing.md`(동기화하는 때 ADR), `docs/decisions/<N+1>-account-scoped-data.md`(계정 ADR), `docs/decisions/<N+2>-per-device-sync-files.md`(기기별 파일 ADR)
- 고치기: `docs/decisions/011-bookmark-sync.md`, `docs/decisions/041-settings-structure-and-lectionary-preferences.md`(§8), `docs/decisions/069-reading-progress.md`(§6), `docs/decisions/078-verse-reading-progress.md`(상태, 관련, §4), `docs/design/drive-sync-redesign.md`, `docs/topics/sync.md` 「결정」, `docs/architecture.md` 부록 A

**인터페이스:**
- 내는 것: ADR 세 번호와 절 번호. 뒤 작업의 주석과 문서는 「ADR-N §1」처럼 이 번호를 가리킨다.

- [ ] **단계 1: 번호를 정한다.** `git fetch origin`, `git ls-tree --name-only origin/dev docs/decisions/ | tail -3`, 열린 PR이 더한 ADR(`gh pr list --state open --json number,files`)을 본다. 이 브랜치의 마지막 번호(078)와 그것들 다음부터 셋을 쓴다.
- [ ] **단계 2: ADR 셋을 쓴다.** 틀은 `docs/writing.md` 「ADR의 틀」(요약, 배경, 결정, 검토한 대안)이다. 본문은 설계의 해당 절을 규칙 한두 문장과 까닭 한 문장으로 줄인다. 저장 키, 함수 이름, 크기 같은 구현 세부는 설계와 주제 문서에 두고 ADR에서는 그 항목을 가리킨다.

  | ADR과 절 | 설계의 출처 |
  | --- | --- |
  | 동기화하는 때 §1 동기화하는 때 | 「동기화하는 때와 알림」의 첫째, 둘째 줄과 이 계획의 「해석과 판단」 1-3 |
  | 동기화하는 때 §2 알림 | 「동기화하는 때와 알림」의 셋째, 넷째 줄 |
  | 동기화하는 때 §3 설정의 설명 | `topics/sync.md` 「남은 일」의 설정 설명 줄. 문구는 주제 문서에 적는다 |
  | 계정 §1 나누는 것과 계정의 구별 | 「정한 것」의 계정 항목, 「기기 안의 저장」의 원칙 |
  | 계정 §2 처음 로그인과 업데이트 뒤 첫 로그인 | 「계정 바꾸기」 1, 2 |
  | 계정 §3 계정 바꾸기와 로그아웃 | 「계정 바꾸기」 3-5, 「정한 것」의 세 동작 |
  | 기기별 파일 §1 파일 구성 | 「방식」의 채택 안, 「드라이브의 파일」, 「정한 것」의 `dev-` 항목 |
  | 기기별 파일 §2 바뀐 파일 찾기 | 「방식」의 목록과 체크섬, 시각으로 찾지 않기, 「정한 것」의 드라이브 API v2 항목 |
  | 기기별 파일 §3 병합과 올리기 | 「방식」의 차례와 상관없는 병합, 고친 것이 있을 때만 올리기, 「병합」, 「정한 것」의 폴더 항목 |
  | 기기별 파일 §4 옛 버전과 `sync.json` | 「옛 버전」 |
  | 기기별 파일 §5 복원한 기기 | 「정한 것」의 복원 항목, 「복원한 기기」 |
  | 기기별 파일 §6 연결 해제와 「파일도 삭제」 | 「연결 해제와 파일도 삭제」 |
  | 기기별 파일 §7 오래 동기화하지 않은 기기의 정리 | 「정한 것」의 90일 항목 |
  | 기기별 파일 §8 앞 버전으로 되돌리기 | 「앞 버전으로 되돌린 뒤」, 「기기 안의 저장」의 첫 원칙 |
  | 기기별 파일 §9 단계 | 「구현 단계」 |
  | 세 ADR의 「검토한 대안」 | 「버린 방식」, 「옛 버전」의 버린 안, 「정한 것」의 버린 안, 「방식」의 Changes API, CRDT 엔진 |

  상태는 동기화하는 때 ADR이 「승인됨 — 구현 중」(작업 6에서 「구현 완료」로 바꾼다), 나머지 둘이 「승인됨 — 구현 대기」다. 「관련」에 ADR-011, 015, 069, 072, 078과 다른 둘을 적는다.
- [ ] **단계 3: 옛 ADR에 대체를 적는다.** 본문은 고치지 않고 그 절이나 줄의 첫머리에 「ADR-N이 대체했다(2026-12-13)」를 적는다. 기기별 파일 ADR이 대체한 곳에는 「2단계부터 적용」처럼 적용하는 단계를 덧붙여, 그 단계가 배포되기 전까지는 옛 절대로 동작함을 알린다. 절마다 새 결정과 실제로 다른지 확인하고, 다르지 않은 절에는 적지 않는다.
  - ADR-011: 「결정」의 Phase 2b 「동기화: … 바뀌면 바로 올린다」(동기화하는 때)와 「개발 주소의 파일 이름」(기기별 파일), 「검토한 대안」의 「동기화 트리거」(동기화하는 때), 「같은 수정 시각」과 「삭제 기록과 기준 목록」(기기별 파일), Phase 2b의 「충돌 해결 스낵바」 줄(동기화하는 때)과 「연결 해제」(기기별 파일), 「동기화 데이터 스키마 (`sync.json`)」(기기별 파일), Phase 2i(기기별 파일).
  - ADR-041 §8: 「다시 그린 화면이 제목을 알리므로 …」 문장(동기화하는 때).
  - ADR-069 §6: 첫 줄 「동기화 문서(`sync.json`, ADR-011)에 …」(기기별 파일)와 「읽기 기록이 바뀐 것만으로는 …」 줄(동기화하는 때).
  - ADR-078: 상태 줄과 「관련」의 「재설계가 정한다」, §4의 「어디에 두고 어떻게 맞추는지는 … 재설계가 정한다」를 기기별 파일 ADR로 가리킨다. 같은 방향이라 제자리에서 고친다.
- [ ] **단계 4: 설계와 색인을 고친다.** `docs/design/drive-sync-redesign.md`의 머리말과 「상태」에 결정을 ADR 셋으로 옮겼다고 적고, 「범위 밖과 남은 일」의 마지막 줄(승인되면 새 ADR로 옮긴다)을 지운다. `docs/topics/sync.md` 「결정」과 `docs/architecture.md` 부록 A의 ADR 색인에 세 줄씩 더한다.
- [ ] **단계 5: 문서 검사.** `node --test tests/unit/docs-*.test.js`는 실패 0. `python3 tools/prose/prose.py lint --detail <새 ADR 셋과 고친 파일>`은 확정 위반 0이고, 판단 항목은 자기가 쓴 줄을 모두 읽고 고칠지 정한다.
- [ ] **단계 6: 커밋** `docs: 드라이브 동기화 재설계의 결정을 ADR로 옮기기`.

### 작업 2: 동기화할 때를 판단하는 함수

**파일:** 고치기 `js/app/routing.js`(새 구간 `// ── BEGIN SYNC_MOMENTS ──`), 시험 `tests/unit/routing.test.js`

**인터페이스:**
- 내는 것(모두 `routing.js` 안에서만 쓴다):
  - `isReadingView(view: string | null): boolean`: `"chapter"`와 `"prologue"`만 참이다.
  - `leavesReading(fromView: string | null, toView: string): boolean`: `isReadingView(fromView) && !isReadingView(toView)`.
  - `BOTTOM_SLACK_PX = 8`, `atPageBottom(scrollTop: number, viewportHeight: number, pageHeight: number): boolean`: `scrollTop + viewportHeight >= pageHeight - BOTTOM_SLACK_PX`. 세 값 가운데 하나라도 유한한 수가 아니면 거짓이다.

- [ ] **단계 1: 실패하는 시험을 쓴다.** `routing.test.js`에 구간 `SYNC_MOMENTS`를 잘라 vm에서 실행하는 로더와 시험 둘을 더한다.
  - `leavesReading: 장과 머리말에서 그 둘이 아닌 화면으로 옮길 때만 참이다`: 참은 `("chapter", "bookmarks")`, `("prologue", "search")`, `("chapter", "books")`, `("chapter", "lectionary")`. 거짓은 `("chapter", "chapter")`(같은 장을 다시 그리기, 다음 장), `("chapter", "prologue")`, `("prologue", "chapter")`, `("books", "bookmarks")`, `(null, "chapter")`, `(null, "books")`.
  - `atPageBottom: 맨 아래에서 8px 안이면 참이다`: `(1192, 800, 2000)` 참, `(1191, 800, 2000)` 거짓, `(1300, 800, 2000)` 참, `(0, 800, 800)` 참, `(NaN, 800, 2000)` 거짓, `(0, 800, Infinity)` 거짓.
- [ ] **단계 2:** `node --test tests/unit/routing.test.js`. 기대: 구간이 없어 실패한다(`marker block SYNC_MOMENTS not found`).
- [ ] **단계 3:** 위 인터페이스대로 구간을 만든다. 구간 머리 주석은 동기화하는 때 ADR §1을 가리킨다.
- [ ] **단계 4:** 같은 명령으로 통과. `npm run typecheck`, `node --test tests/unit/*.test.js`도 통과.
- [ ] **단계 5:** 커밋 `feat: 동기화할 때를 판단하는 함수`.

### 작업 3: 정한 네 때에만 읽기를 동기화한다

**파일:** 고치기 `js/app/storage.js`(`saveReadingPosition`), `js/app/reading-progress.js`(`flushPartial`, `countVisit`, `cheerIfDue`), `js/app/routing.js`(`route`, `startScrollTracking`), `js/drive-sync.js`(`scheduleUpload`), `js/types.d.ts`(`scheduleUpload`의 타입), 시험 `tests/unit/storage.test.js`, `tests/e2e/test_drive_sync.py`

**인터페이스:**
- 받는 것: 작업 2의 `leavesReading`, `atPageBottom`.
- 내는 것: `window.driveSync.scheduleUpload(reason?: string): void`. 동기화 기록 `LOCAL_CHANGE`에 `reason`(없으면 `"edit"`)을 적는다. 300ms 뒤 동기화하는 동작은 그대로다.

- [ ] **단계 1: 실패하는 시험을 쓴다.**
  - 유닛 `storage.test.js`의 `saveReadingPosition: notifies syncStoreV2.saveLastRead and driveSync`를 `saveReadingPosition: notifies syncStoreV2.saveLastRead and does not ask for a sync`로 바꾼다. `saveLastRead`는 한 번, `scheduleUpload`는 0번이다.
  - e2e `test_drive_sync.py`에 도우미와 시험을 더한다. 도우미는 `_open_chapter(page, path)`(`window.navigate(path)` 뒤 `.chapter-text`를 기다린다), `_drive_writes(fake_drive)`(`fake_drive.requests` 가운데 `/upload/`로 가는 POST와 PATCH의 수), `_scroll_to(page, fraction)`(`window.scrollTo(0, (scrollHeight - innerHeight) * fraction)` 뒤 700ms 기다린다)다. 장은 스크롤이 충분히 긴 `/gen/24`를 쓴다. 시험마다 연결하고 `_wait_idle`한 뒤 시작한다.
    - `test_scroll_stops_do_not_sync`: 0.3, 0.5, 0.6으로 스크롤한다. `bible-last-read`의 절이 바뀌었고, 1.5초 뒤 `fake_drive.requests`의 수가 시작할 때와 같다.
    - `test_reaching_the_bottom_syncs_once_per_visit`(검토할 곳 2): 1.0으로 스크롤하면 `_wait_idle` 뒤 `_drive_writes`가 하나 늘고, 드라이브 파일의 `lastRead.v`가 `{bookId: "gen", chapter: 24, verse: <기기의 bible-last-read 절>}`이다. 0.5로 올렸다가 다시 1.0으로 내리면 1.5초 뒤에도 `_drive_writes`가 그대로다.
    - `test_leaving_reading_syncs_the_position`: 0.5로 스크롤한 뒤 쓰기가 늘지 않음을 확인하고 `window.navigate('/bookmarks')`. `_wait_idle` 뒤 드라이브 `lastRead.v`의 절이 기기의 `bible-last-read` 절과 같다.
    - `test_next_chapter_does_not_sync`: 0.5로 스크롤한 뒤 `/gen/25`로 옮긴다. 1.5초 뒤 요청 수가 그대로다(해석 1).
    - `test_leaving_reading_uploads_the_reading_record`(검토할 곳 1): 장 화면에서 `syncStoreV2`의 읽기 기록에 `counts[<기기 식별자>].gen[23] = 1`을 더해 저장하고(`saveReading`, 기기 식별자는 `getDeviceId()`), 1.5초 뒤 요청이 없음을 확인한 뒤 `/bookmarks`로 옮긴다. `_wait_idle` 뒤 드라이브 파일의 `reading.counts[<기기 식별자>].gen[23]`이 1이다.
    - `test_signed_out_reading_sends_nothing`(검토할 곳 3): 연결하지 않은 채 장을 1.0까지 스크롤하고 `/bookmarks`로 옮긴다. `fake_drive.requests`가 비었고 페이지 오류(`page.on("pageerror")`)가 없다.
- [ ] **단계 2:** 유닛은 `node --test tests/unit/storage.test.js`, e2e는 `-k "scroll_stops or bottom_syncs or leaving_reading or next_chapter or signed_out_reading"`. 기대: 유닛 하나와 e2e 가운데 `signed_out_reading` 말고는 실패한다(지금은 스크롤이 멈출 때마다 동기화하고, 떠날 때는 동기화를 요청하지 않는다).
- [ ] **단계 3: 구현한다.**
  - `storage.js saveReadingPosition`: `scheduleUpload` 호출을 지우고, 읽던 위치는 정한 때에 동기화한다는 주석(동기화하는 때 ADR §1)을 둔다.
  - `reading-progress.js`: `flushPartial`, `countVisit`, `cheerIfDue`의 `window.driveSync?.scheduleUpload()`를 지우고, 까닭을 주석 한 줄로 적는다.
  - `routing.js`:
    - 모듈 변수 `_shownView`(`string | null`, 처음은 `null`)에 마지막으로 시작한 `route()`의 화면을 둔다. `route()`에서 외경을 구약으로 보내는 검사(`vulgate`) 뒤에 `const leaving = leavesReading(_shownView, target.view); _shownView = target.view;`.
    - 같은 함수에서 `stopReadingTracker()` 다음에 `if (leaving) window.driveSync?.scheduleUpload("leave-reading");`. 떠나는 장의 멈춘 곳을 저장한 뒤이므로 그 기록도 함께 올라간다.
    - `startScrollTracking`의 타이머 안에서 위치를 저장한 뒤 `atPageBottom(window.scrollY, window.innerHeight, document.documentElement.scrollHeight)`이 참이고 아직 하지 않았으면 `scheduleUpload("reading-bottom")`을 한 번 호출한다. 했는지는 `startScrollTracking`의 지역 변수로 둔다(장을 열 때마다 새로 시작한다).
  - `drive-sync.js scheduleUpload(reason)`: `LOCAL_CHANGE` 기록에 `reason: reason ?? "edit"`를 더한다. 함수 위 주석(「Called by all save* functions …」)을 지금 호출하는 곳에 맞게 고친다.
  - `types.d.ts`: `scheduleUpload: (reason?: string) => void;`.
- [ ] **단계 4:** 같은 명령으로 통과. `npm run typecheck`와 유닛 전체도 통과.
- [ ] **단계 5:** 커밋 `feat: 읽는 동안의 동기화를 정한 때로 줄이기`.

### 작업 4: 불러왔다는 알림을 없앤다

**파일:** 고치기 `js/sync/state-machine.js`(`_applyMergedDoc`, `_snackbarCount`), `js/app/routing.js`(`redrawIfSyncedSettingsChanged`의 JSDoc), 시험 `tests/unit/state-machine.test.js`, `tests/e2e/test_drive_sync.py`

**인터페이스:** 바뀌는 이름은 없다. `redrawIfSyncedSettingsChanged`는 지금처럼 다시 그릴 때 `route()`의 약속을 돌려주지만, 그 약속을 기다리는 호출자는 없어진다.

- [ ] **단계 1: 시험을 바뀔 동작에 맞게 고친다.**
  - 75c: 기대 목록에서 성공 알림을 뺀다(저장 공간 안내 둘만 남는다). 둘째 부분(`mixed`)은 그대로다.
  - 75a: `"saved"`의 기대를 `[]`로 바꾼다.
  - 76, 77: `h.snackbar`의 기대를 `[]`로 바꾼다.
  - 77c, 77d: 지운다. 알림이 없어 순서를 볼 것이 없다.
  - 88을 다시 쓴다: `88. 다른 기기의 변경을 병합해 저장해도 알리지 않는다 — 설정은 적용하고, 다시 그릴지 판단한다`. 다른 기기의 북마크, 새 설정(`fontSize`), 늦은 읽던 위치, 읽기 기록이 들어오는 경우마다 `h.snackbar`가 `[]`다. `MERGE` 기록의 `hadRemoteChanges`는 앞의 셋에서 참, 읽기 기록만 들어오면 거짓이다. `fontSize`가 들어오면 `applyFontSize`가 그 값으로 한 번 호출되고, 모든 경우에 `redrawIfSyncedSettingsChanged`가 한 번 호출된다.
  - e2e `test_synced_setting_redraws_only_the_view_it_changes`: `__said.at(-1)`이 성공 알림과 같다는 확인을 `__said`에 그 알림이 없다는 확인으로 바꾸고, 앞 줄의 주석을 고친다.
  - e2e `test_sync_notice_keeps_the_title_of_a_view_opened_during_the_redraw`: 지운다.
- [ ] **단계 2:** `node --test tests/unit/state-machine.test.js`. 기대: 75c, 75a, 76, 77, 88이 실패한다(성공 알림이 뜬다).
- [ ] **단계 3:** `_applyMergedDoc`에서 `notify`와 다시 그리기를 기다리는 부분을 지우고, `redrawIfSyncedSettingsChanged`는 반환값을 쓰지 않고 호출한다. `hadRemoteChanges`일 때의 설정 적용(`apply*`)은 그대로다. `_snackbarCount`는 읽는 곳이 없어지므로 지운다. `routing.js`의 JSDoc에서 「동기화 안내는 그 뒤에 띄운다」를 지운다. 알림이 없는 까닭은 주석 한 줄로 동기화하는 때 ADR §2를 가리킨다.
- [ ] **단계 4:** 유닛 전체와 typecheck 통과. e2e `-k synced_setting_redraws`.
- [ ] **단계 5:** 커밋 `feat: 다른 기기의 변경을 불러왔다는 알림 없애기`.

### 작업 5: 설정 설명에 실시간 동기화가 아니라고 적는다

**파일:** 고치기 `js/app/settings-ui.js`(백업 & 동기화의 설명, `makeInfoRow`의 둘째 인자), 시험 `tests/e2e/test_settings.py`

- [ ] **단계 1: 문구.** 아래 「고를 문구」의 권고 안을 쓴다. 사용자가 이 안을 골랐다(2026-12-14).
- [ ] **단계 2: 실패하는 시험을 쓴다.** `test_settings.py`에 `test_drive_info_says_sync_is_not_real_time`: 320x568 화면(`IPHONE_UA`)으로 `/settings`를 열고 「백업 및 동기화 안내」를 누른다. 열린 설명(`.settings-drive-info-row:not([hidden]) .settings-drive-info-desc`)의 글이 고른 문구와 같고, 설명이 가로로 넘치지 않는다(`scrollWidth <= clientWidth`).
- [ ] **단계 3:** e2e `-k drive_info_says`. 기대: 글이 달라 실패한다.
- [ ] **단계 4:** 설명 글을 고른 문구로 바꾼다.
- [ ] **단계 5:** e2e `-k "drive_info_says or info_close_button_sits_beside"`와 `node --test tests/unit/screen-text.test.js` 통과.
- [ ] **단계 6:** 커밋 `feat: 동기화 설명에 실시간 동기화가 아님을 적기`.

### 작업 6: 문서, 원장, PR

**파일:** `docs/topics/sync.md`(「지금 동작」, 「남은 일」), `docs/topics/bookmark.md`(읽기 기록이 올리기를 예약한다는 줄), 동기화하는 때 ADR(상태), `docs/architecture.md`(§4.3 그림의 `storage.js (scheduleUpload)`), `docs/roadmap.md`(0단계를 적은 줄), `docs/pending-decisions.md`(정한 1-7, 1-8을 지운다), `tests/README.md`(`state-machine.test.js`, `routing.test.js`, `storage.test.js`, `test_drive_sync.py`, `test_settings.py`의 설명과 수), 새 원장 `docs/changes/<YYYY-MM-DD>-sync-timing.md`

- [ ] **단계 1: 지금 동작을 적는다.** `topics/sync.md` 「지금 동작」 맨 위에 두 항목을 더한다.
  - 동기화하는 때: 네 때와 그 코드(`initDriveSync`, `pollSync`, `route`의 `leavesReading`, `startScrollTracking`의 `atPageBottom`), 북마크와 설정은 300ms 뒤, 읽던 위치와 읽기 기록은 저장할 때 동기화하지 않음, 맨 아래는 장을 열 때마다 한 번, 화면에 다 보이는 짧은 장, 기록의 `reason`, 시험 이름.
  - 알림: 성공 알림이 없고, 남은 오류 알림, 설정 적용과 다시 그리기는 그대로다.
  - 그 밖에 「불러왔습니다」를 지금 동작으로 적은 줄을 지금에 맞게 고친다. 원장, 보관 문서, 지난 사례를 적은 「함정」은 그대로 둔다.
  - 「남은 일」에서 「동기화하는 때를 바꾼다」와 「설정의 … 적는다」 두 항목을 지우고, 재설계 항목에 0단계를 마쳤다고 적는다.
- [ ] **단계 2: 나머지 문서.** 파일 목록대로 고친다. 동기화하는 때 ADR의 상태를 「승인됨 — 구현 완료(날짜)」로 바꾼다. `grep -rn "scheduleUpload\|불러왔습니다\|스크롤이 멈출 때마다" docs/topics docs/architecture.md docs/roadmap.md tests/README.md`로 남은 곳을 찾는다.
- [ ] **단계 3: 원장을 쓴다**(형식은 `docs/changes/README.md`). 「확정과 근거」에 사용자 결정(2026-12-12의 동기화하는 때와 알림, 설정 설명), 「해석과 판단」 1-6, 권고대로 진행한 것과 사용자의 확인(2026-12-14), ADR을 셋으로 나눈 까닭을 적는다.
- [ ] **단계 4: 검사.** 유닛 전체, `npm run typecheck`, `node --test tests/unit/docs-*.test.js`, 고친 문서마다 `prose.py lint`(판단 항목까지). e2e는 `test_drive_sync.py`와 `test_settings.py`를 한 번씩 실행한다(실행하기 전에 시간을 알린다).
- [ ] **단계 5: PR을 연다.** 「전체 제약」의 시작 조건대로 대상 브랜치를 정하고, CLAUDE.md 「작업 표준 흐름」대로 push, PR(제목 `feat: 읽는 동안의 동기화를 정한 때로 줄이고 불러왔다는 알림 없애기`), 원장의 `pr: N`, 본문 PATCH를 한다. 이어서 코드 리뷰(`/code-review medium --fix`)를 하고, 도메인 판단이나 ADR과 부딪치는 지적만 `pending-decisions.md`에 적는다. 머지는 사용자에게 묻는다.
- [ ] **단계 6: dev 배포 뒤 아이폰 확인을 부탁한다.** 설정 화면의 버전 두 줄(`version.json`, `data-version.json`으로 만든다)과 함께, 같은 계정의 두 기기로 아래를 확인해 달라고 한다.
  - 한 기기에서 장을 중간까지 읽고 북마크 탭으로 옮긴 뒤, 다른 기기에서 앱으로 돌아오면 북마크의 「읽던 위치」 폴더가 그 장을 가리킨다.
  - 장을 맨 아래까지 읽고 앱을 닫은 뒤, 다른 기기에서 앱을 열면 그 장이 「읽던 위치」 폴더에 있다.
  - 한 기기에서 글자 크기를 바꾸면, 다른 기기에서 앱으로 돌아올 때 알림 없이 글자 크기가 바뀐다.
  - 설정의 「백업 & 동기화」 ⓘ를 누르면 고른 문구가 보이고, 작은 화면에서도 글이 넘치지 않는다.

## 고를 문구

설정 「백업 & 동기화」의 ⓘ 설명이다. 지금 글은 「북마크·설정·읽기 위치를 Google Drive에 백업하고, 여러 기기를 이용하는 경우 자동으로 동기화합니다.」이고, 2.3.11부터 함께 동기화하는 읽기 기록이 빠져 있다. 세 안 모두 「읽기 위치」를 「읽기 기록」으로 바꾼다.

1. 북마크·설정·읽기 기록을 Google Drive에 백업하고, 여러 기기를 이용하는 경우 자동으로 동기화합니다. 실시간 동기화는 아닙니다.
2. 북마크·설정·읽기 기록을 Google Drive에 백업하고 여러 기기에서 동기화합니다. 실시간 동기화가 아니어서 다른 기기의 변경이 바로 보이지 않을 수 있습니다.
3. 북마크·설정·읽기 기록을 Google Drive에 백업하고 여러 기기에서 동기화합니다. 실시간이 아니라 앱을 열거나 다시 돌아올 때 동기화합니다.

권고는 2다. 사용자가 겪는 일(다른 기기의 변경이 바로 보이지 않는다)을 말한다. 사용자는 2를 골랐다(2026-12-14). 1은 가장 짧지만 실시간이 아니면 무엇이 다른지 말하지 않는다. 3은 네 때 가운데 둘만 적는다.

## 다음 단계

단계마다 이 문서의 형식으로 계획을 먼저 쓰고(설계 폴더에 `drive-sync-redesign-stage1-plan.md`처럼 단계 번호를 붙인 이름), 단계마다 PR 하나를 연다. 닫은 PR #919의 브랜치 `feat/reading-log-idb`는 2단계와 5단계에서 가져다 쓸 것을 옮긴 뒤 2026-12-16에 지웠다. 커밋 `60afe5b`는 PR #919(`refs/pull/919/head`)에 남아 있다.

- **1단계, 계정마다 나누기**(계정 ADR)
  - 계획: `docs/archive/design/drive-sync-redesign-stage1-plan.md`. 구현하며 로그인한 계정에 합치기(ADR-082)로 바꿔 마쳤다(2026-12-14, 원장 `docs/changes/2026-12-14-account-scoped-data.md`).
  - 먼저 할 일(마침, 2026-12-14): 지금 범위(`drive.appdata email`)로 `userinfo`가 `sub`을 주는 것을 실제 계정으로 확인했다(설계 「구현 전에 확인할 것」). 이 확인 없이는 계정을 구별할 값을 정할 수 없다. 확인은 사용자의 다른 개인 계정으로 dev에서 한다(사용자 결정 2026-12-14). 그래서 dev 주소에서만 보이는 확인 단추를 설정 「디버그 모드」 아래에 먼저 만들었다(2026-12-14, `js/app/drive-check.js`, `topics/sync.md` 「지금 동작」의 「드라이브 확인」). 같은 단추가 2단계의 확인(목록과 올리기 응답의 값, `modifiedTime`, 목록에 보이기까지의 시간)과 3단계의 올리는 시간도 잰다.
  - 가져다 쓸 것: #919의 `tests/unit/harness.js`가 넓힌 가짜 IndexedDB, `js/idb.js`가 사용자 자료 DB(`bible-user-data`)를 여는 부분.
  - 시험에 넣을 것: 설계 「시험」의 「계정 바꾸기의 각 단계에서 멈췄다 다시 열기」.
  - 정할 문구: 계정을 바꿨을 때의 알림, 업데이트 뒤 첫 로그인에서 합칠지 묻는 창(설계 「계정 바꾸기」 2). 구현할 때 짧은 안 2-3개를 `pending-decisions.md`에 적는다.
- **2단계, 새 파일 구성**(기기별 파일 ADR §1-§6, §8)
  - 계획: `docs/archive/design/drive-sync-redesign-stage2-plan.md`(2026-12-15). 아래 항목은 모두 그 계획의 작업과 「해석과 판단」에 넣었다. 마쳤다(2026-12-15, 원장 `docs/changes/2026-12-15-drive-sync-stage2.md`). 구현하며 정한 세부는 설계와 ADR-081, ADR-082 §2에 옮겼다.
  - 먼저 할 일(마침, 2026-12-14): 설계 「구현 전에 확인할 것」의 나머지를 실제 드라이브에서 확인했다(목록과 올리기 응답의 `md5Checksum`과 `version`, 서버가 매기는 `modifiedTime`, 방금 만든 파일이 목록에 보이기까지 걸리는 시간, 앱 관리 메뉴의 이름).
  - 가져다 쓸 것: #919의 `transport.listFiles(token, prefix)`, `driveFilePrefix`, e2e `FakeDrive`의 여러 파일 목록.
  - #919에서 고치지 못한 중요 지적 둘을 이 단계의 시험으로 막는다. (1) 적어 둔 값이 앱을 다시 열어도 이어져, 다른 탭이나 복원한 기기가 덮어쓴 자기 파일을 다시 올리지 않았다. 설계 「복원한 기기」의 `version` 비교가 막고, 그 경우를 시험한다. (2) 동기화가 중간에 끝나 지문이 빈 값일 때 적어 둔 값을 그대로 믿었다. 설계의 「체크섬은 저장한 뒤에만 적는다」와 「믿을 수 없으면 모두 지운다」가 막고, 그 경우를 시험한다.
  - 덜 중요한 지적 둘: 올린 뒤 요청이 하나 더 들던 것은 올리기 응답의 `version`과 `md5Checksum`을 적어 없앤다. 늦게 보인 목록 때문에 생기는 자기 파일 둘은 설계의 「자기 이름의 파일이 둘 이상이면」 규칙이 처리한다.
  - 개인정보 처리방침(`privacy.html`)에 기기 정보 파일과 읽기 기록을 적는다. 지금 글도 동기화하는 것으로 북마크, 앱 설정, 이어읽기 위치만 적어 읽기 기록이 빠져 있다.
  - 시험: 설계 「시험」의 「옛 버전과 함께」(2.3.18 태그의 앱)와 「되돌리기」.
  - 탭 사이의 계정 처리를 구조로 바꾼다(1단계 PR #936 리뷰에서 넘김, 사용자 결정 2026-12-14). 1단계는 탭 사이에 주인이 없어, 기억한 계정을 저장과 올리기 16곳에서 다시 읽어 지킨다(ADR-082 §2 「탭 사이의 동시성 모델」). 리뷰마다 그 틈이 하나씩 나왔다. 이 단계에서 할 것은 넷이다.
    - 동기화 사이클 전체를 한 번에 한 탭만 돌리는 잠금(Web Locks)을 두고, 계정 판단을 그 안에 넣는다. 잠금에 들어갈 때 이 페이지가 쓸 수 있는지 한 번 보고, 올리기 앞의 확인은 값싼 확인으로만 남긴다. 잠금은 네트워크 요청 내내 쥐므로 드라이브 요청에 시간 제한을 둔다(멈춘 요청이 모든 탭의 동기화를 막지 않게).
    - 페이지의 계정 상태(`knownHash`, `_gate`, `_settledToken`, `_settledHash`, `_held`, `_email`)를 세션 객체 하나로 모으고, 동기화를 멈춘 상태를 화면에 보인다(지금은 IDLE로 보인다).
    - `bible-drive-files`에 계정 해시를 함께 적어, 다른 계정의 기록이면 지우고 기다리는 대신 읽지 않는다(`bible-drive-cache-file-name`의 `{name, fileId}`가 선례).
    - 목록에 `sync.json`이 여럿이면 첫째만 쓰지 않고 모두 합친다. 1단계에서 두 탭이 하나씩 만든 파일이 남았어도 이어진다.
- **2단계 뒤의 차례**(사용자 결정 2026-12-15). 3단계 계획을 쓰다 보니 지금은 파일이 작아 3단계로 얻는 것이 거의 없고, 앱이 보이는 동안 30초쯤마다 하는 확인이 데이터를 더 쓴다는 것을 알았다. 그래서 차례를 바꿨다.
  1. **바뀐 것이 없을 때의 확인을 가볍게 한다**(마침, 2026-12-15, ADR-081 §2). 2.3.20은 확인할 때마다 파일 목록 전체를 받았다. 이제 앱이 보이는 동안의 받기만 하는 동기화는 목록을 받기 전에 드라이브의 변경 목록(`changes.list`)에 지난 받기의 페이지 토큰 뒤로 바뀐 것이 있는지만 묻고, 없으면 목록을 받지 않는다. 실제 드라이브에서 그 답은 52바이트, 같은 계정의 목록은 5,494바이트였다(파일 17개, dev의 「드라이브 확인」). 동작은 `docs/topics/sync.md` 「받기만 하는 동기화는 먼저 변경 목록에 묻는다」, 원장은 `docs/changes/2026-12-15-pull-changes-check.md`다.
  2. **2단계 리뷰에서 넘긴 작은 고침 둘**(마침, 2026-12-15). 병합한 뒤 북마크를 저장하면서 키 순서가 바뀌면 북마크 파일을 한 번 더 올렸다(기준 해시가 키 순서에 따라 달라진다). 숫자 시각 `_u`가 없는 설정 항목(망가진 `sync.json`에서 온다)이 있으면 다른 기기가 이 기기의 설정 파일을 건너뛰었다. 3단계 계획 작업 3의 `ownFiles` 고침 둘만 따로 구현했다. 동작은 `docs/topics/sync.md` 「드라이브에는 기기마다 기능별 파일을 쓰고」, 원장은 `docs/changes/2026-12-15-sync-bookmark-order-settings-u.md`다. 기록을 버린 기기의 형식이 맞지 않는 자기 설정 파일은 남았다(`docs/topics/sync.md` 「남은 일」).
  3. 4단계, 5단계, 3단계의 차례다. 4단계와 5단계는 2026-12-16에 마쳤다.
- **3단계, 변경분 파일 쓰기**(기기별 파일 ADR §1)
  - 계획: `docs/design/drive-sync-redesign-stage3-plan.md`(2026-12-15). 4단계와 5단계 뒤, 절 단위 읽기 기록(ADR-078)을 구현하기 직전으로 미뤘다(사용자 결정 2026-12-15). 그때 계획의 작업 2-4를 5단계의 코드에 맞춰 다시 쓴다. 사용자 자료 DB는 5단계가 버전 1에서 `uploaded` 저장소까지 만들었으므로, 3단계 계획 해석 12(3단계가 버전 1로 만들고 5단계가 2로 올린다)를 고쳐 이 DB 정의(`readingLog.USER_DATA_DB`)를 그대로 쓴다(5단계 계획 해석 10). 기준 크기(`DELTA_MAX_BYTES`)는 계획의 「크기와 데이터 사용량」에서 따졌고, 변경분 파일을 쓰는 기능(권고: 읽은 때의 기록만)과 기준 크기(권고: 4KB)는 그때 다시 정한다. 올리는 시간은 와이파이와 5G 모두 300KB까지 크기와 상관없었다(설계 「구현 전에 확인할 것」, 2026-12-14).
  - 2단계 최종 리뷰와 PR #948 리뷰에서 넘긴 것 가운데 셋은 변경분 파일과 상관이 없어 3단계 계획이 범위 밖으로 판정했다(계획 「넘겨받은 것의 판정」). 동기화 잠금의 끝없는 기다림, 받지 못한 자기 파일 뒤의 다시 시도, 본문을 보내는 시간까지 재는 30초 시간 제한이다. 주제 문서 `docs/topics/sync.md` 「남은 일」에 있다.
- **4단계, 오래된 기기와 삭제를 요청한 기기의 정리**(기기별 파일 ADR §6, §7)
  - 계획: `docs/archive/design/drive-sync-redesign-stage4-plan.md`(2026-12-16). 아래 항목은 모두 그 계획의 「넘겨받은 것의 판정」에 넣었다. 계획은 여러 기기의 경우를 표로 먼저 적고, 자기 것이 아닌 파일을 지우는 조건을 정했다. 사용자가 넷을 정했다(2026-12-16). 정리한 것은 알리지 않고, 형식이 맞지 않게 올라간 설정 파일과 읽던 위치 파일은 고쳐 읽고, 연결 해제 창의 질문은 그대로 두고, 노트 실험 파일은 앱이 지우지 않는다. 결정은 ADR-081 §2, §6, §7과 ADR-079 §2에 옮겼다. 구현하기 전에 같은 내용을 다시 올려도 드라이브가 `modifiedTime`을 바꾸는 것을 실제 드라이브에서 확인했다(2026-12-16, 계획 「먼저 확인할 것」). 마쳤다(2026-12-16, 원장 `docs/changes/2026-12-16-drive-sync-stage4.md`). 구현하며 정한 세부는 설계 「동기화 한 번의 차례」의 「정리」와 「드라이브의 파일」, ADR-081 §1, §6, §7에 옮겼다. 계획은 2.3.22로 운영에 배포하며 `docs/archive/design/`으로 옮겼다.
  - `sync.json`은 반드시 정리한다(사용자 결정 2026-12-15, ADR-081 §7). 90일 넘게 아무도 쓰지 않았고 이 기기가 지금의 체크섬을 합쳤으면 지운다. 확인과 삭제 사이의 경쟁 상태를 이유로 빼지 않는다. 모든 기기를 업데이트한 뒤 아무도 쓰지 않는 `sync.json`이 드라이브에 영구히 남지 않게 하려는 것이다.
  - 정리했을 때의 알림은 띄우지 않는다(사용자 결정 2026-12-16, ADR-081 §7). 그래서 정할 문구가 없다. 앱 관리 메뉴로 숨겨진 데이터를 지우는 방법은 2단계에서 개인정보 처리방침(`privacy.html`)에 적었다.
  - 연결 해제 창의 질문(「이 기기의 동기화 파일도 Drive에서 삭제할까요?」)은 2단계에서도 그대로다. 2단계에서는 삭제를 요청한 기기의 파일을 지우는 기기가 없어, 그 파일이 4단계의 기기가 정리할 때까지 드라이브에 남는다. 4단계에서도 동기화를 계속하는 다른 기기만 정리하므로, 동기화를 계속하는 다른 기기가 없으면 질문과 실제 동작이 맞지 않는다. 다른 기기의 파일이 없을 때는 이 기기의 파일과 `sync.json`을 모두 지우므로 질문대로 동작한다(ADR-081 §6, 사용자 결정 2026-12-15). 4단계에서도 질문은 그대로 둔다(사용자 결정 2026-12-16).
- **5단계, 읽은 때의 기록을 사용자 자료 DB로 옮기기**(ADR-078 §4)
  - 계획: `docs/archive/design/drive-sync-redesign-stage5-plan.md`(2026-12-16). ADR-078의 1단계를 겸한다. #919의 DB 코드와 시험에서 가져다 쓰는 것과 버리는 것, 고치지 않은 중요 지적 둘의 판정은 그 계획의 작업 2와 「넘겨받은 것의 판정」에 있다. ADR-078의 옛 1단계 계획은 `docs/archive/design/verse-reading-progress-stage1-plan.md`로 옮겼다.
  - 사용자 자료 DB가 저장 공간이 모자라 받은 기록을 넣지 못해도 알리지 않고 동기화 기록에만 남긴다(사용자 결정 2026-12-16, 계획 「사용자가 정할 것」). 아이폰에서 재는 것 하나(계획 「먼저 확인할 것」)는 dev의 「드라이브 확인」에 재는 기능을 더해(`drive-check.js runDbCheck`) 구현 PR을 dev에 배포한 뒤, 운영에 배포하기 전에 잰다.
  - 마쳤다(2026-12-16, 원장 `docs/changes/2026-12-16-drive-sync-stage5.md`). 구현하며 정한 세부는 설계 「기기 안의 저장」의 「읽은 때의 기록」과 「앞 버전으로 되돌린 뒤」, ADR-078 §4, ADR-081 §8, ADR-015 D3에 옮겼다. 계획은 2.3.22로 운영에 배포하며 `docs/archive/design/`으로 옮겼다.
