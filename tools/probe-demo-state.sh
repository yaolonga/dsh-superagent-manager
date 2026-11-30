#!/usr/bin/env bash
# Is demo healthy, and where did the workspace registry go?
R="$HOME/.dsh-super-agent-manager"
echo "=== demo 目录 ==="
ls -la "$R/data/projects/demo" | sed 's/^/  /'

echo
echo "=== storages ==="
ls -la "$R/data/projects/demo/storages" 2>&1 | sed 's/^/  /'

echo
echo "=== 服务端口 ==="
ss -ltn 2>/dev/null | grep -E ':308[0-9]' | sed 's/^/  /'

echo
echo "=== 健康状态 ==="
TOKEN=$(cat "$R/state/token")
curl -s "http://127.0.0.1:3090/?token=$TOKEN" -c /tmp/ck >/dev/null
curl -s -b /tmp/ck http://127.0.0.1:3090/api/overview | head -c 600
echo
