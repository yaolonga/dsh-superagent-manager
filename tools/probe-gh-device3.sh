#!/usr/bin/env bash
# Device-flow probe with the Windows gateway proxy (WSL direct HTTPS is unreliable).
set -uo pipefail
R="$HOME/.dsh-super-agent-manager"
GH="$R/toolchain/gh/bin/gh"
DIR=/tmp/gh-device-probe
GW=$(ip route | awk '/default/ {print $3; exit}')
PROXY="http://$GW:7897"
rm -rf "$DIR"; mkdir -p "$DIR"

echo "  代理: $PROXY"

echo
echo "=== 带代理启动 web 授权（15 秒后中断）==="
out=$(timeout 15 env GH_CONFIG_DIR="$DIR" GH_BROWSER=echo GH_PROMPT_DISABLED=1 \
  HTTPS_PROXY="$PROXY" HTTP_PROXY="$PROXY" ALL_PROXY="$PROXY" NO_PROXY=127.0.0.1,localhost \
  "$GH" auth login --hostname github.com --git-protocol https --web </dev/null 2>&1)
echo "  exit=$?"
echo "$out" | head -24 | sed 's/^/  /'

echo
echo "=== 提取一次性码与链接 ==="
echo "$out" | grep -oE '\b[0-9A-Z]{4}-[0-9A-Z]{4}\b|https://github.com/login/device' | sort -u | sed 's/^/  /'
