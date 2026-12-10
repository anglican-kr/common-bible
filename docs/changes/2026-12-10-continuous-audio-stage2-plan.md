---
date: 2026-12-10
branch: docs/continuous-audio-stage2-plan
pr: 887
title: "docs: 오디오 연속 재생 2단계 구현 계획"
---

## 요약

ADR-073의 2단계(단순한 오디오 바, 플레이어 시트, 타이머)를 만드는 계획을 쓴다(`docs/design/continuous-audio-stage2-plan.md`). 작업 일곱을 PR 셋(바와 시트, 타이머, 마무리와 dev 머지)으로 묶었다. 이 PR은 dev에서 다시 딴 프로젝트 브랜치 `feat/continuous-audio`로 간다(설계 §6).

## 확정과 근거

- 1단계는 실제 아이폰에서 확인을 마쳤다(#886). 설계 §6대로 프로젝트 브랜치를 dev에서 다시 딴다.
- 계획을 쓰며 정한 것(Claude 판단):
  - 시트는 다른 시트와 같은 도우미(`createOverlay`, `attachSheetDrag`)로 만든다. 이 도우미로 만든 시트는 열려 있으면 화면 옮기기를 미루고(`window.userBusy`가 `anyOverlayShown`을 본다), 라우터가 화면을 바꿀 때 닫힌다(`closeAllOverlays`). 설계 §3과 §4는 시트를 하던 일에서 빼고 넘어갈 때 열어 두라고 하므로 `createOverlay`에 옵션 `followsAudio`를 더한다. 자동 업데이트는 시트가 열려 있으면 지금처럼 다시 불러오지 않는다.
  - 시트는 뒤를 막지 않는다(가림막 없음, 인용 시트와 같다). 화면이 소리를 따라 다음 장으로 옮기는 것을 시트 뒤로 볼 수 있다.
  - 타이머와 소리 경로는 새 모듈 `audio-timer.js`에 두고 재생 모듈만 부른다. 재생 모듈은 이미 900줄에 가깝다. 화면 모듈은 재생 모듈의 `setSleepTimer`로 맞춘다. 재생 기록(`PLAY_LOG`)은 재생 모듈에 있으므로 타이머의 일도 거기서 적는다.
  - 바의 남은 분은 내림하되 1분 아래도 「1분」이다. 설계 §4의 시안이 「28:41」과 「28분」을 함께 보인다.
  - 소리 줄이기는 타이머를 고를 때와 다시 재생할 때마다 남은 시간으로 다시 맞춘다(`fadePlan`). 일시정지한 동안에도 시간을 세므로(설계 §3) 고를 때 한 번 정한 일정만으로는 멈췄다 다시 재생한 경우를 맞추지 못한다.
  - 넘어간 장의 mp3를 받지 못한 안내에 장 이름을 넣는 일(known-issues §118)을 2단계에 넣는다. §118에 그렇게 정해 두었다.
  - 설계 §4가 정하지 않았던 화면의 글은 사용자가 정했다(2026-12-10). 기능과 화면의 글 모두 「잠들기 타이머」 대신 「타이머」이고, 알림은 「타이머가 끝나 재생을 멈췄습니다.」, 「타이머를 30분으로 맞췄습니다.」, 「타이머를 껐습니다.」, 넘어간 장의 안내는 「창세기 3장 오디오 파일을 준비 중입니다.」다. 같은 경우의 오프라인 안내(「창세기 3장은 인터넷에 연결하면 들을 수 있습니다.」)만 가안이다. ADR-073, 설계 문서, 주제 문서와 `docs/index.md`, `docs/architecture.md`의 「잠들기 타이머」도 「타이머」로 고쳤다. 앞의 두 알림은 화면에 보이지 않고 스크린 리더만 읽는다.
- 설계 §6이 지우라고 한 dev의 오디오 시험 화면은 #870에서 이미 지웠다.
- **바를 누르면 올라오는 창은 「플레이어 시트」다**(사용자 교정 2026-12-10). ADR-073과 설계 문서가 「플레이어 판」이라고 썼으나, 이 앱은 아래에서 올라오는 창을 「시트」(작은 화면의 바텀 시트, 큰 화면의 사이드 패널)라 부르고, 「판」은 상단 바 아래로 내려오는 판(`.drop-panel`)의 이름이다. ADR-073, 설계 문서, 이 계획의 「판」을 「시트」로 고치고 `docs/writing.md` 「용어」에 적었다. 머지된 원장의 「판」은 그대로 둔다.

## 검증

- 문서만 바꿨다. `node --test tests/unit/docs-*.test.js`가 통과했다.
- 계획의 이름(`createOverlay`, `anyOverlayShown`, `closeAllOverlays`, `replaceRoute`, `userBusy`, `HEADER_ICON_PATHS`, `headerIcon`, `assert_sheet_close_button`, 바꿀 e2e의 이름)은 dev `9bb01d5`의 코드에서 확인했다. Playwright(Python 1.60)는 `page.clock`을 쓸 수 있다.

## 갱신한 문서

- `docs/design/continuous-audio-stage2-plan.md`: 새 구현 계획.
- `docs/index.md`: 오디오 줄의 「함께 볼 것」에 2단계 구현 계획을 더했다.
- `docs/decisions/073-continuous-audio.md`, `docs/design/continuous-audio.md`: 「플레이어 판」을 「플레이어 시트」로, 「잠들기 타이머」를 「타이머」로. 설계 §4에 정한 알림과 안내의 글.
- `docs/topics/audio.md`, `docs/architecture.md`: ADR-073의 제목.
- `docs/writing.md`: 「용어」에 「판」 대신 「시트」.
