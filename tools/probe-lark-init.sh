#!/usr/bin/env bash
# Proves `config init --app-secret-stdin` is the right call, using a throwaway config dir
# so the real bot credentials are untouched.
set -uo pipefail
R="$HOME/.dsh-super-agent-manager"
TMP=/tmp/lark-cli-probe
rm -rf "$TMP"; mkdir -p "$TMP"

echo "=== 用隔离目录 + 假凭证调用 config init ==="
out=$(printf '%s\n' 'dummy-secret' | LARKSUITE_CLI_CONFIG_DIR="$TMP" LARKSUITE_CLI_NO_UPDATE_NOTIFIER=1 \
  "$R/bin/lark-bot" config init --app-id cli_probe0000000000 --app-secret-stdin --brand feishu --force-init 2>&1)
echo "$out" | head -12 | sed 's/^/  /'

echo
echo "=== 隔离目录里写出的结构（看 appSecret 类型）==="
python3 - "$TMP/config.json" <<'PY'
import json, os, sys
path = sys.argv[1]
if not os.path.exists(path):
    print("  (没有生成 config.json)")
    raise SystemExit
data = json.load(open(path, encoding="utf-8"))
for app in data.get("apps", []):
    secret = app.get("appSecret")
    print(f"  appId={app.get('appId')} appSecret 类型={type(secret).__name__} "
          f"字段={list(secret) if isinstance(secret, dict) else '-'}")
print(f"  strictMode={data.get('strictMode')}")
PY
