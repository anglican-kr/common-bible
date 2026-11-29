---
pr: 697
date: 2026-11-29
branch: fix/offline-save-skip-daily-office
title: "fix: 오프라인 저장이 아직 쓰지 않는 성무일과 예식문을 받지 않게"
---

## 요약

오프라인 저장(ADR-045 §1)은 앱이 아직 쓰지 않는 파일을 받지 않는다. 그 목록에 성무일과 독서표(`office-readings.json`)만 있어서, 데이터 저장소 #96이 더한 성무일과 예식문(`lectionary/daily-office.json`, 88,343바이트)을 받고 있었다. 목록에 예식문을 더했다.

- `js/offline-save.js`의 `UNUSED`에 `lectionary/daily-office.json`을 더했다.
- 유닛(`offline-save.test.js`)의 크기 목록에 그 파일을 넣고 받지 않는지 본다. e2e(`test_settings.py`)는 실제 크기 목록에서 두 파일을 빼고 견준다.

## 확정 · 근거

- 앱 dev와 main의 `js/`, `sw.js`에 `daily-office.json`을 읽는 코드가 없다(2026-11-29 확인). 그 파일은 #96의 데이터 커밋부터 크기 목록(`bible-sizes.json`)에 있고, dev와 운영의 데이터(`e123d73`)에 나가 있다.
- 이미 받은 기기의 사본은 지우지 않는다. 쓰이지 않을 뿐이고, 성무일과 화면을 만들면 다시 쓴다. 저장한 크기(`savedBytes`)는 받을 목록에 있는 파일만 세므로 화면의 숫자에는 들어가지 않는다.
- `docs/topics/cache-release.md`의 크기 표는 그대로다. 표는 그 파일이 생기기 전의 데이터(`56017c8`)에서 잰 값이고, 뺀 파일 이름만 더 적었다.
- 데이터 저장소 #97이 그 파일의 배정표 키 이름을 바꾸지만 형식 번호(`data-version.json`)는 올리지 않는다(사용자 결정 2026-11-29). 읽는 앱이 없어서다.

## 검증

- `node --test tests/unit/*.test.js`: 2020 통과. `data/`는 데이터 저장소 #97 브랜치(`ed96cbd`)로 두고 돌렸다. `offline-save.test.js`는 고치기 전 코드에서 3건이 실패한다.
- `npm run typecheck`: 오류 0건.
- e2e: `test_settings.py`의 `test_offline_save_saves_every_file_of_the_size_list` 한 건 통과(작업 폴더의 서버, 포트 8093, 같은 데이터). 나머지 e2e는 돌리지 않았다. 바뀐 것이 받을 파일의 목록 하나다.

## 갱신한 문서

- `docs/decisions/045-offline-save.md`: §1의 빼는 파일에 예식문
- `docs/topics/cache-release.md`: 「오프라인 저장」의 빼는 파일과 크기 표의 줄 이름
- `docs/design/daily-office.md`: §8 구현 차례의 오프라인 저장 줄(예식문은 이미 뺐고, 예식문 화면을 만들 때 더한다)

## 리뷰 반영

- 1회차(자체 리뷰): 설계 문서 §8이 이 일을 남은 일로 적고 있어 고쳤다. 저장한 크기 유닛에 예식문 사본을 더했다. ADR-045 §1과 코드 주석의 다시 더하는 때를 설계 문서의 차례(독서표는 엔진, 예식문은 예식문 화면)에 맞게 「각각 그 파일을 읽는 기능을 만들 때」로 고쳤다.
