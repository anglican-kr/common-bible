---
date: 2026-12-07
branch: docs/storage-review
pr: 861
title: "docs: 저장소 조사를 로드맵에 적기"
---

## 요약

노트를 더하기 전에 기기에 저장하는 방식(`localStorage`, IndexedDB, Cache API)을 코드와 ADR-015에 비교한 결과를 로드맵의 새 절 「저장소 조사 (2026-12-07)」에 적었다. 노트는 처음부터 IndexedDB에 둔다는 판단은 그대로이고, 그 전에 할 일 다섯을 권하는 차례로 적었다. 사용자가 정할 것은 `pending-decisions.md` 1-8에, 새로 찾은 문제 하나는 known-issues §114에 적었다.

## 확정 · 근거

- **사용자 지시(2026-12-07)**: 조사한 결과를 로드맵에 적는다. 차례(1번을 언제 할지, 노트를 할지)는 사용자가 아직 정하지 않아 「지금」과 「다음」은 고치지 않았다.
- **조사 방법**: dev(`ac34e98b`)를 읽었다. 키와 DB의 전체 목록은 서브에이전트가 만들었고, 문서에 적은 값은 직접 다시 확인했다. ADR-015에 없는 키 22개(키마다 `grep`), 가짜 IndexedDB 세 벌의 위치, `persist()`를 부르는 곳 둘, 매니페스트 모듈이 연결을 닫지 않는 것, 옛 브랜치 `notes-store.js`의 여는 코드(225행)와 줄 수다. 서브에이전트는 `persist()`를 오디오에서만 부른다고 보았는데, 북마크 저장(`storage.js saveBookmarks`)에서도 부른다.
- **바깥 근거**: MDN 「Storage quotas and eviction criteria」(출처 단위로 통째로 지운다, `localStorage`는 5MiB), WebKit 블로그 2020-03 「Full Third-Party Cookie Blocking and More」(홈 화면 앱은 7일 삭제를 받지 않는다), 2023 「Updates to Storage Policy」(iOS 17부터 출처마다 디스크의 약 60%, 홈 화면 앱도 같다, `persist()`는 홈 화면 앱인지 같은 기준으로 정한다). 2023 글은 `persist()`가 7일 삭제를 면하게 하는지 밝히지 않는다.
- **노트 크기의 어림**: 한 글자 2바이트(Safari)로 2,000자 × 2바이트 × 500개 = 2,000,000바이트, 5MiB(5,242,880바이트)의 38%다. 문서에는 「어림잡아 2MB, 40%쯤」으로 적었다. JSON의 칸 이름과 따옴표는 세지 않았다.
- **§114를 `topics/cache-release.md`에 둔 까닭**: 연결을 닫지 않는 모듈이 그 주제가 소유한 `manifest-sync.js`다. 나머지 두 모듈은 본문에서 그 주제 문서를 가리킨다(구현하며 정함).
- **새 번호 1-8**: `pending-decisions.md`의 1-5와 1-7은 지운 번호라 다시 쓰지 않았다. 사용자가 번호로 답하기 때문이다.
- **일부러 하지 않은 것**: ADR-015와 ADR-026은 고치지 않았다. 고치는 일이 로드맵의 1번과 2번이고, 언제 할지는 사용자가 정한다. `storage.js`의 `persist()` 주석도 이 PR에서는 고치지 않았다. 문서만 바꾸는 PR이다.

## 검증

- `node --test tests/unit/docs-*.test.js`: 23개 통과.
- `pyenv exec python tools/prose/prose.py lint`(바꾼 네 문서): 이 PR이 바꾼 줄에서 찾은 것이 없다.
- 코드는 바꾸지 않았다. 유닛 전체와 타입 검사는 CI가 실행한다.

## 갱신한 문서

- `docs/roadmap.md`: 새 절 「저장소 조사 (2026-12-07)」, 「그 뒤」의 북마크 이전 줄에서 그 절을 가리키는 문장, 「정할 것」에 저장소 일의 차례
- `docs/pending-decisions.md`: 새 항목 1-8, 1-6의 노트 탭에서 1-8을 가리키는 문장
- `docs/known-issues.md`: §114 대장 줄
- `docs/topics/cache-release.md`: 「남은 일」에 §114 본문
