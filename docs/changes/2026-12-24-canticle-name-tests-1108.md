---
date: 2026-12-24
branch: fix/canticle-name-tests-1108
pr: 1121
title: "fix: 실데이터 시험이 성모 마리아 송가의 새 이름도 받기"
---

## 요약

이슈 #1108(사용자 결정 2026-12-24)은 12번 송가의 이름을 「성모송가」에서 「성모 마리아 송가」로 바꾼다. 데이터 저장소 PR anglican-kr/common-bible-data#121이 데이터의 이름을 바꾸는데, 이 브랜치의 실데이터 시험 둘이 옛 이름을 글자 그대로 확인해 그 PR의 호환 검사(`compat-dev`, `compat-main`)가 실패한다. 두 시험이 옛 이름과 새 이름을 모두 받게 고친다. 앱 코드는 바꾸지 않는다.

- `tests/unit/lectionary.data.test.js` 「A3 송가 라벨」: 12번 송가의 이름이 둘 가운데 하나이고, 독서 이름이 그 이름으로 「루가 1:46하-55 (이름)」인지 본다.
- `tests/unit/office-engine.data.test.js` 「예식문 2026-11-26」: 저녁기도 예식문의 송가 제목이 「성모 마리아송가」나 「성모 마리아 송가」인지 본다.

## 확정 · 근거

- **두 이름을 모두 받는다.** 데이터는 앱과 따로 배포되고(ADR-061), 이 브랜치의 데이터 포인터는 옛 데이터다. 데이터 저장소의 호환 검사와 서버의 운영 데이터 배포(`deploy-data.sh promote`)가 이 시험을 새 데이터로 돌리므로, 어느 쪽 데이터로도 통과해야 한다.
- **머지 순서.** 이 PR이 dev에 머지되면 데이터 PR의 `compat-dev`가 통과해 dev.anglican.kr의 데이터 자동 배포가 막히지 않는다. 운영 데이터 배포는 `origin/main`의 시험을 돌리므로, 이 수정이 다음 운영 릴리스로 main에 들어갈 때까지 새 데이터의 운영 배포는 막힌다.
- e2e(`test_lectionary_view.py`, `test_office_rite.py`)에도 옛 이름이 있다. 호환 검사와 PR의 e2e CI(달력, 제목 표시줄과 탭 바)는 이 파일들을 돌리지 않아 고치지 않았다. 데이터 포인터를 새 데이터로 올리는 PR에서 함께 고친다.

## 검증

- 옛 데이터(`803a6b8`, 이 브랜치의 포인터): 두 파일 101개 통과. 전체 유닛 3252개 통과, 타입 검사 통과.
- 새 데이터(anglican-kr/common-bible-data#121의 `7f8a342`): 호환 검사와 같은 목록(`tests/unit/*.data.test.js`, `tests/unit/sw.test.js`) 366개 통과.

## 갱신한 문서

- 없음 — 시험만 바꾸고 동작과 규칙은 그대로다. 이름의 규칙은 `release/3.0`의 ADR-047 §1(anglican-kr/common-bible#1117)에 있다.
