# ADR-023: 설정 패널 상위 4개 옵션의 OS별 네이티브 토글 스위치

- 일시: 2026-05-29
- 상태: 승인됨 — 구현 완료(2026-12-24 스위치 모양을 iOS 26으로 바꿈, #1070)
- 관련 ADR: ADR-005(설정 UI에 세그먼트 컨트롤을 들인 맥락), ADR-018(`js/app/settings-ui.js` 위치), ADR-022(인용·주석 표시 토글), ADR-029(모바일 설정 탭 화면), ADR-041(설정 화면 구조)

## 맥락

설정 패널 상위 4개 옵션(시작 화면, 외경 배치, 인용·주석 표시, 오디오북)은 양쪽 상태를 모두 보여 주는 **2분할 세그먼트 컨트롤**(`.btn-group` + `.toolbar-btn[aria-pressed]`)로 그리고 있었다(예: `읽던 곳 | 첫 페이지`).

이 네 항목은 모두 **켜고 끄는 설정**이다. 세그먼트 컨트롤은 선택지가 셋 이상일 때(테마 `라이트 | 시스템 | 다크`, 글자 크기 `A- | A | A+`) 알맞다. 둘 중 하나를 고르는 설정에는 토글 스위치가 모바일 OS 관행에 더 맞고, 상태를 한눈에 읽기도 쉽다. 패널을 주로 쓰는 환경이 iOS/Android PWA이므로, OS마다 그 OS의 네이티브 모양(iOS UISwitch / Android Material 3 Switch)으로 그린다.

선택지가 셋 이상인 아래쪽 항목(글자 크기, 테마, 색상. 「색상」은 2026-12-22에 없앴다, ADR-088 §5)과 동작 행(앱 설치, 백업&동기화, 업데이트, 캐시)은 **바꾸지 않는다**.

남은 세 항목은 지금 설정의 「성서」 섹션에 있다(ADR-041 §1). 이 ADR의 옛 이름 「시작 화면」은 나중의 「읽던 페이지에서 시작」이고, ADR-041 §2의 설정 「시작 화면」과는 다른 항목이다. 두 설정 모두 3.0에서 없앴다. 저장 값(`bible-startup`)은 지우지 않고 읽지도 않는다(ADR-090 §4, §8).

## 결정

### 1. 다시 쓰는 컴포넌트: `makeToggleRow`

`js/app/settings-ui.js`에 라벨, 캡션, 상태를 인자로 받는 팩토리 하나 `makeToggleRow({ labelText, checked, onToggle, getCaption? })`를 두고, 네 옵션이 이것을 호출한다. 돌려주는 구조는 다음과 같다.

```
<div class="settings-row settings-toggle-row">
  <label class="settings-toggle-label">       ← 행 전체가 탭 타깃
    <div class="settings-toggle-text">
      <span class="settings-label">…</span>
      <span class="settings-toggle-caption" id="…">…</span>  ← getCaption 있을 때만
    </div>
    <span class="switch">
      <input type="checkbox" role="switch" aria-label="…" aria-describedby="…">
      <span class="switch-track" aria-hidden="true"><span class="switch-thumb"></span></span>
    </span>
  </label>
</div>
```

- 토글은 상태를 **제자리에서** 고친다. 세그먼트 컨트롤처럼 `rebuild()`로 전체를 다시 그리지 않으므로 포커스가 스위치에 남는다. 외경 토글만 본문을 다시 그려야 해서 `route()`를 그대로 호출하지만, 팝오버는 다시 만들지 않는다.
- 모바일에서는 설정 탭 화면(ADR-029)도 같은 행을 그린다(`renderSettingsView`).

### 2. 라벨과 상태의 대응 (하위 호환)

기존 localStorage 키와 값을 **그대로 다시 쓰고**, 토글의 ON/OFF를 그 값에 대응시키기만 한다.

| 라벨(신규)        | 키                  | ON          | OFF        | 캡션                       |
| ----------------- | ------------------- | ----------- | ---------- | -------------------------- |
| 읽던 페이지에서 시작(3.0에서 없앴다) | `bible-startup`     | `resume`    | `home`     | 없음                       |
| 외경을 구약에 포함 | `bible-book-order`  | `vulgate`   | `canonical`| 없음                       |
| 인용·주석 표시    | `bible-cite-show`   | `1`(true)   | `0`(false) | 없음                       |
| 오디오북          | `bible-audio-show`  | `1`(true)   | `0`(false) | 없음                       |

기본값은 storage.js의 기존 로더가 그대로 정한다(시작은 `resume`, 외경은 `vulgate`, 인용과 오디오는 ON). 외경의 기본값은 3.0에서 `canonical`(별도 섹션에 표시)에서 `vulgate`(구약에 포함)로 바뀌었다. 저장한 값은 그대로 따른다(ADR-092 §6). 라벨 텍스트는 다듬었지만(외경 배치는 「외경을 구약에 포함」(2026-12-23 전에는 「외경」), 시작 화면은 「읽던 페이지에서 시작」, 인용 본문과 주석은 「인용·주석 표시」) 저장 값은 그대로다.

외경 줄에는 캡션이 없다. 라벨이 켠 상태의 뜻을 말한다(사용자 결정 2026-12-23, #1048).

### 3. OS 감지와 네이티브 스타일

`detectOS()`가 `navigator`로 OS를 셋으로 나누고, `<html>`에 `.os-ios` / `.os-android` / `.os-desktop` 클래스를 붙인다. CSS가 이 클래스로 모양을 나눈다.

- iOS: iPhone/iPad/iPod이거나, iPad인데 Mac으로 보이는 경우(`platform === "MacIntel" && maxTouchPoints > 1`)다.
- 데스크톱: 마우스처럼 정밀한 포인터가 있는 경우(`(pointer: fine)`)다. 터치 화면이 달린 노트북도 마우스가 있으므로 데스크톱으로 나눈다.
- Android: 그 밖의 경우다(Material 기본값).

install.js의 `detectPlatform()`과는 따로 둔다. 그쪽은 `standalone` 표시 모드일 때 `"installed"`를 돌려주지만, 토글 모양은 설치 여부와 상관없이 실제 OS를 따라야 하기 때문이다.

- **iOS와 데스크톱 (iOS 26의 스위치, #1070)**: 63×28 알약 트랙에 테두리가 없다. 썸은 가로로 긴 38×24 흰 알약이고 트랙 안쪽에서 2px 떨어져 있으며 그림자(`--shadow-1`)가 있다. 21px 이동한다. 누르는 동안 썸이 44px로 늘어난다(iOS와 같다). 데스크톱은 마우스를 올리면 트랙이 조금 짙어진다(다크는 밝아진다, `@media (hover: hover)`). 2026-12-23 사용자가 iOS 26의 설정 화면 사진과 함께 이 모양을 참고하게 했고, PC의 스위치는 선이 굵고 거칠다고 해 iOS와 같은 모양으로 묶었다.
- **켬과 끔의 표시**: 켠 트랙의 왼쪽에 「I」(1.5×10px 선), 끈 트랙의 오른쪽에 「O」(지름 9px, 1.5px 고리)를 그린다. iOS의 손쉬운 사용 설정 「켬/끔 레이블」의 모습이다. 웹에서는 그 설정을 읽을 수 없어 늘 보인다(사용자 결정 2026-12-24). 반대쪽 표시는 썸이 가린다. 글자가 아니라 선과 고리로 그려 글꼴 설정(#1058)을 따라 모양이 바뀌지 않는다. 트랙(`aria-hidden`)의 그림이라 보조 기술에는 보이지 않고, 상태는 `role="switch"`의 `aria-checked`가 알린다.
- **Android (Material 3 Expressive)**: 52×32 트랙에 1.5px 윤곽선, 두 상태 모두 22px 원형 썸, 살짝 튀는 스프링 같은 이동. ON이면 썸이 흰색이 된다. 켬과 끔의 표시는 넣지 않았다. Material의 끈 상태는 색만이 아니라 모양(윤곽선만 있는 트랙과 회색 썸)으로도 켠 상태와 다르다(#1070에서 정함).

### 4. 색상과 테마

ON 상태는 새 색을 만들지 않고 기존 `--accent`(색상 스킴 4종과 라이트/다크에서 만든 색)를 그대로 쓴다. OFF 상태의 색만 새 변수로 따로 둔다: `--switch-off-track`(iOS와 데스크톱), `--switch-android-off-track`(Android의 OFF 트랙), `--switch-m3-outline`과 `--switch-m3-off-thumb`(Material 윤곽선과 OFF 썸). 다크 모드에서 OFF 트랙이 `--bg-card`에 묻히지 않도록 패널보다 밝은 값을 쓴다.

표시의 색은 「I」가 `--on-solid`, 「O」가 `--text-secondary`다. 트랙과의 대비(WCAG 1.4.11)는 다음과 같다(2026-12-24 계산). 표시는 트랙 위에 있어 화면의 바탕(절기의 바탕, 종이 색)과는 맞닿지 않는다.

| | 라이트 | 다크 |
| --- | --- | --- |
| 「I」와 켠 트랙(`--accent`) | 10.6:1 | 8.0:1 |
| 「O」와 끈 트랙(`--switch-off-track`) | 4.9:1 | 3.3:1 |
| 흰 썸과 켠 트랙 | 11.3:1 | 2.0:1 |
| 흰 썸과 끈 트랙 | 1.5:1 | 7.3:1 |

썸과 트랙의 대비가 3:1에 못 미치는 두 경우(라이트의 끈 상태, 다크의 켠 상태)에도 그 상태의 표시(「O」, 「I」)가 3:1을 넘어, 켬과 끔은 색이 아니라 썸의 자리와 표시로 구별된다(WCAG 1.4.1, 1.4.11).

고대비 모드(`forced-colors: active`)에서는 시스템 색으로 그린다. 트랙은 `Canvas` 바탕에 `ButtonText` 1px 테두리, 썸은 `ButtonText`이고, 켜면 트랙이 `Highlight`, 썸과 「I」가 `HighlightText`다. 이 처리가 없으면 트랙과 썸이 바탕색으로 칠해져 스위치가 보이지 않는다.

### 5. 접근성

- `<input type="checkbox" role="switch">`: `checked`가 `aria-checked`로 저절로 이어진다.
- 명시적 `aria-label`(라벨 텍스트)로 접근 이름을 고정하고, 캡션은 `aria-describedby`로 잇는다(캡션이 이름에 섞이지 않게).
- `<label>`이 텍스트와 스위치를 함께 감싸 **행 전체가 탭 타깃**이다.
- 키보드: 포커스를 받을 수 있고, Space(네이티브)와 Enter(`keydown` 핸들러로 더함, `role="switch"`의 관행)로 바꾼다.
- 포커스 링은 `:focus-visible + .switch-track`으로 트랙에 그린다(2px `--accent`, 2px 띄움).
- 스위치는 28px(Android 32px) 높이지만 `<label>`이 줄 전체를 감싸 누르는 자리는 줄(52px, ADR-092 §5)이다. 전례독서 제목 줄의 「예식문」 스위치는 44px 높이의 `<label>` 안이다.
- `prefers-reduced-motion: reduce`에서는 트랜지션을 없앤다.

## 대안

- **외경 캡션을 라벨 아래에 둔다**: 채택 안 함(2026-11-06). 이유: 사용자 결정으로 라벨 오른쪽으로 옮겼다. 재검토: 없음.
- **라벨 「외경」과 상태에 따라 바뀌는 캡션 「구약에 포함」 / 「별도 섹션에 표시」**(2026-11-06부터 12-23까지. 캡션은 라벨 오른쪽 같은 줄): 채택 안 함 2026-12-23. 이유: 설정 줄의 글을 줄이는 결정으로 라벨이 켠 상태의 뜻을 말하게 했다(사용자 결정, #1048). 재검토: 라벨만으로 끈 상태의 뜻을 오해하는 사례가 나오면.
- **세그먼트 컨트롤 유지**: 켜고 끄는 설정에는 토글이 더 직관적이고 모바일 관행에 맞는다.
- **OS와 상관없는 토글 모양 하나**: 네이티브 모양이 사용자에게 더 익숙해 따로 익힐 것이 적다. CSS를 나누는 비용은 작다.
- **`<div role="switch">`(직접 만든 것)**: 네이티브 `<input type="checkbox">`가 Space 키 입력, `<label>` 연결, 폼 의미를 별도 작업 없이 주므로 채택 안 함.
- **iOS의 UISwitch(2026-12-23까지)**: 51×31 알약 트랙, 27px 흰 원형 썸, 20px 이동. 채택 안 함 2026-12-23(#1070). 이유: 사용자가 iOS 26의 스위치를 참고하게 했다. 재검토: 없음.
- **데스크톱의 윤곽선 트랙(2026-05-30부터 12-23까지)**: 52×32 트랙에 1px 윤곽선(`--switch-desktop-outline`)과 옅은 바탕(`--switch-desktop-off-track`), 두 상태 모두 20px 원형 썸, OFF 썸은 Material의 회색(`--switch-m3-off-thumb`). 채택 안 함 2026-12-23(#1070). 이유: 사용자가 선이 굵고 거칠다고 했다. 쓰지 않게 된 `--switch-desktop-outline`은 지웠고, Android만 쓰는 OFF 트랙 색은 `--switch-android-off-track`으로 이름을 바꿨다. 재검토: 없음.
- **켬과 끔의 표시를 넣지 않는다**: 채택 안 함 2026-12-24. 이유: 사용자 결정. 접근성 설정을 켜고 쓰는 사람에게 익숙한 표시이고, 끈 트랙과 흰 썸의 대비가 낮은 라이트에서도 끈 상태가 보인다. 재검토: 없음.
- **Android에도 Material 3의 썸 안 아이콘(켬 ✓, 끔 ✕)을 넣는다**: 채택 안 함 2026-12-24(#1070, 구현하며 정함). 이유: Material의 끈 상태는 모양으로도 켠 상태와 다르고, 아이콘 색을 두 테마에서 맞추려면 토큰이 더 든다. 재검토: Android 사용자가 상태를 구별하기 어렵다고 하면.
- **처음의 OS 둘 구분과 Material 3 썸 크기 변화 (2026-05-30까지)**: 처음에는 iOS와 그 밖(Material)의 둘로만 나눴다. Material은 52×32 윤곽선 트랙에 OFF 16px 작은 썸이 ON 24px 큰 흰 썸으로 커지며 트랙을 채웠다. OFF 트랙 색은 `--switch-m3-off-track`(Material)으로 따로 두었다. 채택 안 함(2026-05-30, #153). 이유: 설정 토글을 다시 다듬으면서, 마우스를 쓰는 환경에 맞는 데스크톱 모양을 따로 두고(`.os-desktop`), Android는 Material 3 Expressive(Android 16 QPR1, 2025-09)를 따라 썸 크기를 고정했다. OFF 트랙 회색은 `--switch-desktop-off-track` 하나로 모으고, 쓰지 않게 된 `--switch-m3-off-track`은 지웠다.

## 구현

- `js/app/settings-ui.js`: `detectOS()`, `makeToggleRow()`, 섹션 1의 네 행을 토글로 바꿨다.
- `css/style.css`: `--switch-*` 변수(라이트/다크)와 `.settings-toggle-*` / `.switch*` / `.os-ios` / `.os-android` 스타일을 넣었다. 2026-05-30에 `.os-desktop`을 더했다.
- `tests/e2e/test_settings.py`: 시작 화면과 외경 테스트를 `role="switch"`와 `is_checked()`로 확인하게 고쳤다(로컬 전용).

바닐라 JS/CSS이고 빌드 단계가 없다(ADR-019). 셸 자산(js/css)이 바뀌므로 다음 릴리스에서 `release.py`가 SHELL_CACHE를 자동으로 무효화한다(ADR-021).
