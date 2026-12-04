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
- 성서 목록의 책은 책마다의 읽던 위치(`/gen/3?at=7`)로 간다(§4). 읽은 기록이 있는 책에서 ADR-024 §1의 「읽던 책만은 읽던 장으로」를 대체한다. 읽은 기록이 없는 책이 마지막에 읽은 책이면 그전처럼 읽던 장과 절로 간다(사용자 결정 2026-12-04).
- 북마크 목록 끝에 고칠 수 없는 「읽던 위치」 폴더를 둔다(§5). 통독 횟수가 오르면 축하 대화상자를 한 번 띄운다(§3).
- ADR-069를 구현 완료로 바꾸고, 지금 동작과 남은 일을 주제 문서 넷에 옮겼다.
- 이 기능 전부터 있던 문제도 고쳤다(사용자 결정 2026-12-04). 이어 읽기로 연 장(`?resume=1`)에 뒤로 가기로 돌아오면 되살린 스크롤 대신 읽던 절로 옮겼고, 그 절도 다른 장에서 저장한 절의 번호일 수 있었다.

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
  - 그 장을 세어 들은 구간을 지운 뒤에는(오디오로 세었거나 화면으로 세었을 때) 그 방문 동안 그 플레이어는 들은 구간을 더 적지 않는다. 브라우저가 알려 주는 재생한 구간은 재생이 끝나도 남아 있어, 적으면 지운 구간이 되살아난다(작업 5의 검토에서 찾았다).
  - 들은 구간이 90%에 못 미치고 재생이 끝나면 구간을 남긴다. 구현 계획(작업 5)은 재생이 끝나면 세든 세지 않든 지우라고 했지만, ADR-069 §1과 설계 §5는 장을 셀 때 구간을 지우고 그때까지는 모은다고 한다. 설계가 계획보다 앞서므로 설계를 따랐다(최종 리뷰). 그래서 같은 방문에서 처음부터 다시 끝까지 들어도 센다.
  - 업데이트로 다시 연 장은 주소에 `?at=`이 남아 있어도 이어 읽기가 기억한 절을 마지막에 읽은 곳으로 남긴다(ADR-067 §4). 성서 목록에서 연 장의 주소는 `?at=`을 그대로 두므로, 가려진 채 업데이트되면 `?at=`의 절이 저장되고 이어 읽기가 그 절로 돌아갔다(최종 리뷰).
  - 같은 까닭으로 화면도 고쳤다. 최종 리뷰는 저장하는 절만 짚었는데, e2e로 확인하니 화면도 되살린 스크롤이 아니라 `?at=`의 절로 갔다. 절을 두는 함수(`scrollUnderBar`)가 되살린 다음 프레임에 한 번 더 실행되기 때문이다. 뒤로 가기와 탭 전환으로 돌아온 장도 같았다. 탭 기억(ADR-031)이 그 주소의 스크롤을 되살릴 때는 `?at=`의 절로 옮기지 않는다(`tab-history.js`의 `restoresScroll`).
  - 선택 모드의 「읽던 위치」 폴더는 흐리게 보일 뿐 아니라 스크린 리더에도 쓸 수 없는 항목으로 알린다(WCAG 1.3.1, 4.1.2). 흐리게만 하면 스크린 리더는 눌러도 아무 일 없는 링크와 펼칠 수 있는 폴더로 읽는다. `aria-disabled`를 골랐다. `inert`는 화면에 보이는 폴더를 접근성 트리에서 빼, 스크린 리더만 그 폴더를 모르게 된다(최종 리뷰).
  - 성서 목록을 다시 그릴지 정할 때 읽기 기록을 키 차례와 상관없이 견주고(`sameReading`), 화면을 그릴 때의 기록은 떠나는 장의 멈춘 곳을 저장한 뒤에 읽는다. 병합이 키를 다시 늘어놓거나 장을 떠나며 멈춘 곳을 저장한 것만으로 다음 병합에서 목록을 다시 그렸다(최종 리뷰).
  - 읽기 기록의 병합은 객체가 직접 가진 키만 읽는다. 내장 속성 이름(`constructor`, `toString`)의 키에서 병합이 깨지던 것을 작업 1의 검토에서 찾았다.
- **이 기능 전부터 있던 문제**(최종 리뷰가 찾았고, 사용자가 함께 고치기로 했다. 2026-12-04).
  - `?resume=1`의 장도 `?at=`과 같이, 탭 기억이 스크롤을 되살릴 때(뒤로 가기, 앞으로 가기, 탭 전환, 업데이트로 다시 연 화면) 읽던 절로 옮기지 않는다. e2e로 다시 만들어 보니 창세기 3장(`?resume=1`)에서 4장으로 갔다가 뒤로 가면, 떠날 때의 스크롤(400) 대신 4장에서 저장한 16절의 번호로 3장의 16절에 갔다(1746).
  - `?resume=1`은 이어 읽기가 기억한 절을 그 장에서 저장했을 때만 쓴다. 다른 장의 절이면 장의 맨 위다. 그전에는 장을 확인하지 않았다.
  - 되살릴 때 장 화면은 강조한 절로도 옮기지 않는다(`renderChapter`의 `keepScroll`). 강조한 절은 e2e에서 문제가 나오지 않았다. 부드러운 스크롤이라 되살리는 즉시 스크롤에 취소되기 때문이다. 그래도 프레임 순서에 기대지 않도록 한 자리에서 막았고, 지금 동작을 지키는 e2e를 더했다.
  - 그래서 업데이트로 다시 연 성서 장도 저장한 스크롤 그대로다. 그전에는 이어 읽기의 절을 다시 맞추어 수십 픽셀 달랐다. ADR-067 §4의 그 줄을 지금 동작으로 고쳤다. ADR-067 §4는 다시 열 때 앱을 처음 열 때의 이어 읽기를 적용하지 않는다고 하므로 결정과 같은 방향이다.
  - `architecture.md`의 「`import`로 끌어오며」를 「불러오며」로 고쳤다(몸의 움직임을 빌린 동사).
- **이 기능 전부터 쓰던 사용자의 첫 화면**(사용자 결정 2026-12-04, ADR-069 §4를 먼저 고쳤다).
  - 업데이트한 사용자는 읽기 기록이 없다. 처음 구현은 기록이 없는 책을 모두 1장으로 보내, 읽던 책을 누르면 1장으로 가고 그 장을 열면 이어 읽기의 자리도 1장으로 바뀌었다. 셋 가운데 그대로 두는 안과 앞의 장을 읽은 것으로 표시하는 기능을 따로 만드는 안을 두고, 사용자가 기록이 없는 책이 마지막에 읽은 책이면 그전처럼 이어 읽기의 주소(`?resume=1`)로 보내는 안을 골랐다.
  - 기록은 장의 횟수와 앞에서부터 읽다 멈춘 기록이다. 그 책의 장을 처음 세면 읽던 위치의 규칙을 따르므로, 읽던 장의 앞 장들이 아직 읽지 않은 장이 되어 링크가 그 가운데 가장 앞의 장으로 간다. 이것은 앞의 장을 표시하는 기능이 맡을 일이라 ADR-069 「검토한 대안」에 재검토 조건과 함께 남겼다.
  - 계산은 `reading-progress.js`의 `bookListHref`에 두고 유닛으로 본다. 「읽던 위치」 폴더는 읽기 시작한 책만 보이므로 이 예외가 들지 않는다.
- **최종 리뷰가 남긴 둘도 고쳤다.**
  - 장을 떠나기 시작해 읽기 재기가 멈춘 뒤, 새 화면이 플레이어를 없애기 전에 재생이 끝나면 세지 못하고 들은 구간만 지웠다. 이제 세지 못하면 구간을 남겨, 다음에 그 장을 끝까지 들을 때 센다. 그러려면 집회서 머리말의 오디오는 구간을 모으지 않아야 한다. 머리말은 세지 않으므로 남긴 구간을 지울 때가 없다. 재생이 끝날 때의 주석이 실행되지 않는 경로(화면으로 이미 센 장)를 설명하던 것도 고쳤다.
  - `routing.md`의 「절 주소와 `?at=`을 섞은 주소는 `?at=`의 절을 저장한다」에 「장을 새로 열 때」를 붙였다. 스크롤을 되살릴 때는 저장하지 않는다.
- **코드 리뷰**(사용자가 실행, 2026-12-04). 다섯 가지를 찾았고 셋을 고쳤다.
  - 선택 모드에서 패널의 방향 키와 Enter, 스페이스가 「읽던 위치」 폴더를 펼치고 접으며 그 상태를 저장했다. 누름은 막았지만 키 처리는 선택 모드를 보지 않았다. 이제 키로도 바꾸지 않고 초점만 옮긴다.
  - 통독 축하가 열린 확인 창을 덮었다. 축하는 확인 대화상자를 빌려 쓰는데, 이미 열린 창을 다시 열면 아무 일도 하지 않으므로 지우기 확인의 제목과 확인 동작이 축하로 바뀌고 「삭제」를 눌러도 지우지 않았다. 동기화 병합이 다른 기기에서 마친 장을 받아 통독이 오를 때 생길 수 있다. 이제 뒤를 막는 창이 닫힌 뒤에 연다(`appOverlay.whenNoOverlayOpen`). 축하한 횟수는 전처럼 먼저 저장한다.
  - 장에 없는 `?at=`의 절(`?at=999`)은 화면이 장의 맨 위인데도 읽던 절로 저장했다. 이제 그 절을 그렸을 때만 저장한다. 리뷰가 고친 코드는 절을 따로 찾았는데, 화면이 그 절이 없다고 정하는 함수(`findVerseAnchor`)를 함께 쓰도록 바꾸었다. 둘이 어긋나지 않게 하려는 것이다.
  - 고치지 않은 둘은 번호를 주었다. known-issues §107(되살린 스크롤의 위치가 직전 위치와 같아 스크롤 사건이 오지 않으면 읽던 절이 빈 채로 남는다)과 §108(화면을 옮길 때마다 동기화 문서 전체를 해석한다)이다. 하나는 드문 위치에서만 생기고 고치려면 탭 기억과 라우터의 순서를 바꿔야 하며, 하나는 잘못된 동작이 아니라 속도의 일이다.
- **함정으로 따로 번호를 주지 않은 것.** 장 위에 띄운 대화상자가 본문을 가려도 재기는 멈추지 않는다. `?at=`을 `?resume=1`이나 절 주소와 섞으면 `?at=`의 절이 이긴다. 둘 다 되풀이한 실수가 아니라 지금 동작이라 주제 문서의 「지금 동작」에 적었다.
- **남은 일에 번호를 주었다.** known-issues §103(이 기기에서 장을 세어도 열려 있는 북마크 목록의 폴더가 바로 바뀌지 않는다), §104(축하 대화상자를 꾸미는 일, 사용자 결정 2026-12-04), §105(화면을 잠그고 들은 장이 세어지는지 실제 아이폰에서 확인하는 일. 비트레이트가 일정하지 않은 mp3의 길이가 열 때마다 달라 모은 구간을 버리는지도 본다), §106(번호가 같은 절이 둘 있는 이사야 40장과 다니엘 3장에서 `?at=`이 다른 절로 갈 수 있다).
  - 최종 리뷰는 §106의 일도 §105에 넣으라고 했지만, §105는 오디오를 실제 기기에서 보는 일이라 번호를 따로 주었다. 이슈 하나에 번호 하나다(`known-issues.md` 머리말).
- 설계 문서와 구현 계획은 이 PR이 머지된 뒤 `docs/archive/design/`으로 옮긴다(구현 계획 작업 9).

## 검증

- 유닛: `node --test tests/unit/*.test.js` 2377개 통과, 실패 0(50파일).
- 타입 검사: `npm run typecheck` 오류 없음.
- 문서 검사: `node --test tests/unit/docs-*.test.js` 통과. 고친 문서마다 `python3 tools/prose/prose.py lint --detail`을 실행했다.
- e2e: `pytest tests/e2e/test_reading_progress.py tests/e2e/test_bookmark*.py tests/e2e/test_navigation.py tests/e2e/test_audio*.py tests/e2e/test_drive_sync.py -v`에서 301개 통과, 3개 실패(339초). 실패 셋은 이 브랜치 전에도 똑같이 실패하던 것이다.
  - `test_navigation.py::test_multi_segment_spec_the_app_does_not_write_opens_chapter[chromium-repeated-segments]`: 개발 서버가 약 9KB의 주소에 빈 응답을 돌려준다.
  - `test_audio.py::test_portrait_bar_keeps_play_progress_and_speed[chromium-414px-22px]`, `[chromium-440px-24px]`: 진행 막대의 폭이 5rem보다 조금 좁다. 414px 폭의 22px 글자에서는 약 108.1px로 5rem(110px)보다 약 1.9px, 440px 폭의 24px 글자에서는 118.5px로 5rem(120px)보다 1.5px 좁다(`test_audio.py` 404번 줄).
  - 작업 중에 미리 있던 실패로 확인한 `test_bookmark_folders.py::test_folder_rename_keeps_a_longer_existing_name`은 이번에는 통과했다.
- 최종 리뷰를 고친 뒤 e2e: `pytest tests/e2e/test_reading_progress.py tests/e2e/test_audio.py tests/e2e/test_navigation.py tests/e2e/test_bookmark_select_delete.py -v`에서 127개 통과, 3개 실패(159초). 실패 셋은 위의 미리 있던 실패(`test_portrait_bar_keeps_play_progress_and_speed`의 414px과 440px, `test_multi_segment_spec_the_app_does_not_write_opens_chapter`의 `repeated-segments`)다. 업데이트 뒤 되살리기를 고쳤으므로 `pytest tests/e2e/test_auto_update.py`도 실행해 53개 모두 통과했다. 새 e2e 여섯(`test_reading_progress.py` 다섯, `test_audio.py` 하나)은 고치기 전 코드에서 실패하는 것을 확인했다.
- 전부터 있던 문제를 고친 뒤: 새 e2e 다섯(`test_features.py`의 `test_back_to_a_resumed_chapter_restores_the_scroll_it_left`, `test_resume_address_of_another_chapter_opens_the_chapter_top`, `test_back_to_a_highlighted_verse_restores_the_scroll_it_left`, `test_audio.py`의 `test_장을_떠나는_사이에_끝나면_구간을_남겨_다음에_끝까지_들을_때_센다`, `test_머리말의_오디오는_들은_구간을_모으지_않는다`) 가운데 강조한 절의 하나를 뺀 넷이 고치기 전 코드에서 실패했다. 강조한 절의 하나는 고치기 전에도 통과하는 지금 동작의 시험이다.
  - 유닛 2377개 통과, 타입 검사 오류 없음.
  - `pytest tests/e2e/test_features.py tests/e2e/test_reading_progress.py tests/e2e/test_audio.py tests/e2e/test_auto_update.py`에서 125개 통과, 4개 실패(215초). `test_audio.py`의 둘은 위의 미리 있던 실패다. `test_features.py`의 `test_font_size_change_keeps_the_verse_under_the_top_bar`와 `test_resume_on_desktop_leaves_the_scroll_alone_once_the_reader_scrolls`는 `origin/dev`를 띄우고 dev의 시험 파일로 실행해도 똑같이 실패해, 이 브랜치와 상관없는 실패다.
  - `pytest tests/e2e/test_navigation.py tests/e2e/test_tabbar.py`에서 98개 통과, 1개 실패(위의 `repeated-segments`).
- 기존 사용자의 첫 화면을 고친 뒤: 유닛 2378개 통과(`reading-progress.test.js`의 `bookListHref` 하나를 더했고, 고치기 전에는 함수가 없어 실패했다), 타입 검사 오류 없음. `test_navigation.py`의 시험을 새 규칙으로 고치고(`test_book_list_sends_the_last_read_book_without_a_record_to_its_last_read_place` 2) `test_reading_progress.py`에 기록이 있는 책의 시험 하나를 더했다. 고치기 전 코드에서는 마지막에 읽은 책의 경우 하나만 실패했다. `pytest tests/e2e/test_navigation.py tests/e2e/test_reading_progress.py tests/e2e/test_features.py tests/e2e/test_bookmark_folders.py`에서 133개 통과, 4개 실패(221초). 실패 넷은 위의 미리 있던 실패(`repeated-segments`, `test_features.py`의 둘, 가끔 실패하는 `test_folder_rename_keeps_a_longer_existing_name`)다.
- 코드 리뷰를 고친 뒤: 유닛 2378개 통과, 타입 검사 오류 없음. `test_reading_progress.py`에 e2e 둘(`test_선택_모드에서는_키보드로도_읽던_위치_폴더를_펼치거나_접지_않는다`, `test_통독_축하는_열린_확인_창을_덮지_않고_닫힌_뒤에_뜬다`)을 더하고 `test_없는_절의_at은_장의_처음을_보인다`에 저장한 절을 보는 줄을 더했다. 셋 모두 고치기 전 코드에서 실패했다. `pytest tests/e2e/test_reading_progress.py tests/e2e/test_bookmark_select_delete.py tests/e2e/test_bookmark_folders.py tests/e2e/test_features.py`에서 76개 통과, 3개 실패(131초). 실패 셋은 위의 미리 있던 실패(`test_features.py`의 둘, 가끔 실패하는 `test_folder_rename_keeps_a_longer_existing_name`)다.
- 실제 mp3로는 시험하지 않았다. 클라우드 작업 환경에는 오디오 서브모듈이 없어, 들은 구간은 오디오 객체를 흉내 낸 e2e로만 보았다(known-issues §105).

## 갱신한 문서

- `docs/decisions/069-reading-progress.md`: 상태를 구현 완료로 바꾸고, 절마다 지금 동작을 적은 주제 문서를 가리켰다. §4에 읽은 기록이 없는 책이 마지막에 읽은 책일 때의 규칙을 더하고, 「검토한 대안」에 처음 구현과 앞의 장을 표시하는 기능을 남겼다.
- `docs/decisions/024-book-list-tabs-and-header-nav.md`: §1의 「읽던 책만은 읽던 장으로」 첫머리에 ADR-069 §4가 대체했다고 적었다. 읽은 기록이 없는 책이 마지막에 읽은 책이면 그 규칙이 그대로다.
- `docs/decisions/011-bookmark-sync.md`: 동기화 문서의 `reading` 칸(병합 규칙은 ADR-069 §6과 `topics/sync.md`를 가리키는 한 줄), 문서의 모르는 칸 보존.
- `docs/topics/bookmark.md`: 장을 읽었는지 재는 일, 「읽던 위치」 폴더(선택 모드의 `aria-disabled`와 키보드), 통독 축하(열린 창이 닫힌 뒤에 뜬다), known-issues §103과 §104.
- `docs/topics/sync.md`: 읽기 기록의 동기화와 병합, 지문과 다시 그리기에 읽기 기록(키 차례와 상관없는 비교).
- `docs/topics/routing.md`: 성서 목록의 책은 읽던 위치로 간다(`?at=`, 스크롤을 되살리는 장. `?resume=1`과 강조한 절도 같다), `?resume=1`은 그 장에서 저장한 절만 쓴다, 업데이트로 다시 연 성서 장의 스크롤, 읽은 기록이 없는 책이 마지막에 읽은 책일 때의 링크, 없는 `?at=`의 절은 저장하지 않는다, known-issues §107과 §108, ADR-024 §1 항목, known-issues §106.
- `docs/decisions/067-auto-update.md`: §4의 「성서 장은 수십 픽셀 다를 수 있다」를 지금 동작(저장한 스크롤 그대로)으로 고쳤다.
- `docs/decisions/031-tab-history-restore.md`: 「PUSH와 POP」에 복원할 때는 뷰가 주소에 남은 절로 옮기지 않는다는 문장을 더했다.
- `docs/topics/audio.md`: 끝까지 들은 장을 읽은 장으로 센다(구간을 지우는 때, 장을 떠나는 사이에 끝날 때, 머리말), known-issues §105(녹음 길이).
- `docs/known-issues.md`: §103-§108 대장 줄.
- `docs/architecture.md`: 모듈 수와 모듈 표(`reading-progress.js`), 영속 데이터 표(`reading`, `bible-audio-heard`, `bible-reading-folder-expanded`), 부록 A의 ADR-069, 부록 B, `import`로 「불러오며」.
- `tests/README.md`: 유닛과 e2e의 파일 수와 케이스 수, `reading-progress.test.js`, `test_reading_progress.py`, `test_audio.py`, `test_features.py` 줄.
