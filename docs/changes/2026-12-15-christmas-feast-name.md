---
pr: 943
date: 2026-12-15
branch: feat/christmas-feast-name
title: "feat: 캘린더에서 12월 25일을 성탄대축일로 적기"
---

## 요약

캘린더는 12월 25일을 제목 「성탄 낮」과 아래 줄 「성탄 밤」, 「성탄 새벽」으로 적었다. 이제 월간 칸과 목록 줄의 제목을 「성탄대축일」 한 줄로 적고, 목록 줄의 아래 줄에서 성탄 밤과 새벽을 뺀다(ADR-083 §3). 감사성찬례마다의 이름(성탄 밤, 새벽, 낮)은 목록 줄의 장절(「감사성찬례」 아래)에 그대로 있다.

## 확정 · 근거

- 사용자 결정(2026-12-15): 성탄 낮(제목), 성탄 밤과 새벽(부제)으로 나오던 것을 「성탄대축일」 한 줄로 적는다. 이름은 사용자가 정한 표기다. 앱의 다른 대축일 이름(부활대축일, 승천대축일, 공현대축일)과 같은 짜임이다.
- 범위는 그날 전체를 나타내는 자리인 캘린더의 월간 칸(칸 이름, 전체 이름, 링크 이름)과 목록 줄의 제목으로 정했다. 전례독서 화면의 제목은 고른 감사성찬례를 보여 주는 자리라 그대로다. 검색 결과는 전례일마다 줄이 있어 그대로다.
- 그날의 대표(지정 전례일)는 성탄 낮 그대로다. 교회력 계산과 전례독서 화면, 처음 여는 독서는 바뀌지 않는다. 월간 칸 모델의 다른 전례일 목록(`others`)은 화면에 보이지 않아 그대로 두었다.
- 축일 이름은 차례표(`EUCHARIST_ORDER`) 옆에 두었다(`EUCHARIST_FEAST_NAME`, `js/app/lectionary.js`). 두 화면이 같은 표를 쓴다.
- 목록 줄의 글은 전례독서 화면의 제목 영역과 같다는 규칙(ADR-060 §2)의 예외다. 주제 문서와 ADR-083 §3에 적었고, 2025-2030년 전수 시험도 12.25만 예외로 보게 고쳤다(그 6일뿐임을 함께 본다).

## 검증

- `node --test tests/unit/*.test.js`: 2898개 통과, 실패 0. `npm run typecheck` 통과. `node --test tests/unit/docs-*.test.js` 통과.
- 새 유닛: `calendar.test.js`(합성 자료, 공개 CI에서도 돈다)에 12.25의 칸 이름, 전체 이름, 링크 이름, 목록 줄의 제목과 아래 줄, 다른 날은 그대로인지. `calendar.data.test.js`(실데이터)에 2025-2034년 12.25 칸 이름과 링크 이름, 2026-12-25 줄의 제목, 아래 줄, 장절의 이름(밤, 새벽, 낮).
- 처음에 실패한 유닛 셋은 모두 옛 이름(성탄 낮)과 옛 아래 줄을 기대한 시험이었다.
- e2e(포트 8091의 이 작업 폴더): `test_calendar_view.py`에 새 시험 `test_christmas_day_is_one_feast_name_in_the_calendar`(월간 칸의 이름과 링크 이름, 목록 줄의 제목, 아래 줄이 없음, 장절의 이름)를 더해 돌렸고, 같은 파일의 `test_cells_show_one_name_colour_dots_and_full_label`, `test_list_shows_every_day_with_the_lectionary_head_text`와 `test_office_readings.py::test_old_table_without_observance_ids_counts_as_not_loaded`도 통과했다. 처음에 새 시험을 앞 시험의 본문 중간에 넣어 `NameError`로 실패했고, 앞 시험이 끝난 뒤로 옮겨 앞 시험은 원래대로 두었다.

## 갱신한 문서

- `docs/decisions/083-christmas-midnight-eucharist.md`: 요약 3, §3에 캘린더의 이름, 「검토한 대안」에 지금까지의 모양
- `docs/topics/liturgical.md`: 월간 칸의 12.25, 목록 줄의 글의 예외
- `docs/architecture.md`: 부록 A의 ADR-083 줄
