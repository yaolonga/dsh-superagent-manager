#!/usr/bin/env bash
# What happened to the manager and the profiles during the delete?
R="$HOME/.dsh-super-agent-manager"
echo "=== tmux 会话 ==="
tmux ls 2>&1 | sed 's/^/  /'

echo
echo "=== 管理器日志（最近 30 行）==="
LOG=$(ls -t "$R"/logs/manager*.log "$R"/logs/*.log 2>/dev/null | head -1)
echo "  $LOG"
[ -n "${LOG:-}" ] && tail -30 "$LOG" | sed 's/^/    /'

echo
echo "=== profile 服务进程 ==="
ps -eo pid,etimes,cmd | grep -E 'dsh .*--profile|orchestrator' | grep -v grep | head -8 | sed 's/^/  /'

echo
echo "=== 监听端口 ==="
ss -ltn 2>/dev/null | grep -E ':(308[0-9]|309[0-9])' | sed 's/^/  /'
