#!/usr/bin/env bash
# Does a seeded sessionIds survive a service restart?
R="$HOME/.dsh-super-agent-manager"
P=demo
W="$R/data/projects/$P/storages/workspace.json"

show() { python3 - "$W" <<'PY'
import json, sys
d = json.load(open(sys.argv[1], encoding="utf-8"))
for wid in d["global"]["workspaceIds"]:
    ws = d["tables"]["workspaces"][wid]
    print("  path=", ws["path"], " sessionIds=", ws.get("sessionIds"))
PY
}

echo "=== 重启前 ==="; show

echo
echo "=== 重启服务 ==="
"$R/bin/superagent-service-$P" restart 2>&1 | grep -E '"runtime"|errors' | head -3 | sed 's/^/  /'
sleep 8

echo
echo "=== 重启后 ==="; show
