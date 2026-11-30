#!/usr/bin/env bash
# Why does the panel's main session fail to open?
R="$HOME/.dsh-super-agent-manager"
P=jubenrensheng
PORT=3082

echo "=== master session id（原型状态库里的 kv）==="
"$R/bin/read-master-id.cjs" 2>&1 | sed 's/^/  /' || echo "  read-master-id 失败"

echo
echo "=== 会话目录（session-persistence-jsonl root）==="
ls -A "$R/data/projects/$P/sessions" 2>/dev/null | head | sed 's/^/  /' || echo "  （不存在）"

echo
echo "=== 工作区注册表 ==="
cat "$R/data/projects/$P/storages/workspace.json" 2>/dev/null | head -30 | sed 's/^/  /'

echo
echo "=== 每个会话日志头部的 cwd ==="
python3 - "$R/data/projects/$P/sessions" <<'PY'
import json, os, sys, zlib

root = sys.argv[1]
if not os.path.isdir(root):
    print("  (no sessions dir)")
    raise SystemExit
for project in sorted(os.listdir(root)):
    pdir = os.path.join(root, project)
    if not os.path.isdir(pdir):
        continue
    for session in sorted(os.listdir(pdir))[:3]:
        sdir = os.path.join(pdir, session)
        files = [f for f in os.listdir(sdir) if f.startswith("session.v4.jsonl")]
        if not files:
            continue
        raw = open(os.path.join(sdir, files[0]), "rb").read()
        end = raw.find(b"\x28\xb5\x2f\xfd", 4)
        try:
            text = zlib.decompress(raw[:end if end > 0 else len(raw)], 15 + 32).decode()
            header = json.loads(text.split("\n")[0])
            cwd = header.get("cwd")
            print(f"  {session[:12]}  cwd={cwd}  exists={os.path.isdir(cwd) if cwd else None}")
        except Exception as error:
            print(f"  {session[:12]}  读取失败: {error}")
PY

echo
echo "=== 服务日志尾部（找报错）==="
LOG=$(ls -t "$R"/bundles/dsh-superagent/.artifacts/dsh-superagent-"$P"-*.log 2>/dev/null | head -1)
echo "  $LOG"
grep -iE 'error|fail|workspace|session|cwd' "$LOG" 2>/dev/null | tail -20 | sed 's/^/  /'
