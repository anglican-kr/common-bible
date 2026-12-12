---
pr: 922
date: 2026-12-13
branch: fix-overlay-late-focus
title: "fix: 창을 연 다음 프레임 전에 닫으면 첫 포커스를 옮기지 않음"
---

## 요약

창을 열고 다음 프레임이 오기 전에 닫으면 포커스가 페이지로 떨어졌다(known-issues §129). 다음 프레임의 첫 포커스 옮기기는 창이 아직 열려 있을 때만 하게 했다. CI의 e2e가 가끔 실패하던 시험 셋 가운데 하나의 원인이다.

## 확정 · 근거

- 오버레이 컨트롤러(`overlay.js`의 `open`)는 창을 열고 다음 프레임에 창 안의 첫 포커스 대상으로 포커스를 옮긴다. 이 옮기기는 창이 닫혔는지 보지 않았다. 그 프레임 전에 닫으면 닫기(`close`)가 포커스를 연 단추로 돌려준 뒤, 늦게 온 프레임이 포커스를 닫히는 창 안으로 옮겼다. 닫는 애니메이션이 끝나 창이 숨으면 포커스는 페이지(`body`)로 떨어졌다.
- 열 때의 번호(`_seq`)를 적어 두고, 다음 프레임에 창이 열려 있고 번호가 그대로일 때만 옮긴다. 닫기와 다시 열기가 번호를 올리므로 닫은 뒤 다시 연 경우도 앞의 프레임은 옮기지 않는다. 바로 위의 바깥을 누르면 닫기 처리도 다음 프레임에 `_open`을 본다.
- 이 컨트롤러를 쓰는 창(북마크 창, 인용 시트, 대화상자, 팝오버) 모두에 적용된다. 사용자는 느린 기기에서 창을 열자마자 닫을 때 겪는다.
- CI의 e2e(ADR-076)에서 `test_top_bar.py`의 `test_bookmark_tab_takes_focus_back_even_when_the_click_gave_it_none`이 한 번 실패한 것이 이 결함이었다(실행 48929582556, PR #920). 시험은 고치지 않았고, 이제 이 결함의 회귀 시험이 된다.

## 검증

- 원인 확인: 포커스 사건과 창의 상태 변화를 기록해, 닫기가 연 단추로 포커스를 돌려준 뒤 늦은 프레임이 닫기 단추로 옮기고 창이 숨은 뒤 포커스가 페이지로 떨어지는 차례를 보았다. 다음 프레임을 15ms 늦추면 10번에 7번, 30ms 늦추면 20번 모두 실패했고, 고친 뒤에는 30ms와 60ms에서 20번 모두 통과했다.
- 새 e2e `test_closing_the_bookmark_panel_before_the_next_frame_keeps_focus_on_the_tab`은 여는 클릭과 닫는 Esc를 한 번에 보낸다. 고친 코드에서 통과하고, `overlay.js`를 dev의 것으로 되돌리면 포커스가 `body`에 있어 실패한다.
- 관련 e2e `test_top_bar.py`, `test_bookmark.py`, `test_cite_sheet.py`, `test_settings.py` 150건, 유닛 `overlay.test.js` 41건, `npm run typecheck`가 통과했다.

## 갱신한 문서

- `docs/topics/routing.md`: 「지금 동작」의 오버레이 컨트롤러에 첫 포커스의 조건, 「남은 일」에 known-issues §129 해소 기록
- `docs/known-issues.md`: §129
