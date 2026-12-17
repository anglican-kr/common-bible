---
date: 2026-12-17
pr: 995
branch: feat/prod-version-three-digits
title: "feat: 운영 화면의 앱 버전에서 빌드 번호 빼기"
---

## 요약

운영(bible.anglican.kr)의 설정 버전 줄과 업데이트 알림 제목에서 앱 빌드 번호(넷째 자리)를 뺀다. dev는 그대로 네 자리다(ADR-070 §4).

| 어디 | 전 | 뒤 |
| --- | --- | --- |
| 운영 설정의 버전 줄 | 공동번역성서 2.4.1.1 | 공동번역성서 2.4.1 |
| 운영 업데이트 알림의 제목 | 새 버전 2.4.1.1 | 새 버전 2.4.1 |

- 그대로인 것: dev 호스트(dev.anglican.kr, 로컬 서버)의 네 자리, 데이터 줄(「데이터 2026.12.16.2」), 화면 진단 정보의 첫 줄(운영에서도 빌드 식별자), 링크(운영은 그 버전의 Release).
- 코드: `shownVersion`(`js/app/helpers.js`)이 dev 호스트면 빌드 식별자, 아니면 버전만 돌려준다. `versionFooter`의 `lines`와 업데이트 알림(`openUpdateDialog`, `js/app.js`)이 쓴다. `versionFooter`의 `label`(화면 진단 정보)은 `versionLabel`을 그대로 쓴다.

## 확정 · 근거

- **운영의 넷째 자리는 구분하는 것이 없다**(사용자 지적 2026-12-17). 2.3.13부터 2.4.1까지 정식 Release 12개가 모두 pre-release `X.Y.Z.1`과 같은 커밋이다(정식 태그와 pre-release 태그를 커밋으로 비교했다). 버전을 올린 릴리스 PR의 커밋을 바로 운영에 배포하므로 번호가 1이다.
- **화면 진단 정보에는 빌드 식별자를 남긴다.** 문제를 알려 올 때 어느 빌드인지 가리키는 자리다. 버전을 올린 뒤 수정을 더한 빌드를 운영에 배포하면 번호가 2 이상이 될 수 있다.
- **ADR-070의 「검토한 대안」에 이 안은 없었다.** 버린 결정을 다시 여는 것이 아니다. 운영에도 네 자리를 보이던 2026-12-05부터의 방식을 검토한 대안 7로 남겼다.

## 검증

- 유닛 `node --test tests/unit/*.test.js` 3228건 통과, 타입 검사 `npm run typecheck` 통과. `helpers.test.js`에서 운영 호스트의 기대값을 세 자리로 고치고 `shownVersion` 시험 1건을 더했다. `versionFooter`의 `lines`를 `versionLabel`로 되돌리면 3건, `shownVersion`이 호스트를 보지 않게 하면 4건이 실패한다.
- e2e `test_settings.py`의 버전 줄과 화면 진단 시험, `test_update_dialog.py`의 제목 시험 9건 통과. e2e는 localhost(dev 호스트)라 네 자리 그대로임을 확인한다. 운영 호스트의 동작은 유닛이 본다.
- 문서 검사 `node --test tests/unit/docs-*.test.js`, 문장 검사 `python3 tools/prose/prose.py lint` 통과.
- 운영의 화면은 다음 릴리스를 운영에 배포한 뒤 실제 아이폰에서 확인한다.

## 갱신한 문서

- `docs/decisions/070-build-numbers.md` — 상태 줄, §2의 운영 화면, §4의 표와 앱 줄, 화면 진단 정보, 업데이트 알림, 검토한 대안 7
- `docs/topics/cache-release.md` — 「지금 동작」의 버전 줄과 업데이트 알림
