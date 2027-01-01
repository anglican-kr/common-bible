# docs/ 진입점: 무엇을 먼저 읽을지

작업을 시작하면 이 파일을 읽고, 아래 표에서 맞는 주제 문서를 **코드보다 먼저** 연다. 당분간은 날마다 작업을 시작하기 전에 `roadmap.md`의 「지금」을 먼저 읽고 그날 할 일을 정한다(2026-12-03). 주제 문서 하나에 그 주제의 지금 동작, 결정, 함정, 남은 일이 모여 있다. 구현하거나 결정을 바꾸기 전에는 주제 문서의 「결정」이 가리키는 ADR을 확인한다. 이 파일은 60줄 안에 유지한다(정리 루프는 CLAUDE.md 「지식 베이스 루프」).

## 주제 문서 목록

| 작업 | 주제 문서 | 함께 볼 것 |
| --- | --- | --- |
| 북마크, 절 선택, 모아 읽기, 읽기 기록 | `topics/bookmark.md` | `archive/design/reading-progress.md`(읽기 기록과 「읽던 위치」 폴더의 설계, ADR-069, 구현 완료), `archive/design/reading-progress-plan.md`(그 구현 계획), `design/verse-reading-progress.md`(절 단위 읽기 기록과 전례독서의 성서 본문, 설계, 사용자 승인 2026-12-12), `archive/design/verse-reading-progress-stage2-plan.md`(그 2단계, 글자 수로 재고 일부만 읽은 절을 세는 구현 계획. 2026-12-24 구현), `archive/design/verse-reading-progress-stage3-plan.md`(그 3단계, 전례독서와 전례시편 화면에서 재는 구현 계획. 2026-12-24 구현), `archive/design/verse-reading-progress-stage1-plan.md`(그 1단계의 옛 구현 계획, 닫은 PR #919의 것. 1단계는 드라이브 동기화 재설계 5단계 계획이 대체했다), `design/reading-grid.md`(독서 여정의 절 격자와 회차마다의 그림, ADR-102, 사용자 승인 2026-12-24) |
| Drive 동기화, OAuth | `topics/sync.md` | `archive/audit/`(보안 감사), `archive/research/2026-10-device-clock-sync/`(기기 시계와 동기화 조사, 2026-10), `archive/research/2026-12-drive-multi-device-sync/`(여러 기기가 드라이브로 맞추는 방법, 다른 앱의 사례와 드라이브 API, 2026-12), `design/drive-sync-redesign.md`(기기마다 기능별 파일로 바꾸는 드라이브 동기화 재설계, 사용자 승인 2026-12-13), `design/drive-sync-redesign-plan.md`(그 결정 기록과 0단계의 구현 계획, 뒤 단계의 준비), `archive/design/drive-sync-redesign-stage1-plan.md`(1단계의 구현 계획. 계정마다 나누기로 계획했다가 로그인한 계정에 합치기로 바꿔 구현했다, ADR-082), `archive/design/drive-sync-redesign-stage2-plan.md`(2단계, 기기마다 기능별 파일의 구현 계획. 2026-12-15 구현), `design/drive-sync-redesign-stage3-plan.md`(3단계, 변경분 파일 쓰기의 구현 계획. 구현하는 때와 범위, 기준 크기를 사용자가 정한 뒤 시작한다), `archive/design/drive-sync-redesign-stage4-plan.md`(4단계, 오래된 기기와 삭제를 요청한 기기의 파일, 옛 버전의 동기화 파일을 정리하는 구현 계획. 2026-12-16 구현, 2.3.22로 운영에 배포하며 보관 폴더로 옮겼다), `archive/design/drive-sync-redesign-stage5-plan.md`(5단계, 읽은 때의 기록을 사용자 자료 DB로 옮기는 구현 계획. ADR-078의 1단계를 겸한다. 2026-12-16 구현, 2.3.22로 운영에 배포하며 보관 폴더로 옮겼다) |
| 라우팅, 뷰, 탭 바, 오버레이 | `topics/routing.md` | `design/church-finder.md`(가까운 교회 찾기의 조사와 설계, ADR-111, 일부 승인. 구현 대기. 네이버 지도의 조건, 위치와 동의, 교회의 자료와 좌표, 화면, 사용자에게 물을 것) |
| 서비스 워커, 캐시, 릴리스, 배포 | `topics/cache-release.md` | `scripts/release.py` 머리 주석, `tools/csp/README.md`(릴리스 전 CSP 점검), `archive/design/performance.md`(앱을 여는 시간과 화면을 바꾸는 시간 줄이기의 계획과 결과, 2026-12-30에 마침)와 `tools/perf/README.md`(여는 시간 측정), 배포 워크플로의 머리 주석(`.github/workflows/deploy-*.yml`, `rollback.yml`), `archive/design/deploy-from-merge.md`(머지로 시작하는 배포의 설계, ADR-072), `archive/design/deploy-from-merge-plan.md`(그 구현 계획. 전환 단계가 남았다), `design/prayer-reminders.md`(전례독서 알림의 설계, ADR-109 일부 승인됨과 구현 대기, 이슈 #1215, 마일스톤 3.1. 플랫폼 조사는 `archive/research/2026-12-web-push-platforms/`) |
| 검색 | `topics/search.md` | `design/lectionary-search.md`(전례독서 검색 설계, 구현 완료, ADR-044) |
| 오디오 | `topics/audio.md` | `design/continuous-audio.md`(연속 재생과 타이머의 설계, ADR-073), `design/continuous-audio-plan.md`(1단계 구현 계획), `design/continuous-audio-stage2-plan.md`(2단계 구현 계획) |
| 설정, 디자인 시스템, CSS | `topics/design-system.md` | `DESIGN.md`(루트, 디자인의 권위), `design/responsive-composition.md`(화면 안 구성의 반응형 설계 초안, ADR-050), `design/dock-panels.md`(큰 화면의 패널을 좌우에 두는 설계, ADR-104, 1단계 구현. §15는 한쪽에 둘, ADR-106, 2단계 구현. §16은 끌어서 놓기, ADR-107, 3단계 구현), `design/seasonal-visual-system.md`(새 디자인의 값, ADR-088), `design/redesign-screens.md`(새 디자인의 화면 구성과 고칠 ADR 목록, 구현 대기) |
| 본문 데이터, 마크업, 인용과 주석 | `topics/bible-text.md` | `common-bible-data` 저장소 README(서브모듈 `data/`) |
| 교회력, 전례독서, 캘린더 | `topics/liturgical.md` | `design/daily-office.md`(성무일과 설계, ADR-056, ADR-057, ADR-058), `design/eucharist-rite.md`(감사성찬례 예식문 설계, 사용자 승인 2026-12-16), `archive/design/eucharist-rite-plan.md`(그 구현 계획. 데이터 파서와 앱), `archive/design/evening-prayer-at-sunset-plan.md`(해 질 때 저녁기도의 구현 계획, ADR-074, 구현 완료), `design/liturgical-engine.md`(목차), `design/liturgical-engine/01-overview.md`(§1.4 기준 지도부터), `reference/liturgical-calendar-rules.md`(기도서 원문, 알고리즘의 권위), `tests/fixtures/liturgical/README.md`(실제 연도 기대값), `design/office-days-week-line.md`(전례독서를 그날 읽은 날의 기록과 홈 히어로의 이번 주 줄, ADR-103, 사용자 승인 2026-12-24) |
| 전례독서 알림(종, 푸시 구독) | `topics/reminders.md` | `design/prayer-reminders.md`(설계, ADR-109) |
| 앱 뼈대, 모듈, 타입, 테스트 | `topics/platform.md` | `tests/README.md` |
| 설치, 런치 스크린, 접근성 | `topics/install-a11y.md` | `archive/design/move-notice-plan.md`(2.4.x의 새 주소 안내 구현 계획, ADR-113. 2.4.3에서 구현을 마쳤고 3.0에는 두지 않는다) |
| 작업 방식, 훅, CI | `workflow.md` | CLAUDE.md 「브랜치 보호」 「지식 베이스 루프」, `changes/README.md`(원장 형식), `.claude/hooks/*.sh` 머리 주석 |
| 문체, 용어, 릴리스 노트, ADR 쓰기 | `writing.md` | CLAUDE.md 「컨벤션」, 「ADR 워크플로우」 |

여러 주제에 걸치는 함정은 `coding-pitfalls.md`에 전문이 있다(pitfalls §1, §3, §4, §5, §9, §10, §11, §35, §41, §42, §43과 부록 A, B). 같은 곳을 건드린 이전 변경은 `git log --format='%h %s' -- <파일>`이나 `grep -ril <키워드> docs/changes/`로 찾는다.

## 페이지 한 줄 훅

- `topics/`: 주제 문서. 틀과 규칙은 `topics/README.md`. 구현 PR을 머지할 때 그 주제의 「지금 동작」을 갱신한다.
- `roadmap.md`: 지금 할 일과 차례. 2026-12-03의 진단, 「지금」, 「다음」, 사용 자료를 보고 정할 것, 하지 않는 것, 사용자가 정할 것이 있다. 항목의 본문은 주제 문서에 있고 여기에는 차례와 까닭만 적는다.
- `pending-decisions.md`: 사용자가 정할 것과 실제 기기에서 확인할 것. 2026-12-05에 주제 문서의 「남은 일」과 known-issues에서 모았다. 선택지와 권고를 적고, 정한 항목은 지운다.
- `known-issues.md`: 이슈 번호 대장. 번호마다 어느 주제 문서로 옮겼는지, 해소됐는지 적는다. 열린 이슈의 본문은 주제 문서의 「남은 일」에 있다. 절을 비워도 번호를 다시 매기지 않는다(pitfalls §26).
- `coding-pitfalls.md`: 여러 주제에 걸치는 함정의 전문과, 주제 문서, `writing.md`, `workflow.md`로 옮긴 함정의 번호 대장.
- `writing.md`: 문체와 용어, 릴리스 노트의 문체, ADR의 틀과 수명(ADR, 설계 문서, 주제 문서, 원장이 맡는 일). 글쓰기 교정(pitfalls §29, §31, §32, §36, §37)이 여기 있다.
- `workflow.md`: 커밋, PR, 리뷰, 릴리스의 세부와 스크립트, 도구, 훅, CI, 그리고 작업 중 함정. 작업 방식 교정(pitfalls §17, §26, §30)이 여기 있다.
- `architecture.md`: 제약 4가지, 빌드와 런타임 모듈 지도, 영속 데이터, 보안 모델이 있다. 부록 A는 **ADR 인덱스**, 부록 B는 파일 빠른 참조다.
- `decisions/NNN-*.md`: ADR. 상태 필드가 있고 본문은 현재 결론이다. 같은 방향 안에서 결정을 고치면 제자리를 고치고, 버린 선택지는 「검토한 대안」에 날짜, 이유, 재검토 조건과 함께 남긴다. 방향이 바뀌면 새 ADR을 쓴다. 틀과 수명은 `writing.md` 「ADR의 틀」에 있다(개정 블록은 ADR 001-035에 남은 옛 형식이다). 새 결정은 다음 번호를 쓴다.
- `design/`: 구현 설계서. 교회력 엔진 2종(설계서와 검토 문서), 전례독서 검색 설계(`design/lectionary-search.md`, 구현 완료), 화면 안 구성의 반응형 설계 초안(`design/responsive-composition.md`), 새 디자인의 값과 화면 구성(`design/seasonal-visual-system.md`, `design/redesign-screens.md`, 구현 대기), 성무일과 설계(`design/daily-office.md`), 가까운 교회 찾기의 설계(`design/church-finder.md`, 구현 대기)가 있다. 교회력 설계서는 장마다 파일을 두고(`design/liturgical-engine/`), `design/liturgical-engine.md`가 목차다. 교회력 설계서는 규칙의 기준이라 여기에 두고, 검토 문서는 체크하지 않은 항목이 모두 닫히면 `archive/design/`으로 옮긴다(검토 문서 §7).
- `reference/`: 기도서 등 외부 원문을 옮겨 적은 문서. 해석하지 않고 옮긴 것이라, 알고리즘을 두고 판단이 서로 다를 때 마지막 기준이 된다. 교회력 문서가 「기도서 원문 143행」처럼 적는 행 번호는 `reference/liturgical-calendar-rules.md` 파일의 줄 번호다.
- `changes/`: 변경 원장. 변경 하나에 파일 하나이고, 2026-09-20부터 있다. PR 본문의 원본이다. 형식은 `changes/README.md`.
- `archive/`: 완료된 기록과 특정 시점의 기록(design 변천 기록, audit 보안 감사 기록, research 조사 기록). 현행 정보가 아니다.
