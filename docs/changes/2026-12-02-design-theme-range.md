---
pr: 762
date: 2026-12-02
branch: docs/design-theme-range
title: "docs: DESIGN.md의 테마색 범위를 코드에 맞춤"
---

## 요약

`DESIGN.md` §2가 적은 테마색(`--theme`)의 범위를 지금 코드에 맞췄다(known-issues §28). 문서는 읽기 본문에서 절 번호와 단락 기호 두 곳만 칠하고 오디오 플레이어는 뺐다고 적었는데, 코드는 그 뒤 재생 단추와 이어 읽기 배너의 채움을 되돌리고(1.6.0, #248), 응송과 계응 표시, 전례독서의 꺾쇠, 예식문의 기호에도 쓴다.

## 확정 · 근거

- 사용자 지시(2026-12-02): 디자인 시스템과 CSS의 알려진 이슈를 차례로 처리한다.
- 기준은 코드다. 나중에 바뀐 쪽을 기준으로 삼는 규칙(사용자 결정 2026-10-23, `docs/topics/design-system.md` 「확정 사실」)과 §28 본문의 이력 비교를 따랐다.
- 범위는 `css/style.css`에서 `var(--theme)`를 쓰는 규칙을 모두 찾아 정했다. 읽기 본문의 표지 다섯(`.verse-num`, `.pilcrow`, `.responsory-mark`와 `.versicle-mark`, `.lect-bracket`과 인용 칩의 닫는 꺾쇠, `.rite-mark`), 강조 채움 둘(`.audio-play-btn`, `.resume-banner`), 탭 바(활성 탭, 검색 원형, 접힌 홈 아이콘. ADR-030)다.
- ADR-028 §6은 같은 방향 안의 사실 갱신이라 제자리에서 고쳤다. 범위 목록에 예식문의 기호(ADR-059 §5)를 더하고, 「`DESIGN.md`에 반영되지 않았다」는 끝 문장을 지금 상태로 바꿨다.
- 디자인 시스템 아티팩트는 맞추지 않았다. 이미 맞추지 않은 변경이 여럿이라(known-issues §22) 한꺼번에 맞추는 편이 낫다. §22의 목록에 더했다.

## 검증

- `grep -n "var(--theme)" css/style.css`로 쓰는 곳을 모두 보고 위 목록과 하나씩 대조했다. 빠진 곳이 없다.
- `node --test tests/unit/docs-*.test.js` 통과.
- 사실 확인 리뷰(서브에이전트, Sonnet): `var(--theme)` 17곳이 모두 목록에 들고, 목록에 있는데 쓰지 않는 곳도 없다. JS와 `index.html`에는 직접 쓰는 곳이 없다. 고친 문장이 `DESIGN.md` §7, 탭 바 절과 어긋나지 않고, 예식문의 기호가 ADR-059 §5에서 왔다는 것도 맞다.

## 갱신한 문서

- `DESIGN.md`: §2의 `--theme` 행과 「색상 스킴」 문단, 부록의 토큰 목록.
- `docs/decisions/028-design-system.md`: §6의 범위 목록과 끝 문장.
- `docs/topics/design-system.md`: known-issues §28을 해소로, §22의 아티팩트 목록에 더했다.
- `docs/known-issues.md`: §28의 대장 줄을 해소로.
