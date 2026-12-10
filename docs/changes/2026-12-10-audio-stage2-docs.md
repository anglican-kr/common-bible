---
date: 2026-12-10
branch: feat/audio-stage2-docs
pr: 890
title: "docs: 연속 재생 2단계의 문서 마무리"
---

## 요약

오디오 연속 재생 2단계의 세 번째 PR이다(계획 `docs/design/continuous-audio-stage2-plan.md`의 작업 7). PR 1 #888(바와 플레이어 시트)과 PR 2 #889(타이머)가 「지금 동작」을 이미 적었고, 이 PR은 그 밖의 정리 층을 맞춘다. ADR-073을 구현 완료로 두고, 2단계의 실제 아이폰 확인 항목을 known-issues §125로 연다. 코드는 바꾸지 않았다.

## 확정과 근거

- **ADR-073은 「구현 완료(2026-12-10)」다.** 2단계의 아이폰 확인은 남았지만 결정한 것은 모두 만들었다. 확인할 것은 known-issues §125에 두고 상태 줄에서 가리킨다. 설계 문서 `continuous-audio.md`는 그 확인이 끝날 때까지 `design/`에 둔다.
- **아이폰 확인은 번호 하나에 항목 목록으로 적는다.** 1단계의 확인(known-issues §119)과 같은 방식이다. 항목은 설계 §6 「실제 아이폰에서 볼 것」의 2단계 몫에 셋을 더했다. 타이머로 멈춘 뒤 잠금 화면의 다음 장 단추로 재생하는 경우, 멈춘 뒤에도 닫지 않는 소리 경로가 잠금 화면의 재생 정보와 다른 앱의 소리에 주는 영향, 시트를 가장 낮게 끌어 놓았을 때와 가로 화면에서 단추가 홈 표시줄과 겹치는지다. 소리가 나지 않는 경우가 하나라도 있으면 설계 §8의 「바꾸는 규칙」대로 ADR 개정부터 한다.
- **녹음 길이가 흔들리는 mp3(known-issues §105의 「확인할 것(녹음 길이)」)는 §125에 넣지 않았다.** 설계 §6의 목록에는 있지만 2단계에서 바뀐 것과 상관이 없다.
- **`tests/README.md`의 시험 수는 모두 다시 셌다.** e2e 합계(1338)와 유닛 합계(2640)는 이 작업 전부터 실제와 달랐다. 북마크 대화상자의 높이를 보는 `test_bookmark_dialog_height.py`(#787)는 표에 줄이 없었다. 2단계가 바꾼 파일의 줄은 이미 맞았고, 다른 파일 열두 줄이 달랐다.
- **`docs/topics/audio.md`는 나누지 않았다.** 200줄을 넘지만 이 PR에서는 §125의 절만 더했다.

## 검증

- `node --test tests/unit/docs-*.test.js`: 23 통과. `node --test tests/unit/*.test.js`: 2726 통과. `npm run typecheck`: 통과.
- 시험 수: `pytest --collect-only -q tests/e2e/`는 49파일 1539건, `node --test`는 60파일 2726건(파일마다 센 수도 같다).
- `tools/prose/prose.py lint --changed origin/feat/continuous-audio`: 새로 쓴 줄에 지적 없음.
- e2e(설계 §6, 오디오 바를 찾는 다른 파일): `test_navigation.py`, `test_reading_progress.py`, `test_search.py`, `test_liturgical_lazy_load.py`, `test_tabbar.py`, `test_settings.py`의 364건을 PR 1과 PR 2의 코드 위에서 돌려 361건이 통과했다(11분 21초). 실패한 3건 가운데 `test_reading_progress.py`의 축하 시험 둘은 시험이 `data/books.json`을 실행한 폴더 기준으로 여는데, 작업 폴더용 실행 스크립트가 다른 폴더에서 돌려 파일을 찾지 못한 것이다. 스크립트를 고쳐 다시 돌리니 통과했다. `test_search.py`의 `test_unknown_book_leaves_no_recent_before_the_alias_map_loads`는 전부터 때에 따라 흔들리는 시험이고(원장 2026-11-21, 2026-12-02, 2026-12-03), 따로 돌리니 통과했다.

## 갱신한 문서

- `docs/decisions/073-continuous-audio.md`: 상태를 구현 완료로, 2단계의 아이폰 확인은 known-issues §125.
- `docs/decisions/030-morphing-tab-bar.md`: §5의 「ADR-073 §5가 대체했다」에 구현 날짜.
- `DESIGN.md`: 구성 요소 표의 오디오 바와 플레이어 시트, 바텀 시트 줄의 `#audio-sheet`, 테마색과 `--accent`를 쓰는 오디오의 곳, 가로 화면의 오디오 바 규칙.
- `docs/architecture.md`: 모듈 수, 로드 방식, 모듈 표의 `audio-sheet.js`와 `audio-timer.js`, `overlay.js`의 `followsAudio`, 파일 빠른 참조, ADR 인덱스의 073 줄.
- `docs/topics/routing.md`: 소리를 따라 화면을 옮길 때(`replaceRoute`) 플레이어 시트를 닫지 않는다.
- `docs/topics/audio.md`: 「남은 일」에 known-issues §125, 「타이머」의 아이폰 확인 줄이 그 번호를 가리킨다.
- `docs/known-issues.md`: §125.
- `docs/design/continuous-audio.md`: 상태와 §6의 2단계를 구현함으로.
- `tests/README.md`: 시험 수와 `test_bookmark_dialog_height.py` 줄.
