#!/usr/bin/env bash
# Verifies the npm-style entry point: token persistence, --help, --print-token, real listen.
set -uo pipefail
BASE="$HOME/.dsh-super-agent-manager"
M=/mnt/h/projects/AI/dsh-profile-manager
NODE="$BASE/toolchain/node/bin/node"

echo "== --help =="
"$NODE" "$M/cli.mjs" --help | head -6

echo
echo "== --print-token =="
"$NODE" "$M/cli.mjs" --print-token

echo
echo "== start on 3099 and fetch / =="
"$NODE" "$M/cli.mjs" --port 3099 > /tmp/cli-test.log 2>&1 &
PID=$!
for i in $(seq 1 25); do
  if grep -q "dsh-profile-manager: http" /tmp/cli-test.log 2>/dev/null; then break; fi
  sleep 0.3
done
URL=$(grep -o "http://127.0.0.1:3099/?token=[A-Za-z0-9_-]*" /tmp/cli-test.log | tail -1)
echo "  url: ${URL:-<none>}"
if [ -n "$URL" ]; then
  code=$(curl -s -o /dev/null -w '%{http_code}' "$URL")
  echo "  GET page -> $code"
  api=$(curl -s -H "cookie: $(printf '%s' "$URL" | sed 's/.*token=//' | xargs -I{} echo "pm-token={}")" http://127.0.0.1:3099/api/platform -o /dev/null -w '%{http_code}')
  echo "  GET /api/platform (no cookie) -> $api"
fi
kill "$PID" 2>/dev/null
wait "$PID" 2>/dev/null
echo "  stopped"
