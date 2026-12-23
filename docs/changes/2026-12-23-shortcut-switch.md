---
date: 2026-12-23
branch: feat/shortcut-switch-1041
title: "feat: 글자 키 단축키를 끄는 「키보드 단축키」 설정"
pr: 1044
---

## 요약

설정 「시스템」에 「키보드 단축키」 스위치를 더했다(이슈 #1041, ADR-091 §8, ADR-092 §5, WCAG 2.1.4). 처음 값은 켬이다. 끄면 글자 키 하나로 된 단축키가 동작하지 않고, 검색 창의 「/」 표시와 검색 방법의 「?」 표시를 숨긴다. 3.0을 운영에 배포하기 전에 들어가야 한다고 ADR-091이 적은 일이다.

## 확정 · 근거

- **스위치가 끄는 단축키**: 코드에서 수식 키 없이 한 글자로 동작하는 단축키를 모두 찾았다. 검색의 「/」와 「?」(`search.js`), 오디오를 재생하고 멈추는 Space(`app.js`) 셋이다. Space는 ADR-091이 적지 않았지만 수식 키 없이 누르는 글자 키이고 음성 입력으로 들어갈 수 있어 같은 스위치에 넣었다. 끄면 Space는 브라우저의 기본 동작대로 화면을 내린다. Esc, Enter, 화살표 키, Tab, Home과 End, 단추와 트리 항목의 Enter와 Space는 포커스를 받은 컨트롤의 키이거나 글자 키가 아니라 그대로다.
- **판정은 한 곳**: 세 키가 모두 `appStorage.keyShortcutAllowed`로 판정한다. 설정이 켬이고, Ctrl, Alt, Meta 없이, 한글 조합 중이 아니고, 다른 처리기가 받지 않은 키만 단축키로 받는다. 글을 쓰는 칸을 가리는 규칙은 키마다 다르다(「/」는 입력 칸, Space는 단추도 뺀다). 그래서 Space는 이제 Ctrl과 함께 누르면(입력기를 바꾸는 키) 재생을 바꾸지 않고, 트리 항목처럼 Space를 먼저 받은 곳에서도 재생을 바꾸지 않는다. 키 표시는 `html.key-shortcuts-off` 아래의 `.key-shortcut-hint`를 CSS가 숨긴다(`applyKeyShortcuts`, 시작할 때와 스위치와 다른 탭의 변경 때).
- **모든 기기에 둔다**: 터치 기기에 붙인 키보드를 브라우저가 알려 주지 않는다. 「?」 표시를 가리는 정밀한 포인터의 판정으로 숨기면 키보드를 붙인 아이패드에서 단축키는 동작하는데 끌 수 없다.
- **동기화하지 않는다**(사용자 결정 2026-12-23). 키보드는 기기마다 다르다. 「자동 업데이트」처럼 켬이면 키를 지우고 끄면 `"0"`을 둔다(`bible-key-shortcuts`).
- **설명 한 줄**: 「‘/’와 ‘?’로 검색, 스페이스로 재생」. 끄는 키 셋을 모두 적고, 320px 폭에서 한 줄이다(「‘/’ 검색, ‘?’ 검색 방법, 스페이스 재생」은 두 줄이 됐다).
- **다른 탭**: 다른 탭에서 바꾸면 이 탭의 키 표시와 열린 설정의 스위치가 따라간다(「자동 업데이트」와 같다).
- **자리는 「캐시」와 「디버그 모드」 사이**: 「업데이트」 다음이 「캐시」(ADR-067 §3), 맨 끝이 「디버그 모드」(ADR-077 §1)라는 앞의 결정을 지키고, #1014가 줄을 더하는 「모양」과 겹치지 않는다.

## 검증

- `node --test tests/unit/*.test.js` 통과, `npm run typecheck` 통과
- e2e(포트 8181의 사본): `test_search.py`, `test_settings.py`, `test_audio_continuous.py`, `test_auto_update.py`에서 새 시험과 단축키, 설정 줄 차례의 시험이 통과했다. 새 시험은 끄면 「/」와 「?」가 동작하지 않고 표시가 숨는 것, 다시 켜면 돌아오는 것, 화살표 키와 Esc는 그대로인 것, 휴대폰 입력창의 「/」 표시, 320px 폭의 설정 줄, 다른 탭의 변경, Space 재생과 Ctrl+Space를 본다.
- PR 전에 superpowers 리뷰를 한 번 돌렸다. Important 둘(영속 데이터 표에 키가 없음, 판정이 설정 읽기만 공유함)과 Minor 다섯(다른 탭의 스위치, 설명에 Space가 없음, audio.md, 시험 둘)을 반영했다.

## 갱신한 문서

- `docs/decisions/091-search-screen.md` — 상태 줄, 요약 8, §8의 스위치 문장, 「검토한 대안」에 버린 셋
- `docs/decisions/092-profile-menu-and-settings-list.md` — 상태 줄, §5의 「키보드 단축키」 줄
- `docs/architecture.md` — `storage.js`, `settings-ui.js`의 설명, 영속 데이터 표의 `bible-key-shortcuts`
- `docs/topics/audio.md` — 스페이스 키가 수식 키와 설정을 따른다는 문장
- `docs/decisions/097-large-top-bar-title-row-side-panel.md` — §10의 이슈 번호
- `docs/topics/search.md` — 「지금 동작」의 단축키, 「결정」, 「남은 일」에서 #939 줄을 지움
- `docs/topics/design-system.md`, `docs/topics/routing.md`, `docs/design/redesign-screens.md` — 남은 일의 「키보드 단축키」를 #1041로

## 리뷰 반영

- 1회차(`/code-review high`): 장 화면에서 오디오를 넣은 채 주석 칩이나 평행 본문 표시(span role=button)에 초점을 두고 Space를 누르면 칩이 열리면서 재생도 바뀌었다(이 PR 전부터). `app.js`의 처리가 칩의 처리보다 먼저 등록돼 칩이 키를 받은 것을 알 수 없었다. 단추, 스위치, 트리 항목, 탭 같은 역할의 요소에 초점이 있으면 Space 재생을 하지 않게 했다. e2e `test_스페이스_키는_초점을_받은_칩에서는_재생을_바꾸지_않는다`, `test_propers_link_wraps_with_the_text_and_takes_keys` 통과.
- 2회차(`/code-review high`): 1회차의 고침이 링크(`a[href]`)도 뺐다. 링크는 Space를 스스로 받지 않아, 다음 장 링크에 초점이 남으면 재생 대신 화면이 내려갔다. 링크를 목록에서 빼고 e2e `test_스페이스_키는_링크에_초점이_있어도_재생을_바꾼다`를 더했다.
