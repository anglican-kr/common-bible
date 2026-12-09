# 오디오 연속 재생 1단계 구현 계획

> **에이전트 작업자에게:** 필수 하위 스킬은 superpowers:subagent-driven-development(권장) 또는 superpowers:executing-plans다. 작업마다 단계를 체크 상자(`- [ ]`)로 따라간다.

**목표:** 한 장이 끝나면 같은 플레이어로 다음 장을 이어서 재생하고 화면도 따라가게 한다. 오디오 바는 지금 모양 그대로 둔다.

**구조:** 새 재생 모듈(`js/app/audio-engine.js`)이 앱이 켜져 있는 동안 `<audio>` 하나를 쓰고, 들은 구간 기록, 멈춘 자리 저장, 연속 재생, 미리 받기, 잠금 화면을 맡는다. 지금의 `js/app/audio-player.js`는 바만 그리고 재생 모듈의 플레이어에 이벤트를 단다. 화면 옮기기는 라우터의 새 함수(`replaceRoute`)로 하고, 사용자가 하던 일이 있으면(자동 업데이트가 미루는 조건) 미룬다.

**기술:** 프레임워크 없는 ES 모듈과 JSDoc 타입 검사(`// @ts-check`, `npm run typecheck`), 유닛은 `node --test`(표시한 구간을 잘라 vm에서 실행), e2e는 Playwright(Python, `pytest`).

**설계:** `docs/design/continuous-audio.md`(§3 동작, §5 만드는 방법, §6 단계와 시험), 결정은 `docs/decisions/073-continuous-audio.md`. 실행하는 사람은 둘 다 읽는다.

## 전체 제약

- 작업은 프로젝트 브랜치 `feat/continuous-audio`에서 딴 토픽 브랜치에서 하고, PR은 `feat/continuous-audio`로 연다. 1단계가 끝나면 `feat/continuous-audio`를 dev로 머지하는 PR을 연다(사용자 결정 2026-12-08). 머지는 늘 사용자에게 묻는다(CLAUDE.md).
- PR마다 원장 `docs/changes/<YYYY-MM-DD>-<slug>.md`을 쓴다(형식 `docs/changes/README.md`). 커밋 메시지는 `feat:`, `fix:`, `test:`가 아니라 CLAUDE.md의 타입(`feat`, `refactor`, `docs` 등)과 한국어 문구다.
- 새 JS 파일은 `// @ts-check`와 `"use strict";`로 시작하고, `docs/topics/audio.md`의 「소유 코드:」에 더한다(`tests/unit/docs-wiki.test.js`). 부팅 때 `import`로 닿는 모듈은 `sw.js`의 `SHELL_FILES`에 더한다(`tests/unit/sw.test.js`).
- 바깥 호출자가 쓰는 이름(`showAudioPlayer`, `hideAudioBar`, `applyAudioShow`, `window.getCurrentAudio`)과 뜻은 그대로 둔다. `getCurrentAudio`는 자동 업데이트(`app.js` `idleForUpdate`)와 스페이스 키가 쓴다.
- 플레이어는 `new Audio()`로 만든다. e2e의 가짜 오디오(`tests/e2e/test_audio.py`의 `_STUB_AUDIO`)가 이 생성자를 감싼다.
- 코드 주석은 코드의 까닭이면 영어, 도메인의 근거와 결정이면 한국어(CLAUDE.md 「컨벤션」). 화면의 글에 낫표를 쓰지 않는다(`tests/unit/screen-text.test.js`).
- 새 기기 저장소 키는 `bible-audio-continuous` 하나다. 값은 `"1"`/`"0"`, 없으면 켬이다(ADR-073 §1).
- 1단계에서는 Web Audio와 `navigator.audioSession`을 쓰지 않는다(2단계의 타이머가 만든다, ADR-073 §6).
- 작업을 마칠 때마다 `npm run typecheck`와 `node --test tests/unit/*.test.js`를 돌린다. e2e는 바꾼 곳과 관련된 파일만 돌린다(CLAUDE.md 「테스트」).
- 클라우드 작업 환경에서 e2e를 돌리려면: `pip install playwright==1.63.0 pytest-playwright`(설치된 Node Playwright 1.63과 브라우저 `chromium-1243`에 맞춘다. `playwright install`은 하지 않는다), `export PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers`, 데이터 서브모듈은 `git -c url."https://github.com/".insteadOf="git@github.com:" submodule update --init data`(오디오 서브모듈은 받지 않는다), 서버는 `python3 scripts/serve.py 8080 &`.

## 검토할 곳

시험이 직접 다루지 않지만 사용자가 겪기 쉬운 경우다. 각 줄의 시험은 맡은 작업에 더했다.

1. 다음 장으로 넘어간 뒤 바를 다시 그릴 때, 이미 재생 중인 플레이어의 상태(일시정지 단추, 시간)가 바에 맞게 보여야 한다(작업 2의 `test_넘어간_뒤_바가_재생_중으로_보인다`).
2. 재생하는 중에 장 아래 「3장 →」 링크로 가면 앞 장은 멈추고 새 장은 멈춘 채 준비되어야 한다. 연속 재생으로 넘어가는 경로와 헷갈리지 않아야 한다(작업 2의 `test_재생_중에_장_링크로_가면_새_장은_멈춘_채다`).
3. 연속 재생이 켜져 있어도, 예전 규칙(ADR-069 §1. 장을 떠나는 사이에 끝나면 구간을 남긴다, 이번 방문에 이미 센 장은 다시 세지 않는다)이 그대로여야 한다(작업 4의 기존 e2e를 연속 재생을 끈 채로 둔다).
4. 하던 일 때문에 화면 옮기기를 미룬 사이 사용자가 다른 장이나 화면으로 가면, 미뤄 둔 옮기기를 버려야 한다(작업 4의 `test_미룬_사이_다른_화면으로_가면_옮기지_않는다`).
5. 미리 받기가 실패해도(오프라인, 404) 지금 장의 재생은 멈추지 않아야 한다(작업 5의 `test_미리_받기가_실패해도_재생은_이어진다`).

---

## PR 가. 재생 모듈로 나누기 (기능 변화 없음)

### Task 1: 다음 장과 앞 장 고르기 (순수 함수)

**파일:**
- 만들기: `js/app/audio-engine.js` (이 작업에서는 `CHAPTER_STEP` 구간만)
- 만들기: `tests/unit/audio-engine.test.js`
- 고치기: `docs/topics/audio.md` 「소유 코드:」에 `js/app/audio-engine.js`

**인터페이스:**
- 내는 것(`// ── BEGIN CHAPTER_STEP ──`부터 `// ── END CHAPTER_STEP ──`까지, 바깥 import 없이 vm에서 실행된다):
  - `/** @typedef {{ bookId: string, chapter: number }} AudioSpot */` 머리말은 `chapter: 0`이다.
  - `playOrder(books: readonly BookEntry[], bookOrder: "canonical" | "vulgate"): BookEntry[]` 전례시편과 송가(`division: "liturgical"`)를 뺀다. `"vulgate"`는 `books.json`의 차례, `"canonical"`은 구약, 외경, 신약 순서로 묶되 묶음 안은 `books.json`의 차례다.
  - `audioKey(spot: AudioSpot): string` 그 장의 오디오 목록 키. `audio/gen-1.mp3`, 머리말은 `audio/sir-0.mp3`.
  - `stepChapter(books, bookOrder, spot: AudioSpot, step: 1 | -1, listed: ReadonlySet<string> | null): AudioSpot | null` 다음(1)이나 앞(-1) 장. 머리말이 있는 책(`has_prologue`)은 1장 앞에 0장이 있다. `listed`가 있으면 그 안에 키가 없는 장을 건너뛴다. `listed`가 `null`이면 건너뛰지 않는다. 처음이나 끝을 넘거나 `spot`의 책이 차례에 없으면 `null`.
  - `spotPath(spot: AudioSpot): string` `/gen/2`, 머리말은 `/sir/prologue`.

- [ ] **단계 1: 실패하는 시험을 쓴다.** `tests/unit/audio-engine.test.js`가 `audio-player.test.js`의 `extractBlock` 방식으로 `CHAPTER_STEP`을 잘라 vm에서 실행한다. 책 목록은 데이터 저장소를 읽지 않고 시험 안에 적는다(실데이터에 기대지 않는다, `tests/README.md` §1). `books.json`의 실제 차례를 지킨 부분 목록 `BOOKS`: gen(50), exod(40), neh(13), tob(14, 외경), jdt(16, 외경), song(8), wis(19, 외경), sir(51, 외경, 머리말), bar(6, 외경), mal(3), matt(28, 신약), rev(22, 신약), lps(150, liturgical). 외경이 아닌 구약은 `old_testament`다. 목록 키 `LISTED`는 이 책들의 모든 장과 `audio/sir-0.mp3`에서 `neh-6`과 `tob-1`부터 `tob-14`를 뺀 것이다. 시험 안의 도움 함수 `step(order, [bookId, chapter], s)`는 `stepChapter(BOOKS, order, { bookId, chapter }, s, LISTED)`다.

```js
test("stepChapter: 같은 책의 다음 장, 책이 끝나면 다음 책의 첫 장", () => {
  assert.deepStrictEqual(step("vulgate", ["gen", 1], 1), { bookId: "gen", chapter: 2 });
  assert.deepStrictEqual(step("vulgate", ["gen", 50], 1), { bookId: "exod", chapter: 1 });
});
test("stepChapter: 녹음이 없는 장은 건너뛴다", () => {
  assert.deepStrictEqual(step("vulgate", ["neh", 5], 1), { bookId: "neh", chapter: 7 });
  assert.deepStrictEqual(step("vulgate", ["neh", 13], 1), { bookId: "jdt", chapter: 1 });   // tob 전체
  assert.deepStrictEqual(stepChapter(BOOKS, "vulgate", { bookId: "neh", chapter: 5 }, 1, null), { bookId: "neh", chapter: 6 });
});
test("stepChapter: 머리말은 1장 앞이다", () => {
  assert.deepStrictEqual(step("vulgate", ["wis", 19], 1), { bookId: "sir", chapter: 0 });
  assert.deepStrictEqual(step("vulgate", ["sir", 0], 1), { bookId: "sir", chapter: 1 });
  assert.deepStrictEqual(step("vulgate", ["sir", 1], -1), { bookId: "sir", chapter: 0 });
  assert.deepStrictEqual(step("vulgate", ["sir", 0], -1), { bookId: "wis", chapter: 19 });
});
test("stepChapter: 외경 배치에 따라 차례가 다르다", () => {
  assert.deepStrictEqual(step("canonical", ["mal", 3], 1), { bookId: "jdt", chapter: 1 });   // 구약 끝 → 외경(tob 건너뜀)
  assert.deepStrictEqual(step("canonical", ["bar", 6], 1), { bookId: "matt", chapter: 1 });  // 외경 끝 → 신약
  assert.deepStrictEqual(step("vulgate", ["mal", 3], 1), { bookId: "matt", chapter: 1 });
  assert.deepStrictEqual(step("canonical", ["matt", 1], -1), { bookId: "bar", chapter: 6 });
  assert.deepStrictEqual(step("vulgate", ["matt", 1], -1), { bookId: "mal", chapter: 3 });
});
test("stepChapter: 처음과 끝, 차례에 없는 책은 null", () => {
  assert.strictEqual(step("vulgate", ["rev", 22], 1), null);
  assert.strictEqual(step("vulgate", ["gen", 1], -1), null);
  assert.strictEqual(step("vulgate", ["lps", 23], 1), null);
});
test("spotPath, audioKey", () => {
  assert.strictEqual(spotPath({ bookId: "gen", chapter: 2 }), "/gen/2");
  assert.strictEqual(spotPath({ bookId: "sir", chapter: 0 }), "/sir/prologue");
  assert.strictEqual(audioKey({ bookId: "sir", chapter: 0 }), "audio/sir-0.mp3");
});
```

- [ ] **단계 2:** `node --test tests/unit/audio-engine.test.js` 실행. 기대: 구간이 없어 실패(`marker block CHAPTER_STEP not found`).
- [ ] **단계 3:** `js/app/audio-engine.js`에 `CHAPTER_STEP` 구간과 위 네 함수를 쓴다. 건너뛰기는 차례를 따라 한 장씩 옮기며 `listed`에 있는지 보고, 모든 장을 넘으면 멈춘다(끝없이 돌지 않게).
- [ ] **단계 4:** 같은 명령으로 통과를 본다. `npm run typecheck`, `node --test tests/unit/docs-wiki.test.js`도 통과.
- [ ] **단계 5:** 커밋 `refactor: 오디오 재생 모듈의 다음 장 고르기`.

### Task 2: 재생 모듈이 플레이어 하나를 맡고, 바는 그 플레이어를 그린다

**파일:**
- 고치기: `js/app/audio-engine.js` (구간 밖에 재생 상태와 아래 함수)
- 고치기: `js/app/audio-player.js` (재생 상태와 `_flushHeard`, 위치 저장, `reading-counted`, `pagehide`/`visibilitychange` 처리를 재생 모듈로 옮기고, 바는 `element()`의 이벤트로 그린다)
- 고치기: `sw.js` `SHELL_FILES`에 `"/js/app/audio-engine.js"`(오디오 플레이어 줄 다음)
- 고치기: `js/types.d.ts`(필요한 타입)
- 시험: `tests/e2e/test_audio.py`, `tests/e2e/test_audio_controls.py`(지금 시험이 그대로 통과해야 한다)

**인터페이스:**
- 쓰는 것: 작업 1의 `AudioSpot`.
- 내는 것(`audio-engine.js`의 export):
  - `attach(bookId: string, chapter: number): void` 지금 그 장이 붙어 있으면 아무것도 하지 않는다(재생 중이면 소리를 끊지 않는다). 다른 장이면 앞 장을 놓고(들은 구간 기록, 끝나지 않았으면 위치 저장, 일시정지) 같은 플레이어에 새 장을 넣는다(`preload = "metadata"`, 저장한 위치가 있으면 길이를 안 뒤 그 자리로).
  - `detach(): void` 앞 장을 놓고 `src`를 지운다(`removeAttribute("src")` 뒤 `load()`). 붙은 장이 없어진다.
  - `element(): HTMLAudioElement | null` 붙은 장이 있으면 플레이어, 없으면 `null`.
  - `spot(): AudioSpot | null`
  - `toggle(): void`, `seek(sec: number): void`, `setRate(rate: number): void`(`playbackRate`와 `defaultPlaybackRate`를 함께 바꾼다. 새 주소를 넣으면 브라우저가 `playbackRate`를 `defaultPlaybackRate`로 되돌리므로, 이렇게 해야 장이 넘어가도 속도가 남는다. 설계 §3), `savePosition(): void`(재생 위치가 0보다 크고 끝나지 않았으면 `bible-audio-pos`에 저장).
  - 지금 `audio-player.js`가 `play`에서 하던 오디오 캐시 기록(`bibleAudioCache.touch`)과 저장 공간 요청(`_maybeRequestPersist`), `ended`의 처리(위치 지우기, 들은 구간, `chapterHeard`, `_heardDone`)는 재생 모듈의 플레이어 이벤트로 옮긴다. 코드는 그대로 옮기고 뜻을 바꾸지 않는다.
- `audio-player.js`는 `showAudioPlayer`에서 `attach` 뒤 바를 그리고, 그 바의 이벤트를 그릴 때마다 새 `AbortController`로 `element()`에 단다. 바를 그릴 때 플레이어의 지금 상태(일시정지 여부, 시간, 길이, 속도)를 바로 보인다. 플레이어에 이미 오류가 있으면(`element().error`) 안내를 바로 고른다. `hideAudioBar`는 바의 이벤트를 떼고 `detach()`한다. `window.getCurrentAudio = () => element()`.

- [ ] **단계 1: 시험을 쓴다.** `tests/e2e/test_audio.py`에 둘을 더한다(아직은 2번만 실패한다).
  - `test_넘어간_뒤_바가_재생_중으로_보인다`: 가짜 오디오로 `gen/1`을 연다. `window.__audio`의 `paused`를 거짓으로 덮고 `play` 이벤트를 보낸 뒤 `navigate('/gen/1')`로 같은 장을 다시 그린다(연속 재생이 화면을 옮긴 뒤 바를 다시 그리는 것과 같은 길). 기대: `.audio-play-btn`의 `aria-label`이 `일시정지`이고, 플레이어를 하나만 만들었다(`_STUB_AUDIO`에 `window.__audioCount`를 세는 줄을 더하고 그 값이 1).
  - `test_재생_중에_장_링크로_가면_새_장은_멈춘_채다`: 가짜 오디오로 `gen/1`을 열고, `window.__audio`의 `paused`를 거짓으로 덮고 `play` 이벤트를 보낸다. `pause()`가 불릴 때마다 `window.__pauses`를 하나 올리게 감싼다. `.chapter-nav a`의 마지막(2장)을 누른다. 기대: 주소가 `/gen/2`, `window.__pauses >= 1`(앞 장을 멈췄다), `.audio-play-btn`의 `aria-label`이 `재생`(새 장은 멈춘 채 준비된다. 이 확인을 하려면 `pause()`가 `paused`를 참으로 돌려 놓게 감싼다).
- [ ] **단계 2:** `pytest tests/e2e/test_audio.py -k "넘어간_뒤 or 장_링크로" -v`. 기대: 첫 시험이 실패(`__audioCount`가 2).
- [ ] **단계 3:** 위 인터페이스대로 옮긴다. `audio-player.js`의 `AUDIO_BOOKS`, `AUDIO_ERROR_NOTICE` 구간은 그대로 둔다(`tests/unit/audio-player.test.js`가 그대로 통과).
- [ ] **단계 4:** `npm run typecheck`, `node --test tests/unit/*.test.js`, `pytest tests/e2e/test_audio.py tests/e2e/test_audio_controls.py -v`가 모두 통과.
- [ ] **단계 5:** 커밋 `refactor: 오디오 플레이어를 재생 모듈 하나로 모음`. 원장을 쓰고 PR 가를 `feat/continuous-audio`로 연다(제목 `refactor: 오디오 재생 모듈로 나누기`).

## PR 나. 설정과 연속 재생

### Task 3: 설정 「연속 재생」

**파일:**
- 고치기: `js/app/storage.js` (`AUDIO_CONTINUOUS_KEY = "bible-audio-continuous"`, `loadAudioContinuous(): boolean`, `saveAudioContinuous(on: boolean): void`. `loadAudioShow`, `saveAudioShow`와 같은 방식이고 없으면 `true`, `"1"`/`"true"`를 참으로 읽는다. 저장할 때 `syncStoreV2.saveSetting("audioContinuous", on)`과 `driveSync.scheduleUpload()`. `appStorage`에 둘을 더한다)
- 고치기: `js/sync/store-v2.js` (`_SETTING_LS_KEYS`에 `audioContinuous: "bible-audio-continuous"`, 빈 설정에 `audioContinuous: { v: null, _u: 0 }`)
- 고치기: `js/types.d.ts` (`SettingKey`에 `"audioContinuous"`, `AppStorage`에 두 함수)
- 고치기: `js/app/settings-ui.js` (「오디오북」 줄 다음에 `makeToggleRow({ labelText: "연속 재생", checked: loadAudioContinuous(), getCaption: () => "장이 끝나면 다음 장을 이어서 재생", onToggle })`. `onToggle`은 저장하고 `announce(on ? "연속 재생 켜기" : "연속 재생 끄기")`. 줄은 `loadAudioShow()`가 거짓이면 `hidden`이고, 「오디오북」의 `onToggle`이 이 줄의 `hidden`을 바꾼다)
- 시험: `tests/unit/storage.test.js`, `tests/unit/store-v2.test.js`, `tests/e2e/test_settings.py`

- [ ] **단계 1: 시험을 쓴다.** `storage.test.js`의 `audioShow` 시험 옆에 `loadAudioContinuous`의 기본값(없으면 참), `"0"`이면 거짓, `saveAudioContinuous(false)`가 `saveSetting("audioContinuous", false)`를 부르는 것. `store-v2.test.js`에 설정 키를 모두 적어 비교하는 시험이 있으면 `audioContinuous`를 더한다. `test_settings.py`에 `test_연속_재생_줄은_오디오북을_끄면_숨는다`(설정 화면에서 「연속 재생」 스위치가 보이고 켜져 있다. 「오디오북」을 끄면 그 줄이 숨고, 켜면 다시 보인다).
- [ ] **단계 2:** `node --test tests/unit/storage.test.js tests/unit/store-v2.test.js`. 기대: 새 시험이 실패.
- [ ] **단계 3:** 위 파일들을 고친다.
- [ ] **단계 4:** 유닛 전체, 타입 검사, `pytest tests/e2e/test_settings.py -v` 통과.
- [ ] **단계 5:** 커밋 `feat: 설정에 연속 재생 스위치`.

### Task 4: 장이 끝나면 다음 장으로, 화면도 따라간다

**파일:**
- 고치기: `js/app/audio-engine.js`
- 고치기: `js/app/routing.js` (`replaceRoute(path: string): void` = `history.replaceState(null, "", path)` 뒤 `route()`. `window.replaceRoute = replaceRoute`)
- 고치기: `js/app.js` (`window.userBusy = () => updateBlocked(document, null, window.appOverlay?.anyOverlayShown() ?? false, searchedQuery())`. 재생 중인 소리는 따지지 않는다)
- 고치기: `js/types.d.ts` (`Window`에 `replaceRoute`, `userBusy`)
- 만들기: `tests/e2e/test_audio_continuous.py`
- 고치기: `tests/e2e/test_audio.py`, `tests/e2e/test_audio_controls.py` (`ended`를 보내는 시험은 `localStorage.setItem('bible-audio-continuous', '0')`를 먼저 넣어 연속 재생을 끈다. ADR-069 §1의 규칙만 본다)

**인터페이스:**
- 쓰는 것: 작업 1의 `stepChapter`, `spotPath`, `audioKey`, 작업 2의 `attach`, 작업 3의 `loadAudioContinuous`, `appStorage.loadBookOrder`, `data-fetch.js`의 `getBooksCache`, `loadChapter`, `loadPrologue`.
- 내는 것:
  - `go(step: 1 | -1): void` 지금 장에서 `stepChapter`로 고른 장을 같은 플레이어에 넣고 재생한 뒤 화면 옮기기를 청한다. 고른 장이 없으면 일시정지만 한다. 작업 6의 잠금 화면 단추가 쓴다.
  - `audioKeys(): Promise<ReadonlySet<string> | null>` 오디오 목록(`/data/audio-manifest-v2.json`)의 키. Cache Storage의 사본을 먼저 읽고 없으면 받는다(`audio-player.js`의 `audioListed`와 같은 차례). 한 번 읽으면 기억한다. 읽지 못하면 `null`.
- `ended` 처리의 차례(설계 §5): 지금처럼 위치를 지우고 들은 구간을 적고 `chapterHeard`로 앞 장을 센 다음, `loadAudioContinuous()`가 참이면 `go(1)`.
- 화면 옮기기: 새 장의 본문을 먼저 받는다(`loadChapter`, 머리말이면 `loadPrologue`). 못 받으면 옮기지 않는다(소리는 이어 간다). 받았으면 `window.userBusy()`가 거짓일 때 `window.replaceRoute(spotPath(next))`. 참이면 옮길 장을 기억하고 1초마다 다시 보며, 거짓이 되면 옮긴다. `detach()`나 다른 장의 `attach()`가 오면 기억한 옮기기를 버린다. 라우터가 새 장을 그리며 부르는 `attach(next)`는 같은 장이라 소리를 끊지 않는다(작업 2).

- [ ] **단계 1: 시험을 쓴다.** `test_audio_continuous.py`(가짜 오디오는 `test_audio.py`의 `_STUB_AUDIO`를 가져다 쓴다):
  - `test_장이_끝나면_다음_장으로_넘어가고_뒤로_가기가_쌓이지_않는다`: `gen/1`에서 `history.length`를 적고 `ended`를 보낸다. 기대: 주소가 `/gen/2`, `history.length`가 같다, 본문이 2장이다.
  - `test_넘어가기_전에_앞_장을_읽은_장으로_센다`: 같은 차례 뒤 `test_reading_progress.py`의 `_count` 방식으로 gen 1장이 1이다.
  - `test_연속_재생을_끄면_장이_끝나도_머문다`: `bible-audio-continuous`를 `"0"`으로 두고 `ended`. 기대: 1초 뒤에도 `/gen/1`.
  - `test_녹음이_없는_장은_건너뛴다`: `neh/5`에서 `ended`. 기대: `/neh/7`.
  - `test_마지막_장이_끝나면_멈춘다`: `rev/22`에서 `ended`. 기대: 1초 뒤에도 `/rev/22`.
  - `test_하던_일이_있으면_화면_옮기기를_미룬다`: `gen/1`의 첫 절에 `verse-selected` 클래스를 더하고 `ended`. 기대: 1초 뒤에도 `/gen/1`. 클래스를 빼면 3초 안에 `/gen/2`.
  - `test_미룬_사이_다른_화면으로_가면_옮기지_않는다`: 위처럼 미룬 뒤 `navigate('/')`, 클래스를 뺀다. 기대: 3초 뒤에도 주소가 `/`.
  - `test_넘어가도_재생_속도를_지킨다`: 속도 단추를 한 번 눌러 `1.25×`로 한 뒤 `ended`. 기대: `/gen/2`에서 속도 단추가 `1.25×`이고 `window.__audio.defaultPlaybackRate === 1.25`.
  - `test_다음_장의_본문을_받지_못하면_화면은_그대로_둔다`: `**/data/bible/gen-2.json`을 막고(`route.abort()`) `ended`. 기대: 2초 뒤에도 `/gen/1`, `#audio-bar`가 숨지 않는다.
- [ ] **단계 2:** `pytest tests/e2e/test_audio_continuous.py -v`. 기대: 모두 실패(주소가 그대로).
- [ ] **단계 3:** 위대로 쓴다.
- [ ] **단계 4:** 유닛 전체, 타입 검사, `pytest tests/e2e/test_audio_continuous.py tests/e2e/test_audio.py tests/e2e/test_audio_controls.py tests/e2e/test_reading_progress.py -v` 통과.
- [ ] **단계 5:** 커밋 `feat: 장이 끝나면 다음 장을 이어서 재생`. 원장을 쓰고 PR 나를 `feat/continuous-audio`로 연다(제목 `feat: 오디오 연속 재생`).

## PR 다. 미리 받기와 잠금 화면

### Task 5: 다음 장의 녹음과 본문을 미리 받는다

**파일:** 고치기 `js/app/audio-engine.js`, 시험 `tests/e2e/test_audio_continuous.py`

**인터페이스:** 쓰는 것은 작업 4의 `audioKeys`, `stepChapter`. 플레이어의 `playing` 이벤트가 그 장에서 처음 올 때 한 번, 다음 장(연속 재생이 꺼져 있어도 받는다. 다음 장 단추가 쓴다)의 mp3를 받는다. 이미 저장돼 있으면(`caches.match(src, { ignoreVary: true })`) 받지 않는다. `fetch(src)`로 서비스 워커를 거쳐 받고 본문을 끝까지 읽는다(서비스 워커가 사본을 오디오 캐시에 둔다). 같은 때 다음 장의 본문도 받는다(`loadChapter`/`loadPrologue`). 실패는 조용히 넘긴다. `detach()`하면 받던 요청을 멈춘다(`AbortController`).

- [ ] **단계 1: 시험을 쓴다.**
  - `test_재생하면_다음_장을_한_번_미리_받는다`: 요청을 세는 `page.on("request")`를 달고 `gen/1`에서 `playing`을 두 번 보낸다. 기대: `/data/audio/gen-2.mp3`와 `/data/bible/gen-2.json` 요청이 각각 한 번, `gen-3`은 없다.
  - `test_미리_받기가_실패해도_재생은_이어진다`: `**/data/audio/gen-2.mp3`를 막고 `playing`. 기대: 오류 없이 바가 그대로이고 `.audio-unavailable`이 없다.
- [ ] **단계 2:** 실행해 실패를 본다.
- [ ] **단계 3:** 쓴다.
- [ ] **단계 4:** 같은 파일과 `test_audio.py` 통과, 유닛과 타입 검사 통과.
- [ ] **단계 5:** 커밋 `feat: 다음 장의 녹음과 본문을 미리 받음`.

### Task 6: 잠금 화면의 장 이름과 앞뒤 장 단추

**파일:** 고치기 `js/app/audio-engine.js`, 시험 `tests/e2e/test_audio_continuous.py`

**인터페이스:** 쓰는 것은 작업 4의 `go`. `attach`와 `go`마다 `navigator.mediaSession.metadata = new MediaMetadata({ title: "창세기 1장", artist: "공동번역성서" })`(장 이름은 `window.appHelpers.chapterLabel(book, chapter)`, 머리말은 `` `${book.name_ko} 머리말` ``). 처음 붙을 때 한 번 `setActionHandler`로 `play`, `pause`, `previoustrack`(`go(-1)`), `nexttrack`(`go(1)`)를 단다. `detach()`하면 `metadata`를 `null`로 둔다. `mediaSession`이 없으면 아무것도 하지 않는다.

- [ ] **단계 1: 시험을 쓴다.** 초기화 스크립트로 `navigator.mediaSession`을 가짜(핸들러를 `window.__ms`에 모으고 `metadata`를 기록)로 바꾼다.
  - `test_잠금_화면에_장_이름을_보인다`: `gen/1`을 열면 `metadata.title`이 `창세기 1장`.
  - `test_잠금_화면의_다음_장_단추는_다음_장으로_옮기고_재생한다`: `window.__ms.nexttrack()` 뒤 주소가 `/gen/2`이고 `metadata.title`이 `창세기 2장`.
- [ ] **단계 2:** 실패를 본다.
- [ ] **단계 3:** 쓴다.
- [ ] **단계 4:** 통과를 본다(작업 5와 같은 명령).
- [ ] **단계 5:** 커밋 `feat: 잠금 화면에 장 이름과 앞뒤 장 단추`. 원장을 쓰고 PR 다를 `feat/continuous-audio`로 연다(제목 `feat: 오디오 미리 받기와 잠금 화면`).

## PR 라. 1단계 마무리와 dev 머지

### Task 7: 문서와 dev로 가는 PR

**파일:**
- 고치기: `docs/topics/audio.md` 「지금 동작」(연속 재생, 화면 따라가기와 미루기, 미리 받기, 잠금 화면, 설정. 소유 코드)
- 고치기: `docs/architecture.md` 모듈 표(`audio-engine.js` 줄, `audio-player.js` 줄)와 §5 기기 저장소 키(`bible-audio-continuous`)
- 고치기: `docs/decisions/073-continuous-audio.md` 상태를 「승인됨 — 구현 중(1단계 dev 반영)」
- 고치기: `docs/design/continuous-audio.md` 상태 줄

- [ ] **단계 1:** 위 문서를 고치고 `node --test tests/unit/docs-*.test.js`와 `python3 tools/prose/prose.py lint --changed origin/dev`(필수 항목 0건)를 본다.
- [ ] **단계 2:** 원장을 쓰고 `feat/continuous-audio`에서 dev로 PR을 연다(제목 `feat: 오디오 연속 재생 1단계`). CI(`Unit tests`, `Change ledger`)가 통과하면 사용자에게 머지를 묻는다.
- [ ] **단계 3:** 머지하면 `deploy-dev.yml`이 끝나기를 기다려 사용자에게 아이폰에서 볼 것을 알린다: 잠긴 화면에서 장이 넘어가는지(소리 경로 없이. 설계 §7에서 아직 보지 못한 것), 잠금 화면의 장 이름과 앞뒤 단추, 녹음이 없는 장 건너뛰기, 설정 「연속 재생」 끄기.
- [ ] **단계 4:** 머지로 지워진 `feat/continuous-audio`를 dev에서 다시 따서 올린다(2단계용).
