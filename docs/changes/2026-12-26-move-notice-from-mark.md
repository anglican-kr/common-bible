---
date: 2026-12-26
pr: 1268
branch: feat/move-notice-from-mark
title: "feat: 새 주소를 Safari로 열고 옮겨 온 표시를 붙이기"
---

## 요약

새 주소 안내의 링크와 「이동」이 `https://viamedia.anglican.kr/?from=bible`을 연다(ADR-113 §2, anglican-kr/common-bible#1245). 3.0이 이 표시를 보고 첫 방문에도 설치 안내를 연다. 3.0의 변경은 `release/3.0`의 다른 PR이다. 아이폰의 홈 화면 앱에서는 앱 안의 화면이 아니라 Safari로 연다.

## 확정 · 근거

- **까닭**(사용자 확인 2026-12-26). dev.anglican.kr의 아이폰 홈 화면 앱에서 안내와 이동은 잘 되었지만, 새 주소에서 설치 안내가 뜨지 않았다. 설치 안내는 첫 방문에 열지 않는데(ADR-008), 새 주소는 옮겨 오는 모든 사용자에게 첫 방문이다.
- **표시를 주소에 붙인다.** 리퍼러(`document.referrer`)는 홈 화면 앱에서 새 화면으로 열릴 때 전해지지 않을 수 있어 쓰지 않았다. 보이는 주소의 글은 그대로다.

- **Safari로 연다**(사용자 확인 2026-12-26). 홈 화면 앱에서 누른 「이동」은 앱 안의 화면에서 열렸다. Safari가 아닌 이 화면의 공유 메뉴에는 「홈 화면에 추가」가 없다고 알려져 있고(WebKit 버그 198673), 사용자 에이전트가 Safari와 같아 3.0이 구별해 안내할 수도 없다. 그래서 여는 쪽에서 `x-safari-https://`를 쓴다. 네이버와 페이스북의 인앱브라우저에서 이미 쓰는 방법이다(ADR-008 §7). iOS 16 이하는 이 주소를 열지 못해 전과 같이 연다.
- **확인하지 못한 것.** 홈 화면 앱에서 이 주소가 열리는지는 실제 아이폰에서 봐야 한다. 안드로이드의 홈 화면 앱에서 어디로 열리는지도 보지 않았다.

## 검증

- `node --test tests/unit/*.test.js`와 `npm run typecheck`: 통과.
- `pytest tests/e2e/test_move_notice.py`: 19건 통과.

## 갱신한 문서

- `docs/decisions/113-move-notice.md` §2
- `docs/topics/install-a11y.md`: 새 주소 안내의 지금 동작
