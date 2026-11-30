#!/usr/bin/env bash
# Reference: an archived profile from before the layout migration (known working).
R="$HOME/.dsh-super-agent-manager"
A="$R/_archive/removed-profiles/superagent-2026-11-28T08-15-31-726Z"
D="$R/_archive/removed-profiles/demo-2026-11-28T09-44-42-535Z"

for base in "$A" "$D"; do
  echo "=== $base ==="
  find "$base" -maxdepth 3 -type d 2>/dev/null | sed "s#$base#  #" | head -12
  echo "  --- workspace.json ---"
  find "$base" -name workspace.json 2>/dev/null | head -1 | while read -r f; do
    sed 's/^/    /' "$f" | head -24
  done
  echo
done
