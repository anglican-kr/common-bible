---
date: 2026-12-27
branch: feat/999-bm-select-fill
title: "style: 북마크 선택 바의 공유, 이동, 삭제를 채운 아이콘으로"
pr: 1297
---

## 요약

북마크 시트에서 항목을 고르는 동안 아래에 뜨는 막대(`#bm-select-bar`)의 공유, 이동, 삭제 아이콘을 Phosphor Regular에서 Fill로 바꿨다(이슈 #999 후속). 선택 취소의 ×는 그대로 Regular다.

## 확정 · 근거

- **채운 아이콘은 사용자 결정이다**(2026-12-27). 바뀐 그림은 `export`, `folder`, `trash`의 Fill이다.
- **취소는 Regular로 둔다.** Phosphor의 `x` Fill은 채운 네모 안에 ×를 뚫은 그림이라 Regular와 모양이 다르다. 그래서 바꾸지 않았다. 취소도 Fill로 했을 때의 모습은 비교 그림의 마지막 줄에 있다.
- **경로는 ADR-108 §1의 방식대로 넣었다.** `@phosphor-icons/core` 2.1.1의 `assets/fill/*-fill.svg` 경로를 `index.html`의 세 단추에 넣었다. `index.html`의 모든 경로는 `ICON_PATHS`에 있어야 하므로(`helpers.test.js`) `ICON_PATHS`에 `exportFill`, `folderFill`, `trashFill`을 더했다. 다른 자리(폴더 줄, 옮기기 창, 내보내기, 삭제)가 쓰는 Regular는 그대로다.
- **절 선택 바는 바꾸지 않았다.** 장 화면의 리본은 채워져 있으면 그 장이 저장되어 있다는 뜻이고(ADR-096 §1, `bookmark-ribbon.js`가 저장된 장에서 `aria-pressed="true"`로 채운다), 북마크 목록에서도 Fill은 저장한 북마크다(ADR-088 §9). 절 선택 바의 「북마크에 저장」을 채우면 저장된 상태로 읽힐 수 있다. Fill로 바꾼 시안 그림만 만들었다.
- **크기는 그대로다.** 채운 그림이 선 그림보다 진하지만 상자(`--dock-icon`)를 줄이지 않았다. 고르지 않았을 때의 흐린 모습(불투명도 0.4), 삭제의 붉은색(`--danger-text`), forced-colors에서도 그림이 구별된다.
- **버린 기록은 없었다.** ADR-108 「검토한 대안」에 동작 단추를 Fill로 그리는 안을 버린 기록은 없었다. §2의 기본(Regular)을 따르던 모양을 「검토한 대안」에 옮겼다.

## 검증

- 유닛: `node --test tests/unit/*.test.js` 3,814건 통과. 타입 검사 통과. `helpers.test.js`가 선택 바의 세 단추는 Fill, 취소는 Regular `x`인지 본다(옛 `index.html`로 바꾸면 실패한다).
- e2e: `test_bookmark_select_delete.py`, `test_bookmark_popover.py` 29건 통과.
- 전후 비교 그림: `common-bible-newdesign/999-bm-select-bar-fill-before-after.png`(시험 데이터, 390px, 밝은 테마, 어두운 테마, forced-colors, 고른 것 없음과 1개 고름). 절 선택 바의 Fill 시안: `common-bible-newdesign/999-verse-select-bar-fill-mock.png`(화면에서만 경로를 바꿔 찍었다).
- 실제 아이폰에서는 확인하지 않았다.
- 코드 리뷰(`/code-review high`) 1회: 고칠 버그는 없었다. 사소한 지적 2건을 고쳤다. 선택 바 아이콘의 시험을 따로 떼어 이름을 붙였고, `index.html`에서만 쓰는 Fill 경로 셋에 쓰는 자리를 주석으로 적었다.

## 갱신한 문서

- `docs/decisions/108-phosphor-icons.md` §2와 「검토한 대안」
- `docs/topics/design-system.md` 「아이콘」의 표
- `DESIGN.md`: 북마크 선택 바
