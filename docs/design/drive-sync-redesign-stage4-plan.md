# 드라이브 동기화 재설계 4단계 구현 계획: 오래된 기기, 삭제를 요청한 기기, `sync.json`, 폐기한 이름의 정리

> **에이전트 작업자에게:** 필수 하위 스킬은 superpowers:subagent-driven-development(권장) 또는 superpowers:executing-plans다. 작업마다 단계를 체크 상자(`- [ ]`)로 따라간다. 시작하기 전에 아래 「사용자가 정할 것」의 넷이 정해졌는지, 「먼저 확인할 것」의 둘을 실제 드라이브에서 확인했는지 본다. 하나라도 남았으면 작업을 시작하지 않는다.

**목표:** 드라이브의 앱 전용 폴더(appDataFolder)에 쓰지 않는 파일이 쌓이지 않게 한다. 지울 것은 넷이다. 90일 넘게 동기화하지 않은 기기의 파일, 「파일도 삭제」로 삭제를 요청한 기기의 파일, 90일 넘게 아무도 쓰지 않은 `sync.json`, 옛 버전이 쓰고 지금은 어느 버전도 쓰지 않는 이름의 파일이다. 앞의 셋은 내용을 정리하는 기기의 파일에 옮겨 담아 올린 것을 확인한 뒤에만 지운다.

**구조:** 새 모듈 하나와 고칠 모듈 넷이다.

- `js/sync/cleanup.js`(새로): 목록과 파일 기록만 보고 정리할 것을 고르는 순수 함수다. 드라이브에 요청하지 않는다.
- `js/sync/drive-files.js`: 폐기한 이름의 목록과 그 이름인지 판단하는 함수를 더한다.
- `js/sync/store-v2.js`: 읽기 기록 데이터에서 이 빌드가 모르는 칸의 이름을 돌려주는 함수를 더한다.
- `js/sync/cycle.js`: 다른 기기의 기기 정보 파일을 읽고, 보통 사이클의 끝에 정리 단계를 더한다.
- `js/sync/state-machine.js`: 알림을 고르면 정리한 결과를 한 번 알린다.

드라이브 요청(`transport.js`), 병합 규칙, 자기 파일의 이름과 형식, 파일 기록(`bible-drive-files`)의 맨 위 칸은 바꾸지 않는다.

**기술:** 2단계와 같다. 프레임워크 없는 스크립트 모듈(`window` 네임스페이스 객체), JSDoc 타입 검사(`npm run typecheck`)를 쓴다. 유닛은 `node --test`(`tests/unit/harness.js`의 `makeDriveWorld`, `loadDevice`), e2e는 Playwright(`FakeDrive`)다.

**설계:** `docs/design/drive-sync-redesign.md`의 「연결 해제와 「파일도 삭제」」, 「동기화 한 번의 차례」의 9, 「드라이브의 파일」, 「범위 밖과 남은 일」의 4단계 둘과 ADR-081 §1, §2, §6, §7, §9, 「검토한 대안」이다. `docs/design/drive-sync-redesign-plan.md` 「다음 단계」의 4단계도 본다. 실행하는 사람은 설계, ADR-081, 이 계획을 함께 읽는다.

## 이 계획이 다루는 것

- 4단계 PR 하나다. 읽은 때의 기록을 사용자 자료 DB로 옮기기(5단계)와 변경분 파일 쓰기(3단계, 5단계 뒤로 미뤘다)는 다루지 않는다.
- 이 계획은 2.3.21의 코드(`origin/dev`의 `c5444214`) 위에서 썼다. 코드의 지금 동작을 적은 문장은 그 코드와 시험에서 확인했다. 확인하지 못한 것은 「먼저 확인할 것」에 적었다.
- 이 문서에서 쓰는 말은 다음과 같다.
  - **정리**: 다른 기기의 파일이나 `sync.json`의 내용을 자기 파일에 옮겨 담아 올린 뒤, 그 파일을 드라이브에서 지우는 일이다.
  - **정리하는 기기**: 그 일을 하는 기기다. 서버가 없으므로 동기화하는 기기가 한다.
  - **오래된 기기**: 이름에 그 기기 식별자가 든 파일 가운데 가장 늦게 바뀐 것이 90일 넘게 지난 기기다. 드라이브가 파일마다 매기는 변경 시각(`modifiedTime`)으로 잰다.
  - **삭제를 요청한 기기**: 「파일도 삭제」를 눌러 기기 정보 파일(`device-<기기>.json`)에 삭제 요청 표시(`deleteRequested: true`)를 남긴 기기다.
  - **폐기한 이름**: 옛 버전이 쓴 파일 이름 가운데, 지금 설계도 계획한 설계도 쓰지 않는다고 ADR-081 §1에 적은 이름이다.
  - **보통 사이클과 받기만 하는 사이클**: 보통 사이클은 받고 합치고 올리는 동기화 한 번이다. 받기만 하는 사이클은 앱이 보이는 동안 30초쯤마다 받고 합치기만 한다(ADR-079 §1).
  - **드라이브의 지금 시각**: 목록에 든 이 주소의 파일 가운데 가장 늦은 `modifiedTime`이다(해석 2).
- 번호는 셋을 쓴다. 「해석 n」은 아래 「해석과 판단」의 n번 항목, 「작업 n」은 구현 단위, ①②③은 사용자가 고를 선택지다.

## 4단계로 사용자가 겪는 것

더는 쓰지 않는 기기의 동기화 파일이 석 달 뒤 드라이브에서 저절로 지워진다. 「파일도 삭제」를 누르고 연결을 해제한 기기의 파일은 다른 기기가 다음에 동기화할 때 실제로 지워진다. 옛 버전이 쓰던 `sync.json`도 모든 기기를 업데이트하고 석 달이 지나면 지워진다. 지우기 전에 그 파일의 북마크, 설정, 읽기 기록을 남은 기기의 파일에 옮겨 담으므로 잃는 것은 없다. 그래서 드라이브에 숨겨진 앱 데이터가 쓰는 기기 수만큼만 남고 계속 늘지 않는다. 화면은 알림을 고를 때의 한 줄 말고는 달라지지 않는다.

## 여러 기기의 경우

드라이브에는 조건부 쓰기도 조건부 삭제도 없다. 그래서 4단계도 파일마다 쓰는 기기는 하나이고, 정리하는 기기는 남의 파일에 쓰지 않고 지우기만 한다. 아래 표는 그래도 차례가 섞일 수 있는 경우다. 규칙은 「해석과 판단」과 「지우는 조건」에 있다.

| 경우 | 4단계의 코드가 하는 일 | 사용자가 겪는 것 |
| --- | --- | --- |
| 두 기기가 같은 오래된 기기를 동시에 정리한다 | 두 기기 모두 그 기기의 내용을 이미 자기 문서에 합쳐 두었고, 각자 자기 파일만 올린다. 그 뒤 둘 다 지운다. 이미 없는 파일(404)은 지운 것으로 본다 | 잃는 것이 없다. 알림을 고르면 두 기기에 한 번씩 보일 수 있다 |
| 오래된 기기가 돌아와, 정리하는 기기가 목록을 받은 뒤 지우기 전에 자기 파일에 쓴다 | 정리하는 기기는 지우기 직전에 목록을 한 번 더 받는다. 그 기기의 파일 가운데 하나라도 체크섬(`md5Checksum`)이나 `version`이 달라졌거나 새 파일이 생겼으면 그 기기는 지우지 않는다. 다시 받은 목록과 삭제 요청 사이(요청 몇 번이 오가는 시간이고, 실제 드라이브에서 재지 않았다)에 쓴 것은 막을 방법이 없다. 그때는 새 내용을 합치지 못한 채 그 파일이 지워진다. 돌아온 기기의 데이터는 그 기기 안에 그대로 있고, 그 기기는 다음 보통 사이클에서 목록에 없는 자기 파일을 모두 다시 만든다(지금 코드 `cycle.js needsFeature`, `cycle.test.js` 21) | 잃는 것이 없다. 돌아온 기기에서 방금 고친 것이 다른 기기에 보이는 때가 그 기기의 다음 동기화로 늦어진다. 그 기기가 다시 동기화하지 않으면 그 편집은 그 기기에만 남는다. 올리지 못한 편집이 있는 기기가 사라진 경우와 같다 |
| 정리하는 기기의 시계가 틀렸다 | 90일은 드라이브가 매긴 `modifiedTime`끼리만 비교한다. 기기 시계는 쓰지 않는다(해석 2) | 시계가 1년 빠른 기기도 다른 기기를 일찍 정리하지 않고, 느린 기기도 늦게 정리하지 않는다 |
| 시계가 틀렸던 기기가 자기 기기 정보 파일을 오래 다시 쓰지 않는다 | 기기 정보 파일은 적어 둔 때(기기 시각)에서 24시간이 지나야 다시 쓴다. 시계가 빨랐을 때 쓴 기기는 시계를 고친 뒤 그 차이만큼 다시 쓰지 않는다. 그래서 적어 둔 때가 지금 기기 시각보다 늦으면 다시 쓴다(해석 16). 오래된 기기인지는 그 기기의 모든 파일 가운데 가장 늦은 것으로 재므로, 읽던 위치 파일이라도 올린 기기는 정리되지 않는다 | 없음 |
| Safari 탭의 저장소가 지워져 열 때마다 새 기기가 된다 | 새 식별자로 파일 여섯 개를 새로 올린다. 옛 식별자의 파일은 마지막으로 쓴 지 90일이 지나면 그때 동기화하는 기기가 정리한다 | 주마다 다시 연결하는 사람도 드라이브의 파일이 84개쯤에서 멈춘다(「파일 수와 크기」). 알림을 고르면 주마다 한 번 보일 수 있다 |
| 삭제를 요청한 기기가 다시 연결한다 | 다시 연결한 기기는 표시를 지운 기기 정보 파일을 다시 쓴다(지금 코드). 다른 기기가 아직 정리하지 않았으면 체크섬이 달라진 기기 정보 파일을 다시 받아 표시가 없는 것을 확인하고 정리하지 않는다. 이미 정리했으면 다시 연결한 기기가 목록에 없는 자기 파일을 모두 새로 만든다. 다시 연결하는 순간과 다른 기기의 삭제가 겹치면 위 둘째 줄과 같다 | 없음. 다시 연결하면 지금처럼 드라이브의 파일과 기기의 데이터를 합친다 |
| 2.3.19 기기가 `sync.json`을 아직 쓴다 | 그 파일의 `modifiedTime`이 90일 안이므로 지우지 않는다. 그 기기가 쓰기를 멈추거나 업데이트한 뒤 90일이 지나면 지운다. 지운 뒤에 2.3.19 기기가 돌아오면 그 기기의 데이터로 `sync.json`을 다시 만들고(ADR-081 §7), 새 기기는 그 파일을 다시 합친다 | 옛 기기에서 고친 것은 지금처럼 새 기기에 보인다. 옛 기기에 남아 있던 북마크는 새 기기에서 지운 것이어도 `sync.json`에 다시 올라가지만, 새 기기의 삭제 기록이 더 늦어 새 기기에서는 되살아나지 않는다 |
| 옮겨 담아 올린 뒤 지우기 전에 멈춘다(앱을 닫음, 연결 끊김) | 드라이브에 정리하는 기기의 새 파일과 옛 기기의 파일이 함께 있다. 다음 보통 사이클이 조건을 처음부터 다시 보고, 자기 파일을 한 번 더 올린 뒤 지운다 | 없음. 작은 파일 다섯 개쯤을 한 번 더 올린다 |
| 일부만 지우고 멈춘다 | 기능 파일을 먼저, 기기 정보 파일을 마지막에 지운다. 그래서 남은 파일에는 삭제 요청 표시와 마지막으로 쓴 때가 그대로 있고, 다음 보통 사이클(어느 기기든)이 남은 것을 같은 조건으로 지운다 | 없음 |
| 옮겨 담기 전에 지운다 | 이 차례는 코드에 없다. 삭제 요청은 같은 사이클에서 필요한 자기 파일의 올리기가 모두 성공으로 답한 뒤에만 보낸다. 시험이 요청의 차례를 확인한다 | 없음 |
| 정리하는 기기의 올리기가 실패하거나 응답이 없다 | 그 사이클은 지금처럼 실패로 끝나고 아무것도 지우지 않는다. 올려야 할 파일은 파일 기록에 남아 다음 사이클이 올린다 | 지금의 동기화 실패와 같다 |
| 정리할 기기의 파일 가운데 정리하는 기기가 읽지 못한 것이 있다 | 받지 못한 파일, 본문이 JSON이 아닌 파일, 형식이 맞지 않아 건너뛴 파일, 이 빌드가 모르는 종류의 파일이 하나라도 있으면 그 기기의 파일은 하나도 지우지 않는다(해석 5). 읽을 수 있는 기기가 정리한다 | 없음. 그 기기의 파일은 드라이브에 남는다 |
| 정리할 기기의 읽기 기록 파일에 이 빌드가 모르는 칸이 있다 | 그 기기는 정리하지 않는다. 모르는 칸은 값이 다르면 한쪽만 남기므로, 지우면 다른 쪽 값이 드라이브에서 사라질 수 있다(해석 6). 그 칸을 아는 버전의 기기가 정리한다 | 없음 |
| `sync.json`이 둘이다 | 파일마다 따로 본다. 둘 다 합치고, 저마다 자기 `modifiedTime`으로 90일을 잰다 | 없음 |
| 정리하는 중에 다른 탭이 다른 계정으로 로그인한다 | 올리기와 삭제 요청마다 직전에 기억한 계정을 다시 본다(지금의 `accountMoved`). 바뀌었으면 더 지우지 않고 사이클을 끝낸다. 지울 파일의 식별자는 그 사이클이 그 토큰으로 받은 목록의 것이라 다른 계정의 파일을 가리키지 않는다 | 없음. 남은 것은 그 계정으로 다시 동기화하는 기기가 지운다 |
| 받기만 하는 사이클 | 정리하지 않는다. 받기만 하는 사이클은 올리지 않는데, 지우려면 같은 사이클에서 자기 파일을 올려야 한다. 바뀐 것이 없으면 목록도 받지 않는다(ADR-081 §2, 2026-12-15). 목록을 받은 사이클은 다른 기기의 기기 정보 파일을 읽어 삭제 요청 표시를 적어 두기만 한다 | 없음 |
| 정리된 기기 말고 다른 기기들 | 다른 기기의 파일이 목록에서 사라진 것을 본 기기는 그 기능의 자기 파일을 한 번 다시 올린다(지금 규칙, 2.3.20부터). 정리한 기기는 자기가 지운 파일을 사라진 파일로 세지 않는다(해석 10) | 없음 |
| 「파일도 삭제」를 누른 기기에 오래된 기기의 파일이 남아 있다 | 「파일도 삭제」가 먼저 실행하는 사이클도 보통 사이클이라 오래된 기기와 삭제를 요청한 기기를 정리한다. 그 뒤에도 다른 기기의 파일이 남았으면 표시를 남기고, 없으면 `sync.json`과 이 기기의 파일을 지운다(해석 14) | 쓰는 기기가 한 대뿐인 사람이 「파일도 삭제」를 누르면 드라이브의 동기화 파일이 모두 지워진다 |
| 2.3.21 기기와 함께 쓰거나 2.3.21로 되돌린다 | 2.3.21은 정리하지 않고, 사라진 파일을 보면 자기 파일을 한 번 올린다. 2.3.21의 기기가 남긴 삭제 요청 표시도 4단계의 기기가 본다. 파일 기록에 맨 위 칸을 더하지 않으므로 되돌려도 기록을 그대로 읽는다(해석 17) | 없음 |
| 폐기한 이름의 파일이 있다 | 그 파일의 `modifiedTime`이 90일 넘었으면 보통 사이클이 지운다. 읽지 않고, 다른 기기의 파일로 세지도 않는다(해석 12) | 없음. 지금 운영 주소에서는 노트 실험 파일이 다른 기기의 파일로 세어져 「파일도 삭제」가 표시만 남기는데, 그것도 없어진다 |
| 나중 버전이 폐기한 이름을 다시 쓴다 | 막는 것은 규칙이다. 한 번 폐기한 이름은 다시 쓰지 않고(ADR-081 §1), 시험이 이 빌드가 쓰는 어떤 이름도 폐기한 이름이 아닌 것을 확인한다. 규칙을 어긴 버전이 나오면, 그 파일은 누가 쓰는 동안에는 지워지지 않고 90일 동안 고치지 않으면 옛 버전의 기기가 지운다. ADR-026을 고친 뒤 노트가 쓸 이름(기기마다의 파일)은 이 빌드가 모르는 종류라, 그 기기가 오래돼도 4단계의 빌드는 지우지 않는다(해석 5) | 규칙을 지키면 없음 |
| dev 주소와 운영 주소 | 기기의 파일과 `sync.json`은 지금처럼 자기 주소의 이름만 정리한다. 폐기한 이름은 주소 접두사가 생기기 전의 이름이라 어느 주소에서든 지운다(해석 12) | dev만 쓰는 시험 계정에서도 노트 실험 파일이 지워진다 |
| 모르는 이름의 파일 | 폐기한 이름이 아닌 모르는 이름은 지금처럼 읽지도 쓰지도 지우지도 않는다. 나중 버전의 파일을 옛 버전이 지우지 않게 하려는 것이다 | 없음 |

## 파일 수와 크기

기기 식별자 하나가 드라이브에 두는 파일은 여섯이다. 북마크, 설정, 읽던 위치, 읽기 기록, 그해의 읽은 때의 기록, 기기 정보다. 장을 한 번도 세지 않은 기기는 다섯이고, 해가 바뀌면 읽은 때의 기록 파일이 해마다 하나 는다. 목록의 응답은 파일 하나에 압축 전 320바이트쯤(17개에 5,494바이트, 2026-12-15 실제 계정), 압축하면 70바이트쯤이다(3단계 계획이 잰 값). 식별자 하나의 파일 크기는 모두 합쳐 10-50KB다(북마크 50개에 한 해 1,100장을 센 사람이 48KB쯤).

기기마다의 파일은 그 기기가 아는 전체를 담는다. 그래서 쓰지 않는 식별자의 파일은 남은 기기의 파일과 내용이 겹치고, 새로 연결하는 기기와 파일 기록을 버린 기기는 그 파일까지 모두 받는다. 아래는 어림이다. Safari가 탭의 저장소를 지우는 때는 재지 않았다.

| 쓰는 방식 | 정리하지 않을 때 | 4단계 뒤 |
| --- | --- | --- |
| 휴대폰과 PC, 2년 동안 휴대폰을 한 번 바꾸고 브라우저 저장소를 한 번 지웠다 | 식별자 넷(쓰는 것 둘, 남은 것 둘)의 파일 28개쯤과 `sync.json`으로 30개쯤이다. 보통 사이클마다 받는 목록이 압축 전 10KB쯤이다 | 쓰는 기기 둘의 16개 |
| Safari 탭에서 주마다 다시 연결한다 | 한 해에 식별자 52개, 파일 312개가 는다. 한 해 뒤 목록은 압축 전 100KB(압축해 22KB)이고, 다시 연결할 때마다 312개를 모두 받는다(동시에 넷씩, 하나에 1초면 1분 20초). 세 해쯤이면 목록 한 쪽(1,000개)을 넘는다 | 90일 안의 식별자 13개와 지금 것으로 84개쯤에서 멈춘다 |
| 「파일도 삭제」로 연결을 해제한 기기 | 다른 기기의 파일이 있었으면 여섯 개가 계속 남는다. 지워 달라고 한 데이터가 드라이브에 남는 것이다 | 다른 기기의 다음 보통 사이클에서 지워진다 |
| 모든 기기를 업데이트한 계정의 `sync.json` | 아무도 쓰지 않는 파일 하나가 영구히 남는다. 북마크, 설정, 읽기 기록이 모두 든 가장 큰 파일이다 | 마지막으로 쓴 지 90일 뒤 지워진다 |

- 실제 dev 계정(2026-12-15)의 앱 전용 폴더에는 파일이 17개다. 기기 둘의 파일 12개, `dev-sync.json`, `sync.json`, 6월의 노트 실험 파일 셋(`notes-index.json`, `note-<식별자>.json` 둘)이다.
- 노트 실험 파일은 브랜치 `release/1.6.0`의 빌드가 썼다(PR #174, 2026-06-01에 그 브랜치에 머지). 그 브랜치의 노트 코드는 dev에도 운영에도 합친 적이 없다(ADR-026 §12). 그래서 이 파일은 그 빌드를 실행한 계정에만 있다.
- 모르는 이름의 파일은 4단계에서도 지우지 않는다. 노트 실험 파일을 지우려면 그 이름을 폐기한 이름에 넣어야 하고, 그러려면 노트 기능이 그 이름을 쓰지 않기로 정해야 한다(「사용자가 정할 것」의 2).
- 그 계정에서 dev 주소의 4단계는 `dev-sync.json`을 마지막으로 쓴 지 90일 뒤에 지우고, 노트 실험 파일 셋을 첫 정리에서 지운다. 접두사 없는 `sync.json`(2026-06-03에 마지막으로 썼다)은 운영 주소의 파일이라 운영 주소에서 그 계정으로 동기화하는 기기가 지운다.

## 사용자가 정할 것

정해지지 않았으면 작업을 시작하지 않는다. 권고마다 까닭과 대가를 함께 적었다.

1. **오래된 기기를 정리한 뒤 알릴지**
   - 지금 결정은 「지우고 한 번 알린다」다(ADR-081 §7, 사용자 결정 2026-12-13). 삭제를 요청한 기기의 정리는 사용자가 한 일이라 알리지 않는다(ADR-081 §6).
   - ① 알린다(지금 결정 그대로). 오래된 기기를 정리한 보통 사이클마다 스낵바를 한 번 띄운다. 대가: 지운 것이 없어지지 않고 사용자가 할 일도 없는 알림이다. Safari 탭에서 주마다 다시 연결하는 사람은 석 달 뒤부터 주마다 본다. 그 사람에게 「기기」는 같은 휴대폰이라 무슨 뜻인지 알기 어렵다.
   - ② 알리지 않는다(권고). 동기화 기록에만 남긴다. 대가: 2026-12-13의 결정을 바꾼다. 앱이 사용자의 드라이브에서 파일을 지운 것을 화면으로는 알 수 없다.
   - ③ 이 기기에서 처음 정리했을 때만 알린다. 대가: 알렸는지를 기기에 적어 두어야 하고, 저장소가 지워지는 Safari 탭에서는 ①과 같아진다.
   - 권고를 ②로 한 까닭: 2026-12-13에는 정리가 무엇을 잃을 수 있는지 확인하기 전이었다. 2단계를 구현하며 돌아온 기기가 자기 파일을 다시 만드는 것과 남은 기기의 파일이 내용을 모두 담는 것을 코드와 시험으로 확인했다. ADR-079 §2는 다른 기기의 변경을 불러왔다는 알림을 사용자가 할 일이 없는 알림이라는 까닭으로 없앴다. 정리의 알림도 사용자가 할 일이 없다. 같은 절이 정리했을 때는 한 번 알린다고 적었으므로, ②를 고르면 그 줄도 고친다. 정리한 기기가 어느 기기인지 보여 줄 화면(동기화한 기기 목록)도 아직 없다.
   - 어느 쪽이든 삭제를 요청한 기기, `sync.json`, 폐기한 이름의 정리는 알리지 않는다. `sync.json`은 2.3.19에서 업데이트한 모든 계정에서 한 번씩 정리되는데, 사용자가 아는 기기가 아니다.
2. **노트 실험 파일의 이름을 폐기한 이름에 넣을지**
   - ADR-026 §3은 앞으로 만들 노트 기능이 같은 이름(`notes-index.json`, `note-<식별자>.json`)을 쓴다고 적었다(2026-12-07). 설계 「범위 밖과 남은 일」은 그 구조(여러 기기가 함께 쓰는 목록 파일)가 「파일마다 쓰는 기기는 하나」와 맞지 않아 노트를 시작할 때 다시 본다고 적었다.
   - ① ADR-026 §3에 「노트는 이 재설계의 이름 규칙(기기마다의 파일)을 쓰고, 정확한 이름은 노트를 설계할 때 정한다. `notes-index.json`과 `note-<36자>.json`은 쓰지 않는다」고 적는다(권고). 두 이름이 폐기한 이름이 되어 4단계가 지운다. 대가: 노트 설계가 고를 이름이 하나 줄어든다. 특히 종류 이름 `note`에 뒷부분이 없는 `note-<기기>.json`은 폐기한 이름과 같은 형식이라 쓸 수 없다.
   - ② ADR-026의 이름을 그대로 두고, `modifiedTime`이 정한 날짜보다 앞선 노트 파일만 지운다. 대가: 코드에 날짜를 적어야 하고, 노트 기능이 나온 뒤에는 그 날짜 앞의 진짜 노트가 없다는 것을 계속 보장해야 한다.
   - ③ 지우지 않는다. 대가: 그 파일은 사용자가 드라이브에서 앱의 숨겨진 데이터를 지울 때까지 남고, 운영 주소에서는 「파일도 삭제」가 늘 표시만 남긴다(해석 12).
3. **옛 버전이 형식이 맞지 않게 올린 자기 설정 파일과 읽던 위치 파일**
   - 2.3.20까지의 버전은 수정 시각 `_u`가 숫자가 아닌 설정 항목을 그대로 올렸다(망가진 `sync.json`을 합친 기기에서만 생긴다). 그 파일은 어느 기기도 읽지 않는다. 파일 기록을 버린 기기는 자기 파일인데도 확인하지 못해 그 파일을 다시 올리지 못하고, 「파일도 삭제」도 늘 확인하지 못한 것으로 끝난다(`cycle.test.js` 56, `docs/topics/sync.md` 「남은 일」). 4단계에서는 그런 기기가 설정을 옮겨 담지 못해 다른 기기를 정리하지 못하고, 그런 파일을 가진 기기도 정리되지 않는다.
   - ① 고쳐 읽는다(권고). 설정 파일과 읽던 위치 파일을 읽을 때 숫자가 아닌 `_u`를 0으로 읽고, 객체가 아닌 설정 항목은 그 항목만 읽지 않는다. 2.3.21이 그런 값을 올릴 때 쓰는 규칙(`drive-files.js ownFiles`)과 같고, 병합도 그 값을 0으로 읽는다. 대가: 형식이 맞지 않는 파일의 범위가 줄어든다. 받는 쪽의 검사를 고치므로 그 시험(`cycle.test.js` 25, 55, 56)을 함께 고친다.
   - ② 형식이 맞지 않는 자기 파일은 읽지 않고 덮어쓴다. 대가: 「형식이 맞지 않는 파일은 읽지도 쓰지도 지우지도 않는다」(ADR-081 §2)를 자기 파일에 한해 바꾼다. 나중 버전이 쓴 자기 파일을 되돌린 버전이 덮어쓸 수 있고, 다른 기기의 그런 파일은 여전히 정리되지 않는다.
   - ③ 그대로 둔다. 대가: 위 기기는 드라이브에서 앱의 숨겨진 데이터를 지워야 해결된다.
4. **연결 해제 창의 질문**(`pending-decisions.md` 3-29)
   - 지금 글은 「이 기기의 동기화 파일도 Drive에서 삭제할까요? 다른 기기의 파일은 남습니다.」다. 4단계부터는 다른 기기의 파일이 있을 때 이 기기의 파일이 바로 지워지지 않고 다른 기기의 다음 동기화에서 지워진다.
   - ① 그대로 둔다(권고). 질문은 맞고, 지워지는 때만 늦다. 다른 기기가 없으면 지금처럼 바로 지운다.
   - ② 「이 기기의 동기화 파일도 Drive에서 삭제할까요? 다른 기기가 동기화할 때 지워집니다.」 대가: 다른 기기가 없어 바로 지울 때는 맞지 않는 글이 된다. 어느 경우인지는 누른 뒤의 동기화가 끝나야 안다.
   - ③ 「이 기기의 동기화 파일도 Drive에서 삭제할까요? 다른 기기에서 쓰는 파일은 남습니다.」 대가: 글이 길어지고 뜻은 ①과 거의 같다.

## 먼저 확인할 것

실제 드라이브에서 보지 않은 것이 둘이다. dev 주소의 「드라이브 확인」(`js/app/drive-check.js`)에 두 측정을 더하는 작은 PR을 먼저 배포하고, 사용자의 아이폰에서 한 번 실행해 확인한다.

1. **같은 내용을 다시 올려도 `modifiedTime`이 바뀌는가.** 기기 정보 파일은 날마다 같은 본문으로 다시 쓴다. 설계는 그 파일의 `modifiedTime`을 마지막 동기화로 본다. 지금까지는 내용을 고쳤을 때만 쟀다(설계 「구현 전에 확인할 것」). 바뀌지 않으면 고칠 것이 없는 기기가 90일 뒤 오래된 기기로 보인다. 그때는 기기 정보에 쓴 날(`writtenOn`, `YYYY-MM-DD`)을 더해 본문이 날마다 달라지게 하고, 이 계획의 해석 4를 고친다(다른 기기의 기기 정보 파일을 날마다 한 번 받게 된다).
2. **삭제 요청 하나에 드는 시간.** 한 사이클에 정리할 기기 수(해석 13의 다섯)를 이 값으로 다시 정한다. 동기화 잠금을 쥔 채 지우기 때문이다.

## 전체 제약

- **쓰지 않는 파일:** 정리하는 기기는 다른 기기의 파일과 `sync.json`에 쓰지 않는다. 지우기만 한다. 옮겨 담는 곳은 자기 파일뿐이다.
- **지우지 않는 파일:** 다른 주소의 파일, 폐기한 이름이 아닌 모르는 이름의 파일, 읽지 못한 파일이 있는 기기의 파일은 지우지 않는다.
- **시각:** 90일은 드라이브의 `modifiedTime`끼리 비교한다. 기기 시계(`Date.now()`)는 다시 시도하는 간격과 기기 정보 파일을 다시 쓰는 간격에만 쓴다. 응답의 `Date` 헤더는 쓰지 않는다. 앱 코드가 읽을 수는 있지만 구글 문서가 약속하지 않는다(`docs/topics/sync.md` known-issues §39).
- **키와 기록:** `localStorage`에 새 키를 더하지 않는다(알림의 ③을 고르면 하나 더한다). 파일 기록(`bible-drive-files`)의 맨 위 칸은 그대로 두고, 다른 파일의 항목(`others[식별자]`)에 `deleteRequested`만 더한다. 2.3.21은 그 항목에서 아는 칸만 남기고(`cycle.js otherEntry`) 다른 기기의 기기 정보 파일을 적지 않으므로, 되돌렸다 올라오면 그 파일을 한 번 다시 받는다.
- **드라이브 요청:** 새 요청 종류가 없다. 목록(`listAppFiles`), 받기(`downloadFile`), 올리기(`uploadFile`), 지우기(`deleteFile`)를 그대로 쓴다. 정리가 있는 사이클에만 목록 한 번과 삭제 요청이 더해진다.
- **동기화 기록:** 계정을 알아볼 값과 파일 이름은 적지 않는다(ADR-077 §5). 새 기록은 `CLEANUP`(무엇을, 까닭, 파일 수), `CLEANUP_HELD`(까닭, 파일과 체크섬마다 한 번), `RELIST`, `DELETE_STALE`, `DELETE_RETIRED`다. `sync.json`의 삭제는 지금의 `DELETE_LEGACY`를 쓴다.
- **화면 글:** 낫표를 쓰지 않고(`tests/unit/screen-text.test.js`), 결과부터 쓴다(`docs/writing.md` pitfalls §29).
- **문서, 커밋, 검증, 새 스크립트의 등록:** 2단계 계획(`docs/archive/design/drive-sync-redesign-stage2-plan.md`)의 「전체 제약」과 같다. 새 스크립트 `cleanup.js`는 `index.html`(`cycle.js` 앞), `sw.js`의 `SHELL_FILES`, `docs/architecture.md`의 모듈 표에 넣는다.

## 해석과 판단

설계와 ADR-081이 정하지 않았거나 4단계 계획으로 넘긴 것을 이렇게 정했다(Claude 판단, 2026-12-16). 설계나 ADR과 다른 곳은 항목마다 적었고, 작업 1이 그 문서를 고친다.

1. **정리는 보통 사이클만 한다.** 지우려면 같은 사이클에서 자기 파일을 올려야 하는데 받기만 하는 사이클은 올리지 않는다. 바뀐 것이 없는 받기는 목록도 받지 않는다. 「파일도 삭제」가 먼저 실행하는 사이클과 처음 연결한 사이클도 보통 사이클이라 정리한다. 새 기기 식별자를 만든 사이클, 병합 결과나 파일 기록을 저장하지 못한 사이클은 정리하지 않는다.
2. **드라이브의 지금 시각은 목록에서 읽는다.** 그 사이클이 받은 목록에서 이 주소의 파일(기기마다의 파일과 `sync.json`, 자기 파일 포함) 가운데 가장 늦은 `modifiedTime`을 지금으로 본다. 모두 드라이브가 매긴 값이다. 이 앱의 어느 버전도 `modifiedTime`을 보내지 않는다. 그 이름은 2단계의 목록 요청에서 처음 코드에 나온다(`git log -S modifiedTime`). 다른 주소의 파일, 모르는 이름, 폐기한 이름의 시각은 쓰지 않는다. 누가 썼는지 모르는 값이다.
   - 이 값은 실제 시각보다 늦지 않다. 그래서 어떤 기기도 실제보다 오래된 것으로 보이지 않는다. 날마다 쓰는 기기는 기기 정보 파일을 하루에 한 번 쓰므로 실제와의 차이가 하루 안이다.
   - 오래 동기화하지 않다가 돌아온 기기는 첫 사이클의 목록이 모두 옛 시각이라 아무것도 오래됐다고 판단하지 못한다. 그 사이클이 자기 파일을 올리므로 다음 보통 사이클부터 판단한다.
   - 지우기 직전에 다시 받은 목록에는 방금 올린 자기 파일이 있어 실제 시각과 거의 같다. 90일은 그 목록으로 한 번 더 확인한다.
3. **오래된 기기는 기기 단위로, 그 기기의 모든 파일 가운데 가장 늦은 `modifiedTime`으로 잰다.** 지금보다 90일(7,776,000초)을 넘게 앞서면 오래된 기기다. 정확히 90일이면 아니다.
   - ADR-081 §7은 기기 정보 파일의 `modifiedTime`으로 잰다고 적었고, 설계 「동기화 한 번의 차례」의 9는 「그 기기의 파일 가운데 가장 늦은 변경」이라고 적었다. 설계의 것을 따른다. 기기 정보 파일이 없는 기기(올리다 멈춘 기기, 일부만 지워진 기기)도 잴 수 있고, 이 값은 기기 정보 파일의 시각보다 이르지 않아 더 늦게 지우는 쪽이다.
   - 이름의 기기 식별자가 같은 파일을 한 기기의 파일로 본다. 이 빌드가 모르는 종류의 파일도 그렇게 센다(`drive-files.js ownerOf`).
   - `modifiedTime`이 없거나 날짜로 읽히지 않는 파일이 하나라도 있으면 그 기기는 오래됐다고 판단하지 않는다.
4. **다른 기기의 기기 정보 파일을 읽는다.** 지금 코드는 다른 기기의 기기 정보 파일을 받지 않는다(`cycle.js run`의 「Another device's info file holds nothing to merge」). 그래서 삭제 요청 표시를 볼 기기가 없다. 4단계는 그 파일도 다른 파일처럼 체크섬이 달라졌을 때 받고, 파일 기록의 그 항목에 `deleteRequested`를 적는다. 본문이 같으면 날마다 다시 써도 체크섬이 같으므로, 받는 것은 그 기기가 앱을 업데이트했을 때와 표시를 쓰거나 지웠을 때뿐이다. 받기만 하는 사이클도 읽고 적는다.
5. **한 기기는 통째로 정리하거나 그대로 둔다.** 그 기기의 파일 가운데 하나라도 아래에 해당하면 그 기기의 파일은 하나도 지우지 않는다.
   - 이 빌드가 모르는 종류의 파일(나중 버전의 기능)
   - 형식이 맞지 않아 건너뛴 파일(`schemaVersion`이 다른 파일 포함)
   - 이번 사이클까지 지금의 체크섬으로 합쳐 저장하지 못한 파일(받지 못함, JSON이 아닌 본문, 목록에 체크섬이 없음)
   - 표시를 읽어야 하는데 읽지 못한 기기 정보 파일

   일부만 지우면 그 기기의 남은 파일이 무엇인지 설명할 수 없고, 나중 버전의 파일을 옛 버전이 지우게 된다. 이름의 뒷부분(`-delta`, `-<해>`)이 붙은 파일과 같은 이름이 둘인 파일은 2.3.20부터 모두 합치므로 정리한다.
6. **이 빌드가 모르는 칸이 든 읽기 기록 파일을 가진 기기는 정리하지 않는다**(설계 「범위 밖과 남은 일」의 4단계 첫째).
   - 모르는 칸은 읽기 기록(`reading`) 바로 아래의 칸에서 문제가 된다. 두 사본의 값이 다르면 수정 시각이 없어 같은 시각 규칙으로 한쪽만 남긴다(`store-v2.js _copyUnknown`). 그 칸을 아는 버전이라면 둘을 합쳤을 값이다. 예를 들어 절 단위 읽기 기록(ADR-078 §3)의 `verses`는 기기마다의 값을 담는데, 그 칸을 모르는 4단계의 기기는 한 기기의 `verses`만 남긴다. 그 상태로 원래 파일을 지우면 다른 쪽 값이 드라이브에서 사라진다.
   - 그래서 정리할 기기를 고른 뒤 올리기 전에 그 기기의 `progress` 파일을 한 번 더 받아 모르는 칸이 있는지 본다. 하나라도 있으면 그 기기는 정리하지 않고, 파일과 체크섬마다 한 번 기록한다(`CLEANUP_HELD`). 본 결과는 페이지를 연 동안 파일과 체크섬마다 기억해, 사이클마다 다시 받지 않는다. 값이 같은지는 비교하지 않는다. 그 칸을 아는 버전의 기기가 정리한다.
   - 설계가 든 다른 방법(원본마다 따로 보존)은 채택하지 않는다. 지금 그런 칸을 쓰는 버전이 없는데 새 저장 구조가 필요하다.
   - 북마크 항목과 설정 항목 안의 모르는 칸은 그 항목의 수정 시각으로 남길 사본이 정해지므로 해당하지 않는다. 동기화 문서 맨 위의 모르는 칸은 어느 파일에도 올리지 않는데(2단계), 그런 칸을 쓰는 버전이 없다. `sync.json`은 해석 11을 따른다.
7. **옮겨 담은 것은 그 사이클에서 올려 확인한다.** 이 앱은 다른 기기의 변경을 합친 것만으로는 올리지 않는다(ADR-081 §3). 그래서 정리하는 기기의 문서에는 옛 기기의 내용이 있어도 드라이브의 자기 파일에는 없을 수 있다. 정리할 것을 고르면 그 파일이 담는 기능의 자기 파일을 모두 해시와 상관없이 올릴 목록(`forced`)에 넣는다. 읽은 때의 기록은 모든 해 파일, `sync.json`은 다섯 기능 모두다. 그 올리기가 모두 이 사이클에서 성공으로 답하고 파일 식별자를 받았을 때만 지운다. 앞 사이클에서 올렸다는 기록은 두지 않는다. 멈췄다 다시 하면 한 번 더 올린다.
8. **지우기 직전에 목록을 한 번 더 받고, 그 뒤의 경쟁 상태는 받아들인다**(설계 「범위 밖과 남은 일」의 4단계 둘째).
   - 올리기가 끝나면 목록을 다시 받아, 고른 기기마다 그 기기의 모든 파일이 처음 목록과 같은 체크섬과 `version`인지, 새 파일이 없는지, 여전히 오래됐거나 표시가 있는지 본다. 하나라도 다르면 그 기기는 이번에 건너뛴다. 처음 목록에 있던 파일이 없는 것은 괜찮다(다른 기기가 지우는 중이다).
   - 이것으로 그 기기의 쓰기를 놓칠 수 있는 시간이 「처음 목록부터 삭제 요청까지」(사이클 전체)에서 「다시 받은 목록부터 삭제 요청까지」로 줄어든다. 없애지는 못한다. 드라이브에 조건부 삭제가 없다.
   - 그 남은 시간에 그 기기가 쓰면 새 내용이 지워진다. 잃지는 않는다. 그 기기 안에 데이터가 있고, 그 기기는 다음 보통 사이클에서 목록에 없는 자기 파일을 적어 둔 것과 상관없이 모두 다시 올린다(`cycle.js needsFeature`와 `needsDevice`, `cycle.test.js` 21). 시험으로 확인한다(작업 5의 68).
   - 파일마다 지우기 전에 메타데이터를 다시 받는 방법은 요청이 두 배가 되고 그 시간을 없애지도 못해 쓰지 않는다.
9. **지우는 차례는 기능 파일 먼저, 기기 정보 파일 마지막이다.** 도중에 멈춰도 남은 파일에 표시와 마지막으로 쓴 때가 남는다. 삭제 요청마다 직전에 계정을 다시 본다. 404는 지운 것으로 본다. 401은 사이클의 401이다. 그 밖의 실패는 정리를 거기서 멈추고 사이클은 마친 것으로 끝낸다. 올리기는 이미 끝났으므로 동기화 실패로 알릴 일이 아니다.
10. **자기가 지운 파일은 사라진 파일로 세지 않는다.** 지운 파일의 식별자를 파일 기록의 지난 목록(`listed`)과 다른 파일의 항목(`others`)에서 뺀다. 빼지 않으면 다음 사이클이 「다른 기기의 파일이 사라졌다」로 보고 방금 올린 파일을 다시 올린다. 다른 기기들은 지금 규칙대로 그 기능의 자기 파일을 한 번 올린다. 그 기기들은 누가 왜 지웠는지 알 수 없으므로 이 규칙은 바꾸지 않는다.
11. **`sync.json`은 파일마다 따로, 자기 `modifiedTime`으로 본다.**
    - 이 주소의 `sync.json` 가운데 지금의 체크섬으로 합쳐 저장했고 90일 넘게 바뀌지 않은 것을 지운다. 옮겨 담을 자기 파일은 다섯 기능 모두다(해석 7).
    - 동기화 문서가 아니라서 건너뛴 `sync.json`도 90일이 넘으면 지운다. 합칠 것이 없고, 옛 버전도 그런 파일은 자기 문서로 덮어쓴다. 「파일도 삭제」가 이미 같은 판단을 한다(`cycle.js run`의 `legacyUnmerged`). 받지 못했거나 본문이 JSON이 아닌 `sync.json`은 지우지 않는다.
    - 모르는 칸은 보지 않는다. 배포한 버전이 `sync.json`에 쓴 칸은 모두 이 빌드가 알고, 새 버전은 `sync.json`에 쓰지 않는다. `sync.json`은 반드시 정리한다는 결정(ADR-081 §7, 2026-12-15)과 맞다.
    - 확인과 삭제 사이에 옛 버전이 쓴 것은 해석 8과 같고, 옛 버전은 지워진 파일을 자기 데이터로 다시 만든다(ADR-081 §7).
    - `sync.json`은 「다른 기기의 파일」로 세지 않는다(ADR-081 §6, 그대로).
12. **폐기한 이름의 파일은 읽지 않고 지운다**(사용자 요청 2026-12-16).
    - ADR-081 §1의 「모르는 이름의 파일은 읽지도 쓰지도 지우지도 않는다」는 그대로 둔다. 거기에 폐기한 이름의 목록을 더한다. 목록에 넣는 조건은 셋이다. 옛 버전이 그 이름으로 썼다. 지금의 어느 버전도 그 이름을 읽거나 쓰지 않는다. 계획한 설계도 그 이름을 쓰지 않는다고 ADR에 적혀 있다. 한 번 넣은 이름은 다시 쓰지 않는다.
    - 목록은 파일 이름 전체의 정규식이다. 「사용자가 정할 것」의 2가 ①이면 `^notes-index\.json$`과 `^note-[0-9a-f-]{36}\.json$` 둘이고, 아니면 비어 있다.
    - 지우는 조건은 그 파일의 `modifiedTime`이 90일 넘게 지난 것 하나다. 내용을 읽는 버전이 없어 옮겨 담지 않고, 자기 파일을 올리지도 않는다. 90일을 두는 까닭은 누가 아직 쓰는 이름을 잘못 넣었을 때 쓰는 동안에는 지워지지 않게 하려는 것이다.
    - **어느 주소에서든 지운다.** 「dev 주소는 접두사 없는 이름을 건드리지 않는다」는 규칙은 다른 주소가 쓰는 데이터를 지키려는 것이다. 폐기한 이름은 어느 주소도 쓰지 않는 데이터다. 주소 접두사(2026-12-12, PR #921)가 생기기 전의 이름이라 어느 주소의 빌드가 썼는지도 이름으로 알 수 없다. 운영 주소만 지우게 하면 운영을 쓰지 않는 계정에는 계속 남는다. 대가로 dev에서 시험하는 빌드의 목록이 틀리면 운영 주소의 파일을 지울 수 있다. 그래서 목록은 ADR-081 §1에 두고, 시험이 이 빌드가 쓰는 이름과 겹치지 않는 것을 확인한다.
    - 폐기한 이름은 「다른 기기의 파일」로 세지 않는다. 지금은 `note-<36자>.json`이 `<종류>-<기기>.json` 형식으로 읽혀(`drive-files.js ownerOf`) 운영 주소에서 다른 기기의 파일로 세어진다. 그 계정의 「파일도 삭제」는 늘 표시만 남긴다. `notes-index.json`은 그렇게 읽히지 않는다.
13. **한 사이클에 다섯 대까지 정리하고, 실패한 것은 한 시간 뒤에 다시 한다.** 지우는 동안 동기화 잠금을 쥐고 있어서다. 삭제를 요청한 기기를 먼저, 그다음 가장 오래 쓰지 않은 기기부터 고른다. `sync.json`과 폐기한 이름은 이 수에 넣지 않는다. 다시 받은 목록에서 달라졌거나 삭제 요청이 실패한 것은 그 페이지에서 한 시간(`CLEANUP_RETRY_MS`, 기기 시각) 동안 다시 고르지 않는다. 고를 때마다 자기 파일을 다시 올리기 때문이다. 다섯은 「먼저 확인할 것」의 2로 다시 정한다.
14. **「다른 기기의 파일이 있는가」는 정리한 뒤 남은 것으로 센다.** 사이클의 결과 `hasOthers`는 정리가 끝난 뒤에도 드라이브에 남은 다른 기기의 파일이 있다는 뜻이 된다. 「파일도 삭제」는 그 값으로 표시를 남길지 바로 지울지 정한다(지금 코드 그대로).
    - ADR-081 「검토한 대안」은 「다른 기기가 없으면」을 「90일 안에 쓴 다른 기기가 없으면」으로 보는 안을 채택하지 않았고(2026-12-15), 재검토 조건을 4단계로 적었다. 다시 보았고 그 안은 여전히 채택하지 않는다. 오래된 기기의 파일을 세지 않는 것이 아니라, 먼저 옮겨 담아 지우고 남은 것을 센다. 지우지 못한 오래된 기기의 파일(읽지 못한 파일이 있는 기기)은 지금처럼 다른 기기의 파일이다.
    - 대가는 ADR-081 §7이 이미 받아들인 것이다. 90일 넘게 동기화하지 않은 기기는 기다리지 않는다. 그 기기가 돌아오면 자기 데이터로 파일을 다시 만들고, 「파일도 삭제」로 연결을 해제한 기기에서 마지막에 지운 북마크가 그 기기에는 남아 있을 수 있다.
15. **알림은 오래된 기기를 정리한 보통 사이클이 끝날 때 한 번이다**(「사용자가 정할 것」의 1에서 ①을 고를 때). 이 기기의 삭제 요청이 성공으로 답한 오래된 기기가 한 대라도 있을 때만 띄운다. 삭제를 요청한 기기, `sync.json`, 폐기한 이름만 정리한 사이클과 「파일도 삭제」의 사이클은 띄우지 않는다. 알렸는지를 저장하지 않는다. 사이클의 결과에 정리한 수를 담아 상태 기계가 띄운다(저장 공간 안내 `_noticeStorageFull`과 같은 스낵바).
16. **기기 정보 파일은 적어 둔 때가 지금 기기 시각보다 늦어도 다시 쓴다.** 지금은 「적어 둔 때에서 24시간이 넘게 지났으면」만 본다(`cycle.js needsDevice`). 시계가 빨랐을 때 쓴 기기는 시계를 고친 뒤 그 차이만큼 다시 쓰지 않아, 다른 기기에 오래된 기기로 보일 수 있다.
17. **파일 기록의 맨 위 칸과 문서 해시의 표기(`s2:`)는 그대로 둔다.** 2.3.21과 4단계가 같은 기록을 이어 쓰게 하려는 것이다. 더하는 것은 다른 파일의 항목의 `deleteRequested`뿐이다.
18. **앞 버전 시험의 대상은 4단계가 운영에 배포될 때의 운영 버전이다.** 지금은 2.3.21이다. 시험은 마지막 정식 태그로 한다(`tests/README.md` 「앞 버전과 함께 쓰는 시험」).

## 지우는 조건

자기 것이 아닌 파일을 지우는 조건이다. 하나라도 맞지 않으면 지우지 않고 다음 보통 사이클에서 처음부터 다시 본다.

**다른 기기의 파일**(기기 단위로 모두 만족해야 한다)

1. 보통 사이클이고, 새 기기 식별자를 만들지 않았고, 병합 결과와 파일 기록을 저장했다(해석 1).
2. 그 기기가 삭제를 요청했거나 오래된 기기다(해석 3, 4). 삭제 요청은 지금의 체크섬으로 읽은 기기 정보 파일의 표시로 판단한다.
3. 그 기기의 모든 파일이 이 빌드가 읽는 종류이고, 목록의 체크섬이 이 기기가 합쳐 저장한 때 적어 둔 체크섬과 같다(해석 5). 체크섬은 병합 결과를 저장한 뒤에만 적으므로, 이것이 「내용이 이 기기의 문서에 있다」는 뜻이다.
4. 그 기기의 `progress` 파일에 이 빌드가 모르는 칸이 없다(해석 6).
5. 그 기기의 파일이 담는 기능의 자기 파일을 이 사이클에서 모두 올렸고, 모두 성공으로 답해 파일 식별자를 받았다(해석 7). 확인하지 못한 자기 파일이 그 가운데 있으면 올리지 못하므로 만족하지 못한다.
6. 올린 뒤 다시 받은 목록에서 그 기기의 모든 파일이 3과 같은 체크섬과 `version`이고, 새 파일이 없고, 2가 여전히 참이다(해석 8).
7. 삭제 요청 직전에 기억한 계정이 그대로다.

**`sync.json`**(파일마다): 위 1, 5(다섯 기능 모두), 6, 7과 같고, 2 대신 그 파일의 `modifiedTime`이 90일 넘게 지났으며, 3 대신 지금의 체크섬으로 합쳐 저장했거나 동기화 문서가 아니라서 건너뛰었다(해석 11).

**폐기한 이름**(파일마다): 보통 사이클이고, 그 파일의 `modifiedTime`이 90일 넘게 지났고, 삭제 요청 직전에 기억한 계정이 그대로다(해석 12).

## 넘겨받은 것의 판정

`docs/design/drive-sync-redesign-plan.md` 「다음 단계」의 4단계, 설계 「범위 밖과 남은 일」의 4단계, `docs/topics/sync.md` 「남은 일」에서 삭제, 정리, 옛 기기와 관련된 것이다. 범위 밖으로 판정한 것은 주제 문서에 그대로 둔다.

| 넘겨받은 것 | 판정 | 까닭 |
| --- | --- | --- |
| `sync.json`은 반드시 정리한다(계획 「다음 단계」, ADR-081 §7) | 범위 안(작업 5) | 해석 11 |
| 정리했을 때의 알림 문구(계획 「다음 단계」) | 사용자가 정한다(「사용자가 정할 것」의 1, 「고를 문구」) | 알릴지부터 다시 묻는다 |
| 연결 해제 창의 질문이 실제 동작과 맞지 않는 경우(계획 「다음 단계」, `pending-decisions.md` 3-29) | 사용자가 정한다(「사용자가 정할 것」의 4) | 4단계 뒤에는 동기화하는 다른 기기가 있으면 실제로 지워지고, 오래된 기기의 파일만 남았으면 바로 지워진다(해석 14). 맞지 않는 경우는 다른 기기의 파일이 있는데 그 기기가 다시 동기화하지 않을 때만 남는다 |
| 모르는 칸의 값이 사본마다 다를 때의 정리(설계 「범위 밖과 남은 일」) | 범위 안(작업 2, 5) | 해석 6. 그런 파일을 가진 기기는 정리하지 않는다 |
| 확인과 삭제 사이의 경쟁 상태(설계 「범위 밖과 남은 일」) | 범위 안(작업 5) | 해석 8. 쓰기를 놓칠 수 있는 시간을 줄이고, 남은 경우는 돌아온 기기가 자기 파일을 다시 만들므로 받아들인다 |
| 「다른 기기가 없으면」의 뜻을 다시 본다(ADR-081 「검토한 대안」의 재검토 조건) | 범위 안(작업 5) | 해석 14 |
| 삭제를 요청한 기기의 파일을 지우는 기기가 없다(`sync.md` 「지금 동작」) | 범위 안(작업 5) | 해석 4 |
| 보낼 데이터의 해시를 적는 자리가 하나라 잘못 만든 새 식별자의 옛 파일(`sync.md` 「남은 일」) | 범위 안(따로 할 일 없음) | 옛 식별자의 파일은 다른 기기의 파일이므로 90일 뒤 정리된다. 옛 식별자가 복원한 다른 기기의 것일 수 있어 더 일찍 지우지 않는다. 잘못 판단하는 일 자체는 범위 밖이다 |
| 형식이 맞지 않게 올라간 자기 설정 파일과 읽던 위치 파일(`sync.md` 「남은 일」) | 사용자가 정한다(「사용자가 정할 것」의 3, 작업 7) | 그대로 두면 그런 기기는 조건 5를, 그런 파일을 가진 기기는 조건 3을 만족하지 못한다 |
| 「파일도 삭제」가 받지 못한 자기 `-delta` 파일도 지운다(`sync.md` 「남은 일」) | 범위 밖 | 그 이름을 쓰는 버전이 아직 없다. 3단계 계획이 그 파일을 자기가 쓰는 파일로 바꾸며 함께 고친다(3단계 계획 해석 9). 다른 기기의 `-delta` 파일은 4단계가 다른 파일처럼 합친 뒤 지운다 |
| 받지 못한 자기 파일을 남긴 사이클이 곧바로 다시 시도하지 않는다(`sync.md` 「남은 일」) | 범위 밖 | 상태 기계의 다시 시도 규칙이다. 그런 사이클은 정리하지 않을 뿐이고(조건 5), 다음 보통 사이클에서 다시 본다 |
| 보통 사이클이 동기화 잠금을 끝없이 기다린다, 30초 시간 제한이 본문을 보내는 시간까지 잰다, 멈춘 페이지에서 로그아웃해도 멈춤 줄이 남는다(`sync.md` 「남은 일」) | 범위 밖 | 삭제나 정리와 상관이 없다. 4단계는 한 사이클에 정리하는 기기를 다섯 대로 제한해 잠금을 쥐는 시간을 늘리지 않는다(해석 13) |
| 북마크 삭제 기록의 정리(`sync.md` known-issues §39) | 범위 밖 | 4단계는 파일을 지우고 삭제 기록은 옮겨 담는다. 삭제 기록을 지우는 일은 정하지 않았다 |
| 정리의 조건은 변경분 파일의 올리기도 포함한다(3단계 계획 작업 7) | 범위 밖(3단계가 한다) | 4단계는 변경분 파일을 쓰지 않는다. 조건 5를 「그 기능의 자기 파일 모두」로 적어 3단계가 변경분 파일을 더하면 된다 |
| 노트 실험 파일처럼 쓰지 않는 파일이 쌓이지 않게 한다(사용자 요청 2026-12-16) | 범위 안(작업 2, 5), 이름은 사용자가 정한다(「사용자가 정할 것」의 2) | 해석 12 |

## 검토할 곳

시험이 다루지 않으면 실제 계정에서 문제가 되기 쉬운 입력 다섯이다. 줄마다 맡은 시험을 적었다.

1. **시각의 경계와 빠진 값.** 정확히 90일인 기기와 1초 넘은 기기, `modifiedTime`이 없거나 날짜로 읽히지 않는 파일, 목록에 이 주소의 파일이 자기 것뿐일 때(작업 3의 `a device is aged …`, `a file whose modifiedTime is missing …`, 작업 5의 58).
2. **읽지 못하는 파일이 섞인 기기.** 모르는 종류, `schemaVersion` 2, 받지 못한 파일, JSON이 아닌 본문, 체크섬이 없는 파일, 모르는 칸이 든 `progress` 파일(작업 3의 `a device is left out …`, 작업 5의 65, 66).
3. **삭제 요청의 답과 그 직전의 쓰기.** 404, 5xx, 응답 없음, 401, 다시 받은 목록과 삭제 사이에 그 기기가 쓴 경우(작업 5의 67-70).
4. **기기의 파일 구성.** 기기 정보 파일만 있는 기기, 기기 정보 파일이 없는 기기, 같은 이름이 둘인 파일, `-delta`나 해가 붙은 파일(작업 3의 `a device ages by its newest file …`, 작업 5의 60).
5. **폐기한 이름과 비슷한 이름.** `note-<36자>-<뒷부분>.json`, `notes-<36자>.json`, `dev-notes-index.json`, 이 빌드가 쓰는 모든 이름(작업 2의 `names like a retired one …`, `no name this build writes is retired`, 작업 5의 77).

---

### 작업 1: 정한 것을 ADR과 설계에 옮긴다

**파일:**
- 고침: `docs/decisions/081-per-device-sync-files.md`(§1, §6, §7, 「검토한 대안」), `docs/decisions/026-notes.md`(§3, 「사용자가 정할 것」의 2가 ①일 때), `docs/decisions/079-sync-timing.md`(알림을 바꿀 때), `docs/design/drive-sync-redesign.md`(「동기화 한 번의 차례」의 9, 「드라이브의 파일」, 「범위 밖과 남은 일」), `docs/pending-decisions.md`

- [ ] **1단계: 「사용자가 정할 것」의 답을 옮긴다.**
  - ADR-081 §1: 폐기한 이름의 규칙과 목록(이름, 쓴 버전, 쓴 때, 폐기한 까닭), 어느 주소에서든 지운다는 것(해석 12).
  - ADR-081 §6: 「다른 기기의 파일」은 정리한 뒤 남은 것으로 센다(해석 14). 폐기한 이름은 세지 않는다.
  - ADR-081 §7: 90일을 재는 값(해석 2, 3), 통째로 정리하는 규칙(해석 5, 6), 올린 뒤 다시 받는 목록(해석 7, 8), 알림의 결정.
  - ADR-081 「검토한 대안」: 고르지 않은 안을 날짜, 이유, 재검토 조건과 함께 적는다. 기기 정보 파일만으로 재기, 응답의 `Date` 헤더로 재기, 모르는 칸을 원본마다 보존하기, 파일마다 메타데이터를 다시 받기, 모르는 이름을 모두 지우기, 운영 주소만 폐기한 이름을 지우기다.
  - ADR-026 §3: 노트 파일의 이름(①일 때).
- [ ] **2단계: 고친 문서마다 `python3 tools/prose/prose.py lint --detail <파일>`을 실행한다.**
- [ ] **3단계: 커밋한다.** `docs: 정리의 조건과 폐기한 이름`

### 작업 2: 폐기한 이름과 모르는 칸(`drive-files.js`, `store-v2.js`)

**파일:**
- 고침: `js/sync/drive-files.js`, `js/sync/store-v2.js`, `js/types.d.ts`
- 시험: `tests/unit/drive-files.test.js`, `tests/unit/store-v2.test.js`

**인터페이스:**
- 내놓는 것(`window.syncDriveFiles`):
  - `RETIRED`: 폐기한 이름의 정규식 배열이다. 주소 접두사와 상관없이 이름 전체와 비교한다.
  - `isRetired(name): boolean`: 폐기한 이름인지다.
- 내놓는 것(`window.syncStoreV2`):
  - `unknownReadingFields(data): string[]`: `progress` 파일의 데이터에서 이 빌드가 모르는 칸의 이름이다. 아는 칸은 `counts`, `partial`, `cheered`, `log`다(`_READING_KNOWN`).

- [ ] **1단계: 실패하는 시험을 쓴다.**
  - `isRetired reads notes-index.json and note-<36 chars>.json on the production host and the dev host alike`
  - `names like a retired one are not retired: note-<36 chars>-<suffix>.json, notes-<36 chars>.json, dev-notes-index.json, Notes-Index.json`(검토할 곳 5)
  - `no name this build writes is retired`: 모든 종류(`KINDS`)의 `ownName`(해가 있는 것과 없는 것), `legacyName`을 두 주소에서 만들어 `isRetired`가 거짓인 것을 확인한다(검토할 곳 5).
  - `unknownReadingFields lists the fields this build does not know, and none for the data ownFiles writes`
- [ ] **2단계: 실행해 실패를 확인한다.** `node --test tests/unit/drive-files.test.js tests/unit/store-v2.test.js`
- [ ] **3단계: 구현한다.** 「사용자가 정할 것」의 2가 ①이 아니면 `RETIRED`는 빈 배열이고, 첫 시험은 임시 목록을 넣어 실행한다.
- [ ] **4단계: 실행해 통과를 확인한다.** `npm run typecheck && node --test tests/unit/*.test.js`
- [ ] **5단계: 커밋한다.** `feat: 폐기한 드라이브 파일 이름과 읽기 기록의 모르는 칸 찾기`

### 작업 3: 정리할 것 고르기(`cleanup.js`)

**파일:**
- 새로: `js/sync/cleanup.js`, `tests/unit/cleanup.test.js`
- 고침: `index.html`, `sw.js`, `js/types.d.ts`, `tests/unit/harness.js`(`loadDevice`가 불러오는 모듈에 더한다)

**인터페이스:**
- 쓰는 것: `syncDriveFiles.parseName`, `ownerOf`, `legacyName`, `isRetired`
- 내놓는 것(`window.syncCleanup`). 모두 순수 함수이고 기기 시계를 읽지 않는다.
  - `STALE_MS = 90 * 24 * 60 * 60 * 1000`, `MAX_DEVICES = 5`
  - `serverNow(files): number | null`: 목록에서 이 주소의 파일 가운데 가장 늦은 `modifiedTime`(밀리초)이다. 없으면 `null`이다(해석 2).
  - `pick({files, others, deviceId}): Picked`: 정리할 것이다. `files`는 목록, `others`는 이 사이클의 병합까지 적은 다른 파일의 항목이다.
    - `Picked`는 `{now, devices, legacy, retired}`다.
    - `devices`는 `{deviceId, why: "requested" | "aged", files, kinds}`의 배열이다. `files`는 지울 차례대로(기기 정보 파일이 마지막), `kinds`는 옮겨 담을 기능이다. 삭제를 요청한 기기가 먼저, 그다음 가장 오래 쓰지 않은 기기부터 `MAX_DEVICES`까지다.
    - `legacy`는 지울 `sync.json`의 목록, `retired`는 지울 폐기한 이름의 목록이다.
  - `stillHolds(first, second, device): boolean`: 다시 받은 목록(`second`)에서 그 기기가 해석 8의 조건을 만족하는지다. `sync.json`에도 같은 함수를 쓴다.

- [ ] **1단계: 실패하는 시험을 쓴다.**
  - `serverNow is the newest modifiedTime among this host's device files and sync.json; another host's files, unknown names and retired names are left out; null with none`
  - `a device is aged when its newest file is more than STALE_MS before serverNow: at exactly STALE_MS it stays, one second past it goes`(검토할 곳 1)
  - `a file whose modifiedTime is missing or unreadable keeps its device from ever being aged`(검토할 곳 1)
  - `a device ages by its newest file whether or not it has a device file; a device with only a device file is picked with no kinds`(검토할 곳 4)
  - `a requested device is picked whatever its age, from the request noted at the device file's listed checksum; a device file whose checksum changed since is not trusted`
  - `a device is left out when one of its files is of an unknown kind, noted skipped, not noted at its listed checksum, or listed with no checksum`(검토할 곳 2)
  - `files with a suffix and two files of one name are picked with their device`(검토할 곳 4)
  - `each sync.json goes by its own modifiedTime: merged or skipped at its listed checksum it is picked, not noted it is not`
  - `this device's own files, the other host's files and unknown names are never picked`
  - `a retired name more than STALE_MS old is picked on both hosts and is no device's file`
  - `requested devices come first, then the longest unwritten, MAX_DEVICES at most`
  - `stillHolds is false when a file's checksum or version differs, a file of the device appeared, the request is gone or the device is no longer aged; a file gone from the second listing is fine`
- [ ] **2단계: 실행해 실패를 확인한다.** `node --test tests/unit/cleanup.test.js`
- [ ] **3단계: 구현한다.** `index.html`에서는 `drive-book.js` 뒤, `cycle.js` 앞에 둔다.
- [ ] **4단계: 실행해 통과를 확인한다.** `npm run typecheck && node --test tests/unit/*.test.js`
- [ ] **5단계: 커밋한다.** `feat: 드라이브에서 정리할 파일 고르기`

### 작업 4: 하네스의 가짜 드라이브

**파일:**
- 고침: `tests/unit/harness.js`

**인터페이스:**
- `makeDriveWorld()`에 더하는 것:
  - `advance(ms)`: 세계의 시계를 앞으로 옮긴다. 그 뒤의 쓰기가 그 시각의 `modifiedTime`을 받는다.
  - `put(name, body, {createdTime, modifiedTime})`: `modifiedTime`을 정해(없는 값 `null` 포함) 파일을 넣는다.
  - `failDelete(id, status)`: 그 파일의 삭제 요청에 그 상태로 답한다(`null`이면 그만둔다). `holdDelete(id)`: 그 파일의 다음 삭제 요청을 `release()`를 호출할 때까지 보류한다(`holdUpload`와 같다).
- 지금 있는 `holdUpload`, `loseResponse`, `failUpload`, `failDownload`, `failList`, `hideFromList`는 그대로 쓴다.

- [ ] **1단계: 하네스를 고치고 지금 시험이 그대로 통과하는지 본다.** `node --test tests/unit/*.test.js`
- [ ] **2단계: 커밋한다.** `test: 가짜 드라이브의 시각 옮기기와 삭제 실패`

### 작업 5: 사이클의 정리 단계(`cycle.js`)

**파일:**
- 고침: `js/sync/cycle.js`, `js/types.d.ts`
- 시험: `tests/unit/cycle.test.js`

**인터페이스:**
- 쓰는 것: `syncCleanup.pick`, `stillHolds`(작업 3), `syncStoreV2.unknownReadingFields`, `syncDriveFiles.isRetired`(작업 2)
- 바뀌는 것:
  - 다른 파일의 항목(`OtherFileEntry`)에 `deleteRequested?: true`를 더한다.
  - 사이클의 결과(`CycleOutcome`)의 `done`에 `cleaned: {aged, requested, legacy, retired}`(지운 기기 수와 파일 수)를 더한다. `hasOthers`는 정리한 뒤 남은 것으로 센다(해석 14).
  - `syncCycle.CLEANUP_RETRY_MS = 60 * 60 * 1000`을 내놓는다.
- `finishDelete`의 인자와 결과는 바뀌지 않는다.

- [ ] **1단계: 실패하는 시험을 쓴다.** 번호는 지금 시험(56까지)에 잇는다.
  - 57. `a device unwritten for 90 days is merged, this device's files of its features go up, then its files are deleted, the device file last`: 요청의 차례가 올리기, 목록, 삭제다. 지운 뒤 그 기기의 북마크와 삭제 기록이 이 기기의 파일에 있다.
  - 58. `90 days is measured in Drive's modifiedTime: a device clock a year ahead or a year behind cleans the same devices`(검토할 곳 1)
  - 59. `a device back after a long rest judges nothing aged in its first cycle and cleans in its next`(해석 2)
  - 60. `a device with no device file, one with only a device file, two files of one name and a -delta file are each cleaned whole`(검토할 곳 4)
  - 61. `a delete-requested device is cleaned at first sight whatever its age and counted as requested`
  - 62. `a device that took its request back is not cleaned: the device file is read again when its checksum changes`
  - 63. `nothing is deleted unless every needed upload was answered: a failed upload, a lost answer or an own file left unconfirmed deletes nothing`
  - 64. `stopped after the uploads or after some deletes, the next cycle uploads again and deletes the rest; at each point Drive holds every bookmark, tombstone and read`
  - 65. `a device with a file this build cannot merge is left whole: an unknown kind, schemaVersion 2, a failed download, a non-JSON body`(검토할 곳 2)
  - 66. `a progress file holding a field this build does not know keeps its device, uploads nothing for it and is logged once a checksum`(해석 6)
  - 67. `a write by the old device before the second listing shows there: none of its files is deleted`(해석 8)
  - 68. `a write between the second listing and the delete is deleted unseen; the returning device writes its missing files again in its next cycle and its edit reaches the cleaner`(해석 8, 검토할 곳 3)
  - 69. `two devices cleaning one old device at once both end done: a 404 counts as deleted and both keep its bookmarks`
  - 70. `a delete answering 5xx or nothing stops the cleaning, the cycle still ends done, and it is not tried again within CLEANUP_RETRY_MS; a 401 fails the cycle with 401`(검토할 곳 3)
  - 71. `a receive-only cycle notes a request and deletes nothing; a quiet pull lists nothing`
  - 72. `sync.json unwritten for 90 days is deleted once every feature file of this device went up; one written within 90 days stays`
  - 73. `of two sync.json files each goes by its own time; one that is no sync doc goes; one whose download failed stays`
  - 74. `a sync.json written again after its delete, as 2.3.19 does, is merged and kept for 90 more days`
  - 75. `the other host's files and unknown names are never deleted and never counted`
  - 76. `a retired name unwritten for 90 days is deleted on both hosts with no upload and counts as no other device; a newer one stays`
  - 77. `names like a retired one stay, and note-<36 chars>-<suffix>.json still counts as another device's file`(검토할 곳 5)
  - 78. `the files this device deleted are not taken for vanished: its next cycle uploads nothing`(해석 10)
  - 79. `another device that sees the cleaned files gone uploads its files of those features once`
  - 80. `when the account moved before a delete nothing more is deleted and the cycle ends`
  - 81. `after the cleaning hasOthers counts what is left: 「파일도 삭제」 deletes sync.json and this device's files when only aged or requested devices were there, and writes the request when a device is left`(해석 14)
  - 82. `at most MAX_DEVICES devices a cycle; the rest go in the next cycles`
  - 83. `the device file is written again when the noted time is ahead of this device's clock`(해석 16)
  - 84. `no cleaning in a cycle that made a new device id, could not save the merge, or could not save the record`
- [ ] **2단계: 실행해 실패를 확인한다.** `node --test tests/unit/cycle.test.js`
- [ ] **3단계: 구현한다.**
  - 목록을 나눌 때 폐기한 이름을 가장 먼저 본다. 다른 기기의 파일로 세지 않는다.
  - 다른 기기의 기기 정보 파일을 다른 파일처럼 적고 받는다. 받은 표시는 그 항목의 `deleteRequested`로 적는다. 병합에는 넣지 않는다.
  - 병합 결과와 파일 기록을 저장한 뒤(지금의 5단계 끝), 보통 사이클이면 `pick`을 호출한다. 고른 기기마다 `progress` 파일을 받아 모르는 칸을 본다(해석 6). 남은 기기와 `sync.json`이 담는 기능의 자기 파일을 `forced`에 넣는다.
  - 올리기(지금의 6단계)는 그대로다. 이 사이클에서 성공으로 답한 자기 파일 이름을 모은다.
  - 올리기가 끝나면 정리한다. 고른 기기나 `sync.json`이 있으면 목록을 다시 받고 `stillHolds`와 조건 5를 본다. 통과한 것을 해석 9의 차례로 지우고, 폐기한 이름을 지운다. 지운 식별자를 `listed`와 `others`에서 빼고 파일 기록을 저장한다.
  - `await`마다 `isLive`를, 삭제 요청마다 직전에 `accountMoved`를 본다(지금의 올리기와 같다).
  - `needsDevice`에 해석 16을 더한다.
- [ ] **4단계: 실행해 통과를 확인한다.** `npm run typecheck && node --test tests/unit/*.test.js`
- [ ] **5단계: 커밋한다.** `feat: 오래된 기기와 삭제를 요청한 기기, sync.json, 폐기한 이름의 파일 정리`

### 작업 6: 알림(「사용자가 정할 것」의 1에서 ①이나 ③을 골랐을 때만)

**파일:**
- 고침: `js/sync/state-machine.js`, `docs/pending-decisions.md`
- 시험: `tests/unit/state-machine.test.js`, `tests/unit/screen-text.test.js`

- [ ] **1단계: 실패하는 시험을 쓴다.**
  - `a cycle that cleaned an aged device shows the notice once`
  - `a cycle that cleaned only a requested device, sync.json or a retired name shows none; neither does a receive-only cycle or 「파일도 삭제」`
- [ ] **2단계: 구현한다.** `_lockedCycle`이 `done`의 `cleaned.aged`가 0보다 크면 스낵바를 띄운다. 글은 「고를 문구」에서 고른 것을 쓴다.
- [ ] **3단계: 실행해 통과를 확인하고 커밋한다.** `feat: 오래된 기기를 정리했을 때 알리기`

### 작업 7: 설정 파일과 읽던 위치 파일을 고쳐 읽기(「사용자가 정할 것」의 3에서 ①을 골랐을 때만)

**파일:**
- 고침: `js/sync/drive-files.js`(`unwrap`)
- 시험: `tests/unit/drive-files.test.js`, `tests/unit/cycle.test.js`(25, 55, 56)

- [ ] **1단계: 실패하는 시험을 쓴다.**
  - `unwrap reads a setting or the reading position whose _u is no number with _u 0, and leaves out a setting that is no object`
  - `a settings file that is no object, another schemaVersion or another deviceId is still skipped`
  - 56을 고친다: `with the record reset, an own settings file an earlier build uploaded malformed is read, merged and written again`
  - `a device whose settings file an earlier build uploaded malformed is cleaned after 90 days`
- [ ] **2단계: 구현한다.** 병합에 넣기 전에 값을 고친다. 수정 시각 없이 병합하면 값이 빈 기본값을 덮고 시각 없이 남는다(2단계 작업 5에서 확인한 문제).
- [ ] **3단계: 실행해 통과를 확인하고 커밋한다.** `fix: 숫자가 아닌 _u가 든 설정 파일과 읽던 위치 파일을 고쳐 읽기`

### 작업 8: e2e와 앞 버전 시험

**파일:**
- 고침: `tests/e2e/test_drive_sync.py`, `tests/e2e/test_drive_sync_old_version.py`, `tests/README.md`

- [ ] **1단계: 시험을 쓴다.** 가짜 드라이브의 시각은 `FakeDrive.advance`로 옮긴다.
  - `test_old_device_files_are_cleaned_after_90_days_and_bookmarks_stay`: 브라우저 컨텍스트 둘. 한쪽이 91일 동안 동기화하지 않은 뒤 다른 쪽이 동기화하면 그 기기의 파일이 없고, 그 기기의 북마크가 남은 기기의 화면과 파일에 있다.
  - `test_cleaned_device_returns_and_writes_its_files_again`: 정리된 기기를 다시 열면 자기 파일을 다시 만들고, 그동안 다른 기기에서 지운 북마크가 되살아나지 않는다.
  - `test_delete_requested_device_is_cleaned_by_the_next_device`
  - `test_old_sync_json_is_deleted_after_90_days`
  - `test_retired_note_files_are_deleted`(「사용자가 정할 것」의 2가 ①일 때)
  - `test_stage2_device_uploads_once_after_a_cleaning`(`OLD_APP_DIR`): 2.3.21의 기기가 정리된 파일이 사라진 것을 보고 자기 파일을 한 번 올리며 잃는 것이 없다.
- [ ] **2단계: 실행해 통과를 확인한다.** `pytest tests/e2e/test_drive_sync.py tests/e2e/test_drive_sync_ios.py`(3분쯤)와, `tests/README.md` 「앞 버전과 함께 쓰는 시험」대로 준비한 `test_drive_sync_old_version.py`. 실행하기 전에 드는 시간을 사용자에게 알린다.
- [ ] **3단계: 커밋한다.** `test: 오래된 기기와 삭제를 요청한 기기의 정리`

### 작업 9: 문서, 원장, PR

**파일:**
- 고침: `docs/decisions/081-per-device-sync-files.md`(상태, §9), `docs/design/drive-sync-redesign.md`, `docs/design/drive-sync-redesign-plan.md`(「다음 단계」), `docs/topics/sync.md`(지금 동작, 남은 일), `docs/architecture.md`(§4 모듈 표), `docs/pending-decisions.md`(3-29), `tests/README.md`, `docs/roadmap.md`, `docs/index.md`, `privacy.html`
- 새로: 이 단계의 원장(`docs/changes/`, 형식은 `docs/changes/README.md`)

- [ ] **1단계: 문서를 고친다.** 해석 1-18을 설계의 해당 절에 옮긴다. `docs/topics/sync.md` 「남은 일」에서 4단계가 해결한 것을 지우고, 범위 밖으로 판정한 것을 남긴다. `privacy.html`은 보관 기간이 달라지므로 「쓰지 않는 기기의 파일은 90일 뒤 지운다」는 것만 적는다(`docs/writing.md` 「개인정보 처리방침」).
- [ ] **2단계: 원장을 쓰고 검증한다.** `npm run typecheck && node --test tests/unit/*.test.js`, 고친 문서마다 `python3 tools/prose/prose.py lint --detail <파일>`, 작업 8의 e2e를 실행한다.
- [ ] **3단계: PR을 열고 `/code-review xhigh --fix`를 실행한다.** 다른 기기의 파일을 지우는 변경이라 구현 규모와 상관없이 높은 단계로 본다. dev에 배포한 뒤 사용자에게 실제 기기 둘에서 확인을 부탁한다. 확인할 것은 한 기기에서 「파일도 삭제」를 누른 뒤 다른 기기를 열면 북마크가 그대로인 것이다. 90일은 실제 기기에서 기다릴 수 없어 e2e로 확인하고, 실제 드라이브에서는 dev의 「드라이브 확인」으로 남은 파일의 이름과 수를 본다.

## 고를 문구

구현할 때 `pending-decisions.md`에 적는다. 화면 글이라 낫표를 쓰지 않는다.

- **오래된 기기를 정리했을 때의 스낵바**(「사용자가 정할 것」의 1에서 ①이나 ③을 골랐을 때)
  - ① 「오래 쓰지 않은 기기의 동기화 파일을 Drive에서 정리했습니다. 북마크와 읽기 기록은 그대로입니다.」
  - ② 「오래 쓰지 않은 기기 2대의 동기화 파일을 Drive에서 정리했습니다.」(수는 정리한 기기 수)
  - ③ 「90일 넘게 동기화하지 않은 기기의 파일을 Drive에서 지웠습니다.」
  - 권고는 ①이다. 결과를 먼저 말하고, 잃은 것이 없다는 것을 함께 알린다. 사용자가 할 일이 없으므로 단추 이름은 넣지 않는다. 수를 넣으면 Safari 탭에서 다시 연결한 사람에게 같은 휴대폰이 「기기 1대」로 보인다.
- **연결 해제 창의 질문**(3-29, 「사용자가 정할 것」의 4): 권고는 그대로 두는 것이다.
