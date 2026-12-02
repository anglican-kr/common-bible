---
date: 2026-12-02
branch: feat/deploy-strip-comments
pr: 771
title: "chore: 배포 사본의 JS와 CSS에서 주석과 공백 빼기"
---

## 요약

배포하는 JS와 CSS에서 주석과 공백을 뺀다(ADR-001 「단순성의 범위」와 새 절 「배포 사본의 주석과 공백」). 저장소의 파일은 그대로이고, 서버 저장소의 `build-deploy.sh`가 zip에 넣는 사본만 바꾼다. 이름 바꾸기, 번들, 문법 변환은 하지 않는다.

- `scripts/strip_deploy.mjs`: JS는 terser(줄이기와 이름 바꾸기를 끔)로 다시 쓰고, CSS는 직접 만든 토큰 처리로 주석과 공백만 뺀다. 결과를 acorn과 V8로 읽어 원본과 같은 프로그램인지 확인하지 못하면 파일 이름과 까닭을 적고 멈춘다.
- 도구 버전을 `package.json`에 고정했다(terser 5.51.4, acorn 8.19.0). dev 빌드와 운영의 비교 빌드가 같은 파일을 만들어야 운영이 바뀌기 때문이다(ADR-052 §4).
- CI: `test.yml`은 유닛 테스트 전에 `npm ci`를 한다. `deploy-dev.yml`과 `deploy-prod.yml`은 앱 checkout에서 `npm ci`를 한 뒤 `deploy.sh`를 실행한다.
- 서버 저장소(비공개)의 `build-deploy.sh`가 이 스크립트를 실행하는 커밋을 따로 만든다. 앱 checkout에 스크립트가 없으면(이 변경 전의 커밋) 그대로 빌드하므로, 두 저장소 가운데 어느 쪽을 먼저 머지해도 배포가 깨지지 않는다.

## 확정 · 근거

- **배포 사본의 주석과 공백을 뺀다**(사용자 결정 2026-12-02). 저장소의 소스는 그대로 두고, 이름 바꾸기와 번들과 문법 변환은 하지 않으며, 결과를 파싱으로 확인하고, 주석을 뺀 트리로 e2e를 돌리고, dev에 먼저 올린다. 앞선 측정(gzip 6)에서 시작할 때 읽는 JS가 418KB, CSS가 65KB였고 주석이 원본 JS의 절반쯤이었다.
- **esbuild를 쓰지 않았다.** 공백만 줄이는 설정(`minifyWhitespace`, 문법과 이름 줄이기 끔)에서도 안쪽 범위가 가리는 지역 이름을 바꿨다(`e`가 `e2`로, `sheet`가 `sheet2`로, `readingDate`가 `readingDate2`로). `undefined`를 `void 0`으로, 작은따옴표 문자열을 템플릿으로 바꾼 곳도 있었다(esbuild 0.28.2, 이 트리의 JS를 acorn 구문 트리로 비교). 이름을 바꾸지 않는다는 결정과 어긋난다. ADR-001 「검토한 대안」에 남겼다.
- **terser도 표기는 바꾼다.** 속성 이름 `"12.17"`을 `12.17`로, `{btn: btn}`을 `{btn}`으로, 템플릿 안의 ` `을 그 글자로 쓴다. 뜻은 같아서 구문 트리 비교가 이 셋을 같은 것으로 본다. 대신 태그 있는 템플릿의 원문, `{__proto__}`와 `{__proto__: __proto__}`의 차이는 비교한다(태그 함수는 원문을 읽고, 앞의 것은 자기 속성을, 뒤의 것은 프로토타입을 정한다). 처음 돌렸을 때 `liturgical-engine.js`의 `"12.17"`에서 비교가 멈춰, 이 정규화를 더했다.
- **`sw-version.js`는 그대로 둔다.** `build-deploy.sh`가 `APP_VERSION` 줄을 정규식으로 바꿔 쓰고, `deploy.sh`의 배포 뒤 검증이 같은 방식으로 읽는다. 552바이트다.
- **`index.html`과 `privacy.html`은 손대지 않는다.** 인라인 스크립트와 스타일의 CSP 해시가 내용에 묶여 있다.
- **검색 워커는 일반 스크립트다.** `new Worker("/js/search-worker.js")`로 만들고 `import`가 없다. 처리하기 전의 계획에는 모듈 워커로 적혀 있었다. acorn이 일반 스크립트로 읽히는지로 가르므로 어느 쪽이든 결과는 같다.

## 구현하며 정함(위임)

- **JS 도구는 terser 5.51.4로 골랐다.** 다른 선택지: esbuild(위 이유로 뺐다), acorn 토큰으로 직접 공백을 지우는 스크립트(세미콜론 자동 삽입과 `a - -b` 같은 자리를 직접 판정해야 한다), 주석만 빼고 줄바꿈은 두기(결정이 공백도 빼라고 했다). 5.51.2(8월, 더 묵은 판)를 먼저 넣었으나 `npm audit`이 입력 소스맵의 원문 유출 권고(GHSA-6jpm-p5cq-9q44)를 알려 5.51.4(11-20)로 올렸다. 그 권고는 입력 소스맵을 쓰지 않는 이 스크립트와 상관없지만, 알림을 남겨 두지 않으려고 했다. 5.51.3에는 `yield`와 `await`를 템플릿 태그로 쓸 때의 괄호 수정도 있다.
- **acorn을 직접 devDependency로 고정했다.** terser가 이미 의존하지만, 결과를 확인하는 파서는 terser의 파서와 달라야 하고 버전도 고정해야 한다.
- **CSS는 직접 만든 스크립트로 처리한다.** esbuild는 값의 표기를 바꿨고(`\201C`가 `“`로), 공백 말고는 바꾸지 않는 도구를 찾지 못했다. 공백은 `{` `}` `;` `,` 옆에서만 지운다. `:` 뒤(선택자의 `a :hover`와 구분할 수 없다), `>` `+` `~` 옆(`calc()`의 `+`와 `-`는 공백이 있어야 한다), `)` 뒤(`:is(.a) .b`)는 그대로 둔다. gzip으로는 몇 KB 차이다.
- **스크립트와 테스트를 앱 저장소에 두었다.** 처리 규칙과 고정 버전이 처리하는 코드와 같은 커밋에 있어야, 어느 커밋을 다시 빌드해도 같은 결과가 나온다(운영 배포 전의 비교). 서버 저장소에 두면 서버 저장소의 main이 바뀔 때 옛 앱 커밋의 빌드가 달라질 수 있다.
- **유닛 테스트를 `tests/unit/`에 두었다.** 필수 검사 「Unit tests」에서 돌아야, 처리하지 못하는 코드가 들어오면 배포 날이 아니라 PR에서 멈춘다. 그래서 CI가 유닛 테스트 전에 `npm ci`를 한다. ADR-013의 「유닛 테스트에 의존성 없음」은 앱 코드의 테스트로 좁혀 적었다(ADR-013 「채택 이유」의 0 의존성 줄). 이 트리 전체를 처리하는 시험이 7초쯤 걸린다.
- **소스맵은 만들지 않았다.** 이름이 그대로라 배포 사본도 읽을 수 있고, 기기의 오류를 모으는 장치가 없다. ADR-001 「검토한 대안」에 재검토 조건과 함께 남겼다.
- **`js/types.d.ts`(89KB)와 `js/package.json`은 이번에 건드리지 않았다.** 배포 목록이 `js/`를 통째로 넣어 함께 배포되지만 브라우저는 읽지 않고 서비스 워커도 받지 않는다. 배포 목록에서 뺄지는 따로 정한다.

## 검증

- 유닛 `node --test tests/unit/strip_deploy.test.js` 14건 통과. 변이 검사: 구문 트리 비교를 끄면 「구문 트리가 다르면 멈춘다」가, 16진 이스케이프 뒤의 공백 처리를 빼면 이스케이프 시험이, CSS 공백을 아무 데서나 지우게 하면 CSS 시험과 이 트리 전체 시험이 실패했다. 되돌린 뒤 모두 통과.
- 이 트리(`7a835455`)의 배포 목록을 스크립트로 처리: JS 44개와 CSS 1개 모두 검사 통과. 결과 JS 44개를 `node --check`로 다시 읽었다(모듈 38개는 `--input-type=module`, 일반 스크립트 6개는 `commonjs`). 모두 통과.
- CSS를 Chromium 148의 `CSSStyleSheet.replaceSync`로 원본과 결과를 각각 읽어 규칙 1,166개와 선언 13,867줄을 비교했다. 13,776줄이 같고, 91줄은 `var()`, `env()`, 사용자 정의 속성처럼 브라우저가 적힌 글 그대로 두는 값에서 쉼표 옆 공백과 줄바꿈만 달랐다. 그 밖의 차이는 없었다.
- 크기(2026-12-02, `7a835455`). 시작할 때 읽는 JS는 `index.html`의 태그와 그 정적 `import`, 나중에 읽는 JS는 동적 `import()`로 부르는 교회력 넷이다. 단위 KB(1,000바이트), gzip 수준 6, brotli 수준 11.

  | 묶음(파일 수) | 원본 → 배포 | gzip | brotli |
  | --- | --- | --- | --- |
  | 시작할 때 읽는 JS(38) | 1,229 → 486 | 418 → 154 | 352 → 135 |
  | 나중에 읽는 JS(4) | 594 → 208 | 186 → 63 | 154 → 56 |
  | 검색 워커(1) | 73 → 25 | 24 → 8 | 20 → 8 |
  | 서비스 워커 `sw.js`(1) | 22 → 8 | 8 → 3 | 7 → 2 |
  | CSS(1) | 275 → 172 | 65 → 26 | 51 → 21 |
  | 서비스 워커가 설치할 때 받는 JS와 CSS(45) | 2,172 → 892 | 693 → 252 | 577 → 220 |

- e2e 전체(1,194건)를 주석을 뺀 트리로 돌렸다. 배포 목록의 파일을 복사하고 처리한 JS와 CSS를 덮어쓴 폴더를 `serve.py`로 열었다(포트 8095, 46분). 1,181건 통과, 13건 실패.
  - 10건은 같은 시험을 처리하지 않은 작업 폴더로 돌려도 실패했다. 캘린더 화면 7건(`test_calendar_view.py`, known-issues §91의 12월 날짜 문제로 다른 작업이 고치는 중), `test_calendar_tab_loads_the_four_modules_once`, `test_psalter_pages_stay_in_the_psalter`, `test_bible_tab_returns_to_reading_then_to_the_book_list`다. 이 변경과 상관없다.
  - 3건은 시험이 내려받은 `lectionary.js`의 원문 한 줄을 찾아 바꿔 끼우는 시험이었다(`const HIDE_COMMON_READINGS = true;`, `async function renderLectionaryView(parsed) {`). 처리한 파일에서는 공백이 빠져 그 줄을 찾지 못했다. 찾는 글을 처리한 표기(`=true;`, `(parsed){`)로 바꾼 사본으로 같은 트리에서 다시 돌리니 3건 모두 통과했다. e2e는 늘 저장소의 트리로 돌리므로 시험은 고치지 않았다.
- 전체 유닛 `npm test` 2,205건 통과, 타입 검사 오류 없음, 문서 검사(`docs-*.test.js`) 통과.
- 서버 저장소의 `build-deploy.sh`를 이 작업 폴더로 실행했다(배포는 하지 않음). zip의 83개 파일 가운데 JS와 CSS 45개가 처리한 사본과 같고, 36개는 원본과 같고, `version.json`과 `sw-version.js`는 빌드 식별자가 들어간 사본이었다. 두 번 빌드한 zip의 파일별 해시(`lib/tree_digest.py`)가 같았다. `node_modules`에서 terser를 치우거나 `package.json`의 acorn 버전을 바꾸면 한 줄 오류를 내고 `deploy.zip`을 남기지 않았다.
- 하지 않은 것: 실제 배포, `prerelease.sh`, 서버에 접속하는 명령. dev에 처음 올린 뒤 실기기 확인은 주제 문서의 「남은 일」에 두었다.

## 갱신한 문서

- `docs/decisions/001-spa-architecture.md` — 「단순성의 범위」의 빌드 단계 줄, 새 절 「배포 사본의 주석과 공백」, 「검토한 대안」 넷(빌드 단계 0, esbuild, 직접 만든 토큰 스크립트, 소스맵)
- `docs/decisions/019-esm-module-system.md` — 「빌드 단계 0」을 번들러 없음과 배포 사본의 처리로 고쳐 씀
- `docs/decisions/012-typescript-incremental-adoption.md` — 「원본 `.js`를 그대로 받는다」를 배포 사본의 처리에 맞춤
- `docs/decisions/013-client-js-unit-tests.md` — devDependency 목록과 `strip_deploy.test.js`의 예외
- `docs/topics/cache-release.md` — 지금 동작 「배포 사본의 주석과 공백」, 결정 목록, 남은 일(첫 dev 배포의 확인)
- `docs/architecture.md` — §1 빌드 단계, §7 유닛 테스트의 의존성, §8 `build-deploy.sh`, 부록 A의 001과 019
- `docs/workflow.md` — 손으로 배포할 때의 `npm ci`, CI 세 워크플로의 `npm ci`
- `README.md` — `package.json` 줄과 `scripts/strip_deploy.mjs`
- `tests/README.md` — `strip_deploy.test.js` 줄과 의존성 문장
