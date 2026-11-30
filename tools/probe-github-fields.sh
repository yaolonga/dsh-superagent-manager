#!/usr/bin/env bash
# What can the GitHub source filter on? Decides whether one repo can be shared.
B="$HOME/.dsh-super-agent-manager/bundles/dsh-superagent/src/sources"
echo "=== github.ts 的字段定义 ==="
grep -n "key: '" "$B/github.ts" | head -20 | sed 's/^/  /'

echo
echo "=== 过滤器/标签相关 ==="
grep -nE 'label|assignee|filter|query' "$B/github.ts" | head -15 | sed 's/^/  /'
