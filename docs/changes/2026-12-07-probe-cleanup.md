---
date: 2026-12-07
branch: docs/probe-cleanup
pr: 838
title: "docs: 클라우드 세션 시험 뒤에 정한 것 지우기"
---

## 요약

`docs/pending-decisions.md` 1-7에서 사용자가 정한 두 항목을 지웠다. 이 문서는 정한 항목을 지운다.

## 확정 · 근거

- **시험용 저장소 `anglican-kr/deploy-probe`**: 사용자가 지웠다(2026-12-07).
- **운영 승인자**: 지금대로 둔다(사용자 결정 2026-12-07). 내용은 서버 저장소 README 「운영 보안 후속」에 적었다.

## 검증

- `node --test tests/unit/docs-*.test.js` 통과.

## 갱신한 문서

- `docs/pending-decisions.md` 1-7: 정한 두 항목을 지웠다.
