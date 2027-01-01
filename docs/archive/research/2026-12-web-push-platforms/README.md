# 웹 푸시의 플랫폼 조사 기록 (2026-12-25)

전례독서 알림(#1215, ADR-109)을 설계하며 네 플랫폼(iOS와 iPadOS, Android, Windows, macOS)의 웹 푸시를 조사한 기록이다. 설계 문서 `docs/design/prayer-reminders.md`의 §3.2부터 §3.12까지와 §18을 2027-01-01에 이 폴더로 옮겼다. 절 번호와 출처 번호(`[A1]` 등)는 그대로다. 특정 시점의 기록이라 갱신하지 않는다.

| 파일 | 내용 |
| --- | --- |
| `report.md` | 플랫폼마다의 동작, 푸시 서비스와 프로토콜, 선언형 웹 푸시, 서버 없이 되는 방법, 조사하지 못한 것, 출처 |

2027-01-01에 Apple의 문서 「Sending web push notifications in web apps and browsers」를 다시 읽어 HTTP/1.1 허용, 양수여야 하는 `TTL`, URL이나 `mailto:`인 `sub`, 410의 뜻이 보고서와 같음을 확인했다. WebKit의 글과 버그 목록은 그날 다시 읽지 못했다.
