---
pr: 700
date: 2026-11-29
branch: feat/version-line-builds
title: "feat: 버전 줄에 앱과 데이터의 빌드를, 앱이 데이터 형식을 확인"
---

## 요약

앱과 데이터를 따로 배포하게 된 뒤(ADR-061)의 버전 표시와 데이터 업데이트를 정했다(ADR-063).

- 버전 줄: dev와 운영 모두 설정 맨 아래에 "공동번역성서 2.2.11-f3da15e · 데이터 2026.11.29-c03e052"처럼 제품 버전, 앱 해시, 데이터 버전, 데이터 해시를 보인다. 링크는 dev가 앱 커밋, 운영이 그 버전의 Release다(`versionFooter`).
- 데이터 버전: 데이터 커밋의 한국 시간 날짜(`YYYY.MM.DD`)다. 서버 저장소의 데이터 빌드가 `data-version.json`에 `version`으로 적는다(common-bible-server#17). 앱은 `fetchDataInfo`로 읽는다.
- `data-version.json`은 서비스 워커가 dev와 운영 모두 네트워크에서 먼저 받는다. 전에는 운영에서 셸 캐시에 처음 받은 값이 다음 앱 릴리스까지 남았다.
- 형식 확인: 앱은 시작할 때 서버 데이터의 형식 번호를 자기 `data_formats`와 견주고, 읽지 못하면 업데이트 알림 없이 새 앱으로 바꾼다. 새 앱을 아직 받지 않았으면 안내를 띄우고 찾는다(`readsDataFormat`, `requireAppUpdate`).
- 데이터만 낸 업데이트는 알리지 않는다. 지금 구조(매니페스트 비교, 오프라인 저장의 다시 받기)로 기기에 반영된다.
- README: 앱과 데이터를 나누기 전의 설명(데이터 포인터를 손으로 올려 커밋, 오디오의 세 단계, 배포 설정 줄)을 지금의 흐름으로 고쳤다.

## 확정 · 근거

- 운영에서 해시를 보이는 것은 사용자의 지시다. ADR-052 §3은 운영에서 해시를 감췄는데, 까닭(데이터만 낸 배포가 `version.json`의 데이터 커밋을 바꾸어 기기에 옛 값이 남는다)은 ADR-061 뒤로 앱 해시에는 해당하지 않는다. 데이터만 낸 배포는 `version.json`을 바꾸지 않는다. 데이터 해시는 `data-version.json`이 셸 캐시에 묶여 같은 문제가 있어, 네트워크 우선으로 바꿨다. 방향이 바뀐 결정이라 새 ADR-063을 쓰고 ADR-052 §3과 검토한 대안 4에 대체를 적었다.
- 데이터 버전의 표기(날짜와 해시), 데이터만 낸 업데이트를 알리지 않는 것, 앱의 형식 확인은 사용자가 고른 안이다(2026-11-29). 버린 안(사람이 올리는 번호, 해시만, 알림, 운영 규칙만)은 ADR-063 「검토한 대안」에 있다.
- 운영에서 데이터 파일이 어떻게 나가는지 모두 살폈다(`sw.js` `cacheNameFor`, `SHELL_FILES`, 매니페스트 항목 1,509개). 장 본문, 교회력, 검색 색인은 매니페스트가 바뀐 파일만 다시 받고, `books.json`과 `search-meta.json`은 다음 실행부터 바뀐다. 셸 캐시에 묶여 낡는 것은 `data-version.json`뿐이었다. `book_mappings.json`도 셸 캐시에 묶이지만 앱이 읽지 않는다.
- 데이터 저장소 #97이 머지되어 데이터 CI가 처음으로 `data-c03e052`를 dev에 올렸다(2026-11-29 18:45 KST). 이 빌드에는 `version`이 없어 버전 줄은 "데이터 c03e052"로 보인다. 서버 #17을 먼저 머지하면 이 빌드를 promote할 때 다시 빌드한 파일과 달라 멈추므로, #17은 `c03e052`를 운영에 낸 뒤에 머지한다.

## 검증

- `node --test tests/unit/*.test.js`: 2028 통과. `versionFooter`(모든 호스트, 데이터 버전이 없는 빌드, 해시나 날짜가 아닌 값), `loadVersion`(데이터 버전, 형식 확인을 요구하는 경우 셋과 요구하지 않는 경우 일곱), `sw.js`의 `data-version.json` 경로.
- 변이 검사: `sw.js`의 `data-version.json` 분기를 빼면 `sw.test.js`가, `loadVersion`의 형식 확인을 빼면 `views.test.js`가 실패한다.
- `npm run typecheck`(`tsc -p . --noEmit`): 오류 0건.
- e2e(작업 폴더 서버 8091): 버전 줄 셋과 형식 안내 둘(`test_settings.py -k "version_line or format_this_app or this_app_reads"`) 5 통과. 320px에서 가장 긴 줄과 안내가 넘치지 않는다. 업데이트 알림을 바꿨으므로 `test_update_toast.py` 9와 알림 관련 19도 통과.
- 서비스 워커가 실제로 새 앱으로 바꾸는 길은 e2e가 서비스 워커를 막고 돌아 지나지 않는다. dev에 올린 뒤 실기기에서 형식을 바꿀 수는 없으므로, 이 길은 코드와 `test_update_toast.py`의 업데이트 흐름으로만 확인했다.

## 갱신한 문서

- `docs/decisions/063-build-ids-everywhere-and-data-version.md`: 새 ADR
- `docs/decisions/052-build-ids-and-prereleases.md`: 상태, §3과 검토한 대안 4에 ADR-063이 대체했다는 문장
- `docs/decisions/061-separate-app-and-data-deploys.md`: §2 데이터 버전, §3 앱의 형식 확인, §6 버전 줄이 가리키는 ADR
- `docs/architecture.md`: §4.6 캐시 전략 표의 데이터 버전 줄, 부록 A의 ADR-063
- `docs/topics/cache-release.md`: 버전 줄, 데이터 버전 파일, 형식 확인, 데이터만 낸 업데이트, 결정, 남은 일(앱 릴리스 노트의 「본문 데이터」)
- `tests/README.md`: `views.test.js`, `helpers.test.js`, `sw.test.js`, `test_settings.py`의 설명과 개수
- `README.md`: 데이터와 오디오 변경 반영, 배포 설정

## 리뷰 반영 (code-review medium, 1회차)

- **중요**: 형식 확인에서 새 앱을 한 번 찾아 못 찾으면 다시 찾지 않았다. 다시 찾기는 `reg.update()`가 실패할 때 `online` 이벤트에만 있어, 이미 온라인인 기기의 서버 오류, 아무것도 찾지 못한 경우, 설치가 실패한 경우(redundant)에는 매시간 점검까지 읽지 못하는 앱과 안내가 남았다. 이제 셋 모두 다시 연결되거나 앱 화면이 다시 보일 때 한 번 더 찾는다(`retryRequiredUpdateLater`). 유닛 2028, 업데이트 알림과 버전 줄 e2e 14 통과.
- 남김: 서비스 워커가 없는 브라우저에서도 안내가 "자동으로 업데이트합니다"라고 한다. 그런 브라우저는 앱을 매번 네트워크에서 받아 형식이 어긋날 일이 거의 없어, 안내 문구를 정할 때 함께 정한다. `data-version.json`을 네트워크에서 먼저 받아 인터넷이 안 되는 와이파이에서 버전 줄이 늦어지는 것은 ADR-063 §3에서 정한 동작이고 매니페스트도 같다. `handleManifest`가 캐시 저장을 기다리지 않는 것은 이 PR 전부터 있던 일이다.

## 리뷰 반영 (code-review medium, 2회차, 사소한 지적만)

- `data-version.json`의 오프라인 사본을 셸 캐시가 아니라 데이터 캐시(`DATA_CACHE`)에 둔다. 셸 캐시는 앱이 바뀔 때 지워져, 앱을 업데이트한 직후 오프라인으로 열면 버전 줄의 데이터 부분이 빠지고 형식 확인도 건너뛰었다. 크기 목록(`bible-sizes.json`)과 같은 자리다. 오프라인 저장과 매니페스트 비교는 데이터 캐시의 항목을 자기 목록과 견줄 때만 세므로 영향이 없다.
- 안내의 "인터넷에 연결되면 자동으로 업데이트합니다"는 온라인일 때 틀린 말이라 "새 버전이 필요합니다. 받는 대로 다시 엽니다."로 바꿨다. 최종 문구는 사용자가 고른다. ADR-063 §5 표에 새 앱을 찾지 못하면 안내가 남는다는 것을 적었다.
- 남김: 데이터 버전 형식의 정규식이 `data-fetch.js`와 `helpers.js` 두 곳에 있다. 둘 다 들어오는 값을 거르는 자리이고, 합치려면 모듈 사이의 의존을 새로 만들어야 한다.
- 유닛 2028, 업데이트 알림과 버전 줄 e2e 14 통과.
