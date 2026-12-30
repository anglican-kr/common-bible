---
date: 2026-12-30
pr: 1348
branch: chore/app-description
title: "chore: 앱 이름과 소개 문구를 비아 메디아에 맞게 변경"
---

## 요약

링크 미리보기, 검색 결과, 구조화 데이터, 앱 설치 정보의 소개 문구를 「비아 메디아. 대한성공회 교우들을 위한 앱. 공동번역성서와 성무일과를 제공합니다.」로 통일했다. 앱의 이름으로 남아 있던 「공동번역성서」도 Via Media(한글로 적는 곳은 비아 메디아)로 바꿨다. 3.x는 성서만 읽는 앱이 아니다. 이름은 ADR-090 §9를 따른다.

## 확정 · 근거

- **소개 문구는 사용자가 정했다**(2026-12-30). `index.html`의 `og:description`을 직접 고치고, 관련된 곳을 여기에 맞추라고 했다. 이어서 단순한 공동번역성서 앱이 아니니 나머지 문구도 바꾸라고 했다.
- **화면을 옮길 때의 기본 설명도 바꿨다**(`js/app/routing.js`의 `updatePageMeta()`). 그대로 두면 앱이 열린 뒤 설명 태그가 옛 문구로 돌아간다.
- **구조화 데이터의 유형을 `WebApplication`에서 `WebSite`로 바꿨다**(사용자 결정 2026-12-30). Google은 검색 결과에 나오는 사이트의 이름을 첫 화면의 `WebSite`에서 읽는다([Site names](https://developers.google.com/search/docs/appearance/site-names)). `WebApplication`의 검색 결과 표시에는 평점이나 리뷰가 있어야 하는데 앱에는 둘 다 없다([Software app](https://developers.google.com/search/docs/appearance/structured-data/software-app)). 앱에만 쓰는 속성(분류, 운영 체제, 가격)은 뺐다.
- **앱의 이름과 번역의 이름을 나눴다.** 복사한 본문의 출처, 잠금 화면의 장 이름 아래 줄, 저작권 줄, 장과 절의 링크 미리보기 설명은 번역의 이름이라 「공동번역성서」 그대로다(ADR-090 §9, ADR-100 §8, ADR-115 §3).
- **전례시편과 송가의 설명은 「대한성공회 기도서」다**(구현하며 정함). 두 책은 기도서의 번역인데 화면의 설명 태그가 「공동번역성서」라고 했다. 서버가 넣는 링크 미리보기의 설명(ADR-115 §3)과 같아졌다.
- **진단 정보의 첫 줄과 파일 이름도 바꿨다**(ADR-077 §4). help@anglican.kr에서 이 둘로 메일을 나누는 규칙을 두었으면 새 이름을 더해야 한다. 3.0.4까지와 2.4.x는 옛 이름으로 보낸다.
- **바꾸지 않은 것.** 개인정보처리방침이 Google Drive의 「앱 관리」에서 찾으라고 하는 이름은 Google에 등록한 이름이라, 그 등록을 바꾼 뒤에 고친다. 애널리틱스의 스트림 이름도 등록된 이름이다. 날짜를 적은 측정 기록, 대체된 ADR(052, 063)의 옛 버전 줄, 머지된 원장과 `docs/archive/`는 그때의 기록이라 그대로 둔다.
- **저장소에서 앱을 「공동번역성서」로 서술한 문장도 바꿨다**(사용자 지시 2026-12-30). `LICENSE`의 저작권자 이름도 「비아 메디아(Via Media) 프로젝트」다. 「공동번역성서 읽기」처럼 번역을 가리키는 말은 그대로다.

## 검증

- `node --test tests/unit/*.test.js` 3,841건과 `npm run typecheck`: 통과.
- `test_settings.py`의 진단 정보 관련 10건: 통과. 다른 e2e는 로컬에서 돌리지 않았다.
- 헤드리스 Chromium으로 열세 화면의 제목과 설명 태그, 개인정보처리방침과 라이선스 페이지의 제목, JavaScript를 끈 안내를 확인했다.

## 갱신한 문서

- `docs/decisions/077-debug-switch-and-diagnostics.md` §4: 진단 정보의 첫 줄과 파일 이름.
- `docs/decisions/090-home-tab-and-navigation.md` §9: 앱의 이름을 쓰는 곳.
- `docs/decisions/070-build-numbers.md` §2, §4: 버전 줄의 이름과 예.
- `docs/decisions/007`, `008`, `009`, `024`, `docs/topics/search.md`, `docs/topics/platform.md`, `docs/pending-decisions.md`: 앱의 이름과 문서 제목.
- `docs/topics/cache-release.md`, `docs/topics/design-system.md`: 버전 줄과 진단 정보의 이름.
- `README.md`, `CLAUDE.md`, `DESIGN.md`, `docs/architecture.md`: 앱의 이름과 소개.
