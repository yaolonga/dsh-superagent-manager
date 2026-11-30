#!/usr/bin/env bash
# Looks for an official brand/whale SVG inside the installed DSH packages.
D="$HOME/.dsh-super-agent-manager/toolchain/dsh/lib/node_modules/@deepseek-ai"
echo "=== svg/ico 资源 ==="
find "$D" -type f \( -name '*.svg' -o -name '*.ico' -o -name '*.png' \) 2>/dev/null | head -20
echo
echo "=== 提到 whale / logo 的文件 ==="
grep -rl --include='*.js' --include='*.svg' --include='*.json' -iE 'whale|logo' "$D" 2>/dev/null | head -12
echo
echo "=== 内联 svg 里的 path（含鲸鱼常见轮廓的特征词）==="
grep -rhoE 'viewBox="0 0 (24|32|64) [0-9]+"' "$D" 2>/dev/null | sort | uniq -c | sort -rn | head -5
