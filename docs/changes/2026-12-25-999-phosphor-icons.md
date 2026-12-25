---
pr: 1200
date: 2026-12-25
branch: feat/999-phosphor-icons
title: "feat: 앱의 아이콘을 Phosphor로 바꾼다"
---

## 요약

이슈 #999. 앱의 아이콘을 Phosphor(`@phosphor-icons/core` 2.1.1, MIT) 한 세트의 인라인 SVG로 바꿨다(ADR-108, 새로 씀). 전에는 직접 그린 선 아이콘(탭 바와 제목 표시줄), Feather의 톱니, 북마크 쪽의 Material이 섞여 있었다.

1. **굵기.** Regular다. 고른 탭(탭 바, 검색 원형, 큰 화면 상단 바의 탭)과 저장한 북마크의 줄은 Fill이고(ADR-088 §6, §9), 선택 원의 체크와 패널, 시트, 절 선택 바의 손잡이(점 여섯)는 Bold다.
2. **한 곳에 둔다.** 경로는 `helpers.js`의 `ICON_PATHS` 하나이고 `icon` 함수가 그린다. `HEADER_ICON_PATHS`는 제목 줄 단추의 역할마다 그릴 아이콘을 가리킨다. `index.html`의 탭 아이콘은 Regular와 Fill을 `<defs>`에 두고 CSS가 고른 탭에서만 Fill을 보인다. 아이콘을 그리던 모듈마다의 함수(`strokeIcon`, `svgIcon`, `_bmMenuIcon`, `_moveRowIcon`, `_setBookmarkBtnIcon` 등)는 없앴다.
3. **크기.** 256칸 그림을 그대로의 축척으로 그린다. 탭 아이콘은 `--dock-icon` 1.85rem(전 1.7rem), 상단 바는 `--bar-icon` 1.75rem 그대로다. 선 그림을 위한 `--bar-stroke`와 `stroke-width` 규칙은 없앴다.
4. **탭의 움직임**(사용자 요청 2026-12-25, PM이 범위에 더함). 탭과 검색 원형을 누르면 0.92로 줄었다 돌아오고, 고른 탭이 바뀌면 Regular와 Fill이 불투명도로 넘어가며, 다른 탭으로 옮기면 새로 고른 아이콘이 1.06까지 커졌다 돌아온다. 움직임 줄이기 설정이면 바로 바뀐다.
5. **직접 그린 채 둔 것.** 장 화면의 리본, 글자 단추의 「가」, 비둘기 둘, 덤 표시, 재생과 일시정지(CSS), 앱 아이콘과 시작 화면의 십자가, CSS 기호와 글자 화살표(ADR-108 §3).
6. **라이선스 고지.** `THIRD-PARTY-NOTICES.md`(새 파일)와 배포하는 `helpers.js`의 주석에 저작권 표시와 MIT 허가 문구 전문을 둔다.

자리마다 고른 아이콘의 표(자리, 전의 출처, Phosphor 이름)는 `docs/topics/design-system.md` 「아이콘」에 있다. 고치기 전과 고친 뒤를 나란히 놓은 그림은 디자인 작업 폴더의 `icons-phosphor.png`다.

## 확정 · 근거

- **사용자 결정**(2026-12-17, 이슈 #999 「정한 것」): 세트는 Phosphor, 굵기는 Regular, 고른 탭은 본문 색 Fill과 8% 원(테마색 없음), 글꼴이 아니라 인라인 SVG, 큰 화면 상단 바도 같은 세트. 리본, 「가」, 비둘기는 직접 그린다(2026-12-22). 검토한 대안(Lucide, Material Symbols, Solar)은 ADR-108에 남겼다.
- **ADR-088 §9를 따른 것.** 「고른 탭과 저장한 북마크는 Fill」에 맞춰 북마크 목록에서 저장한 북마크의 줄은 모두 Fill이다. 전에는 지금 읽는 장의 줄만 채웠다. 「읽던 위치」 폴더의 줄은 저장한 북마크가 아니라 Regular이고 지금 장만 Fill이다(PM 동의).
- **탭 아이콘 상자 1.85rem**(PM 동의). Phosphor는 탭 바와 상단 바가 같은 256칸 그림이라, 1.7rem이면 탭 아이콘이 상단 바의 같은 그림(1.75rem)보다 작아져 사용자 결정(2026-11-29, `DESIGN.md` §8) 「상단 바 그림은 탭 바 아이콘보다 한 단계 작고 선은 같은 굵기」가 뒤집힌다. 1.85rem이면 휴대폰의 기본 글자(16px)에서 집 그림 약 22px(전 약 24px, 시안 18px), 선 약 1.85px(상단 바 1.75px)다. 값은 `--dock-icon` 하나이고, 바꾸면 탭 바의 아이콘, 검색 원형의 아이콘, 북마크 선택 바의 아이콘이 함께 움직인다. 고른 탭의 원(56px), 슬라이딩 인디케이터(56px), 탭 바의 높이(60px), 검색 원형(60px)은 `--dock-control`에서 나와 움직이지 않는다(폭 390px 기본 글자와 폭 320px 글자 24에서 쟀다).
- **휴대폰 오른쪽 끝 단추를 미는 거리.** 그림의 끝이 제목의 첫 글자와 같은 여백에 오도록 미는 값(사용자 결정 2026-11-28)을 새 그림의 끝으로 다시 셈했다. 날짜 이동 줄은 월간 달력(`grid-nine`)이 끝나는 24칸, 북마크 목록 단추는 `bookmarks`가 끝나는 48칸이다. 그래서 휴대폰의 리본은 그대로 북마크 목록 그림의 오른쪽 끝에 선다(ADR-096 §1, e2e `test_bookmark_ribbon.py`). 캘린더 월 보기에서는 맨 오른쪽이 목록 그림(`list-bullets`, 32칸)이라 약 1px 안쪽에서 끝난다.
- **손잡이는 Bold**(PM이 비교를 요청, 구현하며 정함). Regular의 점은 1.25rem에서 지름 1.9px로 옛 점(2.2px)보다 옅어 끌 수 있는 것으로 덜 읽혔다. Bold(2.5px)는 옛 점과 무게가 비슷하고 상자 크기가 그대로다. Regular를 1.5rem으로 키우는 안은 머리의 배치가 바뀌어 버렸다. 그림의 맨 아래에 넷을 비교했다. `overlay.js`의 도킹 손잡이는 #1112 3단계가 머지된 뒤 합치며 그 함수(`dotsIcon`)가 `icon`을 부르게 했다. `audio-sheet.js`는 고치지 않았다(`headerIcon`이 Phosphor를 그리므로 그대로 바뀐다).
- **선택 원의 체크는 Bold**(구현하며 정함). 원이 0.95rem이라 Regular의 선이 1px 아래로 가늘어진다.
- **탭의 움직임.** 사용자가 탭을 누르는 순간의 부드러운 움직임을 요청했고, 움직임은 아이콘 전체에만 주기로 정했다(2026-12-25: 아이콘의 부분이 따로 움직이는 안과 애니메이션 아이콘 라이브러리는 채택하지 않음, ADR-108 「검토한 대안」). 값은 PM의 기본값이다. 눌림은 누를 때 `--duration-fast`, 뗄 때 `--duration-base`, Regular와 Fill의 바뀜은 `--duration-base`(원이 미끄러지는 시간과 같다), 커지는 움직임은 1.06이다. 커지는 움직임을 CSS만으로 걸면 처음 그릴 때와 검색에서 돌아올 때마다 고른 탭이 다시 잡히며 되풀이되므로, 원이 다른 탭에서 미끄러져 올 때만 `tabbar.js`가 클래스를 붙인다(구현하며 정함). 큰 화면 상단 바의 탭과 검색 원형은 불투명도의 바뀜만 있다(원이 미끄러지지 않는다). 고른 탭의 원이 미끄러지는 동작은 그대로다.
- **설정 줄의 아이콘은 후속**(PM 동의). ADR-092 §5는 설정 줄의 왼쪽 아이콘을 이 이슈에서 넣기로 했지만, 줄 약 25개의 배치를 새로 맞춰야 해서 기존 아이콘을 바꾸는 데까지만 했다. ADR-092 §5, ADR-108 §6, `design-system.md` 「남은 일」에 적었다.
- **재생과 일시정지는 CSS 그림 그대로.** CSS의 삼각형과 막대가 플레이어 단추(오디오 바 40px, 큰 플레이어 68px, 떠 있는 바)마다의 크기와 자리를 함께 정하고(ADR-100), 버퍼링의 스피너(`.audio-icon-loading`)와 같은 자리를 번갈아 쓴다. 플레이어 파일을 고치던 세션이 끝나 이번에 바꿀 수 있게 되었지만, 단추 셋의 크기와 재생 e2e를 함께 다시 맞춰야 해서 설정 줄의 아이콘과 함께 후속으로 남겼다.
- **취소 X가 커졌다.** 옛 X는 24칸을 꽉 채워 그려 크기를 줄여 두었다(`#bm-select-cancel-btn` 1.5rem, `#verse-select-cancel-btn` 1.2rem). Phosphor의 `x`는 상자의 62%라 그 덮어쓰기를 없애 옆의 아이콘과 같은 상자를 쓴다. 그려지는 X는 약 12px에서 18px, 9.6px에서 13.6px로 커지고 옆의 쓰레기통(약 19px)과 비슷하다.
- **패키지를 의존성으로 두지 않았다.** 배포본을 받아 쓰는 아이콘 50개 남짓의 경로만 옮겼다(번들러 없음). 아이콘 글꼴과 바깥 요청은 없다. `THIRD-PARTY-NOTICES.md`는 `LICENSE`처럼 저장소에만 두고 배포 목록에 넣지 않는다. 배포하는 코드의 고지는 `helpers.js`의 주석이 맡는다.

## 사용자 확인 대기

- 아이콘 이름을 고르기 어려웠던 자리(PM의 기본값):
  - 모아 읽기 `book-open-text`(Phosphor에 책과 재생을 합친 아이콘이 없다. 전 Material `play_lesson`)
  - 선택 바의 이동 `folder`(이동을 뜻하는 아이콘이 없어 iOS 파일 앱처럼 폴더)
  - 북마크 목록 단추 `bookmarks`(시안은 `list`)
  - 월간 보기 `grid-nine`, 목록 보기 `list-bullets`(시안은 `grid-four`, `list`)
  - 내보내기와 가져오기 `upload-simple`과 `download-simple`(위아래 짝), 공유는 `export`
  - 플레이어의 앞 장과 다음 장 `skip-back`, `skip-forward`의 Regular(시안은 Fill)
- Bold 예외 둘(선택 원의 체크, 손잡이의 점), 탭 아이콘 상자 1.85rem(대안 1.7rem은 위 「확정 · 근거」의 충돌이 있다), 탭의 움직임의 값(눌림 0.92, 커지는 움직임 1.06, 시간), 취소 X의 크기, 재생과 일시정지를 CSS 그림으로 둔 것.

## 검증

- `origin/release/3.0`(97b9868a)을 합친 뒤 유닛 3,596개 통과(`node --test tests/unit/*.test.js`), 타입 검사 통과. 새 유닛: `icon`의 SVG 형식, `HEADER_ICON_PATHS`가 `ICON_PATHS`를 가리키는지, `ICON_PATHS`의 경로 형식과 Fill의 짝, `index.html`의 경로가 모두 `ICON_PATHS`에 있고 `<use>`가 있는 경로를 가리키는지.
- e2e: 아이콘의 그림과 크기를 재던 시험(`test_small_top_bar.py`의 그림 끝과 선 굵기, 「오늘」 아이콘, `test_cite_sheet.py`의 뒤로 단추, `test_bookmark_ribbon.py`의 주석)을 채운 그림에 맞게 고쳤다. 새 e2e: 고른 탭과 검색 원형, 큰 화면 상단 바의 탭이 Fill인지, 움직임 줄이기에서 전환이 없는지(`test_tabbar.py`).
- 관련 e2e 열 파일(`test_small_top_bar.py`, `test_bookmark_ribbon.py`, `test_cite_sheet.py`, `test_tabbar.py`, `test_top_bar.py`, `test_profile_menu.py`, `test_bookmark_popover.py`, `test_bookmark_select_delete.py`, `test_bookmark_sort.py`, `test_bookmark_folders.py`) 256개 통과(탭 움직임을 넣기 전).
- 관련 e2e 열세 파일(위 열 파일과 `test_settings.py`, `test_side_panel.py`, `test_dock_sides.py`) 437개: 431개 통과, 6개 실패. 실패는 실행 도중에 `release/3.0`을 합쳐 시험 사본과 코드가 어긋난 것과 부하였고, 합친 뒤의 사본으로 다시 돌려 모두 통과했다.
- 전체 e2e(`release/3.0` 97b9868a를 합친 뒤, 57819bce): 2,491개 통과, 7개 실패, 6개 건너뜀(1시간 56분, 다른 세션과 기계를 나눠 써 부하가 컸다). 실패 일곱 가운데 둘은 알려진 실패(이슈 #1063의 `test_note_tooltip.py`와 `test_lectionary_view.py`의 각 하나)다. 셋(`test_calendar_view.py`의 옆 달 준비, `test_navigation.py`의 머리말 제목, `test_season_background.py`의 다음 시작 색)은 따로 다시 돌려 통과했다. `test_office_compline.py::test_narrow_row_follows_the_pressed_tab`은 `release/3.0`(97b9868a)에서도 같이 실패해 이번 변경과 상관없다.
- `test_season_background.py::test_pinned_greeting_row_looks_the_same_at_the_top`의 글자 24, 폭 390 경우가 이번 변경에서 실패했다. 고정한 인사말 줄과 고정하지 않은 줄의 화면을 견주는 시험인데, 고정한 줄은 따로 합성되어 소수 자리(x 320.42)에 선 프로필 단추의 채운 아이콘 가장자리 한 화소가 채널 6만큼 다르게 칠해졌다(두 상태에서 단추의 자리는 같다). 옛 선 아이콘에서는 그 차이가 3 아래였다. 띠나 자리의 차이를 잡는 시험의 뜻은 그대로 두고, 「채널 차이가 3을 넘는 화소가 8개 이하이고 가장 큰 차이가 24 이하」로 고쳤다. 인사말 아래 칸을 2px 옮기면 9천여 화소가 달라져 여전히 실패한다(변이 검사).
- 손으로 본 것(headless Chromium): 폭 320px 글자 24에서 탭 바와 제목 표시줄이 넘치지 않는다. 고대비(`forced-colors: active`)에서 탭 바와 제목 표시줄의 아이콘이 보이고 고른 탭은 Fill로 구별된다. 고른 탭의 원과 탭 바의 높이를 고치기 전과 비교했다(위).
- PR 전 리뷰(superpowers `requesting-code-review`, 이슈의 「구현할 내용」과 대조): 동작의 결함은 없었다. 라이선스 문장(ADR-108 §1)과 배포 코드의 MIT 허가 문구, 주석 다섯 곳, 지운 함수 자리의 빈 줄을 고쳤다.

## 갱신한 문서

- `docs/decisions/108-phosphor-icons.md`: 새 ADR
- `docs/decisions/029-mobile-tab-bar.md`, `030-morphing-tab-bar.md`: 아이콘과 그 크기를 ADR-108이 대체
- `docs/decisions/010-bookmark-feature.md`, `035-bookmark-reading-view.md`: Material 아이콘을 Phosphor로
- `docs/decisions/092-profile-menu-and-settings-list.md` §5: 설정 줄의 아이콘은 후속
- `DESIGN.md`: 아이콘 규칙(§3), 탭 바의 Fill과 움직임(§7), 아이콘 크기와 선 굵기(§8), 토큰
- `docs/topics/design-system.md`: 「아이콘」의 지금 동작과 자리마다의 표, 결정, 남은 일
- `docs/topics/routing.md`, `docs/topics/liturgical.md`: 오른쪽 끝 단추를 미는 거리, 「오늘」의 그림
- `docs/design/redesign-screens.md`: 고칠 ADR 표
- `docs/architecture.md`: ADR 인덱스
- `THIRD-PARTY-NOTICES.md`: 새 파일
