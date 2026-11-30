#!/usr/bin/env bash
# Reproduces opening the main session through the panel's own HTTP API.
R="$HOME/.dsh-super-agent-manager"
P=jubenrensheng
PORT=3082
TOKEN=$(grep -oE "http://127\.0\.0\.1:$PORT/\?token=[A-Za-z0-9_-]+" "$(ls -t "$R"/bundles/dsh-superagent/.artifacts/dsh-superagent-"$P"-*.log | head -1)" | tail -1 | sed 's#.*token=##')
echo "panel token: ${TOKEN:0:8}…"

C="curl -s --max-time 20"
AUTH="cookie: dsh-auth-token=$TOKEN"

echo
echo "=== 首页是否可用 ==="
$C -o /dev/null -w '  GET / -> %{http_code}\n' "http://127.0.0.1:$PORT/?token=$TOKEN"

echo
echo "=== 尝试常见会话接口 ==="
for path in /api/sessions /api/session/list /api/workspaces /api/state; do
  code=$($C -o /tmp/sess.out -w '%{http_code}' -H "$AUTH" "http://127.0.0.1:$PORT$path")
  echo "  GET $path -> $code  $(head -c 160 /tmp/sess.out | tr -d '\n')"
done

echo
echo "=== 通过管理 API 触发一次会话列表（原型侧）==="
$C -H "x-orchestrator-request: 1" -H "origin: http://127.0.0.1:$PORT" -H "$AUTH" \
   "http://127.0.0.1:$PORT/orchestrator/api/state" | head -c 400
echo
