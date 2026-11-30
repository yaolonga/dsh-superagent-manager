#!/usr/bin/env bash
# Diagnose the failed profile creation: what exists, what the manager logged, what new-project needs.
R="$HOME/.dsh-super-agent-manager"

echo "=== dsh-home/profiles ==="
ls -A "$R/dsh-home/profiles" 2>/dev/null | sed 's/^/  /' || echo "  （空）"

echo
echo "=== data/projects ==="
ls -A "$R/data/projects" 2>/dev/null | sed 's/^/  /' || echo "  （空）"

echo
echo "=== manager.log（最后 40 行）==="
tail -40 "$R/logs/manager.log" 2>/dev/null | sed 's/^/  /' || echo "  （无日志）"

echo
echo "=== new-project 里对已删除/已移动路径的引用 ==="
grep -nE 'superagent-service|superagent-cli|manager/|downloads|/source|cli/bin|\$BASE/(bin|node|gh|lark)' "$R/bin/new-project" | sed 's/^/  /'

echo
echo "=== configure-project.py 里的路径引用 ==="
grep -nE 'manager|downloads|/source|cli/bin|BASE' "$R/bin/configure-project.py" 2>/dev/null | head -12 | sed 's/^/  /'
