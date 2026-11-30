#!/usr/bin/env bash
# Which app is actually configured, and what can the bot identity do?
set -uo pipefail
R="$HOME/.dsh-super-agent-manager"

echo "=== 当前配置的 appId ==="
"$R/bin/lark-bot" config show 2>&1 | head -20 | sed 's/^/  /'

echo
echo "=== auth scopes 的参数 ==="
"$R/bin/lark-bot" auth scopes --help 2>&1 | head -14 | sed 's/^/  /'

echo
echo "=== 用 bot 身份查 scope（若支持）==="
"$R/bin/lark-bot" auth scopes --identity bot 2>&1 | head -20 | sed 's/^/  /'

echo
echo "=== 直接试一次历史读取（复现 230027）==="
"$R/bin/lark-bot" api GET /open-apis/im/v1/messages \
  --params '{"container_id_type":"chat","container_id":"oc_ff745bebc2498948ed90181107c2eec0","page_size":2}' 2>&1 | head -14 | sed 's/^/  /'
