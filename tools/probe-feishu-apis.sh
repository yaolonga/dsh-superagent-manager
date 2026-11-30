#!/usr/bin/env bash
# Every lark CLI command / API path the agent actually uses → the scopes it needs.
B="$HOME/.dsh-super-agent-manager/bundles/dsh-superagent/src"

echo "=== 直接调用的 open-apis 路径 ==="
grep -rhoE "'/open-apis/[a-zA-Z0-9/_:{}.$-]+'" "$B" 2>/dev/null | tr -d "'" | sort -u | sed 's/^/  /'

echo
echo "=== 用到的 +短命令 ==="
grep -rhoE "'\+[a-z-]+'" "$B" 2>/dev/null | tr -d "'" | sort -u | sed 's/^/  /'

echo
echo "=== 事件订阅 / 长连接 ==="
grep -rn 'event\|long.conn\|ws' "$B/sources/feishu-trigger.ts" "$B/sources/feishu-channel.ts" 2>/dev/null | grep -iE 'subscribe|event_key|im\.message' | head -8 | sed 's/^/  /'
