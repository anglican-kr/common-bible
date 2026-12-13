---
pr: 929
date: 2026-12-14
branch: feat/sync-timing
title: "feat: 읽는 동안의 동기화를 정한 때로 줄이고 불러왔다는 알림 없애기"
---

## 요약

드라이브 동기화 재설계(`docs/design/drive-sync-redesign.md`)의 결정을 ADR 셋으로 옮기고, 0단계를 구현했다.

- 결정: ADR-079(동기화하는 때와 알림, 0단계), ADR-080(계정마다 나누기, 1단계), ADR-081(기기별 파일, 2-5단계). ADR-011, 041, 069의 바뀐 절에 대체를 적었다.
- 동기화하는 때(ADR-079 §1): 스크롤이 멈출 때마다, 읽는 줄이 나아갈 때마다 하던 동기화를 없앴다. 읽던 위치와 읽기 기록은 앱을 열 때, 장이나 머리말에서 다른 화면으로 옮길 때, 장 화면의 맨 아래에 이르렀을 때, 앱으로 돌아올 때 올라간다. 오디오로 장을 끝까지 들어 센 횟수는 센 뒤 바로 올라간다. 북마크와 설정은 지금처럼 고친 뒤 바로 동기화한다.
- 알림(ADR-079 §2): 「다른 기기에서 변경된 데이터를 불러왔습니다.」를 없앴다. 받은 설정의 적용과 화면 다시 그리기, 오류 알림은 그대로다.
- 설정 「백업 & 동기화」의 설명에 실시간 동기화가 아니라고 적었다(ADR-079 §3).
- 구현 계획(`docs/design/drive-sync-redesign-plan.md`)을 더했다.

## 확정 · 근거

- 사용자 결정(2026-12-12): 동기화하는 때를 넷으로 줄이고 스크롤이 멈출 때마다의 동기화를 없앤다, 다른 기기의 변경을 불러왔다는 알림을 없앤다, 설정 설명에 실시간 동기화가 아니라고 적는다. 설계 승인(2026-12-13)에서 북마크와 설정은 바로 동기화하기로 했다.
- 사용자는 재설계의 진행과 커밋, push, PR을 Claude에게 맡기고, 사용자가 정할 것은 문서로 남기게 했다(2026-12-13). 그래서 아래 판단은 먼저 권고대로 구현하고 `pending-decisions.md` 1-7, 1-8에 선택지와 권고를 적었다. 사용자가 2026-12-14에 정해, 그 두 항목은 이 PR에서 지웠다.
  - 설정 설명의 문구: 세 안 가운데 사용자가 겪는 일을 말하는 안(「…실시간 동기화가 아니어서 다른 기기의 변경이 바로 보이지 않을 수 있습니다.」)을 골랐다. 지금 글에 빠져 있던 읽기 기록도 넣었다.
  - 「읽던 화면에서 다른 화면으로 옮길 때」는 장이나 머리말에서 그 둘이 아닌 화면으로 옮길 때다. 다음 장으로 넘어갈 때는 동기화하지 않는다. 그 전에 대개 맨 아래 동기화가 실행된다.
  - 읽기 기록(멈춘 곳, 장 횟수, 축하한 횟수)도 읽던 위치와 같은 때에 올린다. 멈춘 곳은 읽는 줄이 나아갈 때마다 저장되어, 저장할 때마다 동기화하면 0단계의 목적을 이루지 못한다. 사용자는 여기에 「오디오로 장을 끝까지 들어 그 장을 셀 때도 동기화한다」를 더했다. 화면을 잠그고 들으면 다른 화면으로 옮기거나 맨 아래에 이르는 일이 없기 때문이다. 오디오는 장 화면이 소리를 따라가는 동안에만 장을 세므로, 연속 재생이면 장마다 한 번 동기화한다(`chapterHeard`).
  - ADR은 하나가 아니라 셋으로 나눴다. `docs/writing.md` 「ADR의 틀」은 한 ADR에 결정 하나를 두라고 하고, 세 결정은 따로 설 수 있다.
  - 1단계 전에 실제 드라이브에서 볼 값은 사용자의 다른 개인 계정으로 dev에서 확인한다. 그 확인에 쓸 단추를 dev 주소에서만 보이게 먼저 만든다(계획 「다음 단계」).
- 맨 아래 동기화는 장을 한 번 열 때 한 번이고, 판단에는 8px의 여유를 둔다(iOS의 소수점 스크롤). 화면 하나에 다 보이는 짧은 장은 스크롤하지 않으므로 맨 아래 동기화가 없다.
- 동기화 기록의 `LOCAL_CHANGE`에 요청한 까닭(`reason`)을 적는다. 진단 정보에서 어느 때의 동기화인지 구별하려는 것이다.
- 이 PR은 설계 PR #928이 머지되기 전에 그 브랜치 위에서 열었다. #928이 머지된 뒤 대상이 dev로 바뀌어 dev를 합쳤다.
- 설계 PR #928의 리뷰에서 구현 단계로 넘긴 지적 열하나는 설계 「범위 밖과 남은 일」에 있고, 이 계획의 「다음 단계」가 그 단계에서 다룬다.

## 검증

- 구현은 서브에이전트(Opus, medium)가 계획의 작업 2-5를 시험부터 쓰는 차례로 했고, Claude가 diff를 검토했다. 새 시험과 고친 시험은 구현 전에 실패하고 구현 뒤 통과했다. 유닛은 `storage.test.js` 하나, `routing.test.js` 둘, `state-machine.test.js`의 75a, 75c, 76, 77, 88, `debug-log.test.js` 6번이다. e2e는 `test_drive_sync.py`의 새 시험 여섯 가운데 다섯(연결하지 않은 기기의 시험은 전부터 통과한다)과 `test_synced_setting_redraws_only_the_view_it_changes`, `test_settings.py`의 `test_drive_info_says_sync_is_not_real_time`이다.
- `node --test tests/unit/*.test.js`: 2840개 통과, 실패 0. `npm run typecheck` 통과. `node --test tests/unit/docs-*.test.js` 통과.
- e2e(포트 8091의 이 작업 폴더): `test_drive_sync.py` 29개 통과(1분 24초), `test_settings.py` 78개 통과(2분 36초), `test_drive_sync_ios.py` 8개 통과. 읽기 기록과 라우팅을 고쳐 `test_reading_progress.py`와 `test_navigation.py`도 돌렸다(124개 통과, 4분 14초). 그 가운데 2개는 처음에 실패했는데, 시험이 실행한 폴더 기준으로 `data/books.json`을 읽는데 e2e 사본의 폴더에 데이터 링크가 없었기 때문이다. 링크를 둔 뒤 통과했다.
- 새 e2e 여섯은 두 번 돌려 흔들리지 않았다. 「1.5초 뒤 요청 수가 그대로」를 보는 시험은 시간에 기대므로 느린 기기에서는 여유가 빠듯할 수 있다. CI가 PR마다 돌리는 e2e 네 파일에 `test_drive_sync.py`는 없다.
- `python3 tools/prose/prose.py lint --detail`로 고친 문서를 보았다. 남은 항목은 저장소의 표기(상태 줄의 줄표, 「채택 안 함 · 이유」, 화면 글의 가운뎃점)와 이름(dev, DB)뿐이다.
- 계획과 다르게 한 것: e2e의 스크롤은 즉시 스크롤로 했다(페이지의 부드러운 스크롤이 0.5초 안에 끝나지 않아 읽던 절이 저장되지 않았다). 동기화 기록은 이어진 `LOCAL_CHANGE`를 하나로 합치는데, 합치는 조건에 까닭(`reason`)을 더했다. 그러지 않으면 「edit」 뒤의 「leave-reading」이 「edit」 두 번으로 보인다(`debug-log.js`).

## 갱신한 문서

- `docs/decisions/079-sync-timing.md`, `080-account-scoped-data.md`, `081-per-device-sync-files.md`: 새 ADR.
- `docs/decisions/011-bookmark-sync.md`: 상태 줄, 「결정」의 동기화와 개발 주소의 파일 이름, 「검토한 대안」의 동기화 트리거, 같은 수정 시각, 삭제 기록과 기준 목록, Phase 2b의 충돌 해결 스낵바와 연결 해제, 동기화 데이터 스키마, Phase 2c의 같은 수정 시각과 기준 목록, Phase 2i에 대체를 적었다.
- `docs/decisions/041-settings-structure-and-lectionary-preferences.md` §8, `docs/decisions/069-reading-progress.md`(관련, §6): 대체를 적었다.
- `docs/decisions/078-verse-reading-progress.md`: 상태, 관련, §4가 ADR-081을 가리킨다.
- `docs/design/drive-sync-redesign.md`: 머리말과 상태에 결정을 ADR로 옮겼다고 적고, 「범위 밖과 남은 일」의 그 줄을 지웠다.
- `docs/design/drive-sync-redesign-plan.md`: 새 구현 계획.
- `docs/topics/sync.md`: 「지금 동작」에 동기화하는 때와 알림, 「결정」에 새 ADR, 「남은 일」에서 마친 두 항목을 지웠다.
- `docs/topics/bookmark.md`: 읽기 기록을 올리는 때.
- `docs/architecture.md`: 부록 A의 ADR 색인, §4.3 그림.
- `docs/pending-decisions.md`: 1-7, 1-8을 더했다가, 사용자가 정해 지웠다.
- `docs/roadmap.md`: 「다음」의 동기화 줄.
- `docs/index.md`: 구현 계획.
- `tests/README.md`: 바뀐 시험 파일의 설명과 수.

## 리뷰 반영

1회차(`/code-review medium`, 리뷰만 맡긴 서브에이전트, 2026-12-14). 여섯 건 가운데 셋을 고치고 셋은 고치지 않았다.

- 스크롤이 멈춘 지 0.5초가 안 되어 다른 화면으로 옮기면, 라우터가 기다리던 위치 저장을 지우기만 해서 떠날 때의 동기화가 그 앞의 위치를 올렸다. 이 PR부터 떠날 때가 위치를 올리는 주된 때라 고쳤다. 라우터가 장을 떠날 때 기다리던 처리를 먼저 실행한다(`_scrollTrackCleanup(true)`). e2e `test_leaving_right_after_a_scroll_uploads_the_new_position`이 고치기 전에 실패하고 고친 뒤 통과한다.
- 같은 까닭으로 맨 아래에 이르자마자 다음 장으로 넘어가면 맨 아래 동기화가 빠졌다. 위의 고침으로 함께 해결했다(`test_next_chapter_right_after_the_bottom_still_syncs`, 고치기 전에 실패).
- 화면 하나에 다 보이는 짧은 장도 iOS의 튕김 스크롤이 내는 이벤트로 맨 아래 동기화를 할 수 있어, ADR-079의 「짧은 장은 맨 아래 동기화를 하지 않는다」와 맞지 않았다. 화면보다 긴 페이지만 맨 아래로 본다(`atPageBottom`, 유닛 고침).
- 고치지 않은 것:
  - 오디오로 오른 장 횟수는 동기화를 요청하지 않는다는 지적은 그때 고치지 않고 `pending-decisions.md` 1-7에 덧붙였다. 사용자가 오디오로 센 때도 동기화하기로 정해(2026-12-14) 고쳤다(`chapterHeard`, e2e `test_audio_heard_to_the_end_syncs_the_count`가 고치기 전에 실패). 지적의 경우(다른 화면에 있는 동안 장이 끝남)는 실제로는 생기지 않는다. 오디오는 장 화면이 소리를 따라가는 동안에만 장을 센다.
  - 맨 아래로 스크롤이 복원된 장은 복원이 낸 스크롤 이벤트로 동기화를 한 번 더 한다. 새로 읽은 것은 없지만 해가 없고, 복원은 장을 그린 뒤에 일어나 장을 열 때는 판단할 수 없다.
  - 설정 설명의 문구는 그때 `pending-decisions.md` 1-7에서 확인을 기다렸고, 사용자가 권고 안을 골랐다(2026-12-14).
- 고친 뒤 유닛 2840개와 타입 검사가 통과했다. e2e는 `test_drive_sync.py`의 동기화하는 때 시험 여덟, `test_navigation.py`, `test_reading_progress.py`를 다시 돌려 132개가 통과했다(4분 45초). 오디오로 센 장의 동기화를 더한 뒤에는 `test_drive_sync.py`의 관련 시험 셋과 `test_reading_progress.py` 38개가 통과했다.

2회차(Copilot, 2026-12-14). 두 건을 모두 고쳤다.

- 다른 기기의 기록을 합쳐 통독을 마치면, 병합 결과를 저장한 뒤 `cheerIfDue`가 축하 횟수를 올려 저장한다. 그 동기화가 올릴지 판단하는 값은 그 전의 병합 결과라, 횟수가 올라가지 않을 수 있었다. 이 PR 전에는 `cheerIfDue`가 동기화를 한 번 더 요청해 메웠다. 그래서 축하 횟수를 올리면 바로 동기화를 요청한다(`"cheer"`). 통독을 마칠 때 한 번뿐이라 동기화를 줄이는 목적과 부딪치지 않고, 올릴지 정하는 판단을 고치지 않아도 된다. 그 판단은 2단계(ADR-081)에서 새로 쓴다. e2e `test_raising_the_cheer_count_syncs_right_away`가 고치기 전에 실패하고 고친 뒤 통과한다.
- 맨 아래에 이르자마자 북마크 패널을 열면, 패널이 본문을 고정해 스크롤 위치가 0으로 읽히는 동안 기다리던 판단이 실행되어 맨 아래를 보지 못했다. 본문을 고정하는 창(북마크 패널, 설치 안내)이 고정하기 전에 기다리던 판단을 먼저 실행한다(`window.flushReadingScroll`). e2e `test_opening_the_bookmark_drawer_right_after_the_bottom_still_syncs`가 고치기 전에 실패하고 고친 뒤 통과한다.
