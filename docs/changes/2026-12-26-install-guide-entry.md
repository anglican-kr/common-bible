---
date: 2026-12-26
pr: 1269
branch: feat/install-guide-entry
title: "feat: 옮겨 온 사용자에게 설치 안내, 프로필 메뉴의 「앱 설치」"
---

## 요약

- `bible.anglican.kr`의 새 주소 안내로 온 사용자에게는 첫 방문에도 설치 안내를 연다(ADR-008, anglican-kr/common-bible#1245).
- 설정 「시스템」의 「앱 설치」를 프로필 메뉴로 옮겨 「프로필 편집」 위에 둔다(ADR-092 §2).

## 확정 · 근거

- **첫 방문에도 연다**(사용자 확인 2026-12-26). dev.anglican.kr의 새 주소 안내에서 옮겨 보니 설치 안내가 뜨지 않았다. 설치 안내는 두 번째 방문부터 열리는데, 새 주소는 옮겨 오는 모두에게 첫 방문이다. 2.4.x의 안내가 `?from=bible`을 붙여 열고, 3.0이 그 표시를 읽은 뒤 주소에서 지운다. 설치했거나 「다시 보지 않기」를 고른 사람, 데스크톱에는 열지 않는다.
- **안내를 닫을 때까지 기억한다.** 첫 방문에는 서비스 워커가 설치를 마치면 앱이 화면을 다시 불러온다. 망이 느리면 안내가 열린 뒤에 다시 불러와, 주소에서 이미 지운 표시만으로는 안내가 사라지고 다시 열리지 않았다. 탭 세션에 기억해 다시 연다. 인앱브라우저에서는 표시를 지우지 않아 기기의 브라우저로 넘긴 뒤에도 안내가 열린다.
- **「앱 설치」의 자리**(사용자 지시 2026-12-26). 연결한 사람은 「편집」이 머리 줄에 있어, 머리 줄 바로 아래의 첫 줄이다. 화면으로 가는 링크가 아니라 창을 여는 단추지만 다른 줄과 같은 모양이다. 아이콘은 Phosphor의 `download-simple`이다.
- **남은 것.** 설치 안내의 그림은 아직 2.x의 화면과 `bible.anglican.kr`을 보인다. 3.0을 열기 전에 새 그림이 필요하다.

## 검증

- `node --test tests/unit/*.test.js`: 3,800건 통과. `npm run typecheck`: 통과.
- e2e(Chromium): `test_install_guide.py`와 `test_settings_popover.py` 55건, `test_profile_menu.py` 32건, `test_settings.py` 84건, `test_lectionary_view.py`의 관련 1건 통과.
- 연결 전과 후의 메뉴, 다크 테마, 옮겨 온 첫 화면을 화면 사진으로 확인했다.
- 실제 아이폰은 아직 보지 않았다.

## 갱신한 문서

- `docs/decisions/008-pwa-install-guide.md`, `docs/decisions/092-profile-menu-and-settings-list.md`: 여는 곳과 첫 방문의 예외
- `docs/decisions/041-settings-structure-and-lectionary-preferences.md`, `docs/decisions/045-offline-save.md`: 설정의 줄
- `docs/topics/install-a11y.md`, `docs/topics/design-system.md`: 지금 동작
- `docs/architecture.md`: 탭 세션의 저장값, ADR 색인
- `tests/README.md`: 시험 건수
