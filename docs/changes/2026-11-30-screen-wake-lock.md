---
date: 2026-11-30
branch: feat/screen-wake-lock
title: "feat: 화면 꺼짐 방지 설정"
pr: 723
---

## 요약

설정 「모양」 섹션의 맨 아래에 「화면 꺼짐 방지」 스위치를 더했다(ADR-065). 기본값은 끔이다. 켜면 앱이 화면에 보이는 동안 브라우저의 화면 켜 두기(Screen Wake Lock)를 요청해, 독서나 기도 중에 기기의 자동 잠금으로 화면이 꺼지지 않는다. 라벨 옆 ⓘ 단추가 「독서나 기도 중에 화면이 꺼지지 않게 합니다. 배터리를 더 빨리 소모합니다.」를 연다.

- 기기마다 따로 저장하고 동기화하지 않는다(ADR-065 §3).
- 앱이 다시 보이면 다시 요청하고, 거절되면 다음에 화면에서 손을 뗄 때 다시 요청한다(§5).
- 화면 켜 두기 기능이 없는 브라우저에서는 행을 두지 않는다(§4).

## 확정 · 근거

- 사용자가 정한 것(2026-11-30): 앱 전체에 적용하는 설정 하나(성무일과 화면 자동 켜기는 두지 않음), 라벨 「화면 꺼짐 방지」, 기본값 끔, ⓘ 설명 글. 자리는 처음에 「시스템」을 제안했으나, 사용자가 되물어 「모양」으로 정했다. 버린 자리와 까닭은 ADR-065 「검토한 대안」에 있다.
- 다시 요청하는 때를 `pointerdown`이 아니라 `pointerup`으로 했다. HTML 표준에서 터치는 손을 뗄 때 사용자 동작이 되므로, iPhone이 사용자 동작 없는 요청을 거절하더라도 첫 탭에서 받아 준다. 문서의 캡처 단계에서 들어 다른 부품이 전파를 막아도 받는다.
- 세 번째 스위치 행이 생겨, 스위치 만들기와 Enter 처리를 `makeSwitch`로 묶고 「읽던 페이지에서 시작」 등의 토글 행과 「오프라인 저장」 행도 같은 부품을 쓰게 했다. 화면의 동작은 그대로다.
- 아직 확인하지 않은 것: 실제 iPhone 홈 화면 앱에서의 동작. dev 배포 뒤 사용자에게 확인을 부탁한다.

## 검증

- 유닛: `node --test tests/unit/*.test.js` → 2139 통과(이 PR의 추가 14건 포함, 저장 3과 `settings-ui.test.js` 11). `npm run typecheck` 오류 0. 표시 구간에 타입 오류를 일부러 넣어 검사가 잡는지 확인했다.
- e2e: `test_settings.py` 62건 통과(새 시험 7건 포함). 스위치 부품을 묶었으므로 `test_a11y_axe.py`, `test_a11y_keyboard.py`, `test_drive_sync.py`, `test_lectionary_cites.py`, `test_audio.py`도 함께 돌려 여섯 파일 143건을 확인했다. 처음 돌렸을 때 ⓘ 누르는 영역 시험(`test_info_and_close_buttons_have_a_hit_area_wider_than_the_glyph_that_covers_nothing_else`) 하나가 실패했다. 그 시험은 다른 ⓘ 행의 컨트롤을 모두 선택 상자로 보아, 큰 글자에서는 아랫줄로 내려간다고 기대했다. 새 행의 스위치는 320px과 글자 24px에서도 라벨과 같은 줄이라 기대값을 더했고, 다시 돌려 통과했다.
- 헤드리스 Chromium이 실제 요청을 거절함을 확인했다(`NotAllowedError: Wake Lock permission request denied`). 그래서 e2e는 가짜 `navigator.wakeLock`으로 요청과 해제의 차례를 본다.

## 갱신한 문서

- `docs/decisions/065-keep-screen-awake.md`: 새 ADR(구현 완료)
- `docs/decisions/041-settings-structure-and-lectionary-preferences.md`: §1 섹션 표의 「모양」에 이 항목
- `docs/topics/design-system.md`: 「지금 동작」에 화면 꺼짐 방지, 「결정」에 ADR-065
- `docs/architecture.md`: 모듈 표의 `settings-ui.js` 줄, 영속 데이터 표의 `bible-keep-awake`, 부록 A의 ADR-065

## 리뷰 반영

1회차(`/code-review medium --fix`): 세 건을 고쳤다. 리뷰 도구는 시험 없이 고쳤으므로 건마다 시험을 더하고, 고침을 되돌리면 그 시험이 실패하는지 확인했다.

- 같은 기기의 다른 탭에서 끈 설정을 이 탭이 따르지 않아, 이 탭이 다시 보일 때 화면을 켜 두었다. `storage` 이벤트로 저장값을 따른다(ADR-065 §5 표에 한 줄을 더했다). 시험: e2e `test_keep_awake_follows_the_switch_in_another_tab`.
- 브라우저가 풀었다고 표시했지만 「release」 이벤트가 아직 오지 않은 화면 켜 두기를 남아 있다고 보아 다시 요청하지 않을 수 있었다. 시험: 유닛 「브라우저가 이미 푼 잠금은…」.
- 요청이 그 자리에서 예외를 내면 요청 중 표시가 남아 다시 요청하지 않고, 예외가 스위치까지 올라갔다. 시험: 유닛 「요청이 그 자리에서 예외를 내도…」.
