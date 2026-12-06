#!/usr/bin/env bash
# dev에 들어온 push가 배포할 빌드를 담았는지 정한다. deploy-dev.yml의 plan 잡이 앱 저장소 안에서 실행한다.
#   bash scripts/deploy_plan.sh <before 40자> <build_commit 7자>
# before는 push 전의 dev 끝 커밋(push 이벤트의 before), build_commit은 서버 저장소의 `deploy.sh build-commit`이
# 계산한 이번 커밋의 빌드 커밋(빌드를 마지막으로 바꾼 커밋)이다. `deploy=true`나 `deploy=false` 한 줄을 찍는다.
#
# - 빌드 커밋이 before와 같거나 그 조상이면 이번 push에는 빌드를 바꾼 커밋이 없다: deploy=false.
#   문서만 바꾼 PR과 데이터 포인터를 올리는 자동 PR이 그렇다(머지로 시작하는 배포의 설계 §4).
# - 그 밖에는 deploy=true. before가 0 40개(브랜치를 새로 만든 push)이거나, 40자 16진수가 아니거나, 기록에 없어
#   정할 수 없을 때도 true다. 배포를 빠뜨리는 것보다 같은 빌드를 한 번 더 올리는 편이 낫다.
# 종료 코드: 0 한 줄을 찍음, 2 잘못된 인자.
set -euo pipefail

usage() { echo "사용법: bash scripts/deploy_plan.sh <before 40자> <build_commit 7자>" >&2; }

if [ $# -ne 2 ]; then
  echo "deploy_plan: 인자는 2개입니다" >&2; usage; exit 2
fi
before=$1 build=$2
if ! [[ $build =~ ^[0-9a-f]{7}$ ]]; then
  echo "deploy_plan: build_commit은 소문자 16진수 7자여야 합니다: $build" >&2; usage; exit 2
fi

# merge-base --is-ancestor: 0 ancestor (or the same commit), 1 not; anything else (unknown or ambiguous object)
# is "cannot decide" and so deploys.
if [[ $before =~ ^[0-9a-f]{40}$ ]] \
  && git cat-file -e "$before^{commit}" 2>/dev/null \
  && git merge-base --is-ancestor "$build" "$before" 2>/dev/null; then
  echo "deploy=false"
else
  echo "deploy=true"
fi
