#!/usr/bin/env bash
# 정식 Release를 만든 뒤 그 버전 이하의 pre-release를 지운다. 운영 배포 워크플로의 release 잡이 부른다(ADR-072 §3).
#   bash scripts/prune_prereleases.sh <버전 X.Y.Z>
# GH_TOKEN과 GITHUB_REPOSITORY를 쓴다. gh api(REST)만 쓰고 git은 쓰지 않는다(잡은 저장소를 체크아웃하지 않는다).
#
# - 지우는 것: 이름이 빌드 태그(`X.Y.Z.N`, ADR-070 전의 `X.Y.Z-<앱 커밋 7자>`)이고 그 버전이 <버전> 이하인 pre-release.
#   더 높은 버전의 pre-release(다음 버전을 dev에서 확인하는 중)와 이름이 다른 pre-release(`v0.1.0`)와 초안은 그대로 둔다.
# - 태그는 지우지 않는다. 버전 태그를 지우는 것은 관리자만 할 수 있고(태그 규칙 `version-tags-admin-only`), 태그가 남아야
#   dev 설정 화면의 링크(`/releases/tag/X.Y.Z.N`)가 태그의 페이지를 연다. 태그는 어느 빌드를 dev에 올렸는지의 기록이기도 하다.
# - 그 버전의 정식 Release가 없으면 아무것도 지우지 않고 1로 멈춘다. 잘못된 버전으로 실행해 pre-release만 사라지는 일을 막는다.
# - 하나를 지우지 못해도 나머지는 지우고 1로 끝난다. 남은 것은 다음 릴리스 때 함께 지운다.
#
# 종료 코드: 0 지웠거나 지울 것이 없음, 1 정식 Release가 없음 또는 API 실패, 2 잘못된 인자.
set -euo pipefail

usage() { echo "사용법: bash scripts/prune_prereleases.sh <버전 X.Y.Z>" >&2; }
die2() { echo "prune_prereleases: $1" >&2; usage; exit 2; }

[ $# -eq 1 ] || die2 "인자는 버전 하나입니다"
version=$1
[[ $version =~ ^([0-9]+)\.([0-9]+)\.([0-9]+)$ ]] || die2 "버전은 X.Y.Z여야 합니다: $version"
max=("${BASH_REMATCH[1]}" "${BASH_REMATCH[2]}" "${BASH_REMATCH[3]}")
[[ ${GITHUB_REPOSITORY:-} =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || die2 "GITHUB_REPOSITORY가 owner/repo가 아닙니다"
[ -n "${GH_TOKEN:-}" ] || die2 "GH_TOKEN이 없습니다"
repo="repos/$GITHUB_REPOSITORY"

# ── 그 버전의 정식 Release ──
release=$(gh api --method GET "$repo/releases/tags/$version") || {
  echo "prune_prereleases: 정식 Release $version 을 읽지 못했습니다. pre-release를 지우지 않습니다." >&2
  exit 1
}
if [ "$(jq -r '.prerelease' <<<"$release")" != false ] || [ "$(jq -r '.draft' <<<"$release")" != false ]; then
  echo "prune_prereleases: $version 이 공개한 정식 Release가 아닙니다. pre-release를 지우지 않습니다." >&2
  exit 1
fi

# Whether build tag $1 (X.Y.Z.N or X.Y.Z-<hash>) belongs to a version at or below $version.
at_or_below() {
  [[ $1 =~ ^([0-9]+)\.([0-9]+)\.([0-9]+)(\.[0-9]+|-[0-9a-f]{7})$ ]] || return 1
  local i a b
  for i in 0 1 2; do
    a=$((10#${BASH_REMATCH[i + 1]}))
    b=$((10#${max[i]}))
    [ "$a" -lt "$b" ] && return 0
    [ "$a" -gt "$b" ] && return 1
  done
  return 0
}

# ── pre-release 목록 ──
# --paginate prints one JSON array per page; jq reads them one after another.
list=$(gh api --method GET --paginate "$repo/releases?per_page=100") || {
  echo "prune_prereleases: Release 목록을 읽지 못했습니다" >&2
  exit 1
}
targets=$(jq -r '.[] | select(.prerelease == true and .draft != true) | "\(.id)\t\(.tag_name)"' <<<"$list")

deleted=0 failed=0
while IFS=$'\t' read -r id tag; do
  [ -n "$id" ] || continue
  [[ $id =~ ^[0-9]+$ ]] || continue
  at_or_below "$tag" || continue
  # </dev/null: the loop reads its targets from stdin, so nothing inside may consume it.
  if gh api --method DELETE "$repo/releases/$id" >/dev/null </dev/null; then
    echo "pre-release $tag 를 지웠습니다(태그는 남깁니다)."
    deleted=$((deleted + 1))
  else
    echo "::warning::pre-release $tag 를 지우지 못했습니다. 다음 릴리스 때 다시 지웁니다."
    failed=$((failed + 1))
  fi
done <<<"$targets"

echo "$version 이하의 pre-release $deleted 개를 지웠습니다."
[ "$failed" -eq 0 ] || exit 1
