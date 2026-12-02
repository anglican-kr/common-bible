# 서비스 워커, 캐시, 릴리스

소유 코드: `js/manifest-sync.js`, `js/offline-save.js`

서비스 워커(`sw.js`)의 셸 캐시, 콘텐츠 해시 매니페스트로 하는 캐시 무효화, 설정의 「오프라인 저장」, 버전과 릴리스 절차(`scripts/release.py`)를 다룬다. 배포는 `common-bible-server` 저장소가 맡는다.

## 지금 동작

- **PWA 버전과 캐시 무효화를 다시 설계했다** (2026-05-13, ADR-021).
  - SHELL_CACHE의 이름은 `sw-version.js`의 `APP_VERSION`에서 만든다. `sw.js`가 `sw-version.js`를 importScripts로 가져온다.
  - 배포 빌드의 `sw-version.js`는 `APP_VERSION`이 빌드 식별자(`X.Y.Z-<앱 커밋>`)다(서버 저장소 `build-deploy.sh`, ADR-052 §1, 사용자 결정 2026-11-28). 그래서 같은 버전에 앱 수정을 더한 pre-release도 dev.anglican.kr의 기기가 업데이트로 알아보고 셸 캐시를 바꾼다. 데이터만 낸 배포는 앱 커밋이 그대로라 업데이트로 보지 않는다.
  - DATA_CACHE와 AUDIO_CACHE는 콘텐츠 해시 매니페스트(`bible-manifest.json`, `audio-manifest.json`)를 견줘, 바뀐 항목만 처음 쓸 때 무효화한다.
  - 데이터 저장소의 main에 변경이 머지되면, 그 저장소의 CI가 파이프라인과 매니페스트를 자동으로 빌드해 커밋한다. release.py는 git 커밋까지 자동으로 한다(M8 해소).
  - Phase 3(데이터 변경을 앱 저장소에 자동으로 반영하는 webhook, `sync-data.yml`)까지 끝났다. 남은 것은 Phase 4, 곧 dev 배포 뒤 DevTools로 캐시 동작을 확인하는 일이다(ADR-021 상태 줄).
- **글꼴 스타일시트(Google Fonts CSS)는 브라우저의 HTTP 캐시가 답한다**(2026-12-02, ADR-001 「Google Fonts」). 서비스 워커(`sw.js`의 fetch 처리기)가 `fonts.googleapis.com`에는 답하지 않는다. Google이 하루 동안 캐시하게 해(`max-age=86400`, 비교할 값 없음) 하루 안에 다시 열면 받지 않고, 하루가 지나면 gzip 약 116KB를 다시 받는다. 오프라인(`navigator.onLine`이 false)이면 서비스 워커가 실패시켜 화면 전체가 시스템 글꼴이다(사용자 결정 2026-12-02). 글꼴 파일(woff2)은 전처럼 `FONT_CACHE`에 캐시 우선이다.
  - 전에는 스타일시트가 셸 파일의 길로 떨어져 `cache: "reload"`로 HTTP 캐시를 건너뛰어, 앱을 열 때마다 다시 받았다. 첫 방문에도 서비스 워커가 넘겨받은 뒤 한 번 더 받았다. 잰 값은 원장 `docs/changes/2026-12-02-transfer-small-fixes.md`.
  - 스타일시트를 저장해 오프라인에 내지 않는다. 받아 둔 글꼴 조각만 Noto라 한 줄 안에서 글꼴이 섞인다(ADR-001 「검토한 대안」).
  - 연결은 있다고 나오는데 인터넷이 되지 않는 경우(`navigator.onLine`이 true)에는 하루 안이면 HTTP 캐시의 스타일시트가 쓰여 글꼴이 섞일 수 있다. 확인하지 않았다.
- **설치 때 `/`를 따로 받지 않는다**(2026-12-02). 페이지 이동은 주소가 무엇이든 셸 캐시의 `/index.html`로 답하므로(`/privacy.html`만 제 파일), `/`의 사본은 쓰이지 않고 설치마다 `index.html`을 한 번 더 받게 했다. `sw.test.js`가 이동 요청이 내는 파일이 모두 `SHELL_FILES`에 있고 `/`는 없는지 확인한다.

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
- **매니페스트 2종은 셸에 미리 받지 않는다**(2026-12-02, ADR-021 §2). 네트워크 우선이고, 받은 것을 매니페스트 캐시(`MANIFEST_CACHE`, `"manifests"`)에 두어 오프라인 사본으로 쓴다. 앱 업데이트(옛 셸 캐시 삭제)와 「오프라인 저장」 끄기(DATA_CACHE 삭제)는 이 캐시를 지우지 않는다(`KNOWN_CACHES`에 있다). 이 캐시가 없는 빌드에서 업데이트하면, 새 서비스 워커가 작동을 시작할 때 옛 셸 캐시의 사본 가운데 가장 새 응답(`Date` 머리글)을 옮긴다(`seedManifestCache`).
  - 읽는 곳: `manifest-sync.js`는 서비스 워커를 거쳐 받고, 오디오 안내(`audio-player.js`의 `audioListed`)는 `caches.match`로 모든 캐시에서 찾는다.
  - 새로 설치한 기기가 첫 매니페스트를 받기 전에 오프라인이 되면 사본이 없어, 오디오가 있는 장에서도 "오디오 파일을 준비 중입니다."가 나온다. 받아들인 결과다(사용자 결정 2026-12-02).

### 오프라인 저장 (ADR-045)

- 설정 「시스템」 섹션의 「백업 & 동기화」 위에 스위치 한 줄이 있다(`settings-ui.js`의 `makeOfflineRows`). 켜면 `js/offline-save.js`(`window.offlineSave`)가 성서 본문, 검색 자료, 교회력 자료를 DATA_CACHE에 받는다. 성서 본문에는 전례시편(`lps`)과 성무일과 송가(`cant`)의 장 파일이, 검색 자료에는 성시 색인(`search-lit.json`, ADR-046 §6)이 들어 있다. 성무일과 독서표(`office-readings.json`)와 예식문(`daily-office.json`)은 뺀다.
- 받을 파일과 크기는 데이터 저장소의 크기 목록 `/data/bible-sizes.json`에서 읽는다. 파일마다 저장 크기(`sizes`)와 gzip 크기(`gzip_sizes`)가 있고, 앱은 저장 크기만 읽는다. 서비스 워커는 이 파일을 네트워크에서 먼저 받아 DATA_CACHE에 두고, 받지 못하면 그 사본을 낸다. 셸에 미리 받지 않으므로 이 기능을 쓰지 않는 기기는 받지 않는다.
- DATA_CACHE에 이미 있는 파일은 다시 받지 않는다. 한 번에 6개씩 받고, 요청에 머리글 `X-Offline-Save`를 붙인다. 서비스 워커는 이 머리글이 있으면 캐시를 보지도 저장하지도 않고 네트워크로만 보내고, 페이지가 `cache.put`을 기다려 저장한다. 그래야 공간 부족(`QuotaExceededError`)을 페이지가 안다.
- 받기 전에 `navigator.storage.estimate()`의 남은 공간이 받을 크기의 1.05배보다 작으면 받지 않는다. 공간 부족이면 스위치를 끄고 그때까지 받은 파일은 남긴다. 켤 때 `navigator.storage.persist()`를 요청한다.
- 상태는 꺼짐, 확인 중, 저장 중, 모두 저장됨, 인터넷 연결이 없음, 서버에서 받지 못함, 공간이 모자람이다(`OfflineSaveStatus`). 인터넷이 없으면 `online` 이벤트에 이어 받고, 서버 오류는 다음에 앱을 열 때 이어 받는다.
- 앱을 열면 `manifest-sync.js`가 바뀐 파일을 지운 뒤 `offlineSave.resume()`이 지운 파일과 새 파일을 받는다(`app.js`).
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

  - 운영 서버는 이 파일들을 gzip 수준 6으로 압축해 보낸다(`common-bible-server`의 nginx 설정 예시). `gzip_sizes`는 같은 수준으로 잰 값이고, `bible/gen-1.json`은 서버가 실제로 보낸 크기(1,727바이트)와 같았다(2026-11-18). ⓘ 설명은 2026-11-19부터 크기를 적지 않는다(ADR-045 §2). 크기는 줄 아래의 글에 모두의 크기로만 보인다.
- **브라우저의 저장 규칙**(2026-11-18 조사)
  - 아이폰 Safari는 Safari를 쓰는 7일 동안 이 사이트를 한 번도 열지 않으면, 서비스 워커의 캐시를 포함해 사이트가 저장한 자료를 지운다. 홈 화면 앱은 Safari와 따로 날을 세고, WebKit은 그 자료가 지워질 것으로 보지 않는다([WebKit 블로그 2020-03-24](https://webkit.org/blog/10218/full-third-party-cookie-blocking-and-more/)). 그래서 설명에 Safari 탭에서만 안내 한 문장을 넣는다(`detectPlatform()`이 `ios-safari`일 때).
  - Safari 17부터 사이트 하나가 디스크의 약 60%까지 쓸 수 있고 홈 화면 앱도 같다. 자료를 지우는 때는 전체 한도를 넘을 때, 기기의 공간이 모자랄 때, 오래 쓰지 않았을 때다. 오래 보관 모드인 사이트는 지우는 대상에서 빠질 수 있고, 그 모드는 홈 화면 앱인지 같은 기준으로 허락한다. `navigator.storage.estimate()`는 Safari 17부터 있다([WebKit 블로그 2023-08-10](https://webkit.org/blog/14403/updates-to-storage-policy/)).
  - `navigator.storage.persist()`는 Safari 15.2부터 있다(MDN 호환성 자료). Chrome은 묻지 않고 설치 여부와 방문 빈도로 허락하고, Firefox는 허락을 묻는 창을 띄운다. 허락받은 자료는 공간이 모자라도 지우지 않는다. 한도를 넘으면 저장이 `QuotaExceededError`로 실패한다([MDN](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria), [web.dev](https://web.dev/articles/persistent-storage)).
  - 연결 종류를 알려 주는 `navigator.connection`과 앱을 닫아도 받는 Background Fetch는 Safari와 Firefox에 없다(MDN 호환성 자료).
  - 확인하지 못한 것: Safari 탭에서 오래 보관을 허락받으면 7일 규칙에서도 빠지는지.
- **아이폰의 Safari 탭과 홈 화면 앱은 저장한 자료를 나눠 쓰지 않는다**(실기기 확인 2026-11-18). 같은 아이폰에서 두 곳의 설정이 다르게 보였다. [firt.dev](https://firt.dev/notes/pwa-ios/)의 「Storage shared with Browser ❌」와 같다. 그래서 스위치도 두 곳에서 따로 켠다.

### 빌드 식별자와 pre-release (ADR-052)

- **배포한 빌드의 `version.json`에는 앱 커밋이 더 있다.** 서버 저장소의 `build-deploy.sh`가 zip에 넣는 사본에 `app_commit`을 적는다. 데이터 커밋은 데이터 빌드의 `/data/data-version.json`에 있다(ADR-061). 데이터를 따로 배포하기 전에 만든 빌드에는 `data_commit`도 있다.
  - `app_commit`: 배포 목록(`deploy-manifest.txt`)의 경로를 마지막으로 바꾼 커밋의 짧은 해시(7자리). 배포 목록에 `data/`가 없으므로 데이터 포인터만 옮긴 자동 PR은 앱 커밋을 바꾸지 않는다(서버 저장소 `lib/build-ids.sh`의 `last_app_commit`).
- **`deploy.sh`의 배포 뒤 검증이 앱 커밋도 비교한다**(데이터를 따로 배포하기 전의 빌드로 되돌릴 때는 `data_commit`도). dev와 운영 배포는 zip에 넣은 값과, promote와 되돌리기는 대상 빌드의 `version.json`에 적힌 값과 비교한다. 식별자가 없는 옛 빌드는 버전만 본다. dev 배포는 끝에 `Build id: 2.2.4-9985216 (app HEAD 9985216)`처럼 빌드 식별자를 출력한다.
- **설정 맨 아래의 버전 줄**은 `versionFooter`(`js/app/helpers.js`)가 만든다(ADR-063 §1). `loadVersion()`(`js/app/data-fetch.js`)이 앱 커밋, 데이터 커밋, 데이터 버전을 `window.appBuild`에 옮겨 두면, dev와 운영 모두 "공동번역성서 2.2.11-f3da15e · 데이터 2026.11.29-c03e052"처럼 보이고 없는 것은 뺀다(데이터 버전이 없는 데이터 빌드는 "데이터 c03e052"). 링크는 그 빌드의 릴리스 노트다(`releaseUrl`). dev 호스트에서는 그 빌드의 pre-release(`X.Y.Z-<앱 커밋>`), 그 밖에서는 그 버전의 Release다(dev는 사용자 지시 2026-12-02). 업데이트 알림의 버전 링크도 같은 규칙이고, 기다리는 새 서비스 워커가 `GET_VERSION`에 자기 `version.json`의 버전과 앱 커밋을 함께 답한다. pre-release 없이 `deploy.sh dev`로 올린 시험 배포에서는 링크가 없는 페이지를 연다. dev 호스트는 `sw.js`의 `IS_DEV`와 같은 셋(dev.anglican.kr, localhost, 127.0.0.1)이고, `helpers.test.js`가 두 목록을 비교한다. 로컬 서버는 저장소의 `version.json`과 형식 번호만 든 `data-version.json`을 내주므로 해시가 보이지 않는다.
- **설정 화면을 버전보다 먼저 그리면 버전이 도착한 뒤 줄을 채운다.** 설정 화면에서 앱을 열거나 새로 고치면 `loadVersion()`이 끝나기 전에 그려진다. 전에는 이때 버전 없이 "공동번역성서"만 남았다(2026-11-23 e2e에서 발견).
- **pre-release를 내면 CI가 dev.anglican.kr에 올린다.** 서버 저장소의 `prerelease.sh`가 빌드 식별자로 태그를 달고 pre-release를 만들면, `deploy-dev.yml`이 `deploy.sh dev-ci`로 그 태그를 올린다. 식별자가 태그 이름과 다르면 빌드하기 전에 멈춘다(2026-11-28). 순서는 `docs/workflow.md` "릴리스"에 있다.
- **정식 Release를 만들면 CI가 운영에 배포한다**(ADR-064). `deploy-prod.yml`이 `deploy.sh promote-ci`로 그 태그의 빌드를 만들어 파일 목록을 seoul에 보내면, 수신 스크립트(`bible-prod-promote`)가 GitHub에서 main과 태그를 직접 읽고 `/var/www/dev`가 그 빌드이며 파일이 목록과 같을 때만 `/var/www/bible`을 옮긴다. 운영용 키는 dev 키와 따로이고, 키가 새어도 main과 정식 태그가 가리키고 dev에 올라가 있는 빌드 말고는 운영에 배포할 수 없다. 버전 태그는 저장소 규칙으로 관리자만 만든다. 데이터 promote와 되돌리기는 사람이 한다.

### 배포 사본의 주석과 공백 (ADR-001)

- **배포하는 JS와 CSS에는 주석과 공백이 없다.** 서버 저장소의 `build-deploy.sh`가 zip을 만든 뒤, 앱 checkout의 `scripts/strip_deploy.mjs`로 배포 목록 안의 `*.js`와 `*.css` 사본을 만들어 zip 안의 파일을 바꾼다. 저장소의 파일은 그대로다. 그 스크립트가 없는 앱 커밋(이 변경 전의 커밋)은 그대로 넣는다. 그래서 어느 커밋의 빌드든 그 커밋의 규칙으로 다시 만들 수 있다. 서버 저장소의 처리(common-bible-server#21)를 이 앱 변경(#771)보다 먼저 머지한다.
- **스크립트와 도구 버전만 바꾼 변경은 빌드 식별자를 바꾸지 않는다**(ADR-052 §2, 사용자 결정 2026-12-02). `scripts/`, `package.json`, `package-lock.json`이 배포 목록 밖이기 때문이다. 이 변경을 머지한 뒤의 첫 dev 배포와 그 뒤 도구만 바꾼 배포는 `prerelease.sh`가 멈추므로(같은 pre-release가 있다) `deploy.sh dev`로 올린다. 같은 식별자가 다른 파일을 가리키고, 운영에 혼자 내면 같은 버전의 업데이트 알림이 뜨므로 버전을 올리는 다음 릴리스와 함께 낸다. promote는 같은 커밋을 그 커밋의 고정 버전으로 다시 빌드하므로, 다시 빌드하는 곳의 도구 버전이 다르거나(버전 확인에서 멈춘다) 그사이 서버의 빌드 스크립트가 바뀌었을 때(파일이 달라 멈춘다)만 멈춘다.
  - JS는 terser(`compress`와 `mangle`을 끄고, 숫자와 따옴표 친 속성 이름의 표기를 그대로 두고, 한글은 UTF-8 그대로)가 파일마다 한 줄로 다시 쓴다. 일반 스크립트(`sw.js`, `pre-fetch.js`, `audio-cache.js`, `manifest-sync.js`, `offline-save.js`, 검색 워커)와 모듈은 acorn이 일반 스크립트로 읽히는지로 가른다.
  - CSS는 `stripCss`가 주석을 지우고, 이어진 공백을 한 칸으로 줄이고, `{` `}` `;` `,` 옆의 공백만 지운다. 빈 값을 남기는 공백(`--x: ;`, `var(--x, )`)과 16진 이스케이프 뒤의 공백 하나는 그대로 둔다. 두 토큰 사이에 홀로 있던 주석은 `/**/`로 남긴다.
  - `sw-version.js`, `index.html`, `privacy.html`, `js/types.d.ts`, `js/package.json`은 그대로 넣는다.
- **검사에 실패하면 파일 이름과 까닭을 적고 빌드가 멈춘다.** JS는 acorn으로 원본과 결과를 읽어 구문 트리가 같은지 본다. 위치, 리터럴의 원문 표기, 속성 이름의 표기(`"12.17"`과 `12.17`), `{a: a}`와 `{a}`, 태그 없는 템플릿의 원문은 견주지 않는다(값은 견준다). 원본이 모듈로도 읽히면 결과도 모듈로 읽혀야 하고, V8도 결과를 읽어야 한다(일반 스크립트는 `vm.Script`, 모듈은 `node --check --input-type=module`). CSS는 공백과 주석을 뺀 토큰이 같은 차례인지, 공백을 지운 자리마다 `{` `}` `;` `,`가 옆에 있었는지 본다.
- **도구의 버전은 `package.json`에 고정했다**(terser 5.51.4, acorn 8.19.0). 스크립트가 `node_modules`의 버전을 견주어 다르면 멈춘다. dev 빌드와 운영에 배포하기 전에 다시 만드는 빌드가 같은 파일을 만들어야 하기 때문이다(ADR-052 §4). CI의 `deploy-dev.yml`과 `deploy-prod.yml`은 `npm ci`로 받는다. 손으로 `deploy.sh`를 실행할 때는 `APP_ROOT`에 받아 둔다(`docs/workflow.md` 「릴리스」).
- **크기**(2026-12-02, dev `7a835455`, gzip 수준 6). 시작할 때 읽는 JS 38개는 약 418KB에서 154KB로, CSS는 약 65KB에서 26KB로, 서비스 워커가 설치할 때 받는 JS와 CSS(`SHELL_FILES`)는 약 693KB에서 252KB로 준다. 묶음별 표는 원장 `docs/changes/2026-12-02-deploy-strip-comments.md`에 있다.
- 배포한 파일은 한 줄이라 브라우저 개발자 도구의 서식 보기로 읽는다. 이름은 바뀌지 않는다.
- `tests/unit/strip_deploy.test.js`가 까다로운 입력(정규식, 템플릿, 세미콜론 자동 삽입, CSS 결합자와 이스케이프)과 이 트리의 모든 배포 JS와 CSS를 CI에서 처리해 본다.

### 앱과 데이터를 따로 배포하기 (ADR-061)

- **`version.json`에 `data_formats`가 있다.** 이 앱이 읽을 수 있는 데이터 형식 번호의 목록이다(지금 `[1]`). 데이터 저장소의 `data-version.json`이 데이터의 형식 번호(`format`)를 적고, 배포 스크립트가 둘을 견준다(ADR-061 §2, §4). `release.py`는 버전만 바꾸고 이 칸은 그대로 둔다(`write_version_json`).
- **`books.json`과 `search-meta.json`은 운영에서 캐시의 사본을 먼저 내고 뒤에서 새로 받는다**(`sw.js`의 `handleShellDataRefresh`). 설치 때 셸 캐시에 미리 받는 것은 그대로이고, 뒤에서 받은 파일이 정상(2xx)일 때만 셸 캐시의 사본을 바꾼다. 데이터만 낸 배포 뒤 다음 실행부터 새 파일을 쓴다. dev 호스트는 다른 셸 파일처럼 네트워크 우선이다. 화면 없는 Chromium의 e2e는 서비스 워커를 막고 돌아 이 길을 지나지 않으므로 `sw.test.js`가 블록을 실행해 본다.
- **버전 줄의 데이터 커밋과 데이터 버전은 `/data/data-version.json`에서 읽는다**(`data-fetch.js`의 `fetchDataInfo`). 데이터 버전(`version`)은 그 데이터 커밋의 한국 시간 날짜(`YYYY.MM.DD`)이고, 서버 저장소의 데이터 빌드가 적는다(ADR-063 §2). 그 파일이 없거나(전환 전 서버) JSON이 아니면(로컬 서버는 없는 파일에 `index.html`을 낸다) `version.json`의 `data_commit`을 쓴다. 서비스 워커는 이 파일을 dev와 운영 모두 매니페스트처럼 네트워크에서 먼저 받고, 오프라인에서만 사본을 낸다(`sw.js`의 `DATA_VERSION_PATH`, ADR-063 §3). 사본은 크기 목록처럼 `DATA_CACHE`에 둔다. 셸 캐시는 앱이 바뀔 때 지워져, 업데이트 직후 오프라인으로 열면 사본이 없기 때문이다. 전에는 운영에서 셸 캐시에 처음 받은 값이 다음 앱 릴리스까지 남았다.
- **앱은 시작할 때 서버 데이터의 형식을 확인한다**(ADR-063 §5). `loadVersion()`이 `data-version.json`의 `format`을 이 앱의 `version.json` `data_formats`와 견주고(`readsDataFormat`, 목록이 없으면 1만 읽는다), 읽지 못하면 `window.requireAppUpdate()`(`js/app.js`)를 부른다. 이 함수는 안내("새 버전으로 업데이트하는 중입니다. 잠시 기다려 주세요.", `#app-update-required`, 스낵바 모양)를 띄우고 live region에도 읽힌다. 기다리는 서비스 워커가 있으면 업데이트 알림 없이 바로 `SKIP_WAITING`을 보내 다시 열고, 없으면 `reg.update()`로 찾는다. 찾지 못하거나 받기에 실패하면(오프라인, 서버 오류, 설치 실패) 다시 연결되거나 앱 화면이 다시 보일 때 한 번 더 찾는다(`retryRequiredUpdateLater`). 서비스 워커 등록이 끝나기 전에 불리면 등록이 끝날 때 이어서 한다.
- **데이터만 낸 업데이트는 알리지 않는다**(ADR-063 §4). 앱을 열 때 `js/manifest-sync.js`가 매니페스트를 견주어 바뀐 파일을 지우고, 오프라인 저장이 켜져 있으면 그 뒤 `offlineSave.resume()`이 다시 받는다(ADR-045 §4). 운영에서 셸 캐시에 묶인 데이터 파일은 `books.json`과 `search-meta.json`(뒤에서 새로 받는다)뿐이고, `book_mappings.json`은 앱이 읽지 않는다(2026-11-29 확인).
- **데이터는 앱 빌드에 없다.** 서버 저장소의 `deploy-data.sh`가 데이터 저장소의 커밋을 `/var/www/data-<커밋 7자>`에 풀고 링크 `data-dev`, `data-prod`를 옮긴다. nginx가 `/data/` 아래의 JSON과 `/sitemap.xml`을 사이트의 데이터 링크에서, `/data/audio/`를 `/var/www/audio`에서 내준다. 앱이 부르는 주소는 그대로다.
- **데이터는 CI가 dev에 올리고 사람이 운영에 낸다.** 데이터 저장소 `build.yml`이 빌드한 커밋을 앱 dev와 main으로 확인하고(`compat.yml`: 형식 번호, `tests/unit/*.data.test.js`, `sw.test.js`), 앱 dev로 통과하면 `deploy-data.sh dev-ci`로 올린다(데이터 CI 키는 2026-11-29 설치, 서버 저장소 README 「데이터 CI 키 설치」). `deploy-data.sh promote`가 운영의 데이터 링크를 옮긴다. 순서는 CLAUDE.md 「데이터 수정과 릴리스」.
- **사이트맵은 데이터 배포가 만든다**(데이터 저장소 `scripts/build_sitemap.py`). 이 저장소에는 `sitemap.xml`이 없고, `sync-data.yml`의 자동 PR은 데이터 포인터만 올린다(제목 `data: 서브모듈 포인터 갱신`).

## 결정

- ADR-064 "정식 Release를 만들면 CI가 운영에 배포한다"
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
- **본문, 검색 색인, 오디오**는 파일이 많고 크다. 그래서 파일마다 내용으로 만든 지문(해시)을 적은 목록(콘텐츠 해시 매니페스트)을 두고, 앱이 시작할 때 새 목록을 지난번 목록과 견줘, 지문이 바뀐 파일만 버린다. 버린 파일은 처음 쓸 때 다시 받는다.

| 변경 대상 | 무효화 방식 | 호출/자동화 |
|-----------|------------|-------------|
| 셸 (JS/CSS/HTML/icons + `books.json`·`search-meta.json`) | `SHELL_CACHE` 이름 bump (= `"shell-" + APP_VERSION`). 바뀐 파일만 받고 나머지는 옛 셸 캐시에서 옮긴다(ADR-021 §5). `books.json`과 `search-meta.json`은 운영에서 뒤에서 새로 받아 사본을 바꾼다(ADR-061 §6). 매니페스트 2종은 셸이 아니라 네트워크 우선이고 사본은 `MANIFEST_CACHE`에 둔다 | `release.py patch`가 `version.json`과 `sw-version.js`를 한 줄씩 갱신. 배포 빌드에서는 앱 커밋이 바뀌어도 이름이 바뀐다(ADR-052 §1) |
| 본문 (`/data/bible/*`) 또는 검색 인덱스 (`search-{ot,nt,dc,lit}.json`) | 항목마다 처음 쓸 때 무효화 (콘텐츠 해시 매니페스트 비교) | `common-bible-data` CI가 `bible-manifest.json`을 자동으로 갱신하고, 앱이 시작할 때 `js/manifest-sync.js`가 처리 |
| 오디오 mp3 | 항목마다 처음 쓸 때 무효화 | 위와 같다 (`audio-manifest.json`) |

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

- **바뀐 셸 파일만 받는 첫 dev 배포의 확인**(ADR-021 §5). 서버 저장소의 처리를 먼저 머지한 뒤 이 앱 변경을 dev에 올리면, 그 첫 업데이트는 옛 셸 캐시에 머리글이 없어 모두 받는다. 그다음 앱 빌드를 올릴 때 실제 아이폰에서 업데이트 알림, 업데이트 뒤 화면, 오프라인으로 다시 열기를 확인한다. dev 호스트는 실행 중에도 셸 파일을 네트워크에서 받아 넣지만 그때도 해시를 달므로 바뀌지 않은 파일은 옮긴다. 그 뒤 이 항목을 지운다.
- **주석을 뺀 첫 dev 배포의 확인**. 전체 e2e는 주석을 뺀 트리로 돌렸다(원장 `docs/changes/2026-12-02-deploy-strip-comments.md`). 주석을 뺀 빌드가 처음 dev에 올라가면 실제 아이폰에서 앱이 열리고 업데이트가 되는지 확인한다. 그 뒤 이 항목을 지운다.
- **앱 릴리스 노트의 「본문 데이터」**. 데이터 배포에는 Release가 없고, 데이터만 낸 것은 사용자에게 알리지 않는다(ADR-063 §4). 그런데 앱 릴리스 노트의 「본문 데이터」(`changelog.py`)는 앞 정식 태그 이후 데이터 포인터가 옮겨 간 범위라, 그 사이 따로 운영에 나간 데이터 수정도 함께 적힌다. 이 절을 앱 릴리스 노트에 계속 둘지는 정하지 않았다.
- **known-issues §6.1** **서비스 워커 설치와 오프라인 동작은 확인하지 못했다.** 화면 없이 돌리는 테스트용 브라우저(헤드리스 Chromium)에서는 파일을 동시에 10개 넘게 받는 설치 단계가 멈춰서(main의 `sw.js`도 같다) 브라우저로 볼 수 없었다. 설치 때 받을 파일(`SHELL_FILES`) 54개가 모두 정상(200)으로 응답하는 것만 curl로 확인했다. 배포 전에 실기기에서 한 번 확인한다.
  - **오프라인 저장이 서비스 워커를 거치는 길은 dev에서 확인했다**(2026-11-18, `bible-2.1.0-caf6627`). 화면 없는 Chromium의 e2e는 서비스 워커를 막고 돌려 이 길을 지나지 않아서, dev에서 화면 없는 Chromium에 아이폰 사용자 에이전트를 주고 따로 확인했다. 그때의 파일 1,506개를 5.1초에 모두 받았고, 크기 목록 `bible-sizes.json`은 셸 캐시가 아니라 DATA_CACHE에 있었다. 인터넷을 끊은 뒤 요한 묵시록 22장, 마카베오하 15장, 검색 「사랑」(709건), 캘린더, 2027-03-21의 전례독서가 열렸다. `navigator.storage.persisted()`는 false였다. 화면 없는 브라우저는 오래 보관을 허락하지 않으므로 예상한 값이다.
  - **아이폰에서 오프라인 저장을 켜고 내려받기가 끝나는 것을 확인했다**(사용자 실기기 2026-11-19). 서비스 워커가 실기기에서 설치되고 파일을 받는 것은 이것으로 확인됐다. 인터넷을 끊고 여는 확인은 아직 듣지 못해 이 항목을 닫지 않는다.
  - 2026-10-17부터는 캘린더와 전례독서 화면이 오프라인에서 **다시** 열리는지도 확인한다. 온라인에서 한 번 연 뒤 연결을 끊고 연다.
  - 그 화면의 모듈 묶음은 서비스 워커가 설치 때 미리 받아 둔다(`SHELL_FILES`, `tests/unit/sw.test.js`가 지킨다). 교회력 표(`/data/lectionary/*`)는 처음 쓸 때 캐시한다. 그래서 오프라인 저장을 켜지 않았으면, 온라인에서 한 번도 열지 않은 캘린더가 오프라인에서 「교회력 자료를 불러오지 못했습니다」가 되는 것은 정상이다. PR #355 리뷰에서 원장의 「오프라인에서도 그 화면이 처음 열리도록」이 틀렸다고 확인했다.
  - **Firefox로 확인**(2026-11-07, `a7106e3`, 2.0.0 릴리스 준비). dev에서 Firefox 150으로 서비스 워커 설치(셸 파일 55개)와 오프라인에서 다시 열기(성서 장, 캘린더 월간과 목록, 전례독서, 설정)를 확인했다. 실제 아이폰 확인은 2.0.0을 dev에 올린 뒤에 한다.
  - **화면 없는 Chromium에서 로컬 서버로 설치가 끝난다**(2026-12-02). 설치 처리기가 응답을 받는 대로 본문을 읽게 바꾼 뒤로, 속도를 줄이는 기능을 끄는 플래그 없이도 설치가 1.2초 안팎에 끝나고, 업데이트와 오프라인 사본(매니페스트 캐시)도 확인했다(known-issues §80 해소, 원장 `docs/changes/2026-12-02-sw-changed-files.md`). 실제 기기의 오프라인 확인이 남아 이 항목은 닫지 않는다.
  - **설치가 멈추는 원인 추정**(2026-11-07, PR #520). 설치 코드는 셸 파일을 모두 받은 뒤에야 응답 본문을 읽어 저장한다. HTTP/1로 응답하는 서버(로컬 개발 서버)에서는 본문을 읽지 않은 응답들이 연결을 차지해, 나머지 요청을 보내지 못하는 것으로 보인다.
    - 같은 방식의 작은 서비스 워커로 재 보았다(헤드리스 Chromium 148, HTTP/1.0과 1.1 서버). 파일 3개는 설치가 끝나고 4개부터 멈췄다. 받을 때마다 저장하거나 `cache.addAll`을 쓰면 40개도 끝났다. 브라우저는 한 서버에 연결을 여섯 개까지 여는데 4개부터 멈추는 까닭은 이것으로 설명되지 않아, 원인은 확정하지 못했다.
    - 개발용 서버와 운영 서버는 HTTP/2로 응답한다. 같은 브라우저에서 개발용 서버(dev.anglican.kr)의 `sw.js`는 약 1.3초 만에 설치가 끝났다. HTTP/1.1로 연결되는 사용자에게 영향이 있는지는 확인하지 못했다.
    - 설치 방식은 2026-12-02에 바꿨다. 받을 때마다 본문을 읽어 두었다가 모두 받은 뒤에 저장해, 하나라도 실패하면 아무것도 저장하지 않는 동작은 그대로다(위 「바뀐 셸 파일만 받기」). 남은 확인은 HTTP/1.1로 연결되는 경우(일부 프록시 뒤 등)가 실제로 있는지다.

### known-issues §99 — 배포 사본에 브라우저가 읽지 않는 `js/types.d.ts`와 `js/package.json`이 들어간다 (2026-12-02)

- 서버 저장소의 배포 목록은 `js/` 폴더를 통째로 넣는다. 그래서 타입 검사에만 쓰는 두 파일이 서버에 올라간다. `js/types.d.ts`(약 89KB)는 JSDoc 타입의 선언이고, `js/package.json`은 타입 검사가 `js/`를 ES 모듈로 읽게 하는 설정이다(ADR-012 「컴파일러 옵션」). 앱은 두 파일을 부르지 않고, 서비스 워커의 셸 파일 목록(`SHELL_FILES`)에도 없다. 사용자가 받는 것은 아니고, 주소를 알면 열 수 있을 뿐이다(2026-12-02, PR #771 작업에서 찾았다).
- **고치는 법**: 서버 저장소의 배포 목록에서 두 파일을 뺀다. 서버 저장소의 일이라 이 저장소에서는 고치지 않는다.

### known-issues §100 — 「오프라인 저장」을 끄면 데이터 버전 파일과 크기 목록의 오프라인 사본도 지워진다 (2026-12-02)

- 서비스 워커는 `/data/data-version.json`(데이터 빌드의 형식 번호, 커밋, 데이터 버전)과 `/data/bible-sizes.json`(오프라인 저장의 크기 목록)을 네트워크에서 먼저 받고, 사본을 DATA_CACHE에 둔다(`sw.js`의 `handleManifest`). 설정의 「오프라인 저장」을 끄면 DATA_CACHE를 통째로 지우므로(ADR-045 §6) 이 사본도 지워진다.
- **그 자리에 둔 까닭**: 데이터 버전 파일은 앱이 바뀌어도 남는 캐시에 두려 했다(ADR-063 §3). 크기 목록은 셸에 미리 받으면 이 기능을 쓰지 않는 기기도 받고, 셸 캐시에 두면 앱을 업데이트할 때 지워져 오프라인에서 크기를 보이지 못해서다(ADR-045 §8, `sw.js`의 주석). 그때 앱 업데이트에도 남는 캐시는 DATA_CACHE뿐이었다. `sw.js`의 주석은 크기 목록이 스위치를 끄면 함께 지워진다고 적어 두었다.
- **지금 생긴 다른 자리**: 「업데이트 때 바뀐 셸 파일만 받기」(#774)가 매니페스트 2종의 사본을 따로 둔 캐시(`MANIFEST_CACHE`)에 둔다. 이 캐시는 앱 업데이트와 「오프라인 저장」 끄기에 지워지지 않는다. 두 파일을 그 캐시로 옮길 수 있다.
- **옮기면 달라지는 것**: 스위치를 끈 기기가 오프라인으로 앱을 열 때다. 지금은 데이터 버전 파일을 받지 못해 설정 맨 아래의 버전 줄에 데이터의 해시와 날짜가 빠지고, 형식 확인은 「파일이 없다」로 보고 그대로 연다(ADR-063 §5). 크기 목록이 없으면 오프라인에서 스위치 아래에 크기를 보이지 못한다. 둘 다 온라인이 되면 다시 받는다. 「캐시 초기화」는 모든 캐시를 지우므로 어느 쪽이든 같다.
- **정할 것**: 옮길지 정하지 않았다. 영향은 스위치를 끈 뒤의 오프라인 실행에 그쳐 크지 않다. 옮기면 `sw.js`의 주석과 ADR-045 §8, ADR-063 §3의 「데이터 캐시」를 함께 고친다.
