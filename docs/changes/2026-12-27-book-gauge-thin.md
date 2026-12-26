---
date: 2026-12-27
branch: style/book-gauge-thin
title: "style: 성서 목록의 읽기 진도 선을 2px로 가늘게"
pr: 1280
---

## 요약

성서 목록의 읽기 진도 선(ADR-099 §5, 이슈 #1134)을 3px에서 2px로 줄였다. 줄의 1px 선 위로 올라온 높이(`--book-gauge-rise`)를 2px에서 1px로 바꿨다. 아래 1px은 진하고, 올라온 1px은 위로 갈수록 옅어진다. 고대비 모드(`forced-colors`)의 선은 3px 그대로다.

## 확정 · 근거

- 사용자가 다 읽은 책의 선이 너무 굵다며 가늘게 하라고 했다(2026-12-27).
- 2px은 PM의 기본값이라 사용자 확인을 기다린다. 비교 그림은 디자인 작업 폴더의 `book-gauge-thickness-light.png`, `book-gauge-thickness-dark.png`다. 휴대폰 390px, 기기 배율 3으로 지금 3px, 2px, 1px을 나란히 그렸다. 2px도 지금보다 분명히 가늘다. 1px은 위쪽의 옅어지는 부분과 둥근 끝이 없어지고, 바탕 선과 굵기가 같아져 색으로만 구별된다.
- 이어진 선, 수묵의 농담(사용자 결정 2026-12-24)과 농담을 계산하는 `bookGaugeImage`는 바꾸지 않았다. 둥근 끝의 세로 반지름과 세로 마스크는 `--book-gauge-rise`를 따르므로 함께 1px이 된다.
- 고대비 모드는 굵기로 읽은 곳을 알리므로, 그 블록에서 올라온 높이를 2px로 둬 3px을 지킨다. 고치기 전에는 높이가 평소 값을 따랐으므로, 고대비 블록에 값을 따로 두지 않으면 함께 2px이 될 뻔했다.

## 검증

- 유닛 `node --test tests/unit/*.test.js`가 모두 통과했다.
- e2e `tests/e2e/test_book_list.py` 21개가 통과했다(작업 폴더의 사본, 포트 8395). 선의 높이 확인을 2px로 고치고, 고대비 모드의 높이가 3px인지 보는 확인을 더했다.
- 기기 배율 1, 2, 3에서 룻기(다 읽음)의 오른쪽 끝과 창세기(40%)의 풀리는 끝을 12배로 키워 보았다. 배율 1에서도 올라온 줄은 옅은 한 화소이고, 끝의 둥글림과 풀림이 깨지지 않는다.
- 전체 e2e는 돌리지 않았다. CSS 값 하나만 바뀌었다.

## 갱신한 문서

- `docs/decisions/099-chapter-steps-picker-book-list.md`: 상태 줄, §5 바탕 선과 짙은 선의 굵기, 검토한 대안 둘
- `DESIGN.md`: 성서 목록의 줄 항목의 솟은 높이
- `docs/topics/routing.md`: 성서 목록의 선 설명

## 리뷰 반영

- 1회차(`/code-review high --fix --include-pre-existing --include-nits`): important 0건. 사소한 지적 하나(ADR-099 「검토한 대안」의 반원 안에 남은 옛 굵기 숫자)를 고쳤다. important가 없어 한 번으로 마쳤다.
