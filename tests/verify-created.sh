#!/usr/bin/env bash
# Post-creation check: does the seeded master id survive time and a restart?
R="$HOME/.dsh-super-agent-manager"
P=demo

show() {
  python3 - "$R/data/projects/$P/storages/workspace.json" <<'PY'
import json, sys
d = json.load(open(sys.argv[1], encoding="utf-8"))
for wid in d["global"]["workspaceIds"]:
    ws = d["tables"]["workspaces"][wid]
    print("  sessionIds=", ws.get("sessionIds"), " path=", ws["path"])
PY
}

echo "=== 创建后立刻 ==="; show
echo "=== 会话目录 ==="
find "$R/data/projects/$P/sessions" -maxdepth 2 -mindepth 2 -type d 2>/dev/null | sed 's#.*/##' | sed 's/^/  /' || echo "  (还没有会话文件，面板首次打开时创建)"

echo
echo "=== 等 10 秒，看是否被 DSH 清掉 ==="
sleep 10; show

echo
echo "=== 重启服务后 ==="
"$R/bin/superagent-service-$P" restart >/dev/null 2>&1
sleep 8; show

echo
echo "=== 服务健康 ==="
"$R/bin/superagent-service-$P" status 2>&1 | grep -E '"(runtime|github|models)"' | sed 's/^/  /'
