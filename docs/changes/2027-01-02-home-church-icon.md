---
date: 2027-01-02
branch: feat/home-church-icon
pr: 1395
title: "feat: 홈의 가까운 교회 찾기를 누르면 늘어나는 아이콘 단추로 바꾸기 (anglican-kr/common-bible#960)"
---

## 요약

홈 히어로의 「가까운 교회 찾기」를 핀 아이콘만 있는 원형 단추로 바꾼다. 누르면 왼쪽으로 늘어나 이름을 보이고, 0.3초쯤 뒤에 찾기 화면으로 간다(ADR-111 §8).

## 확정 · 근거

- 아이콘만 두는 것, 누르면 왼쪽으로 늘어나며 이름을 보이는 것, 늘어난 모양이 알약인 것은 사용자 결정이다(2027-01-02).
- 마우스를 올리거나 키보드로 포커스를 주어도 늘어난다(Claude 판단). 아이콘만으로는 큰 화면에서 무엇인지 알기 어렵다. 스크린 리더가 읽는 이름은 그대로다.
- 좁은 화면에서 늘어날 자리가 모자라면 그동안 날짜를 숨긴다. 동작 줄이기를 켠 기기에서는 늘어나지 않고 바로 간다.
- 글이 들어가는지 재어 숨기던 코드(`fitChurchButton`)는 필요 없어져 지웠다.

## 보안 리뷰

Antigravity CLI의 Neon 모델(노력 high)로 두 번 했다. 첫 번째에서 나온 4건을 재현하는 시험을 쓰고 고쳤고, 두 번째 판정은 「머지 가능」이다. 늘어나는 0.3초 동안 다른 것을 누르거나 뒤로 가거나 앱을 내려도 나중에 찾기 화면이 저절로 열리던 것, 여러 번 누르면 방문 기록이 둘 쌓이던 것, 누르는 영역이 42px이던 것이다. 그 뒤에 글의 줄 높이(CSS 한 줄)만 더 고쳤다.

## 검증

- 유닛 `node --test tests/unit/*.test.js` 4,041개와 타입 검사 통과.
- e2e: `test_church_finder.py`에서 단추를 다루는 19개 통과(15개를 더함). `test_church_finder.py`, `test_home.py`, `test_home_refresh.py`, `test_week_line.py`, `test_church_map.py`, `test_a11y_axe.py` 233개 가운데 231개 통과, 1개 건너뜀. 실패한 `test_reading_places_fade_at_the_side_with_more_cards`(tablet)는 단독으로 통과하고, 열 개를 동시에 돌리면 이 변경이 없는 코드에서도 두 번 실패한다.
- 늘어나는 과정을 폭 320px와 390px, 다크에서 찍어 보았다. 아이콘과 글의 세로 가운데는 본고딕에서 0.12px 차이로 전과 같다. 줄 높이가 1이면 글꼴에 따라 글의 윗부분이 잘려 1.4로 늘렸다.
- 실제 기기에서는 확인하지 않았다.

## 갱신한 문서

- `docs/decisions/111-church-finder.md` §8과 「검토한 대안」, `docs/decisions/090-home-tab-and-navigation.md`, `docs/design/church-finder.md` §9.1, `DESIGN.md` §5, §7
