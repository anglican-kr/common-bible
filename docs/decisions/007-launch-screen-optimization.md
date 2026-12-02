# ADR-007: 런치 스크린 최적화 전략

- 일시: 2026-04-18
- 상태: 승인됨

## 맥락

공동번역성서 PWA는 iOS 홈 화면 아이콘으로 자주 실행된다. 특히 성무일과처럼 잠깐 열어 보는 경우에는 "앱을 연 순간의 첫인상"이 전체 사용 경험을 좌우한다. 초기 구현(`a416e47`) 때는 단순한 스플래시 오버레이로 충분했으나, 쓰다 보니 다음 네 문제가 차례로 드러났다.

1. **홈 화면 아이콘을 누른 뒤 첫 배경색이 적용되기까지** 흰 화면이 번쩍인다(특히 다크 모드 사용자에게 눈에 띈다).
2. **CSS와 폰트를 받는 동안** 첫 렌더가 막힌다.
3. **`<body>` 파싱 시점**: 런치 스크린 마크업을 파싱하기 전에 헤더와 메인이 일부 그려지는 순간 흰 화면이 번쩍인다.
4. **앱을 처음 여는 경로**(캐시 없는 첫 방문, 서비스 워커가 아직 활성화되지 않은 상태)에서는 `books.json`을 받는 일이 앱 코드를 다 불러올 때까지 기다려 LCP가 늦어진다.

iOS 홈 화면에서 실행된 PWA에는 브라우저 UI가 없어서, 이 구간의 번쩍임이 네이티브 앱과의 품질 차이로 바로 느껴진다. 그래서 "정적 스플래시 이미지 + JS로 페이드아웃"이라는 전통적인 스플래시 방식만으로는 부족하고, **HTML 파싱부터 첫 유의미 페인트까지**의 모든 구간을 막아야 한다.

## 검토한 대안

### A안: iOS `apple-touch-startup-image`만 사용

- 장점: 구현이 단순하고, OS가 직접 스플래시 이미지를 보여 준다.
- 단점:
  - 안드로이드와 데스크톱 PWA에는 스플래시가 없다.
  - 화면 크기별로 22가지 PNG를 관리해야 한다.
  - OS 스플래시가 사라진 직후 웹뷰를 초기화하는 구간은 여전히 흰 화면이다.
  - 런치 스크린에서 앱 UI로 넘어가는 시점을 제어할 수 없다.

### B안: 단일 `#launch-screen` 오버레이와 JS 페이드아웃 (초기 구현)

- 장점: 전환 시점을 제어할 수 있고, 모든 플랫폼에서 동작한다.
- 단점:
  - 런치 스크린 마크업을 파싱할 때까지 흰 배경이 보인다.
  - 외부 CSS를 받는 동안 배경과 레이아웃이 적용되지 않는다.
  - 폰트를 받는 동안 FOUC가 생긴다.

### C안: 인라인 critical CSS와 여러 겹의 방어 (채택)

- 장점:
  - HTML 파싱 즉시 배경색이 적용된다(네트워크 요청 0건).
  - 런치 스크린 마크업을 파싱하기 전에는 `body::before` 안전 오버레이가 빈 구간을 막는다.
  - 외부 스타일시트, 폰트, 스크립트를 모두 비동기로 받아 첫 페인트 지연을 없앤다.
  - 앱 코드를 불러오는 것과 동시에 데이터를 받기 시작할 수 있다.
- 단점:
  - 방어 계층이 여럿(HTML 배경, `body::before`, `#launch-screen`, 앱 UI)이라 구조가 복잡하다.
  - 인라인 `<style>`을 고치면 CSP 해시를 다시 계산해야 한다.

### 폰트 `display=optional` (`3d5dfc3`, 2026-05-01에 되돌림)

- 폰트가 늦게 오면 그리지 않는 `display=optional`을 잠시 썼다.
- 채택 안 함(2026-05-01). 이유: 캐시에 폰트가 없을 때 다운로드가 100ms를 넘으면, 그 세션 동안 시스템 폰트로 고정됐다. 사용자가 앱을 종료하고 다시 실행해야 지정 폰트가 보였다. 런치 스크린이 이미 폰트를 받는 구간을 가리므로 `display=swap`으로도 FOUT이 보이지 않고, 캐시를 비운 직후에도 폰트가 오는 즉시 적용된다.

## 결정

**C안 채택**: "흰 화면이 1픽셀도 번쩍이지 않는다"를 목표로, 아래 계층을 모두 도입한다.

### 1. HTML 배경 다크 기본값

```css
html { background: #1a1a2e; }
html.launch-done { background: var(--bg); }
```

라이트 모드 사용자도 **스플래시 단계 내내 다크 배경**을 본다. 런치 스크린 SVG가 밝은색이라 다크 배경이 어울리고, 전환 시점(`.launch-done`) 전의 번쩍임을 모두 없앤다(`48f8e23`).

### 2. `body::before` 안전 오버레이

```css
html:not(.launch-done) body::before {
  content: ""; position: fixed; inset: 0; z-index: 9998;
  background: #1a1a2e;
}
```

HTML 파싱이 `<body>` 태그까지 진행됐지만 `<div id="launch-screen">` 마크업은 아직 읽지 않은 아주 짧은 구간이 있다. 이때 헤더와 메인이 일부 그려지며 흰 화면이 번쩍이는데, 이 오버레이가 그것을 덮는다. `launch-done` 클래스가 붙으면 저절로 사라진다(`48f8e23`).

### 3. 런치 스크린을 `body`의 첫 자식으로 배치

```html
<body>
  <div id="launch-screen" aria-hidden="true">...</div>
  <header>...</header>
  <main>...</main>
</body>
```

헤더와 메인보다 먼저 파싱되어 `body::before`가 기다리는 시간을 줄인다. SVG 로고는 인라인으로 넣어 추가 네트워크 요청 없이 바로 보인다.

### 4. Critical CSS 인라인

별도 파일이던 `css/pre-paint.css`를 `index.html`의 `<style>` 블록으로 합쳤다(`1988b90`). 서비스 워커 캐시 여부나 네트워크 상태와 상관없이, HTML 파싱 즉시 배경과 레이아웃이 적용된다.

포함 범위:
- 디자인 토큰 변수(`:root`, `[data-theme="dark"]`)
- `html`과 `body`의 배경, 색상, 폰트 스택
- `#app-header`, `#app` 기본 레이아웃
- `body::before` 안전 오버레이
- `#launch-screen` 기본 스타일

### 5. 렌더를 막는 리소스를 비동기로

- Google Fonts 스타일시트: `preload as="style"`과 일반 `stylesheet` 링크로 `@font-face` 규칙을 첫 페인트 전에 확보한다(`d61f879`). 두 링크의 `crossorigin`은 같아야 한다. 다르면 미리 받은 것을 쓰지 못하고 두 번 받는다. 스타일시트는 서비스 워커가 저장하지 않고 브라우저의 HTTP 캐시가 답하며, 오프라인에서는 실패해 시스템 글꼴로 그린다(ADR-001 「Google Fonts」). `display=swap`을 써서 폰트를 다 받는 즉시 본문에 적용한다. 런치 스크린 오버레이가 다운로드 구간을 가려 FOUT은 보이지 않는다(2026-05-01에 `display=optional`을 되돌렸다. 「검토한 대안」 참고).
- 폰트가 도착하기를 기다려 런치 스크린을 닫는다(2026-05-01). 페이드아웃 시간(2.4s)은 보통 네트워크에서는 폰트 다운로드를 충분히 덮는다. 그러나 캐시가 비어 있는 상태로 느린 LTE나 3G에서 폰트가 페이드아웃이 끝난 뒤에 오면, 본문이 다 보인 상태에서 폰트가 바뀌어 FOUT(레이아웃 시프트 포함)이 보일 수 있다. 그래서 `dismissLaunchScreen()`을 `Promise.race([document.fonts.ready, timeout(1500ms)])`의 결과가 나온 뒤에 호출한다(`js/app/settings-ui.js`).
  - 캐시에 있으면 `document.fonts.ready`가 바로 끝나 지연이 없다.
  - 캐시에 폰트가 없으면 폰트가 올 때까지 런치 스크린이 본문을 가린 채 기다리다가 페이드아웃을 시작한다.
  - 1.5s 타임아웃은 아주 느린 네트워크에서 끝없이 기다리지 않게 하는 안전망이다. 이 경우에는 폰트 교체가 본문에 보이지만, 기존 동작과 같은 정도의 회귀로 그친다.
- `app.js`, `gtag-init.js`: `defer` 속성을 단다.
- `js/pre-fetch.js`: `<head>`에서 동기로 불러오는 짧은 스크립트다. `books.json` 받기를 앱 코드를 불러오는 것과 동시에 시작한다(`7d1b204`). 바로 앞의 `<link rel="preload" as="fetch">`가 이 스크립트를 받는 동안 먼저 받기 시작하고, 스크립트의 `fetch()`가 그것을 쓴다. 둘은 같은 요청이어야 한다(2026-12-02). 링크에는 `crossorigin`이 없고 `fetch()`는 no-cors와 자격 증명 `include`다. WebKit은 no-cors 요청끼리만, Chromium은 요청 방식과 자격 증명이 모두 같을 때 미리 받은 것을 쓴다. 전에는 링크가 `crossorigin`이라 WebKit이 두 번 받았다(known-issues §13.5). iOS 홈 화면 앱에서는 런치 스크린의 십자가를 올릴 거리도 여기서 잰다(§8).

### 6. 런치 스크린을 일찍 닫고 부드럽게 전환하기

`dismissLaunchScreen()`을 호출하는 시점을 **라우트마다 렌더하기 직전**으로 옮긴다(`36efc6c`, `7d1b204`). 장 목록이나 책 목록 같은 가벼운 뷰는 렌더한 뒤가 아니라 렌더하기 직전에 호출해 첫 페인트를 앞당긴다.

전환 애니메이션:
- `requestAnimationFrame`으로 페이드아웃 클래스를 붙이는 일을 렌더 프레임과 분리한다(`7d1b204`).
- `.launch-done` 배경 교체는 50ms 늦춰, 애니메이션이 반영된 뒤에 한다.
- 0.8s에서 2s `cubic-bezier`로 늦춰 갑작스러운 전환을 없앤다.
- `prefers-reduced-motion`이면 애니메이션을 끈다.

### 7. SVG 경량화

인라인 로고 SVG는 `svgo --multipass --precision=2`로 좌표 정밀도를 두 자리로 줄였다(`07eeda6`). `index.html`이 37KB에서 15KB가 됐다. 30vmin 표시 크기에서는 픽셀보다 작은 차이라 눈에 보이는 회귀가 없다.

### 8. iOS 네이티브 스플래시 병행

iOS 홈 화면 앱은 페이지를 그리기 전에, 기기 화면 크기에 맞는 시작 이미지(`apple-touch-startup-image`)를 화면 전체에 보인다. 이 이미지와 `manifest.webmanifest`의 `background_color: #1a1a2e`로 OS 수준 스플래시도 같은 색조로 맞췄다(`2f0e7d3`). C안과 충돌하지 않고, **OS 스플래시, 웹뷰 초기화 구간, `#launch-screen`, 앱 UI** 모든 구간이 끊김 없이 다크 색조로 이어진다.

- **화면 크기 22종**(2026-11-20). iOS는 화면 크기가 정확히 맞는 이미지만 보인다. 2026-11-20에 아이폰 세 크기(16 Pro, 17, 17 Pro의 402×874, Air의 420×912, 16 Pro Max, 17 Pro Max의 440×956)와 아이패드 여섯 크기(744×1133, 810×1080, 820×1180, 834×1112, 834×1210, 1032×1376)를 더했다. 크기는 Apple Human Interface Guidelines 「Layout」의 기기 화면 크기 표를 따른다. 이 표는 2026-09-09에 빠져, 2026-06의 사본에서 읽었다. 기기 목록, 이미지, `<link>` 태그는 `scripts/generate_splash.py`가 만든다.
- **`apple-mobile-web-app-capable` 메타 태그를 둔다**(2026-11-20). 매니페스트가 있어도 이 태그가 없으면 iOS가 시작 이미지를 보이지 않는다(firt.dev 2026-10-13. Apple 문서로는 확인하지 못했다). `index.html`에 처음부터 이 태그가 없어, 아이폰에서 앱을 열면 흰 화면이 한동안 보였다. 태그를 넣은 뒤로는 흰 화면이 보이지 않았다(아이폰 실기기, 2026-11-20).
- **이미지의 십자가는 `#launch-screen`의 십자가와 같다**(2026-11-20). 생성기가 `index.html`의 `#launch-screen` SVG와 `css/style.css`의 `#launch-screen svg` 크기(지금은 화면 짧은 변의 30%)를 읽어, 페이지와 같은 크기로 화면 한가운데에 그린다. 전에는 옛 로고를 짧은 변의 25%로 그려, 시작 이미지에서 `#launch-screen`으로 넘어갈 때 십자가가 커졌다.
- **그림을 다시 만들면 주소를 바꾼다.** 서버가 시작 이미지를 하루 동안 캐시하게 해, 주소가 같으면 휴대폰이 옛 그림을 보인다. 그래서 생성기의 `SPLASH_VERSION`을 올려 `<link>` 주소의 `?v=` 값을 바꾼다. 그림은 같고 파일만 바뀐 때(저장 형식, 압축)는 올리지 않는다(2026-12-02). 보이는 것이 같아 휴대폰이 바로 새 파일을 받을 까닭이 없고, 하루가 지나 다시 받을 때 새 파일이 간다.
- **팔레트 PNG로 저장한다**(2026-12-02). 시작 이미지는 바탕색, 십자가 색과 그 가장자리의 중간색으로 256색 이하라, 팔레트 PNG로 저장해도 픽셀이 하나도 바뀌지 않는다. 생성기는 색을 세어 256색 이하면 팔레트로 저장하고, 저장할 그림을 다시 풀어 원래 그림과 비교해 다르면 원래 형식(RGB, RGBA)으로 저장한다. 22장이 990KB에서 492KB로, 아이폰 한 장이 38KB 안팎에서 19KB 안팎으로 줄었다. 압축은 Pillow의 `optimize`와 `compress_level=9`뿐이고, pngquant나 optipng 같은 도구는 쓰지 않는다.
- **십자가의 높이를 맞춘다**(2026-11-20). 시작 이미지는 상태 표시줄까지 화면 전체를 덮는데, 홈 화면 앱의 페이지는 보통 상태 표시줄 아래에서 시작한다. 그래서 `#launch-screen`의 한가운데가 상태 표시줄 높이의 절반만큼 아래에 있었고, 넘어갈 때 십자가가 내려갔다. `js/pre-fetch.js`의 `launchShift`가 첫 페인트 전에 화면 높이에서 페이지 높이를 뺀 값의 절반을 재어 `--launch-shift` 변수에 적고, `css/style.css`가 십자가를 그만큼 올린다. 홈 화면 앱의 세로 화면이고 창의 너비가 화면 너비와 같을 때만 올린다. 아이패드에서 다른 앱과 화면을 나눠 쓰는 창(Split View, Stage Manager)에는 시작 이미지가 없기 때문이다. iOS가 페이지를 상태 표시줄 밑까지 그리면 차이가 0이라 움직이지 않는다. 페이지가 화면 아래 끝까지 그린다고 가정한 계산이다.
- **넘어가는 순간의 짧은 깜빡임은 그대로 둔다**(사용자 결정 2026-11-20). iOS가 시작 이미지를 치우고 페이지를 보이는 순간 화면 전체가 아주 짧게 깜빡인다. 페이지의 첫 화면은 이미 시작 이미지와 같은 색과 같은 십자가라, 앱 쪽에서 더 막을 곳이 없다.

## 타임라인 요약

```
T=0    홈 화면 아이콘 탭
       ├─ OS 스플래시 (iOS: apple-touch-startup-image, Android: manifest)
T≈100  HTML 파싱 시작
       ├─ pre-fetch.js: books.json 받기 시작, 홈 화면 앱이면 십자가를 올릴 거리(--launch-shift) 기록
       ├─ <html> 태그: 인라인 CSS의 html { background: #1a1a2e } 적용
       ├─ <body> 파싱 도중: body::before 다크 오버레이 활성
T≈150  launch-screen 마크업 도달, SVG 즉시 표시
T≈200  Google Fonts 비동기 로드 시작 (폰트 swap)
       app.js 파싱 (defer)
T≈400  DOMContentLoaded → route() 실행
       뷰 렌더 직전 dismissLaunchScreen() 호출
       ├─ rAF: .fade-out 클래스 → 2s 페이드아웃 시작
       ├─ +50ms: .launch-done → body::before·html 배경 전환
T≈500  첫 유의미 페인트 (책 목록 / 장 목록 등)
T≈2500 launch-screen DOM 제거 (animationend)
```

## 트레이드오프와 주의 사항

1. **방어 계층이 겹친다**: HTML 배경, `body::before`, `#launch-screen`의 세 겹과 iOS 시작 이미지가 같은 다크 배경을 그린다. 한 레이어를 고칠 때 나머지와 색이 어긋나지 않게 `#1a1a2e` 상수를 함께 맞춰야 한다(시작 이미지는 `scripts/generate_splash.py`의 `DARK_BG`). `#launch-screen`의 SVG나 크기(`30vmin`)를 바꾸면 생성기를 다시 실행하고 `SPLASH_VERSION`을 올린다(§8). 생성기는 둘을 `index.html`과 `css/style.css`에서 읽는다. 디자인 토큰으로 만들지는 따로 검토한다.
2. **인라인 CSS를 고치면 CSP 해시를 꼭 갱신한다**: `index.html`의 `<style>` 블록을 고치면 `style-src` sha256 해시를 다시 계산해야 한다(`4a57a15`). 외부 `css/style.css`를 고칠 때는 해시를 갱신하지 않아도 된다.
3. **`requestAnimationFrame + setTimeout(50ms)` 조합**: 애니메이션 반영과 배경 전환의 시점이 어긋나면 다시 깜박일 수 있다. 50ms는 실측으로 찾은 안정점이다.
4. **pre-fetch.js는 동기 스크립트다**: `<head>` 안의 동기 스크립트지만, `fetch` 호출 하나와 십자가를 올릴 거리의 계산뿐이라 파싱을 막는 영향은 무시할 만하다. 십자가의 높이는 첫 페인트 전에 정해야 하므로 `defer`로 옮기지 않는다. 다른 일은 더 넣지 않는다.
5. **`launch-done` 클래스가 붙지 않을 위험**: 라우트 렌더가 실패하면 런치 스크린이 계속 남을 수 있다. 그래서 `route()`의 `catch`와 안전 폴백에서 `dismissLaunchScreen()`을 거듭 호출한다(멱등).

## 관련 커밋

| 커밋 | 변경 |
|------|------|
| `a416e47` | 런치 스크린 초기 구현 |
| `6ddba2f` | pre-paint.css 도입, theme-color media 분리 (1.0.14) |
| `2f0e7d3` | iOS 스플래시 13개 기기, 매니페스트 배경 다크화 |
| `1988b90` | pre-paint.css를 인라인 critical CSS로 통합 (1.0.16) |
| `36efc6c` | books.json 프리로드, 조기 해제, 지연 초기화 (1.0.17) |
| `3b8b6a2` | 폰트와 스크립트 비차단화, 페이드아웃 5s에서 0.8s로 |
| `07eeda6` | 인라인 SVG svgo 양자화 (37KB에서 15KB로) |
| `48f8e23` | 런치 스크린 마크업을 `body` 첫 자식으로 배치, `body::before` 방어 |
| `7d1b204` | pre-fetch.js, rAF에서 분리한 닫기, 페이드 2s로 완화 (1.0.21) |

## 다시 검토할 조건

- iOS 저사양 기기(아이폰 SE 2세대 수준)에서 LCP가 2s를 넘으면 `books.json` 응답의 직렬화 형식(예: MessagePack)을 검토한다.
- critical CSS가 15KB를 넘으면 디자인 토큰만 남기고 레이아웃 규칙을 밖으로 뺀다.
- `prefers-reduced-motion` 말고도 접근성 의견이 들어오면 페이드 시간과 이징을 다시 맞춘다.

## 참고

- `index.html`: 인라인 critical CSS, 런치 스크린 마크업, pre-fetch.js
- `js/app/settings-ui.js`의 `dismissLaunchScreen` 함수: 런치 스크린을 닫는 코드
- `css/style.css`의 `#launch-screen`: 페이드아웃 애니메이션과 십자가의 높이(`--launch-shift`)
- `js/pre-fetch.js`: books.json 조기 받기와 십자가를 올릴 거리(`launchShift`)
- `scripts/generate_splash.py`: iOS 시작 이미지와 `<link>` 태그 만들기
- `sw.js`의 `SHELL_FILES`: critical 리소스 프리캐시 목록
