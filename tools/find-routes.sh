#!/usr/bin/env bash
# Finds the DSH web client's HTTP routes (to learn how a session is opened).
D="$HOME/.dsh-super-agent-manager/toolchain/dsh"
echo "=== 服务端 handler 附近的路由字符串 ==="
grep -rn 'workspaceRegistry.create' "$D/lib/node_modules/@deepseek-ai/dsh/lib/"*.js 2>/dev/null | head -3

echo
echo "=== 所有形如 /api/... 的字面路由（服务端）==="
grep -rhoE '"/api/[a-zA-Z0-9/_.:{}-]+"' "$D/lib/node_modules/@deepseek-ai/dsh/lib/"*.js 2>/dev/null | sort -u | head -40

echo
echo "=== web 客户端资源里的接口调用 ==="
find "$D" -path '*dsh-web-app*' -name '*.js' 2>/dev/null | head -5 | while read -r f; do
  echo "  -- $(basename "$f")"
  grep -ohE '"/api/[a-zA-Z0-9/_.:${}-]+"' "$f" 2>/dev/null | sort -u | head -12 | sed 's/^/    /'
done
