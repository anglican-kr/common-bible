# 해 질 때 저녁기도 구현 계획

> **에이전트 작업자에게:** 필수 하위 스킬은 superpowers:subagent-driven-development(권장) 또는 superpowers:executing-plans다. 작업마다 단계를 체크 상자(`- [ ]`)로 따라간다.

**목표:** 시각으로 연 전례독서가 자정부터 5시 전까지는 밤기도, 5시부터 아침기도, 해 질 때부터 저녁기도를 열고, 성탄 밤과 부활밤이 있는 날에는 해 질 때부터 그 저녁 전례를 연다.

**구조:** 새 모듈 `js/app/sunset.js`가 일몰 계산, 저녁기도를 여는 시각, 설정 줄 아래의 글을 맡는다(바깥 import 없는 순수 함수). 위치는 `storage.js`의 새 저장 함수가 이 기기에만 둔다. `lectionary.js`의 `officeTabAt`이 분 단위 시각과 저녁기도를 여는 시각을 받고, `renderLectionaryView`가 해 진 뒤에는 그날의 저녁 전례를 찾아 감사성찬례 탭을 그 전례로 연다. 설정 줄은 `settings-ui.js`에 더한다.

**기술:** 프레임워크 없는 ES 모듈과 JSDoc 타입 검사(`// @ts-check`, `npm run typecheck`), 유닛은 `node --test`(표시한 구간을 잘라 vm에서 실행), e2e는 Playwright(Python, `pytest`). 위치는 브라우저의 `navigator.geolocation`으로 받는다.

**결정:** `docs/decisions/074-evening-prayer-at-sunset.md`. 실행하는 사람은 먼저 읽는다. 표와 화면의 글은 그 ADR의 것을 그대로 쓴다.

## 전체 제약

- ADR과 이 계획은 PR #892로 먼저 머지했다(2026-12-11). 앱 작업은 `dev`에서 딴 브랜치 `feat/evening-prayer-at-sunset`에서 하고 PR은 `dev`로 연다. 서버 작업(Task 7)은 서버 저장소의 같은 이름 브랜치에서 하고 그 저장소에 따로 PR을 연다. 머지는 늘 사용자에게 묻는다(CLAUDE.md).
- **위치의 세 원칙(ADR-074 §4).** 위치를 받고 저장하고 계산하는 일은 기기 안에서만 한다. 위치, 계산한 일몰, 저녁기도를 여는 시각을 운영자 서버, Google Analytics(`gtag`, 방문 기록의 제목과 주소), Drive 동기화(`syncStoreV2`, `driveSync`)로 보내지 않는다. 위치는 설정 스위치를 켰을 때만 받는다.
- 새 기기 저장소 키는 `bible-sunset-place` 하나다. 값은 JSON `{"lat":37.6,"lon":127,"zone":"Asia/Seoul"}`이고 위도와 경도는 소수 첫째 자리로 줄인다. 키가 없으면 설정이 꺼진 것이다.
- 위치가 없을 때와 계산한 일몰을 쓸 수 없을 때의 저녁기도 시각은 17시(1020분)다.
- 일몰을 쓸 수 있는 구간은 14:00 이상 21:00 미만(840분 이상 1260분 미만)이다. 그 밖이면 17시다(ADR-074 §2).
- 화면의 글(줄 이름, 줄 아래 글, ⓘ 안내, 알림)은 ADR-074 §3의 글 그대로다. 화면의 글에 낫표를 쓰지 않는다(`tests/unit/screen-text.test.js`).
- 새 JS 파일은 `// @ts-check`와 `"use strict";`로 시작하고, `docs/topics/liturgical.md`의 「소유 코드:」에 더한다(`tests/unit/docs-wiki.test.js`). 부팅 때 `import`로 읽히는 모듈은 `sw.js`의 `SHELL_FILES`에 더한다(`tests/unit/sw.test.js`).
- 코드 주석은 코드의 까닭이면 영어, 도메인의 근거와 결정이면 한국어(CLAUDE.md 「컨벤션」).
- 커밋 메시지는 CLAUDE.md의 타입(`feat`, `fix`, `refactor`, `docs` 등)과 한국어 문구다. `test` 타입은 이 저장소에 없다.
- 작업을 마칠 때마다 `npm run typecheck`와 `node --test tests/unit/*.test.js`를 돌린다. e2e는 바꾼 곳과 관련된 파일만 돌린다(CLAUDE.md 「테스트」).
- 클라우드 작업 환경에서 e2e를 돌리려면: `pip install playwright==1.63.0 pytest-playwright`, `export PLAYWRIGHT_BROWSERS_PATH=/opt/pw-browsers`, 데이터 서브모듈은 `git -c url."https://github.com/".insteadOf="git@github.com:" submodule update --init data`, 서버는 `python3 scripts/serve.py 8080 &`. 로컬 서버는 `Permissions-Policy` 헤더를 보내지 않으므로 e2e에서는 위치 기능이 막히지 않는다.

## 검토할 곳

시험이 직접 다루지 않으면 사용자가 겪기 쉬운 경우다. 각 줄의 시험은 맡은 작업에 더했다.

1. 위치를 받는 동안 스위치를 다시 끄면, 늦게 온 위치를 저장하지 않아야 한다(Task 5의 `test_위치를_받는_동안_끄면_저장하지_않는다`).
2. 일광 절약 시간을 쓰는 곳에서는 날짜마다 시차가 다르다. 일몰은 그날의 시차로 계산해야 한다(Task 1의 `sunsetMinutes: 런던 여름은 시차 60분으로 21시 21분`과 `eveningStartOf: 시차는 그날의 것`).
3. 저장한 값이 깨졌거나(사람이 고친 값, 옛 형식) 위도와 경도가 범위 밖이면 설정이 꺼진 것으로 읽어야 한다. 화면이 멈추면 안 된다(Task 2의 `loadSunsetPlace: 깨진 값은 null`).
4. 해 진 뒤 교회력 자료를 받지 못하면(오프라인, 캐시 없음) 저녁 전례를 찾지 못해도 지금의 실패 화면이 그대로 나와야 한다(Task 4의 `test_교회력을_받지_못하면_실패_화면`).
5. 저녁 전례를 연 화면에서 다른 탭을 눌렀다 돌아오거나 새로 고침하면 같은 저녁 전례여야 한다. 주소에 `obs`가 남아야 한다(Task 4의 `test_저녁_전례_주소를_다시_열면_같은_화면`).

---

### Task 1: 일몰과 저녁기도를 여는 시각 (순수 함수)

**파일:**
- 만들기: `js/app/sunset.js`
- 만들기: `tests/unit/sunset.test.js`
- 고치기: `sw.js`의 `SHELL_FILES`에 `"/js/app/sunset.js"`
- 고치기: `docs/topics/liturgical.md` 「소유 코드:」에 `js/app/sunset.js`, `docs/architecture.md` §4 모듈 지도에 한 줄

**인터페이스:**
- 내는 것(`// ── BEGIN SUNSET ──`부터 `// ── END SUNSET ──`까지, 바깥 import 없이 vm에서 실행된다. 끝에 `export { … }`):
  - `EVENING_FALLBACK = 1020` 위치가 없을 때 저녁기도를 여는 시각(분).
  - `sunsetMinutes(dateKey: string, lat: number, lon: number, offset: number): number | null` 그날 일몰의 기기 시각(자정부터의 분, 반올림한 정수). `offset`은 UTC보다 앞선 분(서울 540, 런던 여름 60). 해가 지지 않거나 뜨지 않는 날은 `null`.
  - `eveningStartOf(place: SunsetPlace | null, now: Date, zone: string): EveningStart` 오늘(`now`의 기기 날짜) 저녁기도를 여는 시각과 그 까닭. `why`는 `"sunset"`(일몰), `"off"`(위치 없음), `"zone"`(`zone`이 `place.zone`과 다르다), `"range"`(일몰이 없거나 840분 미만이거나 1260분 이상). `"sunset"`이 아니면 `minutes`는 1020이다. 시차는 `-new Date(y, m - 1, d, 12).getTimezoneOffset()`으로 그날의 것을 쓴다.
  - `eveningCaption(start: EveningStart): string` 설정 줄 아래 글. `"off"`: 「오후 5시부터」, `"sunset"`: 「오늘 오후 5시 14분부터」(분이 0이면 「오늘 오후 6시부터」), `"zone"`: 「오늘 오후 5시부터. 시간대가 바뀌었습니다」, `"range"`: 「오늘 오후 5시부터. 오늘은 해 지는 시각을 쓸 수 없습니다」.
- 타입(`js/types.d.ts`): `SunsetPlace { lat: number; lon: number; zone: string }`, `EveningStart { minutes: number; why: "sunset" | "off" | "zone" | "range" }`.

- [ ] **단계 1: 실패하는 시험을 쓴다.** `tests/unit/sunset.test.js`가 `verse-spec.test.js`의 `extractBlock` 방식으로 `SUNSET` 구간을 잘라 vm에서 실행한다. 값은 NOAA 근사식으로 구한 것이다.

```js
test("sunsetMinutes: 서울, 부산, 제주의 일몰", () => {
  assert.strictEqual(ctx.sunsetMinutes("2026-12-10", 37.6, 127.0, 540), 1034);   // 17:14
  assert.strictEqual(ctx.sunsetMinutes("2026-06-21", 37.6, 127.0, 540), 1196);   // 19:56
  assert.strictEqual(ctx.sunsetMinutes("2026-12-10", 35.2, 129.1, 540), 1032);   // 17:12
  assert.strictEqual(ctx.sunsetMinutes("2026-06-21", 33.5, 126.5, 540), 1187);   // 19:47
  assert.strictEqual(ctx.sunsetMinutes("2026-12-24", 37.6, 127.0, 540), 1038);   // 17:18
  assert.strictEqual(ctx.sunsetMinutes("2027-03-27", 37.6, 127.0, 540), 1129);   // 18:49 부활밤
  assert.strictEqual(ctx.sunsetMinutes("2028-12-31", 37.6, 127.0, 540), 1043);   // 윤년의 366번째 날
});
test("sunsetMinutes: 런던 여름은 시차 60분으로 21시 21분", () => {
  assert.strictEqual(ctx.sunsetMinutes("2026-06-21", 51.5, -0.1, 60), 1281);
});
test("sunsetMinutes: 백야와 극야는 null, 북쪽의 겨울은 이른 오후", () => {
  assert.strictEqual(ctx.sunsetMinutes("2026-06-21", 69.6, 19.0, 120), null);
  assert.strictEqual(ctx.sunsetMinutes("2026-12-21", 69.6, 19.0, 60), null);
  assert.strictEqual(ctx.sunsetMinutes("2026-12-21", 66.5, 25.7, 120), 803);   // 13:23
  assert.strictEqual(ctx.sunsetMinutes("2026-12-21", 64.1, -21.9, 0), 930);    // 15:30
});
```

  `eveningStartOf`의 시험은 `now`에 `new Date(2026, 11, 10, 12)`을 주고, vm 컨텍스트의 `Date`는 시차를 고정할 수 없으므로 `getTimezoneOffset`이 -540을 돌려주는 `Date` 하위 클래스를 컨텍스트에 넣는다(`process.env.TZ`에 기대지 않는다).
  - `eveningStartOf: 위치가 없으면 17시` `{ minutes: 1020, why: "off" }`
  - `eveningStartOf: 서울의 오늘 일몰` 서울 위치, `zone` 같음이면 `{ minutes: 1034, why: "sunset" }`
  - `eveningStartOf: 시간대 이름이 다르면 17시` `zone`이 `"Asia/Tokyo"`면 `{ minutes: 1020, why: "zone" }`
  - `eveningStartOf: 14시 전이나 21시 뒤의 일몰, 해가 지지 않는 날은 17시` 로바니에미 12-21(803분), 런던 6-21(1281분), 트롬쇠 6-21이 모두 `why: "range"`
  - `eveningStartOf: 시차는 그날의 것` 6월의 `now`에는 -60, 12월의 `now`에는 0을 돌려주는 `Date`로 런던 위치를 주면 6월이 `"range"`(1281분)이고 12월이 `"sunset"`이다.
  - `eveningCaption: 네 경우의 글` 위의 네 글과 `{ minutes: 1080, why: "sunset" }`의 「오늘 오후 6시부터」.

- [ ] **단계 2: 시험이 실패하는지 본다.** `node --test tests/unit/sunset.test.js`가 구간을 찾지 못해 실패한다.
- [ ] **단계 3: `js/app/sunset.js`를 쓴다.** 계산식(ADR-074 §2의 「간단한 천문 계산식」):

```text
n = 그해 1월 1일부터의 날 수(1부터), g = 2π/365·(n−1)
eqt = 229.18·(0.000075 + 0.001868·cos g − 0.032077·sin g − 0.014615·cos 2g − 0.040849·sin 2g)
decl = 0.006918 − 0.399912·cos g + 0.070257·sin g − 0.006758·cos 2g + 0.000907·sin 2g − 0.002697·cos 3g + 0.00148·sin 3g
x = cos(90.833°)/(cos 위도·cos decl) − tan 위도·tan decl      |x| > 1이면 null
일몰(분) = 720 − 4·(경도 − acos(x)를 도로) − eqt + offset
```

- [ ] **단계 4: 시험이 통과하는지 본다.** `node --test tests/unit/sunset.test.js tests/unit/sw.test.js tests/unit/docs-wiki.test.js`와 `npm run typecheck`.
- [ ] **단계 5: 커밋한다.** `feat: 해 지는 시각과 저녁기도를 여는 시각 계산`

### Task 2: 위치의 저장

**파일:**
- 고치기: `js/app/storage.js`(키 상수, 저장 함수 짝, 내보내는 목록), `js/types.d.ts`(`window.appStorage`의 타입에 두 함수)
- 고치기: `tests/unit/storage.test.js`
- 고치기: `docs/architecture.md` §5의 「로컬 전용」 표에 `bible-sunset-place` 한 줄, 부록 B의 `storage.js` 줄

**인터페이스:**
- 내는 것(`window.appStorage`):
  - `loadSunsetPlace(): SunsetPlace | null` 키가 없거나, JSON이 아니거나, 위도가 -90부터 90, 경도가 -180부터 180 범위의 유한한 수가 아니거나, `zone`이 빈 문자열이면 `null`.
  - `saveSunsetPlace(place: SunsetPlace | null): void` `null`이면 키를 지운다. 저장할 때 위도와 경도를 `Math.round(v * 10) / 10`으로 줄인다. `syncStoreV2`와 `driveSync`를 호출하지 않는다.

- [ ] **단계 1: 실패하는 시험을 쓴다.** `storage.test.js`의 `loadStorage()`로:
  - `saveSunsetPlace: 소수 첫째 자리로 줄여 저장한다` `{ lat: 37.5665, lon: 126.978, zone: "Asia/Seoul" }`을 저장하면 키의 값이 `{"lat":37.6,"lon":127,"zone":"Asia/Seoul"}`이다.
  - `saveSunsetPlace: 동기화하지 않는다` 저장과 지우기 뒤에 `h.syncStoreV2._calls`가 비어 있고 `driveSync.scheduleUpload`를 호출하지 않았다.
  - `saveSunsetPlace(null)은 키를 지운다`
  - `loadSunsetPlace: 깨진 값은 null` `"x"`, `"{}"`, `{"lat":95,"lon":0,"zone":"Z"}`, `{"lat":37.6,"lon":127,"zone":""}`, `{"lat":"37","lon":127,"zone":"Z"}`가 모두 `null`.
- [ ] **단계 2: 시험이 실패하는지 본다.** `node --test tests/unit/storage.test.js`
- [ ] **단계 3: 두 함수를 `loadOfficeCanticles` 짝 아래에 쓰고 내보내는 목록에 더한다.** 키 상수 주석에 「로컬 전용, 동기화하지 않는다(ADR-074 §4)」를 적는다.
- [ ] **단계 4: 시험이 통과하는지 본다.** `node --test tests/unit/storage.test.js`와 `npm run typecheck`.
- [ ] **단계 5: 커밋한다.** `feat: 해 질 때 저녁기도의 위치를 이 기기에만 저장`

### Task 3: 새 시각표

**파일:**
- 고치기: `js/app/lectionary.js`의 `officeTabAt`(217줄 근처), `renderLectionaryView`의 시각 읽기(3266-3273줄 근처)
- 고치기: `tests/unit/lectionary.test.js`의 `officeTabAt` 시험 셋(1868-1882줄 근처)
- 만들기: `tests/e2e/test_evening_prayer.py`

**인터페이스:**
- 쓰는 것: Task 1의 `eveningStartOf`, Task 2의 `loadSunsetPlace`
- 내는 것: `officeTabAt(minutes: number, rite?: boolean, eveningStart?: number): "morning" | "midday" | "evening" | "compline" | null` `minutes`는 자정부터의 분, `eveningStart`의 기본값은 1020. 표는 ADR-074 §1이다. 300분 미만은 `rite`면 `"compline"`, 아니면 `"morning"`이다.

- [ ] **단계 1: 실패하는 유닛 시험을 쓴다.** 기존 시험 셋의 시각을 분으로 바꾸고(`h * 60`) 아래를 더한다.

```js
test("officeTabAt: 자정부터 5시 전까지 예식문 전체이면 밤기도, 독서만이면 아침기도(ADR-074 §1)", () => {
  same([0, 299, 300].map((m) => ctx.officeTabAt(m, true)), ["compline", "compline", "morning"]);
  same([0, 299, 300].map((m) => ctx.officeTabAt(m, false)), ["morning", "morning", "morning"]);
});
test("officeTabAt: 해 질 때부터 저녁기도(ADR-074 §1)", () => {
  same([1195, 1196, 1259, 1260].map((m) => ctx.officeTabAt(m, true, 1196)), [null, "evening", "evening", "compline"]);
  same([1019, 1020].map((m) => ctx.officeTabAt(m, false)), [null, "evening"]);
  same([839, 840].map((m) => ctx.officeTabAt(m, true, 900)), ["midday", null]);
});
```

- [ ] **단계 2: 시험이 실패하는지 본다.** `node --test tests/unit/lectionary.test.js`
- [ ] **단계 3: 고친다.** `renderLectionaryView`는 `const now = new Date()`에서 `minutes = now.getHours() * 60 + now.getMinutes()`와 `eveningStartOf(loadSunsetPlace(), now, Intl.DateTimeFormat().resolvedOptions().timeZone).minutes`를 구해(`loadSunsetPlace`는 66줄 근처의 `window.appStorage` 구조 분해에 더한다) `officeTabAt`에 준다. `hourBefore`의 `afterMidday`는 `minutes >= 840`이다. `officeTabAt`의 JSDoc을 ADR-074 §1로 고친다.
- [ ] **단계 4: e2e를 쓴다.** `tests/e2e/test_evening_prayer.py`의 준비 함수 `seoul_context`는 `mobile_context`와 같은 인자에 `timezone_id="Asia/Seoul"`을 더하고 `CLEAR_APP_STORAGE`를 넣는다. 시계는 `datetime.datetime(..., tzinfo=ZoneInfo("Asia/Seoul"))`로 고정한다. 위치는 `page.add_init_script`로 `localStorage.setItem("bible-sunset-place", '{"lat":37.6,"lon":127,"zone":"Asia/Seoul"}')`를 넣는다. 성무일과 설정은 `test_office_compline.py`의 `_set_rite`와 같은 방법이다. 모두 `/lectionary?office=auto`를 열고 고쳐 쓴 주소와 고른 탭을 본다.
  - `test_자정부터_5시_전까지는_밤기도[0030-rite, 0459-rite, 0500-rite, 0030-readings]` 2026-12-03, 예식문 전체 0:30과 4:59는 `/lectionary?office=compline`, 5:00은 `/lectionary?office=morning&rite=1`, 독서만 0:30은 `/lectionary?office=morning`.
  - `test_위치가_있으면_해_질_때부터_저녁기도[1955, 1956]` 2026-06-21 서울, 19:55는 `/lectionary`(감사성찬례), 19:56은 `/lectionary?office=evening`.
  - `test_위치가_없으면_17시부터_저녁기도` 2026-06-21 17:00은 `/lectionary?office=evening`.
  - `test_시간대가_다르면_17시부터_저녁기도` 저장한 `zone`이 `"Asia/Tokyo"`이면 2026-06-21 17:00에 저녁기도.
- [ ] **단계 5: 관련 e2e를 돌린다.** `pytest tests/e2e/test_evening_prayer.py tests/e2e/test_office_compline.py tests/e2e/test_office_midday.py tests/e2e/test_navigation.py -k "hour or evening"` 모두 통과.
- [ ] **단계 6: 커밋한다.** `feat: 자정부터 5시 전까지 밤기도, 해 질 때부터 저녁기도`

### Task 4: 저녁 전례를 먼저 연다

**파일:**
- 고치기: `js/app/lectionary.js`(`LECTIONARY_MODEL` 구간에 두 함수, `renderLectionaryView`)
- 고치기: `tests/unit/lectionary.test.js`, `tests/e2e/test_evening_prayer.py`

**인터페이스:**
- 쓰는 것: Task 3의 `minutes`와 저녁기도를 여는 시각, 엔진의 `preloadCalendar`와 `resolveDate`
- 내는 것(`LECTIONARY_MODEL` 구간):
  - `eveningLiturgyId(candidates: Candidate[]): string | null` `evening: true`인 첫 후보의 `observance.id`. 지금의 값은 `"d1225-성탄-밤"`(12월 24일)과 `"t-부활밤"`(성 토요일)이다.
  - `withObs(search: string, obs: string): string` `withTrack`과 같은 키 순서(obs, track, set, collect)로 `obs`를 적은 쿼리.

- [ ] **단계 1: 실패하는 유닛 시험을 쓴다.**
  - `eveningLiturgyId: 저녁 후보의 id, 없으면 null` 후보 셋 가운데 마지막이 `{ observance: { id: "t-부활밤" }, status: "proper", evening: true }`이면 `"t-부활밤"`, 저녁 후보가 없으면 `null`.
  - `withObs: obs를 맨 앞에 적고 다른 쿼리는 남긴다` `withObs("?utm_source=x", "t-부활밤")`이 `?obs=t-%EB%B6%80%ED%99%9C%EB%B0%A4&utm_source=x`이고, `withObs("?track=2", "a")`가 `?obs=a&track=2`다.
- [ ] **단계 2: 시험이 실패하는지 본다.**
- [ ] **단계 3: `renderLectionaryView`를 고친다.** 시각으로 연 화면에서 `minutes`가 저녁기도를 여는 시각 이상이면, `markTab` 앞에서 `preloadCalendar()`를 기다려 `resolveDate(date)`의 후보로 `eveningLiturgyId`를 구한다. 받지 못하면(던지면) 저녁 전례가 없는 것으로 두고 그대로 간다. 아래의 `Promise.all`이 실패 화면을 낸다. 기다린 뒤 `isStale()`이면 `PAGE_TITLE`을 돌려준다. 저녁 전례가 있으면:
  - `office`를 `null`(감사성찬례)로 두고, `openingFrom`은 `"eucharist"`다(밑줄이 움직이지 않는다, ADR-074 §5).
  - 감사성찬례 분기에서 `lectionaryModelOf(resolved, { ...parsed, obs: id })`로 모델을 만들고, 주소는 `withObs(own, id)`에 트랙을 적은 것이다(`own`은 지금처럼 `office`를 뺀 쿼리).
- [ ] **단계 4: e2e를 쓴다.** `test_evening_prayer.py`에:
  - `test_해_질_때부터_성탄_밤[1717, 1718]` 2026-12-24 서울, 17:17은 `/lectionary`이고 제목에 「성탄 1일 전」, 17:18은 주소의 `obs`가 `d1225-성탄-밤`이고 제목에 「성탄 밤」, 고른 탭이 감사성찬례.
  - `test_예식문_전체여도_성탄_밤` 같은 날 21:30, 예식문 전체에서도 성탄 밤.
  - `test_성탄_다음_날_새벽은_밤기도` 2026-12-25 0:30, 예식문 전체이면 `/lectionary?office=compline`.
  - `test_해_질_때부터_부활밤` 2027-03-27 서울 18:49에 `obs`가 `t-부활밤`.
  - `test_다른_날짜도_해_진_뒤면_저녁_전례` 위치 없이 2026-12-10 18:00에 `/lectionary/2026-12-24?office=auto`를 열면 `/lectionary/2026-12-24?obs=…`(성탄 밤).
  - `test_저녁_전례_주소를_다시_열면_같은_화면` 위 화면에서 아침기도 탭을 눌렀다가 뒤로 가기, 그리고 새로 고침해도 성탄 밤.
  - `test_교회력을_받지_못하면_실패_화면` 18:00에 `page.route`로 교회력 표 요청(`liturgical-engine.js`의 `CALENDAR_FILES`)을 끊고 열면 지금과 같은 실패 화면(다시 불러오기 단추)이 나온다.
- [ ] **단계 5: 관련 e2e를 돌린다.** `pytest tests/e2e/test_evening_prayer.py tests/e2e/test_lectionary_view.py`
- [ ] **단계 6: 커밋한다.** `feat: 해 질 때부터 성탄 밤과 부활밤을 먼저 연다`

### Task 5: 설정 줄 「해 질 때 저녁기도」

**파일:**
- 고치기: `js/app/settings-ui.js`(새 함수, 전례독서 섹션의 「요일별 송가」와 `appendParishRows` 사이)
- 고치기: `tests/e2e/test_evening_prayer.py`
- 확인: `docs/decisions/041-settings-structure-and-lectionary-preferences.md` §1의 전례독서 섹션 줄 목록(ADR을 쓸 때 이미 더했다)과 만든 줄이 같은지

**인터페이스:**
- 쓰는 것: Task 1의 `eveningStartOf`, `eveningCaption`, Task 2의 저장 함수
- 내는 것: `makeSunsetRows(): HTMLElement[]` 스위치 줄과 ⓘ 안내 줄. `makeAutoUpdateRows`처럼 이름 옆에 ⓘ 단추를 두고, 이름 아래에 줄 아래 글(`settings-toggle-caption`, 스위치의 `aria-describedby`)을 둔다. 스위치는 `data-setting="sunset"`이다.

- [ ] **단계 1: e2e를 쓴다.** `seoul_context`에 `context.grant_permissions(["geolocation"])`과 `context.set_geolocation({"latitude": 37.5665, "longitude": 126.978})`, 시계는 2026-12-10 12:00. 설정을 열어:
  - `test_켜면_오늘_해_지는_시각을_보인다` 스위치를 켜면 줄 아래 글이 「오늘 오후 5시 14분부터」, 저장한 값이 `{"lat":37.6,"lon":127,"zone":"Asia/Seoul"}`.
  - `test_허용하지_않으면_꺼진_채로_알린다` 권한을 주지 않은 컨텍스트에서 켜면 스위치가 꺼지고, 줄 아래 글이 「오후 5시부터」, 알림 영역에 「위치를 받지 못해 오후 5시부터 저녁기도를 엽니다」, 키가 없다.
  - `test_끄면_위치를_지운다` 켠 뒤 끄면 키가 없고 줄 아래 글이 「오후 5시부터」.
  - `test_위치를_받는_동안_끄면_저장하지_않는다` `add_init_script`로 `navigator.geolocation.getCurrentPosition`을 성공 함수를 1초 늦게 호출하는 함수로 바꾸고, 켜자마자(「위치를 확인하는 중…」을 본 뒤) 끈다. 2초 뒤 키가 없고 스위치가 꺼져 있다.
  - `test_시간대가_다르면_까닭을_보인다` 저장한 `zone`이 `"Asia/Tokyo"`이면 설정을 열 때 「오늘 오후 5시부터. 시간대가 바뀌었습니다」.
  - `test_위치를_방문_기록으로_보내지_않는다` 켠 뒤 전례독서를 열고, `window.dataLayer`를 JSON으로 만든 글에 `37.6`, `127`, `Asia/Seoul`, `17:14`가 없다.
- [ ] **단계 2: 시험이 실패하는지 본다.**
- [ ] **단계 3: `makeSunsetRows`를 쓴다.**
  - 켤 때: 줄 아래 글을 「위치를 확인하는 중…」으로 바꾸고 `getCurrentPosition(ok, fail, { enableHighAccuracy: false, timeout: 15000, maximumAge: 600000 })`을 호출한다. 켤 때마다 차례 번호를 올리고, 결과가 왔을 때 번호가 다르거나 스위치가 꺼졌으면 버린다.
  - 받으면: `saveSunsetPlace({ lat, lon, zone })`(`zone`은 `Intl.DateTimeFormat().resolvedOptions().timeZone`), 줄 아래 글은 `eveningCaption(eveningStartOf(…))`, 알림은 「해 질 때 저녁기도 켜기」.
  - 받지 못하면(거절, 시간 초과, `navigator.geolocation`이 없다): 스위치를 끄고 줄 아래 글을 「오후 5시부터」로, 알림은 「위치를 받지 못해 오후 5시부터 저녁기도를 엽니다」.
  - 끌 때: `saveSunsetPlace(null)`, 줄 아래 글 「오후 5시부터」, 알림 「해 질 때 저녁기도 끄기」.
  - 열어 둔 전례독서는 다시 그리지 않는다(ADR-066 §3, 시각은 열 때만 쓴다).
  - ⓘ 안내는 ADR-074 §3의 글 그대로다(`makeInfoRow`). ⓘ 단추의 이름은 「해 질 때 저녁기도 안내」다.
  - Enter 키도 스위치를 바꾼다(`makeAutoUpdateRows`와 같다).
- [ ] **단계 4: 시험이 통과하는지 본다.** `pytest tests/e2e/test_evening_prayer.py tests/e2e/test_settings.py`, `node --test tests/unit/screen-text.test.js`, `npm run typecheck`.
- [ ] **단계 5: 커밋한다.** `feat: 설정 해 질 때 저녁기도`

### Task 6: 개인정보처리방침

**파일:**
- 고치기: `privacy.html` 「1-2. 기기 내 저장」, 「1-3. Google Drive 동기화」, 최종 수정일

- [ ] **단계 1: 「1-2」에 위치를 더한다.** ADR-074 §6의 네 가지를 적는다. 운영자는 위치를 수집하지 않는다. 설정 「해 질 때 저녁기도」를 켜고 허용했을 때만 기기에서 받는다. 약 10km 단위로 줄여 기기에만 저장하고 해 지는 시각을 계산하는 데만 쓴다. 운영자 서버, Google Analytics, Google Drive로 보내지 않는다.
- [ ] **단계 2: 「1-3」의 동기화하는 설정 목록에 위치가 빠진다는 것을 적고, 최종 수정일을 고친 날로 바꾼다.**
- [ ] **단계 3: 검사한다.** `node --test tests/unit/*.test.js`(개인정보처리방침을 보는 문서 검사가 있으면 함께 돈다).
- [ ] **단계 4: 커밋한다.** `docs: 개인정보처리방침에 해 질 때 저녁기도의 위치`

### Task 7: 서버의 위치 기능 허용 (서버 저장소)

**파일:**
- 고치기(서버 저장소): `nginx/security-headers.example.conf`의 `Permissions-Policy`에서 `geolocation=()`를 `geolocation=(self)`로
- 고치기(앱 저장소): `docs/architecture.md` §9 보안 모델의 서버 보안 헤더 목록

- [ ] **단계 1: 서버 저장소에서 브랜치를 따고 설정 예시를 고친다.** 그 저장소의 원장과 커밋 규칙을 따른다.
- [ ] **단계 2: 서버 저장소에 PR을 연다.** 본문에 「앱을 내기 전에 운영 서버의 설정에 반영한다(ADR-074 §6)」를 적는다.
- [ ] **단계 3: 앱 저장소의 보안 헤더 목록을 고친다.** 커밋: `docs: 보안 헤더 목록에 위치 기능 허용`
- [ ] **단계 4: 사용자에게 운영 서버에 반영해 달라고 한다.** 서버 설정을 반영한 뒤 `curl -sI https://dev.anglican.kr/ | grep -i permissions-policy`로 `geolocation=(self)`를 확인한다.

### Task 8: 문서와 원장

**파일:**
- 고치기: `docs/topics/liturgical.md` 「지금 동작」(시각표, 계산식과 저장, 저녁 전례), 「결정」에 ADR-074
- 고치기: `docs/decisions/066-*.md`, `068-*.md`, `071-*.md`, `059-*.md`의 대체 표시가 맞는지 확인
- 고치기: `docs/index.md` 교회력 줄에 `design/evening-prayer-at-sunset-plan.md`(구현 계획)
- 만들기: 구현 PR의 원장 `docs/changes/<날짜>-evening-prayer-at-sunset-impl.md`(ADR PR의 원장은 머지되어 고치지 않는다)

- [ ] **단계 1: 주제 문서를 고친다.** 「지금 동작」에 계산식의 출처(NOAA 근사식), 줄인 위치의 정밀도, `bible-sunset-place`의 형식, 17시를 쓰는 세 경우를 적는다.
- [ ] **단계 2: 원장을 고친다.** 유닛과 e2e의 실제 결과를 적는다.
- [ ] **단계 3: 검사한다.** `node --test tests/unit/docs-*.test.js`, `python3 tools/prose/prose.py lint --changed origin/dev`
- [ ] **단계 4: 커밋하고 push한다.** `docs: 해 질 때 저녁기도의 주제 문서와 원장`
- [ ] **단계 5: 머지할 때.** 서버 설정이 운영에 반영됐는지 확인한 뒤 사용자에게 머지를 묻는다. 머지하면 ADR-074 상태를 「승인됨 — 구현 완료」로, `docs/architecture.md` 부록 A의 074 줄의 「구현 대기」를 고친다(CLAUDE.md 「ADR 워크플로우」 3).
