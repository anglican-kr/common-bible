---
date: 2026-12-07
branch: docs/storage-adr
pr: 862
title: "docs: ADR-015를 코드에 맞추고 노트 저장 결정 적기"
---

## 요약

ADR-015(클라이언트 스토리지 전략)를 지금 코드에 맞췄다. D3의 원칙을 「IndexedDB는 자격 증명 전용」에서 「자격 증명 DB와 사용자 자료 DB를 나눈다」로 바꾸고, 키 목록은 `architecture.md` §5에 하나만 둔다. 사용자가 정한 노트의 저장 방식(늘 구글 계정과 연결, 드라이브에는 노트마다 파일 하나)을 ADR-015, 로드맵, 주제 문서에 적고 `pending-decisions.md` 1-8을 지웠다. 문서만 바꾼다.

## 확정 · 근거

- **사용자 결정(2026-12-07)**: `pending-decisions.md` 1-8의 세 물음에 답했다.
  - ADR-015를 코드에 맞추는 일은 지금 한다(권고 ①).
  - 노트는 늘 구글 계정(드라이브)과 연결해서 쓴다. 정책으로 정한 것이다. 권고는 「연결 없이도 쓴다」였다. ADR-026이 연결 필수의 까닭으로 든 「iOS PWA의 7일 삭제」는 홈 화면 앱에 해당하지 않으므로, 문서에는 까닭을 이 정책으로 적었다.
  - 드라이브에는 노트마다 파일 하나와 목록 파일 하나를 둔다(권고 ①, ADR-026 개정안과 같다).
- **키 목록을 `architecture.md` §5에 하나만 둔 까닭**: 같은 목록이 ADR-015의 D1-D3과 §5 두 곳에 있었고, 키를 더한 PR은 §5만 고쳤다. ADR-015에는 `localStorage` 키 18개와 `sessionStorage` 키 4개가 빠져 있었다. §5에도 `sessionStorage` 키 둘(`bible-inapp-left`, `bible-inapp-home`, `js/app/install.js`)이 빠져 있어 더했다. ADR-015는 무엇을 어느 메커니즘에 두는지만 정하고, 옛 D1-D3의 키 목록과 D3의 옛 원칙은 「검토한 대안」에 날짜를 붙여 남겼다.
- **코드와 대조한 것**: dev(`24f06eac`)를 읽었다.
  - IndexedDB DB 셋의 이름, 버전, 객체 저장소: `refresh-store.js`, `audio-cache.js`, `manifest-sync.js`의 `indexedDB.open` 호출.
  - Cache API 다섯: `sw.js`의 `KNOWN_CACHES`. 매니페스트 캐시(`manifests`)는 활성화와 「오프라인 저장」 끄기에서 지우지 않는다(ADR-021 §2).
  - `persist()`를 부르는 곳 셋: `storage.js _maybeRequestPersist`(오디오 재생과 북마크 저장), `offline-save.js`(「오프라인 저장」 켜기).
  - 읽던 위치는 동기화 저장소의 `lastRead`로 동기화된다(`store-v2.js saveLastRead`).
  - 손으로 만든 가짜 IndexedDB 세 벌: `tests/unit/harness.js`, `audio-cache.test.js`, `manifest-sync.test.js`.
- **사실 확인에서 고친 것**: 바꾼 문장을 서브에이전트가 코드와 다시 대조했다. D4의 「셸 캐시는 네트워크를 먼저 시도한다」(원래 있던 문장)는 개발 호스트에서만 맞다. 운영은 캐시 우선이다(`sw.js`의 `IS_DEV`). 셸의 `books.json`과 `search-meta.json`은 사본을 먼저 내고 뒤에서 새로 받는다. 그래서 D4의 전략 문단, 셸 캐시와 데이터 캐시의 내용을 `architecture.md` §4.6과 같게 고쳤다. §5 표의 데이터 캐시에도 데이터 버전을 더했다(§4.6에는 있었다).
- **바깥 근거**: ADR-015 근거 6에 MDN 「Storage quotas and eviction criteria」와 WebKit 블로그 두 글(2020, 2023)을 적었다. PR #861의 원장과 같다.
- **ADR-016 §F**: `persist()`가 막는 것을 「기기의 저장 공간이 모자랄 때 지우는 대상에서 뺄 수 있다」로 좁혔다. 7일 삭제까지 막는지는 WebKit이 밝히지 않는다. Safari와 Chrome은 묻지 않고 정하고 Firefox만 묻는다. 호출하는 때(사용자 동작 뒤)는 그대로다.
- **번호를 바꾼 곳**: 로드맵 「저장소 조사」의 차례에서 ADR-015 일을 지우고, 노트를 시작할 때의 넷으로 다시 매겼다. 그 번호를 가리키던 `topics/cache-release.md` §114(「3번」)와 `pending-decisions.md` 1-6(「2-5번」)도 고쳤다.
- **일부러 하지 않은 것**
  - `storage.js`의 `persist()` 주석(「Safari가 묻는 창을 띄울 수 있다」, 「iOS의 7일 삭제를 면한다」)은 고치지 않았다. 문서만 바꾸는 PR이고, 공용 IndexedDB 모듈을 만드는 PR(로드맵 「저장소 조사」의 차례 2번)에서 고친다.
  - ADR-026은 고치지 않았다. 브랜치 `release/1.6.0`에만 있고, 다시 쓰는 일이 노트를 시작할 때의 1번이다. 노트 탭을 할지(1-6)는 아직 정하지 않았다.
  - ADR-015의 「맥락」과 근거 1-5, D5, D7은 그대로 두었다. 코드와 맞는다.

## 검증

- `node --test tests/unit/docs-*.test.js`: 23개 통과.
- `pyenv exec python tools/prose/prose.py lint`(바꾼 여덟 문서, 바꾼 줄만): 고칠 것이 없다. 남은 표시는 ADR 「검토한 대안」의 정해진 틀(「채택 안 함 날짜 · 이유:」)과 원래 있던 낱말(`nonce`, 상태 줄의 줄표)이다.
- 코드는 바꾸지 않았다. 유닛 전체와 타입 검사는 CI가 실행한다.

## 갱신한 문서

- `docs/decisions/015-storage-strategy.md`: 결정 표, 맥락, 대안 B, 새 대안 둘, D1-D4, D6, 근거 6, 영향 범위, 미결 사항, 참고
- `docs/decisions/016-audio-cache-lru.md`: §F의 `persist()` 설명
- `docs/architecture.md`: §5 `sessionStorage` 키 둘, 데이터 캐시의 데이터 버전, 표 아래 문장
- `docs/roadmap.md`: 「저장소 조사」의 정책 문장과 차례, 「정할 것」의 저장소 줄 지움
- `docs/pending-decisions.md`: 1-8 지움, 1-6의 노트 탭 문장
- `docs/topics/cache-release.md`: §114의 차례 번호
- `docs/topics/routing.md`: known-issues §20에 사용자 결정

## 리뷰 반영

1회차 — PR을 연 뒤 자체 리뷰(`/code-review medium --fix`)에서 일곱 건이 나왔다.

- **ADR-016 §F**: 표 뒤 문장에 「오프라인 저장」을 켤 때의 요청(`js/offline-save.js`)이 빠져 ADR-015, `architecture.md` §5와 어긋났다. 더했다.
- **ADR-015 D6 트리**: sessionStorage 가지가 OAuth 상태만 받아 D2와 어긋났다. 「탭이 살아 있는 동안만 필요한 일회성 상태」로 넓혔다. 마지막 가지의 동기화는 「기기마다 다르게 두는 설정이 아니면」으로 좁혔다(D1의 기기 설정은 동기화하지 않는다). 매니페스트 사본은 서비스 워커가 읽지 않고 사용자 자료도 아니어서 트리로는 자리를 설명할 수 없었다. 「캐시를 관리하는 기록」을 IndexedDB 가지에 넣었다. 지금 코드의 자리를 적은 것이라 새 결정은 아니다.
- **ADR-015 결정 표, D1**: 서비스 워커가 매니페스트 사본도 읽는 것처럼 읽히던 IndexedDB 줄을 고쳤다. 읽던 위치의 동기화 경로(`saveLastRead`)를 D1에 적었다.
- **새 ADR을 쓰지 않은 까닭**: 리뷰는 D3의 원칙이 뒤집혔으니 새 ADR을 쓰라고 했다(CLAUDE.md 「ADR 워크플로우」 2). 이 ADR의 결정(목적별로 메커니즘을 나눈다, 대안 C)은 그대로이고, D3은 이미 IndexedDB를 쓰던 코드에 맞춘 것이다. 그래서 같은 방향 안의 고침으로 보고 제자리 갱신했고, 옛 D3은 「검토한 대안」에 날짜와 이유를 붙여 남겼다. 같은 규칙(「시점 이력은 git과 원장이 맡는다」)에 따라 영향 범위 표의 「2026-12-07 고침」 줄은 지웠다.
- **고치지 않은 것**: ADR-016 §F 표의 채택 줄에는 「Drive 첫 로그인」이 있는데, 표 뒤 문장은 Drive 첫 로그인에서 호출하지 않는다고 한다. 이 PR 전부터 있던 어긋남이다. `persist()`를 부르는 때를 다시 볼 공용 IndexedDB 모듈 PR에서 정하도록 ADR-015 「미결 사항」에 적었다.
- 검사: `node --test tests/unit/docs-*.test.js` 23개 통과.
