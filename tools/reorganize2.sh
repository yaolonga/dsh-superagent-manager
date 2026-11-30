#!/usr/bin/env bash
# Finishes the reorg: move leftovers, repoint scripts that assumed they sat at the root.
set -uo pipefail
P=/mnt/h/projects/AI/dsh-profile-manager
cd "$P" || exit 1

mv -f rebuild-catalog.py tools/ 2>/dev/null
mv -f reorganize.sh tools/ 2>/dev/null
mv -f verify-layout.sh tests/ 2>/dev/null

# Scripts that resolved siblings relative to their own directory now live one level down.
for f in tools/check-all.sh tools/dev-check.sh; do
  [ -f "$f" ] || continue
  python3 - "$f" <<'PY'
import re, sys
path = sys.argv[1]
text = open(path, encoding="utf-8").read()
if "PROJECT_ROOT" not in text:
    text = text.replace(
        'HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"',
        'HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"\nPROJECT_ROOT="$(cd "$HERE/.." && pwd)"')
    text = re.sub(r'"\$HERE/(\w[\w.-]*\.mjs|\w[\w.-]*\.sh|public/app\.js)"', r'"$PROJECT_ROOT/\1"', text)
    text = text.replace('cd "$HERE" || exit 1', 'cd "$PROJECT_ROOT" || exit 1')
    open(path, "w", encoding="utf-8").write(text)
    print(f"  repointed {path}")
PY
done

# The token-syncing helpers referenced public/ relatively.
for f in tools/extract-tokens.mjs tools/check-ui-syntax.mjs; do
  [ -f "$f" ] || continue
  if grep -q "'public/\|\"public/" "$f"; then
    python3 - "$f" <<'PY'
import sys
path = sys.argv[1]
text = open(path, encoding="utf-8").read()
if "import.meta.dirname" in text and "PROJECT_ROOT" not in text:
    print(f"  (needs manual check) {path}")
PY
  fi
done

echo
echo "=== 根目录 ==="; ls -1 | sed 's/^/  /'
echo "=== tools/check-all.sh 头部 ==="; head -8 tools/check-all.sh | sed 's/^/  /'
