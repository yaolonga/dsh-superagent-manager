#!/usr/bin/env bash
# How does gh behave for the web/device flow when stdin is not a TTY?
R="$HOME/.dsh-super-agent-manager"
GH="$R/bin/gh-agent"

echo "=== gh 版本 ==="
"$GH" --version | head -2 | sed 's/^/  /'

echo
echo "=== 尝试 GH_BROWSER=echo + stdin 关闭（6 秒后中断）==="
out=$(timeout 6 env GH_BROWSER=echo "$GH" auth login --hostname github.com --git-protocol https --web </dev/null 2>&1)
echo "$out" | head -20 | sed 's/^/  /'

echo
echo "=== 是否出现一次性码 / 设备链接 ==="
echo "$out" | grep -oE '[0-9A-F]{4}-[0-9A-F]{4}|https://github.com/login/device' | sort -u | sed 's/^/  /'

echo
echo "=== 当前登录状态 ==="
"$GH" auth status 2>&1 | head -6 | sed 's/^/  /'
