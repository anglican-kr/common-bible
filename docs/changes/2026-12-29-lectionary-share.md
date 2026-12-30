---
pr: 1337
date: 2026-12-29
branch: feat/lectionary-share
title: "feat: 전례독서 화면에 공유 단추 (#1336)"
---

## 요약

전례독서 화면의 전례색 줄 오른쪽 끝에 공유 단추를 두었다. 누르면 휴대폰과 PC 모두 기기의 공유 창이 열리고, 보고 있는 날과 탭의 링크를 보낸다. 공유 창이 없는 브라우저에서는 링크를 복사한다. 결정은 ADR-116이다.

## 확정 · 근거

- **자리와 아이콘은 사용자가 견본을 보고 정했다**(2026-12-29). 스위치 위와 전례색 줄 끝을 실제 화면에 넣어 비교했고, 아이콘은 Phosphor 후보 여덟 가지에서 `share`를 골랐다.
- **PC도 공유 창을 연다**(사용자 결정 2026-12-29). 처음에는 PC에 보낼 곳을 고르는 메뉴를 두기로 했다가 휴대폰과 같게 바꿨다.
- **북마크 목록의 공유 단추도 `share` 아이콘으로 바꿨다.** 사용자가 고른 것은 전례독서의 아이콘이지만, 그대로 두면 한 앱에 공유 아이콘이 둘이 된다.
- **소속교회와 세례명은 링크에 남지 않는다.** 방문 기록에서 빼는 값(ADR-041 §8)과 같은 목록을 쓴다.
- **링크는 「예식문」 스위치를 따른다**(사용자 확인 2026-12-29). 끄고 켤 때마다 바뀌고, 받은 사람도 같은 형식으로 연다. 주일도 같다.
- ADR-115의 상태를 「구현 완료」로 바꿨다. 3.0.3과 데이터, nginx 설정을 2026-12-29에 운영에 적용했다.

## 검증

- `node --test tests/unit/*.test.js`: 3,837건 통과. `npm run typecheck`: 통과.
- 새 e2e `test_lectionary_share.py` 17건과 `test_bookmark_select_delete.py`, `test_office_midday.py`, `test_office_compline.py` 60건: 통과.
- `test_lectionary_view.py` 118건과 `test_office_readings.py`: 통과. 글자 크기 16, 24에서도 단추의 자리를 본다.
- 폭 320px, 390px, 1280px과 다크 테마의 화면을 눈으로 확인했다.
- **실제 아이폰과 PC의 공유 창은 아직 확인하지 않았다.** 헤드리스 브라우저에는 공유 창이 없어 시험에서는 가짜로 두었다. dev에 배포한 뒤 확인한다. dev에서 공유해도 링크는 운영의 주소다.

## 갱신한 문서

- `docs/decisions/116-lectionary-share.md`: 새 ADR. `docs/architecture.md`의 인덱스와 모듈 표에 더했다.
- `docs/topics/liturgical.md`: 「제목 영역」과 「결정」에 공유 단추를 더했다.
- `DESIGN.md`, `docs/topics/design-system.md`: 컴포넌트와 아이콘 표.
- `docs/decisions/115-link-preview.md`, `docs/topics/routing.md`: 링크 미리보기의 상태.

## 리뷰 반영

1회차(`/code-review high`)

- **반영.** 가장 작은 글자에서 공유 단추와 스위치의 누르는 자리가 2.3px 겹치던 것(important), 글자를 키우면 ⓘ와 공유 아이콘이 본문의 오른쪽 끝을 넘던 것(ⓘ는 전부터), 성무일과 탭의 주소에 직접 적은 `obs`가 링크에 남던 것, 주석과 문서 여섯 곳.
- 넘긴 것은 없다.
