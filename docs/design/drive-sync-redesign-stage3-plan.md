# 드라이브 동기화 재설계 3단계 구현 계획: 변경분 파일 쓰기와 전체 파일 새로 쓰기

> **에이전트 작업자에게:** 필수 하위 스킬은 superpowers:subagent-driven-development(권장) 또는 superpowers:executing-plans다. 작업마다 단계를 체크 상자(`- [ ]`)로 따라간다. 시작하기 전에 아래 「사용자가 정할 것」의 셋이 정해졌는지 확인한다. 정해지지 않았으면 작업을 시작하지 않는다.

**목표:** 큰 기능의 파일을 고칠 때마다 통째로 올리지 않는다. 마지막으로 올린 전체 파일과 달라진 것만 변경분 파일에 담아 올리고, 변경분 파일이 기준 크기에 이르면 전체 파일을 새로 쓴 뒤 변경분 파일을 비운다.

**구조:** 새 모듈 하나와 고칠 모듈 둘이다.

- `js/sync/uploaded.js`(새로): 마지막으로 올린 전체 파일의 사본을 IndexedDB의 사용자 자료 DB(`bible-user-data`)에 읽고 쓴다.
- `js/sync/drive-files.js`: 변경분 파일의 이름, 올릴 본문의 크기, 변경분에 담을 것을 계산하는 순수 함수를 더한다.
- `js/sync/cycle.js`: 올리기 단계만 바꾼다. 목록, 자기 파일 확인, 받기, 병합, 기준 해시는 2단계 그대로다.

상태 기계(`state-machine.js`), 병합 규칙(`store-v2.js`), 파일 기록의 형식(`bible-drive-files`), 드라이브 요청(`transport.js`)은 바꾸지 않는다.

**기술:** 2단계와 같다. 프레임워크 없는 스크립트 모듈, JSDoc 타입 검사(`npm run typecheck`), IndexedDB 공용 모듈(`js/idb.js`의 `globalThis.bibleIdb`)을 쓴다. 유닛은 `node --test`(`tests/unit/harness.js`의 `makeDriveWorld`, `loadDevice`), e2e는 Playwright(`FakeDrive`)다.

**설계:** `docs/design/drive-sync-redesign.md`의 「전체 파일과 변경분 파일」, 「드라이브의 파일」, 「기기 안의 저장」, 「동기화 한 번의 차례」, 「복원한 기기」, 「앞 버전으로 되돌린 뒤」와 ADR-081 §1, §8, §9, ADR-078 §4, ADR-015 D3이다. 실행하는 사람은 설계, ADR-081, 이 계획을 함께 읽는다.

## 이 계획이 다루는 것

- 3단계 PR 하나다. 오래된 기기와 삭제를 요청한 기기의 정리(4단계), 읽은 때의 기록을 사용자 자료 DB로 옮기기(5단계)는 다루지 않는다.
- 이 계획은 2.3.20의 코드(2단계, `origin/dev`의 `6801482c`) 위에서 썼다. 코드의 지금 동작을 적은 문장은 모두 그 코드와 시험으로 확인했다.
- 이 문서에서 쓰는 말은 넷이다.
  - **전체 파일**: 기기가 아는 그 기능의 전체 상태를 담은 파일이다. 2단계가 쓰는 파일이 모두 전체 파일이다. 읽은 때의 기록은 해마다의 파일(해 파일)이 전체 파일이다.
  - **변경분 파일**: 전체 파일을 올린 뒤 달라진 것만 담는 파일이다. 이름은 `<기능>-<기기>-delta.json`이다.
  - **올린 사본**: 마지막으로 올린 전체 파일의 본문을 기기의 IndexedDB에 둔 것이다. 변경분에 담을 것을 이 사본과 비교해 정한다.
  - **기준 크기**: 변경분 파일을 쓰기 시작하는 크기이자 전체 파일을 새로 쓰는 크기다(`DELTA_MAX_BYTES`).
- 숫자로 따져 보니 3단계는 설계대로 지금 구현해도 얻는 것이 거의 없다(아래 「3단계로 얻는 것」). 그래서 구현하는 때, 범위, 기준 크기를 사용자가 정하게 했다(아래 「사용자가 정할 것」). 작업은 권고한 범위(읽은 때의 기록만)로 쓰고, 범위를 넓힐 때 더할 것은 작업 5에 따로 적었다.

## 여러 기기와 여러 탭의 경우

드라이브에는 조건부 쓰기가 없다. 그래서 3단계도 파일마다 쓰는 기기는 하나다. 변경분 파일도 그 기기만 쓰고, 같은 기기의 두 탭은 2단계의 동기화 잠금이 한 번에 하나만 동기화하게 한다. 아래 표는 그래도 순서가 섞이거나 기록이 어긋날 수 있는 경우다. 규칙의 자세한 내용은 「해석과 판단」에 있다.

| 경우 | 3단계의 코드가 하는 일 | 사용자가 겪는 것 |
| --- | --- | --- |
| 두 기기가 전체 파일을 새로 쓰기 전까지 번갈아 장을 읽는다 | 기기마다 자기 변경분 파일만 다시 쓴다. 다른 기기의 변경분 파일은 받아 합치기만 하고, 합친 것만으로는 올리지 않는다. 다음에 자기가 읽은 것을 올릴 때 그 변경분에 다른 기기의 건도 함께 담는다 | 지금처럼 다른 기기에서 읽은 장이 30-40초 안에 보인다 |
| 전체 파일을 새로 올린 뒤 변경분 파일을 비우기 전에 멈춘다(앱을 닫음, 연결 끊김) | 새로 쓰기 전에 「변경분 파일을 다시 써야 함」을 파일 기록에 먼저 저장한다. 다음 보통 동기화가 그 표시를 보고 변경분 파일을 비운다. 그때까지 드라이브에는 새 전체 파일과 옛 변경분 파일이 함께 있고, 옛 변경분의 내용은 모두 새 전체 파일에 있다 | 없음. 잃는 것도 없다 |
| 변경분 파일을 먼저 비우고 전체 파일을 올리지 못한다 | 이 차례는 코드에 없다. 변경분 파일은 같은 동기화에서 전체 파일의 올리기가 성공으로 끝난 뒤에만 올린다. 전체 파일의 올리기가 실패하거나 응답이 없으면 그 동기화는 거기서 끝난다. 시험이 요청의 차례를 확인한다 | 없음 |
| 변경분 파일을 올렸는데 응답을 받지 못한다 | 2단계의 방식 그대로다. 올리기 전에 보낼 데이터의 해시를 적어 두었으므로, 다음 동기화가 자기 변경분 파일을 받아 자기가 올린 것임을 확인한다. 그 뒤 달라진 것이 없으면 다시 올리지 않는다 | 없음. 그 동기화는 실패로 끝나고 지금처럼 다시 시도한다 |
| 전체 파일을 올렸는데 응답을 받지 못한다 | 위와 같이 자기가 올린 것임을 확인한다. 올린 사본은 옛것이라 쓰지 않는다. 그사이 읽은 장이 없으면 지금 데이터를 사본으로 저장하고 변경분 파일을 비운다. 읽은 장이 있으면 그 해 파일을 한 번 더 올린다 | 없음 |
| `localStorage`는 남았는데 올린 사본이 없다, 오래됐다, 다른 계정이나 다른 기기 식별자의 것이다 | 사본은 「그 사본의 해시가 파일 기록에 적은 보낸 해시와 같다」를 만족할 때만 쓴다. 파일 기록은 계정과 기기 식별자가 같을 때만 읽히고, 동기화할 때마다 드라이브의 체크섬과 비교된다. 만족하지 않는 사본은 없는 것으로 본다. 그 전체 파일이 그대로면 지금 데이터를 사본으로 저장하고, 달라졌으면 전체 파일을 새로 쓴다 | 없음. 그 동기화에서 올리는 양이 2단계와 같아질 뿐이다 |
| 올린 사본은 남았는데 `localStorage`가 지워졌다 | 기기 식별자와 파일 기록이 새로 만들어지므로 옛 사본은 어느 파일과도 맞지 않는다. 새 사본을 처음 저장할 때 옛 사본을 모두 지운다 | 2단계와 같다. 새 기기로 다시 연결된다 |
| Safari가 7일 동안 열지 않은 탭의 저장소를 모두 지운다 | 위 두 줄이 함께 일어난 경우다. 새 기기로 시작해 모든 파일을 받아 합치고, 전체 파일을 올린다 | 2단계와 같다. 데이터는 드라이브에서 돌아온다 |
| IndexedDB가 열리지 않거나 응답하지 않거나 쓰기를 거절한다 | 3초를 기다리고 사본이 없는 것으로 본다. 동기화는 실패로 끝내지 않고 2단계처럼 전체 파일을 올린다. 기록에 한 번 남긴다 | 없음 |
| 백업에서 복원한 기기가 같은 식별자를 쓴다 | 2단계의 확인을 변경분 파일에도 한다. 자기 변경분 파일이나 해 파일에 자기가 쓰지 않은 내용이 보이면 받아 합치고, 새 식별자를 만들어 전체 파일로 모두 다시 올린다. 새 이름에는 사본이 없기 때문이다. 두 기기가 같은 목록을 보고 거의 동시에 올리면 한쪽의 쓰기가 덮이지만, 덮인 기기가 다음 동기화에서 새 식별자로 모두 올린다(2단계에서 받아들인 경우와 같다) | 없음. 드라이브에 옛 식별자의 파일이 남는다(4단계가 정리한다) |
| 계정을 바꾼다 | 파일 기록이 새 계정의 빈 기록으로 시작하고, 사본의 키에 계정 해시가 있어 앞 계정의 사본은 읽히지 않는다. 전체 파일을 올리고, 사본을 처음 저장할 때 앞 계정의 사본을 지운다 | 2단계와 같다 |
| 같은 기기의 두 탭 | 동기화 잠금이 막는다. 잠금이 없는 브라우저(iOS 15.4 전)에서 두 탭이 겹치면 한 탭이 옛 사본으로 변경분을 계산할 수 있다. 읽은 때의 기록은 늘기만 하므로 옛 사본으로 계산한 변경분은 필요한 것보다 많이 담을 뿐 빠뜨리지 않는다 | 없음. 2단계처럼 새 식별자가 만들어질 수 있다 |
| 2.3.20으로 되돌린다 | 2.3.20은 자기 변경분 파일을 다른 파일처럼 받아 합치기만 하고, 장을 읽으면 해 파일을 통째로 올린다. 3단계가 파일 기록에 새 칸을 더하지 않고 기준 해시의 뜻을 바꾸지 않으므로 2.3.20이 그 기록을 그대로 읽는다 | 없음 |
| 되돌렸다가 다시 3단계로 올라온다 | 2.3.20이 해 파일을 다시 썼으면 사본의 해시가 보낸 해시와 달라 쓰지 않는다. 그 해 파일이 지금 데이터와 같으면 올리지 않고 사본으로 저장한다. 드라이브의 옛 변경분 파일은 다음에 읽은 것을 올릴 때 다시 쓴다 | 없음 |
| 2.3.20인 다른 기기가 3단계 기기의 파일을 읽는다 | 2.3.20은 한 기기의 한 기능 이름으로 시작하는 파일을 뒷부분과 상관없이 모두 합친다(`cycle.js`의 `track`). 빈 변경분 파일(`[]`)도 형식 검사를 통과한다. 변경분 파일은 지우지 않는다. 지우면 2.3.20과 3단계의 기기 모두 「다른 기기의 파일이 사라졌다」로 보고 그 기능의 자기 파일을 모두 다시 올린다 | 없음. 옛 기기도 새 기기에서 읽은 장을 받는다 |
| 변경분 파일에 두 해의 건이 함께 있다(해가 바뀌었거나 다른 기기에서 지난해의 건을 받았다) | 기준 크기에 이르면 건이 있는 해 파일을 해마다 하나씩 새로 쓰고, 모두 성공한 뒤 변경분 파일을 비운다. 첫 해 파일 뒤에 멈추면 다음 동기화가 남은 해의 건만 변경분으로 계산해 이어 간다 | 없음 |

## 크기와 데이터 사용량

코드의 데이터 형식으로 JSON을 만들어 잰 값이다(2026-12-15). 요청마다의 머리 정보(0.5KB쯤으로 어림)와 드라이브가 받기 응답을 압축하는지는 실제 기기에서 재지 않았다.

| 파일 | 크기 |
| --- | --- |
| 북마크 | 북마크 하나에 220-300바이트, 삭제 기록 하나에 36바이트다. 50개면 14KB, 100개면 28KB, 300개면 84KB, 500개면 140KB다 |
| 읽기 기록(`progress`) | 기기 식별자 하나가 구약과 신약 66권 1,191장을 한 번씩 세면 3.3KB, 외경과 전례시편까지 75권 1,491장이면 4.0KB다(`books.json`). 식별자 셋이 두 번씩 세면 9.3-11.4KB, 다섯이 세 번씩 세면 19KB다 |
| 읽은 때의 기록 | 한 건에 24바이트다(ADR-078의 새 건은 39바이트). 하루 세 장이면 한 해 1,100건 29KB, 설계가 어림한 한 해 2,000건이면 52KB다(새 건으로는 45KB와 82KB) |
| 설정, 읽던 위치 | 0.8KB, 0.15KB |
| 파일 목록의 응답 | 압축해 파일 하나에 70바이트쯤이다. 기기 3대(파일 19개)면 1.5KB, 변경분 파일을 기기마다 하나씩 더하면 1.7KB, 셋씩 더하면 2.1KB다 |

- **읽은 때의 기록은 2026-12-05(2.3.12, PR #826)에 시작했다.** 오늘 가장 큰 해 파일도 1KB가 안 된다. 하루 세 장을 읽는 사람의 2027년 해 파일은 2월 말에 4KB, 8월 중순에 16KB, 12월에 26KB가 된다.
- **기준 크기를 T, 새로 쓰는 전체 파일을 F, 동기화 한 번에 느는 양을 c라 하면 동기화 한 번에 올리는 양은 T/2 + F×c/T쯤이다.** 앞의 항은 변경분 파일의 평균 크기이고, 뒤의 항은 전체 파일을 T/c번에 한 번 새로 쓰는 몫이다. T = √(2×F×c)에서 가장 작다.
  - 읽은 때의 기록에도 이 식이 맞는다. 새로 쓰는 것은 모든 해가 아니라 건이 늘어난 해 파일(대개 올해 하나)이므로 F는 올해 파일의 크기다. 기록이 몇 해 쌓여도 커지지 않는다.
  - 다른 기기는 바뀐 파일을 그대로 받으므로 기기마다 받는 양도 같은 식이고, 가장 작은 T도 같다.
  - 요청 하나의 머리 정보가 0.5KB쯤이라 변경분 파일을 1KB보다 작게 만들어도 더 줄지 않는다.

| 올리는 양(동기화 한 번) | 변경분 없음(2단계) | T = 4KB | T = 8KB | T = 16KB |
| --- | --- | --- | --- | --- |
| 읽은 때의 기록, 해 파일 15KB(하루 세 장, 2027년 여름) | 15KB | 2.1KB | 4.1KB | 8.2KB |
| 읽은 때의 기록, 해 파일 41KB(ADR-078 뒤의 평균) | 41KB | 2.4KB | 4.3KB | 8.3KB |
| 북마크 100개(28KB), 하나를 더할 때 | 28KB | 3.9KB | 5.0KB | 8.7KB |
| 북마크 300개(84KB), 하나를 더할 때 | 84KB | 7.6KB | 6.9KB | 9.6KB |

- **16KB는 너무 크다.** 변경분 파일의 평균이 8KB가 되어, 16KB보다 조금 큰 파일에서는 절반밖에 줄지 않는다. 읽은 때의 기록에서 가장 작은 값은 1-2KB이고 북마크에서는 3-7KB다. 4KB면 읽은 때의 기록의 해 파일을 170건(하루 세 장이면 두 달)에 한 번 새로 쓴다.

## 3단계로 얻는 것

- **지금 얻는 것은 거의 없다.**
  - 읽은 때의 기록은 시작한 지 열흘이라 모든 사용자의 해 파일이 어느 기준 크기보다도 작다. 하루 세 장을 읽는 사람도 2027년 2월 말까지는 4KB를 넘지 않는다.
  - 읽기 기록(`progress`)은 대개 3-11KB라 설계의 16KB를 넘지 않는다. 기준 크기를 4KB로 낮춰 변경분을 써도 한 번에 1-8KB가 줄 뿐이고, 그 대신 모든 기기의 목록 응답이 파일 하나만큼 길어진다.
  - 지금 차이가 나는 것은 북마크뿐이다. 설계의 16KB로는 북마크가 60개를 넘는 사람이, 4KB로는 15개를 넘는 사람이 북마크를 고칠 때 올리는 양이 준다. 100개면 28KB에서 4KB로, 300개면 84KB에서 7KB로 줄고, 다른 기기가 받는 양도 그만큼 준다.
- **2.3.20의 릴리스 노트(「동기화에 드는 모바일 데이터가 줄어듭니다」)는 바뀐 것이 있을 때는 2단계가 이미 지켰다.** 2.3.19까지는 바뀐 것이 있으면 북마크, 설정, 읽기 기록이 모두 든 `sync.json` 전체를 올리고 다른 기기가 전체를 받았다. 2.3.20은 바뀐 기능의 파일만 올리고 다른 기기는 바뀐 파일만 받는다. 그러나 바뀐 것이 없을 때의 확인은 2단계가 무겁게 했다. 2.3.19는 기억한 파일을 조건부로 요청해(`If-None-Match`) 바뀌지 않았으면 본문 없는 답(304)만 받았다(2.3.19 `transport.js`). 2.3.20은 확인할 때마다 목록 전체를 받는다(아래 줄).
- **동기화의 데이터는 올리기보다 30초마다의 목록 요청에 더 든다.** 기기 3대면 목록 한 번이 압축해 1.5KB에 머리 정보를 더해 2KB쯤이고, 앱이 보이는 한 시간에 100번쯤 요청하므로 200KB다. 하루 세 장을 읽는 사람이 2027년 여름에 2단계로 올리는 양은 하루 60KB쯤이다. 3단계는 목록 요청을 줄이지 않고, 변경분 파일 하나마다 목록 응답을 70바이트씩 늘린다. 목록 요청의 간격은 ADR-079가 정한 것이라 이 계획에서 바꾸지 않는다. 목록 대신 드라이브의 변경 목록(`changes.list`, 앞서 받은 표지 뒤에 바뀐 파일만 알려 준다)으로 확인하면, 바뀐 것이 없을 때의 답이 2.3.19의 304처럼 작아진다. 이 계획의 범위 밖이며, 앱 전용 폴더(`appDataFolder`)와 지금 권한(`drive.appdata`)에서 쓸 수 있는지는 실제 드라이브에서 확인하지 않았다.
- **얻는 것이 커지는 때는 읽은 때의 기록이 쌓인 뒤다.** 하루 세 장을 읽는 사람은 2027년 여름에 장을 읽을 때마다 15KB를, 12월에 26KB를 올린다. ADR-078(절 단위 읽기 기록)을 구현하면 한 건이 39바이트가 되고 방문마다 건이 생겨 한 해 82KB까지 는다. 그때 2단계는 한 달에 4-8MB를 올리고 다른 기기가 그만큼 받는다. 변경분 파일을 쓰면 한 달에 0.5MB쯤이다.
- **읽은 때의 기록에만 변경분 파일을 써도 세 기능 모두에 쓸 때 줄어드는 양의 3분의 2 이상을 얻는다.** 장을 읽을 때 올리는 것은 읽던 위치(0.15KB), 읽기 기록(3-11KB), 그해의 기록 파일(2027년 여름에 15KB, 12월에 26KB)이고 그 대부분이 기록 파일이다. 읽은 때의 기록은 건을 더하기만 하고 지우거나 고치지 않아, 변경분을 잘못 계산해도 드라이브에서 잠시 빠질 뿐 기기의 데이터가 바뀌지 않는다. 북마크는 가장 아끼는 데이터이고 2단계의 방식이 실제 기기에서 확인되었다.

## 사용자가 정할 것

권고대로 정하면 ADR-081 §1(변경분 파일을 쓰는 기능)과 §9(단계의 차례), 설계의 기준 크기가 바뀐다. 정한 뒤 작업 1이 ADR과 설계를 먼저 고친다.

1. **3단계를 구현하는 때**
   - ① 미룬다(권고). 4단계와 5단계를 먼저 하고, 3단계는 ADR-078을 구현하기 직전에 한다. 2.3.20부터의 기기는 모두 변경분 파일을 읽으므로, 미뤄도 앞 단계의 기기와 함께 쓰는 데 문제가 없다. 5단계가 읽은 때의 기록을 IndexedDB로 옮긴 뒤에 하면 그 코드 위에서 한 번만 만든다. 대가: 그때까지 하루 세 장을 읽는 사람은 장을 읽을 때마다 해 파일(2027년 2월에 4KB, 8월에 16KB)을 통째로 올리고, 북마크가 60개를 넘는 사람은 고칠 때마다 16KB 넘게 올린다. 이 계획의 작업 4는 5단계의 코드에 맞춰 다시 쓴다. 넘겨받은 것 가운데 범위 안으로 판정한 둘(작업 3의 두 고침)은 따로 먼저 할 수 있다.
   - ② 지금 한다. 대가: 지금은 눈에 띄는 변화가 없는 변경을 동기화의 올리기 단계에 넣고 리뷰한다. 5단계에서 읽은 때의 기록을 읽는 부분을 다시 고친다.
2. **변경분 파일을 쓰는 기능**
   - ① 읽은 때의 기록만(권고). 대가: 북마크가 많은 사람은 고칠 때마다 북마크 파일 전체를 계속 올린다(300개면 84KB). 나중에 북마크를 더할 수 있게 계산 함수만 더하면 되는 구조로 만든다.
   - ② 읽은 때의 기록과 북마크. 대가: 북마크의 변경분 계산과 그 시험(작업 5)이 늘고, 북마크가 4KB를 넘는 계정은 목록 응답이 기기마다 파일 하나만큼 길어진다.
   - ③ 설계대로 읽기 기록(`progress`)까지. 대가: 멈춘 곳이 장 횟수에 따라 없어지는 규칙까지 변경분으로 옮겨야 해 계산이 가장 까다롭고, 줄어드는 양은 한 번에 1-8KB다.
3. **기준 크기(`DELTA_MAX_BYTES`)**
   - ① 4KB(4,096바이트, 권고). 읽은 때의 기록은 한 번에 2KB쯤, 북마크 100개는 4KB쯤 올린다.
   - ② 8KB. 북마크 300개에서 가장 적게 올린다(6.9KB). 읽은 때의 기록은 4KB쯤으로 는다.
   - ③ 16KB(설계의 임시 값). 어느 경우에나 8KB 넘게 올리고, 읽은 때의 기록은 하루 세 장을 읽는 사람도 2027년 8월에야 변경분 파일을 쓰기 시작한다.

## 전체 제약

- **파일 이름과 형식:** 변경분 파일은 `<접두사><기능>-<기기>-delta.json`이고 본문은 전체 파일과 같은 `{"schemaVersion": 1, "deviceId": "<기기>", "data": <그 기능의 값>}`이다. `data`는 전체 파일과 같은 형식의 부분이라 2.3.20의 형식 검사(`unwrap`)와 병합 함수가 그대로 읽는다. 읽은 때의 기록은 건의 배열이고, 비었으면 `[]`다.
- **지우지 않는 파일:** 변경분 파일은 비울 뿐 지우지 않는다. 지우는 것은 2단계처럼 자기 이름의 중복 파일과 「파일도 삭제」뿐이다.
- **키와 DB:** `localStorage`에는 새 키를 더하지 않고, `bible-drive-files`에는 새 칸을 더하지 않는다. 2.3.20은 그 기록을 저장할 때 아는 칸만 쓰고(`drive-book.js saveOutcome`), 자기 파일 항목도 아는 칸만 남긴다(`cycle.js ownEntry`). 그래서 새 칸은 되돌렸을 때 사라진다. 새 DB는 `bible-user-data`(버전 1, 저장소 `uploaded`) 하나다.
- **병합 직전의 읽기:** 기기 안의 문서를 읽은 뒤 병합 결과를 저장하기까지 기다리는 일(`await`)이 없어야 한다(2단계의 규칙). IndexedDB는 그 저장이 끝난 뒤, 올리기 단계에서만 읽는다.
- **동기화 기록:** 계정을 알아볼 값과 파일 이름은 적지 않는다(ADR-077 §5). 새 기록은 `FULL_REWRITE`(기능, 까닭), `COPY_READ_FAIL`, `COPY_SAVE_FAIL`(성공할 때까지 한 번)이다.
- **문서, 커밋, 검증, 새 스크립트의 등록:** 2단계 계획(`docs/archive/design/drive-sync-redesign-stage2-plan.md`)의 「전체 제약」과 같다. 새 스크립트는 `index.html`(`drive-book.js` 뒤), `sw.js`의 `SHELL_FILES`, `docs/architecture.md`의 모듈 표에 넣고, 새 DB는 `docs/architecture.md` §5와 ADR-015 D3의 표에 넣는다. e2e는 시험마다 새 브라우저 컨텍스트를 써서 DB가 비어 있다.

## 해석과 판단

설계와 ADR-081이 정하지 않은 것을 이렇게 정했다(Claude 판단, 2026-12-15).

1. **고쳤는지의 판단은 2단계 그대로 전체 파일의 데이터로 한다.** 기준 해시(`base`)는 전체 파일 이름에만 두고 변경분 파일에는 두지 않는다. 변경분을 올린 뒤에도 그 기능의 전체 파일마다 기준 해시를 그때의 데이터로 바꾼다. 그래서 받기만 하는 사이클과 병합은 바뀌지 않고, 2.3.20으로 되돌려도 「이 기기에서 고친 것이 있을 때만 올린다」가 그대로 지켜진다. 설계는 변경분을 쓸 때의 기준 해시를 정하지 않았다.
2. **변경분 파일을 쓸지는 기능마다 그 전체 파일의 크기로 정한다.** 올릴 본문의 UTF-8 바이트 수를 잰다. 글자 수로 재면 한글이 든 본문은 실제의 3분의 1로 재진다. 읽은 때의 기록은 해 파일의 합이다. 기준 크기보다 작으면 2단계처럼 전체 파일만 쓰고 변경분 파일을 만들지 않는다. 그때도 올린 전체 파일은 사본으로 저장해, 기준 크기를 넘는 날 전체 파일을 한 번 더 올리지 않게 한다.
3. **올린 사본은 보낸 해시로 확인한다.** 레코드는 `{account, deviceId, name, hash, data}`이고 키는 `<계정 해시>/<파일 이름>`이다(설계). 사본을 쓰는 조건은 넷이다.
   - 레코드의 계정, 기기 식별자, 이름이 지금과 같다.
   - `hash`가 파일 기록의 그 파일에 적힌 보낸 해시(`own[이름].sent`)와 같다.
   - 그 파일이 이번 목록에 있다.
   - 목록에서 처음 본 파일이나 같은 이름이 둘 이상인 파일이 아니다.

   파일 기록은 계정과 기기 식별자가 같을 때만 읽히고(`drive-book.js load`), 사이클마다 목록의 체크섬과 비교된다. 그래서 이 조건을 만족하는 사본은 드라이브의 그 파일과 내용이 같다. 조건을 만족하지 않으면 사본이 없는 것으로 본다.
4. **적어 둔 전체 파일에 사본이 없으면, 데이터가 보낸 것과 같을 때는 올리지 않는다.** 그 파일의 지금 데이터의 해시가 보낸 해시와 같으면 드라이브의 파일이 지금 데이터와 같으므로, 지금 데이터를 사본으로 저장하고 넘어간다. 2.3.20에서 올라온 첫 동기화, IndexedDB만 지워진 기기, 되돌렸다 올라온 기기가 이 경우다. 다르면 그 전체 파일을 새로 쓴다(설계: 「사본이 없거나 읽지 못하면 전체 파일을 새로 쓴다」).
5. **변경분에 담는 것.** 읽은 때의 기록은 해 파일의 건 가운데 어느 사본에도 없는 건이다. 건은 JSON 문자열로 비교한다. 적어 둔 것도 없고 목록에도 없는 해 파일(새해의 첫 건)은 새로 쓰지 않고 건 전부를 변경분에 넣는다. 그 해 파일은 변경분이 기준 크기에 이를 때 처음 만든다. 건의 차례는 해 파일의 차례를 따른다.
6. **무엇을 올리는가.** 그 기능에 고친 것이 있을 때(해석 1) 아래 차례로 정한다.
   1. 전체 파일의 크기가 기준 크기보다 작으면 2단계처럼 올린다.
   2. 반드시 새로 쓸 전체 파일을 고른다. 파일 기록에서 해시와 상관없이 올릴 자기 파일 이름의 목록(`forced`)에 있는 파일, 적어 둔 것은 있는데 목록에 없는 파일, 목록에서 처음 보거나 같은 이름이 둘 이상인 파일, 해석 4에서 새로 쓰기로 한 파일이다. 적어 둔 것이 없는 파일도 고르되, 읽은 때의 기록의 새해 파일은 해석 5를 따른다. 2단계가 해시와 상관없이 올리던 파일과 같다.
   3. 나머지 전체 파일로 변경분을 계산한다(해석 5).
   4. 2에서 고른 파일이 있거나 변경분의 본문이 기준 크기 이상이면 전체 파일을 새로 쓴다. 2에서 고른 파일과 변경분에 건이 있는 해 파일을 올리고, 올릴 때마다 사본을 저장한다. 모두 성공하면 변경분 파일을 남은 것(대개 `[]`)으로 올린다.
   5. 그렇지 않으면 변경분 파일만 올린다.

   `sync.json`을 합쳐 바뀐 파일과, 다른 기기의 파일이 사라진 기능의 파일은 2단계처럼 `forced`에 들어가므로 전체 파일로 올라간다. 옛 버전의 기기가 함께 동기화하는 동안에만 생긴다.
7. **전체 파일을 새로 쓰는 차례.** 첫 전체 파일을 올리기 전에 변경분 파일의 이름을 `forced`에 넣어, 보낼 해시(`sending`)를 저장할 때 함께 저장한다. 변경분 파일을 올린 뒤 뺀다. 전체 파일을 올린 뒤 멈춰도 다음 보통 사이클이 그 표시를 보고 변경분 파일을 다시 쓴다. 2.3.20은 `forced`의 모르는 이름을 쓰지 않고 그대로 둔다. 올리기는 2단계처럼 처음 실패한 곳에서 멈춘다.
8. **변경분 파일은 올린 것과 같으면 다시 올리지 않는다.** 변경분 파일이 목록에 있고 적어 둔 체크섬과 같으며 변경분 데이터의 해시가 보낸 해시와 같으면 올리지 않고 기준 해시만 바꾼다. 빈 변경분은 변경분 파일이 목록에도 기록에도 없으면 만들지 않는다.
9. **자기 변경분 파일도 자기 파일로 확인한다.** 2.3.20은 자기 식별자의 `-delta` 파일을 받아 합치기만 한다(`cycle.js`의 `written`). 3단계는 변경분을 쓰는 기능의 `-delta` 파일을 자기가 쓰는 파일로 다뤄, 설계 「복원한 기기」의 표를 그대로 적용한다. 확인하지 못한 변경분 파일이 있으면 그 기능은 이번에 올리지 않고, 「파일도 삭제」는 확인하지 못한 것으로 끝난다. 변경분을 쓰지 않는 기능의 `-delta` 파일은 2.3.20처럼 받아 합치기만 한다.
10. **IndexedDB를 기다리는 시간은 3초(`WAIT_MS`)다.** 사본을 읽거나 쓰는 동안 동기화 잠금을 쥐고 있고, 공용 모듈은 화면이 숨겨진 동안 DB가 열리기를 계속 기다린다(`js/idb.js`의 `expire`). 3초가 지나거나 오류가 나면 읽기는 사본이 없는 것으로, 쓰기는 저장하지 못한 것으로 끝낸다. 저장하지 못한 사본은 해석 3의 조건을 만족하지 않으므로 틀린 변경분을 만들지 않는다. 그 사이클은 방금 올린 데이터를 메모리의 사본으로 써서 변경분을 계산한다.
11. **지금 계정과 기기의 것이 아닌 사본은 지운다.** 저장소에 `owner` 레코드(`<계정 해시>/<기기 식별자>`)를 두고, 사본을 저장하는 트랜잭션에서 `owner`가 지금과 다르면 저장소를 비운 뒤 쓴다. 파일 기록이 한 계정의 것만 남기므로 다른 계정의 사본은 다시 쓸 일이 없다. 연결을 해제해도 사본은 지우지 않는다(파일 기록과 같다).
12. **DB는 5단계와 함께 쓴다.** DB 정의(이름 `bible-user-data`, 버전 1, 버전을 올리는 함수)를 `uploaded.js`에 한 번 적는다. 5단계는 그 정의의 버전을 2로 올려 `reading-log` 저장소를 더한다(ADR-078 §4). 5단계의 버전에서 3단계로 되돌리면 DB가 열리지 않는다(낮은 버전으로는 열 수 없다). 그때 3단계는 해석 10대로 전체 파일을 쓴다. 5단계가 읽은 때의 기록을 DB로 옮겨도 사본은 그대로 쓸 수 있다. 변경분은 전체 파일의 데이터와 사본만 보고 계산하기 때문이다.
13. **문서 해시의 표기는 `s2:` 그대로 둔다.** 2.3.20과 3단계가 같은 파일 기록을 이어 쓰게 하려는 것이다(「여러 기기와 여러 탭의 경우」의 되돌리기 두 줄). 표기를 바꾸면 되돌릴 때마다 기록을 버리고 모든 파일을 다시 받고 올린다.
14. **앞 버전 시험의 대상은 2.3.20이다.** 3단계가 운영에 배포될 때 `rollback.yml`이 되돌리는 버전이다. 시험은 마지막 정식 태그로 한다(`tests/README.md` 「앞 버전과 함께 쓰는 시험」).

## 넘겨받은 것의 판정

`docs/design/drive-sync-redesign-plan.md` 「다음 단계」의 3단계에 적힌 다섯과, `docs/topics/sync.md` 「남은 일」에서 3단계가 건드리는 하나다. 범위 밖으로 판정한 것은 작업 7에서 `docs/topics/sync.md` 「남은 일」로 옮긴다.

| 넘겨받은 것 | 판정 | 까닭 |
| --- | --- | --- |
| 병합한 뒤 북마크를 저장하면서 키 순서가 바뀌면 북마크 파일을 한 번 더 올린다 | 범위 안(작업 3) | 폴더를 펼치기만 해도 북마크를 저장하고(`bookmark-tree.js`), 저장은 항목을 트리 차례로 다시 적는다(`store-v2.js _docWithBookmarks`). 북마크 파일에 항목과 삭제 기록을 식별자 순서로, 항목의 키를 이름 순서로 적어 해시가 순서를 따르지 않게 한다. 대가로 북마크가 있는 기기마다 업데이트한 뒤 북마크 파일을 한 번 다시 올린다 |
| 보통 사이클이 동기화 잠금을 끝없이 기다린다 | 범위 밖 | 변경분 파일과 상관없는 탭 사이의 문제다. 잠금을 쥔 채 멈춘 탭에서 잠금을 안전하게 넘겨받는 방법과, 브라우저마다 멈춘 탭이 잠금을 쥐는지를 따로 조사해야 한다. 3단계는 잠금 안에서 기다리는 일을 3초로 묶으므로(해석 10) 잠금을 쥐는 시간을 더 늘리지 않는다 |
| 받지 못한 자기 파일을 남긴 사이클이 마친 것으로 끝나 곧바로 다시 시도하지 않는다 | 범위 밖 | 상태 기계의 다시 시도 규칙이다. 받지 못한 까닭이 일시적인지(받기 실패) 계속되는지(형식이 맞지 않는 자기 파일)를 구별해야 되풀이를 막는다. 그때까지 그 편집은 다음 보통 동기화에서 올라간다 |
| 30초 시간 제한 하나가 본문을 보내는 시간까지 잰다 | 범위 밖 | `fetch`는 본문을 얼마나 보냈는지 알려 주지 않아, 보낸 뒤의 기다림만 재려면 요청 방식을 바꿔야 한다. 300KB를 30초 안에 올리지 못하는 회선은 80kbps보다 느린 경우이고, 실제 기기에서 300KB는 1.8-3.6초였다. 다시 볼 때는 진단 정보에 시간 제한으로 끝난 올리기(`UPLOAD`의 status 0)가 보일 때다 |
| 숫자 시각 `_u`가 없는 설정 항목 때문에 다른 기기가 이 기기의 설정 파일을 건너뛴다 | 범위 안(작업 3) | 설정 파일과 읽던 위치 파일에 쓸 때 숫자가 아닌 `_u`를 0으로 적는다. 병합이 그 값을 0으로 읽는 것과 같다(`store-v2.js _time`). 기록을 버린 뒤 이미 그렇게 올라간 자기 설정 파일을 확인하지 못하는 문제는 남는다 |
| 「파일도 삭제」가 받지 못한 자기 `-delta` 파일도 지운다(`sync.md` 「남은 일」) | 범위 안(작업 4) | 변경분을 쓰는 기능의 `-delta` 파일은 자기가 쓰는 파일이 되어, 받지 못하면 확인하지 못한 것으로 끝난다(해석 9). 다른 기능의 `-delta` 파일은 그대로다 |

## 검토할 곳

시험이 다루지 않으면 실제 기기에서 문제가 되기 쉬운 입력 다섯이다. 줄마다 맡은 작업에 시험을 넣었다.

1. 변경분의 본문이 기준 크기와 정확히 같을 때와 1바이트 작을 때, 그리고 한글이 든 본문의 크기(작업 3의 `byteSize`, 작업 4의 49).
2. 변경분에 두 해의 건이 있고, 해 파일 둘을 새로 쓰다가 첫 파일 뒤에 멈춘다(작업 4의 43).
3. IndexedDB의 비정상 응답이다. 나중 버전이 버전을 올려 열리지 않는 DB, 응답하지 않는 열기, 커밋 실패, 칸이 빠졌거나 키와 내용이 다른 레코드다(작업 2, 작업 4의 46).
4. 파일 기록을 버린 뒤의 자기 변경분 파일(목록에는 있고 적어 둔 것이 없다)과, 적어 둔 것은 있는데 드라이브에서 사라진 변경분 파일(작업 4의 47, 48).
5. 병합이 버리거나 파일에 넣지 않는 건이 기기의 문서에 있다. 값이 셋뿐인 건, 시각이 없는 건, 해가 9999를 넘는 건이다. 이런 건 때문에 변경분 파일을 사이클마다 다시 올리지 않는다(작업 4의 50).

---

### 작업 1: 정한 것을 ADR과 설계에 옮긴다

**파일:**
- 고침: `docs/decisions/081-per-device-sync-files.md`(§1, §9, 「검토한 대안」), `docs/design/drive-sync-redesign.md`(「전체 파일과 변경분 파일」, 「기기 안의 저장」의 IndexedDB 표, 「구현 단계」)

- [ ] **1단계: 「사용자가 정할 것」의 답을 옮긴다.** 변경분 파일을 쓰는 기능과 기준 크기를 ADR-081 §1과 설계에 적고, 고르지 않은 안은 「검토한 대안」에 날짜, 이유, 재검토 조건과 함께 적는다. 구현하는 때를 미루면 §9의 단계 표와 설계 「구현 단계」의 차례를 고치고 여기서 멈춘다.
- [ ] **2단계: 고친 문서마다 `python3 tools/prose/prose.py lint --detail <파일>`을 실행한다.**
- [ ] **3단계: 커밋한다.** `docs: 변경분 파일을 쓰는 기능과 기준 크기`

### 작업 2: 올린 사본 저장소(`uploaded.js`)

**파일:**
- 새로: `js/sync/uploaded.js`, `tests/unit/uploaded.test.js`
- 고침: `index.html`, `sw.js`, `js/types.d.ts`, `tests/unit/harness.js`

**인터페이스:**
- 쓰는 것: `globalThis.bibleIdb.withStore`(작업마다 연결을 열고 닫으며, 트랜잭션이 끝난 때를 저장된 때로 본다)
- 내놓는 것(`window.syncUploaded`):
  - `DB`: DB 정의 `{name: "bible-user-data", version: 1, upgrade}`다. `upgrade`는 이전 버전이 1보다 작으면 저장소 `uploaded`를 만든다(키는 따로 준다).
  - `WAIT_MS = 3000`
  - `read(account, deviceId, names): Promise<Map<string, UploadedCopy>>`: 이름마다 `<account>/<이름>` 레코드를 읽는다. 칸이 해석 3의 형식이고 계정, 기기 식별자, 이름이 같은 것만 돌려준다. 실패하지 않는다. 오류나 시간 초과는 빈 `Map`이다.
  - `write(account, deviceId, name, hash, data): Promise<boolean>`: 한 트랜잭션에서 `owner`를 읽어 지금과 다르면 저장소를 비우고 `owner`를 쓴 뒤 레코드를 쓴다(해석 11). 오류나 시간 초과는 `false`다.
  - `UploadedCopy`는 `{account, deviceId, name, hash, data}`다.
- 하네스:
  - 가짜 IndexedDB의 저장소에 `clear()`를 더하고, 여는 요청을 실패시키거나(`_failOpen(오류 이름)`) 응답하지 않게 하는(`_hangOpen()`) 연결점을 더한다.
  - `loadDevice`가 기기마다 가짜 IndexedDB와 `js/idb.js`를 불러온다. `shareWith`는 같은 DB를 쓴다. 기기 객체에 `idb`(`peek`, `reset`, `failNextCommit`, `failOpen`, `hangOpen`)를 내놓는다.
  - 응답하지 않는 열기의 시험은 `setTimeout`을 바로 실행하는 것으로 바꾼다(`transport.test.js`의 시간 제한 시험과 같다).

- [ ] **1단계: 실패하는 시험을 쓴다.**
  - `write then read returns the copy of that account, device id and name`
  - `a copy of another account or device id is not read, and the next write clears the store`
  - `a record with a missing field, or whose fields differ from its key, reads as none`(검토할 곳 3)
  - `read and write end as none when the DB does not open (VersionError), when the commit fails, and when IndexedDB is missing`(검토할 곳 3)
  - `an open that never answers ends as none within WAIT_MS`(검토할 곳 3)
- [ ] **2단계: 실행해 실패를 확인한다.** `node --test tests/unit/uploaded.test.js`
- [ ] **3단계: 구현한다.** `index.html`에서는 `drive-book.js` 뒤에 둔다. 실패 기록은 성공할 때까지 한 번만 남긴다(`cycle.js`의 `bookSaveFailLogged`와 같다).
- [ ] **4단계: 실행해 통과를 확인한다.** `npm run typecheck && node --test tests/unit/*.test.js`
- [ ] **5단계: 커밋한다.** `feat: 올린 전체 파일의 사본을 사용자 자료 DB에 두기`

### 작업 3: 변경분의 이름, 크기, 계산(`drive-files.js`)

**파일:**
- 고침: `js/sync/drive-files.js`, `js/types.d.ts`
- 시험: `tests/unit/drive-files.test.js`

**인터페이스:**
- 내놓는 것(`window.syncDriveFiles`):
  - `DELTA_MAX_BYTES`: 정한 기준 크기다(권고 4096).
  - `DELTA_KINDS`: 변경분 파일을 쓰는 기능이다(권고 `["reading-log"]`).
  - `deltaName(kind, deviceId): string`: `ownName`에 `-delta`를 붙인 이름이다.
  - `byteSize(text): number`: UTF-8 바이트 수다.
  - `logDelta(parts, copies): unknown[]`: `parts`(해 파일의 이름과 건)의 건 가운데 `copies`(이름마다 사본의 건)의 어느 것에도 없는 건이다(해석 5).
- `ownFiles`의 두 고침(「넘겨받은 것의 판정」):
  - 북마크의 `items`와 `tombstones`를 식별자 순서로 적고, 항목마다 키를 이름 순서로 적는다.
  - 설정 항목과 읽던 위치의 `_u`가 숫자가 아니면 0으로 적는다. 객체가 아닌 설정 항목은 적지 않는다.

- [ ] **1단계: 실패하는 시험을 쓴다.**
  - `deltaName adds -delta and parseName reads it back, on the production host and the dev host`
  - `byteSize counts UTF-8 bytes: a Korean letter is three`(검토할 곳 1)
  - `logDelta holds the entries no copy holds, in the parts' order; an entry that differs in one value is new`
  - `logDelta with no copy holds every entry; with every entry copied it is empty`
  - `ownFiles gives the same bookmark data whatever the key order of the items map and of each item`: 키 순서만 다른 두 문서의 `dataHash`가 같다.
  - `ownFiles writes a setting and the reading position whose _u is no number with _u 0, and unwrap reads the file`
- [ ] **2단계: 실행해 실패를 확인한다.** `node --test tests/unit/drive-files.test.js`
- [ ] **3단계: 구현한다.** `round trip` 시험(2단계)이 그대로 통과해야 한다.
- [ ] **4단계: 실행해 통과를 확인한다.** `npm run typecheck && node --test tests/unit/*.test.js`. 북마크 데이터의 해시에 기댄 `cycle.test.js`의 시험이 있으면 새 순서에 맞춘다.
- [ ] **5단계: 커밋한다.** `feat: 변경분 파일의 이름과 계산, 북마크 파일의 순서 맞추기`

### 작업 4: 올리기 단계(`cycle.js`)

**파일:**
- 고침: `js/sync/cycle.js`, `js/types.d.ts`
- 시험: `tests/unit/cycle.test.js`

**인터페이스:**
- 쓰는 것: `syncUploaded.read`, `syncUploaded.write`(작업 2), `syncDriveFiles`의 새 함수(작업 3)
- 내놓는 것: `run`과 `finishDelete`의 인자와 결과는 바뀌지 않는다. 결과에서 올리지 못한 자기 파일의 이름(`pending`)과 자기 파일의 식별자(`ownIds`)에 변경분 파일이 들어간다.

- [ ] **1단계: 실패하는 시험을 쓴다.** 번호는 지금 시험(36까지)에 잇는다. 기준 크기를 넘기려고 읽은 때의 기록을 200건쯤 넣는 도우미를 시험 파일에 둔다.
  - 37. `below DELTA_MAX_BYTES the read log goes up as its year files and no delta file is made`
  - 38. `past it a read goes up as the delta file alone: the year file is not uploaded`
  - 39. `another device's reads merged alone upload nothing; the next read's delta holds them too`
  - 40. `a delta of DELTA_MAX_BYTES rewrites the year file, then the delta as empty: the requests come in that order`
  - 41. `stopped at each point of a rewrite, the next cycle finishes it and Drive holds every read`: 전체 파일의 올리기가 실패한다, 그 응답을 잃는다, 사본을 저장하지 못한다, 변경분 파일의 올리기가 실패한다, 그 응답을 잃는다. 경우마다 다음 사이클 뒤에 이 기기의 파일을 모두 합친 것이 기기의 기록과 같다.
  - 42. `the delta is never emptied before the year file is confirmed`: 전체 파일의 응답을 잃은 사이클에 변경분 파일의 요청이 없다.
  - 43. `a delta whose reads span two years rewrites both year files; stopped after the first, the rest follows`(검토할 곳 2)
  - 44. `a lost delta answer is this device's write: no new device id, and an unchanged delta is not sent again`
  - 45. `with IndexedDB cleared, an unchanged year file becomes its copy without an upload and a changed one is rewritten; a copy of another account or device id is never used`
  - 46. `when IndexedDB fails or never answers the cycle still ends as done, writes the year file, and logs once`(검토할 곳 3)
  - 47. `after the record is reset, this device's year files and delta are read and merged, the year files rewritten and the delta emptied`(검토할 곳 4)
  - 48. `a delta file gone from Drive is made again when it holds anything; no cycle deletes a delta file`(검토할 곳 4)
  - 49. `a delta one byte under DELTA_MAX_BYTES goes up as the delta; at DELTA_MAX_BYTES the year file is rewritten`(검토할 곳 1)
  - 50. `reads the files leave out or the merge drops never make a cycle upload again`: 값이 셋뿐인 건, 시각이 없는 건, 해가 9999를 넘는 건(검토할 곳 5).
  - 51. `a 2.3.20 record and files: the first cycle uploads nothing when nothing changed, and the next read goes up as a delta`
  - 52. `a year file another build rewrote on this storage (a rollback) is not diffed against the old copy`: 파일 기록의 보낸 해시가 사본의 해시와 다르다.
  - 53. `a copied device, storage and IndexedDB: the one that sees the other's write merges it and goes on under a new id with year files`
  - 54. `two pages of one device that overlap without the lock leave every read on Drive after the next cycle`
  - 55. `three devices past the threshold end with the same reads whatever order they sync in, and the last round uploads nothing`
  - 56. `「파일도 삭제」 is unconfirmed while this device's delta file is unconfirmed; alone, the delta file is deleted with the rest`
  - 57. `a file sync.json changed, and the files of a feature whose other file vanished, go up as year files`(해석 6)
- [ ] **2단계: 실행해 실패를 확인한다.** `node --test tests/unit/cycle.test.js`
- [ ] **3단계: 구현한다.**
  - `written`이 `DELTA_KINDS`의 `-delta` 이름을 자기가 쓰는 파일로 본다(해석 9). 응답을 받지 못한 자기 올리기를 확인할 때(`OWN_WRITE_FOUND`) 변경분 파일의 이름에는 기준 해시를 적지 않는다.
  - 올릴 것을 정하는 부분을 해석 6의 차례로 바꾼다. 사본은 병합 결과를 저장한 뒤, 그 기능에 고친 것이 있을 때만 읽는다. 읽은 뒤 사이클을 멈춰야 하는지(`isLive`)를 본다.
  - 전체 파일의 올리기가 성공하면 파일 기록을 저장한 다음 사본을 저장한다. 사본 저장이 실패해도 계속한다(해석 10).
  - 변경분 파일의 올리기는 지금의 올리기와 같은 길로 한다(`sending` 저장, 404이면 새로 만들기, 응답의 `id`, `version`, `md5` 적기).
  - 받기만 하는 사이클과 병합을 저장하지 못한 사이클은 바꾸지 않는다.
- [ ] **4단계: 실행해 통과를 확인한다.** `npm run typecheck && node --test tests/unit/*.test.js`
- [ ] **5단계: 커밋한다.** `feat: 읽은 때의 기록을 변경분 파일로 올리고 기준 크기에서 해 파일 새로 쓰기`

### 작업 5: 북마크와 읽기 기록의 변경분(범위를 넓힐 때만)

「사용자가 정할 것」의 둘째에서 ②나 ③을 골랐을 때만 한다.

**파일:**
- 고침: `js/sync/drive-files.js`, `js/sync/cycle.js`, `js/types.d.ts`
- 시험: `tests/unit/drive-files.test.js`, `tests/unit/cycle.test.js`

- [ ] **1단계: 실패하는 시험을 쓴다.**
  - `bookmarksDelta holds the ids whose item or tombstone differs from the copy, compared without key order`: 고친 항목, 새 항목, 지운 항목의 삭제 기록이 들어가고, 폴더 펼침만 다른 항목은 들어가지 않는다.
  - `the full file and the delta merged give this device's bookmarks, on both orders`: 지운 뒤 다시 살린 항목, 시각이 같은 항목을 넣는다.
  - `a bookmark edited on two devices between rewrites keeps the later copy on a third device`
  - ③일 때: `progressDelta holds the device and book counts, the book's stopped reads, cheered and unknown fields that differ`와 `a stopped read the copy holds is dropped by the count in the delta`(멈춘 곳은 장을 세면 없어진다. 변경분에 그 책의 장 횟수가 있으므로 합치면 없어진다, `store-v2.js _mergePartial`).
- [ ] **2단계: 구현한다.** `DELTA_KINDS`에 기능을 더하고, 계산 함수를 기능마다 하나씩 더한다. `cycle.js`는 기능에 맞는 계산 함수를 호출하는 것만 바뀐다.
- [ ] **3단계: 실행해 통과를 확인하고 커밋한다.** `feat: 북마크를 변경분 파일로 올리기`

### 작업 6: e2e와 앞 버전 시험

**파일:**
- 고침: `tests/e2e/test_drive_sync.py`, `tests/e2e/test_drive_sync_old_version.py`, `tests/README.md`

- [ ] **1단계: 시험을 쓴다.** 읽은 때의 기록을 미리 넣는 초기화 스크립트로 기준 크기를 넘긴다.
  - `test_read_goes_up_as_delta_and_reaches_another_device`: 브라우저 컨텍스트 둘. 한쪽에서 센 장이 변경분 파일로 올라가고 다른 쪽의 기록에 보인다. 해 파일의 `version`은 그대로다.
  - `test_delta_survives_a_reload`: 같은 컨텍스트에서 다시 연 뒤 센 장도 변경분 파일로 올라간다(사본이 IndexedDB에 남는다).
  - `test_stage2_device_reads_delta_files`(`OLD_APP_DIR`): 2.3.20의 기기가 3단계 기기의 해 파일과 변경분 파일을 합쳐 모든 건을 가진다.
  - `test_rollback_to_stage2_and_back_keeps_reads`(`OLD_APP_DIR`): 3단계에서 장을 세고, 같은 저장소로 2.3.20을 열어 장을 세고, 다시 3단계를 열어 장을 센다. 잃은 건이 없고 마지막 올리기가 변경분 파일이다.
- [ ] **2단계: 실행해 통과를 확인한다.** `pytest tests/e2e/test_drive_sync.py tests/e2e/test_drive_sync_ios.py`(3분쯤)와, `tests/README.md` 「앞 버전과 함께 쓰는 시험」대로 준비한 `test_drive_sync_old_version.py`. 실행하기 전에 드는 시간을 사용자에게 알린다.
- [ ] **3단계: 커밋한다.** `test: 변경분 파일로 올리는 동기화와 2.3.20과 함께 쓰기`

### 작업 7: 문서, 원장, PR

**파일:**
- 고침: `docs/decisions/081-per-device-sync-files.md`(상태, §9), `docs/decisions/015-storage-strategy.md`(D3의 표), `docs/design/drive-sync-redesign.md`, `docs/design/drive-sync-redesign-plan.md`(「다음 단계」), `docs/topics/sync.md`(지금 동작, 남은 일), `docs/architecture.md`(§4 모듈 표, §5), `tests/README.md`, `docs/roadmap.md`, `docs/index.md`
- 새로: 이 단계의 원장(`docs/changes/`, 형식은 `docs/changes/README.md`)

- [ ] **1단계: 문서를 고친다.** 해석 1-13을 설계의 해당 절에 옮긴다. 범위 밖으로 판정한 셋과 설정 파일의 남은 문제를 `docs/topics/sync.md` 「남은 일」에 적는다. 4단계의 계획이 볼 것도 적는다. 정리의 조건 「이 기기의 그 기능 파일을 올리는 데 성공했다」는 변경분 파일의 올리기도 포함한다.
- [ ] **2단계: 원장을 쓰고 검증한다.** `npm run typecheck && node --test tests/unit/*.test.js`, 고친 문서마다 `python3 tools/prose/prose.py lint --detail <파일>`, 작업 6의 e2e를 실행한다.
- [ ] **3단계: PR을 열고 `/code-review xhigh --fix`를 실행한다.** dev에 배포한 뒤 사용자에게 실제 기기 둘에서 확인을 부탁한다. 확인할 것은 한 기기에서 읽은 장이 다른 기기의 읽기 기록에 보이는 것이다. 실제 기기의 기록은 아직 기준 크기보다 작아 변경분 파일이 만들어지지 않는다. 변경분 파일의 동작은 e2e로 확인하고, 실제 드라이브에서는 dev 주소에서 기록을 미리 넣은 시험 계정으로 한 번 본다.
