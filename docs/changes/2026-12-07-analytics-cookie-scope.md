---
pr: 864
date: 2026-12-07
branch: fix/analytics-cookie-scope
title: "fix: 애널리틱스 쿠키를 이 호스트와 HTTPS로 한정"
---

## 요약

구글 태그(gtag.js)가 만드는 방문자 쿠키(`_ga`, `_ga_2Q4SRGVNQN`)를 브라우저가 `bible.anglican.kr`에만, HTTPS로만 보내게 한다. 지금은 기본값대로 상위 도메인 `.anglican.kr`의 쿠키라 그 아래 다른 사이트로 가는 요청에도 보내고, `Secure`가 없어 `http://` 요청에도 암호화 없이 보낸다. `js/gtag-init.js`의 `config`에 `cookie_domain: "none"`과 `cookie_flags: "SameSite=Lax;Secure"`를 더했다. ADR-015 「보조 결정: 쿠키 미사용」과 `docs/architecture.md` 부록 A의 ADR-015 요약에 태그의 쿠키를 적었다.

같은 날 서버 저장소 common-bible-server#32가 HSTS와 토큰 중계의 `Set-Cookie` 숨김을 더한다. 그래서 2026-05-08 감사의 L10을 해소로 적었다.

## 확정 · 근거

- 사용자가 이 변경과 서버의 `proxy_hide_header Set-Cookie`를 함께 처리하라고 했다(2026-12-07). 쿠키 값(`none`, `SameSite=Lax;Secure`)은 구현하며 정함. 처음에는 `Strict`로 했는데, PR 리뷰에서 아이폰 Safari(WebKit)가 다른 사이트의 링크로 열린 화면에서 `Strict` 쿠키를 스크립트에 주지 않을 수 있다는 지적이 나왔다. 그러면 검색 결과로 들어온 재방문자를 태그가 새 방문자로 센다. WSL에서는 WebKit을 돌릴 수 없어 확인하지 못했고, `Lax`도 이 호스트에만, HTTPS로만이라는 목적을 지키므로 `Lax`로 바꿨다. `Lax`는 다른 사이트의 이미지나 `fetch` 같은 하위 요청에는 쿠키를 보내지 않는다.
- 쿠키 자리가 바뀌어 기존 방문자가 한 번은 새 방문자로 잡힐 수 있다. `.anglican.kr`의 옛 쿠키는 만료될 때까지 남는다. 앱이 지우지 않는다. 같은 도메인의 다른 사이트가 같은 쿠키를 쓸 수 있고, ADR-015가 앱의 `document.cookie` 사용을 막는다.
- ADR-015 맨 위 「상태」 줄은 고치지 않았다. 같은 날 열린 PR #863이 그 줄을 고친다.
- `privacy.html`의 쿠키 설명(「Google Analytics는 쿠키 및 유사 식별자를 사용해…」, 「이 앱 자체는 쿠키를 별도로 생성하지 않습니다」)은 그대로 맞아 고치지 않았다.

## 검증

- 유닛: `node --test tests/unit/*.test.js` 2651건 통과, `npm run typecheck` 통과. 고치기 전에 `gtag-init.test.js`의 새 시험과 바꾼 시험이 실패하는 것을 확인했다.
- 실제 브라우저: 운영 사이트를 Chromium으로 열고 `js/gtag-init.js`만 작업 폴더의 파일로 바꿔 내준 뒤 쿠키를 읽었다. 수집 주소(`*.google-analytics.com`, `*.google.com`, `*.g.doubleclick.net`, `www.google.co.kr`)는 이름을 풀지 못하게 하고(e2e `conftest.py`와 같은 규칙, 막히는 것을 따로 확인), 서비스 워커를 막아 방문이 기록되지 않게 했다.
  - 지금: `_ga`, `_ga_2Q4SRGVNQN` 모두 `domain=.anglican.kr secure=False sameSite=Lax`
  - 고친 뒤: 둘 다 `domain=bible.anglican.kr secure=True sameSite=Lax`
  - 고친 뒤 다른 사이트(`example.com`)에서 넘어와도 `document.cookie`에 `_ga`가 있고 방문자 ID가 처음과 같았다. (Chromium. `Strict`일 때도 같았다.)
- e2e는 돌리지 않았다. e2e는 구글 태그를 막거나 흉내 낸 태그로 바꾸고, 흉내 낸 태그(`test_navigation.py`의 `FAKE_GTAG`)는 `config`에서 `send_page_view`만 읽는다. 이 값은 그대로다.

## 갱신한 문서

- `docs/decisions/015-storage-strategy.md`: 결정 표의 Cookies 줄과 「보조 결정: 쿠키 미사용」에 구글 태그의 쿠키와 그 설정
- `docs/architecture.md`: 부록 A의 ADR-015 요약 「(쿠키 없음)」을 앱 기준으로
- `docs/archive/audit/2026-05-08-second-comprehensive.md`: L10 해소(common-bible-server#32)

## 리뷰 반영

- 1회차(code-review medium): `SameSite=Strict`를 `Lax`로 바꿨다(「확정 · 근거」). ADR 인덱스(`docs/architecture.md` 부록 A)의 「(쿠키 없음)」이 남아 있다는 지적을 반영했다. ADR-015의 절 제목 「보조 결정: 쿠키 미사용」과 근거 4 「쿠키를 쓰지 않아 단순하다」는 앱이 쓰는 쿠키를 말하므로 그대로 두었다.
