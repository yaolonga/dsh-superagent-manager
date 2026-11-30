#!/usr/bin/env bash
# Uses a real cookie jar from the login redirect to query the panel's session API.
R="$HOME/.dsh-super-agent-manager"
P=jubenrensheng
PORT=3082
LOG=$(ls -t "$R"/bundles/dsh-superagent/.artifacts/dsh-superagent-"$P"-*.log | head -1)
TOKEN=$(grep -oE "http://127\.0\.0\.1:$PORT/\?token=[A-Za-z0-9_-]+" "$LOG" | tail -1 | sed 's#.*token=##')

JAR=/tmp/panel-jar.txt
rm -f "$JAR"
curl -s -c "$JAR" -o /dev/null "http://127.0.0.1:$PORT/?token=$TOKEN"
echo "=== 登录后拿到的 cookie ==="
grep -v '^#' "$JAR" | awk '{print "  " $6}' | grep -v '^  $'

echo
echo "=== 会话相关接口 ==="
for path in /api/sessions /api/workspaces /api/state /api/session/orchestrator; do
  code=$(curl -s -b "$JAR" -o /tmp/out.json -w '%{http_code}' "http://127.0.0.1:$PORT$path")
  echo "  GET $path -> $code"
  head -c 300 /tmp/out.json | sed 's/^/    /'
  echo
done

echo "=== masterId（管理 API）==="
curl -s -b "$JAR" -H 'x-orchestrator-request: 1' -H "origin: http://127.0.0.1:$PORT" \
  "http://127.0.0.1:$PORT/orchestrator/api/state" \
  | python3 -c "import json,sys; d=json.load(sys.stdin); print('  masterId =', repr(d.get('masterId'))); print('  load =', d.get('load'))"

echo
echo "=== 会话目录（真实结构）==="
find "$R/data/projects/$P/sessions" -maxdepth 2 -mindepth 2 -type d | sed 's#.*/sessions/#  #'
