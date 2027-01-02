---
date: 2027-01-02
branch: fix/reminder-ask-buttons
pr: 1391
title: "feat: 전례독서 알림 화면의 적용할 기기를 스위치로 바꾸고 메뉴의 차례 옮기기 (anglican-kr/common-bible#1215)"
---

## 요약

사용자가 dev.anglican.kr을 써 보고 고쳐 달라고 한 것이다. 「전례독서 알림」 화면의 맨 위 카드에 「이 기기에서 알림 받기」와 「알림 시각을 모든 기기에 적용」 두 스위치를 두고, 화면 아래의 묶음 「시각을 적용할 기기」를 없앤다(설계 `docs/design/prayer-reminders.md` §6.2, §6.3). 프로필 메뉴에서 「전례독서 알림」이 「독서 여정」 위로 간다.

## 확정 · 근거

- 모두 사용자 결정이다(2027-01-02): 「이 기기만」과 「모든 기기」의 단추를 스위치로 바꾸기, 「이 기기에서 알림 받기」 아래에 두기, 묶음의 이름을 「기도와 시각」에서 「알림 시각」으로 바꾸기, 시각 입력 칸의 글자 크기 맞추기, 메뉴의 차례.
- 스위치의 이름 「알림 시각을 모든 기기에 적용」은 Claude가 지었다. 「모든 기기에 적용」만 쓰면 바로 위의 「이 기기에서 알림 받기」와 이어져, 다른 기기의 알림까지 켜는 것으로 읽힌다.
- 물음과 연결 안내가 떠 있는 동안 스위치는 지금의 것(꺼짐)을 보인다. 그동안 또 누르면 물음이 남는다.
- 물음의 「변경」과 「취소」는 확인 창의 단추(`.confirm-btn`)를 쓴다. 전에는 프로필 메뉴의 연결 단추와 설정 줄의 작은 단추여서 모서리와 글자 크기가 달랐다. 포커스 테두리는 키보드로 눌렀을 때만 그린다.
- 시각 입력 칸의 글자는 16px이었다. iOS가 작은 입력 칸을 누를 때 화면을 키우는 것을 막으려던 값이나, 이 앱은 `maximum-scale=1.0`이라 키우지 않는다. 같은 크기의 선택 상자를 설정 화면에서 이미 쓴다. 아이폰에서 확인할 것.

## 보안 리뷰

Antigravity CLI의 Neon 모델(노력 high)로 했다. 판정은 「머지 가능」이고 찾은 문제가 없다.

## 검증

- 유닛 `node --test tests/unit/*.test.js` 4,007개와 타입 검사 통과.
- e2e `test_reminders.py` 60개(다섯을 더함), `test_profile_menu.py` 32개, `test_reading_stats.py`의 메뉴와 화면 5개 통과. 폭 320px와 390px, 큰 화면의 팝오버를 그림으로 확인했다.

## 갱신한 문서

- `docs/design/prayer-reminders.md` §6.2, §6.3, `docs/topics/reminders.md`, `docs/decisions/109-prayer-reminders-web-push.md` §7, `docs/decisions/092-profile-menu-and-settings-list.md` §2, `tests/README.md`
