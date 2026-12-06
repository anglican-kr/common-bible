---
date: 2026-12-07
branch: docs/sync-pat-env
pr: 840
title: "docs: 자동 PR 토큰을 환경 sync로 옮긴 기록"
---

## 요약

데이터 포인터 자동 PR의 토큰(`SYNC_DATA_PR_PAT`)을 저장소 시크릿에서 환경 `sync`로 옮겼다(ADR-072 §8). 사용자가 환경에 넣고 저장소 시크릿의 것을 지웠다(2026-12-07). 주제 문서 「남은 일」에서 그 줄을 지웠다.

## 검증

- 시크릿 목록: 환경 `sync`에 `SYNC_DATA_PR_PAT`이 있고, 저장소 시크릿에는 `DATA_DEPLOY_KEY`와 `AUDIO_DEPLOY_KEY`만 남았다.
- `sync-data.yml`을 dev에서 실행했다(실행 47668296267). 토큰으로 저장소를 받고 자동 PR #839를 만들어 자동 머지까지 됐다.
- #839의 머지는 데이터 포인터만 바꿔 dev에 배포하지 않았다(`deploy-dev.yml` 실행 47668455274. 배포할지 정하는 잡만 성공하고 나머지 잡은 건너뛰었다).
- `node --test tests/unit/docs-*.test.js` 통과.

## 갱신한 문서

- `docs/topics/cache-release.md` 「남은 일」: 토큰을 옮기는 줄을 지웠다.
