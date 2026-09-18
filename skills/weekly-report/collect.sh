#!/usr/bin/env bash
# Collect your own commits from every git repo under the given roots.
#
#   collect.sh --since YYYY-MM-DD --until YYYY-MM-DD --root DIR [--root DIR ...] --author PATTERN [--author PATTERN ...]
#   collect.sh --list-authors --root DIR [--root DIR ...] [--days N]
#
# Repos are fetched first (read-only for working trees). Output is grouped by
# project (the first folder under a root) and repo.
set -u
export GIT_TERMINAL_PROMPT=0

MODE=collect
SINCE="" UNTIL="" DAYS=180
ROOTS=() AUTHORS=()

while [ $# -gt 0 ]; do
  case "$1" in
    --since) SINCE="$2"; shift 2 ;;
    --until) UNTIL="$2"; shift 2 ;;
    --root) ROOTS+=("${2/#\~/$HOME}"); shift 2 ;;
    --author) AUTHORS+=("--author=$2"); shift 2 ;;
    --list-authors) MODE=list; shift ;;
    --days) DAYS="$2"; shift 2 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

if [ ${#ROOTS[@]} -eq 0 ]; then echo "need at least one --root" >&2; exit 2; fi
if [ "$MODE" = collect ] && { [ -z "$SINCE" ] || [ -z "$UNTIL" ] || [ ${#AUTHORS[@]} -eq 0 ]; }; then
  echo "collect mode needs --since, --until and at least one --author" >&2; exit 2
fi

list_repos() {
  for root in "${ROOTS[@]}"; do
    root="${root%/}"
    [ -d "$root" ] || { echo "!! ROOT NOT FOUND: $root" >&2; continue; }
    find "$root" -maxdepth 3 -type d -name .git -not -path '*/node_modules/*' 2>/dev/null | sort | while read -r gitdir; do
      repo="$(dirname "$gitdir")"
      rel="${repo#"$root"}"; rel="${rel#/}"
      if [ -z "$rel" ]; then project="$(basename "$root")"; else project="${rel%%/*}"; fi
      printf '%s\t%s\t%s\n' "$project" "$repo" "${rel:-.}"
    done
  done
}

if [ "$MODE" = list ]; then
  echo "# git config: $(git config --global user.name 2>/dev/null) <$(git config --global user.email 2>/dev/null)>"
  echo "# commit authors in the last $DAYS days (count, merges excluded):"
  list_repos | while IFS=$'\t' read -r _ repo _; do
    git -C "$repo" log --all --no-merges --since="$DAYS days ago" --format='%an <%ae>' 2>/dev/null
  done | sort | uniq -c | sort -rn
  exit 0
fi

echo "# period: $SINCE ~ $UNTIL"

list_repos | while IFS=$'\t' read -r project repo rel; do
  name="$(basename "$repo")"

  if ! err="$(git -C "$repo" fetch --all --prune --quiet 2>&1)"; then
    echo "!! FETCH FAILED: $rel — remote commits may be missing: ${err%%$'\n'*}"
  fi

  hashes="$(git -C "$repo" log --branches --remotes --no-merges "${AUTHORS[@]}" \
    --since="$SINCE 00:00:00" --until="$UNTIL 23:59:59" --format='%h' 2>/dev/null)"
  [ -z "$hashes" ] && continue

  echo
  echo "=== $project / $name ($rel)"
  for h in $hashes; do
    mark=""
    [ -z "$(git -C "$repo" branch -r --contains "$h" 2>/dev/null)" ] && mark=" [unpushed]"
    echo "--- $name $(git -C "$repo" show -s --date=format:'%Y-%m-%d(%a) %H:%M' --format='%h · %ad · %s' "$h")$mark"
    git -C "$repo" show -s --format='%b' "$h" \
      | grep -v -i -e '^co-authored-by:' -e '^signed-off-by:' -e '^claude-session:' \
      | sed '/^[[:space:]]*$/d; s/^/    /'
    git -C "$repo" show --stat --format='' "$h" | tail -n 1 | sed 's/^/    [stat]/'
  done
done
