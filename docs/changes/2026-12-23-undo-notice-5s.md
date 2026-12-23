---
pr: 1036
date: 2026-12-23
branch: fix/undo-notice-5s-997
title: "fix: 리본의 되돌리기 알림을 5초로"
---

## 요약

리본으로 해제했을 때의 「북마크를 해제했습니다」와 「되돌리기」 알림을 8초에서 5초로 줄였다(`bookmark-ribbon.js`의 `UNDO_NOTICE_MS`, ADR-096 §3). 포커스나 포인터가 알림에 있는 동안 사라지지 않는 동작은 그대로다.

## 확정 · 근거

- 사용자가 dev.anglican.kr(3.0.0.13)을 실제 아이폰에서 보고 5초로 줄이기로 했다(2026-12-23). 알림의 문구는 아직 정하지 않아 그대로 두었다.
- ADR은 날짜와 출처를 본문에 적지 않는 틀(`docs/writing.md` 「ADR의 틀」)이라, ADR-096 §3의 까닭에는 「처음 둔 8초는 실제 아이폰에서 길었다」만 적고 결정한 날은 이 원장과 주제 문서에 적었다.
- 같은 3.0에서 새로 만든 기능을 다듬은 것이라 릴리스 노트에는 적지 않는다.

## 검증

- `node --test tests/unit/*.test.js` 통과(3343건), `npm run typecheck` 통과. 이 값을 적은 유닛은 없었다.
- e2e: `tests/e2e/test_bookmark_ribbon.py` 16건 통과(작업 폴더의 서버를 8098에 띄우고 포트를 바꾼 사본으로, Chromium headless). 알림이 4초에는 남아 있고 5초 뒤에 사라지는 시험을 더했다.

## 갱신한 문서

- ADR-096 요약 3과 §3, `docs/topics/bookmark.md`(지금 동작), `docs/architecture.md`(모듈 표와 부록 A), `DESIGN.md`(컴포넌트 표와 스낵바), `tests/README.md`(e2e 파일 표)
