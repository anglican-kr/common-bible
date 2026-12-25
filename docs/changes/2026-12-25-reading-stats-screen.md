---
pr: 1203
date: 2026-12-25
branch: feat/938-stats-screen
title: "feat: 독서 통계 화면과 회차마다의 그림 (anglican-kr/common-bible#938)"
---

## 요약

이슈 #938의 5단계를 ADR-102와 설계 `docs/design/reading-grid.md` §6, §8, §12, §13, §17대로 구현했다. 프로필 메뉴의 「독서 통계」(「설정」 바로 위)가 통계 화면 `/stats`(홈 탭)를 연다. 지금은 「성서 읽기」 한 묶음이다.

- 휴대폰은 설정 화면처럼 ‹ 단추가 메뉴가 열린 홈으로 돌아가고, 큰 화면도 패널이 아니라 화면이며 ‹ 단추가 들어온 화면으로 돌아간다(ADR-092 §3의 예외). 주소로 바로 열면 홈으로 가서 메뉴를 연다.
- 격자(확대 없이 전체 보기): `canvas` 하나에 157 × 226의 비트맵을 보간 없이 카드의 폭(720px까지)에 맞춰 그린다. 그림이 있으면 이번 회차에 읽은 칸은 그림의 색, 읽지 않은 칸은 가림 색(라이트 `#e6e2da`, 다크 `#000000`)이고, 그림이 없으면 두 가지 색의 격자다. 완독 직후에는 앞 회차의 그림 전체와 제목, 작가, 연도를 보인다.
- 그림 정하기(§6): 연결한 기기는 정하기 전에 동기화 한 번을 마치고, 정한 기록을 저장한 뒤 동기화로 올린 것을 확인하고서야 그림을 받는다. 확인하지 못하면 그 기록을 거두고, 앱을 열 때의 첫 동기화 전에 오래된 고르기를 거둔다. 차례는 `reading-rounds.js`의 `choosePicture`가 맡고, 동기화 한 번을 기다리는 함수는 `state-machine.js`의 `syncOnce`다.
- 받은 그림은 사용자 자료 DB의 `meta` 저장소에 `art:<식별자>`로 두어 오프라인에서도 보인다. 줄 수가 다르면 다시 받고, 지금 회차와 바로 앞 회차가 아닌 그림은 지운다.
- 숫자: 완독 횟수, 최근 완독일(있을 때만), 이번 회차의 비율. 상태마다의 글(받는 중, 목록이나 그림을 받지 못함, 오프라인, 동기화 실패, 그림 없음, 통계를 불러오지 못함)과 「다시 시도」.
- 접근성: `canvas`의 대체 글(이번 회차의 칸 수와 비율, 그림이 없으면 그 사실), 스크린 리더에만 읽히는 책마다의 비율 목록, 상태 줄의 라이브 영역.
- `routing.js`의 임시 `import "./reading-grid.js"`를 지우고 `stats.js`가 가져온다. 새 모듈은 셸 목록과 `docs/topics/bookmark.md`의 소유 코드에 넣었다.

## 확정 · 근거

- 화면의 글은 설계 §12의 것을 그대로 썼다. 설계에 없던 글과 값(완독 직후의 1회차 「첫 번째」, 비율의 소수점 표기, 숫자 줄의 모양, 스크린 리더용 글, 두 가지 색 격자의 읽은 칸 `--grid-read`, 메뉴 아이콘)은 Claude 판단이고 사용자 확인을 기다린다. 목록과 안은 설계 §19 「사용자 확인 대기」에 있다.
- 설계와 다르게 한 것: IndexedDB가 없는 기기는 같은 페이지 안에서 그림을 다시 받지 않는다. 저장한 그림의 가로가 157칸이 아니면 다시 받는다. 정하기의 결과가 나오기 전에는 그 아래 한 줄을 비워 둔다. `bible-units.json`을 얻지 못하면 숫자도 두지 않는다. 까닭은 설계 §19 「설계와 다르게 한 것」.
- 가림 색의 라이트 값은 데이터 저장소 `scripts/gen_art.py`의 `COVER_LIGHT`와 같은 `#e6e2da`로 두었다. 바꾸지 않았다.
- 개인정보처리방침은 고치지 않았다. 그림 파일을 받는 요청은 「1-1. 서버 접속 기록」의 「파일을 받을 때마다」에, 회차 기록(받은 그림의 식별자와 마친 때)은 「1-3. 기기에만 저장되는 정보」의 「읽기 기록」에 해당한다. 받은 그림 자체는 개인정보가 아니다. 운영자가 새로 처리하는 정보가 없다(#1186 뒤의 구조, `docs/writing.md` 「개인정보 처리방침」).
- CSP는 고칠 것이 없다(설계 §16). 그림은 같은 출처의 JSON이고 `ImageData`로 그린다.
- 홈 히어로의 이번 주 줄을 통계 화면으로 가는 링크로 바꾸는 일(ADR-103 §6)은 이 PR의 범위 밖이라 하지 않았다.

## 검증

- `npm run typecheck` 통과.
- `node --test tests/unit/*.test.js` 전부 통과. 더한 시험: `stats.test.js`(새 파일, 숫자와 글), `reading-rounds.test.js`(그림 파일의 형식 검사, 완독 직후, 고르기 표시, `choosePicture`의 경우마다), `state-machine.test.js`(`syncOnce`의 성공, 도는 사이클의 다음 번, 새 기기 식별자를 만든 사이클의 다음 번, 실패, 이미 오프라인, 병합 저장 실패, 꺼짐과 동의 필요, 켜지는 중, 한도, 연결 해제, 첫 사이클 전의 `dropStalePick`, 병합 뒤 `readingStats.refresh`), `store-v2.test.js`(표시와 `withdrawPick`, `dropStalePick`), `reading-grid.test.js`(`allCells`, `gridDrawSize`), `profile-menu.test.js`(`menuRows`).
- e2e(`pyenv exec python -m pytest`, 작업 폴더 서버 8093): 새 파일 `test_reading_stats.py` 15개 통과(받는 중에 들어온 병합, 끝까지 스크롤하면 마지막 카드가 탭 바 위로 다 올라옴(390px와 320px의 가장 큰 글자, 완독 직후), 메뉴로 들어가고 돌아오기 휴대폰과 큰 화면, 주소로 바로 연 경우, 처음 연 사람의 `first`(통독 횟수 2인 기록), 읽은 칸은 그림의 색이고 읽지 않은 칸은 가림 색(`canvas`의 픽셀), 사용자 자료 DB의 저장, 다시 열기와 오프라인의 저장한 그림, 목록과 그림 받기 실패와 「다시 시도」, 오프라인에서 처음 연 상태, 완독 직후, 다음 회차의 다른 그림, 다크의 가림 색, 같은 기기의 두 탭). `test_profile_menu.py` 31개(연결하지 않은 사람의 메뉴의 줄을 고침. 사진 메뉴 시험 하나가 파일 전체를 돌릴 때 한 번 실패했고 혼자 두 번 돌려 통과), `test_settings_popover.py` 23개 통과.
- 화면 그림: `/home/joshua/projects/common-bible-newdesign/stats-screen.png`(합성 그림, 상태와 크기마다), `stats-screen-prodigal.png`(로컬 데이터의 「돌아온 탕자」). 저장소에 넣지 않았다.

## 갱신한 문서

- `docs/decisions/102-reading-grid-picture.md`: 상태(5단계까지 구현, 6단계 남음).
- `docs/decisions/092-profile-menu-and-settings-list.md`: 상태 줄(「독서 통계」 구현).
- `docs/design/reading-grid.md`: §19 「5단계 구현에서 정한 것」(코드의 자리, 설계와 다르게 한 것, 사용자 확인 대기, 6단계가 알 것).
- `docs/topics/bookmark.md`: 「독서 통계 화면」, 격자의 그리기, 소유 코드에 `stats.js`.
- `docs/topics/routing.md`: `/stats`와 ‹ 단추.
- `docs/topics/cache-release.md`: 그림의 저장 자리.
- `docs/architecture.md`: 모듈 지도의 `stats.js`, 불러오는 차례, 프로필 메뉴의 줄, 영속 데이터의 `bible-round-pick-pending`과 `meta`의 `art:<식별자>`, ADR-102의 상태.
- `DESIGN.md`: 토큰 `--grid-cover`, `--grid-read`, `--grid-line`, `--grid-label`과 「독서 통계」 부품.
- `docs/design/seasonal-visual-system.md`: 가림 색과 두 가지 색 격자의 토큰.
- `docs/design/redesign-screens.md`: 상태 줄.
- `docs/roadmap.md`: #938의 진행.

## 리뷰 반영

PR 전 리뷰(superpowers `requesting-code-review`, 설계 §6, §7, §8, §12, §13, §15와 대조). 치명 0, 중요 1, 사소 7.

- 중요: 정하기와 그림 받기가 도는 동안 동기화가 합친 기록으로 다시 그리면 그리기만 하고 정하기를 다시 하지 않아, 같은 회차에 남은 다른 기기의 그림이나 마친 회차를 화면이 놓쳤다. 도는 정하기가 끝나면 한 번 더 정하게 고쳤다. e2e `test_a_merge_while_the_picture_is_fetched_shows_the_merged_picture`(고치기 전 코드에서 실패를 확인).
- `syncOnce`가 새 기기 식별자를 만든 사이클을 올린 것으로 셌다. 그다음 사이클을 기다리게 고쳤다(유닛 시험).
- 이미 오프라인 상태이고 기기도 오프라인이면 `syncOnce`가 20초를 기다렸다. 바로 실패로 고쳤다(유닛 시험).
- 기다리는 한도가 올리기 도중에 지나 거둔 기록이 되찾아지지 않는 경로를 설계 §19에 적었다(고치지 않음, 까닭과 재검토 조건도 적음).
- `data-fetch.js`의 자리를 잃은 타입 주석, 화면을 떠난 뒤 남는 관찰자, 큰 화면에서 통계 화면에 있을 때 메뉴의 「독서 통계」가 같은 화면을 한 번 더 쌓던 일, 인터넷이 돌아올 때 제목을 다시 알리던 일을 고쳤다.

PR 뒤 리뷰(`/code-review xhigh --fix --include-pre-existing`) 1회차, important 1.

- 위의 고침(정하는 동안 미룬 다시 그리기를 끝난 뒤 한 번 더 정하기)이 실패 뒤에도 다시 정해, 다른 기기의 파일이 바뀌는 동안 올리기가 계속 실패하면 사이클마다 정하고 거두기를 백오프 없이 되풀이할 수 있었다. 실패로 끝났으면 이번 회차에 그림 기록이 생겼을 때만 다시 정하게 고쳤다(`decideAgain`, 유닛 시험).
- 그 회차에 영속 데이터 표(`docs/architecture.md` §5)에 새 키와 `meta`의 `art:<식별자>`가 없던 것도 더했다.

2회차, important 1.

- 두 탭 e2e의 둘째 탭이 저장소를 다시 채워(채웠다는 표시를 탭마다 따로인 `sessionStorage`에 두었다) 첫 탭이 정한 기록을 지우고 같은 그림을 다시 정해, 시험이 두 탭이 기록을 함께 쓰는지 보지 못했다. 표시를 `localStorage`에 두고, 둘째 탭이 첫 탭의 기록(같은 시각)을 그대로 쓰는지 본다.

3회차: important 없음.

리뷰 뒤 `origin/release/3.0`을 머지 커밋으로 합쳤다(#1200, 아이콘을 Phosphor로). 충돌은 `profile-menu.js`의 메뉴 줄 하나였고, 줄의 차례(`menuRows`)는 이 PR대로 두고 아이콘은 #1200의 `icon`과 `ICON_PATHS`로 그린다. 「독서 통계」의 아이콘은 Phosphor 2.1.1의 `chart-bar`(Regular)로 `ICON_PATHS.chartBar`에 더했다(`docs/topics/design-system.md`의 아이콘 표). 그 뒤 #1202(유리와 `--hover-tint`)를 한 번 더 합쳤고, 「다시 시도」의 누름과 호버는 `--hover-tint`로 맞췄다.

## 릴리스 노트에 쓸 줄(초안, 고르는 것은 사용자)

3.0의 「새 기능」에 한 줄이다. 설계 §17의 초안 셋이다.

1. 프로필 메뉴의 ‘독서 통계’에서 성서를 읽은 만큼 드러나는 그림을 볼 수 있습니다. 성서를 모두 읽을 때마다 새 그림이 나옵니다.
2. 성서를 읽으면 한 절씩 그림이 드러나는 ‘독서 통계’를 더했습니다. 처음 그림은 렘브란트의 “돌아온 탕자”입니다.
3. ‘독서 통계’에서 지금까지 읽은 성서를 그림 한 장으로 보고, 완독 횟수와 최근 완독일을 볼 수 있습니다.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
