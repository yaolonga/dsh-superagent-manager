#!/usr/bin/env bash
# Determines DSH's default home when DSH_HOME is unset, by running it with a throwaway HOME.
set -uo pipefail
B="$HOME/.dsh-super-agent-manager"
PROBE=/tmp/dsh-home-probe
rm -rf "$PROBE"
mkdir -p "$PROBE"

echo "=== 不设 DSH_HOME，HOME=$PROBE，尝试列出 profile ==="
out=$(env -u DSH_HOME HOME="$PROBE" PATH="$B/node/bin:$B/cli/bin:$PATH" \
  "$B/cli/bin/dsh" --profile probe-missing --dump-config 2>&1 | head -8)
printf '%s\n' "$out" | sed 's/^/  /'

echo
echo "=== 这次运行在临时 HOME 下创建了什么 ==="
find "$PROBE" -maxdepth 3 | head -20 | sed 's/^/  /'

echo
echo "=== 现有真实 HOME 下是否已有 DSH 默认目录 ==="
ls -d "$HOME"/.dsh "$HOME"/.config/dsh "$HOME"/.local/share/dsh 2>/dev/null | sed 's/^/  /' || echo "  （都没有）"
