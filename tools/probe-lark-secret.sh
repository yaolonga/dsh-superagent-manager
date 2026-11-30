#!/usr/bin/env bash
# Is the bot's secret still recoverable? Inspect the lark-cli config dir and its backups.
set -uo pipefail
D="$HOME/.lark-cli-dsh-superagent"

echo "=== 配置目录内容 ==="
ls -la "$D" | sed 's/^/  /'

echo
echo "=== 可能的密钥存储文件 ==="
find "$D" -maxdepth 2 -type f \( -name '*secret*' -o -name '*cred*' -o -name '*token*' -o -name '*.db' -o -name '*.json' \) 2>/dev/null | sed 's/^/  /'

echo
echo "=== config.json（隐去密钥值）==="
python3 - "$D/config.json" <<'PY'
import json, sys
data = json.load(open(sys.argv[1], encoding="utf-8"))
for app in data.get("apps", []):
    secret = app.get("appSecret")
    if isinstance(secret, dict):
        print(f"  appId={app.get('appId')} appSecret={{source: {secret.get('source')!r}, id: {secret.get('id')!r}}}")
    else:
        print(f"  appId={app.get('appId')} appSecret 类型={type(secret).__name__}")
PY

echo
echo "=== 备份中是否有其它 app/secret 引用 ==="
for bak in "$D"/config.json.bak*; do
  [ -f "$bak" ] || continue
  echo "  $bak"
  python3 - "$bak" <<'PY'
import json, sys
data = json.load(open(sys.argv[1], encoding="utf-8"))
for app in data.get("apps", []):
    secret = app.get("appSecret")
    ident = secret.get("id") if isinstance(secret, dict) else type(secret).__name__
    print(f"    appId={app.get('appId')} secretRef={ident}")
PY
done

echo
echo "=== tenant access token 命令 ==="
"$HOME/.dsh-super-agent-manager/bin/lark-bot" config tenant-access-token --help 2>&1 | head -12 | sed 's/^/  /'
