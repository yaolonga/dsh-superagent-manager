#!/usr/bin/env bash
# Final repoint: dev scripts still assumed the flat layout's subdirectories.
set -uo pipefail
D=/mnt/h/projects/AI/dsh-profile-manager
cd "$D" || exit 1

for file in *.sh *.py; do
  [ -f "$file" ] || continue
  case "$file" in repoint-scripts*.sh|make-templates.sh) continue ;; esac
  sed -i \
    -e 's#\$HOME/\.local/share/dsh-superagent-prototype#$HOME/.dsh-super-agent-manager#g' \
    -e 's#\$BASE/node/bin#$BASE/toolchain/node/bin#g' \
    -e 's#\$BASE/cli/bin#$BASE/toolchain/dsh/bin#g' \
    -e 's#\$BASE/cli/#$BASE/toolchain/dsh/#g' \
    -e 's#\$BASE/node/#$BASE/toolchain/node/#g' \
    -e 's#\$BASE/lark/bin#$BASE/toolchain/lark/bin#g' \
    -e 's#\$BASE/gh/bin#$BASE/toolchain/gh/bin#g' \
    -e 's#\$BASE/manager/token#$BASE/state/token#g' \
    -e 's#\$BASE/manager/catalog.json#$BASE/state/catalog.json#g' \
    -e 's#\$BASE/plugin-store#$BASE/data/plugin-store#g' \
    -e 's#\$BASE/projects#$BASE/data/projects#g' \
    -e 's#\$BASE/models.patch.yml#$BASE/config/models.patch.yml#g' \
    -e 's#\$BASE/env.local#$BASE/config/env.local#g' \
    -e 's#\$BASE/source#$BASE/bundles/dsh-superagent#g' \
    "$file"
done

echo "检查结果："
grep -lE '\$BASE/(node|cli|lark|gh|manager)/|local/share/dsh-superagent' *.sh *.py 2>/dev/null | sed 's/^/  残留: /' || echo "  无残留"
