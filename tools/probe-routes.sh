#!/usr/bin/env bash
# Enumerate the management API routes the panel exposes.
B="$HOME/.dsh-super-agent-manager/bundles/dsh-superagent/src/app"
echo "=== api.ts 里的路由名 ==="
grep -oE "^\s+'[a-z][a-zA-Z0-9/:_-]*':" "$B/api.ts" | tr -d " ':" | sort -u | head -40

echo
echo "=== http.ts 里 refreshLabels / chats 的用法 ==="
grep -n 'refreshLabels\|chats' "$B/http.ts" | head -10

echo
echo "=== 设置视图里的来源相关路由 ==="
grep -n "source" "$B/api.ts" | head -20
