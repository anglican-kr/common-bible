---
date: 2026-12-16
branch: docs/drive-sync-stage5-plan
pr: 970
title: "docs: 드라이브 동기화 재설계 5단계 구현 계획"
---

## 요약

드라이브 동기화 재설계 5단계(ADR-078 §4, §6의 1단계)의 구현 계획(`docs/design/drive-sync-redesign-stage5-plan.md`)을 썼다. 5단계는 읽은 때의 기록을 동기화 문서(`bible-bookmarks-v2`)의 `reading.log`에서 IndexedDB의 사용자 자료 DB(`bible-user-data`, 저장소 `reading-log`)로 옮긴다. 드라이브의 `reading-log` 파일은 이름과 형식이 그대로이고 이 DB에서 만든다. 화면은 바뀌지 않는다.

- 닫은 PR #919를 위해 쓴 ADR-078의 옛 1단계 계획은 이 계획이 대체해 `docs/archive/design/`으로 옮겼다.
- 사용자가 정할 것 하나를 `pending-decisions.md` 3-31에 적었다. 계획은 권고(알리지 않는다)대로 썼고, 이 결정은 구현을 막지 않는다.

## 확정 · 근거

- **경우를 표로 먼저 적고 규칙을 정했다**(계획 「상황이 생기는 원인」, 「여러 기기와 여러 탭의 경우」). 4단계와 2.3.19까지의 기기와 함께 쓰기, 앞 빌드 탭, 앞 버전으로 되돌렸다 다시 올라오기, 복원한 기기, IndexedDB만 또는 `localStorage`만 비워진 기기, DB를 열지 못하는 경우, 할당량, 계정 바꾸기, 「파일도 삭제」, 4단계의 정리다. 잃는 경우는 하나 남는다. 로그인하지 않은 기기에서 IndexedDB만 비워지면 DB에만 있던 5단계의 건을 잃는다. 드라이브에 사본이 없다.
- **주요 판단**(Claude 판단, 계획 「해석과 판단」 1-15). 구현 PR이 설계와 ADR-078 §4, ADR-081 §8에 옮긴다.
  - 새 건은 장 횟수와 함께 옛 필드에 먼저 저장하고, DB가 받은 뒤 옛 필드에서 뺀다. #919는 DB에 먼저 쓰고 실패할 때만 옛 필드에 써서, 그 사이에 페이지가 닫히면 건을 잃었다.
  - 받은 건은 DB에만 넣고, 자기 기록 파일은 DB로 만든다. 옛 필드는 지우지 않는다(설계 「앞 버전으로 되돌린 뒤」).
  - IndexedDB만 비워진 기기는 DB에 둔 식별자로 알아본다. 파일 기록의 `logDbId`와 다르면 읽은 때의 기록 파일(자기 것 포함)과 `sync.json`을 다시 받은 뒤에만 올린다(설계 「범위 밖과 남은 일」의 5단계). 건 수나 #919의 지문은 쓰지 않는다. 건 수는 비워진 뒤 센 장으로 다시 늘 수 있고, 지문은 없을 때 저장한 값을 믿었다.
  - DB를 읽지 못한 사이클은 읽은 때의 기록 파일과 `sync.json`을 받지도 올리지도 않고, 정리하지 않는다. 옛 필드로 파일을 만들면 자기 기록 파일을 줄여 올리게 된다.
  - 파일 기록(`bible-drive-files`)은 `v: 2`로 적는다. 함께 열린 앞 빌드 탭이 5단계의 기록을 믿고 옛 필드로 만든 파일로 자기 기록 파일을 덮어쓰지 않게 하려는 것이다. 앞 빌드는 `v: 1`만 읽어 빈 기록으로 시작한다(`drive-book.js wellFormed`). 4단계 해석 17은 맨 위 필드를 그대로 두었는데, 5단계의 기록은 옛 필드로 파일을 만드는 빌드에 맞지 않아 나눴다.
  - 문서 해시는 `s5:`로 적고 `s2:`도 받아들인다. 앞 버전은 `s2:`만 받아 되돌리면 파일 기록을 지우고 자기 파일까지 받아 합친다. 5단계가 `s2:`를 받아들이므로 업데이트한 기기가 모든 파일을 다시 올리지 않는다.
  - DB는 버전 1에서 3단계의 `uploaded` 저장소까지 만든다. 나중에 버전을 올리면 5단계로 되돌렸을 때 DB를 열 수 없다(`VersionError`). 3단계 계획 해석 12를 바꾼다.
- **넘겨받은 것.** #919의 고치지 않은 중요 지적 둘 가운데 하나(IndexedDB만 지워진 기기)는 위 DB 식별자로 막고, 다른 하나(앱을 다시 열어도 이어지는 기록)는 5단계 구조에 해당하지 않는다. ADR-078의 2단계(`verses`와 올림) 호환 규칙은 범위 밖이다(계획 「넘겨받은 것의 판정」).
- **찾은 것:** 설계 「기기 안의 저장」 표가 `reading-log` 저장소를 나누는 단위를 「계정」으로 적었다. ADR-082 §1(기기의 데이터는 계정마다 나누지 않는다)과 맞지 않아 구현 PR이 「기기」로 고친다.

## 검증

- 계획이 코드의 지금 동작을 적은 문장은 `js/sync/store-v2.js`, `drive-files.js`, `drive-book.js`, `cycle.js`, `js/app/reading-progress.js`, `js/idb.js`와 그 시험에서 확인했다. 앞 버전이 문서 해시를 `s2:`로만 비교하고(`docHashMatches`) 파일 기록을 `v === 1`일 때만 읽는 것(`wellFormed`)은 `origin/dev`와 태그 `2.3.21`에서 확인했다.
- 플랫폼 사실 가운데 저장 공간이 모자랄 때와 Safari의 7일 삭제가 출처의 데이터를 통째로 지운다는 것은 MDN 「Storage quotas and eviction criteria」로 확인했다. 개발자 도구의 선택 삭제, DB 손상 복구, iCloud 백업에 IndexedDB가 들어가는지는 확인하지 못했고, 계획의 규칙은 어느 쪽이든 다룬다.
- 아이폰에서 DB의 모든 건을 읽는 시간은 재지 않았다. 계획 「먼저 확인할 것」에 재는 방법과 판단 기준을 적었고, 구현 PR을 dev에 배포하기 전에 잰다.
- `node --test tests/unit/docs-*.test.js`를 실행해 통과했다. `python3 tools/prose/prose.py lint --changed origin/dev`의 판단 항목은 줄마다 보았다. 남은 것은 주소 이름(dev)과 시간의 「걸린다」다.

## 갱신한 문서

- `docs/design/drive-sync-redesign-stage5-plan.md`: 새로.
- `docs/archive/design/verse-reading-progress-stage1-plan.md`: `docs/design/`에서 옮기고 맨 위에 대체한 계획을 적었다.
- `docs/decisions/078-verse-reading-progress.md`: 머리의 「구현 설계」.
- `docs/design/drive-sync-redesign-plan.md`: 「다음 단계」의 5단계.
- `docs/pending-decisions.md`: 3-31.
- `docs/index.md`: 두 계획의 경로.
