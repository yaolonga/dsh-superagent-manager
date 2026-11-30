#!/usr/bin/env bash
# Fetches the DeepSeek (whale) glyph from simple-icons, direct first then via the gateway proxy.
set -uo pipefail
URL="https://cdn.jsdelivr.net/npm/simple-icons@13/icons/deepseek.svg"
GW=$(ip route | awk '/default/ {print $3; exit}')
OUT=/tmp/deepseek-icon.svg

if curl -fsSL --max-time 20 -o "$OUT" "$URL" 2>/dev/null; then
  echo "direct ok"
elif [ -n "${GW:-}" ] && curl -fsSL --max-time 25 -x "http://$GW:7897" -o "$OUT" "$URL" 2>/dev/null; then
  echo "proxy ok (http://$GW:7897)"
else
  echo "fetch failed"
  exit 1
fi

wc -c "$OUT"
cat "$OUT"
