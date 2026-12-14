---
pr: 931
date: 2026-12-14
branch: feat/drive-check
title: "feat: dev 주소에서 실제 드라이브의 동작을 재는 확인 단추"
---

## 요약

드라이브 동기화 재설계의 1단계를 시작하기 전에 실제 드라이브의 동작을 재는 단추를 만들었다. dev 주소(dev.anglican.kr과 로컬)에서 설정 「디버깅」을 켜면 「재생 기록」 아래에 「드라이브 확인」과 「시작」 단추가 있다. 운영에는 없다.

- 누르면 로그인한 계정의 appDataFolder에 시험 파일 하나를 만들고, 고치고, 16KB, 70KB, 300KB를 두 번씩 올리고, 지운다(`js/app/drive-check.js`). 동기화 파일(`dev-sync.json`)은 목록으로 읽기만 한다.
- 설계 「구현 전에 확인할 것」의 여섯 가운데 다섯을 잰다. `userinfo`가 `sub`을 주는지, 목록과 올리기 응답의 `md5Checksum`과 `version`, 보내지 않은 `modifiedTime`을 서버가 적는지, 만든 파일과 고친 내용과 지운 파일이 목록에 보이기까지의 시간, 크기마다 올리는 시간이다. 앱 관리 메뉴의 이름은 사람이 본다.
- 결과는 진단 정보의 맨 끝 절 「드라이브 확인」이 되어 「보내기」로 받는다. 계정의 값, 토큰, 파일 식별자는 적지 않는다(ADR-077 §5).
- 「읽던 위치」 폴더의 이름(3-21)과 다른 기기의 변경을 받는 때(1-7)를 `pending-decisions.md`에 적었다.

## 확정 · 근거

- 확인은 사용자의 다른 개인 계정으로 dev에서 하고, 그 단추를 설정 「디버깅」 아래에 dev 주소에서만 보이게 만든다(사용자 결정 2026-12-14, 계획 `drive-sync-redesign-plan.md` 「다음 단계」). 사용자는 2026-12-14에 이 준비를 시작하라고 했다.
- 결과를 받는 길은 이미 있는 「보내기」(ADR-077 §4)를 쓴다. 공유 창으로 메일이나 메시지 앱에 넘기므로 휴대폰 망에서 잰 결과도 옮기기 쉽다. 확인 창의 「보내는 것」(동기화와 화면의 동작 기록)에 드라이브 확인의 결과도 해당하므로 창의 글은 고치지 않았다(Claude 판단).
- 토큰은 동기화 상태 기계 안에만 있었다. 운영 주소가 아닐 때만 `driveSync.getAccessToken`으로 읽을 수 있게 했다(`drive-sync.js`). 운영 페이지는 토큰을 상태 기계 밖으로 내주지 않는다.
- 401을 받으면 확인을 멈춘다. 상태 기계의 토큰 갱신을 이 단추가 따로 하지 않으려는 것이다. 앱으로 돌아오면 동기화가 토큰을 새로 받으므로 다시 누르면 된다. 중간에 멈춰 남은 시험 파일은 다음 확인이 이름(`dev-check-`로 시작)으로 찾아 지운다.
- 망의 종류는 브라우저가 알려 줄 때만 적는다(안드로이드 Chrome의 `navigator.connection`). 속도 등급(`effectiveType`)만으로는 Wi-Fi도 「4g」로 보여 종류(`type`)를 함께 적는다. iOS는 둘 다 알려 주지 않으므로, 휴대폰 망에서 잰 결과인지는 사용자가 알려 준다.
- 「읽던 위치」 폴더(ADR-069 §5)는 이번 회차에 아직 읽지 않은 가장 앞의 장을 보여, 이름과 뜻이 어긋난다. dev 실제 기기 확인(2026-12-14)에서 사용자가 마르코의 복음 1장을 다 읽지 않아 2장을 끝까지 읽어도 폴더가 1장에 머물렀고, 사용자도 이름이 오해를 부를 수 있다고 보았다. 이름을 바꾸는 것은 승인된 ADR의 이름을 바꾸는 일이라 선택지와 권고만 적었다.

## 검증

- 유닛: `drive-check.test.js`(새 6건)는 목록이 늦게 보이는 가짜 드라이브와 가짜 시계로 걸린 시간을 재고, 30초를 넘기면 보이지 않았다고 적고 이어 가며, 결과에 `sub`의 값, 이메일, 토큰, 파일 식별자가 없고 시험 파일이 남지 않는지 본다. 401과 목록 실패, 앞선 확인이 남긴 파일, 올리는 내용의 바이트 수도 본다. `diagnostics.test.js`에 드라이브 확인 절의 1건을 더했다. 전체 2,847건 통과, `npm run typecheck` 통과.
- e2e: `test_drive_sync.py`의 `test_drive_check_result_goes_with_the_diagnostics`(가짜 OAuth로 연결해 「시작」을 누르고, 시험 파일만 만들고 지우며 동기화 파일은 그대로이고, 「보낼 내용」의 맨 끝 절에 결과가 있는지), `test_settings.py`의 `test_drive_check_asks_to_connect_first`, 줄 수가 바뀐 `test_debug_switch_shows_its_rows_and_off_clears_the_logs`가 통과했다.

## 갱신한 문서

- `docs/topics/sync.md`: 「지금 동작」에 드라이브 확인, 「소유 코드」에 `js/app/drive-check.js`, 「남은 일」의 재설계 줄.
- `docs/decisions/077-debug-switch-and-diagnostics.md`: §2에 dev 주소의 줄, §4에 보고서의 맨 끝 절.
- `docs/design/drive-sync-redesign-plan.md`: 「다음 단계」의 1단계에 단추를 만든 것과 2, 3단계의 확인도 같은 단추로 하는 것.
- `docs/roadmap.md`: 「다음」의 재설계 줄.
- `docs/pending-decisions.md`: 1-7(다른 기기의 변경을 받는 때), 3-21(「읽던 위치」 폴더 이름).
- `docs/architecture.md`: 모듈 표에 `drive-check.js`, `diagnostics.js` 줄.
- `tests/README.md`: e2e 수, `test_drive_sync.py`와 `test_settings.py`의 설명과 수, `diagnostics.test.js`와 `drive-check.test.js` 줄.
