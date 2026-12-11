---
date: 2026-12-11
branch: claude/awesome-bohr-4euznt
pr: 912
title: "refactor: iOS 화면 보정을 상단 바 모듈로 옮기기"
---

## 요약

iOS가 보이는 영역만 옮긴 동안 상단 바와 하단 막대를 보이는 화면에 붙잡는 보정(known-issues §88, §93)을 `tabbar.js`에서 `bars.js`로 옮겼다. 로드맵 「지금」의 일(`topics/design-system.md` 「남은 일」)의 첫 PR이다. 사용자가 보는 동작은 바뀌지 않는다.

- `bars.js`: 순수 함수 넷(`isTextEntry`, `viewportShift`, `layoutSurplus`, `bottomShift`), 그 값을 문서 뿌리에 넣는 `applyViewportShift`, 이벤트 연결을 옮겼다. 하단 막대를 옮긴 길이를 읽는 `bottomBarShift`와 고정 위치의 기준 영역을 재는 `fixedBox`를 더했다.
- `tabbar.js`: dev의 화면 진단은 남기고, 붙잡은 길이와 기준 영역을 `bars.js`에서 읽는다.
- 유닛 시험 16건(순수 함수와 `html.vv-shifted`의 CSS 규칙)을 `tabbar.test.js`에서 `bars.test.js`로 옮겼다(ADR-013, 모듈마다 시험 파일 하나). 새 `bottomBarShift`의 시험 2건을 더했다.

## 확정 · 근거

- **사용자 결정**(2026-12-11): `pending-decisions.md` 1-1에서 「옮긴다」를 골랐다(로드맵 결정 PR #909). PR 두세 개로 나누고, PR마다 실제 아이폰에서 확인한다.
- **Claude 판단**(2026-12-11):
  - 이 PR은 옮기기만 한다. 붙잡지 않던 것(주석 툴팁, 하단 알림 열, 모달과 시트와 그 뒤 가림)까지 보정하는 일은 동작이 바뀌므로 다음 PR에서 범위를 정한다.
  - 기준 영역을 재는 숨은 상자는 처음 잴 때 만든다(`fixedBox`). 전에는 `tabbar.js`를 읽을 때 만들었다. 유닛 시험이 `bars.js`를 가짜 DOM에 그대로 싣기 때문이고, 보정은 `visualViewport`가 있을 때만 시작하므로 가짜 DOM에서는 상자를 만들지 않는다.
  - 보정은 `bars.js`를 읽을 때(이것을 쓰는 모듈보다 먼저) 시작한다. 전에는 `tabbar.js`를 읽을 때 시작했다. 둘 다 첫 화면을 그리기 전이다. 진단 기록의 요청은 보정의 요청보다 뒤에 오므로(먼저 실행된 `bars.js`의 이벤트 처리가 먼저 불린다) 진단 줄은 전처럼 보정을 마친 값을 적는다.
  - `barShift`와 새 `bottomBarShift`는 문서 뿌리의 CSS 변수를 읽는다. 보정이 넣은 값 그대로이고, `barShift`의 기존 시험도 그대로 통과한다.
  - 첫 화면의 십자가를 맞추는 `pre-fetch.js`의 `launchShift`는 옮기지 않는다. 화면을 처음 그리기 전에 `<head>`에서 실행되어야 하는 고전 스크립트이기 때문이다(ADR-019 「예외」).

## 검증

- 유닛 `node --test tests/unit/*.test.js` 2,786개 통과(옮긴 시험 16건과 새 `bottomBarShift` 시험 2건 포함). `npm run typecheck` 통과.
- e2e(8080 포트의 서버): `test_tabbar.py`, `test_audio.py`, `test_settings.py`에서 붙잡기, 하단 막대, 화면 진단의 시험 57개 가운데 56개 통과. 실패한 `test_audio.py::test_portrait_bar_with_timer_keeps_the_timer[320px-24px]`은 이 변경 없이 dev에서도 같이 실패한다. 이 PR과 상관없다.
- 실제 아이폰 확인은 dev 배포 뒤에 한다. 평소의 탭 바와 상단 바, 검색에서 키보드를 띄웠다 내린 뒤의 스크롤, dev의 「화면 진단 정보 복사」를 본다.

## 갱신한 문서

- `docs/topics/routing.md`: 「지금 동작」의 붙잡기 항목에서 코드가 있는 곳을 `bars.js`로 고쳤다
- `docs/topics/design-system.md`: 「지금 동작」의 상단 바 모듈 항목, 「남은 일」의 진행과 남은 것
- `docs/architecture.md`: 모듈 표의 `bars.js`, `tabbar.js` 줄과 파일 빠른 참조
- `docs/topics/liturgical.md`: 「지금 동작」의 판 끌기 항목에서 확대 기준이 있는 곳을 `bars.js`로 고쳤다

## 리뷰 반영

- 1회차(로컬 코드 리뷰, high): 동작의 문제는 없었다. 스크립트 차례, 진단이 읽는 값, 가짜 DOM에서 보정이 시작하지 않는 것을 확인했다. 사소한 지적 셋을 고쳤다.
  - `barShift`의 시험 이름이 아직 `tabbar.js`가 값을 넣는다고 적고 있었다. `applyViewportShift`로 고쳤다.
  - `topics/liturgical.md`가 확대 기준을 `tabbar.js`의 `viewportShift`로 가리켰다. `bars.js`로 고쳤다.
  - 새 `bottomBarShift`에 시험이 없었다. 음수와 양수, 값이 없을 때의 시험 2건을 더했다.
