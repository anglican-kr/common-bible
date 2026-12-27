---
pr: 1299
date: 2026-12-27
branch: fix/1293-info-ending
title: "fix: 전례독서 ⓘ 안내의 맺음을 「끄세요」, 「켜세요」로 (anglican-kr/common-bible#1293)"
---

## 요약

전례독서 화면의 ⓘ 안내에서 설정 「전례/예식문 보기」를 바꾸는 방법을 알리는 뒤 문장의 맺음을 「끕니다」, 「켭니다」에서 「끄세요」, 「켜세요」로 바꾼다. #1298 PR의 후속이다. 결정은 ADR-059 §2와 ADR-086 §2에 있다.

## 확정 · 근거

- 맺음을 바꾸는 것은 사용자가 정했다(2026-12-27). 사용자는 성무일과 ⓘ 문구를 보고 말했고, 이것으로 성무일과 ⓘ 문구는 #1298 PR의 1안에 이 맺음을 적용한 것으로 확정되었다.
- 같은 설정을 가리키는 같은 틀의 문장이라 세 곳(아침기도와 저녁기도 탭, 낮기도와 밤기도 탭, 감사성찬례 탭)의 여섯 문장을 함께 바꿨다(PM 판단). 앞 문장, 감사성찬례 탭의 주일과 성탄대축일 문구(`always`), 다른 낱말은 그대로다.
- 낮기도와 밤기도 탭의 ⓘ는 글을 바꾸지 않는다고 정한 ADR-068 §4와 ADR-071 §4에 「뒤 문장의 맺음만 세 탭과 같다」는 단서를 달았다.
- 바꾸지 않은 것: 설정 화면의 「…겹칠 때 끕니다.」, 「…디버그 모드를 끕니다.」(다른 화면이라 사용자에게 따로 묻는다), 감사성찬례 예식문 본문(`eucharist-rite.js`), 지난 릴리스의 원장과 릴리스 노트.

## 검증

- 화면 글만 바꾼 변경이라 검사를 가볍게 했다. 그 문장을 그대로 적은 e2e 셋(`test_office_rite.py`의 `test_info_button_opens_and_closes_the_note`, `test_midday_and_compline_have_no_switch`, `test_eucharist_rite.py`의 `test_info_text_follows_the_setting`)을 새 맺음으로 고쳐 돌렸고 모두 통과했다(작업 폴더 서버 8193). 유닛과 타입 검사는 CI에 맡겼다.
- `git grep -nE "예식문 보기’를 (끕|켭)니다"`로 원장 밖에 옛 맺음이 남지 않았음을 확인했다.

## 갱신한 문서

- `docs/decisions/059-daily-office-rite.md` §2: 성무일과 ⓘ 문구를 사용자 결정으로 적고 맺음을 바꿈
- `docs/decisions/086-eucharist-rite.md` §2: 감사성찬례 ⓘ 문구의 맺음
- `docs/decisions/068-compline-tab.md` §4, `docs/decisions/071-midday-tab.md` §4: ⓘ 안내의 맺음만 세 탭과 같다는 단서
