---
date: 2026-12-04
branch: claude/korean-text-spacing-fix-yl56ux
title: "docs: 읽기 기록의 설계와 구현 계획을 archive로 옮기기"
pr: 811
---

## 요약

ADR-069(읽기 기록과 「읽던 위치」 폴더)의 구현이 #810으로 dev에 들어갔으므로, 그 설계(`reading-progress.md`)와 구현 계획(`reading-progress-plan.md`)을 `docs/design/`에서 `docs/archive/design/`으로 옮겼다. 지금 동작은 주제 문서(`topics/bookmark.md`, `topics/routing.md`, `topics/audio.md`, `topics/sync.md`)와 ADR-069에 있다.

## 확정 · 근거

- 구현 계획의 작업 9와 #810의 원장이 머지 뒤에 옮기기로 정해 두었다. 설계 문서의 머리말도 「지금 동작」에 옮겨 적은 뒤 옮긴다고 적었다.
- 머지된 원장(`2026-12-04-reading-progress.md`, `2026-12-04-reading-progress-impl.md`)이 옛 경로를 가리키지만 고칠 수 없다. 원장은 그때의 기록이다(`changes/README.md`).

## 검증

- `node --test tests/unit/docs-*.test.js` 통과. 원장 밖에서 옛 경로(`design/reading-progress`)를 가리키는 곳이 없는 것을 `grep`으로 확인했다.

## 갱신한 문서

- `docs/index.md`: 북마크 행의 설계 문서를 `archive/design/`으로, `design/` 설명에서 두 문서를 뺐다.
- `docs/decisions/069-reading-progress.md`: 구현 설계와 구현 계획의 경로.
- `docs/topics/bookmark.md`: known-issues §104가 가리키는 설계 §6의 경로.
