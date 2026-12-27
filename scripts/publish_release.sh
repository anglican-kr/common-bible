#!/usr/bin/env bash
# 배포가 끝난 커밋에 annotated 태그와 GitHub Release를 만든다. 배포 워크플로의 잡이 그 실행의 토큰으로 부른다.
#   bash scripts/publish_release.sh <태그> <커밋 40자> <pre|final> <노트 파일> [제목]
# GH_TOKEN과 GITHUB_REPOSITORY를 쓴다. gh api(REST)만 쓰고 git은 쓰지 않는다(잡은 저장소를 체크아웃하지 않는다).
# MAKE_LATEST=false를 주면 final도 GitHub의 「Latest」로 만들지 않는다. bible.anglican.kr에 남은 2.4.x의 정식 Release를
# 손으로 만들 때 쓴다. 그러지 않으면 2.4.x의 Release가 3.x의 Release를 「Latest」에서 밀어낸다(ADR-114 §5). 값은 true나
# false이고, 주지 않으면 true다. pre는 늘 「Latest」가 아니라 true를 받지 않는다.
#
# - 태그 메시지: 첫 줄은 pre가 「<태그> pre-release」, final이 「<태그> — <제목>」(제목이 없으면 「<태그>」),
#   빈 줄 뒤에 노트의 첫 문단(첫 빈 줄 앞까지). 태그를 만든 사람은 API의 기본값이다.
# - Release: 이름은 태그와 같고 본문은 노트 파일 전체다. final은 make_latest=true(MAKE_LATEST=false면 false). pre는 노트의 비교 링크
#   (`compare/<앞 태그>...X.Y.Z`)의 끝을 이 빌드의 태그(X.Y.Z.N)로 바꾼다. 정식 태그 X.Y.Z는 운영 배포가 끝나야
#   생겨, 그 전에는 pre-release의 링크가 열리지 않았다(PR #952 리뷰). 태그 메시지는 그대로다.
# - 태그가 이미 있으면 가리키는 커밋을 풀어 비교한다. 같은 커밋이면 Release만 만들고(있으면 아무것도 하지 않는다),
#   다른 커밋이면 pre는 아무것도 하지 않고 0으로 끝난다(빌드 도구만 바꾼 배포는 빌드 식별자가 앞 배포와 같다,
#   머지로 시작하는 배포의 설계 §4). final은 1로 멈춘다.
#
# 노트 파일은 다른 잡이 만든 것이라 실행하지 않는다. 내용은 jq가 JSON 문자열로 넣어 --input으로 보낸다.
# 종료 코드: 0 만들었거나 할 일이 없음, 1 final 태그가 다른 커밋에 있음 또는 API 실패, 2 잘못된 인자.
set -euo pipefail

usage() { echo "사용법: bash scripts/publish_release.sh <태그> <커밋 40자> <pre|final> <노트 파일> [제목]" >&2; }
die2() { echo "publish_release: $1" >&2; usage; exit 2; }

[ $# -ge 4 ] && [ $# -le 5 ] || die2 "인자는 4개나 5개입니다"
tag=$1 commit=$2 kind=$3 notes=$4 title=${5:-}

case $kind in
  pre)   [[ $tag =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+$ ]] || die2 "pre의 태그는 X.Y.Z.N이어야 합니다: $tag" ;;
  final) [[ $tag =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || die2 "final의 태그는 X.Y.Z여야 합니다: $tag" ;;
  *)     die2 "종류는 pre나 final이어야 합니다: $kind" ;;
esac
[[ $commit =~ ^[0-9a-f]{40}$ ]] || die2 "커밋은 소문자 16진수 40자여야 합니다: $commit"
[ -f "$notes" ] && [ -r "$notes" ] || die2 "노트 파일을 읽을 수 없습니다: $notes"
[[ $title != *$'\n'* && $title != *$'\r'* ]] || die2 "제목은 한 줄이어야 합니다"
[[ ${GITHUB_REPOSITORY:-} =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || die2 "GITHUB_REPOSITORY가 owner/repo가 아닙니다"
[ -n "${GH_TOKEN:-}" ] || die2 "GH_TOKEN이 없습니다"
make_latest=${MAKE_LATEST:-}
case $make_latest in
  "" | true | false) ;;
  *) die2 "MAKE_LATEST는 true나 false여야 합니다: $make_latest" ;;
esac
[ "$kind" = final ] || [ "$make_latest" != true ] || die2 "pre는 「Latest」로 만들 수 없습니다(MAKE_LATEST=true)"
repo="repos/$GITHUB_REPOSITORY"

errfile=$(mktemp)
trap 'rm -f "$errfile"' EXIT

# Reads an endpoint. Prints the body and returns 0 when found, returns 4 on 404; any other failure (5xx, auth,
# network) stops the script, so an outage is never read as "absent".
api_get() {
  local out
  if out=$(gh api --method GET "$1" 2>"$errfile"); then
    printf '%s' "$out"
    return 0
  fi
  if grep -q '(HTTP 404)' "$errfile"; then
    return 4
  fi
  echo "publish_release: $1 을 읽지 못했습니다" >&2
  cat "$errfile" >&2
  exit 1
}

# Sends a JSON body from stdin; stops the script on failure.
api_post() {
  gh api --method POST "$1" --input - || { echo "publish_release: $1 에 쓰지 못했습니다" >&2; exit 1; }
}

# ── 태그가 가리키는 커밋 ──
# git/ref/tags/<tag> matches the exact name only (git/refs/... would match prefixes: 2.3.1 → 2.3.12).
tagged=""
rc=0
ref=$(api_get "$repo/git/ref/tags/$tag") || rc=$?
if [ "$rc" -eq 0 ]; then
  type=$(jq -r '.object.type' <<<"$ref")
  sha=$(jq -r '.object.sha' <<<"$ref")
  # An annotated tag points at a tag object; unwrap until a commit (tags of tags are allowed, so loop).
  for _ in 1 2 3 4 5; do
    [ "$type" = tag ] || break
    obj=$(api_get "$repo/git/tags/$sha") || { echo "publish_release: 태그 객체 $sha 를 읽지 못했습니다" >&2; exit 1; }
    type=$(jq -r '.object.type' <<<"$obj")
    sha=$(jq -r '.object.sha' <<<"$obj")
  done
  [ "$type" = commit ] || { echo "publish_release: 태그 $tag 가 커밋을 가리키지 않습니다($type $sha)" >&2; exit 1; }
  tagged=$sha
elif [ "$rc" -ne 4 ]; then
  exit 1
fi

if [ -n "$tagged" ] && [ "$tagged" != "$commit" ]; then
  if [ "$kind" = pre ]; then
    echo "태그 $tag 가 이미 다른 커밋($tagged)에 있습니다. 같은 빌드 식별자라 새로 만들지 않습니다."
    exit 0
  fi
  echo "publish_release: 정식 태그 $tag 가 다른 커밋($tagged)에 있습니다. 배포한 커밋은 $commit 입니다." >&2
  exit 1
fi

# ── 태그 ──
if [ -z "$tagged" ]; then
  if [ "$kind" = pre ]; then
    head="$tag pre-release"
  elif [ -n "$title" ]; then
    head="$tag — $title"
  else
    head="$tag"
  fi
  para=$(awk '{ sub(/\r$/, "") } /^[[:space:]]*$/ { if (started) exit; next } { started = 1; print }' "$notes")
  if [ -n "$para" ]; then
    message="$head"$'\n\n'"$para"$'\n'
  else
    message="$head"$'\n'
  fi
  tag_obj=$(jq -n --arg tag "$tag" --arg message "$message" --arg object "$commit" \
      '{tag: $tag, message: $message, object: $object, type: "commit"}' \
    | api_post "$repo/git/tags" | jq -r '.sha')
  [[ $tag_obj =~ ^[0-9a-f]{40}$ ]] || { echo "publish_release: 태그 객체를 만들지 못했습니다" >&2; exit 1; }
  jq -n --arg ref "refs/tags/$tag" --arg sha "$tag_obj" '{ref: $ref, sha: $sha}' \
    | api_post "$repo/git/refs" >/dev/null
  echo "태그 $tag 를 $commit 에 만들었습니다."
fi

# ── Release ──
rc=0
api_get "$repo/releases/tags/$tag" >/dev/null || rc=$?
if [ "$rc" -eq 0 ]; then
  echo "Release $tag 가 이미 있습니다."
  exit 0
fi
if [ "$kind" = pre ]; then prerelease=true latest=false; else prerelease=false latest=${make_latest:-true}; fi
# The version's own compare target (X.Y.Z, not X.Y.Z.N or X.Y.Z0) becomes this build's tag on a pre-release.
jq -n --arg tag "$tag" --rawfile body "$notes" --argjson prerelease "$prerelease" --arg latest "$latest" \
    '($tag | sub("\\.[0-9]+$"; "") | gsub("\\."; "\\.")) as $ver
     | (if $prerelease then $body | gsub("(?<head>/compare/[^\\s)]+?\\.\\.\\.)" + $ver + "(?!\\.?[0-9])"; "\(.head)\($tag)") else $body end) as $text
     | {tag_name: $tag, name: $tag, body: $text, prerelease: $prerelease, make_latest: $latest}' \
  | api_post "$repo/releases" >/dev/null
echo "Release $tag 를 만들었습니다."
