---
date: 2026-12-28
branch: fix/bible-list-address
pr: 1312
title: "fix: 성서 목록의 주소 /bible"
---

## 요약

「성서」 메뉴가 여는 성서 목록의 주소를 `/old_testament`에서 `/bible`로 바꿨다. 큰 화면은 신약과 성시까지 한 화면에 보이는데(ADR-099 §5) 주소는 구약이었다. ADR-090 §2와 §3을 고쳤다.

## 확정 · 근거

- **대표 주소 `/bible`**(사용자 결정 2026-12-28). 큰 화면은 모든 구분을, 휴대폰은 첫 구분 탭을 보인다.
- 큰 화면에서 장을 읽다 「성서」를 누르면 책의 구분 주소 대신 `/bible`로 가고, 읽던 책에 포커스를 두는 동작은 그대로다. 휴대폰은 전처럼 그 책의 구분 탭으로 간다.
- `/bookmarks`가 바뀌는 주소와 없는 주소의 「성서 목록」 링크도 `/bible`이다.
- `/bible`의 문서 제목은 화면의 제목과 같은 「성서 & 성시」다(구현하며 정함). 그래서 방문 통계에서 「구약」으로 세던 성서 목록의 방문이 이 제목으로 옮겨 간다.
- 구분 주소(`/old_testament` 등)는 바꾸지 않았다. 휴대폰의 탭이 쓰고, 이미 공유된 링크도 열려야 한다. 큰 화면에서 열어도 `/bible`로 바꾸지 않는다(구현하며 정함).

## 검증

- `node --test tests/unit/*.test.js`와 `npm run typecheck` 통과. 새 유닛 셋은 고치기 전에 실패했다.
- e2e: `test_book_list.py`, `test_navigation.py`, `test_tabbar.py`, `test_top_bar.py`, `test_small_top_bar.py` 전체와 캘린더, 홈, 전례독서, 북마크 리본의 관련 시험 통과. `test_top_bar.py`의 한 시험은 큰 화면에서 `/new_testament`로 가는 전의 동작을 보고 있어 `/bible`로 고쳤다. e2e 전체는 돌리지 않았다(관련된 파일만 돌린다).
- 실제 기기에서는 확인하지 않았다.

## 갱신한 문서

- ADR-090 §2, §3과 「검토한 대안」, ADR-024 §1, ADR-096 §6, ADR-099 §5
- `docs/topics/routing.md`, `docs/topics/bookmark.md`, `docs/architecture.md`의 라우트 표
- `tests/README.md`
