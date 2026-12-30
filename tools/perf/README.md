# tools/perf: 여는 시간 측정

앱을 여는 데 걸리는 시간을 잰다. 운영처럼 HTTP/2와 압축으로 연 앱을 느린 네트워크와 CPU에서 연다. 성능을 고치는 PR은 고치기 전과 뒤를 같은 기계에서 재어 원장 「검증」에 적는다. 기준값과 하지 않기로 한 일은 `docs/archive/design/performance.md`에 있다. 메모리는 이 도구로 재지 않는다. 다른 방법으로 잴 때는 1분 넘게 두고, 바꾸지 않은 경우와 나란히 잰다. 바로 재면 곧 정리될 임시 메모리까지 센다.

운영 사이트를 잴 때:

```bash
pyenv exec python tools/perf/measure.py https://viamedia.anglican.kr /lectionary          # 재방문
pyenv exec python tools/perf/measure.py https://viamedia.anglican.kr / --cold --runs 3    # 첫 방문
```

작업 폴더를 잴 때는 배포 사본을 만들어 HTTP/2 서버로 연다. `scripts/serve.py`는 압축하지 않는 HTTP/1.1이고, `localhost`에서는 서비스 워커가 네트워크를 먼저 써서(`sw.js`의 `IS_DEV`) 운영의 시간과 다르다.

```bash
out=$(mktemp -d)
cp -r index.html privacy.html sw.js sw-version.js version.json manifest.webmanifest favicon.ico js css assets "$out"
node scripts/strip_deploy.mjs . "$out" js css sw.js
node tools/perf/serve_h2.mjs 8441 "$out" data &    # 같은 터미널에서 띄운다(`$out`을 함께 쓴다)
pyenv exec python tools/perf/measure.py https://perf.test:8441 /lectionary
kill %1                                            # 다 쟀으면 서버를 끝낸다
```

- 값은 여러 번의 중앙값이고 단위는 ms다(「JS 파일」은 개수). 서버를 띄운 뒤 첫 실행은 압축하는 시간이 섞이므로 버린다.
- 비교할 둘은 같은 때에 잰다. 측정을 여럿 겹쳐 돌리거나 e2e와 함께 돌리면 값이 커진다.
- 재방문에서 서비스 워커가 네트워크로 보내는 요청(`data-version.json`처럼 캐시보다 네트워크를 먼저 쓰는 파일)에는 느린 네트워크가 적용되지 않는다. 그 요청을 기다리는 화면은 실제보다 빠르게 나온다.
- Chromium의 값이다. 아이폰의 시작 시간은 설정 「디버그 모드」의 「보내기」가 진단 정보의 「시작:」 줄에 담는다(ADR-077 §4).
- 구글 애널리틱스에는 방문이 기록되지 않는다.
