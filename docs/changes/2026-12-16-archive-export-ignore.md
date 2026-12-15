---
pr: 965
date: 2026-12-16
branch: chore/archive-export-ignore
title: "chore: 소스 코드 압축 파일에서 .github, .claude 빼기"
---

## 요약

GitHub Release의 소스 코드 압축 파일(zip, tar.gz)에 `.github`와 `.claude` 디렉터리가 들어 있었다(2.3.21에서 확인). 루트에 `.gitattributes`를 두고 두 디렉터리에 `export-ignore`를 준다. GitHub는 이 압축 파일을 `git archive`로 만들어 이 속성을 따른다.

## 확정 · 근거

- **요청**(사용자, 2026-12-16): 2.3.21의 소스 코드를 내려받으니 `.github`와 `.claude`가 들어 있다. 이 디렉터리들을 뺀다.
- **이미 만든 Release는 그대로다.** 압축 파일은 태그의 커밋에 있는 `.gitattributes`를 따르므로 2.3.21까지는 두 디렉터리가 남는다. 이 PR이 머지된 뒤 만드는 태그부터 빠진다.
- **배포와 CI는 바뀌지 않는다.** `export-ignore`는 `git archive`에만 작동한다. 배포 워크플로, `scripts/`, `tools/`는 `git archive`를 쓰지 않는다(grep으로 확인). `actions/checkout`은 저장소를 그대로 받는다. 이 PR은 배포 목록의 파일을 바꾸지 않아 dev 배포도 없다.
- **루트의 `CLAUDE.md`와 `.gitattributes` 자신은 그대로 둔다.** 요청 범위가 두 디렉터리다.

## 검증

- `git archive HEAD | tar -t`를 이 커밋과 dev(`c544421`)에서 비교했다. `.github`, `.claude` 아래 항목 28개가 0개가 되고, 전체 항목은 1,029개에서 1,003개가 된다(28개가 빠지고 `.gitattributes`와 이 원장이 들어온다). 최상위 항목은 `.github`, `.claude`가 빠지고 `.gitattributes`가 더해진 것 말고는 같다.
- 유닛 테스트와 e2e는 돌리지 않았다. 앱 코드와 배포 목록을 바꾸지 않는다.

## 갱신한 문서

- `docs/workflow.md` 「릴리스」: 소스 코드 압축 파일에서 빼는 디렉터리.

## 리뷰 반영

### 1회차(code-review medium)

- `docs/workflow.md`의 경계를 버전(「2.3.21까지」)이 아니라 `.gitattributes`가 들어간 커밋으로 적었다. 이 PR보다 릴리스 PR이 먼저 머지되면 그 pre-release에는 두 디렉터리가 남기 때문이다. 이유 설명은 원장에 두고, 정리 층에는 규칙과 함정(배포나 CI에 `git archive`를 쓰면 `.github/server-commit`도 빠진다)만 남겼다.
