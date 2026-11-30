#!/usr/bin/env bash
# Prints the runtime root as a tree (node_modules collapsed, sizes for leaves).
set -uo pipefail
R="${1:-$HOME/.dsh-super-agent-manager}"

human() {
  local bytes=$1
  if [ "$bytes" -ge 1048576 ]; then printf '%.1fM' "$(echo "$bytes/1048576" | bc -l)"
  elif [ "$bytes" -ge 1024 ]; then printf '%dK' "$((bytes / 1024))"
  else printf '%dB' "$bytes"; fi
}

walk() {
  local dir="$1" prefix="$2" depth="$3"
  [ "$depth" -gt 3 ] && return
  local entries=()
  while IFS= read -r entry; do entries+=("$entry"); done < <(ls -A "$dir" 2>/dev/null | sort)

  local total=${#entries[@]} index=0
  for entry in "${entries[@]}"; do
    index=$((index + 1))
    local path="$dir/$entry" branch="├──" last="│  "
    [ "$index" -eq "$total" ] && { branch="└──"; last="   "; }

    if [ -L "$path" ]; then
      printf '%s%s %s -> %s\n' "$prefix" "$branch" "$entry" "$(readlink "$path")"
    elif [ -d "$path" ]; then
      local count
      count=$(find "$path" -maxdepth 1 -mindepth 1 2>/dev/null | wc -l)
      case "$entry" in
        node_modules|.git)
          printf '%s%s %s/  (%s 项，省略)\n' "$prefix" "$branch" "$entry" "$count" ;;
        *)
          printf '%s%s %s/\n' "$prefix" "$branch" "$entry"
          walk "$path" "$prefix$last" $((depth + 1)) ;;
      esac
    else
      printf '%s%s %-28s %s\n' "$prefix" "$branch" "$entry" "$(human "$(stat -c%s "$path")")"
    fi
  done
}

printf '%s/\n' "$R"
walk "$R" "" 1

echo
echo "=== 体积 ==="
du -sh "$R"/*/ 2>/dev/null | sort -rh | head -8 | sed 's/^/  /'
echo "  总计: $(du -sh "$R" 2>/dev/null | cut -f1)"
