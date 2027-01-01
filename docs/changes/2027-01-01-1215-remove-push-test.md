---
date: 2027-01-01
branch: chore/remove-push-test
pr: 1383
title: "chore: 알림 시험 단추 지우기 (anglican-kr/common-bible#1215)"
---

## 요약

전례독서 알림 1단계(설계 `docs/design/prayer-reminders.md` §14)의 아이폰 확인을 마쳐, #1381 PR에서 dev 주소의 설정 「디버그 모드」에 둔 「알림 시험」 줄과 그 코드를 지운다. 서버의 알림 서비스를 구현하며 달라진 것도 설계 §8에 맞춘다.

## 확정 · 근거

- 사용자의 아이폰에서 앱을 완전히 닫은 때, 뒤로 보낸 직후, 뒤로 보내고 몇 시간 지난 때의 세 경우 모두 알림을 누르면 그 기도가 열렸다(2027-01-01 사용자 확인).
- 서버의 알림 서비스를 구현하며 달라진 것을 설계 §8에 맞췄다. 보낸 기록을 적는 때, 비어 버린 시간표를 바로 지우는 것, 시차의 단위, 답하지 않는 푸시 서비스를 건너뛰는 것이다. 까닭은 서버 저장소의 설계 §14에 있다.
- 시험판은 결과를 받으면 지우기로 한 코드라 남기지 않는다.

## 검증

- `node --test tests/unit/*.test.js`: 3913개가 통과했고 실패와 건너뜀은 없다.
- `npm run typecheck`와 `prose.py lint --changed origin/dev`: 통과.
- e2e `test_settings.py -k debug`: 8개가 통과했다.
- `css/style.css`, `js/app/settings-ui.js`, `sw.js`, `docs/topics/cache-release.md`, `tests/e2e/test_settings.py`는 #1381 PR 앞의 내용과 같다.

## 갱신한 문서

- `docs/design/prayer-reminders.md` §14: 1단계의 결과를 고치고 시험판 항목을 지움. 머리말의 상태, §3, §10.3도 맞춤
- `docs/design/prayer-reminders.md` §8.2-§8.4: 서버의 구현과 맞춤
- `docs/writing.md` 「용어」: 정보의 유출과 시스템의 침해를 표준 용어로 쓰게 함. 설계 문서와 ADR-109의 표현도 고침
- `docs/roadmap.md`: 아이폰 확인을 마친 것으로 고침
- `docs/topics/cache-release.md`: 소유 코드에서 `js/app/push-test.js` 지움
