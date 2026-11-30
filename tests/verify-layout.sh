#!/usr/bin/env bash
# Verifies the migrated layout end to end.
set -uo pipefail
R="$HOME/.dsh-super-agent-manager"
OLD="$HOME/.dsh-super-agent-manager"

echo "=== 根目录结构 ==="
for d in "$R"/*/; do
  name=$(basename "$d")
  n=$(find "$d" -maxdepth 1 -mindepth 1 2>/dev/null | wc -l)
  printf '  %-12s %3s 项\n' "$name" "$n"
done
printf '  %-12s %s\n' "config.json" "$( [ -f "$R/config/config.json" ] && echo 存在 || echo 缺失 )"

echo
echo "=== config/config.json ==="
sed 's/^/  /' "$R/config/config.json"

echo
echo "=== dsh-home 内容（应无 profiles）==="
ls -A "$R/dsh-home" | sed 's/^/  /'
echo "  profiles: [$(ls -A "$R/dsh-home/profiles" 2>/dev/null | tr '\n' ' ')]"

echo
echo "=== 归档 ==="
ls -A "$R/_archive/removed-profiles" | sed 's/^/  /'

echo
echo "=== bin/ 里的 shim 是否指向新路径 ==="
head -3 "$R/bin/dsh" | sed 's/^/  /'
grep -c "@ROOT@" "$R"/bin/* 2>/dev/null | grep -v ':0' | sed 's/^/  未替换的占位符: /' || echo "  占位符已全部替换"

echo
echo "=== 旧目录残留 ==="
ls -A "$OLD" 2>/dev/null | sed 's/^/  /' || echo "  （旧目录已不存在）"

echo
echo "=== init --check ==="
bash /mnt/h/projects/AI/dsh-profile-manager/bin/init --check 2>&1 | grep -E '^  \[' | sed 's/^/  /'
