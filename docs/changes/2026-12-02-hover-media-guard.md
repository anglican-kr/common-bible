---
pr: 760
date: 2026-12-02
branch: fix/hover-media-guard
title: "fix: 호버 모양을 마우스를 쓰는 기기에만"
---

## 요약

터치 기기에서 누른 뒤에 호버 모양(바탕, 흐림, 글자색)이 남지 않게, `css/style.css`의 모든 `:hover` 규칙을 `@media (hover: hover)` 안에 두었다(known-issues §72). 호버로 누른 반응을 대신하던 단추 아홉은 누르는 동안 흐려지게 했다(`DESIGN.md` 「활성 피드백」). 마우스를 쓰는 기기의 화면은 그대로다.

## 확정 · 근거

- 사용자 지시(2026-12-02): 디자인 시스템과 CSS의 알려진 이슈를 차례로 처리한다. 구현과 적대적 리뷰는 서브에이전트(Opus)가 했다.
- 블록 밖의 호버 규칙 74개를 옮겼다. 호버만 적은 규칙은 그 자리에서 감쌌고, 호버와 다른 상태(`:focus-visible`, `[aria-current]` 등)를 함께 적은 규칙 30개쯤은 다른 상태를 그 자리에 두고 호버만 바로 뒤의 블록으로 나눴다. 그래서 마우스 기기에서는 규칙의 차례가 같다.
- 큰 화면 옆 판의 크기 조절 손잡이 셋(`:hover::after`)은 `@media (pointer: fine)` 안이라 그대로 두었다.
- 호버가 단추를 드러내는 곳은 북마크 줄의 수정과 삭제(`.bm-item-actions`) 하나다. 작은 화면이나 터치 입력에서는 이 단추를 감추고 밀기로 대신하므로(ADR-050 §3), 감싸도 터치에서 잃는 기능이 없다. 리뷰가 iPad 큰 화면(1024×768, 터치)에서 밀기로 닿는 것을 재현했다.
- 누른 반응. 호버를 막자 터치에서 누를 때 아무 반응이 없는 단추가 생겼다. 눌러도 화면이 그대로인 아홉(설정의 동작 단추, 북마크 도구 단추, 오디오 속도, 검색창의 지우기와 기록 단추, 책 고르기 깔때기, 제목 줄 북마크, 캐시 비우기, 진단 단추)은 누르는 동안 `opacity: 0.7`로 흐리게 했다(진단 단추는 평소 0.45라 0.75). 선택 상태가 바로 보이는 단추(`.toolbar-btn`)와, 누르면 팝오버나 대화상자가 닫히는 것(`.popover-item`, 대화상자 단추)은 더하지 않았다.
- `DESIGN.md` 「포인터 분기」는 이 규칙을 따르는 부품을 하나씩 적던 문장을 「모든 호버 규칙」으로 바꿨다.
- 받아들인 것: 트랙패드를 붙인 iPad는 주 포인터가 터치라(`hover: none`) 호버 모양을 보지 못한다. 이미 있던 15개 블록과 같은 조건이고, 기능은 잃지 않는다.

## 검증

- 마우스 기기에서 같은지: 정리 전후의 CSS에서 `@media (hover: hover)` 감싸기를 벗기고 규칙을 선택자 하나씩 펼쳐 비교했다. 규칙 1,512개가 같다(구현). 리뷰는 Chromium으로 따로 펼쳐 맥락, 선택자, 선언의 차이가 0이고, 차례가 바뀐 쌍 31개는 모두 같은 속성에 같은 값이라 충돌이 없음을 확인했다.
- 새 유닛 시험(`helpers.test.js`, 「hover: every :hover rule sits inside …」)은 옛 CSS에서 실패하고 지금 통과한다. 리뷰가 `@supports` 안, 선택자 목록, 두 겹 블록, `@container`에 호버를 넣어 시험이 잡는 것을 확인했다.
- `node --test tests/unit/*.test.js` 2,189개 통과, `npm run typecheck` 통과.
- e2e(작업 폴더 서버 8099): `test_bookmark_swipe.py`, `test_tabbar.py`, `test_bookmark_save_failure.py`, `test_office_readings.py`, `test_lectionary_view.py`, `test_search.py`에서 321개 통과, 1개 실패. 실패는 데이터 수 때문에 dev에서도 실패하는 `test_search.py::test_psalter_pages_stay_in_the_psalter`(391건 기대, 지금 394건)다.
- 누른 반응을 더한 뒤 `test_settings.py`, `test_audio_controls.py`, `test_a11y_axe.py`, `test_calendar_view.py`에서 245개 통과, 7개 실패. 실패한 7개는 모두 `test_calendar_view.py`이고, 정리 전 CSS(`origin/dev`)로 바꿔 돌려도 같은 7개가 실패했다(12월 날짜에 걸리는 시험, known-issues §84, §91).
- 작은 CSS 어긋남(#759)을 합친 뒤에도, 누른 반응 구역을 빼면 마우스 기기의 규칙이 dev와 같다(1,514개).

## 갱신한 문서

- `DESIGN.md`: 「포인터 분기」 문단.
- `docs/topics/design-system.md`: known-issues §72를 해소로, §22의 아티팩트 목록에 「포인터 분기」를 더했다.
- `docs/known-issues.md`: §72의 대장 줄을 해소로.
