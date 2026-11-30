#!/usr/bin/env bash
# Where does the fresh profile keep sessions, and did anything error?
R="$HOME/.dsh-super-agent-manager"
P=demo

echo "=== sessions 根 ==="
ls -la "$R/data/projects/$P/sessions" 2>/dev/null | sed 's/^/  /'

echo
echo "=== 两层结构 ==="
find "$R/data/projects/$P/sessions" -maxdepth 2 2>/dev/null | sed "s#$R/data/projects/$P/##" | sed 's/^/  /'

echo
echo "=== storages ==="
ls "$R/data/projects/$P/storages" 2>/dev/null | sed 's/^/  /'

echo
echo "=== 最新服务日志里的错误 ==="
LOG=$(ls -t "$R"/bundles/dsh-superagent/.artifacts/dsh-superagent-"$P"-*.log 2>/dev/null | head -1)
echo "  $LOG"
grep -inE 'error|exception|ENOENT|cannot|failed' "$LOG" 2>/dev/null | tail -15 | sed 's/^/  /' || echo "  （无）"

echo
echo "=== 日志最后 8 行 ==="
tail -8 "$LOG" 2>/dev/null | sed 's/^/  /'
