#!/usr/bin/env bash
# What the Feishu source actually needs, and how the bot identity is configured.
R="$HOME/.dsh-super-agent-manager"
B="$R/bundles/dsh-superagent"

echo "=== 1. bin/lark-bot 包装器 ==="
cat "$R/bin/lark-bot" | sed 's/^/  /'

echo
echo "=== 2. lark-cli 现状 ==="
LS="$R/toolchain/lark/bin/lark-cli"
if [ -x "$LS" ]; then
  "$LS" --version 2>&1 | head -2 | sed 's/^/  /'
  echo "  --- 配置目录 ---"
  ls -la "$HOME/.lark-cli-dsh-superagent" 2>/dev/null | sed 's/^/  /' || echo "  (无配置)"
  echo "  --- 配置内容（隐去密钥）---"
  python3 - "$HOME/.lark-cli-dsh-superagent/config.json" <<'PY'
import json, sys, os
path = sys.argv[1]
if not os.path.exists(path):
    print("  (不存在)")
else:
    data = json.load(open(path, encoding="utf-8"))
    def mask(obj):
        if isinstance(obj, dict):
            return {k: ("***" if any(s in k.lower() for s in ("secret", "token", "key", "password")) else mask(v)) for k, v in obj.items()}
        if isinstance(obj, list):
            return [mask(x) for x in obj]
        return obj
    print("  " + json.dumps(mask(data), ensure_ascii=False, indent=2).replace("\n", "\n  ")[:1500])
PY
else
  echo "  (lark-cli 未安装)"
fi

echo
echo "=== 3. 飞书来源插件的配置 schema ==="
grep -rn "otherChats\|chatId\|directMessages\|listen" "$B/src" 2>/dev/null | head -12 | sed 's/^/  /'

echo
echo "=== 4. 源码里 feishu source 的 config 定义 ==="
find "$B/src" -name '*.ts' | xargs grep -ln "feishu" 2>/dev/null | head -5 | sed 's/^/  /'
