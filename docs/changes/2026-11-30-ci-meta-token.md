---
pr: 720
date: 2026-11-30
branch: fix/ci-meta-token
title: "fix: CI가 GitHub 호스트 키를 받을 때 토큰을 붙이기"
---

## 요약

GitHub에 SSH로 접속하는 워크플로 넷(`deploy-dev.yml`, `deploy-prod.yml`, `sync-data.yml`, `engine-data.yml`)이 GitHub의 호스트 키를 `api.github.com/meta`에서 받을 때 그 실행의 토큰(`github.token`)을 붙인다. 토큰은 단계의 환경 변수(`META_TOKEN`)로 넘기고 스크립트에 직접 쓰지 않는다.

## 확정 · 근거

- `2.2.11-241a395`의 dev 배포(2026-11-30)가 「SSH 키와 호스트 키」 단계에서 `/meta`의 403으로 멈췄다. 서버에 올리기 전이라 사이트는 바뀌지 않았고, 실패한 잡을 다시 돌려 배포했다. 토큰 없는 요청은 실행기 IP마다 시간당 60번이고, 그 IP를 다른 저장소의 작업과 함께 쓴다. 403의 본문은 로그에 남지 않았지만 증상이 요청 한도와 같다.
- 사용자가 새 비밀값이 필요한지 물었다. 워크플로마다 자동으로 주어지는 실행의 토큰을 쓰므로 필요 없다. `/meta`는 공개 정보라 권한도 필요 없어, 세 워크플로의 `permissions`(`contents: read`)는 그대로다. `engine-data.yml`에는 `permissions`가 없어 실행의 토큰이 저장소 기본 권한을 받았으므로, 토큰을 단계에 넘기는 김에 `contents: read`를 적었다. 토큰 값은 로그에 `***`로 가려진다.
- 호스트 키를 `/meta`에서 받는 까닭(`ssh-keyscan`은 그때 네트워크가 주는 키를 믿고, 지문을 코드에 박으면 GitHub의 키 교체를 따라가지 못한다)은 그대로다.

## 검증

- 네 워크플로 파일을 YAML로 읽어 문법을 확인했다.
- 로컬에서 같은 머리글로 `/meta`를 불러 호스트 키 셋(ed25519, ecdsa, rsa)을 그대로 받는 것을 확인했다. 응답의 `x-ratelimit-limit`는 토큰 없이 60, 토큰과 함께 5000이었다(로컬은 사용자 토큰이라 실행의 토큰과 한도가 다르다).
- 워크플로 자체는 다음 pre-release(`deploy-dev.yml`), 데이터 동기화(`sync-data.yml`), 데이터 호환 검사(`engine-data.yml`), 정식 Release(`deploy-prod.yml`)에서 처음 돈다.

## 갱신한 문서

- `docs/workflow.md`: 「CI」의 `deploy-dev.yml` 아래에 `/meta` 요청에 토큰을 붙이는 까닭

## 리뷰 반영

- 1회차(`/code-review medium --fix`): `engine-data.yml`에는 `permissions`가 없어, 단계에 넘기는 실행의 토큰이 저장소 기본 권한을 받았다. 이 워크플로는 받아 오기, 데이터 클론, 시험 실행만 하므로 `contents: read`를 적었다.
