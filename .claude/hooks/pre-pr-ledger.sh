#!/usr/bin/env bash
# PreToolUse(Bash) hook — 변경 원장(docs/changes/) 게이트.
# `gh pr create` 를 가로채, PR 본문이 커밋된 원장 파일에서 파생되는지 확인한다.
# 어긋나면 permissionDecision=deny 로 명령을 막고 이유를 돌려준다. 그 외 명령은 no-op.
# 같은 검사를 CI(.github/workflows/ledger.yml)가 PR diff 에 대해 한 번 더 한다 —
# 이 훅은 Claude Code 안에서만 돌고, CI 는 어디서 만든 PR 이든 잡는다.
# 형식·규칙: docs/changes/README.md
set -u
# 세션의 셸 위치(훅 입력의 `cwd`)에 있는 저장소를 검사한다. `CLAUDE_PROJECT_DIR`는 세션을 시작한 폴더에
# 그대로 있어서, 그것을 쓰면 다른 세션이 쓰는 폴더의 브랜치와 파일을 검사하게 된다(2026-10-26).
# 셸 위치는 세션 폴더 안에서만 `cd`를 따라간다. 세션 폴더 밖의 작업 폴더(`~/projects/worktrees/`)에서는
# 명령마다 원래 폴더로 돌아가므로, 이 훅은 원래 폴더를 검사한다(docs/workflow.md 「Claude Code 훅」, 2026-11-02).
input=$(cat)
cwd=$(printf '%s' "$input" | jq -r '.cwd // empty')
PROJECT=$(git -C "${cwd:-.}" rev-parse --show-toplevel 2>/dev/null) \
  || PROJECT="${CLAUDE_PROJECT_DIR:-$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)}"

cmd=$(printf '%s' "$input" | jq -r '.tool_input.command // empty')
case "$cmd" in
  *"gh pr create"*) ;;
  *) exit 0 ;;
esac

# 다른 저장소(--repo / -R)에 여는 PR 은 이 저장소의 원장 규칙 밖이다 — data 저장소에는 원장이 없다(docs/workflow.md).
repo=$(printf '%s' "$cmd" | grep -oE -- '(--repo|-R)(=| +)"?[^ "]+' | head -1 | sed -E 's/^(--repo|-R)(=| +)"?//')
if [ -n "$repo" ] && [ "$repo" != "anglican-kr/common-bible" ]; then exit 0; fi

cd "$PROJECT" || exit 0

deny() {
  jq -cn --arg r "$1" '{hookSpecificOutput:{hookEventName:"PreToolUse",permissionDecision:"deny",permissionDecisionReason:$r}}'
  exit 0
}

branch=$(git branch --show-current)
# dev → main PR(운영 반영)은 원장을 쓰지 않으므로 이 명령이 아니라 REST 로 연다(CLAUDE.md 「데이터 수정과 릴리스」의 「앱」).
case "$branch" in ""|main|dev) deny "main 이나 dev 에서는 PR 을 만들 수 없습니다. 토픽 브랜치로 옮기세요." ;; esac

# base: 명령이 `--base`(-B)로 가리킨 브랜치(다음 버전의 작업은 release/X.Y, ADR-089). 적지 않았으면 origin/dev(ADR-051),
# 없는 클론에서는 origin/main, 그다음 main.
# `gh pr create` 뒤만 보고(앞의 `git checkout -B` 를 읽지 않게), 제목과 본문의 따옴표 안에 있는 `--base` 는 지운 뒤 찾는다.
target=$(printf '%s' "${cmd#*gh pr create}" | tr '\n' ' ' \
  | sed -E "s/(--title|--body|-t|-b)(=| +)(\"[^\"]*\"|'[^']*')/ /g" \
  | grep -oE -- "(^| )(--base|-B)(=| +)[\"']?[^ \"']+" | head -1 | sed -E "s/^ ?(--base|-B)(=| +)[\"']?//")
base=main
for b in ${target:+"origin/$target"} origin/dev origin/main; do
  git rev-parse -q --verify "$b" >/dev/null 2>&1 && { base=$b; break; }
done

# 1. --body-file 이 docs/changes/ 파일을 가리켜야 한다.
f=$(printf '%s' "$cmd" | grep -oE -- '--body-file(=| +)"?docs/changes/[^ "]+' | head -1 | sed -E 's/^--body-file(=| +)"?//')
[ -n "$f" ] || deny "PR 본문은 원장 파일에서 파생합니다. docs/changes/<YYYY-MM-DD>-<slug>.md 를 쓰고(형식: docs/changes/README.md) 커밋한 뒤 'gh pr create --body-file <그 파일>' 로 여세요."
[ -f "$f" ] || deny "원장 파일이 없습니다: $f"

# 2. 커밋돼 있고(=PR diff 에 포함) base 에는 없어야 한다.
git cat-file -e "HEAD:$f" 2>/dev/null || deny "원장 파일이 아직 커밋되지 않았습니다: $f — 커밋해야 PR diff 에 들어가고 CI 가 통과합니다."
[ -z "$(git status --porcelain -- "$f")" ] || deny "원장 파일에 커밋되지 않은 수정이 있습니다: $f"
! git cat-file -e "$base:$f" 2>/dev/null || deny "원장 파일이 이미 $base 에 있습니다: $f — 변경 하나에 새 파일 하나입니다."

# 3. 최소 구조: frontmatter title + '## 요약'.
grep -qE '^title: ' "$f" || deny "원장 frontmatter 에 title: 이 없습니다: $f"
grep -qE '^## 요약' "$f" || deny "원장에 '## 요약' 절이 없습니다: $f"

# 4. 코드가 바뀐 PR 이면 '## 갱신한 문서' 절에 항목이 하나 이상 있어야 한다.
if git diff --name-only "$base...HEAD" | grep -qE '^(js/|css/|index\.html|sw\.js)'; then
  awk '/^## 갱신한 문서/{s=1;next} /^## /{s=0} s && /^- /{found=1} END{exit !found}' "$f" \
    || deny "코드가 바뀐 PR 입니다. 원장 '## 갱신한 문서' 절에 갱신한 문서(주제 문서 docs/topics/ · ADR · known-issues · coding-pitfalls · index.md)를 적거나 '- 없음 — 이유' 를 적으세요: $f"
fi
exit 0
