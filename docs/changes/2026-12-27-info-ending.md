---
pr: 1299
date: 2026-12-27
branch: fix/1293-info-ending
title: "fix: 전례독서 ⓘ 안내의 문구를 사용자가 정한 문장으로 (anglican-kr/common-bible#1293)"
---

## 요약

전례독서 화면의 ⓘ 안내 문구를 사용자가 정한 문장으로 바꾼다. 「예식문 스위치는」이 「이 스위치는」으로, 「설정의」가 「설정에서」로, 「끕니다」, 「켭니다」가 「끄세요」, 「켜세요」로 바뀐다. #1298 PR의 후속이다. 결정은 ADR-059 §2와 ADR-086 §2에 있다.

## 확정 · 근거

- 사용자가 글자 그대로 정한 것은 아침기도와 저녁기도 탭에서 설정이 켜져 있을 때의 문장 하나다(2026-12-27). 「이 스위치는 이 날에만 적용됩니다. 늘 시편과 독서만 보려면 설정에서 ‘전례/예식문 보기’를 끄세요.」 처음에는 맺음만 바꾸라는 지시였고, 같은 날 문장 전체를 받았다. 이것으로 성무일과 ⓘ 문구가 확정되었다.
- 같은 설정을 가리키는 같은 틀의 문장 여섯에는 PM이 같은 세 가지를 적용했다(2026-12-27). 아침기도와 저녁기도 탭의 꺼져 있을 때, 감사성찬례 탭의 켬, 끔, 주일과 성탄대축일(`always`), 낮기도와 밤기도 탭의 켬, 끔이다. 낮기도와 밤기도 탭은 앞 문장을 그대로 두고 뒤 문장만 바꿨다. ADR과 코드 주석에 둘을 구별해 적었다.
- 낮기도와 밤기도 탭의 ⓘ는 글을 바꾸지 않는다고 정한 ADR-068 §4와 ADR-071 §4에 「뒤 문장만 세 탭과 같다」는 단서를 달았다. 주일과 성탄대축일 문구를 정한 ADR-093 §6에도 바뀐 낱말을 적었다.
- 바꾸지 않은 것: 설정 화면의 「…겹칠 때 끕니다.」, 「…디버그 모드를 끕니다.」(다른 화면이라 사용자에게 따로 묻는다), 감사성찬례 예식문 본문(`eucharist-rite.js`), 지난 릴리스의 원장과 릴리스 노트.

## 검증

- 화면 글만 바꾼 변경이라 검사를 가볍게 했다. 그 문장을 그대로 적은 e2e 넷(`test_office_rite.py`의 `test_info_button_opens_and_closes_the_note`, `test_midday_and_compline_have_no_switch`, `test_eucharist_rite.py`의 `test_info_text_follows_the_setting`, `test_sunday_opens_the_rite_with_readings_only`)을 새 문구로 고쳐 돌렸다(작업 폴더 서버 8193). 유닛과 타입 검사는 CI에 맡겼다.
- `git grep -nE "예식문 보기’를 (끕|켭)니다|예식문 스위치는 이 날|설정의 ‘전례/예식문 보기’를"`로 원장 밖에 옛 문구가 남지 않았음을 확인했다.

## 갱신한 문서

- `docs/decisions/059-daily-office-rite.md` §2: 성무일과 ⓘ 문구를 사용자 결정으로 적고, 사용자가 정한 문장과 PM이 맞춘 문장을 구별
- `docs/decisions/086-eucharist-rite.md` §2: 감사성찬례 ⓘ 문구(PM이 같은 틀로 맞춤)
- `docs/decisions/093-continuous-month-table-and-sunday-rite.md` §6: 주일과 성탄대축일 문구의 「이 스위치는」
- `docs/decisions/068-compline-tab.md` §4, `docs/decisions/071-midday-tab.md` §4: ⓘ 안내의 뒤 문장만 세 탭과 같다는 단서
- `docs/topics/liturgical.md`, `docs/design/redesign-screens.md`: 문구의 재진술
