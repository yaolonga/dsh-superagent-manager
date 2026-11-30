#!/usr/bin/env bash
# What does `im +chat-list` return for the bot identity?
R="$HOME/.dsh-super-agent-manager"
echo "=== +chat-list --help ==="
"$R/bin/lark-bot" im +chat-list --help 2>&1 | head -18 | sed 's/^/  /'

echo
echo "=== 实际调用（前 40 行）==="
"$R/bin/lark-bot" im +chat-list --json 2>&1 | head -40 | sed 's/^/  /'
