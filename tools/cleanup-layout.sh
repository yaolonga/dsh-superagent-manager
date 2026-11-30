#!/usr/bin/env bash
# Cleanup pass: dead shims, historical archive noise, then re-verify.
set -uo pipefail

M=/mnt/h/projects/AI/dsh-profile-manager
R="$HOME/.dsh-super-agent-manager"
DEAD="superagent-cli superagent-cli2 superagent-service superagent-service2"

echo "== 1. 删除 4 个按 profile 名硬编码的死 shim =="
for name in $DEAD; do
  for path in "$M/templates/bin/$name" "$R/bin/$name"; do
    if [ -e "$path" ]; then rm -f "$path"; echo "  removed $path"; fi
  done
done
echo "  bin/ 现有：$(ls "$R/bin" | tr '\n' ' ')"

echo
echo "== 2. 清理 _archive/ 的历史目录（保留 removed-profiles）=="
before=$(du -sh "$R/_archive" 2>/dev/null | cut -f1)
for dir in backups dumps logs seed sessions sessions-before-cwd-migration sessions-cross-profile; do
  if [ -d "$R/_archive/$dir" ]; then
    rm -rf "$R/_archive/$dir"
    echo "  removed _archive/$dir"
  fi
done
after=$(du -sh "$R/_archive" 2>/dev/null | cut -f1)
echo "  _archive: $before -> $after （保留 $(ls "$R/_archive/removed-profiles" | wc -l) 个归档 profile）"

echo
echo "== 3. 收窄 web/ =="
bash "$M/bin/sync-web" --root "$R"
echo "  web/ 现有 $(find "$R/web" -maxdepth 1 -mindepth 1 | wc -l) 项："
ls "$R/web" | sed 's/^/    /'

echo
echo "== 4. 重新生成 shim =="
bash "$M/bin/gen-shims" --root "$R"
ls "$R/bin" | sed 's/^/    /'
