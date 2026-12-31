# 앱 뼈대, 모듈, 타입, 테스트, 저장소 구성

소유 코드: `js/app.js`, `js/app/helpers.js`, `js/app/storage.js`, `js/types.d.ts`, `js/gtag-init.js`, `js/app/masked-address.js`, `js/pre-fetch.js`, `js/app/church-map.js`, `js/map/*`

부팅과 모듈 구조(ESM), 여러 주제가 함께 쓰는 도우미와 저장소 모듈, 타입 검사, 유닛과 e2e 테스트, 네 저장소의 구성, 보안 헤더를 다룬다.

## 지금 동작

- **Phase 1**: 성경 읽기 PWA를 완성했다. 73권, 오프라인, 검색, 오디오, 접근성이 들어 있고, 검색 UI 재설계도 포함한다(ADR-005).
- **테스트 체계**.
  - 데이터 파이프라인 테스트(ADR-004, Level 1-3)는 data 저장소에서 돈다.
  - 브라우저로 화면을 직접 눌러 보는 e2e 테스트가 있다. DOM을 많이 다루는 부분은 e2e가 맡는다.
  - 유닛 테스트(ADR-013)는 Node의 vm과 손으로 만든 스텁으로 돌아, 따로 설치할 의존성이 없다. 건수는 `tests/README.md`에 있다.
- **TypeScript 점진 도입** (ADR-012). 앱 모듈은 모두 검사하고, `sw.js`만 남았다.
  - 코드에 JSDoc으로 타입을 적고 `tsc --noEmit`으로 검사한다. `js/`의 모든 클라이언트 JS를 검사한다(`checkJs: true`, 2026-10-17).
  - CI의 필수 「Unit tests」 잡이 `npm run typecheck`(앱 설정과 워커 설정 둘)를 돌리고, 오류가 없어야 머지된다.
  - TypeScript 7을 쓴다(2026-11-08부터). Go로 다시 만든 버전이라 JSDoc을 TypeScript 파일과 같은 기준으로 읽는다. 타입 술어는 `@returns {v is T}`로 달고, 받는 인자는 `arguments` 대신 나머지 매개변수로 선언한다(ADR-012 「TypeScript 7」).
  - 상대 경로에는 확장자를 꼭 적는다(2026-11-08부터). 모듈 경로 규칙이 `nodenext`이고 `js/package.json`이 `"type": "module"`이어서, 확장자 없는 `import` 경로를 타입 검사가 오류로 잡는다. 브라우저는 그런 경로의 파일을 찾지 못한다. 타입 주석도 `import("../types.js")`로 적는다. 어느 파일이 모듈인지는 `import`나 `export`가 있는지로 정하므로(`moduleDetection: "legacy"`), 모듈로 불러오는 파일에는 `export {};`라도 둔다. 빠뜨리면 유닛 테스트 `tsconfig.test.js`가 CI에서 잡는다(ADR-012 「컴파일러 옵션」, ADR-019).
  - 예전에 파일마다 지시문으로 검사를 켜던 때, 지시문이 둘째 줄에 있어 검사 밖이던 파일이 22개 있었다. 2026-10-17 묶음 ① 16개, 2026-10-18 묶음 ② 2개(`views`, `search`)와 묶음 ③ 4개(bookmark 계열)로 모두 검사에 넣었다. `// @ts-nocheck`로 빠진 파일은 없다.
  - 서비스 워커 `sw.js`만 아직 어느 설정에도 들지 않는다(`known-issues.md` §7, 아래 「남은 일」의 known-issues §7.1).
- **app.js 모듈 분할** (2026-05-10, ADR-018). `js/app.js`를 6,082줄에서 283줄로 줄이고 아홉 개 도메인 모듈로 나눴다. 모듈은 ESM이다(ADR-019). 자세한 내용은 `docs/archive/design/app-modularization.md`에 있다.
- **2차 모듈 분할** (2026-06-08부터 06-11까지, ADR-034, PR5c는 보류).
  - ADR-018 뒤에도 너무 컸던 모듈(`views-routing.js` 2,389줄, `bookmark.js` 3,578줄)을 하는 일별로 다시 나눴다. 순환하지 않는 facade(`window.X`로 함수를 내놓아 다른 모듈이 호출하게 하던 것)는 명시적 import로 바꿨다. 서로 호출하는 관계는 registry 역전으로 해결했다. 호출하는 쪽이 상대를 아는 대신, 호출되는 쪽이 목록에 자신을 등록하는 방식이다.
  - PR1: 오디오 플레이어를 `js/app/audio-player.js`로 떼어 냈다(views-routing 2,389줄에서 2,195줄로). `route` 쪽 호출은 명시적 import로 바꾸고, 바깥 호출자를 위한 `window.{hideAudioBar,applyAudioShow,getCurrentAudio}` facade는 남겼다.
  - PR4: 모바일의 "당겨서 새로고침"(손으로 Drive 동기화를 시작하던 동작)을 **없앴다**. 백그라운드 동기화(자동 확인, 편집 뒤 업로드, 화면이 다시 보일 때의 visibilitychange)는 그대로다. views-routing 2,195줄에서 2,011줄로.
  - PR2: 데이터를 받는 함수(loadBooks, Version, Chapter, Prologue)와 booksCache, appVersion 캐시를 `js/app/data-fetch.js`로 떼어 냈다. 다른 모듈에 의존하지 않는 모듈(leaf)이다. 내부 호출은 명시적 import로 바꾸고, 바깥 호출자를 위한 facade는 남겼다. views-routing 2,011줄에서 1,942줄로.
  - PR3: 탭의 활성 상태와 미끄러지는 표시(`syncTabBarActive`, `positionTabIndicator`)를 `js/app/tabbar.js`로 합쳐 탭 바 코드를 한곳에 모았다. route()는 `window.syncTabBarActive` facade로 호출한다. tabbar와 views가 서로를 호출하기 때문이다. views-routing 1,942줄에서 1,831줄로.
  - PR5a: 라우팅(parsePath, navigate, route, 페이지 메타, 스크롤 추적, 링크 클릭과 popstate 리스너)을 `js/app/routing.js`로 떼어 냈다. route()가 호출하는 화면 그리기 함수 여덟은 views-routing에서 명시적으로 import한다(한 방향). search, bookmark, settings, citations는 서로 호출하므로 facade를 남겼다. views-routing 1,831줄에서 1,354줄로(2,389줄에서 −43%).
  - PR5b: route()가 오버레이 열네 개를 닫던 코드(12 `closeIfOpen`과 설정, 장 팝오버)를 `js/app/overlay.js`의 `closeAllOverlays()` 하나로 줄였다. createOverlay가 만든 오버레이를 목록(registry)에 등록해 두고, 열린 것만 닫으며 화면에서 제거된 것은 목록에서 지운다. 그래서 routing이 여섯 모듈의 닫기 함수를 직접 알 필요가 없어졌다.
  - 남은 PR5c(registerView 역전)는 **비용이 효용보다 커서 보류를 권한다**. 자세한 것은 아래 「남은 일」의 known-issues §2.1에 있다.
  - **bookmark.js 분할(따로 진행, 완료)**: 3,578줄을 네 모듈로 나눴다.
    - 모달 7종(확인, 장 삭제, 새 폴더, 콤보박스, 저장과 편집, 합치기, 가져오기, 이동 선택기)을 `bookmark-modals.js`로 옮겼다. 그리기 함수를 밖에서 넘겨받게 해(의존성 주입) 모달과 그리기가 서로를 호출하지 않게 했다. Escape는 `closeTopmostModal` 하나가 맨 위 모달부터 닫는다.
    - DOM을 쓰지 않는 로직은 `bookmark-core.js`로, 절 표기는 `verse-spec.js`(다른 모듈에 의존하지 않는 모듈)로 옮겼다. 그래서 `bookmark.js`는 **2,198줄(−38%)**이 됐다.
    - 이동 모달은 선택 상태(`_bmSelected`)를 직접 읽던 것을 `openMoveModal({excludeFolder,onPick})`처럼 값을 넘겨받게 바꿨다. 선택 로직은 원래 자리에 남겼다.
    - 마지막으로, 아무도 호출하지 않게 된 `window.close*Modal`과 QUERY facade, 쓰지 않는 import를 grep과 로드 검사로 확인한 뒤 지웠다.
  - **2라운드(2026-06-11)에서 마저 나눴다.** 제스처, 선택 삭제, 절 선택, ⋯ 메뉴, 트리 그리기를 `bookmark-{gestures,select,verse-select,menu,tree}.js`로 떼어 냈다. 그래서 `bookmark.js`가 **589줄**(처음 3,578줄보다 −84%)이 되고, 드로어와 헤더를 조율하는 일만 남았다. 이 과정에서 `views-routing.js`는 없어지고 `routing.js`, `views.js` 등으로 나뉘었다.
  - 남은 것은 PR5c 하나이고, 그것만 따로 진행하는 것은 보류한다. 자세한 것은 [ADR-034](../decisions/034-views-routing-second-split.md)의 개정에 있다.
- **첫 화면에 쓰지 않는 모듈을 부팅 뒤에 받는 일은 하지 않는다** (사용자 결정 2026-12-03, PR #780을 닫음).
  - 검토한 것: 부팅 때 실행하는 JS는 주석을 뺀 배포 사본으로 38개, 489KB다. 가장 큰 검색 모듈(`js/app/search.js`, 83KB)을 `index.html`의 태그에서 빼고, 검색 화면에 처음 갈 때 라우터가 `import()`로 받게 했다. 교회력 모듈을 그 화면에 처음 갈 때 받는 것(ADR-038 §2)과 같은 방식이다.
  - 잰 효과: 부팅 때 실행하는 JS가 82KB(17%) 줄었다. 휴대폰 크기에 CPU를 4배 느리게 한 Chromium에서 장을 처음 여는 시간이 900ms에서 869ms로 31ms 줄었다. 성서 목록은 처음 열 때 3ms, 다시 열 때 21ms 줄었고, 다시 여는 장은 잴 때마다 -3ms에서 +36ms로 흔들렸다. 다른 후보(Drive 동기화 모듈 다섯, 설치 안내, 북마크 모아 읽기)는 검색을 뺀 뒤 더 빼도 2-4ms로 측정 오차 안이었다.
  - 하지 않는 까닭: 이득에 비해 늘어나는 코드와 경계 상황이 크다. 모듈이 오기 전에 큰 화면의 검색 칸에서 확정한 검색을 붙잡아 두는 처리, 모듈을 받지 못한 검색 화면, 검색 결과가 여는 장(`?hl=`)에서 모듈을 함께 받는 일, 모듈이 오기 전에는 없는 `window` 이름을 모두 새로 다뤄야 했다. 모듈 파일을 읽는 일은 브라우저가 화면을 그리는 스레드 밖에서 하므로, 크기가 준 만큼 시간이 줄지 않는다.
  - 부팅을 빠르게 하려면 다른 곳을 본다. 첫 본문까지 실행한 JS는 화면 그리기(`js/app/views.js`, 약 95ms), 탭 바(`js/app/tabbar.js`, 약 50ms), 탭 기록(`js/app/tab-history.js`, 약 28ms)이 대부분이었고, 늦게 받을 후보 모듈은 하나에 3-6ms였다(CPU 프로파일).
  - 다시 볼 조건: 실제 기기에서 첫 화면이 느리다는 보고가 있을 때, 첫 화면에 쓰지 않는 모듈이 크게 자라 부팅 때 실행하는 시간에서 뚜렷한 몫을 차지할 때. 설계(ADR-067 초안), 측정 방법과 표는 닫은 PR #780의 원장과 남겨 둔 브랜치 `perf/lazy-boot-modules`에 있다. ADR-067 번호는 쓰지 않았다.
- **보안 헤더 6종 통합** (2026-05-08). nginx의 server 수준 설정 조각(snippet)으로, dev와 prod 두 vhost에 모두 적용했다. `common-bible-server/nginx/security-headers.example.conf`를 본다.
- **구글 애널리틱스 측정 ID는 `G-2Q4SRGVNQN`이다** (2026-11-23). 애널리틱스 관리 화면의 웹 스트림 「공동번역성서」(`https://bible.anglican.kr`, 스트림 ID 14348950825)의 것이다. `index.html`의 태그 주소와 `js/gtag-init.js`의 `config` 두 곳에 같은 값을 적는다. 지금은 3.x의 `viamedia.anglican.kr`과 2.4.x의 `bible.anglican.kr`이 같은 측정 ID를 쓴다. 새 주소의 스트림과 보고서 설정은 사용자가 정한다(ADR-114 §6). 2026-05-05부터 이 값으로 되돌린 버전을 운영에 낼 때까지는 두 곳이 `G-CWVVPW11TE`여서 이 스트림에 데이터가 오지 않았다(원장 `docs/changes/2026-11-23-analytics-measurement-id.md`).
- **이 측정 ID의 속성은 구글 시그널이 켜져 있다** (사용자 결정 2026-11-24). 구글 태그가 연령대, 성별, 관심 분야 보고서를 위해 `analytics.google.com`, `stats.g.doubleclick.net`, `www.google.co.kr`로도 요청을 보내고, CSP가 이 주소들을 허용하며 `privacy.html`이 그 사실을 밝힌다. `js/gtag-init.js`에서 시그널을 끄거나 측정 ID를 바꾸면 CSP와 `privacy.html`을 함께 맞춘다(`architecture.md` 「보안 모델」의 CSP 줄, 원장 `docs/changes/2026-11-24-csp-google-signals.md`).
- **방문 기록(구글 애널리틱스)**. 앱이 화면마다 방문을 1건 보낸다.
  - 화면을 다 그리고 문서 제목을 정한 뒤, 브라우저가 한가할 때 보낸다(`routing.js`의 `trackPageView`). 제목은 그 화면의 문서 제목이고 주소는 그때의 주소 전체다. 전례독서의 주소와 세례명 줄, 축성일 화면의 제목은 아래처럼 가린다. 둘 다 화면을 다 그린 때 읽어 두므로, 보내기 전에 다음 화면으로 옮겨도 앞 화면의 방문은 앞 화면의 것이다(2026-12-02, known-issues §76). 보내기 전에 업데이트로 다시 불러오면 그 직전에 바로 보낸다(2026-12-07, `flushPageViews`). 다시 불러온 페이지는 그 화면의 방문을 보낸 것으로 보기 때문이다(ADR-067 §4). 그 기억을 적지 못했으면(저장소가 막힘) 다시 불러온 페이지가 보낸다. `route()`의 모든 갈래와 실패 화면이 호출하므로 첫 화면, 링크로 옮긴 화면, 뒤로 가기와 앞으로 가기, 실패 화면이 모두 1건이다. 화면을 그리며 주소를 고치는 경우(절 범위를 장 끝으로 자르기, 트랙 적기, 검색의 구절 바로 열기)도 고친 주소로 1건이다.
  - 연속 재생이 듣는 장을 따라 화면을 옮길 때는 방문을 보내지 않는다(`routing.js`의 `replaceRoute`, `topics/audio.md` 「화면이 따라간다」). 사용자가 연 화면이 아니다. 그 장을 그리지 못해 성서 화면의 실패 화면이 되어도 보내지 않는다(2026-12-11, `showBibleFailure`가 `route`의 `pageView`를 따른다).
  - 구글 태그는 첫 화면을 스스로 보내지 않는다(`gtag-init.js`의 `send_page_view: false`). 기본값대로 두면 화면을 그리기 전의 제목(「Via Media」)과 처음 연 주소로 1건을 더 보낸다.
  - 모든 기록에 앱을 연 방식(`display_mode`)을 싣는다(사용자 결정 2026-12-31). 홈 화면에 설치한 앱이면 `standalone`, 브라우저면 `browser`다. 구글 태그는 이 둘을 구별하지 않는다. 페이지를 열 때 한 번 정하므로, 탭에서 연 채로 설치해 앱 창으로 바뀌어도 다시 불러올 때까지 `browser`다. `gtag-init.js`의 `config`에 두어, 방문 기록과 태그가 스스로 보내는 기록(스크롤 등)에 함께 실린다(진짜 태그로 확인, 원장 `docs/changes/2026-12-31-analytics-display-mode.md`). 보고서는 애널리틱스 관리 화면의 맞춤 측정기준 「여는 방식」(이벤트 범위)으로 읽는다. 같은 측정 ID를 쓰는 2.4.x(bible.anglican.kr)는 이 값을 싣지 않으므로, 보고서에서 그 기록은 값이 없는 것(`(not set)`)으로 나온다. 비율을 낼 때는 호스트 이름을 `viamedia.anglican.kr`로 거른다. 이름을 바꾸면 맞춤 측정기준과 `privacy.html`의 1-2, 3을 함께 맞춘다. 아이폰의 홈 화면 앱은 Safari와 저장소가 달라, 같은 사람이 둘 다 쓰면 사용자가 둘로 세어진다.
  - 주소가 바뀔 때 태그가 저절로 보내는 기록(애널리틱스 관리 화면의 Page changes based on browser history events)은 위 측정 ID의 스트림에서 꺼 두었다(pitfalls §43). 그래서 화면을 옮기지 않고 주소만 바꾸는 일(캘린더 목록이 스크롤이 멈출 때 적는 위치)은 방문을 보내지 않고, 캘린더 목록도 평범한 `history.replaceState`를 쓴다. 이 설정을 다시 켜거나 설정이 켜진 스트림으로 측정 ID를 바꾸면 화면을 옮길 때마다 1건, 목록의 스크롤이 멈출 때마다 1건이 더 기록된다.
  - 업데이트로 다시 불러온 화면은 방문을 다시 보내지 않는다(사용자 결정 2026-12-03, ADR-067 §4). 다시 불러오기 직전에 적는 기억(`bible-update-restore`)에 그 화면을 이미 그려 방문을 보냈는지(`seen`)를 함께 적고, 다시 연 화면의 주소가 같으면 `trackPageView`가 한 번 건너뛴다(`tab-history.js`의 `takeUpdateReopen`). 링크로 간 화면을 받는 동안 다시 불러왔으면 보내지 않은 방문이라 1건을 보낸다. 손으로 한 새로 고침은 기억이 없어 전처럼 1건이다.
  - **방문 기록에서 소속교회와 세례명을 가린다**(ADR-041 §8). 세례명 줄과 축성일을 연 방문이 그날 다른 사람의 방문과 같게 한다. 화면의 주소와 문서 제목은 그대로다.
    - 주소: 전례독서 주소(`/lectionary`, `/lectionary/…`)에서 `obs`, `track`, `set`, `collect`를 뺀다(`masked-address.js`의 `pageViewAddress`. `gtag-init.js`와 `routing.js`가 함께 쓴다. 라우터가 애널리틱스 파일을 가져오면 차단기가 그 파일을 막거나 그 파일이 실패할 때 앱 전체가 뜨지 않아 따로 둔다). 다른 값(`office`, `rite`, 「또는」의 칸 등)은 차례 그대로 남고, 다른 화면의 주소는 받은 그대로다.
    - 제목: 세례명 줄이나 축성일을 연 화면(`privateSelection`)은 문서 제목이 「전례독서」이고, 방문 기록의 제목은 그날을 소속교회와 세례명 없이 열 때의 제목이다(「연중 3주 금요일 전례독서」). 전례독서 화면이 두 제목을 함께 돌려주고(`ViewTitle`), 라우터가 방문 기록의 제목으로 `trackPageView`에 넘긴다. 이 제목을 얻으려고 그 화면에서만 화면 모델을 소속교회와 세례명 없이 한 번 더 만든다(`lectionaryModelOf`의 `personal: false`).
    - 태그가 스스로 보내는 기록: 화면을 그릴 때마다 그 화면의 주소와 제목을 태그에 정해 둔다(`trackPageView`의 `gtag("set", …)`). 방문으로 세지 않는 화면(오디오가 넘긴 장, 업데이트로 다시 연 화면, 창 크기가 바뀌어 다시 그린 캘린더)도 정한다. 정하지 않으면 그 뒤의 스크롤과 머문 시간이 앞 화면의 주소와 제목을 싣고, 업데이트로 다시 연 세례명 줄은 문서 제목 「전례독서」를 싣는다. 앱을 열 때도 가린 주소를 먼저 정해 둔다(`gtag-init.js`). 태그가 이 값을 스크롤과 머문 시간 기록에 쓰는지는 e2e가 태그를 막아 확인하지 못했고, 대기열(`dataLayer`)에 쌓인 명령만 본다.
    - 보고서에서는 어느 전례일, 트랙, 독서 세트를 골랐는지 주소로 가릴 수 없다. 고른 전례일의 이름은 제목에 남는다.
  - 테스트: 유닛(`gtag-init.test.js`. 첫 화면 설정, 앱을 연 방식, 두 곳의 측정 ID가 같은지, 가린 주소, 앱 모듈이 애널리틱스 파일을 가져오지 않는지. `routing.test.js`의 `trackPageView`), e2e(`test_lectionary_view.py`의 축성일과 세례명 방문 기록, `test_navigation.py`의 방문 기록. 구글 태그 대신 흉내를 실어, 링크와 뒤로 가기와 `route()`의 갈래마다 처음 연 화면에서 앱이 보내는 것을 세고, 업데이트로 다시 불러온 화면이 보내지 않는 것을 본다).
  - e2e는 구글 애널리틱스로 요청을 보내지 않는다(2026-11-24). e2e가 띄우는 Chromium이 구글 태그와 그 요청이 가는 주소의 이름을 풀지 못해(`tests/e2e/conftest.py`의 `ANALYTICS_HOSTS`), 화면의 태그 요청이 바로 실패하고 앱은 `gtag-init.js`의 대기열(`dataLayer`)에만 쌓는다. 환경 변수나 브라우저를 띄우는 인자로 프록시를 정한 기기에서도 그 주소들은 프록시를 거치지 않아 같은 자리에서 실패한다. e2e는 시작할 때 이 차단이 듣는지 한 번 확인하고, 듣지 않는 기기(운영체제의 프록시 설정 등)에서는 멈춘다. 막는 주소는 `index.html`의 CSP가 허용한 구글 주소를 와일드카드까지 모두 덮어야 한다. CSP에 구글 주소를 더하면 그 목록에도 더한다(`test_analytics_guard.py`가 견준다). 릴리스 전의 CSP 점검(`tools/csp`)은 정책을 실제 요청으로 확인하는 도구라 구글에 진짜 요청을 보낸다.
- **가까운 교회 찾기의 지도는 따로 된 문서에서 네이버의 스크립트를 실행한다**(2026-12-26, ADR-111 §4). 앱의 문서는 네이버의 스크립트를 실행하지 않는다. `js/app/church-map.js`가 지도 문서 `js/map/map.html`을 sandbox 프레임(`allow-same-origin` 없음)으로 넣고, 메시지 채널로만 주고받는다. 지도 문서는 `js/` 아래에 둔다. 서버의 앱 배포 목록은 dev와 `release/3.0`의 빌드가 함께 쓰므로 맨 위의 새 파일은 dev의 빌드를 멈추게 한다. 같은 출처의 새 문서를 더할 때도 이 점을 본다. 네이버의 Client ID는 공개 저장소에 두지 않고 비공개 데이터 저장소의 `lectionary/map-config.json`에서 앱이 읽어 지도 문서에 넘긴다(배포된 사이트에서는 보이는 값이다). Client Secret은 어디에도 없고, `church-map-protocol.test.js`가 키를 적은 듯한 파일을 막는다. 지도 문서의 스크립트는 일반 스크립트(모듈은 출처가 없는 프레임에서 CORS로 막힌다)라 앱의 모듈과 파일을 함께 쓰지 못하고, 메시지의 표를 두 파일에 두고 유닛(`church-map.test.js`)이 같은지 본다. 찾기 화면(`churches.js`)이 `setChurchMap(mountChurchMap)`으로 잇는다.
- **서버 의존을 최소화한다**(사용자 결정 2026-12-25, ADR-001 「서버 의존의 범위」). 「서버에 의존하지 않는다」를 바꿨다. 화면은 브라우저가 그리고, 서버의 프로그램이 필요한 기능은 ADR로 정한 것만 둔다. 지금 정한 것은 전례독서 알림 하나다(ADR-109, 구현 대기). 지금 서버가 하는 일은 정적 파일을 내주는 것과 OAuth 토큰 요청의 중계(ADR-017)뿐이다.
- **모노레포 4분할** (2026-05-11, ADR-020). 앱, 데이터, 오디오, 서버의 네 저장소로 나눴다. data는 본 저장소의 `data/`에 서브모듈로 붙고, audio는 data 안에 다시 서브모듈로 붙는다(nested). server는 따로 clone한다.
- **`books.json`은 미리 받기와 `pre-fetch.js`가 한 요청으로 받는다**(2026-12-02, ADR-007 §5). `index.html`의 미리 받기 링크(`<link rel="preload" as="fetch">`)에는 `crossorigin`이 없고, `pre-fetch.js`의 `fetch()`는 no-cors와 자격 증명 `include`로 같은 요청을 보낸다. 둘이 다르면 WebKit과 Chromium이 파일을 한 번 더 받는다(known-issues §13.5 해소). 같은 출처의 no-cors 응답은 그대로 읽힌다.

## 결정

- ADR-001 「SPA 아키텍처 선택」
- ADR-018 「app.js 모듈 분할」
- ADR-019 「ESM 모듈 시스템 채택」
- ADR-034 「뷰·라우팅·북마크 2차 분할」
- ADR-012 「TypeScript 점진 도입」
- ADR-013 「클라이언트 JS 유닛 테스트 전략」
- ADR-004 「데이터 파이프라인 테스트 전략」
- ADR-015 「클라이언트 스토리지 전략」
- ADR-020 「모노레포 4분할」
- 모듈 지도는 `architecture.md` §4와 부록 B, 테스트 규약은 `tests/README.md`에 있다.

## 함정

### pitfalls §16 — 모듈이 처음 실행될 때 쓰는 `window.X`가 아직 없을 수 있다, 모듈을 싣는 순서 때문이다

index.html은 모듈(`<script type="module">`)을 적힌 순서대로 실행한다. 어떤 모듈이 **처음 실행될 때(init, 최상위 코드)** 다른 모듈이 `window.X`로 내놓는 함수를 쓴다고 하자. 그 함수를 정의하는 모듈이 **뒤에** 로드된다면, 그때는 아직 `undefined`다. 한 번 확인하고 바로 그만두면(bail), 나중에 함수가 정의돼도 다시 시도하지 않아 그 상태가 영영 비어 있게 된다.

**사례:**
- `53cb24d`(#246): search.js는 부팅할 때 `ensureAliasMap()`으로 `_aliasMap`을 미리 만든다. 검색창에 친 `in:<별칭>`을 책 칩으로 바꿀 때 쓰는 표다. 그런데 이때 쓰는 `window.loadBooks`(data-fetch.js)는 search.js보다 *뒤*에 불러오는 모듈이라, 미리 만드는 시점에는 undefined였다. `if (typeof window.loadBooks !== "function") return`으로 바로 그만두어 `_aliasMap`이 영영 null로 남았다. 그래서 `사랑 in:요한`을 쳐도 책 칩으로 바뀌지 않고 글자 그대로 남았다. 원인은 이렇다. 별칭을 칩으로 바꾸는 처리를 동기 방식으로 고치면서, 입력을 확정할 때 하던 `await ensureAliasMap()`을 부팅 때 미리 만드는 쪽으로 옮겼고, 그때 모듈 순서에 대한 가정이 깨졌다.

**규칙:**
- 처음 실행될 때 쓰는 `window.X`가 **뒤에 불러오는 모듈**의 것인지 확인한다. 그렇다면 한 번 확인하고 그만두지 말고, 정의될 때까지 잠깐 기다렸다가 진행하거나, 실제로 쓰는 때(이벤트나 확정 처리)로 미룬다.
- 이런 순서 문제는 **유닛 테스트로 잡히지 않는다.** 유닛 하네스(vm)가 `window.X`를 미리 스텁해 두기 때문이다. 실제 모듈 순서로 불러오는 브라우저 스모크로 확인한다.

### pitfalls §27 — 일부 파일의 타입 검사가 조용히 꺼져 있었다, `// @ts-check`가 문 뒤에 있어서다 (2026-10-17)

타입 검사(TypeScript)는 코드에 선언한 자료의 모양(타입)과 실제 쓰임이 맞는지 미리 확인한다. 예전에는 검사를 파일마다 `// @ts-check`로 켰다(`checkJs: false`). 그런데 그 지시문 앞에 `"use strict";` 같은 문(statement)이 있으면, TypeScript가 지시문을 읽지 않고 그 파일을 **오류 없이** 검사에서 뺐다. 앞에 주석만 있는 것은 괜찮았다. 그래서 `npm run typecheck`가 0이어도 그 파일은 검사받지 않은 것이었고, CI는 타입 검사를 돌리지도 않았다. 검사 밖에서는 `js/types.d.ts`의 선언이 실제 데이터나 코드와 어긋나도 아무도 모른다. 2026-10-17(PR #353 리뷰)부터는 `checkJs: true`로 `js/` 전체를 기본으로 검사하고, 필수 CI 「Unit tests」 잡이 타입 검사를 돌린다(ADR-012).

**사례:**
- `lectionary.js`(#346): 975줄이 검사 밖이었다(원장 `docs/changes/2026-10-12-lectionary-view.md` 3회차 ①).
- 22개 파일(2026-10-15 발견, `known-issues.md` §7): 묶음 ① 16개를 켜자 오류가 44건(원장 `docs/changes/2026-10-17-typecheck-batch-1.md`) 나왔다.
  - `BookEntry.division`에 데이터의 `"liturgical"`(전례시편, 송가)이 없었다.
  - `BibleVerse.chapter_ref`는 데이터가 정수인데 선언은 `string`이었다.
  - `AppStorage`에 `loadCiteShow`와 `saveCiteShow`가, Window에 네임스페이스 객체 다섯이 빠져 있었다.
  - `parsePath()`의 전역 선언은 `any`였다.
  - 그 자체로 실행 결함은 아니었지만, 선언을 믿고 짠 새 코드가 틀릴 자리였다.
- 같은 묶음: JSDoc 블록과 함수 사이에 `const` 하나가 끼어, 매개변수 타입이 함수에 붙지 않았다(citations.js `wrapNoteAnchorsInArticle`). 또 `@param {T} [이름] — 설명`처럼 대괄호 이름 바로 뒤에 줄표를 쓰면, TS가 「Invalid character」(TS1127)로 읽었다.
- 같은 묶음의 리뷰: `division` 타입에 `"liturgical"`을 넣어 선언은 바로잡았다. 하지만 그 값으로 경로를 만드는 곳(`` `/${effectiveDivision(book)}` ``, 헤더의 집 단추와 탭 바의 홈)은 그대로라, 전례시편과 송가에서는 없는 주소 `/liturgical`로 갔다(main부터). 타입 검사는 문자열을 이어 붙이는 것을 막지 않는다.
- 묶음 ②(`views`, `search`, 2026-10-18, 원장 `docs/changes/2026-10-18-typecheck-batch-2.md`): `appendVerses`가 `chapter`를 null 기본값으로 받아 `findParallelsStartingAt(…, chapter)`에 넘겼다. 받는 쪽은 `currentChapter`가 `undefined`일 때만 장 비교를 건너뛴다. 그래서 null이 오면 모든 범위가 장 비교 대상이 되어 ※(병행 본문) 표시가 모두 빠진다. 병행 본문을 넘기는 호출부(장 화면)는 장 번호를 늘 함께 넘겨서 아직 이 문제가 생기지 않았다. `number | null`을 `number | undefined` 자리에 넘긴다는 타입 오류가 이 어긋남을 드러냈다.
- 묶음 ③(북마크 모듈 넷, 2026-10-18, 원장 `docs/changes/2026-10-18-typecheck-batch-3.md`): 함수와 떨어진 JSDoc이 둘 더 나왔다.
  - `openMergeDialog`의 블록 아래에 `const mergeOverlay`가 끼어, 블록이 오버레이 선언에 붙었다. 그래서 `fallbackContext = null`이 `null` 타입이 되어, `{ bookId, chapter }`를 넘기는 호출에서 타입 오류가 났다.
  - `renderBookmarkTree`의 블록은 다른 함수(`_buildEmptyState`) 위에 있어 TS8024(「`target`이라는 매개변수가 없다」)로 드러났다.
  - 객체 리터럴로 만든 네임스페이스 객체 `window.appBookmark`의 선언(`AppBookmark`)은, verse-spec.js로 옮겨 간 함수 넷을 그대로 들고 실제 멤버 스물 가운데 열셋을 빠뜨린 채였다. 읽는 곳이 없어 아무도 몰랐다.

**규칙:**
- 검사에서 빼는 파일은 첫 줄(어떤 문보다 앞)에 `// @ts-nocheck`를 두고, 같은 줄에 이유와 고칠 곳을 적는다. 고치는 PR이 그 줄을 지운다. 그 줄을 문 뒤에 두면 무시되어 파일이 검사되고 오류로 드러난다. 그래서 빼는 쪽의 실수는 조용히 지나가지 않는다(ADR-012 「파일 헤더」).
- 검사 장치는 「켜는 쪽」이 아니라 「빼는 쪽」을 명시하게 두고, 필수 CI에서 돌린다. 꺼진 줄 모르는 검사가 가장 비싸다. 설정이나 네임스페이스 객체의 반환 타입을 바꿀 때는 타입 오류를 일부러 하나 넣어, 그 파일에서 잡히는지 본다.
- `window`에 등록하는 네임스페이스 객체(`window.appX = (() => { … })()`)의 IIFE에는 `@returns {AppX}`를 단다. 그러면 인터페이스에 없는 멤버가 받는 쪽이 아니라 정의한 자리에서 오류로 드러난다. 객체 리터럴로 만든 네임스페이스 객체(`const appX = { … }`)에는 `@type {AppX}`를 단다.
- JSDoc 블록과 그 함수 사이에 다른 선언을 두지 않는다. 블록은 바로 다음 선언에 붙는다. 매개변수 이름이 맞지 않으면 TS8024로 드러나지만, 이름이 우연히 같거나 다음 선언이 `const`면 조용히 엉뚱한 곳에 붙는다(묶음 ①과 ③에서 세 번).
- 데이터 모양의 타입을 고칠 때는 파이프라인(`data/src/parser.py` 등)의 필드 타입과 실제 JSON을 함께 대조한다. 타입을 넓혔으면(새 값), 그 값을 **쓰는 곳**이 새 값을 다루는지 `grep`으로 함께 본다. 경로, 화면에 보이는 문자열, 표의 색인이 그런 곳이다.
- 선택 매개변수(`@param {T} [x]`)는 `undefined`만 「없음」으로 받는다. 넘기는 쪽이 null을 「없음」으로 쓰면, `!== undefined`로 구분하는 받는 쪽과 조용히 어긋난다. 넘기는 쪽의 null 기본값을 없애거나 받는 쪽을 `!= null`로 맞추고, 두 쪽의 타입을 그대로 적어 검사가 잡게 한다.

### pitfalls §39 — 함수를 다른 모듈로 옮기면 facade, 네임스페이스 객체, export 세 곳과 숨은 참조를 함께 정리한다 (2026-06-08 · 06-11)

`js/app/` 모듈에서 함수를 다른 파일로 옮길 때, 그 이름은 보통 세 곳에 나온다. `window.X = X` facade, `appX` 네임스페이스 객체(`const appBookmark = { X, … }`), ESM `export { X, … }` 블록이다. 셋을 모두 옮기거나 지워야 한다. 2026-06의 기록이다. 그 뒤 타입 검사를 모든 js 파일에 기본으로 켰지만(pitfalls §27, #353), 같은 사각지대가 지금도 있는지는 확인하지 않았다.

**사례:**
- 2026-06-08 verse-spec 분리: 옮긴 함수가 `export {}`에 남았다. 그 이름이 `types.d.ts`에 전역으로 선언돼 있어 tsc는 통과했다. 하지만 브라우저의 ESM은 `export {name}`에 모듈 안의 바인딩을 요구해서, `Uncaught SyntaxError: Export 'name' is not defined in module`로 모듈을 만들지 못했다. 앱 전체가 뜨지 않았고, e2e는 모두 시간 초과로만 보여 원인이 드러나지 않았다.
- 2026-06-11 bookmark-tree 분리(PR5): 새 모듈에서 import 8개(`setRenderPathname`, `saveBookmarks`, `openSaveModal` 등)를 통째로 빠뜨렸는데, tsc와 worker tsc가 모두 통과했다. 이 이름들이 전역으로 선언돼 있어 tsc는 전역으로 읽었지만, 실행하면 `ReferenceError`가 났다.
- 2026-06-11 bookmark-gestures 분리(#275, #276에서 고침): 옮긴 모듈에서 export하지 않은 헬퍼(`_isDescendant`)를 원래 파일의 `_moveSelectedToFolder`가 그대로 호출했다. tsc, 유닛, 로드 스모크 모두 잡지 못했다. 폴더를 폴더로 옮기는 경로가 실행되지 않았기 때문이다.

**규칙:**
- tsc 통과는 import가 빠짐없다는 뜻이 아니다. 모듈을 나누는 PR은 두 가지로 검증한다. 하나는 playwright 로드 스모크다. 페이지를 연 뒤 `pageerror`를 모으고 `#app`이 그려졌는지 확인한다. 다른 하나는 조건 경로를 실제로 실행하는 상호작용 e2e(편집, 삭제, 모달, 폴더 이동)다.
- 의존 관계는 정해 둔 후보 목록으로 찾지 않는다. 옮기는 모듈의 export 전체를 그 본문에서 grep해 찾는다.
- 공개 이름뿐 아니라 옮기는 파일의 모든 정의(특히 `_`로 시작하는 내부 헬퍼)를 원래 파일의 남은 코드에서 grep해, 남은 참조가 없는지 본다.

## 남은 일

### 런타임 외부 라이브러리를 들일 수 있게 하고, 그 대신 SBOM을 관리한다 (사용자 결정 2026-12-12)

- 지금은 런타임 의존성이 없다(`package.json`의 설명, ADR-001, ADR-012). 개발 도구(typescript, terser, acorn)만 버전을 고정해 둔다. 유닛 시험도 Node 내장만 쓴다(ADR-013).
- 사용자가 이 원칙을 느슨하게 하기로 했다. 계기는 드라이브 동기화 재설계에서 CRDT 엔진(Automerge, Yjs, Loro, TinyBase 등)을 검토하게 된 것이다(`archive/research/2026-12-drive-multi-device-sync/`).
- 대신 들인 라이브러리를 소프트웨어 구성 목록(SBOM)으로 관리한다. 처음으로 런타임 라이브러리를 들이는 PR에서 새 ADR로 정할 것: SBOM 형식(CycloneDX나 SPDX)과 만드는 때, 버전 고정과 잠금 파일, 라이선스 확인, 알려진 취약점 검사(CI), 빌드 없이 내려보낼지(파일을 저장소에 두고 무결성 값 붙이기) 묶어 보낼지, 서비스 워커의 미리 받을 목록과 CSP, 갱신 주기. ADR-001, ADR-012, ADR-013과 `package.json`의 설명을 함께 고친다.

### known-issues §2.1 — PR5c, 화면 등록 방식(`registerView`)으로 바꿀지 (2026-06-08 검토)

`registerView`는 라우터가 화면 모듈을 직접 호출하는 대신, 각 화면 모듈이 자기 화면을 그리는 함수를 라우터의 목록(registry)에 등록하게 하는 방식이다. 호출하는 방향이 뒤집히므로 dispatch 역전이라고 불렀다.

결론: **그것만 하는 PR로는 하지 않는다. Phase 2 라우트를 더하거나 설정 화면을 다시 짤 때 함께 한다.**

**전제 (실측)**
- PR5a 이후 routing.js는 search, bookmark, settings를 ESM import하지 않고 `window` facade로 호출한다. 그래서 **모듈끼리 import가 순환하는 문제(사이클)는 이미 없다.** registerView가 고칠 구조 문제(순환 import, 로드 순서, tsc 오류)는 없고, 남은 것은 전역 이름을 거치는 *논리적* 결합뿐이다.
- routing이 다른 모듈을 호출하는 곳은 9개다. 화면을 그리는 함수 3-4개(`renderSearchResults`, `renderSearchView`, `renderBookmarksView`, `renderSettingsView`)와 흐름을 조율하는 도우미 5개(`consumeSearchAutoNavigate`, `isMobile`, `openBookmarkDrawer`, `exitVerseSelectMode`, `exitBookmarkSelectMode`)다. registry는 화면을 그리는 함수만 대상이고, 도우미와 분기 로직은 그대로 남는다.
- 반대 방향 호출은 **search가 routing을 호출하는 21회**, bookmark 5, settings 3이다. 결과를 누르면 `navigate()`, 다시 그릴 때 `route()`, 확인할 때 `parsePath`/`routeSeq`를 호출하는 것이라 없앨 수 없다.

**핵심 반론: registerView는 순환을 끊지 못한다.** routing이 search를 호출하는 한 방향만 뒤집을 뿐이다. search가 routing을 호출하는 21회는 검색의 본질(결과가 라우팅을 일으킨다)이라 그대로 남는다. 그래서 「순환을 끊는다」는 이유가 서지 않는다.

**두 가지 방식**
- **얕은 방식**(`window.renderXView()`를 `registry[view]()`로 바꾸기): 비용은 낮지만 효용이 거의 없다. facade를 registry 조회로 바꿀 뿐이고, 도우미와 분기, 반대 방향 호출은 그대로다. → **하지 않는다.**
- **깊은 방식**(각 화면 모듈이 route 처리 전체를 등록하고, route는 `await registry[view](parsed, ctx)`만 한다): 비용이 크다. 검색 분기(검색어가 있을 때와 없을 때, 자동 이동, 필터, 데스크톱과 모바일, `_routeSeq` 검사, recordPath)를 옮겨야 한다. 함께 쓰는 `context` 객체를 설계하고, 성경 본문 화면을 처리하고, 메타와 런치 스크린과 분석 호출을 여러 곳으로 나눠야 한다. 위험도 높다. 가운데서 조율하던 일이 흩어져, 일관성과 검색 자동 이동 흐름이 약해진다. 효용은 **로드맵 확장성**이다. Phase 2-4의 새 라우트가 스스로 등록하면 route()를 고치지 않아도 된다. 다만 앞으로 생길 화면이 단순한 처리 함수일 때만 효용이 크다. 지금 화면들은 단순하지 않으므로, 지금의 세 화면만 보고 추상화를 정하는 것은 이르다(YAGNI, 지금 필요하지 않은 것은 만들지 않는다).

**권고 (언제, 어떻게)**
1. 얕은 registry는 하지 않는다(효용이 없다).
2. 깊은 registry만 하는 PR은 보류한다. 지금 세 화면에는 이르고, 위험이 효용보다 크다.
3. **계기에 맞춰 한다.** (a) **Phase 2(기도서) 라우트를 더할 때**: 네 번째 화면이 추상화를 정당화하는 자연스러운 계기다. (b) **설정 화면을 다시 짤 때**: settings 분기가 어차피 바뀌므로, 그 PR에서 settings부터 registry 처리로 조금씩 도입한다.
4. **위험이 없는 사전 작업(지금 할 수 있고, registerView와 무관)**: route()의 분기마다 되풀이되는 `dismissLaunchScreen()`, `updatePageMeta()`, `trackPageView()` 호출을 route() 안의 마무리 도우미 하나로 모은다. 각 분기는 `{title, description}`만 돌려준다. 모듈 경계가 바뀌지 않아 위험이 없고, 깊은 registry에서 쓸 context 설계의 바탕이 된다.

- **known-issues §7.1** **서비스 워커 `sw.js`는 어느 타입 검사 설정(tsconfig)에도 들지 않는다**(2026-10-17 발견, main부터).
  - `tsconfig.json`의 `include`는 `js/**`이고 `tsconfig.worker.json`은 `js/search-worker.js` 하나라서, 루트의 `sw.js`(396줄)는 검사 밖이다. `checkJs: true`도 `include` 밖의 파일에는 적용되지 않는다.
  - WebWorker lib 설정으로 다시 검사해 보면 오류가 40건, 셋으로 나뉜다.
    - 이벤트가 `FetchEvent`, `ExtendableEvent`, `ExtendableMessageEvent`가 아니라 `Event`로 잡히는 것 23(`request`, `waitUntil`, `respondWith`, `data`, `ports`)
    - `self`가 `ServiceWorkerGlobalScope`가 아니라 `WorkerGlobalScope`로 잡히는 것 6(`skipWaiting`, `clients`, `importScripts`로 실은 `APP_VERSION`, `bibleAudioCache`)
    - 매개변수 타입 11
  - **고치는 법**: 서비스 워커 전용 설정(`include: ["sw.js"]`, WebWorker lib)을 두어 `npm run typecheck`에 한 줄을 더하고, `self`와 리스너 이벤트의 타입을 JSDoc으로 적는다. 서비스 워커는 캐시와 업데이트의 중심이므로, known-issues §6의 실기기 오프라인 확인과 함께 본다.
- **known-issues §12.4** **pitfalls §31(영어 뒤 조사 붙여 쓰기) 전에 쓴 문서에 띄어 쓴 곳이 많다**(문서). #354는 그 PR에서 쓰거나 고친 줄만 고쳤다. 머지된 원장은 고칠 수 없으므로, 나머지(정리 층 문서와 코드 주석)를 따로 한꺼번에 정리할지 정한다.
- **known-issues §12.5** **`architecture.md` §4.3 아래쪽 그림**(상태 머신, 전송, 저장 상자)의 테두리가 한글 폭 때문에 어긋나 있다. 내용은 맞다. 오래된 일이다.

### known-issues §30 — `coding-pitfalls.md`와 주제 문서의 긴 사례 고쳐 쓰기 (2026-10-24)

- **한 줄에 여러 문제를 몰아 쓴 사례를 나누고, 개발을 모르는 독자도 읽을 수 있게 고쳐 쓴다.** 사용자가 `coding-pitfalls.md` §5의 2026-10-17 사례(한 줄 559자)를 보고 정했다(2026-10-24).
  - 사례 하나에 문제가 여럿이면 하위 항목으로 나누고 항목마다 굵은 이름을 단다(pitfalls §37). 코드 이름 앞에 그 코드가 하는 일을 쓰고, 「(main부터)」 같은 개발자끼리의 말은 풀어 쓴다(pitfalls §40).
  - **범위**: 300자를 넘는 줄이 `coding-pitfalls.md`에 16개, 주제 문서에 41개 있다(2026-10-24). 이 줄들을 먼저 보고, 문제가 하나뿐인 줄은 그대로 둔다. 「(main부터)」는 정리 층 문서에 23번 나온다.
  - **순서**: 교회력 설계서와 검토 문서의 고쳐 쓰기(known-issues §24)가 끝난 뒤에 한다. 그 일은 2026-10-26에 끝났다.
  - **검증**: 사실 토큰 비교(`scripts/docs_facts_snapshot.py --kinds general --strict-counts`)에서 사라진 토큰이 0이어야 한다. 문장과 구조만 고치고 사실은 바꾸지 않는다.
- **known-issues §54** **Esc가 펼친 단추의 상태만 접어, 펼쳐진 영역과 어긋난다**(2026-11-09, PR #539 리뷰에서 찾고 전례독서 화면에서 확인).
  - 팝오버와 검색이 열려 있지 않을 때 Esc를 누르면 `app.js`의 마지막 처리가 펼친 상태(`aria-expanded="true"`)인 단추를 모두 「접힘」으로 바꾸고 그 단추로 포커스를 옮긴다. 팝업 메뉴(북마크 더 보기)를 닫으려는 처리인데, 펼치고 접는 영역의 단추도 함께 바꾼다.
  - 전례독서의 독서 카드를 펼친 채(`/lectionary/2026-06-14`) Esc를 누르면, 스크린 리더는 단추를 「접힘」으로 읽지만 카드는 그대로 보이고 단추 글자도 「접기」다(2026-11-09 확인). 북마크 폴더(트리 항목의 `aria-expanded`)도 같은 처리를 받는다(확인하지 않음). 가까운 교회 찾기의 묶음(`.church-fold`)은 2027-01-01에 예외에 넣었다.
  - 설정의 ⓘ 설명은 단추의 펼침 상태를 따르게 만들어 어긋나지 않는다(ADR-041 §7).
  - **고치는 길**(정하지 않음): 이 처리를 팝업을 여는 단추(`aria-haspopup`가 있는 단추)로 좁힌다. 북마크 더 보기 단추(`#bm-overflow-btn`)에는 `aria-haspopup`이 없어 함께 더해야 한다. 펼침 단추마다 Esc에 무엇을 할지 정해야 해서 따로 PR로 한다. 처리가 가리키는 요소(`aria-controls`)까지 숨기는 방법은 독서 카드와 폴더를 Esc에 접어 버려 쓰지 않는다.

### known-issues §62 — 향상된 측정의 스크롤 기록이 화면을 그리기 전에 나가 제목 「공동번역성서」를 싣는다 (2026-11-24)

구글 태그의 향상된 측정은 문서의 90%까지 스크롤하면 스크롤 기록(`scroll`)을 스스로 보낸다. 화면을 그리기 전의 로딩 화면은 문서가 짧아 열자마자 이 조건을 만족한다. 그래서 기록이 화면을 그리기 전에 나가고, 제목은 그때의 문서 제목인 「공동번역성서」다(2026-11-23, PR #650 작업에서 수집 요청을 보고 확인).

- **영향**: 보고서의 스크롤 기록은 어느 화면에서 났는지 제목으로 가릴 수 없고, 화면을 끝까지 읽었는지와도 상관이 없다. 방문 기록(`page_view`)은 앱이 화면을 다 그린 뒤 보내므로 영향이 없다.
- **고치는 길**(정하지 않았다): 관리 화면의 향상된 측정에서 스크롤을 끄거나, 그대로 두고 보고서에서 쓰지 않는다. 설정은 사용자가 정한다.

### known-issues §63 — 애널리틱스 설정을 끈 뒤 앱 안의 방문 기록에 실리는 이전 페이지가 처음 들어온 곳 그대로다 (2026-11-24)

주소가 바뀌면 방문을 저절로 기록하는 설정(Page changes based on browser history events)을 끈 뒤로(사용자 결정 2026-11-23, known-issues §46), 앱 안에서 화면을 옮길 때 나가는 방문 기록의 이전 페이지(`dr`)는 앱에 처음 들어올 때의 값 그대로다. 설정이 켜져 있을 때는 태그가 앞 화면의 주소로 바꿔 보냈다(2026-11-23, PR #650 작업에서 수집 요청을 보고 확인).

- **영향**: 보고서의 이전 페이지(`page_referrer`) 값이 전과 달라진다. 세션의 유입 경로가 달라지는지는 보고서로 확인하지 못했다. 세션 시작과 유입 경로는 그 페이지의 첫 수집 요청에 실린다(같은 측정).
- **고치는 길**(정하지 않았다): 운영에 낸 뒤 보고서에서 유입 경로가 달라졌는지 먼저 본다. 달라졌으면 앱이 보내는 방문 기록(`routing.js`의 `trackPageView`)에 앞 화면의 주소를 이전 페이지로 싣는 것을 검토한다.

### known-issues §65 — `tests/README.md`의 합계와 몇 줄의 건수가 실제와 다르다 (2026-11-24)

> **해소됨 (2026-12-02).** dev의 `aebeec58`(데이터 포인터 `c7d7324`)에서 파일마다 다시 셌고, #774를 합친 뒤(`479175b7`) 바뀐 세 줄을 다시 셌다. 유닛은 48파일 2,253건, e2e는 42파일 1,209건이다. 표의 줄마다 건수를 고치고, 표에 없던 세 파일(`offline-save.test.js`, `pre-fetch.test.js`, `test_layout_tiers.py`)의 줄을 더했다. 세는 방법은 `tests/README.md` 머리의 것 그대로이고, 센 명령은 원장 `docs/changes/2026-12-02-known-issues-94-101.md`. 아래는 그때의 기록이다.

`tests/README.md`의 표에 적힌 건수가 실제와 다르다. e2e는 `dev`의 `913b12a`에서 `pytest --collect-only -q`로 세었고(2026-11-24), 유닛은 데이터 서브모듈을 받은 작업 폴더에서 `node --test tests/unit/*.test.js`로 세었다(2026-11-23).

| 어디 | 적힌 값 | 실제 |
| --- | --- | --- |
| 유닛 합계 | 41파일, 1984케이스 | 41파일, 1991건 |
| e2e 합계 | 35파일, 850케이스 | 38파일, 910건 |
| `test_copy.py` | 33 | 35 |
| `test_calendar_view.py` | 95 | 108 |
| `test_a11y_axe.py` | 13 | 15 |

- **고치는 법**: 열려 있는 PR #649, #650, #651이 건수를 더 바꾸므로, 그 PR들이 머지된 뒤 한꺼번에 다시 센다. 세는 방법은 `tests/README.md` 머리에 있다(파일마다 `node --test <파일>`과 `pytest <파일> --collect-only -q`).

### known-issues §76 — 화면을 빠르게 연달아 옮기면 앞 화면의 방문이 뒤 화면의 제목과 주소로 기록된다 (2026-11-24)

> **해소됨 (2026-12-02).** `trackPageView`가 불릴 때 제목, 주소, 경로(`page_title`, `page_location`, `page_path`)를 읽어 두고, 한가할 때 그 값을 보낸다. 보내는 때와 건수는 그대로다(건수는 known-issues §77). e2e `test_navigation.py`가 보내는 때를 1초로 늦추고 `/exod`에서 100ms 뒤 `/lev`로 옮겨, 두 건이 저마다의 제목과 주소인지 본다. 고친 내용은 원장 `docs/changes/2026-12-02-pageview-calendar-hometab.md`. 아래는 그때의 기록이다.

앱은 화면을 그린 뒤 한가할 때 방문을 보낸다(`routing.js`의 `trackPageView`가 `requestIdleCallback`으로, 그것이 없는 브라우저에서는 200ms 뒤에 보낸다). 제목과 주소는 이 함수를 부를 때가 아니라 보낼 때 읽는다. 그래서 보내기 전에 다음 화면으로 옮기면, 앞 화면의 방문이 뒤 화면의 제목과 주소로 나간다. 건수는 맞고 어느 화면인지가 틀린다.

- **확인한 것**(2026-11-24, PR #650 리뷰, Chromium, 흉내 낸 태그): 보내는 시점을 400ms로 늦추고 `/exod`에서 100ms 뒤 `/lev`로 옮기면 2건이 모두 「레위기」와 `/lev`로 나갔다. 늦추지 않으면 30ms 간격으로 옮겨도 화면마다 1건이 맞게 나갔다. iOS Safari에는 `requestIdleCallback`이 없어 200ms 뒤에 보내므로 생기기 쉽다(실제 기기에서 보지는 않았다).
- 전부터 있던 동작이다. 다만 PR #650 뒤로는 앱이 보내는 것이 하나뿐인 방문 기록이다.
- **고치는 법**: `trackPageView`를 부를 때 제목과 주소를 잡아 두고, 보낼 때 그 값을 쓴다.

### known-issues §77 — 화면을 옮기지 않고 다시 그려도 방문이 1건 더 기록된다 (2026-11-24)

동기화가 지금 화면을 다시 그리거나 지금 주소의 링크를 누르면, 라우터(`route()`)가 다시 실행되어 같은 화면의 방문이 1건 더 나간다(2026-11-24, PR #650 리뷰에서 확인). 전부터 있던 동작이다.

- **고치는 길**(정하지 않았다): 같은 주소를 다시 그릴 때는 방문을 보내지 않게 한다. 다시 그린 것을 방문으로 셀지는 사용자가 정한다.

### known-issues §80 — 로컬 서버의 기본 설정에서는 서비스 워커가 설치를 끝내지 못한다 (2026-11-24)

> **해소됨 (2026-12-02).** 설치 처리기가 응답을 받는 대로 본문을 읽어 두고, 모두 받은 뒤 한꺼번에 넣게 했다(아래 「고치는 법」의 제안, 바뀐 셸 파일만 받는 변경과 함께, ADR-021 §5). 같은 로컬 서버(`serve.py`의 기본 설정)와 화면 없는 Chromium에서, 플래그 없이 dev의 `sw.js`는 전처럼 요청 3개에서 60초 넘게 멈췄고 고친 `sw.js`는 1.2초에 55개를 받아 설치를 마쳤다. 업데이트도 끝까지 갔다. 측정은 원장 `docs/changes/2026-12-02-sw-changed-files.md`. 이 고침 뒤로 e2e도 처음 방문에 워커가 설치를 마치고 화면을 넘겨받게 되어, 앱이 시험 도중에 화면을 다시 불러(`controllerchange`) 전체 e2e에서 80건이 아무 때나 실패했다. 워커를 막지 않은 시험이 그때까지 워커 없이 돈 것은 이 문제 때문이었다. 2026-12-03부터 `tests/e2e/conftest.py`의 `browser`가 `service_workers`를 넘기지 않은 컨텍스트에 `"block"`을 넣는다. 워커가 필요한 시험은 `service_workers="allow"`를 직접 넘긴다(원장 `docs/changes/2026-12-03-e2e-block-service-workers.md`). 워커가 넘겨받은 화면의 e2e를 더할지는 정하지 않았다. 아래는 그때의 기록이다.

`python3 scripts/serve.py <포트>`로 띄운 서버에서 앱을 Chromium으로 열면 서비스 워커가 설치 중(`installing`)에 머물러 화면을 넘겨받지 않는다(Chromium 148, 90초까지 기다려 확인. known-issues §61을 고치다가 찾았다). 설치 때 받는 셸 파일 56개 가운데 앞의 3개(`/`, `/index.html`, `/privacy.html`)만 서버에 요청이 오고, 그 뒤로는 워커가 보내는 요청이 모두 멈춘다. 어제의 `dev`(`913b12a`)에서도 같다.

- **확인한 조건**: Chromium은 설치 중인 워커가 한꺼번에 보내는 요청의 수를 줄인다. 그 기능을 끄면(`--disable-features=ThrottleInstallingServiceWorker`) 1.2초에 설치가 끝나고 56개가 모두 요청된다. 서버를 `--cache`로 띄워 캐시를 끄는 헤더(`Cache-Control: no-store`와 `Pragma`, `Expires`)를 빼도 1.8초에 끝난다. dev.anglican.kr과 운영에서는 같은 브라우저로 2초 남짓에 끝난다(2026-11-24). `sw.js`의 설치 처리기는 셸 파일을 모두 `fetch`한 뒤에야 본문을 읽어 캐시에 넣는다. 캐시를 끄는 헤더가 있을 때만 앞의 요청이 자리를 비우지 않는 까닭은 확인하지 못했다.
- **영향**: 로컬 e2e는 워커가 넘겨받은 화면을 보지 못한다. 워커를 거치는 동작(셸 캐시, 오프라인, 워커가 대신 보내는 요청)이 e2e로 지켜지지 않는다. 운영의 서버가 셸 파일에 `no-store`를 보내게 되면 Chromium 계열 브라우저에서 워커가 설치되지 않을 수 있다(확인하지 않았다).
- **고치는 법**(제안이고 정하지 않았다): 설치 처리기가 응답을 받는 대로 본문을 읽어 두고, 모두 받은 뒤 한꺼번에 캐시에 넣는다. 반쯤 바뀐 캐시를 남기지 않는 지금의 성질은 그대로다. `sw.js`는 운영의 갱신을 맡으므로 따로 고치고, 고친 뒤 워커가 넘겨받은 화면의 e2e를 더할지 정한다.

### known-issues §97 — Playwright WebKit에서 서비스 워커를 허용하면 워커가 보내는 애널리틱스 요청이 막히지 않는 것으로 보인다 (2026-12-02)

- e2e와 임시 측정 스크립트는 구글 애널리틱스로 가는 요청을 막아, 시험하는 동안의 방문이 사용자가 보는 통계에 기록되지 않게 한다(known-issues §61). Chromium은 그 주소의 이름을 풀지 못하게 해서(`--host-resolver-rules`) 서비스 워커가 보내는 요청까지 막는다. WebKit에는 이 인자가 없어, 컨텍스트마다 그 주소로 가는 요청을 가로채 대신 대답한다(`tests/e2e/conftest.py`의 `guard_analytics`).
- PR #767의 측정에서 Playwright WebKit에 서비스 워커를 허용하고 앱을 열었을 때, 워커가 화면을 넘겨받은 뒤 워커가 보내는 요청은 이 가로채기를 거치지 않는 것으로 보였다. 이 앱의 워커는 넘겨받은 화면의 요청을 제가 받아 다시 보내므로, 진짜 수집 요청이 구글로 나갈 수 있다. 의심만 했고 확인하지는 않았다.
- `conftest.py`의 애널리틱스 차단 머리 주석(「다른 브라우저」 항목)이 이미 「워커가 넘겨받은 화면에서 워커가 보내는 요청은 막지 못한다」고 적어 두었다.
- e2e(pytest)의 컨텍스트는 2026-12-03부터 따로 정하지 않으면 서비스 워커를 막는다(`conftest.py`의 `browser`, 위 known-issues §80). 그래서 e2e를 WebKit으로 돌려도 `service_workers="allow"`를 넘긴 시험이 아니면 워커가 보내는 요청이 생기지 않는다. pytest 밖의 임시 스크립트와 워커를 허용한 시험에는 이 질문이 그대로 남는다.
- **그 뒤로 지키는 방법**: 서비스 워커를 허용하는 WebKit 스크립트는 밖으로 나가는 길이 없는 네트워크 공간에서만 돌린다(`unshare -rn`). 로컬 서버도 그 안에서 띄운다.
- **할 일**: 정하지 않았다. 수집 요청이 실제로 나가는지 확인하고, 나가면 `conftest.py`와 `docs/workflow.md`의 임시 스크립트 안내에 이 방법을 적을지 정한다.
