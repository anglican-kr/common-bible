---
pr: 941
date: 2026-12-15
branch: fix/e2e-csp-and-marker
title: "fix: e2e의 CSP 예외 목록과 중복 마커 장을 지금에 맞추기"
---

## 요약

dev에서 실패하던 e2e 둘을 지금의 CSP와 데이터에 맞췄다. 앱 코드는 바꾸지 않았다. PR #936을 준비하며 전체 e2e를 돌리다 찾았다. 그 브랜치가 없는 dev에서도 같이 실패했다.

- `test_analytics_guard.py`의 `test_guard_covers_every_analytics_address_the_csp_allows`: CSP가 허용한 바깥 주소 가운데 애널리틱스가 아닌 것의 목록(`NOT_ANALYTICS`)에 `api.github.com`을 더했다. 업데이트 알림의 릴리스 노트가 GitHub에서 노트를 받으려고 CSP에 더한 주소다(PR #906, 2026-12-11). 이 시험은 목록에 없는 CSP 주소를 모두 애널리틱스로 보고, 막는 목록이 덮는지 확인한다.
- `test_liturgical_render.py`의 `test_중복_마커_장의_발췌_id가_전체_장_렌더와_일치한다`: 같은 절 번호가 두 번 있는 장으로 욥 32장 대신 집회 29장을 쓴다. 데이터 저장소 PR #116(2026-12-09)이 욥 32:9의 절 번호를 고쳐 중복이 없어졌다.
- `test_copy.py`의 `test_verse_select_duplicated_marker_cites_the_number`: 실패하지는 않았지만 중복이 없어진 토비 11장을 열어 아무것도 확인하지 못한 채 통과하고 있었다(PR 뒤 코드 리뷰가 찾았다). 집회 29장으로 옮기고, 두 15절을 각각 골라도 출처가 「29:15」인지 본다.

## 확정 · 근거

- **서수로 구별하는 중복 절은 지금 데이터에서 집회 29:15 하나다**(2026-12-15, `data/bible/*.json`의 모든 장을 `verseInstanceKeys`와 같은 규칙으로 계산해 확인). 토비 11:15는 데이터 저장소 PR #59(2026-11-06)에서 하나가 되었다. 그래서 known-issues §11.2(`topics/bible-text.md`)의 「둘이다」를 「하나다」로 고쳤다.
- **`js/app/verse-spec.js`의 주석(2026-07-27 기준 다섯 장)은 고치지 않았다.** 주석만 바꿔도 앱 빌드가 바뀌어 dev 배포가 일어난다. 다음에 그 파일을 고칠 때 맞춘다.
- 집회 29:15도 고쳐지면 이 시험은 맞는 장을 다시 찾거나 지운다(시험의 설명에 적었다). 같은 일의 다른 시험(`test_발췌_렌더는_전체_장_기준_인스턴스_키를_따른다`)은 만든 자료로 확인하므로 데이터와 상관없다.

## 검증

- e2e `test_analytics_guard.py::test_guard_covers_every_analytics_address_the_csp_allows`, `test_liturgical_render.py`의 중복 마커 시험 둘, `test_copy.py`의 중복 표시 시험: 4건 통과(작업 폴더, 포트 8094).
- 유닛 `verse-spec.test.js`, `views.test.js`(주석의 사례만 고쳤다)와 문서 검사 167건 통과.

## 갱신한 문서

- `docs/topics/bible-text.md`: known-issues §11.2의 남은 곳을 집회 29:15 하나로 고쳤다.
- `docs/topics/bookmark.md`: 번호만 적는 출처의 예를 토비 11:15에서 집회 29:15로 바꾸고, 2026-10-21 리뷰 기록에는 토비 11:15가 그 뒤 하나가 되었다고 덧붙였다.
