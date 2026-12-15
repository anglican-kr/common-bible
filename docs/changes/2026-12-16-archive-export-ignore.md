---
pr: 965
date: 2026-12-16
branch: chore/archive-export-ignore
title: "chore: 소스 코드 압축 파일에서 .claude 빼기"
---

## 요약

GitHub Release의 소스 코드 압축 파일(zip, tar.gz)에서 `.claude` 디렉터리를 뺀다. 루트에 `.gitattributes`를 두고 `export-ignore`를 준다. GitHub는 이 압축 파일을 `git archive`로 만들어 이 속성을 따른다. `.github`와 `CLAUDE.md`는 남긴다.

## 확정 · 근거

- **요청**(사용자, 2026-12-16): 2.3.21의 소스 코드를 내려받으니 `.github`와 `.claude`가 들어 있다. 이 디렉터리들을 뺀다. 이어서 루트의 `CLAUDE.md`도 빼라고 했다.
- **`.claude`만 뺀다**(사용자 결정 2026-12-16). 셋을 뺄 때 잃는 것을 보인 뒤 정했다. MIT 라이선스는 셋 가운데 어느 것도 요구하지 않는다. 압축 파일은 배포물이 아니라 그 버전의 스냅샷이다(배포는 CI가 저장소를 checkout해서 하고, 압축 파일의 `data/` 서브모듈은 원래 비어 있다).
  - `.github`: 빌드와 배포 절차(`deploy-*.yml`)와 그 버전을 빌드한 서버 저장소 커밋(`.github/server-commit`)의 기록이다. 빼면 압축 파일에서 `tests/unit/workflows.test.js`가 불러오다 실패해, 유닛이 2,987건에서 2,778건으로 줄고 실패가 2건에서 3건이 된다(dev `c544421`의 압축 파일과 비교).
  - `CLAUDE.md`: 커밋 규칙, 브랜치 보호, 데이터와 릴리스 순서를 담은 저장소 규칙 문서다. `README.md`와 문서 154개 파일의 281군데가 이 파일을 가리킨다.
  - `.claude`: Claude Code 훅, 설정, 스킬이다. 빌드, 실행, 시험 어디에서도 쓰지 않는다.
- **이미 만든 Release는 그대로다.** 압축 파일은 태그의 커밋에 있는 `.gitattributes`를 따르므로, 이 파일이 들어간 뒤 만든 태그부터 빠진다.
- **배포와 CI는 바뀌지 않는다.** `export-ignore`는 `git archive`에만 작동한다. 배포 워크플로, `scripts/`, `tools/`는 `git archive`를 쓰지 않는다(grep으로 확인). `actions/checkout`은 저장소를 그대로 받는다. 이 PR은 배포 목록의 파일을 바꾸지 않아 dev 배포도 없다.
- **`.gitattributes` 자신은 그대로 둔다.** 요청 범위가 아니다.

## 검증

- `git archive`로 만든 압축 파일의 목록(`tar -t`)을 이 커밋과 dev(`c544421`)에서 비교했다. `.claude` 아래 항목 14개가 빠지고, 전체 항목은 1,029개에서 1,017개가 된다(`.gitattributes`와 이 원장이 들어온다). `.github`(14개)와 `CLAUDE.md`는 남는다.
- 두 압축 파일을 풀어 `node --test tests/unit/*.test.js`를 돌렸다. 둘 다 2,987건 가운데 2,699건 통과, 2건 실패로 같다. 실패와 실행되지 않은 건은 압축 파일에 `.git`이 없고 `data/`가 비어 있어서다.
- e2e는 돌리지 않았다. 앱 코드와 배포 목록을 바꾸지 않는다.

## 갱신한 문서

- `docs/workflow.md` 「릴리스」: 압축 파일에서 빼는 디렉터리와 남기는 것.

## 리뷰 반영

### 1회차(code-review medium)

- `docs/workflow.md`의 경계를 버전(「2.3.21까지」)이 아니라 `.gitattributes`가 들어간 커밋으로 적었다. 이 PR보다 릴리스 PR이 먼저 머지되면 그 pre-release에는 두 디렉터리가 남기 때문이다. 이유 설명은 원장에 두고, 정리 층에는 규칙과 함정(배포나 CI에 `git archive`를 쓰면 `.github/server-commit`도 빠진다)만 남겼다. 범위를 `.claude`로 줄이며(아래) 이 함정 문장은 뺐다.

### 범위 변경(사용자 결정 2026-12-16)

- `.github`와 `.claude`를 빼던 것을 `.claude`만 빼도록 줄였다. 이유는 위 「확정 · 근거」.
