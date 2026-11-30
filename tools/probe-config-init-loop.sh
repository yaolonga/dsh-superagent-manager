#!/usr/bin/env bash
# Does the agent itself try to (re)configure the lark app when the bot check fails?
B="$HOME/.dsh-super-agent-manager/bundles/dsh-superagent/src"
echo "=== 代码里调用 config init 的地方 ==="
grep -rn "config', 'init'\|config init\|'config',\s*'init'" "$B" --include=*.ts | head -12 | sed 's/^/  /'

echo
echo "=== 飞书 setup / 自愈相关 ==="
grep -rn "config init" "$B/setup.ts" "$B/sources/host.ts" 2>/dev/null | head -10 | sed 's/^/  /'

echo
echo "=== 谁在跑 lark-cli（进程）==="
ps -eo pid,etimes,cmd 2>/dev/null | grep -E 'lark-cli|config init' | grep -v grep | head -8 | sed 's/^/  /'
