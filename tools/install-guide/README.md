# 설치 안내 그림 만들기

iPhone Safari용 설치 안내(`js/app/install.js`의 `ios-safari` 분기)의 그림 `assets/install-guide/ios26-step-{1..5}.webp`를 만든다. 실제 화면 캡처가 아니라 그린 그림이다(ADR-008 §5). 이 폴더는 서버의 배포 목록 밖이다.

| 파일 | 하는 일 |
| --- | --- |
| `capture_bg.py` | 로컬에서 연 앱의 홈 화면을 휴대폰 크기(402×728pt, 3배)로 찍어 바탕 `bg-home.png`를 만든다 |
| `mock.html` | 바탕 위에 iOS 26 Safari의 부품(주소 막대, 메뉴, 공유 시트, 「홈 화면에 추가」 화면)과 누를 곳의 강조를 그린다. `?step=1..5` |
| `render.py` | `mock.html`의 다섯 단계를 찍어 자르고, `--assets`면 WebP로 `assets/install-guide/`에 쓴다 |
| `in_modal.py` | 설치 안내 창을 열어 다섯 단계를 밝은 테마와 어두운 테마로 찍는다. 누를 곳이 슬라이더에 들어오는지 본다 |

## 준비

- pyenv의 Python(3.14 이상)에 Playwright(Chromium)와 Pillow.
- 저장소 밖의 작업 폴더(예: `~/install-guide-work`)에 Pretendard(OFL)의 `Pretendard-{Regular,Medium,SemiBold,Bold}.woff2`를 받아 `fonts/`에 둔다. iPhone의 시스템 글꼴 대신 쓰는 글꼴이고, 저장소에는 넣지 않는다. 받는 곳: `https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/packages/pretendard/dist/web/static/woff2/`.

## 순서

작업 폴더에서 다른 세션과 겹치지 않는 포트로 앱을 연다(`serve.py`는 실행한 폴더를 연다).

```bash
~/.pyenv/versions/3.14.6/bin/python scripts/serve.py 8931
```

```bash
W=~/install-guide-work
pyenv exec python tools/install-guide/capture_bg.py http://localhost:8931 $W $W/fonts
pyenv exec python tools/install-guide/render.py $W $W/render --assets
pyenv exec python tools/install-guide/in_modal.py http://localhost:8931 $W/fonts $W/in-modal.png
```

- 구글 애널리틱스 요청은 `tests/e2e/conftest.py`처럼 로컬에서 응답하고, 서비스 워커는 막는다(글꼴 요청을 가로채지 않게).
- 바탕에는 그날의 날짜와 전례일이 보인다. 계정을 연결하지 않은 상태로 찍는다. 사람의 이름, 사진, 실제 기기의 캡처를 그림에 넣지 않는다.

## 그림을 바꿀 때

- Safari의 흐름이 바뀌면 `mock.html`을 고친다. 아이콘은 직접 그린 SVG만 쓴다(Apple의 아이콘 파일을 쓰지 않는다).
- 단계의 수나 누를 곳의 자리가 바뀌면 `render.py`의 `CROP_TOP`, `install.js`의 `steps`(그림, `alt`, 글, `objectPosition`)를 함께 고치고 `in_modal.py`로 확인한다.
- 파일 이름을 바꾼다(예: `ios27-step-N.webp`). 서비스 워커가 같은 이름의 옛 그림을 먼저 보이기 때문이다(ADR-008 §6). `tests/unit/install.test.js`와 `tests/e2e/test_install_guide.py`가 그림의 이름과 수를 본다.
