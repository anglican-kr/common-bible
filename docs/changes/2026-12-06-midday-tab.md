---
pr: 831
date: 2026-12-06
branch: claude/eloquent-cerf-vw6x6o
title: "feat: 전례독서 화면에 낮기도 탭"
---

## 요약

전례독서 화면에 낮기도 탭(`?office=midday`)을 더했다(ADR-071). 밤기도 탭(ADR-068)의 탭 줄, 보이는 때, 조립을 그대로 쓴다. 탭 줄은 「감사성찬례 | 아침기도 | 낮기도 | 저녁기도 | 밤기도」이고, 낮기도는 설정 「성무일과」가 「예식문 전체」일 때만 보인다. 그 설정이면 캘린더와 시작 화면에서 연 전례독서는 11시부터 13시 59분까지 낮기도다. 예식문은 기도서 158-162쪽 그대로이고, 본기도의 번호 단추 「1 2 3 오늘」의 「오늘」이 그날의 본기도를 싣는다.

엔진은 밤기도의 조립(`buildFixedRite`)을 예식마다의 고르는 자리 표(`RITE_FIXED_PICKS`)로 넓히고 `findCompline`을 `findFixedRite`로 바꿨다. 주소는 고정 예식의 고른 것을 `ritePicks`로 읽는다.

## 확정 · 근거

- 오늘의 본기도는 인쇄된 기도 셋 뒤의 넷째 선택지 「오늘」로 둔다(사용자 결정 2026-12-06). 인쇄된 안내 「필요하다면 오늘의 본기도를 한다」를 기도 하나를 고르는 자리에서 바로 고를 수 있게 했다. 늘 덧붙이는 안과 싣지 않는 안은 ADR-071 「검토한 대안」에 있다.
- 시각으로 고르는 낮기도는 11:00부터 13:59까지다(사용자 결정 2026-12-06). 기도서 158쪽의 「정오를 전후하여」를 앞뒤로 고루 덮는다.
- 「오늘」의 대체안은 아침기도와 같은 `collect`로 적되, 「오늘」을 골랐을 때만 읽는다. 낮기도 자신의 고르는 자리는 `prayer`다. 밤기도에서 `collect`는 본기도 첫 묶음이라 두 탭에서 뜻이 다르지만, 주소는 탭마다 따로 읽으므로 섞이지 않는다.
- 「오늘」을 고르면 「○ 주님을 찬미합시다.」 앞의 간격이 0이었다. 앞 요소가 단락(`.rite-line`)이 아니라 본기도 구역(`.lect-collects`)이라 빈 줄 규칙이 적용되지 않았다. 같은 1.5em을 두는 규칙을 더했다(e2e로 0px → 27px을 고정).
- 좁은 탭 줄 e2e(폭 320px, 글자 24px) 다섯 건이 다섯 탭에서 실패했다. 넷은 탭이 하나 늘어 달라진 자리 때문이다. 왼쪽 끝에서 저녁기도가 가려지고, 탭 줄이 옮기는 거리도 길어졌다. 고정된 화소 값 대신 탭 줄에서 잰 값으로 고쳤다. 밑줄의 움직임은 탭 줄 안의 좌표로 잰다. 화면의 좌표로 재면 탭 줄이 밑줄의 움직임을 거의 다 덮어 건너뛰었는지 가릴 수 없다. 나머지 하나는 리눅스에서 탭이 웹 글꼴(Noto Sans KR)로 그려져, 글꼴이 들어오는 동안 처음 몇 프레임에 너비가 바뀐 것이다. 네 탭에서도 같았다. 좁은 탭 줄 시험은 웹 글꼴을 받지 않는다.
- 캘린더 목록의 줄, 탭의 ⓘ 안내, 설정 화면의 글은 바꾸지 않았다(ADR-071 §4). 간략한 기도 예식(179-181쪽)은 만들지 않았다.

## 검증

- 유닛 `node --test tests/unit/*.test.js`: 2440/2440 통과(문서 검사 포함, 마지막 커밋).
- 타입 검사 `npm run typecheck`: 통과.
- e2e(서버 `python3 scripts/serve.py 8080`):
  - `test_office_midday.py` 17건 통과. 화면을 바꾸기 전 커밋(002e5d5)에서는 13건이 실패하고 4건(낮기도가 아닌 시각, 10시대 밑줄)이 통과했다.
  - `test_office_midday.py`, `test_office_compline.py`, `test_office_rite.py`, `test_office_readings.py`, `test_navigation.py`: 180 통과, 2 실패. 실패한 둘은 이 변경과 상관없다.
    - `test_office_readings.py::test_date_steps_and_today_keep_the_tab`은 한 번 실패하고 세 번 다시 돌려 모두 통과했다(다시 그리는 순간의 단추를 재는 타이밍).
    - `test_navigation.py::test_multi_segment_spec_the_app_does_not_write_opens_chapter[repeated-segments]`는 아주 긴 장 주소에 개발 서버가 빈 응답을 돌려준다. dev 바탕 커밋(f289b49)에서도 같게 실패한다.
  - `test_office_midday.py`, `test_office_compline.py`, `test_office_rite.py`만 다시 돌려 80건 모두 통과했다.
  - 좁은 탭 줄 시험 아홉 건은 세 번 거듭 돌려 모두 통과했다.
- 화면 확인: 폭 390px에서 낮기도 탭, 번호 단추 「1 2 3 오늘」, 「오늘」을 고른 화면(2026-12-03의 대림 1주 본기도와 성 프란시스 사베리오 본기도)을 스크린숏으로 보았다. 실제 아이폰에서는 보지 못했다(`docs/topics/liturgical.md` 「남은 일」).

## 갱신한 문서

- `docs/decisions/071-midday-tab.md`: 상태를 구현 완료로, 좁은 화면에서 밤기도가 시작하는 자리와 「오늘」 뒤의 간격
- `docs/decisions/068-compline-tab.md`: §5의 낮기도를 ADR-071이 대체, 요약 5, 「검토한 대안」의 재검토 조건을 살핀 기록, 관련
- `docs/decisions/066-lectionary-tab-by-time.md`: §1의 낮기도 시각, §4의 밑줄 표
- `docs/decisions/060-lectionary-tabs-week-list.md`: §1의 낮기도 탭
- `docs/decisions/059-daily-office-rite.md`: 관련에 ADR-071
- `docs/topics/liturgical.md`: 「전례독서 화면: 낮기도」, 탭 줄과 시각, 다섯 탭의 너비, 바뀐 함수 이름, 결정, 남은 일(실제 아이폰 확인)
- `docs/design/daily-office.md`: §1과 §3의 범위
- `docs/architecture.md`: 부록 A의 ADR-071, 모듈 지도의 `office-engine.js`
- `DESIGN.md`: 전례독서 탭 줄, 본기도 번호의 「오늘」
- `tests/README.md`: `test_office_midday.py` 행, 바뀐 유닛 건수, 좁은 탭 줄 시험의 웹 글꼴

## 리뷰 반영

- 1회차(가지 전체 코드 리뷰): 고칠 것 둘을 고쳤다.
  - 고른 「오늘」을 다시 누르면 고른 대체안이 첫째로 돌아갔다. 「오늘」 단추는 이 화면이라고 알리는데(`aria-current`) 그 주소가 `collect`를 버렸다. 고른 번호의 주소는 대체안을 이어 간다(`pickHref`). e2e `test_today_collect_alternates_write_collect_only_with_today`에 확인을 더했다(실패를 본 뒤 고쳤다).
  - 다섯 탭과 맞지 않는 문장을 고쳤다. 주제 문서의 「넷째 탭이 밤기도」와 「폭 375px 이상의 아이폰에서는 밀리지 않는다」, ADR-068 §1의 탭 줄에 ADR-071이 대체했다는 줄을 더했다.
  - `showsFixed`를 직접 보는 유닛은 더하지 않았다. `lectionaryTabs`의 유닛과 e2e가 같은 동작을 본다.
