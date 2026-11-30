#!/usr/bin/env bash
# Second pass: scripts built the token path from a variable, so the literal rewrite missed them.
set -uo pipefail
D=/mnt/h/projects/AI/dsh-profile-manager
cd "$D" || exit 1
for file in *.py *.sh; do
  [ -f "$file" ] || continue
  case "$file" in repoint-scripts.sh) continue ;; esac
  sed -i \
    -e 's#{OLD}/state/token#{OLD}/state/token#g' \
    -e 's#{RUNTIME}/state/token#{RUNTIME}/state/token#g' \
    -e 's#{BASE}/state/token#{BASE}/state/token#g' \
    -e 's#{RUNTIME}/state/catalog.json#{RUNTIME}/state/catalog.json#g' \
    -e 's#{BASE}/state/catalog.json#{BASE}/state/catalog.json#g' \
    -e 's#"$BASE/state/token"#"$BASE/state/token"#g' \
    -e 's#\$BASE/state/token#$BASE/state/token#g' \
    "$file"
done
echo "remaining manager/token hits:"
grep -rn 'manager/token' *.py *.sh 2>/dev/null | grep -v repoint-scripts | sed 's/^/  /' || echo "  （无）"
