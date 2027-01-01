# 아키텍처 개요

이 문서는 비아 메디아 앱의 전체 구조를 한눈에 보기 위한 지도다. 세부 결정의 근거는 `docs/decisions/`의 ADR을 참조하고, 코드 줄 단위의 설명은 본문에서 가리킨 파일을 직접 읽기를 권한다.

> 이 문서는 **계속 변경되는 설계 문서**다. 결정 그 자체가 아니라 여러 결정이 모여 만든 구조를 설명한다. 새로운 결정이 생기면 ADR을 먼저 작성하고, 그 결과로 구조가 달라지면 이 문서를 갱신한다.

## 1. 한 줄 요약

브라우저가 정적 JSON 파일을 직접 읽어 화면에 그리는 **프레임워크 없는 단일 페이지 앱**(SPA)이고, 서비스 워커가 오프라인 캐시를 맡는다. 빌드 단계는 데이터 저장소의 Python 스크립트가 마크다운 원본과 전례 자료를 JSON으로 전처리하는 것(데이터 저장소 main에 push되면 CI가 이 스크립트를 실행해 결과를 커밋한다. §3)과, 배포할 때 JS와 CSS 사본에서 주석과 공백을 빼는 것(§8)뿐이다. 번들러와 문법 변환은 없다. 화면을 그리는 데에는 서버의 프로그램이 필요 없고, 앱은 정적 호스팅에 그대로 배포된다. 서버의 프로그램이 필요한 기능은 ADR로 정한 것만 둔다(ADR-001 「서버 의존의 범위」. 지금 정한 것은 전례독서 알림 하나이고 구현 대기다, ADR-109).

저장소는 넷으로 나뉜다(ADR-020). 이 앱 저장소(공개), `common-bible-data`(비공개. 마크다운 원본, 파이프라인, 빌드 출력), `common-bible-audio`(비공개 LFS. mp3), `common-bible-server`(비공개. nginx 설정과 배포 스크립트)다. 앱 저장소가 데이터 저장소를 서브모듈로 연결하고 데이터 저장소가 오디오 저장소를 중첩 서브모듈로 연결하므로, 문서 루트 기준 URL은 `/data/...`로 그대로 유지된다.

운영 도메인 `viamedia.anglican.kr`(3.x), 2.4.x가 남은 옛 운영 도메인 `bible.anglican.kr`, 개발 도메인 `dev.anglican.kr`이 같은 웹 서버에서 가상 호스트로 제공된다([ADR-114](decisions/114-viamedia-release.md)). 각 도메인의 문서 루트는 `/var/www/{viamedia,bible,dev}` 심볼릭 링크가 가리키는 디렉터리(`bible-{version}-{shortsha}`)이고, 배포와 롤백은 심볼릭 링크 교체 한 줄로 끝난다(`common-bible-server/scripts/deploy.sh` 참조).

Google Drive 동기화와 OAuth는 외부 서비스에 의존한다. 서버가 중간에서 맡는 곳은 `/oauth/token` POST 한 군데뿐이다. nginx가 서버 쪽에서 `client_secret`을 넣은 뒤 `oauth2.googleapis.com/token`으로 전달하는 BFF 패턴이다. 나머지는 클라이언트가 Google 엔드포인트와 직접 통신한다([ADR-017](decisions/017-oauth-bff-proxy.md)).

```
        ┌────────────────────────────────────────────────────────────┐
        │  common-bible-data  (비공개)                               │
        │   source/*.md  →  src/parser.py → src/split_bible.py       │
        │                →  src/search_indexer.py                    │
        │   liturgical/  →  src/liturgical_psalter.py                │
        │                →  liturgical/*.py (교회력 · 전례독서 표)   │
        │                →  bible/*.json · books.json · search-*.json│
        │                   lectionary/*.json · *-manifest.json      │
        │   audio/  (nested 서브모듈 → common-bible-audio, LFS mp3)  │
        └──────────────────────────────────┬─────────────────────────┘
                                           │ git submodule pointer
                                           ▼
        ┌────────────────────────────────────────────────────────────┐
        │  common-bible  (공개, 본 저장소)                           │
        │   index.html · sw.js · js/ · css/ · assets/                │
        │   data/  ← common-bible-data 마운트                        │
        └──────────────────────────────────┬─────────────────────────┘
                                           │ build-deploy.sh + ssh
                                           ▼
        ┌────────────────────────────────────────────────────────────┐
        │  common-bible-server  (비공개)                             │
        │   nginx/  (BFF·보안 헤더)                                  │
        │   scripts/deploy.sh  → seoul:/var/www/bible-{ver}-{sha}/   │
        │                                                            │
        │   viamedia.anglican.kr → /var/www/viamedia →               │
        │   bible.anglican.kr → /var/www/bible →  (2.4.x)            │
        │   dev.anglican.kr   → /var/www/dev   →                     │
        │     (각 심볼릭 링크가 bible-{ver}-{sha}/ 가리킴)           │
        │                                                            │
        │   location = /oauth/token  (BFF, ADR-017)                  │
        │     │ inject client_secret                                 │
        │     ▼                                                      │
        │     oauth2.googleapis.com/token                            │
        └──────────────────────────────────┬─────────────────────────┘
                                           │ HTTPS
                                           ▼
        ┌────────────────────────────────────────────────────────────┐
        │  브라우저 (PWA)                                            │
        │                                                            │
        │   ┌─ index.html (<script src> 35개) ─────┐                 │
        │   │  app.js + app/* 22개 (화면)          │                 │
        │   │   + import 전용 app/* 8개            │                 │
        │   │   + 처음 갈 때 import() 4개(교회력)  │                 │
        │   │  drive-sync.js + sync/* 5개 (동기화) │                 │
        │   │  audio-cache.js  (오프라인 오디오)   │                 │
        │   │  manifest-sync.js (콘텐츠 해시 diff) │                 │
        │   │  pre-fetch.js + gtag-init.js         │                 │
        │   │  ─ Web Worker ─                      │                 │
        │   │  search-worker.js (별도 컨텍스트)    │                 │
        │   └──────────────────────────────────────┘                 │
        │                                                            │
        │   sw.js (오프라인 셸 · 캐시 우선 — 매니페스트는            │
        │          네트워크 우선, Google은 우회)                     │
        │                                                            │
        │   localStorage · sessionStorage · IndexedDB 4 · 캐시 5     │
        └──────────────────────────────────┬─────────────────────────┘
                                           │ HTTPS
                                           ▼
                        Google: accounts.google.com (consent),
                                www.googleapis.com (Drive appdata · userinfo),
                                ※ /token만 BFF 경유
```

### 대상 사용자와 제품 원칙

옛 `docs/prd.md` §1.2-§2에서 옮겼다. PRD는 2026-10-22에 삭제했다(사용자 결정).

**대상 사용자**

- 주요 사용자: 스크린 리더(VoiceOver, TalkBack)로 디지털 콘텐츠에 접근하는 시각장애인.
- 보조 사용자: 빠르고 방해 없는 오프라인 성경 읽기를 원하는 일반 신자와 연구자.
- 기타 사용자: 인터넷 연결이 제한된 환경의 사용자.

**핵심 가치**

- 접근성 최우선: WCAG 2.1 AA를 준수한다.
- 오프라인 기능: 처음 불러온 뒤에는 인터넷 연결 없이도 동작한다.
- 성능: 가볍고 빨라서 저사양 기기에서도 원활하게 돈다.
- 오디오 통합: 모든 장에서 본문과 오디오를 오갈 수 있다.

**제품 원칙**

1. 접근성은 기본이다. 모든 기능은 시각장애인의 접근성을 고려해 설계한다.
2. 서버 의존을 최소화한다(사용자 결정 2026-12-25). 성서와 전례독서는 받아 둔 파일만으로 동작하고, 서버의 프로그램이 필요한 기능은 ADR로 정해 그 기능에 필요한 최소한의 정보만 서버에 둔다(PM의 기본값, 사용자 확인 대기. ADR-001 「서버 의존의 범위」).
3. 빠르고 효율적이다. 앱은 즉시 열리고 사용자 조작에 바로 반응한다.
4. 표준을 따른다. 표준 PWA 관행을 따르고 유효한 HTML과 CSS를 유지한다.
5. 안전하다. PWA의 보안 취약점을 막는 모범 사례를 따른다.

## 2. 아키텍처를 결정한 4가지 제약

1. **저작권**: 원본 텍스트는 비공개 저장소(`common-bible-data`, ADR-020)의 `source/` 아래 마크다운으로 관리한다. 앱 저장소가 그 저장소를 `data/`에 서브모듈로 연결하므로 문서 루트 URL은 그대로 `/data/...`다. 빌드 산출물(`bible/`, `books.json`, `search-*.json`, `lectionary/`, 매니페스트 2종)도 데이터 저장소에 커밋되므로(main에 push되면 CI가 다시 만들어 커밋한다) 앱은 서브모듈 포인터로 버전을 고정하기만 한다. 파이프라인은 데이터 저장소에 접근할 수 있는 사용자만 실행할 수 있다.
2. **비상업, 비영리**: 서버의 프로그램을 운영할 인력과 예산이 넉넉하지 않다. 그래서 서버 의존을 최소화한다(사용자 결정 2026-12-25, ADR-001 「서버 의존의 범위」). 사용자의 자료(북마크, 읽기 기록, 설정)는 기기나 사용자의 Google Drive 앱 전용 폴더(`appDataFolder`)에 저장한다. 서버가 저장하는 것은 ADR로 정한 기능의 최소한의 정보뿐이다. 지금은 없고, 전례독서 알림(ADR-109)을 구현하면 알림의 구독과 시각이 처음이다.
3. **오프라인 우선**: 교회와 예배 환경의 불안정한 네트워크를 가정한다. PWA의 서비스 워커가 설치할 때 셸(JS, CSS, HTML, 아이콘, `books.json`, `search-meta.json`)을 받아 둔다. 업데이트 때는 바뀐 셸 파일만 받는다(ADR-021 §5). 본문 장, 검색 청크, 교회력 표, mp3는 처음 쓸 때 캐시하므로 그 뒤로는 오프라인에서도 열린다. 미리 전부 받지는 않는다(§4.6).
4. **장기 유지보수성**: 1인 개발이 가능해야 한다. 프레임워크와 번들러를 쓰지 않고, 의존성을 최소로 하고, 테스트를 자동화하는 것이 핵심 안전장치다.

이 네 제약이 SPA, Vanilla JS, Python 일회성 전처리, Drive 앱 전용 폴더, 정적 호스팅이라는 선택을 사실상 하나의 결론으로 정했다. 자세한 내용은 [ADR-001](decisions/001-spa-architecture.md).

## 3. 빌드 타임: 데이터 파이프라인

원본 마크다운(73권)을 장별 JSON 1328장(시락 머리말 포함)과 검색 인덱스(별칭 메타 파일, 구약 청크, 신약 청크, 외경 청크)로 변환한다. 전례 원료(전례시편과 송가의 기준, 교회력 정의 표, 전례독서와 본기도 기사)는 전례 책의 장 JSON과 교회력 표, 전례독서 표로 변환한다. 빌드는 의도적으로 **일회성 스크립트의 조합**이고, make, just, poetry 같은 빌드 시스템에 묶지 않는다. 각 스크립트는 같은 입력에 같은 출력을 낸다. 다만 **순서는 지킨다**. `split_bible.py`가 `books.json`을 73권으로 새로 쓰므로, 전례시편 파서가 그 뒤에 돌아야 두 권의 등록이 남는다. 전례 표 파서끼리도 서로의 산출물을 읽는다. 명령과 순서의 기준은 데이터 저장소 `CLAUDE.md`의 「파이프라인 명령」이다(`build.yml`이 같은 순서로 돈다).

파이프라인은 `common-bible-data` 저장소 안에서 실행하며, 작업 디렉터리는 그 저장소 루트다(앱 저장소 기준 `data/`).

```
source/{book_id}.md
        │
        ▼
src/parser.py             ← 마크다운을 segments(텍스트·연·운문·헤딩) 시퀀스로 파싱
        │  output/parsed_bible.json (전체 73권 단일 파일)
        ▼
src/split_bible.py        ← 장별로 분리, 시락 머리말 별도 추출
        │  bible/{book_id}-{chapter}.json   (1328개)
        │  bible/sir-prologue.json          (ADR-002)
        │  books.json                       (메타데이터)
        ▼
src/liturgical_psalter.py ← 전례시편 · 송가 — liturgical/psalter · canticles의 마크다운 (계응 구조라 별도 파서, data 저장소 ADR-039)
        │  bible/lps-{n}.json (150) · bible/cant-{n}.json (13)
        │  books.json에 lps · cant 추가 (→ 75권, division "liturgical")
        ▼
src/search_indexer.py     ← 절 단위 인덱스를 구약/신약/외경/성시로 분할 (성시는 전례시편과 송가, ADR-046)
        │  search-meta.json   (~12 KB, 책 별칭과 송가 이름)
        │  search-ot.json     (~3.8 MB)
        │  search-nt.json     (~1.3 MB)
        │  search-dc.json     (~700 KB)
        │  search-lit.json    (~280 KB)
        ▼
liturgical/*.py           ← 전례독서 · 연중 주간 · 본기도 · 교회력 정의 표 · 설·추석 · 성인 공통 · 반절 경계 (ADR-036 · 037)
        │  lectionary/*.json (12개 — 캘린더 묶음 다섯 · 전례독서 묶음 다섯 · 지역 축일 · 전례독서 검색 색인)
        ▼
scripts/gen_manifests.py  ← 콘텐츠 해시 매니페스트 (ADR-021)
           bible-manifest.json (bible/ · 검색 청크 넷 · lectionary/)
           audio-manifest.json (mp3 — LFS 포인터 OID)
           bible-manifest-v2.json, audio-manifest-v2.json (같은 항목, 해시 앞 16자리. 앱은 이 둘만 읽는다, ADR-021 §2)
```

(앱의 문서 루트에서는 같은 산출물이 `data/bible/...`와 `data/search-*.json` 위치에 보인다. 서브모듈 연결 때문에 `data/`가 앞에 붙는다.)

설계 포인트:

- **물리적 장 순서**: 시락 머리말, 다니엘 추가본 등 본래 장 번호가 어그러지는 부분은 "원전이 있는 그대로의 물리 순서"를 따른다 ([ADR-003](decisions/003-physical-chapter-ordering.md)).
- **검색 인덱스 분할(구약, 신약, 외경)**: 5.8 MB 단일 파일을 셋으로 나눠 첫 검색의 응답 속도를 앞세웠다([ADR-005](decisions/005-search-indexing-strategy.md)). 워커는 신약 청크만 받으면 검색을 시작한다(§4.2).
- **운문 본문 형식**: 마크다운 블록 인용(`>`)으로 적는다. 절 안의 산문과 운문은 `segments` 배열(`type: "prose"|"poetry"`)로 나누고, 연(스탠자)은 절 사이의 `stanza_break: true`나 절 안 텍스트의 `\n\n`으로 나눈다. 단락은 `segments` 항목의 `paragraph_break: true`로 나눈다. 자세한 내용은 [ADR-006](decisions/006-poetry-source-format.md).
- **교회력 데이터**: 교회력 정의 표가 「그날이 어떤 전례일인가」를 정하는 기준이며, 표에는 등급과 전례색이 있다. 전례독서와 본기도는 이름, 날짜, 절기 위치로 그 표에 조인되는 본문 표다. 독서와 본기도 파서는 전례일 키를 읽는 코드를 함께 쓴다([ADR-036](decisions/036-liturgical-calendar-data-model.md)과 [ADR-037](decisions/037-eucharist-lectionary-data-and-engine.md)). 이동 축일(temporal)의 규칙 문자열(`easter-46` 등)은 파서가 빌드할 때 구조화해 두므로 앱 엔진은 다시 파싱하지 않는다.

**자동화**: 데이터 저장소 main에 파이프라인 입력이 push되면 `build.yml`이 파이프라인, 매니페스트, 전체 pytest를 실행해 산출물을 main에 커밋하고, 앱 저장소의 `sync-data.yml`을 실행하도록 요청한다. `sync-data.yml`은 서브모듈 포인터를 올리고 실데이터 테스트를 실행한다. 통과하면 dev로 가는 `sync/data-<run_id>` PR을 열고, Unit tests 검사가 끝난 뒤 자동으로 스쿼시 머지한다(버전은 올리지 않는다). 이 포인터는 앱을 개발하고 시험하는 데이터다. 운영의 데이터는 앱과 따로 배포한다. 같은 `build.yml` 실행이 앱 dev와 main으로 호환 검사를 돌린 뒤 dev.anglican.kr에 올리고, 사람이 `deploy-data.sh promote`로 운영에 낸다([ADR-061](decisions/061-separate-app-and-data-deploys.md)). 실데이터 테스트에는 교회력 설계서의 사실 블록과 대조하는 검사가 들어 있다. 데이터가 바뀌어 문서의 실측치와 달라지면 이 자동 PR은 만들어지지 않고, 문서를 함께 고친 앱 PR이 포인터를 올린다.

자세한 실행 명령은 [README §데이터 파이프라인 실행](../README.md#데이터-파이프라인-실행).

## 4. 런타임: 클라이언트 모듈 지도

런타임 코드는 자바스크립트 파일 50개로 나뉜다(`js/` 9개, `js/app/` 36개, `js/sync/` 5개). 메인 스레드에서 쓰는 파일이 49개이고, 그 안에 `index.html`의 `<script src>` 35개, `import`로만 불러오는 모듈 10개(`bookmark-*` 6개, `reading-progress.js`, `audio-engine.js`, `audio-sheet.js`, `audio-timer.js`), 그 화면에 처음 갈 때 `import()`로 받는 교회력 모듈 4개가 있다. 나머지 1개는 Web Worker인 `search-worker.js`다. 서비스 워커 쪽(`sw.js`, `sw-version.js`)과 TypeScript 전용 `js/types.d.ts`는 이 수에 넣지 않는다.

ADR-018 모듈 분할(2026-05-10)로 옛 단일 `app.js` 약 6,000줄이 도메인 모듈 8개로 나뉘었고, 남은 `app.js`에는 부트스트랩과 서비스 워커 등록 정도만 있다. 자세한 분할 결과는 [`docs/archive/design/app-modularization.md`](archive/design/app-modularization.md). 분할과 함께 ADR-019로 모듈 시스템을 **ESM으로 한꺼번에 전환**했다(2026-05-09 · 05-10). 이후 ADR-022(인용과 주석), ADR-027, ADR 030-035, ADR-037, ADR-038이 모듈을 더했다. ADR-034 2차 분할과 그 뒤의 `bookmark.js` 분할이 커진 모듈을 나눠, 지금 `js/app/` 도메인 모듈은 **36개**다(교회력 엔진 `liturgical-engine.js`, 성무일과 엔진 `office-engine.js`, 전례독서 뷰 `lectionary.js`, 캘린더 탭 `calendar.js` 포함).

### 로드 방식

`index.html`이 `<script src>` 태그 35개(로컬 JS)를 의존성이 있는 순서대로 **명시적으로 나열**한다(ADR-019 §"채택 방식"). 이 밖에 Google 태그 외부 스크립트(`async`) 1개와 JSON-LD 데이터 블록 1개가 있다. 진입점 하나를 두고 ESM `import` 그래프가 불러오게 하는 구조가 **아니다**. 모듈 대부분이 자기 `<script>` 태그를 가지며, 브라우저는 태그를 만나는 순서대로 불러온다. 예외는 아래 열이다. `bookmark-*` 6개는 태그 없이 `bookmark.js`의 `import`를 따라, 읽기 기록 모듈 `reading-progress.js`는 `routing.js`, `views.js`, `bookmark-tree.js`의 `import`를 따라, 오디오 재생 모듈 `audio-engine.js`와 플레이어 시트 `audio-sheet.js`는 `audio-player.js`의, 타이머 `audio-timer.js`는 세 모듈의 `import`를 따라 부팅할 때 불러온다. 교회력 넷(`liturgical-engine.js`, `office-engine.js`, `lectionary.js`, `calendar.js`)은 부팅할 때 싣지 않고, `/calendar`와 `/lectionary`에 처음 갈 때 `routing.js`의 `import()`로 불러온다(ADR-038 §2 「구현」).

| 로드 모드                                | 파일 수 | 비고                                                                                                                 |
| ---------------------------------------- | ------- | -------------------------------------------------------------------------------------------------------------------- |
| `<script type="module">` (자동 지연 실행) | 30      | 대부분의 모듈. 모듈 범위(scope)에서 `import`와 `export`를 쓸 수 있다                                                                   |
| `<script defer>` (classic)               | 4       | `idb.js`, `audio-cache.js`, `manifest-sync.js`, `offline-save.js`. `sw.js`도 `idb.js`와 `audio-cache.js`를 `importScripts()`로 불러오므로 classic이어야 한다(ADR-019 §"예외"). 나머지 둘도 classic이지만 `sw.js`는 불러오지 않는다 |
| `<script>` (head, 즉시 실행)             | 1       | `pre-fetch.js`. `<head>`에서 즉시 `data/books.json` 내려받기를 시작한다. `type="module"`은 자동으로 지연 실행되어 요청이 늦어진다. 페이지의 첫 스크립트라 app.js보다 먼저 서비스 워커가 바뀌는 것을 듣는다 |

`<script>` 태그가 없는 런타임 파일이 `js/`와 `js/app/`에 39개 더 있다. 아래는 그 가운데 주요한 것이다. `search-worker.js`는 `new Worker()`로 따로 만드는 독립 컨텍스트이다. `bookmark-{tree,gestures,select,menu,verse-select}.js` 5개는 `bookmark.js`가 ESM `import`로 불러오며, 브라우저가 `import` 그래프를 따라 받는다. `bookmark-import.js`는 `bookmark-modals.js`와 `bookmark.js`가 불러온다. `reading-progress.js`와 그것이 불러오는 `office-log.js`, 오디오 모듈 셋(`audio-engine.js`, `audio-sheet.js`, `audio-timer.js`)도 같은 방식으로 받는다. `masked-address.js`는 `gtag-init.js`와 `routing.js`가, 홈 화면 `home.js`와 독서 여정 화면 `stats.js`, 가까운 교회 찾기 `churches.js`는 `routing.js`가, 그 지도 자리 `church-map.js`는 `churches.js`가, 통독 회차와 그림 `reading-rounds.js`는 `reading-progress.js`와 `stats.js`가, 격자 `reading-grid.js`와 완독한 그림의 저장 `art-export.js`는 `stats.js`가, 프로필 단추와 메뉴 `profile-menu.js`는 `settings-ui.js`와 `home.js`가, 공유 단추 `share.js`는 `views.js`와 `lectionary-share.js`가 불러온다. 교회력 넷은 `routing.js`가 그 화면에 처음 갈 때 동적 `import()`로 불러온다. `lectionary.js`가 `import`하는 감사성찬례 예식 `eucharist-rite.js`와 공유하는 주소 `lectionary-share.js`도 같은 묶음으로 요청한다. 검색 화면도 전례일 결과가 처음 나올 때 엔진을 같은 방식으로 불러온다(ADR-044 §1). 캘린더 탭은 넷을, 전례독서 화면은 뷰와 두 엔진을 한꺼번에 요청한다. 차례로 받으면 왕복이 한 번 더 든다(Chromium. WebKit은 앱 안에서 처음 갈 때 의존 모듈을 한 번 더 요청한다. [`known-issues.md`](known-issues.md) §13). 2026-12-23까지 성서만 읽는 세션은 넷을 불러오지 않았다(셋이던 때 원본 약 210KB, gzip 약 70KB). 이제 홈이 전례일의 이름을 그리려고 앱을 열 때마다 홈을 그린 뒤에 넷을 받는다(`routing.js`의 `loadCalendarModule`, ADR-090 §5). 서비스 워커는 오프라인용으로 넷을 미리 받는다(§4.6). 이득과 대가는 서비스 워커 캐시가 없는 첫 방문에만 있다. 첫 화면은 느린 4G에서 0.39초 빨라지고, 첫 방문에 성서 화면에서 캘린더 탭을 열면 0.53초, 그 주소로 바로 들어오면 0.16-0.2초 늦어진다. 바로 열기를 미리 받는 `modulepreload`는 넣지 않았다. WebKit에서 실패한 미리 받기가 그 탭을 막기 때문이다(ADR-038 「검토한 대안 — 모듈 로드」 E). 재방문의 부팅 시간은 어느 쪽이든 측정 오차 안이다(ADR-038 §2 「구현」의 실측). 받지 못하면 라우터가 그 뷰의 제목으로 실패 화면을 그리고 「다시 불러오기」(페이지 새로 고침)를 단다. 지정자는 글자 그대로 둔다. `tests/unit/sw.test.js`가 그 지정자를 따라가 오프라인 목록과 대조하고, 넷이 부팅 그래프 밖에 있는지도 확인한다.

모듈 사이의 의존은 여전히 `window.X` 공개 인터페이스(파사드. `window.driveSync`, `window.appHelpers` 같은 전역 객체)가 주류이고, ADR-019는 이를 **점진적으로 폐기할 대상**으로 정했다. 새 코드는 `import`와 `export`로 작성하기를 권한다.

**최상위 (`js/`):**

| 파일                  | 역할                                                                                                                              | 라인 수 |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `js/pre-fetch.js`     | 첫 페인트 직전에 `data/books.json`을 비동기로 미리 가져온다. 시작 화면의 테마와 그날 절기의 색을 정한다([ADR-088](decisions/088-seasonal-visual-system.md) §8). 글꼴의 목록(`FONT_CATALOG`, `window.fontCatalog`)을 두고, 고른 화면 글꼴과 본문 글꼴을 `<html>`에 적고 Google Fonts의 글꼴이면 그 스타일시트를 넣는다([ADR-101](decisions/101-font-settings-and-type-panel.md) §2). app.js가 실행되기 전에 서비스 워커가 바뀌면 적어 두고, 첫 방문에는 페이지의 빌드를 읽어 둔다(ADR-067 §4)                      | ~250    |
| `js/gtag-init.js`     | Google Analytics 초기화                                                                                                           | ~15     |
| `js/app.js`           | 앱 부트스트랩, 접근성을 위한 `keydown` 이벤트 처리, 오디오 캐시 LRU 소프트캡, 서비스 워커 등록, 업데이트 확인(앱으로 돌아오면 바로, 보는 동안 10분마다. `createUpdateChecker`, 「지금 확인」은 `checkForUpdates`, [ADR-075](decisions/075-update-notes-dialog.md) §5), 자동 업데이트(화면이 가려지고 하던 일이 없을 때 새 서비스 워커로 바꾸기. `updateBlocked`, [ADR-067](decisions/067-auto-update.md)), 업데이트 모달(자동 업데이트를 껐을 때와 「지금 확인」으로 찾았을 때. 다른 창이 열려 있으면 닫힌 뒤에 연다, ADR-075 §2), 탭에 돌아올 때 Drive `pollSync` 호출, `clearAllCaches` | ~510    |
| `js/idb.js`           | IndexedDB를 여는 공용 모듈. 작업마다 열고 닫으며, 다른 탭이 버전을 올리면 연결을 닫는다 ([ADR-015](decisions/015-storage-strategy.md) D3) | ~220    |
| `js/audio-cache.js`   | 오디오 LRU 기록을 담는 IndexedDB ([ADR-016](decisions/016-audio-cache-lru.md))                                                        | ~190    |
| `js/manifest-sync.js` | 부팅할 때와 앱을 열어 둔 동안 콘텐츠 해시 매니페스트를 이전 것과 비교해 `DATA_CACHE`와 `AUDIO_CACHE`를 항목 단위로 무효화 ([ADR-021](decisions/021-pwa-versioning-content-hash.md)) | ~200    |
| `js/offline-save.js` | 설정의 「오프라인 저장」. 크기 목록(`bible-sizes.json`)대로 성서 본문, 검색 자료, 교회력 자료를 `DATA_CACHE`에 받고, 이어 받기와 공간 확인, 끄기를 맡는다 ([ADR-045](decisions/045-offline-save.md)) | ~300    |
| `js/search-worker.js` | Web Worker. 청크 불러오기, 절 검색, 페이지네이션, 전례독서 색인으로 전례일 찾기(ADR-044)                                              | ~1,030  |
| `js/drive-sync.js`    | Drive 동기화 파사드(조정 모듈). PKCE 콜백 처리, 업로드 디바운스, 동기화를 요청하는 때(받기만 하는 동기화의 간격, 기기를 다시 볼 때와 앱으로 돌아올 때의 받기, 읽기를 멈춘 뒤의 위치, ADR-079 §1), 로그아웃, 「파일도 삭제」(자격 증명을 먼저 지운다), 다른 탭의 로그아웃 감지, 동기화 스낵바(라이브 영역에도 알린다) | ~435    |
| `js/types.d.ts`       | 도메인 타입을 정의하는 한 곳 ([ADR-012](decisions/012-typescript-incremental-adoption.md))                                               | —       |
| `js/package.json`     | 타입 검사가 `js/`의 `import` 경로를 ES 모듈 규칙으로 찾게 한다(`"type": "module"`). 그래서 확장자 없는 상대 경로가 타입 오류가 된다 ([ADR-012](decisions/012-typescript-incremental-adoption.md) 「컴파일러 옵션」) | —       |

**`js/app/` 도메인 모듈 36개** (ADR-018 1차 분할, ADR-022 인용과 주석, ADR-034 2차 분할, `bookmark.js` 분할, 교회력 엔진, 전례독서 뷰, 캘린더 탭):

| 파일                               | 역할                                                                                                                                                                       | 라인 수 |
| ---------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------- |
| `js/app/helpers.js`                | 공통 DOM 헬퍼(`_$`/`el`/`clearNode`/`setInert`/`trapFocus`)와 `emptyState` 빌더. 헤더 아이콘을 그리는 `headerIcon`과 `HEADER_ICON_PATHS`(헤더 아이콘 SVG 규격 하나와 글리프마다 path 하나. 집 단추와 인용 시트 뒤로 단추가 함께 쓴다). 새 탭에서 열리는 클릭인지 판정하는 `isModifiedClick`(전역 `<a>` 인터셉터와 탭 처리기가 함께 쓴다). 같은 화면을 다시 그린 뒤 누른 컨트롤로 포커스와 화면 위치를 돌려주는 `focusSpotOf`와 `restoreFocusSpot`(라우터가 연결한다. 캘린더 목록은 스크롤 중에 상단 바를 다시 그릴 때 직접 쓴다. 포커스를 잃었을 때만 돌려주고, `#app` 밖의 고정된 컨트롤은 포커스만 돌려준다. ADR-031 §5). 탭 줄(`.top-tabs`)의 밑줄을 누른 탭으로 미끄러뜨리는 `tabUnderlineSpot`과 `slideTabUnderline`(고르기 전에 밑줄의 자리를 재고, 새 탭의 밑줄을 그 자리에서 옮겨 온다. 성서 목록, 전례독서, 책 선택 시트가 쓴다. ADR-024 §1. 시각으로 고른 전례독서를 열 때는 앞 시간대의 탭 아래에서 천천히 온다, ADR-066 §4). 옆으로 밀리는 탭 줄에서 고른 탭을 보이는 `revealTopTab`과 `revealScrollLeft`(밑줄이 미끄러지는 동안 탭 줄을 함께 옮긴다. 전례독서의 탭 줄만 쓴다, ADR-068 §1). 브라우저에 스크롤 고정이 있는지를 나타내는 `SCROLL_ANCHORING` | ~1000   |
| `js/app/bars.js`                   | 상단 바(`#sticky-group`)와 화면 아래 막대의 자리를 재는 곳(`window.appBars`). 다른 코드는 막대를 직접 재지 않고 이 모듈을 쓴다. 상단 바의 아래쪽을 그때 재는 `barBottom`, iOS가 보이는 화면을 옮긴 동안 상단 바를 내린 길이 `barShift`(상단 바 아래에 두는 패널이 자리에서 빼고 CSS로 같이 옮긴다, known-issues §88), 요소를 상단 바 바로 아래에 두는 스크롤 `scrollUnderBar`(다음 프레임에 한 번 더 맞춘다. 캘린더 목록과 이어 읽기가 쓴다), 상단 바를 지켜보는 앱의 관찰 하나 `watchBar`(앱이 시작할 때 `app.js`가 호출한다. 높이를 CSS 변수 `--top-bar-h`에 넣고, 크기가 바뀌면 `onBarResize`로 받은 함수를 부른다). 화면 아래 막대(탭 독, 오디오 바, 절 선택과 북마크 선택 바와 카운트 칩)의 목록과 그 막대가 가리기 시작하는 자리 `bottomBarsTop`(하단 알림 열과 장을 읽은 시간이 쓴다). iOS가 보이는 영역만 옮긴 동안 두 막대를 보이는 화면에 붙잡는 보정 `applyViewportShift`(문서 뿌리의 `.vv-shifted`, `--vv-shift`, `--vv-bottom-shift`. 길이는 `barShift`, `bottomBarShift`로 읽는다. known-issues §88, §93. 2026-12-11에 `tabbar.js`에서 옮겼다). `helpers.js` 바로 뒤에 읽고 다른 모듈을 읽지 않는다(2026-12-07, 로드맵 2) | ~300    |
| `js/app/overlay.js`                | 오버레이 생명주기를 한 곳에서 맡는 컨트롤러 `createOverlay`(scrim, `trapFocus`, Esc 키, `inert`, 포커스 복원, 애니메이션을 거친 닫기), 시트 팩토리, 열린 오버레이를 모두 닫는 `closeAllOverlays()`와 그 등록부, 열린 오버레이가 있는지 보는 `anyOverlayShown()`(자동 업데이트가 쓴다). 소리를 따라 화면을 옮길 때 닫지 않고 하던 일로도 세지 않는 시트 표시(`followsAudio`, 플레이어 시트, [ADR-073](decisions/073-continuous-audio.md) §3), 시트와 어두운 배경을 훑어도 뒤의 페이지가 스크롤되지 않게 하는 터치 처리(`_containTouchScroll`, pitfalls §46). 큰 화면의 떠 있는 오른쪽 패널(`sidePanel` 옵션: 두 열, 덮지 않음, 덮음의 방식과 역할, 창의 크기가 바뀔 때 다시 정하기, 문서 뿌리의 `side-docked`, 공용 막, 화면을 옮겨도 남는 `staysOnNavigate`, [ADR-097](decisions/097-large-top-bar-title-row-side-panel.md)) ([ADR-032](decisions/032-component-view-layer.md), ADR-034 PR5b) | ~690    |
| `js/app/drop-panel.js`             | 상단 바 아래로 내려오는 패널(작은 화면의 월간 달력과 모든 화면의 장 고르기 패널, [ADR-099](decisions/099-chapter-steps-picker-book-list.md) §3)이 화면(`#app`)을 밀어 내고 되돌리는 일: 패널의 자리, 밀어 낸 길이, 밀려난 화면을 덮는 바탕, 접히는 움직임, 열린 패널이 상단 바의 크기 변화를 따라가기 ([ADR-058](decisions/058-calendar-list-only.md) §3, [ADR-062](decisions/062-small-top-bar-title-start.md) §6) | ~210    |
| `js/app/profile-menu.js`           | 프로필 단추와 메뉴([ADR-092](decisions/092-profile-menu-and-settings-list.md) §1, §2, §4, [ADR-094](decisions/094-profile-name-photo-and-sync.md) §3). 단추(`makeProfileButton`, 사진, 이름이나 이메일의 첫 글자, 사람 아이콘)는 홈의 인사말 줄과 상단 바에 있고, 메뉴(`#profile-menu`)는 하나라 누른 단추 아래에 연다. 「Google 계정 연결」이나 머리 줄(이름과 이메일, 「편집」), 「프로필 편집」(연결하지 않았을 때), 「독서 여정」, 「설정」, 저작권과 버전 줄이다(줄의 차례는 `menuRows`). 로그인 상태나 프로필이 바뀌면 `refreshProfile`이 다시 그린다. ‹ 단추가 있는 화면을 들어온 곳의 표시와 함께 여는 `enterScreen`(메뉴 항목은 `wireMenuScreen`)과, 그 화면의 ‹ 단추 `makeBackButton`(방문 기록을 하나 되돌아가거나 홈으로 바꾸고, 메뉴에서 들어왔으면 메뉴를 열어 그 항목에 포커스를 둔다)이 여기 있다(ADR-092 §3) | ~400    |
| `js/app/stats.js`                  | 독서 여정 화면 `/stats`([ADR-102](decisions/102-reading-grid-picture.md) §1, §8, §9). 「성서 읽기」의 격자(`reading-grid.js`의 `mountGridCanvas`가 확대와 옮기기도 맡는다), 그 아래 도구 줄(칸을 누른 결과의 한 줄과 확대 단추 셋), 상태의 한 줄(상태와 「다시 시도」, 완독한 회차의 그림 제목), 완독 직후의 「그림에 넣을 이름」 칸과 「그림 저장」 단추, 숫자, 스크린 리더용 책마다의 목록을 그린다. 절 번호와 누른 칸의 한 줄에 쓸 장 파일을 받는다(`loadChapter`). 그림 정하기의 차례(`reading-rounds.js`의 `choosePicture`)에 실제 저장과 동기화(`driveSync.syncOnce`)를 넘기고 결과에 따라 그림을 받거나(사용자 자료 DB의 `art:<식별자>`) 상태의 글을 보인다. 동기화가 기록을 합치면 `window.readingStats.refresh`로 다시 그린다 | ~700    |
| `js/app/churches.js`               | 가까운 교회 찾기 `/churches`, `/churches/<식별자>`([ADR-111](decisions/111-church-finder.md) §1, §2, §8, §9). 찾기 화면(지도의 자리, 「위치 찾기」 카드, 교구와 교무구로 묶은 목록, 가까운 순), 교회 화면, 위치 동의 모달을 그린다. 교회의 자료(`lectionary/churches.json`)를 화면을 처음 열 때 받는다. 위치는 메모리에만 두고 화면을 떠나면 버린다(`forgetChurchPosition`). 동의와 「지도 보기」를 누른 것은 그 기기에 기억한다. `church-map.js`의 `mountChurchMap`을 `setChurchMap`으로 받아 지도의 자리에 넣는다 | ~1,200  |
| `js/app/art-export.js`             | 완독한 그림의 저장과 공유([ADR-102](decisions/102-reading-grid-picture.md) §11, 이슈 #1228). 회차 하나의 독서 기간과 읽은 시간을 읽은 기록에서 세고(`roundSpan`), 격자 그림을 칸마다 8배로 키운 인스타그램 피드 4:5(2160×2700)의 PNG에 제목, 작가와 연도, 사용자가 적은 이름, 「N번째 성서 완독」, 기간, 시간을 적고 그림 안의 오른쪽 아래에 무채색 십자가를 둔다(`makeRoundPng`, 십자가의 밝기 방향은 `crossTone`). 휴대폰과 태블릿은 공유 창에 넘기고, 큰 화면과 공유 창이 없는 기기는 내려받는다(`deliverPng`). 읽은 기록의 회차 규칙은 `reading-rounds.js`의 `roundLogEntries`를 쓴다 | ~430    |
| `js/app/profile.js`                | 프로필의 이름과 사진([ADR-094](decisions/094-profile-name-photo-and-sync.md)). 계정의 이름과 사진(`onAccountInfo`, 사진은 주소가 바뀌면 한 번 받아 사용자 자료 DB에 둔다, 로그아웃하면 `forgetAccount`), 앱 안의 이름과 사진(동기화 문서의 `profile`), 보이는 것(`profileView`, `greetingName`), 「이름과 사진 가져오기」(`importFromAccount`). 바뀌면 `app-profile-change`를 보낸다 | ~380    |
| `js/app/profile-edit.js`           | 프로필 편집([ADR-094](decisions/094-profile-name-photo-and-sync.md) §4). 휴대폰의 `/profile` 화면(`renderProfileView`)과 큰 화면의 프로필 단추 아래 팝오버(`openProfileEdit`, [ADR-105](decisions/105-popover-and-panel.md) §5), 카메라 표시의 「사진 고르기」와 「사진 찍기」, 「이동 및 크기 조절」(256×256 JPEG으로 자른다) | ~470    |
| `js/app/reminders-ui.js`           | 전례독서 알림의 종 단추(`makeBellButton`)와 화면([ADR-109](decisions/109-prayer-reminders-web-push.md) §7). 휴대폰의 `/settings/reminders` 화면(`renderRemindersView`)과 큰 화면의 프로필 단추 아래 팝오버(`openReminders`) |
| `js/app/reminders.js`              | 전례독서 알림의 시간표와 푸시 구독(ADR-109 §8). 화면의 줄과 서버의 값을 서로 바꾸고 다음 알림을 찾는 순수 함수, 켜고 고치고 끄고 앱을 열 때 확인하는 `createReminders` |
| `js/app/storage.js`                | localStorage 헬퍼, UI 공유 상수, 북마크 두 사본을 수정 시각을 올리지 않고 고쳐 쓰는 `rewriteBookmarks`, 전례독서 트랙 기억(`bible-lectionary-track`)과 독서 카드 접힘 기억(`bible-lectionary-cards-folded`), 마지막 캘린더 보기(`bible-calendar-last-view`), 자동 업데이트 스위치(`bible-auto-update`), 「키보드 단축키」 스위치(`bible-key-shortcuts`)와 글자 키 단축키의 판정 `keyShortcutAllowed`(ADR-091 §8), 디버그 모드 스위치(`bible-debug`. 바뀌면 `watchDebug`로 다른 모듈과 탭에 알린다, [ADR-077](decisions/077-debug-switch-and-diagnostics.md) §1), 해 질 때 저녁기도의 위치(`bible-sunset-place`), 오디오의 들은 구간(`bible-audio-heard`) | ~960    |
| `js/app/settings-ui.js`            | 큰 화면의 설정 팝오버(프로필 단추 아래, ADR-092 §3)와 모바일 설정 화면(섹션 넷과 섹션마다의 카드, 휴대폰 화면의 ‹ 단추, ADR-041, [ADR-090](decisions/090-home-tab-and-navigation.md) §4, [ADR-092](decisions/092-profile-menu-and-settings-list.md) §3, §5), 상단 바의 프로필 단추와 설정 패널을 여는 `window.openSettings`, 외관 적용(테마, 글자 크기, 절기의 바탕과 `theme-color`, 시작 화면의 색 저장. [ADR-088](decisions/088-seasonal-visual-system.md)), 인용과 주석 토글, 화면 꺼짐 방지(스위치와 시간 슬라이더, 마지막 사용 뒤의 화면 켜 두기 요청과 해제, [ADR-065](decisions/065-keep-screen-awake.md)), Drive 줄(연결, 로그아웃(ADR-094 §5), 끝나지 않은 삭제를 알리는 `.settings-drive-note`), 「자동 업데이트」 스위치와 끄면 보이는 「업데이트 지금 확인」 줄([ADR-067](decisions/067-auto-update.md) §3), 「키보드 단축키」 스위치와 키 표시를 숨기는 `applyKeyShortcuts`(ADR-091 §8), 「디버그 모드」 스위치와 켠 동안의 「진단 정보 보내기」, 「재생 기록 지우기」, 보내기 전의 동의 창(`#diag-modal`. 보내거나 복사하면 「디버그 모드」를 끈다, [ADR-077](decisions/077-debug-switch-and-diagnostics.md) §2, §4). 로그인 상태가 바뀌면 두 화면을 모두 다시 그린다 | ~2,010  |
| `js/app/fonts.js`                 | 화면 글꼴과 본문 글꼴([ADR-101](decisions/101-font-settings-and-type-panel.md)): 고른 글꼴을 받은 뒤 바꾸고 읽던 자리를 지키기(`chooseFont`, `applyFont`), 오프라인으로 시작했을 때 받아 둔 굵기 확인(`initFonts`), 고르지 않은 글꼴의 파일 지우기(`dropUnchosenFontFiles`), 고르는 곳의 안내(`offlineNoteFor`), 본문을 붙인 뒤 그 글꼴을 0.8초까지 기다리기(`settleBodyFont`), 다음 장과 화면 글의 조각 미리 받기(`prefetchBodySlices`, `UI_CHARS`). 목록은 `js/pre-fetch.js`의 `FONT_CATALOG` | ~300    |
| `js/app/share.js`                 | 공유 단추([ADR-116](decisions/116-lectionary-share.md)). 전례독서와 장 화면이 함께 쓴다. 기기의 공유 창을 열거나 링크를 복사하고(`buildShareButton`), 장 화면에서 공유할 제목과 주소를 만든다(`SHARE` 마커 블록) | ~85 |
| `js/app/type-panel.js`            | 장 화면과 전례독서의 글자 단추(`buildTypeButton`)와 글자 패널(설정 「모양」의 앞 네 줄 `makeAppearanceRows`. 휴대폰은 시트, 큰 화면은 글자 단추 아래의 팝오버, [ADR-101](decisions/101-font-settings-and-type-panel.md) §6) | ~200    |
| `js/app/install.js`                | PWA 설치 감지, 인앱브라우저 자동 전환, 안내 모달, 설치 안내 넛지                                                                                                                                          | ~845    |
| `js/app/search.js`                 | 검색 워커 연결, 결과 그리기, 이력 패널, 시트([ADR-033](decisions/033-search-options.md)). 쪽 링크는 포커스 키를 달고(라우터가 포커스를 돌려준다. ADR-031 §5), 쪽이 바뀌면 라이브 영역이 말로 알린다. 결과 건수 줄은 `h2`다 | ~1,595  |
| `js/app/reading-context.js`        | 현재 책과 장, 절 선택 모드의 공유 상태                                                                                                                                        | ~35     |
| `js/app/verse-spec.js`             | 절 스펙의 파싱, 비교, 직렬화, 병합. 북마크에 저장하는 표기 `verseNumberSpec`, 옛 버전 표기를 옮기는 `wholeVerseSpec`(ADR-010 「옛 저장값」), `verseInstanceKey`, 바깥에서 들어온 절 범위를 검사하는 `isWellFormedSpec`(가져오기 파일과 주소가 함께 쓴다. ADR-040). 다른 모듈에 의존하지 않는다(leaf. ADR-034). ADR-038 §3의 렌더 기반이다            | ~455    |
| `js/app/church-map.js`             | 가까운 교회 찾기의 지도 자리([ADR-111](decisions/111-church-finder.md) §4). 「지도 보기」와 안내, 지도 문서(`js/map/map.html`, 그 스크립트 `js/map/map-frame.js`와 검사 `js/map/church-map-protocol.js`)를 넣는 sandbox 프레임, 메시지 채널, 받지 못했을 때의 안내(`mountChurchMap`). 찾기 화면이 불러온다 | ~330    |
| `js/app/masked-address.js`         | 방문 기록에 싣는 주소(`pageViewAddress`, ADR-041 §8). 전례독서 주소에서 고른 전례일, 트랙, 독서 세트, 본기도를 뺀다. `gtag-init.js`와 `routing.js`가 함께 쓰고, 빼는 값의 목록(`PICK_KEYS`)은 공유 단추(`lectionary-share.js`)도 쓴다. 애널리틱스 파일을 막거나 그 파일이 실패해도 라우터가 불러와지게 따로 둔다 | ~30     |
| `js/app/season.js`                 | 날짜 계산과 절기의 경계(설계서 §4.1, §4.2, §4.4, §4.5). 부활절 계산(computus), 대림 1주일, 주의 세례 주일, `seasonOf`, 시작 화면의 색을 저장할 때 쓰는 절기의 시작일 목록 `seasonStarts`. 교회력 엔진이 불러 쓰고, 화면의 바탕을 정하는 `settings-ui.js`가 앱이 시작할 때 쓴다([ADR-088](decisions/088-seasonal-visual-system.md) §1). 다른 모듈에 의존하지 않는다 | ~240    |
| `js/app/liturgical-engine.js`      | 교회력 엔진(`season.js`에만 의존한다. ADR-037 §6). 계산(A1-a, 설계서 §4)은 규칙의 평가, 연중 주차, 주기, 기간 축이고, 날짜 계산과 부활절 계산(computus)과 절기의 경계는 `season.js`에 있다. 조회(A1-b, 설계서 §5)는 두 묶음 프리로드, `resolveDate` 후보 집합, `findReadings`, `findCollects`, `findHalfVerse`다. 우선순위, 지정 전례일, 전례색, 재일, 옮김(B1, 설계서 §6)은 범주 순서, 재분류, `fastOf`, 연도 단위 옮김 계산 `computeTransfers`, 선택 봉헌 `setActivatedOptionals`다. 교회력을 계산하는 범위(1583-9999. `MIN_YEAR`, `MAX_YEAR`, `isComputableYear`, `isComputableDate`)의 기준이며, `resolveDate`는 범위 밖이면 `null`을 돌려준다. 부팅할 때 싣지 않는다. 전례독서와 캘린더가 `import`하고, 그 둘을 `routing.js`가 그 화면에 처음 갈 때 `import()`로 불러온다 | ~2,180 |
| `js/app/office-engine.js`          | 성무일과 엔진(ADR-056). 교회력 엔진이 정한 그날의 전례일을 기도서 「성무일과 전례독서」 표(`office-readings.json`)에 이어, 그날의 줄을 찾고 아침기도(시편과 구약)와 저녁기도(시편과 서신과 복음)로 나눈다. 순수 함수는 `OFFICE_LOOKUP` 마커 블록이고(`buildOfficeIndex`, `officeCycleOf`, `officeDayIn`), 표를 받는 `preloadOffice`와 `findOffice`가 캘린더 목록과 전례독서의 아침기도, 저녁기도 탭에 값을 준다. 예식문의 조립은 `OFFICE_RITE` 마커 블록이다(`buildRite`, ADR-059. 날마다 바뀌는 자리가 없는 낮기도와 밤기도는 `buildFixedRite`, ADR-068, ADR-071). 받아 둔 예식문 데이터로 낮기도와 밤기도를 조립해 주는 `findFixedRite`는 블록 밖에 있다. DOM을 쓰지 않는다 | ~220    |
| `js/app/sunset.js`                 | 해 지는 시각과 저녁기도를 여는 시각([ADR-074](decisions/074-evening-prayer-at-sunset.md) §2, §3). 그날의 일몰(`sunsetMinutes`, NOAA의 간단한 천문 계산식), 저장한 위치와 시간대로 고른 오늘의 시각과 그 까닭(`eveningStartOf`. 위치가 없거나 시간대가 바뀌었거나 일몰이 14시 전이나 21시부터면 17시), 설정 줄 이름 옆의 글(`eveningCaption`). 시각으로 고르는 전례독서의 탭(`officeTabAt`, ADR-074 §1. `lectionary.js`에서 옮겼다)과 홈의 기도 단추(`homePrayersAt`, [ADR-090](decisions/090-home-tab-and-navigation.md) §6)도 여기에 있다. 위치는 인자로만 받고 저장소, 네트워크, 시계를 읽지 않는다 | ~115    |
| `js/app/diagnostics.js`            | 진단 정보([ADR-077](decisions/077-debug-switch-and-diagnostics.md) §4, §5). 재생 기록, 동기화 기록, 화면 진단 정보(dev 호스트에서는 드라이브 확인의 결과까지)를 한 글로 묶고(`buildReport`), 이메일 주소와 토큰 모양의 값을 가리고(`scrubReport`), 파일 이름을 짓고(`reportFileName`), 기기의 공유 창에 넘기거나 복사한다(`sendReport`). 받는 곳은 `HELP_ADDRESS`. `settings-ui.js`가 「보내기」를 누를 때 `import()`로 불러온다 | ~115    |
| `js/app/drive-check.js`           | dev 호스트의 「드라이브 확인」(설계 `design/drive-sync-redesign.md` 「구현 전에 확인할 것」). 로그인한 계정의 appDataFolder에 시험 파일을 만들고 고치고 지우며 `userinfo`의 `sub`, 목록과 올리기 응답의 `md5Checksum`과 `version`, `modifiedTime`, 목록에 보이기까지의 시간, 크기마다 올리는 시간을 재어 글로 돌려준다(`runDriveCheck`). `settings-ui.js`가 「시작」을 누를 때 `import()`로 불러오고, 결과는 진단 정보의 맨 끝 절이 된다 | ~290    |
| `js/app/dev-seed.js`              | dev 호스트의 시험 기록([ADR-110](decisions/110-dev-test-record.md)). 설정 「디버그 모드」의 dev 전용 단추가 `import()`로 불러온다. 1회차를 마친 직후의 읽기 기록을 심고(`plantSeed`, 심기 전의 기록은 사용자 자료 DB의 `meta`에 보관), 되돌린다(`restoreSeed`). 운영 주소, 동기화를 켠 기기, 연결한 기기에서는 거절한다 | ~250    |
| `js/app/release-notes.js`          | 업데이트 모달의 릴리스 노트([ADR-075](decisions/075-update-notes-dialog.md) §3, §4). GitHub API에서 그 버전의 Release 본문을 받고(`fetchReleaseNotes`, 읽을 태그의 차례는 `releaseNotesTags`, 8초 시한), 노트가 쓰는 마크다운의 일부(문단, 제목, 목록, 굵게, 코드, `https://` 링크)를 읽어(`parseReleaseNotes`) 요소로만 그린다(`renderReleaseNotes`). `app.js`가 모달을 열 때 `import()`로 불러온다 | ~240    |
| `js/app/eucharist-rite.js`         | 감사성찬례 예식 모듈(ADR-086). 그날의 처음 값과 특정문, 화면에 열린 날짜의 절기 특정문을 정하고(`EUCHARIST_DAY` 마커 블록, `eucharistDefaults`, `properSetOf`, `eucharistSeasonSetOf`, `riteAvailable`), 예식문 데이터와 그날의 본기도, 독서, 주소의 고른 값으로 그릴 블록의 차례를 조립한다(`EUCHARIST_RITE` 마커 블록, `buildEucharistRite`, 특별절기 예식의 표 `SPECIAL_JOINS`). 안내의 「절기에 맞는 다른 …」이 여는 시트의 목록도 낸다(`eucharistPropersLink`, `eucharistPropersSheet`, ADR-086 §9). 데이터는 `preloadEucharistRite`가 예식문을 볼 때만 받는다. DOM을 쓰지 않는다. `lectionary.js`가 `import`한다 | ~1,320 |
| `js/app/lectionary-share.js`       | 전례독서에서 공유하는 주소를 만들고(`LECTIONARY_SHARE` 마커 블록) 제목 표시줄의 공유 단추에 넘긴다([ADR-116](decisions/116-lectionary-share.md)). 단추와 공유 창은 `share.js`가 맡는다 | ~50     |
| `js/app/lectionary.js`             | 전례독서 뷰. `/lectionary[/YYYY-MM-DD]`를 맡는다. 순수 모델 `buildLectionaryModel`은 초기 선택, 트랙, 대안 세트 네 갈래(「또는」, 조건부, 괄호 선택 구절 합침, 앞 본문의 일부인 「또는」 합침), 독서 카드, 본기도, 전례독서 목록, 헤더 색, URL 상태를 만든다(`LECTIONARY_MODEL` 마커 블록). DOM은 본기도와 그다음 독서 네 슬롯(`appendVerses`로 계응 시편과 영광송 1회, 선택 구절 〔 〕), 전례독서 목록, 독서 카드, 「독서 · 본기도」 세그먼트, 본기도 번호를 그리고, 머리의 제목 자리에 날짜 이동 줄(`commitTitleDateNav`. 세 칸은 `commitDateBar`가 그리고 캘린더와 공유한다)을 그린다. 다시 그리는 링크는 포커스 키만 단다(포커스는 라우터가 돌려준다). 엔진을 처음 쓰는 화면이다([ADR-038](decisions/038-calendar-lectionary-ui.md) §3). 머리와 실패 화면은 `views.js`의 것을 쓴다. 부팅할 때 싣지 않는다. `/lectionary`(또는 캘린더 탭)에 처음 갈 때 `routing.js`가 `import()`로 불러온다 | ~1,680 |
| `js/app/calendar.js`               | 캘린더 탭. `/calendar[/YYYY-MM]` 월간 표와 `/calendar/list[/YYYY-MM-DD]` 목록을 맡는다. 큰 화면의 월간 표는 한 주가 한 줄인 표를 위아래로 이어 그린다(`commitWeeks`, [ADR-093](decisions/093-continuous-month-table-and-sunday-rite.md) §1). 순수 모델 `buildWeek`, `weekCellOf`, `calendarDay`는 칸마다 날짜와 전례색 `colors`, 이름 하나(대표. 격자 평일이면 사계재, 번호 주일 「연중29주」), 다른 성인 한 줄, 감사성찬례의 장절, 링크 이름을 정한다(`CALENDAR_MODEL` 마커 블록). 칸에 마우스나 키보드 초점을 두면 목록 줄을 미리 보인다(`attachPeek`). 머리의 날짜 이동 줄은 전례독서와 같다. 월간과 목록은 줄과 칸의 글이 전례독서 모델에서 오므로(`listRowOf`, `headLinesOf`) 독서 묶음도 프리로드한다. 목록과 월간 표는 위아래로 이어져, 경계 요소 둘을 `IntersectionObserver`로 보며 줄을 한 주씩 더하고 먼 줄을 내린다(`startListScroll`). 스크롤이 멈추면 맨 위 줄의 날짜를 주소에 남긴다(`saveTopRow`). 목록 줄은 그날 읽은 기도에 점을 두고, 기록이 바뀌면 달라진 줄만 고친다(`refreshReadMarks`, `window.calendarMarks`, [ADR-103](decisions/103-office-days-week-line.md) §8). 이름, 날짜, 색 함수와 날짜 이동 줄은 `lectionary.js`에서, 계산 범위 판정은 엔진에서, 머리와 실패 화면은 `views.js`에서 `import`한다([ADR-038](decisions/038-calendar-lectionary-ui.md) §1, §2). 부팅할 때 싣지 않는다. `/calendar`에 처음 갈 때 `routing.js`가 `import()`로 불러온다 | ~3,300 |
| `js/app/bookmark-core.js`          | DOM이 없는 북마크 로직(트리 조회, 삽입, 삭제, href와 공유, 정렬과 최근 본 순서, 활성 경로 판정 함수, 옛 버전 절 범위 옮기기 `migrateLegacyBookmark`). `window` 파사드 없이 다른 모듈이 `import`로 쓴다(자기 `<script>` 태그는 있다. ADR-034) | ~455    |
| `js/app/bookmark-modals.js`        | 북마크 모달 7종(확인, 새 폴더와 폴더 수정, 폴더 콤보박스, 저장과 편집, 병합, 가져오기, 이동 선택기)과 렌더 콜백 의존성 주입, 하나로 모은 Esc 스택(`closeTopmostModal`)(ADR-034). 가져오기는 파일을 읽고 성서 목록을 받아 대화상자를 열고 저장하는 일만 하고, 검사와 계산은 `bookmark-import.js`에 맡긴다. 확인 모달에서 취소 단추를 숨긴 알림 `openNoticeModal`(통독 축하, ADR-069 §3) | ~1,035  |
| `js/app/bookmark-import.js`        | 북마크 가져오기의 계산(`IMPORT_CALC` 마커 블록, 화면을 만지지 않는다). 파일의 겉모양(`_readImportFile`), 항목을 하나씩 검사해 어긋난 것만 빼고 64자가 넘는 메모와 폴더 이름은 줄이고 옛 버전의 절 범위를 옮기기(`_prepareImport`, [ADR-040](decisions/040-bookmark-import-items.md)), 병합과 크기 검사와 누를 때의 안내(`_pressImport`). 메모와 폴더 이름의 상한 `BOOKMARK_NOTE_MAX`, `FOLDER_NAME_MAX`도 여기 있다. 태그 없이 `import`로 불러온다 | ~505    |
| `js/app/bookmark.js`               | 북마크 **목록(시트)과 제목 줄의 조정 모듈**. 목록 생명주기와 머리(새 폴더, 더 보기), 북마크 목록 단추([ADR-096](decisions/096-bookmark-ribbon-and-list.md) §5), 초기화 연결, 파사드, `keydown` 처리와 Drive 연결 해제 모달(「파일 유지」, 「파일도 삭제」)을 맡는다. 트리 그리기, 제스처, 선택, ⋯ 메뉴, 절 선택은 아래 5개 모듈로 나눴다(ADR-034 후속, 2026-06-11) | ~570    |
| `js/app/bookmark-tree.js`          | 트리 그리기. 행별 빌더(스와이프 액션, 드래그 핸들, 선택 원, 폴더 읽기 버튼), `renderBookmarkTree`(목록 본문), `_rerenderActiveBookmarkTree` 허브(리본도 다시 칠한다), 큰 화면의 터치 기기에서 줄마다의 「더 보기」(`_buildRowMore`), 드로어 키보드 내비게이션. 목록 끝의 고칠 수 없는 「읽던 위치」 폴더(`_buildReadingFolder`, `_buildReadingBookmark`, [ADR-069](decisions/069-reading-progress.md) §5) | ~745    |
| `js/app/bookmark-gestures.js`      | 제스처 엔진. 드래그로 순서 바꾸기(≡ 핸들에서만 시작한다. ADR-010 개정), 스와이프 액션 노출, 스와이프를 놓을 때의 계산(`SWIPE_GESTURE` 마커 블록, 유닛 테스트), 통합 포인터 핸들러      | ~505    |
| `js/app/bookmark-select.js`        | 선택 삭제 모드. 선택 상태, 폴더를 고르면 안의 항목도 고르는 계산(`BOOKMARK_SELECT` 마커 블록), `#bm-select-bar` 독(공유, 이동, 삭제), 전체 선택 ([ADR-029](decisions/029-mobile-tab-bar.md) 개정) | ~365    |
| `js/app/bookmark-menu.js`          | 목록 머리의 「더 보기」. ⋯ 메뉴(선택, 절 선택, 내보내기, 가져오기), 정렬 기준과 순서 라디오, 전체 선택 단추, `exportBookmarks`                                       | ~440    |
| `js/app/bookmark-verse-select.js`  | 절 선택 모드. 본문에서 절을 누르면 고른 절 가까이에 `#verse-select-bar`(손잡이, 진행 중인 절 스펙, 북마크와 복사)가 뜬다. 자리의 계산(`VERSE_BAR_PLACE` 마커 블록)과 손잡이([ADR-096](decisions/096-bookmark-ribbon-and-list.md) §7). 조정 모듈을 다시 호출하지 않는다                                                                          | ~150    |
| `js/app/bookmark-ribbon.js`        | 장 화면의 리본(`#chapter-ribbon`). 빈 리본은 그 장을 저장 창 없이 저장하고(보던 절 `at`), 채운 리본은 장 전체 북마크를 지우고 글만 있는 알림을 보인다([ADR-096](decisions/096-bookmark-ribbon-and-list.md) §1-§3) | ~180    |
| `js/app/bookmark-read.js`          | 북마크 모아 읽기. 폴더 단위 연속 읽기 화면이다(`appendVerses`로 절 부분집합을 그리고, 인접한 연속 본문은 합치고, 중첩 폴더는 소제목으로 나눈다) ([ADR-035](decisions/035-bookmark-reading-view.md)) | ~475    |
| `js/app/reading-progress.js`       | 읽기 기록([ADR-069](decisions/069-reading-progress.md)). 장의 횟수, 완독과 통독, 책의 읽던 위치와 그 주소를 계산하고(`READING_CALC` 마커 블록), 절 요소마다 보인 시간을 재어 장을 읽었는지 판단하며(`READING_TIMING` 블록과 장 화면의 재기), 오디오의 들은 구간을 합친다(`AUDIO_HEARD` 블록). 통독 횟수가 오르면 축하 대화상자를 한 번 띄운다(`cheerIfDue`). 태그 없이 `import`로 불러온다 | ~525    |
| `js/app/office-log.js`             | 그날의 전례독서를 그날 읽은 기록([ADR-103](decisions/103-office-days-week-line.md)). 읽기 기록의 `offices`를 쓰고 읽는 순수 함수(`addOffice`, `officesOn`, `weekDays`, `weekLabel`)와, 전례독서 화면의 측정마다 판정의 대상 줄을 모두 읽었는지 보고 그날의 글자를 저장하는 `judgeOffice`. `reading-progress.js`, `home.js`, `routing.js`, `calendar.js`가 불러온다 | ~300    |
| `js/app/citations.js`              | 인용 칩의 중복 제거와 그리기, 인용 본문 바텀 시트(확장 화면, 드래그로 크기 조절), 주석이 붙는 낱말의 위 첨자, 클릭 툴팁([ADR-022](decisions/022-citations-and-annotations.md)). 시트 머리의 뒤로 꺾쇠는 `headerIcon`으로 그린다 | ~1,135  |
| `js/app/parallels.js`              | 단락 단위 병행 본문. `chapter.parallels`를 범위 시작 절의 ※ 표지로 그리고, 누르면 주석과 같은 모양의 툴팁이 나온다. 그 안의 출처를 누르면 `#cite-sheet`가 열린다 ([ADR-027](decisions/027-source-dsl-and-parallel-passages.md)) | ~295    |
| `js/app/tab-history.js`            | 탭별 라우트와 스크롤 위치 복원. 탭은 홈, 성서, 검색, 북마크, 캘린더이고, 홈 탭은 늘 홈으로 가며 `/settings`도 홈 탭이다. 성서 목록과 읽기 화면은 성서 탭이 기억한다([ADR-090](decisions/090-home-tab-and-navigation.md) §2, §3). 뒤로 가기와 같은 방식(POP)으로 `popstate`와 탭 전환에서만 복원한다. `/lectionary`와 `/calendar`는 캘린더 탭이고, 전례독서에서 누르면 그 독서의 날로 간다. 마지막 캘린더 보기는 따로 기억한다. 업데이트로 다시 불러올 때는 기억을 `sessionStorage`에 적어 이어 간다(`saveForUpdate`, ADR-067 §4) ([ADR-031](decisions/031-tab-history-restore.md))           | ~480    |
| `js/app/data-fetch.js`             | 데이터 가져오기(books, version, chapter, prologue 요청과 `booksCache`, `appVersion` 캐시). 다른 모듈에 의존하지 않는다(ADR-034 PR2)                                                                   | ~90     |
| `js/app/audio-player.js`           | 오디오 바(`#audio-bar`)의 생명주기와 그리기(ADR-034 PR1). 작은 화면의 바는 재생 단추와 플레이어 열기 단추(진행선만)다([ADR-100](decisions/100-audio-bar-and-large-player.md) §1). 큰 화면의 제목 줄 왼쪽 끝에 헤드폰 단추를 넣고 빼며, 제목 줄 아래의 재생 위치 선을 그린다(ADR-100 §2, §3). 장 화면을 그릴 때 그 장을 재생 모듈의 플레이어에 넣고(`attach`) 플레이어의 상태를 그린다. 다시 그릴 때 바의 컨트롤에 있던 키보드 포커스를 돌려준다. mp3를 불러오지 못하면 까닭을 확인해 안내를 고르고, 재생하던 소리가 멈췄으면 스크린 리더에도 알린다(ADR-016 D4) | ~465    |
| `js/app/audio-engine.js`           | 오디오 재생 모듈([ADR-073](decisions/073-continuous-audio.md) §6). 앱이 켜져 있는 동안 플레이어(`<audio>`) 하나를 쓰고, 장이 바뀌면 같은 플레이어에 그 장을 넣는다. 다음 장과 앞 장 고르기(`stepChapter`. 외경 배치, 머리말, 녹음 목록. 장 화면의 ‹ ›도 같은 차례를 쓴다, `readingStep`, [ADR-099](decisions/099-chapter-steps-picker-book-list.md) §2), 연속 재생(다음 장이 있으면 반복 재생으로 두어 저절로 끝나기 전에 넘긴다)과 화면 따라가기(`go`. 사용자가 하던 일이 있으면 미룬다), 다음 장의 mp3와 본문 미리 받기, 잠금 화면의 장 이름과 단추(`navigator.mediaSession`)를 맡는다. 재생한 구간을 장마다 모아 두고(`bible-audio-heard`, `_flushHeard`), 재생이 끝나면 끝까지 들은 장을 읽기 기록 모듈에 알리며([ADR-069](decisions/069-reading-progress.md) §1), 멈춘 자리를 저장한다(`bible-audio-pos`). 타이머를 켜고 끄는 일도 이 모듈을 거친다(`setSleepTimer`). 설정 「디버그 모드」를 켠 동안 재생 기록을 적고 끄면 지운다(`bible-audio-log`, [ADR-077](decisions/077-debug-switch-and-diagnostics.md) §3) | ~1,095   |
| `js/app/audio-sheet.js`            | 플레이어 시트(`#audio-sheet`, [ADR-073](decisions/073-continuous-audio.md) §5)와 큰 화면의 플레이어([ADR-100](decisions/100-audio-bar-and-large-player.md)). 재생 위치 막대, 앞 장과 다음 장과 재생 단추, 재생 속도 칸, 타이머 칸과 고르기를 그리고 여닫는다. 큰 화면에서는 같은 패널을 떠 있는 한 줄짜리 바나 PC의 오른쪽 끝에 붙인 패널로 놓고, 보이고 숨긴 상태와 옮긴 자리를 기억하며, 손잡이로 끌고 누르고 화살표 키로 옮긴다. 바와 시트가 함께 쓰는 표기(`formatTime`, `openLabel`)도 둔다. 태그 없이 `audio-player.js`가 `import`로 불러온다 | ~400    |
| `js/app/audio-timer.js`            | 타이머([ADR-073](decisions/073-continuous-audio.md) §4). 끝 시각, 시간이 지났는지의 확인(`checkTimer`), 시간이 지난 뒤 듣던 장의 끝까지 남은 시간(`timerLeftSec`), 남은 시간의 표기를 맡는다. 멈추는 일은 재생 모듈이 장 끝에서 한다. 재생 모듈만 타이머를 바꾸고, 바와 시트는 표기 함수만 가져온다 | ~200    |
| `js/app/home.js`                   | 홈 화면([ADR-090](decisions/090-home-tab-and-navigation.md) §5, §6, ADR-088 §2). 인사말, 히어로(날짜, 전례일, 지금 드릴 기도의 단추. 단추는 `sunset.js`의 `homePrayersAt`으로 고른다. 이번 주 줄은 `office-log.js`의 `weekDays`, [ADR-103](decisions/103-office-days-week-line.md) §5), 읽던 위치, 최근 북마크를 그린다(`renderHome`). `routing.js`가 `/`에서 부른다. 교회력 모듈은 화면을 그린 뒤 `import()`로 받아 전례일의 이름을 채운다(`calendar.js`의 `heroDayOf`) | ~440    |
| `js/app/views.js`                  | 렌더 헬퍼, 화면 그리기 함수(코드의 `Views` 구역), `appendVerses` 절 그리기, 성서 목록의 구분 탭 `buildDivisionTabs`(전례독서의 탭 줄과 같은 `.top-tabs`. 탭의 `data-focus-key`로 라우터가 다시 그린 뒤 포커스를 돌려준다), 책 이름과 헤더를 자동으로 짧게 표시하는 처리, 전체 화면 실패(본문은 `commitFailure` 하나가 그린다. 캘린더와 전례독서의 머리와 실패 화면은 `commitLiturgicalTitle`, `renderLiturgicalFailure`이고 두 화면 모듈과 라우터가 함께 쓴다. 화면 모듈을 받지 못해도 그릴 수 있게 부팅 모듈에 둔다. 성서 화면의 실패 화면은 `renderBibleFailure`이고, 머리는 장 목록과 성서 목록의 머리를 그리는 함수를 함께 쓴다. [ADR-024](decisions/024-book-list-tabs-and-header-nav.md) §6. 검색이 결과를 받지 못했을 때는 `renderSearchFailure`가 결과 자리에만 그린다. [ADR-048](decisions/048-mobile-search-input-on-top.md) §6). 데이터 가져오기는 data-fetch.js로, 오디오는 audio-player.js로, 탭 인디케이터는 tabbar.js로, 라우팅은 routing.js로 옮겼고, 당겨서 새로 고침(PTR)은 제거했다(ADR-034). 성서 목록의 책 링크는 책마다의 읽던 위치다(`bookListHref`, [ADR-069](decisions/069-reading-progress.md) §4). 장 화면의 ‹ ›와 화살표 키, 장 고르기 패널의 책과 장, 마지막으로 읽은 때, 성서 목록의 「성시」와 큰 화면의 묶음([ADR-099](decisions/099-chapter-steps-picker-book-list.md)) | ~2,350 |
| `js/app/routing.js`                | URL 파싱(`parsePath`. `/lectionary`의 쿼리 상태를 포함하고, 여러 구간의 절 범위는 앱이 쓰는 표기만 강조한다. 앞뒤 쉼표는 떼고 `verse-spec.js isWellFormedSpec`으로 검사한다), SPA 내비게이션(`navigate`), `route()` 조정 함수(`/`는 홈이고 `home.js`의 `renderHome`을 부른다. 앱을 새로 열면 홈이다, [ADR-090](decisions/090-home-tab-and-navigation.md) §2, §4), 페이지 메타 정보와 분석, 읽기 위치 스크롤 추적, 링크 클릭과 `popstate` 리스너(ADR-034 PR5a). 링크 클릭 인터셉터가 같은 화면을 다시 그리는 링크의 자리를 재 두었다가 `route()`의 `finally`에서 돌려주고(ADR-031 §5), 페이지 안 링크(「본문 바로가기」)는 라우트하지 않고 대상으로 포커스만 옮긴다. 캘린더와 전례독서 모듈은 그 분기에서 처음 갈 때 `import()`로 한꺼번에 받고(`openLazyView`. 받은 모듈은 기억해 두어 다시 그릴 때 기다리지 않는다), 받지 못하거나 그리다 오류가 나면 `views.js`의 실패 화면(그 뷰의 제목, 머리, 「다시 불러오기」. [ADR-038](decisions/038-calendar-lectionary-ui.md) §2 「구현」)을 그린다. 성서 화면의 없는 장, 없는 주소, 받지 못한 자료도 `views.js`의 실패 화면이다(`showBibleFailure`, ADR-024 §6). 공용 `catch`도 낡은 `route()`의 실패는 버린다. 장 화면마다 장을 읽었는지 재는 일을 시작하고 멈추며, 성서 목록이 만드는 `?at=`의 절을 읽는다([ADR-069](decisions/069-reading-progress.md) §1, §4) | ~1,175 |
| `js/app/tabbar.js`                 | 탭 바. 활성 상태, 성서 탭을 누를 때의 갈 곳([ADR-090](decisions/090-home-tab-and-navigation.md) §3), 슬라이딩 인디케이터(ADR-034 PR3), 스크롤 축소, 검색 원형(검색 화면으로 가기와 위쪽 입력창 포커스, ADR-048), 설정 「디버그 모드」를 켠 동안의 화면 진단 기록(known-issues §93, §126, [ADR-077](decisions/077-debug-switch-and-diagnostics.md) §3. 붙잡은 길이와 기준 영역은 `bars.js`에서 읽는다) ([ADR-030](decisions/030-morphing-tab-bar.md))              | ~750    |

`bookmark-{tree,gestures,select,menu,verse-select}.js` 5개는 `index.html`에 `<script>` 태그가 없다. `bookmark.js`가 ESM `import`로 불러온다. `bookmark-import.js`도 태그가 없고 `bookmark-modals.js`와 `bookmark.js`가 `import`로 불러온다. `reading-progress.js`도 태그가 없고 `routing.js`, `views.js`, `bookmark-tree.js`가 `import`로 불러온다. 이 모듈은 통독 축하 대화상자를 열려고 `bookmark-modals.js`를 `import`한다. `bookmark-modals.js`는 이 모듈을 `import`하지 않으므로 순환하지 않는다. `audio-engine.js`도 태그가 없고 `audio-player.js`가 `import`로 불러온다. 이 모듈이 라우터와 `app.js`의 함수를 쓸 때는 `window`의 공개 인터페이스(`window.replaceRoute`, `window.routeSeq`, `window.userBusy`)로 호출한다. `routing.js`를 `import`하면 `routing.js`, `views.js`, `audio-player.js`, `audio-engine.js`가 순환하기 때문이다. 교회력 넷(`liturgical-engine.js`, `office-engine.js`, `lectionary.js`, `calendar.js`)도 태그가 없다(위 「로드 방식」).

**`js/sync/` 동기화 계층:**

| 파일                       | 역할                                                                                            | 라인 수 |
| -------------------------- | ----------------------------------------------------------------------------------------------- | ------- |
| `js/sync/state-machine.js` | 동기화 상태 머신(PKCE 단일 경로, [ADR-011](decisions/011-bookmark-sync.md) Phase 2h). 사이클 전체를 Web Lock `bible-drive-sync` 안에서 실행하고, 그 안에서 계정을 판단한 뒤 `cycle.js`를 호출해 그 결과로 상태를 바꾼다([ADR-082](decisions/082-merge-into-signed-in-account.md) §2). 계정 상태는 세션 객체 하나(`_session`)에 둔다. 사이클에서 기다릴 때마다 `_leftSyncing`으로 확인하고, 끄는 길은 `_stopSync` 하나이며, 「파일도 삭제」는 `deleteRemoteFile`이 맡는다 | ~1,250  |
| `js/sync/transport.js`     | PKCE 기본 함수, Drive REST, `/oauth/token` BFF ([ADR-017](decisions/017-oauth-bff-proxy.md)). appDataFolder의 목록(모든 쪽), 내려받기, 올리기, 지우기, 변경 목록의 시작 페이지 토큰과 바뀐 것이 있는지 묻기는 상태 코드를 함께 돌려주고, 드라이브 요청과 토큰 갱신마다 30초(`DRIVE_TIMEOUT_MS`)가 지나면 상태 0으로 끝난다 | ~660    |
| `js/sync/store-v2.js`      | 레코드별 수정 시각(mtime)과 삭제 표시(툼스톤) 병합. 시각이 같은 두 사본의 규칙(`_tieKeeps`), 여러 문서를 차례와 상관없이 합치기(`mergeAll`), 읽기 기록의 병합(`mergeReading`, `sameReading`)과 문서의 모르는 필드 보존([ADR-069](decisions/069-reading-progress.md) §6), 데이터와 문서의 해시(`dataHash`, `docHashMatches`), 새 기기 식별자(`renewDeviceId`), 이 빌드가 모르는 읽기 기록 필드의 이름(`unknownReadingFields`, ADR-081 §7) | ~1,180  |
| `js/sync/drive-files.js`   | 기기마다 기능별 드라이브 파일의 이름과 본문([ADR-081](decisions/081-per-device-sync-files.md) §1). 이름 읽기(`parseName`, 운영이 아닌 주소는 `dev-`), 본문 만들기와 검사(`wrap`, `unwrap`), 동기화 문서를 기능별 데이터로 나누고 되돌리기(`ownFiles`, `docFrom`), 기기 정보(`deviceInfo`). 설정 파일과 읽던 위치 파일의 숫자가 아닌 수정 시각은 0으로 고쳐 읽는다(`unwrap`, §2). 드라이브 요청과 저장은 하지 않는다 | ~255    |
| `js/sync/drive-book.js`    | 이 계정의 드라이브 파일에 대해 적어 둔 것(`bible-drive-files`)을 읽고 쓴다(`load`, `save`). 계정 해시와 기기 식별자가 다른 기록은 읽지 않고, 저장된 기록의 `gen`이 읽을 때와 같을 때만 저장한다. 불러올 때 동기화 문서의 해시를 비교해 다르면 기록을 지우고, 1단계까지의 키 일곱을 지운다([ADR-081](decisions/081-per-device-sync-files.md) §8) | ~130    |
| `js/sync/cycle.js`         | 동기화 한 번의 차례(`run`): 목록, 자기 파일 확인, 받기, 병합, 기록, 올리기, 정리. 받기만 하는 사이클은 목록 앞에 변경 목록에 바뀐 것이 있는지 묻고, 없으면 거기서 끝낸다. 보통 사이클은 정리할 다른 기기의 파일과 `sync.json`이 있으면 그 기능의 자기 파일을 올린 뒤 목록을 다시 받아 지운다. 이벤트를 보내지 않고 결과(`done`, `fail`, `ended`)를 돌려준다. 「파일도 삭제」의 마무리(`finishDelete`)도 맡는다([ADR-081](decisions/081-per-device-sync-files.md) §2-§7). 목록을 받은 뒤 사용자 자료 DB를 읽고, 받은 읽은 때의 기록은 DB에 넣으며, 자기 `reading-log` 파일은 DB의 건으로 만든다([ADR-081](decisions/081-per-device-sync-files.md) §8) | ~1,100  |
| `js/sync/reading-log.js`   | 읽은 때의 기록을 두는 사용자 자료 DB(`bible-user-data`, [ADR-078](decisions/078-verse-reading-progress.md) §4, [ADR-015](decisions/015-storage-strategy.md) D3). 센 건을 옛 필드에서 DB로 옮기고(`moveEntry`), 동기화할 때 한 트랜잭션에서 DB 식별자와 모든 건을 읽으며 옛 필드에서 DB에 없는 건을 넣는다(`snapshot`). 드라이브에 요청하지 않는다 | ~175    |
| `js/sync/cleanup.js`       | 드라이브에서 정리할 것을 고르는 순수 함수([ADR-081](decisions/081-per-device-sync-files.md) §6, §7). 목록의 `modifiedTime`으로 드라이브의 지금 시각을 재고(`serverNow`), 90일 넘게 쓰지 않은 기기와 삭제를 요청한 기기, 90일 넘은 `sync.json`을 고르며(`pick`), 다시 받은 목록에서 여전히 지울 대상인지 본다(`stillHolds`). 드라이브 요청과 기기 시계는 쓰지 않는다 | ~170    |
| `js/sync/accounts.js`      | 로그인한 계정의 확인([ADR-082](decisions/082-merge-into-signed-in-account.md)). 계정 해시, 이 기기가 마지막으로 동기화한 계정(`bible-sync-account`), 기억한 계정이 바뀐 페이지가 계정 데이터를 쓰지 않게 하는 `writable` | ~90     |
| `js/sync/refresh-store.js` | OAuth 갱신 토큰(refresh token)을 암호화해 저장하는 IndexedDB(AES-GCM 비추출 키)                                              | ~190    |
| `js/sync/debug-log.js`     | 오래된 줄부터 덮어쓰는 진단 로그                                                                           | ~160    |

위 파일 말고도 `js/types.d.ts`와 `js/package.json`이 있다. 둘 다 TS 컴파일러만 읽는다. `types.d.ts`는 `@typedef`와 `@type`이 참조하고, `package.json`은 `js/`의 `import` 경로를 ES 모듈 규칙으로 찾게 한다. 브라우저는 둘 다 읽지 않는다. 의존 순서나 로드 모드를 바꿀 때는 [ADR-019](decisions/019-esm-module-system.md)를 본다.

### 4.1 라우팅 (History API SPA)

`js/app/routing.js`가 브라우저의 History API(`pushState`, `popstate`)로 URL을 갱신해 페이지 이동을 흉내 내고, 서비스 워커는 모든 페이지 이동 요청을 `/index.html`로 바꿔 같은 셸을 다시 띄운다. 단, `/privacy.html` 같은 별도 페이지는 그대로 통과시킨다([ADR-009](decisions/009-history-api-routing.md), `sw.js`의 `fetch` 리스너가 받는 `navigate` 요청). 옛 해시 주소(`#/…`)는 부팅할 때 같은 경로로 바꿔 준다.

라우트:

| 경로                                                       | 화면              |
| ---------------------------------------------------------- | ----------------- |
| `/` | 홈([ADR-090](decisions/090-home-tab-and-navigation.md) §2) |
| `/bible`과 `/{division}`(`old_testament`, `deuterocanon`, `new_testament`, `liturgical`) | 성서 목록과 휴대폰의 구분 탭([ADR-024](decisions/024-book-list-tabs-and-header-nav.md), ADR-090 §2) |
| `/{book_id}`와 `/{book_id}/prologue` | 장 목록과 머리말(집회서) |
| `/{book_id}/{chapter}`와 `/{book_id}/{chapter}/{절 스펙}`(`?hl=`은 검색어 강조, `?resume`은 이어읽기) | 본문(절 스펙 예: `16`, `1-5,10-15`) |
| `/search?q=&page=&in=` | 검색 결과(모바일은 전체 화면. [ADR-030](decisions/030-morphing-tab-bar.md)과 [ADR-033](decisions/033-search-options.md)) |
| `/bookmarks` | 성서 목록 위에 북마크 목록을 연다. 주소는 `/bible`로 바뀐다([ADR-096](decisions/096-bookmark-ribbon-and-list.md) §6) |
| `/settings` | 설정(휴대폰 화면, 큰 화면은 성서 목록 위의 팝오버) |
| `/read`와 `/read/{folderId}` | 북마크 모아 읽기 ([ADR-035](decisions/035-bookmark-reading-view.md)) |
| `/calendar`와 `/calendar/{YYYY-MM}` | 캘린더 월간 표 ([ADR-038](decisions/038-calendar-lectionary-ui.md) §2) |
| `/lectionary`와 `/lectionary/{YYYY-MM-DD}`(`?obs&track&set&collect`) | 전례독서(교회력. [ADR-038](decisions/038-calendar-lectionary-ui.md) §3) |

로컬 개발 서버(`scripts/serve.py`)는 같은 폴백을 흉내 내어 강제 새로 고침이 깨지지 않게 한다. **`python -m http.server`는 쓰면 안 된다.** `/gen/1` 같은 라우트에 404를 돌려준다.

### 4.2 검색 (Web Worker와 청크 인덱스)

`js/app/search.js`는 메인 스레드에서 검색 UI와 결과 시트만 다루고, 실제 텍스트 검색은 `js/search-worker.js`가 전담한다.

```
사용자 입력  →  app/search.js  ──postMessage──▶  search-worker.js (첫 검색 때 생성)
                                       │
                                       ├─ data/search-meta.json  (init — 먼저)
                                       ├─ data/search-nt.json    ┐
                                       ├─ data/search-dc.json    │ init에서 넷을 한꺼번에 받기 시작
                                       ├─ data/search-ot.json    │ (신약 · 외경 · 구약 · 성시 순)
                                       └─ data/search-lit.json   ┘ 성시는 성서 본문과 따로 센다(ADR-046)
                                       │
            partial-results / results  ◀──── 신약 청크만 기다린 뒤, 남은 청크가 있으면 부분 결과 한 번 · 다 받으면 최종 결과
```

워커 프로토콜은 `search-worker.js:1`의 상단 주석에 정의되어 있다. 워커는 검색마다 부여한 `searchId`로, 사용자가 새 검색어를 친 뒤에야 끝난 옛 검색의 결과를 무시한다. 책 인덱스는 청크 JSON에 RLE(같은 값이 이어지는 구간을 `[값, 개수]`로 묶는 방식)로 줄여 두고 워커가 펼쳐 `Uint16Array`에 담는다. 장 인덱스와 절 인덱스도 `Uint16Array`로 보관해 메모리를 줄였다. 별칭(요한, 요, 요한복음 등)은 `data/search-meta.json`에 있다. 앱은 `init` 메시지로 전례독서 색인(`data/lectionary/search-lectionary.json`, ADR-037 §5)의 주소를 넘기고, 워커는 그 색인도 받아 구절과 이름으로 전례일을 찾는다(ADR-044). 해마다 바뀌는 성탄 평일의 이름은 앱이 교회력 엔진으로 계산해 `lect-names` 메시지로 넘긴다(ADR-044 §3). 전례일 결과가 처음 나오면 `search.js`가 교회력 엔진을 동적 `import()`로 받아, 줄이 여는 날과 독서 표기를 엔진에서 얻는다. 검색 범위는 책 필터 `in:<책 별칭>`(예: `사랑 in:요한`)이나 책 고르기(URL의 `in=`. [ADR-033](decisions/033-search-options.md))로 좁힌다([ADR-005](decisions/005-search-indexing-strategy.md)).

### 4.3 동기화 (Drive 앱 전용 폴더와 PKCE)

가장 복잡한 하위 시스템이다. 파사드 `drive-sync.js`와 `js/sync/`의 열한 파일이 역할을 나눈다. 아래 그림에는 다섯 파일만 그렸다. 계정 확인(`accounts.js`), 드라이브 파일의 이름과 본문(`drive-files.js`), 파일 기록(`drive-book.js`), 동기화 한 번의 차례(`cycle.js`), 정리할 것 고르기(`cleanup.js`), 읽은 때의 기록을 두는 사용자 자료 DB(`reading-log.js`)는 위 표에 있다. 상태 머신이 잠금을 쥐고 계정을 판단한 뒤 `cycle.js`를 호출한다:

```
                       ┌─────────────────────────────────────────────┐
                       │  settings-ui.js (연결 · 상태)               │
                       │  bookmark.js (연결 해제 모달)               │
                       │  storage.js, routing.js (scheduleUpload)    │
                       │  reading-progress.js (scheduleUpload)       │
                       │  app.js (pollSync · initDriveSync)          │
                       └────────────────────┬────────────────────────┘
                                            │ window.driveSync (메서드 13개)
                                            ▼
                       ┌─────────────────────────────────────────────┐
                       │  js/drive-sync.js  (파사드)                 │
                       │   - PKCE 콜백 흡수 (?code=… 처리)           │
                       │   - 업로드 디바운스 (300ms) · 탭 복귀 폴    │
                       │   - 로그아웃 · 「파일도 삭제」              │
                       │     (자격 증명 먼저 지운다)                 │
                       │   - 다른 탭의 로그아웃 (storage 이벤트)     │
                       │   - 스낵바 (라이브 리전에도)                │
                       └──┬───────────────────┬───────────────────┬──┘
                          │                   │                   │
                          ▼                   ▼                   ▼
              ┌───────────────────┐ ┌───────────────────┐ ┌─────────────────┐
              │ sync/state-       │ │ sync/transport.js │ │ sync/store-v2.js│
              │ machine.js        │ │  (순수 함수)        │ │ (per-record     │
              │                   │ │  - PKCE 생성/교환   │ │  mtime + 툼스톤) │
              │ 6 상태:            │ │  - Drive REST     │ │                 │
              │  DISABLED/IDLE/   │ │  - 토큰 갱신        │ │ - 머지 알고리즘   │
              │  SYNCING/OFFLINE/ │ └───────────────────┘ │ - localStorage  │
              │  NEEDS_CONSENT/   │                       │ - flat-map ↔ tree│
              │  ERROR            │ ┌───────────────────┐ └─────────────────┘
              │                   │ │ sync/refresh-     │
              │ 경쟁 상태 검사와  │ │ store.js          │ ┌─────────────────┐
              │ 카운터 캡 보유    │ │ - AES-GCM 암호화   │ │ sync/debug-     │
              └───────────────────┘ │   IndexedDB        │ │ log.js          │
                                    │ - 256-bit key      │ │ - ring buffer   │
                                    │   webcrypto 비추출  │ │ - 토큰 마스킹    │
                                    └───────────────────┘ └─────────────────┘
```

핵심 설계:

- **PKCE 단일 경로**: 데스크톱, Android, iOS가 같은 흐름을 쓴다. 앱을 다시 켰을 때 IndexedDB에 저장된 갱신 토큰(refresh token)으로 사용자 모르게 `/token`을 호출해 새 접근 토큰을 받는다. 갱신 토큰이 없으면 `NEEDS_CONSENT`로 바뀌고 사용자에게 다시 로그인을 요청한다([ADR-011](decisions/011-bookmark-sync.md), `docs/archive/design/pkce-migration.md`).
- **OAuth `/token` BFF**: `transport.js`는 `https://oauth2.googleapis.com/token`이 아니라 같은 출처(same-origin)의 `/oauth/token`으로 요청을 보낸다. 웹 서버(nginx)가 비밀 키(`client_secret`)를 서버 쪽에서 넣은 뒤 Google로 전달한다. Google의 "Web application" 클라이언트는 PKCE에서도 비밀 키를 요구해 RFC 7636(PKCE 표준)에서 벗어나는데, 이 방식으로 그 문제가 생기지 않게 한다(자세한 내용은 [ADR-017](decisions/017-oauth-bff-proxy.md)).
- **탭 복귀 폴**: 사용자가 탭으로 돌아올 때(`visibilitychange`의 visible 분기) `pollSync()`를 한 번 호출한다. `requestSync({ throttleMs: 15000 })`으로 동기화하고, 받기만 하는 동기화를 바로, 그리고 4초와 10초 뒤에 요청한다(ADR-079 §1). 다른 기기의 변경분을 새로 고침 없이 가져온다. 올릴 수 있는 사이클이 끝난 지 15초 안이면 동기화는 건너뛰고 받기만 하고, 사이클이 도는 중이면 호출을 버린다(도는 사이클이 그 폴을 대신한다). OFFLINE이고 기기가 온라인이면 다시 시도한다.
- **상태 머신의 모든 변경은 `_transition()` 한 곳을 거친다.** 카운터(`{netFails, reAuthFails, backoffTimer}`)도 이때 함께 초기화된다. 다음 상태로 이어 가야 할 값은 명시적으로 넘겨야만 보존된다(`state-machine.js`의 머리 주석).
- **동시 실행 검사**: 상태(`_state`)를 검사하고, `localStorage["bible-drive-sync"]`의 켬 표지를 검사하고, 비동기 대기(`await`) 직후마다 다시 검사한다. 그래서 백그라운드 토큰 갱신, `code` 교환, 동기화 사이클(대기 여섯 곳마다 `_leftSyncing`) 도중에 연결을 끊어도 사용자의 의도가 지켜진다. 한 페이지에서 사이클은 하나만 돌고(`_startCycle`의 `_syncPending`), 같은 기기의 탭 사이에서는 사이클 전체를 Web Lock `bible-drive-sync`로 잠근다. 받기만 하는 사이클은 잠금을 기다리지 않는다(다른 탭이 쥐면 `SYNC_SKIPPED`). 확인은 대기마다 한 줄이며, 진행 중인 요청을 취소하는 구조(`AbortController`)로 바꾸지 않는다. 결정과 재검토 조건은 [coding-pitfalls.md](coding-pitfalls.md) §11에 있다.
- **끄는 길은 하나**: `_stopSync`다. 이 함수가 켬 표지를 "0"으로 쓰고, 토큰을 지우고, DISABLED로 전환하고, 설정을 다시 그린다. `disable()`(어느 상태에서든)과 「파일도 삭제」가 함께 쓴다. 다른 탭은 켬 표지의 `storage` 이벤트로 멈춘다.
- **사이클 도중의 편집**: 병합 직전(내려받기 뒤)에 로컬을 읽어서(`cycle.js`), 대기하는 동안 저장한 북마크와 설정을 덮어쓰지 않는다. 사이클이 도는 동안 들어온 사용자 요청은 사이클이 끝난 뒤 한 번 더 돈다(`_resyncRequested`, 다음 마이크로태스크).
- **기기마다 기능별 파일**: 각 기기는 기능마다 자기 파일(`bookmarks-<기기>.json` 등)에만 쓰고, 다른 기기의 파일과 옛 버전의 `sync.json`은 읽기만 한다([ADR-081](decisions/081-per-device-sync-files.md)). 동기화할 때마다 appDataFolder의 목록을 한 번 읽고, 체크섬이 지난번과 다른 파일만 받는다. 자기 파일은 그 데이터의 해시가 마지막으로 합치거나 보낸 때와 다를 때만 올린다. 조건부 요청(ETag, 304, 412)과 `sync.json` 캐시는 쓰지 않는다(2026-12-15에 없앴다). 자세한 차례는 [topics/sync.md](topics/sync.md) 「지금 동작」.
- **실패 처리**: 응답에 따라 다르게 처리한다. 401은 조용한 갱신으로 처리한다(갱신 토큰이 없으면 NEEDS_CONSENT, 새 토큰도 거절되면 상한에서 ERROR). 코드 오류(`no_token`, 예외)는 ERROR다. 그 밖의 실패(`http_<status>`. 네트워크 0, 403, 429, 5xx 등)는 1, 2, 4, 8, 16초로 백오프하고, 그래도 실패하면 네트워크 실패만 OFFLINE으로, HTTP 실패는 IDLE로 둔다(다음 요청이 다시 시도한다). 기기가 오프라인이면 곧바로 OFFLINE이다. 전송 함수는 실패를 「없음」과 다른 값(상태 코드)으로 돌려주고, 본문을 읽지 못한 2xx도 실패로 본다([coding-pitfalls.md](coding-pitfalls.md) §28).
- **카운터 상한**: `MAX_REAUTH=3`(반복되는 401), `MAX_NET_RETRIES=5`(1, 2, 4, 8, 16초로 점점 늘리는 대기), `MAX_REDIRECT_ATTEMPTS=3`(끝없는 리디렉션 방지).
- **연결 해제**: 연결 해제는 구글의 토큰 취소(`/revoke`)를 호출하지 않는다. 취소는 사용자가 이 앱에 준 허가 전체를 없애 다른 기기의 연결까지 해제하기 때문이다([ADR-081](decisions/081-per-device-sync-files.md) §6). 「파일 유지」는 메모리의 토큰과 IndexedDB의 갱신 토큰과 계정 키를 지우고(갱신 토큰은 지움 표시를 먼저 써서, 지우지 못해도 다시 쓰지 않는다. [topics/sync.md](topics/sync.md) 「지금 동작」), 켬 표지를 "0"으로 쓴 뒤 `_stopSync`를 호출한다. 「파일도 삭제」는 페이지가 닫혀도 남으면 안 되는 것을 먼저 지운다. IndexedDB의 갱신 토큰(한 번 갱신할 몫은 메모리에만 둔다), 켬 표지, 계정 키가 그것이다. 그다음 토큰을 상태 머신에서 곧바로 지워 동기화를 멈추고, 동기화 잠금을 35초(`CYCLE_WAIT_MS`)까지 기다린 뒤 그 안에서 한 번 동기화해 올리지 않은 변경을 먼저 올린다. 그 목록에 다른 기기의 파일이 있으면 이 기기의 기기 정보 파일에 삭제 요청 표시를 남기고, 없으면 `sync.json`을 모두 지운 뒤 이 기기의 파일을 모두 지운다(404는 이미 없는 것으로 보고, 401이면 한 번 갱신한다, [ADR-081](decisions/081-per-device-sync-files.md) §6). 다른 기기의 파일은 쓰거나 지우지 않고, `sync.json`은 쓰지 않는다. 결과는 `true`, `false`, `null`이고, 삭제를 확인하지 못하면 스낵바와 설정의 안내를 남긴다(`bible-drive-delete-pending`. 다시 연결할 때까지 남는다).
- **병합 정책**: 항목마다 마지막 수정 시각(`_u`, 밀리초)과 삭제 표시(툼스톤)를 함께 저장한다. 항목 단위로 나중에 수정한 쪽을 남기고, 파일 전체를 단위로 하지 않는다. 그래서 서로 다른 기기에서 다른 북마크를 추가해도 둘 다 보존된다. 시각이 같으면 값이 있는 쪽, 칸이 많은 쪽, 키 순서를 맞춘 JSON 문자열이 사전순으로 뒤에 오는 쪽이 남아, 여러 기기의 파일을 어떤 차례로 합쳐도 결과가 같다.

진입과 복귀 시나리오는 [README §Google Drive 동기화](../README.md#google-drive-동기화-북마크-설정-읽기-위치)의 표를 본다.

### 4.4 인용과 주석 (`<cite>`와 `[^id]`)

`js/app/citations.js`가 본문 그리기 분기를 받아 두 종류의 추가 콘텐츠를 그린다([ADR-022](decisions/022-citations-and-annotations.md)).

- **인용 칩**: 본문의 `<cite src="…" parallels="…" tradition="…">…</cite>`는 속성 순서를 이대로 고정한다(파서 정규식 때문이다). 이 요소가 있는 세그먼트 끝에 옅은 회색 출처 칩을 단다. 같은 출처가 연속된 절에 걸치면 마지막 절에서만 표시한다(중복 제거). 운문 인용은 같은 줄에 이어 붙이지 않고 별도 줄로 그려 시의 행을 흐트러뜨리지 않는다.
- **인용 본문 시트**: 칩을 누르면 출처 본문을 같은 페이지 위의 시트로 띄운다. 작은 화면은 바텀 시트, 큰 화면(앱 화면이 폭 700px 이상이고 높이 600px 이상, ADR-050)은 오른쪽 패널이다. 여러 `ref`, `parallels`, 한 장의 여러 절(`53:5,7-9`), 장을 넘는 범위를 지원한다. 「› 더 보기」를 누르면 시트 안에서 장 본문을 펼치고 인용한 절을 강조한다. 바텀 시트는 높이를, 패널은 마우스로 왼쪽 가장자리를 끌어 폭을 조절하거나 닫을 수 있다. 시트 안의 본문에는 칩과 주석을 그리지 않는다(시트가 겹치지 않게 한다).
- **주석**: `[^id]`가 붙는 어절은 점선 밑줄을 친 단추(`role=button`)로, 붙는 어절이 없는 주석은 절 끝의 ※로 그린다. 누르면 툴팁으로 본문이 펼쳐지고, 스크롤하면 툴팁이 따라간다. 인쇄 전용 표현은 없다.
- **토글**: 설정의 「인용·주석 표시」 하나로 칩과 주석을 함께 끄고 켠다(`bible-cite-show`. 기본값은 켬이고, Drive 동기화 대상은 `citeShow`다).

데이터 파이프라인(`common-bible-data/src/parser.py`)이 마크다운에서 `<cite>`와 `[^id]`를 추출해 절 JSON의 `segments`와 `notes` 필드에 담아 두므로, 시트는 인용한 장마다 `/data/bible/{book}-{ch}.json`을 받아(서비스 워커 캐시) 그린다. 다른 장에 옮겨 실린 절은 앞뒤 3장까지 찾아본다(`RELOCATION_MAX_DISTANCE`).

### 4.5 책 이름과 헤더 자동 짧게 표시

신약 책 이름은 정식 명칭이 길어("고린토인들에게 보낸 첫째 편지"), 좁은 화면이나 큰 글자에서 책 목록 버튼과 장 보기 헤더가 두 줄로 늘어나 읽기 흐름을 깬다. `js/app/views.js`의 `NT_MOBILE_NAME` 매핑이 짧은 명칭을 제공한다(신약 26권 중 사도행전만 빠진다). 두 곳에서 같은 방식으로 정식 명칭과 짧은 명칭을 바꿔 그린다:

- 정식 명칭과 짧은 명칭을 `span` 두 개(`.book-name-full`과 `.book-name-mobile`, 헤더는 `.title-text-full`과 `.title-text-mobile`)로 함께 그린다.
- **작은 화면의 터치 기기**: 작은 화면 안의 `@media (hover:none) and (pointer:coarse)` 미디어 쿼리로 책 목록과 헤더 모두 늘 짧은 명칭을 보인다. 휴대폰이 여기에 해당한다. 큰 화면의 iPad는 데스크톱처럼 들어가는 만큼 긴 명칭을 보인다(ADR-050, 2026-11-21).
- **터치가 아닌 기기**: `ResizeObserver`로 잰다. 정식 명칭이 한 줄에 들어가지 않으면(`.book-name-full`의 본래 너비가 사용 가능한 너비보다 크면) `.compact`를 추가해 짧은 명칭으로 바꾼다. 글자 크기가 바뀌어도(브라우저 확대, OS 설정, 앱 글자 크기) 자동으로 다시 잰다.
- 헤더는 양옆 단추(뒤로, 북마크, 설정)가 차지한 자리 가운데 큰 쪽과 여유 `0.8rem`을 양쪽에서 빼고, 선택기 꺾쇠의 여유 `0.8rem`을 더 뺀 너비로 잰다. 고정값 `5.2rem`은 데스크톱 레이아웃에만 맞았기 때문이다.
- **휴대폰의 장 제목이 그래도 들어가지 않으면 제목 글씨만 줄인다**(사용자 결정 2026-11-19). 짧은 명칭으로 바꿔도, 또는 짧은 명칭이 없어(「마카베오하 15장」, 「이사야 첫째 송가」) 제목과 꺾쇠가 북마크 단추와 겹치면, 들어갈 때까지 제목 글씨를 한 단계씩 줄인다(`--font-lg`에서 `--font-md`, 그다음 `--font-base`). 한 줄이고 장 번호와 송가 이름이 모두 보인다. 말줄임은 장 번호를 자르고, 두 줄은 상단 바를 높여 쓰지 않았다. 너비 320px에 글자 크기 24이면 두 단계, 22이면 한 단계를 줄인다. 두 단계를 줄여도 들어가지 않으면(320px보다 좁은 화면, 앞으로 더 긴 이름) 제목 끝을 말줄임표로 자르고 꺾쇠는 남긴다(사용자 결정 2026-11-19). 캘린더와 전례독서의 날짜 줄은 ‹ ›와 「오늘」이 함께 있는 다른 배치라 이 규칙을 따르지 않는다. 데스크톱은 ADR-043 §8이다.

사도행전은 매핑이 없다(이미 짧다). 접근성: 책 목록 링크와 헤더 제목의 `aria-label`은 화면이 짧은 명칭을 보여도 늘 정식 명칭이다. 장 보기의 선택기 단추 이름은 정식 명칭의 제목 뒤에 「장 선택」을 붙인 것이다(「마태오의 복음서 3장, 장 선택」. 시편과 전례시편은 「편 선택」, 송가는 「송가 선택」, ADR-047). 보이는 제목이 이름 안에 있어야 음성 제어가 그 글로 누를 수 있다(WCAG 2.5.3, ADR-062 §6). 휴대폰의 짧은 명칭은 이름 안에 없다.

### 4.6 오프라인: Service Worker 캐시 전략

`sw.js`는 도메인과 요청 종류에 따라 전략을 나눈다(`fetch` 리스너와 `cacheNameFor`). "캐시 우선(cache-first)"은 한 번 받아 둔 자료가 있으면 그것을 먼저 보여 주고, 없을 때만 네트워크로 가져오는 방식이다.

| 대상                                                                    | 전략                                                              | 이유                                                            |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------- | --------------------------------------------------------------- |
| `fonts.gstatic.com`, 그리고 `hangeul.pstatic.net`과 `cdn.jsdelivr.net`의 woff2, woff | 캐시 우선, **별도 `FONT_CACHE`**에 보관하며 다른 캐시가 갱신돼도 보존. 고르지 않은 글꼴의 파일은 앱이 지운다([ADR-101](decisions/101-font-settings-and-type-panel.md) §10) | 글꼴 파일은 바뀌지 않거나(Google, jsDelivr의 고정한 버전) 드물게 바뀐다(네이버) |
| `fonts.googleapis.com`(글꼴 스타일시트) | 서비스 워커가 답하지 않고 네트워크로 보내 브라우저의 HTTP 캐시가 답한다. 오프라인(`navigator.onLine`이 false)이면 실패시킨다 | Google이 하루 동안 캐시하게 해, 하루 안에 다시 열면 받지 않는다. 오프라인에서는 조각으로 받는 글꼴을 고른 역할을 대체 글꼴로 그린다([ADR-101](decisions/101-font-settings-and-type-panel.md) §4)(사본을 내면 받아 둔 글꼴 조각만 Noto라 한 줄 안에서 글꼴이 섞인다, [ADR-001](decisions/001-spa-architecture.md) 「Google Fonts」) |
| `/api/`(전례독서 알림, ADR-109) | 서비스 워커가 답하지 않고 네트워크로만 보낸다 | 늘 서버의 지금 값을 읽는다 |
| GET이 아닌 요청 (POST `/oauth/token` 등) | 서비스 워커를 거치지 않는다 | Cache API는 GET만 받는다 |
| OAuth/Drive 4개 호스트                                                  | **항상 네트워크 직행**, 서비스 워커 우회                          | 캐시하면 토큰과 동기화 데이터가 깨진다                             |
| 가까운 교회 찾기의 지도 문서(`/js/map/`)와 네이버 지도의 호스트 | **항상 네트워크 직행**, 미리 받지 않는다 | 네이버의 약관이 결과 데이터의 저장을 막고, 지도는 오프라인에서 그려지지 않는다([ADR-111](decisions/111-church-finder.md) §4). sandbox 프레임의 요청을 워커가 가로채는지와 상관없이 이 규칙으로 막는다 |
| 페이지 이동 요청 (HTML)                                                 | `/index.html`로 대체(단, `/privacy.html`과 `/js/licenses.html`은 통과). 운영은 캐시 우선, 개발 도메인과 localhost는 네트워크 우선 | SPA 라우팅                                                      |
| 셸(JS, CSS, HTML, 아이콘, `books.json`, `search-meta.json`) | 캐시 우선, `SHELL_CACHE`에 저장(개발 도메인과 localhost는 네트워크 우선이고 캐시는 오프라인 폴백). `books.json`과 `search-meta.json`은 운영에서 캐시의 사본을 먼저 내고 뒤에서 새로 받아 바꾼다([ADR-061](decisions/061-separate-app-and-data-deploys.md) §6) | 코드와 강하게 묶여 있어 릴리스마다 함께 갱신한다. 그 두 파일은 데이터만 낸 배포에서도 바뀌어야 한다 |
| 본문, 검색, 교회력(`/data/bible/*`, `/data/search-{ot,nt,dc,lit}.json`, `/data/lectionary/*`) | 캐시 우선, `DATA_CACHE`에 저장(이름은 `"data"`로 고정)                     | 누적 캐시이고, 콘텐츠 해시 매니페스트를 비교해 항목 단위로 갱신한다        |
| 오디오 (`/data/audio/*`)                                                | 캐시 우선, `AUDIO_CACHE`에 저장(이름은 `"audio"`로 고정). 넣을 때 용량 상한을 적용한다([ADR-016](decisions/016-audio-cache-lru.md)) | 필요할 때 내려받고, 콘텐츠 해시 매니페스트를 비교해 항목 단위로 갱신한다 |
| 매니페스트 (`/data/{bible,audio}-manifest.json`)                        | **네트워크 우선**. 받은 것을 `MANIFEST_CACHE`에 두고, 실패하면 그 사본으로 폴백(셸에 미리 받지 않는다, ADR-021 §2) | 최신 상태가 핵심이다. 사본은 앱 업데이트와 오프라인 저장 끄기가 지우지 않는 캐시에 둔다 |
| 데이터 버전 (`/data/data-version.json`)                                  | **네트워크 우선**. 실패하면 `DATA_CACHE`에 받아 둔 사본으로 폴백([ADR-063](decisions/063-build-ids-everywhere-and-data-version.md) §3) | 버전 줄과 앱의 형식 확인이 지금 서버의 데이터를 봐야 한다. 셸 캐시는 앱이 바뀔 때 지워지므로 사본은 데이터 캐시에 둔다 |

캐시는 다섯 가지 이름으로 나뉜다(`sw.js`):

- `SHELL_CACHE`(예: 저장소에서 `shell-2.0.0`, 배포 빌드에서 `shell-2.3.12.3`처럼 빌드 식별자 `X.Y.Z.N`, ADR-052 §1, ADR-070 §1): 셸과 부팅에 필요한 메타 정보, 그리고 부팅할 때 싣지 않는 교회력 모듈 넷을 담는다. 교회력 모듈 넷은 설치할 때 미리 받는다. 교회력 표는 처음 쓸 때 `DATA_CACHE`에 들어가므로, 오프라인에서 열리는 캘린더와 전례독서는 온라인에서 한 번 연 화면이다. 이름은 `importScripts('/sw-version.js')`로 `self.APP_VERSION`을 읽어 `"shell-" + APP_VERSION`으로 정한다. 릴리스마다 갱신한다. 항목마다 그 바이트의 내용 해시를 머리글(`X-Shell-Revision`)로 함께 저장하고, 다음 업데이트는 배포 빌드가 `sw-version.js`에 적은 해시 목록과 같은 항목을 옛 셸 캐시에서 옮긴다(ADR-021 §5).
- `DATA_CACHE`(`"data"`): 본문 장 JSON(73권 1328장, 머리말, 전례시편 150, 송가 13), 검색 청크 넷, 교회력 표, 전례독서 표, 크기 목록(`bible-sizes.json`), 데이터 버전(`data-version.json`)을 담는다. 이름은 고정이고, 항목별 무효화는 `js/manifest-sync.js`가 맡는다(ADR-021). 설정의 「오프라인 저장」을 켜면 `js/offline-save.js`가 이 캐시에 모두 받아 둔다(ADR-045).
- `AUDIO_CACHE`(`"audio"`): 장별 mp3를 담는다. 무효화 방식은 `DATA_CACHE`와 같다.
- `FONT_CACHE`(`"fonts"`): 글꼴 파일(Google Fonts의 조각, 네이버와 jsDelivr의 파일)을 담는다. 고른 글꼴의 파일만 남는다(ADR-101 §10). 스타일시트는 담지 않는다(위 표).
- `MANIFEST_CACHE`(`"manifests"`): 콘텐츠 해시 매니페스트 2종의 오프라인 사본을 담는다. 앱 업데이트(셸 캐시 교체)와 「오프라인 저장」 끄기(`DATA_CACHE` 삭제)가 지우지 않는다. 이 캐시가 생기기 전의 빌드에서 업데이트하면, 새 서비스 워커가 작동을 시작할 때 옛 셸 캐시의 사본을 옮긴다(ADR-021 §2).

`scripts/release.py`가 `version.json`과 `sw-version.js`를 한 번에 갱신하고 자동으로 커밋한다. `--bump-data`와 `--bump-audio` 같은 콘텐츠 캐시 버전 올림 플래그는 ADR-021 이후 사라졌다. 콘텐츠 무효화는 `common-bible-data` 저장소 CI가 만든 `bible-manifest.json`과 `audio-manifest.json`의 변화를 앱이 부팅할 때와 열어 둔 동안 비교해 항목 단위로 처리한다. 새 서비스 워커가 활성화되면 `KNOWN_CACHES`에 없는 옛 캐시만 삭제하므로, 셸만 갱신된 릴리스에서 사용자가 이미 받은 본문과 오디오는 보존된다. 사용자 동의 없이 즉시 활성화하는 `skipWaiting()`은 호출하지 않는다. 사용자가 "업데이트" 버튼을 눌러 클라이언트가 `SKIP_WAITING` 메시지를 보낼 때만 새 서비스 워커가 곧바로 활성화된다. 설치할 때 옛 셸 캐시에 같은 해시의 항목이 있는 셸 파일은 옮기고, 바뀌었거나 없는 파일만 `?v=<내용 해시>`(목록이 없는 빌드와 목록 밖의 파일은 `?v=<APP_VERSION>`)와 `cache: "reload"`로 HTTP 캐시를 건너뛰어 받아 원래 URL로 저장한다(ADR-021 §5). 그리고 활성화할 때 오디오 캐시와 그 LRU 기록(IndexedDB)을 맞춘다.

## 5. 영속 데이터: 어디에 무엇이 저장되는가

| 위치 | 키/파일 | 내용 | 동기화? |
| --- | --- | --- | --- |
| `localStorage` | `bible-bookmarks-v2` | 동기화 문서 v2. 북마크(`items`, `tombstones`), 설정, 이어읽기, 앱 안의 이름과 사진(`profile`, [ADR-094](decisions/094-profile-name-photo-and-sync.md) §3)을 담고 레코드마다 수정 시각이 있다. 읽기 기록(`reading`. 기기마다 장별로 읽은 횟수, 장을 읽다 멈춘 곳, 기기마다 일부만 읽은 절의 구간 `verses`, 축하한 통독 횟수)은 수정 시각 없이 병합한다([ADR-069](decisions/069-reading-progress.md) §6, [ADR-078](decisions/078-verse-reading-progress.md) §3). 읽은 때의 기록의 옛 필드 `reading.log`는 지우지 않고 남지만, 2026-12-16부터 새 건과 받은 건은 사용자 자료 DB에 둔다([ADR-078](decisions/078-verse-reading-progress.md) §4) | ✅ |
| `localStorage` | `bible-bookmarks` | 옛 트리 사본. 저장할 때마다 동기화 문서 다음에 쓴다(ADR-015 D7). 2026-05-04 전의 버전이 이 키에만 둔 목록은 동기화 문서로 옮기고, 옮기기 전까지는 목록을 여기서 읽는다 | (호환) |
| `localStorage` | `bible-font-size`, `bible-theme`, `bible-season-bg`, `bible-ui-font`, `bible-body-font`, `bible-book-order`, `bible-startup`, `bible-start-page`, `bible-cite-show`, `bible-audio-show`, `bible-audio-continuous`, `bible-lectionary-alt-show`, `bible-office-body`, `bible-office-canticles`, `bible-baptismal-saint`, `bible-parish` | 설정 16종. 두 글꼴을 뺀 열넷은 v2 문서의 설정과 같은 값이다. 두 글꼴(`bible-ui-font`, `bible-body-font`)은 기기마다의 설정이라 동기화하지 않는다([ADR-101](decisions/101-font-settings-and-type-panel.md) §8). `bible-startup`과 `bible-start-page`는 3.0부터 읽지 않는다. 값은 지우지 않고 동기화도 그대로 옮긴다([ADR-090](decisions/090-home-tab-and-navigation.md) §8) | ✅ |
| `localStorage` | `bible-launch-palette` | 다음에 열 때 시작 화면을 칠할 색 `{starts, top}`. `starts`는 오늘이 든 절기부터 이듬해 끝까지 절기의 시작일, `top`은 절기마다 라이트와 다크의 색이다. 절기 바탕색을 끄면 지운다([ADR-088](decisions/088-seasonal-visual-system.md) §8) | 로컬 전용 |
| `localStorage` | `bible-color-scheme` | 2.4까지의 설정 「색상」의 값. 2026-12-22부터 읽지도 지우지도 않는다(동기화 문서의 `colorScheme`도 같다). 앞 버전으로 되돌리면 다시 쓰인다([ADR-088](decisions/088-seasonal-visual-system.md) §5) | (옛 값) |
| `localStorage` | `bible-last-read` | 마지막 읽기 위치(`?resume=1`, 홈의 읽던 위치의 첫 카드. 이어읽기 배너는 2026-12-23에 없앴다) | ✅ |
| `localStorage` | `bible-sync-meta` | `{schemaVersion, deviceId}` | (메타) |
| `localStorage` | `bible-sync-account` | `{hash}`. 이 기기가 마지막으로 동기화한 계정의 해시(`sub`의 SHA-256 앞 32자). 새 토큰의 계정이 같은지 판단하고 다른 탭이 계정이 바뀐 것을 아는 데 쓰며, 기기 밖으로 보내지 않는다([ADR-082](decisions/082-merge-into-signed-in-account.md) §2) | 로컬 전용 |
| `localStorage` | `bible-drive-files` | 이 계정의 드라이브 파일에 대해 적어 둔 것 `{v, gen, account, deviceId, firstConnected, logDbId, own, others, base, forced, listed}`(`v`는 2, 5단계 전의 빌드는 1). `logDbId`는 읽은 때의 기록 파일과 `sync.json`에 대해 적어 둔 것을 어느 사용자 자료 DB를 두고 적었는지다. 자기 파일마다 식별자, `version`, 체크섬, 보낸 데이터의 해시, 기준 해시, 다른 파일마다 마지막으로 합치거나 건너뛴 체크섬과 다른 기기의 삭제 요청 표시, 지난 목록. 계정 해시나 기기 식별자가 다르면 읽지 않고, 연결을 해제해도 지우지 않는다([ADR-081](decisions/081-per-device-sync-files.md) §2, §5, `js/sync/drive-book.js`) | (메타) |
| `localStorage` | `bible-sync-doc-hash` | 이 빌드가 마지막으로 저장한 동기화 문서의 해시(`s5:`와 cyrb53. 5단계 전의 빌드는 `s2:`로 적었고 둘 다 받아들인다). 앱을 열 때 저장된 문서와 다르거나 없으면 `bible-drive-files`를 지운다. 해시를 적지 않는 2.3.19까지의 버전으로 되돌렸다 올라온 기기를 확인하는 데 쓴다([ADR-081](decisions/081-per-device-sync-files.md) §8) | (메타) |
| `localStorage` | `bible-drive-sync` | 켬 표지("0", "1"). 다른 탭은 이 키의 `storage` 이벤트로 로그아웃을 안다 | (메타) |
| `localStorage` | `bible-drive-sync-email` | 마지막 인증 이메일 (OAuth `login_hint`) | (메타) |
| `localStorage` | `bible-drive-redirect-attempts` | 끝없는 리디렉션을 막는 카운터(상한 3) | (메타) |
| `localStorage` | `bible-round-pick-pending` | 올리지 않은 고르기 `{R, p, t, at}`. 연결한 기기가 독서 여정의 그림을 정해 저장하기 전에 남기고, 동기화로 올린 것을 확인하면 지운다. 확인하지 못하거나 30초가 지난 채 남아 있으면 그 기록을 거둔다([ADR-102](decisions/102-reading-grid-picture.md) §4, 설계 `docs/design/reading-grid.md` §6) | 로컬 전용 |
| `localStorage` | `bible-drive-delete-pending` | 끝나지 않은 「파일도 삭제」. 설정에 남는 안내이며 다시 연결하면 지운다 | 로컬 전용 |
| `localStorage` | `bible-drive-token-generation` | 지움 표시. 연결을 해제할 때마다 새 임의 값(16자리 16진수)을 쓴다(구글이 거절한 토큰을 지울 때는 쓰지 않는다). IndexedDB의 갱신 토큰은 저장할 때 본 값과 함께 두고, 지금 값과 같을 때만 쓴다. 지우지 않는다 | 로컬 전용 |
| `localStorage` | `bible-audio-pos` | 오디오 재생 위치 | 로컬 전용 |
| `localStorage` | `bible-audio-player` | 큰 화면의 플레이어(`{ hidden, docked, at }`): 숨겼는지, PC에 붙였는지, 옮긴 자리(`"top"`이나 바의 가운데의 창에 대한 비율)([ADR-100](decisions/100-audio-bar-and-large-player.md) §2, §5, §6) | 로컬 전용 |
| `localStorage` | `bible-audio-heard` | 장마다 오디오의 녹음 길이와 재생한 구간(`{ "gen-4": { d, r } }`, 50장까지). 끝까지 들은 장을 읽은 장으로 세는 데 쓰고, 재생이 끝나면 그 장을 지운다([ADR-069](decisions/069-reading-progress.md) §1) | 로컬 전용 |
| `localStorage` | `bible-audio-log` | 재생 기록. 설정 「디버그 모드」를 켠 동안 재생 모듈이 한 일과 플레이어의 사건을 3,000줄까지 적고, 끄면 지운다. 「보내기」가 진단 정보에 담고 「지우기」가 지운다([topics/audio.md](topics/audio.md) 「재생 기록」, [ADR-077](decisions/077-debug-switch-and-diagnostics.md) §3) | 로컬 전용, 사용자가 보낼 때만 기기 밖으로 |
| `localStorage` | `bible-lectionary-track` | 전례독서 트랙 기억. 값은 하나(`1` 또는 `2`)이고, 마지막 선택이 날짜와 해에 상관없이 기본값이 된다(사용자 결정 2026-10-13, ADR-038 §3) | 로컬 전용 |
| `localStorage` | `bible-lectionary-cards-folded` | 전례독서의 독서 카드를 접어 둔 상태. 접으면 `1`이고 펼치면 키를 지운다. 모든 날에 같이 쓴다(사용자 결정 2026-11-05, ADR-038 §3) | 로컬 전용 |
| `localStorage` | `bible-calendar-last-view` | 캘린더 탭이 돌아갈 마지막 캘린더 보기의 주소. 큰 화면에서 전례독서 머리의 오른쪽 단추와 캘린더 탭이 월간과 목록 가운데 어느 보기로 갈지도 이것으로 정한다. 앱을 다시 열어도 이어지고, 제대로 그린 보기만 저장한다. 목록은 맨 위 줄의 날짜까지 저장한다(사용자 결정 2026-11-07, ADR-038 §1, §2) | 로컬 전용 |
| `localStorage` | `bible-search-history` | 검색 이력 (LRU, [ADR-014](decisions/014-search-history.md)) | 로컬 전용 |
| `localStorage` | `bible-bookmark-sort`, `bible-bookmark-sort-dir` | 북마크 정렬 기준과 방향([ADR-112](decisions/112-sync-sort-auto-update-sunset.md)) | ✅ |
| `localStorage` | `bible-added-settings-seen` | 북마크 정렬, 「자동 업데이트」, 「해 질 때 저녁기도」의 키를 이 버전이 마지막으로 본 글자. 앱을 2.4.x로 되돌린 동안 바꾼 값을 안다([ADR-112](decisions/112-sync-sort-auto-update-sunset.md) §2) | 로컬 전용 |
| `localStorage` | `bible-bookmark-viewed` | 북마크를 최근에 본 시각 | 로컬 전용 |
| `localStorage` | `bible-install-nudge`, `bible-cite-coachmark-seen` | 설치 안내 넛지 상태, 인용 칩 안내를 봤는지 여부 | 로컬 전용 |
| `localStorage` | `bible-offline-save` | 설정 「오프라인 저장」의 스위치(`1`이면 켬, [ADR-045](decisions/045-offline-save.md) §7) | 로컬 전용 |
| `localStorage` | `bible-debug` | 설정 「디버그 모드」의 스위치(켬 `1`, 끔 `0`. 키가 없으면 dev 호스트는 켬, 운영은 끔, [ADR-077](decisions/077-debug-switch-and-diagnostics.md) §1) | 로컬 전용 |
| `localStorage` | `bible-reminders` | 전례독서 알림(ADR-109). 켰는지, 기도마다의 시각과 요일, 서버에 등록한 구독의 주소와 인증 토큰, 마지막으로 확인한 날 | 로컬 전용 |
| `localStorage` | `bible-reminder-group` | 전례독서 알림의 시각을 함께 쓰는 기기들의 그룹 비밀값과 그것을 만든 계정의 표시(ADR-109) | ✅ |
| `localStorage` | `bible-auto-update` | 설정 「자동 업데이트」의 스위치(켬이면 키가 없거나 `true`, 끔이면 `0`, [ADR-067](decisions/067-auto-update.md) §3, [ADR-112](decisions/112-sync-sort-auto-update-sunset.md)) | ✅ |
| `localStorage` | `bible-key-shortcuts` | 설정 「키보드 단축키」의 스위치(켬이면 키가 없고 끔이면 `0`, [ADR-091](decisions/091-search-screen.md) §8) | 로컬 전용 |
| `localStorage` | `bible-sunset-place` | 설정 「해 질 때 저녁기도」의 위치 `{lat, lon, zone}`(위도와 경도는 소수 첫째 자리, `zone`은 저장할 때의 시간대 이름. 끄면 키를 지우고, 다른 기기에서 끈 것을 받으면 `false`다, [ADR-074](decisions/074-evening-prayer-at-sunset.md) §4, [ADR-112](decisions/112-sync-sort-auto-update-sunset.md) §3). 운영자 서버와 Google Analytics로 보내지 않는다 | ✅ |
| `localStorage` | `bible-keep-awake-minutes` | 설정 「화면 꺼짐 방지」를 켜 둔 분(5, 10, 15, 30, 60, 120. 끄면 키를 지운다, [ADR-065](decisions/065-keep-screen-awake.md) §3, §7) | 로컬 전용 |
| `localStorage` | `bible-keep-awake-chosen` | 설정 「화면 꺼짐 방지」의 슬라이더에서 고른 분. 끈 동안에도 남아 다시 켤 때의 시간이 된다(처음에는 30분, [ADR-065](decisions/065-keep-screen-awake.md) §1, §7) | 로컬 전용 |
| `localStorage` | `bible-church-location-consent` | 가까운 교회 찾기의 위치 정보 이용에 동의한 글의 종류(`list` 지도가 없는 화면의 글, `map` 지도에 내 위치를 표시하는 글). 위치는 저장하지 않는다([ADR-111](decisions/111-church-finder.md) §2) | 로컬 전용 |
| `localStorage` | `bible-church-map-open` | 가까운 교회 찾기에서 「지도 보기」를 누른 기기(`1`). 다음부터 화면을 열면 지도를 바로 불러온다(ADR-111 §8) | 로컬 전용 |
| `sessionStorage` | `bible-drive-redirect-state-pkce` | PKCE `{nonce, verifier, returnTo, ts, flow}` (10분 TTL) | 임시 |
| `sessionStorage` | `bible-drive-back-nav-context` | 리디렉션 전의 기록 길이 (돌아온 뒤 뒤로 가기 보정) | 임시 |
| `sessionStorage` | `bible-update-restore` | 업데이트로 다시 불러오기 직전의 주소, 그 화면의 방문 기록을 이미 보냈는지, 탭마다 마지막 경로, 화면마다 스크롤 위치(50개까지. 탭마다의 화면과 다시 열 주소는 늘 남기고 나머지는 최근에 쓴 것). 다시 불러온 화면이 한 번 읽고 지운다(ADR-031 §6, ADR-067 §4) | 임시 |
| `sessionStorage` | `bible-inapp-left` | 인앱브라우저에서 기기의 브라우저로 넘기기를 이 탭에서 이미 시도했다는 표지(`1`). 다시 넘기지 않아 끝없는 넘기기를 막는다 | 임시 |
| `sessionStorage` | `bible-inapp-home` | 이 탭이 기기의 기본 브라우저로 쓰이는 네이버 앱(Android)이라는 표지(`1`). 넘기지 않고 그대로 연다 | 임시 |
| `sessionStorage` | `bible-moved` | 옛 주소의 새 주소 안내에서 온 탭이고 설치 안내를 아직 닫지 않았다는 표시(`1`). 화면을 다시 불러와도 안내를 다시 연다. 안내를 닫으면 지운다([ADR-008](decisions/008-pwa-install-guide.md)) | 임시 |
| `IndexedDB` | `bible-drive-sync` (`keys`, `tokens`) | AES-GCM으로 암호화한 갱신 토큰(암호화 키는 꺼낼 수 없는 상태로 저장한다. `extractable: false`) | 로컬 전용 |
| `IndexedDB` | `bible-audio-cache` / `entries` | 오디오 LRU 기록([ADR-016](decisions/016-audio-cache-lru.md)) | 로컬 전용 |
| `IndexedDB` | `bible-manifest-sync` / `snapshots` | 직전 매니페스트 스냅샷(비교 기준) | 로컬 전용 |
| `IndexedDB` | `bible-user-data` / `reading-log`, `meta`, `uploaded` | 사용자 자료 DB. `reading-log`는 읽은 때의 기록(한 건이 레코드 하나, 키는 건의 JSON 문자열), `meta`는 키 `"db"`에 이 DB의 식별자와 키 `"google-profile"`에 연결한 계정의 이름, 사진 주소, 받아 둔 사진(계정 해시와 함께. 로그아웃하면 지운다, [ADR-094](decisions/094-profile-name-photo-and-sync.md) §2), 키 `"art:<식별자>"`에 독서 여정의 받은 그림(지금 회차와 바로 앞 회차의 것만 남긴다. 로그아웃해도 지우지 않는다, [ADR-102](decisions/102-reading-grid-picture.md) §6), `uploaded`는 비어 있다(드라이브 동기화 재설계의 3단계가 쓴다). 읽은 때의 기록은 계정마다 나누지 않고 연결을 해제해도 지우지 않는다([ADR-078](decisions/078-verse-reading-progress.md) §4, [ADR-015](decisions/015-storage-strategy.md) D3, `js/sync/reading-log.js`) | ✅(`reading-log` 파일로) |
| Cache Storage | `shell-X.Y.Z` (SHELL_CACHE) | 앱 셸, `books.json`, `search-meta.json`. 항목마다 내용 해시 머리글 | (배포물) |
| Cache Storage | `manifests` (MANIFEST_CACHE) | 매니페스트 2종의 오프라인 사본 | (마지막으로 받은 것) |
| Cache Storage | `data` (DATA_CACHE) | 본문 장 JSON(전례시편과 송가 포함), 검색 청크 넷, 교회력 표와 전례독서 표, 크기 목록, 데이터 버전 | (누적. 오프라인 저장을 켜면 모두) |
| Cache Storage | `audio` (AUDIO_CACHE) | 장별 mp3 (필요 시 다운로드) | (누적) |
| Cache Storage | `fonts` (FONT_CACHE) | 고른 글꼴의 파일(Google Fonts, 네이버, jsDelivr) | (고른 동안) |
| Google Drive (`appDataFolder`) | `bookmarks-<기기>.json`, `settings-<기기>.json`, `position-<기기>.json`, `progress-<기기>.json`, `reading-log-<기기>-<해>.json`, `device-<기기>.json` | 기기마다 기능별 파일. 본문은 `{schemaVersion: 1, deviceId, data}`이고, 각 기기는 자기 파일에만 쓴다. 운영이 아닌 주소는 이름 앞에 `dev-`를 붙인다([ADR-081](decisions/081-per-device-sync-files.md) §1) | ☁️ 원격 |
| Google Drive (`appDataFolder`) | `sync.json` | 2.3.19까지의 버전이 쓰는 동기화 파일(v2 문서). 새 버전은 읽기만 하고, 다른 기기의 파일이 없을 때의 「파일도 삭제」만 지운다([ADR-081](decisions/081-per-device-sync-files.md) §4, §6) | ☁️ 원격 (읽기만) |

동기화 대상이 아닌 항목(오디오 위치, 캐시 등)은 의도적으로 기기에만 둔다. 기기 식별자는 드라이브 파일의 이름과 `deviceId`에 실린다. 옛 키(`bible-drive-silent-blocked`)는 지우기만 한다. 북마크 목록의 핀을 기억하던 `bible-bookmark-pinned`는 핀을 없앤 2026-12-24부터 읽지도 쓰지도 않는다(ADR-105 §5). 1단계까지의 동기화 키 일곱(`bible-drive-cache-file-id`, `bible-drive-cache-file-name`, `bible-drive-cache-etag`, `bible-drive-cache-synced-hash`, `bible-drive-cache-synced-u`, `bible-drive-base-ids`, `bible-drive-sync-updated`)은 2026-12-15부터 앱을 열 때 지운다(`drive-book.js`). 앱을 연 뒤 처음 북마크를 저장하거나 오디오를 재생할 때, 그리고 「오프라인 저장」을 켤 때 `navigator.storage.persist()`를 요청한다. 허락받으면 기기의 저장 공간이 모자랄 때 지우는 대상에서 빠질 수 있다. 아래 「알려진 한계」의 Safari 탭 7일 삭제까지 막는지는 WebKit이 밝히지 않는다(ADR-015 「미결 사항」). 어느 저장소에 무엇을 두는지의 기준은 [ADR-015](decisions/015-storage-strategy.md)이고, 키를 더하거나 형식을 바꾸는 PR은 이 표를 고친다. 동기화 페이로드 스키마는 `js/types.d.ts`의 `SyncDoc` 타입과 `js/sync/store-v2.js:1`의 헤더 주석에 정의되어 있다.

## 6. 정적 타입 검사: JSDoc과 `tsc --noEmit`

빌드 산출물 0개를 유지하면서도 타입 안전성을 얻기 위해 **TypeScript를 컴파일러로만 사용**한다 ([ADR-012](decisions/012-typescript-incremental-adoption.md)).

- **`js/`의 모든 클라이언트 JS가 검사 대상이다.** 두 `tsconfig` 파일 모두 `checkJs: true`다(2026-10-17). 앱 모듈, 동기화 계층, `js/pre-fetch.js`(`<head>`의 classic 스크립트), `js/gtag-init.js` 등은 `tsconfig.json`(DOM)이 검사하고, `js/search-worker.js`는 `tsconfig.worker.json`(WebWorker)이 검사한다. 검사에서 뺄 파일은 첫 줄에 `// @ts-nocheck`로 밝힌다. 지금은 그런 파일이 없다. 그 줄을 실행문 뒤에 두면 무시되어 파일이 검사된다(ADR-012 「파일 헤더」). 그전(2026-05-10부터 10-17까지)에는 파일마다 `// @ts-check`로 검사를 켰기 때문에, 지시문이 `"use strict";` 뒤에 있던 22개 파일이 오류 없이 검사에서 빠져 있었다. 2026-10-17부터 10-18까지 세 묶음으로 나눠 모두 검사에 넣었다. `sw.js`는 어느 `tsconfig`의 `include`에도 없다. [`known-issues.md`](known-issues.md) §7을 본다.
- 도메인 타입은 `js/types.d.ts` 한 곳에서 내보낸다(`export`).
- 다른 파일은 `@typedef {import("../types.js").Foo} Foo`로 가져온다.
- 설정 파일은 `tsconfig.json`(DOM 라이브러리)과 `tsconfig.worker.json`(WebWorker 라이브러리) 둘로 나눈다.

검증:

```bash
npx tsc -p tsconfig.json --noEmit
npx tsc -p tsconfig.worker.json --noEmit
```

두 명령(`npm run typecheck`)을 CI의 필수 검사 「Unit tests」 잡이 PR마다 실행한다. 오류가 0건이어야 머지할 수 있다(2026-10-17부터. 그전에는 로컬 훅뿐이었다).

## 7. 테스트: 3계층과 유닛

테스트는 비용, 실행 빈도, 원본 텍스트 의존성에 따라 다음과 같이 나뉜다.

| 종류                                                                         | 위치                                         | 원본 필요?                               | CI?              | 무엇을 보호하는가                                                                                                                            |
| ---------------------------------------------------------------------------- | -------------------------------------------- | ---------------------------------------- | ---------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| **클라이언트 JS 유닛** ([ADR-013](decisions/013-client-js-unit-tests.md))    | `tests/unit/*.test.js`                       | ❌                                       | ✅ (앱 저장소)   | 동기화 계층(상태 머신, PKCE 등), 앱 계층(storage, helpers, install, search, bookmark, views의 순수 영역), 교회력 엔진, 전례독서 뷰 모델. 케이스 수는 `tests/README.md`가 기준이다. DOM이 많은 영역은 e2e가 맡는다 |
| **Level 1 완전성** ([ADR-004](decisions/004-data-pipeline-test-strategy.md)) | `data/tests/test_completeness.py` (서브모듈) | ❌                                       | ✅ (data 저장소) | 1328개 장 파일과 구조의 누락                                                                                                                     |
| **Level 2 절 순서**                                                          | `data/tests/test_ordering.py`                | ❌ (`fixtures/verse_sequence.json` 사용) | ✅ (data 저장소) | 파이프라인을 바꿀 때 생기는 절 순서 회귀                                                                                                              |
| **Level 3 스냅샷**                                                           | `data/tests/test_snapshots.py`               | ❌                                       | ✅ (data 저장소) | 장 사이 재배치 등 특수한 경우                                                                                                          |
| **전례 데이터 검증**                                                         | `data/tests/test_{psalter,canticles,lectionary,ordinal_weeks,calendar_tables,collects,commons}.py` 등 | 일부(원료 마크다운, 기사, 표를 읽는다) | ✅ (data 저장소) | 전례시편과 송가 DSL, 전례독서와 본기도 스키마, 교회력 정의 표의 조인과 사계재, 연중 주간 구간표 |
| **E2E (Playwright)**                                                         | `tests/e2e/*.py`                             | ✅ (서버와 본문)                         | ❌ (로컬)        | 검색 UI, 라우팅, 클립보드, 설치 안내, 동기화 등의 회귀                                                                                         |

유닛 테스트는 `node --test`만으로 돌고, `tests/unit/harness.js`가 자체 `vm` 모듈 컨텍스트를 만들어 전역 상태가 테스트 사이에 이어지는 일을 막는다. 앱 코드의 테스트에는 의존성이 없다. 배포 사본의 주석을 빼는 스크립트의 테스트만 그 도구(terser, acorn)를 쓴다. 앱 저장소 CI(`.github/workflows/test.yml`의 「Unit tests」)는 Node 24로 유닛 테스트를 자동 실행하고, 같은 잡에서 타입 검사(`npm run typecheck`, §6)도 실행한다. 브랜치 보호의 필수 검사는 「Unit tests」와 「Change ledger」(`ledger.yml`. PR의 변경 원장)다. 실데이터가 있어야 실행되는 테스트(`*.data.test.js`, `sw.test.js`, `docs-data-consistency.test.js`)는 그 잡에서 건너뛰고, `engine-data.yml`(엔진이나 뷰 경로의 파일이 바뀐 dev push, 또는 수동 실행)과 `sync-data.yml`(데이터 저장소가 실행을 요청한다)이 실행한다. 이 검사는 PR을 막지 않는다. 데이터 저장소에서는 `validate.yml`이 PR과 main push마다 `pytest tests/`(Level 1-3과 전례 데이터)를 실행하고, `build.yml`도 산출물을 만든 뒤 같은 테스트를 통과해야 커밋한다. 그 봇 커밋은 기본 `GITHUB_TOKEN`으로 push되어 다른 워크플로를 실행시키지 않으므로, 빌드된 산출물은 `build.yml`의 테스트 단계에서 확인한다(분할 후 ADR-020).

E2E는 의도적으로 CI에서 제외한다. 본문 텍스트가 있는 환경에서만 의미가 있고, 시각 회귀는 사람이 봐야 가장 정확하기 때문이다.

## 8. 빌드, 배포, 릴리스

CI의 배포 대상은 운영 도메인 `viamedia.anglican.kr`(main)과 개발 도메인 `dev.anglican.kr`(dev, 실행 단추로 `release/2.0`) 둘이고, 같은 nginx 호스트에서 가상 호스트로 나뉜다. 같은 호스트의 `bible.anglican.kr`에는 2.4.x가 남고, PC에서 서버 저장소의 스크립트로만 배포한다([ADR-114](decisions/114-viamedia-release.md) §3). 두 운영 도메인은 데이터 링크 `/var/www/data-prod`를 함께 쓴다(§4). 각 문서 루트는 `/var/www/{viamedia,bible,dev}` 심볼릭 링크가 가리키는 앱 빌드 디렉터리이고, 배포와 롤백은 심볼릭 링크 교체 한 번으로 끝난다(원자적). 데이터는 앱과 따로 배포한다([ADR-061](decisions/061-separate-app-and-data-deploys.md)). nginx가 `/data/` 아래의 JSON과 `/sitemap.xml`을 사이트의 데이터 링크(`/var/www/data-{dev,prod}`)가 가리키는 데이터 빌드(`/var/www/data-<커밋>`)에서, `/data/audio/`를 `/var/www/audio`에서 내준다.

릴리스 단계(`release.py`)는 앱 저장소에 남아 있고, 빌드와 배포 단계(`build-deploy.sh`, `deploy.sh`)는 `common-bible-server` 저장소로 옮겼다(ADR-020).

```bash
# 1. 버전 bump (앱 저장소에서, version.json + sw-version.js 동시 갱신 + 자동 commit)
python scripts/release.py patch                       # 또는 minor / major / X.Y.Z
# ADR-021 이후 본문/오디오 콘텐츠 무효화는 데이터 저장소 CI가 매니페스트 자동 갱신.
# 앱 저장소의 --bump-data / --bump-audio 플래그는 제거됨.

# 2. 배포는 머지가 시작한다(ADR-072). dev에 머지 → CI deploy-dev.yml, main 앞당김 → 승인 뒤 CI deploy-prod.yml.
#    데이터의 운영 배포와 되돌리기는 실행 단추 deploy-data-prod.yml, rollback.yml.
#    아래 명령은 워크플로를 쓸 수 없을 때의 비상 경로다(common-bible-server 저장소에서 실행, $APP_ROOT 자동 감지 또는 명시)
~/projects/common-bible-server/scripts/prerelease.sh <초안>  # Actions를 쓸 수 없을 때, 워크플로가 만들지 못한 pre-release만 (평소에는 prerelease 잡을 다시 실행)
~/projects/common-bible-server/scripts/deploy.sh dev      # /var/www/bible-{ver}-{빌드 커밋} 생성 + /var/www/dev 교체
~/projects/common-bible-server/scripts/deploy.sh prod     # 동일하게 생성 + /var/www/viamedia 교체 (origin/main, 3.x만, 확인 프롬프트)
~/projects/common-bible-server/scripts/deploy.sh promote  # /var/www/viamedia -> readlink(/var/www/dev), 재빌드 X (보통은 main을 앞당기면 CI deploy-prod.yml이 promote-ci로 한다)
~/projects/common-bible-server/scripts/deploy.sh bible    # 2.4.x: 생성 + /var/www/bible 교체 (origin/release/2.0, 2.x만, 확인 프롬프트. 비상 경로가 아니라 늘 이것으로, ADR-114 §3)
~/projects/common-bible-server/scripts/deploy.sh rollback dev|prod|bible  # -previous와 swap (reversible, prod는 viamedia)

# 3. 데이터 배포 (앱과 따로, ADR-061. $DATA_ROOT는 common-bible-data 클론)
~/projects/common-bible-server/scripts/deploy-data.sh dev       # /var/www/data-{sha} 생성 + /var/www/data-dev 교체 (보통은 데이터 저장소 CI가 한다)
~/projects/common-bible-server/scripts/deploy-data.sh promote   # /var/www/data-prod -> readlink(/var/www/data-dev), 내용 대조와 앱 main의 실데이터 테스트 뒤 (보통은 deploy-data-prod.yml)
~/projects/common-bible-server/scripts/deploy-data.sh rollback dev|prod
```

`release.py`는 `version.json`과 `sw-version.js`의 `APP_VERSION`을 함께 갱신하고 자동으로 커밋한다. 한쪽만 바뀌어 서비스 워커가 새 셸을 가져오지 못하는 일을 막기 위해서다. `DATA_CACHE`와 `AUDIO_CACHE`는 ADR-021 이후 이름이 고정이다. 콘텐츠 무효화는 `common-bible-data` 저장소 CI가 `bible-manifest.json`과 `audio-manifest.json`을 자동으로 갱신하고, `js/manifest-sync.js`가 앱을 부팅할 때와 열어 둔 동안 항목 단위로 처리한다.

`deploy.sh`는 `bible-{version}-{빌드 커밋}` 형식으로 디렉터리 이름을 붙인다. 빌드 커밋은 거슬러 올라가 빌드를 마지막으로 바꾼 커밋이다(ADR-072 §2). 그래서 `dev`에서 같은 버전을 여러 번 배포해도 덮어쓰지 않고, `promote`할 때 `dev`에서 검증한 디렉터리를 운영 심볼릭 링크가 그대로 가리킨다. 빌드하기 전에 origin을 새로 받아, `dev`는 `origin/dev`에 들어 있는 커밋만, `prod`는 `origin/main`과 같은 커밋만 받고, 커밋하지 않은 변경이나 배포 목록 경로 아래에 git이 추적하지 않는 파일이 있으면 멈춘다. `promote`는 dev가 가리키는 빌드가 `origin/main`의 빌드(같은 빌드 커밋의 폴더)일 때만 운영을 바꾼다. main의 끝이 문서 커밋이어도 된다(ADR-051 §4, ADR-072 §2). `build-deploy.sh`는 zip에 넣는 `version.json` 사본에 앱 커밋(`app_commit`)과 빌드 번호(`build`)를 적고, `sw-version.js` 사본의 `APP_VERSION`을 빌드 식별자 `X.Y.Z.N`으로 바꾼다. dev 배포는 끝에 그 식별자를 출력한다(ADR-052, ADR-070 §1). 같은 스크립트가 앱 checkout의 `scripts/strip_deploy.mjs`로 JS와 CSS 사본에서 주석과 공백을 빼고, 결과를 확인하지 못하면 멈춘다(ADR-001 「배포 사본의 주석과 공백」, `docs/topics/cache-release.md`). 그래서 앱 checkout에 `npm ci`로 고정한 도구(terser, acorn)가 있어야 한다. 마지막으로 앱 checkout의 `scripts/shell_revisions.mjs`로 zip에 넣은 셸 파일의 내용 해시를 계산해 `sw-version.js` 사본에 목록으로 더한다(ADR-021 §5, ADR-052 §1). 앱 빌드에는 데이터가 없으므로, `deploy.sh`는 그 사이트가 데이터 빌드를 내고 있고 그 형식(`/data/data-version.json`)을 앱의 `data_formats`가 읽을 때만 올린다(ADR-061 §4).

링크를 교체하거나 `promote`, `rollback`을 실행한 직후마다 자동 검증 11종이 실행된다. 검증은 `/version.json`의 버전과 빌드 식별자 일치(앱 커밋과 빌드 번호. 빌드 번호가 없는 옛 빌드는 앱 커밋만, 식별자가 없는 더 옛 빌드는 버전만), `/sw.js`의 200과 Content-Type, `/index.html`의 200과 ETag, `/data/books.json`, `/sw-version.js`, 매니페스트 2종, 교회력 묶음 하나와 전례독서 묶음 하나(`lectionary/sanctoral.json`, `lectionary/eucharist-readings.json`), 크기 목록(`bible-sizes.json`), 성시 색인(`search-lit.json`)의 200이다. 실패하면 수동 롤백 안내를 출력한다. zip 파일에 넣을 경로는 `scripts/deploy-manifest.txt`가 정하고, 목록의 항목이 없으면 `build-deploy.sh`가 멈춘다. 목록에 없는 새 경로는 검사되지 않으므로 앱 디렉터리를 더하면 목록도 고친다. 데이터 디렉터리를 더하면 서버 저장소의 `data-deploy-manifest.txt`를 고친다. 보호 심볼릭 링크 4개(`dev`, `bible`, `dev-previous`, `bible-previous`)와 `BUILD_RETENTION`(기본 3)개를 넘는 옛 빌드 디렉터리는 자동으로, 또는 확인한 뒤 정리한다. 자세한 흐름은 `common-bible-server/scripts/deploy.sh`의 헤더 주석에 있다.

릴리스 순서의 기준은 `CLAUDE.md` 「데이터 수정과 릴리스」의 「앱」이다. `release.py patch`는 버전 커밋까지만 만들고, 그 커밋은 릴리스 PR로 dev에 들어간다(원장이 릴리스 노트 초안이다). 그 PR을 dev에 머지하면 CI `deploy-dev.yml`이 dev에 배포하고 pre-release를 만든다. 확인한 뒤 main을 dev의 끝 커밋으로 앞당기면 CI `deploy-prod.yml`이 저장소 관리자의 승인을 받아 운영에 배포하고 정식 태그와 GitHub Release를 만든다(ADR-051 §3, ADR-072). 변경 목록은 `scripts/changelog.py`가 만든다(`--generate-notes`를 대신한다).

업데이트 흐름([ADR-067](decisions/067-auto-update.md)):

1. 페이지가 서비스 워커 업데이트를 확인한다. 화면에 보이고 온라인일 때 한 시간에 한 번까지(`reg.update()`), 탭에 돌아올 때와 `online` 이벤트 때, 설정의 「업데이트 지금 확인」을 누를 때(`checkForUpdates`) 확인한다. 새 서비스 워커는 설치 단계에 들어간다.
2. 새 서비스 워커가 대기 상태(waiting)가 되면 `js/app.js`의 `onWaiting`이 갈래를 정한다.
   - 설정 「자동 업데이트」가 켜져 있으면(기본값) 알리지 않는다. 화면이 가려져 있고 하던 일(재생 중인 오디오, 열린 창, 고른 절이나 북마크, 찾지 않은 검색어, `updateBlocked`)이 없을 때 `SKIP_WAITING_IF_IDLE`을 보낸다. 지금 보이면 다음에 가려질 때(`visibilitychange`) 다시 본다. 서비스 워커는 열린 창이 모두 가려져 있고 다른 창이 모두 `UPDATE_IDLE_QUERY`에 1초 안에 바꿔도 된다고 답할 때만 `skipWaiting()`을 호출한다.
   - 꺼져 있으면 `GET_VERSION` 메시지로 새 서비스 워커의 `version.json`을 조회하고 토스트를 보인다. 사용자가 "업데이트"를 누르면 `SKIP_WAITING` 메시지가 간다.
   - 서버 데이터를 읽지 못하는 앱(ADR-063 §5)은 설정과 상관없이 바로 `SKIP_WAITING`을 보낸다.
3. 새 서비스 워커가 활성화되면(`controllerchange`) 탭 기억을 `sessionStorage`에 적고(`saveForUpdate`) 페이지를 새로 고친다. 새로 고친 화면이 보던 자리를 되살린다(ADR-031 §6). 첫 방문에 처음 활성화된 서비스 워커가 페이지와 같은 빌드면 새로 고치지 않는다(ADR-067 §4).

화면이 보이는 동안 `skipWaiting()`을 호출하지 않는 이유: 사용자가 본문을 읽고 있을 때 갑자기 페이지가 새로 고쳐지면 안 된다.

## 9. 보안 모델

OAuth 측면 (가장 큰 공격 표면):

- **콘텐츠 보안 정책(CSP)**: `index.html`의 `<meta>`로 적용한다(서버 헤더는 없다). `script-src 'self' https://www.googletagmanager.com`이므로 스크립트는 같은 출처와 Google 태그(분석)만 허용하고, 실행되는 인라인 스크립트는 없다. 인라인 `<style>` 하나만 `style-src`의 sha256 해시로 허용하고, 그 해시는 `scripts/csp_hashes.py`와 `tests/unit/csp.test.js`가 지킨다. `accounts.google.com`은 `connect-src`에 없다(PKCE는 전체 페이지 리디렉션이라 프레임을 불러올 필요가 없다). `connect-src`의 `https://www.google.com`은 구글 애널리틱스가 페이지를 떠날 때 보내는 요청(`/g/collect`)을 위한 것이다. 구글 안내는 `https://*.google.com`을 권하지만 실제로 요청이 나가는 곳은 이 하나라 그것만 적었다(2026-10-18, 원장 `docs/changes/2026-10-18-csp-google-collect.md`. 와일드카드를 쓰면 `script.google.com` 같은 아무 하위 도메인으로나 요청을 보낼 수 있게 된다). `connect-src`의 `https://analytics.google.com`과 `https://stats.g.doubleclick.net`, `img-src`의 `https://www.google.co.kr`은 구글 시그널(연령대, 성별, 관심 분야 보고서)을 위한 것이다. 측정 ID `G-2Q4SRGVNQN`의 속성은 구글 시그널이 켜져 있어 태그가 방문 기록을 `analytics.google.com/g/collect`로 보내고, `stats.g.doubleclick.net/g/collect`와 `www.google.co.kr/ads/ga-audiences`를 함께 부른다(사용자 결정 2026-11-24, 원장 `docs/changes/2026-11-24-csp-google-signals.md`). `*.analytics.google.com`은 하위 도메인이 없는 `analytics.google.com`과 맞지 않아 따로 적는다. `ga-audiences`의 주소는 방문자의 나라에 따라 `www.google.<나라>`로 바뀌는데 CSP는 그 자리에 와일드카드를 쓸 수 없어, 한국(`www.google.co.kr`)과 `*.google.com`만 허용한다. 다른 나라의 방문자는 그 요청 하나가 막히고 방문 기록은 그대로 간다. `<meta>`로 주는 CSP는 위반을 보고받을 수 없어(`report-uri`와 `report-to`를 지원하지 않는다) 릴리스 전에 `tools/csp/csp_sweep.py`로 점검한다. 별도 페이지 `privacy.html`에는 CSP가 없다(인라인 스크립트가 하나 있다). `frame-src 'self'`는 가까운 교회 찾기의 지도 문서(`js/map/map.html`)를 넣는 프레임이다([ADR-111](decisions/111-church-finder.md) §4). 지도 문서는 자기 `<meta>` CSP를 갖고, 네이버 지도의 스크립트와 그림의 호스트, `style` 속성의 허용(`style-src-attr 'unsafe-inline'`)은 그 문서에만 있다. 앱은 그 문서를 `sandbox`(`allow-same-origin` 없음)를 준 프레임으로 넣어, 네이버의 스크립트가 앱의 저장소를 읽지 못하고, 메시지 채널로만 주고받는다(설계 `docs/design/church-finder.md` §4.5). `connect-src`의 `https://lh3.googleusercontent.com`은 연결한 계정의 사진을 한 번 받아 기기에 두는 요청이다([ADR-094](decisions/094-profile-name-photo-and-sync.md) §2). 그 호스트의 https 주소만 받고, 받은 것이 JPEG, PNG, WebP일 때만 data URL로 둔다. `connect-src`의 `https://api.github.com`은 업데이트 모달이 새 버전의 릴리스 노트를 받는 요청이다([ADR-075](decisions/075-update-notes-dialog.md) §3). 받은 노트는 HTML로 넣지 않고 마크다운의 일부만 읽어 글자로 그린다(§4).
- **서비스 워커 우회**: OAuth와 Drive의 4개 도메인과 GitHub API(`api.github.com`, 업데이트 모달의 릴리스 노트)는 서비스 워커가 절대 캐시하지 않는다. GET이 아닌 요청(POST 등)도 서비스 워커를 거치지 않는다. Cache API가 GET만 지원하므로, 같은 출처의 POST `/oauth/token`도 캐시 대상에서 제외한다.
- **`client_secret` 서버 쪽 격리**: SPA 번들과 git 이력에는 비밀 키가 전혀 없다. 웹 서버(nginx)가 `proxy_set_body`로 `/oauth/token` 요청마다 비밀 키를 넣는다. 이렇게 하면 GitHub의 비밀 키 자동 감지(secret scanner)가 키를 무효화할 위험도, OAuth 2.1의 공개 클라이언트(public client) 원칙을 어기는 문제도 생기지 않는다([ADR-017](decisions/017-oauth-bff-proxy.md)).
- **OAuth 클라이언트 ID의 호스트 격리**: 개발용 클라이언트 ID는 Google Cloud Console에서 `dev.anglican.kr`만, 운영용 클라이언트 ID는 `bible.anglican.kr`과 `viamedia.anglican.kr`만 허용된 출처(Authorized origin)와 리디렉션 URI로 등록한다(사용자 결정 2026-12-26). 앱은 `js/drive-sync.js`의 `_PROD_HOSTS`로 어느 것을 쓸지 고른다. `localhost`는 의도적으로 등록하지 않는다. 사용자 PC의 악성 프록시가 같은 포트를 차지하고 PKCE 흐름을 가로챌 가능성을 막기 위해서다.
- **PKCE `state` 값(nonce)**: 10분 동안만 유효하다. 콜백 URL은 성공이든 실패든 곧바로 `replaceState`로 지운다(성공이나 검증된 오류는 돌아갈 주소로, 검증되지 않은 오류는 경로만 남긴다). 그래서 어떤 라우터나 로거도 콜백 URL을 보지 못한다.
- **갱신 토큰(refresh token)**: 브라우저 내장 암호화 API(webcrypto)의 AES-GCM 알고리즘으로 암호화하고, 암호화 키는 꺼낼 수 없는 상태로 저장한다(`extractable: false`). 평문은 IndexedDB에 한 번도 저장되지 않는다.
- **디버그 로그 마스킹**: `sync/debug-log.js`의 `mask()`가 토큰은 지문(djb2 8자리)으로만, 이메일은 `[email]`로만(ADR-077 §5), fileId는 끝 8자만, 페이로드는 크기만 남긴다. 로그는 메모리에만 둔다(최근 200개와 오류 20개. 운영 호스트에서는 콘솔에 출력하지 않는다).
- **연결 해제**: 「파일도 삭제」는 자격 증명(IndexedDB의 갱신 토큰, 켬 표지, 계정 키)을 네트워크 작업보다 먼저 지운다. 그래서 지우는 도중에 앱을 닫아도 「연결 해제됨」인데 자격 증명이 남는 일이 없다. 구글의 토큰 취소는 호출하지 않는다(ADR-081 §6). §4.3을 본다.
- **방문 기록의 주소와 위치**: 방문 기록에는 소속교회, 세례명, 위치를 짐작할 값을 싣지 않는다(`masked-address.js`의 `pageViewAddress`). 전례독서의 고른 값을 빼고([ADR-041](decisions/041-settings-structure-and-lectionary-preferences.md) §8), 가까운 교회 찾기의 교회 화면은 식별자 없이 `/churches`와 제목 「가까운 교회 찾기」로 싣는다([ADR-111](decisions/111-church-finder.md) §9). 교회 찾기에서 받은 위치는 그 모듈의 메모리에만 있고 저장소, 주소, 동기화, 방문 기록에 적지 않는다(ADR-111 §1). 휴대폰의 교회 화면은 제목 표시줄에 교회의 이름을 보이지만 문서 제목(Google 태그의 기록이 읽는다)은 「가까운 교회 찾기」 그대로다.
- **BFF 보안 강화**: `/oauth/token`은 POST만 받고(그 밖의 요청은 405), IP당 `limit_req` 60r/m에 `burst` 100, 본문 4k 상한을 둔다. 들어온 `Cookie`와 `Authorization`은 떼고 넘긴다(`common-bible-server/nginx/`의 예시).

브라우저 측면(심층 방어 헤더):

- **서버의 보안 헤더 6종(nginx 설정 조각)**: `X-Frame-Options: SAMEORIGIN`, `X-Content-Type-Options: nosniff`, `X-XSS-Protection: 0`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy: camera=(), microphone=(), geolocation=(self), payment=(), usb=(), accelerometer=(), gyroscope=(), clipboard-read=(), fullscreen=(), display-capture=(), interest-cohort=(), browsing-topics=()`, `Cross-Origin-Opener-Policy: same-origin`. 위치 기능만 이 사이트의 문서에 허용한다(`geolocation=(self)`, 설정 「해 질 때 저녁기도」, [ADR-074](decisions/074-evening-prayer-at-sunset.md) §6). 모든 응답(HTML5 라우팅 폴백 포함)에 똑같이 적용한다. 설정은 한 곳 `/etc/nginx/snippets/security-headers.conf`에 있다(저장소 예시: `common-bible-server/nginx/security-headers.example.conf`).
  - `X-XSS-Protection: 0`: 옛 브라우저의 필터 자체 결함 때문에 다른 사이트로 정보가 유출된 사례가 있어, OWASP와 MDN 모두 `0`으로 두거나 헤더를 없애기를 권장한다. CSP(`script-src`. 같은 출처와 Google 태그만 허용)가 같은 역할을 한다.
  - `Referrer-Policy: strict-origin-when-cross-origin`: 최신 브라우저의 기본값을 명시한다. 다른 사이트로 이동할 때는 도메인만 보내 URL 경로가 노출되지 않게 한다.
- **nginx `add_header` 상속 함정 우회**: `location` 수준에 `add_header`가 하나라도 있으면 서버 수준 헤더가 모두 사라진다. 알려진 함정이다. 파일별 `Cache-Control`이 있는 `location`에도 같은 설정 조각을 다시 `include`해 모든 응답에 같은 헤더를 적용한다.

보안 감사: PKCE와 갱신 토큰 감사 [`2026-05-07-pkce-refresh-token.md`](archive/audit/2026-05-07-pkce-refresh-token.md)는 Critical, High, Medium이 0건이다. 그다음 2차 통합 감사 [`2026-05-08-second-comprehensive.md`](archive/audit/2026-05-08-second-comprehensive.md)는 Critical 0건, High 4건, Medium 9건, Low와 Info 15건이다(처리 상태는 그 문서에 있다).

## 10. 알려진 한계와 의도적 비결정

- **iOS Safari 탭 7일 자동 데이터 삭제 (ITP)**: 홈 화면에 설치하지 않고 Safari 탭에서만 쓰면 7일 동안 쓰지 않을 때 저장된 데이터가 비워진다(Apple의 Intelligent Tracking Prevention 정책). 대응은 설치 안내 모달을 강화하는 것이다([ADR-008](decisions/008-pwa-install-guide.md)). 홈 화면에 추가된 PWA는 이 정책의 영향을 받지 않는다.
- **외부 권한 회수**: 사용자가 Google 계정 설정에서 권한을 끊으면 다음 조용한 갱신이 `invalid_grant`로 실패하고, 앱은 IndexedDB를 비운 뒤 NEEDS_CONSENT로 돌아간다. (OAuth 앱 검수를 2026-05-19에 통과해 갱신 토큰에 만료 기간이 없다.)
- **iOS의 Chrome, Firefox, Edge**: iOS의 모든 브라우저는 내부적으로 Safari 엔진(WebKit)을 쓴다. iOS 17 이상은 공유 메뉴의 「홈 화면에 추가」로 설치할 수 있어 그 안내를 보이고(`ios-other`), iOS 16 이하는 「Safari에서 열어」 안내로 끝난다(`ios-legacy`. [ADR-008](decisions/008-pwa-install-guide.md) 개정 2026-05-11). 다른 브라우저와 동기화 데이터 분리는 보장되지 않는다.
- **인앱브라우저**: 메신저나 SNS 앱 안의 브라우저에서는 설치할 수 없고 저장소도 기기의 브라우저와 분리된다. 알려진 앱(카카오톡, 라인, 네이버, 인스타그램, 페이스북)은 첫 화면을 그린 직후 기기의 브라우저로 옮기고, 그 밖의 웹뷰와 iOS 16 이하는 안내만 보인다([ADR-008](decisions/008-pwa-install-guide.md) §7). Safari와 UA가 같은 `SFSafariViewController`는 구별하지 못한다.
- **서버 의존의 최소화**: 서버의 프로그램이 필요한 기능은 ADR로 정한 것만 둔다(사용자 결정 2026-12-25, ADR-001 「서버 의존의 범위」). 지금 정한 것은 정한 시각의 전례독서 알림 하나다(ADR-109, 구현 대기). 서버가 모으는 사용자별 통계, 동기화를 깨우는 푸시, 서버 쪽 검색은 하지 않는다. 운영할 프로그램과 서버에 쌓이는 정보를 줄이려는 트레이드오프다.
- **성서 번역본 1종**: 성서 본문은 공동번역만 다룬다. 전례시편과 송가는 기도서의 번역으로 전례용 책(`lps`, `cant`)에 따로 싣는다. 번역 대조는 로드맵 밖이다.
- 미해결 이슈와 후속 백로그의 기준 문서는 [`known-issues.md`](known-issues.md)다.

## 11. 장기 로드맵과의 관계

Phase 1(성경 읽기 PWA)은 완성됐고, Phase 3(교회력)은 일부 구현됐다. 구현된 것은 엔진([ADR-037](decisions/037-eucharist-lectionary-data-and-engine.md)), 전례독서 화면 `/lectionary`, 캘린더 월간 표 `/calendar`([ADR-038](decisions/038-calendar-lectionary-ui.md))다. 남은 것은 [`topics/liturgical.md`](topics/liturgical.md)의 「남은 일」과 ADR-038에 있다. 각 단계는 **콘텐츠를 더하는 일에 가까운 확장**으로 설계되어 있다:

- **Phase 2 기도서**: 첫 기도서 본문(전례시편과 송가)은 `source/`가 아니라 `liturgical/psalter`와 `liturgical/canticles`의 마크다운, 그리고 별도 파서(`src/liturgical_psalter.py`. 계응 구조, 데이터 저장소 ADR-039)로 들어왔다. 두 책은 `division`이 `liturgical`이라 성서 목록의 구분 탭에 나오지 않고, 전례독서 화면이 읽는다. 남은 기도서 본문도 같은 길(별도 원료와 파서로 책 단위 JSON을 만든다)을 따를 수 있다.
- **Phase 3 교회력**: 날짜 계산(부활절 계산, 절기, 연중 주차)은 순수 함수지만, 그날이 어떤 전례일인지, 등급, 전례색, 독서, 본기도는 데이터 저장소의 표(`lectionary/`의 캘린더 묶음 다섯과 전례독서 묶음 다섯)를 읽어 정한다([ADR-036](decisions/036-liturgical-calendar-data-model.md)과 037). 라우트는 `/calendar`와 `/lectionary`다.
- **Phase 4 성무일과 자동 생성**: 교회력(Phase 3), 성경(Phase 1), 기도서(Phase 2)를 조합해 매일 페이지를 자동으로 만든다. `/lectionary/YYYY-MM-DD`가 이미 엔진, 성서, 기도서 본문(본기도와 전례시편)을 감사성찬례 하루치로 엮고 있어, 그 초기 형태다.

각 단계를 **독립적으로 추가할 수 있도록** 데이터 디렉터리, 라우트, 검색 인덱스를 책 단위로 나눠 둔 것이 핵심이다. 동기화 페이로드도 `settings`, `bookmarks`, `lastRead` 키별로 병합하므로 새 키를 더해도 안전하다.

---

## 부록 A. ADR 인덱스 (한 줄 요약)

| ADR                                                          | 결정                                                                                                                                                                                                                                                          |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [001](decisions/001-spa-architecture.md)                     | Vanilla JS SPA + Python 일회성 전처리. 번들러 없이 파일마다 배포하고, 배포 사본의 JS와 CSS는 주석과 공백만 뺀다                                                                                                                                                 |
| [002](decisions/002-sirach-prologue-handling.md)             | 시락 머리말은 별도 JSON으로 추출 _(common-bible-data로 이전, ADR-020)_                                                                                                                                                                                        |
| [003](decisions/003-physical-chapter-ordering.md)            | 원전의 물리적 장 순서를 따름 _(common-bible-data로 이전, ADR-020)_                                                                                                                                                                                            |
| [004](decisions/004-data-pipeline-test-strategy.md)          | Level 1-3 데이터 검증 전략                                                                                                                                                                                                                                    |
| [005](decisions/005-search-indexing-strategy.md)             | 검색 인덱스 구약/신약/외경 청크 분할                                                                                                                                                                                                                          |
| [006](decisions/006-poetry-source-format.md)                 | 운문 본문 segments 표현 _(common-bible-data로 이전, ADR-020)_                                                                                                                                                                                                 |
| [007](decisions/007-launch-screen-optimization.md)           | 런치 스크린과 iOS 시작 이미지 22종                                                                                                                                                                                                                            |
| [008](decisions/008-pwa-install-guide.md)                    | 플랫폼별 설치 안내 모달                                                                                                                                                                                                                                       |
| [009](decisions/009-history-api-routing.md)                  | History API SPA 라우팅                                                                                                                                                                                                                                        |
| [010](decisions/010-bookmark-feature.md)                     | 북마크 데이터 모델 + UI                                                                                                                                                                                                                                       |
| [011](decisions/011-bookmark-sync.md)                        | Google Drive 동기화 (Phase 2a-2j. PKCE 단일 경로, OAuth 검수 통과 2026-05-19)                                                                                                                                                                                                                             |
| [012](decisions/012-typescript-incremental-adoption.md)      | JSDoc + `tsc --noEmit` 점진 도입. `js/` 전체를 기본으로 검사하고(`checkJs`), 빼는 파일은 `// @ts-nocheck`로 밝히며, CI에서 필수 검사로 둔다                                                                                                                                                                |
| [013](decisions/013-client-js-unit-tests.md)                 | `node --test` + vm 하네스 유닛 테스트                                                                                                                                                                                                                         |
| [014](decisions/014-search-history.md)                       | 검색 이력(LRU, 로컬 전용)                                                                                                                                                                                                                                     |
| [015](decisions/015-storage-strategy.md)                     | 저장 장치를 용도별로 나눈다. localStorage, sessionStorage, IndexedDB, Cache API를 쓰고(앱은 쿠키를 쓰지 않는다. 구글 태그의 방문자 쿠키만 있다) 키에는 `bible-*` 접두어를 붙인다                                                                                                                                                                                                                        |
| [016](decisions/016-audio-cache-lru.md)                      | 오디오 캐시 LRU 제한                                                                                                                                                                                                                                          |
| [017](decisions/017-oauth-bff-proxy.md)                      | nginx BFF로 `client_secret` 격리                                                                                                                                                                                                                              |
| [018](decisions/018-app-modularization.md)                   | `js/app.js` 6,082줄을 283줄로 줄이고 9개 도메인 모듈로 분할                                                                                                                                                                                                               |
| [019](decisions/019-esm-module-system.md)                    | ESM 일괄 채택 (`<script type="module">`), 번들러 없음 유지                                                                                                                                                                                                    |
| [020](decisions/020-monorepo-split.md)                       | 모노레포 4분할(앱, 데이터, 오디오, 서버)                                                                                                                                                                                                                        |
| [021](decisions/021-pwa-versioning-content-hash.md)          | `SHELL_CACHE`는 `version.json`에서 만들고, DATA와 AUDIO는 콘텐츠 해시 매니페스트를 쓴다                                                                                                                                                                                            |
| [022](decisions/022-citations-and-annotations.md)            | 본문 인용(`<cite>`)과 주석(각주)의 표현, 토글 하나로 켜고 끄기                                                                                                                                                                                                    |
| [023](decisions/023-settings-toggle-switches.md)             | 설정 상위 4개 옵션을 OS별 네이티브 토글 스위치로                                                                                                                                                                                                                |
| [024](decisions/024-book-list-tabs-and-header-nav.md)        | 성서 목록 탭 통합과 읽기 헤더 내비게이션 재설계                                                                                                                                                                                                                     |
| [025](decisions/025-header-scroll-elevation.md)              | 읽기 헤더의 스크롤 그림자                                                                                                                                                                                                                                      |
| [026](decisions/026-notes.md)                               | 노트. 작은 화면은 탭 바의 넷째 탭, 드라이브 연결 필수, 드라이브에 노트마다 파일 하나와 목록 파일 하나, 북마크 동기화에 이어 맞춘다(구현 대기) |
| [027](decisions/027-source-dsl-and-parallel-passages.md)     | 원본 마크업 DSL의 위치 잡기와 단락 단위 `<parallel>` 요소 도입                                                                                                                                                                                             |
| [028](decisions/028-design-system.md)                        | 디자인 시스템. 토큰 단계(간격, 타이포, 반경, elevation, 컨트롤, 모션)와 HIG 정렬(기준 문서 `DESIGN.md`)                                                                                                                                                         |
| [029](decisions/029-mobile-tab-bar.md)                       | 적응형 내비게이션 Phase 1. 모바일 하단 탭 바(전체 화면 라우트 뷰, iOS 2026 Liquid Glass). 첫 결정의 4탭(홈, 검색, 북마크, 설정) 가운데 검색은 ADR-030에서 따로 떨어진 원형 단추가 되었고, 캘린더 탭은 ADR-038에서 더해졌다. §1, §2의 탭 구성은 ADR-090이 대체했다                                                                                                                                                   |
| [030](decisions/030-morphing-tab-bar.md)                     | 모핑 탭 바. 라벨 없는 아이콘과 분리된 검색 원형이 입력창으로 모핑한다(ADR-029 개정. 검색 모핑은 ADR-048이 대체했다). 옛 검색 시트를 제거했고, 스크롤 축소와 오디오 미니를 더했다(P3 완료). 「적용 확장」의 이어 읽기 알약은 ADR-090이 대체했다                                                                                                                                    |
| [031](decisions/031-tab-history-restore.md)                  | 탭 히스토리. 탭별로 마지막 라우트와 스크롤을 복원한다(성서는 읽던 화면, 검색은 마지막 검색. 홈 탭이 읽던 화면을 기억하던 §2는 ADR-090이 대체했다). `scrollRestoration:"manual"`과 `route()` 시퀀스 검사를 쓰고, 다시 그린 뒤의 포커스는 라우터가 맡는다(2026-10-17)                                                                                                                              |
| [032](decisions/032-component-view-layer.md)                 | 컴포넌트와 뷰 층 모듈화. `el()` 위에 의존성 없는 컴포넌트 층(`createOverlay` 컨트롤러 하나, 시트 팩토리, 비동기 `closeTransition`, `emptyState` 빌더)을 두고 오버레이 12곳과 빈 상태를 통일하며 점진적으로 교체 (구현 완료)                                                      |
| [033](decisions/033-search-options.md)                       | 검색 옵션. 책 선택기(필터 시트), 결과 안에서 다시 검색(AND), 진입할 때 최근 검색 목록(개별 삭제와 전체 삭제), URL에 인코딩하는 필터 상태, 노트 검색 범위 확장 대비 (구현 완료)                                                                                                         |
| [034](decisions/034-views-routing-second-split.md)           | 뷰, 라우팅, 북마크 2차 분할. 관심사별로 모듈을 나누고, 순환하지 않는 파사드는 명시적 `import`로 바꾸고, 순환하는 dispatch는 등록부(registry)로 의존을 역전한다 (ADR-018 후속. `views-routing.js` 2,389줄은 audio-player, data-fetch, tabbar, routing, overlay로 나뉘어 없어졌고, `bookmark.js`는 3,578줄에서 589줄이 되었다. PR5c의 registerView 역전만 보류)                                                                                                             |
| [035](decisions/035-bookmark-reading-view.md)                | 북마크 모아 읽기. 폴더 단위 연속 읽기 화면(`/read/<id>`, 홈 탭 분류), 폴더 행의 `읽기`(auto_stories) 단추로 진입, 인접한 연속 본문 병합, 중첩 폴더는 소제목. `renderChapter`의 절 루프를 `appendVerses`로 추출(전례독서 페이지의 기반 기술) (구현 완료 — 모바일, 2026-06-09)                     |
| [036](decisions/036-liturgical-calendar-data-model.md)       | 교회력(전례력) 데이터 모델. 본기도 평면 배열(자기 전례일 키), explode와 병합 규칙, 영어 값과 `_vocab`, 이동 축일과 월별 축일(sanctoral)을 구별하는 `kind`, 우선순위 8단계(2차), 전례색 4색, computus 기준, 맺음구 분리 (데이터 구현 완료 2026-07-27 · 앱 엔진 B1 2026-10-11)                                                                               |
| [037](decisions/037-eucharist-lectionary-data-and-engine.md) | 감사성찬례 전례독서 데이터와 엔진. `eucharist-readings.json` 전례일 키 스키마(refs=장 경계, verseSpec 재사용, 대안 세트 explode), 전례시편 별도 책 `lps`(계응 DSL, 숨김), 연중 주간 구간표, KASI 음력, `liturgical-engine.js`(computus, 후보 전례일 보존) **(A1-a 계산 계층 구현 2026-09-13 · A1-b 조회 계층 구현 2026-10-10 · B1 우선순위·지정 전례일·전례색·재일·옮김 계산 구현 2026-10-11 — 구현 완료)** |
| [038](decisions/038-calendar-lectionary-ui.md)               | 교회력 캘린더, 전례독서 뷰, 검색 이원화. 캘린더 탭(홈, 성서 다음, 월간과 목록), `/lectionary/YYYY-MM-DD`(고른 전례일의 본기도만. 대체안 탭, 송영 상수, 계응 시편, 세트와 트랙 전환), 상단 바의 달 제목으로 해와 달, 날을 고르는 패널, 검색 상단 탭(성서 본문/전례독서. ADR-044가 대체했다) **(구현 완료 2026-11-17)** |
| [040](decisions/040-bookmark-import-items.md)                | 북마크 가져오기의 항목 검사. 어긋난 항목만 빼고 들이고, 뺀 개수는 병합이나 덮어쓰기 전에 알린다. 기준은 앱이 써 온 모양(ADR-010)이고, 멈출 때의 안내는 스낵바다 **(구현 완료 2026-10-18)** |
| [041](decisions/041-settings-structure-and-lectionary-preferences.md) | 설정 화면 구조(섹션 넷)와 전례독서 개인 설정(대체 독서 표시, 세례명, 소속교회). 「시작」 섹션과 「시작 화면」, 「읽던 페이지에서 시작」(§1-§3)은 ADR-090이 대체했다 |
| [043](decisions/043-desktop-top-bar.md) | 데스크톱 헤더를 늘 보이는 한 줄 상단 바로 개편. 왼쪽에 목적지 탭, 가운데에 제목, 오른쪽에 검색창과 설정. 북마크와 설정은 본문 옆 패널 **(1단계 구현 2026-11-14. §1, §4, §5, §6은 ADR-097이 대체)** |
| [044](decisions/044-lectionary-search-single-box.md) | 전례독서 검색은 성서 검색과 같은 검색창에서 한다. 두 자료에 모두 결과가 있으면 결과 화면의 「성서 본문」과 「전례일」 알약으로 골라 보고, 전례일이 있는 구절은 Enter를 쳐도 결과 화면에서 고른다. 구절 표기의 첫 숫자는 장이고, 책에 없는 장이면 결과 화면에 알린다. 이름 검색(찾은 단계 안의 날짜 차례, 소속교회의 지역 축일, 연도를 붙인 이름)의 규칙도 정한다. 날짜와 기간은 검색창에서 읽지 않고 캘린더가 맡는다 **(구현 완료 2026-11-17)** |
| [045](decisions/045-offline-save.md) | 설정의 「오프라인 저장」 스위치 하나로 성서 본문, 성서 검색 자료, 교회력 자료를 기기에 저장한다. 아직 저장하지 않은 파일만 받고 끊기면 이어 받으며, 켜 둔 동안 고친 파일을 다시 받는다. 끄면 확인 창을 거쳐 지운다 **(구현 완료 2026-11-18)** |
| [046](decisions/046-psalter-search.md) | 기도서 번역인 전례시편과 송가를 「성시」로 묶어 검색한다. 책 선택 시트의 마지막 묶음이고, 결과는 「성서 본문, 성시, 전례일」 알약의 둘째로 성서와 따로 보인다. 송가 결과는 송가 이름과 절로 적고, `전례시편 23:1`도 구절로 읽는다 **(구현 완료 2026-11-18)** |
| [047](decisions/047-canticle-names.md) | 송가는 번호 대신 송가 이름으로 보인다. 상단 바, 송가 고르기 목록, 송가 목록 화면, 앞뒤 이동, 이어읽기, 북마크 이름이 「이사야 셋째 송가」이고, 「장」도 「편」도 붙이지 않는다. 이름은 `books.json`의 송가 항목에 있다 **(구현 완료 2026-11-19)** |
| [048](decisions/048-mobile-search-input-on-top.md) | 휴대폰의 검색 입력창은 검색 화면 위쪽에 둔다(ADR-030 §3의 하단 입력 모핑을 대체). 검색 원형은 검색 화면이 아닌 곳에서는 검색 화면으로 가기만 하고, 검색 화면에서는 입력창으로 포커스를 옮긴다. 키보드 내리기 단추는 없고, 검색어 지우기는 키보드를 내리고 깔때기로 포커스를 옮긴다. Esc는 키보드만 내린다 **(구현 완료 2026-11-20)** |
| [049](decisions/049-search-book-pills.md) | 고른 책은 검색창 아래의 알약으로 보인다(ADR-033의 검색창 안 칩을 대체). 결과 화면에서는 책 알약이 결과 묶음의 알약을 대신하고, 알약마다 결과 수를 적으며 누르면 그 책의 결과만 보인다. 두 권 이상이면 「전체」를 둔다 |
| [050](decisions/050-layout-tiers.md) | 화면 레이아웃은 「작은 화면」과 「큰 화면」 둘이고, 앱 화면의 폭이 700px 이상이고 높이가 600px 이상이면 큰 화면이다(ADR-029 §1을 대체). 기기 종류와 마우스는 보지 않으며, 화면 전체를 쓰는 iPad는 어느 방향이든 큰 화면이다. 각 레이아웃의 앞으로의 구성은 나중에 정하고, 화면 안의 구성 요소는 받은 칸의 크기로 정한다 |
| [051](decisions/051-dev-and-main-branches.md) | 작업은 `dev` 브랜치에 모으고 `main`은 운영에 낸 코드만 담는다. 운영에 낼 때 dev에서 main으로 PR을 열어 검사를 통과시키고 main을 그 커밋으로 앞당긴다(머지 커밋과 squash를 쓰지 않는다). `deploy.sh`는 dev 배포에 dev의 커밋만, 운영 배포에 main과 같은 커밋만 받는다(§3의 2와 5, §4의 `promote-ci`는 ADR-072이 대체) |
| [052](decisions/052-build-ids-and-prereleases.md) | 배포한 빌드의 `version.json` 사본에 앱 커밋(배포하는 앱 파일을 마지막으로 바꾼 커밋)과 데이터 커밋을 적는다. dev.anglican.kr의 설정에만 "2.2.4-9985216 · 데이터 1de377e"로 보인다. 정식 태그가 아직 없는 버전을 dev에 올리면 앱 커밋이 바뀔 때마다 `X.Y.Z-<앱 커밋>` pre-release를 만들고, 정식 태그는 운영에 낼 때 만든다(식별자와 태그의 모양은 ADR-070이, 폴더 이름과 §4는 ADR-072이 대체) |
| [053](decisions/053-poetry-line-wrap.md) | 운문의 행은 띄어쓰기 자리에서 줄을 바꾸고(한 줄보다 긴 낱말만 낱말 안에서 끊는다), 넘어간 줄의 들여쓰기는 ADR-054가 대체했다. 따옴표와 선창 끝의 ◯는 옆 글자와 같은 줄에 둔다. 산문은 글자 단위 그대로다. 장 화면, 전례독서(영광송 포함), 북마크 모아 읽기, 인용 시트에 같다 |
| [054](decisions/054-poetry-first-line-indent.md) | 운문의 행은 모두 첫 줄을 반 글자 들여 쓰고, 화면 끝에서 넘어간 줄은 들여 쓰지 않는다(ADR-053 §1을 대체). 절 번호와 ¶ 표시는 절 번호 자리의 왼쪽 끝 그대로다 |
| [055](decisions/055-rem-widths.md) | 글자를 담는 칸(본문 칸, 헤더, 시트, 막대, 옆 패널, 대화상자)의 폭은 rem으로 적어 글자 크기 설정을 따른다(ADR-050 §4를 대체). 본문 칸은 40rem이라 넓은 화면에서 한 줄은 어느 글자 크기에서나 한글 40자다. 화면 폭의 상한을 함께 적고, 본문 칸은 좌우 안전 영역(가로로 든 아이폰의 다이내믹 아일랜드 쪽)도 넘지 않는다. 레이아웃 결정 조건, 테두리, 누르는 자리, 아이콘과 스위치, 여백은 px다. 본문 칸의 폭은 실제 기기에서 써 본 뒤 확정한다 |
| [056](decisions/056-daily-office-engine.md) | 성무일과는 날짜에서 기도서 표의 줄을 찾는다. 그날의 줄은 지키는 주요축일, 이름 있는 날, 날짜, 절기와 주와 요일의 차례로 찾고, 전일과 전야는 그 전날 저녁기도의 줄이다. 하루의 독서 셋은 아침에 구약, 저녁에 서신과 복음을 싣는다(구현 완료 2026-11-29, `js/app/office-engine.js`) |
| [057](decisions/057-daily-office-readings-screen.md) | 성무일과 독서는 감사성찬례 독서와 따로 된 화면(`/office/YYYY-MM-DD`)에 아침기도(시편과 구약)와 저녁기도(시편과 서신과 복음) 두 구역을 싣는다. 들어가는 길은 캘린더 목록의 줄이다(§1, §2는 ADR-060이 대체. §3의 머리와 본기도는 탭에 구현 완료 2026-11-29, §3의 예식문 링크는 ADR-059가 대체) |
| [058](decisions/058-calendar-list-only.md) | 캘린더 목록의 줄마다 그날의 감사성찬례와 성무일과의 장절을 적고 각각 그 독서 화면으로 간다. 작은 화면의 캘린더는 목록 하나이고 월간 달력은 상단 바에서 내려온다. 큰 화면은 월간과 목록을 그대로 두고 월간 칸을 누르면 목록의 그날 줄로 간다(ADR-038 §1, §2, §3, §3-1의 일부를 대체. 구현 중. §2는 ADR-060이 대체) |
| [059](decisions/059-daily-office-rite.md) | 아침기도와 저녁기도의 예식문은 따로 된 화면 없이 전례독서 화면의 두 탭에 보인다. 설정의 「아침기도와 저녁기도」가 탭을 여는 형식(「독서만」, 「예식문 전체」)을 정하고 기본은 독서만이다. 예식문은 주소에 `rite=1`이 있어 링크가 형식을 전한다. 그날의 시편, 독서, 송가, 본기도를 기도서의 차례에 넣고, 전일과 전야의 줄을 쓰는 저녁에만 다음 날 축일의 본기도를 쓴다 |
| [060](decisions/060-lectionary-tabs-week-list.md) | 전례독서 화면의 상단 바 둘째 줄에 감사성찬례, 아침기도, 저녁기도 탭을 두고 주소에 탭이 없으면 감사성찬례다(처음 여는 탭은 ADR-066이 대체). 캘린더 목록은 주일마다 주간 라벨을 두고 날마다 링크 하나인 줄에 전례색 막대와 세 독서의 장절을 적는다(ADR-057 §1, §2와 ADR-058 §2를 대체. 구현 완료 2026-11-29) |
| [061](decisions/061-separate-app-and-data-deploys.md) | 데이터를 앱 빌드와 따로 서버의 데이터 폴더(`/var/www/data-<커밋>`)에 올리고 링크 `data-dev`와 `data-prod`로 두 사이트의 데이터를 정한다. 데이터는 `data-version.json`의 형식 번호를, 앱은 `version.json`의 `data_formats`를 밝히고, 배포 스크립트가 둘이 맞을 때만 올린다. 데이터는 CI가 dev에 올리고 사람이 `deploy-data.sh promote`로 운영에 낸다(ADR-052 §5를 대체. 운영 배포는 ADR-072 §6이 대체) |
| [062](decisions/062-small-top-bar-title-start.md) | 작은 화면의 상단 바는 제목을 왼쪽에, 단추를 오른쪽에 둔다. 캘린더와 전례독서는 ‹ › 「오늘」 월간 달력 단추가 오른쪽이고, 내려온 달력의 머리는 상단 바에 들어간다. 날짜는 「2027년 1월 2일」, 「오늘」은 날짜를 넣은 달력 아이콘이다. 장 고르기는 상단 바 아래로 내려오는 패널이다(ADR-038 §2, ADR-058 §3의 일부를 대체) |
| [063](decisions/063-build-ids-everywhere-and-data-version.md) | 설정 맨 아래의 버전 줄은 dev와 운영 모두 「공동번역성서 2.2.11-f3da15e」와 그 아래의 「데이터 2026.11.29-c03e052」다. 데이터 버전은 데이터 커밋의 한국 시간 날짜다. `data-version.json`은 네트워크에서 먼저 받고, 데이터만 낸 업데이트는 알리지 않는다. 앱은 시작할 때 데이터 형식을 확인해 읽지 못하면 새 앱으로 바꾼다(ADR-052 §3을 대체. 버전 줄의 해시는 ADR-070이 대체) |
| [070](decisions/070-build-numbers.md) | 빌드를 해시 대신 번호로 적는다. 앱은 `X.Y.Z.N`(`2.3.12.3`)이고 N은 그 버전이 된 커밋부터 센 앱 커밋의 수다. pre-release 태그도 `X.Y.Z.N`이고 정식 태그는 `X.Y.Z` 그대로다. 데이터는 날짜와 그날 데이터 저장소 main의 몇 번째 커밋인지(`2026.12.05.1`)다. 설정의 버전 줄, 업데이트 알림, 화면 진단 정보가 번호를 보이고 해시는 두 버전 파일에만 남는다(ADR-052 §1, §4와 ADR-063 §1, §2의 해시를 대체. 구현 완료 2026-12-05. §2의 `prerelease.sh`와 §5의 폴더 이름과 Release 순서는 ADR-072이 대체) |
| [064](decisions/064-release-deploys-prod.md) | 정식 Release(`X.Y.Z`)를 만들면 CI `deploy-prod.yml`이 그 태그의 dev 빌드를 운영에 배포한다. 하는 일은 `deploy.sh promote`와 같다. 운영용 키는 seoul의 수신 스크립트 하나만 실행하고, 그 스크립트가 GitHub에서 main과 태그를 직접 읽어 main과 정식 태그가 가리키고 dev에 올라가 있는 빌드만 받는다. 데이터 promote와 되돌리기는 사람이 한다(ADR-052 §4의 「운영 배포는 사람이 한다」를 대체. §1, §2, §4는 ADR-072이 대체) |
| [065](decisions/065-keep-screen-awake.md) | 설정 「모양」의 마지막 행 「화면 꺼짐 방지」는 눈금 일곱(끔, 5분, 10분, 15분, 30분, 1시간, 2시간)에만 멈추는 슬라이더다. 기본은 끔이다. 마지막으로 사용한 뒤 고른 시간 동안 브라우저의 화면 켜 두기(Screen Wake Lock)를 요청하고, 시간이 지나면 푼다. 기기마다 따로이고 동기화하지 않는다. 기능이 없는 브라우저에서는 행을 숨기고 동영상 우회는 쓰지 않는다. 눈금마다 진동한다(Android만) |
| [066](decisions/066-lectionary-tab-by-time.md) | 캘린더 목록의 줄과 캘린더의 「오늘」로 연 전례독서 화면은 기기의 시각으로 탭을 고른다(0시부터 아침기도, 10시부터 감사성찬례, 17시부터 저녁기도). 고른 뒤 주소를 그 탭의 주소로 고쳐 쓰고, 열어 둔 화면은 바꾸지 않는다. 탭을 적지 않은 주소(받은 링크, 북마크, 검색 결과)와 화면 안의 이동은 그대로다 |
| [067](decisions/067-auto-update.md) | 새 버전을 받아 두었으면 앱 화면이 가려질 때 알리지 않고 바꾸고, 보던 화면과 탭마다의 화면, 스크롤 위치를 되살린다. 오디오, 열린 창, 고른 절이 있거나 같은 앱의 다른 탭이 보이면 미룬다. 설정 「시스템」의 「자동 업데이트」(기본 켬. 기기마다 두던 것은 ADR-112가 대체)를 끄면 전처럼 알린다. 「업데이트 지금 확인」 줄은 늘 보이고 켠 채 직접 찾은 새 버전은 알린다(구현 완료 2026-12-03) |
| [068](decisions/068-compline-tab.md) | 밤기도는 전례독서 화면의 넷째 탭이고(`?office=compline`) 설정 「전례/예식문 보기」를 켰을 때만 보인다(2026-12-16 전에는 설정 「성무일과」의 「예식문 전체」). 그 설정이면 캘린더에서 연 전례독서와 홈의 기도 단추는 21시부터 밤기도다. 고르는 자리 넷(시편, 성서소구, 본기도 두 묶음)은 칩과 번호 단추로 하나를 골라 싣고, 번호 단추는 안내 아래 줄에 있고 안내와 같은 붉은색이다. 탭 줄이 화면보다 넓으면 옆으로 밀리고 고른 탭이 밑줄과 함께 드러난다. 캘린더 목록에는 적지 않는다 |
| [069](decisions/069-reading-progress.md) | 장 화면에서 그 장의 절 요소마다 보인 시간이 저마다 10초를 넘었거나 그 장의 오디오를 끝까지 들으면 읽은 장으로 세고, 73권의 장마다 읽은 횟수를 기기별로 동기화한다. 책의 완독 횟수는 그 책에서 가장 적게 읽은 장의 횟수, 통독 횟수는 73권에서 가장 적게 읽은 장의 횟수이고, 통독 횟수가 오르면 축하 대화상자를 한 번 띄운다. 성서 목록의 책은 책마다의 읽던 위치(이번 회차에 읽지 않은 가장 앞의 장과 그 장의 멈춘 절, `?at=`)로 간다(ADR-024 §1의 「읽던 책만은 읽던 장으로」를 대체). 북마크 목록 끝의 고칠 수 없는 「읽던 위치」 폴더가 읽기 시작한 책을 성서 차례로 보인다(구현 완료 2026-12-04) |
| [071](decisions/071-midday-tab.md) | 낮기도는 전례독서 화면의 탭이고(`?office=midday`) 아침기도와 저녁기도 사이에 둔다. 밤기도와 같이 설정 「전례/예식문 보기」를 켰을 때만 보이고, 그 설정이면 캘린더에서 연 전례독서와 홈의 기도 단추는 11시부터 13시 59분까지 낮기도다. 시편과 성서소구는 칩, 본기도는 번호 단추 「1 2 3 오늘」로 고르고 「오늘」은 그날의 본기도다(ADR-068 §5의 낮기도를 대체. 구현 완료 2026-12-06) |
| [072](decisions/072-merge-starts-deploy.md) | 머지가 배포를 시작한다. 빌드를 바꾸는 PR을 dev에 머지하면 CI가 dev.anglican.kr에, main을 앞당기면 저장소 관리자의 승인을 받은 뒤 운영에 배포한다. 빌드 폴더의 이름은 빌드를 마지막으로 바꾼 커밋(빌드 커밋)이다. 태그와 Release는 배포한 뒤 워크플로가 만든다. 운영 수신 스크립트는 폴더의 커밋이 main이거나 main의 조상인지 GitHub에서 읽는다. 데이터의 운영 배포와 되돌리기는 실행 단추 워크플로다. 키는 환경 다섯에 나누고, 서버 저장소는 고정한 커밋만 받는다(ADR-051 §3의 2와 5와 §4의 `promote-ci`, ADR-052 §2의 폴더 이름과 §4, ADR-064 §1, §2, §4, ADR-061 §5의 4, ADR-070 §2의 `prerelease.sh`와 §5의 폴더 이름과 Release 순서를 대체. 구현 완료 2026-12-06) |
| [073](decisions/073-continuous-audio.md) | 오디오는 장이 끝나면 다음 장을 이어 재생하고(설정 「연속 재생」, 기본값 켬), 화면도 그 장으로 따라간다(뒤로 가기 기록과 방문 통계에는 남기지 않고, 사용자가 하던 일이 있으면 미룬다). 타이머(30분-2시간)는 시간이 되면 듣던 장을 끝까지 듣고 멈춘다(다음 장이 있으면 넣고 재생하지 않는다). 오디오 바에는 재생, 장 이름, 시간, 진행선만 두고 바를 누르면 플레이어 시트가 올라온다. 재생 모듈이 플레이어 하나를 쓰고, 소리 크기는 바꾸지 않는다. 장 화면을 떠나면 멈춘다(ADR-030 §5의 바 안의 내용을 대체. 구현 완료 2026-12-10. 2단계의 아이폰 확인은 known-issues §125) |
| [074](decisions/074-evening-prayer-at-sunset.md) | 캘린더에서 연 전례독서와 홈의 기도 단추는 자정부터 5시 전까지 밤기도(설정 「전례/예식문 보기」를 켰을 때), 5시부터 아침기도, 해 질 때부터 저녁기도다. 해 지는 시각은 설정 「해 질 때 저녁기도」를 켜고 허용한 기기의 위치로 기기 안에서 계산하고, 켜지 않았으면 17시다. 운영자는 위치를 수집하지 않는다(Drive로 동기화하지 않던 것은 ADR-112가 대체). 부활밤이 있는 성 토요일은 해 질 때부터 자정까지 감사성찬례 탭에서 그 저녁 전례를 먼저 연다(12월 24일의 성탄 밤은 ADR-083이 대체). 서버의 `Permissions-Policy`가 이 사이트의 위치 기능을 허용하게 바꾼 뒤 앱을 낸다(ADR-066 §1, ADR-068 §2, ADR-071 §2의 시각표와 ADR-059 §6의 시각을 대체하고, ADR-038 「검토한 대안 — 저녁 전례」 C를 채택. 구현 완료 2026-12-11) |
| [075](decisions/075-update-notes-dialog.md) | 업데이트 알림은 화면 가운데의 모달이고, 새 버전의 GitHub 릴리스 노트(GitHub API에서 그때 받아 마크다운의 일부만 글자로 그린다)와 단추 「나중에」, 「업데이트」를 보인다. 뜨는 때는 전의 토스트와 같고 업데이트한 뒤에는 띄우지 않는다. 새 버전은 앱 화면이 다시 보이면 바로, 화면을 보는 동안 10분마다 찾는다 |
| [076](decisions/076-e2e-in-ci.md) | 제목 표시줄, 탭 바, 달력의 e2e 넷을 dev로 가는 PR마다 CI에서 실행한다(앱 파일, 데이터 포인터, e2e가 바뀐 PR, 이 저장소의 브랜치에서 연 PR만). 데이터 서브모듈은 읽기 전용 데이터 키로 받고 그 단계에서 키를 지운다. 처음에는 필수 검사가 아니고, 2주쯤 지켜본 뒤 필수로 바꿀지 정한다(구현 완료 2026-12-12) |
| [077](decisions/077-debug-switch-and-diagnostics.md) | 설정 「시스템」의 맨 끝에 스위치 「디버그 모드」를 두고(운영 기본 끔, dev 기본 켬, 기기마다 따로), 켜면 「진단 정보」의 「보내기」와 「재생 기록」의 「지우기」가 보인다. 재생 기록과 화면 진단 기록은 켠 동안에만 남긴다. 「보내기」는 확인 창에서 보내는 것, 목적, 받는 곳, 보관 기간을 알리고 동의를 받은 뒤, 재생, 동기화, 화면 진단 기록을 한 파일로 묶어 기기의 공유 창으로 넘긴다. 사용자가 help@anglican.kr로 보내고, 운영자 서버는 받지 않는다. 진단 정보에는 계정, 토큰, 북마크와 노트의 글, 세례명, 소속교회, 위치를 담지 않는다. 받은 메일은 문제를 고치면 바로 지운다 |
| [078](decisions/078-verse-reading-progress.md) | 읽은 것을 절 단위(장 데이터의 `verses` 원소)로 세어, 1초마다 흐른 시간 × 33음절을 보이는 줄에 위에서부터 나눠 준다. 장의 횟수, 멈춘 곳, 축하한 횟수는 그대로 두고 일부만 읽은 절의 구간을 기기마다 더한다. 전례독서의 모든 탭과 전례시편 화면에서 읽은 성서 본문도 센다(성시와 전례시편은 대조표로 시편의 절로). 읽은 때의 기록은 기기에서는 IndexedDB에, 드라이브에서는 기기마다 자기 파일에 두고, 세부는 드라이브 동기화 재설계가 정한다. 세 단계로 나눠 구현한다(ADR-069 §1의 화면으로 읽기, §2의 읽은 때와 걸린 시간, §6의 동기화를 대체한다. 1단계와 2단계 구현 완료, 3단계 구현 대기) |
| [079](decisions/079-sync-timing.md) | 읽는 동안의 동기화는 앱을 열 때, 장이나 머리말 화면에서 다른 화면으로 옮길 때, 장 화면을 맨 아래까지 스크롤했을 때, 앱으로 돌아올 때, 장을 셀 때(화면으로 다 읽었거나 오디오로 끝까지 들었을 때)만 한다. 읽던 위치는 읽기를 멈추고 10초 뒤에 1분에 한 번까지 동기화하고, 멈춘 곳은 저장할 때 동기화하지 않으며, 북마크와 설정은 고친 뒤 바로 동기화한다. 앱이 보이는 동안에는 PC는 10초쯤마다, 그 밖의 기기는 30초쯤마다 받기만 하고, 입력이 없던 기기(PC 20초, 그 밖의 기기 60초)를 다시 만지거나 앱으로 돌아오면 바로 받는다. 다른 기기의 변경을 불러왔다는 알림은 띄우지 않고, 설정의 설명에 실시간 동기화가 아니라고 적는다(드라이브 동기화 재설계의 0단계. ADR-011의 「동기화 트리거」와 「충돌 해결 스낵바」를 대체한다) |
| [080](decisions/080-account-scoped-data.md) | 기기의 데이터를 구글 계정마다 나눠, 다른 계정의 것은 기기의 보관함에 숨긴다. 1단계를 구현하며 ADR-082가 대체했다(2026-12-14, 구현하지 않음) |
| [081](decisions/081-per-device-sync-files.md) | 드라이브 동기화 파일을 기기마다 기능별로 두고 파일마다 쓰는 기기는 하나다(전체 파일과 변경분 파일, 운영이 아닌 주소는 `dev-`). 동기화할 때마다 파일 목록의 체크섬으로 바뀐 파일만 받고, 병합은 차례와 상관없이 같은 결과를 내며, 이 기기에서 고친 것이 있을 때만 올린다. 새 버전은 `sync.json`을 읽기만 하고 옮겨 담는다. 「파일도 삭제」는 삭제 요청 표시를 남기고, 90일 넘게 동기화하지 않은 기기의 파일은 다른 기기가 옮겨 담은 뒤 지운다(재설계의 2-5단계. 2단계는 2026-12-15 구현, 3-5단계는 구현 대기. ADR-011의 파일 형식, 같은 수정 시각, 기준 목록, Phase 2i를 대체한다) |
| [082](decisions/082-merge-into-signed-in-account.md) | 이 기기의 데이터는 계정마다 나누지 않고 로그인한 구글 계정에 합친다(지금 운영과 같다). 기기는 마지막으로 동기화한 계정(`sub`의 해시)을 기억하고, 계정이 바뀌면 앞 계정의 파일에 대해 적어 둔 것을 쓰지 않는다. 동기화는 토큰의 계정을 판단한 뒤에만 드라이브에 요청하고, 같은 기기의 두 탭은 동시에 동기화하지 않는다(재설계의 1단계, 2026-12-14 구현. 탭 사이의 잠금은 2단계, 2026-12-15) |
| [083](decisions/083-christmas-midnight-eucharist.md) | 성탄 밤 감사성찬례는 성탄일 0시부터 드린다. 12월 24일 저녁의 전례로 두지 않고 12월 25일에 성탄 밤, 새벽, 낮이 함께 있으며, 처음 여는 독서와 색은 성탄 낮이다. 캘린더에서 연 전례독서는 12월 25일 0시부터 5시 전까지 성탄 밤을, 7시부터 10시 전까지 성탄 새벽을 연다. 두 목록은 밤, 새벽, 낮의 차례이고, 그날의 이름은 「성탄대축일」이다(캘린더의 칸과 목록 줄 제목, 전례독서 화면의 다섯 탭의 제목). 감사성찬례 탭은 전례색 줄 아래의 「밤 · 새벽 · 낮」 한 줄로 고른다. 예식문의 오늘의 본기도는 아침기도가 성탄 새벽, 낮기도와 저녁기도가 성탄 낮이다. ADR-074 §5의 12월 24일과 §1의 12월 25일 7-10시를 대체한다 |
| [084](decisions/084-today-button.md) | 전례독서 화면이 보이는 날이 오늘이면 어느 탭이든 상단 바의 「오늘」을 숨기고 그 왼쪽의 단추를 오른쪽으로 붙이며, 나타나고 사라질 때 단추가 옮겨 간다(캘린더의 「오늘」은 그대로). 전례독서 화면의 「오늘」도 캘린더처럼 시각으로 탭을 고른다. 「오늘」을 누른 때의 시간대(시각표의 한 칸)가 오늘 그 시간대의 탭을 읽던 때와 같으면 그 화면을 읽던 자리로 연다. 기억은 앱을 쓰는 동안만이다. ADR-038 §3의 「오늘은 늘 맨 위부터」와 ADR-066 §2의 「전례독서 화면 안의 「오늘」은 보던 탭」을 대체한다 |
| [085](decisions/085-small-bar-steps-by-title.md) | 작은 화면의 캘린더와 전례독서 상단 바는 달이나 날짜 바로 오른쪽에 ‹ ›를, 오른쪽 끝에 「오늘」과 월간 달력 단추를 둔다. 글자 칸은 고른 표기에서 가장 긴 글의 폭이라 날이나 달을 옮겨도 ‹ ›가 움직이지 않는다. 달력을 내린 동안 달력의 ‹ ›도 달력 머리의 제목 오른쪽이다. ADR-062 §2의 ‹ › 자리를 대체한다 |
| [086](decisions/086-eucharist-rite.md) | 감사성찬례 탭의 예식문은 설정 「전례/예식문 보기」(성무일과와 함께, 처음 값 켬)와 주소의 `rite=1`로 보고, 제목 줄의 「예식문」 스위치가 그날 그 탭만 바꾼다. 1형식과 2형식, 양식은 칩으로 고르고 처음 값은 기도서의 절기 규칙을 따른다. 그날의 본기도와 독서를 제자리에 넣는다. 1형식에 인쇄된 기본 글은 늘 보이고, 그날의 특정문은 글이 인쇄되지 않은 자리(복음환호송, 감사서문 특송)만 채운다. 절기와 축일의 다른 글은 안내의 「절기에 맞는 다른 …」을 눌러 여는 시트에서 본다. 특별절기 예식(주의 봉헌, 재의 수요일, 성지주일, 성 목요일, 성 금요일, 부활밤)은 인쇄된 안내대로 잇는다. ADR-059 §1의 감사성찬례 탭의 `rite`와 §2의 감사성찬례 탭 ⓘ를 대체한다(구현 완료 2026-12-16, `js/app/eucharist-rite.js`) |
| [087](decisions/087-status-bar-blur-reload.md) | 홈 화면 앱이 페이지를 상태 표시줄 밑까지 그리는 방식(위쪽 안전 영역이 0보다 크고 창이 화면 높이)으로 열려 iOS가 상태 표시줄 자리를 흐리게 하면, dev에서만 앱을 연 한 번에 한해 페이지를 다시 불러와 방식이 바뀌는지 시험한다. 쓰던 것이 있으면 기다리고 보던 화면은 되살린다(시험 중, `js/app/bars.js`의 `watchStatusBarMode`) |
| [088](decisions/088-seasonal-visual-system.md) | 화면의 바탕은 그 절기의 옅은 색 한 가지이고, 히어로가 있는 홈만 위에서 그 색이 더 짙다. 설정의 스위치로 끄면 모든 화면이 종이 색이다. 루브릭 색(적갈색)은 읽는 글의 표지와 지시문에만 쓰고, 고른 탭과 단추는 본문 색으로 그린다. 테마색 네 가지와 설정 「색상」을 없앤다. 다크 테마의 바탕은 차콜이다. 시작 화면은 홈의 맨 위 색으로 시작한다. ADR-028 §6과 ADR-007 §1, §2의 색을 대체한다(구현 대기) |
| [089](decisions/089-next-version-branch.md) | (3.0을 배포한 뒤의 브랜치와 배포는 ADR-114가 대체) 다음 버전의 작업은 `release/3.0`에 모으고 dev는 운영 중인 버전을 유지보수한다. GitHub 이슈와 관련한 작업은 `release/3.0`에서 시작해 그 브랜치로 PR을 연다. dev의 수정은 머지 커밋으로 `release/3.0`에 합치고, 3.0을 배포할 때 dev를 `release/3.0`의 커밋으로 앞당긴다. dev.anglican.kr에는 실행 단추로 dev나 `release/3.0`을 골라 배포한다. ADR-051 §1과 §2의 작업을 모으는 브랜치를 대체한다 |
| [090](decisions/090-home-tab-and-navigation.md) | 앱을 새로 열면 홈(`/`)이다. 홈은 인사말, 히어로(날짜, 전례일, 전례독서 화면과 같은 시각표로 바뀌는 기도의 단추), 읽던 위치, 최근 북마크를 보인다. 휴대폰의 탭은 홈, 성서, 캘린더(북마크 탭은 #997까지)와 검색 원형이고, 성서 탭이 마지막으로 본 성서 화면을 기억한다. 설정 탭, 「시작 화면」, 「읽던 페이지에서 시작」, 이어 읽기 알약과 배너를 없애고 없앤 설정의 값은 지우지 않는다. 홈 화면 아이콘 아래의 이름은 「비아 메디아」다. ADR-029 §1과 §2, ADR-031 §2, ADR-024 §1의 「/」와 §4, ADR-041 §1의 「시작」 섹션과 §2, §3, ADR-030 「적용 확장」의 이어 읽기 알약을 대체한다(구현 완료 2026-12-23) |
| [091](decisions/091-search-screen.md) | 검색 창 안의 깔때기와 ▾ 단추를 없애고, 검색 창 아래 패널에 「책 선택」 줄, 최근 검색, 「검색 방법」 줄을 둔다. 책, 장, 절, 전례일, 날짜로 읽히는 검색어는 치는 동안 「바로 가기」 줄(다섯 줄까지)로 보이고, 날짜는 그 줄에서만 읽는다. 결과의 묶음과 고른 책은 밑줄 탭, 쪽 넘기기는 쪽 번호다. 「/」와 「?」 단축키를 둔다. ADR-033 「깔때기는 늘 보인다」, ADR-044 §1과 ADR-046 §3과 ADR-049 §2, §4, §5의 알약을 대체한다 |
| [092](decisions/092-profile-menu-and-settings-list.md) | 프로필 단추는 휴대폰에서 홈의 인사말 줄 끝, 큰 화면에서 상단 바의 오른쪽 끝에 있고 연결하지 않아도 보인다. 메뉴는 「Google 계정 연결」이나 계정 줄, 「앱 설치」, 「독서 여정」, 「전례독서 알림」, 「설정」, 저작권과 버전 줄이다. 휴대폰의 「설정」은 설정 화면을 열고 그 화면의 ‹ 단추가 프로필 메뉴를 연 홈으로 돌아가며, 큰 화면은 설정 팝오버를 연다. 설정 화면은 묶음마다 카드이고 맨 아래의 버전 줄을 없앤다. 설정 「외경을 구약에 포함」의 처음 값은 켬이다. ADR-041 §1의 가로선과 저작권 줄을 대체하고 ADR-063 §1, ADR-070 §4의 자리를 고친다(구현 완료 2026-12-23, #939의 1부) |
| [093](decisions/093-continuous-month-table-and-sunday-rite.md) | 큰 화면의 월간 표는 한 주가 한 줄인 표를 위아래로 이어 스크롤하고 주의 경계에 맞춘다. 제목의 달은 화면에 가장 많이 보이는 달이다. 칸에는 날짜와 전례색, 이름, 다른 성인 한 줄, 감사성찬례의 장절을 적고, 누르면 그날의 전례독서로 간다. 마우스와 키보드 초점에서는 목록의 그 줄을 미리 보인다. 큰 화면의 목록은 세 독서를 나란히 적고, 날짜 고르기의 머리는 해와 달의 두 단추다. 주일과 성탄대축일의 감사성찬례는 설정과 상관없이 예식문으로 연다. ADR-038 §2, ADR-058 §1, ADR-060 §2의 월간 칸을 대체하고 ADR-062 §3, ADR-085 §3, ADR-086 §1, §2를 고친다. 제목 줄의 세 단추(§7)는 #1009와 함께(구현 중 2026-12-23, #1013) |
| [094](decisions/094-profile-name-photo-and-sync.md) | OAuth 범위에 `profile`을 더한다(재촉하지 않고, 「이름과 사진 가져오기」가 동의 화면을 연다). 계정의 사진은 한 번 받아 사용자 자료 DB에 두고 로그아웃하면 지운다. 앱 안의 이름과 사진은 동기화 문서의 `profile`이고 기기마다의 `profile-<기기>.json`으로 동기화하며, 항목마다 나중에 바꾼 쪽이 남는다. 프로필 편집은 휴대폰의 `/profile`과 큰 화면의 팝오버다. 「연결 해제」를 「로그아웃」이라 부른다. 인사말은 세례명, 앱 안의 이름, 「Via Media」의 차례다. ADR-081 §1, §6, ADR-090 §5, ADR-092 §1, §2를 고친다(구현 완료 2026-12-23, #939의 2부) |
| [095](decisions/095-confirm-dialogs.md) | 확인 창(로그아웃, 북마크의 삭제 확인과 알림, 이미 저장된 북마크, 북마크 가져오기, 업데이트, 진단 정보 보내기)은 가운데의 한 모양이다. 폭 326px(기본 글자 크기), 모서리 20px. 단추는 세로로 쌓고 주된 동작(채움)이 위, 되돌릴 수 없는 삭제는 위험 색 테두리, 「취소」는 맨 아래 글자만이다. 처음 포커스는 그대로이고 Tab은 보이는 차례를 따른다. 입력 칸이 있는 북마크 저장 창과 새 폴더 창도 같은 단추를 쓰고 폭은 제 것이다. ADR-075 §1과 ADR-077 §4의 단추 배치를 대체한다(구현 완료 2026-12-23, #1027, #1039) |
| [096](decisions/096-bookmark-ribbon-and-list.md) | 장 화면의 리본이 그 장을 저장 창 없이 저장하고(보던 절을 함께), 해제는 바로 지우고 글만 있는 알림을 보인다. 북마크 목록은 성서 탭의 목록 단추가 여는 시트이고 북마크 탭은 없다. 절 선택 바는 고른 절 가까이에 뜬다. 큰 화면의 목록(1180px 이상의 패널, 그 아래의 팝오버)은 ADR-097 §7이 구현했다 |
| [097](decisions/097-large-top-bar-title-row-side-panel.md) | 큰 화면의 상단 바는 왼쪽 탭, 가운데 검색 창, 오른쪽 끝 프로필 단추이고, 장의 이름과 날짜와 그 화면의 단추는 그 아래의 제목 줄(창 전체 폭, 왼쪽 끝과 가운데와 오른쪽 끝)에 둔다. 북마크, 「절기에 맞는 다른 글」, 책 선택, 인용된 구절은 떠 있는 오른쪽 패널 하나로 열고, 창이 1180px 이상이면 두 열로 나눠 덮지 않는다. 두 열이 아니면 책 선택만 덮는다. 설정과 프로필 편집은 프로필 단추 아래의 팝오버다(ADR-092 §3, ADR-105 §5). 창의 크기가 바뀌면 방식을 바꿔 이어 보인다. 북마크 목록은 두 열의 폭(1180px 이상)에서 패널, 그보다 좁은 큰 화면에서 단추 아래의 팝오버다(ADR-105 §5) |
| [099](decisions/099-chapter-steps-picker-book-list.md) | 장 화면의 제목에 이전 장과 다음 장(화살표 키도)을 두고 연속 재생과 같은 차례로 책을 넘는다. 장 고르기는 모든 화면에서 내려오는 창 폭의 패널이고 열린 동안 제목이 책과 장의 두 단추가 되어 책도 고른다. 본문 아래에 마지막으로 읽은 때를 적는다. 성서 목록에 「성시」 탭을 두고, 큰 화면은 탭 없이 모든 구분을 한 화면에 보인다 **(구현 2026-12-23. ADR-062 §6을 대체, ADR-037 §3을 고침)** |
| [100](decisions/100-audio-bar-and-large-player.md) | 휴대폰의 오디오 바에는 재생 단추와 재생 위치 막대만 둔다. 큰 화면은 제목 줄 왼쪽 끝의 헤드폰 단추로 플레이어를 보이고 숨기며, 플레이어는 본문 위에 뜨는 한 줄짜리 바이고 손잡이로 옮긴다(끌지 않고는 누름과 화살표 키). PC에서는 오른쪽 끝에 붙여 북마크 패널 위에 둘 수 있다. 잠금 화면의 장 이름 아래 줄은 「공동번역성서」, 앨범은 Via Media다. ADR-073 §5를 대체 **(구현 2026-12-23)** |
| [101](decisions/101-font-settings-and-type-panel.md) | 화면 글꼴(시스템 글꼴과 고딕 여섯)과 본문 글꼴(시스템 글꼴, 명조 다섯, 고딕 여섯)을 따로 고른다. 처음 값은 시스템 글꼴과 본명조이고, 고른 글꼴의 파일만 바깥 CDN(Google Fonts, 네이버, jsDelivr)에서 받는다. 시스템 글꼴은 기기의 글꼴만 쓴다. 조각 글꼴은 오프라인에서 대체 글꼴이고, 파일 글꼴은 굵기를 모두 받아 둔 기기에서 오프라인에도 쓴다. 장 화면과 전례독서의 글자 단추가 글자 크기, 본문 글꼴, 테마의 패널을 연다 |
| [102](decisions/102-reading-grid-picture.md) | 독서 여정의 「성서 읽기」는 절 항목 하나를 칸 하나로 그린 가로 157칸의 그림이다. 이번 통독 회차에 읽은 칸은 그림의 원래 색, 읽지 않은 칸은 한 가지 색이다. 그 사람이 처음 받는 그림은 「돌아온 탕자」이고, 그 뒤 통독 회차마다 서버의 목록에서 무작위로 골라 읽기 기록의 `rounds`에 적고 동기화한다(같은 회차에 둘이면 연결한 채 받은 것, 그다음 먼저 받은 것). 그림은 데이터 저장소에 두고 데이터 빌드가 157칸으로 줄여 배포한다(통계 화면까지 구현 2026-12-25, 확대와 칸 누르기는 남음) |
| [103](decisions/103-office-days-week-line.md) | 그날의 전례독서를 그날 장 화면과 같은 규칙으로 끝까지 읽으면(탭의 그날 시편과 독서) 읽기 기록의 `offices`에 날짜마다 글자로 적고(병합은 합집합), 홈 히어로의 이번 주 줄이 감사성찬례, 아침기도, 저녁기도를 하루에 셋까지 점으로, 낮기도와 밤기도를 그 아래의 덤 표시(별표)로 보인다. 오늘은 요일 글자 위의 비둘기다. 캘린더 목록은 그날 읽은 기도의 장절 앞에 같은 색의 점을 둔다(2026-12-27) |
| [104](decisions/104-dock-panels-left-right.md) | 큰 화면의 북마크, 인용된 구절, 「절기에 맞는 다른 글」 패널은 머리의 손잡이 메뉴로 왼쪽이나 오른쪽에 두고(한쪽에 하나, 기기에 기억), 여는 단추가 패널 쪽으로 옮겨 간다. 패널은 넓은 창에서도 읽기 칸 옆 16px에 서고 양쪽은 읽기 칸을 좁히지 않는 폭(1649px부터)에서만이다. 두 열(1180px 이상)에서만 쓴다. ADR-097 §3, §4, §6, §7, §9, §11, ADR-099 §3, ADR-096 §9, ADR-100 §2, §6을 고친다(1단계 구현 완료 2026-12-24, #1112) |
| [105](decisions/105-popover-and-panel.md) | 큰 화면에서 고르거나 바꾸고 닫는 것은 단추 아래의 팝오버, 본문 옆에 두고 함께 보는 것은 읽기 칸 옆의 패널이다. 자리와 머리로 구별하고 단추에는 열린 표시를 그리지 않는다. 프로필 편집은 팝오버로, 북마크는 두 열의 폭에서 패널, 그보다 좁으면 팝오버로, 인용된 구절은 그보다 좁으면 아래의 시트로 한다(2026-12-24 구현, #1147) |
| [106](decisions/106-dock-panels-two-per-side.md) | 큰 화면의 패널은 한쪽에 둘까지 위아래 칸에 두고(칸 넷, 혼자면 열 전체), 붙인 플레이어도 칸 하나를 차지한다. 플레이어는 내용만큼, 다른 둘은 반반의 높이다. 양쪽이 들어가지 않는 창(1180-1648px)에서는 열린 패널을 한 열에 둘까지 모은다. 손잡이 메뉴는 네 줄이고 다 찬 열로 옮기면 자리를 바꾼다. ADR-104 §2, §4, §5, §6, §8, §10, §12와 ADR-100 §2, §5, §6을 고친다(구현 완료 2026-12-24, #1112 2단계) |
| [107](decisions/107-dock-panels-drag-and-drop.md) | 큰 화면의 패널과 PC의 플레이어는 머리의 손잡이를 끌어 칸에 놓아 옮긴다(눌렀다 떼면 메뉴). 자리는 쪽 단위라 혼자 설 쪽은 열 전체 하나, 함께 설 쪽은 위와 아래이고, 메뉴의 줄도 그 단위로 바꾼다(ADR-106 §6의 네 줄을 고침). 놓을 칸은 메뉴의 누를 수 있는 줄과 같고, 놓으면 그 줄을 누른 것과 같다. 칸 밖에 놓으면 아무것도 바뀌지 않고(붙인 플레이어는 떠 있는 바), 패널에는 떠 있는 상태를 만들지 않는다. ADR-104 §4, §10과 ADR-100 §5를 넓힌다(구현 완료 2026-12-25, #1112 3단계) |
| [108](decisions/108-phosphor-icons.md) | 앱의 아이콘은 Phosphor(2.1.1, MIT) 한 세트를 인라인 SVG로 그린다. 굵기는 Regular이고 고른 탭과 저장한 북마크의 줄만 Fill이다. 리본, 글자 단추의 「가」, 비둘기, 재생과 일시정지는 직접 그린다. 경로는 `helpers.js`의 `ICON_PATHS` 하나다. ADR-029 §3, ADR-030 §1의 아이콘 크기, ADR-010과 ADR-035의 Material 아이콘을 대체한다(구현 완료 2026-12-25, #999) |
| [109](decisions/109-prayer-reminders-web-push.md) | 정한 시각의 전례독서 알림은 운영 서버(seoul의 알림 서비스)가 그 시각에 보내는 Web Push로 한다. 서버는 계정과 잇지 않은 구독과 시간표만 저장한다. 프로필 왼쪽의 종으로 켜고, 설치한 앱에서만 제공하며, 시각은 이 기기만이나 모든 기기에 적용한다. ADR-001의 「서버에 의존하지 않는다」를 「서버 의존을 최소화한다」로 바꾼 계기다. 일부 승인, 구현 대기(3.1) |
| [110](decisions/110-dev-test-record.md) | dev 주소의 설정 「디버그 모드」에 완독 직후의 시험 기록을 심고 되돌리는 단추를 둔다. 동기화를 켰거나 연결한 기기에서는 심지 않고, 심은 동안에는 연결과 동기화를 막는다. 심기 전의 기록은 사용자 자료 DB에 보관한다 |
| [111](decisions/111-church-finder.md) | 가까운 교회 찾기(#960)는 사용자가 단추를 누르고 동의했을 때만 위치를 한 번 받아 기기에서 거리를 계산하고 저장하지 않는다. 목록을 먼저 배포하고, 네이버 지도는 다음 단계에 따로 된 문서에 넣는다. 교회의 자료는 주소록에서 손으로 옮긴 표이고 사람의 이름과 개인 번호를 싣지 않는다. 일부 승인, 구현 대기 |
| [112](decisions/112-sync-sort-auto-update-sunset.md) | 북마크 정렬 기준과 방향, 설정 「자동 업데이트」, 설정 「해 질 때 저녁기도」의 위치(약 10km 단위)를 Google Drive로 동기화한다. 정렬과 「자동 업데이트」는 전에 고른 값도 옮기고, 전에 저장한 위치는 다시 켜거나 다시 확인할 때부터 보낸다. 위치를 끄면 다른 기기가 올린 파일에서도 지운다. ADR-067 §3과 ADR-074 §4를 대체한다(구현 완료 2026-12-26) |
| [113](decisions/113-move-notice.md) | 앱의 새 주소(`viamedia.anglican.kr`)를 2.4.x에서 대화상자로 알린다. 데이터의 `moved_to`가 켜고 끄며, 동기화를 연결했는지에 따라 글과 단추가 다르다. 3.0에는 두지 않는다 |
| [114](decisions/114-viamedia-release.md) | 3.0부터는 `viamedia.anglican.kr`에서만 열고 `bible.anglican.kr`에는 2.4.x가 남는다. 전환하는 날 `dev`를 `release/2.0`으로, `release/3.0`을 `dev`로 이름을 바꾸고 main은 `viamedia.anglican.kr`에 배포한다. 2.4.x는 PC에서 손으로 배포하고 그 Release는 「Latest」로 만들지 않는다. 두 사이트는 운영 데이터 하나를 함께 쓰고 호환 검사는 두 앱으로 한다 |
| [115](decisions/115-link-preview.md) | 링크 미리보기의 제목은 웹 서버(nginx SSI)가 주소에 맞춰 넣는다. 전례독서는 전례일 이름과 독서 목록, 장과 절은 책과 장, 절이다. 전례일은 앱의 엔진이 정해 데이터 저장소가 표로 커밋한다. 그림은 십자가가 잘리지 않는 가로 그림이고, 전례독서의 날짜는 홈 히어로와 같은 절기 바탕이다 |
| [116](decisions/116-lectionary-share.md) | 전례독서와 장 화면의 제목 표시줄에서 글자 단추 바로 오른쪽에 공유 단추를 두고(자리가 모자라면 전례독서의 날짜는 연도, 월 순으로 숨긴다), 휴대폰과 PC 모두 기기의 공유 창을 연다. 링크에는 날짜를 늘 적고, 소속교회와 세례명을 드러내는 선택은 뺀다 |

026의 처음 버전(1.6.0 노트와 캘린더 설계)은 개발을 멈춘 `release/1.6.0` 브랜치에 있고, 위 표의 026은 2026-12-07에 다시 쓴 버전이다. 데이터 저장소의 ADR(002, 003, 006, 039 전례시편 DSL, 073 웹 성경에서 주석과 병행 들여오기)은 그 저장소의 `docs/decisions/`에 있다.

## 부록 B. 자주 보게 되는 파일 빠른 참조

- 부트스트랩과 서비스 워커 등록: `js/app.js`
- 라우팅(`parsePath`, `route`, `navigate`, `popstate`, 교회력 모듈을 그 화면에 처음 갈 때 `import()`로 불러오기): `js/app/routing.js`
- 본문 그리기, 화면 그리기 함수, 렌더 헬퍼, 캘린더와 전례독서의 머리와 실패 화면: `js/app/views.js`
- 데이터 가져오기(books, version, chapter, prologue와 캐시): `js/app/data-fetch.js`
- 교회력 계산, 조회, 우선순위, 옮김 (부활절 계산, 절기 구간, 연중 주차, 주기, 기간 축 / 프리로드, `resolveDate`, `findReadings`, `findCollects`, `findHalfVerse` / 지정 전례일, 재분류, 전례색, `fastOf` / 옮김 계산, 선택 봉헌): `js/app/liturgical-engine.js`, 날짜와 절기의 경계는 `js/app/season.js`
- 성무일과 엔진 (날짜에서 기도서 표의 줄, 아침기도와 저녁기도의 시편과 독서, 해 1과 해 2): `js/app/office-engine.js`
- 전례독서 뷰 (`/lectionary`. 감사성찬례, 아침기도, 저녁기도, 밤기도 탭. 전례독서 목록, 본기도, 독서 카드, 독서 네 슬롯, 영광송, 성무일과의 시편과 독서): `js/app/lectionary.js`
- 캘린더 탭 (`/calendar`. 월간 표, 칸 이름, 전례색 점, 전례년 표지, 링크 이름): `js/app/calendar.js`
- 오디오 바 (`#audio-bar`, 불러오지 못한 장의 안내): `js/app/audio-player.js`
- 플레이어 시트와 큰 화면의 플레이어 (`#audio-sheet`. 재생 위치, 앞 장과 다음 장, 재생 속도, 타이머 칸, 떠 있는 바와 PC에 붙인 패널): `js/app/audio-sheet.js`
- 타이머 (끝 시각, 시간이 지난 뒤 장 끝까지 남은 시간): `js/app/audio-timer.js`
- 오디오 재생 모듈 (플레이어 하나, 들은 구간, 멈춘 자리, 연속 재생, 화면 따라가기, 미리 받기, 잠금 화면): `js/app/audio-engine.js`
- 읽기 기록 (장을 읽었는지 재기, 장의 횟수, 완독과 통독, 읽던 위치와 그 주소, 들은 구간 합치기, 통독 축하): `js/app/reading-progress.js`
- 검색 UI, 결과 화면, 이력 패널: `js/app/search.js`
- 북마크 목록(시트)과 목록 단추의 조정 모듈: `js/app/bookmark.js`
- 장 화면의 리본: `js/app/bookmark-ribbon.js`
- 북마크 트리 그리기 (행 빌더, 다시 그리기 허브): `js/app/bookmark-tree.js`
- 북마크 제스처 (드래그로 순서 바꾸기, 스와이프 액션): `js/app/bookmark-gestures.js`
- 북마크 선택 삭제 모드와 절 선택 모드: `js/app/bookmark-select.js`, `js/app/bookmark-verse-select.js`
- 북마크 모달 7종, 순수 로직, 절 스펙: `js/app/bookmark-modals.js`, `js/app/bookmark-core.js`, `js/app/verse-spec.js`
- 북마크 가져오기의 검사와 병합, 크기 계산: `js/app/bookmark-import.js`
- 설정 화면 + 외관 적용: `js/app/settings-ui.js`
- 공통 DOM 헬퍼 + `emptyState` 빌더: `js/app/helpers.js`
- 상단 바와 화면 아래 막대를 재는 일(상단 바의 아래쪽, 상단 바를 내린 길이, 바로 아래에 두는 스크롤, 크기 변화 알림, 화면 아래 막대가 가리기 시작하는 자리, iOS에서 막대를 보이는 화면에 붙잡는 보정): `js/app/bars.js`
- 오버레이 컨트롤러와 시트 팩토리 (모달, 드로어, 시트, 팝오버의 생명주기): `js/app/overlay.js`
- 상단 바 아래로 내려오는 패널이 화면을 밀어 내는 일(달력, 장 고르기): `js/app/drop-panel.js`
- localStorage 영속화: `js/app/storage.js` (동기화 파일 기록, 북마크 정렬, 인용 안내 키는 각 모듈이 직접 쓴다. §5)
- 검색 워커 프로토콜: `js/search-worker.js:1` (헤더 주석)
- 상태 머신 진입점: `js/sync/state-machine.js`의 `dispatch()`, 끄는 길은 `_stopSync()`
- Drive 파사드 (PKCE 콜백, 로그아웃, 「파일도 삭제」, 다른 탭): `js/drive-sync.js`
- 업데이트 확인, 자동 업데이트와 토스트: `js/app.js`, 셸 캐시 버전: `sw-version.js` (`scripts/release.py`가 갱신)
- 머지 알고리즘: `js/sync/store-v2.js`의 `mergeDocs()`(읽기 기록은 `mergeReading()`)
- SW 캐시 전략: `sw.js`의 `fetch` 리스너
- Drive REST 호출: `js/sync/transport.js` (모든 요청이 이 한 파일을 거친다)
- 동기화 한 번의 차례(목록, 받기, 병합, 올리기, 정리)와 「파일도 삭제」의 마무리: `js/sync/cycle.js`. 파일 이름과 본문은 `js/sync/drive-files.js`, 파일 기록은 `js/sync/drive-book.js`, 정리할 것 고르기는 `js/sync/cleanup.js`, 읽은 때의 기록을 두는 사용자 자료 DB는 `js/sync/reading-log.js`
- 도메인 타입: `js/types.d.ts`
