#!/usr/bin/env bash
# Restores the lark config from backup and discovers the non-interactive login command.
set -uo pipefail
D="$HOME/.lark-cli-dsh-superagent"
R="$HOME/.dsh-super-agent-manager"

echo "=== 恢复 config.json ==="
if [ -f "$D/config.json.bak" ]; then
  cp -f "$D/config.json.bak" "$D/config.json"
  chmod 600 "$D/config.json"
  echo "  已从 .bak 恢复"
  python3 - "$D/config.json" <<'PY'
import json, sys
data = json.load(open(sys.argv[1], encoding="utf-8"))
app = data["apps"][0]
secret = app.get("appSecret")
kind = type(secret).__name__
print(f"  appId={app['appId']} appSecret 类型={kind} 字段={list(secret) if isinstance(secret, dict) else '-'}")
PY
else
  echo "  没有 .bak"
fi

echo
echo "=== auth status ==="
"$R/bin/lark-bot" auth status 2>&1 | head -20 | sed 's/^/  /'

echo
echo "=== 可用的 config / auth 子命令 ==="
PATH="$R/toolchain/node/bin:$PATH" "$R/toolchain/lark/bin/lark-cli" config --help 2>&1 | head -24 | sed 's/^/  /'
echo "  --- auth ---"
PATH="$R/toolchain/node/bin:$PATH" "$R/toolchain/lark/bin/lark-cli" auth --help 2>&1 | head -24 | sed 's/^/  /'
