---
date: 2026-12-04
branch: claude/korean-text-spacing-fix-yl56ux
title: "feat: 읽기 기록과 「읽던 위치」 폴더 구현"
pr: 810
---

## 요약

ADR-069(장마다 읽은 횟수와 통독, 책마다의 읽던 위치)를 구현 설계(`docs/design/reading-progress.md`)대로 만들었다. 구현 계획(`docs/design/reading-progress-plan.md`)의 작업 9개로 나눠, 작업마다 새 에이전트가 구현하고 다른 에이전트가 검토했다(사용자 결정 2026-12-04).

- 동기화 문서에 읽기 기록 칸(`reading`)과 그 병합 규칙을 더하고, 병합이 문서의 모르는 칸을 버리지 않게 했다(§6). 병합한 읽기 기록이 드라이브와 다르면 올리고, 병합 결과를 저장한 뒤 통독 축하를 확인한다.
- 새 모듈 `js/app/reading-progress.js`가 장의 횟수, 완독, 통독, 읽던 위치를 계산하고, 73권의 장 화면에서 절 요소마다 보인 시간을 재어 읽은 장을 센다(§1-§4).
- 오디오 플레이어가 재생한 구간을 장마다 모아, 끝까지 들은 장을 읽은 장으로 센다(§1).
- 성서 목록의 책은 책마다의 읽던 위치(`/gen/3?at=7`)로 간다(§4). ADR-024 §1의 「읽던 책만은 읽던 장으로」를 대체한다.
- 북마크 목록 끝에 고칠 수 없는 「읽던 위치」 폴더를 둔다(§5). 통독 횟수가 오르면 축하 대화상자를 한 번 띄운다(§3).
- ADR-069를 구현 완료로 바꾸고, 지금 동작과 남은 일을 주제 문서 넷에 옮겼다.

## 확정 · 근거

- 진행 방식은 작업마다 따로 검토하는 방식이다(사용자 결정 2026-12-04).
- 설계와 계획은 #809로 dev에 들어갔다. 그 원장은 머지되어 고칠 수 없으므로 구현은 이 원장에 적는다.
- **설계 §9에서 구현하며 정한 것.**
  - 재기는 1초마다 한 번 재는 타이머로 하고 `IntersectionObserver`는 쓰지 않았다. 스크롤마다 실행되는 코드가 없어 읽는 동안 화면이 끊기지 않는다. 화면이 보일 때만 재고, 한 번에 더하는 시간은 2초까지다. 기기가 잠들었다 깨어나도 잠든 시간을 더하지 않는다.
  - 보이는 자리는 상단 바 아래부터 화면 끝까지다. 아래 막대(탭 바 `#tab-dock`, 오디오 바 `#audio-bar`)는 화면 아래쪽 절반에 있을 때만 그 위쪽 끝까지로 줄인다. 위쪽 절반에 있거나 화면 밖에 있는 막대는 본문을 가리지 않는다.
  - 절 요소의 절반 이상이 보이거나, 그 요소가 보이는 자리의 절반 이상을 차지하면 보인 것으로 친다. 뒤의 조건은 화면보다 긴 절을 위한 것이다.
  - 읽던 위치의 절을 담는 쿼리 이름은 `at`이다(`?resume=1`과 절 주소를 섞지 않는다).
  - 「읽던 위치」 폴더는 처음에 접혀 있고, 펼침 상태는 기기마다 둔다. 배지는 `DESIGN.md`의 작은 배지(`--radius-xs`, 중립 강조색 글자와 은은한 배경)이고, 선택 모드에서는 비활성 메뉴 항목과 같은 정도(불투명도 0.4)로 흐리게 보인다.
  - 새 모듈은 북마크 주제 문서가 소유한다(`topics/bookmark.md` 「소유 코드:」). 설계 §8이 본 대로, 읽기 기록은 라우팅 주제보다 북마크 주제에 가깝다. 동기화와 라우팅과 오디오 주제 문서는 그 주제와 관련된 동작만 적고 북마크 주제 문서를 가리킨다.
- **설계가 말하지 않아 구현하며 정한 것.**
  - 읽다 멈춘 장을 다시 열면 멈춘 곳까지의 요소는 이미 본 것으로 두되, 마지막 요소는 이번 방문에서 잰다. 그 사이 데이터가 바뀌어 장이 짧아졌으면 아무것도 보지 않고 장을 세게 되기 때문이다.
  - 멈춘 곳은 같은 회차에서 본 절이 많은 쪽만 저장한다. 0.5초 모았다 저장하고, 장을 떠날 때, 화면이 가려질 때, 페이지를 떠날 때는 바로 저장한다.
  - 오디오가 끝났거나(센 것과 상관없이) 화면으로 그 장을 세었으면, 그 방문 동안 그 플레이어는 들은 구간을 더 적지 않는다. 끝난 뒤 다시 들어도 그 방문에서는 세지 않는 쪽을 골랐다. 브라우저가 알려 주는 재생한 구간은 재생이 끝나도 남아 있어, 적으면 지운 구간이 되살아난다(작업 5의 검토에서 찾았다).
  - 읽기 기록의 병합은 객체가 직접 가진 키만 읽는다. 내장 속성 이름(`constructor`, `toString`)의 키에서 병합이 깨지던 것을 작업 1의 검토에서 찾았다.
- **함정으로 따로 번호를 주지 않은 것.** 장 위에 띄운 대화상자가 본문을 가려도 재기는 멈추지 않는다. `?at=`을 `?resume=1`이나 절 주소와 섞으면 `?at=`의 절이 이긴다. 둘 다 되풀이한 실수가 아니라 지금 동작이라 주제 문서의 「지금 동작」에 적었다.
- **남은 일에 번호를 주었다.** known-issues §103(이 기기에서 장을 세어도 열려 있는 북마크 목록의 폴더가 바로 바뀌지 않는다), §104(축하 대화상자를 꾸미는 일, 사용자 결정 2026-12-04), §105(화면을 잠그고 들은 장이 세어지는지 실제 아이폰에서 확인하는 일).
- 설계 문서와 구현 계획은 이 PR이 머지된 뒤 `docs/archive/design/`으로 옮긴다(구현 계획 작업 9).

## 검증

- 유닛: `node --test tests/unit/*.test.js` 2377개 통과, 실패 0(50파일).
- 타입 검사: `npm run typecheck` 오류 없음.
- 문서 검사: `node --test tests/unit/docs-*.test.js` 통과. 고친 문서마다 `python3 tools/prose/prose.py lint --detail`을 실행했다.
- e2e: `pytest tests/e2e/test_reading_progress.py tests/e2e/test_bookmark*.py tests/e2e/test_navigation.py tests/e2e/test_audio*.py tests/e2e/test_drive_sync.py -v`에서 301개 통과, 3개 실패(339초). 실패 셋은 이 브랜치 전에도 똑같이 실패하던 것이다.
  - `test_navigation.py::test_multi_segment_spec_the_app_does_not_write_opens_chapter[chromium-repeated-segments]`: 개발 서버가 약 9KB의 주소에 빈 응답을 돌려준다.
  - `test_audio.py::test_portrait_bar_keeps_play_progress_and_speed[chromium-414px-22px]`, `[chromium-440px-24px]`: 진행 막대의 폭이 5rem보다 조금 좁다. 414px 폭의 22px 글자에서는 약 108.1px로 5rem(110px)보다 약 1.9px, 440px 폭의 24px 글자에서는 118.5px로 5rem(120px)보다 1.5px 좁다(`test_audio.py` 404번 줄).
  - 작업 중에 미리 있던 실패로 확인한 `test_bookmark_folders.py::test_folder_rename_keeps_a_longer_existing_name`은 이번에는 통과했다.
- 실제 mp3로는 시험하지 않았다. 클라우드 작업 환경에는 오디오 서브모듈이 없어, 들은 구간은 오디오 객체를 흉내 낸 e2e로만 보았다(known-issues §105).

## 갱신한 문서

- `docs/decisions/069-reading-progress.md`: 상태를 구현 완료로 바꾸고, 절마다 지금 동작을 적은 주제 문서를 가리켰다.
- `docs/decisions/024-book-list-tabs-and-header-nav.md`: §1의 「읽던 책만은 읽던 장으로」 첫머리에 ADR-069 §4가 대체했다고 적었다.
- `docs/decisions/011-bookmark-sync.md`: 동기화 문서의 `reading` 칸과 그 병합, 문서의 모르는 칸 보존.
- `docs/topics/bookmark.md`: 장을 읽었는지 재는 일, 「읽던 위치」 폴더, 통독 축하, known-issues §103과 §104.
- `docs/topics/sync.md`: 읽기 기록의 동기화와 병합, 지문과 다시 그리기에 읽기 기록.
- `docs/topics/routing.md`: 성서 목록의 책은 읽던 위치로 간다(`?at=`), ADR-024 §1 항목.
- `docs/topics/audio.md`: 끝까지 들은 장을 읽은 장으로 센다, known-issues §105.
- `docs/known-issues.md`: §103-§105 대장 줄.
- `docs/architecture.md`: 모듈 수와 모듈 표(`reading-progress.js`), 영속 데이터 표(`reading`, `bible-audio-heard`, `bible-reading-folder-expanded`), 부록 A의 ADR-069, 부록 B.
- `tests/README.md`: 유닛과 e2e의 파일 수와 케이스 수, `reading-progress.test.js`와 `test_reading_progress.py` 줄.
