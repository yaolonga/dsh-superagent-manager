#!/usr/bin/env bash
# Facts for the handover document: routes, files, tests, current state.
set -uo pipefail
P=/mnt/h/projects/AI/dsh-profile-manager
R="$HOME/.dsh-super-agent-manager"

echo "=== 源文件规模 ==="
for f in server.mjs cli.mjs catalog.mjs checks.mjs config.mjs archive.mjs src/core.mjs public/app.js public/app.css public/index.html; do
  [ -f "$P/$f" ] && printf '  %-22s %5s 行\n' "$f" "$(wc -l < "$P/$f")"
done

echo
echo "=== bin/ ==="
ls -1 "$P/bin" | sed 's/^/  /'

echo
echo "=== tests/ ==="
ls -1 "$P/tests" | sed 's/^/  /'

echo
echo "=== tools/ ==="
ls -1 "$P/tools" | sed 's/^/  /'

echo
echo "=== 路由（server.mjs）==="
grep -oE "'/api/[a-zA-Z0-9/:._-]*'" "$P/server.mjs" | tr -d "'" | sort -u | sed 's/^/  /'
grep -oE "\\^/api/[a-zA-Z0-9/:._()-]*" "$P/server.mjs" | sort -u | sed 's/^/  (regex) /'

echo
echo "=== package.json ==="
cat "$P/package.json" | sed 's/^/  /'
