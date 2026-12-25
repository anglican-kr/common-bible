---
pr: 1230
date: 2026-12-25
branch: fix/1221-quote-break
title: "fix: 따옴표가 안의 글과 다른 줄로 떨어지지 않게"
---

## 요약

아이폰의 Safari(dev 3.0.0.107)가 12월 25일 감사성찬례 예식문의 "기원송가" 안내에서 공백 뒤의 여는 따옴표 다음에서 줄을 바꿔, 따옴표가 줄 끝에 혼자 남고 "영광송’은"이 다음 줄로 내려갔다(#1221). 운문에만 쓰던 따옴표 묶음(`helpers.js`의 `wrapQuoteRuns`, ADR-053 §2)을 따옴표가 든 모든 글로 넓히고, 묶음이 검색 강조와 어절 주석의 경계를 넘어 찾게 했다(known-issues §81 해소). ADR-053 §2, §3을 제자리에서 고쳤다.

## 확정 · 근거

- **원인.** 확인한 것: 원문의 글자는 U+2018, U+2019이고 여는 따옴표 앞에 공백이 있다. Chromium에서는 재현되지 않는다. 예식문의 따옴표가 든 53개 문단을 폭 120-420px, `lang="ko"`와 없음, `word-break: keep-all`의 있고 없음, `overflow-wrap: anywhere`의 있고 없음, 고딕과 명조로 그려 여는 따옴표 뒤와 닫는 따옴표 앞의 6,700곳을 쟀더니 줄이 바뀐 곳이 0곳이다. 따옴표 뒤에 U+200B를 넣은 대조군에서는 487곳이 잡혀 측정은 맞다. 앱 화면(12월 25일 예식문, 요한 11장, 에제키엘 25장)도 폭 390px과 320px, 글자 18px과 24px, 시스템 글꼴과 KoPub에서 0곳이다. 추정: 운문에서 같은 일이 있었고(2026-11-24, known-issues §79, Chromium과 WebKitGTK 2.52에서도 재현되지 않음) 유니코드 줄바꿈 규칙(LB15a, LB19)은 이 자리를 막으므로, 아이폰의 WebKit이 한국어 사이 따옴표의 줄바꿈 자리를 규칙과 다르게 본다. `keep-all`과의 관계는 이 PC에서 WebKit이 돌지 않아 확인하지 못했다.
- **기존 도우미가 막지 못한 까닭.** 따옴표 묶음(`helpers.js`의 `wrapQuoteRuns`)은 운문 행(`.verse.verse-poetry`)만 골라, 장 화면과 전례독서의 성서 본문, 북마크 모아 읽기, 인용 시트에서만 불렸다(known-issues §79). 예식문의 안내(`lectionary.js`의 `buildRiteRubric`)와 행에서는 불리지 않았고, 불렀어도 안내는 운문 행이 아니라 고르지 않았다. 검색 강조나 어절 주석이 따옴표 옆을 감싸면 운문에서도 묶지 못했다(known-issues §81).
- **고른 방법: 줄바꿈하지 않는 상자(`.quote-run`, `white-space: nowrap`)로 따옴표와 옆 글자를 묶는다.** 상자는 엔진이 줄바꿈 자리를 어떻게 보든 그 안에서 줄을 바꾸지 않는다. 운문에서 아이폰으로 확인된 방법이다(known-issues §79). 글자를 바꾸지 않으므로 복사, 공유, 검색 색인, 검색어 강조, 스크린 리더의 글, 주소에 보이지 않는 글자가 섞이지 않는다.
  - 견준 방법 1, 보이지 않는 글자(낱말 잇기 문자 U+2060): 버렸다. 글자로 막는 방법은 엔진마다 결과가 다르다(ADR-053 「검토한 대안」, ◯ 앞의 줄바꿈 없는 공백을 Safari가 무시했다). 또 화면의 글이 바뀌어, 브라우저가 복사하는 예식문 글, 페이지 안 찾기, 검색어 강조의 위치 계산에서 경로마다 지워야 한다.
  - 견준 방법 2, 따옴표 안의 글 전체를 상자로: 버렸다. 긴 인용은 한 줄보다 길어 넘친다. 상자는 따옴표와 옆 글자만 담고(두 글자 낱말은 따옴표째), 긴 낱말은 상자 밖에서 끊긴다.
- **도우미.** `wrapQuoteRuns(root, lines)`가 줄마다 글자 조각을 이어 읽고(`quoteRunPieces`), 묶음의 자리를 조각 위에 놓는다(`quoteRunPlan`, 유닛 시험). 검색 강조는 글자처럼 이어 읽어 따옴표 옆에서 둘로 나누고(`search-highlight--cut-*`), 강조의 첫 글자나 마지막 글자에서 묶음이 끝나면 강조를 통째로 담는다. 어절 주석은 한 글자로 보아 통째로 담고, 묶음 안에서도 주석의 글은 줄을 바꿀 수 있다(`.quote-run .note-anchor`). 그래서 공백이 든 주석도, 긴 주석도 넘치지 않는다. 다른 요소(단추, 칩, 화면에 없는 읽기 글, 줄머리의 U+2060, 절 번호, ¶, ◯, 내어 쓴 따옴표)에서는 묶음을 끊고, 그 요소 안의 글은 따로 된 줄로 본다. 발췌가 잃은 따옴표를 덧붙인 것(`fillMissingQuotes`)도 산문에서 옆 글자와 묶는다(전에는 운문의 닫는 따옴표만).
- **곧은 따옴표와 괄호류.** 곧은 따옴표(`'`, `"`)는 전부터 묶음의 대상이다(`quoteRuns`). 성서 본문에는 없고(데이터 저장소 `tests/test_quotes.py`), 전례 데이터(`lectionary/`)에는 곧은 큰따옴표 여섯 곳과 작은따옴표 세 곳뿐이다("Apostles' Creed" 등). 괄호(`(`, `)`, `[`, `]`)는 넓히지 않았다. 유니코드 규칙의 괄호 규칙(LB13, LB14)은 2023년에 바뀐 동아시아 문맥의 예외(LB19a)가 없는 규칙이고, 괄호가 줄 끝에 남은 보고가 없다. 낫표(「」)는 데이터의 설명 칸에만 있고 화면에 그리지 않는다.
- **그리는 곳과 고친 곳**(구현하며 정함).

| 그리는 곳 | 코드 | 고침 |
| --- | --- | --- |
| 성서 본문의 절(장 화면, 전례독서의 독서와 시편) | `views.js` `appendVersesWithAids` | 운문만 묶던 것을 산문까지(`wrapQuoteRuns`의 기본 줄이 `.verse`) |
| 북마크 모아 읽기 | `bookmark-read.js` | 같음 |
| 인용 시트의 본문 | `citations.js` `_renderVerses` | 같음 |
| 장 화면의 검색어 강조(`?hl=`) | `views.js`, `search.js` `highlightTextNodes` | 강조를 나눠 묶음 |
| 시편 표제 | `views.js` | 묶음 |
| 어절 주석 풍선 | `citations.js` `openNoteTooltip` | 묶음 |
| 예식문의 안내(감사성찬례, 성무일과, 특정문 시트) | `lectionary.js` `buildRiteRubric` | 묶음. 번호 단추 위와 본기도 대신의 안내도 이 함수로 |
| 예식문의 인쇄된 행과 송가의 절 | `lectionary.js` `buildRiteLine`, `buildRiteBody`의 `verses` | 묶음(◯ 상자보다 먼저) |
| 본기도 | `lectionary.js` `buildCollects` | 묶음(지금 데이터에 따옴표 없음) |
| 성서와 전례시편 검색 결과의 글 | `search.js` `buildSnippet` | 강조를 나눠 묶음 |
| 전례 검색의 찾은 줄 | `search.js` `fillLectRow` | 묶음(지금 데이터에 따옴표 없음) |
| 홈의 북마크 미리보기 | `home.js` `buildBookmarks` | 고치지 않음. 한 줄에서 말줄임표로 끝나 줄을 바꾸지 않는다 |
| 머리의 제목과 칩(`buildHeader`, `buildOfficeHeader`, `buildChoices`) | `lectionary.js` | 고치지 않음. 다른 작업(#1216)이 고치는 곳이고 데이터의 따옴표가 없다 |

- **시편과 송가.** 운문의 묶음은 전과 같은 규칙이라 반절 줄과 들여쓰기, 내어 쓴 첫 따옴표, ◯ 상자의 차례는 그대로다. `test_poetry_wrap.py`와 `test_added_quotes.py`가 통과한다.

## 검증

- 유닛: `node --test tests/unit/*.test.js` 3,652개 통과(`helpers.test.js`에 `quoteRunPlan` 넷). `npm run typecheck` 통과.
- 새 e2e `tests/e2e/test_quote_break.py` 8개 통과: 기원송가 안내의 따옴표마다 옆 글자와 한 상자이고 폭 150-360px에서 같은 줄, 안내를 골라 얻는 글과 접근성 트리의 글이 화면의 글과 같고 U+2060과 U+200B가 없음, "아겔다마"로 연 사도행전 1:19에서 강조가 "아", "겔다", "마"로 나뉘어 양쪽 따옴표가 묶이고 장 화면의 복사 글이 그대로, 검색 결과의 글도 같음, 폭 320px에 글자 24px에서 상자가 화면 밖으로 넘치지 않음(예식문, 사도행전 1장), 유다 1:14의 강조에 빈 강조가 남지 않음, 요한 2:4의 공백 든 주석 앞 따옴표가 묶임. 변이 검사: 안내의 호출과 강조 넘어 읽기를 빼면 넷이 실패한다.
- 관련 e2e 12개 파일(`test_added_quotes`, `test_bookmark_read`, `test_cite_sheet`, `test_copy`, `test_eucharist_rite`, `test_lectionary_cites`, `test_lectionary_view`, `test_note_tooltip`, `test_office_readings`, `test_office_rite`, `test_poetry_wrap`, `test_search`): PR 전 리뷰를 반영하고 `origin/release/3.0`을 합친 트리에서 `test_quote_break.py`와 함께 553개 가운데 551개 통과(처음 돌렸을 때는 545개 가운데 542개). 실패한 것은 이 변경과 상관없다. `test_lectionary_view.py`의 `test_parish_redraw_waits_for_a_window_opened_from_the_settings_popover`와 `test_note_tooltip.py`의 `test_tab_walks_through_the_parallel_tooltip_after_its_anchor`는 고치기 전 트리(`origin/release/3.0` df796764)에서도 실패하고, `test_copy.py`의 `test_psalm_pure_poetry_verse_tap_again_deselects_all_parts`는 절 선택 막대가 누름을 가로채는 가끔의 실패다(이 트리에서 다시 두 번 통과, 고치기 전 트리에서 한 번 실패).
- 그림(`common-bible-newdesign/quote-break.png`): 이 PC의 Chromium이 줄을 바꾸지 않으므로, 따옴표 옆에 U+200B를 넣어 Safari처럼 줄을 바꿀 수 있게 한 화면으로 견줬다. 고치기 전에는 기원송가 안내(390px과 320px, 24px), 요한 11:4(390px), 루가 2:10(320px)에서 따옴표가 줄 끝에 남고, 고친 뒤에는 같은 조건에서 0곳이다.
- 실제 아이폰의 Safari에서는 확인하지 못했다(사용자에게 부탁한다).

## PR 전 리뷰

superpowers `requesting-code-review` 한 번(Opus). 지적을 모두 고쳤다.

- 강조가 어절 주석 하나를 감싸고 그 앞에 여는 따옴표가 있으면 빈 강조(폭 2px의 띠)가 남았다(유다 1:14를 "주님께서"로 열 때). 묶음이 강조의 첫 글자나 마지막 글자에서 끝나면 강조를 통째로 담고, 주석 요소도 강조 안인지 본다. e2e를 더했다.
- 공백이 든 어절 주석 옆의 따옴표가 묶이지 않았다(요한 2:4, 여호 7:19, 마태 9:27, 루가 9:54). 주석을 공백과 상관없이 통째로 담고 묶음 안에서는 줄을 바꿀 수 있게 했다. e2e를 더했다.
- 반절 자르기(`lectionary.js`의 `cutLineText`)가 여러 노드로 된 묶음 밖으로 올라가 묶음의 앞부분을 잘못된 쪽에 둘 수 있었다(지금 반절 경계 32곳에는 그런 곳이 없다). ◯ 상자와 같이 막았다.
- 덧붙인 따옴표가 산문에서 묶이지 않았다. 여는 따옴표는 첫 글자와, 닫는 따옴표는 마지막 글자와 묶는다. `test_added_quotes.py`의 ¶ 뒤 시험을 묶음을 건너 보게 고쳤다.

## 갱신한 문서

- `docs/decisions/053-poetry-line-wrap.md`: §2, §3에 따옴표 묶음의 범위(따옴표가 든 모든 글)와 검색 강조, 어절 주석을 더하고, 「검토한 대안」에 보이지 않는 글자, 인용 전체 묶기, 운문에만 두기를 더함
- `docs/topics/design-system.md`: 「지금 동작」의 따옴표 묶음 범위, known-issues §81 해소
- `docs/known-issues.md`: §81 해소

## 리뷰 반영

1회차 — `/code-review high --fix --include-pre-existing`: important 지적 없음. 고친 것이 없어 회차를 끝냈다.

`origin/release/3.0`(d8a2ae35)을 다시 합친 뒤: 이 PR의 코드는 바뀌지 않아 리뷰 회차를 더하지 않았다. 유닛 3,674개, 타입 검사, `test_quote_break.py`와 `test_eucharist_rite.py` 43개가 통과했다. 새로 들어온 화면(전례독서 머리의 날 줄, 통계 화면의 문장)에는 따옴표 든 데이터가 없어 그리는 곳의 표는 그대로다.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
