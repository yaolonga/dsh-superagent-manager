#!/usr/bin/env bash
# How does the panel offer "choose a chat the bot has joined"? Find the endpoint.
B="$HOME/.dsh-super-agent-manager/bundles/dsh-superagent/src"
echo "=== http.ts 里的路由字面量 ==="
grep -oE '"/[a-zA-Z0-9/:._-]+"' "$B/app/http.ts" | sort -u | head -30

echo
echo "=== 提到 chat 列表 / choose 的地方 ==="
grep -rn 'chats\|chatId' "$B/app/api.ts" "$B/app/http.ts" "$B/app/views"/*.ts 2>/dev/null | grep -iE 'list|choose|refresh|route|get|post' | head -15

echo
echo "=== 源码里 choose 字段的消费方 ==="
grep -rn "choose" "$B" --include=*.ts | head -12
