# 오디오 연속 재생 2단계 구현 계획

> **에이전트 작업자에게:** 필수 하위 스킬은 superpowers:subagent-driven-development(권장) 또는 superpowers:executing-plans다. 작업마다 단계를 체크 상자(`- [ ]`)로 따라간다.

**목표:** 오디오 바를 재생 단추와 장 이름만 있는 단순한 바로 바꾸고, 바를 누르면 올라오는 플레이어 시트에서 위치, 앞뒤 장, 재생 속도, 타이머를 다룬다. 타이머는 시간이 되면 30초 동안 소리를 줄이며 멈춘다.

**구조:** 시트는 새 모듈 `js/app/audio-sheet.js`가 그리고, 다른 시트와 같은 도우미(`overlay.js`의 `createOverlay`, `attachSheetDrag`)를 쓴다. 시트는 소리를 따라 화면을 옮길 때 닫히지 않고 옮기기를 미루지도 않는다(`createOverlay`의 새 옵션 `followsAudio`). 타이머와 소리 경로(Web Audio)는 새 모듈 `js/app/audio-timer.js`에 두고 재생 모듈(`audio-engine.js`)만 그것을 부른다. 화면 모듈은 재생 모듈의 함수로 타이머를 맞춘다.

**기술:** 프레임워크 없는 ES 모듈과 JSDoc 타입 검사(`// @ts-check`, `npm run typecheck`), 유닛은 `node --test`(표시한 구간을 잘라 vm에서 실행), e2e는 Playwright(Python, `pytest`, 시계는 `page.clock`).

**설계:** `docs/design/continuous-audio.md`(§3 동작, §4 화면, §5 만드는 방법, §6 단계와 시험, §8 풀지 못한 것), 결정은 `docs/decisions/073-continuous-audio.md`(§4 타이머, §5 바와 시트, §6 재생 모듈). 실행자는 사람은 둘 다 읽는다. 1단계 계획은 `docs/design/continuous-audio-plan.md`다.

## 전체 제약

- 프로젝트 브랜치 `feat/continuous-audio`를 dev에서 다시 딴다(설계 §6). 토픽 브랜치는 거기서 따고 PR은 그 브랜치로 연다. 2단계가 끝나면 `feat/continuous-audio`를 dev로 머지하는 PR을 연다. 머지는 늘 사용자에게 묻는다(CLAUDE.md).
- PR마다 원장 `docs/changes/<YYYY-MM-DD>-<slug>.md`을 쓰고, 그 PR이 바꾼 동작을 `docs/topics/audio.md` 「지금 동작」에 같은 PR에서 적는다. PR을 열면 코드 리뷰를 돌린다(`/code-review`, 구현이 큰 PR 1와 나는 xhigh).
- 새 JS 파일은 `// @ts-check`와 `"use strict";`로 시작하고, `docs/topics/audio.md` 「소유 코드:」와 `sw.js` `SHELL_FILES`(오디오 플레이어 줄 다음)에 더한다. `npm run typecheck`가 그 파일을 실제로 검사하는지 본다.
- 바깥 호출자가 쓰는 이름(`showAudioPlayer`, `hideAudioBar`, `applyAudioShow`, `window.getCurrentAudio`, `window.toggleAudio`)과 뜻은 그대로 둔다.
- 소리 경로(`AudioContext`, `MediaElementAudioSourceNode`, `GainNode`)는 타이머를 처음 고를 때 만들고 앱이 켜져 있는 동안 닫지 않는다. 만들 수 없으면 경로 없이 재생하고 타이머는 시간이 되면 줄이지 않고 멈춘다(ADR-073 §6, 설계 §5).
- 화면의 글은 설계 §4의 것을 그대로 쓴다: 바 「플레이어 열기, 창세기 2장, 1분 23초 지남」, 시트의 단추 「앞 장」, 「다음 장」, 「재생」/「일시정지」, 「재생 속도 1배속」, 칸 이름 「재생 속도」, 「타이머」, 고르기 「끄기」, 「30분」, 「1시간」, 「1시간 30분」, 「2시간」, 설명 「시간이 되면 30초 동안 소리를 줄이며 멈춥니다」, 타이머 칸의 읽기 「타이머, 꺼짐」/「타이머, 28분 남음」, 알림 「타이머를 30분으로 맞췄습니다.」, 「타이머를 껐습니다.」, 「타이머가 끝나 재생을 멈췄습니다.」, 넘어간 장의 안내 「창세기 3장 오디오 파일을 준비 중입니다.」(사용자 결정 2026-12-10). 기능과 화면의 글 모두 「잠들기 타이머」가 아니라 「타이머」다. 화면의 글에 낫표를 쓰지 않는다(`tests/unit/screen-text.test.js`).
- 색과 크기는 설계 §4의 토큰을 쓴다(`--font-sm`, `--font-2xs`, `--text-secondary`, `--text-tertiary`, `--accent`, `--theme`, `--radius-xl`, `--shadow-sheet`, `--shadow-drawer`, `--touch-target`). 켜진 타이머 칸의 옅은 칠은 `color-mix(in srgb, var(--accent) 12%, transparent)`다. `:hover`는 `@media (hover: hover)` 안에 두고, 큰 화면 조건은 다른 시트와 같은 `(min-width: 700px) and (min-height: 600px)`만 쓴다(`tests/unit/helpers.test.js`).
- 아이콘은 `helpers.js`의 `HEADER_ICON_PATHS`에 경로를 더하고 `headerIcon(d)`로 만든다(24칸, 끝과 이음이 둥근 선). 더할 것은 `chapterPrev`(막대와 왼쪽 삼각형), `chapterNext`, `moon`, `chevronUp`이다. 크기는 쓰는 곳의 클래스로 rem을 준다.
- dev 전용 재생 기록(`PLAY_LOG`)은 남긴다. 재생 모듈이 새로 하는 일(타이머 켬과 끔, 타이머로 멈춤, 소리 경로를 만듦과 못 만듦)도 `_log`로 적어, 아이폰 확인의 기록으로 읽을 수 있게 한다.
- 작업마다 `npm run typecheck`와 `node --test tests/unit/*.test.js`를 돌린다. e2e는 그 작업의 새 시험만 `-k`로 돌리고, PR을 열기 전에 바꾼 e2e 파일을 한 번씩 돌린다. 작업 폴더에서는 `docs/workflow.md` 「작업 중 함정」의 「e2e 서버」, 「e2e 사본」대로 다른 포트(8091)를 쓴다.

## 검토할 곳

시험이 직접 다루지 않던 경우 가운데 사용자가 겪기 쉬운 다섯이다. 각 줄의 시험은 맡은 작업에 더했다.

1. 시트를 열어 둔 채 장이 끝나면, 화면은 다음 장으로 옮기고 시트는 열린 채 새 장의 이름과 시간을 보여야 한다(작업 3의 `test_시트를_연_채_장이_끝나면_시트는_열린_채_다음_장을_보인다`).
2. 시트를 열어 둔 채 다음 장의 mp3를 받지 못하면, 시트는 닫히고 바 자리에 안내가 나와야 한다. 시트에 남은 컨트롤은 비운 플레이어를 가리킨다(작업 3의 `test_시트를_연_채_mp3를_받지_못하면_시트를_닫고_안내를_보인다`).
3. 일시정지한 채 타이머 시간이 되면 재생하지 않고 타이머만 꺼야 한다(작업 6의 `test_일시정지한_채_시간이_되면_타이머만_끈다`).
4. 타이머를 켠 채 장 화면을 떠나면 타이머가 꺼져야 한다. 멈추기 직전에 큰 소리가 나지 않게 소리 크기는 그대로 두고, 다시 와서 재생하면 1로 돌아와 소리가 작게 시작하지 않는다(작업 6의 `test_장_화면을_떠나면_타이머가_꺼진다`).
5. 소리를 줄이는 30초 사이에 일시정지했다가 다시 재생하면, 남은 시간에 맞는 크기에서 이어 줄여야 한다. 처음부터 1로 돌아가거나 0에 멈추지 않는다(작업 5의 `fadePlan`, 작업 6의 `test_줄이는_사이_멈췄다_재생하면_남은_만큼_이어_줄인다`).

---

## PR 1. 바와 플레이어 시트

### Task 1: 소리를 따라 옮기는 화면에서 시트가 닫히지 않고 옮기기를 막지 않는다

**파일:** 고치기 `js/app/overlay.js`, `js/app/routing.js`(`route`, `replaceRoute`), `js/app.js`(`window.userBusy`), `js/types.d.ts`(`window.appOverlay`), 시험 `tests/unit/overlay.test.js`

**인터페이스:**
- 내는 것:
  - `createOverlay({ ..., followsAudio?: boolean })` 기본값 거짓. 등록부(`_overlayRegistry`)의 항목에 함께 둔다.
  - `anyOverlayShown(opts?: { exceptFollowsAudio?: boolean }): boolean` 참이면 `followsAudio` 시트를 세지 않는다. 인자가 없으면 지금과 같다(자동 업데이트는 시트가 열려 있으면 다시 불러오지 않는다, ADR-067 §2).
  - `closeAllOverlays(opts?: { keepNonBlocking?: boolean, keepFollowsAudio?: boolean })` `keepFollowsAudio`면 `followsAudio` 시트를 닫지 않는다.
  - `route(opts?: { pageView?, keepNonBlocking?, followsAudio?: boolean })` `followsAudio`면 `closeAllOverlays({ keepFollowsAudio: true })`. `replaceRoute(path)`는 `route({ pageView: false, followsAudio: true })`를 부른다.
  - `window.userBusy`는 `anyOverlayShown({ exceptFollowsAudio: true })`를 쓴다(설계 §3 「플레이어 시트는 빼고」).

- [ ] **단계 1: 실패하는 시험을 쓴다.** `tests/unit/overlay.test.js`에 둘을 더한다.
  - `followsAudio: anyOverlayShown은 기본으로 세고, exceptFollowsAudio면 빼고 센다`: `followsAudio: true` 시트 하나만 연다. `anyOverlayShown()`은 참, `anyOverlayShown({ exceptFollowsAudio: true })`는 거짓. 보통 시트를 하나 더 열면 둘 다 참.
  - `closeAllOverlays: keepFollowsAudio는 followsAudio 시트만 남기고 나머지를 닫는다`: 두 시트를 열고 `closeAllOverlays({ keepFollowsAudio: true })`. `followsAudio` 시트는 `isOpen`이 참이고 `hidden`이 거짓, 보통 시트는 닫히고 숨는다. 인자 없이 부르면 둘 다 닫힌다.
- [ ] **단계 2:** `node --test tests/unit/overlay.test.js`. 기대: 두 시험이 실패.
- [ ] **단계 3:** 위 인터페이스대로 고친다. `route`의 JSDoc에 `followsAudio`의 뜻(재생 모듈이 소리를 따라 옮길 때만 쓴다)을 적는다.
- [ ] **단계 4:** 같은 명령으로 통과. `npm run typecheck`, `node --test tests/unit/*.test.js`도 통과.
- [ ] **단계 5:** 커밋 `feat: 소리를 따라 옮기는 화면에서 열어 둘 시트`.

### Task 2: 단순한 바와 플레이어 시트, 위치와 속도를 시트로 옮긴다

**파일:**
- 만들기: `js/app/audio-sheet.js`
- 고치기: `index.html`(`#cite-sheet` 다음에 `#audio-sheet`), `js/app/audio-player.js`, `js/app/audio-engine.js`(`chapterName`), `js/app/helpers.js`(`HEADER_ICON_PATHS`), `css/style.css`, `sw.js`, `js/types.d.ts`, `docs/topics/audio.md`(소유 코드)
- 시험: `tests/unit/audio-player.test.js`, `tests/e2e/test_audio.py`, `tests/e2e/test_audio_controls.py`, `tests/e2e/test_audio_continuous.py`, `tests/e2e/test_safe_area_sides.py`

**인터페이스:**
- 쓰는 것: 작업 1의 `createOverlay({ followsAudio: true })`.
- `audio-engine.js`가 내는 것: `chapterName(spot: AudioSpot): string | null` 「창세기 2장」, 머리말은 「집회서 머리말」, 목록에 없는 책은 `null`. 잠금 화면의 이름(`_showOnLockScreen`)도 이 함수를 쓴다.
- `audio-player.js`의 새 구간 `PLAYER_LABELS`(바깥 import 없이 vm에서 실행): `formatTime(sec)`(지금 함수를 옮긴다), `elapsedSpeech(sec: number): string` 「1분 23초」, 60초 아래는 「23초」, 0이나 숫자가 아니면 「0초」, `openLabel(name: string | null, sec: number): string` 「플레이어 열기, 창세기 2장, 1분 23초 지남」(이름이 없으면 그 부분을 뺀다).
- 바(`#audio-bar > .audio-player`): `button.audio-play-btn`(지금 아이콘 그대로), `button.audio-open-btn`(`aria-label`은 `openLabel`, 안에 `.audio-title` 장 이름, `.audio-time` 「1:23 / 3:50」, `.audio-timer-badge`(숨김. 작업 6이 채운다), `.audio-open-icon` 위로 펼침 아이콘), 그 아래 `.audio-line`(3px, 채움은 `--fill`). 진행선은 보이기만 한다. 포커스를 돌려줄 컨트롤은 `BAR_CONTROLS = ["audio-play-btn", "audio-open-btn"]`이다. 장 이름은 바를 그릴 때와 플레이어의 `loadstart`에 `chapterName(spot())`으로 다시 읽는다(본문을 받지 못해 화면이 앞 장에 남아도 바는 재생 중인 장을 보인다, 설계 §3).
- 시트(`index.html`의 정적 구조, `#cite-sheet`와 같은 차례): `<aside id="audio-sheet" role="dialog" aria-labelledby="audio-sheet-title" hidden>` 안에 `#audio-sheet-resize`, `#audio-sheet-handle`, `<header id="audio-sheet-header">`(`h2#audio-sheet-title`, `button#audio-sheet-close.sheet-close` 「닫기」), `#audio-sheet-body`. 뒤를 막지 않는 시트다(`modal: false`, 가림막 없음, `aria-modal` 없음). Escape 키는 포커스가 시트 안에 있을 때만 시트를 닫고 문서의 다른 Escape 처리는 실행되지 않는다(`closeOnEsc`는 끄고 시트 패널의 `keydown`이 `stopPropagation()`한 뒤 닫는다, 장 고르기 패널과 같다). `returnFocus: false`이고 포커스는 `onClose`가 돌려준다. 포커스가 시트 안(또는 어디에도 없을 때)이면 바의 열기 단추로, 그 단추가 다시 그려져 사라졌으면 새 바의 것으로 준다. `initialFocus`는 닫기 단추, `followsAudio: true`. 작은 화면은 내용 높이의 바텀 시트(`max-height: 90vh`, 손잡이로 끌어 닫기 `attachSheetDrag`, 닫지 않는 놓기는 내용 높이로 돌아간다 `fitContent: true`), 큰 화면은 다른 시트와 같은 오른쪽 패널(`attachSheetResize`).
- 시트의 몸통(이 작업에서는 위치와 속도까지): `input.audio-sheet-progress[type=range]`(`aria-label` 「재생 위치」, 지금 바의 진행 막대와 같은 동작: 끄는 동안 `seek`, 놓을 때 멈춰 있으면 `savePosition`), 그 아래 양 끝의 `.audio-sheet-elapsed`, `.audio-sheet-duration`, 맨 아래 `button.audio-sheet-speed`(큰 글자 「1×」와 아래 「재생 속도」, `aria-label` 「재생 속도 1배속」, 누를 때마다 1, 1.25, 1.5, `setRate`와 `announce`는 지금 속도 단추와 같다).
- `audio-sheet.js`가 내는 것: `openPlayerSheet(returnFocusEl?: HTMLElement): void`, `closePlayerSheet(): void`, `drawPlayerSheet(): void`(열려 있으면 플레이어의 지금 상태로 다시 그린다). 시트는 열 때 `element()`에 리스너를 달고(자기 `AbortController`) 닫을 때 뗀다.
- 세로 화면의 떠 있는 바는 장 이름이 6rem보다 좁아지면 시간을 숨긴다(컨테이너 쿼리). 스크롤로 줄인 미니(`body.tabbar-collapsed`)는 재생 단추, 장 이름, 진행선, 켜져 있을 때 타이머만 남기고 시간과 펼침 표시를 숨긴다. 가로의 바는 모두 보이고 폭이 모자라면 시간, 타이머 순서로 숨긴다(설계 §4). 바에서 빠진 `.audio-progress`, `.audio-speed-btn`의 규칙과 `.audio-speed-btn:active`의 줄은 지운다.

- [ ] **단계 1: 실패하는 시험을 쓴다.**
  - 유닛 `audio-player.test.js`에 `PLAYER_LABELS`: `elapsedSpeech(83) === "1분 23초"`, `elapsedSpeech(23) === "23초"`, `elapsedSpeech(NaN) === "0초"`, `openLabel("창세기 2장", 83) === "플레이어 열기, 창세기 2장, 1분 23초 지남"`, `openLabel(null, 0) === "플레이어 열기, 0초 지남"`, `formatTime(230) === "3:50"`.
  - e2e `test_audio.py`에 `open_player_sheet(page)` 도움 함수(`.audio-open-btn`을 누르고 `#audio-sheet:not([hidden])`을 기다린다)와 셋:
    - `test_바는_장_이름과_시간을_보이고_시트_열기를_읽는다`: 가짜 오디오로 `gen/1`을 연다. `.audio-title`이 「창세기 1장」, `.audio-open-btn`의 `aria-label`이 「플레이어 열기, 창세기 1장, 0초 지남」. `currentTime`을 83으로 두고 `timeupdate`를 보내면 「1분 23초 지남」, `.audio-time`이 「1:23 / 1:40」.
    - `test_바를_누르면_플레이어_시트가_열리고_닫기로_닫힌다`: 시트가 보이고 `#audio-sheet-title`이 「창세기 1장」, `assert_sheet_close_button(page, "#audio-sheet-close")`. 닫기를 누르면 숨고 포커스가 `.audio-open-btn`으로 돌아온다. 다시 열어 포커스가 닫기 단추에 온 뒤 Escape를 누르면 숨고 포커스가 `.audio-open-btn`으로 돌아온다.
    - `test_큰_화면에서는_시트가_오른쪽_패널이다`: 1024×768에서 시트의 오른쪽 끝이 창의 오른쪽 끝과 같고 위쪽이 창 높이의 2.5% 근처다.
  - 옮길 시험(시트를 열고 시트의 컨트롤로): `test_audio_controls.py`의 `test_speed_btn_cycles_rates`, `test_seek_via_progress_input`, `test_seek_while_paused_saves_audio_position_at_once`, `test_audio_continuous.py`의 `test_넘어가도_재생_속도를_지킨다`, 진행 막대를 쓰는 `test_끝_가까이에서_처음으로_옮기면_넘어가지_않는다`와 `test_재생_기록은_앱이_시키지_않은_재생_위치_이동을_가린다`. `test_넘어가도_오디오_바의_키보드_초점을_지킨다`의 매개변수는 `.audio-play-btn`, `.audio-open-btn` 둘이다.
  - 고칠 시험(새 바의 배치): `test_audio.py`의 `test_portrait_bar_keeps_play_progress_and_speed`는 `test_portrait_bar_keeps_play_and_name`으로 바꿔, 지금 매개변수(폭, 글자 크기, 시간을 보이는지)마다 재생 단추와 장 이름과 진행선이 바 안에 있고, 시간을 보일 때 장 이름의 폭이 6rem 이상인지 본다. `_BAR_BOXES`, `_LONG_TIME`도 새 클래스로. `test_safe_area_sides.py`의 `test_landscape_dock_audio_keeps_every_control`은 재생 단추, 장 이름, 펼침 표시가 바 안에 있는지 보고, `test_dock_row_lines_up_with_the_body_text`의 오디오 매개변수는 `.audio-progress` 대신 `.audio-line`을 쓴다.
- [ ] **단계 2:** 유닛과 새 e2e를 돌려 실패를 본다(`pytest <e2e 사본>/test_audio.py -k "장_이름과_시간 or 시트가_열리고 or 오른쪽_패널" -v`).
- [ ] **단계 3:** 위 인터페이스대로 만든다. 시트의 CSS는 `#cite-sheet`의 규칙(위 모서리, 그림자, 들어오고 나가는 애니메이션, 큰 화면의 패널)을 따른다. 닫는 애니메이션이 끝나면 끌어서 바뀐 인라인 높이와 폭을 지운다(`attachSheetDrag`의 약속).
- [ ] **단계 4:** `npm run typecheck`, `node --test tests/unit/*.test.js`, 옮기고 고친 e2e(`test_audio.py`, `test_audio_controls.py`, `test_audio_continuous.py`, `test_safe_area_sides.py`)가 통과.
- [ ] **단계 5:** 커밋 `feat: 단순한 오디오 바와 플레이어 시트`.

### Task 3: 시트의 앞 장, 재생, 다음 장과 장이 넘어가도 열린 시트

**파일:** 고치기 `js/app/audio-sheet.js`, `js/app/audio-player.js`, `css/style.css`, 시험 `tests/e2e/test_audio_continuous.py`

**인터페이스:**
- 쓰는 것: 재생 모듈의 `go`, `toggle`, `spot`, `chapterName`, 작업 2의 `drawPlayerSheet`.
- 시트의 가운데 줄: `button.audio-sheet-prev`(`aria-label` 「앞 장」, `go(-1)`), `button.audio-sheet-play`(지름 약 68px, `--theme` 채움, `aria-label` 「재생」/「일시정지」, `toggle`), `button.audio-sheet-next`(「다음 장」, `go(1)`). 갈 장이 없으면 단추는 아무것도 하지 않는다(설계 §3, 잠금 화면과 같다).
- 시트의 제목과 시간은 플레이어의 `loadstart`, `loadedmetadata`, `timeupdate`로 고친다. 시트는 소리를 따라 옮기는 화면에서 열린 채로 있고(작업 1), 사용자가 다른 화면으로 가면 닫힌다(`closeAllOverlays`). `hideAudioBar`와 안내로 바꾸는 일(`showAudioUnavailable`)은 시트를 먼저 닫는다.

- [ ] **단계 1: 실패하는 시험을 쓴다.**
  - `test_시트의_다음_장_단추는_다음_장을_재생하고_화면을_옮긴다`: `gen/1`에서 시트를 열고 「다음 장」을 누른다. 주소가 `/gen/2`, 시트의 제목이 「창세기 2장」, 시트는 열려 있다.
  - `test_시트를_연_채_장이_끝나면_시트는_열린_채_다음_장을_보인다`: 시트를 열고 `ended`를 보낸다(연속 재생 켬). 주소가 `/gen/2`, 시트가 보이고 제목이 「창세기 2장」, `.audio-title`도 「창세기 2장」.
  - `test_다른_화면으로_가면_시트가_닫힌다`: 시트를 연 채 탭 바의 홈을 누른다. 시트와 바가 숨는다.
  - `test_시트를_연_채_mp3를_받지_못하면_시트를_닫고_안내를_보인다`: 시트를 연 채 플레이어에 `error`를 보낸다(지금 `test_재생하던_장의_mp3를_받지_못하게_되면_안내를_알린다`의 방법). 시트가 숨고 `.audio-unavailable`이 보인다.
- [ ] **단계 2:** `-k "시트의_다음_장 or 시트를_연_채 or 시트가_닫힌다"`로 실패를 본다.
- [ ] **단계 3:** 위 인터페이스대로 만든다.
- [ ] **단계 4:** 새 시험과 `test_audio_continuous.py` 전체가 통과. 유닛과 타입 검사도.
- [ ] **단계 5:** 커밋 `feat: 플레이어 시트의 앞 장과 다음 장`.

### Task 4: 넘어간 장의 mp3를 받지 못한 안내에 장 이름을 넣는다 (known-issues §118)

**파일:** 고치기 `js/app/audio-player.js`(`showAudioUnavailable`), 시험 `tests/e2e/test_audio_continuous.py`

**인터페이스:** `AUDIO_ERROR_NOTICE` 구간에 `noticeText(notice: AudioNotice, name: string | null): string`을 더한다. 이름이 없으면 지금 글(`AUDIO_NOTICE_TEXT`) 그대로, 있으면 「창세기 3장 오디오 파일을 준비 중입니다.」(사용자 결정 2026-12-10)와 「창세기 3장은 인터넷에 연결하면 들을 수 있습니다.」(사용자 결정 2026-12-10, 아래 「정한 문구」). 조사 「은/는」은 `hasBatchim`으로 고르는데, 이 구간은 바깥 import가 없으므로 받침을 보는 짧은 함수를 구간 안에 둔다. `showAudioUnavailable(notice, stoppedPlay, name?: string | null)`는 받지 못한 장(`spot()`)이 바를 그린 장과 다를 때만 `chapterName`을 넘긴다. 스크린 리더에 알리는 글도 같다.

- [ ] **단계 1:** 유닛 `audio-player.test.js`에 `noticeText("unavailable", "창세기 3장") === "창세기 3장 오디오 파일을 준비 중입니다."`, `noticeText("offline", "창세기 3장") === "창세기 3장은 인터넷에 연결하면 들을 수 있습니다."`, `noticeText("offline", "집회서 머리말") === "집회서 머리말은 인터넷에 연결하면 들을 수 있습니다."`, `noticeText("unavailable", null) === "오디오 파일을 준비 중입니다."`를 더한다. e2e `test_넘어간_장의_mp3를_받지_못하면_안내를_보이고_화면을_옮기지_않는다`에 `.audio-unavailable`의 글이 「창세기 2장 오디오 파일을 준비 중입니다.」라는 확인을 더한다. 둘의 실패를 본다.
- [ ] **단계 2:** 고치고 통과를 본다. 같은 장의 안내를 보는 `test_audio.py`의 시험(`test_audio_error_shows_unavailable_message`와 오프라인 안내)이 그대로 통과한다.
- [ ] **단계 3:** `docs/topics/audio.md` 「지금 동작」에 바, 시트, 안내의 장 이름을 적고 known-issues §118을 해소로 적는다(주제 문서의 절과 `docs/known-issues.md` 대장 줄). 원장을 쓰고 PR 1를 `feat/continuous-audio`로 연다(제목 `feat: 오디오 바와 플레이어 시트`).

## PR 2. 타이머

### Task 5: 타이머의 표기와 소리 줄이기 일정 (순수 함수)

**파일:** 만들기 `js/app/audio-timer.js`(이 작업에서는 `SLEEP_TIMER` 구간만), `tests/unit/audio-timer.test.js`. 고치기 `docs/topics/audio.md`(소유 코드), `sw.js`(`SHELL_FILES`)

**인터페이스(`// ── BEGIN SLEEP_TIMER ──`부터 `// ── END SLEEP_TIMER ──`까지, 바깥 import 없이 vm에서 실행된다):**
- `TIMER_MINUTES = [0, 30, 60, 90, 120]`(0은 끄기), `FADE_SEC = 30`.
- `timerChoiceLabel(min: number): string` 「끄기」, 「30분」, 「1시간」, 「1시간 30분」, 「2시간」.
- `remainingSec(endsAt: number, now: number): number` 남은 초, 올림, 0 아래는 0.
- `timerClock(sec: number): string` 시트의 칸에 보이는 남은 시간 「28:41」, 한 시간 이상은 「1:30:00」.
- `timerMinutes(sec: number): string` 바에 보이는 남은 분 「28분」. 내림하되 1분 아래도 「1분」이다(설계 §4의 「28:41」과 「28분」이 같은 때다).
- `timerSpeech(sec: number | null): string` 「타이머, 꺼짐」, 「타이머, 28분 남음」(분은 `timerMinutes`와 같다).
- `timerSetSpeech(min: number): string` 고를 때의 알림. 0이면 「타이머를 껐습니다.」, 아니면 「타이머를 30분으로 맞췄습니다.」(`timerChoiceLabel` 뒤에 「으로」. 고를 수 있는 길이는 모두 받침으로 끝난다).
- `fadePlan(sec: number): { holdSec: number, rampSec: number, startGain: number }` 지금부터 남은 `sec`초 동안의 소리 크기 일정. 30초 이상이면 `{ holdSec: sec - 30, rampSec: 30, startGain: 1 }`, 0과 30 사이면 `{ holdSec: 0, rampSec: sec, startGain: sec / 30 }`, 0 이하면 `{ holdSec: 0, rampSec: 0, startGain: 0 }`.

- [ ] **단계 1: 실패하는 시험을 쓴다.** `audio-engine.test.js`와 같은 방식으로 구간을 잘라 실행한다.

```js
test("timerChoiceLabel", () => {
  assert.deepStrictEqual(TIMER_MINUTES.map(timerChoiceLabel), ["끄기", "30분", "1시간", "1시간 30분", "2시간"]);
});
test("remainingSec: 올림, 지나면 0", () => {
  assert.strictEqual(remainingSec(10_000, 8_500), 2);
  assert.strictEqual(remainingSec(10_000, 12_000), 0);
});
test("timerClock, timerMinutes, timerSpeech, timerSetSpeech", () => {
  assert.strictEqual(timerClock(28 * 60 + 41), "28:41");
  assert.strictEqual(timerClock(90 * 60), "1:30:00");
  assert.strictEqual(timerClock(5), "0:05");
  assert.strictEqual(timerMinutes(28 * 60 + 41), "28분");
  assert.strictEqual(timerMinutes(41), "1분");
  assert.strictEqual(timerMinutes(90 * 60), "90분");
  assert.strictEqual(timerSpeech(null), "타이머, 꺼짐");
  assert.strictEqual(timerSpeech(28 * 60 + 41), "타이머, 28분 남음");
  assert.strictEqual(timerSetSpeech(0), "타이머를 껐습니다.");
  assert.strictEqual(timerSetSpeech(90), "타이머를 1시간 30분으로 맞췄습니다.");
});
test("fadePlan: 마지막 30초 동안 1에서 0으로 줄인다", () => {
  assert.deepStrictEqual(fadePlan(1800), { holdSec: 1770, rampSec: 30, startGain: 1 });
  assert.deepStrictEqual(fadePlan(30), { holdSec: 0, rampSec: 30, startGain: 1 });
  assert.deepStrictEqual(fadePlan(10), { holdSec: 0, rampSec: 10, startGain: 10 / 30 });
  assert.deepStrictEqual(fadePlan(0), { holdSec: 0, rampSec: 0, startGain: 0 });
});
```

- [ ] **단계 2:** `node --test tests/unit/audio-timer.test.js`. 기대: 구간이 없어 실패.
- [ ] **단계 3:** 구간을 쓴다.
- [ ] **단계 4:** 같은 명령으로 통과. `npm run typecheck`, `node --test tests/unit/docs-wiki.test.js tests/unit/sw.test.js`도 통과.
- [ ] **단계 5:** 커밋 `feat: 타이머의 표기와 소리 줄이기 일정`.

### Task 6: 타이머를 고르면 시간이 되어 소리를 줄이며 멈춘다

**파일:**
- 고치기: `js/app/audio-timer.js`(구간 밖의 실행 부분), `js/app/audio-engine.js`, `js/app/audio-sheet.js`, `js/app/audio-player.js`, `css/style.css`, `js/types.d.ts`(`navigator.audioSession`이 없으면)
- 만들기: `tests/e2e/test_audio_timer.py`

**인터페이스:**
- `audio-timer.js`의 실행 부분(재생 모듈만 부른다):
  - `startTimer(audio: HTMLAudioElement, minutes: number): void` 끝 시각을 `Date.now() + minutes * 60000`으로 정한다(일시정지한 동안에도 센다). 소리 경로가 없으면 이때 만든다. `new AudioContext()`, `createMediaElementSource(audio)`, `createGain()`, 연결하고 `navigator.audioSession`이 있으면 `type = "playback"`. 만들다 예외가 나면 경로 없이 둔다. 재생 중이면 일정을 맞추고(`scheduleFade`), 끝 시각에 `checkTimer`를 부르는 `setTimeout`을 둔다.
  - `stopTimer(restoreVolume = true): void` 시간을 지운다. 사용자가 끄기를 고르면 경로의 일정을 지우고 소리 크기를 1로 둔다(`cancelScheduledValues`, `setValueAtTime(1, now)`). 타이머가 시간이 되어 멈출 때와 장 화면을 떠날 때는 소리 크기를 그대로 두고(`restoreVolume`이 `false`), 다음 재생의 `wakeSound`가 1로 되돌린다. 새 길이를 고르면 `startTimer`가 일정을 다시 정한다.
  - `timerEndsAt(): number | null`
  - `wakeSound(): Promise<void> | null` 경로가 있으면 멈춰 있는 경로를 다시 시작하고(`resume()`), 타이머가 꺼져 있으면 소리 크기를 1로, 켜져 있으면 남은 시간으로 일정을 다시 맞춘다. `resume()`의 결과를 돌려주어, 거절되면 재생 모듈이 재생 기록에 적는다.
  - `resumePath(): Promise<void> | null`은 경로만 다시 시작한다(타이머를 고르는 누름). `pathState()`는 경로의 상태(`running`, `suspended`, 아이폰의 `interrupted`)나 경로가 없으면 `null`을 돌려주고, 재생 기록이 줄마다 붙인다.
  - `scheduleFade()`는 `fadePlan(remainingSec)`대로 `cancelScheduledValues(now)`, `setValueAtTime(startGain, now)`, `holdSec`가 있으면 `setValueAtTime(1, now + holdSec)`, `linearRampToValueAtTime(0, now + holdSec + rampSec)`. `now`는 경로의 `currentTime`이다.
  - `checkTimer(audio): "stopped" | "off" | null` 끝 시각이 지났으면 재생 중일 때 멈추고(`pause`, 그 멈춤 동안 `pausedByTimer()`가 참) `"stopped"`, 일시정지 중이면 멈추지 않고 `"off"`, 둘 다 타이머를 끈다. 아직이면 `null`.
  - `pausedByTimer(): boolean` 타이머가 부른 `pause`의 `pause` 이벤트가 지나갈 때까지 참.
- 재생 모듈이 내는 것: `setSleepTimer(minutes: number): void`(0이면 끈다, 붙은 장이 없으면 아무것도 하지 않는다), `sleepTimerEndsAt(): number | null`, `pausedByTimer(): boolean`. 바꿀 때마다 `window`에 `audio-timer` 이벤트(`detail: { endsAt: number | null, reason: "set" | "off" | "stopped" }`)를 보낸다.
- 재생 모듈이 타이머를 부르는 곳: 플레이어의 `play`와 `toggle`의 재생 앞(`wakeSound`, 누름 안에서 경로를 다시 시작한다), `timeupdate`와 `visibilitychange`의 보임(`checkTimer`), `detach`(`stopTimer`, 장 화면을 떠나면 끈다), `go`에서 장 끝인데 갈 장이 없을 때(`stopTimer`, 마지막 장). 연속 재생을 끈 채 장이 끝나 멈춘 것은 끄지 않는다(설계 §3의 「꺼지는 때」에 없다). 타이머로 멈춘 자리는 지금처럼 `pause`에서 저장된다.
- 시트의 아래 줄 오른쪽: `button.audio-sheet-timer`(달 아이콘, `.audio-sheet-timer-value` 「끄기」 또는 `timerClock`, 아래 「타이머」, `aria-label`은 `timerSpeech`, `aria-expanded`). 켜져 있으면 `.is-on`(`--accent` 테두리와 옅은 칠). 누르면 칸 자리에 `.audio-timer-picker`(제목 「타이머」, 설명, `button.audio-timer-choice[data-minutes]` 다섯, 지금 것은 `aria-pressed="true"`에 `--accent` 채움)가 나오고, 하나를 고르면 `setSleepTimer` 뒤 접히고 포커스는 타이머 칸으로 간다.
- 바: 켜져 있으면 `.audio-timer-badge`(달과 `timerMinutes`, `--accent` 굵게)를 보이고, `.audio-open-btn`의 `aria-label` 끝에 「, 타이머 28분 남음」을 붙인다. 타이머가 켜진 동안 1초마다 시트의 칸과 바의 표시를 고친다(꺼지면 멈춘다).
- 알림(`announce`): 고르거나 끄면 `timerSetSpeech(min)`, 시간이 되어 멈추면 「타이머가 끝나 재생을 멈췄습니다.」(사용자 결정 2026-12-10). 일시정지 중에 시간이 되어 타이머만 꺼지면 알리지 않는다. 바의 `pause` 리스너는 `pausedByTimer()`면 「일시정지」를 알리지 않는다.

- [ ] **단계 1: 실패하는 시험을 쓴다.** `tests/e2e/test_audio_timer.py`는 `test_audio.py`의 `_open_chapter`, `_STUB_AUDIO`, `open_player_sheet`를 쓰고, 소리 경로를 흉내 내는 `_STUB_AUDIO_CONTEXT`(초기화 스크립트)를 둔다. 흉내 낸 경로는 `currentTime`을 `performance.now() / 1000`으로 주고, 소리 크기의 호출을 `window.__gain`에 `[이름, 값, 시각]`으로, `resume()`을 `window.__resumes`로 센다. 시계는 화면을 열기 전에 `page.clock.install()`로 둔다. 재생 중으로 만드는 것은 1단계 시험처럼 `paused`를 거짓으로 덮고 `play`를 보낸다.
  - `test_타이머를_고르면_바와_시트에_남은_시간을_보인다`: 30분을 고르면 칸이 「30:00」, `aria-label` 「타이머, 30분 남음」, 바의 표시가 「30분」. `page.clock.run_for(61_000)` 뒤 칸 「28:59」, 바 「28분」.
  - `test_재생_중에_시간이_되면_30초_동안_소리를_줄이고_멈춘다`: 재생 중에 30분을 고르면 `__gain`에 `setValueAtTime(1, t+1770)`과 `linearRampToValueAtTime(0, t+1800)`이 있다(`t`는 고른 때의 경로 시각, 0.5초 안). 30분을 보내면(`fast_forward`) 플레이어가 멈추고 칸이 「끄기」, 알림 칸(`#a11y-announce`)이 「타이머가 끝나 재생을 멈췄습니다.」이고 「일시정지」가 아니다. `bible-audio-pos`가 저장되어 있다.
  - `test_일시정지한_채_시간이_되면_타이머만_끈다`: 멈춘 채 30분을 고르고 30분을 보낸다. `pause`가 불리지 않았고 칸이 「끄기」.
  - `test_장_화면을_떠나면_타이머가_꺼진다`: 30분을 고르고 홈으로 갔다가 `gen/1`로 돌아온다. 칸이 「끄기」, `__gain`의 마지막 호출이 `setValueAtTime(1, …)`.
  - `test_줄이는_사이_멈췄다_재생하면_남은_만큼_이어_줄인다`: 재생 중에 30분을 고르고 29분 50초를 보낸 뒤 멈췄다가 재생한다. `__resumes`가 하나 늘고, `__gain`의 마지막 셋이 `cancelScheduledValues`, `setValueAtTime(10/30 근처, now)`, `linearRampToValueAtTime(0, now+10)`.
  - `test_소리_경로를_만들지_못하면_시간이_되어_바로_멈춘다`: `AudioContext`를 지운 채 재생 중에 30분을 고르고 30분을 보낸다. 플레이어가 멈추고 칸이 「끄기」.
- [ ] **단계 2:** `pytest <e2e 사본>/test_audio_timer.py -v`. 기대: 시트에 타이머 칸이 없어 실패.
- [ ] **단계 3:** 위 인터페이스대로 만든다. 소리 경로를 만드는 일은 타이머를 고르는 누름 안에서 해야 한다(아이폰은 누름 밖에서 만든 경로를 멈춘 채 둔다).
- [ ] **단계 4:** `test_audio_timer.py` 전체와 작업 2, 3에서 고친 e2e 파일이 통과. 유닛과 타입 검사도.
- [ ] **단계 5:** 커밋 `feat: 타이머`. `docs/topics/audio.md` 「지금 동작」에 타이머를 적고, 원장을 쓰고 PR 2를 `feat/continuous-audio`로 연다(제목 `feat: 타이머`).

## PR 3. 2단계 마무리와 dev 머지

### Task 7: 문서와 dev로 가는 PR

**파일:** `docs/decisions/073-continuous-audio.md`(상태), `docs/decisions/030-morphing-tab-bar.md`(§5의 바 안 내용), `DESIGN.md`(구성 요소 표의 오디오 바와 플레이어 시트, 가로 미니의 규칙), `docs/architecture.md`(모듈 표의 `audio-sheet.js`, `audio-timer.js`, `overlay.js`의 `followsAudio`), `docs/topics/routing.md`(`replaceRoute`가 플레이어 시트를 닫지 않는다), `docs/design/continuous-audio.md`(§6의 2단계), `docs/index.md`, `tests/README.md`(시험 수), `docs/known-issues.md`와 `docs/topics/audio.md`(2단계의 아이폰 확인 항목, 새 번호)

- [ ] **단계 1:** 위 문서를 고친다. ADR-073의 상태는 「승인됨 — 구현 완료(날짜)」다. known-issues 번호는 그때 `origin/dev`의 마지막 번호 다음을 받는다.
- [ ] **단계 2:** 오디오 바를 찾는 다른 e2e를 한 번 돌린다(설계 §6): `test_navigation.py`, `test_reading_progress.py`, `test_search.py`, `test_liturgical_lazy_load.py`, `test_tabbar.py`, `test_settings.py`. 돌리기 전에 실행 시간을 사용자에게 알린다.
- [ ] **단계 3:** 원장을 쓰고 이 PR을 `feat/continuous-audio`로 연다. 머지되면 `feat/continuous-audio`를 dev로 머지하는 PR을 연다(원장에 2단계 PR 셋을 적는다).
- [ ] **단계 4:** dev 배포가 끝나면 아이폰 확인을 부탁한다(설계 §6 「실제 아이폰에서 볼 것」): 잠긴 화면에서 타이머가 소리를 줄이고 멈추는지, 타이머로 멈춘 뒤 잠금을 풀고 곧바로 다시 재생하면 소리가 나는지, 잠금 화면의 재생 단추로 다시 재생하면 소리가 나는지, 무음 모드에서 타이머를 고른 뒤 소리가 나는지, 전화가 왔다 끊긴 뒤 다시 재생되는지, 시트를 연 채 잠긴 화면에서 장이 넘어가는지. 하나라도 소리가 나지 않으면 설계 §8의 「바꾸는 규칙」대로 타이머를 「듣던 장을 끝까지 듣고 멈춘다」로 바꾸는 ADR 개정부터 한다.

## 정한 문구

설계 §4가 정하지 않았던 글이다. 사용자가 정했다(2026-12-10).

- 기능과 화면의 글 모두 「잠들기 타이머」가 아니라 「타이머」다.
- 타이머로 멈췄을 때의 알림: 「타이머가 끝나 재생을 멈췄습니다.」
- 타이머를 고르거나 껐을 때의 알림: 「타이머를 30분으로 맞췄습니다.」, 「타이머를 껐습니다.」
- 넘어간 장의 mp3를 받지 못한 안내(known-issues §118): 「창세기 3장 오디오 파일을 준비 중입니다.」
- 같은 경우의 오프라인 안내: 「창세기 3장은 인터넷에 연결하면 들을 수 있습니다.」
