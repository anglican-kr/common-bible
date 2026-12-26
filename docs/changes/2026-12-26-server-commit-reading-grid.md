---
date: 2026-12-26
pr: 1262
branch: chore/server-commit-reading-grid
title: "chore: 서버 스크립트를 독서 통계 파일이 든 배포 목록으로 올리기"
---

## 요약

`.github/server-commit`을 `dbe4693`에서 `cc4c013`으로 올린다. 데이터의 운영 배포(`deploy-data-prod.yml`)가 독서 통계의 파일(`bible-units.json`, `art.json`, `art/`, ADR-102)이 든 배포 목록을 쓰게 한다(anglican-kr/common-bible#938, anglican-kr/common-bible#993).

## 확정 · 근거

- **지금 필요한 까닭.** 고친 오디오의 목록(anglican-kr/common-bible-data#131)을 운영에 배포하려면 그 앞의 데이터 변경도 함께 나간다. dev.anglican.kr의 데이터는 서버 저장소의 최신 스크립트로 만들어 독서 통계의 파일이 들어 있고, 운영 배포는 이 파일에 적은 커밋의 스크립트로 파일 목록을 만든다. 두 목록이 다르면 서버의 수신 스크립트가 배포를 거절한다.
- **서버 저장소의 끝 커밋이 아니라 `cc4c013`으로 올린다**(구현하며 정함). 그 뒤의 둘(viamedia 서버 설정 기록, 인증서 만료 알림)은 배포 스크립트를 바꾸지 않는다.
- **「돌아온 탕자」는 가운데를 기준으로 자른다**(사용자 결정 2026-12-26). 운영에 배포한 뒤에는 바꾸지 않는 값이라 운영 배포 전에 정했다.
- **머지하면 dev.anglican.kr에 2.4.2가 배포된다.** 이 파일은 빌드를 바꾸는 입력이라 dev 배포가 시작된다. 머지한 뒤 `deploy-dev.yml`을 `release/3.0`으로 실행해 3.0을 다시 배포한다(사용자 확인 2026-12-26).

## 검증

- 서버 저장소의 `dbe4693`과 `cc4c013` 사이에서 배포에 쓰는 스크립트 가운데 바뀐 것은 `scripts/data-deploy-manifest.txt`뿐이고, 더해진 경로는 셋이다.
- `node --test tests/unit/workflows.test.js` 통과.

## 갱신한 문서

- 없음 — 고정한 커밋만 바꾸고 동작과 규칙은 그대로다.
