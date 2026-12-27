# 새 주소 안내(2.4.3) 구현 계획

> **에이전트 작업자에게:** 필수 하위 스킬은 superpowers:subagent-driven-development 또는 superpowers:executing-plans다. 작업마다 단계를 체크 상자(`- [ ]`)로 따라간다.

**목표:** 데이터 파일로 켜고 끄는 새 주소 안내를 숨긴 채 2.4.3에 넣어 `bible.anglican.kr`에 배포한다.

**구조:** `data-fetch.js`가 `data-version.json`의 `moved_to`를 확인해 `window.appMovedTo`에 둔다. 새 모듈 `js/app/move-notice.js`가 대화상자와 뜨는 때를 맡고, `app.js`, `settings-ui.js`, `install.js`는 그 모듈의 함수만 부른다. 데이터 저장소는 `moved_to`를 받고 그 파일의 변경으로 배포를 시작하게 먼저 고친다.

**기술:** 프레임워크 없는 ES 모듈과 JSDoc 타입 검사, `node --test`, Playwright(Python), pytest(데이터 저장소).

**설계:** `docs/decisions/113-move-notice.md`(이 저장소). 배포의 순서는 비공개인 서버 저장소의 설계 문서 「3.0을 viamedia.anglican.kr에서 여는 배포 설계」 §5와 §6의 1단계. 실행하는 사람은 둘 다 읽는다.

## 전체 제약

- 앱의 브랜치는 `feat/viamedia-move-notice`이고 PR 대상은 `dev`다. 데이터 저장소의 PR 대상은 `main`이다.
- 새 주소는 `https://viamedia.anglican.kr`(끝에 `/` 없음)이다. 앱과 데이터 시험이 같은 글자를 쓴다.
- 화면의 글은 ADR-113 §2의 표를 그대로 쓴다. 화면의 글에 낫표를 쓰지 않는다(`tests/unit/screen-text.test.js`).
- 새 저장소 키는 `bible-move-notice-at` 하나다. 값은 닫은 때의 밀리초(`String(Date.now())`)이고 동기화하지 않는다.
- 새 JS 파일은 `// @ts-check`와 `"use strict";`로 시작한다.
- 앱을 pytest 밖에서 열 때는 구글 애널리틱스 요청을 막는다(`tests/e2e/conftest.py`의 `ANALYTICS_HOSTS`).
- 이 저장소는 공개다. 서버의 약점과 전환의 세부는 적지 않는다.

## 검토할 곳

사용자가 겪기 쉬운데 ADR의 글만으로는 놓치기 쉬운 경우다. 시험은 각 작업에 넣었다.

1. Google 로그인에서 막 돌아온 화면: 토큰을 받는 중이라 `isAuthenticated()`가 아직 거짓이다. 연결된 사용자의 글이 떠야 한다(작업 3 `kind`).
2. 설정을 연 채 시작한 화면: 설정을 그린 뒤에 `moved_to`가 온다. 줄이 나중에라도 보여야 한다(작업 4).
3. 기기의 시각이 뒤로 간 경우: 적힌 때가 미래여도 7일 넘게 숨지 않아야 한다(작업 3 `due`).
4. 데이터 파일이 늦게 오는 경우: 1.5초 안에 답이 없어도 설치 안내가 먼저 떠서는 안 된다(작업 5).
5. 320px 화면과 글자 크기 최대: 단추 둘이 두 줄로 나뉘어도 대화상자가 화면 안에서 스크롤되어야 한다(작업 3 e2e).

---

## 작업 1: 데이터 저장소가 `moved_to`를 받는다 (PR 1, 데이터 저장소)

**파일:**
- 수정: `tests/test_deploy_files.py:18-23`
- 수정: `.github/workflows/build.yml`의 `on.push.paths`

**인터페이스:** `data-version.json`은 `{"format": 정수}` 또는 `{"format": 정수, "moved_to": "https://viamedia.anglican.kr"}`이다. 이 PR은 값을 넣지 않는다.

- [ ] **1. 시험을 고친다.** 확인을 함수 `check_data_version(info: dict) -> None`으로 떼고, 저장소의 파일과 아래 예를 함께 본다.

```python
@pytest.mark.parametrize("info", [{"format": 1}, {"format": 1, "moved_to": "https://viamedia.anglican.kr"}])
def test_옮길_주소는_정해진_하나만_받는다(info):
    check_data_version(info)

@pytest.mark.parametrize("info", [
    {"format": 1, "moved_to": "https://viamedia.anglican.kr/"},
    {"format": 1, "moved_to": "http://viamedia.anglican.kr"},
    {"format": 1, "moved_to": ""},
    {"format": 1, "commit": "7d2ca45"},
    {"moved_to": "https://viamedia.anglican.kr"},
])
def test_다른_값은_거절한다(info):
    with pytest.raises(AssertionError):
        check_data_version(info)
```

- [ ] **2.** `pytest tests/test_deploy_files.py -v`: 함수가 없어 실패하는 것을 본 뒤, 함수를 만들어 통과시킨다.
- [ ] **3.** `build.yml`의 `paths`에 `'data-version.json'`과 `'scripts/build_sitemap.py'`를 더한다. 워크플로의 자동 커밋이 두 파일을 바꾸지 않는 것을 `git add` 줄에서 확인해, 까닭을 주석 한 줄로 적는다.
- [ ] **4.** `actionlint .github/workflows/build.yml`: 출력 없음.
- [ ] **5.** 커밋 메시지를 사용자에게 보이고 커밋한다: `feat: 데이터 버전 파일에 옮길 주소를 적을 수 있게 (anglican-kr/common-bible#1245)`

## 작업 2: 앱이 `moved_to`를 읽는다 (PR 2, 앱)

**파일:**
- 수정: `js/app/data-fetch.js`(`fetchVersion`, `fetchDataInfo`), `js/types.d.ts`(Window)
- 시험: `tests/unit/views.test.js`(`loadDataFetching` 묶음)

**인터페이스:** `window.appMovedTo: string | null`. `loadVersion()`이 끝나면 정해진다. 꺼져 있으면 `null`이다.

- [ ] **1. 실패하는 시험을 쓴다.** `loadDataFetching`의 `window`에 `location.origin`을 줄 수 있게 한다(기본 `https://bible.anglican.kr`).

```js
test("loadVersion: moved_to turns the move notice on, for the one known address only (ADR-113 §1)", async () => {
  const at = async (moved_to, origin = "https://bible.anglican.kr") => {
    const h = loadDataFetching({ origin });
    h.setFetch(async (url) => ({ ok: true, json: async () => (url === "/data/data-version.json"
      ? { format: 1, ...(moved_to === undefined ? {} : { moved_to }) } : { version: "2.4.3", data_formats: [1] }) }));
    await h.loadVersion();
    return h.windowStub.appMovedTo;
  };
  assert.equal(await at("https://viamedia.anglican.kr"), "https://viamedia.anglican.kr");
  assert.equal(await at("https://viamedia.anglican.kr", "https://viamedia.anglican.kr"), null);
  for (const other of [undefined, null, "", "https://viamedia.anglican.kr/", "https://example.com", 1]) assert.equal(await at(other), null);
});
```

`version.json`을 받지 못한 때에도 `null`인 것을 시험 하나로 더한다.

- [ ] **2.** `node --test tests/unit/views.test.js`: 새 시험만 실패.
- [ ] **3.** 상수 `NEW_ADDRESS = "https://viamedia.anglican.kr"`를 `data-fetch.js`에 두고, `fetchDataInfo`의 결과에 `movedTo: string | null`을 더해 `fetchVersion`이 `window.appMovedTo`에 적는다.
- [ ] **4.** 같은 명령과 `npm run typecheck`가 통과한다.

## 작업 3: 대화상자와 뜨는 때 (PR 2)

**파일:**
- 만들기: `js/app/move-notice.js`, `tests/unit/move-notice.test.js`, `tests/e2e/test_move_notice.py`
- 수정: `index.html`(`#update-modal` 뒤에 `#move-scrim`, `#move-modal`과 `<script type="module">` 태그), `css/style.css`(`#update-modal`의 규칙 묶음과 9310행쯤의 높이 상한 묶음에 `#move-modal`을 더한다. 70% 상한은 더하지 않는다), `sw.js`의 `SHELL_FILES`, `js/app.js`(Esc, 스페이스, 부팅), `js/types.d.ts`, `tests/e2e/conftest.py`(`CLEAR_APP_STORAGE`의 키)

**인터페이스:**

```js
window.moveNotice = {
  active(): boolean,          // window.appMovedTo가 있다
  open(): void,               // 대화상자를 바로 연다(설정의 단추)
  close(): boolean,           // 열려 있었으면 닫고 true(app.js의 Esc)
  maybeShow(): void,          // 부팅 때 한 번. 1500ms 뒤에 조건을 보고 연다
};
// 아래 둘은 `// ── BEGIN MOVE_NOTICE ──` 구간의 순수 함수
moveNoticeDue(now: number, stored: string | null): boolean
moveNoticeKind(syncOn: boolean, status: SyncState): "connected" | "connect"
```

- [ ] **1. 순수 함수의 실패하는 시험.**

```js
const DAY = 86_400_000, now = 1_800_000_000_000;
test("due: 적힌 때가 없거나 7일이 지났거나 미래면 연다", () => {
  assert.equal(moveNoticeDue(now, null), true);
  assert.equal(moveNoticeDue(now, "abc"), true);
  assert.equal(moveNoticeDue(now, String(now - 7 * DAY + 1)), false);
  assert.equal(moveNoticeDue(now, String(now - 7 * DAY)), true);
  assert.equal(moveNoticeDue(now, String(now + 1)), true);
});
test("kind: 로그인에서 막 돌아온 화면도 연결된 것으로 본다", () => {
  for (const s of ["DISABLED", "IDLE", "SYNCING", "OFFLINE"]) assert.equal(moveNoticeKind(true, s), "connected");
  for (const s of ["NEEDS_CONSENT", "ERROR"]) assert.equal(moveNoticeKind(true, s), "connect");
  assert.equal(moveNoticeKind(false, "DISABLED"), "connect");
});
```

- [ ] **2. `maybeShow`의 실패하는 시험.** 가짜 `window`와 타이머로 한 경우에 하나씩: 타이머는 1500ms 하나이고 `loadVersion()`을 기다린 뒤 연다 / 꺼져 있으면 열지 않는다 / `navigator.onLine === false`, `document.visibilityState === "hidden"`, `tabHistory.reopenedForUpdate()`, `install.detectPlatform() === "in-app"`, `window.userBusy()`, `localStorage.setItem`이 던짐: 열지 않는다 / `#update-modal`이 열려 있으면 `appOverlay.whenNoOverlayOpen`에 맡기고, 닫힌 뒤 연다.
- [ ] **3.** `node --test tests/unit/move-notice.test.js`: 모듈이 없어 실패.
- [ ] **4. 모듈을 만든다.** 창은 `window.appOverlay.createOverlay`로 만들고 옵션은 `updateOverlay`(`js/app.js`)와 같다. `syncOn`은 `localStorage["bible-drive-sync"] === "1"`이다. 「이동」은 단추 모양의 `<a target="_blank" rel="noopener noreferrer">`다. ×, 바깥 누르기, Esc, 「나중에」, 「이동」과 새 주소의 링크는 `bible-move-notice-at`을 적고 닫는다. 「동기화 연결」은 적지 않고 닫은 뒤 `window.driveSync.signIn()`을 부른다. 저장할 수 있는지는 열기 전에 같은 키를 쓰고 되돌려 본다.
- [ ] **5. `app.js`에 잇는다.** Esc 처리에서 `closeUpdateDialog()` 다음 줄, 스페이스 예외 선택자에 `#move-modal`, 부팅의 `maybeShowInstallNudge()` 다음에 `window.moveNotice?.maybeShow()`.
- [ ] **6. e2e를 쓴다.** `data-version.json`은 `ctx.route`로 답한다(`test_settings.py`의 `_fulfill_json`과 같은 방법).
  - `test_꺼져_있으면_뜨지_않는다`: `{"format": 1}`로 3초 뒤에도 `#move-modal`이 숨어 있다.
  - `test_연결하지_않은_사용자의_글과_단추`: 단추의 글이 `["이동", "동기화 연결"]`이고, 링크의 `href`가 `https://viamedia.anglican.kr`이다.
  - `test_연결된_사용자의_글과_단추`: `test_drive_sync.py`의 가짜 Google로 연결한 뒤 `["나중에", "이동"]`.
  - `test_닫으면_다시_불러와도_뜨지_않고_7일_뒤에_뜬다`: 적힌 값을 7일 앞으로 바꿔 다시 불러온다.
  - `test_업데이트_모달이_닫힌_뒤에_뜬다`: `test_update_dialog.py`의 기다리는 워커를 쓴다.
  - `test_320px과_가장_큰_글자에서_화면_안에_있다`: 320x568과 568x320에서 대화상자의 네 변이 화면 안이고, 스크롤해 두 단추를 모두 누를 수 있다.
  - `test_Esc로_닫고_초점이_돌아온다`.
- [ ] **7.** `node --test tests/unit/move-notice.test.js tests/unit/sw.test.js tests/unit/screen-text.test.js`, `npm run typecheck`, `pytest tests/e2e/test_move_notice.py`가 통과한다.

## 작업 4: 설정의 줄 (PR 2)

**파일:** `js/app/settings-ui.js`(「시스템」 절), `tests/e2e/test_move_notice.py`

- [ ] **1. 실패하는 e2e.** `test_설정에_줄이_있고_안내를_연다`(줄은 「시스템」 절의 첫 줄, 누르면 7일이 지나지 않아도 열린다), `test_데이터가_늦게_와도_설정에_줄이_생긴다`(`/settings`로 열고 `data-version.json`의 답을 1초 미룬다), `test_꺼져_있으면_줄이_없다`.
- [ ] **2.** 줄의 이름은 `새 주소`, 단추는 `안내`, `aria-label`은 `새 주소 안내 열기`다. 줄은 늘 만들되 `hidden`으로 두고, 켜져 있으면 바로, 아니면 `loadVersion()`이 끝난 뒤 보인다. 단추는 `dismiss()`를 부른 뒤 `window.moveNotice.open()`을 부른다(「앱 설치」와 같다).
- [ ] **3.** `pytest tests/e2e/test_move_notice.py`와 `node --test tests/unit/settings-ui.test.js`가 통과한다.

## 작업 5: 설치 안내를 저절로 열지 않는다 (PR 2)

**파일:** `js/app/install.js`(NUDGE 구간의 `setTimeout` 콜백), `tests/unit/install.test.js`

- [ ] **1. 실패하는 시험.** `nudge: 새 주소 안내가 켜져 있으면 열지 않고 nextShow도 바꾸지 않는다`, `nudge: 데이터 버전이 늦게 오면 기다린 뒤 판단한다`, `nudge: in-app은 새 주소 안내가 켜져 있어도 연다`, `nudge: loadVersion이 실패해도 연다`.
- [ ] **2.** 콜백이 `loadVersion()`을 기다린 뒤 `window.moveNotice?.active()`를 본다. 인앱브라우저는 기다리지 않는다. 기존 시험 가운데 `fireTimers()` 바로 뒤에 열린 것을 확인하는 시험은 한 번 `await`하게 고친다.
- [ ] **3.** `node --test tests/unit/install.test.js`가 통과한다.

## 작업 6: 문서, 검사, PR (PR 2)

- [ ] **1.** `docs/topics/install-a11y.md`(소유 코드에 `js/app/move-notice.js`, 「지금 동작」, 「결정」에 ADR-113), `docs/topics/cache-release.md`의 `data-version.json` 문단, `docs/architecture.md`(모듈 지도, 저장소 키 표, 부록 A), `tests/README.md`(새 시험 파일 둘), ADR-113의 상태를 고친다.
- [ ] **2.** `node --test tests/unit/*.test.js`, `npm run typecheck`, `pytest tests/e2e/test_move_notice.py tests/e2e/test_install_guide.py tests/e2e/test_update_dialog.py tests/e2e/test_auto_update.py`. 전체 e2e는 돌리지 않는다.
- [ ] **3.** 원장 `docs/changes/<날짜>-viamedia-move-notice.md`를 쓰고, 커밋 메시지를 사용자에게 보인 뒤 커밋하고 PR을 연다. superpowers 리뷰로 이 계획과 대조하고, PR 뒤에 `/code-review high --fix --include-pre-existing --include-nits`를 되풀이한다.

## 작업 7: dev에서 켜고 끄기 (사용자와 함께)

앞 조건: PR 1과 PR 2를 사용자가 확인해 머지했다. dev에 머지하면 dev.anglican.kr이 2.4.x로 바뀌므로 3.0을 확인하는 다른 세션이 없는지 먼저 묻는다.

- [ ] **1.** 데이터 저장소에 `moved_to`를 넣는 PR을 머지해 dev.anglican.kr의 데이터에만 배포한다. **이 데이터를 운영에 배포하지 않는다.**
- [ ] **2.** 사용자가 아이폰의 홈 화면 앱에서 본다: 대화상자가 뜨는지, 「이동」이 어디에서 열리는지, 거기서 홈 화면에 추가할 수 있는지, 「동기화 연결」에서 돌아온 뒤 안내가 바뀌는지, 설정의 줄.
- [ ] **3.** 새 주소가 앱 안의 화면에서 열려 홈 화면에 추가할 수 없으면 「주소 복사」를 더할지 사용자에게 묻고 PR 2의 뒤를 잇는 PR로 고친다.
- [ ] **4.** `moved_to`를 빼는 PR을 머지하고, dev.anglican.kr에서 안내와 설정의 줄이 사라진 것과 `data-version.json`에 필드가 없는 것을 확인한다.

## 작업 8: 2.4.3 릴리스 (PR 3, 앱)

- [ ] **1.** `docs/workflow.md`의 릴리스 순서로 `release/2.4.3`을 만든다(`scripts/release.py`). 노트는 아래에서 사용자가 고른다.
  - 가. 「앱의 새 주소를 준비하는 작업을 진행 중입니다. 지금은 달라지는 것이 없으며, 새 주소가 열리면 앱에서 알려 드립니다.」
  - 나. 「다음 버전을 새 주소에서 제공하기 위한 작업을 진행 중입니다. 새 주소가 열리면 앱에서 옮기는 방법을 알려 드립니다.」
- [ ] **2.** 데이터의 `dev`와 운영이 같은 커밋인지, 둘 다 `moved_to`가 없는지 비교한다.
- [ ] **3.** 사용자의 확인을 받아 머지하고, main을 앞당기고, 사용자가 운영 배포를 승인한다.
- [ ] **4.** `bible.anglican.kr`의 버전 줄이 2.4.3이고 안내가 뜨지 않는 것을 확인한 뒤, 실행 단추로 dev.anglican.kr에 `release/3.0`을 다시 배포한다.

## 이 계획에 넣지 않은 것

- 전환(서버 스크립트, 브랜치의 이름, `main`이 배포되는 곳)은 서버 저장소의 다른 계획이다. 그 계획에서 dev를 `release/3.0`에 합칠 때 `js/app/move-notice.js`와 그것을 부르는 곳, `#move-modal`, 시험을 뺀다(ADR-113 §6).
- 안내를 실제로 켜는 것은 3.0이 `viamedia.anglican.kr`에서 열린 뒤다.
