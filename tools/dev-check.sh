#!/usr/bin/env bash
# Syntax-checks every module; reports leftover old-layout paths.
set -uo pipefail
BASE="${DSH_SA_BASE:-$HOME/.dsh-super-agent-manager}"
NODE="$BASE/toolchain/node/bin/node"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PROJECT_ROOT="$(cd "$HERE/.." && pwd)"
cd "$PROJECT_ROOT" || exit 1

fail=0
for file in server.mjs catalog.mjs checks.mjs config.mjs archive.mjs cli.mjs; do
  if "$NODE" --check "$file" >/dev/null 2>&1; then
    echo "  ok   $file"
  else
    echo "  FAIL $file"
    "$NODE" --check "$file" 2>&1 | head -4 | sed 's/^/       /'
    fail=1
  fi
done
cp public/app.js /tmp/pm-app.mjs
if "$NODE" --check /tmp/pm-app.mjs >/dev/null 2>&1; then echo "  ok   public/app.js"; else echo "  FAIL public/app.js"; fail=1; fi

echo "--- 编码检查 ---"
"$NODE" -e '
const fs = require("node:fs")
const files = ["server.mjs", "catalog.mjs", "checks.mjs", "config.mjs", "archive.mjs", "cli.mjs", "public/app.js", "public/index.html"]
let bad = 0
for (const file of files) {
  const text = fs.readFileSync(file, "utf8")
  const hits = [...text.matchAll(/锛|銆|鐨|璁|鏄|闇|浠|绔|鏉|姣/g)]
  if (hits.length) { console.log(`  MOJIBAKE ${file}: ${hits.length} 处`); bad++ }
}
if (!bad) console.log("  ok   无乱码")
process.exit(bad ? 1 : 0)
' || fail=1

echo "--- 仍引用旧布局的地方 ---"
grep -nE "join\(RUNTIME, '|join\(runtime, '|\.local/share/dsh-superagent" server.mjs catalog.mjs checks.mjs 2>/dev/null | head -12 || echo "  （无）"
exit "$fail"
