#!/usr/bin/env bash
# How does the installed DSH CLI resolve its home directory?
B="$HOME/.dsh-super-agent-manager"
CLI="$B/cli/lib/node_modules/@deepseek-ai/dsh"

echo "=== 现有关键环境变量 ==="
env | grep -iE '^(DSH|XDG)' | sed 's/^/  /' || echo "  （无）"

echo
echo "=== bin/dsh shim 里的设置 ==="
sed 's/^/  /' "$B/bin/dsh"

echo
echo "=== CLI 里对 DSH_HOME 的引用（前 20 处）==="
grep -rn "DSH_HOME" "$CLI/lib" 2>/dev/null | head -20 | sed 's/^/  /'

echo
echo "=== CLI 里 home 默认值的线索 ==="
grep -rno "\.dsh[a-z-]*" "$CLI/lib" 2>/dev/null | grep -v node_modules | sort -u -t: -k3 | head -20 | sed 's/^/  /'

echo
echo "=== 帮助里的 home 相关选项 ==="
"$B/cli/bin/dsh" --help 2>&1 | grep -iE 'home|dir|config' | head -12 | sed 's/^/  /'
