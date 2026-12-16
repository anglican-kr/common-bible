---
date: 2026-12-16
branch: claude/focused-cori-yv819o
title: "feat: 잘린 따옴표의 짝을 흐린 색으로 채우기"
---

## 요약

전례독서와 인용 시트는 장의 중간부터 절을 잘라 보이므로, 자른 바깥의 절에 있던 짝이 빠져 따옴표 한쪽만 남는 곳이 있었다(2026-12-16 제1독서 이사 45:6하-8의 8절 끝 「”」. 여는 따옴표는 45:1에 있다). 절이 이어지는 토막마다 보이는 따옴표의 짝을 맞춰 빠진 짝을 넣고, 원문에 없는 글자라 흐린 색(`--text-tertiary`)으로 그린다. 결정은 ADR-038 §3 「독서 렌더」와 「검토한 대안 — 잘린 따옴표」, ADR-022 §6 「기본 본문」에 적었다.

## 확정 · 근거

- 사용자가 사라진 따옴표를 채우자고 했고, 화면에 보이는 글로 토막마다 맞추는 안을 그대로 받아들였다(2026-12-16). 인용 시트에도 적용하고(병행 ※가 여는 시트도 같은 시트다), 덧붙인 따옴표는 흐린 색으로 하기로 했다. 스크린 리더는 따옴표를 보통 읽지 않으니 따로 할 일이 없다고 보았다.
- 데이터는 바꾸지 않았다. 따옴표는 여는 것과 닫는 것의 글자가 다르고, 73권 모두 책마다 짝이 맞는다(데이터 저장소 `scripts/check_quotes.py`. 2026-12-16에 장 JSON으로 다시 셈: 결함 0, 절의 시작에서 열려 있는 따옴표는 깊이 2까지). 그래서 보이는 글만으로 무엇이 빠졌는지 정할 수 있다.
- 독서 전체를 한 번에 맞추면 레위 23:1, 4-11, 15-16, 27, 34-37처럼 토막마다 말씀이 끊기는 독서의 끝에 「’””’”」가 붙고 다섯 독서는 짝이 엇갈렸다. 토막마다 맞추면 엇갈리는 독서가 없다. 건너뛴 뒤에도 같은 말씀이 이어지는 독서(이사 61:1-4, 8-11 등 30개쯤)는 닫고 다시 연다.
- 원문의 실제 짝대로 채우는 안(데이터가 절마다 열려 있는 따옴표를 적는다)은 따옴표가 하나도 보이지 않는 독서 46개(신명 6:4-13 등)까지 따옴표로 감싸게 되어 버렸다.
- 덧붙인 따옴표는 글자 하나에 요소 하나다(구현하며 정함). 처음에는 운문 줄 맨 앞에 넣는 따옴표를 모두 내어 썼으나, 음수 여백은 더해지지 않아 둘을 넣으면 같은 자리에 겹쳤다(2027-06-13 복음 주제 에제 17:22의 「“‘」, 코드 리뷰). 인쇄본의 「“‘」로 시작하는 줄처럼 첫째만 내어 쓴다. 본래의 따옴표로 시작하는 줄 앞에 넣으면 본래의 것은 내어 쓰지 않는다(지금 데이터에는 없어 장 JSON을 바꿔 그려 확인했다).
- 대화에서 「이번 주일(12월 20일) 제1독서 이사 7:10-16」을 예로 들었으나 틀렸다. 2026년 대림절은 나해라 그날 제1독서는 사무하 7:1-11, 16이고, 11절 끝에 「’”」, 16절 앞에 「“‘」가 들어간다.

## 검증

- 유닛: `node --test tests/unit/*.test.js` 통과(`helpers.test.js`에 `missingQuotes` 5건, `verseRuns` 7건 더함). `npm run typecheck` 통과.
- e2e(로컬, 실데이터): 새 `test_added_quotes.py` 13건 통과. 관련 파일 `test_lectionary_view.py`, `test_lectionary_cites.py`, `test_office_readings.py`, `test_office_rite.py`, `test_office_compline.py`, `test_office_midday.py`, `test_copy.py`, `test_cite_sheet.py`, `test_note_tooltip.py`, `test_poetry_wrap.py`, `test_a11y_axe.py`, `test_evening_prayer.py`, `test_bookmark.py`, `test_rem_widths.py`, `test_sheet_touch.py` 통과.
- 기존 e2e 셋을 고쳤다. 반절 경계 표 전수 검사(`test_every_half_verse_follows_the_table`)는 덧붙인 따옴표를 빼고 견주고, 사무하 7:18-20상, 24-29의 경계(`test_half_verses_follow_the_boundary_table`)와 시편 89:27 복사(`test_psalm_copy_carries_gloria_when_selected`)는 덧붙인 따옴표를 기대값에 넣었다.
- 2026-12-16 데이터로 센 범위: 감사성찬례, 성무일과, 성인 공통의 서로 다른 독서 3,981개 가운데 480개(열린 채 끝나는 것 235, 여는 따옴표가 빠진 것 116, 앞뒤 모두 17, 건너뛴 자리에서 생기는 것 112), 인용 시트의 참조 839개 가운데 118개.

## 갱신한 문서

- `docs/decisions/038-calendar-lectionary-ui.md` — §3 「독서 렌더」에 결정, 「검토한 대안 — 잘린 따옴표」
- `docs/decisions/022-citations-and-annotations.md` — §6 「기본 본문」에 인용 시트도 채운다는 한 줄
- `docs/topics/liturgical.md` — 「지금 동작」에 「잘려서 짝을 잃은 따옴표는 빠진 짝을 흐린 색으로 채운다」
- `docs/topics/bible-text.md` — 「인용과 주석」에 인용 시트 한 줄
- `DESIGN.md` — 컴포넌트 카탈로그에 「덧붙인 따옴표」
- `tests/README.md` — `helpers.test.js`의 건수와 `test_added_quotes.py`
