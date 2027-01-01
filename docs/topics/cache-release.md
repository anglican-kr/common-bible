# 서비스 워커, 캐시, 릴리스

소유 코드: `js/manifest-sync.js`, `js/offline-save.js`, `js/idb.js`, `js/app/release-notes.js`

서비스 워커(`sw.js`)의 셸 캐시, 콘텐츠 해시 매니페스트로 하는 캐시 무효화, 설정의 「오프라인 저장」, 버전과 릴리스 절차(`scripts/release.py`)를 다룬다. 기기의 IndexedDB를 여는 공용 모듈(`js/idb.js`)도 여기서 다룬다. 배포는 `common-bible-server` 저장소가 맡는다.

## 지금 동작

- **PWA 버전과 캐시 무효화를 다시 설계했다** (2026-05-13, ADR-021).
  - SHELL_CACHE의 이름은 `sw-version.js`의 `APP_VERSION`에서 만든다. `sw.js`가 `sw-version.js`를 importScripts로 가져온다.
  - 배포 빌드의 `sw-version.js`는 `APP_VERSION`이 빌드 식별자(`X.Y.Z.N`, 예: `2.3.12.3`)다(서버 저장소 `build-deploy.sh`, ADR-052 §1, ADR-070 §1). 셸 캐시 이름은 `shell-2.3.12.3`이 된다. 그래서 같은 버전에 앱 수정을 더한 pre-release도 dev.anglican.kr의 기기가 업데이트로 알아보고 셸 캐시를 바꾼다. 데이터만 배포하면 앱 빌드가 그대로라 업데이트로 보지 않는다.
  - DATA_CACHE와 AUDIO_CACHE는 콘텐츠 해시 매니페스트(`bible-manifest-v2.json`, `audio-manifest-v2.json`, 2026-12-02부터)를 견줘, 바뀐 항목만 처음 쓸 때 무효화한다.
  - 데이터 저장소의 main에 변경이 머지되면, 그 저장소의 CI가 파이프라인과 매니페스트를 자동으로 빌드해 커밋한다. release.py는 git 커밋까지 자동으로 한다(M8 해소).
  - Phase 3(데이터 변경을 앱 저장소에 자동으로 반영하는 webhook, `sync-data.yml`)까지 끝났다. 남은 것은 Phase 4, 곧 dev 배포 뒤 DevTools로 캐시 동작을 확인하는 일이다(ADR-021 상태 줄).
- **IndexedDB는 공용 모듈 하나로 연다**(2026-12-07, ADR-015 D3, known-issues §114). 매니페스트 사본(`manifest-sync.js`), 오디오 캐시의 정리 기록(`audio-cache.js`), 동기화의 로그인 정보(`js/sync/refresh-store.js`), 사용자 자료 DB의 읽은 때의 기록(`js/sync/reading-log.js`, 2026-12-16, `topics/sync.md`)이 모두 `js/idb.js`(`globalThis.bibleIdb`)로 DB를 연다. dev 주소의 「드라이브 확인」(`js/app/drive-check.js`)도 사용자 자료 DB와 같은 저장 구조의 시험 DB(`bible-check-idb`)를 이 모듈로 열어 읽는 시간을 재고, 끝나면 그 DB를 지운다. 앱 코드에서 DB를 지우는 곳은 이것뿐이다.
  - 모듈마다 DB 이름, 버전, 저장소를 만드는 함수(`upgrade`)를 한 번 적는다. 버전을 올리면 그 함수가 이전 버전과 버전 올리기의 트랜잭션을 받아 저장소를 고친다.
  - 작업마다 연결을 열고 끝나면 닫는다(`withDB`). 다른 탭이나 서비스 워커가 버전을 올리면 열린 연결을 바로 닫아, 버전 올리기가 그 탭이 닫힐 때까지 기다리지 않는다.
  - 브라우저가 10초 안에 DB를 열지 못하면 그 작업을 실패로 끝낸다(`TimeoutError`). 닫히지 않는 옛 연결이 버전 올리기를 막을 때다. 브라우저는 한 DB의 열기 요청을 차례로 처리하므로, 막힌 요청 뒤에 선 요청은 막힘 이벤트(`onblocked`)를 받지 못한다. 그래서 막힘 이벤트가 아니라 요청한 때부터 잰다. 포기한 요청이 브라우저에 남아 있는 동안 같은 탭(또는 서비스 워커)에서 그 DB를 여는 요청은 바로 실패한다. 남은 요청이 늦게 열리면 그 연결은 바로 닫는다.
  - 페이지가 돌지 못한 시간은 세지 않는다(2026-12-07). 기다리는 동안 화면이 숨겨진 적이 있거나(다른 앱으로 감, 숨은 탭), 시간 제한이 예정보다 1초 넘게 늦게 처리되면(앱이 멈춤, 메인 스레드가 바쁨) 한 번 더 기다린다. 그동안 온 브라우저의 답이 시간 제한 뒤에 처리될 수 있어서다. Chromium에서는 메인 스레드를 마감 넘어 붙잡으면 세 번 모두 시간 제한이 먼저 처리되었다. 화면이 계속 숨겨져 있으면 실패로 끝내지 않고, 화면이 보이는 동안 10초가 지나야 끝낸다. 서비스 워커는 화면이 없어 늦음만 본다.
  - 쓰기는 트랜잭션이 끝난 때 끝난 것으로 친다(`withStore`, `done`). 저장 공간이 모자라 저장하는 단계에서 중단되면 그 쓰기는 실패한다. 로그인 정보 저장이 실패하면 동기화가 기록을 남기고, 처음 연결할 때라면 다음에 다시 연결해야 할 수 있다고 알린다(`state-machine.js`).
  - `js/idb.js`를 불러오지 못했으면 앞의 세 모듈은 그 이유를 담은 오류로 실패하고 콘솔에 한 번 남긴다. 읽은 때의 기록 모듈은 DB를 열지 못한 것으로 실패해, 동기화가 기록(`LOG_DB_FAIL`)을 남기고 읽은 때의 기록만 미룬다. 로그인 정보 모듈은 읽을 때 「토큰 없음」이 아니라 거절로 알려 동기화 기록에 이유가 남는다(`REFRESH_LOAD_FAIL`). DB 열기가 10초를 기다리다 포기했을 때(`TimeoutError`)도 같다.
  - 서비스 워커는 `importScripts`로 `js/idb.js`를 `audio-cache.js`보다 먼저 불러오고, 페이지는 `<script defer>`로 동기화 모듈들보다 먼저 불러온다. 두 파일 모두 일반 스크립트다(ADR-019 「예외」).
- **글꼴 스타일시트(Google Fonts CSS)는 브라우저의 HTTP 캐시가 답한다**(2026-12-02, ADR-001 「글꼴 — `FONT_CACHE`」). 서비스 워커(`sw.js`의 fetch 처리기)가 `fonts.googleapis.com`에는 답하지 않는다. Google이 하루 동안 캐시하게 해(`max-age=86400`, 비교할 값 없음) 하루 안에 다시 열면 받지 않고, 하루가 지나면 gzip 약 116KB를 다시 받는다. 오프라인(`navigator.onLine`이 false)이면 서비스 워커가 실패시켜 조각 글꼴을 고른 역할은 대체 글꼴이다(사용자 결정 2026-12-02, ADR-101 §4). 스타일시트는 고른 글꼴의 것만 `js/pre-fetch.js`가 넣는다. 글꼴 파일은 Google의 조각과 네이버, jsDelivr의 woff2, woff 모두 `FONT_CACHE`에 캐시 우선이다(`sw.js` `isFontFile`). 고르지 않은 글꼴의 파일은 `js/app/fonts.js` `dropUnchosenFontFiles`가 온라인일 때 지운다.
  - 전에는 스타일시트가 셸 파일의 길로 떨어져 `cache: "reload"`로 HTTP 캐시를 건너뛰어, 앱을 열 때마다 다시 받았다. 첫 방문에도 서비스 워커가 넘겨받은 뒤 한 번 더 받았다. 잰 값은 원장 `docs/changes/2026-12-02-transfer-small-fixes.md`.
  - 스타일시트를 저장해 오프라인에 내지 않는다. 받아 둔 글꼴 조각만 Noto라 한 줄 안에서 글꼴이 섞인다(ADR-001 「검토한 대안」).
  - 연결은 있다고 나오는데 인터넷이 되지 않는 경우(`navigator.onLine`이 true)에는 하루 안이면 HTTP 캐시의 스타일시트가 쓰여 글꼴이 섞일 수 있다. 확인하지 않았다.
- **독서 여정 격자의 데이터는 셸 캐시에 넣지 않는다**(2026-12-25, ADR-102 §8, 설계 `docs/design/reading-grid.md` §8 「앱: 서비스 워커」). 그림 목록 `/data/art.json`과 그림 `/data/art/<식별자>.json`은 서비스 워커가 답하지 않고 네트워크로만 보낸다(`sw.js`의 `isArtPath`). 앱이 받아 사용자 자료 DB에 저장하기 때문이다(`reading-rounds.js`의 `storePicture`, 2026-12-25). 장마다의 절 항목 수 `/data/bible-units.json`은 `data-version.json`처럼 네트워크에서 먼저 받고 사본을 DATA_CACHE에 둔다(`BIBLE_UNITS_PATH`, `handleManifest`). 오프라인에서는 사본을 내고, 「오프라인 저장」을 끄면 사본도 지워진다(known-issues §100과 같은 자리). 셋 다 셸에 미리 받지 않고 오프라인 저장의 묶음에도 없다. 전에는 이 경로가 셸 캐시로 가서, 운영에서는 앱을 업데이트할 때까지 처음 받은 답이 남았을 것이다.
- **푸시 메시지를 받으면 알림을 띄우고, 알림을 누르면 그 기도를 연다**(ADR-109 §5, 설계 `docs/design/prayer-reminders.md` §9.1). 선언형 웹 푸시를 지원하는 브라우저(아이폰 포함)는 스스로 알림을 띄우고 연다. `sw.js`의 `push`와 `notificationclick` 처리기는 나머지 브라우저에서만 호출된다. 알림을 켜는 화면과 구독은 `topics/reminders.md`에 있다.
  - 메시지를 읽지 못해도 정해 둔 글로 알림을 띄운다(`pushNotice`). 알림을 띄우지 않은 푸시가 이어지면 브라우저가 구독을 지운다.
  - 이 사이트의 주소만 연다(`sitePath`). 다른 주소는 첫 화면으로 바꾼다.
  - 열린 창이 있으면 그 창을 앞으로 가져오고 `OPEN_PATH` 메시지로 주소를 보낸다(`openPath`). `app.js`가 받아 라우터로 옮기므로 화면을 다시 불러오지 않고, 재생 중인 오디오가 이어진다. 같은 주소여도 다시 그려, 어제 연 화면에서 오늘의 것이 보인다. 앱을 여는 중에 온 메시지도 받고, 새 버전으로 다시 불러오는 중이면 보던 화면 대신 그 기도를 연다. 창이 없으면 새로 연다.
  - 알림의 API(`/api/`)는 서비스 워커가 답하지 않고 네트워크로만 보낸다.
- **설치 때 `/`를 따로 받지 않는다**(2026-12-02). 페이지 이동은 주소가 무엇이든 셸 캐시의 `/index.html`로 답하므로(`/privacy.html`과 `/js/licenses.html`만 제 파일), `/`의 사본은 쓰이지 않고 설치마다 `index.html`을 한 번 더 받게 했다. `sw.test.js`가 이동 요청이 내는 파일이 모두 `SHELL_FILES`에 있고 `/`는 없는지 확인한다.

### 바뀐 셸 파일만 받기 (ADR-021 §5)

- **앱이 업데이트되면 바뀐 셸 파일만 받는다**(2026-12-02). 전에는 앱 커밋이 바뀔 때마다 셸 파일을 모두 받았다.
  - 서버 저장소의 `build-deploy.sh`가 마지막 단계에서 `scripts/shell_revisions.mjs`를 실행한다. 이 스크립트는 zip에 넣은 바이트 그대로 셸 파일마다 SHA-256 앞 16자리를 계산해 `sw-version.js` 사본 끝에 `self.SHELL_REVISIONS = {…};` 한 줄로 적는다. `sw-version.js` 자신과 `/data/`의 파일(앱 빌드에 없다)은 빼고 52개다. 경로 차례로 공백 없이 적어 promote가 다시 빌드해도 같은 바이트다.
  - `sw.js`의 설치 처리기(`installShell`)는 남아 있는 다른 셸 캐시(`shell-`로 시작)에서 머리글 `X-Shell-Revision`이 목록의 해시와 같은 항목을 새 셸 캐시로 옮기고, 나머지만 `?v=<해시>`로 받는다. 목록에 없는 파일(`books.json`, `search-meta.json`, `sw-version.js`)은 `?v=<APP_VERSION>`으로 늘 받는다. 이동 요청이 내는 문서 둘(`index.html`, `privacy.html`, `DOCUMENT_FILES`)은 목록에 있어도 옮기지 않고 늘 받는다(gzip 약 18KB, `index.html` 약 13KB와 `privacy.html` 약 5KB). 옮긴 항목은 저장할 때의 응답 머리글을 그대로 갖는데, 서버가 문서에 보내는 머리글(`X-Frame-Options`, COOP, `Permissions-Policy`, `Referrer-Policy`)을 바꾸면 다음 앱 업데이트로 모든 기기에 퍼져야 하기 때문이다. 목록이 없는 빌드(로컬 서버, 저장소의 `sw-version.js`, 이 처리 전의 앱 커밋)는 전처럼 모두 받는다.
  - 셸 캐시에 넣는 응답은 모두 본문으로 계산한 해시를 머리글로 단다(`withRevision`). 설치 때 받은 것도, 실행 중에 넣는 것(dev 호스트의 네트워크 우선 `putShell`, 운영에서 캐시에 없던 파일)도 같다. 그래서 옮길 때 본문을 다시 읽어 계산하지 않는다. 운영에서 뒤에서 새로 받는 `books.json`과 `search-meta.json`만 머리글 없이 넣는다(목록에 없어 늘 받는다).
  - 저장한 사본에서는 `Content-Encoding`과 `Content-Length` 머리글을 뺀다. 본문을 읽어 다시 만든 응답이라 그 값이 맞지 않는다.
  - 받기가 하나라도 실패하면 아무것도 넣지 않는다. 받은 내용의 해시가 목록과 달라도 실패로 보지 않고 실제 해시를 적는다(ADR-021 「검토한 대안」).
  - 같은 빌드 식별자로 다시 설치하면(도구만 바꾼 빌드, ADR-052 §2) 같은 셸 캐시에서 해시가 맞는 항목은 그대로 두고 다른 것만 받는다.
  - 처음 이 방식으로 업데이트하는 기기는 옛 셸 캐시에 머리글이 없어 한 번 모두 받는다.
- **잰 값**(2026-12-02, 이 브랜치의 빌드, 로컬 서버, 화면 없는 Chromium). 처음 설치는 55개, gzip 약 320KB다. 세 파일(`style.css`, `views.js`, `helpers.js`)을 바꾼 업데이트는 9개(바뀐 셋, 문서 둘, `version.json`, `sw-version.js`, 데이터 파일 둘), gzip 약 71KB를 받고 46개를 옮겼다. 목록 없이 모두 받으면 55개, 약 319KB이고, 전에는 매니페스트 2종(약 122KB)도 받았다. 새 셸 캐시의 55개 모두 빌드의 바이트와 같았다. 자세한 것은 원장 `docs/changes/2026-12-02-sw-changed-files.md`.
- `sw-version.js`는 목록 때문에 약 0.5KB에서 2.8KB(gzip 약 1.4KB)가 된다. 서비스 워커 업데이트 확인이 이 파일을 받는다.
- **설치 때 응답을 받는 대로 본문을 읽는다.** 그래서 로컬 서버의 기본 설정에서도 화면 없는 Chromium의 설치가 1.2초 안팎에 끝난다(known-issues §80 해소, `docs/topics/platform.md`).
- **매니페스트 2종은 셸에 미리 받지 않는다**(2026-12-02, ADR-021 §2). 네트워크 우선이고, 받은 것을 매니페스트 캐시(`MANIFEST_CACHE`, `"manifests"`)에 두어 오프라인 사본으로 쓴다. 앱 업데이트(옛 셸 캐시 삭제)와 「오프라인 저장」 끄기(DATA_CACHE 삭제)는 이 캐시를 지우지 않는다(`KNOWN_CACHES`에 있다). 옛 이름(64자리)의 사본은 옮기지 않고, 매니페스트 캐시에 남은 것은 서비스 워커가 작동을 시작할 때 지운다(`dropLegacyManifestCopies`, 아래 「16자리 매니페스트」).
  - 읽는 곳: `manifest-sync.js`는 서비스 워커를 거쳐 받고, 서비스 워커가 사본으로 답한 것(머리글 `X-Stored-Copy`)은 비교하지 않는다. 오디오 안내(`audio-player.js`의 `audioListed`)와 연속 재생의 녹음 목록(`audio-engine.js`의 `audioKeys`. 녹음이 없는 장을 건너뛴다)은 `caches.match`로 모든 캐시에서 찾는다. 두 곳 모두 사본이 없을 때만 서버에서 받는다.
  - 새로 설치한 기기가 첫 매니페스트를 받기 전에 오프라인이 되면 사본이 없어, 오디오가 있는 장에서도 오프라인 안내 대신 안내 없이 오디오 바가 숨는다(2026-12-23까지는 "오디오 파일을 준비 중입니다.", ADR-016 D4). 받아들인 결과다(사용자 결정 2026-12-02).
- **16자리 매니페스트**(2026-12-02, ADR-021 §2 「해시의 길이」). 앱은 `bible-manifest-v2.json`과 `audio-manifest-v2.json`만 읽는다(`manifest-sync.js`, `audio-player.js`와 `audio-engine.js`의 `AUDIO_MANIFEST_URL`, `sw.js`의 `MANIFEST_PATHS`). 해시가 SHA-256의 앞 16자리라 gzip 65+57KB가 22+19KB가 된다. 데이터 빌드는 옛 앱을 위해 64자리 둘(`bible-manifest.json`, `audio-manifest.json`)도 그대로 낸다.
  - 스냅샷은 새 키(`bible-v2`, `audio-v2`)에 두고 옛 앱의 키(`bible`, `audio`)는 쓰지도 지우지도 않는다. 앱을 옛 빌드로 되돌려도 옛 앱이 64자리 스냅샷과 견줘 실제로 바뀐 것만 지운다(ADR-021 §2).
  - 새 앱의 첫 실행은 새 키가 없어 옛 키의 64자리 스냅샷을 16자리 매니페스트와 견준다. `_sameHash`가 64자리와 그 앞 16자리를 같은 내용으로 보아 아무것도 지우지 않고, 새 키에 16자리 스냅샷을 둔다. 같은 문자열이거나, 둘 다 `sha256:`과 소문자 16진수이고 짧은 쪽이 16자리 이상이며 긴 쪽이 그것으로 시작해야 같다.
  - 새 매니페스트가 없는 사이트(데이터가 나가기 전, 그 전의 데이터 빌드로 되돌린 경우)에서는 아무것도 지우지 않고 스냅샷도 그대로 둔다. 그동안 바뀐 장은 캐시의 옛 본문으로 보이고, mp3를 열지 못하면 연결이 끊겨도 오프라인 안내가 나오지 않고 오디오 바가 숨는다(ADR-016 D4). 옛 이름으로 다시 읽지 않고 배포 순서로 막는다(아래 「남은 일」).

### 오프라인 저장 (ADR-045)

- 설정 「시스템」 섹션의 「백업 & 동기화」 위에 스위치 한 줄이 있다(`settings-ui.js`의 `makeOfflineRows`). 켜면 `js/offline-save.js`(`window.offlineSave`)가 성서 본문, 검색 자료, 교회력 자료를 DATA_CACHE에 받는다. 성서 본문에는 전례시편(`lps`)과 성무일과 송가(`cant`)의 장 파일이, 검색 자료에는 성시 색인(`search-lit.json`, ADR-046 §6)이 들어 있다. 성무일과 독서표(`office-readings.json`)와 예식문(`daily-office.json`)은 뺀다.
- 글은 이름 옆에 두고, 진행 중인 크기(「12.3MB / 45.6MB」)를 보이는 상태(저장 중, 인터넷 연결이 없음, 서버에서 받지 못함)에서만 길이와 상관없이 늘 이름 아래 줄 전체 폭에 둔다(`offlineCaptionShowsProgress`, 2026-12-27, #1294, ADR-045 §2). 숫자는 고정폭이다. 그 전에는 저장하는 동안 숫자의 자릿수가 바뀌면 글이 옆과 아래를 오가며 줄의 높이가 바뀌었다.
- 받을 파일과 크기는 데이터 저장소의 크기 목록 `/data/bible-sizes.json`에서 읽는다. 파일마다 저장 크기(`sizes`)와 gzip 크기(`gzip_sizes`)가 있고, 앱은 저장 크기만 읽는다. 서비스 워커는 이 파일을 네트워크에서 먼저 받아 DATA_CACHE에 두고, 받지 못하면 그 사본을 낸다. 셸에 미리 받지 않으므로 이 기능을 쓰지 않는 기기는 받지 않는다.
- DATA_CACHE에 이미 있는 파일은 다시 받지 않는다. 한 번에 6개씩 받고, 요청에 머리글 `X-Offline-Save`를 붙인다. 서비스 워커는 이 머리글이 있으면 캐시를 보지도 저장하지도 않고 네트워크로만 보내고, 페이지가 `cache.put`을 기다려 저장한다. 그래야 공간 부족(`QuotaExceededError`)을 페이지가 안다.
- 받기 전에 `navigator.storage.estimate()`의 남은 공간이 받을 크기의 1.05배보다 작으면 받지 않는다. 공간 부족이면 스위치를 끄고 그때까지 받은 파일은 남긴다. 켤 때 `navigator.storage.persist()`를 요청한다.
- 상태는 꺼짐, 확인 중, 저장 중, 모두 저장됨, 인터넷 연결이 없음, 서버에서 받지 못함, 공간이 모자람이다(`OfflineSaveStatus`). 인터넷이 없으면 `online` 이벤트에 이어 받고, 서버 오류는 다음에 앱을 열 때나 앱을 열어 둔 동안의 다음 확인 때 이어 받는다.
- 앱을 열면 `manifest-sync.js`가 바뀐 파일을 지운 뒤 `offlineSave.resume()`이 지운 파일과 새 파일을 받는다(`app.js`). 열어 둔 동안의 비교에서는 바뀐 파일이 있거나 앞선 받기가 실패해 멈췄을 때만 받는다. `resume()`은 크기 목록도 새로 받는다.
- 끄면 북마크 삭제와 같은 확인 창(`openConfirmModal`, `bookmark.js`의 파사드)을 띄우고, 「삭제」는 DATA_CACHE를 통째로 지운다. 「캐시 초기화」는 지우기 전에 `offlineSave.forget()`으로 스위치를 끈다.
- 스위치는 `localStorage`의 `bible-offline-save`(`1`이면 켬)에 저장하고 동기화하지 않는다.
- **크기**(2026-11-19, 데이터 `56017c8`에서 잼). 1MB는 1,000,000바이트다. Apple은 iOS 10까지 저장 공간을 1,024 단위로 적었다고 밝힌다([Apple 지원 문서](https://support.apple.com/en-us/102119)).

  | 자료 | 파일 수 | 저장 크기 | gzip |
  | --- | --- | --- | --- |
  | 성서 본문 | 1,492 | 9,136,889바이트(9.1MB) | 약 3.0MB |
  | 검색 자료(성시 색인 포함) | 4 | 6,258,308바이트(6.3MB) | 약 1.8MB |
  | 교회력 자료(`office-readings.json`, `daily-office.json` 뺌) | 11 | 2,143,935바이트(2.1MB) | 약 0.17MB |
  | 모두 | 1,507 | 17,539,132바이트(17.5MB) | 4,953,769바이트 |

  위의 표는 2026-11-19의 것이다. 그 뒤 성무일과 독서표(1,495,818바이트, 2026-11-29)와 예식문(88,485바이트, gzip 11,767바이트, 2026-11-30)을 받는다(ADR-056 §5, ADR-059 §3).

  - 운영 서버는 이 파일들을 gzip 수준 6으로 압축해 보낸다(`common-bible-server`의 nginx 설정 예시). `gzip_sizes`는 같은 수준으로 잰 값이고, `bible/gen-1.json`은 서버가 실제로 보낸 크기(1,727바이트)와 같았다(2026-11-18). ⓘ 설명은 2026-11-19부터 크기를 적지 않는다(ADR-045 §2). 크기는 설정 줄 이름 옆의 글에 모두의 크기로만 보인다.
  - 2026-12-30부터 데이터 빌드는 `bible/`과 `lectionary/`의 들여쓰기를 뺀 사본을 배포하고, `sizes`를 그 사본의 크기로 맞춘다(서버 저장소 `scripts/lib/slim_data.py`). 모두의 크기는 19.7MB에서 17.2MB가 된다. 데이터 저장소의 파일과 `gzip_sizes`는 그대로다. 매니페스트의 해시도 저장소의 파일에서 계산한 값 그대로다. 앱은 해시를 앞의 매니페스트와 비교할 뿐, 받은 파일의 해시를 계산하지 않는다. **받은 파일을 해시로 확인하는 기능을 만들려면 이것부터 맞춰야 한다.**
  - 검색 색인 넷은 br을 받는 브라우저에 미리 압축한 Brotli 파일을 보낸다(약 1.77MB에서 1.32MB, `archive/design/performance.md` 4단계). 서비스 워커의 캐시에는 전과 같이 푼 내용이 들어간다.
- **브라우저의 저장 규칙**(2026-11-18 조사)
  - 아이폰 Safari는 Safari를 쓰는 7일 동안 이 사이트를 한 번도 열지 않으면, 서비스 워커의 캐시를 포함해 사이트가 저장한 자료를 지운다. 홈 화면 앱은 Safari와 따로 날을 세고, WebKit은 그 자료가 지워질 것으로 보지 않는다([WebKit 블로그 2020-03-24](https://webkit.org/blog/10218/full-third-party-cookie-blocking-and-more/)). 그래서 설명에 Safari 탭에서만 안내 한 문장을 넣는다(`detectPlatform()`이 `ios-safari`일 때).
  - Safari 17부터 사이트 하나가 디스크의 약 60%까지 쓸 수 있고 홈 화면 앱도 같다. 자료를 지우는 때는 전체 한도를 넘을 때, 기기의 공간이 모자랄 때, 오래 쓰지 않았을 때다. 오래 보관 모드인 사이트는 지우는 대상에서 빠질 수 있고, 그 모드는 홈 화면 앱인지 같은 기준으로 허락한다. `navigator.storage.estimate()`는 Safari 17부터 있다([WebKit 블로그 2023-08-10](https://webkit.org/blog/14403/updates-to-storage-policy/)).
  - `navigator.storage.persist()`는 Safari 15.2부터 있다(MDN 호환성 자료). Chrome은 묻지 않고 설치 여부와 방문 빈도로 허락하고, Firefox는 허락을 묻는 창을 띄운다. 허락받은 자료는 공간이 모자라도 지우지 않는다. 한도를 넘으면 저장이 `QuotaExceededError`로 실패한다([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria), [web.dev](https://web.dev/articles/persistent-storage)).
  - 연결 종류를 알려 주는 `navigator.connection`과 앱을 닫아도 받는 Background Fetch는 Safari와 Firefox에 없다(MDN 호환성 자료).
  - 확인하지 못한 것: Safari 탭에서 오래 보관을 허락받으면 7일 규칙에서도 빠지는지.
- **아이폰의 Safari 탭과 홈 화면 앱은 저장한 자료를 나눠 쓰지 않는다**(실기기 확인 2026-11-18). 같은 아이폰에서 두 곳의 설정이 다르게 보였다. [firt.dev](https://firt.dev/notes/pwa-ios/)의 「Storage shared with Browser ❌」와 같다. 그래서 스위치도 두 곳에서 따로 켠다.

### 빌드 식별자와 pre-release (ADR-052, ADR-070)

- **배포한 빌드의 `version.json`에는 앱 커밋, 빌드 번호, 빌드 커밋이 더 있다.** 서버 저장소의 `build-deploy.sh`가 zip에 넣는 사본에 `app_commit`, `build`, `build_commit`을 적는다(`{"version": "2.3.12", "data_formats": [1], "app_commit": "270b16f", "build": 3, "build_commit": "<40자>"}`). `version`은 세 자리 그대로다. 데이터 커밋은 데이터 빌드의 `/data/data-version.json`에 있다(ADR-061). 데이터를 따로 배포하기 전에 만든 빌드에는 `data_commit`도 있다.
  - `app_commit`: 배포 목록(`deploy-manifest.txt`)의 경로를 마지막으로 바꾼 커밋의 짧은 해시(7자리). 배포 목록에 `data/`가 없으므로 데이터 포인터만 옮긴 자동 PR은 앱 커밋을 바꾸지 않는다(서버 저장소 `lib/build-ids.sh`의 `last_app_commit`).
  - `build`: 빌드 번호 N. 버전을 올린 커밋(`version`이 지금 값이 된 커밋)부터 HEAD까지에서 `app_commit`과 같은 판정으로 앱 커밋을 센 수이고, 버전을 올린 커밋이 1이다(같은 파일의 `app_build_number`). 그래서 `app_commit`이 같으면 N도 같고, 같은 커밋을 다시 빌드하면 같은 파일이 나온다. pre-release 사이에 앱 PR이 여럿 들어오면 번호가 건너뛴다(ADR-070 §1).
  - `build_commit`: 빌드 커밋(ADR-072 §2)의 전체 해시(40자). 빌드 폴더 이름의 7자가 이 값의 앞부분이다. 서버가 빌드를 받을 때와 운영에 배포할 때, 그리고 배포 뒤 검증에서 쓰고 앱은 읽지 않는다. 이 값을 적기 전에 만든 빌드에는 없다.
  - 이 앱의 `loadVersion()`은 `build`가 양의 정수일 때만 빌드 번호로 쓴다. `build`가 없는 빌드(저장소의 `version.json`, ADR-070 전에 만든 빌드)는 번호가 없는 것으로 본다.
- **`deploy.sh`의 배포 뒤 검증이 앱 커밋과 빌드 번호도 비교한다**(데이터를 따로 배포하기 전의 빌드로 되돌릴 때는 `data_commit`도). dev와 운영 배포는 zip에 넣은 값과, promote와 되돌리기는 대상 빌드의 `version.json`에 적힌 값과 비교한다. `sw-version.js`의 `APP_VERSION`도 `X.Y.Z.N`인지 본다. 빌드 번호가 없는 옛 빌드로 되돌릴 때는 `X.Y.Z-<앱 커밋>`을, 식별자가 없는 더 옛 빌드는 버전만 본다(서버 저장소 `lib/build-ids.sh`의 `sw_version_matches`). dev 배포는 끝에 `Build id: 2.3.12.3 (app 270b16f, HEAD 270b16f)`처럼 빌드 식별자를 출력한다.
- **버전 줄**(3.0부터 프로필 메뉴의 맨 아래, ADR-092 §4. 그전에는 설정 맨 아래)은 `versionFooter`(`js/app/helpers.js`)가 만든다(ADR-063 §1, ADR-070 §4). `loadVersion()`(`js/app/data-fetch.js`)이 앱 빌드 번호, 앱 커밋, 데이터 커밋, 데이터 버전, 데이터 빌드 번호를 `window.appBuild`에 옮겨 두면(`build`, `app`, `data`, `dataVersion`, `dataBuild`), dev는 "Via Media 3.0.4.1", 운영은 "Via Media 3.0.4" 아래에 "데이터 2026.12.30.1"을 한 줄씩 보인다(`lines`). 해시는 화면에 보이지 않는다.
  - 앱 줄은 dev 호스트에서 빌드 번호가 있으면 `X.Y.Z.N`, 없으면 버전만이다(`shownVersion`). 운영은 늘 버전만이다. 운영에는 버전을 올린 릴리스 PR의 커밋을 바로 배포해 번호가 1이기 때문이다(2.3.13부터 2.4.1까지 모두, 2026-12-17, ADR-070 §4). 로컬 서버는 저장소의 `version.json`과 형식 번호만 담은 `data-version.json`을 내주므로 "Via Media 3.0.4" 한 줄이다.
  - 데이터 줄은 데이터 버전과 데이터 빌드 번호가 모두 있으면 "데이터 2026.12.05.1"이다. 데이터 빌드 번호가 없는 데이터 빌드(ADR-070 전에 만든 것, 그 빌드로 되돌린 것)는 날짜와 해시("데이터 2026.12.04-77a3d84"), 데이터 버전도 없으면 해시만("데이터 77a3d84") 보인다. 운영의 데이터는 앱보다 늦게 바뀔 수 있어 이 경우가 실제로 생긴다. 데이터 해시도 없으면 데이터 줄을 뺀다.
  - 화면 진단 정보에서 시작 시간의 다음 줄은 두 줄을 가운뎃점으로 이은 한 줄이다(`label`, "Via Media 3.0.4.1 · 데이터 2026.12.30.1"). 앱은 운영에서도 빌드 식별자다(`versionLabel`).
  - 링크는 그 빌드의 릴리스 노트다(`releaseUrl`). dev 호스트에서는 그 빌드의 pre-release(`2.3.12.3`), 그 밖에서는 그 버전의 Release(`2.3.12`)다. dev 호스트라도 빌드 번호가 없으면 그 버전의 Release다. pre-release가 없는 빌드(정식 태그가 있는 버전의 시험 배포, 손으로 올린 배포)에서는 링크가 없는 페이지를 연다. 운영에 배포해 pre-release를 지운 빌드는 태그가 남아 있어 태그의 페이지를 연다. dev 호스트는 `sw.js`의 `IS_DEV`와 같은 셋(dev.anglican.kr, localhost, 127.0.0.1)이고, `helpers.test.js`가 두 목록을 비교한다.
  - 빌드 번호는 양의 정수만 받는다. 같은 규칙이 `data-fetch.js`의 `buildNumber`, `helpers.js`의 `isBuildNumber`, `sw.js`의 `versionReply` 세 곳에 있다(서비스 워커는 앱 모듈을 가져오지 못한다).
- **업데이트 알림의 제목은 앱 줄과 같은 규칙이다**(ADR-070 §4). 기다리는 새 서비스 워커가 `GET_VERSION`에 자기 `version.json`의 `version`, `app_commit`, `build`를 답하고(`versionReply`), 제목은 dev에서 "새 버전 2.3.13.2", 운영에서 "새 버전 2.3.13"이다. `build`를 모르면(저장소의 `version.json`, ADR-070 전의 빌드, 답이 없을 때) 세 자리다. 링크는 버전 줄과 같은 규칙이다.
- **설정 화면을 버전보다 먼저 그리면 버전이 도착한 뒤 줄을 채운다.** 설정 화면에서 앱을 열거나 새로 고치면 `loadVersion()`이 끝나기 전에 그려진다. 전에는 이때 버전 없이 앱 이름만 남았다(2026-11-23 e2e에서 발견).
- **빌드를 바꾸는 PR을 dev에 머지하면 CI가 dev.anglican.kr에 배포한다**(ADR-072 §1, §2). `deploy-dev.yml`의 `plan` 잡이 서버 저장소의 `deploy.sh build-commit`으로 빌드 커밋을 계산하고 `scripts/deploy_plan.sh`로 이 push가 새 빌드 커밋을 담는지 본다. 담으면 `build` 잡이 빌드하고, 끝에서 dev 끝의 빌드 커밋이 여전히 자기 것인지 본다(`fresh`). 그렇다면 `deploy` 잡이 `deploy.sh dev-ci`로 보낸다. 빌드 폴더는 `bible-X.Y.Z-<빌드 커밋 7자>`다. 정식 태그가 없는 버전이면 `prerelease` 잡이 `scripts/publish_release.sh`로 빌드 식별자(`X.Y.Z.N`, ADR-070 §2)의 태그와 pre-release를 만든다. 노트는 `scripts/release_notes.py`가 릴리스 PR 원장에서 읽고, 없으면 `changelog.py`의 출력이다. 순서는 `docs/workflow.md` 「릴리스」에 있다.
- **dev.anglican.kr은 dev(3.x)와 `release/2.0`(bible.anglican.kr에 남은 2.4.x)이 번갈아 쓴다**(ADR-089 §5, ADR-114 §2). 전환하기 전에는 dev(2.4.x)와 `release/3.0`이었다. 자동으로 배포하는 것은 dev의 머지뿐이고, `deploy-dev.yml`의 실행 단추로 둘 가운데 하나를 골라 배포한다. 모든 잡이 고른 브랜치의 끝을 체크아웃하고, 서버의 `deploy.sh dev-ci`가 `DEV_BRANCH`로 그 커밋이 그 브랜치에 있는지 본다. 빌드하는 동안 그 브랜치에 새 빌드가 머지되면 멈춘다. pre-release 태그는 배포한 커밋에 만든다. 이 실행의 `GITHUB_SHA`는 dev의 끝이라 쓰지 않는다. 한 기기에서 두 버전을 오가면 서비스 워커가 보통의 업데이트처럼 바꾼다.
- **main을 앞당기면 승인을 받은 뒤 CI가 운영(`viamedia.anglican.kr`)에 배포한다**(ADR-072 §3, §4, §5, ADR-114 §3). 운영 수신 스크립트는 `viamedia`의 앱 링크만 옮기고 버전의 첫 숫자가 3보다 작은 빌드를 받지 않는다. `bible.anglican.kr`의 2.4.x는 PC에서 서버 저장소의 스크립트로 배포하고, 정식 Release는 dev의 `publish_release.sh`를 `MAKE_LATEST=false`로 손으로 실행해 만든다(ADR-114 §5). `release/2.0`의 스크립트는 이 값을 모른다. `deploy-prod.yml`의 `build` 잡이 빌드와 노트를 만들고 정식 태그가 이미 있는지 본다. 같은 빌드로 이미 Release했으면(`released`) 승인을 요청하지 않고 배포하지 않는다. 그렇지 않으면 `deploy` 잡이 환경 `prod`의 승인을 기다린 뒤 `deploy.sh promote-ci`로 빌드 폴더 이름과 파일 목록을 서버에 보낸다. 서버의 수신 스크립트가 GitHub에서 main을 직접 읽어 폴더의 커밋이 main이거나 main의 조상이고 파일이 목록과 같을 때만 운영 링크를 옮긴다. 그 뒤 `release` 잡이 정식 태그와 Release를 만든다. 태그 메시지의 제목은 원장의 `tag_title`이다. 이어서 그 버전 이하의 pre-release를 지운다(`scripts/prune_prereleases.sh`, 2026-12-17). 태그는 남긴다.
- **데이터의 운영 배포와 되돌리기는 실행 단추 워크플로다**(ADR-072 §6, §7). 운영 데이터는 `viamedia.anglican.kr`과 `bible.anglican.kr`이 함께 쓰고, 호환 검사는 두 앱으로 한다(ADR-114 §4). `deploy-data-prod.yml`은 환경 `data-prod`의 승인을 받은 뒤 dev.anglican.kr의 데이터 빌드를 운영에 배포하고(`deploy-data.sh promote-build`, `promote-ci`), `rollback.yml`은 사이트 하나를 바로 전 빌드와 맞바꾼다(`rollback-ci`). 손으로 하는 서버 스크립트는 비상 경로다.
- **배포 CI는 연결 실패만 새 실행기에서 한 번 더 실행한다**(2026-12-03). 서버 저장소의 배포 스크립트가 서버나 GitHub의 응답을 받지 못해서만 멈추면 종료 코드 75로 끝나고, `deploy-dev.yml`, `deploy-prod.yml`, `deploy-data-prod.yml`의 `retry` 잡이 같은 단계를 새 실행기에서 실행한다. 되돌리기는 다시 실행하지 않는다. 내용이나 버전이 틀린 실패는 다시 실행하지 않는다. 데이터 저장소의 `build.yml`도 같다. 순서는 `docs/workflow.md` 「릴리스」에 있다.

### 배포 사본의 주석과 공백 (ADR-001)

- **배포하는 JS와 CSS에는 주석과 공백이 없다.** 서버 저장소의 `build-deploy.sh`가 zip을 만든 뒤, 앱 checkout의 `scripts/strip_deploy.mjs`로 배포 목록 안의 `*.js`와 `*.css` 사본을 만들어 zip 안의 파일을 바꾼다. 저장소의 파일은 그대로다. 그 스크립트가 없는 앱 커밋(이 변경 전의 커밋)은 그대로 넣는다. 그래서 어느 커밋의 빌드든 그 커밋의 규칙으로 다시 만들 수 있다. 서버 저장소의 처리(common-bible-server#21)를 이 앱 변경(#771)보다 먼저 머지한다.
- **스크립트와 도구 버전만 바꾼 변경은 빌드 식별자를 바꾸지 않는다**(ADR-052 §2, 사용자 결정 2026-12-02). `scripts/`, `package.json`, `package-lock.json`이 배포 목록 밖이기 때문이다. 빌드 커밋은 바꾸므로(terser와 acorn의 버전, 주석 제거 스크립트) 머지하면 CI가 dev에 배포하지만, 식별자가 같아 pre-release는 생기지 않는다(ADR-072 §2). 같은 식별자가 다른 파일을 가리키고, 운영에 혼자 내면 같은 버전의 업데이트 알림이 뜨므로 버전을 올리는 다음 릴리스와 함께 낸다. promote는 같은 커밋을 그 커밋의 고정 버전으로 다시 빌드하므로, 다시 빌드하는 곳의 도구 버전이 다르거나(버전 확인에서 멈춘다) 그사이 서버의 빌드 스크립트가 바뀌었을 때(파일이 달라 멈춘다)만 멈춘다.
  - JS는 terser(`compress`와 `mangle`을 끄고, 숫자와 따옴표 친 속성 이름의 표기를 그대로 두고, 한글은 UTF-8 그대로)가 파일마다 한 줄로 다시 쓴다. 일반 스크립트(`sw.js`, `pre-fetch.js`, `idb.js`, `audio-cache.js`, `manifest-sync.js`, `offline-save.js`, 검색 워커)와 모듈은 acorn이 일반 스크립트로 읽히는지로 가른다.
  - CSS는 `stripCss`가 주석을 지우고, 이어진 공백을 한 칸으로 줄이고, `{` `}` `;` `,` 옆의 공백만 지운다. 빈 값을 남기는 공백(`--x: ;`, `var(--x, )`)과 16진 이스케이프 뒤의 공백 하나는 그대로 둔다. 두 토큰 사이에 홀로 있던 주석은 `/**/`로 남긴다.
  - JS의 `/*! … */` 주석(제3자 저작물의 고지)은 남긴다(이슈 #1205, 2026-12-27).
  - `sw-version.js`, `index.html`, `privacy.html`, `js/licenses.html`, `js/types.d.ts`, `js/package.json`은 그대로 넣는다.
- **검사에 실패하면 파일 이름과 까닭을 적고 빌드가 멈춘다.** JS는 acorn으로 원본과 결과를 읽어 구문 트리가 같은지 본다. 위치, 리터럴의 원문 표기, 속성 이름의 표기(`"12.17"`과 `12.17`), `{a: a}`와 `{a}`, 태그 없는 템플릿의 원문은 견주지 않는다(값은 견준다). 원본이 모듈로도 읽히면 결과도 모듈로 읽혀야 하고, V8도 결과를 읽어야 한다(일반 스크립트는 `vm.Script`, 모듈은 `node --check --input-type=module`). CSS는 공백과 주석을 뺀 토큰이 같은 차례인지, 공백을 지운 자리마다 `{` `}` `;` `,`가 옆에 있었는지 본다.
- **도구의 버전은 `package.json`에 고정했다**(terser 5.51.4, acorn 8.19.0). 스크립트가 `node_modules`의 버전을 비교해 다르면 멈춘다. dev 빌드와 운영에 배포하기 전에 다시 만드는 빌드가 같은 파일을 만들어야 하기 때문이다(ADR-052 §4). CI의 `deploy-dev.yml`과 `deploy-prod.yml`은 빌드 잡에서 `npm ci --ignore-scripts`로 받는다. 손으로 `deploy.sh`를 실행할 때는 `APP_ROOT`에 받아 둔다(`docs/workflow.md` 「릴리스」).
- **크기**(2026-12-02, dev `7a835455`, gzip 수준 6). 시작할 때 읽는 JS 38개는 약 418KB에서 154KB로, CSS는 약 65KB에서 26KB로, 서비스 워커가 설치할 때 받는 JS와 CSS(`SHELL_FILES`)는 약 693KB에서 252KB로 준다. 묶음별 표는 원장 `docs/changes/2026-12-02-deploy-strip-comments.md`에 있다.
- 배포한 파일은 한 줄이라 브라우저 개발자 도구의 서식 보기로 읽는다. 이름은 바뀌지 않는다.
- `tests/unit/strip_deploy.test.js`가 까다로운 입력(정규식, 템플릿, 세미콜론 자동 삽입, CSS 결합자와 이스케이프)과 이 트리의 모든 배포 JS와 CSS를 CI에서 처리해 본다.

### 앱과 데이터를 따로 배포하기 (ADR-061)

- **`version.json`에 `data_formats`가 있다.** 이 앱이 읽을 수 있는 데이터 형식 번호의 목록이다(지금 `[1]`). 데이터 저장소의 `data-version.json`이 데이터의 형식 번호(`format`)를 적고, 배포 스크립트가 둘을 견준다(ADR-061 §2, §4). `release.py`는 버전만 바꾸고 이 칸은 그대로 둔다(`write_version_json`).
- **`books.json`과 `search-meta.json`은 운영에서 캐시의 사본을 먼저 내고 뒤에서 새로 받는다**(`sw.js`의 `handleShellDataRefresh`). 설치 때 셸 캐시에 미리 받는 것은 그대로이고, 뒤에서 받은 파일이 정상(2xx)일 때만 셸 캐시의 사본을 바꾼다. 데이터만 낸 배포 뒤 다음 실행부터 새 파일을 쓴다. dev 호스트는 다른 셸 파일처럼 네트워크 우선이다. 화면 없는 Chromium의 e2e는 서비스 워커를 막고 돌아 이 길을 지나지 않으므로 `sw.test.js`가 블록을 실행해 본다.
- **버전 줄의 데이터 커밋과 데이터 버전은 `/data/data-version.json`에서 읽는다**(`data-fetch.js`의 `fetchDataInfo`). 데이터 버전(`version`)은 그 데이터 커밋의 한국 시간 날짜(`YYYY.MM.DD`)이고, 데이터 빌드 번호(`build`)는 그 커밋이 한국 시간으로 그날 데이터 저장소 main의 몇 번째 커밋인지다. 둘 다 서버 저장소의 데이터 빌드가 적는다(`{"format": 1, "commit": "bd18d5e", "version": "2026.12.05", "build": 1}`, ADR-063 §2, ADR-070 §3). 그 파일이 없거나(전환 전 서버) JSON이 아니면(로컬 서버는 없는 파일에 `index.html`을 낸다) `version.json`의 `data_commit`을 쓴다. 서비스 워커는 이 파일을 dev와 운영 모두 매니페스트처럼 네트워크에서 먼저 받고, 오프라인에서만 사본을 낸다(`sw.js`의 `DATA_VERSION_PATH`, ADR-063 §3). 사본은 크기 목록처럼 `DATA_CACHE`에 둔다. 셸 캐시는 앱이 바뀔 때 지워져, 업데이트 직후 오프라인으로 열면 사본이 없기 때문이다. 전에는 운영에서 셸 캐시에 처음 받은 값이 다음 앱 릴리스까지 남았다.
- **앱은 시작할 때 서버 데이터의 형식을 확인한다**(ADR-063 §5). `loadVersion()`이 `data-version.json`의 `format`을 이 앱의 `version.json` `data_formats`와 견주고(`readsDataFormat`, 목록이 없으면 1만 읽는다), 읽지 못하면 `window.requireAppUpdate()`(`js/app.js`)를 부른다. 이 함수는 안내("새 버전으로 업데이트하는 중입니다. 잠시 기다려 주세요.", `#app-update-required`, 스낵바 모양)를 띄우고 live region에도 읽힌다. 기다리는 서비스 워커가 있으면 업데이트 알림 없이 바로 `SKIP_WAITING`을 보내 다시 열고, 없으면 `reg.update()`로 찾는다. 찾지 못하거나 받기에 실패하면(오프라인, 서버 오류, 설치 실패) 다시 연결되거나 앱 화면이 다시 보일 때 한 번 더 찾는다(`retryRequiredUpdateLater`). 서비스 워커 등록이 끝나기 전에 불리면 등록이 끝날 때 이어서 한다.
- **앱을 열어 둔 동안에도 데이터 변경을 확인한다**(2026-12-28, ADR-021 §2 「열어 둔 동안의 확인」). `app.js`의 `createDataChecker`(`DATA_CHECK` 블록)가 새 앱 버전을 찾을 때(`createUpdateChecker`) `syncManifests()`도 부른다. 마지막 비교에서 5분이 지나지 않았거나 오디오가 재생 중이거나 서버 데이터의 형식을 읽지 못하면(`readsServerData`) 비교하지 않는다. 장 중간에서 일시정지한 오디오가 있으면(`audioHeld`) 오디오 캐시만 그대로 둔다. 오프라인 저장이 실패해 멈춰 있으면(`failed`) 바뀐 파일이 없어도 이어서 받는다. 보고 있는 화면은 다시 그리지 않고, 메모리에 둔 책 목록, 검색 색인, 독서표, 오디오 목록은 앱을 다시 시작할 때 바뀐다. 설정의 「지금 확인」은 앱만 확인한다.
- **데이터만 낸 업데이트는 알리지 않는다**(ADR-063 §4). 앱을 열 때와 열어 둔 동안 `js/manifest-sync.js`가 매니페스트를 견주어 바뀐 파일을 지우고, 오프라인 저장이 켜져 있으면 그 뒤 `offlineSave.resume()`이 다시 받는다(ADR-045 §4). 운영에서 셸 캐시에 묶인 데이터 파일은 `books.json`과 `search-meta.json`(뒤에서 새로 받는다)뿐이고, `book_mappings.json`은 앱이 읽지 않는다(2026-11-29 확인).
- **데이터는 앱 빌드에 없다.** 서버 저장소의 `deploy-data.sh`가 데이터 저장소의 커밋을 `/var/www/data-<커밋 7자>`에 풀고 링크 `data-dev`, `data-prod`를 옮긴다. nginx가 `/data/` 아래의 JSON과 `/sitemap.xml`을 사이트의 데이터 링크에서, `/data/audio/`를 `/var/www/audio`에서 내준다. 앱이 부르는 주소는 그대로다.
- **데이터는 CI가 dev에 올리고, 사람이 승인하면 CI가 운영에 배포한다.** 데이터 저장소 `build.yml`이 빌드한 커밋을 앱 dev와 main으로 확인하고(`compat.yml`: 형식 번호, `tests/unit/*.data.test.js`, `sw.test.js`), 앱 dev로 통과하면 `deploy-data.sh dev-ci`로 올린다(데이터 CI 키는 2026-11-29 설치, 서버 저장소 README 「데이터 CI 키 설치」). 운영에는 이 저장소의 `deploy-data-prod.yml`이 승인을 받은 뒤 배포한다(ADR-072 §6). 순서는 CLAUDE.md 「데이터 수정과 릴리스」.
- **사이트맵은 데이터 배포가 만든다**(데이터 저장소 `scripts/build_sitemap.py`). 이 저장소에는 `sitemap.xml`이 없고, `sync-data.yml`의 자동 PR은 데이터 포인터만 올린다(제목 `data: 서브모듈 포인터 갱신`).

### 자동 업데이트 (ADR-067)

- **새 버전은 알리지 않고 화면이 가려질 때 바꾼다**(2026-12-03, 사용자 결정). 새 서비스 워커가 기다리는 상태가 되면 `js/app.js`의 `onWaiting`이 설정을 보고 갈래를 정한다. 켜져 있으면 업데이트 모달을 띄우지 않고, 앱 화면이 가려지고(`visibilitychange`) 하던 일이 없을 때 `SKIP_WAITING_IF_IDLE`을 보낸다. 바꾼 뒤에도 알리지 않는다.
  - 하던 일은 `updateBlocked`(`js/app.js`의 `AUTO_UPDATE` 블록)가 본다. 오디오가 재생 중일 때, 오버레이 컨트롤러로 연 창이 있을 때(`appOverlay.anyOverlayShown()`), 컨트롤러 밖의 창(북마크의 ⋯ 메뉴와 안내 팝오버, 설정의 ⓘ 설명, 노트 풍선)이 열려 있을 때, 고른 절이 있거나 북마크 선택 모드일 때, 북마크 가져오기의 파일 고르는 창이 열려 있을 때(`body.file-picker-open`), 검색칸에 찾지 않은 글이 있을 때 미룬다. 화면에 보이는 것만 본다(닫힌 설정 팝오버 안에 남은 ⓘ 설명은 보지 않는다). 중간에 멈춘 오디오는 자리가 기기에 저장되어 있어 미루지 않는다. 미뤘으면 다음에 가려질 때 다시 본다.
  - 기다리는 서비스 워커(`sw.js`의 `IDLE_SWITCH` 블록)는 열린 창(`privacy.html`과 `js/licenses.html`은 빼고)이 모두 가려져 있을 때만 다른 창에 `UPDATE_IDLE_QUERY`로 묻고, 모두 1초 안에 바꿔도 된다고 답해야 `skipWaiting()`을 호출한다. 보이는 창이 있거나 답하지 않으면 바꾸지 않는다. 물은 창에는 다시 묻지 않는다.
  - 화면을 다시 불러오기 직전에 탭 기억을 `sessionStorage`의 `bible-update-restore`에 적고, 다시 불러온 화면이 보던 주소와 스크롤 위치, 탭마다의 화면을 되살린다(ADR-031 §6, `docs/topics/routing.md`). 캘린더 목록은 맨 위 줄을 주소에 적어 그 줄로 돌아온다. 알림의 단추와 데이터 형식 때문에 하는 업데이트도 같다.
  - 업데이트로 다시 불러온 페이지는 사용자가 연 것이 아니다(`tabHistory.reopenedForUpdate()`, 2026-12-03, ADR-067 §1과 §4). 런치 스크린(로고)을 옅어지는 2초 없이 바로 없애고(`settings-ui.js`의 `dismissLaunchScreen`), 설치 안내의 방문으로 세지 않고 안내 창도 열지 않는다(`install.js`의 `maybeShowInstallNudge`). 성서 장을 다시 열 때는 이어읽기가 기억한 절을 지우지 않는다(`routing.js`, `tabHistory.restoresForUpdate()`). 가려진 페이지에서는 `requestAnimationFrame` 콜백이 실행되지 않고 스크롤 사건이 오지 않아, 런치 스크린이 사용자가 돌아온 뒤에야 사라지고 절이 다시 적히지 않기 때문이다. 첫 방문에 서비스 워커가 맡으며 다시 불러온 화면(빌드가 다를 때, 아래)은 보던 자리만 되살리고 이 셋은 전과 같다(`app.js`가 `saveForUpdate(true)`로 적는다).
  - **첫 방문에는 다시 불러오지 않는다**(2026-12-30, 사용자 결정, ADR-067 §4). 첫 서비스 워커가 페이지를 맡으면 `app.js`(`reloadOnControllerChange`)가 `GET_VERSION`으로 그 빌드를 묻고, `pre-fetch.js`가 페이지를 받기 시작할 때 읽어 둔 `/version.json`(`window.pageBuildPromise`)과 비교한다. 버전, 앱 커밋, 빌드 번호가 모두 같으면 그대로 둔다. 다르거나 1.5초 안에 알 수 없으면 전처럼 다시 불러온다.
    - 그대로 둘 때는 페이지가 이미 받은 주소를 `KEEP_LOADED`로 서비스 워커에 알린다. 서비스 워커(`sw.js`의 `KEEP_LOADED` 블록)는 데이터, 매니페스트, 글꼴 파일만 `fetch` 처리기와 같은 캐시에 둔다. 데이터는 서버에 바뀌었는지만 묻는다(`no-cache`, 바뀌지 않았으면 304). 오디오는 두지 않고, 다시 재생할 때 저장한다.
    - 페이지가 받은 주소는 브라우저의 요청 기록(Resource Timing)에서 읽는다. 기록은 기본 250개에서 멈추므로 `pre-fetch.js`가 첫 방문에 한도를 3000개로 늘린다. 검색 색인은 검색 워커가 받아 그 기록에 없으므로 `search.js`의 `searchDataUrls`가 따로 알려 준다. **새 웹 워커가 데이터를 받게 되면 그 주소도 여기에 더한다.**
    - `localStorage`가 남은 채 서비스 워커 없이 여는 때(「캐시 초기화」 뒤, 브라우저가 캐시를 지운 뒤)도 첫 방문과 같다.
    - 진단 정보의 시작 시간 줄은 첫 방문이면 서비스 워커가 나중에 맡았어도 「서비스 워커 없음」으로 적는다. 그 시간은 서비스 워커 없이 연 값이다.
  - 첫 화면을 그리는 중인 탭도 서비스 워커가 바뀌면 다시 불러온다(2026-12-07). `app.js`는 `controllerchange` 처리기를 모듈을 불러올 때 등록하고(`reloadOnControllerChange`), 나머지 업데이트 코드는 전처럼 첫 라우트가 끝난 뒤에 시작한다(`registerServiceWorker`). 그보다 앞서 앞의 모듈을 받는 동안 바뀐 것은 페이지의 첫 스크립트 `pre-fetch.js`가 적어 두고(`swSwitchedBeforeApp`), `app.js`가 실행되면 바로 다시 불러온다. 서비스 워커가 없던 화면을 첫 서비스 워커가 맡은 것이면 위의 첫 방문처럼 빌드를 비교한다(2026-12-30). `navigator.serviceWorker`를 읽으면 예외가 나는 문서(샌드박스 문서)에서는 두 곳과 서비스 워커 등록(`registerServiceWorker`) 모두 아무것도 하지 않아, 첫 화면과 그 뒤의 시작 작업을 막지 않는다. 다시 불러오기를 요청한 페이지는 다시 불러온 페이지가 들어설 때까지 아무것도 더 시작하지 않는다(`reloadingForSwitch`). 그리던 첫 화면의 방문을 보내지 않고(`tabHistory.takeUpdateReopen`, 다시 불러온 페이지가 보낸다), 첫 라우트 뒤의 일(서비스 워커 등록, 설치 안내의 방문 세기, 인앱브라우저에서 넘기기)도 하지 않는다. 다 그린 화면의 방문을 보내려고 브라우저가 한가해지기를 기다리던 중이면 다시 불러오기 직전에 바로 보낸다(`routing.js`의 `flushPageViews`). 다시 불러온 페이지는 그 화면의 방문을 보낸 것으로 본다. 저장소가 막혔거나 가득 차 기억을 적지 못했으면 다시 불러온 페이지가 보내므로 바로 보내지 않는다(`saveForUpdate`가 적었는지 돌려준다). 그 밖에 남은 경우는 아래 known-issues §113에 있다. 그전에는 처리기도 첫 라우트 뒤에 등록해, 그사이 다른 탭에서 알림의 단추나 데이터 형식 때문의 업데이트로 바꾸면 이 탭은 옛 앱 그대로 새 서비스 워커 아래에 남았다. 그 뒤에 여는 화면(캘린더, 전례독서)의 모듈을 새 빌드에서 받아 두 버전이 섞였고, 버전 줄과 데이터 형식 확인은 새 `version.json`을 읽었다. 첫 화면을 그리기 전에 다시 불러온 화면은 사용자가 방금 연 화면이라 처음 여는 것처럼 연다(`saveForUpdate`가 업데이트가 아니라고 적는다). 업데이트로 다시 연 화면이 그 전에 또 바뀌면 그 화면의 되살리기와 방문 기록 건너뛰기를 잇는다. 자동 업데이트는 그대로다. 첫 화면을 그리는 중인 탭은 `UPDATE_IDLE_QUERY`에 답하지 않아(그 처리기는 첫 라우트 뒤에 등록한다) 바꾸지 않는다.
- **설정 「시스템」의 「자동 업데이트」 스위치**(ADR-067 §3). 「백업 & 동기화」와 「캐시」 사이에 있고 기본값은 켬이다. 2026-12-26부터 다른 설정처럼 동기화한다(ADR-112, `localStorage`의 `bible-auto-update`, 끔이면 `0`). 끄면 업데이트 모달(아래 「업데이트 모달」)이 뜬다. 스위치 아래의 「업데이트 지금 확인」 줄은 켜도 꺼도 보이고, 켠 채 직접 확인해 찾은 새 버전은 같은 모달로 알린다(사용자 결정 2026-12-05, `app.js`의 `updateNoticeAsked`. 설치 중이면 설치가 끝날 때 띄우고, 스위치를 다시 켜거나 화면을 다시 불러오면 거둔다). 그 모달의 단추를 누르지 않아도 앱 화면이 가려지면 바꾼다. 앱을 처음 열어 동작 중인 서비스 워커가 아직 없으면, 설치 중인 첫 서비스 워커는 새 버전으로 세지 않아 「지금 확인」이 「최신 버전」을 보이고(`noticeFound`), 스위치를 끈 기기에서도 설치가 끝날 때 모달을 띄우지 않는다(`onWaiting`, 2026-12-05). 그전에는 캐시를 비운 뒤 첫 방문에서 업데이트 알림이 떴다가 곧 화면이 다시 불러와졌다. 모달이 떠 있을 때 켜면 모달을 닫고, 새 버전이 기다리는 동안 끄면 모달을 띄운다(큰 화면의 설정 팝오버는 닫힌 뒤에)(`window.applyAutoUpdateSetting`).
- **업데이트 모달은 자동 업데이트를 끈 기기와 「지금 확인」에만 뜬다.** 서버 데이터를 읽지 못하는 앱의 업데이트(ADR-063 §5)는 설정과 상관없이 바로 바꾼다.
- **확인한 범위**(2026-12-03). 화면 없는 Chromium에서 실제 서비스 워커로 업데이트를 확인했다. 화면이 가려진 상태는 이 브라우저가 만들지 못해, 페이지의 `document.visibilityState`와 서비스 워커가 보는 창의 `visibilityState`를 스크립트로 바꿔 흉내 냈다. 실제 아이폰에서 화면이 가려질 때의 동작도 확인했다(사용자 확인 2026-12-07, 원장 `docs/changes/2026-12-03-auto-update.md`).

### 업데이트 모달 (ADR-075)

- **모달**(2026-12-11). `index.html`의 `#update-modal`을 `app.js`가 오버레이 컨트롤러로 연다(`openUpdateDialog`). 제목 「새 버전 X.Y.Z」(표기와 링크는 전의 토스트와 같은 `versionLabel`, `releaseUrl`), 노트 칸(`#update-modal-notes`. 엷고 가는 회색 선의 둥근 상자이고, 이 칸만 스크롤하며 가는 스크롤 바를 보인다. iOS Safari는 스크롤 바를 꾸미지 못해 스크롤하는 동안 시스템의 것이 보인다. 사용자 요청 2026-12-11), 링크 「GitHub에서 보기」, 단추 「나중에」와 「업데이트」가 있다. 모달의 높이는 화면 높이의 70%까지다(`max(70dvh, 22rem)`, known-issues §94의 상한 안. 사용자 요청 2026-12-11). 세로로 든 휴대폰에서 뒤 화면이 위아래로 보이고, 가로로 든 휴대폰에서는 화면 안까지 써서 노트를 읽을 자리를 남긴다. 열면 제목에 포커스를 둔다(`tabindex="-1"`, 테두리 없음). 노트 칸에 포커스를 두면 노트 전체에 포커스 테두리가 생겨 없앴다(사용자 교정 2026-12-11). 키보드로는 Tab 한 번에 노트 칸으로 가고, 그때는 바깥선 대신 상자의 선이 진해진다. Esc 키는 `app.js`의 키 처리가 가장 먼저 모달을 닫고(`closeUpdateDialog`), 노트 칸 안에서는 스페이스 키가 오디오를 재생하거나 멈추지 않는다.
- **뜨는 때**. `onWaiting`이 자동 업데이트를 끈 기기와 「지금 확인」(`updateNoticeAsked`)에서 `showUpdateDialog`를 부른다. 워커에 버전을 물은 뒤(1.5초까지) 뒤를 막는 창이 모두 닫힌 뒤에 연다(`appOverlay.whenNoOverlayOpen`). 직접 확인한 것이면 먼저 설정 팝오버를 닫으므로 바로 열리고, 설치가 끝나기를 기다리는 동안 사용자가 다른 창을 열었으면 그 창이 닫힌 뒤에 열린다. 모달이 열린 동안 더 새 워커가 기다리게 되면 그 자리에서 그 버전으로 바꾸고(제목, 링크, 노트), 「업데이트」는 그때 기다리는 워커(`swRegistration.waiting`)에 보낸다. 호출마다 번호(`updateDialogTicket`)를 매겨 마지막 호출만 열고, 스위치를 켜면 번호를 올려 창이 닫히기를 기다리던 모달도 버린다. 모달을 닫으면(어느 단추든) 직접 확인한 요청을 거둔다.
- **자동 업데이트를 막지 않는다**. `idleForUpdate`는 열린 창을 셀 때 업데이트 모달을 뺀다(`overlay.js`의 `anyOverlayShown({ exceptPanel })`).
- **노트를 받는다**. 열 때마다 `js/app/release-notes.js`를 `import()`로 불러 GitHub API에서 받는다(`fetchReleaseNotes`. 쿠키와 리퍼러 없이, 모두 합해 8초). dev 호스트는 `X.Y.Z.N` 다음 `X.Y.Z`, 그 밖은 `X.Y.Z` 다음 `X.Y.Z.N`을 읽는다(`releaseNotesTags`). 받는 동안은 「릴리스 노트를 불러오는 중입니다.」(`aria-busy`), 받지 못하면 「릴리스 노트를 불러오지 못했습니다.」다. 열 때와 닫을 때 올리는 번호(`updateNotesSeq`)로 늦게 온 노트를 버린다. 서비스 워커는 `api.github.com`을 가로채지 않고, CSP `connect-src`에 `https://api.github.com`이 있다.
- **노트를 그린다**. `parseReleaseNotes`가 문단(줄은 띄어 잇는다), `#` 제목, `-`, `*`, `+` 목록과 들여쓴 하위 목록, 굵게, 코드, `[글](주소)`와 맨 주소를 읽고, 「**전체 변경 내역**:」과 「**Full Changelog**:」로 시작하는 줄은 뺀다. `renderReleaseNotes`는 `createElement`와 `createTextNode`로만 그린다(제목은 `h3`). `https://`로 시작하는 주소만 링크가 되고 새 창으로 연다(빗금 없는 `https:example.org`는 이 사이트의 주소로 풀려 링크로 만들지 않는다).
- **새 버전을 찾는 때**(ADR-075 §5). `createUpdateChecker`(`app.js`의 `UPDATE_CHECK` 블록)가 앱 화면이 다시 보이면(`visibilitychange`) 바로, 화면을 보는 동안에는 마지막으로 찾은 때에서 10분마다 `reg.update()`를 부른다. 다시 온라인이 되면 바로 찾는다. 가려져 있으면 찾지 않고 타이머도 두지 않으며, 오프라인이면 찾지 않고 타이머만 둔다.
- **확인한 범위**(2026-12-11). 화면 없는 Chromium에서 가짜 서비스 워커 등록과 가로챈 GitHub 응답으로 e2e를 돌렸다(`test_update_dialog.py`, `test_auto_update.py`). 실제 GitHub API에서 노트를 받는 것과 실제 기기의 모양은 dev.anglican.kr에서 확인한다.

## 결정

- ADR-114 「3.0은 viamedia.anglican.kr에서 열고, 브랜치의 이름을 바꿔 main이 그곳에 배포한다」(ADR-089 §1, §4, §5를 대체)
- ADR-075 "업데이트 알림은 GitHub 릴리스 노트를 보이는 모달이고, 앱으로 돌아오면 새 버전을 바로 찾는다"(ADR-067 §3의 알림 모양과 §5의 찾는 때를 대체)
- ADR-067 "새 버전은 앱 화면이 가려질 때 알리지 않고 적용한다"
- ADR-112 「북마크 정렬, 자동 업데이트, 해 질 때 저녁기도를 동기화한다」: ADR-067 §3의 「기기마다 따로」를 대체한다
- ADR-072 "머지가 배포를 시작하고, 태그와 Release는 배포한 뒤 워크플로가 만든다"(ADR-052 §2의 폴더 이름과 §4, ADR-064 §1, §2, §4, ADR-061 §5의 4를 대체). 설계와 구현 계획은 `docs/archive/design/deploy-from-merge.md`와 `docs/archive/design/deploy-from-merge-plan.md`
- ADR-064 "정식 Release를 만들면 CI가 운영에 배포한다"(§3의 확인과 연결 실패의 처리가 남았다)
- ADR-070 "빌드를 해시 대신 번호로 적는다"(앱 `2.3.12.3`, 데이터 `2026.12.05.1`. ADR-052 §1, §4와 ADR-063 §1, §2의 해시를 대체)
- ADR-063 "버전 줄에 앱과 데이터의 빌드를 보이고, 앱이 데이터 형식을 확인한다"
- ADR-061 "앱과 데이터를 따로 배포하고, 데이터 형식 번호로 둘을 맞춘다"
- ADR-052 "배포한 빌드에 앱과 데이터의 커밋을 적고, 운영에 내기 전에 pre-release를 만든다"
- ADR-021 「PWA 버전 식별자를 콘텐츠 해시 매니페스트로」
- ADR-001 「SPA 아키텍처 선택」(오프라인 우선, 배포 사본의 주석과 공백)
- ADR-045 「오프라인 저장은 성서 본문과 교회력 자료를 한 스위치로 저장한다」
- 캐시 전략은 `architecture.md` §4.6, 빌드와 배포는 `architecture.md` §8에 있다. 릴리스 전 CSP 점검은 `tools/csp/README.md`.

## 함정

### pitfalls §7 — PWA 캐시 무효화는 셸 버전 올리기와 콘텐츠 매니페스트 두 가지다

앱은 오프라인에서도 열리도록 화면 코드와 본문을 기기에 저장해 둔다(캐시). 새 버전을 내면 사용자 기기에 저장된 옛 파일을 버리고 새 파일을 받게 해야 한다. 이것을 캐시 무효화라고 한다. ADR-021 이후 캐시 무효화는 두 길로 나뉜다.

- **셸**은 앱의 화면을 그리는 파일(JS, CSS, HTML, 아이콘)과 책 목록 같은 작은 데이터 파일이다. 버전을 올리면(셸 bump) 셸 캐시의 이름이 바뀌고, 셸 파일을 모두 새로 받는다.
- **본문, 검색 색인, 오디오**는 파일이 많고 크다. 그래서 파일마다 내용으로 만든 지문(해시)을 적은 목록(콘텐츠 해시 매니페스트)을 두고, 앱이 시작할 때와 열어 둔 동안 새 목록을 지난번 목록과 견줘, 지문이 바뀐 파일만 버린다. 버린 파일은 처음 쓸 때 다시 받는다.

| 변경 대상 | 무효화 방식 | 호출/자동화 |
|-----------|------------|-------------|
| 셸 (JS/CSS/HTML/icons + `books.json`·`search-meta.json`) | `SHELL_CACHE` 이름 bump (= `"shell-" + APP_VERSION`). 바뀐 파일만 받고 나머지는 옛 셸 캐시에서 옮긴다(ADR-021 §5). `books.json`과 `search-meta.json`은 운영에서 뒤에서 새로 받아 사본을 바꾼다(ADR-061 §6). 매니페스트 2종은 셸이 아니라 네트워크 우선이고 사본은 `MANIFEST_CACHE`에 둔다 | `release.py patch`가 `version.json`과 `sw-version.js`를 한 줄씩 갱신. 배포 빌드에서는 앱 커밋이 바뀌어도 이름이 바뀐다(ADR-052 §1) |
| 본문 (`/data/bible/*`) 또는 검색 인덱스 (`search-{ot,nt,dc,lit}.json`) | 항목마다 처음 쓸 때 무효화 (콘텐츠 해시 매니페스트 비교) | `common-bible-data` CI가 `bible-manifest.json`을 자동으로 갱신하고, 앱이 시작할 때와 열어 둔 동안 `js/manifest-sync.js`가 처리 |
| 오디오 mp3 | 항목마다 처음 쓸 때 무효화 | 위와 같다 (`audio-manifest-v2.json`) |

DATA_CACHE와 AUDIO_CACHE의 이름은 더 이상 올리지 않는다(`"data"`, `"audio"`로 고정). `--bump-data`와 `--bump-audio` 플래그는 없앴다.

**사례:**
- 옛 작업 기록(worklog)의 2026-04-30 항목(`git show 243bf83^:docs/worklog.md`): 개인정보 처리방침 페이지(`privacy.html`)를 더할 때 세 가지를 한 번에 해야 했다. 설치 때 미리 받을 파일 목록(`SHELL_FILES`)에 넣었다. 이 앱은 모든 페이지 주소에 앱 화면(`index.html`)을 내주는데, 이 페이지는 따로 열리도록 예외를 두었다(navigation 예외 처리). 그리고 버전을 올렸다(셸 bump). 셸 쪽은 매니페스트를 도입한 뒤에도 같다.

**SW 변경 체크리스트:** 서비스 워커(`sw.js`)를 고칠 때 빠뜨리기 쉬운 것들이다.

```
□ 새 파일을 SHELL_FILES 에 추가했는가
□ navigation 요청 처리에서 예외가 필요한 페이지인가 (standalonePages 등)
□ 어느 캐시(shell/data/audio/manifests)에 속하는지 sw.js cacheNameFor 라우팅이 맞는가
□ 셸 캐시에 넣는 새 길을 만들었으면 putShell(내용 해시 머리글)을 거치는가
□ 새 캐시 이름을 만들었으면 KNOWN_CACHES에 넣었는가(빠지면 activate가 지운다)
□ 셸 영역 변경이면 release.py 로 version.json + sw-version.js bump 했는가
□ 본문/오디오 콘텐츠 변경이면 데이터 저장소 CI가 매니페스트를 자동 갱신했는가 (manual gen_manifests.py 실행으로 미리 확인 가능)
```

`scripts/release.py`는 셸만 다룬다. 콘텐츠 매니페스트는 데이터 저장소의 `scripts/gen_manifests.py`가 맡는다.

## 남은 일

- **머지로 시작하는 배포에서 아직 실행해 보지 못한 것**(ADR-072). 전환은 2026-12-06에 마쳤다(원장 `docs/changes/2026-12-06-deploy-from-merge.md`, `docs/changes/2026-12-06-deploy-first-run.md`). 빌드를 바꾸는 머지의 dev 배포, 문서만 바꾼 머지가 배포하지 않는 것, dev 되돌리기 두 번은 확인했다. 데이터 운영 배포(`deploy-data-prod.yml`)도 2026-12-07에 처음 실행해 확인했다(원장 `docs/changes/2026-12-07-data-prod-first-run.md`). 같은 날 첫 릴리스 2.3.14에서 워크플로가 태그와 pre-release를 만드는 것과 운영 배포(환경 `prod`의 승인 요청, 승인 뒤의 배포와 검증, 정식 태그와 Release)를 확인했다(원장 `docs/changes/2026-12-07-first-release-record.md`). 다음은 처음 실행될 때 본다.
  - 운영 되돌리기(`rollback.yml`의 `app-prod`, `data-prod`)와 데이터 저장소의 dev 데이터 되돌리기(`rollback-dev.yml`).
  - 운영 배포 뒤의 pre-release 정리(`release` 잡의 「pre-release 정리」 단계, 2026-12-17). 다음 릴리스에서 처음 실행된다. 그 전의 pre-release 16개는 같은 날 손으로 지웠다.
  - 동시 실행 묶음 안에서 승인을 기다리는 잡의 동작과, 다시 실행(Re-run)할 때의 아티팩트.
  - 클라우드 세션에서 릴리스 한 번을 처음부터 끝까지 하는 것. 클라우드 세션이 PR 머지, main 앞당기기, 실행 단추 워크플로의 실행을 할 수 있고 환경의 승인은 누를 수 없는 것은 시험용 저장소에서 확인했다(2026-12-07, ADR-072 §4).
- **배포 CI에서 나중에 고칠 것**(머지로 시작하는 배포, ADR-072).
  - 릴리스 노트: `release_notes.py`는 「릴리스 노트 초안」 절 안의 `## ` 제목(코드 블록 안이어도)에서 절을 끝내고, 줄 끝의 공백을 지운다. 지금 원장은 `###`만 써서 문제가 없다(`docs/changes/README.md`).
  - `publish_release.sh`의 시험(`publish_release.test.js`): 태그 객체를 읽을 때의 404를 시험하지 않고, pre-release의 `make_latest`가 `"false"`인지가 아니라 `"true"`가 아닌지만 본다.
  - 릴리스 PR에서 노트 확인: `version.json`의 버전을 바꾼 PR에서 `release_notes.py <그 버전>`이 성공하는지 보면, 원장이 빠진 것을 main을 앞당기기 전에 안다. 지금은 운영 배포의 빌드 잡에서야 안다.
  - 노트를 npm을 실행하지 않는 잡에서 만든다. 지금은 빌드 잡(npm 도구를 실행한다)이 만들어, Release 본문은 그 잡만큼만 믿을 수 있다.
- **업데이트 알림의 단추가 옛 서비스 워커에 보낸다**(코드 리뷰 2026-12-05, 전부터 있던 동작이라 넘겼다). 업데이트 알림이 떠 있는 동안 더 새 버전이 설치되면, 알림의 「업데이트」 단추가 이미 버려진 서비스 워커에 보내 화면이 바뀌지 않는다. 단추를 누를 때 기다리는 서비스 워커를 다시 읽으면 된다.
- **64자리 매니페스트를 언제 없앨지**(ADR-021 §2). 데이터 빌드는 옛 앱을 위해 `bible-manifest.json`과 `audio-manifest.json`을 계속 낸다(두 파일 약 281KB, gzip 약 122KB, 서버의 데이터 빌드마다). 옛 앱이 남아 있을 만하지 않을 때 따로 정한다. 없앨 때는 데이터 저장소의 생성기, 서버의 배포 목록과 배포 확인에서 함께 빼고, 앱은 옛 스냅샷 키(`bible`, `audio`)를 읽는 처리를 빼고 기기에 남은 그 스냅샷을 지울 수 있다(ADR-021 §2).
- **앱 릴리스 노트의 「본문 데이터」**. 데이터 배포에는 Release가 없고, 데이터만 낸 것은 사용자에게 알리지 않는다(ADR-063 §4). 그런데 앱 릴리스 노트의 「본문 데이터」(`changelog.py`)는 앞 정식 태그 이후 데이터 포인터가 옮겨 간 범위라, 그 사이 따로 운영에 나간 데이터 수정도 함께 적힌다. 이 절을 앱 릴리스 노트에 계속 둘지는 정하지 않았다.

### known-issues §99 — 배포 사본에 브라우저가 읽지 않는 `js/types.d.ts`와 `js/package.json`이 들어간다 (2026-12-02)

- 서버 저장소의 배포 목록은 `js/` 폴더를 통째로 넣는다. 그래서 타입 검사에만 쓰는 두 파일이 서버에 올라간다. `js/types.d.ts`(약 89KB)는 JSDoc 타입의 선언이고, `js/package.json`은 타입 검사가 `js/`를 ES 모듈로 읽게 하는 설정이다(ADR-012 「컴파일러 옵션」). 앱은 두 파일을 부르지 않고, 서비스 워커의 셸 파일 목록(`SHELL_FILES`)에도 없다. 사용자가 받는 것은 아니고, 주소를 알면 열 수 있을 뿐이다(2026-12-02, PR #771 작업에서 찾았다).
- **고치는 법**: 서버 저장소의 배포 목록에서 두 파일을 뺀다. 서버 저장소의 일이라 이 저장소에서는 고치지 않는다.

### known-issues §100 — 「오프라인 저장」을 끄면 데이터 버전 파일과 크기 목록의 오프라인 사본도 지워진다 (2026-12-02)

- 서비스 워커는 `/data/data-version.json`(데이터 빌드의 형식 번호, 커밋, 데이터 버전, 데이터 빌드 번호)과 `/data/bible-sizes.json`(오프라인 저장의 크기 목록)을 네트워크에서 먼저 받고, 사본을 DATA_CACHE에 둔다(`sw.js`의 `handleManifest`). 설정의 「오프라인 저장」을 끄면 DATA_CACHE를 통째로 지우므로(ADR-045 §6) 이 사본도 지워진다.
- **그 자리에 둔 까닭**: 데이터 버전 파일은 앱이 바뀌어도 남는 캐시에 두려 했다(ADR-063 §3). 크기 목록은 셸에 미리 받으면 이 기능을 쓰지 않는 기기도 받고, 셸 캐시에 두면 앱을 업데이트할 때 지워져 오프라인에서 크기를 보이지 못해서다(ADR-045 §8, `sw.js`의 주석). 그때 앱 업데이트에도 남는 캐시는 DATA_CACHE뿐이었다. `sw.js`의 주석은 크기 목록이 스위치를 끄면 함께 지워진다고 적어 두었다.
- **지금 생긴 다른 자리**: 「업데이트 때 바뀐 셸 파일만 받기」(#774)가 매니페스트 2종의 사본을 따로 둔 캐시(`MANIFEST_CACHE`)에 둔다. 이 캐시는 앱 업데이트와 「오프라인 저장」 끄기에 지워지지 않는다. 두 파일을 그 캐시로 옮길 수 있다.
- **옮기면 달라지는 것**: 스위치를 끈 기기가 오프라인으로 앱을 열 때다. 지금은 데이터 버전 파일을 받지 못해 버전 줄(프로필 메뉴의 맨 아래)에 데이터 줄이 빠지고, 형식 확인은 「파일이 없다」로 보고 그대로 연다(ADR-063 §5). 크기 목록이 없으면 오프라인에서 스위치 아래에 크기를 보이지 못한다. 둘 다 온라인이 되면 다시 받는다. 「캐시 초기화」는 모든 캐시를 지우므로 어느 쪽이든 같다.
- **정할 것**: 옮길지 정하지 않았다. 영향은 스위치를 끈 뒤의 오프라인 실행에 그쳐 크지 않다. 옮기면 `sw.js`의 주석과 ADR-045 §8, ADR-063 §3의 「데이터 캐시」를 함께 고친다.

### known-issues §113 — 서비스 워커가 바뀔 때 다시 불러오기를 놓치거나 처음 방문으로 적는 남은 경우 (2026-12-07)

PR #856이 첫 화면을 그리는 중인 탭도 다시 불러오게 했다. 코드 리뷰(2026-12-07)가 전부터 있던 경우 둘을 더 찾았다. 둘 다 같은 브라우저에 앱을 둘 이상 열어 두고 한 탭에서 업데이트할 때만 생긴다.

- **HTML의 머리를 읽는 동안 바뀌면 놓친다.** 바뀌는 것을 가장 먼저 듣는 곳은 `<head>`의 첫 스크립트 `pre-fetch.js`다. 그보다 앞서 문서를 받고 머리를 읽는 동안 바뀌면 이 탭은 옛 앱 그대로 남는다. 아주 짧은 사이이고, 사건이 지난 뒤에는 바뀌었는지 알아낼 방법을 찾지 못했다.
- **강력 새로 고침한 탭은 처음 방문으로 적힌다.** 강력 새로 고침(데스크톱의 Shift+새로 고침)으로 연 페이지는 서비스 워커가 맡지 않는다. 다른 탭의 업데이트로 새 서비스 워커가 이 페이지를 맡으면(`clients.claim()`) 앱은 첫 방문으로 본다(`app.js`의 `controlled`). 빌드가 다르면 다시 불러오고(같으면 그대로 둔다, 2026-12-30), 다시 연 화면에서 런치 스크린이 옅어지며 사라지고 설치 안내의 방문으로 한 번 더 센다. 보던 자리는 되살린다.
- **고치는 법**: 둘째는 서비스 워커가 이미 등록되어 있는지(`navigator.serviceWorker.getRegistration()`)도 보면 가릴 수 있다. 다만 그 물음은 비동기라 처리기가 다시 불러오기 직전에 바로 쓸 수 없다. 영향이 작아 고치지 않았다.

### known-issues §114 — IndexedDB 연결을 닫지 않거나 다른 탭의 버전 올리기를 다루지 않는다 (2026-12-07)

> **해소됨 (2026-12-07).** 공용 모듈 `js/idb.js`를 만들고 세 모듈을 옮겼다(「지금 동작」). 매니페스트 모듈도 작업이 끝나면 연결을 닫고, 세 모듈 모두 다른 곳에서 버전을 올리면 연결을 닫는다. 앞선 버전의 매니페스트 모듈은 연결을 닫지 않는다. 그 버전을 연 탭이 남아 있으면, 매니페스트 사본 DB(`bible-manifest-sync`)의 버전을 올리는 배포는 그 탭이 닫힐 때까지 새 버전을 열지 못한다. 다른 두 DB는 앞선 버전도 작업마다 닫으므로 잠깐만 기다린다. 이때 공용 모듈은 10초를 기다린 뒤 포기하고, 같은 곳의 다음 요청은 바로 실패한다(「지금 동작」). 매니페스트 동기화(`syncManifests`)는 사본을 읽지 못해 그번에는 캐시를 지우지 않고 새 사본도 저장하지 못한다. 그 탭이 닫힌 뒤의 동기화가 옛 사본과 비교해 지운다. 그 뒤에 시작하는 「오프라인 저장」의 이어 받기(`app.js`)는 10초 늦어진다. 아래는 그때의 기록이다.

로드맵 「저장소 조사」(2026-12-07)에서 찾았다. 지금은 사용자가 겪는 일이 없고, DB 버전을 올릴 때 드러난다.

- 기기의 IndexedDB를 쓰는 모듈이 셋이고, 셋 다 DB를 여는 코드를 따로 가진다. 매니페스트 사본(`manifest-sync.js`, DB `bible-manifest-sync`), 오디오 캐시의 정리 기록(`audio-cache.js`, `bible-audio-cache`, `topics/audio.md`), 동기화의 로그인 정보(`js/sync/refresh-store.js`, `bible-drive-sync`, `topics/sync.md`)다.
- 매니페스트 모듈은 사본을 읽고 쓸 때마다 연결을 새로 열고 닫지 않는다(`_getSnapshot`, `_putSnapshot`). 다른 두 모듈은 쓸 때마다 닫는다.
- 세 모듈 모두 다른 탭이나 서비스 워커가 DB 버전을 올릴 때(`onversionchange`, `onblocked`)를 다루지 않는다. 버전을 올리는 요청은 열린 연결이 모두 닫힐 때까지 기다리므로, 닫지 않은 연결이 남은 탭이 있으면 그 탭을 닫을 때까지 새 버전을 열지 못한다. 지금은 셋 다 버전 1이라 생기지 않는다.
- **고치는 법**: 로드맵 「저장소 조사」의 「노트를 시작할 때의 차례」 2번이다. 공용 모듈 하나가 DB 열기, 버전 올리기, 다른 탭이 버전을 올리면 연결 닫기를 맡고, 세 모듈이 그것을 쓴다. 매니페스트 모듈도 쓰고 나서 닫는다. 노트 저장소는 처음부터 이 모듈을 쓴다.

### known-issues §133 — 데이터 변경을 확인할 때 다른 탭이 재생 중인 mp3의 캐시를 지울 수 있다 (2026-12-30)

- 앱을 열어 둔 동안의 확인(ADR-021 §2)은 같은 탭의 오디오만 본다(`app.js`의 `audioHeld`). 앱을 두 탭에 열고 한 탭에서 듣는 동안 다른 탭이 확인하면, 바뀐 mp3를 재생 중이어도 캐시에서 지운다. 플레이어가 나머지를 새 파일에서 읽을 수 있다. 한 탭에서 듣는 동안 다른 탭에서 앱을 새로 열어도 같다(이것은 전부터 있던 동작이다).
- 헤드리스 Chromium에서 재생 중인 탭의 mp3가 캐시에서 없어지는 것을 확인했다(2026-12-30, PR #1349 코드 리뷰). 소리가 어긋나는 것까지는 확인하지 않았다. 녹음을 고친 배포와 두 탭이 겹칠 때만 생긴다.
- **고치는 법**: 탭끼리 재생 상태를 알려야 한다. 예를 들어 재생하는 탭이 Web Locks API로 잠금을 얻고, 확인하는 탭은 그 잠금이 있으면 오디오를 미룬다.

### known-issues §134 — 재생하지 않은 채 열어 둔 장은 처음 재생할 때 옛 녹음에서 새 녹음으로 바뀔 수 있다 (2026-12-30)

- 장을 열면 플레이어가 mp3의 앞부분을 미리 읽어 둔다(`preload="metadata"`). 그 뒤 매니페스트를 비교해 바뀐 mp3의 캐시를 지우면, 재생할 때 앞부분은 옛 녹음이고 나머지는 새 녹음이다. 오류는 나지 않는다. 미루는 것은 재생 중이거나 장 중간에서 일시정지한 오디오뿐이라(ADR-021 §2) 이 경우는 미루지 않는다.
- 앱을 새로 열 때도 전부터 있던 문제이고, 앱을 열어 둔 동안의 확인(PR #1349)으로 그동안에도 생긴다. 녹음을 고쳐 배포했을 때만 일어난다.
- 서비스 워커를 켠 헤드리스 Chromium에서 5분짜리 시험 음원으로 확인했다(2026-12-30). 옛 녹음과 새 녹음이 2분 24초에서 2분 56초 사이에 바뀌었다. 바뀌는 지점은 브라우저가 미리 읽은 길이에 따라 다르고, 실제 아이폰에서는 확인하지 않았다.
- **고치는 법**: 플레이어에 든 장의 mp3를 지웠고 아직 재생하지 않았으면 플레이어의 `src`를 다시 넣어 새 파일로 시작한다. 재생하지 않은 오디오까지 미루는 방법은 맞지 않는다. 늘 장 화면에서 앱을 여는 사용자는 오디오 비교가 계속 밀린다. 별도 PR로 고친다(사용자 결정 2026-12-30).
