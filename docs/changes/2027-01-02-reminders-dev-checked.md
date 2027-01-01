---
date: 2027-01-02
branch: docs/reminders-dev-checked
pr: 1388
title: "docs: 전례독서 알림의 dev 설치와 아이폰 확인 적기 (anglican-kr/common-bible#1215)"
---

## 요약

전례독서 알림 서비스를 dev.anglican.kr의 서버에 설치했고(설계 `docs/design/prayer-reminders.md` §14의 3단계), 사용자가 실제 기기에서 확인했다(6단계의 일부). 로드맵과 정리 층의 문서를 지금 상태에 맞춘다. 코드는 바꾸지 않았다.

## 확정 · 근거

- 사용자가 아이폰에서 알림 받기, 「모든 기기」, 로그아웃을 확인했다(2027-01-02).
- 서버의 기록에서 본 것은 알림 1건을 Apple의 푸시 서비스가 받은 것, 구독 둘 가운데 하나는 그룹의 시간표를, 하나는 따로 된 시간표를 쓰는 것이다. 함께 쓰는 시각에 두 기기가 모두 알림을 받는 것과 로그아웃한 뒤에 알림을 받는 것은 아직 기록에 없어 남은 일로 적었다.
- 설치의 기록과 서버에서 확인한 격리는 서버 저장소에 있다.

## 검증

- 유닛 `node --test tests/unit/docs-*.test.js` 통과.
- 코드를 바꾸지 않아 나머지 유닛과 e2e는 돌리지 않았다.

## 갱신한 문서

- `docs/roadmap.md`, `docs/topics/reminders.md`의 남은 일
- `docs/design/prayer-reminders.md`의 상태와 §14, `docs/decisions/109-prayer-reminders-web-push.md`의 상태
