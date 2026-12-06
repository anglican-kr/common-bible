---
date: 2026-12-07
branch: refactor/bottom-bars
pr: 845
title: "refactor: 화면 아래 막대의 목록과 여백 계산 하나로 합치기"
---

## 요약

화면 아래 막대(탭 독, 오디오 바, 절 선택과 북마크 선택 바와 카운트 칩, 이어 읽기 알약)의 목록과 여백 계산을 하나로 합쳤다(로드맵 「지금」 2번, `docs/pending-decisions.md` 1-1의 ②의 셋째 PR). 사용자가 보는 변화는 둘이다.

- 세로 화면에서 탭 바 위에 뜨는 오디오 바가 글자 크기와 상관없이 탭 바와 8px 떨어진다. 기본 글자 크기(18px)에서는 9px, 24px에서는 36px 내려간다. 탭 바만 있는 화면의 본문 아래 여백도 그만큼 줄어든다. 글자 크기 16px에서 장의 끝이 오디오 바에 6px 가리던 것도 고쳤다.
- 절 선택 바와 북마크 선택 바, 그 위의 카운트 칩, 이어 읽기 알약 뒤에 가린 절도 장을 읽은 시간에서 빠진다.

바꾼 것은 다음과 같다.

- `bars.js`: 화면 아래 막대의 목록(`BOTTOM_BARS`)과, 지금 보이는 막대가 가리기 시작하는 자리를 재는 `bottomBarsTop`, 그 계산 `barsTopOf`를 더했다. 막대가 화면 아래쪽 절반에 있을 때만 세고, 숨은 막대와 화면 밖의 막대는 세지 않는다.
- `tabbar.js`: 하단 알림 열이 막대 목록을 따로 적지 않고 `bottomBarsTop`을 쓴다. `noticeBottom`은 그 자리에서 8px 위를 계산하는 일만 한다.
- `reading-progress.js`: 탭 바와 오디오 바만 재던 `bottomBarTops`와 `visibleBottom`을 지우고 `bottomBarsTop`을 쓴다.
- `css/style.css`: 독 줄의 자리(`--space-1`과 아래 안전 영역의 0.75)를 다섯 곳에 적던 것을 토큰 `--dock-bottom` 하나로 모았다. 그 위 줄 `--tabbar-reserve`는 4.5rem에서 `--dock-bottom + --dock-control + --space-2`로 바꿨다. 세로의 이어 읽기 알약도 이 토큰을 쓴다. 오디오 바가 있을 때 본문 아래에 더하는 여백은 3.5rem에서 3.5rem과 `--dock-control + --space-2`(68px) 가운데 큰 쪽으로 바꿨다.

## 확정 · 근거

- **읽은 시간은 하단 알림과 같은 막대 목록을 쓴다**(사용자 결정 2026-12-07, 1-1 「②에서 함께 정할 것」의 권고). 하단 알림은 처음부터 일곱 막대를 모두 보았고, 읽은 시간은 탭 바와 오디오 바만 보았다. 목록이 둘이면 새 막대를 한쪽에만 더하게 된다.
- **오디오 바와 탭 바 사이는 8px다**(사용자 결정 2026-12-07). 막대의 계산을 합치다가 알았다. ADR-030은 이 간격을 8px(72−64)로 정했는데, `--tabbar-reserve`가 4.5rem이라 글자 크기를 따라갔다. 독의 단추는 px라 16px 루트에서만 8px였다. 기본 글자 크기는 탭 바를 만들기(2026-06-04) 전부터 18px였으니, 사용자는 그동안 17px 간격을 보았다. Chromium 390×844에서 잰 간격은 바꾸기 전에 16px 8, 18px 17, 24px 44였고, 바꾼 뒤 모두 8이다. 이어 읽기 알약은 처음부터 px로 적어 8px였다.
- **본문 아래 여백**: `#app`의 아래 여백도 `--tabbar-reserve`를 쓰므로 기본 크기에서 9px, 24px에서 36px 줄었다. 오디오 바가 있을 때는 바의 높이를 3.5rem으로 어림해 더했다. 컨트롤이 있는 바는 글자 크기와 상관없이 62px(재생 단추 44px, 위아래 여백 16px, 테두리 2px)이라, 글자 크기 16px(3.5rem은 56px)에서 장의 끝이 바에 6px 가렸다. 새 e2e가 찾았고 이 변경 전부터 있었다. 이어 읽기 알약의 줄처럼 60px과 8px을 두되, 안내 글만 있는 바(「오디오 파일을 준비 중입니다.」)는 글자 크기를 따라 커지므로(24px에서 약 76px) 3.5rem과 견주어 큰 쪽을 둔다. 오디오 바가 있을 때의 여백은 16px에서 128px에서 140px, 기본 크기 18px에서 144px에서 140px, 24px에서 192px에서 156px이 되었다.
- **막대를 세는 조건**: 하단 알림은 「아래쪽이 화면 위쪽 절반에 있지 않은 상자」를, 읽은 시간은 「위쪽이 화면 아래쪽 절반에 있는 상자」를 셌다. 막대는 높이 60px 안팎이라 두 조건이 가르는 경우가 없어, 읽은 시간의 조건으로 합쳤다. 화면 아래 밖에 있는 막대는 세지 않는다. 전에는 하단 알림이 그런 막대를 만나면 열을 화면 밖에 둘 수 있었다. 선택 모드에서 숨는 막대는 모두 `display: none`이라 빈 상자로 빠진다.

## 검증

- 유닛 2646건과 타입 검사가 통과했다. 바뀐 시험:
  - `bars.test.js` +3: `barsTopOf` 2(가장 위의 막대, 세지 않는 상자), `bottomBarsTop` 1(목록의 막대를 재고, 절 선택 모드의 선택 바와 카운트 칩, 이어 읽기 알약도 센다)
  - `tabbar.test.js`: `noticeBottom` 4건을 2건으로 줄였다. 막대를 고르는 경우는 `bars.test.js`로 옮겼다.
  - `reading-progress.test.js`: `visibleBottom` 1건을 지웠다(같은 경우를 `barsTopOf`가 본다).
- e2e:
  - 새 시험: `test_audio.py`의 글자 크기 셋(16, 18, 24px)에서 오디오 바가 탭 바 위 8px이고 본문 아래 여백이 바를 비키는지, `test_reading_progress.py`의 절 선택 바에 가린 글을 세지 않는지.
  - 고친 시험: `test_features.py`의 가로 알약 시험이 `#app` 아래 여백을 4.5rem 대신 72px로 본다. `test_reading_progress.py`의 보이는 자리 계산이 막대 목록을 따로 적지 않고 `bottomBarsTop`을 쓴다.
  - 화면 아래 막대를 쓰는 시험을 골라 56건이 통과했다. 오디오 바(`test_audio.py` 12), 이어 읽기 알약과 그 위의 알림(`test_features.py` 11), 읽은 시간(`test_reading_progress.py` 28), 알림 열(`test_update_toast.py` 1, `test_safe_area_sides.py` 2), 탭 바(`test_tabbar.py` 2)다.
- 변이 검사: `--tabbar-reserve`를 4.5rem으로 되돌리면 오디오 바 시험의 18px과 24px이 실패했다. 오디오 바의 여백을 3.5rem으로 되돌리면 16px이 실패했다. 읽은 시간이 옛 목록(탭 바와 오디오 바)만 보게 하면 절 선택 바 시험만 실패했다. 막대 목록에서 이어 읽기 알약을 빼면 알약 위의 알림 시험이 실패했다.
- 실제 아이폰에서는 아직 보지 않았다. 머지 뒤 dev에서 탭 바, 오디오 바, 이어 읽기 알약의 자리를 본다(1-1의 ②).

## 갱신한 문서

- `DESIGN.md`: §4에 화면 아래 막대의 자리, 토큰 목록에 `--dock-bottom`과 `--tabbar-reserve`
- `docs/decisions/030-morphing-tab-bar.md`: 오디오 바와 탭 바 사이 8px가 글자 크기와 상관없다는 것
- `docs/topics/design-system.md`: 「화면 아래 막대의 자리는 토큰 둘과 막대 목록 하나로 정한다」, 하단 알림 항목의 재는 곳과 시험
- `docs/topics/bookmark.md`: 읽은 시간의 보이는 자리
- `docs/architecture.md`: `bars.js` 줄과 빠른 참조. 파일 수(`js/app/` 33개, `<script>` 34개)는 둘째 PR(#843)에서 고치지 않은 것을 함께 고쳤다
- `docs/roadmap.md`: 「지금」 2번의 진행
- `docs/pending-decisions.md`: 1-1의 진행과 정한 것 둘
- `tests/README.md`: `bars.test.js`, `tabbar.test.js`, `reading-progress.test.js`, `test_reading_progress.py`, `test_audio.py` 줄
- `js/types.d.ts`: `AppBars`에 둘, `ReadingProgressFacade`에서 `visibleBottom`을 뺐다. `scrollUnderBar`의 설명에 남은 옛 동작(윗줄이 접힌 뒤 맞춤)을 고쳤다
