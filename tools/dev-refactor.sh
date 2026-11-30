#!/usr/bin/env bash
# Runs the one-off path refactors, then syntax-checks every module.
set -uo pipefail
BASE="${DSH_SA_BASE:-$HOME/.dsh-super-agent-manager}"
NODE="$BASE/toolchain/node/bin/node"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
cd "$HERE" || exit 1

for script in _refactor-paths.mjs _refactor-checks.mjs _refactor-server.mjs; do
  [ -f "$script" ] || continue
  "$NODE" "$script" || echo "  (failed: $script)"
done

echo "--- 语法 ---"
for file in server.mjs catalog.mjs checks.mjs config.mjs archive.mjs cli.mjs; do
  if "$NODE" --check "$file" >/dev/null 2>&1; then
    echo "  ok   $file"
  else
    echo "  FAIL $file"
    "$NODE" --check "$file" 2>&1 | head -4 | sed 's/^/       /'
  fi
done
cp public/app.js /tmp/pm-app.mjs
"$NODE" --check /tmp/pm-app.mjs >/dev/null 2>&1 && echo "  ok   public/app.js" || echo "  FAIL public/app.js"

echo "--- 仍引用旧路径的地方 ---"
grep -nE "RUNTIME, '|join\(runtime, '|\.local/share/dsh-superagent" server.mjs catalog.mjs checks.mjs 2>/dev/null | head -12 || echo "  （无）"
