---
date: 2026-12-26
pr: 1267
branch: fix/redraw-keeps-open-window
title: "fix: 동기화가 화면을 다시 그리며 쓰던 창을 닫지 않기"
---

## 요약

성서 목록을 띄운 채 북마크 이름을 쓰는 동안 다른 기기에서 읽던 위치를 받으면, 목록을 다시 그리면서 창이 닫히고 쓰던 이름이 사라졌다. 뒤를 막는 창이 열려 있으면 모두 닫힌 뒤에 다시 그린다(ADR-041 §8).

## 확정 · 근거

- **고치기로 했다**(사용자 지시 2026-12-26). 전에는 그 화면을 보고 있을 때만 생긴다고 보아 그대로 두었다. 지금은 읽던 위치가 책의 링크를 바꾸고(ADR-069 §4) 앱을 보는 동안에도 받기를 되풀이해(ADR-079 §1), 두 기기를 함께 쓰면 쉽게 겪는다. anglican-kr/common-bible#1264 PR의 리뷰에서 다시 드러났다.
- **예외를 넓혔다.** 그 PR은 새 주소 안내가 열려 있을 때만 다시 그리기를 미뤘다. 같은 방법을 뒤를 막는 창 전체에 쓰고, 안내만을 위한 확인(`moveNotice.isOpen`)은 없앤다.
- **큰 화면의 설정과 북마크 주소는 목록만 그린다.** 이 주소들은 라우터가 성서 목록 위에 창을 연다. 창이 닫힌 뒤로 미루면 닫은 창이 다시 열리므로, 창을 둔 채 뒤의 목록만 바로 그린다.
- **뒤를 막지 않는 패널은 전과 같다.** 작은 화면의 달력과 플레이어 시트는 연 채로 다시 그린다.
- **트레이드오프**: 창이 열려 있는 동안 뒤 화면의 링크는 예전 읽던 위치를 가리킨다. 창을 닫으면 바뀐다.

## 검증

- `node --test tests/unit/*.test.js`: 3,281건 통과. `npm run typecheck`: 통과.
- e2e(Chromium): `test_bookmark_edit.py`와 `test_move_notice.py` 28건, `test_drive_sync.py` 60건, 캘린더, 전례독서, 읽기 기록 등에서 다시 그리기와 동기화를 보는 25건, `test_settings.py` 79건 통과.
- 새 시험 하나는 고치기 전에 창이 닫히며 실패하는 것을 먼저 보았다.
- `test_settings.py`의 「오프라인 저장」 줄의 자리를 보는 시험은 anglican-kr/common-bible#1264 PR 뒤로 실패하고 있었다. 숨겨 둔 「새 주소」 줄까지 세었기 때문이다. 화면에 보이는 줄만 세게 고쳤다.
- 실제 두 기기로는 확인하지 않았다.

## 갱신한 문서

- `docs/decisions/041-settings-structure-and-lectionary-preferences.md` §8: 다시 그리는 때
- `docs/topics/sync.md`, `docs/topics/install-a11y.md`: 지금 동작
- `tests/README.md`: 시험 건수
