---
date: 2026-12-24
branch: feat/office-log-1091
pr: 1133
title: "feat: 전례독서를 그날 읽은 기록의 형식과 병합"
---

## 요약

이슈 #1091의 기록 단계다(ADR-103 §4, 설계 `docs/design/office-days-week-line.md` §4, §6, §8, §13). 화면은 바뀌지 않는다.

- 읽기 기록(`reading`)에 `offices`를 더한다. 날짜(`"YYYY-MM-DD"`)마다 그날 읽은 기도의 글자(`e` 감사성찬례, `m` 아침기도, `d` 낮기도, `v` 저녁기도, `c` 밤기도)를 같은 글자 하나씩, 코드 포인트 순으로 둔다.
- 병합(`store-v2.js`의 `_mergeOffices`, `mergeReading`): 날짜마다 두 쪽의 글자의 합집합이다. 형식에 맞지 않는 키와 값은 버리고, 이 버전이 모르는 소문자 글자는 남긴다. `_READING_KNOWN`에 `offices`를 더해 이 필드가 든 기기의 파일도 정리 대상이 된다.
- 새 모듈 `js/app/office-log.js`의 순수 블록(`BEGIN OFFICE_LOG`): `addOffice`, `officesOn`, `weekOf`, `weekDays`, `weekLabel`, `monthOffices`, `sameDay`와 상수. 판정 단계와 줄 단계가 쓴다.
- 셸 목록(`sw.js`), 타입(`ReadingRecord.offices`), 주제 문서의 소유 코드.

## 확정 · 근거

- **`weekOf`는 받은 날짜의 연, 월, 일만으로 달력 계산을 한다.** `Date.UTC`를 달력으로만 쓰고 기기의 시간대를 읽지 않는다. 설계 §8의 「`Date`를 UTC로 바꾸지 않는다」는 기기의 시각을 UTC로 바꿔 날짜가 하루 어긋나는 일을 막으려는 것이고, 날짜의 키로 계산하면 그 일이 생기지 않고 서머타임이 바뀌는 주도 문제가 없다. 설계 §8의 문장을 이 뜻으로 고쳤다.
- **`office-log.js`를 `reading-progress.js`가 이름 없이 불러온다.** `tests/unit/sw.test.js`와 `tests/unit/tsconfig.test.js`가 셸 목록의 모든 스크립트, 그리고 `js/`의 모든 파일이 import로 닿기를 요구한다. 판정 단계에서 이 모듈의 측정이 판정을 부르므로(설계 §11) 그 자리에 둔다. 설계 §13에 적었다.
- **`weekOf`는 1970년 전과 0-99년의 날짜에도 그날이 든 주를 돌려준다.** PR 전 리뷰가 음수 날짜의 나머지 연산과 `Date.UTC`의 두 자리 연도 해석을 찾았다. 앱이 넘기는 오늘은 늘 1970년 뒤라 사용자에게 생기는 일은 아니지만, 순수 함수가 형식에 맞는 입력에 틀린 값을 내지 않게 고쳤다. 주가 9999년 밖으로 넘어가면 빈 배열이다.
- **`window.officeLog`는 두지 않았다.** 지금 부르는 곳이 없다. 판정 단계에서 필요하면 둔다(설계 §13).
- **글꼴의 화면 글자 목록(`fonts.js`의 `UI_CHARS`)에 「덤」을 더했다.** `weekLabel`의 접근성 이름이 쓰는 글자라 `tests/unit/fonts.test.js`가 요구한다.
- 같은 기기의 두 탭이 함께 적는 경우(설계 §7의 6)는 판정의 저장 순서에 달려 있어 판정 단계에서 시험한다. 나머지 경우(1-5, 7, 8, 10, 12)는 유닛으로 하나씩 고정했다. 5-2와 9의 손실은 설계가 받아들인 것이라 시험으로 막지 않고, 옛 병합이 사본 하나를 고른 뒤 새 버전이 다른 새 버전 기기의 파일에서 날짜를 되찾는 것을 시험했다.

## 검증

- `node --test tests/unit/*.test.js`: 모두 통과.
- PR 전 리뷰(서브에이전트, 입력 경우마다 재현): 병합, 형식 검사, `weekLabel`의 글, 실제 2.4.x 병합(`origin/dev`의 `store-v2.js`) 뒤의 복구, 시간대 넷(뉴욕, 로드하우, 아피아, 서울)에서 800일의 `weekOf`를 확인했다. 지적은 위의 `weekOf` 두 건(Minor)뿐이었다.
- `npm run typecheck`: 통과.
- 옛 버전의 병합은 지금 소스에서 `offices`를 아는 필드와 병합에서 뺀 사본을 vm으로 읽어 만들었다. 그 사본이 두 사본 가운데 하나를 통째로 고르는 것(12-24가 빠짐)을 먼저 확인하고, 새 병합이 그 결과를 다른 새 버전 기기의 사본과 합쳐 날짜를 모두 되찾는 것을 확인했다.
- PR 뒤 `/code-review high --fix --include-pre-existing`: 지적 0건(1회차).
- 화면이 바뀌지 않아 e2e는 돌리지 않았다.
- 앱 배포는 `js/`를 디렉터리로 담는다(설계 §11이 가리킨 `scripts/deploy-manifest.txt`는 이 저장소에 없다). `tests/unit/strip_deploy.test.js`가 배포하는 JS 목록에 새 파일이 드는 것을 확인했다.

## 갱신한 문서

- `docs/topics/sync.md` 「읽기 기록을 동기화한다」: `offices`의 형식과 병합.
- `docs/decisions/081-per-device-sync-files.md` §3: 병합이 받는 형식에 `offices`.
- `docs/topics/bookmark.md`: 소유 코드에 `js/app/office-log.js`.
- `docs/design/office-days-week-line.md` §8(날짜 계산, 내보내는 것), §13(기록 단계를 구현함, 불러오는 자리).
