#!/usr/bin/env bash
# What the runtime root actually contains, and when each piece appeared.
B="$HOME/.dsh-super-agent-manager"

echo "=== 顶层 ==="
for entry in "$B"/*; do
  name=$(basename "$entry")
  if [ -d "$entry" ]; then
    count=$(find "$entry" -maxdepth 1 -mindepth 1 2>/dev/null | wc -l)
    printf '  %-14s dir   %5s 项   修改于 %s\n' "$name" "$count" "$(date -r "$entry" '+%Y-%m-%d %H:%M')"
  else
    printf '  %-14s file  %5s 字节  修改于 %s\n' "$name" "$(stat -c%s "$entry")" "$(date -r "$entry" '+%Y-%m-%d %H:%M')"
  fi
done

echo
echo "=== projects/ ==="
for d in "$B"/projects/*/; do
  [ -d "$d" ] || continue
  printf '  %-14s %s\n' "$(basename "$d")" "$(ls "$d" | tr '\n' ' ')"
done

echo
echo "=== dsh-home/ ==="
ls "$B/dsh-home" 2>/dev/null | sed 's/^/  /'
echo "  profiles: $(ls "$B/dsh-home/profiles" 2>/dev/null | tr '\n' ' ')"

echo
echo "=== bin/ ==="
for f in "$B"/bin/*; do
  printf '  %-24s %s 字节\n' "$(basename "$f")" "$(stat -c%s "$f")"
done

echo
echo "=== 各工具来源标记 ==="
printf '  node        %s\n' "$("$B/node/bin/node" --version 2>/dev/null || echo '(缺)')"
printf '  dsh         %s\n' "$("$B/cli/bin/dsh" --version 2>/dev/null | head -1 || echo '(缺)')"
printf '  gh          %s\n' "$("$B/gh/bin/gh" --version 2>/dev/null | head -1 || echo '(缺)')"
printf '  lark-cli    %s\n' "$("$B/lark/bin/lark-cli" --version 2>/dev/null | head -1 || echo '(缺)')"
printf '  source HEAD %s\n' "$(git -C "$B/source" rev-parse --short HEAD 2>/dev/null || echo '(非 git)')"
echo
echo "=== 是否存在初始化脚本 ==="
ls -1 "$B"/bin/bootstrap "$B"/manager/bin/bootstrap 2>/dev/null || echo "  （运行目录里没有 bootstrap）"
