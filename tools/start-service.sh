#!/usr/bin/env bash
# Starts the profile's service by hand and shows why it does or does not come up.
R="$HOME/.dsh-super-agent-manager"
P=jubenrensheng

echo "=== 直接运行 service wrapper start ==="
"$R/bin/superagent-service-$P" start 2>&1 | tail -25 | sed 's/^/  /'

echo
echo "=== status ==="
"$R/bin/superagent-service-$P" status 2>&1 | tail -12 | sed 's/^/  /'

echo
echo "=== .artifacts 里的日志 ==="
ls -t "$R/bundles/dsh-superagent/.artifacts" 2>/dev/null | head -3 | sed 's/^/  文件: /'
LOG=$(ls -t "$R"/bundles/dsh-superagent/.artifacts/dsh-superagent-"$P"-*.log 2>/dev/null | head -1)
if [ -n "${LOG:-}" ]; then
  echo "  最新日志: $LOG"
  echo "  --- 尾部 ---"
  tail -20 "$LOG" | sed 's/^/    /'
else
  echo "  （没有日志）"
fi

echo
echo "=== 端口监听 ==="
(ss -ltnp 2>/dev/null || netstat -ltnp 2>/dev/null) | grep 3082 | sed 's/^/  /' || echo "  3082 未监听"
