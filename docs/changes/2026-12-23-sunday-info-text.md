---
date: 2026-12-23
branch: docs/sunday-info-text-1013
pr: 1034
title: "docs: 주일의 ⓘ 안내 문구 확정"
---

## 요약

주일과 성탄대축일의 감사성찬례 탭 ⓘ 안내 문구(ADR-093 §6)를 지금 문구로 확정했다. 「주일과 성탄대축일은 설정과 상관없이 예식문으로 엽니다. 예식문 스위치는 이 날에만 적용됩니다.」다. 화면의 글과 동작은 바뀌지 않고, 「사용자의 결정을 기다린다」고 적은 곳만 고쳤다.

## 확정 · 근거

- **주일의 ⓘ 문구**(사용자 결정 2026-12-23). #1013의 「정할 것」 2에 넣은 임시 문구를 그대로 쓰기로 했다. 이로써 #1013의 「정할 것」 넷을 모두 정했다.
- ADR-086 §2의 이 문장은 「앞 문장을 둔다」로 적혀 있었으나, 코드는 안내 전체를 이 문구로 바꾼다(`buildTabInfo`의 `always`). 코드대로 고쳐 적었다.

## 검증

- 유닛: `node --test tests/unit/*.test.js` 통과(문서 검사 포함). 타입 검사: `npm run typecheck` 통과.
- e2e와 코드 리뷰 반복은 돌리지 않았다. 화면의 글과 동작이 바뀌지 않는다(주석과 문서만).

## 갱신한 문서

- `docs/decisions/093-continuous-month-table-and-sunday-rite.md` §6 「ⓘ 안내」
- `docs/decisions/086-eucharist-rite.md` §2 「ⓘ 단추」
- `docs/design/redesign-screens.md` 「캘린더와 전례독서」: 정하지 않은 것을 정한 것으로 옮김
- `docs/topics/liturgical.md` 「감사성찬례 예식문」
