#!/usr/bin/env bash
# How far did the failed creation get?
R="$HOME/.dsh-super-agent-manager"
P=jubenrensheng

echo "=== profile 目录 ==="
ls -A "$R/dsh-home/profiles/$P" 2>/dev/null | sed 's/^/  /'

echo
echo "=== project 目录 ==="
ls -A "$R/data/projects/$P" 2>/dev/null | sed 's/^/  /'

echo
echo "=== machine.patch.yml ==="
cat "$R/data/projects/$P/machine.patch.yml" 2>/dev/null | sed 's/^/  /'

echo
echo "=== project.json ==="
cat "$R/data/projects/$P/project.json" 2>/dev/null | sed 's/^/  /' || echo "  （不存在）"

echo
echo "=== 状态库里注册的工作区路径（关键：是否指向不存在的目录）==="
find "$R/data/projects/$P" -name 'workspace.json' 2>/dev/null | sed 's/^/  文件: /'
for f in $(find "$R/data/projects/$P" -name 'workspace.json' 2>/dev/null); do
  python3 - "$f" <<'PY'
import json, sys, os
data = json.load(open(sys.argv[1], encoding="utf-8"))
for wid, ws in (data.get("tables", {}).get("workspaces") or {}).items():
    path = ws.get("path")
    print(f"  workspace {wid[:10]} path={path} exists={os.path.isdir(path) if path else None}")
PY
done

echo
echo "=== 服务状态 ==="
"$R/bin/dsh" --profile "$P" --dump-config >/dev/null 2>&1 && echo "  dsh 能组装 profile 配置" || echo "  dsh 组装 profile 配置失败"

echo
echo "=== 生成出来的 wrapper ==="
ls -la "$R/bin/" | grep -E 'jubenrensheng' | sed 's/^/  /' || echo "  （没有 wrapper）"
