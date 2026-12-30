---
date: 2026-12-30
branch: docs/performance-plan-done
pr: 1356
title: "docs: 성능 개선 계획 마무리"
---

## 요약

성능 개선 계획을 마무리한다. 남은 결정 둘을 하지 않는 것으로 정했고, 계획 문서를 `docs/archive/design/performance.md`로 옮겼다. 앱의 코드는 바뀌지 않는다.

## 확정 · 근거

- **JS를 묶거나 모듈을 늦게 불러오지 않는다**(사용자 결정 2026-12-30). 아이폰이 첫 화면을 0.22초에 그려 줄일 시간이 거의 없다.
- **검색 워커의 메모리를 돌려받지 않는다**(사용자 결정 2026-12-30). 코드를 써서 재 보니 돌려받는 양이 약 22MB였다.
- **계획에 적은 메모리 값이 틀려 바로잡았다.** 검색 직후에만 재어 약 70MB가 앱을 닫을 때까지 남는다고 적었다. 80초 동안 다시 재니 브라우저가 40초쯤 뒤 임시 메모리를 정리했다. `tools/perf/README.md`에 메모리를 잴 때의 주의를 적었다.
- 데이터 저장소와 서버 저장소의 주석과 README에는 문서의 옛 경로가 남아 있다. 이것만 고치려고 데이터와 서버의 변경을 만들지 않고, 그 파일을 다음에 고칠 때 바꾼다(구현하며 정함).

## 검증

- 메모리: 앱의 dev를 로컬에 띄워 Chromium에서 워커를 끝낸 경우와 그대로 둔 경우를 80초씩 나란히 쟀다. 화면을 그리는 프로세스의 값이다.

  | 때 | 그대로 둠 | 워커를 끝냄 |
  | --- | --- | --- |
  | 검색 직후 | 121MB | 120MB |
  | 20초 뒤 | 123MB | 108MB |
  | 40초 뒤부터 | 65MB | 43MB |

- 검색 시간: viamedia.anglican.kr에서 5회의 중앙값. 앱을 연 뒤의 첫 검색 0.19초, 이어서 한 검색 0.02초. CPU를 4배 늦추면 0.44초와 0.07초.
- 문서만 바뀌어 유닛은 문서 검사(`docs-*.test.js`)만 돌렸다.

## 갱신한 문서

- `docs/archive/design/performance.md`: 단계의 상태, 메모리 값 정정, 하지 않는 일
- `docs/decisions/005-search-indexing-strategy.md`, `docs/decisions/019-esm-module-system.md`: 검토한 대안
- `docs/roadmap.md`: 끝난 항목을 지움
- `docs/index.md`, `docs/topics/cache-release.md`, `docs/decisions/077-debug-switch-and-diagnostics.md`: 옮긴 경로
