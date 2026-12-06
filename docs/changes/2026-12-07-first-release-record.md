---
date: 2026-12-07
branch: docs/first-release-record
pr: 853
title: "docs: 머지로 시작하는 배포의 첫 릴리스 기록"
---

## 요약

머지로 시작하는 배포(ADR-072)로 첫 릴리스 2.3.14를 운영에 배포했다(릴리스 PR #851, 원장 `docs/changes/2026-12-07-release-2.3.14.md`). 처음 실행된 단계인 태그와 pre-release 만들기, 운영 승인과 배포, 정식 태그와 Release 만들기가 모두 성공했다. 주제 문서 「남은 일」의 아직 실행해 보지 못한 것 목록에서 두 항목을 빼고, 로드맵 「지금」에서 이 일을 지웠다. 문서만 바꾸므로 머지해도 dev에 배포하지 않는다.

## 확정 · 근거

- **승인은 사용자가 했다.** 이 PC의 세션은 승인할 수 있는 권한이 있지만 누르지 않았다(ADR-072 §4).
- **남은 항목은 그대로 둔다.** 운영 배포가 승인을 기다리는 동안 같은 묶음의 다른 실행이 없었고, 다시 실행(Re-run)도 하지 않았다. 그래서 「동시 실행 묶음 안에서 승인을 기다리는 잡의 동작과, 다시 실행할 때의 아티팩트」는 아직 확인하지 못했다. 운영 되돌리기와 클라우드 세션의 릴리스도 그대로다.

## 검증

- dev 배포 실행 47690638470(릴리스 PR #851의 머지 `f72cd9b5`)
  - 버전 파일을 바꾼 머지라 빌드를 바꾸는 머지로 판정되어 배포했다. 배포할지 정하기, 빌드, dev.anglican.kr 배포, pre-release 만들기가 성공했고, 연결 실패가 없어 retry 잡은 건너뛰었다.
  - 워크플로가 주석 태그 `2.3.14.1`(`f72cd9b5`를 가리킨다)과 pre-release `2.3.14.1`을 처음 만들었다. pre-release 본문은 원장의 「릴리스 노트 초안」과 같다.
  - 사용자가 dev.anglican.kr의 `2.3.14.1`을 실제 아이폰에서 확인했다.
- dev에서 main으로 가는 PR #852를 REST로 열고, 검사가 통과한 뒤 `git push origin f72cd9b5:main`으로 main을 앞당겼다. GitHub가 #852를 머지된 것으로 닫았다.
- 운영 배포 실행 47691147967
  - 빌드 잡이 성공한 뒤 환경 `prod`의 승인 요청이 떴다. 사용자가 약 4분 뒤 승인했다.
  - bible.anglican.kr 배포와 검증, 정식 Release 만들기가 성공했고 retry 잡은 건너뛰었다.
  - 주석 태그 `2.3.14`의 제목은 「2.3.14 — 시편 표제」다. Release 2.3.14는 최신(Latest)이고, 본문은 `python3 scripts/release_notes.py 2.3.14`의 출력과 같다.
- 운영 `/version.json`이 `{"version": "2.3.14", "data_formats": [1], "app_commit": "f72cd9b", "build": 1, "build_commit": "f72cd9b58eb62a298c724979668fc880c12a398b"}`이고, 서비스 워커의 `APP_VERSION`이 `2.3.14.1`이다. 운영 `ps-3.json`에 `superscription`이 있다.
- 사용자가 운영 앱의 2.3.14를 실제 아이폰에서 확인했다(2026-12-07).

## 갱신한 문서

- `docs/topics/cache-release.md` 「남은 일」: 태그와 pre-release 만들기, 운영 배포 한 번을 확인한 것으로 옮겼다.
- `docs/roadmap.md` 「지금」: 4번(첫 릴리스)을 지웠다.
- `docs/decisions/072-merge-starts-deploy.md`: 상태 줄에 확인한 것을 더했다.
