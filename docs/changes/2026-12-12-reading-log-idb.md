---
date: 2026-12-12
branch: feat/reading-log-idb
pr: 919
title: "feat: 읽은 때의 기록을 사용자 자료 DB와 드라이브의 따로 둔 파일로 옮기기"
---

## 요약

ADR-078의 1단계다(설계 `docs/design/verse-reading-progress.md` §7). 장을 셀 때마다 남기는 읽은 때의 기록을 동기화 저장소(`localStorage`의 `bible-bookmarks-v2`)의 `reading.log`에서 IndexedDB의 사용자 자료 DB(`bible-user-data`, 저장소 `reading-log`)로 옮기고, 드라이브에서는 `sync.json` 대신 따로 둔 파일 `reading-log.json`과 맞춘다. 화면에 보이는 것은 바뀌지 않는다. 스크롤이 멈출 때마다 통째로 다시 쓰는 동기화 저장소에서 해마다 커지는 기록을 빼고, 기기 저장 한도(5MiB)를 북마크와 나눠 쓰지 않게 하려는 것이다.

- 새 모듈 `js/sync/reading-log.js`: DB에 한 건씩 쓰기(실패하면 옛 칸에), 옛 칸의 멱등 가져오기(앱을 시작할 때와 파일을 맞출 때마다), `reading-log.json` 맞추기.
- 상태 기계: 북마크 동기화가 성공해 끝나는 자리를 한 함수(`_logRound`)로 모으고 그 뒤에 기록 파일을 맞춘다. 「파일도 삭제」는 `reading-log.json`도 지운다.
- `transport.js`의 찾기와 새 파일 만들기가 파일 이름을 인자로 받는다. `store-v2.js`에 옛 칸에 한 건 더하는 `appendLegacyLog`.
- 옛 칸은 지우지 않고 병합 규칙도 그대로다. 옛 버전의 기기가 쓴 건은 옛 칸을 거쳐 DB로 들어온다.

## 확정 · 근거

- 사용자 결정: 설계와 ADR-078을 승인했고(2026-12-12), 기록을 옮기는 일을 첫 단계로 먼저 하기로 했다(ADR-078 §6). 노트가 사용자 자료 DB를 처음 만들기로 한 로드맵 「저장소 조사」의 차례보다 앞선다.
- 구현하며 정함(Claude 판단, 설계 §7과 ADR-078 §4에 적었다):
  - **맞출 것이 없으면 맞추기를 건너뛴다.** 이 기기의 모든 건이 마지막으로 성공한 맞추기 때 이미 파일에 있었고 그 맞추기가 10분(`LOG_RESYNC_MS`) 안이면 드라이브에 요청하지 않는다. 앱을 연 뒤 첫 맞추기는 늘 한다. 동기화는 이 기기에서 무엇을 바꾼 0.3초 뒤마다(스크롤이 멈출 때마다 저장하는 읽던 위치도) 실행되고, 운영의 드라이브는 ETag를 주지 않아 304로 받기를 건너뛸 수 없다. 그래서 늘 받으면 드라이브 요청이 두 배가 된다. 대신 다른 기기의 건은 10분까지 늦게 올 수 있다. 잃는 건은 없다.
  - 장을 셀 때 기록은 횟수를 저장한 바로 뒤에 DB에 쓰되 기다리지 않는다. 세기가 DB를 기다리지 않게 하려는 것이다. 장을 센 몇 밀리초 안에 페이지가 강제로 닫히면 횟수는 남고 그 건만 빠질 수 있다(`topics/bookmark.md`).
  - 상태 기계는 기록 파일 맞추기를 끝낸 뒤 `SYNC_DONE`을 보낸다. `SYNC_DONE`과 사이클의 끝 사이에 다른 일이 끼지 않게 해, 그 바로 뒤의 동기화 요청이 새 사이클을 시작하게 하려는 것이다.
- 일부러 바꾸지 않은 것: 건의 형식(옛 형식 그대로, 새 형식은 2단계), 옛 칸과 그 병합 규칙, 「옮기기를 마쳤다」는 표시(두지 않는다, known-issues §34가 생길 자리를 없앤다).
- 두 기기의 첫 동기화가 같은 순간이면 `reading-log.json`이 둘 생길 수 있다. 운영의 드라이브는 ETag를 주지 않아 저절로 합쳐지지 않으므로, 사용자 결정으로 이 브랜치에서 바로 고쳤다(아래 「리뷰 반영」 8). 남길 파일은 서버가 매긴 만든 시각(`createdTime`)으로 고른다. 기기 시계를 쓰지 않고 서버 시각 하나를 기준으로 삼기로 한 사용자 결정이다(2026-12-12). `sync.json`에는 이 합치기가 없다.
- 알고 둔 약점(`topics/sync.md` 「남은 일」): 올릴 때 이 버전의 검사를 통과하지 못한 건은 파일에서 빠지므로, 나중 형식도 값 4-8개, 숫자나 문자열의 범위 안에 둔다.

## 리뷰 반영

브랜치 전체를 마지막으로 리뷰한 지적과 그 처리다.

1. e2e의 가짜 Drive가 파일 이름을 보지 않아, 기록 파일을 찾으면 `sync.json`을 돌려주었다. 파일을 이름과 식별자로 따로 두고(만들 때마다 새 식별자, 찾기는 `q=name='…'`, 받기와 고치기와 지우기는 식별자로) 기존 시험이 보는 값은 그대로 두었다. 센 장이 `reading-log.json`에 올라가고 「파일도 삭제」가 두 파일을 모두 지우는 e2e를 더했다.
2. 동기화 회차마다 옛 칸의 모든 건을 DB에 다시 썼다. 같은 페이지에서 마지막으로 성공한 가져오기 때의 옛 칸 JSON 글자열을 기억해, 그대로면 쓰지 않는다. 옛 칸이 바뀌면(다른 기기의 건, 쓰기 실패로 더한 건) 다시 가져온다. 가져오기가 실패하면 기억하지 않아 다음에 다시 한다.
3. DB 쓰기가 실패해 옛 칸에 더한 건이 다른 변경을 기다려야 드라이브에 올라갔다. 옛 칸에 저장되면 `window.driveSync.scheduleUpload()`로 동기화를 예약한다.
4. `window.readingLog`가 없는 페이지의 「파일도 삭제」가 `reading-log.json`을 남기고도 성공으로 알렸다. 그 페이지도 이름(`reading-log.json`)으로 찾아 지우고, 그 찾기가 실패하면 삭제를 확인하지 못한 것으로 본다(유닛 둘).
5. 덮인 쪽의 건이 「다음 동기화에서」 다시 올라간다고 적었으나, 10분 건너뛰기 때문에 10분이 지난 뒤의 첫 동기화나 앱을 다시 연 뒤의 첫 동기화에서 올라간다. ADR-078 §4와 설계 §7의 문장을 고쳤다.
6. `js/idb.js` 머리 주석의 사용처에 `reading-log.js`를 넣고, 그 모듈은 불러올 때 DB를 열어 스크립트 차례(`idb.js` defer가 모듈보다 먼저)에 기댄다고 적었다.
7. 캐시한 기록 파일 식별자를 읽는 함수가 상태 기계와 `reading-log.js`에 따로 있었다. `readingLog.cachedFileId()` 하나로 모으고, 모듈이 없는 페이지에서는 캐시를 읽지 않는다(그 페이지의 캐시는 모듈이 쓴 적이 없고, 이름으로 찾기가 그 파일을 찾는다).
8. 두 기기의 첫 동기화가 겹쳐 생긴 `reading-log.json` 둘은 운영에서 저절로 합쳐지지 않았다(사용자 결정으로 기록만 하지 않고 바로 고쳤다). 앱을 연 뒤 첫 맞추기는 식별자를 캐시했어도 이름으로 찾고, 둘 이상이면 드라이브가 가장 먼저 만든 파일(`createdTime`, 같거나 없으면 가장 작은 식별자)에 모든 건을 모아 올린 뒤 나머지를 지운다. 기록이 아닌 파일이 끼면 그 회차에는 올리거나 지우지 않는다. 이를 위해 `findSyncFileId`가 파일마다 `createdTime`을 함께 돌려준다(`fileId`, `fileIds`는 그대로).

## 검증

- `node --test tests/unit/*.test.js`: 실패 0. 새 `reading-log.test.js` 48건, `state-machine.test.js` +11, `store-v2.test.js` +3, `transport.test.js` +3, `debug-log.test.js` +1.
- `npm run typecheck`: 오류 0.
- `python3 tools/prose/prose.py lint --changed origin/dev`: 조사, 물결표, 용어 0.
- e2e `test_reading_progress.py`의 읽은 때의 기록 시험은 사용자 자료 DB를 읽게 고쳤다(구현 커밋에서 실행).
- e2e `test_drive_sync.py`(새 시험 `test_reading_log_reaches_its_own_file_and_delete_removes_both` 포함)와 `test_reading_progress.py`: 이 작업 폴더의 서버를 8091 포트로 띄워 실행, 63건 통과. `test_drive_mobile_settings_view_redraws_after_delete`는 「연결」이 보이자마자 파일이 지워졌다고 보았는데, 지우기는 새로 고침이 시작한 회차를 기다리므로 지워질 때까지 기다리게 고쳤다(앱을 연 뒤 첫 맞추기가 기록 파일을 다시 찾게 되어(8) 회차가 길어지며 드러났다).

## 갱신한 문서

- `docs/decisions/078-verse-reading-progress.md`: 상태(1단계 구현 완료), §4 첫 문장, 맞출 것이 없을 때 건너뛰는 규칙, 덮인 건이 다시 올라가는 때, 파일 둘의 합치기, 옛 칸 가져오기 건너뛰기
- `docs/decisions/015-storage-strategy.md`: D1의 동기화 저장소 설명, D3 원칙(사용자 자료 DB를 읽은 때의 기록이 처음 만들었다, 장의 횟수 등은 D1에 남는다), D6 아래 문장
- `docs/design/verse-reading-progress.md`: §7 「맞출 것이 없으면 건너뛴다」(Claude 판단), 덮인 건이 다시 올라가는 때, 파일 둘의 합치기(사용자 결정), 옛 칸 가져오기 건너뛰기와 옛 칸에 더할 때의 동기화 예약
- `js/idb.js`: 머리 주석의 사용처
- `docs/topics/sync.md`: 「지금 동작」에 「읽은 때의 기록을 따로 둔 파일로 동기화한다」(파일 둘의 합치기, 옛 칸이 그대로면 가져오지 않기, 옛 칸에 더할 때 동기화 예약), `log`가 옛 칸이 된 것, known-issues §33의 읽은 때의 기록(기기 저장은 옮겼고 나눠 올리기는 남았다), 「남은 일」의 올릴 때 빠지는 건, 「결정」에 ADR-078
- `docs/topics/bookmark.md`: 「장을 읽었는지 잰다」의 기록 줄(`readLogEntry`, `window.readingLog.add`, 기다리지 않는 쓰기의 한계), 「결정」에 ADR-078
- `docs/architecture.md`: §1 그림의 개수, §4 모듈 표(`reading-log.js`, 상태 기계와 `store-v2.js`), §4.3 연결 해제와 기록 파일, §5 키(`bible-user-data`, `bible-drive-cache-log-file-id`, `reading-log.json`), 부록 A의 078, 부록 B
- `docs/roadmap.md`: 「저장소 조사」 3을 북마크와 읽기 기록의 나머지로 좁힘
- `tests/README.md`: `reading-log.test.js` 줄, 바뀐 유닛 파일의 설명과 건수, `test_reading_progress.py` 설명
