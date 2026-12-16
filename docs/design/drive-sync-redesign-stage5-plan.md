# 드라이브 동기화 재설계 5단계 구현 계획: 읽은 때의 기록을 사용자 자료 DB로 옮기기

> **에이전트 작업자에게:** 필수 하위 스킬은 superpowers:subagent-driven-development(권장) 또는 superpowers:executing-plans다. 작업마다 단계를 체크 상자(`- [ ]`)로 따라간다. 사용자가 정할 것 하나(「사용자가 정할 것」의 1)는 ①로 정했다(사용자 결정 2026-12-16). 「먼저 확인할 것」은 작업 1-5를 막지 않는다.

**목표:** 읽은 때의 기록을 동기화 문서(`localStorage`의 `bible-bookmarks-v2`)의 `reading.log`에서 IndexedDB의 사용자 자료 DB(`bible-user-data`, 저장소 `reading-log`)로 옮긴다(ADR-078 §4, §6의 1단계). 지금은 장을 셀 때마다 동기화 문서에 한 건이 늘고, 스크롤이 멈출 때마다 그 문서 전체를 다시 쓴다(`store-v2.js saveLastRead`, ADR-078 「배경」). 드라이브의 `reading-log` 파일은 이름과 형식이 그대로이고, 이 DB에서 만든다. 옮기는 동안에도, 앞 버전으로 되돌렸다 다시 올라와도 기록은 하나도 잃지 않는다.

**구조:** 새 모듈 하나와 고칠 모듈 다섯이다.

- `js/sync/reading-log.js`(새로): DB 정의와 읽기, 넣기, 옮기기. 드라이브에 요청하지 않는다.
- `js/sync/store-v2.js`: 문서 해시의 표기, 옛 필드에서 한 건 빼기, 받은 문서에서 기록 떼어 내기.
- `js/app/reading-progress.js`: 장을 센 뒤 새 건을 DB로 옮긴다.
- `js/sync/drive-files.js`: 읽은 때의 기록 파일을 넘겨받은 기록으로 만든다.
- `js/sync/drive-book.js`: 파일 기록의 `v: 2`와 DB 식별자.
- `js/sync/cycle.js`: 사이클마다 DB를 읽어 검증하고, 받은 건을 DB에 넣는다.

드라이브 요청(`transport.js`), 상태 기계(`state-machine.js`), 파일 이름과 본문, 병합 규칙은 바꾸지 않는다. 화면도 바꾸지 않는다.

**기술:** 2단계, 4단계와 같다. 프레임워크 없는 스크립트 모듈(`window` 네임스페이스 객체), JSDoc 타입 검사(`npm run typecheck`), 유닛은 `node --test`(`tests/unit/harness.js`의 `makeDriveWorld`, `loadDevice`, 가짜 IndexedDB), e2e는 Playwright(`FakeDrive`)다. DB는 공용 모듈 `js/idb.js`로만 연다(ADR-015 D3).

**설계:** `docs/design/drive-sync-redesign.md`의 「기기 안의 저장」, 「드라이브의 파일」, 「병합」, 「동기화 한 번의 차례」, 「복원한 기기」, 「앞 버전으로 되돌린 뒤」, 「범위 밖과 남은 일」의 5단계와 ADR-078 §4, §6, ADR-081 §3, §8, §9, ADR-082 §1, ADR-015 D3이다. `docs/design/drive-sync-redesign-plan.md` 「다음 단계」의 5단계도 본다.

## 이 계획이 다루는 것

- 5단계 PR 하나다. ADR-078 §6의 1단계(기록을 옮긴다)가 이 PR이다. ADR-078 §6은 그 1단계를 재설계의 구현과 한 PR로 할지 재설계의 계획이 정하게 했고, 이 계획은 한 PR로 한다. 건의 형식은 옛 형식 그대로다. 변경분 파일 쓰기(3단계)와 절 단위 기록(ADR-078의 2단계)은 다루지 않는다.
- 이 계획은 `origin/dev`의 `7cd0b9b5`(4단계 #968과 연결 해제 고침 #969를 머지한 뒤) 위에서 썼다. 운영은 2.3.21이다. 지금 동작을 적은 문장은 그 코드와 시험에서 확인했다. 확인하지 못한 것은 「상황이 생기는 원인」과 「먼저 확인할 것」에 적었다.
- 닫은 PR #919의 계획(ADR-078의 옛 1단계 계획)은 이 계획이 대체했다. 이 계획의 PR에서 `docs/design/`에서 `docs/archive/design/verse-reading-progress-stage1-plan.md`로 옮기고 맨 위에 대체한 문서를 적었다. 그 파일을 가리키던 ADR-078의 머리와 `docs/index.md`도 고쳤다. #919에서 가져다 쓰는 것과 버리는 것은 작업 2와 「넘겨받은 것의 판정」에 있다.
- 이 문서에서 쓰는 말은 다음과 같다.
  - **DB**: 사용자 자료 DB `bible-user-data`다(ADR-015 D3).
  - **옛 필드**: 동기화 문서의 `reading.log`다. 5단계 전에는 읽은 때의 기록이 모두 여기 있었다.
  - **DB 식별자**: DB를 처음 만들 때 DB 안에 적는 임의의 값이다. DB가 지워졌다 다시 만들어지면 달라진다(해석 6).
  - **DB를 읽지 못한 사이클**: 목록을 받은 뒤 DB를 열거나 읽지 못한 사이클이다(해석 7).
  - **기록을 DB에 넣지 못한 사이클**: DB를 읽지 못한 사이클과, 받은 건을 DB에 넣지 못한 사이클이다(해석 5, 7).
  - **앞 버전**: 5단계를 운영에 배포할 때 바로 앞의 운영 버전, `rollback.yml`이 되돌리는 버전이다(해석 9).
  - **앞 빌드 탭**: 5단계 빌드가 배포된 뒤에도 그 전의 빌드로 열려 있는 같은 출처의 탭이다.
- 번호는 셋을 쓴다. 「해석 n」은 아래 「해석과 판단」의 n번 항목, 「작업 n」은 구현 단위, ①②③은 사용자에게 보인 선택지다.

## 5단계로 사용자가 겪는 것

화면은 달라지지 않는다. 읽은 때의 기록은 아직 어느 화면에도 쓰지 않는다(`reading-progress.js` 머리 주석). 장을 셀 때마다 기기의 동기화 문서가 한 건(옛 형식 26자쯤)씩 커지던 것이 멈춘다. 5단계 전에 쌓인 건은 동기화 문서에 그대로 남는다. 업데이트한 뒤 첫 동기화는 읽은 때의 기록 파일을 한 번 다시 받고 자기 기록 파일을 한 번 다시 올리므로 몇 초 더 걸린다(「크기와 요청 수」). 다른 기기와 드라이브의 파일은 달라지지 않는다.

## 상황이 생기는 원인

보호 규칙을 정하기 전에, 아래 「여러 기기와 여러 탭의 경우」의 상황이 실제로 어떻게 생기는지 확인했다.

| 상황 | 생기는 원인 | 근거 | 확인 |
| --- | --- | --- | --- |
| IndexedDB만 비워진다 | 브라우저가 저장 공간이 모자라 지울 때와 Safari가 7일 동안 누르지 않은 사이트를 지울 때는 출처의 데이터를 통째로 지운다. 그래서 이 둘로는 IndexedDB만 비워지지 않는다. 남는 원인은 개발자 도구에서 저장소 종류를 골라 지우기(Chrome의 Application 패널 「Clear site data」), 브라우저 안의 DB 손상 복구, 백업 복원이다. 앱 코드에서 DB를 지우는 곳(`indexedDB.deleteDatabase`)은 dev 주소의 「드라이브 확인」이 자기 시험 DB(`bible-check-idb`)를 지우는 한 곳뿐이고, `bible-user-data`를 지우는 코드는 없다(작업 6b) | MDN 「Storage quotas and eviction criteria」의 「How is data evicted?」(출처의 데이터를 일부가 아니라 모두 한꺼번에 지운다), ADR-015 「결과」 6(WebKit 블로그 2020), `grep -rn deleteDatabase js/` | 저장 공간과 Safari의 삭제: 문서로 확인. 개발자 도구, 손상 복구, 백업 복원: 이번에 확인하지 못했다 |
| `localStorage`만 비워진다 | 개발자 도구에서 골라 지우기와 백업 복원이다. iOS는 2017년부터 `localStorage`를 iCloud 백업에 넣지 않는다 | 설계 「확인 중인 사실」(WebKit 버그 168388) | IndexedDB가 iCloud 백업에 들어가는지는 확인하지 못했다. 두 방향 모두 아래 규칙이 다룬다 |
| DB를 열지 못한다 | 닫히지 않는 옛 연결이 버전 올리기를 막으면 `js/idb.js`가 10초 뒤 실패로 끝낸다. 나중 빌드가 DB 버전을 올린 뒤 5단계로 되돌리면 낮은 버전으로 열 수 없어 `VersionError`다. IndexedDB를 쓸 수 없는 브라우저나 사생활 보호 창이 있을 수 있다 | `topics/cache-release.md` 「IndexedDB는 공용 모듈 하나로 연다」, MDN 「Using IndexedDB」의 오류 처리(디스크의 DB 버전이 여는 버전보다 크면 `VersionError`) | 시간 제한과 버전: 코드와 문서로 확인. IndexedDB를 쓸 수 없는 브라우저와 창이 어느 것인지는 확인하지 못했다 |
| DB 쓰기가 거절된다 | 할당량을 넘으면 `QuotaExceededError`다. 출처 하나의 할당량이 Safari(iOS 17부터)와 Chrome은 디스크의 60%쯤, Firefox는 10%쯤이라 기기 디스크가 거의 찼을 때만 생긴다 | MDN 같은 문서 | 문서로 확인 |
| 앞 빌드 탭이 남는다 | 자동 업데이트는 앱 화면이 가려질 때 바꾸므로, 보이는 탭은 그 세션 동안 앞 빌드로 동기화한다. 홈 화면 앱은 창이 하나라 데스크톱 브라우저에서 탭 둘을 함께 볼 때만 생긴다 | 설계 「확인 중인 사실」, ADR-082 §2 | 문서로 확인 |
| 앞 버전으로 되돌린다 | `rollback.yml`이 운영을 바로 앞 빌드로 되돌린다. 앞 버전은 문서 해시를 `s2:` 표기로만 받아들이고(`store-v2.js docHashMatches`), 파일 기록은 `v: 1`만 읽는다(`drive-book.js wellFormed`) | ADR-072 §7, 태그 `2.3.21`의 두 파일. `origin/dev`의 4단계도 같다 | 코드로 확인 |

## 여러 기기와 여러 탭의 경우

드라이브에는 조건부 쓰기가 없다. 그래서 5단계도 파일마다 쓰는 기기는 하나이고, 기기 안에서는 DB와 `localStorage`라는 두 저장소에 나눠 쓴다. 아래 표가 그 경우들이다. 규칙은 「해석과 판단」에 있다.

| 경우 | 5단계의 코드가 하는 일 | 잃거나 겹치는 것 | 막는 규칙 |
| --- | --- | --- | --- |
| 5단계 기기와 4단계(또는 2.3.20-2.3.21) 기기가 함께 쓴다 | 파일 이름과 형식이 같다. 5단계는 그 기기의 읽은 때의 기록 파일을 받아 DB에 넣는다. 4단계는 5단계 기기의 파일을 받아 자기 옛 필드에 합친다. 어느 쪽이 정리해도 지금 규칙대로 옮겨 담은 뒤 지운다 | 없음. 똑같은 건은 병합이 하나만 남기고 DB도 키로 하나만 둔다 | 전체 제약 「드라이브」, 해석 4 |
| 5단계 기기와 2.3.19까지의 기기(`sync.json`만 쓴다) | 5단계는 `sync.json`의 `reading.log`를 받아 DB에 넣고 `sync.json`에 쓰지 않는다 | 없음. 옛 기기는 5단계 기기의 건을 업데이트한 뒤에 받는다(2단계부터 같다) | 해석 4, ADR-081 §4 |
| 한 기기의 두 탭이 모두 5단계다 | 사이클은 동기화 잠금으로 한 번에 하나다. 장을 세는 일은 어느 탭에서든 사이클과 상관없이 DB에 넣는다. DB의 읽기-쓰기 트랜잭션은 브라우저가 하나씩 실행한다 | 없음. 두 탭이 같은 건을 넣어도 하나다. 사이클이 도는 사이에 센 건은 다음 사이클에 올라간다 | 해석 4, 11 |
| 앞 빌드 탭과 5단계 탭이 함께 열려 있다 | 5단계는 파일 기록을 `v: 2`로 적는다. 앞 빌드는 그 기록을 읽지 못해 빈 기록으로 시작하므로, 자기 파일까지 모두 다시 받아 옛 필드에 합친 뒤 모두 올린다. 5단계는 앞 빌드가 적은 `v: 1` 기록을 읽지만 DB 식별자가 없어 읽은 때의 기록 파일과 `sync.json`을 다시 받는다 | 없음. 앞 빌드가 5단계의 기록을 믿으면 옛 필드로 만든 파일로 자기 기록 파일을 덮어써, DB에만 있는 건이 드라이브에서 빠진다. 두 탭이 열린 동안은 사이클마다 다시 받는다 | 해석 6, 8 |
| 앞 버전으로 되돌린다(로그인해 있다) | 앞 버전은 앱을 열 때 해시 표기 `s5:`를 다르다고 판단해 파일 기록을 지운다. 그다음 사이클은 자기 기록 파일까지 모두 받아 옛 필드에 합친 뒤 모든 파일을 올린다. 받지 못한 자기 파일은 올리지 않는다(`cycle.js run`의 `unconfirmed`) | 없음. 드라이브에 올리지 못한 채 되돌린 건은 DB에만 남아 앞 버전에 보이지 않고, 다시 5단계로 올라오면 올라간다 | 해석 9 |
| 되돌린 동안 로그인하지 않았다 | 앞 버전은 센 건을 옛 필드에 더한다 | 없음. 다시 5단계로 올라오면 그 건을 DB로 가져온다 | 해석 3 |
| 되돌린 뒤 다시 5단계로 올라온다 | 5단계는 앞 버전이 적은 `s2:` 해시와 `v: 1` 기록을 받아들인다. 기록에 DB 식별자가 없어 읽은 때의 기록 파일과 `sync.json`을 다시 받는다 | 없음 | 해석 6, 9 |
| 4단계에서 처음 5단계로 업데이트한다 | 첫 사이클이 옛 필드의 모든 건을 DB에 넣고, 읽은 때의 기록 파일과 `sync.json`을 다시 받고, 자기 기록 파일을 다시 올린다. 다른 기능의 파일은 다시 받지 않는다 | 없음. 옛 필드는 그대로 남는다 | 해석 1, 3, 6, 9 |
| 백업에서 복원한 기기(같은 기기 식별자) | 지금의 복원한 기기 규칙이 새 기기 식별자를 만든다(ADR-081 §5). DB가 함께 복원되면 그 건이 새 식별자의 파일로 올라간다. 복원되지 않았으면 DB 식별자가 달라 기록 파일을 다시 받는다 | 없음 | 해석 6 |
| IndexedDB만 비워졌다 | DB 식별자가 파일 기록의 것과 달라, 읽은 때의 기록 파일(자기 것 포함)과 `sync.json`에 대해 적어 둔 것을 버리고 다시 받아 DB에 넣은 뒤에 올린다. 옛 필드의 건도 다시 넣는다 | 로그인하지 않은 기기는 DB에만 있던 5단계의 건을 잃는다. 드라이브에 사본이 없다 | 해석 3, 6 |
| `localStorage`만 비워졌다 | 기기 식별자, 기억한 계정, 파일 기록이 없어, 다시 연결하면 새 기기로 시작한다. DB의 건은 새 식별자의 파일로 올라가고 옛 식별자의 파일은 90일 뒤 정리된다 | 없음 | 2단계, 4단계 규칙 그대로 |
| DB를 열지 못한다 | 읽은 때의 기록 파일은 받지도 올리지도 않는다. `sync.json`은 받아 읽은 때의 기록을 뺀 나머지를 합치되 체크섬은 적지 않는다. 다른 기능은 그대로 동기화한다. 정리하지 않는다. 「파일도 삭제」는 확인하지 못한 것으로 끝난다. 새로 센 건은 옛 필드에 남는다 | 없음. 그동안 이 기기의 새 건이 다른 기기에 가지 않는다 | 해석 7 |
| IndexedDB가 없는 브라우저(`indexedDB`가 정의되지 않았다) | 4단계와 같이 읽은 때의 기록을 옛 필드에 두고, 받은 건도 옛 필드에 합치고, 기록 파일을 옛 필드로 만든다 | 없음. DB가 없으므로 DB에만 있는 건이 생기지 않는다 | 해석 7 |
| DB가 받은 건을 넣지 못한다(할당량) | DB를 열지 못한 사이클과 같이 다룬다. 받은 읽은 때의 기록 파일과 `sync.json`의 체크섬은 적지 않고, 자기 기록 파일은 올리지 않는다. 다른 기능은 병합해 저장하고 올린다. 다음 사이클이 그 파일들을 다시 받는다 | 없음 | 해석 5, 7, 「사용자가 정할 것」의 1 |
| 장을 센 직후 페이지가 닫힌다 | 새 건은 장 횟수와 같은 저장으로 옛 필드에 먼저 들어간다. DB에 넣기 전에 닫혀도 다음 사이클이 옛 필드에서 가져간다 | 없음. DB에 넣은 뒤 옛 필드에서 빼기 전에 닫히면 그 건이 옛 필드에도 남는다 | 해석 2 |
| 다른 계정으로 로그인한다 | DB는 계정마다 나누지 않는다. 새 계정의 파일 기록은 비어 있어 모든 파일을 받고, DB의 건을 그 계정의 자기 파일로 올린다 | 앞 계정에서 받은 건이 새 계정에 합쳐진다. ADR-082 §1이 받아들인 대가다 | 해석 13 |
| 「파일도 삭제」 | 먼저 실행하는 보통 사이클이 DB로 만든 기록 파일을 올린 뒤 표시를 쓰거나 지운다. DB는 지우지 않는다 | 없음 | 해석 7, 12 |
| 이 기기가 다른 기기를 정리한다(4단계) | 그 기기의 기록 파일을 받아 DB에 넣고 체크섬을 적은 뒤에만 고른다. 옮겨 담을 자기 기록 파일은 DB로 만든다 | 없음 | 해석 6, 7, 12 |
| 나중 빌드가 DB 버전을 올린 뒤 5단계로 되돌린다 | 5단계가 3단계의 저장소까지 버전 1에서 만들어 둔다. 그래도 버전을 올린 빌드에서 되돌리면 5단계의 사이클은 DB를 읽지 못한 사이클이 된다 | 없음. 그동안 위 「DB를 열지 못한다」와 같다 | 해석 10 |

## 기기 안의 쓰기 차례

| 일 | 차례 | 그 사이에 멈추면 |
| --- | --- | --- |
| 장을 센다(`countVisit`) | ① 장 횟수와 새 건을 옛 필드에 한 번에 저장한다(지금과 같다). ② 그 건을 DB에 넣고 트랜잭션이 끝나기를 기다린다. ③ 옛 필드에서 그 건을 뺀다 | ①과 ② 사이: 옛 필드에 남아 다음 사이클이 DB로 가져간다. ②와 ③ 사이: DB와 옛 필드에 함께 남는다. 키가 같아 DB에는 하나다 |
| 사이클 | ① 목록 ② DB 읽기(옛 필드에서 DB에 없는 건 넣기, DB 식별자 만들기와 한 트랜잭션) ③ 받기 ④ 받은 건을 DB에 넣기 ⑤ 동기화 문서 병합과 저장(사이에 기다림 없음) ⑥ 파일 기록 저장(체크섬, 기준 해시, DB 식별자) ⑦ 올리기 | ④ 뒤에 멈추면 DB에는 건이 있고 체크섬은 적지 않았다. 다음 사이클이 같은 파일을 다시 받아 다시 넣는다. 같은 건은 하나다 |
| 두 탭 | 사이클은 동기화 잠금으로 하나씩 돈다. 장을 세는 일은 잠금 없이 다른 탭의 사이클과 겹친다 | 사이클의 ② 뒤에 센 건은 그 사이클이 올릴 데이터에 없다. 그해 파일의 데이터 해시가 기준 해시와 달라 다음 사이클에 올라간다(해석 4) |

## 크기와 요청 수

- 한 건은 옛 형식으로 26자쯤이다. 73권을 한 번 다 읽으면 1,328건이고, 드라이브의 파일이 35KB쯤, Safari 기기 저장소가 70KB쯤 는다(`topics/sync.md` known-issues §33). ADR-078의 새 형식은 40자쯤이고, 날마다 전례독서까지 읽으면 한 해 2,000건, 80KB쯤이다(ADR-078 §4).
- 동기화 문서는 5단계부터 장을 세도 커지지 않는다. Safari는 한글이 든 문자열을 한 글자 2바이트로 세므로(`store-v2.js`의 저장 예산 주석), 날마다 읽는 사람(한 해 2,000건, 이 단계의 옛 형식으로 26자쯤)은 한 해에 100KB쯤을 덜 쓴다. 5단계 전의 건은 남는다.
- DB는 건마다 레코드 하나(키는 건의 JSON, 값은 건)다. 한 해 2,000건이면 수백 KB로 어림한다(재지 않았다). 할당량은 디스크의 60%쯤이다.
- 드라이브 요청은 평소에는 바뀌지 않는다. 업데이트한 뒤 첫 사이클과 DB 식별자가 달라진 사이클에만 읽은 때의 기록 파일(기기마다 해마다 하나)과 `sync.json`을 다시 받고 자기 기록 파일을 다시 올린다. 기기 둘이 두 해를 썼으면 받기 넷쯤과 올리기 둘쯤이다(올리기 하나 1.8-3.6초, 설계 「구현 전에 확인할 것」).
- 앞 빌드 탭과 함께 열린 동안에는 앞 빌드 탭이 사이클마다 모든 파일을 받고 올리고, 5단계 탭은 읽은 때의 기록 파일과 `sync.json`을 받는다(해석 8).
- DB 작업은 목록을 받은 사이클마다 읽기-쓰기 트랜잭션 하나(DB 읽기)와, 받은 건이 있으면 넣기 하나다. 바뀐 것이 없는 받기만 하는 동기화는 목록을 받지 않으므로 DB도 열지 않는다(`cycle.js run`의 0단계). 장을 셀 때마다 DB 넣기 하나와 동기화 문서 저장 하나가 는다.
- DB를 열지 못하거나 받은 건을 넣지 못하는 동안에는 `sync.json`을 사이클마다 다시 받고, 받기만 하는 동기화가 페이지 토큰을 남기지 않아 매번 목록을 받는다(해석 7).
- 모든 건을 읽는 시간은 재지 않았다(「먼저 확인할 것」).

## 사용자가 정할 것

정했다. 1은 ①이다(사용자 결정 2026-12-16, `docs/pending-decisions.md` 3-31에서 옮겼다).

1. **DB가 저장 공간이 모자라 받은 건을 넣지 못할 때 알릴지**
   - 지금: 동기화 문서가 저장 공간이 모자라 병합 결과를 받지 못하면 「저장 공간이 부족합니다. 불필요한 북마크를 지워야 동기화할 수 있습니다.」를 한 번 띄운다(`state-machine.js`, ADR-015 D7). 장을 센 기록의 저장이 거절되면 알리지 않는다(known-issues §35).
   - ① 알리지 않고 동기화 기록(`LOG_DB_FAIL`)에만 남긴다(권고). 이 기기의 새 건은 옛 필드에, 다른 기기의 건은 드라이브에 남아 잃는 것이 없다. 읽은 때의 기록을 보이는 화면도 아직 없다. 그동안 다른 기능은 그대로 동기화한다(해석 5, 7). IndexedDB와 `localStorage`의 할당량은 따로라, 북마크 저장의 안내가 먼저 뜬다고 볼 수는 없다.
   - ② 지금의 안내를 그대로 한 번 띄운다. 다만 북마크를 지워도 디스크는 비지 않아 글이 맞지 않는다.
   - ③ 새 글을 한 번 띄운다. 예: 「기기 저장 공간이 부족해 읽은 기록을 저장하지 못했습니다.」
   - 예: 아이폰 저장 공간이 거의 찬 상태에서 다른 기기가 읽은 장이 들어오면 ①은 아무것도 보이지 않고, ②와 ③은 스낵바가 한 번 뜬다.

## 먼저 확인할 것

1. **아이폰에서 DB의 모든 건을 읽는 시간.** 사이클은 목록을 받을 때마다 DB의 모든 건을 읽는다(해석 4). 건 수에 비례하는 이 시간을 실제 아이폰에서 재지 않았다. WSL의 Playwright WebKit은 죽어서 아이폰 엔진으로 잴 수 없다.
   - 재는 법: dev 주소의 「드라이브 확인」(`js/app/drive-check.js runDbCheck`, 작업 6b)이 시험 DB(`bible-check-idb`)를 만들어 옛 형식의 건 2,000, 10,000, 20,000개를 한 트랜잭션으로 넣고, 작업 2의 `snapshot` 코드 그대로(`readingLog._snapshotIn`) 시간을 세 번씩 잰 뒤 DB를 지운다. 첫 번째는 DB 식별자를 만들고 옛 필드의 건 다섯을 넣는 일까지 잰다. 잰 뒤 식별자와 넣은 건이 남았는지도 본다. 홈 화면 앱과 Safari 탭에서 한 번씩 한다. 「드라이브 확인」은 드라이브에 연결한 기기에서만 시작한다.
   - 판단: 10,000건(날마다 읽는 사람의 다섯 해)의 세 번 가운데 가장 긴 시간이 200ms 이하면 그대로 둔다. 넘으면 사이클이 올릴 해의 건만 키 범위로 읽는다. 키가 `[`와 시각으로 시작하고 2001-2286년의 시각은 열 자리라 사전순이 시각순이다. 이 판단은 작업 1-5의 인터페이스를 바꾸지 않는다.
   - 재는 기능이 dev에 있어야 하므로, 구현 PR을 dev에 배포한 뒤 운영에 배포하기 전에 잰다(작업 6b를 더할 때 정함, 2026-12-16). 처음에는 dev에 배포하기 전에 재기로 했다.

## 전체 제약

- **드라이브:** 파일 이름, 본문, `schemaVersion`, 병합 규칙, 요청 종류를 바꾸지 않는다. `reading-log` 파일은 지금처럼 이 기기가 아는 모든 건을 센 시각의 UTC 해마다 담는다(`drive-files.js ownFiles`). 자기 기록 파일은 늘 받아 합친 뒤에만 덮어쓴다.
- **기기 저장소:** `localStorage`에 새 키를 더하지 않는다. 옛 필드는 지우지 않는다(설계 「앞 버전으로 되돌린 뒤」). 바뀌는 것은 문서 해시의 표기(`s5:`, 해석 9), 파일 기록의 `v`(2)와 새 필드 `logDbId`(해석 6, 8)다.
- **DB:** `bible-user-data` 버전 1이다. 저장소는 `reading-log`(키는 건의 JSON 문자열, 값은 건), `meta`(키 `"db"`에 DB 식별자), `uploaded`(3단계가 쓴다, 해석 10) 셋이다. 자동 키, 인덱스, 커서를 쓰지 않는다. 이 DB를 지우는 코드는 없다. dev 주소의 「드라이브 확인」은 같은 저장 구조의 시험 DB(`bible-check-idb`)를 만들어 재고 그 DB만 지운다(「먼저 확인할 것」 1). DB는 계정마다 나누지 않는다(ADR-082 §1).
- **동기화 기록:** 새 기록은 `LOG_DB_FAIL`(어디서(`at`: `snapshot`, `put`, `move`), 오류 이름(`reason`). 성공할 때까지 한 번)과 `LOG_DB_RESET`(DB 식별자가 달라 기록 파일을 다시 받는다)이다. 건의 내용, 기기 식별자, DB 식별자는 적지 않는다(ADR-077 §5).
- **화면 글:** 바꾸지 않는다.
- **문서, 커밋, 검증, 새 스크립트의 등록:** 2단계 계획(`docs/archive/design/drive-sync-redesign-stage2-plan.md`)의 「전체 제약」과 같다. `reading-log.js`는 `index.html`에서 `drive-book.js` 뒤, `cleanup.js` 앞에 두고(`js/idb.js`는 `defer`라 그보다 먼저 실행된다), `sw.js`의 `SHELL_FILES`와 `docs/architecture.md` §4의 모듈 표에 넣는다.

## 해석과 판단

설계, ADR-078, ADR-081이 정하지 않았거나 5단계 계획으로 넘긴 것을 이렇게 정했다(Claude 판단, 2026-12-16). 구현 PR의 작업 7이 설계와 ADR에 옮긴다.

1. **DB가 기준이고, 옛 필드는 지우지 않는다.** 5단계 뒤로 이 기기가 아는 모든 건은 DB에 있다. 옛 필드에는 5단계 전의 건, 앞 버전이나 앞 빌드 탭이 더한 건, DB가 아직 받지 않은 새 건이 있다. 옛 필드를 지우지 않는 것은 설계 「앞 버전으로 되돌린 뒤」와 `docs/design/verse-reading-progress.md` §7이 정했다. 기기 안의 두 번째 사본이기도 하다. 옛 필드를 비우는 일은 범위 밖이다(그 문서 §7의 남은 일).
2. **새 건은 옛 필드에 먼저 저장하고, DB가 받은 뒤 옛 필드에서 뺀다.**
   - `countVisit`은 지금처럼 장 횟수와 새 건을 한 번에 저장한다(`addReadLog`, `saveReading`). 그다음 `readingLog.moveEntry(entry)`가 그 건을 DB에 넣고, 트랜잭션이 끝나면 `syncStoreV2.dropLogEntry(entry)`로 옛 필드에서 그 건만 뺀다.
   - 까닭: 장 횟수와 건이 지금처럼 한 저장에 들어간다. #919와 `verse-reading-progress.md` §7은 장 횟수를 저장한 뒤 DB에 쓰고 DB가 실패할 때만 옛 필드에 썼다. 그 사이에 페이지가 닫히면 장 횟수만 남고 건을 잃는다. 이 차례에서는 DB가 실패할 때 할 일이 따로 없다. 건이 옛 필드에 그대로 있다.
   - ADR-078 「검토한 대안」은 기록을 동기화 문서에 두는 안을 채택하지 않았다. 새 건은 DB가 받을 때까지(보통 몇 밀리초)만 옛 필드에 있으므로 동기화 문서는 커지지 않는다.
   - 대가: 장을 셀 때마다 동기화 문서 저장이 한 번 는다. 장은 몇 분에 한 번 센다.
3. **옛 필드 가져오기는 사이클의 DB 읽기와 한 트랜잭션이다.** `snapshot(legacy)`가 옛 필드의 건 가운데 DB에 없는 것을 넣고, DB 식별자와 모든 건을 읽는다. 「옮기기를 마쳤다」는 표시를 두지 않는다(known-issues §34). #919의 페이지 기억(`_importedLegacy`)도 두지 않는다. 앱을 열 때는 가져오지 않는다. 지금 DB를 읽는 곳이 사이클뿐이라서다. DB를 읽는 화면을 더하는 ADR-078의 2단계가 앱을 열 때의 가져오기를 함께 더한다.
4. **받은 건은 DB에만 넣고, 자기 기록 파일은 DB로 만든다.**
   - 사이클이 합치는 모든 출처(다른 기기와 자기의 `reading-log` 파일은 뒷부분과 상관없이, 모든 `sync.json`, 읽기 기록에 `log`가 든 그 밖의 문서)에서 `reading.log`의 건을 떼어 낸다(`splitLog`). 떼어 낸 건은 DB에 넣고(`putMany`), 남은 문서만 지금의 병합(`mergeAll`)에 넣는다. 그래서 병합으로 옛 필드가 커지지 않는다. `verse-reading-progress.md` §7은 옛 버전 기기의 건이 옛 필드를 거쳐 들어오게 병합 규칙을 그대로 두었다. 재설계에서는 그 건이 `sync.json`과 기기마다의 파일로 들어오고, 둘 다 이제 DB로 간다.
   - 자기 기록 파일은 `ownFiles(doc, deviceId, log)`로 만든다. `log`는 사이클이 ②에서 읽은 DB의 건과 받은 건을 메모리에서 합친 것(`mergeLog`)이다. 동기화 문서의 옛 필드는 파일에 쓰지 않는다.
   - 병합 뒤의 기록은 DB를 다시 읽지 않고 메모리에서 계산한다. DB를 읽은 뒤 저장하기 전에 센 건(이 탭이나 다른 탭)을 병합 결과로 착각하지 않게 하려는 것이다. 다시 읽으면 그 건까지 기준 해시가 되어, 그해에 다른 변경이 있을 때까지 올라가지 않는다. 메모리에서 계산하면 그해 파일의 데이터 해시가 기준 해시와 달라 다음 사이클에 올라간다(지금의 기준 해시 규칙, 설계 「동기화 한 번의 차례」).
   - 다른 기기의 건을 합친 것만으로는 올리지 않는다(ADR-081 §3). 기준 해시 규칙이 그대로다.
5. **받은 건을 DB에 넣은 뒤에 문서를 병합해 저장하고, 체크섬은 둘 다 저장한 뒤 적는다.**
   - 차례는 DB 넣기(기다린다), 문서 읽기와 병합과 저장(사이에 기다림 없음), 체크섬과 기준 해시와 DB 식별자 적기, 파일 기록 저장이다.
   - DB 넣기가 거절되면(`LOG_DB_FAIL`, `at: "put"`) 그 사이클은 해석 7의 「기록을 DB에 넣지 못한 사이클」이다. 받은 읽은 때의 기록 파일과 `sync.json`의 체크섬은 적지 않고, 자기 기록 파일은 올리지 않는다. 문서의 나머지(북마크, 설정, 읽던 위치, 장 횟수)는 병합해 저장하고, 그 기능의 파일은 체크섬을 적고 올린다. 한 기능의 저장 공간 문제로 다른 기능의 동기화를 멈추지 않는다.
   - DB가 먼저인 까닭: 넣기가 되었는지 안 뒤에 어느 파일의 체크섬을 적을지 정한다. 문서를 먼저 저장하고 기록의 체크섬까지 적은 뒤 DB가 실패하면, 그 건은 문서에도 DB에도 없는데 다시 받지 않는다.
6. **DB 식별자로 DB의 상태를 검증한다**(설계 「범위 밖과 남은 일」의 5단계).
   - 무엇을: DB는 `meta` 저장소에 식별자 하나를 둔다. `snapshot`의 트랜잭션이 없을 때만 만들고(`drive-book.js`의 `gen`처럼 `crypto`로 만든 임의의 값) 덮어쓰지 않는다. 파일 기록은 `logDbId`에 「읽은 때의 기록에 대해 적어 둔 것을 어느 DB를 두고 적었는지」를 둔다.
   - 언제: 목록을 받은 모든 사이클에서, 목록을 받은 직후 받을 파일을 정하기 전에 본다.
   - 무엇과: `logDbId`가 없거나(`v: 1` 기록, 새 기록) DB 식별자와 다르면 읽은 때의 기록에 대해 적어 둔 것을 버린다. 자기 기록 파일의 `own`과 `base`, `reading-log` 종류인 다른 파일(어느 기기든, 뒷부분과 상관없이)과 `sync.json`의 `others` 항목이다. `LOG_DB_RESET`을 남기고 `logDbId`를 DB 식별자로 바꾼다.
   - 「자기 파일까지 기록 파일을 모두 다시 받는다」의 뜻: 적어 둔 것이 없는 자기 파일이 목록에 있으면 받아 합치고 `forced`에 넣는다(설계 「복원한 기기」 표의 첫 줄). 받지 못하면 확인하지 못한 파일이라 올리지 않는다(`cycle.js run`의 `unconfirmed`). 적어 둔 것이 없는 다른 파일과 `sync.json`은 받는다. 그래서 비워진 DB로 자기 기록 파일을 덮어쓰는 차례가 코드에 없다.
   - 다른 기기의 파일까지 다시 받는 까닭: 4단계의 정리는 그 기기의 체크섬을 합쳐 저장했다고 적어 두었을 때만 그 기기의 파일을 지운다(4단계 계획 「지우는 조건」 3). 그 뜻이 「그 건이 이 DB에 있다」인데, DB가 비워지면 사실이 아니다.
   - 건 수나 건의 지문으로 검증하지 않는 까닭: 건 수는 비워진 뒤 첫 사이클 전에 센 장으로 다시 늘 수 있다. #919의 지문은 지문이 없을 때 저장한 버전을 믿었다(#919 중요 지적 2). 여기서는 식별자가 없으면 믿지 않는다.
   - 확인하지 못하는 것: 개발자 도구로 레코드 몇 개만 지운 DB다. 범위 밖으로 둔다.
7. **기록을 DB에 넣지 못한 사이클은 자기 기록 파일을 올리지 않고, 받은 기록 파일과 `sync.json`의 체크섬을 적지 않는다.** DB를 읽지 못한 사이클과 받은 건을 넣지 못한 사이클(해석 5)이 이것이다. 다른 기능의 동기화는 그대로 한다.
   - `snapshot`이 거절되면 `LOG_DB_FAIL`(`at: "snapshot"`)을 남긴다. 넣을 곳이 없으므로 다른 기기의 기록 파일은 목록의 파일로 기억하되 받지 않고, 적어 둔 것을 그대로 둔다. `sync.json`은 받아 `splitLog`로 읽은 때의 기록을 뺀 나머지만 합치고, 체크섬은 적지 않는다. 2.3.19까지의 기기가 쓴 북마크와 설정은 이 사이클에도 들어온다. 자기 기록 파일(적어 둔 이름, 목록의 이름, 올해 파일의 이름)은 확인하지 못한 파일(`unconfirmed`)로 세어 올리지 않는다. 그래서 `pending`이 비지 않아 「파일도 삭제」는 확인하지 못한 것으로 끝나고, 받기만 하는 동기화는 페이지 토큰을 남기지 않는다. 정리하지 않는다. `sync.json`이 목록에 있으면 `legacyUnmerged`로 센다.
   - 다른 기기의 기록 파일이나 `sync.json`이 그 사이클에 사라졌으면 적어 둔 자기 기록 파일 이름을 모두 `forced`에 넣는다. 지금은 사라진 것을 본 사이클만 자기 파일을 다시 올리게 하므로, 넣지 않으면 그 일이 없어진다.
   - 옛 필드로 파일을 만들지 않는 까닭: 옛 필드에는 DB에만 있는 건이 없어, 자기 기록 파일을 줄여 올리게 된다. `sync.json`의 체크섬을 적지 않는 까닭: 그 건을 넣지 못했는데 체크섬을 적으면 다시 받지 않고, 정리가 그 파일을 지울 수 있다.
   - **`indexedDB`가 없는 브라우저는 4단계처럼 동작한다.** `window.indexedDB`가 정의되지 않았으면 DB가 생길 수 없어 DB에만 있는 건도 없다. 그런 페이지는 `snapshot`과 `moveEntry`를 부르지 않고, 받은 건을 지금의 병합대로 옛 필드에 합치고, 기록 파일을 옛 필드로 만든다. `indexedDB`가 있는데 열기가 실패하는 경우(사생활 보호 창, 버전 문제)는 DB에 건이 있을 수 있어 이 규칙을 쓰지 않는다.
   - 대가: DB를 열지 못하는 동안 이 기기의 새 건은 드라이브에 올라가지 않고, 「파일도 삭제」는 확인하지 못한 것으로 끝난다. `sync.json`을 사이클마다 다시 받고, 받기만 하는 동기화가 페이지 토큰을 남기지 않아 매번 목록을 받는다(「크기와 요청 수」).
8. **파일 기록은 `v: 2`로 적는다.** 앞 빌드의 `drive-book.js wellFormed`는 `v === 1`만 읽으므로, 5단계가 적은 기록을 빈 기록으로 읽는다. 빈 기록으로 시작한 앞 빌드는 자기 파일까지 모두 받아 옛 필드에 합친 뒤 모두 올린다. 앞 빌드 탭에 필요한 것이 바로 이것이다. 5단계는 `v: 1`과 `v: 2`를 모두 읽고, `v: 1`이면 `logDbId`가 없어 해석 6이 기록 파일에 대해 적어 둔 것을 버린다. 4단계 해석 17은 2.3.21과 4단계가 같은 기록을 이어 쓰게 맨 위 필드를 그대로 두었다. 5단계가 기록 파일에 대해 적어 둔 것은 옛 필드로 파일을 만드는 빌드에는 맞지 않으므로 여기서 나눈다. ADR-081 §8의 「지금 키의 형식은 바꾸지 않는다」는 앞 버전이 데이터를 읽는 키(동기화 문서, 설정, 읽던 위치)를 지키려는 것이다. 이 기록은 적어 둔 것일 뿐이고, 같은 절이 앞 버전에게 이 기록을 버리게 한다. 빈 기록으로 읽히는 것은 그 결과와 같다. 대가: 두 탭이 함께 열린 동안 앞 빌드 탭은 사이클마다 모든 파일을 받고 올린다.
9. **문서 해시는 `s5:`로 적고, `s2:`와 `s5:`를 모두 받아들인다.**
   - 설계 「앞 버전으로 되돌린 뒤」와 ADR-081 §8대로 앞 버전과 다른 표기로 적는다. 앞 버전은 앱을 열 때 해시가 다르다고 판단해 파일 기록을 지우고(`drive-book.js`를 불러올 때), 자기 기록 파일까지 받아 합친 뒤 모든 파일을 올린다. 표기가 같으면 앞 버전은 적어 둔 체크섬을 믿고 자기 기록 파일을 받지 않아, 옛 필드로 그 파일을 덮어쓴다(PR #928 리뷰).
   - 5단계가 `s2:`를 받아들이는 까닭: `s2:`는 2.3.20부터의 빌드가 문서를 저장한 것이고, 그 빌드들은 저장한 문서와 맞는 파일 기록을 적는다. 그래서 기록을 그대로 두고 해석 6이 기록 파일만 다시 받게 한다. 해시가 없거나 다른 표기면 지금처럼 기록을 지운다. 이렇게 하면 업데이트한 모든 기기가 모든 파일을 다시 받고 올리는 일을 피한다.
   - 앞 버전은 4단계와 #969를 담은 운영 버전이라고 본다. 5단계를 4단계와 함께 한 번에 운영에 배포하면 앞 버전은 2.3.21인데, 문서 해시의 표기, `wellFormed`, 받지 못한 자기 파일을 올리지 않는 규칙이 같다(태그 `2.3.21`에서 확인). 되돌려도 잃지 않게 보장하는 범위는 바로 앞 운영 버전까지다(ADR-081 §8). 기기마다의 파일을 모르는 2.3.19까지로 되돌리면 그 빌드는 옛 필드만 읽는다.
10. **DB 버전 1에서 3단계의 저장소까지 만든다.** `uploaded` 저장소를 지금 비워 둔 채 만든다. 나중 빌드가 DB 버전을 올리면 5단계로 되돌렸을 때 DB를 열 수 없다(`VersionError`). 3단계 계획 해석 12는 3단계가 먼저이고 5단계가 버전을 2로 올린다고 보았다. 차례가 바뀌었으므로(사용자 결정 2026-12-15) 3단계는 이 DB 정의(`USER_DATA_DB`)를 그대로 쓴다.
11. **두 탭과 동기화 잠금.** 사이클은 지금처럼 동기화 잠금 안에서 하나씩 돈다. 장을 세는 일(`moveEntry`)은 잠금 밖에서 어느 탭에서든 한다. DB의 읽기-쓰기 트랜잭션은 브라우저가 탭 사이에서도 하나씩 실행하고, 키가 건의 JSON이라 같은 건을 두 번 넣어도 하나다. DB 식별자는 `snapshot`의 한 트랜잭션에서 읽고 없을 때만 쓰므로 두 탭이 동시에 만들어도 하나다. 사이클 도중에 센 건은 해석 4대로 다음 사이클에 올라간다. 다른 곳의 버전 올리기를 기다리는 열기는 10초 뒤 실패하고, 버전 올리기가 요청되면 `js/idb.js`가 연결을 닫아 그 뒤의 작업이 실패한다. 둘 다 DB를 읽지 못한 사이클이나 `moveEntry`의 실패다.
12. **정리(4단계)는 DB를 읽고 받은 건을 넣은 사이클에서만 한다.** 해석 5와 7의 사이클은 정리하지 않는다. 정리할 기기의 기록 파일은 해석 6이 보장하는 DB에 그 건이 있을 때만 「합쳐 저장했다」로 적혀 있다. 옮겨 담을 자기 기록 파일(모든 해 파일)은 DB로 만든다. 다른 기기가 이 기기를 정리하는 것은 바뀌지 않는다. 「파일도 삭제」는 지금처럼 보통 사이클을 먼저 실행하고, DB는 지우지 않는다(ADR-082 §1: 연결을 해제해도 기기의 데이터를 지우지 않는다).
13. **DB는 계정마다 나누지 않는다**(ADR-082 §1). 파일 기록은 계정마다라, 다른 계정으로 로그인하면 기록이 비어 `logDbId`도 없고 모든 파일을 받는다. DB의 건은 그 계정의 자기 파일로 올라간다. 설계 「기기 안의 저장」의 `reading-log` 행은 나누는 단위를 「계정」으로 적었는데 ADR-082 §1과 맞지 않는다. 작업 7이 「기기」로 고친다.
14. **알리지 않는다.** DB 실패는 동기화 기록에만 남긴다(「사용자가 정할 것」의 1, 권고 ①). 동기화 실패로 알리지도 않는다. 다른 기능의 동기화는 끝났고 건은 기기에 있다.
15. **앞 버전 시험의 대상은 5단계를 배포할 때의 운영 버전이다.** 시험은 마지막 정식 태그로 한다(`tests/README.md` 「앞 버전과 함께 쓰는 시험」). `_old_stage()`는 `js/sync/reading-log.js`가 있으면 5를 돌려주고(`cleanup.js`보다 먼저 본다), 이 단계의 시험 셋은 앞 버전이 2-4단계일 때만 실행한다(`_needs_old_stage_before_db`). 처음에는 「2단계 이상」으로 정했지만, 5단계 빌드가 앞 버전이 되면 시험의 전제(옛 필드의 건과 `v: 1` 기록)가 없어 건너뛰지 않고 실패하므로 위 끝을 두었다(작업 6 리뷰, 2026-12-16).

## 넘겨받은 것의 판정

설계 「범위 밖과 남은 일」의 5단계, `docs/design/drive-sync-redesign-plan.md` 「다음 단계」의 5단계, 닫은 PR #919의 닫는 댓글(2026-12-13), ADR-078에서 넘겨받은 것이다.

| 넘겨받은 것 | 판정 | 까닭 |
| --- | --- | --- |
| IndexedDB만 비워진 기기가 빈 DB로 자기 기록 파일을 덮어쓰지 않게 검증하고 다시 받는다(설계 「범위 밖과 남은 일」) | 범위 안(작업 4, 5) | 해석 6 |
| #919의 DB 코드와 시험을 가져다 쓴다(계획 「다음 단계」) | 범위 안(작업 2) | 가져다 쓰는 것: DB 정의, 키를 건의 JSON으로 두기, 한 트랜잭션의 `putMany`, 가짜 IndexedDB의 `getAll`, `js/idb.js`와 `store-v2.js`를 함께 한 `vm` 컨텍스트에서 불러오는 `loadReadingLog`. 버리는 것: 드라이브 파일 맞추기(`syncFile`, 2단계의 사이클이 한다), 저장한 버전과 지문(`bible-drive-log-versions`, `_covered`), 페이지 기억(`_importedLegacy`), DB가 실패할 때 옛 필드에 쓰기(해석 2) |
| ADR-078 1단계 계획을 이 단계에 맞게 다시 쓴다(계획 「다음 단계」) | 이 계획 | 옛 계획은 보관 폴더로 옮겼다 |
| #919 중요 지적 1: 적어 둔 것(`_covered`)이 앱을 다시 열어도 이어져, 다른 탭이나 복원한 기기가 덮어쓴 자기 파일을 다시 올리지 않았다 | 해당하지 않는다 | 5단계에는 「어느 건이 어느 파일에 있다」는 기록이 없다. 자기 파일이 적어 둔 체크섬과 다르면 받아서 보낸 해시와 비교하고(2단계 「복원한 기기」), 자기 파일은 DB의 모든 건으로 만들어 기준 해시와 다르면 올린다. 시험은 작업 5의 102 |
| #919 중요 지적 2: 지문이 없으면 저장한 버전을 믿어, IndexedDB만 지워진 기기가 다른 기기의 파일을 다시 받지 않았다 | 범위 안(해석 6) | DB 식별자가 없거나 다르면 믿지 않는다. 시험은 작업 5의 100, 101 |
| #919의 덜 중요한 지적 둘(올린 뒤 요청 하나 더, 같은 이름의 자기 파일) | 해결됨(2단계) | 올리기 응답의 `version`과 `md5Checksum`을 적고, 같은 이름이 둘인 자기 파일은 「복원한 기기」 표의 마지막 줄이 처리한다 |
| 앞 버전으로 되돌린 기기가 올림 전의 `verses`와 올림 뒤의 장 횟수를 함께 받으면 같은 읽기를 두 번 센다(설계 「범위 밖과 남은 일」의 ADR-078 구현) | 범위 밖 | `verses`와 올림은 ADR-078의 2단계다. 5단계는 장 횟수, 멈춘 곳, `progress` 파일을 바꾸지 않는다. 그 단계의 계획이 호환 규칙과 시험을 정한다 |
| 옛 필드를 비우는 일(`verse-reading-progress.md` §7) | 범위 밖 | 그 문서의 남은 일 그대로다. 옛 버전의 기기가 없어지고 앞 버전이 5단계 뒤의 버전이 된 뒤 정한다 |
| DB는 3단계가 버전 1로 만들고 5단계가 2로 올린다(3단계 계획 해석 12) | 바꾼다(해석 10) | 차례가 바뀌었다. 3단계 계획은 다시 시작할 때 고친다(계획 「다음 단계」의 3단계) |
| 읽기 기록을 파일로 내보내고 가져오기(`topics/sync.md` 「남은 일」) | 범위 밖 | 화면과 파일 형식을 정해야 한다. 5단계 뒤에는 DB를 읽어 만든다 |
| 설계 「기기 안의 저장」의 `reading-log` 행이 나누는 단위를 「계정」으로 적었다 | 범위 안(작업 7) | ADR-082 §1과 맞지 않는다(해석 13) |

## 검토할 곳

시험이 다루지 않으면 실제 기기에서 문제가 되기 쉬운 경우 다섯이다. 줄마다 맡은 시험을 적었다.

1. **자기 기록 파일을 줄여 올리는 경우.** DB가 비워졌을 때, DB를 읽지 못할 때, `v: 1` 기록과 `s2:` 해시를 읽을 때, 앞 빌드 탭이 함께 열려 있을 때(작업 4의 `drive-book` 시험, 작업 5의 99-104, 작업 6의 `test_old_tab_beside_a_new_tab_keeps_new_reads`).
2. **새 건을 잃는 경우.** 장을 센 뒤 DB에 넣기 전에 닫힘, DB 실패, 사이클 도중에 센 건(작업 2의 `moveEntry` 시험, 작업 5의 105, 106).
3. **옛 필드가 다시 커지는 경우.** 다른 기기의 기록 파일, `sync.json`, `log`가 든 읽기 기록을 병합할 때, DB에 넣은 뒤 빼기를 놓칠 때(작업 1, 작업 5의 96-98).
4. **정리가 DB에 없는 건의 파일을 지우는 경우.** DB 식별자가 다를 때, DB를 읽지 못할 때, 받은 건을 넣지 못했을 때(작업 5의 107).
5. **되돌리기와 다시 올라오기.** 앞 버전이 `s5:`와 `v: 2`를 읽을 때, 다시 올라와 `s2:`와 `v: 1`을 읽을 때(작업 1과 작업 4의 해시와 기록 시험, 작업 6의 앞 버전 시험).

---

### 작업 1: 문서 해시와 옛 필드(`store-v2.js`)

**파일:**
- 고침: `js/sync/store-v2.js`, `js/types.d.ts`
- 시험: `tests/unit/store-v2.test.js`

**인터페이스(`window.syncStoreV2`에 더하거나 바꾸는 것):**
- `saveLocal`은 해시를 `s5:` 표기로 적는다. `docHashMatches()`는 `s2:`와 `s5:` 표기를 모두 받아들인다(해석 9).
- `isLogEntry(x): x is ReadingLogEntry`, `mergeLog(a, b): ReadingLogEntry[]`: 지금의 `_isLogEntry`와 `_mergeLog`를 내놓는다.
- `splitLog(doc: SyncDoc): { doc: SyncDoc, log: ReadingLogEntry[] }`: `reading.log`를 뺀 사본과 그 필드의 형식이 맞는 건이다. 받은 문서는 바꾸지 않는다(해석 4).
- `dropLogEntry(entry: ReadingLogEntry): SaveOutcome | null`: 옛 필드에서 JSON이 같은 건만 빼고 저장한다. 없으면 `null`이다(해석 2).

- [ ] **1단계: 실패하는 시험을 쓴다.**
  - `saveLocal writes the doc hash as s5:`(지금의 `s2:` 시험을 고친다)
  - `docHashMatches takes a doc hashed s2: by an earlier build or s5:, and no other notation`
  - `splitLog gives a copy without reading.log and that field's well-formed entries; the doc given stays as it was; a doc with no log gives none`
  - `dropLogEntry takes that one entry out of the old field and saves; the other entries and the counts stay; null when it is not there`
  - `dropLogEntry saves nothing on a page that may not write the account's data`
  - `mergeReading keeps the local old field when the other side has no log`(검토할 곳 3)
- [ ] **2단계: 실행해 실패를 확인한다.** `node --test tests/unit/store-v2.test.js`
- [ ] **3단계: 구현한다.**
- [ ] **4단계: 실행해 통과를 확인한다.** `npm run typecheck && node --test tests/unit/*.test.js`. `drive-book.test.js`와 `cycle.test.js` 14의 문서 해시 기대값이 `s2:`이면 함께 고친다.
- [ ] **5단계: 커밋한다.** `feat: 문서 해시 표기와 옛 필드의 읽은 때의 기록 다루기`

### 작업 2: 사용자 자료 DB 모듈(`reading-log.js`)과 가짜 IndexedDB

**파일:**
- 새로: `js/sync/reading-log.js`, `tests/unit/reading-log.test.js`
- 고침: `tests/unit/harness.js`, `js/types.d.ts`, `js/idb.js`(머리 주석의 DB를 쓰는 모듈 목록), `index.html`, `sw.js`

**인터페이스(`window.readingLog`):**
- `USER_DATA_DB: IdbSpec`: `{name: "bible-user-data", version: 1, upgrade}`. `upgrade`는 없는 저장소 `reading-log`, `meta`, `uploaded`를 만든다(해석 10).
- `putMany(entries: unknown[]): Promise<void>`: 형식이 맞는 건(`syncStoreV2.isLogEntry`)을 건의 JSON을 키로 한 트랜잭션에 넣는다. DB를 열지 못하거나 커밋이 실패하면 거절한다.
- `moveEntry(entry: ReadingLogEntry): Promise<boolean>`: 건을 넣고 트랜잭션이 끝나면 `syncStoreV2.dropLogEntry(entry)`를 호출한다. 둘 다 되면 `true`다. 실패하면 `LOG_DB_FAIL`(`at: "move"`)을 성공할 때까지 한 번 남긴다. 거절하지 않는다(해석 2).
- `snapshot(legacy: unknown): Promise<{ id: string, entries: ReadingLogEntry[] }>`: `reading-log`와 `meta`의 읽기-쓰기 트랜잭션 하나에서 DB 식별자를 읽고(없으면 만든다), `legacy`의 형식이 맞는 건 가운데 DB에 없는 것을 넣고, 모든 건을 읽는다. 건은 병합의 차례(`syncStoreV2.mergeLog`)이고 건이 아닌 값은 뺀다. 실패하면 거절한다(해석 3, 6).
- `all(): Promise<ReadingLogEntry[]>`: 읽기 전용으로 모든 건을 병합의 차례로 읽는다. 시험과 ADR-078 2단계가 쓴다.
- `hasIndexedDB(): boolean`: 그 페이지에 `indexedDB`가 정의되어 있는지다. 거짓이면 사이클과 `countVisit`이 DB를 쓰지 않고 4단계처럼 옛 필드로 동작한다(해석 7).

**하네스:**
- 가짜 IndexedDB(`makeFakeIndexedDB`)에 `getAll`, 저장된 버전보다 낮은 버전으로 열면 `VersionError`, DB 이름마다 열기를 실패하게 하는 `_failOpens(name)`과 `_allowOpens(name)`을 더한다. #919의 `getAll`을 가져온다.
- `loadReadingLog({ initialStorage, fakeDb })`: `js/idb.js`, `store-v2.js`, `reading-log.js`를 한 `vm` 컨텍스트에서 불러온다(#919의 것에서 드라이브 부분을 뺀다). `fakeDb`를 넘기면 같은 DB를 쓰는 다른 탭이다.

- [ ] **1단계: 실패하는 시험을 쓴다.**
  - `USER_DATA_DB is bible-user-data version 1 and makes reading-log, meta and uploaded`
  - `putMany keeps each well-formed entry once under its JSON text and skips the rest`
  - `putMany rejects when the DB cannot be opened or the commit fails`
  - `moveEntry puts the entry, then takes it out of the old field; the count saved with it stays`(검토할 곳 2)
  - `moveEntry leaves the entry in the old field when the DB fails, logs LOG_DB_FAIL once, and never rejects`(검토할 곳 2)
  - `snapshot makes the DB id once; two tabs reading at once get one id`
  - `snapshot puts the old field's entries the DB lacks and gives every entry in merge order; an entry already there is not put again`
  - `snapshot of a DB emptied since gives a new id`
  - `snapshot rejects when the DB cannot be opened, and with VersionError for a DB a later build raised`
  - `all gives the entries in merge order and leaves out values that are no entry`
  - `hasIndexedDB is false on a page with no indexedDB, and moveEntry there neither logs nor touches the old field`
- [ ] **2단계: 실행해 실패를 확인한다.** `node --test tests/unit/reading-log.test.js`
- [ ] **3단계: 구현한다.** 두 저장소의 트랜잭션은 `bibleIdb.withDB`와 `done`으로 연다(`withStore`는 저장소 하나다).
- [ ] **4단계: 실행해 통과를 확인한다.** `npm run typecheck && node --test tests/unit/*.test.js`(`sw.test.js`가 `index.html`과 `SHELL_FILES`를 비교한다)
- [ ] **5단계: 커밋한다.** `feat: 읽은 때의 기록을 두는 사용자 자료 DB`

### 작업 3: 장을 셀 때(`reading-progress.js`)

**파일:**
- 고침: `js/app/reading-progress.js`
- 시험: `tests/unit/reading-progress.test.js`(e2e는 작업 6)

**인터페이스:**
- `addReadLog(reading, bookId, chapter, t, d, audio): ReadingLogEntry | null`: 더한 건을 돌려준다. 더하지 않았으면 `null`이다.
- `countVisit`은 `saveReading` 뒤에 건이 있고 `window.readingLog`가 있고 그 페이지에 IndexedDB가 있으면(`readingLog.hasIndexedDB()`, 해석 7) `void window.readingLog.moveEntry(entry)`를 호출한다. 기다리지 않는다. 장 횟수와 축하, 동기화 요청의 차례는 그대로다. 머리 주석의 「`log`에 한 건씩 남긴다」를 고친다.

- [ ] **1단계: 실패하는 시험을 쓴다.** `addReadLog returns the entry it added, and null when it adds none`
- [ ] **2단계: 실행해 실패를 확인한다.** `node --test tests/unit/reading-progress.test.js`
- [ ] **3단계: 구현한다.**
- [ ] **4단계: 실행해 통과를 확인한다.** `npm run typecheck && node --test tests/unit/*.test.js`
- [ ] **5단계: 커밋한다.** `feat: 센 장의 기록을 사용자 자료 DB로 옮기기`

### 작업 4: 파일 만들기와 파일 기록(`drive-files.js`, `drive-book.js`)

**파일:**
- 고침: `js/sync/drive-files.js`, `js/sync/drive-book.js`, `js/types.d.ts`
- 시험: `tests/unit/drive-files.test.js`, `tests/unit/drive-book.test.js`

**인터페이스:**
- `syncDriveFiles.ownFiles(doc, deviceId, log: unknown[] | null)`: 읽은 때의 기록 파일을 `log`로 만들고 `doc.reading.log`는 쓰지 않는다. `log`가 `null`이면 읽은 때의 기록 파일을 내놓지 않는다. 다른 파일은 그대로다.
- `FilesBook`: `v`가 2가 되고 `logDbId: string | null`이 는다. `syncDriveBook.load`는 `v`가 1이나 2인 기록을 읽고(`v: 1`이면 `logDbId`는 `null`), `logDbId`가 문자열도 `null`도 아니면 빈 기록이다. `saveOutcome`은 `v: 2`와 `logDbId`를 적는다(해석 6, 8).
- 불러올 때의 문서 해시 비교는 `docHashMatches`(작업 1)를 그대로 쓴다.

- [ ] **1단계: 실패하는 시험을 쓴다.**
  - `ownFiles builds the reading-log files from the log given and leaves doc.reading.log out`
  - `ownFiles with a null log gives no reading-log file; the progress file holds no log either way`
  - `a record is saved as v 2 with logDbId`
  - `a v 1 record of an earlier build reads with its notes and logDbId null`(검토할 곳 5)
  - `a record whose logDbId is neither a string nor null reads as an empty book`
  - `at load a doc hashed s2: keeps the record, one with no hash or another notation drops it`(검토할 곳 5)
- [ ] **2단계: 실행해 실패를 확인한다.** `node --test tests/unit/drive-files.test.js tests/unit/drive-book.test.js`
- [ ] **3단계: 구현한다.** `cycle.js`의 `ownFiles` 호출 셋에는 이 작업에서 그 문서의 `reading.log`를 넘겨 지금 시험이 그대로 통과하게 둔다. 작업 5가 DB의 기록으로 바꾼다.
- [ ] **4단계: 실행해 통과를 확인한다.** `npm run typecheck && node --test tests/unit/*.test.js`
- [ ] **5단계: 커밋한다.** `feat: 파일 기록에 사용자 자료 DB의 식별자 적기`

### 작업 5: 사이클(`cycle.js`)

**파일:**
- 고침: `js/sync/cycle.js`, `js/types.d.ts`, `tests/unit/harness.js`(`loadDevice`)
- 시험: `tests/unit/cycle.test.js`

**인터페이스:**
- 쓰는 것: `readingLog.snapshot`, `putMany`(작업 2), `syncStoreV2.splitLog`, `mergeLog`(작업 1), `ownFiles(doc, deviceId, log)`, 파일 기록의 `logDbId`(작업 4).
- 사이클의 결과(`CycleOutcome`)와 `finishDelete`의 인자와 결과는 바뀌지 않는다. DB를 읽지 못한 사이클은 `pending`과 `legacyUnmerged`로 알린다(해석 7).
- `loadDevice`는 `js/idb.js`와 `reading-log.js`도 불러오고 기기마다 가짜 IndexedDB를 둔다(`shareWith`는 같은 DB, `storage`로 복원한 기기는 `db`를 넘길 때만 같은 DB). `device.count(bookId, chapter, t)`는 `addReadLog`, `saveReading`, `moveEntry`의 차례를 따른다. `device.db`로 비우기(`reset`), 열기 실패, 다음 커밋 실패를 정한다. `device.log()`는 `readingLog.all()`이다.

- [ ] **1단계: 실패하는 시험을 쓴다.** 번호는 지금 시험(95까지)에 잇는다.
  - 96. `a read moved to the DB goes up in its year file and the doc's old field gains nothing`(검토할 곳 3)
  - 97. `another device's reading-log entries go into the DB, not the doc, and nothing goes up for them alone`
  - 98. `a sync.json's reading.log goes into the DB, this device's year files go up, and the old field stays as it was`(검토할 곳 3)
  - 99. `a put the DB refuses leaves the reading-log files and sync.json unnoted and the own reading-log files unsent, while bookmarks merge and go up; the next cycle reads those files again`(검토할 곳 1)
  - 100. `with the DB emptied, the own and other reading-log files and sync.json are read again before any upload, and the own file keeps every entry`(검토할 곳 1)
  - 101. `a record with no logDbId (an earlier build's v 1) reads the reading-log files and sync.json again once, and no other feature's file`
  - 102. `an own reading-log file another tab or a restored device wrote is read and merged before the upload, never written over`
  - 103. `a cycle whose DB cannot be opened syncs bookmarks, merges sync.json's bookmarks without noting it, downloads and uploads no reading-log file, cleans nothing, and leaves pending`(검토할 곳 1)
  - 104. `a reading-log file gone while the DB could not be opened makes this device's year files go up in the next cycle that reads the DB`
  - 105. `a read counted while the cycle awaits a download is not taken as merged and goes up in the next cycle`(검토할 곳 2)
  - 106. `two tabs: a read one tab moves during the other's cycle reaches Drive next cycle, and an entry both put is kept once`(검토할 곳 2)
  - 107. `an aged device's reading-log entries go into the DB and this device's year files go up from it before its files are deleted; with the DB unreadable or the put refused nothing is deleted`(검토할 곳 4)
  - 108. `「파일도 삭제」 after a cycle whose DB cannot be opened is unconfirmed`
  - 109. `with another account the DB's entries go up into that account's files`
  - 110. `a receive-only cycle puts the entries it reads into the DB and keeps the page token only when the DB was read`
  - 111. `a page with no indexedDB keeps the log in the old field and builds the reading-log files from it, as stage 4 does`
- [ ] **2단계: 실행해 실패를 확인한다.** `node --test tests/unit/cycle.test.js`
- [ ] **3단계: 구현한다.**
  - 목록을 받은 뒤 `snapshot(V2.loadReading().log)`를 기다린다. 기다린 뒤 `isLive`를 본다. 거절되거나 `window.readingLog`가 없으면(그 스크립트를 불러오지 못한 페이지) DB를 읽지 못한 사이클이다(해석 7).
  - 읽었으면 `logDbId`와 DB 식별자를 비교하고, 다르면 읽은 때의 기록에 대해 적어 둔 것을 버린 뒤 `LOG_DB_RESET`을 남긴다(해석 6).
  - 받을 파일을 정할 때, DB를 읽지 못한 사이클은 `reading-log` 종류를 목록의 파일로만 기억하고 받지 않는다. `sync.json`은 받아 `splitLog`의 나머지만 합치고 체크섬은 적지 않는다(해석 7).
  - 그 페이지에 IndexedDB가 없으면(`readingLog.hasIndexedDB()`가 거짓) DB를 쓰지 않고 4단계처럼 받은 건을 옛 필드에 합치고 `ownFiles(doc, deviceId, doc.reading.log)`로 만든다(해석 7).
  - 받기가 끝나면 `reading-log` 종류의 받은 데이터와 모든 출처의 `splitLog`에서 건을 모아 `putMany`를 기다린다. 거절되면 그 사이클은 기록을 DB에 넣지 못한 사이클이다. 받은 기록 파일과 `sync.json`의 체크섬은 적지 않고 자기 기록 파일은 올리지 않으며, 나머지는 병합해 저장하고 올린다(해석 5, 7). 그다음은 지금처럼 기다림 없이 문서를 읽고 병합해 저장한다.
  - 병합 전의 해시는 `ownFiles(local, deviceId, 읽은 건)`, 병합 뒤의 기준 해시와 올릴 파일은 `ownFiles(doc, deviceId, mergeLog(읽은 건, 받은 건))`로 만든다(해석 4).
  - 적을 때 `book.logDbId`를 DB 식별자로 둔다. DB를 읽지 못한 사이클은 해석 7의 `unconfirmed`, `forced`, `legacyUnmerged`를 정하고 정리하지 않는다.
  - 머리 주석의 차례(1-7)에 DB 읽기와 넣기를 적는다.
- [ ] **4단계: 실행해 통과를 확인한다.** `npm run typecheck && node --test tests/unit/*.test.js`
- [ ] **5단계: 커밋한다.** `feat: 동기화가 읽은 때의 기록을 사용자 자료 DB로 읽고 쓰기`

### 작업 6: e2e와 앞 버전 시험

**파일:**
- 고침: `tests/e2e/test_drive_sync.py`, `tests/e2e/test_reading_progress.py`, `tests/e2e/test_drive_sync_old_version.py`, `tests/README.md`

- [ ] **1단계: 시험을 쓰고 고친다.**
  - `test_reading_progress.py`: 읽은 때의 기록을 확인하는 시험(`_reading(page)["log"]`)은 `window.readingLog.all()`을 읽고, 옛 필드에 건이 남지 않는 것을 기다려 확인한다.
  - `test_counted_read_moves_to_the_db_and_goes_up`: 장 하나를 센 뒤 DB에 그 건이 있고 옛 필드는 늘지 않으며, 자기 해 파일에 그 건이 있다.
  - `test_db_emptied_alone_reads_own_log_file_before_uploading`: 기록을 올린 뒤 `indexedDB.deleteDatabase('bible-user-data')`를 하고 다시 열면, 자기 해 파일을 받은 뒤에만 올리고 그 파일은 모든 건을 담는다. DB도 모든 건을 다시 갖는다.
  - `test_db_that_cannot_open_keeps_the_read_and_syncs_bookmarks`: 초기화 스크립트로 `bible-user-data`의 열기를 실패시키면 센 건이 옛 필드에 남고, 북마크는 올라가고 읽은 때의 기록 파일은 올라가지 않는다. 스크립트 없이 다시 열면 그 건이 DB로 가고 올라간다.
  - `test_drive_sync_old_version.py`: `_old_stage()`는 `js/sync/reading-log.js`가 있으면 5다(`cleanup.js`보다 먼저 본다). 앞 버전이 2단계 이상일 때의 시험 셋을 더한다. `_needs_old_stage`는 단계가 같을 때만 실행하므로 「이상」을 보는 조건을 따로 둔다.
    - `test_update_moves_the_log_and_reads_only_log_files_again`: 앞 버전이 기록을 올린 뒤 5단계로 열면 옛 필드의 건이 DB로 가고, 다시 받는 것은 읽은 때의 기록 파일과 `sync.json`뿐이다.
    - `test_rollback_after_the_log_moved_keeps_new_reads`: 5단계에서 센 건을 올린 뒤 앞 버전을 열면 자기 해 파일을 받아 옛 필드에 합친 뒤 올리고, 그 파일에 5단계의 건이 남는다. 다시 5단계로 열면 DB에 모든 건이 있다.
    - `test_old_tab_beside_a_new_tab_keeps_new_reads`: 한 컨텍스트에 앞 버전 페이지와 5단계 페이지를 함께 연다. 5단계에서 센 건이 앞 버전 페이지의 동기화 뒤에도 자기 해 파일에 남는다. 앞 버전은 컨텍스트의 `route`로, 5단계 페이지는 이 출처를 서버로 보내는 페이지의 `route`로 연다. 페이지의 `route`가 컨텍스트의 것보다 먼저 적용되는지 이 시험을 쓰기 전에 확인한다.
  - `tests/README.md`의 표와 「앞 버전과 함께 쓰는 시험」(앞 버전의 단계와 실행되는 시험)을 고친다.
- [ ] **2단계: 실행해 통과를 확인한다.** `pytest tests/e2e/test_drive_sync.py tests/e2e/test_drive_sync_ios.py tests/e2e/test_reading_progress.py`와, `tests/README.md` 「앞 버전과 함께 쓰는 시험」대로 준비한 `test_drive_sync_old_version.py`다. 실행하기 전에 드는 시간을 사용자에게 알린다.
- [ ] **3단계: 커밋한다.** `test: 읽은 때의 기록을 사용자 자료 DB로 옮긴 뒤의 동기화와 되돌리기`

### 작업 7: 문서, 원장, PR

**파일:**
- 고침: `docs/decisions/078-verse-reading-progress.md`(상태, §4, §6), `docs/decisions/081-per-device-sync-files.md`(§8, §9의 표), `docs/decisions/015-storage-strategy.md`(D3, 「미결 사항」), `docs/design/drive-sync-redesign.md`(상태, 「기기 안의 저장」의 표, 「앞 버전으로 되돌린 뒤」, 「범위 밖과 남은 일」, 「구현 단계」), `docs/design/verse-reading-progress.md`(§7의 머리, §10), `docs/design/drive-sync-redesign-plan.md`(「다음 단계」), `docs/topics/sync.md`(지금 동작, 남은 일), `docs/topics/bookmark.md`(장을 셀 때의 기록), `docs/topics/cache-release.md`(`js/idb.js`를 쓰는 모듈), `docs/architecture.md`(§4 모듈 표와 그림의 IndexedDB 수, §5 영속 데이터 표), `docs/index.md`, `docs/roadmap.md`, `docs/pending-decisions.md`(3-31을 정했으면 지운다)
- 새로: 이 단계의 원장(`docs/changes/`, 형식은 `docs/changes/README.md`)

- [ ] **1단계: 문서를 고친다.** 해석 1-15의 규칙을 설계의 해당 절과 ADR-078 §4, ADR-081 §8에 옮긴다. 설계 「기기 안의 저장」 표에서 `bible-sync-doc-hash`(`s5:`), `bible-drive-files`(`v: 2`, `logDbId`), `bible-bookmarks-v2`(옛 필드의 뜻), IndexedDB의 `reading-log`(나누는 단위 「기기」, 「새로(5단계)」), `meta`(새 행), `uploaded`(저장소는 5단계가 만든다) 행을 고친다. ADR-078의 상태는 「1단계 구현 완료」를, ADR-081 §9의 5단계 행은 「구현했다」를 날짜와 함께 적는다. `docs/topics/sync.md` 「남은 일」의 재설계 항목에서 5단계를 마친 것으로 고친다. `privacy.html`은 「브라우저 저장소」라고만 적어 고치지 않는다(`docs/writing.md` 「개인정보 처리방침」).
- [ ] **2단계: 원장을 쓰고 검증한다.** `npm run typecheck && node --test tests/unit/*.test.js`, 고친 문서마다 `python3 tools/prose/prose.py lint --detail <파일>`, 작업 6의 e2e를 실행한다.
- [ ] **3단계: PR을 열고 `/code-review xhigh --fix`를 실행한다.** 기기의 기록을 옮기고 자기 파일을 덮어쓰는 조건을 바꾸는 변경이라 높은 단계로 본다. 「먼저 확인할 것」의 1은 dev에 배포한 뒤, 운영에 배포하기 전에 잰다. dev에 배포한 뒤 사용자에게 아이폰과 PC에서 확인을 부탁한다. 확인할 것은 두 기기에서 앱을 열어 장 하나씩을 끝까지 읽은 뒤, 설정 「디버그 모드」의 「보내기」로 받은 동기화 기록에 `LOG_DB_FAIL`이 없고 `LOG_DB_RESET`이 업데이트한 뒤 한 번만 있는 것이다(Claude가 기록을 읽는다).
