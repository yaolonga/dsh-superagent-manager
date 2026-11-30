#!/usr/bin/env bash
# Device-flow probe against an isolated GH config dir (does not touch the bot's login).
set -uo pipefail
R="$HOME/.dsh-super-agent-manager"
GH="$R/toolchain/gh/bin/gh"
DIR=/tmp/gh-device-probe
rm -rf "$DIR"; mkdir -p "$DIR"

echo "=== 用隔离 config dir 启动 web 授权（12 秒后中断）==="
out=$(timeout 12 env GH_CONFIG_DIR="$DIR" GH_BROWSER=echo GH_PROMPT_DISABLED=1 \
  "$GH" auth login --hostname github.com --git-protocol https --web </dev/null 2>&1)
code=$?
echo "  exit=$code"
echo "$out" | head -24 | sed 's/^/  /'

echo
echo "=== 提取一次性码与链接 ==="
echo "$out" | grep -oE '\b[0-9A-Z]{4}-[0-9A-Z]{4}\b|https://github.com/login/device' | sort -u | sed 's/^/  /'

echo
echo "=== 隔离目录里生成了什么 ==="
find "$DIR" -maxdepth 2 | head -8 | sed 's/^/  /'
