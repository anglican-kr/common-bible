# 제3자 고지

이 저장소에 들어 있는 다른 사람의 저작물과 그 라이선스다. 앱에서는 프로필 메뉴 맨 아래의 「오픈소스 라이선스」(`js/licenses.html`)가 이 고지를 보인다. 저작물을 더하거나 판을 올리면 두 파일을 함께 고친다(이슈 #1205). 코드에 옮겨 넣은 저작물의 고지는 그 자리에 `/*! … */` 주석으로도 적는다. 배포 사본을 만드는 `scripts/strip_deploy.mjs`가 이 주석만 남긴다. 앱이 바깥에서 받아 쓰는 글꼴(ADR-101)은 저장소에 들어 있지 않아 여기 적지 않는다.

## Phosphor Icons

- 쓰는 곳: 앱의 아이콘(ADR-108). `js/app/helpers.js`의 `ICON_PATHS`와 `index.html`의 탭 아이콘, 버튼, `css/style.css`의 헤드폰 마스크에 경로를 옮겨 넣었다.
- 판: `@phosphor-icons/core` 2.1.1(<https://github.com/phosphor-icons/core>). 패키지를 의존성으로 두지 않고, 쓰는 아이콘의 경로만 그대로 옮겼다.
- 라이선스: MIT

```
MIT License

Copyright (c) 2023 Phosphor Icons

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
