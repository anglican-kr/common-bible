---
pr: 828
date: 2026-12-05
branch: feat/build-numbers
title: "feat: 빌드를 해시 대신 번호로 적기"
---

## 요약

설정 맨 아래의 버전 줄, 업데이트 알림, pre-release 태그가 빌드를 해시 대신 번호로 적는다(ADR-070). 화면의 「공동번역성서 2.3.12-270b16f」는 「공동번역성서 2.3.12.3」이 되고, 「데이터 2026.12.05-bd18d5e」는 「데이터 2026.12.05.1」이 된다. 해시에는 차례가 없어 화면만 보고 최신 빌드인지 알 수 없었다.

- 앱: `X.Y.Z.N`. N은 그 버전이 된 커밋부터 센 앱 커밋의 수이고, 버전을 올린 커밋이 1이다(ADR-070 §1). 서버 저장소의 빌드가 `version.json` 사본에 `build`를 적고 `sw-version.js` 사본의 `APP_VERSION`을 `X.Y.Z.N`으로 바꾼다.
- 데이터: 날짜 뒤에 그날 데이터 저장소 main의 몇 번째 커밋인지를 붙인다(ADR-070 §3). 데이터 빌드가 `data-version.json`에 `build`를 적는다. `version`은 날짜 그대로다.
- 이 저장소: 버전 줄(`versionLabel`, `versionFooter`), 링크(`releaseUrl`), 업데이트 알림이 번호를 보인다. 기다리는 새 서비스 워커가 `GET_VERSION`에 빌드 번호도 답한다(`versionReply`). 빌드 번호가 없는 빌드는 세 자리 버전을, 데이터 빌드 번호가 없는 데이터 빌드는 날짜와 해시를 보인다.
- pre-release 태그는 `X.Y.Z.N`이다(ADR-070 §2). 정식 태그는 `X.Y.Z` 그대로다. 태그 이름, 빌드, 배포 검증은 서버 저장소(common-bible-server#25)가 맡는다.

## 확정 · 근거

- **네 자리 숫자**는 사용자가 골랐다(2026-12-05). `X.Y.Z-rc.N`(ADR-052 검토한 대안 5)은 고르지 않았다. 화면의 버전 줄과 pre-release 태그가 같은 글자다.
- **N은 앱 커밋의 수**다(사용자 결정 2026-12-05). pre-release 순번(그 버전의 pre-release 태그를 세는 방식)은 번호가 빠짐없이 이어지지만, 번호가 pre-release를 만들 때 정해져 시험 배포에는 번호가 없고, 같은 커밋의 빌드가 태그가 있는지에 따라 달라진다. 앱 커밋의 수는 커밋 기록에서 정해지므로 같은 커밋을 다시 빌드하면 같은 파일이 나오고, 운영에 배포할 때의 빌드 대조(ADR-052 §4)가 그대로 맞는다. 대신 pre-release 사이에 앱 PR이 여럿 들어오면 번호가 건너뛴다.
- **데이터는 날짜와 그날의 번호**다(사용자 결정 2026-12-05). 날짜 없는 통산 번호는 언제의 데이터인지 알 수 없다. `version`을 `2026.12.05.1`로 바꾸지 않고 `build` 칸을 더한 것은, 운영에 이미 배포된 앱이 날짜 형식 검사에서 그 값을 버리고 해시만 보이기 때문이다. 칸을 나누면 옛 앱은 전처럼 「데이터 2026.12.05-bd18d5e」를 보인다.
- **해시는 화면에서 뺐다.** 번호 옆에 해시를 함께 보이는 안은 줄이 길어져 버렸다(2026-12-05). 해시는 `version.json`의 `app_commit`과 `data-version.json`의 `commit`에 남아 배포 검증과 문제를 좇을 때 쓴다.
- **방향이 바뀐 결정이라 새 ADR-070을 썼다.** ADR-052(§1의 식별자 모양, §4의 태그 이름, 검토한 대안 5)와 ADR-063(§1의 버전 줄과 링크, §2의 「날짜 뒤에 해시」)에는 대체했다는 문장만 더하고 본문과 표는 그대로 두었다. ADR-021과 ADR-064는 결정이 그대로이고 괄호 안의 태그 예만 바뀌어 제자리에서 고쳤다.
- **일부러 고치지 않은 것.** 머지된 원장, `docs/archive/`, 날짜를 단 지난 배포의 기록(`2.2.11-241a395`의 dev 배포, `bible-2.1.0-caf6627`)은 그때의 사실이라 그대로 두었다. 서버의 빌드 폴더 이름(`bible-X.Y.Z-<HEAD 7자>`)은 ADR-070 §5대로 바꾸지 않는다. 워크플로는 주석만 고쳤고, `deploy-prod.yml`의 정식 태그 검사(세 자리만 통과)는 네 자리 태그도 막으므로 그대로다.
- **버전을 올린 커밋을 되돌리면 번호가 1부터 다시 시작한다.** 최종 리뷰에서 임시 저장소로 확인했다. dev에서 버전을 되돌린 적이 없고, 더 옛 커밋부터 세면 번호가 지금 버전 이전의 기록에 따라 달라지므로 코드는 그대로 두었다. ADR-070 §1에 한계로 적고 「버전은 되돌리지 않고 올리기만 한다」를 규칙으로 두었다.
- **전환 순서**(ADR-070 §6). 서버 PR을 머지하면 그 전에 dev에 올린 빌드는 운영에 배포할 수 없다. 다시 빌드한 파일에 `build`가 있어 dev의 빌드와 달라지기 때문이다. 그래서 데이터 `bd18d5e`는 서버 PR을 머지하기 전에 운영에 배포했고, dev에서 확인 중이던 앱 2.3.12(`2.3.12-270b16f`)는 운영에 배포하지 않고 `2.3.12.4`로 다시 올린다(사용자 결정 2026-12-05). 두 PR을 모두 머지하고 GitHub 환경 `dev`의 태그 규칙을 `*.*.*-*`에서 `*.*.*.*`로 바꾼 뒤 첫 pre-release를 만든다. 그 사이에는 pre-release도 시험 배포도 하지 않는다.

## 검증

- `node --test tests/unit/*.test.js`: 2,427건 통과. 빌드 번호가 있을 때와 없을 때, 양의 정수가 아닌 값(`versionFooter`, `versionLabel`, `releaseUrl`, `loadVersion`, `versionReply`)을 본다.
- `npm run typecheck`: 통과.
- e2e(작업 폴더 서버 8138): `tests/e2e/test_settings.py`와 `tests/e2e/test_update_toast.py` 79건 통과. 버전 줄의 번호, 데이터 빌드 번호가 없는 데이터 빌드의 날짜와 해시, 업데이트 알림의 `X.Y.Z.N`과 그 pre-release 링크, 빌드 번호가 없는 새 판의 세 자리 버전과 그 Release 링크를 본다.
- 서버 저장소에서 실제로 빌드해 보았다. 앱 커밋 `270b16f`는 `"build": 3`과 `APP_VERSION "2.3.12.3"`을 냈고, 두 번 빌드한 결과가 파일마다 같았다. 데이터 커밋 `bd18d5e`는 `{"format": 1, "commit": "bd18d5e", "version": "2026.12.05", "build": 1}`을 냈다.
- 서버 저장소의 번호 계산을 실제 기록에 돌려 보았다. 2.2.9부터의 dev 커밋 134개에서 오류가 없었고, 버전마다 번호가 1에서 시작해 늘기만 했다. `9943ccbd`는 `2.3.12.1`, `9623333f`는 `2.3.12.2`, `270b16f6`은 `2.3.12.3`이다. 데이터 저장소의 `5ddedb4`, `85ce2a4`, `77a3d84`, `bd18d5e`는 차례로 `2026.12.03`의 1과 2, `2026.12.04`의 1, `2026.12.05`의 1이다.
- 배포와 pre-release는 하지 않았다. 번호가 보이는 화면은 두 PR을 머지한 뒤의 첫 pre-release에서 실제 기기로 확인한다(ADR-070 §6, `docs/topics/cache-release.md` 「남은 일」).

## 갱신한 문서

- `docs/decisions/070-build-numbers.md`: 상태를 구현 완료로
- `docs/decisions/052-build-ids-and-prereleases.md`: 상태, §1, §4, 검토한 대안 5에 ADR-070이 대체했다는 문장
- `docs/decisions/063-build-ids-everywhere-and-data-version.md`: 상태, §1, §2에 ADR-070이 대체했다는 문장
- `docs/decisions/021-pwa-versioning-content-hash.md`: 배포 사본의 `APP_VERSION` 예
- `docs/decisions/064-release-deploys-prod.md`: pre-release 태그의 예
- `docs/topics/cache-release.md`: 셸 캐시 이름, 배포 빌드의 `build`, 배포 뒤 검증, 버전 줄, 업데이트 알림, 데이터 빌드 번호, 결정에 ADR-070, 남은 일에 전환과 첫 확인
- `docs/architecture.md`: §4.6 셸 캐시 이름, §8 빌드와 배포 검증, 부록 A의 052와 063, ADR-070 줄
- `docs/workflow.md`: 「릴리스」의 pre-release 태그, 빌드 번호, 전환 순서
- `CLAUDE.md`: 릴리스 커밋의 pre-release 이름, 「데이터 수정과 릴리스」의 태그와 전환
- `README.md`: 데이터를 운영에 배포하면 바뀌는 데이터 줄
- `tests/README.md`: `views.test.js`, `helpers.test.js`, `test_settings.py`, `test_update_toast.py`의 설명과 개수, `sw.test.js`의 개수
- 워크플로 `deploy-dev.yml`, `deploy-prod.yml`의 주석, `scripts/release.py`의 docstring, `sw-version.js`의 주석: 빌드 식별자의 형식

## 리뷰 반영

1회차 — PR을 연 뒤의 코드 리뷰(2026-12-05).

- 버전이 비어 있고 빌드 번호만 있으면 업데이트 알림에 「.3」이 보였다. `versionLabel`이 버전이 비면 빈 문자열을 돌려주어, 알림이 전처럼 「최신 버전」을 보인다. 유닛 시험에 그 경우를 더했다.
- dev에서 빌드 번호가 없는 빌드의 링크는 그 버전의 Release로 간다. 옛 태그 `X.Y.Z-<앱 커밋>`으로 링크하는 길은 두지 않았다. ADR-070 §4가 정한 동작이고, 전환 때와 ADR-070 전의 빌드로 dev를 되돌렸을 때만 생긴다.
