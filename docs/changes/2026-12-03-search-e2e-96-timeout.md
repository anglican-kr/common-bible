---
date: 2026-12-03
branch: fix/search-e2e-96-timeout
pr: 784
title: "fix: 성시 검색 e2e의 건수, e2e가 멈춘 곳 출력"
---

## 요약

- known-issues §96: 성시에서 「주님」을 찾는 e2e(`test_psalter_pages_stay_in_the_psalter`)의 기대 건수를 391건에서 394건으로 고쳤다. 늘어난 3건은 데이터를 고친 결과이고, 그 데이터가 맞다.
- known-issues §102: e2e의 한 시험이 300초를 넘기면 멈춘 곳을 출력하게 했다. pytest에 들어 있는 `faulthandler_timeout`과 멈춰 있는 greenlet의 호출 스택을 출력하는 `conftest.py`의 훅이다. 시험을 끊지는 않아 §102는 열어 둔다.

## 확정 · 근거

- **늘어난 3건**: 시험의 숫자를 적은 #595(앱 `cc26b039`)의 데이터 포인터 `56017c8`과 지금의 `f9a2ce8`에서 `search-lit.json`의 성시 행을 앱 검색 워커와 같은 방식(정규화한 본문에 「주님」이 들어 있는가)으로 세면 391건과 394건이다. 새로 들어간 행은 전례시편 91:2와 134:2, 모세송가 14절이고 빠진 행은 없다.
- **고친 데이터 커밋**: 세 절 모두 데이터 `82c056b`(데이터 저장소 #96, 2026-11-24, 기도서 성무일과 예식 148-191쪽을 옮겨 적은 PR)가 고쳤다. 인쇄본과 정본이 다른 곳을 사용자가 한 곳씩 정했고(2026-11-24), 이 세 절은 정본을 인쇄대로 고친 곳이다. 모세송가 14절은 「주님」의 오자였다.
- **대조**: 옮겨 적은 인쇄본(`liturgical/prayer-book/daily-office/` 172-173쪽의 시편 91편, 174-175쪽의 시편 134편, 184-185쪽의 모세송가)이 지금 정본과 같다. 공동번역 본문(`source/ps.md` 91:2, 134:2, `source/exod.md` 15:18)에서는 같은 자리가 「야훼」이고 절 번호도 같다. 전례시편과 송가는 기도서의 본문이라 공동번역의 「야훼」를 「주님」으로 쓴다. 그래서 데이터는 그대로 두고 시험의 숫자를 고쳤다.
- **멈춘 곳 출력**: `faulthandler_timeout`만으로는 §102와 같은 경우에 시험의 줄이 나오지 않았다. 동기 Playwright는 시험 함수를 greenlet 안에서 돌려, `page.evaluate`가 기다리는 동안 스레드의 호출 스택은 asyncio 이벤트 루프뿐이다. 그래서 같은 시간이 지나면 멈춰 있는 greenlet의 호출 스택도 출력하는 훅을 `conftest.py`에 더했다. greenlet은 Playwright와 함께 설치되어 의존성이 늘지 않는다.
- **300초**: 가장 오래 기다리는 정상 시험은 오프라인 저장의 120초(`test_settings.py`)다. 그 밖의 기다림은 30초 이하이고, 전체 1200건쯤이 13-27분이라 한 건은 평균 1초 안팎이다.
- **설정 파일 자리**: `tests/e2e/pytest.ini`에 둔다. 저장소 맨 위에 두면 데이터 서브모듈에서 `pytest tests/`를 돌릴 때도 그 파일을 읽는다(데이터 저장소에는 pytest 설정 파일이 없다).
- **하지 않은 것**: 시험을 끊는 `pytest-timeout`은 새 의존성이라 더하지 않았다. 필요하면 따로 정한다.

## 검증

- e2e(작업 폴더 서버 8102, Chromium, `tests/`를 복사해 포트를 바꿈): `test_search.py`의 성시 6건 통과. `test_search.py`와 `test_drive_sync.py` 전체 157건 통과(7분, 가장 긴 시험 22초, 멈춘 곳 출력은 나오지 않았다).
- 멈춘 곳 출력: 버린 시험 두 건(4초 `time.sleep`, 8초 기다리는 `page.evaluate`)을 `-o faulthandler_timeout=2`, `5`로 돌렸다. `sleep`은 스레드의 호출 스택에 시험의 줄이 나왔다. `page.evaluate`는 스레드의 호출 스택에는 이벤트 루프만 나왔고, greenlet의 호출 스택에 시험의 `page.evaluate` 줄이 나왔다. 두 건 모두 끊기지 않고 통과했다. 이 시험은 커밋하지 않았다.
- 설정을 읽는 범위: 저장소 맨 위에서 `pytest tests/e2e/…`는 `configfile: pytest.ini`(`tests/e2e`)를, `data/`에서 `pytest tests`는 설정 파일 없이 3809건을 모은다.
- 유닛 `node --test tests/unit/*.test.js`, 타입 검사 `npm run typecheck` 통과.

## 갱신한 문서

- `docs/topics/search.md`: known-issues §96 해소 기록
- `docs/topics/sync.md`: known-issues §102의 멈춘 곳 출력과 남은 할 일
- `docs/known-issues.md`: §96 해소
- `tests/README.md`: e2e의 멈춘 곳 출력과 설정 파일의 자리
