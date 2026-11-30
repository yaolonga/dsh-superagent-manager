#!/usr/bin/env bash
# After the sweep: are the orphans gone, and does the bot credential work now?
set -uo pipefail
R="$HOME/.dsh-super-agent-manager"
echo "=== 残留的 config init 进程 ==="
ps -eo pid,etimes,cmd | grep '[l]ark-cli config init' | sed 's/^/  /' || echo "  （无）"

echo
echo "=== 配置 ==="
"$R/bin/lark-bot" config show 2>&1 | grep -E '"appId"|workspace' | sed 's/^/  /'

echo
echo "=== 列群 ==="
"$R/bin/lark-bot" im +chat-list --json 2>&1 | head -10 | sed 's/^/  /'
