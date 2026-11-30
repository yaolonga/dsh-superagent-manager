#!/usr/bin/env bash
# Probes the market index URLs that dshmarket itself knows about, and reports their shape.
set -uo pipefail
BASE="$HOME/.dsh-super-agent-manager"
GW=$(ip route | awk '/default/ {print $3; exit}')
PROXY="http://$GW:7897"

for url in \
  "https://cdn.jsdelivr.net/npm/dsh-plugin-catalog/index.json" \
  "https://awesome-dsh-plugin.com/plugins.json" \
  "https://awesome-dsh-plugin.com/updates.json"; do
  printf '%s\n' "$url"
  body=$(curl -fsSL --max-time 20 "$url" 2>/dev/null) || body=$(curl -fsSL --max-time 25 -x "$PROXY" "$url" 2>/dev/null) || { echo "  unreachable"; continue; }
  printf '  bytes: %s\n' "${#body}"
  printf '%s' "$body" | python3 -c "
import json,sys
try:
    doc=json.load(sys.stdin)
except Exception as e:
    print('  not json:', e); raise SystemExit
print('  top keys:', list(doc)[:8])
print('  format:', doc.get('format'))
plugins=doc.get('plugins')
print('  plugins:', len(plugins) if isinstance(plugins,list) else 'n/a')
if isinstance(plugins,list) and plugins:
    first=plugins[0]
    print('  sample keys:', list(first)[:8])
    versions=first.get('versions')
    print('  sample:', first.get('name'), 'versions=', (versions[0] if isinstance(versions,list) and versions else None))
" 2>&1 | sed 's/^/  /'
done
