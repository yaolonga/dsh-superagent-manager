#!/usr/bin/env bash
# Does `config init --new` expose a browser verification URL? Uses the raw binary so
# LARKSUITE_CLI_CONFIG_DIR is respected (the lark-bot wrapper overrides it).
set -uo pipefail
R="$HOME/.dsh-super-agent-manager"
LARK="$R/toolchain/lark/bin/lark-cli"
DIR=/tmp/lark-new-probe
GW=$(ip route | awk '/default/ {print $3; exit}')
PROXY="http://$GW:7897"
rm -rf "$DIR"; mkdir -p "$DIR"

echo "=== config init --new（隔离目录，20 秒后中断）==="
out=$(timeout 20 env LARKSUITE_CLI_CONFIG_DIR="$DIR" LARKSUITE_CLI_NO_UPDATE_NOTIFIER=1 \
  HTTPS_PROXY="$PROXY" HTTP_PROXY="$PROXY" \
  PATH="$R/toolchain/node/bin:$PATH" \
  "$LARK" config init --new --force-init </dev/null 2>&1)
echo "  exit=$?"
echo "$out" | head -20 | sed 's/^/  /'

echo
echo "=== 提取授权链接 ==="
echo "$out" | grep -oE 'https://[^ ]+' | sort -u | head -5 | sed 's/^/  /'

echo
echo "=== 隔离目录内容 ==="
find "$DIR" -maxdepth 2 | head -6 | sed 's/^/  /'
