#!/usr/bin/env bash
# Auth matrix for the running manager: no cookie, wrong cookie, right cookie.
set -uo pipefail
BASE="$HOME/.dsh-super-agent-manager"
TOKEN=$(cat "$BASE/state/token")
PORT=${PORT:-3090}
B="http://127.0.0.1:$PORT"

code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }

echo "page  no-token      -> $(code "$B/")"
echo "page  token-in-url  -> $(code "$B/?token=$TOKEN")"
echo "page  cookie        -> $(code -H "cookie: pm-token=$TOKEN" "$B/")"
echo "api   no-cookie     -> $(code "$B/api/platform")"
echo "api   wrong-cookie  -> $(code -H 'cookie: pm-token=nope' "$B/api/platform")"
echo "api   cookie        -> $(code -H "cookie: pm-token=$TOKEN" "$B/api/platform")"
echo "asset no-cookie     -> $(code "$B/app.js")"
