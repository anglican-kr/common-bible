---
date: 2026-12-27
branch: feat/reading-journey-name
title: "feat: 「독서 통계」의 이름을 「독서 여정」으로 (anglican-kr/common-bible#938)"
pr: 1282
---

## 요약

프로필 메뉴와 화면 제목의 「독서 통계」를 「독서 여정」으로 바꿨다(ADR-102 §1).

- 페이지 제목과 설명, 스크린 리더가 읽는 화면의 이름, dev의 시험 단추 안내도 같다.
- 절의 수를 담은 파일을 받지 못했을 때의 글은 「독서 여정을 불러오지 못했습니다.」다.

## 확정 · 근거

- **이름은 사용자 결정이다**(2026-12-27). 「독서 통계」가 딱딱하다고 해 「독서 여정」과 「독서 맵」을 비교했다. 화면의 첫 문장 「성서 읽기는 하느님 앞에 우리를 드러내는 여정입니다.」는 그대로 둔다.
- 받지 못한 것은 읽은 기록이 아니라 절의 수를 담은 파일(`bible-units.json`)이다. 읽은 기록을 잃은 것으로 읽히지 않게 화면의 이름으로 적었다.
- 주소 `/stats`, 코드의 이름, 저장하는 값은 바꾸지 않았다. 머지된 원장과 보관한 설계의 옛 이름도 그대로 둔다.

## 검증

- 유닛 3,803건, 타입 검사 통과.
- e2e: `test_reading_stats.py`, `test_profile_menu.py`, `test_dev_seed.py` 79건 통과. 글만 바뀌어 다른 화면의 e2e는 돌리지 않았다.

## 갱신한 문서

- `docs/decisions/102-reading-grid-picture.md` §1과 「검토한 대안」, `092-profile-menu-and-settings-list.md`, `099-chapter-steps-picker-book-list.md`
- `DESIGN.md`, `docs/architecture.md`, `docs/index.md`, `docs/topics/`의 `bookmark.md`, `routing.md`, `cache-release.md`, `design-system.md`
- `docs/design/`의 `reading-grid.md`, `redesign-screens.md`, `office-days-week-line.md`, `seasonal-visual-system.md`, `church-finder.md`
