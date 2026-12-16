# 감사성찬례 예식문 구현 계획

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 기도서 감사성찬례 예식문(242-328쪽)을 데이터로 만들고, 감사성찬례 탭에서 그날의 본기도, 독서, 특정문이 들어간 1형식과 2형식 예식문을 설정과 그날의 스위치로 볼 수 있게 한다.

**Architecture:** 데이터 저장소에 새 파서 `liturgical/parse_eucharist_rite.py`가 옮겨 적은 원문을 `lectionary/eucharist-rite.json`으로 만든다(성무일과 파서의 줄 읽기를 함께 쓴다). 앱에는 새 모듈 `js/app/eucharist-rite.js`가 그날의 처음 값과 특정문을 정하고(순수, 표시 구간 `EUCHARIST_DAY`) 예식문 블록을 조립한다(순수, `EUCHARIST_RITE`). 그리기는 `lectionary.js`의 예식문 부품(`buildRiteBody`)을 넓혀 쓴다.

**Tech Stack:** Python 3.12+(데이터, pytest), Vanilla JS ES 모듈(앱, `node --test`, `npm run typecheck`의 checkJs), Playwright e2e(pytest).

**Spec:** `docs/design/eucharist-rite.md`(사용자 승인 2026-12-16). 원문 형식은 데이터 저장소 `liturgical/prayer-book/README.md`의 `eucharist/` 절.

## Global Constraints

- 두 저장소 모두 커밋하기 전에 커밋 메시지(제목과 본문)를 사용자에게 보이고 확인을 받는다. 본문은 항목 하나를 한 줄로 쓰고, 끝에 `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- 데이터 저장소의 타입: 원문은 `data`, 파서는 `feat`, 산출물만 다시 만들면 `chore`. 앱은 CLAUDE.md 「커밋 메시지 규칙」.
- 데이터 저장소 작업 폴더 `~/projects/worktrees/data-eucharist-rite`(브랜치 `feat/eucharist-rite`), 앱 작업 폴더 `~/projects/worktrees/eucharist-rite`. 앱 작업 폴더의 `data/`는 비어 있으니 Task B2 전에 데이터를 연결한다.
- pytest는 `pyenv exec python -m pytest`. 앱 유닛은 `node --test tests/unit/<파일>.test.js`, 마지막에 `node --test tests/unit/*.test.js`와 `npm run typecheck`. e2e는 고친 화면의 파일만, 작업 폴더에서는 `docs/workflow.md` 「작업 중 함정」대로 다른 포트(예: 8091)에 띄운다.
- `lectionary/eucharist-rite.json`은 새 파일이라 데이터 형식 번호(`data-version.json`)를 올리지 않는다.
- 주소: 감사성찬례 탭의 예식문은 `rite=1`. 고른 값의 이름은 `form`, `kyrie`, `creed`, `intercession`, `ep`, `acclamation`, `sanctus`, `decalogue`, `veneration`, `litany`, `vigil`, 연중 특정문 번호는 `exhort`, `alleluia`, `peace`, `offertory`, `preface`, `postcomm`, `blessing`. 값은 1부터이고 처음 값이면 적지 않는다.
- 설정 키 `bible-eucharist-body`(`readings` | `rite`, 기본 `readings`), 동기화 키 `eucharistBody`.
- 안내(붉은 글자)는 인쇄된 문장에서 끝만 경어체로 바꾼다(ADR-059 §5). ⓘ 안내 문구는 2-3안을 사용자에게 보이고 고르게 한다.
- 화면: 호버 스타일은 `@media (hover: hover)` 안에, 누르는 자리 44px, 320px 폭에서 확인, WCAG 2.1 AA.
- 새 `js/app/*.js` 모듈은 `docs/topics/liturgical.md` 「소유 코드」 줄, `sw.js` 미리 받기 목록, `routing.js`의 `loadCalendarView`와 `loadLectionaryView`의 `Promise.all` 두 곳에 넣는다(`tests/unit/sw.test.js` 불변식 6, `docs-wiki.test.js`).

## Review Focus

1. **2독서가 없는 날과 2형식의 독서.** 주간(2026-12-21, 대림 4주 월요일)은 1형식에 「2독서」 소제목과 알리는 말이 남지 않고, 2형식은 「1독서는 …」, 시편, (2독서가 있으면) 「2독서는 …」 차례다. 테스트: B4 `buildEucharistRite omits second reading on weekdays`, `form 2 numbers each reading`.
2. **예식문을 보면서 전례일, 독서 카드, 본기도 번호를 바꾸는 것.** 지금 링크(`hrefFor`, `withPick`)는 `rite`와 고른 값을 모른다. 12.25에 성탄 밤에서 낮으로 바꿔도 예식문과 형식 칩이 남아야 한다. 테스트: B6 `hrefFor keeps rite and rite picks`, B9 e2e `test_switch_candidate_keeps_rite`.
3. **받은 링크와 날짜 이동.** `?rite=1&form=2&ep=3`으로 연 뒤 ›를 누르면 다음 날은 설정의 형식과 처음 값이다(고른 값을 끌고 가지 않는다). 테스트: B6 `stepHref drops eucharist picks`, B9 e2e `test_switch_is_per_day`의 › 단계.
4. **사순절의 축일.** 2027-03-19(성 요셉, 사순절)는 성인축일 특정문, 복음환호송 응답 「그리스도여, 찬미와 영광 받으소서」, 기원송가 처음 값 기리에, 십계명 칩이 있다. 테스트: B3 `properSetOf` 표의 2027-03-19 줄, B4 `lent acclamation response`, `decalogue choice only in lent`.
5. **특별절기 예식이 있는 날과 없는 날.** 2027-03-26(성 금요일)은 수난 예식만, 2027-03-27의 부활밤은 부활밤 예식에 성찬의 전례가 이어지고, 같은 날의 성 토요일(낮)은 `?rite=1`로 열어도 독서만이고 스위치가 없다. 테스트: B3 `riteAvailable false only on holy saturday`, B4b `good friday is the passion rite only`, B9 e2e `test_no_switch_on_holy_saturday`.

---

## Part A. 데이터 저장소

### Task A1: 원문에 넣을 곳과 바꿀 곳 표시

예식문 안에서 그날의 것을 넣거나 특정문으로 바꾸는 자리는 인쇄로는 가를 수 없어 원문에 편집 표시 줄을 더한다(성무일과의 `[자리]`, `[단락]`과 같은 성격).

**Files:**
- Modify: `liturgical/prayer-book/eucharist/p244-245.md` … `p278-279.md`(아래 표의 자리), `liturgical/prayer-book/README.md`(`eucharist/` 절)
- Test: `tests/test_eucharist_rite.py`(이 Task에서 만든다)

**Interfaces:**
- Produces: 원문 표시 세 가지. `[넣을 곳] 이름`(이 자리에 넣는다), `[바꿈] 이름`(바로 다음 항목을 바꾼다), `[기념환호송] 1|2`(바로 다음 단락이 그 번호의 기념환호송이다. 같은 번호가 이어지면 한 묶음).

| 형식 | 표시 | 자리 |
| --- | --- | --- |
| 1 | `[바꿈] 권고문` | 245쪽 「† 형제자매 여러분,」 앞 |
| 1 | `[넣을 곳] 본기도` | 247쪽 안내 「이제 본기도를 드린다.」 뒤 |
| 1 | `[넣을 곳] 1독서` | 247쪽 「○ 1독서는 (   )의 말씀입니다.」 뒤 |
| 1 | `[바꿈] 시편` | 248쪽 1독서 응답 뒤의 안내 「독서 후에 성가나 시편을 할 수 있다.」 앞(2독서 뒤의 같은 안내에는 달지 않는다) |
| 1 | `[넣을 곳] 2독서` | 248쪽 「○ 2독서는 (   )의 말씀입니다.」 뒤 |
| 1 | `[넣을 곳] 복음환호송` | 248쪽 안내 「복음 전에 복음환호송을 할 수 있다.」 뒤 |
| 1 | `[넣을 곳] 복음` | 248쪽 「⦿ 주님께 영광을 드립니다.」 뒤 |
| 1 | `[바꿈] 평화의 인사 서문` | 256쪽 「† 우리는 다 함께 그리스도의 몸을」 앞 |
| 1 | `[바꿈] 예물기도` | 256쪽 봉헌 준비의 「† 기도합시다.」 단락 앞 |
| 1 | `[넣을 곳] 감사서문 특송` | 257, 260, 263쪽 안내 「여기에서 절기에 따른 특송을 드린다.」 뒤(4양식에는 달지 않는다) |
| 1 | `[기념환호송] 1` | 259쪽 「† 우리는 신앙의 신비를 선포합니다.」 앞과 그 뒤 굵은 ⦿ 단락 앞 |
| 1 | `[기념환호송] 2` | 261쪽 굵은 「⦿ 그리스도의 죽음으로」 앞 |
| 1 | `[넣을 곳] 기념환호송` | 265쪽과 268쪽 안내 「기념환호송 1양식, 2양식 중 선택하여 사용할 수 있다.」 뒤 |
| 1 | `[바꿈] 영성체후기도` | 271쪽 영성체후 기도의 기호 없는 기도 단락 앞 |
| 1 | `[바꿈] 축복문` | 271쪽 「† 하느님의 무한하신 평화가」 앞 |
| 2 | `[넣을 곳] 기원송가` | 274쪽 죄의 고백 끝 「⦿ 아멘」 뒤 |
| 2 | `[넣을 곳] 본기도` | 274쪽 「이제 본기도를 드린다.」 뒤 |
| 2 | `[넣을 곳] 독서` | 274쪽 「○ 1(2)독서는 (   )의 말씀입니다.」 뒤 |
| 2 | `[넣을 곳] 복음` | 275쪽 「⦿ 주님께 영광을 드립니다.」 뒤 |
| 2 | `[넣을 곳] 신앙고백` | 275쪽 「## 설교」 바로 아래 |
| 2 | `[넣을 곳] 거룩하시다` | 278쪽 5양식 첫 † 단락(「…감사하나이다.」) 뒤 |

- [ ] **Step 1: 표시 개수 테스트 작성** — `test_markers_in_source`: 원문 전체에서 표시 줄을 세어 `[넣을 곳]` 16개(1형식 10: 감사서문 특송 3과 기념환호송 2 포함, 2형식 6), `[바꿈]` 6개, `[기념환호송]` 3개이고, 이름이 위 표의 이름뿐인지 본다.
- [ ] **Step 2: 실패 확인** — Run: `pyenv exec python -m pytest tests/test_eucharist_rite.py::test_markers_in_source -v` / Expected: FAIL(표시 0개)
- [ ] **Step 3: 위 표대로 표시 줄을 원문에 넣고, README `eucharist/` 절에 세 표시의 뜻을 적는다**
- [ ] **Step 4: 통과 확인** — 같은 명령, Expected: PASS. `tests/test_hangul_typos.py -k eucharist`도 통과
- [ ] **Step 5: 커밋**(메시지를 먼저 보인다) — `data: 감사성찬례 원문에 넣을 곳과 바꿀 곳 표시`

### Task A2: 성무일과 파서의 줄 읽기를 함께 쓸 수 있게

**Files:**
- Modify: `liturgical/parse_daily_office.py`
- Test: `tests/test_daily_office.py`(기존 테스트가 그대로 통과해야 한다)

**Interfaces:**
- Produces: `read_lines(report=None, src_dir=None) -> (files, [(page, line)], glue)` — `src_dir`가 없으면 지금처럼 `SRC_DIR`. `Parser`의 클래스 속성 `marks = MARKS`를 두고 모듈 상수 `MARKS`를 읽던 세 곳(`line[:1] in MARKS`)을 `self.marks`로 바꾼다. 하위 클래스가 `marks`에 `"†": "celebrant"`를 더할 수 있다.

- [ ] **Step 1: 테스트 작성** — `test_read_lines_takes_src_dir(tmp_path)`: `tmp_path/p200-201.md`에 `=== p.200 ===`과 한 줄을 쓰고 `pdo.read_lines(src_dir=str(tmp_path))`가 `[(200, "가")]`를 낸다(모듈의 `SRC_DIR`를 바꾸지 않고).
- [ ] **Step 2: 실패 확인** — `pyenv exec python -m pytest tests/test_daily_office.py::test_read_lines_takes_src_dir -v` / Expected: FAIL(TypeError)
- [ ] **Step 3: `read_lines`에 `src_dir`를, `Parser`에 `marks`를 더한다**
- [ ] **Step 4: 통과와 회귀 확인** — `pyenv exec python -m pytest tests/test_daily_office.py -q` / Expected: 모두 PASS(`test_committed_output_matches_parser` 포함, `daily-office.json`은 바뀌지 않는다)
- [ ] **Step 5: 커밋** — `refactor: 성무일과 파서의 줄 읽기에 입력 폴더와 기호 표를 넘기기`

### Task A3: 감사성찬례 파서(일러두기와 두 형식)

**Files:**
- Create: `liturgical/parse_eucharist_rite.py`
- Test: `tests/test_eucharist_rite.py`

**Interfaces:**
- Consumes: A2의 `read_lines(src_dir=…)`, `Parser`(하위 클래스로 `parse_paragraph`, `parse_option`, 안내 처리를 쓴다), `Report`, `join_lines`, `mark_blank_breaks`, `dump_json`.
- Produces: `build() -> (out, report, files)`, `render_report(out, report, files) -> str`, `main()`. 산출물의 모양(앱 B3, B4가 읽는다):

```
{ meta: {source, note},
  notes: [{n, page, lines, text}],                       // 242-243쪽 일러두기 1-13
  rites: [{ id: "form-1"|"form-2", title, pages: [a, b], intro: [Item],
            parts: [{ title, page, sections: [{ title, page, items: [Item] }] }] }],
  propers: …, decalogue: … }                               // A4
Item = 줄 항목(daily-office.json과 같은 text|rubric, role은 celebrant|leader|people, mark, lines, text, blank_before)
     | { type: "option", n, items }                        // 번호 선택지(파송 1)-3))
     | { type: "group", group: "kyrie"|"creed"|"intercession"|"prayer",
         options: [{ title, page, items: [Item] }] }       // ### 묶음
     | { type: "slot", name: SlotName }                     // [넣을 곳]
     | { type: "heading", page, title }                     // 묶음 선택지 안의 인쇄된 제목(성찬기도 N양식 안의 「거룩하시다 Sanctus」)
줄 항목의 덧붙는 칸: replace: "exhortation"|"psalm"|"peace"|"offertory"|"postcommunion"|"blessing"([바꿈]),
                    acclamation: 1|2([기념환호송]), when: "easter"|"not-easter"(파송. 번호 선택지 `option`에도 붙는다)
SlotName = "collect"|"first"|"second"|"gospel"|"readings"|"gospel_acclamation"|"preface"|"acclamation"|"kyrie"|"creed"|"sanctus"
```

- 표시 이름과 값: 본기도 `collect`, 1독서 `first`, 2독서 `second`, 복음 `gospel`, 독서(2형식) `readings`, 복음환호송 `gospel_acclamation`, 감사서문 특송 `preface`, 기념환호송 `acclamation`, 기원송가 `kyrie`, 신앙고백 `creed`, 거룩하시다 `sanctus`. `[바꿈]`의 권고문 `exhortation`, 시편 `psalm`, 평화의 인사 서문 `peace`, 예물기도 `offertory`, 영성체후기도 `postcommunion`, 축복문 `blessing`.
- 묶음: `## 기원송가` 아래 `###` 넷은 `kyrie`, `## 신앙고백` 아래는 `creed`, `## 교회와 세상을 위한 기도 …` 아래 `### N양식`은 `intercession`, `## 성찬기도 Eucharistic Prayer` 아래 `### 성찬기도 N양식`은 `prayer`. 성찬기도 양식 안에 인쇄 모양으로 `##`인 「거룩하시다 Sanctus」는 그 양식의 항목이다(README). 양식은 다음 `### 성찬기도`나 `## 주의 기도`에서 끝난다.
- 파송: 안내 「부활절부터 성령강림주일까지는」 앞의 항목은 `when: "not-easter"`, 뒤의 †와 ⦿는 `when: "easter"`.
- 오류(`report.errors`, 종료 코드 1): 모르는 `[넣을 곳]`이나 `[바꿈]` 이름, `[바꿈]` 뒤에 항목이 없음, 묶음 밖의 `###`, `[기념환호송]` 번호가 1, 2가 아님.

- [ ] **Step 1: 테스트 작성**(성무일과 테스트의 틀: 모듈 범위 `built`와 `data` 고정물)
  - `test_source_pages_are_complete_and_ordered` — `p(\d+)(?:-(\d+))?\.md`, 이어 붙인 쪽이 242-328
  - `test_no_unresolved_reading_marks` — 원문에 `[판독]`이 없다
  - `test_parser_has_no_errors`, `test_committed_output_matches_parser`(JSON과 보고서가 다시 만든 것과 같다)
  - `test_notes` — 일러두기 13항, 11항의 `text`에 「✠ 표시가 있는」
  - `test_rites_and_parts` — `rites`의 id가 `form-1`, `form-2`이고 parts 제목이 둘 다 「개회예식, 말씀의 전례, 성찬의 전례, 파송예식」
  - `test_groups` — form-1의 묶음 넷과 선택지 수(kyrie 4, creed 2, intercession 3, prayer 4), form-2의 prayer 묶음 선택지 1(5양식)
  - `test_prayer_options_contain_sanctus` — 1형식 성찬기도 1-4양식 각각에 「거룩하시다.」로 시작하는 ⦿ 단락이 있다
  - `test_slots` — 문서 차례로 모은 slot 이름이 form-1은 `collect, first, second, gospel_acclamation, gospel, preface, preface, preface, acclamation, acclamation`(preface는 prayer 1-3양식 안, acclamation은 3-4양식 안), form-2는 `kyrie, collect, readings, gospel, creed, sanctus`(sanctus는 5양식 안)
  - `test_replace_marks` — form-1에 `replace`가 exhortation, psalm, peace, offertory, postcommunion, blessing 하나씩
  - `test_acclamations` — `acclamation: 1` 항목이 둘(† 줄과 ⦿ 단락), `acclamation: 2`가 하나
  - `test_dismissal_when` — 1형식 파송의 `when: "easter"` 항목 둘(†, ⦿)
  - `test_celebrant_role` — 「† 기도합시다.」 줄의 `role`이 `celebrant`
- [ ] **Step 2: 실패 확인** — `pyenv exec python -m pytest tests/test_eucharist_rite.py -v` / Expected: FAIL(모듈 없음)
- [ ] **Step 3: `parse_eucharist_rite.py`를 쓴다** — `SRC_DIR = prayer-book/eucharist`, `OUT_PATH = lectionary/eucharist-rite.json`, `REPORT_PATH = liturgical/eucharist-rite-report.txt`. 하위 클래스 `EucharistParser(Parser)`의 `marks`에 `†: celebrant`. 쪽 242-243(첫 `[제목]` 앞)은 일러두기다. 보고서 머리줄 「감사성찬례 예식 파서 리포트 — 입력 N개 파일, 형식 N개, 일러두기 N개, 특정문 N가지」.
- [ ] **Step 4: 파서를 실행해 산출물을 만들고 통과 확인** — `pyenv exec python liturgical/parse_eucharist_rite.py && pyenv exec python -m pytest tests/test_eucharist_rite.py -v` / Expected: 오류 0, 모두 PASS
- [ ] **Step 5: 커밋** — `feat: 감사성찬례 예식 파서와 eucharist-rite.json(일러두기와 두 형식)`

### Task A4: 특정문과 십계명

**Files:**
- Modify: `liturgical/parse_eucharist_rite.py`, `tests/test_eucharist_rite.py`

**Interfaces:**
- Produces: `out["propers"] = { intro: [Item], sets: [ProperSet] }`, `out["decalogue"] = { title: "십계명", page: 326, items: [Item] }`.

```
ProperSet = { id, title, page, group: "season"|"feast", rubrics: [Item],
              parts: { [PartId]: { title, page, items?: [Item], options?: [{ n, label?, items }], rubrics?: [Item] } } }
PartId = "exhortation"|"gospel_acclamation"|"peace"|"offertory"|"preface"|"postcommunion"|"blessing"
```

- 특정문 제목과 id: 대림1주부터 성탄일 전까지 `advent`, 성탄일부터 공현일 전까지 `christmas`, 공현일부터 주의 세례까지 `epiphany`, 재의 수요일부터 사순 3주까지 `lent-early`, 사순4주부터 성주간까지 `lent-late`, 성찬제정일 `maundy-thursday`, 부활일부터 승천일 전까지 `easter`, 승천일부터 승천 후 주일까지 `ascension`, 승천 후 주일 이후부터 성령강림주일까지 `pentecost`, 성 삼위일체주일 `trinity`, 그리스도의 성체일/성체성사 `corpus-christi`, 모든 성인의 날 `all-saints`, 연중주일 `ordinary`(여기까지 `group: "season"`, `# 절기 특정문` 아래), 성인축일 `saints`, 성모 마리아 축일 `mary`, 사도 및 복음사가 축일 및 서품식 `apostles`, 성당축성일 `dedication`, 세례와 견진 `baptism`, 교회일치 `unity`, 별세성찬례 `burial`, 혼배성찬례 `marriage`, 특별한 처지에 있는 이들을 위한 기원 `special-needs`, 우리나라(통일과 평화)를 위한 기원 `nation`, 치유를 위한 기원 `healing`(`group: "feast"`).
- 부분 제목과 id: 죄의 고백 권고문 `exhortation`, 복음환호송 `gospel_acclamation`, 평화의 인사 서문 `peace`, 예물기도 `offertory`, 감사서문 특송 `preface`, 영성체후기도 `postcommunion`, 축복문과 축복기도 `blessing`. 번호 선택지(`1) 영적 전투`처럼 번호 뒤 이름이 있으면 `label`)는 `options`다.
- 복음환호송의 응답이 「(또는 그리스도여, 찬미와 영광 받으소서)」와 함께 인쇄된 줄은 인쇄된 대로 두고, 그 부분에 `lent_response: "그리스도여, 찬미와 영광 받으소서."`를 단다(앱이 사순절에 고른다. 282쪽).
- 오류: 모르는 특정문 제목이나 부분 제목.

- [ ] **Step 1: 테스트 작성**
  - `test_proper_sets` — 특정문 24개, id 차례가 위와 같고 season 13, feast 11
  - `test_every_set_has_parts` — 특정문마다 7부분(성찬제정일의 peace와 blessing은 `items` 없이 `rubrics`만)
  - `test_ordinary_options` — 연중의 선택지 수: exhortation 3, gospel_acclamation 5, peace 7, offertory 5, preface 3, postcommunion 10(`label` 「영적 전투」…「사랑과 일치를 위하여」), blessing 6
  - `test_corpus_christi_postcommunion_options` — 2개
  - `test_saints_preface_typo` — saints의 preface 글에 「충실히」가 있고 「충실이」가 없다
  - `test_lent_response` — 응답이 함께 인쇄된 특정문(saints, apostles, dedication, unity, burial, marriage, special-needs, nation, healing)의 gospel_acclamation에 `lent_response`
  - `test_decalogue` — 십계명 10항, 각 항 뒤 `⦿ 아멘`, 마지막 기도가 † 「기도합시다.」로 시작
- [ ] **Step 2: 실패 확인** — `pyenv exec python -m pytest tests/test_eucharist_rite.py -v` / Expected: 새 테스트 FAIL
- [ ] **Step 3: 특정문과 십계명 읽기를 더한다**
- [ ] **Step 4: 다시 만들고 통과 확인** — `pyenv exec python liturgical/parse_eucharist_rite.py && pyenv exec python -m pytest tests/test_eucharist_rite.py -q` / Expected: PASS
- [ ] **Step 5: 커밋** — `feat: 감사성찬례 특정문과 십계명을 eucharist-rite.json에`

### Task A6: 특별절기 예식(110-146쪽)

**Files:**
- Create: `liturgical/prayer-book/special-rites/p110-111.md` … `p144-145.md`, `p146.md`(두 조가 옮긴 글을 controller가 합쳐 `data` 커밋으로 넣는다. 이 Task의 구현자는 원문을 고치지 않는다)
- Modify: `liturgical/parse_eucharist_rite.py`, `tests/test_eucharist_rite.py`, `liturgical/prayer-book/README.md`(표에 `special-rites/` 줄과 형식 절)

**Interfaces:**
- Consumes: A3-A4의 파서와 Item 모양.
- Produces: `out["special"] = [SpecialRite]`(앱 B4b가 읽는다)

```
SpecialRite = { id: "candlemas"|"ash-wednesday"|"palm-sunday"|"maundy-thursday"|"good-friday"|"easter-vigil",
                title, pages: [a, b], days: [전례일 id],
                parts: [{ title: string | null, page, sections: [{ title, page, items: [Item] }] }] }   // [부]가 없으면 title null인 part 하나
Item에 더하는 것: { type: "verse", n, page, lines }                       // [N] 절(시편, 송가, 책망가)
               { type: "refs", page, label?: "가해"|"나해"|"다해", cells: [string] }   // ` | `로 나눈 독서 표 줄
               { type: "lesson", n, page, title, source, items: [Item] } // 부활밤 구약 독서(### N) 제목 | 출처)와 뒤따르는 본기도
               줄 항목의 qa: "문"|"답"                                   // 세례언약 문답
```

- 예식 제목과 id, 날: 주의 봉헌일 양초축복 예식 `candlemas` [`d0202-주의-봉헌`], 사순절 첫날 재의 예식 `ash-wednesday` [`t-재의-수요일`], 고난주일 성지축복 및 순행 예식 `palm-sunday` [`t-성지주일`], 성 목요일(성찬제정) 예식 `maundy-thursday` [`t-성-목요일`], 성 금요일(주의 수난) 예식 `good-friday` [`t-성-금요일`], 부활밤 예식 `easter-vigil` [`t-부활밤`].
- A4 검토의 남은 일: 특정문이 원문에서 빠지면 오류로 알린다(파싱한 특정문 id와 표의 id를 견준다).

- [ ] **Step 1: 테스트 작성**
  - `test_special_pages` — `special-rites/` 쪽이 110-146으로 이어진다
  - `test_special_rites` — id 여섯과 날이 위와 같다
  - `test_ash_wednesday_sections` — 소제목에 「재 축복」, 「참회연도」가 있고 재 축복 안의 시편 69 절 번호가 1, 2, 3, 5
  - `test_good_friday` — 「장엄기도」, 「십자가 경배」가 있고 십자가 경배 안의 선택지 둘(책망가, 십자가 찬가)
  - `test_easter_vigil` — part 제목 넷(빛의 예식, 말씀의 전례, 세례언약 갱신, 성찬의 전례), `lesson` 일곱의 출처(창세기 1:1-2:4상 … 스바냐야 3:14-20, 인쇄대로), 성찬의 전례 part의 소제목 다섯(평화의 인사 서문, 예물기도, 감사서문 특송, 영성체후기도, 축복문)
  - `test_special_refs_match_lectionary` — 재의 수요일, 성 목요일, 성 금요일의 `refs` 줄과 부활밤 서신과 복음이 `lectionary/eucharist-readings.json`의 그날 독서 표기와 같다(다르면 실패하고 다른 곳을 보인다)
  - `test_missing_proper_set_is_error` — 합성 입력에서 특정문 하나를 빼면 오류
- [ ] **Step 2: 실패 확인** — `pyenv exec python -m pytest tests/test_eucharist_rite.py -v` / Expected: 새 테스트 FAIL
- [ ] **Step 3: 파서를 넓힌다**
- [ ] **Step 4: 다시 만들고 통과 확인** — `pyenv exec python liturgical/parse_eucharist_rite.py && pyenv exec python -m pytest tests/test_eucharist_rite.py tests/test_daily_office.py -q` / Expected: 오류 0, PASS
- [ ] **Step 5: 커밋** — `feat: 특별절기 예식을 eucharist-rite.json에`

### Task A7: 여러 가지 연도(219-228쪽)와 138쪽 오자

**Files:**
- Create: `liturgical/prayer-book/litanies/p219.md`, `p220-221.md` … `p226-227.md`, `p228.md`(두 조가 옮긴 글을 controller가 합쳐 `data` 커밋으로 넣는다)
- Modify: `liturgical/prayer-book/special-rites/p138-139.md`(138쪽 「낭독 후에서는」 줄 뒤에 `[오자] 「낭독 후에서는」 => 「낭독 후에는」 (사용자 결정 2026-12-16)`, 그 줄의 `[메모]`는 지운다), `liturgical/parse_eucharist_rite.py`, `tests/test_eucharist_rite.py`, `liturgical/prayer-book/README.md`

**Interfaces:**
- Produces: `out["litanies"] = [{ id: "great"|"penitential"|"pastoral", title, pages: [a, b], rubrics: [Item], items: [Item], end?: number }]`. 제목과 id: 「1. 대연도(Great Litany)」 `great`, 「2. 참회연도」 `penitential`, 「3. 사목을 위한 연도」 `pastoral`(데이터에만 둔다. 앱은 쓰지 않는다). 대연도의 `end`는 `items` 가운데 감사성찬례에서 싣는 마지막 항목의 차례다(222쪽 기도 뒤 「⦿ 아멘」. 그 뒤 안내 「연도만 드릴 때에는 하느님의 어린 양으로 계속한다」부터는 연도만 드릴 때의 글).

- [ ] **Step 1: 테스트 작성** — `test_litanies`(id 셋, 쪽), `test_great_litany_end`(`end`가 가리키는 항목이 「아멘」이고 그 다음 항목이 안내 「성찬례라면 …」), `test_penitential_matches_ash_wednesday`(참회연도의 † 청원과 ⦿ 응답의 글이 `special`의 재의 예식 참회연도와 같다. 다르면 다른 줄을 보인다), `test_vigil_typo_applied`(부활밤 안내에 「낭독 후에는」)
- [ ] **Step 2: 실패 확인** — `pyenv exec python -m pytest tests/test_eucharist_rite.py -v` / Expected: 새 테스트 FAIL
- [ ] **Step 3: `[오자]` 줄을 넣고 연도 읽기를 더한다**
- [ ] **Step 4: 다시 만들고 통과 확인** — `pyenv exec python liturgical/parse_eucharist_rite.py && pyenv exec python -m pytest tests/test_eucharist_rite.py tests/test_daily_office.py -q` / Expected: PASS
- [ ] **Step 5: 커밋** — 원문의 `[오자]`는 `data: 부활밤 안내의 오자 「낭독 후에서는」 표시`, 파서는 `feat: 여러 가지 연도를 eucharist-rite.json에`

### Task A5: 파이프라인에 넣고 데이터 PR

**Files:**
- Modify: `.github/workflows/pipeline.yml`(경로 41-42행 옆, 실행 94행 `parse_daily_office.py` 다음, `git add` 104행에 `liturgical/eucharist-rite-report.txt`, 도움말 127행), `.github/workflows/build.yml`(57-58, 141, 162행 같은 자리), `CLAUDE.md`(57행 목록, 114-117행 흐름, 162행 pytest), `README.md`(41, 307, 344, 400행), `liturgical/prayer-book/README.md`(표의 「파서는 아직 없다」를 파서 이름으로)

- [ ] **Step 1: 위 자리에 새 파서와 보고서를 넣는다**
- [ ] **Step 2: 전체 파이프라인 순서대로 실행해 산출물이 바뀌지 않는지 본다** — CLAUDE.md 「파이프라인 명령」을 차례로, 이어서 `python scripts/gen_manifests.py`. Expected: `lectionary/eucharist-rite.json`과 매니페스트, `bible-sizes.json`만 바뀐다
- [ ] **Step 3: 전체 데이터 테스트** — `pyenv exec python -m pytest tests -q` / Expected: PASS
- [ ] **Step 4: 커밋하고 push, PR을 연다**(메시지와 PR 본문을 먼저 보인다). 머지는 사용자에게 묻는다. 머지 뒤 `build.yml`이 dev 데이터를 바꾸고 앱에 포인터 PR이 열린다

---

## Part B. 앱 저장소

### Task B1: ADR-086과 문서

**Files:**
- Create: ADR-086(`docs/decisions/`에 `086-eucharist-rite.md`), 원장(`docs/changes/`에 `2026-12-16-eucharist-rite-design.md`)
- Modify: `docs/decisions/059-daily-office-rite.md`(§1 「감사성찬례 탭의 주소에 붙어 있으면 없는 것으로 본다」와 §2 「감사성찬례 탭에는 없다」에 「ADR-086이 대체했다」), `docs/roadmap.md`(「지금」에 이 일 한 줄, 사용자 요청 2026-12-16), `docs/architecture.md` 부록 A(ADR 목록)

- [ ] **Step 1: ADR-086을 설계 문서 §5, §6에서 옮겨 쓴다**(설정과 주소, 그날의 스위치, ⓘ, 형식 칩과 양식 칩의 처음 값, 특정문, 접기, 예식문이 없는 날). 상태는 「승인됨 — 구현 대기」. 번호를 쓰기 전에 `git fetch && git ls-tree origin/dev docs/decisions/`로 086이 비었는지 본다
- [ ] **Step 2: 문서 검사** — `node --test tests/unit/docs-*.test.js` / Expected: PASS
- [ ] **Step 3: 커밋하고 문서만의 PR을 연다**(설계 문서 커밋 `46abfc31`, 이 계획, ADR, 원장을 함께). 머지는 사용자에게 묻는다

### Task B2: 데이터 연결

- [ ] **Step 1: 작업 폴더의 데이터 서브모듈을 받는다** — `git -c protocol.file.allow=always submodule update --init --reference ~/projects/common-bible/.git/modules/data data`
- [ ] **Step 2: A5의 데이터 PR이 머지되기 전에는 `data/`를 데이터 작업 폴더의 브랜치 커밋으로 둔다**(`git -C data fetch ~/projects/worktrees/data-eucharist-rite feat/eucharist-rite && git -C data checkout FETCH_HEAD`). 이 포인터는 커밋하지 않는다. 머지된 뒤 데이터 포인터 PR이 dev에 들어오면 브랜치에 dev를 합친다
- [ ] **Step 3: 확인** — `ls data/lectionary/eucharist-rite.json` / Expected: 파일이 있다

### Task B3: 그날의 규칙(처음 값과 특정문)

**Files:**
- Create: `js/app/eucharist-rite.js`(표시 구간 `// ── BEGIN EUCHARIST_DAY ──` … `END`), `tests/unit/eucharist-rite.test.js`, `tests/unit/eucharist-rite.data.test.js`
- Modify: `js/types.d.ts`(아래 형식)

**Interfaces:**
- Consumes: 엔진의 `yearAnchors(year)`(`advent1`, `ash`, `easter`, `pentecost`, `baptism`), `seasonOf(dateStr)`(`advent|christmas|ordinary|lent|easter`, 공현절은 `christmas`), 모델의 `m.selected.observance`(`id`, `kind`, `rank`, `sanctoral_class`)와 `m.resolved.coord.type`.
- Produces(B4, B7이 쓴다):

```
type EucharistDay = { date: string; season: LiturgicalSeason; sunday: boolean; observanceId: string;
                      kind: "sanctoral" | "temporal" | string; rank: string; sanctoralClass: string | null }
eucharistDayOf(m: LectionaryModel): EucharistDay                     // lectionary.js의 LECTIONARY_MODEL 구간
riteAvailable(day: EucharistDay): boolean                            // t-성-토요일이면 false(성 토요일 낮. 부활밤은 따로 된 후보 t-부활밤)
properSetOf(day: EucharistDay): ProperSetId                          // A4의 특정문 id 하나(ProperSetId는 그 24개 id의 합집합)
eucharistDefaults(day: EucharistDay): { kyrie: 1|2|3|4; creed: 1|2; easterDismissal: boolean; lent: boolean }
EUCHARIST_PRINCIPAL: Set<string>   // 대축일 일곱: d1225-성탄-밤, d1225-성탄-새벽, d1225-성탄-낮, d0106-공현대축일, t-부활대축일, t-승천대축일, t-성령강림대축일, t-성삼위일체대축일, d1101-모든-성인의-날
```

- `properSetOf`의 차례: 먼저 전례일 id — `t-성-목요일` → `maundy-thursday`, `t-성삼위일체대축일` → `trinity`, `t-그리스도의-성체일` → `corpus-christi`, `d1101-모든-성인의-날` → `all-saints`, `d0325-성모수태고지` → `christmas`, `my-dedication` → `dedication`, 성모 축일 `d0531-성모-방문`, `d0815-성모안식`, `d0908-성모-탄신`, `d1208-성모시태` → `mary`. 다음 `sanctoral` 축일(rank `major_feast`, `minor_feast`): `apostle`, `evangelist` → `apostles`, `lord`, `national`이 아니면 → `saints`. 나머지는 날짜 구간이고 `yearAnchors(그 날짜의 해)`로 센다(1월의 날은 앞 해의 대림이 아니라 그 해의 공현과 주의 세례로) — 대림1주일 ≤ d < 12.25 `advent`, 12.25 ≤ d < 1.6 `christmas`, 1.6 ≤ d ≤ 주의 세례 `epiphany`, 재의 수요일 ≤ d < 사순 4주일(재의 수요일+25) `lent-early`, 사순 4주일 ≤ d < 성 목요일 `lent-late`, 부활대축일 ≤ d < 승천일(+39) `easter`, 승천일 ≤ d ≤ 승천 후 주일(+42) `ascension`, 그 다음 날 ≤ d ≤ 성령강림주일 `pentecost`, 그 밖 `ordinary`.
- `eucharistDefaults`: kyrie는 `lent` 1(기리에), `advent` 3(우리에게 오시어), `christmas`, `easter`, 대축일 일곱이면 4(영광송), 그 밖 2(거룩하신 하느님). creed는 주일이나 대축일 일곱이면 1(니케아), 아니면 2(사도신경). `easterDismissal`은 `seasonOf === "easter"`, `lent`는 `seasonOf === "lent"`.

- [ ] **Step 1: 테스트 작성**(합성 입력, `extractBlock`으로 구간을 잘라 `vm`에서) — 표 하나로 날짜와 기대 값:
  - `properSetOf`: 2026-11-29 advent, 2026-12-25 christmas, 2027-01-06 epiphany, 2027-01-10 epiphany(주의 세례), 2027-01-11 ordinary, 2027-02-10 lent-early, 2027-03-07 lent-late(사순 4주일), 2027-03-25 maundy-thursday, 2027-03-28 easter, 2027-05-06 ascension, 2027-05-10 pentecost, 2027-05-16 pentecost, 2027-05-23 trinity, 2027-11-01 all-saints, 2027-05-14 apostles(사도 성 마티아), 2027-03-19 saints(성 요셉, 사순절), 2027-03-25가 아니라 `d0325-성모수태고지`를 고른 후보 christmas, 2027-08-15 mary, `my-dedication` dedication, 2027-08-06 주의 변모(lord) ordinary
  - `eucharistDefaults`: 2026-11-29 kyrie 3, creed 1 / 2027-03-19 kyrie 1, lent true / 2027-04-04 kyrie 4, easterDismissal true / 2027-07-13(연중 평일) kyrie 2, creed 2 / 2027-01-06 kyrie 4, creed 1
  - `riteAvailable false only on holy saturday`: `t-성-토요일` false, `t-성-금요일`, `t-부활밤`, `t-성-목요일` true
- [ ] **Step 2: 실패 확인** — `node --test tests/unit/eucharist-rite.test.js` / Expected: FAIL(구간 없음)
- [ ] **Step 3: 구간을 쓴다**, `eucharistDayOf`는 `lectionary.js`의 `LECTIONARY_MODEL` 구간 안에(모델을 읽으므로)
- [ ] **Step 4: 실데이터 테스트** — `eucharist-rite.data.test.js`의 `every proper set id exists in data`: `properSetOf`가 낼 수 있는 id가 모두 `data/lectionary/eucharist-rite.json`의 `propers.sets`에 있다. `mary ids exist`: 성모 id 넷과 `d0325-성모수태고지`가 `sanctoral.json`에 있다
- [ ] **Step 5: 통과 확인** — `node --test tests/unit/eucharist-rite.test.js tests/unit/eucharist-rite.data.test.js && npm run typecheck` / Expected: PASS
- [ ] **Step 6: 커밋** — `feat: 감사성찬례 예식문의 처음 값과 특정문 정하기`

### Task B4: 예식문 조립

**Files:**
- Modify: `js/app/eucharist-rite.js`(구간 `EUCHARIST_RITE`, `EUCHARIST_PRELOAD`), `js/types.d.ts`(`RiteBlock`, `RitePickParam` 넓히기), `tests/unit/eucharist-rite.test.js`, `tests/unit/eucharist-rite.data.test.js`

**Interfaces:**
- Consumes: B3 전부, A3-A4의 JSON, `office-engine.js`의 `riteLineBlocks` 규칙(안내를 화면 글로 바꾸고 `blank_before`를 `gap`으로).
- Produces(B7이 그린다):

```
type EucharistPicks = Partial<Record<"form"|"kyrie"|"creed"|"intercession"|"ep"|"acclamation"|"sanctus"|"decalogue"
                      |"exhort"|"alleluia"|"peace"|"offertory"|"preface"|"postcomm"|"blessing", number>>
preloadEucharistRite(): Promise<EucharistRiteDoc>       // /data/lectionary/eucharist-rite.json, 실패하면 캐시를 비운다
buildEucharistRite(doc, day: EucharistDay, readings: EucharistReadings, picks: EucharistPicks): RiteBlock[]
type EucharistReadings = { first?: ReadingSlot; psalm: ReadingSlot; second?: ReadingSlot; gospel: ReadingSlot }   // m.slots에서
type EucharistPickParam = keyof EucharistPicks
EUCHARIST_RUBRIC_TEXT: Map<string, string | null>       // 인쇄된 안내 → 화면 글(null은 싣지 않음)
RiteBlock에 더하는 것:
  { kind: "part"; title: string }                                    // 붉은 큰 제목(접기 단추)
  { kind: "choice"; param: EucharistPickParam; … }                   // 기존 모양, param만 넓힌다
  { kind: "choice"; param: "exhort"|"alleluia"|…; titles: 인쇄된 이름이나 번호 }   // 선택지가 여럿인 특정문 부분
  { kind: "eureading"; n: number; slot: "first"|"second"|"gospel"; announce: string | null; evangelist?: string }
  { kind: "eupsalm" }  { kind: "collect"; rubric: string | null }    // collect는 기존
  { kind: "line"; role: "celebrant"|"leader"|"people"|null; … }     // role에 celebrant
```

- 규칙(설계 §6): 맨 앞에 `choice` 형식(param `form`, 「1형식」, 「2형식」). 1형식 기원송가 `choice` kyrie(처음 값 `eucharistDefaults`), 신앙고백 creed, 교회와 세상을 위한 기도 intercession, 성찬기도 ep(1-4), 3·4양식 안의 `acclamation` 자리에 choice acclamation(1양식, 2양식)과 고른 글. 2형식: kyrie(「하지 않음」+네), creed(「하지 않음」+둘), ep(5양식, 1-4양식), 5양식일 때만 sanctus(「하지 않음」, 「거룩하시다」), 기본은 모두 「하지 않음」. `when: "easter"`/`"not-easter"`는 `easterDismissal`로 고른다.
- 특정문(1형식만): `properSetOf`가 고른 특정문에서 `replace`와 `slot`(gospel_acclamation, preface) 자리를 채운다. 특정문에 그 부분이 없거나 글이 없으면(성찬제정일 peace, blessing) 그 부분의 단락과 그 단락이 속한 소제목을 싣지 않는다. 칩은 그날 특정문의 부분에 `options`가 둘 이상일 때만 `choice`(param은 위 이름, 처음 1, `titles`는 `label`이 있으면 그것, 없으면 「1」, 「2」…)와 고른 글이다. 연중의 일곱 부분과 그리스도의 성체일의 영성체후기도가 그렇고, 그 밖의 특정문은 칩 없이 넣는다. 복음환호송 응답은 `lent`이면 `lent_response`. `[바꿈]`의 첫 줄이 「기도합시다.」이면 그 줄은 남기고 나머지를 바꾼다. 사순절이면 1형식 죄의 고백 소제목 아래에 choice decalogue(「죄의 고백」, 「십계명」), 십계명이면 소제목의 항목을 `decalogue.items`로.
- 독서: `[넣을 곳] 1독서` 앞의 알리는 말은 `eureading`의 `announce`가 되고(틀 「1독서는 (   )의 말씀입니다.」), 1형식 `[바꿈] 시편`은 `eupsalm`, 2독서가 없으면 1형식의 2독서 소제목 전체를 뺀다. 2형식 `readings`는 1독서, 시편, (2독서)를 차례로 내고 독서마다 알리는 말 「n독서는 …」과 인쇄된 응답 두 줄을 붙인다. 복음의 「성 (   )이/가」는 `evangelist`(마태오, 마르코, 루가, 요한, 조사는 받침으로)로 바꾼다.
- 예식문이 없는 날(`riteAvailable` false)은 `[]`.

- [ ] **Step 1: 테스트 작성**(합성 문서 + 실데이터)
  - `form 1 starts with form choice and parts in order` — 첫 블록이 `choice form`, `part` 넷의 제목
  - `kyrie default follows season` — 2026-11-29의 kyrie choice `selected`가 2(choice의 `selected`는 0부터이고, `eucharistDefaults`의 3이 우리에게 오시어)
  - `buildEucharistRite omits second reading on weekdays` — readings에 second가 없으면 「2독서」 section과 알리는 말이 없다
  - `form 2 numbers each reading` — 2형식에서 `eureading` n이 1, 2이고 그 사이 `eupsalm`
  - `form 2 optional groups default to none` — kyrie, creed, sanctus의 selected 0(「하지 않음」), `ep` 처음 5양식, ep=1이면 sanctus choice가 없다
  - `proper set replaces defaults` — advent에서 exhortation 단락이 특정문의 글(「주님께서 오시면 어둠 속에」로 시작)
  - `proper chips only when several` — 연중 주일에 특정문 `choice`가 일곱(postcommunion `titles` 10개, 첫째 「영적 전투」), 대림 주일에는 특정문 `choice`가 없고, 그리스도의 성체일에는 postcommunion `choice` 하나(`titles` 「1」, 「2」)
  - `lent acclamation response` — 2027-03-19(saints)의 복음환호송 응답이 「그리스도여, 찬미와 영광 받으소서.」
  - `maundy thursday drops peace and blessing` — 평화의 인사, 축복기도 소제목이 없다
  - `easter dismissal only in easter season` — 2027-04-04 파송에 알렐루야 줄만
  - `decalogue choice only in lent` — 사순절에만 `choice decalogue`
  - `no rite on holy saturday` — `t-성-토요일`이면 `[]`
  - 실데이터 `every shown rubric is in EUCHARIST_RUBRIC_TEXT`(2026-2028년 모든 날, 두 형식, 모든 choice의 첫째) — `daily-office` 실데이터 테스트와 같은 방식
- [ ] **Step 2: 실패 확인** — `node --test tests/unit/eucharist-rite.test.js tests/unit/eucharist-rite.data.test.js` / Expected: FAIL
- [ ] **Step 3: 구간 `EUCHARIST_RITE`와 `EUCHARIST_PRELOAD`를 쓴다**, 안내 표의 화면 글은 ADR-059 §5대로 끝만 경어체
- [ ] **Step 4: 통과 확인** — 같은 명령과 `npm run typecheck` / Expected: PASS
- [ ] **Step 5: 커밋** — `feat: 감사성찬례 예식문 조립`

### Task B4b: 특별절기 예식 조립

**Files:**
- Modify: `js/app/eucharist-rite.js`(구간 `EUCHARIST_RITE`), `tests/unit/eucharist-rite.test.js`, `tests/unit/eucharist-rite.data.test.js`

**Interfaces:**
- Consumes: A6의 `special`, B4의 `buildEucharistRite`.
- Produces: `buildEucharistRite`가 그날의 전례일이 특별절기 예식의 `days`에 있으면 설계 §6-2의 표대로 조립한다. 규칙은 표 하나(`SPECIAL_JOINS`)에 둔다: 예식 id마다 `before`(개회예식 앞에 싣는다), `startAt`(일반 예식문을 이어 갈 소제목), `omit`(뺄 소제목), `insertAfter`(소제목 뒤에 넣을 예식 소제목들), `endAfter`(그 소제목 뒤에서 끝), `only`(예식만). 부활밤의 성찬의 전례 part는 특정문처럼 쓴다. 특별절기 예식 안의 본기도와 성서독서 소제목은 그날의 본기도와 독서 블록으로 채운다. 성지주일의 해 라벨(`refs.label`, 성지축복 복음 본문 앞의 「가해」 등)은 그해의 것만 싣는다. 성 금요일 십자가 경배는 `choice`(param `veneration`). 사순절의 죄의 고백 choice는 「죄의 고백」, 「십계명」, 「참회연도」(참회연도는 `litanies`의 `penitential`). 사순절의 1형식 개회예식 첫머리에 choice(param `litany`, 「통상」, 「대연도」)를 두고, 대연도면 정심기도와 죄의 고백 소제목 대신 `great`의 `items` 앞쪽 `end`개(`items.slice(0, end)`, 마지막이 「⦿ 아멘」)를 싣고 교회와 세상을 위한 기도를 뺀다(설계 §6-2). 부활밤 구약 독서는 `lesson` 일곱 가운데 하나를 고르는 번호 choice(param `vigil`, `titles` 「1」-「7」, 접근 가능한 이름은 「1) 천지창조」처럼 제목)이고, 고른 `lesson`의 제목과 출처를 소제목 줄로, 그 뒤에 본문과 본기도를 싣는다.

- [ ] **Step 1: 테스트 작성**(실데이터)
  - `candlemas precedes opening` — 2027-02-02 블록에서 양초축복 예식이 개회예식 part보다 앞이고 입당이 있다
  - `ash wednesday omits confession and creed` — 2027-02-10 죄의 고백, 신앙고백, 교회와 세상을 위한 기도 소제목이 없고, 설교 뒤에 재 축복, 참회연도, 그 뒤 평화의 인사
  - `palm sunday starts with palm blessing` — 2027-03-21(가해) 첫 내용이 성지축복이고 개회예식 part가 없으며 성지축복 복음은 가해의 것 하나
  - `maundy thursday ends after stripping of the altar` — 2027-03-25 신앙고백, 평화의 인사, 축복기도, 파송예식이 없고 마지막 소제목이 성체보존
  - `good friday is the passion rite only` — 2027-03-26 형식 choice가 없고 장엄기도가 있다
  - `easter vigil continues at the peace` — 2027-03-27 부활밤 후보에서 세례언약 갱신 뒤 평화의 인사, 감사서문 특송 자리에 부활밤의 글
  - `lent confession choice has three` — 사순절 평일 1형식의 죄의 고백 choice `titles`가 셋
  - `great litany replaces opening in lent` — 사순절 평일에 litany=2이면 정심기도와 죄의 고백이 없고 대연도의 마지막 줄이 「아멘」, 교회와 세상을 위한 기도가 없다. 연중 평일에는 litany choice가 없다
  - `vigil lessons are chips` — 부활밤에 vigil choice의 `titles`가 일곱이고 vigil=4이면 소제목 줄이 「4) 홍해를 건넘」
- [ ] **Step 2: 실패 확인** — `node --test tests/unit/eucharist-rite.data.test.js` / Expected: FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — `node --test tests/unit/eucharist-rite.test.js tests/unit/eucharist-rite.data.test.js && npm run typecheck` / Expected: PASS
- [ ] **Step 5: 커밋** — `feat: 특별절기 예식을 감사성찬례 예식문에 붙이기`

### Task B5: 설정 「감사성찬례」

**Files:**
- Modify: `js/app/storage.js`(61행 옆 `EUCHARIST_BODY_KEY`, `loadEucharistBody`, `saveEucharistBody`, 내보내기 934행), `js/sync/store-v2.js`(28-43행 키, 296-312행 빈 문서), `js/types.d.ts`(`SettingKey`에 `eucharistBody`, `EucharistBody = "readings" | "rite"`), `js/app/settings-ui.js`(1624행 「성무일과」 줄 위), `docs/architecture.md` §5 키 목록(설정 15종)
- Test: `tests/unit/storage.test.js`, `tests/unit/store-v2.test.js`, `tests/unit/settings-ui.test.js`

**Interfaces:**
- Produces: `loadEucharistBody(): EucharistBody`(저장 값이 `OFFICE_BODIES`의 자기 키가 아니면 `"readings"`), `saveEucharistBody(body)`(동기화 `saveSetting("eucharistBody", body)`와 업로드 예약). 설정 줄은 `makeSegmentRow({ labelText: "감사성찬례", value: loadEucharistBody(), options: [["readings","독서만"],["rite","예식문 전체"]], onChange })`, 바꾸면 전례독서 화면에서 `redrawThenAnnounce("감사성찬례는 {label}", true)`.

- [ ] **Step 1: 테스트 작성** — `loadEucharistBody defaults to readings and rejects constructor`, `saveEucharistBody syncs eucharistBody`, store-v2 `round-trips bible-eucharist-body`, settings-ui `eucharist row precedes office row`
- [ ] **Step 2: 실패 확인** — `node --test tests/unit/storage.test.js tests/unit/store-v2.test.js tests/unit/settings-ui.test.js` / Expected: FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — 같은 명령과 `npm run typecheck` / Expected: PASS
- [ ] **Step 5: 커밋** — `feat: 설정에 감사성찬례 예식문 줄`

### Task B6: 주소

**Files:**
- Modify: `js/app/routing.js`(329행 `rite`, 고른 값 읽기, `drawnSettings`와 `redrawIfSyncedSettingsChanged` 645-683행에 `eucharistBody`), `js/app/lectionary.js`(`hrefFor` 1143, `withPick` 1158, `lectionaryTabs` 1067, `officeQuery`), `js/app/masked-address.js`(`PICK_KEYS`에 `rite`와 고른 값 이름), `js/types.d.ts`(`LectionaryRoute`에 `eucharistPicks`)
- Test: `tests/unit/routing.test.js`(171, 174행의 「`rite` 없음」 단언을 바꾼다), `tests/unit/lectionary.test.js`

**Interfaces:**
- Produces: `parsePath`가 감사성찬례 탭(`office` 없음)에서 `rite: true`와 `eucharistPicks: EucharistPicks`를 낸다. `rite=1`이 없으면 고른 값을 읽지 않는다. `eucharistQuery(picks: EucharistPicks): string`(고른 값을 위 이름 차례로, 처음 값은 빼고).
- 감사성찬례 탭의 링크(`lectionaryTabs`)는 `loadEucharistBody() === "rite"`이면 `?rite=1`. `hrefFor`와 `withPick`은 지금 주소의 `rite`와 고른 값을 지킨다. `stepHref`, 「오늘」, 내려오는 달력은 감사성찬례의 고른 값과 `rite`를 넘기지 않는다(설정의 형식으로 연다).

- [ ] **Step 1: 테스트 작성** — routing `eucharist tab reads rite and picks`(`/lectionary/2026-12-20?rite=1&form=2&ep=3` → `rite: true`, `eucharistPicks: {form: 2, ep: 3}`), `eucharist picks ignored without rite`; lectionary `hrefFor keeps rite and rite picks`, `stepHref drops eucharist picks`, `eucharist tab link follows setting`
- [ ] **Step 2: 실패 확인** — `node --test tests/unit/routing.test.js tests/unit/lectionary.test.js` / Expected: FAIL
- [ ] **Step 3: 구현**
- [ ] **Step 4: 통과 확인** — 같은 명령과 `npm run typecheck` / Expected: PASS
- [ ] **Step 5: 커밋** — `feat: 감사성찬례 예식문의 주소`

### Task B7: 예식문 그리기와 접기

**Files:**
- Modify: `js/app/lectionary.js`(`commit` 3188행, `buildRiteBody` 3030행, `RITE_MARK_SHAPE` 277행과 `RITE_ROLE` 274행, `riteSlots` 2975행, `renderLectionaryView`), `css/style.css`(`.rite-mark--dagger`, 본문 안 ✠, `.rite-part`와 접기 단추), `sw.js`(미리 받기 목록), `js/app/routing.js`(`loadCalendarView` 580-582, `loadLectionaryView` 583-585의 `Promise.all`), `docs/topics/liturgical.md`(소유 코드)
- Test: `tests/unit/sw.test.js`(불변식), e2e는 B9

**Interfaces:**
- Consumes: B4의 `buildEucharistRite`, `preloadEucharistRite`, B3의 `eucharistDayOf`, `riteAvailable`, B6의 `eucharistPicks`.
- Produces: `commit`이 `rite`이고 `riteAvailable`이면 제목 영역, 전례독서 목록, 독서 카드는 그대로 그리고, 본기도와 독서 자리에 `buildRiteBody` 결과를 넣는다. 데이터를 받지 못하면 `emptyState`와 `buildReloadButton`.
- 그리기 규칙: 데이터의 `heading` 항목(성찬기도 양식 안의 「거룩하시다 Sanctus」)은 `section` 블록처럼 소제목으로 그린다. `part`는 `<section class="rite-part">`의 머리 줄(붉은 큰 제목, 오른쪽 끝 단추 `aria-expanded`, `aria-controls`, 이름 「{제목} 접기」/「{제목} 펼치기」). 접은 상태는 모듈 변수에 날짜와 함께 두고, 같은 날짜로 다시 그리면 유지, 날짜나 형식이 바뀌면 비운다. `celebrant`는 †를 글자로(`.rite-mark--dagger`), 스크린 리더에는 「집전자」. 본문 안 ✠는 `aria-hidden` 글자와 `.sr-only` 「십자 성호」. `eureading`은 `buildReadingSection(slot, chapters, { bare: true })`와 알리는 말 줄(○), 복음의 알리는 말은 † 줄에 `evangelist`를 넣은 글. `eupsalm`은 그날 시편을 `bare`로, 영광송은 끝에 한 번.
- 복사: `bindCopyAttribution`의 `bailoutSelector`에 `.rite-part-head`를 더한다.
- 오프라인 저장은 데이터의 `bible-sizes.json`이 `lectionary/eucharist-rite.json`을 담으면 저절로 대상이 된다(`offline-save.js`의 `groupOf`). 앱은 바꾸지 않는다.

- [ ] **Step 1: sw 불변식 테스트가 새 모듈을 요구하는지 확인** — `node --test tests/unit/sw.test.js` / Expected: `eucharist-rite.js`를 가져오기 시작하면 FAIL
- [ ] **Step 2: 그리기, CSS, `sw.js`, `Promise.all` 두 곳, 소유 코드 줄을 쓴다**
- [ ] **Step 3: 확인** — `node --test tests/unit/*.test.js && npm run typecheck` / Expected: PASS
- [ ] **Step 4: 화면 확인** — 8091 포트로 띄워 `/lectionary/2026-12-20?rite=1`과 `?rite=1&form=2`를 헤드리스 Chromium 390px와 320px로 찍는다(통계 차단 주소는 conftest에서 가져온다). 기호의 크기와 접기 단추가 제목 끝에 있는지 본다
- [ ] **Step 5: 커밋** — `feat: 감사성찬례 예식문을 그리고 부마다 접기`

### Task B8: 그날의 스위치와 ⓘ

**Files:**
- Modify: `js/app/lectionary.js`(`buildHeader` 2129행에 `.lect-head-row`, `buildOfficeInfo` 2073행을 패널 id와 글을 받는 함수로, `renderLectionaryView`의 `history.state`), `css/style.css`

**Interfaces:**
- Produces: 제목 줄 오른쪽 끝에 「예식문」 라벨, ⓘ 단추, 스위치(`input.switch-input[type=checkbox][role=switch]`와 `.switch-track`, `.switch-thumb`, 설정 화면과 같은 DOM, Enter로도 켜고 끈다). 라벨과 스위치를 감싼 자리가 44px. 처음 상태는 지금 형식(주소, 없으면 설정). 누르면 주소의 `rite`와 고른 값을 `history.replaceState`로 바꾸고 보던 자리에서 다시 그린다(`startsFromTop`이 이 경우 맨 위로 가지 않게). `riteAvailable`이 false면 스위치와 ⓘ를 두지 않는다.
- 설정을 따라 연 기록: `history.state.eucharistBody`(그때의 설정, 받은 링크면 null). 설정이 바뀌면 설정을 따라 연 기록만 새 설정으로 다시 그린다(`officeBodyOf`와 같은 규칙). 스위치를 누른 기록은 null로 둔다.
- ⓘ 패널 id는 `lect-eucharist-info`. 글은 사용자가 고른 문구, 예식문일 때 기호 설명(† 집전자, ○ 인도자, ⦿ ● 회중, ✠ 십자 성호).

- [ ] **Step 1: ⓘ 문구 2-3안을 사용자에게 보이고 고르게 한다**
- [ ] **Step 2: 구현**
- [ ] **Step 3: 확인** — `node --test tests/unit/*.test.js && npm run typecheck` / Expected: PASS
- [ ] **Step 4: 커밋** — `feat: 감사성찬례 탭의 그날 예식문 스위치와 ⓘ`

### Task B9: e2e, 문서, PR

**Files:**
- Create: `tests/e2e/test_eucharist_rite.py`
- Modify: `tests/e2e/test_office_rite.py`(64-90행 감사성찬례 탭 링크, 600-607행 「감사성찬례 탭에는 ⓘ 없음」), `tests/e2e/test_settings.py`(56-62행 줄 차례, 84행), `docs/topics/liturgical.md`(「지금 동작」에 감사성찬례 예식문 절), ADR-086(상태 「구현 완료」), `docs/architecture.md`(모듈 표에 `eucharist-rite.js`), `docs/roadmap.md`(「지금」의 줄을 지운다), 원장(`docs/changes/`에 구현 PR의 날짜로 `eucharist-rite.md`)

- [ ] **Step 1: e2e 작성**(`test_office_rite.py`의 도우미를 본뜬다, `RITE_FILE = "**/data/lectionary/eucharist-rite.json"`)
  - `test_setting_opens_rite` — 설정 「예식문 전체」면 감사성찬례 탭이 예식문, 주소에 `rite=1`
  - `test_switch_is_per_day` — 「독서만」 설정에서 스위치를 켜면 예식문, 방문 기록 길이가 그대로, ›로 다음 날은 독서만. `?rite=1&form=2&ep=3`으로 연 뒤 ›도 설정의 형식과 처음 값(Review Focus 3)
  - `test_switch_candidate_keeps_rite` — 2026-12-25 예식문에서 전례독서 목록의 다른 감사성찬례를 눌러도 예식문과 `form=2`가 남는다
  - `test_form_chip_and_ep_chip` — 2형식 칩, 성찬기도 3양식 칩을 누르면 보던 자리에서 바뀌고 주소에 `form=2`, `ep=3`
  - `test_collapse_part` — 「말씀의 전례 접기」를 누르면 그 부의 글이 숨고 `aria-expanded="false"`, 본기도 번호를 바꿔도 유지, ›로 옮기면 펼쳐짐
  - `test_no_switch_on_holy_saturday` — 2027-03-27 성 토요일(낮) `?rite=1`이 독서만이고 스위치가 없다
  - `test_special_rites` — 2027-03-21(성지주일) 예식문이 「성지聖枝축복」으로 시작하고 개회예식이 없다, 2027-03-26(성 금요일)에 「장엄기도」가 있고 형식 칩이 없다
  - `test_info_legend` — ⓘ를 누르면 예식문일 때 기호 설명 넷
  - `test_mobile_320` — 320px에서 제목 줄의 스위치와 긴 전례일 이름이 겹치지 않는다
- [ ] **Step 2: 실행** — 작업 폴더용 사본에서 `pyenv exec python -m pytest <사본>/test_eucharist_rite.py <사본>/test_office_rite.py <사본>/test_settings.py -v` / Expected: PASS(시작 전에 걸리는 시간을 알린다)
- [ ] **Step 3: 문서와 원장을 쓰고 커밋, push, PR**(메시지와 PR 본문을 먼저 보인다). PR 뒤 구현 규모가 크므로 `/code-review xhigh --fix`
- [ ] **Step 4: dev 배포 뒤 실제 아이폰에서 확인을 부탁한다**(설정의 버전 두 줄과 함께)
