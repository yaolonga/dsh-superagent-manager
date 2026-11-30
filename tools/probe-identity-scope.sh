#!/usr/bin/env bash
# What identity does each profile actually use, and where can two profiles collide?
R="$HOME/.dsh-super-agent-manager"

echo "=== 1. gh-agent 包装器（GitHub 机器人身份）==="
sed 's/^/  /' "$R/bin/gh-agent"

echo
echo "=== 2. lark-bot 包装器（飞书机器人身份）==="
sed 's/^/  /' "$R/bin/lark-bot"

echo
echo "=== 3. 身份相关目录（是否按 profile 分）==="
ls -d "$R/state/gh-agent-config"* "$HOME"/.lark-cli-dsh-superagent* 2>/dev/null | sed 's/^/  /'

echo
echo "=== 4. 每个 profile 的仓库与 clone ==="
for dir in "$R"/data/projects/*/; do
  [ -d "$dir" ] || continue
  name=$(basename "$dir")
  python3 - "$dir/project.json" "$name" <<'PY'
import json, os, sys
path, name = sys.argv[1], sys.argv[2]
if not os.path.exists(path):
    print(f"  {name:<14} (没有 project.json)")
    raise SystemExit
data = json.load(open(path, encoding="utf-8"))
feishu = data.get("feishu") or {}
chat = feishu.get("chatId") or "-"
print(f"  {name:<14} repo={data.get('repo')} clone={data.get('clone')} feishu_chat={chat}")
PY
done

echo
echo "=== 5. 状态库里每个 profile 的 github/feishu 配置（真实生效值）==="
for dir in "$R"/data/projects/*/; do
  name=$(basename "$dir")
  f="$dir/machine.patch.yml"
  [ -f "$f" ] || continue
  echo "  --- $name ---"
  grep -E 'port:|repository|chatId|cli:' "$f" | sed 's/^/    /' || echo "    (无来源配置)"
done
