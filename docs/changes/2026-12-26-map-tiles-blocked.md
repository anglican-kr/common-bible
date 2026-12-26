---
date: 2026-12-26
branch: fix/960-map-tiles-blocked
pr: 1259
title: "fix: 지도 배경이 막히면 지도 아래에 안내"
---

## 요약

가까운 성당 찾기의 지도에서 브라우저의 추적 방지가 네이버의 그림 호스트를 막으면, 성당의 점만 보이고 지도 조각과 로고, 저작권 표시가 없다. 이때 지도를 만든 뒤 6초 안에 배경이 오지 않으면 지도 바로 아래에 안내 한 줄을 보이고, 뒤늦게 오면 거둔다(이슈 #960, ADR-111 §4, 설계 `docs/design/church-finder.md` §4.5, §4.6).

## 확정 · 근거

- **사용자가 겪은 일(2026-12-26).** Windows의 Edge에서 dev 3.0.0.123의 성당 찾기를 열면 점만 보였다(InPrivate 창도 같음). 콘솔은 추적 방지가 `nrbe.pstatic.net`의 스타일 메타데이터(스크립트)와 `ssl.pstatic.net`의 그림을 막았다고 적었다.
- **원인(PM 확인).** Disconnect의 추적 목록에 `pstatic.net`이 네이버의 광고로 올라 있고 `naver.com`은 없다. Edge의 「엄격」 추적 방지가 그 목록의 요청을 막는다. 코드의 문제가 아니고(같은 트리를 막지 않은 Chromium에서 열면 지도 조각과 로고가 모두 그려진다), CSP의 호스트도 맞다. 우리 쪽에서 차단을 풀 방법은 없다. 지도 조각을 운영자 서버로 중계하지 않는다.
- **고른 신호(Claude 판단).** 네이버 스크립트(3.10.6)를 읽으니, 로더가 스타일 메타데이터를 받은 뒤에야 `Map.initMap`이 돌아 `isReady`를 참으로 두고 `init_stylemap`과 `init`을 보낸다. 메타데이터를 받지 못하면 로더는 저장소의 예전 메타데이터로 갈음하는데, 지도 문서는 sandbox 프레임이라 저장소를 쓸 수 없어 초기화가 일어나지 않는다. 그래서 지도를 만든 뒤 `isReady`를 먼저 보고(로더가 먼저 받았으면 만들 때 이미 초기화된다), 아니면 `init`이나 `tilesloaded`(지도 조각을 다 받았을 때 지도에 전해지는 이벤트)를 기다린다. `init`은 막힌 경우를 가장 빨리 가리고, `tilesloaded`는 메타데이터만 오고 조각이 막힌 경우에도 배경이 그려졌다는 뜻이다.
- **메시지.** `church-map:background`(`ready`)를 프로토콜에 더했다. 6초 안에 오지 않으면 `ready: false`를, 그 뒤에 오면 `ready: true`를 한 번 보낸다. 6초는 PM의 기본값이다.
- **안내의 자리와 글.** 지도 상자 밖, 지도 자리의 바로 아래 한 줄이다. 지도 위의 둥근 「위치 찾기」와 「이 지도에서 다시 찾기」를 가리지 않고, 휴대폰(찾기 화면의 맨 위)과 큰 화면(오른쪽 칸의 맨 위) 모두 와이어프레임의 배치를 흩뜨리지 않는다. 화면 읽기 프로그램에는 `aria-live="polite"`. 글은 PM의 기본값(사용자 확인 대기) 「지도 배경을 불러오지 못했습니다. 브라우저의 추적 방지 설정이 네이버 지도를 막고 있을 수 있습니다.」이고 상수 하나(`TEXT.backgroundBlocked`)다. 지도를 멈춘 안내(받지 못함, 쓸 수 없음, 오프라인)가 뜨면 이 줄은 거둔다.
- 찾기 화면(`churches.js`)은 고치지 않았다. 안내는 지도 모듈이 지도 자리 안에 그린다.

## 검증

- 실제 네이버 스크립트로 두 번: dev의 주소(`https://dev.anglican.kr/**`)를 Playwright(headless Chromium)의 `route`로 이 작업 폴더의 로컬 서버에 돌려(dev 서버로는 요청이 가지 않음, 등록된 주소라 인증은 통과), `nrbe.pstatic.net`과 `ssl.pstatic.net`을 막으면 점 90개만 그려지고 6초 뒤 안내가 떴다. 막지 않으면 지도 조각 15건을 받고 안내가 뜨지 않았다. Client ID는 출력에서 가렸다.
- 유닛: `church-map.test.js`(배경 메시지의 검증, 글), `church-map-protocol.test.js` 통과. `node --test tests/unit/*.test.js`, `npm run typecheck` 통과.
- e2e: `test_church_finder.py`와 `test_church_map.py`(가짜 지도에 `isReady`와 `init`, 막힌 배경의 흉내를 더했다. 막히면 안내가 뜨고 점은 그대로이며 뒤늦게 오면 사라짐, 인증 실패의 안내와 겹치지 않음).
- 그림: 휴대폰(320px, 390px)과 큰 화면의 안내를 시험 자료로 찍어 작업 폴더 `common-bible-newdesign/`에 두었다.

## 갱신한 문서

- `docs/design/church-finder.md`: §4.5 메시지의 표, §4.6 「배경이 막힐 때」
- `docs/decisions/111-church-finder.md`: §4 한 줄

## 리뷰 반영

- `/code-review high --fix --include-pre-existing` 1회차: important 하나를 고쳤다. 안내 줄이 `hidden`에서 보이게 바뀌는 같은 순간에 글을 넣어, 화면 읽기 프로그램이 알림 영역의 변화를 읽지 않을 수 있었다. 이제 요소는 늘 있고 글만 바꾸며, 비었을 때는 여백도 없어 자리를 차지하지 않는다.
- `/code-review` 2회차: important 없음. 회차를 마쳤다.
