---
pr: 983
date: 2026-12-16
branch: fix/propers-sheet-scroll-top
title: "fix: 특정문 시트를 늘 맨 위부터 열기"
---

## 요약

「절기에 맞는 다른 …」 시트(ADR-086 §9)가 읽던 자리를 기억해, 영성체후기도 시트를 내려 읽은 뒤 축복문 시트를 열면 내려간 자리에서 열렸다. 시트를 열 때마다 맨 위의 「이 날의 절기」 특정문부터 보이게 고쳤다(이슈 #937).

## 확정 · 근거

- 사용자 요청(2026-12-16): 시트는 읽던 위치를 기억하지 않고, 늘 맨 위에 올라간 그 날 절기의 특정문을 보인다. 다른 자리의 시트로 옮길 때마다 위로 다시 올려야 해 불편했다.
- 원인: 시트를 열기 전, 숨긴 동안(`display: none`)에 본문의 `scrollTop`을 0으로 맞췄다. 숨긴 상자는 스크롤 자리를 바꿀 수 없어 다시 보일 때 앞의 자리가 그대로 남았다. 연 뒤에 맞추고 다음 프레임에 한 번 더 맞춘다(`openPropersSheet`).

## 검증

- e2e `test_propers_sheet_always_opens_at_the_top`: 영성체후기도 시트를 연중주일까지 펼쳐 아래로 내린 뒤 닫고, 축복문 시트와 같은 시트를 다시 열면 `scrollTop`이 0이고 맨 위 특정문이 펼친 채 머리 바로 아래에 있다. 고치기 전에는 894px 내려간 자리에서 열려 실패했다.
- `test_eucharist_rite.py`의 시트 시험 10개 통과(Chromium, 작업 폴더를 띄운 사본).
- `node --test tests/unit/*.test.js`, `npm run typecheck` 통과.

## 갱신한 문서

- `docs/decisions/086-eucharist-rite.md` §9: 시트는 읽던 자리를 기억하지 않는다
