# 웹 푸시의 플랫폼 조사 (2026-12-25)

절 번호는 설계 문서 `docs/design/prayer-reminders.md`에 있던 그대로다. 결론(§3.1)은 그 문서에 있다. 「이 설계」는 그 문서를 가리킨다.

### 3.2 iOS와 iPadOS

- **지원하는 형태.** 홈 화면에 추가한 웹 앱은 iOS와 iPadOS 16.4부터 Web Push를 받는다(확인 [A1]). Safari 탭에서는 `Notification`과 `PushManager`가 없다(확인. MDN 호환 자료: 「홈 화면에 저장한 웹 앱이 아니면 정의되지 않는다. 매니페스트의 `display`가 기본값이 아니어야 한다」 [M1]). 이 앱의 매니페스트는 `display: standalone`이다.
- **다른 브라우저.** 16.4부터 다른 브라우저도 사이트를 홈 화면에 추가할 수 있고, 어느 브라우저로 추가했든 웹 앱으로 열린다(확인 [A2]). 16.4의 Web Push는 「홈 화면의 웹 앱」에 준 것이고 브라우저를 가리는 말이 없다(확인 [A2]). 그래서 다른 브라우저로 추가한 웹 앱도 받는다고 본다(추정. 그렇다고 적은 문장은 찾지 못했다). 실제 기기에서 확인한다.
- **EU.** iOS 17.4 베타가 EU에서 홈 화면의 웹 앱을 없앴다가 2024-03-01에 Apple이 되돌렸다(2차 [A9]). 지금의 Apple 문서에서 웹 앱의 푸시가 EU에서 다르다는 글은 찾지 못했다.
- **앱이 실행 중이 아닐 때.** Apple의 푸시 서비스(APNs)가 전한다(확인 [A2]). 알림은 잠금 화면, 알림 센터, 연결한 Apple Watch에 다른 앱의 알림처럼 뜨고 집중 모드를 따른다(확인 [A2]). WebKit의 소스에서는 따로 도는 프로세스(webpushd)가 푸시를 받아 서비스 워커를 깨운다(확인 [A6]). 기기를 다시 켠 직후나 앱을 위로 밀어 닫은 뒤에도 오는지를 적은 1차 출처는 찾지 못했다.
- **권한.** 권한 요청은 사용자의 직접 조작(단추를 누름)에 대한 응답이어야 한다(확인 [A2], [A3]). WebKit의 소스는 권한이 아직 정해지지 않았을 때만 사용자 조작이 있었는지를 본다. 권한이 이미 허용되어 있으면 조작 없이 구독한다(확인 [A6]. 실제 기기의 동작은 확인하지 못했다). 허용한 웹 앱은 「설정」 앱의 「알림」에서 다른 앱처럼 관리한다(확인 [A2]). 처음에 거절한 웹 앱이 그 목록에 보이는지, 다시 허용하는 길이 무엇인지는 1차 출처에서 찾지 못했다. 실제 기기에서 확인한다.
- **알림을 띄우지 않는 푸시.** `userVisibleOnly: true`가 필수다. 푸시를 받고 알림을 띄우지 않으면 WebKit의 글은 「구독을 취소한다」고, Apple의 문서는 「알림 권한을 거둔다」고 적는다(확인 [A3], [A4]. 두 글의 말이 다르다). WebKit의 소스에서 한도는 3번이고, 30초 안에 알림을 띄우지 않은 푸시를 센다. 3번이 되면 그 출처(origin)의 구독을 모두 지운다(확인 [A6]). 선언형 웹 푸시는 이 한도에 들지 않는다(확인 [A5], [A6]).
- **선언형 웹 푸시.** iOS와 iPadOS 18.4의 홈 화면 웹 앱, macOS의 Safari 18.5부터다(확인 [A5], [A7]). §3.7에 적는다.
- **구독의 수명.** 만료 기간을 적은 문서는 찾지 못했다. `pushsubscriptionchange` 이벤트는 iOS에서 지원하지 않는다(확인 [M2]). WebKit 개발자는 2024-05에 「이 이벤트를 보내지 않는다」고 적었다(확인 [A8]의 273063). 홈 화면에서 웹 앱을 지우면 그 구독도 지운다(확인 [A6]). 홈 화면의 웹 앱은 Safari의 7일 저장소 삭제에서 빠진다(확인 [A10]).
- **알림의 모습.** 제목, 본문, `data`는 쓸 수 있다. `icon`은 적어도 효과가 없고 웹 앱의 아이콘이 보인다. `badge`, `image`, `actions`, `renotify`, `requireInteraction`은 없다. `tag`는 적을 수 있지만 같은 `tag`의 앞 알림을 바꾸지 않는다(확인 [M1], [A8]의 258922).
- **눌렀을 때.** 앱을 아이콘으로 연 뒤 뒤로 보냈을 때 알림을 누르면 앱만 앞으로 오고 `notificationclick`이 오지 않는다는 보고가 iOS 26.6과 27.2에도 이어진다. 선언형의 `navigate`도 몇 시간 뒤에는 가끔 옮겨 가지 않는다는 보고가 있다(확인: 버그 보고가 열려 있다 [A8]의 268797. Apple이 재현을 확인한 것은 아니다).

### 3.3 Android

- **지원.** Chrome은 42부터, Samsung Internet은 4.0부터, Firefox는 48부터다(확인 [M2], [G9]). 설치는 조건이 아니다. 설치하지 않은 탭에서도 구독할 수 있다(추정: 읽은 출처 어디에도 설치 조건이 없고, 호환 자료에 iOS와 같은 단서가 없다).
- **브라우저가 꺼져 있을 때.** Android는 푸시가 오면 앱이 닫혀 있어도 그 앱을 깨운다(확인 [G1]). Chrome의 푸시 서비스는 FCM이다(확인 [G2]). 사용자가 「강제 종료」한 뒤에도 오는지는 찾지 못했다. Samsung Internet이 완전히 닫힌 뒤에도 받는지는 Samsung의 문서에 없고 2차 글은 엇갈린다. Firefox는 Mozilla의 푸시 서비스가 FCM으로 넘겨 전한다(확인 [Z1]). 닫힌 Firefox가 받는지는 엇갈린다(§3.12).
- **설치한 앱과 탭의 차이.** Chrome이 만든 WebAPK로 설치한 앱의 알림은 그 앱이 띄운 것으로 보인다(확인 [G3]). 탭의 알림은 Chrome의 알림이고 사이트마다 알림 채널이 따로 있다(확인: Chromium 소스 `NotificationPlatformBridge.java` [G3]).
- **절전.** 화면이 꺼지고 Doze 상태이면 보통 우선순위의 FCM 메시지는 유지 관리 시간대까지 미뤄지고, 높은 우선순위는 제한이 없다(확인 [N1]). Web Push의 `Urgency: high`가 FCM의 높은 우선순위가 되는지를 적은 1차 출처는 찾지 못했다(2차). Android 13부터는 높은 우선순위로 보내고 알림을 띄우지 않는 앱의 메시지를 낮춘다(확인 [N1]). Firefox의 푸시 서비스는 `Urgency`를 FCM에 넘기지 않는다(확인 [Z1]). 그래서 Firefox는 절전 중에 늦을 수 있다(추정).
- **권한.** Android 13부터 앱마다 알림 권한이 따로 있고, WebAPK도 설치할 때 받지 않아 실행 중에 요청한다(확인 [N2], [G3]). Android의 Chrome 155부터는 화면을 막지 않는 권한 창이 뜨고, 사용자가 고르지 않은 채 창이 사라지면 요청이 끝나 결과가 `"default"`일 수 있다(확인 [G4]).
- **권한을 거두는 경우.** Chrome은 한동안 찾지 않은 사이트의 알림 권한을 거둘 수 있다(확인 [G5]). Google의 글은 이 기능이 「참여가 매우 낮고 알림을 많이 보내는」 사이트에만 적용되고 설치한 웹 앱에는 적용되지 않는다고 적는다(확인 [G6]). 도움말의 문장과 이 글이 같은 기능을 가리킨다고 본다(추정. 같다고 적은 출처는 없다). 그렇다면 날마다 몇 번 보내는 이 앱은 대상 밖이다.
- **알림을 띄우지 않는 푸시.** `userVisibleOnly: true`가 필수다. 알림을 띄우지 않으면 Chrome이 「이 사이트는 백그라운드에서 업데이트되었습니다」라는 알림을 대신 띄운다. 사이트의 탭이 보이고 있거나 봐주는 할당량이 남아 있으면 띄우지 않는다(확인 [G7]).
- **알림의 모습.** `icon`, `badge`(상태 표시줄의 단색 아이콘), `tag`, 동작 단추를 쓸 수 있다(확인 [M1]). `navigate`(선언형)는 Chrome과 Samsung Internet에 없다(확인 [M1]). 알림을 누르면 `clients.openWindow()`가 설치한 앱의 창에서 열 수 있다(확인 [M3]. 「열 수 있다」이고 보장은 아니다).

### 3.4 Windows

- **Chrome.** 서비스 워커는 브라우저의 프로세스가 실행 중일 때만 푸시를 처리한다. 창이 열려 있을 필요는 없다(확인 [G1], [G8]). Windows에서 창을 모두 닫은 뒤에도 프로세스가 남는지는 「Chrome을 닫은 뒤에도 백그라운드 앱을 계속 실행」 설정과 백그라운드 권한이 있는 확장에 달려 있다(확인: Chromium 소스 [G8]). 구독이 있다는 것만으로는 Chrome이 남지 않는다(확인: 소스). 꺼져 있는 동안 온 메시지는 FCM이 보관 시간 동안 갖고 있다가 다음에 연결될 때 전한다(확인 [F1]).
- **Edge.** Windows의 Edge는 Windows의 푸시 서비스(WNS)를 쓴다(확인 [E2]). Edge 85부터 Windows 10 20H1 이상에서 Edge가 닫혀 있어도 알림을 받고, 그 글은 설치한 앱만이 아니라 Push API를 쓰는 사이트 모두를 말한다(확인 [E3]). 다만 Microsoft의 다른 문서는 「브라우저가 실행 중이어야 하고, 아니면 다음에 브라우저를 열 때 알림이 뜬다. 설치한 PWA는 앱을 실행하지 않아도 온다」고 적는다(확인 [E4]. 서로 엇갈린다). 실제 기기에서 탭과 설치한 앱을 따로 확인한다. Edge 105부터 설치한 PWA의 알림은 그 앱의 이름과 아이콘으로 뜬다(확인 [E5]).
- **Firefox.** Firefox가 실행 중일 때만 받는다. 닫혀 있는 동안 푸시를 받아 Firefox를 창 없이 실행하는 도우미(notification-helper.exe)가 159부터 실험으로 있지만 기본으로 꺼져 있고 일부 사용자에게만 열려 있다(확인 [Z2], [Z3]).
- **운영체제.** 알림은 「설정 > 시스템 > 알림」에서 앱마다 켜고 끈다. 방해 금지 중에는 배너가 뜨지 않고 알림 센터로 간다(확인 [E6]).

### 3.5 macOS

- **Safari.** macOS 13의 Safari 16부터 Web Push를 받고(WebKit의 다른 글 둘은 16.1이라고 적는다), Safari가 실행 중이 아니어도 온다(확인 [A3]). Dock에 추가한 웹 앱은 macOS 14의 Safari 17부터 푸시를 받고, 알림 권한을 Safari와 따로 받는다(확인 [A11], [A12]). Dock의 웹 앱을 종료한 뒤에도 오는지를 적은 1차 출처는 찾지 못했다.
- **Chrome, Edge, Firefox.** 창을 모두 닫아도 앱이 실행 중이면 온다. 완전히 종료하면 오지 않는다(Chrome 확인 [G1], [G8]. Firefox 확인 [Z2]: 도우미는 Windows만이다. Edge는 1차 출처를 찾지 못했다).
- **표시.** Chrome 152부터 macOS에 설치한 PWA의 알림은 그 앱의 이름과 아이콘으로 뜨고, 시스템 설정에 그 앱의 항목이 따로 생기며 권한도 따로 받는다(확인 [G10]).

### 3.6 푸시 서비스와 프로토콜

- **보내는 요청.** 서버는 구독의 주소(endpoint)에 HTTP POST를 보낸다. 201이면 받은 것이다(확인 [R1] §5). `TTL` 머리글은 필수다(확인 [R1] §5.2). RFC는 `TTL: 0`을 허용하지만 Apple은 「양수가 아니면」 `BadTtl`로 거절한다고 적었다(확인 [A4]). 그래서 늘 양수를 보낸다.
- **`Urgency`.** `very-low`, `low`, `normal`, `high`이고 없으면 `normal`이다(확인 [R1] §5.3). Apple은 「바로 전하려면 `high`」라고 적는다(확인 [A4]).
- **`Topic`.** 같은 `Topic`의 새 메시지는 아직 전하지 못한 앞 메시지를 대신한다. URL에 안전한 Base64 글자 32자까지다(확인 [R1] §5.4). Apple과 Mozilla는 지원한다고 적었다(확인 [A4], [Z4]). Mozilla의 문서 한 곳은 영문자와 숫자만 받는다고 적어 소스와 다르다. FCM과 WNS가 Web Push의 `Topic`을 지키는지는 찾지 못했다.
- **암호화.** 본문은 `aes128gcm`으로 암호화한다. 구독의 공개 키(`p256dh`)와 인증 비밀값(`auth`)을 쓴다. 푸시 서비스는 4096바이트까지의 본문을 413으로 거절하지 못한다(확인 [R2], [R1] §7.2). Apple의 한도는 4KB다(확인 [A4]). Firefox의 Android 경로는 한도가 더 작다는 보고가 있다(2차). 이 설계의 메시지는 300바이트쯤이다.
- **VAPID.** 서버는 P-256 키로 서명한 JWT를 `Authorization: vapid t=…, k=…`로 보낸다. `aud`는 푸시 서비스의 출처, `exp`는 24시간 이내, `sub`는 `mailto:`나 `https:` 주소를 권장한다(확인 [R3]). Apple은 `sub`가 URL이나 `mailto:`가 아니면 거절하고, JWT를 한 시간에 한 번보다 자주 새로 만들지 말라고 적는다(확인 [A4]). 구독은 만들 때 준 공개 키에 묶인다. 키를 바꾸면 구독을 새로 만들어야 한다(확인 [R3] §4.2).
- **없어진 구독.** RFC는 404를 정하고(확인 [R1] §7.3), Apple과 Mozilla는 410도 쓴다(확인 [A4], [Z4]). 둘 다 「지운다」로 처리한다. 429에는 `Retry-After`가 올 수 있다(확인 [R1] §8.4).
- **주소의 호스트.** Chrome 계열은 `fcm.googleapis.com`이다(확인 [G2]). Apple은 `*.push.apple.com`을 허용하라고 적는다(확인 [A4]). WNS의 채널 주소는 `notify.windows.com` 아래다(확인 [E7]. 네이티브 앱 문서다). Mozilla의 `updates.push.services.mozilla.com`은 Mozilla의 2016년 글의 예에서만 보았다(확인 [Z5]). 구현할 때 실제 구독으로 확인한다.
- **WNS의 사정.** Microsoft의 문서는 네이티브 WNS만 다루고 Web Push의 한도와 `TTL`, `Topic`을 적지 않는다. pywebpush의 README는 2024-04부터 Microsoft가 `X-WNS-Type` 머리글을 요구한다고 적는다(확인: 라이브러리의 글 [L2]. Microsoft의 문서로는 확인하지 못했다). Windows의 Edge는 구현할 때 실제 기기로 확인한다.
- **보내는 쪽의 한도.** Chrome은 2026-01부터 참여가 낮고 푸시를 많이 보내는 사이트의 푸시를 분당 1,000건 이상의 값으로 제한하고 429를 준다(확인 [G11]). 이 앱의 규모는 그 아래다(§8.7).

### 3.7 선언형 웹 푸시

메시지 자체가 알림의 내용인 형식이다. 서비스 워커가 없거나 실패해도 브라우저가 알림을 띄운다.

- **형식.** 본문은 JSON이고 `"web_push": 8030`과 `notification`이 필수다. `notification`에는 `title`과 `navigate`(누르면 여는 주소)가 필수이고 `body`, `lang`, `dir`, `tag`, `silent`, `data` 등을 둘 수 있다. 맨 위의 `mutable`이 참이면 서비스 워커의 `push` 이벤트에 이 알림을 넘겨 바꿀 수 있게 하고, 서비스 워커가 제때 알림을 띄우지 않으면 원래 알림을 띄운다(확인 [W1], [A5]).
- **지원.** iOS와 iPadOS 18.4, macOS의 Safari 18.5(확인 [A5], [A7]). Firefox는 162(2026-12-08)부터 받는다(확인 [Z6]). Chrome에는 없다(2차. Chrome의 공식 입장은 찾지 못했다).
- **표준.** W3C Push API 작업 초안(2026-11-21)에 들어 있다(확인 [W1]). Mozilla의 입장은 긍정이다(확인 [Z7]).
- **지원하지 않는 브라우저.** 같은 메시지가 보통의 푸시로 서비스 워커의 `push` 이벤트에 온다(확인 [A5]). 그래서 한 형식으로 보내고, 서비스 워커가 같은 JSON을 읽어 알림을 띄우면 모든 브라우저를 덮는다.
- **주의.** 형식이 틀린 선언형 메시지는 보통의 푸시로 처리된다(확인 [W1], [A6]). 그때는 알림을 띄우지 않은 푸시의 한도가 적용된다. `app_badge`는 WebKit의 글과 지금의 소스가 자리를 다르게 읽으므로 쓰지 않는다.

### 3.8 구독의 수명

- 명세는 구독을 새로 고치거나 구독이 만료되면 `pushsubscriptionchange`를 보내야 한다고 하고, 권한이 거둬졌을 때는 「보낼 수 있다」고만 한다(확인 [W1]). 실제로는 믿을 수 없다. WebKit은 보내지 않고(§3.2), Chrome은 138부터 권한을 다시 허용했을 때만 빈 값으로 보내고(확인 [G12]), Firefox는 137부터 옛 구독만 싣고 새 구독은 싣지 않으며 스스로 다시 구독하지 않는다(확인 [M2], [Z9]. MDN의 두 항목 가운데 하나는 옛 설명 그대로다).
- `expirationTime`은 있지만 대개 `null`이고, 그래도 브라우저는 구독을 만료시킨다(확인 [G13]).
- 사용자가 권한을 거두거나 사이트 데이터를 지우면 구독이 없어진다(확인 [W1]: 권한을 거두면 구독을 끈다. 사이트 데이터는 추정).
- Firefox는 알림을 띄우지 않는 푸시에 구독마다 할당량(16)을 두고, 다 쓰면 구독을 지운다. 알림을 띄운 푸시는 세지 않는다(확인 [M4], [Z2]).
- 그래서 앱은 이벤트에 기대지 않고, 열 때마다 구독이 그대로인지 스스로 본다(§9.2).

### 3.9 서버 없이 되는 방법

없다.

- **Notification Triggers**(기기 안에서 시각을 예약하는 알림). Chrome이 80-83과 86-88에서 시험했고 개발을 끝냈다. 「플랫폼마다 일관되고 믿을 수 있는 경험을 줄 수 있을지 분명하지 않았다」가 까닭이다(확인 [G14]). 기본으로 켠 브라우저는 없다.
- **Periodic Background Sync.** Chromium 계열에만 있고 설치한 앱만 쓴다. 간격은 브라우저가 정하고 Chromium의 최소 간격은 12시간이다. 명세의 설명서가 「정한 시각에 이벤트를 일으키는 것은 목표가 아니다」라고 적는다(확인 [G15], [W2]). Mozilla는 부정, WebKit은 구현하지 않겠다고 했다(확인 [Z8], [A13]).
- **서비스 워커의 타이머.** 브라우저는 할 일이 없는 서비스 워커를 언제든 끝낼 수 있다(확인 [W3]). Chromium은 30초 쉬면 끝내고, 이벤트 하나는 5분까지이며 `push` 이벤트는 90초까지다(확인: 소스 [G16]). 몇 시간 뒤의 `setTimeout`은 남지 않는다(추정).
- **다른 제안.** W3C의 Task Scheduler API는 2015년에 중단됐다(확인 [W4]). 알림 표준의 「예약」 이슈는 2016년부터 열려 있고 제안이 없다(확인 [W5]).
- **캘린더 파일.** §12에 적는다. 알림을 대신하기에는 캘린더 앱마다 알람을 다루는 방식이 다르다.
- **운영체제에 넘기기.** 웹에서 Android의 알람 앱에 알람을 만드는 길은 없다(추정: 알람을 만드는 인텐트는 브라우저가 실행할 수 있는 종류가 아니다 [N3]). iOS는 사용자가 이미 만든 단축어를 주소로 실행할 수 있을 뿐이다(확인 [A14]).

### 3.10 시각의 정확도

- 서버는 분 단위로 보낸다. 그 뒤의 늦음은 푸시 서비스와 기기가 정한다. 전달 시간을 보장하는 문서는 없다. FCM은 「대개 보낸 직후에 전한다」고만 적는다(확인 [F1]).
- 기기가 꺼져 있거나 연결이 없으면 푸시 서비스가 `TTL` 동안 보관했다가 전한다(확인 [R1], [F1], [A4]).
- 시간대는 브라우저의 `Intl.DateTimeFormat().resolvedOptions().timeZone`으로 얻는다. 대상 브라우저가 모두 지원하지만, 값이 IANA 이름이 아니라 시차(`+09:00`)일 수도 있고 별칭일 수도 있다(확인 [M5]). 서버는 둘 다 받는다.
- 일광 절약 시간과 기기의 시간대가 바뀌는 경우의 규칙은 §8.4에 있다.

### 3.11 알림의 내용

| 값 | iOS, iPadOS, macOS Safari | Android Chrome | 데스크톱 Chrome, Edge | Firefox |
| --- | --- | --- | --- | --- |
| 제목, 본문 | 된다 | 된다 | 된다 | 된다 |
| `icon` | 효과 없음(앱 아이콘) | 된다 | 된다 | 된다 |
| `badge`(단색 아이콘) | 없음 | 된다 | 된다 | 없음 |
| `tag`(같은 알림의 교체) | 바꾸지 않는다 | 된다 | 된다 | 된다 |
| 동작 단추 | 없음 | 된다 | 된다 | 152부터 |
| 선언형 메시지와 `navigate` | iOS와 iPadOS 18.4, Safari 18.5부터 | 없음 | 없음 | 162부터 |

출처는 MDN 호환 자료다(확인 [M1]). 마지막 줄은 선언형 메시지를 받는 버전이고 출처가 다르다(확인 [A5], [A7], [Z6]). MDN은 `navigate` 값 자체를 Safari와 iOS 18.5, Firefox 158부터로 적는다. 그래서 1단계의 알림은 제목과 본문, 누르면 여는 주소만 쓰고, 동작 단추(「나중에」 등)는 쓰지 않는다.

### 3.12 조사하지 못한 것과 출처가 엇갈린 것

- 닫힌 Edge(Windows)가 받는지. Microsoft의 두 글이 엇갈린다(§3.4).
- 닫힌 Firefox(Android)가 받는지. web.dev는 「Android의 모든 브라우저를 깨운다」고 적고, 강제 종료한 Firefox는 받지 못한다는 버그 보고(2차)가 있다.
- iOS에서 다른 브라우저로 홈 화면에 추가한 웹 앱의 푸시(추정만 있다), 처음에 거절한 뒤 다시 허용하는 길, 기기를 다시 켠 직후의 전달, 권한이 허용된 채 구독만 없어졌을 때 조작 없이 다시 구독되는지.
- `Urgency`가 FCM의 우선순위로 바뀌는 규칙(2차만 있다).
- FCM과 WNS가 `Topic`을 지키는지, WNS의 Web Push 한도.
- Chrome의 도움말이 말하는 「한동안 찾지 않은 사이트」의 규칙과 Google의 글이 말하는 기능이 같은 것인지(§3.3).
- 저전력 모드(iOS), 절전 모드(Android), 제조사의 배터리 관리가 웹 푸시를 늦추는지는 1차 출처가 없다.
- Notification Triggers의 Chrome Platform Status 항목은 「개발자 시험 중」으로 남아 있어 Chrome 문서(개발 종료)와 다르다. Chrome 문서를 따랐다.
- `pushsubscriptionchange`의 Chrome 버전은 호환 자료(138)와 출시 예고(Android 137)가 다르다.

## 18. 출처

모두 2026-12-25에 읽었다. 날짜는 그 글에 적힌 날이고, 없으면 적지 않았다.

**Apple, WebKit**

- [A1] Safari 16.4 Release Notes, developer.apple.com/documentation/safari-release-notes/safari-16_4-release-notes
- [A2] Web Push for Web Apps on iOS and iPadOS, webkit.org/blog/13878 (2023-02-16)
- [A3] Meet Web Push, webkit.org/blog/12945 (2022-06-07)
- [A4] Sending web push notifications in web apps and browsers, developer.apple.com/documentation/usernotifications/sending-web-push-notifications-in-web-apps-and-browsers
- [A5] Meet Declarative Web Push, webkit.org/blog/16535 (2025-03-27)
- [A6] WebKit 소스(main): `Source/WebKit/Shared/WebPushDaemonConstants.h`, `Source/WebKit/webpushd/`, `Source/WebCore/Modules/push-api/PushManager.cpp`, `Source/WebCore/Modules/notifications/NotificationJSONParser.cpp`, github.com/WebKit/WebKit
- [A7] WebKit Features in Safari 18.4, webkit.org/blog/16574 (2025-03-31). Safari 18.5 Release Notes
- [A8] WebKit Bugzilla, bugs.webkit.org: 258922(같은 `tag`의 알림이 바뀌지 않는다), 268797(`notificationclick`이 오지 않는다), 273063(구독이 쓸 수 없게 된다), 263687, 279456, 280160, 280162
- [A9] macrumors.com/2024/03/01/apple-walks-back-decision-to-disable-eu-web-apps (2차)
- [A10] Tracking Prevention in WebKit, webkit.org/tracking-prevention
- [A11] WebKit Features in Safari 17.0, webkit.org/blog/14445
- [A12] Use Safari web apps on Mac, support.apple.com/en-us/104996 (2026-05-27)
- [A13] WebKit Bugzilla 204117(Periodic Background Sync, WONTFIX, 2019-12-07)
- [A14] Run a shortcut from a URL, support.apple.com/guide/shortcuts/run-a-shortcut-from-a-url-apd624386f42/ios
- [A15] Subscribe to calendars on Mac, support.apple.com/guide/calendar/share-calendars-icl32362/mac

**MDN**

- [M1] 호환 자료 `api.Notification`, `api.ServiceWorkerRegistration.showNotification`, developer.mozilla.org/en-US/docs/Web/API/Notification
- [M2] 호환 자료 `api.PushManager`, `api.ServiceWorkerGlobalScope.pushsubscriptionchange_event`, `api.PushSubscription.expirationTime`
- [M3] Clients.openWindow(), developer.mozilla.org/en-US/docs/Web/API/Clients/openWindow
- [M4] Push API, developer.mozilla.org/en-US/docs/Web/API/Push_API
- [M5] Intl.DateTimeFormat.prototype.resolvedOptions(), developer.mozilla.org

**Google, Chromium, Android**

- [G1] Push notifications FAQ, web.dev/articles/push-notifications-faq
- [G2] Web Push Interoperability Wins, developer.chrome.com/blog/web-push-interop-wins
- [G3] WebAPKs on Android, web.dev/articles/webapks. Chromium `components/webapps/docs/android_architecture.md`. Chromium 소스 `NotificationPlatformBridge.java`
- [G4] Notification prompts on Android, developer.chrome.com/blog/notification-prompts-android (2026-07-22)
- [G5] Use notifications to get alerts, support.google.com/chrome/answer/3220216
- [G6] Automatic notification permission revocation, blog.google/chromium/automatic-notification-permission (2025-10-10)
- [G7] Handling messages, web.dev/articles/push-notifications-handling-messages. Chromium 소스 `chrome/browser/push_messaging/push_messaging_notification_manager.cc`
- [G8] chromium-dev 토론 jqrtJCPMb-k(2023-03-08). Chromium 소스 `chrome/browser/push_messaging/push_messaging_service_impl.cc`, `BackgroundModeEnabled.yaml`
- [G9] Samsung Internet Web Developer Guide, developer.samsung.com/internet/android/web-developer-guide.html
- [G10] Notification attribution on macOS, developer.chrome.com/blog/notification-attribution-macos (2026-07-16)
- [G11] Web Push rate limits, developer.chrome.com/blog/web-push-rate-limits (2026-01-06)
- [G12] Chrome 138 release notes, `developer.chrome.com/release-notes/138`. blink-dev의 출시 예고(2025-04-17)
- [G13] Subscribing a user, web.dev/articles/push-notifications-subscribing-a-user
- [G14] Notification Triggers, `developer.chrome.com/docs/web-platform/notification-triggers`. blink-dev 토론 xOTmlUxPj7A(2020-09-24)
- [G15] Periodic Background Sync, `developer.chrome.com/docs/capabilities/periodic-background-sync`. Chromium 소스 `content/public/browser/background_sync_parameters.cc`
- [G16] Chromium 소스 `third_party/blink/public/mojom/service_worker/service_worker.mojom`, `service_worker_event_queue.h`
- [F1] Setting message lifespan, firebase.google.com/docs/cloud-messaging/customize-messages/setting-message-lifespan. Message priority, firebase.google.com/docs/cloud-messaging/android/message-priority
- [N1] Power management restrictions, developer.android.com/topic/performance/power/power-details. Doze and App Standby, developer.android.com/training/monitoring-device-state/doze-standby
- [N2] Notification runtime permission, developer.android.com/develop/ui/compose/notifications/notification-permission
- [N3] Android Intents with Chrome, developer.chrome.com/docs/android/intents. Common intents, developer.android.com/guide/components/intents-common

**Microsoft**

- [E2] ForceBuiltInPushMessagingClient 정책, learn.microsoft.com/en-us/deployedge/microsoft-edge-policies/ForceBuiltInPushMessagingClient (2026-11-03)
- [E3] Microsoft Edge Blog, blogs.windows.com/msedgedev/?p=24610 (2020-11-16)
- [E4] ASP.NET Core Blazor PWA push notifications, learn.microsoft.com/en-us/aspnet/core/blazor/progressive-web-app/push-notifications (2026-12-02)
- [E5] What's new in PWAs, learn.microsoft.com/en-us/microsoft-edge/progressive-web-apps/whats-new/pwa (2026-11-18). Re-engage users with push messages, learn.microsoft.com/en-us/microsoft-edge/progressive-web-apps/how-to/push (2026-09-02)
- [E6] Notifications and Do Not Disturb in Windows, support.microsoft.com
- [E7] WNS overview, learn.microsoft.com/en-us/windows/apps/develop/notifications/push-notifications/wns-overview (2026-08-30)
- [E8] MS-OXCICAL, MS-STANOICAL, learn.microsoft.com/en-us/openspecs

**Mozilla**

- [Z1] autopush-rs 소스 `autoendpoint/src/routers/fcm/client.rs`. PR 841(긴급도, 머지되지 않음), github.com/mozilla-services/autopush-rs
- [Z2] Push notification helper, source.firefox.dev/docs/toolkit/mozapps/pushnotificationhelper. Firefox 소스 `dom/push/PushService.sys.mjs`, `modules/libpref/init/all.js`
- [Z3] Bugzilla 2069171(Windows의 도우미 출시 계획)
- [Z4] autopush HTTP API와 오류 코드, mozilla-services.github.io/autopush-rs/http.html, errors.html
- [Z5] Using VAPID with WebPush, blog.mozilla.org/services/2016/04/04/using-vapid-with-webpush
- [Z6] Firefox 162 Release Notes, firefox.com/en-US/firefox/162.0/releasenotes (2026-12-08)
- [Z7] mozilla/standards-positions PR 1190(2025-03-20)
- [Z8] mozilla/standards-positions 이슈 214(2019-12-12)
- [Z9] Bugzilla 1635524(`pushsubscriptionchange`에 옛 구독을 싣는다, Firefox 137에서 고침), 1497429(스스로 다시 구독하기, 열려 있다)

**표준**

- [R1] RFC 8030 Generic Event Delivery Using HTTP Push (2016-12)
- [R2] RFC 8291 Message Encryption for Web Push (2017-11). RFC 8188 (2017-06)
- [R3] RFC 8292 VAPID (2017-11)
- [R4] RFC 5545 iCalendar (2009-09)
- [W1] Push API, W3C Working Draft, w3.org/TR/push-api (2026-11-21)
- [W2] Periodic Background Sync 설명서, github.com/WICG/background-sync
- [W3] Service Workers, w3c.github.io/ServiceWorker
- [W4] Task Scheduler API, W3C Working Group Note, w3.org/TR/task-scheduler (2015-07-23)
- [W5] whatwg/notifications 이슈 69(2016-03-29부터 열려 있다)

**서버의 선택지**

- [C1] Cloudflare Workers의 한도와 Cron Triggers, D1의 요금, developers.cloudflare.com (2026-12-22)
- [C2] OneSignal이 모으는 정보, documentation.onesignal.com/docs/en/data-collected-by-the-onesignal-sdk. Firebase Cloud Messaging의 웹 설정, firebase.google.com/docs/cloud-messaging/web/get-started
- [C3] EventBridge Scheduler의 일정 종류와 요금, AWS Lambda의 요금, docs.aws.amazon.com, aws.amazon.com
- [C5] AWS의 공개 요금표, 서울 리전: `pricing.us-east-1.amazonaws.com/offers/v1.0/aws/<서비스>/current/ap-northeast-2/index.json`의 AWSLambda, AmazonDynamoDB, AWSEvents(게시 2026-12-10), AmazonCloudWatch(게시 2026-12-17). 2026-12-25에 받았다
- [C6] AWS Lambda의 요금과 무료 한도, aws.amazon.com/lambda/pricing. 함수 URL의 요금과 API Gateway와의 차이, docs.aws.amazon.com/lambda/latest/dg/furls-http-invoke-decision.html. 함수 URL에 요청 수 제한이 없다는 것, aws.amazon.com/blogs/compute/securing-lambda-function-urls-using-amazon-cognito-amazon-cloudfront-and-aws-waf
- [C7] EventBridge의 요금(Scheduler의 무료 한도), aws.amazon.com/eventbridge/pricing. 적어도 한 번 전달, aws.amazon.com/eventbridge/faqs. 가장 짧은 단위 1분과 재시도의 기본값, aws.amazon.com/blogs/compute/introducing-amazon-eventbridge-scheduler
- [C8] DynamoDB의 요금, 읽기와 쓰기 단위의 정의, 무료 한도, aws.amazon.com/dynamodb/pricing
- [C9] Lambda의 Python 런타임에 든 것과 의존 패키지의 책임, docs.aws.amazon.com/lambda/latest/dg/python-package.html. 런타임의 지원 종료, aws.amazon.com/blogs/compute/managing-aws-lambda-runtime-upgrades
- [C10] AWS가 고객의 콘텐츠를 두는 리전, aws.amazon.com/compliance/data-privacy-faq. Parameter Store의 요금, aws.amazon.com/systems-manager/pricing
- [C4] Google 캘린더 도움말 37118(가져오기), support.google.com/calendar
- [L1] web-push 4.0.0, registry.npmjs.org/web-push
- [L2] pywebpush 2.5.0, pypi.org/project/pywebpush와 github.com/web-push-libs/pywebpush
- [L3] webpush-go 1.4.0, github.com/SherClockHolmes/webpush-go
- [L4] web-push(Rust) 0.11.0, crates.io/crates/web-push
- [L5] minishlink/web-push 11.0.1, packagist.org/packages/minishlink/web-push

**한국의 법과 안내서**

- [K1] 정보통신망 이용촉진 및 정보보호 등에 관한 법률 제50조(시행 2026-10-02), law.go.kr
- [K2] 개인정보 보호법 제2조제1호(시행 2026-09-11), law.go.kr
- [K3] 불법스팸 방지를 위한 정보통신망법 안내서(KISA, 8차 개정, 2026-11), `kisa.or.kr/401/form?page=1&postSeq=3812`
