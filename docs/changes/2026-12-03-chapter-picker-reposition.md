---
date: 2026-12-03
branch: fix/chapter-picker-reposition
pr: 783
title: "fix: 장 고르기 판이 상단 바의 높이를 따라가게"
---

## 요약

작은 화면의 장 고르기 판(ADR-062 §6)이 열린 채 창 크기는 그대로이고 상단 바의 높이만 바뀌면, 판이 제자리에 남아 상단 바와 겹치거나 떨어지고 밀려난 본문도 판 맨 아래 구분선에서 떨어졌다(known-issues §98). 달력이 같은 문제를 고친 방법(known-issues §83, calendar.js `ensurePicker`)대로 판이 열린 동안 상단 바(`#sticky-group`)를 ResizeObserver로 지켜 자리와 밀어 낸 길이를 다시 잡고, 판이 닫히면 지켜보기를 멈춘다(views.js `ensureChapterPicker`).

## 확정 · 근거

- **먼저 어긋나는지 확인했다.** Chromium, 휴대폰 모드(390×844, 320×568), `/gen/1`에서 판을 열고 상단 바의 높이만 바꿔 판의 위 끝과 상단 바 첫째 줄(`#app-header`)의 아래 끝을 쟀다. 고치기 전의 값은 두 화면 크기에서 같았다.

  | 바꾼 것 | 상단 바의 아래 끝 | 판의 위 끝 | 본문 위 끝과 구분선의 차이 |
  | --- | --- | --- | --- |
  | 처음 | 60.05px | 60px | 0 |
  | 글자 크기 22px(`applyFontSize`와 같은 처리) | 66.94px | 60px(6.9px 겹침) | 6.9px |
  | 글자 크기 13px | 51.42px | 60px(8.6px 벌어짐) | 390×844는 0, 320×568은 -8.6px |
  | 상태 표시줄 높이 47px(`#sticky-group`의 위 여백) | 107.05px | 60px(47px 겹침) | 47px |
  | 제목을 억지로 두 줄로 꺾음 | 78.69px | 60px(18.6px 겹침) | 18.6px |

  어느 경우에도 창 크기 알림(`resize`)은 오지 않았다. 고친 뒤에는 판의 위 끝이 상단 바의 아래 끝을 내림한 자리(66, 51, 107, 78px)이고 차이는 모두 0이다.
- **실제로 일어나는 경우**: 다른 기기에서 동기화한 글자 크기는 판이 열린 채 적용된다(settings-ui.js `applyFontSize`). 작은 화면에서 설정은 탭 바의 설정 탭으로 여는 다른 화면이라, 이 기기에서 글자 크기를 바꾸는 동안에는 판이 닫혀 있다. 상태 표시줄 높이와 두 줄 제목은 값을 넣어 흉내 냈다. 제목은 지금 한 줄로 자르므로(말줄임표) 두 줄 제목은 검사에 넣지 않았다.
- **닫을 때 멈추는 것**: 지켜보기 처리도 판이 열려 있을 때만 자리를 잡으므로, 멈추지 않아도 겉으로 달라지는 것은 없다. e2e로는 구별되지 않아 유닛이 멈추는 것을 본다.

## 검증

- 고치기 전에 새 e2e `test_navigation.py::test_chapter_picker_follows_the_top_bar_when_only_the_bar_changes`(390, 320 두 경우)가 실패했다(`assert 6.9375 <= 1`, 판의 위 끝 60px, 상단 바 66.94px). 고친 뒤 통과했다.
- 변이 검사: 여는 때의 지켜보기 시작(`observe`)을 빼면 위 e2e 두 건과 새 유닛이 실패하고, 닫는 때의 멈춤(`disconnect`)을 빼면 새 유닛이 실패한다. 되돌린 뒤 통과했다.
- e2e `test_navigation.py`와 `test_top_bar.py` 전체 117건 통과(Chromium).
- 유닛 `node --test tests/unit/*.test.js` 2268건 통과, `npm run typecheck` 통과.
- 실제 아이폰에서는 보지 않았다.

## 갱신한 문서

- `docs/topics/routing.md` — 「지금 동작」의 장 고르기 판에 상단 바를 지켜 다시 재는 것을 더하고, known-issues §98 절에 해소 기록을 적었다.
- `docs/known-issues.md` — §98을 해소로 표시했다.
