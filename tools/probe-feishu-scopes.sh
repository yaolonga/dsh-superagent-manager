#!/usr/bin/env bash
# Which scopes does the bot have, and which call does 补收 (backfill) make?
set -uo pipefail
R="$HOME/.dsh-super-agent-manager"
B="$R/bundles/dsh-superagent/src/sources"

echo "=== 机器人已开通的 scope ==="
"$R/bin/lark-bot" auth scopes 2>&1 | head -40 | sed 's/^/  /'

echo
echo "=== 补收用的 lark 命令（backfillChat）==="
grep -n 'backfillChat' -A 18 "$B/feishu-loops.ts" | head -40 | sed 's/^/  /'
