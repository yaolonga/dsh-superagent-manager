#!/usr/bin/env bash
# Current credential state, straight from the CLI the service also uses.
set -uo pipefail
R="$HOME/.dsh-super-agent-manager"
echo "=== config show ==="
"$R/bin/lark-bot" config show 2>&1 | head -12 | sed 's/^/  /'

echo
echo "=== 列群（身份是否可用）==="
"$R/bin/lark-bot" im +chat-list --json 2>&1 | head -8 | sed 's/^/  /'

echo
echo "=== 最近的 lark-cli auth 日志 ==="
LOG=$(ls -t "$HOME/.lark-cli-dsh-superagent/logs/"*.log 2>/dev/null | head -1)
echo "  $LOG"
[ -n "${LOG:-}" ] && tail -12 "$LOG" | sed 's/^/    /'
