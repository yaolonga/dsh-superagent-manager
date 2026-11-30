#!/usr/bin/env bash
# Which ports are held, and by whom.
R="$HOME/.dsh-super-agent-manager"
echo "=== 监听中的 309x ==="
ss -ltnp 2>/dev/null | grep -E ':309[0-9]' | sed 's/^/  /' || echo "  (无)"

echo
echo "=== 各 profile 的端口 ==="
for dir in "$R"/data/projects/*/; do
  name=$(basename "$dir")
  f="$dir/machine.patch.yml"
  [ -f "$f" ] || continue
  port=$(grep -m1 'port:' "$f" | awk '{print $2}')
  printf '  %-14s %s\n' "$name" "$port"
done
