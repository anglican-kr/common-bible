# 여러 기기가 구글 드라이브로 데이터를 맞추는 방법: 조사 기록 (2026-12-12)

읽은 때의 기록을 드라이브에 둘 방식을 두고 구현을 두 번 바꾼 뒤(모든 기기가 함께 쓰는 파일 하나, 그다음 기기마다 파일 하나, PR #919), 사용자 지시로 더 진행하기 전에 한 조사의 원자료다. 다른 앱의 사례와 드라이브 API가 주는 것을 조사했다. 특정 시점의 기록이라 갱신하지 않는다. 그 뒤에 정한 것은 ADR-078 §4, `docs/design/verse-reading-progress.md` §7, `docs/topics/sync.md`에 있다.

같은 주제의 앞선 조사가 `docs/archive/research/2026-10-device-clock-sync/`에 있다. 그 조사의 `notes/google-drive-api.md`가 이미 「v3에는 파일의 `etag` 필드가 없다」를 확인했다. PR #919의 처음 설계는 이 기록을 보지 않고 공유 파일을 골랐다.

## 파일

| 파일 | 내용 |
| --- | --- |
| `notes/cases.md` | 서버 없이 클라우드 폴더로 여러 기기를 맞추는 앱 13개(Joplin, Obsidian 동기화 플러그인, KeeWeb과 KeePass 계열, Zotero, Super Productivity, Actual Budget, IDBSideSync, RxDB 등)의 비교, 모범 사례가 있는지, 종합 |
| `notes/benchmark.md` | 참고 설계 비교(같은 날 이어서 조사): IDBSideSync(2021년에 중단, 아이디어만), Actual Budget, RxDB의 Google Drive 복제, Super Productivity, remoteStorage.js, CRDT 엔진. 이 앱의 기능마다 맞는 기법과 파일 구성 |
| `notes/survey-2.md` | 2차 사례 조사(같은 날): AndBible(성경 앱, 기기마다 SQLite 변경 묶음), Liseur(v3만 쓰는 가장 엄밀한 설계), floccus, Librera, FeedFlow, TachiyomiSY 등. 공유 파일 계열과 기기마다 파일 계열의 비교 |
| `notes/files-reference.md` | 드라이브 v3 Files 참조 문서에서 동기화에 쓸 만한 것(같은 날): 조건부 쓰기가 없음을 다시 확인, `version`과 체크섬, `appProperties`의 한도와 검색 문법, 실제 드라이브에서 시험할 것 |
| `notes/current-sync-inventory.md` | 지금 동기화의 목록: `sync.json`의 데이터마다 형식, 기기의 진짜 값이 있는 곳, 쓰는 곳, 병합 규칙, 동기화 주기, 재설계 뒤에도 지켜야 할 규칙 26가지, 크기, 문서와 코드가 어긋난 곳 |
| `notes/release-behavior.md` | 배포된 판(1.3.0부터 2.3.18까지)마다 `sync.json`을 다루는 방식, 옛 판이 남는 경우, 새 판의 변경이 옛 판 때문에 자료를 없애는 경우, 옛 판을 멈추는 수단(JSON `null` 본문) |
| `notes/drive-api.md` | 드라이브 API v3의 조건부 쓰기, `version`과 `headRevisionId`, Changes API, `files.generateIds`, 검색과 일관성, 옛 판(revision), 할당량, iOS Safari의 제약 |

두 파일은 조사한 에이전트가 영어로 쓴 원문 그대로다. 사실마다 출처가 있고, 추론은 「(inference)」나 「[Inference]」로 표시했다.

## 요점

- **정해진 모범 사례는 없다.** 구글의 appDataFolder 안내서는 여러 기기의 동기화와 충돌을 다루지 않는다. 로컬 퍼스트 문헌도 파일 동기화 도구로는 사람이 손으로 합쳐야 하는 충돌이 남는다고 하고, 정해진 방법을 주지 않는다.
- **드라이브에는 조건부 쓰기가 없다.** v3 문서에 ETag, If-Match, 412가 없고, 브라우저는 응답의 ETag 헤더를 읽지도 못한다(CORS가 내주지 않는다). 그래서 여러 기기가 한 파일을 덮어쓰는 구조는 덮어쓰기를 막을 수 없다. 같은 폴더에 같은 이름의 파일도 여럿 생길 수 있다.
- **실제로 버티는 방식은 둘이다.**
  - 기기마다 자기 파일이나 자기 변경 기록에만 쓰고, 읽을 때 모두 합친다(Super Productivity가 「장기적으로 옳은 해법」으로 적은 방식, IDBSideSync).
  - 한 파일을 쓰더라도 합치기가 몇 번 해도 같은 결과(멱등)이고, 진 쪽 기기가 다음 동기화에서 다시 합쳐 올린다(KeeWeb). 덮인 변경은 그 기기에 남아 있어야 되살아난다.
- **실패한 방식:** 여러 기기가 이름으로 파일을 만들기, 지운 뒤 올리기, 파일 전체를 기기 시각으로 고르기, 잠금 파일(Joplin, RxDB 모두 「최선을 다할 뿐」이고 잠금이 풀리지 않는 보고가 있다).
- **드라이브가 주는 도구:** 바뀐 파일 목록을 요청 하나로 받는 Changes API(appDataFolder에서도 된다), 내용이 바뀐 것을 알려 주는 `headRevisionId`와 `md5Checksum`, 같은 기기가 다시 만들어도 파일이 둘 생기지 않게 하는 `files.generateIds`, 덮인 내용을 30일쯤 되살릴 수 있는 옛 판. 할당량은 동기화에 문제가 되지 않는다.
- **이 앱에 주는 뜻(추론):**
  - 읽은 때의 기록: 기기마다 파일 하나에 더하기만 하고, 합치기는 집합의 합이다(PR #919의 방식). 변경은 Changes API로 알아낸다.
  - 북마크: 항목마다 고친 시각과 삭제 기록으로 합치는 지금의 규칙(ADR-011)은 문헌의 권고와 같은 계열이다. 공유 파일 `sync.json` 하나를 모든 기기가 다시 쓰는 것이 약점이고, 기기마다 상태 파일을 두는 쪽이 더 튼튼하다.

- **고칠 점(benchmark.md):** RxDB와 remoteStorage.js는 드라이브 v2 API의 If-Match(어긋나면 412)를 실제 코드에서 쓴다. 그래서 「조건부 쓰기가 없다」는 v3에 한한 말일 수 있다. v2 응답 본문의 `etag`로 조건부 쓰기가 되는지는 실제 드라이브에서 확인해야 한다.

## 확인하지 못한 것

로그인한 실제 응답의 ETag와 If-Match, 메타데이터만 바뀔 때 `version`이 오르는지, appDataFolder 파일에도 옛 판이 남는지, 이름 검색의 하이픈 처리, 몇몇 출처(Dropbox 업로드 문서 등). 자세한 목록은 두 파일의 끝에 있다.
