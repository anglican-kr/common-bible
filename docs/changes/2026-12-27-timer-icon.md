---
date: 2026-12-27
branch: feat/999-timer-icon
title: "style: 플레이어의 타이머 아이콘을 Phosphor timer로"
pr: 1295
---

## 요약

플레이어의 타이머 칸 아이콘을 초승달(Phosphor `moon`)에서 초시계(Phosphor `timer`, Regular)로 바꿨다(이슈 #999 후속).

- 바뀌는 자리는 둘이고 같은 요소다. 휴대폰 플레이어 시트의 타이머 칸과, 태블릿과 PC의 떠 있는 플레이어에 있는 타이머 알약이다(`audio-sheet.js`의 `.audio-sheet-timer`). 휴대폰의 오디오 바에는 ADR-100 §1부터 타이머 표시가 없다.
- 역할 이름을 `HEADER_ICON_PATHS.moon`에서 `timer`로 바꾸고, 쓰는 곳이 없어진 `ICON_PATHS.moon`을 지웠다.

## 확정 · 근거

- **아이콘은 사용자 결정이다**(2026-12-27). 굵기는 다른 아이콘과 같은 Regular다.
- **경로는 ADR-108 §1의 방식대로 넣었다.** `@phosphor-icons/core` 2.1.1의 `assets/regular/timer.svg` 경로를 `ICON_PATHS.timer`로 옮겼다. `IconName` 형식과 `HEADER_ICON_PATHS`의 형식도 함께 고쳤다.
- **크기와 위치는 그대로다.** `timer`는 위에 꼭지가 있어 그림이 256칸의 8-232칸을 차지하고, 그 가운데가 120칸이다. 휴대폰 시트(1.1rem 상자)에서 그림의 세로 가운데와 「끄기」, 「30:00」 글자의 세로 가운데가 같은 767.1px이다(390px 화면). 그래서 보정을 넣지 않았다. 떠 있는 플레이어의 1.25rem에서도 꼭지와 바늘이 뭉개지지 않는다.
- **버린 모양.** 초승달은 잠들기 전에 켜는 타이머라 고른 모양이었다. 이번 결정으로 뒤집혀 ADR-108 「검토한 대안」에 옮겼다.
- **설계 문서의 옛 문장.** `docs/design/continuous-audio.md` §4에는 휴대폰 바의 타이머 표시와 24칸 선 아이콘의 문장이 남아 있었다. 아이콘 이름을 고치면서, 이 문장들을 대체한 ADR-100 §1과 ADR-108을 그 자리에 적었다. `continuous-audio-stage2-plan.md`는 2단계 계획의 기록이라 그대로 두었다.

## 검증

- 유닛: `node --test tests/unit/*.test.js` 3,813건 통과. 타입 검사 통과. `HEADER_ICON_PATHS`의 시험이 `timer`를 `ICON_PATHS.timer`로 본다.
- e2e: `test_audio_timer.py`, `test_audio_large_player.py` 88건 통과.
- 전후 비교 그림: `common-bible-newdesign/1290b-timer-icon-before-after.png`(시험 데이터. 휴대폰 390px의 시트 타이머 칸과 PC 1280px의 떠 있는 플레이어, 밝은 테마와 어두운 테마, 타이머 꺼짐과 켜짐).
- 실제 아이폰에서는 확인하지 않았다.
- 코드 리뷰(`/code-review high`) 1회: 고칠 버그는 없었다. 문서 지적 2건을 고쳤다. `DESIGN.md`와 `docs/topics/audio.md`의 떠 있는 플레이어 줄에 달이 남아 있던 것, 설계 문서 §4에서 ADR-100이 대체한 바의 줄 둘에 대체 표시가 빠진 것이다.

## 갱신한 문서

- `docs/decisions/108-phosphor-icons.md` §2와 「검토한 대안」
- `docs/topics/design-system.md` 「아이콘」의 표
- `docs/design/continuous-audio.md` §4
- `DESIGN.md`: 플레이어 시트와 큰 화면의 플레이어의 아이콘
- `docs/topics/audio.md`: 큰 화면의 플레이어의 타이머
