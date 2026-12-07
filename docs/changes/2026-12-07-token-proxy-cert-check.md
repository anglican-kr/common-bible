---
pr: 866
date: 2026-12-07
branch: docs/token-proxy-cert-check
title: "docs: 토큰 중계의 인증서 확인과 쿠키 숨김 기록"
---

## 요약

서버의 토큰 중계(`/oauth/token`)에 같은 날 더한 두 장치를 ADR-017 「추가 검사」와 설정 예시에 적는다. Google의 인증서를 확인하는 것(common-bible-server#33, 2026-05-08 감사 L9)과 Google 응답의 `Set-Cookie`를 넘기지 않는 것(common-bible-server#32, L10)이다. 감사 문서의 L9를 해소로 적는다.

## 확정 · 근거

- 사용자가 L9를 처리하라고 했다(2026-12-07). 깊이 2와 시스템 인증 기관 목록은 구현하며 정함(까닭은 서버 저장소 `nginx/oauth-proxy.example.conf` 「보안 메모」).
- ADR-017의 옛 줄 「SNI를 적는다 … 올바른 서버 인증서를 검증한다」는 사실과 달랐다. 이름을 보내기만 했고 확인은 꺼져 있었다. 같은 방향의 고침이라 본문을 지금 동작으로 제자리 갱신했다. 2026-12-07 전의 상태(이름만 보내고 확인은 꺼져 있었다, 감사 L9)는 ADR 본문에 두지 않고 이 원장과 감사 문서에 남긴다(CLAUDE.md 「ADR 워크플로우」 2).
- 서버 저장소는 비공개라 시뮬레이션 절차와 서버 경로의 세부는 그쪽 README와 PR에 두고, 여기에는 결과만 적었다.

## 검증

- 서버(seoul)에서 임시 nginx로 확인한 결과는 common-bible-server#33에 있다. 확인을 켠 두 사이트의 토큰 중계가 Google의 답을 받았고, 이름을 틀리게 하거나 깊이를 0으로 한 시험은 502로 거절됐다.
- `node --test tests/unit/docs-*.test.js`
- 문서만 바꿔 유닛 전체와 e2e는 CI에 맡긴다.

## 갱신한 문서

- `docs/decisions/017-oauth-bff-proxy.md`: 「추가 검사」의 인증서 확인과 `Set-Cookie` 숨김, 「핵심 nginx 디렉티브」 예시
- `docs/archive/audit/2026-05-08-second-comprehensive.md`: L9 해소

## 리뷰 반영

- 1회차(code-review medium): ADR-017 「추가 검사」 줄 끝의 지난 상태 문장을 뺐다(「확정 · 근거」). 확인에 실패하면 로그인과 동기화가 502로 멈춘다는 문장은 「추가 검사」에서 「받아들인 트레이드오프」로 옮겼다. 인증서 확인이 새로 만든 장애 경로라, DNS 의존 줄과 같은 자리에 둔다.
