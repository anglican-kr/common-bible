---
pr: 1222
date: 2026-12-25
branch: feat/938-stats-epigraph
title: "feat: 독서 통계 「성서 읽기」 묶음에 문장 (anglican-kr/common-bible#938)"
---

## 요약

독서 통계 화면(ADR-102 §1, #1203)의 「성서 읽기」 묶음에서 묶음 이름과 그림 카드 사이에 문장 「성서 읽기는 하느님 앞에 선 우리를 드러내는 여정입니다.」를 넣었다(사용자 결정 2026-12-25). 묶음 이름은 그대로다.

## 확정 · 근거

- 문장과 자리는 사용자가 정했다(2026-12-25). 처음 받은 「독서는 …」 대신, PM이 낸 문구 가운데 2번인 「성서 읽기는 …」을 골랐다. 묶음 이름 「성서 읽기」 바로 아래에서 같은 말로 시작해 위아래가 겹친다는 점을 알고 고른 것이다. 화면 글이라 낫표 없이 그대로 쓴다.
- 아래는 PM의 기본값이고 사용자 확인을 기다린다.
  - 제목이 아니라 문단(`p.stats-epigraph`)이다. 묶음(`section`)의 이름은 여전히 「성서 읽기」이고, 스크린 리더는 묶음 이름 다음에 이 문장을 읽는다.
  - 글자는 묶음 이름(`--font-xs`)보다 한 단계 큰 `--font-sm`, 색은 보조 색(`--text-secondary`), 글꼴은 화면 전체의 UI 글꼴(`.stats-view`에서 물려받는다)이다. 왼쪽 여백은 묶음 이름과 같고(`--space-4`, 360px 미만은 `--space-3`), 그림 카드와의 간격은 묶음 이름과 카드 사이의 지금 간격(`--space-2`)을 그대로 둔다.
  - 좁은 화면에서는 낱말 단위로 접는다(`word-break: keep-all`, 앱의 여러 줄 글이 쓰는 관례). 아주 긴 낱말에 대비해 `overflow-wrap: anywhere`를 함께 둔다.
  - 끝 낱말 하나만 둘째 줄에 남지 않게 `text-wrap: pretty`를 둔다. 390px에서 「성서 읽기는 하느님 앞에 선 우리를 / 드러내는 여정입니다.」로 나뉜다. 지원은 iOS Safari 26 이상과 Chrome 117 이상이고, 지원하지 않는 브라우저(Firefox 등)는 「여정입니다.」만 남는 보통의 줄바꿈이라 잃는 것이 없다. `text-wrap: balance`(iOS 17.5 이상, 홈 인사말이 쓴다)는 두 줄을 거의 같은 길이로 나눠 「… 앞에 / 선 우리를 …」에서 끊겨 고르지 않았다.
  - 그림을 받지 못했을 때와 완독 직후를 포함해 늘 보인다. 문장은 화면을 만들 때 한 번 넣고 상태에 따라 숨기지 않는다.
- 실제 아이폰의 UI 글꼴은 시스템 글꼴(Apple SD Gothic Neo)이라 줄이 나뉘는 자리가 그림과 다를 수 있다. 사용자의 실기기 확인을 기다린다.
- 비교 그림: `common-bible-newdesign/stats-epigraph.png`(저장소 밖). 390px 라이트와 다크, 320px 가장 큰 글자에서 지금, `--font-sm`, `--font-sm`과 `text-wrap: pretty`, `--font-base`를 비교한다. 시험 기계의 본고딕에서 `--font-sm`은 390px, 375px, 360px 모두 한 줄에 들어가지 않는다(390px에서 필요한 폭 354px, 쓸 수 있는 폭 326px). 그래서 「여정입니다.」만 둘째 줄에 남는다. 320px 가장 큰 글자에서는 두 줄이다. 그림의 셋째 줄이 `text-wrap: pretty`를 넣은 모양이다.
- 6단계(#1211)가 같은 파일을 고치고 있어 묶음을 만드는 줄(묶음 이름과 `section`)과 새 CSS 규칙만 더했다.
- 같은 판에서 새로 만든 화면을 다듬은 것이라 릴리스 노트에는 따로 쓰지 않는다.

## 검증

- e2e(`pyenv exec python -m pytest`, 작업 폴더 서버 8094): 새 시험 `test_the_epigraph_sits_between_the_heading_and_the_picture_and_fits_320px`(320px, 가장 큰 글자, 그림 목록을 받지 못한 상태에서 문단의 글, 앞뒤가 묶음 이름과 그림 카드인지, 두 줄 이상으로 접히고 화면과 문단 모두 옆으로 넘치지 않는지, 계산된 `text-wrap-style`이 `pretty`인지) 통과. `test_reading_stats.py` 17개 통과.
- 화면 글의 한글은 모두 `UI_CHARS`에 이미 있다(`node tests/unit/ui-chars.js`로 확인).
- 유닛과 타입 검사는 CI에 맡긴다.

## 갱신한 문서

- `docs/topics/bookmark.md`: 독서 통계 화면의 구성에 문장.
- `DESIGN.md`: 「독서 통계」 부품에 `.stats-epigraph`의 글자, 색, 여백, 줄바꿈.

## 리뷰 반영

PR 뒤 리뷰(`/code-review high --fix --include-pre-existing`) 1회차, important 0. 고친 것 없음.

문구를 「성서 읽기는 …」으로 바꾸고 `text-wrap: pretty`를 더한 뒤 2회차, important 0. 고친 것 없음. 화면 글과 요소 하나의 변경이라 그 회차로 마쳤다.
