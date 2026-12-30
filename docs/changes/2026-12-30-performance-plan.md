---
date: 2026-12-30
branch: docs/performance-plan
pr: 1351
title: "feat: 성능 개선 계획과 여는 시간 측정"
---

## 요약

앱을 여는 시간과 화면을 바꾸는 시간을 줄이는 계획(`docs/design/performance.md`)을 두고, 그 0단계로 시간을 재는 방법을 만들었다. PC에서는 `tools/perf/`가 운영과 같은 조건(HTTP/2, 압축, 서비스 워커, 느린 네트워크와 CPU)으로 재고, 아이폰에서는 설정 「디버그 모드」의 「보내기」가 진단 정보에 앱을 연 데 걸린 시간을 한 줄 담는다.

## 확정 · 근거

- 사용자 결정(2026-12-30): 런치 스크린이 옅어지는 시간은 바꾸지 않는다. 일부러 고른 길이다. 나머지 단계는 진행한다.
- 번들러는 아이폰에서 잰 값을 보고 정한다. 지금 들이지 않는 까닭과 시험한 결과는 계획의 §3에 있다.
- 진단 정보에 더한 줄에는 시간, JS 파일의 수, 연 방법(새로 엶, 다시 불러옴), 서비스 워커가 있는지만 담는다. 읽던 화면이나 주소는 담지 않는다. 동의 창과 개인정보 처리방침이 알리는 「화면의 동작 기록」에 해당해 그 글은 바꾸지 않았다(구현하며 정함).

## 검증

- 유닛: `diagnostics.test.js`에 시작 시간 줄의 시험 둘을 더했다. `node --test tests/unit/*.test.js` 3843개와 `npm run typecheck`가 통과했다.
- e2e: `test_settings.py`에서 디버그 모드와 진단 정보의 시험 9개가 통과했다. 화면을 그리는 코드는 바꾸지 않아 다른 파일은 돌리지 않았다.
- `tools/perf/`로 3.0.4의 배포 사본을 쟀다. 값은 계획의 §2에 있다.
- 아이폰에서 진단 정보에 이 줄이 나오는지는 dev.anglican.kr에 배포한 뒤 확인한다.

## 갱신한 문서

- `docs/design/performance.md`: 새 설계 문서
- `docs/roadmap.md`: 「지금」에 성능 개선
- `docs/decisions/077-debug-switch-and-diagnostics.md`: §4와 §5에 시작 시간
- `docs/topics/design-system.md`: 「보내기」가 담는 것
- `docs/index.md`, `docs/workflow.md`, `README.md`: 새 문서와 도구
