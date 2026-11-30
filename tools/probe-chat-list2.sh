#!/usr/bin/env bash
# Where does the panel's "choose a chat" list come from?
B="$HOME/.dsh-super-agent-manager/bundles/dsh-superagent/src"

echo "=== 客户端里提到 chats 的地方 ==="
grep -rn "chats" "$B/client" --include=*.ts --include=*.tsx 2>/dev/null | grep -viE 'locale' | head -15

echo
echo "=== 客户端里的接口前缀 ==="
grep -rhoE "'/orchestrator/[a-zA-Z0-9/:._-]+'" "$B" --include=*.ts 2>/dev/null | sort -u | head -25

echo
echo "=== 服务端注册路由的方式（看 http.ts 的头部）==="
sed -n '1,40p' "$B/app/http.ts" | sed 's/^/  /'
