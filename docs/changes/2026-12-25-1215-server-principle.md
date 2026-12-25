---
date: 2026-12-25
branch: docs/1215-server-principle
title: "docs: 서버 의존의 원칙을 「최소화한다」로 바꾸고 기도 알림의 서버 자리와 마일스톤을 반영 (anglican-kr/common-bible#1215)"
---

## 요약

이슈 #1215(기도 알림)의 설계(`docs/design/prayer-reminders.md` §16)에 사용자가 답한 셋을 문서에 반영했다. 구현하지 않았다.

- **원칙.** 「서버에 의존하지 않는다」를 「서버 의존을 최소화한다」로 바꿨다. 기준은 ADR-001의 새 절 「서버 의존의 범위」다. 옛 원칙을 되풀이한 문장을 함께 고쳤다.
- **서버의 자리.** seoul의 서비스로 정했다(ADR-109 §3). AWS Lambda 안은 같은 항목으로 비교해 대안으로 남겼다(설계 §4.1부터 §4.3까지).
- **마일스톤.** 3.1이다. 구현은 3.1에서 시작한다(설계 §14, §15, 로드맵).
- ADR-109의 상태를 「일부 승인됨 — 구현 대기」로 고쳤다. 설계 §16의 남은 물음은 3-10, 12와 새로 더한 13(「최소화」의 뜻의 문장)이다.

## 확정 · 근거

- **사용자 결정**(2026-12-25, PM 세션이 전했다)은 셋이다. 서버에 의존하지 않는다는 원칙을 바꾸고 의존은 최소화한다. seoul 서버에서 서비스로 실행하고 AWS Lambda도 대안으로 검토한다. 마일스톤은 3.1이다.
- **「최소화」의 뜻 넷은 PM의 기본값이고 사용자 확인을 기다린다.** 성서와 전례독서는 받아 둔 파일만으로 동작한다. 서버의 프로그램이 멈춰도 나머지 기능은 그대로다. 서버는 최소한의 정보만 저장하고 계정과 잇지 않는다. 새 서버 기능은 ADR로 정한다. 문서에는 사용자 결정과 나누어 적었고, 원칙의 문장 안 셋을 설계 §16의 13에 두었다.
- **「서버」의 뜻을 ADR-001에 적었다**(Claude 판단). 서버에서 실행되는 프로그램과 서버가 저장하는 정보다. 정적 파일을 내주는 웹 서버는 처음부터 있었고 이 원칙이 다루지 않는다.
- **옛 원칙을 까닭으로 버린 대안을 다시 보았다**(Claude 판단). ADR-017의 별도 백엔드와 ADR-079의 드라이브 변경 알림은 바뀐 원칙으로 보아도 채택하지 않는다. 까닭과 새 재검토 조건을 각 ADR에 적었다.
- **고친 문장과 그대로 둔 문장.**
  - 원칙을 말하는 문장은 고쳤다: ADR-001(「단순성의 범위」의 첫 문장, 새 절, 「검토한 대안」의 옛 원칙), `docs/architecture.md`(한 줄 요약, 제품 원칙 2, 제약 2, 알려진 한계의 「백엔드 부재」, 부록 A에 ADR-109), ADR-011(맥락과 토큰 저장 표), ADR-015(세션 쿠키의 까닭 두 곳), ADR-017(대안 C), ADR-019(번들러를 들이지 않는 까닭), ADR-079(실시간 동기화와 대안), ADR-081과 `docs/design/drive-sync-redesign.md`(「서버가 없다」 세 곳을 「동기화에는 서버의 프로그램이 없다」로), `docs/topics/platform.md`(지금 동작), `docs/index.md`, `docs/roadmap.md`.
  - 한 기능이 서버 없이 동작한다는 사실을 적은 문장은 그대로 두었다. 지금도 맞다: ADR-005(검색은 기기에서 한다), ADR-010(북마크는 서버 없이 동작한다), ADR-011의 자체 서버 API를 버린 까닭(운영 비용)과 Phase 2a의 문장.
  - 지금의 구조를 적은 문장은 그대로 두었다. 기도 알림을 구현하는 PR에서 고친다: `docs/architecture.md` §1의 「서버가 중간에서 맡는 곳은 `/oauth/token` 한 군데뿐이다」, README와 CLAUDE.md의 저장소 표에 적힌 서버 저장소의 역할.
  - `privacy.html`은 고치지 않았다. 기능을 운영에 배포할 때 고칠 곳을 설계 §13에 적었다.
  - 머지된 원장과 `docs/archive/`는 그때의 기록이라 고치지 않았다.
- **AWS Lambda 안의 요금.** 서울 리전의 공개 요금표(`pricing.us-east-1.amazonaws.com`의 서비스별 파일, 게시 2026-12-10과 12-17)와 AWS의 요금 문서에서 읽은 값만 적었다. 구독 100, 1,000, 10,000에서 달 요금은 무료 한도를 적용하면 $0.01, $0.08, $0.70이고 적용하지 않으면 $0.09, $0.19, $1.15다. 가정(구독 하나에 하루 알림 둘, 함수 메모리 256MB 등)은 설계 §4.1에 적었다. 데이터 전송, KMS 요청, API Gateway의 요금은 확인하지 않았다고 적었다. 교구 계정의 크레딧은 PM이 따로 확인한다.
- **비용은 두 안을 가르지 않는다**(Claude 판단). 차이는 운영이다. Lambda 안은 seoul이 멈춰도 보내지만 배포 경로, IAM 권한, 저장소가 새로 생기고 암호 패키지와 런타임을 운영자가 올려야 한다.
- **서비스의 코드를 층으로 나눈다**(Claude 판단, 설계 §4.2, ADR-109 §3). 프로토콜, 전송, 저장소, 일의 차례, 진입점이다. Lambda로 옮길 때 저장소와 진입점만 다시 쓴다.
- **ADR-109를 `docs/architecture.md` 부록 A에 넣었다.** 방법과 서버의 자리가 정해졌고 이 ADR이 원칙을 바꾼 계기라서다.
- **로드맵에는 「다음」의 끝에 한 줄을 두었다.** 마일스톤별 절이 없어서다.

## 검증

- `node --test tests/unit/docs-crossref.test.js tests/unit/docs-wiki.test.js`: 21건 통과.
- `python3 tools/prose/prose.py lint --changed origin/release/3.0`: 확정 위반(particle, tilde, term) 0건.
- 옛 원칙의 재진술을 `grep`으로 찾았다(「서버에 의존하지 않」, 「서버 없이」, 「서버가 없」, 「백엔드」, 「정적 사이트」, 「정적 호스팅」, 「운영비」, 「서버리스」 등. `docs/`, README, CLAUDE.md, `privacy.html`, `index.html`). 찾은 문장을 위의 넷으로 나눴다.
- 요금의 계산은 스크립트로 했다(요청 수, GB-초, 읽기와 쓰기 단위에 요금표의 값을 곱했다).
- 이슈 #1215의 마일스톤이 3.1인 것을 `gh issue view`로 확인했다.
- 돌리지 않은 것: 다른 유닛 시험과 e2e. 문서만 바꿨다. Lambda 안은 만들지 않아 실행 시간과 요청 수는 가정이다.

## 갱신한 문서

- `docs/decisions/001-spa-architecture.md`, `109-prayer-reminders-web-push.md`, `011-bookmark-sync.md`, `015-storage-strategy.md`, `017-oauth-bff-proxy.md`, `019-esm-module-system.md`, `079-sync-timing.md`, `081-per-device-sync-files.md`
- `docs/architecture.md`, `docs/topics/platform.md`, `docs/index.md`, `docs/roadmap.md`
- `docs/design/prayer-reminders.md`, `docs/design/drive-sync-redesign.md`
